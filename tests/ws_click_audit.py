#!/usr/bin/env python3
"""작업공간(워크스페이스) 클릭 전수 감사 — 비로그인 안내 카드 + 로그인 대시보드.
   각 클릭 요소를 실제로 눌러 '무엇이 일어났는지'(해시 이동·화면 전환·모달·페이지 이동·무반응)를 기록한다.
   사용: python3 tests/ws_click_audit.py [--prefix kernel]
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('WS_PORT', '8833'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
prefix = sys.argv[sys.argv.index('--prefix') + 1] if '--prefix' in sys.argv else 'ws'
outdir = os.path.join(ROOT, 'browser')

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}/index.html'
ENUM_JS = """
(kind) => {
  const root = kind === 'gate' ? document.getElementById('workspaceGate') : document.getElementById('workspaceView');
  if (!root) return [];
  const sel = 'a[href], button, [role="button"], [data-work], [data-ask], .mx-recent-row, .mx-dday-row';
  return Array.from(root.querySelectorAll(sel)).filter(el => !el.closest('[hidden]')).map((el, i) => ({
    i, tag: el.tagName.toLowerCase(),
    text: (el.innerText || el.value || '').trim().replace(/\\s+/g, ' ').slice(0, 60),
    href: el.getAttribute('href') || '',
    onclick: el.getAttribute('onclick') || '',
    dataWork: el.getAttribute('data-work') || '',
    cls: el.className && String(el.className).slice(0, 60)
  }));
}
"""
STUB_JS = """
() => {
  const s = { user: { id: 'stub-user', email: 'stub@example.com', user_metadata: { name: '스텁회원' } } };
  if (window.HB) {
    HB.session = () => s; HB.sessionReady = () => true;
    HB.role = () => 'member'; HB.roleReady = () => true; HB.roleText = () => '정회원';
  }
  if (window.HU) HU.paintWorkspaceAccess();
  return document.getElementById('workspaceView').hidden === false;
}
"""

result = {'guest': {}, 'member': {}, 'console': []}

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.on('console', lambda m: result['console'].append(m.type + ': ' + m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: result['console'].append('pageerror: ' + str(e)))
    pg.goto(BASE + '#workspace', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(1500)

    # --- 1) 비로그인: 안내 카드
    gate = pg.evaluate(ENUM_JS, 'gate')
    result['guest']['gate_visible'] = pg.is_visible('#workspaceGate')
    result['guest']['els'] = gate
    before = {'url': pg.url, 'auth': pg.is_visible('#authModal')}
    pg.evaluate("() => { const b=document.querySelector('#workspaceGate .mx-gate-btn'); if(b) b.click(); }")
    pg.wait_for_timeout(600)
    result['guest']['gate_btn'] = {'before': before, 'after_url': pg.url, 'auth_open': pg.is_visible('#authModal'), 'auth_open_cls': pg.evaluate("() => { const m=document.getElementById('authModal'); return m ? m.className : null; }")}
    pg.evaluate("() => window.HB && HB.closeAuth && HB.closeAuth()")
    pg.wait_for_timeout(200)

    # --- 2) 로그인 스텁: 대시보드
    ok = pg.evaluate(STUB_JS)
    pg.wait_for_timeout(400)
    result['member']['dash_visible'] = ok
    els = pg.evaluate(ENUM_JS, 'view')
    result['member']['els'] = els
    clicks = []
    for el in els:
        # 이전 클릭으로 열린 모달(일정 상세·로그인)을 닫고 시작한다
        pg.evaluate("() => { if (window.HU && HU.closeDday) HU.closeDday(); if (window.HSEAuth) HSEAuth.close(); }")
        pg.evaluate("() => history.replaceState(null, '', location.pathname + '#workspace')")
        pg.wait_for_timeout(80)
        snap = pg.evaluate("""(i) => {
          const root = document.getElementById('workspaceView');
          const sel = 'a[href], button, [role="button"], [data-work], .mx-recent-row';
          const el = Array.from(root.querySelectorAll(sel)).filter(e => !e.closest('[hidden]'))[i];
          if (!el) return null;
          el.scrollIntoView({block:'center'});
          return true;
        }""", el['i'])
        url_before = pg.url
        try:
            pg.evaluate("""(i) => {
              const root = document.getElementById('workspaceView');
              const sel = 'a[href], button, [role="button"], [data-work], .mx-recent-row';
              const el = Array.from(root.querySelectorAll(sel)).filter(e => !e.closest('[hidden]'))[i];
              if (el) el.click();
            }""", el['i'])
        except Exception as e:  # navigation
            pass
        pg.wait_for_timeout(500)
        left_page = '/index.html' not in pg.url
        if left_page:
            state = {'url': pg.url, 'navigated': True, 'detail': False, 'auth': False, 'view': None, 'toast': '', 'wsVisible': False}
        else:
            state = pg.evaluate("""() => ({
              url: location.href,
              detail: !!(document.getElementById('detailModal') && !document.getElementById('detailModal').classList.contains('hidden')),
              auth: !!(document.getElementById('authModal') && !document.getElementById('authModal').classList.contains('hidden')) || !!(document.getElementById('hauthModal') && document.getElementById('hauthModal').classList.contains('on')),
              dday: !!(document.getElementById('wsDdayModal') && document.getElementById('wsDdayModal').classList.contains('on')),
              view: document.body.getAttribute('data-portal-view'),
              toast: (document.getElementById('toastContainer')||{}).innerText || '',
              wsVisible: !!(document.getElementById('workspaceView') && !document.getElementById('workspaceView').hidden)
            })""")
        changed = left_page or (state['url'] != url_before) or state['detail'] or state['auth'] or state.get('dday') or (state['view'] != 'workspace') or bool(state['toast'].strip())
        clicks.append({'el': el, 'before': url_before, 'after': state, 'reacted': changed})
        # 되돌리기 (다른 페이지로 갔으면 첫 화면으로)
        if left_page:
            pg.goto(BASE + '#workspace', wait_until='domcontentloaded', timeout=30000)
            pg.wait_for_timeout(700)
        if not left_page:
            try:
                pg.evaluate("() => { if (HU && HU.setPortalView) HU.setPortalView('workspace', true); }")
            except Exception:
                pass
        try:
            pg.evaluate(STUB_JS)
        except Exception:
            pass
        pg.wait_for_timeout(120)
    result['member']['clicks'] = clicks

    pg.screenshot(path=os.path.join(outdir, f'{prefix}-390-workspace-member.png'), full_page=True)
    b.close()

dead = [c for c in result['member']['clicks'] if not c['reacted']]
print(json.dumps({'gate': result['guest'], 'member_counts': {'els': len(result['member']['els']), 'dead': len(dead)},
                  'dead': [{'text': d['el']['text'], 'tag': d['el']['tag'], 'href': d['el']['href'], 'cls': d['el']['cls']} for d in dead],
                  'console': result['console']}, ensure_ascii=False, indent=1))
with open(os.path.join(outdir, f'{prefix}-audit.json'), 'w') as f:
    json.dump(result, f, ensure_ascii=False, indent=1)
print('saved', os.path.join(outdir, f'{prefix}-audit.json'))
