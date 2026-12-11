#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""11/15 보호구 슬라이드 사진을 교시 주제에 맞춰 다양하게 배분한다.

기존에는 일부 과정이 ppe.webp 또는 한 장(예: 방진마스크)만 반복했다.
과정 분류(화공·기계·전기·건설·양중·특수)에 맞는 사진 묶음에서 교시마다
서로 다른 사진을 돌아가며 쓰고, 캡션도 사진에 맞게 바꾼다.
"""
import glob
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EDU = os.path.join(ROOT, 'data', 'edu')

CAP = {
    'assets/edu/ppe.webp': '안전모·보안경·안전화를 착용한 작업자',
    'assets/edu/harness.webp': '안전대를 착용하고 고소 작업을 하는 모습',
    'assets/edu/respirator.webp': '방진마스크를 쓰고 밀착을 확인하는 모습',
    'assets/edu/gasmeter.webp': '휴대용 가스 측정기로 농도를 확인하는 모습',
    'assets/edu/arcflash.webp': '아크 플래시 방호복과 안면보호구를 착용한 작업자',
    'assets/edu/loto.webp': '잠금장치와 표지를 확인하는 정비 작업자',
    'assets/edu/eyewash.webp': '응급 세안 설비에서 눈을 세척하는 모습',
}

SETS = {
    'chem': ['assets/edu/respirator.webp', 'assets/edu/gasmeter.webp', 'assets/edu/ppe.webp', 'assets/edu/eyewash.webp'],
    'machine': ['assets/edu/ppe.webp', 'assets/edu/harness.webp', 'assets/edu/respirator.webp'],
    'power': ['assets/edu/arcflash.webp', 'assets/edu/ppe.webp', 'assets/edu/gasmeter.webp'],
    'construct': ['assets/edu/harness.webp', 'assets/edu/ppe.webp', 'assets/edu/respirator.webp'],
    'lift': ['assets/edu/ppe.webp', 'assets/edu/harness.webp', 'assets/edu/arcflash.webp'],
    'special': ['assets/edu/respirator.webp', 'assets/edu/ppe.webp', 'assets/edu/harness.webp'],
}

JOB_OVERRIDE = {
    'electrical': 'power', 'radiation': 'power', 'asbestos': 'chem', 'confined-space': 'chem',
    'chemical-tank-in': 'chem', 'hazardous-substance': 'chem', 'hot-work': 'chem',
    'gas-welding': 'chem', 'confined-welding': 'chem', 'gas-generator': 'chem',
    'scaffold': 'construct', 'tower-crane-erect': 'construct', 'steel-frame': 'construct',
    'crane': 'lift', 'lift-gondola': 'lift', 'tower-crane-signal': 'lift',
}


def main():
    changed = 0
    for path in sorted(glob.glob(os.path.join(EDU, 'jobs', '*.json'))):
        d = json.load(open(path, encoding='utf-8'))
        jid = d.get('id') or os.path.basename(path)[:-5]
        cat = JOB_OVERRIDE.get(jid) or d.get('cat') or 'special'
        pool = SETS.get(cat, SETS['special'])
        for idx, m in enumerate(d.get('modules', [])):
            slides = m.get('slides') or []
            if len(slides) < 11:
                continue
            ppe = slides[10]
            if ppe.get('kind') != 'ppe':
                continue
            img = pool[idx % len(pool)]
            board = ppe.setdefault('board', {})
            if board.get('image') != img or board.get('caption') != CAP.get(img):
                changed += 1
            board['image'] = img
            board['caption'] = CAP.get(img, '')
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(d, f, ensure_ascii=False, separators=(',', ':'))
    print('ppe images diversified:', changed)


if __name__ == '__main__':
    main()
