#!/usr/bin/env python3
"""공식 도메인 게이트 — 패널 단위 확대 스크린샷(첫 화면 교육 패널·헤더 드롭다운·내 작업실 탭).

  사용: python3 tests/coming_soon_detail_shots.py
"""
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('CSD_PORT', '8875'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
OUT = os.path.join(ROOT, 'deliverables', 'pr-coming-soon', 'shots')
os.makedirs(OUT, exist_ok=True)

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright  # noqa: E402

WS_FAKE = """() => {
  const s = { user: { id: 'cs-test', email: 'cs@example.com' } };
  const patch = (o) => { if (!o) return; o.session = () => s; o.sessionReady = () => true;
    o.role = () => 'member'; o.roleReady = () => true; o.roleText = () => '정회원'; };
  patch(window.HSEAuth); patch(window.HB);
  if (window.HU && HU.setPortalView) HU.setPortalView('workspace');
  return true;
}"""

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME,
                          args=['--no-sandbox', '--host-resolver-rules=MAP khsehub.com 127.0.0.1'])
    pg = b.new_page(viewport={'width': 1440, 'height': 900})
    pg.goto(f'http://khsehub.com:{PORT}/index.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(1500)

    el = pg.locator('.mx-core .mx-panel').nth(1)
    el.scroll_into_view_if_needed()
    pg.wait_for_timeout(400)
    el.screenshot(path=os.path.join(OUT, 'official-index-edu-panel.png'))

    pg.evaluate('window.scrollTo(0,0)')
    pg.wait_for_timeout(300)
    pg.click('.uh-link[data-uh-axis="field"]')
    pg.wait_for_timeout(400)
    pg.locator('#uhPanelField').screenshot(path=os.path.join(OUT, 'official-nav-field-panel.png'))

    pg.evaluate(WS_FAKE)
    pg.wait_for_timeout(1000)
    pg.click('#wsTabClass')
    pg.wait_for_timeout(600)
    pg.locator('#wsPanelClass').screenshot(path=os.path.join(OUT, 'official-ws-class-panel.png'))
    pg.click('#wsTabHome')
    pg.wait_for_timeout(500)
    pg.locator('#wsPanelHome').screenshot(path=os.path.join(OUT, 'official-ws-home-panel.png'))
    b.close()

print('detail shots:', OUT)
