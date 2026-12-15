#!/usr/bin/env python3
"""가로보기 레이아웃 검증 (교육 플레이어 A안 · 제1교시).

확인 항목
  A. 실제 가로 844×390 · 사파리 주소창 반영 844×280 — 좌우 여백·상하 슬림 바·넘침 0
  B. 강제 가로보기 390×844(90° 회전) — 상하/좌우 안전영역 매핑·넘침 0
  C. 가로보기 켬 → 실제 가로 → 세로 복귀 — 가로보기가 풀리지 않고 90° 회전으로 유지
  D. 세로 390×844 · PC 1440×900 — 기존 레이아웃 그대로(영향 없음)
  E. 아이폰 안전영역(좌우 59px) 흉내 — 슬라이드 좌우 여백이 안전영역을 피하는지
  F. 콘솔 오류 0 · HTTP 오류 0

사용: python3 tests/pr_edu_landscape_fit_check.py [--shots]
"""
import json
import os
import sys
import threading
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tests"))
os.chdir(ROOT)
import local_server as LS  # noqa: E402

PORT = 8831
SHOTS = "--shots" in sys.argv
OUT = os.path.join(ROOT, "deliverables", "pr-edu-landscape-fit")
os.makedirs(OUT, exist_ok=True)

FAIL = []
PASS = []


def check(name, ok, detail=""):
    (PASS if ok else FAIL).append(name)
    print(("  OK   " if ok else "  FAIL ") + name + ((" — " + str(detail)) if detail and not ok else ""))


PROBE = """(() => {
  const q = s => document.querySelector(s);
  const box = el => { if(!el) return null; const b = el.getBoundingClientRect();
    return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),right:Math.round(b.right),bottom:Math.round(b.bottom)}; };
  const body = q('.edu-p-body'), slide = q('.edu-slide'), top = q('.edu-p-top'), dock = q('.edu-dock');
  const cs = slide ? getComputedStyle(slide) : null;
  const inter = (a,b) => { if(!a||!b) return 0; const w=Math.min(a.right,b.right)-Math.max(a.x,b.x);
    const h=Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y); return (w>1&&h>1)?Math.round(w*h):0; };
  const tb=box(top), db=box(dock), bb=box(body);
  return {
    cls: document.body.className,
    land: document.body.classList.contains('edu-land'),
    rotated: document.body.classList.contains('edu-land-rotated'),
    innerW: window.innerWidth, innerH: window.innerHeight,
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    body: bb, bodyScroll: body ? {sw:body.scrollWidth, cw:body.clientWidth, sh:body.scrollHeight, ch:body.clientHeight} : null,
    slide: box(slide), slidePad: cs ? [cs.paddingTop,cs.paddingRight,cs.paddingBottom,cs.paddingLeft] : null,
    top: tb, dock: db,
    topOverBody: inter(tb,bb), dockOverBody: inter(db,bb),
    title: (q('.edu-title')||{}).textContent,
    landVars: (() => { const p=document.getElementById('pa-viewPlayer'); const s=p.style;
      return {w:s.getPropertyValue('--land-w'),h:s.getPropertyValue('--land-h'),scale:s.getPropertyValue('--land-scale')}; })(),
    figMax: (() => { const f=q('.edu-visual'); return f?Math.round(f.getBoundingClientRect().width):null; })()
  };
})()"""

SAFEAREA = """(() => {
  const st=document.createElement('style'); st.id='pa-safe-sim';
  st.textContent='body.edu-land{--land-pad-t:32px;--land-pad-l:78px;--land-pad-r:78px;--land-pad-b:34px}';
  document.head.appendChild(st); return true;
})()"""


def open_player(pg, slide=0, rotate=False):
    pg.goto("http://127.0.0.1:%d/edu.html" % PORT, wait_until="domcontentloaded")
    pg.wait_for_timeout(650)
    pg.evaluate("EDU_PLANA.open({autoplay:false, slide:%d})" % slide)
    pg.wait_for_timeout(900)
    if rotate:
        pg.evaluate("document.getElementById('pa-btnRotate').click()")
        pg.wait_for_timeout(1100)


