#!/usr/bin/env python3
"""호스트별 「홈 화면에 추가」 아이콘·이름 검사 (공식 K-HSE / 테스트 K-HSE 테스트)

무엇을 보는가
  1) index·edu·jsa·risk 네 페이지에 @app-identity 블록이 정확히 하나 있고, 값이 공식(딥네이비 아이콘·K-HSE)이다.
  1b) edu.html 은 PR #26 standalone 메타(apple-mobile-web-app-capable=yes 등)와 css/ios-standalone.css 를
      그대로 갖고, 홈 화면 이름·아이콘 링크는 @app-identity 블록 한 곳에만 있다(중복 0).
  2) middleware.ts 의 테스트 블록이 공식 블록과 «같은 모양»이고 값만 테스트(앰버 아이콘·K-HSE 테스트)다.
  3) middleware.ts 의 치환을 그대로 흉내 내면 ①블록만 바뀌고 ②나머지 바이트는 그대로다(사이트를 깨뜨리지 않는다).
  4) js/app-identity.js(클라이언트 보완)의 값·공식 호스트 목록이 middleware.ts 와 같다.
  5) middleware.ts 의 config.matcher 가 네 페이지 + / 를 덮고, 공식 호스트·원본 요청을 코드에서 걸러 낸다.
  6) 매니페스트 2종이 유효한 JSON 이고 아이콘 파일이 실제로 있으며, 두 아이콘은 색으로 확실히 구분된다.

사용:  python3 tests/app_identity_check.py
"""
import json
import os
import re
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES = ["index.html", "edu.html", "jsa.html", "risk.html"]
OFFICIAL_ICONS = {
    "180x180": "/assets/app-icons/apple-touch-icon.png",
    "192x192": "/assets/app-icons/apple-touch-icon-192.png",
    "512x512": "/assets/app-icons/apple-touch-icon-512.png",
}
TEST_ICONS = {
    "180x180": "/assets/app-icons/apple-touch-icon-test.png",
    "192x192": "/assets/app-icons/apple-touch-icon-test-192.png",
    "512x512": "/assets/app-icons/apple-touch-icon-test-512.png",
}
BLOCK_RE = re.compile(r"<!-- @app-identity:START -->[\s\S]*?<!-- @app-identity:END -->")

ok, fail = [], []


def check(cond, msg):
    (ok if cond else fail).append(msg)


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


def png_size(path):
    with open(path, "rb") as f:
        head = f.read(24)
    assert head[:8] == b"\x89PNG\r\n\x1a\n", path
    return struct.unpack(">II", head[16:24])


def png_bg_luma(path):
    """네 모서리(배경) 평균 밝기(0~255). 아이콘은 배경색으로 먼저 구분된다."""
    from PIL import Image
    im = Image.open(path).convert("RGB")
    w, h = im.size
    pts = [(int(w * 0.03), int(h * 0.03)), (int(w * 0.97), int(h * 0.03)),
           (int(w * 0.03), int(h * 0.97)), (int(w * 0.97), int(h * 0.97))]
    cols = [im.getpixel(p) for p in pts]
    return sum(0.2126 * r + 0.7152 * g + 0.0722 * b for r, g, b in cols) / len(cols)


def parse_test_block():
    src = read("middleware.ts")
    m = re.search(r"const TEST_BLOCK = \[(.*?)\]\.join\('\\n'\);", src, re.S)
    if not m:
        return None, src
    lines = re.findall(r"'((?:[^'\\]|\\.)*)'", m.group(1))
    return "\n".join(lines), src


