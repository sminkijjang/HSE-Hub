#!/usr/bin/env python3
"""iOS 홈 화면(standalone) 전체화면 설정 검증 — edu.html

  python3 tests/ios_standalone_check.py

로컬 정적 서버(tests/local_server.py)를 띄우고 Chromium(390x844)으로 확인한다.

  1) <head> 메타: apple-mobile-web-app-capable / mobile-web-app-capable /
     apple-mobile-web-app-status-bar-style=default / apple-mobile-web-app-title=K-HSE
     (PR #44 @app-identity 공식 이름) — 각 1개(중복 0), viewport-fit=cover 유지
  2) apple-touch-icon 3종(180·192·512, PR #44 @app-identity 블록): 180x180 파일 HTTP 200 · image/png
     (SVG 파비콘은 iOS 홈 아이콘으로 쓰이지 않음)
  3) css/ios-standalone.css: @media (display-mode: standalone) 안에 헤더·A안 플레이어·구형 플레이어의
     env(safe-area-inset-top) 규칙이 실제로 들어 있는지(CSSOM)
  4) 일반 모드 무회귀: 헤더 padding-top 0px, A안 상단바 50px, 콘솔/HTTP 오류 0, 가로 넘침 0px
  5) A안 플레이어 동작: 열기 → 슬라이드 렌더 → 다음 넘김 → 도크·자막 정상
  6) 안전영역 시뮬레이션: 노치 59px·홈 인디케이터 34px를 주입했을 때
     상단바·헤더 내용이 59px 아래에서 시작하고, 도크가 34px 위에서 끝나며, 가로 넘침이 0px인지
     (Chromium은 env(safe-area-inset-*)을 항상 0px로 주므로 같은 선언을 시험용으로 주입해 기하를 확인한다)

결과: deliverables/ios-standalone/report.json (+ screenshots/)
"""
import json
import os
import re
import struct
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('IOS_PORT', '8877'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'deliverables', 'ios-standalone')
SHOTS = os.path.join(OUT, 'screenshots')
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
os.makedirs(SHOTS, exist_ok=True)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = 'http://127.0.0.1:%d' % PORT
EDU = os.path.join(ROOT, 'edu.html')
CHECKS = []


def check(cid, ok, detail):
    CHECKS.append({'id': cid, 'ok': bool(ok), 'detail': detail})
    print(('  ok   ' if ok else '  FAIL') + '  ' + cid + ' — ' + str(detail))


# ---------------------------------------------------------------- 1) 메타 태그
html = open(EDU, encoding='utf-8').read()
head = html.split('</head>')[0]
metas = re.findall(r'<meta\s+name="([^"]+)"\s+content="([^"]*)"', head)
names = [n for n, _ in metas]
want = {
    'apple-mobile-web-app-capable': 'yes',
    'mobile-web-app-capable': 'yes',
    'apple-mobile-web-app-status-bar-style': 'default',
    'apple-mobile-web-app-title': 'K-HSE',
}
for n, v in want.items():
    hits = [c for name, c in metas if name == n]
    check('meta:' + n, len(hits) == 1 and hits[0] == v, {'count': len(hits), 'content': hits[:2], 'want': v})

vp = re.search(r'<meta name="viewport" content="([^"]+)"', head)
check('meta:viewport', bool(vp) and 'viewport-fit=cover' in vp.group(1), vp.group(1) if vp else None)

icons = re.findall(r'<link rel="apple-touch-icon"[^>]*>', head)
icon180 = [i for i in icons if 'sizes="180x180"' in i]
check('link:apple-touch-icon',
      len(icons) == 3 and len(icon180) == 1 and 'href="/assets/app-icons/apple-touch-icon.png"' in icon180[0], icons)

# ---------------------------------------------------------------- 2) 아이콘 파일
icon = os.path.join(ROOT, 'assets', 'app-icons', 'apple-touch-icon.png')
raw = open(icon, 'rb').read() if os.path.exists(icon) else b''
png = raw[:8] == b'\x89PNG\r\n\x1a\n'
wh = struct.unpack('>II', raw[16:24]) if png and len(raw) > 24 else None
check('icon:file', png and wh == (180, 180) and len(raw) < 200 * 1024,
      {'path': 'assets/app-icons/apple-touch-icon.png', 'png': png, 'size': wh, 'bytes': len(raw)})

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

