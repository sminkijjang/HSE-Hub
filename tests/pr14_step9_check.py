#!/usr/bin/env python3
"""PR #14 Step 9 실측 — 플로팅 ← 뒤로 + 작업공간 정회원 제한.

  python3 tests/pr14_step9_check.py [--shots]

320×640 · 390×844(아이폰) · 1440×900(PC·테슬라)에서
  · 가로 넘침 0px, JS 오류 0
  · 홈에서는 플로팅 ← 뒤로 숨김 / 홈이 아닌 화면(법령·작업공간·하위 페이지)에서 표시
  · 스크롤해도 계속 보이고, HSE AI 버튼과 겹치지 않으며(교집합 0), 누르면 이전 화면으로
  · AI 패널이 열리면 패널 위로 올라가고 패널과 겹치지 않음
  · 상세 모달이 열리면 카드 내용을 가리지 않음(겹치면 숨김)
  · 작업공간: 비로그인 → 안내 카드 + 「로그인 / 회원 등급 확인」 버튼, 준회원(승인대기) → 안내 카드,
    정회원 → 대시보드. #workspace 로 바로 들어와도 같다.
--shots 이면 대표 스크린샷을 deliverables/pr14-step9/ 에 남긴다.
"""
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('PR14_PORT', '8839'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
SHOTS = '--shots' in sys.argv
OUT = os.path.join(ROOT, 'deliverables', 'pr14-step9')
if SHOTS:
    os.makedirs(OUT, exist_ok=True)

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.5)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}'
problems = []


def bad(msg):
    problems.append(msg)
    print('  ✗ ' + msg)


def ok(msg):
    print('  ✓ ' + msg)


def overflow(pg, label):
    v = pg.evaluate("""() => {
      const d = document.documentElement;
      let worst = 0, who = '';
      document.querySelectorAll('body *').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return;
        const over = Math.max(r.right - d.clientWidth, -r.left);
        if (over > worst) { worst = over; who = el.tagName + '.' + (el.className || '').toString().slice(0, 40); }
      });
      return { scrollW: d.scrollWidth, clientW: d.clientWidth, worst: Math.round(worst), who };
    }""")
    if v['scrollW'] > v['clientW'] + 1:
        bad(f'{label}: 가로 넘침 {v["scrollW"]}px > {v["clientW"]}px (worst {v["worst"]}px @ {v["who"]})')
    else:
        ok(f'{label}: 가로 넘침 0px (scrollW {v["scrollW"]} = clientW {v["clientW"]})')


RECTS = """() => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height),
             right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
  const overlap = (a, b) => {
    if (!a || !b) return 0;
    const w = Math.min(a.right, b.right) - Math.max(a.x, b.x);
    const h = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
    return (w > 0 && h > 0) ? w * h : 0;
  };
  const pill = document.getElementById('hbBackBar');
  const btn = document.getElementById('hbBackBtn');
  const fab = document.getElementById('hseAgentFab');
  const panel = document.getElementById('hseAgentPanel');
  const vis = (el) => !!el && !el.hidden && getComputedStyle(el).display !== 'none'
    && el.getBoundingClientRect().width > 0;
  const p = vis(pill) ? box(btn || pill) : null;
  const panelOpen = !!panel && !panel.classList.contains('hidden');
  const card = document.querySelector('.hb-modal:not(.hidden) > div');
  return {
    pillShown: vis(pill), pill: p, fab: box(fab),
    overlapFab: overlap(p, box(fab)),
    panelOpen, panel: panelOpen ? box(panel) : null,
    overlapPanel: panelOpen ? overlap(p, box(panel)) : 0,
    modalOpen: !!card, card: card ? box(card) : null,
    overlapCard: card ? overlap(p, box(card)) : 0,
    viewport: { w: innerWidth, h: innerHeight }, scrollY: Math.round(scrollY),
    gate: (() => { const g = document.getElementById('workspaceGate');
      return !!g && !g.hidden && getComputedStyle(g).display !== 'none'; })(),
    dash: (() => { const w = document.getElementById('workspaceView');
      return !!w && !w.hidden && getComputedStyle(w).display !== 'none'; })(),
    gateTitle: (document.getElementById('wsGateTitle') || {}).textContent || '',
    gateMsg: (document.getElementById('wsGateMsg') || {}).textContent || '',
    gateBadge: (document.getElementById('wsGateBadge') || {}).textContent || '',
    view: document.body.getAttribute('data-portal-view')
  };
}"""


def state(pg):
    return pg.evaluate(RECTS)


def stub_role(pg, role, session=True):
    pg.evaluate(
        """({ role, session }) => {
          window.HB.session = () => (session ? { user: { id: 'test-user', email: 'test@example.com' } } : null);
          window.HB.roleReady = () => true;
          window.HB.role = () => role;
        }""",
        {'role': role, 'session': session},
    )


