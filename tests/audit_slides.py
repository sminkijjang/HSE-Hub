#!/usr/bin/env python3
"""교시 전체 슬라이드를 돌며 실제 DOM 기준 순차 등장 계획을 점검한다.
   사용: python3 tests/audit_slides.py cert-law1 1 [lesson_seq]"""
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = 8774
course = sys.argv[1] if len(sys.argv) > 1 else 'cert-law1'
seq = int(sys.argv[2]) if len(sys.argv) > 2 else 1

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.6)

from playwright.sync_api import sync_playwright  # noqa: E402

PLAN = r"""
() => {
  const root = document.getElementById('slideInner');
  const SEL = '.goal,.card,.pt,.law-box,.case-box,.em-box,.img-wrap,.svg-wrap,.check-table tbody tr,.p-inner li,.opt,[data-reveal]';
  const BLOCK = {td:1,th:1,tr:1,p:1,div:1,li:1,h1:1,h2:1,h3:1,h4:1,dd:1,dt:1,span:1,b:1,br:1};
  const unitText = el => { let t=''; const walk=(n,top)=>{ if(n.nodeType===3){t+=n.nodeValue;return;} if(n.nodeType!==1)return; const tag=(n.tagName||'').toLowerCase(), bl=!!BLOCK[tag]; if(bl&&!top)t+=' '; for(let c=n.firstChild;c;c=c.nextSibling)walk(c,false); if(bl&&!top)t+=' '; }; walk(el,true); return t.replace(/\s+/g,' ').trim(); };
  let all = [...root.querySelectorAll(SEL)], out = [];
  all.forEach(el => {
    if (el.closest('.narr')) return;
    if (el.classList.contains('lecture-quote')) return;
    if (el.matches('.card') && el.querySelector('.check-table tbody tr')) return;
    out.push(el);
  });
  out = out.filter(el => !out.some(o => o !== el && el.contains(o)));
  const narr = (document.getElementById('narrText') || {}).textContent || '';
  if (!window.EDU_REVEAL || out.length < 2) return {skip: true, units: out.length, narr: narr.length};
  const p = EDU_REVEAL.plan(out.map(unitText), narr);
  return {
    units: out.length, sents: p.sents.length,
    si: p.si, off: p.off, how: p.how,
    labels: out.map(el => unitText(el).slice(0, 22)),
    narrLen: narr.replace(/\s+/g,' ').trim().length
  };
}
"""

errors = []
with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1280, 'height': 900})
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: errors.append('console:' + m.text) if m.type == 'error' else None)
    pg.goto('http://127.0.0.1:%d/edu.html' % PORT)
    pg.evaluate("() => localStorage.setItem('hsehub.edu.v2', JSON.stringify({v:2,courses:{},certs:[],migrated:false,settings:{mode:'preview',dwell:0,gate:'voice',voice:'hyunsu'}}))")
    pg.reload(); pg.wait_for_timeout(1400)
    pg.evaluate("id => EDU.openCourse(id)", course); pg.wait_for_timeout(200)
    pg.evaluate("s => EDU.openSeq(s)", seq); pg.wait_for_timeout(2500)
    # 자동 재생 멈춤(슬라이드만 훑기)
    if pg.evaluate("() => !!document.querySelector('#btnTts.on')"):
        pg.click('#btnTts'); pg.wait_for_timeout(400)
    n = pg.evaluate("() => { const s=document.querySelectorAll('#pDots .p-seg'); return s.length; }")
    print('course=%s lesson=%s slides=%d' % (course, seq, n))
    for i in range(n):
        pg.evaluate("i => EDU.goSlide(i)", i); pg.wait_for_timeout(350)
        r = pg.evaluate(PLAN)
        title = pg.evaluate("() => (document.querySelector('.slide-kicker')||{}).textContent + ' | ' + (document.querySelector('.slide-title')||{}).textContent")
        if r.get('skip'):
            print('  %2d/%-2d skip (units=%d, narr=%d) %s' % (i + 1, n, r['units'], r['narr'], title))
            continue
        si, off = r['si'], r['off']
        mono = all(off[k] >= off[k - 1] for k in range(1, len(off)))
        first0 = off[0] == 0
        anchored = sum(1 for h in r['how'] if h in ('key', 'word', 'list'))
        spread = len(set(si))
        flag = '' if (mono and first0) else '  <-- CHECK'
        print('  %2d/%-2d units=%-2d sents=%-2d anchored=%d/%-2d spread=%d mono=%s first0=%s%s  %s'
              % (i + 1, n, r['units'], r['sents'], anchored, r['units'], spread, mono, first0, flag, title))
        if flag:
            print('      si=%s off=%s' % (si, off))
    b.close()

print('\nerrors:', len(errors))
for e in errors[:10]:
    print('  ', e[:200])
