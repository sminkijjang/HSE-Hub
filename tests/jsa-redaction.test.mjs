/* ============================================================================
   HSE Insight Hub — JSA 전송 전 민감정보 가림(Redaction) 브라우저 회귀 테스트

   무엇을 확인하나
     ① 텍스트 : 단건 분석 / 일괄 분리(mode:'split') / 순차 생성 / 기존 문서 업그레이드
        요청 본문에서 전화번호·이메일·주민번호·회사명이 사라지고 [연락처]·[이메일]·
        [주민번호]·[회사명] 표식으로 바뀌어 실제로 전송되는지
     ② 화면·저장 문서의 값은 원본 그대로인지(가림은 전송 사본에만)
     ③ 사진 : 온디바이스 얼굴 모델(YuNet, Web Worker)로 사람 얼굴을 찾아
        업로드 직후 b64 가 가려진 픽셀로 바뀌고 요청 본문의 이미지가 원본과 다른 픽셀인지
        · 사람이 없는 배경(벽·선반·설비)은 **가리지 않는지**(오탐 0)
        · 모델을 못 받는 환경(차단·오프라인)에서는 아무것도 잘못 가리지 않고 안내만 하는지
     ④ 손으로 가리기(브러시·네모) → 저장하면 전송 이미지가 다시 바뀌는지
     ⑤ 영상 : 오디오 제외가 기본 ON(고정)이고, 프레임 가림 후 가려진 프레임만 전송되는지
     ⑥ 자동 감지에 AI 호출이 0회인지(/api/* 요청 수 불변)
     ⑦ 속도 — 모델 로드·사진 1장 처리 시간을 재고 상한을 지키는지
     ⑧ PC 1440×900 · 모바일 390×844 가로 넘침 0px · 콘솔 오류 0건

   실행 방법
     node tests/jsa-redaction.test.mjs
     · 저장소 루트를 정적 서버로 띄우고 Playwright(Chromium)로 실제 화면을 조작한다.
     · /api/jsa-analyze · /api/jsa-upgrade 는 페이지 안에서 스텁으로 바꿔 끼운다(외부 AI 호출 없음).
     · 얼굴 검출 모델은 저장소 안의 정적 자산(assets/vendor/face/yunet-2026may.model)이라
       CDN 없이 그대로 돈다. 테스트는 이 파일을 **차단한 경우**까지 따로 확인한다.
     · 테스트 사진은 public domain 인물 사진(tests/fixtures/face-grace-600.jpg)으로 만든다.
   ========================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.tflite': 'application/octet-stream'
};

function startServer() {
  const server = http.createServer((req, res) => {
    let rel;
    try { rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch (e) { rel = '/'; }
    if (rel === '/') rel = '/jsa.html';
    const fp = path.join(ROOT, rel);
    if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(fp, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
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
  for (const c of cands) {
    try { return await import(c); } catch (e) { /* 다음 후보 */ }
  }
  throw new Error('playwright-core 를 찾지 못했습니다 — PLAYWRIGHT_CORE=/절대경로/node_modules/playwright-core/index.mjs 로 지정하세요.');
}

