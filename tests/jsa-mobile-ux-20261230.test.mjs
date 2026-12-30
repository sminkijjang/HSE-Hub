/* ============================================================================
   HSE-Hub — AI 위험성평가 모바일 실사용 UX·문구·순서·폴백 회귀 (2026-12-30)

   민기님 아이폰 실기기 제보(IMG_0351~0361) + 추가 요청 반영 확인
     ① 기법별 문구 동적화: JSA가 아닌 기법(빈도×강도·체크리스트 등)을 고르면
        생성 방식 선택·내 양식으로 출력 문구의 「JSA」가 「위험성평가」로 바뀐다.
     ② 화면 순서: ③ AI 분석 결과 → ④ 평가표(빈도·강도 선택) → ⑤ 표준 미리보기·출력.
     ③ 모바일 평가표 select 글자 크기 13px·잘림 없음(전역 16px !important 우회).
     ④ 위험도 「—」 누락: 치명 위험 + 미확인 기본값은 의도된 보류 — 카드 안에 보류 안내를 보여 주고
        빈 등급 칸에 「기본값」 배지를 붙이지 않는다.
     ⑤ 무료 AI 폴백: OpenRouter 무료 모델 3개 공평 배분 · Groq 일시 실패 1회 재시도(429 제외) ·
        Gemini 5xx 재시도 · 실패 응답에 시도 사유(serverDetail).
     ⑥ 위험도 매트릭스: 빈도×강도 기법에서 세로 빈도·가로 강도 칸에 점수·등급 색·건수 배지,
        행을 고치면 건수 즉시 갱신, 390px 모바일에서도 한눈에 들어온다.

   실행
     PLAYWRIGHT_CORE=… PW_EXE=… node tests/jsa-mobile-ux-20261230.test.mjs
     (외부 AI 호출 없음 · /api/* 는 페이지/가상 시계에서 가로챈다 · 유료 API 0)
   ========================================================================== */
import assert from 'node:assert';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.MOBILE_UX_SHOTS || path.join(ROOT, 'deliverables', 'pr-jsa-mobile-ux-20261230', 'screens');
fs.mkdirSync(SHOTS, { recursive: true });
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2'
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

let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, detail) {
  if (cond) { pass++; console.log('PASS  ' + label + (detail !== undefined ? '  — ' + JSON.stringify(detail) : '')); }
  else { fail++; failures.push(label); console.log('FAIL  ' + label + (detail !== undefined ? '  — ' + JSON.stringify(detail) : '')); }
}
function eq(a, b, label) { ok(JSON.stringify(a) === JSON.stringify(b), label, a); }

/* ============================================================================
   Part 1 — 서버 무료 AI 폴백 (가상 시계 · api/jsa-analyze.js 직접 실행)
   ========================================================================== */
const API_DIR = path.join(ROOT, 'api');
const HANDLER = path.join(API_DIR, 'jsa-analyze.js');
const GuardAuth = require(path.join(ROOT, 'tests', 'helpers', 'sec05a-test-auth.cjs'));
GuardAuth.installEnv();

const START = Date.UTC(2026, 11, 30, 4, 0, 0);
let now = START;
const realNow = Date.now;
Date.now = () => now;
const timers = new Map();
let tid = 0;
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
let inVirtual = false;
globalThis.setTimeout = (fn, ms) => {
  if (!inVirtual) return realSetTimeout(fn, ms);
  const id = ++tid; timers.set(id, { fn, due: now + Math.max(0, ms | 0) }); return id;
};
globalThis.clearTimeout = (id) => (inVirtual ? timers.delete(id) : realClearTimeout(id));
const nextDue = () => { let b = null; for (const [id, x] of timers) if (!b || x.due < b.due || (x.due === b.due && id < b.id)) b = { id, ...x }; return b; };
/* Part 1(가상 시계)에서만 runAnalyze 가 잠깐 가상 시계를 켠다 — 브라우저(Playwright)는 실제 타이머를 쓴다 */

