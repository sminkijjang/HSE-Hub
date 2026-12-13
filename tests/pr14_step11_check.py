#!/usr/bin/env python3
"""PR #14 Step 11 실측 — ① 포털 「이어서 하기」 제거(작업공간만 유지) ② iOS 입력창 16px ③ 통합 검색
   ④ AI 패널 개인 API 키(BYOK) 등록 안내·설명서.

  python3 tests/pr14_step11_check.py [--shots]

검증(390×844 · 1440×900, 넘침은 320도)
  1) 포털에는 「이어서 하기」(#mxRecentTitle/#mxRecentList)가 없고, 작업공간(#wsRecentList)에만 있다.
     localStorage 에 브리핑 열람 8건 + 실제 작업 3건을 심어도 실제 작업만 최대 3건 보인다.
  2) #searchInput·#recentSearch·#lawSearchInput·#chemInput·#hseAgentInput·#byokKeyInput·select
     computedStyle.fontSize >= 16px (모바일) — iOS 자동 확대 요인 0.
  3) 통합 검색: '벤젠'·'아세톤' → 화학물질 카드, '추락' → 브리핑·법령·사고·사고사례,
     '고압실' → 교육 과정. 카드 클릭 시 화학물질 탭·법령 탭·교육 페이지로 이동. 검색어 지우면 원래 화면.
  4) AI 패널 등록 권유 배너 → BYOK 설명서(3단계·발급처 4종) → 키 저장 시 배지 '내 API 사용 중'·배너 숨김.
  5) 가로 넘침 0px · JS 오류 0.
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import local_server  # noqa: E402

PORT = int(os.environ.get('PR14_PORT', '8861'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
SHOTS = '--shots' in sys.argv
OUT = os.path.join(ROOT, 'deliverables', 'pr14-step11')
if SHOTS:
    os.makedirs(OUT, exist_ok=True)
from playwright.sync_api import sync_playwright  # noqa: E402

FAILS = []


def check(name, ok, detail=''):
    print(('  OK   ' if ok else '  FAIL ') + name + ((' — ' + str(detail)) if detail else ''))
    if not ok:
        FAILS.append(name)


class H(local_server.H):
    def do_GET(self):
        if self.path.startswith('/api/law-search'):
            body = json.dumps({'ok': True, 'q': '', 'items': [], 'kosha': [], 'intl': []}).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path.startswith('/api/live-news'):
            body = json.dumps({'ok': True, 'briefings': [], 'accidents': []}).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        return super().do_GET()

    def do_POST(self):
        n = int(self.headers.get('Content-Length') or 0)
        self.rfile.read(n)
        body = b'{"ok":false,"error":"stub"}'
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


srv = ThreadingHTTPServer(('127.0.0.1', PORT), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
time.sleep(0.4)
BASE = 'http://127.0.0.1:%d' % PORT

# 브리핑 열람 이력 + 실제 작업이 섞인 예전 저장소 (사용자 화면 IMG_9754 재현)
NOW = int(time.time() * 1000)
SEED_WORKS = [{'kind': '브리핑', 'title': '브리핑 %d' % i, 'href': 'index.html#briefing', 'ts': NOW - i * 60000} for i in range(6)]
SEED_WORKS += [
    {'kind': '화학물질규제', 'title': '화학물질규제', 'href': 'index.html#chem', 'ts': NOW},
    {'kind': '지정수량 계산기', 'title': '지정수량 계산기', 'href': 'index.html#calc', 'ts': NOW},
    {'kind': '안전보건교육', 'title': '안전보건교육', 'href': 'edu.html', 'ts': NOW - 1000},
    {'kind': '위험성평가 학습', 'title': '위험성평가 학습', 'href': 'risk.html', 'ts': NOW - 2000},
    {'kind': 'AI JSA', 'title': 'AI JSA', 'href': 'jsa.html', 'ts': NOW - 3000},
]

FONT_JS = """() => {
  const ids = ['searchInput','recentSearch','lawSearchInput','chemInput','hseAgentInput','byokKeyInput'];
  const bad = [];
  ids.forEach(id => { const el = document.getElementById(id); if (el) {
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (!(fs >= 16)) bad.push(id + ':' + fs);
  }});
  document.querySelectorAll('select, textarea').forEach(el => {
    if (el.offsetParent === null) return;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (!(fs >= 16)) bad.push((el.id || el.tagName) + ':' + fs);
  });
  return bad;
}"""

UNI_JS = """() => {
  const box = document.getElementById('mxUnified');
  return {
    hidden: box.hidden,
    sub: document.getElementById('mxUniSub').textContent,
    chems: Array.from(document.querySelectorAll('.mx-uni-chem .n')).map(n => n.textContent),
    groups: Array.from(document.querySelectorAll('.mx-uni-gt > span')).map(n => n.textContent),
    rows: Array.from(document.querySelectorAll('.mx-uni-row .t')).map(n => n.textContent).slice(0, 12),
    rowKinds: Array.from(document.querySelectorAll('.mx-uni-row')).map(n => n.getAttribute('data-uni'))
  };
}"""

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    for w, h in [(390, 844), (1440, 900)]:
        tag = '%dx%d' % (w, h)
        print('\n=========== %s ===========' % tag)
        ctx = b.new_context(viewport={'width': w, 'height': h})
        pg = ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
        pg.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' else None)
        pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
        pg.wait_for_timeout(1600)

        # 1) 포털 이어서 하기 제거
        check('포털에 #mxRecentTitle 없음', pg.evaluate("() => !document.getElementById('mxRecentTitle')"))
        check('포털에 #mxRecentList 없음', pg.evaluate("() => !document.getElementById('mxRecentList')"))
        check('포털 본문에 「이어서 하기」 문구 없음',
              pg.evaluate("() => !(document.body.innerText || '').includes('이어서 하기')"))

        # 2) 작업공간 — 예전 기록(브리핑 8건) 걸러 실제 작업 3건만
        pg.evaluate("w => localStorage.setItem('hsehub.recentWorks.v1', JSON.stringify(w))", SEED_WORKS)
        pg.reload(wait_until='domcontentloaded')
        pg.wait_for_timeout(1500)
        # 정회원으로 로그인한 상태를 흉내 낸다(대시보드 렌더 확인용 스텁)
        pg.evaluate("""
          () => { if (window.HB) { HB.session = () => true; HB.sessionReady = () => true;
                   HB.roleReady = () => true; HB.role = () => 'super_admin'; }
                  HU.setPortalView('workspace'); }
        """)
        pg.wait_for_timeout(500)
        ws = pg.evaluate("""() => ({
          hasTitle: !!document.getElementById('wsRecentList'),
          rows: Array.from(document.querySelectorAll('#wsRecentList .mx-recent-row .tag')).map(n => n.textContent),
          count: (document.getElementById('wsWorkCount') || {}).textContent || '',
          visible: !document.getElementById('workspaceView').hidden
        })""")
        check('작업공간에 이어서 하기 목록 존재', ws['hasTitle'], ws)
        check('작업공간 최근 작업 = 실제 작업만 최대 3건', ws['rows'] and len(ws['rows']) <= 3 and all(r in ('AI JSA', '안전보건교육', '위험성평가 학습') for r in ws['rows']), ws['rows'])
        check('브리핑 열람 이력이 작업공간에 없음', '브리핑' not in ws['rows'], ws['rows'])
        if SHOTS and w == 390:
            pg.screenshot(path=os.path.join(OUT, 'workspace-recent-%s.png' % tag))
        pg.evaluate("() => HU.setPortalView('portal')")
        pg.wait_for_timeout(300)

        # 3) 폰트 16px
        bad = pg.evaluate(FONT_JS)
        if w <= 1024:
            check('입력창 font-size >= 16px (모바일)', not bad, bad)
        else:
            print('  INFO PC 입력창 font-size — %s' % (bad or '모두 16px 이상'))

        # 4) 통합 검색
        for q, want_chem, want_group in [('벤젠', True, '화학물질'), ('아세톤', True, '화학물질'),
                                         ('추락', False, '사고'), ('고압실', False, '안전환경교육')]:
            pg.fill('#searchInput', q)
            pg.wait_for_timeout(1400)
            st = pg.evaluate(UNI_JS)
            ok = (not st['hidden']) and (want_group in st['groups'])
            check('통합검색 ‘%s’ → %s 영역 결과' % (q, want_group), ok, st['sub'])
            if want_chem:
                check('통합검색 ‘%s’ → 화학물질 카드(물질명·CAS)' % q, q in st['chems'], st['chems'][:6])
                if SHOTS and w == 390:
                    pg.screenshot(path=os.path.join(OUT, 'search-%s-%s.png' % (q, tag)))
                    pg.screenshot(path=os.path.join(OUT, 'search-%s-%s-full.png' % (q, tag)), full_page=True)

        # 화학물질 카드 클릭 → 화학물질 탭에서 그 물질 조회
        pg.fill('#searchInput', '아세톤')
        pg.wait_for_timeout(1200)
        pg.click('.mx-uni-chem')
        pg.wait_for_timeout(1200)
        nav = pg.evaluate("""() => ({tab: document.body.getAttribute('data-portal-tab'),
            input: (document.getElementById('chemInput') || {}).value || '',
            hash: location.hash,
            uni: document.getElementById('mxUnified').hidden})""")
        check('화학물질 카드 → 화학물질 탭·물질 조회', nav['tab'] == 'chem' and nav['input'] == '아세톤' and nav['uni'], nav)

        # 법령 행 클릭 → 법령 탭
        pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
        pg.wait_for_timeout(1400)
        pg.fill('#searchInput', 'PSM')
        pg.wait_for_timeout(1300)
        law_click = pg.evaluate("""() => {
          const row = document.querySelector('.mx-uni-row[data-uni=law]');
          if (!row) return 'none';
          row.click(); return row.getAttribute('data-uni-id');
        }""")
        pg.wait_for_timeout(1200)
        law_st = pg.evaluate("""() => ({tab: document.body.getAttribute('data-portal-tab'),
            q: (document.getElementById('lawSearchInput') || {}).value || ''})""")
        check('법령 결과 클릭 → 법령 탭·검색어 전달', law_st['tab'] == 'laws' and bool(law_st['q']), (law_click, law_st))

        # 교육 결과 클릭 → edu.html#course/...
        pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
        pg.wait_for_timeout(1400)
        pg.fill('#searchInput', '고압실')
        pg.wait_for_timeout(1200)
        href = pg.evaluate("""() => { const r = document.querySelector('.mx-uni-row[data-uni=edu]'); return r ? r.getAttribute('data-uni-id') : ''; }""")
        check('교육 과정 결과에 과정 id 있음', bool(href), href)
        with pg.expect_navigation(wait_until='domcontentloaded'):
            pg.click('.mx-uni-row[data-uni=edu]')
        pg.wait_for_timeout(1500)
        check('교육 과정 클릭 → edu.html#course/<id> 이동',
              pg.url.endswith('edu.html#course/' + href), pg.url)

        # 검색어 지우면 원래 화면 복원 (포털로 돌아와 다시 검색한 뒤 지운다)
        pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
        pg.wait_for_timeout(1400)
        pg.fill('#searchInput', '벤젠')
        pg.wait_for_timeout(1300)
        check('지우기 전 통합 결과 표시', pg.evaluate("() => !document.getElementById('mxUnified').hidden"))
        pg.evaluate("() => HU.clearSearch()")
        pg.wait_for_timeout(400)
        check('검색어 지우면 통합 결과 숨김', pg.evaluate("() => document.getElementById('mxUnified').hidden"))

        # 5) AI 패널 — BYOK 등록 권유·설명서
        pg.evaluate("() => HAI.open()")
        pg.wait_for_timeout(500)
        tip = pg.evaluate("""() => { const t = document.getElementById('hseAgentByokTip'); if (!t) return null;
            const r = t.getBoundingClientRect();
            return {hidden: t.hidden, h: Math.round(r.height), w: Math.round(r.width),
                    inPanel: !!t.closest('#hseAgentPanel')}; }""")
        check('AI 패널에 개인 API 키 등록 권유 배너', tip and (not tip['hidden']) and tip['inPanel'] and tip['w'] > 200, tip)
        if SHOTS and w == 390:
            pg.screenshot(path=os.path.join(OUT, 'ai-panel-byok-%s.png' % tag))
        pg.click('.hb-ai-tip-btn')
        pg.wait_for_timeout(700)
        modal = pg.evaluate("""() => {
          const ov = document.getElementById('byokOverlay');
          const gd = document.getElementById('byokGuide');
          return {on: !!ov && ov.classList.contains('on'),
                  guideOpen: !!gd && gd.open,
                  steps: gd ? gd.querySelectorAll('.byok-steps li').length : 0,
                  issues: document.querySelectorAll('.byok-issue').length,
                  issueNames: Array.from(document.querySelectorAll('.byok-issue summary b')).map(n => n.textContent),
                  inputFont: (() => { const i = document.getElementById('byokKeyInput'); return i ? getComputedStyle(i).fontSize : ''; })(),
                  overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth};
        }""")
        check('BYOK 설명서 3단계 + 발급처 4종', modal['on'] and modal['guideOpen'] and modal['steps'] == 3 and modal['issues'] == 4, modal['issueNames'])
        check('BYOK 키 입력창 font-size >= 16px', w > 1024 or float(modal['inputFont'].replace('px', '')) >= 16, modal['inputFont'])
        if SHOTS and w == 390:
            pg.screenshot(path=os.path.join(OUT, 'byok-guide-%s.png' % tag))
            pg.screenshot(path=os.path.join(OUT, 'byok-guide-%s-full.png' % tag), full_page=True)

        # 키 저장 → 배지 '내 API 사용 중' + 배너 숨김
        pg.fill('#byokKeyInput', 'gsk_testkey1234567890')
        pg.click('#byokSave')
        pg.wait_for_timeout(1400)
        saved = pg.evaluate("""() => ({
            badge: (document.getElementById('hseByokBadge') || {}).innerText || '',
            tipHidden: document.getElementById('hseAgentByokTip').hidden,
            stored: !!localStorage.getItem('hse.userApiKey')
        })""")
        check('키 저장 → 배지 「내 API 사용 중」·등록 권유 배너 숨김', '내 API 사용 중' in saved['badge'] and saved['tipHidden'], saved)
        pg.evaluate("() => HSEBYOK.close(); localStorage.removeItem('hse.userApiKey');")

        # 6) 넘침·오류
        for vw in [320, w]:
            pg.set_viewport_size({'width': vw, 'height': 844 if vw < 1000 else 900})
            pg.wait_for_timeout(400)
            pg.evaluate("() => { const el = document.getElementById('searchInput'); if (el) el.value = '벤젠'; HU.onSearch('벤젠'); }")
            pg.wait_for_timeout(900)
            ov = pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
            check('가로 넘침 0px (%dpx)' % vw, ov <= 0, ov)
        check('JS 오류 0', len(errs) == 0, errs[:4])
        ctx.close()
    b.close()

srv.shutdown()
print('\n=== 결과: %s ===' % ('전체 통과' if not FAILS else '실패 %d — %s' % (len(FAILS), ', '.join(FAILS))))
sys.exit(1 if FAILS else 0)
