#!/usr/bin/env python3
"""PR #14 Step 12 실측 — 통합 검색 결과가 없을 때 「PubChem 조회」·「HSE AI에게 묻기」 두 갈래.

  python3 tests/pr14_step12_check.py [--shots]

검증(390×844 · 1440×900, 넘침은 320도)
  1) 통합 검색에 'cmit' 입력 → 5개 영역 0건 → 두 버튼(「PubChem 화학물질 조회」·「HSE AI에게 묻기」)이
     보이고, 버튼 높이 ≥44px(모바일 탭 영역), 가로 넘침 0px.
  2) 「PubChem 화학물질 조회」 클릭 → 화학물질 탭 이동 · #chemInput == 'cmit' ·
     /api/chem-search 로 items[0].name == 'cmit' 조회가 실제로 나가고 결과(총 1개 물질)가 그려짐.
  3) 「HSE AI에게 묻기」 클릭 → AI 패널 열림 + 검색어가 담긴 질문이 말풍선에 올라감.
  4) 결과가 일부 있는 경우: '추락'(화학물질 0건·한글) → 작은 링크 없음,
     'PSM'(화학물질 0건·영문) → 결과 아래 작은 「PubChem 조회 · HSE AI에게 묻기」 줄.
  5) JS 오류 0.
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import local_server  # noqa: E402

PORT = int(os.environ.get('PR14_PORT', '8862'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
SHOTS = '--shots' in sys.argv
OUT = os.path.join(ROOT, 'deliverables', 'pr14-step12')
if SHOTS:
    os.makedirs(OUT, exist_ok=True)
from playwright.sync_api import sync_playwright  # noqa: E402

FAILS = []
CHEM_CALLS = []


def check(name, ok, detail=''):
    print(('  OK   ' if ok else '  FAIL ') + name + ((' — ' + str(detail)) if detail else ''))
    if not ok:
        FAILS.append(name)


# /api/chem-search 스텁 — cmit 은 화면(IMG_9757)과 같은 'PubChem 보강' 결과로 돌려준다
PUB_CHEM = {
    'ok': True,
    'counts': {'total': 1, 'db': 0, 'kreach': 0, 'pubchem': 1, 'unknown': 0},
    'results': [{
        'input': 'cmit', 'status': 'pubchem',
        'pubchem': {'cas': '', 'nameEn': 'CMIT/MIT (5-chloro-2-methyl-4-isothiazolin-3-one)',
                    'formula': 'C4H4ClNOS', 'molecularWeight': '149.6', 'iupac': ''},
        'notes': ['KReACH 통합검색·내부 큐레이션 DB에 없는 물질입니다. PubChem에서 확인된 식별정보만 표시합니다.',
                  '화관법·산안법·위험물안전관리법 해당 여부는 확인되지 않았습니다 — KReACH·KOSHA 원문에서 직접 확인하세요.'],
        'links': [{'label': 'PubChem', 'url': 'https://pubchem.ncbi.nlm.nih.gov/#query=cmit'}],
    }],
    'meta': {'dataAsOf': '2026-12-09', 'notice': '스텁', 'sources': {}, 'disclaimer': '스텁'},
}


class H(local_server.H):
    def do_GET(self):
        if self.path.startswith('/api/law-search'):
            body = json.dumps({'ok': True, 'q': '', 'items': [], 'kosha': [], 'intl': []}).encode()
            self._json(body)
            return
        if self.path.startswith('/api/live-news'):
            self._json(json.dumps({'ok': True, 'briefings': [], 'accidents': []}).encode())
            return
        return super().do_GET()

    def do_POST(self):
        n = int(self.headers.get('Content-Length') or 0)
        raw = self.rfile.read(n)
        if self.path.startswith('/api/chem-search'):
            try:
                CHEM_CALLS.append(json.loads(raw.decode('utf-8')))
            except Exception:
                CHEM_CALLS.append({'raw': raw.decode('utf-8', 'replace')})
            self._json(json.dumps(PUB_CHEM).encode())
            return
        self._json(b'{"ok":false,"error":"stub"}')

    def _json(self, body):
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


srv = ThreadingHTTPServer(('127.0.0.1', PORT), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
time.sleep(0.4)
BASE = 'http://127.0.0.1:%d' % PORT

ACTS_JS = """() => {
  const box = document.getElementById('mxUnified');
  const acts = Array.from(document.querySelectorAll('#mxUniBody [data-uni-act]'));
  const big = acts.filter(b => b.classList.contains('mx-uni-act'));
  const small = acts.filter(b => b.classList.contains('mx-uni-act-link'));
  const r = (el) => { const b = el.getBoundingClientRect(); return {w: Math.round(b.width), h: Math.round(b.height), x: Math.round(b.x)}; };
  return {
    hidden: box.hidden,
    sub: (document.getElementById('mxUniSub') || {}).textContent || '',
    body: (document.getElementById('mxUniBody') || {}).innerText || '',
    big: big.map(b => ({kind: b.getAttribute('data-uni-act'), q: b.getAttribute('data-uni-q'),
                        text: b.innerText.replace(/\\s+/g, ' ').trim(), ...r(b)})),
    small: small.map(b => ({kind: b.getAttribute('data-uni-act'), text: b.innerText.trim(), h: r(b).h})),
    actsBlock: (() => { const a = document.querySelector('#mxUniBody .mx-uni-acts'); if (!a) return null; const b = a.getBoundingClientRect(); return {w: Math.round(b.width), x: Math.round(b.x)}; })(),
    docW: document.documentElement.scrollWidth, cliW: document.documentElement.clientWidth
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

        # 1) 'cmit' → 5개 영역 0건 → 두 버튼
        pg.fill('#searchInput', 'cmit')
        pg.wait_for_timeout(1800)
        st = pg.evaluate(ACTS_JS)
        kinds = [x['kind'] for x in st['big']]
        check('‘cmit’ 0건 → 두 버튼 표시', (not st['hidden']) and kinds == ['pubchem', 'ai'], kinds)
        texts = [x['text'] for x in st['big']]
        check('버튼 문구에 검색어·PubChem·HSE AI 포함',
              any(('cmit' in t and 'PubChem' in t) for t in texts) and any(('cmit' in t and 'HSE AI' in t) for t in texts), texts)
        check('두 버튼 높이 ≥44px', all(x['h'] >= 44 for x in st['big']), [x['h'] for x in st['big']])
        check('검색 결과 상자 가로 넘침 0px', st['docW'] - st['cliW'] <= 0, st['docW'] - st['cliW'])
        hero = pg.evaluate("() => (document.getElementById('mxSearchMsg') || {}).textContent || ''")
        check('히어로 줄도 0건에 맞음(「모았습니다」 없음)', ('모았습니다' not in hero) and ('없습니다' in hero), hero)
        if SHOTS:
            pg.screenshot(path=os.path.join(OUT, 'noresult-cmit-%s.png' % tag))
            pg.screenshot(path=os.path.join(OUT, 'noresult-cmit-%s-full.png' % tag), full_page=True)

        # 2) PubChem 화학물질 조회 클릭
        CHEM_CALLS.clear()
        pg.click('#mxUniBody [data-uni-act="pubchem"]')
        pg.wait_for_timeout(2200)
        nav = pg.evaluate("""() => ({
            tab: document.body.getAttribute('data-portal-tab'),
            input: (document.getElementById('chemInput') || {}).value || '',
            hash: location.hash,
            summary: (document.getElementById('chemSummary') || {}).innerText || '',
            cards: document.querySelectorAll('#chemCards .chem-card').length,
            uniHidden: document.getElementById('mxUnified').hidden
        })""")
        check('PubChem 클릭 → 화학물질 탭 이동', nav['tab'] == 'chem', nav)
        check('PubChem 클릭 → #chemInput = cmit', nav['input'] == 'cmit', nav['input'])
        sent = CHEM_CALLS[-1].get('items') if CHEM_CALLS else None
        check('PubChem 클릭 → /api/chem-search 조회 실행(items[0].name=cmit)',
              bool(sent) and sent[0].get('name') == 'cmit', sent)
        check('PubChem 클릭 → 결과 렌더(총 1개 물질·카드 1장)',
              ('1' in nav['summary'] and 'PubChem' in nav['summary']) and nav['cards'] >= 1,
              (nav['summary'][:80], nav['cards']))
        check('화학물질 탭에서 통합 결과 상자 숨김', nav['uniHidden'], nav['uniHidden'])
        if SHOTS and w == 390:
            pg.screenshot(path=os.path.join(OUT, 'pubchem-cmit-%s.png' % tag))
            pg.screenshot(path=os.path.join(OUT, 'pubchem-cmit-%s-full.png' % tag), full_page=True)

        # 3) HSE AI에게 묻기 클릭
        pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
        pg.wait_for_timeout(1600)
        pg.fill('#searchInput', 'cmit')
        pg.wait_for_timeout(1700)
        pg.click('#mxUniBody [data-uni-act="ai"]')
        pg.wait_for_timeout(1400)
        ai = pg.evaluate("""() => {
            const p = document.getElementById('hseAgentPanel');
            const t = (document.getElementById('hseAgentThread') || {}).innerText || '';
            const r = p ? p.getBoundingClientRect() : {width: 0, height: 0};
            const cs = p ? getComputedStyle(p) : {};
            return {open: !!p && !p.classList.contains('hidden') && p.hidden !== true
                     && cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 100 && r.height > 100,
                    size: (Math.round(r.width), Math.round(r.height)),
                    ctx: (document.getElementById('hseAgentCtx') || {}).textContent || '',
                    thread: t, q: t.indexOf('cmit') > -1};
        }""")
        check('HSE AI 클릭 → AI 패널 열림', ai['open'], (ai['open'], ai['size']))
        check('HSE AI 클릭 → 검색어가 담긴 질문이 올라감', ai['q'], ai['thread'][:120].replace('\n', ' / '))
        check('HSE AI 클릭 → 패널 맥락에 검색어 표시', 'cmit' in ai['ctx'], ai['ctx'])
        if SHOTS and w == 390:
            pg.screenshot(path=os.path.join(OUT, 'ai-ask-cmit-%s.png' % tag))
        pg.evaluate("() => HAI.close()")
        pg.wait_for_timeout(300)

        # 4) 결과가 일부 있는 경우
        pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
        pg.wait_for_timeout(1600)
        pg.fill('#searchInput', '추락')
        pg.wait_for_timeout(1700)
        s1 = pg.evaluate(ACTS_JS)
        check('‘추락’(화학물질 0건·한글) → 작은 링크 없음',
              bool(s1['sub']) and not s1['small'] and not s1['big'], (s1['sub'], s1['small']))
        pg.fill('#searchInput', 'PSM')
        pg.wait_for_timeout(1700)
        s2 = pg.evaluate(ACTS_JS)
        sk = [x['kind'] for x in s2['small']]
        check('‘PSM’(화학물질 0건·영문) → 결과 아래 작은 두 갈래',
              sk == ['pubchem', 'ai'] and '찾는 물질이 없나요' in s2['body'], (sk, s2['body'][-120:]))
        check('작은 링크도 탭 영역 ≥24px', all(x['h'] >= 24 for x in s2['small']), [x['h'] for x in s2['small']])
        if SHOTS and w == 390:
            pg.screenshot(path=os.path.join(OUT, 'partial-psm-%s.png' % tag))
            pg.screenshot(path=os.path.join(OUT, 'partial-psm-%s-full.png' % tag), full_page=True)

        # 5) 320px 넘침 · JS 오류
        pg.set_viewport_size({'width': 320, 'height': 844})
        pg.wait_for_timeout(400)
        pg.evaluate("() => { const el = document.getElementById('searchInput'); el.value = 'cmit'; HU.onSearch('cmit'); }")
        pg.wait_for_timeout(1000)
        ov = pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check('가로 넘침 0px (320px, 0건 화면)', ov <= 0, ov)
        if SHOTS and w == 390:
            pg.screenshot(path=os.path.join(OUT, 'noresult-cmit-320.png'), full_page=True)
        check('JS 오류 0', len(errs) == 0, errs[:4])
        ctx.close()
    b.close()

srv.shutdown()
print('\n=== 결과: %s ===' % ('전체 통과' if not FAILS else '실패 %d — %s' % (len(FAILS), ', '.join(FAILS))))
sys.exit(1 if FAILS else 0)
