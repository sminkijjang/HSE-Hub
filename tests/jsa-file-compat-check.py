#!/usr/bin/env python3
"""Issue #34 — HSE-JSA-FILE-AND-DETAILED-01 · 모바일 파일 호환성 게이트(F34-01~04) 합성 시험.

실제 AI·DB·외부 API 호출 0건. headless Chromium 에서 가상 파일·모의 응답만으로 확인한다.
  python3 tests/jsa-file-compat-check.py [--tag after] [--root /path/to/repo]

F34-01  첨부 enqueue 시점 docEpoch·목적·attachmentId 캡처 → 시작·완료 양쪽 재검증,
        문서 전환 후 이전 문서 파일·오류·토스트가 새 문서로 유입되지 않음
F34-02  빈 MIME valid.jpg·application/octet-stream png 허용, 위조·손상 jpg 차단,
        createImageBitmap 미지원 시 Image fallback 정상 처리 + 실패 시 기존 첨부 보존
F34-03  업그레이드·배치 중복 판단을 내용 해시로, 재시도 라우팅(upDoc), 교체 입력 영상 거부 일치,
        .hwp 는 HWPX·PDF 변환 안내로 일관
F34-04  기능별 허용 목록·한도 일치, 코덱/디코더 능력(H.264/HEVC MOV·MP4, WebM VP8/VP9) 명확 안내,
        일부만 읽음(부분 페이지·스캔 페이지 한도·영상 일부 장면) 명시 안내, 가림 흐름 유지
"""
import argparse
import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIX = os.path.join(ROOT, "tests", "fixtures")


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve(root):
    srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=root))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def fixture_bytes(name):
    with open(os.path.join(FIX, name), "rb") as f:
        return f.read()


MOCK_SUPA = r"""
window.supabase = { createClient: function () { return {
  auth: { getSession: function () { return Promise.resolve({ data: { session: null } }); },
          onAuthStateChange: function () { return { data: { subscription: { unsubscribe: function () {} } } }; },
          signInWithPassword: function () { return Promise.resolve({ data: null, error: { message: 'mock' } }); } },
  rpc: function () { return Promise.resolve({ data: 'guest', error: null }); },
  from: function () { var q = { select: function () { return q; }, eq: function () { return q; }, order: function () { return q; },
    limit: function () { return q; }, insert: function () { return q; }, update: function () { return q; }, delete: function () { return q; },
    single: function () { return Promise.resolve({ data: null, error: null }); },
    then: function (r) { return Promise.resolve({ data: [], error: null }).then(r); } }; return q; }
}; } };
"""

# createImageBitmap 지연 게이트 — 다음 1회를 붙잡아 두고 성공/거부를 테스트가 결정한다
CIB_GATE_JS = r"""() => {
  if (!window.__cibGate) {
    const orig = window.createImageBitmap ? window.createImageBitmap.bind(window) : null;
    window.__cibGate = { armed: false, hit: 0, resolvers: [] };
    window.createImageBitmap = function (blob, opts) {
      const g = window.__cibGate;
      if (g.armed) {
        g.armed = false; g.hit++;
        return new Promise((resolve, reject) => {
          g.resolvers.push({ ok: () => (orig ? orig(blob, opts) : Promise.reject(new Error('no cib'))).then(resolve, reject), no: () => reject(new Error('시험용 디코드 실패')) });
        });
      }
      return orig ? orig(blob, opts) : Promise.reject(new Error('createImageBitmap 미지원'));
    };
    window.__cibRelease = function (ok) {
      const g = window.__cibGate;
      g.resolvers.splice(0).forEach((x) => (ok ? x.ok() : x.no()));
    };
  }
  window.__cibGate.armed = true; window.__cibGate.hit = 0; window.__cibGate.resolvers = [];
  return true;
}"""

# 사진 가림(maskDataUrl) 지연 게이트 — ux01 과 같은 방식
MASK_GATE_JS = r"""() => {
  const rr = window.JSARedact;
  if (!rr || !rr.maskDataUrl) return false;
  if (!window.__maskGate) {
    const orig = rr.maskDataUrl.bind(rr);
    window.__maskGate = { armed: false, hit: 0, resolvers: [] };
    rr.maskDataUrl = function (dataUrl, meta) {
      const g = window.__maskGate;
      if (g.armed) {
        g.armed = false; g.hit++;
        return new Promise((resolve, reject) => { g.resolvers.push(() => orig(dataUrl, meta).then(resolve, reject)); });
      }
      return orig(dataUrl, meta);
    };
    window.__maskRelease = function () {
      window.__maskGate.resolvers.splice(0).forEach((fn) => fn());
    };
  }
  window.__maskGate.armed = true; window.__maskGate.hit = 0; window.__maskGate.resolvers = [];
  return true;
}"""


