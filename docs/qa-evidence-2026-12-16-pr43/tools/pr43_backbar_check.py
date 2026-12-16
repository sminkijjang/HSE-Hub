#!/usr/bin/env python3
"""PR #43 — 모바일 AI 패널 하단 '← 뒤로' 알약 겹침 실측 (390×844 · 1440×900)

  python3 tests/pr43_backbar_check.py before --tree <root> --out <dir>   # 수정 전 트리(origin/main)
  python3 tests/pr43_backbar_check.py after  --tree <root> --out <dir>   # 이번 브랜치

무엇을 재나
  · AI 패널(#hseAgentPanel)을 열고, 실제 답변처럼 긴 내용을 대화창에 넣어 패널을 최대 높이까지 키운 뒤
    좌측 하단 '← 뒤로' 알약(#hbBackBar)이 ① 패널 하단 안내 문구(.hb-ai-note) ② 헤더 를 가리는지 잰다.
  · 겹침은 두 사각형의 교집합 넓이(px²)로 계산한다. 앱이 버튼을 숨기면(hidden) 겹침 0 이다.
  · 안내 문구 위에 다른 요소가 덮여 있는지는 elementFromPoint 로도 확인한다.

정적 서버(python3 -m http.server)로 띄운 트리를 재고, /api/hse-agent 는 부르지 않는다
(답변 HTML 은 화면 배치를 보기 위해 같은 클래스로 직접 넣는다 — 로그인·AI 호출 없음).
"""
import argparse, json, os, socket, subprocess, sys, time
from playwright.sync_api import sync_playwright

LONG_ANSWER = """
<div class="bg-white border border-slate-200 rounded-2xl rounded-tl-sm p-3 shadow-sm">
  <p class="text-[12.5px] text-slate-700 leading-relaxed font-bold">결론</p>
  <p class="text-[12.5px] text-slate-700 leading-relaxed">아세톤은 대기환경보전법 시행규칙 별표 1·별표 2에 포함되지 않아 대기오염물질 목록에는 없다.
  「도료 함유 VOC 면제물질 지정에 관한 규정」(국립환경과학원예규 제891호) 별표 1에 면제물질로 지정되어 있어
  도료 중 VOC 함유량 산정에서는 제외된다. 다만 자동차 보수용 도료 중 상도-basecoat용 도료는 예외다.</p>
  <p class="text-[12.5px] text-slate-700 leading-relaxed font-bold mt-2">1. 적용 기준</p>
  <p class="text-[12.5px] text-slate-700 leading-relaxed">대기오염물질(별표 1): 시행규칙 제2조 별표 1(64항목) — 아세톤 없음.<br>
  특정대기유해물질(별표 2): 시행규칙 제4조 별표 2(35항목) — 아세톤 없음.<br>
  VOC: 휘발성유기화합물 지정 고시(제2015-181호) 가목 37종 — 없음. 나목(1기압 250℃ 이하 비등점 유기화합물) — 해당(비등점 약 56℃), 다만 면제물질.</p>
  <p class="text-[12.5px] text-slate-700 leading-relaxed font-bold mt-2">2. 예외·감면</p>
  <p class="text-[12.5px] text-slate-700 leading-relaxed">자동차 보수용 도료 중 상도-basecoat용 도료의 VOC 함유량을 산정할 때에는 면제물질을 적용하지 않는다(고시 제2026-30호 별표 주 4).
  배출시설 설치·배출허용기준·자가측정 조문은 배출시설 운영 사업장에 대한 일반 규정이며, 어떤 물질이 대기오염물질로 지정되었는지의 근거가 아니다.
  노출기준 TWA 500 ppm · STEL 750 ppm, 화관법 인체등유해성물질 비대상, 위험물 제4류 제1석유류(지정수량 200 L)로 확인된다.</p>
  <p class="text-[12.5px] text-slate-700 leading-relaxed font-bold mt-2">3. 현장 주의사항</p>
  <p class="text-[12.5px] text-slate-700 leading-relaxed">도장 공정에서 아세톤을 희석제로 쓰는 경우 배출시설 유형과 측정항목(THC 등) 기준으로 별도 확인이 필요하다.
  작업환경측정은 6개월에 1회, 특수건강진단은 12개월에 1회다. 환기·국소배기장치 성능을 먼저 확인하고, 화기 작업 전 가스농도를 측정한다.</p>
  <div class="mt-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
    <p class="text-[11.5px] font-bold text-navy-900">⚖️ 근거 법령 (의무) · 2건</p>
    <p class="text-[11.5px] text-slate-600">산업안전보건법 제110조(MSDS) · 위험물안전관리법 제5조(저장·취급 기준)</p>
  </div>
  <div class="mt-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
    <p class="text-[11.5px] font-bold text-navy-900">📖 참고 법령 (일반·정의 조항) · 2건</p>
    <p class="text-[11.5px] text-slate-600">대기환경보전법 시행규칙 제2조(별표 1) · 제4조(별표 2)</p>
  </div>
</div>
"""

