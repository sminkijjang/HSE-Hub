/**
 * 위험물 지정수량 · 혼재 · 다법규 판정 계산기 — 헤드리스 브라우저 실측 (Playwright · Chromium)
 *   실행: PLAYWRIGHT_CORE=... PW_EXE=... node tests/hazmat-calc.browser.mjs
 *
 * · 로컬 정적 서버로 이 작업트리의 실제 index.html · css · js 를 그대로 서빙한다(외부 비용 0).
 * · POST /api/chem-search 만 합성 응답으로 가로채 KReACH 실시간 조회 UI 경로를 검증한다(실제 외부 호출 없음).
 * · 데스크톱 1440×900 + 모바일 390×844 에서
 *     엑셀(.xlsx) 업로드 → 컬럼 자동 매핑 → 표 반영 → 유별 자동 분류 → R값 → 유별 보기 →
 *     CSV 추가 업로드 → 혼재 금지 판정 → 제조소등별 집계·법적 기준 → 다법규(화관법·화평법·산안법) →
 *     결과 Excel/CSV 내려받기 → 샘플 양식 내려받기 → #chem 탭 연동
 *   를 확인하고 스크린샷·산출물을 deliverables/hazmat-calc/ 에 남긴다.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT_DIR = path.join(ROOT, 'deliverables', 'hazmat-calc');
fs.mkdirSync(OUT_DIR, { recursive: true });

const Core = require(path.join(ROOT, 'js/hazmat-calc-core.js'));
const Xlsx = require(path.join(ROOT, 'js/hazmat-xlsx.js'));
const CAT = require(path.join(ROOT, 'js/hazmat-catalog.js'));

/* ---------------- Playwright ---------------- */
const PW_CANDS = [process.env.PLAYWRIGHT_CORE, '/workspace/tmp/pw/node_modules/playwright-core/index.mjs'].filter(Boolean);
let PW = null;
for (const c of PW_CANDS) { try { if (fs.existsSync(c)) { PW = await import(pathToFileURL(c).href); break; } } catch (e) { /* next */ } }
if (!PW) { try { PW = await import('playwright-core'); } catch (e) { /* ignore */ } }
if (!PW) { console.error('playwright-core 를 찾지 못했습니다 (PLAYWRIGHT_CORE 지정)'); process.exit(2); }
const chromium = PW.chromium || (PW.default && PW.default.chromium);
const PW_EXE = process.env.PW_EXE || ['/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'].find((p) => fs.existsSync(p));
if (!process.env.LD_LIBRARY_PATH || !/syslibs/.test(process.env.LD_LIBRARY_PATH)) {
  process.env.LD_LIBRARY_PATH = '/workspace/tmp/syslibs/usr/lib/x86_64-linux-gnu:/workspace/tmp/syslibs/lib/x86_64-linux-gnu:' + (process.env.LD_LIBRARY_PATH || '');
}

let passed = 0, failed = 0; const failures = []; const results = [];
function check(label, cond, detail = '') {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
  results.push({ label, ok: !!cond, detail: String(detail || '') });
}
function section(t) { console.log('\n■ ' + t); }
function near(a, b, eps = 0.011) { return Math.abs(Number(a) - Number(b)) <= eps; }

/* ---------------- 합성 /api/chem-search 응답 ---------------- */
const MOCK_LIVE = {
  '에틸벤질에테르': {
    status: 'kreach', input: '에틸벤질에테르',
    kreach: {
      found: true, nameExact: true, cas: '539-30-0', ko: '에틸벤질에테르', en: 'Ethyl benzyl ether', ke: 'KE-TEST-01',
      url: 'https://kreach.mcee.go.kr/repwrt/mttr/kr/mttrList.do?searchCasnoKeyword=539-30-0', registered: '등록유예기간 없음',
      toxic: true, regNo: '00-1-777', limit: '인체급성유해성 : 10%', limitPct: 10,
      accident: { designated: true, no: 88, limitText: '에틸벤질에테르 및 이를 50% 이상 함유한 혼합물', pct: 50 },
      restricted: [{ kind: '제한물질', no: '06-5-88', limit: '에틸벤질에테르 및 이를 1% 이상 함유한 혼합물', note: '' }],
      regs: []
    },
    pubchem: { cas: '539-30-0', formula: 'C9H12O', nameEn: 'Ethyl benzyl ether' },
    notes: ['내부 65종 DB에 없는 물질입니다. 화학물질정보처리시스템(KReACH) 실시간 조회 결과입니다.']
  }
};
function mockChemSearch(body) {
  const items = (body && Array.isArray(body.items)) ? body.items : [];
  const results = items.map((it) => {
    const q = typeof it === 'string' ? it : (it && (it.name || it.cas)) || '';
    if (MOCK_LIVE[q]) return Object.assign({}, MOCK_LIVE[q], { input: q });
    return { input: q, status: 'unknown', notes: ['KReACH·DB·PubChem에서 확인되지 않았습니다.'], links: [] };
  });
  return { ok: true, generatedAt: new Date().toISOString(), counts: { total: results.length }, results };
}

/* ---------------- 로컬 정적 서버 ---------------- */
const MIME = { '.html': 'text/html;charset=utf-8', '.js': 'application/javascript;charset=utf-8', '.css': 'text/css;charset=utf-8', '.json': 'application/json;charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.xlsx': 'application/octet-stream', '.csv': 'text/csv;charset=utf-8' };
const server = http.createServer((req, res) => {
  let u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/') u = '/index.html';
  if (u.startsWith('/api/live-news')) { res.statusCode = 200; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, briefings: [], accidents: [] })); return; }
  if (u.startsWith('/api/chem-search')) { res.statusCode = 200; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, results: [], counts: {} })); return; }
  if (u.startsWith('/api/')) { res.statusCode = 404; res.setHeader('content-type', 'application/json'); res.end('{"ok":false}'); return; }
  const f = path.join(ROOT, u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; res.end('404'); return; }
  res.setHeader('content-type', MIME[path.extname(f)] || 'application/octet-stream');
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:' + server.address().port;

