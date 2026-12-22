/* ============================================================================
   HSE Insight Hub — AI JSA 다건 일괄 생성 브라우저 회귀 테스트

   무엇을 확인하나
     ① 사진 2장 이상 → 「한 작업으로 통합(1건)」/「작업별 분리(사진마다 1건)」 선택 버튼 노출·전환
        · 사진 1장이면 번거롭게 묻지 않고 기존처럼 1건
     ② 작업 목록 파일 → AI 자동 분리 카드(작업명·공정·개요·체크박스) → 선택 항목만 순차 생성(1/N 진행률)
        · 파일 안에 작업이 1개뿐이면 기존처럼 1건으로 자연스럽게 생성
     ③ 생성된 JSA 목록에서 건 전환 → 편집·미리보기 → 개별 PDF/Excel · 일괄 인쇄(검토 완료 건만)
     ④ PC 1440×900 · 모바일 390×844 에서 콘솔 오류 0건 · 가로 넘침 0px
     ⑤ PR #29 와의 호환 — 한 작업의 복수 위험요소(hazards)가 배치 결과에서도 그대로 살아 있는지

   실행 방법
     node tests/jsa-batch.test.mjs
     · 저장소 루트를 정적 서버로 띄우고 Playwright(Chromium)로 실제 화면을 조작한다.
     · /api/jsa-analyze 호출은 페이지 안에서 스텁으로 바꿔 끼운다(외부 AI 호출 없음).
       → 화면 코드 경로(요청 본문·응답 처리·문서 생성·목록·출력)는 실제 코드가 그대로 돈다.
     · 준비물은 tests/README.md 와 같다(PLAYWRIGHT_CORE · PW_EXE).
   ========================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = path.join(ROOT, 'tests', 'fixtures');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.pdf': 'application/pdf',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8'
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
  console.log((pass ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  — ' + detail : ''));
}

/* 페이지 안에서 /api/jsa-analyze 를 대신하는 스텁 — 요청 본문을 기록하고 정해진 JSA/목록을 돌려준다 */
function stubScript(splitTasks) {
  return `
  (function () {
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
      observed: ['컨베이어 벨트·롤러', '방호덮개 열림'],
      needCheck: ['프레임 안쪽 잔여 분진'],
      ppe: ['안전모', '안전화', '보호장갑', '방진마스크'],
      tools: ['삽', '브러시']
    };
    window.__jsaCalls = [];
    window.__printCount = 0;
    window.print = function () { window.__printCount++; };
    var realFetch = window.fetch;
    window.fetch = function (url, opts) {
      var u = String(url);
      if (u.indexOf('/api/jsa-analyze') < 0) return realFetch(url, opts);
      var body = {};
      try { body = JSON.parse((opts && opts.body) || '{}'); } catch (e) { body = {}; }
      var call = { mode: body.mode || 'analyze', taskName: (body.meta || {}).taskName || '',
                   process: (body.meta || {}).process || '', photos: (body.photos || []).length,
                   summary: (body.meta || {}).taskSummary || '' };
      window.__jsaCalls.push(call);
      var payload;
      if (body.mode === 'split') {
        payload = { ok: true, mode: 'split', splitBy: 'ai', provider: 'gemini', model: 'stub-split', ms: 80,
                    tasks: ${JSON.stringify(splitTasks)} };
      } else {
        var name = call.taskName || '작업';
        var result = JSON.parse(JSON.stringify(GOOD));
        result.summary = name + ' — ' + GOOD.summary;
        payload = { ok: true, provider: 'gemini', model: 'stub-jsa', detailLevel: body.detailLevel || 'simple',
                    ms: 90, result: result };
      }
      return Promise.resolve({
        ok: true, status: 200,
        headers: { get: function (k) { return k && k.toLowerCase() === 'retry-after' ? null : null; } },
        json: function () { return Promise.resolve(payload); }
      });
    };
  })();`;
}

