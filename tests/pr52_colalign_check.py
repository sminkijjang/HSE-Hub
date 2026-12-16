#!/usr/bin/env python3
"""PR #52 — 표준 JSA 미리보기 표의 세로선(열 경계) 정렬 실측 (제보 IMG_9873).

무엇을 재는가
  1) 미리보기의 두 표(상단 기본정보표 · 하단 분석표)와, 분석표 머리행(thead)·데이터 행(tbody)이
     같은 열 경계 x 좌표를 쓰는지 — 경계마다 최대 차이(px)
  2) 그 경계가 12열 비율(ct.js COLS = Excel·PDF 와 같은 값)에서 계산한 기대 위치와 맞는지
  3) 칸 글자가 칸 밖으로 넘치지 않는지(scrollWidth > clientWidth 인 칸 수)
  4) 내려받은 Excel 의 열 너비 비율 · PDF 1쪽의 세로선 위치가 같은 비율인지
  5) 스크린샷: <view>-04a-preview-fit.png (미리보기 전체), <view>-04a-analysis-table.png (분석표 확대)

사용
  LD_LIBRARY_PATH=<chromium 의존 라이브러리> python3 tests/pr52_colalign_check.py
결과
  deliverables/pr-jsa-ux/after/pr52-colalign.json + 스크린샷
"""
import json
import os
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "deliverables", "pr-jsa-ux", "after")
VIEWPORTS = {"pc": {"width": 1440, "height": 900}, "mo": {"width": 390, "height": 844}}
COL_PX = [12, 77, 77, 83, 83, 84, 97, 97, 97, 44, 190, 173]   # js/jsa.js COLS · jsa-pdf.js COL_PX
COL_TOTAL = sum(COL_PX)
# 각 표에서 경계 인덱스(누적 열) — colspan 을 누적해 계산한다

AI_RESULT = {
    "ok": True, "detailLevel": "simple", "model": "test-stub", "ms": 10,
    "result": {
        "flow": ["전원 차단 및 LOTO", "사다리 설치·고정", "외벽 점검 작업", "공구·잔재 정리 후 철수"],
        "phases": [
            {"phase": "1. 작업전", "rows": [
                {"task": "우상 바닥의 미끄러짐 위험요소(이물질, 물기) 제거 및 확인",
                 "hazard": "우상 바닥 미끄러워 작업자 넘어짐", "measure": "미끄럼 방지 매트 설치", "evidence": "IMG_T1.jpg"},
                {"task": "안전모·안전화·안전대 등 개인보호구 착용 및 상태 점검",
                 "hazard": "보호구 미착용으로 인한 두부·발가락 부상", "measure": "착용 상태 상호 확인"}]},
            {"phase": "2. 작업시", "rows": [
                {"task": "사다리를 잡고 천천히 상승하며 외벽 점검 수행",
                 "hazard": "사다리 난간을 제대로 잡지 않아 추락", "measure": "2인 1조로 보조자 배치"}]},
            {"phase": "3. 작업종료 후", "rows": [
                {"task": "사다리에서 안전하게 하강 및 작업 도구 정리",
                 "hazard": "하강 시 급하게 내려와 발목 부상", "measure": "3점 접촉 유지하며 하강"}]},
        ],
        "summary": "생산 중단 시간에 외벽 사다리 점검을 수행한다.",
        "ppe": ["안전모", "안전화", "안전대", "작업장갑"],
        "tools": ["고정 사다리", "육각렌치"],
        "observed": ["사다리 고정 상태 확인"],
        "needCheck": ["작업 높이", "전원 차단 여부"],
    },
}


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=ROOT))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


