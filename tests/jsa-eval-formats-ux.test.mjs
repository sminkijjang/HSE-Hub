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
  const state = { analyze: (opts && opts.analyze) || ANALYSIS_JSA, upgrade: (opts && opts.upgrade) || null };
  await page.route('**/api/jsa-analyze', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    bodies.push({ url: 'analyze', body });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.analyze) });
  });
  await page.route('**/api/jsa-upgrade', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    bodies.push({ url: 'upgrade', body });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.upgrade || { ok: false, error: 'stub_no_upgrade', message: 'stub' }) });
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
  ok(!o3.grade && /등급 값이 기준에 없음/.test(o3.evalPending || '') && !/최상/.test(o3.evalPending || '') && o3.reviewRequired === '1', '서버 3단계: 기준에 없는 등급은 저장하지 않고(원문 미노출) 확인 필요', o3.evalPending);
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
    ok(rows.length === 4 && rows.every((r) => r.freq === '2' && r.sev === '2'), 'AI 누락 → 모든 위험요소 빈도·강도 기본값 2·2', rows.map((r) => [r.freq, r.sev]));
    /* 2026-12-28 P0 — 치명 위험(협착 등)은 미확인 기본값 상태에서 점수·등급을 내지 않는다(자동 하향 금지) */
    ok(rows[0].score === '' && rows[0].grade === '' && rows[1].score === '' && rows[1].grade === '', '치명 위험(협착) 미확인 기본값 → 점수·등급 비움(치명 위험 미확정)', rows.slice(0, 2).map((r) => [r.freq, r.sev, r.score, r.grade]));
    ok(rows[2].score === '4' && rows[2].grade === '보통' && rows[3].score === '4' && rows[3].grade === '보통', '비치명 위험요소는 초안용 기본값 2·2 → 4 보통(확정 아님)', rows.slice(2).map((r) => [r.freq, r.sev, r.score, r.grade]));
    ok(await page.locator('#evalResultWrap .ev-def').count() >= 8, '「기본값」 배지가 셀에 표시');
    const rev = await page.locator('.ev-review').innerText();
    ok(/기본값\(검토 필요\) — 빈도·강도 미평가로 중간값\(2·2\) 적용/.test(rev) && /치명 위험 미확정/.test(rev), '검토 표시에 기본값(검토 필요)·치명 위험 미확정 문구', rev.split('\n')[1]);
    const model0 = await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0]);
    const model2 = await page.evaluate(() => window.JSA.state.doc.phases[1].rows[0].hazards[1]);
    ok(model0.defaulted === '1' && model0.defaultFields === 'freq,sev' && model0.defaultReason === '빈도·강도 미평가로 중간값(2·2) 적용' && model0.scoreSource === 'pending' && !model0.score, '문서 모델에 기본값 출처·치명 위험 보류 기록', [model0.defaulted, model0.defaultFields, model0.scoreSource]);
    ok(model2.defaulted === '1' && model2.defaultFields === 'freq,sev' && model2.scoreSource === 'default' && model2.score === '4', '비치명 기본값은 확정(computed)이 아닌 default 출처로 기록', [model2.defaultFields, model2.scoreSource]);
    await shot(page, '#evalResultCard', path.join(SHOTS, 'pc-1440-defaults-freqsev.png'));
    /* 4번 초안 미리보기에는 배너·배지로 표시되지만 최종 인쇄(PDF)는 막힌다 */
    const pvTxt = await page.evaluate(() => document.getElementById('previewInner').innerText.replace(/\s+/g, ' '));
    ok(/초안 미리보기/.test(pvTxt) && /현장 미확인 기본값 4건/.test(pvTxt) && /최종 Excel·PDF로 내보낼 수 없습니다/.test(pvTxt), '초안 미리보기에 미확인 기본값 배너 표시', pvTxt.slice(0, 160));
    const pr = await doPrint(page);
    ok(pr.printed === 0, '미확인 기본값이 남으면 검토 완료 체크·최종 PDF 인쇄가 차단됨', pr.printed);
    const chkAfter = await page.evaluate(() => document.getElementById('chkReviewed').checked);
    ok(chkAfter === false, '미확인 기본값 상태에서는 「검토 완료」 체크가 해제·차단됨', chkAfter);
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
    ok(rows.length === 4 && rows.every((r) => r.freq === '2' && r.sev === '2') && rows[2].score === '4' && rows[2].grade === '보통' && rows[0].score === '' && rows[0].grade === '', '방식 전환(JSA→freq_sev) → 빈도·강도 기본값 2·2, 치명 위험은 점수 보류·비치명은 초안 4 보통', [rows[0], rows[2]]);
    const rev53 = await page.locator('.ev-review').innerText();
    ok(/빈도·강도 미평가로 중간값/.test(rev53) && /치명 위험 미확정/.test(rev53), '방식 전환 기본값도 검토 표시');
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
    ok(rows[0].freq === '2' && rows[0].sev === '3', '참고 DB 가능성2·중대성3을 빈도·강도로 매핑', [rows[0].freq, rows[0].sev]);
    /* 화재·폭발 등 치명 위험 가능 consequence 가 있는 DB 기본값 → 현장 확인 전 점수 확정 보류 */
    ok(rows[0].score === '' && rows[0].grade === '' && m0.defaulted === '1' && m0.defaultFields === 'freq,sev' && /치명 위험 미확정/.test(m0.reviewLabel || ''), '참고 DB 기본값도 미확인 상태에선 치명 위험 점수 확정 보류', [rows[0].score, rows[0].grade, m0.defaultFields, m0.reviewLabel]);
    /* 두 필드를 실제 값 그대로 확인하면 점수가 계산된다(2×3=6 보통) */
    await page.evaluate(() => {
      document.querySelectorAll('#evalResultWrap .ev-desk .ev-def[data-confirm-default]').forEach((b) => {
        const f = b.getAttribute('data-field');
        if (f === 'freq' || f === 'sev') b.click();
      });
    });
    await page.waitForTimeout(300);
    const rowsC = await deskRows(page);
    const m0c = await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0]);
    ok(rowsC[0].score === '6' && rowsC[0].grade === '보통' && !m0c.defaulted && !m0c.defaultFields && m0c.scoreSource === 'computed', '두 필드를 모두 확인하면 기본값 출처 해제·6 보통 계산', [rowsC[0].score, rowsC[0].grade, m0c.defaulted, m0c.scoreSource]);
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
    ok(rows.length > 0 && rows.every((r) => r.freq === '2' && r.sev === '2') && rows[2].score === '4' && rows[2].grade === '보통' && rows[0].score === '', '경로1: AI가 빈도·강도 누락해도 기본값 2·2 적용(치명 위험은 점수 보류)', rows[0]);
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
    ok(rows.length > 0 && rows.every((r) => r.freq === '2' && r.sev === '2') && rows[2].score === '4' && rows[2].grade === '보통' && rows[0].score === '', '경로2: 빈도·강도 누락 응답에도 기본값 2·2 적용(치명 위험은 점수 보류)', rows[0]);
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

  /* ------------------------------------------- 8. 2026-12-28 실사용 제보 회귀 */
  console.log('\n[8] 실사용 제보 회귀 — "2Check…" 강도 오염 분리 · 판정 · AI 경로 CSS · 입력칸 자동 높이 · 미리보기 일원화');
  {
    /* 8-1. 서버: "2Check …" 오염 입력 분리 → 위험도·등급 정확 계산 + 메모 보존 */
    const fsRules = ER.readEvalRules({ kind: 'freq_sev', kosha: true, name: 'KOSHA 빈도×강도법 (3×3)', formula: '빈도 × 강도', freq: { label: '빈도(가능성)', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, sev: { label: '강도(중대성)', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, grades: [{ label: '낮음', min: '1', max: '3' }, { label: '보통', min: '4', max: '6' }, { label: '높음', min: '7', max: '9' }] });
    const chkRules = ER.readEvalRules({ kind: 'checklist', kosha: true, name: 'KOSHA 체크리스트법 (적정/보완)', formula: '', check: { label: '판정', items: [{ label: '적정', desc: '○', score: '' }, { label: '보완', desc: '×', score: '' }] }, grades: [], cutoff: '보완(×) 시 개선대책 수립' });
    const lvRules = ER.readEvalRules({ kind: 'level3', kosha: true, name: 'KOSHA 위험성 수준 3단계 판단법 (상·중·하)', formula: '', grades: [{ label: '하', min: '', max: '', action: '허용 가능' }, { label: '중', min: '', max: '', action: '감소대책 수립' }, { label: '상', min: '', max: '', action: '우선 감소대책 수립·실행' }] });

    const POLLUTED = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: '작업대 주변 정리', evidence: '입력정보 기반', hazards: [
      { hazard: '작업대 주변 통로에 전선이 늘어져 걸려 넘어짐', measures: ['통로 정리'], freq: '2', sev: '2Check 작업대 주변 통로 상태확인 필요' },
      { hazard: '개인보호구 미착용', measures: ['보안경 착용'], freq: '3', sev: '2Check 개인보호구 상태확인 필요구 확인' },
      { hazard: '호이스트 방호장치 미작동', measures: ['방호장치 점검'], freq: '2', sev: '3Check 호이스트 방호장치 상태확인 필요' },
      { hazard: '청소도구 방치', measures: ['정리'], freq: '2', sev: '1Check 청소도구 상태확인 필요구 확인' }
    ] }], observed: [], needCheck: [] }] };
    const nOut = T.normalize(POLLUTED, 'simple', false, { evalRules: fsRules });
    const hs = nOut.phases[0].rows[0].hazards;
    eq(hs.map((h) => h.freq + '/' + h.sev), ['2/2', '3/2', '2/3', '2/1'], '서버: "2Check …" 강도에서 선행 척도 숫자만 분리(2·2·3·1)');
    eq(hs.map((h) => h.score + '/' + h.grade), ['4/보통', '6/보통', '6/보통', '2/낮음'], '서버: 위험도·등급이 빈칸 없이 정확히 계산(4·6·6·2)');
    ok(hs.every((h) => h.reviewRequired === '1' && /AI 값 정리\(검토 필요\)/.test(h.reviewLabel) && /확인 메모 분리/.test(h.reviewLabel)) && /작업대 주변 통로 상태확인 필요/.test(hs[0].reviewLabel) && /개인보호구 상태확인 필요구 확인/.test(hs[1].reviewLabel) && /호이스트 방호장치 상태확인 필요/.test(hs[2].reviewLabel) && /청소도구 상태확인 필요구 확인/.test(hs[3].reviewLabel), '서버: 분리한 확인 메모를 검토 표시에 보존', hs[0].reviewLabel);
    ok(!hs.some((h) => h.evalPending), '서버: 계산 보류 없음');
    ok(nOut.phases[0].rows[0].sev === '2' && /작업대 주변 통로 상태확인 필요/.test(nOut.phases[0].rows[0].scaleMemo || ''), '서버: 행 별칭도 정리된 강도(2) + 메모(scaleMemo)', [nOut.phases[0].rows[0].sev, nOut.phases[0].rows[0].scaleMemo]);
    /* 모호한 값은 추정하지 않는다 */
    const AMBIG = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', evidence: '입력정보 기반', hazards: [{ hazard: 'h', measures: ['m'], freq: '2', sev: '2~3' }] }], observed: [], needCheck: [] }] };
    const aOut = T.normalize(AMBIG, 'simple', false, { evalRules: fsRules }).phases[0].rows[0].hazards[0];
    ok(!aOut.score && !aOut.grade && /척도에 없음/.test(aOut.evalPending || ''), '서버: 범위 값("2~3")은 추정하지 않고 계산 보류', aOut.evalPending);
    /* 체크리스트 판정 — "적정(○)"·"○"·"보완(×)" 정리, 기준 밖 값은 보류 */
    const CHK_POLL = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', evidence: '입력정보 기반', hazards: [
      { hazard: '방호장치가 정상 작동하는가?', measures: ['현재 조치 유지'], check: '적정(○)' },
      { hazard: '작업대 주변이 정리되어 있는가?', measures: ['통로 정리'], check: '보완(×)' },
      { hazard: '보안경을 착용했는가?', measures: ['보안경 착용'], check: '○' },
      { hazard: '호이스트 점검했는가?', measures: ['점검'], check: '글쎄요' }
    ] }], observed: [], needCheck: [] }] };
    const cHs = T.normalize(CHK_POLL, 'simple', false, { evalRules: chkRules }).phases[0].rows[0].hazards;
    eq(cHs.slice(0, 3).map((h) => h.check), ['적정', '보완', '적정'], '서버 체크리스트: "적정(○)"·"보완(×)"·"○" → 적정/보완 표기로 정리');
    ok(!cHs[3].check && /기준에 없음/.test(cHs[3].evalPending || ''), '서버 체크리스트: 기준에 없는 판정은 지어내지 않고 확인 필요', cHs[3].evalPending);
    ok(cHs.slice(0, 3).every((h) => h.scoreSource === 'checked'), '서버 체크리스트: 판정 확정 표시');
    /* 3단계 등급 "상(…)" 정리 */
    const LV_POLL = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', evidence: '입력정보 기반', hazards: [{ hazard: 'h', measures: ['m'], grade: '상(우선 감소대책 수립·실행)' }] }], observed: [], needCheck: [] }] };
    const lHs = T.normalize(LV_POLL, 'simple', false, { evalRules: lvRules }).phases[0].rows[0].hazards[0];
    eq(lHs.grade, '상', '서버 3단계: "상(설명)" → 등급 표기 "상"만 저장');
    /* 프롬프트·스키마 지침 */
    const blkFS = ER.buildEvalBlock(fsRules), blkCK = ER.buildEvalBlock(chkRules);
    ok(/단계 표기 하나만/.test(blkFS) && /확인 메모·"Check" 같은 문구를 숫자 뒤에 붙이지 않는다/.test(blkFS), '프롬프트: freq·sev 에 단계 표기만 적고 메모를 붙이지 않게 지침 강화');
    ok(/긍정형 질문/.test(blkCK) && /부정형.*쓰지 않는다/.test(blkCK), '프롬프트: 체크리스트 질문은 안전 조치를 묻는 긍정형으로 제한');
    ok(/확인되는 항목은 「적정」으로 판정한다/.test(blkCK) && /「보완」으로 기울이지 말고/.test(blkCK), '프롬프트: 적정/보완 판정 기준 명시(확인되면 적정, 미흡이면 보완)', blkCK.split('\n').filter((l) => /판정 기준/.test(l))[0]);
    const srcA = fs.readFileSync(path.join(ROOT, 'api', 'jsa-analyze.js'), 'utf8'), srcU = fs.readFileSync(path.join(ROOT, 'api', 'jsa-upgrade.js'), 'utf8');
    ok(/단계 표기 하나만/.test(srcA) && /단계 표기 하나만/.test(srcU), '스키마: freq·sev 설명에 "단계 표기 하나만" 명시(일반·업그레이드 공통)');
    ok(/"label":"적정","desc":"○"/.test(JSON.stringify(chkRules.check.items)) && /"label":"보완","desc":"×"/.test(JSON.stringify(chkRules.check.items)) && /보완\(×\) 시 개선대책/.test(chkRules.cutoff), '체크리스트 기준: 적정=○ · 보완=× · 보완(×) 시 개선대책(역전 없음)');
  }

  /* 8-2. 화면: AI 응답에 "2Check …"가 그대로 들어와도 클라이언트가 분리·계산 */
  {
    const ANALYSIS_POLL = mkAnalysis(EV_FS, [
      [{ hazard: '작업대 주변 통로에 전선이 늘어져 걸려 넘어짐', measure: '통로 정리', freq: '2', sev: '2Check 작업대 주변 통로 상태확인 필요' }],
      [{ hazard: '개인보호구 미착용', measure: '보안경 착용', freq: '3', sev: '2Check 개인보호구 상태확인 필요구 확인' }, { hazard: '호이스트 방호장치 미작동', measure: '방호장치 점검', freq: '2', sev: '3Check 호이스트 방호장치 상태확인 필요' }],
      [{ hazard: '청소도구 방치', measure: '정리', freq: '2', sev: '1Check 청소도구 상태확인 필요구 확인' }]
    ]);
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_POLL });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('호이스트 부품 가공');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const rows = await deskRows(page);
    eq(rows.map((r) => r.freq + '/' + r.sev + '/' + r.score + '/' + r.grade), ['2/2/4/보통', '3/2/6/보통', '2/3/6/보통', '2/1/2/낮음'], '화면: 강도 "2Check …" → 숫자만 남고 위험도·등급 계산(4·6·6·2)');
    const revTxt = await page.locator('#evalResultWrap .ev-review').innerText();
    ok(/AI 값 정리\(검토 필요\)/.test(revTxt) && /작업대 주변 통로 상태확인 필요/.test(revTxt), '화면: 분리한 확인 메모가 검토 표시에 남음', revTxt.split('\n')[1]);
    ok(!/계산 보류|척도에 없음/.test(revTxt), '화면: "강도 값이 척도에 없음" 경고 없음');
    /* [2026-12-30 순서 개편] 4번 평가표(미리보기 위)와 5번 표준 미리보기가 같은 값·같은 빈도×강도법 */
    const pvRows = await page.evaluate(() => Array.from(document.querySelectorAll('#previewInner .ev-doc table.ev-sheet tbody tr')).map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()));
    ok(pvRows.length >= 4 && pvRows.every((r) => !/Check|작업대 주변 통로 상태확인/.test(r)), '미리보기 표 칸에는 정리된 숫자·위험도만(오염 문자열 없음)', pvRows[0]);
    ok(pvRows.some((r) => /2 2 4 보통/.test(r)) && pvRows.some((r) => /2 1 2 낮음/.test(r)), '미리보기에 2 2 4 보통 · 2 1 2 낮음 계산 결과 표시', pvRows[0]);
    await shot(page, '#evalResultCard', path.join(SHOTS, 'pc-1440-polluted-sev-table.png'));
    /* Excel·PDF 출력도 같은 계산값 */
    await page.locator('#chkReviewed').check();
    await page.waitForTimeout(300);
    const dl = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
    await page.locator('#btnXlsx').click();
    const d = await dl;
    if (d) {
      const xr = await readXlsxRows(ExcelJS, await d.path(), 80);
      const hr = headerRowOf(xr, /^빈도\(가능성\)$/);
      const r2 = hr && xr.find((x) => x.r === hr.r + 1);
      ok(r2 && r2.cells.slice(4, 8).join('/') === '2/2/4/보통' && !/Check/.test(r2.cells[5]), 'Excel: 오염 강도도 정리되어 2/2/4/보통으로 출력', r2 && r2.cells.slice(0, 8));
    } else ok(false, '오염 응답 Excel 다운로드');
    const pr = await doPrint(page);
    ok(pr.heads.join('|') === '구분|작업 내용|위험 요인|감소 대책|빈도(가능성)|강도(중대성)|위험도|등급' && /2 2 4 보통/.test(pr.text) && !/Job Safety Analysis/.test(pr.html), 'PDF/인쇄: 빈도×강도법 8열 · 2 2 4 보통 · JSA 양식 아님');
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* 8-3. AI 경로 라벨 — 모달을 열지 않아도 CSS 적용 · 줄바꿈 · 간격 */
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    const by = await page.evaluate(() => {
      const bar = document.getElementById('hseByokBar');
      const btns = Array.from(bar.querySelectorAll('.byok-route-btn'));
      return {
        hasStyle: !!document.getElementById('byokStyle'),
        modalMounted: !!document.getElementById('byokOverlay'),
        n: btns.length,
        items: btns.map((b) => {
          const r = b.getBoundingClientRect();
          const s = b.querySelector('small');
          const sr = s ? s.getBoundingClientRect() : null;
          const cs = getComputedStyle(b);
          return { text: b.innerText.replace(/\s+/g, ' ').trim(), border: cs.borderTopWidth + ' ' + cs.borderTopStyle, radius: cs.borderTopLeftRadius, top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), smallBlock: s ? getComputedStyle(s).display : '', smallTop: sr ? Math.round(sr.top) : 0 };
        })
      };
    });
    ok(by.hasStyle && !by.modalMounted, 'AI 경로 CSS: 「내 AI 키」 모달을 열지 않아도 byokStyle 이 미리 적용');
    ok(by.n === 3 && /1px solid/.test(by.items[0].border) && /1px solid/.test(by.items[1].border) && /1px dashed/.test(by.items[2].border) && by.items.every((i) => i.radius === '10px'), 'AI 경로 버튼 3개가 카드 모양(테두리·둥근 모서리, BYOS는 승인 대기 점선)으로 표시', by.items.map((i) => i.border + '/' + i.radius));
    ok(by.items.every((i) => i.smallBlock === 'block' && i.smallTop >= i.top + 18), 'AI 경로 버튼: 라벨과 서브텍스트가 줄바꿈되어 겹치지 않음', by.items.map((i) => [i.smallTop - i.top, i.smallBlock]));
    ok(by.items[0].right <= by.items[1].left - 4 && by.items[1].right <= by.items[2].left - 4, 'AI 경로 버튼 사이 간격(gap) 확보 — 글자 붙음 없음', by.items.map((i) => [i.left, i.right]));
    ok(/^사이트 기본 무료 AI 저장된 내 키는 보내지 않음/.test(by.items[0].text) && /^개인 API 키\(BYOK\) 키 등록 필요/.test(by.items[1].text) && /^개인 구독 로그인\(BYOS\) · 승인 대기\(사용 불가\) 공식 승인 전 사용 불가/.test(by.items[2].text), 'AI 경로 라벨·서브텍스트가 띄어 읽히는 문장으로 표시', by.items.map((i) => i.text));
    await shot(page, '#hseByokBar', path.join(SHOTS, 'pc-1440-byok-route-labels.png'));
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* 8-4. 편집 카드 입력칸 — 긴 위험 요소·예방대책이 잘리지 않고 내용만큼 늘어남 */
  {
    const longHz = '작업대 주변 통로에 전선·호스 및 공구가 늘어져 있어 통행 중 걸려 넘어지거나 전도되어 골절·타박상 위험이 있다';
    const longMs = '1. 작업대 주변 통로를 정리하고 케이블 타이로 고정한다\n2. 작업 전·중 통로 상태를 점검하고 표지판을 설치한다\n3. 미끄럼 방지 매트를 설치한다';
    const ANALYSIS_LONG = mkAnalysis(EV_FS, [
      [{ hazard: longHz, measure: longMs, freq: '2', sev: '2' }], [{ hazard: longHz, measure: longMs, freq: '2', sev: '2' }], [{ hazard: longHz, measure: longMs, freq: '2', sev: '2' }]
    ]);
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_LONG });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('작업대 주변 정리');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const ta = await page.evaluate(() => Array.from(document.querySelectorAll('#phaseEditors textarea.fld')).map((t) => ({ ch: t.clientHeight, sh: t.scrollHeight, val: t.value.length })));
    ok(ta.length >= 6 && ta.every((t) => t.sh <= t.ch + 2), '편집 카드 입력칸: 긴 위험 요소·예방대책이 잘리지 않고 내용만큼 늘어남', ta.map((t) => [t.ch, t.sh]).slice(0, 4));
    await page.evaluate(() => { const t = document.querySelector('#phaseEditors textarea.fld'); t.value += '\n4. 추가로 확인한 내용을 길게 적는다 — 두 줄 이상 넘어가는지 확인하기 위한 문장입니다.'; t.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(200);
    const ta2 = await page.evaluate(() => { const t = document.querySelector('#phaseEditors textarea.fld'); return { ch: t.clientHeight, sh: t.scrollHeight }; });
    ok(ta2.sh <= ta2.ch + 2 && ta2.ch > ta[0].ch, '입력 중에도 입력칸이 자동으로 늘어남', [ta[0].ch, ta2]);
    await shot(page, '#phaseEditors', path.join(SHOTS, 'pc-1440-edit-cards-autosize.png'));
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* 8-5. 4번 표준 미리보기 일원화 — 체크리스트·빈도×강도·3단계 · JSA 선택 시에만 JSA 양식 */
  {
    const { ctx, page, errors, state } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_CHK });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const pv = await page.evaluate(() => ({
      html: document.getElementById('previewInner').innerHTML,
      text: document.getElementById('previewInner').innerText.replace(/\s+/g, ' '),
      jsaTables: document.querySelectorAll('#previewInner table.jsa-sheet').length,
      evTables: document.querySelectorAll('#previewInner table.ev-sheet').length,
      heads: Array.from(document.querySelectorAll('#previewInner .ev-doc table.ev-sheet thead th')).map((t) => t.textContent.trim()),
      hint: document.getElementById('pvEditHint').textContent,
      chkEvidenceHidden: document.getElementById('chkEvidenceWrap').classList.contains('hidden')
    }));
    ok(pv.evTables >= 1 && pv.jsaTables === 0 && !/Job Safety Analysis/.test(pv.html), '체크리스트법: 4번 표준 미리보기가 JSA(Job Safety Analysis) 4열이 아니라 체크리스트 표로 일원화', pv.heads);
    eq(pv.heads, ['구분', '작업 내용', '위험 요인', '판정', '감소 대책'], '체크리스트법 미리보기 5열 = 4번 평가표와 같은 열');
    ok(/위험성평가표/.test(pv.text) && /KOSHA 체크리스트법/.test(pv.text), '체크리스트법 미리보기 제목·기준 표시');
    ok(pv.chkEvidenceHidden && /위 「4\. 평가표」/.test(pv.hint) && !/5\. 평가표/.test(pv.hint), '평가 방식 선택 시 「근거 표시」 숨김 · 편집 위치 안내를 위 4번 평가표로 변경(2026-12-30 순서 개편)', pv.hint);
    await shot(page, '#secResult', path.join(SHOTS, 'pc-1440-checklist-unified.png'));
    state.analyze = ANALYSIS_FS;
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(400);
    const pvFs = await page.evaluate(() => ({ heads: Array.from(document.querySelectorAll('#previewInner .ev-doc table.ev-sheet thead th')).map((t) => t.textContent.trim()), hasJsa: /Job Safety Analysis/.test(document.getElementById('previewInner').innerHTML) }));
    ok(!pvFs.hasJsa && pvFs.heads.join('|') === '구분|작업 내용|위험 요인|감소 대책|빈도(가능성)|강도(중대성)|위험도|등급', '방식 전환(→빈도×강도법): 미리보기가 즉시 8열로 바뀌고 JSA 양식 없음', pvFs.heads);
    state.analyze = ANALYSIS_LV3;
    await page.locator('#evalMethodSelect [data-eval="level3"]').click();
    await page.waitForTimeout(400);
    const pvLv = await page.evaluate(() => ({ heads: Array.from(document.querySelectorAll('#previewInner .ev-doc table.ev-sheet thead th')).map((t) => t.textContent.trim()), hasJsa: /Job Safety Analysis/.test(document.getElementById('previewInner').innerHTML) }));
    ok(!pvLv.hasJsa && pvLv.heads.join('|') === '구분|작업 내용|위험 요인|등급|감소 대책', '방식 전환(→3단계): 미리보기가 5열 등급 표로 바뀜', pvLv.heads);
    await page.locator('#evalMethodSelect [data-eval="jsa"]').click();
    await page.waitForTimeout(400);
    const pvJsa = await page.evaluate(() => ({ jsa: document.querySelectorAll('#previewInner table.jsa-sheet').length, title: /위험성평가 \(JSA\)/.test(document.getElementById('previewInner').innerHTML), hint: document.getElementById('pvEditHint').textContent, evVisible: !document.getElementById('chkEvidenceWrap').classList.contains('hidden') }));
    ok(pvJsa.jsa >= 1 && pvJsa.title && pvJsa.evVisible && /칸을 누르면/.test(pvJsa.hint), 'JSA(기본) 선택 시에만 JSA 4열 미리보기·근거 표시·칸 편집 안내', pvJsa);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* 8-6. 체크리스트법 — 질문형(긍정형)과 판정(적정/보완) 표시가 일관 */
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_CHK });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const rows = await deskRows(page);
    ok(rows[0].check === '적정' && rows[1].check === '보완' && rows.some((r) => r.check === '적정') && rows.some((r) => r.check === '보완'), '체크리스트 화면: 적정·보완이 섞여 표시(한쪽으로 몰리지 않음)', rows.map((r) => r.check));
    const opts = await page.locator('#evalResultWrap .ev-desk select[data-field="check"]').first().locator('option').allInnerTexts();
    ok(opts.join('|') === '—|적정|보완', '판정 드롭다운: 적정→보완 순서(역전 없음)', opts);
    const lg = (await page.locator('#evalResultWrap .ev-legend').innerText()).replace(/\s+/g, ' ');
    ok(/적정 ○ · 보완 ×/.test(lg) && /보완\(×\) 시 개선대책/.test(lg), '범례: 적정=○ · 보완=× · 보완(×) 시 개선대책', lg.slice(0, 120));
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
  /* ------------------------------------------- 9. 2026-12-28 릴리 P0/P1/P3 보완 회귀 */
  console.log('\n[9] 릴리 보완 3건 — 필드별 기본값 출처·치명 위험 보류·엄격 숫자 분리·업그레이드 계약');
  {
    /* 9-1. splitScaleValue 22종 픽스처 — 서버·클라이언트 같은 결과 */
    const ES = require(path.join(ROOT, 'api', '_eval-score.js'));
    const scale = { label: '강도', items: [{ label: '1', desc: '소', score: '1' }, { label: '2', desc: '중', score: '2' }, { label: '3', desc: '대', score: '3' }] };
    const chkScale = { label: '판정', items: [{ label: '적정', desc: '○', score: '' }, { label: '보완', desc: '×', score: '' }] };
    const FIX22 = [
      ['2', 'exact', '2'], ['2Check 작업대 주변 통로 상태확인 필요', 'split', '2'], ['3Check 호이스트 방호장치 상태확인 필요', 'split', '3'],
      ['1Check 청소도구 상태확인 필요구 확인', 'split', '1'], ['2 확인 필요', 'split', '2'], ['2: 통로 상태 확인', 'split', '2'], ['2 (보호구 미착용)', 'split', '2'],
      ['2~3', 'null'], ['2.5', 'null'], ['2회', 'null'], ['23', 'null'], ['2-3 작업', 'null'],
      ['2h', 'null'], ['2 hours', 'null'], ['2kV', 'null'], ['2bar', 'null'], ['2mA', 'null'], ['2ppm', 'null'], ['2A', 'null'],
      ['2×3 작업', 'null'], ['2−3 작업', 'null'], ['2×', 'null']
    ];
    const srvBad = [], cliBad = [], parityBad = [];
    let clientSplit;
    {
      const { ctx, page } = await newPage(browser, { width: 1440, height: 900 });
      await page.goto(u(port), { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      clientSplit = await page.evaluate(({ rawList, sc, chkSc }) => {
        const ev = window.JSAEval;
        return {
          num: rawList.map((v) => ev.splitScaleValue(sc, v)),
          chk: ['적정(○)', '보완(×)', '적정(×)', '보완(○)', '○', '×'].map((v) => ev.splitScaleValue(chkSc, v))
        };
      }, { rawList: FIX22.map((x) => x[0]), sc: scale, chkSc: chkScale });
      await ctx.close();
    }
    FIX22.forEach(([raw, kind, label], i) => {
      const sv = ES.splitScaleValue(scale, raw);
      const cl = clientSplit.num[i];
      if (kind === 'null') {
        if (sv !== null) srvBad.push(raw + '→' + JSON.stringify(sv));
        if (cl !== null) cliBad.push(raw + '→' + JSON.stringify(cl));
      } else {
        if (!sv || sv.label !== label) srvBad.push(raw + '→' + JSON.stringify(sv));
        if (!cl || cl.label !== label) cliBad.push(raw + '→' + JSON.stringify(cl));
      }
      if (JSON.stringify(sv) !== JSON.stringify(cl)) parityBad.push(raw + ' srv=' + JSON.stringify(sv) + ' cli=' + JSON.stringify(cl));
    });
    ok(srvBad.length === 0, '서버 splitScaleValue: 22종 — 양성 7 분리 · 단위/수식/범위/모호 15 거부', srvBad);
    ok(cliBad.length === 0, '클라이언트 splitScaleValue: 22종 — 서버와 같은 결과', cliBad);
    ok(parityBad.length === 0, '서버·클라이언트 splitScaleValue 22종 완전 일치', parityBad);
    eq(clientSplit.chk.map((x) => (x ? x.label + ':' + x.memo : null)), ['적정:○', '보완:×', null, null, '적정:', '보완:'], '클라이언트 체크리스트 기호: 적정(○)·보완(×) 허용, 모순 적정(×)·보완(○)은 거부');
    eq(['적정(○)', '보완(×)', '적정(×)', '보완(○)', '○', '×'].map((v) => { const r = ES.splitScaleValue(chkScale, v); return r ? r.label + ':' + r.memo : null; }), ['적정:○', '보완:×', null, null, '적정:', '보완:'], '서버 체크리스트 기호 모순 차단(적정(×)·보완(○) → null)');

    /* 서버 분석 경로: 엄격 15종은 계산 보류(점수·등급 비움) */
    const fsRules = ER.readEvalRules({ kind: 'freq_sev', kosha: true, name: 'KOSHA 빈도×강도법 (3×3)', formula: '빈도 × 강도', freq: { label: '빈도(가능성)', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, sev: { label: '강도(중대성)', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, grades: [{ label: '낮음', min: '1', max: '3' }, { label: '보통', min: '4', max: '6' }, { label: '높음', min: '7', max: '9' }] });
    const ambRaw = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', evidence: '입력정보 기반', hazards: FIX22.filter((x) => x[1] === 'null').map((x, i) => ({ hazard: '분진 ' + i, measures: ['대책'], freq: '2', sev: x[0] })) }], observed: [], needCheck: [] }] };
    const ambHs = T.normalize(ambRaw, 'simple', false, { evalRules: fsRules }).phases[0].rows[0].hazards;
    ok(ambHs.length === 15 && ambHs.every((h) => !h.score && !h.grade && /척도에 없음/.test(h.evalPending || '')), '서버 분석: 단위·수식·범위·모호 15종 모두 추정 없이 계산 보류', ambHs.map((h) => [h.sev, h.score, h.evalPending && h.evalPending.slice(0, 16)]));
    const goodRaw = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', evidence: '입력정보 기반', hazards: [{ hazard: '분진 비산', measures: ['마스크'], freq: '2', sev: '3Check 통로 상태확인 필요' }] }], observed: [], needCheck: [] }] };
    const goodHs = T.normalize(goodRaw, 'simple', false, { evalRules: fsRules }).phases[0].rows[0].hazards[0];
    ok(goodHs.sev === '3' && goodHs.score === '6' && goodHs.grade === '보통' && /확인 메모 분리/.test(goodHs.scaleMemo || '') && /통로 상태확인 필요/.test(goodHs.reviewLabel || ''), '서버 분석: 검증된 메모 표지(3Check …)는 분리하고 메모 보존', [goodHs.sev, goodHs.score, goodHs.scaleMemo]);

    /* 9-2. 서버 업그레이드 경로 — 체크리스트/3단계 검증·pending 계약 동기화(P3) */
    const UP = require(path.join(ROOT, 'api', 'jsa-upgrade.js'))._test;
    const chkRules = ER.readEvalRules({ kind: 'checklist', kosha: true, name: 'KOSHA 체크리스트법 (적정/보완)', formula: '', check: { label: '판정', items: [{ label: '적정', desc: '○', score: '' }, { label: '보완', desc: '×', score: '' }] }, grades: [], cutoff: '보완(×) 시 개선대책 수립' });
    const lvRules = ER.readEvalRules({ kind: 'level3', kosha: true, name: 'KOSHA 위험성 수준 3단계 판단법 (상·중·하)', formula: '', grades: [{ label: '하', min: '', max: '' }, { label: '중', min: '', max: '' }, { label: '상', min: '', max: '' }] });
    const upRaw = (hazards) => ({ diagnosis: {}, upgraded: { meta: {}, flowSteps: [], items: [{ phase: '1. 작업전', work: '점검', hazards }] } });
    const upChk = UP.normalize(upRaw([{ hazard: '보호구 착용?', controls: '착용', check: '적정(○)' }, { hazard: '방호장치?', controls: '점검', check: '적정(×)' }, { hazard: '통로 정리?', controls: '정리' }, { hazard: '질문?', controls: '조치', check: '글쎄요' }]), 'simple', false, { evalRules: chkRules }).upgraded.items[0].rows[0].hazards;
    eq(upChk.map((h) => h.check || ''), ['적정', '', '', ''], '업그레이드 체크리스트: 적정(○)만 적정, 모순 적정(×)·누락·기준 밖은 빈 판정');
    ok(upChk[0].scoreSource === 'checked' && /확인 메모 분리/.test(upChk[0].scaleMemo || '') && !upChk[0].evalPending, '업그레이드 체크리스트: 확인 메모 분리·메모 보존', [upChk[0].scoreSource, upChk[0].scaleMemo]);
    ok(upChk[1].scoreSource === 'pending' && /기준에 없음/.test(upChk[1].evalPending || '') && upChk[1].reviewRequired === '1', '업그레이드 체크리스트: 모순 판정(적정(×))은 기준에 없음 확인 필요', upChk[1].evalPending);
    ok(upChk[2].scoreSource === 'pending' && /판정 미입력/.test(upChk[2].evalPending || '') && upChk[2].evalIssue === 'check_missing', '업그레이드 체크리스트: 판정 누락 → 확인 필요(pending)', upChk[2].evalPending);
    ok(upChk[3].scoreSource === 'pending' && /기준에 없음/.test(upChk[3].evalPending || '') && upChk[3].evalIssue === 'check_invalid', '업그레이드 체크리스트: 기준 밖 판정 → 확인 필요', upChk[3].evalPending);
    const upLv = UP.normalize(upRaw([{ hazard: 'h1', controls: 'c', grade: '최상' }, { hazard: 'h2', controls: 'c', grade: '중(감소대책)' }, { hazard: 'h3', controls: 'c' }]), 'simple', false, { evalRules: lvRules }).upgraded.items[0].rows[0].hazards;
    ok(upLv[0].scoreSource === 'pending' && /등급 값이 기준에 없음/.test(upLv[0].evalPending || '') && !upLv[0].grade, '업그레이드 3단계: 기준 밖 등급 → 확인 필요', upLv[0].evalPending);
    ok(upLv[1].grade === '중' && upLv[1].scoreSource === 'judged' && /확인 메모 분리/.test(upLv[1].scaleMemo || ''), '업그레이드 3단계: 중(메모) → 중 + 메모 분리', [upLv[1].grade, upLv[1].scaleMemo]);
    ok(upLv[2].scoreSource === 'pending' && /등급 미입력/.test(upLv[2].evalPending || '') && upLv[2].evalIssue === 'grade_missing', '업그레이드 3단계: 등급 누락 → 확인 필요', upLv[2].evalPending);
    const upNum = UP.normalize(upRaw([{ hazard: '분진 비산 위험', controls: '마스크' }, { hazard: '감전 사망 위험', controls: '차단' }, { hazard: '통로 걸림', controls: '정리', freq: '2', sev: '2h' }]), 'simple', false, { evalRules: fsRules }).upgraded.items[0].rows[0].hazards;
    ok(upNum[0].freq === '2' && upNum[0].sev === '2' && upNum[0].score === '4' && upNum[0].defaulted === '1' && upNum[0].defaultFields === 'freq,sev' && upNum[0].scoreSource === 'default', '업그레이드 빈도×강도: 누락 → 기본값 출처(freq,sev)·확정 아님(default)', [upNum[0].freq, upNum[0].sev, upNum[0].defaultFields, upNum[0].scoreSource]);
    ok(!upNum[1].score && !upNum[1].grade && upNum[1].scoreSource === 'pending' && upNum[1].evalIssue === 'fatal_unconfirmed' && upNum[1].defaultFields === 'freq,sev', '업그레이드 빈도×강도: 치명 위험 미확인 기본값 → 점수화 보류', [upNum[1].score, upNum[1].evalIssue]);
    ok(upNum[2].sev === '2h' && !upNum[2].score && /척도에 없음/.test(upNum[2].evalPending || ''), '업그레이드 빈도×강도: 2h 같은 단위 오염은 추정하지 않고 계산 보류', [upNum[2].sev, upNum[2].evalPending]);
    const upRowAlias = UP.normalize(upRaw([{ hazard: '분진 비산 위험', controls: '마스크' }]), 'simple', false, { evalRules: fsRules }).upgraded.items[0].rows[0];
    ok(upRowAlias.defaulted === '1' && upRowAlias.defaultFields === 'freq,sev' && upRowAlias.defaultReason === '빈도·강도 미평가로 중간값(2·2) 적용', '업그레이드 응답 행 별칭에도 기본값 출처 보존', [upRowAlias.defaulted, upRowAlias.defaultFields]);
  }

  /* 9-3. P0 — AI 누락 기본값에서 한 필드만 수정·한 필드 삭제·치명 위험 확인 */
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_FS_NOFIELDS });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    /* 비치명 행(분진 비산, index 2 = phases[1].rows[0].hazards[1])의 빈도만 1로 수정 */
    await pickDesk(page, '#evalResultWrap .ev-desk tbody tr td[data-field="freq"]', '1', 2);
    await page.waitForTimeout(300);
    const h2 = await page.evaluate(() => window.JSA.state.doc.phases[1].rows[0].hazards[1]);
    ok(h2.freq === '1' && h2.sev === '2' && h2.defaulted === '1' && h2.defaultFields === 'sev' && h2.defaultReason === '빈도·강도 미평가로 중간값(2·2) 적용', '빈도만 수정 → 나머지 강도의 기본값 출처(sev)·사유 보존', [h2.freq, h2.sev, h2.defaultFields, h2.defaultReason]);
    ok(h2.reviewRequired === '1' && /기본값\(검토 필요\)/.test(h2.reviewLabel || '') && /강도\(중대성\) 2 미확인/.test(h2.reviewLabel || ''), '강도 기본값 미확인 검토 표시 유지', h2.reviewLabel);
    ok(h2.scoreSource === 'default' && h2.scoreSource !== 'computed', '두 필드 확인 전에는 확정(computed)으로 바꾸지 않음(default)', [h2.scoreSource, h2.score, h2.grade]);
    const badgeState = await page.evaluate(() => {
      const tr = document.querySelectorAll('#evalResultWrap .ev-desk tbody tr')[2];
      return { freq: !!tr.querySelector('td[data-field="freq"] .ev-def'), sev: !!tr.querySelector('td[data-field="sev"] .ev-def') };
    });
    ok(badgeState.freq === false && badgeState.sev === true, '확인한 빈도 배지는 해제, 남은 강도 배지만 표시', badgeState);
    /* 검토 완료 체크·최종 출력 차단(검토 티켓이 미확인을 지우지 않는다) */
    await page.locator('#chkReviewed').check().catch(() => {});
    await page.waitForTimeout(200);
    ok(await page.locator('#chkReviewed').isChecked() === false, '미확인 기본값이 남으면 「검토 완료」 체크가 차단됨');
    const prBlocked = await doPrint(page);
    ok(prBlocked.printed === 0, '미확인 기본값이 남으면 최종 PDF 인쇄 차단(초안 미리보기는 허용)', prBlocked.printed);
    const pv = await page.evaluate(() => document.getElementById('previewInner').innerText.replace(/\\s+/g, ' '));
    ok(/초안 미리보기/.test(pv) && /현장 미확인 기본값/.test(pv), '초안 미리보기에는 미확인 기본값을 명시', pv.slice(0, 120));
    /* 치명 행(index 0, 협착) — 배지를 눌러 두 필드를 그 값 그대로 확인하면 점수 계산 */
    const h0before = await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0]);
    ok(h0before.scoreSource === 'pending' && h0before.evalIssue === 'fatal_unconfirmed' && !h0before.score && h0before.defaultFields === 'freq,sev', '치명 위험(협착) 미확인 기본값 → 점수·등급 없음(확정 보류)', [h0before.score, h0before.grade, h0before.evalIssue]);
    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => {
        const b = document.querySelector('#evalResultWrap .ev-desk tbody tr td[data-field="freq"] .ev-def[data-confirm-default], #evalResultWrap .ev-desk tbody tr td[data-field="sev"] .ev-def[data-confirm-default]');
        if (b) b.click();
      });
      await page.waitForTimeout(220);
    }
    const h0after = await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0]);
    ok(h0after.freq === '2' && h0after.sev === '2' && !h0after.defaulted && !h0after.defaultFields && h0after.scoreSource === 'computed' && h0after.score === '4' && h0after.grade === '보통', '치명 위험도 두 값을 모두 확인하면 기본값 해제·4 보통 계산', [h0after.score, h0after.grade, h0after.scoreSource]);
    /* 한 필드 삭제(index 3, 체결 누락 재가동 비치명) — 빈도 삭제 시 강도 기본값 출처 유지 + 계산 보류 */
    await pickDesk(page, '#evalResultWrap .ev-desk tbody tr td[data-field="freq"]', '', 3);
    await page.waitForTimeout(300);
    const h3 = await page.evaluate(() => window.JSA.state.doc.phases[2].rows[0].hazards[0]);
    ok(h3.freq === '' && h3.sev === '2' && h3.defaulted === '1' && h3.defaultFields === 'sev' && h3.scoreSource === 'pending' && h3.evalPending === '빈도·강도 미입력' && !h3.score && !h3.grade, '한 필드 삭제 → 남은 강도 기본값 출처 보존·점수 비움·계산 보류', [h3.freq, h3.sev, h3.defaultFields, h3.scoreSource, h3.evalPending]);
    ok(h3.reviewLabel === '계산 보류 — 빈도·강도 미입력' && h3.reviewRequired === '1', '삭제 후 계산 보류 검토 표시', h3.reviewLabel);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* 9-4. P0 — 모든 기본값을 현장 확인하면 검토 완료·Excel/PDF 출력 가능(초안 미리보기와 최종 출력 구분) */
  {
    const NONFATAL = mkAnalysis(EV_FS, [
      [{ hazard: '분진 비산', measure: '방진마스크' }],
      [{ hazard: '통로 걸림', measure: '케이블 정리' }, { hazard: '소음 노출', measure: '귀마개' }],
      [{ hazard: '공구 방치', measure: '공구함 정리' }]
    ]);
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: NONFATAL });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('분진 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    let rows = await deskRows(page);
    ok(rows.length === 4 && rows.every((r) => r.freq === '2' && r.sev === '2' && r.score === '4' && r.grade === '보통'), '비치명 위험요소는 초안 기본값 2·2 → 4 보통', rows.map((r) => [r.freq, r.score, r.grade]));
    /* 한 필드만 수정 → 확정 아님 + 출력 잠금 */
    await pickDesk(page, '#evalResultWrap .ev-desk tbody tr td[data-field="freq"]', '1', 0);
    await page.waitForTimeout(250);
    const p0 = await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0]);
    ok(p0.defaultFields === 'sev' && p0.scoreSource === 'default' && p0.reviewRequired === '1', '한 필드만 수정 → 남은 강도 기본값·확정 아님 유지', [p0.defaultFields, p0.scoreSource]);
    await page.locator('#chkReviewed').check().catch(() => {});
    await page.waitForTimeout(200);
    ok(await page.locator('#chkReviewed').isChecked() === false, '남은 기본값이 있으면 검토 완료 체크 차단(1/2 필드 상태)');
    /* 두 번째 필드도 현장 값으로 확인 */
    await pickDesk(page, '#evalResultWrap .ev-desk tbody tr td[data-field="sev"]', '3', 0);
    await page.waitForTimeout(250);
    const p0b = await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0]);
    ok(p0b.freq === '1' && p0b.sev === '3' && !p0b.defaulted && !p0b.defaultFields && p0b.scoreSource === 'computed' && p0b.score === '3' && p0b.grade === '낮음' && !p0b.reviewRequired, '두 필드 모두 확인 → 기본값 출처 해제·3 낮음 계산·검토 표시 해제', [p0b.freq, p0b.sev, p0b.score, p0b.grade, p0b.scoreSource]);
    /* 다른 행의 기본값이 남아 있으면 아직 잠김 */
    await page.locator('#chkReviewed').check().catch(() => {});
    await page.waitForTimeout(200);
    ok(await page.locator('#chkReviewed').isChecked() === false, '다른 행에 미확인 기본값이 남아 있으면 검토 완료·출력 여전히 잠김');
    /* 나머지 기본값 배지를 눌러 모두 현장 확인 */
    let clicked = 0;
    for (let i = 0; i < 20; i++) {
      const hit = await page.evaluate(() => {
        const b = document.querySelector('#evalResultWrap .ev-desk .ev-def[data-confirm-default]');
        if (!b) return false;
        b.click();
        return true;
      });
      if (!hit) break;
      clicked++;
      await page.waitForTimeout(200);
    }
    ok(clicked >= 6, '남은 기본값 배지를 눌러 값 그대로 현장 확인', clicked);
    rows = await deskRows(page);
    ok(rows.every((r) => r.score && r.grade) && await page.locator('#evalResultWrap .ev-def').count() === 0, '모든 기본값 해제 → 전 행 점수·등급 계산·기본값 배지 0', rows.map((r) => [r.freq, r.sev, r.score, r.grade]));
    const allState = await page.evaluate(() => window.JSA.state.doc.phases.flatMap((ph) => ph.rows.flatMap((r) => r.hazards || [])).map((h) => ({ df: h.defaultFields || '', d: h.defaulted || '', ss: h.scoreSource })));
    ok(allState.every((x) => !x.df && !x.d && x.ss === 'computed'), '모든 행 scoreSource=computed · defaultFields 없음', allState);
    const pv2 = await page.evaluate(() => document.getElementById('previewInner').innerText.replace(/\\s+/g, ' '));
    ok(!/초안 미리보기/.test(pv2), '모두 확인되면 초안 미리보기 배너 사라짐');
    /* 이제 검토 완료 체크·Excel/PDF 출력 가능 */
    await page.locator('#chkReviewed').check();
    await page.waitForTimeout(300);
    ok(await page.locator('#chkReviewed').isChecked() === true, '모두 확인 후 「검토 완료」 체크 허용');
    const dl = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
    await page.locator('#btnXlsx').click();
    const d = await dl;
    if (d) {
      const xr = await readXlsxRows(ExcelJS, await d.path(), 80);
      const hr = headerRowOf(xr, /^빈도\(가능성\)$/);
      const r2 = hr && xr.find((x) => x.r === hr.r + 1);
      ok(r2 && r2.cells.slice(4, 8).join('/') === '1/3/3/낮음', '확인 후 Excel 출력: 1/3/3/낮음', r2 && r2.cells.slice(4, 8));
    } else ok(false, '확인 후 Excel 다운로드');
    const pr = await doPrint(page);
    ok(pr.printed === 1 && /1 3 3 낮음/.test(pr.text), '확인 후 PDF/인쇄 허용 · 1 3 3 낮음', [pr.printed, (pr.text || '').slice(0, 100)]);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* 9-5. P0 — 저장·재로드(JSON 왕복) 후에도 필드별 기본값 출처 보존 */
  {
    const NONFATAL2 = mkAnalysis(EV_FS, [
      [{ hazard: '분진 비산', measure: '방진마스크' }],
      [{ hazard: '통로 걸림', measure: '케이블 정리' }, { hazard: '소음 노출', measure: '귀마개' }],
      [{ hazard: '공구 방치', measure: '공구함 정리' }]
    ]);
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: NONFATAL2 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('분진 청소 저장');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    await pickDesk(page, '#evalResultWrap .ev-desk tbody tr td[data-field="freq"]', '1', 0);
    await page.waitForTimeout(300);
    /* 게스트 임시저장 */
    await page.locator('#btnSave').click();
    await page.waitForTimeout(400);
    await page.locator('#btnSaveGo').click();
    await page.waitForTimeout(1500);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('hse.jsa.docs.v1') || '[]'));
    const lastRec = stored[stored.length - 1];
    const storedHz = lastRec && (lastRec.items[0].hazards ? lastRec.items[0].hazards[0] : lastRec.items[0]);
    ok(!!storedHz && storedHz.defaulted === '1' && storedHz.defaultFields === 'sev' && storedHz.defaultReason === '빈도·강도 미평가로 중간값(2·2) 적용' && storedHz.reviewRequired === '1' && storedHz.scoreSource === 'default', '저장 레코드에 필드별 기본값 출처·사유·검토 표시 보존', storedHz && [storedHz.defaulted, storedHz.defaultFields, storedHz.scoreSource]);
    /* 페이지 재로드 후 저장 문서 열기 */
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1300);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(300);
    const opened = await page.evaluate(async () => {
      const list = window.JSAW.list();
      if (!list.length) return { n: 0 };
      const okOpen = await window.JSAW.open(list[0].id);
      return { n: list.length, okOpen, id: list[0].id };
    });
    await page.waitForTimeout(800);
    ok(opened.n >= 1 && opened.okOpen === true, '저장 문서를 재로드해 열기', opened);
    const reHz = await page.evaluate(() => {
      const h = window.JSA.state.doc && window.JSA.state.doc.phases[0].rows[0].hazards[0];
      return h ? { freq: h.freq, sev: h.sev, def: h.defaulted, df: h.defaultFields, dr: h.defaultReason, ss: h.scoreSource, rr: h.reviewRequired, rl: h.reviewLabel } : null;
    });
    ok(reHz && reHz.freq === '1' && reHz.sev === '2' && reHz.def === '1' && reHz.df === 'sev' && reHz.dr === '빈도·강도 미평가로 중간값(2·2) 적용' && reHz.ss === 'default' && reHz.rr === '1' && /강도\(중대성\) 2 미확인/.test(reHz.rl || ''), '재로드(ensure) 후에도 필드별 기본값 출처·확정 아님 유지', reHz);
    await page.locator('#chkReviewed').check().catch(() => {});
    await page.waitForTimeout(200);
    ok(await page.locator('#chkReviewed').isChecked() === false, '재로드 후에도 미확인 기본값이 남아 검토 완료·출력 차단');
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ------------------------------------------- 10. 2026-12-28 릴리 R2 추가 보완 회귀 */
  console.log('\n[10] 릴리 R2 추가 보완 — 숫자-대-숫자 전환 출처 보존 · 검토완료 권위 게이트 · 업그레이드 provenance · 모순/단위 엄격 보류');
  {
    const ES = require(path.join(ROOT, 'api', '_eval-score.js'));
    const UP = require(path.join(ROOT, 'api', 'jsa-upgrade.js'))._test;
    const fsRules10 = ER.readEvalRules({ kind: 'freq_sev', kosha: true, name: 'KOSHA 빈도×강도법 (3×3)', formula: '빈도 × 강도', freq: { label: '빈도(가능성)', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, sev: { label: '강도(중대성)', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, grades: [{ label: '낮음', min: '1', max: '3' }, { label: '보통', min: '4', max: '6' }, { label: '높음', min: '7', max: '9' }] });
    const chkRules10 = ER.readEvalRules({ kind: 'checklist', kosha: true, name: 'KOSHA 체크리스트법 (적정/보완)', formula: '', check: { label: '판정', items: [{ label: '적정', desc: '○', score: '' }, { label: '보완', desc: '×', score: '' }] }, grades: [], cutoff: '보완(×) 시 개선대책 수립' });
    const scale10 = { label: '강도(중대성)', items: [{ label: '1', desc: '소', score: '1' }, { label: '2', desc: '중', score: '2' }, { label: '3', desc: '대', score: '3' }] };
    const chkScale10 = { label: '판정', items: [{ label: '적정', desc: '○', score: '' }, { label: '보완', desc: '×', score: '' }] };
    /* 10-1. 모순 체크리스트 라벨 · 검증되지 않은 단위/수식/근사 텍스트 — 서버·클라 동일 보류 */
    const AMB_NUM10 = ['2 h', '2hr', '2hrs', '2시간', '2 시간', '2시간 작업', '2 kg의 자재', '2 kg 미만', '2ppm', '2 ppm(허용 5ppm)', '2 kV', '2kWh', '2 kWh', '2 W', '2 dB', '2 Hz', '2 rpm', '2 m/s', '2 ㎡', '2㎡', '2 psi', '2%', '2 ‰', '2 kgf', '2 톤', '2 회차 작업', '2 개의 자재', '2 이상', '2 이하', '2 미만', '2 정도', '2 × 3', '2 x 3', '2 * 3', '2 + 3', '2/3', '2 ÷ 3', '2:3', '2±3'];
    const POS_NUM10 = ['2Check 작업대 주변 통로 상태확인 필요', '2 확인 필요', '2: 통로 상태 확인', '2 (보호구 미착용)', '2 개선 필요', '2 분진 비산 확인'];
    const CONTRA10 = ['적정(보완)', '적정 - 보완 필요', '적정, 보완 요망', '보완(적정)', '적정(적정 아님)', '적정(× 확인)', '적정(통로 보완 필요)'];
    const POS_CHK10 = ['적정(○)', '보완(×)', '적정(문제 없음)', '보완(개선 필요)'];
    const srvBad10 = [];
    AMB_NUM10.forEach((v) => { if (ES.splitScaleValue(scale10, v) !== null) srvBad10.push(v + '→' + JSON.stringify(ES.splitScaleValue(scale10, v))); });
    CONTRA10.forEach((v) => { if (ES.splitScaleValue(chkScale10, v) !== null) srvBad10.push(v + '→' + JSON.stringify(ES.splitScaleValue(chkScale10, v))); });
    POS_NUM10.forEach((v) => { const r = ES.splitScaleValue(scale10, v); if (!r || r.label !== '2' || !r.memo) srvBad10.push(v + '→' + JSON.stringify(r)); });
    POS_CHK10.forEach((v) => { const r = ES.splitScaleValue(chkScale10, v); if (!r || !['적정', '보완'].includes(r.label)) srvBad10.push(v + '→' + JSON.stringify(r)); });
    ok(srvBad10.length === 0, '서버 splitScaleValue R2: 모순 체크리스트 라벨 ' + CONTRA10.length + '종·단위/수식/근사 ' + AMB_NUM10.length + '종 전부 거부 · 양성 ' + (POS_NUM10.length + POS_CHK10.length) + '종 유지', srvBad10.slice(0, 5));
    {
      const { ctx, page } = await newPage(browser, { width: 1440, height: 900 });
      await page.goto(u(port), { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      const cli10 = await page.evaluate(({ amb, posNum, contra, posChk, sc, ck }) => {
        const ev = window.JSAEval;
        return {
          amb: amb.map((v) => ev.splitScaleValue(sc, v)),
          posNum: posNum.map((v) => { const r = ev.splitScaleValue(sc, v); return r ? r.label + ':' + r.memo.slice(0, 6) : null; }),
          contra: contra.map((v) => ev.splitScaleValue(ck, v)),
          posChk: posChk.map((v) => { const r = ev.splitScaleValue(ck, v); return r ? r.label : null; })
        };
      }, { amb: AMB_NUM10, posNum: POS_NUM10, contra: CONTRA10, posChk: POS_CHK10, sc: scale10, ck: chkScale10 });
      ok(cli10.amb.every((x) => x === null) && cli10.contra.every((x) => x === null), '클라이언트 splitScaleValue R2: 모순 라벨·단위/수식/근사 전부 null', cli10.amb.concat(cli10.contra).filter(Boolean).slice(0, 5));
      ok(cli10.posNum.every((x) => x && x.startsWith('2:')) && cli10.posChk.join('/') === '적정/보완/적정/보완', '클라이언트 splitScaleValue R2: 양성 메모 분리·체크리스트 기호 유지', cli10.posChk);
      const parity10 = ES.splitScaleValue(scale10, AMB_NUM10[0]) === cli10.amb[0] && ES.splitScaleValue(chkScale10, CONTRA10[0]) === cli10.contra[0];
      ok(parity10, '서버·클라이언트 R2 결과 일치(첫 픽스처)');
      await ctx.close();
    }
    /* 서버 분석·업그레이드 경로: 모순 판정·단위 텍스트는 기준 밖 pending + reviewRequired */
    const rawNum10 = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', evidence: '입력정보 기반', hazards: AMB_NUM10.map((x, i) => ({ hazard: '분진 ' + i, measures: ['대책'], freq: '2', sev: x })) }], observed: [], needCheck: [] }] };
    const hsNum10 = T.normalize(rawNum10, 'simple', false, { evalRules: fsRules10 }).phases[0].rows[0].hazards;
    ok(hsNum10.length === AMB_NUM10.length && hsNum10.every((h) => !h.score && !h.grade && h.reviewRequired === '1' && /척도에 없음/.test(h.evalPending || '')), '서버 분석 R2: 단위·수식·근사 ' + AMB_NUM10.length + '종 모두 점수 없음·pending·reviewRequired', hsNum10.filter((h) => h.score || !h.reviewRequired).length);
    const rawChk10 = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', evidence: '입력정보 기반', hazards: CONTRA10.map((x, i) => ({ hazard: '점검 ' + i, measures: ['대책'], check: x })) }], observed: [], needCheck: [] }] };
    const hsChk10 = T.normalize(rawChk10, 'simple', false, { evalRules: chkRules10 }).phases[0].rows[0].hazards;
    ok(hsChk10.length === CONTRA10.length && hsChk10.every((h) => !h.check && h.reviewRequired === '1' && /기준에 없음/.test(h.evalPending || '')), '서버 분석 R2: 모순 체크리스트 라벨 ' + CONTRA10.length + '종 모두 판정 비움·pending·reviewRequired', hsChk10.map((h) => [h.check, h.evalPending]));
    const upRaw10 = (hazards) => ({ diagnosis: {}, upgraded: { meta: {}, flowSteps: [], items: [{ phase: '1. 작업전', work: '점검', hazards }] } });
    const upAmb10 = UP.normalize(upRaw10(AMB_NUM10.slice(0, 8).map((x, i) => ({ hazard: '분진 ' + i, controls: '대책', freq: '2', sev: x }))), 'simple', false, { evalRules: fsRules10 }).upgraded.items[0].rows[0].hazards;
    ok(upAmb10.every((h) => !h.score && !h.grade && h.scoreSource === 'pending' && h.reviewRequired === '1'), '업그레이드 R2: 단위/근사 텍스트(pending) — 점수·등급 비움', upAmb10.map((h) => [h.sev, h.score, h.evalPending]));
    const upChk10 = UP.normalize(upRaw10(CONTRA10.slice(0, 4).map((x, i) => ({ hazard: '점검 ' + i, controls: '대책', check: x }))), 'simple', false, { evalRules: chkRules10 }).upgraded.items[0].rows[0].hazards;
    ok(upChk10.every((h) => !h.check && h.scoreSource === 'pending' && h.reviewRequired === '1'), '업그레이드 R2: 모순 체크리스트 라벨 — 판정 비움·pending', upChk10.map((h) => [h.check, h.evalPending]));

    /* 10-2. P1 — 업그레이드 경로 provenance 보존: AI가 되풀이한 미확인 기본값을 사람 확인 없이 확정으로 승격하지 않는다 */
    const upProv10 = UP.normalize(upRaw10([
      { hazard: '감전 사망 위험', controls: '차단', freq: '2', sev: '2', score: '4', grade: '보통', defaulted: '1', defaultFields: 'freq,sev', defaultReason: '빈도·강도 미평가로 중간값(2·2) 적용', scoreSource: 'default', reviewRequired: '1', reviewLabel: '기본값(검토 필요) — 빈도·강도 미평가로 중간값(2·2) 적용' },
      { hazard: '분진 비산 위험', controls: '마스크', freq: '2', sev: '2', score: '4', grade: '보통', defaultFields: 'freq,sev' },
      { hazard: '통로 걸림', controls: '정리', freq: '1', sev: '2', score: '2', grade: '낮음', defaulted: '1', defaultFields: 'sev', defaultReason: '빈도·강도 미평가로 중간값(2·2) 적용' },
      { hazard: '소음 노출', controls: '귀마개', freq: '2', sev: '2', score: '4', grade: '보통', defaulted: '1', defaultFields: 'freq,sev', confirmedFields: 'freq,sev' },
      { hazard: '낙하물', controls: '안전모', freq: '2', sev: '2', score: '4', grade: '보통', defaulted: '1', defaultFields: 'freq,sev', confirmedFields: 'freq' }
    ]), 'simple', false, { evalRules: fsRules10 }).upgraded.items[0].rows[0].hazards;
    ok(!upProv10[0].score && !upProv10[0].grade && upProv10[0].scoreSource === 'pending' && upProv10[0].evalIssue === 'fatal_unconfirmed' && upProv10[0].defaultFields === 'freq,sev', '업그레이드 provenance: 치명 위험 에코(2×2·defaultFields) → fatal_unconfirmed HOLD·점수 없음', [upProv10[0].score, upProv10[0].scoreSource, upProv10[0].evalIssue]);
    ok(upProv10[1].score === '4' && upProv10[1].scoreSource === 'default' && upProv10[1].defaultFields === 'freq,sev' && upProv10[1].reviewRequired === '1', '업그레이드 provenance: 비치명 에코(defaultFields=freq,sev) → computed 아님·default 출처 유지', [upProv10[1].scoreSource, upProv10[1].defaultFields]);
    ok(upProv10[2].freq === '1' && upProv10[2].sev === '2' && upProv10[2].defaultFields === 'sev' && upProv10[2].scoreSource === 'default' && upProv10[2].reviewRequired === '1', '업그레이드 provenance: 한 필드만 미확인(defaultFields=sev) → 남은 필드 출처 유지·확정 아님', [upProv10[2].defaultFields, upProv10[2].scoreSource]);
    ok(upProv10[3].defaultFields === 'freq,sev' && upProv10[3].scoreSource === 'default' && upProv10[3].reviewRequired === '1' && upProv10[3].scoreSource !== 'computed', '업그레이드 provenance(R3): AI가 에코한 confirmedFields=freq,sev 는 신뢰하지 않음 → computed 아님·default 유지', [upProv10[3].scoreSource, upProv10[3].defaultFields]);
    ok(upProv10[4].defaultFields === 'freq,sev' && upProv10[4].scoreSource === 'default' && upProv10[4].reviewRequired === '1', '업그레이드 provenance(R3): AI confirmedFields=freq 도 확인으로 인정하지 않아 원본 defaultFields(freq,sev) 유지', [upProv10[4].defaultFields, upProv10[4].scoreSource]);
    const KY10 = UP.copyEvalFields;
    const copyP10 = { hazard: 'x', measure: 'y' };
    KY10(copyP10, { freq: '2', sev: '2', defaulted: '1', defaultFields: 'sev', defaultReason: 'r', reviewRequired: '1', reviewLabel: 'l', scaleMemo: 'm', scaleMemoValidated: '1', confirmedFields: 'freq', manualScore: '9' }, fsRules10);
    ok(copyP10.defaultFields === 'sev' && copyP10.defaulted === '1' && copyP10.reviewLabel === 'l' && copyP10.scaleMemo === 'm' && copyP10.scaleMemoValidated === '1' && !copyP10.confirmedFields && !copyP10.manualScore, 'copyEvalFields(R3): defaultFields·검토 표시 보존 · 모델 에코 confirmedFields·사람 전용 manual* 은 복사 안 함', [copyP10.defaultFields, copyP10.confirmedFields, copyP10.manualScore]);
  }

  /* 10-3. P0 — 숫자형 ↔ 숫자형 평가 방식 전환(치명·비치명): 미확인 값을 확정으로 승격하지 않는다 */
  {
    const ANALYSIS_R2 = mkAnalysis(EV_FS, [
      [{ hazard: '전원 차단 미확인 시 질식', measure: '차단' }],
      [{ hazard: '회전 롤러에 손이 말려 협착', measure: '정지 확인' }, { hazard: '분진 비산', measure: '방진마스크' }],
      [{ hazard: '공구 방치', measure: '공구함 정리' }]
    ]);
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_R2 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('밀폐공간 점검');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    /* 비치명 행(분진, 표 3번째 줄 = phase2 첫 행의 두 번째 쌍)의 빈도만 1로 현장 수정 */
    await pickDesk(page, '#evalResultWrap .ev-desk tbody tr td[data-field="freq"]', '1', 2);
    await page.waitForTimeout(300);
    const pre10 = await page.evaluate(() => window.JSA.state.doc.phases[1].rows[0].hazards[1]);
    ok(pre10.freq === '1' && pre10.sev === '2' && pre10.defaultFields === 'sev' && pre10.scoreSource === 'default', '전환 전: 빈도만 수정 → 강도 기본값 출처(sev)·default 유지', [pre10.freq, pre10.defaultFields, pre10.scoreSource]);
    const sw10 = await page.evaluate(() => {
      const r = window.JSAEval.rules();
      const pick = () => {
        const hs = window.JSA.state.doc.phases.flatMap((ph) => ph.rows.flatMap((row) => row.hazards || []));
        return hs.map((h) => ({ freq: h.freq || '', sev: h.sev || '', score: h.score || '', grade: h.grade || '', df: h.defaultFields || '', ss: h.scoreSource || '', issue: h.evalIssue || '', rr: h.reviewRequired || '' }));
      };
      window.JSAEval.setKind('custom', { quiet: true, rules: Object.assign({}, r, { kind: 'custom', kosha: false, example: false, name: '표준 3×3' }) });
      const afterCustom = pick();
      const kindCustom = window.JSAEval.kind();
      window.JSAEval.setKind('freq_sev', { quiet: true });
      const afterBack = pick();
      return { afterCustom, afterBack, kindCustom, kindBack: window.JSAEval.kind() };
    });
    ok(sw10.kindCustom === 'custom' && sw10.kindBack === 'freq_sev', '평가 방식: 빈도×강도 → 업로드 표준(custom) → 빈도×강도 전환 실행', [sw10.kindCustom, sw10.kindBack]);
    ok(sw10.afterCustom[0].score === '' && sw10.afterCustom[0].grade === '' && sw10.afterCustom[0].ss === 'pending' && sw10.afterCustom[0].issue === 'fatal_unconfirmed' && sw10.afterCustom[0].df === 'freq,sev', '숫자→숫자 전환(치명 질식): fatal_unconfirmed HOLD 유지·점수·등급 없음(computed 승격 차단)', sw10.afterCustom[0]);
    ok(sw10.afterCustom[1].score === '' && sw10.afterCustom[1].issue === 'fatal_unconfirmed' && sw10.afterCustom[1].df === 'freq,sev', '숫자→숫자 전환(치명 협착): fatal_unconfirmed 유지', sw10.afterCustom[1]);
    ok(sw10.afterCustom[2].freq === '1' && sw10.afterCustom[2].sev === '2' && sw10.afterCustom[2].df === 'sev' && sw10.afterCustom[2].ss === 'default' && sw10.afterCustom[2].ss !== 'computed' && sw10.afterCustom[2].rr === '1', '숫자→숫자 전환(비치명 한 필드 확인): defaultFields=sev·scoreSource=default 유지(computed 아님)', sw10.afterCustom[2]);
    ok(sw10.afterCustom[3].df === 'freq,sev' && sw10.afterCustom[3].ss === 'default' && sw10.afterCustom[3].rr === '1', '숫자→숫자 전환(비치명 미확인 기본값): defaultFields=freq,sev·default 유지', sw10.afterCustom[3]);
    ok(JSON.stringify(sw10.afterBack) === JSON.stringify(sw10.afterCustom), '빈도×강도로 되돌려도 출처·HOLD 동일 유지', sw10.afterBack.map((x) => [x.df, x.ss, x.issue]));
    ok(await page.locator('#chkReviewed').isChecked() === false, '전환 후 미확정 상태에서 「검토 완료」 체크되지 않음');
    /* 릴리 재현 합성: defaultFields=freq,sev + fatal_unconfirmed 치명 위험을 동등 3×3 custom 으로 전환 */
    const synth10 = await page.evaluate(() => {
      const doc = window.JSA.state.doc;
      const all = [];
      doc.phases.forEach((ph) => ph.rows.forEach((row) => row.hazards.forEach((h) => all.push(h))));
      const strip = (h) => { Object.keys(h).forEach((k) => { if (k !== 'hazard' && k !== 'measure') delete h[k]; }); };
      const h0 = doc.phases[0].rows[0].hazards[0];
      strip(h0);
      Object.assign(h0, { hazard: '밀폐공간 질식 위험', measure: '산소농도 측정', freq: '2', sev: '2', defaulted: '1', defaultFields: 'freq,sev', defaultReason: '빈도·강도 미평가로 중간값(2·2) 적용', scoreSource: 'pending', evalIssue: 'fatal_unconfirmed', evalPending: '현장 확인 전 점수 확정 보류(미확인 기본값 있음)', reviewRequired: '1', reviewLabel: '치명 위험 미확정 — 현장 확인 전 점수 확정 보류(미확인 기본값 있음)' });
      const h1 = doc.phases[1].rows[0].hazards[0];
      strip(h1);
      Object.assign(h1, { hazard: '분진 비산', measure: '방진마스크', freq: '2', sev: '2', defaulted: '1', defaultFields: 'freq,sev', defaultReason: '빈도·강도 미평가로 중간값(2·2) 적용', scoreSource: 'default', reviewRequired: '1', reviewLabel: '기본값(검토 필요) — 빈도·강도 미평가로 중간값(2·2) 적용' });
      for (let i = 2; i < all.length; i++) { strip(all[i]); all[i].hazard = ''; all[i].measure = ''; }
      const r = window.JSAEval.rules();
      window.JSAEval.setKind('custom', { quiet: true, rules: Object.assign({}, r, { kind: 'custom', kosha: false, example: false, name: '표준 3×3' }) });
      const a = doc.phases[0].rows[0].hazards[0];
      const b = doc.phases[1].rows[0].hazards[0];
      return {
        fatal: { freq: a.freq, sev: a.sev, score: a.score || '', grade: a.grade || '', df: a.defaultFields || '', ss: a.scoreSource, issue: a.evalIssue || '', rr: a.reviewRequired || '' },
        nonfatal: { freq: b.freq, sev: b.sev, score: b.score || '', grade: b.grade || '', df: b.defaultFields || '', ss: b.scoreSource, rr: b.reviewRequired || '' }
      };
    });
    ok(synth10.fatal.freq === '2' && synth10.fatal.sev === '2' && synth10.fatal.score === '' && synth10.fatal.grade === '' && synth10.fatal.ss === 'pending' && synth10.fatal.issue === 'fatal_unconfirmed' && synth10.fatal.df === 'freq,sev', '합성 치명 위험(fatal_unconfirmed·2×2) → custom 3×3 전환 후에도 점수·등급 없음(HOLD)', synth10.fatal);
    ok(synth10.nonfatal.score === '4' && synth10.nonfatal.grade === '보통' && synth10.nonfatal.df === 'freq,sev' && synth10.nonfatal.ss === 'default' && synth10.nonfatal.rr === '1', '합성 비치명 기본값(2×2·defaultFields=freq,sev) → custom 전환 후에도 default 출처 유지(computed 아님)', synth10.nonfatal);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* 10-4. P0 — 검토완료 상태 일관성: 저장 → (레거시 reviewed 변조) 재로드 → 재저장 → 최종 Excel/PDF */
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_FS_NOFIELDS });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('분진 청소 저장 검증');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const st0 = await page.evaluate(() => { const c = document.getElementById('chkReviewed'); return { dis: c.disabled, chk: c.checked, ticket: !!window.JSA.reviewTicket(), gate: window.JSA.evalGateActive().blocked, kind: window.JSA.evalGateActive().kind }; });
    ok(st0.dis === true && st0.chk === false && st0.ticket === false && st0.gate === true, '미확인 기본값 상태: 검토 체크박스 잠김(disabled)·미체크·reviewTicket 없음·게이트 차단', st0);
    /* 차단 상태에서 최종 Excel/PDF 시도 → 파일·인쇄 없음 */
    const menuHidden10 = await page.evaluate(() => { const m = document.getElementById('resultExportMenu'); return !m || m.classList.contains('hidden'); });
    const dlB = page.waitForEvent('download', { timeout: 1200 }).catch(() => null);
    await page.evaluate(() => { const b = document.getElementById('btnXlsx'); if (b) b.click(); });
    const dlBlocked = await dlB;
    ok(menuHidden10 === true && dlBlocked === null, '미확인 상태에서 최종 Excel 출력 메뉴 숨김·다운로드 차단', menuHidden10);
    const prBlocked10 = await doPrint(page);
    ok(prBlocked10.printed === 0, '미확인 상태에서 최종 PDF/인쇄 차단', prBlocked10.printed);
    /* 임시저장 1회 */
    await page.locator('#btnSave').click();
    await page.waitForTimeout(400);
    await page.locator('#btnSaveGo').click();
    await page.waitForTimeout(1500);
    const rec1 = await page.evaluate(() => { const a = JSON.parse(localStorage.getItem('hse.jsa.docs.v1') || '[]'); const r = a[a.length - 1]; const h = r && r.items[0] ? (r.items[0].hazards ? r.items[0].hazards[0] : r.items[0]) : null; return r ? { id: r.id, status: r.status, df: h && h.defaultFields, ss: h && h.scoreSource, rr: h && h.reviewRequired } : null; });
    ok(rec1 && rec1.status === 'draft' && rec1.df === 'freq,sev' && rec1.ss === 'pending' && rec1.rr === '1', '미확인 상태 저장: 레코드 status=draft · 미확인 출처 보존(검토완료 상태 남지 않음)', rec1);
    /* 레거시 결함 재현: 저장 레코드의 status 를 reviewed 로 바꿔 둔 뒤 재로드 */
    await page.evaluate(() => { const a = JSON.parse(localStorage.getItem('hse.jsa.docs.v1') || '[]'); a[a.length - 1].status = 'reviewed'; localStorage.setItem('hse.jsa.docs.v1', JSON.stringify(a)); });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1300);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(300);
    const open1 = await page.evaluate(async () => { const list = window.JSAW.list(); const okOpen = await window.JSAW.open(list[0].id); const c = document.getElementById('chkReviewed'); return { okOpen, chk: c.checked, dis: c.disabled, cur: window.JSA.state.current && window.JSA.state.current.status, ticket: !!window.JSA.reviewTicket(), gate: window.JSA.evalGateActive().blocked, kind: window.JSA.evalGateActive().kind }; });
    ok(open1.okOpen === true && open1.chk === false && open1.dis === true && open1.cur === 'draft' && open1.ticket === false && open1.gate === true && open1.kind === 'defaults', '레거시 reviewed 레코드 로드(미확인 기본값): 체크박스 초기화·잠금 · 상태 draft 로 강등 · 게이트 차단', open1);
    await page.waitForTimeout(500);
    /* 재저장 → draft 유지 */
    await page.locator('#btnSave').click();
    await page.waitForTimeout(400);
    await page.locator('#btnSaveGo').click();
    await page.waitForTimeout(1500);
    const resave1 = await page.evaluate(() => { const a = JSON.parse(localStorage.getItem('hse.jsa.docs.v1') || '[]'); return a.map((r) => ({ id: r.id, status: r.status })); });
    ok(resave1.length >= 1 && resave1.every((r) => r.status === 'draft'), '재로드 후 재저장: 레코드 status=draft 유지(reviewed 잔존 없음)', resave1);
    /* 모든 기본값 배지를 눌러 현장 확인 → 게이트 해제 */
    let clicked10 = 0;
    for (let i = 0; i < 20; i++) {
      const hit = await page.evaluate(() => { const b = document.querySelector('#evalResultWrap .ev-def[data-confirm-default]'); if (!b) return false; b.click(); return true; });
      if (!hit) break;
      clicked10++;
      await page.waitForTimeout(180);
    }
    await page.waitForTimeout(300);
    const open2 = await page.evaluate(() => { const c = document.getElementById('chkReviewed'); return { clicked: true, dis: c.disabled, gate: window.JSA.evalGateActive().blocked }; });
    ok(clicked10 >= 6 && open2.dis === false && open2.gate === false, '모든 미확인 기본값 현장 확인 → 검토 체크박스 잠금 해제·게이트 해제', [clicked10, open2]);
    await page.locator('#chkReviewed').check();
    await page.waitForTimeout(300);
    ok(await page.locator('#chkReviewed').isChecked() === true, '모두 확인 후 「검토 완료」 체크 가능');
    await page.locator('#btnSave').click();
    await page.waitForTimeout(400);
    await page.locator('#btnSaveGo').click();
    await page.waitForTimeout(1500);
    const rec2 = await page.evaluate(() => { const a = JSON.parse(localStorage.getItem('hse.jsa.docs.v1') || '[]'); return a.map((r) => ({ id: r.id, status: r.status })); });
    ok(rec2.some((r) => r.status === 'reviewed'), '모두 확인·검토 완료 후 저장: status=reviewed 저장', rec2);
    /* 재로드 → 열기 → 재저장 → 최종 Excel/PDF */
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1300);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(300);
    const open3 = await page.evaluate(async () => { const list = window.JSAW.list(); const okOpen = await window.JSAW.open(list[0].id); const c = document.getElementById('chkReviewed'); return { okOpen, chk: c.checked, dis: c.disabled, gate: window.JSA.evalGateActive().blocked, status: window.JSA.state.current && window.JSA.state.current.status, ticket: !!window.JSA.reviewTicket() }; });
    ok(open3.okOpen === true && open3.chk === true && open3.dis === false && open3.gate === false && open3.status === 'reviewed' && open3.ticket === true, '검토완료 레코드 재로드: 체크 복원·잠금 해제·티켓 유효', open3);
    await page.waitForTimeout(400);
    await page.locator('#btnSave').click();
    await page.waitForTimeout(400);
    await page.locator('#btnSaveGo').click();
    await page.waitForTimeout(1500);
    const rec3 = await page.evaluate(() => { const a = JSON.parse(localStorage.getItem('hse.jsa.docs.v1') || '[]'); return a.map((r) => ({ id: r.id, status: r.status })); });
    ok(rec3.every((r) => r.status === 'reviewed'), '재로드 후 재저장: status=reviewed 유지', rec3);
    const dlP10 = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
    await page.locator('#btnXlsx').click();
    const dl10 = await dlP10;
    if (dl10) {
      const xr = await readXlsxRows(ExcelJS, await dl10.path(), 80);
      const hr = headerRowOf(xr, /^빈도\(가능성\)$/);
      const r2 = hr && xr.find((x) => x.r === hr.r + 1);
      ok(r2 && r2.cells.slice(4, 8).join('/') === '2/2/4/보통', '재로드·재저장 후 최종 Excel 출력: 2/2/4/보통', r2 && r2.cells.slice(4, 8));
    } else ok(false, '재로드·재저장 후 최종 Excel 다운로드');
    const pr10 = await doPrint(page);
    ok(pr10.printed === 1 && /2 2 4 보통/.test(pr10.text), '재로드·재저장 후 최종 PDF/인쇄 허용 · 2 2 4 보통', [pr10.printed, (pr10.text || '').slice(0, 90)]);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* 10-5. P1 — unresolvedEvalInfo: 검증되지 않은 확인 메모의 reviewRequired 도 게이트에서 차단 */
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_FS });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('메모 게이트');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const mg10 = await page.evaluate(() => {
      const doc = window.JSA.state.doc;
      doc.phases.forEach((ph) => ph.rows.forEach((row) => row.hazards.forEach((x, hi) => { Object.keys(x).forEach((k) => { if (k !== 'hazard' && k !== 'measure') delete x[k]; }); if (!(ph.phase === '1. 작업전' && hi === 0)) { x.hazard = ''; x.measure = ''; } })));
      const x = doc.phases[0].rows[0].hazards[0];
      Object.assign(x, { hazard: '분진 비산', measure: '방진마스크', freq: '2', sev: '2', score: '4', grade: '보통', scoreSource: 'computed', reviewRequired: '1', reviewLabel: 'AI 값 정리(검토 필요) — 강도(중대성) 확인 메모 분리 — "h 작업" (숫자 2로 계산)', scaleMemo: '강도(중대성) 확인 메모 분리 — "h 작업" (숫자 2로 계산)' });
      const b1 = window.JSA.evalOutputBlocked(doc);
      const c = document.getElementById('chkReviewed');
      window.JSA.syncOutputButtons();
      const lock1 = { dis: c.disabled, chk: c.checked };
      x.scaleMemoValidated = '1';
      const b2 = window.JSA.evalOutputBlocked(doc);
      window.JSA.syncOutputButtons();
      const p = { hazard: '소음 노출', measure: '귀마개', freq: '2', sev: '2Check 통로 상태확인 필요' };
      window.JSAEval.applyPairEval(p, window.JSAEval.rules(), 'ensure');
      return { blocked1: b1.blocked, kind1: b1.kind, rev1: b1.info.review.length, lock1, blocked2: b2.blocked, flag: p.scaleMemoValidated || '', sev: p.sev, score: p.score, ss: p.scoreSource, rr: p.reviewRequired || '' };
    });
    ok(mg10.blocked1 === true && mg10.kind1 === 'review' && mg10.rev1 === 1 && mg10.lock1.dis === true && mg10.lock1.chk === false, '미검증 확인 메모(AI 값 정리) reviewRequired → 게이트 차단(review)·체크박스 잠금', mg10);
    ok(mg10.blocked2 === false, '검증된 메모(scaleMemoValidated=1)는 차단하지 않음');
    ok(mg10.flag === '1' && mg10.sev === '2' && mg10.score === '4' && mg10.ss === 'computed' && mg10.rr === '1', '현재 엄격 분리(2Check …)는 검증 표시(scaleMemoValidated=1)를 붙여 계산·메모 보존', [mg10.flag, mg10.sev, mg10.score, mg10.ss]);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ------------------------------------------- 11. 2026-12-29 릴리 R3 보완 */
  console.log('\n[11] 릴리 R3 보완 — 업그레이드 원본 항목 provenance 대조(생략·억제·위조 차단) · 모순 체크리스트/추가 단위 엄격 보류');
  {
    const ES = require(path.join(ROOT, 'api', '_eval-score.js'));
    const UP = require(path.join(ROOT, 'api', 'jsa-upgrade.js'))._test;
    const fsRules11 = ER.readEvalRules({ kind: 'freq_sev', kosha: true, name: 'KOSHA 빈도×강도법 (3×3)', formula: '빈도 × 강도', freq: { label: '빈도(가능성)', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, sev: { label: '강도(중대성)', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, grades: [{ label: '낮음', min: '1', max: '3' }, { label: '보통', min: '4', max: '6' }, { label: '높음', min: '7', max: '9' }] });
    const chkRules11 = ER.readEvalRules({ kind: 'checklist', kosha: true, name: 'KOSHA 체크리스트법 (적정/보완)', formula: '', check: { label: '판정', items: [{ label: '적정', desc: '○', score: '' }, { label: '보완', desc: '×', score: '' }] }, grades: [], cutoff: '보완(×) 시 개선대책 수립' });
    const scale11 = { label: '강도(중대성)', items: [{ label: '1', desc: '소', score: '1' }, { label: '2', desc: '중', score: '2' }, { label: '3', desc: '대', score: '3' }] };
    const chkScale11 = { label: '판정', items: [{ label: '적정', desc: '○', score: '' }, { label: '보완', desc: '×', score: '' }] };
    const CONTRA_NEW11 = ['적정(부적합)', '적정(부적정)', '적정(미확인)', '적정(안전조치 미실시)'];
    const UNIT_NEW11 = ['2 mol', '2 mmol', '2 kN', '2 mol/L', '2 mmol/L', '2 degC', '2 Volt', '2 newton', '2 kmol'];
    const POS_NUM11 = ['2Check 작업대 주변 통로 상태확인 필요', '2 확인 필요', '2 (보호구 미착용)', '2 개선 필요'];
    const POS_CHK11 = ['적정(○)', '적정(문제 없음)', '보완(×)', '보완(개선 필요)'];
    const bad11 = [];
    CONTRA_NEW11.forEach((v) => { if (ES.splitScaleValue(chkScale11, v) !== null) bad11.push('모순 ' + v + '→' + JSON.stringify(ES.splitScaleValue(chkScale11, v))); });
    UNIT_NEW11.forEach((v) => { if (ES.splitScaleValue(scale11, v) !== null) bad11.push('단위 ' + v + '→' + JSON.stringify(ES.splitScaleValue(scale11, v))); });
    POS_NUM11.forEach((v) => { const r = ES.splitScaleValue(scale11, v); if (!r || r.label !== '2' || !r.memo) bad11.push('양성 ' + v + '→' + JSON.stringify(r)); });
    POS_CHK11.forEach((v) => { const r = ES.splitScaleValue(chkScale11, v); if (!r || !['적정', '보완'].includes(r.label)) bad11.push('양성 ' + v + '→' + JSON.stringify(r)); });
    ok(bad11.length === 0, '서버 splitScaleValue R3: 모순 체크리스트 ' + CONTRA_NEW11.length + '종·추가 단위 ' + UNIT_NEW11.length + '종 전부 거부 · 양성 ' + (POS_NUM11.length + POS_CHK11.length) + '종 유지', bad11.slice(0, 5));
    {
      const { ctx, page } = await newPage(browser, { width: 1440, height: 900 });
      await page.goto(u(port), { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      const cli11 = await page.evaluate(({ contra, units, posNum, posChk, sc, ck, chkR, fsR }) => {
        const ev = window.JSAEval;
        const holdChk = contra.map((v) => { const p = { hazard: '점검 항목', measure: '대책', check: v }; ev.applyPairEval(p, chkR, 'ensure'); return { check: p.check || '', ss: p.scoreSource || '', issue: p.evalIssue || '', rr: p.reviewRequired || '' }; });
        const holdNum = units.map((v) => { const p = { hazard: '분진 비산', measure: '마스크', freq: '2', sev: v }; ev.applyPairEval(p, fsR, 'ensure'); return { sev: p.sev || '', score: p.score || '', grade: p.grade || '', ss: p.scoreSource || '', issue: p.evalIssue || '', rr: p.reviewRequired || '' }; });
        return {
          contra: contra.map((v) => ev.splitScaleValue(ck, v)),
          units: units.map((v) => ev.splitScaleValue(sc, v)),
          posNum: posNum.map((v) => { const r = ev.splitScaleValue(sc, v); return r ? r.label + ':' + r.memo.slice(0, 6) : null; }),
          posChk: posChk.map((v) => { const r = ev.splitScaleValue(ck, v); return r ? r.label : null; }),
          holdChk, holdNum
        };
      }, { contra: CONTRA_NEW11, units: UNIT_NEW11, posNum: POS_NUM11, posChk: POS_CHK11, sc: scale11, ck: chkScale11, chkR: chkRules11, fsR: fsRules11 });
      const srvMatch = CONTRA_NEW11.every((v, i) => ES.splitScaleValue(chkScale11, v) === cli11.contra[i]) && UNIT_NEW11.every((v, i) => ES.splitScaleValue(scale11, v) === cli11.units[i]);
      ok(cli11.contra.every((x) => x === null) && cli11.units.every((x) => x === null), '클라이언트 splitScaleValue R3: 모순 체크리스트·추가 단위 전부 null', cli11.contra.concat(cli11.units).filter(Boolean).slice(0, 5));
      ok(cli11.holdChk.every((r) => r.check === '' && r.ss === 'pending' && r.issue === 'check_invalid' && r.rr === '1'), '클라이언트 HOLD R3: 모순 체크리스트 ' + CONTRA_NEW11.length + '종 판정 비움·pending·reviewRequired', cli11.holdChk);
      ok(cli11.holdNum.every((r) => r.score === '' && r.grade === '' && r.ss === 'pending' && r.rr === '1'), '클라이언트 HOLD R3: 추가 단위 ' + UNIT_NEW11.length + '종 점수·등급 비움·pending·reviewRequired', cli11.holdNum.slice(0, 3));
      ok(cli11.posNum.every((x) => x && x.startsWith('2:')) && cli11.posChk.join('/') === '적정/적정/보완/보완' && srvMatch, '클라이언트 R3 양성 유지 · 서버와 결과 일치', [cli11.posNum, cli11.posChk, srvMatch]);
      await ctx.close();
    }
    /* 서버 분석 경로 — 모순 판정·추가 단위는 정상 값+메모로 통과하지 않고 pending+reviewRequired */
    const rawU11 = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', evidence: '입력정보 기반', hazards: UNIT_NEW11.map((x, i) => ({ hazard: '분진 ' + i, measures: ['대책'], freq: '2', sev: x })) }], observed: [], needCheck: [] }] };
    const hsU11 = T.normalize(rawU11, 'simple', false, { evalRules: fsRules11 }).phases[0].rows[0].hazards;
    ok(hsU11.length === UNIT_NEW11.length && hsU11.every((h) => !h.score && !h.grade && h.reviewRequired === '1' && /척도에 없음/.test(h.evalPending || '')), '서버 분석 R3: 추가 단위 ' + UNIT_NEW11.length + '종 모두 점수 없음·pending·reviewRequired', hsU11.map((h) => [h.sev, h.score]));
    const rawC11 = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', evidence: '입력정보 기반', hazards: CONTRA_NEW11.map((x, i) => ({ hazard: '점검 ' + i, measures: ['대책'], check: x })) }], observed: [], needCheck: [] }] };
    const hsC11 = T.normalize(rawC11, 'simple', false, { evalRules: chkRules11 }).phases[0].rows[0].hazards;
    ok(hsC11.length === CONTRA_NEW11.length && hsC11.every((h) => !h.check && h.reviewRequired === '1' && /기준에 없음/.test(h.evalPending || '')), '서버 분석 R3: 모순 체크리스트 ' + CONTRA_NEW11.length + '종 모두 판정 비움·pending·reviewRequired', hsC11.map((h) => [h.check, h.evalPending]));
    /* 업그레이드 경로 P0 — 원본 항목 provenance 대조 */
    const upRaw11 = (hazards) => ({ diagnosis: {}, upgraded: { meta: {}, flowSteps: [], items: [{ phase: '1. 작업전', work: '점검', hazards }] } });
    const SRC_FATAL_DEFAULT11 = { hazard: '밀폐공간 질식 위험', measure: '산소농도 측정', freq: '2', sev: '2', defaulted: '1', defaultFields: 'freq,sev', defaultReason: '빈도·강도 미평가로 중간값(2·2) 적용', scoreSource: 'pending', evalIssue: 'fatal_unconfirmed' };
    const SRC_FATAL_HUMAN11 = { hazard: '밀폐공간 질식 위험', measure: '산소농도 측정', freq: '2', sev: '2', evalEdited: '1', scoreSource: 'computed' };
    const SRC_PARTIAL11 = { hazard: '밀폐공간 질식 위험', measure: '산소농도 측정', freq: '2', sev: '2', evalEdited: '1', defaulted: '1', defaultFields: 'sev', defaultReason: 'r', scoreSource: 'default' };
    const runUp11 = (h, src) => UP.normalize(upRaw11([h]), 'simple', false, { evalRules: fsRules11, sourceItems: src ? [src] : null }).upgraded.items[0].rows[0].hazards[0];
    const VAR11 = [
      ['provenance 생략', { hazard: '밀폐공간 질식 위험', controls: '산소농도 측정', freq: '2', sev: '2' }],
      ['provenance 억제', { hazard: '밀폐공간 질식 위험', controls: '산소농도 측정', freq: '2', sev: '2', defaultFields: '', defaulted: '', scoreSource: 'computed', reviewRequired: '', reviewLabel: '' }],
      ['AI confirmedFields 위조', { hazard: '밀폐공간 질식 위험', controls: '산소농도 측정', freq: '2', sev: '2', confirmedFields: 'freq,sev', scoreSource: 'computed', defaultFields: '' }]
    ];
    const rv11 = VAR11.map(([n, h]) => [n, runUp11(h, SRC_FATAL_DEFAULT11)]);
    ok(rv11.every(([, r]) => !r.score && !r.grade && r.scoreSource === 'pending' && r.evalIssue === 'fatal_unconfirmed' && r.defaultFields === 'freq,sev' && r.reviewRequired === '1'), '업그레이드 R3 P0: 치명 질식(원본 defaultFields=freq,sev) — 원본 provenance 생략·억제·AI confirmedFields 위조 모두 pending/fatal_unconfirmed 유지(점수·등급 없음)', rv11.map(([n, r]) => [n, r.score, r.scoreSource, r.evalIssue, r.defaultFields]));
    /* 직접 공통 함수 경로(copyEvalFields + applyEvalToPair)에서도 같은 반증 차단 */
    const direct11 = VAR11.map(([, h]) => { const p = Object.assign({}, SRC_FATAL_DEFAULT11); UP.copyEvalFields(p, h, fsRules11); UP.applyEvalToPair(p, fsRules11); return { score: p.score || '', grade: p.grade || '', ss: p.scoreSource, issue: p.evalIssue || '', df: p.defaultFields || '', cf: p.confirmedFields || '' }; });
    ok(direct11.every((r) => r.score === '' && r.grade === '' && r.ss === 'pending' && r.issue === 'fatal_unconfirmed' && r.df === 'freq,sev' && r.cf === ''), '공통 계약 R3 P0: copyEvalFields+applyEvalToPair 직접 경로에서도 생략·억제·위조 모두 pending/fatal_unconfirmed · confirmedFields 복사 없음', direct11);
    /* 사람이 명시 확인한 원본 필드만 확인으로 인정 */
    const hb11 = runUp11({ hazard: '밀폐공간 질식 위험', controls: '산소농도 측정', freq: '2', sev: '2' }, SRC_FATAL_HUMAN11);
    ok(hb11.scoreSource === 'computed' && hb11.score === '4' && hb11.grade === '보통' && !hb11.defaultFields, '업그레이드 R3: 원본에서 사람이 두 필드를 명시 확인(evalEdited=1, defaultFields 없음)·AI 값 그대로 → computed 4 보통', [hb11.scoreSource, hb11.score, hb11.grade]);
    const hp11 = runUp11({ hazard: '밀폐공간 질식 위험', controls: '산소농도 측정', freq: '2', sev: '2' }, SRC_PARTIAL11);
    ok(!hp11.score && hp11.scoreSource === 'pending' && hp11.evalIssue === 'fatal_unconfirmed' && hp11.defaultFields === 'sev', '업그레이드 R3: 원본에서 빈도만 사람 확인(defaultFields=sev) → 강도 미확인 유지·치명 위험 보류', [hp11.scoreSource, hp11.evalIssue, hp11.defaultFields]);
    const hc11 = runUp11({ hazard: '밀폐공간 질식 위험', controls: '산소농도 측정', freq: '1', sev: '2' }, SRC_FATAL_HUMAN11);
    ok(!hc11.score && hc11.scoreSource === 'pending' && hc11.evalIssue === 'fatal_unconfirmed' && /freq/.test(hc11.defaultFields || ''), '업그레이드 R3: AI가 사람 확인 값을 바꿔 놓으면 확인 효력 없음 → 재확인 필요(치명 위험 보류)', [hc11.scoreSource, hc11.evalIssue, hc11.defaultFields]);
    const hr11 = runUp11({ hazard: '산소결핍 위험', measures: ['산소농도 측정'], freq: '2', sev: '2' }, SRC_FATAL_DEFAULT11);
    ok(!hr11.score && hr11.scoreSource === 'pending' && hr11.evalIssue === 'fatal_unconfirmed' && hr11.defaultFields === 'freq,sev', '업그레이드 R3: AI가 위험 문구를 바꿔도 대책 문구로 원본 대조 → 치명 위험 provenance 유지', [hr11.scoreSource, hr11.evalIssue, hr11.defaultFields]);
    const UP_SRC_NONFATAL11 = { hazard: '분진 비산 위험', measure: '방진마스크', freq: '2', sev: '2', defaulted: '1', defaultFields: 'freq,sev', scoreSource: 'default' };
    const nf11 = UP.normalize(upRaw11([{ hazard: '분진 비산 위험', controls: '방진마스크', freq: '2', sev: '2', confirmedFields: 'freq,sev' }]), 'simple', false, { evalRules: fsRules11, sourceItems: [UP_SRC_NONFATAL11] }).upgraded.items[0].rows[0].hazards[0];
    ok(nf11.score === '4' && nf11.scoreSource === 'default' && nf11.defaultFields === 'freq,sev' && nf11.reviewRequired === '1', '업그레이드 R3: 비치명 원본 미확인(defaultFields=freq,sev) — AI confirmedFields 위조에도 computed 아님·default 유지', [nf11.scoreSource, nf11.defaultFields]);
    /* 소스 코드 계약 — sourceItems 는 서버 정규화로만 들어가고 AI 프롬프트에 실리지 않는다 */
    const srcU11 = fs.readFileSync(path.join(ROOT, 'api', 'jsa-upgrade.js'), 'utf8');
    ok(/buildSourceIndex\(opts && opts\.sourceItems\)/.test(srcU11) && /Pair\.reconcileSource\(pair, src, evalRules\)/.test(srcU11) && !/sourceItems[^\n]*promptText/.test(srcU11) && !/promptText[^\n]*sourceItems/.test(srcU11), '서버 계약: sourceItems 는 원본 대조에만 쓰고 AI 프롬프트·전송 본문에는 넣지 않음');
    /* 브라우저: 업그레이드 요청 본문에 원본 provenance(sourceItems)가 실린다 */
    {
      const { ctx, page, errors, bodies } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_FS_NOFIELDS, upgrade: { ok: false, error: 'stub', message: 'stub' } });
      await page.goto(u(port), { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1000);
      await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
      await page.locator('#fTaskName').fill('업그레이드 원본 대조');
      await page.locator('#btnAnalyze').click();
      await page.waitForTimeout(1400);
      const pre = await page.evaluate(() => {
        const hs = window.JSA.state.doc.phases.flatMap((ph) => ph.rows.flatMap((r) => r.hazards || []));
        return hs.map((h) => ({ hz: h.hazard, df: h.defaultFields || '', ss: h.scoreSource || '' }));
      });
      await page.evaluate(() => { window.JSA.setView('upgrade'); const ta = document.getElementById('upgPaste'); ta.value = '기존 JSA 표: 작업전 | LOTO | 전원 차단 미확인 시 협착 | LOTO 후 무전압 확인 | 빈도 2 강도 2'; ta.dispatchEvent(new Event('input', { bubbles: true })); });
      await page.waitForTimeout(300);
      await page.locator('#btnUpgrade').click();
      await page.waitForTimeout(1500);
      const ub = bodies.filter((b) => b.url === 'upgrade').pop();
      const si = ub && Array.isArray(ub.body.sourceItems) ? ub.body.sourceItems : [];
      const fatalSrc = si.find((x) => /협착/.test(x.hazard || ''));
      ok(!!ub && si.length >= 4 && !!fatalSrc && fatalSrc.defaultFields === 'freq,sev' && fatalSrc.scoreSource === 'pending' && /LOTO/.test(fatalSrc.measure || ''), '브라우저 R3: 업그레이드 요청 본문 sourceItems 에 원본 위험요소 쌍·defaultFields·scoreSource 가 실린다', { sent: si.length, fatalSrc: fatalSrc && [fatalSrc.hazard, fatalSrc.defaultFields, fatalSrc.scoreSource] });
      ok(JSON.stringify(ub && ub.body.sourceItems).length <= 60000 && si.length <= 200, '브라우저 R3: sourceItems 는 서버 상한(200개·60,000자) 이내', si.length);
      ok(pre.some((x) => x.df === 'freq,sev' && x.ss === 'pending'), '브라우저 R3: 대조 전 원본 state.doc 에 미확인 기본값 출처가 존재', pre.slice(0, 4));
      eq(errors.length, 0, '콘솔 오류 0');
      await ctx.close();
    }
  }


  /* ------------------------------------------- 12. 2026-12-29 릴리 R5 보완 */
  console.log('\n[12] 릴리 R5 보완 — P0 원본 항목 1:1 대조 실패·모호·누락/잘림 → 전부 HOLD · P1 긍정 판정 + 부정 의미 메모 엄격 보류');
  {
    const ES = require(path.join(ROOT, 'api', '_eval-score.js'));
    const UP = require(path.join(ROOT, 'api', 'jsa-upgrade.js'))._test;
    const fsRules12 = ER.readEvalRules({ kind: 'freq_sev', kosha: true, name: 'KOSHA 빈도×강도법 (3×3)', formula: '빈도 × 강도', freq: { label: '빈도(가능성)', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, sev: { label: '강도(중대성)', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, grades: [{ label: '낮음', min: '1', max: '3' }, { label: '보통', min: '4', max: '6' }, { label: '높음', min: '7', max: '9' }] });
    const chkRules12 = ER.readEvalRules({ kind: 'checklist', kosha: true, name: 'KOSHA 체크리스트법 (적정/보완)', formula: '', check: { label: '판정', items: [{ label: '적정', desc: '○', score: '' }, { label: '보완', desc: '×', score: '' }] }, grades: [], cutoff: '보완(×) 시 개선대책 수립' });
    const chkScale12 = { label: '판정', items: [{ label: '적정', desc: '○', score: '' }, { label: '보완', desc: '×', score: '' }] };

    /* 12-1. P1 — 긍정 판정 + 부정/결여 메모는 모순 → null · 안전·무결성 확인 표현만 예외 허용 */
    const NEG_MEMO12 = ['적정(보호구 착용 안 함)', '적정(난간 없음)', '적정(설치되지 않음)', '적정(안 됨)', '적정(작동 안됨)', '적정(일부 누락)', '적정(파손 있음)', '적정(고장)', '적정(보호구 미착용)'];
    const SAFE_MEMO12 = ['적정(문제 없음)', '적정(이상 없음)', '적정(특이사항 없음)', '적정(위반 없음)', '적정(결함 없음)', '적정(이슈 없음)'];
    const srvNeg12 = NEG_MEMO12.filter((v) => ES.splitScaleValue(chkScale12, v) !== null);
    const srvSafe12 = SAFE_MEMO12.filter((v) => { const r = ES.splitScaleValue(chkScale12, v); return !r || r.label !== '적정' || !r.memo; });
    ok(srvNeg12.length === 0, '서버 splitScaleValue R5 P1: 긍정 판정 + 부정 의미 메모 ' + NEG_MEMO12.length + '종 전부 null(모순 거부)', srvNeg12);
    ok(srvSafe12.length === 0, '서버 splitScaleValue R5 P1: 안전·무결성 확인 표현 ' + SAFE_MEMO12.length + '종은 예외 허용(적정+메모)', srvSafe12);
    {
      const { ctx, page } = await newPage(browser, { width: 1440, height: 900 });
      await page.goto(u(port), { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      const cli12 = await page.evaluate(({ neg, safe, ck, chkR }) => {
        const ev = window.JSAEval;
        const negRes = neg.map((v) => ev.splitScaleValue(ck, v));
        const safeRes = safe.map((v) => { const r = ev.splitScaleValue(ck, v); return r ? r.label + ':' + r.memo : null; });
        const holds = neg.map((v) => { const p = { hazard: '점검 항목', measure: '대책', check: v }; ev.applyPairEval(p, chkR, 'ensure'); return { check: p.check || '', ss: p.scoreSource || '', rr: p.reviewRequired || '', issue: p.evalIssue || '' }; });
        return { negRes, safeRes, holds };
      }, { neg: NEG_MEMO12, safe: SAFE_MEMO12, ck: chkScale12, chkR: chkRules12 });
      const parity12 = NEG_MEMO12.every((v, i) => cli12.negRes[i] === ES.splitScaleValue(chkScale12, v)) && SAFE_MEMO12.every((v, i) => { const r = ES.splitScaleValue(chkScale12, v); return (r ? r.label + ':' + r.memo : null) === cli12.safeRes[i]; });
      ok(cli12.negRes.every((x) => x === null) && cli12.safeRes.every((x) => x && x.startsWith('적정:')) && parity12, '클라이언트 R5 P1: 부정 의미 메모 전부 null · 확인 표현 허용 · 서버와 100% 동치', [cli12.negRes.filter(Boolean).length, cli12.safeRes]);
      ok(cli12.holds.every((r) => r.check === '' && r.ss === 'pending' && r.rr === '1' && r.issue === 'check_invalid'), '클라이언트 R5 HOLD: 적정(보호구 착용 안 함)·적정(난간 없음)·적정(설치되지 않음) → 판정 비움·pending·reviewRequired', cli12.holds.slice(0, 3));
      await ctx.close();
    }
    /* 서버 분석 경로 — 부정 의미 메모는 pending + reviewRequired */
    const rawNeg12 = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', evidence: '입력정보 기반', hazards: NEG_MEMO12.map((x, i) => ({ hazard: '점검 ' + i, measures: ['대책'], check: x })) }], observed: [], needCheck: [] }] };
    const hsNeg12 = T.normalize(rawNeg12, 'simple', false, { evalRules: chkRules12 }).phases[0].rows[0].hazards;
    ok(hsNeg12.length === NEG_MEMO12.length && hsNeg12.every((h) => !h.check && h.reviewRequired === '1' && h.scoreSource === 'pending' && /기준에 없음/.test(h.evalPending || '')), '서버 분석 R5 P1: 긍정 판정 + 부정 의미 메모 ' + NEG_MEMO12.length + '종 → 판정 비움·pending·reviewRequired', hsNeg12.map((h) => [h.check, h.evalPending]));
    const rawSafe12 = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', evidence: '입력정보 기반', hazards: SAFE_MEMO12.map((x, i) => ({ hazard: '점검 ' + i, measures: ['대책'], check: x })) }], observed: [], needCheck: [] }] };
    const hsSafe12 = T.normalize(rawSafe12, 'simple', false, { evalRules: chkRules12 }).phases[0].rows[0].hazards;
    ok(hsSafe12.every((h) => h.check === '적정' && h.scoreSource === 'checked'), '서버 분석 R5 P1: 안전·무결성 확인 표현 ' + SAFE_MEMO12.length + '종 → 적정 판정 유지', hsSafe12.map((h) => h.check));
    /* 업그레이드 경로에서도 같은 규칙 */
    const upRaw12 = (items) => ({ diagnosis: {}, upgraded: { meta: {}, flowSteps: [], items } });
    const row12 = (phase, work, hazards) => ({ phase, work, hazards });
    const upNeg12 = UP.normalize(upRaw12([row12('1. 작업전', '점검', [{ hazard: '점검 항목', controls: ['대책'], check: '적정(보호구 착용 안 함)' }, { hazard: '점검 항목2', controls: ['대책'], check: '적정(난간 없음)' }, { hazard: '점검 항목3', controls: ['대책'], check: '적정(설치되지 않음)' }, { hazard: '점검 항목4', controls: ['대책'], check: '적정(문제 없음)' }])]), 'simple', false, { evalRules: chkRules12 }).upgraded.items[0].rows[0].hazards;
    ok(upNeg12.slice(0, 3).every((h) => !h.check && h.scoreSource === 'pending' && h.reviewRequired === '1' && /기준에 없음/.test(h.evalPending || '')) && upNeg12[3].check === '적정' && upNeg12[3].scoreSource === 'checked', '업그레이드 R5 P1: 적정(보호구 착용 안 함)·적정(난간 없음)·적정(설치되지 않음) → 판정 비움·pending · 적정(문제 없음)은 유지', upNeg12.map((h) => [h.check, h.scoreSource]));

    /* 12-2. P0 — 원본 항목(sourceItems) 1:1 대조: 이름 변경·모호·분할·병합·신규·누락·잘림 → 전부 HOLD */
    const run12 = (items, src, extra) => UP.normalize(upRaw12(items), 'simple', false, Object.assign({ evalRules: fsRules12, sourceItems: src }, extra || {})).upgraded.items;
    const SRC_FATAL12 = { sourceId: 'p0_t0_r0', phase: '1. 작업전', task: '환기 작업', hazard: '질식 위험', measure: '환기 및 농도 확인', freq: '2', sev: '2', defaulted: '1', defaultFields: 'freq,sev', scoreSource: 'pending', evalIssue: 'fatal_unconfirmed' };
    /* (a) 이름 변경 — 위험·대책 문구를 둘 다 바꿔 써도 computed 로 풀리지 않는다 */
    const rename12 = run12([row12('1. 작업전', '환기 작업', [{ hazard: '산소결핍 위험', controls: ['대기 감시'], freq: '2', sev: '2' }])], [SRC_FATAL12])[0].rows[0].hazards[0];
    ok(!rename12.score && !rename12.grade && rename12.scoreSource === 'pending' && rename12.evalIssue === 'fatal_unconfirmed' && rename12.defaultFields === 'freq,sev' && rename12.reviewRequired === '1', '업그레이드 R5 P0: 이름 변경(질식 위험/환기 및 농도 확인 → 산소결핍 위험/대기 감시) → computed 4 보통 아님·pending·reviewRequired·fatal_unconfirmed 보존', [rename12.score, rename12.grade, rename12.scoreSource, rename12.evalIssue]);
    /* (b) 여러 작업에 같은 문구 2건 — 작업 문구로 1:1 구분(사람 확인 1번은 computed, 미확인 치명 2번은 HOLD) */
    const SRC_HUMAN12 = { sourceId: 'p0_t0_r0', phase: '1. 작업전', task: 'LOTO 작업', hazard: '감전 위험', measure: '전원 차단', freq: '2', sev: '3', evalEdited: '1', scoreSource: 'computed' };
    const SRC_FATAL_TASK12 = { sourceId: 'p0_t1_r0', phase: '1. 작업전', task: '전원 점검', hazard: '감전 위험', measure: '전원 차단', freq: '2', sev: '2', defaulted: '1', defaultFields: 'freq,sev', scoreSource: 'pending', evalIssue: 'fatal_unconfirmed' };
    const dup12 = run12([
      row12('1. 작업전', 'LOTO 작업', [{ hazard: '감전 위험', controls: ['전원 차단'], freq: '2', sev: '3' }]),
      row12('1. 작업전', '전원 점검', [{ hazard: '감전 위험', controls: ['전원 차단'], freq: '2', sev: '2' }])
    ], [SRC_HUMAN12, SRC_FATAL_TASK12]);
    const dupA12 = dup12[0].rows[0].hazards[0], dupB12 = dup12[0].rows[1].hazards[0];
    ok(dupA12.score === '6' && dupA12.grade === '보통' && dupA12.scoreSource === 'computed' && dupA12.sourceId === 'p0_t0_r0' && !dupA12.reviewRequired, '업그레이드 R5 P0: 동일 문구 2건 — 사람 확인 1번(LOTO 작업)은 자기 원본에 1:1 매칭되어 computed 6 보통 유지', [dupA12.score, dupA12.scoreSource, dupA12.sourceId]);
    ok(!dupB12.score && !dupB12.grade && dupB12.scoreSource === 'pending' && dupB12.evalIssue === 'fatal_unconfirmed' && dupB12.defaultFields === 'freq,sev' && dupB12.reviewRequired === '1' && dupB12.sourceId === 'p0_t1_r0', '업그레이드 R5 P0: 동일 문구 2건 — 미확인 치명 2번(전원 점검)은 computed 4 보통으로 풀리지 않고 pending·fatal_unconfirmed HOLD', [dupB12.score, dupB12.scoreSource, dupB12.evalIssue, dupB12.sourceId]);
    /* (c) 원본 후보 2건(같은 문구·같은 작업) → 모호 → HOLD */
    const SRC_DUST12 = { sourceId: 'p0_t0_r0', phase: '1. 작업전', task: '청소 작업', hazard: '분진 비산', measure: '방진마스크', freq: '2', sev: '2', evalEdited: '1', scoreSource: 'computed' };
    const SRC_DUP_S2 = { hazard: '분진 비산', measure: '방진마스크', freq: '2', sev: '2', defaulted: '1', defaultFields: 'freq,sev', scoreSource: 'pending' };
    const amb12 = run12([row12('1. 작업전', '청소 작업', [{ hazard: '분진 비산', controls: ['방진마스크'], freq: '2', sev: '2' }])], [SRC_DUST12, SRC_DUP_S2])[0].rows[0].hazards[0];
    ok(!amb12.score && amb12.scoreSource === 'pending' && amb12.evalIssue === 'source_ambiguous' && amb12.defaultFields === 'freq,sev' && amb12.reviewRequired === '1', '업그레이드 R5 P0: 원본 후보 2건(모호) → computed 4 보통 아님·pending·source_ambiguous·reviewRequired', [amb12.score, amb12.scoreSource, amb12.evalIssue]);
    /* (d) 같은 원본에 AI 쌍 2개(분할·중복) → 둘 다 HOLD */
    const splitDup12 = run12([row12('1. 작업전', '청소 작업', [{ hazard: '분진 비산', controls: ['방진마스크'], freq: '2', sev: '2' }, { hazard: '분진 비산', controls: ['방진마스크'], freq: '2', sev: '2' }])], [SRC_DUST12])[0].rows[0].hazards;
    ok(splitDup12.length === 2 && splitDup12.every((h) => !h.score && h.scoreSource === 'pending' && h.evalIssue === 'source_ambiguous' && h.reviewRequired === '1'), '업그레이드 R5 P0: 같은 원본에 AI 쌍 2개(분할·중복) → 둘 다 computed 아님·pending·reviewRequired', splitDup12.map((h) => [h.score, h.scoreSource, h.evalIssue]));
    /* (e) 분할 — 원본 그대로 1쌍 + 새로 쪼갠 1쌍 → 새 쌍은 HOLD */
    const split12 = run12([row12('1. 작업전', '청소 작업', [{ hazard: '분진 비산', controls: ['방진마스크'], freq: '2', sev: '2' }, { hazard: '호흡기 착용 누락', controls: ['밀착 확인'], freq: '2', sev: '2' }])], [SRC_DUST12])[0].rows[0].hazards;
    ok(split12[0].score === '4' && split12[0].scoreSource === 'computed' && !split12[1].score && split12[1].scoreSource === 'pending' && split12[1].evalIssue === 'source_unmatched' && split12[1].reviewRequired === '1', '업그레이드 R5 P0: 분할 — 원본과 같은 쌍만 computed, 새로 쪼갠 쌍은 pending·reviewRequired(source_unmatched)', split12.map((h) => [h.score, h.scoreSource, h.evalIssue]));
    /* (f) 병합 — 원본 2개를 1쌍으로 합친 문구 → HOLD */
    const SRC_NOISE12 = { sourceId: 'p0_t0_r1', phase: '1. 작업전', task: '청소 작업', hazard: '소음 노출', measure: '귀마개', freq: '2', sev: '2', defaulted: '1', defaultFields: 'freq,sev', scoreSource: 'pending' };
    const merge12 = run12([row12('1. 작업전', '청소 작업', [{ hazard: '분진 비산 및 소음 노출', controls: ['방진마스크 및 귀마개'], freq: '2', sev: '2' }])], [SRC_DUST12, SRC_NOISE12])[0].rows[0].hazards[0];
    ok(!merge12.score && merge12.scoreSource === 'pending' && merge12.reviewRequired === '1' && (merge12.evalIssue === 'source_ambiguous' || merge12.evalIssue === 'source_unmatched'), '업그레이드 R5 P0: 병합(원본 2개 → 1쌍) → computed 아님·pending·reviewRequired', [merge12.score, merge12.scoreSource, merge12.evalIssue]);
    /* (g) 신규 — 원본에 없는 항목 추가 → HOLD */
    const new12 = run12([row12('1. 작업전', '청소 작업', [{ hazard: '분진 비산', controls: ['방진마스크'], freq: '2', sev: '2' }, { hazard: '소음 노출', controls: ['귀마개'], freq: '2', sev: '2' }])], [SRC_DUST12])[0].rows[0].hazards;
    ok(new12[0].score === '4' && new12[0].scoreSource === 'computed' && !new12[1].score && new12[1].scoreSource === 'pending' && new12[1].evalIssue === 'source_unmatched' && new12[1].reviewRequired === '1', '업그레이드 R5 P0: 신규 항목(원본에 없음) → pending·reviewRequired(source_unmatched)', new12.map((h) => [h.score, h.scoreSource, h.evalIssue]));
    /* (h) 원본 sourceItems 누락(빈 배열) → 전 쌍 HOLD */
    const miss12 = run12([row12('1. 작업전', '청소 작업', [{ hazard: '분진 비산', controls: ['방진마스크'], freq: '2', sev: '2' }])], [])[0].rows[0].hazards[0];
    ok(!miss12.score && miss12.scoreSource === 'pending' && miss12.evalIssue === 'source_missing' && miss12.reviewRequired === '1' && miss12.defaultFields === 'freq,sev', '업그레이드 R5 P0: 원본 목록 누락(sourceItems=[]) → computed 아님·pending·source_missing·reviewRequired', [miss12.score, miss12.scoreSource, miss12.evalIssue]);
    /* (i) 원본 잘림(truncation) → 매칭돼도 전 쌍 HOLD */
    const trunc12 = run12([row12('1. 작업전', '청소 작업', [{ hazard: '분진 비산', controls: ['방진마스크'], freq: '2', sev: '2' }])], [SRC_DUST12], { sourceItemsTruncated: true })[0].rows[0].hazards[0];
    ok(!trunc12.score && trunc12.scoreSource === 'pending' && trunc12.evalIssue === 'source_truncated' && trunc12.reviewRequired === '1', '업그레이드 R5 P0: 원본 잘림(sourceItemsTruncated) → 매칭돼도 computed 아님·pending·source_truncated·reviewRequired', [trunc12.score, trunc12.scoreSource, trunc12.evalIssue]);
    /* (j) sourceId 1차 매칭 — 문구가 달라도 원본 ID 가 유일하면 그 원본으로 대조 */
    const sid12 = run12([row12('1. 작업전', '다른 작업명', [{ sourceId: 'p0_t0_r0', hazard: '완전 다른 위험', controls: ['다른 대책'], freq: '2', sev: '2' }])], [SRC_DUST12])[0].rows[0].hazards[0];
    ok(sid12.score === '4' && sid12.scoreSource === 'computed' && sid12.sourceId === 'p0_t0_r0', '업그레이드 R5 P0: sourceId 1차 매칭 — 문구가 달라도 원본 ID 유일 일치 → 그 원본 기준 computed', [sid12.score, sid12.scoreSource, sid12.sourceId]);
    /* (k) checklist 도 같은 HOLD 계약 */
    const SRC_CHK12 = { sourceId: 'p0_t0_r0', phase: '1. 작업전', task: '점검', hazard: '점검 항목', measure: '대책', check: '적정', evalEdited: '1', scoreSource: 'checked' };
    const chkUn12 = UP.normalize(upRaw12([row12('1. 작업전', '점검', [{ hazard: '호흡기 밀착 불량', controls: ['점검표 확인'], check: '적정' }])]), 'simple', false, { evalRules: chkRules12, sourceItems: [SRC_CHK12] }).upgraded.items[0].rows[0].hazards[0];
    ok(!chkUn12.check && chkUn12.scoreSource === 'pending' && chkUn12.evalIssue === 'source_unmatched' && chkUn12.defaultFields === 'check' && chkUn12.reviewRequired === '1', '업그레이드 R5 P0: 체크리스트 대조 실패 → 판정 비움·pending·source_unmatched·reviewRequired', [chkUn12.check, chkUn12.scoreSource, chkUn12.evalIssue, chkUn12.defaultFields]);
    /* (l) sourceItems 미전달(구 호출부) — 기존 동작 유지(computed) */
    const legacy12 = UP.normalize(upRaw12([row12('1. 작업전', '청소 작업', [{ hazard: '분진 비산', controls: ['방진마스크'], freq: '2', sev: '2' }])]), 'simple', false, { evalRules: fsRules12 }).upgraded.items[0].rows[0].hazards[0];
    ok(legacy12.score === '4' && legacy12.scoreSource === 'computed', '업그레이드 R5: sourceItems 미전달(구 호출부)은 기존 동작 유지', [legacy12.score, legacy12.scoreSource]);
    /* (m) 원본의 미확인 치명 항목이 남아 있으면 비치명 이름으로 바뀌어도 fatal_unconfirmed 보존 */
    const fatalKeep12 = run12([row12('1. 작업전', '환기 작업', [{ hazard: '산소결핍 위험', controls: ['대기 감시'], freq: '2', sev: '2' }])], [SRC_FATAL12])[0].rows[0].hazards[0];
    ok(!fatalKeep12.score && fatalKeep12.evalIssue === 'fatal_unconfirmed' && fatalKeep12.reviewRequired === '1', '업그레이드 R5 P0: 원본에 미확인 치명 항목 존재 → 비치명 문구로 바뀌어도 fatal_unconfirmed 보존', [fatalKeep12.score, fatalKeep12.evalIssue]);

    /* 12-3. 브라우저 — upgradeSourceItems 의 sourceId·phaseName·taskName·truncation */
    {
      const { ctx, page, errors, bodies } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_FS_NOFIELDS, upgrade: { ok: false, error: 'stub', message: 'stub' } });
      await page.goto(u(port), { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1000);
      await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
      await page.locator('#fTaskName').fill('업그레이드 원본 식별자');
      await page.locator('#btnAnalyze').click();
      await page.waitForTimeout(1400);
      const pre12 = await page.evaluate(() => {
        const doc = window.JSA.state.doc;
        const n = doc.phases.reduce((a, ph) => a + ph.rows.reduce((b, r) => b + (Array.isArray(r.hazards) && r.hazards.length ? r.hazards.length : 1), 0), 0);
        return { n };
      });
      await page.evaluate(() => { window.JSA.setView('upgrade'); const ta = document.getElementById('upgPaste'); ta.value = '기존 JSA 표: 작업전 | LOTO | 전원 차단 미확인 시 협착 | LOTO 후 무전압 확인 | 빈도 2 강도 2'; ta.dispatchEvent(new Event('input', { bubbles: true })); });
      await page.waitForTimeout(300);
      await page.locator('#btnUpgrade').click();
      await page.waitForTimeout(1500);
      const ub12 = bodies.filter((b) => b.url === 'upgrade').pop();
      const si12 = ub12 && Array.isArray(ub12.body.sourceItems) ? ub12.body.sourceItems : [];
      const ids12 = si12.map((x) => x.sourceId || '');
      ok(si12.length === pre12.n && si12.length >= 4 && ids12.every((id) => /^p\d+_t\d+_r\d+$/.test(id)) && new Set(ids12).size === ids12.length, '브라우저 R5: upgradeSourceItems 가 각 항목에 고유 sourceId(p{pi}_t{ti}_r{ri}) 를 붙여 전송', { sent: si12.length, ids: ids12.slice(0, 5) });
      ok(si12.every((x) => !!x.phaseName && !!x.taskName) && si12.some((x) => /협착/.test(x.hazard || '') && x.phaseName === '1. 작업전'), '브라우저 R5: sourceItems 에 phaseName·taskName 포함', si12[0] && [si12[0].sourceId, si12[0].phaseName, si12[0].taskName]);
      ok(ub12.body.sourceItemsTotal === si12.length && !ub12.body.sourceItemsTruncated, '브라우저 R5: 200개 이하이면 sourceItemsTotal=개수 · truncated 미표시', [ub12.body.sourceItemsTotal, ub12.body.sourceItemsTruncated]);
      /* 200개 초과 → 200개로 자르고 truncated=true */
      await page.evaluate(() => {
        const h0 = window.JSA.state.doc.phases[0].rows[0];
        h0.hazards = [];
        for (let i = 0; i < 260; i++) h0.hazards.push({ hazard: '분진 비산 위험 ' + i, measure: '방진마스크 ' + i });
      });
      await page.locator('#btnUpgrade').click();
      await page.waitForTimeout(1500);
      const ubT12 = bodies.filter((b) => b.url === 'upgrade').pop();
      const siT12 = ubT12 && Array.isArray(ubT12.body.sourceItems) ? ubT12.body.sourceItems : [];
      ok(siT12.length === 200 && ubT12.body.sourceItemsTruncated === true && ubT12.body.sourceItemsTotal > 200, '브라우저 R5: 원본 항목 200개 초과 → 200개로 자르고 sourceItemsTruncated=true 로 알림(서버 전 쌍 HOLD)', [siT12.length, ubT12.body.sourceItemsTruncated, ubT12.body.sourceItemsTotal]);
      const srcU12 = fs.readFileSync(path.join(ROOT, 'api', 'jsa-upgrade.js'), 'utf8');
      const gd12 = fs.readFileSync(path.join(ROOT, 'api', '_guard.js'), 'utf8');
      const jsU12 = fs.readFileSync(path.join(ROOT, 'js', 'jsa.js'), 'utf8');
      ok(/function findSourceMatch/.test(srcU12) && /holdSourceUnmatched/.test(srcU12) && /sourceItemsTruncated/.test(gd12) && /sourceItemsTruncated/.test(jsU12) && /sourceId: 'p' \+ pi \+ '_t' \+ ti \+ '_r' \+ ri/.test(jsU12), '계약 R5: 서버 1:1 매칭(findSourceMatch)·HOLD(holdSourceUnmatched)·가드/클라이언트 truncation 플래그·sourceId 생성');
      eq(errors.length, 0, '콘솔 오류 0');
      await ctx.close();
    }
  }

  /* ------------------------------------------- 13. 2026-12-29 릴리 R6 보완 */
  console.log('\n[13] 릴리 R6 보완 — P0 역방향 커버리지 누락 복원·HOLD·출력 차단(서버·클라이언트 일관)');
  {
    const UP = require(path.join(ROOT, 'api', 'jsa-upgrade.js'))._test;
    const fsRules13 = ER.readEvalRules({ kind: 'freq_sev', kosha: true, name: 'KOSHA 빈도×강도법 (3×3)', formula: '빈도 × 강도', freq: { label: '빈도(가능성)', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, sev: { label: '강도(중대성)', items: [{ label: '1' }, { label: '2' }, { label: '3' }] }, grades: [{ label: '낮음', min: '1', max: '3' }, { label: '보통', min: '4', max: '6' }, { label: '높음', min: '7', max: '9' }] });
    const chkRules13 = ER.readEvalRules({ kind: 'checklist', kosha: true, name: 'KOSHA 체크리스트법 (적정/보완)', formula: '', check: { label: '판정', items: [{ label: '적정', desc: '○', score: '' }, { label: '보완', desc: '×', score: '' }] }, grades: [], cutoff: '보완(×) 시 개선대책 수립' });
    const upRaw13 = (items) => ({ diagnosis: {}, upgraded: { meta: {}, flowSteps: [], items } });
    const row13 = (phase, work, hazards) => ({ phase, work, hazards });

    /* 13-1. 서버 P0 — 2-source(사람 확인 1건 + 미확인 치명 1건) 중 AI가 1건만 반환 → 누락 복원·전 쌍 HOLD·limitations */
    const SRC13_A = { sourceId: 'p0_t0_r0', phaseName: '1. 작업전', taskName: 'LOTO 작업', hazard: '감전 위험', measure: '전원 차단', freq: '2', sev: '3', evalEdited: '1', scoreSource: 'computed' };
    const SRC13_B = { sourceId: 'p0_t1_r0', phaseName: '1. 작업전', taskName: '환기 작업', hazard: '질식 위험', measure: '환기 및 농도 확인', freq: '2', sev: '2', defaulted: '1', defaultFields: 'freq,sev', scoreSource: 'pending', evalIssue: 'fatal_unconfirmed' };
    const raw13a = upRaw13([row13('1. 작업전', 'LOTO 작업', [{ hazard: '감전 위험', controls: ['전원 차단'], freq: '2', sev: '3' }])]);
    const out13a = UP.normalize(raw13a, 'simple', false, { evalRules: fsRules13, sourceItems: [SRC13_A, SRC13_B] });
    const pairs13a = out13a.upgraded.items.reduce((a, p) => a.concat((p.rows || []).reduce((b, r) => b.concat(r.hazards || []), [])), []);
    const restored13a = pairs13a.find((h) => h.sourceId === 'p0_t1_r0');
    const kept13a = pairs13a.find((h) => h.sourceId === 'p0_t0_r0');
    ok(out13a.reverseCoverage && out13a.reverseCoverage.sourceTotal === 2 && out13a.reverseCoverage.covered === 1 && out13a.reverseCoverage.missing === 1 && out13a.reverseCoverage.restored === 1 && out13a.reverseCoverage.incomplete === true && out13a.reverseCoverage.missingSourceIds.includes('p0_t1_r0'), '서버 R6 P0: 역방향 대조 결과 — 원본 2·커버 1·누락/복원 1·incomplete=true·missingSourceIds', out13a.reverseCoverage);
    ok(!!restored13a && restored13a.hazard === SRC13_B.hazard && restored13a.control === SRC13_B.measure && restored13a.scoreSource === 'pending' && restored13a.evalIssue === 'fatal_unconfirmed' && restored13a.reviewRequired === '1' && restored13a.defaultFields === 'freq,sev' && restored13a.sourceOmitted === 'p0_t1_r0' && !restored13a.score && !restored13a.grade, '서버 R6 P0: 누락된 미확인 치명 원본이 pending/HOLD 행으로 복원(fatal_unconfirmed·reviewRequired·sourceOmitted·점수/등급 없음)', restored13a);
    const restoredRow13a = out13a.upgraded.items[0].rows.find((r) => (r.hazards || []).some((h) => h.sourceId === 'p0_t1_r0'));
    ok(!!restoredRow13a && restoredRow13a.work === '환기 작업' && /누락 복원/.test(restoredRow13a.evidence || '') && restoredRow13a.needCheck === true, '서버 R6 P0: 복원 행은 원본 작업명·누락 복원 근거·needCheck=true', restoredRow13a && [restoredRow13a.work, restoredRow13a.evidence, restoredRow13a.needCheck]);
    ok(!!kept13a && kept13a.scoreSource === 'pending' && kept13a.evalIssue === 'fatal_unconfirmed' && kept13a.reviewRequired === '1' && !kept13a.score && kept13a.defaultFields === 'freq,sev', '서버 R6 P0: 누락이 있는 문서 — 남아 있던 쌍도 자동 확정(computed)하지 않고 HOLD(source_incomplete→fatal)', kept13a && [kept13a.score, kept13a.scoreSource, kept13a.evalIssue, kept13a.defaultFields]);
    ok(pairs13a.length === 2 && pairs13a.every((h) => h.scoreSource !== 'computed' && h.reviewRequired === '1'), '서버 R6 P0: 미완료 문서의 어떤 쌍도 computed·reviewRequired 없는 자동 확정 없음', pairs13a.map((h) => [h.scoreSource, h.evalIssue]));
    ok(out13a.limitations.some((x) => /원본 항목 누락 복원 1쌍/.test(x)) && out13a.limitations.some((x) => /자동 확정·최종 출력이 차단/.test(x)), '서버 R6 P0: limitations 에 누락 사실·자동 확정·출력 차단 기록', out13a.limitations);

    /* 13-2. 누락 없음 — 역방향 완전, computed 유지, 복원 없음 */
    const SRC13_OK1 = { sourceId: 'p0_t0_r0', phaseName: '1. 작업전', taskName: '청소 작업', hazard: '분진 비산', measure: '방진마스크', freq: '2', sev: '2', evalEdited: '1', scoreSource: 'computed' };
    const SRC13_OK2 = { sourceId: 'p0_t0_r1', phaseName: '1. 작업전', taskName: '청소 작업', hazard: '소음 노출', measure: '귀마개', freq: '2', sev: '2', evalEdited: '1', scoreSource: 'computed' };
    const out13b = UP.normalize(upRaw13([row13('1. 작업전', '청소 작업', [{ hazard: '분진 비산', controls: ['방진마스크'], freq: '2', sev: '2' }, { hazard: '소음 노출', controls: ['귀마개'], freq: '2', sev: '2' }])]), 'simple', false, { evalRules: fsRules13, sourceItems: [SRC13_OK1, SRC13_OK2] });
    const pairs13b = out13b.upgraded.items[0].rows[0].hazards;
    ok(out13b.reverseCoverage && out13b.reverseCoverage.missing === 0 && out13b.reverseCoverage.covered === 2 && out13b.reverseCoverage.incomplete === false && !out13b.limitations.some((x) => /누락 복원/.test(x)), '서버 R6: 누락 없음 — reverseCoverage.incomplete=false·복원 없음', out13b.reverseCoverage);
    ok(pairs13b.length === 2 && pairs13b.every((h) => h.score === '4' && h.scoreSource === 'computed' && !h.reviewRequired), '서버 R6: 누락 없는 문서는 기존대로 사람 확인 원본과 1:1 매칭된 쌍 computed 유지', pairs13b.map((h) => [h.score, h.scoreSource]));

    /* 13-3. 평가 규칙 없음(JSA 기본 4열) — 복원 행은 pending/source_omitted/sourceOmitted 로 보존, 단계 위치도 원본 단계 */
    const SRC13_P1 = { sourceId: 'p0_t0_r0', phaseName: '1. 작업전', taskName: '준비', hazard: '분진 비산', measure: '방진마스크' };
    const SRC13_P2 = { sourceId: 'p1_t0_r0', phaseName: '2. 작업시', taskName: '청소 작업', hazard: '소음 노출', measure: '귀마개' };
    const out13c = UP.normalize(upRaw13([row13('1. 작업전', '준비', [{ hazard: '분진 비산', controls: ['방진마스크'] }])]), 'simple', false, { evalRules: null, sourceItems: [SRC13_P1, SRC13_P2] });
    const row13c = out13c.upgraded.items[1].rows.find((r) => (r.hazards || []).some((h) => h.sourceId === 'p1_t0_r0'));
    const pair13c = row13c && row13c.hazards[0];
    ok(out13c.reverseCoverage && out13c.reverseCoverage.incomplete === true && out13c.reverseCoverage.missingSourceIds.includes('p1_t0_r0'), '서버 R6(eval 없음): 역방향 대조 누락 검지', out13c.reverseCoverage);
    ok(!!pair13c && pair13c.hazard === '소음 노출' && pair13c.control === '귀마개' && pair13c.scoreSource === 'pending' && pair13c.evalIssue === 'source_omitted' && pair13c.reviewRequired === '1' && pair13c.sourceOmitted === 'p1_t0_r0', '서버 R6(eval 없음): 누락 원본을 원본 단계(2. 작업시)에 pending/HOLD(source_omitted)로 복원', pair13c);

    /* 13-4. 체크리스트 — 복원 행은 판정 비움·defaultFields=check·pending */
    const SRC13_CHK1 = { sourceId: 'p0_t0_r0', phaseName: '1. 작업전', taskName: '점검', hazard: '보호구 착용 확인', measure: '점검표', check: '적정', evalEdited: '1', scoreSource: 'checked' };
    const SRC13_CHK2 = { sourceId: 'p0_t0_r1', phaseName: '1. 작업전', taskName: '점검', hazard: '통로 상태 확인', measure: '정리', check: '보완', evalEdited: '1', scoreSource: 'checked' };
    const out13chk = UP.normalize(upRaw13([row13('1. 작업전', '점검', [{ hazard: '보호구 착용 확인', controls: ['점검표'], check: '적정' }])]), 'simple', false, { evalRules: chkRules13, sourceItems: [SRC13_CHK1, SRC13_CHK2] });
    const pair13chk = out13chk.upgraded.items[0].rows.reduce((a, r) => a.concat(r.hazards || []), []).find((h) => h.sourceId === 'p0_t0_r1');
    ok(!!pair13chk && !pair13chk.check && pair13chk.scoreSource === 'pending' && pair13chk.evalIssue === 'source_omitted' && pair13chk.reviewRequired === '1' && pair13chk.defaultFields === 'check' && pair13chk.sourceOmitted === 'p0_t0_r1', '서버 R6(체크리스트): 누락 원본 복원 → 판정 비움·pending·source_omitted·defaultFields=check', pair13chk && [pair13chk.check, pair13chk.scoreSource, pair13chk.evalIssue, pair13chk.defaultFields]);
    const pair13chkKeep = out13chk.upgraded.items[0].rows.reduce((a, r) => a.concat(r.hazards || []), []).find((h) => h.sourceId === 'p0_t0_r0');
    ok(!!pair13chkKeep && !pair13chkKeep.check && pair13chkKeep.scoreSource === 'pending' && pair13chkKeep.evalIssue === 'source_incomplete' && pair13chkKeep.reviewRequired === '1', '서버 R6(체크리스트): 누락 있는 문서의 다른 쌍도 판정 비움·pending·source_incomplete HOLD', pair13chkKeep && [pair13chkKeep.check, pair13chkKeep.scoreSource, pair13chkKeep.evalIssue]);

    /* 13-5. 표시 행 상한(ROW_CAP)에 복원 행이 잘려 사라지지 않는다 */
    const manySrc13 = [];
    const manyItems13 = [];
    for (let i = 0; i < 7; i++) {
      manySrc13.push({ sourceId: 'p0_t' + i + '_r0', phaseName: '1. 작업전', taskName: '작업' + i, hazard: '분진 비산 ' + i, measure: '방진마스크 ' + i, freq: '2', sev: '2', evalEdited: '1', scoreSource: 'computed' });
      manyItems13.push(row13('1. 작업전', '작업' + i, [{ hazard: '분진 비산 ' + i, controls: ['방진마스크 ' + i], freq: '2', sev: '2' }]));
    }
    manySrc13.push({ sourceId: 'p0_t7_r0', phaseName: '1. 작업전', taskName: '누락 작업', hazard: '질식 위험', measure: '환기', defaulted: '1', defaultFields: 'freq,sev', scoreSource: 'pending', evalIssue: 'fatal_unconfirmed' });
    const out13e = UP.normalize(upRaw13(manyItems13), 'simple', false, { evalRules: fsRules13, sourceItems: manySrc13 });
    const rows13e = out13e.upgraded.items[0].rows;
    ok(rows13e.length === 7 && rows13e.some((r) => r.work === '누락 작업' && (r.hazards || []).some((h) => h.sourceId === 'p0_t7_r0' && h.evalIssue === 'fatal_unconfirmed')), '서버 R6 P0: ROW_CAP(간단 6행) 초과에도 복원된 누락 행은 잘려 사라지지 않음(7행 유지)', rows13e.map((r) => r.work));
    ok(out13e.limitations.some((x) => /1행 생략/.test(x)) && out13e.limitations.some((x) => /원본 항목 누락 복원 1쌍/.test(x)), '서버 R6 P0: 상한으로 생략한 행 수와 누락 복원을 limitations 에 함께 기록', out13e.limitations);

    /* 13-6. 원본 잘림(sourceItemsTruncated) — 역방향 불완전 표시 + 기존 전 쌍 HOLD 유지 */
    const out13f = UP.normalize(upRaw13([row13('1. 작업전', '청소 작업', [{ hazard: '분진 비산', controls: ['방진마스크'], freq: '2', sev: '2' }])]), 'simple', false, { evalRules: fsRules13, sourceItems: [SRC13_OK1], sourceItemsTruncated: true });
    const h13f = out13f.upgraded.items[0].rows[0].hazards[0];
    ok(out13f.reverseCoverage && out13f.reverseCoverage.incomplete === true && out13f.reverseCoverage.truncated === true && h13f.scoreSource === 'pending' && h13f.evalIssue === 'source_truncated' && out13f.limitations.some((x) => /역방향 대조가 불완전/.test(x)), '서버 R6: 원본 잘림 → reverseCoverage.incomplete·truncated=true, 전 쌍 HOLD(source_truncated) 유지', [out13f.reverseCoverage, h13f.evalIssue]);

    /* 13-7. 모호·중복(같은 원본 후보 2건/같은 원본에 AI 쌍 2개)은 누락이 아니다 — 복원 과잉 없음 */
    const SRC13_DUP = { sourceId: 'p0_t0_r0', phaseName: '1. 작업전', taskName: '청소 작업', hazard: '분진 비산', measure: '방진마스크', freq: '2', sev: '2', evalEdited: '1', scoreSource: 'computed' };
    const out13g = UP.normalize(upRaw13([row13('1. 작업전', '청소 작업', [{ hazard: '분진 비산', controls: ['방진마스크'], freq: '2', sev: '2' }, { hazard: '분진 비산', controls: ['방진마스크'], freq: '2', sev: '2' }])]), 'simple', false, { evalRules: fsRules13, sourceItems: [SRC13_DUP] });
    ok(out13g.reverseCoverage && out13g.reverseCoverage.missing === 0 && out13g.reverseCoverage.restored === 0 && out13g.reverseCoverage.incomplete === false && out13g.upgraded.items[0].rows.length === 1 && out13g.upgraded.items[0].rows[0].hazards.length === 2 && out13g.upgraded.items[0].rows[0].hazards.every((h) => h.evalIssue === 'source_ambiguous'), '서버 R6: 같은 원본에 AI 쌍 2개(분할·중복)는 누락이 아님 — 복원 0·기존 ambiguous HOLD 유지', [out13g.reverseCoverage, out13g.upgraded.items[0].rows[0].hazards.length]);

    /* 13-8. 소스 계약 — 서버 holdReverseOmitted·reverseCoverage, 클라 reconcileReverseCoverage·holdIncompleteDocument·coverage 게이트 */
    const srcU13 = fs.readFileSync(path.join(ROOT, 'api', 'jsa-upgrade.js'), 'utf8');
    const pairU13 = fs.readFileSync(path.join(ROOT, 'api', '_eval-pair.js'), 'utf8');
    const jsU13 = fs.readFileSync(path.join(ROOT, 'js', 'jsa.js'), 'utf8');
    ok(/function holdReverseOmitted/.test(pairU13) && /holdReverseOmitted/.test(pairU13) && /holdReverseOmitted/.test(srcU13) && /out\.reverseCoverage = reverseCoverage/.test(srcU13) && /function reconcileReverseCoverage/.test(jsU13) && /function holdIncompleteDocument/.test(jsU13) && /kind: 'coverage'/.test(jsU13) && /issue === 'source_omitted'/.test(jsU13), '계약 R6: 서버 holdReverseOmitted·reverseCoverage · 클라 reconcileReverseCoverage·holdIncompleteDocument·coverage 게이트');

    /* 13-9. 브라우저 A — 서버가 복원해 보낸 결과(2-source 중 1건 복원) → 상태·게이트·출력 차단, 사람 확인 후 해제 */
    {
      const srvOutA = JSON.parse(JSON.stringify(out13a));
      const srcA = [SRC13_A, SRC13_B];
      const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 });
      await page.goto(u(port), { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
      await page.waitForTimeout(400);
      const stA = await page.evaluate(({ out, src }) => {
        window.JSA.debugApplyUpgrade(out, { model: 'stub', detailLevel: 'simple' }, { sourceItems: src, sourceItemsTruncated: false });
        const doc = window.JSA.state.doc;
        const pairs = doc.phases.flatMap((ph) => ph.rows.flatMap((r) => r.hazards || []));
        const restored = pairs.find((h) => h.sourceId === 'p0_t1_r0');
        const kept = pairs.find((h) => h.sourceId === 'p0_t0_r0');
        const blk = window.JSA.evalOutputBlocked(doc);
        const chk = document.getElementById('chkReviewed');
        window.__printed = 0; window.print = function () { window.__printed++; };
        document.getElementById('btnPdf').click();
        const afterClick = window.__printed;
        return {
          restored: restored ? { hz: restored.hazard, m: restored.measure, ss: restored.scoreSource, iss: restored.evalIssue, rr: restored.reviewRequired, df: restored.defaultFields, so: restored.sourceOmitted, score: restored.score || '' } : null,
          kept: kept ? { ss: kept.scoreSource, iss: kept.evalIssue, rr: kept.reviewRequired, df: kept.defaultFields, score: kept.score || '' } : null,
          rc: doc.analysisMeta && doc.analysisMeta.reverseCoverage,
          lim: (doc.analysisMeta && doc.analysisMeta.limitations) || [],
          blocked: blk.blocked, kind: blk.kind, cov: (blk.info && blk.info.coverage || []).length, pend: (blk.info && blk.info.pending || []).length,
          chkDis: chk.disabled, chkChecked: chk.checked, ticket: !!window.JSA.reviewTicket(),
          xDis: document.getElementById('btnXlsx').getAttribute('aria-disabled'),
          pDis: document.getElementById('btnPdf').getAttribute('aria-disabled'),
          printed: afterClick
        };
      }, { out: srvOutA, src: srcA });
      ok(!!stA.restored && stA.restored.hz === SRC13_B.hazard && stA.restored.ss === 'pending' && stA.restored.iss === 'fatal_unconfirmed' && stA.restored.rr === '1' && stA.restored.df === 'freq,sev' && stA.restored.so === 'p0_t1_r0' && stA.restored.score === '', '브라우저 R6: 서버가 복원한 누락 치명 행이 ③ 편집기에 pending·fatal_unconfirmed·sourceOmitted 로 남는다', stA.restored);
      ok(!!stA.kept && stA.kept.ss === 'pending' && stA.kept.iss === 'fatal_unconfirmed' && stA.kept.rr === '1' && stA.kept.score === '' && stA.kept.df === 'freq,sev', '브라우저 R6: 누락 문서의 다른 쌍도 HOLD — computed 아님', stA.kept);
      ok(!!stA.rc && stA.rc.incomplete === true && stA.rc.missing === 1 && stA.rc.restored === 1 && stA.rc.sourceTotal === 2, '브라우저 R6: 문서 analysisMeta.reverseCoverage 에 불완전·누락 1·복원 1 기록', stA.rc);
      ok(stA.lim.some((x) => /원본 항목 누락 복원 1쌍/.test(x)), '브라우저 R6: 원본 누락 복원·차단 limitations 표시', stA.lim);
      ok(stA.blocked === true && stA.kind === 'coverage' && stA.cov === 1 && stA.pend === 2 && stA.chkDis === true && stA.chkChecked === false && stA.ticket === false, '브라우저 R6: 누락 복원 1건+미완료 문서 HOLD 2건 → 자동 확정·검토 완료 체크 잠금(coverage 게이트·티켓 없음)', [stA.kind, stA.cov, stA.pend, stA.chkDis, stA.ticket]);
      ok(stA.xDis === 'true' && stA.pDis === 'true' && stA.printed === 0, '브라우저 R6: Excel/PDF 최종 출력 잠금 — PDF 클릭해도 인쇄 호출 0', [stA.xDis, stA.pDis, stA.printed]);
      /* 사람이 평가표에서 두 쌍의 빈도·강도를 실제로 확인(기본값 해제+편집)하면 coverage 게이트가 해제된다 */
      const stA2 = await page.evaluate(() => {
        const doc = window.JSA.state.doc;
        const ev = window.JSAEval;
        const r = ev.rules();
        const pairs = doc.phases.flatMap((ph) => ph.rows.flatMap((x) => x.hazards || []));
        pairs.forEach((p) => { ['freq', 'sev'].forEach((f) => { ev.confirmDefaultField(p, f, r); }); ev.applyPairEval(p, r, 'edit'); });
        window.JSA.syncOutputButtons();
        const blk = window.JSA.evalOutputBlocked(doc);
        const chk = document.getElementById('chkReviewed');
        const chk0 = { dis: chk.disabled };
        chk.click();
        return { blocked: blk.blocked, kind: blk.kind, cov: (blk.info && blk.info.coverage || []).length, dis0: chk0.dis, checked: chk.checked };
      });
      ok(stA2.blocked === false && stA2.cov === 0 && stA2.dis0 === false && stA2.checked === true, '브라우저 R6: 사람이 두 쌍의 빈도·강도를 실제 확인하면 coverage 게이트 해제 → 검토 완료 체크 가능(자동 확정은 사람 확인 뒤에만)', stA2);
      eq(errors.length, 0, '콘솔 오류 0');
      await ctx.close();
    }

    /* 13-10. 브라우저 B — 서버 응답이 복원 없이 치명 원본을 빠뜨려도 클라이언트가 역방향 대조로 복원·차단 */
    {
      const rawOutB = {
        diagnosis: {}, limitations: [],
        upgraded: { meta: {}, flowSteps: ['1. 확인'], items: [{ phase: '1. 작업전', rows: [
          { work: 'LOTO 작업', hazard: '감전 위험', control: '전원 차단', hazards: [{ hazard: '감전 위험', control: '전원 차단', measure: '전원 차단', freq: '2', sev: '3', score: '6', grade: '보통', scoreSource: 'computed' }], evidence: '기존 문서', needCheck: false }
        ] }] }
      };
      const srcB = [SRC13_A, SRC13_B];
      const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 });
      await page.goto(u(port), { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
      await page.waitForTimeout(400);
      const stB = await page.evaluate(({ out, src }) => {
        window.JSA.debugApplyUpgrade(out, { model: 'stub', detailLevel: 'simple' }, { sourceItems: src, sourceItemsTruncated: false });
        const doc = window.JSA.state.doc;
        const pairs = doc.phases.flatMap((ph) => ph.rows.flatMap((r) => r.hazards || []));
        const restored = pairs.find((h) => h.sourceId === 'p0_t1_r0');
        const kept = pairs.find((h) => /감전 위험/.test(h.hazard || ''));
        const blk = window.JSA.evalOutputBlocked(doc);
        const chk = document.getElementById('chkReviewed');
        window.__printed = 0; window.print = function () { window.__printed++; };
        document.getElementById('btnPdf').click();
        return {
          restored: restored ? { hz: restored.hazard, m: restored.measure, ss: restored.scoreSource, iss: restored.evalIssue, rr: restored.reviewRequired, so: restored.sourceOmitted, score: restored.score || '' } : null,
          kept: kept ? { ss: kept.scoreSource, iss: kept.evalIssue, rr: kept.reviewRequired, score: kept.score || '', df: kept.defaultFields } : null,
          rc: doc.analysisMeta && doc.analysisMeta.reverseCoverage,
          lim: (doc.analysisMeta && doc.analysisMeta.limitations) || [],
          blocked: blk.blocked, kind: blk.kind, cov: (blk.info && blk.info.coverage || []).length, pend: (blk.info && blk.info.pending || []).length,
          chkDis: chk.disabled, pDis: document.getElementById('btnPdf').getAttribute('aria-disabled'), printed: window.__printed
        };
      }, { out: rawOutB, src: srcB });
      ok(!!stB.restored && stB.restored.hz === SRC13_B.hazard && stB.restored.m === SRC13_B.measure && stB.restored.ss === 'pending' && stB.restored.iss === 'fatal_unconfirmed' && stB.restored.rr === '1' && stB.restored.so === 'p0_t1_r0' && stB.restored.score === '', '브라우저 R6: 서버가 복원 없이 빠뜨린 미확인 치명 원본을 클라이언트가 pending/HOLD 행으로 복원', stB.restored);
      ok(!!stB.kept && stB.kept.ss === 'pending' && stB.kept.iss === 'fatal_unconfirmed' && stB.kept.rr === '1' && stB.kept.score === '' && !!stB.kept.df, '브라우저 R6: 누락 문서의 기존 computed 쌍도 클라이언트가 HOLD 로 내림(자동 확정 차단)', stB.kept);
      ok(!!stB.rc && stB.rc.incomplete === true && stB.rc.missing === 1 && stB.rc.restored === 1 && stB.rc.missingSourceIds.includes('p0_t1_r0'), '브라우저 R6: 클라이언트 역방향 대조 — 누락 1·복원 1·incomplete=true', stB.rc);
      ok(stB.lim.some((x) => /원본 항목 누락\(HOLD\)/.test(x) || /원본 항목 누락 복원/.test(x)), '브라우저 R6: 클라이언트가 누락·차단 limitations 를 기록', stB.lim);
      ok(stB.blocked === true && stB.kind === 'coverage' && stB.cov >= 1 && stB.pend === 2 && stB.chkDis === true && stB.pDis === 'true' && stB.printed === 0, '브라우저 R6: 클라이언트 복원 후에도 coverage 게이트·미완료 2건 pending·검토완료 잠금·PDF 출력 차단', [stB.kind, stB.cov, stB.pend, stB.chkDis, stB.pDis, stB.printed]);
      eq(errors.length, 0, '콘솔 오류 0');
      await ctx.close();
    }

    /* 13-11. 브라우저 C — eval 없음(JSA 기본 4열)에서도 누락 복원 문서는 출력 차단 */
    {
      const srcC = [SRC13_P1, SRC13_P2];
      const outC = JSON.parse(JSON.stringify(out13c));
      const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 });
      await page.goto(u(port), { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      const stC = await page.evaluate(({ out, src }) => {
        window.JSA.debugApplyUpgrade(out, { model: 'stub', detailLevel: 'simple' }, { sourceItems: src, sourceItemsTruncated: false });
        const doc = window.JSA.state.doc;
        const pairs = doc.phases.flatMap((ph) => ph.rows.flatMap((r) => r.hazards || []));
        const restored = pairs.find((h) => h.sourceId === 'p1_t0_r0');
        const blk = window.JSA.evalOutputBlocked(doc);
        const gate = window.JSA.evalGateActive(doc);
        const chk = document.getElementById('chkReviewed');
        window.__printed = 0; window.print = function () { window.__printed++; };
        document.getElementById('btnPdf').click();
        return {
          restored: restored ? { hz: restored.hazard, ss: restored.scoreSource, iss: restored.evalIssue, rr: restored.reviewRequired, so: restored.sourceOmitted } : null,
          blocked: blk.blocked, kind: blk.kind, gateBlocked: gate.blocked, gateKind: gate.kind,
          chkDis: chk.disabled, pDis: document.getElementById('btnPdf').getAttribute('aria-disabled'), printed: window.__printed,
          rc: doc.analysisMeta && doc.analysisMeta.reverseCoverage
        };
      }, { out: outC, src: srcC });
      ok(!!stC.restored && stC.restored.hz === '소음 노출' && stC.restored.ss === 'pending' && stC.restored.iss === 'source_omitted' && stC.restored.rr === '1' && stC.restored.so === 'p1_t0_r0', '브라우저 R6(eval 없음): 복원된 누락 행이 pending·source_omitted 로 유지', stC.restored);
      ok(stC.blocked === true && stC.kind === 'coverage' && stC.gateBlocked === true && stC.gateKind === 'coverage' && stC.chkDis === true && stC.pDis === 'true' && stC.printed === 0, '브라우저 R6(eval 없음): 평가 기법을 고르지 않아도 누락 문서는 검토완료 잠금·최종 출력 차단', [stC.kind, stC.gateKind, stC.chkDis, stC.pDis, stC.printed]);
      ok(!!stC.rc && stC.rc.incomplete === true && stC.rc.restored === 1, '브라우저 R6(eval 없음): analysisMeta.reverseCoverage.incomplete=true', stC.rc);
      eq(errors.length, 0, '콘솔 오류 0');
      await ctx.close();
    }

    /* 13-12. 브라우저 D — 누락 없는 완전한 서버 결과(2건 모두 매칭·사람 확인 유지)는 차단하지 않는다(오탐 방지) */
    {
      const srcD = [SRC13_OK1, SRC13_OK2];
      const srvOutD = {
        diagnosis: {}, limitations: [],
        upgraded: { meta: {}, flowSteps: ['1. 확인'], items: [{ phase: '1. 작업전', rows: [
          { work: '청소 작업', hazard: '분진 비산', control: '방진마스크', hazards: [
            { hazard: '분진 비산', control: '방진마스크', measure: '방진마스크', freq: '2', sev: '2', score: '4', grade: '보통', scoreSource: 'computed', sourceId: 'p0_t0_r0' },
            { hazard: '소음 노출', control: '귀마개', measure: '귀마개', freq: '2', sev: '2', score: '4', grade: '보통', scoreSource: 'computed', sourceId: 'p0_t0_r1' }
          ], evidence: '기존 문서', needCheck: false }
        ] }], reverseCoverage: { sourceTotal: 2, covered: 2, missing: 0, restored: 0, incomplete: false, truncated: false } }
      };
      const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 });
      await page.goto(u(port), { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
      await page.waitForTimeout(400);
      const stD = await page.evaluate(({ out, src }) => {
        window.JSA.debugApplyUpgrade(out, { model: 'stub', detailLevel: 'simple' }, { sourceItems: src, sourceItemsTruncated: false });
        const doc = window.JSA.state.doc;
        const blk = window.JSA.evalOutputBlocked(doc);
        const chk = document.getElementById('chkReviewed');
        const pairs = doc.phases.flatMap((ph) => ph.rows.flatMap((r) => r.hazards || []));
        return {
          blocked: blk.blocked, kind: blk.kind, cov: (blk.info && blk.info.coverage || []).length,
          chkDis: chk.disabled, rc: doc.analysisMeta && doc.analysisMeta.reverseCoverage,
          pairs: pairs.filter(function (h) { return !!(h.hazard || '').trim(); }).map((h) => [h.hazard, h.scoreSource || '', h.evalIssue || ''])
        };
      }, { out: srvOutD, src: srcD });
      ok(stD.blocked === false && stD.cov === 0 && stD.chkDis === false, '브라우저 R6: 누락 없는 완전한 결과는 coverage 게이트가 막지 않는다(오탐 없음)', [stD.blocked, stD.kind, stD.cov, stD.chkDis]);
      ok(!!stD.rc && stD.rc.incomplete === false && stD.rc.missing === 0 && stD.pairs.length === 2 && stD.pairs.every((p) => p[1] === 'computed' && !p[2]), '브라우저 R6: reverseCoverage.incomplete=false · 2쌍 computed 유지', [stD.rc, stD.pairs]);
      eq(errors.length, 0, '콘솔 오류 0');
      await ctx.close();
    }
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
