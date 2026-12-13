#!/usr/bin/env python3
"""PR #14 Step 11 대표 스크린샷 — 통합 검색(390·1440)·작업공간·AI 패널 BYOK 안내."""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import local_server  # noqa: E402

PORT = int(os.environ.get('PR14_PORT', '8871'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
OUT = os.path.join(ROOT, 'deliverables', 'pr14-step11')
os.makedirs(OUT, exist_ok=True)
from playwright.sync_api import sync_playwright  # noqa: E402


class H(local_server.H):
    def do_GET(self):
        for pre in ('/api/law-search', '/api/live-news'):
            if self.path.startswith(pre):
                body = json.dumps({'ok': True, 'briefings': [], 'accidents': [], 'items': [], 'kosha': [], 'intl': []}).encode()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
        return super().do_GET()

    def do_POST(self):
        n = int(self.headers.get('Content-Length') or 0)
        self.rfile.read(n)
        body = b'{"ok":false,"error":"stub"}'
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


srv = ThreadingHTTPServer(('127.0.0.1', PORT), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
time.sleep(0.4)
BASE = 'http://127.0.0.1:%d' % PORT

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    for w, h in [(390, 844), (1440, 900)]:
        tag = '%dx%d' % (w, h)
        ctx = b.new_context(viewport={'width': w, 'height': h})
        pg = ctx.new_page()
        pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
        pg.wait_for_timeout(1600)
        for q in ['벤젠', '추락']:
            pg.fill('#searchInput', q)
            pg.wait_for_timeout(1500)
            pg.screenshot(path=os.path.join(OUT, 'search-%s-%s.png' % (q, tag)))
            if w == 390:
                pg.screenshot(path=os.path.join(OUT, 'search-%s-%s-full.png' % (q, tag)), full_page=True)
        pg.evaluate("() => HAI.open()")
        pg.wait_for_timeout(700)
        pg.screenshot(path=os.path.join(OUT, 'ai-panel-byok-%s.png' % tag))
        pg.click('.hb-ai-tip-btn')
        pg.wait_for_timeout(800)
        pg.screenshot(path=os.path.join(OUT, 'byok-guide-%s.png' % tag))
        ctx.close()
    b.close()
srv.shutdown()
print('shots ok')
