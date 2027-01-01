"""위험성평가 출력표(미리보기·인쇄 PDF·Excel) 열 정합 + 모바일 줄바꿈 자동 검증.

실행:
  LD_LIBRARY_PATH=/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu \
  PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright python3 tests/riskout_columns.py

무엇을 하나 (실제 Chromium + jsa.html 의 실제 CSS·js/jsa-eval.js)
  1) 지원하는 모든 평가 방식(freq_sev·checklist·level3·fourm·custom·잔여위험·표준문서 열)에 대해
     previewHtml(= 인쇄 PDF 와 같은 표)을 만들어
     · 헤더 열 개수·순서 == colgroup 개수 == JSAEval.columnHeaders()
     · 모든 행이 rowspan 까지 포함해 정확히 ncols 개의 열을 채우는지
     · 헤더 각 열의 화면 좌표(left/right) 와 본문 셀 좌표가 ±2px 안에 일치하는지 (모바일 390·PC 1280)
     · 구분·빈도·강도·위험도·등급 칸 글자가 낱글자 중간에서 쪼개지지 않는지(글자별 좌표 검사)
  2) buildXlsxWorkbook(Excel)의 머리행·데이터 행이 같은 열 순서·같은 값으로 들어가는지
"""
import json, os, sys, pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
HARNESS = ROOT / 'tests' / '_riskout_harness.html'
EXCELJS = '/workspace/work/issue34-draft-preview/harness/vendor/exceljs/exceljs.min.js'

DOC = {
  "meta": {"taskName": "시장 순찰", "process": "교통 관리", "site": "부산", "date": "2027-01-01", "docNo": "HSE-JSA-2027-001", "rev": 0,
           "raType": "최초", "raDate": "2027-01-01", "raOwner": "관리자", "raParticipants": "근로자 A\n근로자 B", "raJoinMethod": "회의",
           "raSharePlan": "작업 전 브리핑", "raShareResult": "작업 후 공유", "raShareTarget": "전원", "raImproveDone": "2027-01-31"},
  "phases": [
    {"phase": "1. 작업전", "rows": [
      {"task": "작업 허가서 발급 및 작업 범위·시간 확인", "evidence": "입력정보 기반", "hazards": [
        {"hazard": "작업 허가 절차 없이 작업 시도, 혼잡한 통행안에서 충돌·추락 사고가 발생할 수 있다.", "measure": "1. 작업 전 작업허가서 발급 및 작업 범위·시간 명시\n2. 작업 책임자 지정 및 작업자 안전교육 실시"},
        {"hazard": "인도가 매우 혼잡하여 작업 구역과 통행인이 분리되지 않으면, 작업자·통행인 충돌 또는 넘어짐 사고가 발생할 수 있다.", "measure": "1. 작업 구역 주변 안전통로 확보 및 안내인력 배치\n2. 작업 구역 경계 표시(안전테이프, 표지판 등) 설치"}
      ]},
      {"task": "작업용 사다리 또는 작업대 설치", "evidence": "입력정보 기반", "hazards": [
        {"hazard": "사다리·작업대 설치 시 미끄러짐 또는 전도 사고가 발생할 수 있다.", "measure": "1. 사다리·작업대 설치 전 바닥 상태 확인\n2. 사다리 상단 고정 또는 작업대 안정성 확인\n3. 작업대 주변 통행인 통제"}
      ]}
    ]},
    {"phase": "2. 작업시", "rows": [
      {"task": "조형물·조명 설비 점검 또는 교체 작업 수행", "evidence": "입력정보 기반", "hazards": [
        {"hazard": "고소 작업 중 추락 사고가 발생할 수 있다.", "measure": "1. 고소 작업 시 안전모·안전벨트 착용\n2. 작업대 또는 사다리 사용 시 3점 지지 유지"},
        {"hazard": "전선·케이블 접촉 시 감전 사고가 발생할 수 있다.", "measure": "1. 전원 차단 및 절연 조치 후 작업 진행\n2. 절연 장갑·절연 부츠 착용"}
      ]},
      {"task": "작업 중 통행인 안전 관리", "evidence": "입력정보 기반", "hazards": [
        {"hazard": "혼잡한 통행인 한경에서 작업자·통행인 충돌 사고가 발생할 수 있다.", "measure": "1. 작업 구역 주변 안전통로 확보 및 안내인력 배치\n2. 작업 중 통행인 통제 및 안내"}
      ]}
    ]},
    {"phase": "3. 작업종료 후", "rows": [
      {"task": "작업 완료 후 설비 상태 재확인", "evidence": "입력정보 기반", "hazards": [
        {"hazard": "작업 후 설비 고정 불량 또는 전선 노출이 남아 있으면 낙하·감전 사고가 발생할 수 있다.", "measure": "1. 작업 완료 후 위벽 설비 고정 상태·전선 노출 여부 재확인\n2. 이상 발견 시 즉시 보수 조치"}
      ]},
      {"task": "작업 구역 정리 및 안전통로 복원", "evidence": "입력정보 기반", "hazards": [
        {"hazard": "작업 후 공구·자재가 남아 있으면 통행인 넘어짐 사고가 발생할 수 있다.", "measure": "1. 작업 후 공구·자재 제거 및 작업 구역 정리\n2. 안전 펜스 철거 및 통행 재개"}
      ]}
    ]}
  ]
}

