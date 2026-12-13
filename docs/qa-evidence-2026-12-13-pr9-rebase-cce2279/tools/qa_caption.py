#!/usr/bin/env python3
"""PR #9 rebase QA — 자막(pCaption) 잘림 실측.

음성(EDU.toggleTts)을 켜면 #pCaption 이 보이고 자막이 문장 단위로 흐른다.
각 슬라이드의 모든 자막 위치(seekToChunk)에서 #pCapText 의 clientHeight/scrollHeight,
-webkit-line-clamp, 자막 상자 밖으로 나간 정도를 잰다. 잘림은 0 이어야 한다.
"""
import json, os, sys, threading, time
sys.path.insert(0, '/workspace/tmp/rev3-qa')
from server import serve
ROOT = '/workspace/tmp/hse-hub-onboarding-pilot'
OUT = os.path.join(ROOT, 'docs/qa-evidence-2026-12-13-pr9-rebase-cce2279/player')
PORT = 8879
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
os.environ['LD_LIBRARY_PATH'] = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
SEED = {"v": 2, "courses": {"hire8": {"modules": {str(i): {"done": True} for i in range(1, 9)}}},
        "certs": [], "migrated": False,
        "settings": {"mode": "preview", "dwell": 0, "gate": "voice", "voice": "hyunsu"}}
PROBE = r"""
() => {
  const t = document.getElementById('pCapText'), box = document.querySelector('#pCaption .p-cap-in');
  const cap = document.getElementById('pCaption');
  if (!t || !box) return null;
  const cs = getComputedStyle(t), r = t.getBoundingClientRect(), br = box.getBoundingClientRect();
  return {capVisible: !cap.classList.contains('hidden') && cap.getBoundingClientRect().height > 0,
          text: (t.textContent || '').slice(0, 36), len: (t.textContent || '').length,
          ch: t.clientHeight, sh: t.scrollHeight, cw: t.clientWidth, sw: t.scrollWidth,
          clamp: cs.webkitLineClamp || cs.lineClamp || 'none', overflow: cs.overflow,
          boxH: +br.height.toFixed(1), bottomInside: +(br.bottom - r.bottom).toFixed(1),
          clipped: (t.scrollHeight - t.clientHeight > 1) || (r.bottom > br.bottom + 0.5)};
}
"""
from playwright.sync_api import sync_playwright
threading.Thread(target=lambda: serve(PORT).serve_forever(), daemon=True).start(); time.sleep(0.4)
rows = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    for label, (w, h) in (('320x568', (320, 568)), ('390x844', (390, 844)), ('1440x900', (1440, 900))):
        pg = b.new_page(viewport={'width': w, 'height': h})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(f'http://127.0.0.1:{PORT}/edu.html#/learn/hire8/1')
        pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(SEED)); pg.reload(); pg.wait_for_timeout(1800)
        pg.evaluate("() => EDU.toggleTts()"); pg.wait_for_timeout(700)
        for s in (2, 3, 8, 11, 13):
            pg.evaluate("i => EDU.jumpSlide(i-1)", s); pg.wait_for_timeout(400)
            nch = pg.evaluate("() => (EDU._ttsTimeline ? 1 : 1)")
            got = []
            for k in range(0, 14):
                pg.evaluate("k => EDU.seekToChunk(k)", k); pg.wait_for_timeout(260)
                st = pg.evaluate(PROBE)
                if not st: break
                got.append({'chunk': k, **st})
            longest = max(got, key=lambda g: g['len']) if got else None
            pg.screenshot(path=os.path.join(OUT, f'caption_{label}_s{s:02d}_longest.png'))
            rows.append({'viewport': label, 'slide': s, 'samples': len(got), 'longest': longest,
                         'clipped': [g['chunk'] for g in got if g['clipped']],
                         'errors': errs})
            print(label, s, 'samples', len(got), 'longest', longest and (longest['len'], longest['ch'], longest['sh'], longest['clamp'], longest['boxH'], longest['bottomInside']), 'clipped', [g['chunk'] for g in got if g['clipped']])
        pg.close()
    b.close()
allc = [r for r in rows if r['clipped']]
json.dump({'checked_at': '2026-12-13', 'rows': rows,
           'total_samples': sum(r['samples'] for r in rows), 'clipped_slides': len(allc)},
          open(os.path.join(OUT, 'caption.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('TOTAL samples', sum(r['samples'] for r in rows), 'clipped slides', len(allc))
