#!/usr/bin/env python3
"""공식 도메인(khsehub.com) 「준비 중」 게이트 실측 — js/coming-soon.js

  · 호스트 판별은 location.hostname 만 본다(쿼리·헤더 플래그 없음).
  · 공식 도메인 검증은 Chromium `--host-resolver-rules` 로 khsehub.com / www.khsehub.com 을
    로컬 정적 서버(127.0.0.1)로 매핑해 실제 호스트명 그대로 확인한다.

  사용: python3 tests/coming_soon_check.py [--shots]
"""
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

WS_FAKE = """() => {
  const s = { user: { id: 'cs-test', email: 'cs@example.com', user_metadata: { name: '테스트' } } };
  const patch = (o) => { if (!o) return; o.session = () => s; o.sessionReady = () => true;
    o.role = () => 'member'; o.roleReady = () => true; o.roleText = () => '정회원'; };
  patch(window.HSEAuth); patch(window.HB);
  if (window.HU && HU.setPortalView) HU.setPortalView('workspace');
  return true;
}"""

PORT = int(os.environ.get('CS_PORT', '8871'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
shots = '--shots' in sys.argv
outdir = os.path.join(ROOT, 'deliverables', 'pr-coming-soon', 'shots')
if shots:
    os.makedirs(outdir, exist_ok=True)

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright  # noqa: E402

LOCAL = f'http://127.0.0.1:{PORT}'
OFFICIAL = f'http://khsehub.com:{PORT}'
WWW = f'http://www.khsehub.com:{PORT}'
HOSTMAP = '--host-resolver-rules=MAP khsehub.com 127.0.0.1,MAP www.khsehub.com 127.0.0.1'

results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else ' — ' + str(detail)))


