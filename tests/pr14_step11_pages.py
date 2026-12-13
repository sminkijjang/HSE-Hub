#!/usr/bin/env python3
"""Step 11 — 하위 페이지(edu·risk·jsa) 모바일 입력창 16px·가로 넘침 확인."""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import local_server  # noqa: E402

PORT = int(os.environ.get('PR14_PORT', '8877'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
from playwright.sync_api import sync_playwright  # noqa: E402


class H(local_server.H):
    def do_GET(self):
        if self.path.startswith('/api/'):
            body = json.dumps({'ok': True, 'briefings': [], 'accidents': [], 'items': []}).encode()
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
    for page in ['edu.html', 'risk.html', 'jsa.html']:
        ctx = b.new_context(viewport={'width': 390, 'height': 844})
        pg = ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        pg.goto(BASE + '/' + page, wait_until='domcontentloaded')
        pg.wait_for_timeout(2600)
        small = pg.evaluate("""() => {
          const bad = [];
          document.querySelectorAll('input,textarea,select').forEach(el => {
            if (el.offsetParent === null) return;
            const t = (el.getAttribute('type')||'').toLowerCase();
            if (['checkbox','radio','range','color','file','button','submit','reset','image'].indexOf(t) > -1) return;
            const fs = parseFloat(getComputedStyle(el).fontSize);
            if (!(fs >= 16)) bad.push((el.id||el.tagName)+':'+fs);
          });
          return bad;
        }""")
        ov = pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        # AI 패널 열어 BYOK 안내·겹침 확인
        pg.evaluate("() => window.HAI && HAI.open()")
        pg.wait_for_timeout(500)
        tip = pg.evaluate("""() => { const t = document.getElementById('hseAgentByokTip');
            if (!t) return 'none'; const r = t.getBoundingClientRect();
            const p = document.querySelector('.hb-ai-form').getBoundingClientRect();
            const i = document.getElementById('hseAgentInput').getBoundingClientRect();
            return {hidden: t.hidden, h: Math.round(r.height), tipBottom: Math.round(r.bottom),
                    formTop: Math.round(p.top), inputTop: Math.round(i.top)}; }""")
        print(page, 'small:', small, 'overflow:', ov, 'tip:', tip, 'errs:', errs[:3])
        ctx.close()
    b.close()
srv.shutdown()
