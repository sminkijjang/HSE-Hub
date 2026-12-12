#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PR #8 — 스타일 CDN(cdn.tailwindcss.com · fonts.googleapis.com · fonts.gstatic.com) 실패 시
4개 화면(index·edu·risk·jsa)이 PC(1440×900)·모바일(390×844)에서 어떻게 보이는지 측정한다.

측정 항목(시나리오마다)
  · 가로 넘침(px) = scrollWidth - clientWidth
  · 문서 높이, 헤더 높이, 주요 랜드마크 rect(.hb-header/.hb-nav/main 첫 섹션)
  · 본문 적용 폰트(font-family)와 실제 로드된 폰트 패밀리(Noto Sans KR 여부)
  · Tailwind 전역 존재 여부(typeof window.tailwind)
  · 겹침(overlap) — 화면 안에서 보이는 글자 요소끼리 사각형이 30% 이상 겹치는 쌍
  · normal 대비 스크린샷 픽셀 차이 비율(diff_ratio: 평균 절대차 / 255, changed: 차이>8 픽셀 비율)
  · 콘솔 오류 수

시나리오
  normal      : 차단 없음
  notailwind  : cdn.tailwindcss.com 만 차단
  nofonts     : fonts.googleapis.com · fonts.gstatic.com 만 차단
  nostylecdn  : 위 셋 모두 차단
  allcdn      : 스타일 CDN + 라이브러리 CDN(jsdelivr·unpkg·cdnjs·fastly·gcore 등) 전부 차단

사용:
  LD_LIBRARY_PATH=/workspace/tmp/pwlibs/root/usr/lib/x86_64-linux-gnu \
  python3 tools/cdn_style_qa.py <ROOT> <OUT.json> [--shots DIR] [--scenarios normal,nostylecdn]
