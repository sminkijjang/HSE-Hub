#!/usr/bin/env python3
"""내 작업실 개편 실측 — 「내 강의실」 + 「자격시험 > 산업안전지도사」 시험장.

390×844(아이폰) · 1440×900(PC) 두 화면에서 확인한다.

  ① 비로그인: 작업공간 게이트만 — 강의실·자격시험 탭/패널 없음, 회차 데이터 요청 없음
  ② 정회원 기본 OFF: 「내 강의실」 탭은 늘 있고, 「자격시험」 탭은 숨김(맞춤 기능 스위치 OFF)
  ③ 내 강의실: edu.html 이 남긴 진도(hsehub.edu.v2)를 읽어 '듣던 다음 교시'부터 이어 듣기
     — 링크가 실제로 edu.html#/learn/<과정>/<교시> 로 열려 그 교시 슬라이드가 뜨는지까지 확인
  ④ 진행 이력이 없을 때: 추천 시작 안내 + 「교육 페이지에서 강의 고르기」 링크
  ⑤ 스위치 ON: 「자격시험」 탭 등장 → 산업안전지도사 시험장
     (1차 보기 직접 클릭 + 2차 답안 직접 입력 → 채점하기 → 점수·정오답·해설·모범답안 비교·오답 노트)
  ⑥ 회차 전환(D-95↔D-96) · 다시 풀기 확인 단계 · 스위치 OFF(기록 유지)
  가로 넘침 0px · 콘솔 오류 0건도 함께 잰다.

  python3 tests/cert_quiz_check.py            # 검사만
  python3 tests/cert_quiz_check.py --shots    # 스크린샷까지 deliverables/pr-workspace-quiz/
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('CQ_PORT', '8842'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
SHOTS = '--shots' in sys.argv
OUT = os.path.join(ROOT, 'deliverables', 'pr-workspace-quiz')

H.log_message = lambda *a, **k: None


class QH(H):
    """정적 서버에는 Vercel 함수(/api/*)가 없다 — 화면이 조용하도록 최소 스텁만 돌려준다.
       (실서비스·Preview 에서는 실제 api/live-news.js 가 응답한다. 이 스텁은 로컬 검증 전용)"""

    def do_GET(self):
        if self.path.startswith('/api/live-news'):
            body = json.dumps({'ok': True, 'items': [], 'stub': True}, ensure_ascii=False).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        return super().do_GET()


threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), QH).serve_forever(), daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}/index.html'
problems = []


def check(cond, label, extra=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}' + (f' — {extra}' if extra else ''))
        problems.append(label + (f' — {extra}' if extra else ''))
    return cond


FAKE_HB = """
(() => {
  const s = { user: { id: 'test-user', email: 'tester@example.com', user_metadata: { name: '테스트' } } };
  if (window.HB) {
    HB.session = () => s; HB.sessionReady = () => true;
    HB.role = () => 'member'; HB.roleReady = () => true; HB.roleText = () => '정회원';
  }
  if (window.HSEAuth && HSEAuth.testSession) HSEAuth.testSession(s, 'member');
  return !!(window.HU && HU.wsAllowed && HU.wsAllowed());
})();
"""

# edu.html 이 남기는 진도 모양 그대로 — 채용 시 교육 1~3교시, 지도사 2차 화공안전 1교시
SEED_EDU = """
(() => {
  const at = (s) => new Date(s).toISOString();
  localStorage.setItem('hsehub.edu.v2', JSON.stringify({
    v: 2, certs: [], courses: {
      hire8: { started: at('2026-12-15T01:00:00+09:00'), modules: {
        1: { done: true, score: 100, at: at('2026-12-15T01:30:00+09:00') },
        2: { done: true, score: 100, at: at('2026-12-15T01:45:00+09:00') },
        3: { done: true, score: 100, at: at('2026-12-15T02:00:00+09:00') }
      } },
      'cert-chem2': { started: at('2026-12-15T00:00:00+09:00'), modules: {
        1: { done: true, score: 100, at: at('2026-12-15T00:30:00+09:00') }
      } }
    }
  }));
  return true;
})();
"""

METRICS = """
(() => {
  const de = document.documentElement;
  const vis = (sel) => {
    const e = document.querySelector(sel);
    if (!e) return 'missing';
    if (e.hidden) return 'hidden';
    const s = getComputedStyle(e);
    if (s.display === 'none' || s.visibility === 'hidden') return 'hidden';
    return e.getBoundingClientRect().height > 0 ? 'visible' : 'hidden';
  };
  const sw = document.getElementById('cqPrefToggle');
  const q = (sel) => document.querySelector(sel);
  const tabGeo = (() => {
    const bar = q('.uh-ws-tabs'), b = document.getElementById('wsTabCert');
    if (!bar || !b) return null;
    const br = bar.getBoundingClientRect(), tr = b.getBoundingClientRect();
    return {
      scroll: bar.scrollWidth, client: bar.clientWidth,
      inView: tr.left >= br.left - 1 && tr.right <= br.right + 1,
      w: Math.round(tr.width), h: Math.round(tr.height)
    };
  })();
  return {
    overflowX: Math.max(0, de.scrollWidth - de.clientWidth),
    view: document.body.getAttribute('data-portal-view'),
    tab: (window.HSW && HSW.tab) ? HSW.tab() : '',
    classTab: vis('#wsTabClass'),
    certTab: vis('#wsTabCert'),
    classPanel: vis('#wsPanelClass'),
    certPanel: vis('#wsPanelCert'),
    wsView: vis('#workspaceView'),
    gate: vis('#workspaceGate'),
    featureCard: vis('#wsFeatureCard'),
    quickCert: (() => { const e = q('[data-cq-entry]'); return !e ? 'missing' : (e.hidden ? 'hidden' : 'visible'); })(),
    toggleChecked: sw ? !!sw.checked : null,
    toggleAria: sw ? sw.getAttribute('aria-checked') : null,
    homeClassRows: document.querySelectorAll('#wsHomeClass .ws-row').length,
    homeFirstHref: (() => { const a = q('#wsHomeClass a.ws-row-act.primary'); return a ? a.getAttribute('href') : ''; })(),
    classRows: document.querySelectorAll('#wsClassList .ws-class').length,
    classFirstHref: (() => { const a = q('#wsClassList .ws-class-acts a.primary'); return a ? a.getAttribute('href') : ''; })(),
    classFirstTitle: (() => { const a = q('#wsClassList .ws-class-t'); return a ? a.textContent.trim() : ''; })(),
    classNext: (() => { const p = q('#wsClassList .ws-class-next'); return p ? p.textContent.replace(/\\s+/g, ' ').trim() : ''; })(),
    classPct: (() => { const p = q('#wsClassList .ws-class-pct'); return p ? p.textContent.replace(/\\s+/g, ' ').trim() : ''; })(),
    classEmpty: (() => { const e = q('#wsClassList .ws-empty'); return e ? e.innerText.replace(/\\s+/g, ' ').trim() : ''; })(),
    pickLink: (() => { const a = q('#wsClassList a[data-ws-pick-lecture]') || document.getElementById('wsClassPickLink'); return a ? a.textContent.trim() : ''; })(),
    recoRows: document.querySelectorAll('#wsClassReco .ws-quick-a').length,
    exams: Array.from(document.querySelectorAll('#cqRoot .cq-exam')).map(b => b.textContent.replace(/\\s+/g, ' ').trim()),
    examOn: (() => { const b = q('#cqRoot .cq-exam.is-on'); return b ? b.textContent.replace(/\\s+/g, ' ').trim() : ''; })(),
    examSoon: document.querySelectorAll('#cqRoot .cq-exam.soon').length,
    chips: document.querySelectorAll('#cqRoot .cq-chip').length,
    roundLine: (() => { const e = q('.cq-roundline'); return e ? e.innerText.replace(/\\s+/g, ' ') : ''; })(),
    cards: document.querySelectorAll('#cqRoot .ws-card.cq-q').length,
    mcCards: document.querySelectorAll('#cqRoot .ws-card.cq-q:not(.cq-essay)').length,
    essayCard: document.querySelectorAll('#cqRoot .cq-essay').length,
    textarea: !!document.getElementById('cqEssayText'),
    result: vis('#cqResult'),
    score: (() => { const b = q('#cqResult .cq-score'); return b ? b.innerText.replace(/\\s+/g, ' ').trim() : ''; })(),
    resRows: Array.from(document.querySelectorAll('#cqResult .cq-res-row')).map(r => r.innerText.replace(/\\s+/g, ' ').trim()),
    submitText: (() => { const e = q('#cqSubmitBar'); return e ? e.innerText.replace(/\\s+/g, ' ').trim().slice(0, 90) : ''; })(),
    gradeBtn: !!q('[data-cq-grade]'),
    answerBoxes: document.querySelectorAll('.cq-answer-box').length,
    modelBox: (() => { const e = q('.cq-answer-box.model'); return e ? e.innerText.replace(/\\s+/g, ' ').trim().slice(0, 220) : ''; })(),
    myAnswer: (() => { const e = q('.cq-answer-box .cq-answer-t'); return e ? e.innerText.replace(/\\s+/g, ' ').trim().slice(0, 160) : ''; })(),
    selfChecks: document.querySelectorAll('.cq-self-row input[type=checkbox]').length,
    wrongRows: document.querySelectorAll('#cqWrong .ws-row').length,
    verdicts: document.querySelectorAll('#cqRoot .cq-verdict').length,
    disabledOpts: document.querySelectorAll('#cqRoot .cq-opt input[disabled]').length,
    notice: (() => { const e = q('.cq-notice'); return e ? e.textContent.trim() : ''; })(),
    info: (window.HSCQ && HSCQ.info) ? HSCQ.info() : null,
    rec: (() => {
      try {
        const v = JSON.parse(localStorage.getItem('hsehub.certquiz.v1') || 'null');
        return (v && v.byUser && v.byUser['test-user']) || null;
      } catch (e) { return null; }
    })(),
    pref: (() => {
      try {
        const v = JSON.parse(localStorage.getItem('hsehub.certquiz.pref.v1') || 'null');
        return (v && v.byUser && v.byUser['test-user']) || null;
      } catch (e) { return null; }
    })(),
    tabGeo
  };
})();
"""

ESSAY_TEXT = (
    '○ 소요분출량은 과압 원인별로 각각 산정한 분출유량이고, 배출용량은 그중 가장 큰 값입니다.\n'
    '○ 과압 원인: 출구 차단, 냉각수 중단, 비응축성 가스 축적, 외부 화재, 열팽창 등.\n'
    '○ 외부 화재 시 W = Q / λ, 소화·배유설비가 없으면 Q = 61,000 × A^0.82, 노출면적은 지표면 7.5 m까지.\n'
    '○ 축적압력: 비화재 단일 110 %, 복수 116 %, 화재 121 %(설치 개수와 무관).'
)


def shot(page, name, full=False):
    if not SHOTS:
        return ''
    path = os.path.join(OUT, f'{name}.png')
    try:
        # 긴 화면(문제 4개 + 해설)은 full_page 를 css 배율로 잡아야 캡처 한도를 넘지 않는다
        page.screenshot(path=path, full_page=full, scale='css' if full else 'device')
    except Exception as exc:  # noqa: BLE001 — 캡처 한도 초과 시 보이는 화면만 남긴다
        print(f'  (스크린샷 대체: {name} — {exc})')
        page.screenshot(path=path)
    return path


def open_index(page):
    page.goto(BASE, wait_until='domcontentloaded')
    page.wait_for_timeout(800)
    page.wait_for_function("window.HU && window.HSW && window.HSCQ")
    return page


def as_member(page):
    page.evaluate(FAKE_HB)
    page.evaluate("HU.setPortalView('workspace')")
    page.wait_for_timeout(700)


def run(pw, width, height, tag):
    browser = pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    page = browser.new_page(viewport={'width': width, 'height': height}, device_scale_factor=2)
    errors, requests, shots, http_bad = [], [], [], []
    page.on('console', lambda m: errors.append({'type': m.type, 'text': m.text}) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append({'type': 'pageerror', 'text': str(e)}))
    page.on('request', lambda r: requests.append(r.url))
    page.on('response', lambda r: http_bad.append((r.status, r.url)) if (r.status >= 400 and '127.0.0.1' in r.url) else None)

    res = {'viewport': f'{width}x{height}'}

    # ---------- ① 비로그인 ----------
    open_index(page)
    page.evaluate("HU.setPortalView('workspace')")
    page.wait_for_timeout(500)
    g = page.evaluate(METRICS)
    res['guest'] = g
    print(f'\n[{tag}] ① 비로그인')
    check(g['wsView'] == 'hidden' and g['gate'] == 'visible', '비로그인 → 작업공간 게이트만 보인다',
          json.dumps({'ws': g['wsView'], 'gate': g['gate']}, ensure_ascii=False))
    check(g['classPanel'] == 'hidden' and g['certPanel'] == 'hidden', '비로그인 → 강의실·시험장 패널 비노출',
          json.dumps({'class': g['classPanel'], 'cert': g['certPanel']}, ensure_ascii=False))
    check(g['classRows'] == 0 and g['homeClassRows'] == 0, '비로그인 → 강의실 내용도 그리지 않는다',
          json.dumps({'class': g['classRows'], 'home': g['homeClassRows']}, ensure_ascii=False))
    check(g['featureCard'] == 'hidden', '비로그인 → 맞춤 기능 스위치도 비노출', g['featureCard'])
    check(g['cards'] == 0, '비로그인 → 시험장 문제 카드 0개', str(g['cards']))
    check(not any('cert_quiz.json' in u for u in requests), '비로그인 → 회차 데이터 요청 없음')
    check(g['overflowX'] == 0, '비로그인 가로 넘침 0px', str(g['overflowX']))
    shots.append(shot(page, f'{tag}-01-guest'))

    # ---------- ② 정회원 · 기본 OFF ----------
    page.evaluate(SEED_EDU)
    as_member(page)
    off = page.evaluate(METRICS)
    res['memberOff'] = off
    print(f'[{tag}] ② 정회원 · 기본 OFF')
    check(off['info'] is not None, 'HSCQ 모듈 로드', json.dumps(off['info'], ensure_ascii=False)[:80])
    check(off['info'] is not None and off['info']['graded'] is False, '로그인 직후 채점 기록 없음', json.dumps(off['info'], ensure_ascii=False)[:80])
    check(off['toggleChecked'] is False and off['toggleAria'] == 'false', '맞춤 기능 스위치 기본 OFF',
          json.dumps({'checked': off['toggleChecked'], 'aria': off['toggleAria']}, ensure_ascii=False))
    check(off['wsView'] == 'visible' and off['featureCard'] == 'visible', '정회원 → 내 작업실·맞춤 기능 카드 열림',
          json.dumps({'ws': off['wsView'], 'feat': off['featureCard']}, ensure_ascii=False))
    check(off['classTab'] == 'visible', '「내 강의실」 탭은 기본으로 보인다', off['classTab'])
    check(off['certTab'] == 'hidden', '기본 OFF → 「자격시험」 탭 미노출', off['certTab'])
    check(off['certPanel'] == 'hidden' and off['quickCert'] == 'hidden', '기본 OFF → 시험장·바로가기 숨김',
          json.dumps({'panel': off['certPanel'], 'quick': off['quickCert']}, ensure_ascii=False))
    check(off['tab'] == 'home', '시작 탭은 「내 작업실」', off['tab'])
    check(off['homeClassRows'] == 2, '첫 화면 「현재 강의실」 요약 2개', str(off['homeClassRows']))
    check('#/learn/hire8/4' in off['homeFirstHref'], '요약 카드가 다음 교시(4교시)로 이어진다', off['homeFirstHref'])
    check(off['overflowX'] == 0, 'OFF 상태 가로 넘침 0px', str(off['overflowX']))
    shots.append(shot(page, f'{tag}-02-home-off'))

    # ---------- ③ 내 강의실 ----------
    page.click('#wsTabClass')
    page.wait_for_timeout(600)
    cl = page.evaluate(METRICS)
    res['classroom'] = cl
    print(f'[{tag}] ③ 내 강의실')
    check(cl['tab'] == 'class' and cl['classPanel'] == 'visible', '「내 강의실」 탭 열림',
          json.dumps({'tab': cl['tab'], 'panel': cl['classPanel']}, ensure_ascii=False))
    check(cl['classRows'] == 2, '듣는 중인 강의 2개(채용 시 교육·지도사 2차)', str(cl['classRows']))
    check('채용 시' in cl['classFirstTitle'], '최근 학습한 강의가 맨 위', cl['classFirstTitle'])
    check('제4교시' in cl['classNext'], '다음 교시(제4교시) 안내', cl['classNext'])
    check('3/8교시' in cl['classPct'], '진도 3/8교시 표시', cl['classPct'])
    check('#/learn/hire8/4' in cl['classFirstHref'], '이어 듣기 링크가 4교시 학습으로 연결',
          str(cl['classFirstHref']))
    check(cl['recoRows'] >= 3, '이어 들을 강의 추천 카드', str(cl['recoRows']))
    check('교육 페이지에서 강의 고르기' in cl['pickLink'], '강의 고르기 링크 상시 제공', cl['pickLink'])
    check(cl['overflowX'] == 0, '내 강의실 가로 넘침 0px', str(cl['overflowX']))
    shots.append(shot(page, f'{tag}-03-classroom', full=True))

    # 링크를 실제로 눌러 edu.html 그 교시 슬라이드가 열리는지
    href = cl['classFirstHref']
    page.goto(f'http://127.0.0.1:{PORT}/' + href.lstrip('/'), wait_until='domcontentloaded')
    page.wait_for_timeout(2200)
    play = page.evaluate("""(() => {
      const v = document.getElementById('viewPlayer');
      const k = document.querySelector('#slideInner .slide-kicker');
      const c = document.getElementById('pCourse');
      return {
        hash: location.hash,
        player: v ? !v.classList.contains('hidden') : false,
        kicker: k ? k.textContent.trim() : '',
        course: c ? c.textContent.trim() : ''
      };
    })()""")
    res['eduPlayer'] = play
    check('/learn/hire8/4' in play['hash'], '이어 듣기 → edu.html#/learn/hire8/4 로 이동', play['hash'])
    check(play['player'] is True, '학습 플레이어가 열린다', json.dumps(play, ensure_ascii=False))
    check('제4교시' in play['kicker'], '듣던 4교시 슬라이드부터 시작', play['kicker'])
    shots.append(shot(page, f'{tag}-04-edu-resume'))

    # ---------- ④ 진행 이력이 없을 때 ----------
    open_index(page)
    page.evaluate("localStorage.removeItem('hsehub.edu.v2')")
    as_member(page)
    page.click('#wsTabClass')
    page.wait_for_timeout(600)
    emp = page.evaluate(METRICS)
    res['classroomEmpty'] = emp
    print(f'[{tag}] ④ 진행 이력 없음')
    check(emp['classRows'] == 0 and '듣고 있는 강의가 없습니다' in emp['classEmpty'], '빈 상태 안내 문구',
          emp['classEmpty'][:70])
    check('교육 페이지에서 강의 고르기' in emp['classEmpty'] or '교육 페이지에서 강의 고르기' in emp['pickLink'],
          '빈 상태에도 「교육 페이지에서 강의 고르기」 링크', emp['pickLink'])
    check(emp['overflowX'] == 0, '빈 상태 가로 넘침 0px', str(emp['overflowX']))

    # ---------- ⑤ 스위치 ON → 자격시험 > 산업안전지도사 ----------
    open_index(page)
    page.evaluate(SEED_EDU)
    as_member(page)
    page.click('#wsTabHome')          # 스위치는 내 작업실 첫 화면에 있다
    page.wait_for_timeout(400)
    page.locator('.cq-switch').click()
    page.wait_for_timeout(1100)
    on = page.evaluate(METRICS)
    res['turnedOn'] = on
    print(f'[{tag}] ⑤ 스위치 ON → 자격시험')
    check(on['toggleChecked'] is True and on['toggleAria'] == 'true', '스위치 켜짐',
          json.dumps({'checked': on['toggleChecked'], 'aria': on['toggleAria']}, ensure_ascii=False))
    check(on['certTab'] == 'visible', 'ON → 「자격시험」 탭 등장', on['certTab'])
    check(on['certPanel'] == 'visible' and on['tab'] == 'cert', 'ON → 자격시험 탭으로 바로 이동',
          json.dumps({'panel': on['certPanel'], 'tab': on['tab']}, ensure_ascii=False))
    check(on['examOn'].startswith('산업안전지도사'), '자격시험 안에 「산업안전지도사」 선택',
          on['examOn'][:40])
    check('화공안전' in on['examOn'], '전공(화공안전) 표시', on['examOn'][:60])
    check(on['examSoon'] == 1, '다른 자격시험 자리는 「준비 중」으로 비워 둠(확장 구조)', str(on['examSoon']))
    check(on['mcCards'] == 3 and on['essayCard'] == 1, '1차 객관식 3 + 2차 서술 1 카드', json.dumps({'mc': on['mcCards'], 'essay': on['essayCard']}))
    check(on['chips'] == 2, '회차 선택 칩 2개(D-95·D-96)', str(on['chips']))
    check('D-95' in on['roundLine'], '최신 회차(D-95) 기본 선택', on['roundLine'][:50])
    check(on['result'] == 'missing' and on['verdicts'] == 0, '채점 전에는 결과·해설이 없다',
          json.dumps({'result': on['result'], 'verdicts': on['verdicts']}))
    check(on['textarea'] is True and on['answerBoxes'] == 0, '채점 전에는 답안 입력창만(모범답안 비노출)',
          json.dumps({'textarea': on['textarea'], 'boxes': on['answerBoxes']}))
    check(on['gradeBtn'] is True, '채점하기 버튼 표시', on['submitText'][:60])
    check(any('cert_quiz.json' in u for u in requests), 'ON → 회차 데이터 1회 요청')
    check(on['overflowX'] == 0, '시험장 가로 넘침 0px', str(on['overflowX']))
    if width <= 420:
        check(on['tabGeo'] is not None and on['tabGeo']['inView'] is True,
              '모바일 탭 줄에서 「자격시험」 탭이 가려지지 않는다', json.dumps(on['tabGeo'], ensure_ascii=False))
    shots.append(shot(page, f'{tag}-05-quiz', full=True))

    # 보기 직접 클릭 — 문제1 정답(⑤), 문제2 오답(①), 문제3 정답(④)
    page.locator('#cqQ1 .cq-opt').nth(4).click()
    page.locator('#cqQ2 .cq-opt').nth(0).click()
    page.locator('#cqQ3 .cq-opt').nth(3).click()
    page.wait_for_timeout(250)
    pre = page.evaluate(METRICS)
    check('응답 3/4' in pre['submitText'].replace('·', '/') or '응답 3' in pre['submitText'],
          '고른 보기가 응답 수에 반영', pre['submitText'][:50])

    # 2차 답안 직접 입력
    page.fill('#cqEssayText', ESSAY_TEXT)
    page.wait_for_timeout(800)
    typed = page.evaluate(METRICS)
    check(typed['textarea'] is True and '2차 답안' in typed['submitText'], '2차 답안 입력이 응답 표시에 반영',
          typed['submitText'][:60])

    # 채점하기 한 번
    page.click('[data-cq-grade]')
    page.wait_for_selector('#cqResult')
    page.wait_for_timeout(600)
    gr = page.evaluate(METRICS)
    res['graded'] = gr
    print(f'[{tag}] ⑤-2 채점하기')
    check(gr['result'] == 'visible', '채점하기 → 결과 카드가 한 화면에 열린다', gr['result'])
    check('2 / 3' in gr['score'] or '2/3' in gr['score'], '1차 점수 2/3 표시', gr['score'][:60])
    check('67' in gr['score'], '1차 정답률 67% 표시', gr['score'][:60])
    check('2차 자가 채점' in gr['score'], '2차 자가 채점 칸 표시', gr['score'][:80])
    check(len(gr['resRows']) == 3 and any('정답' in r for r in gr['resRows']) and any('오답' in r for r in gr['resRows']),
          '문항별 정오답 목록', json.dumps(gr['resRows'], ensure_ascii=False)[:160])
    v1 = page.inner_text('#cqQ1 .cq-verdict')
    v2 = page.inner_text('#cqQ2 .cq-verdict')
    body1 = page.inner_text('#cqQ1')
    check('정답' in v1, '문제1 정답 판정', v1.replace('\n', ' '))
    check('오답' in v2 and '정답 ⑤' in v2.replace('\n', ' '), '문제2 오답·정답 ⑤ 안내', v2.replace('\n', ' '))
    check('해설' in body1 and '근거 법령' in body1 and '암기 팁' in body1, '문제1 해설·근거 법령·암기 팁',
          body1[:80].replace('\n', ' '))
    check(page.locator('#cqQ2 .cq-opt.is-answer').count() == 1 and page.locator('#cqQ2 .cq-opt.is-wrong').count() == 1,
          '문제2 정답·오답 보기 강조', '')
    check(gr['disabledOpts'] == 15, '채점 뒤 보기는 잠긴다(실수로 답이 바뀌지 않게)', str(gr['disabledOpts']))
    check(gr['answerBoxes'] == 2 and '모범답안' in gr['modelBox'], '2차 내 답안 ↔ 모범답안 비교',
          gr['modelBox'][:60])
    check('소요분출량' in gr['modelBox'], '모범답안 본문 표시', gr['modelBox'][:60])
    check('소요분출량' in gr['myAnswer'], '내가 쓴 답안이 그대로 보인다', gr['myAnswer'][:60])
    check(gr['selfChecks'] == 3, '2차 자가 채점 체크 3개(배점별)', str(gr['selfChecks']))
    check(gr['wrongRows'] == 1, '오답 노트 1문항', str(gr['wrongRows']))
    check('채점했습니다' in gr['submitText'], '채점 후 제출 바가 결과 상태로 바뀐다', gr['submitText'][:50])
    check(gr['overflowX'] == 0, '채점 후 가로 넘침 0px', str(gr['overflowX']))
    shots.append(shot(page, f'{tag}-06-graded', full=True))

    # 2차 자가 채점 — 10점·5점 항목 체크 → 2차 점수 15/20
    page.locator('.cq-self-row input').nth(0).click()
    page.wait_for_timeout(300)
    page.locator('.cq-self-row input').nth(1).click()
    page.wait_for_timeout(400)
    selfscore = page.evaluate(METRICS)
    res['selfChecked'] = selfscore
    check('15 / 20' in selfscore['score'], '자가 채점 15/20 반영', selfscore['score'][:80])

    # 기록 저장 확인
    rec = ((selfscore['rec'] or {}).get('rounds') or {}).get('d95-2026-12-15') or {}
    mc = rec.get('mc') or {}
    essay = rec.get('essay') or {}
    check(mc.get('1', {}).get('ok') is True, '기록 저장 — 문제1 정답', json.dumps(mc.get('1'), ensure_ascii=False))
    check(mc.get('2', {}).get('ok') is False and mc.get('2', {}).get('pick') == 1, '기록 저장 — 문제2 오답·선택 보기',
          json.dumps(mc.get('2'), ensure_ascii=False))
    check(len(essay.get('text') or '') > 40, '기록 저장 — 2차 작성 답안', str(len(essay.get('text') or '')))
    check(bool(rec.get('gradedAt')), '기록 저장 — 채점 시각', str(rec.get('gradedAt')))
    check(((selfscore['pref'] or {}).get('on')) is True, '설정 저장 — 계정별 ON', json.dumps(selfscore['pref'], ensure_ascii=False))

    # ---------- ⑥ 회차 전환 ----------
    page.locator('.cq-chip').nth(1).click()
    page.wait_for_timeout(500)
    sw = page.evaluate(METRICS)
    print(f'[{tag}] ⑥ 회차 전환·다시 풀기')
    check('D-96' in sw['roundLine'], '회차 전환 — D-96 열림', sw['roundLine'][:40])
    check(sw['result'] == 'missing' and sw['verdicts'] == 0 and sw['textarea'] is True,
          'D-96 은 미응답 상태(결과·해설 없음)', json.dumps({'result': sw['result'], 'v': sw['verdicts']}))
    page.locator('.cq-chip').nth(0).click()
    page.wait_for_timeout(500)
    back = page.evaluate(METRICS)
    check(back['result'] == 'visible' and back['verdicts'] == 3, 'D-95 로 돌아오면 채점 기록 유지',
          json.dumps({'result': back['result'], 'v': back['verdicts']}))

    # ---------- ⑦ 스위치 OFF ----------
    page.click('#wsTabHome')
    page.wait_for_timeout(400)
    page.locator('.cq-switch').click()
    page.wait_for_timeout(700)
    off2 = page.evaluate(METRICS)
    res['turnedOff'] = off2
    print(f'[{tag}] ⑦ 스위치 OFF')
    check(off2['certTab'] == 'hidden', 'OFF → 「자격시험」 탭 다시 숨김', off2['certTab'])
    check(off2['certPanel'] == 'hidden', 'OFF → 시험장 패널 숨김', off2['certPanel'])
    check(off2['tab'] == 'home', 'OFF → 내 작업실 첫 화면으로 복귀', off2['tab'])
    check(off2['quickCert'] == 'hidden', 'OFF → 바로가기 항목 숨김', off2['quickCert'])
    check(off2['toggleAria'] == 'false', 'OFF → 스위치 꺼짐 표시', str(off2['toggleAria']))
    keep = ((((off2['rec'] or {}).get('rounds') or {}).get('d95-2026-12-15')) or {}).get('mc') or {}
    check(bool(keep.get('1')), 'OFF 후에도 풀이 기록은 남는다', json.dumps(list(keep.keys()), ensure_ascii=False))
    check(off2['overflowX'] == 0, 'OFF 후 가로 넘침 0px', str(off2['overflowX']))
    shots.append(shot(page, f'{tag}-07-off-again'))

    # 새로고침해도 OFF 유지 → 다시 켜서 '다시 풀기' 확인 단계
    open_index(page)
    as_member(page)
    rl = page.evaluate(METRICS)
    check(rl['certTab'] == 'hidden' and (rl['toggleChecked'] is False), '새로고침해도 OFF 유지',
          json.dumps({'tab': rl['certTab'], 'on': rl['toggleChecked']}, ensure_ascii=False))
    page.click('#wsTabHome')
    page.wait_for_timeout(300)
    page.locator('.cq-switch').click()
    page.wait_for_timeout(1000)
    page.click('[data-cq-reset]')
    page.wait_for_timeout(300)
    check(page.locator('[data-cq-reset-yes]').count() == 1, '다시 풀기는 확인 단계를 거친다',
          str(page.locator('[data-cq-reset-yes]').count()))
    page.click('[data-cq-reset-yes]')
    page.wait_for_timeout(700)
    wiped = page.evaluate(METRICS)
    wmc = ((((wiped['rec'] or {}).get('rounds') or {}).get('d95-2026-12-15')) or {}).get('mc') or {}
    check(not wmc.get('1'), '다시 풀기 — 이 회차 기록 지움', json.dumps(list(wmc.keys()), ensure_ascii=False))
    check(wiped['result'] == 'missing' and wiped['verdicts'] == 0 and wiped['textarea'] is True,
          '다시 풀기 — 미응답 상태로 돌아감',
          json.dumps({'result': wiped['result'], 'v': wiped['verdicts'], 'ta': wiped['textarea']}))
    check(wiped['overflowX'] == 0, '다시 풀기 후 가로 넘침 0px', str(wiped['overflowX']))

    res['shots'] = shots
    res['consoleErrors'] = errors
    res['httpErrors'] = http_bad
    check(len(http_bad) == 0, '로컬 HTTP 오류(4xx·5xx) 0건', json.dumps(http_bad[:4], ensure_ascii=False))
    check(len(errors) == 0, '콘솔·페이지 오류 0건', json.dumps(errors[:4], ensure_ascii=False))
    browser.close()
    return res


def main():
    if SHOTS:
        os.makedirs(OUT, exist_ok=True)
    out = {}
    with sync_playwright() as pw:
        out['mobile390'] = run(pw, 390, 844, 'mq-mobile-390')
        out['desktop1440'] = run(pw, 1440, 900, 'mq-desktop-1440')
    if SHOTS or os.path.isdir(OUT):
        os.makedirs(OUT, exist_ok=True)
        with open(os.path.join(OUT, 'metrics.json'), 'w', encoding='utf-8') as fh:
            json.dump(out, fh, ensure_ascii=False, indent=1)
    print('\n============================')
    if problems:
        print(f'실패 {len(problems)}건')
        for p in problems:
            print('  ✗ ' + p)
        return 1
    print('모든 항목 통과 — 가로 넘침 0px · 콘솔 오류 0건')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
