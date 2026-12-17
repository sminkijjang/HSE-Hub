#!/usr/bin/env python3
"""관리자 모드 모달 — 아이폰 드래그·스크롤 잠김 수정 실측 (Draft PR 검증).

· 모바일(390×844, has_touch)에서 CDP 터치 이벤트로 실제 손가락 드래그 스크롤을 보낸다.
  - `레이아웃` 탭: 맨 위 → 맨 아래 → 다시 맨 위 왕복 (scrollTop 변화)
  - `회원·등급 관리` 탭: 맨 위 → 아래로 드래그 스크롤
  - `.adm-head`·`.adm-tabs`·`.adm-foot`·바깥 배경 드래그: 본문·배경 스크롤 변화 0
  - 모달 열림 동안 body 가 position: fixed 로 고정되고 배경 scrollY 는 0
  - 닫은 뒤 원래 window.scrollY 로 즉시 복원, body 인라인 스타일 초기화
· 데스크톱(1440×900): 휠 스크롤 왕복, .adm-body 높이·푸터 화면 안 확인.
· Supabase 응답은 모두 로컬 mock(가짜 회원) — 실제 DB 읽기/쓰기 없음.

사용: python3 tests/admin_scroll_fix_check.py [--out deliverables/pr-admin-scroll-fix] [--tag after]
"""
import argparse
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('ADMIN_SCROLL_PORT', '8934'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')

ap = argparse.ArgumentParser()
ap.add_argument('--out', default=os.path.join(ROOT, 'deliverables', 'pr-admin-scroll-fix'))
ap.add_argument('--tag', default='after')
ap.add_argument('--port', type=int, default=PORT)
args = ap.parse_args()
OUT = args.out if os.path.isabs(args.out) else os.path.join(os.getcwd(), args.out)
os.makedirs(OUT, exist_ok=True)

MOCK_MEMBERS = [
    {'user_id': 'u-1', 'display_name': '최고관리자 계정', 'email': 'owner@example.test', 'role': 'super_admin', 'provider': 'email', 'created_at': '2026-12-09T01:00:00Z'},
    {'user_id': 'u-2', 'display_name': '운영관리자 계정', 'email': 'ops@example.test', 'role': 'admin', 'provider': 'email', 'created_at': '2026-12-10T02:10:00Z'},
    {'user_id': 'u-3', 'display_name': '테스트회원 하나', 'email': 'member1@example.test', 'role': 'member', 'provider': 'kakao', 'created_at': '2026-12-11T05:30:00Z'},
    {'user_id': 'u-4', 'display_name': '테스트회원 둘', 'email': 'member2@example.test', 'role': 'member', 'provider': 'email', 'created_at': '2026-12-12T07:45:00Z'},
    {'user_id': 'u-5', 'display_name': '테스트회원 셋', 'email': 'member3@example.test', 'role': 'member', 'provider': 'kakao', 'created_at': '2026-12-13T09:15:00Z'},
    {'user_id': 'u-6', 'display_name': '승인대기 회원', 'email': 'pending1@example.test', 'role': 'pending', 'provider': 'email', 'created_at': '2026-12-15T23:40:00Z'},
    {'user_id': 'u-7', 'display_name': '승인대기 둘', 'email': 'pending2@example.test', 'role': 'pending', 'provider': 'kakao', 'created_at': '2026-12-16T01:05:00Z'},
    {'user_id': 'u-8', 'display_name': '이용정지 회원', 'email': 'suspended@example.test', 'role': 'suspended', 'provider': 'email', 'created_at': '2026-12-14T11:20:00Z'},
    {'user_id': 'u-9', 'display_name': '테스트회원 넷', 'email': 'member4@example.test', 'role': 'member', 'provider': 'email', 'created_at': '2026-12-12T08:00:00Z'},
    {'user_id': 'u-10', 'display_name': '테스트회원 다섯', 'email': 'member5@example.test', 'role': 'member', 'provider': 'kakao', 'created_at': '2026-12-12T09:00:00Z'},
]

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', args.port), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{args.port}'


def route_supabase(route):
    url = route.request.url
    if '/rest/v1/rpc/' in url:
        fn = url.rsplit('/rpc/', 1)[1].split('?')[0]
        if fn == 'hse_admin_access':
            body = json.dumps({'level': 'super', 'role': 'super_admin', 'approval_mode': 'auto'})
        elif fn == 'hse_list_members':
            body = json.dumps(MOCK_MEMBERS)
        else:
            body = 'null'
        return route.fulfill(status=200, content_type='application/json', body=body,
                             headers={'access-control-allow-origin': '*'})
    if '/rest/v1/' in url:
        return route.fulfill(status=200, content_type='application/json', body='[]',
                             headers={'access-control-allow-origin': '*'})
    return route.fulfill(status=200, content_type='application/json', body='{}',
                         headers={'access-control-allow-origin': '*'})


def route_live(route):
    return route.fulfill(status=200, content_type='application/json', body='[]',
                         headers={'access-control-allow-origin': '*'})


STUB_JS = r"""
() => {
  if (window.HSEAuth && HSEAuth.testSession) HSEAuth.testSession({ user: { id: 'u-1', email: 'owner@example.test' }, access_token: 'fake-jwt' }, 'super_admin');
  window.HB.rpc = async (fn) => {
    if (fn === 'hse_admin_access') return { data: { level: 'super', role: 'super_admin', approval_mode: 'auto' } };
    if (fn === 'hse_list_members') return { data: window.__MOCK_MEMBERS || [] };
    return { data: null };
  };
}
"""

STATE_JS = r"""
() => {
  const m = document.getElementById('adminModal');
  const b = document.getElementById('adminBody');
  const card = m && m.querySelector('.adm-card');
  const foot = m && m.querySelector('.adm-foot');
  const br = b ? b.getBoundingClientRect() : null;
  const cr = card ? card.getBoundingClientRect() : null;
  const fr = foot ? foot.getBoundingClientRect() : null;
  return {
    open: !!m && !m.classList.contains('hidden'),
    bodyPos: document.body.style.position,
    bodyTop: document.body.style.top,
    bodyOverflow: document.body.style.overflow,
    bodyLeft: document.body.style.left,
    bodyWidth: document.body.style.width,
    scrollY: Math.round(window.scrollY),
    scrollTop: b ? Math.round(b.scrollTop) : null,
    scrollHeight: b ? b.scrollHeight : null,
    clientHeight: b ? b.clientHeight : null,
    bodyRect: br ? { t: Math.round(br.top), b: Math.round(br.bottom), h: Math.round(br.height) } : null,
    cardRect: cr ? { t: Math.round(cr.top), b: Math.round(cr.bottom), h: Math.round(cr.height) } : null,
    footInView: fr ? (fr.top >= 0 && fr.bottom <= window.innerHeight + 1) : null,
    touchActionBody: b ? getComputedStyle(b).touchAction : null,
    positionBody: b ? getComputedStyle(b).position : null,
  };
}
"""


def touch_drag(cdp, x, y0, y1, steps=14, step_ms=16):
    """손가락으로 (x,y0) → (x,y1) 드래그. 위로 그으면 y1 < y0 (내용 아래로 스크롤)."""
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y0}]})
    for i in range(1, steps + 1):
        y = y0 + (y1 - y0) * i / steps
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x, 'y': y}]})
        time.sleep(step_ms / 1000.0)
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    time.sleep(0.12)


