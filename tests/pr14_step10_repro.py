#!/usr/bin/env python3
"""Step 10 버그 재현 — 「준비 사항 묻기」 닫고 다시 눌러도 팝업이 안 뜨는 문제.

  python3 tests/pr14_step10_repro.py

로컬 서버에 /api/hse-agent 스텁을 붙여 응답을 일부러 늦춘다(무료 AI 응답 지연과 같은 상황).
  1) 카드 묻기 → 로딩 → 닫기(✕) → 같은 버튼 다시 묻기  : 패널이 다시 열리는가?
  2) 3초 지연 중 닫고 다른 카드 묻기                      : 새 질문이 반영되는가?
  3) 응답이 끝난 뒤 다시 묻기                            : 정상인가?
  4) 요청이 영영 안 끝나는 경우(무한 대기)               : busy 잠금이 풀리는가?
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import local_server  # noqa: E402

PORT = int(os.environ.get('PR14_PORT', '8841'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')

DELAY = {'v': 3.0, 'hang': False}


class Slow(local_server.H):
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
        if DELAY['hang']:
            time.sleep(120)
        else:
            time.sleep(DELAY['v'])
        out = json.dumps({'ok': True, 'answer': {'headline': '테스트 답변', 'bullets': ['요점 1', '요점 2']},
                          'echo': q[:40]}, ensure_ascii=False).encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(out)))
        self.end_headers()
        self.wfile.write(out)


threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), Slow).serve_forever(), daemon=True).start()
time.sleep(0.5)

from playwright.sync_api import sync_playwright  # noqa: E402

BASE = f'http://127.0.0.1:{PORT}'
problems = []


def bad(m):
    problems.append(m)
    print('  ✗ ' + m)


def ok(m):
    print('  ✓ ' + m)


STATE = """() => {
  const p = document.getElementById('hseAgentPanel');
  const fab = document.getElementById('hseAgentFab');
  const t = document.getElementById('hseAgentThread');
  const open = !!p && !p.classList.contains('hidden');
  const cs = fab ? getComputedStyle(fab) : null;
  return {
    open,
    bodyClass: document.body.className,
    thread: t ? t.children.length : 0,
    loading: !!document.getElementById('hseAgentLoading'),
    fabOpacity: cs ? cs.opacity : null,
    fabHidden: cs ? (cs.opacity === '0' || cs.visibility === 'hidden' || cs.display === 'none') : null,
    topOpacity: (() => { const b = document.getElementById('scrollTopBtn'); return b ? getComputedStyle(b).opacity : null; })(),
    lastUser: (() => { const els = t ? Array.from(t.querySelectorAll('.bg-navy-900')) : []; const l = els[els.length-1]; return l ? (l.textContent||'').trim().slice(0, 30) : ''; })(),
    lastAnswer: (() => { const els = t ? Array.from(t.children) : []; const l = els[els.length-1]; return l ? (l.textContent||'').trim().slice(0, 40) : ''; })()
  };
}"""


def load(pg):
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(f'{BASE}/index.html', wait_until='networkidle', timeout=60000)
    pg.wait_for_timeout(2000)
    return errs


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])

    print('\n== A. 응답 3초 지연 ==')
    DELAY['v'] = 3.0
    DELAY['hang'] = False
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    load(pg)
    asks = pg.locator('#feedContainer [data-ask]')
    print(f'  카드 묻기 버튼 {asks.count()}개')
    asks.nth(0).click()
    pg.wait_for_timeout(700)
    s = pg.evaluate(STATE)
    print('  A1 첫 클릭:', json.dumps(s, ensure_ascii=False)[:260])
    if not s['open'] or not s['loading']:
        bad(f'A1: 첫 클릭에 패널/로딩이 없음 open={s["open"]} loading={s["loading"]}')
    else:
        ok('A1: 첫 클릭 → 패널 열림 + 로딩 표시')
    # 닫기(✕)
    pg.click('#hseAgentClose')
    pg.wait_for_timeout(300)
    if pg.evaluate(STATE)['open']:
        bad('A1: ✕ 닫기가 안 됨')
    # 같은 버튼 다시 (요청은 아직 진행 중)
    asks.nth(0).click()
    pg.wait_for_timeout(800)
    s = pg.evaluate(STATE)
    if not s['open']:
        bad(f'A1: 닫은 뒤 같은 버튼을 다시 눌러도 패널이 안 뜸 — thread {s["thread"]} loading {s["loading"]}')
    elif s['light'] if False else False:
        pass
    else:
        # 새 요청의 로딩이 보여야 '다시 눌렀다'는 것이 확인된다
        if s['loading']:
            ok('A1: 닫은 뒤 같은 버튼 다시 → 패널 열림 + 새 로딩')
        else:
            ok('A1: 닫은 뒤 같은 버튼 다시 → 패널 열림 (로딩 없음 — 이전 응답 재사용)')
    pg.wait_for_timeout(3500)
    # 패널을 닫은 뒤 다른 카드로 바꿔 묻기(실제 사용 흐름과 같게)
    pg.click('#hseAgentClose')
    pg.wait_for_timeout(250)
    asks.nth(1).click()
    pg.wait_for_timeout(800)
    s = pg.evaluate(STATE)
    if not s['open'] or not s['loading']:
        bad(f'A2: 다른 카드 묻기가 반영되지 않음 open={s["open"]} loading={s["loading"]} lastUser={s["lastUser"]}')
    else:
        ok(f'A2: 다른 카드 묻기 → 새 질문 표시 “{s["lastUser"][:24]}”')
    pg.wait_for_timeout(3500)
    s = pg.evaluate(STATE)
    print('  A2 응답:', s['lastAnswer'][:40].replace('\n', ' '))
    if s['loading']:
        bad('A3: 응답 후 로딩이 남음')
    else:
        ok('A3: 응답 도착 → 로딩 제거')

    # 3) FAB·↑ 숨김
    pg.click('#hseAgentClose')
    pg.wait_for_timeout(200)
    asks.nth(2).click()
    pg.wait_for_timeout(600)
    s = pg.evaluate(STATE)
    print('  패널 열림 FAB:', s['fabOpacity'], '↑:', s['topOpacity'])
    if not s['fabHidden']:
        bad(f'3: AI 패널이 열렸는데 HSE AI 버튼이 보임 opacity={s["fabOpacity"]}')
    else:
        ok('3: AI 패널 열림 → HSE AI 버튼 숨김')
    if s['topOpacity'] and float(s['topOpacity']) > 0.05:
        bad(f'3: AI 패널이 열렸는데 ↑ 버튼이 보임 opacity={s["topOpacity"]}')
    else:
        ok('3: AI 패널 열림 → ↑ 버튼 숨김')
    pg.click('#hseAgentClose')
    pg.wait_for_timeout(400)
    s = pg.evaluate(STATE)
    if s['fabHidden']:
        bad(f'3: 패널을 닫아도 HSE AI 버튼이 복원되지 않음 opacity={s["fabOpacity"]}')
    else:
        ok('3: 패널 닫힘 → HSE AI 버튼 복원')
    pg.close()

    print('\n== B. 요청 무한 대기 ==')
    DELAY['hang'] = True
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    load(pg)
    pg.locator('#feedContainer [data-ask]').nth(0).click()
    pg.wait_for_timeout(600)
    pg.click('#hseAgentClose')
    pg.wait_for_timeout(300)
    pg.locator('#feedContainer [data-ask]').nth(1).click()
    pg.wait_for_timeout(900)
    s = pg.evaluate(STATE)
    if not s['open']:
        bad(f'B: 서버가 응답하지 않으면 이후 모든 묻기 버튼이 영구 먹통 (thread {s["thread"]}, loading {s["loading"]})')
    else:
        ok('B: 무한 대기 중에도 새 묻기가 열림')
    DELAY['hang'] = False
    DELAY['v'] = 0
    pg.close()
    b.close()

print('\n=== 결과 ===')
if problems:
    print(f'문제 {len(problems)}건')
    for x in problems:
        print(' -', x)
    sys.exit(1)
print('문제 없음')
