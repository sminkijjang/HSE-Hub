#!/usr/bin/env python3
"""내 작업실 「지도사 데일리 퀴즈」 시험장 실측 — 390×844(아이폰) · 1440×900(PC).

확인하는 것(요구사항 그대로)
  ① 비로그인: 퀴즈 탭·시험장 비노출(작업공간 게이트만) + 회차 데이터 요청 없음
  ② 로그인 직후: 맞춤 기능 스위치 기본 OFF · 「지도사 퀴즈」 탭 미노출
  ③ 스위치 ON: 탭 등장 → D-95 4문제 풀이(1차 3문제 채점·해설·근거 법령·암기 팁,
     2차 답안 작성 + 모범답안·채점 포인트 보기) → 기록 저장 확인
  ④ 스위치 OFF: 탭·시험장 다시 숨김(새로고침해도 OFF 유지)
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
  return {
    overflowX: Math.max(0, de.scrollWidth - de.clientWidth),
    view: document.body.getAttribute('data-portal-view'),
    tab: (window.HSW && HSW.tab) ? HSW.tab() : '',
    quizTab: vis('#wsTabQuiz'),
    quizPanel: vis('#wsPanelQuiz'),
    wsView: vis('#workspaceView'),
    gate: vis('#workspaceGate'),
    featureCard: vis('#wsFeatureCard'),
    quickEntry: (() => { const e = document.querySelector('[data-cq-entry]'); return !e ? 'missing' : (e.hidden ? 'hidden' : 'visible'); })(),
    toggleChecked: sw ? !!sw.checked : null,
    toggleAria: sw ? sw.getAttribute('aria-checked') : null,
    prefState: (document.getElementById('cqPrefState') || {}).textContent || '',
    cards: document.querySelectorAll('#cqRoot .ws-card.cq-q').length,
    chips: document.querySelectorAll('#cqRoot .cq-chip').length,
    roundLine: (document.querySelector('.cq-roundline') || {}).textContent || '',
    enabled: !!(window.HSCQ && HSCQ.enabled && HSCQ.enabled()),
    info: (window.HSCQ && HSCQ.info) ? HSCQ.info() : null,
    modelOpen: (() => { const m = document.getElementById('cqModel'); return m ? !m.hidden : null; })(),
    store: (() => {
      try { return JSON.parse(localStorage.getItem('hsehub.certquiz.v1') || 'null'); } catch (e) { return null; }
    })(),
    pref: (() => {
      try { return JSON.parse(localStorage.getItem('hsehub.certquiz.pref.v1') || 'null'); } catch (e) { return null; }
    })()
  };
})();
"""

