/**
 * 기상청 실시간 기상정보(CA 대응) — 실제 브라우저(Playwright · Chromium) 검증
 *
 *   node tests/kma-weather.browser.mjs              # 합성 스텁 응답(오프라인 · 빠름 · 기본)
 *   KMA_LIVE=1 node tests/kma-weather.browser.mjs   # 로컬 서버 → api/kma-weather.js → 실제 기상청 API호출
 *                                                   # (셸의 KMA_API_KEY 사용 · 키는 출력하지 않음)
 *
 * · 이 작업트리의 index.html·CSS·JS 를 로컬 정적 서버로 그대로 서빙한다.
 * · 데스크톱 1440×900 · 모바일 390×844에서 실무도구 하위 탭, 지역 변경(선택·빠른 칩·검색),
 *   핵심 지표·CA 참고·시간별 예보 표시, CSV/Excel 다운로드, 미설정/오류 안내를 확인한다.
 * · 스크린샷·다운로드 파일은 deliverables/kma-weather/ 에 남긴다.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT_DIR = path.join(ROOT, 'deliverables', 'kma-weather');
fs.mkdirSync(OUT_DIR, { recursive: true });
const require = createRequire(import.meta.url);
const LIVE = process.env.KMA_LIVE === '1';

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

let passed = 0, failed = 0; const failures = [];
function check(label, cond, detail = '') {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
}
const section = (t) => console.log('\n■ ' + t);

/* ---------------- 지역 목록 ---------------- */
const REGIONS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/kmaRegions.json'), 'utf8'));
const regionById = new Map(REGIONS.regions.map((r) => [r.id, r]));

