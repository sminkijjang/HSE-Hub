#!/usr/bin/env python3
"""Issue #34 baseline probe (temporary) — reproduces attachment/save/stability issues on unmodified main."""
import json, os, sys, threading, time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIX = os.path.join(ROOT, "tests", "fixtures")

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

def serve():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]

AI_RESULT = {
    "ok": True, "detailLevel": "simple", "model": "probe-stub", "ms": 50,
    "result": {
        "flow": ["전원 차단", "점검", "정리"],
        "phases": [
            {"phase": "1. 작업전", "rows": [{"task": "전원 차단 확인", "hazard": "감전", "measure": "차단기 잠금", "evidence": "IMG_A.jpg"}]},
            {"phase": "2. 작업시", "rows": [{"task": "점검 실시", "hazard": "끼임", "measure": "방호덮개", "evidence": "IMG_A.jpg"}]},
            {"phase": "3. 작업종료 후", "rows": [{"task": "정리", "hazard": "전도", "measure": "정리정돈", "evidence": "IMG_A.jpg"}]},
        ],
        "summary": "점검 작업", "ppe": ["안전모"], "tools": ["렌치"],
        "observed": ["현장 사진 확인"], "needCheck": ["전원"],
    },
}

def img_payload(name, path):
    with open(path, "rb") as f:
        return {"name": name, "mimeType": "image/jpeg", "buffer": f.read()}

