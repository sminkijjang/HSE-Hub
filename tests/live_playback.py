#!/usr/bin/env python3
"""실제 재생으로 순차 등장을 확인한다(로컬 서버 + 무음 TTS 스텁).
   사용: python3 tests/live_playback.py cert-law1 2 7 [--headful-shot out.png]
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('PLAY_PORT', '8799'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

course = sys.argv[1] if len(sys.argv) > 1 else 'cert-law1'
seq = int(sys.argv[2]) if len(sys.argv) > 2 else 2
slide = int(sys.argv[3]) if len(sys.argv) > 3 else 7
shot_prefix = sys.argv[sys.argv.index('--shot') + 1] if '--shot' in sys.argv else 'reveal'

os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.5)

from playwright.sync_api import sync_playwright  # noqa: E402

STATE = r"""
() => {
  const r = window.EDU && EDU.state && EDU.state.reveal;
  const cap = (document.getElementById('pCapCount') || {}).textContent || '';
  if (!r) return {cap: cap, noReveal: true};
  return {
    cap: cap,
    units: r.units.length,
    shown: r.units.filter(u => u.el.classList.contains('in')).length,
    hidden: r.units.map((u, i) => u.el.classList.contains('in') ? null : i).filter(x => x !== null),
    rows: Array.from(document.querySelectorAll('.check-table tbody tr')).map(tr => ({
      shown: tr.classList.contains('in'),
      text: (tr.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40)
    })),
    pos: r.pos
  };
}
"""

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1280, 'height': 900})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://127.0.0.1:%d/edu.html#/learn/%s/%d' % (PORT, course, seq))
    seed = {"v": 2, "courses": {course: {"modules": {str(i): {"done": True} for i in range(24)}}},
            "certs": [], "migrated": False,
            "settings": {"mode": "preview", "dwell": 0, "gate": "voice", "voice": "hyunsu"}}
    pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(seed))
    pg.reload(); pg.wait_for_timeout(1800)
    if slide != 1:
        pg.evaluate("i => EDU.goSlide(i)", slide - 1); pg.wait_for_timeout(600)
    # 재생 시작(음성)
    if not pg.evaluate("() => !!document.querySelector('#btnTts.on')"):
        pg.evaluate("() => document.querySelector('#btnTts').click()")
    t0 = time.time()
    seen = {}
    shot_at = {}
    while time.time() - t0 < 120:
        st = pg.evaluate(STATE)
        cap = st.get('cap', '')
        if cap and cap not in seen:
            seen[cap] = st
            print('[%5.1fs] 자막 %-6s 표시 %d/%d  숨김=%s' % (time.time() - t0, cap, st['shown'], st['units'], st['hidden']))
            if cap.startswith(str(len(st.get('rows', [])) and '') or '') and False:
                pass
        # 마지막 자막에 들어선 순간 스크린샷
        total = st.get('cap', '').split('/')
        if len(total) == 2 and total[0].strip().isdigit() and total[0].strip() == total[1].strip():
            key = 'last'
            if key not in shot_at:
                path = os.path.join(ROOT, 'browser', '%s-last.png' % shot_prefix)
                pg.screenshot(path=path, full_page=False)
                shot_at[key] = path
                print('   → 마지막 자막 시작 스크린샷:', path)
            if st['shown'] == st['units']:
                break
        time.sleep(0.25)
    print('rows:', json.dumps(st.get('rows'), ensure_ascii=False))
    print('page errors:', errs)
    b.close()
