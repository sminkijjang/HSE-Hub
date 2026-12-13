#!/usr/bin/env python3
"""포털 첫 화면 통합 점검 — 가로 넘침·콘솔 오류·주요 전환을 한 번에 본다.
   사용: python3 tests/portal_ui_check.py [--shots] [--prefix step6]
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('PORTAL_PORT', '8822'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
prefix = sys.argv[sys.argv.index('--prefix') + 1] if '--prefix' in sys.argv else 'step6'
shots = '--shots' in sys.argv
outdir = os.path.join(ROOT, 'browser')

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.5)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}/index.html'
result = {'widths': {}, 'console': [], 'clicks': {}}

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    for w in [320, 360, 390, 768, 1440]:
        pg = b.new_page(viewport={'width': w, 'height': 900 if w >= 768 else 844})
        errs = []
        pg.on('console', lambda m: errs.append(m.type + ': ' + m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
        pg.goto(BASE, wait_until='networkidle', timeout=60000)
        pg.wait_for_timeout(2200)
        m = pg.evaluate("""() => ({
            scrollW: document.documentElement.scrollWidth,
            clientW: document.documentElement.clientWidth,
            bodyScrollW: document.body.scrollWidth,
            cards: document.querySelectorAll('#feedContainer .mx-card, #feedContainer .hb-bcard').length,
            top3: document.querySelectorAll('#mxTop3 li').length,
            works: document.querySelectorAll('#mxRecentList .mx-recent-row').length,
            cols: getComputedStyle(document.getElementById('feedContainer')).gridTemplateColumns,
            kpi: [...document.querySelectorAll('.mx-nums b')].map(x => x.textContent),
            asof: (document.getElementById('mxAsOf')||{}).textContent,
            heroVisible: !!(document.querySelector('.mx-hero') && document.querySelector('.mx-hero').offsetHeight)
        })""")
        m['console'] = errs
        m['overflow'] = m['scrollW'] - m['clientW']
        result['widths'][w] = m
        if errs:
            result['console'] += [f'{w}: ' + e for e in errs]
        if shots:
            pg.screenshot(path=os.path.join(outdir, f'{prefix}-{w}.png'), full_page=(w < 768))
        if w == 1440:
            # 브리핑 → 법령 탭 전환, 홈 묶음 숨김 확인
            pg.evaluate("HU.go('laws')")
            pg.wait_for_timeout(700)
            result['clicks']['laws'] = pg.evaluate("""() => ({
                lawsVisible: !document.getElementById('panel-laws').classList.contains('hidden'),
                tailHidden: getComputedStyle(document.getElementById('portalTail')).display === 'none',
                bodyTab: document.body.getAttribute('data-portal-tab')
            })""")
            pg.evaluate("HU.go('briefing')")
            pg.wait_for_timeout(500)
            # 작업공간 전환
            pg.evaluate("HU.setPortalView('workspace')")
            pg.wait_for_timeout(600)
            result['clicks']['workspace'] = pg.evaluate("""() => ({
                wsHidden: document.getElementById('workspaceView').hidden,
                stats: [...document.querySelectorAll('.mx-stat b')].map(x => x.textContent),
                ddayRows: document.querySelectorAll('#wsDdayList li').length,
                view: document.body.getAttribute('data-portal-view')
            })""")
            pg.evaluate("HU.setPortalView('portal')")
            pg.wait_for_timeout(400)
            # 카드의 HSE AI에게 묻기 → 패널 열림
            pg.evaluate("document.querySelector('#feedContainer [data-ask]').click()")
            pg.wait_for_timeout(900)
            result['clicks']['ask'] = pg.evaluate("""() => ({
                panelOpen: !document.getElementById('hseAgentPanel').classList.contains('hidden'),
                ctx: (document.getElementById('hseAgentCtx')||{}).textContent
            })""")
            pg.evaluate("HAI.close()")
            pg.wait_for_timeout(300)
            pg.screenshot(path=os.path.join(outdir, f'{prefix}-1440-full.png'), full_page=True)
        if w == 390:
            pg.evaluate("HU.go('briefing')")
            pg.wait_for_timeout(600)
            result['clicks']['m_section'] = pg.evaluate("""() => ({
                heroShown: !!(document.querySelector('.mx-hero')||{}).offsetHeight,
                mode: document.documentElement.getAttribute('data-hb-mode')
            })""")
            pg.screenshot(path=os.path.join(outdir, f'{prefix}-390-section.png'), full_page=True)
            pg.evaluate("HU.home()")
            pg.wait_for_timeout(500)
            result['clicks']['m_home'] = pg.evaluate("""() => ({
                heroShown: !!(document.querySelector('.mx-hero')||{}).offsetHeight,
                mode: document.documentElement.getAttribute('data-hb-mode')
            })""")
        pg.close()
    b.close()

print(json.dumps(result, ensure_ascii=False, indent=1))
