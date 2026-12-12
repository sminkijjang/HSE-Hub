#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""각 페이지에서 Tailwind Play CDN 이 런타임 생성한 <style> 만 뽑아 저장 (5차 커버리지 측정용).

사용: python3 tools/dump_play_css.py <이전(Play CDN) 트리> <출력 폴더>
"""
import asyncio, functools, os, sys, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/tmp/pwlibs/root/usr/lib/x86_64-linux-gnu")
from playwright.async_api import async_playwright

PORT = 8979
PAGES = [("index", "index.html#briefing"), ("edu", "edu.html"), ("risk", "risk.html"), ("jsa", "jsa.html")]
JS = r"""() => {
  const out = [];
  document.querySelectorAll('style').forEach(s => {
    const t = s.textContent || '';
    if (t.includes('--tw-ring-offset-width')) out.push({len: t.length, css: t});
  });
  return out;
}"""


def serve(root):
    class Q(SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Q, directory=root))
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


async def main(root, outdir):
    os.makedirs(outdir, exist_ok=True)
    srv = serve(root)
    try:
        async with async_playwright() as pw:
            b = await pw.chromium.launch(args=["--no-sandbox"])
            ctx = await b.new_context(viewport={"width": 1440, "height": 900}, locale="ko-KR")
            page = await ctx.new_page()
            for pn, path in PAGES:
                await page.goto(f"http://localhost:{PORT}/{path}", wait_until="load", timeout=60000)
                await page.wait_for_timeout(2500)
                blocks = await page.evaluate(JS)
                blocks.sort(key=lambda x: -x["len"])
                css = blocks[0]["css"] if blocks else ""
                open(os.path.join(outdir, f"{pn}.tw-only.css"), "w", encoding="utf-8").write(css)
                print(pn, "styles:", len(blocks), "len:", len(css))
            await b.close()
    finally:
        srv.shutdown()

asyncio.run(main(sys.argv[1], sys.argv[2]))