def new_page(browser, base, init_scripts=None):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    for js in (init_scripts or []):
        ctx.add_init_script(js)
    page = ctx.new_page()
    page.external = []

    def route_handler(route):
        url = route.request.url
        if any(x in url for x in ("fonts.googleapis", "fonts.gstatic", "cdn.jsdelivr", "supabase.co")):
            return route.abort()
        if "/vendor/supabase-js/" in url:
            return route.fulfill(status=200, content_type="application/javascript", body=MOCK_SUPA)
        if not url.startswith(base) and not url.startswith("data:") and not url.startswith("blob:"):
            page.external.append(url)
        return route.continue_()

    page.route("**/*", route_handler)
    page.on("dialog", lambda d: d.accept())
    page.goto(base + "/jsa.html?test=1", wait_until="load")
    page.wait_for_timeout(900)
    return ctx, page


def payload(name, data, mime=""):
    return {"name": name, "mimeType": mime, "buffer": data}


class Checks:
    def __init__(self, tag):
        self.tag = tag
        self.rows = []
        self.metrics = {}

    def ok(self, name, cond, detail=""):
        self.rows.append({"name": name, "pass": bool(cond), "detail": str(detail)[:600]})
        print(("PASS " if cond else "FAIL ") + name + ((" — " + str(detail)[:240]) if (not cond and detail) else ""))
        return bool(cond)

    def summary(self):
        p = sum(1 for r in self.rows if r["pass"])
        return {"tag": self.tag, "pass": p, "total": len(self.rows),
                "failed": [r for r in self.rows if not r["pass"]], "checks": self.rows, "metrics": self.metrics}


def snap_photos(page):
    return page.evaluate("() => (JSA.state.photos || []).map((p) => ({uid: p.uid, name: p.name, key: p.contentKey, size: p.sizeKB}))")


def fail_state(page):
    return page.evaluate("""() => ({
      fails: (JSA.state.attachFailures || []).map((f) => ({code: f.code, message: f.message, target: f.target, epoch: f.epoch, name: (f.file && f.file.name) || ''})),
      notes: (JSA.state.attachNotes || []).map((f) => ({code: f.code, message: f.message, target: f.target})),
      attachText: ((document.getElementById('attachStatus') || {}).textContent || ''),
      upgText: ((document.getElementById('upgAttachStatus') || {}).textContent || ''),
      toast: ((document.getElementById('toast') || {}).innerText || '').trim(),
      log: (JSA.state.attachLog || []).map((l) => ({id: l.jobId, epoch: l.epoch, purpose: l.purpose, phase: l.phase})),
      epoch: JSA.state.docEpoch
    })""")


