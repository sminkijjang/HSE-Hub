#!/usr/bin/env python3
"""
PR #8 — iPhone 3종 수정(배지 줄바꿈·화학물질 예시·관리자 저장 버튼) 실측

  shots  : 트리별 스크린샷(헤더 / 화학물질 패널 / 관리자 모달)을 뜬다.
  verify : 가로 넘침·콘솔/JS 오류·배지 기하·화학물질 placeholder 줄수·관리자 저장 버튼 도달성

사용:
  python3 qa_ios3.py shots  --tree <root> --out <dir>
  python3 qa_ios3.py verify --tree <root> --out <dir> [--label new]

로그인 상태는 실제 로그인 대신 공개 API(`HBShell.setRole`)로 그린다(화면 배치만 보는 검사).
관리자 모달은 잠금 화면을 건너뛰고 편집 화면(레이아웃/회원 탭)을 직접 열어 잰다.
"""
import argparse, json, os, subprocess, sys, socket, time
from playwright.sync_api import sync_playwright

VIEWPORTS = [
    ("320x568", 320, 568),
    ("360x640", 360, 640),
    ("375x667", 375, 667),
    ("390x844", 390, 844),
    ("768x1024", 768, 1024),
    ("1024x768", 1024, 768),
    ("1440x900", 1440, 900),
    ("land844x390", 844, 390),
    ("land667x375", 667, 375),
]
PAGES = ["index.html", "edu.html", "risk.html", "jsa.html"]
SHOT_VP = [("320x568", 320, 568), ("360x640", 360, 640), ("390x844", 390, 844), ("1440x900", 1440, 900)]

OVERFLOW_JS = r"""
() => {
  const de = document.documentElement, cw = de.clientWidth, rows = [];
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (r.right <= cw + 0.5 && r.left >= -0.5) continue;
    let clip = false, p = el.parentElement;
    while (p && p !== de) {
      const s = getComputedStyle(p);
      if (/hidden|auto|scroll/.test(s.overflowX)) { clip = true; break; }
      p = p.parentElement;
    }
    rows.push({ tag: el.tagName.toLowerCase(), id: el.id || null,
      cls: (typeof el.className === 'string' ? el.className : '').slice(0, 80),
      left: +r.left.toFixed(1), right: +r.right.toFixed(1), clipped: clip });
  }
  return { clientWidth: cw, scrollWidth: de.scrollWidth, bodyScrollWidth: document.body.scrollWidth,
    overflowPx: Math.max(0, de.scrollWidth - cw), overflowEls: rows.slice(0, 15),
    overflowElCount: rows.length, unclippedCount: rows.filter(r => !r.clipped).length };
}
"""

HEADER_JS = r"""
(role) => {
  const q = s => document.querySelector(s);
  const bx = el => { if (!el) return null; const r = el.getBoundingClientRect();
    return { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1),
             right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) }; };
  window.HBShell.setRole(role, '송민기');
  const badge = q('.hb-role'), txt = q('.hb-role-text'), menu = q('.hb-menu-btn'), brand = q('.hb-brand');
  const cs = getComputedStyle(txt);
  const rows = [...document.querySelectorAll('.hb-header-in > *')]
    .filter(e => getComputedStyle(e).display !== 'none')
    .map(e => { const r = e.getBoundingClientRect();
      return { cls: String(e.className || '').slice(0, 24), y: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1) }; });
  /* 시각적 줄 수 — 세로로 겹치는 요소는 같은 줄로 묶는다 */
  const lineTops = [];
  rows.slice().sort((a, b) => a.y - b.y).forEach(r => {
    const hit = lineTops.find(l => !(r.bottom <= l.y || r.y >= l.bottom));
    if (hit) { hit.y = Math.min(hit.y, r.y); hit.bottom = Math.max(hit.bottom, r.bottom); }
    else lineTops.push({ y: r.y, bottom: r.bottom });
  });
  lineTops.sort((a, b) => a.y - b.y);
  const b = badge.getBoundingClientRect(), m = menu.getBoundingClientRect();
  const a = { right: b.right, left: b.left, top: b.top, bottom: b.bottom };
  return {
    role, text: txt.textContent,
    badge: bx(badge), badgeTextClientW: txt.clientWidth, badgeTextScrollW: txt.scrollWidth,
    badgeEllipsis: txt.scrollWidth > txt.clientWidth + 0.5,
    badgeTextLines: Math.round(txt.getBoundingClientRect().height / (parseFloat(cs.lineHeight) || 15)),
    badgeNowrap: cs.whiteSpace,
    brand: bx(brand), brandNameTruncated: (() => { const n = q('.hb-brand-name'); return n.scrollWidth > n.clientWidth + 0.5; })(),
    menu: bx(menu),
    gapBadgeMenu: +(m.left - b.right).toFixed(1),
    overlapBadgeMenu: !(a.right <= m.left || m.right <= a.left || a.bottom <= m.top || m.bottom <= a.top),
    headerLineTops: lineTops.map(l => +l.y.toFixed(1)), headerLines: lineTops.length,
    actionsTouch: { w: +m.width.toFixed(1), h: +m.height.toFixed(1) },
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
  };
}
"""

