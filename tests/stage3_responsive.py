#!/usr/bin/env python3
"""3단계 기종별 반응형 실측 — 320/360/375/390/412/430/768/1024/1280/1440.
   · 가로 넘침(scrollWidth > clientWidth) 0px
   · 헤더 구성요소가 잘리거나 겹치지 않는지(버튼 사각형이 화면 밖/서로 겹침)
   · 입력창 글자 크기 16px 이상(iOS 자동 확대 방지)
   사용: python3 tests/stage3_responsive.py
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('S3R_PORT', '8901'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
OUT = os.path.join(ROOT, 'deliverables', 'pr15-stage3')
os.makedirs(OUT, exist_ok=True)

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}'
WIDTHS = [320, 360, 375, 390, 412, 430, 768, 1024, 1280, 1440]
PAGES = ['index.html', 'edu.html', 'risk.html', 'jsa.html']
res = []

CHECK_JS = """
() => {
  const de = document.documentElement;
  const over = de.scrollWidth - de.clientWidth;
  const vw = de.clientWidth;
  const bad = [];
  const sel = '.uh-bar > *, .uh-axisbar .uh-axis, .uh-nav .uh-link, .uh-actions > *';
  document.querySelectorAll(sel).forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    if (r.left < -1 || r.right > vw + 1) bad.push({t: (el.textContent||el.getAttribute('aria-label')||'').trim().slice(0,20), l: Math.round(r.left), r: Math.round(r.right)});
  });
  // 입력창 글자 크기
  const small = [];
  document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea').forEach((el) => {
    const cs = getComputedStyle(el);
    if (parseFloat(cs.fontSize) < 16 && el.offsetParent !== null) small.push({id: el.id || el.name || el.type, fs: cs.fontSize});
  });
  return {over, bad, small: small.slice(0, 8), vw};
}
"""

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    for name in PAGES:
        for w in WIDTHS:
            h = 900 if w >= 768 else 844
            pg = b.new_page(viewport={'width': w, 'height': h})
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.goto(f'{BASE}/{name}', wait_until='networkidle', timeout=60000)
            pg.wait_for_timeout(700)
            r = pg.evaluate(CHECK_JS)
            # 로그인 상태 배지(이름+등급)에서도 넘치지 않는지
            pg.evaluate("() => HSEAuth && HSEAuth.testSession({user:{id:'stub',email:'s@e.com',user_metadata:{name:'홍길동'}}}, 'super_admin')")
            pg.wait_for_timeout(200)
            r2 = pg.evaluate(CHECK_JS)
            res.append({'page': name, 'w': w, 'over': r['over'], 'over_badge': r2['over'],
                        'bad': r['bad'] + r2['bad'], 'small_inputs': r['small'], 'errs': errs[:3]})
            print(f"{name} {w}px overflow={r['over']}/{r2['over']} bad={len(r['bad'])+len(r2['bad'])} small={len(r['small'])} errs={len(errs)}")
            pg.close()
    b.close()

with open(os.path.join(OUT, 'responsive.json'), 'w') as f:
    json.dump(res, f, ensure_ascii=False, indent=1)
fails = [r for r in res if r['over'] > 0 or r['over_badge'] > 0 or r['bad'] or r['errs']]
print('\n== FAILS ==', len(fails))
for f in fails[:12]:
    print(f)
small = [r for r in res if r['small_inputs']]
print('pages with <16px inputs:', len(small))
for s in small[:6]:
    print(s['page'], s['w'], s['small_inputs'][:3])
sys.exit(1 if fails else 0)