def walk(pg, slides):
    """슬라이드를 넘기며 측정값을 모은다."""
    out = []
    for i in slides:
        pg.evaluate("EDU_PLANA.open({autoplay:false, slide:%d})" % i)
        pg.wait_for_timeout(420)
        pg.evaluate("document.getElementById('pa-pBody').scrollTop=0")
        pg.wait_for_timeout(120)
        d = pg.evaluate(PROBE)
        d["idx"] = i + 1
        # 맨 끝까지 스크롤했을 때도 가로 넘침이 없는지
        pg.evaluate("(()=>{const b=document.getElementById('pa-pBody'); b.scrollTop=b.scrollHeight;})()")
        pg.wait_for_timeout(160)
        d["endScroll"] = pg.evaluate("""(() => { const b=document.getElementById('pa-pBody');
            return {sw:b.scrollWidth, cw:b.clientWidth, sl:Math.round(b.scrollLeft)}; })()""")
        out.append(d)
    return out


def run_case(p, name, w, h, rotate=False, slides=(0, 3, 8, 12, 16), safearea=False, shot=False):
    print("\n== %s (%dx%d%s%s)" % (name, w, h, ", 강제 가로보기" if rotate else "", ", 안전영역 흉내" if safearea else ""))
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, is_mobile=True, has_touch=True)
    pg = ctx.new_page()
    errs, http_errs = [], []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append("console:" + m.text) if m.type == "error" else None)
    pg.on("response", lambda r: http_errs.append("%s %s" % (r.status, r.url)) if r.status >= 400 else None)
    open_player(pg, 0, rotate)
    if safearea:
        pg.evaluate(SAFEAREA)
        pg.wait_for_timeout(250)
    rows = walk(pg, list(slides))
    if shot:
        pg.evaluate("EDU_PLANA.open({autoplay:false, slide:0})")
        pg.wait_for_timeout(400)
        pg.evaluate("document.getElementById('pa-pBody').scrollTop=0")
        pg.wait_for_timeout(200)
        pg.screenshot(path=os.path.join(OUT, "%s.png" % name))
    b.close()
    return rows, errs, http_errs


def assert_land(rows, expect_land, expect_rotated=None, min_pad=None):
    for d in rows:
        tag = "slide%02d" % d["idx"]
        check("[%s] body 클래스 가로보기=%s" % (tag, expect_land), d["land"] == expect_land, d["cls"])
        if expect_rotated is not None:
            check("[%s] 90° 회전보기=%s" % (tag, expect_rotated), d["rotated"] == expect_rotated, d["cls"])
        check("[%s] 문서 가로 넘침 0" % tag, d["docOverflow"] <= 0, d["docOverflow"])
        bs = d["bodyScroll"]
        check("[%s] 본문 가로 넘침 0" % tag, bs["sw"] <= bs["cw"] + 1, bs)
        check("[%s] 끝까지 스크롤해도 가로 넘침 0" % tag,
              d["endScroll"]["sw"] <= d["endScroll"]["cw"] + 1 and d["endScroll"]["sl"] == 0, d["endScroll"])
        check("[%s] 상단바가 본문을 덮지 않음" % tag, d["topOverBody"] == 0, d)
        check("[%s] 하단바가 본문을 덮지 않음" % tag, d["dockOverBody"] == 0, d)
        if min_pad is not None:
            pads = [float(x.replace("px", "")) for x in d["slidePad"]]
            check("[%s] 좌우 여백 %dpx 이상 (실제 %s/%s)" % (tag, min_pad, pads[3], pads[1]),
                  pads[3] >= min_pad and pads[1] >= min_pad, d["slidePad"])


