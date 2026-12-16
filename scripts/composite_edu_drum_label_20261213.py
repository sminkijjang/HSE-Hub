# -*- coding: utf-8 -*-
"""교육 장면 드럼 라벨 합성 — 원통 투영 + 장면 명암 + 종이 질감 (2026-12-13).

`assets/edu/ghslabel.webp`(공개 사진)와 `assets/edu/msds.webp`(교육용 장면)의
드럼 라벨을 한국 GHS 경고표지 6요소로 다시 만들 때 쓴 재현 스크립트입니다.
생성형 이미지 편집을 쓰지 않고, 표지 도안(`make_edu_ghs_label_20261213.py`)을
원통 곡면에 역매핑해 얹습니다 — 한글·그림문자는 원본 그대로입니다.

계산
  · 원통: 화면 x = xc + R·sinθ → 각도 θ로 라벨 좌표를 역매핑.
          수평 압축 cosθ, 원근(1/Z)에 의한 세로 축소, 수평선의 상하 휘어짐.
  · 명암: 라벨이 놓일 자리의 드럼 휘도장(라벨 중심=1) + 장면 색 반사 18%.
  · 종이: 바탕 밝기, 저주파 들뜸, 가장자리 눌림, 종이 두께 1px, 접촉 그림자.

사용법
  python3 scripts/composite_edu_drum_label_20261213.py \
      --source <원본 사진 경로> --msds-before <수정 전 msds.webp> --out-dir <출력 폴더>
  원본 사진은 저장소에 커밋하지 않았습니다(6MB). 다운로드 주소·라이선스는
  docs/edu-photo-sources-2026-12-12.json 의 ghslabel 항목(page·direct)을 보세요.
  수정 전 msds.webp 는 `git show 19a4234:assets/edu/msds.webp` 로 꺼낼 수 있습니다.
"""
import argparse
import os
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import make_edu_ghs_label_20261213 as gen  # noqa: E402

FONT = '/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf'
SRC = ''                 # --source
CROP = (4313, 1120, 5700, 1900)
WORK_W = 1440

rng = np.random.default_rng(20261213)


# ------------------------------------------------------------------ helpers
def bilinear(a, X, Y):
    H, W = a.shape[:2]
    X = np.clip(X, 0, W - 1.001)
    Y = np.clip(Y, 0, H - 1.001)
    x0 = X.astype(np.int32)
    y0 = Y.astype(np.int32)
    fx = (X - x0).astype(np.float32)
    fy = (Y - y0).astype(np.float32)
    if a.ndim == 3:
        fx, fy = fx[..., None], fy[..., None]
    x1 = np.minimum(x0 + 1, W - 1)
    y1 = np.minimum(y0 + 1, H - 1)
    return (a[y0, x0] * (1 - fx) * (1 - fy) + a[y0, x1] * fx * (1 - fy)
            + a[y1, x0] * (1 - fx) * fy + a[y1, x1] * fx * fy)


def gauss(a, r):
    if r <= 0:
        return a
    return cv2.GaussianBlur(a.astype(np.float32), (0, 0), float(r))


