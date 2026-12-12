#!/usr/bin/env python3
"""재생 중 자막이 바뀔 때마다 화면을 저장한다.
   사용: python3 tests/capture_steps.py cert-law1 1 3 --prefix shot
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('CAP_PORT', '8810'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

course = sys.argv[1] if len(sys.argv) > 1 else 'cert-law1'
seq = int(sys.argv[2]) if len(sys.argv) > 2 else 1
slide = int(sys.argv[3]) if len(sys.argv) > 3 else 3
prefix = sys.argv[sys.argv.index('--prefix') + 1] if '--prefix' in sys.argv else 'step'
maxt = float(sys.argv[sys.argv.index('--max') + 1]) if '--max' in sys.argv else 90

os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.5)

from playwright.sync_api import sync_playwright  # noqa: E402

STATE = r"""
() => {
  const r = window.EDU && EDU.state && EDU.state.reveal;
  const cap = (document.getElementById('pCapCount') || {}).textContent || '';
  if (!r) return {cap: cap, units: 0, shown: 0};
  return {cap: cap, units: r.units.length,
    shown: r.units.filter(u => u.el.classList.contains('in')).length};
}
"""

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1280, 'height': 900})
    pg.goto('http://127.0.0.1:%d/edu.html#/learn/%s/%d' % (PORT, course, seq))
    seed = {"v": 2, "courses": {course: {"modules": {str(i): {"done": True} for i in range(24)}}},
            "certs": [], "migrated": False,
            "settings": {"mode": "preview", "dwell": 0, "gate": "voice", "voice": "hyunsu"}}
    pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(seed))
    pg.reload(); pg.wait_for_timeout(1600)
    if slide != 1:
        pg.evaluate("i => EDU.goSlide(i)", slide - 1); pg.wait_for_timeout(500)
    if not pg.evaluate("() => !!document.querySelector('#btnTts.on')"):
        pg.evaluate("() => document.querySelector('#btnTts').click()")
    t0 = time.time()
    seen = set()
    while time.time() - t0 < maxt:
        st = pg.evaluate(STATE)
        cap = st.get('cap', '').strip()
        if cap and cap not in seen:
            seen.add(cap)
            path = os.path.join(ROOT, 'browser', '%s-%s.png' % (prefix, cap.replace(' / ', '-')))
            pg.wait_for_timeout(450)      # 페이드 완료 뒤 촬영
            pg.screenshot(path=path)
            st2 = pg.evaluate(STATE)
            print('자막 %-6s 표시 %d/%d  → %s' % (cap, st2['shown'], st2['units'], os.path.basename(path)))
            parts = cap.split('/')
            if len(parts) == 2 and parts[0].strip() == parts[1].strip() and st2['shown'] == st2['units']:
                break
        time.sleep(0.2)
    b.close()