def new_page(browser, w, h):
    """콘솔 오류와 4xx 응답을 따로 모은다.
       정적 테스트 서버에는 Vercel 함수(/api/*)가 없어 404 가 나는 것이 정상이므로,
       /api/* 404 는 '로컬 서버 한계'로 분리하고 나머지 4xx 만 실패로 본다."""
    pg = browser.new_page(viewport={'width': w, 'height': h})
    errs = []
    bad = []
    pg.on('console', lambda m: errs.append(m.type + ': ' + m.text)
          if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('response', lambda r: bad.append((r.status, r.url)) if r.status >= 400 else None)
    return pg, errs, bad


def hard_4xx(bad):
    return [b for b in bad if '/api/' not in b[1]]


def shot(pg, name):
    if not shots:
        return ''
    p = os.path.join(outdir, name + '.png')
    pg.screenshot(path=p, full_page=True)
    return p


with sync_playwright() as p:
    # ---------------- A) 로컬(127.0.0.1) — 지금과 100% 같아야 한다 ----------------
    b_local = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])

    pg, errs, bad = new_page(b_local, 1440, 900)
    pg.goto(LOCAL + '/edu.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(2500)
    check('로컬 edu.html: 준비 중 화면 없음', pg.locator('.cs-wrap').count() == 0)
    check('로컬 edu.html: 카탈로그 노출', pg.is_visible('#viewCatalog'))
    check('로컬 edu.html: 과정 카드 렌더', pg.locator('#viewCatalog a[href*="course"], #catalogGrid .card, #viewCatalog .card').count() > 0,
          pg.eval_on_selector('#viewCatalog', 'e=>e.textContent.slice(0,80)'))
    check('로컬 edu.html: 콘솔 오류 0', not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
    check('로컬 edu.html: 링크 유지(배지 없음)', pg.locator('a[data-cs-off]').count() == 0)
    n_cards = pg.eval_on_selector_all('#courseGrid > *', 'e=>e.length')
    check('로컬 edu.html: 과정 카드 수', n_cards > 0, n_cards)
    pg.goto(LOCAL + '/edu.html#/course/hire8', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(1800)
    check('로컬 edu.html: 과정 상세가 열린다(지금과 동일)', pg.is_visible('#viewCourse'),
          pg.evaluate("location.hash"))
    shot(pg, 'local-edu-1440x900')
    pg.close()

    pg, errs, bad = new_page(b_local, 1440, 900)
    pg.goto(LOCAL + '/risk.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(2500)
    check('로컬 risk.html: 준비 중 화면 없음', pg.locator('.cs-wrap').count() == 0)
    check('로컬 risk.html: 홈 노출', pg.is_visible('#viewHome'))
    pg.goto(LOCAL + '/risk.html#/course/A', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(1800)
    check('로컬 risk.html: 과정 상세가 열린다(지금과 동일)', pg.is_visible('#viewCourse'),
          pg.evaluate("location.hash"))
    check('로컬 risk.html: 콘솔 오류 0', not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
    shot(pg, 'local-risk-1440x900')
    pg.close()

    pg, errs, bad = new_page(b_local, 1440, 900)
    pg.goto(LOCAL + '/index.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(2000)
    check('로컬 index: 교육 링크 살아 있음', pg.locator('a[href^="edu.html"]').count() > 0)
    check('로컬 index: 배지 없음', pg.locator('.cs-pill').count() == 0)
    check('로컬 index: 콘솔 오류 0', not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
    pg.close()

    # 쿼리로 우회되지 않는다(?host=khsehub.com)
    pg, errs, bad = new_page(b_local, 1440, 900)
    pg.goto(LOCAL + '/edu.html?host=khsehub.com', wait_until='domcontentloaded', timeout=90000)
    pg.wait_for_timeout(1200)
    check('로컬 ?host=khsehub.com: 우회 불가(정상 노출)', pg.locator('.cs-wrap').count() == 0 and pg.is_visible('#viewCatalog'))
    pg.close()

    # 로컬 작업실은 지금과 같아야 한다(안내로 가리지 않음)
    pg, errs, bad = new_page(b_local, 1440, 900)
    pg.goto(LOCAL + '/index.html', wait_until='networkidle', timeout=90000)
    pg.evaluate(WS_FAKE)
    pg.wait_for_timeout(1200)
    pg.click('#wsTabClass')
    pg.wait_for_timeout(800)
    check('로컬 내 강의실: 안내로 가리지 않음', pg.locator('#wsPanelClass .cs-note').count() == 0)
    check('로컬 내 강의실: 목록 그대로', pg.is_visible('#wsClassList'))
    check('로컬 작업실: 콘솔 오류 0', not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
    shot(pg, 'local-workspace-class-1440x900')

    # 로컬(=Vercel·Preview와 동일) 자격시험은 지금처럼 열린다 — 막지 않는 것도 회귀 항목
    pg.goto(LOCAL + '/index.html', wait_until='networkidle', timeout=90000)
    pg.evaluate(WS_FAKE)
    pg.wait_for_timeout(1200)
    pg.evaluate("() => { try { HSCQ.setEnabled(true); } catch (e) {} }")
    pg.wait_for_timeout(1500)
    check('로컬 자격시험: 탭 노출', pg.is_visible('#wsTabCert'))
    check('로컬 자격시험: 「준비 중」 배지 없음', pg.locator('#wsTabCert .cs-pill').count() == 0,
          pg.locator('#wsTabCert .cs-pill').count())
    check('로컬 자격시험: 맞춤 기능 스위치 살아 있음', not pg.is_disabled('#cqPrefToggle'))
    pg.click('#wsTabCert')
    pg.wait_for_timeout(1800)
    check('로컬 자격시험: 안내로 가리지 않음', pg.locator('#wsPanelCert .cs-note').count() == 0)
    check('로컬 자격시험: 시험장이 그려진다',
          pg.evaluate("() => { var r = document.getElementById('cqRoot'); return !!r && r.innerHTML.trim().length > 200; }"))
    check('로컬 자격시험: 콘솔 오류 0', not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
    shot(pg, 'local-workspace-cert-1440x900')
    pg.close()
    b_local.close()

    # ---------------- B) 공식 도메인(khsehub.com) — 호스트명 주입 ----------------
    b_off = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox', HOSTMAP])

    pg, errs, bad = new_page(b_off, 1440, 900)
    pg.goto(OFFICIAL + '/edu.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(2000)
    check('공식 edu.html: hostname 확인', pg.evaluate('location.hostname') == 'khsehub.com', pg.evaluate('location.hostname'))
    check('공식 edu.html: 안내 화면 노출', pg.is_visible('[data-cs-notice="edu"]'))
    check('공식 edu.html: 제목 문구', '안전보건교육 서비스' in pg.inner_text('[data-cs-notice="edu"] h1'))
    check('공식 edu.html: 기존 콘텐츠 감춤', not pg.is_visible('#viewCatalog'))
    check('공식 edu.html: 공통 헤더 유지', pg.is_visible('.uh-header') and pg.is_visible('.uh-brand'))
    check('공식 edu.html: 공통 푸터 유지', pg.is_visible('.hb-footer'))
    check('공식 edu.html: 돌아가기 버튼 3개', pg.locator('[data-cs-notice="edu"] .cs-btn').count() == 3)
    check('공식 edu.html: noindex', 'noindex' in (pg.get_attribute('meta[name="robots"]', 'content') or ''))
    check('공식 edu.html: 콘솔 오류 0', not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
    shot(pg, 'official-edu-1440x900')
    pg.close()

    pg, errs, bad = new_page(b_off, 390, 844)
    pg.goto(OFFICIAL + '/edu.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(1800)
    check('공식 edu.html 390px: 안내 노출', pg.is_visible('[data-cs-notice="edu"]'))
    check('공식 edu.html 390px: 가로 넘침 없음', pg.evaluate('document.documentElement.scrollWidth') <= 390 + 1,
          pg.evaluate('document.documentElement.scrollWidth'))
    check('공식 edu.html 390px: 콘솔 오류 0', not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
    shot(pg, 'official-edu-390x844')
    pg.close()

    pg, errs, bad = new_page(b_off, 1440, 900)
    pg.goto(OFFICIAL + '/risk.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(2000)
    check('공식 risk.html: 안내 화면 노출', pg.is_visible('[data-cs-notice="risk"]'))
    check('공식 risk.html: 전문화 교육 문구', '전문화' in pg.inner_text('[data-cs-notice="risk"]'))
    check('공식 risk.html: 기존 콘텐츠 감춤', not pg.is_visible('#viewHome'))
    check('공식 risk.html: 콘솔 오류 0', not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
    shot(pg, 'official-risk-1440x900')
    pg.close()

    pg, errs, bad = new_page(b_off, 390, 844)
    pg.goto(OFFICIAL + '/risk.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(1800)
    check('공식 risk.html 390px: 안내 노출', pg.is_visible('[data-cs-notice="risk"]'))
    check('공식 risk.html 390px: 가로 넘침 없음', pg.evaluate('document.documentElement.scrollWidth') <= 390 + 1,
          pg.evaluate('document.documentElement.scrollWidth'))
    shot(pg, 'official-risk-390x844')
    pg.close()

    # ---- index.html: 네비게이션 링크 + 내 작업실 ----
    pg, errs, bad = new_page(b_off, 1440, 900)
    pg.goto(OFFICIAL + '/index.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(2500)
    check('공식 index: 포털 본문 정상', pg.is_visible('#mainWrap'))
    off_edu = pg.locator('a[data-cs-off="edu"]').count()
    off_risk = pg.locator('a[data-cs-off="risk"]').count()
    check('공식 index: 교육 링크 비활성', off_edu >= 4, off_edu)
    # 2026-12-16: 위험성평가는 독립 메뉴에서 안전보건교육 > 전문화교육 안으로 옮겼다.
    #              포털에는 위험성평가로 바로 가는 링크가 남아 있으면 안 된다.
    check('공식 index: 위험성평가 바로가기 없음', off_risk == 0, off_risk)
    check('공식 index: 헤더·푸터에 위험성평가 메뉴 없음',
          pg.locator('.uh-panel a[href*="risk"], .uh-axis-sheet a[href*="risk"], '
                     'a[data-hb-key="risk"], .hb-footer-nav a[href*="risk"]').count() == 0)
    check('공식 index: 교육 링크에 남은 href 없음', pg.locator('a[data-cs-off][href]').count() == 0,
          pg.locator('a[data-cs-off][href]').count())
    check('공식 index: 「준비 중」 배지', pg.locator('.cs-pill').count() >= 5, pg.locator('.cs-pill').count())
    check('공식 index: 콘솔 오류 0', not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
    shot(pg, 'official-index-1440x900')
    pg.close()

    pg, errs, bad = new_page(b_off, 390, 844)
    pg.goto(OFFICIAL + '/index.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(2500)
    check('공식 index 390px: 교육 링크 비활성', pg.locator('a[data-cs-off="edu"]').count() >= 2)
    check('공식 index 390px: 가로 넘침 없음', pg.evaluate('document.documentElement.scrollWidth') <= 390 + 1,
          pg.evaluate('document.documentElement.scrollWidth'))
    check('공식 index 390px: 콘솔 오류 0', not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
    shot(pg, 'official-index-390x844')
    pg.close()

    # ---- 내 작업실: 「내 강의실」·「교육·학습 기록」 탭 안내 (공식 도메인) -------
    pg, errs, bad = new_page(b_off, 1440, 900)
    pg.goto(OFFICIAL + '/index.html', wait_until='networkidle', timeout=90000)
    pg.evaluate(WS_FAKE)
    pg.wait_for_timeout(1200)
    check('공식 작업실: 진입', pg.is_visible('#workspaceView'))
    pg.click('#wsTabClass')
    pg.wait_for_timeout(600)
    check('공식 내 강의실: 개편 안내 노출', pg.is_visible('#wsPanelClass .cs-note'))
    check('공식 내 강의실: 안내 문구', '개편 준비 중' in pg.inner_text('#wsPanelClass .cs-note'))
    check('공식 내 강의실: 기존 목록 감춤', not pg.is_visible('#wsClassList'))
    check('공식 내 강의실: 대체 링크 살아 있음',
          pg.locator('#wsPanelClass .cs-note a[href]').count() == 3)
    shot(pg, 'official-workspace-class-1440x900')
    pg.click('#wsTabEdu')
    pg.wait_for_timeout(600)
    check('공식 교육·학습 기록: 개편 안내 노출', pg.is_visible('#wsPanelEdu .cs-note'))
    check('공식 교육·학습 기록: 기존 목록 감춤', not pg.is_visible('#wsEduList'))
    shot(pg, 'official-workspace-edu-1440x900')
    pg.click('#wsTabHome')
    pg.wait_for_timeout(500)
    check('공식 작업실 첫 화면: 현재 강의실 안내', pg.locator('#wsPanelHome .cs-note').count() > 0)
    shot(pg, 'official-workspace-home-1440x900')
    # ---- 자격시험: 공식 도메인에서는 「준비 중」 ----
    check('공식 자격시험: 맞춤 기능 스위치 잠김', pg.is_disabled('#cqPrefToggle'))
    check('공식 자격시험: 스위치 안내 문구', '준비 중' in pg.inner_text('#cqPrefState'))
    check('공식 자격시험: 스위치 「준비 중」 배지', pg.locator('#cqPrefLabel .cs-pill').count() >= 1)
    pg.evaluate("() => { try { HSCQ.setEnabled(true); } catch (e) {} }")
    pg.wait_for_timeout(900)
    check('공식 자격시험: 탭 등장', pg.is_visible('#wsTabCert'))
    check('공식 자격시험: 탭 「준비 중」 배지', pg.locator('#wsTabCert .cs-pill').count() >= 1)
    pg.click('#wsTabCert')
    pg.wait_for_timeout(700)
    check('공식 자격시험: 준비 중 안내 카드', pg.is_visible('#wsPanelCert .cs-note'))
    check('공식 자격시험: 안내 문구', '준비 중' in pg.inner_text('#wsPanelCert .cs-note'))
    check('공식 자격시험: 시험장 감춤', not pg.is_visible('#cqRoot'))
    shot(pg, 'official-workspace-cert-1440x900')
    check('공식 작업실: 콘솔 오류 0', not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
    pg.close()

    pg, errs, bad = new_page(b_off, 390, 844)
    pg.goto(OFFICIAL + '/index.html', wait_until='networkidle', timeout=90000)
    pg.evaluate(WS_FAKE)
    pg.wait_for_timeout(1200)
    pg.click('#wsTabClass')
    pg.wait_for_timeout(600)
    check('공식 내 강의실 390px: 안내 노출', pg.is_visible('#wsPanelClass .cs-note'))
    check('공식 내 강의실 390px: 가로 넘침 없음',
          pg.evaluate('document.documentElement.scrollWidth') <= 390 + 1,
          pg.evaluate('document.documentElement.scrollWidth'))
    shot(pg, 'official-workspace-class-390x844')
    pg.close()

    # ---- jsa.html: 헤더·푸터 링크 ----
    pg, errs, bad = new_page(b_off, 1440, 900)
    pg.goto(OFFICIAL + '/jsa.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(2000)
    check('공식 jsa: 본문 정상', pg.is_visible('.uh-hero'))
    check('공식 jsa: 교육·위험성평가 링크 비활성',
          pg.locator('a[data-cs-off]').count() >= 3, pg.locator('a[data-cs-off]').count())
    check('공식 jsa: 콘솔 오류 0', not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
    shot(pg, 'official-jsa-1440x900')
    pg.close()

    # ---- www.khsehub.com 도 동일 ----
    pg, errs, bad = new_page(b_off, 1440, 900)
    pg.goto(WWW + '/edu.html', wait_until='networkidle', timeout=90000)
    pg.wait_for_timeout(1500)
    check('www.edu.html: 안내 화면 노출', pg.is_visible('[data-cs-notice="edu"]'))
    pg.close()
    b_off.close()

print()
bad = [r for r in results if not r[1]]
print('%d/%d passed' % (len(results) - len(bad), len(results)))
if bad:
    print('실패: ' + ', '.join(r[0] for r in bad))
sys.exit(1 if bad else 0)
