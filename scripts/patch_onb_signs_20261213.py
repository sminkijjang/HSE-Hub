#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""4장 TBM 사진(onb-briefing.webp) 속 안전보건표지 그림을 시행규칙 별표 6 법정 도안으로 교정한다.

무엇을 하나
  · 오른쪽 `출입금지(101)` 표지: 빨간 원·사선은 사진 그대로 두고, 안쪽 그림만
    걷는 사람(102 보행금지 도안) → 별표 6 101 도안의 **위로 향하는 검은 화살표**로 바꾼다.
    화살표 비율(너비·높이·머리 폭·기둥 폭)은 별표 6 PDF 101 도안 픽셀에서 잰 값이다.
  · 왼쪽 `안전모 착용(305)` 표지: 별표 6 305 도안(파란 원 · 흰 안전모 · 턱끈 없는 머리 윤곽)을
    윤곽 벡터화(대칭 보정·굵기 보정)해 그 도안으로 바꾼다. 사진 속 그림에 있던 턱끈 밴드는 없어진다.
  · 인물·구도·배경·조명·화질은 건드리지 않는다. 두 표지 원 안쪽만 다시 칠한다.

왜 이 방식인가
  · 생성형 이미지 편집(images --edit)은 인물·구도까지 다시 그려 "나머지는 그대로" 요건을 깬다(실측).
  · 사진에서 두 표지 원의 타원을 픽셀에서 재고, 별표 6 도안을 같은 타원에 맞춰 넣는다.
    바탕 흰색·파란색은 사진의 국소 조명을 인페인팅해 채워 이물감을 줄인다.

주의
  이 스크립트는 **현재 자산**을 원본으로 삼아 다시 칠한다. 이미 교정된 자산에 또 돌리면
  원본 사진이 아니라 교정본을 기준으로 삼게 되므로, 다시 만들 때는 먼저
  `git checkout -- assets/edu/onboarding/onb-briefing.webp`로 원본을 되돌린 뒤 실행한다.

사용법
  python3 scripts/patch_onb_signs_20261213.py --check                 # 측정값만
  python3 scripts/patch_onb_signs_20261213.py --pdf <별표6.pdf>       # 자산 교체
  python3 scripts/patch_onb_signs_20261213.py --pdf <별표6.pdf> --dry-run   # tmp_signs_dryrun.png
