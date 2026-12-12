#!/usr/bin/env python3
"""rev.7.1 자막 바 실측 — 재생 중 하단 자막(#pCaption)이 뷰포트·본문을 밀어내거나 잘리는지 측정한다.

배경: rev.2에 만든 자막 측정(caption_measure.json, 120표본)은 그 뒤 슬라이드·문구가 여러 번 바뀌어
  현재 대본을 반영하지 않는다. rev.7.1은 제1교시 15장의 실제 나레이션 문장을 자막 바에 그대로 넣어
  1440×900·390×844·320×568 세 뷰포트에서 문장 단위로 다시 잰다. 320px은 실기기 폭이 아니라 에뮬레이션 폭이다.

측정 항목
  - capH: 자막 바(#pCaption) 전체 높이(px)
  - txtH: 자막 문장 영역(#pCapText) 높이, scrollH: 같은 요소의 내용 높이
  - clipped: scrollH - clientH > 1 (자막 문장이 잘림)
  - barBottom / viewportH: 자막 바 아래끝이 화면 안에 있는지
  - pushOut: 자막이 늘어나면서 슬라이드 본문(#pBody)이 0 이하로 줄거나 화면 아래로 밀린 정도
  - overlap: 자막 바와 재생 컨트롤(.p-bar) 사각형 교차 높이(px)

한계: 고정 대기·CSS 애니메이션 정지 상태의 정적 측정이다. 실제 음성 재생 중 문장 단위로
  자막이 바뀌는 동안의 흔들림, iOS Safari의 동적 뷰포트(주소창 접힘)는 재지 않는다.
"""
import json
import os
import re
import sys
import threading
import time

sys.path.insert(0, '/workspace/tmp/rev3-qa')
from server import serve  # noqa: E402

ROOT = '/workspace/tmp/hse-hub-onboarding-pilot'
EVID = os.path.join(ROOT, 'docs/qa-evidence-onboarding-2026-12-13')
PORT = 8859
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
os.environ['LD_LIBRARY_PATH'] = ('/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:'
                                 '/workspace/work/libs/usr/lib/x86_64-linux-gnu:' +
                                 os.environ.get('LD_LIBRARY_PATH', ''))

SEED = {"v": 2, "courses": {"hire8": {"modules": {str(i): {"done": True} for i in range(1, 9)}}},
        "certs": [], "migrated": False,
        "settings": {"mode": "preview", "dwell": 0, "gate": "voice", "voice": "hyunsu"}}

SHOW = r"""
(t) => {
  const bar = document.getElementById('pCaption');
  const txt = document.getElementById('pCapText');
  bar.classList.remove('hidden');
  document.getElementById('pCapWho').textContent = '강사 해설';
  document.getElementById('pCapCount').textContent = '';
  txt.textContent = t;
  return txt.textContent.length;
}
"""

MEASURE = r"""
() => {
  const bar = document.getElementById('pCaption');
  const txt = document.getElementById('pCapText');
  const body = document.getElementById('pBody');
  const ctrl = document.querySelector('.p-bar');
  const b = bar.getBoundingClientRect(), t = txt.getBoundingClientRect();
  const c = ctrl ? ctrl.getBoundingClientRect() : null;
  const bd = body ? body.getBoundingClientRect() : null;
  return {
    viewportH: innerHeight, viewportW: innerWidth,
    capH: +b.height.toFixed(1), txtH: +t.height.toFixed(1),
    txtScrollH: txt.scrollHeight, txtClientH: txt.clientHeight,
    clipped: (txt.scrollHeight - txt.clientHeight) > 1,
    barBottom: +b.bottom.toFixed(1), barTop: +b.top.toFixed(1),
    ctrlTop: c ? +c.top.toFixed(1) : null,
    bodyH: bd ? +bd.height.toFixed(1) : null,
    bodyBottom: bd ? +bd.bottom.toFixed(1) : null,
    overlapCtrlPx: (c && b.bottom > c.top) ? +(b.bottom - c.top).toFixed(1) : 0,
    clamp: getComputedStyle(txt).webkitLineClamp || 'none',
  };
}
"""


