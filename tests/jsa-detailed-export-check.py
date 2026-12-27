#!/usr/bin/env python3
"""Issue #34 — HSE-JSA-FILE-AND-DETAILED-01 · 상세버전 커버리지·전 구간 보존·표준 출력 대조 시험.

headless Chromium, 외부 AI·DB 호출 0건. 합성 결과로 화면·저장·재열기·Excel·PDF·인쇄를 확인한다.
  python3 tests/jsa-detailed-export-check.py [--tag after] [--root /path/to/repo]

검증
  D1  24/48/96 위험쌍 고유 ID 가 적용·저장(currentRecord→recToRow→rowToRec→docFromRec)·재열기·미리보기에서 100% 보존
  D2  평가값·재검토 라벨·수동 판단 근거가 HTML 미리보기·인쇄·Excel·PDF 모델에 같은 문구로 반영
  D3  근거 상태 라벨(관측/추론/확인 불가/원문)이 화면·저장·출력에 일관, unverifiable 을 녹색 관측으로 표시하지 않음
  D4  부분 결과(coverage.partial) 배너·사유·보완 버튼, 짧은 단순 작업(short_simple) 배너, limitations 저장·출력
  D5  표준 Excel: 쌍마다 G:J·K:L 병합·fitToHeight=0·쪽 번호(1/N·꼬리말)·한계 안내 행·긴 문구 잘림 없음
  D6  PDF: pageCount·fillText 로 마지막 ID·평가·재검토·한계 문구 실제 렌더 확인 / 인쇄 HTML: 「1 / N」·한계 상자
  D7  선택 모드(state.detailLevel)를 바꿔도 저장 detailLevel 은 실제 결과 모드 유지, 재열기 복원
  D8  구버전 저장본(observedStatus 없음)을 관측으로 자동 판정하지 않음(녹색 관찰 표시 없음)
"""
import argparse
import base64
import json
import os
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PHASES = ["1. 작업전", "2. 작업시", "3. 작업종료 후"]


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve(root):
    srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=root))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


MOCK_SUPA = r"""
window.supabase = { createClient: function () { return {
  auth: { getSession: function () { return Promise.resolve({ data: { session: null } }); },
          onAuthStateChange: function () { return { data: { subscription: { unsubscribe: function () {} } } }; } },
  rpc: function () { return Promise.resolve({ data: 'guest', error: null }); },
  from: function () { var q = { select: function () { return q; }, eq: function () { return q; }, order: function () { return q; },
    limit: function () { return q; }, insert: function () { return q; }, update: function () { return q; }, delete: function () { return q; },
    single: function () { return Promise.resolve({ data: null, error: null }); },
    then: function (r) { return Promise.resolve({ data: [], error: null }).then(r); } }; return q; }
}; } };
"""


