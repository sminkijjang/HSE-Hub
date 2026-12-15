#!/usr/bin/env python3
"""PC 개선 검증 — 교육 플레이어 A안
  ① 목차 드로어(기본 접힘 · 눌러서 열기 · 바깥/버튼/Esc/교시 선택으로 닫기)
  ② 하단 자막·컨트롤 바 슬림화(높이·여백)와 본문 확대
  ③ 모바일 세로(390×844)·가로보기(844×390) 회귀 0
  ④ 콘솔 오류 0 · HTTP 4xx/5xx 0 · 가로 넘침 0

사용: python3 tests/pr_edu_pc_fit_check.py [--shots]
"""
import os
import sys
import threading
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tests"))
os.chdir(ROOT)
import local_server as LS  # noqa: E402

PORT = 8846
SHOTS = "--shots" in sys.argv
OUT = os.path.join(ROOT, "deliverables", "pr-edu-pc-fit")
os.makedirs(OUT, exist_ok=True)

PASS, FAIL = [], []


def check(name, ok, detail=""):
    (PASS if ok else FAIL).append(name)
    print(("  OK   " if ok else "  FAIL ") + name + ((" — " + str(detail)) if detail and not ok else ""))


PROBE = """(() => {
  const q = s => document.querySelector(s);
  const R = el => { if(!el) return null; const b = el.getBoundingClientRect();
    return {x:Math.round(b.x), y:Math.round(b.y), w:Math.round(b.width), h:Math.round(b.height),
            right:Math.round(b.right), bottom:Math.round(b.bottom)}; };
  const pl = q('#pa-viewPlayer'), side = q('.edu-sidebar'), scrim = q('#pa-tocScrim'),
        body = q('.edu-p-body'), slide = q('.edu-slide'), top = q('.edu-p-top'),
        dock = q('.edu-dock'), cap = q('.edu-cap'), ctl = q('.edu-ctl'), txt = q('.edu-cap-txt');
  const vis = el => !!el && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
  const cs = el => el ? getComputedStyle(el) : null;
  const lines = (() => { if(!txt) return 0; const lh = parseFloat(getComputedStyle(txt).lineHeight) || 20;
    return Math.round(txt.getBoundingClientRect().height / lh); })();
  return {
    cls: pl.className, bodyCls: document.body.className,
    innerW: window.innerWidth, innerH: window.innerHeight,
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    side: R(side), sideVis: vis(side), scrimVis: vis(scrim),
    top: R(top), body: R(body), slide: R(slide), dock: R(dock), cap: R(cap), ctl: R(ctl),
    dockMarginBottom: cs(dock) ? cs(dock).marginBottom : null,
    dockRadius: cs(dock) ? cs(dock).borderTopLeftRadius : null,
    btn: (() => { const b = q('#pa-btnSide'); if(!b) return null;
      return {txt: b.innerText.trim(), exp: b.getAttribute('aria-expanded'),
              label: b.getAttribute('aria-label'), title: b.getAttribute('title'), box: R(b), vis: vis(b)}; })(),
    capLines: lines, capText: txt ? txt.innerText.slice(0, 24) : '',
    slideNo: (q('#pa-pSlideNo') || {}).textContent,
    bodyScroll: body ? {sw: body.scrollWidth, cw: body.clientWidth, sh: body.scrollHeight, ch: body.clientHeight} : null,
    curSlide: (q('[data-side-slide].cur') || {}) ? null : null
  };
})()"""


def open_player(pg, slide=0):
    pg.goto("http://127.0.0.1:%d/edu.html" % PORT, wait_until="domcontentloaded")
    pg.wait_for_timeout(650)
    pg.evaluate("EDU_PLANA.open({autoplay:false, slide:%d})" % slide)
    pg.wait_for_timeout(900)


def new_page(b, w, h, mobile=False):
    ctx = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1,
                        is_mobile=mobile, has_touch=mobile)
    pg = ctx.new_page()
    errs, http = [], []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append("console:" + m.text) if m.type == "error" else None)
    pg.on("response", lambda r: http.append("%s %s" % (r.status, r.url)) if r.status >= 400 else None)
    return ctx, pg, errs, http


