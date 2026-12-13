#!/usr/bin/env python3
"""PR #14 Step 8 실측 — 중복 줄·메뉴 정리 + 뒤로가기(버튼·히스토리).

  python3 tests/pr14_step8_check.py [--shots]

390×844(아이폰)과 1440×900(PC·테슬라)에서
  · 가로 넘침 0px, JS 오류 0
  · 브리핑 머리의 중복 건수 줄 제거 / 필터 칩만 남음
  · 모바일 업무관련 툴 ▾ 에 브리핑·최근 사고 중복 없음
  · `← 뒤로` 버튼 노출·클릭, 브라우저 뒤로(page.go_back) 동작, 모달 닫힘
  · 하위 페이지(edu) 뒤로 버튼
를 확인한다. --shots 이면 대표 스크린샷을 deliverables/pr14-step8/ 에 남긴다.
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('PR14_PORT', '8831'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
SHOTS = '--shots' in sys.argv
OUT = os.path.join(ROOT, 'deliverables', 'pr14-step8')
if SHOTS:
    os.makedirs(OUT, exist_ok=True)

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.5)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}'
problems = []


def bad(msg):
    problems.append(msg)
    print('  ✗ ' + msg)


def ok(msg):
    print('  ✓ ' + msg)


def overflow(pg, label):
    v = pg.evaluate("""() => {
      const d = document.documentElement;
      let worst = 0, who = '';
      document.querySelectorAll('body *').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return;
        const over = Math.max(r.right - d.clientWidth, -r.left);
        if (over > worst) { worst = over; who = el.tagName + '.' + (el.className || '').toString().slice(0, 40); }
      });
      return { scrollW: d.scrollWidth, clientW: d.clientWidth, worst: Math.round(worst), who };
    }""")
    if v['scrollW'] > v['clientW'] + 1 or v['worst'] > 2:
        bad(f'{label}: 가로 넘침 {v["scrollW"]}px > {v["clientW"]}px (worst {v["worst"]}px @ {v["who"]})')
    else:
        ok(f'{label}: 가로 넘침 0px (scrollW {v["scrollW"]} = clientW {v["clientW"]})')


def run(pg, w, h, tag):
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append('console:' + m.text) if (m.type == 'error' and '404' not in m.text) else None)
    pg.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(2200)
    label = f'{tag} {w}px'
    print(f'\n== {label} ==')
    js_errs = [e for e in errs if '404' not in e and 'live-news' not in e]
    if js_errs:
        bad(f'{label}: JS 오류 {js_errs[:3]}')
    else:
        ok(f'{label}: JS 오류 0')

    # 1) 브리핑 머리 — 중복 건수 줄이 없어야 한다
    for sel in ['#briefingTotal', '#briefingScope', '#visibleCount', '.mx-filter-meta']:
        if pg.locator(sel).count():
            bad(f'{label}: 중복 건수 요소가 남아 있음 {sel}')
    if not any(pg.locator(s).count() for s in ['#briefingTotal', '.mx-filter-meta']):
        ok(f'{label}: 브리핑 머리 중복 건수 줄 없음')
    head_txt = pg.evaluate("""() => {
      const h = document.querySelector('#panel-briefing .mx-sec-head');
      return h ? h.innerText.replace(/\\s+/g, ' ').trim() : '(없음)';
    }""")
    print('     머리:', head_txt)
    if '총 ' in head_txt or '검색 결과' in head_txt:
        bad(f'{label}: 머리에 건수 중복 문구 남음 — {head_txt}')
    else:
        ok(f'{label}: 머리에는 제목 + 필터 칩만')
    # 필터 칩 4개 + 시행예정/주제 필터 + 페이지네이션
    segs = pg.eval_on_selector_all('#sectionPills button', 'els => els.map(e => e.textContent.trim())')
    print('     필터 칩:', segs)
    if len(segs) != 4:
        bad(f'{label}: 필터 칩이 4개가 아님 {segs}')
    else:
        ok(f'{label}: 필터 칩 4개(전체·법령 개정·주요 사고·HSE 뉴스)')

    # 2) 실시간 띠 높이 (한 줄)
    lb = pg.evaluate("""() => { const b = document.getElementById('liveBar');
      if (!b) return null; const r = b.getBoundingClientRect();
      return { h: Math.round(r.height), shown: !b.classList.contains('hidden'), lines: Math.round(r.height / 22) }; }""")
    if lb and lb['shown']:
        print('     실시간 띠 높이:', lb)
        if lb['h'] > 40:
            bad(f'{label}: 실시간 띠가 아직 두 줄({lb["h"]}px)')

    overflow(pg, label)

    # 3) 모바일 업무관련 툴 ▾ — 브리핑·최근 사고 중복 없음
    if w < 1024:
        pg.click('[data-mx-sub="toolsBar"]')
        pg.wait_for_timeout(350)
        items = pg.eval_on_selector_all('#mxSubToolsBar a b', 'els => els.map(e => e.textContent.trim())')
        print('     업무관련 툴 ▾:', items)
        for dup in ['브리핑', '최근 사고', '법령·조문', '화학물질']:
            if dup in items:
                bad(f'{label}: 드롭다운에 중복 항목 남음 — {dup}')
        for need in ['AI JSA', '화학물질규제', '계산기', '사고사례·Lessons', '소통·게시판', '로그인 · 회원 등급']:
            if need not in items:
                bad(f'{label}: 드롭다운에 {need} 없음')
        if SHOTS:
            pg.screenshot(path=os.path.join(OUT, f'menu-tools-{w}.png'))
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(200)
        pg.click('body', position={'x': 5, 'y': 300})
        pg.wait_for_timeout(150)

    # 4) 뒤로 버튼 — 홈에서는 숨김
    if pg.locator('#hbBackBar').is_visible():
        bad(f'{label}: 홈인데 뒤로 버튼이 보임')
    else:
        ok(f'{label}: 홈에서 뒤로 버튼 숨김')

    # 5) 법률검토(법령) 로 이동 → 뒤로 버튼 보임 → 클릭 → 홈
    if w < 1024:
        pg.click('#mxIconBar a[data-mxi="laws"]')
    else:
        pg.click('.mx-nav a[data-hb-tab="laws"]')
    pg.wait_for_timeout(700)
    cur = pg.evaluate("""() => ({ hash: location.hash, tab: document.body.getAttribute('data-portal-tab'),
        mode: document.documentElement.getAttribute('data-hb-mode'),
        back: !document.getElementById('hbBackBar').hidden })""")
    print('     법령 이동:', cur)
    if not cur['back']:
        bad(f'{label}: 법령 화면에서 뒤로 버튼이 안 보임')
    else:
        ok(f'{label}: 법령 화면에서 ← 뒤로 표시')
    if SHOTS and w == 390:
        pg.screenshot(path=os.path.join(OUT, 'back-390-laws.png'))
    btn_box = pg.locator('#hbBackBtn').bounding_box()
    if btn_box and btn_box['width'] < 54:
        bad(f'{label}: 뒤로 버튼이 너무 작음 {btn_box}')
    if btn_box:
        ok(f'{label}: 뒤로 버튼 {round(btn_box["width"])}×{round(btn_box["height"])}px')

    # 6) 브라우저 뒤로(page.go_back) — 홈으로 돌아와야 한다
    pg.go_back()
    pg.wait_for_timeout(700)
    st = pg.evaluate("""() => ({ hash: location.hash, mode: document.documentElement.getAttribute('data-hb-mode'),
        back: !document.getElementById('hbBackBar').hidden,
        hero: !!document.querySelector('.mx-hero-wrap') && getComputedStyle(document.querySelector('.mx-hero-wrap')).display !== 'none' })""")
    print('     page.go_back:', st)
    if st['hash'] not in ('', '#briefing'):
        bad(f'{label}: 뒤로갔는데 주소가 {st["hash"]}')
    if st['back']:
        bad(f'{label}: 홈으로 돌아왔는데 뒤로 버튼이 남음')
    if w < 768 and not st['hero']:
        bad(f'{label}: 홈으로 돌아왔는데 히어로가 안 보임')
    if st['hash'] in ('', '#briefing') and not st['back']:
        ok(f'{label}: 브라우저 뒤로 → 홈 복귀')

    # 7) 다시 법령 → 뒤로 버튼 클릭 → 홈
    if w < 1024:
        pg.click('#mxIconBar a[data-mxi="laws"]')
    else:
        pg.click('.mx-nav a[data-hb-tab="laws"]')
    pg.wait_for_timeout(600)
    pg.click('#hbBackBtn')
    pg.wait_for_timeout(700)
    st2 = pg.evaluate("""() => ({ hash: location.hash, back: !document.getElementById('hbBackBar').hidden })""")
    if st2['hash'] not in ('', '#briefing') or st2['back']:
        bad(f'{label}: 뒤로 버튼 클릭 후 상태 {st2}')
    else:
        ok(f'{label}: ← 뒤로 클릭 → 홈')

    # 8) 상세 모달 — 브라우저 뒤로로 닫힘
    pg.evaluate("() => HU.go('briefing')")
    pg.wait_for_timeout(500)
    if pg.locator('#feedContainer .mx-card-title a').count():
        pg.click('#feedContainer .mx-card-title a')
        pg.wait_for_timeout(500)
        is_open = pg.evaluate("() => !document.getElementById('detailModal').classList.contains('hidden')")
        if not is_open:
            bad(f'{label}: 상세 모달이 안 열림')
        else:
            ok(f'{label}: 상세 모달 열림')
            pg.go_back()
            pg.wait_for_timeout(700)
            closed = pg.evaluate("() => document.getElementById('detailModal').classList.contains('hidden')")
            hash2 = pg.evaluate("() => location.hash")
            if not closed:
                bad(f'{label}: 뒤로로 모달이 안 닫힘')
            else:
                ok(f'{label}: 브라우저 뒤로 → 모달 닫힘 (주소 {hash2})')
            if hash2 not in ('', '#briefing'):
                bad(f'{label}: 모달 닫을 때 탭이 바뀜 ({hash2})')
            pg.click('#feedContainer .mx-card-title a')
            pg.wait_for_timeout(400)
            pg.evaluate('() => HU.back()')
            pg.wait_for_timeout(700)
            closed2 = pg.evaluate("() => document.getElementById('detailModal').classList.contains('hidden')")
            if not closed2:
                bad(f'{label}: HU.back() 으로 모달이 안 닫힘')
            else:
                ok(f'{label}: HU.back() → 모달 닫힘')
    else:
        bad(f'{label}: 브리핑 카드를 찾지 못함')

    # 9) 작업공간 → 뒤로
    pg.evaluate("() => HU.setPortalView('workspace')")
    pg.wait_for_timeout(400)
    ws = pg.evaluate("() => ({ back: !document.getElementById('hbBackBar').hidden, view: document.body.getAttribute('data-portal-view') })")
    if not ws['back']:
        bad(f'{label}: 작업공간에서 뒤로 버튼 없음')
    else:
        ok(f'{label}: 작업공간에서 ← 뒤로 표시')
    pg.click('#hbBackBtn')
    pg.wait_for_timeout(500)
    ws2 = pg.evaluate("() => document.body.getAttribute('data-portal-view')")
    if ws2 != 'portal':
        bad(f'{label}: 작업공간 뒤로가 포털로 안 돌아옴 ({ws2})')
    else:
        ok(f'{label}: 작업공간 ← 뒤로 → 포털')

    return errs


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    for w, h, tag in [(390, 844, 'iphone'), (1440, 900, 'desktop')]:
        pg = b.new_page(viewport={'width': w, 'height': h})
        try:
            run(pg, w, h, tag)
        finally:
            pg.close()

    # 하위 페이지(edu) 뒤로 버튼
    print('\n== edu.html (하위 페이지) ==')
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(1200)
    pg.goto(f'{BASE}/edu.html', wait_until='domcontentloaded', timeout=60000)
    pg.wait_for_timeout(1500)
    # Step 9 부터는 정적 .hb-back-btn 대신 플로팅 #hbBackBar/#hbBackBtn 을 쓴다
    if pg.locator('#hbBackBar').count() != 1:
        bad('edu.html: 뒤로 버튼이 없거나 여러 개')
    else:
        ok('edu.html: 하위 페이지 ← 뒤로 1개')
    # 하위 페이지에서도 넘침 확인 (index 는 이미 했지만 상단 여백 확인)
    pg.click('#hbBackBtn')
    pg.wait_for_timeout(1200)
    if 'index.html' not in pg.url:
        bad(f'edu.html: 뒤로 클릭 후 주소 {pg.url}')
    else:
        ok('edu.html: 뒤로 클릭 → index.html')
    if [e for e in errs if 'live-news' not in e and 'HTTP 404' not in e]:
        bad(f'edu.html: JS 오류 {errs[:3]}')
    pg.close()
    b.close()

print('\n=== 결과 ===')
if problems:
    print(f'실패 {len(problems)}건')
    for x in problems:
        print(' -', x)
    sys.exit(1)
print('전부 통과')