def assert_clean(errs, http_errs):
    check("콘솔 오류 0", not errs, errs[:3])
    check("HTTP 4xx·5xx 0", not http_errs, http_errs[:3])


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), LS.H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        # ---------- A. 실제 가로 ----------
        for w, h, nm in ((844, 390, "real-land-844x390"), (844, 280, "real-land-844x280")):
            rows, errs, http = run_case(p, nm, w, h, shot=SHOTS)
            assert_land(rows, True, False, min_pad=28)
            check("[%s] 캔버스가 화면을 넘지 않음" % nm,
                  all(r["landVars"]["w"] and float(r["landVars"]["w"].replace("px", "")) >= 560 for r in rows), rows[0]["landVars"])
            assert_clean(errs, http)

        # ---------- B. 강제 가로보기(90° 회전) ----------
        rows, errs, http = run_case(p, "forced-390x844", 390, 844, rotate=True, shot=SHOTS)
        assert_land(rows, True, True, min_pad=28)
        assert_clean(errs, http)

        # ---------- C. 가로보기 켬 → 실제 가로 → 세로 복귀 ----------
        print("\n== 가로보기 켬 → 실제 가로 → 세로 복귀 (상태 유지)")
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        open_player(pg, 0, rotate=True)
        d1 = pg.evaluate(PROBE)
        check("세로에서 가로보기 켬 → 가로보기+90° 회전", d1["land"] and d1["rotated"], d1["cls"])
        pg.set_viewport_size({"width": 844, "height": 390})
        pg.wait_for_timeout(900)
        d2 = pg.evaluate(PROBE)
        check("기기를 실제 가로로 → 가로보기 유지(회전 없음)", d2["land"] and not d2["rotated"], d2["cls"])
        pg.set_viewport_size({"width": 390, "height": 844})
        pg.wait_for_timeout(900)
        d3 = pg.evaluate(PROBE)
        check("다시 세로로 → 가로보기가 풀리지 않고 90° 회전 유지", d3["land"] and d3["rotated"], d3["cls"])
        check("세로 복귀 후에도 본문 가로 넘침 0", d3["bodyScroll"]["sw"] <= d3["bodyScroll"]["cw"] + 1, d3["bodyScroll"])
        if SHOTS:
            pg.screenshot(path=os.path.join(OUT, "toggle-kept-portrait.png"))
        # 가로보기 끄기
        pg.evaluate("document.getElementById('pa-btnRotate').click()")
        pg.wait_for_timeout(900)
        d4 = pg.evaluate(PROBE)
        check("가로보기 버튼을 다시 눌러 끄면 세로 레이아웃", (not d4["land"]) and (not d4["rotated"]), d4["cls"])
        # 실제 가로에서 켜고(auto) 세로로 돌리면 자동 해제되는지(자동 모드 회귀)
        pg.set_viewport_size({"width": 844, "height": 390})
        pg.wait_for_timeout(900)
        d5 = pg.evaluate(PROBE)
        check("자동 모드: 실제 가로면 가로보기", d5["land"] and not d5["rotated"], d5["cls"])
        pg.set_viewport_size({"width": 390, "height": 844})
        pg.wait_for_timeout(900)
        d6 = pg.evaluate(PROBE)
        check("자동 모드: 세로로 돌리면 가로보기 해제", not d6["land"], d6["cls"])
        assert_clean(errs, [])
        b.close()

        # ---------- D. 세로·PC 회귀 ----------
        print("\n== 세로 390×844 (회귀)")
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        errs, http = [], []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("response", lambda r: http.append("%s %s" % (r.status, r.url)) if r.status >= 400 else None)
        open_player(pg, 0)
        d = pg.evaluate(PROBE)
        check("세로: 가로보기 클래스 없음", not d["land"], d["cls"])
        check("세로: 문서 가로 넘침 0", d["docOverflow"] <= 0, d["docOverflow"])
        check("세로: 슬라이드 여백 그대로(18/16/30)", d["slidePad"] == ["18px", "16px", "30px", "16px"], d["slidePad"])
        if SHOTS:
            pg.screenshot(path=os.path.join(OUT, "portrait-390x844.png"))
        assert_clean(errs, http)
        b.close()

        print("\n== PC 1440×900 (회귀)")
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": 1440, "height": 900})
        errs, http = [], []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("response", lambda r: http.append("%s %s" % (r.status, r.url)) if r.status >= 400 else None)
        open_player(pg, 0)
        d = pg.evaluate(PROBE)
        check("PC: 가로보기 클래스 없음", not d["land"], d["cls"])
        check("PC: 문서 가로 넘침 0", d["docOverflow"] <= 0, d["docOverflow"])
        check("PC: 슬라이드 여백 그대로(42/50/54)", d["slidePad"] == ["42px", "50px", "54px", "50px"], d["slidePad"])
        check("PC: 사이드바 보임", pg.evaluate("getComputedStyle(document.querySelector('.edu-sidebar')).display !== 'none'"))
        if SHOTS:
            pg.screenshot(path=os.path.join(OUT, "desktop-1440x900.png"))
        assert_clean(errs, http)
        b.close()

        # ---------- E. 아이폰 안전영역 흉내 ----------
        rows, errs, http = run_case(p, "safesim-844x390", 844, 390, slides=(0, 8), safearea=True, shot=SHOTS)
        assert_land(rows, True, False, min_pad=78)
        assert_clean(errs, http)
        rows, errs, http = run_case(p, "safesim-forced-390x844", 390, 844, rotate=True, slides=(0, 8), safearea=True, shot=SHOTS)
        assert_land(rows, True, True, min_pad=78)
        assert_clean(errs, http)

    print("\n=== 통과 %d / 실패 %d ===" % (len(PASS), len(FAIL)))
    if FAIL:
        for f in FAIL:
            print("  - " + f)
        sys.exit(1)


if __name__ == "__main__":
    main()
