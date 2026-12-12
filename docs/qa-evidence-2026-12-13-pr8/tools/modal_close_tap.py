#!/usr/bin/env python3
"""
PR #8 3차 보완 — 모달 닫기(✕) 버튼 터치 영역 44×44 실측 + 겹침 0 검사.

측정 항목 (뷰포트 × 모달)
  · 보이는 박스(boundingBox) / 실제 누를 수 있는 범위(hitArea, elementFromPoint 1px 확장)
  · .hb-tap 투명 터치 판(::after) 사각형
  · 겹침: 터치 판(=누를 수 있는 범위) vs 모달 안의 다른 누를 수 있는 요소·헤더 제목
  · 모달 열림 / 터치 판 가장자리 클릭으로 닫힘 / 가로 넘침 / JS 예외·콘솔 오류
  · #btnEduRules · #btnEduRulesPlayer 의 인접 버튼 겹침(간격) 실측

사용: python3 modal_close_tap.py <tree> <out_dir>
"""
import json, os, socket, subprocess, sys, time
from playwright.sync_api import sync_playwright

VIEWPORTS = [
    ("320x568", 320, 568), ("360x640", 360, 640), ("390x844", 390, 844),
    ("768x1024", 768, 1024), ("900x1000", 900, 1000),
    ("land844x390", 844, 390), ("land667x375", 667, 375),
]
REF_VIEWPORTS = [("901x1000", 901, 1000), ("1440x900", 1440, 900)]

# ---------------------------------------------------------------- 페이지 안에서 도는 측정 코드
MEASURE_JS = r"""
(spec) => {
  const el = document.querySelector(spec.sel);
  if (!el) return {found: false};
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;

  // 1) 실제 누를 수 있는 범위: 중심에서 1px 씩 넓혀 그 요소(또는 자손)가 계속 잡히는 거리
  const hit = (x, y) => {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    const t = document.elementFromPoint(x, y);
    return !!(t && (t === el || el.contains(t)));
  };
  const blockedCenter = !hit(cx, cy);
  let up = 0, dn = 0, lf = 0, rt = 0;
  if (!blockedCenter) {
    while (up < 120 && hit(cx, cy - up - 1)) up++;
    while (dn < 120 && hit(cx, cy + dn + 1)) dn++;
    while (lf < 160 && hit(cx - lf - 1, cy)) lf++;
    while (rt < 160 && hit(cx + rt + 1, cy)) rt++;
  }
  const hitShift = {x: (rt - lf) / 2, y: (dn - up) / 2};  // 판이 한쪽으로 치우쳤는지
  const hitRect = {
    left: cx - lf, right: cx + rt + 1, top: cy - up, bottom: cy + dn + 1,
    width: lf + rt + 1, height: up + dn + 1
  };

  // 2) ::after 투명 터치 판 사각형 (absolute; left/top 50%; translate(-50%,-50%))
  const acs = getComputedStyle(el, '::after');
  let plate = null;
  if (acs && acs.content && acs.content !== 'none' && acs.display !== 'none') {
    const pw = parseFloat(acs.width), ph = parseFloat(acs.height);
    if (pw > 0 && ph > 0) {
      const bl = parseFloat(cs.borderLeftWidth) || 0, bt = parseFloat(cs.borderTopWidth) || 0;
      const br = parseFloat(cs.borderRightWidth) || 0, bb = parseFloat(cs.borderBottomWidth) || 0;
      const pxc = r.left + bl + (r.width - bl - br) / 2;   // containing block = padding box
      const pyc = r.top + bt + (r.height - bt - bb) / 2;
      plate = {left: pxc - pw / 2, right: pxc + pw / 2, top: pyc - ph / 2, bottom: pyc + ph / 2,
               width: pw, height: ph};
    }
  }

  // 3) 겹침 — 같은 모달 안에서 누를 수 있는 다른 요소 + 헤더 제목
  const scope = spec.scope ? document.querySelector(spec.scope) : document;
  const inter = [...scope.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [onclick]')]
    .filter(n => n !== el && !el.contains(n) && !n.contains(el))
    .filter(n => { const s = getComputedStyle(n); return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0'; });
  const title = spec.titleSel ? scope.querySelector(spec.titleSel) : null;
  if (title) inter.push(title);

  const ov = [];
  for (const n of inter) {
    const nr = n.getBoundingClientRect();
    if (nr.width === 0 || nr.height === 0) continue;
    const w = Math.min(hitRect.right, nr.right) - Math.max(hitRect.left, nr.left);
    const h = Math.min(hitRect.bottom, nr.bottom) - Math.max(hitRect.top, nr.top);
    if (w > 0.25 && h > 0.25) {
      ov.push({
        tag: n.tagName.toLowerCase(), id: n.id || null,
        label: (n.getAttribute('aria-label') || n.textContent || '').trim().slice(0, 24),
        isTitle: n === title, w: +w.toFixed(1), h: +h.toFixed(1), area: +(w * h).toFixed(1)
      });
    }
  }

  const de = document.documentElement;
  return {
    found: true, box: {w: +r.width.toFixed(1), h: +r.height.toFixed(1),
      left: +r.left.toFixed(1), top: +r.top.toFixed(1)},
    center: {x: +cx.toFixed(1), y: +cy.toFixed(1)},
    hitArea: {w: hitRect.width, h: hitRect.height, up, down: dn, left: lf, right: rt},
    hitShift, plate: plate && {w: +plate.width.toFixed(1), h: +plate.height.toFixed(1)},
    plateRect: plate, hitRect, blockedCenter,
    positionRelative: cs.position,
    overlapCount: ov.length, overlaps: ov,
    overflowPx: Math.max(0, de.scrollWidth - de.clientWidth)
  };
}
"""

