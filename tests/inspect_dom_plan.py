#!/usr/bin/env python3
"""브라우저 안에서 실제 DOM 항목으로 EDU_REVEAL.plan 을 돌려 계획을 출력한다."""
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = 8772
course = sys.argv[1] if len(sys.argv) > 1 else 'cert-law1'
seq = int(sys.argv[2]) if len(sys.argv) > 2 else 1
slide = int(sys.argv[3]) if len(sys.argv) > 3 else 1

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.6)

from playwright.sync_api import sync_playwright  # noqa: E402

JS = r"""
() => {
  const root = document.getElementById('slideInner');
  const SEL = '.goal,.card,.pt,.law-box,.case-box,.em-box,.img-wrap,.svg-wrap,.check-table tbody tr,.p-inner li,.opt,[data-reveal]';
  let all = [...root.querySelectorAll(SEL)], out = [];
  all.forEach(el => {
    if (el.closest('.narr')) return;
    if (el.classList.contains('lecture-quote')) return;
    if (el.matches('.card') && el.querySelector('.check-table tbody tr')) return;
    out.push(el);
  });
  out = out.filter(el => !out.some(o => o !== el && el.contains(o)));
  if (!window.EDU_REVEAL) return {err: 'EDU_REVEAL 없음'};
  const BLOCK = {td:1,th:1,tr:1,p:1,div:1,li:1,h1:1,h2:1,h3:1,h4:1,dd:1,dt:1,span:1,b:1,br:1};
  const unitText = el => { let t=''; const walk=(n,top)=>{ if(n.nodeType===3){t+=n.nodeValue;return;} if(n.nodeType!==1)return; const tag=(n.tagName||'').toLowerCase(), bl=!!BLOCK[tag]; if(bl&&!top)t+=' '; for(let c=n.firstChild;c;c=c.nextSibling)walk(c,false); if(bl&&!top)t+=' '; }; walk(el,true); return t.replace(/\s+/g,' ').trim(); };
  const texts = out.map(unitText);
  const narration = (document.getElementById('narrText') || {}).textContent || '';
  const p = EDU_REVEAL.plan(texts, narration);
  return {
    units: out.map(el => unitText(el).slice(0, 34)),
    si: p.si, off: p.off, how: p.how, focus: p.focus,
    sents: p.sents.map(s => ({off: s.off, t: s.text.slice(0, 46)}))
  };
}
"""

with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    page = b.new_page(viewport={'width': 1280, 'height': 900})
    page.goto('http://127.0.0.1:%d/edu.html' % PORT)
    page.evaluate("() => localStorage.setItem('hsehub.edu.v2', JSON.stringify({v:2,courses:{},certs:[],migrated:false,settings:{mode:'preview',dwell:0,gate:'voice',voice:'hyunsu'}}))")
    page.reload()
    page.wait_for_timeout(1400)
    page.evaluate("id => EDU.openCourse(id)", course)
    page.wait_for_timeout(300)
    page.evaluate("s => EDU.openSeq(s)", seq)
    page.wait_for_timeout(2500)
    page.evaluate("i => EDU.goSlide(i)", slide)
    page.wait_for_timeout(1200)
    r = page.evaluate(JS)
    if r.get('err'):
        print(r['err'])
    else:
        print('units:', len(r['units']), ' sents:', len(r['sents']))
        for i, u in enumerate(r['units']):
            print('  #%d si=%s off=%s %s | %s' % (i, r['si'][i], r['off'][i], r['how'][i], u))
        print('focus per sentence:')
        for j, s in enumerate(r['sents']):
            print('  %2d off=%-4d focus=%-2d %s' % (j, s['off'], r['focus'][j], s['t']))
    b.close()