CASES = [
  ('freq_sev', {}),
  ('checklist', {}),
  ('level3', {}),
  ('fourm', {}),
  ('freq_sev+residual', {"kind": "freq_sev", "name": "KOSHA 빈도×강도법 (3×3) · 잔여위험", "formula": "빈도 × 강도", "kosha": True,
     "residual": True,
     "freq": {"label": "빈도(가능성)", "items": [{"label": "1", "desc": "거의 없음", "score": "1"}, {"label": "2", "desc": "가끔", "score": "2"}, {"label": "3", "desc": "빈번", "score": "3"}]},
     "sev": {"label": "강도(중대성)", "items": [{"label": "1", "desc": "소", "score": "1"}, {"label": "2", "desc": "중", "score": "2"}, {"label": "3", "desc": "대", "score": "3"}]},
     "grades": [{"label": "낮음", "min": "1", "max": "3", "action": "허용 가능"}, {"label": "보통", "min": "4", "max": "6", "action": "감소대책 수립"}, {"label": "높음", "min": "7", "max": "9", "action": "즉시 감소대책"}]}),
  ('custom', {"name": "회사 표준(빈도·강도·위험도)", "formula": "빈도 × 강도", "kosha": False,
     "freq": {"label": "빈도(가능성)", "items": [{"label": "1", "desc": "거의 없음", "score": "1"}, {"label": "2", "desc": "가끔", "score": "2"}, {"label": "3", "desc": "빈번", "score": "3"}]},
     "sev": {"label": "강도(중대성)", "items": [{"label": "1", "desc": "소", "score": "1"}, {"label": "2", "desc": "중", "score": "2"}, {"label": "3", "desc": "대", "score": "3"}]},
     "grades": [{"label": "낮음", "min": "1", "max": "3", "action": "허용"}, {"label": "보통", "min": "4", "max": "6", "action": "감축"}, {"label": "높음", "min": "7", "max": "9", "action": "즉시"}],
     "cutoff": "3 이하 허용", "source": "테스트"}),
  ('custom+columns', {"name": "표준문서 열", "kosha": False, "columns": [
      {"key": "phase", "header": "단계"}, {"key": "task", "header": "작업"}, {"key": "hazard", "header": "유해위험요인"},
      {"key": "freq", "header": "가능성"}, {"key": "sev", "header": "중대성"}, {"key": "score", "header": "위험도"},
      {"key": "grade", "header": "등급"}, {"key": "measure", "header": "감소대책"}],
     "freq": {"label": "가능성", "items": [{"label": "1", "score": "1"}, {"label": "2", "score": "2"}, {"label": "3", "score": "3"}]},
     "sev": {"label": "중대성", "items": [{"label": "1", "score": "1"}, {"label": "2", "score": "2"}, {"label": "3", "score": "3"}]},
     "grades": [{"label": "낮음", "min": "1", "max": "3"}, {"label": "보통", "min": "4", "max": "6"}, {"label": "높음", "min": "7", "max": "9"}]}),
]

