#!/usr/bin/env python3
"""관리자 모드 기능 회귀 — UI 개편 뒤에도 인증·탭·설정 미리보기·회원 관리가 그대로 동작하는지.

· Supabase 는 모두 로컬 mock(가짜 회원) — 실제 DB 읽기/쓰기 없음.
· 320px 좁은 화면에서도 가로 넘침 0 확인.
사용: python3 tests/admin_ui_function_check.py
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('ADMIN_FN_PORT', '8932'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
OUT = os.path.join(ROOT, 'deliverables', 'pr-admin-redesign')
os.makedirs(OUT, exist_ok=True)

MOCK_MEMBERS = [
    {'user_id': 'u-1', 'display_name': '최고관리자 계정', 'email': 'owner@example.test', 'role': 'super_admin', 'provider': 'email', 'created_at': '2026-12-09T01:00:00Z'},
    {'user_id': 'u-2', 'display_name': '운영관리자 계정', 'email': 'ops@example.test', 'role': 'admin', 'provider': 'email', 'created_at': '2026-12-10T02:10:00Z'},
    {'user_id': 'u-3', 'display_name': '테스트회원 하나', 'email': 'member1@example.test', 'role': 'member', 'provider': 'kakao', 'created_at': '2026-12-11T05:30:00Z'},
    {'user_id': 'u-4', 'display_name': '테스트회원 둘', 'email': 'member2@example.test', 'role': 'pending', 'provider': 'email', 'created_at': '2026-12-12T07:45:00Z'},
]

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}'


def route_supabase(route):
    url = route.request.url
    if '/rest/v1/' in url:
        return route.fulfill(status=200, content_type='application/json', body='[]',
                             headers={'access-control-allow-origin': '*'})
    return route.fulfill(status=200, content_type='application/json', body='{}',
                         headers={'access-control-allow-origin': '*'})


res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    page = b.new_page(viewport={'width': 1440, 'height': 900})
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.route('**/brvimcswnwipukpe.supabase.co/**', route_supabase)
    page.route('**/brvimcswnwizbmipukpe.supabase.co/**', route_supabase)
    page.route('**/api/live-news*', lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    page.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    page.wait_for_timeout(800)

    # 1) P0-3: 비로그인 → 코드 입력 전에 최고 관리자 로그인 안내, RPC 호출 없음
    page.evaluate("""(m) => {
      window.__calls = [];
      window.__MOCK_MEMBERS = m;
      window.HB.rpc = async (fn) => { window.__calls.push(fn); return { data: null }; };
      HA.open();
      document.getElementById('adminCode').value = 'wrong';
      return HA.tryUnlock();
    }""", MOCK_MEMBERS)
    page.wait_for_timeout(250)
    res['wrong_code_error'] = page.evaluate("() => ({ err: document.getElementById('adminMsg').classList.contains('is-error'), lockedShown: !document.getElementById('adminLocked').classList.contains('hidden'), editorHidden: document.getElementById('adminEditor').classList.contains('hidden'), codeDisabled: document.getElementById('adminCode').disabled, calls: window.__calls.length, msg: document.getElementById('adminMsg').textContent })")

    # 2) P0-3: 최고관리자 로그인 세션 → 자동 등급 확인으로 편집기
    page.evaluate("""() => {
      HSEAuth.testSession({ user: { id: 'u-1', email: 'owner@example.test' }, access_token: 'fake-jwt' }, 'super_admin');
      window.__calls = [];
      window.HB.rpc = async (fn) => {
        window.__calls.push(fn);
        if (fn === 'hse_admin_access') return { data: { level: 'super', role: 'super_admin', approval_mode: 'auto' } };
        if (fn === 'hse_list_members') return { data: window.__MOCK_MEMBERS };
        if (fn === 'hse_update_member_role') return { data: { role: 'admin' } };
        if (fn === 'hse_set_member_approval_mode') return { data: 'manual' };
        return { data: null };
      };
      HA.close();
      HA.open();
      return HA.checkSession();
    }""")
    page.wait_for_timeout(600)
    res['unlock_super'] = page.evaluate("() => ({ editor: !document.getElementById('adminEditor').classList.contains('hidden'), view: document.getElementById('adminModal').dataset.view, level: HA.level() })")

    # 3) 레이아웃 한 줄 선택 → 미리보기 반영
    page.evaluate("() => document.querySelector('#adminBody [data-seg=\"width\"] button[data-key=\"wide\"]').click()")
    page.wait_for_timeout(200)
    res['layout_width_wide'] = page.evaluate("() => ({ pressed: document.querySelector('#adminBody [data-seg=\"width\"] button[data-key=\"wide\"]').getAttribute('aria-pressed'), dataWidth: document.documentElement.getAttribute('data-width') })")

    # 4) 탭 전환 + 메뉴 순서 바꾸기
    page.evaluate("() => HA.setTab('menu')")
    page.wait_for_timeout(150)
    before = page.evaluate("() => document.querySelector('#adminBody .adm-menrow input').placeholder")
    page.evaluate("() => HA.moveTab('briefing', 1)")
    page.wait_for_timeout(150)
    after = page.evaluate("() => document.querySelector('#adminBody .adm-menrow input').placeholder")
    res['menu_move'] = {'before': before, 'after': after, 'moved': before != after}

    # 5) 콘텐츠 탭 — 티커 추가/삭제
    page.evaluate("() => HA.setTab('content')")
    page.wait_for_timeout(900)
    page.evaluate("() => HA.addTicker()")
    page.wait_for_timeout(150)
    added = page.evaluate("() => document.querySelectorAll('#adminBody .adm-tickrow').length")
    page.evaluate("() => HA.delTicker(0)")
    page.wait_for_timeout(150)
    removed = page.evaluate("() => document.querySelectorAll('#adminBody .adm-tickrow').length")
    res['ticker'] = {'added': added, 'removed': removed}

    # 6) 회원 탭 — 목록·요약·등급 변경(mock)·승인 방식 변경(mock)
    page.evaluate("() => HA.setTab('members')")
    page.wait_for_function("() => document.querySelectorAll('#adminBody .adm-members tbody tr').length >= 4", timeout=8000)
    page.wait_for_timeout(250)
    res['members_loaded'] = page.evaluate("() => ({ rows: document.querySelectorAll('#adminBody .adm-members tbody tr').length, stats: [...document.querySelectorAll('#adminBody .adm-stat b')].map(x => x.textContent) })")
    page.evaluate("() => { const s = document.getElementById('mrole-u-3'); s.value = 'admin'; HA.saveRole('u-3'); }")
    page.wait_for_timeout(250)
    res['role_change'] = page.evaluate("() => ({ msg: document.getElementById('memberMsg').textContent, badge: [...document.querySelectorAll('#adminBody .adm-members tbody tr')].find(tr => tr.textContent.includes('테스트회원 하나')).querySelector('.adm-pill').textContent })")
    page.evaluate("() => HA.setApprovalMode('manual')")
    page.wait_for_timeout(250)
    res['approval_mode'] = page.evaluate("() => ({ msg: document.getElementById('memberMsg').textContent, checked: document.querySelector('#adminBody input[name=\"approvalMode\"][value=\"manual\"]').checked })")

    # 7) 닫기 → body 스크롤 복구
    page.evaluate("() => HA.close()")
    page.wait_for_timeout(150)
    res['close'] = page.evaluate("() => ({ hidden: document.getElementById('adminModal').classList.contains('hidden'), bodyOverflow: document.body.style.overflow })")
    res['calls'] = page.evaluate("() => window.__calls")
    res['errors'] = errs[:5]
    page.close()

    # 8) 320px 좁은 화면 가로 넘침
    pg = b.new_page(viewport={'width': 320, 'height': 700})
    pg.route('**/brvimcswnwizbmipukpe.supabase.co/**', route_supabase)
    pg.route('**/api/live-news*', lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    pg.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(700)
    pg.evaluate("(m) => { window.__MOCK_MEMBERS = m; HSEAuth.testSession({ user: { id: 'u-1', email: 'owner@example.test' }, access_token: 'fake-jwt' }, 'super_admin'); window.HB.rpc = async (fn) => fn === 'hse_admin_access' ? { data: { level: 'super', role: 'super_admin' } } : fn === 'hse_list_members' ? { data: window.__MOCK_MEMBERS } : { data: null }; HA.open(); return HA.checkSession(); }", MOCK_MEMBERS)
    pg.wait_for_timeout(400)
    pg.evaluate("() => HA.setTab('members')")
    pg.wait_for_timeout(600)
    res['narrow_320'] = pg.evaluate("""() => {
      const m = document.getElementById('adminModal'), card = m.querySelector('.adm-card'), body = document.getElementById('adminBody');
      const vw = document.documentElement.clientWidth, bad = [];
      m.querySelectorAll('*').forEach((el) => { const r = el.getBoundingClientRect(); if (r.width && r.height && (r.right > vw + 1 || r.left < -1)) bad.push((el.className || el.tagName).toString().slice(0, 30)); });
      return { vw, docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, cardOverflow: card.scrollWidth - card.clientWidth, bodyOverflow: body.scrollWidth - body.clientWidth, bad: bad.slice(0, 5) };
    }""")
    pg.close()
    b.close()

with open(os.path.join(OUT, 'admin-ui-function.json'), 'w') as f:
    json.dump(res, f, ensure_ascii=False, indent=1)

ok = True
def chk(name, cond):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name)
    if not cond: ok = False

chk('anon: login guidance, no RPC', res['wrong_code_error']['err'] and res['wrong_code_error']['lockedShown'] and res['wrong_code_error']['editorHidden'] and res['wrong_code_error']['codeDisabled'] and res['wrong_code_error']['calls'] == 0 and '최고 관리자' in res['wrong_code_error']['msg'])
chk('super unlock opens editor', res['unlock_super']['editor'] and res['unlock_super']['view'] == 'editor' and res['unlock_super']['level'] == 'super')
chk('layout preview applies wide', res['layout_width_wide']['pressed'] == 'true' and res['layout_width_wide']['dataWidth'] == 'wide')
chk('menu move reorders', res['menu_move']['moved'])
chk('ticker add/remove', res['ticker']['added'] == 1 and res['ticker']['removed'] == 0)
chk('members list & stats', res['members_loaded']['rows'] == 4 and res['members_loaded']['stats'][0] == '4')
chk('role change updates badge+msg', '운영관리자' in res['role_change']['msg'] and res['role_change']['badge'] == '운영관리자')
chk('approval mode change', '승인' in res['approval_mode']['msg'] and res['approval_mode']['checked'])
chk('close restores body', res['close']['hidden'] and res['close']['bodyOverflow'] == '')
chk('no page errors', not res['errors'])
chk('320px no overflow', res['narrow_320']['docOverflow'] == 0 and res['narrow_320']['cardOverflow'] == 0 and res['narrow_320']['bodyOverflow'] == 0 and not res['narrow_320']['bad'])
print(json.dumps(res, ensure_ascii=False, indent=1))
sys.exit(0 if ok else 1)
