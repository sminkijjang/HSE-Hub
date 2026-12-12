#!/usr/bin/env python3
"""순차 등장 계획 전수 점검 — 실제 DOM 기준.

사용:
  python3 tests/audit_reveal.py cert-law1 2            # 한 강좌·한 교시
  python3 tests/audit_reveal.py --all                  # 전체 과정 전 슬라이드

각 슬라이드에서 마지막 자막(마지막 청크) 시작 시점과 재생 종료 시점에
등장해야 할 항목 수를 세고, 끝까지(재생 종료) 노출되지 않는 항목(!revealed)을 찾는다.
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = 8781
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'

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
  const ns = narr.replace(/\s+/g,' ').trim();
  if (!window.EDU_REVEAL || out.length < 2) return {skip: true, units: out.length, narrLen: ns.length};
  const p = EDU_REVEAL.plan(out.map(unitText), narr);
  // 청크 계산(edu.js 와 동일 규칙: 문장 2개 또는 CHUNK_MAX)
  const CHUNK_MAX = 78;
  const chunks = narrationChunks ? narrationChunks(narr) : [];
  return {
    units: out.length, sents: p.sents.length,
    si: p.si, off: p.off, how: p.how, focus: p.focus || [],
    labels: out.map(el => (el.tagName.toLowerCase()) + ':' + unitText(el).slice(0, 26)),
    narrLen: ns.length,
    chunkCount: chunks.length,
    kinds: out.map(el => el.className.toString().slice(0, 40))
  };
}
"""

# narrationChunks 를 페이지 안에 주입하기 위한 헬퍼(edu.js 내부 함수는 전역이 아님)
HELPERS = r"""
() => {
  if (window.__narChunks) return true;
  function sentParts(s) {
    var parts = [], start = 0, str = String(s || '');
    for (var i = 0; i < str.length; i++) {
      var c = str.charAt(i);
      if ((c === '.' || c === '!' || c === '?' || c === '。') && (i + 1 >= str.length || /\s/.test(str.charAt(i + 1)))) {
        parts.push(str.slice(start, i + 1).trim()); start = i + 1;
      }
    }
    if (start < str.length) parts.push(str.slice(start).trim());
    return parts.filter(Boolean);
  }
  window.narrationChunks = function (txt) {
    var s = String(txt || '').replace(/\s+/g, ' ').trim();
    if (!s) return [];
    var parts = sentParts(s), chunks = [], buf = '', cnt = 0;
    parts.forEach(function (p) {
      if (!buf) { buf = p; cnt = 1; return; }
      if ((buf + ' ' + p).length > 78 || cnt >= 2) { chunks.push(buf); buf = p; cnt = 1; } else { buf += ' ' + p; cnt++; }
    });
    if (buf) chunks.push(buf);
    return chunks.filter(Boolean);
  };
  window.__narChunks = true; return true;
}
"""


def run(course, seq, verbose=False, analyse=None):
    os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
    from playwright.sync_api import sync_playwright
    errors = []
    rows = []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
        pg = b.new_page(viewport={'width': 1280, 'height': 900})
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto('http://127.0.0.1:%d/edu.html' % PORT)
        seed = {"v": 2, "courses": {course: {"modules": {0: {"done": True}, 1: {"done": True}, 2: {"done": True}, 3: {"done": True}, 4: {"done": True}}}}, "certs": [], "migrated": False,
                "settings": {"mode": "preview", "dwell": 0, "gate": "voice", "voice": "hyunsu"}}
        pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(seed))
        pg.reload(); pg.wait_for_timeout(1200)
        pg.evaluate("id => EDU.openCourse(id)", course); pg.wait_for_timeout(250)
        pg.evaluate("s => EDU.openSeq(s)", seq); pg.wait_for_timeout(2500)
        if pg.evaluate("() => !!document.querySelector('#btnTts.on')"):
            pg.click('#btnTts'); pg.wait_for_timeout(300)
        pg.evaluate(HELPERS)
        n = pg.evaluate("() => document.querySelectorAll('#pDots .p-seg').length")
        for i in range(n):
            pg.evaluate("i => EDU.goSlide(i)", i); pg.wait_for_timeout(300)
            r = pg.evaluate(PLAN)
            title = pg.evaluate("() => (document.querySelector('.slide-kicker')||{}).textContent + ' | ' + (document.querySelector('.slide-title')||{}).textContent")
            rows.append((i + 1, n, title, r))
        b.close()
    return rows, errors


if __name__ == '__main__':
    threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
    time.sleep(0.6)
    course = sys.argv[1] if len(sys.argv) > 1 else 'cert-law1'
    seq = int(sys.argv[2]) if len(sys.argv) > 2 else 1
    rows, errors = run(course, seq)
    for num, n, title, r in rows:
        if r.get('skip'):
            print('  %2d/%-2d [skip units=%d narr=%d] %s' % (num, n, r['units'], r['narrLen'], title))
            continue
        off, N = r['off'], r['narrLen']
        never = [k for k, o in enumerate(off) if o > N]
        at_last_chunk = sum(1 for o in off if o <= N)
        flag = '  <-- BUG %d개 미노출' % len(never) if never else ''
        print('  %2d/%-2d units=%-2d sents=%-2d chunks=%-2d lastOff=%d narrLen=%d%s  %s' %
              (num, n, r['units'], r['sents'], r['chunkCount'], max(off), N, flag, title))
        if never:
            for k in never:
                print('      #%d off=%d %s' % (k + 1, off[k], r['labels'][k][:70]))
            print('      si=%s' % r['si'])
            print('      off=%s' % off)
    print('\nerrors:', len(errors))
    for e in errors[:6]:
        print('  ', e[:200])
