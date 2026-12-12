#!/usr/bin/env python3
"""
PR #8 — 관리자 설정 모달 오른쪽 잘림 실측/검증

  probe  : 모달을 열고 두 탭(레이아웃·회원)의 모든 자손 요소를 전수 검사해
           오른쪽으로 삐져나간/잘린 요소를 정확히 찾는다. (원인 규명)
  verify : 320·360·390·1440 에서 두 탭 넘침 0 / 카드가 화면 안 / 저장 버튼 클릭 가능 확인
  shots  : 수정 전/후 비교용 스크린샷(모달 전체·오른쪽 끝 클로즈업)

사용:
  python3 admin_width.py probe  --tree <root> --out <dir>
  python3 admin_width.py verify --tree <root> --out <dir> --label new
  python3 admin_width.py shots  --tree <root> --out <dir>

로그인 상태는 실제 로그인 대신 공개 API(`HBShell.setRole`)로 그리고,
관리자 모달은 잠금 화면을 건너뛰고 편집 화면을 직접 연다(배치만 보는 검사).
회원 탭 목록은 Supabase 실데이터를 기다리지 않고, 응답이 없으면 목록 없이 잰다.
"""
import argparse, json, os, subprocess, sys, socket, time
from playwright.sync_api import sync_playwright

VIEWPORTS = [("320x568", 320, 568), ("360x640", 360, 640), ("375x667", 375, 667), ("390x844", 390, 844),
             ("480x800", 480, 800), ("639x800", 639, 800), ("640x800", 640, 800),
             ("768x1024", 768, 1024), ("1024x768", 1024, 768), ("1440x900", 1440, 900),
             ("land844x390", 844, 390), ("land667x375", 667, 375)]
BROWSERS = {"chromium": "chromium", "webkit": "webkit"}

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

