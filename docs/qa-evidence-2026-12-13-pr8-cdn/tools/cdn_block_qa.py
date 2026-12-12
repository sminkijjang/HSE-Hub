#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PR #8 — iPhone(390×844) 기준 '외부 CDN 전면 차단' 상태에서 게시판·교안 PPT 검증.

검증 항목
  1) 게시판: 인증 라이브러리 오류 문구 0, 글 목록 실제 렌더(첫 글 제목 확인), HSELibs.source == vendor
  2) 교안 PPT: '전체 교안 PPT' 버튼 → 실제 .pptx 다운로드(파일 크기·PPTX(zip) 시그니처 확인)
  3) 회귀: 320~1440px 가로 넘침 0, 콘솔 오류 0, 터치 영역 44×44px, 하단 내비/모달 정상

시나리오
  normal  : 차단 없음(현행과 동일 조건)
  nocdn   : jsdelivr·unpkg·cdnjs·fastly·gcore 등 라이브러리 CDN 차단(tailwind는 허용)
  allcdn  : 라이브러리 CDN + cdn.tailwindcss.com + Google Fonts 전부 차단(백엔드는 허용)
  offline : localhost 외 모든 외부 요청 차단(최악 조건)

사용: LD_LIBRARY_PATH=/workspace/tmp/pwlibs/root/usr/lib/x86_64-linux-gnu \
      python3 tools/cdn_block_qa.py [normal|nocdn|offline] [--shots]