# 인접 버튼 겹침 — 대상 버튼의 터치 판(누를 수 있는 범위) vs 같은 줄(부모) 안의 다른 누를 수 있는 요소
NEIGHBOR_JS = r"""
(sel) => {
  const el = document.querySelector(sel);
  if (!el) return {found: false};
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const hit = (x, y) => { const t = document.elementFromPoint(x, y); return !!(t && (t === el || el.contains(t))); };
  if (!hit(cx, cy)) return {found: true, blocked: true};
  let up = 0, dn = 0, lf = 0, rt = 0;
  while (up < 120 && hit(cx, cy - up - 1)) up++;
  while (dn < 120 && hit(cx, cy + dn + 1)) dn++;
  while (lf < 160 && hit(cx - lf - 1, cy)) lf++;
  while (rt < 160 && hit(cx + rt + 1, cy)) rt++;
  const hr = {left: cx - lf, right: cx + rt + 1, top: cy - up, bottom: cy + dn + 1,
              width: lf + rt + 1, height: up + dn + 1};
  const row = el.parentElement;
  const others = [...row.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [onclick]')]
    .filter(n => n !== el && !el.contains(n) && !n.contains(el))
    .filter(n => { const s = getComputedStyle(n); return s.display !== 'none' && s.visibility !== 'hidden'; });
  const rows = [];
  let minH = null, minV = null, overlapCount = 0, maxOverlap = 0;
  for (const n of others) {
    const nr = n.getBoundingClientRect();
    if (!nr.width || !nr.height) continue;
    const ow = Math.min(hr.right, nr.right) - Math.max(hr.left, nr.left);
    const oh = Math.min(hr.bottom, nr.bottom) - Math.max(hr.top, nr.top);
    const ovArea = (ow > 0.25 && oh > 0.25) ? ow * oh : 0;
    if (ovArea > 0) { overlapCount++; maxOverlap = Math.max(maxOverlap, +ovArea.toFixed(1)); }
    const sameRow = Math.min(hr.bottom, nr.bottom) - Math.max(hr.top, nr.top) > 0;
    const hGap = +Math.max(0, Math.max(hr.left, nr.left) - strMin(hr.right, nr.right)).toFixed(1);
    if (sameRow && minH === null || sameRow && hGap < minH) minH = hGap;
    const vGap = +Math.max(0, Math.max(hr.top, nr.top) - strMin(hr.bottom, nr.bottom)).toFixed(1);
    if (minV === null || vGap < minV) minV = vGap;
    rows.push({id: n.id || null, label: (n.getAttribute('aria-label') || n.textContent || '').trim().slice(0, 22),
      overlapW: +Math.max(0, ow).toFixed(1), overlapH: +Math.max(0, oh).toFixed(1), overlapArea: +ovArea.toFixed(1), hGap, vGap});
  }
  function strMin(a, b) { return a < b ? a : b; }
  return {found: true, box: {w: +r.width.toFixed(1), h: +r.height.toFixed(1)},
    hitArea: {w: hr.width, h: hr.height},
    neighborCount: others.length, overlapCount, maxOverlapArea: maxOverlap,
    minGapSameRow: minH, minGapAny: minV, neighbors: rows};
}
"""


def wait_port(port, timeout=15):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with socket.create_connection(("127.0.0.1", port), 0.3):
                return True
        except OSError:
            time.sleep(0.1)
    return False