/* ---------------- 합성 API 응답(스텁 모드) ---------------- */
function pad2(n) { return (n < 10 ? '0' : '') + n; }
const WD = ['일', '월', '화', '수', '목', '금', '토'];
function ymdPlus(dateStr, addDays) {
  const d = new Date(Date.UTC(+dateStr.slice(0, 4), +dateStr.slice(4, 6) - 1, +dateStr.slice(6, 8) + addDays));
  return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}`;
}
function labelOf(dateStr, timeStr) {
  const d = new Date(Date.UTC(+dateStr.slice(0, 4), +dateStr.slice(4, 6) - 1, +dateStr.slice(6, 8)));
  return `${dateStr.slice(0, 4)}.${dateStr.slice(4, 6)}.${dateStr.slice(6, 8)} (${WD[d.getUTCDay()]}) ${timeStr.slice(0, 2)}:${timeStr.slice(2, 4)}`;
}
const TEMP_BY_ID = { seoul: 4.2, ulsan: 6.1, yeosu: 8.3, daesan: 3.4 };
const DIRS = ['북', '북북동', '북동', '동북동', '동', '동남동', '남동', '남남동', '남', '남남서', '남서', '서남서', '서', '서북서', '북서', '북북서'];
const DIREN = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const dirIdx = (deg) => Math.floor((((deg % 360) + 360) % 360 + 11.25) / 22.5) % 16;

function stubPayload(id) {
  const r = regionById.get(id);
  if (!r) return null;
  const t0 = TEMP_BY_ID[id] !== undefined ? TEMP_BY_ID[id] : 5.0;
  const dirDeg = 263, dwDeg = 83;
  const dir = DIRS[dirIdx(dirDeg)], dw = DIRS[dirIdx(dwDeg)];
  const current = {
    baseDate: '20261229', baseTime: '1100', observedLabel: labelOf('20261229', '1100') + ' KST',
    tempC: t0, humidityPct: 40, windDirDeg: dirDeg, windSpeedMs: 2.5,
    precipTypeCode: '0', precipType: '없음', precipAmount1h: 0, precipAmount1hText: '0 mm',
    uMs: 2.5, vMs: 0.3, windDir16: dir, windDir16En: DIREN[dirIdx(dirDeg)], windDirLabel: dir + '풍',
    downwindDeg: dwDeg, downwindDir16: dw, downwindDir16En: DIREN[dirIdx(dwDeg)], downwindDirLabel: dw + '쪽',
    feelsLikeC: Math.round((t0 - 2.3) * 10) / 10, feelsLikeApplied: true, feelsLikeSeason: 'winter',
    feelsLikeBasis: '기상청 겨울철 체감온도 산출식(10~4월, 기온 10°C 이하·풍속 1.3 m/s 이상)'
  };
  const forecast = [];
  for (let i = 0; i < 6; i++) {
    const hh = 12 + i;
    forecast.push({
      source: 'ultra', date: '20261229', time: pad2(hh) + '00', dateTime: '20261229' + pad2(hh) + '00', timeLabel: labelOf('20261229', pad2(hh) + '00'),
      tempC: Math.round((t0 + i * 0.6) * 10) / 10, humidityPct: 40 + i, windDirDeg: 250 + i * 5, windSpeedMs: 2 + i * 0.2,
      precipProbPct: 10 + i, precipTypeCode: '0', precipType: '없음', precipAmount: '없음', skyCode: '1', sky: '맑음', lightning: 0,
      feelsLikeC: Math.round((t0 + i * 0.6 - 2) * 10) / 10, feelsLikeApplied: true, feelsLikeSeason: 'winter',
      windDir16: DIRS[dirIdx(250 + i * 5)], windDir16En: DIREN[dirIdx(250 + i * 5)], windDirLabel: DIRS[dirIdx(250 + i * 5)] + '풍',
      downwindDeg: (250 + i * 5 + 180) % 360, downwindDir16: DIRS[dirIdx((250 + i * 5 + 180) % 360)], downwindDir16En: DIREN[dirIdx((250 + i * 5 + 180) % 360)],
      downwindDirLabel: DIRS[dirIdx((250 + i * 5 + 180) % 360)] + '쪽'
    });
  }
  // 단기예보: 18:00 부터 3시간 간격 18행 (날짜 넘어감)
  let dstr = '20261229';
  for (let i = 0; i < 18; i++) {
    let hh = 18 + i * 3;
    const addDays = Math.floor(hh / 24);
    hh = hh % 24;
    const ds = ymdPlus(dstr, addDays);
    forecast.push({
      source: 'village', date: ds, time: pad2(hh) + '00', dateTime: ds + pad2(hh) + '00', timeLabel: labelOf(ds, pad2(hh) + '00'),
      tempC: Math.round((t0 - 1 + (i % 5)) * 10) / 10, humidityPct: 45, windDirDeg: (180 + i * 10) % 360, windSpeedMs: 1.5,
      precipProbPct: (i % 4) * 10, precipTypeCode: '0', precipType: '없음', precipAmount: '없음', skyCode: '3', sky: '구름많음', lightning: null,
      feelsLikeC: Math.round((t0 - 1 + (i % 5)) * 10) / 10, feelsLikeApplied: false, feelsLikeSeason: 'winter',
      windDir16: DIRS[dirIdx((180 + i * 10) % 360)], windDir16En: DIREN[dirIdx((180 + i * 10) % 360)], windDirLabel: DIRS[dirIdx((180 + i * 10) % 360)] + '풍',
      downwindDeg: ((180 + i * 10) % 360 + 180) % 360, downwindDir16: DIRS[dirIdx(((180 + i * 10) % 360 + 180) % 360)], downwindDir16En: DIREN[dirIdx(((180 + i * 10) % 360 + 180) % 360)],
      downwindDirLabel: DIRS[dirIdx(((180 + i * 10) % 360 + 180) % 360)] + '쪽'
    });
  }
  return {
    ok: true, configured: true,
    region: { id: r.id, name: r.name, sido: r.sido, nx: r.nx, ny: r.ny, lat: r.lat, lon: r.lon },
    observedAt: { date: '20261229', time: '1100', label: current.observedLabel },
    baseTimes: { ncst: { date: '20261229', time: '1100' }, ufcst: { date: '20261229', time: '1100' }, vfcst: { date: '20261229', time: '1100' } },
    current: current,
    forecast: forecast.slice(0, 24),
    daily: [
      { date: '20261229', dateLabel: '2026.12.29', weekday: '화', tminC: null, tmaxC: 7 },
      { date: '20261230', dateLabel: '2026.12.30', weekday: '수', tminC: -2, tmaxC: 9 },
      { date: '20261231', dateLabel: '2026.12.31', weekday: '목', tminC: 2, tmaxC: 9 }
    ],
    warnings: { available: false, reason: 'not_integrated', message: '기상특보는 기상청 API허브 활용신청 승인 전이라 이 화면에서는 제공하지 않습니다. 초단기실황·초단기예보·단기예보 기준 정보입니다.' },
    partial: [],
    fetchedAt: new Date().toISOString(), fetchedAtKST: '2026-12-29 11:37 KST',
    source: '기상청 API허브 · VilageFcstInfoService_2.0 (초단기실황·초단기예보·단기예보)',
    meta: { region: r.name, grid: { nx: r.nx, ny: r.ny }, forecastRows: 24, note: '테스트 응답' }
  };
}

/* ---------------- 로컬 서버 (정적 + /api/kma-weather) ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
let liveHandler = null;
if (LIVE) {
  if (!process.env.KMA_API_KEY) { console.error('KMA_LIVE=1 인데 KMA_API_KEY 환경변수가 없습니다.'); process.exit(2); }
  liveHandler = require(path.join(ROOT, 'api/kma-weather.js'));
}
let lastApi = null;
function apiResAdapter(res, startedAt) {
  let code = 200;
  const headers = {};
  const out = {
    setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
    status(c) { code = c; return out; },
    json(b) {
      const s = JSON.stringify(b);
      lastApi = { status: code, ok: !!(b && b.ok), error: b && b.error || null, partial: b && b.partial || [], ms: Date.now() - startedAt, bytes: Buffer.byteLength(s), keys: Object.keys(headers) };
      res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, headers));
      res.end(s);
      return out;
    },
    end() { res.writeHead(code, headers); res.end(); return out; }
  };
  return out;
}
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/api/kma-weather') {
    if (LIVE) {
      const q = {};
      for (const [k, v] of u.searchParams.entries()) q[k] = v;
      const fakeReq = { method: req.method, query: q, headers: { 'x-forwarded-for': '127.0.0.1', host: req.headers.host || 'localhost' } };
      try { await liveHandler(fakeReq, apiResAdapter(res, Date.now())); }
      catch (e) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'test_server_error', message: 'handler threw' })); }
      return;
    }
    const body = stubPayload(u.searchParams.get('region') || '');
    if (!body) { res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, error: 'unknown_region', message: '지원하지 않는 지역입니다.' })); return; }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
    return;
  }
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
console.log(`[kma-weather browser] 모드=${LIVE ? 'LIVE(실제 기상청 API)' : 'STUB(합성 응답)'} · ${BASE}`);

const browser = await chromium.launch({ executablePath: PW_EXE || undefined });

async function waitRegion(page, name, timeout = 35000) {
  await page.waitForFunction((n) => {
    const el = document.querySelector('#kwResult .kw-region-name');
    return el && el.textContent.trim() === n;
  }, name, { timeout });
}

try {
  /* ======================================================================== */
  section('1) 데스크톱 1440×900 — 실무도구 하위 탭 · 기상정보 표시');
  const ctxD = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctxD.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));
  await page.goto(`${BASE}/index.html#calc`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#panel-calc:not(.hidden)', { timeout: 15000 });
  await page.waitForSelector('#calcSubTabWeather', { timeout: 15000 });
  check('실무도구 패널에 하위 탭 2개', (await page.locator('.calc-subtab').count()) === 2);
  check('첫 진입 기본은 지정수량 계산기(기존 기능 유지)', await page.locator('#calcSubHazard').isVisible() && !(await page.locator('#calcSubWeather').isVisible()));
  check('기존 계산기 행 렌더 유지', (await page.locator('#calcRows .calc-row').count()) >= 1);

  await page.click('#calcSubTabWeather');
  await page.waitForSelector('#kwRegion', { timeout: 15000 });
  await waitRegion(page, '서울');
  check('기상 탭 클릭 → 기상정보 카드 표시', await page.locator('#calcSubWeather').isVisible() && !(await page.locator('#calcSubHazard').isVisible()));
  check('기본 지역 서울 · 격자 60,127 표시', (await page.locator('.kw-region-meta').innerText()).includes('nx 60, ny 127'));
  if (LIVE) check('LIVE 로컬 서버 /api/kma-weather HTTP 200 · 실제 기상청 응답', lastApi && lastApi.status === 200 && lastApi.ok === true, JSON.stringify(lastApi));
  check('핵심 지표 카드 7개', (await page.locator('.kw-metric').count()) === 7);
  const metricsText = await page.locator('.kw-metrics').innerText();
  check('지표 라벨: 기온·체감온도·상대습도·풍속·풍향·풍하 방향·강수', ['기온', '체감온도', '상대습도', '풍속', '풍향 (16방위)', '풍하 방향', '강수'].every((x) => metricsText.includes(x)));
  check('지표 값 0/공백 아님', await page.locator('.kw-metric .kw-m-val').evaluateAll((els) => els.every((e) => e.textContent.trim() && e.textContent.trim() !== '—')));
  if (!LIVE) {
    check('스텁 서울 기온 4.2°C 표시', (await page.locator('.kw-m-temp .kw-m-val').innerText()).replace(/\s+/g, '').startsWith('4.2°C'));
    check('스텁 체감 1.9°C · 습도 40%', (await page.locator('.kw-m-feel .kw-m-val').innerText()).includes('1.9') && (await page.locator('.kw-m-hum .kw-m-val').innerText()).includes('40'));
    check('스텁 풍향 서풍 263° · 풍하 동쪽', (await page.locator('.kw-m-dir').innerText()).includes('서풍') && (await page.locator('.kw-m-dir').innerText()).includes('263°') && (await page.locator('.kw-m-down').innerText()).includes('동쪽') && (await page.locator('.kw-m-down').innerText()).includes('83°'));
    check('스텁 풍속 2.5 m/s · 9.0 km/h', (await page.locator('.kw-m-wsd').innerText()).includes('2.5') && (await page.locator('.kw-m-wsd').innerText()).includes('9.0 km/h'));
  }
  const caText = await page.locator('.kw-ca').innerText();
  check('CA 비상대응 참고 블록: 풍향·풍하 안내', caText.includes('화학사고(CA) 비상대응 참고') && caText.includes('풍하 방향') && caText.includes('풍상'));
  check('CA 참고: 대기 조건·체감온도 기준', caText.includes('대기 조건') && caText.includes('체감온도 기준'));
  check('기상특보 미제공 안내 표시(오류 아님)', caText.includes('기상특보') && caText.includes('제공하지 않습니다'));
  const dayCount = await page.locator('.kw-day').count();
  check('일별 최고·최저 칩 표시(단기예보 일수)', LIVE ? dayCount >= 3 : dayCount === 3, String(dayCount));
  const fcRows = await page.locator('.kw-fc-row:not(.kw-fc-th)').count();
  check('시간별 예보 행 표시(스텁 24행)', LIVE ? fcRows > 0 : fcRows === 24, String(fcRows));
  check('예보 표 헤더 10열', (await page.locator('.kw-fc-th .kw-fc-c').count()) === 10);
  check('예보 첫 행 초단기 · 뒤쪽 단기 배지', (await page.locator('.kw-fc-row:not(.kw-fc-th)').first().innerText()).includes('초단기') && (await page.locator('.kw-src-village').count()) > 0);
  check('예보 표에 풍향·풍하방향·강수확률 값', /\d+°/.test(await page.locator('.kw-fc-row:not(.kw-fc-th)').nth(1).innerText()) && (await page.locator('.kw-fc-row:not(.kw-fc-th)').nth(1).innerText()).includes('%'));
  check('출처·참고 문구(기상청 API허브)', (await page.locator('.kw-foot').innerText()).includes('기상청 API허브'));
  check('미설정 안내 없음', (await page.locator('#kwResult .kw-notice').count()) === 0);

  /* ---------------- 스크린샷(데스크톱) ---------------- */
  await page.evaluate(() => {
    const el = document.querySelector('#panel-calc');
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 78);
  });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(OUT_DIR, 'desktop-1440-weather.png') });
  await page.locator('.kw-card').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-weather-panel.png') });
  check('데스크톱 스크린샷 저장', fs.existsSync(path.join(OUT_DIR, 'desktop-1440-weather.png')) && fs.statSync(path.join(OUT_DIR, 'desktop-1440-weather.png')).size > 10000);

  /* ======================================================================== */
  section('2) 지역 변경 — 드롭다운 · 빠른 칩 · 검색');
  await page.selectOption('#kwRegion', 'ulsan');
  await waitRegion(page, '울산');
  check('드롭다운 울산 선택 → 제목·격자(102,84)', (await page.locator('.kw-region-meta').innerText()).includes('nx 102, ny 84') && (await page.locator('.kw-region-name').innerText()) === '울산');
  if (!LIVE) check('지역 바뀌면 기온 값도 갱신(6.1°C)', (await page.locator('.kw-m-temp .kw-m-val').innerText()).replace(/\s+/g, '').startsWith('6.1°C'));
  check('빠른 칩 울산 활성 표시', (await page.locator('.kw-chip[data-kw-region="ulsan"]').getAttribute('aria-pressed')) === 'true');

  await page.click('.kw-chip[data-kw-region="yeosu"]');
  await waitRegion(page, '여수');
  check('빠른 칩 여수 → 제목·격자(73,66)', (await page.locator('.kw-region-name').innerText()) === '여수' && (await page.locator('.kw-region-meta').innerText()).includes('nx 73, ny 66'));
  if (!LIVE) check('여수 기온 8.3°C', (await page.locator('.kw-m-temp .kw-m-val').innerText()).replace(/\s+/g, '').startsWith('8.3°C'));

  await page.fill('#kwSearch', '대산');
  await page.waitForTimeout(120);
  const optCount = await page.locator('#kwRegion option').count();
  const optText = await page.locator('#kwRegion').innerText();
  const realOpts = await page.locator('#kwRegion option:not([disabled])').count();
  check('검색 "대산" → 대산 옵션만 노출(현재 지역 자리는 안내)', realOpts === 1 && optText.includes('대산 석유화학단지(서산)') && optCount <= 2, `opts=${optCount} real=${realOpts}`);
  await page.fill('#kwSearch', '없는지역zzz');
  await page.waitForTimeout(120);
  check('검색 결과 없음 안내', (await page.locator('#kwRegion').innerText()).includes('검색 결과가 없습니다'));
  await page.fill('#kwSearch', '');
  await page.waitForTimeout(120);
  check('검색 비우면 전체 지역(82곳) 복귀', (await page.locator('#kwRegion option').count()) === 82);
  await page.selectOption('#kwRegion', 'daesan');
  await waitRegion(page, '대산 석유화학단지(서산)');
  check('검색으로 고른 대산 지역 표시', (await page.locator('.kw-region-name').innerText()).includes('대산 석유화학단지'));
  await page.selectOption('#kwRegion', 'seoul');
  await waitRegion(page, '서울');

  /* ======================================================================== */
  section('3) CSV · Excel(.xlsx) 다운로드');
  const [dlCsv] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-kw-dl="csv"]')]);
  const csvName = dlCsv.suggestedFilename();
  const csvPath = path.join(OUT_DIR, 'sample-export.csv');
  await dlCsv.saveAs(csvPath);
  const csvBuf = fs.readFileSync(csvPath);
  const csvText = csvBuf.toString('utf8');
  check('CSV 파일명(지역·관측시각 포함)', /^기상정보_서울_\d{8}_\d{4}\.csv$/.test(csvName), csvName);
  check('CSV UTF-8 BOM(EF BB BF) 포함', csvBuf[0] === 0xEF && csvBuf[1] === 0xBB && csvBuf[2] === 0xBF);
  const csvLines = csvText.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  check('CSV 헤더 22열', csvLines[0].split(',').length === 22 && csvLines[0].startsWith('구분,지역,시도,격자nx,격자ny,'));
  check('CSV 줄 수 = 헤더+실황+예보 행 수', csvLines.length === 1 + 1 + fcRows, `${csvLines.length} vs ${1 + 1 + fcRows}`);
  check('CSV 실황 행(서울·좌표·풍향·풍하·자료종류)', csvLines[1].startsWith('실황,서울,서울특별시,60,127,') && csvLines[1].endsWith(',초단기실황') && (LIVE ? /쪽/.test(csvLines[1]) : (csvLines[1].includes('서풍') && csvLines[1].includes('동쪽'))), csvLines[1].slice(0, 90));
  check('CSV 예보 행에 초단기예보·단기예보', csvLines[2].includes('초단기예보') && csvLines.some((l) => l.includes('단기예보')));
  check('CSV 파일 3KB 이상', csvBuf.length > 3000, String(csvBuf.length));

  const [dlX] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-kw-dl="xlsx"]')]);
  const xName = dlX.suggestedFilename();
  const xPath = path.join(OUT_DIR, 'sample-export.xlsx');
  await dlX.saveAs(xPath);
  const xBuf = fs.readFileSync(xPath);
  check('XLSX 파일명 .xlsx · 지역 포함', /^기상정보_서울_\d{8}_\d{4}\.xlsx$/.test(xName), xName);
  check('XLSX PK 서명 · 2KB 이상', xBuf[0] === 0x50 && xBuf[1] === 0x4B && xBuf.length > 2000, String(xBuf.length));
  let xlOk = false; let xlDetail = '';
  try {
    const py = `import openpyxl,json,sys\nwb=openpyxl.load_workbook(sys.argv[1])\nws=wb[wb.sheetnames[0]]\nprint(json.dumps({'sheets':wb.sheetnames,'rows':ws.max_row,'cols':ws.max_column,'a1':ws['A1'].value,'b2':ws['B2'].value,'c2':ws['C2'].value,'a3':ws['A3'].value}))`;
    const out = execFileSync('python3', ['-c', py, xPath], { encoding: 'utf8' }).trim();
    const info = JSON.parse(out);
    xlOk = info.sheets.length === 2 && info.sheets[0] === '실황·예보' && info.rows === 1 + 1 + fcRows && info.cols === 22 && info.a1 === '구분' && info.b2 === '서울' && info.a3 === '예보';
    xlDetail = out;
  } catch (e) { xlDetail = 'openpyxl 없음/실패: ' + String(e.message || e).slice(0, 80); }
  check('XLSX openpyxl 로 열림(시트 2개·행 수·헤더 일치)', xlOk, xlDetail);
  check('다운로드 안내 문구 갱신', (await page.locator('#kwDlNote').innerText()).includes('내려받음'));

  /* ======================================================================== */
  section('4) 미설정 · 오류 · 재시도 안내 (라우트 가로채기)');
  await page.route('**/api/kma-weather*', (route) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify({ ok: false, configured: false, error: 'not_configured', message: '기상청 API 인증키(KMA_API_KEY)가 서버 환경변수에 등록되지 않았습니다. 운영(Vercel) 환경변수에 KMA_API_KEY 를 등록하면 바로 조회됩니다.', region: { id: 'seoul', name: '서울', nx: 60, ny: 127 } }) }));
  await page.click('#kwRefresh');
  await page.waitForSelector('#kwResult .kw-notice-warn', { timeout: 8000 });
  const ncText = await page.locator('#kwResult .kw-notice-warn').innerText();
  check('미설정 → configured:false 안내(KMA_API_KEY) · 깨짐 없음', ncText.includes('KMA_API_KEY') && ncText.includes('등록되지 않았습니다'));
  await page.click('#calcSubTabHazard');
  check('미설정에서도 다른 탭(지정수량 계산기) 정상', await page.locator('#calcSubHazard').isVisible());
  await page.unroute('**/api/kma-weather*');
  await page.click('#calcSubTabWeather');
  await waitRegion(page, '서울');
  check('가로채기 해제 후 기상 탭 재진입 → 데이터 복귀', (await page.locator('.kw-region-name').innerText()) === '서울');

  await page.route('**/api/kma-weather*', (route) => route.fulfill({ status: 502, contentType: 'application/json; charset=utf-8', body: JSON.stringify({ ok: false, configured: true, error: 'upstream_timeout', message: '기상청 API 응답 시간이 초과되었습니다.' }) }));
  await page.click('#kwRefresh');
  await page.waitForSelector('#kwResult .kw-notice [data-kw-retry]', { timeout: 8000 });
  check('오류 → 안내 + 다시 불러오기 버튼', (await page.locator('#kwResult .kw-notice').innerText()).includes('응답 시간이 초과'));
  await page.unroute('**/api/kma-weather*');
  await page.click('#kwResult [data-kw-retry]');
  await waitRegion(page, '서울');
  check('다시 불러오기 → 데이터 표시', (await page.locator('.kw-metric').count()) === 7);

  /* ======================================================================== */
  section('5) 상단 메뉴 경로 — 현장 실무 > 실무 도구 > 기상청 기상정보');
  const p2 = await ctxD.newPage();
  await p2.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
  await p2.waitForSelector('#panel-briefing:not(.hidden)', { timeout: 15000 });
  await p2.click('button[data-uh-axis="field"]');
  await p2.waitForSelector('#uhPanelField a[data-calc-sub="weather"]', { state: 'visible', timeout: 5000 });
  check('상단 메뉴 현장 실무에 「기상청 기상정보」 링크', (await p2.locator('#uhPanelField a[data-calc-sub="weather"]').innerText()).includes('기상청 기상정보'));
  await p2.click('#uhPanelField a[data-calc-sub="weather"]');
  await waitRegion(p2, '서울');
  check('메뉴 클릭 → #calc · 기상 탭 활성 · 데이터 표시', (await p2.evaluate(() => location.hash)) === '#calc' && await p2.locator('#calcSubWeather').isVisible() && (await p2.locator('.kw-region-name').innerText()) === '서울');
  check('메뉴 클릭 시 지정수량 계산기 숨김', !(await p2.locator('#calcSubHazard').isVisible()));
  await p2.close();

  check('데스크톱 페이지 JS 오류 0', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 200));
  await ctxD.close();

  /* ======================================================================== */
  section('6) 모바일 390×844 — 레이아웃 · 가로 넘침 0 · 다운로드');
  const ctxM = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true });
  const pm = await ctxM.newPage();
  const mErrors = [];
  pm.on('pageerror', (e) => mErrors.push(String(e && e.message || e)));
  await pm.goto(`${BASE}/index.html#calc`, { waitUntil: 'domcontentloaded' });
  await pm.waitForSelector('#panel-calc:not(.hidden)', { timeout: 15000 });
  await pm.click('#calcSubTabWeather');
  await pm.waitForSelector('#kwRegion', { timeout: 15000 });
  await waitRegion(pm, '서울');
  check('모바일 기상 탭 표시 · 카드 7개', await pm.locator('#calcSubWeather').isVisible() && (await pm.locator('.kw-metric').count()) === 7);
  const ov = await pm.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bodyW: document.body.scrollWidth }));
  check('모바일 390px 가로 넘침 0', ov.sw <= ov.iw + 1 && ov.bodyW <= ov.iw + 1, JSON.stringify(ov));
  const panelBox = await pm.locator('#panel-calc').boundingBox();
  check('실무도구 패널 폭이 화면 안에 들어옴', panelBox && panelBox.x >= -1 && panelBox.x + panelBox.width <= 391, JSON.stringify(panelBox));
  const mobCss = await pm.evaluate(() => {
    const th = document.querySelector('.kw-fc-th');
    const row = document.querySelector('.kw-fc-row:not(.kw-fc-th)');
    const metrics = document.querySelector('.kw-metrics');
    return {
      thDisplay: th ? getComputedStyle(th).display : '',
      rowCols: row ? getComputedStyle(row).gridTemplateColumns.split(' ').length : 0,
      metricCols: metrics ? getComputedStyle(metrics).gridTemplateColumns.split(' ').length : 0
    };
  });
  check('모바일 예보 표 → 카드형(헤더 숨김 · 2열 정보)', mobCss.thDisplay === 'none' && mobCss.rowCols === 2 && mobCss.metricCols === 2, JSON.stringify(mobCss));
  await pm.click('.kw-chip[data-kw-region="ulsan"]');
  await waitRegion(pm, '울산');
  check('모바일 빠른 칩 울산 전환', (await pm.locator('.kw-region-name').innerText()) === '울산');
  const [dlM] = await Promise.all([pm.waitForEvent('download', { timeout: 15000 }), pm.click('[data-kw-dl="csv"]')]);
  check('모바일 CSV 다운로드 동작', /^기상정보_울산_\d{8}_\d{4}\.csv$/.test(dlM.suggestedFilename()), dlM.suggestedFilename());

  await pm.evaluate(() => {
    const el = document.querySelector('#panel-calc');
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 158);
  });
  await pm.waitForTimeout(250);
  await pm.screenshot({ path: path.join(OUT_DIR, 'mobile-390-weather.png') });
  await pm.locator('.kw-card').screenshot({ path: path.join(OUT_DIR, 'mobile-390-weather-panel.png') });
  check('모바일 스크린샷 저장', fs.existsSync(path.join(OUT_DIR, 'mobile-390-weather.png')) && fs.statSync(path.join(OUT_DIR, 'mobile-390-weather.png')).size > 10000);
  check('모바일 페이지 JS 오류 0', mErrors.length === 0, mErrors.join(' | ').slice(0, 200));
  await ctxM.close();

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
