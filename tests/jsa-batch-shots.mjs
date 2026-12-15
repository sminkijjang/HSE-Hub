/* ============================================================================
   HSE Insight Hub — AI JSA 다건 일괄 생성 화면 캡처 (PR 증거용)

     node tests/jsa-batch-shots.mjs
     → deliverables/pr-jsa-batch/*.png (PC 1440×900 · 모바일 390×844)

   · tests/jsa-batch.test.mjs 와 같은 스텁(fetch)을 써서 실제 화면 코드로 그린다.
   · 준비물은 tests/README.md 와 같다(PLAYWRIGHT_CORE · PW_EXE).
   ========================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = path.join(ROOT, 'tests', 'fixtures');
const OUT = path.join(ROOT, 'deliverables', 'pr-jsa-batch');
fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.csv': 'text/csv; charset=utf-8',
  '.woff': 'font/woff', '.woff2': 'font/woff2'
};

function startServer() {
  const server = http.createServer((req, res) => {
    let rel;
    try { rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch (e) { rel = '/'; }
    if (rel === '/') rel = '/jsa.html';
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
  throw new Error('playwright-core 를 찾지 못했습니다 (PLAYWRIGHT_CORE 지정)');
}

const SPLIT_TASKS = [
  { taskName: '원료 탱크 하부 밸브 교체', process: '제1 원료이송', summary: '생산 중단 후 하부 밸브를 교체한다.', permit: '화기작업' },
  { taskName: '이송 배관 플랜지 볼트 조임', process: '제1 원료이송', summary: '누설 확인을 위해 볼트를 재조임한다.', permit: '일반작업' },
  { taskName: '반응기 교반기 오일 보충', process: '제2 반응공정', summary: '정기 점검 시 교반기 오일을 보충한다.', permit: '일반작업' },
  { taskName: '냉각수 배관 스트레이너 청소', process: '제2 반응공정', summary: '순환 불량 시 스트레이너를 분리해 청소한다.', permit: '일반작업' }
];

const stub = `(function () {
  var GOOD = {
    summary: '원료 이송 컨베이어 벨트와 롤러 주변의 분진을 청소한다. 방호덮개가 열려 있다.',
    flow: ['1. 작업허가 확인', '2. LOTO 및 무에너지 확인', '3. 방호덮개 해체 후 청소', '4. 복구·재가동'],
    phases: [
      { phase: '1. 작업전', rows: [
        { task: '작업허가서·LOTO 확인', hazards: [
          { hazard: '재가동 시 회전부 끼임', measure: '차단기 잠금·검전 후 작업' },
          { hazard: '잔류 에너지 방출', measure: '축압 해소·배관 이완 확인' } ], evidence: '입력정보 기반' },
        { task: '방호덮개 고정 상태 확인', hazard: '덮개 탈락 시 말림', measure: '볼트 체결 확인', evidence: '입력정보 기반' }
      ] },
      { phase: '2. 작업시', rows: [
        { task: '롤러 주변 분진 제거', hazard: '분진 흡입', measure: '국소배기·방진마스크', evidence: '입력정보 기반' }
      ] },
      { phase: '3. 작업종료 후', rows: [
        { task: '방호장치 복구·공구 회수', hazard: '방호장치 미복구로 재가동 사고', measure: '복구 확인 후 재가동', evidence: '입력정보 기반' }
      ] }
    ],
    observed: ['컨베이어 벨트·롤러', '방호덮개 열림'], needCheck: ['프레임 안쪽 잔여 분진'],
    ppe: ['안전모', '안전화', '보호장갑', '방진마스크'], tools: ['삽', '브러시']
  };
  window.print = function () {};
  var realFetch = window.fetch;
  window.fetch = function (url, opts) {
    if (String(url).indexOf('/api/jsa-analyze') < 0) return realFetch(url, opts);
    var body = {};
    try { body = JSON.parse((opts && opts.body) || '{}'); } catch (e) {}
    var payload;
    if (body.mode === 'split') {
      payload = { ok: true, mode: 'split', splitBy: 'ai', provider: 'gemini', tasks: ${JSON.stringify(SPLIT_TASKS)} };
    } else {
      var r = JSON.parse(JSON.stringify(GOOD));
      r.summary = ((body.meta || {}).taskName || '작업') + ' — ' + GOOD.summary;
      payload = { ok: true, provider: 'gemini', model: 'stub-jsa', detailLevel: body.detailLevel || 'simple', ms: 90, result: r };
    }
    return Promise.resolve({ ok: true, status: 200, headers: { get: function () { return null; } }, json: function () { return Promise.resolve(payload); } });
  };
})();`;

const server = await startServer();
const base = 'http://127.0.0.1:' + server.address().port;
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ executablePath: process.env.PW_EXE || undefined, args: ['--no-sandbox'] });

async function open(mobile) {
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
    : { viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());   /* 「전체 검토 완료」 confirm 수락 */
  await page.addInitScript(stub);
  await page.goto(base + '/jsa.html?test=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!(window.JSA && document.getElementById('batchPhotoMode')));
  await page.waitForTimeout(600);
  return { ctx, page };
}

