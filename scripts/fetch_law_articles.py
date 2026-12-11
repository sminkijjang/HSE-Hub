#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""국가법령정보센터(open.law.go.kr DRF)에서 현행 법령 조문을 받아 로컬 캐시로 만든다."""
import json
import os
import re
import subprocess
import sys
import urllib.parse

OUT = '/workspace/tmp/lawxml'
os.makedirs(OUT, exist_ok=True)
OC = 'abcd'


def curl(url):
    r = subprocess.run(['curl', '-sL', '--max-time', '90', url], capture_output=True)
    return r.stdout


def search(name):
    url = ('https://www.law.go.kr/DRF/lawSearch.do?OC=%s&target=law&type=JSON&query=%s&search=1&display=20&sort=lapd'
           % (OC, urllib.parse.quote(name)))
    raw = curl(url).decode('utf-8', 'replace')
    try:
        j = json.loads(raw)
    except Exception:
        return []
    laws = j.get('LawSearch', {}).get('law', [])
    if isinstance(laws, dict):
        laws = [laws]
    out = []
    for l in laws:
        out.append((l.get('법령명한글'), l.get('법령일련번호'), l.get('시행일자'), l.get('법령구분명')))
    return out


def service(mst, efyd):
    path = os.path.join(OUT, f'{mst}.xml')
    if os.path.exists(path) and os.path.getsize(path) > 10000:
        return open(path, 'rb').read()
    url = f'https://www.law.go.kr/DRF/lawService.do?OC={OC}&target=law&type=XML&MST={mst}&efYd={efyd}'
    raw = curl(url)
    open(path, 'wb').write(raw)
    return raw


def parse_articles(xml_bytes):
    x = xml_bytes.decode('utf-8', 'replace')
    arts = {}
    for m in re.finditer(r'<조문단위\b[^>]*>(.*?)</조문단위>', x, re.S):
        block = m.group(1)
        if '<조문여부>전문</조문여부>' in block:
            continue
        no = re.search(r'<조문번호>(.*?)</조문번호>', block)
        sub = re.search(r'<조문가지번호>(.*?)</조문가지번호>', block)
        title = re.search(r'<조문제목>(.*?)</조문제목>', block, re.S)
        body = re.findall(r'<!\[CDATA\[(.*?)\]\]>', block, re.S)
        if not no:
            continue
        num = no.group(1).strip()
        if sub and sub.group(1).strip() not in ('', '0'):
            num += '의' + sub.group(1).strip()
        t = title.group(1) if title else ''
        t = re.sub(r'<!\[CDATA\[(.*?)\]\]>', r'\1', t, flags=re.S)
        t = re.sub(r'<[^>]+>', '', t).strip()
        b = ' '.join(body)
        b = re.sub(r'\s+', ' ', b).strip()
        cur = arts.get(num)
        if not cur or (len(b) > len(cur.get('text', ''))):
            arts[num] = {'title': t or (cur or {}).get('title', ''), 'text': b[:600]}
    return arts


TARGETS = [
    ('산업안전보건법', 'osh'),
    ('산업안전보건법 시행령', 'osh-decree'),
    ('산업안전보건법 시행규칙', 'osh-rule'),
    ('산업안전보건기준에 관한 규칙', 'osh-standard'),
    ('중대재해 처벌 등에 관한 법률', 'sapa'),
    ('화학물질관리법', 'cca'),
]

if __name__ == '__main__':
    catalog = {}
    for name, key in TARGETS:
        cands = search(name)
        pick = None
        for n, mst, efyd, kind in cands:
            if n.replace(' ', '') == name.replace(' ', '') and efyd and efyd <= '20261231':
                pick = (n, mst, efyd, kind)
                break
        if not pick:
            print('NOT FOUND', name, cands[:3])
            continue
        n, mst, efyd, kind = pick
        raw = service(mst, efyd)
        arts = parse_articles(raw)
        catalog[key] = {'name': n, 'mst': mst, 'efyd': efyd, 'kind': kind, 'articles': arts}
        print(name, '->', n, mst, efyd, kind, 'articles:', len(arts), 'bytes:', len(raw))
    json.dump(catalog, open(os.path.join(OUT, 'catalog.json'), 'w', encoding='utf-8'), ensure_ascii=False)