EXTRACT = r"""
() => {
  const out = {};
  const t = document.querySelector('#previewInner table.ev-sheet');
  if (!t) return { error: 'no table' };
  const hr = t.tHead.rows[0];
  out.headers = [...hr.cells].map(c => c.textContent.trim());
  out.headerBoxes = [...hr.cells].map(c => { const r = c.getBoundingClientRect(); return [r.left, r.right]; });
  out.cols = [...t.querySelectorAll('colgroup col')].map(c => c.style.width);
  out.rows = [];
  out.breaks = [];
  const trs = [...t.tBodies[0].rows];
  const occupied = [];
  trs.forEach((tr, ri) => {
    occupied[ri] = occupied[ri] || [];
    let c = 0;
    const cells = [];
    for (const cell of tr.cells) {
      while (occupied[ri][c]) c++;
      const rs = cell.rowSpan || 1;
      for (let k = 0; k < rs; k++) { occupied[ri+k] = occupied[ri+k] || []; for (let cs = 0; cs < (cell.colSpan||1); cs++) occupied[ri+k][c+cs] = 1; }
      const b = cell.getBoundingClientRect();
      cells.push({ col: c, span: cell.colSpan||1, rowspan: rs, text: cell.textContent.trim().slice(0, 30), left: b.left, right: b.right, cls: cell.className });
      c += (cell.colSpan||1);
      /* 글자 단위 줄바꿈 검사 — 점수·등급·구분 칸에서 공백 없이 붙은 글자 사이가 줄로 끊기면 위반 */
      if (/ev-phase|ev-score|ev-grade/.test(cell.className)) {
        const node = [...cell.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
        if (node) {
          const txt = node.textContent;
          const tops = [];
          for (let i = 0; i < txt.length; i++) {
            if (/\s/.test(txt[i])) { tops.push(null); continue; }
            const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1);
            const rc = r.getClientRects()[0];
            tops.push(rc ? rc.top : null);
          }
          const lines = [...new Set(tops.filter(x => x != null).map(x => Math.round(x)))].sort((a,b)=>a-b);
          if (lines.length > 1) {
            for (let i = 0; i + 1 < txt.length; i++) {
              if (tops[i] == null || tops[i+1] == null) continue;
              if (!/\s/.test(txt[i]) && !/\s/.test(txt[i+1]) && Math.abs(tops[i] - tops[i+1]) > 2) {
                out.breaks.push({ cls: cell.className, text: txt.slice(0, 24), at: i, pair: txt.slice(Math.max(0,i-2), i+3) });
                break;
              }
            }
          }
        }
      }
    }
    out.rows.push({ cells, filled: occupied[ri].filter(Boolean).length });
  });
  return out;
}
"""

def build_harness():
    html = (ROOT / 'jsa.html').read_text(encoding='utf-8')
    s0 = html.index('<style>'); s1 = html.index('</style>', s0) + len('</style>')
    inline_style = html[s0:s1]
    HARNESS.write_text('''<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="../css/tokens.css">
<link rel="stylesheet" href="../css/base.css">
<link rel="stylesheet" href="../css/components.css">
<link rel="stylesheet" href="../css/unified.css">
<link rel="stylesheet" href="../css/tailwind-built.css">
''' + inline_style + '''
<script src="file://%s"></script>
</head><body class="font-sans text-navy-900" data-hb-page="jsa">
<main id="mainWrap"><div id="previewWrap"><div id="previewStage"><div id="previewInner" class="jsa-preview-inner bg-white"></div></div></div></main>
<script>
window.HSEAuth = { sessionReady: function(){return true;}, session: function(){return null;}, authHeaders: function(){return {};}, client: function(){return null;} };
window.JSA = { state: { authState:'guest', accountUid:'', accountEpoch:7, docEpoch:1, doc:null, edited:false }, toast:function(){}, gateReview:function(){return true;}, reviewTicket:function(){return 't';} };
</script>
<script src="../js/jsa-eval.js"></script>
</body></html>''' % EXCELJS, encoding='utf-8')