"""
import asyncio
import functools
import json
import os
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/tmp/pwlibs/root/usr/lib/x86_64-linux-gnu")
from playwright.async_api import async_playwright  # noqa: E402

PORT = 8951
PAGES = [("index", "index.html#briefing"), ("edu", "edu.html"), ("risk", "risk.html"), ("jsa", "jsa.html")]
VIEWPORTS = [(1440, 900), (390, 844)]
BLOCK = {
    "notailwind": ["cdn.tailwindcss.com"],
    "nofonts": ["fonts.googleapis.com", "fonts.gstatic.com"],
    "nostylecdn": ["cdn.tailwindcss.com", "fonts.googleapis.com", "fonts.gstatic.com"],
    # 5차: 정적 CSS 내장 뒤 '외부 CDN 전면 차단' — 스타일·폰트 + 라이브러리 CDN 전부
    "allcdn": ["cdn.tailwindcss.com", "fonts.googleapis.com", "fonts.gstatic.com",
               "cdn.jsdelivr.net", "fastly.jsdelivr.net", "gcore.jsdelivr.net",
               "unpkg.com", "cdnjs.cloudflare.com", "esm.sh", "cdn.skypack.dev"],
}

PROBE = r"""() => {
  const vis = el => {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0' && r.width > 0 && r.height > 0;
  };
  const rect = el => { const r = el.getBoundingClientRect(); return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}; };
  const out = {};
  const de = document.documentElement;
  out.overflow = Math.max(0, de.scrollWidth - de.clientWidth);
  out.docH = de.scrollHeight;
  out.tailwind = typeof window.tailwind;
  out.bodyFont = getComputedStyle(document.body).fontFamily;
  out.loadedFonts = (document.fonts ? Array.from(document.fonts) : []).filter(f => f.status === 'loaded').map(f => f.family).filter((v,i,a)=>a.indexOf(v)===i);
  const head = document.querySelector('.hb-header') || document.querySelector('header');
  out.header = head && vis(head) ? rect(head) : null;
  const nav = document.querySelector('.hb-nav');
  out.nav = nav && vis(nav) ? rect(nav) : null;
  out.main = (() => { const m = document.querySelector('main'); return m && vis(m) ? rect(m) : null; })();
  // 화면 안 글자 요소 겹침
  const els = [];
  document.querySelectorAll('body *').forEach(el => {
    const own = Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim().length > 1);
    if (!own || !vis(el)) return;
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) return;          // 화면 밖 제외
    if (r.width < 12 || r.height < 10) return;
    const s = getComputedStyle(el);
    if (s.position === 'fixed' || s.position === 'sticky') return;  // 고정 헤더는 본문과 겹치는 게 정상
    els.push({ el, r, t: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 24) });
  });
  const ov = [];
  for (let i = 0; i < els.length; i++) {
    for (let j = i + 1; j < els.length; j++) {
      const a = els[i], b = els[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (x <= 0 || y <= 0) continue;
      const inter = x * y, small = Math.min(a.r.width * a.r.height, b.r.width * b.r.height);
      if (inter / small >= 0.3) ov.push({ a: a.t, b: b.t, ratio: Math.round(inter / small * 100) / 100 });
    }
  }
  out.overlaps = ov.slice(0, 12);
  out.overlapCount = ov.length;
  return out;
}"""


def serve(root):
    class Q(SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    srv = ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Q, directory=root))
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


async def run(root, scenarios, shots_dir=None):
    res = {"root": root, "started": time.strftime("%Y-%m-%d %H:%M:%S"), "scenarios": {}}
    srv = serve(root)
    try:
        async with async_playwright() as pw:
            b = await pw.chromium.launch(args=["--no-sandbox"])
            for sc in scenarios:
                res["scenarios"][sc] = {}
                for name, vw in [("pc", (1440, 900)), ("mobile", (390, 844))]:
                    ctx = await b.new_context(viewport={"width": vw[0], "height": vw[1]}, device_scale_factor=1,
                                              is_mobile=(vw[0] < 600), has_touch=(vw[0] < 600), locale="ko-KR",
                                              timezone_id="Asia/Seoul")
                    host_block = BLOCK.get(sc, [])

                    async def handler(route):
                        host = urlparse(route.request.url).hostname or ""
                        if host in host_block:
                            await route.abort()
                        else:
                            await route.continue_()

                    if host_block:
                        await ctx.route("**/*", handler)
                    page = await ctx.new_page()
                    errs = []
                    page.on("console", lambda m: errs.append(m.text[:160]) if m.type == "error" else None)
                    page.on("pageerror", lambda e: errs.append("pageerror:" + str(e)[:160]))
                    res["scenarios"][sc][name] = {}
                    for pname, path in PAGES:
                        await page.goto(f"http://localhost:{PORT}/{path}", wait_until="load", timeout=60000)
                        await page.wait_for_timeout(2500)
                        try:
                            await page.evaluate("() => document.fonts && document.fonts.ready")
                        except Exception:
                            pass
                        m = await page.evaluate(PROBE)
                        m["console_errors"] = sorted(set(errs))[:6]
                        errs.clear()
                        res["scenarios"][sc][name][pname] = m
                        if shots_dir:
                            os.makedirs(shots_dir, exist_ok=True)
                            tag = sc if sc != "normal" else "normal"
                            await page.screenshot(path=os.path.join(shots_dir, f"{pname}_{name}_{tag}.png"))
                    await ctx.close()
            await b.close()
    finally:
        srv.shutdown()
    return res


def diff_ratios(res, shots_dir):
    """normal 대비 각 시나리오 스크린샷의 픽셀 차이 비율(같은 페이지·같은 뷰포트끼리)."""
    if not shots_dir:
        return
    from PIL import Image
    import numpy as np
    for sc, views in res["scenarios"].items():
        if sc == "normal":
            continue
        for name, pages in views.items():
            for pname in pages:
                a = os.path.join(shots_dir, f"{pname}_{name}_normal.png")
                bp = os.path.join(shots_dir, f"{pname}_{name}_{sc}.png")
                if not (os.path.exists(a) and os.path.exists(bp)):
                    continue
                ia = np.asarray(Image.open(a).convert("RGB"), dtype=np.int16)
                ib = np.asarray(Image.open(bp).convert("RGB"), dtype=np.int16)
                if ia.shape != ib.shape:
                    pages[pname]["diff_ratio"] = "shape-mismatch"
                    continue
                d = np.abs(ia - ib)
                pages[pname]["diff_ratio"] = round(float(d.mean() / 255), 4)
                pages[pname]["diff_pixels_pct"] = round(float((d.max(axis=2) > 8).mean() * 100), 2)


async def main():
    root = sys.argv[1]
    out_path = sys.argv[2]
    shots = None
    scs = ["normal", "notailwind", "nofonts", "nostylecdn"]
    for i, a in enumerate(sys.argv):
        if a == "--shots":
            shots = sys.argv[i + 1]
        if a == "--scenarios":
            scs = sys.argv[i + 1].split(",")
    r = await run(root, scs, shots)
    diff_ratios(r, shots)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(r, f, ensure_ascii=False, indent=1)
    print("saved", out_path)
    for sc, views in r["scenarios"].items():
        for vn, pages in views.items():
            for pn, m in pages.items():
                print(f"{sc:12s} {vn:6s} {pn:5s} overflow={m['overflow']:4d} docH={m['docH']:6d} "
                      f"overlap={m['overlapCount']:2d} diff={m.get('diff_ratio')} tw={m['tailwind']} errs={len(m['console_errors'])}")


asyncio.run(main())
