#!/usr/bin/env python3
"""포털 첫 화면 스크린샷 (로컬 정적 서버 + 헤드리스 크롬).
   사용: python3 tests/portal_shots.py [--prefix before] [--width 1440,390]
"""
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('PORTAL_PORT', '8821'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')

prefix = 'portal'
if '--prefix' in sys.argv:
    prefix = sys.argv[sys.argv.index('--prefix') + 1]
widths = [1440, 390]
if '--width' in sys.argv:
    widths = [int(x) for x in sys.argv[sys.argv.index('--width') + 1].split(',')]
outdir = os.path.join(ROOT, 'browser')
os.makedirs(outdir, exist_ok=True)

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.5)

from playwright.sync_api import sync_playwright  # noqa: E402

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    for w in widths:
        pg = b.new_page(viewport={'width': w, 'height': 900 if w > 700 else 844})
        pg.goto(f'http://127.0.0.1:{PORT}/index.html', wait_until='networkidle', timeout=60000)
        pg.wait_for_timeout(2500)
        path = os.path.join(outdir, f'{prefix}-{w}.png')
        pg.screenshot(path=path, full_page=(w < 700))
        print('shot', path)
        pg.close()
    b.close()