# 모달 카드 오른쪽 경계를 넘는 자손 전수 검사
PROBE_JS = r"""
() => {
  const q = s => document.querySelector(s);
  const modal = q('#adminModal'), card = modal.firstElementChild;
  const c = card.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const cs0 = getComputedStyle(card);
  const path = el => {
    const p = [];
    for (let e = el; e && e !== modal; e = e.parentElement) {
      let s = e.tagName.toLowerCase();
      if (e.id) s += '#' + e.id;
      const cl = (typeof e.className === 'string' ? e.className : '').trim().split(/\s+/).filter(Boolean).slice(0, 4);
      if (cl.length) s += '.' + cl.join('.');
      p.unshift(s);
    }
    return p.join(' > ');
  };
  const rows = [];
  for (const el of card.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const overRight = +(r.right - c.right).toFixed(1);
    const overVw = +(r.right - vw).toFixed(1);
    const scrollOver = el.scrollWidth - el.clientWidth;
    const formCtl = /^(input|textarea|select)$/.test(el.tagName.toLowerCase());
    const ellipsis = cs.textOverflow === 'ellipsis';   // 말줄임(…)은 의도된 잘림이라 제외
    // 잘림 여부: 조상 중 overflow-x hidden/clip/auto/scroll 이 있으면 화면 밖으로 나간 부분은 안 보인다
    let clipAnc = null;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (/hidden|clip|auto|scroll/.test(s.overflowX)) { clipAnc = path(p); break; }
      if (p === card) break;
    }
    // 양성(문제) 판정
    //  outside   : 모달 카드/뷰포트 오른쪽 밖으로 나간 요소(보이지 않는 부분 발생)
    //  clippedIn : 자기 overflow-x 가 hidden/clip 이라 안쪽 내용이 잘려 스크롤로도 못 보는 요소
    //  scrollIn  : 안쪽 가로 스크롤(auto/scroll) — 사용자가 밀어야 보이는 상태(참고용)
    //  입력칸 내부 텍스트 스크롤은 정상(커서로 이동)이라 제외
    const kind = (overRight > 0.5 || overVw > 0.5) ? 'outside'
      : (scrollOver > 0.5 && !formCtl && !ellipsis && /hidden|clip/.test(cs.overflowX)) ? 'clippedIn'
      : (scrollOver > 0.5 && !formCtl && !ellipsis && /auto|scroll/.test(cs.overflowX)) ? 'scrollIn'
      : null;
    if (kind) {
      rows.push({
        kind,
        path: path(el), tag: el.tagName.toLowerCase(),
        rect: { x: +r.left.toFixed(1), w: +r.width.toFixed(1), right: +r.right.toFixed(1), h: +r.height.toFixed(1) },
        overCardRight: overRight, overViewport: overVw,
        scrollOver, clientW: el.clientWidth, scrollW: el.scrollWidth,
        width: cs.width, maxWidth: cs.maxWidth, minWidth: cs.minWidth,
        flex: cs.flex, display: cs.display, overflowX: cs.overflowX,
        clipAncestor: clipAnc, clipsOwnChildren: /hidden|clip/.test(cs.overflowX),
        text: (el.textContent || '').trim().slice(0, 60),
      });
    }
  }
  const outside = rows.filter(r => r.kind === 'outside');
  const clippedIn = rows.filter(r => r.kind === 'clippedIn');
  const info = {
    viewport: { w: vw, h: document.documentElement.clientHeight },
    tabStrip: (() => {
      const t = q('#adminEditor .tab-scroll');
      if (!t) return null;
      const tr = t.getBoundingClientRect();
      const tabs = [...t.querySelectorAll('.admin-tab')].map(b => { const r = b.getBoundingClientRect();
        return { label: b.textContent.trim(), x: +r.left.toFixed(1), right: +r.right.toFixed(1), w: +r.width.toFixed(1),
                 overStripRight: +(r.right - tr.right).toFixed(1), h: +r.height.toFixed(1) }; });
      return { clientW: t.clientWidth, scrollW: t.scrollWidth, over: t.scrollWidth - t.clientWidth,
               strip: { x: +tr.left.toFixed(1), right: +tr.right.toFixed(1), w: +tr.width.toFixed(1) },
               tabs, cutTabs: tabs.filter(b => b.overStripRight > 0.5).length };
    })(),
    memberRows: card.querySelectorAll('tbody tr').length,
    card: { x: +c.left.toFixed(1), y: +c.top.toFixed(1), w: +c.width.toFixed(1), h: +c.height.toFixed(1),
            right: +c.right.toFixed(1), bottom: +c.bottom.toFixed(1) },
    cardStyle: { width: cs0.width, maxWidth: cs0.maxWidth, boxSizing: cs0.boxSizing, margin: cs0.margin, overflow: cs0.overflow },
    cardInViewportX: c.left >= -0.5 && c.right <= vw + 0.5,
    cardLeftGap: +c.left.toFixed(1), cardRightGap: +(vw - c.right).toFixed(1),
    modalScroll: { scrollW: modal.scrollWidth, clientW: modal.clientWidth, scrollH: modal.scrollHeight, clientH: modal.clientHeight },
    bodyScrollX: { scrollW: q('#adminBody').scrollWidth, clientW: q('#adminBody').clientWidth },
    docOverflow: document.documentElement.scrollWidth - vw,
    offenders: rows.sort((a, b) => b.overCardRight - a.overCardRight || b.scrollOver - a.scrollOver).slice(0, 40),
    offenderCount: rows.length,
    outsideCount: outside.length,
    outsideMax: +(outside.length ? Math.max(...outside.map(o => o.overCardRight)) : 0).toFixed(1),
    clippedInCount: clippedIn.length,
  };
  return info;
}
"""

STUB_MEMBERS_JS = r"""
(rows) => {
  if (!window.HB || !HB.rpc) return 'no-HB';
  const orig = HB.rpc.bind(HB);
  HB.rpc = async (fn, args) => fn === 'hse_list_members' ? { data: rows, error: null } : orig(fn, args);
  return 'ok';
}
"""

