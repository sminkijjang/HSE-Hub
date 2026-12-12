#!/usr/bin/env python3
"""
PR #8 — 다중 해상도·가로 화면·메뉴/모달 열림 상태 실측 (Playwright Chromium headless)

측정 항목
  · 페이지별 가로 넘침(px) = documentElement.scrollWidth - clientWidth, 넘친 요소 목록
  · 콘솔 오류: JS 예외(pageerror) + console.error / 네트워크 실패(4xx·5xx, requestfailed) 분리 집계
  · 상태: 기본 / 모바일 드로어 열림 / 수강 규칙 모달 열림 / 플레이어 + 모달 열림
  · #btnEduRules · #btnEduRulesPlayer boundingBox

사용: python3 qa_matrix.py --out <dir> [--trees new=path,pre=path,main=path]
"""
import argparse, json, os, subprocess, sys, time, socket
from playwright.sync_api import sync_playwright

VIEWPORTS = [
    ("320x568", 320, 568),
    ("360x640", 360, 640),
    ("390x844", 390, 844),
    ("768x1024", 768, 1024),
    ("900x1000", 900, 1000),
    ("901x1000", 901, 1000),
    ("1440x900", 1440, 900),
    ("land844x390", 844, 390),
    ("land667x375", 667, 375),
]
PAGES = ["index.html", "edu.html", "risk.html", "jsa.html"]

OVERFLOW_JS = r"""
() => {
  const de = document.documentElement;
  const cw = de.clientWidth;
  const rows = [];
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (r.right <= cw + 0.5 && r.left >= -0.5) continue;
    let clip = false, p = el.parentElement;
    while (p && p !== document.documentElement) {
      const s = getComputedStyle(p);
      if (/hidden|auto|scroll/.test(s.overflowX)) { clip = true; break; }
      p = p.parentElement;
    }
    rows.push({
      tag: el.tagName.toLowerCase(),
      id: el.id || null,
      cls: (typeof el.className === 'string' ? el.className : '').slice(0, 90),
      left: +r.left.toFixed(1), right: +r.right.toFixed(1),
      clippedByAncestor: clip
    });
  }
  return {
    clientWidth: cw, innerWidth: window.innerWidth,
    scrollWidth: de.scrollWidth, bodyScrollWidth: document.body.scrollWidth,
    overflowPx: Math.max(0, de.scrollWidth - cw),
    overflowEls: rows.slice(0, 20), overflowElCount: rows.length,
    unclippedCount: rows.filter(r => !r.clippedByAncestor).length
  };
}
"""

