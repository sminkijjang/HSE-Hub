#!/usr/bin/env python3
"""Issue #34 HSE-JSA-UX-01 — JSA 모바일 첨부·저장 안정화 및 화면 정리 검증.

실기기(iPhone Safari) 접근 불가 → headless Chromium(모바일 390×844·PC 1440×900)에서
가상 파일과 모의 응답(/api/jsa-analyze, 가짜 Supabase 클라이언트)만으로 확인한다.
실제 AI 호출·운영 DB·운영 설정 변경 없음.

사용
  python3 tests/jsa-ux01-check.py [--tag after] [--root /path/to/repo]
결과
  verification/issue-34-jsa-ux/results-<tag>.json
  verification/issue-34-jsa-ux/shots/*
"""
import argparse
import base64
import json
import os
import sys
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIX = os.path.join(ROOT, "tests", "fixtures")
OUT_BASE = os.path.join(ROOT, "verification", "issue-34-jsa-ux")

AI_RESULT = {
    "ok": True, "detailLevel": "simple", "model": "mock-model", "ms": 120,
    "result": {
        "flow": ["전원 차단 및 LOTO", "점검", "정리"],
        "phases": [
            {"phase": "1. 작업전", "rows": [{"task": "전원 차단 확인", "hazard": "감전", "measure": "차단기 잠금·검전", "evidence": "image.jpg"}]},
            {"phase": "2. 작업시", "rows": [{"task": "설비 점검", "hazard": "끼임", "measure": "방호덮개 고정", "evidence": "image.jpg"}]},
            {"phase": "3. 작업종료 후", "rows": [{"task": "공구 정리", "hazard": "전도", "measure": "정리정돈", "evidence": "image.jpg"}]},
        ],
        "summary": "모의 점검 작업", "ppe": ["안전모", "안전화"], "tools": ["렌치"],
        "observed": ["현장 사진 확인"], "needCheck": ["작업 높이"],
    },
}

UPGRADE_RESULT = {
    "ok": True, "detailLevel": "simple", "model": "mock-model", "ms": 100,
    "result": {
        "diagnosis": {"summary": "모의 진단", "gaps": ["전원 차단"], "strengths": ["작업 순서 기재"]},
        "upgraded": {
            "flowSteps": ["전원 차단", "점검", "정리"],
            "items": [{"phase": "1. 작업전", "rows": [{"work": "전원 차단", "hazard": "감전", "control": "잠금", "evidence": "기존 문서"}]}],
            "meta": {"taskName": "모의 개선 작업", "process": "점검"}
        }
    }
}