const results = [];
function ok(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log((pass ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  — ' + String(detail).slice(0, 220) : ''));
}

/* --------------------------------------------------- 페이지 안 fetch 스텁 */
/* 요청 본문을 window.__jsaCalls 에 그대로 담는다 — 테스트는 "실제로 전송된 것"을 본다. */
const STUB = `
(function () {
  var GOOD = {
    summary: '원료 이송 컨베이어 벨트와 롤러 주변 분진을 청소한다.',
    flow: ['1. 작업허가 확인', '2. LOTO 확인', '3. 방호덮개 해체 후 청소', '4. 복구·재가동'],
    phases: [
      { phase: '1. 작업전', rows: [{ task: '작업허가서 확인', hazards: [{ hazard: '재가동 끼임', measure: '차단기 잠금' }], evidence: '입력정보 기반' }] },
      { phase: '2. 작업시', rows: [{ task: '롤러 분진 제거', hazards: [{ hazard: '분진 흡입', measure: '방진마스크' }], evidence: '입력정보 기반' }] },
      { phase: '3. 작업종료 후', rows: [{ task: '방호장치 복구', hazards: [{ hazard: '미복구 재가동', measure: '복구 확인' }], evidence: '입력정보 기반' }] }
    ],
    observed: ['컨베이어'], needCheck: ['프레임 안쪽'], ppe: ['안전모'], tools: ['브러시']
  };
  window.__jsaCalls = [];
  window.__busyCalls = 0;
  var realFetch = window.fetch;
  window.fetch = function (url, opts) {
    var u = String(url);
    if (u.indexOf('/api/jsa-analyze') < 0 && u.indexOf('/api/jsa-upgrade') < 0) return realFetch(url, opts);
    window.__busyCalls++;
    var raw = (opts && opts.body) || '{}';
    var body = {};
    try { body = JSON.parse(raw); } catch (e) { body = {}; }
    var call = { url: u, mode: body.mode || 'analyze', sourceType: body.sourceType || '', body: body, rawLen: raw.length };
    window.__jsaCalls.push(call);
    var payload;
    if (body.mode === 'split') {
      payload = { ok: true, mode: 'split', splitBy: 'ai', tasks: [
        { taskName: '밸브 교체', process: '제1 원료이송', summary: '하부 밸브 교체', permit: '화기작업', keyPoints: ['밸브'] },
        { taskName: '볼트 재조임', process: '제1 원료이송', summary: '플랜지 볼트 재조임', permit: '일반작업', keyPoints: ['배관'] }
      ] };
    } else if (u.indexOf('/api/jsa-upgrade') >= 0) {
      payload = { ok: true, detailLevel: 'simple', model: 'stub-upgrade', ms: 50,
        result: { diagnosis: { items: [], summary: '진단' }, upgraded: { flowSteps: ['1. 준비', '2. 작업'], items: GOOD.phases } } };
    } else {
      var result = JSON.parse(JSON.stringify(GOOD));
      payload = { ok: true, provider: 'gemini', model: 'stub-jsa', detailLevel: body.detailLevel || 'simple', ms: 60, result: result };
    }
    var text = JSON.stringify(payload);
    return Promise.resolve({
      ok: true, status: 200, headers: { get: function () { return null; } },
      json: function () { return Promise.resolve(JSON.parse(text)); },
      text: function () { return Promise.resolve(text); }
    });
  };
})();`;

/* --------------------------------------------- 테스트용 그림(공개 인물 사진)
   사람 얼굴이 실제로 잡히는지 보려면 진짜 얼굴 픽셀이 필요하다.
   tests/fixtures/face-grace-600.jpg 는 미국 해군 공개(public domain) 사진으로,
   matplotlib 표본(grace_hopper.jpg)에서 600px 로 줄여 담았다 — 권리 제약 없음. */
const FACE_FIXTURE = 'data:image/jpeg;base64,' + fs.readFileSync(
  path.join(ROOT, 'tests', 'fixtures', 'face-grace-600.jpg')).toString('base64');

/* 실제 사진 2장을 붙인 900×600 현장 사진 — 업로드·프레임 가림 시험용 */
const DRAW_SCENE = `
(async (faceUrl) => {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = faceUrl; });
  const c = document.createElement('canvas');
  c.width = 900; c.height = 600;
  const g = c.getContext('2d');
  g.fillStyle = '#5b6470'; g.fillRect(0, 0, 900, 600);          /* 공장 배경 */
  g.fillStyle = '#3f4750'; g.fillRect(0, 380, 900, 220);        /* 바닥 */
  g.fillStyle = '#9aa4ae'; g.fillRect(40, 60, 150, 200);        /* 설비 */
  g.drawImage(img, 90, 150, 210, 246);                          /* 왼쪽 사람(작게) */
  g.drawImage(img, 520, 90, 300, 351);                          /* 오른쪽 사람(크게) */
  return c.toDataURL('image/jpeg', 0.85);
})`;

const DRAW_PLAIN = `
(() => {
  const c = document.createElement('canvas');
  c.width = 800; c.height = 600;
  const g = c.getContext('2d');
  g.fillStyle = '#6b7480'; g.fillRect(0, 0, 800, 600);
  g.fillStyle = '#8d99a6'; g.fillRect(120, 140, 520, 300);
  g.strokeStyle = '#3b4450'; g.lineWidth = 8;
  for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(140, 170 + i * 60); g.lineTo(620, 170 + i * 60); g.stroke(); }
  g.fillStyle = '#2f3843'; g.fillRect(340, 60, 120, 60);
  return c.toDataURL('image/png');
})()`;

/* 사진 업로드 후 가려진 결과를 픽셀로 비교하기 위한 페이지 함수 */
const PIXEL_DIFF = `
async (args) => {
  const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const a = await load(args.orig);
  const b = await load(args.sent);
  const w = Math.min(a.naturalWidth, b.naturalWidth), h = Math.min(a.naturalHeight, b.naturalHeight);
  const ca = document.createElement('canvas'); ca.width = w; ca.height = h;
  const cb = document.createElement('canvas'); cb.width = w; cb.height = h;
  ca.getContext('2d').drawImage(a, 0, 0, w, h);
  cb.getContext('2d').drawImage(b, 0, 0, w, h);
  const da = ca.getContext('2d').getImageData(0, 0, w, h).data;
  const db = cb.getContext('2d').getImageData(0, 0, w, h).data;
  const ratio = (x, y, bw, bh) => {
    let n = 0, all = 0;
    for (let yy = Math.max(0, y | 0); yy < Math.min(h, (y + bh) | 0); yy++) {
      for (let xx = Math.max(0, x | 0); xx < Math.min(w, (x + bw) | 0); xx++) {
        const i = (yy * w + xx) * 4; all++;
        if (Math.abs(da[i] - db[i]) > 10 || Math.abs(da[i + 1] - db[i + 1]) > 10 || Math.abs(da[i + 2] - db[i + 2]) > 10) n++;
      }
    }
    return all ? n / all : 0;
  };
  const out = { boxes: [] };
  for (const bx of (args.boxes || [])) out.boxes.push({ box: bx, changed: +ratio(bx.x, bx.y, bx.w, bx.h).toFixed(3) });
  if (args.control) out.control = +ratio(args.control.x, args.control.y, args.control.w, args.control.h).toFixed(3);
  return out;
}`;

const consoleErrors = [];
const pageErrors = [];

async function newPage(browser, base, mobile, opts) {
  opts = opts || {};
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true }
    : { viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  /* 외부 CDN 은 늘 막는다 — 이 기능은 바깥에서 아무것도 받아 오지 않아야 한다 */
  await page.route('**/cdn.jsdelivr.net/**', (r) => r.abort());
  await page.route('**/storage.googleapis.com/**', (r) => r.abort());
  /* opts.blockModel: 얼굴 모델 파일을 막아 '모델 없음' 상황을 재현한다 */
  if (opts.blockModel) await page.route('**/yunet-*.model', (r) => r.abort());
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/favicon|Failed to load resource|net::ERR|ERR_BLOCKED|ERR_FAILED/i.test(t)) return;
    consoleErrors.push(t);
  });
  page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
  page.on('dialog', (d) => d.accept());
  await page.addInitScript(STUB);
  await page.goto(base + '/jsa.html?test=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!(window.JSA && window.JSARedact && document.getElementById('secRedact')));
  /* Issue #34: 접힘 패널(상세정보·가림 설정·일괄 입력)을 테스트에서는 펼쳐 둔다 */
  await page.evaluate(() => { ['redactDetails', 'secInput', 'batchDetails'].forEach((id) => { const d = document.getElementById(id); if (d) d.open = true; }); });
  return { ctx, page };
}

