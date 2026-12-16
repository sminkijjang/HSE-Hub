#!/usr/bin/env python3
"""PR #16 — 모달 겹침(z-index) · PC HSE AI 창 크기 조절 · 히어로 카드 클릭 이동 검증.

  python3 tests/pr16_modal_ai_size.py [--shots]

로컬 정적 서버 + Chromium 으로 확인한다.
  A) 390×844 : 상세 모달(#detailModal)이 sticky 헤더(z-index 60) 위에 뜨고,
     제목·✕ 닫기 단추가 실제로 눌리는지(엘리먼트 최상단 판정) + 가로 넘침 0
  B) 1440×900 : HSE AI 패널 기본 크기 → 좌상단/좌측/상단 드래그 리사이즈 실측
     → localStorage 저장 → 새로고침·edu·jsa 이동 뒤에도 같은 크기
     → 「넓게/기본」 버튼 → 390px 로 좁히면 인라인 크기 제거(가로 넘침 0)
  C) 1440×900 : 히어로 「조치 필요」·「시행 예정 전체 N건 보기 →」·3칸(법령·사고·뉴스)
     클릭 시 브리핑 탭 전환 + 목록으로 스크롤 + 필터된 결과가 화면에 보이는지
결과: deliverables/pr16-verify/ai-size-report.json, 스크린샷(shot-*.png)
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('PR16_SIZE_PORT', '8866'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'deliverables', 'pr16-verify')
SHOTS = '--shots' in sys.argv
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
os.makedirs(OUT, exist_ok=True)

from playwright.sync_api import sync_playwright  # noqa: E402

CHECKS = []


def check(name, ok, detail=''):
    CHECKS.append({'name': name, 'ok': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + name + ((' — ' + str(detail)) if detail else ''))


def shot(pg, name):
    if not SHOTS:
        return ''
    path = os.path.join(OUT, 'shot-' + name + '.png')
    pg.screenshot(path=path)
    return path


threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)
BASE = f'http://127.0.0.1:{PORT}'

# 모달이 헤더에 가려지는지 — 그 좌표의 최상단 엘리먼트가 모달 안인지로 판정
TOPMOST_JS = """(sel) => {
  const m = document.querySelector(sel);
  const card = m.firstElementChild;
  const head = document.querySelector('.uh-header');
  const btn = card.querySelector('button[aria-label="닫기"], button[aria-label^="닫기"]');
  const title = card.querySelector('h2, h1');
  const inside = (el) => !!(el && m.contains(el));
  const at = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const e = document.elementFromPoint(Math.round(r.left + Math.min(r.width / 2, 40)), Math.round(r.top + r.height / 2));
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), hit: e ? (e.id || e.className || e.tagName) : '', inside: inside(e) };
  };
  const cr = card.getBoundingClientRect();
  return {
    modalZ: getComputedStyle(m).zIndex, headZ: getComputedStyle(head).zIndex,
    headBottom: Math.round(head.getBoundingClientRect().bottom),
    cardTop: Math.round(cr.top), cardBottom: Math.round(cr.bottom),
    btn: at(btn), title: at(title),
    bodyScrollW: document.documentElement.scrollWidth, innerW: window.innerWidth
  };
}"""

SIZE_JS = """() => {
  const p = document.getElementById('hseAgentPanel');
  const r = p.getBoundingClientRect();
  const grip = (k) => { const g = p.querySelector('.hb-ai-rs-' + k); const b = g ? g.getBoundingClientRect() : null;
    return { display: g ? getComputedStyle(g).display : 'none', w: b ? Math.round(b.width) : 0, h: b ? Math.round(b.height) : 0 }; };
  let saved = null; try { saved = localStorage.getItem('hse.aiPanel.size'); } catch (e) {}
  return {
    w: Math.round(r.width), h: Math.round(r.height),
    left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom),
    inlineW: p.style.width, inlineH: p.style.height, sized: p.classList.contains('is-sized'),
    saved: saved, btnText: (document.getElementById('hseAgentSize') || {}).textContent,
    gripNW: grip('nw'), gripW: grip('w'), gripN: grip('n'),
    innerW: window.innerWidth, innerH: window.innerHeight,
    scrollW: document.documentElement.scrollWidth,
    threadMinH: getComputedStyle(document.getElementById('hseAgentThread')).minHeight,
    overflow: p.scrollHeight > p.clientHeight + 2 || p.scrollWidth > p.clientWidth + 2
  };
}"""


def drag(pg, sel, dx, dy):
    box = pg.locator(sel).bounding_box()
    if not box:
        return False
    x = box['x'] + box['width'] / 2
    y = box['y'] + box['height'] / 2
    pg.mouse.move(x, y)
    pg.mouse.down()
    steps = 12
    for i in range(1, steps + 1):
        pg.mouse.move(x + dx * i / steps, y + dy * i / steps)
    pg.mouse.up()
    pg.wait_for_timeout(220)
    return True


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    errors = []

    # ================= A) 390×844 상세 모달 =================
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.on('pageerror', lambda e: errors.append('mobile: ' + str(e)))
    pg.goto(BASE + '/index.html', wait_until='load')
    pg.wait_for_function("typeof window.HU === 'object' && typeof window.HU.openDetail === 'function'")
    pg.wait_for_timeout(1500)
    pg.evaluate("HU.openDetail('20261214-1')")
    pg.wait_for_timeout(450)
    a = pg.evaluate(TOPMOST_JS, '#detailModal')
    check('A1 상세 모달 z-index 가 헤더(60)보다 위', int(a['modalZ']) > int(a['headZ']) >= 60,
          f"modal {a['modalZ']} > header {a['headZ']}")
    check('A2 모달 상단이 화면 안 (rect.top >= 0)', a['cardTop'] >= 0, f"top {a['cardTop']}px")
    check('A3 제목 지점 최상단 엘리먼트가 모달 안', bool(a['title'] and a['title']['inside']),
          f"title top {a['title'] and a['title']['top']} hit {a['title'] and a['title']['hit']}")
    check('A4 ✕ 닫기 지점 최상단 엘리먼트가 모달 안(헤더에 안 가림)', bool(a['btn'] and a['btn']['inside']),
          f"btn top {a['btn'] and a['btn']['top']} (헤더 bottom {a['headBottom']}) hit {a['btn'] and a['btn']['hit']}")
    check('A5 모바일 가로 넘침 0', a['bodyScrollW'] <= a['innerW'], f"scrollW {a['bodyScrollW']} / innerW {a['innerW']}")
    a_shot = shot(pg, 'mobile-390-detail-modal')
    # 실제로 눌러서 닫히는지
    pg.click('#detailModal button[aria-label="닫기"]', timeout=4000)
    pg.wait_for_timeout(400)
    check('A6 ✕ 닫기 단추 실제 클릭으로 모달 닫힘',
          pg.evaluate("document.getElementById('detailModal').classList.contains('hidden')"))

    # 모바일 AI 패널 — 가로 넘침 없음 + 인라인 크기 없음
    pg.evaluate('HAI.open()')
    pg.wait_for_timeout(400)
    m = pg.evaluate(SIZE_JS)
    check('A7 모바일 AI 패널: 인라인 width/height 없음', m['inlineW'] == '' and m['inlineH'] == '',
          f"inlineW '{m['inlineW']}' inlineH '{m['inlineH']}'")
    check('A8 모바일 AI 패널: 가로 넘침 0', m['scrollW'] <= m['innerW'] and m['w'] <= m['innerW'],
          f"panel {m['w']}px, scrollW {m['scrollW']} / innerW {m['innerW']}")
    check('A9 모바일: 리사이즈 손잡이 숨김', m['gripNW']['display'] == 'none' and m['gripW']['display'] == 'none',
          f"nw {m['gripNW']['display']} w {m['gripW']['display']}")
    a7_shot = shot(pg, 'mobile-390-ai-panel')
    pg.close()

    # ================= B) 1440×900 AI 창 크기 조절 =================
    pg = b.new_page(viewport={'width': 1440, 'height': 900})
    pg.on('pageerror', lambda e: errors.append('desktop: ' + str(e)))
    pg.goto(BASE + '/index.html', wait_until='load')
    pg.wait_for_function("typeof window.HU === 'object' && typeof window.HAI === 'object'")
    pg.wait_for_timeout(1200)
    pg.evaluate('HAI.open()')
    pg.wait_for_timeout(350)
    s0 = pg.evaluate(SIZE_JS)
    # 2026-12-16: 데스크톱 기본 크기 = 폭 clamp(440px, 34vw, 520px) · 높이 min(760px, 86dvh), 오른쪽·아래 24px 도킹
    exp_w0 = round(max(440, min(1440 * 0.34, 520)))
    exp_h0 = round(min(760, 900 * 0.86))
    check('B1 PC 기본 크기(폭 440~520 · 높이 min(760, 86dvh))', s0['w'] == exp_w0 and s0['h'] == exp_h0,
          f"{s0['w']}×{s0['h']} (기대 {exp_w0}×{exp_h0})")
    check('B2 손잡이 3개 표시(nw·w·n)', all(s0[k]['display'] != 'none' for k in ('gripNW', 'gripW', 'gripN')),
          f"nw {s0['gripNW']['w']}×{s0['gripNW']['h']}, w {s0['gripW']['w']}×{s0['gripW']['h']}, n {s0['gripN']['w']}×{s0['gripN']['h']}")
    check('B3 기본 상태: localStorage 비어 있음', s0['saved'] is None, str(s0['saved']))
    before_shot = shot(pg, 'pc-1440-ai-default')

    # 좌상단 모서리(nw) — 왼쪽·위로 240·200
    ok = drag(pg, '#hseAgentPanel .hb-ai-rs-nw', -240, -200)
    s1 = pg.evaluate(SIZE_JS)
    check('B4 좌상단 드래그: 폭 +240·높이 +200 (한도 내)',
          ok and abs(s1['w'] - (s0['w'] + 240)) <= 2 and abs(s1['h'] - min(s0['h'] + 200, s1['h'])) <= 2,
          f"{s0['w']}×{s0['h']} → {s1['w']}×{s1['h']}")
    check('B5 좌상단 드래그: 오른쪽·아래 모서리는 그대로(오른쪽 아래 고정)',
          abs(s1['right'] - s0['right']) <= 1 and abs(s1['bottom'] - s0['bottom']) <= 1,
          f"right {s0['right']}→{s1['right']}, bottom {s0['bottom']}→{s1['bottom']}")
    after_shot = shot(pg, 'pc-1440-ai-resized')

    # 왼쪽 가장자리(w) — 폭만
    drag(pg, '#hseAgentPanel .hb-ai-rs-w', -80, 0)
    s2 = pg.evaluate(SIZE_JS)
    check('B6 좌측 가장자리 드래그: 폭만 +80', abs(s2['w'] - (s1['w'] + 80)) <= 2 and abs(s2['h'] - s1['h']) <= 1,
          f"{s1['w']}×{s1['h']} → {s2['w']}×{s2['h']}")

    # 위 가장자리(n) — 높이만
    drag(pg, '#hseAgentPanel .hb-ai-rs-n', 0, -60)
    s3 = pg.evaluate(SIZE_JS)
    expect_h = min(s2['h'] + 60, 900 - 24 - 20)   # 화면 위/아래 여백(20·24px) 안에서 멈춘다
    check('B7 상단 가장자리 드래그: 높이만 +60(화면 한도에서 멈춤)',
          abs(s3['h'] - expect_h) <= 2 and abs(s3['w'] - s2['w']) <= 1,
          f"{s2['w']}×{s2['h']} → {s3['w']}×{s3['h']} (기대 높이 {expect_h})")
    saved = json.loads(s3['saved']) if s3['saved'] else {}
    check('B8 localStorage 에 {width,height} 저장', saved.get('w') == s3['w'] and saved.get('h') == s3['h'],
          str(s3['saved']))
    check('B9 내부 레이아웃: 패널 넘침 없음(헤더·대화·입력창)', not s3['overflow'],
          f"overflow={s3['overflow']} threadMinH={s3['threadMinH']}")

    # 최소 크기 한도
    drag(pg, '#hseAgentPanel .hb-ai-rs-nw', 900, 900)
    s4 = pg.evaluate(SIZE_JS)
    check('B10 최소 크기 한도(340×420)', s4['w'] >= 340 and s4['h'] >= 420, f"{s4['w']}×{s4['h']}")
    check('B10b 최소 크기에서도 내부 레이아웃이 잘리지 않음(넘침 0)',
          not s4['overflow'] and s4['threadMinH'] in ('0px', '0'), f"overflow={s4['overflow']}, threadMinH={s4['threadMinH']}")
    # 다시 키워 저장 (이후 유지 검사 기준)
    drag(pg, '#hseAgentPanel .hb-ai-rs-nw', -180, -140)
    s5 = pg.evaluate(SIZE_JS)
    keep = (s5['w'], s5['h'])

    # 새로고침 → 유지
    pg.reload(wait_until='load')
    pg.wait_for_function("typeof window.HAI === 'object'")
    pg.wait_for_timeout(900)
    pg.evaluate('HAI.open()')
    pg.wait_for_timeout(350)
    r1 = pg.evaluate(SIZE_JS)
    check('B11 새로고침 후에도 같은 크기', (r1['w'], r1['h']) == keep, f"{keep} → {(r1['w'], r1['h'])}")

    # 다른 페이지(edu.html) → 유지
    pg.goto(BASE + '/edu.html', wait_until='load')
    pg.wait_for_timeout(900)
    pg.evaluate('HAI.open()')
    pg.wait_for_timeout(350)
    e1 = pg.evaluate(SIZE_JS)
    check('B12 edu.html 로 이동해도 같은 크기', (e1['w'], e1['h']) == keep, f"{keep} → {(e1['w'], e1['h'])}")
    edu_shot = shot(pg, 'pc-1440-ai-size-edu')

    # jsa.html → 유지
    pg.goto(BASE + '/jsa.html', wait_until='load')
    pg.wait_for_timeout(1100)
    pg.evaluate('HAI.open()')
    pg.wait_for_timeout(350)
    j1 = pg.evaluate(SIZE_JS)
    check('B13 jsa.html 로 이동해도 같은 크기', (j1['w'], j1['h']) == keep, f"{keep} → {(j1['w'], j1['h'])}")

    # 넓게 / 기본 버튼
    pg.goto(BASE + '/index.html', wait_until='load')
    pg.wait_for_timeout(1000)
    pg.evaluate('HAI.open()')
    pg.wait_for_timeout(300)
    pg.click('#hseAgentSize')
    pg.wait_for_timeout(300)
    w1 = pg.evaluate(SIZE_JS)
    check('B14 「넓게」: 폭 720·높이 화면 끝까지', w1['w'] == 720 and w1['h'] >= 900 - 24 - 20 - 2,
          f"{w1['w']}×{w1['h']} (innerH {w1['innerH']})")
    check('B15 「넓게」 뒤 버튼 글자가 「기본」', w1['btnText'].strip() == '기본', w1['btnText'])
    wide_shot = shot(pg, 'pc-1440-ai-wide')
    pg.click('#hseAgentSize')
    pg.wait_for_timeout(300)
    w2 = pg.evaluate(SIZE_JS)
    check('B16 「기본」: 기본 크기 복귀 + 저장값 삭제', w2['w'] == exp_w0 and w2['h'] == exp_h0 and w2['saved'] is None,
          f"{w2['w']}×{w2['h']}, saved {w2['saved']}")

    # 창 크기 리사이즈 보정 — 아주 작은 PC 폭에서도 화면 안
    drag(pg, '#hseAgentPanel .hb-ai-rs-nw', -600, -600)   # 크게 키운 뒤
    pg.set_viewport_size({'width': 900, 'height': 700})
    pg.wait_for_timeout(500)
    rsz = pg.evaluate(SIZE_JS)
    check('B17 창이 작아져도 화면 밖으로 넘치지 않음', rsz['w'] <= 900 and rsz['h'] <= 700 and rsz['left'] >= 0 and rsz['top'] >= 0,
          f"{rsz['w']}×{rsz['h']} at ({rsz['left']},{rsz['top']}) in 900×700")
    # 모바일 폭으로 좁히면 인라인 크기 제거
    pg.set_viewport_size({'width': 390, 'height': 844})
    pg.wait_for_timeout(500)
    small = pg.evaluate(SIZE_JS)
    check('B18 390px 로 좁히면 인라인 크기 제거 + 가로 넘침 0',
          small['inlineW'] == '' and small['inlineH'] == '' and small['scrollW'] <= small['innerW'] and small['w'] <= small['innerW'],
          f"inline '{small['inlineW']}'x'{small['inlineH']}', panel {small['w']}, scrollW {small['scrollW']}")
    # PC 로 되돌리면 저장한 크기 복귀
    pg.set_viewport_size({'width': 1440, 'height': 900})
    pg.wait_for_timeout(500)
    back = pg.evaluate(SIZE_JS)
    check('B19 PC 로 되돌리면 저장한 크기 다시 적용', back['sized'] and back['w'] > 600,
          f"{back['w']}×{back['h']}")

    # ================= C) 히어로 카드 → 브리핑 목록 이동 =================
    pg.goto(BASE + '/index.html', wait_until='load')
    pg.wait_for_function("typeof window.HU === 'object' && typeof window.HU.setDday === 'function'")
    pg.wait_for_timeout(1500)

    def panel_state():
        return pg.evaluate("""() => {
          const p = document.getElementById('panel-briefing');
          const f = document.getElementById('feedContainer');
          const cards = f ? f.querySelectorAll('.mx-card, article.hb-acard') : [];
          const first = cards[0] ? cards[0].getBoundingClientRect() : null;
          const chips = document.getElementById('ddayChips');
          const on = chips ? chips.querySelector('.is-on') : null;
          const subs = chips ? Array.from(chips.querySelectorAll('.hb-chip-dday-sub')) : [];
          const info = document.querySelector('#pager-briefing-top .hb-pager-info');
          const total = info ? (info.querySelector('b') || {}).textContent : '';
          const hidden = p.classList.contains('hidden');
          return {
            hidden, panelTop: Math.round(p.getBoundingClientRect().top),
            scrollY: Math.round(window.scrollY), cards: cards.length,
            firstTop: first ? Math.round(first.top) : null,
            chip: on ? on.textContent.trim() : '',
            subs: subs.map((b) => (b.classList.contains('is-on') ? '*' : '') + b.textContent.trim()),
            total: total, hash: location.hash
          };
        }""")

    st0 = panel_state()
    # state.dday 는 내부 변수라 화면(칩·카드)으로 확인한다
    pg.evaluate("window.scrollTo(0, 0)")
    pg.wait_for_timeout(200)
    pg.click('#kpiSection .mx-nums button[data-tone="due"]')
    pg.wait_for_timeout(1100)
    c1 = panel_state()
    check('C1 「조치 필요」 클릭: 브리핑 목록이 화면에 들어옴',
          (not c1['hidden']) and -2 <= c1['panelTop'] <= 160,
          f"panelTop {st0['panelTop']} → {c1['panelTop']} (scrollY {c1['scrollY']})")
    check('C2 「조치 필요」 클릭: 시행 예정 필터가 켜짐(토글 숫자 중복 없음)',
          c1['chip'] == '시행 예정', f"chip '{c1['chip']}', 하위 {c1['subs']}")
    sub_total = ''.join(ch for ch in (c1['subs'][0] if c1['subs'] else '') if ch.isdigit())
    check('C2b 「전체 N건」이 기본 선택 + 목록 합계가 전체 건수',
          bool(c1['subs']) and c1['subs'][0].startswith('*') and '전체' in c1['subs'][0]
          and sub_total == c1['total'] and c1['total'] not in ('', '0'),
          f"하위 {c1['subs']} / 페이지 전체 {c1['total']}건")
    check('C3 「조치 필요」 클릭: 필터된 카드가 실제로 보임',
          c1['cards'] > 0 and c1['firstTop'] is not None and c1['firstTop'] < 900,
          f"{c1['cards']}건, 첫 카드 top {c1['firstTop']}")
    check('C4 「조치 필요」 클릭: 해시가 #briefing', c1['hash'] == '#briefing', c1['hash'])
    due_shot = shot(pg, 'pc-1440-hero-due-briefing')

    pg.evaluate("window.scrollTo(0, 0)")
    pg.wait_for_timeout(300)
    pg.click('#kpiSection .mx-today-foot button')
    pg.wait_for_timeout(1100)
    c2 = panel_state()
    check('C5 「시행 예정 전체 N건 보기」 클릭: 목록이 화면에 들어옴', -2 <= c2['panelTop'] <= 160,
          f"panelTop {c2['panelTop']} (scrollY {c2['scrollY']})")
    check('C6 「시행 예정 전체」 클릭: 카드가 보임', c2['cards'] > 0 and c2['firstTop'] < 900,
          f"{c2['cards']}건, 첫 카드 top {c2['firstTop']}")
    foot_shot = shot(pg, 'pc-1440-hero-foot-briefing')

    for tone, label in (('law', '법령 개정'), ('accident', '주요 사고'), ('news', 'HSE 뉴스')):
        pg.evaluate("window.scrollTo(0, 0)")
        pg.wait_for_timeout(300)
        pg.click(f'#kpiSection .mx-nums button[data-tone="{tone}"]')
        pg.wait_for_timeout(1100)
        cc = panel_state()
        check(f'C7 {label} 카드: 브리핑 목록이 화면에 들어옴', -2 <= cc['panelTop'] <= 160 and cc['cards'] > 0,
              f"panelTop {cc['panelTop']}, {cc['cards']}장, 첫 카드 top {cc['firstTop']}, 전체 {cc['total']}건")
    law_shot = shot(pg, 'pc-1440-hero-law-briefing')

    # ================= D) 포털 홈 「주요 법령·의무이행 D-Day」 클릭 =================
    pg.evaluate("HU.go('briefing'); HU.resetFilters(); window.scrollTo(0, 0)")
    pg.wait_for_timeout(700)
    rows = pg.evaluate("""() => {
      const ul = document.getElementById('ddayList');
      const btns = ul ? ul.querySelectorAll('button[data-dday-id]') : [];
      const b0 = btns[0];
      const more = ul ? ul.querySelector('button.dday-row-more') : null;
      const cs = b0 ? getComputedStyle(b0) : null;
      const r = b0 ? b0.getBoundingClientRect() : null;
      return {
        n: btns.length, more: !!more,
        cursor: cs ? cs.cursor : '', tag: b0 ? b0.tagName : '',
        id: b0 ? b0.getAttribute('data-dday-id') : '',
        title: b0 ? b0.textContent.replace(/\s+/g, ' ').trim().slice(0, 40) : '',
        visible: !!(r && r.width > 100 && r.height > 20),
        moreText: more ? more.textContent.replace(/\s+/g, ' ').trim() : ''
      };
    }""")
    check('D1 D-Day 항목이 버튼이고 손가락 커서', rows['n'] >= 1 and rows['tag'] == 'BUTTON' and rows['cursor'] == 'pointer',
          f"{rows['n']}건, tag {rows['tag']}, cursor {rows['cursor']}")
    check('D2 D-Day 항목이 화면에 보임', rows['visible'], rows['title'])
    pg.click('#ddayList button[data-dday-id]')
    pg.wait_for_timeout(450)
    modal = pg.evaluate("""() => {
      const m = document.getElementById('wsDdayModal');
      const t = document.getElementById('wsDdayTitle');
      return { on: m.classList.contains('on'), open: getComputedStyle(m).display !== 'none',
               title: t ? t.textContent : '', z: getComputedStyle(m).zIndex };
    }""")
    check('D3 D-Day 항목 클릭 → 일정 상세 모달', modal['on'] and modal['open'], json.dumps(modal, ensure_ascii=False))
    check('D4 모달 z-index 가 헤더(60)보다 위', int(modal['z']) > 60, modal['z'])
    dday_shot = shot(pg, 'pc-1440-dday-item-modal')
    pg.evaluate('HU.closeDday()')
    pg.wait_for_timeout(300)
    pg.evaluate("window.scrollTo(0, 0)")
    pg.wait_for_timeout(200)
    if rows['more']:
        pg.click('#ddayList button.dday-row-more')
        pg.wait_for_timeout(600)
        ws = pg.evaluate("""() => ({ view: document.body.getAttribute('data-portal-view'),
          gate: !(document.getElementById('workspaceGate') || {}).hidden,
          panel: !(document.getElementById('workspaceView') || {}).hidden })""")
        check('D5 「외 N건 — 작업공간에서 전체 보기」 → 작업공간(게스트는 안내)', ws['view'] == 'workspace' and (ws['gate'] or ws['panel']),
              json.dumps(ws, ensure_ascii=False))
        pg.evaluate("HU.setPortalView('portal', true)")
        pg.wait_for_timeout(300)
    else:
        check('D5 「외 N건」 줄', True, '6건 이하라 없음')

    # ================= E) 4개 페이지 헤더 메뉴 정리 =================
    MENU_JS = """() => {
      const order = (root, sel) => root ? Array.from(root.querySelectorAll(sel)).map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim()) : [];
      const panelField = document.getElementById('uhPanelField');
      const sheetField = document.getElementById('uhSheetField');
      const panelToday = document.getElementById('uhPanelToday');
      const sheetToday = document.getElementById('uhSheetToday');
      const drawer = document.querySelector('.uh-drawer');
      const groups = drawer ? Array.from(drawer.querySelectorAll('.uh-dgroup-t')).map((p) => ({
        t: (p.textContent || '').trim(),
        items: Array.from(p.parentElement.querySelectorAll('.uh-dlist a, .uh-dlist button')).map((a) => (a.textContent || '').trim()),
        sub: Array.from(p.parentElement.querySelectorAll('.uh-dlist-sub')).map((x) => x.textContent.trim())
      })) : [];
      const subTop = panelField && panelField.querySelector('.uh-panel-sub');
      const calcA = panelField && panelField.querySelector('a[href="index.html#calc"]');
      return {
        panelField: order(panelField, 'a > span > b'),
        panelFieldSub: subTop ? subTop.textContent.trim() : '',
        panelSubAboveCalc: !!(subTop && calcA && (subTop.compareDocumentPosition(calcA) & Node.DOCUMENT_POSITION_FOLLOWING)),
        sheetField: order(sheetField, 'a > span > b'),
        sheetFieldSub: sheetField ? Array.from(sheetField.querySelectorAll('.uh-sheet-sub')).map((x) => x.textContent.trim()) : [],
        panelToday: order(panelToday, 'a > span > b'),
        sheetToday: order(sheetToday, 'a > span > b'),
        drawerGroups: groups,
        lessonsHref: !!document.querySelector('#uhPanelToday a[href="index.html#lessons"], #uhPanelToday a[data-hb-key="lessons"]')
      };
    }"""
    want_field = ['AI JSA', '위험성평가', '안전보건교육', '내 작업공간', '안전계산기', 'PSM·화관법 점검']
    for page in ('index.html', 'edu.html', 'risk.html', 'jsa.html'):
        pg.goto(BASE + '/' + page, wait_until='load')
        pg.wait_for_timeout(700)
        mm = pg.evaluate(MENU_JS)
        today_ok = ('사고사례·Lessons' in mm['panelToday'] and '사고사례·Lessons' in mm['sheetToday']
                    and mm['panelToday'].index('사고사례·Lessons') == mm['panelToday'].index('주요 사고') + 1)
        check(f'E1 {page}: 오늘의 HSE 「주요 사고」 바로 아래 「사고사례·Lessons」',
              today_ok and mm['lessonsHref'],
              f"드롭다운 {mm['panelToday']}")
        check(f'E2 {page}: 현장 실무 순서 + [실무 도구] 소그룹',
              mm['panelField'] == want_field and mm['sheetField'] == want_field
              and mm['panelFieldSub'] == '실무 도구' and mm['sheetFieldSub'] == ['실무 도구']
              and mm['panelSubAboveCalc'],
              f"드롭다운 {mm['panelField']} / 시트 {mm['sheetField']} / 소제목 {mm['panelFieldSub']}")
        dg = {g['t']: g for g in mm['drawerGroups']}
        dfield = dg.get('현장 실무', {'items': [], 'sub': []})
        check(f'E3 {page}: 햄버거 드로어도 같은 순서·소그룹',
              dfield['items'] == want_field and dfield['sub'] == ['실무 도구']
              and '사고사례·Lessons' in dg.get('오늘의 HSE', {'items': []})['items'],
              f"현장 실무 {dfield['items']} / 소제목 {dfield['sub']}")
    # 포털 홈 4대 축 바로가기 줄
    pg.goto(BASE + '/index.html', wait_until='load')
    pg.wait_for_timeout(1200)
    tools = pg.evaluate("""() => ({
      title: (document.getElementById('mxToolsTitle') || {}).textContent || '',
      sub: (document.querySelector('#mxToolsTitle + p') || document.querySelector('.mx-tools-sec p') || {}).textContent || '',
      chips: Array.from(document.querySelectorAll('.mx-toolrow .mx-toolchip')).map((a) => ({
        t: (a.textContent || '').replace(/\s+/g, ' ').trim(), href: a.getAttribute('href') }))
    })""")
    check('E4 포털 홈 바로가기 줄: 제목·부제가 4대 축과 일치',
          '업무관련 툴' not in (tools['title'] + tools['sub']) and '4대 축' in tools['title']
          and all(k in tools['sub'] for k in ('오늘의 HSE', '현장 실무')),
          f"{tools['title']} / {tools['sub'].strip()}")
    check('E5 포털 홈 바로가기 칩 6개·href 정상·4대 축 순서',
          len(tools['chips']) == 6 and all(c['href'] for c in tools['chips'])
          and [c['t'] for c in tools['chips']][0] == '사고사례·Lessons'
          and [c['t'] for c in tools['chips']][-1] == '소통·게시판',
          str([c['t'] for c in tools['chips']]))
    menu_shot = shot(pg, 'pc-1440-mx-tools')
    # 모바일 시트 화면 확인
    pg.set_viewport_size({'width': 390, 'height': 844})
    pg.wait_for_timeout(500)
    pg.click('.uh-axis[data-uh-axis="field"]')
    pg.wait_for_timeout(400)
    sheet_shot = shot(pg, 'mobile-390-menu-field-sheet')
    opened = pg.evaluate("() => { const s = document.getElementById('uhSheetField'); return !!s && !s.hidden; }")
    check('E6 390px: 현장 실무 시트가 열림', opened, f"open {opened}")

    check('C8 콘솔/페이지 오류 0건', len(errors) == 0, '; '.join(errors[:4]))

    report = {
        'checks': CHECKS,
        'passed': sum(1 for c in CHECKS if c['ok']),
        'total': len(CHECKS),
        'screens': {k: v for k, v in {
            'mobile_detail': a_shot, 'mobile_ai': a7_shot, 'pc_default': before_shot,
            'pc_resized': after_shot, 'pc_wide': wide_shot, 'edu': edu_shot,
            'hero_due': due_shot, 'hero_foot': foot_shot, 'hero_law': law_shot,
            'dday_item': dday_shot, 'mx_tools': menu_shot, 'mobile_sheet': sheet_shot}.items() if v},
        'sizes': {'default': [s0['w'], s0['h']], 'after_nw': [s1['w'], s1['h']],
                  'after_w': [s2['w'], s2['h']], 'after_n': [s3['w'], s3['h']]},
        'errors': errors
    }
    with open(os.path.join(OUT, 'ai-size-report.json'), 'w', encoding='utf-8') as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print(f"\n{report['passed']}/{report['total']} passed")
    check('전체', report['passed'] == report['total'], f"{report['passed']}/{report['total']}")
    b.close()

sys.exit(0 if all(c['ok'] for c in CHECKS) else 1)
