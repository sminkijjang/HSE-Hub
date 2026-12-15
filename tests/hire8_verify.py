#!/usr/bin/env python3
"""채용 시 교육 v2 플레이어 실측 — PC(창 크기·전체화면·목차·대본·음성) + 모바일(세로·가로)

  python3 tests/hire8_verify.py            # 전체
  python3 tests/hire8_verify.py --quick    # 레이아웃만(음성 대기 없이)
"""
import argparse, asyncio, json, os, sys, threading, functools, http.server, socketserver
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = '/workspace/deliverables/pr-hire8-v2'
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
PORT = int(os.environ.get('H8_PORT','8793'))


def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    handler.log_message = lambda *a, **k: None
    httpd = socketserver.ThreadingTCPServer(('127.0.0.1', PORT), handler)
    httpd.allow_reuse_address = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


async def measure(pg):
    return await pg.evaluate("""() => {
      const st=document.getElementById('h8Stage'), sl=document.getElementById('h8Slide');
      const inner=sl.querySelector('.h8-in');
      const de=document.documentElement;
      const over=[...document.querySelectorAll('#h8Slide *')].filter(el=>{
        const r=el.getBoundingClientRect(); return r.width>0 && (r.right>inner.getBoundingClientRect().right+1.5 || r.left<inner.getBoundingClientRect().left-1.5);
      }).slice(0,4).map(el=>el.className||el.tagName);
      return {vw:window.innerWidth, vh:window.innerHeight,
        stage:[st.clientWidth,st.clientHeight], stageScroll:[st.scrollWidth,st.scrollHeight],
        inner:[inner.offsetWidth,inner.offsetHeight], slideClient:[sl.clientWidth,sl.clientHeight],
        u:getComputedStyle(st).getPropertyValue('--u').trim(), fit:sl.getAttribute('data-fit'),
        docOverflowX: de.scrollWidth>de.clientWidth+1, hor:over,
        cues:document.querySelectorAll('#h8Slide .h8-cue').length,
        font:getComputedStyle(document.querySelector('#h8Slide .h8-cue p')||document.body).fontSize,
        imgCount:document.querySelectorAll('#h8Slide img').length,
        key:(document.querySelector('#h8Slide .h8-key')||{}).textContent};
    }""")


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--quick', action='store_true')
    ap.add_argument('--lessons', default='1')
    ap.add_argument('--all', action='store_true')
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    httpd = serve()
    errs, http_bad = [], []
    res = {'layouts': [], 'errors': [], 'http': []}
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 900})
        pg = await ctx.new_page()
        pg.on('console', lambda m: errs.append([m.type, m.text]) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: errs.append(['pageerror', str(e)]))
        pg.on('response', lambda r: http_bad.append([r.status, r.url]) if r.status >= 400 else None)
        await pg.goto(f'http://127.0.0.1:{PORT}/edu.html', wait_until='domcontentloaded')
        await pg.wait_for_timeout(2200)
        await pg.evaluate("window.EDU_HIRE8.open({lesson:1, autoplay:false})")
        await pg.wait_for_selector('#h8Slide .h8-in')
        await pg.wait_for_timeout(800)
        for size in ['sm', 'md', 'lg']:
            await pg.click(f'.h8-sizes button[data-size="{size}"]')
            await pg.wait_for_timeout(450)
            m = await measure(pg)
            m['size'] = size
            res['layouts'].append(m)
            await pg.screenshot(path=f'{OUT}/pc-{size}.png')
        if not args.quick:
            # 전체화면
            await pg.click('#h8Fs')
            await pg.wait_for_timeout(700)
            m = await measure(pg); m['size'] = 'full'
            res['layouts'].append(m)
            await pg.screenshot(path=f'{OUT}/pc-full.png')
            await pg.keyboard.press('Escape')
            await pg.wait_for_timeout(500)
            # 목차 서랍
            await pg.click('#h8TocBtn')
            await pg.wait_for_timeout(400)
            res['tocOpen'] = await pg.evaluate("document.getElementById('h8Drawer').classList.contains('open')")
            res['tocLessons'] = await pg.evaluate("document.querySelectorAll('#h8DrawerLessons .lesson').length")
            res['tocSlides'] = await pg.evaluate("document.querySelectorAll('#h8DrawerSlides button').length")
            await pg.screenshot(path=f'{OUT}/pc-toc.png')
            await pg.keyboard.press('Escape')
            await pg.wait_for_timeout(300)
            res['tocClosedByEsc'] = not await pg.evaluate("document.getElementById('h8Drawer').classList.contains('open')")
            # 대본
            await pg.click('#h8Script')
            await pg.wait_for_timeout(350)
            res['sheetOpen'] = await pg.evaluate("document.getElementById('h8Sheet').classList.contains('open')")
            res['sheetChunks'] = await pg.evaluate("document.querySelectorAll('#h8SheetText .cs').length")
            await pg.screenshot(path=f'{OUT}/pc-script.png')
            await pg.click('#h8SheetClose')
            # 음성 재생 + 자막/하이라이트 동기화
            await pg.click('#h8Play')
            await pg.wait_for_timeout(3500)
            res['play'] = await pg.evaluate("""() => ({
              playing: window.EDU_HIRE8.state.playing,
              chunk: window.EDU_HIRE8.state.chunk,
              cap: document.getElementById('h8CapTx').textContent.slice(0,40),
              cur: document.querySelectorAll('#h8Slide .h8-cue.cur').length,
              hasAudio: !!document.getElementById('h8Audio').currentSrc,
              src: (document.getElementById('h8Audio').currentSrc||'').split('/').pop(),
              t: document.getElementById('h8Audio').currentTime,
              dur: document.getElementById('h8Audio').duration
            })""")
            await pg.screenshot(path=f'{OUT}/pc-playing.png')
            # 목소리 전환 (같은 문장 이어짐)
            await pg.click('#h8Voice')
            await pg.wait_for_timeout(1200)
            res['voiceSwitch'] = await pg.evaluate("""() => ({
              src:(document.getElementById('h8Audio').currentSrc||'').split('/').pop(),
              chunk: window.EDU_HIRE8.state.chunk, playing: window.EDU_HIRE8.state.playing,
              label: document.getElementById('h8Voice').textContent })""")
            # 배속
            await pg.click('#h8Rate')
            res['rate'] = await pg.evaluate("document.getElementById('h8Audio').playbackRate")
            await pg.click('#h8Play')
            # 슬라이드 이동: 표·도해·OX·퀴즈 슬라이드 확인
            kinds = await pg.evaluate("window.EDU_HIRE8.data().slides.map(s=>s.kind)")
            res['slideKinds'] = kinds
            for idx in [i for i, k in enumerate(kinds) if k in ('law', 'diagram', 'practice', 'quiz')][:4]:
                await pg.evaluate(f"window.EDU_HIRE8.open({{lesson:1, autoplay:false}})")
                await pg.wait_for_timeout(300)
                await pg.evaluate("document.querySelector('#h8DrawerSlides [data-slide=\"%d\"]').click()" % idx)
                await pg.wait_for_timeout(500)
                m = await measure(pg); m['size'] = f'slide{idx}-{kinds[idx]}'
                res['layouts'].append(m)
                await pg.screenshot(path=f'{OUT}/pc-slide{idx}-{kinds[idx]}.png')
        if args.all:
            allres = []
            for no in range(1, 9):
                await pg.evaluate("window.EDU_HIRE8.open({lesson:%d, autoplay:false})" % no)
                await pg.wait_for_timeout(700)
                kinds = await pg.evaluate("window.EDU_HIRE8.data().slides.map(s=>s.kind)")
                n = await pg.evaluate("window.EDU_HIRE8.data().slides.length")
                audio = await pg.evaluate("window.EDU_HIRE8.data().slides.filter(s=>s.audio&&s.audio.f).length")
                bad = []
                for i in range(n):
                    await pg.evaluate("document.querySelector('#h8DrawerSlides [data-slide=\"%d\"]').click()" % i)
                    await pg.wait_for_timeout(140)
                    m = await measure(pg)
                    if m['docOverflowX'] or m['hor'] or m['stageScroll'][1] > m['slideClient'][1] + 2:
                        bad.append((i + 1, m['fit'], m['hor'][:2], m['stageScroll'], m['slideClient']))
                allres.append({'lesson': no, 'slides': n, 'audio': audio, 'overflow': bad})
                print('L%d slides=%d audio=%d overflow=%d' % (no, n, audio, len(bad)), bad[:2])
            res['lessonScan'] = allres
        await ctx.close()

        # 모바일
        for name, vp, ua in [('m-portrait', {'width': 390, 'height': 844}, True),
                             ('m-landscape', {'width': 844, 'height': 390}, True)]:
            ctx2 = await b.new_context(viewport=vp, is_mobile=ua, has_touch=True,
                                       device_scale_factor=2,
                                       user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')
            pg2 = await ctx2.new_page()
            pg2.on('console', lambda m: errs.append([m.type, m.text]) if m.type == 'error' else None)
            pg2.on('pageerror', lambda e: errs.append(['pageerror', str(e)]))
            await pg2.goto(f'http://127.0.0.1:{PORT}/edu.html', wait_until='domcontentloaded')
            await pg2.wait_for_timeout(2000)
            await pg2.evaluate("window.EDU_HIRE8.open({lesson:1, autoplay:false})")
            await pg2.wait_for_selector('#h8Slide .h8-in')
            await pg2.wait_for_timeout(700)
            m = await measure(pg2); m['size'] = name
            res['layouts'].append(m)
            await pg2.screenshot(path=f'{OUT}/{name}.png', full_page=False)
            await ctx2.close()
        await b.close()
    httpd.shutdown()
    res['errors'] = errs[:10]
    res['http'] = http_bad[:10]
    print(json.dumps(res, ensure_ascii=False, indent=1))
    with open(os.path.join(OUT, 'verify.json'), 'w', encoding='utf-8') as f:
        json.dump(res, f, ensure_ascii=False, indent=1)
    bad = [l for l in res['layouts'] if l['docOverflowX'] or l['hor']]
    print('\n가로 넘침:', len(bad), '| 콘솔 오류:', len(errs), '| HTTP 오류:', len(http_bad))

asyncio.run(main())
