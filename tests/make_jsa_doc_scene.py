#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""P0-2 검증용 「가상의 기존 JSA 문서」 이미지 생성기.

실제 회사·사람 정보를 쓰지 않는다 — 전부 가짜 이름·가짜 번호다.
가려야 할 것(회사명·사업장·부서·이름·전화·사번)과 남겨야 할 것
(작업내용·설비·위험요인·안전대책·수치·안전표지)을 한 장에 함께 넣어
가림이 「과잉」이 아닌지까지 한 번에 볼 수 있게 만든다.

사용:  python3 tests/make_jsa_doc_scene.py  (deliverables/p02-doc-mask/ 아래에 만든다)
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

FONT = "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "deliverables", "p02-doc-mask")

# 가짜 값 (실제 인물·회사와 무관)
FAKE = {
    "company": "㈜대한테크",
    "dept": "산업안전팀",
    "site": "대한테크 시화공장",
    "owner": "홍길동",
    "owner_title": "과장",
    "phone": "010-2345-6789",
    "emp": "사번: A1234",
    "approver": "김철수 부장",
    "docno": "문서번호: JSA-2026-1217",
}

ROWS = [
    ("1", "컨베이어 롤러 교체", "회전부 말림(협착)", "전원 차단 후 LOTO 표지 부착"),
    ("2", "집진기 분진 청소", "분진 비산·호흡기 노출", "방진마스크 착용, 국소배기 가동"),
    ("3", "유압 배관 점검", "고압 유압 분사", "잔압 0.8 MPa 확인 후 해체"),
    ("4", "사다리 고소 작업", "추락(2.5 m)", "안전대 착용·작업발판 고정"),
]


def build(path, w=1275, h=1650):
    img = Image.new("RGB", (w, h), "white")
    d = ImageDraw.Draw(img)

    def f(size):
        return ImageFont.truetype(FONT, size)

    m = 60
    d.rectangle([m, m, w - m, h - m], outline="black", width=3)

    d.text((m + 30, m + 26), "위험성평가 실시 결과표 (JSA)", font=f(44), fill="black")
    d.text((m + 30, m + 92), FAKE["company"] + " " + FAKE["dept"], font=f(30), fill="black")
    d.text((m + 30, m + 134), FAKE["site"] + " · " + FAKE["docno"], font=f(26), fill="black")
    d.text((m + 30, m + 176),
           "작업책임자: " + FAKE["owner"] + " " + FAKE["owner_title"] + "    연락처: " + FAKE["phone"],
           font=f(28), fill="black")
    d.text((m + 30, m + 216), FAKE["emp"], font=f(26), fill="black")

    y0 = m + 280
    cols = [70, 230, 300, 300]
    headers = ["순번", "작업내용", "위험요인", "안전대책"]
    x = m + 20
    d.rectangle([x, y0, w - m - 20, y0 + 54], outline="black", width=2)
    cx = x
    for i, hd in enumerate(headers):
        d.text((cx + 12, y0 + 12), hd, font=f(28), fill="black")
        cx += cols[i]
        if i < len(headers) - 1:
            d.line([cx, y0, cx, y0 + 54], fill="black", width=2)
    row_h = 76
    y = y0 + 54
    for r in ROWS:
        d.rectangle([x, y, w - m - 20, y + row_h], outline="black", width=2)
        cx = x
        for i, cell in enumerate(r):
            d.text((cx + 12, y + 20), cell, font=f(27), fill="black")
            cx += cols[i]
            if i < len(r) - 1:
                d.line([cx, y, cx, y + row_h], fill="black", width=2)
        y += row_h

    y += 40
    d.text((m + 30, y), "결재  작성: " + FAKE["owner"] + " " + FAKE["owner_title"] +
           "      검토: " + FAKE["dept"] + "      승인: " + FAKE["approver"], font=f(26), fill="black")
    d.text((m + 30, y + 52), "안전표지 확인: 화기엄금 · 출입금지 · 고압전기  (현장 부착 상태 양호)",
           font=f(26), fill="black")
    img.save(path, "JPEG", quality=88)
    return path


def build_with_face(path, w=1275, h=1650):
    """문서에 사람 사진이 붙은 경우(검토자 사진·현장 사진 첨부) — 문서 속 얼굴도 가려지는지 보기 위한 장면."""
    src = build(path.replace("-face.jpg", ".jpg") if os.path.exists(path.replace("-face.jpg", ".jpg")) else path, w, h)
    img = Image.open(src).convert("RGB")
    face_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "face-grace-600.jpg")
    face = Image.open(face_path).convert("RGB").resize((210, 246), Image.LANCZOS)
    d = ImageDraw.Draw(img)
    box = (w - 60 - 210 - 20, h - 60 - 246 - 20)
    d.rectangle([box[0] - 6, box[1] - 34, box[0] + 210 + 6, box[1] + 246 + 6], outline="black", width=2)
    d.text((box[0], box[1] - 30), "검토자 사진", font=ImageFont.truetype(FONT, 24), fill="black")
    img.paste(face, box)
    img.save(path, "JPEG", quality=88)
    return path


def main():
    os.makedirs(OUT, exist_ok=True)
    p = build(os.path.join(OUT, "test-jsa-document-fake.jpg"))
    print(p)
    print(build_with_face(os.path.join(OUT, "test-jsa-document-face.jpg")))
    # 글자가 없는 「스캔 PDF」 — 페이지를 그림으로만 담는다(스캔 문서 경로 검증용)
    pdf = os.path.join(OUT, "test-jsa-document-scan.pdf")
    Image.open(p).convert("RGB").save(pdf, "PDF", resolution=150)
    print(pdf)


if __name__ == "__main__":
    sys.exit(main())