def run(pg, w, h, tag):
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append('console:' + m.text) if (m.type == 'error' and '404' not in m.text) else None)
    pg.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(2200)
    label = f'{tag} {w}px'
    print(f'\n== {label} ==')
    js_errs = [e for e in errs if '404' not in e and 'live-news' not in e]
    if js_errs:
        bad(f'{label}: JS 오류 {js_errs[:3]}')
    else:
        ok(f'{label}: JS 오류 0')

    # 1) 홈 — 플로팅 뒤로 숨김
    s = state(pg)
    if s['pillShown']:
        bad(f'{label}: 홈인데 ← 뒤로 가 보임 {s["pill"]}')
    else:
        ok(f'{label}: 홈에서 ← 뒤로 숨김')
    overflow(pg, label)

    # 2) 법령 화면 — 표시·스크롤 추종·HSE AI 비겹침
    if w < 1024:
        pg.click('#mxIconBar a[data-mxi="laws"]')
    else:
        pg.click('.mx-nav a[data-hb-tab="laws"]')
    pg.wait_for_timeout(800)
    s = state(pg)
    if not s['pillShown']:
        bad(f'{label}: 법령 화면에서 ← 뒤로 가 안 보임')
    else:
        ok(f'{label}: 법령 화면에서 ← 뒤로 표시 {s["pill"]["w"]}×{s["pill"]["h"]}px @ ({s["pill"]["x"]},{s["pill"]["y"]})')
    if s['pill'] and s['pill']['h'] < 44:
        bad(f'{label}: ← 뒤로 높이가 44px 미만 {s["pill"]}')
    if s['fab'] and s['pill']:
        if s['overlapFab']:
            bad(f'{label}: ← 뒤로 가 HSE AI 버튼과 겹침 {s["overlapFab"]}px² — pill {s["pill"]} / fab {s["fab"]}')
        else:
            gap = min(abs(s['pill']['x'] - s['fab']['right']), abs(s['fab']['x'] - s['pill']['right']))
            ok(f'{label}: HSE AI 버튼과 겹침 0px² (가로 간격 {gap}px)')
    pg.evaluate("() => window.scrollTo(0, 1400)")
    pg.wait_for_timeout(500)
    s2 = state(pg)
    if not s2['pillShown'] or s2['scrollY'] < 300:
        bad(f'{label}: 스크롤 후 ← 뒤로 상태 {s2["pillShown"]} (scrollY {s2["scrollY"]})')
    else:
        ok(f'{label}: 스크롤 {s2["scrollY"]}px 에서도 ← 뒤로 표시 (화면 내 y {s2["pill"]["y"]})')
    if s2['pill'] and (s2['pill']['bottom'] > s2['viewport']['h'] or s2['pill']['y'] < 0):
        bad(f'{label}: 스크롤 후 ← 뒤로 가 화면 밖으로 나감 {s2["pill"]}')
    overflow(pg, label + ' (스크롤)')
    if SHOTS and w == 390:
        pg.screenshot(path=os.path.join(OUT, 'floatback-laws-390.png'))
    pg.click('#hbBackBtn')
    pg.wait_for_timeout(800)
    s = state(pg)
    if s['pillShown']:
        bad(f'{label}: ← 뒤로 클릭 후에도 표시됨 (홈으로 안 돌아옴)')
    else:
        ok(f'{label}: ← 뒤로 클릭 → 홈')

    # 3) 작업공간 — 비로그인 → 안내 카드
    pg.click('[data-mx-view="workspace"]')
    pg.wait_for_timeout(700)
    s = state(pg)
    if s['view'] != 'workspace':
        bad(f'{label}: 작업공간 전환이 안 됨 ({s["view"]})')
    if s['dash']:
        bad(f'{label}: 비로그인인데 작업공간 대시보드가 보임')
    if not s['gate']:
        bad(f'{label}: 비로그인인데 안내 카드가 안 보임')
    else:
        ok(f'{label}: 비로그인 → 안내 카드 ({s["gateBadge"]})')
    if '정회원' not in s['gateTitle']:
        bad(f'{label}: 안내 제목에 정회원 문구 없음 — {s["gateTitle"]}')
    else:
        ok(f'{label}: 안내 제목 “{s["gateTitle"]}”')
    if not s['pillShown']:
        bad(f'{label}: 작업공간(안내 카드)에서 ← 뒤로 없음')
    else:
        ok(f'{label}: 작업공간에서 ← 뒤로 표시')
    if SHOTS and w == 390:
        pg.screenshot(path=os.path.join(OUT, 'workspace-gate-390.png'))
    # 버튼 → 기존 로그인 모달
    pg.click('.mx-gate-btn')
    pg.wait_for_timeout(700)
    modal = pg.evaluate("() => { const m = document.getElementById('authModal'); return !!m && !m.classList.contains('hidden'); }")
    if not modal:
        bad(f'{label}: 「로그인 / 회원 등급 확인」 이 로그인 모달을 안 열음')
    else:
        ok(f'{label}: 「로그인 / 회원 등급 확인」 → 로그인 모달 열림')
    pg.evaluate("() => HB.closeAuth()")
    pg.wait_for_timeout(400)
    # #workspace 직접 진입
    pg.goto(f'{BASE}/index.html#workspace', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(2000)
    s = state(pg)
    if s['view'] != 'workspace' or s['dash'] or not s['gate']:
        bad(f'{label}: #workspace 직접 진입 결과 view={s["view"]} dash={s["dash"]} gate={s["gate"]}')
    else:
        ok(f'{label}: #workspace 직접 진입 → 안내 카드')

    # 3-1) 작업공간 주소·뒤로 흐름 (법령 → 작업공간 → ← 뒤로 → 법령)
    pg.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(1800)
    if w < 1024:
        pg.click('#mxIconBar a[data-mxi="laws"]')
    else:
        pg.click('.mx-nav a[data-hb-tab="laws"]')
    pg.wait_for_timeout(700)
    pg.click('[data-mx-view="workspace"]')
    pg.wait_for_timeout(600)
    nav = pg.evaluate("() => ({ hash: location.hash, view: document.body.getAttribute('data-portal-view') })")
    if nav['hash'] != '#workspace' or nav['view'] != 'workspace':
        bad(f'{label}: 작업공간 진입 주소 {nav}')
    else:
        ok(f'{label}: 작업공간 진입 → #workspace')
    pg.click('#hbBackBtn')
    pg.wait_for_timeout(900)
    nav = pg.evaluate("() => ({ hash: location.hash, view: document.body.getAttribute('data-portal-view') })")
    if nav['view'] != 'portal' or nav['hash'] != '#laws':
        bad(f'{label}: 작업공간에서 ← 뒤로 결과 {nav}')
    else:
        ok(f'{label}: 작업공간 ← 뒤로 → 법령(#laws)')
    pg.click('[data-mx-view="workspace"]')
    pg.wait_for_timeout(500)
    pg.click('[data-mx-view="portal"]')
    pg.wait_for_timeout(600)
    nav = pg.evaluate("() => ({ hash: location.hash, view: document.body.getAttribute('data-portal-view') })")
    if nav['view'] != 'portal' or nav['hash'] != '#laws':
        bad(f'{label}: 포털 세그먼트 클릭 후 주소 {nav}')
    else:
        ok(f'{label}: 포털 세그먼트 → 법령 주소 유지(#laws)')

    # 4) 준회원(승인 대기) → 안내 카드
    stub_role(pg, 'pending')
    pg.evaluate("() => HU.setPortalView('workspace')")
    pg.wait_for_timeout(400)
    s = state(pg)
    if s['dash'] or not s['gate']:
        bad(f'{label}: 준회원인데 대시보드 {s["dash"]} / 안내 {s["gate"]}')
    elif '준회원' not in s['gateMsg']:
        bad(f'{label}: 준회원 안내 문구가 아님 — {s["gateMsg"]}')
    else:
        ok(f'{label}: 준회원(승인 대기) → 안내 카드 “{s["gateBadge"]}”')

    # 5) 정회원 → 대시보드
    stub_role(pg, 'member')
    pg.evaluate("() => HU.setPortalView('workspace')")
    pg.wait_for_timeout(600)
    s = state(pg)
    if not s['dash'] or s['gate']:
        bad(f'{label}: 정회원인데 대시보드 {s["dash"]} / 안내 {s["gate"]}')
    else:
        ok(f'{label}: 정회원 → 작업공간 대시보드')
    fb = pg.evaluate("""() => { const a = document.getElementById('wsBriefTotal');
      const b = document.getElementById('wsDue7'); return a ? a.textContent + ' / ' + (b ? b.textContent : '') : '(없음)'; }""")
    print('     대시보드 수치:', fb)
    if SHOTS and w == 390:
        pg.screenshot(path=os.path.join(OUT, 'workspace-member-390.png'))
    overflow(pg, label + ' (작업공간·정회원)')
    pg.evaluate("() => HU.setPortalView('portal')")
    pg.wait_for_timeout(400)

    # 6) AI 패널 — 패널 위로 올라가고 겹치지 않음
    pg.evaluate("() => HU.go('briefing')")
    pg.wait_for_timeout(500)
    pg.evaluate("() => HAI.open()")
    pg.wait_for_timeout(700)
    s = state(pg)
    if not s['panelOpen']:
        bad(f'{label}: AI 패널이 안 열림')
    else:
        if not s['pillShown']:
            print(f'     (참고) AI 패널 열림 상태에서 ← 뒤로 숨김 (패널 위 자리 없음)')
        elif s['overlapPanel']:
            bad(f'{label}: AI 패널과 ← 뒤로 가 겹침 {s["overlapPanel"]}px² — pill {s["pill"]} / panel {s["panel"]}')
        else:
            ok(f'{label}: AI 패널 열림 → ← 뒤로 가 패널 위 (pill y {s["pill"]["y"]}, panel y {s["panel"]["y"]})')
    if s['pillShown'] and s['fab'] and s['overlapFab']:
        bad(f'{label}: AI 패널 열림 상태에서 HSE AI 와 겹침')
    if SHOTS and w == 390 and s['pillShown']:
        pg.screenshot(path=os.path.join(OUT, 'floatback-ai-panel-390.png'))
    pg.evaluate("() => HAI.close()")
    pg.wait_for_timeout(500)

    # 7) 상세 모달 — 카드 내용을 가리지 않는다
    pg.evaluate("() => HU.go('briefing')")
    pg.wait_for_timeout(500)
    if pg.locator('#feedContainer .mx-card-title a').count():
        pg.click('#feedContainer .mx-card-title a')
        pg.wait_for_timeout(600)
        # 홈(플로팅 뒤로가 꺼진 화면)에서 연 경우도 확인하도록 강제로 켠다
        pg.evaluate("() => HBShell.floatBack.setShown(true)")
        pg.wait_for_timeout(250)
        s = state(pg)
        if not s['modalOpen']:
            bad(f'{label}: 상세 모달이 안 열림')
        elif s['pillShown'] and s['overlapCard']:
            bad(f'{label}: 모달 카드와 ← 뒤로 가 겹침 {s["overlapCard"]}px²')
        elif s['pillShown']:
            ok(f'{label}: 모달 카드와 겹치지 않는 자리에 ← 뒤로 유지')
        else:
            ok(f'{label}: 모달이 카드로 덮는 좁은 화면 → ← 뒤로 숨김(모달 ✕ 로 닫기)')
        pg.evaluate('() => HU.back()')
        pg.wait_for_timeout(600)
    else:
        bad(f'{label}: 브리핑 카드를 찾지 못함')
    return errs


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    for w, h, tag in [(320, 640, 'small'), (390, 844, 'iphone'), (1440, 900, 'desktop')]:
        pg = b.new_page(viewport={'width': w, 'height': h})
        try:
            run(pg, w, h, tag)
        finally:
            pg.close()

    # 하위 페이지(edu·risk·jsa) 플로팅 뒤로
    for page, name in [('edu.html', 'edu'), ('risk.html', 'risk'), ('jsa.html', 'jsa')]:
        print(f'\n== {name}.html (하위 페이지) ==')
        pg = b.new_page(viewport={'width': 390, 'height': 844})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
        pg.wait_for_timeout(1000)
        pg.goto(f'{BASE}/{page}', wait_until='domcontentloaded', timeout=60000)
        pg.wait_for_timeout(1800)
        if pg.locator('#hbBackBar').count() != 1:
            bad(f'{name}.html: 플로팅 ← 뒤로 가 없거나 여러 개')
        else:
            ok(f'{name}.html: 플로팅 ← 뒤로 1개')
        s = state(pg)
        if not s['pillShown']:
            bad(f'{name}.html: ← 뒤로 가 안 보임')
        elif s['overlapFab']:
            bad(f'{name}.html: ← 뒤로 가 HSE AI 와 겹침')
        else:
            ok(f'{name}.html: ← 뒤로 표시 · HSE AI 비겹침')
        pg.evaluate("() => window.scrollTo(0, 1200)")
        pg.wait_for_timeout(400)
        s = state(pg)
        if not s['pillShown']:
            bad(f'{name}.html: 스크롤 후 ← 뒤로 사라짐')
        else:
            ok(f'{name}.html: 스크롤 후에도 표시')
        overflow(pg, f'{name}.html')
        pg.click('#hbBackBtn')
        pg.wait_for_timeout(1200)
        if 'index.html' not in pg.url:
            bad(f'{name}.html: 뒤로 클릭 후 주소 {pg.url}')
        else:
            ok(f'{name}.html: 뒤로 클릭 → index.html')
        if [e for e in errs if 'live-news' not in e and 'HTTP 404' not in e]:
            bad(f'{name}.html: JS 오류 {errs[:3]}')
        pg.close()
    b.close()

print('\n=== 결과 ===')
if problems:
    print(f'실패 {len(problems)}건')
    for x in problems:
        print(' -', x)
    sys.exit(1)
print('전부 통과')