# 회원 목록 실데이터 대신 쓰는 합성 표본(실제 회원 정보 아님) —
# 이름·이메일 길이를 실제와 비슷하게(가장 긴 이메일 40자) 두어 표 폭을 잰다.
FAKE_MEMBERS = [
    {"user_id": "00000000-0000-4000-8000-000000000001", "display_name": "송민기", "email": "mksong@eastman.com", "role": "super_admin", "provider": "email", "created_at": "2026-12-09T10:00:00Z"},
    {"user_id": "00000000-0000-4000-8000-000000000002", "display_name": "김하늘", "email": "haneul.kim@eastman.com", "role": "admin", "provider": "email", "created_at": "2026-12-10T02:11:00Z"},
    {"user_id": "00000000-0000-4000-8000-000000000003", "display_name": "이서준", "email": "seojun.lee.hse.korea@eastman.com", "role": "member", "provider": "kakao", "created_at": "2026-12-10T05:40:00Z"},
    {"user_id": "00000000-0000-4000-8000-000000000004", "display_name": "박지훈", "email": "jihoon.park.safety.2026@naver.com", "role": "member", "provider": "google", "created_at": "2026-12-11T00:02:00Z"},
    {"user_id": "00000000-0000-4000-8000-000000000005", "display_name": "최민서", "email": "minseo.choi@hanwha.com", "role": "pending", "provider": "email", "created_at": "2026-12-11T08:30:00Z"},
    {"user_id": "00000000-0000-4000-8000-000000000006", "display_name": "정수아", "email": "sua.jung.contractor.team@eastman.com", "role": "member", "provider": "email", "created_at": "2026-12-12T01:15:00Z"},
    {"user_id": "00000000-0000-4000-8000-000000000007", "display_name": "강도윤", "email": "doyun.kang@example.co.kr", "role": "suspended", "provider": "kakao", "created_at": "2026-12-12T09:00:00Z"},
    {"user_id": "00000000-0000-4000-8000-000000000008", "display_name": "윤지호", "email": "jiho.yoon.partner.consulting@eastman.com", "role": "member", "provider": "google", "created_at": "2026-12-12T23:59:00Z"},
]