def body_point(page, fx=0.5, fy=0.5):
    r = page.evaluate("() => { const b = document.getElementById('adminBody'); const r = b.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; }")
    return r['l'] + r['w'] * fx, r['t'] + r['h'] * fy


def drag_to_edge(page, cdp, direction, max_drags=12):
    """드래그 반복으로 본문 끝(아래) 또는 맨 위까지 스크롤. 각 드래그 후 scrollTop 기록."""
    trail = []
    x, cy = body_point(page)
    for _ in range(max_drags):
        st0 = page.evaluate("() => Math.round(document.getElementById('adminBody').scrollTop)")
        if direction == 'down':
            touch_drag(cdp, x, cy + 150, cy - 150)
        else:
            touch_drag(cdp, x, cy - 150, cy + 150)
        st1 = page.evaluate("() => Math.round(document.getElementById('adminBody').scrollTop)")
        at_edge = page.evaluate("""() => { const b = document.getElementById('adminBody');
          return (b.scrollTop + b.clientHeight >= b.scrollHeight - 2) || b.scrollTop <= 0; }""")
        trail.append({'from': st0, 'to': st1})
        if st1 == st0 and at_edge:
            break
        if direction == 'down' and page.evaluate("() => { const b = document.getElementById('adminBody'); return b.scrollTop + b.clientHeight >= b.scrollHeight - 2; }"):
            break
        if direction == 'up' and st1 <= 0:
            break
    return trail


