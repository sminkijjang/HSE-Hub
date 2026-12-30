/* PR #65 R8 표적 확인 — 릴리 R7 회신 2건(#8207059262 · #8207336939) 보완 (오프라인·0원)
   ① 일부 복원 문서 커버리지 불변성 — unresolvedEvalInfo / evalOutputBlocked (실제 함수, 합성 문서)
      · missing=2, restored=1, 행 단위 커버리지 0 → 문서 블록 유지 (이번 보완의 핵심)
      · 확인된 복원 행 수가 missing 을 채우기 전에는 해제 금지 · 수정/저장/재열기(JSON 왕복) 포함
   ② 회사양식 선택 기법 중앙 투영 — 실제 tableLines·writeXlsx (합성 레거시 문서: 여러 기법 필드가 섞인 쌍)
      · JSA / 체크리스트 / 3단계 / 빈도×강도 네 기법에서 출력 셀 값 격리 · 원본 문서 값 보존
   ③ 회사양식 빈 메타데이터 칸 초기화 — 템플릿 옛 예시 값 지움 · 정적 제목(라벨)·수식 유지 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.R8_SHOTS || path.join(ROOT, 'deliverables', 'pr65-r8', 'screens');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' };

let pass = 0, fail = 0; const seen = new Set();
function ok(cond, id, label, detail) {
  if (seen.has(id)) throw new Error('duplicate id ' + id);
  seen.add(id);
  const tag = id + ' ' + label + (detail !== undefined ? '  — ' + JSON.stringify(detail) : '');
  if (cond) { pass++; console.log('PASS  ' + tag); } else { fail++; console.log('FAIL  ' + tag); }
}
function loadExcelJS() {
  const cands = [process.env.EXCELJS_MODULE, 'exceljs', '/workspace/tmp/jsadeps/node_modules/exceljs'].filter(Boolean);
  for (const c of cands) { try { return require(c); } catch (e) { /* next */ } }
  throw new Error('exceljs 를 찾지 못했습니다 — EXCELJS_MODULE 로 지정하세요.');
}

/* ================================================================== ②③ formfit
   js/jsa-formfit.js 는 IIFE 라 내부 함수가 닫혀 있다. 원문은 그대로 두고, 검사용으로만
   닫는 직전에 내부 참조(tableLines·writeXlsx·detectXlsx)를 노출한 사본을 vm 에서 실행한다. */
