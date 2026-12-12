#!/usr/bin/env python3
"""
PR #8 iOS3 수정 — 외부 CDN 전면 차단(allcdn) 상태에서 화면이 그대로인지 확인.

차단 호스트: cdn.tailwindcss.com, fonts.googleapis.com, fonts.gstatic.com,
  cdn.jsdelivr.net, unpkg.com, cdnjs.cloudflare.com, esm.sh, skypack.dev
확인: 가로 넘침 0px · JS 예외 0 · 헤더 등급 배지 '최고관리자' 표시 · 관리자 모달 저장 버튼 클릭 가능 · 스크린샷

사용: python3 cdn_block.py --tree <root> --out <dir>
"""
import argparse, json, os, sys
from playwright.sync_api import sync_playwright

BLOCK = ["cdn.tailwindcss.com", "fonts.googleapis.com", "fonts.gstatic.com", "cdn.jsdelivr.net",
         "unpkg.com", "cdnjs.cloudflare.com", "esm.sh", "skypack.dev"]
CASES = [("index", "index.html", 390, 844), ("index", "index.html", 1440, 900),
         ("edu", "edu.html", 390, 844), ("risk", "risk.html", 390, 844), ("jsa", "jsa.html", 390, 844)]

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from qa_ios3 import serve  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tree", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    proc, base = serve(a.tree)
    out = {"blocked": BLOCK, "cases": {}}
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(headless=True)
            for name, page, W, H in CASES:
                ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2,
                                    is_mobile=W < 800, has_touch=W < 800)
                pg = ctx.new_page()
                errs = []
                pg.on("pageerror", lambda e: errs.append(str(e)))
                pg.route("**/*", lambda route: route.abort()
                         if any(h in route.request.url for h in BLOCK) else route.continue_())
                pg.goto(f"{base}/{page}", wait_until="load", timeout=60000)
                pg.wait_for_timeout(1800)
                key = f"{name}@{W}x{H}"
                res = {"jsErrors": errs[:5]}
                res["overflowPx"] = pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
                if page == "index.html":
                    pg.evaluate("() => { try { HBShell.setRole('super_admin','송민기'); } catch(e){} }")
                    pg.wait_for_timeout(300)
                    res["badge"] = pg.evaluate("""() => { const b=document.querySelector('.hb-role');
                        const t=document.querySelector('.hb-role-text');
                        return { text: t.textContent, w: +b.getBoundingClientRect().width.toFixed(1),
                                 ellipsis: t.scrollWidth > t.clientWidth + 0.5,
                                 menuOverlap: (() => { const m=document.querySelector('.hb-menu-btn').getBoundingClientRect();
                                   const r=b.getBoundingClientRect(); return !(r.right<=m.left||m.right<=r.left||r.bottom<=m.top||m.bottom<=r.top); })() }; }""")
                    pg.evaluate("() => { HA.open(); document.querySelector('#adminLocked').classList.add('hidden'); document.querySelector('#adminEditor').classList.remove('hidden'); HA.setTab('layout'); }")
                    pg.wait_for_timeout(600)
                    res["admin"] = pg.evaluate("""() => { const s=document.querySelector('#adminSaveBtn').getBoundingClientRect();
                        const x=s.left+s.width/2, y=s.top+s.height/2;
                        const el=document.elementFromPoint(x,y);
                        return { inViewport: s.top>=-0.5 && s.bottom<=innerHeight+0.5,
                                 bottomGap: +(innerHeight-s.bottom).toFixed(1),
                                 hit: !!(el && (el.id==='adminSaveBtn' || el.closest('#adminSaveBtn'))) }; }""")
                res["tailwindLoaded"] = pg.evaluate("() => !!document.querySelector('link[href*=\"tailwind-built.css\"]')")
                res["supabaseType"] = pg.evaluate("() => typeof window.supabase")
                pg.screenshot(path=os.path.join(a.out, f"allcdn_{name}_{W}x{H}.png"))
                out["cases"][key] = res
                print(key, json.dumps(res, ensure_ascii=False), flush=True)
                ctx.close()
            b.close()
    finally:
        proc.terminate()
    json.dump(out, open(os.path.join(a.out, "cdn-block.json"), "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
