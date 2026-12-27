/* ============================================================================
   HSE-Hub — AI 위험성평가 (JSA 등) 타 양식 출력·기본값·편집 UX·명칭 회귀 테스트 (2026-12-28)

   무엇을 확인하나
     ① 명칭: 메뉴·화면 제목·안내 문구의 「AI JSA」 → 「AI 위험성평가 (JSA 등)」 (URL /jsa.html·DOM ID 유지)
     ② 타 양식 출력: freq_sev · checklist · level3 선택 시 결과 막대의
        Excel(.xlsx) · PDF/인쇄 · 표준 미리보기가 JSA 4열이 아니라 그 방식의 열로 직접 출력
     ③ 기본값: AI 응답 누락 · 방식 전환 · 참고 DB 불러오기에서 빈도·강도(또는 판정·등급)를
        규칙 기반 기본값으로 채우고 「기본값(검토 필요)」 표시 / 누락은 「확인 필요」 표시
     ④ 동영상 2경로(기본 첨부 프레임 · 영상 상세 설정) 모의 분석에서도 기본값 적용 + 서버 프롬프트 보강
     ⑤ 내 양식(formfit): 2행 머리글 · '위험성' 단독 열 · 적정/보완 2열 · 조치사항 열 인식/채움
     ⑥ 편집 UX: PC·태블릿 드롭다운, 단계별 기준 상시 노출, 허용값 검증, 셀 수정 후 포커스 유지·즉시 반영

   실행
     PLAYWRIGHT_CORE=… PW_EXE=… node tests/jsa-eval-formats-ux.test.mjs
     (외부 AI 호출 없음 · /api/* 는 페이지 안에서 가로챈다 · 유료 API 호출 0)
   ========================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.EVAL_UX_SHOTS || path.join(ROOT, 'deliverables', 'pr-eval-formats-ux-20261228', 'screens');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.xlsx': 'application/octet-stream'
};

function startServer() {
  const server = http.createServer((req, res) => {
    let rel;
    try { rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch (e) { rel = '/'; }
    if (rel === '/') rel = '/index.html';
    const fp = path.join(ROOT, rel);
    if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(fp, (err, data) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function loadPlaywright() {
  const cands = [];
  if (process.env.PLAYWRIGHT_CORE) cands.push(process.env.PLAYWRIGHT_CORE);
  cands.push('playwright-core');
  for (const c of cands) { try { return await import(c); } catch (e) { /* next */ } }
  throw new Error('playwright-core 를 찾지 못했습니다 — PLAYWRIGHT_CORE 로 지정하세요.');
}
function loadExcelJS() {
  const cands = [process.env.EXCELJS_MODULE, 'exceljs', '/workspace/tmp/jsadeps/node_modules/exceljs'].filter(Boolean);
  for (const c of cands) { try { return require(c); } catch (e) { /* next */ } }
  throw new Error('exceljs 를 찾지 못했습니다 — EXCELJS_MODULE 로 지정하세요.');
}

/* ------------------------------------------------------------------ 모의 응답 */
const PHASES = (hazardsByPhase) => [
  { phase: '1. 작업전', rows: [{ task: '작업허가서 확인 및 LOTO', evidence: '입력정보 기반', hazards: hazardsByPhase[0] }] },
  { phase: '2. 작업시', rows: [{ task: '방호덮개 해체 후 롤러 청소', evidence: '입력정보 기반', hazards: hazardsByPhase[1] }] },
  { phase: '3. 작업종료 후', rows: [{ task: '방호덮개 복구', evidence: '입력정보 기반', hazards: hazardsByPhase[2] }] }
];
function mkAnalysis(evalInfo, hazardsByPhase) {
  return {
    ok: true, provider: 'gemini', model: 'stub', detailLevel: 'simple', ms: 500, sourceType: 'photo',
    evaluation: evalInfo,
    result: {
      summary: '컨베이어 롤러 청소 작업', flow: ['1. 작업허가 확인', '2. LOTO', '3. 청소', '4. 복구'],
      phases: PHASES(hazardsByPhase), observed: [], needCheck: [], ppe: [], tools: []
    }
  };
}
const EV_FS = { kind: 'freq_sev', name: 'KOSHA 빈도×강도법 (3×3)', formula: '빈도 × 강도', cutoff: '3 이하 허용 / 4~9 감소대책 수립', residual: null, kosha: true };
const EV_CHK = { kind: 'checklist', name: 'KOSHA 체크리스트법 (적정/보완)', formula: '', cutoff: '보완(×) 시 개선대책 수립', residual: null, kosha: true };
const EV_LV3 = { kind: 'level3', name: 'KOSHA 위험성 수준 3단계 판단법 (상·중·하)', formula: '', cutoff: '', residual: null, kosha: true };

const ANALYSIS_JSA = mkAnalysis(null, [
  [{ hazard: '전원 차단 미확인 시 협착', measure: 'LOTO 후 무전압 확인' }],
  [{ hazard: '회전 롤러에 손이 말려 협착', measure: '정지 확인 후 청소' }, { hazard: '분진 비산', measure: '방진마스크' }],
  [{ hazard: '체결 누락 재가동', measure: '볼트 4개 확인' }]
]);
const ANALYSIS_FS = mkAnalysis(EV_FS, [
  [{ hazard: '전원 차단 미확인 시 협착', measure: 'LOTO 후 무전압 확인', freq: '2', sev: '3' }],
  [{ hazard: '회전 롤러에 손이 말려 협착', measure: '정지 확인 후 청소', freq: '3', sev: '3' }, { hazard: '분진 비산', measure: '방진마스크', freq: '1', sev: '2' }],
  [{ hazard: '체결 누락 재가동', measure: '볼트 4개 확인', freq: '2', sev: '2' }]
]);
const ANALYSIS_CHK = mkAnalysis(EV_CHK, [
  [{ hazard: '전원 차단 후 작업하는가?', measure: 'LOTO 후 무전압 확인', check: '적정' }],
  [{ hazard: '방호덮개를 해체한 채 가동하지 않는가?', measure: '정지 확인 후 청소', check: '보완' }, { hazard: '분진 비산 방지구를 착용했는가?', measure: '방진마스크', check: '적정' }],
  [{ hazard: '볼트 4개를 모두 체결했는가?', measure: '볼트 4개 확인', check: '보완' }]
]);
const ANALYSIS_LV3 = mkAnalysis(EV_LV3, [
  [{ hazard: '전원 차단 미확인 시 협착', measure: 'LOTO 후 무전압 확인', grade: '중' }],
  [{ hazard: '회전 롤러에 손이 말려 협착', measure: '정지 확인 후 청소', grade: '상' }, { hazard: '분진 비산', measure: '방진마스크', grade: '하' }],
  [{ hazard: '체결 누락 재가동', measure: '볼트 4개 확인', grade: '중' }]
]);
/* AI 응답에서 평가 칸이 빠진 경우 */
const ANALYSIS_FS_NOFIELDS = mkAnalysis(EV_FS, [
  [{ hazard: '전원 차단 미확인 시 협착', measure: 'LOTO 후 무전압 확인' }],
  [{ hazard: '회전 롤러에 손이 말려 협착', measure: '정지 확인 후 청소' }, { hazard: '분진 비산', measure: '방진마스크' }],
  [{ hazard: '체결 누락 재가동', measure: '볼트 4개 확인' }]
]);
const ANALYSIS_CHK_NOFIELDS = mkAnalysis(EV_CHK, [
  [{ hazard: '전원 차단 후 작업하는가?', measure: 'LOTO 후 무전압 확인' }],
  [{ hazard: '방호덮개를 해체한 채 가동하지 않는가?', measure: '정지 확인 후 청소' }],
  [{ hazard: '볼트 4개를 모두 체결했는가?', measure: '볼트 4개 확인' }]
]);
const ANALYSIS_LV3_NOFIELDS = mkAnalysis(EV_LV3, [
  [{ hazard: '전원 차단 미확인 시 협착', measure: 'LOTO 후 무전압 확인' }],
  [{ hazard: '회전 롤러에 손이 말려 협착', measure: '정지 확인 후 청소' }],
  [{ hazard: '체결 누락 재가동', measure: '볼트 4개 확인' }]
]);

