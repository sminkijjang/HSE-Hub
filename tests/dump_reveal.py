#!/usr/bin/env python3
"""한 슬라이드의 순차 등장 계획 상세 덤프.
사용: python3 tests/dump_reveal.py cert-law1 2 7
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402
import audit_reveal as A  # noqa: E402

PORT = 8791
os.environ['LD_LIBRARY_PATH'] = A.LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')

course = sys.argv[1] if len(sys.argv) > 1 else 'cert-law1'
seq = int(sys.argv[2]) if len(sys.argv) > 2 else 1
slide = int(sys.argv[3]) if len(sys.argv) > 3 else 1

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.6)

from playwright.sync_api import sync_playwright  # noqa: E402

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=A.CHROME, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1280, 'height': 900})
    pg.goto('http://127.0.0.1:%d/edu.html' % PORT)
    seed = {"v": 2, "courses": {course: {"modules": {str(i): {"done": True} for i in range(12)}}},
            "certs": [], "migrated": False,
            "settings": {"mode": "preview", "dwell": 0, "gate": "voice", "voice": "hyunsu"}}
    pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(seed))
    pg.reload(); pg.wait_for_timeout(1200)
    pg.evaluate("id => EDU.openCourse(id)", course); pg.wait_for_timeout(300)
    pg.evaluate("s => EDU.openSeq(s)", seq); pg.wait_for_timeout(2500)
    pg.evaluate("i => EDU.goSlide(i)", slide - 1); pg.wait_for_timeout(500)
    pg.evaluate(A.HELPERS)
    r = pg.evaluate(A.PLAN)
    if r.get('skip'):
        print('skip', r); raise SystemExit
    print('%s %s/%s | units=%d sents=%d narrLen=%d chunks=%d' % (course, seq, slide, r['units'], r['sents'], r['narrLen'], r['chunkCount']))
    sents = pg.evaluate("() => { const n=(document.getElementById('narrText')||{}).textContent||''; return window.EDU_REVEAL.sentences(n).map(s=>[s.off,s.text]); }")
    for i, (o, t) in enumerate(sents):
        print('  S%02d @%4d %s' % (i, o, t))
    print('')
    for k in range(r['units']):
        print('  #%d si=%-2s off=%-4s how=%-5s %s' % (k + 1, r['si'][k], r['off'][k], r['how'][k], r['labels'][k]))
    print('  focus', r['focus'])
    ch = pg.evaluate("() => Array.from(document.querySelectorAll('.narr-chunk')).map(x=>x.textContent)")
    pos = 0
    for i, c in enumerate(ch):
        print('  CHUNK %d @%d len=%d %s' % (i + 1, pos, len(c), c[:46]))
        pos += len(c) + 1
    b.close()