MOCK_SUPABASE_JS = r"""
(function () {
  function now() { return new Date().toISOString(); }
  var db = window.__mockDb = window.__mockDb || { rows: [], seq: 1, inserts: 0, updates: 0, deletes: 0,
    insertNetworkFailOnce: false, insertConflictOnce: false, insertErrorOnce: null, lastInsert: null,
    updatesAttempted: 0, lastUpdate: null, insertConflicts: 0,
    updateErrorOnce: null, updateThrowOnce: false, updateNetworkFailOnce: false, keySelectMissOnce: false };
  ['updatesAttempted', 'insertConflicts'].forEach(function (k) { if (typeof db[k] !== 'number') db[k] = 0; });
  ['updateThrowOnce', 'updateNetworkFailOnce', 'keySelectMissOnce'].forEach(function (k) { if (typeof db[k] !== 'boolean') db[k] = false; });
  if (typeof db.updateErrorOnce === 'undefined') db.updateErrorOnce = null;
  function matchFilters(row, filters, contains) {
    for (var i = 0; i < filters.length; i++) {
      var f = filters[i];
      if (String(row[f[0]]) !== String(f[1])) return false;
    }
    if (contains && contains[0] === 'workflow') {
      var want = contains[1] && contains[1].save && contains[1].save.key;
      var wf = row.workflow || {};
      if (typeof wf === 'string') { try { wf = JSON.parse(wf); } catch (e) { wf = {}; } }
      var got = wf && wf.save && wf.save.key;
      if (!want || got !== want) return false;
    }
    return true;
  }
  function query(table) {
    var op = 'select', payload = null, filters = [], contains = null, limitN = null, singleMode = false;
    var api = {
      select: function () { return api; },
      order: function () { return api; },
      limit: function (n) { limitN = n; return api; },
      eq: function (c, v) { filters.push([c, v]); return api; },
      contains: function (c, v) { contains = [c, v]; return api; },
      insert: function (row) { op = 'insert'; payload = row; return api; },
      update: function (row) { op = 'update'; payload = row; return api; },
      delete: function () { op = 'delete'; return api; },
      single: function () { singleMode = true; return run(); },
      maybeSingle: function () { singleMode = true; return run(); },
      then: function (res, rej) { return run().then(res, rej); }
    };
    function run() {
      if (table !== 'jsa_documents') return Promise.resolve({ data: null, error: null });
      if (op === 'select') {
        var out = db.rows.filter(function (r) { return matchFilters(r, filters, contains); });
        /* FIX-02 시험 — 23505 회복 분기 합성: 첫 저장 키 조회만 비워 둔다 */
        if (contains && db.keySelectMissOnce) { db.keySelectMissOnce = false; out = []; }
        if (limitN != null) out = out.slice(0, limitN);
        return Promise.resolve({ data: singleMode ? (out[0] || null) : out, error: null });
      }
      if (op === 'insert') {
        if (db.insertErrorOnce) { var er = db.insertErrorOnce; db.insertErrorOnce = null; return Promise.resolve({ data: null, error: er }); }
        db.inserts++;
        db.lastInsert = payload;
        var dup = db.rows.some(function (r) { return r.doc_no === payload.doc_no && Number(r.revision_no) === Number(payload.revision_no); });
        if (dup || db.insertConflictOnce) {
          db.insertConflictOnce = false;
          db.insertConflicts++;
          return Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "jsa_documents_user_doc_rev_uidx"' } });
        }
        var row = Object.assign({ id: 'db-' + (db.seq++), user_id: 'u-1', created_at: now(), updated_at: now(), status: 'draft' }, payload);
        db.rows.unshift(row);
        if (db.insertNetworkFailOnce) {
          db.insertNetworkFailOnce = false;
          return Promise.resolve({ data: null, error: { message: 'Failed to fetch' } });   /* 실제로는 기록됐지만 응답 유실 */
        }
        return Promise.resolve({ data: singleMode ? row : [row], error: null });
      }
      if (op === 'update') {
        db.updatesAttempted++;
        db.lastUpdate = payload;
        /* FIX-02 시험 — 합성 UPDATE 거절(오류 반환)·예외(던짐)·응답 재유실 */
        if (db.updateThrowOnce) { db.updateThrowOnce = false; return Promise.reject(new Error('mock update exception')); }
        if (db.updateErrorOnce) { var ue = db.updateErrorOnce; db.updateErrorOnce = null; return Promise.resolve({ data: null, error: ue }); }
        db.updates++;
        var hit = null;
        db.rows.forEach(function (r) { if (matchFilters(r, filters, null)) { Object.assign(r, payload, { updated_at: now() }); hit = r; } });
        if (!hit) return Promise.resolve({ data: null, error: { message: 'not found' } });
        if (db.updateNetworkFailOnce) {
          db.updateNetworkFailOnce = false;   /* 실제로는 반영됐지만 응답 유실 */
          return Promise.resolve({ data: null, error: { message: 'Failed to fetch' } });
        }
        return Promise.resolve({ data: singleMode ? hit : [hit], error: null });
      }
      if (op === 'delete') {
        db.deletes++;
        db.rows = db.rows.filter(function (r) { return !matchFilters(r, filters, null); });
        return Promise.resolve({ data: null, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    }
    return api;
  }
  window.supabase = {
    createClient: function () {
      return {
        auth: {
          getSession: function () { return Promise.resolve({ data: { session: window.__mockSession || null } }); },
          onAuthStateChange: function (fn) { window.__authCb = fn; return { data: { subscription: { unsubscribe: function () {} } } }; }
        },
        rpc: function (name) {
          if (name === 'hse_my_role') return Promise.resolve({ data: window.__mockRole || 'member', error: null });
          return Promise.resolve({ data: null, error: null });
        },
        from: function (t) { return query(t); }
      };
    }
  };
})();
"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve(root):
    srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=root))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def img_payload(name, filename):
    with open(os.path.join(FIX, filename), "rb") as f:
        return {"name": name, "mimeType": "image/jpeg", "buffer": f.read()}


# UX34-01 회귀시험용 — 사진 교체 변환(가림) 단계를 시험이 원하는 시점까지 붙잡아 두는 지연 게이트.
# 게이트는 "다음 1회"의 maskDataUrl 만 붙잡고, 나머지 첨부는 정상 처리된다.
GATE_JS = r"""() => {
  const rr = window.JSARedact;
  if (!rr || !rr.maskDataUrl) return false;
  if (!window.__repGate) {
    const orig = rr.maskDataUrl.bind(rr);
    window.__repGate = { blockNext: false, hit: 0, waiters: [] };
    rr.maskDataUrl = function (dataUrl, meta) {
      const g = window.__repGate;
      if (g.blockNext) {
        g.blockNext = false;
        g.hit++;
        return new Promise((resolve) => { g.waiters.push(() => resolve(orig(dataUrl, meta))); });
      }
      return orig(dataUrl, meta);
    };
    window.__repRelease = function () {
      const g = window.__repGate;
      const ws = g.waiters.splice(0);
      ws.forEach((fn) => fn());
    };
  }
  window.__repGate.blockNext = true;
  window.__repGate.hit = 0;
  window.__repGate.waiters = [];
  return true;
}"""


def arm_replace_gate(page):
    return page.evaluate(GATE_JS)


def start_replace(page, uid, name, fixture):
    page.evaluate("(uid) => { document.getElementById('photoReplaceInput').setAttribute('data-target-uid', uid); }", uid)
    page.set_input_files("#photoReplaceInput", [img_payload(name, fixture)])
    page.wait_for_function("() => window.__repGate && window.__repGate.hit >= 1", timeout=10000)


def release_replace(page):
    page.evaluate("() => window.__repRelease()")
    page.wait_for_timeout(2500)


def add_file_direct(page, name, fixture):
    """직렬 첨부 큐 밖에서 바로 첨부 — 교체 변환이 붙잡혀 있는 동안의 추가 첨부를 합성한다."""
    with open(os.path.join(FIX, fixture), "rb") as f:
        b64 = base64.b64encode(f.read()).decode()
    page.evaluate("""async ({name, b64}) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const file = new File([bin], name, { type: 'image/jpeg' });
      if (JSA.addFiles) { await JSA.addFiles([file]); return; }
      /* 수정 전 기준 SHA(e41c77d) 비교용 — 공개 첨부 함수가 없어 목록에 직접 넣는다 */
      const uid = 'p_fake_' + Math.random().toString(36).slice(2, 8);
      const base = JSA.state.photos[0] || {};
      JSA.state.photos.push({ id: uid, uid: uid, name: name, sourceName: name, contentKey: 'fake_' + uid,
        dataUrl: base.dataUrl || '', b64: base.b64 || '', w: base.w || 10, h: base.h || 10, sizeKB: 1, regions: [] });
    }""", {"name": name, "b64": b64})


def photo_snapshot(page):
    return page.evaluate("() => (JSA.state.photos || []).map((p) => ({uid: p.uid, name: p.name, key: p.contentKey, size: p.sizeKB}))")


class Checks:
    def __init__(self, tag):
        self.tag = tag
        self.rows = []
        self.metrics = {}

    def ok(self, name, cond, detail=""):
        self.rows.append({"name": name, "pass": bool(cond), "detail": str(detail)[:500]})
        print(("PASS " if cond else "FAIL ") + name + ((" — " + str(detail)[:200]) if (not cond and detail) else ""))
        return bool(cond)

    def summary(self):
        p = sum(1 for r in self.rows if r["pass"])
        return {"tag": self.tag, "pass": p, "total": len(self.rows),
                "failed": [r for r in self.rows if not r["pass"]], "checks": self.rows,
                "metrics": self.metrics}


def new_page(browser, base, *, mobile=False, role=None, session=False):
    viewport = {"width": 390, "height": 844} if mobile else {"width": 1440, "height": 900}
    ctx = browser.new_context(viewport=viewport, device_scale_factor=2,
                              is_mobile=mobile, has_touch=mobile)
    role_js = ("window.__mockRole = " + json.dumps(role) + ";\n") if role else ""
    sess_js = ("window.__mockSession = " + json.dumps({"user": {"id": "u-1", "email": "test@example.com", "user_metadata": {"name": "테스트"}}, "access_token": "tok"}) + ";\n") if session else "window.__mockSession = null;\n"
    ai_js = """
    window.__ai = { delay: 0, fails: 0, reqs: 0, upReqs: 0, last: null,
      analyzeBody: %s, upgradeBody: %s };
    (function () {
      var origFetch = window.fetch ? window.fetch.bind(window) : null;
      window.fetch = function (input, init) {
        var url = (typeof input === 'string') ? input : (input && input.url) || '';
        var isAnalyze = url.indexOf('/api/jsa-analyze') >= 0;
        var isUpgrade = url.indexOf('/api/jsa-upgrade') >= 0;
        if (!isAnalyze && !isUpgrade) return origFetch ? origFetch(input, init) : Promise.reject(new Error('no fetch'));
        var st = window.__ai;
        if (isAnalyze) { st.reqs++; try { st.last = JSON.parse((init && init.body) || '{}'); } catch (e) {} }
        else st.upReqs++;
        return new Promise(function (resolve, reject) {
          var signal = init && init.signal;
          var aborted = function () { var e = new Error('Aborted'); e.name = 'AbortError'; return e; };
          if (signal && signal.aborted) return reject(aborted());
          var timer = setTimeout(function () {
            if (signal && signal.aborted) return reject(aborted());
            if (st.fails > 0) {
              st.fails--;
              resolve(new Response(JSON.stringify({ ok: false, error: 'server_error', message: '모의 서버 오류' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
              return;
            }
            resolve(new Response(JSON.stringify(isUpgrade ? st.upgradeBody : st.analyzeBody), { status: 200, headers: { 'Content-Type': 'application/json' } }));
          }, st.delay || 0);
          if (signal) signal.addEventListener('abort', function () { clearTimeout(timer); reject(aborted()); });
        });
      };
    })();
    """ % (json.dumps(AI_RESULT, ensure_ascii=False), json.dumps(UPGRADE_RESULT, ensure_ascii=False))
    ctx.add_init_script(role_js + sess_js + "window.__mockDb = {rows: [], seq: 1, inserts: 0, updates: 0, deletes: 0, insertNetworkFailOnce: false, insertConflictOnce: false, insertErrorOnce: null, updatesAttempted: 0, lastUpdate: null, insertConflicts: 0, updateErrorOnce: null, updateThrowOnce: false, updateNetworkFailOnce: false, keySelectMissOnce: false};\n" + ai_js)
    page = ctx.new_page()

    def route_handler(route):
        url = route.request.url
        if any(x in url for x in ("fonts.googleapis", "fonts.gstatic", "cdn.jsdelivr", "supabase.co")):
            return route.abort()
        if "/vendor/supabase-js/" in url:
            return route.fulfill(status=200, content_type="application/javascript", body=MOCK_SUPABASE_JS)
        return route.continue_()

    page.route("**/*", route_handler)
    return ctx, page, None


def set_ai(page, **kw):
    page.evaluate("(kw) => { Object.assign(window.__ai, kw); }", kw)


def get_ai(page):
    return page.evaluate("() => ({reqs: window.__ai.reqs, upReqs: window.__ai.upReqs, last: window.__ai.last, delay: window.__ai.delay, fails: window.__ai.fails})")


def goto(page, base):
    page.goto(base + "/jsa.html?test=1", wait_until="load")
    page.wait_for_timeout(1000)


def upload_photo(page, name, fixture, input_sel="#fileInput"):
    page.set_input_files(input_sel, [img_payload(name, fixture)])
    page.wait_for_timeout(1500)


def run(tag, root):
    os.makedirs(OUT_BASE, exist_ok=True)
    shots = os.path.join(OUT_BASE, "shots")
    os.makedirs(shots, exist_ok=True)
    srv, port = serve(root)
    base = f"http://127.0.0.1:{port}"
    ck = Checks(tag)

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # =============================================================== 1) 첫 화면 구조 · 접힘 · 기본값 (모바일)
        ctx, page, stub = new_page(browser, base, mobile=True)
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        goto(page, base)
        m = {}
        m["structure"] = page.evaluate("""() => {
          const inClosed = (el) => { let p = el; while (p) { if (p.tagName === 'DETAILS' && !p.open) return true; p = p.parentElement; } return false; };
          const shown = (id) => { const e = document.getElementById(id); return !!(e && e.offsetParent !== null && !e.classList.contains('hidden') && !inClosed(e)); };
          return {
            tabs: [...document.querySelectorAll('#tabBar [data-tab]')].map(b => b.getAttribute('data-tab')),
            videoTab: !!document.querySelector('#tabBar [data-tab="video"]'),
            dashTab: !!document.querySelector('#tabBar [data-tab="dashboard"]'),
            firstScreen: ['fTaskName','dropZone','btnAnalyze'].map(id => [id, shown(id)]),
            folded: ['modeSelect','evalMethodSelect','evalStdBox','batchTitle'].map(id => { const e = document.getElementById(id); return [id, !!(e && inClosed(e))]; }),
            secInputOpen: document.getElementById('secInput').open,
            redactOpen: document.getElementById('redactDetails').open,
            batchOpen: document.getElementById('batchDetails').open,
            privacy: { on: document.getElementById('redactOn').checked, person: document.getElementById('redactPerson').checked, text: document.getElementById('redactText').checked },
            adminRowHidden: document.getElementById('adminEntryRow').classList.contains('hidden'),
            overflow: document.documentElement.scrollWidth - window.innerWidth
          };
        }""")
        ck.metrics["mobile_structure"] = m["structure"]
        ck.ok("첫 화면 탭은 '새 JSA 작성·기존 JSA' 두 갈래", m["structure"]["tabs"] == ["new", "existing"], m["structure"]["tabs"])
        ck.ok("상단 탭에 영상·대시보드 중복 진입점 없음", not m["structure"]["videoTab"] and not m["structure"]["dashTab"])
        ck.ok("첫 화면 노출은 작업명·사진 첨부·AI 초안 버튼", all(v for _, v in m["structure"]["firstScreen"]) and shown_ok(m["structure"]), m["structure"]["firstScreen"])
        ck.ok("평가 방식·작성 모드·회사 표준·일괄 입력은 접힘", m["structure"]["secInputOpen"] is False and m["structure"]["redactOpen"] is False and m["structure"]["batchOpen"] is False and all(v for _, v in m["structure"]["folded"]), m["structure"]["folded"])
        ck.ok("개인정보 가림 기본값 3종 모두 켜짐", all(m["structure"]["privacy"].values()), m["structure"]["privacy"])
        ck.ok("게스트는 승인·관리 진입 영역이 숨겨짐", m["structure"]["adminRowHidden"] is True)
        ck.ok("모바일 390 첫 화면 가로 넘침 없음", m["structure"]["overflow"] <= 1, m["structure"]["overflow"])
        page.screenshot(path=os.path.join(shots, "mobile-01-first-screen.png"), full_page=False)

        # 첨부 방식 선택 → 전용 영상 분석이 같은 흐름 안에 열린다
        page.click('#attachModeSwitch [data-attach-mode="video"]')
        page.wait_for_timeout(300)
        vid = page.evaluate("""() => {
          const box = document.getElementById('videoDedicatedBox');
          const v = document.getElementById('viewVideo');
          return { boxVisible: !!(box && !box.classList.contains('hidden') && box.offsetParent !== null),
                   videoVisible: !!(v && !v.classList.contains('hidden') && v.offsetParent !== null),
                   hasDrop: !!document.getElementById('vDropZone'), hasAnalyze: !!document.getElementById('vAnalyze'),
                   insideNew: !!document.querySelector('#viewNew #videoDedicatedBox #viewVideo') };
        }""")
        ck.metrics["video_option"] = vid
        ck.ok("전용 영상 기능이 새 작성 흐름 안의 선택으로 보존", all(vid.values()), vid)
        page.screenshot(path=os.path.join(shots, "mobile-02-video-option.png"), full_page=False)
        page.click('#attachModeSwitch [data-attach-mode="photo"]')
        page.wait_for_timeout(200)

        # 첨부 오류 표시(지원하지 않는 형식) — 저장 충돌과 다른 상자
        page.set_input_files("#fileInput", [{"name": "notes.txt", "mimeType": "text/plain", "buffer": b"hello"}])
        page.wait_for_timeout(500)
        errbox = page.evaluate("""() => {
          const el = document.getElementById('attachStatus');
          return { visible: !!el && !el.classList.contains('hidden'), text: (el && el.innerText) || '',
                   hasRetry: !!el.querySelector('[data-attach-retry]'), failures: (JSA.state.attachFailures||[]).map(f=>f.code),
                   saveConflictHidden: document.getElementById('saveConflictBox').classList.contains('hidden') };
        }""")
        ck.ok("지원하지 않는 파일은 첨부 오류 상자에 사유·재시도 표시", errbox["visible"] and "첨부 오류" in errbox["text"] and errbox["hasRetry"] and "unsupported_type" in errbox["failures"] and errbox["saveConflictHidden"], errbox)
        page.screenshot(path=os.path.join(shots, "mobile-03-attach-error.png"), full_page=False)
        page.evaluate("() => { const b = document.querySelector('[data-attach-dismiss]'); if (b) b.click(); }")
        page.wait_for_timeout(200)

        # 같은 이름 다른 사진 2장 + 삭제 후 같은 사진 재선택 + 교체 + 영상
        page.set_input_files("#fileInput", [
            img_payload("image.jpg", "jsa-batch-photo-1.jpg"),
            img_payload("image.jpg", "jsa-batch-photo-2.jpg"),
        ])
        page.wait_for_timeout(3000)
        same = page.evaluate("""() => ({
          count: JSA.state.photos.length,
          names: JSA.state.photos.map(p => p.name),
          uids: JSA.state.photos.map(p => p.uid),
          keys: JSA.state.photos.map(p => p.contentKey),
          sources: JSA.state.photos.map(p => p.sourceName),
          listRows: [...document.querySelectorAll('#photoList > div')].map(d => d.textContent.replace(/\\s+/g,' ').trim())
        })""")
        ck.metrics["same_name_photos"] = same
        ck.ok("이름이 같은 서로 다른 사진 2장을 둘 다 보존(덮어쓰기·무시 없음)",
              same["count"] == 2 and len(set(same["uids"])) == 2 and len(set(same["keys"])) == 2 and same["names"] == ["image.jpg", "image (2).jpg"],
              same)
        ck.ok("사진 카드에 교체 버튼이 사진마다 따로 있음", all("교체" in r for r in same["listRows"]) and len(same["listRows"]) == 2, same["listRows"])

        # 삭제 후 같은 사진 재선택 (input.value 초기화 확인)
        first_uid = same["uids"][0]
        page.evaluate("(uid) => { const b = document.querySelector('[data-rm-photo=\"' + uid + '\"]'); if (b) b.click(); }", first_uid)
        page.wait_for_timeout(300)
        after_del = page.evaluate("() => JSA.state.photos.length")
        page.set_input_files("#fileInput", [img_payload("image.jpg", "jsa-batch-photo-1.jpg")])
        page.wait_for_timeout(2000)
        re = page.evaluate("""() => ({count: JSA.state.photos.length, names: JSA.state.photos.map(p=>p.name),
              inputValue: document.getElementById('fileInput').value})""")
        ck.ok("삭제 후 같은 사진 재선택이 정상 동작(input.value 초기화)", after_del == 1 and re["count"] == 2 and re["inputValue"] == "", {"after_del": after_del, **re})

        # 사진 추가·교체로 작업명·편집 내용 보존 + 교체는 선택한 사진만 바뀜
        page.fill("#fTaskName", "보존 테스트 작업")
        page.click("#btnAnalyze")
        page.wait_for_selector("#secResult:not(.hidden)", timeout=10000)
        page.wait_for_timeout(500)
        page.evaluate("""() => { const ta = document.querySelector('#phaseEditors textarea[data-cell$="task"]'); if (ta) { ta.value = '직접 수정한 작업내용'; ta.dispatchEvent(new Event('input', {bubbles:true})); } }""")
        page.wait_for_timeout(200)
        before = page.evaluate("""() => ({task: fTaskName.value, docNo: fDocNo.value, first: JSA.state.doc.phases[0].rows[0].task,
             uids: JSA.state.photos.map(p=>p.uid), keys: JSA.state.photos.map(p=>p.contentKey), names: JSA.state.photos.map(p=>p.name)})""")
        page.set_input_files("#fileInput", [img_payload("extra.jpg", "jsa-batch-photo-3.jpg")])
        page.wait_for_timeout(2000)
        after_add = page.evaluate("""() => ({task: fTaskName.value, docNo: fDocNo.value, first: JSA.state.doc.phases[0].rows[0].task,
             count: JSA.state.photos.length, names: JSA.state.photos.map(p=>p.name)})""")
        ck.ok("사진 추가로 작업명·문서번호·편집 내용이 초기화되지 않음",
              after_add["task"] == before["task"] and after_add["docNo"] == before["docNo"] and after_add["first"] == "직접 수정한 작업내용" and after_add["count"] == 3,
              {"before": before, "after": after_add})

        # 선택한 사진만 교체
        target_uid = before["uids"][1] if len(before["uids"]) > 1 else before["uids"][0]
        other_uid = before["uids"][0]
        page.evaluate("(uid) => { const b = document.querySelector('[data-replace-photo=\"' + uid + '\"]'); if (b) b.click(); }", target_uid)
        page.wait_for_timeout(200)
        page.set_input_files("#photoReplaceInput", [img_payload("replacement.jpg", "jsa-batch-photo-3.jpg")])
        page.wait_for_timeout(2000)
        after_rep = page.evaluate("""() => ({task: fTaskName.value, first: JSA.state.doc.phases[0].rows[0].task,
             photos: JSA.state.photos.map(p=>({uid:p.uid, name:p.name, key:p.contentKey})), count: JSA.state.photos.length})""")
        ck.ok("사진 교체는 선택한 사진만 바꾸고 다른 사진·작업명·편집 내용 보존",
              after_rep["count"] == 3 and after_rep["task"] == "보존 테스트 작업" and after_rep["first"] == "직접 수정한 작업내용"
              and any(p["uid"] == other_uid for p in after_rep["photos"])
              and any(p["name"] == "replacement.jpg" for p in after_rep["photos"])
              and not any(p["uid"] == target_uid for p in after_rep["photos"]),
              {"target": target_uid, "other": other_uid, "after": after_rep})

        # 영상 첨부 — 장면이 사진처럼 들어오고 이름이 겹치지 않는다(최대 5장)
        vpath = os.path.join(FIX, "jsa-privacy-scene.webm")
        with open(vpath, "rb") as f:
            vbuf = f.read()
        page.set_input_files("#fileInput", [{"name": "video.webm", "mimeType": "video/webm", "buffer": vbuf}])
        page.wait_for_timeout(5000)
        vstate = page.evaluate("""() => ({count: JSA.state.photos.length, fromVideo: JSA.state.photos.filter(p=>p.fromVideo).length,
             names: JSA.state.photos.map(p=>p.name), status: (analyzeStatus.innerText||'').slice(0,120)})""")
        ck.ok("영상 첨부 시 장면이 사진 목록에 들어오고 최대 5장을 지킴", vstate["count"] <= 5 and vstate["fromVideo"] >= 1, vstate)
        ck.ok("공통 페이지 오류 없음(모바일 첫 흐름)", len(errs) == 0, errs[:2])
        ctx.close()

        # =============================================================== 2) 상태 격리·dirty 가드
        ctx, page, stub = new_page(browser, base, mobile=True)
        dialogs = []
        dialog_mode = {"accept": True}
        def on_dialog(d):
            dialogs.append(d.message)
            d.accept() if dialog_mode["accept"] else d.dismiss()
        page.on("dialog", on_dialog)
        goto(page, base)
        seed = [
            {"id": "loc-a", "origin": "local", "meta": {"docNo": "HSE-JSA-2026-901", "rev": "0", "taskName": "기존 A", "date": "2026-12-22"},
             "flow": ["A"], "items": [{"phase": "1. 작업전", "task": "A작업", "hazard": "A위험", "measure": "A대책"}], "media": [], "detailLevel": "simple", "status": "draft", "workflow": {},
             "createdAt": "2026-12-22T00:00:00Z", "updatedAt": "2026-12-22T00:00:00Z"},
            {"id": "loc-b", "origin": "local", "meta": {"docNo": "HSE-JSA-2026-902", "rev": "0", "taskName": "기존 B", "date": "2026-12-22"},
             "flow": ["B"], "items": [{"phase": "1. 작업전", "task": "B작업", "hazard": "B위험", "measure": "B대책"}], "media": [], "detailLevel": "simple", "status": "draft", "workflow": {},
             "createdAt": "2026-12-22T00:00:00Z", "updatedAt": "2026-12-22T00:00:00Z"},
        ]
        page.evaluate("(d) => localStorage.setItem('hse.jsa.docs.v1', JSON.stringify(d))", seed)
        page.reload(wait_until="load")
        page.wait_for_timeout(900)
        upload_photo(page, "stale.jpg", "jsa-batch-photo-1.jpg")
        # 기존 JSA → 저장된 JSA 열기
        page.click('#tabBar [data-tab="existing"]')
        page.wait_for_timeout(500)
        subtabs_vis = page.evaluate("""() => ({existingVisible: !document.getElementById('viewExisting').classList.contains('hidden'),
            subs: [...document.querySelectorAll('#existingSubTabs [data-tab]')].map(b=>b.getAttribute('data-tab')),
            historyVisible: !document.getElementById('viewHistory').classList.contains('hidden')})""")
        ck.ok("기존 JSA 한곳에서 열기·유사 찾기·기존 파일 개선을 구분해 제공",
              subtabs_vis["existingVisible"] and subtabs_vis["subs"] == ["history", "similar", "upgrade"] and subtabs_vis["historyVisible"], subtabs_vis)
        page.click('#existingSubTabs [data-tab="similar"]')
        page.wait_for_timeout(300)
        sim_vis = page.evaluate("() => !document.getElementById('viewSimilar').classList.contains('hidden') && document.getElementById('viewHistory').classList.contains('hidden')")
        page.click('#existingSubTabs [data-tab="upgrade"]')
        page.wait_for_timeout(300)
        upg_vis = page.evaluate("() => !document.getElementById('viewUpgrade').classList.contains('hidden')")
        ck.ok("기존 JSA 하위 화면 전환(유사·Upgrade)", sim_vis and upg_vis, {"similar": sim_vis, "upgrade": upg_vis})
        page.click('#existingSubTabs [data-tab="history"]')
        page.wait_for_timeout(400)
        page.evaluate("() => { const b = [...document.querySelectorAll('#histList [data-act=\"open\"]')].find(x => x.getAttribute('data-id') === 'loc-a'); if (b) b.click(); }")
        page.wait_for_timeout(500)
        opened = page.evaluate("""() => ({current: (JSA.state.current||{}).id || null, task: fTaskName.value,
             photosStill: JSA.state.photos.length, photoList: (document.getElementById('photoList').innerText||'').trim().length})""")
        ck.ok("기존 문서를 열면 이전 첨부·사진 목록이 넘어오지 않음",
              opened["current"] == "loc-a" and opened["task"] == "기존 A" and opened["photosStill"] == 0 and opened["photoList"] == 0, opened)

        # dirty 수정 후 다른 문서 열기 — 취소하면 유지, 확인하면 열림
        page.evaluate("""() => { const ta = document.querySelector('#phaseEditors textarea[data-cell$="task"]'); if (ta) { ta.value='저장 안 한 수정'; ta.dispatchEvent(new Event('input',{bubbles:true})); } }""")
        page.wait_for_timeout(150)
        dialogs.clear(); dialog_mode["accept"] = False
        page.click('#tabBar [data-tab="existing"]'); page.wait_for_timeout(400)
        page.evaluate("() => { const b = [...document.querySelectorAll('#histList [data-act=\"open\"]')].find(x => x.getAttribute('data-id') === 'loc-b'); if (b) b.click(); }")
        page.wait_for_timeout(400)
        stayed = page.evaluate("""() => ({cur: (JSA.state.current||{}).id || null, task: fTaskName.value,
             first: JSA.state.doc && JSA.state.doc.phases[0].rows[0].task, dirty: JSA.state.dirty})""")
        ck.ok("수정한 문서를 다른 문서로 바꾸려 하면 확인창이 뜨고, 취소하면 편집 내용 유지",
              len(dialogs) >= 1 and stayed["cur"] == "loc-a" and stayed["first"] == "저장 안 한 수정" and stayed["dirty"] is True,
              {"dialogs": len(dialogs), "stayed": stayed})
        # beforeunload dirty guard
        bu = page.evaluate("""() => { const e = new Event('beforeunload', {cancelable:true}); const r = window.dispatchEvent(e); return {prevented: e.defaultPrevented}; }""")
        ck.ok("저장하지 않은 변경이 있으면 페이지 이탈(beforeunload) 전에도 확인", bu["prevented"] is True, bu)
        dialogs.clear(); dialog_mode["accept"] = True
        page.evaluate("() => { const b = [...document.querySelectorAll('#histList [data-act=\"open\"]')].find(x => x.getAttribute('data-id') === 'loc-b'); if (b) b.click(); }")
        page.wait_for_timeout(400)
        switched = page.evaluate("() => ({cur: (JSA.state.current||{}).id || null, task: fTaskName.value, dirty: JSA.state.dirty})")
        ck.ok("확인하면 다른 문서를 열고 dirty 해제", len(dialogs) >= 1 and switched["cur"] == "loc-b" and switched["task"] == "기존 B" and switched["dirty"] is False,
              {"dialogs": len(dialogs), "switched": switched})

        # 참고본 불러오기(loadAsNew) — 사진·분석 격리 + dirty 가드
        upload_photo(page, "before-load.jpg", "jsa-batch-photo-1.jpg")
        page.evaluate("""() => { const ta = document.querySelector('#phaseEditors textarea[data-cell$="task"]'); if (ta) { ta.value='또 수정'; ta.dispatchEvent(new Event('input',{bubbles:true})); } }""")
        dialogs.clear(); dialog_mode["accept"] = False
        page.click('#tabBar [data-tab="existing"]'); page.wait_for_timeout(400)
        page.evaluate("() => { const b = [...document.querySelectorAll('#histList [data-act=\"dup\"]')].find(x => x.getAttribute('data-id') === 'loc-a'); if (b) b.click(); }")
        page.wait_for_timeout(400)
        ck.ok("참고본 불러오기도 dirty 확인창을 띄운다(취소 시 유지)", len(dialogs) >= 1 and page.evaluate("() => (JSA.state.current||{}).id") == "loc-b", len(dialogs))
        dialogs.clear(); dialog_mode["accept"] = True
        page.evaluate("() => { const b = [...document.querySelectorAll('#histList [data-act=\"dup\"]')].find(x => x.getAttribute('data-id') === 'loc-a'); if (b) b.click(); }")
        page.wait_for_timeout(500)
        lan = page.evaluate("""() => ({cur: JSA.state.current, task: fTaskName.value, photos: JSA.state.photos.length, ref: !!JSA.state.reference, dirty: JSA.state.dirty})""")
        ck.ok("참고본을 새 JSA로 불러오면 이전 첨부가 넘어오지 않는다", lan["cur"] is None and lan["task"] == "기존 A" and lan["photos"] == 0 and lan["ref"], lan)
        ctx.close()

        # =============================================================== 3) 비동기 경쟁 · 취소 · 실패 보존
        ctx, page, stub = new_page(browser, base, mobile=True)
        dialogs = []
        page.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))
        goto(page, base)
        set_ai(page, delay=1000)
        page.fill("#fTaskName", "레이스 테스트")
        page.evaluate("() => document.getElementById('btnAnalyze').click()")
        page.wait_for_timeout(150)
        cancel_visible = page.evaluate("() => !document.getElementById('btnCancelAnalyze').classList.contains('hidden') && document.getElementById('btnAnalyze').disabled")
        page.evaluate("() => document.getElementById('btnNewDoc').click()")
        page.wait_for_timeout(1500)
        stale = page.evaluate("""() => ({hasDoc: !!JSA.state.doc, resultVisible: !document.getElementById('secResult').classList.contains('hidden'),
             status: (analyzeStatus.innerText||'').trim(), task: fTaskName.value, busy: JSA.state.busy, analyzing: JSA.state.analyzing})""")
        ck.ok("분석 중 새 문서로 이동하면 늦게 온 결과가 새 화면에 붙지 않는다",
              cancel_visible and stale["hasDoc"] is False and stale["resultVisible"] is False and stale["busy"] is False and stale["analyzing"] is False, {"cancel_visible": cancel_visible, "stale": stale})

        # 분석 취소 버튼
        set_ai(page, reqs=0)
        page.fill("#fTaskName", "취소 테스트")
        page.evaluate("() => document.getElementById('btnAnalyze').click()")
        page.wait_for_timeout(150)
        page.click("#btnCancelAnalyze")
        page.wait_for_timeout(1300)
        canceled = page.evaluate("""() => ({hasDoc: !!JSA.state.doc, status: (analyzeStatus.innerText||''), task: fTaskName.value,
             busy: JSA.state.busy, analyzing: JSA.state.analyzing, cancelHidden: document.getElementById('btnCancelAnalyze').classList.contains('hidden'),
             btnDisabled: document.getElementById('btnAnalyze').disabled})""")
        canceled.update(get_ai(page))
        ck.ok("분석 취소 — 취소 안내·입력 보존·늦은 응답 무시·버튼 복구",
              canceled["hasDoc"] is False and "취소" in canceled["status"] and canceled["task"] == "취소 테스트"
              and canceled["busy"] is False and canceled["analyzing"] is False and canceled["cancelHidden"] and not canceled["btnDisabled"] and canceled["reqs"] == 1,
              canceled)

        # 분석 중 사진 변경 → 무효화
        page.fill("#fTaskName", "사진 변경 테스트")
        upload_photo(page, "before-race.jpg", "jsa-batch-photo-1.jpg")
        page.evaluate("() => document.getElementById('btnAnalyze').click()")
        page.wait_for_timeout(150)
        page.set_input_files("#fileInput", [img_payload("during.jpg", "jsa-batch-photo-2.jpg")])
        page.wait_for_timeout(1500)
        pchange = page.evaluate("""() => ({hasDoc: !!JSA.state.doc, photos: JSA.state.photos.length, status: (analyzeStatus.innerText||''),
             busy: JSA.state.busy, analyzing: JSA.state.analyzing})""")
        ck.ok("분석 중 사진이 바뀌면 이전 분석은 무효화되고 사진 목록은 새 사진으로 유지",
              pchange["hasDoc"] is False and pchange["photos"] == 2 and ("멈췄" in pchange["status"] or "바뀌어" in pchange["status"]) and pchange["busy"] is False,
              pchange)

        # 더블클릭 → 요청 1회
        set_ai(page, delay=400, reqs=0)
        page.fill("#fTaskName", "더블클릭")
        page.evaluate("() => { const b = document.getElementById('btnAnalyze'); b.click(); b.click(); }")
        page.wait_for_timeout(1300)
        dreqs = get_ai(page)["reqs"]
        ck.ok("분석 버튼 연속 클릭에도 요청은 1회", dreqs == 1, dreqs)

        # 실패 시 편집 내용 보존 + 다시 시도
        set_ai(page, delay=0)
        page.wait_for_timeout(200)
        # 현재 결과 있음(더블클릭 성공). 직접 수정 후 서버 오류로 재분석
        page.evaluate("""() => { const ta = document.querySelector('#phaseEditors textarea[data-cell$="task"]'); if (ta) { ta.value='실패해도 남아야 하는 수정'; ta.dispatchEvent(new Event('input',{bubbles:true})); } }""")
        set_ai(page, fails=1)
        page.evaluate("() => { JSA.analyze({confirmed:true}); }")
        page.wait_for_timeout(700)
        fail = page.evaluate("""() => ({first: JSA.state.doc && JSA.state.doc.phases[0].rows[0].task,
             status: analyzeStatus.innerText, hasRetry: !!document.querySelector('#analyzeStatus [data-analyze-retry]')})""")
        ck.ok("분석 실패 시 편집 내용 보존 + 실패 사유·다시 시도 안내",
              fail["first"] == "실패해도 남아야 하는 수정" and "실패" in fail["status"] and fail["hasRetry"], fail)
        set_ai(page, fails=0)
        page.click("#analyzeStatus [data-analyze-retry]")
        page.wait_for_timeout(900)
        retried = page.evaluate("() => ({first: JSA.state.doc && JSA.state.doc.phases[0].rows[0].task, status: analyzeStatus.innerText})")
        ck.ok("실패 후 「다시 시도」로 재분석 성공", retried["first"] == "전원 차단 확인", retried)
        ctx.close()

        # =============================================================== 4) 저장 안정화(서버 모의: 응답 유실 재시도·충돌 구분) + 정회원/관리자
        for role in ("member", "admin"):
            ctx, page, stub = new_page(browser, base, mobile=(role == "member"), role=role, session=True)
            page.on("dialog", lambda d: d.accept())
            errs2 = []
            page.on("pageerror", lambda e: errs2.append(str(e)))
            goto(page, base)
            page.wait_for_timeout(600)
            mem = page.evaluate("""() => ({adminRowShown: !document.getElementById('adminEntryRow').classList.contains('hidden'),
                 roleNote: document.getElementById('adminRoleNote').textContent,
                 storage: document.getElementById('storageText').innerText.slice(0,60)})""")
            ck.ok(f"{role}: 승인·이력·관리 별도 영역이 권한 계정에 보인다",
                  mem["adminRowShown"] and ((role == "admin" and "관리자" in mem["roleNote"]) or (role == "member" and "정회원" in mem["roleNote"])), mem)

            page.fill("#fTaskName", f"{role} 저장 테스트")
            page.click("#btnAnalyze")
            page.wait_for_selector("#secResult:not(.hidden)", timeout=10000)
            page.wait_for_timeout(400)
            page.evaluate("""() => { const ta = document.querySelector('#phaseEditors textarea[data-cell$="task"]'); if (ta) { ta.value='저장 실패에도 남을 수정'; ta.dispatchEvent(new Event('input',{bubbles:true})); } }""")
            page.click("#btnSave")
            page.wait_for_timeout(300)
            # 결과 작업 막대 한곳에 저장·내보내기
            bar = page.evaluate("""() => {
              const bar = document.getElementById('resultActionBar');
              const ids = ['btnSave','btnXlsx','btnPdf','btnTemplate'];
              return { inBar: ids.every(id => bar.contains(document.getElementById(id))),
                       visibleSave: [...document.querySelectorAll('button')].filter(b => b.offsetParent !== null && /JSA 저장/.test(b.textContent)).length,
                       hasSave2: !!document.getElementById('btnSave2') };
            }""")
            ck.ok(f"{role}: 저장·내보내기는 결과 작업 막대 한곳에만 있다",
                  bar["inBar"] and bar["visibleSave"] == 1 and bar["hasSave2"] is False, bar)

            if role == "member":
                # 응답 유실 시나리오: 서버에는 기록됐지만 응답 오류
                page.evaluate("() => { window.__mockDb.insertNetworkFailOnce = true; }")
                docno = page.evaluate("() => document.getElementById('svDocNo').value")
                page.click("#btnSaveGo")
                page.wait_for_timeout(700)
                failed = page.evaluate("""() => ({hint: svHint.innerText, first: JSA.state.doc.phases[0].rows[0].task,
                     rows: window.__mockDb.rows.length, inserts: window.__mockDb.inserts, saveKey: JSA.state.saveKey,
                     current: !!JSA.state.current})""")
                ck.ok("member: 저장 응답 유실 시 편집 내용 보존·재시도 안내·저장 키 유지",
                      "실패" in failed["hint"] and failed["first"] == "저장 실패에도 남을 수정" and failed["rows"] == 1 and failed["inserts"] == 1 and failed["saveKey"] and not failed["current"], failed)
                # 재시도 → 같은 저장 키로 이미 기록된 행을 찾아 중복 생성 없이 연결
                page.click("#btnSaveGo")
                page.wait_for_timeout(800)
                recovered = page.evaluate("""() => ({hint: svHint.innerText, rows: window.__mockDb.rows.length, inserts: window.__mockDb.inserts,
                     current: (JSA.state.current||{}).id || null, docNo: (JSA.state.current||{}).meta && JSA.state.current.meta.docNo,
                     edited: JSA.state.edited, dirty: JSA.state.dirty})""")
                ck.ok("member: 응답 유실 뒤 재시도가 중복 문서를 만들지 않고 기존 저장에 연결(멱등)",
                      recovered["rows"] == 1 and recovered["inserts"] == 1 and recovered["current"] and recovered["docNo"] == docno and recovered["edited"] is False and recovered["dirty"] is False,
                      recovered)

                # 저장된 문서 번호와 같은 번호를 직접 입력 → 문서 번호·개정 충돌 상자(첨부 오류와 구분)
                page.click("#btnNewDoc")
                page.wait_for_timeout(200)
                page.fill("#fTaskName", "충돌 테스트")
                page.click("#btnAnalyze")
                page.wait_for_timeout(900)
                page.click("#btnSave")
                page.wait_for_timeout(300)
                page.fill("#svDocNo", docno)
                page.click("#btnSaveGo")
                page.wait_for_timeout(500)
                confl = page.evaluate("""() => ({boxVisible: !document.getElementById('saveConflictBox').classList.contains('hidden'),
                     text: saveConflictBox.innerText, attachHidden: document.getElementById('attachStatus').classList.contains('hidden'),
                     rows: window.__mockDb.rows.length, hint: svHint.innerText, task: fTaskName.value})""")
                ck.ok("member: 문서 번호·개정 충돌은 첨부 오류와 다른 상자에 명확히 표시",
                      confl["boxVisible"] and "문서 번호·개정 충돌" in confl["text"] and "첨부 오류 아님" in confl["text"]
                      and confl["attachHidden"] and confl["rows"] == 1 and confl["task"] == "충돌 테스트", confl)
                page.screenshot(path=os.path.join(shots, "mobile-04-save-conflict.png"), full_page=False)
                # 새 번호 발급 후 저장
                page.click("#btnConflictNewNo")
                page.wait_for_timeout(900)
                fixed = page.evaluate("""() => ({rows: window.__mockDb.rows.map(r=>r.doc_no), current: (JSA.state.current||{}).meta && JSA.state.current.meta.docNo,
                     conflictHidden: document.getElementById('saveConflictBox').classList.contains('hidden')})""")
                ck.ok("member: 충돌 뒤 「새 번호 발급 후 저장」으로 저장 성공",
                      len(fixed["rows"]) == 2 and len(set(fixed["rows"])) == 2 and fixed["current"] in fixed["rows"] and fixed["conflictHidden"], fixed)

                # 서버 유일키 충돌(동시 저장 경쟁)도 충돌 상자로
                page.click("#btnNewDoc"); page.wait_for_timeout(200)
                page.fill("#fTaskName", "서버 충돌")
                page.click("#btnAnalyze"); page.wait_for_timeout(900)
                page.click("#btnSave"); page.wait_for_timeout(300)
                page.evaluate("() => { window.__mockDb.insertConflictOnce = true; }")
                page.click("#btnSaveGo"); page.wait_for_timeout(500)
                scon = page.evaluate("""() => ({boxVisible: !document.getElementById('saveConflictBox').classList.contains('hidden'),
                     text: saveConflictBox.innerText, hint: svHint.innerText})""")
                ck.ok("member: 서버 유일키 충돌도 문서 번호·개정 충돌로 구분 표시",
                      scon["boxVisible"] and "문서 번호·개정 충돌" in scon["text"], scon)

            # 관리자 화면 — 별도 영역 열기
            page.click("#adminEntryBtn")
            page.wait_for_timeout(700)
            adm = page.evaluate("""() => ({adminVisible: !document.getElementById('viewAdmin').classList.contains('hidden'),
                 dashVisible: !document.getElementById('viewDash').classList.contains('hidden'),
                 roleBadge: document.getElementById('adminRoleBadge').textContent,
                 hasApproval: !!document.getElementById('p45Approval'),
                 newHidden: document.getElementById('viewNew').classList.contains('hidden'),
                 permNote: document.getElementById('adminPermNote').textContent})""")
            ck.ok(f"{role}: 승인·이력·관리 도구가 별도 영역에서 열린다",
                  adm["adminVisible"] and adm["dashVisible"] and adm["newHidden"] and adm["hasApproval"] and adm["roleBadge"] in ("정회원", "관리자"), adm)
            page.screenshot(path=os.path.join(shots, f"{role}-05-admin-area.png"), full_page=False)
            ck.ok(f"{role}: 콘솔 오류 없음", len(errs2) == 0, errs2[:2])
            ctx.close()

        # 게스트는 관리 영역에 접근할 수 없다
        ctx, page, stub = new_page(browser, base, mobile=False)
        goto(page, base)
        guest = page.evaluate("""() => { JSA.setView('admin'); return {view: JSA.state.view, adminHidden: document.getElementById('viewAdmin').classList.contains('hidden'),
             adminRowHidden: document.getElementById('adminEntryRow').classList.contains('hidden'), resultLinkHidden: document.getElementById('resultAdminLink').classList.contains('hidden'),
             toast: (document.getElementById('toast').innerText||'')}; }""")
        ck.ok("게스트: 승인·이력·관리 영역 진입이 차단되고 진입점이 보이지 않는다",
              guest["view"] != "admin" and guest["adminHidden"] and guest["adminRowHidden"] and guest["resultLinkHidden"], guest)
        ctx.close()

        # =============================================================== 5) PC 1440 — 표 편집 초점 · 오버플로 · 스크린샷
        ctx, page, stub = new_page(browser, base, mobile=False)
        errs3 = []
        page.on("pageerror", lambda e: errs3.append(str(e)))
        goto(page, base)
        page.screenshot(path=os.path.join(shots, "desktop-01-first-screen.png"), full_page=False)
        first_pc = page.evaluate("""() => ({
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          shown: ['fTaskName','dropZone','btnAnalyze'].every(id => { const e=document.getElementById(id); return e && e.offsetParent !== null; }),
          detailsFolded: !document.getElementById('secInput').open && !document.getElementById('redactDetails').open
        })""")
        ck.ok("PC 1440 첫 화면: 작업명·첨부·AI 초안만 보이고 접힘 유지·가로 넘침 없음",
              first_pc["overflow"] <= 1 and first_pc["shown"] and first_pc["detailsFolded"], first_pc)
        upload_photo(page, "pc.jpg", "jsa-batch-photo-1.jpg")
        page.fill("#fTaskName", "PC 표 편집 테스트")
        page.click("#btnAnalyze")
        page.wait_for_selector("#secResult:not(.hidden)", timeout=10000)
        page.wait_for_timeout(600)
        pc = page.evaluate("""() => {
          const box = document.getElementById('phaseEditors');
          return { overflow: document.documentElement.scrollWidth - window.innerWidth,
                   cols: getComputedStyle(box).gridTemplateColumns.split(' ').length,
                   display: getComputedStyle(box).display,
                   editorTextareas: box.querySelectorAll('textarea').length,
                   actionSticky: getComputedStyle(document.getElementById('resultActionBar')).position };
        }""")
        ck.ok("PC 1440 결과 화면: 3단계 분석표를 3열 편집 그리드로 보여 주고 가로 넘침 없음",
              pc["display"] == "grid" and pc["cols"] == 3 and pc["editorTextareas"] >= 6 and pc["overflow"] <= 1, pc)
        page.screenshot(path=os.path.join(shots, "desktop-02-result-edit.png"), full_page=False)
        ck.ok("PC 콘솔 오류 없음", len(errs3) == 0, errs3[:2])
        ctx.close()

        # =============================================================== 6) 기존 파일 개선 — 같은 이름 다른 사진 둘 다 유지 · 업그레이드 경합 가드
        ctx, page, stub = new_page(browser, base, mobile=True)
        page.on("dialog", lambda d: d.accept())
        goto(page, base)
        page.click('#tabBar [data-tab="existing"]'); page.wait_for_timeout(300)
        page.click('#existingSubTabs [data-tab="upgrade"]'); page.wait_for_timeout(300)
        page.set_input_files("#upgFileInput", [
            img_payload("image.jpg", "jsa-batch-photo-1.jpg"),
            img_payload("image.jpg", "jsa-batch-photo-2.jpg"),
        ])
        page.wait_for_timeout(2600)
        upd = page.evaluate("""() => ({n: JSA.state.upDocImages.length, names: JSA.state.upDocImages.map(x=>x.name),
             keys: JSA.state.upDocImages.map(x=>x.contentKey), failures: (JSA.state.attachFailures||[]).length})""")
        ck.ok("기존 파일 개선: 이름이 같은 서로 다른 문서 사진 2장을 모두 읽는다(내용 해시로만 중복 판단)",
              upd["n"] == 2 and len(set(upd["keys"])) == 2, upd)
        ctx.close()

        # =============================================================== 7) FIX-01 UX34-01 — 사진 교체 비동기 변환 중 삭제·추가·문서 전환 경합
        def ux3401_page():
            ctx, page, stub = new_page(browser, base, mobile=True)
            page.on("dialog", lambda d: d.accept())
            goto(page, base)
            return ctx, page

        def upload_list(page, specs):
            page.set_input_files("#fileInput", [img_payload(n, f) for n, f in specs])
            page.wait_for_timeout(3400)

        # 7-A 지연 변환 중 대상 삭제 → 폐기(다른 사진 덮어쓰기 없음)
        ctx, page = ux3401_page()
        upload_list(page, [("A.jpg", "jsa-batch-photo-1.jpg"), ("B.jpg", "jsa-batch-photo-2.jpg"), ("C.jpg", "jsa-batch-photo-3.jpg")])
        snap = photo_snapshot(page)
        uid_a, uid_b, uid_c = [p["uid"] for p in snap]
        armed = arm_replace_gate(page)
        start_replace(page, uid_b, "replacement.jpg", "jsa-batch-photo-1.jpg")
        page.evaluate("(uid) => { const b = document.querySelector('[data-rm-photo=\"' + uid + '\"]'); if (b) b.click(); }", uid_b)
        page.wait_for_timeout(200)
        release_replace(page)
        after = photo_snapshot(page)
        toast_txt = page.evaluate("() => (document.getElementById('toast').innerText || '').trim()")
        ck.ok("UX34-01: 지연 변환 중 대상 사진을 삭제하면 교체를 폐기하고 다른 사진을 덮어쓰지 않는다",
              armed and len(after) == 2 and [p["uid"] for p in after] == [uid_a, uid_c]
              and [p["key"] for p in after] == [snap[0]["key"], snap[2]["key"]]
              and [p["name"] for p in after] == ["A.jpg", "C.jpg"] and "삭제" in toast_txt,
              {"after": after, "toast": toast_txt})
        ctx.close()

        # 7-B 지연 변환 중 대상 삭제 + 같은 자리에 새 사진 추가 → 새 사진을 덮어쓰지 않음
        ctx, page = ux3401_page()
        upload_list(page, [("A.jpg", "jsa-batch-photo-1.jpg"), ("B.jpg", "jsa-batch-photo-2.jpg")])
        snap = photo_snapshot(page)
        uid_a, uid_b = snap[0]["uid"], snap[1]["uid"]
        arm_replace_gate(page)
        start_replace(page, uid_b, "replacement.jpg", "jsa-batch-photo-1.jpg")
        page.evaluate("(uid) => { const b = document.querySelector('[data-rm-photo=\"' + uid + '\"]'); if (b) b.click(); }", uid_b)
        page.wait_for_timeout(150)
        add_file_direct(page, "added.jpg", "jsa-batch-photo-3.jpg")
        page.wait_for_timeout(150)
        before_rel = photo_snapshot(page)
        release_replace(page)
        after = photo_snapshot(page)
        ck.ok("UX34-01: 지연 변환 중 대상 삭제 뒤 같은 자리에 새 사진을 추가해도 새 사진을 덮어쓰지 않는다",
              len(before_rel) == 2 and len(after) == 2
              and after[0]["uid"] == uid_a and after[0]["key"] == snap[0]["key"]
              and after[1]["uid"] == before_rel[1]["uid"] and after[1]["name"] == "added.jpg"
              and after[1]["key"] == before_rel[1]["key"],
              {"before": before_rel, "after": after})
        ctx.close()

        # 7-C 지연 변환 중 앞 사진 삭제(인덱스 이동) + 추가 → 옮겨진 자리의 원래 사진만 교체
        ctx, page = ux3401_page()
        upload_list(page, [("A.jpg", "jsa-batch-photo-1.jpg"), ("B.jpg", "jsa-batch-photo-2.jpg")])
        snap = photo_snapshot(page)
        uid_a, uid_b = snap[0]["uid"], snap[1]["uid"]
        arm_replace_gate(page)
        start_replace(page, uid_b, "replacement.jpg", "jsa-batch-photo-1.jpg")
        page.evaluate("(uid) => { const b = document.querySelector('[data-rm-photo=\"' + uid + '\"]'); if (b) b.click(); }", uid_a)
        page.wait_for_timeout(150)
        add_file_direct(page, "added.jpg", "jsa-batch-photo-3.jpg")
        page.wait_for_timeout(150)
        before_rel = photo_snapshot(page)
        release_replace(page)
        after = photo_snapshot(page)
        ck.ok("UX34-01: 지연 변환 중 앞 사진이 삭제돼 위치가 옮겨져도 옮겨진 자리의 원래 사진만 교체하고 다른 사진은 보존",
              len(before_rel) == 2 and len(after) == 2
              and after[0]["name"] == "replacement.jpg" and after[0]["uid"] != uid_b and after[0]["key"] == snap[0]["key"]
              and after[1]["uid"] == before_rel[1]["uid"] and after[1]["name"] == "added.jpg"
              and after[1]["key"] == before_rel[1]["key"],
              {"before": before_rel, "after": after})
        ctx.close()

        # 7-D 지연 변환 중 새 문서로 전환 → 폐기(새 문서 사진 덮어쓰기 없음)
        ctx, page = ux3401_page()
        upload_list(page, [("A.jpg", "jsa-batch-photo-1.jpg"), ("B.jpg", "jsa-batch-photo-2.jpg")])
        snap = photo_snapshot(page)
        uid_b = snap[1]["uid"]
        arm_replace_gate(page)
        start_replace(page, uid_b, "replacement.jpg", "jsa-batch-photo-1.jpg")
        page.evaluate("() => document.getElementById('btnNewDoc').click()")
        page.wait_for_timeout(300)
        add_file_direct(page, "E.jpg", "jsa-batch-photo-2.jpg")
        add_file_direct(page, "F.jpg", "jsa-batch-photo-3.jpg")
        page.wait_for_timeout(150)
        before_rel = photo_snapshot(page)
        release_replace(page)
        after = photo_snapshot(page)
        doc_state = page.evaluate("() => ({doc: !!JSA.state.doc, toast: (document.getElementById('toast').innerText || '').trim()})")
        # Issue #34 F34-01 계약 갱신: 문서가 바뀐 뒤 이전 문서의 교체 결과·안내 문구가 새 문서에 남지 않는다
        # (이전 기대값은 '문서가 바뀌어' 토스트 표시였으나 파일 호환성 게이트가 오래된 메시지 유입을 금지한다)
        ck.ok("UX34-01: 지연 변환 중 새 문서로 전환하면 교체를 폐기하고 새 문서의 사진을 덮어쓰지 않는다",
              len(before_rel) == 2 and len(after) == 2
              and [p["uid"] for p in after] == [p["uid"] for p in before_rel]
              and [p["key"] for p in after] == [p["key"] for p in before_rel]
              and [p["name"] for p in after] == ["E.jpg", "F.jpg"] and doc_state["doc"] is False
              and "문서가 바뀌어" not in doc_state["toast"] and "교체" not in doc_state["toast"],
              {"before": before_rel, "after": after, "doc": doc_state})
        ctx.close()

        # =============================================================== 8) FIX-01 UX34-02 — 복사/개정 저장 멱등 키·번호·개정 유지
        ctx, page, stub = new_page(browser, base, mobile=True, role="member", session=True)
        page.on("dialog", lambda d: d.accept())
        errs4 = []
        page.on("pageerror", lambda e: errs4.append(str(e)))
        goto(page, base)
        page.wait_for_timeout(600)
        page.fill("#fTaskName", "멱등 저장 테스트")
        page.click("#btnAnalyze")
        page.wait_for_selector("#secResult:not(.hidden)", timeout=10000)
        page.wait_for_timeout(400)
        page.evaluate("""() => { const ta = document.querySelector('#phaseEditors textarea[data-cell$="task"]'); if (ta) { ta.value='초기 편집'; ta.dispatchEvent(new Event('input', {bubbles:true})); } }""")
        page.click("#btnSave")
        page.wait_for_timeout(300)
        page.click("#btnSaveGo")
        page.wait_for_timeout(800)
        base_state = page.evaluate("""() => ({rows: window.__mockDb.rows.map(r => ({id:r.id, no:r.doc_no, rev:String(r.revision_no), key:((r.workflow||{}).save||{}).key})),
             cur: (JSA.state.current||{}).id||null, docNo: (JSA.state.current||{}).meta && JSA.state.current.meta.docNo,
             rev: (JSA.state.current||{}).meta && JSA.state.current.meta.rev, key: JSA.state.saveKey, attempt: JSA.state.saveAttempt})""")
        ck.ok("UX34-02 준비: 첫 저장 성공(문서 1건·키 정리)",
              len(base_state["rows"]) == 1 and base_state["cur"] and base_state["docNo"]
              and base_state["key"] is None and base_state["attempt"] is None, base_state)
        key0 = base_state["rows"][0]["key"]

        # 8-1 새 개정판 저장 응답 유실 → 재시도 전까지 키·문서번호·개정 유지 · 편집 보존
        page.click('#svModes [data-savemode="revision"]')
        page.wait_for_timeout(200)
        mode_click = page.evaluate("() => ({mode: JSA.state.saveMode, key: JSA.state.saveKey, attempt: JSA.state.saveAttempt})")
        page.evaluate("""() => { const ta = document.querySelector('#phaseEditors textarea[data-cell$="task"]'); if (ta) { ta.value='개정 1차 편집'; ta.dispatchEvent(new Event('input', {bubbles:true})); } }""")
        page.evaluate("() => { window.__mockDb.insertNetworkFailOnce = true; }")
        page.click("#btnSaveGo")
        page.wait_for_timeout(800)
        fail1 = page.evaluate("""() => ({hint: svHint.innerText, task: JSA.state.doc.phases[0].rows[0].task,
             rows: window.__mockDb.rows.map(r => ({id:r.id, no:r.doc_no, rev:String(r.revision_no), key:((r.workflow||{}).save||{}).key})),
             inserts: window.__mockDb.inserts, key: JSA.state.saveKey, attempt: JSA.state.saveAttempt,
             curId: (JSA.state.current||{}).id||null, curRev: (JSA.state.current||{}).meta && JSA.state.current.meta.rev,
             conflictHidden: document.getElementById('saveConflictBox').classList.contains('hidden')})""")
        ck.ok("UX34-02: 새 개정판 저장 응답 유실 — 실패 안내·편집 보존·키/문서번호/개정 유지(재시도 전)",
              mode_click["mode"] == "revision" and "실패" in fail1["hint"] and fail1["task"] == "개정 1차 편집"
              and len(fail1["rows"]) == 2 and fail1["key"] and fail1["attempt"]
              and fail1["attempt"]["mode"] == "revision" and fail1["attempt"]["key"] == fail1["key"]
              and fail1["attempt"]["docNo"] == base_state["docNo"] and fail1["attempt"]["rev"] == "1"
              and fail1["key"] != key0 and fail1["curId"] == base_state["cur"] and fail1["curRev"] == "0"
              and fail1["conflictHidden"],
              {"mode_click": mode_click, "fail1": fail1})

        # 8-2 응답 유실 뒤 편집을 고쳐 재시도 → 같은 키·번호·개정으로 기존 개정 행에 연결 + 최신 편집 반영
        page.evaluate("""() => { const ta = document.querySelector('#phaseEditors textarea[data-cell$="task"]'); if (ta) { ta.value='개정 재시도 편집'; ta.dispatchEvent(new Event('input', {bubbles:true})); } }""")
        page.click("#btnSaveGo")
        page.wait_for_timeout(900)
        rec1 = page.evaluate("""() => ({hint: svHint.innerText, rows: window.__mockDb.rows.map(r => ({id:r.id, no:r.doc_no, rev:String(r.revision_no), key:((r.workflow||{}).save||{}).key, task:(r.items||[])[0]&&r.items[0].task})),
             inserts: window.__mockDb.inserts, updates: window.__mockDb.updates,
             cur: (JSA.state.current||{}) && {id:JSA.state.current.id, no:JSA.state.current.meta.docNo, rev:JSA.state.current.meta.rev, key:((JSA.state.current.workflow||{}).save||{}).key},
             edited: JSA.state.edited, dirty: JSA.state.dirty, key: JSA.state.saveKey, attempt: JSA.state.saveAttempt,
             conflictHidden: document.getElementById('saveConflictBox').classList.contains('hidden')})""")
        rev_rows = [r for r in rec1["rows"] if r["rev"] == "1"]
        ck.ok("UX34-02: 개정판 응답 유실 뒤 재시도 — 같은 키·번호·개정으로 이미 기록된 행에 연결(중복·충돌 없음)하고 재시도 사이 편집을 반영",
              len(rec1["rows"]) == 2 and rec1["inserts"] == 2 and rec1["conflictHidden"]
              and len(rev_rows) == 1 and rev_rows[0]["id"] == rec1["cur"]["id"] and rev_rows[0]["no"] == base_state["docNo"]
              and rev_rows[0]["key"] == fail1["key"] and rev_rows[0]["task"] == "개정 재시도 편집"
              and rec1["cur"]["no"] == base_state["docNo"] and rec1["cur"]["rev"] == "1" and rec1["cur"]["key"] == fail1["key"]
              and rec1["edited"] is False and rec1["dirty"] is False and rec1["key"] is None and rec1["attempt"] is None,
              rec1)

        # 8-3 저장이 끝난 뒤 의도적인 새 개정판 → 새 키·Rev+1 로 새 개정 행
        page.click("#btnSave")
        page.wait_for_timeout(300)
        page.click('#svModes [data-savemode="revision"]')
        page.wait_for_timeout(150)
        page.click("#btnSaveGo")
        page.wait_for_timeout(900)
        rev2 = page.evaluate("""() => ({rows: window.__mockDb.rows.map(r => ({id:r.id, no:r.doc_no, rev:String(r.revision_no), key:((r.workflow||{}).save||{}).key})),
             cur: (JSA.state.current||{}) && {id:JSA.state.current.id, no:JSA.state.current.meta.docNo, rev:JSA.state.current.meta.rev, key:((JSA.state.current.workflow||{}).save||{}).key},
             key: JSA.state.saveKey, attempt: JSA.state.saveAttempt, inserts: window.__mockDb.inserts})""")
        rev2_row = [r for r in rev2["rows"] if r["rev"] == "2"]
        ck.ok("UX34-02: 저장이 끝난 뒤 의도적인 새 개정판은 새 키·Rev+1 로 새 개정 행을 만든다",
              len(rev2["rows"]) == 3 and rev2["inserts"] == 3 and len(rev2_row) == 1
              and rev2_row[0]["no"] == base_state["docNo"] and rev2_row[0]["key"] != fail1["key"]
              and rev2["cur"]["rev"] == "2" and rev2["cur"]["key"] == rev2_row[0]["key"]
              and rev2["key"] is None and rev2["attempt"] is None,
              rev2)

        # 8-4 새 문서로(복사) 저장 응답 유실 → 키·새 문서번호·Rev 0 유지
        key_rev2 = rev2_row[0]["key"] if rev2_row else None
        page.click("#btnSave")
        page.wait_for_timeout(300)
        page.click('#svModes [data-savemode="copy"]')
        page.wait_for_timeout(150)
        page.evaluate("() => { window.__mockDb.insertNetworkFailOnce = true; }")
        page.click("#btnSaveGo")
        page.wait_for_timeout(800)
        fail_copy = page.evaluate("""() => ({hint: svHint.innerText, attempt: JSA.state.saveAttempt, key: JSA.state.saveKey,
             rows: window.__mockDb.rows.map(r => ({id:r.id, no:r.doc_no, rev:String(r.revision_no), key:((r.workflow||{}).save||{}).key})),
             inserts: window.__mockDb.inserts, curId: (JSA.state.current||{}).id||null,
             curRev: (JSA.state.current||{}).meta && JSA.state.current.meta.rev})""")
        expected_copy_no = fail_copy["attempt"]["docNo"] if fail_copy["attempt"] else None
        ck.ok("UX34-02: 새 문서로(복사) 저장 응답 유실 — 실패 안내·키/새 문서번호/Rev 0 유지(재시도 전)",
              "실패" in fail_copy["hint"] and len(fail_copy["rows"]) == 4 and fail_copy["key"]
              and fail_copy["attempt"] and fail_copy["attempt"]["mode"] == "copy"
              and fail_copy["attempt"]["rev"] == "0" and fail_copy["attempt"]["key"] == fail_copy["key"]
              and fail_copy["attempt"]["key"] != key_rev2 and expected_copy_no and expected_copy_no != base_state["docNo"]
              and fail_copy["curId"] == rev2["cur"]["id"] and fail_copy["curRev"] == "2",
              fail_copy)

        # 8-5 복사 응답 유실 뒤 재시도 → 같은 복사 행에 연결(중복 복사 없음)
        page.click("#btnSaveGo")
        page.wait_for_timeout(900)
        rec_copy = page.evaluate("""() => ({hint: svHint.innerText, rows: window.__mockDb.rows.map(r => ({id:r.id, no:r.doc_no, rev:String(r.revision_no), key:((r.workflow||{}).save||{}).key})),
             inserts: window.__mockDb.inserts, updates: window.__mockDb.updates,
             cur: (JSA.state.current||{}) && {id:JSA.state.current.id, no:JSA.state.current.meta.docNo, rev:JSA.state.current.meta.rev, key:((JSA.state.current.workflow||{}).save||{}).key},
             edited: JSA.state.edited, dirty: JSA.state.dirty, key: JSA.state.saveKey, attempt: JSA.state.saveAttempt,
             conflictHidden: document.getElementById('saveConflictBox').classList.contains('hidden')})""")
        copy_rows = [r for r in rec_copy["rows"] if expected_copy_no and r["no"] == expected_copy_no]
        ck.ok("UX34-02: 복사 응답 유실 뒤 재시도 — 새 키를 만들지 않고 같은 복사 행에 연결(중복 복사·충돌 없음)",
              len(rec_copy["rows"]) == 4 and rec_copy["inserts"] == 4 and rec_copy["conflictHidden"]
              and len(copy_rows) == 1 and copy_rows[0]["rev"] == "0" and copy_rows[0]["key"] == fail_copy["key"]
              and rec_copy["cur"]["id"] == copy_rows[0]["id"] and rec_copy["cur"]["no"] == expected_copy_no
              and rec_copy["cur"]["rev"] == "0" and rec_copy["cur"]["key"] == fail_copy["key"]
              and rec_copy["edited"] is False and rec_copy["dirty"] is False
              and rec_copy["key"] is None and rec_copy["attempt"] is None,
              rec_copy)

        # 8-6 복사 완료 뒤 의도적인 새 복사 → 새 문서번호·새 키로 별도 문서
        page.click("#btnSave")
        page.wait_for_timeout(300)
        page.click('#svModes [data-savemode="copy"]')
        page.wait_for_timeout(150)
        page.click("#btnSaveGo")
        page.wait_for_timeout(900)
        copy2 = page.evaluate("""() => ({rows: window.__mockDb.rows.map(r => ({id:r.id, no:r.doc_no, rev:String(r.revision_no), key:((r.workflow||{}).save||{}).key})),
             inserts: window.__mockDb.inserts,
             cur: (JSA.state.current||{}) && {id:JSA.state.current.id, no:JSA.state.current.meta.docNo, rev:JSA.state.current.meta.rev, key:((JSA.state.current.workflow||{}).save||{}).key},
             docNos: [...new Set(window.__mockDb.rows.map(r => r.doc_no))]})""")
        ck.ok("UX34-02: 복사 완료 뒤 의도적인 새 복사는 새 문서번호·새 키로 별도 문서를 만든다",
              len(copy2["rows"]) == 5 and copy2["inserts"] == 5 and len(copy2["docNos"]) == 3
              and copy2["cur"]["no"] != expected_copy_no and copy2["cur"]["no"] != base_state["docNo"]
              and copy2["cur"]["rev"] == "0" and copy2["cur"]["key"] != fail_copy["key"],
              copy2)

        # 8-7 실패한 복사 시도 뒤 저장 방식 전환(의도적 새 저장) → 새 키로 현재 문서를 제자리 갱신
        page.click("#btnSave")
        page.wait_for_timeout(300)
        page.click('#svModes [data-savemode="copy"]')
        page.wait_for_timeout(150)
        page.evaluate("() => { window.__mockDb.insertNetworkFailOnce = true; }")
        page.click("#btnSaveGo")
        page.wait_for_timeout(800)
        fail_copy2 = page.evaluate("""() => ({attempt: JSA.state.saveAttempt, key: JSA.state.saveKey, rows: window.__mockDb.rows.length,
             curId: (JSA.state.current||{}).id||null, updates: window.__mockDb.updates, inserts: window.__mockDb.inserts})""")
        page.click('#svModes [data-savemode="overwrite"]')
        page.wait_for_timeout(150)
        switched = page.evaluate("() => ({mode: JSA.state.saveMode, attempt: JSA.state.saveAttempt, key: JSA.state.saveKey})")
        page.evaluate("""() => { const ta = document.querySelector('#phaseEditors textarea[data-cell$="task"]'); if (ta) { ta.value='덮어쓰기 편집'; ta.dispatchEvent(new Event('input', {bubbles:true})); } }""")
        page.click("#btnSaveGo")
        page.wait_for_timeout(900)
        over = page.evaluate("""() => ({rows: window.__mockDb.rows.map(r => ({id:r.id, no:r.doc_no, rev:String(r.revision_no), key:((r.workflow||{}).save||{}).key, task:(r.items||[])[0]&&r.items[0].task})),
             inserts: window.__mockDb.inserts, updates: window.__mockDb.updates,
             cur: (JSA.state.current||{}) && {id:JSA.state.current.id, no:JSA.state.current.meta.docNo, rev:JSA.state.current.meta.rev, key:((JSA.state.current.workflow||{}).save||{}).key},
             attempt: JSA.state.saveAttempt})""")
        cur_row = [r for r in over["rows"] if r["id"] == fail_copy2["curId"]]
        ck.ok("UX34-02: 실패한 복사 시도 뒤 저장 방식(덮어쓰기)으로 바꾸면 의도적 새 저장으로 새 키를 발급해 현재 문서를 제자리 갱신한다(중복 생성 없음)",
              fail_copy2["attempt"] and fail_copy2["attempt"]["mode"] == "copy" and switched["mode"] == "overwrite"
              and switched["attempt"] is None and switched["key"] is None
              and len(over["rows"]) == fail_copy2["rows"] and over["inserts"] == fail_copy2["inserts"]
              and over["updates"] > fail_copy2["updates"]
              and over["cur"]["id"] == fail_copy2["curId"] and len(cur_row) == 1
              and cur_row[0]["task"] == "덮어쓰기 편집" and cur_row[0]["key"] != fail_copy2["key"]
              and over["attempt"] is None,
              {"fail_copy2": fail_copy2, "switched": switched, "over": over})
        ck.ok("UX34-02: 콘솔 오류 없음", len(errs4) == 0, errs4[:2])
        ctx.close()

        # =============================================================== 9) FIX-02 — 기존 행 회복 뒤 편집 반영 UPDATE 실패 보존
        ctx, page, stub = new_page(browser, base, mobile=True, role="member", session=True)
        page.on("dialog", lambda d: d.accept())
        errs5 = []
        page.on("pageerror", lambda e: errs5.append(str(e)))
        goto(page, base)
        page.wait_for_timeout(600)

        def set_task(v):
            page.evaluate("""(v) => { const ta = document.querySelector('#phaseEditors textarea[data-cell$=\"task\"]'); if (ta) { ta.value = v; ta.dispatchEvent(new Event('input', {bubbles:true})); } }""", v)
            page.wait_for_timeout(120)

        def set_taskname(v):
            page.evaluate("""(v) => { const el = document.getElementById('fTaskName'); el.value = v; el.dispatchEvent(new Event('input', {bubbles:true})); }""", v)
            page.wait_for_timeout(120)

        def save_state():
            return page.evaluate("""() => ({
              hint: (document.getElementById('svHint').innerText || '').trim(),
              toast: (document.getElementById('toast').innerText || '').trim(),
              rows: window.__mockDb.rows.map(r => ({id:r.id, no:r.doc_no, rev:String(r.revision_no), key:((r.workflow||{}).save||{}).key,
                title:r.job_title, task:((r.items||[])[0]||{}).task})),
              inserts: window.__mockDb.inserts, updates: window.__mockDb.updates,
              updatesAttempted: window.__mockDb.updatesAttempted, insertConflicts: window.__mockDb.insertConflicts,
              key: JSA.state.saveKey, attempt: JSA.state.saveAttempt,
              curId: (JSA.state.current||{}).id||null, curNo: (JSA.state.current||{}).meta && JSA.state.current.meta.docNo,
              curRev: (JSA.state.current||{}).meta && JSA.state.current.meta.rev,
              docTitle: (JSA.state.doc && JSA.state.doc.meta && JSA.state.doc.meta.taskName) || '',
              docTask: (JSA.state.doc && JSA.state.doc.phases[0].rows[0].task) || '',
              formTitle: document.getElementById('fTaskName').value,
              dirty: JSA.state.dirty, edited: JSA.state.edited,
              conflictHidden: document.getElementById('saveConflictBox').classList.contains('hidden')
            })""")

        set_taskname("저장본 원본 작업")
        page.click("#btnAnalyze")
        page.wait_for_selector("#secResult:not(.hidden)", timeout=10000)
        page.wait_for_timeout(400)
        set_task("원본 편집")
        page.click("#btnSave")
        page.wait_for_timeout(300)
        page.click("#btnSaveGo")
        page.wait_for_timeout(850)
        s0 = save_state()
        ck.ok("FIX-02 준비: 기준 문서 저장 성공(1건·원본 저장본)",
              len(s0["rows"]) == 1 and s0["curId"] == s0["rows"][0]["id"] and s0["dirty"] is False
              and s0["key"] is None and s0["attempt"] is None
              and s0["rows"][0]["title"] == "저장본 원본 작업" and s0["rows"][0]["task"] == "원본 편집", s0)
        base_rec = s0["rows"][0]
        docno0 = base_rec["no"]
        key0 = base_rec["key"]

        # 9-1 새 개정판 응답 유실 → 재시도 사이 편집 → 기존 행 회복 UPDATE 오류 반환
        page.click("#btnSave")
        page.wait_for_timeout(300)
        page.click('#svModes [data-savemode="revision"]')
        page.wait_for_timeout(150)
        set_taskname("개정 작업명 1차")
        set_task("개정 편집 1차")
        page.evaluate("() => { window.__mockDb.insertNetworkFailOnce = true; }")
        page.click("#btnSaveGo")
        page.wait_for_timeout(800)
        lost = save_state()
        rev1_matches = [r for r in lost["rows"] if r["rev"] == "1"]
        ck.ok("FIX-02 준비: 개정판 응답 유실 상태(서버에 1차 편집 기록·시도 키·문서번호·개정 유지)",
              len(lost["rows"]) == 2 and len(rev1_matches) == 1 and rev1_matches[0]["title"] == "개정 작업명 1차"
              and rev1_matches[0]["task"] == "개정 편집 1차" and "실패" in lost["hint"]
              and lost["attempt"] and lost["attempt"]["mode"] == "revision" and lost["attempt"]["rev"] == "1"
              and lost["attempt"]["docNo"] == docno0 and lost["attempt"]["key"] == lost["key"] and lost["key"]
              and lost["key"] != key0 and lost["dirty"] is True, lost)
        key1 = lost["key"]
        rev1_row_id = rev1_matches[0]["id"]

        set_taskname("개정 작업명 2차")
        set_task("개정 편집 2차")
        page.evaluate("() => { window.__mockDb.updateErrorOnce = { message: 'mock UPDATE 거절', code: '42501' }; }")
        page.click("#btnSaveGo")
        page.wait_for_timeout(800)
        e1 = save_state()
        r1 = [r for r in e1["rows"] if r["rev"] == "1"][0]
        ck.ok("FIX-02(일반 동일 키 재시도): 회복 UPDATE 오류 반환 시 성공 반환 없이 실패 표시·편집·키·번호·개정 유지",
              len(e1["rows"]) == 2 and e1["inserts"] == lost["inserts"]
              and e1["updatesAttempted"] == lost["updatesAttempted"] + 1
              and r1["id"] == rev1_row_id and r1["title"] == "개정 작업명 1차" and r1["task"] == "개정 편집 1차"
              and "실패" in e1["hint"] and "mock UPDATE 거절" in e1["hint"]
              and "이전 저장본" in e1["hint"] and "아직 저장되지 않은 편집" in e1["hint"]
              and "개정 작업명 1차" in e1["hint"] and "개정 작업명 2차" in e1["hint"]
              and "이전 저장본" in e1["toast"] and "아직 저장되지 않은 편집" in e1["toast"]
              and e1["docTitle"] == "개정 작업명 2차" and e1["docTask"] == "개정 편집 2차"
              and e1["formTitle"] == "개정 작업명 2차"
              and e1["dirty"] is True and e1["edited"] is True
              and e1["key"] == key1 and e1["attempt"] and e1["attempt"]["key"] == key1
              and e1["attempt"]["docNo"] == docno0 and e1["attempt"]["rev"] == "1"
              and e1["curId"] == base_rec["id"] and e1["curRev"] == "0"
              and e1["conflictHidden"] is True,
              {"e1": e1, "lost": lost})

        # 9-2 같은 재시도 상태에서 UPDATE 예외(던짐)
        page.evaluate("() => { window.__mockDb.updateThrowOnce = true; }")
        page.click("#btnSaveGo")
        page.wait_for_timeout(800)
        e2 = save_state()
        r1 = [r for r in e2["rows"] if r["rev"] == "1"][0]
        ck.ok("FIX-02(일반 동일 키 재시도): 회복 UPDATE 예외도 성공 반환 없이 실패 표시·편집·키·번호·개정 유지",
              len(e2["rows"]) == 2 and e2["inserts"] == lost["inserts"]
              and e2["updatesAttempted"] == e1["updatesAttempted"] + 1
              and r1["id"] == rev1_row_id and r1["title"] == "개정 작업명 1차" and r1["task"] == "개정 편집 1차"
              and "실패" in e2["hint"] and "mock update exception" in e2["hint"]
              and "이전 저장본" in e2["hint"] and "아직 저장되지 않은 편집" in e2["hint"]
              and e2["docTitle"] == "개정 작업명 2차" and e2["docTask"] == "개정 편집 2차"
              and e2["dirty"] is True and e2["edited"] is True
              and e2["key"] == key1 and e2["attempt"] and e2["attempt"]["key"] == key1
              and e2["attempt"]["docNo"] == docno0 and e2["attempt"]["rev"] == "1"
              and e2["curId"] == base_rec["id"] and e2["curRev"] == "0"
              and e2["conflictHidden"] is True, e2)

        # 9-3 UPDATE 응답 재유실 → 재시도 성공
        page.evaluate("() => { window.__mockDb.updateNetworkFailOnce = true; }")
        page.click("#btnSaveGo")
        page.wait_for_timeout(800)
        e3 = save_state()
        r1 = [r for r in e3["rows"] if r["rev"] == "1"][0]
        ck.ok("FIX-02: UPDATE 응답 재유실 — 서버엔 반영돼도 성공 표시하지 않고 실패·편집·키·번호·개정 유지",
              len(e3["rows"]) == 2 and e3["inserts"] == lost["inserts"]
              and e3["updatesAttempted"] == e2["updatesAttempted"] + 1
              and r1["id"] == rev1_row_id and r1["title"] == "개정 작업명 2차" and r1["task"] == "개정 편집 2차"
              and "실패" in e3["hint"] and "Failed to fetch" in e3["hint"]
              and "이전 저장본" in e3["hint"] and "아직 저장되지 않은 편집" in e3["hint"]
              and e3["docTitle"] == "개정 작업명 2차" and e3["docTask"] == "개정 편집 2차"
              and e3["dirty"] is True and e3["edited"] is True
              and e3["key"] == key1 and e3["attempt"] and e3["attempt"]["key"] == key1
              and e3["attempt"]["docNo"] == docno0 and e3["attempt"]["rev"] == "1"
              and e3["curId"] == base_rec["id"] and e3["curRev"] == "0"
              and e3["conflictHidden"] is True, e3)

        page.click("#btnSaveGo")
        page.wait_for_timeout(900)
        e4 = save_state()
        r1 = [r for r in e4["rows"] if r["rev"] == "1"][0]
        ck.ok("FIX-02: 응답 재유실 뒤 같은 논리 저장으로 재시도 성공 — 중복 없이 기존 행 갱신·편집 일치·상태 정리",
              len(e4["rows"]) == 2 and e4["inserts"] == lost["inserts"]
              and e4["updates"] == e3["updates"] + 1
              and r1["id"] == rev1_row_id and r1["no"] == docno0 and r1["rev"] == "1" and r1["key"] == key1
              and r1["title"] == "개정 작업명 2차" and r1["task"] == "개정 편집 2차"
              and e4["curId"] == rev1_row_id and e4["curNo"] == docno0 and e4["curRev"] == "1"
              and e4["dirty"] is False and e4["edited"] is False
              and e4["key"] is None and e4["attempt"] is None
              and e4["hint"] == "" and "저장했습니다" in e4["toast"]
              and e4["conflictHidden"] is True, e4)

        # 9-4 23505 회복 분기 — 첫 키 조회는 비고 insert 는 유일키 충돌 → 키로 찾은 기존 행 UPDATE 오류/예외
        page.click("#btnSave")
        page.wait_for_timeout(300)
        page.click('#svModes [data-savemode="revision"]')
        page.wait_for_timeout(150)
        set_taskname("23505 작업명 1차")
        set_task("23505 편집 1차")
        page.evaluate("() => { window.__mockDb.insertNetworkFailOnce = true; }")
        page.click("#btnSaveGo")
        page.wait_for_timeout(800)
        l2 = save_state()
        rev2_matches = [r for r in l2["rows"] if r["rev"] == "2"]
        ck.ok("FIX-02 준비: 두 번째 개정판 응답 유실(Rev2 행 기록·시도 키·문서번호·개정 유지)",
              len(l2["rows"]) == 3 and len(rev2_matches) == 1 and rev2_matches[0]["title"] == "23505 작업명 1차"
              and rev2_matches[0]["task"] == "23505 편집 1차" and "실패" in l2["hint"]
              and l2["attempt"] and l2["attempt"]["rev"] == "2" and l2["attempt"]["docNo"] == docno0
              and l2["attempt"]["key"] == l2["key"] and l2["key"] and l2["key"] != key1
              and l2["dirty"] is True and l2["curId"] == rev1_row_id, l2)
        key2 = l2["key"]
        rev2_row_id = rev2_matches[0]["id"]

        set_taskname("23505 작업명 2차")
        set_task("23505 편집 2차")
        page.evaluate("() => { window.__mockDb.keySelectMissOnce = true; window.__mockDb.updateErrorOnce = { message: 'mock 23505회복 UPDATE 거절', code: '42501' }; }")
        page.click("#btnSaveGo")
        page.wait_for_timeout(800)
        e5 = save_state()
        r2 = [r for r in e5["rows"] if r["rev"] == "2"][0]
        ck.ok("FIX-02(23505 회복): 유일키 충돌 회복 UPDATE 오류 시 성공 반환 없이 실패 표시·편집·키·번호·개정 유지",
              len(e5["rows"]) == 3 and e5["inserts"] == l2["inserts"] + 1
              and e5["insertConflicts"] == l2["insertConflicts"] + 1
              and e5["updatesAttempted"] == l2["updatesAttempted"] + 1
              and r2["id"] == rev2_row_id and r2["title"] == "23505 작업명 1차" and r2["task"] == "23505 편집 1차"
              and "실패" in e5["hint"] and "mock 23505회복 UPDATE 거절" in e5["hint"]
              and "이전 저장본" in e5["hint"] and "아직 저장되지 않은 편집" in e5["hint"]
              and "23505 작업명 1차" in e5["hint"] and "23505 작업명 2차" in e5["hint"]
              and e5["docTitle"] == "23505 작업명 2차" and e5["docTask"] == "23505 편집 2차"
              and e5["dirty"] is True
              and e5["key"] == key2 and e5["attempt"] and e5["attempt"]["key"] == key2
              and e5["attempt"]["docNo"] == docno0 and e5["attempt"]["rev"] == "2"
              and e5["curId"] == rev1_row_id and e5["curRev"] == "1" and e5["conflictHidden"] is True,
              e5)

        page.evaluate("() => { window.__mockDb.keySelectMissOnce = true; window.__mockDb.updateThrowOnce = true; }")
        page.click("#btnSaveGo")
        page.wait_for_timeout(800)
        e6 = save_state()
        r2 = [r for r in e6["rows"] if r["rev"] == "2"][0]
        ck.ok("FIX-02(23505 회복): UPDATE 예외도 실패로 전파 — 기존 행 반환 없음·편집·키·번호·개정 유지",
              len(e6["rows"]) == 3 and e6["inserts"] == l2["inserts"] + 2
              and e6["insertConflicts"] == e5["insertConflicts"] + 1
              and e6["updatesAttempted"] == e5["updatesAttempted"] + 1
              and r2["title"] == "23505 작업명 1차" and r2["task"] == "23505 편집 1차"
              and "실패" in e6["hint"] and "mock update exception" in e6["hint"]
              and "이전 저장본" in e6["hint"] and "아직 저장되지 않은 편집" in e6["hint"]
              and e6["docTitle"] == "23505 작업명 2차" and e6["docTask"] == "23505 편집 2차"
              and e6["dirty"] is True
              and e6["key"] == key2 and e6["attempt"] and e6["attempt"]["key"] == key2
              and e6["attempt"]["docNo"] == docno0 and e6["attempt"]["rev"] == "2"
              and e6["curId"] == rev1_row_id and e6["curRev"] == "1" and e6["conflictHidden"] is True,
              e6)

        page.click("#btnSaveGo")
        page.wait_for_timeout(900)
        e7 = save_state()
        r2 = [r for r in e7["rows"] if r["rev"] == "2"][0]
        ck.ok("FIX-02: 23505 회복 실패 뒤 재시도 성공 — 같은 키·번호·개정으로 기존 Rev2 행 갱신·중복 없음·편집 일치",
              len(e7["rows"]) == 3 and e7["inserts"] == e6["inserts"]
              and e7["updates"] == e6["updates"] + 1
              and r2["id"] == rev2_row_id and r2["no"] == docno0 and r2["rev"] == "2" and r2["key"] == key2
              and r2["title"] == "23505 작업명 2차" and r2["task"] == "23505 편집 2차"
              and e7["curId"] == rev2_row_id and e7["curNo"] == docno0 and e7["curRev"] == "2"
              and e7["dirty"] is False and e7["edited"] is False
              and e7["key"] is None and e7["attempt"] is None
              and e7["hint"] == "" and "저장했습니다" in e7["toast"]
              and e7["conflictHidden"] is True, e7)

        # 9-5 기존 정상 흐름 회귀 — 덮어쓰기 정상 저장, 의도적 새 개정판 정상 저장
        page.click("#btnSave")
        page.wait_for_timeout(300)
        overwrite_mode = page.evaluate("() => JSA.state.saveMode")
        set_taskname("정상 덮어쓰기")
        set_task("정상 덮어쓰기 편집")
        page.click("#btnSaveGo")
        page.wait_for_timeout(900)
        n1 = save_state()
        r2n = [r for r in n1["rows"] if r["id"] == rev2_row_id][0]
        ck.ok("FIX-02 회귀: 정상 덮어쓰기 저장 성공 — 같은 행 갱신·새 행 없음·상태 정리",
              overwrite_mode == "overwrite" and len(n1["rows"]) == 3
              and n1["updates"] == e7["updates"] + 1
              and r2n["title"] == "정상 덮어쓰기" and r2n["task"] == "정상 덮어쓰기 편집"
              and n1["curId"] == rev2_row_id and n1["curNo"] == docno0 and n1["curRev"] == "2"
              and n1["dirty"] is False and n1["key"] is None and n1["attempt"] is None
              and n1["hint"] == "" and "저장했습니다" in n1["toast"],
              {"mode": overwrite_mode, "n1": n1})

        page.click("#btnSave")
        page.wait_for_timeout(300)
        page.click('#svModes [data-savemode="revision"]')
        page.wait_for_timeout(150)
        set_taskname("정상 새 개정판")
        set_task("정상 개정 편집")
        page.click("#btnSaveGo")
        page.wait_for_timeout(900)
        n2 = save_state()
        r3 = [r for r in n2["rows"] if r["rev"] == "3"]
        ck.ok("FIX-02 회귀: 의도적 새 개정판은 새 키로 새 행(Rev3)을 만들고 정상 완료",
              len(n2["rows"]) == 4 and len(r3) == 1 and r3[0]["no"] == docno0
              and r3[0]["title"] == "정상 새 개정판" and r3[0]["task"] == "정상 개정 편집"
              and r3[0]["key"] and r3[0]["key"] not in (key0, key1, key2)
              and n2["curId"] == r3[0]["id"] and n2["curNo"] == docno0 and n2["curRev"] == "3"
              and n2["dirty"] is False and n2["key"] is None and n2["attempt"] is None
              and n2["hint"] == "" and "저장했습니다" in n2["toast"], n2)
        ck.ok("FIX-02: 콘솔 오류 없음", len(errs5) == 0, errs5[:2])
        ctx.close()

        browser.close()
    srv.shutdown()
    result = ck.summary()
    with open(os.path.join(OUT_BASE, f"results-{tag}.json"), "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print(f"\n{result['pass']}/{result['total']} passed  (tag={tag})")
    return 0 if result["pass"] == result["total"] else 1


def shown_ok(structure):
    return all(v for _, v in structure["firstScreen"])


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--tag", default="after")
    ap.add_argument("--root", default=None)
    a = ap.parse_args()
    root = a.root or ROOT
    sys.exit(run(a.tag, root))
