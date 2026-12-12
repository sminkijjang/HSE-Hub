#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PR #8 — js/shell.js 역할 배지가 라이브러리 지연 도착 후에도 갱신되는지 측정.

무엇을 보는가
  · 배지([data-hb-role-badge])가 그려진 시각(performance.now) 목록 — MutationObserver
  · supabase 스크립트가 실제로 도착한 시각(performance resource timing)과 HSELibs.status()
  · 마지막 배지 그리기가 라이브러리 도착 **뒤**에 일어났는가 (= 폴링 포기 없이 기다렸다는 증거)
  · 전부 실패 시: 콘솔 오류·미처리 예외 없이 조용히 끝나는가, 배지는 '로그인' 그대로인가

시나리오
  normal   : 차단 없음(로컬 벤더 사본 즉시 도착)
  slow_cdn : 로컬 벤더 사본 차단 + supabase CDN 응답을 4초 지연 → 로컬→CDN 폴백이 느린 상황
  allfail  : 로컬 벤더 사본 + 모든 라이브러리 CDN 차단 → 전부 실패

사용:
  LD_LIBRARY_PATH=/workspace/tmp/pwlibs/root/usr/lib/x86_64-linux-gnu \
  python3 tools/shell_badge_qa.py <ROOT> <OUT.json> [--shots DIR]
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

PORT = 8961
PAGES = [("index", "index.html#board"), ("edu", "edu.html"), ("risk", "risk.html"), ("jsa", "jsa.html")]
LIB_HOSTS = ["cdn.jsdelivr.net", "fastly.jsdelivr.net", "gcore.jsdelivr.net", "unpkg.com"]
SLOW_MS = 6000

INIT = r"""(function () {
  window.__badgePaints = [];
  function watch() {
    const b = document.querySelector('[data-hb-role-badge]');
    if (!b) return;
    window.__badgeEl = b;
    new MutationObserver(() => {
      window.__badgePaints.push({ t: Math.round(performance.now()), text: (b.textContent || '').trim(),
                                  state: b.getAttribute('data-state') });
    }).observe(b, { subtree: true, childList: true, characterData: true,
                    attributes: true, attributeFilter: ['data-state', 'title', 'aria-label'] });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch);
  else watch();
})();"""

REPORT = r"""() => {
  const res = performance.getEntriesByType('resource')
    .filter(e => /supabase|lib-loader|vendor\//.test(e.name))
    .map(e => ({ name: e.name.replace(location.origin + '/', ''), start: Math.round(e.startTime),
                 end: Math.round(e.responseEnd), dur: Math.round(e.duration) }));
  const b = window.__badgeEl || document.querySelector('[data-hb-role-badge]');
  return {
    paints: window.__badgePaints || [],
    resources: res,
    loader: (window.HSELibs && window.HSELibs.status) ? window.HSELibs.status() : null,
    badge: b ? { text: (b.textContent || '').trim(), state: b.getAttribute('data-state'), title: b.getAttribute('title') } : null,
    hasHB: !!window.HB,
    supabaseType: typeof window.supabase,
    supabaseReady: !!(window.supabase && window.supabase.createClient)
  };
}"""


def serve(root):
    class Q(SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    srv = ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Q, directory=root))
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