CHEM_JS = r"""
() => {
  const q = s => document.querySelector(s);
  const bx = el => { if (!el) return null; const r = el.getBoundingClientRect();
    return { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; };
  if (window.HU) HU.go('chem');
  const ta = q('#chemInput');
  const cs = getComputedStyle(ta);
  const m = document.createElement('div');
  m.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre-wrap;word-break:break-word;';
  m.style.width = (ta.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) + 'px';
  m.style.font = cs.font; m.style.lineHeight = cs.lineHeight; m.style.letterSpacing = cs.letterSpacing;
  m.textContent = ta.placeholder;
  document.body.appendChild(m);
  const phH = m.getBoundingClientRect().height; m.remove();
  const visH = ta.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const chips = [...document.querySelectorAll('#chemChips .chem-chip')];
  const chipRows = [...new Set(chips.map(c => Math.round(c.getBoundingClientRect().top)))];
  const chipClipped = chips.filter(c => { const e = c.getBoundingClientRect();
      return e.right > document.documentElement.clientWidth + 0.5 || e.left < -0.5; }).length;
  /* 칩 글자가 칩 안에서 잘리거나 줄바꿈됐는지 */
  const chipTextWrapped = chips.filter(c => c.getBoundingClientRect().height > 28).length;
  const hint = ta.nextElementSibling;
  return {
    placeholder: ta.placeholder, placeholderHeight: +phH.toFixed(1), visibleTextHeight: +visH.toFixed(1),
    placeholderClipped: phH > visH + 1, placeholderLines: Math.round(phH / parseFloat(cs.lineHeight)),
    visibleLines: +(visH / parseFloat(cs.lineHeight)).toFixed(2),
    textarea: bx(ta), chipCount: chips.length, chipRows: chipRows.length,
    chipClippedCount: chipClipped, chipTextWrappedCount: chipTextWrapped,
    hint: hint ? { tag: hint.tagName.toLowerCase(), text: hint.textContent.trim().slice(0, 120), box: bx(hint) } : null,
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
  };
}
"""

ADMIN_OPEN_JS = r"""
(tab) => {
  const q = s => document.querySelector(s);
  HA.open();
  q('#adminLocked').classList.add('hidden');
  q('#adminRestricted').classList.add('hidden');
  q('#adminEditor').classList.remove('hidden');
  HA.setTab(tab);
  return true;
}
"""