def main():
    srv, port = serve()
    base = f"http://127.0.0.1:{port}"
    out = {}
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        page = ctx.new_page()
        page.route("**/*", lambda r: r.abort() if any(x in r.request.url for x in ("supabase.co", "fonts.g", "jsdelivr")) else r.continue_())
        state = {"delay": 0.0, "reqs": 0}
        def stub(route):
            state["reqs"] += 1
            if state["delay"]:
                time.sleep(state["delay"])
            route.fulfill(status=200, content_type="application/json", body=json.dumps(AI_RESULT, ensure_ascii=False))
        page.route("**/api/jsa-analyze*", stub)
        dialogs = []
        page.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.goto(base + "/jsa.html?test=1", wait_until="load")
        page.wait_for_timeout(1200)

        # --- initial screen structure
        out["initial"] = page.evaluate("""() => ({
          tabs: [...document.querySelectorAll('#tabBar [data-tab]')].map(b => b.getAttribute('data-tab')),
          tabCards: [...document.querySelectorAll('#tabBar > *')].map(e => (e.innerText||'').split('\\n')[0].trim()),
          visibleSections: ['secInput','secPhoto','evalBox','modeSelect','secBatch','secRedact','formFitBox','evalStdBox'].filter(id => {
            const el = document.getElementById(id); if (!el) return false;
            if (id === 'formFitBox' || id === 'evalStdBox') return el.open === true;
            return !!(el.offsetParent) && !el.classList.contains('hidden');
          })
        })""")
        out["initial"]["detailsOpen"] = page.evaluate("""() => [...document.querySelectorAll('details')].filter(d => d.open).map(d => d.id || d.className)""")
        out["privacyDefaults"] = page.evaluate("""() => ({redactOn: document.getElementById('redactOn').checked, redactPerson: document.getElementById('redactPerson').checked, redactText: document.getElementById('redactText').checked})""")

        # --- A: same-name two different photos
        page.set_input_files("#fileInput", [
            img_payload("image.jpg", os.path.join(FIX, "jsa-batch-photo-1.jpg")),
            img_payload("image.jpg", os.path.join(FIX, "jsa-batch-photo-2.jpg")),
        ])
        page.wait_for_timeout(2500)
        out["A_same_name_photos"] = page.evaluate("""() => ({
          count: JSA.state.photos.length,
          photos: JSA.state.photos.map(p => ({id: p.id, name: p.name, uid: p.uid||null, contentKey: p.contentKey||null, kb: p.sizeKB})),
          rendered: [...document.querySelectorAll('#photoList > div')].map(d => d.innerText.replace(/\\n/g,' | ').trim())
        })""")

        # --- B: delete first then re-select same content (second photo) via input
        page.evaluate("""() => { const b = document.querySelector('[data-rm-photo]'); if (b) b.click(); }""")
        page.wait_for_timeout(300)
        before = page.evaluate("() => JSA.state.photos.length")
        page.set_input_files("#fileInput", [img_payload("image.jpg", os.path.join(FIX, "jsa-batch-photo-2.jpg"))])
        page.wait_for_timeout(2000)
        out["B_delete_reselect"] = page.evaluate("""(before) => ({before, after: JSA.state.photos.length, names: JSA.state.photos.map(p=>p.name), ids: JSA.state.photos.map(p=>p.id)})""", before)

        # --- D: video attach
        vpath = os.path.join(FIX, "jsa-privacy-scene.webm")
        if os.path.exists(vpath):
            with open(vpath, "rb") as f:
                vbuf = f.read()
            page.set_input_files("#fileInput", [{"name": "video.webm", "mimeType": "video/webm", "buffer": vbuf}])
            page.wait_for_timeout(5000)
            out["D_video_attach"] = page.evaluate("""() => ({
              count: JSA.state.photos.length,
              names: JSA.state.photos.map(p => p.name),
              fromVideo: JSA.state.photos.filter(p => p.fromVideo).length,
              status: (document.getElementById('analyzeStatus')||{}).innerText || ''
            })""")
        else:
            out["D_video_attach"] = {"skipped": "no fixture"}

        # --- E: state preservation across adding photo
        page.evaluate("() => { document.getElementById('fTaskName').value='보존 테스트'; document.getElementById('fSite').value='○○화학'; document.getElementById('fileInput').value=''; }")
        page.click("#btnAnalyze")
        page.wait_for_selector("#secResult:not(.hidden)", timeout=10000)
        page.wait_for_timeout(400)
        page.evaluate("""() => { const ta = document.querySelector('#phaseEditors textarea[data-cell$="task"]'); if (ta) { ta.value = '직접 수정한 작업내용'; ta.dispatchEvent(new Event('input', {bubbles:true})); } }""")
        page.wait_for_timeout(200)
        beforeE = page.evaluate("""() => ({task: document.getElementById('fTaskName').value, docNo: document.getElementById('fDocNo').value,
           edited: JSA.state.edited, firstTask: ((JSA.state.doc.phases[0].rows[0]||{}).task||'')})""")
        page.set_input_files("#fileInput", [img_payload("image.jpg", os.path.join(FIX, "jsa-batch-photo-3.jpg"))])
        page.wait_for_timeout(1500)
        out["E_add_photo_preserves"] = page.evaluate("""(before) => ({before, after: {task: document.getElementById('fTaskName').value, docNo: document.getElementById('fDocNo').value,
           edited: JSA.state.edited, firstTask: ((JSA.state.doc.phases[0].rows[0]||{}).task||''), photoCount: JSA.state.photos.length}})""", beforeE)

        # --- F: open existing record leaves stale photos
        out["F_open_record_stale"] = page.evaluate("""() => {
          const rec = { id:'loc-probe1', origin:'local', meta:{date:'2026-12-22',docNo:'HSE-JSA-2026-901',rev:'0',taskName:'기존 문서 A',site:'',process:'',taskSummary:'',dept:'',owner:'',crew:'',permit:'',equipment:'',ppe:'',tools:'',notes:''},
            flow:['기존 흐름'], items:[{phase:'1. 작업전', task:'기존 작업', hazard:'기존 위험', measure:'기존 대책'}], media:[], detailLevel:'simple', status:'draft', workflow:{}, basis:'text', createdAt:'2026-12-22T00:00:00Z', updatedAt:'2026-12-22T00:00:00Z' };
          JSA.state.docs = [rec]; JSA.state.docsLoaded = true;
          // call open via history card after rendering
          return null;
        }""")
        page.evaluate("""() => { const pa = document.getElementById('fTaskName'); pa.value = ''; const t = document.querySelector('[data-tab="history"]'); if (t) t.click(); }""")
        page.wait_for_timeout(500)
        page.evaluate("""() => { const btn = document.querySelector('#histList [data-act="open"]'); if (btn) btn.click(); }""")
        page.wait_for_timeout(500)
        out["F_open_record_stale"] = page.evaluate("""() => ({current: (JSA.state.current||{}).id||null, photosStill: JSA.state.photos.length, taskName: document.getElementById('fTaskName').value})""")

        # --- G: dirty guard when opening another doc (edits lost silently?)
        page.evaluate("""() => { const ta = document.querySelector('#phaseEditors textarea[data-cell$="task"]'); if (ta) { ta.value='저장 안 한 수정'; ta.dispatchEvent(new Event('input', {bubbles:true})); } }""")
        page.wait_for_timeout(150);
        n_dialogs_before = len(dialogs)
        out["G_dirty_guard"] = page.evaluate("""() => {
          const rec2 = { id:'loc-probe2', origin:'local', meta:{docNo:'HSE-JSA-2026-902',rev:'0',taskName:'기존 문서 B',date:'2026-12-22'}, flow:['B'], items:[{phase:'1. 작업전',task:'B 작업',hazard:'B 위험',measure:'B 대책'}], media:[], detailLevel:'simple', status:'draft', workflow:{} };
          JSA.state.docs.push(rec2); JSA.state.docsLoaded = true;
          const t = document.querySelector('[data-tab="history"]'); if (t) t.click();
          return {editedBefore: JSA.state.edited};
        }""")
        page.wait_for_timeout(400)
        page.evaluate("""() => { const btns = [...document.querySelectorAll('#histList [data-act="open"]')]; const b = btns.find(x => (x.getAttribute('data-id')||'') === 'loc-probe2'); if (b) b.click(); }""")
        page.wait_for_timeout(500)
        out["G_dirty_guard"].update(page.evaluate("""(nd) => ({dialogsShown: window.__x||0, editedAfter: JSA.state.edited, currentId: (JSA.state.current||{}).id||null, taskName: document.getElementById('fTaskName').value})""", n_dialogs_before))
        out["G_dirty_guard"]["dialogs_total"] = len(dialogs)

        # --- H: stale response after new doc
        state["delay"] = 1.2
        page.click("#btnNewDoc")  # reset
        page.wait_for_timeout(400)
        page.evaluate("() => { document.getElementById('fTaskName').value='레이스 테스트'; }")
        dialogs.clear()
        page.evaluate("() => { document.getElementById('btnAnalyze').click(); }")
        page.wait_for_timeout(120)
        # click new doc while analysis pending
        page.evaluate("() => { const b = document.getElementById('btnNewDoc'); b.click(); }")
        page.wait_for_timeout(2200)
        out["H_stale_after_new"] = page.evaluate("""() => ({taskName: document.getElementById('fTaskName').value, hasDoc: !!JSA.state.doc, resultVisible: !document.getElementById('secResult').classList.contains('hidden'), docNo: document.getElementById('fDocNo').value,
            lastStatus: (document.getElementById('analyzeStatus')||{}).innerText.slice(0,120), dialogs: 'see_total'})""")
        out["H_stale_after_new"]["dialogs"] = list(dialogs)
        state["delay"] = 0.0

        # --- I: double-click analyze race (two requests)
        page.evaluate("() => { JSA.state.busy = false; document.getElementById('fTaskName').value='더블 클릭'; }")
        state["reqs"] = 0
        page.evaluate("() => { const b=document.getElementById('btnAnalyze'); b.click(); b.click(); }")
        page.wait_for_timeout(1200)
        out["I_double_click_requests"] = state["reqs"]

        # --- J: doc number conflict handling
        page.evaluate("() => { JSA.state.docs = []; JSA.state.docsLoaded = true; localStorage.clear(); }")
        page.click("#btnNewDoc"); page.wait_for_timeout(300)
        page.evaluate("() => { document.getElementById('fTaskName').value='충돌 테스트'; }")
        page.click("#btnAnalyze"); page.wait_for_timeout(900)
        page.click("#btnSave"); page.wait_for_timeout(300)
        page.click("#btnSaveGo"); page.wait_for_timeout(700)
        savedNo = page.evaluate("() => document.getElementById('svDocNo').value")
        page.click("#btnNewDoc"); page.wait_for_timeout(200)
        dialogs.clear()
        page.evaluate("() => { document.getElementById('fTaskName').value='충돌 테스트2'; }")
        page.click("#btnAnalyze"); page.wait_for_timeout(900)
        page.click("#btnSave"); page.wait_for_timeout(300)
        page.evaluate("(no) => { document.getElementById('svDocNo').value = no; document.getElementById('svDocNo').dispatchEvent(new Event('input',{bubbles:true})); }", savedNo)
        page.click("#btnSaveGo"); page.wait_for_timeout(700)
        out["J_docno_conflict"] = page.evaluate("""(no) => ({savedNo: no, svDocNo: document.getElementById('svDocNo').value, svHint: (document.getElementById('svHint')||{}).innerText,
            toast: (document.getElementById('toast')||{}).innerText, docs: JSA.state.docs.map(d=>d.meta.docNo), dialogs: [] })""", savedNo)
        out["J_docno_conflict"]["dialogs"] = list(dialogs)

        # --- C: upgrade doc images same-name silent ignore
        page.evaluate("() => { const t = document.querySelector('[data-tab=\"upgrade\"]'); if (t) t.click(); }")
        page.wait_for_timeout(400)
        page.set_input_files("#upgFileInput", [
            img_payload("image.jpg", os.path.join(FIX, "jsa-batch-photo-1.jpg")),
            img_payload("image.jpg", os.path.join(FIX, "jsa-batch-photo-2.jpg")),
        ])
        page.wait_for_timeout(2200)
        out["C_upgrade_same_name"] = page.evaluate("""() => ({
            upDocs: JSA.state.upDocImages.length,
            names: JSA.state.upDocImages.map(x => x.name),
            toast: (document.getElementById('toast')||{}).innerText,
            upFiles: (JSA.state.upFiles||[]).length
        })""")

        out["pageerrors"] = errs[:5]
        browser.close()
    srv.shutdown()
    print(json.dumps(out, ensure_ascii=False, indent=2))

if __name__ == "__main__":
    main()
