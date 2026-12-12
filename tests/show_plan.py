#!/usr/bin/env python3
"""픽스처에서 한 슬라이드의 등장 계획을 자세히 본다.
사용: python3 tests/show_plan.py cert-law1 2 7
"""
import json
import os
import sys

import quickjs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fx = os.path.join(ROOT, 'tests', 'reveal_fixtures.json')
fixtures = json.load(open(fx, encoding='utf-8'))
course = sys.argv[1] if len(sys.argv) > 1 else 'cert-law1'
seq = int(sys.argv[2]) if len(sys.argv) > 2 else 1
slide = int(sys.argv[3]) if len(sys.argv) > 3 else 1

f = [x for x in fixtures if x['course'] == course and x['seq'] == seq and x['slide'] == slide]
if not f:
    print('not found'); raise SystemExit
f = f[0]

ctx = quickjs.Context()
ctx.eval("var module={exports:{}}; var self={};")
srcfile = sys.argv[sys.argv.index('--src')+1] if '--src' in sys.argv else os.path.join(ROOT, 'js', 'edu-reveal.js')
ctx.eval(open(srcfile, encoding='utf-8').read())
ctx.eval("var EDU_REVEAL=module.exports;")
ctx.set('__f', ctx.parse_json(json.dumps(f)))
out = ctx.eval(r"""
(function(){
 var f=__f, pos=0, starts=[], ns=f.narr;
 f.chunks.forEach(function(c){ var i=ns.indexOf(c,pos); if(i<0)i=Math.min(pos,ns.length-1); starts.push(i); pos=i+c.length; });
 var deadline = starts.length<2 ? ns.length : starts[starts.length-1];
 var p = EDU_REVEAL.plan(f.texts, f.narr, {groups:f.groups, tags:f.tags, deadline:deadline});
 var res={sents:p.sents.map(function(s){return [s.off,s.text];}), si:p.si, off:p.off, how:p.how,
   starts:starts, chunks:f.chunks, narrLen:ns.length, deadline:deadline,
   texts:f.texts, groups:f.groups, focus:p.focus};
 return JSON.stringify(res);
})()
""")
r = json.loads(str(out))
print('narrLen', r['narrLen'], 'deadline(마지막 청크 시작)', r['deadline'], 'chunks', len(r['chunks']))
for i, (o, t) in enumerate(r['sents']):
    print('  S%02d @%4d %s' % (i, o, t[:70]))
print('')
for k in range(len(r['texts'])):
    print('  #%d g=%s si=%-2s off=%-4s how=%-5s %s' % (k + 1, r['groups'][k], r['si'][k], r['off'][k], r['how'][k], r['texts'][k][:58]))
pos = 0
for i, c in enumerate(r['chunks']):
    print('  CHUNK %d @%d len=%d %s' % (i + 1, r['starts'][i], len(c), c[:42]))
print('  focus', r['focus'])