const GOOD = {
  summary: '컨베이어 롤러 교체. 방호덮개가 열려 있다.',
  flow: ['1. 작업허가', '2. LOTO', '3. 덮개 해체', '4. 롤러 교체', '5. 복구·재가동'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: 'LOTO', hazard: '재가동 끼임', measure: '전원 차단·잠금', evidence: '입력정보 기반' }] },
    { phase: '2. 작업시', rows: [{ task: '교체', hazard: '협착', measure: '공구 사용', evidence: '입력정보 기반' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '복구', hazard: '재가동', measure: '방호장치 확인', evidence: '입력정보 기반' }] }
  ],
  observed: ['컨베이어'], needCheck: ['프레임 사이 확인'], ppe: ['안전화'], tools: ['렌치']
};
const TEXT_BODY = {
  detailLevel: 'simple',
  meta: { taskName: '컨베이어 롤러 교체', taskSummary: '컨베이어 롤러 교체 작업.', equipment: '컨베이어(CV-201)' },
  photos: []
};
/* 영상 8프레임 본문 (유효 JPEG) */
function jpegBuf() {
  return Buffer.concat([
    Buffer.from([0xFF, 0xD8]),
    Buffer.from([0xFF, 0xC0, 0, 11, 8, 0x02, 0x58, 0x03, 0x20, 1, 1, 0x11, 0]),
    Buffer.from([0xFF, 0xDA, 0, 8, 1, 1, 0, 0, 0x3F, 0]), Buffer.from([0x12, 0x34, 0x56]), Buffer.from([0xFF, 0xD9])
  ]);
}
const REAL_FRAME_B64 = jpegBuf().toString('base64');
const videoBody = (n, detail) => ({
  detailLevel: detail || 'detailed', sourceType: 'video',
  frameTimestamps: Array.from({ length: n }, (_, i) => +(i * (16 / n)).toFixed(1)),
  meta: { taskName: '크레인 화물 인양' },
  photos: Array.from({ length: n }, (_, i) => ({ name: '영상 00분' + String(Math.floor(i * (16 / n))).padStart(2, '0') + '초', mimeType: 'image/jpeg', data: REAL_FRAME_B64 }))
});

async function runAnalyze(scn) {
  now = START; timers.clear();
  inVirtual = true;
  Date.now = () => now;
  const calls = [];
  const payloadFor = (kind) => (kind === 'gemini'
    ? { ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(GOOD) }] }, finishReason: 'STOP' }] }) }
    : { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(GOOD) }, finish_reason: 'stop' }] }) });
  globalThis.fetch = async (url, opts) => {
    const kind = /generativelanguage/.test(url) ? 'gemini' : /api\.groq\.com/.test(url) ? 'groq' : /openrouter\.ai/.test(url) ? 'openrouter' : 'other';
    let model = '';
    try { model = JSON.parse(String(opts.body || '{}')).model || ''; } catch (e) { /* gemini 는 URL 에 모델 */ }
    if (!model) { const m = /\/models\/([^/]+):/.exec(String(url)); model = m ? m[1] : ''; }
    const call = { kind, model, at: now - START, aborted: false };
    calls.push(call);
    if (opts.signal) opts.signal.addEventListener('abort', () => { call.aborted = true; }, { once: true });
    const nth = calls.filter((c) => c.kind === kind).length;
    const spec = typeof scn[kind] === 'function' ? scn[kind]({ model, nth, kind }) : (scn[kind] || { mode: 'hang' });
    if (!spec) return new Promise((_, rej) => { const err = new Error('aborted'); const fire = () => rej(err); if (opts.signal && opts.signal.aborted) return fire(); if (opts.signal) opts.signal.addEventListener('abort', fire, { once: true }); });
    if (spec.mode === 'hang') {
      return new Promise((_, rej) => { const err = new Error('aborted'); const fire = () => rej(err); if (opts.signal && opts.signal.aborted) return fire(); if (opts.signal) opts.signal.addEventListener('abort', fire, { once: true }); });
    }
    if (spec.mode === 'status') return { ok: false, status: spec.status, text: async () => JSON.stringify({ error: { message: 'err ' + spec.status } }) };
    return payloadFor(kind);
  };
  for (const k of Object.keys(require.cache)) if (k.startsWith(API_DIR)) delete require.cache[k];
  process.env.GEMINI_API_KEY = 'x'; process.env.GROQ_API_KEY = 'x'; process.env.OPENROUTER_API_KEY = 'x';
  if (scn.hedgeMs == null) delete process.env.JSA_HEDGE_MS; else process.env.JSA_HEDGE_MS = String(scn.hedgeMs);
  const handler = require(HANDLER);
  GuardAuth.installRoleResolver(require(path.join(API_DIR, '_guard.js')), 'member');
  let out = null;
  const res = { statusCode: 200, headers: {}, setHeader() { }, status(c) { this.statusCode = c; return this; }, json(o) { out = o; return this; }, end() { } };
  const req = { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, GuardAuth.authHeader()), body: scn.body || TEXT_BODY, socket: { remoteAddress: '10.9.9.9' } };
  let done = false;
  const p = Promise.resolve(handler(req, res)).then(() => { done = true; }, () => { done = true; });
  const guard = realNow() + 15000;
  while (!done && realNow() < guard) {
    await new Promise((r) => setImmediate(r));
    if (done) break;
    const d = nextDue();
    if (d) { timers.delete(d.id); now = Math.max(now, d.due); d.fn(); }
  }
  await p;
  const elapsed = (now - START) / 1000;
  Date.now = realNow;
  inVirtual = false;
  return { status: res.statusCode, out: out || {}, calls, elapsed, count: calls.reduce((a, c) => (a[c.kind] = (a[c.kind] || 0) + 1, a), {}) };
}

