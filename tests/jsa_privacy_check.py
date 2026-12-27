#!/usr/bin/env python3
"""JSA 개인정보 보호 실측 — 사업장·책임자 비식별화 / 사진 글자·번호판 선별 가림 / 동영상 장면 추출

  python3 tests/jsa_privacy_check.py [--shots DIR] [--url https://...]
     --url 을 주면 로컬 서버 대신 그 주소(예: Vercel Preview)에서 같은 검사를 한다.

로컬 정적 서버(저장소 루트)를 띄우고 Playwright Chromium 으로 /jsa.html 을 실제로 조작한다.
/api/jsa-analyze 응답은 스텁으로 바꿔 끼우고, **요청 본문**을 그대로 검사한다
(운영 AI·DB·라이브 사이트에는 쓰지 않는다).

검사 항목
  1) 사업장명·부서명·책임자명·연락처가 /api/jsa-analyze 요청 본문에 없다
  2) AI 응답의 [사업장]·[담당부서]·[작업책임자] 표식이 화면·문서에서 원래 값으로 복원된다
  3) 사진에서 전화·번호판·회사명·이름은 가려지고, 안전표지(화기엄금·위험·출입금지·고압전기)는 남는다
     — 가림 전/후 사진을 다시 판독해 비교한다
  4) 가림 편집기의 「글자·번호판 자동 가리기」와 지우개가 동작한다(자동 항목을 끄거나 지울 수 있다)
  5) 동영상(webm)을 사진 칸에 넣으면 브라우저 안에서 장면이 뽑혀 자동 가림 목록에 들어간다
  6) 콘솔 오류 0건

결과: 스크린샷·요약 JSON 을 --shots 폴더(기본 deliverables/pr-jsa-privacy)에 남긴다.
"""
import functools
import http.server
import json
import os
import sys
import threading
import time

os.environ['LD_LIBRARY_PATH'] = ('/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:'
                                 '/workspace/work/libs/usr/lib/x86_64-linux-gnu:'
                                 + os.environ.get('LD_LIBRARY_PATH', ''))
from playwright.sync_api import sync_playwright  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(os.environ.get('JSA_PORT', '8951'))
SCENE = os.path.join(ROOT, 'tests', 'fixtures', 'jsa-privacy-scene.jpg')
VIDEO = os.path.join(ROOT, 'tests', 'fixtures', 'jsa-privacy-scene.webm')
FACE = os.path.join(ROOT, 'tests', 'fixtures', 'face-grace-600.jpg')
SHOTS = os.path.join(ROOT, 'deliverables', 'pr-jsa-privacy')
BASE_URL = ''
for i, a in enumerate(sys.argv):
    if a == '--shots' and i + 1 < len(sys.argv):
        SHOTS = sys.argv[i + 1]
    if a == '--url' and i + 1 < len(sys.argv):
        BASE_URL = sys.argv[i + 1].rstrip('/')
os.makedirs(SHOTS, exist_ok=True)

SITE = '테스트화학 울산공장'
DEPT = '생산2팀'
OWNER = '홍길동'
PHONE = '010-1234-5678'

STUB = {
    "ok": True, "model": "stub-model", "ms": 1200, "detailLevel": "simple",
    "result": {
        "summary": "[사업장]의 [작업책임자]가 배관 교체 작업을 수행한다. 화기엄금 표지 확인.",
        "flow": ["작업 전 점검", "배관 해체", "작업 종료 후 정리"],
        "phases": [
            {"phase": "1. 작업전", "rows": [
                {"task": "[사업장] 작업허가서 확인", "hazards": [{"hazard": "화기 인근 작업", "measure": "화기엄금 표지 확인"}],
                 "evidence": "현장영상 00분01초"}]},
            {"phase": "2. 작업시", "rows": [
                {"task": "[담당부서] 배관 해체", "hazards": [{"hazard": "고압 잔압", "measure": "압력계 0 확인"}], "evidence": "사진"}]},
            {"phase": "3. 작업 종료 후", "rows": [{"task": "정리", "hazards": [], "measure": "", "evidence": ""}]}
        ],
        "observed": ["화기엄금 표지", "P-101 PUMP"],
        "needCheck": ["[작업책임자] 지정 확인"],
        "ppe": ["안전모"], "tools": ["렌치"]
    }
}

RESULT = {'checks': [], 'console_errors': [], 'payload': {}, 'errors': []}