def make_videos():
    """ffmpeg 로 1초짜리 합성 영상 3종(H.264 MP4·VP9 WebM·HEVC MOV 시도)을 만든다."""
    d = tempfile.mkdtemp(prefix="jsa-vid-")
    out = {}
    defs = [
        ("h264.mp4", ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast", "-profile:v", "baseline"]),
        ("vp9.webm", ["-c:v", "libvpx-vp9", "-b:v", "120k"]),
        ("hevc.mov", ["-c:v", "libx265", "-pix_fmt", "yuv420p", "-preset", "ultrafast", "-tag:v", "hvc1"]),
    ]
    for name, args in defs:
        path = os.path.join(d, name)
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=1"] + args + [path]
        try:
            r = subprocess.run(cmd, capture_output=True, timeout=60)
            if r.returncode == 0 and os.path.exists(path) and os.path.getsize(path) > 200:
                with open(path, "rb") as f:
                    out[name] = f.read()
        except Exception:
            pass
    shutil.rmtree(d, ignore_errors=True)
    return out


def run(tag, root):
    srv, port = serve(root)
    base = f"http://127.0.0.1:{port}"
    ck = Checks(tag)
    vids = make_videos()
    ck.metrics["videos"] = {k: len(v) for k, v in vids.items()}
    jpg1 = fixture_bytes("jsa-batch-photo-1.jpg")
    jpg2 = fixture_bytes("jsa-batch-photo-2.jpg")
    jpg3 = fixture_bytes("jsa-batch-photo-3.jpg")
    png_sig = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")

    with sync_playwright() as p:
        exe = os.environ.get("PW_EXE") or "/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell"
        browser = p.chromium.launch(executable_path=exe if os.path.exists(exe) else None, args=["--no-sandbox"])

        # ------------------------------------------------------------ F34-02
        ctx, page = new_page(browser, base)
        page.set_input_files("#fileInput", [payload("valid.jpg", jpg1, "")])
        page.wait_for_timeout(2200)
        s = snap_photos(page)
        st = fail_state(page)
        ck.ok("F34-02: 빈 MIME(valid.jpg, type=\"\") 모바일 사진 제공자 케이스도 실제 시그니처 확인 후 처리", len(s) == 1 and s[0]["name"] == "valid.jpg" and len(st["fails"]) == 0, {"photos": len(s), "fails": st["fails"]})

        page.set_input_files("#fileInput", [payload("octet.png", png_sig, "application/octet-stream")])
        page.wait_for_timeout(1600)
        s2 = snap_photos(page)
        st2 = fail_state(page)
        ck.ok("F34-02: application/octet-stream MIME 의 실제 PNG 는 MIME 이 아니라 시그니처·디코드로 허용",
              len(s2) == 2 and any(x["name"] == "octet.png" for x in s2) and len(st2["fails"]) == 0, {"names": [x["name"] for x in s2], "fails": st2["fails"]})

        before = snap_photos(page)
        fake = b"this is plain text pretending to be a jpg" * 3
        page.set_input_files("#fileInput", [payload("fake.jpg", fake, "image/jpeg")])
        page.wait_for_timeout(1500)
        after = snap_photos(page)
        st3 = fail_state(page)
        ck.ok("F34-02: 확장자만 .jpg 인 위조 파일은 type_mismatch 로 차단 + 기존 첨부 보존 + 파일명 안내",
              len(after) == len(before) and [x["uid"] for x in after] == [x["uid"] for x in before]
              and any(f["code"] == "type_mismatch" and "fake.jpg" in f["message"] for f in st3["fails"]),
              {"fails": st3["fails"], "text": st3["attachText"][:160]})

        corrupt = b"\xff\xd8\xff\xe0" + b"\x00\x11\x22" * 40
        page.set_input_files("#fileInput", [payload("broken.jpg", corrupt, "image/jpeg")])
        page.wait_for_timeout(1500)
        after2 = snap_photos(page)
        st4 = fail_state(page)
        ck.ok("F34-02: 손상 JPEG(헤더만 있음)은 디코드 실패로 차단 + 기존 첨부 보존 + 파일명·안내 문구",
              len(after2) == len(before) and any(f["code"] in ("decode_failed", "heic_failed") and "broken.jpg" in f["message"] and "보존" in st4["attachText"] or "그대로" in st4["attachText"] for f in st4["fails"]),
              {"fails": st4["fails"]})
        # 실패 항목의 「다시 시도」 버튼이 남아 있는지
        retry_btns = page.evaluate("() => document.querySelectorAll('[data-attach-retry]').length")
        ck.ok("F34-02: 차단된 파일은 오류 상자에 사유·다시 시도·지우기 버튼 표시", retry_btns >= 1, str(retry_btns))
        ctx.close()

        # createImageBitmap 미지원 fallback
        ctx, page = new_page(browser, base, ["Object.defineProperty(window, 'createImageBitmap', { value: undefined, configurable: true });"])
        page.set_input_files("#fileInput", [payload("fallback.jpg", jpg1, "")])
        page.wait_for_timeout(2200)
        sfb = snap_photos(page)
        fbf = fail_state(page)
        ck.ok("F34-02: createImageBitmap 미지원 환경에서 Image fallback 으로 정상 처리",
              len(sfb) == 1 and len(fbf["fails"]) == 0, {"photos": len(sfb), "fails": fbf["fails"], "toast": fbf["toast"][:120]})
        ctx.close()

        # ------------------------------------------------------------ F34-03 (업그레이드·배치 중복 = 내용 해시)
        ctx, page = new_page(browser, base)
        t1 = ("같은 이름 다른 내용 문서 A — 전원 차단 후 밸브 교체 작업 절차 " * 2).encode()
        t2 = ("같은 이름 다른 내용 문서 B — 컨베이어 롤러 청소 작업 절차 " * 2).encode()
        page.set_input_files("#upgFileInput", [payload("same.txt", t1, "text/plain"), payload("same.txt", t2, "text/plain")])
        page.wait_for_timeout(1600)
        up = page.evaluate("() => ({n: JSA.state.upFiles.length, keys: JSA.state.upFiles.map((f) => f.contentKey), texts: JSA.state.upFiles.map((f) => f.text.length)})")
        ck.ok("F34-03: 업그레이드 — 이름·글자 수가 같아도 내용이 다르면 둘 다 보존(내용 해시로 중복 판단)",
              up["n"] == 2 and len(set(k for k in up["keys"] if k)) == 2, up)
        page.set_input_files("#upgFileInput", [payload("same.txt", t1, "text/plain")])
        page.wait_for_timeout(1200)
        up2 = page.evaluate("() => ({n: JSA.state.upFiles.length, toast: (document.getElementById('toast').innerText||'').trim()})")
        ck.ok("F34-03: 업그레이드 — 같은 내용(다른 파일명) 재첨부는 중복으로 거부",
              up2["n"] == 2 and ("같은 내용" in up2["toast"] or "이미 올린" in up2["toast"]), up2)
        ctx.close()

        ctx, page = new_page(browser, base)
        b1 = ("1 | 제1 반응공정 | 반응기 점검 | 전원 차단 후 점검 " * 2).encode()
        b2 = ("2 | 제2 원료이송 | 이송 밸브 교체 | 생산 중단 후 교체 " * 2).encode()
        page.set_input_files("#batchFileInput", [payload("list.txt", b1, "text/plain"), payload("list.txt", b2, "text/plain")])
        page.wait_for_timeout(1400)
        bat = page.evaluate("() => ({n: JSA.state.batch.files.length, keys: JSA.state.batch.files.map((f) => f.contentKey)})")
        ck.ok("F34-03: 배치 — 같은 이름 다른 내용 문서 둘 다 보존(내용 해시)", bat["n"] == 2 and len(set(k for k in bat["keys"] if k)) == 2, bat)
        ctx.close()

        # 재시도 라우팅(upDoc) + .hwp 안내
        ctx, page = new_page(browser, base)
        page.evaluate("""() => {
          const orig = window.HSEDocExtract.extract;
          window.__origExtract = orig;
          let first = true;
          window.HSEDocExtract.extract = async function (file) {
            if (first) { first = false; const e = new Error('시험용 읽기 실패'); e.code = 'read_failed'; throw e; }
            return orig(file);
          };
        }""")
        page.set_input_files("#upgFileInput", [payload("retry.txt", t1, "text/plain")])
        page.wait_for_timeout(1200)
        fr = page.evaluate("() => ({fails: (JSA.state.attachFailures||[]).map(f=>({target:f.target, code:f.code, file: f.file && f.file.name})), btns: document.querySelectorAll('#upgAttachStatus [data-attach-retry]').length, photos: JSA.state.photos.length, up: JSA.state.upFiles.length})")
        ck.ok("F34-03: 업그레이드 문서 읽기 실패는 upDoc 대상 오류로 기록·다시 시도 버튼 표시", fr["fails"] and fr["fails"][0]["target"] == "upDoc" and fr["btns"] == 1 and fr["up"] == 0, fr)
        page.evaluate("() => { const b = document.querySelector('#upgAttachStatus [data-attach-retry]'); if (b) b.click(); }")
        page.wait_for_timeout(1600)
        rr = page.evaluate("() => ({up: JSA.state.upFiles.length, photos: JSA.state.photos.length, fails: (JSA.state.attachFailures||[]).length, names: JSA.state.upFiles.map(f=>f.name)})")
        ck.ok("F34-03: upDoc 오류의 「다시 시도」는 문서 경로로 재시도(사진으로 보내지 않음)",
              rr["up"] == 1 and rr["photos"] == 0 and rr["fails"] == 0 and rr["names"] == ["retry.txt"], rr)
        page.set_input_files("#upgFileInput", [payload("old.hwp", b"HWP Document File" + b"\x00" * 64, "application/x-hwp")])
        page.wait_for_timeout(1200)
        hw = page.evaluate("() => ({fails: (JSA.state.attachFailures||[]).map(f=>({code:f.code, message:f.message})), text: (document.getElementById('upgAttachStatus').textContent||'')})")
        ck.ok("F34-03: .hwp 는 doc-extract 와 같은 HWPX·PDF 변환 안내로 일관 표시(hwp_convert)",
              any(f["code"] == "hwp_convert" and "HWPX" in f["message"] for f in hw["fails"]) and "HWPX" in hw["text"], hw)
        sup = page.evaluate("() => ({hwp: window.HSEDocExtract.supports('a.hwp'), hwpx: window.HSEDocExtract.supports('a.hwpx'), conv: window.HSEDocExtract.needsConversion ? window.HSEDocExtract.needsConversion('a.hwp') : null, accept: document.getElementById('upgFileInput').getAttribute('accept'), bact: document.getElementById('batchFileInput').getAttribute('accept'), preplace: document.getElementById('photoReplaceInput').getAttribute('accept'), main: document.getElementById('fileInput').getAttribute('accept')})")
        ck.ok("F34-03: supports('a.hwp')=false · HWPX 는 지원 · 입력 accept 에서 .hwp 제외·교체 입력에 video 제외",
              sup["hwp"] is False and sup["hwpx"] is True and ".hwp," not in (sup["accept"] or "") and ".hwp," not in (sup["bact"] or "") and "video" not in (sup["preplace"] or "") and "video" in (sup["main"] or ""), sup)
        ctx.close()

        # 교체 입력에서 영상 거부 / 메인 입력에서는 영상 장면 추출
        ctx, page = new_page(browser, base)
        page.set_input_files("#fileInput", [payload("A.jpg", jpg1, "")])
        page.wait_for_timeout(1800)
        uid = snap_photos(page)[0]["uid"]
        webm = vids.get("vp9.webm") or fixture_bytes("jsa-privacy-scene.webm")
        page.evaluate("(uid) => document.getElementById('photoReplaceInput').setAttribute('data-target-uid', uid)", uid)
        page.set_input_files("#photoReplaceInput", [payload("clip.webm", webm, "video/webm")])
        page.wait_for_timeout(1200)
        rv = page.evaluate("() => ({photos: JSA.state.photos.map(p=>({name:p.name, uid:p.uid})), fails: (JSA.state.attachFailures||[]).map(f=>({code:f.code,message:f.message,target:f.target}))})")
        ck.ok("F34-03: 사진 교체에는 동영상을 받지 않고 명확한 거부 안내(사진 추가로 안내)",
              len(rv["photos"]) == 1 and rv["photos"][0]["name"] == "A.jpg" and any(f["code"] == "unsupported_type" and "동영상" in f["message"] for f in rv["fails"]), rv)
        ctx.close()

        # ------------------------------------------------------------ F34-04 코덱·디코더
        ctx, page = new_page(browser, base)
        probe = page.evaluate("""async ({mp4b64, movb64, webmb64}) => {
          function f(b64, name, type) { const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); return new File([bin], name, { type: type }); }
          const V = window.JSAVideo;
          if (!V || !V.probe) return { missing: true };
          const out = {};
          out.mp4 = await V.probe(f(mp4b64, 'a.mp4', 'video/mp4'));
          out.mov = await V.probe(f(movb64, 'a.mov', 'video/quicktime'));
          out.webm = await V.probe(f(webmb64, 'a.webm', 'video/webm'));
          out.labels = [V.codecLabel ? V.codecLabel('h264') : '', V.codecLabel ? V.codecLabel('hevc') : '', V.codecLabel ? V.codecLabel('vp9') : ''];
          return out;
        }""", {
            "mp4b64": base64.b64encode(vids.get("h264.mp4", b"")).decode(),
            "movb64": base64.b64encode(vids.get("hevc.mov", b"\x00\x00\x00\x18ftypqt  \x00\x00\x00\x00qt  hvc1")).decode(),
            "webmb64": base64.b64encode(webm).decode(),
        })
        ck.ok("F34-04: 코덱·컨테이너 판별 — MP4 H.264 · MOV HEVC · WebM VP9 + 사람이 읽는 라벨",
              not probe.get("missing") and probe["mp4"]["container"] == "mp4" and probe["mp4"]["codec"] == "h264" and probe["mov"]["container"] == "mov" and probe["mov"]["codec"] == "hevc" and probe["webm"]["container"] == "webm" and probe["webm"]["codec"] == "vp9" and "H.264" in probe["labels"][0] and "HEVC" in probe["labels"][1] and "VP9" in probe["labels"][2],
              probe if probe.get("missing") else {"mp4": [probe["mp4"]["container"], probe["mp4"]["codec"], probe["mp4"]["supported"]], "mov": [probe["mov"]["container"], probe["mov"]["codec"], probe["mov"]["supported"]], "webm": [probe["webm"]["container"], probe["webm"]["codec"], probe["webm"]["supported"]], "labels": probe.get("labels"), "videos": ck.metrics.get("videos")})
        # HEVC MOV: 이 headless Chromium 이 지원하지 않으면 unsupported_codec 로 명확히 차단
        if probe.get("mov") and probe["mov"].get("supported") is False:
            mov_b64 = base64.b64encode(vids.get("hevc.mov", b"")).decode()
            page.evaluate("""(b64) => { const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); const f = new File([bin], 'hevc.mov', { type: 'video/quicktime' }); const dt = new DataTransfer(); dt.items.add(f); const inp = document.getElementById('fileInput'); inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true })); }""", mov_b64)
            page.wait_for_timeout(1400)
            hv = page.evaluate("() => ({photos: JSA.state.photos.length, fails: (JSA.state.attachFailures||[]).map(f=>({code:f.code,message:f.message}))})")
            ck.ok("F34-04: 디코더 미지원 HEVC MOV 는 멈춤 없이 unsupported_codec + 코덱명 안내",
                  hv["photos"] == 0 and any(f["code"] == "unsupported_codec" and ("HEVC" in f["message"] or "H.265" in f["message"]) for f in hv["fails"]), hv)
        else:
            ck.ok("F34-04: 이 기기의 HEVC MOV 디코더 능력 판정(supported=true) — 안내 분기 생략", True, probe.get("mov", {}).get("supported"))

        # 정상 H.264 MP4 첨부 → 장면 추출 (또는 이 빌드가 H.264 디코더 미지원이면 명확한 unsupported_codec)
        page.set_input_files("#fileInput", [payload("h264.mp4", vids.get("h264.mp4", b""), "video/mp4")])
        page.wait_for_timeout(3200)
        mv = page.evaluate("() => ({photos: JSA.state.photos.map(p=>({name:p.name, fromVideo: !!p.fromVideo})), fails: (JSA.state.attachFailures||[]).map(f=>({code:f.code,message:f.message})), notes: (JSA.state.attachNotes||[]).map(n=>({code:n.code,message:n.message})), labels: document.querySelectorAll('[data-attach-dismiss], .jsa-attach-fail-row, .jsa-attach-note-row').length})")
        if mv["photos"]:
            ck.ok("F34-04: 정상 H.264 MP4 는 장면(사진)으로 첨부됨", len(mv["photos"]) >= 1 and all(x["name"].startswith("동영상") or "초" in x["name"] or x["name"].startswith("h264") for x in mv["photos"]), mv)
        else:
            ck.ok("F34-04: 이 빌드가 H.264 디코더 미지원이면 unsupported_codec 로 명확히 안내(무소음 실패 없음)",
                  any(f["code"] == "unsupported_codec" and "H.264" in f["message"] for f in mv["fails"]), mv)
        ck.ok("F34-04: 비디오 처리 중 외부(AI·DB) 전송 요청 없음 — 전부 브라우저 안에서 처리", len(page.external) == 0, page.external[:3])

        # 부분 추출·페이지 한도 안내 (스캔 PDF·잘린 PDF)
        page.evaluate("""() => {
          const orig = window.HSEDocExtract.extract;
          window.HSEDocExtract.extract = async function (file) {
            const n = file.name || '';
            if (n === 'big.pdf') return { name: n, ext: 'pdf', text: '가'.repeat(200), chars: 200, pages: 60, truncated: true, images: [], format: 'pdf' };
            if (n === 'scan.pdf') {
              const imgs = Array.from({ length: 9 }, (_, i) => ({ name: '스캔 ' + (i + 1) + '쪽', b64: 'AAAA', w: 10, h: 10, page: i + 1 }));
              return { name: n, ext: 'pdf', text: '가'.repeat(10), chars: 10, pages: 9, imageCount: 9, images: imgs, format: 'pdf' };
            }
            return orig(file);
          };
        }""")
        page.set_input_files("#upgFileInput", [payload("big.pdf", b"%PDF-1.4 x" * 20, "application/pdf")])
        page.wait_for_timeout(1200)
        bp = page.evaluate("() => ({up: JSA.state.upFiles.length, notes: (JSA.state.attachNotes||[]).map(n=>({code:n.code,message:n.message})), text: (document.getElementById('upgAttachStatus').textContent||'')})")
        ck.ok("F34-04: 60쪽 PDF 는 앞 40쪽만 읽고 나머지 20쪽 제외를 경고 안내로 명시",
              bp["up"] == 1 and any(n["code"] == "partial_read" and "앞 40쪽" in n["message"] and "20쪽" in n["message"] for n in bp["notes"]) and "일부만 반영" in bp["text"], bp)
        page.set_input_files("#upgFileInput", [payload("scan.pdf", b"%PDF-1.4 scan" * 20, "application/pdf")])
        page.wait_for_timeout(1800)
        sp = page.evaluate("() => ({docs: JSA.state.upDocImages.length, notes: (JSA.state.attachNotes||[]).map(n=>({code:n.code,message:n.message})), fails: (JSA.state.attachFailures||[]).map(f=>({code:f.code,message:f.message})), scanned: JSA.state.upDocScanned, up: JSA.state.upFiles.length})")
        ck.ok("F34-04: 스캔 PDF 9쪽은 문서 이미지 최대 5장만 반영하고 나머지 4쪽 제외를 안내",
              sp["docs"] <= 5 and sp["scanned"] and any(n["code"] == "partial_read" and "앞 5쪽" in n["message"] and "9쪽" in n["message"] for n in sp["notes"]), sp)
        ctx.close()

        # ------------------------------------------------------------ F34-01 문서 전환 경합
        # (a) addFiles: enqueue 후 새 문서 전환 → 시작 전에 skip-stale-start / 완료 후 abort-stale, 새 문서 오염 0
        ctx, page = new_page(browser, base)
        page.evaluate(MASK_GATE_JS)
        page.set_input_files("#fileInput", [payload("stale.jpg", jpg1, "")])
        page.wait_for_function("() => window.__maskGate && window.__maskGate.hit >= 1", timeout=8000)
        page.set_input_files("#fileInput", [payload("queued.jpg", jpg2, "")])
        page.wait_for_timeout(120)
        page.evaluate("() => document.getElementById('btnNewDoc').click()")
        page.wait_for_timeout(350)
        page.evaluate("() => window.__maskRelease()")
        page.wait_for_timeout(1500)
        af = page.evaluate("() => ({photos: JSA.state.photos.length, fails: (JSA.state.attachFailures||[]).length, text: (document.getElementById('attachStatus').textContent||''), toast: (document.getElementById('toast').innerText||'').trim(), log: (JSA.state.attachLog||[]).map(l=>({p:l.purpose, ph:l.phase, ep:l.epoch})), epoch: JSA.state.docEpoch})")
        ck.ok("F34-01: 첨부 enqueue 후 새 문서로 전환하면 대기 작업은 시작하지 않고(skip-stale-start) 실행 중 작업은 완료 시 폐기(abort-stale)",
              af["photos"] == 0 and af["fails"] == 0 and any(l["ph"] == "skip-stale-start" for l in af["log"]) and any(str(l["ph"]).startswith("abort-stale") for l in af["log"]),
              {"photos": af["photos"], "fails": af["fails"], "log": af["log"]})
        ck.ok("F34-01: 전환 후 이전 문서 첨부 오류·안내·토스트가 새 문서에 남지 않음",
              af["fails"] == 0 and af["text"].strip() == "" and "첨부" not in af["toast"] and "실패" not in af["toast"] and "넣었" not in af["toast"], {"text": af["text"][:80], "toast": af["toast"][:80]})
        ctx.close()

        # (b) 디코드 실패가 문서 전환 뒤 도착 → 새 문서에 오류·토스트 없음
        ctx, page = new_page(browser, base)
        page.evaluate(CIB_GATE_JS)
        page.set_input_files("#fileInput", [payload("late-fail.jpg", jpg1, "")])
        page.wait_for_function("() => window.__cibGate && window.__cibGate.hit >= 1", timeout=8000)
        page.evaluate("() => document.getElementById('btnNewDoc').click()")
        page.wait_for_timeout(300)
        page.evaluate("() => window.__cibRelease(false)")
        page.wait_for_timeout(1000)
        lf = page.evaluate("() => ({photos: JSA.state.photos.length, fails: (JSA.state.attachFailures||[]).length, text: (document.getElementById('attachStatus').textContent||''), toast: (document.getElementById('toast').innerText||'').trim(), log: (JSA.state.attachLog||[]).map(l=>l.phase)})")
        ck.ok("F34-01: 문서 전환 뒤 도착한 이전 문서의 디코드 실패는 새 문서 오류 목록·토스트에 들어가지 않음",
              lf["photos"] == 0 and lf["fails"] == 0 and lf["text"].strip() == "" and "실패" not in lf["toast"] and "못했" not in lf["toast"] and any(str(x).startswith("abort-stale") for x in lf["log"]),
              lf)
        ctx.close()

        # (c) 사진 교체 지연 중 새 문서 전환 → 새 문서 사진(E,F) 보존, 교체 폐기, 안내 문구 없음
        ctx, page = new_page(browser, base)
        page.set_input_files("#fileInput", [payload("A.jpg", jpg1, ""), payload("B.jpg", jpg2, "")])
        page.wait_for_timeout(2200)
        before = snap_photos(page)
        uid_b = before[1]["uid"]
        page.evaluate(MASK_GATE_JS)
        page.evaluate("(uid) => document.getElementById('photoReplaceInput').setAttribute('data-target-uid', uid)", uid_b)
        page.set_input_files("#photoReplaceInput", [payload("replacement.jpg", jpg3, "")])
        page.wait_for_function("() => window.__maskGate && window.__maskGate.hit >= 1", timeout=8000)
        page.evaluate("() => document.getElementById('btnNewDoc').click()")
        page.wait_for_timeout(350)
        page.evaluate("""async ({eb64, fb64}) => {
          function f(b64, name) { const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); return new File([bin], name, { type: 'image/jpeg' }); }
          if (JSA.debugAddFilesNow) await JSA.debugAddFilesNow([f(eb64, 'E.jpg'), f(fb64, 'F.jpg')]);
        }""", {"eb64": base64.b64encode(jpg2).decode(), "fb64": base64.b64encode(jpg3).decode()})
        page.wait_for_timeout(1800)
        before_rel = snap_photos(page)
        page.evaluate("() => window.__maskRelease()")
        page.wait_for_timeout(1200)
        after = snap_photos(page)
        rf = fail_state(page)
        ck.ok("F34-01: 교체 변환 지연 중 새 문서로 전환하면 교체를 폐기하고 새 문서 사진(E,F)을 덮어쓰지 않으며 오래된 안내 문구도 없음",
              len(before_rel) == 2 and len(after) == 2 and [x["uid"] for x in after] == [x["uid"] for x in before_rel]
              and [x["name"] for x in after] == ["E.jpg", "F.jpg"] and len(rf["fails"]) == 0
              and "문서가 바뀌어" not in rf["toast"] and "교체" not in rf["toast"],
              {"before": before_rel, "after": after, "toast": rf["toast"][:80], "fails": rf["fails"], "log": rf["log"][-4:]})
        ctx.close()

        # (d) 교체 지연 중 대상 삭제 → 폐기(다른 사진 덮어쓰기 없음) + 삭제 안내 유지(기존 UX34-01 회귀)
        ctx, page = new_page(browser, base)
        page.set_input_files("#fileInput", [payload("A.jpg", jpg1, ""), payload("B.jpg", jpg2, ""), payload("C.jpg", jpg3, "")])
        page.wait_for_timeout(2400)
        sn = snap_photos(page)
        page.evaluate(MASK_GATE_JS)
        page.evaluate("(uid) => document.getElementById('photoReplaceInput').setAttribute('data-target-uid', uid)", sn[1]["uid"])
        page.set_input_files("#photoReplaceInput", [payload("replacement.jpg", jpg1, "")])
        page.wait_for_function("() => window.__maskGate && window.__maskGate.hit >= 1", timeout=8000)
        page.evaluate("(uid) => { const b = document.querySelector('[data-rm-photo=\"' + uid + '\"]'); if (b) b.click(); }", sn[1]["uid"])
        page.wait_for_timeout(200)
        page.evaluate("() => window.__maskRelease()")
        page.wait_for_timeout(1200)
        del1 = snap_photos(page)
        dels = fail_state(page)
        ck.ok("F34-01 회귀: 교체 지연 중 대상 사진을 삭제하면 교체를 폐기하고 나머지 사진 보존 + 삭제 안내",
              len(del1) == 2 and [x["uid"] for x in del1] == [sn[0]["uid"], sn[2]["uid"]] and "삭제" in dels["toast"], {"after": del1, "toast": dels["toast"][:80]})
        ctx.close()

        browser.close()
    srv.shutdown()

    out_dir = os.path.join(ROOT, "verification", "issue34-jsa-file-detailed", "results")
    os.makedirs(out_dir, exist_ok=True)
    summ = ck.summary()
    with open(os.path.join(out_dir, f"file-compat-{tag}.json"), "w", encoding="utf-8") as f:
        json.dump(summ, f, ensure_ascii=False, indent=1)
    print(f"\n{summ['pass']}/{summ['total']} passed (tag={tag})")
    if summ["failed"]:
        for x in summ["failed"]:
            print(" FAILED: " + x["name"] + " — " + x["detail"][:200])
        sys.exit(1)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--tag", default="after")
    ap.add_argument("--root", default=ROOT)
    a = ap.parse_args()
    run(a.tag, a.root)
