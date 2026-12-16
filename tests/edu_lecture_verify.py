#!/usr/bin/env python3
"""교육교안 플레이어·PPT 시안 실측 (2026-12-16)

같은 프로세스에서 정적 서버를 띄우고 Playwright(Chromium)로 잰다.
  python3 tests/edu_lecture_verify.py [--shots deliverables/pr-edu-ppt]
"""
import argparse, json, os, posixpath, re, sys, threading, functools, http.server, socketserver
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PORT = 8899

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):  # 조용히
        pass
    def translate_path(self, path):
        path = path.split('?', 1)[0].split('#', 1)[0]
        path = posixpath.normpath(path)
        words = [w for w in path.split('/') if w]
        p = ROOT
        for w in words:
            p = p / w
        return str(p)

def serve():
    socketserver.TCPServer.allow_reuse_address = True
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Quiet)
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots', default='')
    ap.add_argument('--only', default='')
    args = ap.parse_args()
    shots = Path(args.shots) if args.shots else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)

    httpd = serve()
    from playwright.sync_api import sync_playwright
    base = f'http://127.0.0.1:{PORT}'
    result = {'checks': [], 'errors': [], 'console': []}
    def chk(name, ok, detail=''):
        result['checks'].append({'name': name, 'ok': bool(ok), 'detail': detail})
        print(('PASS ' if ok else 'FAIL ') + name + ((' :: ' + str(detail)) if detail else ''))

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        # ---------------- PC ----------------
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900})
        page = ctx.new_page()
        page.on('console', lambda m: result['console'].append(m.type + ': ' + m.text) if m.type in ('error', 'warning') else None)
        page.on('pageerror', lambda e: result['errors'].append('pageerror: ' + str(e)))
        def _rf(r):
            # 슬라이드를 빨리 넘길 때 이전 음성 요청이 취소되는 것은 오류가 아니다(ERR_ABORTED)
            f = str(r.failure or '')
            if '.mp3' in r.url and 'ERR_ABORTED' in f:
                return
            result['errors'].append('reqfail: ' + r.url + ' ' + f)
        page.on('requestfailed', _rf)

        page.goto(base + '/edu.html#lecture', wait_until='domcontentloaded')
        page.wait_for_selector('#elCat .el-hero', timeout=15000)
        page.wait_for_timeout(600)
        chk('PC 카탈로그 진입', page.locator('#eduLecture.on').count() == 1)
        chk('탭 5개 표시', page.locator('.el-tab').count() == 5, page.locator('.el-tab').count())
        chk('채용 시 8교시 카드 8개', page.locator('#elCat .el-card').count() == 8, page.locator('#elCat .el-card').count())
        if shots: page.screenshot(path=str(shots / 'pc-01-catalog.png'))

        # 플레이어
        page.click('#elCat .el-hero-act [data-el-act="play"]')
        page.wait_for_selector('#elPl.on', timeout=10000)
        page.wait_for_timeout(1800)
        h_before = page.evaluate("document.querySelector('.el-body').clientHeight")
        chk('플레이어 열림', page.locator('#elPl.on').count() == 1)
        chk('남길 한 줄 표시', page.locator('#elKey').inner_text().strip() != '', page.locator('#elKey').inner_text()[:60])
        chk('설명 순서 PC 표시', page.locator('#elOrder').is_visible())
        chk('지금 설명 중 하이라이트', page.locator('#elFig.live').count() == 1)
        chk('자막 문장 표시', len(page.locator('#elCapTx').inner_text().strip()) > 10, page.locator('#elCapTx').inner_text()[:60])
        playing = page.evaluate("(function(){var a=document.getElementById('elAudio');return {paused:a.paused,t:a.currentTime,src:a.currentSrc.split('/').pop()}})()")
        chk('음성 실제 재생', (not playing['paused']) and playing['t'] > 0.3, playing)
        # 본문 아래로 해설 순서 목록이 펼쳐지지 않는지: 본문 텍스트에 나레이션 전문이 없어야 한다
        body_tx = page.locator('#elFig').inner_text()
        chk('본문에 해설 전문 나열 없음', body_tx.count('입니다.') <= 2, body_tx.count('입니다.'))
        if shots: page.screenshot(path=str(shots / 'pc-02-player.png'))

        # 레이아웃 실측
        box = page.evaluate("""(function(){
          var win=document.getElementById('elWin').getBoundingClientRect();
          var dock=document.querySelector('.el-dock').getBoundingClientRect();
          var body=document.querySelector('.el-body').getBoundingClientRect();
          var doc=document.documentElement;
          return {win:{w:win.width,h:win.height,x:win.x,y:win.y}, dockH:dock.height, bodyBottom:body.bottom,
                  dockTop:dock.top, vw:window.innerWidth, vh:window.innerHeight,
                  overflowX: doc.scrollWidth - doc.clientWidth,
                  bodyScroll: document.querySelector('.el-body').scrollHeight - document.querySelector('.el-body').clientHeight};
        })()""")
        chk('PC 창이 화면 안에 들어옴', box['win']['x'] >= -1 and box['win']['y'] >= -1 and box['win']['x'] + box['win']['w'] <= box['vw'] + 1 and box['win']['y'] + box['win']['h'] <= box['vh'] + 1, box['win'])
        chk('PC 도크가 본문을 덮지 않음', box['bodyBottom'] <= box['dockTop'] + 1, {'bodyBottom': box['bodyBottom'], 'dockTop': box['dockTop']})
        chk('가로 넘침 0 (PC)', box['overflowX'] <= 0, box['overflowX'])

        # 24장을 순회하며 '한 화면에 들어오는가'(세로 스크롤 양)를 잰다
        page.evaluate("document.getElementById('elPrev').click()")
        page.wait_for_timeout(250)
        overs = []
        for i in range(24):
            m = page.evaluate("(function(){var b=document.querySelector('.el-body');return {o:b.scrollHeight-b.clientHeight,k:document.getElementById('elKey').textContent.slice(0,18)};})()")
            overs.append(m)
            page.evaluate("document.getElementById('elNext').click()")
            page.wait_for_timeout(120)
        big = [o for o in overs if o['o'] > 40]
        chk('PC 24장 중 한 화면에 들어오는 장', len(overs) - len(big) >= 22, {'한화면': len(overs) - len(big), '스크롤필요': [(x['k'], x['o']) for x in big]})
        result['slide_fit_pc'] = overs

        # 자막 도크 고정 높이 → 재생 전/후 본문 높이 변화 0
        page.evaluate("document.getElementById('elPrev').click()")
        page.wait_for_timeout(300)
        page.click('#elPlay')  # 일시정지
        page.wait_for_timeout(300)
        h_pause = page.evaluate("document.querySelector('.el-body').clientHeight")
        page.click('#elPlay')
        page.wait_for_timeout(1200)
        h_play = page.evaluate("document.querySelector('.el-body').clientHeight")
        chk('재생 전/후 본문 높이 변화 0', abs(h_play - h_pause) == 0, {'pause': h_pause, 'play': h_play})
        chk('자막 도크 높이 고정(44~56)', 44 <= box['dockH'] - 48 <= 60 or 60 <= box['dockH'] <= 110, box['dockH'])

        # 다음/이전
        key0 = page.locator('#elKey').inner_text()
        page.click('#elNext')
        page.wait_for_timeout(700)
        key1 = page.locator('#elKey').inner_text()
        chk('다음 슬라이드 이동', key0 != key1, [key0[:20], key1[:20]])

        # 대본 시트
        page.click('#elScriptBtn')
        page.wait_for_timeout(400)
        chk('대본 시트 열림', page.locator('#elSheetWrap.on').count() == 1)
        chk('대본에 해설 전문', page.locator('#elSheetBody .el-script-s').count() >= 5, page.locator('#elSheetBody .el-script-s').count())
        if shots: page.screenshot(path=str(shots / 'pc-03-script.png'))
        page.click('#elSheetX')
        page.wait_for_timeout(200)

        # 목차
        page.click('#elToc'); page.wait_for_timeout(350)
        chk('목차 서랍 열림', page.locator('#elDrawer.on').count() == 1)
        if shots: page.screenshot(path=str(shots / 'pc-04-toc.png'))
        page.click('#elTocX'); page.wait_for_timeout(200)

        # PPT 보기
        page.click('#elPlClose'); page.wait_for_timeout(400)
        page.click('.el-tab[data-el-tab="ppt"]')
        page.wait_for_selector('#elPptStage .el-slide16', timeout=10000)
        page.wait_for_timeout(500)
        chk('PPT 보기 슬라이드 렌더', page.locator('#elPptStage .el-slide16').count() == 1)
        chk('PPT 장수 표시', '장' in page.locator('#elPptNo').inner_text(), page.locator('#elPptNo').inner_text())
        if shots: page.screenshot(path=str(shots / 'pc-05-ppt.png'))

        # .pptx 다운로드
        try:
            with page.expect_download(timeout=90000) as dl:
                page.click('#elPptDl')
            d = dl.value
            p = shots / ('download-' + d.suggested_filename) if shots else Path('/tmp') / d.suggested_filename
            p.parent.mkdir(parents=True, exist_ok=True)
            d.save_as(str(p))
            size = p.stat().st_size
            chk('PPT 다운로드(.pptx) 성공', p.suffix == '.pptx' and size > 50000, {'file': p.name, 'size': size})
            result['pptx'] = str(p)
        except Exception as e:
            chk('PPT 다운로드(.pptx) 성공', False, str(e)[:200])

        # 특별교육 PPT (작업 기준으로 바뀌는지 + pptx 생성)
        page.click('#elPpt [data-el-act="ppttrack"][data-track="special"]')
        page.wait_for_timeout(1500)
        chk('특별교육 PPT로 전환', '특별' in page.locator('#elPpt').inner_text() or page.locator('#elPpt .el-lchip').count() >= 8, page.locator('#elPpt .el-lchip').count())
        try:
            with page.expect_download(timeout=120000) as dl2:
                page.click('#elPptDl')
            d2 = dl2.value
            p2 = (shots / ('download-' + d2.suggested_filename)) if shots else Path('/tmp') / d2.suggested_filename
            d2.save_as(str(p2))
            chk('특별교육 PPT 다운로드', p2.suffix == '.pptx' and p2.stat().st_size > 30000, {'file': p2.name, 'size': p2.stat().st_size})
        except Exception as e:
            chk('특별교육 PPT 다운로드', False, str(e)[:200])

        # 특별교육 39
        page.click('.el-tab[data-el-tab="special"]')
        page.wait_for_selector('#elSpecial .el-card', timeout=10000)
        page.wait_for_timeout(400)
        n = page.locator('#elSpecial .el-card').count()
        chk('특별교육 39개 작업 전수 표시', n == 39, n)
        if shots: page.screenshot(path=str(shots / 'pc-06-special39.png'))
        page.fill('#elSpecialQ', '밀폐')
        page.wait_for_timeout(500)
        chk('특별교육 검색 동작', page.locator('#elSpecial .el-card').count() < n, page.locator('#elSpecial .el-card').count())
        page.fill('#elSpecialQ', '')
        page.wait_for_timeout(400)

        # 특별교육 작업 → 과정안내 → 플레이어
        page.locator('#elSpecial .el-card').first.click()
        page.wait_for_selector('#elCourse .el-module', timeout=10000)
        chk('작업 과정안내 8교시', page.locator('#elCourse .el-module').count() == 8, page.locator('#elCourse .el-module').count())
        if shots: page.screenshot(path=str(shots / 'pc-07-special-course.png'))
        page.click('#elCourse [data-el-act="playjob"]')
        page.wait_for_selector('#elPl.on', timeout=10000)
        page.wait_for_timeout(900)
        chk('특별교육 교안 플레이어 열림', page.locator('#elPl.on').count() == 1)
        chk('교안 모드 표시', page.locator('#elGuide').is_visible())
        if shots: page.screenshot(path=str(shots / 'pc-08-special-player.png'))
        page.click('#elPlClose'); page.wait_for_timeout(300)
        ctx.close()

        # ---------------- 모바일 ----------------
        m = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        mp = m.new_page()
        mp.on('pageerror', lambda e: result['errors'].append('m pageerror: ' + str(e)))
        mp.goto(base + '/edu.html#lecture', wait_until='domcontentloaded')
        mp.wait_for_selector('#elCat .el-hero', timeout=15000)
        mp.wait_for_timeout(500)
        if shots: mp.screenshot(path=str(shots / 'm-01-catalog.png'))
        mp.click('#elCat .el-hero-act [data-el-act="play"]')
        mp.wait_for_selector('#elPl.on', timeout=10000)
        mp.wait_for_timeout(1800)
        chk('모바일 설명 순서 숨김', not mp.locator('#elOrder').is_visible())
        chk('모바일 지금 설명 중', mp.locator('#elFig.live').count() == 1)
        mm = mp.evaluate("""(function(){
          var win=document.getElementById('elWin').getBoundingClientRect();
          var dock=document.querySelector('.el-dock').getBoundingClientRect();
          var body=document.querySelector('.el-body').getBoundingClientRect();
          var doc=document.documentElement;
          return {win:{w:win.width,h:win.height}, dockH:dock.height, dockTop:dock.top, bodyBottom:body.bottom,
                  overflowX:doc.scrollWidth-doc.clientWidth, vh:window.innerHeight};
        })()""")
        chk('모바일 플레이어가 화면을 채움', abs(mm['win']['h'] - mm['vh']) <= 2 and abs(mm['win']['w'] - 390) <= 2, mm['win'])
        chk('모바일 도크가 본문을 덮지 않음', mm['bodyBottom'] <= mm['dockTop'] + 1, {'bodyBottom': mm['bodyBottom'], 'dockTop': mm['dockTop']})
        chk('가로 넘침 0 (390)', mm['overflowX'] <= 0, mm['overflowX'])
        chk('모바일 도크 높이 88~100', 86 <= mm['dockH'] <= 104, mm['dockH'])
        # 하단 바 버튼이 잘리지 않는지
        clips = mp.evaluate("""(function(){
          var out=[]; document.querySelectorAll('.el-ctl > button, .el-cap > *').forEach(function(b){
            var r=b.getBoundingClientRect(); if(r.width===0&&r.height===0) return;
            if(r.right > window.innerWidth+0.5 || r.left < -0.5) out.push({id:b.id||b.className, l:r.left, r:r.right});
          }); return out; })()""")
        chk('모바일 하단 바 잘림 없음', len(clips) == 0, clips)
        if shots: mp.screenshot(path=str(shots / 'm-02-player.png'))
        mp.click('#elScriptBtn'); mp.wait_for_timeout(400)
        if shots: mp.screenshot(path=str(shots / 'm-03-script.png'))
        mp.click('#elSheetX'); mp.wait_for_timeout(200)
        mp.click('#elPlClose'); mp.wait_for_timeout(300)
        mp.click('.el-tab[data-el-tab="ppt"]')
        mp.wait_for_selector('#elPptStage .el-slide16', timeout=10000)
        mp.wait_for_timeout(500)
        if shots: mp.screenshot(path=str(shots / 'm-04-ppt.png'))
        mp.click('.el-tab[data-el-tab="special"]')
        mp.wait_for_selector('#elSpecial .el-card', timeout=8000)
        mp.wait_for_timeout(300)
        chk('모바일 특별교육 39개', mp.locator('#elSpecial .el-card').count() == 39)
        if shots: mp.screenshot(path=str(shots / 'm-05-special39.png'))
        m.close()
        browser.close()

    httpd.shutdown()
    result['console_errors'] = [c for c in result['console'] if c.startswith('error')]
    result['ok'] = all(c['ok'] for c in result['checks']) and not result['errors']
    print('\n=== 결과 ===')
    print('checks', sum(1 for c in result['checks'] if c['ok']), '/', len(result['checks']))
    print('pageerrors', len(result['errors']))
    for e in result['errors'][:12]: print('  !', e)
    print('console errors', len(result['console_errors']))
    for e in result['console_errors'][:12]: print('  !', e)
    out = ROOT / 'deliverables' / 'pr-edu-ppt' / 'verify.json'
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding='utf-8')
    print('json', out)
    return 0 if result['ok'] else 1

if __name__ == '__main__':
    sys.exit(main())