const SPLIT_TASKS = [
  { taskName: '원료 탱크 하부 밸브 교체', process: '제1 원료이송', summary: '생산 중단 후 하부 밸브를 교체한다.', permit: '화기작업', keyPoints: ['밸브'] },
  { taskName: '이송 배관 플랜지 볼트 조임', process: '제1 원료이송', summary: '누설 확인을 위해 볼트를 재조임한다.', permit: '일반작업', keyPoints: ['배관'] },
  { taskName: '반응기 교반기 오일 보충', process: '제2 반응공정', summary: '정기 점검 시 교반기 오일을 보충한다.', permit: '일반작업', keyPoints: ['교반기'] },
  { taskName: '냉각수 배관 스트레이너 청소', process: '제2 반응공정', summary: '순환 불량 시 스트레이너를 분리해 청소한다.', permit: '일반작업', keyPoints: ['냉각수'] }
];

const PHOTOS = ['jsa-batch-photo-1.jpg', 'jsa-batch-photo-2.jpg', 'jsa-batch-photo-3.jpg'];
const CSV = path.join(FIXTURES, 'jsa-batch-list.csv');

const consoleErrors = [];
const pageErrors = [];

async function newPage(browser, base, mobile) {
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true }
    : { viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    /* 외부 CDN·인증(네트워크 환경) 잡음은 이 테스트의 대상이 아니다 — 페이지 코드 오류만 센다 */
    if (/favicon|Failed to load resource|net::ERR|ERR_BLOCKED/i.test(t)) return;
    consoleErrors.push(t);
  });
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message ? e.message : e)));
  page.on('dialog', (d) => d.accept());
  await page.addInitScript(stubScript(SPLIT_TASKS));
  /* Issue #34: 접힘 패널(상세정보·가림 설정·일괄 입력)을 시험에서는 펼쳐 둔다 */
  await page.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { ['secInput', 'redactDetails'].forEach((id) => { const d = document.getElementById(id); if (d) d.open = true; }); }); });
  await page.goto(base + '/jsa.html?test=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!(window.JSA && document.getElementById('batchPhotoMode')));
  return { ctx, page };
}

async function uploadPhotos(page, names, expectTotal) {
  const files = names.map((n) => path.join(FIXTURES, n));
  const total = expectTotal || names.length;
  await page.setInputFiles('#fileInput', files);
  await page.waitForFunction((n) => {
    const box = document.getElementById('photoList');
    return box && box.querySelectorAll('img').length === n;
  }, total);
}

const overflow = (page) => page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));

/* ------------------------------------------------------------------ 실행 */
const server = await startServer();
const base = 'http://127.0.0.1:' + server.address().port;
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({
  executablePath: process.env.PW_EXE || undefined,
  args: ['--no-sandbox']
});

