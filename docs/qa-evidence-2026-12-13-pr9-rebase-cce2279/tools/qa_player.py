#!/usr/bin/env python3
"""PR #9 rebase(cce2279) QA 2/3 — 시범 교시(hire8 제1교시) 웹 실측.

뷰포트 320×568 · 390×844 · 1440×900 + CDN 전면 차단(allcdn) 390×844.
측정
  · 슬라이드 15장 · 문서/슬라이드 가로 넘침 0px · JS 오류 0
  · 자막(.p-cap-txt) 잘림 0 (scrollHeight-clientHeight ≤ 1 이고 이미지 상자 안)
  · 실사 3장(onb-briefing/onb-estop/onb-ppe)이 4·7·12장에 로드되고 object-fit:contain
  · 순차 등장(.rv / .rv.in): 등장 단위가 있고, 초반에는 전부 나오지 않으며, 시간이 지나면 늘어난다
  · 퀴즈 4문항 정답 → 3문항 이상 합격 화면
  · PPTX: EDU._pptB64('hire8',1) 로 실제 생성 → python-pptx 로 17장·말줄임표 0 검사 (allcdn 에서도)
결과: ../player/summary.json, ../player/*.png, ../pptx/hire8_1_*.pptx
"""
import base64, json, os, sys, threading, time

sys.path.insert(0, '/workspace/tmp/rev3-qa')
from server import serve  # noqa: E402

