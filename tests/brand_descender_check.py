#!/usr/bin/env python3
"""헤더 브랜드 이름('K-HSE Insight Hub')의 g 아래 꼬리(descender) 잘림 실측.

왜 필요한가
  .uh-brand-name 은 좁은 화면에서 말줄임(...)을 쓰려고 overflow:hidden 을 걸고 있는데,
  줄높이(line-height)가 폰트의 실제 위·아래 여백보다 작아 글자 잉크가 박스 아래로 삐져나오고
  그 부분이 overflow:hidden 에 잘린다. DOM 수치(clientHeight/scrollHeight)만으로는 잉크 잘림을
  확정할 수 없어서, 같은 자리를 두 번 찍어 비교한다.

측정 방법(픽셀 비교 — 기준을 만들지 않아도 됨)
  1) 요소를 그대로 찍는다(overflow:hidden 상태)  → A
  2) 그 요소에만 overflow:visible 을 걸어 같은 자리를 다시 찍는다 → B
     (레이아웃은 그대로이고 '잘라내기'만 사라지므로, A와 B의 차이는 곧 잘려 나간 잉크다)
  3) A·B 의 다른 픽셀 수와, 그 차이가 나타난 가장 아래 행을 잰다.
     → fix 뒤에는 차이 0px 이어야 한다.
  보조로 캔버스 폰트 메트릭 기반 여유(px)도 함께 남긴다.

사용
  python3 tests/brand_descender_check.py --tag before
  python3 tests/brand_descender_check.py --tag after
결과
  deliverables/pr-brand-clip/<tag>/metrics.json
  deliverables/pr-brand-clip/<tag>/<page>-<view>-brand.png    (브랜드 영역 확대, DPR 3)
  deliverables/pr-brand-clip/<tag>/<page>-<view>-ink-a.png|ink-b.png
"""
import argparse
import io
import json
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_BASE = os.path.join(ROOT, "deliverables", "pr-brand-clip")

PAGES = ["index.html", "jsa.html", "edu.html", "risk.html"]
VIEWS = [
    ("desktop", 1440, 900),
    ("laptop", 1024, 768),
    ("tablet", 768, 1024),
    ("mobile", 390, 844),
    ("narrow", 320, 640),
]

