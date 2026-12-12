#!/usr/bin/env python3
"""tests/edu-reveal.test.js (node 용) 를 quickjs 로 실행하는 러너.
   node 가 없는 환경에서 순차 등장 단위 테스트를 그대로 돌린다.

사용: python3 tests/run_node_tests.py
"""
import json
import os
import sys

import quickjs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TESTS = os.path.join(ROOT, 'tests')


def main():
    srcfile = sys.argv[sys.argv.index('--src')+1] if '--src' in sys.argv else os.path.join(ROOT, 'js', 'edu-reveal.js')
    src = open(srcfile, encoding='utf-8').read()
    test = open(os.path.join(TESTS, 'edu-reveal.test.js'), encoding='utf-8').read()

    ctx = quickjs.Context()
    logs = []
    ctx.add_callable('__log', lambda s: logs.append(s))
    def _read(p):
        try:
            for base in (ROOT, TESTS):
                q = os.path.normpath(os.path.join(base, str(p)))
                if os.path.exists(q):
                    return open(q, encoding='utf-8').read()
            raise FileNotFoundError(str(p))
        except Exception as e:
            print('READ ERR', repr(p), e, file=sys.stderr)
            raise
    ctx.add_callable('__readFile', _read)

    prelude = r"""
    var __console = { log: function () { __log(Array.prototype.slice.call(arguments).join(' ')); } };
    var console = __console;
    var process = { exit: function (c) { __log('EXIT ' + c); }, argv: [] };
    var __dirname = 'tests';
    var __path = { join: function () { return Array.prototype.slice.call(arguments).join('/').replace(/\/\.\//g, '/'); } };
    var __fs = { readFileSync: function (p) { return __readFile(String(p).replace(/^tests\//, '')); } };
    var __assert = {
      ok: function (v, m) { if (!v) throw new Error(m || 'assert.ok 실패'); },
      strictEqual: function (a, b, m) { if (a !== b) throw new Error((m || 'strictEqual') + ': ' + a + ' !== ' + b); },
      notStrictEqual: function (a, b, m) { if (a === b) throw new Error((m || 'notStrictEqual') + ': ' + a + ' === ' + b); }
    };
    var module = { exports: {} }; var self = {};
    """
    ctx.eval(prelude)
    ctx.eval(src)
    ctx.eval("var EDU_REVEAL = module.exports;")
    ctx.eval(r"""
    function require(p) {
      if (String(p).indexOf('edu-reveal') >= 0) return EDU_REVEAL;
      if (String(p) === 'fs') return __fs;
      if (String(p) === 'path') return __path;
      if (String(p) === 'assert') return __assert;
      throw new Error('require not supported: ' + p);
    }
    """)
    try:
        ctx.eval(test)
        ok = True
    except Exception as e:
        ok = False
        logs.append('!! 실행 오류: ' + str(e))
    print('\n'.join(logs))
    print('---')
    print('RESULT:', 'PASS' if ok else 'FAIL')


if __name__ == '__main__':
    main()
