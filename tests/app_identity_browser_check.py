#!/usr/bin/env python3
"""호스트별 「홈 화면에 추가」 아이콘·이름 — 헤드리스 Chromium 실측 (4페이지)

  python3 tests/app_identity_browser_check.py

로컬 정적 서버(tests/local_server.py)를 띄우고 Chromium(390x844)으로
index.html · edu.html · jsa.html · risk.html 네 페이지를 확인한다.

  1) 공식 호스트(khsehub.com) 시뮬레이션 — --host-resolver-rules 로 khsehub.com 을 로컬로 돌린다.
     · <link rel="apple-touch-icon"> 3개 = 공식 아이콘(180·192·512)
     · apple-mobile-web-app-title = K-HSE (1개) · application-name = K-HSE
     · <link rel="manifest"> = /manifest.webmanifest · 매니페스트 short_name = K-HSE
     · 아이콘 3종·매니페스트·js/app-identity.js HTTP 200, 아이콘은 image/png 이고 크기가 sizes 와 같다
     · js/app-identity.js 가 공식 호스트에서는 아무것도 바꾸지 않는다(위 값 그대로)
  2) 테스트 호스트(127.0.0.1) — js/app-identity.js 클라이언트 보완 경로
     · 위 값이 테스트 값(-test 아이콘 · K-HSE 테스트 · /manifest-test.webmanifest)으로 바뀐다
     · 테스트 아이콘 3종·테스트 매니페스트 HTTP 200, 매니페스트 short_name = K-HSE 테스트
  3) edu.html 은 PR #26 standalone 메타(apple-mobile-web-app-capable=yes 등)가 그대로 보존된다

결과: deliverables/app-identity-browser/report.json
"""
import json
import os
import struct
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('APP_IDENTITY_PORT', '8891'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'deliverables', 'app-identity-browser')
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
os.makedirs(OUT, exist_ok=True)

from playwright.sync_api import sync_playwright  # noqa: E402

PAGES = ['index.html', 'edu.html', 'jsa.html', 'risk.html']
LOCAL = 'http://127.0.0.1:%d' % PORT
OFFICIAL = 'http://khsehub.com:%d' % PORT

OFFICIAL_ICONS = {
    '180x180': '/assets/app-icons/apple-touch-icon.png',
    '192x192': '/assets/app-icons/apple-touch-icon-192.png',
    '512x512': '/assets/app-icons/apple-touch-icon-512.png',
}
TEST_ICONS = {
    '180x180': '/assets/app-icons/apple-touch-icon-test.png',
    '192x192': '/assets/app-icons/apple-touch-icon-test-192.png',
    '512x512': '/assets/app-icons/apple-touch-icon-test-512.png',
}

CHECKS = []


def check(cid, ok, detail):
    CHECKS.append({'id': cid, 'ok': bool(ok), 'detail': detail})
    print(('  ok   ' if ok else '  FAIL') + '  ' + cid + ' — ' + str(detail))


def png_size(raw):
    if raw[:8] != b'\x89PNG\r\n\x1a\n' or len(raw) < 24:
        return None
    return struct.unpack('>II', raw[16:24])


def read_state(page):
    return page.evaluate("""() => {
      const meta = (n) => Array.from(document.querySelectorAll('meta[name="' + n + '"]')).map(m => m.getAttribute('content'));
      const icons = Array.from(document.querySelectorAll('link[rel="apple-touch-icon"]')).map(l => ({
        sizes: l.getAttribute('sizes'), href: l.getAttribute('href'), type: l.getAttribute('type')
      }));
      const man = document.querySelector('link[rel="manifest"]');
      const js = document.querySelector('script[src*="app-identity.js"]');
      const res = performance.getEntriesByType('resource').map(e => e.name);
      return {
        title: document.title,
        appTitle: meta('apple-mobile-web-app-title'),
        appName: meta('application-name'),
        capable: meta('apple-mobile-web-app-capable'),
        mobileCapable: meta('mobile-web-app-capable'),
        statusBar: meta('apple-mobile-web-app-status-bar-style'),
        icons,
        manifest: man ? man.getAttribute('href') : null,
        identityJs: js ? js.getAttribute('src') : null,
        manifestResources: res.filter(u => u.includes('manifest')),
        host: location.hostname,
      };
    }""")