/* ---------------- 시험용 업로드 파일 생성 ---------------- */
const sampleXlsx = path.join(OUT_DIR, 'sample-upload.xlsx');
fs.writeFileSync(sampleXlsx, Xlsx.buildXlsx([{ name: '업로드_양식', rows: [Core.TEMPLATE_HEADERS].concat(Core.TEMPLATE_ROWS), colWidths: [20, 8, 24, 10, 8, 10, 14, 12, 14, 20, 24] }]));
const csvHeaders = ['물질명', '저장량', '단위', '제조소등', '보관장소', '메모', '밀도'];
const csvRows = [
  ['벤젠', 100, 'L', '옥내저장소', 'B동', '다법규 확인', ''],
  ['황린', 5, 'kg', '옥내저장소', 'B동', '물속 저장 · 금수성 혼재', ''],
  ['나트륨', 5, 'kg', '옥내저장소', 'B동', '금수성물질', ''],
  ['에틸벤질에테르', 200, 'L', '제조소', '1공장', '실시간 KReACH 조회 대상', ''],
  ['미확인물질XYZ', 10, 'L', '제조소', '1공장', '미확인 확인용', ''],
  ['톨루엔', 174, 'kg', '제조소', '1공장', '밀도 환산(0.87 kg/L)', 0.87]
];
const sampleCsv = path.join(OUT_DIR, 'sample-upload.csv');
fs.writeFileSync(sampleCsv, '\uFEFF' + Xlsx.rowsToCsv([csvHeaders].concat(csvRows)));
// R3 P0-4 — 300행 초과 업로드(320행) 검증용
const overRows = Array.from({ length: 320 }, () => ['톨루엔', 1, 'L', '옥내저장소']);
const sampleOverCsv = path.join(OUT_DIR, 'sample-over300.csv');
fs.writeFileSync(sampleOverCsv, '\uFEFF' + Xlsx.rowsToCsv([['품목명', '수량', '단위', '제조소등']].concat(overRows)));

