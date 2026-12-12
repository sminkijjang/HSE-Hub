#!/usr/bin/env python3
"""js/edu-reveal.js 를 quickjs 로 실행해 픽스처 전 슬라이드의 등장 계획을 채점한다.

사용: python3 tests/reveal_eval.py [--fixtures tests/reveal_fixtures.json] [-v] [--top 25]
"""
import json
import os
import sys

import quickjs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

EVAL_JS = r"""
(function () {
  var res = [];
  var F = __fixtures;
  for (var fi = 0; fi < F.length; fi++) {
    var f = F[fi];
    if (f.quiz) { res.push({skip:'quiz'}); continue; }
    if (!f.texts || f.texts.length < 2 || f.narr.length < 60) { res.push({skip:'small'}); continue; }
    var p = EDU_REVEAL.plan(f.texts, f.narr, {groups: f.groups, tags: f.tags, deadline: __deadline(f)});
    var off = p.off, narrLen = f.narr.length;
    var starts = __starts(f), lastStart = starts[starts.length-1];
    var late = 0, never = 0, counts = {}, revLast = 0;
    for (var i = 0; i < off.length; i++) {
      if (off[i] > lastStart) late++;
      if (off[i] > narrLen) never++;
      if (off[i] <= lastStart) revLast++;
      counts[off[i]] = (counts[off[i]] || 0) + 1;
    }
    var bunch = 0; for (var k in counts) if (counts[k] > bunch) bunch = counts[k];
    var lh = __labelHit(f, p);
    res.push({units: f.texts.length, sents: p.sents.length, chunks: f.chunks.length,
      late: late, never: never, bunch: bunch, revLast: revLast, labelHit: lh, off: off, si: p.si, how: p.how,
      monotone: __monoG(off, f.groups), front: off.filter(function(o){return o <= narrLen*0.1;}).length,
      narrLen: narrLen, lastStart: lastStart});
  }
  return JSON.stringify(res);
})()
"""

HELP = r"""
function __starts(f) {
  var pos = 0, out = [], ns = f.narr;
  for (var i = 0; i < f.chunks.length; i++) {
    var c = f.chunks[i], j = ns.indexOf(c, pos);
    if (j < 0) j = Math.min(pos, Math.max(0, ns.length - 1));
    out.push(j); pos = j + c.length;
  }
  return out;
}
function __deadline(f) {
  var s = __starts(f);
  return s.length < 2 ? f.narr.length : s[s.length - 1];
}
function __mono(a) { for (var i = 1; i < a.length; i++) if (a[i] < a[i-1]) return false; return true; }
function __labelHit(f, p) {
  var hit = 0, tot = 0;
  for (var i = 0; i < f.texts.length; i++) {
    if (p.si[i] < 0) continue;
    var words = String(f.texts[i]).replace(/[^가-힣A-Za-z0-9 ]+/g, ' ').split(/\s+/).filter(function (w) { return w.length >= 2; }).slice(0, 8);
    if (!words.length) continue;
    var st = p.sents[p.si[i]].text;
    tot++;
    for (var w = 0; w < words.length; w++) { if (st.indexOf(words[w].slice(0, 4)) >= 0) { hit++; break; } }
  }
  return tot ? hit / tot : 1;
}
function __monoG(a, g) { for (var i = 1; i < a.length; i++) if ((g[i]||0) === (g[i-1]||0) && a[i] < a[i-1]) return false; return true; }
"""


def main():
    args = sys.argv[1:]
    fx = os.path.join(ROOT, 'tests', 'reveal_fixtures.json')
    top = 25
    verbose = False
    for i, a in enumerate(args):
        if a == '--fixtures':
            fx = os.path.join(ROOT, args[i + 1])
        if a == '--top':
            top = int(args[i + 1])
        if a == '-v':
            verbose = True
    fixtures = json.load(open(fx, encoding='utf-8'))
    ctx = quickjs.Context()
    src = open(os.path.join(ROOT, args[args.index('--src')+1]) if '--src' in args else os.path.join(ROOT, 'js', 'edu-reveal.js'), encoding='utf-8').read()
    ctx.eval("var module = {exports:{}}; var self = {};")
    ctx.eval(src)
    ctx.eval("var EDU_REVEAL = module.exports;")
    ctx.eval(HELP)
    ctx.set('__fixtures', ctx.parse_json(json.dumps(fixtures)))
    res = json.loads(str(ctx.eval(EVAL_JS)))

    scored = [(f, r) for f, r in zip(fixtures, res) if not r.get('skip')]
    bad_late = [(f, r) for f, r in scored if r['late'] > 0]
    bad_never = [(f, r) for f, r in scored if r['never'] > 0]
    nonmono = [(f, r) for f, r in scored if not r['monotone']]
    bunchy = sorted(scored, key=lambda x: -x[1]['bunch'])[:top]
    print('채점 슬라이드 %d / 전체 %d (skip %d)' % (len(scored), len(fixtures), len(fixtures) - len(scored)))
    print('마지막 자막 뒤 등장(late) 슬라이드: %d' % len(bad_late))
    print('끝까지 미노출(never) 슬라이드: %d' % len(bad_never))
    print('그룹 내 off 비감소 위반: %d' % len(nonmono))
    tot_late = sum(r['late'] for _, r in scored)
    print('late 항목 합계: %d' % tot_late)
    print('')
    print('같은 순간에 4개 이상 몰린 슬라이드: %d' % len([1 for _, r in scored if r['bunch'] >= 4]))
    print('첫 단어가 앵커 문장에 나오는 비율(평균): %.2f' % (sum(r['labelHit'] for _, r in scored) / max(1, len(scored))))
    print('시작 10%% 안에 전체 항목의 60%% 이상이 뜨는 슬라이드: %d' % len([1 for _, r in scored if r['units'] >= 5 and r['front'] >= r['units']*0.6]))
    bad_late.sort(key=lambda x: -x[1]['late'])
    for f, r in bad_late[:top]:
        print('  %-18s %2d교시 %2d/%2d late=%-2d revLast=%d/%d bunch=%d  %s' %
              (f['course'], f['seq'], f['slide'], r['units'], r['late'], r['revLast'], r['units'], r['bunch'], f['title'][:34]))
    if verbose:
        print('\n--- bunch top ---')
        for f, r in bunchy:
            print('  %-18s %2d교시 %2d/%2d units=%-2d bunch=%-2d off=%s' % (f['course'], f['seq'], f['slide'], r['units'], r['bunch'], r['off']))


if __name__ == '__main__':
    main()