try {
  /* ==================================================== ① PC — 사진 3장 */
  {
    const { ctx, page } = await newPage(browser, base, false);

    ok('사진 0장일 때 생성 방식 선택 숨김', await page.isHidden('#batchPhotoMode'));

    await uploadPhotos(page, [PHOTOS[0]]);
    ok('사진 1장이면 번거롭게 묻지 않음(선택 숨김)', await page.isHidden('#batchPhotoMode'),
      await page.evaluate(() => document.getElementById('batchPhotoMode').className));

    await uploadPhotos(page, PHOTOS, 4);   /* 1장 + 3장 = 4장 — 확인 뒤 다시 3장으로 */
    await page.waitForSelector('#batchPhotoMode:not(.hidden)', { timeout: 5000 });
    /* 1장 삭제 → 3장만 남김 */
    await page.click('#photoList [data-rm-photo]');
    await page.waitForFunction(() => document.querySelectorAll('#photoList img').length === 3);
    const modeState = await page.evaluate(() => ({
      single: document.querySelector('#batchPhotoModes [data-batch-mode="single"]').getAttribute('aria-checked'),
      perPhoto: document.querySelector('#batchPhotoModes [data-batch-mode="perPhoto"]').getAttribute('aria-checked'),
      label: document.getElementById('btnAnalyzeText').textContent
    }));
    ok('사진 3장 → 생성 방식 선택 버튼 2개 노출', !!modeState && modeState.single === 'true' && modeState.perPhoto === 'false', JSON.stringify(modeState));
    ok('기본은 기존 방식(1건) — 분석 버튼 글자 그대로', /AI 초안 만들기/.test(modeState.label), modeState.label);

    await page.click('#batchPhotoModes [data-batch-mode="perPhoto"]');
    const afterMode = await page.evaluate(() => ({
      perPhoto: document.querySelector('#batchPhotoModes [data-batch-mode="perPhoto"]').getAttribute('aria-checked'),
      on: document.querySelector('#batchPhotoModes [data-batch-mode="perPhoto"]').classList.contains('mode-on'),
      label: document.getElementById('btnAnalyzeText').textContent,
      hint: document.getElementById('batchPhotoHint').textContent
    }));
    ok('「작업별 분리」 선택 → aria-checked·mode-on 반영', afterMode.perPhoto === 'true' && afterMode.on === true, JSON.stringify(afterMode));
    ok('「작업별 분리」 선택 → 버튼이 3건 생성으로 바뀜', /3건/.test(afterMode.label), afterMode.label);
    ok('안내 문구가 사진 수와 건수를 알려 줌', /3장/.test(afterMode.hint) && /3건/.test(afterMode.hint), afterMode.hint);

    /* 작업정보 입력 후 사진별 생성 */
    await page.fill('#fTaskName', '컨베이어 롤러 청소');
    await page.fill('#fProcess', '제2 원료이송');
    await page.click('#btnAnalyze');
    await page.waitForFunction(() => {
      const t = document.getElementById('batchProgressText');
      return t && /3\/3 완료/.test(t.textContent);
    }, null, { timeout: 45000 });
    await page.waitForSelector('#batchResultsBar:not(.hidden)', { timeout: 10000 });

    const calls = await page.evaluate(() => window.__jsaCalls.filter((c) => c.mode !== 'split'));
    ok('사진마다 1회씩 = JSA 3건 요청', calls.length === 3, JSON.stringify(calls.map((c) => c.taskName)));
    ok('건마다 사진을 1장씩만 보냄(작업별 분리)', calls.every((c) => c.photos === 1), JSON.stringify(calls.map((c) => c.photos)));
    ok('건마다 작업명이 구분됨', new Set(calls.map((c) => c.taskName)).size === 3, calls.map((c) => c.taskName).join(' / '));

    const tabs = await page.evaluate(() => Array.from(document.querySelectorAll('#batchTabs [data-batch-tab]')).map((b) => b.textContent.trim()));
    ok('생성된 JSA 목록에 3건 표시', tabs.length === 3, JSON.stringify(tabs));
    const prog = await page.evaluate(() => document.getElementById('batchProgressText').textContent);
    ok('진행률 3/3 완료 표시', /3\/3 완료/.test(prog), prog);

    /* 두 번째 건으로 전환 → 폼·미리보기가 그 건으로 바뀐다 */
    const firstName = await page.inputValue('#fTaskName');
    await page.click('#batchTabs [data-batch-tab="1"]');
    await page.waitForFunction(() => /\(2\)/.test(document.getElementById('fTaskName').value || ''));
    const second = await page.evaluate(() => ({
      name: document.getElementById('fTaskName').value,
      preview: document.getElementById('previewInner').textContent.slice(0, 200)
    }));
    ok('목록에서 2번째 건으로 전환 → 작업정보 폼이 그 건으로', second.name !== firstName && /\(2\)/.test(second.name), firstName + ' → ' + second.name);
    ok('전환한 건의 미리보기가 그 작업명으로 그려짐', second.preview.indexOf(second.name) >= 0, second.preview.slice(0, 60));
    ok('PR #29 호환 — 복수 위험요소 2쌍이 그대로 유지', await page.evaluate(() => {
      return Array.from(document.querySelectorAll('#phaseEditors [data-hz]')).length >= 2 ||
        (document.getElementById('phaseEditors').textContent.match(/위험요소·대책 2/g) || []).length >= 1;
    }));

    /* 사진을 1장만 남기면 선택·버튼 글자가 기존 방식으로 돌아간다 */
    await page.click('#photoList [data-rm-photo]');
    await page.click('#photoList [data-rm-photo]');
    await page.waitForFunction(() => document.querySelectorAll('#photoList img').length === 1);
    const backToOne = await page.evaluate(() => ({
      hidden: document.getElementById('batchPhotoMode').classList.contains('hidden'),
      label: document.getElementById('btnAnalyzeText').textContent,
      checked: document.querySelector('#batchPhotoModes [data-batch-mode="single"]').getAttribute('aria-checked')
    }));
    ok('사진을 1장으로 줄이면 선택 숨김·버튼 글자 복귀', backToOne.hidden === true && /AI 초안 만들기/.test(backToOne.label) && backToOne.checked === 'true', JSON.stringify(backToOne));

    ok('PC 가로 넘침 0px', (await overflow(page)) === 0, String(await overflow(page)));
    await ctx.close();
  }

  /* ============================================ ② PC — 작업 목록 파일(CSV) */
  {
    const { ctx, page } = await newPage(browser, base, false);
    ok('PC: 일괄 생성 구역이 펼쳐진 채 시작', await page.evaluate(() => document.getElementById('batchDetails').open === true));
    await page.fill('#fTaskName', '원료 이송 계통 정비');
    await page.setInputFiles('#batchFileInput', CSV);
    await page.waitForFunction(() => document.querySelectorAll('#batchFileList [data-batch-filedel]').length === 1);
    const fileInfo = await page.evaluate(() => ({
      name: document.querySelector('#batchFileList').textContent.replace(/\s+/g, ' ').trim(),
      splitDisabled: document.getElementById('btnBatchSplit').disabled
    }));
    ok('목록 파일 업로드 → 원문 글자수 표시', /자 읽음/.test(fileInfo.name), fileInfo.name);
    ok('파일이 있으면 「AI로 작업 목록 나누기」 활성', fileInfo.splitDisabled === false);

    await page.click('#btnBatchSplit');
    await page.waitForSelector('#batchTaskList [data-batch-card]', { timeout: 15000 });
    const cards = await page.evaluate(() => Array.from(document.querySelectorAll('#batchTaskList [data-batch-card]')).map((c) => ({
      name: c.querySelector('[data-batch-name]').value,
      proc: c.querySelector('[data-batch-proc]').value,
      sum: c.querySelector('[data-batch-sum]').value,
      checked: c.querySelector('[data-batch-check]').checked
    })));
    ok('AI 자동 분리 → 작업 카드 4개', cards.length === 4, String(cards.length));
    ok('카드에 작업명·공정·개요가 모두 있음', cards.every((c) => c.name && c.proc && c.sum), JSON.stringify(cards[0]));
    ok('카드 기본 선택(체크) 상태', cards.every((c) => c.checked));

    /* 이름 수정 + 한 건 해제 → 고른 항목만 생성 */
    await page.fill('#batchTaskList [data-batch-card="1"] [data-batch-name]', '플랜지 볼트 재조임(수정)');
    await page.click('#batchTaskList [data-batch-card="3"] [data-batch-check]');
    await page.waitForFunction(() => /선택 3개/.test(document.getElementById('batchTaskCount').textContent));
    await page.click('#btnBatchGenerate');
    await page.waitForFunction(() => {
      const t = document.getElementById('batchProgressText');
      return t && /3\/3 완료/.test(t.textContent);
    }, null, { timeout: 45000 });
    const genCalls = await page.evaluate(() => window.__jsaCalls.filter((c) => c.mode !== 'split'));
    ok('선택한 3건만 순차 생성', genCalls.length === 3, JSON.stringify(genCalls.map((c) => c.taskName)));
    ok('카드에서 고친 작업명이 요청에 그대로 쓰임', genCalls.some((c) => c.taskName === '플랜지 볼트 재조임(수정)'), genCalls.map((c) => c.taskName).join(' / '));
    ok('카드의 공정 값이 요청에 그대로 실림', genCalls.every((c) => c.process && c.process.length > 1), genCalls.map((c) => c.process).join(' / '));
    ok('공정이 문서대로 나뉨(제1/제2)', genCalls[0].process === '제1 원료이송' && genCalls[2].process === '제2 반응공정', genCalls.map((c) => c.process).join(' / '));
    ok('해제한 4번 작업은 만들지 않음', !genCalls.some((c) => /스트레이너/.test(c.taskName)), genCalls.map((c) => c.taskName).join(' / '));

    await page.waitForSelector('#batchResultsBar:not(.hidden)', { timeout: 10000 });
    ok('파일 분리 결과도 JSA 목록 3건', (await page.locator('#batchTabs [data-batch-tab]').count()) === 3);

    /* 개별 PDF — 목록의 PDF 버튼(편집기에 열지 않아도 그 건으로 만든다) */
    const dlPromise = page.waitForEvent('download', { timeout: 60000 }).catch(() => null);
    await page.click('#batchTabs [data-batch-pdf="1"]');
    const dl = await dlPromise;
    let pdfOk = false, pdfName = '';
    if (dl) {
      pdfName = dl.suggestedFilename();
      const tmp = path.join(ROOT, 'tests', '.tmp-batch-' + Date.now() + '.pdf');
      await dl.saveAs(tmp);
      const st = fs.statSync(tmp);
      pdfOk = st.size > 5000;
      fs.unlinkSync(tmp);
    }
    ok('목록에서 개별 PDF 다운로드', pdfOk, pdfName || 'download 없음');

    /* 개별 Excel */
    const dl2Promise = page.waitForEvent('download', { timeout: 60000 }).catch(() => null);
    await page.click('#batchTabs [data-batch-xlsx="2"]');
    const dl2 = await dl2Promise;
    let xlsOk = false, xlsName = '';
    if (dl2) {
      xlsName = dl2.suggestedFilename();
      const tmp = path.join(ROOT, 'tests', '.tmp-batch-' + Date.now() + '.xlsx');
      await dl2.saveAs(tmp);
      xlsOk = fs.statSync(tmp).size > 3000;
      fs.unlinkSync(tmp);
    }
    ok('목록에서 개별 Excel 다운로드', xlsOk, xlsName || 'download 없음');

    /* 일괄 인쇄 — 검토 완료 전에는 막고, 전체 검토 완료 뒤에는 한 번에 인쇄 */
    await page.click('#btnBatchPrintAll');
    const printedBefore = await page.evaluate(() => window.__printCount);
    ok('검토 완료 전에는 일괄 인쇄하지 않음', printedBefore === 0, String(printedBefore));

    await page.click('#btnBatchReviewAll');   /* confirm 은 dialog 핸들러가 수락 */
    await page.waitForFunction(() => /3\/3건/.test(document.getElementById('batchResultsHint').textContent));
    await page.click('#btnBatchPrintAll');
    await page.waitForFunction(() => window.__printCount >= 1, null, { timeout: 5000 }).catch(() => {});
    const printState = await page.evaluate(() => {
      const root = document.getElementById('printRoot');
      const out = {
        printed: window.__printCount,
        docs: root.querySelectorAll('.jsa-doc-batch').length,
        sheets: root.querySelectorAll('.jsa-sheet').length,
        title: (root.textContent || '').indexOf('Job Safety Analysis') >= 0
      };
      document.body.classList.remove('print-jsa');
      return out;
    });
    ok('전체 검토 완료 → 일괄 인쇄 1회 호출', printState.printed === 1, JSON.stringify(printState));
    ok('일괄 인쇄본에 3건이 함께 들어감', printState.docs === 3, JSON.stringify(printState));
    ok('인쇄본이 회사 표준 양식(12열)으로 그려짐', printState.title === true);

    ok('파일 흐름 PC 가로 넘침 0px', (await overflow(page)) === 0, String(await overflow(page)));
    await ctx.close();
  }

  /* ============================== ③ 작업 1개 문서 → 기존처럼 1건 자동 생성 */
  {
    const { ctx, page } = await newPage(browser, base, false);
    await page.evaluate(() => { window.__jsaCalls.length = 0; });
    if (!(await page.evaluate(() => document.getElementById('batchDetails').open))) await page.click('#batchDetails > summary');
    await page.fill('#batchPaste', '1. 컨베이어 롤러 청소\n작업 전 LOTO 후 분진을 청소한다.');
    await page.evaluate(() => { window.JSA.state.batch.items = []; });

    /* 스텁이 작업 1개만 돌려주도록 이 페이지의 스텁을 다시 건다 */
    await page.evaluate(() => {
      window.__origFetch2 = window.fetch;
      window.fetch = function (url, opts) {
        if (String(url).indexOf('/api/jsa-analyze') < 0) return window.__origFetch2(url, opts);
        var body = JSON.parse((opts && opts.body) || '{}');
        window.__jsaCalls.push({ mode: body.mode || 'analyze', taskName: (body.meta || {}).taskName || '' });
        var payload = body.mode === 'split'
          ? { ok: true, mode: 'split', splitBy: 'ai', provider: 'gemini', tasks: [{ taskName: '컨베이어 롤러 청소', process: '제1공정', summary: '분진을 청소한다.' }] }
          : { ok: true, provider: 'gemini', model: 'stub-jsa', detailLevel: 'simple', ms: 60,
              result: { summary: '청소', flow: ['1. 준비'], phases: [
                { phase: '1. 작업전', rows: [{ task: 'LOTO', hazard: '끼임', measure: '차단', evidence: '입력정보 기반' }] },
                { phase: '2. 작업시', rows: [{ task: '청소', hazard: '분진', measure: '마스크', evidence: '입력정보 기반' }] },
                { phase: '3. 작업종료 후', rows: [{ task: '정리', hazard: '전도', measure: '정리', evidence: '입력정보 기반' }] }
              ], observed: [], needCheck: [] } };
        return Promise.resolve({ ok: true, status: 200, headers: { get: function () { return null; } }, json: function () { return Promise.resolve(payload); } });
      };
    });

    await page.click('#btnBatchSplit');
    await page.waitForFunction(() => {
      const t = document.getElementById('batchProgressText');
      return t && /1\/1 완료/.test(t.textContent);
    }, null, { timeout: 30000 });
    const one = await page.evaluate(() => ({
      secResult: !document.getElementById('secResult').classList.contains('hidden'),
      name: document.getElementById('fTaskName').value,
      bar: !document.getElementById('batchResultsBar').classList.contains('hidden'),
      tabs: document.querySelectorAll('#batchTabs [data-batch-tab]').length
    }));
    ok('작업 1개 문서 → 묻지 않고 바로 1건 생성', one.secResult === true && one.name === '컨베이어 롤러 청소', JSON.stringify(one));
    ok('1건일 때는 목록 탭을 만들지 않음(기존 화면 그대로)', one.bar === false && one.tabs === 0, JSON.stringify(one));
    await ctx.close();
  }

  /* ============================================ ④ 모바일 390×844 */
  {
    const { ctx, page } = await newPage(browser, base, true);
    await uploadPhotos(page, [PHOTOS[0], PHOTOS[1]]);
    await page.waitForSelector('#batchPhotoMode:not(.hidden)');
    const mobile = await page.evaluate(() => ({
      overflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      modeBtns: document.querySelectorAll('#batchPhotoModes [data-batch-mode]').length,
      stacked: getComputedStyle(document.getElementById('batchPhotoModes')).gridTemplateColumns.split(' ').length
    }));
    ok('모바일: 생성 방식 버튼 2개 보임', mobile.modeBtns === 2);
    ok('모바일: 버튼이 한 줄에 1개씩(세로 배치)', mobile.stacked === 1, String(mobile.stacked));
    ok('모바일: 사진 구역 가로 넘침 0px', mobile.overflow === 0, String(mobile.overflow));

    await page.fill('#fTaskName', '탱크 상부 맨홀 개방');
    await page.click('#batchPhotoModes [data-batch-mode="perPhoto"]');
    await page.click('#btnAnalyze');
    await page.waitForFunction(() => {
      const t = document.getElementById('batchProgressText');
      return t && /2\/2 완료/.test(t.textContent);
    }, null, { timeout: 45000 });
    await page.waitForSelector('#batchResultsBar:not(.hidden)');
    const mob2 = await page.evaluate(() => ({
      overflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      tabs: document.querySelectorAll('#batchTabs [data-batch-tab]').length,
      tabsScroll: document.getElementById('batchTabs').scrollWidth >= document.getElementById('batchTabs').clientWidth,
      prog: document.getElementById('batchProgressText').textContent
    }));
    ok('모바일: 사진 2장 → 2건 목록', mob2.tabs === 2, String(mob2.tabs));
    ok('모바일: 진행률 2/2 완료', /2\/2 완료/.test(mob2.prog), mob2.prog);
    ok('모바일: 결과 목록 가로 넘침 0px(탭은 안에서 스크롤)', mob2.overflow === 0, String(mob2.overflow));

    const collapsed = await page.evaluate(() => ({
      open: document.getElementById('batchDetails').open,
      hint: document.getElementById('batchDetailsHint').textContent,
      bodyH: document.getElementById('batchDropZone').getBoundingClientRect().height
    }));
    ok('모바일: 일괄 생성 구역은 접힌 채 시작(스크롤 절약)', collapsed.open === false && /펼치기/.test(collapsed.hint) && collapsed.bodyH === 0, JSON.stringify(collapsed));
    await page.click('#batchDetails > summary');
    await page.waitForFunction(() => document.getElementById('batchDetails').open === true && /접기/.test(document.getElementById('batchDetailsHint').textContent));
    const secBatch = await page.evaluate(() => {
      const el = document.getElementById('secBatch');
      const r = el.getBoundingClientRect();
      return {
        visible: r.width > 0,
        overflow: Math.max(0, el.scrollWidth - el.clientWidth),
        hint: document.getElementById('batchDetailsHint').textContent
      };
    });
    ok('모바일: 펼치면 안내가 「접기」로 바뀜', /접기/.test(secBatch.hint), secBatch.hint);
    ok('모바일: 펼친 일괄 생성 구역도 가로 넘침 0px', secBatch.visible && secBatch.overflow === 0, JSON.stringify(secBatch));
    await ctx.close();
  }

  /* ================================================ ⑤ 콘솔·페이지 오류 */
  ok('콘솔 오류 0건', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  ok('페이지 예외 0건', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
} catch (e) {
  ok('테스트 실행', false, String((e && e.stack) || e).slice(0, 400));
} finally {
  await browser.close();
  server.close();
}

const passed = results.filter((r) => r.pass).length;
console.log('\n' + passed + '/' + results.length + ' passed');
process.exit(passed === results.length ? 0 : 1);