/* ---------------- 브라우저 ---------------- */
const browser = await chromium.launch({ executablePath: PW_EXE, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const pageErrors = []; const consoleErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
let apiCalls = 0;
await page.route('**/api/chem-search', async (route) => {
  apiCalls++;
  let body = {};
  try { body = JSON.parse(route.request().postData() || '{}'); } catch (e) { body = {}; }
  // chem 탭(HC.search)은 {items:[{name,pct}]} 형태 — 동일 목
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockChemSearch(body)) });
});
await page.route('**/api/live-news**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, briefings: [], accidents: [] }) }));

section('1. #calc 탭 진입 · 초기 렌더 · 예시 데이터');
await page.goto(BASE + '/index.html#calc', { waitUntil: 'load' });
await page.waitForSelector('#hzRowList .hz-row', { timeout: 15000 });
await page.waitForTimeout(1200);
check('계산기 패널 표시', await page.evaluate(() => !document.getElementById('panel-calc').classList.contains('hidden')));
check('히어로·업로드 영역 렌더', (await page.locator('.hz-hero h2').textContent()).includes('위험물 지정수량'));
check('예시 3행 자동 분류', (await page.locator('#hzRowList .hz-row').count()) === 3);
check('총 R 2.33배', near((await page.locator('.hz-sum-total').textContent()).replace(/[^0-9.]/g, ''), 2.33));
check('혼재 경고 2건(별표19+별표18)', (await page.locator('#hzMixCount').textContent()).trim() === '2');
check('다법규 카드 3물질 확인', (await page.locator('.hz-ml-item').count()) === 3);

section('1-2. 실무도구 하위 탭 공존 — 기상청 기상정보(PR #68) ↔ 지정수량 계산기');
check('하위 탭 2개(지정수량 계산기 · 기상청 기상정보)', (await page.locator('#panel-calc .calc-subtab').count()) === 2);
await page.click('#calcSubTabWeather');
await page.waitForTimeout(300);
check('기상청 탭 전환 시 계산기 숨김·기상 패널 표시', await page.evaluate(() => document.getElementById('calcSubHazard').classList.contains('hidden') && !document.getElementById('calcSubWeather').classList.contains('hidden')));
await page.click('#calcSubTabHazard');
await page.waitForTimeout(300);
check('지정수량 계산기 탭 복귀 시 입력 유지', await page.evaluate(() => !document.getElementById('calcSubHazard').classList.contains('hidden') && document.querySelectorAll('#hzRowList .hz-row').length === 3));

section('2. 엑셀(.xlsx) 업로드 → 컬럼 자동 매핑 → 표 반영');
await page.click('#hzClearRows');
await page.waitForTimeout(200);
check('비우기 후 1빈행', (await page.locator('#hzRowList .hz-row').count()) === 1);
await page.setInputFiles('#hzFileInput', sampleXlsx);
await page.waitForSelector('#hzMapping:not(.hz-hidden)', { timeout: 10000 });
const mapFields = await page.$$eval('#hzMapping select[data-map-col]', (els) => els.map((e) => e.value));
check('헤더 11컬럼 자동 매핑', JSON.stringify(mapFields) === JSON.stringify(['name', 'clsHint', 'solubility', 'qty', 'unit', 'threshold', 'thresholdUnit', 'density', 'facility', 'location', 'note']), mapFields.join(','));
check('매핑 안내에 행 수 표시', (await page.locator('#hzUploadMsg').textContent()).includes('5행'));
await page.click('#hzMapReplace');
await page.waitForTimeout(500);
check('5행 반영', (await page.locator('#hzRowList .hz-row').count()) === 5);
check('총 R 3.71배 (톨루엔1 + 아세톤0.375 + 질산칼륨0.333 + 과산화수소0.5 + 경유1.5)', near((await page.locator('.hz-sum-total').textContent()).replace(/[^0-9.]/g, ''), 3.71));
const badges1 = await page.$$eval('#hzRowList .hz-cls-badge', (els) => els.map((e) => e.textContent.trim()));
check('유별 자동 분류 배지(제4류·제1류·제6류)', badges1[0].includes('제4류') && badges1[2].includes('제1류') && badges1[3].includes('제6류'), badges1.join(' / '));
check('아세톤 수용성 400L → R 0.38', (await page.locator('#hzRowList .hz-row').nth(1).locator('.hz-r-val').textContent()).includes('0.38'));
check('유별 보기 — 제4류 소계 2.88배 · 비중 77.5%', (await page.locator('#hzViewClass').textContent()).includes('유별 R 소계 2.88배') && (await page.locator('#hzViewClass').textContent()).includes('77.5%'));
await page.locator('#panel-calc').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-01-class.png') });

section('3. CSV 추가 업로드(다른 헤더·밀도 환산·미확인 물질) → 같은 표에 추가');
await page.setInputFiles('#hzFileInput', sampleCsv);
await page.waitForSelector('#hzMapping:not(.hz-hidden)', { timeout: 10000 });
const map2 = await page.$$eval('#hzMapping select[data-map-col]', (els) => els.map((e) => e.value));
check('CSV 헤더 자동 매핑(물질명·저장량·메모·밀도)', JSON.stringify(map2) === JSON.stringify(['name', 'qty', 'unit', 'facility', 'location', 'note', 'density']), map2.join(','));
await page.click('#hzMapAppend');
await page.waitForTimeout(500);
check('11행으로 추가 반영', (await page.locator('#hzRowList .hz-row').count()) === 11);
check('총 R 5.96배', near((await page.locator('.hz-sum-total').textContent()).replace(/[^0-9.]/g, ''), 5.96));
check('밀도 환산 행(톨루엔 174kg·0.87 → R 1.00)', (await page.locator('#hzRowList .hz-row').nth(10).locator('.hz-r-val').textContent()).replace(/\s+/g, ' ').includes('1.00'));
check('밀도 환산 안내 문구', (await page.locator('#hzRowList .hz-row').nth(10).textContent()).includes('밀도 0.87 kg/L로 환산'));
check('확인 필요 2건(에틸벤질에테르·미확인물질XYZ)', (await page.locator('.hz-kpi.is-warn b').textContent()).trim() === '2');

section('4. 혼재 금지 판정(별표 19 + 별표 18)');
const mixBadge = (await page.locator('#hzMixCount').textContent()).trim();
check('혼재 금지 경고 2건 이상', Number(mixBadge) >= 2, mixBadge);
await page.click('#hzViewTabs .hz-vtab[data-view="mixing"]');
await page.waitForTimeout(250);
const mixTxt = await page.locator('#hzViewMixing').textContent();
check('별표 18 Ⅲ.3 황린↔금수성물질 금지 카드', mixTxt.includes('황린(물속 저장)과 금수성물질은 동일한 저장소에 저장할 수 없습니다'));
check('제1류×제4류 혼재 불가(별표 19) 카드', mixTxt.includes('별표 19 부표 2') && mixTxt.includes('혼재 불가(×)'));
check('제1류×제6류 조건부 허용(별표 18 나목) 카드', mixTxt.includes('나목 조건부 허용') && mixTxt.includes('1m 이상 간격'));
check('혼재 매트릭스 6×6 렌더(셀 36개)', (await page.locator('#hzViewMixing table.hz-matrix td').count()) === 36);
await page.locator('#panel-calc').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-04-mixing.png') });

section('5. 제조소등별 보기 — 집계·혼재 위반·시설 유형 법적 기준');
await page.click('#hzViewTabs .hz-vtab[data-view="facility"]');
await page.waitForTimeout(250);
const facTxt = await page.locator('#hzViewFacility').textContent();
check('옥내저장소 R 소계 3.46배', facTxt.includes('3.46배'));
check('제조소 R 소계 1.00배 · 옥외탱크저장소 1.50배', facTxt.includes('1.00배') && facTxt.includes('1.50배'));
check('옥내저장소 제조소등 설치허가 대상 표시', facTxt.includes('제조소등 설치허가 대상(지정수량 이상)'));
check('시설 법적 기준 6항목(설치허가·예방규정·정기점검·정기검사·자체소방대·안전관리자)', ['제조소등 설치허가 (R ≥ 1)', '예방규정 (시행령 제15조)', '정기점검 (시행령 제16조)', '정기검사 (시행령 제17조)', '자체소방대 (시행령 제18조)', '위험물안전관리자 선임 (법 제15조)'].every((k) => facTxt.includes(k)));
check('옥내저장소 예방규정 기준 150배 안내', facTxt.includes('기준 150배 미만 → 비대상'));
await page.locator('#panel-calc').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-03-facility.png') });

section('5-2. R3 — 한계 안내(뮤즈 P1) · 미확인 HOLD(릴리 P0-1) · 유형별 참고 집계(P0-3)');
const limitTxt = await page.locator('#hzLimitNotice').textContent();
check('상단 한계 안내 — 확정 판정 아님·사전 기반·MSDS·별표 원문', limitTxt.includes('확정 판정이 아닙니다') && limitTxt.includes('대표 품목·별칭 사전') && limitTxt.includes('MSDS') && limitTxt.includes('시행령 별표 1'), limitTxt.slice(0, 90));
const sumLimTxt = await page.locator('.hz-sum-limit').textContent();
check('요약에도 사전 기반 한계·MSDS 문구', sumLimTxt.includes('대표 품목·별칭 사전 기반 자동 분류') && sumLimTxt.includes('MSDS'));
const holdTxt = await page.locator('.hz-hold-banner').textContent();
check('확인 필요 2건 → 판정 보류(HOLD) 배너 + 부분합 표기', holdTxt.includes('판정 보류(HOLD)') && holdTxt.includes('확인 필요 2건') && holdTxt.includes('부분합'), holdTxt.slice(0, 120));
check('구간 배지가 비대상으로 단정하지 않고 판정 보류(HOLD)', (await page.locator('.hz-sum-band').textContent()).trim().startsWith('판정 보류(HOLD)'));
check('제조소(미확인 2건) 카드 — HOLD 배지·법적 항목 보류', facTxt.includes('판정 보류(HOLD) · 확인 필요 2건') && facTxt.includes('판정 보류(HOLD)'));
check('제조소 예방규정·자체소방대 — 비대상 단정 대신 부분합·판정 보류(HOLD)', facTxt.includes('확인된 품목 부분합 1.00배 / 기준 10배') && facTxt.includes('확인된 제4류 부분합 R 1.00배 / 기준 3,000배') && !facTxt.includes('기준 10배 미만 → 비대상'), (facTxt.match(/확인된 품목 부분합[^\n]{0,90}/) || [''])[0]);
check('법적 기준은 현재 재고가 아닌 허가 저장능력·시설 조건 기준임을 명시', facTxt.includes('현재 재고가 아니라 허가받은 저장능력'));
const typeAggTxt = await page.locator('.hz-typeagg').textContent();
check('제조소등 유형별 합계(사업장 참고) 표 렌더', typeAggTxt.includes('제조소등 유형별 합계 — 사업장 참고값') && typeAggTxt.includes('유형별 합계는 사업장 참고값'));
await page.screenshot({ path: path.join(OUT_DIR, 'desktop-1440-08-hold-limit.png') });

section('6. 물질별 다법규 확인 — 내장 65종 + KReACH 확장 DB + 실시간 조회(모의) + 미확인');
await page.click('#hzViewTabs .hz-vtab[data-view="class"]');
await page.waitForTimeout(1500);
const mlTxt = await page.locator('#hzMultiLaw').textContent();
check('다법규 카드 10물질(중복 톨루엔 묶음)', (await page.locator('.hz-ml-item').count()) === 10, String(await page.locator('.hz-ml-item').count()));
check('벤젠 — 내장 DB · 유독물질·사고대비·특별관리', mlTxt.includes('내장 DB 65종') && mlTxt.includes('인체등유해성물질(유독물질 등) 지정') && mlTxt.includes('사고대비물질(제5호)') && mlTxt.includes('특별관리물질'));
check('벤젠 — 화관법 계획서·영업 안내', mlTxt.includes('화학사고예방관리계획서 작성·제출'));
check('경유 — KReACH 확장 DB', mlTxt.includes('KReACH 확장 DB') && mlTxt.includes('CAS 68334-30-5'));
check('에틸벤질에테르 — KReACH 실시간 조회 결과', mlTxt.includes('KReACH 실시간') && mlTxt.includes('CAS 539-30-0') && mlTxt.includes('00-1-777') && mlTxt.includes('제한물질 06-5-88'));
check('미확인물질XYZ — 지어내지 않고 미확인·확인 필요', /미확인물질XYZ[\s\S]{0,400}CAS\/세부 규제 미확인 — 법령·MSDS 원문 확인 필요/.test(mlTxt));
check('/api/chem-search 호출됨(실시간 경로)', apiCalls >= 1, 'calls=' + apiCalls);
check('실시간 조회 후 상태 배지 — 확인 필요 1건(미확인물질XYZ만)', (await page.locator('#hzMlStatus').textContent()).includes('확인 필요 1건'), await page.locator('#hzMlStatus').textContent());
await page.locator('#hzMultiLawCard').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-05-multilaw.png') });
await page.locator('#hzLegalCard').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-06-legal.png') });

section('7. 결과 내보내기 — Excel(.xlsx) · CSV(UTF-8 BOM)');
const [dlXlsx] = await Promise.all([page.waitForEvent('download'), page.click('#hzExportXlsx')]);
const xlsxPath = path.join(OUT_DIR, 'result-report.xlsx');
await dlXlsx.saveAs(xlsxPath);
const wb = await Xlsx.readXlsx(fs.readFileSync(xlsxPath));
check('결과 엑셀 6시트', wb.sheets.length === 6 && wb.sheets.map((s) => s.name).join(',') === '요약,품목별,유별 집계,제조소등별 집계,혼재 점검,다법규 확인', wb.sheets.map((s) => s.name).join(','));
const itemSheet = wb.sheets[1];
check('품목별 시트 12행(헤더+11)', itemSheet.rows.length === 12, String(itemSheet.rows.length));
check('품목별 시트에 제조소등·R값·CAS·화관법·화평법·산안법 헤더', ['제조소등', 'R값(배)', 'CAS', '화관법', '화평법', '산안법'].every((h) => itemSheet.rows[0].includes(h)));
const mlSheet = wb.sheets[5];
const mlSheetTxt = JSON.stringify(mlSheet.rows);
check('다법규 시트에 벤젠·에틸벤질에테르·미확인 규제 요약', mlSheetTxt.includes('벤젠') && mlSheetTxt.includes('사고대비물질') && mlSheetTxt.includes('에틸벤질에테르') && mlSheetTxt.includes('미확인'));
const facSheet = wb.sheets[3];
const facSheetTxt = JSON.stringify(facSheet.rows);
check('제조소등별 집계 시트 — 옥내저장소·제조소·옥외탱크저장소·예방규정', facSheetTxt.includes('옥내저장소') && facSheetTxt.includes('제조소') && facSheetTxt.includes('옥외탱크저장소') && facSheetTxt.includes('예방규정'));
const mixSheetTxt = JSON.stringify(wb.sheets[4].rows);
check('혼재 점검 시트 — 별표19·별표18 금지', mixSheetTxt.includes('시행규칙 별표 19') && mixSheetTxt.includes('시행규칙 별표 18') && mixSheetTxt.includes('금지'));

const [dlCsv] = await Promise.all([page.waitForEvent('download'), page.click('#hzExportCsv')]);
const csvPath = path.join(OUT_DIR, 'result-report.csv');
await dlCsv.saveAs(csvPath);
const csvBuf = fs.readFileSync(csvPath);
check('결과 CSV UTF-8 BOM', csvBuf[0] === 0xEF && csvBuf[1] === 0xBB && csvBuf[2] === 0xBF);
const csvTxt = csvBuf.toString('utf8');
check('결과 CSV 섹션(요약·품목별·유별·제조소등별·혼재·다법규)', ['[요약]', '[품목별]', '[유별 집계]', '[제조소등별 집계]', '[혼재 점검]', '[다법규 확인]'].every((s) => csvTxt.includes(s)));

section('8. 샘플 양식 내보내기 — Excel · CSV');
const [dlSample] = await Promise.all([page.waitForEvent('download'), page.click('#hzSampleXlsx')]);
const sampleDl = path.join(OUT_DIR, 'downloaded-template.xlsx');
await dlSample.saveAs(sampleDl);
const wbS = await Xlsx.readXlsx(fs.readFileSync(sampleDl));
check('샘플 Excel 2시트(양식·작성안내) + 헤더 일치', wbS.sheets.length === 2 && JSON.stringify(wbS.sheets[0].rows[0]) === JSON.stringify(Core.TEMPLATE_HEADERS));
const [dlSampleCsv] = await Promise.all([page.waitForEvent('download'), page.click('#hzSampleCsv')]);
const sampleCsvDl = path.join(OUT_DIR, 'downloaded-template.csv');
await dlSampleCsv.saveAs(sampleCsvDl);
const scb = fs.readFileSync(sampleCsvDl);
check('샘플 CSV UTF-8 BOM + 헤더', scb[0] === 0xEF && scb.slice(3).toString('utf8').startsWith(Core.TEMPLATE_HEADERS.join(',')));

section('8-2. 수동 행 추가·편집·삭제 연동');
await page.click('#hzAddRow');
await page.waitForTimeout(200);
check('행 추가 → 12행', (await page.locator('#hzRowList .hz-row').count()) === 12);
const lastRow = page.locator('#hzRowList .hz-row').last();
await lastRow.locator('.hz-name').fill('메탄올');
await lastRow.locator('.hz-name').press('Tab');
await page.waitForTimeout(200);
await lastRow.locator('.hz-qty').fill('400');
await lastRow.locator('.hz-qty').press('Tab');
await lastRow.locator('.hz-facility').selectOption('옥내저장소');
await page.waitForTimeout(300);
check('메탄올 자동 분류(제4류·알코올류) + R 1.00', (await lastRow.locator('.hz-cls-badge').textContent()).includes('알코올류') && (await lastRow.locator('.hz-r-val').textContent()).includes('1.00'), (await lastRow.locator('.hz-cls-badge').textContent()));
check('추가 행 반영 후 총 R 6.96배', near((await page.locator('.hz-sum-total').textContent()).replace(/[^0-9.]/g, ''), 6.96));
await lastRow.locator('.hz-del').click();
await page.waitForTimeout(250);
check('행 삭제 → 11행 · 총 R 5.96배 복귀', (await page.locator('#hzRowList .hz-row').count()) === 11 && near((await page.locator('.hz-sum-total').textContent()).replace(/[^0-9.]/g, ''), 5.96));
const firstRow = page.locator('#hzRowList .hz-row').first();
await firstRow.locator('.hz-qty').fill('300');
await firstRow.locator('.hz-qty').press('Tab');
await page.waitForTimeout(300);
check('수량 편집(톨루엔 200→300L) → R 1.50 · 총 6.46배', (await firstRow.locator('.hz-r-val').textContent()).includes('1.50') && near((await page.locator('.hz-sum-total').textContent()).replace(/[^0-9.]/g, ''), 6.46));
await firstRow.locator('.hz-qty').fill('200');
await firstRow.locator('.hz-qty').press('Tab');
await page.waitForTimeout(300);
check('수량 되돌림 → 총 5.96배', near((await page.locator('.hz-sum-total').textContent()).replace(/[^0-9.]/g, ''), 5.96));

section('8-3. R3 P0-3 — 같은 유형 제조소등 인스턴스 분리(명칭·허가번호) · 유형별 참고 합계');
const firstRowFac = page.locator('#hzRowList .hz-row').first();
await firstRowFac.locator('.hz-facid').fill('A동');
await firstRowFac.locator('.hz-facid').press('Tab');
await page.waitForTimeout(400);
await page.click('#hzViewTabs .hz-vtab[data-view="facility"]');
await page.waitForTimeout(300);
const facTxt2 = await page.locator('#hzViewFacility').textContent();
check('옥내저장소 · A동 인스턴스 분리 카드(4곳)', facTxt2.includes('옥내저장소 · A동') && (await page.locator('#hzViewFacility .hz-fac').count()) === 4, String(await page.locator('#hzViewFacility .hz-fac').count()));
check('유형별 참고 합계 — 같은 유형 2곳 합친 참고값 안내', (await page.locator('.hz-typeagg').textContent()).includes('같은 유형 2곳을 합친 참고값'));
check('인스턴스 분리 후에도 전체 R 5.96배 유지', near((await page.locator('.hz-sum-total').textContent()).replace(/[^0-9.]/g, ''), 5.96));
await firstRowFac.locator('.hz-facid').fill('');
await firstRowFac.locator('.hz-facid').press('Tab');
await page.waitForTimeout(400);
check('식별 제거 → 3개 제조소등으로 복귀', (await page.locator('#hzViewFacility .hz-fac').count()) === 3, String(await page.locator('#hzViewFacility .hz-fac').count()));
await page.click('#hzViewTabs .hz-vtab[data-view="class"]');
await page.waitForTimeout(200);

section('9. #chem 탭 연동 — 상세 보기 버튼');
await page.click('.hz-ml-item[data-query="벤젠"] [data-chem-open]');
await page.waitForTimeout(1500);
check('#chem 패널 전환', await page.evaluate(() => !document.getElementById('panel-chem').classList.contains('hidden')));
check('#chemInput에 벤젠 채워짐', (await page.locator('#chemInput').inputValue()) === '벤젠', await page.locator('#chemInput').inputValue());

section('9-2. R3 P0-4 — 300행 초과 업로드 잘림 표시 · 잘린 데이터 내보내기 잠금');
await page.evaluate(() => { if (window.HU && window.HU.go) window.HU.go('calc'); });
await page.waitForTimeout(400);
await page.setInputFiles('#hzFileInput', sampleOverCsv);
await page.waitForSelector('#hzMapping:not(.hz-hidden)', { timeout: 10000 });
const mapSub = await page.locator('#hzMapping .hz-map-sub').textContent();
check('매핑 안내에 320행 · 최대 300행 초과 경고', mapSub.includes('320행') && mapSub.includes('20행'), mapSub);
await page.click('#hzMapReplace');
await page.waitForTimeout(1200);
check('300행만 반영(320행 중 20행 잘림)', (await page.locator('#hzRowList .hz-row').count()) === 300, String(await page.locator('#hzRowList .hz-row').count()));
const umsg = await page.locator('#hzUploadMsg').textContent();
check('업로드 메시지 — 320행 중 300행 반영 · 20행 잘림', umsg.includes('320행 중 300행만 반영') && umsg.includes('20행이 잘렸'), umsg.slice(0, 140));
const truncTxt = await page.locator('.hz-trunc-banner').textContent();
check('잘림 배너 — 누락 20행 · 내보내기 잠김 안내', truncTxt.includes('20행이 누락(미반영)') && truncTxt.includes('내보내기 잠김'));
check('결과 Excel·CSV 버튼 비활성(disabled)', await page.evaluate(() => document.getElementById('hzExportXlsx').disabled && document.getElementById('hzExportCsv').disabled));
check('state.truncation에 누락 행 기록(320→300, 20)', await page.evaluate(() => !!(window.HHC.state.truncation && window.HHC.state.truncation.droppedRows === 20 && window.HHC.state.truncation.incomingRows === 320)));
let dlBlocked = false;
page.once('download', () => { dlBlocked = true; });
await page.evaluate(() => { window.HHC._exportCsv(); });
await page.waitForTimeout(400);
check('잘린 데이터로 CSV 내보내기 호출해도 다운로드 0', dlBlocked === false);
await page.screenshot({ path: path.join(OUT_DIR, 'desktop-1440-07-truncation.png') });
await page.click('#hzClearRows');
await page.waitForTimeout(400);
check('전체 비우기 → 잘림 기록 해제', await page.evaluate(() => window.HHC.state.truncation === null));
check('잘림 해제 후 내보내기 버튼 다시 활성', await page.evaluate(() => !document.getElementById('hzExportXlsx').disabled && !document.getElementById('hzExportCsv').disabled));

section('9-3. R4 경계값 HOLD — 미분류+지정수량 직접입력 참고 계산 · 음수 수량 vs 확인된 0');
// (9-2에서 전체 비우기 완료 → 1빈행)
const r4row = page.locator('#hzRowList .hz-row').first();
await r4row.locator('.hz-name').fill('알수없는혼합액R4');
await r4row.locator('.hz-name').press('Tab');
await page.waitForTimeout(200);
await r4row.locator('.hz-qty').fill('50');
await r4row.locator('.hz-qty').press('Tab');
await r4row.locator('.hz-unit').selectOption('L');
await r4row.locator('.hz-th').fill('200');
await r4row.locator('.hz-th').press('Tab');
await r4row.locator('.hz-thunit').selectOption('L');
await r4row.locator('.hz-facility').selectOption('옥내저장소');
await page.waitForTimeout(500);
const r4ratioTxt = (await r4row.locator('.hz-r-val').textContent()).replace(/\s+/g, ' ').trim();
const r4msg = await r4row.locator('.hz-row-msg').textContent();
check('미분류+지정수량 직접입력 — R 0.25 참고 표시·참고 계산/판정 보류 안내', r4ratioTxt.includes('0.25') && r4ratioTxt.includes('참고') && r4msg.includes('유별·품명이 미확인') && r4msg.includes('판정 보류'), r4ratioTxt + ' / ' + r4msg.slice(0, 80));
check('미분류 행 배지 — 미분류 · 확인 필요', (await r4row.locator('.hz-cls-badge').textContent()).includes('미분류 · 확인 필요'));
const r4hold = await page.locator('.hz-hold-banner').textContent();
check('HOLD 배너 — 참고 계산 1건은 확정 합계에서 제외', r4hold.includes('판정 보류(HOLD)') && r4hold.includes('분류 미확인 참고 계산 1건') && r4hold.includes('확정 합계에서 제외'), r4hold.slice(0, 150));
check('확정 합계 0.00배(참고 계산 제외) · 구간 배지 판정 보류(HOLD)', near((await page.locator('.hz-sum-total').textContent()).replace(/[^0-9.]/g, ''), 0) && (await page.locator('.hz-sum-band').textContent()).trim().startsWith('판정 보류(HOLD)'));
const r4classTxt = await page.locator('#hzViewClass').textContent();
check('유별 보기 — 미분류 참고 R 0.25배(합계 제외)·확정 판정 보류(HOLD)', r4classTxt.includes('참고 R 0.25배(합계 제외)') && r4classTxt.includes('확정 판정 보류(HOLD)'));
await page.click('#hzViewTabs .hz-vtab[data-view="facility"]');
await page.waitForTimeout(250);
const r4fac1 = await page.locator('#hzViewFacility').textContent();
check('제조소등 카드 — 판정 보류(HOLD) 배지·설치허가 HOLD·대상 아님 단정 없음', r4fac1.includes('판정 보류(HOLD) · 확인 필요 1건') && r4fac1.includes('제조소등 설치허가(지정수량 이상) 대상 여부') && !r4fac1.includes('설치허가 대상 아님'), (r4fac1.match(/제조소등 설치허가[^\n]{0,100}/) || [''])[0]);
await page.locator('#hzViewsCard').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-09-r4-unclassified-hold.png') });
await page.click('#hzViewTabs .hz-vtab[data-view="class"]');
await page.waitForTimeout(150);
// 같은 행을 음수로 바꾸면 참고 계산도 하지 않고 수량 오류
await r4row.locator('.hz-qty').fill('-50');
await r4row.locator('.hz-qty').press('Tab');
await page.waitForTimeout(400);
const r4negMsg = await r4row.locator('.hz-row-msg').textContent();
check('음수로 바꾸면 수량 오류 — 음수 유효하지 않음 안내·R —', r4negMsg.includes('음수 수량(-50)') && r4negMsg.includes('유효하지 않') && (await r4row.locator('.hz-r-val').textContent()).includes('—'), r4negMsg.slice(0, 90));
check('음수 행 오류 표시(is-err)', await r4row.evaluate((el) => el.classList.contains('is-err')));

// 확인된 0 vs 음수 — 전체 비우고 톨루엔 0 L
await page.click('#hzClearRows');
await page.waitForTimeout(200);
const r4z = page.locator('#hzRowList .hz-row').first();
await r4z.locator('.hz-name').fill('톨루엔');
await r4z.locator('.hz-name').press('Tab');
await page.waitForTimeout(200);
await r4z.locator('.hz-qty').fill('0');
await r4z.locator('.hz-qty').press('Tab');
await r4z.locator('.hz-facility').selectOption('옥내저장소');
await page.waitForTimeout(500);
check('확인된 0 — HOLD 배너 없음 · 구간 배지 정상(지정수량 미만)', (await page.locator('.hz-hold-banner').count()) === 0 && (await page.locator('.hz-sum-band').textContent()).includes('지정수량 미만'));
await page.click('#hzViewTabs .hz-vtab[data-view="facility"]');
await page.waitForTimeout(250);
const r4zfac = await page.locator('#hzViewFacility').textContent();
check('확인된 0 — 설치허가·예방규정·안전관리자 비대상 확정', r4zfac.includes('설치허가 대상 아님') && r4zfac.includes('기준 150배 미만 → 비대상') && r4zfac.includes('선임 의무는 발생하지 않습니다'));
await page.click('#hzViewTabs .hz-vtab[data-view="class"]');
await page.waitForTimeout(150);
// 0 → -50 : 확정 불가 HOLD
await r4z.locator('.hz-qty').fill('-50');
await r4z.locator('.hz-qty').press('Tab');
await page.waitForTimeout(500);
check('음수 수량 — HOLD 배너 표시·구간 배지 판정 보류(HOLD)', (await page.locator('.hz-hold-banner').count()) === 1 && (await page.locator('.hz-sum-band').textContent()).trim().startsWith('판정 보류(HOLD)'));
await page.click('#hzViewTabs .hz-vtab[data-view="facility"]');
await page.waitForTimeout(250);
const r4nFac = await page.locator('#hzViewFacility').textContent();
check('음수 수량 — 제조소등 법적 기준 HOLD · 비대상 단정 없음', r4nFac.includes('판정 보류(HOLD) · 확인 필요 1건') && r4nFac.includes('제조소등 설치허가(지정수량 이상) 대상 여부') && !r4nFac.includes('설치허가 대상 아님') && !r4nFac.includes('선임 의무는 발생하지 않습니다'));
await page.locator('#hzViewsCard').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-10-r4-negative-hold.png') });
await page.click('#hzViewTabs .hz-vtab[data-view="class"]');
await page.waitForTimeout(150);
// -50 → 0 : 확정 0 복귀
await r4z.locator('.hz-qty').fill('0');
await r4z.locator('.hz-qty').press('Tab');
await page.waitForTimeout(500);
await page.click('#hzViewTabs .hz-vtab[data-view="facility"]');
await page.waitForTimeout(250);
const r4backFac = await page.locator('#hzViewFacility').textContent();
check('0으로 되돌리면 HOLD 해제 · 설치허가 비대상 확정 복귀', (await page.locator('.hz-hold-banner').count()) === 0 && r4backFac.includes('설치허가 대상 아님'));
await page.click('#hzViewTabs .hz-vtab[data-view="class"]');
await page.waitForTimeout(150);

section('10. 모바일 390×844 — 레이아웃·가로 넘침·스크린샷');
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true });
const mp = await mctx.newPage();
const mErrors = []; mp.on('pageerror', (e) => mErrors.push(e.message));
await mp.route('**/api/chem-search', (route) => { let body = {}; try { body = JSON.parse(route.request().postData() || '{}'); } catch (e) {} return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockChemSearch(body)) }); });
await mp.route('**/api/live-news**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, briefings: [], accidents: [] }) }));
await mp.goto(BASE + '/index.html#calc', { waitUntil: 'load' });
await mp.waitForSelector('#hzRowList .hz-row', { timeout: 15000 });
await mp.evaluate(() => { try { localStorage.removeItem('hsehub.calc.v2'); } catch (e) {} });
await mp.reload({ waitUntil: 'load' });
await mp.waitForSelector('#hzRowList .hz-row', { timeout: 15000 });
await mp.waitForTimeout(800);
await mp.click('#hzClearRows');
await mp.waitForTimeout(200);
await mp.setInputFiles('#hzFileInput', sampleXlsx);
await mp.waitForSelector('#hzMapping:not(.hz-hidden)', { timeout: 10000 });
await mp.click('#hzMapReplace');
await mp.waitForTimeout(400);
await mp.setInputFiles('#hzFileInput', sampleCsv);
await mp.waitForSelector('#hzMapping:not(.hz-hidden)', { timeout: 10000 });
await mp.click('#hzMapAppend');
await mp.waitForTimeout(1800);
check('모바일 11행 반영 · 총 R 5.96배', (await mp.locator('#hzRowList .hz-row').count()) === 11 && near((await mp.locator('.hz-sum-total').textContent()).replace(/[^0-9.]/g, ''), 5.96));
const overflow = await mp.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
check('모바일 가로 넘침 없음', overflow.sw <= overflow.iw + 1, JSON.stringify(overflow));
await mp.evaluate(() => window.scrollTo(0, 0));
await mp.waitForTimeout(200);
await mp.screenshot({ path: path.join(OUT_DIR, 'mobile-390-01-top-rows.png') });
await mp.evaluate(() => document.getElementById('hzSummary').scrollIntoView({ block: 'start' }));
await mp.evaluate(() => window.scrollBy(0, -70));
await mp.waitForTimeout(200);
await mp.screenshot({ path: path.join(OUT_DIR, 'mobile-390-02-summary.png') });
await mp.evaluate(() => document.getElementById('hzViewsCard').scrollIntoView({ block: 'start' }));
await mp.evaluate(() => window.scrollBy(0, -70));
await mp.waitForTimeout(200);
await mp.screenshot({ path: path.join(OUT_DIR, 'mobile-390-03-class-list.png') });
await mp.click('#hzViewTabs .hz-vtab[data-view="facility"]');
await mp.waitForTimeout(300);
await mp.evaluate(() => document.getElementById('hzViewsCard').scrollIntoView({ block: 'start' }));
await mp.evaluate(() => window.scrollBy(0, -70));
await mp.waitForTimeout(200);
await mp.screenshot({ path: path.join(OUT_DIR, 'mobile-390-04-facility.png') });
await mp.click('#hzViewTabs .hz-vtab[data-view="mixing"]');
await mp.waitForTimeout(300);
await mp.evaluate(() => document.getElementById('hzViewsCard').scrollIntoView({ block: 'start' }));
await mp.evaluate(() => window.scrollBy(0, -70));
await mp.waitForTimeout(200);
await mp.screenshot({ path: path.join(OUT_DIR, 'mobile-390-05-mixing.png') });
await mp.evaluate(() => document.getElementById('hzMultiLawCard').scrollIntoView({ block: 'start' }));
await mp.evaluate(() => window.scrollBy(0, -70));
await mp.waitForTimeout(200);
await mp.screenshot({ path: path.join(OUT_DIR, 'mobile-390-06-multilaw.png') });
check('모바일에서 페이지 오류 없음', mErrors.length === 0, mErrors.join(' | '));

section('11. 오류 점검');
const ownErrors = pageErrors.filter((e) => !/supabase|vendor/i.test(e));
check('JS 페이지 오류 없음(데스크톱)', ownErrors.length === 0, ownErrors.join(' | '));
const ownConsole = consoleErrors.filter((t) => !/Failed to load resource/.test(t));
check('콘솔 오류 없음(외부 리소스 404 제외)', ownConsole.length === 0, ownConsole.join(' | '));

await browser.close();
server.close();

const summary = { at: new Date().toISOString(), passed, failed, failures, results, apiCalls, screenshots: fs.readdirSync(OUT_DIR).filter((f) => /\.(png|xlsx|csv)$/.test(f)) };
fs.writeFileSync(path.join(OUT_DIR, 'browser-test-results.json'), JSON.stringify(summary, null, 1));
console.log('\n=== 결과: ' + passed + ' 통과 / ' + failed + ' 실패 ===');
if (failed) { console.log(failures.join('\n')); process.exit(1); }