const ffSrc = fs.readFileSync(path.join(ROOT, 'js', 'jsa-formfit.js'), 'utf8');
if (!/window\.JSAFormFit = \{/.test(ffSrc)) throw new Error('jsa-formfit.js 마커를 찾지 못했습니다');
const ffTestSrc = ffSrc.replace('window.JSAFormFit = {', 'window.__ffTest = { tableLines: tableLines, writeXlsx: writeXlsx, detectXlsx: detectXlsx, docValue: docValue, evalColsFor: evalColsFor };\n  window.JSAFormFit = {');
function loadFF() {
  const noop = function () {};
  const sandbox = {
    console: { log: noop, error: noop, warn: noop },
    document: { readyState: 'complete', getElementById: function () { return null; }, addEventListener: noop, querySelectorAll: function () { return []; } },
    setTimeout: setTimeout, clearTimeout: clearTimeout,
    URL: { createObjectURL: function () { return ''; }, revokeObjectURL: noop },
    CustomEvent: function () {}
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = noop;
  sandbox.window.dispatchEvent = noop;
  sandbox.window.JSA = {
    /* 실제 JSA.methodKindOf 와 같은 판정: 문서의 evalMethod 스냅샷 우선 */
    methodKindOf: function (doc) { return (doc && doc.evalMethod && doc.evalMethod.kind) || 'jsa'; },
    methodTitleOf: function (doc) {
      var k = (doc && doc.evalMethod && doc.evalMethod.kind) || 'jsa';
      if (k === 'freq_sev') return '위험성평가 (빈도×강도법)';
      if (k === 'checklist') return '위험성평가 (체크리스트법)';
      if (k === 'level3') return '위험성평가 (3단계 판단법)';
      return '위험성평가 (JSA)';
    },
    itemValues: function (doc) { return { flow: (doc && doc.flow || []).join('\n') }; }
  };
  vm.createContext(sandbox);
  vm.runInContext(ffTestSrc, sandbox, { filename: 'jsa-formfit.js' });
  return sandbox.window.__ffTest;
}
const FF = loadFF();
const ExcelJS = loadExcelJS();

const HEAD = ['구분', '작업 내용', '위험 요인', '빈도', '강도', '위험도', '등급', '판정', '4M', '잔여위험', '감소 대책'];
function makeTemplate(opts) {
  opts = opts || {};
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('form');
  ws.getCell('A1').value = '위험성평가표 (회사 양식)';         /* 정적 제목 — 손대지 않는다 */
  ws.getCell('A2').value = '작업명'; ws.getCell('B2').value = 'OO기계 롤러 청소';
  ws.getCell('D2').value = '작성일'; ws.getCell('E2').value = '2020-01-01';
  ws.getCell('A3').value = '작성자'; ws.getCell('B3').value = '홍길동';       /* 옛 예시 값 — 현재 문서 비었으면 지운다 */
  ws.getCell('D3').value = '소속'; ws.getCell('E3').value = '생산1팀';
  ws.getCell('A4').value = '참여 인원'; ws.getCell('B4').value = { formula: '1+1', result: 2 };  /* 수식 — 유지 */
  const head = opts.bare ? ['구분', '작업 내용', '위험 요인', '감소 대책'] : HEAD;
  head.forEach(function (h, i) { ws.getCell(6, i + 1).value = h; });
  if (!opts.bare) {
    /* 템플릿에 남은 옛 데이터 행 — 데이터 영역 초기화로 지워져야 한다 */
    ['1. 작업전', '옛 작업', '옛 위험', '1', '1', '1', '낮음', '적정', '인적', '1', '옛 대책'].forEach(function (v, i) { ws.getCell(7, i + 1).value = v; });
  } else {
    ['1. 작업전', '옛 작업', '옛 위험', '옛 대책'].forEach(function (v, i) { ws.getCell(7, i + 1).value = v; });
  }
  return wb;
}
function cellStr(cell) {
  const v = cell && cell.value;
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.formula) return '=' + v.formula;
    if (v.text != null) return String(v.text);
    if (v.result != null) return String(v.result);
    return '';
  }
  return String(v);
}
const gf = function (ws, addr) { return cellStr(ws.getCell(addr)); };
/* 레거시 문서 — 한 위험요소 쌍에 네 기법의 필드가 모두 남아 있다 */
function legacyDoc(kind) {
  return {
    evalMethod: { kind: kind },
    meta: { taskName: '컨베이어 청소', owner: '', dept: '', date: '', docNo: '', rev: '0', site: '', process: '', crew: '', equipment: '', ppe: '', tools: '', notes: '', taskSummary: '' },
    flow: [],
    phases: [{
      phase: '1. 작업전',
      rows: [{ task: '롤러 청소', hazards: [{ hazard: '감전 위험', measure: '전원 차단', freq: '3', sev: '3', score: '9', grade: '높음', check: '보완', m4: '기계적', residual: '2' }] }]
    }]
  };
}

