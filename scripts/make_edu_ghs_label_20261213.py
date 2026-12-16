#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""한국 GHS 경고표지(6요소) 도안 생성 — 2026-12-13 합성용 (재현 스크립트).

근거
  · 산업안전보건법 제115조(경고표시)
  · 같은 법 시행규칙 제156조·제170조(경고표시의 방법·기재항목)
  · 고용노동부 고시 「화학물질의 분류·표시 및 물질안전보건자료에 관한 기준」
    제6조(작성방법)·제6조의2(기재항목)·제7조(양식 및 규격)·제8조(색상)
    — 바탕은 흰색, 글씨·테두리는 검정, 그림문자는 빨간 테두리 + 검은 그림

그림문자
  UN GHS 공식 도안(Public domain). 저장소 증거 PNG
  `docs/qa-evidence-2026-12-12/pptx_embedded_ghs_20261212-cc0.png`(1600x640)에서
  132x132 정사각으로 잘라 사용한다(도안 출처는 docs/edu-media-credits.md 1장).

사용법
  python3 scripts/make_edu_ghs_label_20261213.py [출력경로]
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT = '/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf'
STRIP = os.path.join(ROOT, 'docs/qa-evidence-2026-12-12/pptx_embedded_ghs_20261212-cc0.png')
X0 = {1: 16, 2: 180, 3: 344, 4: 508, 5: 672, 6: 836, 7: 1000, 8: 1164, 9: 1328}
Y0, SIDE = 120, 132

LABEL = dict(
    product='톨루엔', sub='TOLUENE  ·  CAS No. 108-88-3', picts=(2, 7, 8), signal='위험',
    hazards=('H225 고인화성 액체 및 증기',
             'H304 삼켜서 기도로 유입되면 치명적일 수 있음',
             'H315 피부에 자극을 일으킴',
             'H336 졸음 또는 현기증을 일으킬 수 있음',
             'H361d 태아에 손상을 입을 것으로 의심됨',
             'H373 장기간 또는 반복노출 되면 장기에 손상을 일으킬 수 있음'),
    precs=('P210 열·고온 표면·스파크·화염 등 점화원으로부터 멀리하시오. 금연',
           'P280 보호장갑·보호의·보안경·안면보호구를 착용하시오',
           'P301+P310 삼켰다면 즉시 의료기관의 진찰을 받으시오',
           'P303+P361+P353 피부에 묻으면 오염된 옷을 벗고 물로 씻으시오',
           'P370+P378 화재 시 건조모래·건조분말·이산화탄소로 소화하시오',
           'P403+P235 환기가 잘 되는 곳에 보관하고 저온으로 유지하시오',
           'P501 폐기물 관련 법령에 따라 내용물·용기를 폐기하시오'),
    supplier=('(주)예시화학  |  부산광역시 사하구 낙동대로 123', 'TEL 051-000-0000'),
)


def pict(n, size):
    im = Image.open(STRIP).convert('RGB').crop((X0[n], Y0, X0[n] + SIDE, Y0 + SIDE))
    return im.resize((size, size), Image.LANCZOS)


def text(d, xy, s, size, bold=False, fill=(0, 0, 0), anchor='la'):
    d.text(xy, s, font=ImageFont.truetype(FONT, size), fill=fill, anchor=anchor,
           stroke_width=(max(1, size // 45) if bold else 0), stroke_fill=fill)


def build(W=1200, H=1430, **kw):
    p = dict(LABEL, **kw)
    img = Image.new('RGB', (W, H), (252, 251, 247))
    d = ImageDraw.Draw(img)
    m = 38
    y = 44
    text(d, (W // 2, y), p['product'], 88, bold=True, anchor='ma')
    y += 100
    text(d, (W // 2, y), p['sub'], 34, fill=(60, 60, 60), anchor='ma')
    y += 56
    d.line([m + 14, y, W - m - 14, y], fill=(30, 30, 30), width=3)
    y += 28

    ps = 190
    gap = (W - 2 * m - ps * len(p['picts'])) // max(1, len(p['picts']) - 1)
    x = m
    for n in p['picts']:
        img.paste(pict(n, ps), (x, y))
        x += ps + gap
    y += ps + 28

    text(d, (W // 2, y), p['signal'], 100, bold=True, anchor='ma')
    y += 130
    d.line([m + 14, y, W - m - 14, y], fill=(30, 30, 30), width=3)
    y += 20

    text(d, (m + 14, y), '유해·위험문구', 30, bold=True, fill=(20, 20, 20))
    y += 44
    for h in p['hazards']:
        text(d, (m + 14, y), h, 33, fill=(15, 15, 15))
        y += 45
    y += 10

    text(d, (m + 14, y), '예방조치문구', 30, bold=True, fill=(20, 20, 20))
    y += 42
    for s in p['precs']:
        text(d, (m + 14, y), s, 31, fill=(15, 15, 15))
        y += 41
    y += 18

    # 공급자 정보 박스 — 마지막 줄(TEL)이 아래 테두리에 닿지 않도록 높이 124px,
    # 줄 간격 32px, 아래 여백 14px를 둔다(2026-12-13 지적: TEL 줄이 테두리에 붙음).
    box_h = 124
    d.rectangle([m + 8, y, W - m - 8, y + box_h], outline=(30, 30, 30), width=2)
    text(d, (m + 22, y + 12), '공급자 정보', 26, bold=True, fill=(20, 20, 20))
    text(d, (m + 22, y + 46), p['supplier'][0], 27, fill=(15, 15, 15))
    text(d, (m + 22, y + 80), p['supplier'][1], 27, fill=(15, 15, 15))
    # 박스 아래 여백 확보(최소 30px) — 도안 높이를 넘으면 마지막 여백을 줄인다.
    assert y + box_h <= H - 30, 'label content overflows: box bottom %d > %d' % (y + box_h, H - 30)
    return img


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        ROOT, 'docs/qa-evidence-2026-12-13-ghs/label_ghs_toluene_20261213.png')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    im = build()
    im.save(out)
    print(out, im.size)