def pc_case(p, w, h):
    name = "PC %dx%d" % (w, h)
    print("\n== %s" % name)
    b = p.chromium.launch()
    ctx, pg, errs, http = new_page(b, w, h)
    open_player(pg, 0)
    d = pg.evaluate(PROBE)

    # ① 기본: 목차 접힘
    check("[%s] 기본 진입 시 목차 드로어 접힘(화면 밖)" % name, d["side"]["right"] <= 1, d["side"])
    check("[%s] 상단 목차 버튼은 라벨·툴팁이 있는 알약" % name,
          d["btn"]["vis"] and d["btn"]["txt"] == "목차" and bool(d["btn"]["title"]), d["btn"])
    check("[%s] 목차 버튼 aria-expanded=false" % name, d["btn"]["exp"] == "false", d["btn"])
    check("[%s] 본문이 화면 폭 전체" % name, d["body"]["x"] == 0 and d["body"]["w"] == w, d["body"])
    check("[%s] 슬라이드가 좌우 대칭으로 넓게(≥900px)" % name,
          d["slide"]["w"] >= 900 and abs(d["slide"]["x"] - (w - d["slide"]["right"])) <= 2, d["slide"])

    # ② 하단 바 슬림
    check("[%s] 하단 바 높이 ≤ 100px (실제 %d)" % (name, d["dock"]["h"]), d["dock"]["h"] <= 100, d["dock"])
    check("[%s] 하단 바가 아래 끝에 붙음(여백 0)" % name,
          d["dock"]["bottom"] == h and d["dockMarginBottom"] == "0px", [d["dock"], d["dockMarginBottom"]])
    check("[%s] 자막 줄 높이 ≤ 52px (실제 %d)" % (name, d["cap"]["h"]), d["cap"]["h"] <= 52, d["cap"])
    check("[%s] 컨트롤 줄 높이 ≤ 48px (실제 %d)" % (name, d["ctl"]["h"]), d["ctl"]["h"] <= 48, d["ctl"])
    check("[%s] 본문 영역이 화면 높이-165px 이상(실제 %d)" % (name, d["body"]["h"]),
          d["body"]["h"] >= h - 165, [d["body"], h])
    check("[%s] 하단 바가 본문을 덮지 않음" % name, d["body"]["bottom"] <= d["dock"]["y"] + 1, [d["body"], d["dock"]])
    check("[%s] 자막 1~2줄 유지 · 가독 폭 확보" % name, 1 <= d["capLines"] <= 2 and d["capText"], [d["capLines"], d["capText"]])

    # ③ 열기
    pg.click("#pa-btnSide")
    pg.wait_for_timeout(420)
    d2 = pg.evaluate(PROBE)
    check("[%s] 목차 버튼 → 드로어 열림" % name, d2["cls"].find("toc-open") >= 0 and d2["side"]["x"] == 0, [d2["cls"], d2["side"]])
    check("[%s] aria-expanded=true · 라벨 전환" % name,
          d2["btn"]["exp"] == "true" and "닫기" in (d2["btn"]["label"] or ""), d2["btn"])
    check("[%s] 드로어는 상단 바를 덮지 않음" % name, d2["side"]["y"] >= d2["top"]["h"], [d2["side"], d2["top"]])
    check("[%s] 바깥 딤(scrim) 표시" % name, d2["scrimVis"], d2["scrimVis"])
    check("[%s] 드로어를 열어도 본문 폭·위치 그대로" % name,
          d2["slide"]["x"] == d["slide"]["x"] and d2["slide"]["w"] == d["slide"]["w"], [d["slide"], d2["slide"]])
    if SHOTS:
        pg.screenshot(path=os.path.join(OUT, "check-%dx%d-open.png" % (w, h)))

    # ④ 버튼 다시 눌러 닫기
    pg.click("#pa-btnSide")
    pg.wait_for_timeout(420)
    d3 = pg.evaluate(PROBE)
    check("[%s] 버튼 다시 누르면 드로어 닫힘" % name, d3["side"]["right"] <= 1 and d3["btn"]["exp"] == "false", [d3["side"], d3["btn"]])

    # ⑤ 바깥(본문) 누르면 닫힘
    pg.click("#pa-btnSide"); pg.wait_for_timeout(400)
    pg.mouse.click(int(w * 0.72), int(h * 0.45))
    pg.wait_for_timeout(420)
    d4 = pg.evaluate(PROBE)
    check("[%s] 바깥을 누르면 닫힘" % name, d4["side"]["right"] <= 1 and d4["btn"]["exp"] == "false", [d4["side"], d4["btn"]])

    # ⑥ Esc로 닫힘
    pg.click("#pa-btnSide"); pg.wait_for_timeout(400)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(420)
    d5 = pg.evaluate(PROBE)
    check("[%s] Esc로 닫힘" % name, d5["side"]["right"] <= 1 and d5["btn"]["exp"] == "false", [d5["side"], d5["btn"]])

    # ⑦ 교시/슬라이드 선택 → 이동 + 닫힘
    pg.click("#pa-btnSide"); pg.wait_for_timeout(400)
    pg.click("#pa-sideSlides li:nth-child(3) button")
    pg.wait_for_timeout(600)
    d6 = pg.evaluate(PROBE)
    check("[%s] 목차에서 3번 슬라이드 선택 → 3/17로 이동" % name, (d6["slideNo"] or "").startswith("3/"), d6["slideNo"])
    check("[%s] 교시를 고르면 드로어 닫힘" % name, d6["side"]["right"] <= 1 and d6["btn"]["exp"] == "false", [d6["side"], d6["btn"]])

    # ⑦-b 하단 목차 버튼도 같은 드로어를 연다(PC)
    pg.click("#pa-btnToc"); pg.wait_for_timeout(420)
    d6b = pg.evaluate(PROBE)
    check("[%s] 하단 '목차 n/17' 버튼도 드로어를 엶" % name, d6b["side"]["x"] == 0 and "toc-open" in d6b["cls"], [d6b["cls"], d6b["side"]])
    pg.mouse.click(int(w * 0.72), int(h * 0.45))
    pg.wait_for_timeout(420)
    d6c = pg.evaluate(PROBE)
    check("[%s] 드로어 밖(본문·하단 바)을 누르면 닫힘" % name, d6c["side"]["right"] <= 1, d6c["side"])

    # ⑧ 넘침·오류
    check("[%s] 문서 가로 넘침 0" % name, d6["docOverflow"] <= 0, d6["docOverflow"])
    check("[%s] 본문 가로 넘침 0" % name, d6["bodyScroll"]["sw"] <= d6["bodyScroll"]["cw"] + 1, d6["bodyScroll"])
    check("[%s] 콘솔 오류 0" % name, not errs, errs[:3])
    check("[%s] HTTP 4xx·5xx 0" % name, not http, http[:3])
    ctx.close(); b.close()


