#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""채용 시 교육 8교시 재작성 — 로컬 실측(데스크톱 1920×945 / 모바일 390×844).

- 교시별 슬라이드 수 17, 첫 장 학습목표, 2번째 장 법정 체크, 마지막-1 핵심정리, 마지막 퀴즈
- 가로 넘침(스크롤 폭 > 뷰포트) 0 확인
- 콘솔 오류 수집
"""
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

from playwright.sync_api import sync_playwright  # noqa: E402

PORT = 8799
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'deliverables', 'edu-hire8-rewrite')
os.makedirs(OUT, exist_ok=True)

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.6)

problems = []
results = []

with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    for label, vw, vh in [('pc', 1920, 945), ('mobile', 390, 844)]:
        pg = b.new_page(viewport={'width': vw, 'height': vh})
        errors = []
        pg.on('pageerror', lambda e: errors.append('pageerror:' + str(e)))
        pg.on('console', lambda m: errors.append('console:' + m.text) if m.type == 'error' else None)
        pg.goto('http://127.0.0.1:%d/edu.html' % PORT)
        pg.evaluate("""() => {
          const ms={}; for (let i=1;i<=8;i++) ms[i]={done:true,score:4};
          localStorage.setItem('hsehub.edu.v2', JSON.stringify({v:2,courses:{hire8:{modules:ms}},certs:[],migrated:false,settings:{mode:'preview',dwell:0,gate:'voice',voice:'hyunsu'}}));
        }""")
        pg.reload()
        pg.wait_for_timeout(1200)
        pg.evaluate("() => EDU.openCourse('hire8')")
        pg.wait_for_timeout(300)

        for seq in range(1, 9):
            pg.evaluate("s => EDU.openSeq(s)", seq)
            pg.wait_for_timeout(500)
            n = pg.evaluate("() => document.querySelectorAll('#pDots .p-seg').length")
            if pg.evaluate("() => !!document.querySelector('#btnTts.on')"):
                pg.click('#btnTts')
                pg.wait_for_timeout(200)
            titles = []
            for i in range(n):
                pg.evaluate("i => EDU.goSlide(i)", i)
                pg.wait_for_timeout(120)
                titles.append(pg.evaluate("() => (document.querySelector('.slide-title')||{}).textContent || ''"))
            overflow = pg.evaluate("() => { const d=document.documentElement; return Math.max(0, d.scrollWidth - d.clientWidth); }")
            keyq = pg.evaluate("() => (document.querySelector('.lecture-quote p')||{}).textContent || ''")
            results.append({'viewport': label, 'lesson': seq, 'slides': n, 'overflow': overflow,
                            'first': titles[0] if titles else '', 'second': titles[1] if len(titles) > 1 else '',
                            'summary': titles[-2] if len(titles) > 1 else '', 'last': titles[-1] if titles else ''})
            if n != 17:
                problems.append('%s L%d slides=%d' % (label, seq, n))
            if overflow > 0:
                problems.append('%s L%d horizontal overflow %dpx' % (label, seq, overflow))
            if not keyq:
                problems.append('%s L%d no key quote' % (label, seq))
            if seq in (1, 5, 8) and label == 'pc':
                pg.evaluate("() => EDU.goSlide(1)")
                pg.wait_for_timeout(250)
                pg.screenshot(path=os.path.join(OUT, 'pc-L%d-s2.png' % seq), full_page=False)
            if seq in (1, 5, 8) and label == 'mobile':
                pg.evaluate("() => EDU.goSlide(1)")
                pg.wait_for_timeout(250)
                pg.screenshot(path=os.path.join(OUT, 'mobile-L%d-s2.png' % seq), full_page=False)
        if errors:
            problems.append('%s console errors: %s' % (label, errors[:4]))
        pg.close()
    b.close()

for r in results:
    print('%(viewport)s L%(lesson)d slides=%(slides)d overflow=%(overflow)d | %(first)s / %(second)s / %(summary)s / %(last)s' % r)
print('problems:', problems if problems else 'none')
open(os.path.join(OUT, 'check-result.txt'), 'w', encoding='utf-8').write(
    '\n'.join('%(viewport)s L%(lesson)d slides=%(slides)d overflow=%(overflow)d' % r for r in results)
    + '\nproblems: ' + (str(problems) if problems else 'none'))
sys.exit(1 if problems else 0)