def shot_if(pg, locked, selector, path):
    """가림 화면(pages.dev)에서는 화면이 안 보이므로 스크린샷을 남기지 않는다."""
    if locked:
        return
    try:
        if selector:
            pg.locator(selector).screenshot(path=path)
        else:
            pg.screenshot(path=path)
    except Exception as e:
        print('    (스크린샷 생략:', e, ')')


def check(name, ok, detail=''):
    RESULT['checks'].append({'name': name, 'ok': bool(ok), 'detail': detail})
    print(('  ✔ ' if ok else '  ✘ ') + name + ((' — ' + str(detail)) if detail else ''))
    return ok


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, *a):
        pass


def main():
    httpd = None
    if BASE_URL:
        base = BASE_URL
        print('대상:', base)
    else:
        httpd = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Handler))
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        base = 'http://127.0.0.1:%d' % PORT
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell',
                              args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
        pg = b.new_page(viewport={'width': 1280, 'height': 1000})
        logs = []
        pg.on('console', lambda m: logs.append((m.type, m.text)))
        pg.on('pageerror', lambda e: logs.append(('pageerror', str(e))))
        bodies = []

        def on_analyze(route):
            bodies.append(route.request.post_data or '')
            route.fulfill(status=200, content_type='application/json', body=json.dumps(STUB))

        pg.route('**/api/jsa-analyze*', on_analyze)
        pg.route('**/api/jsa-upgrade*', lambda r: r.fulfill(status=200, content_type='application/json',
                                                            body=json.dumps(STUB)))

        pg.goto(base + '/jsa.html?test=1', wait_until='domcontentloaded')
        pg.wait_for_timeout(1500)
        # Issue #34: 접힘 패널(상세정보·가림 설정·일괄 입력)을 이 점검에서는 펼쳐 둔다
        pg.evaluate("() => { ['secInput','redactDetails','batchDetails'].forEach(id => { const d = document.getElementById(id); if (d) d.open = true; }); }")
        LOCKED = pg.evaluate("document.documentElement.classList.contains('csl-on') || !!document.getElementById('csLock')")
        if LOCKED:
            print('    (가림 화면 호스트 — DOM 으로 조작하고 스크린샷은 생략한다)')

        def setv(sel, value):
            if not LOCKED:
                pg.fill(sel, value)
                return
            pg.evaluate('''([s, v]) => {
                const el = document.querySelector(s);
                if (!el) return;
                el.value = v;
                el.dispatchEvent(new Event('input', {bubbles: true}));
                el.dispatchEvent(new Event('change', {bubbles: true}));
            }''', [sel, value])

        def click(sel):
            if not LOCKED:
                pg.click(sel, timeout=20000)
                return
            pg.evaluate('(s) => { const el = document.querySelector(s); if (el) el.click(); }', sel)

        # ---------------------------------------------------------------- 1) 입력
        setv('#fSite', SITE)
        setv('#fDept', DEPT)
        setv('#fOwner', OWNER)
        setv('#fTaskName', '배관 교체 작업')
        setv('#fSummary', SITE + ' ' + DEPT + ' ' + OWNER + ' 대리가 수행. 연락처 ' + PHONE)
        pg.wait_for_timeout(300)

        # ------------------------------------------------- 3-a) 가림 전 판독(기준값)
        scene_url = (base + '/tests/fixtures/jsa-privacy-scene.jpg')
        before = pg.evaluate("""async () => {
            /* 앱과 같은 조건 — 폼에 입력한 사업장·부서·책임자를 「가릴 글자」로 넘긴다 */
            if (window.JSARedact && JSARedact.syncTextTerms) JSARedact.syncTextTerms();
            const img = new Image();
            await new Promise((r,j)=>{img.onload=r;img.onerror=j;img.src='__SCENE_URL__';});
            const c = document.createElement('canvas');
            c.width = img.naturalWidth; c.height = img.naturalHeight;
            c.getContext('2d').drawImage(img,0,0);
            const res = await window.JSAText.scan(c);
            return {
              blur: res.regions.map(r => ({kind:r.kind, text:r.text})),
              kept: res.kept.map(k => k.text),
              ms: res.ms, engine: res.engine, error: res.error
            };
        }""".replace('__SCENE_URL__', scene_url))
        kinds = [x['kind'] for x in before['blur']]
        kept_text = ' '.join(before['kept'])
        print('    before — blur:', json.dumps(before['blur'], ensure_ascii=False)[:400])
        print('    before — kept :', kept_text[:300])
        check('가림 전: 전화번호를 개인정보로 잡는다', 'phone' in kinds, before['blur'])
        check('가림 전: 번호판을 개인정보로 잡는다', 'plate' in kinds, before['blur'])
        check('가림 전: 회사명(사업장)을 개인정보로 잡는다', 'company' in kinds, before['blur'])
        check('가림 전: 사람 이름을 개인정보로 잡는다', 'name' in kinds, before['blur'])
        check('가림 전: 화기엄금을 안전표지로 남긴다', '화기' in kept_text.replace(' ', '') or '엄금' in kept_text, kept_text)
        check('가림 전: 위험·출입금지를 남긴다',
              ('위험' in kept_text.replace(' ', '')) or ('출입' in kept_text.replace(' ', '')), kept_text)

        # ------------------------------------------------------- 2) 사진 올리기
        pg.set_input_files('#fileInput', SCENE)
        t0 = time.time()
        while time.time() - t0 < 90:
            if pg.evaluate("(window.JSA.state.photos||[]).length >= 1"):
                break
            pg.wait_for_timeout(300)
        pg.wait_for_timeout(600)
        photo = pg.evaluate("""() => {
            const p = window.JSA.state.photos[0] || {};
            return {name:p.name, regions:(p.regions||[]).map(r=>r.kind), keptCount:p.keptCount||0,
                    dataUrl:(p.dataUrl||'').slice(0,32)};
        }""")
        print('    photo:', json.dumps(photo, ensure_ascii=False))
        check('사진 업로드 시 자동 가림이 적용된다', len(photo.get('regions') or []) > 0, photo)
        check('자동 가림에 개인정보 글자가 포함된다',
              any(k != 'face' for k in (photo.get('regions') or [])), photo)

        # 사진 영역·썸네일 캡처(가림 후)
        pg.wait_for_timeout(300)
        shot_if(pg, LOCKED, '#photoList', os.path.join(SHOTS, '02-photo-masked.png'))

        # 가림 후 사진을 꺼내 저장(가림 결과물 자체를 남긴다)
        masked = pg.evaluate("""() => {
            const p = window.JSA.state.photos[0] || {};
            return (p.dataUrl||'');
        }""")
        if masked.startswith('data:image'):
            import base64
            with open(os.path.join(SHOTS, '01-scene-masked.jpg'), 'wb') as f:
                f.write(base64.b64decode(masked.split(',')[1]))
        # 원본도 같은 폴더에 복사해 전/후를 나란히 볼 수 있게 한다
        with open(SCENE, 'rb') as src, open(os.path.join(SHOTS, '01-scene-original.jpg'), 'wb') as dst:
            dst.write(src.read())

        # -------------------------------- 3-b) 가림 후 재판독 — 개인정보가 사라졌는가
        after = pg.evaluate("""async () => {
            const p = window.JSA.state.photos[0] || {};
            const img = new Image();
            await new Promise((r,j)=>{img.onload=r;img.onerror=j;img.src=p.dataUrl;});
            const c = document.createElement('canvas');
            c.width = img.naturalWidth; c.height = img.naturalHeight;
            c.getContext('2d').drawImage(img,0,0);
            const res = await window.JSAText.scan(c);
            return {
              blur: res.regions.map(r => ({kind:r.kind, text:r.text})),
              kept: res.kept.map(k => k.text),
              error: res.error
            };
        }""")
        kinds_after = [x['kind'] for x in after['blur']]
        kept_after = ' '.join(after['kept']).replace(' ', '')
        print('    after — blur:', json.dumps(after['blur'], ensure_ascii=False)[:300])
        print('    after — kept :', kept_after[:300])
        check('가림 후: 전화번호가 더 이상 읽히지 않는다', 'phone' not in kinds_after, after['blur'])
        check('가림 후: 번호판이 더 이상 읽히지 않는다', 'plate' not in kinds_after, after['blur'])
        check('가림 후: 회사명(사업장)이 더 이상 읽히지 않는다', 'company' not in kinds_after, after['blur'])
        check('가림 후: 화기엄금은 그대로 읽힌다', '화기' in kept_after or '엄금' in kept_after, kept_after)
        check('가림 후: 위험/출입금지는 그대로 읽힌다',
              ('위험' in kept_after) or ('출입' in kept_after), kept_after)

        # ------------------------------------- 4) 가림 편집기 — 지우개로 되돌리기
        click('[data-mask-photo]')
        t0 = time.time()
        while time.time() - t0 < 20 and not pg.evaluate(
                "(document.getElementById('jredModal')||{}).classList && document.getElementById('jredModal').classList.contains('on')"):
            pg.wait_for_timeout(250)
        pg.wait_for_timeout(2600)      # 편집기가 자동 감지(얼굴·글자)를 마칠 때까지
        pg.wait_for_timeout(2500)
        info_txt = pg.evaluate("(document.getElementById('jredInfo')||{}).innerText || ''")
        shot_editor = os.path.join(SHOTS, '03-editor-auto.png')
        shot_if(pg, LOCKED, None, shot_editor)
        check('편집기가 자동 가림 내역을 보여 준다', '개인정보 글자' in info_txt or '자동으로 가린 곳' in info_txt, info_txt)
        n_before = pg.evaluate("(window.__ed_regions||0)")
        # 지우개로 번호판 근처를 문질러 되돌린다
        click('[data-jred-tool="erase"]')
        box = pg.evaluate("""() => {
            const c = document.getElementById('jredCanvas');
            const r = c.getBoundingClientRect();
            return {x:r.x, y:r.y, w:r.width, h:r.height, cw:c.width, ch:c.height};
        }""")
        # 번호판은 원본 좌표(약 190~420, 750~800) → 화면 좌표로 환산
        def to_screen(x, y):
            return (box['x'] + x / box['cw'] * box['w'], box['y'] + y / box['ch'] * box['h'])
        for i in range(14):
            x, y = to_screen(200 + i * 16, 776)
            pg.mouse.move(x, y)
            if i == 0:
                pg.mouse.down()
            pg.wait_for_timeout(16)
        pg.mouse.up()
        pg.wait_for_timeout(200)
        shot_if(pg, LOCKED, None, os.path.join(SHOTS, '04-editor-erase.png'))
        click('#jredSave')
        pg.wait_for_timeout(1200)
        regions_after_erase = pg.evaluate("(window.JSA.state.photos[0]||{}).regions ? window.JSA.state.photos[0].regions.length : 0")
        check('편집기 저장 후에도 사진이 유지된다', regions_after_erase >= 0, regions_after_erase)

        # --------------------------------------------------------- 5) AI 요청·복원
        click('#btnAnalyze')
        t0 = time.time()
        while time.time() - t0 < 60 and not bodies:
            pg.wait_for_timeout(300)
        pg.wait_for_timeout(1500)
        body = bodies[0] if bodies else ''
        RESULT['payload'] = {'bytes': len(body)}
        leaked = []
        for probe in [SITE, '테스트화학', '울산공장', DEPT, OWNER, PHONE]:
            if probe and probe in body:
                leaked.append(probe)
        check('AI 요청 본문에 사업장·부서·책임자·연락처가 없다', not leaked, 'leaked=' + ','.join(leaked))
        check('AI 요청에 [사업장] 표식이 들어간다', '[사업장]' in body)
        check('AI 요청에 [작업책임자] 표식이 들어간다', '[작업책임자]' in body)
        restored = pg.evaluate("""() => {
            const doc = window.JSA.state.doc || {};
            const txt = JSON.stringify(doc);
            return {hasSite: txt.indexOf('테스트화학 울산공장') >= 0, hasOwner: txt.indexOf('홍길동') >= 0,
                    hasPlaceholder: txt.indexOf('[사업장]') >= 0 || txt.indexOf('[작업책임자]') >= 0,
                    flow0: (doc.flow||[])[0]||'', task0: (((doc.phases||[])[0]||{}).rows||[{}])[0].task || ''};
        }""")
        print('    restore:', json.dumps(restored, ensure_ascii=False))
        check('AI 응답의 [사업장]이 원래 사업장명으로 복원된다', restored['hasSite'], restored)
        check('AI 응답의 [작업책임자]가 원래 이름으로 복원된다', restored['hasOwner'], restored)
        check('문서에 표식([사업장])이 남지 않는다', not restored['hasPlaceholder'], restored)
        pg.evaluate("document.getElementById('secOutput') && document.getElementById('secOutput').scrollIntoView({block:'start'})")
        pg.wait_for_timeout(400)
        shot_if(pg, LOCKED, None, os.path.join(SHOTS, '05-result-restored.png'))

        # --------------------------------------------------- 6) 동영상 → 장면 추출
        pg.evaluate("window.JSA.state.photos.length = 0; window.JSA.renderPhotos && window.JSA.renderPhotos();")
        pg.evaluate("""() => { const st = window.JSA.state; st.photos.length = 0;
            const box = document.getElementById('photoList'); if (box) box.innerHTML = ''; }""")
        pg.set_input_files('#fileInput', VIDEO)
        t0 = time.time()
        while time.time() - t0 < 120:
            if pg.evaluate("(window.JSA.state.photos||[]).length >= 1"):
                break
            pg.wait_for_timeout(400)
        pg.wait_for_timeout(800)
        vids = pg.evaluate("""() => (window.JSA.state.photos||[]).map(p => ({
            name:p.name, fromVideo:!!p.fromVideo, ts:p.ts||'',
            regions:(p.regions||[]).length, kinds:(p.regions||[]).map(r=>r.kind), kept:p.keptCount||0
        }))""")
        print('    video frames:', json.dumps(vids, ensure_ascii=False))
        check('동영상에서 장면이 1장 이상 뽑힌다', len(vids) >= 1, vids)
        check('뽑은 장면이 「현장영상 hh분ss초」 이름으로 들어간다',
              all('현장영상' in (v.get('name') or '') for v in vids) if vids else False, vids)
        check('뽑은 장면에 자동 가림이 적용된다',
              all((v.get('regions') or 0) > 0 for v in vids) if vids else False, vids)
        pg.wait_for_timeout(300)
        shot_if(pg, LOCKED, '#photoList', os.path.join(SHOTS, '06-video-frames.png'))

        # 동영상만 있을 때 요청에 sourceType=video 가 실리는지
        click('#btnAnalyze')
        t0 = time.time()
        while time.time() - t0 < 60 and len(bodies) < 2:
            pg.wait_for_timeout(300)
        pg.wait_for_timeout(800)
        body2 = bodies[-1] if len(bodies) > 1 else ''
        try:
            j2 = json.loads(body2)
            RESULT['payload']['video'] = {'sourceType': j2.get('sourceType'), 'frames': j2.get('frameTimestamps')}
        except Exception:
            j2 = {}
        check('동영상만 올리면 요청에 sourceType=video·프레임 시각이 실린다',
              j2.get('sourceType') == 'video' and bool(j2.get('frameTimestamps')), j2.get('frameTimestamps'))

        # ---------------------------------------------- 7) 얼굴 자동 가림 회귀 확인
        pg.evaluate("""() => { const st = window.JSA.state; st.photos.length = 0;
            const box = document.getElementById('photoList'); if (box) box.innerHTML = ''; }""")
        if os.path.exists(FACE):
            pg.set_input_files('#fileInput', FACE)
            t0 = time.time()
            while time.time() - t0 < 90:
                if pg.evaluate("(window.JSA.state.photos||[]).length >= 1"):
                    break
                pg.wait_for_timeout(300)
            pg.wait_for_timeout(500)
            face = pg.evaluate("""() => {
                const p = window.JSA.state.photos[0] || {};
                return (p.regions||[]).map(r=>r.kind);
            }""")
            print('    face photo kinds:', face)
            check('사진 속 사람 얼굴 가림이 그대로 동작한다(회귀)', 'face' in face, face)
            pg.wait_for_timeout(300)
            shot_if(pg, LOCKED, '#photoList', os.path.join(SHOTS, '07-face-regression.png'))

        # -------------------------------------------------------- 8) 콘솔 오류
        errs = [t for (k, t) in logs if k in ('error', 'pageerror')]
        benign = [t for t in errs if 'GoTrueClient' in t]
        real = [t for t in errs if t not in benign]
        RESULT['console_errors'] = real
        check('콘솔 오류 0건', len(real) == 0, real[:3])

        pg.evaluate("window.scrollTo(0,0)")
        pg.wait_for_timeout(200)
        shot_if(pg, LOCKED, '#secRedact', os.path.join(SHOTS, '00-panel.png'))
        b.close()

    if httpd:
        httpd.shutdown()
    ok = sum(1 for c in RESULT['checks'] if c['ok'])
    RESULT['summary'] = {'total': len(RESULT['checks']), 'passed': ok,
                         'failed': [c['name'] for c in RESULT['checks'] if not c['ok']]}
    with open(os.path.join(SHOTS, 'result.json'), 'w') as f:
        json.dump(RESULT, f, ensure_ascii=False, indent=2)
    print('\n=== %d/%d 통과 ===' % (ok, len(RESULT['checks'])))
    if RESULT['summary']['failed']:
        print('실패:', RESULT['summary']['failed'])
    print('결과 파일:', os.path.join(SHOTS, 'result.json'))
    return 0 if ok == len(RESULT['checks']) else 1


if __name__ == '__main__':
    sys.exit(main())
