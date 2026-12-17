#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""디버그 — 문서 한 장에서 줄·단어·판정·가림 상자를 그대로 본다."""
import base64
import http.server
import json
import os
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, *a):
        pass


def main():
    img_path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        ROOT, "deliverables", "p02-doc-mask", "test-jsa-document-fake.jpg")
    b64 = base64.b64encode(open(img_path, "rb").read()).decode()
    with socketserver.TCPServer(("127.0.0.1", 0), Handler) as httpd:
        port = httpd.server_address[1]
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path=os.environ.get("PW_EXE"), args=["--no-sandbox"])
            pg = b.new_page()
            pg.goto("http://127.0.0.1:%d/jsa.html" % port, wait_until="domcontentloaded")
            pg.wait_for_timeout(1500)
            out = pg.evaluate("""async (b64) => {
              const img = new Image();
              await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/jpeg;base64,' + b64; });
              const c = document.createElement('canvas');
              c.width = img.naturalWidth; c.height = img.naturalHeight;
              c.getContext('2d').drawImage(img, 0, 0);
              JSAText.setTerms({ site: '대한테크 시화공장', dept: '산업안전팀', owner: '홍길동', extra: ['㈜대한테크'] });
              // 내부 함수를 직접 볼 수는 없으니 scanDoc 결과 + 단어 위치를 따로 받는다
              const T = window.Tesseract;
              const scan = await JSAText.scanDoc(c, { side: 1600, detail: true });
              return { detail: scan.detail, lines: scan.lines };
            }""", b64)
            print(json.dumps(out, ensure_ascii=False, indent=1)[:12000])
            b.close()


if __name__ == "__main__":
    main()
