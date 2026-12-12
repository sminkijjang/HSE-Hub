#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""지도사 교안 검증 — 스키마·밀도·나레이션·조문 실재 여부.

  python3 scripts/cert_build.py            # 5개 과정 전체
  CERT_LAW_XML=/workspace/tmp python3 scripts/cert_build.py   # 조문 대조까지
"""
import glob
import json
import os
import re
import sys
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILES = ['cert-law1', 'cert-general1', 'cert-guide1', 'cert-chem2', 'cert-interview3']
BAN = ['이번 화면에서는', '기억할 점은 이것입니다', '보시기 바랍니다', '확인하겠습니다', '하십시오']
LAW_XML = {
    '법': '산업안전보건법.xml',
    '영': '산업안전보건법시행령.xml',
    '규칙': '산업안전보건법시행규칙.xml',
    '기준': '산업안전보건기준에관한규칙.xml',
}

errors = []
warn = []


def err(cid, m, msg):
    errors.append('[%s] %s: %s' % (cid, m, msg))


def law_index(xmldir):
    idx = {}
    if not xmldir or not os.path.isdir(xmldir):
        return None
    for kind, fn in LAW_XML.items():
        p = os.path.join(xmldir, fn)
        if not os.path.exists(p):
            continue
        root = ET.parse(p).getroot()
        arts, bylaws = set(), set()
        for el in root.iter('조문단위'):
            n = el.find('조문번호')
            if n is not None and n.text and n.text.strip().isdigit():
                arts.add(int(n.text.strip()))
        for el in root.iter('별표단위'):
            n = el.find('별표번호')
            if n is not None and n.text and n.text.strip().isdigit():
                bylaws.add(int(n.text.strip()))
        idx[kind] = {'arts': arts, 'bylaws': bylaws}
    return idx or None


def check_cites(cid, where, text, idx):
    for m in re.finditer(r'(기준규칙|법|영|규칙|기준)\s*§\s*(\d+)', text):
        kind, no = m.group(1), int(m.group(2))
        kind = '기준' if kind == '기준규칙' else kind
        if idx and kind in idx and no not in idx[kind]['arts']:
            err(cid, where, '%s §%d 조문이 법령 XML에 없음' % (kind, no))
    for m in re.finditer(r'(기준규칙|법|영|규칙|기준)\s*\[별표\s*(\d+)\]', text):
        kind, no = m.group(1), int(m.group(2))
        if idx and kind in idx and no not in idx[kind]['bylaws']:
            err(cid, where, '%s 별표 %d가 법령 XML에 없음' % (kind, no))


def walk_strings(obj):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for v in obj.values():
            yield from walk_strings(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from walk_strings(v)


def check_table(cid, where, b, min_rows=5):
    t = b.get('table') or {}
    head, rows = t.get('head') or [], t.get('rows') or []
    if len(head) != 4:
        err(cid, where, '표 열 수 %d (4열 필요)' % len(head))
    if len(rows) < min_rows:
        err(cid, where, '표 행 %d개 (최소 %d)' % (len(rows), min_rows))
    for i, r in enumerate(rows):
        if len(r) != len(head):
            err(cid, where, '%d행 열 수 %d' % (i + 1, len(r)))
        for j, c in enumerate(r):
            if not str(c).strip():
                err(cid, where, '%d행 %d열 빈칸' % (i + 1, j + 1))


def main():
    xmldir = os.environ.get('CERT_LAW_XML') or '/workspace/tmp'
    idx = law_index(xmldir)
    if idx is None:
        warn.append('법령 XML이 없어 조문 실재 검사는 건너뜀')
    print('조문 대조:', 'ON' if idx else 'OFF')
    for cid in FILES:
        p = os.path.join(ROOT, 'data', 'edu', 'pro', cid + '.json')
        if not os.path.exists(p):
            err(cid, '-', '파일 없음')
            continue
        d = json.load(open(p, encoding='utf-8'))
        narrs = []
        ntables = nquiz = 0
        for m in d['modules']:
            label = 'M%d' % m['no']
            if len(m['slides']) != 15:
                err(cid, label, '슬라이드 %d장' % len(m['slides']))
            for i, s in enumerate(m['slides'], 1):
                where = '%s/S%d' % (label, i)
                b = s['board']
                kind = s['kind']
                n = s.get('narration') or ''
                narrs.append(n)
                if not (150 <= len(n) <= 480):
                    err(cid, where, '나레이션 %d자' % len(n))
                for ph in BAN:
                    if ph in n:
                        err(cid, where, '금지 문구 %r' % ph)
                for t in walk_strings(b):
                    check_cites(cid, where, t, idx)
                if kind == 'law':
                    if len(b.get('articles') or []) < 3:
                        err(cid, where, '조문 %d개' % len(b.get('articles') or []))
                    for a in b.get('articles') or []:
                        if not a.get('point'):
                            err(cid, where, '조문 point 없음')
                elif kind == 'tech':
                    if len(b.get('criteria') or []) < 5:
                        err(cid, where, '기준 %d개' % len(b.get('criteria') or []))
                    for c in b.get('criteria') or []:
                        if not c.get('b'):
                            err(cid, where, '기준 근거 없음: %s' % c.get('k'))
                elif kind == 'diagram':
                    ntables += 1
                    check_table(cid, where, b)
                elif kind in ('pre', 'during', 'after'):
                    rows = b.get('rows') or []
                    if len(rows) < 3:
                        err(cid, where, '작업표 %d행' % len(rows))
                    for r in rows:
                        if len(r) != 4 or any(not x.strip() for x in r):
                            err(cid, where, '작업표 행 형식 오류')
                elif kind == 'quiz':
                    nquiz += 1
                    qs = b.get('quiz') or []
                    if len(qs) < 5:
                        err(cid, where, '퀴즈 %d문항' % len(qs))
                    for q in qs:
                        if len(q.get('o') or []) != 4 or not (0 <= q.get('a', -1) < 4):
                            err(cid, where, '퀴즈 형식 오류')
                        if len(q.get('x') or '') < 80:
                            err(cid, where, '해설 %d자 (오답 설명 부족)' % len(q.get('x') or ''))
                elif kind == 'orient':
                    if len(b.get('goals') or []) != 4:
                        err(cid, where, '목표 %d개' % len(b.get('goals') or []))
                elif kind == 'case1':
                    if len((b.get('case') or {}).get('why') or []) < 4:
                        err(cid, where, '5Why 부족')
                    if len(b.get('controls') or []) < 4:
                        err(cid, where, '통제 단계 부족')
        dup = len(narrs) - len(set(narrs))
        if dup:
            err(cid, '-', '중복 나레이션 %d건' % dup)
        print('%-16s 교시 %d · 표 %d · 퀴즈 %d · 나레이션 평균 %d자' %
              (cid, len(d['modules']), ntables, nquiz, sum(len(x) for x in narrs) // max(1, len(narrs))))
    print()
    for w in warn:
        print('[warn]', w)
    if errors:
        print('문제 %d건' % len(errors))
        for e in errors[:80]:
            print(' -', e)
        sys.exit(1)
    print('검증 통과')


if __name__ == '__main__':
    main()
