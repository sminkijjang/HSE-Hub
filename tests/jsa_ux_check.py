#!/usr/bin/env python3
"""AI JSA UX 개선(2026-12-16) 실측 — 새로 작성 · 새 번호 · 내 양식 · 미리보기 맞춤/확대/직접 수정 · 뒤로 알약.

무엇을 재는가 (사용자 제보 5건 + 보너스 1건)
  1) 「새로 작성」을 누르면 입력칸·사진·AI 초안·검토 체크·저장 패널·미리보기·문서번호가 모두 비워진다
  2) 새 사진으로 다시 생성하면 새 Doc No.가 자동 채번되고, 저장된 번호와 겹치지 않는다
     (+ 저장 패널을 열 때 이미 저장된 번호면 미사용 다음 번호로 바꿔 준다 · 「새 번호」 버튼)
  3) 회사 양식(.xlsx)을 올리면 그 양식의 라벨 칸·분석표에 값이 채워지고, 내려받은 파일에도 그 값이 있다
  4) 미리보기가 창 너비에 맞춰 나오고(가로 잘림 0px), 확대·축소되며 축소 하한은 창에 맞춤이다
  5) 미리보기 칸을 눌러 고친 내용이 JSA 데이터(state.doc)·Excel 출력에 들어간다
  6) 모바일에서 「← 뒤로」 알약이 「전송 전 민감정보 가림」 카드 문구를 덮지 않는다

AI 분석은 /api/jsa-analyze 를 테스트 안에서 가짜 응답으로 바꿔 끼운다(실제 AI 호출 0회).

사용
  python3 tests/jsa_ux_check.py --tag after
결과
  deliverables/pr-jsa-ux/<tag>/metrics.json
  deliverables/pr-jsa-ux/<tag>/*.png
  deliverables/pr-jsa-ux/<tag>/company-jsa-form.xlsx (원본 양식) · *-formfit-result.xlsx (채워 내려받은 결과)
"""
import argparse
import json
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_BASE = os.path.join(ROOT, "deliverables", "pr-jsa-ux")
VIEWPORTS = {
    "pc": {"width": 1440, "height": 900},
    "mo": {"width": 390, "height": 844},
}