VERDICT = """
(() => {
  const q = document.querySelector('#cqQ{n} .cq-verdict');
  return q ? q.innerText : '';
})()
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
    page.goto(BASE, wait_until='domcontentloaded')
    page.wait_for_timeout(900)
    page.evaluate("HU.setPortalView('workspace')")
    page.wait_for_timeout(500)
    g = page.evaluate(METRICS)
    res['guest'] = g
    print(f'\n[{tag}] ① 비로그인')
    check(g['wsView'] == 'hidden' and g['gate'] == 'visible', '비로그인 → 작업공간 게이트만 보인다', json.dumps({'ws': g['wsView'], 'gate': g['gate']}, ensure_ascii=False))
    check(g['quizTab'] == 'hidden', '비로그인 → 「지도사 퀴즈」 탭 비노출', g['quizTab'])
    check(g['quizPanel'] == 'hidden', '비로그인 → 퀴즈 시험장 패널 비노출', g['quizPanel'])
    check(g['featureCard'] == 'hidden', '비로그인 → 맞춤 기능 스위치도 비노출', g['featureCard'])
    check(g['cards'] == 0, '비로그인 → 시험장 문제 카드 0개', str(g['cards']))
    check(not any('cert_quiz.json' in u for u in requests), '비로그인 → 회차 데이터 요청 없음')
    check(g['overflowX'] == 0, '비로그인 가로 넘침 0px', str(g['overflowX']))
    shots.append(shot(page, f'{tag}-01-guest'))

    # ---------- ② 로그인 직후 = 기본 OFF ----------
    page.evaluate(FAKE_HB)
    page.evaluate("HU.setPortalView('workspace')")
    page.wait_for_timeout(900)
    off = page.evaluate(METRICS)
    res['memberOff'] = off
    print(f'[{tag}] ② 로그인 직후(기본 OFF)')
    check(off['enabled'] is False, '로그인 직후 스위치 기본 OFF', str(off['enabled']))
    check(off['wsView'] == 'visible', '정회원 → 내 작업실 열림', off['wsView'])
    check(off['featureCard'] == 'visible', '내 작업실 첫 화면에 맞춤 기능 카드', off['featureCard'])
    check(off['toggleChecked'] is False and off['toggleAria'] == 'false', '스위치 꺼짐 상태 표시', json.dumps({'checked': off['toggleChecked'], 'aria': off['toggleAria']}, ensure_ascii=False))
    check(off['quizTab'] == 'hidden', '기본 OFF → 「지도사 퀴즈」 탭 미노출', off['quizTab'])
    check(off['quizPanel'] == 'hidden', '기본 OFF → 시험장 패널 숨김', off['quizPanel'])
    check(off['quickEntry'] == 'hidden', '기본 OFF → 바로가기 항목도 숨김', off['quickEntry'])
    check(off['tab'] == 'home', '기본 OFF → 시작 탭은 내 작업실', off['tab'])
    check(off['cards'] == 0, '기본 OFF → 문제 카드 미생성', str(off['cards']))
    check(off['overflowX'] == 0, 'OFF 상태 가로 넘침 0px', str(off['overflowX']))
    shots.append(shot(page, f'{tag}-02-off'))

    # ---------- ③ 스위치 ON ----------
    page.locator('.cq-switch').click()   # 스위치 라벨 클릭(실제 사용자 동작)
    page.wait_for_timeout(1100)
    on = page.evaluate(METRICS)
    res['turnedOn'] = on
    print(f'[{tag}] ③ 스위치 ON')
    check(on['toggleChecked'] is True and on['toggleAria'] == 'true', '스위치 켜짐 상태 표시', json.dumps({'checked': on['toggleChecked'], 'aria': on['toggleAria']}, ensure_ascii=False))
    check(on['quizTab'] == 'visible', 'ON → 「지도사 퀴즈」 탭 등장', on['quizTab'])
    check(on['quizPanel'] == 'visible', 'ON → 시험장 패널 표시', on['quizPanel'])
    check(on['tab'] == 'quiz', 'ON → 시험장으로 바로 이동', on['tab'])
    check(on['quickEntry'] == 'visible', 'ON → 바로가기 항목 노출', on['quickEntry'])
    check(on['cards'] == 4, 'D-95 4문제 카드(1차 3 + 2차 1)', str(on['cards']))
    check(on['chips'] == 2, '회차 선택 칩 2개(D-95·D-96)', str(on['chips']))
    check('D-95' in on['roundLine'], '최신 회차(D-95) 기본 선택', on['roundLine'][:60])
    check(any('cert_quiz.json' in u for u in requests), 'ON → 회차 데이터 1회 요청')
    check(on['overflowX'] == 0, '시험장 가로 넘침 0px', str(on['overflowX']))
    shots.append(shot(page, f'{tag}-03-quiz', full=True))

    # 1차 문제 1 · 정답(⑤) 선택 → 채점
    page.locator('#cqQ1 .cq-opt').nth(4).click()
    page.click('[data-cq-submit="1"]')
    page.wait_for_selector('#cqQ1 .cq-verdict')
    v1 = page.inner_text('#cqQ1 .cq-verdict')
    body1 = page.inner_text('#cqQ1')
    check('정답' in v1, '문제1 정답 판정', v1.replace('\n', ' '))
    check('근거 법령' in body1, '문제1 근거 법령 표시')
    check('암기 팁' in body1, '문제1 암기 팁 표시')
    check('해설' in body1, '문제1 상세 해설 표시')

    # 1차 문제 2 · 오답(①) 선택 → 채점
    page.locator('#cqQ2 .cq-opt').nth(0).click()
    page.click('[data-cq-submit="2"]')
    page.wait_for_selector('#cqQ2 .cq-verdict')
    v2 = page.inner_text('#cqQ2 .cq-verdict')
    check('오답' in v2, '문제2 오답 판정', v2.replace('\n', ' '))
    check('정답 ⑤' in v2, '문제2 정답 ⑤ 안내', v2.replace('\n', ' '))
    check(page.locator('#cqQ2 .cq-opt.is-answer').count() == 1, '문제2 정답 보기 강조')
    check(page.locator('#cqQ2 .cq-opt.is-wrong').count() == 1, '문제2 내가 고른 오답 강조')

    # 1차 문제 3 · 정답(④) 선택 → 채점
    page.locator('#cqQ3 .cq-opt').nth(3).click()
    page.click('[data-cq-submit="3"]')
    page.wait_for_selector('#cqQ3 .cq-verdict')
    v3 = page.inner_text('#cqQ3 .cq-verdict')
    check('정답' in v3, '문제3 정답 판정', v3.replace('\n', ' '))

    # 2차 서술 — 답안 작성 후 모범답안 보기
    page.fill('#cqEssayText', ESSAY_TEXT)
    page.wait_for_timeout(800)
    page.click('[data-cq-essay-toggle]')
    page.wait_for_timeout(400)
    essayOpen = page.evaluate(METRICS)
    res['essayOpen'] = essayOpen
    essayBox = page.inner_text('#cqModel') if page.locator('#cqModel').count() else ''
    check(essayOpen['modelOpen'] is True, '2차 모범답안·채점 포인트 펼침')
    check('모범답안' in essayBox and '채점 포인트' in essayBox, '2차 모범답안·채점 포인트 표시')
    check('소요분출량' in essayBox, '2차 모범답안 본문 표시')
    check(essayOpen['overflowX'] == 0, '채점 후 가로 넘침 0px', str(essayOpen['overflowX']))
    shots.append(shot(page, f'{tag}-04-graded', full=True))

    st = essayOpen['store'] or {}
    u = (st.get('byUser') or {}).get('test-user') or {}
    rr = (u.get('rounds') or {}).get('d95-2026-12-15') or {}
    mc = rr.get('mc') or {}
    essayRec = rr.get('essay') or {}
    check(mc.get('1', {}).get('ok') is True, '기록 저장 — 문제1 정답', json.dumps(mc.get('1'), ensure_ascii=False))
    check(mc.get('2', {}).get('ok') is False and mc.get('2', {}).get('pick') == 1, '기록 저장 — 문제2 오답·선택 보기', json.dumps(mc.get('2'), ensure_ascii=False))
    check(mc.get('3', {}).get('ok') is True, '기록 저장 — 문제3 정답', json.dumps(mc.get('3'), ensure_ascii=False))
    check(len(essayRec.get('text') or '') > 40, '기록 저장 — 2차 작성 답안', str(len(essayRec.get('text') or '')))
    check(essayRec.get('revealed') is True, '기록 저장 — 모범답안 열람 상태')
    pref = (essayOpen['pref'] or {}).get('byUser') or {}
    check(pref.get('test-user', {}).get('on') is True, '설정 저장 — 계정별 ON', json.dumps(pref.get('test-user'), ensure_ascii=False))
    check(page.locator('#cqRoot .cq-wrong .ws-row').count() == 1, '오답 노트에 1문항', str(page.locator('#cqRoot .cq-wrong .ws-row').count()))

    # 회차 바꾸기 — D-96 은 별도 회차로 열리고, D-95 기록은 그대로
    page.locator('.cq-chip').nth(1).click()
    page.wait_for_timeout(500)
    sw = page.evaluate(METRICS)
    check('D-96' in sw['roundLine'], '회차 전환 — D-96 열림', sw['roundLine'][:40])
    check(page.locator('#cqQ1 .cq-verdict').count() == 0, 'D-96 은 미응답 상태로 열림', str(page.locator('#cqQ1 .cq-verdict').count()))
    page.locator('.cq-chip').nth(0).click()
    page.wait_for_timeout(500)
    check(page.locator('#cqQ1 .cq-verdict').count() == 1, 'D-95 로 돌아오면 채점 기록 유지')

    # ---------- ④ 스위치 OFF ----------
    page.click('[data-ws-tab="home"]')      # 스위치는 내 작업실 첫 화면에 있다
    page.wait_for_timeout(500)
    page.locator('.cq-switch').click()
    page.wait_for_timeout(700)
    off2 = page.evaluate(METRICS)
    res['turnedOff'] = off2
    print(f'[{tag}] ④ 스위치 OFF')
    check(off2['quizTab'] == 'hidden', 'OFF → 「지도사 퀴즈」 탭 다시 숨김', off2['quizTab'])
    check(off2['quizPanel'] == 'hidden', 'OFF → 시험장 패널 숨김', off2['quizPanel'])
    check(off2['tab'] == 'home', 'OFF → 내 작업실 첫 화면으로 복귀', off2['tab'])
    check(off2['quickEntry'] == 'hidden', 'OFF → 바로가기 항목 숨김', off2['quickEntry'])
    check(off2['toggleAria'] == 'false', 'OFF → 스위치 꺼짐 표시', str(off2['toggleAria']))
    check(((off2['pref'] or {}).get('byUser') or {}).get('test-user', {}).get('on') is False, 'OFF → 설정 저장(계정별)')
    rr2 = ((((off2['store'] or {}).get('byUser') or {}).get('test-user') or {}).get('rounds') or {}).get('d95-2026-12-15') or {}
    check(bool((rr2.get('mc') or {}).get('1')), 'OFF 후에도 풀이 기록은 남는다', json.dumps(list((rr2.get('mc') or {}).keys()), ensure_ascii=False))
    check(off2['overflowX'] == 0, 'OFF 후 가로 넘침 0px', str(off2['overflowX']))
    shots.append(shot(page, f'{tag}-05-off-again'))

    # 새로고침해도 OFF 유지
    page.reload(wait_until='domcontentloaded')
    page.wait_for_timeout(900)
    page.wait_for_function("window.HB && window.HU && window.HSEAuth")
    page.evaluate(FAKE_HB)
    page.evaluate("HU.setPortalView('workspace')")
    page.wait_for_timeout(900)
    rl = page.evaluate(METRICS)
    res['afterReload'] = rl
    check(rl['quizTab'] == 'hidden' and rl['enabled'] is False, '새로고침해도 OFF 유지', json.dumps({'tab': rl['quizTab'], 'on': rl['enabled']}, ensure_ascii=False))

    # 다시 풀기 — 확인 단계를 거쳐야 지우고, 지운 뒤에는 빈 상태로 돌아간다
    page.locator('.cq-switch').click()
    page.wait_for_timeout(900)
    page.click('[data-cq-reset]')
    page.wait_for_timeout(300)
    check(page.locator('[data-cq-reset-yes]').count() == 1, '기록 지우기는 확인 단계를 거친다', str(page.locator('[data-cq-reset-yes]').count()))
    page.click('[data-cq-reset-yes]')
    page.wait_for_timeout(600)
    wiped = page.evaluate(METRICS)
    wipedMc = ((((wiped['store'] or {}).get('byUser') or {}).get('test-user') or {}).get('rounds') or {}).get('d95-2026-12-15') or {}
    check(not wipedMc.get('mc'), '다시 풀기 — 이 회차 기록 지움', json.dumps(list((wipedMc.get('mc') or {}).keys()), ensure_ascii=False))
    check(page.locator('#cqQ1 .cq-verdict').count() == 0, '다시 풀기 — 미응답 상태로 돌아감', str(page.locator('#cqQ1 .cq-verdict').count()))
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
