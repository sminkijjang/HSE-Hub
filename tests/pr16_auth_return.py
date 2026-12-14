#!/usr/bin/env python3
"""PR #16 추가 검증 — 로그인 후 게시판(#board) 강제 이동 잔재 제거.

  python3 tests/pr16_auth_return.py [--shots]

로컬 저장소 루트를 정적 서버로 띄우고 Chromium(390x844)으로 확인한다.
Supabase 클라이언트는 가짜로 바꿔(요청 가로채기) '카카오·매직링크 복귀' 상황을 재현한다.

  1) 메인(/)에서 OAuth 복귀 → #board 로 가지 않고 포털 홈 유지, resumeReturn() === true
  2) 첫 화면('#workspace' 아님)에서 OAuth 복귀 → 포털 홈 유지
  3) '/#workspace' 에서 로그인 → 작업공간(개인 모드) 유지(data-portal-view=workspace, #workspace)
  4) 돌아갈 주소가 없을 때(OAuth 복귀) → #board 로 튕기지 않음
  5) error= 해시 복귀 실패 → 게시판으로 튕기지 않고 현재 화면 유지
  6) jsa.html #storageLink · edu/risk/jsa 헤더 [로그인] 클릭 → 페이지 이동 없이 #hauthModal
  7) 화면 어디에도 '게시판에서 로그인' 안내 문구가 남아 있지 않음
결과: deliverables/pr16-verify/report.json (+ --shots 시 스크린샷 1장)
"""
import json
import os
import re
import sys
import threading
import functools
import http.server
import socketserver

CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'deliverables', 'pr16-verify')
SHOTS = '--shots' in sys.argv
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
if SHOTS:
    os.makedirs(OUT, exist_ok=True)

from playwright.sync_api import sync_playwright  # noqa: E402

CHECKS = []


