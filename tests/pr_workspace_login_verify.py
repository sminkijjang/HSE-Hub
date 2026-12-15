#!/usr/bin/env python3
"""작업공간 로그인 복귀 검증 — 실제 supabase-js + 가짜 백엔드.

  python3 tests/pr_workspace_login_verify.py            # PC(1440x900) + 모바일(390x844)
  python3 tests/pr_workspace_login_verify.py --only pc

확인 항목(각 뷰포트):
  ① #workspace 게스트 → 게이트 → 이메일/비밀번호 로그인 → 작업공간 유지
  ② #workspace → 카카오(implicit #access_token) 복귀 → 작업공간 복귀
  ③ #workspace → PKCE(?code=) 복귀 → 작업공간 복귀 (예전엔 복귀를 아예 타지 않았다)
  ④ 복귀 후 새로고침 → 여전히 작업공간 + 헤더 계정 표시
  ⑤ 저장소가 빈 브라우저(메일 인앱 등)에서 매직링크 복귀 → redirectTo 에 실린 ?rtn= 로 작업공간 복귀
  ⑥ 링크 만료(#error=) → 조용히 작업공간 안내 카드로 (포털 홈에 떨어지지 않음)
  ⑦ 포털(첫 화면)에서 로그인하면 예전처럼 포털 홈 유지 (회귀 없음)
  ⑧ 콘솔·HTTP 오류 0건, #board 로 튕기는 경로 없음

결과: deliverables/pr-workspace-login/result-{pc|mobile}.json + 스크린샷
"""
import base64
import json
import os
import sys
import threading
import functools
import http.server
import socketserver
import time
from urllib.parse import urlparse, parse_qs

CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'deliverables', 'pr-workspace-login')
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
os.makedirs(OUT, exist_ok=True)

from playwright.sync_api import sync_playwright  # noqa: E402

ONLY = sys.argv[sys.argv.index('--only') + 1] if '--only' in sys.argv else 'all'


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    handler = functools.partial(Quiet, directory=ROOT)
    httpd = socketserver.ThreadingTCPServer(('127.0.0.1', 0), handler)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, 'http://127.0.0.1:%d' % httpd.server_address[1]


def b64(d):
    return base64.urlsafe_b64encode(json.dumps(d, separators=(',', ':')).encode()).decode().rstrip('=')


EXP = int(time.time()) + 3600
JWT = b64({'alg': 'HS256', 'typ': 'JWT'}) + '.' + b64({
    'sub': '11111111-1111-1111-1111-111111111111', 'aud': 'authenticated', 'role': 'authenticated',
    'email': 'stub@example.com', 'exp': EXP, 'iat': EXP - 60,
    'app_metadata': {'provider': 'email', 'providers': ['email']},
    'user_metadata': {'name': '스텁회원'},
}) + '.sig'
USER = {
    'id': '11111111-1111-1111-1111-111111111111', 'aud': 'authenticated', 'role': 'authenticated',
    'email': 'stub@example.com', 'email_confirmed_at': '2026-12-01T00:00:00Z',
    'confirmed_at': '2026-12-01T00:00:00Z', 'last_sign_in_at': '2026-12-15T00:00:00Z',
    'app_metadata': {'provider': 'email', 'providers': ['email']},
    'user_metadata': {'name': '스텁회원'}, 'identities': [],
    'created_at': '2026-12-01T00:00:00Z', 'updated_at': '2026-12-15T00:00:00Z',
}
SESSION = {'access_token': JWT, 'token_type': 'bearer', 'expires_in': 3600, 'expires_at': EXP,
           'refresh_token': 'stub-refresh-token', 'user': USER}
TOKEN_HASH = ('access_token=' + JWT + '&expires_in=3600&expires_at=' + str(EXP)
              + '&refresh_token=stub-refresh-token&token_type=bearer&type=magiclink')
ERROR_HASH = ('error=access_denied&error_code=otp_expired'
              '&error_description=Email+link+is+invalid+or+has+expired&sb=')