res = {'tag': args.tag, 'mobile': {}, 'desktop': {}}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])

    # ================= 모바일 390×844 (실제 터치 이벤트) =================
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True)
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    page.route('**/brvimcswnwizbmipukpe.supabase.co/**', route_supabase)
    page.route('**/api/live-news*', route_live)
    page.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    page.wait_for_timeout(900)
    page.evaluate(STUB_JS)
    page.evaluate('(m) => { window.__MOCK_MEMBERS = m; }', MOCK_MEMBERS)
    cdp = ctx.new_cdp_session(page)

    # 배경 페이지를 아래로 스크롤해 둔 상태에서 모달 열기
    page.evaluate("() => { document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo(0, 520); }")
    page.wait_for_timeout(200)
    pre_scroll = page.evaluate("() => Math.round(window.scrollY)")
    page.evaluate("() => HA.open()")
    page.wait_for_timeout(300)
    page.evaluate("() => { document.getElementById('adminCode').value = 'test-code-not-real'; return HA.checkSession(); }")
    page.wait_for_timeout(800)
    page.evaluate("() => HA.setTab('layout')")
    page.wait_for_timeout(400)
    res['mobile']['preScrollY'] = pre_scroll
    res['mobile']['lockedState'] = page.evaluate(STATE_JS)
    page.screenshot(path=os.path.join(OUT, f'{args.tag}-m-01-layout-top.png'))

    # 0) 탭 버튼은 touch-action: none 이어도 손가락 탭으로 눌러야 한다 (탭 전환 → 되돌리기)
    tap_geo = page.evaluate("""() => {
      const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; };
      return { menu: r('.adm-tab[data-atab=\"menu\"]'), layout: r('.adm-tab[data-atab=\"layout\"]'),
               touchActionTabs: getComputedStyle(document.querySelector('.adm-tabs')).touchAction };
    }""")
    page.touchscreen.tap(tap_geo['menu']['x'], tap_geo['menu']['y'])
    page.wait_for_timeout(250)
    menu_on = page.evaluate("() => document.querySelector('.adm-tab[data-atab=\"menu\"]').getAttribute('aria-selected') === 'true'")
    page.touchscreen.tap(tap_geo['layout']['x'], tap_geo['layout']['y'])
    page.wait_for_timeout(250)
    layout_on = page.evaluate("() => document.querySelector('.adm-tab[data-atab=\"layout\"]').getAttribute('aria-selected') === 'true'")
    res['mobile']['tabTap'] = {'menuOn': menu_on, 'layoutBackOn': layout_on, 'touchActionTabs': tap_geo['touchActionTabs']}
    page.wait_for_timeout(200)

    # 1) 레이아웃 탭: 맨 위 → 맨 아래 터치 드래그
    before = page.evaluate(STATE_JS)
    trail_down = drag_to_edge(page, cdp, 'down')
    after_down = page.evaluate(STATE_JS)
    page.screenshot(path=os.path.join(OUT, f'{args.tag}-m-02-layout-bottom.png'))

    # 2) 다시 맨 위로 터치 드래그 (왕복)
    trail_up = drag_to_edge(page, cdp, 'up')
    after_up = page.evaluate(STATE_JS)
    page.screenshot(path=os.path.join(OUT, f'{args.tag}-m-03-layout-top-again.png'))

    res['mobile']['layout'] = {
        'before': before, 'afterDown': after_down, 'afterUp': after_up,
        'trailDown': trail_down, 'trailUp': trail_up,
    }

    # 3) 머리·탭·저장 바·바깥 배경 드래그 — 본문 스크롤/배경 스크롤이 움직이지 않아야 한다
    page.evaluate("() => { const b = document.getElementById('adminBody'); b.scrollTop = 120; }")
    page.wait_for_timeout(150)
    st_base = page.evaluate("() => Math.round(document.getElementById('adminBody').scrollTop)")
    # head (상단 12~60px), tabs (그 아래), foot (푸터 중앙), backdrop(왼쪽 3px 띠)
    geom = page.evaluate("""() => {
      const q = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; };
      return { head: q('.adm-head'), tabs: q('.adm-tabs'), foot: q('.adm-foot') };
    }""")
    drags = {}
    # 각 영역 안에서 시작·종료하는 드래그만 보낸다(영역을 벗어나 본문 위에서 시작하지 않게).
    hx = geom['head']['l'] + geom['head']['w'] / 2
    hy1, hy0 = geom['head']['t'] + geom['head']['h'] - 10, geom['head']['t'] + 10
    tx = geom['tabs']['l'] + 70
    ty1, ty0 = geom['tabs']['t'] + geom['tabs']['h'] - 8, geom['tabs']['t'] + 8
    fx = geom['foot']['l'] + geom['foot']['w'] / 2
    fy1, fy0 = geom['foot']['t'] + geom['foot']['h'] - 10, geom['foot']['t'] + 10
    for name, x, y_lo, y_hi in [
        ('head', hx, hy1, hy0),
        ('tabs', tx, ty1, ty0),
        ('foot', fx, fy1, fy0),
        ('backdrop', 3, 520, 380),
    ]:
        s0 = page.evaluate(STATE_JS)
        touch_drag(cdp, x, y_lo, y_hi)
        touch_drag(cdp, x, y_hi, y_lo)
        page.wait_for_timeout(120)
        s1 = page.evaluate(STATE_JS)
        drags[name] = {'beforeTop': s0['scrollTop'], 'afterTop': s1['scrollTop'], 'scrollY': s1['scrollY'], 'bodyTop': s1['bodyTop']}
    res['mobile']['nonScrollAreaDrags'] = drags
    res['mobile']['scrollTopBaseForDrags'] = st_base

    # 4) 회원·등급 관리 탭 터치 스크롤
    page.evaluate("() => HA.setTab('members')")
    page.wait_for_function("() => document.querySelectorAll('#adminBody .adm-members tbody tr').length > 1", timeout=8000)
    page.wait_for_timeout(300)
    mem_before = page.evaluate(STATE_JS)
    page.screenshot(path=os.path.join(OUT, f'{args.tag}-m-04-members-top.png'))
    mem_trail = drag_to_edge(page, cdp, 'down', max_drags=10)
    mem_after_down = page.evaluate(STATE_JS)
    page.screenshot(path=os.path.join(OUT, f'{args.tag}-m-05-members-scrolled.png'))
    mem_up_trail = drag_to_edge(page, cdp, 'up', max_drags=10)
    mem_after_up = page.evaluate(STATE_JS)
    res['mobile']['members'] = {
        'before': mem_before, 'afterDown': mem_after_down, 'afterUp': mem_after_up,
        'trailDown': mem_trail, 'trailUp': mem_up_trail,
    }

    # 5) 닫기 → 배경 스크롤 위치 복원
    page.evaluate("() => HA.close()")
    page.wait_for_timeout(250)
    closed_state = page.evaluate(STATE_JS)
    res['mobile']['closed'] = closed_state
    page.screenshot(path=os.path.join(OUT, f'{args.tag}-m-06-closed-restored.png'))
    res['mobile']['errors'] = errs[:5]
    page.close()
    ctx.close()

    # ================= 데스크톱 1440×900 (휠 스크롤) =================
    ctx2 = b.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=1)
    pg = ctx2.new_page()
    errs2 = []
    pg.on('pageerror', lambda e: errs2.append('pageerror: ' + str(e)))
    pg.route('**/brvimcswnwizbmipukpe.supabase.co/**', route_supabase)
    pg.route('**/api/live-news*', route_live)
    pg.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(800)
    pg.evaluate(STUB_JS)
    pg.evaluate('(m) => { window.__MOCK_MEMBERS = m; }', MOCK_MEMBERS)
    pg.evaluate("() => { document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo(0, 300); }")
    pg.wait_for_timeout(150)
    pre_d = pg.evaluate("() => Math.round(window.scrollY)")
    pg.evaluate("() => HA.open()")
    pg.wait_for_timeout(250)
    pg.evaluate("() => { document.getElementById('adminCode').value = 'test-code-not-real'; return HA.checkSession(); }")
    pg.wait_for_timeout(750)
    pg.evaluate("() => HA.setTab('layout')")
    pg.wait_for_timeout(350)
    top = pg.evaluate(STATE_JS)
    pg.screenshot(path=os.path.join(OUT, f'{args.tag}-pc-01-layout-top.png'))
    bx, by = body_point(pg)
    pg.mouse.move(bx, by)
    for _ in range(12):
        pg.mouse.wheel(0, 500)
        pg.wait_for_timeout(60)
    pg.wait_for_timeout(250)
    bottom = pg.evaluate(STATE_JS)
    pg.screenshot(path=os.path.join(OUT, f'{args.tag}-pc-02-layout-bottom.png'))
    for _ in range(16):
        pg.mouse.wheel(0, -500)
        pg.wait_for_timeout(60)
    pg.wait_for_timeout(250)
    back_top = pg.evaluate(STATE_JS)
    pg.evaluate("() => HA.close()")
    pg.wait_for_timeout(250)
    closed_d = pg.evaluate(STATE_JS)
    res['desktop'] = {'preScrollY': pre_d, 'top': top, 'bottom': bottom, 'backTop': back_top, 'closed': closed_d, 'errors': errs2[:5]}
    pg.close()
    ctx2.close()
    b.close()

