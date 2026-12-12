#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""오리엔테이션(1/15)의 옛 템플릿 문장을 실제 4번째 학습목표로 바꾼다.

  "특히 마지막 목표, 이상하면 멈추고 보고하는 것입니다."  →  "특히 마지막 목표, <4번째 목표> 것입니다."
"""
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EDU = os.path.join(ROOT, 'data', 'edu')
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import gen_narration_story as G  # noqa: E402

OLD = '특히 마지막 목표, 이상하면 멈추고 보고하는 것입니다.'


def to_noun(t):
    t = str(t).strip().rstrip('.').replace('→', '에서')
    t = re.sub(r'\s*할 수 있다$', '', t)
    t = re.sub(r'\s*있다$', '', t)
    t = re.sub(r'\s*한다$', '', t)
    t = re.sub(r'\s*된다$', '', t)
    t = G.speak(t).strip().rstrip(',')
    return '특히 마지막 목표, %s하는 것입니다.' % t


def files():
    yield os.path.join(EDU, 'common.json')
    for p in sorted(glob.glob(os.path.join(EDU, 'jobs', '*.json'))):
        yield p
    for p in sorted(glob.glob(os.path.join(EDU, 'pro', '*.json'))):
        if os.path.basename(p).startswith('cert-'):
            continue
        yield p


def courses(d):
    if 'courses' in d:
        for co in d['courses'].values():
            for m in co.get('modules', []):
                yield m
    else:
        for m in d.get('modules', []):
            yield m


def main():
    total = 0
    for p in files():
        d = json.load(open(p, encoding='utf-8'))
        n = 0
        for m in courses(d):
            if not m.get('slides'):
                continue
            s = m['slides'][0]
            if s.get('kind') != 'orient':
                continue
            nar = s.get('narration') or ''
            if '특히 마지막 목표' not in nar:
                continue
            goals = (s.get('board') or {}).get('goals') or []
            if len(goals) < 4:
                print('[skip] %s m%s 목표 %d개' % (os.path.basename(p), m.get('no'), len(goals)))
                continue
            nar = re.sub(r'특히 마지막 목표,[^.]*\.', to_noun(goals[3]), nar, count=1)
            s['narration'] = nar
            n += 1
        if n:
            with open(p, 'w', encoding='utf-8') as f:
                json.dump(d, f, ensure_ascii=False, separators=(',', ':'))
            total += n
            print('[fix] %-28s %d' % (os.path.basename(p), n))
    print('수정', total, '건')
    left = 0
    for p in files():
        if OLD in open(p, encoding='utf-8').read():
            left += 1
            print('[남음]', p)
    print('남은 파일', left)


if __name__ == '__main__':
    main()