async def run(root, shots_dir=None, scenarios=None):
    res = {"root": root, "started": time.strftime("%Y-%m-%d %H:%M:%S"), "scenarios": {}}
    srv = serve(root)
    try:
        async with async_playwright() as pw:
            b = await pw.chromium.launch(args=["--no-sandbox"])
            for sc in (scenarios or ["normal", "slow_cdn", "allfail"]):
                res["scenarios"][sc] = {}
                ctx = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                          is_mobile=True, has_touch=True, locale="ko-KR", timezone_id="Asia/Seoul")
                await ctx.add_init_script(INIT)

                async def handler(route):
                    u = route.request.url
                    host = urlparse(u).hostname or ""
                    if "/vendor/" in u:
                        await route.abort()                       # 로컬 사본 차단 → CDN 폴백 경로
                        return
                    if sc == "allfail" and host in LIB_HOSTS:
                        await route.abort()
                        return
                    if sc == "slow_cdn" and host in LIB_HOSTS and "supabase" in u:
                        await asyncio.sleep(SLOW_MS / 1000)
                        try:
                            await route.continue_()
                        except Exception:
                            pass
                        return
                    await route.continue_()

                if sc != "normal":
                    await ctx.route("**/*", handler)
                page = await ctx.new_page()
                errs = []
                page.on("console", lambda m: errs.append(m.text[:160]) if m.type == "error" else None)
                page.on("pageerror", lambda e: errs.append("pageerror:" + str(e)[:160]))
                for pname, path in PAGES:
                    await page.goto(f"http://localhost:{PORT}/{path}", wait_until="load", timeout=60000)
                    # 로더가 끝날 시간을 넉넉히 준다(지연 4초 + 후보 타임아웃)
                    await page.wait_for_timeout(1500)
                    for _ in range(20):
                        st = await page.evaluate("() => (window.HSELibs && HSELibs.status && HSELibs.status().supabase) || null")
                        if st and (st.get("ok") or any(a.get("err") == "timeout" for a in st.get("attempts", []))):
                            break
                        await page.wait_for_timeout(500)
                    await page.wait_for_timeout(2500)       # 배지 그리기 여유
                    rep = await page.evaluate(REPORT)
                    rep["console_errors"] = sorted(set(errs))[:6]
                    errs.clear()
                    paints = rep["paints"]
                    lib = (rep["loader"] or {}).get("supabase") or {}
                    import re as _re
                    sups = [r for r in rep["resources"]
                            if _re.search(r"supabase-js|supabase\.min\.js|supabase\.js", r["name"])]
                    sup = max(sups, key=lambda r: r["end"]) if sups else None   # 실제로 도착한 요청(가장 늦은 응답)
                    src = lib.get("source") or ""
                    if not src:
                        src = "vendor/ 동기 태그(로컬 사본)" if rep["supabaseReady"] else "없음"
                    rep["verdict"] = {
                        "supabase_ready": rep["supabaseReady"],
                        "lib_loaded": bool(lib.get("ok")),
                        "loader_attempts": len(lib.get("attempts", [])),
                        "lib_source": src,
                        "lib_ms": lib.get("ms"),
                        "lib_response_end_ms": sup["end"] if sup else None,
                        "paint_count": len(paints),
                        "first_paint_ms": paints[0]["t"] if paints else None,
                        "last_paint_ms": paints[-1]["t"] if paints else None,
                        # 라이브러리 도착 뒤에 배지를 다시 그렸는가(폴링 포기 없이 기다린 증거)
                        "painted_after_lib": (bool(paints and sup and paints[-1]["t"] >= sup["end"])
                                              if rep["supabaseReady"] else None),
                        "paint_minus_lib_ms": (paints[-1]["t"] - sup["end"]) if (paints and sup) else None,
                        "distinct_texts": sorted({p["text"] for p in paints}),
                    }
                    res["scenarios"][sc][pname] = rep
                    if shots_dir:
                        os.makedirs(shots_dir, exist_ok=True)
                        await page.screenshot(path=os.path.join(shots_dir, f"badge_{pname}_{sc}.png"),
                                              clip={"x": 0, "y": 0, "width": 390, "height": 90})
                await ctx.close()
            await b.close()
    finally:
        srv.shutdown()
    return res


async def main():
    root, out_path = sys.argv[1], sys.argv[2]
    shots = sys.argv[sys.argv.index("--shots") + 1] if "--shots" in sys.argv else None
    scs = sys.argv[sys.argv.index("--scenarios") + 1].split(",") if "--scenarios" in sys.argv else None
    r = await run(root, shots, scs)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(r, f, ensure_ascii=False, indent=1)
    print("saved", out_path)
    for sc, pages in r["scenarios"].items():
        for pn, rep in pages.items():
            v = rep["verdict"]
            print(f"{sc:9s} {pn:5s} lib={v['lib_loaded']} src={v['lib_source'][:42]:42s} "
                  f"ms={v['lib_ms']} paints={v['paint_count']} last={v['last_paint_ms']} "
                  f"after_lib={v['painted_after_lib']} texts={v['distinct_texts']} errs={len(rep['console_errors'])}")


asyncio.run(main())