SAVE_JS = r"""
() => {
  const save = document.querySelector('#adminSaveBtn');
  const r = save.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const inVp = r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5;
  let hit = null;
  if (cx >= 0 && cy >= 0 && cx <= innerWidth && cy <= innerHeight) {
    const t = document.elementFromPoint(cx, cy);
    hit = !!(t && (t === save || save.contains(t)));
  }
  const card = document.querySelector('#adminModal').firstElementChild;
  const c = card.getBoundingClientRect();
  return { save: { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1),
                   right: +r.right.toFixed(1), overCardRight: +(r.right - c.right).toFixed(1) },
           inViewport: inVp, hitTest: hit };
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


def open_modal(pg, tab, stub=True):
    pg.evaluate("() => { try { HBShell.setRole('super_admin','송민기'); } catch(e){} }")
    pg.wait_for_timeout(200)
    if stub:
        pg.evaluate(STUB_MEMBERS_JS, FAKE_MEMBERS)
    pg.evaluate(ADMIN_OPEN_JS, tab)
    pg.wait_for_timeout(1200)


def do_probe(root, out, engine="chromium"):
    os.makedirs(out, exist_ok=True)
    proc, base = serve(root)
    res = {"tree": os.path.abspath(root), "engine": engine, "viewports": {}}
    try:
        with sync_playwright() as pw:
            b = getattr(pw, engine).launch(headless=True)
            for name, W, H in VIEWPORTS:
                ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2,
                                    is_mobile=W < 800, has_touch=W < 800)
                pg = ctx.new_page()
                pg.goto(f"{base}/index.html", wait_until="load", timeout=60000)
                pg.wait_for_timeout(1200)
                res["viewports"][name] = {}
                for tab in ("layout", "members"):
                    open_modal(pg, tab)
                    res["viewports"][name][tab] = pg.evaluate(PROBE_JS)
                    res["viewports"][name][tab]["save"] = pg.evaluate(SAVE_JS)
                pg.evaluate("() => HA.close()")
                ctx.close()
            b.close()
    finally:
        proc.terminate()
    json.dump(res, open(os.path.join(out, f"probe-{engine}.json"), "w"), ensure_ascii=False, indent=1)
    return res


def block_fonts(ctx):
    """iOS 가 폰트 CDN 을 못 받아 시스템 한글 폴트로 그리는 상황을 흉내낸다(글자가 더 넓어짐)."""
    def handler(route):
        u = route.request.url
        if "fonts.googleapis.com" in u or "fonts.gstatic.com" in u:
            route.abort()
        else:
            route.continue_()
    ctx.route("**/*", handler)


def do_verify(root, out, label, engine="chromium", no_fonts=False):
    os.makedirs(out, exist_ok=True)
    proc, base = serve(root)
    res = {"tree": label, "root": os.path.abspath(root), "engine": engine, "fonts": "blocked" if no_fonts else "default", "viewports": {}}
    try:
        with sync_playwright() as pw:
            b = getattr(pw, engine).launch(headless=True)
            for name, W, H in VIEWPORTS:
                ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2,
                                    is_mobile=W < 800, has_touch=W < 800)
                if no_fonts:
                    block_fonts(ctx)
                pg = ctx.new_page()
                errs = []
                pg.on("pageerror", lambda e: errs.append(str(e)))
                pg.goto(f"{base}/index.html", wait_until="load", timeout=60000)
                pg.wait_for_timeout(1200)
                res["viewports"][name] = {"jsErrors": errs}
                for tab in ("layout", "members"):
                    open_modal(pg, tab)
                    p = pg.evaluate(PROBE_JS)
                    # 저장 버튼은 본문을 끝까지 스크롤한 뒤에도 확인
                    body = pg.query_selector("#adminBody")
                    pg.evaluate("() => { const b = document.querySelector('#adminBody'); b.scrollTop = b.scrollHeight; }")
                    pg.wait_for_timeout(200)
                    s = pg.evaluate(SAVE_JS)
                    res["viewports"][name][tab] = {
                        "overflowRight": p["outsideMax"],
                        "outsideCount": p["outsideCount"],
                        "clippedInCount": p["clippedInCount"],
                        "scrollableInCount": p["offenderCount"] - p["outsideCount"] - p["clippedInCount"],
                        "offenders": p["offenders"][:12],
                        "tabStripOver": (p["tabStrip"] or {}).get("over"),
                        "tabCutCount": (p["tabStrip"] or {}).get("cutTabs"),
                        "memberRows": p["memberRows"],
                        "card": p["card"], "cardInViewportX": p["cardInViewportX"],
                        "cardLeftGap": p["cardLeftGap"], "cardRightGap": p["cardRightGap"],
                        "bodyScrollX": p["bodyScrollX"], "docOverflow": p["docOverflow"],
                        "save": s,
                    }
                pg.evaluate("() => HA.close()")
                ctx.close()
            b.close()
    finally:
        proc.terminate()
    worst = 0
    for vp, d in res["viewports"].items():
        for tab in ("layout", "members"):
            worst = max(worst, d[tab]["overflowRight"], d[tab]["clippedInCount"] and 1 or 0)
    res["summary"] = {"worstOverflowRight": worst}
    json.dump(res, open(os.path.join(out, f"verify-{label}-{engine}{'-nofonts' if no_fonts else ''}.json"), "w"), ensure_ascii=False, indent=1)
    print(json.dumps(res["summary"], ensure_ascii=False))
    return res


def do_shots(root, out, engine="chromium"):
    os.makedirs(out, exist_ok=True)
    proc, base = serve(root)
    try:
        with sync_playwright() as pw:
            b = getattr(pw, engine).launch(headless=True)
            for name, W, H in VIEWPORTS:
                ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2,
                                    is_mobile=W < 800, has_touch=W < 800)
                pg = ctx.new_page()
                pg.goto(f"{base}/index.html", wait_until="load", timeout=60000)
                pg.wait_for_timeout(1200)
                for tab in ("layout", "members"):
                    open_modal(pg, tab)
                    pg.screenshot(path=f"{out}/modal_{tab}_{name}.png")
                    # 오른쪽 끝 60px 클로즈업(잘린 자리 확인용)
                    pg.screenshot(path=f"{out}/right_{tab}_{name}.png",
                                  clip={"x": max(0, W - 70), "y": 0, "width": min(70, W), "height": H})
                ctx.close()
            b.close()
    finally:
        proc.terminate()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["probe", "verify", "shots"])
    ap.add_argument("--tree", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--label", default="new")
    ap.add_argument("--engine", default="chromium", choices=list(BROWSERS))
    ap.add_argument("--block-fonts", action="store_true")
    a = ap.parse_args()
    if a.cmd == "probe":
        r = do_probe(a.tree, a.out, a.engine)
        for vp, tabs in r["viewports"].items():
            for tab, d in tabs.items():
                print(f"[{vp}/{tab}] card {d['card']['w']}px right={d['card']['right']} vw={d['viewport']['w']} "
                      f"outside={d['outsideCount']}(max {d['outsideMax']}) clippedIn={d['clippedInCount']} "
                      f"modalScrollW={d['modalScroll']['scrollW']} bodyScrollW={d['bodyScrollX']['scrollW']}/{d['bodyScrollX']['clientW']} "
                      f"rows={d['memberRows']} tabOver={(d['tabStrip'] or {}).get('over')}")
                for o in d["offenders"][:6]:
                    print(f"    {o['kind']} +{o['overCardRight']}px (vw+{o['overViewport']}) {o['path'][-90:]} w={o['rect']['w']} minW={o['minWidth']} clip={o['clipAncestor']}")
    elif a.cmd == "verify":
        do_verify(a.tree, a.out, a.label, a.engine, a.block_fonts)
    else:
        do_shots(a.tree, a.out, a.engine)
