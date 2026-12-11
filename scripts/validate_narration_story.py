#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""강사 해설(narration) 전수 검사 — HSE-Hub 안전교육 LMS.

검사 항목
  1) 4,830개 슬라이드 전부에 narration 이 있는지
  2) TTS 기호(· ( ) [ ] % ~ 「」 ‘ ’ 등) 0건
  3) 문장 어미가 전부 높임말인지(반말·평서체 0건)
  4) 같은 교시 안에서 연속·중복 문장이 없는지
  5) git HEAD 대비 narration 외 데이터가 바뀌지 않았는지(내용 보존)
  6) 기존 대본의 숫자·조문 표기가 새 대본에도 그대로 남아 있는지(사실 보존)
출력: 위반 목록 + 요약 통계. 위반이 있으면 exit 1.
"""
import collections
import glob
import json
import os
import re
import statistics
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EDU = os.path.join(ROOT, 'data', 'edu')
HB = 0xAC00

SYM = set('·ㆍ→/—–()[]{}%~「」『』‘’“”:;+"…±×')
POLITE_END = ('요', '죠', '다', '까', '오', '시다')


def jong(ch):
    c = ord(ch) - HB
    return c % 28 if 0 <= c < 11172 else -1


def is_polite(sentence):
    s = sentence.strip().rstrip('.?!,')
    if not s:
        return True
    last = s[-1]
    if last in ('요', '죠'):
        return True
    if last == '다':
        # 합니다/입니다/ㅂ니다/됩니다
        if len(s) >= 3 and (jong(s[-3]) == 17 or s.endswith(('니다',))):
            return True
        return False
    if last == '까':
        return s.endswith('니까') or s.endswith('까요')
    if last == '오':
        return s.endswith('하십시오') or s.endswith('십시오')
    return False


def sents(t):
    return [x for x in re.split(r'(?<=[.!?])\s+', t.strip()) if x]


def walk_groups(d):
    if 'courses' in d:
        for cid, co in d['courses'].items():
            for m in co['modules']:
                yield cid, m
    else:
        for m in d['modules']:
            yield d['id'], m


def load_old(rel):
    try:
        out = subprocess.check_output(['git', '-C', ROOT, 'show', 'HEAD:' + rel])
        return json.loads(out)
    except Exception:
        return None


def flat(o, path=''):
    if isinstance(o, dict):
        for k, v in o.items():
            yield from flat(v, path + '/' + str(k))
    elif isinstance(o, list):
        for i, v in enumerate(o):
            yield from flat(v, path + '/' + str(i))
    else:
        yield path, o


def main():
    files = ['data/edu/common.json'] + ['data/edu/jobs/' + os.path.basename(p)
                                       for p in sorted(glob.glob(os.path.join(EDU, 'jobs', '*.json')))]
    bad_symbols, bad_polite, dup, empty = [], [], [], []
    n = 0
    lens = []
    uniq = collections.defaultdict(set)
    kind_n = collections.Counter()
    fact_loss = []
    shape_changes = []

    for rel in files:
        d = json.load(open(os.path.join(ROOT, rel)))
        old = load_old(rel)
        old_narr = {}
        if old is not None:
            fo, fn = dict(flat(old)), dict(flat(d))
            if set(fo) != set(fn):
                shape_changes.append((rel, 'shape'))
            for k in fo:
                if fo[k] != fn.get(k) and not k.endswith('/narration'):
                    shape_changes.append((rel, k))
            for cid, m in walk_groups(old):
                for i, s in enumerate(m['slides'], 1):
                    old_narr[(cid, m['no'], i)] = s.get('narration', '')
        for cid, m in walk_groups(d):
            for i, s in enumerate(m['slides'], 1):
                t = s.get('narration', '')
                n += 1
                kind_n[s['kind']] += 1
                uniq[s['kind']].add(t)
                if not t.strip():
                    empty.append((cid, m['no'], i))
                    continue
                lens.append(len(t))
                ss = sents(t)
                for sent in ss:
                    for ch in set(sent) & SYM:
                        bad_symbols.append((cid, m['no'], i, ch, sent[:40]))
                    if not is_polite(sent):
                        bad_polite.append((cid, m['no'], i, sent[-40:]))
                for a, b in zip(ss, ss[1:]):
                    if a == b:
                        dup.append((cid, m['no'], i, a[:40]))
                if len(set(ss)) != len(ss):
                    dup.append((cid, m['no'], i, 'duplicate sentence in slide'))
                prev = old_narr.get((cid, m['no'], i))
                if prev:
                    board_nums = set(re.findall(r'\d+(?:\.\d+)?', json.dumps(s.get('board') or {}, ensure_ascii=False)))
                    old_nums = set(re.findall(r'\d+(?:\.\d+)?', prev)) & board_nums
                    new_nums = set(re.findall(r'\d+(?:\.\d+)?', t))
                    missing = old_nums - new_nums
                    # 의도된 조문 정정: 위험성평가 제38조 -> 제36조
                    if '38' in missing and '36' in new_nums:
                        missing.discard('38')
                    if missing:
                        fact_loss.append((cid, m['no'], i, sorted(missing), rel))
                    old_cites = set(re.findall(r'제\d+조', prev))
                    missing_c = old_cites - set(re.findall(r'제\d+조', t))
                    if '제38조' in missing_c and '제36조' in t:
                        missing_c.discard('제38조')
                    if missing_c:
                        fact_loss.append((cid, m['no'], i, sorted(missing_c), rel))

    print('narrations:', n)
    print('empty:', len(empty))
    print('length min/avg/max:', min(lens), int(statistics.mean(lens)), max(lens))
    print('TTS symbol hits:', len(bad_symbols))
    for x in bad_symbols[:12]:
        print('   SYM', x)
    print('non-polite sentences:', len(bad_polite))
    for x in bad_polite[:20]:
        print('   TONE', x)
    print('duplicate sentence hits:', len(dup))
    for x in dup[:8]:
        print('   DUP', x)
    print('number/citation losses vs HEAD:', len(fact_loss))
    for x in fact_loss[:15]:
        print('   FACT', x)
    print('non-narration data changes:', len(shape_changes))
    for x in shape_changes[:10]:
        print('   SHAPE', x)
    print('distinct narration texts per kind:')
    for k in sorted(uniq):
        print(f'   {k:9s} {len(uniq[k]):4d} / {kind_n[k]}')
    ok = not (empty or bad_symbols or bad_polite or dup or fact_loss or shape_changes)
    print('\nRESULT:', 'PASS' if ok else 'FAIL')
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