AI_RESULT = {
    "ok": True,
    "detailLevel": "simple",
    "model": "test-stub",
    "ms": 1500,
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


def make_template(path):
    """회사 JSA 양식 모양의 .xlsx — 병합·서식·표 머리행이 있는 전형적인 서식."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    ws = wb.active
    ws.title = "JSA양식"
    thin = Side(style="thin", color="FF000000")
    box = Border(left=thin, right=thin, top=thin, bottom=thin)
    center = Alignment(horizontal="center", vertical="center", wrap_text=True)

    ws.merge_cells("A1:L2")
    ws["A1"] = "위험성평가서 (Job Safety Analysis)"
    ws["A1"].font = Font(name="맑은 고딕", size=16, bold=True)
    ws["A1"].alignment = center

    def label(cell_range, text):
        ws.merge_cells(cell_range)
        first = ws[cell_range.split(":")[0]]
        first.value = text
        first.font = Font(name="맑은 고딕", size=10, bold=True)
        first.alignment = center
        first.fill = PatternFill("solid", fgColor="FFE2E8F0")
        for row in ws[cell_range]:
            for c in row:
                c.border = box

    def value(cell_range):
        ws.merge_cells(cell_range)
        first = ws[cell_range.split(":")[0]]
        first.alignment = Alignment(vertical="center", wrap_text=True)
        first.font = Font(name="맑은 고딕", size=10)
        for row in ws[cell_range]:
            for c in row:
                c.border = box

    label("A3:C3", "작업명")
    value("D3:L3")
    label("A4:C4", "공정")
    value("D4:F4")
    label("G4:H4", "작업일자")
    value("I4:L4")
    label("A5:B5", "작성자")
    value("C5:D5")
    label("E5:F5", "부서")
    value("G5:L5")
    label("A6:C6", "개인보호구")
    value("D6:L6")
    label("A7:C7", "작업순서(Flow)")
    value("D7:L8")
    label("A9:B9", "구분")
    label("C9:E9", "작업내용")
    label("F9:I9", "위험요소")
    label("J9:L9", "안전대책")
    for r in range(10, 15):
        for col in range(1, 13):
            c = ws.cell(row=r, column=col)
            c.border = box
            c.alignment = Alignment(vertical="top", wrap_text=True)
            c.font = Font(name="맑은 고딕", size=9)

    for i, w in enumerate([10, 8, 14, 14, 14, 16, 16, 16, 10, 16, 20, 18], start=1):
        ws.column_dimensions[get_column_letter(i)].width = w
    wb.save(path)
    return path


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve():
    handler = partial(Quiet, directory=ROOT)
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def block_external(route):
    url = route.request.url
    if "supabase.co" in url or "fonts.googleapis" in url or "fonts.gstatic" in url:
        return route.abort()
    return route.continue_()


def stub_ai(route):
    route.fulfill(status=200, content_type="application/json", body=json.dumps(AI_RESULT, ensure_ascii=False))


def fit_metrics(page):
    return page.evaluate("""() => {
      const wrap = document.getElementById('previewWrap');
      const stage = document.getElementById('previewStage');
      const inner = document.getElementById('previewInner');
      if (!wrap || !stage || !inner) return null;
      const wr = wrap.getBoundingClientRect();
      const tbl = inner.querySelector('table');
      const tr = tbl ? tbl.getBoundingClientRect() : null;
      const padL = parseFloat(getComputedStyle(wrap).paddingLeft) || 0;
      const padR = parseFloat(getComputedStyle(wrap).paddingRight) || 0;
      return {
        wrapClientW: wrap.clientWidth,
        wrapScrollW: wrap.scrollWidth,
        stageW: Math.round(stage.getBoundingClientRect().width),
        tableLeft: tr ? Math.round(tr.left - (wr.left + padL)) : null,
        tableRightOverflow: tr ? Math.round(tr.right - (wr.right - padR)) : null,
        clippedPx: tr ? Math.max(0, Math.round(wr.left + padL - tr.left)) + Math.max(0, Math.round(tr.right - (wr.right - padR))) : null,
        zoomLabel: (document.getElementById('pvZoomLabel') || {}).textContent,
        transform: getComputedStyle(inner).transform
      };
    }""")


def gen(page, photo, task):
    page.evaluate("""([photo, task]) => {
      JSA.state.photos = [{name: photo, mimeType:'image/jpeg', b64:'', dataUrl:'', w:800, h:600, sizeKB:88}];
      document.getElementById('fTaskName').value = task;
      document.getElementById('fSite').value = '○○화학 1공장';
      document.getElementById('fProcess').value = '제2 원료이송';
    }""", [photo, task])
    page.click("#btnAnalyze")
    page.wait_for_selector("#secResult:not(.hidden)", timeout=20000)
    page.wait_for_timeout(700)
    return page.evaluate("() => ({docNo: document.getElementById('fDocNo').value})")


def run(tag):
    out = os.path.join(OUT_BASE, tag)
    os.makedirs(out, exist_ok=True)
    tpl = make_template(os.path.join(out, "company-jsa-form.xlsx"))
    server, port = serve()
    base = f"http://127.0.0.1:{port}"
    metrics = {}

    with sync_playwright() as p:
        browser = p.chromium.launch()
        for view, size in VIEWPORTS.items():
            ctx = browser.new_context(viewport=size, device_scale_factor=2,
                                      is_mobile=(view == "mo"), has_touch=(view == "mo"))
            page = ctx.new_page()
            page.route("**/*", block_external)
            page.route("**/api/jsa-analyze*", stub_ai)
            page.on("dialog", lambda d: d.accept())
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(base + "/jsa.html?test=1", wait_until="load")
            page.wait_for_timeout(1200)

            m = {}
            m["fresh"] = page.evaluate("""() => ({
              docNoPlaceholder: (document.getElementById('fDocNo')||{}).placeholder,
              newBtnVisible: !!(document.getElementById('btnNewDoc') && document.getElementById('btnNewDoc').offsetParent),
              resultHidden: document.getElementById('secResult').classList.contains('hidden')
            })""")

            # ---- ① 1차 생성(사진 A)
            m["doc1"] = gen(page, "IMG_A.jpg", "외벽 사다리 점검")
            m["doc1"]["savedYet"] = page.evaluate("() => (JSA.state.docs||[]).map(d => d.meta && d.meta.docNo)")

            # ---- ④ 미리보기 맞춤 · 확대/축소
            page.evaluate("document.getElementById('previewWrap').scrollIntoView({block:'center'})")
            page.wait_for_timeout(500)
            m["fit"] = fit_metrics(page)
            page.locator("#previewWrap").screenshot(path=os.path.join(out, f"{view}-04a-preview-fit.png"))
            page.click("#pvZoomIn"); page.click("#pvZoomIn")
            page.wait_for_timeout(300)
            m["zoomedIn"] = fit_metrics(page)
            page.locator("#previewWrap").screenshot(path=os.path.join(out, f"{view}-04b-preview-zoom-in.png"))
            for _ in range(6):
                page.click("#pvZoomOut")
            page.wait_for_timeout(300)
            m["zoomedOut"] = fit_metrics(page)

            if view == "mo":
                page.evaluate("document.getElementById('previewWrap').scrollIntoView({block:'center'})")
                page.wait_for_timeout(300)
                page.locator('#previewInner td[data-field="hazard"]').first.click()
                page.wait_for_timeout(400)
                page.screenshot(path=os.path.join(out, "mo-05a-edit-sheet.png"))
                page.fill("#pvEditText", "미리보기에서 고친 위험요소")
                page.click("#pvEditSave")
                path_used = "sheet"
                sheet_open = True
            else:
                page.locator('#previewInner td[data-field="hazard"]').first.click()
                page.wait_for_timeout(300)
                sheet_open = False
                page.keyboard.press("Control+a")
                page.keyboard.type("미리보기에서 고친 위험요소")
                page.keyboard.press("Control+Enter")
                path_used = "inline"
            page.wait_for_timeout(800)
            m["inlineEdit"] = page.evaluate("""() => {
              const d = JSA.currentDoc();
              const r = (d.phases[0].rows||[])[0] || {};
              const ta = document.querySelector('#phaseEditors textarea[data-cell$="hazard"]');
              return {hazardInDoc: (r.hazards||[{}])[0].hazard,
                      previewHas: (document.getElementById('previewInner').innerText||'').includes('미리보기에서 고친 위험요소'),
                      editorTextareaHas: !!(ta && ta.value.includes('미리보기에서 고친 위험요소'))};
            }""")
            m["inlineEdit"]["path"] = path_used
            m["inlineEdit"]["editSheetOpened"] = sheet_open
            page.screenshot(path=os.path.join(out, f"{view}-05-inline-edit.png"))

            # 수정 내용이 Excel 출력에도 들어가는지(검토 완료 체크 후 내려받기)
            page.locator("#chkReviewed2").check()
            page.wait_for_timeout(200)
            with page.expect_download(timeout=30000) as dl:
                page.click("#btnXlsx")
            xpath = os.path.join(out, f"{view}-standard-excel.xlsx")
            dl.value.save_as(xpath)
            m["excelExport"] = {"path": xpath, "name": dl.value.suggested_filename}

            # 수정 내용이 PDF 출력에도 들어가는지
            try:
                with page.expect_download(timeout=60000) as dlp:
                    page.click("#btnPdf")
                ppath = os.path.join(out, f"{view}-standard.pdf")
                dlp.value.save_as(ppath)
                m["pdfExport"] = {"path": ppath, "size": os.path.getsize(ppath),
                                  "printModelHasEdit": page.evaluate("""() => {
                                    try { return JSON.stringify(JSA.debugPrintModel()).includes('미리보기에서 고친 위험요소'); }
                                    catch (e) { return false; }
                                  }""")}
            except Exception as e:
                m["pdfExport"] = {"error": str(e)[:200]}

            # ---- ② 저장 → 새 사진으로 다시 생성하면 새 번호
            page.click("#btnSave")
            page.wait_for_timeout(400)
            m["savePanel1"] = page.evaluate("() => document.getElementById('svDocNo').value")
            page.click("#btnSaveGo")
            page.wait_for_timeout(1600)
            m["saved1"] = page.evaluate("""() => ({currentDocNo: ((JSA.state.current||{}).meta||{}).docNo || '',
                 docs: (JSA.state.docs||[]).map(d => d.meta && d.meta.docNo)})""")
            # 같은 문서를 다시 저장(덮어쓰기)하면 번호가 바뀌지 않고 그대로 저장된다
            page.click("#btnSave")
            page.wait_for_timeout(300)
            page.click("#btnSaveGo")
            page.wait_for_timeout(1800)
            m["overwrite"] = page.evaluate("""() => ({docNo: ((JSA.state.current||{}).meta||{}).docNo || '',
                 docs: (JSA.state.docs||[]).map(d => d.meta && d.meta.docNo),
                 toast: (document.getElementById('toast').innerText||'')})""")
            m["doc2"] = gen(page, "IMG_B.jpg", "컨베이어 롤러 청소")
            m["doc2"]["isNewNumber"] = (m["doc2"]["docNo"] != m["doc1"]["docNo"])
            m["doc2"]["collidesWithSaved"] = m["doc2"]["docNo"] in (m["saved1"]["docs"] or [])

            # 2차 문서도 저장 → 저장 패널을 열면 이미 저장된 번호가 아니라 다음 번호가 나온다
            page.click("#btnSave")
            page.wait_for_timeout(300)
            m["savePanel2"] = page.evaluate("() => document.getElementById('svDocNo').value")
            page.click("#btnSaveGo")
            page.wait_for_timeout(1600)
            m["saved2"] = page.evaluate("() => (JSA.state.docs||[]).map(d => d.meta && d.meta.docNo)")
            page.click("#btnSave")
            page.wait_for_timeout(600)
            m["savePanel3"] = page.evaluate("""() => ({docNo: document.getElementById('svDocNo').value,
                 hint: (document.getElementById('svHint').innerText||'')})""")
            # 이미 저장된 "다른" 문서의 번호를 넣고 닫았다 다시 열면 미사용 번호로 바꿔 준다
            other = m["saved1"]["docs"][0]
            page.fill("#svDocNo", other)
            page.click("#btnSaveClose")
            page.click("#btnSave")
            page.wait_for_timeout(700)
            m["dedupeOnOpen"] = page.evaluate("""() => ({docNo: document.getElementById('svDocNo').value,
                 hint: (document.getElementById('svHint').innerText||'')})""")
            # 그 번호 그대로 저장해도 거절하지 않고 미사용 번호로 저장된다
            page.fill("#svDocNo", other)
            page.click("#btnSaveGo")
            page.wait_for_timeout(1800)
            m["dedupeOnSave"] = page.evaluate("""() => ({currentDocNo: ((JSA.state.current||{}).meta||{}).docNo || '',
                 svDocNo: document.getElementById('svDocNo').value,
                 docs: (JSA.state.docs||[]).map(d => d.meta && d.meta.docNo),
                 toast: (document.getElementById('toast').innerText||''),
                 hint: (document.getElementById('svHint').innerText||'')})""")
            # 「새 번호」 버튼 — 목록에 없는 다음 번호를 다시 따온다
            page.evaluate("() => { document.getElementById('svDocNo').value = 'HSE-JSA-2026-009'; }")
            page.click("#btnNewNo")
            page.wait_for_timeout(800)
            m["newNoBtn"] = page.evaluate("""() => ({svDocNo: document.getElementById('svDocNo').value,
                 fDocNo: document.getElementById('fDocNo').value})""")
            page.screenshot(path=os.path.join(out, f"{view}-02-save-new-number.png"))
            page.click("#btnSaveClose")

            # ---- ① 새로 작성 : 모두 비워진다
            page.click("#btnNewDoc")
            page.wait_for_timeout(1000)
            m["reset"] = page.evaluate("""() => ({
              taskName: document.getElementById('fTaskName').value,
              site: document.getElementById('fSite').value,
              process: document.getElementById('fProcess').value,
              docNo: document.getElementById('fDocNo').value,
              rev: document.getElementById('fRev').value,
              photos: (JSA.state.photos||[]).length,
              doc: !!JSA.state.doc,
              current: !!JSA.state.current,
              reference: !!JSA.state.reference,
              resultHidden: document.getElementById('secResult').classList.contains('hidden'),
              savePanelHidden: document.getElementById('savePanel').classList.contains('hidden'),
              reviewed: document.getElementById('chkReviewed').checked,
              previewEmpty: (document.getElementById('previewInner').innerHTML||'').trim() === '',
              flowEditorEmpty: (document.getElementById('flowEditor').innerHTML||'').trim() === '',
              phaseEditorsEmpty: (document.getElementById('phaseEditors').innerHTML||'').trim() === '',
              batchItems: (JSA.state.batch.items||[]).length,
              docsKept: (JSA.state.docs||[]).map(d => d.meta && d.meta.docNo)
            })""")
            page.evaluate("document.getElementById('btnNewDoc').scrollIntoView({block:'center'})")
            page.wait_for_timeout(300)
            page.screenshot(path=os.path.join(out, f"{view}-01-new-doc.png"))

            # ---- ③ 내 양식(.xlsx) 업로드 → 맞춤 결과
            gen(page, "IMG_C.jpg", "외벽 사다리 점검")
            page.evaluate("document.getElementById('formFitBox').open = true")
            page.set_input_files("#formFitInput", tpl)
            page.wait_for_timeout(4000)
            m["formFit"] = page.evaluate("""() => ({
              status: (document.getElementById('formFitStatus').innerText||'').trim().slice(0, 200),
              map: (document.getElementById('formFitMap').innerText||'').trim().slice(0, 240),
              actionsShown: !document.getElementById('formFitActions').classList.contains('hidden')
            })""")
            page.locator("#formFitBox").screenshot(path=os.path.join(out, f"{view}-03a-formfit-upload.png"))
            page.click("#formFitPreview")
            page.wait_for_timeout(900)
            m["formFitPreview"] = page.evaluate("""() => {
              const modal = document.getElementById('formFitModal');
              const inner = document.getElementById('formFitModalInner');
              const wrap = document.getElementById('formFitModalWrap');
              const ir = inner.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
              return {open: !modal.classList.contains('hidden'),
                      hasTable: !!inner.querySelector('table.ff-sheet'),
                      rightOverflow: Math.round(ir.right - wr.right),
                      text: (inner.innerText||'').slice(0, 200)};
            }""")
            page.screenshot(path=os.path.join(out, f"{view}-03b-formfit-preview.png"))
            with page.expect_download(timeout=30000) as dl2:
                page.click("#ffDownload")
            got = dl2.value
            xlsx_path = os.path.join(out, f"{view}-formfit-result.xlsx")
            got.save_as(xlsx_path)
            m["formFitDownload"] = {"path": xlsx_path, "name": got.suggested_filename}
            page.click("#formFitModalClose")
            page.wait_for_timeout(300)

            # ---- ⑥ 모바일: 「← 뒤로」 알약이 민감정보 가림 카드 문구를 덮는지
            if view == "mo":
                page.evaluate("""() => {
                  document.documentElement.style.scrollBehavior = 'auto';
                  const ps = document.getElementById('secRedact').querySelectorAll('p');
                  const last = ps[ps.length-1];
                  const absBottom = last.getBoundingClientRect().bottom + window.scrollY;
                  window.scrollTo(0, Math.max(0, absBottom - window.innerHeight + 40));
                }""")
                page.wait_for_timeout(700)
                m["fab"] = page.evaluate("""() => {
                  const bar = document.getElementById('hbBackBar');
                  const sec = document.getElementById('secRedact');
                  const ps = sec.querySelectorAll('p');
                  const last = ps[ps.length-1];
                  const hidden = !bar || bar.hidden;
                  const br = (bar && !bar.hidden) ? bar.getBoundingClientRect() : null;
                  const nr = last.getBoundingClientRect();
                  const overlap = br ? !(br.right < nr.left || br.left > nr.right || br.bottom < nr.top || br.top > nr.bottom) : false;
                  return {barHidden: hidden, overlapWithNote: overlap,
                          noteRect: [Math.round(nr.left), Math.round(nr.top), Math.round(nr.right), Math.round(nr.bottom)],
                          barRect: br ? [Math.round(br.left), Math.round(br.top), Math.round(br.right), Math.round(br.bottom)] : null};
                }""")
                page.screenshot(path=os.path.join(out, "mo-06-fab-overlap.png"))
                # 카드가 알약 자리를 벗어나면 알약은 다시 보인다(상시 숨김이 아니라는 증거)
                page.evaluate("""() => {
                  document.documentElement.style.scrollBehavior = 'auto';
                  const el = document.getElementById('secInput');
                  window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 80);
                }""")
                page.wait_for_timeout(700)
                m["fabAfterCard"] = page.evaluate("""() => {
                  const bar = document.getElementById('hbBackBar');
                  return {barVisible: !!(bar && !bar.hidden)};
                }""")

            m["consoleErrors"] = errors
            metrics[view] = m
            ctx.close()
        browser.close()
    server.shutdown()

    # 내려받은 양식에 값이 실제로 들어갔는지 확인
    checks = {}
    for view in VIEWPORTS:
        path = os.path.join(out, f"{view}-formfit-result.xlsx")
        if not os.path.exists(path):
            checks[view] = {"found": False}
            continue
        from openpyxl import load_workbook
        wb = load_workbook(path)
        ws = wb[wb.sheetnames[0]]
        checks[view] = {
            "found": True,
            "title": ws["A1"].value,
            "taskName_D3": ws["D3"].value,
            "process_D4": ws["D4"].value,
            "date_I4": ws["I4"].value,
            "ppe_D6": ws["D6"].value,
            "flow_D7": (ws["D7"].value or "")[:50] if isinstance(ws["D7"].value, str) else ws["D7"].value,
            "phase_A10": ws["A10"].value,
            "task_C10": (ws["C10"].value or "")[:40] if isinstance(ws["C10"].value, str) else ws["C10"].value,
            "hazard_F10": ws["F10"].value,
            "measure_J10": ws["J10"].value,
            "hazard_F11": ws["F11"].value,
        }
    # 표준 12열 Excel에도 미리보기에서 고친 값이 들어갔는지
    std = {}
    for view in VIEWPORTS:
        path = os.path.join(out, f"{view}-standard-excel.xlsx")
        if not os.path.exists(path):
            std[view] = {"found": False}
            continue
        from openpyxl import load_workbook
        wb = load_workbook(path)
        hit = False
        for ws in wb.worksheets:
            for row in ws.iter_rows(values_only=True):
                for v in row:
                    if isinstance(v, str) and "미리보기에서 고친 위험요소" in v:
                        hit = True
                        break
                if hit:
                    break
            if hit:
                break
        std[view] = {"found": True, "sheet": wb.sheetnames[0], "hasEditedHazard": hit}
    metrics["xlsxValues"] = checks
    metrics["standardExcel"] = std
    # PDF 본문에 미리보기에서 고친 값이 들어갔는지
    pdfc = {}
    for view in VIEWPORTS:
        path = os.path.join(out, f"{view}-standard.pdf")
        if not os.path.exists(path):
            pdfc[view] = {"found": False}
            continue
        try:
            import pymupdf
            doc = pymupdf.open(path)
            text = "\n".join(p.get_text() for p in doc)
            # PDF 글자는 폰트 서브셋 때문에 추출이 비어 있을 수 있다 → 페이지를 그림으로 남겨 눈으로 검증한다
            png = os.path.join(out, f"{view}-standard-pdf-page1.png")
            doc[0].get_pixmap(dpi=110).save(png)
            pdfc[view] = {"found": True, "pages": doc.page_count, "textChars": len(text), "pageImage": png}
        except Exception as e:
            pdfc[view] = {"found": True, "error": str(e)[:120]}
    metrics["pdf"] = pdfc
    with open(os.path.join(out, "metrics.json"), "w") as f:
        json.dump(metrics, f, ensure_ascii=False, indent=2)
    print(json.dumps({"xlsxValues": checks, "standardExcel": std}, ensure_ascii=False, indent=2))
    print("metrics:", os.path.join(out, "metrics.json"))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--tag", default="after")
    run(ap.parse_args().tag)