report = {'base': BASE, 'checks': CHECKS}
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=CHROME)
    page = browser.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                            is_mobile=True, has_touch=True)

    console, pageerrors, http_errors, failed = [], [], [], []
    page.on('console', lambda m: console.append({'type': m.type, 'text': m.text}) if m.type == 'error' else None)
    page.on('pageerror', lambda e: pageerrors.append(str(e)))
    page.on('response', lambda r: http_errors.append({'status': r.status, 'url': r.url})
            if r.status >= 400 and r.url.startswith(BASE) else None)
    page.on('requestfailed', lambda r: failed.append({'url': r.url, 'err': r.failure}))

    page.goto(BASE + '/edu.html', wait_until='load')
    page.wait_for_timeout(1200)

    r = page.request.get(BASE + '/assets/app-icons/apple-touch-icon.png')
    check('icon:http', r.status == 200 and r.headers.get('content-type', '').startswith('image/png'),
          {'status': r.status, 'type': r.headers.get('content-type'), 'len': len(r.body())})

    # ------------------------------------------------------------ 3) CSSOM
    cssom = page.evaluate("""() => {
      const out = {sheet: false, media: [], rules: []};
      for (const s of document.styleSheets) {
        if (!s.href || !s.href.includes('ios-standalone')) continue;
        out.sheet = true;
        for (const r of s.cssRules) {
          if (r.type === CSSRule.MEDIA_RULE && r.conditionText.includes('display-mode: standalone')) {
            out.media.push(r.conditionText);
            for (const inner of r.cssRules) {
              out.rules.push({sel: inner.selectorText, css: inner.style.cssText});
            }
          }
        }
      }
      return out;
    }""")
    joined = ' | '.join(x['sel'] + '{' + x['css'] + '}' for x in cssom['rules'])
    top_rules = [x for x in cssom['rules'] if 'safe-area-inset-top' in x['css']]
    check('css:standalone-media', cssom['sheet'] and len(cssom['media']) == 1, cssom['media'])
    check('css:safe-area-top-rules', len(top_rules) >= 3,
          [x['sel'] for x in top_rules])
    check('css:player-top-rule',
          any(x['sel'] == '#viewPlayerA .edu-player' for x in top_rules) and
          any(x['sel'] == '.uh-header' for x in top_rules),
          [x['sel'] for x in top_rules])
    report['cssom'] = cssom

    # ------------------------------------------------------------ 4) 일반 모드 무회귀
    base_geo = page.evaluate("""() => {
      const g = (sel) => { const e = document.querySelector(sel); return e ? e.getBoundingClientRect() : null; };
      const cs = (sel) => getComputedStyle(document.querySelector(sel));
      const v = (sel, prop) => cs(sel).getPropertyValue(prop);
      return {
        headerPadTop: v('.uh-header', 'padding-top'),
        headerRect: g('.uh-header'),
        barRect: g('.uh-bar'),
        docScrollW: document.documentElement.scrollWidth,
        docClientW: document.documentElement.clientWidth,
        bodyScrollW: document.body.scrollWidth,
        playerDisp: v('#viewPlayerA', 'display')
      };
    }""")
    check('base:header-no-pad', base_geo['headerPadTop'] == '0px', base_geo['headerPadTop'])
    check('base:player-hidden', base_geo['playerDisp'] == 'none', base_geo['playerDisp'])
    check('base:no-h-overflow', base_geo['docScrollW'] <= base_geo['docClientW'] + 1,
          {'scrollW': base_geo['docScrollW'], 'clientW': base_geo['docClientW'], 'bodyScrollW': base_geo['bodyScrollW']})
    page.screenshot(path=os.path.join(SHOTS, '01-edu-home-390.png'))

    # ------------------------------------------------------------ 5) A안 플레이어
    page.evaluate("window.EDU_PLANA.open({autoplay:false, slide:1})")
    page.wait_for_selector('body.edu-player-open', timeout=8000)
    page.wait_for_function("""() => {
      const el = document.getElementById('pa-slideInner');
      return el && el.innerText.trim().length > 40;
    }""", timeout=15000)
    page.wait_for_timeout(500)
    if page.query_selector('#pa-btnRotateClose'):
        page.evaluate("document.getElementById('pa-btnRotateClose').click()")

    play = page.evaluate("""() => {
      const q = (s) => document.querySelector(s);
      const r = (s) => { const e = q(s); return e ? e.getBoundingClientRect() : null; };
      return {
        bodyClass: document.body.className,
        playerRect: r('#pa-viewPlayer'),
        topRect: r('#viewPlayerA .edu-p-top'),
        closeRect: r('#pa-btnClose'),
        dockRect: r('.edu-dock'),
        bodyRect: r('#pa-pBody'),
        ctlRect: r('.edu-ctl'),
        dots: document.querySelectorAll('#pa-pDots button').length,
        slideNo: (q('#pa-pSlideNo') || {}).textContent,
        title: (q('#pa-slideInner') || {}).innerText.slice(0, 80),
        hOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        bodyOverflow: (q('#pa-pBody') ? q('#pa-pBody').scrollWidth - q('#pa-pBody').clientWidth : null),
        slideOverflow: (q('#pa-slideInner') ? q('#pa-slideInner').scrollWidth - q('#pa-slideInner').clientWidth : null),
      };
    }""")
    check('player:open', 'edu-player-open' in play['bodyClass'] and play['playerRect']['height'] >= 840,
          {'cls': play['bodyClass'], 'player': 'h=%s' % play['playerRect']['height']})
    check('player:topbar-50', play['topRect']['height'] == 50 and play['topRect']['top'] == 0,
          {'h': play['topRect']['height'], 'top': play['topRect']['top']})
    check('player:slide-rendered', play['dots'] > 1 and len(play['title']) > 10,
          {'dots': play['dots'], 'slideNo': play['slideNo'], 'title': play['title']})
    check('player:no-h-overflow', play['hOverflow'] <= 1 and (play['bodyOverflow'] or 0) <= 1 and (play['slideOverflow'] or 0) <= 1,
          {'doc': play['hOverflow'], 'body': play['bodyOverflow'], 'slide': play['slideOverflow']})
    page.screenshot(path=os.path.join(SHOTS, '02-player-390.png'))

    before = page.evaluate("document.getElementById('pa-pSlideNo').textContent")
    page.evaluate("document.getElementById('pa-btnNextSlide').click()")
    page.wait_for_timeout(700)
    after = page.evaluate("document.getElementById('pa-pSlideNo').textContent")
    check('player:next-slide', before != after, {'before': before, 'after': after})

    # ------------------------------------------------------------ 6) 안전영역 시뮬레이션(노치 59 · 인디케이터 34)
    page.evaluate("""() => {
      const st = document.createElement('style');
      st.id = 'ios-inset-sim';
      st.textContent = '.uh-header{padding-top:59px !important}' +
                       '#viewPlayerA .edu-player{padding-top:59px !important}';
      document.head.appendChild(st);
      document.body.style.setProperty('--bottom-padding', '34px');
    }""")
    page.wait_for_timeout(400)
    sim = page.evaluate("""() => {
      const r = (s) => { const e = document.querySelector(s); return e ? e.getBoundingClientRect() : null; };
      return {
        topRect: r('#viewPlayerA .edu-p-top'),
        closeRect: r('#pa-btnClose'),
        dockRect: r('.edu-dock'),
        ctlRect: r('.edu-ctl'),
        bodyRect: r('#pa-pBody'),
        dockPadBottom: getComputedStyle(document.querySelector('.edu-dock')).paddingBottom,
        hOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        slideOverflow: (() => { const e = document.querySelector('#pa-slideInner');
          return e ? e.scrollWidth - e.clientWidth : null; })(),
      };
    }""")
    check('sim:topbar-below-notch', sim['topRect']['top'] >= 59 and sim['closeRect']['top'] >= 59,
          {'top': sim['topRect']['top'], 'closeTop': sim['closeRect']['top']})
    check('sim:controls-above-indicator', round(sim['ctlRect']['bottom']) <= 844 - 34 + 1
          and sim['dockPadBottom'] == '34px',
          {'ctlBottom': sim['ctlRect']['bottom'], 'dockPadBottom': sim['dockPadBottom'], 'dockBottom': sim['dockRect']['bottom']})
    check('sim:content-not-clipped', sim['bodyRect']['height'] > 300 and sim['ctlRect']['height'] > 40,
          {'bodyH': sim['bodyRect']['height'], 'ctlH': sim['ctlRect']['height']})
    check('sim:no-h-overflow', sim['hOverflow'] <= 1 and (sim['slideOverflow'] or 0) <= 1,
          {'doc': sim['hOverflow'], 'slide': sim['slideOverflow']})

    # 시뮬레이션 화면: 실제 기기에서는 위 59px 자리에 iOS 상태 표시줄이 온다(표시용 어둡게 덮음)
    page.evaluate("""() => {
      const o = document.createElement('div');
      o.id = 'notch-sim-overlay';
      o.style.cssText = 'position:fixed;left:0;right:0;top:0;height:59px;z-index:99999;' +
        'background:rgba(15,23,42,.92);color:#fff;font:700 12px/59px -apple-system,sans-serif;' +
        'text-align:center;letter-spacing:.02em';
      o.textContent = '상태 표시줄·노치 59px (시뮬레이션)';
      document.body.appendChild(o);
    }""")
    page.screenshot(path=os.path.join(SHOTS, '03-player-notch-sim-390.png'))

    # 시뮬레이션 상태에서 페이지(플레이어 닫힘) 헤더도 확인
    page.evaluate("window.EDU_PLANA.close()")
    page.wait_for_timeout(500)
    head_sim = page.evaluate("""() => {
      const r = (s) => { const e = document.querySelector(s); return e ? e.getBoundingClientRect() : null; };
      return {header: r('.uh-header'), bar: r('.uh-bar'),
              pad: getComputedStyle(document.querySelector('.uh-header')).paddingTop,
              hOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth};
    }""")
    check('sim:header-below-notch', head_sim['bar']['top'] >= 59 and head_sim['pad'] == '59px',
          {'barTop': head_sim['bar']['top'], 'pad': head_sim['pad']})
    check('sim:header-no-h-overflow', head_sim['hOverflow'] <= 1, head_sim['hOverflow'])
    page.screenshot(path=os.path.join(SHOTS, '04-edu-home-notch-sim-390.png'))
    page.evaluate("document.getElementById('notch-sim-overlay').remove();"
                  "document.getElementById('ios-inset-sim').remove();")

    # ------------------------------------------------------------ 오류 집계
    check('net:console-errors', len(console) == 0, console[:5])
    check('net:page-errors', len(pageerrors) == 0, pageerrors[:5])
    check('net:http-errors-local', len(http_errors) == 0, http_errors[:5])
    external_failed = [f for f in failed if not f['url'].startswith(BASE)]
    report['external_request_failures'] = external_failed[:10]
    report['play'] = play
    report['sim'] = sim
    report['head_sim'] = head_sim

    browser.close()

report['checks'] = CHECKS
report['summary'] = {'total': len(CHECKS), 'failed': [c['id'] for c in CHECKS if not c['ok']]}
with open(os.path.join(OUT, 'report.json'), 'w', encoding='utf-8') as f:
    json.dump(report, f, ensure_ascii=False, indent=2)
passed = len(CHECKS) - len(report['summary']['failed'])
print('\n%d/%d 통과 · 실패: %s' % (passed, len(CHECKS), report['summary']['failed'] or '없음'))
print('report:', os.path.join(OUT, 'report.json'))
sys.exit(0 if not report['summary']['failed'] else 1)