CHECK_JS = r"""
() => {
  const t = document.querySelector('#previewInner table.ev-sheet');
  const cols = JSAEval.columnHeaders();
  const headers = [...t.tHead.rows[0].cells].map(c => c.textContent.trim());
  const colgroup = t.querySelectorAll('colgroup col').length;
  const hb = [...t.tHead.rows[0].cells].map(c => c.getBoundingClientRect());
  const out = { headers, cols, colgroup, problems: [] };
  if (JSON.stringify(headers) !== JSON.stringify(cols)) out.problems.push('헤더 != columnHeaders');
  if (colgroup !== headers.length) out.problems.push('colgroup ' + colgroup + ' != 헤더 ' + headers.length);
  /* PR #89 법정 기록(실시·참여·공유·보존 3년)이 출력표 머리 정보에 그대로 남아 있는지 */
  const metaTxt = (document.querySelector('#previewInner .ev-meta') || {innerText: ''}).innerText;
  for (const k of ['법정 기록', '실시:', '참여:', '공유:', '보존: 3년 (개선대책 수립 완료 2027-01-31, 만료 2030-01-31)']) {
    if (metaTxt.indexOf(k) < 0) out.problems.push('법정 기록 누락: ' + k);
  }
  const trs = [...t.tBodies[0].rows];
  const occ = [];
  trs.forEach((tr, ri) => {
    occ[ri] = occ[ri] || [];
    let c = 0;
    for (const cell of tr.cells) {
      while (occ[ri][c]) c++;
      const rs = cell.rowSpan || 1, cs = cell.colSpan || 1;
      if (c + cs > headers.length) out.problems.push('행 ' + ri + ' 셀 범위 초과');
      for (let k = 0; k < rs; k++) { occ[ri+k] = occ[ri+k] || []; for (let q = 0; q < cs; q++) occ[ri+k][c+q] = 1; }
      if (cs === 1 && c < hb.length) {
        const b = cell.getBoundingClientRect();
        if (Math.abs(b.left - hb[c].left) > 2.5 || Math.abs(b.right - hb[c].right) > 2.5) {
          out.problems.push('행 ' + ri + ' 열 ' + c + ' 좌표 [' + Math.round(b.left) + ',' + Math.round(b.right) + '] != 헤더 [' + Math.round(hb[c].left) + ',' + Math.round(hb[c].right) + '] ' + cell.textContent.trim().slice(0, 10));
        }
      }
      c += cs;
    }
  });
  trs.forEach((tr, ri) => { if ((occ[ri] || []).filter(Boolean).length !== headers.length) out.problems.push('행 ' + ri + ' 이 채운 열 ' + (occ[ri]||[]).filter(Boolean).length + ' != ' + headers.length); });
  return out;
}
"""