/* ============================================================================
   Part 2 — 브라우저 (390×844 모바일 · 1440×900 PC)
   ========================================================================== */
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
/* AI 응답에서 빈도·강도가 빠진 경우 → 기본값 2·2 → 치명 위험(협착·사망 등)은 미확인 기본값이라 점수 보류 */
const ANALYSIS_FS_NOFIELDS = mkAnalysis(EV_FS, [
  [{ hazard: '전원 차단 미확인 시 협착', measure: 'LOTO 후 무전압 확인' }],
  [{ hazard: '화물 붕괴 시 대형 인명 사고 발생 위험', measure: '정지 확인 후 청소' }, { hazard: '분진 비산', measure: '방진마스크' }],
  [{ hazard: '체결 누락 재가동', measure: '볼트 4개 확인' }]
]);

const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'face-grace-600.jpg');

async function newPage(browser, viewport, analyzeData) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  page.on('dialog', (d) => { d.accept().catch(() => {}); });
  await page.route('**/api/jsa-analyze', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(analyzeData) });
  });
  await page.route('**/api/jsa-upgrade', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'stub_no_upgrade', message: 'stub' }) });
  });
  return { ctx, page, errors };
}
const u = (port) => 'http://127.0.0.1:' + port + '/jsa.html?test=1';
async function shot(page, sel, name) {
  const style = await page.addStyleTag({
    content: '.uh-header,[data-hb-header],#hbBackBar,.hb-floatback,.hb-totop,#scrollTopBtn,#uhAiBtn,#hseAgentFab,.hb-ai-fab,#toast,.uh-drawer{display:none!important}'
  }).catch(() => null);
  const file = path.join(SHOTS, name);
  try { await page.locator(sel).screenshot({ path: file }); }
  catch (e) { await page.screenshot({ path: file }); }
  if (style) await style.evaluate((el) => el.remove()).catch(() => {});
  return file;
}

const server = await startServer();
const port = server.address().port;
const pw = await loadPlaywright();
const browser = await pw.chromium.launch({ executablePath: process.env.PW_EXE || undefined, args: ['--no-sandbox'] });