ROOT = '/workspace/tmp/hse-hub-onboarding-pilot'
EVID = os.path.join(ROOT, 'docs/qa-evidence-2026-12-13-pr9-rebase-cce2279')
OUT = os.path.join(EVID, 'player')
PPT = os.path.join(EVID, 'pptx')
PORT = 8874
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
  const caps = [...document.querySelectorAll('.p-cap-txt')].filter(c => c.offsetParent).map(c => {
    const w = c.closest('.p-cap') ? c.closest('.p-cap').getBoundingClientRect() : null;
    const r = c.getBoundingClientRect();
    return {text: (c.textContent || '').slice(0, 40), ch: c.clientHeight, sh: c.scrollHeight,
            clipped: (c.scrollHeight - c.clientHeight > 1),
            bottomInside: w ? +((w.bottom - r.bottom)).toFixed(1) : null};
  });
  const img = [...si.querySelectorAll('img')].filter(i => i.offsetParent).map(i => ({
    src: i.getAttribute('src'), fit: getComputedStyle(i).objectFit,
    natural: i.naturalWidth + 'x' + i.naturalHeight, complete: i.complete}));
  const rv = [...si.querySelectorAll('.rv')];
  return {
    docOverflow: d.scrollWidth - d.clientWidth,
    slideOverflow: Math.max(0, si.scrollWidth - si.clientWidth),
    slideVOverflow: Math.max(0, si.scrollHeight - si.clientHeight),
    caps, imgs: img,
    rvTotal: rv.length, rvIn: rv.filter(e => e.classList.contains('in')).length,
    metaBoxes: si.querySelectorAll('.meta-box').length,
    kind: (window.EDU && EDU._module()) ? EDU._module().slides[EDU.state.slide].kind : null,
  };
}
"""


def check_pptx(path):
    from pptx import Presentation
    prs = Presentation(path)
    texts = []
    for s in prs.slides:
        for sh in s.shapes:
            if sh.has_text_frame:
                texts += [p.text for p in sh.text_frame.paragraphs]
    ell = [t for t in texts if '…' in t or '...' in t]
    return {'slides': len(prs.slides), 'texts': len(texts), 'ellipsis': len(ell),
            'bytes': os.path.getsize(path)}


def main():
    os.makedirs(OUT, exist_ok=True); os.makedirs(PPT, exist_ok=True)
    threading.Thread(target=lambda: serve(PORT).serve_forever(), daemon=True).start()
    time.sleep(0.4)
    from playwright.sync_api import sync_playwright

    rows, errors = [], []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME,
                              args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
        for label, (w, h), mode in (('320x568', (320, 568), 'normal'), ('390x844', (390, 844), 'normal'),
                                    ('1440x900', (1440, 900), 'normal'), ('allcdn390', (390, 844), 'allcdn')):
            errs = []
            pg = b.new_page(viewport={'width': w, 'height': h}, device_scale_factor=1)
            pg.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
            pg.on('console', lambda m: errs.append(f'console.error: {m.text}')
                  if m.type == 'error' and 'Failed to load resource' not in m.text else None)
            if mode == 'allcdn':
                pg.route('**/*', lambda route: route.continue_()
                         if route.request.url.startswith('http://127.0.0.1') else route.abort())
            pg.goto(f'http://127.0.0.1:{PORT}/edu.html#/learn/hire8/1')
            pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(SEED))
            pg.reload()
            pg.wait_for_timeout(2200)
            n = pg.evaluate("() => EDU._module().slides.length")
            if n != 15:
                errors.append(f'[{label}] slide count {n}')
            for i in range(1, n + 1):
                pg.evaluate("i => EDU.jumpSlide(i - 1)", i)
                pg.wait_for_timeout(120)
                early = pg.evaluate(CHECK)
                pg.wait_for_timeout(1500)
                st = pg.evaluate(CHECK)
                shot = os.path.join(OUT, f'{label}_{i:02d}_{st["kind"]}.png')
                if i in (1, 4, 7, 12, 15) or label == 'allcdn390':
                    pg.screenshot(path=shot)
                rows.append({'viewport': label, 'slide': i, **{k: st[k] for k in
                             ('kind', 'docOverflow', 'slideOverflow', 'slideVOverflow', 'caps', 'imgs',
                              'rvTotal', 'rvIn', 'metaBoxes')},
                             'rv_in_early': early['rvIn']})
            # 퀴즈
            pg.evaluate("i => EDU.jumpSlide(i - 1)", n)
            pg.wait_for_timeout(600)
            qs = pg.evaluate("() => EDU._module().slides[EDU.state.slide].board.quiz")
            for qi, q in enumerate(qs):
                pg.evaluate(f"() => EDU.answer({qi}, {q['a']})")
                pg.wait_for_timeout(120)
            pg.evaluate("() => EDU.submitQuiz()")
            pg.wait_for_timeout(900)
            passed = pg.evaluate("() => /합격했습니다/.test(document.body.innerText)")
            pg.screenshot(path=os.path.join(OUT, f'{label}_quiz_result.png'))
            # PPTX
            res = pg.evaluate("() => EDU._pptB64('hire8', 1)")
            raw = base64.b64decode(res['base64'])
            ppath = os.path.join(PPT, f'hire8_1_{label}.pptx')
            open(ppath, 'wb').write(raw)
            pst = check_pptx(ppath)
            rows.append({'viewport': label, 'quiz': {'questions': len(qs),
                         'answer_key': [q['a'] for q in qs], 'passed': passed},
                         'pptx': pst, 'ppt_errors': res.get('errors', []) if isinstance(res, dict) else []})
            print(label, 'slides', n, 'quiz', passed, 'pptx', pst, 'errs', len(errs))
            errors += [f'[{label}] {e}' for e in errs]
            pg.close()
        b.close()

    bad_ovf = [r for r in rows if r.get('docOverflow', 0) > 1 or r.get('slideOverflow')]
    bad_cap = [r for r in rows if any(c['clipped'] or (c['bottomInside'] is not None and c['bottomInside'] < -0.5)
                                      for c in r.get('caps', []))]
    pics = {}
    for r in [x for x in rows if 'slide' in x]:
        for im in r['imgs']:
            if im['src'] and 'onboarding/onb-' in im['src']:
                pics.setdefault(r['viewport'], []).append({'slide': r['slide'], 'src': im['src'],
                                                           'fit': im['fit'], 'natural': im['natural'],
                                                           'complete': im['complete']})
    rv = [r for r in rows if 'rvTotal' in r and r['rvTotal'] > 0]
    rv_bad = [r for r in rv if r['rvIn'] == 0 or (r['rvTotal'] >= 4 and r['rv_in_early'] >= r['rvTotal'])]
    summary = {'checked_at': '2026-12-13', 'base_main': 'cce2279',
               'errors': errors, 'overflow_bad': bad_ovf, 'caption_bad': bad_cap,
               'reveal': {'slides_with_units': len(rv), 'bad': rv_bad},
               'pilot_photos': pics,
               'quiz_pptx': [r for r in rows if 'quiz' in r],
               'rows': rows}
    json.dump(summary, open(os.path.join(OUT, 'summary.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, indent=1)
    print('errors', len(errors), 'overflow_bad', len(bad_ovf), 'caption_bad', len(bad_cap),
          'reveal units slides', len(rv), 'reveal bad', len(rv_bad))
    for k, v in pics.items():
        print('photos', k, [(x['slide'], x['src'].split('/')[-1], x['fit'], x['natural'], x['complete']) for x in v])
    for e in errors[:8]:
        print(' -', e)


if __name__ == '__main__':
    main()
