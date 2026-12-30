#!/usr/bin/env python3
"""K-HSE 홈 화면 아이콘 생성기 (공식 / 테스트서버 구분용 PNG)

■ 왜 필요한가
   아이폰 "홈 화면에 추가"에서 공식(khsehub.com)과 테스트(hse-hub-*.vercel.app)가
   같은 K 모노그램·같은 이름으로 보여 구분이 안 됐다(사용자 제보 IMG_9859).
   iOS는 apple-touch-icon 이 없으면 theme-color 배경 + 제목 첫 글자로 대신 채운다.

■ 산출물 (assets/app-icons/)
   apple-touch-icon.png        180×180  공식 — 딥네이비/틸 배경 + 호박색 방패·체크
   apple-touch-icon-192.png    192×192
   apple-touch-icon-512.png    512×512
   apple-touch-icon-test.png   180×180  테스트 — 앰버/오렌지 배경 + 네이비 방패·체크(반대 배색)
   apple-touch-icon-test-192.png
   apple-touch-icon-test-512.png

■ 규칙
   · 모서리는 굴리지 않는다(전체 채움). iOS가 자기 마스크로 둥글게 깎는다.
   · 1024 기준으로 그린 뒤 LANCZOS로 줄여 계단을 없앤다.
   · 글꼴을 쓰지 않는다(모양은 전부 도형) — 어느 기계에서나 같은 결과.

사용:  python3 scripts/generate_app_icons.py
"""
import math
import os
from PIL import Image, ImageDraw

BASE = 1024          # 작업 기준 크기
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "app-icons")


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient(size, c0, c1):
    """c0(좌상) → c1(우하) 대각 그라데이션."""
    img = Image.new("RGB", (size, size), c0)
    px = img.load()
    for y in range(size):
        for x in range(size):
            px[x, y] = lerp(c0, c1, (x + y) / (2.0 * (size - 1)))
    return img


def cubic(p0, p1, p2, p3, n=140):
    pts = []
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        pts.append((
            u ** 3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0],
            u ** 3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1],
        ))
    return pts


def arc(cx, cy, r, a0, a1, n=80):
    return [(cx + r * math.cos(a0 + (a1 - a0) * i / n),
             cy + r * math.sin(a0 + (a1 - a0) * i / n)) for i in range(n + 1)]


def shield_polygon(cx, top, w, h):
    """방패: 위는 둥근 사각, 아래는 둥근 뾰족이. (cx, top)은 방패 위쪽 중앙."""
    left, right = cx - w / 2, cx + w / 2
    bottom = top + h
    r = w * 0.10                 # 위 모서리 둥글기
    shoulder = top + h * 0.40    # 곧은 옆면이 끝나는 높이
    pts = []
    pts += [(left, shoulder)]                                        # 좌측 옆면 끝
    pts += arc(left + r, top + r, r, math.pi, math.pi * 1.5)[::-1][::-1]  # 좌상 코너(아래→위)
    pts += [(right - r, top)]                                        # 윗변
    pts += arc(right - r, top + r, r, math.pi * 1.5, math.pi * 2)     # 우상 코너(위→오른쪽)
    pts += [(right, shoulder)]                                        # 우측 옆면
    # 우측 아래 → 아래 뾰족이 (안쪽으로 완만하게 휘는 곡선)
    pts += cubic((right, shoulder), (right, top + h * 0.74), (cx + w * 0.24, bottom - h * 0.035), (cx, bottom))
    pts += cubic((cx, bottom), (cx - w * 0.24, bottom - h * 0.035), (left, top + h * 0.74), (left, shoulder))
    return pts


def thick_line(draw, pts, width, color):
    """둥근 끝·둥근 꺾임 굵은 선."""
    r = width / 2
    for i in range(len(pts) - 1):
        draw.line([pts[i], pts[i + 1]], fill=color, width=int(width))
    for p in pts:
        draw.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=color)


def draw_shield(draw, cx, top, w, h, fill, check, check_w):
    draw.polygon(shield_polygon(cx, top, w, h), fill=fill)
    p1 = (cx - w * 0.205, top + h * 0.395)
    p2 = (cx - w * 0.050, top + h * 0.550)
    p3 = (cx + w * 0.230, top + h * 0.275)
    thick_line(draw, [p1, p2, p3], check_w, check)


def official_icon():
    img = gradient(BASE, (19, 62, 76), (9, 17, 31))       # 짙은 틸 → 딥네이비
    d = ImageDraw.Draw(img)
    draw_shield(d, BASE * 0.5, BASE * 0.185, BASE * 0.545, BASE * 0.625,
                fill=(245, 158, 11),                       # 호박색 방패 (기존 파비콘과 같은 색)
                check=(11, 18, 32),                        # 네이비 체크
                check_w=BASE * 0.052)
    return img


def test_icon():
    img = gradient(BASE, (251, 191, 36), (234, 88, 12))   # 앰버 → 오렌지
    d = ImageDraw.Draw(img)
    draw_shield(d, BASE * 0.5, BASE * 0.195, BASE * 0.520, BASE * 0.610,
                fill=(15, 23, 42),                         # 네이비 방패 (공식과 반대 배색)
                check=(255, 255, 255),                     # 흰 체크
                check_w=BASE * 0.050)
    return img


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    jobs = [
        (official_icon(), "apple-touch-icon"),
        (test_icon(), "apple-touch-icon-test"),
    ]
    for img, stem in jobs:
        for size, suffix in ((180, ""), (192, "-192"), (512, "-512")):
            out = os.path.join(OUT_DIR, f"{stem}{suffix}.png")
            img.resize((size, size), Image.LANCZOS).save(out, "PNG", optimize=True)
            print(f"{out}  {size}x{size}  {os.path.getsize(out)} bytes")


if __name__ == "__main__":
    main()