with open(os.path.join(OUT, 'admin-scroll-fix.json'), 'w', encoding='utf-8') as f:
    json.dump(res, f, ensure_ascii=False, indent=1)

checks = []
def chk(name, cond):
    checks.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name)

m = res['mobile']
L = m['layout']
chk('mobile: page pre-scrolled (scrollY>0)', m['preScrollY'] >= 300)
chk('mobile: body locked position fixed + top -scrollY', m['lockedState']['bodyPos'] == 'fixed' and m['lockedState']['bodyTop'] == f"-{m['preScrollY']}px" and m['lockedState']['bodyOverflow'] == 'hidden' and m['lockedState']['bodyLeft'] in ('0', '0px') and m['lockedState']['bodyWidth'] == '100%')
chk('mobile: window.scrollY 0 while open', m['lockedState']['scrollY'] == 0)
chk('mobile: adm-body touch-action pan-y', m['lockedState']['touchActionBody'] == 'pan-y')
chk('mobile: tab buttons respond to touch tap (touch-action none)', m['tabTap']['menuOn'] and m['tabTap']['layoutBackOn'] and m['tabTap']['touchActionTabs'] == 'none')
chk('mobile: body has scrollable overflow', L['before']['scrollHeight'] > L['before']['clientHeight'] + 20)
chk('mobile: layout touch drag scrolls down', L['afterDown']['scrollTop'] > L['before']['scrollTop'] + 20)
chk('mobile: layout drag reaches bottom', L['afterDown']['scrollTop'] + L['afterDown']['clientHeight'] >= L['afterDown']['scrollHeight'] - 3)
chk('mobile: layout touch drag returns to top', L['afterUp']['scrollTop'] <= 1)
chk('mobile: background locked during drags (scrollY 0, top -Y)', L['afterDown']['scrollY'] == 0 and L['afterDown']['bodyTop'] == f"-{m['preScrollY']}px" and L['afterUp']['bodyTop'] == f"-{m['preScrollY']}px")
ns = m['nonScrollAreaDrags']
base_top = m['scrollTopBaseForDrags']
chk('mobile: head/tabs/foot/backdrop drag leaves body scrollTop unchanged', all(v['afterTop'] == v['beforeTop'] == base_top for v in ns.values()) and all(v['scrollY'] == 0 for v in ns.values()))
M = m['members']
chk('mobile: members tab scrollable', M['before']['scrollHeight'] > M['before']['clientHeight'] + 20)
chk('mobile: members touch drag scrolls down', M['afterDown']['scrollTop'] > M['before']['scrollTop'] + 10)
chk('mobile: members touch drag returns to top', M['afterUp']['scrollTop'] <= 1)
C = m['closed']
chk('mobile: close restores window.scrollY', abs(C['scrollY'] - m['preScrollY']) <= 2)
chk('mobile: close clears body inline lock styles', C['bodyPos'] == '' and C['bodyTop'] == '' and C['bodyOverflow'] == '' and C['bodyLeft'] == '' and C['bodyWidth'] == '')
chk('mobile: modal hidden after close', not C['open'])
chk('mobile: no page errors', not m['errors'])

D = res['desktop']
chk('desktop: body locked while open', D['top']['bodyPos'] == 'fixed' and D['top']['bodyOverflow'] == 'hidden' and D['top']['scrollY'] == 0)
chk('desktop: wheel scroll down works', D['bottom']['scrollTop'] > D['top']['scrollTop'] + 50)
chk('desktop: wheel reaches bottom', D['bottom']['scrollTop'] + D['bottom']['clientHeight'] >= D['bottom']['scrollHeight'] - 3)
chk('desktop: wheel scroll returns to top', D['backTop']['scrollTop'] <= 1)
chk('desktop: adm-body uses available height (>= 55% of 900 viewport)', D['top']['clientHeight'] >= 0.55 * 900)
chk('desktop: footer stays in view', D['top']['footInView'] is True)
chk('desktop: close restores scrollY', abs(D['closed']['scrollY'] - D['preScrollY']) <= 2)
chk('desktop: no page errors', not D['errors'])

failed = [n for n, ok in checks if not ok]
print(f'checks: {len(checks)} | failed: {len(failed)}')
sys.exit(1 if failed else 0)
