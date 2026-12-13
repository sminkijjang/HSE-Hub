#!/usr/bin/env python3
"""3단계 2단계 — 첫 화면 8개 탭 + 작업공간·관리자 + 하위 3페이지 전수 실측.
   320 / 390 / 768 / 1440px 에서 가로 넘침·요소 잘림·JS 오류를 세고 탭별 스크린샷을 남긴다.
   사용: python3 tests/stage3_tabs.py [--shots]
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('S3T_PORT', '8940'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
OUT = os.path.join(ROOT, 'deliverables', 'pr15-stage3')
SHOTS = os.path.join(OUT, 'shots')
os.makedirs(SHOTS, exist_ok=True)
shots = '--shots' in sys.argv

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}'
TABS = ['briefing', 'recent', 'lessons', 'laws', 'chem', 'calc', 'checklist', 'board', 'workspace']
PAGES = ['edu.html', 'risk.html', 'jsa.html']
WIDTHS = [320, 390, 768, 1440]

CHECK_JS = """
() => {
  const de = document.documentElement;
  const over = de.scrollWidth - de.clientWidth;
  const vw = de.clientWidth;
  const clipped = [];
  // 화면 밖으로 나간 버튼·링크·입력 (보이는 것만)
  document.querySelectorAll('main button, main a[href], main input:not([type=hidden]), main select, main textarea, .uh-header button, .uh-header a').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') return;
    if (r.right > vw + 1 || r.left < -1) clipped.push({t: (el.textContent || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 24), cls: String(el.className).slice(0, 40), l: Math.round(r.left), r: Math.round(r.right)});
  });
  // 글자가 잘린 요소(넘침 숨김 + 실제 폭 초과)
  const cut = [];
  document.querySelectorAll('main h1, main h2, main h3, main .t, main td, main th, main button span').forEach((el) => {
    const cs = getComputedStyle(el);
    if (cs.overflow === 'visible' && cs.textOverflow !== 'ellipsis') return;
    // 의도적으로 2줄 클램프한 제목은 '잘림'이 아니다
    if (cs.webkitLineClamp && cs.webkitLineClamp !== 'none') return;
    if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0 && el.children.length === 0) {
      cut.push({t: el.textContent.trim().slice(0, 30), sw: el.scrollWidth, cw: el.clientWidth});
    }
  });
  return {over, clipped: clipped.slice(0, 6), cut: cut.slice(0, 6)};
}
"""

res = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    for w in WIDTHS:
        h = 900 if w >= 768 else 844
        pg = b.new_page(viewport={'width': w, 'height': h})
        errs = []
        pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
        pg.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' and 'live-news' not in m.text and 'favicon' not in m.text and '404' not in m.text else None)
        pg.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
        pg.wait_for_timeout(900)
        # 로그인 상태 배지(긴 이름)로도 확인
        pg.evaluate("() => HSEAuth && HSEAuth.testSession({user:{id:'stub',email:'s@e.com',user_metadata:{name:'홍길동'}}}, 'member')")
        for tab in TABS:
            if tab == 'workspace':
                pg.evaluate("""() => {
                  const s = HSEAuth.session();
                  if (window.HB) { HB.session = () => s; HB.sessionReady = () => true; HB.role = () => 'member'; HB.roleReady = () => true; }
                  HU.setPortalView('workspace', true); HU.paintWorkspaceAccess();
                }""")
            else:
                pg.evaluate(f"() => {{ HU.setPortalView('portal', true); HU.go('{tab}', true); }}")
            pg.wait_for_timeout(450)
            r = pg.evaluate(CHECK_JS)
            res.append({'page': 'index', 'tab': tab, 'w': w, **r, 'errs': errs[:2]})
            print(f"index#{tab} {w}: over={r['over']} clipped={len(r['clipped'])} cut={len(r['cut'])} errs={len(errs)}")
            if shots:
                pg.screenshot(path=os.path.join(SHOTS, f'tab-{tab}-{w}.png'), full_page=(w < 768))
            errs.clear()
        pg.close()

        for name in PAGES:
            pg = b.new_page(viewport={'width': w, 'height': h})
            errs = []
            pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
            pg.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' and 'live-news' not in m.text and '404' not in m.text else None)
            pg.goto(f'{BASE}/{name}', wait_until='networkidle', timeout=60000)
            pg.wait_for_timeout(800)
            pg.evaluate("() => HSEAuth && HSEAuth.testSession({user:{id:'stub',email:'s@e.com',user_metadata:{name:'홍길동'}}}, 'member')")
            pg.wait_for_timeout(250)
            r = pg.evaluate(CHECK_JS)
            res.append({'page': name, 'tab': 'top', 'w': w, **r, 'errs': errs[:2]})
            print(f"{name} {w}: over={r['over']} clipped={len(r['clipped'])} cut={len(r['cut'])} errs={len(errs)}")
            if shots:
                pg.screenshot(path=os.path.join(SHOTS, f'{name.replace(".html", "")}-{w}-full.png'), full_page=False)
            pg.close()
    b.close()

with open(os.path.join(OUT, 'tabs.json'), 'w') as f:
    json.dump(res, f, ensure_ascii=False, indent=1)
bad = [r for r in res if r['over'] > 0 or r['clipped'] or r['cut'] or r['errs']]
print('\n== ISSUES ==', len(bad))
for r in bad[:20]:
    print(r['page'], r['tab'], r['w'], 'over', r['over'], 'clip', r['clipped'][:2], 'cut', r['cut'][:2], 'err', r['errs'][:1])
sys.exit(1 if bad else 0)