# 미리보기 안쪽 좌표계(스케일 전, 900px 기준)로 모든 칸의 좌/우 경계를 모은다
MEASURE = r"""
() => {
  const inner = document.getElementById('previewInner');
  const m = getComputedStyle(inner).transform;
  const scale = (m && m !== 'none') ? (new DOMMatrixReadOnly(m).a || 1) : 1;
  const ir = inner.getBoundingClientRect();
  const X = v => +((v - ir.left) / scale).toFixed(3);
  const tables = [...inner.querySelectorAll('table')].map((t, ti) => {
    const tr = t.getBoundingClientRect();
    const rows = [...t.querySelectorAll('tr')].filter(tr2 => tr2.children.length);
    const pending = [];               // rowspan 으로 위 행에서 내려온 칸 수
    const rowData = rows.map(tr2 => {
      let col = 0;
      const cells = [];
      const kids = [...tr2.children];
      kids.forEach(td => {
        while (pending[col] > 0) { pending[col] -= 1; col += 1; }
        const r = td.getBoundingClientRect();
        const span = td.colSpan || 1;
        const rspan = td.rowSpan || 1;
        cells.push({ start: col, span: span, left: X(r.left), right: X(r.right),
                     tag: td.tagName, cls: td.className,
                     text: (td.innerText || '').trim().slice(0, 14) });
        for (let k = 0; k < span; k++) pending[col + k] = rspan - 1;
        col += span;
      });
      return cells;
    });
    // 칸 글자가 칸 밖으로 넘치는지
    const overflow = [...t.querySelectorAll('td, th')].filter(td => td.scrollWidth > td.clientWidth + 1)
      .map(td => ({ cls: td.className, over: td.scrollWidth - td.clientWidth, text: (td.innerText || '').slice(0, 20) }));
    return {
      index: ti, cls: t.className,
      display: getComputedStyle(t).display, layout: getComputedStyle(t).tableLayout,
      width: +(tr.width / scale).toFixed(2), left: X(tr.left),
      headGroups: [...t.querySelectorAll('thead, tbody')].map(g => getComputedStyle(g).display),
      cols: [...t.querySelectorAll('colgroup col')].map(c => ({ style: c.getAttribute('style'), used: getComputedStyle(c).width })),
      rows: rowData, overflow
    };
  });
  return { scale: +scale.toFixed(4), innerW: +(inner.getBoundingClientRect().width / scale).toFixed(2),
           tableW: (() => { const t = inner.querySelector('table'); return t ? +(t.getBoundingClientRect().width / scale).toFixed(2) : null; })(),
           tables };
}
"""


def analyse(view, data):
    """경계 정렬 검증 — 기대 격자(12열 비율) vs 실제."""
    tw = data["tableW"]
    expect = []
    acc = 0
    for px in COL_PX:
        acc += px
        expect.append(round(acc / COL_TOTAL * tw, 3))     # 각 열의 오른쪽 경계
    out = {"scale": data["scale"], "tableWidthPx": tw, "gridExpected": expect, "tables": []}
    per_table_bounds = []
    for t in data["tables"]:
        bounds = {}       # 경계 인덱스 -> 값 목록
        for row in t["rows"]:
            for cell in row:
                idx = cell["start"] + cell["span"]
                if idx >= len(COL_PX):
                    continue
                bounds.setdefault(idx, []).append(round(cell["right"], 3))
        spread = {str(k): round(max(v) - min(v), 3) for k, v in bounds.items() if len(v) > 1}
        dev = {str(k): round(max(abs(x - expect[k - 1]) for x in v), 3) for k, v in bounds.items()}
        per_table_bounds.append(bounds)
        out["tables"].append({
            "cls": t["cls"], "display": t["display"], "layout": t["layout"],
            "headGroupDisplay": t["headGroups"],
            "colUsedWidths": [c["used"] for c in t["cols"]],
            "rowSpreadPx": spread,                      # 같은 표 안에서 행끼리 어긋난 정도
            "maxRowSpreadPx": max(spread.values()) if spread else 0,
            "gridDeviationPx": dev,                     # 12열 비율 기대값과의 차이
            "maxGridDeviationPx": max(dev.values()) if dev else 0,
            "overflowCells": len(t["overflow"]),
            "overflowDetail": t["overflow"][:5],
        })
    # 표 사이 경계 비교 (상단표 vs 분석표)
    if len(per_table_bounds) >= 2:
        a, b = per_table_bounds[0], per_table_bounds[1]
        diffs = {}
        for k in sorted(set(a) & set(b)):
            diffs[str(k)] = round(max(abs(x - y) for x in a[k] for y in b[k]), 3)
        out["betweenTablesDiffPx"] = diffs
        out["maxBetweenTablesDiffPx"] = max(diffs.values()) if diffs else 0
    return out


