#!/usr/bin/env python3
"""본문 바로가기(skip link)·aria-current 재확인 — 4페이지 × 390/1440."""
import json, os, subprocess, sys, socket, time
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

def free_port(start=8985):
    for p in range(start, start + 80):
        try:
            with socket.socket() as s:
                s.bind(("127.0.0.1", p))
            return p
        except OSError:
            continue
    raise RuntimeError("no port")

tree = os.path.abspath(sys.argv[1]); out = sys.argv[2]
port = free_port()
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"],
                       cwd=tree, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
wait_port(port); base = f"http://127.0.0.1:{port}"
res = {}
with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    for pg in ["index.html", "edu.html", "risk.html", "jsa.html"]:
        for W, H in ((390, 844), (1440, 900)):
            c = b.new_context(viewport={"width": W, "height": H})
            p = c.new_page()
            p.goto(f"{base}/{pg}", wait_until="load"); p.wait_for_timeout(1200)
            p.keyboard.press("Tab"); p.wait_for_timeout(250)
            skip = p.evaluate("""() => {
              const a = document.activeElement;
              const el = document.querySelector('.hb-skip');
              const r = el ? el.getBoundingClientRect() : null;
              return {tag: a.tagName, text: (a.textContent || '').trim().slice(0, 30),
                      isSkip: !!(el && a === el), href: el ? el.getAttribute('href') : null,
                      visible: !!(r && r.height > 0 && r.top >= -1 && r.top < 200)};
            }""")
            p.keyboard.press("Enter"); p.wait_for_timeout(300)
            after = p.evaluate("""() => { const a = document.activeElement;
              return {isMain: a.tagName === 'MAIN', tag: a.tagName, id: a.id}; }""")
            ari = p.evaluate("""() => {
              const all = [...document.querySelectorAll('[aria-current="page"]')];
              const vis = all.filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
              const where = all.map(e => e.closest('.hb-menu') ? 'menu' : (e.closest('.hb-nav') ? 'nav' : 'other'));
              return {dom: all.length, visible: vis.length, where: [...new Set(where)]};
            }""")
            menu_after = None
            if p.locator("[data-hb-menu-btn]").count():
                p.click("[data-hb-menu-btn]"); p.wait_for_timeout(350)
                menu_after = p.evaluate("""() => {
                  const all = [...document.querySelectorAll('[aria-current="page"]')];
                  const vis = all.filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
                  return {visible: vis.length, expanded: document.querySelector('[data-hb-menu-btn]').getAttribute('aria-expanded')};
                }""")
            res[f"{pg}@{W}"] = {"skip": skip, "afterEnter": after, "ariaCurrent": ari, "afterMenuOpen": menu_after}
            print(f"{pg}@{W}", skip, after, ari, menu_after, flush=True)
            c.close()
    b.close()
srv.terminate()
json.dump(res, open(out, "w"), ensure_ascii=False, indent=1)