def build_result(total_pairs, coverage=None, observed=None, lims=None, need=None):
    per = total_pairs // 3
    phases = []
    n = 0
    for pi, name in enumerate(PHASES):
        cnt = per + (1 if pi < total_pairs % 3 else 0)
        rows = []
        for ri in range(cnt):
            n += 1
            hid = "H-%03d" % n
            mid = "M-%03d" % n
            h = {"hazard": "위험 " + hid + " — 회전부 접촉 위험", "measure": "대책 " + mid + " — 설비 정지·잠금 후 점검"}
            if n == 1:
                h.update({"freq": "3", "sev": "3", "score": "9", "grade": "높음",
                          "reviewRequired": "1", "reviewLabel": "AI 제공 점수 보정됨 — 재검토 필요", "aiScore": "1", "aiGrade": "낮음"})
            elif n == 2:
                h.update({"freq": "3", "sev": "3", "score": "5", "grade": "보통", "scoreSource": "manual",
                          "manualScore": "5", "manualGrade": "보통", "manualBasis": "현장 경험상 노출 시간이 짧음",
                          "reviewRequired": "1", "reviewLabel": "수동 전문 판단 — 근거 확인·재검토 필요"})
            row = {"task": "작업 %s %d" % (name, ri + 1), "hazards": [h]}
            if n == 1:
                row.update({"evidence": "IMG_1.jpg", "evidenceStatus": "observed", "evidenceLabel": "관측"})
            elif n == 2:
                row.update({"evidence": "입력정보 기반", "evidenceStatus": "inferred", "evidenceLabel": "추론"})
            elif n == 3:
                row.update({"evidence": "근거 확인 불가 — 전송되지 않은 근거 참조(IMG_9.jpg)", "evidenceStatus": "unverifiable", "evidenceLabel": "확인 불가", "evidenceRaw": "IMG_9.jpg"})
            else:
                row.update({"evidence": "IMG_1.jpg", "evidenceStatus": "observed", "evidenceLabel": "관측"})
            rows.append(row)
        phases.append({"phase": name, "rows": rows})
    return {
        "summary": "합성 상세 결과",
        "flow": ["단계 %d" % i for i in range(1, 9)],
        "phases": phases,
        "observed": observed if observed is not None else ["IMG_1.jpg 에서 작업자 안전모 착용 확인", "가림막 뒤 배관 상태는 추정", "근거 확인 불가 — 전송되지 않은 근거 참조(IMG_9.jpg)"],
        "observedStatus": ["observed", "inferred", "unverifiable"],
        "observedLabels": ["관측", "추론", "확인 불가"],
        "needCheck": need if need is not None else ["현장 확인 — 가림막 뒤 배관"],
        "limitations": lims if lims is not None else [],
        "evidenceSummary": {"sentImages": 1, "observed": total_pairs - 2, "inferred": 1, "unverifiable": 1, "total": total_pairs},
        "coverage": coverage if coverage is not None else {"status": "complete", "sufficient": True, "label": "상세 버전 — 기준 충족", "requested": "detailed", "generated": "detailed", "reasons": [], "notice": "", "nextActions": []},
        "safetyConfirmed": False,
        "requiresSiteCheck": True
    }


PARTIAL_COV = {
    "status": "partial", "sufficient": False, "label": "부분 결과 · 누락 가능",
    "requested": "detailed", "generated": "detailed",
    "reasons": ["작업 Flow 3단계(상세 기준 8~12단계)", "위험·대책 3쌍(상세 기준 20~40쌍, 최소 8쌍)"],
    "notice": "부분 결과 · 누락 가능 — 작업 Flow 3단계. 상세 보완을 다시 요청하거나 현장에서 빠진 위험을 확인해 주세요.",
    "nextActions": ["상세 보완 재요청(사용자 선택)", "현장 확인 항목 확인"]
}
SHORT_SIMPLE_COV = {
    "status": "short_simple", "sufficient": True, "label": "단순 작업 — 근거와 미확인 범위 명시",
    "requested": "detailed", "generated": "detailed", "reasons": [],
    "notice": "단순 작업으로 판단되어 적은 항목만 담았습니다 — 근거와 미확인 범위(현장 확인 필요)를 함께 표시합니다.",
    "nextActions": []
}


class Checks:
    def __init__(self, tag):
        self.tag = tag
        self.rows = []
        self.metrics = {}

    def ok(self, name, cond, detail=""):
        self.rows.append({"name": name, "pass": bool(cond), "detail": str(detail)[:700]})
        print(("PASS " if cond else "FAIL ") + name + ((" — " + str(detail)[:240]) if (not cond and detail) else ""))
        return bool(cond)

    def summary(self):
        p = sum(1 for r in self.rows if r["pass"])
        return {"tag": self.tag, "pass": p, "total": len(self.rows),
                "failed": [r for r in self.rows if not r["pass"]], "checks": self.rows, "metrics": self.metrics}