ADMIN_JS = r"""
() => {
  const q = s => document.querySelector(s);
  const bx = el => { if (!el) return null; const r = el.getBoundingClientRect();
    return { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1),
             right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) }; };
  const modal = q('#adminModal'), card = modal.firstElementChild, save = q('#adminSaveBtn'), bodyEl = q('#adminBody');
  const c = card.getBoundingClientRect(), s = save.getBoundingClientRect();
  const sc = s.left + s.width / 2, sy = s.top + s.height / 2;
  let hit = null;
  if (sc >= 0 && sy >= 0 && sc <= innerWidth && sy <= innerHeight) {
    const t = document.elementFromPoint(sc, sy); hit = !!(t && (t === save || save.contains(t)));
  }
  /* 본문을 끝까지 스크롤한 뒤에도 저장 버튼이 그대로인지 */
  bodyEl.scrollTop = bodyEl.scrollHeight;
  const s2 = save.getBoundingClientRect();
  return {
    card: bx(card), save: bx(save),
    cardInViewport: c.top >= -0.5 && c.bottom <= innerHeight + 0.5,
    cardTopClipped: +(0 - c.top).toFixed(1) < 0 ? false : +(-c.top).toFixed(1),
    saveInViewport: s.top >= -0.5 && s.bottom <= innerHeight + 0.5,
    saveBottomGap: +(innerHeight - s.bottom).toFixed(1),
    saveHitTest: hit,
    footer: bx(save.parentElement.parentElement),
    body: bx(bodyEl), bodyScroll: { h: bodyEl.scrollHeight, ch: bodyEl.clientHeight, st: bodyEl.scrollTop },
    saveAfterBodyScrollBottom: { x: +s2.left.toFixed(1), y: +s2.top.toFixed(1), h: +s2.height.toFixed(1), bottom: +s2.bottom.toFixed(1) },
    saveInViewportAfterScroll: s2.top >= -0.5 && s2.bottom <= innerHeight + 0.5,
    modalScroll: { h: modal.scrollHeight, ch: modal.clientHeight, st: modal.scrollTop },
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
  };
}
"""


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


def wait_port(port, timeout=15):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with socket.create_connection(("127.0.0.1", port), 0.3):
                return True
        except OSError:
            time.sleep(0.1)
    raise RuntimeError("server did not start")


def serve(root):
    port = free_port()
    proc = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"],
                            cwd=os.path.abspath(root), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    wait_port(port)
    return proc, f"http://127.0.0.1:{port}"


ROLES = ["super_admin", "admin", "member", "pending", "suspended"]


def do_shots(root, out):
    os.makedirs(out, exist_ok=True)
    proc, base = serve(root)
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(headless=True)
            for name, W, H in SHOT_VP:
                ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2,
                                    is_mobile=W < 800, has_touch=W < 800)
                pg = ctx.new_page()
                pg.goto(f"{base}/index.html", wait_until="load", timeout=60000)
                pg.wait_for_timeout(1500)
                pg.evaluate("() => { try { HBShell.setRole('super_admin','송민기'); } catch(e){} }")
                pg.wait_for_timeout(200)
                # 헤더(상단 120px)
                pg.screenshot(path=f"{out}/header_{name}.png", clip={"x": 0, "y": 0, "width": W, "height": min(H, 120)})
                # 화학물질 패널
                pg.evaluate("() => { try { HU.go('chem'); } catch(e){} }")
                pg.wait_for_timeout(600)
                el = pg.query_selector("#panel-chem")
                if el:
                    el.screenshot(path=f"{out}/chem_{name}.png")
                # 관리자 모달(레이아웃 탭)
                pg.evaluate(ADMIN_OPEN_JS, "layout")
                pg.wait_for_timeout(500)
                if name == "1440x900":
                    pg.screenshot(path=f"{out}/admin_1440x900.png")
                else:
                    pg.screenshot(path=f"{out}/admin_{name}.png")
                # 관리자 모달(회원 탭 — 가장 긴 목록)
                pg.evaluate("() => HA.setTab('members')")
                pg.wait_for_timeout(700)
                if name != "1440x900":
                    pg.screenshot(path=f"{out}/admin_members_{name}.png")
                ctx.close()
            b.close()
    finally:
        proc.terminate()


