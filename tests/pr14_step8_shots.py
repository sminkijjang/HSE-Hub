#!/usr/bin/env python3
"""PR #14 Step 8 대표 스크린샷 — 390×844 / 1440×900 실측 화면."""
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = 8851
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
OUT = os.path.join(ROOT, 'deliverables', 'pr14-step8')
os.makedirs(OUT, exist_ok=True)

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.5)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}'

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])

    # 1) 390 — 브리핑 목록(섹션 모드): 머리 정리 + 뒤로 버튼
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(2200)
    pg.evaluate("() => HU.go('briefing')")
    pg.wait_for_timeout(900)
    pg.evaluate("() => window.scrollTo(0, 0)")
    pg.wait_for_timeout(300)
    pg.screenshot(path=os.path.join(OUT, 'briefing-390-top.png'))
    pg.screenshot(path=os.path.join(OUT, 'briefing-390-full.png'), full_page=True)
    print('shot briefing-390-top / full')

    # 2) 1440 — 데스크톱 브리핑 머리 + 툴 줄
    pg2 = b.new_page(viewport={'width': 1440, 'height': 900})
    pg2.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    pg2.wait_for_timeout(2200)
    pg2.screenshot(path=os.path.join(OUT, 'home-1440.png'))
    pg2.evaluate("() => document.getElementById('panel-briefing').scrollIntoView({block:'start'})")
    pg2.wait_for_timeout(600)
    pg2.screenshot(path=os.path.join(OUT, 'briefing-1440.png'))
    pg2.evaluate("() => document.getElementById('portalTail').scrollIntoView({block:'start'})")
    pg2.wait_for_timeout(600)
    pg2.screenshot(path=os.path.join(OUT, 'tools-1440.png'))
    print('shot home-1440 / briefing-1440 / tools-1440')

    # 3) 1440 — 법령 화면의 뒤로 버튼
    pg2.click('.mx-nav a[data-hb-tab="laws"]')
    pg2.wait_for_timeout(900)
    pg2.evaluate("() => window.scrollTo(0, 0)")
    pg2.wait_for_timeout(300)
    pg2.screenshot(path=os.path.join(OUT, 'back-1440-laws.png'))
    print('shot back-1440-laws')

    # 4) edu.html 하위 페이지 뒤로 버튼
    pg3 = b.new_page(viewport={'width': 390, 'height': 844})
    pg3.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    pg3.goto(f'{BASE}/edu.html', wait_until='domcontentloaded', timeout=60000)
    pg3.wait_for_timeout(1800)
    pg3.screenshot(path=os.path.join(OUT, 'back-390-edu.png'))
    print('shot back-390-edu')

    b.close()
