#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""data/edu 전 조문 인용을 law.go.kr 현행 조문과 대조해 오기를 찾는다.

- 인용된 조문이 실제로 존재하는지
- 우리 본문(주장)과 조문 제목의 핵심어가 겹치지 않는지(검토 후보)
를 출력한다.
"""
import glob
import json
import os
import re
import sys

CAT = json.load(open('/workspace/tmp/lawxml/catalog.json', encoding='utf-8'))
LAW = {
    '산업안전보건법': 'osh', '시행령': 'osh-decree', '시행규칙': 'osh-rule',
    '안전보건규칙': 'osh-standard', '산업안전보건기준에 관한 규칙': 'osh-standard',
    '중대재해처벌법': 'sapa', '중처법': 'sapa', '화학물질관리법': 'cca', '화관법': 'cca',
}
STOP = set('사업주 근로자 조문 규정 기준 경우 대한 관련 내용 조치 의무 확인 다음 이하 법령 안전 보건 작업 위험 관리 실시 때에는 있어야 한다 하는 것을 위해 따른 따라 그 밖에 및 등 그 이'.split())


def norm_num(art):
    m = re.match(r'제?\s*(\d+)\s*조(?:\s*의\s*(\d+))?', art.replace(' ', ''))
    if not m:
        return None
    return m.group(1) + ('의' + m.group(2) if m.group(2) else '')


def official(law, art):
    key = LAW.get(law)
    if not key:
        return None, None
    num = norm_num(art)
    a = CAT[key]['articles'].get(num)
    if not a:
        return None, None
    return a['title'], a['text']


def words(s):
    s = re.sub(r'[^가-힣A-Za-z0-9]', ' ', s)
    return set(w for w in s.split() if len(w) >= 2 and w not in STOP)


def main():
    rows = []
    for p in sorted(glob.glob('data/edu/**/*.json', recursive=True)):
        if os.path.basename(p) == 'catalog.json':
            continue
        d = json.load(open(p, encoding='utf-8'))
        if isinstance(d.get('courses'), dict):
            mods = [m for c in d['courses'].values() for m in c.get('modules', [])]
        else:
            mods = d.get('modules', [])
        for m in mods:
            for s in m.get('slides', []):
                for a in s.get('board', {}).get('articles', []) or []:
                    cite = a.get('cite', '')
                    mm = re.match(r'(산업안전보건법|시행령|시행규칙|안전보건규칙|중대재해처벌법|중처법|화학물질관리법|화관법)\s*(제\s*\d+\s*조(?:\s*의\s*\d+)?)', cite)
                    if not mm:
                        continue
                    title, text = official(mm.group(1), mm.group(2))
                    claim = a.get('text', '') + ' ' + a.get('point', '')
                    if title is None:
                        rows.append((p, cite, '!!조문없음', claim))
                        continue
                    ov = words(title) & words(claim)
                    if not ov:
                        rows.append((p, cite, title, claim))
    print('검토 후보', len(rows))
    for p, cite, title, claim in rows:
        print(f'{os.path.basename(p)[:-5]:18s} {cite:24s} {title:28s} | {claim[:60]}')


if __name__ == '__main__':
    main()
