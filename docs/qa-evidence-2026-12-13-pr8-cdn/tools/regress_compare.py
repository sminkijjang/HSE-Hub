#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PR #8 회귀 측정 — 기준(main) 대비 가로 넘침·터치 영역·콘솔 오류.

같은 측정기를 두 작업 폴더에 그대로 돌려 수치를 비교한다(절대값 판정 대신 기준선 대비).
사용:
  python3 tools/regress_compare.py /workspace/tmp/wt-pr8-main     > verify-regress-main.json
  python3 tools/regress_compare.py /workspace/tmp/hse-hub-pr8-rebase > verify-regress-head.json
"""
import asyncio
import functools
import json
import os
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/tmp/pwlibs/root/usr/lib/x86_64-linux-gnu")
from playwright.async_api import async_playwright  # noqa: E402

PORT = 8942
IPHONE_UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 "
             "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1")
PAGES = ["index.html#board", "edu.html#/course/cert-guide1", "risk.html", "jsa.html"]
VIEWPORTS = [(320, 568), (360, 640), (390, 844), (768, 1024), (1024, 768), (1440, 900)]


def serve(root):
    class Q(SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    srv = ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Q, directory=root))
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


TAP_JS = """() => {
  const out = [];
  document.querySelectorAll('a, button, [role=button], input[type=button], label[for]').forEach(el => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    if (r.width < 1 || r.height < 1 || st.visibility === 'hidden' || st.display === 'none') return;
    if (r.bottom < 0 || r.top > innerHeight * 1.2) return;      // 화면 밖(먼 섹션) 제외
    const t = (el.textContent || el.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ').slice(0, 18);
    out.push({ text: t, w: Math.round(r.width), h: Math.round(r.height) });
  });
  return out;
}"""


async def run(root):
    srv = serve(root)
    res = {"root": root, "views": {}, "console": {}, "touch": {}}
    try:
        async with async_playwright() as pw:
            b = await pw.chromium.launch(args=["--no-sandbox"])
            ctx = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                      is_mobile=True, has_touch=True, user_agent=IPHONE_UA,
                                      locale="ko-KR", timezone_id="Asia/Seoul")
            page = await ctx.new_page()
            errors = []
            page.on("console", lambda m: errors.append(m.text[:160]) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append("pageerror:" + str(e)[:160]))
            for pg in PAGES:
                over = {}
                for w, h in VIEWPORTS:
                    await page.set_viewport_size({"width": w, "height": h})
                    errors.clear()
                    await page.goto(f"http://localhost:{PORT}/{pg}", wait_until="load", timeout=60000)
                    await page.wait_for_timeout(1800 if "#" in pg else 1200)
                    over[f"{w}x{h}"] = await page.evaluate(
                        "() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)")
                    if w == 390:
                        res["touch"][pg] = [t for t in await page.evaluate(TAP_JS) if t["h"] < 44 or t["w"] < 44]
                        res["console"][pg] = sorted(set(errors))[:8]
                res["views"][pg] = over
            await b.close()
    finally:
        srv.shutdown()
    return res


async def main():
    r = await run(sys.argv[1])
    print(json.dumps(r, ensure_ascii=False, indent=1))


asyncio.run(main())
