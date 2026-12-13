#!/usr/bin/env python3
"""PR #9 rebase(cce2279) QA 3/3 — 타 과정 회귀(웹 + PPTX).

대상: regular-worker 8교시 · cert-law1 4교시 · crane 9교시 · crane 1교시 · pro-risk 1교시
  · 웹: 390×844 에서 15장 로드, 가로 넘침 0, JS 오류 0
  · PPTX: 실제 생성물을 python-pptx 로 열어 장수·말줄임표 0 확인
결과: ../regression/summary.json, ../regression/*.png, ../pptx/<course>_<lesson>.pptx
"""
import base64, json, os, sys, threading, time

sys.path.insert(0, '/workspace/tmp/rev3-qa')
from server import serve  # noqa: E402

ROOT = '/workspace/tmp/hse-hub-onboarding-pilot'
OUT = os.path.join(ROOT, 'docs/qa-evidence-2026-12-13-pr9-rebase-cce2279/regression')
PPT = os.path.join(ROOT, 'docs/qa-evidence-2026-12-13-pr9-rebase-cce2279/pptx')
PORT = 8877
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
os.environ['LD_LIBRARY_PATH'] = ('/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:'
                                 '/workspace/work/libs/usr/lib/x86_64-linux-gnu:' +
                                 os.environ.get('LD_LIBRARY_PATH', ''))

TARGETS = [('regular-worker', 8), ('cert-law1', 4), ('crane', 9), ('crane', 1), ('pro-risk', 1)]


def ppt_info(path):
    from pptx import Presentation
    prs = Presentation(path)
    texts = []
    for s in prs.slides:
        for sh in s.shapes:
            if sh.has_text_frame:
                texts += [p.text for p in sh.text_frame.paragraphs]
    return {'slides': len(prs.slides), 'texts': len(texts),
            'ellipsis': len([t for t in texts if '…' in t or '...' in t]),
            'bytes': os.path.getsize(path)}


def main():
    os.makedirs(OUT, exist_ok=True); os.makedirs(PPT, exist_ok=True)
    threading.Thread(target=lambda: serve(PORT).serve_forever(), daemon=True).start()
    time.sleep(0.4)
    from playwright.sync_api import sync_playwright
    rows = []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME,
                              args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
        for cid, lesson in TARGETS:
            errs = []
            seed = {"v": 2, "courses": {cid: {"modules": {str(i): {"done": True} for i in range(1, 17)}}},
                    "certs": [], "migrated": False,
                    "settings": {"mode": "preview", "dwell": 0, "gate": "voice", "voice": "hyunsu"}}
            pg = b.new_page(viewport={'width': 390, 'height': 844})
            pg.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
            pg.on('console', lambda m: errs.append(f'console.error: {m.text}')
                  if m.type == 'error' and 'Failed to load resource' not in m.text else None)
            pg.goto(f'http://127.0.0.1:{PORT}/edu.html#/learn/{cid}/{lesson}')
            pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(seed))
            pg.reload(); pg.wait_for_timeout(1900)
            n = pg.evaluate("() => (EDU._module() ? EDU._module().slides.length : 0)")
            ovf = pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
            pg.screenshot(path=os.path.join(OUT, f'{cid}_{lesson}_s01.png'))
            res = pg.evaluate(f"() => EDU._pptB64('{cid}', {int(lesson)})")
            path = os.path.join(PPT, f'{cid}_{lesson}.pptx')
            open(path, 'wb').write(base64.b64decode(res['base64']))
            info = ppt_info(path)
            rows.append({'course': cid, 'lesson': lesson, 'web_slides': n, 'overflow': ovf,
                         'js_errors': errs, 'pptx': info})
            print(cid, lesson, 'slides', n, 'ovf', ovf, 'pptx', info, 'errs', len(errs))
            pg.close()
        b.close()
    json.dump({'checked_at': '2026-12-13', 'base_main': 'cce2279', 'rows': rows},
              open(os.path.join(OUT, 'summary.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
