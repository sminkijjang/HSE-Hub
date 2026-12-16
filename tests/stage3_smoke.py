#!/usr/bin/env python3
"""3단계 1단계 스모크 — 통합 헤더·4대 축·공통 로그인·작업공간 클릭.
   사용: python3 tests/stage3_smoke.py [--shots]
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('S3_PORT', '8855'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
shots = '--shots' in sys.argv
outdir = os.path.join(ROOT, 'deliverables', 'pr15-stage3', 'shots')
os.makedirs(outdir, exist_ok=True)

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}'
out = {'errors': [], 'checks': []}


def check(name, ok, detail=''):
    out['checks'].append({'name': name, 'ok': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + name + ((' — ' + str(detail)) if detail and not ok else ''))


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])

    # ---------- 1) 헤더·4대 축 (PC/모바일) ----------
    for w, h in ((1440, 900), (390, 844)):
        pg = b.new_page(viewport={'width': w, 'height': h})
        errs = []
        pg.on('console', lambda m: errs.append(m.type + ': ' + m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
        pg.goto(BASE + '/index.html', wait_until='networkidle', timeout=60000)
        pg.wait_for_timeout(1200)
        nav_visible = pg.is_visible('.uh-nav')
        axis_visible = pg.is_visible('.uh-axisbar')
        check(f'{w}px 4대 축 메뉴 노출', nav_visible if w >= 1024 else axis_visible)
        links = pg.eval_on_selector_all('.uh-nav .uh-link', 'els=>els.map(e=>e.textContent.trim())')
        check(f'{w}px 축 이름', links == ['오늘의 HSE', '법령·물질', 'AI JSA', '현장 실무', '커뮤니티·관리'], links)
        if w >= 1024:
            pg.click('.uh-link[data-uh-axis="law"]')
            pg.wait_for_timeout(200)
            check('PC 법령·물질 드롭다운 열림', pg.is_visible('[data-uh-panel="law"]'))
            pg.click('.uh-link[data-uh-axis="law"]')
        else:
            pg.click('.uh-axis[data-uh-axis="law"]')
            pg.wait_for_timeout(200)
            check('모바일 법령·물질 시트 열림', pg.is_visible('[data-uh-sheet="law"]'))
            pg.click('.uh-axis[data-uh-axis="law"]')
        # 넘침
        over = pg.evaluate('() => document.documentElement.scrollWidth - document.documentElement.clientWidth')
        check(f'{w}px 가로 넘침 0', over <= 0, over)
        if shots:
            pg.screenshot(path=os.path.join(outdir, f'index-{w}-header.png'), full_page=False)
        pg.close()
        out['errors'].extend([{'w': w, 'e': e} for e in errs])

    # ---------- 2) 공통 로그인: 4개 페이지 어디서든 그 자리에서 ----------
    pages = ['index.html', 'edu.html', 'risk.html', 'jsa.html']
    for name in pages:
        pg = b.new_page(viewport={'width': 390, 'height': 844})
        errs = []
        pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
        pg.goto(f'{BASE}/{name}', wait_until='networkidle', timeout=60000)
        pg.wait_for_timeout(1000)
        url_before = pg.url.split('#')[0]
        pg.click('[data-hb-role-badge]')
        pg.wait_for_timeout(400)
        opened = pg.is_visible('#hauthModal')
        check(f'{name} 배지 클릭 → 로그인 모달', opened)
        after = pg.url.split('#')[0]
        check(f'{name} 로그인 모달에서 페이지 이동 없음', after == url_before, after)
        if opened:
            pg.click('#hauthModal [data-ha-x]')
            pg.wait_for_timeout(150)
            check(f'{name} 모달 닫기', not pg.is_visible('#hauthModal'))
        out['errors'].extend([{'page': name, 'e': e} for e in errs])
        pg.close()

    # ---------- 3) 작업공간 — 비로그인 안내 카드 ----------
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.goto(BASE + '/index.html#workspace', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(1000)
    check('작업공간 안내 카드 노출', pg.is_visible('#workspaceGate'))
    pg.click('#workspaceGate .mx-gate-btn')
    pg.wait_for_timeout(400)
    check('안내 카드 [로그인] → 모달', pg.is_visible('#hauthModal'))
    check('모달 열린 뒤에도 작업공간 유지', pg.evaluate("() => document.body.getAttribute('data-portal-view')") == 'workspace')
    pg.evaluate("() => HSEAuth.close()")
    pg.wait_for_timeout(150)

    # ---------- 4) 작업공간 대시보드(로그인 스텁) — 모든 클릭 요소 ----------
    pg.evaluate("""() => {
      const s = { user: { id: 'stub', email: 'stub@example.com', user_metadata: { name: '스텁회원' } } };
      HSEAuth.session = () => s; HSEAuth.sessionReady = () => true;
      HSEAuth.role = () => 'member'; HSEAuth.roleReady = () => true;
      if (window.HB) { HB.session = () => s; HB.sessionReady = () => true; HB.role = () => 'member'; HB.roleReady = () => true; }
      HSEAuth.paint(); HU.paintWorkspaceAccess();
    }""")
    pg.wait_for_timeout(400)
    check('로그인 스텁 → 대시보드', pg.is_visible('#workspaceView'))
    # 시행 예정 행 6개가 모두 버튼인지
    rows = pg.eval_on_selector_all('#wsDdayList button.mx-ws-row', 'els=>els.length')
    check('시행 예정 행이 버튼', rows >= 1, rows)
    pg.evaluate("() => { const b=document.querySelector('#wsDdayList button.mx-ws-row'); b.click(); }")
    pg.wait_for_timeout(400)
    check('시행 예정 행 → 일정 상세 열림', pg.is_visible('#wsDdayModal'))
    modal_title = pg.eval_on_selector('#wsDdayTitle', 'e=>e.textContent')
    check('일정 상세 제목 있음', bool(modal_title.strip()) and modal_title.strip() != '—', modal_title)
    pg.click('#wsDdayModal .uh-dday-foot .uh-btn-primary')   # 안내 상자(숨김)의 버튼과 헷갈리지 않게 발 상자로 좁힌다
    pg.wait_for_timeout(600)
    check('일정 상세 [관련 브리핑 검색] → 작업실 위 브리핑 상세(포털로 나가지 않음)',
          pg.evaluate("() => document.body.getAttribute('data-portal-view')") == 'workspace'
          and pg.evaluate("() => !document.getElementById('detailModal').classList.contains('hidden')"))
    pg.evaluate("() => HU.closeDetail(true)")
    pg.evaluate("() => HU.setPortalView('workspace', true)")
    pg.evaluate("""() => {
      const s = { user: { id: 'stub', email: 'stub@example.com', user_metadata: { name: '스텁회원' } } };
      HSEAuth.session = () => s; HSEAuth.sessionReady = () => true;
      HSEAuth.role = () => 'member'; HSEAuth.roleReady = () => true;
      if (window.HB) { HB.session = () => s; HB.sessionReady = () => true; HB.role = () => 'member'; HB.roleReady = () => true; }
      HU.paintWorkspaceAccess();
    }""")
    pg.wait_for_timeout(300)
    # 숫자 카드
    pg.evaluate("() => { document.querySelector('[data-ws-go=\"briefing\"]').click(); }")
    pg.wait_for_timeout(600)
    check('숫자 카드(브리핑) → 브리핑 탭', pg.evaluate("() => document.body.getAttribute('data-portal-view')") == 'portal')
    pg.evaluate("() => HU.setPortalView('workspace', true)")
    pg.wait_for_timeout(200)
    pg.evaluate("() => { document.querySelector('[data-ws-go=\"board\"]').click(); }")
    pg.wait_for_timeout(600)
    check('내 글·게시판 버튼 → 게시판 탭', pg.evaluate("() => document.body.getAttribute('data-portal-view')") == 'portal' and 'board' in pg.url)
    if shots:
        pg.evaluate("() => HU.setPortalView('workspace', true)")
        pg.wait_for_timeout(300)
        pg.screenshot(path=os.path.join(outdir, 'workspace-390.png'), full_page=True)
    pg.close()

    # ---------- 5) 최근 작업 3건(시드) → 실제 이동 ----------
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.goto(BASE + '/index.html', wait_until='domcontentloaded', timeout=60000)
    pg.evaluate("""() => localStorage.setItem('hsehub.recentWorks.v1', JSON.stringify([
      {kind:'AI JSA', title:'AI JSA', href:'jsa.html', ts: Date.now()},
      {kind:'안전보건교육', title:'안전보건교육', href:'edu.html', ts: Date.now()-86400000},
      {kind:'위험성평가 학습', title:'위험성평가 학습', href:'risk.html', ts: Date.now()-2*86400000}
    ]))""")
    pg.goto(BASE + '/index.html#workspace', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(800)
    pg.evaluate("""() => {
      const s = { user: { id: 'stub', email: 'stub@example.com', user_metadata: { name: '스텁회원' } } };
      HSEAuth.session = () => s; HSEAuth.sessionReady = () => true;
      HSEAuth.role = () => 'member'; HSEAuth.roleReady = () => true;
      if (window.HB) { HB.session = () => s; HB.sessionReady = () => true; HB.role = () => 'member'; HB.roleReady = () => true; }
      HU.paintWorkspaceAccess();
    }""")
    pg.wait_for_timeout(300)
    n = pg.eval_on_selector_all('#wsRecentList .mx-recent-row', 'e=>e.length')
    check('최근 작업 3건 렌더', n == 3, n)
    pg.evaluate("() => document.querySelector('#wsRecentList .mx-recent-row').click()")
    pg.wait_for_timeout(900)
    check('최근 작업 행 → JSA로 이동', 'jsa.html' in pg.url, pg.url)
    pg.close()

    # ---------- 6) 로그인 배지(로그인 상태) → 계정 메뉴 ----------
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.goto(BASE + '/edu.html', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(900)
    pg.evaluate("""() => HSEAuth.testSession({ user: { id: 'stub', email: 'stub@example.com', user_metadata: { name: '스텁회원' } } }, 'member')""")
    pg.wait_for_timeout(300)
    pg.click('[data-hb-role-badge]')
    pg.wait_for_timeout(300)
    check('로그인 상태 배지 → 계정 메뉴', pg.is_visible('#uhAccountMenu'))
    items = pg.eval_on_selector_all('#uhAccountMenu [data-ha]', 'els=>els.map(e=>e.getAttribute("data-ha"))')
    check('계정 메뉴 항목(작업공간·API키·로그아웃)', all(k in items for k in ('workspace', 'byok', 'logout')), items)
    badge_text = pg.eval_on_selector('[data-hb-role-badge]', 'e=>e.textContent')
    check('배지에 이름·등급', '스텁회원' in badge_text and '정회원' in badge_text, badge_text)
    pg.close()
    b.close()

fails = [c for c in out['checks'] if not c['ok']]
print('\n== RESULT ==', len(out['checks']) - len(fails), 'passed /', len(fails), 'failed')
if out['errors']:
    print('console/page errors:', json.dumps(out['errors'][:10], ensure_ascii=False, indent=1))
with open(os.path.join(ROOT, 'deliverables', 'pr15-stage3', 'stage3-smoke.json'), 'w') as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
sys.exit(1 if fails else 0)
