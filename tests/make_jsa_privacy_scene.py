#!/usr/bin/env python3
"""합성 JSA 현장 사진 — 개인정보 글자(전화·번호판·회사명·명찰)와 안전표지 글자를 함께 넣는다.

  python3 tests/make_jsa_privacy_scene.py

검증 목표
  · 가려져야 함 : 010-1234-5678, 12가3456, 테스트화학(울산공장), 홍길동
  · 남아야 함   : 화기엄금, 위험, 출입금지, 고압전기, MSDS, P-101, 안전제일

결과
  tests/fixtures/jsa-privacy-scene.jpg  (1280×900)
  tests/fixtures/jsa-privacy-scene.webm (위 사진을 4초 정지 영상으로 — 동영상 장면 추출 검증용)

영상은 ffmpeg 로 만든다(정지 장면이라 「빈 화면」이 아니다).
  ffmpeg -y -loop 1 -i jsa-privacy-scene.jpg -t 4 -r 8 -vf scale=960:675 \
         -c:v libvpx -b:v 900k jsa-privacy-scene.webm
"""
import os
import random
import subprocess
from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 900
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'fixtures', 'jsa-privacy-scene.jpg')
OUT_VIDEO = os.path.join(HERE, 'fixtures', 'jsa-privacy-scene.webm')
FONT_CANDIDATES = [
    '/usr/share/fonts/truetype/nanum/NanumGothic-Bold.ttf',
    '/workspace/tmp/resume2026/fonts/NanumGothic-Bold.ttf',
    '/workspace/tmp/pilot-qa/fonts/NotoSansCJKkr-Regular.ttf',
]
FONT_R_CANDIDATES = [
    '/usr/share/fonts/truetype/nanum/NanumGothic-Regular.ttf',
    '/workspace/tmp/resume2026/fonts/NanumGothic-Regular.ttf',
]


def pick(paths):
    for p in paths:
        if os.path.exists(p):
            return p
    raise SystemExit('한글 폰트를 찾지 못했습니다: ' + ', '.join(paths))


FONT = pick(FONT_CANDIDATES)
FONT_R = pick(FONT_R_CANDIDATES)


def F(size, bold=True):
    return ImageFont.truetype(FONT if bold else FONT_R, size)


def main():
    random.seed(7)
    img = Image.new('RGB', (W, H), (128, 132, 136))
    d = ImageDraw.Draw(img)

    # ---- 배경: 콘크리트 바닥 + 철골 구조물 ----
    for y in range(H):
        v = 118 + int(22 * (y / H))
        d.line([(0, y), (W, y)], fill=(v, v + 2, v + 4))
    for _ in range(1800):
        x, y = random.randrange(W), random.randrange(H)
        c = random.randint(-16, 16)
        d.point((x, y), fill=(140 + c, 143 + c, 146 + c))
    d.rectangle([0, 40, W, 78], fill=(96, 99, 104))
    d.rectangle([80, 78, 108, H], fill=(104, 107, 112))
    d.rectangle([1120, 78, 1148, H], fill=(104, 107, 112))

    # ---- 1) 안전표지: 화기엄금 ----
    d.rectangle([60, 110, 400, 250], fill=(206, 32, 32))
    d.rectangle([72, 122, 388, 238], outline=(255, 255, 255), width=6)
    d.text((100, 138), '화기엄금', font=F(74), fill=(255, 255, 255))

    # ---- 2) 안전표지: 위험 / 출입금지 ----
    d.rectangle([60, 270, 400, 350], fill=(250, 205, 20))
    d.text((86, 280), '위험 · 출입금지', font=F(52), fill=(20, 20, 20))

    # ---- 3) 설비 명판 ----
    d.rectangle([460, 110, 800, 300], fill=(232, 232, 228))
    d.rectangle([460, 110, 800, 300], outline=(70, 70, 70), width=4)
    d.text((486, 128), '고압전기', font=F(58), fill=(180, 20, 20))
    d.text((486, 200), 'P-101  PUMP', font=F(40), fill=(25, 25, 25))
    d.text((486, 250), '0.8 MPa', font=F(38), fill=(25, 25, 25))

    # ---- 4) MSDS 캐비닛 라벨 ----
    d.rectangle([860, 110, 1090, 210], fill=(20, 90, 160))
    d.text((884, 132), 'MSDS', font=F(62), fill=(255, 255, 255))

    # ---- 5) 현수막: 회사명 ----
    d.rectangle([300, 380, 1000, 470], fill=(245, 245, 240))
    d.rectangle([300, 380, 1000, 470], outline=(60, 60, 60), width=3)
    d.text((330, 396), '테스트화학 안전제일', font=F(62), fill=(25, 40, 90))

    # ---- 6) 작업자 명찰 ----
    d.rectangle([830, 520, 1180, 700], fill=(255, 255, 255))
    d.rectangle([830, 520, 1180, 700], outline=(40, 70, 140), width=5)
    d.text((852, 536), '테스트화학 울산공장', font=F(34), fill=(30, 30, 30))
    d.text((852, 590), '홍길동 대리', font=F(48), fill=(20, 20, 20))
    d.text((852, 650), '010-1234-5678', font=F(36), fill=(30, 30, 30))

    # ---- 7) 차량 번호판 ----
    d.rectangle([150, 740, 470, 830], fill=(40, 44, 48))
    d.rectangle([196, 752, 420, 800], fill=(255, 255, 255))
    d.rectangle([196, 752, 420, 800], outline=(20, 20, 20), width=3)
    d.text((210, 758), '12가 3456', font=F(38), fill=(10, 10, 10))

    # ---- 8) 작업 구역 표지 ----
    d.rectangle([520, 780, 780, 860], fill=(250, 205, 20))
    d.text((540, 796), '작업구역', font=F(46), fill=(20, 20, 20))

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    img.save(OUT, quality=92)
    print('wrote', OUT, img.size)

    # ---- 정지 영상(4초) — 동영상 장면 추출 검증용 ----
    cmd = ['ffmpeg', '-y', '-hide_banner', '-loglevel', 'error',
           '-loop', '1', '-i', OUT, '-t', '4', '-r', '8',
           '-vf', 'scale=960:675', '-c:v', 'libvpx', '-b:v', '900k', OUT_VIDEO]
    try:
        subprocess.run(cmd, check=True)
        print('wrote', OUT_VIDEO)
    except Exception as e:      # ffmpeg 가 없으면 사진만 만든다
        print('영상 생성 건너뜀:', e)


if __name__ == '__main__':
    main()
