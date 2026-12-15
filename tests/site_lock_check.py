#!/usr/bin/env python3
"""공식 도메인(khsehub.com) 전체 「오픈 준비 중」 가림 실측 — js/coming-soon.js (SITE_LOCK)

  · 판별은 location.hostname 만 본다(쿼리·헤더·테스트 플래그 없음).
    - 가림 호스트 검증: Chromium `--host-resolver-rules` 로
      khsehub.com / www.khsehub.com / hse-hub-3zv.pages.dev(+브랜치 별칭) / hse-hub.pages.dev 을
      로컬 정적 서버(127.0.0.1)로 매핑해 실제 호스트명 그대로 확인한다.
    - 개발용(Vercel)·Preview·로컬 검증: 127.0.0.1 (localhost) 그대로 — 포털이 100% 동작해야 한다.

  검사 항목
    A) 127.0.0.1 : 포털 4화면·#board·#workspace 가 지금과 똑같이 열리고, 가림 화면이 없다
    A-2) hse-hub-mu.vercel.app(개발용)·Preview(*.vercel.app) : 같은 파일을 실제 hostname 으로 열어
         가림 화면이 뜨지 않고 포털이 그대로 동작하는지 확인(Preview 는 SSO 보호라 로컬 응답으로 대신)
    B) khsehub.com · www.khsehub.com · 백업 hse-hub-3zv.pages.dev(+브랜치 별칭) · hse-hub.pages.dev :
       모든 주소에서 「오픈 준비 중」 화면 하나만 보이고
       포털 헤더·로그인·게시판·AI·작업실·교육은 화면에 닿지 않는다(보이는 포털 요소 0개,
       터치/클릭 히트테스트도 전부 가림 화면), 개인정보성 POST 0건, 가로 넘침 0px, 콘솔 오류 0건

  사용: python3 tests/site_lock_check.py [--shots]
"""
import os
import re
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('SL_PORT', '8873'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')

shots = '--shots' in sys.argv
outdir = os.path.join(ROOT, 'deliverables', 'pr-site-lock', 'shots')
if shots:
    os.makedirs(outdir, exist_ok=True)

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright  # noqa: E402

LOCAL = 'http://127.0.0.1:%d' % PORT
OFFICIAL = 'http://khsehub.com:%d' % PORT
WWW = 'http://www.khsehub.com:%d' % PORT
HOSTMAP = ('--host-resolver-rules=MAP khsehub.com 127.0.0.1,MAP www.khsehub.com 127.0.0.1,'
           'MAP hse-hub-3zv.pages.dev 127.0.0.1,MAP *.hse-hub-3zv.pages.dev 127.0.0.1,'
           'MAP hse-hub.pages.dev 127.0.0.1')
PAGES = 'http://hse-hub-3zv.pages.dev:%d' % PORT
PAGES_BRANCH = 'http://feat-site-coming-soon-lock.hse-hub-3zv.pages.dev:%d' % PORT
PAGES_LEGACY = 'http://hse-hub.pages.dev:%d' % PORT

LOCK_TITLE = 'K-HSE Insight Hub · 정식 오픈 준비 중'
CHIP = 'COMING SOON · 정식 오픈 준비 중'
HEADLINE = '현장의 모든 안전·환경 실무,'
HEADLINE2 = '곧 한 화면에서 만납니다.'
LEAD = '현장에서 매번 따로 찾고 만들던 실무 기준을 한곳에 모으고 있습니다.'
LEAD2 = '최종 점검과 약관·개인정보 보호 체계를 정비하고 있습니다.'
CARDS = ['오늘의 HSE 브리핑', 'AI JSA · 현장 분석', '실무자 커뮤니티 · 교육']
GONE_CARD = '화학물질 · 지정수량'   # 민기님 요청으로 뺀 카드 — 다시 들어오면 실패
FOOT = 'K-HSE Insight Hub · 정식 오픈 준비 중'
NO_NAME = ['홍길동', '테스트회사', 'TestCompany', '테스트고등학교', 'hse-hub-mu', 'test-user', 'test-user2']
EMOJI = re.compile('[\U0001F300-\U0001FAFF\u2600-\u27BF\uFE0F\u2B00-\u2BFF]')

results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else ' — ' + str(detail)))


