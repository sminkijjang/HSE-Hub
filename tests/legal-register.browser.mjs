/**
 * HSE 법규등록부 및 법규준수평가 — 실제 브라우저(Playwright · Chromium) 검증
 *
 *   node tests/legal-register.browser.mjs
 *
 * · 이 작업트리의 index.html·CSS·JS·data 를 로컬 정적 서버로 그대로 서빙한다.
 * · 비회원(게스트): 예시 배지·읽기 전용 체험 뷰 · 편집/내보내기 잠금 확인.
 * · 정회원: HSEAuth.testSession(로컬 검증 전용) + Supabase REST 라우트 가로채기(합성 DB)로
 *   편집 → 연도·반기 전환 → 직전 반기 복사 → 저장(upsert) → 새로고침 후 불러오기 →
 *   Excel/CSV/JSON/PDF(인쇄) 확인.
 * · 데스크톱 1440×900 · 모바일 390×844: 가로 넘침 0 · JS 오류 0.
 * · 스크린샷·다운로드 표본은 deliverables/legal-register/ 에 남긴다.
 * · 실제 Supabase·운영 DB·실제 계정에는 접속하지 않는다(합성 응답).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT_DIR = path.join(ROOT, 'deliverables', 'legal-register');
fs.mkdirSync(OUT_DIR, { recursive: true });

/* ---------------- Playwright 로드 ---------------- */
const PW_CANDS = [process.env.PLAYWRIGHT_CORE, '/workspace/tmp/pw/node_modules/playwright-core/index.mjs',
  '/workspace/.local/lib/python3.12/site-packages/playwright/driver/package/index.mjs'].filter(Boolean);
let PW = null;
for (const c of PW_CANDS) { try { if (fs.existsSync(c)) { PW = await import(pathToFileURL(c).href); break; } } catch (e) { /* next */ } }
if (!PW) { try { PW = await import('playwright-core'); } catch (e) { /* ignore */ } }
if (!PW) { console.error('playwright-core 를 찾지 못했습니다 (PLAYWRIGHT_CORE 지정)'); process.exit(2); }
const chromium = PW.chromium || (PW.default && PW.default.chromium);
const PW_EXE = process.env.PW_EXE || ['/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'].find((p) => fs.existsSync(p));
if (!process.env.LD_LIBRARY_PATH || !/syslibs/.test(process.env.LD_LIBRARY_PATH)) {
  process.env.LD_LIBRARY_PATH = '/workspace/tmp/syslibs/usr/lib/x86_64-linux-gnu:/workspace/tmp/syslibs/lib/x86_64-linux-gnu:' + (process.env.LD_LIBRARY_PATH || '');
}

let passed = 0, failed = 0;
const failures = [];
function check(label, cond, detail = '') {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
}
const section = (t) => console.log('\n■ ' + t);

/* ---------------- 로컬 정적 서버 ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname.startsWith('/api/')) { res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, error: 'not_found' })); return; }
  let rel = decodeURIComponent(u.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const fp = path.normalize(path.join(ROOT, rel));
  if (!fp.startsWith(ROOT + path.sep)) { res.writeHead(403); res.end(); return; }
  fs.readFile(fp, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(buf);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const BASE = `http://127.0.0.1:${PORT}`;
console.log('[legal-register browser] ' + BASE);

const browser = await chromium.launch({ executablePath: PW_EXE || undefined });

/* ---------------- 합성 Supabase hse_legal_registers ---------------- */
const TEST_UID = '00000000-0000-4000-8000-0000000000aa';
function makeDb() {
  const db = { rows: [], posts: [], gets: 0 };
  db.handle = async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();
    const headers = req.headers();
    const accept = headers['accept'] || '';
    const wantObject = accept.includes('application/vnd.pgrst.object+json');
    if (method === 'GET') {
      db.gets++;
      const body = db.rows.slice();
      return route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });
    }
    if (method === 'POST' || method === 'PATCH') {
      let payload = null;
      try { payload = JSON.parse(req.postData() || 'null'); } catch (e) { payload = null; }
      const arr = Array.isArray(payload) ? payload : [payload];
      db.posts.push({ method, url, headers: { prefer: headers['prefer'] || '' }, body: arr });
      let saved = null;
      for (const row of arr) {
        if (!row) continue;
        const uid = row.user_id || TEST_UID;
        const found = db.rows.find((r) => r.user_id === uid && r.period_year === row.period_year && r.period_half === row.period_half);
        const now = new Date().toISOString();
        if (found) { Object.assign(found, { data: row.data, updated_at: now }); saved = found; }
        else { saved = { id: 'row-' + (db.rows.length + 1), user_id: uid, period_year: row.period_year, period_half: row.period_half, data: row.data, updated_at: now }; db.rows.push(saved); }
      }
      const out = saved || {};
      return route.fulfill({ status: 201, contentType: 'application/json; charset=utf-8', body: JSON.stringify(wantObject ? out : [out]) });
    }
    return route.fulfill({ status: 405, contentType: 'application/json', body: JSON.stringify({ message: 'method not allowed' }) });
  };
  return db;
}
async function routeSupabase(ctx, db) {
  /* Playwright 라우트는 나중에 등록한 것이 먼저 검사된다 — abort 를 먼저, 구체 핸들러를 나중에 */
  await ctx.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
  await ctx.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', db.handle);
}
async function loginMember(page) {
  await page.evaluate((uid) => {
    window.HSEAuth.testSession({
      access_token: 'test-token-not-real', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: uid, email: 'test@example.invalid', user_metadata: { name: '테스트' } }
    }, 'member');
  }, TEST_UID);
}