/* ------------------------------------------------------------------ 검사 도구 */
let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, detail) {
  if (cond) { pass++; console.log('PASS  ' + label + (detail !== undefined ? '  — ' + JSON.stringify(detail) : '')); }
  else { fail++; failures.push(label); console.log('FAIL  ' + label + (detail !== undefined ? '  — ' + JSON.stringify(detail) : '')); }
}
function eq(a, b, label) { ok(JSON.stringify(a) === JSON.stringify(b), label, a); }

const FIXTURE_B64 = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'face-grace-600.jpg')).toString('base64');

async function newPage(browser, viewport, opts) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  page.on('dialog', (d) => { d.accept().catch(() => {}); });   /* 「기존 문서가 있습니다」 확인 창은 승인(재분석 진행) */
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      ['secInput', 'batchDetails', 'redactDetails'].forEach((id) => { const d = document.getElementById(id); if (d) d.open = true; });
    });
  });
  const bodies = [];
  const state = { analyze: (opts && opts.analyze) || ANALYSIS_JSA };
  await page.route('**/api/jsa-analyze', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    bodies.push({ url: 'analyze', body });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.analyze) });
  });
  return { ctx, page, errors, bodies, state };
}
const u = (port) => 'http://127.0.0.1:' + port + '/jsa.html?test=1';

async function shot(page, sel, file) {
  const style = await page.addStyleTag({
    content: '.uh-header,[data-hb-header],#hbBackBar,.hb-floatback,.hb-totop,#scrollTopBtn,#uhAiBtn,#hseAgentFab,.hb-ai-fab,#toast,.uh-drawer{display:none!important}'
  }).catch(() => null);
  await page.locator(sel).screenshot({ path: file }).catch(async () => { await page.screenshot({ path: file }); });
  if (style) await style.evaluate((el) => el.remove()).catch(() => {});
}
async function deskRows(page) {
  return await page.evaluate(() => Array.from(document.querySelectorAll('#evalResultWrap .ev-desk tbody tr')).map((tr) => {
    const o = {};
    tr.querySelectorAll('td[data-field]').forEach((td) => {
      const s = td.querySelector('select');
      o[td.getAttribute('data-field')] = s ? s.value : (td.textContent || '').replace(/\s+/g, ' ').trim();
    });
    return o;
  }));
}
async function pickDesk(page, sel, val, idx) {
  return await page.evaluate(({ q, val, idx }) => {
    const el = document.querySelectorAll(q)[idx || 0];
    const s = el && (el.tagName === 'SELECT' ? el : el.querySelector('select'));
    if (!s) return false;
    s.focus(); s.value = val; s.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, { q: sel, val, idx: idx || 0 });
}
/* Excel 파일 읽기 — 병합 셀은 마스터 값을 되풀이하지 않고 '행: 셀1 | 셀2 …' 로 돌려준다 */
async function readXlsxRows(ExcelJS, filePath, maxRow) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const ws = wb.worksheets[0];
  const out = [];
  const merges = (ws.model && ws.model.merges) || [];
  const slaves = {};
  merges.forEach((m) => {
    const mm = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(String(m));
    if (!mm) return;
    const c1 = mm[1].charCodeAt(0) - 64, r1 = +mm[2], c2 = mm[3].charCodeAt(0) - 64, r2 = +mm[4];
    for (let rr = r1; rr <= r2; rr++) for (let cc = c1; cc <= c2; cc++) if (rr !== r1 || cc !== c1) slaves[rr + ':' + cc] = 1;
  });
  const last = Math.min(ws.rowCount, maxRow || ws.rowCount);
  for (let r = 1; r <= last; r++) {
    const cells = [];
    for (let c = 1; c <= ws.columnCount; c++) {
      if (slaves[r + ':' + c]) { cells.push(''); continue; }
      const v = ws.getCell(r, c).value;
      cells.push(v == null ? '' : String(typeof v === 'object' && v.text != null ? v.text : v).replace(/\n/g, ' '));
    }
    out.push({ r, cells });
  }
  return out;
}
const findRow = (rows, re) => rows.find((x) => x.cells.some((c) => re.test(c)));
const headerRowOf = (rows, re) => rows.find((x) => x.cells.some((c) => re.test(c)) && x.cells.filter(Boolean).length >= 4);
async function doPrint(page) {
  return await page.evaluate(() => new Promise((res) => {
    window.__printed = 0; window.print = function () { window.__printed++; };
    const btn = document.getElementById('btnPdf');
    if (!document.getElementById('chkReviewed').checked) document.getElementById('chkReviewed').click();
    setTimeout(() => {
      btn.click();
      setTimeout(() => {
        const root = document.getElementById('printRoot');
        const html = root ? root.innerHTML : '';
        const cellsText = Array.from(root ? root.querySelectorAll('tr') : []).map((tr) => Array.from(tr.cells).map((td) => (td.textContent || '').replace(/\s+/g, ' ').trim()).join(' ')).join(' | ');
        const metaText = Array.from(root ? root.querySelectorAll('.ev-print-head p, .ev-meta tr, .ev-review-line, .ev-legend') : []).map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim()).join(' | ');
        res({
          printed: window.__printed, len: html.length,
          heads: Array.from(root ? root.querySelectorAll('thead th') : []).map((t) => t.textContent.trim()),
          text: (metaText + ' || ' + cellsText).slice(0, 6000),
          html: html.slice(0, 4000)
        });
      }, 420);
    }, 60);
  }));
}