console.log('\n[1] 회사양식 — 선택 기법(evalMethod)별 출력 셀 값 격리 (실제 tableLines·writeXlsx)');
{
  const expect = {
    jsa: { freq: '', sev: '', score: '', grade: '', check: '', m4: '', residual: '' },
    checklist: { freq: '', sev: '', score: '', grade: '', check: '보완', m4: '', residual: '' },
    level3: { freq: '', sev: '', score: '', grade: '높음', check: '', m4: '', residual: '' },
    freq_sev: { freq: '3', sev: '3', score: '9', grade: '높음', check: '', m4: '', residual: '2' }
  };
  const colOf = { freq: 'D', sev: 'E', score: 'F', grade: 'G', check: 'H', m4: 'I', residual: 'J' };
  Object.keys(expect).forEach(function (kind) {
    const wb = makeTemplate({});
    const ws = wb.getWorksheet('form');
    const map = FF.detectXlsx(ws);
    const doc = legacyDoc(kind);
    const res = FF.writeXlsx(ws, map, doc);
    const got = {
      freq: gf(ws, colOf.freq + '7'), sev: gf(ws, colOf.sev + '7'),
      score: gf(ws, colOf.score + '7'), grade: gf(ws, colOf.grade + '7'),
      check: gf(ws, colOf.check + '7'), m4: gf(ws, colOf.m4 + '7'),
      residual: gf(ws, colOf.residual + '7')
    };
    ok(map.table && map.table.start === 7 && res.lines === 1, 'R8-FF-DETECT-' + kind, '양식 인식 — 머리행 6 · 데이터 7행 · 1줄', { start: map.table && map.table.start, lines: res.lines });
    ok(JSON.stringify(got) === JSON.stringify(expect[kind]), 'R8-FF-CELLS-' + kind, '[' + kind + '] 출력 셀 값 — 선택 기법 열만 채워지고 다른 기법 열은 빈 칸', got);
    ok(gf(ws, 'B7') === '롤러 청소' && gf(ws, 'C7') === '감전 위험' && gf(ws, 'K7') === '전원 차단', 'R8-FF-BASE-' + kind, '[' + kind + '] 구분·작업내용·위험요인·대책은 그대로 채움', [gf(ws, 'B7'), gf(ws, 'C7'), gf(ws, 'K7')]);
    /* 원본 문서는 보존 — 투영은 출력에만 */
    const h = doc.phases[0].rows[0].hazards[0];
    ok(h.freq === '3' && h.sev === '3' && h.score === '9' && h.grade === '높음' && h.check === '보완' && h.m4 === '기계적' && h.residual === '2', 'R8-FF-KEEP-' + kind, '[' + kind + '] 원본 문서의 다른 기법 필드는 보존(투영은 출력만)', h);
  });
  /* JSA(기본) 출력 어디에도 이전 점수·등급·판정 메모가 섞이지 않는다 — 위험요인 칸에 note 없음 확인 */
  ok(!/판정|\[평가\]|등급|잔여위험/.test(gf(makeTemplateWithWrite('jsa'), 'C7')), 'R8-FF-JSA-NONOTE', '[jsa] 위험요인 칸에 이전 기법의 판정·점수 메모가 붙지 않는다');
}
function makeTemplateWithWrite(kind) {
  const wb = makeTemplate({}); const ws = wb.getWorksheet('form');
  FF.writeXlsx(ws, FF.detectXlsx(ws), legacyDoc(kind));
  return ws;
}
console.log('\n[2] 회사양식 — 점수 열 없는 4열 양식에서 위험요인 칸 메모도 선택 기법만');
{
  const notes = {
    jsa: '감전 위험',
    checklist: '감전 위험\n판정 보완',
    level3: '감전 위험\n등급 높음',
    freq_sev: '감전 위험\n[평가] 빈도 3 · 강도 3 · 위험도 9 · 등급 높음 잔여위험 2'
  };
  Object.keys(notes).forEach(function (kind) {
    const wb = makeTemplate({ bare: true });
    const ws = wb.getWorksheet('form');
    const res = FF.writeXlsx(ws, FF.detectXlsx(ws), legacyDoc(kind));
    ok(gf(ws, 'C7') === notes[kind], 'R8-FF-NOTE-' + kind, '[' + kind + '] 4열 양식 위험요인 칸 메모가 선택 기법 값만', gf(ws, 'C7'));
    ok(res.lines === 1 && gf(ws, 'B7') === '롤러 청소' && gf(ws, 'D7') === '전원 차단', 'R8-FF-NOTE-BASE-' + kind, '[' + kind + '] 4열 양식 작업내용·대책 정상', [res.lines, gf(ws, 'B7'), gf(ws, 'D7')]);
  });
}

