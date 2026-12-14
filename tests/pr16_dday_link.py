#!/usr/bin/env python3
"""PR #16 — 시행 예정 일정(D-Day)의 「관련 브리핑 검색」 연결 검증.

  python3 tests/pr16_dday_link.py [--shots]

로컬 정적 서버 + Chromium(1440x900)으로 확인한다.
  1) data/hseData.json 의 모든 ddays 에 대해 HU.ddayLinks() 전수 점검(연결 0건이 몇 건인지)
  2) '인체등유해성물질 지정고시(64종) 의견 마감' 클릭 → 관련 브리핑 검색
     → 0건 화면이 아니라 2026-120 브리핑(20261207-2) 상세가 열리고, 목록 카드가 강조되는지
  3) 공고번호가 본문에 없는 일정(d5) → 핵심어 검색으로 관련 브리핑이 뜨는지
  4) 시험 일정(d7) → 모달 안 안내 + 「HSE AI에게 묻기」·「브리핑 목록에서 찾기」 동작
  5) 목록 필터(시행 예정 D-7, 분류)가 남아 있어도 대상 브리핑이 보이는지
결과: deliverables/pr16-verify/dday-link.json
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('DDAY_PORT', '8844'))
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


threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

BASE = f'http://127.0.0.1:{PORT}/index.html'
STUB_JS = """() => {
  const s = { user: { id: 'stub-user', email: 'stub@example.com', user_metadata: { name: '스텁회원' } } };
  if (window.HB) {
    HB.session = () => s; HB.sessionReady = () => true;
    HB.role = () => 'member'; HB.roleReady = () => true; HB.roleText = () => '정회원';
  }
  if (window.HU) HU.paintWorkspaceAccess();
  return true;
}"""

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1440, 'height': 900})
    errors = []
    net_fail = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('response', lambda r: net_fail.append((r.status, r.url)) if r.status >= 400 else None)
    pg.goto(BASE + '#workspace', wait_until='networkidle')
    pg.wait_for_function('window.HU && window.HU.ddayLinks')
    pg.evaluate(STUB_JS)
    pg.wait_for_timeout(300)

    # ---- 1) 전수 점검 ----------------------------------------------------
    links = pg.evaluate('HU.ddayLinks()')
    zero = [x for x in links if not x['candidates']]
    check('ddays 전수 점검 실행', len(links) == 11, f"{len(links)}건")
    check('연결 0건은 시험 일정 2건뿐', sorted(x['id'] for x in zero) == ['d7', 'd9'],
          ', '.join(f"{x['id']}:{x['title']}({x['candidates']},score {x['score']})" for x in links))
    d2 = next((x for x in links if x['id'] == 'd2'), None)
    check('d2(인체등유해성물질 64종) → 20261207-2', d2 and d2['top'] == '20261207-2', json.dumps(d2, ensure_ascii=False))

    # ---- 2) 실제 클릭 흐름: d2 -------------------------------------------
    #  PR #17 부터 '내 작업실'에서 누르면 포털로 나가지 않고 작업실 위에 모달만 연다
    #  (그 동작은 tests/pr17_workspace_stay_save.py 가 검증). 여기서는 PR #16 이 고친
    #  '포털 홈에서 눌렀을 때' 의 브리핑 탭 강조·검색어·상세 동작을 그대로 확인한다.
    pg.evaluate("HU.setPortalView('workspace')")
    pg.wait_for_timeout(400)
    row = pg.query_selector('#wsDdayList [data-dday-id="d2"]')
    check('작업공간에 d2 행이 보임', row is not None)
    pg.evaluate("HU.setPortalView('portal', true)")
    pg.wait_for_timeout(250)
    pg.evaluate("HU.openDday('d2')")
    pg.wait_for_selector('#wsDdayModal.on', timeout=3000)
    check('D-Day 모달 열림', pg.is_visible('#wsDdayTitle'))
    pg.click('#wsDdayModal .uh-dday-foot .uh-btn-primary')
    pg.wait_for_timeout(600)
    modal_open = pg.evaluate("document.getElementById('detailModal').classList.contains('hidden') === false")
    title = pg.evaluate("document.getElementById('detailTitle').textContent")
    src = pg.evaluate("document.getElementById('detailSourceMeta').textContent")
    q = pg.evaluate("document.getElementById('searchInput').value")
    state_q = pg.evaluate("document.querySelector('#feedContainer .hb-state-title') ? document.querySelector('#feedContainer .hb-state-title').textContent : ''")
    hit = pg.evaluate("document.querySelectorAll('#feedContainer .mx-card.is-dday-hit').length")
    hit_id = pg.evaluate("(document.querySelector('#feedContainer .mx-card.is-dday-hit')||{getAttribute:()=>''}).getAttribute('data-brief-id')")
    check('상세 모달이 실제 브리핑으로 열림', modal_open and '인체등유해성물질' in title, f"{title} / {src}")
    check('0건 화면이 아님', '없습니다' not in state_q, state_q or '(결과 카드 있음)')
    check('검색어는 짧은 키워드', q in ('2026-120', '인체등유해성물질', '지정고시', '64종'), q)
    check('목록 카드 강조(1순위)', hit == 1 and hit_id == '20261207-2', f'{hit}건 / {hit_id}')
    if SHOTS:
        pg.screenshot(path=os.path.join(OUT, 'dday-d2-detail-1440x900.png'))
    pg.evaluate("HU.closeDetail(true)")
    pg.wait_for_timeout(300)

    # 뒤로가기가 깨지지 않는지(상세 닫기 히스토리)
    check('상세 닫힘', pg.evaluate("document.getElementById('detailModal').classList.contains('hidden')"))

    # ---- 2-b) 연결되는 9건 전수 클릭 점검 ---------------------------------
    rows = []
    for x in links:
        if not x['top']:
            continue
        pg.evaluate(f"HU.setPortalView('portal', true); HU.openDday('{x['id']}')")
        pg.wait_for_selector('#wsDdayModal.on', timeout=3000)
        pg.click('#wsDdayModal .uh-dday-foot .uh-btn-primary')
        pg.wait_for_timeout(450)
        r = pg.evaluate("(() => ({ d: (()=>{const m=document.getElementById('detailModal'); return m && !m.classList.contains('hidden') ? document.getElementById('detailTitle').textContent : '';})(), h: document.querySelectorAll('#feedContainer .mx-card.is-dday-hit').length, hid: (document.querySelector('#feedContainer .mx-card.is-dday-hit')||{getAttribute:()=>''}).getAttribute('data-brief-id'), q: document.getElementById('searchInput').value, n: document.querySelectorAll('#feedContainer .mx-card').length, msg: (document.getElementById('mxSearchMsg')||{}).textContent||'' }))()")
        ok_one = r['h'] == 1 and r['hid'] == x['top'] and r['d'] and '없습니다' not in r['msg']
        rows.append({'id': x['id'], 'expect': x['top'], 'query': r['q'], 'cards': r['n'], 'highlight': r['hid'], 'detail': r['d'][:40], 'ok': bool(ok_one)})
        pg.evaluate("HU.closeDetail(true)")
        pg.wait_for_timeout(250)
    bad = [r for r in rows if not r['ok']]
    check('연결된 9건 모두 상세·강조 정상', not bad, f"{len(rows) - len(bad)}/{len(rows)} " + (json.dumps(bad, ensure_ascii=False) if bad else ''))
    json.dump(rows, open(os.path.join(OUT, 'dday-link-all.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)

    # ---- 3) 공고번호가 본문에 없는 일정(d5) -------------------------------
    r5 = pg.evaluate("HU.ddayLinks().find(x => x.id === 'd5')")
    check('d5 → 20261210-9 연결', r5 and r5['top'] == '20261210-9', json.dumps(r5, ensure_ascii=False))
    check('d5 검색어는 핵심어', r5 and r5['query'] not in ('', None) and '2026-1082' != r5['query'], r5 and r5['query'])

    # ---- 4) 시험 일정(d7) — 안내 + HSE AI ---------------------------------
    pg.evaluate("HU.setPortalView('workspace')")
    pg.wait_for_timeout(300)
    pg.evaluate("HU.openDday('d7')")
    pg.wait_for_selector('#wsDdayModal.on', timeout=3000)
    pg.click('#wsDdayModal .uh-dday-foot .uh-btn-primary')
    pg.wait_for_timeout(500)
    hint_open = pg.is_visible('#wsDdayHint')
    hint_msg = pg.evaluate("document.getElementById('wsDdayHintMsg').textContent")
    still_modal = pg.evaluate("document.getElementById('wsDdayModal').classList.contains('on')")
    state_title = pg.evaluate("document.querySelector('#feedContainer .hb-state-title') ? document.querySelector('#feedContainer .hb-state-title').textContent : ''")
    check('시험 일정은 0건 화면 대신 모달 안내', hint_open and still_modal and '브리핑' in hint_msg, hint_msg[:70])
    check('시험 일정에서 0건 목록으로 보내지 않음', '없습니다' not in state_title, state_title or '(목록 이동 없음)')
    if SHOTS:
        pg.screenshot(path=os.path.join(OUT, 'dday-d7-hint-1440x900.png'))
    for sel in ('#wsDdayHint button:nth-of-type(1)', '#wsDdayHint button:nth-of-type(2)'):
        pass
    pg.click('#wsDdayHint >> text=HSE AI에게 묻기')
    pg.wait_for_timeout(900)
    panel = pg.evaluate("(() => { const el = document.getElementById('hseAgentPanel'); return el ? !el.classList.contains('hidden') : false; })()")
    ctx = pg.evaluate("(() => { const el = document.getElementById('hseAgentCtx'); return el ? el.textContent : ''; })()")
    check('「HSE AI에게 묻기」 → AI 패널 열림 + 일정 맥락', panel and '시행 예정' in ctx, ctx)
    pg.evaluate("(() => { const el = document.getElementById('hseAgentPanel'); if (el) el.classList.add('hidden'); })()")

    # ---- 4-b) 브리핑 목록에서 찾기 ---------------------------------------
    pg.evaluate("HU.openDday('d7')")
    pg.wait_for_selector('#wsDdayModal.on', timeout=3000)
    pg.click('#wsDdayModal .uh-dday-foot .uh-btn-primary')
    pg.wait_for_timeout(400)
    pg.click('#wsDdayHint >> text=브리핑 목록에서 찾기')
    pg.wait_for_timeout(600)
    cards = pg.evaluate("document.querySelectorAll('#feedContainer .mx-card').length")
    tab = pg.evaluate("document.body.getAttribute('data-portal-tab')")
    check('「브리핑 목록에서 찾기」 → 전체 목록', cards > 0 and tab == 'briefing', f'카드 {cards}건 / 탭 {tab}')

    # ---- 5) 필터가 남아 있어도 대상이 보이는지 ---------------------------
    pg.evaluate("HU.setDday('7'); HU.setSection('law'); HU.setTopic('all')")
    pg.evaluate("HU.setPortalView('portal', true); HU.openDday('d2')")
    pg.wait_for_selector('#wsDdayModal.on', timeout=3000)
    pg.click('#wsDdayModal .uh-dday-foot .uh-btn-primary')
    pg.wait_for_timeout(600)
    vis = pg.evaluate("document.querySelectorAll('#feedContainer [data-brief-id=\"20261207-2\"]').length")
    dday_state = pg.evaluate("document.querySelector('[data-dday-sub] .is-on') ? 'on' : 'off'")
    ttl = pg.evaluate("document.getElementById('detailTitle').textContent")
    check('시행 D-7 필터가 켜져 있어도 대상 브리핑 표시', vis == 1 and '인체등유해성물질' in ttl, f'카드 {vis}건 / {ttl}')
    pg.evaluate("HU.closeDetail(true)")

    # ---- 4-c) briefingId 없이도(②③) 핵심어로 찾아지는지 -----------------
    #      (DATA 는 페이지 클로저 안이라 바깥에서 못 건드린다 → 데이터 파일을 가로채 briefingId 를 지운 사본을 준다)
    data = json.load(open(os.path.join(ROOT, 'data', 'hseData.json'), encoding='utf-8'))
    for x in data['ddays']:
        x.pop('briefingId', None)
    data['ddays'].append({'id': 'dx', 'date': '2027-02-01T00:00:00+09:00', 'title': '안전보건 현황 공시 안내', 'note': ''})
    pg2 = b.new_page(viewport={'width': 1440, 'height': 900})
    pg2.route('**/data/hseData.json', lambda route: route.fulfill(
        status=200, content_type='application/json', body=json.dumps(data, ensure_ascii=False)))
    pg2.on('pageerror', lambda e: errors.append('p2:' + str(e)))
    pg2.goto(BASE + '#workspace', wait_until='networkidle')
    pg2.wait_for_function('window.HU && window.HU.ddayLinks')
    pg2.evaluate(STUB_JS)
    pg2.wait_for_timeout(300)
    links2 = pg2.evaluate('HU.ddayLinks().map(x => [x.id, x.top])')
    base = {x['id']: x['top'] for x in links}
    same = all(base.get(i) == j for i, j in links2 if i in base)
    check('briefingId 없이도 기존 11건의 1순위 동일', same, str(links2))
    pg2.evaluate("HU.setPortalView('portal', true); HU.openDday('d3')")
    pg2.wait_for_selector('#wsDdayModal.on', timeout=3000)
    pg2.click('#wsDdayModal .uh-dday-foot .uh-btn-primary')
    pg2.wait_for_timeout(600)
    t3 = pg2.evaluate("(() => { const el = document.querySelector('#feedContainer .mx-card.is-dday-hit .mx-card-title'); return el ? el.textContent : ''; })()")
    q3 = pg2.evaluate("document.getElementById('searchInput').value")
    h3 = pg2.evaluate("document.querySelectorAll('#feedContainer .mx-card.is-dday-hit').length")
    check('briefingId 없이도 d3 → 한파 집중점검 브리핑 강조', '한파' in t3 and h3 == 1, f'{q3} / {t3[:40]}')
    pg2.evaluate("HU.closeDetail(true)")

    # 1순위가 뚜렸하지 않은 일정은 상세를 열지 않고 목록으로(③)
    pg2.evaluate("HU.setPortalView('workspace'); HU.openDday('dx')")
    pg2.wait_for_selector('#wsDdayModal.on', timeout=3000)
    pg2.click('#wsDdayModal .uh-dday-foot .uh-btn-primary')
    pg2.wait_for_timeout(600)
    opened_x = pg2.evaluate("!document.getElementById('detailModal').classList.contains('hidden')")
    qx = pg2.evaluate("document.getElementById('searchInput').value")
    cards_x = pg2.evaluate("document.querySelectorAll('#feedContainer .mx-card').length")
    check('불분명한 일정은 상세 대신 키워드 검색 결과', (not opened_x) and qx and cards_x > 1, f'검색어 {qx} / 목록 {cards_x}건')
    pg2.close()

    check('자바스크립트 오류 없음', not errors, '; '.join(errors[:3]))
    # 404·501 은 로컬 정적 서버에 없는 API(/api/live-news·AI 질문 POST) 때문 — 회귀와 무관함을 함께 남긴다
    print('로컬 서버 한계로 실패한 요청:', sorted({u for _, u in net_fail}))
    b.close()

ok = sum(1 for c in CHECKS if c['ok'])
print(f'\n{ok}/{len(CHECKS)} 통과')
json.dump({'checks': CHECKS, 'links': links, 'ok': ok, 'total': len(CHECKS)},
          open(os.path.join(OUT, 'dday-link.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
sys.exit(0 if ok == len(CHECKS) else 1)