BOX_JS = r"""
(sel) => {
  const el = document.querySelector(sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  // 가운데 점이 실제로 이 요소(또는 자손)에 닿는지 = 가려짐 없이 누를 수 있는지
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let hit = null;
  if (cx >= 0 && cy >= 0 && cx <= innerWidth && cy <= innerHeight) {
    const t = document.elementFromPoint(cx, cy);
    hit = !!(t && (t === el || el.contains(t)));
  }
  return {
    x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1),
    right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1),
    inViewport: r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5,
    hitTest: hit,
    visible: cs.display !== 'none' && cs.visibility !== 'hidden',
    fontSize: cs.fontSize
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


def free_port(start=8800):
    for p in range(start, start + 200):
        try:
            with socket.socket() as s:
                s.bind(("127.0.0.1", p))
            return p
        except OSError:
            continue
    raise RuntimeError("no free port")


class Server:
    def __init__(self, root):
        self.root = os.path.abspath(root)
        self.port = free_port()
        self.proc = subprocess.Popen(
            [sys.executable, "-m", "http.server", str(self.port), "--bind", "127.0.0.1"],
            cwd=self.root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        wait_port(self.port)
        self.url = f"http://127.0.0.1:{self.port}"

    def close(self):
        self.proc.terminate()
        try:
            self.proc.wait(5)
        except Exception:
            self.proc.kill()


def attach(page, bucket):
    def on_console(msg):
        if msg.type == "error":
            # 리소스 로드 실패(404 등)는 네트워크 실패로 분류한다(로컬 정적 서버에 /api/* 없음).
            if "Failed to load resource" in msg.text:
                bucket["net_fail"].append("console: " + msg.text[:200])
            else:
                bucket["console_error"].append(msg.text[:300])
    page.on("console", on_console)
    page.on("pageerror", lambda e: bucket["pageerror"].append(str(e)[:300]))
    page.on("requestfailed", lambda r: bucket["net_fail"].append(
        f"{r.method} {r.url.split('127.0.0.1')[-1][:110]} — {r.failure}"))
    page.on("response", lambda r: bucket["http_err"].append(f"{r.status} {r.url.split('127.0.0.1')[-1][:110]}")
              if r.status >= 400 else None)


def settle(page):
    try:
        page.evaluate("""() => {
          document.querySelectorAll('img[loading=lazy]').forEach(i => i.loading = 'eager');
        }""")
        page.evaluate("() => (document.fonts && document.fonts.ready) ? document.fonts.ready.then(()=>true) : true")
    except Exception:
        pass
    page.wait_for_timeout(250)


def run_tree(tag, base, out, only_pages=None, only_vps=None, states=True):
    res = {"tree": tag, "url": base, "rows": [], "states": [], "buttons": {}, "runtime": {}}
    pages = only_pages or PAGES
    vps = [v for v in VIEWPORTS if (not only_vps or v[0] in only_vps)]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        res["runtime"]["chromium"] = browser.version
        for vname, w, h in vps:
            ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=1)
            for pg in pages:
                row = {"page": pg, "viewport": vname, "w": w, "h": h}
                bucket = {"console_error": [], "pageerror": [], "net_fail": [], "http_err": []}
                page = ctx.new_page()
                attach(page, bucket)
                try:
                    resp = page.goto(f"{base}/{pg}", wait_until="load", timeout=45000)
                    row["status"] = resp.status if resp else None
                except Exception as e:
                    row["status"] = f"ERR {e}"[:120]
                settle(page)
                m = page.evaluate(OVERFLOW_JS)
                row.update({
                    "clientWidth": m["clientWidth"], "scrollWidth": m["scrollWidth"],
                    "overflowPx": m["overflowPx"], "overflowElCount": m["overflowElCount"],
                    "unclippedCount": m["unclippedCount"], "overflowEls": m["overflowEls"][:6],
                    "errorsJs": bucket["pageerror"] + bucket["console_error"],
                    "errorsNet": bucket["http_err"] + bucket["net_fail"],
                })
                res["rows"].append(row)

                if not states:
                    page.close()
                    continue
                # ---- 상태 2: 모바일 드로어 열림 ----
                st = {"page": pg, "viewport": vname, "state": "menu-open"}
                st_b = {"console_error": [], "pageerror": [], "net_fail": [], "http_err": []}
                p2 = ctx.new_page()
                attach(p2, st_b)
                try:
                    p2.goto(f"{base}/{pg}", wait_until="load", timeout=45000)
                    settle(p2)
                    p2.click("[data-hb-menu-btn]", timeout=8000)
                    p2.wait_for_timeout(350)
                    st["bodyOpen"] = p2.evaluate("() => document.body.classList.contains('hb-menu-open')")
                    m2 = p2.evaluate(OVERFLOW_JS)
                    st.update({"overflowPx": m2["overflowPx"], "overflowElCount": m2["overflowElCount"],
                               "unclippedCount": m2["unclippedCount"], "overflowEls": m2["overflowEls"][:5]})
                    st["toggleBtn"] = p2.evaluate(BOX_JS, "[data-hb-menu-btn]")
                    st["toggleExpanded"] = p2.evaluate(
                        "() => document.querySelector('[data-hb-menu-btn]').getAttribute('aria-expanded')")
                    st["closeBtn"] = st["toggleBtn"]
                    st["menuEl"] = p2.evaluate(BOX_JS, "[data-hb-menu]")
                    # 닫기 동작 확인
                    if st["closeBtn"] and st["closeBtn"]["hitTest"]:
                        p2.click("[data-hb-menu-btn]", timeout=5000)
                        p2.wait_for_timeout(250)
                        st["closesOnClick"] = not p2.evaluate(
                            "() => document.body.classList.contains('hb-menu-open')")
                    else:
                        st["closesOnClick"] = None
                    st["errorsJs"] = st_b["pageerror"] + st_b["console_error"]
                    st["errorsNet"] = st_b["http_err"] + st_b["net_fail"]
                except Exception as e:
                    st["error"] = str(e)[:200]
                res["states"].append(st)
                p2.close()

                # ---- edu 전용: 모달·플레이어 상태 + 버튼 실측 ----
                if pg == "edu.html":
                    _edu_states(ctx, base, vname, w, h, res)
                page.close()
            ctx.close()
        browser.close()
    return res


def _edu_states(ctx, base, vname, w, h, res):
    # 기본 상태 버튼 크기
    b_bucket = {"console_error": [], "pageerror": [], "net_fail": [], "http_err": []}
    p = ctx.new_page()
    attach(p, b_bucket)
    try:
        p.goto(f"{base}/edu.html", wait_until="load", timeout=45000)
        settle(p)
        p.locator("#btnEduRules").scroll_into_view_if_needed()
        p.evaluate("() => document.getElementById('btnEduRules').scrollIntoView({block:'center'})")
        p.wait_for_timeout(600)
        res["buttons"][f"catalog@{vname}"] = p.evaluate(BOX_JS, "#btnEduRules")
    except Exception as e:
        res["buttons"][f"catalog@{vname}"] = {"error": str(e)[:150]}

    # 모달 열림(카탈로그)
    st = {"page": "edu.html", "viewport": vname, "state": "rules-modal"}
    b2 = {"console_error": [], "pageerror": [], "net_fail": [], "http_err": []}
    p2 = ctx.new_page()
    attach(p2, b2)
    try:
        p2.goto(f"{base}/edu.html", wait_until="load", timeout=45000)
        settle(p2)
        p2.click("#btnEduRules", timeout=8000)
        p2.wait_for_timeout(400)
        st["modalOpen"] = p2.evaluate("() => !document.getElementById('settingsModal').classList.contains('hidden')")
        m = p2.evaluate(OVERFLOW_JS)
        st.update({"overflowPx": m["overflowPx"], "overflowElCount": m["overflowElCount"],
                   "unclippedCount": m["unclippedCount"], "overflowEls": m["overflowEls"][:5]})
        st["closeBtn"] = p2.evaluate(BOX_JS, '#settingsModal button[aria-label="닫기"]')
        st["title"] = p2.evaluate("() => (document.querySelector('#settingsModal h2, #settingsModal h3')||{}).textContent")
        if st["closeBtn"] and st["closeBtn"]["hitTest"]:
            p2.click('#settingsModal button[aria-label="닫기"]', timeout=5000)
            p2.wait_for_timeout(250)
            st["closesOnClick"] = p2.evaluate(
                "() => document.getElementById('settingsModal').classList.contains('hidden')")
        else:
            st["closesOnClick"] = None
        st["errorsJs"] = b2["pageerror"] + b2["console_error"]
        st["errorsNet"] = b2["http_err"] + b2["net_fail"]
    except Exception as e:
        st["error"] = str(e)[:200]
    res["states"].append(st)
    p2.close()

    # 플레이어 + 플레이어의 수강 규칙 버튼 + 모달
    st2 = {"page": "edu.html", "viewport": vname, "state": "player+modal"}
    b3 = {"console_error": [], "pageerror": [], "net_fail": [], "http_err": []}
    p3 = ctx.new_page()
    attach(p3, b3)
    try:
        # 플레이어는 해시 경로로 바로 연다(사용자가 링크로 들어오는 경로와 같다).
        p3.goto(f"{base}/edu.html#/learn/hire8/1", wait_until="load", timeout=45000)
        settle(p3)
        p3.wait_for_timeout(1600)
        st2["playerVisible"] = p3.evaluate(
            "() => { const v = document.getElementById('viewPlayer'); return v && !v.classList.contains('hidden'); }")
        res["buttons"][f"player@{vname}"] = p3.evaluate(BOX_JS, "#btnEduRulesPlayer")
        m3 = p3.evaluate(OVERFLOW_JS)
        st2.update({"overflowPx": m3["overflowPx"], "overflowElCount": m3["overflowElCount"],
                    "unclippedCount": m3["unclippedCount"], "overflowEls": m3["overflowEls"][:5]})
        if st2["playerVisible"]:
            p3.click("#btnEduRulesPlayer", timeout=8000)
            p3.wait_for_timeout(400)
            st2["modalOpen"] = p3.evaluate(
                "() => !document.getElementById('settingsModal').classList.contains('hidden')")
            m4 = p3.evaluate(OVERFLOW_JS)
            st2["overflowPxModal"] = m4["overflowPx"]
            st2["unclippedCountModal"] = m4["unclippedCount"]
            st2["closeBtn"] = p3.evaluate(BOX_JS, '#settingsModal button[aria-label="닫기"]')
        st2["errorsJs"] = b3["pageerror"] + b3["console_error"]
        st2["errorsNet"] = b3["http_err"] + b3["net_fail"]
    except Exception as e:
        st2["error"] = str(e)[:200]
    res["states"].append(st2)
    p3.close()
    p.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--trees", default="")
    ap.add_argument("--only", default="")     # "new" 만 등
    ap.add_argument("--viewports", default="")
    ap.add_argument("--pages", default="")
    ap.add_argument("--rows-only", action="store_true")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    trees = {}
    for spec in [t for t in args.trees.split(",") if t]:
        k, v = spec.split("=", 1)
        trees[k] = v
    out_all = {}
    servers = {}
    try:
        for k, root in trees.items():
            servers[k] = Server(root)
        for k in trees:
            print(f"[qa] {k}: {servers[k].url} ({servers[k].root})", flush=True)
            r = run_tree(k, servers[k].url, args.out,
                         only_pages=[x for x in args.pages.split(",") if x] or None,
                         only_vps=[x for x in args.viewports.split(",") if x] or None,
                         states=not args.rows_only)
            json.dump(r, open(os.path.join(args.out, f"matrix-{k}.json"), "w"), ensure_ascii=False, indent=1)
            bad = [x for x in r["rows"] if x["overflowPx"] > 0 or x["errorsJs"]]
            print(f"[qa] {k}: rows={len(r['rows'])} with-overflow-or-jserror={len(bad)}", flush=True)
            out_all[k] = r
    finally:
        for s in servers.values():
            s.close()
    json.dump(out_all, open(os.path.join(args.out, "matrix-all.json"), "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