def new_page(browser, w, h):
    pg = browser.new_page(viewport={'width': w, 'height': h})
    errs = []
    bad = []
    posts = []
    pg.on('console', lambda m: errs.append(m.type + ': ' + m.text)
          if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('response', lambda r: bad.append((r.status, r.url)) if r.status >= 400 else None)
    pg.on('request', lambda r: posts.append((r.method, r.url))
          if r.method in ('POST', 'PUT', 'PATCH', 'DELETE') else None)
    return pg, errs, bad, posts


def hard_4xx(bad):
    return [b for b in bad if '/api/' not in b[1]]


def shot(pg, name, full=False):
    if not shots:
        return ''
    p = os.path.join(outdir, name + '.png')
    pg.screenshot(path=p, full_page=full)
    return p


def open_page(pg, url):
    """가림 화면은 load 이벤트 대신 DOM 이 그려진 뒤를 기준으로 본다(포털 모듈이 늦게 붙어도 안전)."""
    pg.goto(url, wait_until='load', timeout=90000)
    pg.wait_for_timeout(1800)


# 가림 화면 상태를 한 번에 읽는다
PROBE_LOCK = """() => {
  const lock = document.getElementById('csLock');
  const win = { w: innerWidth, h: innerHeight };
  const cs = (el) => el ? getComputedStyle(el) : null;
  const portalNodes = [];
  Array.from(document.body ? document.body.children : []).forEach((el) => {
    if (el === lock) return;
    const s = cs(el);
    if (s && s.display !== 'none' && el.getBoundingClientRect().width * el.getBoundingClientRect().height > 0) {
      portalNodes.push(el.tagName + '.' + (el.className || '').toString().slice(0, 30));
    }
  });
  // 화면 위에서 실제로 만질 수 있는 것 = 가림 화면 안쪽이어야 한다
  const pts = [[6, 6], [win.w - 6, 6], [6, win.h - 6], [win.w - 6, win.h - 6],
               [Math.round(win.w / 2), Math.round(win.h / 2)],
               [Math.round(win.w / 2), 4], [Math.round(win.w / 2), win.h - 4]];
  const outside = pts.filter((p) => {
    const t = document.elementFromPoint(p[0], p[1]);
    return !(lock && t && lock.contains(t));
  }).length;
  const txt = lock ? lock.innerText : '';
  return {
    hasLock: !!lock,
    lockVisible: !!(lock && lock.getBoundingClientRect().width > 0),
    portalVisible: portalNodes,
    outsidePoints: outside,
    title: document.title,
    headerVisible: !!document.querySelector('.uh-header') &&
      cs(document.querySelector('.uh-header')).display !== 'none',
    mainWrapVisible: !!document.getElementById('mainWrap') &&
      cs(document.getElementById('mainWrap')).display !== 'none',
    loginButtons: Array.from(document.querySelectorAll('[data-hb-login],#boardLoginBtn,.uh-account'))
      .filter((e) => e.getBoundingClientRect().width > 0).length,
    siteLocked: !!(window.HSECS && window.HSECS.siteLocked),
    supabaseLoader: typeof window.supabase,
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
    text: txt,
    cards: lock ? lock.querySelectorAll('.csl-card').length : 0,
    cardTitles: lock ? Array.from(lock.querySelectorAll('.csl-card h2')).map((h) => h.textContent) : [],
    grid: lock ? (() => {
      const g = lock.querySelector('.csl-cards');
      if (!g) return null;
      const c = getComputedStyle(g);
      const rs = Array.from(g.querySelectorAll('.csl-card')).map((e) => e.getBoundingClientRect());
      return {
        tracks: c.gridTemplateColumns.split(/\\s+/).filter((v) => v !== '').length,
        widths: rs.map((r) => Math.round(r.width)),
        heights: rs.map((r) => Math.round(r.height)),
        tops: rs.map((r) => Math.round(r.top)),
        gap: parseFloat(c.columnGap) || 0,
        width: Math.round(g.getBoundingClientRect().width)
      };
    })() : null,
    chip: lock && lock.querySelector('.csl-chip') ? lock.querySelector('.csl-chip').innerText : '',
    h1: lock && lock.querySelector('h1') ? lock.querySelector('h1').innerText : '',
    lead2: lock ? lock.innerText : ''
  };
}"""

# 포털이 그대로 살아 있는지(로컬·Vercel 기준)
PROBE_LOCAL = """() => ({
  hasLock: !!document.getElementById('csLock'),
  siteLocked: !!(window.HSECS && window.HSECS.siteLocked),
  mainWrap: !!document.getElementById('mainWrap') &&
    getComputedStyle(document.getElementById('mainWrap')).display !== 'none',
  header: !!document.querySelector('.uh-header') &&
    getComputedStyle(document.querySelector('.uh-header')).display !== 'none',
  scrollW: document.documentElement.scrollWidth,
  clientW: document.documentElement.clientWidth
})"""

with sync_playwright() as p:
    # ---------------- A) 로컬(127.0.0.1) — 포털은 지금과 100% 같아야 한다 ----------------
    b_local = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    for path, probe_sel, label in [
        ('/index.html', '#mainWrap', '포털 홈'),
        ('/jsa.html', '#mainWrap', 'AI JSA'),
        ('/edu.html', '#viewCatalog', '안전보건교육'),
        ('/risk.html', '#viewHome', '위험성평가'),
    ]:
        pg, errs, bad, posts = new_page(b_local, 1440, 900)
        open_page(pg, LOCAL + path)
        st = pg.evaluate(PROBE_LOCAL)
        check('로컬 %s(%s): 가림 화면 없음' % (label, path), not st['hasLock'])
        check('로컬 %s: SITE_LOCK 꺼짐' % label, st['siteLocked'] is False)
        check('로컬 %s: 포털 본문 노출' % label, st['mainWrap'] and st['header'])
        check('로컬 %s: %s 렌더' % (label, probe_sel), pg.locator(probe_sel).count() > 0, probe_sel)
        check('로컬 %s: 콘솔 오류 0' % label, not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
        check('로컬 %s: 가로 넘침 0px' % label, st['scrollW'] <= st['clientW'] + 1, st['scrollW'])
        pg.close()

    # 모바일 로컬(포털 홈) — 가로 넘침·오류 없음
    pg, errs, bad, posts = new_page(b_local, 390, 844)
    open_page(pg, LOCAL + '/index.html')
    st = pg.evaluate(PROBE_LOCAL)
    check('로컬 390px 포털 홈: 가림 화면 없음', not st['hasLock'])
    check('로컬 390px 포털 홈: 가로 넘침 0px', st['scrollW'] <= st['clientW'] + 1, st['scrollW'])
    check('로컬 390px 포털 홈: 콘솔 오류 0', not errs and not hard_4xx(bad), errs[:3] + hard_4xx(bad)[:3])
    shot(pg, 'local-index-390x844')
    pg.close()

    # #board · #workspace 해시도 로컬에서는 그대로 열린다
    for h, label in [('#board', '게시판'), ('#workspace', '내 작업실')]:
        pg, errs, bad, posts = new_page(b_local, 1440, 900)
        open_page(pg, LOCAL + '/' + h)
        st = pg.evaluate(PROBE_LOCAL)
        check('로컬 %s: 가림 화면 없음' % label, not st['hasLock'])
        check('로컬 %s: 포털 살아 있음' % label, st['mainWrap'])
        pg.close()

    # 쿼리로 우회되지 않는다
    pg, errs, bad, posts = new_page(b_local, 1440, 900)
    open_page(pg, LOCAL + '/?host=khsehub.com&lock=1')
    st = pg.evaluate(PROBE_LOCAL)
    check('로컬 ?host=khsehub.com: 가림 화면 없음(정상 노출)', not st['hasLock'] and st['mainWrap'])
    pg.close()

    # ---------------- A-2) *.vercel.app 호스트 — 같은 파일을 실제 hostname 으로 열어 본다 ----------------
    #   Preview 는 Vercel SSO 보호가 걸려 있어 외부에서 열리지 않으므로,
    #   브랜치의 파일을 그대로 응답하면서 주소만 실제 vercel.app 호스트로 두고 확인한다.
    def install_local_fulfill(pg, base):
        import mimetypes

        def handler(route):
            u = route.request.url
            p = u[len(base):]
            for cut in ('#', '?'):
                p = p.split(cut)[0]
            if p in ('', '/'):
                p = '/index.html'
            f = os.path.join(ROOT, p.lstrip('/'))
            if not os.path.isfile(f):
                route.fulfill(status=404, body=b'not found')
                return
            ctype = mimetypes.guess_type(f)[0] or 'application/octet-stream'
            if ctype.startswith('text/') or ctype in ('application/javascript', 'application/json'):
                ctype += '; charset=utf-8'
            route.fulfill(status=200, body=open(f, 'rb').read(), headers={'content-type': ctype})

        pg.route(base + '/**', handler)

    for vbase, label in [('https://hse-hub-mu.vercel.app', 'hse-hub-mu.vercel.app'),
                         ('https://hse-hub-git-feat-site-coming-soon-lock-hse-hub1.vercel.app',
                          'Preview(*.vercel.app)')]:
        for path, sel, plabel in [('/', '#mainWrap', '포털 홈'), ('/edu.html', '#viewCatalog', '교육')]:
            pg, errs, bad, posts = new_page(b_local, 1440, 900)
            install_local_fulfill(pg, vbase)
            pg.goto(vbase + path, wait_until='domcontentloaded', timeout=60000)
            pg.wait_for_timeout(2200)
            st = pg.evaluate(PROBE_LOCAL)
            check('%s %s: 가림 화면 없음(지금과 동일)' % (label, plabel), not st['hasLock'] and st['siteLocked'] is False)
            check('%s %s: 포털 본문·%s 노출' % (label, plabel, sel), st['mainWrap'] and pg.locator(sel).count() > 0)
            check('%s %s: 콘솔 오류 0' % (label, plabel), not errs and not hard_4xx(bad), errs[:2] + hard_4xx(bad)[:2])
            check('%s %s: 가로 넘침 0px' % (label, plabel), st['scrollW'] <= st['clientW'] + 1, st['scrollW'])
            pg.close()
    b_local.close()

    # ---------------- B) 가림 호스트 — 「오픈 준비 중」 하나만 ----------------
    b_off = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox', HOSTMAP])

    OFFICIAL_CASES = [
        ('/', OFFICIAL, 'official-index'),
        ('/index.html', OFFICIAL, 'official-index-html'),
        ('/jsa.html', OFFICIAL, 'official-jsa'),
        ('/edu.html', OFFICIAL, 'official-edu'),
        ('/risk.html', OFFICIAL, 'official-risk'),
        ('/#board', OFFICIAL, 'official-board'),
        ('/#workspace', OFFICIAL, 'official-workspace'),
        ('/?utm_source=naver', OFFICIAL, 'official-query'),
        ('/', WWW, 'official-www'),
        ('/jsa.html', WWW, 'official-www-jsa'),
        # 백업(Cloudflare Pages) — 프로젝트 도메인·브랜치 별칭·짧은 이름 모두 같은 가림 화면
        ('/', PAGES, 'pages-index'),
        ('/edu.html', PAGES, 'pages-edu'),
        ('/', PAGES_BRANCH, 'pages-branch'),
        ('/', PAGES_LEGACY, 'pages-legacy'),
    ]

    for path, base, tag in OFFICIAL_CASES:
        pg, errs, bad, posts = new_page(b_off, 1440, 900)
        open_page(pg, base + path)
        st = pg.evaluate(PROBE_LOCK)
        name = tag.replace('official-', '').replace('pages-', 'pages.dev ')
        check('가림 %s: 가림 화면 표시' % name, st['hasLock'] and st['lockVisible'])
        check('가림 %s: 제목' % name, st['title'] == LOCK_TITLE, st['title'])
        check('가림 %s: SITE_LOCK 켜짐' % name, st['siteLocked'] is True)
        check('가림 %s: 화면에 보이는 포털 요소 0개' % name, len(st['portalVisible']) == 0, st['portalVisible'][:4])
        check('가림 %s: 포털 헤더·본문·로그인 안 보임' % name,
              not st['headerVisible'] and not st['mainWrapVisible'] and st['loginButtons'] == 0,
              (st['headerVisible'], st['mainWrapVisible'], st['loginButtons']))
        check('가림 %s: 클릭·터치가 닿는 곳 전부 가림 화면' % name, st['outsidePoints'] == 0, st['outsidePoints'])
        check('가림 %s: 가로 넘침 0px' % name, st['scrollW'] <= st['clientW'] + 1, st['scrollW'])
        check('가림 %s: 콘솔 오류 0' % name, not errs and not hard_4xx(bad), errs[:2] + hard_4xx(bad)[:2])
        check('가림 %s: 쓰기(POST/PUT/PATCH/DELETE) 0건' % name, not posts, posts[:3])
        pg.close()

    # 문구·디자인 상세 (대표 1회)
    pg, errs, bad, posts = new_page(b_off, 1440, 900)
    open_page(pg, OFFICIAL + '/')
    st = pg.evaluate(PROBE_LOCK)
    txt = st['text']
    check('문구: 칩', CHIP in st['chip'], st['chip'])
    check('문구: 헤드라인', HEADLINE in st['h1'] and HEADLINE2 in st['h1'], st['h1'])
    check('문구: 의도·배경', LEAD in txt, txt[:80])
    check('문구: 점검·약관 안내', LEAD2 in txt)
    check('문구: 티저 카드 3장', st['cards'] == 3, st['cards'])
    check('문구: 카드 제목(01→03)', st['cardTitles'] == CARDS, st['cardTitles'])
    check('문구: 뺀 카드(화학물질·지정수량) 없음', GONE_CARD not in txt, GONE_CARD)
    check('문구: 하단 문구', FOOT in txt)
    check('문구: 이모지 0개', not EMOJI.search(txt), EMOJI.findall(txt)[:5])
    check('문구: 실명·회사명·내부주소 없음',
          not [w for w in NO_NAME if w in txt], [w for w in NO_NAME if w in txt])
    check('문구: 로그인/회원가입 유도 없음', '로그인' not in txt and '회원가입' not in txt)
    check('디자인: 포털 히어로와 같은 그라데이션',
          'radial-gradient' in pg.eval_on_selector('.csl-hero', 'e => getComputedStyle(e).backgroundImage'))
    check('디자인: 틸 포인트(hl)', pg.eval_on_selector('.csl-hero h1 .hl', 'e => getComputedStyle(e).color')
          == 'rgb(94, 224, 195)')

    # 카드 3장 — 3열이 가로를 꽉 채우고, 같은 줄·같은 폭·같은 높이(빈 칸·어중간한 카드 없음)
    g = st['grid']
    check('레이아웃 1440: 카드 3열 그리드', bool(g) and g['tracks'] == 3, g and g['tracks'])
    check('레이아웃 1440: 3장이 한 줄·같은 폭·같은 높이',
          bool(g) and len(set(g['tops'])) == 1 and len(set(g['widths'])) == 1 and len(set(g['heights'])) == 1,
          g and (g['tops'], g['widths'], g['heights']))
    check('레이아웃 1440: 3열이 가로를 꽉 채움(남는 폭 2px 이내)',
          bool(g) and abs(sum(g['widths']) + g['gap'] * (g['tracks'] - 1) - g['width']) <= 2,
          g and (sum(g['widths']), g['gap'], g['width']))
    shot(pg, 'official-index-1440x900')
    pg.close()

    # 390×844 모바일 — 4화면 모두
    for path, tag in [('/', 'official-index'), ('/jsa.html', 'official-jsa'),
                      ('/edu.html', 'official-edu'), ('/risk.html', 'official-risk')]:
        pg, errs, bad, posts = new_page(b_off, 390, 844)
        open_page(pg, OFFICIAL + path)
        st = pg.evaluate(PROBE_LOCK)
        name = tag.replace('official-', '')
        check('공식 390px %s: 가림 화면 표시' % name, st['hasLock'] and st['lockVisible'])
        check('공식 390px %s: 화면에 보이는 포털 요소 0개' % name, len(st['portalVisible']) == 0, st['portalVisible'][:3])
        check('공식 390px %s: 가로 넘침 0px' % name, st['scrollW'] <= st['clientW'] + 1,
              (st['scrollW'], st['clientW']))
        check('공식 390px %s: 콘솔 오류 0' % name, not errs and not hard_4xx(bad), errs[:2])
        check('가림 390px %s: 카드 3장·1열' % name, st['cards'] == 3 and st['grid']['tracks'] == 1,
              (st['cards'], st['grid']['tracks']))
        shot(pg, tag + '-390x844')
        pg.close()

    # 768 태블릿 / 1024 중간 폭 — 모든 폭에서 3열·가로 넘침 없음
    for w, h in [(768, 1024), (1024, 768)]:
        pg, errs, bad, posts = new_page(b_off, w, h)
        open_page(pg, OFFICIAL + '/')
        st = pg.evaluate(PROBE_LOCK)
        g = st['grid']
        check('가림 %dx%d: 가로 넘침 0px' % (w, h), st['scrollW'] <= st['clientW'] + 1, st['scrollW'])
        check('가림 %dx%d: 포털 요소 0개' % (w, h), len(st['portalVisible']) == 0, st['portalVisible'][:3])
        check('가림 %dx%d: 카드 3열·한 줄·같은 폭' % (w, h),
              bool(g) and g['tracks'] == 3 and len(set(g['tops'])) == 1 and len(set(g['widths'])) == 1,
              g and (g['tracks'], g['tops'], g['widths']))
        check('가림 %dx%d: 3열이 가로를 꽉 채움' % (w, h),
              bool(g) and abs(sum(g['widths']) + g['gap'] * 2 - g['width']) <= 2,
              g and (sum(g['widths']), g['width']))
        shot(pg, 'official-index-%dx%d' % (w, h))
        pg.close()

    b_off.close()

print()
failed = [r for r in results if not r[1]]
print('%d/%d passed' % (len(results) - len(failed), len(results)))
if failed:
    print('실패: ' + ', '.join(r[0] for r in failed))
sys.exit(1 if failed else 0)