def sentences(text):
    """나레이션을 자막 표시 단위(문장)로 나눈다 — 플레이어도 한 문장씩 보여 준다."""
    t = ' '.join((text or '').split())
    parts = [x.strip() for x in re.split(r'(?<=[.!?])\s+|(?<=다\.)\s*', t) if x.strip()]
    return parts or ([t] if t else [])


def main():
    os.makedirs(os.path.join(EVID, 'caption'), exist_ok=True)
    threading.Thread(target=lambda: serve(PORT).serve_forever(), daemon=True).start()
    time.sleep(0.4)
    from playwright.sync_api import sync_playwright
    items, errors = [], []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        for label, vp in (('pc', {'width': 1440, 'height': 900}),
                          ('mobile', {'width': 390, 'height': 844}),
                          ('se320', {'width': 320, 'height': 568})):
            pg = b.new_page(viewport=vp, device_scale_factor=1)
            pg.on('pageerror', lambda e, L=label: errors.append(f'[{L}] {e}'))
            pg.goto(f'http://127.0.0.1:{PORT}/edu.html#/learn/hire8/1')
            pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(SEED))
            pg.reload()
            pg.wait_for_timeout(1600)
            n = pg.evaluate("() => EDU._module().slides.length")
            narr = pg.evaluate("() => EDU._module().slides.map(s => s.narration || '')")
            longest = (0, 0, '')
            for i in range(n):
                pg.evaluate("i => EDU.jumpSlide(i)", i)
                pg.wait_for_timeout(320)
                for sent in sentences(narr[i]):
                    chars = pg.evaluate(SHOW, sent)
                    pg.wait_for_timeout(90)
                    st = pg.evaluate(MEASURE)
                    items.append({'view': label, 'slide': i + 1, 'chars': chars, 'text': sent, **st})
                    if chars > longest[0]:
                        longest = (chars, i, sent)
            # 가장 긴 문장 캡처(자막 바 포함 화면)
            if longest[0]:
                pg.evaluate("i => EDU.jumpSlide(i)", longest[1])
                pg.wait_for_timeout(300)
                pg.evaluate(SHOW, longest[2])
                pg.wait_for_timeout(200)
                pg.screenshot(path=os.path.join(EVID, 'caption', f'{label}_longest_caption.png'))
            pg.close()
        b.close()

    clipped = [x for x in items if x['clipped'] or x['overlapCtrlPx'] > 0]
    out = {'measured_at': '2026-12-13', 'rev': 'rev.7.1',
           'method': 'Playwright Chromium 에뮬레이션, 제1교시 15장 실제 나레이션을 #pCapText에 넣고 정적 측정',
           'viewports': ['1440x900', '390x844', '320x568'], 'samples': len(items),
           'clipped_or_overlap': clipped, 'errors': errors, 'items': items}
    json.dump(out, open(os.path.join(EVID, 'caption/caption_measure_rev71.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, indent=1)
    by = {}
    for x in items:
        v = by.setdefault(x['view'], {'maxCapH': 0, 'maxTxtH': 0, 'clipped': 0, 'overlap': 0, 'minBodyH': None})
        v['maxCapH'] = max(v['maxCapH'], x['capH'])
        v['maxTxtH'] = max(v['maxTxtH'], x['txtH'])
        v['clipped'] += 1 if x['clipped'] else 0
        v['overlap'] += 1 if x['overlapCtrlPx'] > 0 else 0
        if x['bodyH'] is not None:
            v['minBodyH'] = x['bodyH'] if v['minBodyH'] is None else min(v['minBodyH'], x['bodyH'])
    print(json.dumps({'by_view': by, 'errors': errors, 'clipped_or_overlap': len(clipped)}, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