def free_port(start=8860):
    for p in range(start, start + 120):
        try:
            with socket.socket() as s:
                s.bind(("127.0.0.1", p))
            return p
        except OSError:
            continue
    raise RuntimeError("no free port")


class Server:
    def __init__(self, root):
        self.root = os.path.abspath(root)
        self.port = free_port()
        self.proc = subprocess.Popen([sys.executable, "-m", "http.server", str(self.port), "--bind", "127.0.0.1"],
                                     cwd=self.root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        wait_port(self.port)
        self.url = f"http://127.0.0.1:{self.port}"

    def stop(self):
        self.proc.terminate()


LONG_TITLE = "위험성평가 결과의 공유·기록·보존 및 사업장 안전보건관리체계 구축 이행 점검 안내 (장문 제목 줄바꿈 시험용)"

SPECS = [
    dict(key="edu_rules", page="edu.html", url="edu.html", modal="settingsModal",
         open="() => { document.getElementById('btnEduRules').click(); document.getElementById('btnEduRules').scrollIntoView({block:'center'}); }",
         sel="#settingsModal button[aria-label='닫기']", scope="#settingsModal",
         titleSel="#settingsModal h2", visible="() => !document.getElementById('settingsModal').classList.contains('hidden')",
         flow="실제 클릭(#btnEduRules) → 모달"),
    dict(key="edu_video", page="edu.html", url="edu.html#/learn/hire8/1", modal="videoModal",
         open="() => { window.EDU.openVideos(); }",
         sel="#videoModal button[aria-label='닫기']", scope="#videoModal",
         titleSel="#videoTitle", visible="() => !document.getElementById('videoModal').classList.contains('hidden')",
         flow="EDU.openVideos() → 모달(플레이어 상태)"),
    dict(key="edu_player", page="edu.html", url="edu.html#/learn/hire8/1", modal="viewPlayer",
         open="() => {}",
         sel="#viewPlayer button[aria-label='닫기']", scope="#viewPlayer > div > div > div",
         titleSel="#pModule", visible="() => !document.getElementById('viewPlayer').classList.contains('hidden')",
         flow="플레이어 화면(#/learn/hire8/1) 헤더 닫기"),
    dict(key="risk_player", page="risk.html", url="risk.html#/learn/A-02/1", modal="viewPlayer",
         open="() => {}",
         sel="#btnClosePlayer", scope="#viewPlayer > div > div > div",
         titleSel="#pModule", visible="() => !document.getElementById('viewPlayer').classList.contains('hidden')",
         flow="위험성평가 플레이어(#/learn/A-02/1) 닫기"),
    dict(key="index_detail", page="index.html", url="index.html",
         modal="detailModal",
         open="""() => { const b = document.querySelector('[onclick*="HU.openDetail("]');
                   if (b) { const id = (b.getAttribute('onclick').match(/'([^']+)'/) || [])[1]; window.HU.openDetail(id); return; }
                   window.HU.openDetail((window.HU.__firstId) || ''); }""",
         sel="#detailModal button[aria-label='닫기']", scope="#detailModal",
         titleSel="#detailTitle", visible="() => !document.getElementById('detailModal').classList.contains('hidden')",
         flow="첫 브리핑 카드의 HU.openDetail(id) → 모달"),
    dict(key="index_auth", page="index.html", url="index.html", modal="authModal",
         open="() => window.HB.openAuth('login')",
         sel="#authModal button[aria-label='닫기']", scope="#authModal",
         titleSel="#authTitle", visible="() => !document.getElementById('authModal').classList.contains('hidden')",
         flow="HB.openAuth('login') → 모달"),
    dict(key="index_write", page="index.html", url="index.html", modal="writeModal",
         open="() => window.HB.openWrite('free')",
         sel="#writeModal button[aria-label='닫기']", scope="#writeModal",
         titleSel="#writeTitle", visible="() => !document.getElementById('writeModal').classList.contains('hidden')",
         flow="HB.openWrite('free') → 모달"),
    dict(key="index_board", page="index.html", url="index.html", modal="boardDetailModal",
         open="""() => { const m = document.getElementById('boardDetailModal');
                   m.classList.remove('hidden'); m.classList.add('flex');
                   document.getElementById('bdTitle').textContent = %s;
                   document.getElementById('bdCat').textContent = '실무 Q&A';
                   document.getElementById('bdViews').textContent = '조회 12';
                   document.body.style.overflow = 'hidden'; }""" % json.dumps(LONG_TITLE, ensure_ascii=False),
         sel="#boardDetailModal button[aria-label='닫기']", scope="#boardDetailModal",
         titleSel="#bdTitle", visible="() => !document.getElementById('boardDetailModal').classList.contains('hidden')",
         flow="모달 표시만 직접(synthetic) — 글 상세는 Supabase 글 데이터가 필요"),
    dict(key="jsa_modal", page="jsa.html", url="jsa.html", modal="jsaModal",
         open="""() => { const m = document.getElementById('jsaModal');
                   m.classList.remove('hidden');
                   document.getElementById('jsaModalTitle').textContent = %s;
                   document.getElementById('jsaModalSub').textContent = '2026-12-13 · 부산 사업장 · 굴착작업';
                   document.getElementById('jsaModalBody').innerHTML = '<p>본문</p>';
                   document.getElementById('jsaModalFoot').innerHTML = '<button class="px-4 py-2 rounded-xl text-sm font-semibold text-slate-700 bg-white border border-slate-300">닫기</button>'; }""" % json.dumps(LONG_TITLE, ensure_ascii=False),
         sel="#jsaModalClose", scope="#jsaModal",
         titleSel="#jsaModalTitle", visible="() => !document.getElementById('jsaModal').classList.contains('hidden')",
         flow="모달 표시만 직접(synthetic) — 문서 미리보기는 생성된 JSA 문서가 필요"),
]

DEBUG_STYLE = """
.hb-tap::after { outline: 1px dashed #e11d48 !important; background: rgba(225,29,72,.06) !important; }
"""


def main():
    tree = sys.argv[1] if len(sys.argv) > 1 else "."
    out = sys.argv[2] if len(sys.argv) > 2 else "out-modal-close"
    only = sys.argv[3].split(",") if len(sys.argv) > 3 and sys.argv[3] else None
    os.makedirs(out, exist_ok=True)
    vps = [v for v in VIEWPORTS if (only is None or v[0] in only)]
    refs = [v for v in REF_VIEWPORTS if (only is None or v[0] in only)]
    srv = Server(tree)
    result = {"env": {"server": "python3 -m http.server (local static)", "viewport_dpr": 1,
                      "chromium": None}, "specs": {s["key"]: {"flow": s["flow"], "modal": s["modal"], "rows": []}
                                                   for s in SPECS},
              "tap_targets_neighbors": {}, "summary": {}}
    errors_by_case = {}

    with sync_playwright() as pw:
        b = pw.chromium.launch(headless=True)
        result["env"]["chromium"] = b.version

        for vp_name, w, h in vps + refs:
            ctx = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1)
            for spec in SPECS:
                page = ctx.new_page()
                errs, console_errs = [], []
                page.on("pageerror", lambda e: errs.append(str(e)))
                page.on("console", lambda m: console_errs.append(m.text) if m.type == "error" else None)
                row = {"viewport": vp_name, "errors": 0, "consoleErrors": 0}
                try:
                    page.goto(f"{srv.url}/{spec['url']}", wait_until="load")
                    page.wait_for_timeout(1300)
                    page.evaluate(spec["open"])
                    page.wait_for_timeout(650)
                    row["opened"] = page.evaluate(spec["visible"])
                    if not row["opened"]:
                        row["error"] = "modal did not open"
                        result["specs"][spec["key"]]["rows"].append(row)
                        page.close()
                        continue
                    # 헤더가 화면 안에 오도록 스크롤 (모달 상단 고정 확인용 위치와 동일)
                    page.evaluate("(sel) => { const e = document.querySelector(sel); if (e) e.scrollIntoView({block:'nearest'}); }", spec["sel"])
                    page.wait_for_timeout(250)
                    m = page.evaluate(MEASURE_JS, {"sel": spec["sel"], "scope": spec["scope"], "titleSel": spec["titleSel"]})
                    row.update({"measure": m})
                    # 증거 스크린샷(디버그 점선 = 실제 터치 판)
                    page.add_style_tag(content=DEBUG_STYLE)
                    page.wait_for_timeout(120)
                    shot_card = os.path.join(out, f"mc_{spec['key']}_{vp_name}.png")
                    try:
                        page.locator(spec["scope"]).first.screenshot(path=shot_card)
                        row["shot"] = os.path.basename(shot_card)
                    except Exception as e:
                        row["shotError"] = str(e)[:80]
                    page.evaluate("() => { const s = document.querySelectorAll('style'); }")
                    # 터치 판 가장자리(보이는 박스 밖) 클릭 → 닫힘 확인
                    if m.get("found") and not m.get("blockedCenter"):
                        cxp, cyp = m["center"]["x"], m["center"]["y"]
                        box_h = m["box"]["h"]
                        edge_y = cyp - box_h / 2 - 4.0     # 보이는 박스 위쪽 4px 바깥, 판 안쪽
                        if edge_y < 2:
                            edge_y = cyp + box_h / 2 + 4.0
                        page.mouse.click(cxp, edge_y)
                        page.wait_for_timeout(500)
                        row["closesOnPlateEdgeClick"] = not page.evaluate(spec["visible"])
                        if not row["closesOnPlateEdgeClick"]:
                            page.mouse.click(cxp, cyp)
                            page.wait_for_timeout(400)
                            row["closesOnCenterClick"] = not page.evaluate(spec["visible"])
                    row["errors"] = len(errs)
                    row["consoleErrors"] = len(console_errs)
                    row["errorTexts"] = (errs[:3] + console_errs[:3])
                except Exception as e:
                    row["error"] = str(e)[:200]
                finally:
                    result["specs"][spec["key"]]["rows"].append(row)
                    page.close()
            ctx.close()

        # ---- #btnEduRules · #btnEduRulesPlayer 인접 버튼 겹침
        for vp_name, w, h in vps:
            ctx = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1)
            p1 = ctx.new_page()
            p1.goto(f"{srv.url}/edu.html", wait_until="load")
            p1.wait_for_selector("#btnEduRules", timeout=20000)
            p1.evaluate("() => document.getElementById('btnEduRules').scrollIntoView({block:'center'})")
            p1.wait_for_timeout(350)
            a = p1.evaluate(NEIGHBOR_JS, "#btnEduRules")
            p2 = ctx.new_page()
            p2.goto(f"{srv.url}/edu.html#/learn/hire8/1", wait_until="load")
            p2.wait_for_selector("#btnEduRulesPlayer", timeout=20000)
            p2.evaluate("() => document.getElementById('btnEduRulesPlayer').scrollIntoView({block:'center'})")
            p2.wait_for_timeout(400)
            bres = p2.evaluate(NEIGHBOR_JS, "#btnEduRulesPlayer")
            ctx.close()
            result["tap_targets_neighbors"][vp_name] = {"btnEduRules": a, "btnEduRulesPlayer": bres}

        b.close()
    srv.stop()

    # ---- 요약 (이 실행에서 잰 뷰포트만)
    got = {v[0] for v in vps + refs}
    rows = [r for s in result["specs"].values() for r in s["rows"] if r["viewport"] in got]
    s = {
        "cases": len(rows),
        "opened": sum(1 for r in rows if r.get("opened")),
        "hitArea_fail": sum(1 for r in rows if not (r.get("measure", {}).get("hitArea", {}).get("w", 0) >= 44
                                                   and r.get("measure", {}).get("hitArea", {}).get("h", 0) >= 44)),
        "overlap_cases": sum(1 for r in rows if r.get("measure", {}).get("overlapCount", 0) > 0),
        "overflow_cases": sum(1 for r in rows if r.get("measure", {}).get("overflowPx", 0) > 0),
        "js_errors": sum(r.get("errors", 0) for r in rows),
        "console_errors": sum(r.get("consoleErrors", 0) for r in rows),
        "close_edge_ok": sum(1 for r in rows if r.get("closesOnPlateEdgeClick")),
        "close_edge_fail": sum(1 for r in rows if r.get("closesOnPlateEdgeClick") is False),
        "case_errors": sum(1 for r in rows if r.get("error")),
        "neighbor_overlap_cases": sum(1 for v in result["tap_targets_neighbors"].values()
                                      for k in ("btnEduRules", "btnEduRulesPlayer")
                                      if v[k].get("overlapCount", 0) > 0),
    }
    result["summary"] = s
    json.dump(result, open(os.path.join(out, f"modal-close-tap{('-' + sys.argv[3].replace(',', '_')) if only else ''}.json"), "w"), ensure_ascii=False, indent=1)
    print(json.dumps(s, ensure_ascii=False, indent=1))
    for k, sp in result["specs"].items():
        for r in sp["rows"]:
            if r["viewport"] not in got:
                continue
            m = r.get("measure", {})
            print(f"{k:14s} {r['viewport']:12s} box={m.get('box',{}).get('w')}x{m.get('box',{}).get('h')} "
                  f"hit={m.get('hitArea',{}).get('w')}x{m.get('hitArea',{}).get('h')} "
                  f"ov={m.get('overlapCount')} of={m.get('overflowPx')} close={r.get('closesOnPlateEdgeClick')} "
                  f"err={r.get('errors')}/{r.get('consoleErrors')} {r.get('error') or ''}")


if __name__ == "__main__":
    main()
