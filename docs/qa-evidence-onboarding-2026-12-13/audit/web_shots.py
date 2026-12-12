#!/usr/bin/env python3
"""rev.7.1 웹 검증 — 15장 전 슬라이드 렌더·캡션·메타 + 4·7·12장 사진 캡션 증거.

- 로컬 정적 서버(무음 TTS 스텁)에서 edu.html을 연다.
- 1440x900(pc) / 390x844(mobile) 두 뷰포트(Playwright Chromium 에뮬레이션, 실기기 아님)로 15장을 모두 캡처한다 (web/).
- 슬라이드별 JS 오류·가로 넘침·캡션 잘림·메타 박스 노출을 web/summary.json에 남긴다.
- 4·7·12장은 이미지 영역만 잘라 caption/diagram_label_{pc|mobile}_sNN.png로 저장하고,
  낙인 캡션 문구·높이·잘림 여부를 caption/diagram_caption_measure.json에 남긴다.
"""
import json
import os
import sys
import threading
import time

sys.path.insert(0, '/workspace/tmp/rev3-qa')
from server import serve  # noqa: E402

ROOT = '/workspace/tmp/hse-hub-onboarding-pilot'
EVID = os.path.join(ROOT, 'docs/qa-evidence-onboarding-2026-12-13')
PORT = 8851
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
os.environ['LD_LIBRARY_PATH'] = ('/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:'
                                 '/workspace/work/libs/usr/lib/x86_64-linux-gnu:' +
                                 os.environ.get('LD_LIBRARY_PATH', ''))

SEED = {"v": 2, "courses": {"hire8": {"modules": {str(i): {"done": True} for i in range(1, 9)}}},
        "certs": [], "migrated": False,
        "settings": {"mode": "preview", "dwell": 0, "gate": "voice", "voice": "hyunsu"}}

CHECK = r"""
() => {
  const d = document.documentElement;
  const si = document.getElementById('slideInner');
  const caps = [...document.querySelectorAll('.img-cap')].filter(c => c.offsetParent).map(c => {
    const w = c.parentElement.getBoundingClientRect(), r = c.getBoundingClientRect();
    return {text: c.textContent, ch: c.clientHeight, sh: c.scrollHeight,
            bottomInside: +(w.bottom - r.bottom).toFixed(1),
            clipped: (c.scrollHeight - c.clientHeight > 1) || (r.bottom > w.bottom + 0.5)};
  });
  return {docOverflow: d.scrollWidth - d.clientWidth,
          slideOverflow: Math.max(0, si.scrollWidth - si.clientWidth),
          slideVerticalOverflow: Math.max(0, si.scrollHeight - si.clientHeight),
          caps, metaBoxes: si.querySelectorAll('.meta-box').length};
}
"""


