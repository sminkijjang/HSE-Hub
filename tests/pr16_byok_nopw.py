#!/usr/bin/env python3
"""PR #16 추가 검증 — 개인 API 키(BYOK)·AI 질문 입력란이 브라우저 비밀번호 저장 팝업을 부르지 않는지.

  python3 tests/pr16_byok_nopw.py [--shots]

증상(제보): AI 패널에 질문을 넣고 개인 API 키(type="password")를 저장·전송하면
Edge/Chrome 이 "Save your password? (Username: 최근 개정된 산업안전보건법은? / Password: •••)" 를 띄웠다.
→ 원인은 페이지에 있는 type="password" 입력란. 브라우저 비밀번호 관리자는
   '보이는 password 입력란 + 텍스트 폼 전송'을 로그인으로 본다.

확인 항목
  1) index·jsa·edu·risk — 로그인 모달을 열지 않은 상태에서 보이는 input[type=password] 가 0개
  2) BYOK 모달: #byokKeyInput 은 type=text + -webkit-text-security:disc 로 가려지고, 보기/가리기 토글 동작
  3) BYOK 저장 → localStorage(hse.userApiKey) 저장, 닫으면 값이 화면에 남지 않음
  4) 저장 직후 AI 질문 입력·전송 → 여전히 보이는 password 입력란 0개, 페이지 이동 없음
  5) 어떤 <form> 도 (로그인 모달 밖에서) 아이디/비밀번호 조합을 갖지 않음
  6) 로그인 모달 #hauthModal 의 이메일·비밀번호는 정상 자동완성 유지
결과: deliverables/pr16-verify/report-byok.json
"""
import json
import os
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
    CHECKS.append({'name': name, 'ok': bool(ok), 'detail': str(detail)})
    print(('PASS ' if ok else 'FAIL ') + name + (' — ' + str(detail) if detail else ''))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    handler = functools.partial(Quiet, directory=ROOT)
    httpd = socketserver.ThreadingTCPServer(('127.0.0.1', 0), handler)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, 'http://127.0.0.1:%d' % httpd.server_address[1]


VISIBLE_PW = """() => {
  const vis = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  };
  return Array.from(document.querySelectorAll('input[type="password"]'))
    .filter(vis)
    .map((el) => ({ id: el.id, name: el.getAttribute('name') || '', inLogin: !!(el.closest && el.closest('#hauthModal')) }));
}
"""

FORM_SCAN = """() => {
  return Array.from(document.querySelectorAll('form')).map((f) => ({
    id: f.id || '', action: f.getAttribute('action') || '',
    login: !!(f.closest && f.closest('#hauthModal')) || f.id === 'hauthForm',
    fields: Array.from(f.querySelectorAll('input')).map((i) => ({
      id: i.id, type: i.getAttribute('type') || 'text',
      name: i.getAttribute('name') || '',
      ac: i.getAttribute('autocomplete') || ''
    }))
  }));
}
"""

PAGES = ('index.html', 'jsa.html', 'edu.html', 'risk.html')