CHECKS = []
CAPTURED = {'redirect_to': {}, 'http_errors': []}


def check(name, ok, detail=''):
    CHECKS.append({'name': name, 'ok': bool(ok), 'detail': str(detail)})
    print(('PASS ' if ok else 'FAIL ') + name + (' — ' + str(detail) if detail else ''))


def handler(route):
    req = route.request
    url = req.url
    if '/auth/v1/authorize' in url:
        q = parse_qs(urlparse(url).query)
        CAPTURED['redirect_to']['oauth'] = (q.get('redirect_to') or [''])[0]
        route.fulfill(status=200, content_type='text/html', body='<html><body>stub authorize</body></html>')
        return
    if '/auth/v1/otp' in url:
        body = req.post_data or '{}'
        q = parse_qs(urlparse(url).query)
        try:
            CAPTURED['redirect_to']['magic'] = (json.loads(body).get('redirect_to')
                                               or (q.get('redirect_to') or [''])[0])
        except Exception:
            CAPTURED['redirect_to']['magic'] = (q.get('redirect_to') or [''])[0] or body
        route.fulfill(status=200, content_type='application/json', body='{}',
                      headers={'access-control-allow-origin': '*'})
        return
    if '/auth/v1/signup' in url:
        body = req.post_data or '{}'
        try:
            CAPTURED['redirect_to']['signup'] = json.loads(body).get('redirect_to', '')
        except Exception:
            pass
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'id': USER['id']}),
                      headers={'access-control-allow-origin': '*'})
        return
    if '/auth/v1/token' in url or '/auth/v1/verify' in url:
        route.fulfill(status=200, content_type='application/json', body=json.dumps(SESSION),
                      headers={'access-control-allow-origin': '*', 'cache-control': 'no-store'})
        return
    if '/auth/v1/user' in url:
        route.fulfill(status=200, content_type='application/json', body=json.dumps(USER),
                      headers={'access-control-allow-origin': '*', 'cache-control': 'no-store'})
        return
    if '/auth/v1/logout' in url:
        route.fulfill(status=204, body='', headers={'access-control-allow-origin': '*'})
        return
    if '/rest/v1/rpc/' in url:
        fn = url.split('/rest/v1/rpc/')[1].split('?')[0]
        data = {'role': 'member', 'is_admin': False}
        if fn == 'sync_my_member_profile':
            data = {'role': 'member', 'display_name': '스텁회원'}
        elif fn == 'hse_my_role':
            data = 'member'
        elif fn == 'hse_is_admin':
            data = False
        route.fulfill(status=200, content_type='application/json', body=json.dumps(data),
                      headers={'access-control-allow-origin': '*', 'content-range': '*/0'})
        return
    if '/rest/v1/' in url:
        route.fulfill(status=200, content_type='application/json', body='[]',
                      headers={'access-control-allow-origin': '*', 'content-range': '0-0/0'})
        return
    route.continue_()


def state(pg):
    return pg.evaluate("""() => ({
      url: location.href, path: location.pathname, hash: location.hash, search: location.search,
      view: document.body.getAttribute('data-portal-view') || '',
      wsHidden: document.getElementById('workspaceView') ? document.getElementById('workspaceView').hidden : null,
      gateHidden: document.getElementById('workspaceGate') ? document.getElementById('workspaceGate').hidden : null,
      boardVisible: (function(){ var b = document.getElementById('panel-board'); return !!b && !b.classList.contains('hidden'); })(),
      role: window.HSEAuth ? window.HSEAuth.role() : null,
      badge: ((document.querySelector('[data-hb-role-badge]')||{}).textContent||'').replace(/\\s+/g,' ').trim(),
      badgeTitle: (document.querySelector('[data-hb-role-badge]')||{}).title || ''
    })""")