console.log('\n[3] 회사양식 — 빈 메타데이터 칸 초기화 · 정적 라벨·수식 유지');
{
  const wb = makeTemplate({});
  const ws = wb.getWorksheet('form');
  const res = FF.writeXlsx(ws, FF.detectXlsx(ws), legacyDoc('jsa'));
  ok(gf(ws, 'B2') === '컨베이어 청소', 'R8-FF-META-SET', '현재 문서 값이 있으면 템플릿 자리를 새 값으로 바꾼다(작업명)', gf(ws, 'B2'));
  ok(gf(ws, 'B3') === '' && gf(ws, 'E3') === '', 'R8-FF-META-CLEAR', '현재 문서에 값이 없는 매핑 변수 칸(작성자·소속)의 옛 예시 값(홍길동·생산1팀)을 지운다', [gf(ws, 'B3'), gf(ws, 'E3')]);
  ok(gf(ws, 'E2') === '', 'R8-FF-META-CLEAR-DATE', '빈 작성일 칸의 템플릿 옛 날짜(2020-01-01)도 지운다', gf(ws, 'E2'));
  ok(res.labels === 1 && res.cleared === 3, 'R8-FF-META-COUNT', '채운 라벨 1칸 · 지운 라벨 3칸(작성일·작성자·소속)', { labels: res.labels, cleared: res.cleared });
  ok(gf(ws, 'A1') === '위험성평가표 (회사 양식)' && gf(ws, 'A2') === '작업명' && gf(ws, 'A3') === '작성자' && gf(ws, 'D3') === '소속', 'R8-FF-META-STATIC', '정적 제목·라벨 칸은 그대로 남는다', [gf(ws, 'A1'), gf(ws, 'A2'), gf(ws, 'A3'), gf(ws, 'D3')]);
  const fcell = ws.getCell('B4').value;
  ok(fcell && typeof fcell === 'object' && fcell.formula === '1+1', 'R8-FF-META-FORMULA', '수식 칸(참여 인원 =1+1)은 지우지 않고 수식 그대로 유지', fcell);
  /* 두 번 채워도 같은 결과(원본 사본 사용) — 재호출 후에도 빈 칸은 빈 채, 값 유지 */
  const wb2 = makeTemplate({});
  const ws2 = wb2.getWorksheet('form');
  FF.writeXlsx(ws2, FF.detectXlsx(ws2), legacyDoc('freq_sev'));
  FF.writeXlsx(ws2, FF.detectXlsx(ws2), legacyDoc('checklist'));
  ok(gf(ws2, 'B3') === '' && gf(ws2, 'H7') === '보완' && gf(ws2, 'D7') === '' && gf(ws2, 'C7') === '감전 위험', 'R8-FF-META-IDEMPOTENT', '기법을 바꿔 다시 채워도 빈 칸·새 기법 값이 같은 규칙으로 반복된다', [gf(ws2, 'B3'), gf(ws2, 'H7'), gf(ws2, 'D7'), gf(ws2, 'C7')]);
}

