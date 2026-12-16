#!/usr/bin/env python3
"""AI JSA 상단 바 독립 탭 — 실측 검증 (Draft PR 검증용)

확인 항목
 1) PC(1440×900)·모바일(390×844) 상단 바 탭 순서 = 오늘 · 법령·물질 · AI JSA · 현장 · 커뮤니티
 2) AI JSA 탭 = 독립 링크(패널 없음), jsa.html 에서만 활성(is-active + aria-current)
 3) 탭 클릭 → jsa.html 로 실제 이동 (PC·모바일)
 4) 현장 드롭다운/모바일 시트/햄버거 메뉴에 AI JSA 중복 없음
 5) 320·360·390px 에서 5칸 축 바가 한 줄(줄바꿈 없음), 글자 잘림·가로 넘침 0px
 6) PC 1024~1440px 에서 가로 넘침 0px, 탭이 서로 겹치지 않음
 7) 콘솔 오류 0건
스크린샷: deliverables/pr-jsa-topnav/
사용: python3 tests/jsa_topnav_check.py
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('JT_PORT', '8931'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
OUT = '/workspace/deliverables/pr-jsa-topnav'
os.makedirs(OUT, exist_ok=True)

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}'
PAGES = ['index.html', 'jsa.html', 'edu.html', 'risk.html']
PC = (1440, 900)
MOB = (390, 844)
DESK_EXPECT = ['오늘의 HSE', '법령·물질', 'AI JSA', '현장 실무', '커뮤니티·관리']
AXIS_EXPECT = ['오늘', '법령·물질', 'AI JSA', '현장', '커뮤니티']

results = []


def check(name, ok, detail=''):
    results.append({'check': name, 'ok': bool(ok), 'detail': str(detail)[:400]})
    print(('  OK   ' if ok else '  FAIL ') + name + (' — ' + str(detail) if detail and not ok else ''))


DESK_JS = """() => {
  const links = [...document.querySelectorAll('.uh-nav .uh-link')];
  const nav = document.querySelector('.uh-nav');
  const nr = nav.getBoundingClientRect();
  const rects = links.map(a => { const r = a.getBoundingClientRect(); return {
      text: a.textContent.trim(), x: Math.round(r.x), r: Math.round(r.right), w: Math.round(r.width),
      active: a.classList.contains('is-active'), cur: a.getAttribute('aria-current'),
      tag: a.tagName, axis: a.getAttribute('data-uh-axis'),
      fit: Math.round(a.scrollWidth - a.clientWidth) }; });
  let overlap = 0;
  for (let i = 1; i < rects.length; i++) if (rects[i].x < rects[i-1].r - 1) overlap++;
  return { texts: rects.map(r => r.text), rects, overlap,
           navOut: Math.round(nav.scrollWidth - nav.clientWidth),
           navRight: Math.round(nr.right), vw: document.documentElement.clientWidth,
           docOver: document.documentElement.scrollWidth - document.documentElement.clientWidth };
}"""

AXIS_JS = """() => {
  const bar = document.querySelector('.uh-axisbar-in');
  const items = [...document.querySelectorAll('.uh-axisbar-in .uh-axis')];
  const br = bar.getBoundingClientRect();
  const info = items.map(a => {
    const r = a.getBoundingClientRect();
    const sp = a.querySelector('span');
    const sr = sp.getBoundingClientRect();
    return { text: a.textContent.trim(), tag: a.tagName, axis: a.getAttribute('data-uh-axis'),
             top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right),
             active: a.classList.contains('is-active'), cur: a.getAttribute('aria-current'),
             labelW: Math.round(sr.width), spanScroll: Math.round(sp.scrollWidth),
             cellW: Math.round(r.width), clipped: Math.round(sp.scrollWidth - Math.round(sr.width)) };
  });
  const tops = [...new Set(info.map(i => i.top))];
  return { texts: info.map(i => i.text), info, rows: tops.length, barH: Math.round(br.height),
           barOut: Math.round(bar.scrollWidth - bar.clientWidth),
           docOver: document.documentElement.scrollWidth - document.documentElement.clientWidth };
}"""

PANEL_JS = """() => {
  const dup = [];
  document.querySelectorAll('[data-uh-panel] a, [data-uh-sheet] a, .uh-drawer .uh-dlist a').forEach(a => {
    const t = (a.textContent || '').trim();
    if (/AI\\s*JSA/.test(t)) {
      dup.push({ where: a.closest('[data-uh-panel]') ? 'panel:' + a.closest('[data-uh-panel]').dataset.uhPanel
                        : a.closest('[data-uh-sheet]') ? 'sheet:' + a.closest('[data-uh-sheet]').dataset.uhSheet
                        : 'drawer', text: t, hidden: !!a.closest('[hidden]') });
    }
  });
  const panelHrefs = [...document.querySelectorAll('[data-uh-panel="field"] a, [data-uh-sheet="field"] a')].map(a => (a.textContent||'').trim());
  const drawerHrefs = [...document.querySelectorAll('.uh-drawer .uh-dlist a')].map(a => (a.textContent||'').trim());
  const panelAll = [...document.querySelectorAll('[data-uh-panel] a, [data-uh-sheet] a')].map(a => (a.textContent||'').trim());
  return { dup, panelHrefs, drawerHrefs,
           panelJsa: panelAll.filter(t => /AI\\s*JSA/.test(t)).length };
}"""


def scale(pg, w, h):
    pg.set_viewport_size({'width': w, 'height': h})


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--font-render-hinting=none'])
    for label, (w, h) in (('pc', PC), ('mo', MOB)):
        ctx = browser.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if label == 'mo' else 1)
        for page_name in PAGES:
            errs = []
            bad404 = []
            pg = ctx.new_page()
            # 정적 검증 서버에는 서버리스 함수(/api/*)가 없다 — 그 404 만 빼고 본다(변경과 무관한 로컬 한계).
            pg.on('console', lambda m, e=errs: e.append(m.text)
                  if m.type == 'error' and 'Failed to load resource' not in m.text else None)
            pg.on('pageerror', lambda e, earr=errs: earr.append('pageerror: ' + str(e)))
            pg.on('response', lambda r, b=bad404: b.append(r.url) if r.status >= 400 and '/api/' not in r.url else None)
            pg.goto(f'{BASE}/{page_name}', wait_until='domcontentloaded')
            try:
                pg.wait_for_load_state('networkidle', timeout=8000)
            except Exception:
                pass
            time.sleep(0.4)
            key = os.path.splitext(page_name)[0]
            is_jsa = page_name == 'jsa.html'

            if label == 'pc':
                d = pg.evaluate(DESK_JS)
                check(f'[{label}] {page_name} 탭 순서·개수 = 5', d['texts'] == DESK_EXPECT, d['texts'])
                check(f'[{label}] {page_name} AI JSA = 링크(A)이고 다른 축은 버튼',
                      [r['tag'] for r in d['rects']] == ['BUTTON', 'BUTTON', 'A', 'BUTTON', 'BUTTON'],
                      [r['tag'] for r in d['rects']])
                act = [r['text'] for r in d['rects'] if r['active']]
                want = ['AI JSA'] if is_jsa else None
                if want:
                    check(f'[{label}] {page_name} 활성 탭 = AI JSA 단독', act == want, act)
                    cur = [r['text'] for r in d['rects'] if r['cur'] == 'page']
                    check(f'[{label}] {page_name} aria-current="page" = AI JSA', cur == ['AI JSA'], cur)
                else:
                    check(f'[{label}] {page_name} AI JSA 비활성(다른 축만 활성)', 'AI JSA' not in act and len(act) == 1, act)
                check(f'[{label}] {page_name} 탭 겹침 0', d['overlap'] == 0, d['overlap'])
                check(f'[{label}] {page_name} 탭 잘림 0', all(r['fit'] <= 0 for r in d['rects']),
                      [(r['text'], r['fit']) for r in d['rects'] if r['fit'] > 0])
                check(f'[{label}] {page_name} 메뉴 영역 넘침 0', d['navOut'] <= 0, d['navOut'])
                check(f'[{label}] {page_name} 문서 가로 넘침 0px', d['docOver'] == 0, d['docOver'])
                pg.screenshot(path=f'{OUT}/{label}-{key}-top.png', clip={'x': 0, 'y': 0, 'width': w, 'height': 120})
                pg.screenshot(path=f'{OUT}/{label}-{key}-full.png', full_page=False)
            else:
                a = pg.evaluate(AXIS_JS)
                check(f'[{label}] {page_name} 축 바 순서 = 5칸', a['texts'] == AXIS_EXPECT, a['texts'])
                check(f'[{label}] {page_name} AI JSA = 링크(A)', a['info'][2]['tag'] == 'A', a['info'][2]['tag'])
                check(f'[{label}] {page_name} 축 바 한 줄', a['rows'] == 1, a['rows'])
                check(f'[{label}] {page_name} 축 바 높이 ≤ 60px', a['barH'] <= 60, a['barH'])
                check(f'[{label}] {page_name} 글자 잘림 0', all(i['clipped'] <= 0 for i in a['info']),
                      [(i['text'], i['clipped']) for i in a['info'] if i['clipped'] > 0])
                check(f'[{label}] {page_name} 축 바 넘침 0', a['barOut'] <= 0, a['barOut'])
                check(f'[{label}] {page_name} 문서 가로 넘침 0px', a['docOver'] == 0, a['docOver'])
                act = [i['text'] for i in a['info'] if i['active']]
                if is_jsa:
                    check(f'[{label}] {page_name} 활성 축 = AI JSA 단독', act == ['AI JSA'], act)
                    cur = [i['text'] for i in a['info'] if i['cur'] == 'page']
                    check(f'[{label}] {page_name} aria-current = AI JSA', cur == ['AI JSA'], cur)
                else:
                    check(f'[{label}] {page_name} AI JSA 비활성', 'AI JSA' not in act and len(act) == 1, act)
                pg.screenshot(path=f'{OUT}/{label}-{key}-top.png', clip={'x': 0, 'y': 0, 'width': w, 'height': 170})
                pg.screenshot(path=f'{OUT}/{label}-{key}-full.png', full_page=False)

            # 중복 항목
            if page_name == 'index.html':
                pj = pg.evaluate(PANEL_JS)
                check(f'[{label}] {page_name} 패널·시트에 AI JSA 중복 0건', pj['panelJsa'] == 0, pj['dup'])
                check(f'[{label}] {page_name} 현장 그룹 = 위험성평가·안전보건교육·내 작업공간(+도구)',
                      not any('JSA' in t for t in pj['panelHrefs']), pj['panelHrefs'])
                check(f'[{label}] {page_name} 햄버거 전체 메뉴 = AI JSA 1회',
                      sum(1 for t in pj['drawerHrefs'] if 'JSA' in t) == 1, pj['drawerHrefs'])

            check(f'[{label}] {page_name} 콘솔·JS 오류 0건', len(errs) == 0, errs[:3])
            check(f'[{label}] {page_name} 4xx/5xx 리소스 0건(/api 제외)', len(bad404) == 0, bad404[:4])
            pg.close()
        ctx.close()

    # ---------- 클릭 이동 ----------
    for label, (w, h) in (('pc', PC), ('mo', MOB)):
        ctx = browser.new_context(viewport={'width': w, 'height': h})
        pg = ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(f'{BASE}/index.html', wait_until='domcontentloaded')
        time.sleep(0.5)
        sel = '.uh-nav .uh-link[data-uh-axis="jsa"]' if label == 'pc' else '.uh-axisbar-in .uh-axis[data-uh-axis="jsa"]'
        pg.click(sel)
        try:
            pg.wait_for_url('**/jsa.html', timeout=6000)
        except Exception:
            pass
        time.sleep(0.3)
        check(f'[{label}] AI JSA 탭 클릭 → jsa.html 이동', pg.url.endswith('/jsa.html'), pg.url)
        act = pg.evaluate("""() => [...new Set([...document.querySelectorAll('.uh-nav .uh-link.is-active, .uh-axisbar-in .uh-axis.is-active')]
             .map(e => e.textContent.trim()))]""")
        check(f'[{label}] 이동 후 AI JSA 활성 유지', act == ['AI JSA'], act)
        pg.screenshot(path=f'{OUT}/{label}-after-click-jsa.png', clip={'x': 0, 'y': 0, 'width': w, 'height': 200})
        check(f'[{label}] 이동 경로 오류 0건', len(errs) == 0, errs[:2])
        pg.close()
        ctx.close()

    # ---------- 메뉴 열림 상태(현장 드롭다운·시트·햄버거) ----------
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900})
    pg = ctx.new_page()
    pg.goto(f'{BASE}/index.html', wait_until='domcontentloaded')
    time.sleep(0.5)
    pg.click('.uh-nav .uh-link[data-uh-axis="field"]')
    time.sleep(0.25)
    items = pg.evaluate("""() => [...document.querySelectorAll('[data-uh-panel="field"] a, [data-uh-panel="field"] .uh-panel-sub')]
         .map(a => a.textContent.trim())""")
    check('[pc] 현장 드롭다운 항목 = 안전보건교육·내 작업공간·실무 도구·도구 2개 (AI JSA·위험성평가 없음)',
          not any('JSA' in t for t in items) and not any('위험성평가' in t and '안전보건교육' not in t for t in items)
          and len(items) == 5, items)
    pg.screenshot(path=f'{OUT}/pc-field-panel.png', clip={'x': 0, 'y': 0, 'width': 1440, 'height': 520})
    pg.close()
    ctx.close()

    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    pg = ctx.new_page()
    pg.goto(f'{BASE}/index.html', wait_until='domcontentloaded')
    time.sleep(0.5)
    pg.click('.uh-axisbar-in .uh-axis[data-uh-axis="field"]')
    time.sleep(0.25)
    items = pg.evaluate("""() => [...document.querySelectorAll('[data-uh-sheet="field"] a, [data-uh-sheet="field"] .uh-sheet-sub')]
         .map(a => a.textContent.trim())""")
    check('[mo] 현장 시트 항목에 AI JSA 없음', not any('JSA' in t for t in items), items)
    pg.screenshot(path=f'{OUT}/mo-field-sheet.png', clip={'x': 0, 'y': 0, 'width': 390, 'height': 844})
    pg.click('.uh-menu-btn')
    time.sleep(0.25)
    drawer = pg.evaluate("""() => [...document.querySelectorAll('.uh-drawer .uh-dlist a')].map(a => a.textContent.trim())""")
    check('[mo] 햄버거 전체 메뉴에 AI JSA 1곳', sum(1 for t in drawer if 'JSA' in t) == 1, drawer)
    pg.screenshot(path=f'{OUT}/mo-drawer.png', clip={'x': 0, 'y': 0, 'width': 390, 'height': 844})
    pg.close()
    ctx.close()

    # ---------- 좁은 폰 320·360 (축 바 한 줄·넘침) ----------
    for w in (320, 360):
        ctx = browser.new_context(viewport={'width': w, 'height': 780}, device_scale_factor=2)
        for page_name in ('index.html', 'jsa.html'):
            pg = ctx.new_page()
            pg.goto(f'{BASE}/{page_name}', wait_until='domcontentloaded')
            time.sleep(0.4)
            a = pg.evaluate(AXIS_JS)
            add = '' if w == 360 else ''
            check(f'[{w}px] {page_name} 축 바 한 줄', a['rows'] == 1, a['rows'])
            check(f'[{w}px] {page_name} 글자 잘림 0', all(i['clipped'] <= 0 for i in a['info']),
                  [(i['text'], i['clipped'], i['labelW'], i['cellW']) for i in a['info'] if i['clipped'] > 0])
            check(f'[{w}px] {page_name} 가로 넘침 0px', a['docOver'] == 0, a['docOver'])
            pg.screenshot(path=f'{OUT}/w{w}-{os.path.splitext(page_name)[0]}-top.png', clip={'x': 0, 'y': 0, 'width': w, 'height': 170})
            pg.close()
        ctx.close()

    # ---------- PC 1024·1180 (탭 밀집 구간) ----------
    for w in (1024, 1180, 1280):
        ctx = browser.new_context(viewport={'width': w, 'height': 900})
        for page_name in ('index.html', 'jsa.html'):
            pg = ctx.new_page()
            pg.goto(f'{BASE}/{page_name}', wait_until='domcontentloaded')
            time.sleep(0.4)
            d = pg.evaluate(DESK_JS)
            check(f'[{w}px] {page_name} 탭 겹침 0', d['overlap'] == 0, [(r['text'], r['x'], r['r']) for r in d['rects']])
            check(f'[{w}px] {page_name} 메뉴 넘침 0', d['navOut'] <= 0, d['navOut'])
            check(f'[{w}px] {page_name} 가로 넘침 0px', d['docOver'] == 0, d['docOver'])
            pg.screenshot(path=f'{OUT}/w{w}-{os.path.splitext(page_name)[0]}-top.png', clip={'x': 0, 'y': 0, 'width': w, 'height': 120})
            pg.close()
        ctx.close()

    browser.close()

fails = [r for r in results if not r['ok']]
summary = {'total': len(results), 'ok': len(results) - len(fails), 'fail': len(fails), 'results': results}
json.dump(summary, open(os.path.join(OUT, 'result.json'), 'w'), ensure_ascii=False, indent=1)
print('\n==== %d/%d 통과 ====' % (len(results) - len(fails), len(results)))
if fails:
    for f in fails:
        print('FAIL:', f['check'], '—', f['detail'])
    sys.exit(1)