def main():
    # 1) 페이지의 공식 블록
    for page in PAGES:
        html = read(page)
        blocks = BLOCK_RE.findall(html)
        check(len(blocks) == 1, f"{page}: @app-identity 블록 1개 (실제 {len(blocks)})")
        if len(blocks) != 1:
            continue
        b = blocks[0]
        for size, href in OFFICIAL_ICONS.items():
            check(f'sizes="{size}" href="{href}"' in b, f"{page}: 공식 아이콘 {size} → {href}")
        check('href="/manifest.webmanifest"' in b, f"{page}: 공식 매니페스트 링크")
        check('name="apple-mobile-web-app-title" content="K-HSE"' in b, f"{page}: 홈 화면 이름 = K-HSE")
        check('js/app-identity.js' in html, f"{page}: 클라이언트 보완 스크립트 포함")
        # 아이콘 링크는 블록 안에만 있어야 한다(중복 링크가 서로 경쟁하지 않게)
        check(html.count('rel="apple-touch-icon"') == 3, f"{page}: apple-touch-icon 링크는 3개뿐")
        check(html.count('rel="manifest"') == 1, f"{page}: manifest 링크는 1개뿐")

    # 1b) PR #26 edu.html standalone 설정 보존 — 아이콘·이름은 @app-identity 블록이 단일 출처
    edu = read("edu.html")
    for needle, label in [
        ('<meta name="apple-mobile-web-app-capable" content="yes">', "apple-mobile-web-app-capable=yes"),
        ('<meta name="mobile-web-app-capable" content="yes">', "mobile-web-app-capable=yes"),
        ('<meta name="apple-mobile-web-app-status-bar-style" content="default">', "status-bar-style=default"),
        ('css/ios-standalone.css', "css/ios-standalone.css 링크"),
    ]:
        check(needle in edu, f"edu.html: PR #26 standalone 보존 — {label}")
    check(edu.count('name="apple-mobile-web-app-title"') == 1,
          "edu.html: apple-mobile-web-app-title 은 1개(@app-identity 블록)")
    check('href="assets/apple-touch-icon.png"' not in edu,
          "edu.html: #26 옛 apple-touch-icon 링크 중복 없음(블록 밖 아이콘 링크 0)")

    official_block = BLOCK_RE.search(read("index.html")).group(0)

    # 2) middleware.ts 테스트 블록
    test_block, mw_src = parse_test_block()
    check(test_block is not None, "middleware.ts: TEST_BLOCK 을 읽었다")
    if test_block is None:
        return report()
    for size, href in TEST_ICONS.items():
        check(f'sizes="{size}" href="{href}"' in test_block, f"middleware.ts: 테스트 아이콘 {size} → {href}")
    check('href="/manifest-test.webmanifest"' in test_block, "middleware.ts: 테스트 매니페스트 링크")
    check('content="K-HSE 테스트"' in test_block, "middleware.ts: 홈 화면 이름 = K-HSE 테스트")
    check("K-HSE 테스트" not in official_block, "공식 블록에는 '테스트' 글자가 없다")
    # 두 블록의 뼈대(태그 순서)가 같은지 — 값만 다르고 모양은 같아야 한다
    shape = lambda s: [re.sub(r'(href|content)="[^"]*"', r"\1=", ln) for ln in s.split("\n")]
    check(shape(official_block) == shape(test_block), "공식·테스트 블록의 태그 구조가 동일")

    # 3) 치환 시뮬레이션 — 블록만 바뀌고 나머지는 그대로
    for page in PAGES:
        html = read(page)
        out = BLOCK_RE.sub(lambda _m: test_block, html, count=1)
        check(BLOCK_RE.findall(out) == [test_block], f"{page}: 치환 후 테스트 블록 1개")
        check(len(out) - len(html) == len(test_block) - len(official_block),
              f"{page}: 길이 변화 = 블록 차이만")
        a, b = html.replace(official_block, ""), out.replace(test_block, "")
        check(a == b, f"{page}: 블록 바깥 바이트는 그대로(사이트 내용 불변)")
        check('<meta name="apple-mobile-web-app-title" content="K-HSE 테스트">' in out,
              f"{page}: 치환 후 이름이 K-HSE 테스트")

    # 4) 클라이언트 보완 스크립트
    js = read("js/app-identity.js")
    for href in TEST_ICONS.values():
        check(href in js, f"js/app-identity.js: 테스트 아이콘 경로 {href}")
    check("/manifest-test.webmanifest" in js, "js/app-identity.js: 테스트 매니페스트 경로")
    check("'K-HSE 테스트'" in js, "js/app-identity.js: 테스트 이름")
    check("'khsehub.com', 'www.khsehub.com'" in js, "js/app-identity.js: 공식 호스트 2개")
    check(re.search(r"OFFICIAL_HOSTS = \['khsehub\.com', 'www\.khsehub\.com'\]", mw_src) is not None,
          "middleware.ts: 공식 호스트 2개(js 와 같은 목록)")

    # 5) middleware.ts 등록·가드
    m = re.search(r"export const config = \{\s*matcher: \[([^\]]*)\]", mw_src)
    check(m is not None, "middleware.ts: config.matcher 를 export 한다")
    matcher = re.findall(r"'([^']*)'", m.group(1)) if m else []
    for need in ["/"] + [f"/{p}" for p in PAGES]:
        check(need in matcher, f"middleware.ts: 매처에 {need}")
    check(len(matcher) == 5, f"middleware.ts: 매처는 5개 경로만(전체 실행 방지) — 실제 {len(matcher)}")
    check("url.searchParams.has(RAW_PARAM)) return passThrough()" in mw_src,
          "middleware.ts: 원본 요청(?khse-app-identity-raw)이면 그대로 통과(재귀 차단)")
    check("OFFICIAL_HOSTS.indexOf(hostOf(request, url)) !== -1) return passThrough()" in mw_src,
          "middleware.ts: 공식 호스트면 그대로 통과(운영 HTML 무변경)")
    check("if (replaced === html) return passThrough()" in mw_src,
          "middleware.ts: 표식을 못 찾으면 원본 통과(사이트를 깨뜨리지 않는다)")
    check("'cache-control': 'no-store'" in mw_src, "middleware.ts: 테스트 호스트 응답은 no-store")
    check("'x-middleware-next': '1'" in mw_src,
          "middleware.ts: 통과 응답은 Vercel 라우터 규약(x-middleware-next)")

    # 6) 매니페스트·아이콘 파일
    for name, want, icons in [
        ("manifest.webmanifest", "K-HSE", OFFICIAL_ICONS),
        ("manifest-test.webmanifest", "K-HSE 테스트", TEST_ICONS),
    ]:
        man = json.loads(read(name))
        check(man.get("short_name") == want, f"{name}: short_name = {want}")
        srcs = [i.get("src") for i in man.get("icons", [])]
        check(all(s in icons.values() for s in srcs) and len(srcs) == 2,
              f"{name}: 아이콘 2종이 그 페이지의 아이콘과 일치")
    for size, rel in list(OFFICIAL_ICONS.items()) + list(TEST_ICONS.items()):
        path = os.path.join(ROOT, rel.lstrip("/"))
        check(os.path.isfile(path), f"아이콘 파일 존재: {rel}")
        if os.path.isfile(path):
            w, h = size.split("x")
            check(png_size(path) == (int(w), int(h)), f"아이콘 크기 {size}: {rel}")

    off = png_bg_luma(os.path.join(ROOT, OFFICIAL_ICONS["512x512"].lstrip("/")))
    tst = png_bg_luma(os.path.join(ROOT, TEST_ICONS["512x512"].lstrip("/")))
    check(off < 70, f"공식 아이콘 배경은 딥네이비/틸(밝기 {off:.0f} < 70)")
    check(tst > 150, f"테스트 아이콘 배경은 앰버/오렌지(밝기 {tst:.0f} > 150)")
    check(tst - off > 100, f"두 아이콘 배경 밝기 차 {tst - off:.0f} (한눈에 구분)")

    return report()


def report():
    for line in ok:
        print("  ok   " + line)
    for line in fail:
        print("  FAIL " + line)
    print(f"\n통과 {len(ok)} · 실패 {len(fail)}")
    return 0 if not fail else 1


if __name__ == "__main__":
    sys.exit(main())