/* 화면을 가리는 고정 요소(헤더·축 바·플로팅 버튼·토스트)는 캡처에서 숨긴다 — 실제 화면 동작은 그대로 */
async function hideOverlays(page) {
  await page.evaluate(() => {
    document.querySelectorAll('body *').forEach((el) => {
      if (el.id === 'printRoot') return;
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed' || cs.position === 'sticky') el.style.visibility = 'hidden';
    });
    const t = document.getElementById('toast');
    if (t) t.style.display = 'none';
  });
}

async function shot(page, name, selector) {
  await hideOverlays(page);
  if (selector) {
    await page.locator(selector).scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await page.locator(selector).screenshot({ path: path.join(OUT, name) });
  } else {
    await page.screenshot({ path: path.join(OUT, name), fullPage: false });
  }
  console.log('saved', name);
}

/* ---------- PC ---------- */
{
  const { ctx, page } = await open(false);
  await page.setInputFiles('#fileInput', ['1', '2', '3'].map((i) => path.join(FIXTURES, 'jsa-batch-photo-' + i + '.jpg')));
  await page.waitForSelector('#batchPhotoMode:not(.hidden)');
  await page.click('#batchPhotoModes [data-batch-mode="perPhoto"]');
  await page.fill('#fTaskName', '컨베이어 롤러 청소');
  await page.fill('#fProcess', '제2 원료이송');
  await shot(page, 'pc-01-photo-mode-select.png', '#secPhoto');
  await page.click('#btnAnalyze');
  await page.waitForFunction(() => /3\/3 완료/.test((document.getElementById('batchProgressText') || {}).textContent || ''));
  await page.waitForSelector('#batchResultsBar:not(.hidden)');
  await shot(page, 'pc-02-results-list-3.png', '#batchResultsBar');
  await shot(page, 'pc-03-result-switch-preview.png');
  await ctx.close();
}

{
  const { ctx, page } = await open(false);
  await page.fill('#fTaskName', '원료 이송 계통 정비');
  await page.evaluate(() => { document.getElementById('batchDetails').open = true; });
  await page.setInputFiles('#batchFileInput', path.join(FIXTURES, 'jsa-batch-list.csv'));
  await page.waitForFunction(() => document.querySelectorAll('#batchFileList [data-batch-filedel]').length === 1);
  await page.click('#btnBatchSplit');
  await page.waitForSelector('#batchTaskList [data-batch-card]');
  await shot(page, 'pc-04-file-split-cards.png', '#secBatch');
  await page.click('#btnBatchGenerate');
  await page.waitForFunction(() => /4\/4 완료/.test((document.getElementById('batchProgressText') || {}).textContent || ''));
  await page.waitForSelector('#batchResultsBar:not(.hidden)');
  await page.click('#btnBatchReviewAll');
  await page.waitForTimeout(400);
  await shot(page, 'pc-05-file-batch-done.png', '#batchResultsBar');
  await ctx.close();
}

/* ---------- 모바일 ---------- */
{
  const { ctx, page } = await open(true);
  await page.setInputFiles('#fileInput', ['1', '2'].map((i) => path.join(FIXTURES, 'jsa-batch-photo-' + i + '.jpg')));
  await page.waitForSelector('#batchPhotoMode:not(.hidden)');
  await page.click('#batchPhotoModes [data-batch-mode="perPhoto"]');
  await shot(page, 'mobile-01-photo-mode.png', '#secPhoto');
  await page.fill('#fTaskName', '탱크 상부 맨홀 개방');
  await page.click('#btnAnalyze');
  await page.waitForFunction(() => /2\/2 완료/.test((document.getElementById('batchProgressText') || {}).textContent || ''));
  await page.waitForSelector('#batchResultsBar:not(.hidden)');
  await shot(page, 'mobile-02-results-tabs.png', '#batchResultsBar');
  /* 모바일 기본 모습 — 「여러 건 일괄 생성」은 접혀 있어 스크롤을 늘리지 않는다 */
  await page.evaluate(() => {
    const el = document.getElementById('secBatch');
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 140);
  });
  await page.waitForTimeout(300);
  await shot(page, 'mobile-03-batch-collapsed.png');
  await ctx.close();
}

await browser.close();
server.close();
console.log('done →', OUT);
