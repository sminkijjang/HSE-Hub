#!/usr/bin/env python3
"""PR #52 회귀 확인 — css/components.css 의 모바일 표 규칙에서 서식 표만 뺐을 때
다른 화면(위험성평가 risk.html)의 넓은 표는 예전처럼 표 영역만 가로 스크롤되는지."""
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Q(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


httpd = ThreadingHTTPServer(("127.0.0.1", 0), partial(Q, directory=ROOT))
threading.Thread(target=httpd.serve_forever, daemon=True).start()
port = httpd.server_address[1]

JS = r"""
() => {
  const t = document.querySelector('main table');
  if (!t) return {table: null};
  const cs = getComputedStyle(t);
  const groups = [...t.querySelectorAll('thead, tbody')].map(g => getComputedStyle(g).display);
  return { cls: t.className, display: cs.display, overflowX: cs.overflowX,
           groupDisplay: groups, scrolls: t.scrollWidth > t.clientWidth };
}
"""

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    page.route("**/*", lambda r: r.abort() if any(d in r.request.url for d in
               ("supabase.co", "fonts.googleapis", "fonts.gstatic")) else r.continue_())
    page.on("dialog", lambda d: d.accept())
    page.goto(f"http://127.0.0.1:{port}/risk.html", wait_until="load")
    page.wait_for_timeout(1500)
    print("risk.html:", page.evaluate(JS))
    ctx.close(); b.close()
httpd.shutdown()
