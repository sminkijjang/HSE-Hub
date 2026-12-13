#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""표지 대조용 확대 캡처 — `signs/` 의 사진 크롭을 다시 만든다.

- 사진 크롭 4장: photo_signs_pair(두 표지), photo_sign_instruct(305), photo_sign_prohibit(101),
  photo_sign_estop_plate(비상정지 명판)
- 별표 6 도안 크롭은 `scripts/patch_onb_signs_20261213.py`가 쓰는 PDF에서 같은 방식으로 만든다
  (`statutory_page1.png`는 별표 6 전체 페이지, `statutory_101.png`·`statutory_305.png`는 해당 칸).
- 좌표(원본 픽셀)·배율·크기·SHA-256을 `sign_crops.json`에 적는다.

사용법
  python3 docs/qa-evidence-onboarding-2026-12-13/audit/sign_crops.py --pdf <별표6 PDF>
"""
import argparse
import hashlib
import json
import os

ROOT = '/workspace/tmp/hse-hub-onboarding-pilot'
EVID = os.path.join(ROOT, 'docs/qa-evidence-onboarding-2026-12-13')

CROPS = [
    ('photo_signs_pair', 'assets/edu/onboarding/onb-briefing.webp', (970, 15, 1390, 290), 2),
    ('photo_sign_instruct', 'assets/edu/onboarding/onb-briefing.webp', (985, 25, 1162, 262), 3),
    ('photo_sign_prohibit', 'assets/edu/onboarding/onb-briefing.webp', (1166, 22, 1372, 262), 3),
    ('photo_sign_estop_plate', 'assets/edu/onboarding/onb-estop.webp', (921, 311, 1090, 457), 3),
]


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pdf', required=False, default='')
    a = ap.parse_args()
    from PIL import Image

    out = {'source': 'assets/edu/onboarding/onb-briefing.webp, assets/edu/onboarding/onb-estop.webp',
           'note': '법령 도안과의 육안 대조용 확대 캡처. 좌표는 원본 픽셀, scale은 확대 배율.',
           'crops': {}}
    for name, rel, box, scale in CROPS:
        im = Image.open(os.path.join(ROOT, rel)).convert('RGB')
        c = im.crop(box)
        c = c.resize((c.width * scale, c.height * scale), Image.LANCZOS)
        path = os.path.join(EVID, 'signs', name + '.png')
        c.save(path)
        out['crops'][name] = {'box_in_source': list(box), 'scale': scale, 'size': list(c.size),
                              'bytes': os.path.getsize(path), 'sha256': sha256(path)}
        print('ok', name, c.size)

    if a.pdf and os.path.exists(a.pdf):
        import cv2
        import numpy as np
        import pymupdf
        doc = pymupdf.open(a.pdf)
        page = doc[0]
        page.get_pixmap(dpi=150).save(os.path.join(EVID, 'signs', 'statutory_page1.png'))
        wanted = [('statutory_101', 135.6, 163.1, 191.7, 216.4),
                  ('statutory_305', 202.1, 657.0, 263.1, 718.6)]
        for name, x0, y0, x1, y1 in wanted:
            clip = pymupdf.Rect(x0 - 3, y0 - 3, x1 + 3, y1 + 3)
            pix = page.get_pixmap(dpi=288, clip=clip)
            arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
            bgr = cv2.cvtColor(arr, cv2.COLOR_RGB2BGR) if pix.n == 3 else cv2.cvtColor(arr, cv2.COLOR_RGBA2BGR)
            p = os.path.join(EVID, 'signs', name + '.png')
            cv2.imwrite(p, bgr)
            print('ok', name, pix.width, pix.height)
        out['statutory'] = {
            'source': '국가법령정보센터 별표·서식 — 산업안전보건법 시행규칙 별표 6 (시행 2026.12.8, 고용노동부령 제490호)',
            'download': 'https://www.law.go.kr/LSW/flDownload.do?flSeq=172344541&bylClsCd=110201',
            'render': 'PyMuPDF 288dpi crop (101·305 칸), 150dpi 전체 페이지',
            'files': {n: {'bytes': os.path.getsize(os.path.join(EVID, 'signs', n + '.png')),
                          'sha256': sha256(os.path.join(EVID, 'signs', n + '.png'))}
                      for n in ('statutory_page1', 'statutory_101', 'statutory_305')}}
    with open(os.path.join(EVID, 'signs', 'sign_crops.json'), 'w', encoding='utf-8') as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1)
    print('wrote sign_crops.json')


if __name__ == '__main__':
    main()
