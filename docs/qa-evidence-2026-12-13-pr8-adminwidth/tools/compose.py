#!/usr/bin/env python3
"""수정 전/후 스크린샷을 나란히 붙여 비교 이미지를 만든다(라벨 BEFORE / AFTER)."""
import sys, os
from PIL import Image, ImageDraw, ImageFont

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def load_font(size):
    try:
        return ImageFont.truetype(FONT, size)
    except Exception:
        return ImageFont.load_default()


def combine(before, after, out, label_before="BEFORE", label_after="AFTER", gap=28, bar=84, pad=18):
    a, b = Image.open(before).convert("RGB"), Image.open(after).convert("RGB")
    # 높이 맞춤(세로로 긴 쪽 기준, 폭은 비율 유지)
    h = max(a.height, b.height)
    def fit(im):
        if im.height == h:
            return im
        w = round(im.width * h / im.height)
        return im.resize((w, h), Image.LANCZOS)
    a, b = fit(a), fit(b)
    W = pad * 2 + a.width + gap + b.width
    H = bar + h + pad
    canvas = Image.new("RGB", (W, H), (241, 245, 249))
    canvas.paste(a, (pad, bar))
    canvas.paste(b, (pad + a.width + gap, bar))
    d = ImageDraw.Draw(canvas)
    f = load_font(40)
    d.text((pad + 8, 22), label_before, fill=(190, 18, 60), font=f)
    d.text((pad + a.width + gap + 8, 22), label_after, fill=(4, 120, 87), font=f)
    d.line([(pad + a.width + gap // 2, bar - 6), (pad + a.width + gap // 2, H - pad)], fill=(148, 163, 184), width=3)
    canvas.save(out)
    print("wrote", out, canvas.size)


if __name__ == "__main__":
    # 사용: compose.py <before.png> <after.png> <out.png>
    combine(sys.argv[1], sys.argv[2], sys.argv[3])
