#!/usr/bin/env python3
"""PR #14 Step 10 실측 — AI 재오픈 먹통 · 실시간 뉴스 상세 · 플로팅 버튼 겹침 · 버튼 전수.

  python3 tests/pr14_step10_check.py [--shots]

서버 스텁
  · POST /api/hse-agent  : 1.2초 뒤 응답 (무료 AI 응답 지연과 같은 '요청 진행 중' 상태 재현)
  · GET  /api/live-news  : 실시간 카드 2건(요약 있음·없음) + 실시간 사고 1건

검증(390×844 · 1440×900, 넘침은 320도)
  1) 카드 묻기 → 닫기(✕) → 같은 카드 다시 묻기 → 닫기(← 뒤로) → 다른 카드 묻기 → 닫기(브라우저 뒤로)
     → 세 번째 카드 묻기 : 요청이 진행 중이어도 매번 패널이 다시 열린다
  2) 실시간 뉴스 상세 모달 : 요약/안내 문구 + 「원문 기사 보기 ↗」 링크(href) 존재, ✕ 직후 재열기 정상
  3) AI 패널 열림 : HSE AI·↑ 숨김 / 닫힘 : 복원
  4) 그 밖의 버튼 전수 : 시행 예정·주제 필터·실시간 새로고침·페이지네이션·핵심 기능 3·업무관련 툴·
     이어서 하기·드롭다운 3종·상세/원문/관련 사고
  5) 가로 넘침 0px · JS 오류 0
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import local_server  # noqa: E402

PORT = int(os.environ.get('PR14_PORT', '8843'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
SHOTS = '--shots' in sys.argv
OUT = os.path.join(ROOT, 'deliverables', 'pr14-step10')
if SHOTS:
    os.makedirs(OUT, exist_ok=True)

AGENT_DELAY = 1.2

LIVE_B1 = 'https://example.com/live/chemical-leak'
LIVE_B2 = 'https://example.com/live/oshsa-rule'
LIVE_PAYLOAD = {
    'ok': True,
    'fetchedAt': '2026-12-14T02:10:00+09:00',
    'windowDays': 14,
    'briefings': [
        {
            'id': 'live-b-step10-1', 'date': '2026-12-14',
            'publishedAt': '2026-12-14T01:40:00+09:00',
            'category': 'safety', 'status': '속보',
            'title': '[테스트] 화학공장 배관 파열로 유해물질 누출 — 인명피해 없음',
            'summary': '지역 화학공장에서 배관 파열로 유해물질이 누출됐다. 사업장은 배관 밸브·플랜지 점검과 비상대응 절차를 우선 확인해야 한다.',
            'core': '', 'target': '', 'action': '',
            'tags': ['실시간', '누출'],
            'source': {'label': '테스트뉴스', 'url': LIVE_B1},
            'url': LIVE_B1, 'sourceName': '테스트뉴스', 'sourceUrl': LIVE_B1,
            'feed': 'test', 'isLive': True
        },
        {
            'id': 'live-b-step10-2', 'date': '2026-12-14',
            'publishedAt': '2026-12-14T01:10:00+09:00',
            'category': 'law', 'status': '뉴스',
            'title': '[테스트] 산업안전보건 규칙 개정안 입법예고 — 의견 제출 12월 26일까지',
            'summary': '',
            'core': '', 'target': '', 'action': '',
            'tags': ['실시간'],
            'source': {'label': '테스트뉴스', 'url': LIVE_B2},
            'url': LIVE_B2, 'sourceName': '테스트뉴스', 'sourceUrl': LIVE_B2,
            'feed': 'test', 'isLive': True
        }
    ],
    'accidents': [
        {
            'id': 'live-a-step10-1', 'date': '2026-12-14',
            'publishedAt': '2026-12-14T01:00:00+09:00',
            'title': '[테스트] 공장 크레인 작업 중 근로자 부상',
            'industry': '제조', 'type': '부상', 'detailType': '끼임',
            'location': '', 'casualties': '', 'cause': '', 'isMajor': False,
            'summary': '크레인 인양 작업 중 근로자가 부상을 입었다.',
            'sourceName': '테스트뉴스', 'sourceUrl': 'https://example.com/live/accident',
            'url': 'https://example.com/live/accident',
            'tags': ['실시간', '속보'], 'feed': 'test', 'isLive': True
        }
    ]
}


class Stub(local_server.H):
    def do_GET(self):
        if self.path.startswith('/api/live-news'):
            out = json.dumps(LIVE_PAYLOAD, ensure_ascii=False).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(out)))
            self.end_headers()
            self.wfile.write(out)
            return
        return super().do_GET()

    def do_POST(self):
        if not self.path.startswith('/api/hse-agent'):
            self.send_error(404)
            return
        n = int(self.headers.get('Content-Length') or 0)
        body = self.rfile.read(n) if n else b'{}'
        try:
            q = json.loads(body.decode('utf-8')).get('question', '')
        except Exception:
            q = ''
        time.sleep(AGENT_DELAY)
        out = json.dumps({'ok': True, 'answer': {'headline': '테스트 답변', 'bullets': ['요점 1', '요점 2', '요점 3']},
                          'echo': q[:60]}, ensure_ascii=False).encode('utf-8')
        try:
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(out)))
            self.end_headers()
            self.wfile.write(out)
        except Exception:
            pass


threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), Stub).serve_forever(), daemon=True).start()
time.sleep(0.5)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}'
problems = []


def bad(m):
    problems.append(m)
    print('  ✗ ' + m)


def ok(m):
    print('  ✓ ' + m)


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
    if v['scrollW'] > v['clientW'] + 1:
        bad(f'{label}: 가로 넘침 {v["scrollW"]}px > {v["clientW"]}px (worst {v["worst"]}px @ {v["who"]})')
    else:
        ok(f'{label}: 가로 넘침 0px ({v["scrollW"]}={v["clientW"]})')


AI = """() => {
  const p = document.getElementById('hseAgentPanel');
  const fab = document.getElementById('hseAgentFab');
  const top = document.getElementById('scrollTopBtn');
  const fcs = fab ? getComputedStyle(fab) : null;
  const tcs = top ? getComputedStyle(top) : null;
  const open = !!p && !p.classList.contains('hidden');
  const thread = document.getElementById('hseAgentThread');
  return {
    open,
    loading: !!document.getElementById('hseAgentLoading'),
    mode: (() => { const b = document.querySelector('#hseAgentPanel .hb-ai-mode.is-on'); return b ? b.dataset.mode : ''; })(),
    thread: thread ? thread.children.length : 0,
    lastUser: (() => { const els = thread ? Array.from(thread.querySelectorAll('.bg-navy-900')) : [];
      const l = els[els.length - 1]; return l ? (l.textContent || '').trim().slice(0, 40) : ''; })(),
    fabHidden: fcs ? (fcs.display === 'none' || fcs.visibility === 'hidden' || parseFloat(fcs.opacity) < 0.05) : null,
    topHidden: tcs ? (tcs.display === 'none' || tcs.visibility === 'hidden' || parseFloat(tcs.opacity) < 0.05) : null,
    fabDisplay: fcs ? fcs.display : null,
    bodyClass: document.body.className.indexOf('hb-ai-open') > -1
  };
}"""

DETAIL = """() => {
  const m = document.getElementById('detailModal');
  const live = document.getElementById('detailLiveBox');
  const link = live ? live.querySelector('a[href]') : null;
  const open = !!m && !m.classList.contains('hidden');
  return {
    open,
    title: (document.getElementById('detailTitle') || {}).textContent || '',
    status: (document.getElementById('detailStatus') || {}).textContent || '',
    liveShown: !!live && !live.classList.contains('hidden'),
    liveText: live ? (live.textContent || '').trim().replace(/\\s+/g, ' ') : '',
    liveHref: link ? link.getAttribute('href') : '',
    liveLabel: link ? (link.textContent || '').trim() : '',
    sourceHref: (() => { const a = document.querySelector('#detailSourceLink a'); return a ? a.getAttribute('href') : ''; })(),
    bodyShown: (() => { const b = document.getElementById('detailBodyWrap'); return !!b && !b.classList.contains('hidden'); })(),
    summary: (() => { const s = document.getElementById('detailSummaryRow'); return !!s && !s.classList.contains('hidden') ? (document.getElementById('detailSummary') || {}).textContent : ''; })()
  };
}"""


def run(pg, w, h, tag):
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror:' + str(e)))
    pg.on('console', lambda m: errs.append('console:' + m.text) if (m.type == 'error' and '404' not in m.text) else None)
    pg.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(1800)
    label = f'{tag} {w}px'
    print(f'\n== {label} ==')

    # 실시간 카드가 합쳐질 때까지
    try:
        pg.wait_for_selector('.mx-card.is-live', timeout=10000)
    except Exception:
        bad(f'{label}: 실시간 카드가 붙지 않음 (live-news 스텁 실패?)')
    overflow(pg, label)

    # ---------- 0) 통합검색 입력 (추가 제보: '통합검색 입력이 안 돼') ----------
    print(' [0] 통합검색 입력·Enter·버튼')
    inbox = pg.locator('#searchInput')
    if not inbox.count():
        bad(f'{label}: 통합검색 입력창(#searchInput)이 없음')
    else:
        hit = pg.evaluate("""() => {
          const el = document.getElementById('searchInput');
          const r = el.getBoundingClientRect();
          const at = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
          const cs = getComputedStyle(el);
          return { top: at ? (at.id || at.tagName) : '', readOnly: el.readOnly, disabled: el.disabled,
                   pe: cs.pointerEvents, vis: cs.visibility, op: cs.opacity, w: Math.round(r.width), h: Math.round(r.height),
                   covered: !!at && at !== el && !el.contains(at) };
        }""")
        if hit['w'] < 60 or hit['h'] < 24:
            bad(f'{label}: 검색창 크기 이상 {hit}')
        elif hit['covered']:
            bad(f'{label}: 검색창이 다른 요소에 가려짐 (위에 있는 요소 {hit["top"]})')
        elif hit['readOnly'] or hit['disabled'] or hit['pe'] == 'none':
            bad(f'{label}: 검색창이 입력 불가 상태 {hit}')
        else:
            ok(f'{label}: 검색창 정상 ({hit["w"]}×{hit["h"]}px · 가림 없음 · 읽기전용 아님)')
        inbox.click()
        pg.wait_for_timeout(250)
        focused = pg.evaluate("() => document.activeElement && document.activeElement.id")
        if focused != 'searchInput':
            bad(f'{label}: 검색창을 눌러도 포커스가 안 잡힘 (active={focused})')
        else:
            ok(f'{label}: 검색창 탭 → 포커스 잡힘')
        pg.keyboard.type('화관법', delay=90)
        pg.wait_for_timeout(450)
        st = pg.evaluate("""() => {
          const el = document.getElementById('searchInput');
          return { v: el.value, active: document.activeElement ? document.activeElement.id : '',
                   hero: getComputedStyle(document.querySelector('.mx-hero-wrap')).display,
                   mode: document.documentElement.getAttribute('data-hb-mode'),
                   cards: document.querySelectorAll('#feedContainer .mx-card, #feedContainer .hb-acard').length,
                   total: (document.querySelector('#sectionPills .hb-seg-btn') || {}).textContent || '' };
        }""")
        if st['v'] != '화관법':
            bad(f'{label}: 타이핑이 끊김 — 입력값 “{st["v"]}” (기대: 화관법, 모드 {st["mode"]}, 히어로 {st["hero"]})')
        elif st['active'] != 'searchInput':
            bad(f'{label}: 타이핑 중 포커스가 빠짐 (active={st["active"]})')
        elif st['mode'] == 'section':
            bad(f'{label}: 첫 글자에 목록 모드로 바뀌어 검색창이 사라짐')
        else:
            ok(f'{label}: 타이핑 “화관법” 그대로 유지 · 포커스 유지 · 결과 {st["cards"]}건 ({st["total"].strip()})')
        if SHOTS and w == 390:
            pg.screenshot(path=os.path.join(OUT, 'search-typed-390.png'))
        # Enter
        pg.keyboard.press('Enter')
        pg.wait_for_timeout(700)
        ent = pg.evaluate("""() => ({ v: document.getElementById('searchInput').value,
          cards: document.querySelectorAll('#feedContainer .mx-card, #feedContainer .hb-acard').length,
          msg: (document.getElementById('mxSearchMsg') || {}).textContent || '',
          q: (document.querySelector('#sectionPills .hb-seg-btn') || {}).textContent || '' })""")
        if not ent['cards'] or '화관법' not in ent['v']:
            bad(f'{label}: Enter 로 검색이 실행되지 않음 {ent}')
        else:
            ok(f'{label}: Enter → “화관법” 결과 {ent["cards"]}건 ({ent["q"].strip()})')
        # 지우기
        if pg.locator('#clearSearchBtn:not(.hidden)').count():
            pg.click('#clearSearchBtn')
        else:
            pg.evaluate("() => HU.clearSearch()")
        pg.wait_for_timeout(450)
        cl = pg.evaluate("() => document.getElementById('searchInput').value")
        if cl != '':
            bad(f'{label}: 검색어 지우기가 안 됨 ({cl})')
        else:
            ok(f'{label}: 검색어 지우기 동작')
        # 「통합 검색」 버튼
        if w < 768:
            pg.evaluate("() => { if (window.HU && HU.home) HU.home(); }")
            pg.wait_for_timeout(500)
        pg.fill('#searchInput', 'MSDS')
        pg.wait_for_timeout(200)
        pg.click('.mx-search-btn')
        pg.wait_for_timeout(700)
        btn = pg.evaluate("""() => ({ v: document.getElementById('searchInput').value,
          cards: document.querySelectorAll('#feedContainer .mx-card, #feedContainer .hb-acard').length,
          q: (document.querySelector('#sectionPills .hb-seg-btn') || {}).textContent || '' })""")
        if not btn['cards'] or 'MSDS' not in btn['v']:
            bad(f'{label}: 「통합 검색」 버튼이 동작하지 않음 {btn}')
        else:
            ok(f'{label}: 「통합 검색」 버튼 → “MSDS” 결과 {btn["cards"]}건 ({btn["q"].strip()})')
        pg.evaluate("() => { try { HU.resetFilters(); } catch (e) {} }")
        pg.wait_for_timeout(500)

    asks = pg.locator('#feedContainer [data-ask]')
    if asks.count() < 3:
        bad(f'{label}: 카드 묻기 버튼이 3개 미만 ({asks.count()})')
        return errs

    # ---------- 1) 재오픈 사이클 ----------
    print(' [1] 카드 묻기 → 닫기 → 다시 묻기 사이클')
    asks.nth(0).click()
    pg.wait_for_timeout(450)
    s = pg.evaluate(AI)
    if not (s['open'] and s['loading']):
        bad(f'{label}: 1-1 카드1 묻기 → 패널/로딩 없음 open={s["open"]} loading={s["loading"]}')
    else:
        ok(f'{label}: 1-1 카드1 묻기 → 패널 열림 + 로딩')
    pg.click('#hseAgentClose')
    pg.wait_for_timeout(200)
    if pg.evaluate(AI)['open']:
        bad(f'{label}: 1-1 ✕ 닫기가 안 됨')
    asks.nth(0).click()
    pg.wait_for_timeout(500)
    s = pg.evaluate(AI)
    if not s['open']:
        bad(f'{label}: 1-2 ✕로 닫은 뒤 같은 카드 다시 묻기 → 패널이 안 뜸 (요청 진행 중 먹통)')
    elif not s['loading']:
        bad(f'{label}: 1-2 패널은 떴지만 새 요청이 시작되지 않음')
    else:
        ok(f'{label}: 1-2 ✕ 닫고 같은 카드 다시 → 패널 + 새 로딩')
    if SHOTS and w == 390:
        pg.screenshot(path=os.path.join(OUT, 'ai-reopen-390.png'))

    # 닫기: 플로팅 ← 뒤로 (좁은 화면은 항상 보임) / 넓은 화면은 HU.back()
    if pg.locator('#hbBackBar:not([hidden]) #hbBackBtn').count():
        pg.click('#hbBackBtn')
        close_way = '← 뒤로(플로팅)'
    else:
        pg.evaluate('() => HU.back()')
        close_way = 'HU.back()'
    pg.wait_for_timeout(350)
    if pg.evaluate(AI)['open']:
        bad(f'{label}: 1-3 {close_way} 로 패널이 안 닫힘')
    else:
        ok(f'{label}: 1-3 닫기({close_way}) → 패널 닫힘')
    # HU.back() 이 탭까지 되돌렸을 수 있으니 브리핑으로 돌려 놓는다
    pg.evaluate("() => HU.go('briefing')")
    pg.wait_for_timeout(400)

    asks.nth(1).click()
    pg.wait_for_timeout(500)
    s = pg.evaluate(AI)
    if not s['open']:
        bad(f'{label}: 1-4 카드2 묻기 → 패널이 안 뜸')
    else:
        ok(f'{label}: 1-4 카드2 묻기 → 패널 열림')
    pg.click('#hseAgentClose')
    pg.wait_for_timeout(250)

    # 브라우저 뒤로가기(popstate)로 닫기 — 실제로는 앞서 쌓인 항목이 있어야 한다
    pg.evaluate("() => HU.go('laws')")
    pg.wait_for_timeout(400)
    pg.evaluate("() => HU.go('briefing')")
    pg.wait_for_timeout(400)
    asks2 = pg.locator('#feedContainer [data-ask]')
    asks2.nth(1).click()
    pg.wait_for_timeout(500)
    if not pg.evaluate(AI)['open']:
        bad(f'{label}: 1-5 카드2 다시 묻기 → 패널이 안 뜸')
    pg.go_back()
    pg.wait_for_timeout(700)
    s = pg.evaluate(AI)
    if s['open']:
        bad(f'{label}: 1-5 브라우저 뒤로(popstate)로 패널이 닫히지 않음')
    else:
        ok(f'{label}: 1-5 브라우저 뒤로(popstate) → 패널 닫힘')
    pg.evaluate("() => HU.go('briefing')")   # popstate 로 이전 탭(#laws)으로 갔을 수 있다
    pg.wait_for_timeout(500)
    asks3 = pg.locator('#feedContainer [data-ask]')
    if asks3.count() < 3:
        bad(f'{label}: popstate 뒤 카드 버튼을 잃음 ({asks3.count()})')
    else:
        asks3.nth(2).click()
        pg.wait_for_timeout(600)
        s = pg.evaluate(AI)
        if not (s['open'] and s['loading']):
            bad(f'{label}: 1-6 카드3 묻기 → 패널이 안 뜸 open={s["open"]} loading={s["loading"]}')
        else:
            ok(f'{label}: 1-6 카드3 묻기 → 패널 열림 + 로딩 (연속 재오픈 정상)')

    # ---------- 3) 플로팅 버튼 숨김 ----------
    print(' [3] AI 패널 열림 → HSE AI·↑ 숨김')
    s = pg.evaluate(AI)
    if not s['fabHidden']:
        bad(f'{label}: AI 패널이 열렸는데 HSE AI 버튼이 보임 (display={s["fabDisplay"]})')
    else:
        ok(f'{label}: AI 패널 열림 → HSE AI 버튼 숨김 (display={s["fabDisplay"]})')
    if not s['topHidden']:
        bad(f'{label}: AI 패널이 열렸는데 ↑ 버튼이 보임')
    else:
        ok(f'{label}: AI 패널 열림 → ↑ 버튼 숨김')
    geo = pg.evaluate("""() => {
      const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect();
        return {x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height)}; };
      return { panel: box(document.getElementById('hseAgentPanel')),
               fab: box(document.getElementById('hseAgentFab')),
               top: box(document.getElementById('scrollTopBtn')) };
    }""")
    if SHOTS and w == 390:
        pg.screenshot(path=os.path.join(OUT, 'panel-fab-hidden-390.png'))
    pg.click('#hseAgentClose')
    pg.wait_for_timeout(450)
    pg.evaluate('() => window.scrollTo(0, 900)')
    pg.wait_for_timeout(500)
    s = pg.evaluate(AI)
    if s['fabHidden']:
        bad(f'{label}: 패널을 닫아도 HSE AI 버튼이 복원되지 않음 (display={s["fabDisplay"]})')
    else:
        ok(f'{label}: 패널 닫힘 → HSE AI 버튼 복원')
    if s['topHidden']:
        bad(f'{label}: 패널을 닫아도 ↑ 버튼이 복원되지 않음')
    else:
        ok(f'{label}: 패널 닫힘 + 스크롤 → ↑ 버튼 복원')
    pg.evaluate('() => window.scrollTo(0, 0)')
    pg.wait_for_timeout(300)

    # ---------- 2) 실시간 뉴스 상세 모달 ----------
    print(' [2] 실시간 뉴스 상세 모달')
    live_cards = pg.locator('.mx-card.is-live')
    print(f'   실시간 카드 {live_cards.count()}개')
    target = None
    for i in range(live_cards.count()):
        t = live_cards.nth(i).inner_text()
        if '배관 파열' in t:
            target = live_cards.nth(i)
            break
    if target is None:
        bad(f'{label}: 요약 있는 실시간 카드(배관 파열)를 찾지 못함')
    else:
        target.locator('.mx-card-links button', has_text='상세 보기').first.click()
        pg.wait_for_timeout(500)
        d = pg.evaluate(DETAIL)
        if not d['open']:
            bad(f'{label}: 실시간 카드 상세 보기가 모달을 열지 않음')
        else:
            if not d['liveShown'] or len(d['liveText']) < 20:
                bad(f'{label}: 실시간 상세에 본문/요약이 없음 “{d["liveText"][:40]}”')
            else:
                ok(f'{label}: 실시간 상세 요약 표시 ({len(d["liveText"])}자)')
            if d['liveHref'] != LIVE_B1 or '원문 기사 보기' not in d['liveLabel']:
                bad(f'{label}: 「원문 기사 보기」 링크 이상 href={d["liveHref"]} label={d["liveLabel"]}')
            else:
                ok(f'{label}: 「원문 기사 보기 ↗」 링크 존재 ({d["liveHref"]})')
            if SHOTS and w == 390:
                pg.screenshot(path=os.path.join(OUT, 'live-news-detail-390.png'))
        # ✕ 직후 곧바로 다시 열기 — 늦게 도착한 back() 이 새 모달을 닫지 않아야 한다
        pg.click('#detailModal button[aria-label="닫기"]')
        pg.wait_for_timeout(60)
        target.locator('.mx-card-links button', has_text='상세 보기').first.click()
        pg.wait_for_timeout(700)
        d2 = pg.evaluate(DETAIL)
        if not d2['open']:
            bad(f'{label}: ✕로 닫은 직후 다시 상세 보기 → 모달이 곧바로 닫힘(히스토리 경합)')
        else:
            ok(f'{label}: ✕ 직후 다시 상세 보기 → 모달 유지')
        pg.click('#detailModal button[aria-label="닫기"]')
        pg.wait_for_timeout(500)
        if pg.evaluate(DETAIL)['open']:
            bad(f'{label}: 실시간 상세를 닫지 못함')
        # 남은 히스토리 항목 정리
        pg.wait_for_timeout(200)

    # 요약 없는 실시간 카드 → 안내 문구 + 원문 버튼
    target2 = None
    for i in range(live_cards.count()):
        if '입법예고' in live_cards.nth(i).inner_text():
            target2 = live_cards.nth(i)
            break
    if target2 is None:
        bad(f'{label}: 요약 없는 실시간 카드를 찾지 못함')
    else:
        target2.locator('.mx-card-links button', has_text='상세 보기').first.click()
        pg.wait_for_timeout(500)
        d = pg.evaluate(DETAIL)
        if not d['open']:
            bad(f'{label}: (요약 없음) 실시간 상세가 안 열림')
        elif '원문에서 확인' not in d['liveText']:
            bad(f'{label}: (요약 없음) 안내 문구가 없음 “{d["liveText"][:50]}”')
        elif d['liveHref'] != LIVE_B2:
            bad(f'{label}: (요약 없음) 원문 링크 href={d["liveHref"]}')
        else:
            ok(f'{label}: (요약 없음) 안내 문구 + 원문 링크 정상')
        pg.click('#detailModal button[aria-label="닫기"]')
        pg.wait_for_timeout(400)

    # ---------- 4) 그 밖의 버튼 전수 ----------
    print(' [4] 버튼 전수 점검')
    pg.evaluate("() => HU.go('briefing')")
    pg.wait_for_timeout(400)
    # 시행 예정
    due = pg.locator('#ddayChips .hb-chip-dday')
    if due.count():
        due.first.click()
        pg.wait_for_timeout(350)
        on = pg.evaluate("() => { const b = document.querySelector('#ddayChips .hb-chip-dday'); return b && b.getAttribute('aria-pressed'); }")
        if on != 'true':
            bad(f'{label}: 시행 예정 토글이 켜지지 않음 (aria-pressed={on})')
        else:
            ok(f'{label}: 시행 예정 토글 동작')
        due.first.click()
        pg.wait_for_timeout(300)
    else:
        bad(f'{label}: 시행 예정 버튼 없음')
    # 주제 필터 — 좁은 화면은 「주제 필터」로 펼치고, 넓은 화면은 칩 줄이 늘 보인다
    opened = True
    if w < 768:
        pg.click('#topicToggle')
        pg.wait_for_timeout(300)
        opened = pg.evaluate("() => document.getElementById('categoryPills').classList.contains('is-open') || getComputedStyle(document.getElementById('categoryPills')).display !== 'none'")
        if not opened:
            bad(f'{label}: 주제 필터가 펼쳐지지 않음')
    chips = pg.locator('#categoryPills .hb-chip-btn')
    if chips.count() < 2:
        bad(f'{label}: 주제 필터 칩이 없음')
    else:
        chips.nth(1).click()
        pg.wait_for_timeout(350)
        sel = pg.evaluate("() => { const b = document.querySelector('#categoryPills .hb-chip-btn[aria-pressed=\\\"true\\\"]'); return b ? b.textContent.trim().slice(0,12) : ''; }")
        if not sel:
            bad(f'{label}: 주제 칩을 눌러도 선택되지 않음 (열림={opened})')
        else:
            ok(f'{label}: 주제 필터 동작 “{sel}”')
        pg.locator('#categoryPills .hb-chip-btn').first.click()   # 주제 전체
        pg.wait_for_timeout(300)
    # 실시간 새로고침
    pg.click('#liveRefreshBtn')
    pg.wait_for_timeout(1600)
    lv = pg.evaluate("""() => { const b = document.getElementById('liveRefreshBtn');
      return { disabled: b.disabled, time: (document.getElementById('liveTime') || {}).textContent || '' }; }""")
    if lv['disabled']:
        bad(f'{label}: 실시간 새로고침이 끝나도 버튼이 잠겨 있음')
    else:
        ok(f'{label}: 실시간 새로고침 동작 (기준 시각 {lv["time"].strip()})')
    # 페이지네이션
    nxt = pg.locator('.hb-pager-nav button[aria-label="다음 페이지"]')
    if not nxt.count() or nxt.first.is_disabled():
        print(f'   (참고) {label}: 다음 페이지 없음 — 건수 부족')
    else:
        nxt.first.click()
        pg.wait_for_timeout(400)
        cur = pg.evaluate("() => { const b = document.querySelector('.hb-pager-nav [aria-current=\\\"page\\\"]'); return b ? b.textContent.trim() : ''; }")
        if cur != '2':
            bad(f'{label}: 페이지네이션 다음 → 현재 페이지 {cur}')
        else:
            ok(f'{label}: 페이지네이션 다음 → 2페이지')
        pg.locator('.hb-pager-nav button[aria-label="처음 페이지"]').first.click()
        pg.wait_for_timeout(400)
        cur = pg.evaluate("() => { const b = document.querySelector('.hb-pager-nav [aria-current=\\\"page\\\"]'); return b ? b.textContent.trim() : ''; }")
        if cur != '1':
            bad(f'{label}: 페이지네이션 처음 → 현재 페이지 {cur}')
        else:
            ok(f'{label}: 페이지네이션 처음 → 1페이지')
    # 핵심 기능 · 업무관련 툴 — 좁은 화면은 3열 아이콘 바로 대신하므로(설계) 넓은 화면에서만 확인
    if w >= 768:
        pg.evaluate("() => document.getElementById('portalTail').scrollIntoView()")
        pg.wait_for_timeout(400)
        pg.click('.mx-core .mx-btn.teal')
        pg.wait_for_timeout(600)
        s = pg.evaluate(AI)
        if not s['open'] or s['mode'] != 'law':
            bad(f'{label}: 법률 검토 시작 → 패널 open={s["open"]} mode={s["mode"]}')
        else:
            ok(f'{label}: 법률 검토 시작 → 패널 열림(법령 찾기 모드)')
        pg.click('#hseAgentClose')
        pg.wait_for_timeout(300)
        hrefs = pg.evaluate("""() => {
      const out = {};
          document.querySelectorAll('.mx-core a.mx-path-row, .mx-core a.mx-btn').forEach((a) => {
            out[(a.textContent || '').trim().slice(0, 12)] = a.getAttribute('href');
          });
          return out;
        }""")
        for k, v in hrefs.items():
            if not v:
                bad(f'{label}: 핵심 기능 “{k}” 링크 href 없음')
        if hrefs:
            ok(f'{label}: 핵심 기능 링크 {len(hrefs)}개 href 정상 {list(hrefs.values())}')
        # 업무관련 툴 칩
        tools = pg.evaluate("""() => Array.from(document.querySelectorAll('.mx-toolrow .mx-toolchip')).map((a) => ({
          t: (a.textContent || '').trim(), href: a.getAttribute('href') }))""")
        if not tools:
            bad(f'{label}: 업무관련 툴 칩이 없음')
        elif any(not x['href'] for x in tools):
            bad(f'{label}: 업무관련 툴 칩 href 누락 {tools}')
        else:
            ok(f'{label}: 업무관련 툴 {len(tools)}개 href 정상')
        pg.click('.mx-toolrow .mx-toolchip[href="index.html#chem"]')
        pg.wait_for_timeout(600)
        tabnow = pg.evaluate("() => ({ tab: document.body.getAttribute('data-portal-tab'), hash: location.hash })")
        if tabnow['tab'] != 'chem':
            bad(f'{label}: 업무관련 툴 “화학물질규제” → 탭 {tabnow}')
        else:
            ok(f'{label}: 업무관련 툴 “화학물질규제” → 화학물질 탭')
        pg.evaluate("() => HU.go('briefing')")
        pg.wait_for_timeout(400)
    # 이어서 하기 (좁은 화면은 홈 모드에서만 보인다)
    pg.evaluate("() => { if (window.HU && HU.home) HU.home(); }")
    pg.wait_for_timeout(600)
    rows = pg.locator('#mxRecentList .mx-recent-row')
    if not rows.count():
        bad(f'{label}: 이어서 하기 기록이 없음(상세를 열었는데도)')
    else:
        rows.first.click()
        pg.wait_for_timeout(500)
        if 'index.html' not in pg.url:
            bad(f'{label}: 이어서 하기 클릭 → 페이지 이탈 {pg.url}')
        else:
            ok(f'{label}: 이어서 하기 {rows.count()}건 · 클릭 동작')
    # 카드 상세/원문/관련 사고
    pg.evaluate("() => HU.go('briefing')")
    pg.wait_for_timeout(500)
    card = pg.locator('#feedContainer .mx-card').first
    links = pg.evaluate("""() => {
      const c = document.querySelector('#feedContainer .mx-card');
      return Array.from(c.querySelectorAll('.mx-card-links a, .mx-card-links button')).map((el) => ({
        t: (el.textContent || '').trim(), href: el.getAttribute('href'), tag: el.tagName }));
    }""")
    for l in links:
        if l['tag'] == 'A' and not l['href']:
            bad(f'{label}: 카드 “{l["t"]}” 링크 href 없음')
    if links:
        ok(f'{label}: 카드 하단 버튼 {[l["t"] for l in links]}')
    # 드롭다운 (좁은 화면: 3열 바 / 넓은 화면: 헤더 메뉴)
    for sub, panel in (('edu', 'mxSubEdu'), ('tools', 'mxSubTools'), ('eduBar', 'mxSubEduBar'), ('toolsBar', 'mxSubToolsBar')):
        btn = pg.locator(f'[data-mx-sub="{sub}"]')
        if not btn.count() or not btn.first.is_visible():
            continue
        btn.first.click()
        pg.wait_for_timeout(300)
        vis = pg.evaluate("(id) => { const p = document.getElementById(id); return !!p && !p.hidden && p.getBoundingClientRect().height > 0; }", panel)
        if not vis:
            bad(f'{label}: 드롭다운 {sub} 가 안 열림')
            continue
        n = pg.evaluate("(id) => { const p = document.getElementById(id); const as = p.querySelectorAll('a[href]'); return { n: as.length, empty: Array.from(as).filter((a) => !a.getAttribute('href')).length }; }", panel)
        if not n['n'] or n['empty']:
            bad(f'{label}: 드롭다운 {sub} 항목 href 이상 {n}')
        else:
            ok(f'{label}: 드롭다운 {sub} 열림 · 항목 {n["n"]}개 href 정상')
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(250)
    # 상세 모달의 일반 카드(요약·조치)도 정상인지
    detail_btn = pg.locator('#feedContainer .mx-card .mx-card-links button', has_text='상세 보기').first
    detail_btn.click()
    pg.wait_for_timeout(400)
    d = pg.evaluate(DETAIL)
    if not d['open']:
        bad(f'{label}: 일반 카드 상세 모달 안 열림')
    else:
        ok(f'{label}: 일반 카드 상세 모달 열림 · body={d["bodyShown"]} summary={len(d["summary"])}자')
    pg.evaluate('() => HU.closeDetail()')
    pg.wait_for_timeout(500)

    js_errs = [e for e in errs if 'live-news' not in e and 'favicon' not in e]
    if js_errs:
        bad(f'{label}: JS 오류 {js_errs[:3]}')
    else:
        ok(f'{label}: JS 오류 0')
    return errs


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    for w, h, tag in [(390, 844, 'iphone'), (1440, 900, 'desktop')]:
        pg = b.new_page(viewport={'width': w, 'height': h})
        try:
            run(pg, w, h, tag)
        finally:
            pg.close()
    # 320px 넘침만
    print('\n== small 320px ==')
    pg = b.new_page(viewport={'width': 320, 'height': 640})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(1800)
    overflow(pg, 'small 320px')
    pg.locator('#feedContainer [data-ask]').first.click()
    pg.wait_for_timeout(400)
    overflow(pg, 'small 320px (AI 패널 열림)')
    s = pg.evaluate(AI)
    if not s['open']:
        bad('small 320px: AI 패널이 안 열림')
    else:
        ok('small 320px: AI 패널 열림')
    pg.close()

    # 하위 페이지(edu·risk·jsa) — 같은 agent.js 를 쓰므로 패널·플로팅 숨김을 함께 본다
    print('\n== 하위 페이지(edu·risk·jsa) ==')
    for page in ('edu.html', 'risk.html', 'jsa.html'):
        pg = b.new_page(viewport={'width': 390, 'height': 844})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(f'{BASE}/{page}', wait_until='domcontentloaded', timeout=60000)
        pg.wait_for_timeout(2000)
        pg.evaluate('() => HAI.open()')
        pg.wait_for_timeout(400)
        s = pg.evaluate("""() => { const f = document.getElementById('hseAgentFab'); const t = document.querySelector('.hb-totop');
          const fc = f ? getComputedStyle(f) : null; const tc = t ? getComputedStyle(t) : null;
          const p = document.getElementById('hseAgentPanel');
          return { open: !!p && !p.classList.contains('hidden'),
                   fabHidden: fc ? (fc.display === 'none' || fc.visibility === 'hidden') : null,
                   topHidden: tc ? (tc.display === 'none' || tc.visibility === 'hidden') : null }; }""")
        if not s['open']:
            bad(f'{page}: AI 패널이 안 열림')
        elif not s['fabHidden'] or not s['topHidden']:
            bad(f'{page}: 패널 열림 상태에서 플로팅 버튼이 남음 {s}')
        else:
            ok(f'{page}: 패널 열림 · HSE AI/맨 위로 숨김')
        pg.evaluate('() => HAI.close()')
        pg.wait_for_timeout(300)
        s = pg.evaluate("""() => { const f = document.getElementById('hseAgentFab');
          return f ? getComputedStyle(f).display : null; }""")
        if s == 'none':
            bad(f'{page}: 패널을 닫아도 HSE AI 버튼이 복원되지 않음')
        else:
            ok(f'{page}: 패널 닫힘 · 버튼 복원')
        jerr = [e for e in errs if '404' not in e]
        if jerr:
            bad(f'{page}: JS 오류 {jerr[:2]}')
        overflow(pg, page)
        pg.close()
    b.close()

print('\n=== 결과 ===')
if problems:
    print(f'실패 {len(problems)}건')
    for x in problems:
        print(' -', x)
    sys.exit(1)
print('전부 통과')
