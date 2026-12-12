#!/usr/bin/env python3
"""터치 대상 실측 — 보이는 박스(boundingBox)와 실제 누를 수 있는 범위(hit-area)를 함께 잰다."""
import json, os, subprocess, sys, socket, time
from playwright.sync_api import sync_playwright

TARGET_JS = r"""
(sel) => {
  const el = document.querySelector(sel);
  if (!el) return null;
  const r0 = el.getBoundingClientRect();
  const cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
  const hit = (x, y) => {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    const t = document.elementFromPoint(x, y);
    return !!(t && (t === el || el.contains(t)));
  };
  if (!hit(cx, cy)) return {box: [r0.width, r0.height], blocked: true};
  let up = 0; while (up < 80 && hit(cx, cy - up - 1)) up++;
  let dn = 0; while (dn < 80 && hit(cx, cy + dn + 1)) dn++;
  let lf = 0; while (lf < 120 && hit(cx - lf - 1, cy)) lf++;
  let rt = 0; while (rt < 120 && hit(cx + rt + 1, cy)) rt++;
  const r = el.getBoundingClientRect();
  return {
    box: [+r.width.toFixed(1), +r.height.toFixed(1)],
    hitArea: [+(lf + rt + 1).toFixed(1), +(up + dn + 1).toFixed(1)],
    pad: {up, down: dn, left: lf, right: rt}
  };
}
"""

def wait_port(port, timeout=15):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with socket.create_connection(("127.0.0.1", port), 0.3):
                return True
        except OSError:
            time.sleep(0.1)
    return False

def free_port(start=8950):
    for p in range(start, start + 100):
        try:
            with socket.socket() as s:
                s.bind(("127.0.0.1", p))
            return p
        except OSError:
            continue
    raise RuntimeError("no port")

tree = sys.argv[1] if len(sys.argv) > 1 else 'tmp/hse-hub-pr8-rebase'
out = sys.argv[2] if len(sys.argv) > 2 else 'tmp/pr8-qa/tap'
os.makedirs(out, exist_ok=True)
port = free_port()
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"],
                       cwd=os.path.abspath(tree), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
wait_port(port)
base = f"http://127.0.0.1:{port}"
VPS = [(320, 568), (360, 640), (390, 844), (768, 1024), (900, 1000), (901, 1000), (1440, 900), (844, 390), (667, 375)]
res = {"catalog": {}, "player": {}}
with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    for w, h in VPS:
        c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1)
        p = c.new_page()
        p.goto(f"{base}/edu.html", wait_until="load"); p.wait_for_timeout(1200)
        p.locator("#btnEduRules").scroll_into_view_if_needed()
        p.evaluate("() => document.getElementById('btnEduRules').scrollIntoView({block:'center'})")
        p.wait_for_timeout(700)
        res["catalog"][f"{w}x{h}"] = p.evaluate(TARGET_JS, "#btnEduRules")
        p2 = c.new_page()
        p2.goto(f"{base}/edu.html#/learn/hire8/1", wait_until="load"); p2.wait_for_timeout(1800)
        p2.locator("#btnEduRulesPlayer").scroll_into_view_if_needed()
        p2.evaluate("() => document.getElementById('btnEduRulesPlayer').scrollIntoView({block:'center'})")
        p2.wait_for_timeout(700)
        res["player"][f"{w}x{h}"] = p2.evaluate(TARGET_JS, "#btnEduRulesPlayer")
        c.close()
    # 실제 클릭 동작 (터치 판 가장자리에서 눌러도 버튼이 눌리는지)
    c = b.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=1)
    p = c.new_page()
    p.goto(f"{base}/edu.html", wait_until="load"); p.wait_for_timeout(1200)
    box = p.eval_on_selector("#btnEduRules", "e => { e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); return {x:r.x, y:r.y, w:r.width, h:r.height}; }")
    cx, cy = box["x"] + box["w"] / 2, box["y"] + box["h"] / 2
    p.mouse.click(cx, cy - 19)   # 보이는 박스 위쪽 바깥(터치 판 안쪽 가장자리)
    p.wait_for_timeout(400)
    res["edgeClickOpensModal"] = p.evaluate("() => !document.getElementById('settingsModal').classList.contains('hidden')")
    p.keyboard.press("Escape")
    p.evaluate("() => document.getElementById('settingsModal').classList.add('hidden')")
    b.close()
srv.terminate()
json.dump(res, open(os.path.join(out, 'tap-targets.json'), 'w'), ensure_ascii=False, indent=1)
for k in ("catalog", "player"):
    for vp, v in res[k].items():
        print(k, vp, "box", v.get("box"), "hit", v.get("hitArea"), v.get("pad"))
print("edgeClickOpensModal:", res.get("edgeClickOpensModal"))
