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
    C) 가림 화면은 단순 안내만 — 「오픈 준비 중입니다」·「보다 나은 서비스로 찾아뵙기 위해 준비하고 있습니다.」
       두 줄과 카드 하나뿐이고, K-HSE·HSE-Hub 같은 브랜드명이 화면 본문과 <title> 에 0건이다.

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
outdir = os.path.join(ROOT, 'deliverables', 'pr-simple-lock')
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

LOCK_TITLE = '오픈 준비 중'
LOCK_H1 = '오픈 준비 중입니다'
LOCK_P = '보다 나은 서비스로 찾아뵙기 위해 준비하고 있습니다.'
# 보이는 본문·<title> 어디에도 나오면 안 되는 이름(브랜드·기관 오인 가능 명칭) — 소문자로 비교
BRAND_WORDS = ['k-hse', 'khse', 'hse-hub', 'hse insight hub', 'hse 허브', 'hsehub']
# 실명·회사명·계정처럼 공개 저장소에 남기면 안 되는 금지어는 이 파일에 두지 않는다.
#  · 같은 저장소의 저장소 공개 여부와 무관하게, 검사 목록 자체가 개인정보가 되지 않도록
#    추적하지 않는 로컬 파일(`tests/no_name.local.txt`, 한 줄에 하나, `#` 주석 가능)에서 읽는다.
#  · 파일이 없으면 공개 가능한 값(hse-hub-mu)만으로 검사하고, 그 사실을 결과에 남긴다.
#  · 전체 목록으로 검사하려면: printf '%s\n' … > tests/no_name.local.txt
NO_NAME_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'no_name.local.txt')
NO_NAME_PUBLIC = ['hse-hub-mu']


def _load_no_name():
    names = list(NO_NAME_PUBLIC)
    try:
        with open(NO_NAME_FILE, encoding='utf-8') as f:
            for line in f:
                s = line.strip()
                if s and not s.startswith('#'):
                    names.append(s)
    except FileNotFoundError:
        pass
    return names