def main():
    os.makedirs(os.path.join(EVID, 'web'), exist_ok=True)
    os.makedirs(os.path.join(EVID, 'meta'), exist_ok=True)
    os.makedirs(os.path.join(EVID, 'caption'), exist_ok=True)
    threading.Thread(target=lambda: serve(PORT).serve_forever(), daemon=True).start()
    time.sleep(0.4)
    from playwright.sync_api import sync_playwright
    errors, rows, capmeas, meta_clip = [], [], [], []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME,
                              args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
        for label, vp in (('pc', {'width': 1440, 'height': 900}), ('mobile', {'width': 390, 'height': 844})):
            pg = b.new_page(viewport=vp, device_scale_factor=1)
            pg.on('pageerror', lambda e, L=label: errors.append(f'[{L}] pageerror: {e}'))
            pg.on('console', lambda m, L=label: errors.append(f'[{L}] console.{m.type}: {m.text}')
                  if m.type == 'error' else None)
            pg.goto(f'http://127.0.0.1:{PORT}/edu.html#/learn/hire8/1')
            pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(SEED))
            pg.reload()
            pg.wait_for_timeout(2000)
            n = pg.evaluate("() => EDU._module().slides.length")
            if n != 15:
                errors.append(f'[{label}] slide count {n}')
            for i in range(1, n + 1):
                pg.evaluate("i => EDU.jumpSlide(i - 1)", i)
                pg.wait_for_timeout(950)
                kind = pg.evaluate("() => EDU._module().slides[EDU.state.slide].kind")
                st = pg.evaluate(CHECK)
                pg.screenshot(path=os.path.join(EVID, 'web', f'{label}_{i:02d}_{kind}.png'))
                rows.append({'viewport': label, 'slide': i, 'kind': kind, **st})
                if i in (4, 7, 12):
                    rect = pg.evaluate("""() => {
                      const w = [...document.querySelectorAll('.img-wrap')].find(e => e.offsetParent);
                      if (!w) return null; const r = w.getBoundingClientRect();
                      return {x: r.x, y: r.y, width: r.width, height: r.height};
                    }""")
                    if rect:
                        pg.screenshot(path=os.path.join(EVID, 'caption', f'diagram_label_{label}_s{i:02d}.png'), clip=rect)
                    capmeas.append({'viewport': label, 'slide': i, 'kind': kind,
                                    'image_clip': rect, 'caps': st['caps']})
            # 퀴즈 정답 처리 → 합격 화면
            pg.evaluate("i => EDU.jumpSlide(i - 1)", n)
            pg.wait_for_timeout(600)
            qs = pg.evaluate("() => EDU._module().slides[EDU.state.slide].board.quiz")
            for qi, q in enumerate(qs):
                pg.evaluate(f"() => EDU.answer({qi}, {q['a']})")
                pg.wait_for_timeout(150)
            pg.evaluate("() => EDU.submitQuiz()")
            pg.wait_for_timeout(900)
            pg.screenshot(path=os.path.join(EVID, 'web', f'{label}_15_quiz_passed.png'))
            passed = pg.evaluate("() => !!document.body.innerText.match(/합격했습니다/)")
            rows.append({'viewport': label, 'quiz_passed': passed})
            if not passed:
                errors.append(f'[{label}] quiz did not pass')
            # 메타 박스 전용 캡처(1장·15장) — 박스를 화면 안으로 스크롤한 뒤 요소 영역만 자른다
            for s in (1, 15):
                pg.evaluate("i => EDU.jumpSlide(i - 1)", s)
                pg.wait_for_timeout(700)
                box = pg.evaluate("""() => {
                  const m = [...document.querySelectorAll('.meta-box')].find(e => e.offsetParent);
                  if (!m) return null;
                  m.scrollIntoView({block: 'center'});
                  const r = m.getBoundingClientRect();
                  return {x: Math.max(0, r.x - 6), y: Math.max(0, r.y - 6), width: r.width + 12, height: r.height + 12,
                          sh: m.scrollHeight, ch: m.clientHeight, sw: m.scrollWidth, cw: m.clientWidth};
                }""")
                pg.wait_for_timeout(250)
                pg.screenshot(path=os.path.join(EVID, 'meta', f'{label}_{s:02d}_meta.png'), clip=box)
                meta_clip.append({'viewport': label, 'slide': s, **box})
            pg.close()
        b.close()

    clipped = [r for r in rows if any(c.get('clipped') for c in r.get('caps', []))]
    over = [r for r in rows if r.get('docOverflow', 0) > 1 or r.get('slideOverflow') or r.get('slideVerticalOverflow')]
    meta_missing = [r for r in rows if r.get('slide') in (1, 15) and r.get('metaBoxes', 0) == 0]
    summary = {'errors': errors, 'caption_clipped': clipped, 'overflow': over,
               'meta_missing': meta_missing, 'meta_clip': meta_clip, 'rows': rows}
    json.dump(summary, open(os.path.join(EVID, 'web/summary.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, indent=1)
    json.dump({'measured_at': '2026-12-13', 'rev': 'rev.7.1', 'items': capmeas},
              open(os.path.join(EVID, 'caption/diagram_caption_measure.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, indent=1)
    print('errors', len(errors))
    print('caption clipped', len(clipped))
    print('overflow', len(over))
    print('meta missing', len(meta_missing))
    for m in meta_clip:
        print('meta', m['viewport'], m['slide'], 'clip', round(m['width']), 'x', round(m['height']),
              'scroll', m['sw'], m['sh'], 'client', m['cw'], m['ch'])
    for e in errors[:10]:
        print(' -', e)
    for c in capmeas:
        print(c['viewport'], c['slide'], [(x['text'][:18], x['ch'], x['sh'], x['bottomInside']) for x in c['caps']])


if __name__ == '__main__':
    main()
