#!/usr/bin/env python3
"""교육 플레이어 A안 — PC 목차 드로어/슬림 하단 바 전·후 스크린샷.
사용: python3 tests/pr_edu_pc_fit_shots.py <out_dir> [tag]
"""
import os
import sys
import threading
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tests"))
os.chdir(ROOT)
import local_server as LS  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

PORT = int(os.environ.get("PA_PORT", "8841"))
LS.PORT = PORT
OUT = sys.argv[1] if len(sys.argv) > 1 else "deliverables/pr-edu-pc-fit"
TAG = sys.argv[2] if len(sys.argv) > 2 else "before"
os.makedirs(OUT, exist_ok=True)

VIEWPORTS = [(1440, 900, "1440x900"), (1280, 800, "1280x800"),
             (390, 844, "390x844"), (844, 390, "844x390")]

PROBE = """(() => {
  const q = s => document.querySelector(s);
  const box = el => { if(!el) return null; const b = el.getBoundingClientRect();
    return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),
            right:Math.round(b.right),bottom:Math.round(b.bottom)}; };
  const pl = q('#pa-viewPlayer'), side = q('.edu-sidebar'), body = q('.edu-p-body'),
        slide = q('.edu-slide'), top = q('.edu-p-top'), dock = q('.edu-dock'),
        cap = q('.edu-cap'), ctl = q('.edu-ctl'), btn = q('#pa-btnSide');
  const cs = el => el ? getComputedStyle(el) : null;
  return {
    sideDisplay: cs(side) ? cs(side).display : null,
    sideVisibleW: (() => { const b = box(side); if(!b) return 0;
      const r = side.getBoundingClientRect(); return (r.width > 0 && getComputedStyle(side).display !== 'none') ? b.w : 0; })(),
    body: box(body), slide: box(slide), top: box(top), dock: box(dock),
    cap: box(cap), ctl: box(ctl),
    capPad: cs(cap) ? [cs(cap).paddingTop, cs(cap).paddingBottom] : null,
    ctlPad: cs(ctl) ? [cs(ctl).paddingTop, cs(ctl).paddingBottom] : null,
    bodyScroll: body ? {sh: body.scrollHeight, ch: body.clientHeight, sw: body.scrollWidth, cw: body.clientWidth} : null,
    dockMargin: cs(dock) ? [cs(dock).marginTop, cs(dock).marginRight, cs(dock).marginBottom, cs(dock).marginLeft] : null,
    btnSide: box(btn), btnSideLabel: btn ? (btn.getAttribute('aria-label')||'') : null,
    btnSideTitle: btn ? (btn.getAttribute('title')||'') : null,
    btnSideText: btn ? btn.innerText.trim() : null,
    btnSideExpanded: btn ? btn.getAttribute('aria-expanded') : null,
    playerCls: pl ? pl.className : null,
    docW: document.documentElement.scrollWidth, innerW: window.innerWidth,
    innerH: window.innerHeight,
  };
})()"""


def short(p):
    if not p:
        return "null"
    keep = ("sideDisplay", "sideVisibleW", "body", "slide", "dock", "cap", "ctl",
            "bodyScroll", "btnSide", "btnSideLabel", "btnSideTitle", "btnSideText",
            "btnSideExpanded", "playerCls")
    return {k: v for k, v in p.items() if k in keep}


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), LS.H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    shots = {}
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        for w, h, name in VIEWPORTS:
            pg = br.new_page(viewport={"width": w, "height": h})
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.goto("http://127.0.0.1:%d/edu.html" % PORT, wait_until="domcontentloaded")
            pg.wait_for_timeout(600)
            pg.evaluate("EDU_PLANA.open({autoplay:false, slide:0})")
            pg.wait_for_timeout(900)
            pg.screenshot(path=os.path.join(OUT, "%s-%s-01-open.png" % (TAG, name)))
            p = pg.evaluate(PROBE)
            shots[name] = {"open": short(p)}
            print("[%s] %s open  -> %s" % (TAG, name, short(p)))
            if w >= 1280:
                pg.evaluate("document.getElementById('pa-btnSide') && document.getElementById('pa-btnSide').click()")
                pg.wait_for_timeout(500)
                pg.screenshot(path=os.path.join(OUT, "%s-%s-02-side-toggle.png" % (TAG, name)))
                p2 = pg.evaluate(PROBE)
                shots[name]["toggled"] = short(p2)
                print("[%s] %s toggle-> %s" % (TAG, name, short(p2)))
                pg.evaluate("document.getElementById('pa-btnSide').click()")
                pg.wait_for_timeout(500)
                p3 = pg.evaluate(PROBE)
                shots[name]["untoggled"] = short(p3)
                print("[%s] %s untog -> %s" % (TAG, name, short(p3)))
            print("[%s] %s errors: %s" % (TAG, name, errs))
            pg.close()
        br.close()
    srv.shutdown()
    import json
    with open(os.path.join(OUT, "probe-%s.json" % TAG), "w") as f:
        json.dump(shots, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
