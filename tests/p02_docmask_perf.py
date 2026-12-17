#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""가림 처리 속도 실측 — 문서 한 장(maskDocDataUrl)과 경로별 걸린 시간."""
import base64
import http.server
import json
import os
import socketserver
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "deliverables", "p02-doc-mask")


class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, *a):
        pass


def main():
    b64 = base64.b64encode(open(os.path.join(OUT, "test-jsa-document-fake.jpg"), "rb").read()).decode()
    with socketserver.TCPServer(("127.0.0.1", 0), H) as httpd:
        port = httpd.server_address[1]
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path=os.environ.get("PW_EXE"), args=["--no-sandbox"])
            pg = b.new_page()
            pg.goto("http://127.0.0.1:%d/jsa.html" % port, wait_until="domcontentloaded")
            pg.wait_for_timeout(1500)
            out = pg.evaluate("""async (b64) => {
              const url = 'data:image/jpeg;base64,' + b64;
              JSARedact.setTerms('㈜대한테크, 대한테크');
              const D = document.createElement('canvas');
              const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
              const rows = [];
              for (const side of [1280, 1600]) {
                const sc = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
                D.width = Math.round(img.naturalWidth * sc); D.height = Math.round(img.naturalHeight * sc);
                D.getContext('2d').drawImage(img, 0, 0, D.width, D.height);
                const u2 = D.toDataURL('image/jpeg', 0.82);
                const t0 = performance.now();
                const r = await JSARedact.maskDocDataUrl(u2, { w: D.width, h: D.height, form: { site: '대한테크 시화공장', dept: '산업안전팀', owner: '홍길동' } });
                rows.push({ side: side, w: D.width, h: D.height, ms: Math.round(performance.now() - t0), count: r.count, faces: r.faces, text: r.text, kept: r.keptCount, engine: r.engine });
              }
              return rows;
            }""", b64)
            print(json.dumps(out, ensure_ascii=False, indent=1))
            b.close()


if __name__ == "__main__":
    main()
