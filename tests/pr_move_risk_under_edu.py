#!/usr/bin/env python3
"""2026-12-16 요청 실측 — 위험성평가 메뉴를 「안전보건교육 > 전문화교육」 안으로 옮긴 결과.

  ① 포털(index.html) PC·모바일에서 독립 「위험성평가」 메뉴/링크가 사라졌는지
     — PC 현장 실무 드롭다운 · 모바일 4대 축 시트 · 모바일 드로어 · 첫 화면 교육 패널 · 푸터
  ② edu.html#pro 에서 「전문화교육」 탭이 열리고 맨 앞에 「위험성평가 실무 4과정 · 20모듈」 카드가 있는지
  ③ 그 카드를 누르면 risk.html 로 이어지는지(클릭 동작)
  ④ 콘솔 오류 0건 · 가로 넘침 0px

  사용: python3 tests/pr_move_risk_under_edu.py [--shots]
"""
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('MRU_PORT', '8892'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
shots = '--shots' in sys.argv
outdir = os.path.join(ROOT, 'deliverables', 'pr-move-risk-under-edu')
if shots:
    os.makedirs(outdir, exist_ok=True)

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}'
results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else ' — ' + str(detail)))


def new_page(browser, w, h):
    pg = browser.new_page(viewport={'width': w, 'height': h})
    errs = []
    pg.on('console', lambda m: errs.append(m.type + ': ' + m.text)
          if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    return pg, errs


def shot(pg, name, full=True):
    if not shots:
        return ''
    p = os.path.join(outdir, name + '.png')
    pg.screenshot(path=p, full_page=full)
    return p


RISK_SEL = 'a[href*="risk.html"]'


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])

    # ---------------- ① 포털 PC 1440x900 ----------------
    pg, errs = new_page(b, 1440, 900)
    pg.goto(BASE + '/index.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(1500)
    check('PC index: 독립 위험성평가 링크 0', pg.locator(RISK_SEL).count() == 0,
          pg.locator(RISK_SEL).count())

    pg.click('nav.uh-nav button[data-uh-axis="field"]')
    pg.wait_for_timeout(400)
    panel = pg.locator('#uhPanelField')
    check('PC index: 현장 실무 드롭다운 열림', panel.is_visible())
    check('PC index: 드롭다운에 위험성평가 항목 없음',
          panel.locator('a[data-hb-key="risk"], b', has_text='위험성평가').count() == 0
          and panel.locator('a[data-hb-key="risk"]').count() == 0,
          panel.inner_text().replace('\n', ' / ')[:140])
    check('PC index: 드롭다운에 안전보건교육 유지', '안전보건교육' in panel.inner_text())
    check('PC index: 안전보건교육 설명에 위험성평가 표기',
          '위험성평가' in panel.inner_text(), panel.inner_text().replace('\n', ' / ')[:160])
    shot(pg, 'pc-index-field-dropdown-1440x900', full=False)

    # 첫 화면 교육 패널 — 위험성평가 별도 행이 없어야 한다
    pg.keyboard.press('Escape')
    pg.wait_for_timeout(200)
    edu_panel = pg.locator('.mx-panel', has_text='교육 과정과 전문화교육을 한곳에서')
    check('PC index: 첫 화면 교육 패널 있음', edu_panel.count() >= 1)
    rows = pg.eval_on_selector_all('.mx-panel .mx-path-row', 'els=>els.map(e=>e.textContent.replace(/\\s+/g," ").trim())')
    check('PC index: 교육 패널에 위험성평가 행 없음',
          all('위험성평가 학습' not in r for r in rows), rows)
    check('PC index: 전문화교육으로 가는 CTA', 
          pg.locator('a.mx-btn.ghost[href="edu.html#pro"]').count() == 1)
    check('PC index: 가로 넘침 없음', pg.evaluate('document.documentElement.scrollWidth') <= 1440 + 1,
          pg.evaluate('document.documentElement.scrollWidth'))
    check('PC index: 콘솔 오류 0', not errs, errs[:3])
    shot(pg, 'pc-index-education-panel-1440x900')
    pg.close()

    # ---------------- ① 포털 모바일 390x844 ----------------
    pg, errs = new_page(b, 390, 844)
    pg.goto(BASE + '/index.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(1500)
    check('모바일 index: 독립 위험성평가 링크 0', pg.locator(RISK_SEL).count() == 0)
    pg.click('.uh-axisbar button[data-uh-axis="field"]')
    pg.wait_for_timeout(400)
    sheet = pg.locator('#uhSheetField')
    check('모바일 index: 현장 축 시트 열림', sheet.is_visible())
    check('모바일 index: 시트에 위험성평가 항목 없음', sheet.locator('a[data-hb-key="risk"]').count() == 0,
          sheet.inner_text().replace('\n', ' / ')[:140])
    check('모바일 index: 시트에 안전보건교육 유지', '안전보건교육' in sheet.inner_text())
    shot(pg, 'mobile-index-field-sheet-390x844', full=False)

    pg.keyboard.press('Escape')
    pg.wait_for_timeout(300)
    pg.click('button[data-hb-menu-btn]')
    pg.wait_for_timeout(500)
    drawer = pg.locator('#uhDrawer')
    check('모바일 index: 드로어 열림', drawer.is_visible())
    check('모바일 index: 드로어에 위험성평가 항목 없음',
          drawer.locator('a[data-hb-key="risk"], a[href*="risk.html"]').count() == 0,
          drawer.inner_text().replace('\n', ' / ')[:180])
    check('모바일 index: 드로어에 안전보건교육 유지', '안전보건교육' in drawer.inner_text())
    shot(pg, 'mobile-index-drawer-390x844', full=False)
    check('모바일 index: 가로 넘침 없음', pg.evaluate('document.documentElement.scrollWidth') <= 391,
          pg.evaluate('document.documentElement.scrollWidth'))
    check('모바일 index: 콘솔 오류 0', not errs, errs[:3])
    pg.close()

    # ---------------- ② edu.html#pro — 전문화교육 탭 ----------------
    pg, errs = new_page(b, 1440, 900)
    pg.goto(BASE + '/edu.html#pro', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(2500)
    check('PC edu#pro: 카탈로그 노출', pg.is_visible('#viewCatalog'))
    check('PC edu#pro: 전문화교육 탭 선택', 'on' in (pg.get_attribute('#groupTabs .gtab:nth-child(2)', 'class') or ''),
          pg.get_attribute('#groupTabs .gtab:nth-child(2)', 'class'))
    band = pg.locator('a.risk-band')
    check('PC edu#pro: 위험성평가 진입 카드 있음', band.count() == 1)
    btn_text = band.inner_text().replace('\n', ' ')
    check('PC edu#pro: 카드 제목', '위험성평가 실무' in btn_text and '4과정' in btn_text and '20모듈' in btn_text, btn_text[:120])
    check('PC edu#pro: 카드가 목록 맨 앞', pg.eval_on_selector(
        '#courseGrid', 'e=>!!e.firstElementChild && !!e.firstElementChild.querySelector("a.risk-band")'))
    check('PC edu#pro: 카드 href', band.get_attribute('href') == 'risk.html', band.get_attribute('href'))
    check('PC edu#pro: 실무 심화과정 카드 유지', pg.locator('#courseGrid .card').count() >= 4,
          pg.locator('#courseGrid .card').count())
    check('PC edu#pro: 가로 넘침 없음', pg.evaluate('document.documentElement.scrollWidth') <= 1440 + 1,
          pg.evaluate('document.documentElement.scrollWidth'))
    check('PC edu#pro: 콘솔 오류 0', not errs, errs[:3])
    shot(pg, 'pc-edu-pro-risk-band-1440x900')

    # ③ 클릭 → risk.html
    band.click()
    pg.wait_for_load_state('networkidle', timeout=60000)
    pg.wait_for_timeout(1500)
    check('PC edu#pro: 카드 클릭 → risk.html', pg.url.endswith('/risk.html'), pg.url)
    check('PC edu#pro: risk.html 과정 목록 노출', pg.is_visible('#courseGrid'))
    check('PC risk.html: 위치 표시(전문화교육)', '전문화교육' in pg.inner_text('nav[aria-label="위치"]'),
          pg.inner_text('nav[aria-label="위치"]').replace('\n', ' '))
    check('PC risk.html: 4과정 카드', pg.locator('#courseGrid > *').count() >= 4,
          pg.locator('#courseGrid > *').count())
    check('PC risk.html: 콘솔 오류 0', not errs, errs[:3])
    shot(pg, 'pc-risk-from-edu-1440x900')
    pg.close()

    # ---------------- ② 모바일 390x844 edu#pro ----------------
    pg, errs = new_page(b, 390, 844)
    pg.goto(BASE + '/edu.html#pro', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(2500)
    check('모바일 edu#pro: 진입 카드 있음', pg.locator('a.risk-band').count() == 1)
    check('모바일 edu#pro: 카드 문구', '4과정' in pg.locator('a.risk-band').inner_text())
    check('모바일 edu#pro: 가로 넘침 없음', pg.evaluate('document.documentElement.scrollWidth') <= 391,
          pg.evaluate('document.documentElement.scrollWidth'))
    check('모바일 edu#pro: 콘솔 오류 0', not errs, errs[:3])
    shot(pg, 'mobile-edu-pro-risk-band-390x844')
    pg.locator('a.risk-band').click()
    pg.wait_for_load_state('networkidle', timeout=60000)
    pg.wait_for_timeout(1500)
    check('모바일 edu#pro: 카드 클릭 → risk.html', pg.url.endswith('/risk.html'), pg.url)
    check('모바일 risk.html: 가로 넘침 없음', pg.evaluate('document.documentElement.scrollWidth') <= 391,
          pg.evaluate('document.documentElement.scrollWidth'))
    shot(pg, 'mobile-risk-from-edu-390x844')
    pg.close()

    # ---------------- ④ 법정안전보건교육 탭은 그대로 ----------------
    pg, errs = new_page(b, 1440, 900)
    pg.goto(BASE + '/edu.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(2500)
    check('PC edu 기본: 법정안전보건교육 탭', 'on' in (pg.get_attribute('#groupTabs .gtab:nth-child(1)', 'class') or ''))
    check('PC edu 기본: 진입 카드는 전문화교육에서만',
          pg.locator('a.risk-band').count() == 0)
    check('PC edu 기본: 콘솔 오류 0', not errs, errs[:3])
    pg.close()

    # ---------------- ⑤ 푸터 ----------------
    pg, errs = new_page(b, 1440, 900)
    for page in ('index.html', 'edu.html', 'jsa.html', 'risk.html'):
        pg.goto(BASE + '/' + page, wait_until='networkidle', timeout=90000)
        pg.wait_for_timeout(900)
        n = pg.locator('.hb-footer-nav a[href*="risk"]').count()
        check('푸터 %s: 위험성평가 링크 없음' % page, n == 0, n)
    pg.close()
    b.close()


ok = [r for r in results if r[1]]
print('\n결과: %d/%d 통과' % (len(ok), len(results)))
if shots:
    print('스크린샷:', outdir)
sys.exit(0 if len(ok) == len(results) else 1)