def run(width, height, tag):
    del CHECKS[:]
    CAPTURED['redirect_to'].clear()
    httpd, base = serve()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = browser.new_context(viewport={'width': width, 'height': height},
                                  is_mobile=(width < 500), has_touch=(width < 500))
        page = ctx.new_page()
        page.route('**/brvimcswnwizbmipukpe.supabase.co/**', handler)
        errs = []

        def on_err(m):
            txt = str(m)
            if 'favicon' in txt or 'Failed to load resource' in txt or '404' in txt:
                return
            errs.append(txt)
        page.on('pageerror', on_err)
        page.on('console', lambda m: on_err('console:' + m.type + ':' + m.text) if m.type == 'error' else None)
        page.on('response', lambda r: CAPTURED['http_errors'].append('%s %s' % (r.status, r.url.split('?')[0]))
                if r.status >= 400 and 'supabase.co' not in r.url else None)

        def guest_workspace(path='/#workspace'):
            page.goto(base + '/index.html', wait_until='domcontentloaded')
            page.evaluate("() => { try { localStorage.clear(); sessionStorage.clear(); } catch(e){} }")
            page.goto('about:blank')
            page.goto(base + path, wait_until='networkidle')
            page.wait_for_function('window.HU && window.HB && window.HSEAuth', timeout=20000)
            page.wait_for_timeout(1000)

        # ① 게이트 → 이메일/비밀번호 로그인
        guest_workspace()
        s = state(page)
        check('[%s] ① 게스트 #workspace → 게이트' % tag, s['view'] == 'workspace' and s['gateHidden'] is False,
              json.dumps(s, ensure_ascii=False))
        page.evaluate("HU.openWsAuth()")
        page.wait_for_timeout(400)
        page.fill('#hauthEmail', 'stub@example.com')
        page.fill('#hauthPass', 'abcdef')
        page.click('#hauthSubmit')
        page.wait_for_timeout(2800)
        s = state(page)
        check('[%s] ① 이메일 로그인 → 작업공간 유지' % tag,
              s['view'] == 'workspace' and s['wsHidden'] is False and s['role'] == 'member' and s['hash'] == '#workspace',
              json.dumps(s, ensure_ascii=False))
        check('[%s] ① 헤더가 계정(스텁회원·정회원)으로 표시' % tag, '스텁회원' in s['badge'], s['badge'])
        page.screenshot(path=os.path.join(OUT, '01-password-login-%s.png' % tag))

        # ② 카카오(implicit) 복귀
        guest_workspace()
        page.evaluate("HSEAuth.kakao()")
        page.wait_for_timeout(900)
        oauth_redirect = CAPTURED['redirect_to'].get('oauth', '')
        check('[%s] ② 카카오 redirectTo 에 ?rtn=workspace 실림' % tag, 'rtn=workspace' in oauth_redirect, oauth_redirect)
        page.goto('about:blank')
        page.goto(base + '/index.html#' + TOKEN_HASH, wait_until='domcontentloaded')
        page.wait_for_timeout(3500)
        s = state(page)
        check('[%s] ② 카카오 복귀 → 작업공간' % tag,
              s['view'] == 'workspace' and s['wsHidden'] is False and s['role'] == 'member',
              json.dumps(s, ensure_ascii=False))
        page.screenshot(path=os.path.join(OUT, '02-oauth-return-%s.png' % tag))

        # ④ 복귀 후 새로고침
        page.reload(wait_until='networkidle')
        page.wait_for_function('window.HU && window.HB', timeout=20000)
        page.wait_for_timeout(1600)
        s = state(page)
        check('[%s] ④ 복귀 후 새로고침 → 작업공간 + 계정 표시' % tag,
              s['view'] == 'workspace' and s['wsHidden'] is False and '스텁회원' in s['badge'],
              json.dumps(s, ensure_ascii=False))

        # ③ PKCE(?code=) 복귀
        guest_workspace()
        page.evaluate("""() => { sessionStorage.setItem('hsehub.returnUrl.v1','/#workspace');
                                   localStorage.setItem('hsehub.returnUrl.v1','/#workspace'); }""")
        page.goto('about:blank')
        page.goto(base + '/?code=stub-code-1234', wait_until='domcontentloaded')
        page.wait_for_timeout(3500)
        s = state(page)
        check('[%s] ③ ?code=(PKCE) 복귀 → 작업공간' % tag, s['view'] == 'workspace' and s['wsHidden'] is False,
              json.dumps(s, ensure_ascii=False))
        page.screenshot(path=os.path.join(OUT, '03-pkce-return-%s.png' % tag))

        # ⑤ 저장소가 빈 브라우저에서 매직링크 복귀 (redirectTo 의 ?rtn= 로 복귀)
        guest_workspace()
        page.evaluate("""() => { var e = document.getElementById('hauthEmail');
                                  HSEAuth.open('login'); document.getElementById('hauthEmail').value = 'stub@example.com'; }""")
        page.wait_for_timeout(300)
        page.evaluate("HSEAuth.magic()")
        page.wait_for_timeout(800)
        magic_redirect = CAPTURED['redirect_to'].get('magic', '')
        check('[%s] ⑤ 매직링크 redirectTo 에 ?rtn=workspace 실림' % tag, 'rtn=workspace' in magic_redirect, magic_redirect)
        # 다른 브라우저에서 링크를 연 상황 — 저장소를 비우고, Supabase 가 돌려보내는 주소 그대로 연다
        page.evaluate("() => { try { localStorage.clear(); sessionStorage.clear(); } catch(e){} }")
        page.goto('about:blank')
        ret_url = (base + '/?rtn=workspace#' + TOKEN_HASH) if 'rtn=workspace' in magic_redirect else (base + '/index.html#' + TOKEN_HASH)
        page.goto(ret_url, wait_until='domcontentloaded')
        page.wait_for_timeout(3500)
        s = state(page)
        check('[%s] ⑤ 저장소 없는 매직링크 복귀 → 작업공간(수정 전엔 포털 홈)' % tag,
              s['view'] == 'workspace' and s['wsHidden'] is False, json.dumps(s, ensure_ascii=False))
        page.screenshot(path=os.path.join(OUT, '04-magiclink-no-storage-%s.png' % tag))

        # ⑤-b 저장소가 빈 브라우저 + 카카오 복귀(redirectTo 의 ?rtn=)
        guest_workspace()
        page.evaluate("() => { try { localStorage.clear(); sessionStorage.clear(); } catch(e){} }")
        page.goto('about:blank')
        page.goto((base + '/?rtn=workspace#' + TOKEN_HASH) if 'rtn=workspace' in oauth_redirect
                  else (base + '/index.html#' + TOKEN_HASH), wait_until='domcontentloaded')
        page.wait_for_timeout(3500)
        s = state(page)
        check('[%s] ⑤-b ?rtn= 주소로 카카오 복귀 → 작업공간' % tag, s['view'] == 'workspace' and s['wsHidden'] is False,
              json.dumps(s, ensure_ascii=False))

        # ⑥ 링크 만료(#error=) → 포털 홈이 아니라 작업공간 안내 카드
        guest_workspace()
        page.evaluate("""() => { sessionStorage.setItem('hsehub.returnUrl.v1','/#workspace');
                                   localStorage.setItem('hsehub.returnUrl.v1','/#workspace'); }""")
        page.goto('about:blank')
        page.goto(base + '/index.html#' + ERROR_HASH, wait_until='domcontentloaded')
        page.wait_for_timeout(2500)
        s = state(page)
        check('[%s] ⑥ 링크 만료 복귀 → 작업공간 안내 카드로 복귀' % tag,
              s['view'] == 'workspace' and s['gateHidden'] is False, json.dumps(s, ensure_ascii=False))
        page.screenshot(path=os.path.join(OUT, '05-error-return-%s.png' % tag))

        # ⑦ 포털(첫 화면)에서 로그인 → 포털 홈 유지 (회귀 없음)
        page.goto(base + '/index.html', wait_until='domcontentloaded')
        page.evaluate("() => { try { localStorage.clear(); sessionStorage.clear(); } catch(e){} }")
        page.goto('about:blank')
        page.goto(base + '/', wait_until='networkidle')
        page.wait_for_function('window.HU && window.HSEAuth', timeout=20000)
        page.wait_for_timeout(800)
        page.evaluate("HSEAuth.open('login')")
        page.wait_for_timeout(300)
        page.fill('#hauthEmail', 'stub@example.com')
        page.fill('#hauthPass', 'abcdef')
        page.click('#hauthSubmit')
        page.wait_for_timeout(2500)
        s = state(page)
        check('[%s] ⑦ 포털에서 로그인 → 포털 유지·게시판 튕김 없음' % tag,
              s['view'] in ('', 'portal') and not s['boardVisible'] and s['role'] == 'member',
              json.dumps(s, ensure_ascii=False))
        # 포털 홈에서 카카오 로그인 주소는 예전 그대로(rtn 없음)
        page.evaluate("() => { HSEAuth.takeReturnUrl(); }")
        rt = page.evaluate("() => HSEAuth.redirectTo()")
        check('[%s] ⑦ 포털 홈의 redirectTo 는 기존과 동일(/?rtn 없음)' % tag, rt.endswith('/'), rt)

        # ⑨ 회원 등급이 늦게 도착 — '확인 중' 상태를 거쳐 작업공간이 열리고, 포털로 나가지 않음
        guest_workspace()
        before = state(page)
        check('[%s] ⑨ 게스트 상태에서 작업공간 안내 카드' % tag,
              before['view'] == 'workspace' and before['gateHidden'] is False, json.dumps(before, ensure_ascii=False))
        # 게스트 → (로그인·등급 확인이 끝난 뒤) 세션 주입 — 실제 로그인과 같은 hse:role 경로
        page.evaluate("""() => HSEAuth.testSession({ user: { id: 'stub-late', email: 'stub@example.com',
                             user_metadata: { name: '스텁회원' } } }, 'member')""")
        page.wait_for_timeout(900)
        late = state(page)
        check('[%s] ⑨ 등급이 늦게 와도 작업공간이 열림(포털 이동 없음)' % tag,
              late['view'] == 'workspace' and late['wsHidden'] is False and late['role'] == 'member'
              and late['hash'] == '#workspace', json.dumps(late, ensure_ascii=False))
        page.screenshot(path=os.path.join(OUT, '07-late-role-%s.png' % tag))

        check('[%s] ⑧ JS 오류 0건' % tag, not errs, '; '.join(errs[:3]))
        bad = [e for e in CAPTURED['http_errors'] if 'hseData.json' not in e and 'favicon' not in e
               and '/api/' not in e]
        check('[%s] ⑧ HTTP 4xx/5xx 0건' % tag, not bad, '; '.join(bad[:3]))
        page.screenshot(path=os.path.join(OUT, '06-portal-login-%s.png' % tag))
        ctx.close()
        browser.close()
    httpd.shutdown()
    ok = sum(1 for c in CHECKS if c['ok'])
    with open(os.path.join(OUT, 'result-%s.json' % tag), 'w', encoding='utf-8') as f:
        json.dump({'viewport': tag, 'checks': CHECKS, 'passed': ok, 'total': len(CHECKS),
                   'redirect_to': dict(CAPTURED['redirect_to'])}, f, ensure_ascii=False, indent=2)
    print('\n[%s] %d/%d passed\n' % (tag, ok, len(CHECKS)))
    return ok, len(CHECKS)


def main():
    total_ok = total = 0
    if ONLY in ('all', 'pc'):
        o, n = run(1440, 900, 'pc')
        total_ok += o
        total += n
    if ONLY in ('all', 'mobile'):
        o, n = run(390, 844, 'mobile')
        total_ok += o
        total += n
    print('TOTAL %d/%d passed' % (total_ok, total))
    sys.exit(0 if total_ok == total else 1)


if __name__ == '__main__':
    main()