NO_NAME = _load_no_name()
NO_NAME_LOCAL_ONLY = len(NO_NAME) > len(NO_NAME_PUBLIC)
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
    /* 브라우저 화면에 실제로 그려진 글자(숨긴 포털 본문은 innerText 에 안 들어온다) */
    bodyText: document.body ? document.body.innerText : '',
    /* 티저 카드·배지 같은 추가 요소 — 단순 안내 화면에서는 0개여야 한다 */
    cards: lock ? lock.querySelectorAll('article,.csl-cards,.csl-chip,.csl-no,.csl-ic,.csl-hero,.csl-brand').length : 0,
    card: lock && lock.querySelector('.csl-card') ? (() => {
      const r = lock.querySelector('.csl-card').getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width),
               h: Math.round(r.height), cx: Math.round(r.left + r.width / 2),
               cy: Math.round(r.top + r.height / 2) };
    })() : null,
    bg: lock ? getComputedStyle(lock).backgroundImage : '',
    h1: lock && lock.querySelector('h1') ? lock.querySelector('h1').innerText : '',
    pLine: lock && lock.querySelector('.csl-card p') ? lock.querySelector('.csl-card p').innerText : ''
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
    low = (st['bodyText'] + ' ' + st['title']).lower()
    check('문구: 제목 「%s」' % LOCK_TITLE, st['title'] == LOCK_TITLE, st['title'])
    check('문구: 헤드라인 「%s」' % LOCK_H1, LOCK_H1 in st['h1'], st['h1'])
    check('문구: 안내 한 줄', LOCK_P in txt, txt[:80])
    check('문구: 화면 본문이 두 줄뿐(서비스 설명·티저 없음)',
          [l.strip() for l in txt.splitlines() if l.strip()] == [LOCK_H1, LOCK_P],
          [l for l in txt.splitlines() if l.strip()])
    check('문구: 티저 카드·배지 등 추가 요소 0개', st['cards'] == 0, st['cards'])
    check('문구: 브랜드명 0건(화면 본문·<title>)',
          not [w for w in BRAND_WORDS if w in low], [w for w in BRAND_WORDS if w in low])
    check('문구: 이모지 0개', not EMOJI.search(txt), EMOJI.findall(txt)[:5])
    hit = [w for w in NO_NAME if w in st['bodyText']]
    check('문구: 실명·회사명·내부주소 없음' + ('' if NO_NAME_LOCAL_ONLY else ' (로컬 목록 없음 — 공개 값만 검사)'),
          not hit, hit)
    check('문구: 로그인/회원가입 유도 없음', '로그인' not in txt and '회원가입' not in txt)
    check('디자인: 딥네이비·틸 그라데이션 배경', 'gradient' in st['bg'], st['bg'][:80])
    check('디자인: 안내 카드 흰 바탕',
          pg.eval_on_selector('.csl-card', 'e => getComputedStyle(e).backgroundColor') == 'rgb(255, 255, 255)')

    # 안내 카드 하나 — 화면 가로 가운데, 폭 480px 이내, 화면 밖으로 넘치지 않음
    c = st['card']
    check('레이아웃 1440: 안내 카드 1장', bool(c), c)
    check('레이아웃 1440: 카드 가로 가운데(±2px)', bool(c) and abs(c['cx'] - 720) <= 2, c and c['cx'])
    check('레이아웃 1440: 카드 폭 480px 이내·바깥 여백 24px 이상',
          bool(c) and c['w'] <= 480 and c['x'] >= 24, c)
    check('레이아웃 1440: 카드 세로 가운데(±60px)', bool(c) and abs(c['cy'] - 450) <= 60, c and c['cy'])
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
        check('가림 390px %s: 제목 「%s」' % (name, LOCK_TITLE), st['title'] == LOCK_TITLE, st['title'])
        check('가림 390px %s: 단순 안내 두 줄' % name,
              [l.strip() for l in st['text'].splitlines() if l.strip()] == [LOCK_H1, LOCK_P], st['text'][:80])
        check('가림 390px %s: 카드 1장·가로 가운데' % name,
              bool(st['card']) and abs(st['card']['cx'] - 195) <= 2, st['card'])
        check('가림 390px %s: 브랜드명 0건' % name,
              not [w for w in BRAND_WORDS if w in (st['bodyText'] + ' ' + st['title']).lower()])
        shot(pg, tag + '-390x844')
        pg.close()

    # 768 태블릿 / 1024 중간 폭 — 모든 폭에서 카드 1장·가운데·가로 넘침 없음
    for w, h in [(768, 1024), (1024, 768)]:
        pg, errs, bad, posts = new_page(b_off, w, h)
        open_page(pg, OFFICIAL + '/')
        st = pg.evaluate(PROBE_LOCK)
        c = st['card']
        check('가림 %dx%d: 가로 넘침 0px' % (w, h), st['scrollW'] <= st['clientW'] + 1, st['scrollW'])
        check('가림 %dx%d: 포털 요소 0개' % (w, h), len(st['portalVisible']) == 0, st['portalVisible'][:3])
        check('가림 %dx%d: 카드 1장·가로 가운데' % (w, h),
              bool(c) and abs(c['cx'] - round(w / 2)) <= 2, c)
        check('가림 %dx%d: 추가 요소 0개·브랜드명 0건' % (w, h),
              st['cards'] == 0 and not [b for b in BRAND_WORDS if b in (st['bodyText'] + ' ' + st['title']).lower()],
              st['cards'])
        shot(pg, 'official-index-%dx%d' % (w, h))
        pg.close()

    b_off.close()

print()
failed = [r for r in results if not r[1]]
print('%d/%d passed' % (len(results) - len(failed), len(results)))
if failed:
    print('실패: ' + ', '.join(r[0] for r in failed))
sys.exit(1 if failed else 0)
