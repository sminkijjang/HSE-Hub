#!/usr/bin/env python3
"""실사진 회귀 — 실제 현장 사진에서 「글자·번호판 자동 가림」이 설비를 과하게 덮지 않는지 본다.

  python3 tests/jsa_textmask_real_photo_check.py

저장소에 이미 있는 교육용 현장 사진(assets/edu/*.webp) 8장을 그대로 넣고, 자동 가림이
몇 곳을 잡는지/무엇을 남기는지 확인한다. 목적은 **오탐 0**(설비·표지를 잘못 덮지 않음)이다.

결과: deliverables/pr-jsa-privacy/real-photo-check.json
"""
import functools
import http.server
import json
import os
import sys
import threading

os.environ['LD_LIBRARY_PATH'] = ('/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:'
                                 '/workspace/work/libs/usr/lib/x86_64-linux-gnu:'
                                 + os.environ.get('LD_LIBRARY_PATH', ''))
from playwright.sync_api import sync_playwright  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(os.environ.get('JSA_PORT', '9101'))
OUT = os.path.join(ROOT, 'deliverables', 'pr-jsa-privacy', 'real-photo-check.json')
PHOTOS = [
    'assets/edu/hotwork.webp', 'assets/edu/forklift.webp', 'assets/edu/confined.webp',
    'assets/edu/gasmeter.webp', 'assets/edu/respirator.webp', 'assets/edu/formwork.webp',
    'assets/edu/onboarding/hire-08-1.webp', 'assets/edu/onboarding/hire-03-2.webp',
]
JS = """async (url) => {
  if (window.JSARedact && JSARedact.syncTextTerms) {
    JSARedact.syncTextTerms({site:'테스트화학 울산공장', dept:'생산2팀', owner:'홍길동'});
  }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise((r,j)=>{img.onload=r;img.onerror=j;img.src=url;});
  const sc = Math.min(1, 1280/Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth*sc); c.height = Math.round(img.naturalHeight*sc);
  c.getContext('2d').drawImage(img,0,0,c.width,c.height);
  const res = await window.JSAText.scan(c);
  return {w:c.width, h:c.height, candidates:res.candidates,
          blur:res.regions.map(r=>({kind:r.kind, text:r.text})),
          kept:res.kept.map(k=>k.text).filter(Boolean), ms:res.ms, error:res.error};
}"""


class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, *a):
        pass


def main():
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(H))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    rows, errors = [], []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell',
                              args=['--no-sandbox'])
        pg = b.new_page(viewport={'width': 1280, 'height': 900})
        pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        pg.route('**/api/**', lambda r: r.fulfill(status=200, content_type='application/json', body='{"ok":false}'))
        pg.goto('http://127.0.0.1:%d/jsa.html?test=1' % PORT, wait_until='domcontentloaded')
        pg.wait_for_timeout(1500)
        for name in PHOTOS:
            path = os.path.join(ROOT, name)
            if not os.path.exists(path):
                continue
            out = pg.evaluate(JS, 'http://127.0.0.1:%d/%s' % (PORT, name))
            out['file'] = name
            rows.append(out)
            print('%-40s blur=%d cand=%d ms=%d' % (name, len(out['blur']), out['candidates'], out['ms']))
        b.close()
    httpd.shutdown()
    total_blur = sum(len(r['blur']) for r in rows)
    bad = [r for r in rows if r['blur']]
    result = {
        'target': '실제 현장 사진(assets/edu/*.webp) 자동 글자 가림 — 오탐 확인',
        'photos': len(rows), 'total_blur_regions': total_blur,
        'photos_with_blur': [{'file': r['file'], 'blur': r['blur']} for r in bad],
        'rows': rows, 'console_errors': errors[:5],
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w') as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print('\n사진 %d장 · 가림 %d곳 · 콘솔 오류 %d건' % (len(rows), total_blur, len(errors)))
    print('결과:', OUT)
    return 0


if __name__ == '__main__':
    sys.exit(main())