/* ============================================================================ */
try {
  /* ======================================================================== */
  section('1) 비회원(게스트) — 예시 읽기 전용 체험 뷰 (데스크톱 1440×900)');
  const ctxD = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const db = makeDb();
  await routeSupabase(ctxD, db);
  const page = await ctxD.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));

  await page.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#panel-checklist:not(.hidden)', { timeout: 15000 });
  await page.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
  await page.waitForSelector('#lrKpiTotal', { timeout: 15000 });

  check('패널 표시 · 하위 탭 2개(법규등록부·준수평가 / PSM·화관법 40항목)', (await page.locator('#panel-checklist .cl-subtab').count()) === 2);
  check('기본 활성 탭 = 법규등록부·준수평가', await page.locator('#chkSubLegal').isVisible() && !(await page.locator('#chkSubCheck').isVisible()));
  const headText = await page.locator('.lr-head').innerText();
  check('제목: HSE 법규등록부 및 법규준수평가', headText.includes('HSE 법규등록부 및 법규준수평가'));
  check('상단 배지: ISO 45001 · ISO 14001 법규준수평가 대응', (await page.locator('.lr-head .lr-badge').innerText()).includes('ISO 45001 · ISO 14001 법규준수평가 대응'));
  const basis = await page.locator('.lr-basis').innerText();
  check('법적 근거: 중대재해처벌법 시행령 제5조 제2항 제1호·제2호(법 제4조 제1항 제4호)', basis.includes('중대재해처벌법 시행령 제5조 제2항 제1호·제2호(법 제4조 제1항 제4호)'));
  check('법적 근거 설명: 반기 1회 이상 점검 · 미이행 시 필요한 조치', basis.includes('반기 1회 이상') && basis.includes('이행되지 않은 사실') && basis.includes('필요한 조치'));
  check('법적 근거 줄에 ISO 문구 함께 표기', basis.includes('ISO 45001 · ISO 14001'));
  check('오인용(시행령 제4조 제8호) 표기 없음', !basis.includes('제4조 제8호'));

  /* 게스트 배지·안내 */
  const banner = await page.locator('#lrGuestBanner').innerText();
  check('비회원 안내 배지 「법규등록부·준수평가 예시」', (await page.locator('#lrGuestBanner .lr-sample-badge').innerText()).trim() === '법규등록부·준수평가 예시');
  check('읽기 전용 체험 뷰 · 정회원 로그인 안내', banner.includes('읽기 전용 체험 뷰') && banner.includes('정회원 로그인') && banner.includes('연도·반기별'));
  check('정회원 로그인 버튼 표시', await page.locator('#lrGuestBanner [data-lr-act="login"]').isVisible());
  check('정회원 저장 모드 막대 없음', (await page.locator('#lrModeBar').count()) === 0);
  check('저장 버튼 없음(비회원)', (await page.locator('#lrSaveBtn').count()) === 0);

  /* 예시 요약 */
  const labelTxt = await page.locator('#lrPeriodLabel').innerText();
  check('기본 기간 = 2026년 하반기(H2)', labelTxt.includes('2026년 하반기(H2)'));
  check('KPI 총 등록 16건', (await page.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '16건', await page.locator('#lrKpiTotal').innerText());
  check('KPI 해당 15건', (await page.locator('#lrKpiApplicable').innerText()).replace(/\s+/g, '') === '15건');
  check('KPI 준수율 93% (평가 완료 15건)', (await page.locator('#lrKpiRate').innerText()).replace(/\s+/g, '') === '93%');
  check('KPI 미준수·일부미흡 1건 (미준수 0 · 일부미흡 1)', (await page.locator('#lrKpiIssues').innerText()).replace(/\s+/g, '') === '1건');
  const chips = await page.locator('.lr-status-chips').innerText();
  check('상태 칩: 준수 14 · 일부미흡 1 · 미준수 0 · 미평가 0 · 비해당 1', /준수\s*14/.test(chips) && /일부미흡\s*1/.test(chips) && /미준수\s*0/.test(chips) && /미평가\s*0/.test(chips) && /비해당\s*1/.test(chips), chips.replace(/\n/g, ' '));
  check('법령별 준수율 막대 8개 이상', (await page.locator('#lrByLaw .lr-bylaw-row').count()) >= 8, String(await page.locator('#lrByLaw .lr-bylaw-row').count()));
  const trendRows = await page.locator('#lrTrend .lr-trend-row:not(.lr-trend-head)').allInnerTexts();
  check('반기 추이: 2026 상반기 71% → 하반기 93% (+22pp)', trendRows.length === 2 && trendRows[0].includes('2026년 상반기(H1)') && trendRows[0].includes('71%') && trendRows[1].includes('2026년 하반기(H2)') && trendRows[1].includes('93%') && trendRows[1].includes('+22pp'), trendRows.join(' | ').replace(/\n/g, ' '));

  /* 예시 목록 */
  check('항목 카드 16개 표시', (await page.locator('#lrList .lr-item').count()) === 16);
  check('비해당 항목 1개(화평법 등록)', (await page.locator('#lrList .lr-item[data-lr-app="na"]').count()) === 1);
  check('비해당 카드 판정 버튼 비활성', await page.locator('#lrList .lr-item[data-lr-app="na"] [data-lr-act="status"]').first().isDisabled());
  check('항목 카드에 의무 내용·담당자·증빙 입력칸', (await page.locator('#lrList .lr-item').first().locator('[data-lr-field="evidence"]').count()) === 1 && (await page.locator('#lrList .lr-item').first().locator('[data-lr-field="actionPlan"]').count()) === 1);
  check('표시 건수 표기(16건)', (await page.locator('#lrCount').innerText()).includes('전체 16건'));

  /* 스크린샷(데스크톱 · 게스트) — 패널 맨 위부터 */
  await page.evaluate(() => { const el = document.getElementById('chkSubLegal'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 150); });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT_DIR, 'desktop-1440-guest.png') });
  await page.locator('#chkSubLegal .lr-card').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-guest-panel.png') });
  check('데스크톱 게스트 스크린샷 저장', fs.existsSync(path.join(OUT_DIR, 'desktop-1440-guest.png')) && fs.statSync(path.join(OUT_DIR, 'desktop-1440-guest.png')).size > 10000);
  await page.evaluate(() => window.scrollTo(0, 0));

  /* 비회원 잠금 */
  const lockInfo = await page.evaluate(() => ({
    info: Array.from(document.querySelectorAll('#lrInfoGrid input')).map((e) => e.disabled),
    emp: document.getElementById('lrEmployees').disabled,
    prof: Array.from(document.querySelectorAll('.lr-prof-toggle')).map((e) => e.disabled),
    fields: Array.from(document.querySelectorAll('#lrList [data-lr-field]')).map((e) => e.disabled),
    status: Array.from(document.querySelectorAll('#lrList [data-lr-status]:not([data-lr-app="na"]) [data-lr-act="status"]')).map((e) => e.disabled),
    app: Array.from(document.querySelectorAll('#lrList [data-lr-app="applicable"] [data-lr-act="app"]')).map((e) => e.disabled),
    remove: Array.from(document.querySelectorAll('#lrList [data-lr-act="remove"]')).map((e) => e.disabled),
    xlsx: document.getElementById('lrXlsxBtn').disabled, csv: document.getElementById('lrCsvBtn').disabled, print: document.getElementById('lrPrintBtn').disabled,
    jsonExp: document.getElementById('lrJsonExportBtn').disabled, jsonImp: document.getElementById('lrJsonImportBtn').disabled, reset: document.getElementById('lrResetBtn').disabled,
    copyPrev: document.querySelector('[data-lr-act="copy-prev"]').disabled,
    custom: Array.from(document.querySelectorAll('#lrCustomForm input, #lrCustomForm textarea, #lrCustomForm button')).map((e) => e.disabled),
    catalogAdd: Array.from(document.querySelectorAll('#lrCatalogList [data-lr-act="add-law"]')).slice(0, 5).map((e) => e.disabled)
  }));
  check('기본정보 입력칸 잠김(3개)', lockInfo.info.length === 3 && lockInfo.info.every(Boolean));
  check('프로파일 선택·토글 잠김(15개)', lockInfo.emp && lockInfo.prof.length === 15 && lockInfo.prof.every(Boolean));
  check('항목 판정·적용·삭제 버튼 잠김', lockInfo.status.length > 0 && lockInfo.status.every(Boolean) && lockInfo.app.length > 0 && lockInfo.app.every(Boolean) && lockInfo.remove.every(Boolean));
  check('항목 입력칸(평가일·담당자·증빙·개선조치·기한) 잠김', lockInfo.fields.length === 16 * 5 && lockInfo.fields.every(Boolean), String(lockInfo.fields.length));
  check('내보내기(Excel·CSV·PDF·JSON)·초기화·직전 반기 복사 잠김', lockInfo.xlsx && lockInfo.csv && lockInfo.print && lockInfo.jsonExp && lockInfo.jsonImp && lockInfo.reset && lockInfo.copyPrev);
  check('직접 항목 추가 폼 잠김', lockInfo.custom.length > 0 && lockInfo.custom.every(Boolean));
  check('법규 후보 등록 버튼 잠김', lockInfo.catalogAdd.length > 0 && lockInfo.catalogAdd.every(Boolean));

  /* 강제 클릭 시도 → guardEdit 안내, 상태 불변 */
  await page.evaluate(() => {
    const btn = document.querySelector('#lrList [data-lr-status]:not([data-lr-app="na"]) [data-lr-act="status"][data-lr-val="noncompliant"]');
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await page.waitForTimeout(150);
  check('비회원 강제 클릭 → "정회원 로그인 후 사용할 수 있습니다" 안내', (await page.locator('#lrToast').innerText()).includes('정회원 로그인 후 사용할 수 있습니다'));
  check('비회원 강제 클릭 후에도 준수율 93% 불변', (await page.locator('#lrKpiRate').innerText()).replace(/\s+/g, '') === '93%');

  /* 게스트: 반기 전환으로 예시 H1 보기 */
  await page.click('.lr-half-btn[data-lr-val="H1"]');
  await page.waitForTimeout(120);
  check('상반기(H1) 전환 → 준수율 71% · 미준수·일부미흡 4건', (await page.locator('#lrKpiRate').innerText()).replace(/\s+/g, '') === '71%' && (await page.locator('#lrKpiIssues').innerText()).replace(/\s+/g, '') === '4건' && (await page.locator('#lrPeriodLabel').innerText()).includes('2026년 상반기(H1)'));
  check('상반기 H1 활성 표시', (await page.locator('.lr-half-btn[data-lr-val="H1"]').getAttribute('aria-pressed')) === 'true');
  check('상반기 비해당 항목 1개', (await page.locator('#lrList .lr-item[data-lr-app="na"]').count()) === 1);
  await page.click('.lr-half-btn[data-lr-val="H2"]');
  await page.waitForTimeout(120);
  check('하반기(H2) 복귀 → 93%', (await page.locator('#lrKpiRate').innerText()).replace(/\s+/g, '') === '93%');

  /* 게스트 필터·검색 */
  await page.click('.lr-fchip[data-lr-val="issues"]');
  check('판정 필터 「미준수·일부미흡」 → 1건', (await page.locator('#lrList .lr-item').count()) === 1 && (await page.locator('#lrCount').innerText()).includes('1건'));
  await page.click('.lr-fchip[data-lr-val="all"]');
  await page.selectOption('#lrLawFilter', 'cca');
  check('법령별 필터(화관법) → 3건', (await page.locator('#lrList .lr-item').count()) === 3);
  await page.selectOption('#lrLawFilter', 'all');
  await page.fill('#lrSearch', '자가측정');
  await page.waitForTimeout(100);
  check('검색 "자가측정" → 대기법 1건', (await page.locator('#lrList .lr-item').count()) === 1 && (await page.locator('#lrList').innerText()).includes('자가측정'));
  await page.fill('#lrSearch', 'zzzz없음');
  await page.waitForTimeout(100);
  check('검색 결과 없음 안내', (await page.locator('#lrList .lr-empty').innerText()).includes('필터 조건에 맞는 항목이 없습니다'));
  await page.fill('#lrSearch', '');
  await page.waitForTimeout(100);
  check('검색 비우면 16건 복귀', (await page.locator('#lrList .lr-item').count()) === 16);

  /* 게스트: 법규 후보 탐색(읽기 전용) */
  await page.click('#lrCatalog > summary');
  await page.fill('#lrCatalogQ', '화관법');
  await page.waitForTimeout(120);
  check('법규 후보 검색 "화관법" → 화학물질관리법 1건', (await page.locator('#lrCatalogList .lr-cat').count()) === 1 && (await page.locator('#lrCatalogList .lr-cat').innerText()).includes('화학물질관리법'));
  await page.click('#lrCatalogList [data-lr-act="arts"]');
  await page.waitForTimeout(120);
  const artRows = await page.locator('#lrCatalogList .lr-art').count();
  check('조항 보기 → 화관법 조항 7개 표시 · 등록 버튼 잠김', artRows === 7 && await page.locator('#lrCatalogList [data-lr-act="add-art"]').first().isDisabled(), String(artRows));
  check('화관법 조항에 제26조 자체 점검 포함', (await page.locator('#lrCatalogList .lr-arts').innerText()).includes('제26조') && (await page.locator('#lrCatalogList .lr-arts').innerText()).includes('자체 점검'));
  check('법규 후보에 없는 법령 지어내기 없음(검색 결과 1건)', (await page.locator('#lrCatalogList .lr-cat').count()) === 1);
  await page.fill('#lrCatalogQ', '');
  await page.waitForTimeout(120);
  check('법규 후보 전체 30법령', (await page.locator('#lrCatalogList .lr-cat').count()) === 30);
  await page.click('#lrCatalog > summary');   /* 접기 */

  /* 기존 체크리스트 40항목 보존 확인 */
  await page.click('#chkSubTabCheck');
  await page.waitForTimeout(150);
  check('하위 탭 2 → 기존 체크리스트 표시', await page.locator('#chkSubCheck').isVisible() && !(await page.locator('#chkSubLegal').isVisible()));
  const chkTabTexts = await page.locator('#chkTabs button').allInnerTexts();
  const totalChk = chkTabTexts.reduce((s, t) => { const m = t.match(/\/(\d+)\s*$/); return s + (m ? Number(m[1]) : 0); }, 0);
  check('기존 체크리스트 세트 6개 · 전체 40항목', chkTabTexts.length === 6 && totalChk === 40, `${chkTabTexts.length}세트 / ${totalChk}항목`);
  check('기본 세트(PSM 공정안전관리) 항목 8개 렌더', (await page.locator('#chkList .chk-check, #chkList input[type=checkbox]').count()) === 8, String(await page.locator('#chkList input[type=checkbox]').count()));
  await page.click('#chkList input[type=checkbox] >> nth=0');
  await page.waitForTimeout(120);
  check('기존 체크리스트 체크 동작(1/8 · localStorage 저장)', (await page.locator('#chkNum').innerText()).replace(/\s+/g, '') === '1/8' && await page.evaluate(() => !!localStorage.getItem('hsehub.chk.v1')));
  await page.click('#chkTabs button >> nth=5');
  await page.waitForTimeout(120);
  check('세트 전환(화관법 취급시설) 항목 7개', (await page.locator('#chkList input[type=checkbox]').count()) === 7);
  await page.click('#chkSubTabLegal');
  await page.waitForTimeout(120);
  check('하위 탭 1 복귀 → 법규등록부 표시', await page.locator('#chkSubLegal').isVisible());

  /* 상단 메뉴 라벨 */
  const pNav = await ctxD.newPage();
  await pNav.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
  await pNav.waitForSelector('#panel-briefing:not(.hidden)', { timeout: 15000 });
  await pNav.click('button[data-uh-axis="field"]');
  await pNav.waitForSelector('#uhPanelField a[data-hb-tab="checklist"]', { state: 'visible', timeout: 5000 });
  const navTxt = await pNav.locator('#uhPanelField a[data-hb-tab="checklist"]').innerText();
  check('상단 메뉴 현장 실무 > 실무 도구 > 「법규등록부·준수평가」', navTxt.includes('법규등록부·준수평가') && navTxt.includes('점검 40항목'));
  await pNav.close();

  check('데스크톱 게스트 JS 오류 0', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 200));

  /* ======================================================================== */
  section('2) 정회원 로그인 — 편집 · 프로파일 추천 · 등록 (합성 DB)');
  await loginMember(page);
  await page.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
  await page.waitForSelector('#lrModeBar', { timeout: 10000 });
  await page.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB|보관함/.test(st.textContent || ''); }, null, { timeout: 8000 });
  await page.waitForTimeout(150);
  check('정회원 모드 전환 · 정회원 저장 모드 막대 표시', (await page.locator('#lrModeBar').innerText()).includes('정회원 저장 모드'));
  check('비회원 예시 배지 사라짐', (await page.locator('#lrGuestBanner').count()) === 0);
  check('저장 버튼·내보내기 활성', !(await page.locator('#lrSaveBtn').isDisabled()) && !(await page.locator('#lrXlsxBtn').isDisabled()) && !(await page.locator('#lrCsvBtn').isDisabled()) && !(await page.locator('#lrPrintBtn').isDisabled()));
  check('계정 DB 조회(GET) 호출됨', db.gets >= 1);
  check('저장된 자료 없음 → 빈 등록부(KPI 0건·안내)', (await page.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '0건' && (await page.locator('#lrList .lr-empty').innerText()).includes('등록된 법규가 없습니다'));
  check('저장 상태 안내: 계정 DB', (await page.locator('#lrSaveState').innerText()).includes('계정 DB') || (await page.locator('#lrSaveState').innerText()).includes('자동 저장'));

  /* 프로파일 추천 */
  check('조건 없음 → 공통 추천 3개(산안법·안전보건규칙·산안법 시행규칙)', (await page.locator('#lrRecBox .lr-rec-row').count()) === 3, String(await page.locator('#lrRecBox .lr-rec-row').count()));
  await page.selectOption('#lrEmployees', '50-299');
  await page.waitForTimeout(120);
  check('상시근로자 50~299명 → 중대재해처벌법 추천', (await page.locator('#lrRecBox [data-lr-rec="sapa"]').count()) === 1 && (await page.locator('#lrRecBox [data-lr-rec="sapa"]').innerText()).includes('5명 이상'));
  await page.click('.lr-prof-toggle[data-lr-key="chemicals"]');
  await page.click('.lr-prof-toggle[data-lr-key="hazmat"]');
  await page.waitForTimeout(150);
  check('유해화학물질 → 화관법·화평법 추천', (await page.locator('#lrRecBox [data-lr-rec="cca"]').count()) === 1 && (await page.locator('#lrRecBox [data-lr-rec="kreach"]').count()) === 1);
  check('위험물 → 위험물법·시행규칙 추천', (await page.locator('#lrRecBox [data-lr-rec="hazmat"]').count()) === 1 && (await page.locator('#lrRecBox [data-lr-rec="hazmat_r"]').count()) === 1);
  check('프로파일 토글 활성 표시(colored is-on)', (await page.locator('.lr-prof-toggle[data-lr-key="chemicals"]').getAttribute('aria-pressed')) === 'true');

  /* 추천 법령 등록 */
  await page.click('#lrRecBox [data-lr-rec="cca"] [data-lr-act="add-law"]');
  await page.waitForTimeout(200);
  check('화관법 핵심의무 5건 등록 → 카드 5개 · KPI 총 5건', (await page.locator('#lrList .lr-item').count()) === 5 && (await page.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '5건');
  check('등록 직후 준수율 —(평가 전) · 해당 5건', (await page.locator('#lrKpiRate').innerText()).trim() === '—' && (await page.locator('#lrKpiApplicable').innerText()).replace(/\s+/g, '') === '5건');
  check('카드에 화관법 약칭·핵심의무 라벨', (await page.locator('#lrList .lr-item').first().innerText()).includes('화관법') && (await page.locator('#lrList .lr-item').first().innerText()).includes('핵심의무 1'));
  check('추천 목록에 등록 5건 반영', (await page.locator('#lrRecBox [data-lr-rec="cca"]').innerText()).includes('등록 5건'));
  check('모두 등록된 추천 법령 버튼은 「등록됨」으로 잠김', (await page.locator('#lrRecBox [data-lr-rec="cca"] [data-lr-act="add-law"]').innerText()) === '등록됨' && await page.locator('#lrRecBox [data-lr-rec="cca"] [data-lr-act="add-law"]').isDisabled());
  await page.evaluate(() => { document.querySelector('#lrRecBox [data-lr-rec="cca"] [data-lr-act="add-law"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await page.waitForTimeout(150);
  check('이미 등록된 법령 재시도 → 중복 없음(5건 유지) · 안내', (await page.locator('#lrList .lr-item').count()) === 5 && (await page.locator('#lrToast').innerText()).includes('이미 등록된 법령'));

  /* 법규 후보에서 개별 조항 등록 */
  await page.click('#lrCatalog > summary');
  await page.fill('#lrCatalogQ', '산업안전보건법');
  await page.waitForTimeout(150);
  await page.click('#lrCatalogList [data-lr-cat="osh"] [data-lr-act="arts"]');
  await page.waitForTimeout(150);
  await page.click('#lrCatalogList [data-lr-cat="osh"] [data-lr-act="add-art"][data-lr-idx="1"]');
  await page.waitForTimeout(200);
  check('법규 후보 조항 등록(산안법 제15조) → 6건', (await page.locator('#lrList .lr-item').count()) === 6 && (await page.locator('#lrList').innerText()).includes('제15조') && (await page.locator('#lrList').innerText()).includes('안전보건관리책임자'));
  check('조항 카드에 대상·주기 메타', (await page.locator('#lrList .lr-item', { hasText: '제15조' }).innerText()).includes('지정') || (await page.locator('#lrList .lr-item', { hasText: '제15조' }).innerText()).includes('대상'));
  await page.fill('#lrCatalogQ', '');
  await page.waitForTimeout(100);

  /* 직접 항목 추가 */
  await page.fill('#lrCustomLaw', '사내 안전보건규정');
  await page.fill('#lrCustomShort', '사내규정');
  await page.fill('#lrCustomRef', '제12조');
  await page.fill('#lrCustomReq', '월 1회 자체점검 실시 및 기록 보관');
  await page.click('[data-lr-act="add-custom"]');
  await page.waitForTimeout(200);
  const dcnt = await page.locator('#lrList .lr-item').count();
  check('직접 항목 추가 → 7건', dcnt === 7 && (await page.locator('#lrList').innerText()).includes('사내 안전보건규정'), `count=${dcnt} kpi=${await page.locator('#lrKpiTotal').innerText()} toast=${await page.locator('#lrToast').innerText()} laws=${(await page.evaluate(() => Array.from(document.querySelectorAll('#lrLawsList li, #lrList .lr-law-badge')).map((e) => e.textContent))).join('/')}`);
  await page.click('#lrCatalog > summary');

  /* 기본정보 입력 */
  await page.fill('#lrInfoSiteName', '테스트 공장');
  await page.fill('#lrInfoEvaluator', '테스트 담당');
  await page.fill('#lrInfoDept', '안전팀');
  await page.waitForTimeout(120);

  /* 판정 입력 */
  const cards = page.locator('#lrList .lr-item');
  await cards.nth(0).locator('[data-lr-act="status"][data-lr-val="compliant"]').click();
  await page.waitForTimeout(150);
  check('1번 항목 준수 → 준수율 100% · 평가일 자동 입력', (await page.locator('#lrKpiRate').innerText()).replace(/\s+/g, '') === '100%' && /^\d{4}-\d{2}-\d{2}$/.test(await cards.nth(0).locator('[data-lr-field="evalDate"]').inputValue()));
  await cards.nth(1).locator('[data-lr-act="status"][data-lr-val="partial"]').click();
  await page.waitForTimeout(120);
  await cards.nth(1).locator('[data-lr-field="actionPlan"]').fill('하반기 보충교육 실시 및 이수 확인');
  await cards.nth(1).locator('[data-lr-field="owner"]').fill('화학물질관리팀');
  await cards.nth(1).locator('[data-lr-field="evidence"]').fill('자체점검표 26주분');
  await cards.nth(1).locator('[data-lr-field="dueDate"]').fill('2027-01-31');
  await page.waitForTimeout(120);
  check('2번 항목 일부미흡 → 준수율 50% · 미준수·일부미흡 1건', (await page.locator('#lrKpiRate').innerText()).replace(/\s+/g, '') === '50%' && (await page.locator('#lrKpiIssues').innerText()).replace(/\s+/g, '') === '1건');
  await cards.nth(2).locator('[data-lr-act="app"][data-lr-val="na"]').click();
  await page.waitForTimeout(150);
  check('3번 항목 비해당 → 해당 6건 · 비해당 1건 · 판정 버튼 잠김', (await page.locator('#lrKpiApplicable').innerText()).replace(/\s+/g, '') === '6건' && (await page.locator('.lr-status-chips').innerText()).includes('비해당 1') && await cards.nth(2).locator('[data-lr-act="status"]').first().isDisabled());
  check('판정 후 미평가 건수 4건(해당 6 − 평가 2)', new RegExp('미평가\\s*4').test(await page.locator('.lr-status-chips').innerText()));
  /* 법령별 요약 반영 */
  check('법령별 준수율에 화관법·산안법·사내규정 표시', (await page.locator('#lrByLaw').innerText()).includes('화관법') && (await page.locator('#lrByLaw').innerText()).includes('산안법') && (await page.locator('#lrByLaw').innerText()).includes('사내규정'));

  /* 정회원 필터·검색 */
  await page.click('.lr-fchip[data-lr-val="issues"]');
  check('정회원 필터 「미준수·일부미흡」 → 1건', (await page.locator('#lrList .lr-item').count()) === 1);
  await page.click('.lr-fchip[data-lr-val="na"]');
  check('필터 「비해당」 → 1건(3번 항목)', (await page.locator('#lrList .lr-item').count()) === 1 && (await page.locator('#lrList .lr-item').getAttribute('data-lr-app')) === 'na');
  await page.click('.lr-fchip[data-lr-val="all"]');
  await page.fill('#lrSearch', '월 1회 자체점검');
  await page.waitForTimeout(100);
  check('검색 "월 1회 자체점검" → 직접 항목 1건', (await page.locator('#lrList .lr-item').count()) === 1);
  await page.fill('#lrSearch', '');
  await page.waitForTimeout(100);

  /* 항목 삭제 */
  const beforeDel = await page.locator('#lrList .lr-item').count();
  await page.locator('#lrList .lr-item', { hasText: '사내 안전보건규정' }).locator('[data-lr-act="remove"]').click();
  await page.waitForTimeout(200);
  check('항목 삭제 → 6건', (await page.locator('#lrList .lr-item').count()) === beforeDel - 1 && (await page.locator('#lrList').innerText()).indexOf('사내 안전보건규정') === -1);
  /* 방금 지운 직접 항목을 다시 추가해 7건으로 (저장 검증용) */
  await page.click('#lrCatalog > summary');
  await page.fill('#lrCustomLaw', '사내 안전보건규정');
  await page.fill('#lrCustomRef', '제12조');
  await page.fill('#lrCustomReq', '월 1회 자체점검 실시 및 기록 보관');
  await page.click('[data-lr-act="add-custom"]');
  await page.waitForTimeout(150);
  await page.click('#lrCatalog > summary');
  check('직접 항목 재추가 → 7건', (await page.locator('#lrList .lr-item').count()) === 7);

  /* 저장 (계정 DB upsert) */
  await page.click('#lrSaveBtn');
  await page.waitForFunction(() => /계정 DB에 저장됨/.test((document.getElementById('lrSaveState') || {}).textContent || ''), null, { timeout: 8000 });
  await page.waitForTimeout(150);
  check('저장 → Supabase upsert POST 1건 이상', db.posts.length >= 1 && db.rows.length === 1, `posts=${db.posts.length} rows=${db.rows.length}`);
  const sent = db.rows[0];
  check('저장 행: user_id · period_year 2026 · period_half H2', sent.user_id === TEST_UID && sent.period_year === 2026 && sent.period_half === 'H2');
  check('저장 데이터: 항목 7건 · 기본정보 · 일부미흡 항목 필드', sent.data.items.length === 7 && sent.data.info.siteName === '테스트 공장' && sent.data.info.dept === '안전팀' && sent.data.items[1].status === 'partial' && sent.data.items[1].actionPlan === '하반기 보충교육 실시 및 이수 확인' && sent.data.items[1].owner === '화학물질관리팀' && sent.data.items[1].dueDate === '2027-01-31');
  check('저장 데이터: 비해당 항목 status 미평가 · 프로파일 저장', sent.data.items[2].applicability === 'na' && sent.data.items[2].status === 'unassessed' && sent.data.profile.employees === '50-299' && sent.data.profile.chemicals === true);
  check('저장 상태 문구 "계정 DB에 저장됨"', (await page.locator('#lrSaveState').innerText()).includes('계정 DB에 저장됨'));

  /* 새로고침 후 계정 DB 불러오기 */
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
  await loginMember(page);
  await page.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('#lrList .lr-item').length === 7, null, { timeout: 8000 });
  await page.waitForTimeout(250);
  check('새로고침 + 정회원 재로그인 → 계정 DB에서 2026 H2 불러오기(7건 · 50%)', (await page.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '7건' && (await page.locator('#lrKpiRate').innerText()).replace(/\s+/g, '') === '50%');
  const loadedFields = await page.evaluate(() => ({
    site: document.getElementById('lrInfoSiteName').value, dept: document.getElementById('lrInfoDept').value,
    plans: Array.from(document.querySelectorAll('#lrList [data-lr-field="actionPlan"]')).map((e) => e.value),
    owners: Array.from(document.querySelectorAll('#lrList [data-lr-field="owner"]')).map((e) => e.value)
  }));
  check('불러온 기본정보·항목 필드 유지', loadedFields.site === '테스트 공장' && loadedFields.dept === '안전팀' && loadedFields.plans.includes('하반기 보충교육 실시 및 이수 확인') && loadedFields.owners.includes('화학물질관리팀'), JSON.stringify(loadedFields).slice(0, 140));
  check('불러온 뒤 저장소는 여전히 1행(중복 행 없음)', db.rows.length === 1);

  /* ======================================================================== */
  section('3) 연도·반기 전환 · 직전 반기 복사해 새 반기 시작');
  await page.selectOption('#lrYear', '2027');
  await page.waitForTimeout(150);
  check('2027년 하반기로 이동 → 빈 반기(0건)', (await page.locator('#lrPeriodLabel').innerText()).includes('2027년 하반기(H2)') && (await page.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '0건');
  await page.click('.lr-half-btn[data-lr-val="H1"]');
  await page.waitForTimeout(150);
  check('2027년 상반기(H1) → 직전 반기는 2026 H2', (await page.locator('#lrPeriodLabel').innerText()).includes('2027년 상반기(H1)'));
  check('직전 반기 복사 버튼 활성(정회원)', !(await page.locator('[data-lr-act="copy-prev"]').isDisabled()));
  await page.click('[data-lr-act="copy-prev"]');
  await page.waitForTimeout(250);
  check('직전 반기 복사 → 7건 · 해당 6건 모두 미평가 · 준수율 —', (await page.locator('#lrList .lr-item').count()) === 7 && (await page.locator('#lrList .lr-item[data-lr-app="applicable"][data-lr-status="unassessed"]').count()) === 6 && (await page.locator('#lrKpiRate').innerText()).trim() === '—');
  const copiedFields = await page.evaluate(() => ({
    owners: Array.from(document.querySelectorAll('#lrList [data-lr-field="owner"]')).map((e) => e.value),
    plans: Array.from(document.querySelectorAll('#lrList [data-lr-field="actionPlan"]')).map((e) => e.value),
    due: Array.from(document.querySelectorAll('#lrList [data-lr-field="dueDate"]')).map((e) => e.value),
    ev: Array.from(document.querySelectorAll('#lrList [data-lr-field="evidence"]')).map((e) => e.value),
    dates: Array.from(document.querySelectorAll('#lrList [data-lr-field="evalDate"]')).map((e) => e.value)
  }));
  check('복사된 항목: 담당자 유지 · 개선조치·기한·증빙·평가일 비움', copiedFields.owners.includes('화학물질관리팀') && copiedFields.plans.every((v) => v === '') && copiedFields.due.every((v) => v === '') && copiedFields.ev.every((v) => v === '') && copiedFields.dates.every((v) => v === ''), JSON.stringify({ owners: copiedFields.owners.slice(0, 3) }));
  check('복사된 기본정보(사업장명) 유지', (await page.locator('#lrInfoSiteName').inputValue()) === '테스트 공장');
  check('복사 시 비해당 1건 유지', (await page.locator('#lrList .lr-item[data-lr-app="na"]').count()) === 1);
  await page.click('[data-lr-act="copy-prev"]');
  await page.waitForTimeout(150);
  check('이미 항목 있는 반기에서 재복사 → 안내(중복 복사 없음)', (await page.locator('#lrToast').innerText()).includes('이미 등록 항목이 있습니다') && (await page.locator('#lrList .lr-item').count()) === 7);
  /* 자동 저장 확인 */
  await page.waitForFunction(() => {
    const st = document.getElementById('lrSaveState');
    return st && /계정 DB에 저장됨|계정 DB 표 없음|저장 대기/.test(st.textContent || '');
  }, null, { timeout: 6000 });
  await page.waitForTimeout(600);
  const row27 = db.rows.find((r) => r.period_year === 2027 && r.period_half === 'H1');
  check('2027 H1 자동 저장 → 기간별 별도 행(총 2행)', db.rows.length === 2 && !!row27 && row27.data.items.length === 7 && row27.data.items.every((it) => it.status === 'unassessed'));

  /* 반기 추이 비교에 두 기간(2026 H2 50% · 2027 H1 —) 표시 */
  const trendRows2 = await page.locator('#lrTrend .lr-trend-row:not(.lr-trend-head)').allInnerTexts();
  check('추이 비교에 2026 H2 · 2027 H1 두 기간 표시', trendRows2.length === 2 && trendRows2[0].includes('2026년 하반기(H2)') && trendRows2[1].includes('2027년 상반기(H1)'), trendRows2.join(' | ').replace(/\n/g, ' '));
  await page.selectOption('#lrYear', '2026');
  await page.click('.lr-half-btn[data-lr-val="H2"]');
  await page.waitForTimeout(200);
  check('2026 H2 복귀 → 7건 · 50% 유지', (await page.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '7건' && (await page.locator('#lrKpiRate').innerText()).replace(/\s+/g, '') === '50%');

  /* ======================================================================== */
  section('4) Excel(.xlsx) · CSV · JSON · PDF(인쇄) 내보내기');
  /* Excel */
  const [dlX] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#lrXlsxBtn')]);
  const xName = dlX.suggestedFilename();
  const xPath = path.join(OUT_DIR, 'sample-export.xlsx');
  await dlX.saveAs(xPath);
  const xBuf = fs.readFileSync(xPath);
  check('Excel 파일명(.xlsx · 기간 포함)', /^HSE_법규등록부_2026_H2_\d{8}\.xlsx$/.test(xName), xName);
  check('Excel PK 시그니처 · 4KB 이상', xBuf[0] === 0x50 && xBuf[1] === 0x4B && xBuf.length > 4096, String(xBuf.length));
  let xlOk = false, xlDetail = '';
  try {
    const py = `import openpyxl,json,sys\nwb=openpyxl.load_workbook(sys.argv[1])\nws=wb['준수평가 요약']\nd=wb['법규등록부·준수평가 상세']\ni=wb['개선조치(미준수) 목록']\nrows={}\nfor r in ws.iter_rows(values_only=True):\n    if r and r[0]: rows[str(r[0])]=r[1]\nprint(json.dumps({'sheets':wb.sheetnames,'total':rows.get('총 등록 항목'),'app':rows.get('해당'),'na':rows.get('비해당'),'comp':rows.get('준수'),'part':rows.get('일부미흡'),'rate':rows.get('준수율(%)'),'drows':d.max_row,'dcols':d.max_column,'d1':d.cell(2,2).value,'d2':d.cell(2,3).value,'istatus':d.cell(3,9).value,'iact':d.cell(3,13).value,'irows':i.max_row,'a3':ws.cell(3,5).value}, ensure_ascii=False))`;
    const out = execFileSync('python3', ['-c', py, xPath], { encoding: 'utf8' }).trim();
    const info = JSON.parse(out);
    xlOk = info.sheets.length === 3 && info.sheets[0] === '준수평가 요약' && info.sheets[1] === '법규등록부·준수평가 상세' && info.sheets[2] === '개선조치(미준수) 목록'
      && info.total === 7 && info.app === 6 && info.na === 1 && info.comp === 1 && info.part === 1 && info.rate === 50
      && info.drows === 8 && info.dcols === 14 && info.d1 === '화학물질관리법' && info.d2 === '화관법' && info.istatus === '일부미흡' && info.iact === '하반기 보충교육 실시 및 이수 확인'
      && info.irows === 2 && String(info.a3 || '').includes('중대재해처벌법 시행령 제5조 제2항');
    xlDetail = out;
  } catch (e) { xlDetail = 'openpyxl 실패: ' + String(e.message || e).slice(0, 120); }
  check('Excel openpyxl 검증: 시트 3개 · 요약 수치(7/6/1/1/1/50%) · 상세 8행×14열 · 개선조치 2행 · 법적 근거', xlOk, xlDetail);

  /* CSV */
  const [dlC] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#lrCsvBtn')]);
  const cName = dlC.suggestedFilename();
  const cPath = path.join(OUT_DIR, 'sample-export.csv');
  await dlC.saveAs(cPath);
  const cBuf = fs.readFileSync(cPath);
  const cText = cBuf.toString('utf8');
  check('CSV 파일명(.csv · 기간 포함)', /^HSE_법규등록부_2026_H2_\d{8}\.csv$/.test(cName), cName);
  check('CSV UTF-8 BOM(EF BB BF)', cBuf[0] === 0xEF && cBuf[1] === 0xBB && cBuf[2] === 0xBF);
  const cLines = cText.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  check('CSV 헤더 14열 · 데이터 7행(총 8줄)', cLines.length === 8 && cLines[0].split(',').length === 14 && cLines[0].startsWith('연번,법령명,약칭,조항·핵심의무'), String(cLines.length));
  check('CSV 에 일부미흡·개선조치·비해당 포함', cText.includes('일부미흡') && cText.includes('하반기 보충교육 실시 및 이수 확인') && cText.includes('비해당'));

  /* JSON */
  const [dlJ] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#lrJsonExportBtn')]);
  const jPath = path.join(OUT_DIR, 'sample-backup.json');
  await dlJ.saveAs(jPath);
  const jObj = JSON.parse(fs.readFileSync(jPath, 'utf8'));
  check('JSON 백업: 스키마 · 기간 · 7항목 · 법적 근거', jObj.schema === 'hse-legal-register-v1' && jObj.period.year === 2026 && jObj.period.half === 'H2' && jObj.period.items.length === 7 && String(jObj.legalBasis).includes('중대재해처벌법 시행령 제5조 제2항'));

  /* PDF 인쇄 */
  await page.click('#lrPrintBtn');
  await page.waitForTimeout(250);
  const printState = await page.evaluate(() => {
    const root = document.getElementById('lrPrintRoot');
    return { exists: !!root, len: root ? root.innerHTML.length : 0, html: root ? root.innerHTML : '', printing: document.body.classList.contains('lr-printing') };
  });
  check('PDF 인쇄 준비: #lrPrintRoot 생성 · body.lr-printing', printState.exists && printState.len > 3000 && printState.printing, String(printState.len));
  check('인쇄 보고서: 제목·기간·사업장명·법적 근거·ISO', printState.html.includes('HSE 법규등록부 및 법규준수평가 보고서') && printState.html.includes('2026년 하반기(H2)') && printState.html.includes('테스트 공장') && printState.html.includes('중대재해처벌법 시행령 제5조 제2항 제1호·제2호(법 제4조 제1항 제4호)') && printState.html.includes('ISO 45001 · ISO 14001'));
  check('인쇄 보고서: 요약 수치 7·6·50%·1 · 개선조치 기재', printState.html.includes('>7<') && printState.html.includes('50%') && printState.html.includes('하반기 보충교육 실시 및 이수 확인'));
  check('인쇄 보고서: 5개 절(개요·법령별·추이·상세·개선조치)', ['1. 평가 개요', '2. 법령별 준수율', '3. 반기 추이 비교', '4. 법규등록부 · 준수평가 상세', '5. 개선조치 목록'].every((t) => printState.html.includes(t)));
  await page.emulateMedia({ media: 'print' });
  const printVis = await page.evaluate(() => {
    const root = document.getElementById('lrPrintRoot');
    const panel = document.getElementById('panel-checklist');
    const main = document.querySelector('.mx-home, main, #app') || panel.parentElement;
    const vis = (el) => (el && el.checkVisibility ? el.checkVisibility() : (el ? el.getBoundingClientRect().height > 0 : false));
    return { rootDisp: getComputedStyle(root).display, rootVis: vis(root), panelVis: vis(panel), parentVis: vis(panel.parentElement), rootH: root.getBoundingClientRect().height };
  });
  check('인쇄 미디어: #lrPrintRoot 만 표시 · 기존 패널·조상 숨김', printVis.rootDisp === 'block' && printVis.rootVis === true && printVis.panelVis === false && printVis.parentVis === false && printVis.rootH > 500, JSON.stringify(printVis));
  const pdfPath = path.join(OUT_DIR, 'sample-report-a4.pdf');
  try {
    await page.pdf({ path: pdfPath, format: 'A4', printBackground: true, margin: { top: '11mm', bottom: '12mm', left: '10mm', right: '10mm' } });
  } catch (e) { console.log('  (page.pdf 오류: ' + String(e.message || e).slice(0, 100) + ')'); }
  await page.emulateMedia({ media: 'screen' });
  const pdfBuf = fs.existsSync(pdfPath) ? fs.readFileSync(pdfPath) : null;
  check('A4 PDF 생성(%PDF · 20KB 이상)', !!pdfBuf && pdfBuf.slice(0, 4).toString() === '%PDF' && pdfBuf.length > 20000, pdfBuf ? String(pdfBuf.length) : 'none');
  try {
    const pdfTxt = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' });
    check('PDF 본문에 보고서 제목·법적 근거·ISO·사업장명·개선조치', pdfTxt.includes('HSE 법규등록부 및 법규준수평가 보고서') && pdfTxt.includes('중대재해처벌법 시행령 제5조 제2항 제1호') && pdfTxt.includes('ISO 45001') && pdfTxt.includes('테스트 공장') && pdfTxt.includes('하반기 보충교육'), pdfTxt.length + ' chars');
  } catch (e) { console.log('  (pdftotext 확인 생략: ' + String(e.message || e).slice(0, 60) + ')'); }

  /* 스크린샷(데스크톱 · 정회원) — 토스트가 사라진 뒤 */
  await page.emulateMedia({ media: 'screen' });
  await page.waitForTimeout(4500);
  await page.evaluate(() => { const el = document.getElementById('chkSubLegal'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 150); });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT_DIR, 'desktop-1440-member.png') });
  await page.locator('#chkSubLegal .lr-card').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-member-panel.png') });
  check('데스크톱 정회원 스크린샷 저장', fs.existsSync(path.join(OUT_DIR, 'desktop-1440-member.png')) && fs.statSync(path.join(OUT_DIR, 'desktop-1440-member.png')).size > 10000);

  /* 계정 DB 표 없음(오류) → 기기 보관함 fallback */
  const dbFail = makeDb();
  const ctxFail = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctxFail.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
  await ctxFail.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST205', message: "Could not find the table 'public.hse_legal_registers' in the schema cache" }) }));
  const pF = await ctxFail.newPage();
  const fErrors = [];
  pF.on('pageerror', (e) => fErrors.push(String(e && e.message || e)));
  await pF.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
  await pF.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
  await loginMember(pF);
  await pF.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
  await pF.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /보관함|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
  await pF.waitForTimeout(300);
  check('계정 DB 표 없음 → 기기 보관함 안내(저장 상태 경고)', (await pF.locator('#lrSaveState').innerText()).includes('이 기기 보관함'), await pF.locator('#lrSaveState').innerText());
  await pF.selectOption('#lrEmployees', '5-49');
  await pF.click('.lr-prof-toggle[data-lr-key="psm"]');
  await pF.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');
  await pF.waitForTimeout(300);
  await pF.click('#lrSaveBtn');
  await pF.waitForTimeout(600);
  const localSaved = await pF.evaluate((uid) => {
    const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uid).slice(0, 80) + '.v1');
    if (!raw) return null;
    const o = JSON.parse(raw);
    return Object.values(o.periods || {})[0] || null;
  }, TEST_UID);
  check('표 없음 fallback: 이 기기 계정 보관함(localStorage)에 저장', !!localSaved && localSaved.items.length === 5, localSaved ? String(localSaved.items.length) : 'null');
  check('fallback 페이지 JS 오류 0', fErrors.length === 0, fErrors.join(' | ').slice(0, 200));
  await ctxFail.close();

  /* ======================================================================== */
  section('5) 모바일 390×844 — 가로 넘침 0 · 레이아웃 · 잠금/활성');
  const ctxM = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true });
  const dbM = makeDb();
  await routeSupabase(ctxM, dbM);
  const pm = await ctxM.newPage();
  const mErrors = [];
  pm.on('pageerror', (e) => mErrors.push(String(e && e.message || e)));
  await pm.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
  await pm.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
  await pm.waitForSelector('#lrKpiTotal', { timeout: 15000 });
  const ovM = await pm.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bodyW: document.body.scrollWidth }));
  check('모바일 게스트 390px 가로 넘침 0', ovM.sw <= ovM.iw + 1 && ovM.bodyW <= ovM.iw + 1, JSON.stringify(ovM));
  const boxM = await pm.locator('#chkSubLegal').boundingBox();
  check('모바일 법규등록부 패널이 화면 안', boxM && boxM.x >= -1 && boxM.x + boxM.width <= 391, JSON.stringify(boxM));
  const kpiCols = await pm.evaluate(() => getComputedStyle(document.querySelector('.lr-kpis')).gridTemplateColumns.split(' ').length);
  check('모바일 KPI 2열 배치', kpiCols === 2, String(kpiCols));
  check('모바일 예시 배지·로그인 버튼 표시', (await pm.locator('#lrGuestBanner .lr-sample-badge').innerText()).includes('법규등록부·준수평가 예시'));
  await pm.evaluate(() => { const el = document.querySelector('#panel-checklist'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 128); });
  await pm.waitForTimeout(250);
  await pm.screenshot({ path: path.join(OUT_DIR, 'mobile-390-guest.png') });
  check('모바일 게스트 스크린샷 저장', fs.existsSync(path.join(OUT_DIR, 'mobile-390-guest.png')) && fs.statSync(path.join(OUT_DIR, 'mobile-390-guest.png')).size > 10000);

  await loginMember(pm);
  await pm.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
  await pm.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB|보관함/.test(st.textContent || ''); }, null, { timeout: 8000 });
  await pm.waitForTimeout(200);
  await pm.selectOption('#lrEmployees', '5-49');
  await pm.click('.lr-prof-toggle[data-lr-key="chemicals"]');
  await pm.click('#lrRecBox [data-lr-rec="cca"] [data-lr-act="add-law"]');
  await pm.waitForTimeout(250);
  check('모바일 정회원: 화관법 5건 등록 표시', (await pm.locator('#lrList .lr-item').count()) === 5 && (await pm.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '5건');
  await pm.locator('#lrList .lr-item').first().locator('[data-lr-act="status"][data-lr-val="compliant"]').click();
  await pm.waitForTimeout(200);
  const ovM2 = await pm.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bodyW: document.body.scrollWidth }));
  check('모바일 정회원(항목 5건·입력칸) 가로 넘침 0', ovM2.sw <= ovM2.iw + 1 && ovM2.bodyW <= ovM2.iw + 1, JSON.stringify(ovM2));
  const segWrap = await pm.evaluate(() => {
    const c = document.querySelector('#lrList .lr-item');
    const r = c.getBoundingClientRect();
    return { left: r.left, right: r.right, iw: window.innerWidth };
  });
  check('모바일 항목 카드가 화면 안에 들어옴', segWrap.left >= -1 && segWrap.right <= segWrap.iw + 1, JSON.stringify(segWrap));
  await pm.waitForTimeout(4500);
  await pm.evaluate(() => { const el = document.querySelector('#lrSummary'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 140); });
  await pm.waitForTimeout(300);
  await pm.screenshot({ path: path.join(OUT_DIR, 'mobile-390-member.png') });
  check('모바일 정회원 스크린샷 저장', fs.existsSync(path.join(OUT_DIR, 'mobile-390-member.png')) && fs.statSync(path.join(OUT_DIR, 'mobile-390-member.png')).size > 10000);
  const [dlM] = await Promise.all([pm.waitForEvent('download', { timeout: 15000 }), pm.click('#lrCsvBtn')]);
  check('모바일 CSV 다운로드 동작', /^HSE_법규등록부_2026_H2_\d{8}\.csv$/.test(dlM.suggestedFilename()), dlM.suggestedFilename());
  check('모바일 페이지 JS 오류 0', mErrors.length === 0, mErrors.join(' | ').slice(0, 200));
  await ctxM.close();

  check('데스크톱 페이지 JS 오류 0(최종)', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 200));
  await ctxD.close();

  /* ======================================================================== */
  section('6) 회귀 — 반기 전환 저장 경합(타이머 오저장 방지) · 미동기화 편집 보존 · localStorage 실패 · 계정 전환');

  /* 6a) 빠른 편집 직후 반기 전환 — 타이머가 현재 기간(cur())이 아니라 편집한 기간을 저장해야 한다 */
  {
    const dbR = makeDb();
    const ctxR = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await routeSupabase(ctxR, dbR);
    const pr = await ctxR.newPage();
    const rErrors = [];
    pr.on('pageerror', (e) => rErrors.push(String(e && e.message || e)));
    await pr.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pr.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pr);
    await pr.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pr.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pr.waitForTimeout(200);
    check('6a 시작: 2026년 하반기(H2) · 빈 등록부', (await pr.locator('#lrPeriodLabel').innerText()).includes('2026년 하반기(H2)') && (await pr.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '0건');

    /* 2026 H2에서 산안법 5건 등록 → 곧바로(디바운스 900ms 전에) 상반기 H1로 전환 */
    await pr.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');
    await pr.waitForTimeout(40);
    await pr.click('.lr-half-btn[data-lr-val="H1"]');
    await pr.waitForTimeout(120);
    check('6a: 타이머 실행 전에 H1로 전환됨', (await pr.locator('#lrPeriodLabel').innerText()).includes('2026년 상반기(H1)') && (await pr.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '0건');
    /* H1에서 항목 1건 추가 */
    await pr.click('#lrCatalog > summary');
    await pr.fill('#lrCustomLaw', 'H1 전용 규정');
    await pr.fill('#lrCustomReq', 'H1 기간에만 있는 의무');
    await pr.click('[data-lr-act="add-custom"]');
    await pr.click('#lrCatalog > summary');
    await pr.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /계정 DB에 저장됨/.test(st.textContent || ''); }, null, { timeout: 6000 }).catch(() => {});
    await pr.waitForTimeout(1400);   /* 디바운스 경과 뒤에도 확인 */
    const rowH2 = dbR.rows.find((r) => r.period_year === 2026 && r.period_half === 'H2');
    const rowH1 = dbR.rows.find((r) => r.period_year === 2026 && r.period_half === 'H1');
    check('6a: 원래 기간(2026 H2)에 산안법 5건이 저장됨 — 전환으로 인한 유실·오저장 없음', !!rowH2 && rowH2.data.items.length === 5 && rowH2.data.items.every((it) => it.lawId === 'osh'), JSON.stringify(rowH2 ? rowH2.data.items.map((it) => it.lawId) : null));
    check('6a: 2026 H1에는 H1에서 추가한 1건만 저장 — 다른 기간 데이터 섞임 없음', !!rowH1 && rowH1.data.items.length === 1 && rowH1.data.items[0].lawName === 'H1 전용 규정', JSON.stringify(rowH1 ? rowH1.data.items.map((it) => it.lawName) : null));
    check('6a: 화면은 H1 1건 유지 · 저장 상태 "계정 DB에 저장됨"', (await pr.locator('#lrPeriodLabel').innerText()).includes('2026년 상반기(H1)') && (await pr.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '1건' && (await pr.locator('#lrSaveState').innerText()).includes('계정 DB에 저장됨'));
    /* 2026 H2로 되돌아가면 원래 편집 5건이 보인다 */
    await pr.click('.lr-half-btn[data-lr-val="H2"]');
    await pr.waitForTimeout(150);
    check('6a: H2로 복귀 → 저장된 산안법 5건 표시', (await pr.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '5건' && (await pr.locator('#lrList').innerText()).includes('산업안전보건법'));
    check('6a: 페이지 JS 오류 0', rErrors.length === 0, rErrors.join(' | ').slice(0, 200));
    await ctxR.close();
  }

  /* 6b) 계정 DB 로드가 이 기기의 미동기화 편집을 무조건 덮어쓰지 않는다 */
  {
    const dbU = makeDb();
    dbU.rows.push({
      id: 'row-remote', user_id: TEST_UID, period_year: 2026, period_half: 'H2',
      data: { year: 2026, half: 'H2', info: { siteName: '원격 사업장', evaluator: '', dept: '' }, profile: {}, items: [
        { id: 'remote:1', lawId: 'osh', lawName: '산업안전보건법', lawShort: '산안법', source: 'custom', ref: '', title: '', requirement: '원격에만 있던 예전 항목', applicability: 'applicable', status: 'compliant', evalDate: '2026-12-01', owner: '', evidence: '', actionPlan: '', dueDate: '' }
      ], updatedAt: '2026-12-20T01:00:00.000Z' },
      updated_at: '2026-12-20T01:00:00.000Z'
    });
    const ctxU = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await routeSupabase(ctxU, dbU);
    const pu = await ctxU.newPage();
    const uErrors = [];
    pu.on('pageerror', (e) => uErrors.push(String(e && e.message || e)));
    await pu.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pu.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await pu.evaluate((uid) => {
      const key = 'hsehub.legalreg.local.u.' + encodeURIComponent(uid).slice(0, 80) + '.v1';
      const local = { year: 2026, half: 'H2', info: { siteName: '기기 미동기화 사업장', evaluator: '', dept: '' }, profile: {}, items: [
        { id: 'local:1', lawId: 'osh', lawName: '산업안전보건법', lawShort: '산안법', source: 'custom', ref: '', title: '', requirement: '미동기화 로컬 편집 1', applicability: 'applicable', status: 'compliant', evalDate: '2026-12-29', owner: '', evidence: '', actionPlan: '', dueDate: '' },
        { id: 'local:2', lawId: 'osh', lawName: '산업안전보건법', lawShort: '산안법', source: 'custom', ref: '', title: '', requirement: '미동기화 로컬 편집 2', applicability: 'applicable', status: 'partial', evalDate: '2026-12-29', owner: '', evidence: '', actionPlan: '', dueDate: '' }
      ], updatedAt: '2026-12-29T03:00:00.000Z' };
      localStorage.setItem(key, JSON.stringify({ v: 2, periods: { '2026:H2': local }, meta: { '2026:H2': { unsynced: true, savedAt: '2026-12-29T03:00:00.000Z' } } }));
    }, TEST_UID);
    await loginMember(pu);
    await pu.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pu.waitForFunction(() => document.querySelectorAll('#lrList .lr-item').length === 2, null, { timeout: 8000 }).catch(() => {});
    check('6b: 원격 로드가 로컬 미동기화 편집을 덮어쓰지 않음(2건 · 기기 사업장명 유지)', (await pu.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '2건' && (await pu.locator('#lrInfoSiteName').inputValue()) === '기기 미동기화 사업장' && (await pu.locator('#lrList').innerText()).includes('미동기화 로컬 편집 1'));
    check('6b: 복원 안내 토스트 표시', (await pu.locator('#lrToast').innerText()).includes('미동기화 편집'));
    let pushed = null;
    for (let i = 0; i < 40; i++) {
      pushed = dbU.rows.find((r) => r.period_year === 2026 && r.period_half === 'H2');
      if (pushed && pushed.data.items.length === 2 && pushed.data.info.siteName === '기기 미동기화 사업장') break;
      await pu.waitForTimeout(100);
    }
    check('6b: 보존한 로컬 편집을 계정 DB로 다시 올림(upsert 2건)', !!pushed && pushed.data.items.length === 2 && pushed.data.info.siteName === '기기 미동기화 사업장' && dbU.posts.length >= 1 && dbU.rows.length === 1, `posts=${dbU.posts.length} rows=${dbU.rows.length}`);
    check('6b: 페이지 JS 오류 0', uErrors.length === 0, uErrors.join(' | ').slice(0, 200));
    await ctxU.close();
  }

  /* 6c) localStorage 저장 실패 — 저장됨으로 속이지 않고 실패를 안내하며 dirty 를 유지한다 */
  {
    const ctxL = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxL.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxL.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST205', message: 'no table' }) }));
    await ctxL.addInitScript(() => {
      const orig = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (typeof k === 'string' && k.indexOf('hsehub.legalreg') === 0) throw new Error('QuotaExceededError(test)');
        return orig.apply(this, arguments);
      };
    });
    const pL = await ctxL.newPage();
    const lErrors = [];
    pL.on('pageerror', (e) => lErrors.push(String(e && e.message || e)));
    await pL.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pL.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pL);
    await pL.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pL.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /보관함|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pL.selectOption('#lrEmployees', '5-49');
    await pL.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');
    await pL.waitForTimeout(1200);   /* 자동 저장 시도 → 계정 DB 표 없음 + localStorage 실패 */
    const stL = await pL.locator('#lrSaveState').innerText();
    check('6c: localStorage 실패 + 계정 DB 없음 → 저장 실패 안내(저장됨 표시 안 함)', /저장 실패/.test(stL) && !/저장됨/.test(stL), stL);
    const stLState = await pL.evaluate(() => { const S = window.HLR._state(); return { dirty: S.dirty, failed: S.lastSaveFailed, err: S.lastSaveError, pending: Object.keys(S.pending).length }; });
    check('6c: 상태 — dirty 유지 · lastSaveFailed · 실패 레코드 1건 보존(자동 반복 없음)', stLState.dirty === true && stLState.failed === true && stLState.err === 'local_storage_failed' && stLState.pending === 1, JSON.stringify(stLState));
    await pL.click('#lrSaveBtn');
    await pL.waitForTimeout(300);
    const toastL = await pL.locator('#lrToast').innerText();
    check('6c: 수동 저장 실패 → 토스트 경고(기기 저장소 사용 불가)', toastL.includes('저장하지 못했습니다') && toastL.includes('localStorage'), toastL);
    check('6c: 페이지 JS 오류 0', lErrors.length === 0, lErrors.join(' | ').slice(0, 200));
    await ctxL.close();
  }

  /* 6d) 계정 전환(로그아웃) 중 미저장 편집 보존 → 재로그인 시 복원·재저장 */
  {
    const dbA = makeDb();
    const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await routeSupabase(ctxA, dbA);
    const pa = await ctxA.newPage();
    const aErrors = [];
    pa.on('pageerror', (e) => aErrors.push(String(e && e.message || e)));
    await pa.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pa.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pa);
    await pa.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pa.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pa.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');
    await pa.waitForTimeout(60);   /* 디바운스(900ms) 전에 계정 전환 */
    await pa.evaluate(() => { window.HSEAuth.testSession(null); });
    await pa.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 10000 });
    await pa.waitForTimeout(1100);
    check('6d: 로그아웃 직후 게스트 예시 뷰 · 이전 계정 데이터 DB 쓰기 0', (await pa.locator('#legalRegApp').getAttribute('data-lr-mode')) === 'guest' && dbA.posts.length === 0 && (await pa.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '16건', `posts=${dbA.posts.length}`);
    const localA = await pa.evaluate((uid) => {
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uid).slice(0, 80) + '.v1');
      if (!raw) return null;
      const o = JSON.parse(raw);
      const p = o.periods && o.periods['2026:H2'];
      return { items: p ? p.items.length : 0, unsynced: !!(o.meta && o.meta['2026:H2'] && o.meta['2026:H2'].unsynced) };
    }, TEST_UID);
    check('6d: 전환 전 미저장 편집을 이전 계정 기기 보관함에 미동기화로 보존(5건)', !!localA && localA.items === 5 && localA.unsynced === true, JSON.stringify(localA));
    await loginMember(pa);
    await pa.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pa.waitForFunction(() => document.querySelectorAll('#lrList .lr-item').length === 5, null, { timeout: 8000 }).catch(() => {});
    check('6d: 재로그인 → 기기에 보존된 미저장 편집 5건 복원', (await pa.locator('#lrKpiTotal').innerText()).replace(/\s+/g, '') === '5건');
    let restoredRow = null;
    for (let i = 0; i < 40; i++) {
      restoredRow = dbA.rows.find((r) => r.period_year === 2026 && r.period_half === 'H2');
      if (restoredRow && restoredRow.data.items.length === 5) break;
      await pa.waitForTimeout(100);
    }
    check('6d: 복원한 편집을 계정 DB로 다시 저장(2026 H2 5건 행)', !!restoredRow && restoredRow.data.items.length === 5 && restoredRow.data.items[0].lawId === 'osh', JSON.stringify(restoredRow ? restoredRow.data.items.length : null));
    check('6d: 페이지 JS 오류 0', aErrors.length === 0, aErrors.join(' | ').slice(0, 200));
    await ctxA.close();
  }

  /* 6e) 저장 응답이 오는 사이 계정이 바뀌면 응답을 현재 화면에 반영하지 않고 이전 계정 보관함에 남긴다 */
  {
    const ctxE = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    let ePosts = 0;
    await ctxE.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxE.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      ePosts++;
      await new Promise((r) => setTimeout(r, 700));
      let payload = null; try { payload = JSON.parse(req.postData() || 'null'); } catch (e) { payload = null; }
      const row = Array.isArray(payload) ? payload[0] : payload;
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ user_id: row && row.user_id, period_year: row && row.period_year, period_half: row && row.period_half, data: row && row.data, updated_at: new Date().toISOString() }) });
    });
    const pe = await ctxE.newPage();
    const eErrors = [];
    pe.on('pageerror', (e) => eErrors.push(String(e && e.message || e)));
    await pe.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pe.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pe);
    await pe.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pe.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pe.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');
    await pe.click('#lrSaveBtn');   /* 계정 DB 저장 시작(합성 응답 700ms 지연) */
    await pe.waitForTimeout(120);
    await pe.evaluate(() => { window.HSEAuth.testSession(null); });   /* 응답 오기 전에 로그아웃(계정 전환) */
    await pe.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 10000 });
    await pe.waitForTimeout(900);
    const eq = await pe.evaluate((uid) => {
      const S = window.HLR._state();
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uid).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      return { mode: S.auth.mode, saving: S.saving, lastSavedAt: S.lastSavedAt, lastSavedTo: S.lastSavedTo, localItems: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items.length : 0, unsynced: !!(local && local.meta && local.meta['2026:H2'] && local.meta['2026:H2'].unsynced) };
    }, TEST_UID);
    check('6e: 지연 응답 도착 후 현재(게스트) 화면 상태에 저장됨 표시 안 함', eq.mode === 'guest' && eq.saving === false && eq.lastSavedAt === '' && eq.lastSavedTo === '', JSON.stringify(eq));
    check('6e: 계정 변경 중이던 편집은 이전 계정 보관함에 미동기화로 남음(5건)', eq.localItems === 5 && eq.unsynced === true, JSON.stringify(eq));
    check('6e: 저장 요청 1건 발생 · 페이지 JS 오류 0', ePosts === 1 && eErrors.length === 0, `posts=${ePosts} errs=${eErrors.join(' | ').slice(0, 160)}`);
    await ctxE.close();
  }

  /* 6f) R3 회귀 — 계정 전환 중 localStorage 저장 실패: 대기 편집을 비우지 않고 보존 + lastSaveFailed 유지 */
  {
    const ctxS = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxS.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxS.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST205', message: 'no table' }) }));
    await ctxS.addInitScript(() => {
      const orig = Storage.prototype.setItem;
      window.__failLegalRegStorage = true;
      Storage.prototype.setItem = function (k, v) {
        if (window.__failLegalRegStorage && typeof k === 'string' && k.indexOf('hsehub.legalreg') === 0) throw new Error('QuotaExceededError(test)');
        return orig.apply(this, arguments);
      };
    });
    const pS = await ctxS.newPage();
    const sErrors = [];
    pS.on('pageerror', (e) => sErrors.push(String(e && e.message || e)));
    await pS.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pS.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pS);
    await pS.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pS.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /보관함|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pS.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');
    await pS.waitForTimeout(60);   /* 디바운스(900ms) 전에 계정 전환 */
    await pS.evaluate(() => { window.HSEAuth.testSession(null); });
    await pS.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 10000 });
    await pS.waitForTimeout(300);
    const stS = await pS.evaluate((uid) => {
      const S = window.HLR._state();
      const keys = Object.keys(S.pending);
      const rec = keys.length ? S.pending[keys[0]] : null;
      return {
        mode: S.auth.mode, pendingCount: keys.length, key: rec ? rec.key : '', uid: rec ? rec.uid : '',
        items: rec && rec.snapshot ? rec.snapshot.items.length : 0,
        failed: S.lastSaveFailed, err: S.lastSaveError, to: S.lastSavedTo,
        localRaw: localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uid).slice(0, 80) + '.v1')
      };
    }, TEST_UID);
    check('6f: 계정 전환 중 localStorage 실패 → 대기 편집을 비우지 않고 S.pending 에 유지(5건)', stS.mode === 'guest' && stS.pendingCount === 1 && stS.key === '2026:H2' && stS.uid === TEST_UID && stS.items === 5, JSON.stringify(stS));
    check('6f: lastSaveFailed 유지(무음 유실 없음) · 기기 보관함에는 저장되지 않음', stS.failed === true && stS.err === 'local_storage_failed' && stS.to === 'fail' && stS.localRaw === null, JSON.stringify({ failed: stS.failed, err: stS.err, to: stS.to, local: stS.localRaw }));
    /* 저장소 복구 후 재로그인 → 보존한 대기 편집이 기기 보관함에 저장되고 화면에 복원 */
    await pS.evaluate(() => { window.__failLegalRegStorage = false; });
    await loginMember(pS);
    await pS.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pS.waitForFunction(() => document.querySelectorAll('#lrList .lr-item').length === 5, null, { timeout: 8000 }).catch(() => {});
    const stS2 = await pS.evaluate((uid) => {
      const S = window.HLR._state();
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uid).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      return { pendingCount: Object.keys(S.pending).length, failed: S.lastSaveFailed, localItems: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items.length : 0, kpi: (document.getElementById('lrKpiTotal') || {}).textContent || '' };
    }, TEST_UID);
    check('6f: 저장소 복구 후 재로그인 → 보존한 5건 기기 보관함 저장·화면 복원', stS2.localItems === 5 && stS2.kpi.replace(/\s+/g, '') === '5건' && stS2.failed === false, JSON.stringify(stS2));
    check('6f: 페이지 JS 오류 0', sErrors.length === 0, sErrors.join(' | ').slice(0, 200));
    await ctxS.close();
  }

  /* 6g) R3 회귀 — flushPending await 동안 같은 기간에 더 새로운 편집이 들어오면 이전 rec 로 덮어쓰지 않는다 */
  {
    const ctxG = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    let gPosts = 0;
    await ctxG.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxG.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      gPosts++;
      await new Promise((r) => setTimeout(r, 700));
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'db fail(test)' }) });
    });
    await ctxG.addInitScript(() => {
      const orig = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (typeof k === 'string' && k.indexOf('hsehub.legalreg') === 0) throw new Error('QuotaExceededError(test)');
        return orig.apply(this, arguments);
      };
    });
    const pG = await ctxG.newPage();
    const gErrors = [];
    pG.on('pageerror', (e) => gErrors.push(String(e && e.message || e)));
    await pG.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pG.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pG);
    await pG.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pG.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pG.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');   /* 5건 · seq1 */
    for (let i = 0; i < 60 && gPosts < 1; i++) await pG.waitForTimeout(100);   /* 디바운스 → 계정 DB POST(700ms 지연) 시작 대기 */
    const seqBefore = await pG.evaluate(() => window.HLR._state().pendingSeq);
    /* DB 응답 전에 같은 기간 더 새로운 편집(1번 항목 준수) */
    await pG.locator('#lrList .lr-item').first().locator('[data-lr-act="status"][data-lr-val="compliant"]').click();
    const midState = await pG.evaluate(() => {
      const S = window.HLR._state();
      const keys = Object.keys(S.pending);
      const rec = keys.length ? S.pending[keys[0]] : null;
      return { pendingCount: keys.length, seq: rec ? rec.seq : 0, status: rec && rec.snapshot && rec.snapshot.items[0] ? rec.snapshot.items[0].status : '', flushing: S.flushing };
    });
    await pG.waitForTimeout(1800);   /* 이전 POST 실패(700ms) + 후속 처리 완료 뒤 */
    const gState = await pG.evaluate(() => {
      const S = window.HLR._state();
      const keys = Object.keys(S.pending);
      const rec = keys.length ? S.pending[keys[0]] : null;
      const st = document.getElementById('lrSaveState');
      return {
        pendingCount: keys.length, key: rec ? rec.key : '', seq: rec ? rec.seq : 0,
        status: rec && rec.snapshot && rec.snapshot.items[0] ? rec.snapshot.items[0].status : '',
        failed: S.lastSaveFailed, err: S.lastSaveError, flushing: S.flushing,
        saveText: st ? st.textContent : ''
      };
    });
    check('6g: DB 응답 전 더 새로운 편집(준수)이 seq 더 높은 레코드로 대기', midState.pendingCount === 1 && midState.seq > seqBefore && midState.status === 'compliant' && midState.flushing === true, JSON.stringify({ seqBefore, ...midState }));
    check('6g: 이전 DB·로컬 저장 실패 뒤에도 더 새로운 편집(준수) 레코드 보존 — 이전 rec 로 덮어쓰지 않음', gState.pendingCount === 1 && gState.key === '2026:H2' && gState.seq > seqBefore && gState.status === 'compliant', JSON.stringify(gState));
    check('6g: 저장 실패 상태 유지 · 화면에 저장 실패 안내(성공 표시 없음)', gState.failed === true && gState.err === 'local_storage_failed' && /저장 실패/.test(gState.saveText) && gPosts === 1, `posts=${gPosts} text=${gState.saveText}`);
    check('6g: 페이지 JS 오류 0', gErrors.length === 0, gErrors.join(' | ').slice(0, 200));
    await ctxG.close();
  }

  /* 6h) R3 회귀 — 계정 DB 실패·localStorage 성공 시에도 기기 보관함에 더 새로운 스냅샷을 저장 */
  {
    const ctxH = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    let hPosts = 0;
    await ctxH.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxH.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      hPosts++;
      await new Promise((r) => setTimeout(r, 700));
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'db fail(test)' }) });
    });
    const pH = await ctxH.newPage();
    const hErrors = [];
    pH.on('pageerror', (e) => hErrors.push(String(e && e.message || e)));
    await pH.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pH.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pH);
    await pH.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pH.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pH.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');
    for (let i = 0; i < 60 && hPosts < 1; i++) await pH.waitForTimeout(100);
    await pH.locator('#lrList .lr-item').first().locator('[data-lr-act="status"][data-lr-val="compliant"]').click();
    await pH.waitForTimeout(1800);
    const hState = await pH.evaluate((uid) => {
      const S = window.HLR._state();
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uid).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      const p = local && local.periods && local.periods['2026:H2'];
      const m = local && local.meta && local.meta['2026:H2'];
      return {
        pendingCount: Object.keys(S.pending).length, dirty: S.dirty, failed: S.lastSaveFailed, savedTo: S.lastSavedTo,
        localStatus: p && p.items && p.items[0] ? p.items[0].status : '', localUnsynced: !!(m && m.unsynced), localSeq: m && m.seq ? m.seq : 0,
        saveText: (document.getElementById('lrSaveState') || {}).textContent || ''
      };
    }, TEST_UID);
    check('6h: 기기 보관함 저장본은 더 새로운 편집(준수) · 미동기화 표시 · 대기 0건', hState.localStatus === 'compliant' && hState.localUnsynced === true && hState.pendingCount === 0 && hState.dirty === false && hState.failed === false, JSON.stringify(hState));
    check('6h: 저장 상태는 기기 보관함 저장됨 안내(성공 표시)', hState.savedTo === 'local' && /보관함에 저장됨/.test(hState.saveText) && hPosts === 1, `posts=${hPosts} text=${hState.saveText}`);
    check('6h: 페이지 JS 오류 0', hErrors.length === 0, hErrors.join(' | ').slice(0, 200));
    await ctxH.close();
  }

  /* 6i) R4 회귀 — A 기기 저장 실패 → B 전환 → B 저장 성공: A 메모리 전용 레코드 경고 유지 · B 화면 격리 · 이탈 보호 */
  {
    const TEST_UID_B = '00000000-0000-4000-8000-0000000000bb';
    const rowsI = [];
    const ctxI = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxI.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxI.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      if (req.method() === 'POST' || req.method() === 'PATCH') {
        let payload = null; try { payload = JSON.parse(req.postData() || 'null'); } catch (e) { payload = null; }
        const arr = Array.isArray(payload) ? payload : [payload];
        const row = arr[0] || {};
        if (row.user_id === TEST_UID) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'A write fail(test)' }) });
        const now = new Date().toISOString();
        let saved = null;
        for (const r of arr) {
          const found = rowsI.find((x) => x.user_id === r.user_id && x.period_year === r.period_year && x.period_half === r.period_half);
          if (found) { found.data = r.data; found.updated_at = now; saved = found; }
          else { saved = { id: 'row-i' + (rowsI.length + 1), user_id: r.user_id, period_year: r.period_year, period_half: r.period_half, data: r.data, updated_at: now }; rowsI.push(saved); }
        }
        return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(saved || {}) });
      }
      return route.fulfill({ status: 405, contentType: 'application/json', body: JSON.stringify({ message: 'method not allowed' }) });
    });
    await ctxI.addInitScript(() => {
      const orig = Storage.prototype.setItem;
      window.__failLegalRegStorage = false;
      Storage.prototype.setItem = function (k, v) {
        if (window.__failLegalRegStorage && typeof k === 'string' && k.indexOf('hsehub.legalreg') === 0) throw new Error('QuotaExceededError(test)');
        return orig.apply(this, arguments);
      };
    });
    const pI = await ctxI.newPage();
    const iErrors = [];
    pI.on('pageerror', (e) => iErrors.push(String(e && e.message || e)));
    await pI.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pI.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pI);
    await pI.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pI.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    /* A: localStorage 실패 + 계정 DB 쓰기 실패 상태에서 편집 */
    await pI.evaluate(() => { window.__failLegalRegStorage = true; });
    await pI.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');   /* 5건 */
    await pI.waitForTimeout(1300);
    const aState = await pI.evaluate(() => {
      const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null;
      return { count: keys.length, uid: rec ? rec.uid : '', epoch: rec ? rec.epoch : 0, memoryOnly: rec ? rec.memoryOnly : false, failed: rec ? rec.failed : false, lastSaveFailed: S.lastSaveFailed, memoryOnlyPending: S.memoryOnlyPending };
    });
    check('6i: A 저장 실패 → 대기 레코드에 memoryOnly·failed 표시(메모리에만 있음)', aState.count === 1 && aState.uid === TEST_UID && aState.memoryOnly === true && aState.failed === true && aState.lastSaveFailed === true && aState.memoryOnlyPending === 1, JSON.stringify(aState));
    /* B 로그인(같은 브라우저 localStorage · 다른 계정) */
    await pI.evaluate((uidB) => {
      window.HSEAuth.testSession({ access_token: 'test-token-not-real', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uidB, email: 'test-b@example.invalid', user_metadata: { name: '테스트B' } } }, 'member');
    }, TEST_UID_B);
    await pI.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pI.waitForTimeout(300);
    const bBefore = await pI.evaluate(() => ({ uid: window.HLR._state().auth.uid, kpi: (document.getElementById('lrKpiTotal') || {}).textContent || '', list: (document.getElementById('lrList') || {}).textContent || '', saveText: (document.getElementById('lrSaveState') || {}).textContent || '' }));
    check('6i: B 화면에는 A 레코드를 표시하지 않음(빈 등록부 · A 항목명 없음)', bBefore.uid === TEST_UID_B && bBefore.kpi.replace(/\s+/g, '') === '0건' && !bBefore.list.includes('산업안전보건법'), JSON.stringify({ uid: bBefore.uid, kpi: bBefore.kpi, saveText: bBefore.saveText }));
    check('6i: B 화면 저장 상태에 일반 경고 유지', /저장하지 못한 편집 1건이 이 기기에만 남아 있습니다|저장 실패/.test(bBefore.saveText) && !bBefore.saveText.includes('산업안전'), bBefore.saveText);
    /* B 편집 → B 계정 DB 저장 성공 */
    await pI.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');   /* 5건 */
    for (let i = 0; i < 60 && !rowsI.some((r) => r.user_id === TEST_UID_B); i++) await pI.waitForTimeout(100);
    await pI.waitForTimeout(400);
    const bAfter = await pI.evaluate((uidA) => {
      const S = window.HLR._state(); const keys = Object.keys(S.pending);
      const rawA = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uidA).slice(0, 80) + '.v1');
      return { pendingCount: keys.length, pendingUids: keys.map((k) => S.pending[k].uid), pendingMemoryOnly: keys.map((k) => !!S.pending[k].memoryOnly), dirty: S.dirty, lastSaveFailed: S.lastSaveFailed, memoryOnlyPending: S.memoryOnlyPending, lastSavedTo: S.lastSavedTo, saveText: (document.getElementById('lrSaveState') || {}).textContent || '', kpi: (document.getElementById('lrKpiTotal') || {}).textContent || '', localA: rawA };
    }, TEST_UID);
    const bSaved = rowsI.find((r) => r.user_id === TEST_UID_B);
    check('6i: B 저장 성공(계정 DB B 행 5건 · A 행 0건)', !!bSaved && bSaved.data.items.length === 5 && rowsI.filter((r) => r.user_id === TEST_UID).length === 0, JSON.stringify(rowsI.map((r) => [r.user_id, r.data.items.length])));
    check('6i: B 성공 뒤에도 A 메모리 전용 레코드·공유 실패/경고 상태 유지(무음 소거 없음)', bAfter.pendingCount === 1 && bAfter.pendingUids[0] === TEST_UID && bAfter.pendingMemoryOnly[0] === true && bAfter.memoryOnlyPending === 1 && bAfter.lastSaveFailed === true && /저장하지 못한 편집 1건|저장 실패/.test(bAfter.saveText) && bAfter.lastSavedTo === 'db', JSON.stringify({ pendingCount: bAfter.pendingCount, uid: bAfter.pendingUids[0], memoryOnlyPending: bAfter.memoryOnlyPending, lastSaveFailed: bAfter.lastSaveFailed, lastSavedTo: bAfter.lastSavedTo, saveText: bAfter.saveText }));
    check('6i: A 기기 보관함에는 여전히 저장 안 됨(메모리 전용) · B 등록부는 5건만', bAfter.localA === null && bAfter.kpi.replace(/\s+/g, '') === '5건', `localA=${bAfter.localA ? 'present' : null} kpi=${bAfter.kpi}`);
    /* beforeunload 이탈 경고 · pagehide 때 기기 보관함 재저장 시도(저장소 복구 후) */
    const unloadGuard = await pI.evaluate(() => { const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev); return ev.defaultPrevented; });
    check('6i: 메모리 전용 편집이 남아 있으면 beforeunload 이탈 경고', unloadGuard === true);
    await pI.evaluate(() => { window.__failLegalRegStorage = false; window.dispatchEvent(new Event('pagehide')); });
    const afterHide = await pI.evaluate((uidA) => {
      const S = window.HLR._state();
      const rawA = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uidA).slice(0, 80) + '.v1');
      let local = null; try { local = rawA ? JSON.parse(rawA) : null; } catch (e) { local = null; }
      return { pendingCount: Object.keys(S.pending).length, memoryOnlyPending: S.memoryOnlyPending, failed: S.lastSaveFailed, itemsA: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items.length : 0, unsyncedA: !!(local && local.meta && local.meta['2026:H2'] && local.meta['2026:H2'].unsynced) };
    }, TEST_UID);
    check('6i: pagehide 시 A 레코드를 A 기기 보관함에 재저장(5건·미동기화) → 무음 유실 방지', afterHide.pendingCount === 0 && afterHide.memoryOnlyPending === 0 && afterHide.itemsA === 5 && afterHide.unsyncedA === true && afterHide.failed === false, JSON.stringify(afterHide));
    check('6i: 페이지 JS 오류 0', iErrors.length === 0, iErrors.join(' | ').slice(0, 200));
    await ctxI.close();
  }

  /* 6j) R4 회귀 — A 재로그인(새 epoch) 시 이전 epoch 메모리 레코드를 재바인딩해 실제 계정 DB 저장 */
  {
    const TEST_UID_B2 = '00000000-0000-4000-8000-0000000000bb';
    const rowsJ = [];
    let failAPost = true;
    const ctxJ = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxJ.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxJ.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      let payload = null; try { payload = JSON.parse(req.postData() || 'null'); } catch (e) { payload = null; }
      const arr = Array.isArray(payload) ? payload : [payload];
      const row = arr[0] || {};
      if (row.user_id === TEST_UID && failAPost) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'A write fail(test)' }) });
      const now = new Date().toISOString();
      let saved = null;
      for (const r of arr) {
        const found = rowsJ.find((x) => x.user_id === r.user_id && x.period_year === r.period_year && x.period_half === r.period_half);
        if (found) { found.data = r.data; found.updated_at = now; saved = found; }
        else { saved = { id: 'row-j' + (rowsJ.length + 1), user_id: r.user_id, period_year: r.period_year, period_half: r.period_half, data: r.data, updated_at: now }; rowsJ.push(saved); }
      }
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(saved || {}) });
    });
    await ctxJ.addInitScript(() => {
      const orig = Storage.prototype.setItem;
      window.__failLegalRegStorage = false;
      Storage.prototype.setItem = function (k, v) {
        if (window.__failLegalRegStorage && typeof k === 'string' && k.indexOf('hsehub.legalreg') === 0) throw new Error('QuotaExceededError(test)');
        return orig.apply(this, arguments);
      };
    });
    const pJ = await ctxJ.newPage();
    const jErrors = [];
    pJ.on('pageerror', (e) => jErrors.push(String(e && e.message || e)));
    await pJ.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pJ.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pJ);
    await pJ.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pJ.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pJ.evaluate(() => { window.__failLegalRegStorage = true; });
    await pJ.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');   /* 5건 */
    await pJ.waitForTimeout(1300);
    const jA1 = await pJ.evaluate(() => { const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null; return { count: keys.length, epoch: rec ? rec.epoch : 0, stateEpoch: S.epoch, memoryOnly: rec ? rec.memoryOnly : false }; });
    check('6j: A 1차 세션 저장 실패 → 이전 epoch 메모리 전용 레코드 보존', jA1.count === 1 && jA1.memoryOnly === true && jA1.epoch === jA1.stateEpoch, JSON.stringify(jA1));
    /* B 로그인(기기 저장 실패 유지) → A 재로그인(새 epoch · 기기 저장 여전히 실패 → 보존 실패) */
    await pJ.evaluate((uidB) => {
      window.HSEAuth.testSession({ access_token: 'test-token-not-real', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uidB, email: 'test-b@example.invalid', user_metadata: { name: '테스트B' } } }, 'member');
    }, TEST_UID_B2);
    await pJ.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pJ.waitForTimeout(200);
    const jBeforeReturn = await pJ.evaluate(() => { const S = window.HLR._state(); const keys = Object.keys(S.pending); return { uid: S.auth.uid, count: keys.length, memoryOnlyPending: S.memoryOnlyPending, epochs: keys.map((k) => S.pending[k].epoch), stateEpoch: S.epoch }; });
    check('6j: B 전환 중 기기 저장 실패 → A 레코드 보존(메모리 전용)', jBeforeReturn.uid === TEST_UID_B2 && jBeforeReturn.count === 1 && jBeforeReturn.memoryOnlyPending === 1 && jBeforeReturn.epochs[0] === jA1.epoch, JSON.stringify(jBeforeReturn));
    failAPost = false;
    await loginMember(pJ);   /* A 재로그인 → 새 epoch */
    await pJ.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pJ.waitForFunction(() => { const S = window.HLR._state(); if (S.auth.uid !== '00000000-0000-4000-8000-0000000000aa') return false; const keys = Object.keys(S.pending); return keys.length === 1 && S.pending[keys[0]].epoch === S.epoch; }, null, { timeout: 8000 }).catch(() => {});
    const jRebound = await pJ.evaluate(() => { const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null; return { count: keys.length, epoch: rec ? rec.epoch : 0, stateEpoch: S.epoch, toast: (document.getElementById('lrToast') || {}).textContent || '' }; });
    check('6j: A 재로그인 직후 대기 레코드가 현재 epoch 로 재바인딩됨(이전 epoch stale 오판 방지)', jRebound.count === 1 && jRebound.epoch === jRebound.stateEpoch, JSON.stringify(jRebound));
    /* 복원 안내 직후 기기 저장소 복구 → 900ms 뒤 flush 시도 */
    await pJ.evaluate(() => { window.__failLegalRegStorage = false; });
    for (let i = 0; i < 60 && !rowsJ.some((r) => r.user_id === TEST_UID); i++) await pJ.waitForTimeout(100);
    await pJ.waitForTimeout(300);
    const jAfter = await pJ.evaluate((uidA) => {
      const S = window.HLR._state();
      const keys = Object.keys(S.pending);
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uidA).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      return { pendingCount: keys.length, lastSaveFailed: S.lastSaveFailed, lastSavedTo: S.lastSavedTo, memoryOnlyPending: S.memoryOnlyPending, saveText: (document.getElementById('lrSaveState') || {}).textContent || '', localItems: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items.length : 0 };
    }, TEST_UID);
    const rowA = rowsJ.find((r) => r.user_id === TEST_UID);
    check('6j: A 재로그인 후 이전 epoch 레코드를 현재 epoch 로 재바인딩해 실제 계정 DB 저장(5건)', !!rowA && rowA.data.items.length === 5 && rowA.data.items.every((it) => it.lawId === 'osh') && rowsJ.filter((r) => r.user_id === TEST_UID).length === 1, JSON.stringify(rowsJ.map((r) => [r.user_id, r.data.items.length])));
    check('6j: 복원 완료 뒤 대기 0건 · 실패 상태 해제 · 저장 상태는 계정 DB 저장됨', jAfter.pendingCount === 0 && jAfter.lastSaveFailed === false && jAfter.memoryOnlyPending === 0 && jAfter.lastSavedTo === 'db' && /계정 DB에 저장됨/.test(jAfter.saveText), JSON.stringify(jAfter).slice(0, 400));
    check('6j: 페이지 JS 오류 0', jErrors.length === 0, jErrors.join(' | ').slice(0, 200));
    await ctxJ.close();
  }

  /* 6k) R5 회귀 — A 재로그인(새 epoch) 재바인딩 직후 900ms 대기 중에도 memoryOnly·failed 유지 · beforeunload 경고 · pagehide 재저장 시도 */
  {
    const TEST_UID_B3 = '00000000-0000-4000-8000-0000000000bb';
    const rowsK = [];
    let kAPosts = 0;
    const ctxK = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxK.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxK.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      let payload = null; try { payload = JSON.parse(req.postData() || 'null'); } catch (e) { payload = null; }
      const arr = Array.isArray(payload) ? payload : [payload];
      const row = arr[0] || {};
      if (row.user_id === TEST_UID) { kAPosts++; return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'A write fail(test)' }) }); }
      const now = new Date().toISOString();
      let saved = null;
      for (const r of arr) {
        const found = rowsK.find((x) => x.user_id === r.user_id && x.period_year === r.period_year && x.period_half === r.period_half);
        if (found) { found.data = r.data; found.updated_at = now; saved = found; }
        else { saved = { id: 'row-k' + (rowsK.length + 1), user_id: r.user_id, period_year: r.period_year, period_half: r.period_half, data: r.data, updated_at: now }; rowsK.push(saved); }
      }
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(saved || {}) });
    });
    await ctxK.addInitScript(() => {
      const orig = Storage.prototype.setItem;
      window.__failLegalRegStorage = false;
      Storage.prototype.setItem = function (k, v) {
        if (window.__failLegalRegStorage && typeof k === 'string' && k.indexOf('hsehub.legalreg') === 0) throw new Error('QuotaExceededError(test)');
        return orig.apply(this, arguments);
      };
    });
    const pK = await ctxK.newPage();
    const kErrors = [];
    pK.on('pageerror', (e) => kErrors.push(String(e && e.message || e)));
    await pK.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pK.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pK);
    await pK.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pK.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pK.evaluate(() => { window.__failLegalRegStorage = true; });
    await pK.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');   /* 5건 */
    await pK.waitForTimeout(1300);   /* 자동 저장 실패 → A memoryOnly 레코드 */
    const kA1 = await pK.evaluate(() => { const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null; return { count: keys.length, memoryOnly: rec ? rec.memoryOnly : false, failed: rec ? rec.failed : false, epoch: rec ? rec.epoch : 0, stateEpoch: S.epoch }; });
    check('6k 시작: A 저장 실패 → memoryOnly·failed 레코드 1건(현재 epoch)', kA1.count === 1 && kA1.memoryOnly === true && kA1.failed === true && kA1.epoch === kA1.stateEpoch, JSON.stringify(kA1));
    /* B 로그인(기기 저장 실패 유지) → A 레코드 보존(메모리 전용) */
    await pK.evaluate((uidB) => {
      window.HSEAuth.testSession({ access_token: 'test-token-not-real', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uidB, email: 'test-b@example.invalid', user_metadata: { name: '테스트B' } } }, 'member');
    }, TEST_UID_B3);
    await pK.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pK.waitForFunction(() => { const S = window.HLR._state(); return S.auth.uid === '00000000-0000-4000-8000-0000000000bb' && S.dbState === 'ok'; }, null, { timeout: 8000 });
    /* A 재로그인(새 epoch, 기기 저장 여전히 실패) → 재바인딩 직후 900ms 저장 타이머 전에 확인 */
    await loginMember(pK);
    await pK.waitForFunction(() => { const S = window.HLR._state(); if (S.auth.uid !== '00000000-0000-4000-8000-0000000000aa') return false; const keys = Object.keys(S.pending); return keys.length === 1 && S.pending[keys[0]].epoch === S.epoch && S.dbState === 'ok'; }, null, { timeout: 8000 });
    const kWait = await pK.evaluate(() => {
      const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null;
      const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev);
      return { count: keys.length, epoch: rec ? rec.epoch : 0, stateEpoch: S.epoch, memoryOnly: rec ? rec.memoryOnly : false, failed: rec ? rec.failed : false, memoryOnlyPending: S.memoryOnlyPending, lastSaveFailed: S.lastSaveFailed, saving: S.saving, unloadPrevented: ev.defaultPrevented, saveText: (document.getElementById('lrSaveState') || {}).textContent || '' };
    });
    check('6k: 재로그인 재바인딩 직후 900ms 대기 중 — memoryOnly·failed 유지 · memoryOnlyPending 1 · lastSaveFailed 유지', kWait.count === 1 && kWait.epoch === kWait.stateEpoch && kWait.memoryOnly === true && kWait.failed === true && kWait.memoryOnlyPending === 1 && kWait.lastSaveFailed === true && kWait.saving === false, JSON.stringify(kWait).slice(0, 400));
    check('6k: 대기 중에도 memoryOnly 경고가 최우선 표시(일반 저장 실패 문구에 가려지지 않음)', /저장하지 못한 편집 1건이 이 기기에만 남아 있습니다/.test(kWait.saveText) && !kWait.saveText.includes('계정 DB에도 이 기기 보관함에도'), kWait.saveText);
    check('6k: 대기 중 beforeunload 이탈 경고(preventDefault) 동작', kWait.unloadPrevented === true);
    /* pagehide: 기기 저장소가 계속 실패하면 레코드를 지우지 않고 유지(재저장 시도) */
    const kHideFail = await pK.evaluate(() => {
      window.dispatchEvent(new Event('pagehide'));
      const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null;
      return { count: keys.length, memoryOnly: rec ? rec.memoryOnly : false, memoryOnlyPending: S.memoryOnlyPending, lastSaveFailed: S.lastSaveFailed };
    });
    check('6k: pagehide 시도(저장 실패 지속) → 레코드 유지 · memoryOnly·경고 유지(무음 유실 없음)', kHideFail.count === 1 && kHideFail.memoryOnly === true && kHideFail.memoryOnlyPending === 1 && kHideFail.lastSaveFailed === true, JSON.stringify(kHideFail));
    /* 저장소 복구 후 pagehide → 이 기기 보관함에 재저장되고 대기 해제 */
    const kPostsBefore = kAPosts;
    const kHideOk = await pK.evaluate((uidA) => {
      window.__failLegalRegStorage = false;
      window.dispatchEvent(new Event('pagehide'));
      const S = window.HLR._state();
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uidA).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      return { count: Object.keys(S.pending).length, memoryOnlyPending: S.memoryOnlyPending, lastSaveFailed: S.lastSaveFailed, items: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items.length : 0, unsynced: !!(local && local.meta && local.meta['2026:H2'] && local.meta['2026:H2'].unsynced) };
    }, TEST_UID);
    check('6k: 저장소 복구 후 pagehide → 이 기기 보관함에 5건·미동기화 저장 · 대기 0 · 경고 해제', kHideOk.count === 0 && kHideOk.memoryOnlyPending === 0 && kHideOk.lastSaveFailed === false && kHideOk.items === 5 && kHideOk.unsynced === true, JSON.stringify(kHideOk));
    await pK.waitForTimeout(1200);
    check('6k: 저장소 복구·pagehide 저장 뒤 900ms 타이머가 지나도 A DB 재시도 0 · 대기 0 유지', kAPosts === kPostsBefore && (await pK.evaluate(() => Object.keys(window.HLR._state().pending).length)) === 0, `postsBefore=${kPostsBefore} postsAfter=${kAPosts}`);
    check('6k: 페이지 JS 오류 0', kErrors.length === 0, kErrors.join(' | ').slice(0, 200));
    await ctxK.close();
  }

  /* 6l) R5 회귀 — two-order: 대기 레코드 순서와 무관하게 memoryOnlyPending=1 · 탭 닫기 방지 경고 우선 표시 */
  {
    const TEST_UID_B4 = '00000000-0000-4000-8000-0000000000bb';
    const ctxM = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxM.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxM.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      let payload = null; try { payload = JSON.parse(req.postData() || 'null'); } catch (e) { payload = null; }
      const row = (Array.isArray(payload) ? payload[0] : payload) || {};
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ user_id: row.user_id, period_year: row.period_year, period_half: row.period_half, data: row.data, updated_at: new Date().toISOString() }) });
    });
    const pM = await ctxM.newPage();
    const mErrors = [];
    pM.on('pageerror', (e) => mErrors.push(String(e && e.message || e)));
    await pM.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pM.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pM);
    await pM.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pM.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });

    const readState = () => pM.evaluate(() => {
      const S = window.HLR._state();
      const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev);
      return { keys: Object.keys(S.pending).map((k) => k.split('|')[0]), pendingCount: Object.keys(S.pending).length, memoryOnlyPending: S.memoryOnlyPending, dirty: S.dirty, lastSaveFailed: S.lastSaveFailed, unloadPrevented: ev.defaultPrevented, saveText: (document.getElementById('lrSaveState') || {}).textContent || '' };
    });
    const seedPending = (order) => pM.evaluate(({ uidB, order }) => {
      const S = window.HLR._state();
      S.pending = {};   /* 합성 대기 목록 — 레코드 순서만 바꿔 검증한다 */
      S.lastSaveFailed = true; S.lastSaveError = 'local_storage_failed'; S.lastSavedTo = 'fail';
      const uidA = S.auth.uid;
      const snap = () => window.HLR.serializePeriod(window.HLR.emptyPeriod(2026, 'H2'));
      const mkA = () => ({ uid: uidA, key: '2026:H2', year: 2026, half: 'H2', snapshot: snap(), epoch: S.epoch, seq: ++S.pendingSeq, queuedAt: Date.now(), failed: false, memoryOnly: false });
      const mkB = () => ({ uid: uidB, key: '2026:H2', year: 2026, half: 'H2', snapshot: snap(), epoch: 1, seq: ++S.pendingSeq, queuedAt: Date.now(), failed: true, memoryOnly: true, failedAt: Date.now() });
      if (order === 1) { S.pending[uidA + '|2026:H2'] = mkA(); S.pending[uidB + '|2026:H2'] = mkB(); }
      else { S.pending[uidB + '|2026:H2'] = mkB(); S.pending[uidA + '|2026:H2'] = mkA(); }
    }, { uidB: TEST_UID_B4, order });

    /* 순서 1: A 일반 대기 먼저 + B memoryOnly 나중 → 실제 편집 동작(add-law → markDirty)으로 갱신 */
    await seedPending(1);
    await pM.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');
    const o1 = await readState();
    check('6l(순서 1): A 일반 대기 먼저 + B memoryOnly 나중 → memoryOnlyPending 1 (앞 레코드에서 멈추지 않음)', o1.pendingCount === 2 && o1.keys[0] === TEST_UID && o1.keys[1] === TEST_UID_B4 && o1.memoryOnlyPending === 1 && o1.dirty === true, JSON.stringify(o1).slice(0, 300));
    check('6l(순서 1): memoryOnly 경고 우선 표시 + beforeunload 탭 닫기 방지', /저장하지 못한 편집 1건이 이 기기에만 남아 있습니다/.test(o1.saveText) && !o1.saveText.includes('계정 DB에도 이 기기 보관함에도') && o1.unloadPrevented === true, o1.saveText);
    await pM.waitForTimeout(1200);   /* 900ms 저장 시도 정리(A는 계정 DB, B는 기기 보관함) */

    /* 순서 2: B memoryOnly 먼저 + A 일반 대기 나중 → 실제 편집 동작(항목 판정 변경 → markDirty)으로 갱신 */
    await seedPending(2);
    await pM.locator('#lrList .lr-item').first().locator('[data-lr-act="status"][data-lr-val="compliant"]').click();
    const o2 = await readState();
    check('6l(순서 2): B memoryOnly 먼저 + A 일반 대기 나중 → memoryOnlyPending 1', o2.pendingCount === 2 && o2.keys[0] === TEST_UID_B4 && o2.keys[1] === TEST_UID && o2.memoryOnlyPending === 1 && o2.dirty === true, JSON.stringify(o2).slice(0, 300));
    check('6l(순서 2): memoryOnly 경고 우선 표시 + beforeunload 탭 닫기 방지', /저장하지 못한 편집 1건이 이 기기에만 남아 있습니다/.test(o2.saveText) && !o2.saveText.includes('계정 DB에도 이 기기 보관함에도') && o2.unloadPrevented === true, o2.saveText);
    await pM.waitForTimeout(1200);
    check('6l: 페이지 JS 오류 0', mErrors.length === 0, mErrors.join(' | ').slice(0, 200));
    await ctxM.close();
  }

  /* 6m) R6 회귀 — DB 응답 대기(in-flight) 중에도 memoryOnly 레코드를 S.pending 에 고정: beforeunload·pagehide 재저장·중복 전송 0 · 저장소 복구 시 pagehide 내구화 */
  {
    const ctxN = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    let nPosts = 0, holdNext = false, releaseHold = null;
    let held = null;
    const armHold = () => { held = new Promise((resolve) => { releaseHold = resolve; }); };
    await ctxN.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxN.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      nPosts++;
      if (holdNext) { holdNext = false; await held; }
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'write fail(test)' }) });
    });
    await ctxN.addInitScript(() => {
      const orig = Storage.prototype.setItem;
      window.__failLegalRegStorage = false;
      window.__legalRegStorageWrites = 0;
      window.__legalRegStorageFailures = 0;
      Storage.prototype.setItem = function (k, v) {
        if (typeof k === 'string' && k.indexOf('hsehub.legalreg') === 0) {
          window.__legalRegStorageWrites++;
          if (window.__failLegalRegStorage) { window.__legalRegStorageFailures++; throw new Error('QuotaExceededError(test)'); }
        }
        return orig.apply(this, arguments);
      };
    });
    const pN = await ctxN.newPage();
    const nErrors = [];
    pN.on('pageerror', (e) => nErrors.push(String(e && e.message || e)));
    await pN.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pN.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pN);
    await pN.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pN.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pN.evaluate(() => { window.__failLegalRegStorage = true; });
    await pN.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');   /* 5건 → 저장 실패 → memoryOnly 레코드 */
    await pN.waitForTimeout(1300);
    const nSeed = await pN.evaluate(() => { const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null; return { count: keys.length, memoryOnly: rec ? rec.memoryOnly === true : false, failed: rec ? rec.failed === true : false, seq: rec ? rec.seq : 0, uid: rec ? rec.uid : '', epoch: rec ? rec.epoch : 0, stateEpoch: S.epoch }; });
    check('6m 시작: 저장 실패 → memoryOnly·failed 레코드 1건(소유자·epoch·seq)', nSeed.count === 1 && nSeed.memoryOnly === true && nSeed.failed === true && nSeed.uid === TEST_UID && nSeed.epoch === nSeed.stateEpoch && nSeed.seq > 0, JSON.stringify(nSeed));

    /* 첫 자동 저장이 DB 500 으로 실패해 dbState='local' 이므로, 재로그인(새 epoch)으로 dbState 를 ok 로 되돌린 뒤
       재바인딩된 memoryOnly 레코드의 자동 저장(900ms)이 DB 응답을 붙잡은 채 진행되게 한다 —
       이전에는 await commitPending 전에 S.pending[pk] 를 지워 in-flight 동안 보호가 사라졌다 */
    await pN.evaluate(() => { window.HSEAuth.testSession(null); });
    await pN.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 10000 });
    const nPostsBefore = nPosts;
    armHold(); holdNext = true;
    await loginMember(pN);
    await pN.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    for (let i = 0; i < 80 && nPosts < nPostsBefore + 1; i++) await pN.waitForTimeout(100);
    await pN.waitForFunction(() => { const S = window.HLR._state(); return S.saving === true && S.flushing === true; }, null, { timeout: 5000 });
    const nFlight = await pN.evaluate(() => {
      const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null;
      const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev);
      const w0 = window.__legalRegStorageWrites;
      window.dispatchEvent(new Event('pagehide'));   /* 저장소 실패 지속 중 pagehide 재저장 시도 */
      const S2 = window.HLR._state(); const rec2 = keys.length ? S2.pending[keys[0]] : null;
      return { saving: S.saving, flushing: S.flushing, count: keys.length, memoryOnly: rec2 ? rec2.memoryOnly === true : false, memoryOnlyPending: S2.memoryOnlyPending, lastSaveFailed: S2.lastSaveFailed, unloadPrevented: ev.defaultPrevented, inflightCount: Object.keys(S2.inflight).length, inflightSame: !!rec2 && S2.inflight[keys[0]] === rec2, uid: rec2 ? rec2.uid : '', epoch: rec2 ? rec2.epoch : 0, stateEpoch: S2.epoch, seq: rec2 ? rec2.seq : 0, pagehideAttempts: window.__legalRegStorageWrites - w0, pagehideFailures: window.__legalRegStorageFailures, saveText: (document.getElementById('lrSaveState') || {}).textContent || '' };
    });
    check('6m: DB 응답 대기(in-flight) 중에도 memoryOnly 레코드가 S.pending 에 1건 고정 · memoryOnlyPending=1 · saving=true', nFlight.saving === true && nFlight.flushing === true && nFlight.count === 1 && nFlight.memoryOnly === true && nFlight.memoryOnlyPending === 1 && nFlight.lastSaveFailed === true, JSON.stringify(nFlight).slice(0, 400));
    check('6m: in-flight 레코드는 S.inflight 에 같은 객체로 표시 · 소유자·epoch·seq 유지(응답 뒤까지 pin)', nFlight.inflightCount === 1 && nFlight.inflightSame === true && nFlight.uid === TEST_UID && nFlight.epoch === nFlight.stateEpoch && nFlight.seq >= nSeed.seq, JSON.stringify({ inflightCount: nFlight.inflightCount, inflightSame: nFlight.inflightSame, uid: nFlight.uid, epoch: nFlight.epoch, stateEpoch: nFlight.stateEpoch, seq: nFlight.seq }));
    check('6m: in-flight 중 beforeunload 이탈 경고(preventDefault) 동작 — 전송 중 보호 유지', nFlight.unloadPrevented === true);
    check('6m: 저장 중(saving=true)이어도 실제 memoryOnly 데이터가 있으면 경고 우선 표시(P2 — 저장 중…에 가리지 않음)', nFlight.saving === true && nFlight.memoryOnlyPending === 1 && /저장하지 못한 편집 1건이 이 기기에만 남아 있습니다/.test(nFlight.saveText) && nFlight.saveText !== '저장 중…', nFlight.saveText);
    check('6m: in-flight 중 pagehide 가 기기 보관함 재저장 시도(≥1회) · 저장소 실패면 레코드 유지 · memoryOnly·경고 유지', nFlight.pagehideAttempts >= 1 && nFlight.pagehideFailures >= 1 && nFlight.count === 1 && nFlight.memoryOnly === true && nFlight.memoryOnlyPending === 1, JSON.stringify({ attempts: nFlight.pagehideAttempts, failures: nFlight.pagehideFailures, count: nFlight.count, memoryOnly: nFlight.memoryOnly, memPending: nFlight.memoryOnlyPending }).slice(0, 300));

    /* 보류 중 중복 전송 0 확인 — 잠시 기다려도 DB 요청은 여전히 1건뿐 */
    await pN.waitForTimeout(1100);
    const nDup = await pN.evaluate(() => { const S = window.HLR._state(); const keys = Object.keys(S.pending); return { count: keys.length, inflightCount: Object.keys(S.inflight).length, saving: S.saving }; });
    check('6m: 응답 보류 중 중복 전송 0(DB 요청 1건뿐) · 대기 1건 유지', nPosts === nPostsBefore + 1 && nDup.count === 1 && nDup.inflightCount === 1 && nDup.saving === true, `posts=${nPosts} ${JSON.stringify(nDup)}`);

    /* 저장소 복구 후 in-flight 인 채 pagehide → 기기 보관함에 5건 내구 저장 · memoryOnly 해제 · 응답 전까지 레코드는 고정 */
    const nRecover = await pN.evaluate((uidA) => {
      window.__failLegalRegStorage = false;
      window.dispatchEvent(new Event('pagehide'));
      const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev);
      const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null;
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uidA).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      return { count: keys.length, inflightCount: Object.keys(S.inflight).length, saving: S.saving, memoryOnly: rec ? rec.memoryOnly === true : null, durable: rec ? rec.durable === true : false, memoryOnlyPending: S.memoryOnlyPending, lastSaveFailed: S.lastSaveFailed, unloadPrevented: ev.defaultPrevented, items: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items.length : 0, unsynced: !!(local && local.meta && local.meta['2026:H2'] && local.meta['2026:H2'].unsynced) };
    }, TEST_UID);
    check('6m: in-flight 중 저장소 복구 + pagehide → 기기 보관함에 5건 미동기화 저장 · durable=true · memoryOnly 0(보호 경고 해제)', nRecover.items === 5 && nRecover.unsynced === true && nRecover.memoryOnly === false && nRecover.durable === true && nRecover.memoryOnlyPending === 0 && nRecover.count === 1 && nRecover.saving === true, JSON.stringify(nRecover));
    check('6m: 내구 저장 확인 뒤에는 beforeunload 경고 해제(이미 기기에 남음) · 응답 전까지 pending/in-flight 레코드는 고정', nRecover.unloadPrevented === false && nRecover.count === 1 && nRecover.inflightCount === 1, JSON.stringify({ prevented: nRecover.unloadPrevented, count: nRecover.count, inflight: nRecover.inflightCount }));

    /* 붙잡아 둔 DB 응답을 500 실패로 해제 → await 완료 뒤 레코드 정리 · 기기 보관함 보존 */
    releaseHold();
    await pN.waitForFunction(() => { const S = window.HLR._state(); return S.flushing === false && S.saving === false && Object.keys(S.inflight).length === 0 && Object.keys(S.pending).length === 0; }, null, { timeout: 6000 });
    const nDone = await pN.evaluate((uidA) => {
      const S = window.HLR._state();
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uidA).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      return { count: Object.keys(S.pending).length, inflightCount: Object.keys(S.inflight).length, memoryOnlyPending: S.memoryOnlyPending, lastSaveFailed: S.lastSaveFailed, savedTo: S.lastSavedTo, dbState: S.dbState, items: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items.length : 0, unsynced: !!(local && local.meta && local.meta['2026:H2'] && local.meta['2026:H2'].unsynced), saveText: (document.getElementById('lrSaveState') || {}).textContent || '' };
    }, TEST_UID);
    check('6m: 보류 DB 실패 응답 뒤(in-flight 해제) 대기 0 · in-flight 0 · 경고 해제 · 기기 보관함 5건 미동기화 보존', nDone.count === 0 && nDone.inflightCount === 0 && nDone.memoryOnlyPending === 0 && nDone.lastSaveFailed === false && nDone.items === 5 && nDone.unsynced === true && nDone.savedTo === 'local', JSON.stringify(nDone).slice(0, 400));
    check('6m: 응답 보류 동안 추가 DB 요청·재전송 0(총 1건) · 페이지 JS 오류 0', nPosts === nPostsBefore + 1 && nErrors.length === 0, `posts=${nPosts} errors=${nErrors.join(' | ').slice(0, 200)}`);
    await ctxN.close();
  }

  /* 6n) R6 회귀 — in-flight 중 계정 전환: 다른 계정 화면에 내용 미노출 · 이전 계정 레코드 소유자·epoch 유지 · 응답 뒤 복원 */
  {
    const TEST_UID_B5 = '00000000-0000-4000-8000-0000000000bb';
    const ctxO = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    let oPosts = 0, oHoldNext = false, oRelease = null, oHeld = null;
    await ctxO.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxO.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      oPosts++;
      if (oHoldNext) { oHoldNext = false; await oHeld; }
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'write fail(test)' }) });
    });
    await ctxO.addInitScript(() => {
      const orig = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (typeof k === 'string' && k.indexOf('hsehub.legalreg') === 0) throw new Error('QuotaExceededError(test)');
        return orig.apply(this, arguments);
      };
    });
    const pO = await ctxO.newPage();
    const oErrors = [];
    pO.on('pageerror', (e) => oErrors.push(String(e && e.message || e)));
    await pO.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pO.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pO);
    await pO.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pO.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pO.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');   /* A 5건 → 저장 실패 memoryOnly */
    await pO.waitForTimeout(1300);
    await pO.evaluate(() => { window.HSEAuth.testSession(null); });
    await pO.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 10000 });
    oHeld = new Promise((resolve) => { oRelease = resolve; }); oHoldNext = true;
    const oPostsBefore = oPosts;
    await loginMember(pO);
    await pO.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    for (let i = 0; i < 80 && oPosts < oPostsBefore + 1; i++) await pO.waitForTimeout(100);
    await pO.waitForFunction(() => { const S = window.HLR._state(); return S.saving === true && S.flushing === true; }, null, { timeout: 5000 });
    const oA1 = await pO.evaluate(() => { const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null; return { count: keys.length, key: keys[0] || '', uid: rec ? rec.uid : '', epoch: rec ? rec.epoch : 0, seq: rec ? rec.seq : 0, memoryOnly: rec ? rec.memoryOnly === true : false, inflightCount: Object.keys(S.inflight).length }; });
    check('6n 시작: A in-flight memoryOnly 레코드 1건 고정(소유자 A·현재 epoch)', oA1.count === 1 && oA1.uid === TEST_UID && oA1.epoch > 0 && oA1.memoryOnly === true && oA1.inflightCount === 1 && oA1.key === TEST_UID + '|2026:H2', JSON.stringify(oA1));
    /* in-flight 중 B 로그인 — A 레코드가 B 화면·B 보관함에 새지 않아야 한다 */
    await pO.evaluate((uidB) => {
      window.HSEAuth.testSession({ access_token: 'test-token-not-real', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uidB, email: 'test-b@example.invalid', user_metadata: { name: '테스트B' } } }, 'member');
    }, TEST_UID_B5);
    await pO.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pO.waitForFunction(() => { const S = window.HLR._state(); return S.auth.uid === '00000000-0000-4000-8000-0000000000bb' && S.dbState === 'ok'; }, null, { timeout: 8000 });
    const oB = await pO.evaluate((uidB) => {
      const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null;
      const rawB = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uidB).slice(0, 80) + '.v1');
      return { authUid: S.auth.uid, pendingCount: keys.length, pendingKey: keys[0] || '', pendingUid: rec ? rec.uid : '', memoryOnly: rec ? rec.memoryOnly === true : false, memoryOnlyPending: S.memoryOnlyPending, inflightCount: Object.keys(S.inflight).length, kpi: ((document.getElementById('lrKpiTotal') || {}).textContent || '').replace(/\s+/g, ''), listHasA: (document.getElementById('lrList') || {}).innerText ? document.getElementById('lrList').innerText.includes('산업안전보건법') : false, localB: rawB }; });
    check('6n: in-flight 중 B 전환 — B 화면에 A 내용 미노출(0건 · 법령명 없음) · A 레코드는 소유자 A 키로 유지 · B 보관함 비어 있음', oB.authUid === TEST_UID_B5 && oB.kpi === '0건' && oB.listHasA === false && oB.pendingCount === 1 && oB.pendingKey === TEST_UID + '|2026:H2' && oB.pendingUid === TEST_UID && oB.memoryOnly === true && oB.memoryOnlyPending === 1 && oB.localB === null, JSON.stringify(oB).slice(0, 400));
    /* 붙잡아 둔 A DB 응답(500) 해제 → stale 판정 · 기기 보관함 저장 실패이므로 A 레코드를 잃지 않고 되돌린다 */
    oRelease();
    await pO.waitForFunction(() => { const S = window.HLR._state(); return S.flushing === false && S.saving === false; }, null, { timeout: 6000 });
    const oAfter = await pO.evaluate(() => { const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null; return { pendingCount: keys.length, pendingUid: rec ? rec.uid : '', pendingEpoch: rec ? rec.epoch : 0, memoryOnly: rec ? rec.memoryOnly === true : false, failed: rec ? rec.failed === true : false, memoryOnlyPending: S.memoryOnlyPending, lastSaveFailed: S.lastSaveFailed, inflightCount: Object.keys(S.inflight).length, kpi: ((document.getElementById('lrKpiTotal') || {}).textContent || '').replace(/\s+/g, '') }; });
    check('6n: A 응답 실패 뒤에도 소유자 A 레코드 무음 유실 없이 대기 복원(memoryOnly·failed) · B 화면 0건 유지 · in-flight 해제', oAfter.pendingCount === 1 && oAfter.pendingUid === TEST_UID && oAfter.memoryOnly === true && oAfter.failed === true && oAfter.memoryOnlyPending === 1 && oAfter.lastSaveFailed === true && oAfter.inflightCount === 0 && oAfter.kpi === '0건' && oPosts === oPostsBefore + 1, JSON.stringify(oAfter).slice(0, 400));
    check('6n: 페이지 JS 오류 0', oErrors.length === 0, oErrors.join(' | ').slice(0, 200));
    await ctxO.close();
  }

  /* 6o) R7 표적 — 전송 중 옛 스냅샷(seq1)이 로컬 durable 인 채 같은 기간을 새 스냅샷(seq2)으로 수정 → 거짓 durable 상속 금지 · 즉시 pagehide(저장소 실패/복구) · 최신 바이트 저장 · 옛 rec 미부활 */
  {
    const ctxP = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    let pPosts = 0, pHoldNext = false, pRelease = null, pHeld = null;
    await ctxP.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxP.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      pPosts++;
      if (pHoldNext) { pHoldNext = false; await pHeld; }
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'write fail(test)' }) });
    });
    await ctxP.addInitScript(() => {
      const orig = Storage.prototype.setItem;
      window.__failLegalRegStorage = false;
      window.__legalRegStorageWrites = 0;
      window.__legalRegStorageFailures = 0;
      Storage.prototype.setItem = function (k, v) {
        if (typeof k === 'string' && k.indexOf('hsehub.legalreg') === 0) {
          window.__legalRegStorageWrites++;
          if (window.__failLegalRegStorage) { window.__legalRegStorageFailures++; throw new Error('QuotaExceededError(test)'); }
        }
        return orig.apply(this, arguments);
      };
    });
    const pP = await ctxP.newPage();
    const pErrors = [];
    pP.on('pageerror', (e) => pErrors.push(String(e && e.message || e)));
    await pP.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pP.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pP);
    await pP.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pP.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pP.evaluate(() => { window.__failLegalRegStorage = true; });
    await pP.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');   /* 5건 → 저장 실패 → memoryOnly seq1 */
    await pP.waitForTimeout(1300);
    await pP.evaluate(() => { window.HSEAuth.testSession(null); });
    await pP.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 10000 });
    const pPostsBefore = pPosts;
    pHeld = new Promise((resolve) => { pRelease = resolve; }); pHoldNext = true;
    await loginMember(pP);
    await pP.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    for (let i = 0; i < 80 && pPosts < pPostsBefore + 1; i++) await pP.waitForTimeout(100);
    await pP.waitForFunction(() => { const S = window.HLR._state(); return S.saving === true && S.flushing === true; }, null, { timeout: 5000 });
    /* 준비: 전송 중 옛 스냅샷(seq1')이 저장소 복구 + pagehide 로 durable=true */
    const pRecover = await pP.evaluate((uidA) => {
      window.__failLegalRegStorage = false;
      window.dispatchEvent(new Event('pagehide'));
      const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null;
      const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev);
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uidA).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      return { count: keys.length, inflightCount: Object.keys(S.inflight).length, saving: S.saving, memoryOnly: rec ? rec.memoryOnly === true : null, durable: rec ? rec.durable === true : false, seq: rec ? rec.seq : 0, memoryOnlyPending: S.memoryOnlyPending, unloadPrevented: ev.defaultPrevented, items: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items.length : 0, status: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items[0].status : '' };
    }, TEST_UID);
    check('6o 준비: 전송 중 옛 스냅샷(seq1)이 저장소 복구 + pagehide 로 durable=true · beforeunload 해제 · in-flight 1', pRecover.items === 5 && pRecover.durable === true && pRecover.memoryOnly === false && pRecover.seq > 0 && pRecover.count === 1 && pRecover.inflightCount === 1 && pRecover.saving === true && pRecover.unloadPrevented === false && pRecover.status === 'unassessed', JSON.stringify(pRecover));
    /* in-flight 인 채 같은 기간을 새 스냅샷(seq2)으로 수정 */
    await pP.locator('#lrList .lr-item').first().locator('[data-lr-act="status"][data-lr-val="compliant"]').click();
    const pNewSeq = await pP.evaluate((uidA) => {
      const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null;
      const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev);
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uidA).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      return { count: keys.length, inflightCount: Object.keys(S.inflight).length, saving: S.saving, recIsInflight: !!rec && S.inflight[keys[0]] === rec, durable: rec ? rec.durable === true : null, memoryOnly: rec ? rec.memoryOnly === true : false, seq: rec ? rec.seq : 0, memoryOnlyPending: S.memoryOnlyPending, unloadPrevented: ev.defaultPrevented, recStatus: rec && rec.snapshot && rec.snapshot.items[0] ? rec.snapshot.items[0].status : '', localStatus: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items[0].status : '' };
    }, TEST_UID);
    check('6o P1: 내용이 바뀐 새 스냅샷(seq2)은 옛 durable=true·memoryOnly=false 를 상속하지 않는다(durable=false · 거짓 durable 0)', pNewSeq.count === 1 && pNewSeq.inflightCount === 1 && pNewSeq.seq > pRecover.seq && pNewSeq.recIsInflight === false && pNewSeq.durable === false && pNewSeq.recStatus === 'compliant' && pNewSeq.localStatus === 'unassessed', JSON.stringify(pNewSeq));
    check('6o P1: 새 스냅샷이 미저장이면 저장 중(saving=true)에도 beforeunload 이탈 경고(preventDefault=true)가 켜진다', pNewSeq.saving === true && pNewSeq.unloadPrevented === true);
    /* 즉시 pagehide — 저장소 실패 지속: 최신 스냅샷은 memoryOnly 로 남고 durable=false 유지 */
    const pFailHide = await pP.evaluate(() => {
      window.__failLegalRegStorage = true;
      const w0 = window.__legalRegStorageWrites;
      window.dispatchEvent(new Event('pagehide'));
      const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null;
      const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev);
      return { attempts: window.__legalRegStorageWrites - w0, failures: window.__legalRegStorageFailures, count: Object.keys(S.pending).length, inflightCount: Object.keys(S.inflight).length, durable: rec ? rec.durable === true : null, memoryOnly: rec ? rec.memoryOnly === true : false, failed: rec ? rec.failed === true : false, memoryOnlyPending: S.memoryOnlyPending, lastSaveFailed: S.lastSaveFailed, unloadPrevented: ev.defaultPrevented, seq: rec ? rec.seq : 0 };
    });
    check('6o P1(저장소 실패): 즉시 pagehide 가 최신 스냅샷 저장을 시도(≥1회·실패) · 거짓 durable 없이 memoryOnly=true·경고 유지 · 레코드 보존', pFailHide.attempts >= 1 && pFailHide.failures >= 1 && pFailHide.count === 1 && pFailHide.inflightCount === 1 && pFailHide.durable === false && pFailHide.memoryOnly === true && pFailHide.failed === true && pFailHide.memoryOnlyPending === 1 && pFailHide.lastSaveFailed === true && pFailHide.unloadPrevented === true && pFailHide.seq > pRecover.seq, JSON.stringify(pFailHide));
    /* 저장소 복구 후 pagehide — 최신 스냅샷 바이트가 기기 보관함에 저장 */
    const pOkHide = await pP.evaluate((uidA) => {
      window.__failLegalRegStorage = false;
      const w0 = window.__legalRegStorageWrites;
      window.dispatchEvent(new Event('pagehide'));
      const S = window.HLR._state();
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uidA).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev);
      return { attempts: window.__legalRegStorageWrites - w0, count: Object.keys(S.pending).length, inflightCount: Object.keys(S.inflight).length, memoryOnlyPending: S.memoryOnlyPending, lastSaveFailed: S.lastSaveFailed, unloadPrevented: ev.defaultPrevented, items: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items.length : 0, status: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items[0].status : '', metaSeq: local && local.meta && local.meta['2026:H2'] ? local.meta['2026:H2'].seq : 0, unsynced: !!(local && local.meta && local.meta['2026:H2'] && local.meta['2026:H2'].unsynced) };
    }, TEST_UID);
    check('6o P1(저장소 복구): pagehide 가 최신 스냅샷(seq2) 바이트를 기기 보관함에 저장(항목 1 준수) · 대기 0 · 경고 해제 · in-flight 옛 rec 는 응답까지 고정', pOkHide.attempts >= 1 && pOkHide.items === 5 && pOkHide.status === 'compliant' && pOkHide.unsynced === true && pOkHide.metaSeq === pFailHide.seq && pOkHide.count === 0 && pOkHide.inflightCount === 1 && pOkHide.memoryOnlyPending === 0 && pOkHide.lastSaveFailed === false && pOkHide.unloadPrevented === false, JSON.stringify(pOkHide));
    /* 보류해 둔 옛 seq1 DB 응답(500) 해제 → superseded 옛 rec 은 되살아나지 않고 최신 보관본을 덮지도 않는다 */
    pRelease();
    await pP.waitForFunction(() => { const S = window.HLR._state(); return S.flushing === false && S.saving === false && Object.keys(S.inflight).length === 0; }, null, { timeout: 6000 });
    await pP.waitForTimeout(400);
    const pDone = await pP.evaluate((uidA) => {
      const S = window.HLR._state();
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uidA).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      return { pendingCount: Object.keys(S.pending).length, inflightCount: Object.keys(S.inflight).length, memoryOnlyPending: S.memoryOnlyPending, lastSaveFailed: S.lastSaveFailed, items: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items.length : 0, status: local && local.periods && local.periods['2026:H2'] ? local.periods['2026:H2'].items[0].status : '', metaSeq: local && local.meta && local.meta['2026:H2'] ? local.meta['2026:H2'].seq : 0, unsynced: !!(local && local.meta && local.meta['2026:H2'] && local.meta['2026:H2'].unsynced) };
    }, TEST_UID);
    check('6o P1(응답 완료): 옛 seq1 실패 응답 뒤에도 superseded 옛 rec 미복원 · 최신 seq2 보관본 유지(항목 1 준수·meta.seq 유지)', pDone.pendingCount === 0 && pDone.inflightCount === 0 && pDone.memoryOnlyPending === 0 && pDone.items === 5 && pDone.status === 'compliant' && pDone.metaSeq === pFailHide.seq && pDone.unsynced === true, JSON.stringify(pDone));
    check('6o: 응답 보류 동안 추가 DB 요청 0(총 1건) · 페이지 JS 오류 0', pPosts === pPostsBefore + 1 && pErrors.length === 0, `posts=${pPosts - pPostsBefore} errors=${pErrors.join(' | ').slice(0, 200)}`);
    await ctxP.close();
  }

  /* 6p) R8 표적 — pagehide 로컬 보관 후 라벨 구분(계정 DB 저장 오표기 금지) · 합성 BFCache 복귀(pageshow persisted) 재큐 · 중복/덮어쓰기 금지 */
  {
    const rowsP = [];
    let pPosts = 0, pHoldNext = false, pRelease = null, pHeld = null;
    const ctxP = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxP.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxP.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rowsP) });
      pPosts++;
      if (pHoldNext) { pHoldNext = false; await pHeld; }
      let payload = null; try { payload = JSON.parse(req.postData() || 'null'); } catch (e) { payload = null; }
      const arr = Array.isArray(payload) ? payload : [payload];
      const row = arr[0] || {};
      const now = new Date().toISOString();
      let saved = rowsP.find((r) => r.user_id === row.user_id && r.period_year === row.period_year && r.period_half === row.period_half);
      if (saved) { saved.data = row.data; saved.updated_at = now; }
      else { saved = { id: 'row-p' + (rowsP.length + 1), user_id: row.user_id, period_year: row.period_year, period_half: row.period_half, data: row.data, updated_at: now }; rowsP.push(saved); }
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(saved) });
    });
    const pP = await ctxP.newPage();
    const pErrors = [];
    pP.on('pageerror', (e) => pErrors.push(String(e && e.message || e)));
    await pP.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pP.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pP);
    await pP.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pP.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pP.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');
    for (let i = 0; i < 80 && pPosts < 1; i++) await pP.waitForTimeout(100);
    await pP.waitForFunction(() => /계정 DB에 저장됨/.test((document.getElementById('lrSaveState') || {}).textContent || ''), null, { timeout: 8000 });
    await pP.waitForTimeout(200);
    check('6p 준비: 5건 계정 DB 저장 완료 · 라벨 계정 DB에 저장됨 · 로컬 미동기화 0', pPosts === 1 && rowsP.length === 1 && rowsP[0].data.items.length === 5 && (await pP.evaluate(() => window.HLR._state().localUnsyncedPending)) === 0, `posts=${pPosts} rows=${rowsP.length}`);

    /* 편집 직후(900ms 타이머 전) pagehide → 기기 보관함에만 저장(unsynced) · 대기 0 · 라벨을 DB 저장으로 오표기하지 않는다 */
    await pP.locator('#lrList .lr-item').first().locator('[data-lr-act="status"][data-lr-val="compliant"]').click();
    const pAfterHide = await pP.evaluate((uid) => {
      window.dispatchEvent(new Event('pagehide'));
      const S = window.HLR._state();
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uid).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      const m = local && local.meta && local.meta['2026:H2'];
      const p = local && local.periods && local.periods['2026:H2'];
      return { pendingCount: Object.keys(S.pending).length, dirty: S.dirty, memoryOnlyPending: S.memoryOnlyPending, localUnsyncedPending: S.localUnsyncedPending,
        saveText: (document.getElementById('lrSaveState') || {}).textContent || '',
        metaUnsynced: !!(m && m.unsynced), metaSeq: m && m.seq ? m.seq : 0, localStatus: p && p.items && p.items[0] ? p.items[0].status : '' };
    }, TEST_UID);
    check('6p: pagehide 로컬 저장 성공(synced:false) → pending 0 · dirty false · localUnsyncedPending 1 · 최신 바이트(준수) 보관', pAfterHide.pendingCount === 0 && pAfterHide.dirty === false && pAfterHide.memoryOnlyPending === 0 && pAfterHide.localUnsyncedPending === 1 && pAfterHide.metaUnsynced === true && pAfterHide.metaSeq > 0 && pAfterHide.localStatus === 'compliant', JSON.stringify(pAfterHide));
    check('6p: 미동기화 상태 라벨은 기기 보관함 저장을 정직하게 표시(이전 "계정 DB에 저장됨" 오표기 0)', /이 기기 보관함에 저장됨/.test(pAfterHide.saveText) && /계정 DB 미동기화/.test(pAfterHide.saveText) && !pAfterHide.saveText.includes('계정 DB에 저장됨'), pAfterHide.saveText);
    check('6p: pagehide 뒤 추가 DB 요청 없음(총 1건 유지)', pPosts === 1);

    /* 합성 BFCache 복귀(pageshow persisted=true) — 보관함 미동기화 스냅샷을 계정 DB 동기화 대기로 재큐 */
    pHeld = new Promise((resolve) => { pRelease = resolve; }); pHoldNext = true;
    const pShowStart = await pP.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null;
      return { count: keys.length, uid: rec ? rec.uid : '', epoch: rec ? rec.epoch : 0, stateEpoch: S.epoch, seq: rec ? rec.seq : 0, durable: rec ? rec.durable === true : false, status: rec && rec.snapshot && rec.snapshot.items[0] ? rec.snapshot.items[0].status : '', dirty: S.dirty };
    });
    check('6p: 합성 BFCache 복귀 → 현재 계정·epoch 대기 레코드 재큐(최신 스냅샷·durable=true·dirty=true)', pShowStart.count === 1 && pShowStart.uid === TEST_UID && pShowStart.epoch === pShowStart.stateEpoch && pShowStart.seq > pAfterHide.metaSeq && pShowStart.durable === true && pShowStart.status === 'compliant' && pShowStart.dirty === true, JSON.stringify(pShowStart));
    for (let i = 0; i < 80 && pPosts < 2; i++) await pP.waitForTimeout(100);
    await pP.waitForFunction(() => { const S = window.HLR._state(); return S.saving === true && Object.keys(S.inflight).length === 1; }, null, { timeout: 5000 });
    /* 전송 중(in-flight) 같은 내용으로 pageshow 재발생 → 재큐·중복 전송 없음 */
    const pShowDup = await pP.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null;
      return { count: keys.length, inflightCount: Object.keys(S.inflight).length, seq: rec ? rec.seq : 0, durable: rec ? rec.durable === true : false, status: rec && rec.snapshot && rec.snapshot.items[0] ? rec.snapshot.items[0].status : '' };
    });
    check('6p: in-flight 중 pageshow 재발생 → 중복 재큐 0(대기 1·같은 seq·durable 유지·DB 요청 2건뿐)', pShowDup.count === 1 && pShowDup.inflightCount === 1 && pShowDup.seq === pShowStart.seq && pShowDup.durable === true && pShowDup.status === 'compliant' && pPosts === 2, JSON.stringify(pShowDup) + ' posts=' + pPosts);
    pRelease();
    await pP.waitForFunction(() => { const S = window.HLR._state(); return S.flushing === false && S.saving === false && Object.keys(S.pending).length === 0 && Object.keys(S.inflight).length === 0; }, null, { timeout: 8000 });
    await pP.waitForFunction(() => /계정 DB에 저장됨/.test((document.getElementById('lrSaveState') || {}).textContent || ''), null, { timeout: 8000 });
    const pSynced = await pP.evaluate((uid) => {
      const S = window.HLR._state();
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uid).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      const m = local && local.meta && local.meta['2026:H2'];
      return { pendingCount: Object.keys(S.pending).length, localUnsyncedPending: S.localUnsyncedPending, metaUnsynced: !!(m && m.unsynced), saveText: (document.getElementById('lrSaveState') || {}).textContent || '' };
    }, TEST_UID);
    check('6p: 재큐 DB 저장 성공 → 최신 바이트 계정 DB 반영(준수) · 미동기화 해제 · 라벨 계정 DB에 저장됨 · DB 요청 1건 추가(중복 0)', rowsP[0].data.items[0].status === 'compliant' && pPosts === 2 && pSynced.pendingCount === 0 && pSynced.localUnsyncedPending === 0 && pSynced.metaUnsynced === false && /계정 DB에 저장됨/.test(pSynced.saveText) && !/미동기화/.test(pSynced.saveText), JSON.stringify(pSynced) + ` posts=${pPosts} status=${rowsP[0].data.items[0].status}`);
    /* 동기화 완료 뒤 pageshow 재발생 → 재큐 없음 */
    const pShowNoop = await pP.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      const S = window.HLR._state();
      return { count: Object.keys(S.pending).length, localUnsyncedPending: S.localUnsyncedPending };
    });
    check('6p: 동기화 완료 뒤 pageshow 재발생 → 재큐·추가 요청 0', pShowNoop.count === 0 && pShowNoop.localUnsyncedPending === 0 && pPosts === 2, JSON.stringify(pShowNoop));

    /* 최신 편집 보호 — BFCache 복귀 시 보관본(옛 스냅샷)이 더 새로운 대기 편집을 덮지 않는다 */
    await pP.locator('#lrList .lr-item').first().locator('[data-lr-act="status"][data-lr-val="noncompliant"]').click();
    const pOldLocal = await pP.evaluate((uid) => {
      window.dispatchEvent(new Event('pagehide'));
      const S = window.HLR._state();
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uid).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      const m = local && local.meta && local.meta['2026:H2'];
      const p = local && local.periods && local.periods['2026:H2'];
      return { pendingCount: Object.keys(S.pending).length, metaSeq: m && m.seq ? m.seq : 0, unsynced: !!(m && m.unsynced), status: p && p.items && p.items[0] ? p.items[0].status : '' };
    }, TEST_UID);
    check('6p(최신 편집 보호) 준비: 옛 보관본(미준수·unsynced) + 대기 0', pOldLocal.pendingCount === 0 && pOldLocal.unsynced === true && pOldLocal.metaSeq > 0 && pOldLocal.status === 'noncompliant', JSON.stringify(pOldLocal));
    await pP.locator('#lrList .lr-item').first().locator('[data-lr-act="status"][data-lr-val="partial"]').click();
    const pNewEditBefore = await pP.evaluate(() => {
      const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null;
      return { count: keys.length, seq: rec ? rec.seq : 0, durable: rec ? rec.durable === true : false, status: rec && rec.snapshot && rec.snapshot.items[0] ? rec.snapshot.items[0].status : '' };
    });
    const pNewEditAfter = await pP.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      const S = window.HLR._state(); const keys = Object.keys(S.pending); const rec = keys.length ? S.pending[keys[0]] : null;
      return { count: keys.length, seq: rec ? rec.seq : 0, durable: rec ? rec.durable === true : false, status: rec && rec.snapshot && rec.snapshot.items[0] ? rec.snapshot.items[0].status : '' };
    });
    check('6p(최신 편집 보호): pageshow 복귀가 더 새로운 대기 편집(일부미흡)을 옛 보관본으로 덮지 않는다(seq·스냅샷 유지)', pNewEditBefore.count === 1 && pNewEditAfter.count === 1 && pNewEditAfter.seq === pNewEditBefore.seq && pNewEditAfter.status === 'partial' && pNewEditBefore.status === 'partial' && pNewEditBefore.seq > pOldLocal.metaSeq, JSON.stringify({ before: pNewEditBefore, after: pNewEditAfter, oldSeq: pOldLocal.metaSeq }));
    for (let i = 0; i < 80 && pPosts < 3; i++) await pP.waitForTimeout(100);
    await pP.waitForFunction(() => { const S = window.HLR._state(); return S.flushing === false && S.saving === false && Object.keys(S.pending).length === 0; }, null, { timeout: 8000 });
    check('6p(최신 편집 보호): 최신 편집이 계정 DB에 저장(일부미흡) · 추가 요청 1건뿐 · JS 오류 0', rowsP[0].data.items[0].status === 'partial' && pPosts === 3 && pErrors.length === 0, `posts=${pPosts} status=${rowsP[0].data.items[0].status} errors=${pErrors.join(' | ').slice(0, 200)}`);
    await ctxP.close();
  }

  /* 6q) R8 전체 새로고침 복구 — pagehide 로컬 보관(미동기화) 뒤 새 문서 로드 → loadMemberData 가 보관본을 다시 계정 DB로 저장 */
  {
    const rowsQ = [];
    let qPosts = 0;
    const ctxQ = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxQ.route('**://brvimcswnwizbmipukpe.supabase.co/**', (route) => route.abort());
    await ctxQ.route('**://brvimcswnwizbmipukpe.supabase.co/rest/v1/hse_legal_registers**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rowsQ) });
      qPosts++;
      let payload = null; try { payload = JSON.parse(req.postData() || 'null'); } catch (e) { payload = null; }
      const arr = Array.isArray(payload) ? payload : [payload];
      const row = arr[0] || {};
      const now = new Date().toISOString();
      let saved = rowsQ.find((r) => r.user_id === row.user_id && r.period_year === row.period_year && r.period_half === row.period_half);
      if (saved) { saved.data = row.data; saved.updated_at = now; }
      else { saved = { id: 'row-q' + (rowsQ.length + 1), user_id: row.user_id, period_year: row.period_year, period_half: row.period_half, data: row.data, updated_at: now }; rowsQ.push(saved); }
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(saved) });
    });
    const pQ = await ctxQ.newPage();
    const qErrors = [];
    pQ.on('pageerror', (e) => qErrors.push(String(e && e.message || e)));
    await pQ.goto(`${BASE}/index.html#checklist`, { waitUntil: 'domcontentloaded' });
    await pQ.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pQ);
    await pQ.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    await pQ.waitForFunction(() => { const st = document.getElementById('lrSaveState'); return st && /자동 저장|계정 DB/.test(st.textContent || ''); }, null, { timeout: 8000 });
    await pQ.click('#lrRecBox [data-lr-rec="osh"] [data-lr-act="add-law"]');
    for (let i = 0; i < 80 && qPosts < 1; i++) await pQ.waitForTimeout(100);
    await pQ.waitForFunction(() => /계정 DB에 저장됨/.test((document.getElementById('lrSaveState') || {}).textContent || ''), null, { timeout: 8000 });
    await pQ.waitForTimeout(200);
    await pQ.locator('#lrList .lr-item').first().locator('[data-lr-act="status"][data-lr-val="compliant"]').click();
    const qAfterHide = await pQ.evaluate((uid) => {
      window.dispatchEvent(new Event('pagehide'));
      const S = window.HLR._state();
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uid).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      const m = local && local.meta && local.meta['2026:H2'];
      const p = local && local.periods && local.periods['2026:H2'];
      return { pendingCount: Object.keys(S.pending).length, localUnsyncedPending: S.localUnsyncedPending, unsynced: !!(m && m.unsynced), metaSeq: m && m.seq ? m.seq : 0, status: p && p.items && p.items[0] ? p.items[0].status : '', saveText: (document.getElementById('lrSaveState') || {}).textContent || '' };
    }, TEST_UID);
    check('6q 준비: pagehide 로컬 보관(미동기화·준수) · 대기 0 · 라벨 기기 보관함/미동기화', qAfterHide.pendingCount === 0 && qAfterHide.localUnsyncedPending === 1 && qAfterHide.unsynced === true && qAfterHide.metaSeq > 0 && qAfterHide.status === 'compliant' && /이 기기 보관함에 저장됨/.test(qAfterHide.saveText) && !qAfterHide.saveText.includes('계정 DB에 저장됨') && qPosts === 1, JSON.stringify(qAfterHide));

    /* 전체 새로고침(새 문서) → 정회원 재로그인 → 로컬 보관본 복원·계정 DB 재저장 */
    await pQ.reload({ waitUntil: 'domcontentloaded' });
    await pQ.waitForSelector('#legalRegApp[data-lr-mode="guest"]', { timeout: 20000 });
    await loginMember(pQ);
    await pQ.waitForSelector('#legalRegApp[data-lr-mode="member"]', { timeout: 15000 });
    for (let i = 0; i < 100 && qPosts < 2; i++) await pQ.waitForTimeout(100);
    await pQ.waitForFunction(() => { const S = window.HLR._state(); return S.flushing === false && S.saving === false && Object.keys(S.pending).length === 0; }, null, { timeout: 8000 });
    await pQ.waitForFunction(() => /계정 DB에 저장됨/.test((document.getElementById('lrSaveState') || {}).textContent || ''), null, { timeout: 8000 });
    const qDone = await pQ.evaluate((uid) => {
      const S = window.HLR._state();
      const raw = localStorage.getItem('hsehub.legalreg.local.u.' + encodeURIComponent(uid).slice(0, 80) + '.v1');
      let local = null; try { local = raw ? JSON.parse(raw) : null; } catch (e) { local = null; }
      const m = local && local.meta && local.meta['2026:H2'];
      return { pendingCount: Object.keys(S.pending).length, localUnsyncedPending: S.localUnsyncedPending, unsynced: !!(m && m.unsynced), saveText: (document.getElementById('lrSaveState') || {}).textContent || '', listStatus: (document.querySelector('#lrList .lr-item [data-lr-act="status"][data-lr-val="compliant"]') || {}).className || '', kpiTotal: ((document.getElementById('lrKpiTotal') || {}).textContent || '').replace(/\s+/g, '') };
    }, TEST_UID);
    check('6q: 전체 새로고침 뒤 로컬 보관본이 계정 DB로 복원(준수 반영) · 미동기화 해제 · 라벨 계정 DB에 저장됨', qPosts === 2 && rowsQ.length === 1 && rowsQ[0].data.items.length === 5 && rowsQ[0].data.items[0].status === 'compliant' && qDone.pendingCount === 0 && qDone.localUnsyncedPending === 0 && qDone.unsynced === false && /계정 DB에 저장됨/.test(qDone.saveText) && !/미동기화/.test(qDone.saveText) && qDone.kpiTotal === '5건', JSON.stringify(qDone) + ` posts=${qPosts}`);
    check('6q: 새 문서 화면에도 최신 상태 반영(일부미흡 표시) · JS 오류 0', /is-on/.test(qDone.listStatus) && qErrors.length === 0, `cls=${qDone.listStatus} errors=${qErrors.join(' | ').slice(0, 200)}`);
    await ctxQ.close();
  }

  section('결과');
  console.log(`\n────────────────────────────\n결과: ${passed}/${passed + failed} 통과 · 실패 ${failed}`);
  if (failed) { console.log('실패 목록:\n - ' + failures.join('\n - ')); process.exitCode = 1; }
} catch (e) {
  console.error('\n[browser test 예외]', e && e.stack || e);
  process.exitCode = 2;
} finally {
  await browser.close();
  server.close();
}