try {
  /* ======================================================= Part 1. 서버 폴백 */
  console.log('\n[1] 서버 무료 AI 폴백 — 공평 배분 · 일시 실패 재시도 · 시도 사유');
  {
    /* 1-1. OpenRouter 무료 모델 3개 중 앞 두 개가 무응답이어도 세 번째가 차례를 받는다 */
    const S1 = await runAnalyze({
      body: videoBody(8, 'detailed'),
      gemini: { mode: 'hang' },
      groq: { mode: 'status', status: 429 },
      openrouter: ({ model }) => (/gemma-4-26b/.test(model) ? { mode: 'ok' } : { mode: 'hang' })
    });
    ok(S1.out.ok === true && S1.out.provider === 'openrouter' && /gemma-4-26b/.test(String(S1.out.model)), '앞 무료 모델 2개 무응답 → 세 번째 OpenRouter 무료 모델로 성공', [S1.out.ok, S1.out.provider, S1.out.model]);
    ok((S1.count.openrouter || 0) === 3 && S1.elapsed <= 110, 'OpenRouter 무료 모델 3개 모두 시도 · 예산 110초 안', [S1.count.openrouter, S1.elapsed]);

    /* 1-2. Groq 일시 타임아웃 → 같은 모델 1회 재시도로 성공 (무료 호출 1회 추가) */
    const S2 = await runAnalyze({
      body: TEXT_BODY,
      gemini: { mode: 'hang' },
      groq: ({ nth }) => (nth === 1 ? { mode: 'hang' } : { mode: 'ok' })
    });
    ok(S2.out.ok === true && S2.out.provider === 'groq' && (S2.count.groq || 0) === 2, 'Groq 첫 호출 타임아웃 → 1회 재시도 성공', [S2.out.provider, S2.count.groq, S2.elapsed]);

    /* 1-3. Groq 429(한도)는 재시도하지 않고 다음 무료 제공자로 */
    const S3 = await runAnalyze({
      body: TEXT_BODY,
      gemini: { mode: 'hang' },
      groq: { mode: 'status', status: 429 },
      openrouter: { mode: 'ok' }
    });
    ok(S3.out.ok === true && S3.out.provider === 'openrouter' && (S3.count.groq || 0) === 1, 'Groq 429 → 재시도 없이 OpenRouter 로 폴백', [S3.count.groq, S3.out.provider]);

    /* 1-4. Gemini 503 → 같은 모델 1회 재시도 후 실패 시 다음 모델 */
    let g503 = 0;
    const S4 = await runAnalyze({
      body: TEXT_BODY,
      gemini: ({ nth }) => (nth === 1 && g503++ < 1 ? { mode: 'status', status: 503 } : { mode: 'ok' }),
      groq: { mode: 'status', status: 429 },
      openrouter: { mode: 'status', status: 429 }
    });
    ok(S4.out.ok === true && S4.out.provider === 'gemini' && (S4.count.gemini || 0) === 2, 'Gemini 503 → 같은 모델 1회 재시도 후 성공', [S4.count.gemini, S4.out.provider]);

    /* 1-5. 전부 실패 → 실패 응답에 시도 사유(serverDetail)가 남는다 */
    const S5 = await runAnalyze({
      body: TEXT_BODY,
      gemini: { mode: 'status', status: 429 },
      groq: { mode: 'status', status: 429 },
      openrouter: { mode: 'status', status: 429 }
    });
    ok(S5.out.ok === false && S5.out.error === 'ai_failed' && /groq|openrouter/.test(String(S5.out.serverDetail || '')), '전부 실패해도 200 + 빈 뼈대 · serverDetail 에 시도 사유 기록', String(S5.out.serverDetail || '').slice(0, 80));
  }

  /* ======================================================= Part 2. 모바일 390 */
  console.log('\n[2] 390×844 모바일 — 순서(④ 평가표 → ⑤ 미리보기) · 매트릭스 · select 13px');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 390, height: 844 }, ANALYSIS_FS);
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1500);

    const order = await page.evaluate(() => {
      const ev = document.getElementById('evalResultCard');
      const pv = document.getElementById('previewWrap');
      const evH2 = ev.querySelector('h2');
      const pvCard = pv.closest('.card');
      const pvH2 = pvCard.querySelector('h2');
      const badge = (h) => (h.querySelector('span.w-6') || {}).textContent || '';
      return {
        evalBeforePreview: !!(ev.compareDocumentPosition(pv) & Node.DOCUMENT_POSITION_FOLLOWING),
        evalNum: badge(evH2), previewNum: badge(pvH2),
        evalTitle: evH2.textContent.replace(/\s+/g, ' ').trim(),
        matrixBeforeTable: !!(document.getElementById('evalMatrix').compareDocumentPosition(document.getElementById('evalResultWrap')) & Node.DOCUMENT_POSITION_FOLLOWING)
      };
    });
    ok(order.evalBeforePreview === true && order.matrixBeforeTable === true, '평가표 카드(④)가 미리보기(⑤)·평가표 표보다 먼저', order);
    eq([order.evalNum, order.previewNum], ['4', '5'], '단계 번호 ④ 평가표 → ⑤ 표준 양식 미리보기·출력');

    /* 매트릭스 9칸 · 건수 배지 · 점수·등급 */
    const mx = await page.evaluate(() => {
      const cells = Array.from(document.querySelectorAll('#evalMatrix .evmx td[data-evmx-freq]'));
      const o = {};
      cells.forEach((td) => { o[td.getAttribute('data-evmx-freq') + 'x' + td.getAttribute('data-evmx-sev')] = { score: td.getAttribute('data-evmx-score'), grade: td.getAttribute('data-evmx-grade'), count: Number(td.getAttribute('data-evmx-count')), cls: td.className, text: td.textContent.replace(/\s+/g, ' ').trim() }; });
      const rowHeads = Array.from(document.querySelectorAll('#evalMatrix .evmx tbody th')).map((t) => t.textContent.replace(/\s+/g, ' ').trim());
      const colHeads = Array.from(document.querySelectorAll('#evalMatrix .evmx thead th')).map((t) => t.textContent.replace(/\s+/g, ' ').trim());
      const box = document.querySelector('#evalMatrix .evmx').getBoundingClientRect();
      return { n: cells.length, o, rowHeads, colHeads, width: box.width, vw: window.innerWidth };
    });
    eq(mx.n, 9, '빈도×강도 3×3 매트릭스 9칸');
    ok(mx.o['2x3'].count === 1 && mx.o['2x3'].score === '6' && mx.o['2x3'].grade === '보통' && /has-count/.test(mx.o['2x3'].cls), '칸(빈도2·강도3) = 점수 6 · 보통 · 1건 배지', mx.o['2x3']);
    ok(mx.o['3x3'].count === 1 && mx.o['3x3'].score === '9' && mx.o['3x3'].grade === '높음' && /evmx-g2/.test(mx.o['3x3'].cls), '칸(3·3) = 9 · 높음(빨강 계열) · 1건', mx.o['3x3']);
    ok(mx.o['1x2'].count === 1 && mx.o['1x2'].grade === '낮음' && /evmx-g0/.test(mx.o['1x2'].cls), '칸(1·2) = 2 · 낮음(초록 계열) · 1건', mx.o['1x2']);
    ok(mx.o['2x2'].count === 1 && mx.o['1x1'].count === 0 && mx.o['3x1'].count === 0, '평가표에 없는 칸은 0건', [mx.o['2x2'].count, mx.o['1x1'].count]);
    ok(mx.width <= mx.vw - 16, '390px 화면에서 매트릭스가 가로로 넘치지 않음', [Math.round(mx.width), mx.vw]);
    ok(mx.rowHeads[0].startsWith('3') && mx.colHeads[1].startsWith('1'), '세로 빈도는 높은 값부터 · 가로 강도는 1부터', [mx.rowHeads, mx.colHeads]);

    /* 실시간 갱신 — 첫 카드 빈도 2 → 1 로 바꾸면 (2·3) 0건, (1·3) 1건 */
    const selInfo = await page.evaluate(() => {
      const s = document.querySelector('#evalResultWrap .ev-mob select[data-field="freq"]');
      const cs = getComputedStyle(s);
      const cv = document.createElement('canvas').getContext('2d');
      cv.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
      const txt = s.options[s.selectedIndex] ? s.options[s.selectedIndex].text : '';
      const w = cv.measureText(txt).width;
      return { fontSize: cs.fontSize, selW: s.clientWidth, textW: w, txt, boxH: s.getBoundingClientRect().height };
    });
    ok(parseFloat(selInfo.fontSize) >= 13 && parseFloat(selInfo.fontSize) <= 14, '모바일 평가표 select 글자 13~14px (전역 16px 우회)', selInfo.fontSize);
    ok(selInfo.textW + 14 <= selInfo.selW, '선택 상자 안에 「2 · 가끔 (1주일에 1회 정도)」가 잘리지 않고 들어감', [Math.round(selInfo.textW), selInfo.selW, selInfo.txt]);
    ok(selInfo.boxH >= 30, '선택 상자 높이 2rem(32px) — 누르기 편함', selInfo.boxH);

    await page.locator('#evalResultWrap .ev-mob select[data-field="freq"]').first().selectOption('1');
    await page.waitForTimeout(400);
    const mx2 = await page.evaluate(() => {
      const g = (f, s) => Number(document.querySelector('#evalMatrix td[data-evmx-freq="' + f + '"][data-evmx-sev="' + s + '"]').getAttribute('data-evmx-count'));
      return { f13: g('1', '3'), f23: g('2', '3'), f12: g('1', '2'), total: Array.from(document.querySelectorAll('#evalMatrix td[data-evmx-freq]')).reduce((n, td) => n + Number(td.getAttribute('data-evmx-count')), 0) };
    });
    ok(mx2.f13 === 1 && mx2.f23 === 0 && mx2.total === 4, '빈도 변경 → 매트릭스 건수 즉시 이동(2·3 → 1·3, 합계 4건 유지)', mx2);

    /* 미리보기 안내: 고치는 곳은 위 「4. 평가표」 */
    const pvHint = await page.locator('#pvEditHint').innerText();
    ok(/「4\. 평가표」/.test(pvHint) && /위/.test(pvHint) && !/5\. 평가표/.test(pvHint), '미리보기 안내가 「위 4. 평가표」를 가리킴', pvHint);

    await shot(page, '#evalResultCard', 'mobile-390-freqsev-eval-matrix.png');
    await page.evaluate(() => document.getElementById('evalResultCard').scrollIntoView());
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SHOTS, 'mobile-390-freqsev-eval-matrix-viewport.png') });
    await shot(page, '#secResult', 'mobile-390-freqsev-result.png');
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  console.log('\n[3] 390×844 모바일 — 기법별 문구(「JSA」→「위험성평가」) · 치명 위험 보류 안내');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 390, height: 844 }, ANALYSIS_FS_NOFIELDS);
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    /* 사진 2장을 붙여 생성 방식 선택 상자 노출 (JSA 기본 상태) */
    await page.setInputFiles('#fileInput', [FIXTURE, FIXTURE]);
    await page.waitForTimeout(1500);
    const jsaWording = await page.evaluate(() => ({
      s: document.getElementById('batchModeSingleName').textContent,
      p: document.getElementById('batchModePerName').textContent,
      hint: document.getElementById('batchPhotoHint').textContent,
      ft: document.getElementById('formFitTitle').textContent, fd: document.getElementById('formFitDesc').textContent,
      vis: !document.getElementById('batchPhotoMode').classList.contains('hidden')
    }));
    ok(jsaWording.vis && /JSA 1건/.test(jsaWording.s) && /JSA 여러 건/.test(jsaWording.p) && /JSA 1건/.test(jsaWording.hint) && /내 JSA 양식으로 출력/.test(jsaWording.ft), 'JSA(기본)에서는 기존처럼 「JSA」 문구 유지', [jsaWording.s, jswordingSafe(jsaWording.ft)]);

    /* checklist 로 전환 → 「위험성평가」 */
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.waitForTimeout(300);
    const chkWording = await page.evaluate(() => ({
      s: document.getElementById('batchModeSingleName').textContent,
      sd: document.getElementById('batchModeSingleDesc').textContent,
      p: document.getElementById('batchModePerName').textContent,
      pd: document.getElementById('batchModePerDesc').textContent,
      hint: document.getElementById('batchPhotoHint').textContent,
      ft: document.getElementById('formFitTitle').textContent, fd: document.getElementById('formFitDesc').textContent,
      btn: document.getElementById('btnAnalyzeText').textContent
    }));
    ok(!/JSA/.test(Object.values(chkWording).join(' ')), 'checklist 선택 → 생성 방식·안내·내 양식 문구에 JSA 없음', chkWording);
    ok(/위험성평가 1건/.test(chkWording.s) && /위험성평가 여러 건/.test(chkWording.p) && /내 위험성평가 양식으로 출력/.test(chkWording.ft) && /위험성평가 양식\(/.test(chkWording.fd), 'checklist → 「위험성평가」 명칭으로 자연스럽게 바뀜', [chkWording.s, chkWording.ft]);
    await page.locator('#batchPhotoModes [data-batch-mode="perPhoto"]').click();
    await page.waitForTimeout(200);
    const perHint = await page.locator('#batchPhotoHint').innerText();
    const perBtn = await page.locator('#btnAnalyzeText').innerText();
    ok(/위험성평가 2건/.test(perHint) && !/JSA/.test(perHint) && /작업별 위험성평가 2건/.test(perBtn), ' 작업별 분리 안내·버튼도 「위험성평가 N건」', [perHint.slice(0, 40), perBtn]);
    await shot(page, '#batchPhotoMode', 'mobile-390-wording-checklist-batchmode.png');

    /* freq_sev 도 「위험성평가」 · JSA 로 돌아오면 「JSA」 */
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(200);
    ok(/위험성평가 1건/.test(await page.locator('#batchModeSingleName').innerText()), 'freq_sev 선택 → 「위험성평가 1건」');
    await page.locator('#evalMethodSelect [data-eval="jsa"]').click();
    await page.waitForTimeout(200);
    ok(/JSA 1건/.test(await page.locator('#batchModeSingleName').innerText()) && /내 JSA 양식으로 출력/.test(await page.locator('#formFitTitle').innerText()), 'JSA 로 되돌리면 「JSA」 문구 복귀');

    /* freq_sev 로 분석 → 치명 위험 보류 카드 안내 */
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1500);
    const hold = await page.evaluate(() => {
      const notes = Array.from(document.querySelectorAll('#evalResultWrap .ev-mob .ev-hold-note'));
      const cards = Array.from(document.querySelectorAll('#evalResultWrap .ev-mob > div'));
      const holdCard = cards.find((c) => c.querySelector('.ev-hold-note'));
      const okCard = cards.find((c) => !c.querySelector('.ev-hold-note'));
      const sel = holdCard ? holdCard.querySelector('select[data-field="grade"]') : null;
      const inp = holdCard ? holdCard.querySelector('input[data-field="score"]') : null;
      return {
        notes: notes.length,
        text: notes[0] ? notes[0].textContent : '',
        holdCardDefs: holdCard ? holdCard.querySelectorAll('.ev-def').length : -1,
        gradeBadgeOnEmpty: holdCard ? !!Array.from(holdCard.querySelectorAll('label')).find((l) => l.textContent.includes('등급')).querySelector('.ev-def') : null,
        gradeVal: sel ? sel.value : null, scoreVal: inp ? inp.value : null,
        okCardText: okCard ? okCard.textContent.replace(/\s+/g, ' ').slice(0, 160) : '',
        okCardScore: okCard ? (okCard.querySelector('input[data-field="score"]') || {}).value : null
      };
    });
    ok(hold.notes >= 1 && /치명 위험/.test(hold.text) && /보류/.test(hold.text) && /기본값/.test(hold.text), '치명 위험 보류 카드 안에 이유·해제 방법 안내 표시', hold.text.slice(0, 70));
    ok(hold.gradeVal === '' && hold.scoreVal === '' && hold.gradeBadgeOnEmpty === false, '보류 카드: 위험도·등급 빈칸 + 빈 등급 칸에 「기본값」 배지 없음', [hold.scoreVal, hold.gradeVal, hold.gradeBadgeOnEmpty]);
    ok(hold.holdCardDefs === 2, '보류 카드의 「기본값」 배지는 빈도·강도 2개만(등급 배지 제거)', hold.holdCardDefs);
    ok(/4/.test(String(hold.okCardScore)) && !/치명 위험/.test(hold.okCardText), '비치명 위험요소 카드는 초안 기본값 4 유지', hold.okCardScore);
    await shot(page, '#evalResultWrap', 'mobile-390-fatal-hold-cards.png');
    /* 분석 뒤 결과 화면의 「내 양식으로 출력」 문구도 위험성평가로 바뀌어 있다 */
    const ffAfter = await page.locator('#formFitTitle').innerText();
    ok(/내 위험성평가 양식으로 출력/.test(ffAfter), '결과 화면 「내 양식으로 출력」도 「위험성평가」 문구', ffAfter);
    await page.evaluate(() => { const d = document.getElementById('formFitBox'); if (d) d.open = true; });
    await page.waitForTimeout(200);
    await shot(page, '#formFitBox', 'mobile-390-wording-freqsev-formfit.png');

    /* 매트릭스는 checklist 초기 화면에서 숨김 */
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.waitForTimeout(300);
    const mxChk = await page.evaluate(() => document.querySelectorAll('#evalMatrix .evmx').length);
    ok(mxChk === 0, '체크리스트 기법에서는 위험도 매트릭스를 표시하지 않음', mxChk);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  console.log('\n[4] 1440×900 PC — 매트릭스 · 평가표 표 순서 · JSA 기법은 숨김');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, ANALYSIS_FS);
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1500);
    const d = await page.evaluate(() => {
      const cells = Array.from(document.querySelectorAll('#evalMatrix .evmx td[data-evmx-freq]'));
      const first = document.querySelector('#evalMatrix .evmx td[data-evmx-freq="3"][data-evmx-sev="3"]');
      const order = (a, b) => !!(document.getElementById(a).compareDocumentPosition(document.getElementById(b)) & Node.DOCUMENT_POSITION_FOLLOWING);
      return {
        n: cells.length, c33: first ? first.textContent.replace(/\s+/g, ' ').trim() : '',
        ruleBeforeMatrix: order('evalResultRule', 'evalMatrix'), matrixBeforeWrap: order('evalMatrix', 'evalResultWrap'),
        wrapBeforePreview: order('evalResultWrap', 'previewWrap'),
        deskSelFont: getComputedStyle(document.querySelector('#evalResultWrap .ev-desk select[data-field="freq"]')).fontSize
      };
    });
    eq(d.n, 9, 'PC 에서도 매트릭스 9칸');
    ok(/9/.test(d.c33) && /높음/.test(d.c33) && /1건/.test(d.c33), 'PC 매트릭스 (3·3) 칸 = 9 · 높음 · 1건', d.c33);
    ok(d.ruleBeforeMatrix && d.matrixBeforeWrap && d.wrapBeforePreview, '기준 안내 → 매트릭스 → 평가표 → 미리보기 순서', d);
    ok(parseFloat(d.deskSelFont) <= 12, '태블릿/PC 표 select 도 16px 전역 규칙에 밀리지 않음', d.deskSelFont);
    await shot(page, '#evalResultCard', 'pc-1440-freqsev-eval-matrix.png');

    /* JSA 로 바꾸면 평가표 카드·매트릭스 숨김 */
    await page.locator('#evalMethodSelect [data-eval="jsa"]').click();
    await page.waitForTimeout(300);
    const hidden = await page.evaluate(() => ({
      cardHidden: document.getElementById('evalResultCard').classList.contains('hidden'),
      mx: document.querySelectorAll('#evalMatrix .evmx').length
    }));
    ok(hidden.cardHidden === true && hidden.mx === 0, 'JSA 기법에서는 평가표 카드·매트릭스 숨김', hidden);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
} finally {
  await browser.close().catch(() => {});
  server.close();
}

function jswordingSafe(s) { return s; }

console.log('\n' + (fail ? '✘ 실패 ' + fail + ' / 통과 ' + pass : '✔ 전체 통과 ' + pass));
process.exit(fail ? 1 : 0);