def main():
    httpd, base = serve()
    print('server:', base)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 844})

        for page_name in PAGES:
            p = ctx.new_page()
            p.route('**/api/**', lambda route: route.fulfill(status=200, content_type='application/json',
                                                              body='{"ok":true,"answer":"테스트 응답","sources":[]}'))
            errors = []
            p.on('pageerror', lambda e: errors.append(str(e)))
            p.goto(base + '/' + page_name, wait_until='domcontentloaded')
            p.wait_for_timeout(1500)

            # 1) 기본 상태 — 보이는 password 입력란 0
            vis = p.evaluate(VISIBLE_PW)
            check('1) %s — 기본 화면에 보이는 password 입력란 0개' % page_name, len(vis) == 0, vis)

            # 2) BYOK 모달
            opened = p.evaluate("() => { try { HSEBYOK.open(); return true; } catch (e) { return String(e); } }")
            p.wait_for_timeout(500)
            check('2) %s — BYOK 모달 열림' % page_name, opened is True, opened)
            info = p.evaluate("""() => {
              const i = document.getElementById('byokKeyInput');
              if (!i) return null;
              const cs = getComputedStyle(i);
              return { type: i.getAttribute('type'), name: i.getAttribute('name'), ac: i.getAttribute('autocomplete'),
                       lp: i.getAttribute('data-lpignore'), ts: cs.webkitTextSecurity || cs.getPropertyValue('-webkit-text-security') };
            }""")
            check('2) %s — API 키 칸이 type=password 가 아님' % page_name, info and info['type'] == 'text', info)
            check('2) %s — API 키 칸이 점으로 가려짐(-webkit-text-security:disc)' % page_name,
                  info and info['ts'] == 'disc', info and info['ts'])
            vis = p.evaluate(VISIBLE_PW)
            check('2) %s — BYOK 모달을 열어도 보이는 password 입력란 0개' % page_name, len(vis) == 0, vis)

            p.fill('#byokKeyInput', 'AIzaTestKey1234567890')
            p.click('#byokEye')
            p.wait_for_timeout(200)
            shown = p.evaluate("() => { const i = document.getElementById('byokKeyInput'); const cs = getComputedStyle(i); return { type: i.getAttribute('type'), ts: cs.webkitTextSecurity || '', val: i.value }; }")
            check('2) %s — 「보기」 토글이 가림을 풀고 값이 보임' % page_name,
                  shown['ts'] in ('none', ''), shown)
            p.click('#byokEye')
            p.wait_for_timeout(200)
            hidden = p.evaluate("() => { const i = document.getElementById('byokKeyInput'); const cs = getComputedStyle(i); return { ts: cs.webkitTextSecurity || '' }; }")
            check('2) %s — 「가리기」 토글이 다시 가림' % page_name, hidden['ts'] == 'disc', hidden)

            # 3) 저장
            p.click('#byokSave')
            p.wait_for_timeout(1400)
            stored = p.evaluate("() => { try { const s = JSON.parse(localStorage.getItem('hse.userApiKey') || 'null'); return s ? { provider: s.provider, len: (s.apiKey || '').length } : null; } catch (e) { return 'ERR'; } }")
            check('3) %s — 키가 localStorage(hse.userApiKey)에 저장됨' % page_name, isinstance(stored, dict) and stored.get('len', 0) > 8, stored)
            left = p.evaluate("""() => { const o = document.getElementById('byokOverlay'); const i = document.getElementById('byokKeyInput');
              return { overlayOn: !!(o && o.classList.contains('on')), value: i ? i.value : 'n/a' }; }""")
            check('3) %s — 저장 뒤 모달이 닫히고 입력값이 화면에서 지워짐' % page_name,
                  (not left['overlayOn']) and left['value'] == '', left)

            # 4) 저장 직후 AI 질문 입력·전송 — 그때도 password 입력란 0개
            p.evaluate("() => { try { HAI.open(); } catch (e) {} }")
            p.wait_for_timeout(700)
            q = p.query_selector('#hseAgentInput')
            if q:
                q.fill('최근 개정된 산업안전보건법은?')
                before = p.url
                p.click('#hseAgentSend')
                p.wait_for_timeout(1200)
                vis = p.evaluate(VISIBLE_PW)
                after = p.url
                form = p.evaluate("""() => { const i = document.getElementById('hseAgentInput'); const f = i && i.closest('form');
                  return f ? { ac: f.getAttribute('autocomplete'), name: i.getAttribute('name'), type: i.getAttribute('type'), iac: i.getAttribute('autocomplete') } : null; }""")
                check('4) %s — 질문 전송 시 보이는 password 입력란 0개' % page_name, len(vis) == 0, vis)
                check('4) %s — 질문 전송이 페이지를 이동시키지 않음' % page_name, before == after, after)
                check('4) %s — AI 질문 입력란이 자동완성 대상이 아님(autocomplete=off·type=text)' % page_name,
                      form and form['type'] == 'text' and form['iac'] == 'off', form)
            else:
                check('4) %s — AI 패널 질문 입력란 존재' % page_name, False, 'no #hseAgentInput')

            # 5) form 스캔 — 로그인 모달 밖에 아이디/비밀번호 조합 없음
            forms = p.evaluate(FORM_SCAN)
            bad = []
            for f in forms:
                if f['login']:
                    continue
                pws = [x for x in f['fields'] if x['type'] == 'password' or 'password' in (x['ac'] or '')]
                users = [x for x in f['fields'] if x['type'] in ('text', 'email', 'tel')
                         and ('username' in (x['ac'] or '') or x['name'] in ('username', 'email', 'user', 'login', 'id'))]
                if pws or (users and len(f['fields']) > 2 and any('password' in (x['ac'] or '') for x in f['fields'])):
                    bad.append(f)
            check('5) %s — 로그인 모달 밖에 비밀번호/아이디 조합 폼 없음' % page_name, len(bad) == 0, bad)

            # 6) 로그인 모달은 정상 자동완성 유지
            p.evaluate("() => { try { document.getElementById('hauthModal').classList.remove('on'); } catch (e) {} try { HSEAuth.open('login'); } catch (e) {} }")
            p.wait_for_timeout(400)
            login = p.evaluate("""() => { const e = document.getElementById('hauthEmail'), w = document.getElementById('hauthPass');
              return { emailAc: e && e.getAttribute('autocomplete'), passType: w && w.getAttribute('type'), passAc: w && w.getAttribute('autocomplete'),
                       modalOn: !!(document.getElementById('hauthModal') || {}).classList && document.getElementById('hauthModal').classList.contains('on') }; }""")
            check('6) %s — 로그인 모달 이메일은 autocomplete=username' % page_name, login['emailAc'] == 'username', login)
            check('6) %s — 로그인 모달 비밀번호는 type=password·current-password 유지' % page_name,
                  login['passType'] == 'password' and login['passAc'] == 'current-password', login)

            check('%s — JS 예외 없음' % page_name, len(errors) == 0, errors[:3])
            if SHOTS and page_name == 'jsa.html':
                p.evaluate("() => { try { document.getElementById('hauthModal').classList.remove('on'); } catch (e) {} try { HSEBYOK.open(); } catch (e) {} }")
                p.wait_for_timeout(600)
                p.screenshot(path=os.path.join(OUT, 'byok-masked-key-390x844.png'), full_page=False)

            # 정리 — 이 페이지에서 저장한 키 제거
            p.evaluate("() => { try { localStorage.removeItem('hse.userApiKey'); } catch (e) {} }")
            p.close()

        ctx.close()
        browser.close()
    httpd.shutdown()

    passed = sum(1 for c in CHECKS if c['ok'])
    total = len(CHECKS)
    print('\n%d/%d passed' % (passed, total))
    try:
        os.makedirs(OUT, exist_ok=True)
        with open(os.path.join(OUT, 'report-byok.json'), 'w', encoding='utf-8') as f:
            json.dump({'checks': CHECKS, 'passed': passed, 'total': total}, f, ensure_ascii=False, indent=2)
    except OSError as e:
        print('report write skipped:', e)
    sys.exit(0 if passed == total else 1)


if __name__ == '__main__':
    main()
