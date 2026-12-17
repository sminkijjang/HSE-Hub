#!/usr/bin/env python3
"""P0-3 관리자 RPC 권한 잠금 — 프론트엔드 동작 실측 (로컬 mock, 실DB 무접속)

무엇을 보는가
  · 비로그인(anon)이 관리자 모드를 열면 **코드 입력 전에 최고 관리자 로그인**을 안내하고,
    코드 입력칸이 잠기며, RPC 를 아예 부르지 않는다.
  · 로그인했지만 일반회원이면 "관리자 권한이 없습니다" 로 멈춘다(편집기 안 열림).
  · 운영관리자(admin)는 지금처럼 제한 화면, 최고관리자(super_admin)는 편집기 + 회원 목록·등급 변경.
  · hse_admin_access 가 오류(권한 없음 42501/네트워크)를 돌려주면 **편집기를 열지 않는다**
    (예전 코드의 "구버전 DB 호환 → level super" 폴백 회귀 방지).
  · 코드 시도 제한(429) 문구가 사용자에게 그대로 전달된다.
  · 콘솔 오류 0건.

Supabase 는 모두 page.route + HB.rpc mock 이며 실제 DB 읽기·쓰기는 없다.

사용: python3 tests/p0_3_admin_auth_lock_check.py [--out deliverables/p0-3-admin-lock]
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

PORT = int(os.environ.get('P03_ADMIN_PORT', '8946'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')

ap = argparse.ArgumentParser()
ap.add_argument('--out', default=os.path.join('deliverables', 'p0-3-admin-lock'))
ap.add_argument('--port', type=int, default=PORT)
args = ap.parse_args()
OUT = args.out if os.path.isabs(args.out) else os.path.join(ROOT, args.out)
os.makedirs(OUT, exist_ok=True)

MOCK_MEMBERS = [
    {'user_id': 'u-1', 'display_name': '최고관리자 계정', 'email': 'owner@example.test', 'role': 'super_admin', 'provider': 'email', 'created_at': '2026-12-09T01:00:00Z'},
    {'user_id': 'u-3', 'display_name': '테스트회원 하나', 'email': 'member1@example.test', 'role': 'member', 'provider': 'kakao', 'created_at': '2026-12-11T05:30:00Z'},
    {'user_id': 'u-4', 'display_name': '테스트회원 둘', 'email': 'member2@example.test', 'role': 'pending', 'provider': 'email', 'created_at': '2026-12-12T07:45:00Z'},
]

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', args.port), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{args.port}'
res = {}


def route_supabase(route):
    """P0-3 적용 뒤의 실DB를 흉내 낸다 — anon 은 모든 관리자 RPC 가 permission denied."""
    url = route.request.url
    if '/rest/v1/rpc/' in url:
        return route.fulfill(status=401, content_type='application/json',
                             body=json.dumps({'code': '42501', 'message': 'permission denied for function'}),
                             headers={'access-control-allow-origin': '*'})
    if '/rest/v1/' in url:
        return route.fulfill(status=200, content_type='application/json', body='[]',
                             headers={'access-control-allow-origin': '*'})
    return route.fulfill(status=200, content_type='application/json', body='{}',
                         headers={'access-control-allow-origin': '*'})

MOCK_RPC = """
(kind) => {
  window.__calls = window.__calls || [];
  window.__rpcMode = kind;
}
"""


def setup_mock(page, kind):
    """HB.rpc 를 시나리오별로 갈아끼운다. kind: anon|member|admin|super|denied|429|network"""
    page.evaluate("""(kind) => {
      window.__calls = [];
      window.__rpcMode = kind;
      window.HB.rpc = async (fn, args) => {
        window.__calls.push({ fn: fn, args: args || {} });
        if (kind === 'denied') return { data: null, error: { code: '42501', message: 'permission denied for function hse_admin_access' } };
        if (kind === 'network') return { data: null, error: new Error('Failed to fetch') };
        if (kind === '429') return { data: null, error: { code: 'PT429', message: '관리자 코드 입력이 너무 많습니다. 10분 뒤에 다시 시도해 주세요.' } };
        if (fn === 'hse_admin_access') {
          if (kind === 'super') return { data: { level: 'super', role: 'super_admin', approval_mode: 'auto' } };
          if (kind === 'admin') return { data: { level: 'admin', role: 'admin' } };
          return { data: { level: 'none', role: 'member' } };
        }
        if (fn === 'hse_list_members') return { data: kind === 'super' ? window.__MOCK_MEMBERS : null };
        if (fn === 'hse_update_member_role') return { data: { user_id: args.p_user_id, role: args.p_role } };
        if (fn === 'hse_set_member_approval_mode') return { data: args.p_mode };
        return { data: null };
      };
    }""", kind)


def state(page):
    return page.evaluate("""() => ({
      view: document.getElementById('adminModal').dataset.view,
      lockedShown: !document.getElementById('adminLocked').classList.contains('hidden'),
      editorShown: !document.getElementById('adminEditor').classList.contains('hidden'),
      restrictedShown: !document.getElementById('adminRestricted').classList.contains('hidden'),
      msg: (document.getElementById('adminMsg') || {}).textContent || '',
      msgError: !!(document.getElementById('adminMsg') || {}).classList && document.getElementById('adminMsg').classList.contains('is-error'),
      codeDisabled: !!document.getElementById('adminCode').disabled,
      loginBtn: (() => { const b = document.querySelector('#adminLocked .adm-lock-alt .adm-btn--primary'); return b ? b.textContent.trim() : null; })(),
      level: HA.level(),
      calls: window.__calls.slice()
    })""")


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    page = b.new_page(viewport={'width': 1440, 'height': 900})
    errs, console_errs = [], []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.on('console', lambda m: console_errs.append(m.text) if m.type == 'error' else None)
    page.route('**/brvimcswnwizbmipukpe.supabase.co/**', route_supabase)
    page.route('**/api/live-news*', lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    page.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    page.wait_for_timeout(900)

    # ---------- 1) 비로그인(anon) ----------
    setup_mock(page, 'anon')
    page.evaluate("() => HA.open()")
    page.wait_for_timeout(250)
    res['anon_open'] = state(page)
    page.screenshot(path=os.path.join(OUT, '01-anon-locked.png'))
    page.evaluate("() => HA.tryUnlock()")
    page.wait_for_timeout(200)
    res['anon_try_unlock'] = state(page)
    res['anon_no_rpc'] = len(res['anon_try_unlock']['calls']) == 0

    # ---------- 2) 일반회원 로그인 ----------
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(900)
    page.evaluate("""() => HSEAuth.testSession({ user: { id: 'u-3', email: 'member1@example.test', user_metadata: { name: '테스트회원' } }, access_token: 'fake-jwt' }, 'member')""")
    setup_mock(page, 'member')
    page.evaluate("() => HA.open()")
    page.wait_for_timeout(500)
    res['member_open'] = state(page)
    page.screenshot(path=os.path.join(OUT, '02-member-denied.png'))

    # ---------- 3) 운영관리자(admin) ----------
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(900)
    page.evaluate("""() => HSEAuth.testSession({ user: { id: 'u-2', email: 'ops@example.test', user_metadata: { name: '운영관리자' } }, access_token: 'fake-jwt' }, 'admin')""")
    setup_mock(page, 'admin')
    page.evaluate("() => HA.open()")
    page.wait_for_timeout(500)
    res['admin_open'] = state(page)
    page.screenshot(path=os.path.join(OUT, '03-admin-restricted.png'))

    # ---------- 4) 최고관리자(super_admin) ----------
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(900)
    page.evaluate("""() => HSEAuth.testSession({ user: { id: 'u-1', email: 'owner@example.test', user_metadata: { name: '최고관리자' } }, access_token: 'fake-jwt' }, 'super_admin')""")
    page.evaluate("(m) => { window.__MOCK_MEMBERS = m; }", MOCK_MEMBERS)
    setup_mock(page, 'super')
    page.evaluate("() => HA.open()")
    page.wait_for_timeout(600)
    res['super_open'] = state(page)
    page.screenshot(path=os.path.join(OUT, '04-super-editor.png'))

    page.evaluate("() => HA.setTab('members')")
    page.wait_for_timeout(700)
    res['super_members'] = page.evaluate("""() => ({
      rows: document.querySelectorAll('#adminBody .adm-members tbody tr').length,
      stats: [...document.querySelectorAll('#adminBody .adm-stat b')].map(x => x.textContent),
      msg: (document.getElementById('memberMsg') || {}).textContent || ''
    })""")
    page.screenshot(path=os.path.join(OUT, '05-super-members.png'))

    page.evaluate("() => { const s = document.getElementById('mrole-u-3'); if (!s) return 'no-select'; s.value = 'admin'; HA.saveRole('u-3'); return 'ok'; }")
    page.wait_for_timeout(300)
    res['super_save_role'] = page.evaluate("() => ({ msg: (document.getElementById('memberMsg') || {}).textContent || '', calls: window.__calls.map(c => c.fn) })")

    # ---------- 5) 권한 오류 → 편집기 안 열림 (회귀 방지) ----------
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(800)
    page.evaluate("""() => HSEAuth.testSession({ user: { id: 'u-1', email: 'owner@example.test' }, access_token: 'fake-jwt' }, 'super_admin')""")
    setup_mock(page, 'denied')
    page.evaluate("() => HA.open()")
    page.wait_for_timeout(500)
    res['denied_open'] = state(page)
    page.screenshot(path=os.path.join(OUT, '06-denied.png'))

    # ---------- 6) 코드 시도 제한(429) ----------
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(900)
    page.evaluate("""() => HSEAuth.testSession({ user: { id: 'u-1', email: 'owner@example.test' }, access_token: 'fake-jwt' }, 'super_admin')""")
    setup_mock(page, '429')
    page.evaluate("() => { HA.open(); document.getElementById('adminCode').value = 'wrong-code'; }")
    page.wait_for_timeout(400)
    page.evaluate("() => HA.tryUnlock()")
    page.wait_for_timeout(400)
    res['rate_limited'] = state(page)
    page.screenshot(path=os.path.join(OUT, '07-429.png'))

    res['pageerrors'] = errs
    res['console_errors'] = console_errs

    # ---------- 7) 로그인 후 관리자 모드 자동 재열림 ----------
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(900)
    setup_mock(page, 'anon')
    page.evaluate("() => HA.open()")
    page.wait_for_timeout(250)
    page.evaluate("() => HA.emailLogin()")
    page.wait_for_timeout(300)
    res['login_modal'] = page.evaluate("""() => ({
      adminHidden: document.getElementById('adminModal').classList.contains('hidden'),
      authOpen: !!document.getElementById('authModal') && !document.getElementById('authModal').classList.contains('hidden')
    })""")
    setup_mock(page, 'super')
    page.evaluate("(m) => { window.__MOCK_MEMBERS = m; HSEAuth.testSession({ user: { id: 'u-1', email: 'owner@example.test' }, access_token: 'fake-jwt' }, 'super_admin'); document.dispatchEvent(new CustomEvent('hse:role', { detail: { role: 'super_admin', ready: true } })); }", MOCK_MEMBERS)
    page.wait_for_timeout(1200)
    res['reopened'] = state(page)
    page.screenshot(path=os.path.join(OUT, '08-reopened-after-login.png'))
    b.close()

# ---------- 판정 ----------
checks = {
    'anon: 코드 입력 잠김': res['anon_open']['codeDisabled'] is True,
    'anon: 로그인 버튼이 최고 관리자 로그인이다': '최고 관리자' in (res['anon_open']['loginBtn'] or ''),
    'anon: 안내 문구에 최고 관리자 로그인': '최고 관리자' in res['anon_open']['msg'],
    'anon: tryUnlock 이 RPC 를 부르지 않는다': res['anon_no_rpc'],
    'anon: 안내 문구가 오류로 표시된다': res['anon_try_unlock']['msgError'] is True,
    'member: 편집기 안 열림': res['member_open']['editorShown'] is False,
    'member: 권한 없음 안내': '관리자 권한이 없습니다' in res['member_open']['msg'],
    'admin: 제한 화면': res['admin_open']['restrictedShown'] is True,
    'super: 편집기 열림': res['super_open']['editorShown'] is True,
    'super: 회원 목록 3명': res['super_members']['rows'] == 3,
    'super: 등급 변경 RPC 호출': 'hse_update_member_role' in res['super_save_role']['calls'],
    'denied: 편집기 안 열림(폴백 제거)': res['denied_open']['editorShown'] is False,
    'denied: 로그인 안내': '최고 관리자' in res['denied_open']['msg'],
    '429: 제한 문구 전달': '10분' in res['rate_limited']['msg'],
    '콘솔/페이지 오류 0건': (len(errs) == 0 and len(console_errs) == 0),
    '로그인 창이 관리자 모달을 닫고 열린다': res['login_modal']['adminHidden'] is True,
    '로그인 후 관리자 모드가 다시 열려 편집기': res['reopened']['editorShown'] is True,
}

print(json.dumps({'checks': checks, 'detail': res}, ensure_ascii=False, indent=2))
failed = [k for k, v in checks.items() if not v]
print('\n' + ('ALL PASS (%d)' % len(checks) if not failed else 'FAILED: ' + ', '.join(failed)))
json.dump({'checks': checks, 'detail': res}, open(os.path.join(OUT, 'result.json'), 'w'), ensure_ascii=False, indent=2)
sys.exit(0 if not failed else 1)