def do_verify(root, out, label):
    os.makedirs(out, exist_ok=True)
    proc, base = serve(root)
    res = {"tree": label, "root": os.path.abspath(root), "viewports": {}, "header_roles": {},
           "chem": {}, "admin": {}, "console": {}}
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(headless=True)
            # 1) 4페이지 × 뷰포트: 넘침·오류
            for name, W, H in VIEWPORTS:
                ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=1)
                per = {}
                for page in PAGES:
                    pg = ctx.new_page()
                    errs, cerrs, net = [], [], []
                    pg.on("pageerror", lambda e: errs.append(str(e)))
                    pg.on("console", lambda m: cerrs.append(m.text) if m.type == "error" else None)
                    pg.on("requestfailed", lambda r: net.append(r.url))
                    pg.goto(f"{base}/{page}", wait_until="load", timeout=60000)
                    pg.wait_for_timeout(900)
                    ov = pg.evaluate(OVERFLOW_JS)
                    per[page] = {"overflowPx": ov["overflowPx"], "overflowElCount": ov["overflowElCount"],
                                 "unclippedCount": ov["unclippedCount"], "overflowEls": ov["overflowEls"][:5],
                                 "jsErrors": errs[:5], "consoleErrors": cerrs[:5], "requestFailed": net[:5]}
                    # 모바일 드로어 열림 상태도 확인
                    if W < 1180:
                        try:
                            pg.click("[data-hb-menu-btn]", timeout=3000)
                            pg.wait_for_timeout(250)
                            per[page]["menuOpenOverflowPx"] = pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
                        except Exception as e:
                            per[page]["menuOpenError"] = str(e)[:80]
                    pg.close()
                res["viewports"][name] = per
                ctx.close()

            # 2) 헤더 배지(등급 5종) — 320/360/390/1440
            for name, W, H in [("320x568", 320, 568), ("360x640", 360, 640), ("390x844", 390, 844), ("1440x900", 1440, 900)]:
                ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2,
                                    is_mobile=W < 800, has_touch=W < 800)
                pg = ctx.new_page()
                pg.goto(f"{base}/index.html", wait_until="load", timeout=60000)
                pg.wait_for_timeout(1200)
                res["header_roles"][name] = {}
                for role in ROLES:
                    res["header_roles"][name][role] = pg.evaluate(HEADER_JS, role)
                ctx.close()

            # 3) 화학물질 입력 예시 — 320/360/390/1440
            for name, W, H in [("320x568", 320, 568), ("360x640", 360, 640), ("390x844", 390, 844), ("1440x900", 1440, 900)]:
                ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2,
                                    is_mobile=W < 800, has_touch=W < 800)
                pg = ctx.new_page()
                pg.goto(f"{base}/index.html", wait_until="load", timeout=60000)
                pg.wait_for_timeout(1200)
                res["chem"][name] = pg.evaluate(CHEM_JS)
                ctx.close()

            # 4) 관리자 모달 — 레이아웃/회원 탭, 320·360·375·390·768·1440·가로
            for name, W, H in [("320x568", 320, 568), ("360x640", 360, 640), ("375x667", 375, 667),
                               ("390x844", 390, 844), ("768x1024", 768, 1024), ("1440x900", 1440, 900),
                               ("land844x390", 844, 390)]:
                ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2,
                                    is_mobile=W < 800, has_touch=W < 800)
                pg = ctx.new_page()
                pg.goto(f"{base}/index.html", wait_until="load", timeout=60000)
                pg.wait_for_timeout(1200)
                res["admin"][name] = {}
                for tab in ("layout", "members"):
                    pg.evaluate(ADMIN_OPEN_JS, tab)
                    pg.wait_for_timeout(900)
                    res["admin"][name][tab] = pg.evaluate(ADMIN_JS)
                    res["admin"][name][tab]["tabStripOverflowPx"] = pg.evaluate(
                        "() => { const t = document.querySelector('#adminEditor .tab-scroll'); return t ? t.scrollWidth - t.clientWidth : null; }")
                ctx.close()
            b.close()
    finally:
        proc.terminate()

    # 요약
    worst_overflow = 0
    js_err = console_err = 0
    for vp, per in res["viewports"].items():
        for page, d in per.items():
            worst_overflow = max(worst_overflow, d["overflowPx"], d.get("menuOpenOverflowPx", 0) or 0)
            js_err += len(d["jsErrors"]); console_err += len(d["consoleErrors"])
    res["summary"] = {"worstOverflowPx": worst_overflow, "jsErrors": js_err, "consoleErrors": console_err}
    json.dump(res, open(os.path.join(out, f"verify-{label}.json"), "w"), ensure_ascii=False, indent=1)
    print(json.dumps(res["summary"], ensure_ascii=False))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["shots", "verify"])
    ap.add_argument("--tree", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--label", default="new")
    a = ap.parse_args()
    if a.cmd == "shots":
        do_shots(a.tree, a.out)
    else:
        do_verify(a.tree, a.out, a.label)