def check(name, ok, detail=''):
    CHECKS.append({'name': name, 'ok': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + name + (' — ' + str(detail) if detail else ''))


# ---------------- 정적 서버 ----------------
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    handler = functools.partial(Quiet, directory=ROOT)
    httpd = socketserver.ThreadingTCPServer(('127.0.0.1', 0), handler)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, 'http://127.0.0.1:%d' % httpd.server_address[1]


# ---------------- 가짜 Supabase ----------------
# 실제 supabase-js 대신 응답한다(복귀 시나리오 재현용). 세션 유무는 localStorage 로 조절한다.
STUB_JS = r"""
(function () {
  function on() { try { return localStorage.getItem('stub.session') !== '0'; } catch (e) { return true; } }
  var S = {
    access_token: 'stub-token', refresh_token: 'stub-refresh', token_type: 'bearer',
    expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: '00000000-0000-0000-0000-000000000001', email: 'stub@example.com',
            app_metadata: { provider: 'email' }, user_metadata: { name: '스텁회원' } }
  };
  function result() { return Promise.resolve({ data: [], error: null, count: 0, status: 200 }); }
  function chain() {
    var p = new Proxy(function () {}, {
      get: function (t, k) {
        if (k === 'then') return function (res, rej) { return result().then(res, rej); };
        if (k === 'single' || k === 'maybeSingle') return function () { return Promise.resolve({ data: null, error: null }); };
        return function () { return p; };
      },
      apply: function () { return p; }
    });
    return p;
  }
  var client = {
    from: function () { return chain(); },
    rpc: function () { return Promise.resolve({ data: { role: 'member' }, error: null }); },
    storage: { from: function () { return chain(); } },
    channel: function () { return chain(); },
    removeChannel: function () { return Promise.resolve('ok'); },
    auth: {
      getSession: function () { return Promise.resolve({ data: { session: on() ? S : null }, error: null }); },
      getUser: function () { return Promise.resolve({ data: { user: on() ? S.user : null }, error: null }); },
      onAuthStateChange: function (cb) {
        setTimeout(function () { try { cb(on() ? 'SIGNED_IN' : 'INITIAL_SESSION', on() ? S : null); } catch (e) {} }, 30);
        return { data: { subscription: { unsubscribe: function () {} } } };
      },
      setSession: function () { return Promise.resolve({ data: { session: S }, error: null }); },
      signOut: function () { try { localStorage.setItem('stub.session', '0'); } catch (e) {} return Promise.resolve({ error: null }); },
      signInWithPassword: function () { return Promise.resolve({ data: { session: S }, error: null }); }
    }
  };
  window.supabase = { createClient: function () { return client; }, createClientWithUrl: function () { return client; } };
  window.__STUB_SESSION__ = S;
})();
"""

TOKEN = 'access_token=stub-token&token_type=bearer&expires_in=3600&refresh_token=stub-refresh&type=magiclink'


def main():
    httpd, base = serve()
    host = base.split('//')[1]
    print('server:', base)
    fails_before = 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 844})

        def stub_routes(page, stub=True):
            if stub:
                page.route('**/vendor/supabase-js/*', lambda route: route.fulfill(status=200, content_type='application/javascript', body=STUB_JS))
                page.route('**/js/lib-loader.js', lambda route: route.fulfill(status=200, content_type='application/javascript', body='window.HSELibs={load:function(){return Promise.resolve(!!window.supabase)}};'))

        def new_page(stub=True):
            page = ctx.new_page()
            stub_routes(page, stub)
            return page

        def seed(page, return_url=None, session=True):
            """복귀 시나리오 준비 — 페이지를 한 번 띄운 뒤 저장소를 심는다."""
            page.goto(base + '/index.html', wait_until='domcontentloaded')
            page.wait_for_timeout(400)
            page.evaluate(
                """([u, s]) => {
                    try { localStorage.setItem('stub.session', s ? '1' : '0'); } catch (e) {}
                    if (u === null) { sessionStorage.removeItem('hsehub.returnUrl.v1'); localStorage.removeItem('hsehub.returnUrl.v1'); }
                    else { sessionStorage.setItem('hsehub.returnUrl.v1', u); localStorage.setItem('hsehub.returnUrl.v1', u); }
                }""", [return_url, session])

        def state(page):
            return page.evaluate("""() => ({
                href: location.href, hash: location.hash, path: location.pathname,
                view: document.body.getAttribute('data-portal-view') || '',
                boardVisible: (function () { var b = document.getElementById('panel-board'); return !!b && !b.classList.contains('hidden'); })(),
                wsHidden: (function () { var w = document.getElementById('workspaceView'); return w ? w.hidden : null; })()
            })""")

        # ---- 1) 메인(/) 에서 OAuth 복귀 — 포털 홈 유지 ----
        p = new_page()
        seed(p, '/')
        p.goto(base + '/#' + TOKEN, wait_until='domcontentloaded')
        p.wait_for_timeout(1800)
        s = state(p)
        check('1) 메인(/) OAuth 복귀 — #board 로 이동하지 않음', s['hash'] != '#board' and s['path'] in ('/', '/index.html'), s['hash'] or '(해시 없음)')
        check('1) 메인 복귀 — 포털 홈 유지(data-portal-view=portal)', s['view'] in ('portal', ''), s['view'])
        check('1) 메인 복귀 — 게시판 패널이 강제로 열리지 않음', not s['boardVisible'], 'panel-board visible=%s' % s['boardVisible'])
        p.close()

        # 1-1) resumeReturn() 반환값 — 토큰 해시 없는 새 페이지에서 직접 확인
        p = new_page()
        p.goto(base + '/', wait_until='domcontentloaded')
        p.wait_for_timeout(700)
        r = p.evaluate("""() => {
            try { sessionStorage.setItem('hsehub.returnUrl.v1', '/'); localStorage.setItem('hsehub.returnUrl.v1', '/'); } catch (e) {}
            var v = null;
            try { v = window.HSEAuth.resumeReturn(); } catch (e) { v = 'ERR ' + e.message; }
            return { v: v, href: location.href };
        }""")
        check("1-1) '/' 복귀에서 resumeReturn() === true", r['v'] is True, repr(r))
        p.close()

        # ---- 2) 첫 화면(index.html)에서 복귀 (해시만 다른 주소는 같은 문서라 reload 로 재실행) ----
        p = new_page()
        seed(p, '/index.html')
        p.goto(base + '/index.html#' + TOKEN, wait_until='domcontentloaded')
        p.reload(wait_until='domcontentloaded')
        p.wait_for_timeout(1800)
        s = state(p)
        check('2) index.html 복귀 — #board 로 이동하지 않음', s['hash'] != '#board', s['hash'] or '(해시 없음)')
        p.close()

        # ---- 3) '/#workspace' 복귀 — 작업공간 유지 ----
        p = new_page()
        seed(p, '/#workspace')
        p.goto(base + '/#' + TOKEN, wait_until='domcontentloaded')
        p.wait_for_timeout(2000)
        s = state(p)
        check("3) '#workspace' 복귀 — 게시판 아님", s['hash'] != '#board', s['hash'] or '(해시 없음)')
        check("3) '#workspace' 복귀 — 작업공간 화면 유지", s['view'] == 'workspace' and s['hash'] == '#workspace', '%s / %s' % (s['view'], s['hash']))
        p.close()

        # ---- 4) 돌아갈 주소가 없을 때 ----
        p = new_page()
        seed(p, None)
        p.goto(base + '/#' + TOKEN, wait_until='domcontentloaded')
        p.wait_for_timeout(1800)
        s = state(p)
        check('4) 복귀 주소 없음 — #board 로 튕기지 않음', s['hash'] != '#board' and s['path'] in ('/', '/index.html'), s['hash'] or '(해시 없음)')
        p.close()

        # ---- 5) error= 복귀 실패 ----
        p = new_page()
        seed(p, None, session=False)
        p.goto(base + '/#error=access_denied&error_description=nope', wait_until='domcontentloaded')
        p.wait_for_timeout(1600)
        s = state(p)
        check('5) 로그인 실패(error=) — 게시판으로 튕기지 않음', s['hash'] != '#board' and s['path'] in ('/', '/index.html'), s['hash'] or '(해시 없음)')
        p.close()

        # ---- 6) 하위 페이지 로그인 링크/버튼 ----
        for page_name in ('jsa.html', 'edu.html', 'risk.html'):
            p = new_page(stub=False)
            p.goto(base + '/' + page_name, wait_until='domcontentloaded')
            p.wait_for_timeout(1200)
            badge = p.query_selector('[data-hb-role-badge]')
            check('6) %s — 헤더 [로그인] 배지 존재' % page_name, badge is not None, badge.get_attribute('href') if badge else 'none')
            if badge:
                href = badge.get_attribute('href') or ''
                check('6) %s — 배지 href 가 게시판이 아님' % page_name, 'index.html#board' not in href, href)
                badge.click()
                p.wait_for_timeout(500)
                s = state(p)
                modal = p.evaluate("() => { var m = document.getElementById('hauthModal'); return !!m && (m.classList.contains('on') || getComputedStyle(m).display !== 'none'); }")
                check('6) %s — 클릭 시 페이지 이동 없이 로그인 모달' % page_name,
                      modal and s['path'] == '/' + page_name and s['hash'] not in ('#board',), '%s / %s / modal=%s' % (s['path'], s['hash'], modal))
                if p.evaluate("() => !!document.getElementById('hauthModal')"):
                    p.evaluate("() => { var m = document.getElementById('hauthModal'); if (m) m.classList.remove('on'); }")
            p.close()

        # jsa.html 저장소 안내 링크(#storageLink) — 게스트 상태에서 보이는 「로그인 →」
        p = new_page(stub=False)
        p.goto(base + '/jsa.html', wait_until='domcontentloaded')
        p.wait_for_timeout(2500)
        link = p.query_selector('#storageLink')
        href = link.get_attribute('href') if link else ''
        label = (link.inner_text() if link else '').strip()
        check('6) jsa.html #storageLink — href 가 게시판이 아님', link is not None and 'index.html#board' not in href, href or 'none')
        check('6) jsa.html #storageLink — 문구가 「로그인 →」', '게시판' not in label, label or '(없음)')
        if link and not p.evaluate("() => document.getElementById('storageLink').classList.contains('hidden')"):
            link.click()
            p.wait_for_timeout(500)
            s = state(p)
            modal = p.evaluate("() => { var m = document.getElementById('hauthModal'); return !!m && m.classList.contains('on'); }")
            check('6) jsa.html #storageLink 클릭 — 현재 화면에서 로그인 모달',
                  modal and s['path'] == '/jsa.html', '%s / modal=%s' % (s['path'], modal))
            if SHOTS:
                p.screenshot(path=os.path.join(OUT, 'jsa-login-modal-390x844.png'), full_page=False)
        else:
            check('6) jsa.html #storageLink 클릭 — 현재 화면에서 로그인 모달', False, 'storageLink 숨김(세션 존재?)')
        p.close()

        # ---- 7) '게시판에서 로그인' 잔재 문구 ----
        for page_name in ('index.html', 'jsa.html', 'edu.html', 'risk.html'):
            p = new_page(stub=False)
            p.goto(base + '/' + page_name, wait_until='domcontentloaded')
            p.wait_for_timeout(1200)
            found = p.evaluate("() => (document.body.innerText.match(/게시판에서 로그인/g) || []).length")
            anchors = p.evaluate("() => Array.from(document.querySelectorAll('a')).filter(a => (a.getAttribute('href') || '').includes('#board')).map(a => (a.textContent || '').trim())")
            check('7) %s — 「게시판에서 로그인」 문구 없음' % page_name, found == 0, 'found=%d' % found)
            CHECKS.append({'name': '7) %s — #board 링크 목록(게시판 자체 이동은 유지)' % page_name, 'ok': True, 'detail': anchors})
            print('INFO %s #board 링크: %s' % (page_name, anchors))
            p.close()

        ctx.close()
        browser.close()
    httpd.shutdown()

    passed = sum(1 for c in CHECKS if c['ok'])
    total = len(CHECKS)
    print('\n%d/%d passed' % (passed, total))
    if SHOTS:
        os.makedirs(OUT, exist_ok=True)
    try:
        os.makedirs(OUT, exist_ok=True)
        with open(os.path.join(OUT, 'report.json'), 'w', encoding='utf-8') as f:
            json.dump({'checks': CHECKS, 'passed': passed, 'total': total}, f, ensure_ascii=False, indent=2)
    except OSError as e:
        print('report write skipped:', e)
    sys.exit(0 if passed == total else 1)


if __name__ == '__main__':
    main()