"""
import argparse
import os
import sys

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSET = os.path.join(ROOT, 'assets', 'edu', 'onboarding', 'onb-briefing.webp')

# --- 사진에서 측정한 두 표지 원(타원) -----------------------------------------
# 305: 파란 원 bbox(1018..1148, 52..196) → 중심·반지름
# 101: 빨간 원 bbox(1194..1345, 37..196) → 중심·반지름
SIGN_305 = dict(center=(1083.0, 124.0), semi=(65.5, 72.5))
SIGN_101 = dict(center=(1269.5, 116.5), semi=(76.0, 80.0), ring=17.0)

# --- 별표 6 101 도안 화살표 비율(표지 바깥 지름 d 기준, 288dpi 렌더 픽셀 측정) -----
ARROW = dict(width=0.213, height=0.559, head_w=0.190, head_h=0.118, shaft_w=0.118)
RHO = 400        # 디자인 좌표에서 표지 바깥 반지름(px)
CANVAS = 1024    # 디자인 캔버스


# ---------------------------------------------------------------- 101 화살표
def arrow_design():
    """별표 6 101 도안의 화살표(흰 바탕 위 검은 화살표)를 디자인 좌표 알파로."""
    import cv2
    d = 2 * RHO
    hw = ARROW['head_w'] * d / 2
    sw = ARROW['shaft_w'] * d / 2
    hh = ARROW['height'] * d / 2
    hy = ARROW['head_h'] * d
    cx = cy = CANVAS / 2
    top = cy - hh
    pts = np.array([[cx, top], [cx + hw, top + hy], [cx + sw, top + hy], [cx + sw, cy + hh],
                    [cx - sw, cy + hh], [cx - sw, top + hy], [cx - hw, top + hy]], np.float64)
    mask = np.zeros((CANVAS, CANVAS), np.uint8)
    cv2.fillPoly(mask, [np.round(pts).astype(np.int32)], 255, cv2.LINE_AA)
    alpha = cv2.GaussianBlur(mask.astype(np.float32) / 255.0, (0, 0), 1.2)
    return alpha


# ---------------------------------------------------------------- 305 안전모
def _smooth_closed(c, k):
    p = c.reshape(-1, 2).astype(np.float32)
    n = len(p)
    if n <= 3 * k:
        k = max(1, n // 4)
    pad = np.vstack([p[-k:], p, p[:k]])
    ker = np.ones(2 * k + 1) / (2 * k + 1)
    sx = np.convolve(pad[:, 0], ker, 'same')[k:k + n]
    sy = np.convolve(pad[:, 1], ker, 'same')[k:k + n]
    return np.stack([sx, sy], 1)


def official_305_alpha(pdf_path, stroke_px=2.5, verbose=False):
    """별표 6 PDF에서 305 도안을 읽어, 흰 그림(안전모+머리 윤곽) 알파를 만든다.

    별표 6 도안은 저해상도 스캔이라 ①4배 확대, ②좌우 대칭 보정, ③윤곽선 굵기 보정(사진 인쇄 굵기)을
    거친 뒤 디자인 좌표(반지름 RHO)로 옮긴다. 도안의 형태 자체는 바꾸지 않는다.
    """
    import cv2
    import pymupdf
    doc = pymupdf.open(pdf_path)
    page = doc[0]
    row = []
    for img in page.get_images(full=True):
        rects = page.get_image_rects(img[0])
        if rects and 650 < rects[0].y0 < 680:
            row.append((rects[0].x0, rects[0]))
    row.sort(key=lambda t: t[0])
    rect = row[2][1]                                   # 303·304·305·… 줄의 3번째 = 305
    clip = pymupdf.Rect(rect.x0 - 2, rect.y0 - 2, rect.x1 + 2, rect.y1 + 2)
    dpi = int(round(72 * (269.0 / (clip.x1 - clip.x0))))
    pix = page.get_pixmap(dpi=dpi, clip=clip)
    arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
    rgb = cv2.cvtColor(arr, cv2.COLOR_RGB2BGR) if pix.n == 3 else cv2.cvtColor(arr, cv2.COLOR_RGBA2BGR)
    b, g, r = [rgb[:, :, i].astype(float) for i in range(3)]      # BGR 순서
    blue = ((b > 100) & (b - r > 60) & (b - g > 30)).astype(np.uint8)
    ys, xs = np.nonzero(blue)
    cx, cy = (xs.min() + xs.max()) / 2.0, (ys.min() + ys.max()) / 2.0
    R = (xs.max() - xs.min() + ys.max() - ys.min()) / 4.0
    if verbose:
        print('  별표6 305: 중심 (%.1f, %.1f) 반지름 %.1f' % (cx, cy, R))

    Y, X = np.mgrid[0:rgb.shape[0], 0:rgb.shape[1]]
    rr = np.sqrt((X - cx) ** 2 + (Y - cy) ** 2) / R
    white = ((r > 120) & (g > 140)).astype(np.float32)
    white[rr > 0.955] = 0
    SF = 4
    up = cv2.resize(white, (rgb.shape[1] * SF, rgb.shape[0] * SF), interpolation=cv2.INTER_CUBIC)
    m = (up > 0.45).astype(np.uint8)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((11, 11), np.uint8))
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    ys, xs = np.nonzero(m)
    ax = (xs.min() + xs.max()) / 2.0
    left = m[:, :int(ax)]
    mirror = cv2.flip(left, 1)
    sym = np.zeros_like(m)
    sym[:, :int(ax)] = left
    seg = sym[:, int(ax):int(ax) + mirror.shape[1]]
    sym[:, int(ax):int(ax) + mirror.shape[1]] = np.maximum(seg, mirror[:, :seg.shape[1]])

    cnts, hier = cv2.findContours(sym, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    h = hier[0]
    s = RHO / (R * SF)                                  # 4배 확대 좌표 → 디자인 좌표
    BW = BH = 2048                                      # 2배 슈퍼샘플
    can = np.zeros((BH, BW), np.uint8)
    ox = CANVAS / 2 - ax * s
    oy = CANVAS / 2 - ((ys.min() + ys.max()) / 2.0) * s
    for i in sorted(range(len(cnts)), key=lambda i: (h[i][3] != -1, -cv2.contourArea(cnts[i]))):
        if cv2.contourArea(cnts[i]) <= 100:
            continue
        if h[i][3] != -1 and cv2.contourArea(cnts[i]) < 5000:
            continue                                  # 작은 구멍(인쇄 잡티)은 메우지 않고 흰색으로 둔다
        p = _smooth_closed(cnts[i], 25) * s * 2
        p[:, 0] += ox * 2
        p[:, 1] += oy * 2
        cv2.fillPoly(can, [np.round(p).astype(np.int32)], 0 if h[i][3] != -1 else 255, cv2.LINE_AA)
    k = int(round(stroke_px * 2)) + 1
    can = cv2.dilate(can, np.ones((k, k), np.uint8))
    sm = cv2.resize(can, (CANVAS, CANVAS), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
    sm = cv2.GaussianBlur(sm, (0, 0), 3.5)              # 인쇄물 스캔의 미세한 들쭉날쭉 제거
    alpha = np.clip((sm - 0.46) / 0.16, 0, 1)
    alpha = cv2.GaussianBlur(alpha, (0, 0), 0.8)
    if verbose:
        ys, xs = np.nonzero(alpha > 0.5)
        print('  도안 알파 bbox', xs.min(), xs.max(), ys.min(), ys.max(),
              '면적비 %.3f' % (alpha.mean()))
    return alpha


# ---------------------------------------------------------------- 공통
def design_to_target(center, semi):
    """디자인 좌표(중심 CANVAS/2, 반지름 RHO) → 사진 좌표 아핀(회전 없음)."""
    A = np.diag([semi[0] / RHO, semi[1] / RHO]).astype(np.float64)
    t = np.array(center, np.float64) - A @ np.array([CANVAS / 2.0, CANVAS / 2.0])
    return np.hstack([A, t.reshape(2, 1)])


def _fill_bg(crop, mask, sigma=9.0):
    """mask 자리를 주변 색으로 채운다. 마스크 무시 블러(정규화 컨벌루션)로 조명 기울기만 남긴다."""
    import cv2
    valid = (~mask).astype(np.float32)
    num = cv2.GaussianBlur(crop.astype(np.float32) * valid[:, :, None], (0, 0), sigma)
    den = cv2.GaussianBlur(valid, (0, 0), sigma)[:, :, None]
    den = np.maximum(den, 1e-3)
    field = num / den
    # 마스크 안쪽에서 주변색이 없는 곳은 전체 평균으로
    bad = (den[:, :, 0] < 0.05)
    mean = (crop.reshape(-1, 3)[(~mask).ravel()]).mean(axis=0)
    field[bad] = mean
    return field


def color_fields(rgb, sign, kind, pad=1.10):
    """표지 원 안쪽의 바탕(흰색/파랑)과 그림 색의 국소 조명을 추정한다."""
    import cv2
    a, b = sign['semi']
    h = int(2 * b * pad) + 6
    w = int(2 * a * pad) + 6
    x0 = int(round(sign['center'][0] - w / 2)); y0 = int(round(sign['center'][1] - h / 2))
    crop = rgb[y0:y0 + h, x0:x0 + w].astype(np.uint8)
    r, g, bl = [crop[:, :, i].astype(int) for i in range(3)]
    blue = ((bl > 70) & (bl - r > 40) & (bl - g > 20)).astype(np.uint8)
    whiteish = ((r > 150) & (g > 150) & (bl > 150)).astype(np.uint8)
    dark = ((r < 100) & (g < 100) & (bl < 100)).astype(np.uint8)
    k3, k5 = np.ones((3, 3), np.uint8), np.ones((5, 5), np.uint8)
    reddish = ((r - g > 25) & (r > 90)).astype(np.uint8)
    if kind == '101':
        fig = cv2.dilate(np.maximum(dark, reddish), k5).astype(bool)   # 검은 그림 + 빨간 원·사선 자리
    else:
        fig = cv2.dilate(cv2.morphologyEx(whiteish, cv2.MORPH_CLOSE, k5), k3).astype(bool)
    bg = _fill_bg(crop, fig)
    fg = None
    if kind == '305':
        fg = _fill_bg(crop, cv2.dilate(blue, k3).astype(bool))
    return (x0, y0), bg.astype(np.float32), (None if fg is None else fg.astype(np.float32))


def sign_region(rgb, kind, new_alpha=None, grow=7, feather=0.9):
    """다시 칠할 면을 정한다: 표지 안쪽 중 '옛 그림 + 새 그림' 주변만.

    표지 원판·고리 가장자리와 바탕은 건드리지 않아 사진 질감과 경계가 그대로 남는다.
    """
    import cv2
    r, g, b = [rgb[:, :, i].astype(int) for i in range(3)]
    if kind == '101':
        red = ((r > 105) & (r - g > 40) & (r - b > 40)).astype(np.uint8)
        red_closed = cv2.morphologyEx(red, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
        filled = fill_holes(red_closed)
        Y, X = np.mgrid[0:rgb.shape[0], 0:rgb.shape[1]]
        s = SIGN_101
        rr = np.sqrt(((X - s['center'][0]) / s['semi'][0]) ** 2 + ((Y - s['center'][1]) / s['semi'][1]) ** 2)
        base = ((filled > 0) & (rr < 0.76)).astype(np.uint8)      # 고리 안쪽만(고리·가장자리 보존)
        old = ((r < 100) & (g < 100) & (b < 100)).astype(np.uint8)
    else:
        blue = ((b > 70) & (b - r > 40) & (b - g > 20)).astype(np.uint8)
        blue = cv2.morphologyEx(blue, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
        base = cv2.erode(fill_holes(blue), np.ones((3, 3), np.uint8))
        old = ((r > 150) & (g > 150) & (b > 150)).astype(np.uint8)
    k = np.ones((2 * grow + 1, 2 * grow + 1), np.uint8)
    near = cv2.dilate(old, k)
    if new_alpha is not None:
        near = np.maximum(near, cv2.dilate((new_alpha > 0.15).astype(np.uint8), k))
    region = ((base > 0) & (near > 0)).astype(np.float32)
    return cv2.GaussianBlur(region, (0, 0), feather)


def fill_holes(m):
    """마스크가 만드는 둘레의 '안쪽'을 채운다(둘레에 틈이 있어도 되도록 볼록껍질 사용)."""
    import cv2
    cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not cnts:
        return m
    pts = np.vstack(cnts)
    hull = cv2.convexHull(pts)
    out = np.zeros_like(m)
    cv2.fillPoly(out, [hull], 1)
    return cv2.bitwise_or(m, out)


def patch(rgb, design_alpha, sign, kind, region=None, tones=None):
    """design_alpha(반지름 RHO)를 사진의 표지 원 안쪽(region)에만 합성한다."""
    import cv2
    M = design_to_target(sign['center'], sign['semi'])
    A = cv2.warpAffine(design_alpha, M, (rgb.shape[1], rgb.shape[0]), flags=cv2.INTER_LINEAR)
    out = rgb.astype(np.float32).copy()
    (x0, y0), bg_field, fg_field = color_fields(rgb, sign, kind)
    if region is None:
        region = sign_region(rgb, kind)
    sel = region > 0.01
    ys, xs = np.nonzero(sel)
    yy = ys - y0; xx = xs - x0
    ok = (yy >= 0) & (yy < bg_field.shape[0]) & (xx >= 0) & (xx < bg_field.shape[1])
    ys, xs, yy, xx = ys[ok], xs[ok], yy[ok], xx[ok]
    bgv = bg_field[yy, xx]
    al = A[ys, xs][:, None]
    if kind == '305':
        comp = al * fg_field[yy, xx] + (1 - al) * bgv
    else:
        black = np.array(tones['black'], np.float32)[None, :]
        comp = al * black + (1 - al) * bgv
    w = region[ys, xs][:, None]
    out[ys, xs] = w * comp + (1 - w) * rgb[ys, xs]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--pdf', default=os.environ.get('BYL6_PDF', ''))
    ap.add_argument('--out', default='tmp_signs_dryrun.png')
    a = ap.parse_args()
    import cv2
    from PIL import Image

    rgb = np.array(Image.open(ASSET).convert('RGB'))
    if a.check:
        print('asset', rgb.shape)
        print('305', SIGN_305)
        print('101', SIGN_101)
        print('arrow', ARROW)
        return 0
    if not a.pdf or not os.path.exists(a.pdf):
        print('별표 6 PDF 경로가 필요합니다: --pdf', file=sys.stderr)
        return 2

    d305 = official_305_alpha(a.pdf, verbose=True)
    d101 = arrow_design()

    r, g, b = [rgb[:, :, i].astype(int) for i in range(3)]
    dark = (r < 90) & (g < 90) & (b < 90)
    sample = dark[60:190, 1210:1330]
    black = np.median(rgb[60:190, 1210:1330][sample], axis=0)
    print('검은 그림 색(사진)', black)

    reg101 = sign_region(rgb, '101', new_alpha=cv2.warpAffine(
        d101, design_to_target(SIGN_101['center'], SIGN_101['semi']), (rgb.shape[1], rgb.shape[0])))
    reg305 = sign_region(rgb, '305', new_alpha=cv2.warpAffine(
        d305, design_to_target(SIGN_305['center'], SIGN_305['semi']), (rgb.shape[1], rgb.shape[0])))
    out = patch(rgb, d101, SIGN_101, '101', region=reg101, tones={'black': black})
    # 빨간 원·사선은 사진 것 그대로 되살린다(안티에일리어싱 포함 소프트 알파)
    redness_raw = (np.clip((r - np.maximum(g, b) - 25) / 40.0, 0, 1).astype(np.float32)) * (r > 125)
    redness = cv2.GaussianBlur(redness_raw, (0, 0), 0.7)
    sel_r = redness > 0.02
    out[sel_r] = (out[sel_r] * (1 - redness[sel_r, None]) + rgb[sel_r] * redness[sel_r, None])

    # 화살표가 아닌 자리에 남은 옛 그림(걷는 사람) 잔여물을 바탕색으로 정리
    M = design_to_target(SIGN_101['center'], SIGN_101['semi'])
    A101 = cv2.warpAffine(d101, M, (rgb.shape[1], rgb.shape[0]))
    (x0, y0), bg101, _ = color_fields(rgb, SIGN_101, '101')
    ys, xs = np.mgrid[0:out.shape[0], 0:out.shape[1]]
    inx = (reg101 > 0.5)
    dark_leftover = inx & (A101 < 0.12) & (out.max(axis=2) < 130)
    yy = ys[dark_leftover] - y0; xx = xs[dark_leftover] - x0
    ok = (yy >= 0) & (yy < bg101.shape[0]) & (xx >= 0) & (xx < bg101.shape[1])
    ys_l, xs_l = ys[dark_leftover][ok], xs[dark_leftover][ok]
    out[ys_l, xs_l] = bg101[yy[ok], xx[ok]]
    # 화살표 바로 옆에 남은 사선 그림자·옛 그림 잔여(짙은 얼룩) 한 번 더 정리
    near_arrow = cv2.dilate((A101 > 0.05).astype(np.uint8), np.ones((7, 7), np.uint8))
    speck = (near_arrow > 0) & (A101 < 0.10) & (reg101 > 0.5) & (out.max(axis=2) < 150) & (redness_raw < 0.35)
    yy = ys[speck] - y0; xx = xs[speck] - x0
    ok = (yy >= 0) & (yy < bg101.shape[0]) & (xx >= 0) & (xx < bg101.shape[1])
    out[ys[speck][ok], xs[speck][ok]] = bg101[yy[ok], xx[ok]]

    # 표지 안쪽에 남은 옅은 잔여물(옛 그림 그림자·신발 자국) 정리 — 화살표·빨간 원·사선은 유지
    rr101 = np.sqrt(((xs - SIGN_101['center'][0]) / SIGN_101['semi'][0]) ** 2 +
                    ((ys - SIGN_101['center'][1]) / SIGN_101['semi'][1]) ** 2)
    ghost = (rr101 < 0.86) & (A101 < 0.02) & (redness_raw < 0.05) & (out.max(axis=2) < 188)
    yy = ys[ghost] - y0; xx = xs[ghost] - x0
    ok = (yy >= 0) & (yy < bg101.shape[0]) & (xx >= 0) & (xx < bg101.shape[1])
    out[ys[ghost][ok], xs[ghost][ok]] = bg101[yy[ok], xx[ok]]

    out = patch(out, d305, SIGN_305, '305', region=reg305)

    blur = cv2.GaussianBlur(out, (0, 0), 0.45)
    noise = np.random.default_rng(20261213).normal(0, 2.0, out.shape[:2])[:, :, None]
    out = np.clip(blur + noise, 0, 255)

    sel = cv2.dilate(((reg101 > 0.01) | (reg305 > 0.01)).astype(np.uint8),
                     np.ones((5, 5), np.uint8)).astype(bool)
    final = rgb.copy()
    final[sel] = out[sel].astype(np.uint8)

    if a.dry_run:
        Image.fromarray(final).save(a.out)
        print('saved', a.out)
        return 0
    Image.fromarray(final).save(ASSET, format='WEBP', quality=92, method=6)
    print('written', ASSET, os.path.getsize(ASSET))
    return 0


if __name__ == '__main__':
    sys.exit(main())