def smooth_noise(h, w, scales=(2, 4, 8, 16, 32, 64), seed=0):
    r = np.random.default_rng(seed)
    out = np.zeros((h, w), np.float32)
    for s in scales:
        small = r.normal(0, 1, (max(2, h // s), max(2, w // s))).astype(np.float32)
        up = cv2.resize(small, (w, h), interpolation=cv2.INTER_CUBIC)
        out += up * (1.0 / s ** 0.4)
    out -= out.mean()
    out /= (out.std() + 1e-6)
    return out


def inpaint_field(img, mask, scale=12, iters=260, seed=7):
    """마스크 안을 저해상도 확산으로 메워 부드러운 조명장(조명장은 저주파)을 만든다."""
    h, w = mask.shape
    sw, sh = max(12, w // scale), max(12, h // scale)
    small = cv2.resize(np.array(img.convert('RGB')), (sw, sh), interpolation=cv2.INTER_AREA).astype(np.float32)
    m = cv2.resize(mask, (sw, sh), interpolation=cv2.INTER_AREA) > 0.25
    known = ~m
    if known.sum() == 0:
        known[:] = True
    fill = small.copy()
    fill[m] = small[known].mean(0)
    for _ in range(iters):
        fill = gauss(fill, 1.1)
        fill[known] = small[known]
    up = cv2.resize(fill, (w, h), interpolation=cv2.INTER_CUBIC)
    return up.astype(np.float32)


def vertical_fill(img, box, pad=8, seed=1):
    """드럼 원통은 세로로 거의 균일 → 위·아래 경계색을 세로 보간해 메운다.

    경계색의 잡음을 없애려 가로로 먼저 평균(원통 표면은 가로로 매끈), 세로 이음선을 없앤다.
    """
    a = np.array(img).astype(np.float32)
    x0, y0, x1, y1 = box
    h, w, _ = a.shape
    x0, y0 = max(0, x0), max(0, y0)
    x1, y1 = min(w, x1), min(h, y1)
    top = a[y0 - pad:y0, x0:x1].mean(0)
    bot = a[y1:y1 + pad, x0:x1].mean(0)
    top = gauss(top[None, :, :], 6)[0]
    bot = gauss(bot[None, :, :], 6)[0]
    hh = y1 - y0
    t = np.linspace(0, 1, hh)[:, None, None]
    patch = top[None, :, :] * (1 - t) + bot[None, :, :] * t
    r = np.random.default_rng(seed)
    patch += r.normal(0, 1.8, patch.shape)
    out = a.copy()
    out[y0:y1, x0:x1] = patch
    return Image.fromarray(out.clip(0, 255).astype(np.uint8))


def cylinder_warp(label, box, xc, R, bow=0.0, D=2600.0, vshrink=0.45):
    """라벨을 원통 위에 붙인 것처럼 역매핑한다.

    x = xc + R·sinθ  (원통 축에서 잰 수평각)
    수평 압축은 cosθ, 세로 축소·상승은 원근(1/Z)에서 온다.
    box=(x0,y0,x1,y1)는 화면 위 라벨의 외곽(원통에 감긴 뒤의 경계).
    반환: (RGB, alpha, (left, top)) — 감긴 뒤 실제 외곽이 box보다 위로 솟을 수 있어
    여유 있게 만든 캔버스와 그 오프셋을 돌려준다.
    """
    x0, y0, x1, y1 = box
    W = int(round(x1 - x0))
    th0 = np.arcsin(np.clip((x0 - xc) / R, -1, 1))
    th1 = np.arcsin(np.clip((x1 - xc) / R, -1, 1))
    xs = np.arange(x0, x1, dtype=np.float32)
    th = np.arcsin(np.clip((xs - xc) / R, -1, 1))
    if abs(th1 - th0) < 1e-6:
        th1 = th0 + 1e-3
    u = (th - th0) / (th1 - th0)
    scale = 1.0 / (1.0 + R * (1 - np.cos(th)) / D)
    sc_c = 1.0 / (1.0 + R * (1 - np.cos(0.5 * (th0 + th1))) / D)
    yc = 0.5 * (y0 + y1)
    H0 = float(y1 - y0)
    shift = bow * (1 - np.cos(th))
    hh = H0 * (1 - vshrink * (1 - scale / sc_c))
    ytop = yc - shift - hh / 2
    ybot = yc - shift + hh / 2
    top_px = int(np.floor(min(ytop.min(), y0))) - 2
    bot_px = int(np.ceil(max(ybot.max(), y1))) + 2
    H = bot_px - top_px
    yy = np.arange(top_px, bot_px, dtype=np.float32)[:, None]
    v = (yy - ytop[None, :]) / np.maximum(1e-6, (ybot - ytop)[None, :])
    lab = np.array(label.convert('RGB'), dtype=np.float32)
    Lh, Lw = lab.shape[:2]
    U = u[None, :] * (Lw - 1)
    V = np.clip(v, 0, 1) * (Lh - 1)
    out = bilinear(lab, np.broadcast_to(U, V.shape), V)
    inside = (v >= 0) & (v <= 1)
    return out, inside.astype(np.float32), (int(x0), int(top_px))


def paper_texture(h, w, seed=3, amp=3.0):
    n = smooth_noise(h, w, scales=(3, 6, 12, 24, 48), seed=seed)
    fib = smooth_noise(h, w, scales=(2, 3), seed=seed + 1)
    return 1.0 + (amp * n + 1.2 * fib) / 255.0


def rounded_alpha(h, w, r=4):
    m = Image.new('L', (w, h), 0)
    d = ImageDraw.Draw(m)
    d.rounded_rectangle([0, 0, w - 1, h - 1], radius=r, fill=255)
    return np.array(m, dtype=np.float32) / 255.0


# ------------------------------------------------------------- ghslabel
def build_ghslabel(out_png, out_webp):
    src = Image.open(SRC).convert('RGB').crop(CROP)
    W = WORK_W
    H = int(round(W * (CROP[3] - CROP[1]) / (CROP[2] - CROP[0])))
    src = src.resize((W, H), Image.LANCZOS)

    # 옛 표지 — 미국 DOT 마름모(사각 범위), 미국 폐기물 라벨(노란색+빨간 테두리 색 마스크)
    mask = np.zeros((H, W), np.float32)
    mask[96:640, 246:660] = 1.0
    af = np.array(src, dtype=np.int32)
    R, G, B = af[..., 0], af[..., 1], af[..., 2]
    yellow = (R > 100) & (G > 85) & (B < 95) & ((R - B) > 45)
    red = (R > 115) & (G < 80) & (B < 80) & ((R - G) > 55)
    waste = (yellow | red) & (np.arange(W)[None, :] < 140)
    waste[(R < 115) & (G < 95)] = False                 # 장갑(어두운 갈색)은 제외
    waste = cv2.dilate(waste.astype(np.uint8), np.ones((7, 7), np.uint8)).astype(np.float32)
    mask = np.maximum(mask * (1 - waste), waste)

    field = inpaint_field(src, mask, scale=5, iters=650)
    field = gauss(field, 2.0)
    m = Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(8))
    m = np.array(m, dtype=np.float32)[..., None] / 255.0
    a = np.array(src, dtype=np.float32)
    a = a * (1 - m) + field * m
    a += rng.normal(0, 1.8, a.shape) * m
    base = Image.fromarray(a.clip(0, 255).astype(np.uint8))

    # 드럼 표면의 매끈한 명암(라벨이 놓일 자리)
    L = np.array(base.convert('L'), dtype=np.float32)
    Lb = gauss(L, 26)

    box = (244, 80, 722, 626)
    lab = gen.build()
    warped, alpha, (x0, y0) = cylinder_warp(lab, box, xc=165.0, R=735.0, bow=15.0,
                                            D=2600.0, vshrink=0.5)
    hh, ww = warped.shape[:2]

    paper = warped.copy()
    paper *= paper_texture(hh, ww, seed=21, amp=2.4)[..., None]

    yy, xx = np.mgrid[0:hh, 0:ww]
    sx = np.clip((xx + x0).astype(np.float32), 0, W - 1)
    sy = np.clip((yy + y0).astype(np.float32), 0, H - 1)
    Lmap = bilinear(Lb, sx, sy)
    rel = Lmap / max(1e-3, float(Lmap[int(hh * .5), int(ww * .5)]))
    colb = gauss(np.array(base, dtype=np.float32), 26)
    ccol = colb[int(y0 + hh / 2), int(x0 + ww / 2)]
    tint = bilinear(colb, sx, sy) / np.maximum(1e-3, ccol)
    shade = 0.82 * rel[..., None] + 0.18 * tint
    shade = np.clip(shade, 0.74, 1.10)

    out = paper * shade * 0.87

    # 광택(오른쪽 하이라이트 쪽에서 종이가 살짝 반사)
    spec = np.clip((rel - 0.995) / 0.10, 0, 1) ** 2
    out += 14.0 * spec[..., None] * np.array([1.0, 0.99, 0.95])[None, None, :]

    # 종이 두께: 오른쪽·위 가장자리 안쪽 1px 밝은 선
    inner = np.clip(alpha - np.roll(np.roll(alpha, 1, 0), 1, 1), 0, 1)
    out += 8.0 * inner[..., None] * np.array([1.0, 1.0, 0.97])[None, None, :]

    # 종이가 완전히 밀착되지 않은 미세한 들뜸(저주파 요철) — 스티커가 아니라 종이로 보이게
    wr = smooth_noise(hh, ww, scales=(48, 96, 192), seed=33)
    out *= (1.0 + 0.009 * wr)[..., None]
    # 가장자리 안쪽 2px는 살짝 눌린 명암(접착부 음영)
    a_in = cv2.erode(alpha, np.ones((3, 3), np.float32))
    rim = np.clip(alpha - a_in, 0, 1)
    out *= (1.0 - 0.035 * rim)[..., None]

    rgba = np.dstack([out, alpha * 255.0]).clip(0, 255).astype(np.uint8)
    lab_img = Image.fromarray(rgba, 'RGBA')

    # 접촉 그림자(빛은 오른쪽 → 왼쪽·아래로 짧게)
    sh = Image.fromarray((alpha * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2.6))
    sh_rgba = Image.new('RGBA', sh.size, (14, 26, 46, 0))
    sh_rgba.putalpha(sh.point(lambda v: int(v * 0.42)))

    canvas = base.convert('RGBA')
    canvas.alpha_composite(sh_rgba, (x0 - 2, y0 + 2))
    canvas.alpha_composite(lab_img, (x0, y0))

    rgb = canvas.convert('RGB').filter(ImageFilter.GaussianBlur(0.5))
    arr = np.array(rgb, dtype=np.float32)
    arr += rng.normal(0, 2.0, arr.shape)
    rgb = Image.fromarray(arr.clip(0, 255).astype(np.uint8))
    rgb.save(out_png)
    rgb.resize((720, 405), Image.LANCZOS).save(out_webp, quality=96, method=6)
    return rgb


# ------------------------------------------------------------- msds
def put_drum_label(base, box, xc, R, bow, seed=1, vshrink=0.5, bright=0.95):
    lab = gen.build()
    warped, alpha, (x0, y0) = cylinder_warp(lab, box, xc, R, bow=bow, D=2600.0,
                                            vshrink=vshrink)
    hh, ww = warped.shape[:2]
    paper = warped.copy()
    paper *= paper_texture(hh, ww, seed=seed, amp=2.2)[..., None]

    # 드럼은 왼쪽 위에서 빛을 받는다 → 라벨도 왼쪽 위가 밝고 오른쪽 아래로 어두워진다
    yy, xx = np.mgrid[0:hh, 0:ww]
    u = xx / max(1, ww - 1)
    v = yy / max(1, hh - 1)
    shade = 1.0 - 0.19 * u - 0.11 * v
    spec = np.clip(1.0 - 1.8 * u, 0, 1) * np.clip(1.0 - 1.8 * v, 0, 1)
    out = paper * (bright * shade[..., None]) + 10.0 * spec[..., None]

    alpha = alpha * rounded_alpha(hh, ww, r=3)
    rgba = np.dstack([out, alpha * 255.0]).clip(0, 255).astype(np.uint8)
    img = Image.fromarray(rgba, 'RGBA').filter(ImageFilter.GaussianBlur(0.4))

    sh = Image.fromarray((alpha * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.8))
    sh_rgba = Image.new('RGBA', sh.size, (10, 18, 35, 0))
    sh_rgba.putalpha(sh.point(lambda v: int(v * 0.22)))
    out_base = base.convert('RGBA')
    out_base.alpha_composite(sh_rgba, (x0 - 1, y0 + 1))
    out_base.alpha_composite(img, (x0, y0))
    return out_base.convert('RGB')


def msds_cover(base, xy, angle=-9.5, w=380, seed=5):
    """바인더 첫 장(흰 페이지)에 MSDS 표지를 인쇄한다 — 페이지 기울기·질감·조명 반영."""
    W, H = int(w), int(w * 0.27)
    tile = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(tile)
    d.text((W * 0.02, H * 0.04), '물질안전보건자료', font=ImageFont.truetype(FONT, int(H * 0.40)),
           fill=(34, 34, 36, 255), stroke_width=1, stroke_fill=(34, 34, 36, 255))
    y = H * 0.52
    d.line([W * 0.02, y, W * 0.98, y], fill=(72, 72, 76, 255), width=3)
    d.text((W * 0.025, y + H * 0.05), 'MATERIAL SAFETY DATA SHEET  (MSDS)',
           font=ImageFont.truetype(FONT, int(H * 0.16)), fill=(92, 92, 96, 255))
    d.text((W * 0.025, y + H * 0.26), '제품명 : 톨루엔      공급자 : (주)예시화학',
           font=ImageFont.truetype(FONT, int(H * 0.14)), fill=(74, 74, 78, 255))

    wq, hq = int(W * 1.06), int(H * 1.16)
    quad = (0, hq * 0.05, 0, hq * 0.95, wq * 0.985, hq * 1.0, wq * 0.995, hq * 0.0)
    tile = tile.resize((wq, hq), Image.LANCZOS)
    tile = tile.transform((wq, hq), Image.QUAD, quad, resample=Image.BICUBIC)
    tile = tile.rotate(angle, resample=Image.BICUBIC, expand=True, fillcolor=(0, 0, 0, 0))

    arr = np.array(tile, dtype=np.float32)
    rgb = arr[..., :3] * paper_texture(arr.shape[0], arr.shape[1], seed=seed, amp=1.4)[..., None]
    arr = np.dstack([rgb, arr[..., 3:]])
    tile = Image.fromarray(arr.clip(0, 255).astype(np.uint8), 'RGBA')
    tile = tile.filter(ImageFilter.GaussianBlur(0.8))

    L = np.array(base.convert('L'), dtype=np.float32)
    Lb = gauss(L, 14)
    hh, ww = tile.size[1], tile.size[0]
    yy, xx = np.mgrid[0:hh, 0:ww]
    Lm = bilinear(Lb, np.clip(xx + xy[0], 0, L.shape[1] - 1).astype(np.float32),
                  np.clip(yy + xy[1], 0, L.shape[0] - 1).astype(np.float32))
    rel = Lm / max(1e-3, float(Lm.mean()))
    arr = np.array(tile, dtype=np.float32)
    arr[..., :3] *= np.clip(0.86 + 0.14 * rel[..., None], 0.78, 1.08)
    tile = Image.fromarray(arr.clip(0, 255).astype(np.uint8), 'RGBA')
    out = base.convert('RGBA')
    out.alpha_composite(tile, (int(xy[0]), int(xy[1])))
    return out.convert('RGB')


def build_msds(out_png, out_webp, before):
    base = Image.open(before).convert('RGB').resize((1440, 810), Image.LANCZOS)

    # 옛 라벨(그림문자 4개짜리 흰 사각형) 제거 — 흰색 마스크(색 기준)로 표지 모양만 지운다
    aa = np.array(base, dtype=np.int16)
    mx, mn = aa.max(2), aa.min(2)
    white = (mn > 150) & ((mx - mn) < 26)
    white[:, 500:] = False
    white[:260, :] = False
    white[500:, :] = False
    white = cv2.dilate(white.astype(np.uint8), np.ones((9, 9), np.uint8)).astype(np.float32)
    mask = white
    field = inpaint_field(base, mask, scale=6, iters=500)
    field = gauss(field, 1.6)
    m = Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(4))
    m = np.array(m, dtype=np.float32)[..., None] / 255.0
    a = np.array(base, dtype=np.float32)
    a = a * (1 - m) + field * m
    a += rng.normal(0, 1.5, a.shape) * m
    base = Image.fromarray(a.clip(0, 255).astype(np.uint8))

    # 새 라벨 — 드럼 폭 안에 넣고 완만한 원통 곡률·명암을 입힌다
    base = put_drum_label(base, (43, 283, 183, 450), xc=113.0, R=250.0, bow=4.0, seed=41)
    base = put_drum_label(base, (280, 283, 420, 450), xc=350.0, R=250.0, bow=4.0, seed=42)

    base = msds_cover(base, (192, 616), angle=-9.5, w=202)

    arr = np.array(base, dtype=np.float32)
    arr += rng.normal(0, 1.5, arr.shape)
    base = Image.fromarray(arr.clip(0, 255).astype(np.uint8))
    base.save(out_png)
    base.resize((720, 405), Image.LANCZOS).save(out_webp, quality=96, method=6)
    return base


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description='교육 장면 드럼 라벨 합성')
    ap.add_argument('--source', required=True, help='공개 사진 원본(hazmat 131015-F-EI671-010.jpg)')
    ap.add_argument('--msds-before', required=True, help='수정 전 assets/edu/msds.webp')
    ap.add_argument('--out-dir', default='build/composite', help='출력 폴더')
    ap.add_argument('--root', default=ROOT, help='저장소 루트(도안 생성기 위치)')
    a = ap.parse_args()
    globals()['SRC'] = a.source
    globals()['ROOT'] = a.root
    os.makedirs(a.out_dir, exist_ok=True)
    build_ghslabel(os.path.join(a.out_dir, 'ghslabel.png'),
                   os.path.join(a.out_dir, 'ghslabel.webp'))
    build_msds(os.path.join(a.out_dir, 'msds.png'),
               os.path.join(a.out_dir, 'msds.webp'), a.msds_before)
    print('done →', a.out_dir)