def new_page(browser, base):
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    page = ctx.new_page()

    def route_handler(route):
        url = route.request.url
        if any(x in url for x in ("fonts.googleapis", "fonts.gstatic", "cdn.jsdelivr", "supabase.co")):
            return route.abort()
        if "/vendor/supabase-js/" in url:
            return route.fulfill(status=200, content_type="application/javascript", body=MOCK_SUPA)
        return route.continue_()

    page.route("**/*", route_handler)
    page.on("dialog", lambda d: d.accept())
    page.goto(base + "/jsa.html?test=1", wait_until="load")
    page.wait_for_function("() => !!(window.JSA && JSA.debugApplyResult)", timeout=15000)
    page.wait_for_timeout(600)
    return ctx, page


def apply_result(page, result, level="detailed", photos=1):
    page.evaluate("""({result, level, photos}) => {
      JSA.debugApplyResult(result, { model: 'stub-model', ms: 10, detailLevel: level }, level, { photosSent: photos, basis: photos > 0 ? 'photo' : 'text' });
    }""", {"result": result, "level": level, "photos": photos})
    page.wait_for_timeout(200)


def run(tag, root):
    srv, port = serve(root)
    base = f"http://127.0.0.1:{port}"
    ck = Checks(tag)

    with sync_playwright() as p:
        exe = os.environ.get("PW_EXE") or "/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell"
        browser = p.chromium.launch(executable_path=exe if os.path.exists(exe) else None, args=["--no-sandbox"])
        ctx, page = new_page(browser, base)

        # ---------------------------------------------------------------- D1 24/48/96
        for total in (24, 48, 96):
            res = build_result(total)
            apply_result(page, res, "detailed")
            out = page.evaluate("""() => {
              const S = JSA.debugStore;
              const doc = S.currentDoc();
              let docPairs = 0, docLast = '', docFirst = '';
              (doc.phases || []).forEach((ph) => (ph.rows || []).forEach((r) => (r.hazards || []).forEach((h) => {
                docPairs++; const m = (h.hazard || '').match(/H-\\d+/); if (m) { docLast = m[0]; if (!docFirst) docFirst = m[0]; }
              })));
              const rec = S.currentRecord();
              const itemPairs = [];
              (rec.items || []).forEach((it) => {
                const hs = (it.hazards && it.hazards.length) ? it.hazards : [{ hazard: it.hazard }];
                hs.forEach((h) => itemPairs.push(h.hazard));
              });
              const row = S.recToRow(rec);
              const back = S.rowToRec(row);
              const doc2 = S.docFromRec(back);
              let rePairs = 0, reLast = '';
              (doc2.phases || []).forEach((ph) => (ph.rows || []).forEach((r) => (r.hazards || []).forEach((h) => {
                rePairs++; const m = (h.hazard || '').match(/H-\\d+/); if (m) reLast = m[0];
              })));
              const wf = row.workflow || {};
              return { docPairs, docFirst, docLast, itemPairs: itemPairs.length, rePairs, reLast, detailLevel: rec.detailLevel,
                rowDetail: row.detail_level, wfObs: (wf.analysis && wf.analysis.observedStatus || []).length,
                wfLim: (wf.analysis && wf.analysis.limitations || []).length, wfLimArr: !!(wf.analysis && Array.isArray(wf.analysis.limitations)), wfCov: !!(wf.analysis && wf.analysis.coverage),
                reMeta: (doc2.analysisMeta && doc2.analysisMeta.observedStatus || []).length,
                preview: document.getElementById('previewInner').innerHTML,
                itemHazAll: rec.items.every((it) => Array.isArray(it.hazards) && it.hazards.length >= 1) };
            }""")
            ck.ok(f"D1 상세 {total}쌍 적용 — 화면 상태 쌍 수 100% 보존(첫 H-001·끝 H-{total:03d})",
                  out["docPairs"] == total and out["docFirst"] == "H-001" and out["docLast"] == "H-%03d" % total,
                  {k: out[k] for k in ("docPairs", "docFirst", "docLast")})
            ck.ok(f"D1 상세 {total}쌍 저장(recToRow→rowToRec→docFromRec) 왕복 100% 보존 · detail_level=detailed",
                  out["itemPairs"] == total and out["rePairs"] == total and out["reLast"] == "H-%03d" % total and out["detailLevel"] == "detailed" and out["rowDetail"] == "detailed",
                  {k: out[k] for k in ("itemPairs", "rePairs", "reLast", "detailLevel", "rowDetail")})
            ck.ok(f"D1 상세 {total}쌍 저장 레코드에 observedStatus·limitations 배열·coverage 보존 + 미리보기에 마지막 ID",
                  out["wfObs"] == 3 and out["wfLimArr"] and out["wfCov"] and out["reMeta"] == 3 and ("H-%03d" % total) in out["preview"],
                  {"wfObs": out["wfObs"], "wfLimArr": out["wfLimArr"], "wfCov": out["wfCov"], "reMeta": out["reMeta"]})

        # ---------------------------------------------------------------- D2/D3/D4 96쌍 + 부분 결과 + 라벨
        lims = ["부분 결과 · 누락 가능 — 작업 Flow 3단계(상세 기준 8~12단계). 상세 보완을 다시 요청하거나 현장에서 빠진 위험을 확인해 주세요."]
        res96 = build_result(96, coverage=PARTIAL_COV, lims=lims, need=["상세 버전 보완 확인 필요 — 작업 Flow 3단계"])
        apply_result(page, res96, "detailed")
        notes = page.evaluate("() => document.getElementById('aiNotes').innerHTML")
        ck.ok("D4 부분 결과: 화면에 「부분 결과 · 누락 가능」 배너·사유·보완 버튼 표시(자동 반복 아님)", 'data-coverage-status="partial"' in notes and "부분 결과 · 누락 가능" in notes and "상세 버전으로 한 번 더 보완" in notes and "작업 Flow 3단계" in notes)
        ck.ok("D3 관측 라벨: 관측 1건만 녹색 관측 그룹, 추론·확인 불가는 별도 그룹(녹색 관측으로 표시하지 않음)",
              'data-obs-group="observed"' in notes and notes.count('data-obs-status="observed"') == 1
              and 'data-obs-status="inferred"' in notes and 'data-obs-status="unverifiable"' in notes
              and "확인 불가 항목" in notes and "AI 추론 — 현장 확인 필요" in notes,
              {"obs": notes.count('data-obs-status="observed"'), "inf": notes.count('data-obs-status="inferred"'), "unv": notes.count('data-obs-status="unverifiable"')})
        # 관측 그룹 안에 unverifiable 문장이 들어가 있지 않은지(그룹 분리)
        grouped = page.evaluate("""() => {
          const g = document.querySelector('#aiNotes [data-obs-group="observed"]');
          const u = document.querySelector('#aiNotes [data-obs-group="unverifiable"]');
          const inf = document.querySelector('#aiNotes [data-obs-group="inferred"]');
          return { g: g ? g.textContent : '', u: u ? u.textContent : '', i: inf ? inf.textContent : '' };
        }""")
        ck.ok("D3 관측 그룹에는 관측 문장만, 확인 불가 문장은 확인 불가 그룹에만(추론은 추론 그룹)",
              "안전모" in grouped["g"] and "가림막" not in grouped["g"] and "IMG_9" not in grouped["g"]
              and "IMG_9" in grouped["u"] and "안전모" not in grouped["u"] and "가림막" not in grouped["u"]
              and "가림막" in grouped["i"] and "안전모" not in grouped["i"], grouped)
        ck.ok("D4 limitations(미확인 사유)가 화면에 표시", "분석 한계·미확인 사유" in notes and "작업 Flow 3단계" in notes)

        # D2/D3 표준 출력 공통 문구 — HTML 미리보기
        html = page.evaluate("() => document.getElementById('previewInner').innerHTML")
        ck.ok("D2 HTML: 평가·재검토 라벨(보정·원래 AI 값 / 수동 판단·근거) 반영",
              "[평가] 빈도 3 · 강도 3 · 위험도 9 · 등급 높음" in html and "재검토: AI 제공 점수 보정됨 — 재검토 필요 (AI 원래값 위험도 1 · 등급 낮음)" in html
              and "재검토: 수동 전문 판단 — 근거 확인·재검토 필요 — 근거: 현장 경험상 노출 시간이 짧음" in html,
              {"eval": "[평가] 빈도 3 · 강도 3 · 위험도 9 · 등급 높음" in html, "review": "재검토:" in html})
        ck.ok("D3 HTML: 근거에 상태 라벨([관측]/[추론]/[확인 불가]) + 원문 보존",
              "근거: [관측] IMG_1.jpg" in html and "근거: [추론] 입력정보 기반" in html and "근거: [확인 불가] 근거 확인 불가 — 전송되지 않은 근거 참조(IMG_9.jpg) (원문: IMG_9.jpg)" in html,
              {"obs": "[관측] IMG_1.jpg" in html, "inf": "[추론] 입력정보 기반" in html, "unv": "(원문: IMG_9.jpg)" in html})
        ck.ok("D4 HTML: 문서 하단에 분석 한계·미확인 사유 상자(부분 결과 문구 포함)",
              'class="jsa-limits"' in html and "부분 결과 · 누락 가능" in html)

        # ---------------------------------------------------------------- D5 Excel (96쌍·부분 결과)
        xl = page.evaluate("""async () => {
          try {
            const b64 = await JSA.debugXlsxBase64();
            const bin = atob(b64); const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const wb = new window.ExcelJS.Workbook(); await wb.xlsx.load(bytes.buffer);
            const ws = wb.worksheets[0];
            const g = [], k = [], d = [];
            ws.eachRow({ includeEmpty: false }, (row, n) => {
              if (n <= 22) return;
              const aVal = String(row.getCell('A').value || '');
              if (/^※/.test(aVal)) return;
              const gv = row.getCell('G').value, kv = row.getCell('K').value, dv = row.getCell('D').value;
              if (gv != null && String(gv).trim()) g.push({ r: n, v: String(gv) });
              if (kv != null && String(kv).trim()) k.push({ r: n, v: String(kv) });
              if (dv != null && String(dv).trim()) d.push({ r: n, v: String(dv) });
            });
            const merges = (ws.model && ws.model.merges) || [];
            const rowOf = (m) => Number(String(m).match(/(\d+)/)[1]);
            const gj = merges.filter((m) => /^G\\d+:J\\d+$/.test(m) && rowOf(m) > 22).length;
            const kl = merges.filter((m) => /^K\\d+:L\\d+$/.test(m) && rowOf(m) > 22).length;
            const notes = [];
            ws.eachRow({ includeEmpty: false }, (row, n) => {
              const v = row.getCell('A').value;
              if (n > 22 && v != null && /^※/.test(String(v))) notes.push(String(v));
            });
            return { ok: true, gCount: g.length, kCount: k.length, lastG: (g[g.length - 1] || {}).v || '', firstG: (g[0] || {}).v || '',
              firstD: (d[0] || {}).v || '', dAll: d.map((x) => x.v).join(String.fromCharCode(10)), gj, kl, pageSetup: ws.pageSetup || {}, footer: (ws.headerFooter && ws.headerFooter.oddFooter) || '',
              L4: ws.getCell('L4').value, notes, printArea: ws.pageSetup && ws.pageSetup.printArea };
          } catch (e) { return { ok: false, err: String((e && e.message) || e) }; }
        }""")
        if xl.get("ok"):
            ck.ok("D5 Excel: 96쌍 모두 한 줄씩(G 96·K 96) — 마지막 H-096 보존·평가/재검토 문구",
                  xl["gCount"] == 96 and xl["kCount"] == 96 and "H-096" in xl["lastG"] and "[평가] 빈도 3 · 강도 3 · 위험도 9 · 등급 높음" in xl["firstG"] and "재검토: AI 제공 점수 보정됨" in xl["firstG"],
                  {"g": xl["gCount"], "k": xl["kCount"], "last": xl["lastG"][:40], "first": xl["firstG"][:80]})
            ck.ok("D5 Excel: 위험요소 쌍마다 G:J·K:L 병합(96행씩)",
                  xl["gj"] == 96 and xl["kl"] == 96, {"gj": xl["gj"], "kl": xl["kl"]})
            ps = xl["pageSetup"]
            ck.ok("D5 Excel: fitToPage·fitToWidth=1·fitToHeight=0(사용자 템플릿 덮어씀)·printTitlesRow",
                  ps.get("fitToPage") is True and ps.get("fitToWidth") == 1 and ps.get("fitToHeight") == 0 and str(ps.get("printTitlesRow", "")).startswith("22:"),
                  {"fitToPage": ps.get("fitToPage"), "fitToWidth": ps.get("fitToWidth"), "fitToHeight": ps.get("fitToHeight"), "titles": ps.get("printTitlesRow")})
            ck.ok("D5 Excel: 헤더 Page 칸 고정 '1' 아님(1 / N)·인쇄 꼬리말 Page &P / &N",
                  isinstance(xl["L4"], str) and xl["L4"].startswith("1 / ") and xl["L4"] != "1 / 1" and "Page &P / &N" in xl["footer"], {"L4": xl["L4"], "footer": xl["footer"]})
            ck.ok("D5 Excel: 분석 한계·부분 결과 안내 행이 표에 포함",
                  any("부분 결과 · 누락 가능" in x for x in xl["notes"]) and any("작업 Flow 3단계" in x for x in xl["notes"]), xl["notes"][:2])
            ck.ok("D5 Excel: 근거 상태 라벨([관측]/[추론]/[확인 불가])이 근거 칸에 표기",
                  "[관측] IMG_1.jpg" in xl["dAll"] and "[추론] 입력정보 기반" in xl["dAll"] and "[확인 불가]" in xl["dAll"] and "(원문: IMG_9.jpg)" in xl["dAll"],
                  xl["firstD"][:120])
        else:
            ck.ok("D5 Excel 생성·분석", False, xl)

        # ---------------------------------------------------------------- D6 PDF fillText·pageCount / 인쇄 HTML 「1 / N」
        pdf = page.evaluate("""() => {
          const model = JSA.debugPrintModel(true);
          const note = model.note || '';
          const allH = []; let pairCount = 0;
          (model.phases || []).forEach((ph) => (ph.rows || []).forEach((r) => (r.hazards || []).forEach((h) => { pairCount++; allH.push(h.hazard || ''); })));
          const pageCount = window.JSAPdf && JSAPdf.pageCount ? JSAPdf.pageCount(model) : 0;
          const logged = [];
          const orig = CanvasRenderingContext2D.prototype.fillText;
          CanvasRenderingContext2D.prototype.fillText = function (t, x, y) { logged.push(String(t)); return orig.apply(this, arguments); };
          try { const cs = JSAPdf.canvases(model, {}); } catch (e) { logged.push('ERR:' + (e && e.message)); }
          CanvasRenderingContext2D.prototype.fillText = orig;
          return { pairCount, lastH: allH[allH.length - 1] || '', firstH: allH[0] || '', note, pageCount, loggedLen: logged.length,
            hasLast: logged.some((x) => x.indexOf('H-096') >= 0), hasFirst: logged.some((x) => x.indexOf('H-001') >= 0),
            hasEval: logged.some((x) => x.indexOf('[평가]') >= 0), hasReview: logged.some((x) => x.indexOf('재검토') >= 0),
            hasLimits: logged.some((x) => x.indexOf('부분 결과') >= 0 || x.indexOf('누락 가능') >= 0),
            hasUnver: logged.some((x) => x.indexOf('확인 불가') >= 0), sample: logged.filter((x) => /H-|평가|재검토|부분 결과/.test(x)).slice(0, 6) };
        }""")
        ck.ok("D6 PDF 모델: 96쌍 보존·마지막 H-096·평가/재검토 문구·한계 note 포함",
              pdf["pairCount"] == 96 and "H-096" in pdf["lastH"] and "[평가]" in pdf["firstH"] and "재검토" in pdf["firstH"] and "부분 결과 · 누락 가능" in pdf["note"],
              {k: pdf[k] for k in ("pairCount", "pageCount", "lastH")})
        ck.ok("D6 PDF 렌더(fillText): 여러 쪽(pageCount>1)에 H-001·H-096·[평가]·재검토·확인 불가·부분 결과 문구가 실제 그려짐",
              pdf["pageCount"] >= 2 and pdf["hasFirst"] and pdf["hasLast"] and pdf["hasEval"] and pdf["hasReview"] and pdf["hasUnver"] and pdf["hasLimits"],
              {k: pdf[k] for k in ("hasFirst", "hasLast", "hasEval", "hasReview", "hasUnver", "hasLimits", "pageCount", "loggedLen")})
        pr = page.evaluate("""() => {
          const doc = JSA.debugStore.currentDoc();
          const html = JSA.debugStore.formHtml(doc, { withEvidence: true, noRowspan: true, forPrint: true });
          const m = html.match(/data-page-no="1"[^>]*>([^<]*)</);
          return { pageText: m ? m[1] : '', hasLimits: html.indexOf('class="jsa-limits"') >= 0, hasH96: html.indexOf('H-096') >= 0,
            hasEval: html.indexOf('[평가] 빈도 3') >= 0, hasReview: html.indexOf('재검토: AI 제공 점수 보정됨') >= 0, hasUnver: html.indexOf('[확인 불가]') >= 0,
            totalPages: (window.JSAPdf && JSAPdf.pageCount) ? JSAPdf.pageCount(JSA.debugPrintModel(true)) : 0 };
        }""")
        ck.ok("D6 인쇄 HTML: 헤더 Page 가 「1 / N」(고정 1 아님)·한계 상자·H-096·평가·재검토·확인 불가 문구",
              pr["pageText"] == "1 / %d" % pr["totalPages"] and pr["totalPages"] >= 2 and pr["hasLimits"] and pr["hasH96"] and pr["hasEval"] and pr["hasReview"] and pr["hasUnver"], pr)

        # ---------------------------------------------------------------- D7 재열기·모드 일치
        reopen = page.evaluate("""() => {
          const S = JSA.debugStore;
          const rec = S.currentRecord();
          const saved = S.saveToLocal(rec);
          const okOpen = S.openRecord(saved);
          const notes = document.getElementById('aiNotes').innerHTML;
          const covBanner = notes.indexOf('data-coverage-status="partial"') >= 0;
          const unv = notes.indexOf('data-obs-status="unverifiable"') >= 0;
          const obsGreen = (notes.match(/data-obs-status="observed"/g) || []).length;
          /* 선택 모드만 바꾼 뒤 저장해도 detailLevel 은 실제 결과 모드를 유지 */
          JSA.state.detailLevel = 'simple';
          const rec2 = S.currentRecord();
          return { okOpen, covBanner, unv, obsGreen, detailAfterSwitch: rec2.detailLevel, detailRow: S.recToRow(rec2).detail_level,
            savedDetail: saved.detailLevel, previewH96: document.getElementById('previewInner').innerHTML.indexOf('H-096') >= 0 };
        }""")
        ck.ok("D7 저장본 재열기: 부분 결과 배너·확인 불가 라벨·관측 1건 유지, H-096 미리보기 보존",
              reopen["okOpen"] is True and reopen["covBanner"] and reopen["unv"] and reopen["obsGreen"] == 1 and reopen["previewH96"],
              reopen)
        ck.ok("D7 선택 모드를 simple 로 바꿔도 저장 detailLevel 은 실제 결과 모드(detailed) 유지",
              reopen["savedDetail"] == "detailed" and reopen["detailAfterSwitch"] == "detailed" and reopen["detailRow"] == "detailed", reopen)
        page.evaluate("() => { JSA.state.detailLevel = 'simple'; }")
        apply_result(page, build_result(9, coverage=None), "simple")
        modes = page.evaluate("""() => { const S = JSA.debugStore; const r = S.currentRecord(); return { d: r.detailLevel, row: S.recToRow(r).detail_level }; }""")
        ck.ok("D7 간단 모드 결과는 detailLevel=simple 로 저장(모드 일치)", modes["d"] == "simple" and modes["row"] == "simple", modes)

        # ---------------------------------------------------------------- D4 short_simple 배너
        apply_result(page, build_result(9, coverage=SHORT_SIMPLE_COV, lims=[SHORT_SIMPLE_COV["notice"]], need=["현장 확인(단순 작업 선언) — 가림막 뒤 배관"]), "detailed")
        sn = page.evaluate("() => ({notes: document.getElementById('aiNotes').innerHTML, html: document.getElementById('previewInner').innerHTML, doc: JSA.debugStore.currentDoc().analysisMeta || {}})")
        ck.ok("D4 단순 작업 선언: short_simple 배너 표시(부분 결과 배너 아님)·억지로 늘리지 않음 문구·현장 확인 항목",
              'data-coverage-status="short_simple"' in sn["notes"] and 'data-coverage-status="partial"' not in sn["notes"] and "단순 작업" in sn["notes"] and "현장 확인(단순 작업 선언)" in sn["notes"], sn["notes"][:160])
        ck.ok("D4 단순 작업: 한계·미확인 문구가 저장(analysisMeta)·출력(HTML)에도 남음",
              "단순 작업" in " ".join(sn["doc"].get("limitations") or []) and "단순 작업" in sn["html"])

        # ---------------------------------------------------------------- D8 구버전 저장본
        legacy = page.evaluate("""() => {
          const S = JSA.debugStore;
          const rec = { id: 'loc-legacy-1', origin: 'local', meta: { docNo: 'HSE-JSA-2026-901', rev: '0', taskName: '구버전 문서' },
            flow: ['준비'], items: [{ phase: '1. 작업전', task: '확인', hazard: '전도', measure: '정리', evidence: 'IMG_OLD.jpg' }],
            detailLevel: 'simple', status: 'draft', basis: 'photo', textOnly: false, photosSent: 1,
            workflow: { analysis: { v: 1, basis: 'photo', photosSent: 1, textOnly: false, observed: ['사진 속 작업자 위치'], needCheck: [] } }, createdAt: '', updatedAt: '' };
          const saved = S.saveToLocal(rec);
          const ok = S.openRecord(saved);
          const notes = document.getElementById('aiNotes').innerHTML;
          return { ok, notes, green: notes.indexOf('사진에서 확인된 사실') >= 0, unknown: notes.indexOf('구분 정보 없는 이전 결과') >= 0,
            obsGreen: (notes.match(/data-obs-status="observed"/g) || []).length };
        }""")
        ck.ok("D8 구버전 저장본(observedStatus 없음) 재열기: 관측으로 자동 판정하지 않고 「구분 정보 없음」으로 표시(녹색 관찰 0)",
              legacy["ok"] is True and not legacy["green"] and legacy["unknown"] and legacy["obsGreen"] == 0, {"green": legacy["green"], "unknown": legacy["unknown"]})

        browser.close()
    srv.shutdown()

    out_dir = os.path.join(ROOT, "verification", "issue34-jsa-file-detailed", "results")
    os.makedirs(out_dir, exist_ok=True)
    summ = ck.summary()
    with open(os.path.join(out_dir, f"detailed-export-{tag}.json"), "w", encoding="utf-8") as f:
        json.dump(summ, f, ensure_ascii=False, indent=1)
    print(f"\n{summ['pass']}/{summ['total']} passed (tag={tag})")
    if summ["failed"]:
        for x in summ["failed"]:
            print(" FAILED: " + x["name"] + " — " + x["detail"][:300])
        sys.exit(1)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--tag", default="after")
    ap.add_argument("--root", default=ROOT)
    a = ap.parse_args()
    run(a.tag, a.root)