/* 페이지 안에서 현장 사진을 그린다(DRAW_SCENE 은 async 함수 문자열 — 인자를 붙여 호출) */
const drawScene = (page) => page.evaluate('(' + DRAW_SCENE + ')(' + JSON.stringify(FACE_FIXTURE) + ')');

const overflow = (page) => page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
const calls = (page) => page.evaluate(() => window.__jsaCalls.map((c) => ({ mode: c.mode, url: c.url, body: c.body })));
const pixelDiff = (page, args) => page.evaluate('(' + PIXEL_DIFF + ')(' + JSON.stringify(args) + ')');

async function uploadImage(page, dataUrl, name) {
  const buf = Buffer.from(String(dataUrl).split(',')[1], 'base64');
  const before = await page.evaluate(() => document.querySelectorAll('#photoList img').length);
  await page.setInputFiles('#fileInput', { name: name, mimeType: 'image/png', buffer: buf });
  await page.waitForFunction((n) => document.querySelectorAll('#photoList img').length === n, before + 1, { timeout: 20000 });
}

/* ------------------------------------------------------------------ 실행 */
const server = await startServer();
const base = 'http://127.0.0.1:' + server.address().port;
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ executablePath: process.env.PW_EXE || undefined, args: ['--no-sandbox'] });

try {
  /* ============================================================ ① PC 기본 */
  {
    const { ctx, page } = await newPage(browser, base, false);
    const panel = await page.evaluate(() => {
      const on = document.getElementById('redactOn');
      const pr = document.getElementById('redactPerson');
      return { exists: !!document.getElementById('secRedact'), on: !!on && on.checked, person: !!pr && pr.checked, badge: document.getElementById('redactBadge').textContent };
    });
    ok('가림 패널이 있고 「텍스트 자동 가림」이 기본 ON', panel.exists && panel.on === true, JSON.stringify(panel));
    ok('「사람 자동 가리기」도 기본 ON', panel.person === true);
    ok('가림 배지가 현재 상태를 보여 줌', /텍스트|가림/.test(panel.badge), panel.badge);

    /* --- 회사명(금지어) 입력 → 저장소 보관 → 배지 갱신 --- */
    await page.fill('#redactTerms', '○○화학, 제1공장');
    await page.waitForTimeout(420);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('hse.jsa.redact.v1') || '{}'));
    ok('금지어(회사명·공장명)가 이 브라우저에 저장됨', /○○화학/.test(stored.terms || ''), JSON.stringify(stored.terms));

    /* --- 미리보기 패널: 가림 내역·전송문 확인 --- */
    await page.fill('#fTaskName', '홍길동 부장 요청 컨베이어 청소 010-1234-5678');
    await page.fill('#fSummary', '○○화학 제1공장 제2공정. 문의 test@example.com / 900101-1234567');
    await page.click('#btnRedactPreview');
    await page.waitForSelector('#redactPreview:not(.hidden)');
    const preview = await page.evaluate(() => ({
      text: document.getElementById('redactPreview').textContent,
      badge: document.getElementById('redactBadge').textContent
    }));
    ok('미리보기: 전화번호·이메일·주민번호·회사명이 가려졌다고 표시', /연락처/.test(preview.text) && /이메일/.test(preview.text) && /주민번호/.test(preview.text) && /회사명/.test(preview.text), preview.text.slice(0, 160));
    ok('미리보기: 전송될 문장에 [연락처]·[회사명] 표식이 실제로 들어 있음', /\[연락처\]/.test(preview.text) && /\[회사명\]/.test(preview.text), preview.text.slice(0, 200));
    ok('배지가 가린 건수를 표시', /텍스트\s*[1-9]/.test(preview.badge), preview.badge);

    /* --- 단건 분석: 실제 요청 본문 확인 --- */
    await page.click('#btnAnalyze');
    await page.waitForFunction(() => (window.__jsaCalls || []).length >= 1, null, { timeout: 20000 });
    const c1 = (await calls(page))[0];
    const sent = JSON.stringify(c1.body);
    ok('단건 요청: 전화번호 원본이 본문에 없음', !/010-1234-5678/.test(sent), sent.slice(0, 200));
    ok('단건 요청: 작업명이 [이름]·[연락처] 표식으로 전송', /\[이름\]/.test(c1.body.meta.taskName) && /\[연락처\]/.test(c1.body.meta.taskName), c1.body.meta.taskName);
    ok('단건 요청: 이메일·주민번호가 본문에 없음', !/test@example\.com/.test(sent) && !/900101-1234567/.test(sent));
    ok('단건 요청: 이메일·주민번호가 표식으로 전송', /\[이메일\]/.test(c1.body.meta.taskSummary) && /\[주민번호\]/.test(c1.body.meta.taskSummary), c1.body.meta.taskSummary);
    ok('단건 요청: 사용자 지정 회사명이 [회사명]으로 전송', /\[회사명\]/.test(c1.body.meta.taskSummary) && !/○○화학/.test(sent), c1.body.meta.taskSummary);
    ok('단건 요청: redaction 요약이 함께 실림(서버는 무시)', c1.body.redaction && c1.body.redaction.applied === true && c1.body.redaction.text >= 4, JSON.stringify(c1.body.redaction));
    const formKept = await page.evaluate(() => ({ n: document.getElementById('fTaskName').value, s: document.getElementById('fSummary').value }));
    ok('화면 입력값은 원본 그대로(가림은 전송 사본에만)', /010-1234-5678/.test(formKept.n) && /test@example\.com/.test(formKept.s), formKept.n);

    /* --- 항목을 끄면 그 항목만 원본으로 나간다 --- */
    await page.evaluate(() => {
      const cb = document.querySelector('#redactCats [data-jred-cat="phone"]');
      cb.checked = false;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(200);
    await page.click('#btnAnalyze');
    await page.waitForFunction(() => (window.__jsaCalls || []).length >= 2, null, { timeout: 20000 });
    const c2 = (await calls(page))[1];
    ok('전화번호 항목을 끄면 전화번호는 원본으로 전송', /010-1234-5678/.test(c2.body.meta.taskName), c2.body.meta.taskName);
    ok('꺼도 다른 항목(이메일)은 계속 가려짐', /\[이메일\]/.test(c2.body.meta.taskSummary) && !/test@example\.com/.test(JSON.stringify(c2.body)));
    await page.evaluate(() => {
      const cb = document.querySelector('#redactCats [data-jred-cat="phone"]');
      cb.checked = true;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    });

    /* --- 일괄 분리(split) : 원문 텍스트 --- */
    await page.fill('#batchPaste', '1 | 제1 원료이송 | 홍길동 부장 지시로 밸브 교체 | 연락 010-9876-5432\n2 | 제2 반응공정 | 문의 test@example.com | ○○화학 작업');
    await page.click('#btnBatchSplit');
    await page.waitForFunction(() => (window.__jsaCalls || []).some((c) => c.mode === 'split'), null, { timeout: 20000 });
    const splitCall = (await calls(page)).find((c) => c.mode === 'split');
    const splitSent = JSON.stringify(splitCall.body);
    ok('일괄 분리 요청: 전화번호·이메일·회사명이 원문에서 사라짐', !/010-9876-5432/.test(splitSent) && !/test@example\.com/.test(splitSent) && !/○○화학/.test(splitSent), splitSent.slice(0, 240));
    ok('일괄 분리 요청: [연락처]·[이메일]·[회사명] 표식으로 전송', /\[연락처\]/.test(splitCall.body.sourceText) && /\[이메일\]/.test(splitCall.body.sourceText) && /\[회사명\]/.test(splitCall.body.sourceText), splitCall.body.sourceText);

    /* --- 순차 생성 : 카드의 작업명·공정 --- */
    await page.waitForSelector('#batchTaskList [data-batch-card]', { timeout: 15000 });
    await page.click('#btnBatchGenerate');
    await page.waitForFunction(() => (window.__jsaCalls || []).some((c) => c.mode === 'analyze' && (c.body.meta || {}).taskName === '밸브 교체'), null, { timeout: 30000 });
    const batchCall = (await calls(page)).filter((c) => c.mode === 'analyze').pop();
    ok('순차 생성 요청도 같은 가림을 거침(회사명·연락처 없음)', !!batchCall && !/○○화학/.test(JSON.stringify(batchCall.body)) && !/○○화학|test@example\.com/.test(JSON.stringify(batchCall.body)), JSON.stringify((batchCall || {}).body || {}).slice(0, 200));

    ok('PC 가로 넘침 0px', (await overflow(page)) === 0, String(await overflow(page)));
    await ctx.close();
  }

  /* ==================================================== ② 사진 자동 가리기 */
  const sceneUrl = await (async () => {
    const { ctx, page } = await newPage(browser, base, false);
    const url = await drawScene(page);
    await ctx.close();
    return url;
  })();
  {
    const { ctx, page } = await newPage(browser, base, false);
    const before = await page.evaluate(() => window.__jsaCalls.length);
    await uploadImage(page, sceneUrl, 'worker-scene.png');
    await page.waitForFunction(() => {
      const p = (window.JSA.state.photos || [])[0];
      return !!(p && (p.regions || []).length);
    }, null, { timeout: 25000 });
    const photo = await page.evaluate(() => {
      const p = window.JSA.state.photos[0];
      return { regions: p.regions, masked: p.masked, w: p.w, h: p.h, b64len: (p.b64 || '').length, engine: window.JSARedact.faceEngine() };
    });
    const faceBoxes = photo.regions || [];
    const leftBox = faceBoxes.find((b) => b.x < (photo.w || 900) / 2);
    const rightBox = faceBoxes.find((b) => b.x >= (photo.w || 900) / 2);
    ok('사진 업로드 즉시 사람 얼굴을 찾아 자동 모자이크', faceBoxes.length >= 2, JSON.stringify(faceBoxes));
    ok('오른쪽 사람(큰 얼굴) 영역이 잡힘', !!rightBox, JSON.stringify(rightBox));
    ok('왼쪽 사람(작은 얼굴) 영역도 잡힘', !!leftBox, JSON.stringify(leftBox));
    ok('온디바이스 얼굴 모델(YuNet)로 동작 — 외부 CDN 없음', /^yunet/.test(photo.engine), photo.engine);
    ok('가림이 사진 상태에 기록됨(썸네일 배지)', photo.masked === true);

    /* 썸네일에 「가리기」 버튼과 배지가 보인다 */
    const thumb = await page.evaluate(() => ({
      btn: !!document.querySelector('#photoList [data-mask-photo]'),
      badge: (document.querySelector('#photoList [data-mask-badge]') || {}).textContent || ''
    }));
    ok('썸네일에 「가리기」 버튼·가림 배지 표시', thumb.btn && /가림/.test(thumb.badge), JSON.stringify(thumb));

    /* 분석 요청 — 실제 전송된 이미지가 원본과 다른 픽셀인지 */
    await page.fill('#fTaskName', '컨베이어 롤러 청소');
    await page.click('#btnAnalyze');
    await page.waitForFunction(() => (window.__jsaCalls || []).length > 0, null, { timeout: 25000 });
    const call = (await calls(page)).pop();
    const sentB64 = call.body.photos[0].data;
    ok('전송 사진은 가려진 바이트(업로드 원본과 다름)', typeof sentB64 === 'string' && sentB64.length > 1000 && sentB64 !== (sceneUrl.split(',')[1] || ''), String(sentB64.length));
    const cmp = await pixelDiff(page, {
      orig: sceneUrl, sent: 'data:image/jpeg;base64,' + sentB64, boxes: faceBoxes,
      control: { x: 5, y: 5, w: 40, h: 40 }
    });
    const changedFaces = (cmp.boxes || []).map((b) => b.changed);
    ok('전송된 사진의 얼굴 영역이 실제로 가려진 픽셀(모자이크)', changedFaces.every((v) => v >= 0.12), JSON.stringify(cmp));
    ok('가림 밖(배경)은 그대로 — 과잉 가림 아님', (cmp.control || 0) <= 0.10, String(cmp.control));
    ok('자동 감지에 AI 호출 0회(요청 수 = 1)', (await page.evaluate(() => window.__jsaCalls.length)) - before === 1, String(await page.evaluate(() => window.__jsaCalls.length)));

    /* --- 손으로 가리기(브러시) → 저장 → 전송 이미지가 또 바뀐다 --- */
    const prevB64 = sentB64;
    await page.click('#photoList [data-mask-photo]');
    await page.waitForSelector('#jredModal:not(.hidden)', { timeout: 5000 });
    const box = await page.locator('#jredCanvas').boundingBox();
    await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.75);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.80, { steps: 12 });
    await page.mouse.up();
    const infoBefore = await page.evaluate(() => document.getElementById('jredInfo').textContent);
    await page.click('[data-jred-act="undo"]');
    await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.75);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.80, { steps: 12 });
    await page.mouse.up();
    const dirty = await page.evaluate(() => document.getElementById('jredInfo').textContent);
    ok('편집기: 손으로 문지르면 저장 전 상태로 표시 + 되돌리기 버튼 동작', /저장 전/.test(dirty), infoBefore + ' → ' + dirty);
    await page.click('#jredSave');
    await page.waitForSelector('#jredModal', { state: 'hidden', timeout: 5000 });
    const afterBrush = await page.evaluate(() => ({ b64: window.JSA.state.photos[0].b64, masked: window.JSA.state.photos[0].masked }));
    ok('브러시 가림을 저장하면 사진 상태가 갱신됨', afterBrush.masked === true && afterBrush.b64 !== prevB64, 'len ' + afterBrush.b64.length);
    await page.click('#btnAnalyze');
    await page.waitForFunction(() => (window.__jsaCalls || []).length > 0, null, { timeout: 25000 });
    const call2 = (await calls(page)).pop();
    ok('저장한 가림이 다음 전송에도 그대로 실림', call2.body.photos[0].data === afterBrush.b64, String(call2.body.photos[0].data.length));

    /* --- 사람 자동 가리기 끄기를 저장소에 반영(다음 방문에 유지) --- */
    await page.evaluate(() => { const cb = document.getElementById('redactPerson'); cb.checked = false; cb.dispatchEvent(new Event('change', { bubbles: true })); });
    const offStored = await page.evaluate(() => JSON.parse(localStorage.getItem('hse.jsa.redact.v1') || '{}'));
    ok('「사람 자동 가리기」를 끄면 설정이 저장됨', offStored.person === false, JSON.stringify(offStored));
    ok('PC 가로 넘침 0px(사진 포함)', (await overflow(page)) === 0, String(await overflow(page)));
    await ctx.close();
  }

  /* ============================ ②-1 사람이 없는 사진 — 벽·설비를 얼굴로 잡지 않는다(오탐 0) */
  {
    const { ctx, page } = await newPage(browser, base, false);
    const plain = await page.evaluate(DRAW_PLAIN);
    await uploadImage(page, plain, 'no-people.png');
    const st = await page.evaluate(async (url) => {
      const p = window.JSA.state.photos[0];
      const direct = await window.JSARedact.maskDataUrl(url);      /* 같은 경로를 한 번 더(결정적) */
      return {
        regions: (p.regions || []).length, masked: !!p.masked,
        directRegions: (direct.regions || []).length, directMasked: !!direct.masked,
        engine: window.JSARedact.faceEngine()
      };
    }, plain);
    ok('사람 없는 사진(벽·선반·설비)은 한 곳도 가리지 않음 — 오탐 0', st.regions === 0 && st.directRegions === 0, JSON.stringify(st));
    ok('사람 없는 사진은 「가림」 표시도 붙지 않음', st.masked === false && st.directMasked === false, JSON.stringify(st));
    ok('사람 없는 사진에서도 얼굴 모델은 정상 동작', /^yunet/.test(st.engine), st.engine);
    await ctx.close();
  }

  /* ================== ②-2 모델을 못 받는 상황(차단·오프라인) — 잘못 가리지 않고 안내만 */
  {
    const { ctx, page } = await newPage(browser, base, false, { blockModel: true });
    await page.waitForFunction(() => window.JSARedact.faceStatus().mode === 'none', null, { timeout: 15000 });
    await uploadImage(page, sceneUrl, 'blocked-model.png');
    const st = await page.evaluate(async (url) => {
      const p = window.JSA.state.photos[0];
      const direct = await window.JSARedact.maskDataUrl(url);
      return {
        regions: (p.regions || []).length, masked: !!p.masked,
        directRegions: (direct.regions || []).length, directMasked: !!direct.masked,
        engine: window.JSARedact.faceEngine(), toast: (document.getElementById('toast') || {}).textContent || ''
      };
    }, sceneUrl);
    ok('모델이 없으면 아무것도 잘못 가리지 않음(오탐 0)', st.regions === 0 && st.directRegions === 0, JSON.stringify(st));
    ok('모델이 없으면 엔진 상태가 none 으로 남음', st.engine === 'none', st.engine);
    ok('모델이 없으면 수동 가리기(브러시)로 안내', /직접|브러시|가리기/.test(st.toast), st.toast.slice(0, 80));
    await ctx.close();
  }

  /* ============================================ ③ 영상 — 오디오 제외·프레임 가림 */
  {
    const { ctx, page } = await newPage(browser, base, false);
    await page.click('#attachModeSwitch [data-attach-mode="video"]');
    await page.waitForSelector('#viewVideo:not(.hidden)', { timeout: 5000 });
    const audio = await page.evaluate(() => {
      const cb = document.getElementById('vAudioExclude');
      return { exists: !!cb, checked: !!cb && cb.checked, disabled: !!cb && cb.disabled, txt: (document.getElementById('vFramesSec') || {}).textContent || '' };
    });
    ok('영상: 오디오(음성) 제외가 기본 ON', audio.exists && audio.checked === true, JSON.stringify(audio.checked));
    ok('영상: 오디오 제외는 항상 켜짐(끌 수 없음) — 원본 영상·소리 전송 경로 없음', audio.disabled === true);
    ok('영상: 화면에도 제외 안내 문구가 있음', /오디오/.test(audio.txt) && /전송되지 않습니다/.test(audio.txt), (audio.txt || '').slice(0, 80));

    /* 프레임 주입(?test=1 훅) → 사람 자동 가리기 → 분석 요청 본문 확인 */
    const frameRaw = await page.evaluate((url) => {
      const b64 = url.split(',')[1];
      const f = { id: 'f1', t: 3.2, ts: '00:03', b64: b64, thumb: url, w: 900, h: 600, tw: 320, th: 213, kb: Math.round(b64.length * 0.75 / 1024) };
      window.JSAP45.__state.frames = [f];
      window.JSAP45.renderFrames();
      return b64;
    }, sceneUrl);
    await page.evaluate(() => window.JSAP45.maskFramePeople(window.JSAP45.__state.frames[0]));
    const frameState = await page.evaluate(() => {
      const f = window.JSAP45.__state.frames[0];
      return { regions: (f.regions || []).length, masked: !!f.masked, b64len: (f.b64 || '').length };
    });
    ok('영상 프레임에서도 사람 얼굴을 찾아 모자이크', frameState.regions >= 2, JSON.stringify(frameState));
    ok('프레임 바이트가 가려진 픽셀로 교체됨(원본과 다름)', frameState.b64len > 1000 && (await page.evaluate(() => window.JSAP45.__state.frames[0].b64)) !== frameRaw);
    const frameCmp = await pixelDiff(page, {
      orig: sceneUrl,
      sent: 'data:image/jpeg;base64,' + (await page.evaluate(() => window.JSAP45.__state.frames[0].b64)),
      boxes: await page.evaluate(() => window.JSAP45.__state.frames[0].regions),
      control: { x: 5, y: 5, w: 40, h: 40 }
    });
    ok('영상 프레임의 얼굴 영역이 실제로 바뀐 픽셀', (frameCmp.boxes || []).some((b) => b.changed >= 0.12), JSON.stringify(frameCmp));

    await page.fill('#vTaskName', '영상 컨베이어 청소');
    await page.fill('#vOwner', '홍길동 부장 010-2222-3333');
    await page.evaluate(() => document.getElementById('vAnalyze').click());
    await page.waitForFunction(() => (window.__jsaCalls || []).some((c) => c.body.sourceType === 'video'), null, { timeout: 25000 });
    const v = (await calls(page)).find((c) => c.body.sourceType === 'video');
    ok('영상 요청: 프레임 이미지만 실림(영상·오디오 없음)', (v.body.photos || []).length === 1 && !/video\//.test(JSON.stringify(v.body)) && !/audio\//.test(JSON.stringify(v.body)), JSON.stringify(Object.keys(v.body)));
    ok('영상 요청: redaction.audio = excluded', v.body.redaction && v.body.redaction.audio === 'excluded', JSON.stringify(v.body.redaction));
    ok('영상 요청: 작업정보도 가려서 전송', /\[이름\]/.test(v.body.meta.owner || '') && /\[연락처\]/.test(v.body.meta.owner || ''), v.body.meta.owner);
    await page.screenshot({ path: path.join(ROOT, '..', 'browser', 'redact-video.jpg'), quality: 70 }).catch(() => {});
    ok('PC 가로 넘침 0px(영상)', (await overflow(page)) === 0, String(await overflow(page)));
    await ctx.close();
  }

  /* ============================================ ④ 기존 문서 업그레이드 경로 */
  {
    const { ctx, page } = await newPage(browser, base, false);
    await page.click('#tabBar [data-tab="existing"]');
    await page.click('#existingSubTabs [data-tab="upgrade"]');
    await page.waitForSelector('#viewUpgrade:not(.hidden)', { timeout: 5000 });
    await page.fill('#redactTerms', '○○화학, 제1공장');
    await page.waitForTimeout(420);
    await page.fill('#upgPaste', 'HSE-JSA-2023-007 기존 문서. 담당 홍길동 부장 010-1111-2222, 메일 test@example.com, ○○화학 제1공장 작업.');
    await page.evaluate(() => document.getElementById('btnUpgrade').click());
    await page.waitForFunction(() => (window.__jsaCalls || []).some((c) => String(c.url).indexOf('jsa-upgrade') >= 0), null, { timeout: 25000 });
    const up = (await calls(page)).find((c) => String(c.url).indexOf('jsa-upgrade') >= 0);
    const upSent = JSON.stringify(up.body);
    ok('기존 문서 업로드 경로: 원문에서 전화·이메일·회사명 제거', !/010-1111-2222/.test(upSent) && !/test@example\.com/.test(upSent) && !/○○화학/.test(upSent), String(up.body.text).slice(0, 120));
    ok('기존 문서 경로도 표식으로 전송', /\[연락처\]/.test(up.body.text) && /\[이메일\]/.test(up.body.text) && /\[회사명\]/.test(up.body.text), String(up.body.text).slice(0, 140));
    await ctx.close();
  }

  /* ==================================================== ⑤ 모바일 390×844 */
  {
    const { ctx, page } = await newPage(browser, base, true);
    const m1 = await page.evaluate(() => {
      const r = document.getElementById('secRedact').getBoundingClientRect();
      return { w: Math.round(r.width), visible: r.width > 0, panel: document.getElementById('redactBadge').textContent };
    });
    ok('모바일: 가림 패널이 화면 폭 안에 있음', m1.visible && m1.w <= 390, JSON.stringify(m1));
    await page.fill('#fTaskName', '모바일 점검 010-1234-5678');
    await page.waitForTimeout(500);
    const mBadge = await page.evaluate(() => document.getElementById('redactBadge').textContent);
    ok('모바일: 입력하면 배지 건수가 즉시 갱신', /텍스트\s*1/.test(mBadge), mBadge);

    await uploadImage(page, sceneUrl, 'worker-scene-mobile.png');
    await page.waitForFunction(() => ((window.JSA.state.photos || [])[0] || {}).regions, null, { timeout: 25000 });
    await page.click('#photoList [data-mask-photo]');
    await page.waitForSelector('#jredModal:not(.hidden)', { timeout: 5000 });
    const mEd = await page.evaluate(() => {
      const c = document.getElementById('jredCanvas').getBoundingClientRect();
      const m = document.getElementById('jredModal').getBoundingClientRect();
      return { cw: Math.round(c.width), ch: Math.round(c.height), mw: Math.round(m.width), mh: Math.round(m.height) };
    });
    ok('모바일: 가리기 편집기의 캔버스가 화면 안에 맞음', mEd.cw <= 390 && mEd.ch > 40, JSON.stringify(mEd));
    /* 터치로 문지르기 */
    const cb = await page.locator('#jredCanvas').boundingBox();
    await page.touchscreen.tap(cb.x + cb.width * 0.5, cb.y + cb.height * 0.5);
    await page.click('#jredSave');
    await page.waitForSelector('#jredModal', { state: 'hidden', timeout: 5000 });
    ok('모바일: 편집기 저장 후에도 사진이 가려진 상태', await page.evaluate(() => window.JSA.state.photos[0].masked === true));
    ok('모바일 가로 넘침 0px', (await overflow(page)) === 0, String(await overflow(page)));
    await page.screenshot({ path: path.join(ROOT, '..', 'browser', 'redact-mobile.jpg'), quality: 70 }).catch(() => {});
    await ctx.close();
  }

  /* ==================================================== ⑥ 속도 실측(느려지지 않음)
     · 텍스트 가림 : 정규식만 — 500자 문장 100회 평균 < 5ms
     · 얼굴 모델   : 210KB 정적 자산 1회(이후 캐시) — 프리로드로 첫 업로드 지연 0
     · 사진 가림   : 순수 JS 추론을 Web Worker 에서 — 1280×960 한 장(측정값 보고)
     · 외부 CDN·WASM 없음 → 네트워크 대기가 없다 */
  {
    const { ctx, page } = await newPage(browser, base, false);
    const textPerf = await page.evaluate(() => {
      const R = window.JSARedact;
      R.setTerms('○○화학, 제1공장');
      const text = ('홍길동 부장 지시로 제1 원료이송 배관 밸브를 교체한다. 연락 010-1234-5678, 메일 test@example.com, ' +
        '주민 900101-1234567, 사업자 123-45-67890, ○○화학 제1공장 제2공정 작업. ').repeat(4);
      R.maskText(text);                     /* 준비(캐시·JIT) */
      const n = 100;
      const t0 = performance.now();
      let hits = 0;
      for (let i = 0; i < n; i++) hits = R.maskText(text).total;
      const ms = (performance.now() - t0) / n;
      return { ms: +ms.toFixed(3), hits, chars: text.length };
    });
    ok('텍스트 가림이 5ms 미만(정규식)', textPerf.ms < 5, JSON.stringify(textPerf));

    const imgPerf = await page.evaluate(async (faceUrl) => {
      const R = window.JSARedact;
      /* 모델 준비(프리로드가 이미 받아 뒀으면 거의 0ms) */
      const l0 = performance.now();
      await R.faceLoad();
      const loadMs = performance.now() - l0;
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = faceUrl; });
      /* 1280×960 현장 사진(사람 2명) — 실제 업로드와 같은 해상도 */
      const c = document.createElement('canvas');
      c.width = 1280; c.height = 960;
      const g = c.getContext('2d');
      g.fillStyle = '#5b6470'; g.fillRect(0, 0, 1280, 960);
      g.fillStyle = '#3f4750'; g.fillRect(0, 620, 1280, 340);
      g.drawImage(img, 120, 240, 330, 386);
      g.drawImage(img, 760, 170, 430, 503);
      const url = c.toDataURL('image/jpeg', 0.8);

      /* 감지 단독(모델 추론 포함) */
      const m0 = performance.now();
      const found = await R.detectFaces(c);
      const detectMs = performance.now() - m0;

      /* 디코드 + 감지 + 모자이크 + JPEG 재인코딩 — 업로드 때 실제로 도는 전 경로 */
      await R.maskDataUrl(url);
      const t1 = performance.now();
      const res = await R.maskDataUrl(url);
      const totalMs = performance.now() - t1;
      return {
        loadMs: Math.round(loadMs), detectMs: Math.round(detectMs), totalMs: Math.round(totalMs),
        regions: found.regions.length, masked: res.regions.length, engine: found.engine
      };
    }, FACE_FIXTURE);
    ok('얼굴 모델 로드가 1.5초 미만(210KB 정적 자산 · 캐시되면 0ms)', imgPerf.loadMs < 1500, JSON.stringify(imgPerf));
    ok('1280×960 사진 1장 감지가 600ms 미만', imgPerf.detectMs < 600, JSON.stringify(imgPerf));
    ok('사진 1장 전 경로(디코드+감지+모자이크+재인코딩)가 900ms 미만', imgPerf.totalMs < 900, JSON.stringify(imgPerf));
    ok('1280×960에서도 사람 얼굴 2명을 찾아냄', imgPerf.regions >= 2 && imgPerf.masked >= 2, JSON.stringify(imgPerf));

    /* 업로드 경로 전체 벽시계 — 파일 선택 → 썸네일 목록에 가림 배지까지 */
    const scene = await drawScene(page);
    const buf = Buffer.from(scene.split(',')[1], 'base64');
    const t0 = Date.now();
    await page.setInputFiles('#fileInput', { name: 'perf.jpg', mimeType: 'image/jpeg', buffer: buf });
    await page.waitForFunction(() => ((window.JSA.state.photos || [])[0] || {}).regions, null, { timeout: 20000 });
    const uploadMs = Date.now() - t0;
    ok('사진 업로드→가림 배지까지 2.5초 미만(체감 지연 없음)', uploadMs < 2500, uploadMs + 'ms');
    await ctx.close();
  }

  /* ==================================================== ⑦ 오류·회귀 확인 */
  ok('콘솔 오류 0건', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  ok('페이지 예외 0건', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  server.close();
}

console.log('---');
const passed = results.filter((r) => r.pass).length;
console.log(passed + '/' + results.length + ' passed');
process.exit(passed === results.length ? 0 : 1);