def gen(page):
    page.evaluate("""() => {
      JSA.state.photos = [{name:'IMG_A.jpg', mimeType:'image/jpeg', b64:'', dataUrl:'', w:800, h:600, sizeKB:88}];
      document.getElementById('fTaskName').value = '외벽 사다리 점검';
      document.getElementById('fSite').value = '○○화학 1공장';
      document.getElementById('fProcess').value = '제2 원료이송';
    }""")
    page.click("#btnAnalyze")
    page.wait_for_selector("#secResult:not(.hidden)", timeout=20000)
    page.wait_for_timeout(800)


def run():
    os.makedirs(OUT, exist_ok=True)
    server, port = serve()
    base = f"http://127.0.0.1:{port}"
    result = {}
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for view, size in VIEWPORTS.items():
            ctx = browser.new_context(viewport=size, device_scale_factor=2,
                                      is_mobile=(view == "mo"), has_touch=(view == "mo"))
            page = ctx.new_page()
            page.route("**/*", lambda r: r.abort() if any(d in r.request.url for d in
                       ("supabase.co", "fonts.googleapis", "fonts.gstatic")) else r.continue_())
            page.route("**/api/jsa-analyze*", lambda r: r.fulfill(status=200, content_type="application/json",
                                                                  body=json.dumps(AI_RESULT, ensure_ascii=False)))
            page.on("dialog", lambda d: d.accept())
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(base + "/jsa.html?test=1", wait_until="load")
            page.wait_for_timeout(1200)
            gen(page)
            # 증거 사진에서 떠 있는 버튼(맨 위로·뒤로·AI)은 감춘다 — 표 세로선을 가리지 않게
            page.evaluate("""() => [...document.querySelectorAll('body *')].forEach(el => {
              try { if (getComputedStyle(el).position === 'fixed') el.style.visibility = 'hidden'; } catch (e) {}
            })""")
            page.add_style_tag(content="#scrollTopBtn, .hb-totop, #hbBackBar, .hb-floatback, .hb-ai-fab, .hb-fab { display:none !important; }")
            page.mouse.move(2, 2)          # 칸에 남은 hover 강조(노란 배경)를 지운다

            page.evaluate("document.getElementById('previewWrap').scrollIntoView({block:'center'})")
            page.wait_for_timeout(400)
            data = page.evaluate(MEASURE)
            res = analyse(view, data)
            res["consoleErrors"] = errors

            # 미리보기 전체 스크린샷 (기존 04a 갱신)
            page.locator("#previewWrap").screenshot(path=os.path.join(OUT, f"{view}-04a-preview-fit.png"))
            # 분석표만 확대 캡처 — 세로선을 눈으로 보기 위한 것
            tbl = page.locator("#previewInner table.jsa-analysis")
            tbl.scroll_into_view_if_needed()
            page.wait_for_timeout(200)
            tbl.screenshot(path=os.path.join(OUT, f"{view}-04a-analysis-table.png"))

            if view == "mo":
                # 확대(200%)에서도 세로선이 같은지 한 번 더 확인
                page.click("#pvZoomIn")
                page.click("#pvZoomIn")
                page.wait_for_timeout(400)
                res["zoom200"] = analyse(view, page.evaluate(MEASURE))
                page.locator("#previewInner table.jsa-analysis").screenshot(
                    path=os.path.join(OUT, "mo-04a-analysis-table-zoom.png"))
                for _ in range(4):
                    page.click("#pvZoomOut")
                page.wait_for_timeout(300)

            # Excel · PDF 산출물 — 열 비율 대조용
            page.locator("#chkReviewed2").check()
            page.wait_for_timeout(200)
            try:
                with page.expect_download(timeout=60000) as dl:
                    page.click("#btnXlsx")
                dl.value.save_as(os.path.join(OUT, f"{view}-standard-excel.xlsx"))
                res["excel"] = {"ok": True}
            except Exception as e:
                res["excel"] = {"ok": False, "error": str(e)[:160]}
            try:
                with page.expect_download(timeout=90000) as dlp:
                    page.click("#btnPdf")
                pdf_path = os.path.join(OUT, f"{view}-standard.pdf")
                dlp.value.save_as(pdf_path)
                res["pdf"] = {"ok": True, "path": pdf_path}
            except Exception as e:
                res["pdf"] = {"ok": False, "error": str(e)[:160]}
            result[view] = res
            ctx.close()
        browser.close()
    server.shutdown()

    # ---- Excel 열 너비 비율 대조 (<cols> 의 min~max 범위를 펼쳐서 읽는다)
    for view in VIEWPORTS:
        path = os.path.join(OUT, f"{view}-standard-excel.xlsx")
        if not os.path.exists(path) or not result.get(view, {}).get("excel", {}).get("ok"):
            continue
        import re
        import zipfile
        z = zipfile.ZipFile(path)
        xml = z.read("xl/worksheets/sheet1.xml").decode()
        m = re.search(r"<cols>.*?</cols>", xml, re.S)
        widths = {}
        if m:
            for col in re.finditer(r'<col min="(\d+)" max="(\d+)" width="([\d.]+)"', m.group(0)):
                a, b, wd = int(col.group(1)), int(col.group(2)), float(col.group(3))
                for i in range(a, b + 1):
                    widths[i] = wd
        got = [widths.get(i) for i in range(1, len(COL_PX) + 1)]
        exp = [max(2, round(px / 7, 1)) for px in COL_PX]
        result[view]["excel"]["widths"] = got
        result[view]["excel"]["expected"] = exp
        result[view]["excel"]["maxDiff"] = (round(max(abs(a - b) for a, b in zip(got, exp)), 2)
                                            if None not in got else None)
        result[view]["excel"]["ratioActual"] = [round(g / sum(got), 4) for g in got] if None not in got else None
        result[view]["excel"]["ratioTarget"] = [round(px / COL_TOTAL, 4) for px in COL_PX]

    # ---- PDF 1쪽: 분석표 세로선 x 좌표 vs 12열 비율
    for view in VIEWPORTS:
        path = os.path.join(OUT, f"{view}-standard.pdf")
        if not os.path.exists(path) or not result.get(view, {}).get("pdf", {}).get("ok"):
            continue
        try:
            import pymupdf
            doc = pymupdf.open(path)
            pg = doc[0]
            dpi = 144
            pix = pg.get_pixmap(dpi=dpi)
            png = os.path.join(OUT, f"{view}-standard-pdf-page1.png")
            pix.save(png)
            w, h, n = pix.width, pix.height, pix.n
            s = pix.samples

            def dark(x, y):
                i = (y * w + x) * n
                return s[i] < 140 and s[i + 1] < 140 and s[i + 2] < 140

            def runs(x):
                """x 열에서 세로로 이어지는 검은 구간"""
                out, start = [], None
                for y in range(h):
                    if dark(x, y):
                        if start is None:
                            start = y
                    elif start is not None:
                        if y - start >= 20:
                            out.append((start, y - 1))
                        start = None
                if start is not None and h - start >= 20:
                    out.append((start, h - 1))
                return out

            # 쪽 안에서 표의 좌/우 끝(내용 영역) — 8mm 여백
            left = round(8 / 25.4 * dpi, 1)
            right = round(w - 8 / 25.4 * dpi, 1)
            span = right - left
            cum = [sum(COL_PX[:i + 1]) for i in range(len(COL_PX))]
            # 분석표는 열이 병합되어 있어 실제로 그려지는 세로선은 5개
            borders = [(cum[0], "A|구분"), (cum[2], "구분|작업내용"),
                       (cum[5], "작업내용|위험요소"), (cum[9], "위험요소|안전대책"),
                       (cum[11], "표 오른쪽 끝")]
            measured = []
            for ratio_px, label in borders:
                ex = left + ratio_px / COL_TOTAL * span
                best = None
                for dx in range(-4, 5):
                    x = int(round(ex)) + dx
                    rr = runs(x)
                    if not rr:
                        continue
                    longest = max(rr, key=lambda t: t[1] - t[0])
                    if best is None or (longest[1] - longest[0]) > (best[1][1] - best[1][0]):
                        best = (x, longest)
                measured.append({"label": label, "expected": round(ex, 1),
                                 "found": best[0] if best else None,
                                 "band": best[1] if best else None,
                                 "diff": round(abs(best[0] - ex), 1) if best else None})
            result[view]["pdf"]["pageImage"] = png
            result[view]["pdf"]["borders"] = measured
            diffs = [m["diff"] for m in measured if m["diff"] is not None]
            result[view]["pdf"]["maxLineDiff"] = max(diffs) if diffs else None
            result[view]["pdf"]["foundCount"] = len(diffs)
            # 절대 위치는 쪽 여백 반올림의 영향을 받으므로, 선 사이 간격으로 비율을 대조한다
            got_x = [m["found"] for m in measured]
            exp_x = [m["expected"] for m in measured]
            result[view]["pdf"]["spacingDiff"] = [round(abs((got_x[i + 1] - got_x[i]) - (exp_x[i + 1] - exp_x[i])), 1)
                                                 for i in range(len(got_x) - 1)] if None not in got_x else None
        except Exception as e:
            result[view]["pdf"]["analyseError"] = str(e)[:200]

    # ---- 스크린샷 픽셀 검사: 분석표의 세로선이 머리행에서 데이터 행까지 끊기지 않는지
    for view in VIEWPORTS:
        for name in (f"{view}-04a-analysis-table.png",):
            path = os.path.join(OUT, name)
            if not os.path.exists(path):
                continue
            try:
                import pymupdf
                pix = pymupdf.open(path)[0].get_pixmap()
                w, h, n = pix.width, pix.height, pix.n
                s = pix.samples

                def dark(x, y, th=225):
                    i = (y * w + x) * n
                    return s[i] < th and s[i + 1] < th and s[i + 2] < th

                cov = []
                for x in range(w):
                    cov.append(sum(1 for y in range(h) if dark(x, y)) / h)
                lines = []
                for x, c in enumerate(cov):
                    if c >= 0.9:
                        if lines and x - lines[-1][-1] <= 1:
                            lines[-1].append(x)
                        else:
                            lines.append([x])
                result[view]["screenshotLines"] = {
                    "file": name, "size": [w, h],
                    "lines": [round(sum(g) / len(g), 1) for g in lines],
                    "minCoverage": round(min(max(cov[x] for x in g) for g in lines), 3) if lines else None,
                }
            except Exception as e:
                result[view]["screenshotLines"] = {"error": str(e)[:160]}

    with open(os.path.join(OUT, "pr52-colalign.json"), "w") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)

    # 요약 출력
    ok = True
    for view, r in result.items():
        print(f"\n===== {view}  scale {r['scale']}  table {r['tableWidthPx']}px")
        for t in r["tables"]:
            print(f"  표: {t['cls']} display={t['display']} layout={t['layout']} 그룹={t['headGroupDisplay']}")
            print(f"     행끼리 경계 최대차 {t['maxRowSpreadPx']}px · 12열 기대값差 {t['maxGridDeviationPx']}px · 넘친 칸 {t['overflowCells']}")
        if "maxBetweenTablesDiffPx" in r:
            print(f"  상단표 ↔ 분석표 경계 최대차: {r['maxBetweenTablesDiffPx']}px")
        if "zoom200" in r:
            z = r["zoom200"]
            print(f"  확대 200%: 표 안 행끼리 {max(t['maxRowSpreadPx'] for t in z['tables'])}px,"
                  f" 표 사이 {z.get('maxBetweenTablesDiffPx')}px")
        print(f"  Excel 열너비差 {r.get('excel', {}).get('maxDiff')}"
              f" / PDF 세로선 간격差 {r.get('pdf', {}).get('spacingDiff')}")
        sl = r.get("screenshotLines") or {}
        print(f"  스크린샷 세로선 {sl.get('lines')} (끊김 없는 비율 {sl.get('minCoverage')})")
        print(f"  콘솔오류 {r['consoleErrors']}")
        if any(t["maxRowSpreadPx"] > 0.02 or t["maxGridDeviationPx"] > 0.6 or t["overflowCells"] for t in r["tables"]):
            ok = False
        if r.get("maxBetweenTablesDiffPx", 0) > 0.02:
            ok = False
    print("\nRESULT:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(run())
