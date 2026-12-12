#!/usr/bin/env python3
"""전 슬라이드의 순차 등장 단위 텍스트·그룹·나레이션을 JSON 으로 덤프.
   이후 js/edu-reveal.js 를 quickjs 로 빠르게 검증하는 픽스처로 쓴다.

사용: python3 tests/dump_fixtures.py [--courses a,b] [--out tests/reveal_fixtures.json]
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('DUMP_PORT', '8797'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

DUMP = r"""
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
  const kids = [...root.children];
  const groupOf = el => { let n = el; while (n.parentElement && n.parentElement !== root) n = n.parentElement; return kids.indexOf(n); };
  const narr = (document.getElementById('narrText') || {}).textContent || '';
  const ns = narr.replace(/\s+/g,' ').trim();
  const chunks = [...document.querySelectorAll('.narr-chunk')].map(x => x.textContent.replace(/\s+/g,' ').trim());
  return {
    quiz: !!document.getElementById('quizWrap'),
    title: (document.querySelector('.slide-title')||{}).textContent || '',
    kind: (document.querySelector('.slide-kicker')||{}).textContent || '',
    narr: ns,
    chunks: chunks,
    texts: out.map(el => unitText(el) + ' ' + (el.getAttribute('aria-label') || '')),
    tags: out.map(el => el.tagName.toLowerCase()),
    groups: out.map(groupOf),
    aria: out.map(el => el.getAttribute('aria-label') || '')
  };
}
"""


def main():
    only = None
    out_path = os.path.join(ROOT, 'tests', 'reveal_fixtures.json')
    args = sys.argv[1:]
    for i, a in enumerate(args):
        if a == '--courses':
            only = set(args[i + 1].split(','))
        if a == '--out':
            out_path = os.path.join(ROOT, args[i + 1]) if not args[i + 1].startswith('/') else args[i + 1]
    os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
    threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
    time.sleep(0.5)

    cat = json.load(open(os.path.join(ROOT, 'data/edu/catalog.json'), encoding='utf-8'))
    courses = []
    for e in cat['extras']:
        courses.append(('common', e['id'], e))
    for e in cat['courses']:
        courses.append(('job', e['id'], e))
    for e in cat.get('regular', []):
        courses.append(('regular', e['id'], e))
    for e in cat['pro']['courses']:
        courses.append(('pro', e['id'], e))
    if only:
        courses = [c for c in courses if c[1] in only]

    counts = {}
    for kind, cid, e in courses:
        d = json.load(open(os.path.join(ROOT, e['file']), encoding='utf-8'))
        body = d['courses'][e.get('key', cid)] if kind == 'common' else d
        counts[cid] = len(body.get('modules', []))

    from playwright.sync_api import sync_playwright
    fixtures = []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        pg = b.new_page(viewport={'width': 1280, 'height': 900})
        pg.goto('http://127.0.0.1:%d/edu.html' % PORT)
        seed = {"v": 2, "courses": {}, "certs": [], "migrated": False,
                "settings": {"mode": "preview", "dwell": 0, "gate": "voice", "voice": "hyunsu"}}
        for kind, cid, e in courses:
            seed["courses"][cid] = {"modules": {str(i): {"done": True} for i in range(24)}}
        pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(seed))
        pg.reload(); pg.wait_for_timeout(1200)
        t0 = time.time()
        done_courses = 0
        for kind, cid, e in courses:
            pg.evaluate("id => EDU.openCourse(id)", cid); pg.wait_for_timeout(60)
            for seq in range(1, counts[cid] + 1):
                pg.evaluate("s => EDU.openSeq(s)", seq)
                try:
                    pg.wait_for_selector('#pDots .p-seg', timeout=4000)
                except Exception:
                    print('!! no player', cid, seq); continue
                pg.wait_for_timeout(90)
                n = pg.evaluate("() => document.querySelectorAll('#pDots .p-seg').length")
                for si in range(n):
                    pg.evaluate("i => EDU.goSlide(i)", si); pg.wait_for_timeout(55)
                    r = pg.evaluate(DUMP)
                    r.update({'course': cid, 'seq': seq, 'slide': si + 1})
                    fixtures.append(r)
            done_courses += 1
            if time.time() - t0 > 250:
                print('TIME-BUDGET at %s (%d/%d courses)' % (cid, done_courses, len(courses)))
                break
        b.close()
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(fixtures, f, ensure_ascii=False)
    print('dumped %d slides -> %s' % (len(fixtures), out_path))


if __name__ == '__main__':
    main()