MEASURE_JS = r"""
() => {
  const q = (s) => document.querySelector(s);
  const panel = q('#hseAgentPanel');
  const bar = q('#hbBackBar');
  const note = panel ? panel.querySelector('.hb-ai-note') : null;
  const header = q('[data-hb-header]') || q('header');
  const input = q('#hseAgentInput');
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
             top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) };
  };
  const shown = (el) => {
    if (!el) return false;
    if (el.hidden) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const overlap = (a, b) => {
    if (!a || !b) return 0;
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return (w > 0 && h > 0) ? Math.round(w * h) : 0;
  };
  const barRect = shown(bar) ? rect(bar) : null;
  /* 안내 문구 위에 실제로 무엇이 그려지는지 — 문구 오른쪽 끝(뒤로 버튼 자리)에서 확인 */
  let hitAtNoteLeft = null, hitAtNoteRight = null;
  if (note) {
    const n = note.getBoundingClientRect();
    const pick = (x, y) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return null;
      return (el.closest('#hbBackBar') ? 'hbBackBar' : (el.closest('.hb-ai-note') ? 'note' : (el.closest('#hseAgentPanel') ? 'panel' : el.tagName.toLowerCase())));
    };
    hitAtNoteLeft = pick(Math.max(2, n.left + 6), n.top + n.height / 2);
    hitAtNoteRight = pick(Math.max(2, n.right - 6), n.top + n.height / 2);
  }
  return {
    viewport: { w: innerWidth, h: innerHeight },
    panelOpen: !!panel && !panel.classList.contains('hidden'),
    panel: rect(panel), note: rect(note), header: rect(header),
    bar: barRect, barHidden: !shown(bar),
    barCssBottom: bar ? bar.style.bottom : '',
    barCssHiddenAttr: bar ? !!bar.hidden : null,
    overlapNote: overlap(barRect, rect(note)),
    overlapHeader: overlap(barRect, rect(header)),
    overlapInput: overlap(barRect, rect(input)),
    hitAtNoteLeft, hitAtNoteRight
  };
}
"""


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('phase', choices=['before', 'after'])
    ap.add_argument('--tree', required=True)
    ap.add_argument('--out', required=True)
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    port = free_port()
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'],
                           cwd=args.tree, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = 'http://127.0.0.1:%d' % port
    result = {'phase': args.phase, 'tree': args.tree, 'base': base, 'cases': []}
    try:
        time.sleep(1.2)
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for label, vw, vh, dsr in [('390x844', 390, 844, 2), ('1440x900', 1440, 900, 1)]:
                ctx = browser.new_context(viewport={'width': vw, 'height': vh}, device_scale_factor=dsr,
                                          is_mobile=vw < 768, has_touch=vw < 768)
                page = ctx.new_page()
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.goto(base + '/index.html', wait_until='load')
                page.wait_for_selector('#hseAgentFab', timeout=15000)
                page.click('#hseAgentFab')
                page.wait_for_selector('#hseAgentPanel:not(.hidden)', timeout=8000)
                # 실제 답변처럼 긴 내용을 넣어 패널을 최대 높이까지 키운다
                page.evaluate("""(html) => {
                  const t = document.querySelector('#hseAgentThread');
                  if (!t) return;
                  const row = document.createElement('div');
                  row.className = 'flex justify-start';
                  row.innerHTML = '<div class="max-w-[94%] w-full">' + html + '</div>';
                  t.appendChild(row);
                  t.scrollTop = t.scrollHeight;
                  if (window.HBShell && HBShell.floatBack) HBShell.floatBack.sync();
                }""", LONG_ANSWER)
                page.wait_for_timeout(500)
                data = page.evaluate(MEASURE_JS)
                data['label'] = label
                data['errors'] = errors
                result['cases'].append(data)
                shot = os.path.join(args.out, '%s-%s.png' % (args.phase, label))
                page.screenshot(path=shot)
                data['screenshot'] = shot
                ctx.close()

            # 하위 페이지(edu) 390x844 — 패널을 닫으면 '뒤로' 가 원래대로 돌아오는지
            ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                                      is_mobile=True, has_touch=True)
            page = ctx.new_page()
            errs2 = []
            page.on('pageerror', lambda e: errs2.append(str(e)))
            page.goto(base + '/edu.html', wait_until='load')
            page.wait_for_selector('#hseAgentFab', timeout=20000)
            # 하위 페이지는 히어로(맨 위 160px)에서 '뒤로'를 띄우지 않는다 — 스크롤해 내려 띄운다
            page.evaluate("() => { if (window.HBShell && HBShell.floatBack) HBShell.floatBack.setShown(true); window.scrollTo(0, 600); }")
            page.wait_for_timeout(500)
            closed1 = page.evaluate(MEASURE_JS)
            page.click('#hseAgentFab')
            page.wait_for_selector('#hseAgentPanel:not(.hidden)', timeout=8000)
            page.evaluate("""(html) => {
              const t = document.querySelector('#hseAgentThread');
              if (!t) return;
              const row = document.createElement('div');
              row.className = 'flex justify-start';
              row.innerHTML = '<div class="max-w-[94%] w-full">' + html + '</div>';
              t.appendChild(row);
              t.scrollTop = t.scrollHeight;
              if (window.HBShell && HBShell.floatBack) HBShell.floatBack.sync();
            }""", LONG_ANSWER)
            page.wait_for_timeout(500)
            opened = page.evaluate(MEASURE_JS)
            shot_open = os.path.join(args.out, '%s-edu-390x844-panel.png' % args.phase)
            page.screenshot(path=shot_open)
            page.click('#hseAgentClose')
            page.wait_for_timeout(500)
            closed2 = page.evaluate(MEASURE_JS)
            shot_closed = os.path.join(args.out, '%s-edu-390x844-closed.png' % args.phase)
            page.screenshot(path=shot_closed)
            result['edu'] = {'closedBefore': closed1, 'opened': opened, 'closedAfter': closed2,
                             'errors': errs2, 'screenshots': [shot_open, shot_closed]}
            ctx.close()

            # 대화 맥락 — 화면에서 두 번 물었을 때 두 번째 요청에 history 가 실리는지(요청 본문을 가로채 확인)
            ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                                      is_mobile=True, has_touch=True)
            page = ctx.new_page()
            bodies = []

            def on_route(route):
                try:
                    bodies.append(json.loads(route.request.post_data or '{}'))
                except Exception:
                    bodies.append({})
                route.fulfill(status=200, content_type='application/json', body=json.dumps({
                    'ok': True,
                    'question': 'stub',
                    'intent': ['law', 'chem'],
                    'answer': {'headline': '아세톤(67-64-1)은 별표 1 대기오염물질 목록에 없다.',
                               'bullets': ['VOC: 가목 37종 — 없음 · 면제물질(예규 제891호 별표 1)'],
                               'markdown': '아세톤은 대기오염물질 목록에 없고, 도료 중 VOC 함유량 산정에서 제외되는 면제물질이다.',
                               'disclaimer': ''},
                    'legal': [], 'kosha': [], 'chem': [], 'accidents': [], 'lessons': [], 'briefings': [],
                    'links': [], 'tabs': [], 'engine': 'builtin', 'notes': [], 'followUp': False
                }, ensure_ascii=False))

            page.route('**/api/hse-agent**', on_route)
            page.goto(base + '/index.html', wait_until='load')
            page.wait_for_selector('#hseAgentFab', timeout=15000)
            page.evaluate("async () => { HAI.open(); await HAI.ask('아세톤 대기오염물질이야?'); }")
            page.wait_for_timeout(300)
            page.evaluate("async () => { await HAI.ask('그건 VOC 대상이야?'); }")
            page.wait_for_timeout(300)
            shot_chat = os.path.join(args.out, '%s-chat-390x844.png' % args.phase)
            page.screenshot(path=shot_chat)
            h0 = (bodies[0].get('history') if len(bodies) > 0 else None)
            h1 = (bodies[1].get('history') if len(bodies) > 1 else None)
            result['chat'] = {
                'requests': len(bodies),
                'firstHistory': h0,
                'secondHistory': h1,
                'screenshot': shot_chat,
                'verdict': {
                    'twoRequests': len(bodies) >= 2,
                    'firstHasNoHistory': h0 == [],
                    'secondCarriesPreviousTurn': bool(h1) and any('아세톤' in str(x.get('text', '')) for x in h1)
                        and any(x.get('role') == 'assistant' for x in h1),
                },
            }
            result['chat']['verdict']['pass'] = bool(result['chat']['verdict']['twoRequests']
                                                     and result['chat']['verdict']['firstHasNoHistory']
                                                     and result['chat']['verdict']['secondCarriesPreviousTurn'])
            ctx.close()
            browser.close()
    finally:
        srv.terminate()
        try:
            srv.wait(timeout=5)
        except Exception:
            srv.kill()

    # 판정
    ok = True
    for c in result['cases']:
        blocking = (not c['barHidden']) and (c['overlapNote'] > 0 or c['overlapHeader'] > 0)
        note_hidden_by_bar = c['hitAtNoteLeft'] == 'hbBackBar'
        c['verdict'] = {
            'barOverlapsNote': c['overlapNote'],
            'barOverlapsHeader': c['overlapHeader'],
            'barCoversNoteText': note_hidden_by_bar,
            'pass': not blocking and not note_hidden_by_bar and c['panelOpen'] and not c['errors'],
        }
        if not c['verdict']['pass']:
            ok = False
    edu = result.get('edu')
    if edu:
        c1, op, c2 = edu['closedBefore'], edu['opened'], edu['closedAfter']
        edu['verdict'] = {
            'barShownWhenClosed': (not c1['barHidden']) and (not c2['barHidden']),
            'barNotOverNoteWhenOpen': op['barHidden'] or (op['overlapNote'] == 0 and op['hitAtNoteLeft'] != 'hbBackBar'),
            'errors': edu['errors'],
        }
        edu['verdict']['pass'] = bool(edu['verdict']['barShownWhenClosed']
                                      and edu['verdict']['barNotOverNoteWhenOpen']
                                      and not edu['errors'])
        if not edu['verdict']['pass']:
            ok = False
    chat = result.get('chat')
    if chat and not chat['verdict']['pass']:
        ok = False
    result['pass'] = ok
    out_json = os.path.join(args.out, '%s.json' % args.phase)
    with open(out_json, 'w', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    print('\n%s 저장: %s' % (args.phase, out_json))
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