METRICS_JS = r"""
() => {
  const q = (s) => document.querySelector(s);
  const name = q('.uh-brand-name');
  const text = q('.uh-brand-text');
  const bar  = q('.uh-bar');
  const head = q('.uh-header');
  if (!name) return { missing: true };
  const cs = getComputedStyle(name);
  const r = name.getBoundingClientRect();
  const pb = parseFloat(cs.paddingBottom) || 0;
  const bb = parseFloat(cs.borderBottomWidth) || 0;
  const c = document.createElement('canvas').getContext('2d');
  c.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
  const m = c.measureText(name.textContent);
  const range = document.createRange();
  range.selectNodeContents(name);
  const rr = range.getClientRects()[0];
  // 폰트 content area 기준 baseline 근사: range rect top + fontBoundingBoxAscent
  const baseline = rr ? rr.top + m.fontBoundingBoxAscent : null;
  const inkBottom = baseline == null ? null : baseline + m.actualBoundingBoxDescent;
  return {
    text: name.textContent,
    fontSize: cs.fontSize,
    lineHeight: cs.lineHeight,
    paddingBottom: cs.paddingBottom,
    overflow: cs.overflow,
    hidden: !(r.width > 0),
    rect: { top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) },
    boxBottom: +(r.bottom - bb).toFixed(2),
    clientHeight: name.clientHeight,
    scrollHeight: name.scrollHeight,
    inkBottomApprox: inkBottom == null ? null : +inkBottom.toFixed(2),
    clearanceApprox: inkBottom == null ? null : +((r.bottom - bb) - inkBottom).toFixed(2),
    brandTextHeight: text ? +text.getBoundingClientRect().height.toFixed(2) : null,
    barHeight: bar ? +bar.getBoundingClientRect().height.toFixed(2) : null,
    headerHeight: head ? +head.getBoundingClientRect().height.toFixed(2) : null,
    nameCenteredInBar: bar ? +((name.getBoundingClientRect().top + name.getBoundingClientRect().height / 2)
                               - (bar.getBoundingClientRect().top + bar.getBoundingClientRect().height / 2)).toFixed(2) : null,
    fontLoaded: document.fonts.check('900 ' + cs.fontSize + ' "Noto Sans KR"'),
  };
}
"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve(port):
    srv = ThreadingHTTPServer(("127.0.0.1", port), partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def png_bytes(page, clip):
    return Image.open(io.BytesIO(page.screenshot(clip=clip))).convert("RGB")


def ink_diff(page, name_sel=".uh-brand-name"):
    """A(그대로) vs B(overflow:visible) 픽셀 비교. CSS px 기준 값으로 돌려준다."""
    box = page.evaluate(
        """(sel) => { const e = document.querySelector(sel); const r = e.getBoundingClientRect();
             return {x: r.left, y: r.top, w: r.width, h: r.height, bottom: r.bottom}; }""",
        name_sel,
    )
    # 이름 한 줄만 보이도록 부제를 잠시 감춘다(레이아웃 영향 없음 — flex column 의 아래 줄)
    page.evaluate("() => { const s = document.querySelector('.uh-brand-sub'); if (s) s.style.visibility = 'hidden'; }")
    clip = {
        "x": max(0, box["x"] - 4),
        "y": max(0, box["y"] - 4),
        "width": box["w"] + 10,
        "height": box["h"] + 14,          # 박스 아래 10px 까지 본다
    }
    a = png_bytes(page, clip)
    page.evaluate(
        """(sel) => { const e = document.querySelector(sel); e.dataset._ov = e.style.overflow;
             e.style.overflow = 'visible'; }""",
        name_sel,
    )
    b = png_bytes(page, clip)
    page.evaluate(
        """(sel) => { const e = document.querySelector(sel); e.style.overflow = e.dataset._ov || '';
             const s = document.querySelector('.uh-brand-sub'); if (s) s.style.visibility = ''; }""",
        name_sel,
    )

    dpr = page.evaluate("() => window.devicePixelRatio") or 1
    diff = ImageChops.difference(a, b)
    gray = diff.convert("L")
    bbox = gray.getbbox()  # (l, t, r, b) of differing pixels
    hist = gray.histogram()
    nz = sum(hist[1:])                     # 값이 1 이상인 픽셀 수(diff 합)
    strong = sum(hist[8:])                 # 눈에 보이는 차이(8/255 이상)
    rows = []
    if bbox:
        px = gray.load()
        for y in range(gray.height):
            row_has = any(px[x, y] > 8 for x in range(gray.width))
            if row_has:
                rows.append(y)
    # 잘려 나간 잉크의 가장 아래 = 박스 아래로 몇 px 까지 내려갔는가
    box_bottom_row = (box["bottom"] - clip["y"]) * dpr
    lowest = rows[-1] if rows else None
    return {
        "diff_pixels": nz,
        "diff_pixels_strong": strong,
        "diff_bbox_px": list(bbox) if bbox else None,
        "clipped_below_box_px": None if lowest is None else round((lowest + 1 - box_bottom_row) / dpr, 2),
        "clip_rect": {k: round(v, 2) for k, v in clip.items()},
        "shot_a": a,
        "shot_b": b,
    }


AUDIT_TAG_JS = r"""
() => {
  // 헤더·바닥글 안에서 "한 줄 말줄임"을 하는 글자 상자를 모두 찾아 고정 인덱스를 붙인다
  const out = [];
  const zones = ['.uh-header', '.hb-footer-brand', '.el-brand'];
  document.querySelectorAll('[data-bdc]').forEach((e) => e.removeAttribute('data-bdc'));
  zones.forEach((z) => document.querySelectorAll(z).forEach((root) => {
    [root, ...root.querySelectorAll('*')].forEach((e) => {
      const cs = getComputedStyle(e), r = e.getBoundingClientRect();
      if (!(e.textContent || '').trim() || r.width < 4 || r.height < 4) return;
      if (cs.overflow !== 'hidden' || cs.visibility === 'hidden' || cs.display === 'none') return;
      if ([...e.children].some((c) => (c.textContent || '').trim())) return;  // 글자를 가진 자식은 따로 잰다
      e.setAttribute('data-bdc', String(out.length));
      out.push({ i: out.length, cls: (e.className || e.tagName).toString(), text: e.textContent.trim().slice(0, 40),
                 lh: cs.lineHeight, fs: cs.fontSize,
                 rect: { x: r.left, y: r.top, w: r.width, h: r.height, bottom: r.bottom } });
    });
  }));
  return out;
}
"""


def audit_labels(page):
    """헤더·바닥글의 모든 말줄임 상자를 A/B 픽셀 비교로 점검(잘리는 것이 하나도 없어야 한다)."""
    items = page.evaluate(AUDIT_TAG_JS)
    rows = []
    for it in items:
        r = it["rect"]
        clip = {"x": max(0, r["x"] - 2), "y": max(0, r["y"] - 2),
                "width": max(4, r["w"] + 4), "height": max(4, r["h"] + 10)}
        sel = f'[data-bdc="{it["i"]}"]'
        a = png_bytes(page, clip)
        page.evaluate("(s) => { const e = document.querySelector(s); e.dataset._ov = e.style.overflow; e.style.overflow = 'visible'; }", sel)
        b = png_bytes(page, clip)
        page.evaluate("(s) => { const e = document.querySelector(s); e.style.overflow = e.dataset._ov || ''; }", sel)
        hist = ImageChops.difference(a, b).convert("L").histogram()
        rows.append({"cls": it["cls"], "text": it["text"], "lineHeight": it["lh"], "fontSize": it["fs"],
                     "clipped_px": sum(hist[8:])})
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tag", required=True, help="before | after …")
    ap.add_argument("--port", type=int, default=8793)
    ap.add_argument("--audit-views", default="desktop,mobile",
                    help="말줄임 상자 전수 점검을 돌릴 화면(쉼표 구분)")
    args = ap.parse_args()
    audit_views = {v.strip() for v in args.audit_views.split(",") if v.strip()}

    out = os.path.join(OUT_BASE, args.tag)
    os.makedirs(out, exist_ok=True)
    srv = serve(args.port)

    result = {"tag": args.tag, "pages": {}}
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for page_name in PAGES:
            for view, w, h in VIEWS:
                page = browser.new_page(viewport={"width": w, "height": h}, device_scale_factor=3)
                page.goto(f"http://127.0.0.1:{args.port}/{page_name}", wait_until="load")
                page.evaluate("() => document.fonts.ready")
                page.wait_for_timeout(500)
                m = page.evaluate(METRICS_JS)
                key = f"{page_name}:{view}"
                if m.get("missing") or m.get("hidden"):
                    result["pages"][key] = {"metrics": m, "note": "브랜드 요소 없음/숨김"}
                    page.close()
                    continue
                d = ink_diff(page)
                # 브랜드 영역 확대 사진(사용자 확인용, 부제 포함 실제 모습)
                b = page.evaluate(
                    """() => { const t = document.querySelector('.uh-brand'); const r = t.getBoundingClientRect();
                         return {x: r.left, y: r.top, w: r.width, h: r.height}; }"""
                )
                page.screenshot(
                    path=os.path.join(out, f"{page_name.replace('.html','')}-{view}-brand.png"),
                    clip={"x": max(0, b["x"] - 6), "y": max(0, b["y"] - 8),
                          "width": min(b["w"] + 12, 260), "height": b["h"] + 16},
                )
                d["shot_a"].save(os.path.join(out, f"{page_name.replace('.html','')}-{view}-ink-a.png"))
                d["shot_b"].save(os.path.join(out, f"{page_name.replace('.html','')}-{view}-ink-b.png"))
                shot_a, shot_b = d.pop("shot_a"), d.pop("shot_b")
                result["pages"][key] = {"metrics": m, "ink": d}
                if view in audit_views:
                    result.setdefault("audit", {})[key] = audit_labels(page)
                page.close()
        browser.close()
    srv.shutdown()

    with open(os.path.join(out, "metrics.json"), "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)

    print(f"== tag={args.tag} ==")
    print(f"{'page:view':28} {'lh':>8} {'boxW':>7} {'clipPx(strong)':>15} {'잘린깊이(px)':>12} {'여유(px)':>9} {'bar':>5} {'scrollH<=clientH':>17}")
    fails = 0
    for key, v in result["pages"].items():
        m, ink = v["metrics"], v.get("ink", {})
        if m.get("missing") or m.get("hidden"):
            print(f"{key:28} 브랜드 요소 없음/숨김")
            continue
        ok = ink.get("diff_pixels_strong") == 0
        fails += 0 if ok else 1
        print(f"{key:28} {m['lineHeight']:>8} {m['rect']['width']:>7.1f} "
              f"{str(ink.get('diff_pixels_strong')):>15} {str(ink.get('clipped_below_box_px')):>12} "
              f"{str(m['clearanceApprox']):>9} {m['barHeight']:>5.0f} "
              f"{str(m['scrollHeight'] <= m['clientHeight'] + 1):>17}")
    print(f"== 잘림 남은 케이스: {fails} ==")
    if result.get("audit"):
        print("\n== 헤더·바닥글 말줄임 상자 전수 점검(잘린 픽셀) ==")
        audited = audited_bad = 0
        for key, rows in result["audit"].items():
            for r in rows:
                audited += 1
                audited_bad += 1 if r["clipped_px"] else 0
                if r["clipped_px"]:
                    print(f"  NG {key:26} {r['cls']:16} {r['text'][:24]:24} {r['clipped_px']}px")
        print(f"  점검 {audited}개 상자 / 잘림 {audited_bad}개")
        result["audit_summary"] = {"boxes": audited, "clipped": audited_bad}
        with open(os.path.join(out, "metrics.json"), "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=1)
    print("결과:", os.path.join(out, "metrics.json"))


if __name__ == "__main__":
    main()