"""
import asyncio
import functools
import json
import os
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/tmp/pwlibs/root/usr/lib/x86_64-linux-gnu")
from playwright.async_api import async_playwright  # noqa: E402

ROOT = os.environ.get("QA_ROOT") or os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
SHOTS = os.environ.get("QA_SHOTS") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "shots")
OUTDIR = os.environ.get("QA_OUT") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8931
IPHONE_UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 "
             "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1")
LIB_CDN = ["cdn.jsdelivr.net", "fastly.jsdelivr.net", "gcore.jsdelivr.net", "unpkg.com",
           "cdnjs.cloudflare.com", "esm.sh", "cdn.skypack.dev"]
VIEWPORTS = [(320, 568), (360, 640), (390, 844), (768, 1024), (1024, 768), (1440, 900)]


def serve():
    class Q(SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    srv = ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Q, directory=ROOT))
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


async def block_routes(page, mode):
    if mode == "nocdn":
        async def h(route):
            await route.abort()
        for host in LIB_CDN:
            await page.route(f"**/*{host}/**", h)
            await page.route(f"**/*{host}**", h)
    elif mode == "nolocal":
        # 로컬 벤더 사본만 차단 → CDN 폴백 체인이 실제로 도는지 확인
        async def h(route):
            await route.abort()
        await page.route("**/vendor/**", h)
    elif mode == "allcdn":
        # 5차: 스타일(tailwind·폰트) + 라이브러리 CDN 전부 차단 (백엔드 Supabase 는 허용)
        async def h(route):
            await route.abort()
        for host in LIB_CDN + ["cdn.tailwindcss.com", "fonts.googleapis.com", "fonts.gstatic.com"]:
            await page.route(f"**/*{host}/**", h)
            await page.route(f"**/*{host}**", h)
    elif mode == "offline":
        async def h(route):
            u = route.request.url
            if u.startswith("http://localhost") or u.startswith("http://127.0.0.1"):
                await route.continue_()
            else:
                await route.abort()
        await page.route("**/*", h)


async def qa(mode, shots=False):
    out = {"mode": mode, "started": time.strftime("%Y-%m-%d %H:%M:%S"), "checks": {}}
    srv = serve()
    try:
        async with async_playwright() as pw:
            b = await pw.chromium.launch(args=["--no-sandbox"])
            ctx = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                      is_mobile=True, has_touch=True, user_agent=IPHONE_UA,
                                      locale="ko-KR", timezone_id="Asia/Seoul",
                                      accept_downloads=True)
            page = await ctx.new_page()
            errors, ext, net = [], [], []
            page.on("console", lambda m: errors.append(m.text[:200]) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append("pageerror:" + str(e)[:200]))
            page.on("requestfailed", lambda r: ext.append(r.url[:100]))
            page.on("request", lambda r: net.append(r.url) if any(
                k in r.url for k in ("pptxgen", "supabase-js", "lib-loader", "vendor/")) else None)
            await block_routes(page, mode)

            # ---------- 1) 게시판 ----------
            await page.goto(f"http://localhost:{PORT}/index.html#board", wait_until="load", timeout=60000)
            await page.wait_for_timeout(3500)
            body = await page.inner_text("body")
            first = ""
            el = await page.query_selector("#boardList")
            if el:
                txt = await el.inner_text()
                first = " ".join(txt.split())[:80]
            lib = await page.evaluate("() => (window.HSELibs ? HSELibs.status() : null)")
            out["checks"]["board"] = {
                "auth_error_text": "인증 라이브러리를 불러오지 못했습니다" in body,
                "list_first_text": first,
                "list_rendered": bool(first) and "불러오지 못했습니다" not in first,
                "supabase_type": await page.evaluate("typeof window.supabase"),
                "loader": (lib or {}).get("supabase"),
            }
            if shots:
                os.makedirs(SHOTS, exist_ok=True)
                await page.screenshot(path=os.path.join(SHOTS, f"board_{mode}_390.png"), full_page=False)

            # ---------- 2) 교안 PPT ----------
            net.clear(); errors.clear()
            await page.goto(f"http://localhost:{PORT}/edu.html#/course/cert-guide1",
                            wait_until="load", timeout=60000)
            await page.wait_for_timeout(3500)
            ppt_status = await page.evaluate("() => (window.HSELibs ? HSELibs.status() : null)")
            # 과정 화면의 '전체 교안 PPT' 버튼
            btn = page.locator("text=전체 교안 PPT")
            entered = await btn.count() > 0
            dl = None
            dl_timeout = False
            if await btn.count():
                try:
                    async with page.expect_download(timeout=int(os.environ.get("QA_DL_TIMEOUT_MS", "120000"))) as dl_info:
                        await btn.first.click()
                    dl = await dl_info.value
                except Exception:
                    dl_timeout = True     # 다운로드가 시작되지 않음 = 증상 재현
                    await page.wait_for_timeout(1500)
            out["checks"]["pptx"] = {
                "pptx_global": await page.evaluate("typeof window.PptxGenJS"),
                "loader_status": ppt_status,
                "button_found": await btn.count() > 0,
                "entered_course": entered,
                "download_name": dl.suggested_filename if dl else "",
                "download_timeout": dl_timeout,
                "toast_text": await page.evaluate("() => { const t = document.getElementById('toast'); return t ? t.textContent.trim() : ''; }"),
                "ptt_error_text": "PPT 생성 도구를 불러오지 못했습니다" in await page.inner_text("body"),
            }
            if dl:
                p = os.path.join("/tmp", dl.suggested_filename)
                await dl.save_as(p)
                sig = open(p, "rb").read(4)
                out["checks"]["pptx"].update({
                    "path": p, "bytes": os.path.getsize(p),
                    "zip_signature": sig == b"PK\x03\x04",
                    "slides": _count_slides(p),
                })
            if shots:
                await page.screenshot(path=os.path.join(SHOTS, f"edu_{mode}_390.png"))

            # ---------- 3) 회귀: 가로 넘침 ----------
            over = {}
            for w, h in VIEWPORTS:
                await page.set_viewport_size({"width": w, "height": h})
                await page.goto(f"http://localhost:{PORT}/index.html#board", wait_until="load", timeout=60000)
                await page.wait_for_timeout(1200)
                o = await page.evaluate("() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)")
                over[f"{w}x{h}"] = o
            out["checks"]["overflow_index"] = over

            # 터치 영역(모바일 390) — 하단 내비·게시판 탭
            await page.set_viewport_size({"width": 390, "height": 844})
            await page.goto(f"http://localhost:{PORT}/index.html#board", wait_until="load", timeout=60000)
            await page.wait_for_timeout(1500)
            taps = await page.evaluate("""() => {
              const sels = ['.hnav a, .hnav button, nav a, nav button, #boardList button, .tab, [data-tab]'];
              const out = [];
              sels.forEach(s => document.querySelectorAll(s).forEach(el => {
                const r = el.getBoundingClientRect();
                if (r.width === 0 && r.height === 0) return;
                out.push({ sel: s, text: (el.textContent || '').trim().slice(0, 14), w: Math.round(r.width), h: Math.round(r.height) });
              }));
              return out.slice(0, 40);
            }""")
            small = [t for t in taps if t["h"] < 44 or t["w"] < 44]
            out["checks"]["touch"] = {"measured": len(taps), "under44": small[:10],
                                      "under44_count": len(small)}

            out["checks"]["console_errors"] = errors[:10]
            out["checks"]["request_failed"] = ext[:10]
            out["checks"]["lib_requests"] = sorted(set(net))[:20]
            await b.close()
    finally:
        srv.shutdown()
    return out


def _count_slides(path):
    try:
        import zipfile
        with zipfile.ZipFile(path) as z:
            return len([n for n in z.namelist() if n.startswith("ppt/slides/slide") and n.endswith(".xml")])
    except Exception as e:
        return f"err:{e}"


async def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "nocdn"
    shots = "--shots" in sys.argv
    r = await qa(mode, shots)
    print(json.dumps(r, ensure_ascii=False, indent=1))
    outp = os.path.join(OUTDIR, f"verify-{mode}{os.environ.get('QA_SUFFIX','')}.json")
    with open(outp, "w", encoding="utf-8") as f:
        json.dump(r, f, ensure_ascii=False, indent=1)
    print("saved", outp)


asyncio.run(main())
