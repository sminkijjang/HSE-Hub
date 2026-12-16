#!/usr/bin/env python3
"""관리자 모드 UI 개편 실측 — PC(1440×900) · 모바일(390×844).

· 실데이터·실서버 쓰기 없음: Supabase 응답은 모두 로컬 mock(가짜 회원)으로 가로챈다.
· 관리자 모달의 잠금 화면 · 5개 탭(레이아웃·메뉴·콘텐츠·AI 에이전트·회원) · 운영관리자 안내를 캡처한다.
· 가로 넘침 0px, 모달 밖으로 나가는 요소 0, 하단 플로팅 버튼(`< 뒤로`·HSE AI)에 가리지 않음,
  모바일 입력 글자 16px 이상(iOS 자동 확대 방지) 을 확인한다.

사용:
  python3 tests/admin_ui_redesign_check.py --out deliverables/pr-admin-redesign --tag before
  python3 tests/admin_ui_redesign_check.py --out deliverables/pr-admin-redesign --tag after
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

PORT = int(os.environ.get('ADMIN_UI_PORT', '8931'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')

ap = argparse.ArgumentParser()
ap.add_argument('--out', default=os.path.join(ROOT, 'deliverables', 'pr-admin-redesign'))
ap.add_argument('--tag', default='after')
ap.add_argument('--port', type=int, default=PORT)
args = ap.parse_args()
OUT = args.out if os.path.isabs(args.out) else os.path.join(os.getcwd(), args.out)
os.makedirs(OUT, exist_ok=True)

# 가짜 회원 — 실명·실제 이메일 없음
MOCK_MEMBERS = [
    {'user_id': 'u-1', 'display_name': '최고관리자 계정', 'email': 'owner@example.test', 'role': 'super_admin', 'provider': 'email', 'created_at': '2026-12-09T01:00:00Z'},
    {'user_id': 'u-2', 'display_name': '운영관리자 계정', 'email': 'ops@example.test', 'role': 'admin', 'provider': 'email', 'created_at': '2026-12-10T02:10:00Z'},
    {'user_id': 'u-3', 'display_name': '테스트회원 하나', 'email': 'member1@example.test', 'role': 'member', 'provider': 'kakao', 'created_at': '2026-12-11T05:30:00Z'},
    {'user_id': 'u-4', 'display_name': '테스트회원 둘', 'email': 'member2@example.test', 'role': 'member', 'provider': 'email', 'created_at': '2026-12-12T07:45:00Z'},
    {'user_id': 'u-5', 'display_name': '테스트회원 셋', 'email': 'member3@example.test', 'role': 'member', 'provider': 'kakao', 'created_at': '2026-12-13T09:15:00Z'},
    {'user_id': 'u-6', 'display_name': '승인대기 회원', 'email': 'pending1@example.test', 'role': 'pending', 'provider': 'email', 'created_at': '2026-12-15T23:40:00Z'},
    {'user_id': 'u-7', 'display_name': '승인대기 둘', 'email': 'pending2@example.test', 'role': 'pending', 'provider': 'kakao', 'created_at': '2026-12-16T01:05:00Z'},
    {'user_id': 'u-8', 'display_name': '이용정지 회원', 'email': 'suspended@example.test', 'role': 'suspended', 'provider': 'email', 'created_at': '2026-12-14T11:20:00Z'},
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


MEASURE_JS = r"""
() => {
  const modal = document.getElementById('adminModal');
  if (!modal) return { error: 'no modal' };
  const card = modal.firstElementChild;
  const body = document.getElementById('adminBody');
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const out = {
    vw, vh,
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    modalOverflow: modal.scrollWidth - modal.clientWidth,
    cardOverflow: card.scrollWidth - card.clientWidth,
    bodyOverflow: body ? body.scrollWidth - body.clientWidth : 0,
    outside: [], smallInputs: [], overlaps: [],
    tabs: []
  };
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const name = (el) => (el.id ? '#' + el.id : '') + '.' + String(el.className || '').split(/\s+/).filter(Boolean).slice(0, 2).join('.');
  modal.querySelectorAll('*').forEach((el) => {
    if (!vis(el)) return;
    const r = el.getBoundingClientRect();
    if (r.left < -1 || r.right > vw + 1) out.outside.push({ el: name(el), tag: el.tagName, l: Math.round(r.left), r: Math.round(r.right), t: (el.textContent || '').trim().slice(0, 18) });
    const cs = getComputedStyle(el);
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName) && el.type !== 'checkbox' && el.type !== 'radio') {
      if (parseFloat(cs.fontSize) < 16) out.smallInputs.push({ el: name(el), fs: cs.fontSize });
    }
  });
  // 탭 버튼이 모달 카드 안에 들어오는지
  modal.querySelectorAll('.adm-tab, .admin-tab, .ha-tab').forEach((t) => {
    if (!vis(t)) return;
    const r = t.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    out.tabs.push({ text: (t.textContent || '').trim(), l: Math.round(r.left), r: Math.round(r.right), cardR: Math.round(cr.right), inside: r.left >= cr.left - 1 && r.right <= cr.right + 1 });
  });
  // 플로팅 버튼(뒤로·AI·맨위로)이 모달 위에 떠 있는지 — 실제 클릭 지점에 모달 요소가 잡히는지로 확인
  const footerBtns = [...modal.querySelectorAll('button')].filter(vis);
  const modalZ = parseInt(getComputedStyle(modal).zIndex || '0', 10);
  const floats = ['#hbMenu', '.hb-floatback', '.hb-totop', '#hseAgentFab', '.hse-agent-fab', '#hseAgentBtn'];
  floats.forEach((sel) => {
    document.querySelectorAll(sel).forEach((f) => {
      if (!vis(f)) return;
      const fz = parseInt(getComputedStyle(f).zIndex || '0', 10);
      if (fz >= modalZ) out.overlaps.push({ sel, fz, modalZ });
      const fr = f.getBoundingClientRect();
      const hit = document.elementFromPoint(Math.max(1, Math.min(vw - 1, fr.left + fr.width / 2)), Math.max(1, Math.min(vh - 1, fr.top + fr.height / 2)));
      if (hit && !modal.contains(hit)) out.overlaps.push({ sel, by: name(hit) });
    });
  });
  // 저장 버튼(푸터) 이 화면 안에 완전히 들어오는지
  const foot = modal.querySelector('.adm-foot, .admin-foot');
  if (foot && vis(foot)) {
    const fr = foot.getBoundingClientRect();
    out.foot = { top: Math.round(fr.top), bottom: Math.round(fr.bottom), vh, inView: fr.bottom <= vh + 1 && fr.top >= 0 };
  }
  const cr = card.getBoundingClientRect();
  out.card = { l: Math.round(cr.left), r: Math.round(cr.right), t: Math.round(cr.top), b: Math.round(cr.bottom), w: Math.round(cr.width), h: Math.round(cr.height) };
  out.outside = out.outside.slice(0, 12);
  out.smallInputs = out.smallInputs.slice(0, 12);
  return out;
}
"""

STUB_JS = r"""
(mode) => {
  window.HS.checkAdmin = async () => true;
  window.HB.rpc = async (fn, params) => {
    if (fn === 'hse_admin_access') {
      if (mode === 'admin') return { data: { level: 'admin', role: 'admin' } };
      return { data: { level: 'super', role: 'super_admin', approval_mode: 'auto' } };
    }
    if (fn === 'hse_list_members') return { data: window.__MOCK_MEMBERS || [] };
    return { data: null };
  };
}
"""

TABS = ['layout', 'menu', 'content', 'agent', 'members']
TAB_LABEL = {
    'layout': '레이아웃', 'menu': '메뉴', 'content': '콘텐츠·티커',
    'agent': 'AI 에이전트', 'members': '회원·등급 관리',
}
SIZES = [('pc', 1440, 900), ('m', 390, 844)]

report = {'tag': args.tag, 'screens': {}}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    for size_tag, w, h in SIZES:
        ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=1)
        page = ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
        page.route('**/brvimcswnwizbmipukpe.supabase.co/**', route_supabase)
        page.route('**/api/live-news*', route_live)
        page.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
        page.wait_for_timeout(900)
        page.evaluate(STUB_JS, 'super')
        page.evaluate('(m) => { window.__MOCK_MEMBERS = m; }', MOCK_MEMBERS)

        # 1) 잠금 화면
        page.evaluate("() => HA.open()")
        page.wait_for_timeout(350)
        page.screenshot(path=os.path.join(OUT, f'{args.tag}-{size_tag}-01-locked.png'))
        report['screens'][f'{size_tag}-locked'] = page.evaluate(MEASURE_JS)

        # 2) 잠금 해제 → 각 탭
        page.evaluate("() => { document.getElementById('adminCode').value = 'test-code-not-real'; return HA.tryUnlock(); }")
        page.wait_for_timeout(700)
        for i, tab in enumerate(TABS, start=2):
            page.evaluate('(t) => HA.setTab(t)', tab)
            page.wait_for_timeout(900 if tab == 'content' else 500)
            if tab == 'members':
                # 회원 목록 로드 완료까지
                page.wait_for_function("() => document.querySelectorAll('#adminBody .adm-members tbody tr, #adminBody .admin-members tbody tr').length > 1", timeout=8000)
                page.wait_for_timeout(300)
            page.screenshot(path=os.path.join(OUT, f'{args.tag}-{size_tag}-{i:02d}-{tab}.png'))
            report['screens'][f'{size_tag}-{tab}'] = page.evaluate(MEASURE_JS)
            if tab == 'layout':
                # 본문 스크롤 아래쪽(사이트 제목·저장 영역)도 캡처
                page.evaluate("() => { const b = document.getElementById('adminBody'); if (b) b.scrollTop = b.scrollHeight; }")
                page.wait_for_timeout(250)
                page.screenshot(path=os.path.join(OUT, f'{args.tag}-{size_tag}-02b-layout-bottom.png'))
                page.evaluate("() => { const b = document.getElementById('adminBody'); if (b) b.scrollTop = 0; }")
        page.evaluate("() => HA.close()")
        page.wait_for_timeout(200)

        # 3) 운영관리자 안내 화면 — 새로고침으로 모듈 상태를 초기화한 뒤 admin 등급으로 연다
        page.reload(wait_until='networkidle', timeout=60000)
        page.wait_for_timeout(700)
        page.evaluate(STUB_JS, 'admin')
        page.evaluate("() => { window.__MOCK_MEMBERS = []; }")
        page.evaluate("() => HA.open()")
        page.wait_for_timeout(250)
        page.evaluate("() => { document.getElementById('adminCode').value = 'test-code-not-real'; return HA.tryUnlock(); }")
        page.wait_for_timeout(600)
        page.screenshot(path=os.path.join(OUT, f'{args.tag}-{size_tag}-08-restricted.png'))
        report['screens'][f'{size_tag}-restricted'] = page.evaluate(MEASURE_JS)

        report['screens'][f'{size_tag}-errors'] = errs[:5]
        page.close()
        ctx.close()
    b.close()

with open(os.path.join(OUT, f'admin-ui-{args.tag}.json'), 'w') as f:
    json.dump(report, f, ensure_ascii=False, indent=1)

bad = []
n_screens = 0
for k, m in report['screens'].items():
    if k.endswith('-errors'):
        if m:
            bad.append((k, m))
        continue
    n_screens += 1
    if not isinstance(m, dict) or 'error' in m:
        bad.append((k, m)); continue
    if m.get('docOverflow', 0) > 0 or m.get('modalOverflow', 0) > 0 or m.get('cardOverflow', 0) > 0 or m.get('bodyOverflow', 0) > 0:
        bad.append((k, 'overflow', m.get('docOverflow'), m.get('modalOverflow'), m.get('cardOverflow'), m.get('bodyOverflow')))
    if m.get('outside'):
        bad.append((k, 'outside', m['outside'][:4]))
    if m.get('overlaps'):
        bad.append((k, 'overlaps', m['overlaps'][:4]))
    # 입력 글자 16px 기준은 모바일(<=767px)에서만 — iOS 자동 확대 방지
    if m.get('vw', 999) <= 767 and m.get('smallInputs'):
        bad.append((k, 'smallInputs', m['smallInputs'][:4]))
    if m.get('foot') and not m['foot']['inView']:
        bad.append((k, 'foot', m['foot']))
    for t in m.get('tabs', []):
        if not t.get('inside'):
            bad.append((k, 'tab-cut', t)); break
print('screens:', n_screens, '| problems:', len(bad))
for x in bad[:30]:
    print(' -', x)
sys.exit(1 if bad else 0)
