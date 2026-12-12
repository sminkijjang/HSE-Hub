#!/usr/bin/env python3
"""증거 스크린샷(최종) — 터치 영역 도해 포함."""
import os, subprocess, sys, socket, time
from playwright.sync_api import sync_playwright

def wait_port(port, timeout=15):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with socket.create_connection(("127.0.0.1", port), 0.3):
                return True
        except OSError:
            time.sleep(0.1)
    return False

def free_port(start=8990):
    for p in range(start, start + 80):
        try:
            with socket.socket() as s:
                s.bind(("127.0.0.1", p))
            return p
        except OSError:
            continue
    raise RuntimeError("no port")

tree = os.path.abspath(sys.argv[1]); out = os.path.abspath(sys.argv[2]); os.makedirs(out, exist_ok=True)
port = free_port()
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"],
                       cwd=tree, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
wait_port(port); base = f"http://127.0.0.1:{port}"

OVERLAY = r"""
(sel) => {
  const el = document.querySelector(sel);
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const hit = (x, y) => { const t = document.elementFromPoint(x, y); return !!(t && (t === el || el.contains(t))); };
  let up = 0; while (up < 60 && hit(cx, cy - up - 1)) up++;
  let dn = 0; while (dn < 60 && hit(cx, cy + dn + 1)) dn++;
  let lf = 0; while (lf < 80 && hit(cx - lf - 1, cy)) lf++;
  let rt = 0; while (rt < 80 && hit(cx + rt + 1, cy)) rt++;
  const w = lf + rt + 1, h = up + dn + 1;
  const box = document.createElement('div');
  box.style.cssText = `position:fixed;left:${cx - w/2}px;top:${cy - h/2}px;width:${w}px;height:${h}px;
    border:2px dashed #f43f5e;border-radius:6px;pointer-events:none;z-index:99999;box-sizing:border-box`;
  const tag = document.createElement('div');
  tag.textContent = `터치 영역 ${Math.round(w)}×${Math.round(h)}`;
  tag.style.cssText = `position:fixed;left:${cx - w/2}px;top:${cy + h/2 + 4}px;background:#f43f5e;color:#fff;
    font:700 11px/1.4 sans-serif;padding:2px 6px;border-radius:4px;pointer-events:none;z-index:99999;white-space:nowrap`;
  document.body.append(box, tag);
  return {x: r.x, y: r.y, w: r.width, h: r.height, hitW: w, hitH: h};
}
"""

def capture(p, name, clip):
    path = os.path.join(out, name)
    p.screenshot(path=path, clip=clip)
    print(path, flush=True)

with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)

    # 320·390 카탈로그 수강 규칙 버튼 (터치 영역 도해)
    for W, H, name in ((320, 568, "rules_btn_320.png"), (390, 844, "rules_btn_390.png")):
        c = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2)
        p = c.new_page()
        p.goto(f"{base}/edu.html", wait_until="load"); p.wait_for_timeout(1500)
        p.evaluate("() => document.getElementById('btnEduRules').scrollIntoView({block:'center'})")
        p.wait_for_timeout(700)
        info = p.evaluate(OVERLAY, "#btnEduRules"); p.wait_for_timeout(250)
        print(W, info)
        capture(p, name, {"x": 0, "y": max(0, info["y"] - 30), "width": W, "height": info["h"] + 96})
        c.close()

    # 360 플레이어 수강 규칙 버튼
    c = b.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2)
    p = c.new_page()
    p.goto(f"{base}/edu.html#/learn/hire8/1", wait_until="load"); p.wait_for_timeout(2200)
    info = p.evaluate(OVERLAY, "#btnEduRulesPlayer"); p.wait_for_timeout(250)
    print(360, info)
    capture(p, "player_rules_btn_360.png", {"x": 0, "y": 0, "width": 360, "height": 104})
    c.close()

    # 1440 카탈로그(도해 없이 원래 모습)
    c = b.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
    p = c.new_page()
    p.goto(f"{base}/edu.html", wait_until="load"); p.wait_for_timeout(1500)
    bb = p.eval_on_selector("#btnEduRules", "e => { e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; }")
    p.wait_for_timeout(300)
    bb = p.eval_on_selector("#btnEduRules", "e => { const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; }")
    capture(p, "rules_btn_1440.png", {"x": max(0, bb["x"] - 24), "y": bb["y"] - 12, "width": 260, "height": bb["h"] + 24})
    c.close()

    # 모달(320·390) + 플레이어 모달(360)
    for W, H, name in ((320, 568, "rules_modal_320.png"), (390, 844, "rules_modal_390.png")):
        c = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2)
        p = c.new_page()
        p.goto(f"{base}/edu.html", wait_until="load"); p.wait_for_timeout(1500)
        p.click("#btnEduRules"); p.wait_for_timeout(500)
        p.screenshot(path=os.path.join(out, name))
        print(name, flush=True)
        c.close()
    c = b.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2)
    p = c.new_page()
    p.goto(f"{base}/edu.html#/learn/hire8/1", wait_until="load"); p.wait_for_timeout(2200)
    p.click("#btnEduRulesPlayer"); p.wait_for_timeout(500)
    p.screenshot(path=os.path.join(out, "player_rules_modal_360.png"))
    print("player_rules_modal_360.png", flush=True)
    c.close()

    # 메뉴 열림 상태(320 index, 360 edu, 360 risk, 844×390 edu)
    for W, H, page_, name in ((320, 568, "index.html", "menu_index_320.png"),
                              (360, 640, "edu.html", "menu_edu_360.png"),
                              (360, 640, "risk.html", "menu_risk_360.png"),
                              (844, 390, "edu.html", "menu_edu_844x390.png")):
        c = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2)
        p = c.new_page()
        p.goto(f"{base}/{page_}", wait_until="load"); p.wait_for_timeout(1400)
        p.click("[data-hb-menu-btn]"); p.wait_for_timeout(450)
        p.screenshot(path=os.path.join(out, name))
        print(name, flush=True)
        c.close()
    b.close()
srv.terminate()