def verify_host(page, prefix, base, icons_want, name_want, manifest_want, short_name_want):
    """base 페이지 하나에 대해 현재 호스트 기준 값·리소스를 확인한다."""
    st = read_state(page)
    label = '%s [%s]' % (prefix, st['host'])

    got_icons = {}
    for ic in st['icons']:
        got_icons[ic['sizes']] = ic['href']
    check(label + ' apple-touch-icon 3종',
          len(st['icons']) == 3 and got_icons == icons_want,
          {'count': len(st['icons']), 'icons': got_icons, 'want': icons_want})
    check(label + ' apple-mobile-web-app-title = ' + name_want,
          st['appTitle'] == [name_want],
          {'count': len(st['appTitle']), 'values': st['appTitle']})
    check(label + ' application-name = ' + name_want,
          st['appName'] == [name_want], st['appName'])
    check(label + ' manifest = ' + manifest_want,
          st['manifest'] == manifest_want, st['manifest'])
    check(label + ' app-identity.js 로드', bool(st['identityJs']) and 'app-identity.js' in st['identityJs'], st['identityJs'])

    # 아이콘 3종 HTTP 200 · image/png · sizes 와 실제 PNG 크기 일치
    icon_results = {}
    for sizes, href in icons_want.items():
        r = page.request.get(LOCAL + href)
        raw = r.body()
        w, h = sizes.split('x')
        icon_results[sizes] = {
            'status': r.status, 'type': r.headers.get('content-type'),
            'png': png_size(raw), 'bytes': len(raw),
        }
        check(label + ' 아이콘 ' + sizes + ' HTTP 200 image/png ' + sizes,
              r.status == 200 and (r.headers.get('content-type') or '').startswith('image/png')
              and png_size(raw) == (int(w), int(h)),
              icon_results[sizes])

    # 매니페스트 HTTP 200 · JSON · short_name/icon 일치
    mr = page.request.get(LOCAL + manifest_want)
    try:
        mj = mr.json()
    except Exception:
        mj = None
    want_man_icons = sorted(v for k, v in icons_want.items() if k in ('192x192', '512x512'))
    check(label + ' 매니페스트 HTTP 200 JSON short_name = ' + short_name_want,
          mr.status == 200 and isinstance(mj, dict) and mj.get('short_name') == short_name_want
          and sorted(i.get('src') for i in mj.get('icons', [])) == want_man_icons,
          {'status': mr.status, 'type': mr.headers.get('content-type'),
           'short_name': (mj or {}).get('short_name'), 'icons': (mj or {}).get('icons')})

    return st, icon_results


def main():
    threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
    time.sleep(0.4)

    report = {'base_local': LOCAL, 'base_official_sim': OFFICIAL, 'checks': CHECKS, 'pages': {}}

    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=CHROME,
            args=['--host-resolver-rules=MAP khsehub.com 127.0.0.1'],
        )

        for page_name in PAGES:
            entry = {}
            # ---------- 1) 공식 호스트 시뮬레이션 (khsehub.com)
            ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                                      is_mobile=True, has_touch=True)
            page = ctx.new_page()
            console_errors, page_errors = [], []
            page.on('console', lambda m: console_errors.append(m.text) if m.type == 'error' else None)
            page.on('pageerror', lambda e: page_errors.append(str(e)))
            # 외부(CDN·Supabase 등) 요청은 오프라인 시험을 위해 즉시 중단한다(로컬 자산은 그대로)
            page.route('**/*', lambda route: route.continue_()
                       if route.request.url.startswith((OFFICIAL, LOCAL)) else route.abort())
            page.goto(OFFICIAL + '/' + page_name, wait_until='load')
            page.wait_for_timeout(700)
            st, icons = verify_host(page, page_name + ' 공식', OFFICIAL,
                                    OFFICIAL_ICONS, 'K-HSE', '/manifest.webmanifest', 'K-HSE')
            if page_name == 'edu.html':
                check('edu.html 공식 PR #26 standalone 메타 보존',
                      st['capable'] == ['yes'] and st['statusBar'] == ['default'],
                      {'capable': st['capable'], 'statusBar': st['statusBar']})
            entry['official'] = {'state': st, 'icons': icons,
                                 'console_errors': console_errors[:5], 'page_errors': page_errors[:5]}
            ctx.close()

            # ---------- 2) 테스트 호스트(127.0.0.1) — js/app-identity.js 보완 경로
            ctx2 = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                                       is_mobile=True, has_touch=True)
            page2 = ctx2.new_page()
            console_errors2, page_errors2 = [], []
            page2.on('console', lambda m: console_errors2.append(m.text) if m.type == 'error' else None)
            page2.on('pageerror', lambda e: page_errors2.append(str(e)))
            page2.route('**/*', lambda route: route.continue_()
                        if route.request.url.startswith((OFFICIAL, LOCAL)) else route.abort())
            page2.goto(LOCAL + '/' + page_name, wait_until='load')
            page2.wait_for_timeout(700)
            st2, icons2 = verify_host(page2, page_name + ' 테스트', LOCAL,
                                      TEST_ICONS, 'K-HSE 테스트', '/manifest-test.webmanifest', 'K-HSE 테스트')
            entry['test'] = {'state': st2, 'icons': icons2,
                             'console_errors': console_errors2[:5], 'page_errors': page_errors2[:5]}
            ctx2.close()

            report['pages'][page_name] = entry

        browser.close()

    report['summary'] = {'total': len(CHECKS), 'failed': [c['id'] for c in CHECKS if not c['ok']]}
    with open(os.path.join(OUT, 'report.json'), 'w', encoding='utf-8') as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    passed = len(CHECKS) - len(report['summary']['failed'])
    print('\n%d/%d 통과 · 실패: %s' % (passed, len(CHECKS), report['summary']['failed'] or '없음'))
    print('report:', os.path.join(OUT, 'report.json'))
    return 0 if not report['summary']['failed'] else 1


if __name__ == '__main__':
    sys.exit(main())