def excel_check(pg, kind, rules):
    res = pg.evaluate("""async ({kind, rules, doc}) => {
        JSAEval.setKind(kind, rules && rules.name ? {quiet:true, rules:rules} : {quiet:true});
        const d = JSON.parse(JSON.stringify(doc));
        const wb = await JSAEval.buildXlsxWorkbook(d);
        const ws = wb.getWorksheet('평가표');
        const cols = JSAEval.columnHeaders();
        /* 머리행: 첫 열 값이 cols[0] 인 행 */
        let hr = 0;
        for (let r = 1; r <= ws.rowCount; r++) { if (String(ws.getRow(r).getCell(1).value) === cols[0]) { hr = r; break; } }
        const header = cols.map((_, i) => String(ws.getRow(hr).getCell(i + 1).value == null ? '' : ws.getRow(hr).getCell(i + 1).value));
        const data = [];
        for (let r = hr + 1; r <= ws.rowCount; r++) {
            const vals = cols.map((_, i) => String(ws.getRow(r).getCell(i + 1).value == null ? '' : ws.getRow(r).getCell(i + 1).value));
            if (vals.some(v => v.trim())) data.push(vals);
        }
        const lines = JSAEval.lines(d);
        return { header, cols, data, lines: lines.map(ln => ({ phase: ln.phase, task: ln.task, hazard: ln.hazard, measure: ln.measure, freq: ln.freq, sev: ln.sev, score: ln.score, grade: ln.grade, check: ln.check, m4: ln.m4 })) };
    }""", {'kind': kind, 'rules': rules, 'doc': DOC})
    problems = []
    if res['header'] != res['cols']:
        problems.append('Excel 머리행 != columnHeaders %r' % res['header'])
    if len(res['data']) != len(res['lines']):
        problems.append('Excel 데이터 행 수 %d != lines %d' % (len(res['data']), len(res['lines'])))
    # 각 데이터 행의 위험요인 열 값이 그 줄의 hazard 와 같은지(열 순서 대조)
    try:
        hi = res['header'].index('위험 요인') if '위험 요인' in res['header'] else None
        if hi is None:
            for k in ('유해위험요인',):
                if k in res['header']: hi = res['header'].index(k)
        if hi is not None:
            for i, ln in enumerate(res['lines']):
                got = res['data'][i][hi] if i < len(res['data']) else None
                if got != ln['hazard']:
                    problems.append('Excel 행 %d 위험요인 열 %r != %r' % (i, (got or '')[:16], ln['hazard'][:16]))
                    break
    except Exception as e:
        problems.append('Excel 대조 오류 %s' % e)
    return problems

def main():
    build_harness()
    shots = pathlib.Path(os.environ.get('RISKOUT_SHOTS', str(ROOT / 'deliverables' / 'riskout-20270101' / 'screens')))
    shots.mkdir(parents=True, exist_ok=True)
    ok_all = True
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--no-sandbox'])
        for vp, vpname in (({'width': 390, 'height': 844}, 'mobile390'), ({'width': 1280, 'height': 900}, 'pc1280')):
            ctx = b.new_context(viewport=vp, device_scale_factor=2 if vpname == 'mobile390' else 1)
            pg = ctx.new_page()
            pg.goto(HARNESS.as_uri())
            pg.wait_for_function("() => !!(window.JSAEval && window.JSAEval.setKind && window.ExcelJS)")
            for kind, opts in CASES:
                name = kind
                base = kind.split('+')[0]
                pg.evaluate("""({kindarg, opts, doc}) => {
                    window.JSA.state.doc = null;
                    JSAEval.setKind(kindarg, opts && opts.name ? {quiet:true, rules: opts} : {quiet:true});
                    const d = JSON.parse(JSON.stringify(doc));
                    document.getElementById('previewInner').innerHTML = JSAEval.previewHtml(d);
                }""", {'kindarg': base, 'opts': opts, 'doc': DOC})
                r = pg.evaluate(CHECK_JS)
                breaks = pg.evaluate(EXTRACT)['breaks']
                problems = list(r['problems'])
                for br in breaks:
                    # 점수·등급은 숫자/등급 이름이 낱글자로 쪼개지면 위반. 구분은 공백 없는 한 단어 안에서만 끊기면 위반(위 JS가 이미 공백 경계만 허용)
                    problems.append('글자 중간 줄바꿈: %s %r at %d (%s)' % (br['cls'], br['text'], br['at'], br['pair']))
                if vpname == 'pc1280':
                    problems += ['[Excel] ' + x for x in excel_check(pg, base, opts)]
                if vpname == 'mobile390' and kind == 'freq_sev':
                    pg.locator('#previewWrap').screenshot(path=str(shots / 'after_mobile390_freq_sev_h.png'))
                status = 'PASS' if not problems else 'FAIL'
                if problems: ok_all = False
                print('%s %-11s %-16s cols=%d %s' % (status, vpname, name, len(r['headers']), ' | '.join(r['headers'])))
                for pr in problems[:10]: print('   -', pr)
            ctx.close()
        b.close()
    HARNESS.unlink(missing_ok=True)
    print('RESULT', 'PASS' if ok_all else 'FAIL')
    sys.exit(0 if ok_all else 1)

if __name__ == '__main__':
    main()