def mobile_case(p, w, h, name):
    print("\n== %s" % name)
    b = p.chromium.launch()
    ctx, pg, errs, http = new_page(b, w, h, mobile=True)
    open_player(pg, 0)
    d = pg.evaluate(PROBE)
    check("[%s] 목차 드로어·스크림 숨김(모바일)" % name, (not d["sideVis"]) and (not d["scrimVis"]), [d["sideVis"], d["scrimVis"]])
    check("[%s] 목차 버튼 숨김(모바일은 시트 목차 사용)" % name, not d["btn"]["vis"], d["btn"])
    check("[%s] 가로 넘침 0" % name, d["docOverflow"] <= 0 and d["bodyScroll"]["sw"] <= d["bodyScroll"]["cw"] + 1, [d["docOverflow"], d["bodyScroll"]])
    check("[%s] 하단 바가 본문을 덮지 않음" % name, d["body"]["bottom"] <= d["dock"]["y"] + 1, [d["body"], d["dock"]])
    if h > w:  # 세로
        check("[%s] 세로 하단 바 62+62=124px 유지" % name, d["cap"]["h"] == 62 and d["ctl"]["h"] == 62, [d["cap"], d["ctl"]])
        check("[%s] 세로 본문이 화면 폭 전체" % name, d["body"]["w"] == w, d["body"])
    else:      # 가로보기
        check("[%s] 가로보기 상단 40px·하단 46px 유지" % name, d["top"]["h"] == 40 and d["dock"]["h"] == 46, [d["top"], d["dock"]])
        check("[%s] 가로보기에서 자막 줄 숨김(한 줄 아이콘 바)" % name, d["cap"]["h"] == 0, d["cap"])
    check("[%s] 콘솔 오류 0" % name, not errs, errs[:3])
    check("[%s] HTTP 4xx·5xx 0" % name, not http, http[:3])
    if h > w:
        pg.click("#pa-btnOptions"); pg.wait_for_timeout(350)
        pg.click("#pa-optToc"); pg.wait_for_timeout(350)
        check("[%s] 모바일 목차 시트(17장) 정상" % name,
              pg.evaluate("document.querySelectorAll('[data-toc]').length") == 17, None)
        pg.click("#pa-sheetContent .edu-sheet-close"); pg.wait_for_timeout(250)
        check("[%s] 시트 닫기 정상" % name,
              pg.evaluate("!document.getElementById('pa-sheetWrap').classList.contains('open')"), None)
    if SHOTS:
        pg.screenshot(path=os.path.join(OUT, "check-%s.png" % name))
    ctx.close(); b.close()


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), LS.H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        pc_case(p, 1440, 900)
        pc_case(p, 1280, 800)
        mobile_case(p, 390, 844, "mobile-portrait-390x844")
        mobile_case(p, 844, 390, "mobile-landscape-844x390")
    srv.shutdown()
    print("\n=== 통과 %d / 실패 %d ===" % (len(PASS), len(FAIL)))
    if FAIL:
        for f in FAIL:
            print(" - " + f)
        sys.exit(1)


if __name__ == "__main__":
    main()
