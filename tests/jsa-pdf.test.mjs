/* ============================================================================
   HSE Insight Hub — AI JSA PDF·인쇄 회귀 테스트 (저장소 내 실행본)

   무엇을 확인하나
     · 검토 완료 게이트, PDF 생성·공유·다운로드 경로, 실패 안내(숨은 버튼 미언급)
     · 쪽별 캔버스 즉시 해제(동시 생존 1장 이하)
     · 승인 띠가 「현재 편집 상태」가 아니라 「출력 대상 문서」의 상태를 쓰는지 (PDF = 인쇄본)
     · 극단적으로 긴 머리글·작업명·문서번호·승인 띠에서 무음 잘림/겹침 없이 명시적 오류
     · 초장문 행의 쪽 나눔, 쪽 번호, 시간 제한, A4 배율·피크 메모리, CDN SRI

   실행 방법
     node tests/jsa-pdf.test.mjs
     (자세한 준비물은 tests/README.md 참고)

   · 이 파일은 정적 서버를 스스로 띄우고(저장소 루트) Playwright 로 브라우저를 연다.
   · 결과는 「통과/전체」로 출력되고, 하나라도 실패하면 exit code 1.
   ========================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = path.join('tests', 'fixtures');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.txt': 'text/plain; charset=utf-8'
};

/* ---------------------------------------------------------------- 정적 서버 */
function startServer() {
  const server = http.createServer((req, res) => {
    let rel;
    try { rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch (e) { rel = '/'; }
    if (rel === '/') rel = '/index.html';
    const fp = path.join(ROOT, rel);
    if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(fp, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/* ------------------------------------------------------------- Playwright */
async function loadPlaywright() {
  const cands = [];
  if (process.env.PLAYWRIGHT_CORE) cands.push(process.env.PLAYWRIGHT_CORE);
  cands.push('playwright-core');
  for (const c of cands) {
    try { return await import(c); } catch (e) { /* 다음 후보 */ }
  }
  throw new Error('playwright-core 를 찾지 못했습니다 — PLAYWRIGHT_CORE=/절대경로/node_modules/playwright-core/index.mjs 로 지정하세요.');
}

const FIX = {
  summary: '원료 이송 컨베이어 벨트 및 롤러 주변의 분진과 잔여물을 청소한다.',
  ppe: ['안전모', '안전화', '보호장갑', '방진마스크'],
  tools: ['삽', '청소용 브러시'],
  flow: ['작업 전 방호 덮개 및 비상정지 장치 확인', '삽으로 롤러 주변 이물질 제거', '작업 후 도구 정리'],
  phases: [
    { phase: '1. 작업전', rows: [
      { task: '방호 덮개 해체 상태 확인', hazard: '회전부 노출로 인한 끼임 위험', measure: '작업 전 설비 정지 상태 확인 및 LOTO 적용', evidence: 'IMG_2.jpg' },
      { task: '비상정지 스위치 작동 확인', hazard: '비상정지 불량 시 사고 확대', measure: '시운전으로 비상정지 동작 확인 후 작업', evidence: '' }
    ] },
    { phase: '2. 작업시', rows: [
      { task: '삽을 이용한 롤러 및 벨트 주변 청소', hazard: '작동 중 벨트에 신체 말림', measure: '설비 정지·잠금 후 청소, 감시자 배치', evidence: 'IMG_3.jpg' },
      { task: '분진 비산 구간 접근', hazard: '분진 흡입으로 인한 호흡기 질환', measure: '방진마스크 착용, 국소배기 가동', evidence: '' }
    ] },
    { phase: '3. 작업종료 후', rows: [
      { task: '도구 회수 및 주변 정리', hazard: '바닥 잔여물로 인한 전도', measure: '작업 후 바닥 청소 상태 확인', evidence: '' }
    ] }
  ]
};

const results = [];
/* 케이스 묶음 필터 — CI·디버깅에서 일부만 돌릴 때:  JSA_PDF_TEST_ONLY=18,19 node tests/jsa-pdf.test.mjs */
const ONLY = String(process.env.JSA_PDF_TEST_ONLY || '').split(',').map((s) => Number(String(s).trim())).filter(Boolean);
const G = (n) => !ONLY.length || ONLY.indexOf(n) >= 0;
function ok(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log((pass ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  — ' + detail : ''));
}

/* 페이지에 기본 문서를 채운다 */
async function fillDoc(page, fix) {
  await page.evaluate((f) => {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    set('fDate', '2026-12-12'); set('fDocNo', 'HSE-JSA-2026-007'); set('fRev', '0');
    set('fSite', '테스트현장'); set('fProcess', '제2 원료이송'); set('fTaskName', '컨베이어 롤러 청소');
    set('fDept', '생산2팀'); set('fOwner', '김현장'); set('fCrew', '2명'); set('fPermit', '일반작업');
    JSA.debugApplyResult(f, { model: 'test' }, 'detailed');
  }, fix);
}

async function newPage(browser, base, mobile) {
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true }
    : { viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await page.goto(base + '?test=1', { waitUntil: 'load' });
  await page.waitForTimeout(1800);
  await fillDoc(page, FIX);
  await page.waitForTimeout(400);
  return { page, ctx, errs };
}

/* ================================================================ 테스트 실행 */
const server = await startServer();
const port = server.address().port;
const BASE = 'http://127.0.0.1:' + port + '/jsa.html';
const pw = await loadPlaywright();
const browser = await pw.chromium.launch({
  headless: true,
  executablePath: process.env.PW_EXE || undefined
});
console.log('테스트 서버: ' + BASE + ' (root=' + ROOT + ')');

try {
  /* ---------- 1) 데스크톱: 잠금 → 해제 → PDF ---------- */
  if (G(1)) {
    const { page, ctx, errs } = await newPage(browser, BASE, false);
    const lockState = await page.evaluate(() => {
      const b = document.getElementById('btnPdf');
      return { aria: b.getAttribute('aria-disabled'), locked: b.classList.contains('is-locked') };
    });
    ok('검토 완료 전 PDF 버튼이 잠금 표시', lockState.aria === 'true' && lockState.locked, JSON.stringify(lockState));

    await page.evaluate(() => document.getElementById('btnPdf').click());
    await page.waitForTimeout(400);
    const locked = await page.evaluate(() => ({
      toast: document.getElementById('toast').textContent,
      panelHidden: document.getElementById('outPanel').classList.contains('hidden')
    }));
    ok('잠금 상태 클릭 → 안내만, PDF 생성 안 함', /검토 완료/.test(locked.toast) && locked.panelHidden, JSON.stringify(locked));

    await page.evaluate(() => document.getElementById('chkReviewed2').click());
    await page.waitForTimeout(200);

    const dl = page.waitForEvent('download', { timeout: 30000 }).catch(() => null);
    const immediate = await page.evaluate(() => {
      document.getElementById('btnPdf').click();
      return {
        status: document.getElementById('outStatus').textContent,
        hidden: document.getElementById('outStatus').classList.contains('hidden'),
        busy: document.getElementById('btnPdf').getAttribute('aria-busy'),
        toast: document.getElementById('toast').textContent
      };
    });
    ok('클릭 즉시 진행 안내 표시(동기)', !immediate.hidden && /준비 중/.test(immediate.status) && /준비 중/.test(immediate.toast),
      JSON.stringify(immediate));

    const d = await dl;
    await page.waitForTimeout(1500);
    const after = await page.evaluate(() => ({
      panelHidden: document.getElementById('outPanel').classList.contains('hidden'),
      title: document.getElementById('outTitle').textContent,
      meta: document.getElementById('outMeta').textContent,
      status: document.getElementById('outStatus').textContent,
      printHidden: document.getElementById('outPrint').classList.contains('hidden'),
      busy: document.getElementById('btnPdf').getAttribute('aria-busy')
    }));
    ok('PDF 준비 완료 패널 표시', !after.panelHidden && /PDF/.test(after.title), JSON.stringify({ title: after.title, meta: after.meta }));
    ok('상태줄에 쪽수·크기 안내', /쪽/.test(after.status) && /KB|MB/.test(after.status), after.status);
    ok('aria-busy 해제', after.busy === null, String(after.busy));
    ok('PDF 모드에서 인쇄 버튼 노출', after.printHidden === false, String(after.printHidden));

    if (d) {
      const buf = fs.readFileSync(await d.path());
      ok('다운로드된 PDF 파일 형식', buf.slice(0, 5).toString() === '%PDF-' && buf.length > 20000,
        d.suggestedFilename() + ' ' + buf.length + 'B');
    } else ok('다운로드 이벤트', false, 'no download');

    /* ---------- 2) Excel + CDN SRI ---------- */
    const dl2 = page.waitForEvent('download', { timeout: 40000 }).catch(() => null);
    await page.evaluate(() => document.getElementById('btnXlsx').click());
    const d2 = await dl2;
    await page.waitForTimeout(800);
    const xl = await page.evaluate(() => ({
      status: document.getElementById('outStatus').textContent,
      title: document.getElementById('outTitle').textContent,
      printHidden: document.getElementById('outPrint').classList.contains('hidden'),
      scripts: Array.from(document.scripts)
        .filter((s) => /exceljs/.test(s.src))
        .map((s) => ({ integrity: s.integrity, crossOrigin: s.crossOrigin })),
      hasExcelJS: !!window.ExcelJS
    }));
    ok('Excel 준비 완료 안내', /Excel/.test(xl.status), xl.status);
    ok('Excel 모드에서 인쇄 버튼 숨김', xl.printHidden === true, String(xl.printHidden));
    ok('Excel CDN 스크립트에 SRI(sha384)+crossOrigin 적용',
      xl.scripts.length > 0 && xl.scripts.every((s) => /^sha384-[\w+/=]+$/.test(s.integrity) && s.crossOrigin === 'anonymous'),
      JSON.stringify(xl.scripts));
    ok('SRI 통과(해시 일치) → ExcelJS 실행됨', xl.hasExcelJS === true, String(xl.hasExcelJS));
    if (d2) {
      const b2 = fs.readFileSync(await d2.path());
      ok('다운로드된 xlsx 형식(ZIP)', b2.slice(0, 2).toString() === 'PK' && b2.length > 5000,
        d2.suggestedFilename() + ' ' + b2.length + 'B');
    } else ok('xlsx 다운로드 이벤트', false, 'no download');

    /* ---------- 3) (보완 4) 생성 실패 안내가 숨은 인쇄 버튼을 가리키지 않는다 ---------- */
    const errShown = await page.evaluate(() => {
      const ob = JSAPdf.build, oa = JSAPdf.buildAsync;
      JSAPdf.build = function () { throw new Error('테스트 오류'); };
      JSAPdf.buildAsync = function () { return Promise.reject(new Error('테스트 오류')); };
      document.getElementById('outClose').click();     /* 패널을 닫아 인쇄 버튼을 숨긴 상태로 만든다 */
      return new Promise((resolve) => {
        document.getElementById('btnPdf').click();
        setTimeout(() => {
          JSAPdf.build = ob; JSAPdf.buildAsync = oa;
          resolve({
            status: document.getElementById('outStatus').textContent,
            cls: document.getElementById('outStatus').className,
            toast: document.getElementById('toast').textContent,
            panelHidden: document.getElementById('outPanel').classList.contains('hidden'),
            printHidden: document.getElementById('outPrint').classList.contains('hidden'),
            busy: document.getElementById('btnPdf').getAttribute('aria-busy')
          });
        }, 1200);
      });
    });
    ok('(보완 4) 생성 실패 시 원인 안내(무반응 아님)', /만들지 못했습니다/.test(errShown.status) && /rose/.test(errShown.cls),
      errShown.status.slice(0, 60));
    ok('(보완 4) 실패 안내가 숨은 「인쇄 창 열기」를 가리키지 않음',
      !(errShown.panelHidden === false && errShown.printHidden === false) && !/인쇄 창 열기/.test(errShown.status),
      JSON.stringify({ panel: errShown.panelHidden, print: errShown.printHidden }) + ' ' + errShown.status.slice(-70));
    ok('(보완 4) 실패 안내는 실제 가능한 복구(다시 시도)를 알림', /다시/.test(errShown.status), errShown.status.slice(0, 90));
    ok('실패 후 버튼 잠금 해제', errShown.busy === null, String(errShown.busy));

    ok('콘솔 오류 없음(테스트 오류 제외)', errs.filter((e) => !/테스트 오류|PDF 생성 실패/.test(e)).length === 0,
      errs.slice(0, 3).join(' | '));
    await ctx.close();
  }

  /* ---------- 4) 아이폰 뷰포트: 공유 시트 / 취소 시 자동 다운로드 금지 ---------- */
  if (G(4)) {
    const { page, ctx, errs } = await newPage(browser, BASE, true);
    await page.evaluate(() => {
      window.__shared = null;
      Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
      Object.defineProperty(navigator, 'share', {
        value: (data) => new Promise((resolve) => {
          const f = data.files && data.files[0];
          window.__shared = { name: f && f.name, type: f && f.type, size: f && f.size };
          resolve();
        }),
        configurable: true
      });
      document.getElementById('chkReviewed2').click();
    });
    await page.waitForTimeout(150);
    const dl = page.waitForEvent('download', { timeout: 25000 }).catch(() => null);
    await page.evaluate(() => document.getElementById('btnPdf').click());
    const d = await dl;
    await page.waitForTimeout(1800);
    const shared = await page.evaluate(() => window.__shared);
    ok('아이폰: navigator.share 로 PDF 파일 전달', !!shared && shared.type === 'application/pdf' && shared.size > 20000,
      JSON.stringify(shared));
    ok('아이폰: 공유 성공 시 자동 다운로드 없음', d === null, d ? d.suggestedFilename() : 'no download');

    const panel = await page.evaluate(() => ({
      hidden: document.getElementById('outPanel').classList.contains('hidden'),
      shareHidden: document.getElementById('outShare').classList.contains('hidden'),
      hint: document.getElementById('outHint').textContent
    }));
    ok('아이폰: 결과 패널·공유 버튼 노출', !panel.hidden && !panel.shareHidden, panel.hint.slice(0, 70));

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'share', {
        value: () => Promise.reject(Object.assign(new Error('cancel'), { name: 'AbortError' })),
        configurable: true
      });
    });
    const downloads = [];
    page.on('download', (x) => downloads.push(x.suggestedFilename()));
    await page.evaluate(() => document.getElementById('btnPdf').click());
    await page.waitForTimeout(2500);
    const cancelState = await page.evaluate(() => ({
      status: document.getElementById('outStatus').textContent,
      saveHidden: document.getElementById('outSave').classList.contains('hidden'),
      panelHidden: document.getElementById('outPanel').classList.contains('hidden')
    }));
    ok('아이폰: 공유 취소(AbortError) 시 자동 다운로드 0건', downloads.length === 0, 'downloads=' + JSON.stringify(downloads));
    ok('아이폰: 취소 안내 + 「⬇ 다운로드」 버튼 유지',
      /취소/.test(cancelState.status) && !cancelState.saveHidden && !cancelState.panelHidden, cancelState.status);

    const dl4 = page.waitForEvent('download', { timeout: 12000 }).catch(() => null);
    await page.evaluate(() => document.getElementById('outSave').click());
    const d4 = await dl4;
    ok('아이폰: 수동 「⬇ 다운로드」는 동작', !!d4, d4 ? d4.suggestedFilename() : 'no download');
    ok('아이폰: 콘솔 오류 없음', errs.filter((e) => !/budget/.test(e)).length === 0, errs.slice(0, 3).join(' | '));
    await ctx.close();
  }

  /* ---------- 5) 인앱 브라우저(카카오톡) UA: 공유 API 없음 → 다운로드 + 인앱 안내 ---------- */
  if (G(5)) {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 }, acceptDownloads: true, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.4.5'
    });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(2000);
    await fillDoc(page, FIX);
    await page.evaluate(() => document.getElementById('chkReviewed2').click());
    await page.waitForTimeout(300);
    const dl = page.waitForEvent('download', { timeout: 25000 }).catch(() => null);
    await page.evaluate(() => document.getElementById('btnPdf').click());
    const d = await dl;
    await page.waitForTimeout(1500);
    const st = await page.evaluate(() => ({
      hint: document.getElementById('outHint').textContent,
      shareHidden: document.getElementById('outShare').classList.contains('hidden'),
      status: document.getElementById('outStatus').textContent
    }));
    ok('인앱 브라우저: 인쇄 대신 공유·저장 안내', /인앱 브라우저/.test(st.hint), st.hint.slice(0, 60));
    ok('인앱 브라우저: 공유 미지원 시 공유 버튼 숨김', st.shareHidden === true, String(st.shareHidden));
    ok('인앱 브라우저: 자동 다운로드', !!d, d ? d.suggestedFilename() : 'no download');
    ok('인앱 브라우저: 콘솔 오류 없음', errs.length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 6) 문서 없음: 안내 후 중단 ---------- */
  if (G(6)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1800);
    await page.evaluate(() => {
      document.getElementById('chkReviewed').checked = true;
      document.getElementById('chkReviewed').dispatchEvent(new Event('change'));
    });
    const st = await page.evaluate(() => new Promise((resolve) => {
      document.getElementById('btnPdf').click();
      setTimeout(() => resolve({
        toast: document.getElementById('toast').textContent,
        panelHidden: document.getElementById('outPanel').classList.contains('hidden')
      }), 300);
    }));
    ok('문서 없음: 먼저 작성 안내, PDF 생성 안 함', /먼저 AI 분석|검토 완료/.test(st.toast) && st.panelHidden, JSON.stringify(st));
    await ctx.close();
  }

  /* ---------- 7) (보완 1·3) 초장문 행: 쪽 나눔·내용 보존·UI 양보·캔버스 즉시 해제 ---------- */
  if (G(7)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1500);

    const out = await page.evaluate(async () => {
      const sent = (n, mark) => Array.from({ length: n }, (_, i) =>
        '원료 이송 컨베이어(CV-201) 하부의 분진과 잔여물을 삽과 브러시로 제거하고 방호 덮개 복원 상태를 확인하는 세부 작업 ' + (i + 1) + '.').join(' ') + ' ' + mark;
      const model = {
        meta: { date: '2026-12-12', docNo: 'HSE-JSA-2026-099', rev: '0' },
        taskName: '초장문 행 시험',
        items: [{ no: '1.', label: '공정', value: '제2 원료이송', span: 2 }],
        phases: [{
          phase: '1. 작업전',
          rows: [
            { task: sent(45, 'ENDMARK45'), hazard: sent(35, 'HAZMARK35'), measure: sent(35, 'MEAMARK35'), evidence: 'IMG_LONG.jpg' },
            { task: '짧은 마지막 행', hazard: '전도', measure: '정리 후 확인', evidence: '' }
          ]
        }, {
          /* UI 양보(6행마다 한 프레임)를 실제로 타도록 짧은 행을 여러 개 둔다 */
          phase: '2. 작업시',
          rows: Array.from({ length: 12 }, (_, i) => ({
            task: '추가 점검 행 ' + (i + 1) + ' — 볼트 체결 상태 확인', hazard: '공구 미사용', measure: '지정 공구 사용', evidence: ''
          }))
        }],
        stamp: null
      };

      const log = new Map();
      const origFT = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (t) {
        const c = this.canvas;
        if (!log.has(c)) log.set(c, []);
        log.get(c).push(String(t));
        return origFT.apply(this, arguments);
      };
      const made = [];
      const origCreate = document.createElement.bind(document);
      document.createElement = function (tag) {
        const el = origCreate(tag);
        if (String(tag).toLowerCase() === 'canvas') made.push(el);
        return el;
      };
      /* 인코딩(toDataURL) 시점의 살아 있는 A4 쪽 캔버스 수 + 표본 */
      const calls = [];
      const origDU = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function () {
        const live = made.filter((c) => c.width > 500 && c.height > 700);
        calls.push({ alive: live.length, w: this.width, h: this.height });
        return origDU.apply(this, arguments);
      };
      let peakAlive = 0;
      const iv = setInterval(() => {
        const n = made.filter((c) => c.width > 500 && c.height > 700).length;
        if (n > peakAlive) peakAlive = n;
      }, 2);
      let ticks = 0;
      const tickIv = setInterval(() => { ticks++; }, 4);

      let res = null, err = null;
      try { res = await JSAPdf.buildAsync(model, { scale: 1, fileName: 'long.pdf' }); }
      catch (e) { err = String((e && e.message) || e); }
      clearInterval(iv); clearInterval(tickIv);
      CanvasRenderingContext2D.prototype.fillText = origFT;
      HTMLCanvasElement.prototype.toDataURL = origDU;
      document.createElement = origCreate;

      const pages = Array.from(log.entries()).map(([, lines]) => lines);
      const all = pages.map((l) => l.join('\n')).join('\n');
      const aliveAfter = made.filter((c) => c.width > 500 && c.height > 700).length;
      return {
        err,
        pages: res ? res.pages : 0,
        size: res ? res.blob.size : 0,
        pageCount: pages.length,
        footers: pages.map((l) => (l.join('\n').match(/Page \d+ \/ \d+/g) || []).join(',')),
        headerPage: (pages[0] ? pages[0].filter((l) => /^\d+ \/ \d+$/.test(l)) : []).join(','),
        taskSent: /ENDMARK45/.test(all),
        hazardSent: /HAZMARK35/.test(all) ? 1 : 0,
        meaSent: /MEAMARK35/.test(all) ? 1 : 0,
        missingNums: Array.from({ length: 45 }, (_, i) => i + 1)
          .filter((n) => !new RegExp('(^|[^\\d])' + n + '\\.').test(all)).length,
        contMarks: pages.filter((l) => /↳ 계속/.test(l.join('\n'))).length,
        lastRow: /짧은 마지막 행/.test(all),
        ticks,
        aliveAfter,
        calls,
        peakAlive,
        made: made.length
      };
    });

    ok('초장문 행: 오류 없이 생성', out.err === null, String(out.err));
    ok('초장문 행: 2쪽 이상으로 나뉨', out.pages >= 2, out.pages + '쪽');
    ok('초장문 행: 작업 내용 끝까지 보존(내용 손실 없음)', out.taskSent === true, 'ENDMARK45 found=' + out.taskSent);
    ok('초장문 행: 1~45 문장 번호 중간 손실 없음', out.missingNums === 0, 'missing=' + out.missingNums);
    ok('초장문 행: 위험 요소·안전 대책도 끝까지 보존', out.hazardSent === 1 && out.meaSent === 1,
      'haz=' + out.hazardSent + ' mea=' + out.meaSent);
    ok('초장문 행: 이어짐 표시(↳ 계속) 있음', out.contMarks >= 1, String(out.contMarks));
    ok('초장문 행: 마지막 짧은 행도 같은 문서에 출력', out.lastRow === true, String(out.lastRow));
    ok('(보완 3) 생성 중 UI 양보 — 타이머 콜백 실행됨', out.ticks > 0, 'ticks=' + out.ticks);
    ok('(보완 5) 쪽 번호가 쪽마다 정확',
      /Page 1 \/ \d+/.test(out.footers[0] || '') && out.footers.every((f, i) => new RegExp('Page ' + (i + 1) + ' / ' + out.pages).test(f)),
      JSON.stringify(out.footers));
    ok('(보완 5) 머리행 Page 칸 = 「1 / N」', new RegExp('^1 / ' + out.pages + '$').test(out.headerPage), out.headerPage);

    /* (보완 1) 쪽별 캔버스 즉시 해제 — 동시 생존 1장 이하 */
    ok('(보완 1) 쪽 캔버스는 쪽 수만큼만 인코딩됨', out.calls.length === out.pages,
      out.calls.length + ' calls / ' + out.pages + ' pages');
    ok('(보완 1) 인코딩 시점마다 살아 있는 A4 쪽 캔버스가 정확히 1장',
      out.calls.every((c) => c.alive === 1), JSON.stringify(out.calls.map((c) => c.alive)));
    ok('(보완 1) 생성 중 살아 있는 A4 쪽 캔버스 최대 1장(표본)', out.peakAlive <= 1, 'peak=' + out.peakAlive);
    ok('(보완 1) 생성 후 남은 쪽 캔버스 0장(width/height=0 해제)', out.aliveAfter === 0,
      'alive=' + out.aliveAfter + '/' + out.made);
    ok('(보완 1) 인코딩 해상도 = A4 배율(scale 1 → 595×842)', out.calls.every((c) => c.w === 595 && c.h === 842),
      JSON.stringify(out.calls.map((c) => c.w + 'x' + c.h)));
    ok('콘솔 오류 없음(초장문)', errs.length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 8) (보완 3) 시간 제한 가드 ---------- */
  if (G(8)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    const g = await page.evaluate(async () => {
      const rows = Array.from({ length: 15 }, (_, i) => ({
        task: '타임아웃 시험 작업 ' + (i + 1) + ' — 컨베이어 하부 청소',
        hazard: '끼임 위험', measure: 'LOTO 후 작업', evidence: ''
      }));
      const model = {
        meta: { date: '2026-12-12', docNo: 'X', rev: '0' }, taskName: '가드',
        items: [], phases: [{ phase: '1. 작업전', rows }]
      };
      try {
        await JSAPdf.buildAsync(model, { scale: 1, timeoutMs: 1 });
        return { rejected: false, msg: '' };
      } catch (e) { return { rejected: true, msg: String((e && e.message) || e) }; }
    });
    ok('(보완 3) 시간 제한 가드 — 초과 시 중단하고 알림', g.rejected && /끝나지 않았습니다/.test(g.msg), g.msg);
    await ctx.close();
  }

  /* ---------- 9) (보완 4) 디버그 훅 제거 ---------- */
  if (G(9)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    const dbg = await page.evaluate(async () => {
      const src = await fetch('js/jsa-pdf.js').then((r) => r.text());
      return { api: typeof JSAPdf.debugBase64, inSource: /debugBase64/.test(src) };
    });
    ok('(보완 4) JSAPdf.debugBase64 미존재', dbg.api === 'undefined' && dbg.inSource === false, JSON.stringify(dbg));
    await ctx.close();
  }

  /* ---------- 10) (보완 6) 문서 판독(SheetJS·fflate) CDN SRI ---------- */
  if (G(10)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    const de = await page.evaluate(async (fx) => {
      const xb = await fetch('/' + fx + '/doc-extract.xlsx').then((r) => r.arrayBuffer());
      const f = new File([xb], 'doc-extract.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const r1 = await window.HSEDocExtract.extract(f);
      const xlsxText = (r1 && r1.text) || '';

      try { Object.defineProperty(window, 'DecompressionStream', { value: undefined, configurable: true }); } catch (e) { /* ignore */ }
      const dz = await fetch('/' + fx + '/doc-extract.docx').then((r) => r.arrayBuffer());
      const f2 = new File([dz], 'doc-extract.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
      const r2 = await window.HSEDocExtract.extract(f2);
      const docxText = (r2 && r2.text) || '';

      return {
        xlsxOk: /HSE-JSA-2026-001/.test(xlsxText) && xlsxText.length > 100,
        docxOk: /DOCX MARKER/.test(docxText),
        scripts: Array.from(document.scripts)
          .filter((s) => /xlsx@0\.18\.5|fflate@0\.8\.2/.test(s.src))
          .map((s) => ({ src: s.src.split('/npm/')[1], integrity: s.integrity, crossOrigin: s.crossOrigin }))
      };
    }, FIXTURES.replace(/\\/g, '/'));
    ok('(보완 6) SheetJS·fflate 스크립트에 SRI(sha384)+crossOrigin',
      de.scripts.length === 2 && de.scripts.every((s) => /^sha384-[\w+/=]+$/.test(s.integrity) && s.crossOrigin === 'anonymous'),
      JSON.stringify(de.scripts));
    ok('(보완 6) SRI 통과 → xlsx 판독 성공', de.xlsxOk === true, String(de.xlsxOk));
    ok('(보완 6) SRI 통과 → docx 판독 성공(fflate)', de.docxOk === true, String(de.docxOk));
    ok('문서 판독: 콘솔 오류 없음', errs.length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 11) (보완 7) 저장 목록의 PDF·Excel 도 검토 완료 게이트 ---------- */
  if (G(11)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1600);

    const seeded = await page.evaluate(async (fix) => {
      const rec = (id, status, docNo, taskName) => ({
        id, origin: 'local', status, detailLevel: 'detailed',
        updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
        meta: {
          date: '2026-12-12', docNo, rev: 0, site: '테스트현장', process: '제2 원료이송',
          taskName, taskSummary: fix.summary, dept: '생산2팀', owner: '김현장', crew: '2명', permit: '일반작업',
          ppe: fix.ppe.join(', '), tools: fix.tools.join(', ')
        },
        flow: fix.flow,
        items: fix.phases.reduce((a, p) => a.concat(p.rows.map((r) => Object.assign({ phase: p.phase }, r))), []),
        media: []
      });
      localStorage.setItem('hse.jsa.docs.v1', JSON.stringify([
        rec('loc-draft01', 'draft', 'HSE-JSA-2026-101', '초안 문서(검토 전)'),
        rec('loc-reject01', 'rejected', 'HSE-JSA-2026-103', '반려 문서'),
        rec('loc-review01', 'reviewed', 'HSE-JSA-2026-102', '검토 완료 문서')
      ]));
      await JSA.p45.reload();
      const q = (id, act) => {
        const b = document.querySelector('[data-act="' + act + '"][data-id="' + id + '"]');
        return b ? { text: b.textContent.trim(), locked: b.classList.contains('is-locked'), aria: b.getAttribute('aria-disabled') } : null;
      };
      return {
        draftPdf: q('loc-draft01', 'pdf'), draftXlsx: q('loc-draft01', 'xlsx'),
        rejectPdf: q('loc-reject01', 'pdf'),
        revPdf: q('loc-review01', 'pdf'), revXlsx: q('loc-review01', 'xlsx')
      };
    }, FIX);

    ok('(보완 7) 목록: 검토 전(임시저장) 카드의 PDF·Excel 이 잠금 표시(🔒)',
      !!seeded.draftPdf && seeded.draftPdf.locked && /🔒/.test(seeded.draftPdf.text) && seeded.draftPdf.aria === 'true' &&
      !!seeded.draftXlsx && seeded.draftXlsx.locked, JSON.stringify([seeded.draftPdf, seeded.draftXlsx]));
    ok('(보완 7) 목록: 반려 문서도 잠금 표시', !!seeded.rejectPdf && seeded.rejectPdf.locked, JSON.stringify(seeded.rejectPdf));
    ok('(보완 7) 목록: 검토완료 카드는 잠금 없음', !!seeded.revPdf && !seeded.revPdf.locked && seeded.revPdf.aria === null,
      JSON.stringify(seeded.revPdf));

    const dl1 = page.waitForEvent('download', { timeout: 2200 }).catch(() => null);
    const st1 = await page.evaluate(() => new Promise((res) => {
      document.querySelector('[data-act="pdf"][data-id="loc-draft01"]').click();
      setTimeout(() => res({
        toast: document.getElementById('toast').textContent,
        status: document.getElementById('outStatus').textContent,
        panelHidden: document.getElementById('outPanel').classList.contains('hidden'),
        flash: !!document.querySelector('#histList .card-flash')
      }), 700);
    }));
    const d1 = await dl1;
    ok('(보완 7) 목록: 검토 전 PDF 클릭 → 파일 생성 안 함(다운로드 0건)', d1 === null && st1.panelHidden,
      'download=' + (d1 ? d1.suggestedFilename() : 'none'));
    ok('(보완 7) 목록: 검토 전 PDF 클릭 → 이유 안내(토스트·상태줄)',
      /검토/.test(st1.toast) && /^🔒/.test(st1.status) && /검토/.test(st1.status), st1.toast.slice(0, 60));
    ok('(보완 7) 목록: 막힌 카드를 강조 표시', st1.flash === true, String(st1.flash));

    const dl2 = page.waitForEvent('download', { timeout: 2200 }).catch(() => null);
    const st2 = await page.evaluate(() => new Promise((res) => {
      document.querySelector('[data-act="xlsx"][data-id="loc-draft01"]').click();
      setTimeout(() => res({
        toast: document.getElementById('toast').textContent,
        panelHidden: document.getElementById('outPanel').classList.contains('hidden')
      }), 700);
    }));
    const d2 = await dl2;
    ok('(보완 7) 목록: 검토 전 Excel 클릭 → 파일 생성 안 함 + 안내',
      d2 === null && st2.panelHidden && /검토/.test(st2.toast), 'download=' + (d2 ? d2.suggestedFilename() : 'none'));

    const st3 = await page.evaluate(() => new Promise((res) => {
      document.querySelector('[data-act="pdf"][data-id="loc-reject01"]').click();
      setTimeout(() => res({ toast: document.getElementById('toast').textContent }), 500);
    }));
    ok('(보완 7) 목록: 반려 문서는 「반려」 이유로 안내', /반려/.test(st3.toast), st3.toast.slice(0, 60));

    const dl3 = page.waitForEvent('download', { timeout: 25000 }).catch(() => null);
    await page.evaluate(() => document.querySelector('[data-act="pdf"][data-id="loc-review01"]').click());
    const d3 = await dl3;
    await page.waitForTimeout(1200);
    const revState = await page.evaluate(() => ({
      panelHidden: document.getElementById('outPanel').classList.contains('hidden'),
      title: document.getElementById('outTitle').textContent
    }));
    ok('(보완 7) 목록: 검토완료 문서 PDF 는 그대로 출력', !!d3 && !revState.panelHidden && /PDF/.test(revState.title),
      d3 ? d3.suggestedFilename() : 'no download');

    const pr = await page.evaluate(() => {
      window.__printed = 0;
      window.print = function () { window.__printed++; };
      document.getElementById('outPrint').click();
      const html = document.getElementById('printRoot').innerHTML;
      return {
        printed: window.__printed,
        hasTask: html.includes('검토 완료 문서'), docNo: html.includes('HSE-JSA-2026-102'), len: html.length
      };
    });
    ok('(보완 8) 목록 PDF → 인쇄도 그 저장 문서로 렌더', pr.printed === 1 && pr.hasTask && pr.docNo && pr.len > 500,
      JSON.stringify({ printed: pr.printed, hasTask: pr.hasTask, docNo: pr.docNo, len: pr.len }));

    const dl4 = page.waitForEvent('download', { timeout: 40000 }).catch(() => null);
    await page.evaluate(() => document.querySelector('[data-act="xlsx"][data-id="loc-review01"]').click());
    const d4 = await dl4;
    ok('(보완 7) 목록: 검토완료 문서 Excel 도 출력', !!d4, d4 ? d4.suggestedFilename() : 'no download');
    ok('(보완 7) 목록 게이트: 콘솔 오류 없음', errs.length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 12) (보완 8) 결과 패널의 「인쇄 창 열기」는 패널을 만든 그 문서를 인쇄 ---------- */
  if (G(12)) {
    const { page, ctx, errs } = await newPage(browser, BASE, false);
    await page.evaluate(() => document.getElementById('chkReviewed2').click());
    const dl = page.waitForEvent('download', { timeout: 25000 }).catch(() => null);
    await page.evaluate(() => document.getElementById('btnPdf').click());
    await dl;
    await page.waitForTimeout(1000);

    const pr = await page.evaluate(() => {
      document.getElementById('fTaskName').value = '편집 중 바뀐 문서 B';
      document.getElementById('fDocNo').value = 'HSE-JSA-2026-999';
      window.__printed = 0;
      window.print = function () { window.__printed++; };
      document.getElementById('outPrint').click();
      const html = document.getElementById('printRoot').innerHTML;
      return {
        printed: window.__printed,
        hasA: html.includes('컨베이어 롤러 청소'),
        hasB: html.includes('편집 중 바뀐 문서 B'),
        docA: html.includes('HSE-JSA-2026-007'),
        docB: html.includes('HSE-JSA-2026-999'),
        len: html.length
      };
    });
    ok('(보완 8) 패널 「인쇄 창 열기」 → window.print() 1회 호출', pr.printed === 1, String(pr.printed));
    ok('(보완 8) 인쇄물 = 패널 문서(작업명·Doc No. 일치)', pr.hasA && pr.docA && pr.len > 500,
      JSON.stringify({ hasA: pr.hasA, docA: pr.docA, len: pr.len }));
    ok('(보완 8) 인쇄물에 편집 중 다른 상태가 섞이지 않음', pr.hasB === false && pr.docB === false,
      JSON.stringify({ hasB: pr.hasB, docB: pr.docB }));
    ok('(보완 8) 콘솔 오류 없음', errs.filter((e) => !/budget/.test(e)).length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 13) (보완 9) 머리글·구분 칸·작업명·승인 띠 잘림 없음(긴 값) ---------- */
  if (G(13)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1500);

    const LONG = {
      date: '2026-12-12 (재작업·추가 점검 포함, 야간작업)',
      docNo: 'HSE-JSA-2026-007-REV-002-최종승인본',
      rev: '12',
      taskName: '제2 원료이송 계통 컨베이어(CV-201·CV-202) 벨트 및 롤러 주변 분진·잔여물 청소와 방호 덮개 복원 상태 확인 작업',
      phase: '1. 작업전 (사전 점검·LOTO 적용 확인)',
      stamp: '승인 상태  승인완료 (최종 검토·현장 확인 완료)   김현장 안전보건관리자 · 생산2팀 · 협력업체 감독 · 2026-12-12 14:22'
    };

    const out = await page.evaluate(async (L) => {
      const model = {
        meta: { date: L.date, docNo: L.docNo, rev: L.rev },
        taskName: L.taskName,
        items: [
          { no: '1.', label: '공정', value: '테스트현장 · 제2 원료이송 · 야간 정기보수', labelCols: [0, 2], valCols: [3, 11], span: 2 },
          { no: '2.', label: '작업명', value: '컨베이어 롤러 청소 및 방호 덮개 복원', labelCols: [0, 2], valCols: [3, 11], span: 2 },
          { no: '3.', label: '작업개요', value: '작업일자 2026-12-12 · 야간 작업 · 협력업체 2명 포함 · 사전 TBM 실시', labelCols: [0, 2], valCols: [3, 11], span: 2 },
          { no: '4.', label: '개인보호구 및 안전장비', value: '안전모, 안전화, 보호장갑, 방진마스크, 안전대', labelCols: [0, 5], valCols: [6, 11], span: 2 },
          { no: '5.', label: '작업공구', value: '삽, 청소용 브러시', labelCols: [0, 2], valCols: [3, 11], span: 2 },
          { no: '6.', label: '작업 Flow', value: '1. 작업 전 확인\n2. 청소\n3. 정리', labelCols: [0, 2], valCols: [3, 11], span: 2 }
        ],
        phases: [{
          phase: L.phase,
          rows: [
            { task: '방호 덮개 해체 상태 확인', hazard: '회전부 노출로 인한 끼임 위험', measure: '작업 전 설비 정지 상태 확인 및 LOTO 적용', evidence: '' },
            { task: '비상정지 스위치 작동 확인', hazard: '비상정지 불량 시 사고 확대', measure: '시운전으로 비상정지 동작 확인 후 작업', evidence: '' }
          ]
        }],
        stamp: { label: '승인완료 (최종 검토·현장 확인 완료)', by: '김현장 안전보건관리자 · 생산2팀 · 협력업체 감독', at: '2026-12-12 14:22' }
      };

      const drawn = [];
      const origFT = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (t, x, y) {
        const txt = String(t);
        const w = this.measureText(txt).width;
        const x0 = this.textAlign === 'center' ? x - w / 2 : this.textAlign === 'right' ? x - w : x;
        drawn.push({ t: txt, x0: x0, x1: x0 + w, y: y });
        return origFT.apply(this, arguments);
      };
      let res = null, err = null;
      try { res = await JSAPdf.buildAsync(model, { fileName: 'header.pdf', timeoutMs: 30000 }); }
      catch (e) { err = String((e && e.message) || e); }
      CanvasRenderingContext2D.prototype.fillText = origFT;

      const all = drawn.map((d) => d.t).join('');
      const flat = all.replace(/\s+/g, '');
      const expect = (s) => flat.indexOf(String(s).replace(/\s+/g, '')) >= 0;
      const LEFT = 22.68, RIGHT = 595.28 - 22.68;
      const overflowX = drawn.filter((d) => d.x0 < LEFT - 0.8 || d.x1 > RIGHT + 0.8)
        .map((d) => ({ t: d.t.slice(0, 24), x0: Math.round(d.x0), x1: Math.round(d.x1) }));
      const overflowY = drawn.filter((d) => d.y > 841.89 - 6 || d.y < 22.68 - 0.5).map((d) => d.t.slice(0, 20));

      return {
        err, size: res ? res.blob.size : 0, pages: res ? res.pages : 0,
        lines: drawn.length,
        dateOk: expect(L.date), docOk: expect(L.docNo), taskOk: expect(L.taskName),
        stampOk: expect(L.stamp), phaseOk: expect(L.phase),
        itemOk: expect('개인보호구 및 안전장비') && expect('안전모, 안전화, 보호장갑, 방진마스크, 안전대'),
        overflowX, overflowY
      };
    }, LONG);

    ok('(보완 9) 긴 값 문서도 오류 없이 생성', out.err === null, String(out.err));
    ok('(보완 9) Date 값이 잘리지 않고 전부 그려짐', out.dateOk === true, 'dateOk=' + out.dateOk);
    ok('(보완 9) Doc. No. 값이 잘리지 않고 전부 그려짐', out.docOk === true, 'docOk=' + out.docOk);
    ok('(보완 9) 작업명이 잘리지 않고 전부 그려짐', out.taskOk === true, 'taskOk=' + out.taskOk);
    ok('(보완 9) 승인 상태 띠가 잘리지 않고 전부 그려짐', out.stampOk === true, 'stampOk=' + out.stampOk);
    ok('(보완 9) 좌측 구분 칸(단계명)·기본정보 라벨/값도 잘리지 않음', out.phaseOk === true && out.itemOk === true,
      'phase=' + out.phaseOk + ' item=' + out.itemOk);
    ok('(보완 9) 그려진 글자가 인쇄 영역(가로)을 벗어나지 않음', out.overflowX.length === 0,
      JSON.stringify(out.overflowX.slice(0, 4)));
    ok('(보완 9) 그려진 글자가 인쇄 영역(세로)을 벗어나지 않음', out.overflowY.length === 0,
      JSON.stringify(out.overflowY.slice(0, 4)));
    ok('(보완 9) 줄이 빠지지 않고 그려짐(글줄 수)', out.lines > 40, String(out.lines));
    ok('(보완 9) 콘솔 오류 없음', errs.length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 14) (보완 10) 극단 길이 — 무음 잘림 대신 명시적 오류 ---------- */
  if (G(14)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1500);

    const extreme = await page.evaluate(async () => {
      const made = [];
      const origCreate = document.createElement.bind(document);
      document.createElement = function (tag) {
        const el = origCreate(tag);
        if (String(tag).toLowerCase() === 'canvas') made.push(el);
        return el;
      };
      const huge = Array.from({ length: 400 }, (_, i) => 'HSE-JSA-2026-007-REV-002-최종승인본-' + (i + 1)).join('');
      const model = {
        meta: { date: '2026-12-12', docNo: huge, rev: '0' },
        taskName: Array.from({ length: 120 }, (_, i) => '원료 이송 컨베이어 하부 청소 및 방호 덮개 복원 상태 확인 작업 ' + (i + 1)).join(' '),
        items: [{ no: '1.', label: '공정', value: '제2 원료이송', span: 2 }],
        phases: [{ phase: '1. 작업전', rows: [{ task: '짧은 행', hazard: '전도', measure: '정리', evidence: '' }] }],
        stamp: { label: '승인완료', by: '김현장', at: '2026-12-12 14:22' }
      };
      let err = null, msg = '', code = '', res = null;
      try { res = await JSAPdf.buildAsync(model, { timeoutMs: 40000 }); }
      catch (e) { err = e; msg = String((e && e.message) || e); code = (e && e.code) || ''; }
      document.createElement = origCreate;
      const pagesBorn = made.filter((c) => c.width > 500 && c.height > 700).length;
      return { threw: !!err, msg, code, pagesBorn, pages: res ? res.pages : 0, docNoLen: huge.length };
    });
    ok('(보완 10) 극단 길이: 조용히 자르지 않고 오류로 중단', extreme.threw === true,
      'docNo=' + extreme.docNoLen + '자, pages=' + extreme.pages);
    ok('(보완 10) 오류 코드 HEADER_TOO_LONG', extreme.code === 'HEADER_TOO_LONG', extreme.code);
    ok('(보완 10) 오류 메시지가 원인·조치를 사용자 말로 안내',
      /A4 한 쪽에 담을 수 없습니다/.test(extreme.msg) && /줄여 주세요/.test(extreme.msg), extreme.msg.slice(0, 120));
    ok('(보완 10) 실패 시 A4 쪽 캔버스를 만들지 않음(메모리 0)', extreme.pagesBorn === 0, 'pagesBorn=' + extreme.pagesBorn);

    /* 편집기에서 실제로 눌렀을 때 — 안내가 화면에 뜨고, 숨은 인쇄 버튼을 가리키지 않는다 */
    const ui = await page.evaluate(async () => {
      document.getElementById('fTaskName').value =
        Array.from({ length: 120 }, (_, i) => '원료 이송 컨베이어 하부 청소 및 방호 덮개 복원 상태 확인 작업 ' + (i + 1)).join(' ');
      JSA.debugApplyResult({ summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: '짧은 행', hazard: '전도', measure: '정리', evidence: '' }] }] }, { model: 'test' }, 'simple');
      document.getElementById('chkReviewed2').click();
      document.getElementById('outClose').click();
      await new Promise((r) => setTimeout(r, 200));
      document.getElementById('btnPdf').click();
      await new Promise((r) => setTimeout(r, 2500));
      return {
        status: document.getElementById('outStatus').textContent,
        cls: document.getElementById('outStatus').className,
        panelHidden: document.getElementById('outPanel').classList.contains('hidden'),
        printHidden: document.getElementById('outPrint').classList.contains('hidden'),
        busy: document.getElementById('btnPdf').getAttribute('aria-busy'),
        toast: document.getElementById('toast').textContent
      };
    });
    ok('(보완 10) 편집기에서 극단 길이 → 빨간 상태줄로 이유 안내',
      /만들지 못했습니다/.test(ui.status) && /rose/.test(ui.cls), ui.status.slice(0, 80));
    ok('(보완 10) 이때 안내가 숨은 인쇄 버튼을 가리키지 않음',
      !(ui.panelHidden === false && ui.printHidden === false) && !/인쇄 창 열기/.test(ui.status),
      JSON.stringify({ panel: ui.panelHidden, print: ui.printHidden }) + ' ' + ui.status.slice(-70));
    ok('(보완 10) 길이를 줄이라는 조치 안내 포함', /줄이|줄여/.test(ui.status), ui.status.slice(0, 100));
    ok('(보완 10) 실패 후 버튼 잠금 해제', ui.busy === null, String(ui.busy));
    ok('(보완 10) 콘솔 오류 없음(의도된 PDF 실패 제외)',
      errs.filter((e) => !/PDF 생성 실패/.test(e)).length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 15) (보완 2) 승인 띠 = 출력 대상 문서의 상태 (PDF = 인쇄본) ---------- */
  if (G(15)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1600);

    /* 검토완료 문서 A, 승인완료 문서 B 를 저장 목록에 넣는다 */
    const seeded = await page.evaluate(async (fix) => {
      const wf = (reviewedBy, reviewedAt, approvedBy, approvedAt) => {
        const w = { reviewed: { by: reviewedBy, at: reviewedAt } };
        if (approvedBy) w.approved = { by: approvedBy, at: approvedAt };
        return w;
      };
      const rec = (id, status, docNo, taskName, workflow) => ({
        id, origin: 'local', status, detailLevel: 'detailed', workflow,
        updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
        meta: {
          date: '2026-12-11', docNo, rev: 0, site: '테스트현장', process: '제2 원료이송',
          taskName, taskSummary: fix.summary, dept: '생산2팀', owner: '김현장', crew: '2명', permit: '일반작업',
          ppe: fix.ppe.join(', '), tools: fix.tools.join(', ')
        },
        flow: fix.flow,
        items: fix.phases.reduce((a, p) => a.concat(p.rows.map((r) => Object.assign({ phase: p.phase }, r))), []),
        media: []
      });
      localStorage.setItem('hse.jsa.docs.v1', JSON.stringify([
        rec('stamp-A', 'reviewed', 'HSE-JSA-2026-201', '검토완료 문서 A',
          wf('김검토', '2026-12-11T09:30:00+09:00', '', '')),
        rec('stamp-B', 'approved', 'HSE-JSA-2026-202', '승인완료 문서 B',
          wf('김검토', '2026-12-11T09:30:00+09:00', '박승인', '2026-12-12T14:22:00+09:00'))
      ]));
      await JSA.p45.reload();
      return { a: JSA.p45.openById('stamp-A'), b: !!document.querySelector('[data-act="pdf"][data-id="stamp-B"]') };
    }, FIX);
    ok('(보완 2) 준비: 문서 A(검토완료) 열기 + 문서 B(승인완료) 카드', seeded.a === true && seeded.b === true,
      JSON.stringify(seeded));

    /* 상태 A 로 PDF 생성 — fillText 로 그려진 글자를 모은다 */
    await page.waitForTimeout(400);
    const pdfA = await page.evaluate(() => new Promise((resolve) => {
      const lines = [];
      const origFT = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (t) {
        lines.push(String(t));
        return origFT.apply(this, arguments);
      };
      const origDU = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function () {
        if (this.width > 500 && this.height > 700) CanvasRenderingContext2D.prototype.fillText = origFT;
        return origDU.apply(this, arguments);
      };
      document.getElementById('btnPdf').click();
      setTimeout(() => { CanvasRenderingContext2D.prototype.fillText = origFT; resolve(lines.join(' ')); }, 6000);
    }));
    const normA = pdfA.replace(/\s+/g, '');
    ok('(보완 2) PDF 승인 띠: A 문서의 상태(검토완료)·승인자(김검토) 표시',
      /승인상태/.test(normA) && /검토완료/.test(normA) && /김검토/.test(normA), pdfA.slice(0, 90));
    ok('(보완 2) PDF 승인 띠에 다른 문서 B 의 승인자(박승인)가 섞이지 않음', !/박승인/.test(normA), 'has박승인=' + /박승인/.test(normA));

    /* 편집기를 다른 문서(B)로 바꾼 뒤 패널의 「인쇄 창 열기」 — 인쇄본은 여전히 A */
    const printA = await page.evaluate(() => {
      JSA.p45.openById('stamp-B');
      window.print = function () {};
      document.getElementById('outPrint').click();
      const stamp = document.querySelector('#printRoot .jsa-stamp');
      const html = document.getElementById('printRoot').innerHTML;
      return {
        stampText: stamp ? stamp.textContent.replace(/\s+/g, ' ').trim() : '',
        stampCount: document.querySelectorAll('#printRoot [data-p45stamp]').length,
        hasA: html.includes('검토완료 문서 A'), hasB: html.includes('승인완료 문서 B')
      };
    });
    const printNorm = (printA.stampText || '').replace(/\s+/g, '');
    ok('(보완 2) 인쇄본 승인 띠: 패널 문서 A 의 상태·승인자 그대로',
      /검토완료/.test(printNorm) && /김검토/.test(printNorm) && !/박승인/.test(printNorm),
      printA.stampText);
    ok('(보완 2) 인쇄본에 승인 띠가 한 번만 들어감(p45 중복 삽입 없음)', printA.stampCount === 1, 'count=' + printA.stampCount);
    ok('(보완 2) 인쇄본 본문도 문서 A', printA.hasA === true && printA.hasB === false,
      JSON.stringify({ hasA: printA.hasA, hasB: printA.hasB }));
    const expectStamp = '승인상태검토완료김검토·2026-12-1109:30';
    ok('(보완 2) PDF 와 인쇄본의 승인 띠 글자가 동일(순서·표기)',
      normA.indexOf(expectStamp) >= 0 && printNorm === expectStamp,
      'pdf=' + normA.slice(normA.indexOf('승인상태'), normA.indexOf('승인상태') + 40) + ' / print=' + printNorm);

    /* 편집기에 A 가 열린 상태에서 목록의 B 카드 → PDF 는 B 의 상태를 쓴다 */
    const pdfB = await page.evaluate(() => new Promise((resolve) => {
      JSA.p45.openById('stamp-A');
      const lines = [];
      const origFT = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (t) {
        lines.push(String(t));
        return origFT.apply(this, arguments);
      };
      const origDU = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function () {
        if (this.width > 500 && this.height > 700) CanvasRenderingContext2D.prototype.fillText = origFT;
        return origDU.apply(this, arguments);
      };
      document.querySelector('[data-act="pdf"][data-id="stamp-B"]').click();
      setTimeout(() => { CanvasRenderingContext2D.prototype.fillText = origFT; resolve(lines.join(' ')); }, 6000);
    }));
    const normB = pdfB.replace(/\s+/g, '');
    ok('(보완 2) 목록 B 카드 PDF: B 의 상태(승인완료)·승인자(박승인)·일시 표시',
      /승인완료/.test(normB) && /박승인/.test(normB) && /2026-12-1214:22/.test(normB), pdfB.slice(0, 100));
    ok('(보완 2) 목록 B 카드 PDF 에 편집 중이던 A 의 승인자(김검토)가 섞이지 않음', !/김검토/.test(normB),
      'has김검토=' + /김검토/.test(normB));

    /* 저장 전(새 초안) 문서는 「미승인 초안」 — 이전에 열었던 저장 문서 상태가 남지 않는다 */
    const draftStamp = await page.evaluate(() => new Promise((resolve) => {
      JSA.p45.openById('stamp-B');
      JSA.state.current = null;                    /* 저장하지 않은 새 초안으로 만든다 */
      window.print = function () {};
      const done = () => {
        document.getElementById('outPrint').click();
        const stamp = document.querySelector('#printRoot .jsa-stamp');
        resolve(stamp ? stamp.textContent.replace(/\s+/g, ' ').trim() : '(없음)');
      };
      const ob = window.JSAPdf.buildAsync;
      window.JSAPdf.buildAsync = function (model, opts) {
        const p = ob(model, opts);
        return p.then(function (r) { setTimeout(done, 150); return r; });
      };
      document.getElementById('btnPdf').click();
      setTimeout(function () { window.JSAPdf.buildAsync = ob; }, 8000);
    }));
    ok('(보완 2) 저장 전 초안은 「미승인 초안」으로 표시', /미승인 초안/.test(draftStamp), draftStamp);

    ok('(보완 2) 콘솔 오류 없음', errs.filter((e) => !/PDF 생성 실패/.test(e)).length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 16) (보완 11) Excel 도 PDF 와 똑같은 공유 결과 규칙 ---------- */
  if (G(16)) {
    const { page, ctx, errs } = await newPage(browser, BASE, true);
    await page.evaluate(() => {
      window.__shared = null;
      Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
      Object.defineProperty(navigator, 'share', {
        value: (data) => new Promise((resolve) => {
          const f = data.files && data.files[0];
          window.__shared = { name: f && f.name, type: f && f.type, size: f && f.size };
          resolve();
        }),
        configurable: true
      });
      document.getElementById('chkReviewed2').click();
    });
    const dlS = page.waitForEvent('download', { timeout: 40000 }).catch(() => null);
    await page.evaluate(() => document.getElementById('btnXlsx').click());
    const dS = await dlS;
    await page.waitForTimeout(1200);
    const sState = await page.evaluate(() => ({
      shared: window.__shared,
      toast: document.getElementById('toast').textContent
    }));
    ok('(보완 11) Excel: 공유 시트로 파일 전달', !!sState.shared && /spreadsheet/.test(sState.shared.type || '') && sState.shared.size > 3000,
      JSON.stringify(sState.shared));
    ok('(보완 11) Excel: 공유 성공 시 자동 다운로드 없음', dS === null, dS ? dS.suggestedFilename() : 'no download');
    ok('(보완 11) Excel: 공유 성공 안내(Excel 앱·파일에 저장)', /Excel 앱|파일에 저장/.test(sState.toast), sState.toast);

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'share', {
        value: () => Promise.reject(Object.assign(new Error('cancel'), { name: 'AbortError' })),
        configurable: true
      });
    });
    const downloads = [];
    page.on('download', (x) => downloads.push(x.suggestedFilename()));
    await page.evaluate(() => document.getElementById('btnXlsx').click());
    await page.waitForTimeout(2500);
    const cState = await page.evaluate(() => ({
      status: document.getElementById('outStatus').textContent,
      saveHidden: document.getElementById('outSave').classList.contains('hidden'),
      panelHidden: document.getElementById('outPanel').classList.contains('hidden')
    }));
    ok('(보완 11) Excel: 공유 취소(AbortError) 시 자동 다운로드 0건', downloads.length === 0, JSON.stringify(downloads));
    ok('(보완 11) Excel: 취소 안내 + 「⬇ 다운로드」 유지',
      /취소/.test(cState.status) && !cState.saveHidden && !cState.panelHidden, cState.status);

    const px = await page.evaluate(() => {
      window.__printed = 0;
      window.print = function () { window.__printed++; };
      document.getElementById('outPrint').click();
      return { printed: window.__printed, len: document.getElementById('printRoot').innerHTML.length };
    });
    ok('(보완 11) Excel 패널에서는 인쇄 창을 열지 않음', px.printed === 0 && px.len === 0,
      JSON.stringify({ printed: px.printed, len: px.len }));

    const dlM = page.waitForEvent('download', { timeout: 12000 }).catch(() => null);
    await page.evaluate(() => document.getElementById('outSave').click());
    const dM = await dlM;
    ok('(보완 11) Excel: 수동 「⬇ 다운로드」는 동작', !!dM, dM ? dM.suggestedFilename() : 'no download');
    ok('(보완 11) Excel 공유: 콘솔 오류 없음', errs.filter((e) => !/budget/.test(e)).length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 17) (보완 12) A4 배율 1.5 — 픽셀·피크 메모리 ---------- */
  if (G(17)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1500);

    const mem = await page.evaluate(async () => {
      const sent = (n, mark) => Array.from({ length: n }, (_, i) =>
        '원료 이송 컨베이어(CV-201) 하부의 분진과 잔여물을 삽과 브러시로 제거하고 방호 덮개 복원 상태를 확인하는 세부 작업 ' + (i + 1) + '.').join(' ') + ' ' + mark;
      const model = {
        meta: { date: '2026-12-12', docNo: 'HSE-JSA-2026-099', rev: '0' },
        taskName: '피크 메모리 시험',
        items: [{ no: '1.', label: '공정', value: '제2 원료이송', labelCols: [0, 2], valCols: [3, 11], span: 2 }],
        phases: [{ phase: '1. 작업전', rows: [
          { task: sent(40, 'A'), hazard: sent(30, 'B'), measure: sent(30, 'C'), evidence: '' },
          { task: '짧은 행', hazard: '전도', measure: '정리', evidence: '' }
        ] }],
        stamp: null
      };

      const made = [];
      const origCreate = document.createElement.bind(document);
      document.createElement = function (tag) {
        const el = origCreate(tag);
        if (String(tag).toLowerCase() === 'canvas') made.push(el);
        return el;
      };
      let peakPx = 0, peakAlive = 0;
      /* 인코딩 직전(=그 쪽 캔버스가 살아 있는 순간)의 픽셀 합을 그 쪽의 피크로 잡는다.
         표본 타이머는 행 수가 적은 문서에서 한 번도 돌지 않을 수 있어 보조로만 쓴다. */
      const origDU = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function () {
        const live = made.filter((c) => c.width > 500 && c.height > 700);
        const px = live.reduce((a, c) => a + c.width * c.height, 0);
        if (px > peakPx) { peakPx = px; peakAlive = live.length; }
        return origDU.apply(this, arguments);
      };
      const iv = setInterval(() => {
        const live = made.filter((c) => c.width > 500 && c.height > 700);
        const px = live.reduce((a, c) => a + c.width * c.height, 0);
        if (px > peakPx) { peakPx = px; peakAlive = live.length; }
      }, 2);

      const t0 = performance.now();
      let res = null, err = null;
      try { res = await JSAPdf.buildAsync(model, { fileName: 'mem.pdf', timeoutMs: 40000 }); }
      catch (e) { err = String((e && e.message) || e); }
      const ms = Math.round(performance.now() - t0);
      clearInterval(iv);
      HTMLCanvasElement.prototype.toDataURL = origDU;
      document.createElement = origCreate;

      const cs = JSAPdf.canvases(model, {});
      const dims = cs.map((c) => c.width + 'x' + c.height);
      cs.forEach((c) => { c.width = 0; c.height = 0; });

      return {
        err, ms, pages: res ? res.pages : 0, scale: res ? res.scale : null,
        size: res ? res.blob.size : 0,
        peakPx, peakMB: +(peakPx * 4 / 1048576).toFixed(2), peakAlive,
        dims: dims.slice(0, 3), made: made.length
      };
    });

    ok('(보완 12) 기본 배율 1.5 (2.0 아님)', mem.scale === 1.5, String(mem.scale));
    ok('(보완 12) 쪽 캔버스 893×1263px (A4 1.5배)', mem.dims.length > 0 && mem.dims.every((d) => d === '893x1263'),
      JSON.stringify(mem.dims));
    ok('(보완 12) 한 쪽 캔버스만 살아 있음(피크 1장 이하)', mem.peakAlive <= 1, 'alive=' + mem.peakAlive + ' peakMB=' + mem.peakMB);
    ok('(보완 12) 피크 캔버스 메모리 8.7MB 이하/쪽', mem.peakMB > 0 && mem.peakMB <= 8.7, mem.peakMB + 'MB');
    ok('(보완 12) 배율 1.5 에서도 2쪽 이상 분할·생성 정상', mem.err === null && mem.pages >= 2,
      (mem.err || mem.pages + '쪽') + ' / ' + mem.size + 'B ' + mem.ms + 'ms');
    await ctx.close();
  }
  /* ---------- 18) (보완 13) 시간 초과 때 생성기 실제 취소 & 즉시 재시도 비중첩 ---------- */
  if (G(18)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1500);

    const out = await page.evaluate(async () => {
      const mk = (tag, n) => ({
        meta: { date: '2026-12-12', docNo: 'C-' + tag, rev: '0' },
        taskName: '취소 시험 ' + tag,
        items: [{ no: '1.', label: '공정', value: '제2 원료이송', span: 2 }],
        phases: [{
          phase: '1. 작업전',
          rows: Array.from({ length: n }, (_, i) => ({
            task: '취소 시험 작업 ' + (i + 1) + ' — 컨베이어 하부 분진 청소',
            hazard: '회전부 끼임', measure: 'LOTO 후 청소', evidence: ''
          }))
        }],
        stamp: null
      });

      const made = [];
      const origCreate = document.createElement.bind(document);
      document.createElement = function (tag) {
        const el = origCreate(tag);
        if (String(tag).toLowerCase() === 'canvas') made.push(el);
        return el;
      };
      const live = () => made.filter((c) => c.width > 500 && c.height > 700).length;
      let peak = 0;
      const iv = setInterval(() => { const n = live(); if (n > peak) peak = n; }, 2);

      let draws = 0, encodes = 0;
      const origFT = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function () { draws++; return origFT.apply(this, arguments); };
      const origDU = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function () { encodes++; return origDU.apply(this, arguments); };

      /* ① 진행 중에 새 요청 → 앞 작업은 실제로 취소된다(두 루프 비중첩) */
      let cancelMsg = '';
      const pA = JSAPdf.buildAsync(mk('A', 30), { scale: 1, timeoutMs: 5000 })
        .then(() => 'resolved', (e) => { cancelMsg = String((e && e.message) || e); return 'rejected'; });
      const pB = JSAPdf.buildAsync(mk('B', 4), { scale: 1 });
      const rA = await pA;
      const rB = await pB;
      const superseded = {
        first: rA, cancelMsg: cancelMsg,
        second: rB.pages, secondSize: rB.blob.size,
        alive: live(), job: JSAPdf.jobState()
      };

      /* ② 시간 초과 → 중단·알림. 그 뒤로는 그리기·인코딩이 더 일어나지 않는다 */
      let timeoutMsg = '';
      const rT = await JSAPdf.buildAsync(mk('T', 15), { scale: 1, timeoutMs: 1 })
        .then(() => 'resolved', (e) => { timeoutMsg = String((e && e.message) || e); return 'rejected'; });
      const atReject = { draws: draws, encodes: encodes, alive: live(), active: JSAPdf.jobState().active };
      await new Promise((r) => setTimeout(r, 700));
      const later = { draws: draws, encodes: encodes, alive: live(), active: JSAPdf.jobState().active };

      /* ③ 시간 초과 직후 재시도 — 이전 루프와 겹치지 않고 끝까지 만든다 */
      const retry = await JSAPdf.buildAsync(mk('R', 4), { scale: 1, fileName: 'retry.pdf' });
      const afterRetry = { pages: retry.pages, size: retry.blob.size, alive: live(), active: JSAPdf.jobState().active };

      clearInterval(iv);
      CanvasRenderingContext2D.prototype.fillText = origFT;
      HTMLCanvasElement.prototype.toDataURL = origDU;
      document.createElement = origCreate;
      return { superseded, rT, timeoutMsg, atReject, later, afterRetry, peak, made: made.length };
    });

    ok('(보완 13) 진행 중 새 요청 → 이전 생성이 취소로 끝남(두 루프 비중첩)',
      out.superseded.first === 'rejected' && /취소/.test(out.superseded.cancelMsg),
      out.superseded.first + ' / ' + out.superseded.cancelMsg);
    ok('(보완 13) 취소된 작업 뒤 새 요청은 정상 생성',
      out.superseded.second >= 1 && out.superseded.secondSize > 20000,
      out.superseded.second + '쪽 / ' + out.superseded.secondSize + 'B');
    ok('(보완 13) 생성 중 살아 있는 A4 쪽 캔버스 최대 1장(두 작업 겹침 없음)',
      out.peak <= 1 && out.superseded.alive === 0, 'peak=' + out.peak + ' alive=' + out.superseded.alive);
    ok('(보완 13) 활성 작업 1개(취소 후 active=false)', out.superseded.job.active === false,
      JSON.stringify(out.superseded.job));

    ok('(보완 13) 시간 초과 → 중단하고 알림', out.rT === 'rejected' && /끝나지 않았습니다/.test(out.timeoutMsg),
      out.timeoutMsg);
    ok('(보완 13) 시간 초과 직후 쪽 캔버스 0장(width/height=0 해제)', out.atReject.alive === 0,
      'alive=' + out.atReject.alive);
    ok('(보완 13) 시간 초과 뒤 생성 루프가 더 그리지 않음(실제 취소)',
      out.later.draws === out.atReject.draws && out.later.encodes === out.atReject.encodes,
      'draws ' + out.atReject.draws + '→' + out.later.draws + ' / encodes ' + out.atReject.encodes + '→' + out.later.encodes);
    ok('(보완 13) 시간 초과 0.7초 뒤에도 캔버스·활성 작업이 남지 않음',
      out.later.alive === 0 && out.later.active === false, 'alive=' + out.later.alive + ' active=' + out.later.active);
    ok('(보완 13) 직후 재시도는 정상 완료',
      out.afterRetry.pages >= 1 && out.afterRetry.size > 20000 && out.afterRetry.active === false,
      out.afterRetry.pages + '쪽 / ' + out.afterRetry.size + 'B');
    ok('(보완 13) 모든 작업 뒤 남은 쪽 캔버스 0장', out.afterRetry.alive === 0, 'alive=' + out.afterRetry.alive);
    ok('(보완 13) 콘솔 오류 없음(의도된 취소·시간 초과 제외)',
      errs.filter((e) => !/PDF 생성 실패|취소/.test(e)).length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 19) (보완 14) 동기 build/canvases/인코딩 오류 finally 해제 + keepCanvases 정상 PDF ---------- */
  if (G(19)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1500);

    const out = await page.evaluate(async () => {
      const good = () => ({
        meta: { date: '2026-12-12', docNo: 'K-1', rev: '0' },
        taskName: '보통 작업',
        items: [{ no: '1.', label: '공정', value: '제2 원료이송', span: 2 }],
        phases: [{
          phase: '1. 작업전',
          rows: [
            { task: '방호 덮개 해체 상태 확인', hazard: '회전부 끼임', measure: 'LOTO 적용', evidence: '' },
            { task: '롤러 주변 청소', hazard: '분진 흡입', measure: '방진마스크', evidence: '' }
          ]
        }],
        stamp: { label: '검토완료', by: '김검토', at: '2026-12-11 09:30' }
      });
      const bad = () => ({
        meta: { date: '2026-12-12', docNo: Array.from({ length: 400 }, (_, i) => 'X-' + i).join(''), rev: '0' },
        taskName: Array.from({ length: 120 }, (_, i) => '아주 긴 작업명 ' + i).join(' '),
        items: [{ no: '1.', label: '공정', value: '제2', span: 2 }],
        phases: [{ phase: '1. 작업전', rows: [{ task: '짧은 행', hazard: '전도', measure: '정리', evidence: '' }] }],
        stamp: null
      });

      const made = [];
      const origCreate = document.createElement.bind(document);
      document.createElement = function (tag) {
        const el = origCreate(tag);
        if (String(tag).toLowerCase() === 'canvas') made.push(el);
        return el;
      };
      const live = () => made.filter((c) => c.width > 500 && c.height > 700).length;

      let e1 = '', e2 = '', e3 = '', e4 = '';
      try { JSAPdf.build(bad(), { scale: 1 }); } catch (e) { e1 = (e && e.code) || String(e); }
      const afterBuild = live();
      try { JSAPdf.canvases(bad(), { scale: 1 }); } catch (e) { e2 = (e && e.code) || String(e); }
      const afterCanvases = live();

      /* 인코딩(toDataURL) 오류 — 동기·비동기 모두 캔버스를 남기지 않는다 */
      const origDU = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function () { throw new Error('encode fail'); };
      try { JSAPdf.build(good(), { scale: 1 }); } catch (e) { e3 = String((e && e.message) || e); }
      const afterEncSync = live();
      try { await JSAPdf.buildAsync(good(), { scale: 1 }); } catch (e) { e4 = String((e && e.message) || e); }
      HTMLCanvasElement.prototype.toDataURL = origDU;
      const afterEncAsync = live();

      /* keepCanvases — 빈 0쪽 PDF 가 아니라 실제 쪽 수만큼의 PDF + 캔버스 */
      const keep = JSAPdf.build(good(), { scale: 1, keepCanvases: true });
      const dec = new TextDecoder('latin1');
      const countOf = (bytes) => {
        const m = /\/Count\s+(\d+)/.exec(dec.decode(bytes));
        return m ? Number(m[1]) : -1;
      };
      const keepSync = {
        pages: keep.pages, count: countOf(keep.bytes), canvases: keep.canvases.filter(Boolean).length,
        size: keep.blob.size, alive: live()
      };
      const keepA = await JSAPdf.buildAsync(good(), { scale: 1, keepCanvases: true });
      const keepAsync = {
        pages: keepA.pages, count: countOf(keepA.bytes), canvases: keepA.canvases.filter(Boolean).length,
        size: keepA.blob.size
      };
      keep.canvases.concat(keepA.canvases).forEach((c) => { if (c) { c.width = 0; c.height = 0; } });
      document.createElement = origCreate;
      return { e1, afterBuild, e2, afterCanvases, e3, afterEncSync, e4, afterEncAsync, keepSync, keepAsync, aliveEnd: live() };
    });

    ok('(보완 14) 동기 build 오류(머리글 초과) 시 쪽 캔버스 0장',
      out.e1 === 'HEADER_TOO_LONG' && out.afterBuild === 0, out.e1 + ' / alive=' + out.afterBuild);
    ok('(보완 14) canvases() 오류 시에도 쪽 캔버스 0장',
      out.e2 === 'HEADER_TOO_LONG' && out.afterCanvases === 0, out.e2 + ' / alive=' + out.afterCanvases);
    ok('(보완 14) 인코딩 오류(동기 build) 시 쪽 캔버스 0장',
      /encode fail/.test(out.e3) && out.afterEncSync === 0, out.e3 + ' / alive=' + out.afterEncSync);
    ok('(보완 14) 인코딩 오류(비동기 buildAsync) 시 쪽 캔버스 0장',
      /encode fail/.test(out.e4) && out.afterEncAsync === 0, out.e4 + ' / alive=' + out.afterEncAsync);
    ok('(보완 14) keepCanvases — 0쪽 빈 PDF 가 아니라 실제 쪽 수 PDF',
      out.keepSync.pages >= 1 && out.keepSync.count === out.keepSync.pages && out.keepSync.size > 20000,
      JSON.stringify(out.keepSync));
    ok('(보완 14) keepCanvases — 쪽 캔버스도 함께 반환',
      out.keepSync.canvases === out.keepSync.pages && out.keepSync.alive === out.keepSync.pages,
      'canvases=' + out.keepSync.canvases + ' alive=' + out.keepSync.alive);
    ok('(보완 14) 비동기 keepCanvases 도 같은 결과',
      out.keepAsync.pages === out.keepSync.pages && out.keepAsync.count === out.keepAsync.pages &&
      out.keepAsync.canvases === out.keepAsync.pages, JSON.stringify(out.keepAsync));
    ok('(보완 14) 테스트가 넘겨받은 캔버스를 비우면 남은 쪽 캔버스 0장', out.aliveEnd === 0, 'alive=' + out.aliveEnd);
    ok('(보완 14) 콘솔 오류 없음(의도된 PDF 실패 제외)',
      errs.filter((e) => !/PDF 생성 실패/.test(e)).length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 20) (보완 15) 새 사진·영상 분석 결과 적용 시 이전 문서 상태·승인자 초기화 ---------- */
  if (G(20)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1600);

    const out = await page.evaluate(async (fix) => {
      const seed = (rec) => {
        localStorage.setItem('hse.jsa.docs.v1', JSON.stringify([rec]));
      };
      const mkRec = (id, status, docNo, taskName, workflow) => ({
        id, origin: 'local', status, detailLevel: 'detailed', workflow,
        updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
        meta: {
          date: '2026-12-12', docNo, rev: 0, site: '테스트현장', process: '제2 원료이송',
          taskName, taskSummary: fix.summary, dept: '생산2팀', owner: '김현장', crew: '2명', permit: '일반작업',
          ppe: fix.ppe.join(', '), tools: fix.tools.join(', ')
        },
        flow: fix.flow,
        items: fix.phases.reduce((a, p) => a.concat(p.rows.map((r) => Object.assign({ phase: p.phase }, r))), []),
        media: []
      });
      const stampText = () => {
        const el = document.querySelector('#previewInner [data-p45stamp]');
        return el ? el.textContent.replace(/\s+/g, '') : '';
      };

      seed(mkRec('ap-1', 'approved', 'HSE-JSA-2026-301', '승인된 문서 A',
        { reviewed: { by: '김검토', at: '2026-12-11T09:30:00+09:00' }, approved: { by: '박승인', at: '2026-12-12T14:22:00+09:00' } }));
      await JSA.p45.reload();
      const opened = JSA.p45.openById('ap-1');
      await new Promise((r) => setTimeout(r, 350));
      const before = { current: JSA.state.current && JSA.state.current.id, stamp: stampText() };

      /* 새 사진 분석 결과 적용 — 이전 문서의 승인 표시를 상속하면 안 된다 */
      JSA.debugApplyResult({
        summary: '새 사진에서 확인한 작업',
        flow: ['작업 전 확인', '청소', '정리'],
        phases: [{ phase: '1. 작업전', rows: [{ task: '새 작업', hazard: '새 위험', measure: '새 대책', evidence: '' }] }]
      }, { model: 'test' }, 'simple');
      await new Promise((r) => setTimeout(r, 600));
      const after = {
        current: JSA.state.current,
        stamp: stampText(),
        bar: (document.getElementById('p45Approval') || {}).textContent.replace(/\s+/g, '') || '',
        reviewed: !!document.getElementById('chkReviewed').checked,
        saveChip: (document.getElementById('saveState') || {}).textContent || ''
      };

      /* PDF·인쇄본 승인 띠도 같은 문서(새 초안)를 가리켜야 한다 */
      window.print = function () {};
      document.getElementById('chkReviewed2').click();
      const lines = [];
      const origFT = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (t) { lines.push(String(t)); return origFT.apply(this, arguments); };
      const origDU = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function () {
        if (this.width > 500 && this.height > 700) CanvasRenderingContext2D.prototype.fillText = origFT;
        return origDU.apply(this, arguments);
      };
      document.getElementById('btnPdf').click();
      await new Promise((r) => setTimeout(r, 5000));
      CanvasRenderingContext2D.prototype.fillText = origFT;
      HTMLCanvasElement.prototype.toDataURL = origDU;
      const pdf = lines.join(' ').replace(/\s+/g, '');
      document.getElementById('outPrint').click();
      const pr = document.querySelector('#printRoot .jsa-stamp');
      const print = pr ? pr.textContent.replace(/\s+/g, '') : '';
      return { opened, before, after, pdf, print };
    }, FIX);

    ok('(보완 15) 준비: 승인완료 문서를 열면 승인 띠에 승인자·일시',
      out.opened === true && /승인완료/.test(out.before.stamp) && /박승인/.test(out.before.stamp),
      out.before.stamp);
    ok('(보완 15) 새 분석 결과 적용 후 이전 문서 연결(id)이 비워짐',
      out.after.current === null, JSON.stringify(out.after.current));
    ok('(보완 15) 새 분석 결과의 승인 띠는 「미승인 초안」(이전 승인 상태 상속 없음)',
      out.after.stamp === '승인상태미승인초안', out.after.stamp);
    ok('(보완 15) 이전 문서의 승인자·검토자가 화면에서 사라짐',
      !/박승인/.test(out.after.stamp) && !/김검토/.test(out.after.stamp), out.after.stamp);
    ok('(보완 15) 승인 바도 「저장 전」으로 돌아감 + 검토 완료 체크 해제',
      /저장전/.test(out.after.bar) && out.after.reviewed === false, out.after.bar.slice(0, 60));
    ok('(보완 15) PDF 승인 띠도 「미승인 초안」(이전 승인자 없음)',
      /승인상태미승인초안/.test(out.pdf) && !/박승인/.test(out.pdf) && !/김검토/.test(out.pdf),
      out.pdf.slice(0, 60));
    ok('(보완 15) 인쇄본 승인 띠도 「미승인 초안」',
      out.print === '승인상태미승인초안', out.print);
    ok('(보완 15) 콘솔 오류 없음(의도된 PDF 실패 제외)',
      errs.filter((e) => !/PDF 생성 실패/.test(e)).length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 21) (보완 16) 대시보드 상태 변경·승인 후 수정(dirty)의 즉시 반영 ---------- */
  if (G(21)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1600);

    /* 편집기 → PDF 승인 띠 글자 캐기(1쪽 머리 부분) */
    await page.evaluate(() => {
      window.__pdfStamp = function () {
        return new Promise((resolve) => {
          const lines = [];
          const origFT = CanvasRenderingContext2D.prototype.fillText;
          CanvasRenderingContext2D.prototype.fillText = function (t) { lines.push(String(t)); return origFT.apply(this, arguments); };
          const origDU = HTMLCanvasElement.prototype.toDataURL;
          HTMLCanvasElement.prototype.toDataURL = function () {
            if (this.width > 500 && this.height > 700) CanvasRenderingContext2D.prototype.fillText = origFT;
            return origDU.apply(this, arguments);
          };
          document.getElementById('btnPdf').click();
          setTimeout(() => {
            CanvasRenderingContext2D.prototype.fillText = origFT;
            HTMLCanvasElement.prototype.toDataURL = origDU;
            resolve(lines.join(' ').replace(/\s+/g, ''));
          }, 6000);
        });
      };
      window.print = function () {};
    });

    /* ① 대시보드에서 상태 변경 → 열려 있는 편집기(미리보기·승인 바·PDF)가 즉시 따라감 */
    const dash = await page.evaluate(async (fix) => {
      const rec = {
        id: 'ap-2', origin: 'local', status: 'approved', detailLevel: 'detailed',
        workflow: { reviewed: { by: '김검토', at: '2026-12-11T09:30:00+09:00' }, approved: { by: '박승인', at: '2026-12-12T14:22:00+09:00' } },
        updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
        meta: {
          date: '2026-12-12', docNo: 'HSE-JSA-2026-302', rev: 0, site: '테스트현장', process: '제2 원료이송',
          taskName: '대시보드 상태 변경 A', taskSummary: fix.summary, dept: '생산2팀', owner: '김현장', crew: '2명', permit: '일반작업',
          ppe: fix.ppe.join(', '), tools: fix.tools.join(', ')
        },
        flow: fix.flow,
        items: fix.phases.reduce((a, p) => a.concat(p.rows.map((r) => Object.assign({ phase: p.phase }, r))), []),
        media: []
      };
      localStorage.setItem('hse.jsa.docs.v1', JSON.stringify([rec]));
      await JSA.p45.reload();
      JSA.p45.openById('ap-2');
      await new Promise((r) => setTimeout(r, 400));
      const stampText = () => {
        const el = document.querySelector('#previewInner [data-p45stamp]');
        return el ? el.textContent.replace(/\s+/g, '') : '';
      };
      const before = { stamp: stampText(), status: JSA.state.current && JSA.state.current.status };

      await JSAP45.refreshDashboard();
      const btn = document.querySelector('#viewDash [data-dact="reviewed"][data-id="ap-2"]');
      const hasBtn = !!btn;
      if (btn) btn.click();
      await new Promise((r) => setTimeout(r, 900));
      const after = {
        stamp: stampText(),
        status: JSA.state.current && JSA.state.current.status,
        bar: (document.getElementById('p45Approval') || {}).textContent.replace(/\s+/g, '') || ''
      };
      const pdf = await window.__pdfStamp();
      document.getElementById('outPrint').click();
      const pr = document.querySelector('#printRoot .jsa-stamp');
      const print = pr ? pr.textContent.replace(/\s+/g, '') : '';
      return { hasBtn, before, after, pdf, print };
    }, FIX);

    ok('(보완 16) 준비: 승인완료 문서를 열면 띠에 승인자(박승인)',
      /승인완료/.test(dash.before.stamp) && /박승인/.test(dash.before.stamp), dash.before.stamp);
    ok('(보완 16) 대시보드 「검토로 되돌리기」 버튼 존재', dash.hasBtn === true, String(dash.hasBtn));
    ok('(보완 16) 대시보드에서 상태 변경 → 편집기 미리보기 띠가 즉시 검토완료',
      dash.after.status === 'reviewed' && /검토완료/.test(dash.after.stamp) && !/승인완료/.test(dash.after.stamp),
      dash.after.status + ' / ' + dash.after.stamp);
    ok('(보완 16) 대시보드 변경이 상단 승인 바에도 즉시 반영',
      /검토완료/.test(dash.after.bar) && !/승인완료/.test(dash.after.bar), dash.after.bar.slice(0, 80));
    ok('(보완 16) 대시보드 변경이 PDF 승인 띠에도 반영(이전 승인자 없음)',
      /승인상태검토완료/.test(dash.pdf) && !/승인완료/.test(dash.pdf) && !/박승인/.test(dash.pdf), dash.pdf.slice(0, 60));
    ok('(보완 16) 인쇄본 승인 띠도 같은 상태(검토완료)',
      /^승인상태검토완료/.test(dash.print) && !/박승인/.test(dash.print), dash.print);
    ok('(보완 16) PDF·인쇄본 승인 띠 글자 일치', dash.pdf.indexOf(dash.print) >= 0,
      'pdf=' + dash.pdf.slice(0, 50) + ' / print=' + dash.print);

    /* ② 승인완료 문서를 편집기에서 고치면(dirty) 승인완료로 표시하지 않는다 */
    const dirty = await page.evaluate(async (fix) => {
      const rec = {
        id: 'ap-3', origin: 'local', status: 'approved', detailLevel: 'detailed',
        workflow: { reviewed: { by: '김검토', at: '2026-12-11T09:30:00+09:00' }, approved: { by: '박승인', at: '2026-12-12T14:22:00+09:00' } },
        updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
        meta: {
          date: '2026-12-12', docNo: 'HSE-JSA-2026-303', rev: 0, site: '테스트현장', process: '제2 원료이송',
          taskName: '승인 후 수정 B', taskSummary: fix.summary, dept: '생산2팀', owner: '김현장', crew: '2명', permit: '일반작업',
          ppe: fix.ppe.join(', '), tools: fix.tools.join(', ')
        },
        flow: fix.flow,
        items: fix.phases.reduce((a, p) => a.concat(p.rows.map((r) => Object.assign({ phase: p.phase }, r))), []),
        media: []
      };
      localStorage.setItem('hse.jsa.docs.v1', JSON.stringify([rec]));
      await JSA.p45.reload();
      JSA.p45.openById('ap-3');
      await new Promise((r) => setTimeout(r, 400));
      const stampText = () => {
        const el = document.querySelector('#previewInner [data-p45stamp]');
        return el ? el.textContent.replace(/\s+/g, '') : '';
      };
      const before = stampText();

      /* 편집기에서 내용 수정 — 저장하지 않은 상태 */
      const ta = document.querySelector('[data-cell="0:0:task"]');
      ta.value = '현장 조건에 맞춰 고친 작업 내용';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 700));
      const afterEdit = {
        edited: !!JSA.state.edited,
        stamp: stampText(),
        bar: (document.getElementById('p45Approval') || {}).textContent.replace(/\s+/g, '') || ''
      };
      const pdf = await window.__pdfStamp();
      document.getElementById('outPrint').click();
      const pr = document.querySelector('#printRoot .jsa-stamp');
      const print = pr ? pr.textContent.replace(/\s+/g, '') : '';

      /* 저장하면 저장본과 같아지므로 「수정됨」 표기가 사라진다 */
      document.getElementById('btnSave2').click();
      await new Promise((r) => setTimeout(r, 300));
      const rev = document.querySelector('#svModes [data-savemode="revision"]');
      if (rev) rev.click();
      document.getElementById('btnSaveGo').click();
      await new Promise((r) => setTimeout(r, 1500));
      const afterSave = {
        edited: !!JSA.state.edited,
        stamp: stampText(),
        status: JSA.state.current && JSA.state.current.status
      };
      return { before, afterEdit, pdf, print, afterSave };
    }, FIX);

    const EXPECT_EDITED = '승인상태수정됨—재검토/저장필요';
    ok('(보완 16) 준비: 승인완료 문서 띠', /승인완료/.test(dirty.before) && /박승인/.test(dirty.before), dirty.before);
    ok('(보완 16) 승인완료 문서를 수정하면 미리보기 띠가 「수정됨 — 재검토/저장 필요」',
      dirty.afterEdit.edited === true && dirty.afterEdit.stamp === EXPECT_EDITED, dirty.afterEdit.stamp);
    ok('(보완 16) 수정된 미저장 내용을 「승인완료」로 표시하지 않음(승인자도 숨김)',
      !/승인완료/.test(dirty.afterEdit.stamp) && !/박승인/.test(dirty.afterEdit.stamp), dirty.afterEdit.stamp);
    ok('(보완 16) 승인 바도 「수정됨」 칩 + 재검토 안내',
      /수정됨—재검토\/저장필요/.test(dirty.afterEdit.bar) && /저장한뒤다시검토/.test(dirty.afterEdit.bar),
      dirty.afterEdit.bar.slice(0, 90));
    ok('(보완 16) PDF 승인 띠도 「수정됨 — 재검토/저장 필요」(승인완료·승인자 없음)',
      dirty.pdf.indexOf(EXPECT_EDITED) >= 0 && !/승인완료/.test(dirty.pdf) && !/박승인/.test(dirty.pdf),
      dirty.pdf.slice(0, 70));
    ok('(보완 16) 인쇄본 승인 띠도 화면·PDF 와 같은 글자', dirty.print === EXPECT_EDITED, dirty.print);
    ok('(보완 16) 저장하면 dirty 표기가 사라지고 저장된 상태로 돌아감',
      dirty.afterSave.edited === false && !/수정됨/.test(dirty.afterSave.stamp),
      JSON.stringify(dirty.afterSave));
    ok('(보완 16) 콘솔 오류 없음(의도된 PDF 실패 제외)',
      errs.filter((e) => !/PDF 생성失败|PDF 생성 실패/.test(e)).length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 22) (보완 17) 임시저장·미승인 문서의 검토자 표시 규칙 — 화면·PDF·인쇄본 일치 ---------- */
  if (G(22)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1600);

    await page.evaluate(() => {
      window.print = function () {};
      window.__stampAll = async function () {
        const rd = () => {
          const el = document.querySelector('#previewInner [data-p45stamp]');
          return el ? el.textContent.replace(/\s+/g, '') : '';
        };
        const screen = rd();
        /* 초안도 게이트를 열어 출력까지 확인 (클릭 토글로 닫히지 않게 직접 체크) */
        const chk = document.getElementById('chkReviewed');
        chk.checked = true;
        chk.dispatchEvent(new Event('change'));
        const lines = [];
        const origFT = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (t) { lines.push(String(t)); return origFT.apply(this, arguments); };
        const origDU = HTMLCanvasElement.prototype.toDataURL;
        HTMLCanvasElement.prototype.toDataURL = function () {
          if (this.width > 500 && this.height > 700) CanvasRenderingContext2D.prototype.fillText = origFT;
          return origDU.apply(this, arguments);
        };
        document.getElementById('btnPdf').click();
        await new Promise((r) => setTimeout(r, 5000));
        CanvasRenderingContext2D.prototype.fillText = origFT;
        HTMLCanvasElement.prototype.toDataURL = origDU;
        const pdf = lines.join(' ').replace(/\s+/g, '');
        document.getElementById('outPrint').click();
        const pr = document.querySelector('#printRoot .jsa-stamp');
        const print = pr ? pr.textContent.replace(/\s+/g, '') : '';
        const bar = (document.getElementById('p45Approval') || {}).textContent.replace(/\s+/g, '') || '';
        /* 다음 문서를 열 때 다시 잠그지 않도록 체크를 돌려놓는다 */
        document.getElementById('chkReviewed').checked = false;
        document.getElementById('chkReviewed').dispatchEvent(new Event('change'));
        return { screen, pdf, print, bar };
      };
    });

    const out = await page.evaluate(async (fix) => {
      const mkRec = (id, status, docNo, workflow) => ({
        id, origin: 'local', status, detailLevel: 'detailed', workflow,
        updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
        meta: {
          date: '2026-12-12', docNo, rev: 0, site: '테스트현장', process: '제2 원료이송',
          taskName: '표시 규칙 ' + id, taskSummary: fix.summary, dept: '생산2팀', owner: '김현장', crew: '2명', permit: '일반작업',
          ppe: fix.ppe.join(', '), tools: fix.tools.join(', ')
        },
        flow: fix.flow,
        items: fix.phases.reduce((a, p) => a.concat(p.rows.map((r) => Object.assign({ phase: p.phase }, r))), []),
        media: []
      });
      const seed = async (rec) => {
        localStorage.setItem('hse.jsa.docs.v1', JSON.stringify([rec]));
        await JSA.p45.reload();
        JSA.p45.openById(rec.id);
        await new Promise((r) => setTimeout(r, 450));
      };

      /* ① 임시저장 문서에 이전 검토 기록이 남아 있어도 검토자를 붙이지 않는다 */
      await seed(mkRec('dr-1', 'draft', 'HSE-JSA-2026-401',
        { author: { by: '김작성' }, reviewed: { by: '김검토', at: '2026-12-11T09:30:00+09:00' } }));
      const draft = await window.__stampAll();

      /* ② 검토 기록만 있는 승인완료 문서(승인 기록 없음) — 검토자를 승인자 자리에 넣지 않는다 */
      await seed(mkRec('ap-norec', 'approved', 'HSE-JSA-2026-402',
        { author: { by: '김작성' }, reviewed: { by: '김검토', at: '2026-12-11T09:30:00+09:00' } }));
      const approvedNoRec = await window.__stampAll();

      return { draft, approvedNoRec };
    }, FIX);

    ok('(보완 17) 임시저장: 화면 띠에 검토자 없이 상태만',
      out.draft.screen === '승인상태임시저장', out.draft.screen);
    ok('(보완 17) 임시저장: PDF 띠도 검토자 없이 같은 글자',
      out.draft.pdf.indexOf('승인상태임시저장') >= 0 && !new RegExp('김' + '검토').test(out.draft.pdf),
      out.draft.pdf.slice(0, 60));
    ok('(보완 17) 임시저장: 인쇄본 띠도 화면과 100% 일치',
      out.draft.print === out.draft.screen, out.draft.print);
    ok('(보완 17) 임시저장: 승인 바에도 검토자 이름이 올라가지 않음',
      !new RegExp('김' + '검토').test(out.draft.bar), out.draft.bar.slice(0, 90));

    ok('(보완 17) 승인기록 없는 승인완료: 검토자를 승인자로 표시하지 않음(화면)',
      out.approvedNoRec.screen === '승인상태승인완료', out.approvedNoRec.screen);
    ok('(보완 17) 승인기록 없는 승인완료: PDF·인쇄본도 같은 글자',
      out.approvedNoRec.pdf.indexOf('승인상태승인완료') >= 0 &&
      out.approvedNoRec.print === '승인상태승인완료' &&
      !new RegExp('김' + '검토').test(out.approvedNoRec.pdf) && !new RegExp('김' + '검토').test(out.approvedNoRec.print),
      'pdf=' + out.approvedNoRec.pdf.slice(0, 50) + ' print=' + out.approvedNoRec.print);
    ok('(보완 17) 콘솔 오류 없음(의도된 PDF 실패 제외)',
      errs.filter((e) => !/PDF 생성 실패/.test(e)).length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 23) (보완 18) 목록 PDF 실패 → 목록 화면 내 안내·재시도 + 이전 성공 패널 제거 ---------- */
  if (G(23)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1600);

    const prep = await page.evaluate(async (fix) => {
      const rec = {
        id: 'lc-1', origin: 'local', status: 'reviewed', detailLevel: 'detailed',
        workflow: { reviewed: { by: '김검토', at: '2026-12-11T09:30:00+09:00' } },
        updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
        meta: {
          date: '2026-12-12', docNo: 'HSE-JSA-2026-501', rev: 0, site: '테스트현장', process: '제2 원료이송',
          taskName: '목록 출력 실패 시험', taskSummary: fix.summary, dept: '생산2팀', owner: '김현장', crew: '2명', permit: '일반작업',
          ppe: fix.ppe.join(', '), tools: fix.tools.join(', ')
        },
        flow: fix.flow,
        items: fix.phases.reduce((a, p) => a.concat(p.rows.map((r) => Object.assign({ phase: p.phase }, r))), []),
        media: []
      };
      localStorage.setItem('hse.jsa.docs.v1', JSON.stringify([rec]));
      await JSA.p45.reload();
      JSA.p45.setView('history');
      await new Promise((r) => setTimeout(r, 700));
      return { card: !!document.querySelector('#histList [data-act="pdf"][data-id="lc-1"]') };
    }, FIX);

    ok('(보완 18) 준비: 목록 화면과 카드', prep.card === true, String(prep.card));

    /* ① 먼저 성공해 결과 패널(공유·다운로드·인쇄)을 만들어 둔다 */
    const dl = page.waitForEvent('download', { timeout: 25000 }).catch(() => null);
    await page.evaluate(() => document.querySelector('#histList [data-act="pdf"][data-id="lc-1"]').click());
    const d = await dl;
    await page.waitForTimeout(1500);
    const panel1 = await page.evaluate(() => ({
      hidden: document.getElementById('outPanel').classList.contains('hidden'),
      printHidden: document.getElementById('outPrint').classList.contains('hidden')
    }));
    ok('(보완 18) 준비: 목록 성공 PDF → 결과 패널(인쇄 버튼) 노출', d !== null && !panel1.hidden,
      d ? d.suggestedFilename() : 'no download');

    /* ② 생성이 실패하면 → 목록 화면 안에 이유 + 재시도, 이전 패널은 닫힘 */
    const failed = await page.evaluate(() => new Promise((resolve) => {
      window.__origBuildAsync = JSAPdf.buildAsync;
      window.__origBuild = JSAPdf.build;
      JSAPdf.buildAsync = function () { return Promise.reject(new Error('테스트 오류 — 목록 출력 실패')); };
      JSAPdf.build = function () { throw new Error('테스트 오류 — 목록 출력 실패'); };
      document.querySelector('#histList [data-act="pdf"][data-id="lc-1"]').click();
      setTimeout(() => resolve({
        noticeHidden: document.getElementById('histOutNotice').classList.contains('hidden'),
        noticeHtml: document.getElementById('histOutNotice').innerHTML,
        noticeText: document.getElementById('histOutNotice').textContent,
        inHistory: document.getElementById('viewHistory').contains(document.getElementById('histOutNotice')),
        retry: !!document.querySelector('#histOutNotice [data-histretry]'),
        panelHidden: document.getElementById('outPanel').classList.contains('hidden'),
        printHidden: document.getElementById('outPrint').classList.contains('hidden'),
        shareHidden: document.getElementById('outShare').classList.contains('hidden'),
        busy: document.getElementById('btnPdf').getAttribute('aria-busy')
      }), 1800);
    }));

    ok('(보완 18) 목록 PDF 실패 → 목록 화면 안(#viewHistory)에 오류 안내',
      failed.noticeHidden === false && failed.inHistory === true && /만들지 못했습니다/.test(failed.noticeText) &&
      /목록 출력 실패/.test(failed.noticeText), failed.noticeText.slice(0, 90));
    ok('(보완 18) 안내에 바로 누를 수 있는 「다시 시도」 버튼', failed.retry === true, String(failed.retry));
    ok('(보완 18) 이전 성공 패널은 즉시 닫혀 오해하지 않음(공유·다운로드·인쇄 버튼 사라짐)',
      failed.panelHidden === true, 'panel=' + failed.panelHidden);
    ok('(보완 18) 실패 후 버튼 잠금 해제', failed.busy === null, String(failed.busy));

    /* ③ 안내의 「다시 시도」 → 복구되면 실제로 파일이 나오고 안내가 사라진다 */
    const dl2 = page.waitForEvent('download', { timeout: 25000 }).catch(() => null);
    const retried = await page.evaluate(async () => {
      JSAPdf.buildAsync = window.__origBuildAsync;
      JSAPdf.build = window.__origBuild;
      document.querySelector('#histOutNotice [data-histretry]').click();
      await new Promise((r) => setTimeout(r, 2500));
      return {
        noticeHidden: document.getElementById('histOutNotice').classList.contains('hidden'),
        panelHidden: document.getElementById('outPanel').classList.contains('hidden')
      };
    });
    const d2 = await dl2;
    ok('(보완 18) 「다시 시도」 → PDF 재생성·다운로드', d2 !== null, d2 ? d2.suggestedFilename() : 'no download');
    ok('(보완 18) 성공 뒤 안내 제거·결과 패널 표시', retried.noticeHidden === true && retried.panelHidden === false,
      JSON.stringify(retried));
    ok('(보완 18) 콘솔 오류 없음(의도된 PDF 실패 제외)',
      errs.filter((e) => !/PDF 생성 실패|목록 출력 실패/.test(e)).length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ---------- 24) 복수 위험요소·대책 / 구분 칸 병합 / 4번 칸 정렬 / 여러 쪽 분할 ---------- */
  if (G(24)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await page.goto(BASE + '?test=1', { waitUntil: 'load' });
    await page.waitForTimeout(1500);

    /* 한 작업 내용에 위험요소가 1~3쌍인 문서 */
    const MULTI = {
      summary: '복수 위험요소 시험 문서',
      flow: ['1. 준비', '2. 작업', '3. 정리'],
      phases: [
        { phase: '1. 작업전', rows: [
          { task: '작업장소 및 주변 지형 확인',
            hazards: [
              { hazard: '발판 주변 안전난간 미설치로 인한 추락 위험', measure: '개구부 및 개방된 측면에 안전난간 및 방망 설치' },
              { hazard: '지반 침하·경사로 인한 비계 전도 위험', measure: '받침 철판·조절 잭으로 수평 유지' },
              { hazard: '주변 통행 차량과의 접촉 위험', measure: '작업 구역 바리케이드 설치 및 유도자 배치' }
            ], evidence: '입력정보 기반' },
          { task: '개인 보호구 착용 상태 점검',
            hazards: [{ hazard: '보호구 미착용으로 인한 부상 위험', measure: '안전모 및 안전대 체결 상태 사전 점검' }],
            evidence: '입력정보 기반' }
        ] },
        { phase: '2. 작업시', rows: [
          { task: '비계 파이프 인양 및 거치',
            hazards: [
              { hazard: '중량물 낙하로 인한 타격 위험', measure: '2인 1조 작업 수행 및 인양 로프 활용' },
              { hazard: '인양 중 흔들림으로 인한 협착 위험', measure: '유도 로프로 흔들림 억제' }
            ], evidence: '입력정보 기반' }
        ] },
        { phase: '3. 작업종료 후', rows: [
          { task: '잔여 자재 회수 및 정리',
            hazards: [{ hazard: '정리 중 전도 위험', measure: '지정된 보관함으로 이동' }],
            evidence: '입력정보 기반' }
        ] }
      ],
      observed: [], needCheck: [], ppe: ['안전모'], tools: ['클램프']
    };

    const out = await page.evaluate(async (doc) => {
      const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
      set('fDate', '2026-12-15'); set('fDocNo', 'HSE-JSA-2026-777'); set('fRev', '0');
      set('fSite', '본관 3층'); set('fProcess', '배관 보수'); set('fTaskName', '비계 파이프 설치 및 해체 작업');
      set('fPpe', '안전모, 안전대, 안전화'); set('fTools', '비계 파이프, 클램프');
      JSA.debugApplyResult(doc, { model: 'test' }, 'detailed');
      await new Promise((r) => setTimeout(r, 400));

      const res = { ok: true };
      /* ① 기본정보 4번 칸 — 라벨 범위가 다른 항목과 같아야 구분선이 한 줄로 선다 */
      const model = JSA.debugPrintModel(true);
      const item4 = (model.items || []).find((it) => String(it.no) === '4.');
      res.item4 = item4 ? { label: item4.labelCols, val: item4.valCols } : null;
      res.itemLabelsAllSame = (model.items || []).every((it) =>
        it.labelCols[0] === 0 && it.labelCols[1] === 2 && it.valCols[0] === 3 && it.valCols[1] === 11);

      /* ② 화면 미리보기 — 라벨 칸 오른쪽 끝(세로 구분선)이 6항목 모두 같은 x */
      const tables = Array.from(document.querySelectorAll('#previewInner table.jsa-sheet'));
      const head = tables.find((t) => !t.classList.contains('jsa-analysis'));
      const app = tables.find((t) => t.classList.contains('jsa-analysis'));
      const hb = head.getBoundingClientRect();
      res.labelRights = Array.from(head.querySelectorAll('td.item-label')).map((td) =>
        Math.round((td.getBoundingClientRect().right - hb.left) * 10) / 10);

      /* ③ 구분·작업 내용 칸의 rowspan 이 위험요소 쌍 수와 맞는지 */
      const phases = Array.from(app.querySelectorAll('tbody td.phase'));
      res.phaseSpan = phases.map((td) => ({ t: td.textContent.trim(), span: Number(td.getAttribute('rowspan')) }));
      res.taskSpans = Array.from(app.querySelectorAll('tbody td[data-col="task"]')).map((td) => Number(td.getAttribute('rowspan')));
      res.tbodyRows = app.querySelectorAll('tbody tr').length;
      res.hazardCells = app.querySelectorAll('tbody td[data-col="hazard"]').length;
      res.measureCells = app.querySelectorAll('tbody td[data-col="measure"]').length;

      /* ④ 인쇄본(rowspan 없음) — 이어지는 칸은 phase-cont/task-cont 로 윗선만 지운다 */
      const printHtml = JSA.formHtml(JSA.currentDoc(), { withEvidence: true, noRowspan: true });
      /* 기본정보 머리글 표에는 원래 rowspan 이 있다 — 분석표 부분만 본다 */
      const analysisOnly = printHtml.slice(printHtml.indexOf('jsa-analysis'));
      res.printHasRowspan = /rowspan=/.test(analysisOnly);
      res.printHasCont = /phase-cont/.test(analysisOnly) && /task-cont/.test(analysisOnly);
      res.previewHasRowspan = /rowspan="/.test(app.outerHTML);

      /* ⑤ PDF — 병합 칸 안쪽에 가로선이 없는지(칸 경계 수로 확인) */
      const segs = [];
      const P = CanvasRenderingContext2D.prototype;
      const oBegin = P.beginPath, oMove = P.moveTo, oLine = P.lineTo, oStroke = P.stroke;
      let pts = [];
      P.beginPath = function () { pts = []; return oBegin.apply(this, arguments); };
      P.moveTo = function (x, y) { pts.push(['m', x, y]); return oMove.apply(this, arguments); };
      P.lineTo = function (x, y) { pts.push(['l', x, y]); return oLine.apply(this, arguments); };
      P.stroke = function () {
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], b = pts[i];
          if (a[0] === 'm' && b[0] === 'l') segs.push([a[1], a[2], b[1], b[2]]);
        }
        return oStroke.apply(this, arguments);
      };
      const texts = [];
      const oFill = P.fillText;
      P.fillText = function (t) { texts.push(String(t)); return oFill.apply(this, arguments); };
      let built = null, buildErr = null;
      try { built = JSAPdf.build(model, {}); } catch (e) { buildErr = String((e && e.message) || e); }
      P.beginPath = oBegin; P.moveTo = oMove; P.lineTo = oLine; P.stroke = oStroke; P.fillText = oFill;

      res.buildErr = buildErr;
      res.pages = built ? built.pages : 0;
      /* A4 12열 경계(pt) — js/jsa-pdf.js COLS 와 같은 비율 */
      const COL = [12, 77, 77, 83, 83, 84, 97, 97, 97, 44, 190, 173];
      const TOT = COL.reduce((a, b) => a + b, 0);
      const LEFT = 22.68, CW = 595.28 - 22.68 * 2;
      const edge = [LEFT];
      COL.forEach((w) => edge.push(edge[edge.length - 1] + w / TOT * CW));
      const horizY = (x0, x1) => {
        const ys = [];
        segs.forEach((s) => {
          if (Math.abs(s[1] - s[3]) > 0.05) return;          /* 세로선 제외 */
          const a = Math.min(s[0], s[2]), b = Math.max(s[0], s[2]);
          if (Math.abs(a - x0) < 1.2 && Math.abs(b - x1) < 1.2) ys.push(Math.round(s[1] * 10) / 10);
        });
        return Array.from(new Set(ys)).sort((x, y) => x - y);
      };
      /* 머리행(구분·작업 내용 …)의 윗선은 빼고 본문만 센다 */
      const body = (arr) => arr.slice(1);
      /* 구분 칸(B:C) 가로선 — 단계 경계에서만(3단계 → 위·사이·사이·아래 = 4곳) */
      res.phaseH = body(horizY(edge[1], edge[3]));
      /* 작업 내용 칸(D:F) 가로선 — 행(작업 내용) 경계에서만(4행 → 5곳) */
      res.taskH = body(horizY(edge[3], edge[6]));
      /* 위험 요소 칸(G:J) 가로선 — 쌍마다 그어진다(3+1+2+1 = 7쌍 → 8곳) */
      res.hazardH = body(horizY(edge[6], edge[10]));
      res.pageLabels = texts.filter((t) => /^Page \d+ \/ \d+$/.test(t));
      res.pairTexts = {
        h1: texts.join('').indexOf('지반 침하') >= 0,
        h2: texts.join('').indexOf('주변 통행 차량') >= 0,
        m2: texts.join('').indexOf('유도 로프로 흔들림') >= 0
      };

      /* ⑥ 여러 쪽으로 넘어가는 긴 문서 — 쪽 번호·머리행 반복·내용 손실 없음 */
      const longDoc = JSON.parse(JSON.stringify(doc));
      longDoc.phases = longDoc.phases.map((ph, pi) => ({
        phase: ph.phase,
        rows: Array.from({ length: 9 }, (_, i) => {
          const pairs = Array.from({ length: (i % 3) + 1 }, (_, k) => ({
            hazard: '긴 문서 ' + (pi + 1) + '-' + (i + 1) + '-' + (k + 1) + ' 위험 요소: 상부 자재 낙하와 설비 회전부 말림, 발판 자세 붕괴로 추락·협착·타박 위험',
            measure: '긴 문서 ' + (pi + 1) + '-' + (i + 1) + '-' + (k + 1) + ' 안전 대책: LOTO 적용과 무회전 확인, 하부 접근 통제, 안전대 체결 후 이동'
          }));
          return { task: '긴 문서 작업 ' + (pi + 1) + '-' + (i + 1) + ' — 공구 준비와 작업 위치 확인, 상부 구조물 고정 상태 점검', hazard: pairs[0].hazard, measure: pairs[0].measure, hazards: pairs, evidence: '입력정보 기반' };
        })
      }));
      const longModel = { meta: model.meta, taskName: model.taskName, items: model.items, phases: longDoc.phases.map((ph) => ({
        phase: ph.phase,
        rows: ph.rows.map((r) => ({ task: r.task, hazard: r.hazard, measure: r.measure, hazards: r.hazards, evidence: r.evidence }))
      })), stamp: null };
      const longTexts = [];
      const oFill2 = P.fillText;
      P.fillText = function (t) { longTexts.push(String(t)); return oFill2.apply(this, arguments); };
      let longRes = null;
      try { longRes = JSAPdf.build(longModel, {}); } catch (e) { longRes = { err: String((e && e.message) || e) }; }
      P.fillText = oFill2;
      res.long = {
        pages: longRes && longRes.pages ? longRes.pages : 0,
        err: longRes && longRes.err ? longRes.err : null,
        labels: longTexts.filter((t) => /^Page \d+ \/ \d+$/.test(t)),
        headerRepeats: longTexts.filter((t) => t === '안전 대책').length,
        firstTask: longTexts.some((t) => t.indexOf('긴 문서 작업 1-1') >= 0),
        lastTask: longTexts.some((t) => t.indexOf('긴 문서 작업 3-9') >= 0),
        cont: longTexts.filter((t) => t === '↳ 계속').length
      };
      /* 가로 넘침 — 문서 자체가 화면을 밀지 않는지 */
      res.scrollX = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      return res;
    }, MULTI);

    ok('(복수 1) 4번 개인보호구 라벨/값 범위가 다른 항목과 같음(A:C / D:L)',
      !!out.item4 && out.item4.label[0] === 0 && out.item4.label[1] === 2 && out.item4.val[0] === 3 && out.item4.val[1] === 11,
      JSON.stringify(out.item4));
    ok('(복수 1) 기본정보 6항목 라벨/값 범위 모두 동일', out.itemLabelsAllSame === true, String(out.itemLabelsAllSame));
    ok('(복수 1) 화면 미리보기 — 라벨 칸 세로 구분선 6개가 같은 x',
      out.labelRights.length === 6 && out.labelRights.every((v) => Math.abs(v - out.labelRights[0]) < 0.6),
      JSON.stringify(out.labelRights));
    ok('(복수 2) 구분 칸 rowspan = 그 단계의 위험요소 쌍 합',
      out.phaseSpan.map((p) => p.span).join(',') === '4,2,1', JSON.stringify(out.phaseSpan));
    ok('(복수 2) 작업 내용 칸 rowspan = 그 작업의 위험요소 쌍 수',
      out.taskSpans.join(',') === '3,1,2,1', JSON.stringify(out.taskSpans));
    ok('(복수 2) 위험요소·안전대책 칸 수 = 표의 줄 수 = rowspan 합',
      out.hazardCells === out.tbodyRows && out.measureCells === out.tbodyRows &&
      out.taskSpans.reduce((a, b) => a + b, 0) === out.tbodyRows,
      'hazard=' + out.hazardCells + ' rows=' + out.tbodyRows);
    ok('(복수 2) 화면 미리보기는 분석표도 rowspan 병합', out.previewHasRowspan === true, String(out.previewHasRowspan));
    ok('(복수 2) 인쇄본은 rowspan 없이 이어지는 칸의 윗선만 지운다',
      out.printHasRowspan === false && out.printHasCont === true,
      'rowspan=' + out.printHasRowspan + ' cont=' + out.printHasCont);
    ok('(복수 3) PDF 생성 오류 없음', out.buildErr === null, String(out.buildErr));
    ok('(복수 3) 구분 칸 안쪽에 가로선이 없음(단계 경계 4곳만)', out.phaseH.length === 4, JSON.stringify(out.phaseH));
    ok('(복수 3) 작업 내용 칸 안쪽에 가로선이 없음(행 경계 5곳만)', out.taskH.length === 5, JSON.stringify(out.taskH));
    ok('(복수 3) 위험 요소 칸은 쌍마다 줄이 그어짐(7쌍 → 8곳)', out.hazardH.length === 8, JSON.stringify(out.hazardH));
    ok('(복수 3) 두 번째·세 번째 위험요소와 대책도 PDF 에 그려짐',
      out.pairTexts.h1 && out.pairTexts.h2 && out.pairTexts.m2, JSON.stringify(out.pairTexts));
    ok('(복수 4) 긴 문서가 여러 쪽으로 나뉨', out.long.pages >= 2, String(out.long.pages));
    ok('(복수 4) 긴 문서 쪽 번호가 실제 쪽 수와 일치(1 / N … N / N)',
      out.long.labels.length === out.long.pages &&
      out.long.labels[0] === 'Page 1 / ' + out.long.pages &&
      out.long.labels[out.long.labels.length - 1] === 'Page ' + out.long.pages + ' / ' + out.long.pages,
      JSON.stringify(out.long.labels));
    ok('(복수 4) 쪽마다 분석표 머리행이 반복됨', out.long.headerRepeats === out.long.pages,
      'head=' + out.long.headerRepeats + ' pages=' + out.long.pages);
    ok('(복수 4) 첫 행과 마지막 행 내용이 잘리지 않고 그려짐', out.long.firstTask && out.long.lastTask,
      JSON.stringify({ a: out.long.firstTask, b: out.long.lastTask }));
    ok('(복수 4) 이어지는 단계 칸에 「↳ 계속」 표시', out.long.cont >= 1, String(out.long.cont));
    ok('(복수 4) 콘솔 오류 없음', errs.filter((e) => !/Excel|CDN|Failed to load|net::/.test(e)).length === 0, errs.slice(0, 2).join(' | '));
    ok('(복수 5) 가로 넘침 0px', out.scrollX === 0, String(out.scrollX));

    /* ⑦ Excel — 위험요소 쌍마다 한 줄, 작업 내용(D:F)·구분(B:C)은 병합 */
    const xl = await page.evaluate(async () => {
      try {
        const b64 = await JSA.debugXlsxBase64();
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const wb = new window.ExcelJS.Workbook();
        await wb.xlsx.load(bytes.buffer);
        const ws = wb.worksheets[0];
        /* 분석표는 머리행(22행) 다음부터 — 위쪽 기본정보 표는 D:L 병합이라 G·K 가 같은 값을 돌려준다 */
        const HEAD = 22;
        const col = (letter) => {
          const out = [];
          ws.eachRow({ includeEmpty: false }, (row, n) => {
            if (n <= HEAD) return;
            const cell = row.getCell(letter);
            const v = cell.value;
            if (v != null && String(v).trim()) out.push({ r: n, v: String(v) });
          });
          return out;
        };
        const g = col('G');      /* 위험 요소 */
        const k = col('K');      /* 안전 대책 */
        const d = col('D');      /* 작업 내용 */
        const allMerges = (ws.model && ws.model.merges) ? ws.model.merges : [];
        const merges = allMerges.filter((m) => {
          const n = Number(String(m).match(/(\d+)/)[1]);
          return n > HEAD;
        });
        return {
          ok: true, g: g.length, k: k.length, d: d.length,
          merges: merges.length,
          dfMerge: merges.filter((m) => /^D\d+:F\d+$/.test(m)).length,
          bcMerge: merges.filter((m) => /^B\d+:C\d+$/.test(m)).length,
          firstD: d.length ? d[0].v.slice(0, 12) : '',
          hazards: g.slice(0, 4).map((x) => x.v.slice(0, 10))
        };
      } catch (e) { return { ok: false, err: String((e && e.message) || e) }; }
    });
    ok('(복수 5) Excel — 위험요소·대책이 쌍마다 한 줄(7쌍)', xl.ok && xl.g === 7 && xl.k === 7,
      xl.ok ? 'G=' + xl.g + ' K=' + xl.k : String(xl.err));
    /* 위험요소가 2쌍 이상인 작업 행만 D:F 를 병합한다 — 이 문서는 3쌍·2쌍 두 행 */
    ok('(복수 5) Excel — 작업 내용은 행마다 한 칸(D:F 2곳·B:C 3곳)', xl.ok && xl.dfMerge === 2 && xl.bcMerge === 3,
      xl.ok ? 'D:F=' + xl.dfMerge + ' B:C=' + xl.bcMerge : String(xl.err));
    await ctx.close();
  }

} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.pass);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed' +
  (ONLY.length ? '  (묶음 ' + ONLY.join(',') + '만 실행)' : ''));
if (failed.length) {
  console.log('FAILED: ' + failed.map((f) => f.name).join(' | '));
  process.exit(1);
}