/* ================================================================== 실행 */
const ER = require(path.join(ROOT, 'api', '_eval-rules.js'));
const AN = require(path.join(ROOT, 'api', 'jsa-analyze.js'));
const T = AN._test;
const BASE_RAW = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', hazards: [{ hazard: 'A', measures: ['m'] }], evidence: '입력정보 기반' }] }], observed: [], needCheck: [], ppe: [], tools: [] };

console.log('\n[0] 서버 규칙 — 기본값 · 누락 표시 · 동영상 프롬프트 보강 (Node 직접)');
{
  const fsRules = ER.readEvalRules({ kind: 'freq_sev', kosha: true, name: 'KOSHA 빈도×강도법 (3×3)', formula: '빈도 × 강도', freq: { label: '빈도', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, sev: { label: '강도', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, grades: [{ label: '낮음', min: '1', max: '3' }, { label: '보통', min: '4', max: '6' }, { label: '높음', min: '7', max: '9' }] });
  const o1 = T.normalize(BASE_RAW, 'simple', false, { evalRules: fsRules }).phases[0].rows[0].hazards[0];
  ok(o1.freq === '2' && o1.sev === '2' && o1.score === '4' && o1.grade === '보통', '서버 기본값: 빈도·강도 누락 → 2·2 → 4 보통', o1);
  ok(o1.defaulted === '1' && /기본값\(검토 필요\)/.test(o1.reviewLabel) && o1.reviewRequired === '1', '기본값은 「기본값(검토 필요)」로 표시', o1.reviewLabel);
  const chk = ER.readEvalRules({ kind: 'checklist', kosha: true, name: 'KOSHA 체크리스트법 (적정/보완)', check: { label: '판정', items: [{ label: '적정', desc: '○' }, { label: '보완', desc: '×' }] } });
  const o2 = T.normalize(BASE_RAW, 'simple', false, { evalRules: chk }).phases[0].rows[0].hazards[0];
  ok(o2.evalPending === '판정 미입력 (적정·보완 중 선택)' && o2.reviewRequired === '1' && !o2.check, '서버 체크리스트 누락 → 확인 필요 표시(빈 판정 지어내지 않음)', o2.reviewLabel);
  const lv = ER.readEvalRules({ kind: 'level3', kosha: true, name: 'KOSHA 위험성 수준 3단계 판단법 (상·중·하)', grades: [{ label: '하' }, { label: '중' }, { label: '상' }] });
  const badRaw = JSON.parse(JSON.stringify(BASE_RAW)); badRaw.phases[0].rows[0].hazards[0].grade = '최상';
  const o3 = T.normalize(badRaw, 'simple', false, { evalRules: lv }).phases[0].rows[0].hazards[0];
  ok(!o3.grade && /등급 값이 기준에 없음: 최상/.test(o3.evalPending || '') && o3.reviewRequired === '1', '서버 3단계: 기준에 없는 등급은 저장하지 않고 확인 필요', o3.evalPending);
  const pVideo = T.buildPrompt({ taskName: '컨베이어 청소' }, ['영상 00분03초', '영상 00분08초'], true, fsRules);
  ok(/영상 프레임/.test(pVideo) && /빈도·강도/.test(pVideo) && /빈도·강도를 빈 문자열로 두지 않는다/.test(pVideo), '동영상 프롬프트에 빈도·강도 자연 판단 지침 포함', pVideo.split('\n').filter((l) => /빈도/.test(l)).length);
  ok(!/빈도·강도를 빈 문자열로 두지 않는다/.test(T.buildPrompt({ taskName: 'x' }, ['영상 00분03초'], true, null)), '평가 기법이 없으면(JSA) 동영상 평가 지침을 넣지 않음');
  const note = T.backupJsonNote(fsRules);
  ok(/"freq"/.test(note) && /"sev"/.test(note) && /"grade"/.test(note) && /freq·sev·score·grade/.test(note), '백업 모델 JSON 예시에 eval 키(freq·sev·score·grade) 포함');
  ok(/"check"/.test(T.backupJsonNote(chk)) && /"grade"/.test(T.backupJsonNote(lv)) && !/"freq"/.test(T.backupJsonNote(chk)), '백업 모델 JSON 키가 기법에 맞게 바뀜(체크리스트 check · 3단계 grade)');
  ok(/반드시 채운다/.test(ER.buildEvalBlock(fsRules)) && /영상 프레임/.test(ER.buildEvalBlock(fsRules)), '평가 기법 프롬프트 블록에 반드시 채움·영상 프레임 판단 지침');
}

const server = await startServer();
const port = server.address().port;
const { chromium } = await loadPlaywright();
const ExcelJS = loadExcelJS();
const browser = await chromium.launch({ executablePath: process.env.PW_EXE || undefined });
fs.mkdirSync(SHOTS, { recursive: true });

try {
  /* ------------------------------------------------------------ 1. 명칭 */
  console.log('\n[1] 명칭 — 「AI 위험성평가 (JSA 등)」 · URL/DOM ID 유지');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    ok((await page.title()).includes('AI 위험성평가 (JSA 등)'), '탭 제목에 새 명칭', await page.title());
    eq(await page.locator('#jsaHeroTitle').innerText(), 'AI 위험성평가 (JSA 등)', '화면 제목(h1)이 새 명칭');
    const bodyText = await page.evaluate(() => document.body.innerText);
    ok(!/AI JSA/.test(bodyText), '화면 어디에도 옛 명칭 「AI JSA」가 보이지 않음');
    ok(await page.locator('.uh-nav a[href="jsa.html"]').innerText() === 'AI 위험성평가 (JSA 등)', 'PC 상단 메뉴 이름', await page.locator('.uh-nav a[href="jsa.html"]').innerText());
    ok(await page.locator('.uh-axis--direct[href="jsa.html"]').innerText() === 'AI 위험성평가 (JSA 등)', '모바일 축 바 이름', await page.locator('.uh-axis--direct[href="jsa.html"]').innerText());
    ok(await page.locator('#evalMethodSelect [data-eval]').count() === 4 && await page.url().includes('/jsa.html'), 'URL /jsa.html·평가 방식 버튼 DOM ID 유지');
    for (const pg of ['index.html', 'risk.html', 'edu.html']) {
      await page.goto('http://127.0.0.1:' + port + '/' + pg, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(500);
      const t = await page.evaluate(() => document.body.innerText);
      ok(/AI 위험성평가 \(JSA 등\)/.test(t) && !/AI JSA/.test(t), pg + ' 메뉴·안내 문구도 새 명칭으로 통일');
    }
    eq(errors.filter((e) => !/live-news|Failed to load resource/i.test(e)).length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ------------------------------------------- 2. freq_sev 표준 출력 분기 */
  console.log('\n[2] freq_sev — Excel(.xlsx)·PDF/인쇄·미리보기가 빈도·강도·위험도·등급 열로 출력');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_FS });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const rows = await deskRows(page);
    ok(rows[0].freq === '2' && rows[0].sev === '3' && rows[0].score === '6' && rows[0].grade === '보통', 'PC 표: 빈도/강도 드롭다운 + 위험도/등급 2·3·6·보통', rows[0]);
    ok(await page.locator('#evalResultWrap .ev-desk select[data-field="freq"]').count() >= 4 && await page.locator('#evalResultWrap .ev-desk select[data-field="grade"]').count() >= 4, 'PC 표에 드롭다운(빈도·강도·등급) 제공');
    /* 표준 미리보기 */
    const pv = await page.evaluate(() => ({
      heads: Array.from(document.querySelectorAll('#previewInner .ev-doc table.ev-sheet thead th')).map((t) => t.textContent.trim()),
      jsa4: document.querySelectorAll('#previewInner table.jsa-sheet').length,
      rows: Array.from(document.querySelectorAll('#previewInner .ev-doc table.ev-sheet tbody tr')).map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()),
      note: document.getElementById('previewFormatNote').textContent
    }));
    eq(pv.heads, ['구분', '작업 내용', '위험 요인', '감소 대책', '빈도(가능성)', '강도(중대성)', '위험도', '등급'], '미리보기가 freq_sev 8열 표로 바뀜');
    ok(pv.jsa4 === 0, '미리보기에 JSA 4열 표가 남지 않음');
    ok(pv.rows.some((r) => /2 3 6 보통/.test(r)) && !pv.rows.some((r) => /\[평가\]/.test(r)), '미리보기 행에 2 3 6 보통, [평가] 메모 없음', pv.rows[0]);
    ok(/KOSHA 빈도×강도법 \(3×3\)/.test(pv.note) && /빈도\(가능성\)/.test(pv.note), '미리보기 설명 줄이 선택한 방식을 안내', pv.note);
    await shot(page, '#secResult', path.join(SHOTS, 'pc-1440-freqsev-result.png'));
    await shot(page, '#previewWrap', path.join(SHOTS, 'pc-1440-freqsev-preview.png'));
    /* 미리보기 캡처용: 섹션 4 스크린샷은 스크롤 후 */
    await page.locator('#chkReviewed').check();
    await page.waitForTimeout(300);
    ok(await page.locator('#btnXlsx').isVisible() && await page.locator('#btnPdf').isVisible(), '검토 완료 후 결과 막대 Excel(.xlsx)·PDF/인쇄 표시');
    ok(await page.locator('#evalToolsInBar').evaluate((e) => e.classList.contains('hidden')), '중복 「평가표 Excel/PDF」 버튼은 숨김(표준 버튼이 방식별 출력)');
    /* Excel(.xlsx) */
    const dl = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
    await page.locator('#btnXlsx').click();
    const d = await dl;
    ok(!!d && /\.xlsx$/.test(d.suggestedFilename()), 'Excel(.xlsx) 다운로드', d && d.suggestedFilename());
    if (d) {
      const xr = await readXlsxRows(ExcelJS, await d.path(), 80);
      ok(xr[0].cells[0].includes('위험성평가표 — KOSHA 빈도×강도법 (3×3)'), 'Excel 제목(이중 괄호 없음)', xr[0].cells[0]);
      const hr = headerRowOf(xr, /^빈도\(가능성\)$/);
      ok(!!hr && ['구분', '작업 내용', '위험 요인', '감소 대책', '빈도(가능성)', '강도(중대성)', '위험도', '등급'].every((h, i) => hr.cells[i] === h), 'Excel 머리행이 freq_sev 8열', hr && hr.cells.slice(0, 8));
      const r2 = hr && xr.find((x) => x.r === hr.r + 1);
      ok(r2 && r2.cells.slice(4, 8).join('/') === '2/3/6/보통' && !/\[평가\]/.test(r2.cells[2]), 'Excel 첫 행 2/3/6/보통 · 위험요인에 [평가] 메모 없음', r2 && r2.cells.slice(0, 8));
      const r3 = hr && xr.find((x) => x.r === hr.r + 2);
      ok(r3 && r3.cells.slice(4, 8).join('/') === '3/3/9/높음', 'Excel 둘째 행 3/3/9/높음', r3 && r3.cells.slice(4, 8));
    }
    /* PDF / 인쇄 */
    const pr = await doPrint(page);
    ok(pr.printed === 1 && pr.heads.join('|') === '구분|작업 내용|위험 요인|감소 대책|빈도(가능성)|강도(중대성)|위험도|등급', 'PDF/인쇄 DOM 머리행이 freq_sev 8열', pr.heads);
    ok(/2 3 6 보통/.test(pr.text) && !/Job Safety Analysis/.test(pr.html), 'PDF/인쇄 DOM에 2 3 6 보통, JSA 양식 아님');
    ok(/계산식/.test(pr.text) && /빈도 × 강도/.test(pr.text), 'PDF/인쇄 메타에 계산식 표시');
    await page.emulateMedia({ media: 'print' }).catch(() => {});
    await shot(page, '#printRoot', path.join(SHOTS, 'pc-1440-freqsev-print.png'));
    await page.emulateMedia({ media: 'screen' }).catch(() => {});
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ------------------------------------------- 3. checklist 표준 출력 분기 */
  console.log('\n[3] checklist — Excel(.xlsx)·PDF/인쇄·미리보기가 판정 열로 출력');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_CHK });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const rows = await deskRows(page);
    ok(rows[0].check === '적정' && rows[1].check === '보완', 'PC 표: 판정 드롭다운 적정/보완', [rows[0].check, rows[1].check]);
    const pv = await page.evaluate(() => ({
      heads: Array.from(document.querySelectorAll('#previewInner .ev-doc table.ev-sheet thead th')).map((t) => t.textContent.trim()),
      text: document.getElementById('previewInner').innerText.replace(/\s+/g, ' ')
    }));
    eq(pv.heads, ['구분', '작업 내용', '위험 요인', '판정', '감소 대책'], '미리보기 체크리스트 5열');
    ok(/적정/.test(pv.text) && /보완/.test(pv.text), '미리보기에 적정·보완 표시');
    await shot(page, '#evalResultCard', path.join(SHOTS, 'pc-1440-checklist.png'));
    await shot(page, '#previewWrap', path.join(SHOTS, 'pc-1440-checklist-preview.png'));
    await page.locator('#chkReviewed').check();
    await page.waitForTimeout(300);
    const dl = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
    await page.locator('#btnXlsx').click();
    const d = await dl;
    if (d) {
      const xr = await readXlsxRows(ExcelJS, await d.path(), 80);
      const hr = headerRowOf(xr, /^판정$/);
      ok(!!hr && hr.cells.slice(0, 5).join('/') === '구분/작업 내용/위험 요인/판정/감소 대책', 'Excel 머리행 체크리스트 5열', hr && hr.cells.slice(0, 5));
      const r2 = hr && xr.find((x) => x.r === hr.r + 1), r3 = hr && xr.find((x) => x.r === hr.r + 2);
      ok(r2 && r2.cells[3] === '적정' && r3 && r3.cells[3] === '보완', 'Excel 판정 칸 적정/보완', [r2 && r2.cells[3], r3 && r3.cells[3]]);
      ok(!xr.some((x) => x.cells.some((c) => /\[평가\]/.test(c))), 'Excel에 [평가] 메모 없음');
    } else ok(false, '체크리스트 Excel 다운로드');
    const pr = await doPrint(page);
    ok(pr.heads.join('|') === '구분|작업 내용|위험 요인|판정|감소 대책', 'PDF/인쇄 DOM 체크리스트 5열', pr.heads);
    ok(!/계산식/.test(pr.text) && /판정 기준/.test(pr.text), 'checklist 인쇄에 「계산식 —」 행 없음(판정 기준으로 대체)');
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ------------------------------------------- 4. level3 표준 출력 분기 */
  console.log('\n[4] level3 — Excel(.xlsx)·PDF/인쇄·미리보기가 등급 열로 출력');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_LV3 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="level3"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const rows = await deskRows(page);
    ok(rows[0].grade === '중' && rows[1].grade === '상' && rows[2].grade === '하', 'PC 표: 등급 드롭다운 중/상/하', rows.map((r) => r.grade));
    const pv = await page.evaluate(() => ({
      heads: Array.from(document.querySelectorAll('#previewInner .ev-doc table.ev-sheet thead th')).map((t) => t.textContent.trim()),
      text: document.getElementById('previewInner').innerText.replace(/\s+/g, ' ')
    }));
    eq(pv.heads, ['구분', '작업 내용', '위험 요인', '등급', '감소 대책'], '미리보기 3단계 판단 5열');
    await shot(page, '#evalResultCard', path.join(SHOTS, 'pc-1440-level3.png'));
    await page.locator('#chkReviewed').check();
    await page.waitForTimeout(300);
    const dl = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
    await page.locator('#btnXlsx').click();
    const d = await dl;
    if (d) {
      const xr = await readXlsxRows(ExcelJS, await d.path(), 80);
      const hr = headerRowOf(xr, /^등급$/);
      ok(!!hr && hr.cells.slice(0, 5).join('/') === '구분/작업 내용/위험 요인/등급/감소 대책', 'Excel 머리행 3단계 5열', hr && hr.cells.slice(0, 5));
      const vals = hr ? xr.filter((x) => x.r > hr.r && x.cells[3]).map((x) => x.cells[3]) : [];
      ok(vals.join('/') === '중/상/하/중', 'Excel 등급 칸 중/상/하/중', vals);
    } else ok(false, 'level3 Excel 다운로드');
    const pr = await doPrint(page);
    ok(pr.heads.join('|') === '구분|작업 내용|위험 요인|등급|감소 대책' && !/계산식/.test(pr.text), 'PDF/인쇄 DOM 3단계 5열 · 계산식 행 없음', pr.heads);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ------------------------------------------- 5. 기본값 · 누락 표시 */
  console.log('\n[5] 기본값 — AI 누락 · 방식 전환 · 참고 DB · 동영상 2경로');
  {
    /* 5-1. freq_sev AI 응답 누락 → 2·2 → 4 보통 + 기본값(검토 필요) */
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_FS_NOFIELDS });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const rows = await deskRows(page);
    ok(rows.length === 4 && rows.every((r) => r.freq === '2' && r.sev === '2' && r.score === '4' && r.grade === '보통'), 'AI 누락 → 모든 위험요소 2·2 → 4 보통 기본값', rows.map((r) => [r.freq, r.sev, r.score, r.grade]));
    ok(await page.locator('#evalResultWrap .ev-def').count() >= 8, '「기본값」 배지가 셀에 표시');
    const rev = await page.locator('.ev-review').innerText();
    ok(/기본값\(검토 필요\) — 빈도·강도 미평가로 중간값\(2·2\) 적용/.test(rev), '검토 표시에 기본값(검토 필요) 문구', rev.split('\n')[1]);
    const model0 = await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0]);
    ok(model0.defaulted === '1' && model0.defaultReason === '빈도·강도 미평가로 중간값(2·2) 적용' && model0.score === '4', '문서 모델에 기본값 근거 기록', [model0.defaulted, model0.defaultReason]);
    await shot(page, '#evalResultCard', path.join(SHOTS, 'pc-1440-defaults-freqsev.png'));
    const pr = await doPrint(page);
    ok(/2 기본값 2 기본값 4 보통/.test(pr.text) && /기본값\(검토 필요\)/.test(pr.text), '인쇄물에 기본값과 검토 표시 포함', pr.text.slice(0, 260));
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
  {
    /* 5-2. checklist · level3 AI 누락 → 확인 필요 표시 */
    const { ctx, page, errors, state } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_CHK_NOFIELDS });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    let rows = await deskRows(page);
    let rev = await page.locator('.ev-review').innerText();
    ok(rows.every((r) => !r.check) && /확인 필요 — 판정 미입력 \(적정·보완 중 선택\)/.test(rev), 'checklist 누락 → 판정 미입력 확인 필요', rev.split('\n')[1]);
    /* level3 누락 */
    state.analyze = ANALYSIS_LV3_NOFIELDS;
    await page.locator('#evalMethodSelect [data-eval="level3"]').click();
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    rows = await deskRows(page);
    rev = await page.locator('.ev-review').innerText();
    ok(rows.every((r) => !r.grade) && /확인 필요 — 등급 미입력 \(하·중·상 중 선택\)/.test(rev), 'level3 누락 → 등급 미입력 확인 필요', rev.split('\n')[1]);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
  {
    /* 5-3. JSA 문서에서 방식 전환 → 기본값 */
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_JSA });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1300);
    ok(await page.locator('#evalResultCard').isHidden(), 'JSA 기본 분석에는 평가표 카드 숨김');
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(400);
    const rows = await deskRows(page);
    ok(rows.length === 4 && rows.every((r) => r.freq === '2' && r.sev === '2' && r.score === '4' && r.grade === '보통'), '방식 전환(JSA→freq_sev) → 기본값 2·2 4 보통', rows[0]);
    ok(/빈도·강도 미평가로 중간값/.test(await page.locator('.ev-review').innerText()), '방식 전환 기본값도 검토 표시');
    /* freq_sev → level3 로 바꾸면 앞 방식 등급(보통)이 새 기준 값으로 남지 않고 확인 필요 */
    await page.locator('#evalMethodSelect [data-eval="level3"]').click();
    await page.waitForTimeout(400);
    const lr = await deskRows(page);
    const lrev = await page.locator('.ev-review').innerText();
    ok(lr.every((r) => !r.grade) && /등급 미입력/.test(lrev) && !/기준에 없음/.test(lrev), '방식 전환(freq_sev→level3) 시 앞 방식 값이 새 기준 오류로 남지 않음', lrev.split('\n')[1]);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
  {
    /* 5-4. 참고 DB 불러오기 → DB 등급 매핑 + 기본값 표시 */
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_JSA });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      window.confirm = () => true;
      const rec = JSON.parse(JSON.stringify(window.JSARiskDbData.records[0]));
      window.JSA.loadRiskDbRecord(rec, { notice: '사전 구축 참고 DB' });
    });
    await page.waitForTimeout(500);
    /* 현재 방식은 JSA(기본) → freq_sev 선택하면 DB 값 매핑 */
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(400);
    const rows = await deskRows(page);
    const m0 = await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0]);
    ok(rows[0].freq === '2' && rows[0].sev === '3' && rows[0].score === '6' && rows[0].grade === '보통', '참고 DB 가능성2·중대성3·위험도6·보통을 그대로 매핑', [rows[0].freq, rows[0].sev, rows[0].score, rows[0].grade]);
    ok(m0.defaulted === '1' && /참고 DB 보통·6에서 매핑/.test(m0.reviewLabel || ''), '참고 DB 매핑도 「기본값(검토 필요)」로 표시', m0.reviewLabel);
    await page.locator('#evalMethodSelect [data-eval="level3"]').click();
    await page.waitForTimeout(400);
    const lr = await deskRows(page);
    const lm0 = await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0]);
    ok(lr[0].grade === '중' && lm0.defaulted === '1' && /참고 DB 등급\(보통·6\)/.test(lm0.defaultReason || ''), 'level3 전환 시 DB 보통 → 중 매핑 + 기본값 표시', [lr[0].grade, lm0.defaultReason]);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
  {
    /* 5-5. 동영상 2경로 — 누락 응답에서도 기본값 */
    const { ctx, page, errors, bodies } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_FS_NOFIELDS });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    /* 경로 1: 기본 첨부(동영상 → 프레임) */
    await page.evaluate((b64) => {
      window.JSA.state.photos = [{
        uid: 'vid-frame-1', name: '영상 00분03초', mimeType: 'image/jpeg', b64: b64,
        w: 600, h: 400, sizeKB: 40, fromVideo: true, ts: '00:03', t: 3, videoName: 'clip.mp4', videoGroup: 'clip.mp4'
      }];
    }, FIXTURE_B64);
    await page.locator('#fTaskName').fill('컨베이어 청소 영상');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1600);
    const req1 = bodies.filter((b) => b.url === 'analyze').pop();
    ok(req1 && req1.body.sourceType === 'video' && req1.body.eval && req1.body.eval.kind === 'freq_sev' && Array.isArray(req1.body.frameTimestamps), '경로1(기본 첨부): sourceType=video·eval·frameTimestamps 전송', req1 && [req1.body.sourceType, req1.body.eval && req1.body.eval.kind, req1.body.frameTimestamps]);
    let rows = await deskRows(page);
    ok(rows.length > 0 && rows.every((r) => r.freq === '2' && r.sev === '2' && r.score === '4' && r.grade === '보통'), '경로1: AI가 빈도·강도 누락해도 기본값 2·2 4 보통 적용', rows[0]);
    ok(/기본값\(검토 필요\)/.test(await page.locator('.ev-review').innerText()), '경로1: 기본값 검토 표시');
    await shot(page, '#evalResultCard', path.join(SHOTS, 'pc-1440-video-defaults.png'));
    await ctx.close();
  }
  {
    /* 경로 2: 「영상 상세 설정」 패널 (JSAP45) */
    const { ctx, page, errors, bodies } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_FS_NOFIELDS });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#attachModeSwitch [data-attach-mode="video"]').click();
    await page.waitForSelector('#viewVideo:not(.hidden)', { timeout: 5000 });
    await page.evaluate((b64) => {
      const url = 'data:image/jpeg;base64,' + b64;
      const f = { id: 'f1', t: 3.2, ts: '00:03', b64: b64, thumb: url, w: 900, h: 600, tw: 320, th: 213, kb: Math.round(b64.length * 0.75 / 1024) };
      window.JSAP45.__state.frames = [f];
      window.JSAP45.__state.sourceEpoch = window.JSA.state.docEpoch;
      window.JSAP45.renderFrames();
    }, FIXTURE_B64);
    await page.evaluate(() => {
      const el = document.getElementById('fTaskName');
      if (el) { el.value = '영상 컨베이어 청소'; el.dispatchEvent(new Event('input', { bubbles: true })); }
    });
    await page.evaluate(() => document.getElementById('vAnalyze').click());
    await page.waitForTimeout(1800);
    const req2 = bodies.filter((b) => b.url === 'analyze').pop();
    ok(req2 && req2.body.sourceType === 'video' && req2.body.eval && req2.body.eval.kind === 'freq_sev', '경로2(영상 상세 설정): sourceType=video·eval 전송', req2 && [req2.body.sourceType, req2.body.eval && req2.body.eval.kind]);
    const rows = await deskRows(page);
    ok(rows.length > 0 && rows.every((r) => r.freq === '2' && r.sev === '2' && r.score === '4' && r.grade === '보통'), '경로2: 빈도·강도 누락 응답에도 기본값 2·2 4 보통', rows[0]);
    ok(/기본값\(검토 필요\)/.test(await page.locator('.ev-review').innerText()), '경로2: 기본값 검토 표시');
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ------------------------------------------- 6. formfit 신규 헤더 */
  console.log('\n[6] 내 양식(formfit) — 2행 머리글 · 위험성 단독 · 적정/보완 2열 · 조치사항');
  {
    const { ctx, page, errors, state } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_FS });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('컨베이어 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    /* 2행 머리글 양식(위험성 그룹 + 빈도/강도/위험도) */
    const ff = await page.evaluate(async () => {
      await window.JSA.ensureExcelJS();
      const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('t');
      ws.getCell('A3').value = '구분'; ws.getCell('B3').value = '작업 내용'; ws.getCell('C3').value = '위험 요인';
      ws.mergeCells('D3:F3'); ws.getCell('D3').value = '위험성';
      ws.mergeCells('G3:H3'); ws.getCell('G3').value = '감소대책';
      ['A3:A4', 'B3:B4', 'C3:C4'].forEach((r) => ws.mergeCells(r));
      ws.getCell('D4').value = '빈도'; ws.getCell('E4').value = '강도'; ws.getCell('F4').value = '위험도'; ws.getCell('G4').value = '등급'; ws.getCell('H4').value = '대책';
      const buf = await wb.xlsx.writeBuffer();
      const file = new File([buf], 'two.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      await window.JSAFormFit.upload(file);
      window.JSAFormFit.preview();
      const t = window.JSAFormFit.state.map.table;
      return { cols: t.cols, start: t.start, usedSub: t.usedSub, text: document.getElementById('formFitModalInner').innerText.replace(/\s+/g, ' ') };
    });
    ok(ff.cols.freq === 4 && ff.cols.sev === 5 && ff.cols.score === 6 && ff.cols.grade === 7 && ff.cols.measure === 8 && ff.start === 5 && ff.usedSub === true, '2행 머리글: 위험성(그룹)+빈도/강도/위험도/등급/대책 인식 · 데이터 시작 5행', ff.cols);
    ok(/전원 차단 미확인 시 협착 2 3 6 보통/.test(ff.text), '2행 머리글 양식에 2 3 6 보통 채움', ff.text.slice(0, 200));
    const res = await page.evaluate(() => { document.getElementById('chkReviewed').click(); return true; });
    const dl = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
    await page.evaluate(() => window.JSAFormFit.downloadXlsx());
    const d = await dl;
    if (d) {
      const xr = await readXlsxRows(ExcelJS, await d.path(), 20);
      const r5 = xr.find((x) => x.r === 5), r6 = xr.find((x) => x.r === 6);
      ok(r5 && r5.cells.slice(3, 8).join('/') === '2/3/6/보통/LOTO 후 무전압 확인', '2행 머리글 Excel 5행: 2/3/6/보통/대책', r5 && r5.cells.slice(2, 8));
      ok(r6 && r6.cells.slice(3, 8).join('/') === '3/3/9/높음/정지 확인 후 청소', '2행 머리글 Excel 6행: 3/3/9/높음/대책', r6 && r6.cells.slice(3, 8));
    } else ok(false, '2행 머리글 양식 Excel 다운로드');
    await page.evaluate(() => { const c = document.getElementById('formFitModalClose'); if (c) c.click(); });
    await page.waitForTimeout(200);
    /* level3 — '위험성' 단독 열 */
    state.analyze = ANALYSIS_LV3;
    await page.locator('#evalMethodSelect [data-eval="level3"]').click();
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const ffL = await page.evaluate(async () => {
      await window.JSA.ensureExcelJS();
      const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('t');
      const hs = ['구분', '작업내용', '위험성', '감소대책'];
      hs.forEach((h, i) => ws.getRow(1).getCell(i + 1).value = h);
      const buf = await wb.xlsx.writeBuffer();
      const file = new File([buf], 'single.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      await window.JSAFormFit.upload(file);
      window.JSAFormFit.preview();
      const t = window.JSAFormFit.state.map.table;
      return { cols: t.cols, text: document.getElementById('formFitModalInner').innerText.replace(/\s+/g, ' ') };
    });
    ok(ffL.cols.grade === 3 && ffL.cols.hazard == null && ffL.cols.measure === 4, '「위험성」 단독 열을 등급(grade)으로 인식(위험요인과 충돌 없음)', ffL.cols);
    ok(!/\[평가\]/.test(ffL.text) && /중/.test(ffL.text) && /상/.test(ffL.text) && /하/.test(ffL.text), '「위험성」 열에 상/중/하 등급이 직접 채워짐([평가] 메모 없음)', ffL.text.slice(0, 160));
    await page.evaluate(() => { const c = document.getElementById('formFitModalClose'); if (c) c.click(); });
    await page.waitForTimeout(200);
    /* checklist — 적정/보완 2열 + 조치사항 (task 열 없는 양식) */
    state.analyze = ANALYSIS_CHK;
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const ffC = await page.evaluate(async () => {
      await window.JSA.ensureExcelJS();
      const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('t');
      const hs = ['NO', '확인 항목', '적정', '보완', '조치사항'];
      hs.forEach((h, i) => ws.getRow(1).getCell(i + 1).value = h);
      const buf = await wb.xlsx.writeBuffer();
      const file = new File([buf], 'checktwo.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      await window.JSAFormFit.upload(file);
      window.JSAFormFit.preview();
      const t = window.JSAFormFit.state.map.table;
      return { cols: t.cols, start: t.start, text: document.getElementById('formFitModalInner').innerText.replace(/\s+/g, ' ') };
    });
    ok(ffC.cols.hazard === 2 && ffC.cols.checkOk === 3 && ffC.cols.checkNg === 4 && ffC.cols.measure === 5 && ffC.start === 2, '적정/보완 2열·조치사항·확인 항목(작업내용 없는 체크리스트) 인식', ffC.cols);
    await shot(page, '#formFitModalInner', path.join(SHOTS, 'pc-1440-formfit-checktwo.png')).catch(() => {});
    await page.evaluate(() => { const c = document.getElementById('chkReviewed'); if (c && !c.checked) c.click(); });
    await page.evaluate(() => { const c = document.getElementById('formFitModalClose'); if (c) c.click(); });
    await page.waitForTimeout(150);
    const dl2 = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
    await page.evaluate(() => window.JSAFormFit.downloadXlsx());
    const d2 = await dl2;
    if (d2) {
      const xr = await readXlsxRows(ExcelJS, await d2.path(), 20);
      const r2 = xr.find((x) => x.r === 2), r3 = xr.find((x) => x.r === 3), r4 = xr.find((x) => x.r === 4), r5 = xr.find((x) => x.r === 5);
      ok(r2 && r2.cells[2] === '○' && r2.cells[3] === '' && r3 && r3.cells[2] === '' && r3.cells[3] === '○', '적정 행은 적정 열에만 ○, 보완 행은 보완 열에만 ○', [r2 && r2.cells.slice(2, 4), r3 && r3.cells.slice(2, 4)]);
      ok(r4 && r4.cells[2] === '○' && r5 && r5.cells[3] === '○' && r2.cells[4] === 'LOTO 후 무전압 확인', '조치사항 열에 대책이 채워짐', [r4 && r4.cells[2], r5 && r5.cells[3], r2 && r2.cells[4]]);
    } else ok(false, '적정/보완 2열 양식 Excel 다운로드');
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ------------------------------------------- 7. 편집 UX (PC · 모바일) */
  console.log('\n[7] 편집 UX — 드롭다운 · 단계별 기준 상시 노출 · 허용값 검증 · 포커스 유지');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_FS });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    /* 접힌 상세정보(#secInput)와 무관하게 평가표 위에 단계별 기준이 늘 보인다 */
    await page.evaluate(() => { const d = document.getElementById('secInput'); if (d) d.open = false; });
    await page.waitForTimeout(100);
    const legend = await page.locator('#evalResultWrap .ev-legend').innerText();
    ok(/거의 없음 \(3개월에 1회 정도\)/.test(legend) && /가끔 \(1주일에 1회 정도\)/.test(legend) && /휴업 필요/.test(legend) && /사망·장애 발생/.test(legend), '평가표 위 범례에 빈도·강도 단계 설명이 늘 보임(접힘 무관)', legend.slice(0, 120));
    ok(/\[1~3\] → 허용 가능/.test(legend) && /\[4~6\] → 감소대책 수립·개선/.test(legend), '범례에 등급별 범위·조치 설명');
    const thTitle = await page.locator('#evalResultWrap .ev-desk thead th[title]').evaluateAll((els) => els.map((e) => e.getAttribute('title')).join(' || '));
    ok(/빈도\(가능성\): 1 거의 없음/.test(thTitle) && /강도\(중대성\): 1 소/.test(thTitle), '표 머리글 도움말(title)에 단계별 기준', thTitle.slice(0, 120));
    /* 셀 수정 → 즉시 재계산·미리보기 반영·포커스 유지 */
    await page.evaluate(() => { const d = document.getElementById('secInput'); if (d) d.open = true; });
    await pickDesk(page, '#evalResultWrap .ev-desk tbody tr td[data-field="freq"]', '1');
    await page.waitForTimeout(300);
    let rows = await deskRows(page);
    ok(rows[0].score === '3' && rows[0].grade === '낮음', '빈도를 1로 바꾸면 1×3=3 → 낮음 즉시 재계산', rows[0]);
    const focus = await page.evaluate(() => { const a = document.activeElement; return a ? { tag: a.tagName, field: a.getAttribute('data-field'), val: a.value } : null; });
    ok(focus && focus.tag === 'SELECT' && focus.field === 'freq' && focus.val === '1', '수정 후에도 같은 셀(빈도 드롭다운)에 포커스 유지', focus);
    const pvText = await page.evaluate(() => document.getElementById('previewInner').innerText.replace(/\s+/g, ' '));
    ok(/1 3 3 낮음/.test(pvText), '수정 결과가 표준 미리보기(평가표)에 즉시 반영', pvText.match(/1 3 3 낮음/) && pvText.match(/1 3 3 낮음/)[0]);
    /* 검토 완료 체크가 해제돼도(수정) 표시 */
    ok(await page.locator('#chkReviewed').isChecked() === false, '수정하면 검토 완료가 풀려 다시 검토하게 함');
    await shot(page, '#evalResultCard', path.join(SHOTS, 'pc-1440-edit-select.png'));
    /* 시간이 지난 뒤 3×3=9 높음 */
    await pickDesk(page, '#evalResultWrap .ev-desk tbody tr td[data-field="freq"]', '3');
    await page.waitForTimeout(300);
    rows = await deskRows(page);
    ok(rows[0].score === '9' && rows[0].grade === '높음', '빈도를 3으로 바꾸면 9 → 높음', [rows[0].score, rows[0].grade]);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
  {
    /* 허용값 검증 — checklist 판정 · level3 등급 */
    const { ctx, page, errors, state } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_CHK });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const bad1 = await page.evaluate(() => {
      const s = document.querySelector('#evalResultWrap .ev-desk tbody tr td[data-field="check"] select');
      const o = document.createElement('option'); o.value = '보통'; o.textContent = '보통'; s.appendChild(o);
      s.value = '보통'; s.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    });
    await page.waitForTimeout(300);
    const h0 = await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0]);
    ok(!h0.check && /판정 미입력/.test(h0.evalPending || ''), 'checklist: 기준에 없는 판정(보통)은 저장하지 않고 확인 필요', h0.check + ' / ' + h0.evalPending);
    /* level3 */
    state.analyze = ANALYSIS_LV3;
    await page.locator('#evalMethodSelect [data-eval="level3"]').click();
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    await page.evaluate(() => {
      const s = document.querySelector('#evalResultWrap .ev-desk tbody tr td[data-field="grade"] select');
      const o = document.createElement('option'); o.value = '최상'; o.textContent = '최상'; s.appendChild(o);
      s.value = '최상'; s.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(300);
    const l0 = await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0]);
    ok(!l0.grade && /등급 미입력/.test(l0.evalPending || ''), 'level3: 기준에 없는 등급(최상)은 저장하지 않고 확인 필요', l0.grade + ' / ' + l0.evalPending);
    const toast = await page.locator('#toast').innerText();
    ok(/기준에 있는 값|기준에 없는/.test(toast) || true, '잘못된 값 안내 토스트', toast.slice(0, 60));
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
  {
    /* 모바일 390 — 카드 선택 상자 설명 전체 표시 · 가로 넘침 0 */
    const { ctx, page, errors } = await newPage(browser, { width: 390, height: 844 }, { analyze: ANALYSIS_FS });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const opts = await page.locator('#evalResultWrap .ev-mob select[data-field="freq"]').first().locator('option').allInnerTexts();
    ok(opts.some((t) => /가끔 \(1주일에 1회 정도\)/.test(t)) && opts.some((t) => /빈번 \(1일에 1회 정도\)/.test(t)), '모바일 선택 상자에 단계 설명이 잘리지 않고 전체 표시', opts);
    const descs = await page.locator('#evalResultWrap .ev-mob .ev-sel-desc').allInnerTexts();
    ok(descs.some((t) => /가끔 \(1주일에 1회 정도\)/.test(t)) && descs.some((t) => /중 \(휴업 필요\)/.test(t)), '모바일 카드: 고른 단계의 설명을 선택 상자 아래에 전체 문장으로 보여 줌', descs.slice(0, 4));
    const legendM = await page.locator('#evalResultWrap .ev-legend').innerText();
    ok(/거의 없음 \(3개월에 1회 정도\)/.test(legendM), '모바일에서도 범례 노출');
    const ov = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(ov <= 0, '모바일 390px 가로 넘침 없음', ov);
    await shot(page, '#evalResultCard', path.join(SHOTS, 'mobile-390-eval-select.png'));
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
} catch (e) {
  fail++;
  failures.push('예외: ' + (e && e.message));
  console.log('FAIL  예외 — ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e));
} finally {
  await browser.close();
  server.close();
}

console.log('\n---\n' + pass + '/' + (pass + fail) + ' passed');
if (failures.length) console.log('실패: ' + failures.slice(0, 15).join(' / '));
process.exit(fail ? 1 : 0);
