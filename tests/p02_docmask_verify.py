#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""P0-2 실측 — JSA 문서 이미지가 AI로 나가기 전에 정말 가려지는가.

두 경로를 실제 브라우저에서 돌린다.
  ① 경로 1 : 기존 JSA 업그레이드  docImages → POST /api/jsa-upgrade
  ② 경로 2 : 회사 표준 문서 분석   images    → POST /api/jsa-standard-analyze

/api/* 는 페이지 안에서 가로채 **실제로 전송된 request body** 를 그대로 보관한다.
보낸 base64 이미지를 다시 꺼내 (a) 원본과 픽셀 비교, (b) 브라우저 안 로컬 OCR 로
가짜 전화·이름·회사명이 더 이상 읽히지 않는지 확인한다.

실행:
  PW_EXE=/…/chrome-headless-shell python3 tests/p02_docmask_verify.py
결과: deliverables/p02-doc-mask/  (원본·전송본 이미지, 스크린샷, result.json)
"""
import base64
import http.server
import io
import json
import os
import socketserver
import sys
import threading
import traceback

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "deliverables", "p02-doc-mask")
DOC = os.path.join(OUT, "test-jsa-document-fake.jpg")

FAKE_PII = ["2345", "6789", "홍길동", "김철수", "대한테크", "A1234", "1234"]
KEEP_WORDS = ["컨베이어", "협착", "분진", "LOTO", "방진마스크", "출입금지"]

results = []


def ok(name, passed, detail=""):
    results.append({"name": name, "pass": bool(passed), "detail": str(detail)[:400]})
    print(("PASS  " if passed else "FAIL  ") + name + ("  — " + str(detail)[:300] if detail else ""))


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, *a):
        pass


STUB = r"""
window.__calls = [];
window.__installStub = function () {
  var realFetch = window.fetch;
  window.fetch = function (url, opts) {
    var u = String(url);
    if (u.indexOf('/api/jsa-upgrade') < 0 && u.indexOf('/api/jsa-standard-analyze') < 0) return realFetch(url, opts);
    var body = {};
    try { body = JSON.parse((opts && opts.body) || '{}'); } catch (e) { body = {}; }
    window.__calls.push({ url: u, body: body, at: Date.now() });
    var payload;
    if (u.indexOf('/api/jsa-upgrade') >= 0) {
      payload = { ok: true, detailLevel: 'simple', model: 'stub-upgrade', ms: 50,
        result: { diagnosis: { items: [], summary: '진단' },
          upgraded: { flowSteps: ['1. 준비', '2. 작업'],
            items: [{ phase: '1. 작업전', rows: [{ task: '컨베이어 롤러 교체', hazards: [{ hazard: '협착', measure: 'LOTO' }], evidence: '기존 문서' }] }] } } };
    } else {
      payload = { ok: true, provider: 'gemini', model: 'stub-standard',
        rules: { technique: { key: 'freq_sev', name: '빈도×강도', source: '표 2' },
          freq: { label: '가능성', items: [{ label: '1', desc: '낮음' }, { label: '2', desc: '높음' }] },
          sev: { label: '중대성', items: [{ label: '1', desc: '경미' }, { label: '2', desc: '중대' }] },
          formula: '빈도×강도', grades: [{ label: '낮음', min: '1', max: '2', action: '유지' }],
          cutoff: '', residual: false, missing: [], columns: [], columnKeys: [] } };
    }
    var text = JSON.stringify(payload);
    return Promise.resolve({
      ok: true, status: 200, headers: { get: function () { return null; } },
      json: function () { return Promise.resolve(JSON.parse(text)); },
      text: function () { return Promise.resolve(text); }
    });
  };
};
"""


def b64_to_img(b64):
    return Image.open(io.BytesIO(base64.b64decode(b64))).convert("RGB")


def compare_head(orig, sent, path):
    """머리(회사·이름·전화) 부분만 원본/전송본을 나란히 붙여 한 장으로 — 눈으로 바로 확인용."""
    w, h = sent.size
    box = (int(w * 0.04), int(h * 0.06), int(w * 0.72), int(h * 0.21))
    left = orig.resize(sent.size).crop(box)
    right = sent.crop(box)
    cw, ch = left.size
    canvas = Image.new("RGB", (cw * 2 + 24, ch + 10), "white")
    canvas.paste(left, (0, 5))
    canvas.paste(right, (cw + 24, 5))
    canvas.save(path)


def band_diff(orig, sent):
    """줄(y) 단위 평균 차이 — 어느 밴드가 바뀌었는지 본다."""
    a = np.asarray(orig.resize(sent.size), dtype=np.int16)
    b = np.asarray(sent, dtype=np.int16)
    d = np.abs(a - b).mean(axis=(1, 2))
    return d


def main():
    os.makedirs(OUT, exist_ok=True)
    if not os.path.exists(DOC):
        raise SystemExit("테스트 문서 이미지가 없습니다 — python3 tests/make_jsa_doc_scene.py 먼저 실행하세요.")

    with socketserver.TCPServer(("127.0.0.1", 0), Handler) as httpd:
        port = httpd.server_address[1]
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get("PW_EXE"), args=["--no-sandbox"])
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            console_errors = []
            page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: console_errors.append("pageerror: " + str(e)))
            dialogs = []
            page.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))

            page.goto("http://127.0.0.1:%d/jsa.html" % port, wait_until="domcontentloaded")
            page.wait_for_timeout(1800)
            page.evaluate(STUB)
            page.evaluate("window.__installStub()")

            # ---------------------------------------------------------- 공통 입력
            page.fill("#fTaskName", "컨베이어 롤러 교체")
            page.fill("#fSite", "대한테크 시화공장")
            page.fill("#fDept", "산업안전팀")
            page.fill("#fOwner", "홍길동")
            page.fill("#redactTerms", "㈜대한테크, 대한테크")
            page.evaluate("window.JSARedact && JSARedact.setTerms('㈜대한테크, 대한테크')")
            page.evaluate("window.JSA && JSA.p45 && JSA.p45.setView('upgrade')")
            page.wait_for_timeout(400)

            # ------------------------------------------------- ① 업그레이드 경로
            page.set_input_files("#upgFileInput", DOC)
            page.wait_for_function("() => document.querySelectorAll('#upgDocImgList img').length >= 1", timeout=60000)
            page.wait_for_timeout(500)
            before = page.evaluate("""() => {
              const p = JSA.state.upDocImages[0];
              return { dataUrl: p.dataUrl, w: p.w, h: p.h, name: p.name };
            }""")
            with open(os.path.join(OUT, "sent-0-original.jpg"), "wb") as f:
                f.write(base64.b64decode(before["dataUrl"].split(",")[1]))
            page.screenshot(path=os.path.join(OUT, "shot-1-doc-image-before.png"), full_page=False)

            page.click("#btnUpgrade")
            page.wait_for_function("() => (window.__calls||[]).some(c => c.url.indexOf('/api/jsa-upgrade') >= 0)", timeout=180000)
            up = page.evaluate("() => window.__calls.find(c => c.url.indexOf('/api/jsa-upgrade') >= 0)")
            body = up["body"]
            docs = body.get("docImages") or []
            ok("경로1: /api/jsa-upgrade 요청 1건 · docImages 1장", len(docs) == 1, "docImages=%d" % len(docs))

            sent_b64 = docs[0]["data"] if docs else ""
            with open(os.path.join(OUT, "sent-1-upgrade-docImages[0].jpg"), "wb") as f:
                f.write(base64.b64decode(sent_b64))
            ok("경로1: 전송 이미지가 원본과 다름(가림 적용)", sent_b64 and sent_b64 != before["dataUrl"].split(",")[1],
               "sent %dB vs orig %dB" % (len(sent_b64), len(before["dataUrl"].split(",")[1])))

            # 텍스트 측 가림
            txt = body.get("text") or ""
            meta = body.get("meta") or {}
            meta_s = json.dumps(meta, ensure_ascii=False)
            ok("경로1: 메타에서 사업장·부서·작업책임자 값이 사라짐",
               ("대한테크" not in meta_s) and ("산업안전팀" not in meta_s) and ("홍길동" not in meta_s), meta_s[:160])

            # 자유 원문(붙여넣은 텍스트)에 사업장·부서·책임자 값이 들어 있는 경우
            page.fill("#upgPaste", "대한테크 시화공장 산업안전팀 홍길동 과장이 작성한 문서입니다. 연락처 010-2345-6789. 컨베이어 롤러 교체 작업.")
            page.wait_for_timeout(300)
            page.evaluate("() => { window.__calls = []; }")
            page.click("#btnUpgrade")
            page.wait_for_function("() => (window.__calls||[]).some(c => c.url.indexOf('/api/jsa-upgrade') >= 0)", timeout=180000)
            up2 = page.evaluate("() => window.__calls.find(c => c.url.indexOf('/api/jsa-upgrade') >= 0)")
            t2 = up2["body"].get("text") or ""
            ok("경로1: 자유 원문에서 사업장·부서·작업책임자·전화가 표식으로 치환",
               ("대한테크" not in t2) and ("산업안전팀" not in t2) and ("홍길동" not in t2) and ("2345" not in t2)
               and ("[사업장]" in t2) and ("[연락처]" in t2), t2[:200])

            red = up2["body"].get("redaction") or {}
            ok("경로1: redaction 메타에 docImagesMasked·docImageRegions 기록",
               (red.get("docImagesMasked") or 0) >= 1 and (red.get("docImageRegions") or 0) > 0,
               json.dumps({k: red.get(k) for k in ("applied", "text", "docImages", "docImagesMasked", "docImageRegions", "docImageFaces", "docImageText", "docImageEngine")}, ensure_ascii=False))

            page.screenshot(path=os.path.join(OUT, "shot-2-upgrade-doc-image-masked.png"), full_page=False)
            try:
                page.locator("#upgDocImgWrap").screenshot(path=os.path.join(OUT, "shot-3-doc-image-badge.png"))
            except Exception:
                pass

            # ------------------------------------- 전송본 이미지: 픽셀·OCR 실측
            orig_img = b64_to_img(before["dataUrl"].split(",")[1])
            sent_img = b64_to_img(sent_b64)
            compare_head(orig_img, sent_img, os.path.join(OUT, "compare-head-before-after.png"))
            pa = np.asarray(orig_img.resize(sent_img.size), dtype=np.int16)
            pb = np.asarray(sent_img, dtype=np.int16)
            diff = np.abs(pa - pb).max(axis=2)
            h = diff.shape[0]
            # 머리(회사·부서·이름·전화·사번) 밴드와 표 본문 밴드 — 실제로 바뀐 픽셀 비율
            head_band = diff[int(h * 0.06):int(h * 0.20)]
            table_band = diff[int(h * 0.22):int(h * 0.44)]
            head_ratio = float((head_band > 40).mean())
            table_ratio = float((table_band > 40).mean())
            ok("경로1: 머리(회사·이름·전화) 영역 픽셀이 실제로 바뀜", head_ratio > 0.02,
               "바뀐 픽셀 %.2f%%" % (head_ratio * 100))
            ok("경로1: 표 본문(작업내용·위험요인)은 픽셀이 그대로", table_ratio < 0.002,
               "바뀐 픽셀 %.3f%%" % (table_ratio * 100))

            ocr = page.evaluate("""async (b64) => {
              const img = new Image();
              await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/jpeg;base64,' + b64; });
              const c = document.createElement('canvas');
              c.width = img.naturalWidth; c.height = img.naturalHeight;
              c.getContext('2d').drawImage(img, 0, 0);
              JSAText.setTerms({ site: '대한테크 시화공장', dept: '산업안전팀', owner: '홍길동', extra: ['㈜대한테크'] });
              const r = await JSAText.scanDoc(c, { side: 1600 });
              return { text: (r.kept || []).map(x => x.text).join(' | ') + ' | ' + (r.regions || []).map(x => x.text).join(' | '), lines: r.lines, error: r.error };
            }""", sent_b64)
            otext = (ocr.get("text") or "").replace(" ", "")
            leaked = [w for w in FAKE_PII if w in otext]
            ok("경로1: 전송본 OCR로 가짜 전화·이름·회사명이 읽히지 않음", not leaked,
               "leaked=%s / lines=%s" % (leaked, ocr.get("lines")))
            kept = [w for w in KEEP_WORDS if w in otext]
            ok("경로1: 전송본 OCR로 작업내용·위험요인 글자는 그대로 읽힘", len(kept) >= 2, "kept=%s" % kept)

            # --------------------------------- ①-b 가림 OFF → 확인창·차단 동작
            dialogs.clear()
            page.evaluate("""() => {
              JSARedact.set({ on: false, person: false, text: false });
              document.getElementById('redactOn').checked = false;
              document.getElementById('redactPerson').checked = false;
              document.getElementById('redactText').checked = false;
              window.__calls = [];
            }""")
            page.click("#btnUpgrade")
            page.wait_for_timeout(1500)
            sent_off = page.evaluate("() => (window.__calls||[]).filter(c => c.url.indexOf('/api/jsa-upgrade') >= 0).length")
            ok("경로1: 가림이 꺼져 있으면 경고 확인창이 뜬다", any("가려" in m or "가림" in m or "전송" in m for m in dialogs),
               dialogs[0][:160] if dialogs else "no dialog")
            ok("경로1: 가림 OFF + 남은 문서 이미지 → 확인 후 전송(사용자 선택 존중)", sent_off == 1, "calls=%d" % sent_off)
            if sent_off:
                off_body = page.evaluate("() => window.__calls.find(c => c.url.indexOf('/api/jsa-upgrade') >= 0).body")
                off_b64 = ((off_body.get("docImages") or [{}])[0] or {}).get("data") or ""
                ok("경로1: 가림을 끄면 미리 가려 둔 사본이 아니라 원본이 전송된다(선택 존중)",
                   off_b64 == before["dataUrl"].split(",")[1], "same=%s" % (off_b64 == before["dataUrl"].split(",")[1]))

            # 다시 켜기
            page.evaluate("""() => {
              JSARedact.set({ on: true, person: true, text: true });
              document.getElementById('redactOn').checked = true;
              document.getElementById('redactPerson').checked = true;
              document.getElementById('redactText').checked = true;
              window.__calls = [];
            }""")

            # -------------------------------------------- ② 표준 문서 분석 경로
            page.evaluate("() => document.getElementById('evalStdBox').setAttribute('open','')")
            page.set_input_files("#evalStdInput", DOC)
            page.wait_for_function("() => (window.__calls||[]).some(c => c.url.indexOf('/api/jsa-standard-analyze') >= 0)", timeout=180000)
            std = page.evaluate("() => window.__calls.find(c => c.url.indexOf('/api/jsa-standard-analyze') >= 0)")
            simgs = std["body"].get("images") or []
            ok("경로2: /api/jsa-standard-analyze 요청에 images 1장", len(simgs) == 1, "images=%d" % len(simgs))
            s_b64 = simgs[0]["data"] if simgs else ""
            with open(os.path.join(OUT, "sent-2-standard-images[0].jpg"), "wb") as f:
                f.write(base64.b64decode(s_b64))
            s_img = b64_to_img(s_b64)
            ok("경로2: 전송 이미지가 원본과 다름(가림 적용)",
               s_b64 and s_b64 != base64.b64encode(open(DOC, "rb").read()).decode()[:len(s_b64)], "")
            sred = std["body"].get("redaction") or {}
            ok("경로2: redaction에 imagesMasked·imageRegions 기록",
               (sred.get("imagesMasked") or 0) >= 1 and (sred.get("imageRegions") or 0) > 0,
               json.dumps(sred, ensure_ascii=False)[:300])
            ocr2 = page.evaluate("""async (b64) => {
              const img = new Image();
              await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/jpeg;base64,' + b64; });
              const c = document.createElement('canvas');
              c.width = img.naturalWidth; c.height = img.naturalHeight;
              c.getContext('2d').drawImage(img, 0, 0);
              JSAText.setTerms({ site: '대한테크 시화공장', dept: '산업안전팀', owner: '홍길동', extra: ['㈜대한테크'] });
              const r = await JSAText.scanDoc(c, { side: 1600 });
              return { text: (r.kept || []).map(x => x.text).join(' | ') + ' | ' + (r.regions || []).map(x => x.text).join(' | ') };
            }""", s_b64)
            otext2 = (ocr2.get("text") or "").replace(" ", "")
            leaked2 = [w for w in FAKE_PII if w in otext2]
            ok("경로2: 전송본 OCR로 가짜 전화·이름·회사명이 읽히지 않음", not leaked2, "leaked=%s" % leaked2)
            kept2 = [w for w in KEEP_WORDS if w in otext2]
            ok("경로2: 전송본 OCR로 표준 문서 글자(기법·척도)는 읽힘", len(kept2) >= 1, "kept=%s" % kept2)
            page.screenshot(path=os.path.join(OUT, "shot-4-standard-doc-masked.png"), full_page=False)

            # ------------------- ②-b 문서에 붙은 사람 얼굴도 가려지는가 (YuNet)
            face_doc = os.path.join(OUT, "test-jsa-document-face.jpg")
            if os.path.exists(face_doc):
                fb64 = base64.b64encode(open(face_doc, "rb").read()).decode()
                fout = page.evaluate("""async (b64) => {
                  const url = 'data:image/jpeg;base64,' + b64;
                  JSARedact.setTerms('㈜대한테크, 대한테크');
                  const r = await JSARedact.maskDocDataUrl(url, { form: { site: '대한테크 시화공장', dept: '산업안전팀', owner: '홍길동' } });
                  return { faces: r.faces, count: r.count, masked: r.masked, engine: r.engine, b64: r.b64 };
                }""", fb64)
                ok("문서에 붙은 사람 얼굴도 모자이크(YuNet)", (fout.get("faces") or 0) >= 1,
                   "faces=%s · count=%s · engine=%s" % (fout.get("faces"), fout.get("count"), fout.get("engine")))
                if fout.get("b64"):
                    with open(os.path.join(OUT, "sent-4-doc-with-face-masked.jpg"), "wb") as f:
                        f.write(base64.b64decode(fout["b64"]))

            # ------------------------- ③ 스캔 PDF 페이지 이미지도 같은 가림을 거치는가
            page2 = ctx.new_page()
            page2.on("console", lambda m: console_errors.append("p2:" + m.text) if m.type == "error" else None)
            page2.on("pageerror", lambda e: console_errors.append("p2 pageerror: " + str(e)))
            page2.goto("http://127.0.0.1:%d/jsa.html" % port, wait_until="domcontentloaded")
            page2.wait_for_timeout(1600)
            page2.evaluate(STUB)
            page2.evaluate("window.__installStub()")
            page2.fill("#fTaskName", "컨베이어 롤러 교체")
            page2.fill("#fSite", "대한테크 시화공장")
            page2.fill("#fDept", "산업안전팀")
            page2.fill("#fOwner", "홍길동")
            page2.evaluate("window.JSARedact && JSARedact.setTerms('㈜대한테크, 대한테크')")
            page2.evaluate("window.JSA && JSA.p45 && JSA.p45.setView('upgrade')")
            page2.wait_for_timeout(300)
            page2.set_input_files("#upgFileInput", os.path.join(OUT, "test-jsa-document-scan.pdf"))
            page2.wait_for_function("() => document.querySelectorAll('#upgDocImgList img').length >= 1", timeout=120000)
            page2.wait_for_timeout(500)
            src = page2.evaluate("() => { const p = JSA.state.upDocImages[0]; return { dataUrl: p.dataUrl, source: p.source }; }")
            with open(os.path.join(OUT, "sent-3-scanpage-original.jpg"), "wb") as f:
                f.write(base64.b64decode(src["dataUrl"].split(",")[1]))
            page2.click("#btnUpgrade")
            page2.wait_for_function("() => (window.__calls||[]).some(c => c.url.indexOf('/api/jsa-upgrade') >= 0)", timeout=180000)
            up3 = page2.evaluate("() => window.__calls.find(c => c.url.indexOf('/api/jsa-upgrade') >= 0)")
            d3 = (up3["body"].get("docImages") or [])
            r3 = up3["body"].get("redaction") or {}
            ok("경로1b: 스캔 PDF 페이지 이미지도 docImages로 전송·가림", len(d3) >= 1 and (r3.get("docImagesMasked") or 0) >= 1,
               json.dumps({k: r3.get(k) for k in ("docImages", "docImagesMasked", "docImageRegions")}, ensure_ascii=False))
            if d3:
                with open(os.path.join(OUT, "sent-3-scanpage-masked.jpg"), "wb") as f:
                    f.write(base64.b64decode(d3[0]["data"]))
                ocr3 = page2.evaluate("""async (b64) => {
                  const img = new Image();
                  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/jpeg;base64,' + b64; });
                  const c = document.createElement('canvas');
                  c.width = img.naturalWidth; c.height = img.naturalHeight;
                  c.getContext('2d').drawImage(img, 0, 0);
                  JSAText.setTerms({ site: '대한테크 시화공장', dept: '산업안전팀', owner: '홍길동', extra: ['㈜대한테크'] });
                  const r = await JSAText.scanDoc(c, { side: 1600 });
                  return { text: (r.kept || []).map(x => x.text).join(' | ') };
                }""", d3[0]["data"])
                ok("경로1b: 스캔 페이지 전송본에서 가짜 개인정보가 읽히지 않음",
                   not [w for w in FAKE_PII if w in (ocr3.get("text") or "").replace(" ", "")],
                   (ocr3.get("text") or "")[:140])
            page2.close()

            # --------------------- ④ OCR 엔진을 못 받는 환경 → 경고 + 명시적 확인(차단 가능)
            ctx2 = browser.new_context(viewport={"width": 1440, "height": 900})
            pg3 = ctx2.new_page()
            blocked_dialogs = []
            pg3.on("dialog", lambda d: (blocked_dialogs.append(d.message), d.dismiss()))
            pg3.route("**/vendor/tesseract/**", lambda route: route.abort())
            pg3.goto("http://127.0.0.1:%d/jsa.html" % port, wait_until="domcontentloaded")
            pg3.wait_for_timeout(1600)
            pg3.evaluate(STUB)
            pg3.evaluate("window.__installStub()")
            pg3.fill("#fTaskName", "컨베이어 롤러 교체")
            pg3.evaluate("window.JSA && JSA.p45 && JSA.p45.setView('upgrade')")
            pg3.wait_for_timeout(300)
            pg3.set_input_files("#upgFileInput", DOC)
            pg3.wait_for_function("() => document.querySelectorAll('#upgDocImgList img').length >= 1", timeout=60000)
            pg3.wait_for_timeout(400)
            pg3.click("#btnUpgrade")
            pg3.wait_for_timeout(6000)
            calls3 = pg3.evaluate("() => (window.__calls||[]).filter(c => c.url.indexOf('/api/jsa-upgrade') >= 0).length")
            ok("경로1c: OCR 엔진 실패 시 경고 확인창이 뜬다",
               any("판독" in m for m in blocked_dialogs), (blocked_dialogs[0][:120] if blocked_dialogs else "no dialog"))
            ok("경로1c: 확인창에서 취소하면 전송하지 않는다(차단 동작)", calls3 == 0, "calls=%d" % calls3)
            ctx2.close()

            # ------------------------------------- ⑤ 모바일 390px 가로 넘침 없음
            ctx3 = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
            pm = ctx3.new_page()
            pm.goto("http://127.0.0.1:%d/jsa.html" % port, wait_until="domcontentloaded")
            pm.wait_for_timeout(1600)
            pm.evaluate(STUB)
            pm.evaluate("window.__installStub()")
            pm.fill("#fTaskName", "컨베이어 롤러 교체")
            pm.evaluate("window.JSARedact && JSARedact.setTerms('㈜대한테크, 대한테크')")
            pm.evaluate("window.JSA && JSA.p45 && JSA.p45.setView('upgrade')")
            pm.wait_for_timeout(300)
            pm.set_input_files("#upgFileInput", DOC)
            pm.wait_for_function("() => document.querySelectorAll('#upgDocImgList img').length >= 1", timeout=60000)
            pm.wait_for_timeout(400)
            pm.click("#btnUpgrade")
            pm.wait_for_function("() => (window.__calls||[]).some(c => c.url.indexOf('/api/jsa-upgrade') >= 0)", timeout=180000)
            pm.wait_for_timeout(600)
            over = pm.evaluate("() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)")
            ok("모바일 390px: 문서 이미지 목록·배지 가로 넘침 0px", over == 0, "overflow=%d" % over)
            pm.screenshot(path=os.path.join(OUT, "shot-5-mobile-390.png"), full_page=False)
            ctx3.close()

            ok("콘솔 오류 0건", len(console_errors) == 0, "; ".join(console_errors)[:300])

            browser.close()

    passed = sum(1 for r in results if r["pass"])
    print("\n%d/%d passed" % (passed, len(results)))
    with open(os.path.join(OUT, "result.json"), "w", encoding="utf-8") as f:
        json.dump({"passed": passed, "total": len(results), "results": results}, f, ensure_ascii=False, indent=1)
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        traceback.print_exc()
        sys.exit(2)
