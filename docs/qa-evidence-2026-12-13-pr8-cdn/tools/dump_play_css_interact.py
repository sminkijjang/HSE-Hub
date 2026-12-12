#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""동적 상태(탭 전환·모달·과정 진입)까지 포함한 Tailwind Play CSS 추출 + 스크린샷.

- baseline 트리(Play CDN)에서 상호작용을 걸어 DOM 을 늘린 뒤, 런타임 생성 CSS 를 덤프한다.
- 덤프한 CSS 를 정적 빌드 CSS 와 규칙 단위로 비교(cssdiff.py)해 '동적 클래스 누락' 이 없는지 본다.
"""
import asyncio, functools, os, sys, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/tmp/pwlibs/root/usr/lib/x86_64-linux-gnu")
from playwright.async_api import async_playwright

PORT = 8985
JS = r"""() => {
  const out = [];
  document.querySelectorAll('style').forEach(s => {
    const t = s.textContent || '';
    if (t.includes('--tw-ring-offset-width')) out.push({len: t.length, css: t});
  });
  out.sort((a,b)=>b.len-a.len);
  return out[0] ? out[0].css : '';
}"""

CLICKS = {
    "index": ['[data-tab="recent"]', '[data-tab="board"]', '[data-tab="laws"]', '[data-tab="chem"]',
              '[data-tab="lessons"]', '[data-tab="briefing"]', '#boardList article button, #boardList button',
              'button[onclick*="HB.openPost"]'],
    "edu": ['[data-course]', '.gtab', 'button:has-text("시작")'],
    "risk": ['.gtab', '[data-module]', 'button:has-text("시작")'],
    "jsa": ['[data-tab]', 'button:has-text("저장")', 'button:has-text("검색")'],
}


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
            for pn, sels in CLICKS.items():
                await page.goto(f"http://localhost:{PORT}/{pn}.html", wait_until="load", timeout=60000)
                await page.wait_for_timeout(2500)
                clicked = []
                for sel in sels:
                    try:
                        loc = page.locator(sel)
                        n = await loc.count()
                        for i in range(min(n, 3)):
                            try:
                                await loc.nth(i).click(timeout=2500)
                                clicked.append(sel)
                                await page.wait_for_timeout(400)
                            except Exception:
                                break
                    except Exception:
                        pass
                await page.wait_for_timeout(1200)
                css = await page.evaluate(JS)
                open(os.path.join(outdir, f"{pn}.interact.css"), "w", encoding="utf-8").write(css)
                await page.screenshot(path=os.path.join(outdir, f"{pn}.interact.png"), full_page=True)
                print(pn, "clicks:", len(clicked), "css:", len(css), sorted(set(clicked))[:6])
            await b.close()
    finally:
        srv.shutdown()

asyncio.run(main(sys.argv[1], sys.argv[2]))