/* ================================================================== ① 커버리지 불변성 */
const server = http.createServer(function (req, res) {
  let rel; try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { rel = '/'; }
  if (rel === '/') rel = '/index.html';
  const fp = path.join(ROOT, rel);
  fs.readFile(fp, function (e, data) { if (e) { res.writeHead(404); res.end('nf'); return; } res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(data); });
});
await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
const port = server.address().port;
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.PW_EXE || undefined });
fs.mkdirSync(SHOTS, { recursive: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', function (m) { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', function (e) { errors.push('PAGEERROR ' + e.message); });
  await page.route('**/api/jsa-analyze', function (route) { route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'stub', message: 'stub' }) }); });
  await page.route('**/api/jsa-upgrade', function (route) { route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'stub', message: 'stub' }) }); });
  await page.goto('http://127.0.0.1:' + port + '/jsa.html?test=1', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
  await page.waitForTimeout(400);

  console.log('\n[4] 일부 복원 문서 커버리지 블록 — missing=2, restored=1, 행 단위 커버리지 0 (핵심 재현)');
  const cov = await page.evaluate(function () {
    function pair(extra) { return Object.assign({ hazard: '감전 위험', measure: '전원 차단', freq: '2', sev: '2', score: '4', grade: '보통', scoreSource: 'computed' }, extra || {}); }
    function mk(rc, phases) {
      return { meta: {}, flow: [], phases: phases || [{ phase: '1. 작업전', rows: [{ task: 'LOTO', hazards: [pair()] }] }], analysisMeta: { reverseCoverage: rc } };
    }
    /* ① 이번 보완의 핵심: 일부만 복원(missing 2 · restored 1)되고 그 1행은 이미 확인(행 표식 0) → 문서 블록이 남아야 한다 */
    const partial = mk({ sourceTotal: 4, covered: 2, missing: 2, restored: 1, missingSourceIds: [], incomplete: true, truncated: false },
      [{ phase: '1. 작업전', rows: [
        { task: 'LOTO', hazards: [pair()] },
        { task: '원본 항목 복원', hazards: [pair({ hazard: '질식', measure: '산소농도 측정', sourceOmitted: 's2', evalEdited: '1' })] }
      ] }]);
    /* ② 모두 복원·확인(missing 1 · restored 1) → 해제 */
    const full = mk({ sourceTotal: 2, covered: 1, missing: 1, restored: 1, incomplete: true, truncated: false },
      [{ phase: '1. 작업전', rows: [
        { task: 'LOTO', hazards: [pair()] },
        { task: '원본 항목 복원', hazards: [pair({ hazard: '질식', measure: '산소농도 측정', sourceOmitted: 's2', evalEdited: '1' })] }
      ] }]);
    /* ③ 복원 행이 아직 행 단위 HOLD → 행 표식으로 막힘 */
    const held = mk({ sourceTotal: 2, covered: 1, missing: 1, restored: 1, incomplete: true, truncated: false },
      [{ phase: '1. 작업전', rows: [
        { task: 'LOTO', hazards: [pair()] },
        { task: '원본 항목 복원', hazards: [{ hazard: '질식', measure: '산소농도 측정', sourceOmitted: 's2', scoreSource: 'pending', evalIssue: 'source_omitted', evalPending: '확인 필요', reviewRequired: '1', defaulted: '1', defaultFields: 'freq,sev' }] }
      ] }]);
    /* ④ 복원 행이 비워졌다(내용 삭제) → 복원·유지 아님 → 문서 블록 */
    const emptied = mk({ sourceTotal: 2, covered: 1, missing: 1, restored: 1, incomplete: true, truncated: false },
      [{ phase: '1. 작업전', rows: [
        { task: 'LOTO', hazards: [pair()] },
        { task: '', hazards: [{ hazard: '', measure: '', sourceOmitted: 's2', evalEdited: '1' }] }
      ] }]);
    /* ⑤ 저장·재열기(직렬화 왕복 — 배열 부가 표식 __coverage* 소실) 후에도 같은 판정 */
    const reopenedPartial = JSON.parse(JSON.stringify(partial));
    const reopenedFull = JSON.parse(JSON.stringify(full));
    /* ⑥ 저장된 restored 집계만 있고 지금 문서에 복원 행이 없다(삭제·기록 불일치) → 문서 블록 */
    const staleCountOnly = mk({ sourceTotal: 3, covered: 2, missing: 1, restored: 1, incomplete: true, truncated: false });
    /* ⑦ truncated — 복원이 모두 확인돼도 잘림은 막는다 */
    const trunc = mk({ sourceTotal: 2, covered: 1, missing: 1, restored: 1, incomplete: true, truncated: true },
      [{ phase: '1. 작업전', rows: [
        { task: 'LOTO', hazards: [pair()] },
        { task: '원본 항목 복원', hazards: [pair({ hazard: '질식', measure: '산소농도 측정', sourceOmitted: 's2', evalEdited: '1' })] }
      ] }]);
    /* ⑧ 완전한 문서(incomplete false) → 오탐 없음 */
    const complete = mk({ sourceTotal: 2, covered: 2, missing: 0, restored: 0, incomplete: false, truncated: false });
    /* ⑨ phases 배열의 비열거 표식(__coverageIncomplete·__coverageMissing)만 있는 문서 → 문서 블록 */
    const arrOnly = { meta: {}, flow: [], phases: [{ phase: '1. 작업전', rows: [{ task: 'LOTO', hazards: [pair()] }] }] };
    arrOnly.phases.__coverageIncomplete = true; arrOnly.phases.__coverageMissing = 1;
    const call = function (d) {
      const b = window.JSA.evalOutputBlocked(d);
      const inf = window.JSA.unresolvedEvalInfo(d);
      return { blocked: b.blocked, kind: b.kind, cov: inf.coverage.length, docLevel: inf.coverage.filter(function (x) { return x.docLevel; }).length };
    };
    return { partial: call(partial), full: call(full), held: call(held), emptied: call(emptied), reopenedPartial: call(reopenedPartial), reopenedFull: call(reopenedFull), staleCountOnly: call(staleCountOnly), trunc: call(trunc), complete: call(complete), arrOnly: call(arrOnly) };
  });
  ok(cov.partial.blocked === true && cov.partial.kind === 'coverage' && cov.partial.cov >= 1 && cov.partial.docLevel === 1, 'R8-COV-PARTIAL', '일부 복원(missing=2·restored=1, 행 표식 0) → 문서 커버리지 블록 유지(0건 아님)', cov.partial);
  ok(cov.full.blocked === false && cov.full.cov === 0, 'R8-COV-FULL', '모든 누락(1)이 복원 행으로 남아 확인됨 → 커버리지 해제', cov.full);
  ok(cov.held.blocked === true && cov.held.cov >= 1 && cov.held.kind === 'coverage', 'R8-COV-HELD', '복원 행이 아직 행 단위 HOLD → 커버리지 차단', cov.held);
  ok(cov.emptied.blocked === true && cov.emptied.docLevel === 1, 'R8-COV-EMPTIED', '비워진 복원 행은 확인된 복원으로 세지 않는다 → 문서 블록', cov.emptied);
  ok(cov.reopenedPartial.blocked === true && cov.reopenedPartial.docLevel === 1, 'R8-COV-REOPEN-PARTIAL', '저장·재열기(직렬화 왕복) 후에도 일부 복원 문서 블록 유지', cov.reopenedPartial);
  ok(cov.reopenedFull.blocked === false && cov.reopenedFull.cov === 0, 'R8-COV-REOPEN-FULL', '저장·재열기 후에도 모두 확인된 복원 문서는 해제 유지', cov.reopenedFull);
  ok(cov.staleCountOnly.blocked === true && cov.staleCountOnly.docLevel === 1, 'R8-COV-STALE-COUNT', '저장된 restored 집계만 남고 복원 행이 없으면 해제하지 않는다', cov.staleCountOnly);
  ok(cov.trunc.blocked === true && cov.trunc.cov >= 1, 'R8-COV-TRUNC', 'truncated 문서는 복원 확인과 무관하게 차단', cov.trunc);
  ok(cov.complete.blocked === false && cov.complete.cov === 0, 'R8-COV-COMPLETE', '완전한 문서(incomplete=false)는 오탐 없음', cov.complete);
  ok(cov.arrOnly.blocked === true && cov.arrOnly.docLevel === 1, 'R8-COV-ARRONLY', '배열 표식(__coverageIncomplete·__coverageMissing)만 있어도 문서 블록', cov.arrOnly);

  console.log('\n[5] 사람이 복원 행을 실제 확인(편집)하면 해제 · 다시 비우면 막힘 (실제 applyPairEval)');
  const flow = await page.evaluate(function () {
    const r = window.JSAEval.rules();
    const doc = { meta: {}, flow: [], phases: [{ phase: '1. 작업전', rows: [
      { task: 'LOTO', hazards: [{ hazard: '감전 위험', measure: '전원 차단', freq: '2', sev: '2', score: '4', grade: '보통', scoreSource: 'computed' }] },
      { task: '원본 항목 복원', hazards: [{ hazard: '질식', measure: '산소농도 측정', sourceOmitted: 's3', scoreSource: 'pending', evalIssue: 'source_omitted', evalPending: '확인 필요', reviewRequired: '1', defaulted: '1', defaultFields: 'freq,sev', freq: '2', sev: '2' }] }
    ] }], analysisMeta: { reverseCoverage: { sourceTotal: 3, covered: 2, missing: 1, restored: 1, incomplete: true, truncated: false } } };
    const covLen = function () { return window.JSA.unresolvedEvalInfo(doc).coverage.length; };
    const before = covLen();
    const p = doc.phases[0].rows[1].hazards[0];
    /* 사람이 빈도·강도를 확인·수정 → 기본값 출처 해제 + 재평가(edit) */
    p.freq = '1'; p.evalEdited = '1';
    window.JSAEval.confirmDefaultField(p, 'freq', r);
    window.JSAEval.applyPairEval(p, r, 'edit');
    p.sev = '2';
    window.JSAEval.confirmDefaultField(p, 'sev', r);
    window.JSAEval.applyPairEval(p, r, 'edit');
    const after = covLen();
    const afterBlocked = window.JSA.evalOutputBlocked(doc).blocked;
    const mid = { ss: p.scoreSource || '', iss: p.evalIssue || '', rr: p.reviewRequired || '', df: p.defaultFields || '', so: p.sourceOmitted || '' };
    /* 저장 후 다시 열어 편집한 행의 내용을 비운다 → 확인된 복원 행이 사라짐 */
    const reopened = JSON.parse(JSON.stringify(doc));
    const p2 = reopened.phases[0].rows[1].hazards[0];
    p2.hazard = ''; p2.measure = '';
    const reopenedBlank = window.JSA.unresolvedEvalInfo(reopened).coverage.length;
    return { before: before, after: after, afterBlocked: afterBlocked, mid: mid, reopenedBlank: reopenedBlank };
  });
  ok(flow.before >= 1 && flow.after === 0 && flow.afterBlocked === false && flow.mid.so === 's3', 'R8-COV-CONFIRM', '복원 행을 사람이 확인(기본값 해제+편집)하면 커버리지 해제(원본 누락 1건 모두 복원·확인)', flow);
  ok(flow.reopenedBlank >= 1, 'R8-COV-CONFIRM-BLANK', '확인했던 복원 행이 나중에 비워지면(저장·재열기 포함) 다시 문서 블록', flow.reopenedBlank);
  await page.screenshot({ path: path.join(SHOTS, 'r8-jsa-page.png') }).catch(function () {});
  ok(errors.length === 0, 'R8-CONSOLE-0', '콘솔 오류 0', errors.slice(0, 3));
  await ctx.close();
} catch (e) {
  fail++; console.log('FAIL  R8-EXC ' + ((e && e.stack) || e).toString().split('\n').slice(0, 3).join(' | '));
} finally { await browser.close(); server.close(); }
console.log('\n---\n' + pass + '/' + (pass + fail) + ' passed · uniqueIds=' + seen.size);
process.exit(fail ? 1 : 0);
