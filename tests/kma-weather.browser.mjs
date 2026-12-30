/**
 * 기상청 실시간 기상정보(CA 대응) — 실제 브라우저(Playwright · Chromium) 검증
 *
 *   node tests/kma-weather.browser.mjs              # 합성 스텁 응답(오프라인 · 빠름 · 기본)
 *   KMA_LIVE=1 node tests/kma-weather.browser.mjs   # 로컬 서버 → api/kma-weather.js → 실제 기상청 API호출
 *                                                   # (셸의 KMA_API_KEY 사용 · 키는 출력하지 않음)
 *
 * · 이 작업트리의 index.html·CSS·JS 를 로컬 정적 서버로 그대로 서빙한다.
 * · 데스크톱 1440×900 · 모바일 390×844에서 실무도구 하위 탭, 2단 상세지역 선택(시·도 → 구·군·산단) + 검색,
 *   기한 설정(6·24·48시간·전체·직접 지정), 필요 데이터 항목 선택(표·CSV·Excel 반영),
 *   핵심 지표·CA 참고·미설정/오류 안내, 모바일 가로 넘침 0을 확인한다.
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

/* ---------------- 지역 목록 · ASOS 관측소 ---------------- */
const REGIONS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/kmaRegions.json'), 'utf8'));
const regionById = new Map(REGIONS.regions.map((r) => [r.id, r]));
const ASOS_STATIONS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/kmaAsosStations.json'), 'utf8')).stations;
function havKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088, D = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * D / 2) ** 2 + Math.cos(lat1 * D) * Math.cos(lat2 * D) * Math.sin((lon2 - lon1) * D / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
function nearestAsosOf(reg) {
  let best = null, bestKm = Infinity;
  for (const s of ASOS_STATIONS) {
    const d = havKm(reg.lat, reg.lon, s.lat, s.lon);
    if (d < bestKm) { bestKm = d; best = s; }
  }
  return { stn: best.stn, name: best.name, lat: best.lat, lon: best.lon, start: best.start || '', distanceKm: Math.round(bestKm * 10) / 10 };
}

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
  const forecastAll = [];
  /* 초단기예보 6행: 2026-12-29 12:00 ~ 17:00 (매시간) */
  for (let i = 0; i < 6; i++) {
    const hh = 12 + i;
    forecastAll.push({
      source: 'ultra', date: '20261229', time: pad2(hh) + '00', dateTime: '20261229' + pad2(hh) + '00', timeLabel: labelOf('20261229', pad2(hh) + '00'),
      tempC: Math.round((t0 + i * 0.6) * 10) / 10, humidityPct: 40 + i, windDirDeg: 250 + i * 5, windSpeedMs: 2 + i * 0.2,
      precipProbPct: 10 + i, precipTypeCode: '0', precipType: '없음', precipAmount: '없음', skyCode: '1', sky: '맑음', lightning: 0,
      feelsLikeC: Math.round((t0 + i * 0.6 - 2) * 10) / 10, feelsLikeApplied: true, feelsLikeSeason: 'winter',
      windDir16: DIRS[dirIdx(250 + i * 5)], windDir16En: DIREN[dirIdx(250 + i * 5)], windDirLabel: DIRS[dirIdx(250 + i * 5)] + '풍',
      downwindDeg: (250 + i * 5 + 180) % 360, downwindDir16: DIRS[dirIdx((250 + i * 5 + 180) % 360)], downwindDir16En: DIREN[dirIdx((250 + i * 5 + 180) % 360)],
      downwindDirLabel: DIRS[dirIdx((250 + i * 5 + 180) % 360)] + '쪽'
    });
  }
  /* 단기예보 22행: 2026-12-29 18:00 부터 3시간 간격 → 2027-01-01 09:00 (전체 28행) */
  for (let i = 0; i < 22; i++) {
    const totalH = 18 + i * 3;
    const addDays = Math.floor(totalH / 24);
    const hh = totalH % 24;
    const ds = ymdPlus('20261229', addDays);
    forecastAll.push({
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
    region: Object.assign({}, { id: r.id, name: r.name, sido: r.sido, nx: r.nx, ny: r.ny, lat: r.lat, lon: r.lon }, { asos: nearestAsosOf(r) }),
    observedAt: { date: '20261229', time: '1100', label: current.observedLabel },
    baseTimes: { ncst: { date: '20261229', time: '1100' }, ufcst: { date: '20261229', time: '1100' }, vfcst: { date: '20261229', time: '1100' } },
    freshness: {
      thresholdMin: 180,
      observed: { date: '20261229', time: '1100', label: current.observedLabel, ageMin: 17, ageText: '17분', stale: false, status: 'fresh', source: '기상청 초단기실황(getUltraSrtNcst)' },
      ultra: { date: '20261229', time: '1100', label: labelOf('20261229', '1100') + ' KST', ageMin: 17, ageText: '17분', stale: false, status: 'fresh', source: '기상청 초단기예보(getUltraSrtFcst)' },
      village: { date: '20261229', time: '1100', label: labelOf('20261229', '1100') + ' KST', ageMin: 17, ageText: '17분', stale: false, status: 'fresh', source: '기상청 단기예보(getVilageFcst)' },
      stale: false, status: 'fresh', message: '', forecastStale: false, forecastWarnings: [],
      uncertainty: '기상청 관측소/격자 기준이며 현장 국지 돌풍·설비 차폐와 다를 수 있으므로 현장 풍향계 확인 필요.'
    },
    dataSources: { ncst: '기상청 초단기실황(getUltraSrtNcst)', ufcst: '기상청 초단기예보(getUltraSrtFcst)', vfcst: '기상청 단기예보(getVilageFcst)' },
    uncertainty: '기상청 관측소/격자 기준이며 현장 국지 돌풍·설비 차폐와 다를 수 있으므로 현장 풍향계 확인 필요.',
    current: current,
    forecast: forecastAll.slice(0, 24),
    forecastAll: forecastAll,
    daily: [
      { date: '20261229', dateLabel: '2026.12.29', weekday: '화', tminC: null, tmaxC: 7 },
      { date: '20261230', dateLabel: '2026.12.30', weekday: '수', tminC: -2, tmaxC: 9 },
      { date: '20261231', dateLabel: '2026.12.31', weekday: '목', tminC: 2, tmaxC: 9 }
    ],
    warnings: { available: false, reason: 'not_integrated', message: '기상특보는 기상청 API허브 활용신청 승인 전이라 이 화면에서는 제공하지 않습니다. 초단기실황·초단기예보·단기예보 기준 정보입니다.' },
    partial: [],
    fetchedAt: new Date().toISOString(), fetchedAtKST: '2026-12-29 11:37 KST',
    source: '기상청 API허브 · VilageFcstInfoService_2.0 (초단기실황·초단기예보·단기예보)',
    meta: {
      region: r.name, grid: { nx: r.nx, ny: r.ny }, forecastRows: 24, forecastAllRows: 28,
      forecastRange: { first: '202612291200', last: '202701010900' }, note: '테스트 응답'
    }
  };
}

/* ---------------- 과거 이력 스텁(1개월 청크 = 시간별 합성 행) ---------------- */
let historyDelayMs = 0;
const historyRequests = [];
const pad4 = (n) => String(n).padStart(2, '0');
function compactMsOf(k) { return Date.UTC(+k.slice(0, 4), +k.slice(4, 6) - 1, +k.slice(6, 8), +k.slice(8, 10), +k.slice(10, 12)); }
const round1n = (n) => Math.round(n * 10) / 10;
function stubHistoryPayload(q) {
  const r = regionById.get(q.region || '');
  if (!r) return null;
  const asos = nearestAsosOf(r);
  const tm1 = String(q.tm1 || ''), tm2 = String(q.tm2 || '');
  const ms1 = compactMsOf(tm1), ms2 = compactMsOf(tm2);
  const rows = [];
  let i = 0;
  for (let ms = ms1; ms <= ms2; ms += 3600000, i++) {
    const d = new Date(ms);
    const y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1, da = d.getUTCDate(), hh = d.getUTCHours();
    const tm = `${y}${pad4(mo)}${pad4(da)}${pad4(hh)}00`;
    const dayNum = Math.floor(i / 24);
    const doy = Math.floor((Date.UTC(y, mo - 1, da) - Date.UTC(y, 0, 1)) / 86400000) + 1;
    const ta = round1n(12 + 12 * Math.sin(2 * Math.PI * (doy - 80) / 365) + 3 * Math.sin(2 * Math.PI * hh / 24) + (dayNum % 5) * 0.4);
    const hm = (hh === 3 && dayNum % 7 === 0) ? null : Math.round(55 + 20 * Math.sin(2 * Math.PI * (hh - 3) / 24));
    let ws, wd;
    if (hh % 7 === 0) { ws = 0.2; wd = null; }                       /* 정온(무풍) */
    else if (hh === 5 && dayNum % 17 === 0) { ws = 2.0; wd = null; } /* 풍향 결측(관측 불가) */
    else { ws = round1n(1.5 + (hh % 5) * 0.8); wd = (hh * 15 + dayNum * 10) % 360; }
    let gd = null, gs = null, gt = null;
    if (hh === 14 && dayNum % 3 === 0) { gs = round1n(10 + (dayNum % 5)); gd = ((wd === null ? 200 : wd) + 20) % 360; gt = '1430'; }
    const rn = (hh === 12 && dayNum % 4 === 0) ? 4.5 : 0;
    const pa = round1n(1013 + 5 * Math.sin(dayNum / 10));
    rows.push({ tm, ta, hm, wd, ws, gd, gs, gt, rn, pa });
  }
  return {
    ok: true, configured: true, mode: 'history',
    region: Object.assign({}, r, { asos }),
    station: asos,
    range: { start: tm1, end: tm2, startLabel: tm1, endLabel: tm2, hours: rows.length },
    rows, count: rows.length,
    meta: {
      requested: { stn: asos.stn, tm1, tm2 }, rawCount: rows.length, dropped: 0, count: rows.length,
      firstTm: rows[0] ? rows[0].tm : null, lastTm: rows[rows.length - 1] ? rows[rows.length - 1].tm : null,
      source: '기상청 API허브 · 지상관측(ASOS) 시간자료(기간 조회) kma_sfctm3.php', fetchedAtKST: '2026-12-29 14:00 KST'
    }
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
      lastApi = { status: code, ok: !!(b && b.ok), error: b && b.error || null, partial: b && b.partial || [], ms: Date.now() - startedAt, bytes: Buffer.byteLength(s), forecastAll: b && Array.isArray(b.forecastAll) ? b.forecastAll.length : 0, keys: Object.keys(headers) };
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
    if (u.searchParams.get('mode') === 'history') {
      historyRequests.push(u.pathname + '?' + u.searchParams.toString());
      if (historyDelayMs > 0) await new Promise((r) => setTimeout(r, historyDelayMs));
      const hbody = stubHistoryPayload({ region: u.searchParams.get('region') || '', tm1: u.searchParams.get('tm1') || '', tm2: u.searchParams.get('tm2') || '' });
      if (!hbody) { res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, error: 'unknown_region', message: '지원하지 않는 지역입니다.' })); return; }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(hbody));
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
/* 테스트 기준 시각 고정 — 스텁 기준시각 11:00 → 경과 40분(fresh). 신선도는 이제 렌더링·다운로드 시점의
   Date.now() 기준으로 매번 재계산하므로 페이지의 시계를 2026-12-29 11:40 KST 로 고정해 검증한다. */
const CLOCK_MS = Date.parse('2026-12-29T11:40:00+09:00');
async function installFakeNow(page, ms) {
  await page.addInitScript((t) => {
    const RealDate = Date;
    const realNow = () => RealDate.now();
    window.__hkmaNow = t;
    function FakeDate(...args) {
      if (!new.target) return new RealDate(realNow()).toString();
      if (args.length === 0 && window.__hkmaNow != null) return new RealDate(window.__hkmaNow);
      return new RealDate(...args);
    }
    FakeDate.prototype = RealDate.prototype;
    FakeDate.now = () => (window.__hkmaNow == null ? realNow() : window.__hkmaNow);
    FakeDate.parse = RealDate.parse;
    FakeDate.UTC = RealDate.UTC;
    window.Date = FakeDate;
  }, ms);
}

async function waitRegion(page, name, timeout = 35000) {
  await page.waitForFunction((n) => {
    const el = document.querySelector('#kwResult .kw-region-name');
    return el && el.textContent.trim() === n;
  }, name, { timeout });
}
const fcRowCount = (page) => page.locator('.kw-fc-row:not(.kw-fc-th)').count();
const apiAll = () => (lastApi && lastApi.forecastAll) || 0;
const fcHeaderCount = (page) => page.locator('.kw-fc-th .kw-fc-c').count();
const metricCount = (page) => page.locator('.kw-metric').count();
async function downloadCsv(page, savePath) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-kw-dl="csv"]')]);
  if (savePath) await dl.saveAs(savePath);
  return dl;
}
async function downloadXlsx(page, savePath) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-kw-dl="xlsx"]')]);
  if (savePath) await dl.saveAs(savePath);
  return dl;
}
function readXlsxInfo(xPath) {
  const py = `import openpyxl,json,sys\nwb=openpyxl.load_workbook(sys.argv[1])\nws=wb[wb.sheetnames[0]]\nprint(json.dumps({'sheets':wb.sheetnames,'rows':ws.max_row,'cols':ws.max_column,'a1':ws['A1'].value,'b2':ws['B2'].value,'c2':ws['C2'].value,'a3':ws['A3'].value,'headers':[c.value for c in ws[1]],'row2':[c.value for c in ws[2]],'row3':[c.value for c in ws[3]]},ensure_ascii=False))`;
  const out = execFileSync('python3', ['-c', py, xPath], { encoding: 'utf8' }).trim();
  return JSON.parse(out);
}
function readXlsxSheetsInfo(xPath) {
  const py = `import openpyxl,json,sys\nwb=openpyxl.load_workbook(sys.argv[1],read_only=True)\nout={'sheets':wb.sheetnames,'rows':{},'cols':{}}\nfor n in wb.sheetnames:\n    ws=wb[n]; ws.reset_dimensions()\n    r=0; c=0\n    for row in ws.iter_rows(values_only=True):\n        r+=1; c=max(c,len(row))\n    out['rows'][n]=r; out['cols'][n]=c\nws=wb[wb.sheetnames[1]]; ws.reset_dimensions()\nit=ws.iter_rows(min_row=1,max_row=2,values_only=True)\nout['dataHead']=[list(r) for r in it]\nprint(json.dumps(out,ensure_ascii=False,default=str))`;
  const out = execFileSync('python3', ['-c', py, xPath], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }).trim();
  return JSON.parse(out);
}
function readXlsxSummaryCells(xPath) {
  const py = `import openpyxl,json,sys
wb=openpyxl.load_workbook(sys.argv[1],read_only=True)
ws=wb[wb.sheetnames[0]]; ws.reset_dimensions()
by={}; rows=0; failed=''; failedNote=''; stopNote=''
for row in ws.iter_rows(values_only=True):
    rows+=1
    if row and row[0] is not None:
        k=str(row[0]); by[k]=row[1] if len(row)>1 else None
        if k=='수집 구간 — 실패': failed=row[2] or ''; failedNote=str(row[2] or '')
        if k=='수집 중단 사유': stopNote=str(row[2] or '')
ws2=wb[wb.sheetnames[1]]; ws2.reset_dimensions(); d=0
for _ in ws2.iter_rows(values_only=True): d+=1
print(json.dumps({'rows':rows,'byKey':by,'failedNote':failedNote,'stopNote':stopNote,'dataRows':d},ensure_ascii=False,default=str))`;
  const out = execFileSync('python3', ['-c', py, xPath], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }).trim();
  return JSON.parse(out);
}

try {
  /* ======================================================================== */
  section('1) 데스크톱 1440×900 — 실무도구 하위 탭 · 기상정보 · 고도화 필터 UI');
  const ctxD = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctxD.newPage();
  if (!LIVE) await installFakeNow(page, CLOCK_MS);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));
  await page.goto(`${BASE}/index.html#calc`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#panel-calc:not(.hidden)', { timeout: 15000 });
  await page.waitForSelector('#calcSubTabWeather', { timeout: 15000 });
  check('실무도구 패널에 하위 탭 2개', (await page.locator('.calc-subtab').count()) === 2);
  check('첫 진입 기본은 지정수량 계산기(기존 기능 유지)', await page.locator('#calcSubHazard').isVisible() && !(await page.locator('#calcSubWeather').isVisible()));
  // PR #69(위험물 지정수량 계산기 업그레이드) 병합으로 기존 #calcRows 간이 계산기는 #hazmatCalcRoot(js/hazmat-calc.js) 렌더로 대체됐다.
  await page.waitForSelector('#hzRowList .hz-row', { timeout: 15000 });
  check('기존 계산기(지정수량 — PR #69 업그레이드) 렌더 유지', (await page.locator('#hazmatCalcRoot .hz-hero').count()) >= 1 && (await page.locator('#hzRowList .hz-row').count()) >= 1);

  await page.click('#calcSubTabWeather');
  await page.waitForSelector('#kwRegion', { timeout: 15000 });
  await waitRegion(page, '서울');
  check('기상 탭 클릭 → 기상정보 카드 표시', await page.locator('#calcSubWeather').isVisible() && !(await page.locator('#calcSubHazard').isVisible()));
  check('기본 지역 서울 · 격자 60,127 표시', (await page.locator('.kw-region-meta').innerText()).includes('nx 60, ny 127'));
  if (LIVE) check('LIVE 로컬 서버 /api/kma-weather HTTP 200 · 실제 기상청 응답', lastApi && lastApi.status === 200 && lastApi.ok === true, JSON.stringify(lastApi));
  check('핵심 지표 카드 7개(전체 항목 기본)', (await metricCount(page)) === 7, String(await metricCount(page)));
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
  const fcRows0 = await fcRowCount(page);
  check('기본 기한 전체 → 시간별 예보 전체 행 표시(스텁 28행)', LIVE ? (fcRows0 > 0 && lastApi && lastApi.forecastAll === fcRows0) : fcRows0 === 28, `${fcRows0}${LIVE ? ' / API forecastAll ' + (lastApi && lastApi.forecastAll) : ''}`);
  check('예보 표 헤더 10열(시각 + 항목 9열)', (await fcHeaderCount(page)) === 10, String(await fcHeaderCount(page)));
  check('예보 첫 행 초단기 · 뒤쪽 단기 배지', (await page.locator('.kw-fc-row:not(.kw-fc-th)').first().innerText()).includes('초단기') && (await page.locator('.kw-src-village').count()) > 0);
  check('예보 표에 풍향·풍하방향·강수확률 값', /\d+°/.test(await page.locator('.kw-fc-row:not(.kw-fc-th)').nth(1).innerText()) && (await page.locator('.kw-fc-row:not(.kw-fc-th)').nth(1).innerText()).includes('%'));
  check('출처·참고 문구(기상청 API허브)', (await page.locator('.kw-foot').innerText()).includes('기상청 API허브'));
  check('미설정 안내 없음', (await page.locator('#kwResult .kw-notice').count()) === 0);

  /* 신선도·출처·불확실성 */
  const freshText = await page.locator('.kw-fresh').innerText();
  check('실황 카드: 실황 관측시각·경과 시간·출처 표시', freshText.includes('실황 관측') && /\d{4}\.\d{2}\.\d{2}.*\d{2}:\d{2} KST/.test(freshText) && freshText.includes('경과') && freshText.includes('출처: 기상청 초단기실황'), freshText.replace(/\n/g, ' | ').slice(0, 120));
  check('실황 카드: 예보 발표시각(초단기예보·단기예보)·출처 표시', freshText.includes('예보 발표') && freshText.includes('초단기예보') && freshText.includes('단기예보') && freshText.includes('getUltraSrtFcst') && freshText.includes('getVilageFcst'));
  check('실황 카드: CA 참고 불확실성 문구(관측소/격자 기준·현장 풍향계 확인 필요)', freshText.includes('불확실성') && freshText.includes('기상청 관측소/격자 기준') && freshText.includes('설비 차폐') && freshText.includes('현장 풍향계 확인 필요'));
  if (!LIVE) check('스텁 신선도: 경과 40분 · 최신 · 주의 아님', freshText.includes('경과 40분') && freshText.includes('최신') && !freshText.includes('신선도 주의') && (await page.locator('.kw-fresh.is-stale').count()) === 0, freshText.replace(/\n/g, ' | ').slice(0, 100));
  const fcFreshText = await page.locator('.kw-fc-fresh').innerText();
  check('예보 표 상단: 예보 발표시각·출처(초단기예보·단기예보)·불확실성 안내', fcFreshText.includes('예보 발표시각') && /\d{4}\.\d{2}\.\d{2}.*\d{2}:\d{2} KST/.test(fcFreshText) && fcFreshText.includes('기상청 초단기예보') && fcFreshText.includes('기상청 단기예보'), fcFreshText.slice(0, 120));

  /* 고도화 필터 UI 존재 확인 */
  const sidoOpts = await page.locator('#kwSido option').allInnerTexts();
  check('1차 시·도 선택 19개 옵션(전체 + 17개 시·도 + 주요 산업단지)', sidoOpts.length === 19 && sidoOpts[0] === '전체' && sidoOpts.includes('주요 산업단지') && sidoOpts.includes('울산광역시'), String(sidoOpts.length));
  check('초기 1차 시·도 = 서울특별시 · 2차 = 서울(기본 지역)', (await page.inputValue('#kwSido')) === '서울특별시' && (await page.inputValue('#kwRegion')) === 'seoul');
  const seoulOptCount = await page.locator('#kwRegion option:not([disabled])').count();
  check('서울특별시 2차 옵션 26곳(서울 대표 + 25개 구)', LIVE ? seoulOptCount >= 26 : seoulOptCount === 26, String(seoulOptCount));
  check('2차 옵션에 서울 강남구·종로구 + 기존 서울', (await page.locator('#kwRegion').innerText()).includes('서울 강남구') && (await page.locator('#kwRegion').innerText()).includes('서울 종로구') && seoulOptCount === 26);
  check('기한 프리셋 버튼 5개(6·24·48시간·전체·직접 지정)', (await page.locator('[data-kw-period]').count()) === 5 && (await page.locator('[data-kw-period="all"]').getAttribute('aria-pressed')) === 'true');
  check('필요 데이터 항목 체크박스 8개 · 기본 전체 선택', (await page.locator('#kwFields input[data-kw-field]').count()) === 8 && (await page.locator('#kwFields input[data-kw-field]:checked').count()) === 8);
  if (!LIVE) check('기한 안내 문구: 전체 28건(최대 3일)', (await page.locator('#kwPeriodNote').innerText()).includes('전체 28건'), await page.locator('#kwPeriodNote').innerText());
  const hintText = await page.locator('.kw-hint').innerText();
  check('기한 안내: 예특보 API는 3일까지 · 과거는 ASOS 장기 이력 조회 안내', hintText.includes('3일') && hintText.includes('과거') && hintText.includes('ASOS') && hintText.includes('20년'), hintText.slice(0, 90));
  check('초기 직접 지정 영역 숨김(직접 지정 선택 전)', !(await page.locator('#kwRangeBox').isVisible()));

  /* ---------------- 스크린샷(데스크톱 기본) ---------------- */
  await page.evaluate(() => {
    const el = document.querySelector('#panel-calc');
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 78);
  });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(OUT_DIR, 'desktop-1440-weather.png') });
  await page.locator('.kw-card').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-weather-panel.png') });
  check('데스크톱 스크린샷 저장', fs.existsSync(path.join(OUT_DIR, 'desktop-1440-weather.png')) && fs.statSync(path.join(OUT_DIR, 'desktop-1440-weather.png')).size > 10000);

  /* ======================================================================== */
  section('2) 도시별 상세지역 — 1차 시·도 → 2차 구·군·산단 2단 선택 · 통합 검색');
  await page.selectOption('#kwSido', '울산광역시');
  await page.waitForTimeout(100);
  const ulsanOpts = await page.locator('#kwRegion option:not([disabled])').allInnerTexts();
  check('1차 울산광역시 → 2차에 울산·남구·울주군·미포·온산산단 8곳', ulsanOpts.length === 8 && ['울산', '울산 남구', '울산 울주군', '울산 미포산단', '울산 온산산단'].every((n) => ulsanOpts.includes(n)), ulsanOpts.join(', '));
  await page.selectOption('#kwRegion', 'ulsan-nam-gu');
  await waitRegion(page, '울산 남구');
  check('2차 울산 남구 선택 → 제목·격자(102,84) 표시', (await page.locator('.kw-region-name').innerText()) === '울산 남구' && (await page.locator('.kw-region-meta').innerText()).includes('nx 102, ny 84'));
  check('2차 선택 시 1차 시·도 유지(울산광역시)', (await page.inputValue('#kwSido')) === '울산광역시');

  await page.selectOption('#kwSido', '__sandan__');
  await page.waitForTimeout(100);
  const sandanOpts = await page.locator('#kwRegion option:not([disabled])').allInnerTexts();
  check('1차 주요 산업단지 → 2차 산단 18곳', sandanOpts.length === 18 && ['여수국가산단', '대산 석유화학단지(서산)', '부산 녹산산단', '울산 온산산단', '울산 미포산단', '안산 반월국가산단', '영암 대불국가산단', '동해 북평국가산단', '부산 신평·장림산단'].every((n) => sandanOpts.includes(n)), String(sandanOpts.length));
  await page.selectOption('#kwRegion', 'yeosu-sandan');
  await waitRegion(page, '여수국가산단');
  check('2차 여수국가산단 선택 → 제목·격자(73,67)', (await page.locator('.kw-region-name').innerText()) === '여수국가산단' && (await page.locator('.kw-region-meta').innerText()).includes('nx 73, ny 67'));

  await page.selectOption('#kwSido', '');
  await page.waitForTimeout(100);
  const allOptCount = await page.locator('#kwRegion option:not([disabled])').count();
  check('1차 전체 → 2차 옵션 전체 286곳', allOptCount === 286, String(allOptCount));

  await page.fill('#kwSearch', '대산');
  await page.waitForTimeout(120);
  const searchOpts = await page.locator('#kwRegion option:not([disabled])').allInnerTexts();
  check('검색 "대산" → 대산 석유화학단지 1곳만 노출', searchOpts.length === 1 && searchOpts[0].includes('대산 석유화학단지'), searchOpts.join(', '));
  await page.selectOption('#kwRegion', 'daesan');
  await waitRegion(page, '대산 석유화학단지(서산)');
  check('검색 결과 선택 → 대산 표시 · 검색 비움 · 1차 충청남도 동기화', (await page.locator('.kw-region-name').innerText()).includes('대산 석유화학단지') && (await page.inputValue('#kwSearch')) === '' && (await page.inputValue('#kwSido')) === '충청남도');
  if (!LIVE) check('대산 기온 3.4°C', (await page.locator('.kw-m-temp .kw-m-val').innerText()).replace(/\s+/g, '').startsWith('3.4°C'));
  const chungnamOptCount = await page.locator('#kwRegion option:not([disabled])').count();
  check('2차가 충청남도 목록으로 복귀(18곳)', chungnamOptCount === 18, String(chungnamOptCount));

  await page.fill('#kwSearch', '없는지역zzz');
  await page.waitForTimeout(120);
  check('검색 결과 없음 안내', (await page.locator('#kwRegion').innerText()).includes('검색 결과가 없습니다'));
  await page.fill('#kwSearch', '');
  await page.waitForTimeout(120);

  /* 검색 버튼·Enter — 결과 1곳이면 바로 선택·조회, 여러 곳이면 목록 필터 후 선택 대기 */
  check('지역 검색 입력 우측에 「검색」 버튼 존재', await page.locator('#kwSearchBtn').isVisible() && (await page.locator('#kwSearchBtn').innerText()).trim() === '검색');
  await page.fill('#kwSearch', '대산');
  await page.click('#kwSearchBtn');
  await waitRegion(page, '대산 석유화학단지(서산)');
  check('검색 버튼 클릭 → 결과 1곳 자동 선택·조회(대산) · 검색 비움 · 1차 충청남도', (await page.locator('.kw-region-name').innerText()).includes('대산 석유화학단지') && (await page.inputValue('#kwSearch')) === '' && (await page.inputValue('#kwSido')) === '충청남도');
  await page.fill('#kwSearch', '여수');
  await page.press('#kwSearch', 'Enter');
  await page.waitForTimeout(150);
  const enterOpts = await page.locator('#kwRegion option:not([disabled])').allInnerTexts();
  check('검색 입력에서 Enter → 결과 2곳(여수·여수국가산단) 목록 필터 · 안내 문구', enterOpts.length === 2 && enterOpts.some((t) => t.includes('여수국가산단')) && (await page.locator('#kwStatus').innerText()).includes('검색 결과 2곳'), enterOpts.join(', '));
  await page.fill('#kwSearch', '');
  await page.waitForTimeout(120);

  await page.click('.kw-chip[data-kw-region="ulsan"]');
  await waitRegion(page, '울산');
  check('빠른 칩 울산 → 제목·격자(102,84) · 1차 울산광역시 동기화', (await page.locator('.kw-region-name').innerText()) === '울산' && (await page.locator('.kw-region-meta').innerText()).includes('nx 102, ny 84') && (await page.inputValue('#kwSido')) === '울산광역시');
  if (!LIVE) check('지역 바뀌면 기온 값도 갱신(6.1°C)', (await page.locator('.kw-m-temp .kw-m-val').innerText()).replace(/\s+/g, '').startsWith('6.1°C'));
  check('빠른 칩 울산 활성 표시', (await page.locator('.kw-chip[data-kw-region="ulsan"]').getAttribute('aria-pressed')) === 'true');

  await page.click('.kw-chip[data-kw-region="yeosu"]');
  await waitRegion(page, '여수');
  check('빠른 칩 여수 → 제목·격자(73,66) · 1차 전라남도', (await page.locator('.kw-region-name').innerText()) === '여수' && (await page.locator('.kw-region-meta').innerText()).includes('nx 73, ny 66') && (await page.inputValue('#kwSido')) === '전라남도');
  if (!LIVE) check('여수 기온 8.3°C', (await page.locator('.kw-m-temp .kw-m-val').innerText()).replace(/\s+/g, '').startsWith('8.3°C'));

  await page.selectOption('#kwSido', '세종특별자치시');
  await waitRegion(page, '세종');
  check('시·도에 지역 1곳(세종) → 자동 선택·조회', (await page.inputValue('#kwRegion')) === 'sejong' && (await page.locator('.kw-region-name').innerText()) === '세종');

  await page.selectOption('#kwSido', '서울특별시');
  await page.waitForTimeout(100);
  await page.selectOption('#kwRegion', 'seoul');
  await waitRegion(page, '서울');

  /* ======================================================================== */
  section('3) 기한 설정 — 프리셋(6·24·48시간·전체) · 직접 지정 · 과거 이력 안내');
  const rowsAll0 = await fcRowCount(page);
  check('기본 전체 → 예보 전체 행(스텁 28행 · LIVE는 API forecastAll)', LIVE ? (rowsAll0 === apiAll() && rowsAll0 > 24) : rowsAll0 === 28, `${rowsAll0} / API ${apiAll()}`);
  await page.click('[data-kw-period="6"]');
  await page.waitForTimeout(80);
  const rows6 = await fcRowCount(page);
  check('6시간 프리셋 → 예보 6행(스텁 12:00~17:00)', LIVE ? (rows6 === 6 && (await page.locator('#kwPeriodNote').innerText()).includes('예보 6건')) : (rows6 === 6 && (await page.locator('.kw-fc-row:not(.kw-fc-th)').first().innerText()).includes('12:00') && (await page.locator('.kw-fc-row:not(.kw-fc-th)').last().innerText()).includes('17:00')), `${rows6}건`);
  check('6시간 프리셋 활성 · 안내 문구', (await page.locator('[data-kw-period="6"]').getAttribute('aria-pressed')) === 'true' && (await page.locator('#kwPeriodNote').innerText()).includes('6시간'), await page.locator('#kwPeriodNote').innerText());

  await page.click('[data-kw-period="24"]');
  await page.waitForTimeout(80);
  const rows24 = await fcRowCount(page);
  check('24시간 프리셋 → 예보 24시간 이내(스텁 12행 · LIVE 24행)', LIVE ? rows24 === 24 : rows24 === 12, String(rows24));
  await page.click('[data-kw-period="48"]');
  await page.waitForTimeout(80);
  const rows48 = await fcRowCount(page);
  check('48시간 프리셋 → 예보 48시간 이내(스텁 20행 · LIVE 48행)', LIVE ? rows48 === 48 : rows48 === 20, String(rows48));
  await page.click('[data-kw-period="all"]');
  await page.waitForTimeout(80);
  const rowsAllBack = await fcRowCount(page);
  check('전체(최대 3일) 프리셋 → 전체 행 복귀(스텁 28행)', LIVE ? rowsAllBack === apiAll() : rowsAllBack === 28, String(rowsAllBack));

  await page.click('[data-kw-period="custom"]');
  await page.waitForTimeout(100);
  const rStartDate = await page.inputValue('#kwRangeStartDate');
  const rStartHour = await page.inputValue('#kwRangeStartHour');
  const rEndDate = await page.inputValue('#kwRangeEndDate');
  const rEndHour = await page.inputValue('#kwRangeEndHour');
  check('직접 지정 → 날짜·시각 셀렉트 4개+「예보 조회」 버튼 표시(datetime-local 아님)', await page.locator('#kwRangeBox').isVisible() && (await page.locator('#kwRangeBox input[type="datetime-local"]').count()) === 0 && await page.locator('#kwRangeStartDate').isVisible() && await page.locator('#kwRangeStartHour').isVisible() && await page.locator('#kwRangeEndDate').isVisible() && await page.locator('#kwRangeEndHour').isVisible() && await page.locator('#kwRangeApply').isVisible() && (await page.locator('#kwRangeApply').innerText()).trim() === '예보 조회', `${rStartDate} ${rStartHour}:00 ~ ${rEndDate} ${rEndHour}:00`);
  if (!LIVE) {
    check('기본 직접 지정 범위: 12.29 12:00 ~ 12.30 11:00 (지금부터 24시간)', rStartDate === '2026-12-29' && rStartHour === '12' && rEndDate === '2026-12-30' && rEndHour === '11', `${rStartDate} ${rStartHour} ~ ${rEndDate} ${rEndHour}`);
    const dateOpts = await page.locator('#kwRangeStartDate option').evaluateAll((els) => els.map((e) => ({ v: e.value, t: e.textContent })));
    check('날짜 선택지: 예보가 있는 4일(12.29 오늘 ~ 01.01)만 · 과거 날짜 없음', dateOpts.length === 4 && dateOpts[0].v === '2026-12-29' && dateOpts[0].t.includes('오늘') && dateOpts[3].v === '2027-01-01' && !dateOpts.some((o) => o.v < '2026-12-29'), JSON.stringify(dateOpts));
    const hourOpts = await page.locator('#kwRangeStartHour option').evaluateAll((els) => els.map((e) => e.value + '=' + e.textContent));
    check('시각 선택지 24개(00:00 ~ 23:00)', hourOpts.length === 24 && hourOpts[0] === '00=00:00' && hourOpts[23] === '23=23:00', hourOpts.slice(0, 2).join(','));
  }
  const rowsDefCustom = await fcRowCount(page);
  check('직접 지정 기본 범위 → 지금부터 24시간(스텁 12행 · LIVE 24행)', LIVE ? rowsDefCustom === 24 : rowsDefCustom === 12, String(rowsDefCustom));

  /* 날짜·시각 셀렉트 변경 → 자동 반영 */
  await page.selectOption('#kwRangeStartDate', '2026-12-30');
  await page.selectOption('#kwRangeStartHour', '00');
  await page.selectOption('#kwRangeEndDate', '2026-12-30');
  await page.selectOption('#kwRangeEndHour', '12');
  await page.waitForTimeout(120);
  const rowsCustom = await fcRowCount(page);
  check('직접 지정 12.30 00:00~12:00 → 예보 5행(스텁 3시간 간격 · LIVE 13행)', LIVE ? (rowsCustom >= 5 && rowsCustom <= 13) : rowsCustom === 5, String(rowsCustom));
  const noteCustom = await page.locator('#kwPeriodNote').innerText();
  check('직접 지정 안내: 적용 기한·예보 건수', noteCustom.includes('2026.12.30 00:00') && noteCustom.includes('2026.12.30 12:00') && noteCustom.includes('예보 ' + rowsCustom + '건'), noteCustom);
  check('예보 표 첫 행 2026.12.30 00:00', (await page.locator('.kw-fc-row:not(.kw-fc-th)').first().innerText()).includes('12.30') && (await page.locator('.kw-fc-row:not(.kw-fc-th)').first().innerText()).includes('00:00'));

  /* 「예보 조회」 버튼 — 클릭 시 같은 범위를 적용하고 눈에 보이는 피드백을 남긴다 */
  await page.selectOption('#kwRangeEndHour', '09');
  await page.waitForTimeout(100);
  check('드롭다운 변경만으로도 자동 반영(12.30 00:00~09:00 → 스텁 4행)', LIVE ? true : (await fcRowCount(page)) === 4, String(await fcRowCount(page)));
  await page.click('#kwRangeApply');
  await page.waitForTimeout(120);
  const fbTxt = await page.locator('#kwRangeFeedback').innerText();
  check('「예보 조회」 버튼 클릭 → 적용 피드백(적용됨 · 기한 · 예보 N건) 표시 · is-ok', fbTxt.includes('적용됨') && fbTxt.includes('2026.12.30 00:00') && fbTxt.includes('2026.12.30 09:00') && fbTxt.includes('예보 ' + (LIVE ? (await fcRowCount(page)) : 4) + '건') && (await page.locator('#kwRangeFeedback').getAttribute('class')).includes('is-ok'), fbTxt);
  check('「예보 조회」 후에도 표 행 유지(LIVE 5~13행 / 스텁 4행)', LIVE ? ((await fcRowCount(page)) >= 5) : (await fcRowCount(page)) === 4, String(await fcRowCount(page)));
  await page.selectOption('#kwRangeEndHour', '12');
  await page.click('#kwRangeApply');
  await page.waitForTimeout(120);
  check('「예보 조회」 재클릭 → 12:00 까지 복귀(스텁 5행) · 피드백 갱신', LIVE ? true : ((await fcRowCount(page)) === 5 && (await page.locator('#kwRangeFeedback').innerText()).includes('12:00')), await page.locator('#kwRangeFeedback').innerText());

  /* 직접 지정 기한이 CSV·Excel에 반영 */
  const csvCustomPath = path.join(OUT_DIR, 'sample-export-custom-5rows.csv');
  const dlC = await downloadCsv(page, csvCustomPath);
  const csvC = fs.readFileSync(csvCustomPath, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  const expectCustomRows = LIVE ? 2 + rowsCustom : 7;
  check('기한 반영 CSV: 헤더+실황+기한 내 예보 행 · 헤더 27열', csvC.length === expectCustomRows && csvC[0].split(',').length === 27, `${csvC.length} / ${csvC[0].split(',').length} — ${dlC.suggestedFilename()}`);
  check('CSV 예보 행 모두 12.30 · 12:00 이하', csvC.slice(2).every((l) => l.includes('2026.12.30')) && csvC[csvC.length - 1].includes('12:00'), csvC[csvC.length - 1].slice(0, 80));
  const xlsxCustomPath = path.join(OUT_DIR, 'sample-export-custom-5rows.xlsx');
  await downloadXlsx(page, xlsxCustomPath);
  let xCostomInfo = null;
  try { xCostomInfo = readXlsxInfo(xlsxCustomPath); } catch (e) { xCostomInfo = { error: String(e.message || e).slice(0, 80) }; }
  check('기한 반영 XLSX: 행 일치 · 열 27 (openpyxl)', xCostomInfo.rows === expectCustomRows && xCostomInfo.cols === 27 && xCostomInfo.a3 === '예보', JSON.stringify({ rows: xCostomInfo.rows, cols: xCostomInfo.cols, a3: xCostomInfo.a3, err: xCostomInfo.error }));

  /* 과거 날짜는 선택지에 없음 + 과거 이력 탭 안내 링크 · 예보 전 시각·역전 범위 안내 */
  const histHint = await page.locator('.kw-range-hist').innerText();
  check('직접 지정 안내: "과거 날짜·시간 기록은 「과거 장기 이력 조회」(7일~20년) 탭에서 조회하세요" + 탭 이동 버튼', histHint.includes('과거 날짜·시간 기록은') && histHint.includes('과거 장기 이력 조회') && histHint.includes('탭에서 조회하세요') && await page.locator('[data-kw-goto-hist]').isVisible(), histHint);
  await page.selectOption('#kwRangeStartDate', '2026-12-29');
  await page.selectOption('#kwRangeStartHour', '00');
  await page.selectOption('#kwRangeEndDate', '2026-12-29');
  await page.selectOption('#kwRangeEndHour', '06');
  await page.click('#kwRangeApply');
  await page.waitForTimeout(120);
  check('예보 전 시각(오늘 00:00~06:00) → 예보 0행 + 「과거 장기 이력 조회」 탭 안내 문구', (await fcRowCount(page)) === 0 && (await page.locator('.kw-fc-empty').innerText()).includes('「과거 장기 이력 조회」 탭을 이용하세요'), await page.locator('.kw-fc-empty').innerText());
  await page.selectOption('#kwRangeStartDate', '2026-12-30');
  await page.selectOption('#kwRangeStartHour', '12');
  await page.selectOption('#kwRangeEndDate', '2026-12-30');
  await page.selectOption('#kwRangeEndHour', '00');
  await page.click('#kwRangeApply');
  await page.waitForTimeout(120);
  check('시작>종료 → 0행 + 「예보 조회」 피드백 오류(시작 시각이 종료 시각보다 늦습니다 · is-err)', (await fcRowCount(page)) === 0 && (await page.locator('.kw-fc-empty').innerText()).includes('종료 시각보다 늦습니다') && (await page.locator('#kwRangeFeedback').innerText()).includes('종료 시각보다 늦습니다') && (await page.locator('#kwRangeFeedback').getAttribute('class')).includes('is-err'), await page.locator('#kwRangeFeedback').innerText());

  await page.click('[data-kw-period="all"]');
  await page.waitForTimeout(100);
  check('전체 프리셋 복귀 → 전체 행 · 직접 지정 영역 숨김 · 피드백 초기화', (LIVE ? (await fcRowCount(page)) === apiAll() : (await fcRowCount(page)) === 28) && !(await page.locator('#kwRangeBox').isVisible()) && (await page.locator('#kwRangeFeedback').innerText()) === '');

  /* 과거 이력 탭 이동 버튼 — 탭 전환 + 스크롤(그 뒤 실시간 탭 복귀) */
  await page.click('[data-kw-period="custom"]');
  await page.waitForTimeout(80);
  await page.click('[data-kw-goto-hist]');
  await page.waitForTimeout(250);
  check('「과거 장기 이력 탭으로 이동」 클릭 → 과거 이력 탭 활성 · 실시간·예보 패널 숨김', (await page.locator('#kwModeHist').getAttribute('aria-selected')) === 'true' && await page.locator('#kwHistory').isVisible() && !(await page.locator('#kwNowPane').isVisible()));
  await page.click('#kwModeNow');
  await page.waitForTimeout(80);
  await page.click('[data-kw-period="all"]');
  await page.waitForTimeout(100);

  /* ======================================================================== */
  section('4) 필요 데이터 항목 선택 — 표·CSV·Excel 열 연동');
  await page.uncheck('#kwFields input[data-kw-field="feel"]');
  await page.uncheck('#kwFields input[data-kw-field="sky"]');
  await page.waitForTimeout(100);
  check('체감온도·하늘상태 해제 → 체크 6개', (await page.locator('#kwFields input[data-kw-field]:checked').count()) === 6);
  check('해제 항목 지표 카드 제외 → 카드 6개', (await metricCount(page)) === 6, String(await metricCount(page)));
  check('예보 표 헤더 10→8열(체감·하늘 제외)', (await fcHeaderCount(page)) === 8 && !(await page.locator('.kw-fc-th').innerText()).includes('체감') && !(await page.locator('.kw-fc-th').innerText()).includes('하늘'), await page.locator('.kw-fc-th').innerText());
  check('예보 데이터 행에 체감·하늘 data-label 없음', (await page.locator('.kw-fc-row:not(.kw-fc-th) [data-label="체감"]').count()) === 0 && (await page.locator('.kw-fc-row:not(.kw-fc-th) [data-label="하늘"]').count()) === 0);
  check('예보 행은 여전히 전체 행(기한 전체)', LIVE ? (await fcRowCount(page)) === apiAll() : (await fcRowCount(page)) === 28, String(await fcRowCount(page)));
  check('항목 안내 "선택 6 / 8개 항목"', (await page.locator('#kwFieldNote').innerText()).includes('6 / 8'), await page.locator('#kwFieldNote').innerText());

  const csvFieldPath = path.join(OUT_DIR, 'sample-export-fields-6.csv');
  await downloadCsv(page, csvFieldPath);
  const csvF = fs.readFileSync(csvFieldPath, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  const hdrF = csvF[0].split(',');
  check('항목 반영 CSV 헤더 24열 · 체감온도·하늘상태 제외', hdrF.length === 24 && !hdrF.some((h) => h.includes('체감') || h === '하늘상태') && hdrF.includes('기온(°C)') && hdrF.includes('강수확률(%)'), `${hdrF.length}: ${hdrF.join(',')}`);
  check('항목 반영 CSV 행 = 헤더+실황+전체 예보', csvF.length === (LIVE ? 2 + apiAll() : 30), String(csvF.length));
  const xlsxFieldPath = path.join(OUT_DIR, 'sample-export-fields-6.xlsx');
  await downloadXlsx(page, xlsxFieldPath);
  let xFieldInfo = null;
  try { xFieldInfo = readXlsxInfo(xlsxFieldPath); } catch (e) { xFieldInfo = { error: String(e.message || e).slice(0, 80) }; }
  check('항목 반영 XLSX: 열 24 · 행 일치 · 체감·하늘 헤더 없음', xFieldInfo.cols === 24 && xFieldInfo.rows === (LIVE ? 2 + apiAll() : 30) && !xFieldInfo.headers.some((h) => String(h).includes('체감') || h === '하늘상태'), JSON.stringify({ cols: xFieldInfo.cols, rows: xFieldInfo.rows, err: xFieldInfo.error }));

  await page.click('[data-kw-fields="ca"]');
  await page.waitForTimeout(100);
  check('CA 필수만 → 체크 6개(기온·습도·풍속·풍향·풍하·강수)', (await page.locator('#kwFields input[data-kw-field]:checked').count()) === 6 && (await page.locator('#kwFields input[data-kw-field="feel"]').isChecked()) === false && (await page.locator('#kwFields input[data-kw-field="sky"]').isChecked()) === false && (await page.locator('#kwFields input[data-kw-field="precip"]').isChecked()) === true);
  check('CA 필수만 헤더 8열(시각+기온·습도·풍향·풍속·풍하방향·강수확률·강수)', (await fcHeaderCount(page)) === 8, String(await fcHeaderCount(page)));
  const thCa = (await page.locator('.kw-fc-th').innerText()).replace(/\s+/g, '');
  check('CA 필수만 표 헤더 구성 일치', thCa.includes('기온') && thCa.includes('습도') && thCa.includes('풍향') && thCa.includes('풍속') && thCa.includes('풍하방향') && thCa.includes('강수확률') && thCa.includes('강수') && !thCa.includes('체감') && !thCa.includes('하늘'), thCa);
  check('CA 필수만 지표 카드 6개(체감 카드 없음)', (await metricCount(page)) === 6 && (await page.locator('.kw-m-feel').count()) === 0);

  /* 최소 1개 선택 보호 — 마지막 남은 항목 해제 시도 */
  const caKeys = await page.locator('#kwFields input[data-kw-field]').evaluateAll((els) => els.map((e) => e.getAttribute('data-kw-field')));
  for (const k of caKeys.filter((k) => k !== 'temp')) { if (await page.locator(`#kwFields input[data-kw-field="${k}"]`).isChecked()) await page.uncheck(`#kwFields input[data-kw-field="${k}"]`); }
  await page.waitForTimeout(80);
  check('마지막 1개(기온)만 남았을 때 체크 유지', (await page.locator('#kwFields input[data-kw-field]:checked').count()) === 1 && (await page.locator('#kwFields input[data-kw-field="temp"]').isChecked()) === true);
  await page.uncheck('#kwFields input[data-kw-field="temp"]').catch(() => {});
  await page.waitForTimeout(80);
  check('마지막 항목 해제 시도 → 다시 체크됨 + 최소 1개 안내', (await page.locator('#kwFields input[data-kw-field="temp"]').isChecked()) === true && (await page.locator('#kwFieldNote').innerText()).includes('최소 1개'), await page.locator('#kwFieldNote').innerText());

  await page.click('[data-kw-fields="all"]');
  await page.waitForTimeout(100);
  check('전체 프리셋 복귀 → 체크 8개 · 카드 7개 · 헤더 10열', (await page.locator('#kwFields input[data-kw-field]:checked').count()) === 8 && (await metricCount(page)) === 7 && (await fcHeaderCount(page)) === 10);

  /* 고도화 필터 적용 화면 스크린샷(데스크톱) */
  await page.click('[data-kw-period="48"]');
  await page.click('[data-kw-fields="ca"]');
  await page.waitForTimeout(120);
  await page.evaluate(() => {
    const el = document.querySelector('#panel-calc');
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 78);
  });
  await page.waitForTimeout(200);
  await page.locator('.kw-card').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-weather-filtered.png') });
  check('필터 적용 스크린샷 저장(48h·CA 필수만)', fs.existsSync(path.join(OUT_DIR, 'desktop-1440-weather-filtered.png')) && fs.statSync(path.join(OUT_DIR, 'desktop-1440-weather-filtered.png')).size > 10000);
  await page.click('[data-kw-period="custom"]');
  await page.waitForTimeout(100);
  if (!LIVE) {
    await page.selectOption('#kwRangeStartDate', '2026-12-30');
    await page.selectOption('#kwRangeStartHour', '00');
    await page.selectOption('#kwRangeEndDate', '2026-12-30');
    await page.selectOption('#kwRangeEndHour', '12');
  }
  await page.click('#kwRangeApply');
  await page.waitForTimeout(120);
  if (!LIVE) check('직접 지정 + 「예보 조회」 피드백 표시(적용됨 · 예보 5건)', (await page.locator('#kwRangeFeedback').innerText()).includes('적용됨') && (await page.locator('#kwRangeFeedback').innerText()).includes('예보 5건'), await page.locator('#kwRangeFeedback').innerText());
  await page.locator('#kwRangeBox').scrollIntoViewIfNeeded();
  await page.waitForTimeout(100);
  await page.locator('#kwRangeBox').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-kma-forecast-range.png') });
  await page.locator('.kw-card').screenshot({ path: path.join(OUT_DIR, 'desktop-1440-weather-custom.png') });
  check('직접 지정 스크린샷 저장(선택 UI+예보 조회 버튼+피드백)', fs.existsSync(path.join(OUT_DIR, 'desktop-1440-weather-custom.png')) && fs.existsSync(path.join(OUT_DIR, 'desktop-1440-kma-forecast-range.png')) && fs.statSync(path.join(OUT_DIR, 'desktop-1440-kma-forecast-range.png')).size > 5000);
  await page.click('[data-kw-period="all"]');
  await page.click('[data-kw-fields="all"]');
  await page.waitForTimeout(100);

  /* ======================================================================== */
  section('5) CSV · Excel(.xlsx) 다운로드 — 기본(전체 항목·전체 기한)');
  const csvPath = path.join(OUT_DIR, 'sample-export.csv');
  const dlCsv = await downloadCsv(page, csvPath);
  const csvName = dlCsv.suggestedFilename();
  const csvBuf = fs.readFileSync(csvPath);
  const csvText = csvBuf.toString('utf8');
  check('CSV 파일명(지역·관측시각 포함)', /^기상정보_서울_\d{8}_\d{4}\.csv$/.test(csvName), csvName);
  check('CSV UTF-8 BOM(EF BB BF) 포함', csvBuf[0] === 0xEF && csvBuf[1] === 0xBB && csvBuf[2] === 0xBF);
  const csvLines = csvText.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  check('CSV 헤더 27열(자료종류 + 신선도·출처·불확실성 5열)', csvLines[0].split(',').length === 27 && csvLines[0].startsWith('구분,지역,시도,격자nx,격자ny,') && csvLines[0].endsWith(',자료종류,데이터출처,예보발표시각(KST),경과(분),신선도,불확실성안내'), String(csvLines[0].split(',').length));
  check('CSV 줄 수 = 헤더+실황+예보 전체 행', csvLines.length === (LIVE ? 2 + apiAll() : 30), String(csvLines.length));
  const csvMain = csvLines[1].split(',');
  check('CSV 실황 행(서울·좌표·풍향·풍하·자료종류)', csvLines[1].startsWith('실황,서울,서울특별시,60,127,') && csvMain[21] === '초단기실황' && (LIVE ? /쪽/.test(csvLines[1]) : (csvLines[1].includes('서풍') && csvLines[1].includes('동쪽'))), csvLines[1].slice(0, 90));
  check('CSV 실황 행 신선도·출처·경과·불확실성 (실황 데이터 5열)', /기상청 초단기실황/.test(csvMain[22]) && csvMain[24] !== '' && /(최신|주의\(3시간 이상 경과\)|기준시각 미상)/.test(csvMain[25]) && /기상청 관측소\/격자 기준/.test(csvMain[26]) && /현장 풍향계 확인 필요/.test(csvMain[26]), JSON.stringify(csvMain.slice(22)));
  check('CSV 예보 행 데이터출처(초단기·단기) · 예보발표시각 · 불확실성', (csvLines[2].includes('기상청 초단기예보') || LIVE) && csvLines.some((l) => l.includes('기상청 단기예보') || LIVE) && csvLines[2].split(',')[26].includes('현장 풍향계 확인 필요'), csvLines[2].slice(-120));
  check('CSV 예보 행에 초단기예보·단기예보', csvLines[2].includes('초단기예보') && csvLines.some((l) => l.includes('단기예보')));
  if (!LIVE) check('CSV 마지막 예보 행 2027.01.01 09:00', csvLines[29].includes('2027.01.01') && csvLines[29].includes('09:00'), csvLines[29].slice(0, 90));
  check('CSV 파일 3KB 이상', csvBuf.length > 3000, String(csvBuf.length));

  const xPath = path.join(OUT_DIR, 'sample-export.xlsx');
  const dlX = await downloadXlsx(page, xPath);
  const xName = dlX.suggestedFilename();
  const xBuf = fs.readFileSync(xPath);
  check('XLSX 파일명 .xlsx · 지역 포함', /^기상정보_서울_\d{8}_\d{4}\.xlsx$/.test(xName), xName);
  check('XLSX PK 서명 · 2KB 이상', xBuf[0] === 0x50 && xBuf[1] === 0x4B && xBuf.length > 2000, String(xBuf.length));
  let xlOk = false; let xlDetail = '';
  try {
    const info = readXlsxInfo(xPath);
    xlOk = info.sheets.length === 2 && info.sheets[0] === '실황·예보' && info.rows === (LIVE ? 2 + apiAll() : 30) && info.cols === 27 && info.a1 === '구분' && info.b2 === '서울' && info.a3 === '예보';
    xlDetail = JSON.stringify({ sheets: info.sheets, rows: info.rows, cols: info.cols });
  } catch (e) { xlDetail = 'openpyxl 없음/실패: ' + String(e.message || e).slice(0, 80); }
  check('XLSX openpyxl 로 열림(시트 2개·30행·27열·헤더 일치)', xlOk, xlDetail);
  check('다운로드 안내 문구 갱신', (await page.locator('#kwDlNote').innerText()).includes('내려받음'));

  /* ======================================================================== */
  section('6) 미설정 · 오류 · 재시도 안내 (라우트 가로채기)');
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
  check('다시 불러오기 → 데이터 표시(카드 7개)', (await metricCount(page)) === 7);

  /* ======================================================================== */
  section('6-b) 정온(0 m/s)·이상치(-999°) — 카드·CA·예보 표·CSV·Excel 방향 오표시 금지');
  const calmPayload = stubPayload('seoul');
  const c0 = calmPayload.current;
  c0.windSpeedMs = 0; c0.windDirDeg = null; c0.windState = 'calm';
  c0.windDir16 = null; c0.windDir16En = null; c0.windDirLabel = '정온(무풍)';
  c0.downwindDeg = null; c0.downwindDir16 = null; c0.downwindDir16En = null; c0.downwindDirLabel = '정온(무풍)';
  c0.windNote = '풍속 0 m/s — 정온(무풍) 상태이므로 풍향·풍하 방향을 표시하지 않습니다.';
  const cf0 = calmPayload.forecastAll[0];
  cf0.windSpeedMs = 0; cf0.windDirDeg = null; cf0.windState = 'calm';
  cf0.windDir16 = null; cf0.windDir16En = null; cf0.windDirLabel = '정온(무풍)';
  cf0.downwindDeg = null; cf0.downwindDir16 = null; cf0.downwindDir16En = null; cf0.downwindDirLabel = '정온(무풍)';
  calmPayload.forecast = calmPayload.forecastAll.slice(0, 24);
  await page.route('**/api/kma-weather*', (route) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(calmPayload) }));
  await page.click('#kwRefresh');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  await waitRegion(page, '서울');
  const mDirTxt = await page.locator('.kw-m-dir').innerText();
  const mDownTxt = await page.locator('.kw-m-down').innerText();
  check('정온: 풍향·풍하 카드 「정온(무풍)」 · 각도(°)·방향명 없음', mDirTxt.includes('정온(무풍)') && !mDirTxt.includes('°') && mDownTxt.includes('정온(무풍)') && !mDownTxt.includes('°') && !/북풍|남쪽|동풍|서쪽/.test(mDirTxt + mDownTxt), mDirTxt.replace(/\n/g, ' | '));
  check('정온: 풍속 카드 0.0 m/s', (await page.locator('.kw-m-wsd .kw-m-val').innerText()).replace(/\s+/g, '').startsWith('0.0'));
  const caCalmText = await page.locator('.kw-ca').innerText();
  check('정온 CA 안내: 정온(무풍)·특정 불가·「풍향·풍속 상태」 · 방향 단정 없음', caCalmText.includes('정온(무풍)') && caCalmText.includes('특정할 수 없습니다') && caCalmText.includes('풍향·풍속 상태') && !/북풍|남쪽|동쪽/.test(caCalmText));
  const fcCalmFirst = await page.locator('.kw-fc-row:not(.kw-fc-th)').first().innerText();
  const calmWindCells = await page.locator('.kw-fc-row:not(.kw-fc-th)').first().locator('[data-label="풍향"], [data-label="풍하방향"]').allInnerTexts();
  check('정온 예보 표 첫 행: 풍향·풍하방향 칸 「정온(무풍)」 · 각도 없음', calmWindCells.length === 2 && calmWindCells.every((t) => t === '정온(무풍)') && !/동풍|서쪽|북풍|남쪽/.test(fcCalmFirst), calmWindCells.join(' / '));
  const calmCsvPath = path.join(OUT_DIR, 'sample-export-calm.csv');
  await downloadCsv(page, calmCsvPath);
  const calmCsvLines = fs.readFileSync(calmCsvPath, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  const cRow = calmCsvLines[1].split(',');
  const cFcRow = calmCsvLines[2].split(',');
  check('정온 CSV 실황: 풍향(도)·풍하(도) 공란 · 16방위 「정온(무풍)」 · 풍속 0', cRow[11] === '' && cRow[12] === '정온(무풍)' && cRow[14] === '' && cRow[15] === '정온(무풍)' && cRow[16] === '0', JSON.stringify(cRow.slice(11, 17)));
  check('정온 CSV 예보 첫 행 「정온(무풍)」 · 실황·첫 예보 행 방향명 없음', cFcRow[12] === '정온(무풍)' && cFcRow[15] === '정온(무풍)' && !/북풍|남쪽|동풍|서쪽/.test(cRow.join(',') + ',' + cFcRow.join(',')), JSON.stringify(cFcRow.slice(11, 17)));
  const calmXlsxPath = path.join(OUT_DIR, 'sample-export-calm.xlsx');
  await downloadXlsx(page, calmXlsxPath);
  let xCalm = null;
  try { xCalm = readXlsxInfo(calmXlsxPath); } catch (e) { xCalm = { error: String(e.message || e).slice(0, 80) }; }
  const blankCell = (v) => v === null || v === undefined || v === '';
  check('정온 XLSX 2행: 풍향(도)·풍하(도) 공란 · 16방위 「정온(무풍)」 · 방향명 없음', !!xCalm.row2 && blankCell(xCalm.row2[11]) && xCalm.row2[12] === '정온(무풍)' && blankCell(xCalm.row2[14]) && xCalm.row2[15] === '정온(무풍)' && !/북풍|남쪽|동풍|서쪽/.test(JSON.stringify(xCalm.row2)), JSON.stringify(xCalm.row2 && xCalm.row2.slice(11, 17)) + (xCalm.error || ''));

  /* -999° 이상치(레거시 필드 형태) — 프런트 자체 가드도 확인 */
  const badPayload = stubPayload('seoul');
  const b0 = badPayload.current;
  b0.windSpeedMs = 2.5; b0.windDirDeg = -999; delete b0.windState;
  b0.windDir16 = null; b0.windDir16En = 'E'; b0.windDirLabel = '동풍';
  b0.downwindDeg = -99; b0.downwindDir16 = null; b0.downwindDir16En = 'W'; b0.downwindDirLabel = '서쪽';
  b0.windNote = '풍향 관측값이 0~360° 범위를 벗어난 이상치여서 풍향·풍하 방향을 표시하지 않습니다(관측 불가).';
  const bf0 = badPayload.forecastAll[0];
  bf0.windSpeedMs = 2.0; bf0.windDirDeg = -999; delete bf0.windState; bf0.windDirLabel = '동풍'; bf0.downwindDirLabel = '서쪽'; bf0.downwindDeg = -99;
  badPayload.forecast = badPayload.forecastAll.slice(0, 24);
  await page.unroute('**/api/kma-weather*');
  await page.route('**/api/kma-weather*', (route) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(badPayload) }));
  await page.click('#kwRefresh');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  await waitRegion(page, '서울');
  const bDir = await page.locator('.kw-m-dir').innerText();
  const bDown = await page.locator('.kw-m-down').innerText();
  check('-999° 이상치: 풍향·풍하 카드 「관측 불가」 · 동풍/서쪽·음수 각도 없음', bDir.includes('관측 불가') && bDown.includes('관측 불가') && !/동풍|서쪽|-999|-99/.test(bDir + bDown), bDir.replace(/\n/g, ' | '));
  const caBadText = await page.locator('.kw-ca').innerText();
  check('-999° CA 안내: 판단 불가 · 방향 단정 없음', caBadText.includes('판단할 수 없습니다') && !/동풍|서쪽/.test(caBadText));
  const fcBadFirst = await page.locator('.kw-fc-row:not(.kw-fc-th)').first().innerText();
  check('-999° 예보 표 첫 행 「관측 불가」 · 동풍/서쪽 없음', fcBadFirst.includes('관측 불가') && !/동풍|서쪽/.test(fcBadFirst));
  const badCsvPath = path.join(OUT_DIR, 'sample-export-bad-dir.csv');
  await downloadCsv(page, badCsvPath);
  const badCsvLines = fs.readFileSync(badCsvPath, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  const bRow = badCsvLines[1].split(',');
  check('-999° CSV 실황: 풍향(도)·풍하(도) 공란 · 16방위 「관측 불가」', bRow[11] === '' && bRow[12] === '관측 불가' && bRow[14] === '' && bRow[15] === '관측 불가' && !/동풍|서쪽/.test(bRow.join(',')), JSON.stringify(bRow.slice(11, 17)));
  await page.unroute('**/api/kma-weather*');
  await page.click('#kwRefresh');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  await waitRegion(page, '서울');

  /* ======================================================================== */
  section('6-c) 빠른 지역 전환 — 이전 지역 잔류 금지 · 늦은 응답 무시 · 로딩 중 다운로드 차단');
  await page.route('**/api/kma-weather*', async (route) => {
    const u = new URL(route.request().url());
    const region = u.searchParams.get('region');
    if (region === 'ulsan') await new Promise((r) => setTimeout(r, 1400));
    await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(stubPayload(region)) });
  });
  await page.selectOption('#kwSido', '울산광역시');
  await page.waitForTimeout(60);
  await page.selectOption('#kwRegion', 'ulsan');
  await page.waitForTimeout(120);
  const stLoad = await page.evaluate(() => window.HKMA.getState());
  check('울산 요청 중 loading true · pendingRegion ulsan', stLoad.loading === true && stLoad.pendingRegion === 'ulsan' && stLoad.regionId === 'ulsan', JSON.stringify(stLoad));
  check('로딩 중 이전 서울 데이터 표시 안 함(#kwResult 로딩 표시만)', (await page.locator('#kwResult .kw-region-name').count()) === 0 && (await page.locator('#kwResult .kw-loading').count()) === 1, (await page.locator('#kwResult').innerText()).slice(0, 80));
  check('로딩 중 CSV·Excel 버튼 없음/비활성', (await page.locator('#kwResult [data-kw-dl]').count()) === 0 || await page.locator('#kwResult [data-kw-dl]').first().isDisabled());
  const dlDuring = await page.evaluate(() => window.HKMA.download('csv'));
  check('로딩 중 다운로드 호출 → false 차단', dlDuring === false);
  await page.click('.kw-chip[data-kw-region="busan"]');
  await waitRegion(page, '부산', 8000);
  const stBusan = await page.evaluate(() => window.HKMA.getState());
  check('빠른 전환 → 부산 데이터 정착 · loading false · dataRegionId busan', stBusan.loading === false && stBusan.hasData === true && stBusan.dataRegionId === 'busan' && stBusan.regionId === 'busan', JSON.stringify(stBusan));
  await page.waitForTimeout(1600);
  const afterLate = await page.evaluate(() => ({
    state: window.HKMA.getState(),
    name: (document.querySelector('#kwResult .kw-region-name') || {}).textContent || '',
    temp: (document.querySelector('.kw-m-temp .kw-m-val') || {}).innerText || ''
  }));
  check('늦게 도착한 울산 응답 무시 → 부산 유지(제목·기온 5.0)', afterLate.name === '부산' && afterLate.temp.replace(/\s+/g, '').startsWith('5.0') && afterLate.state.dataRegionId === 'busan' && afterLate.state.loading === false, JSON.stringify(afterLate));
  const [dlBusan] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click('[data-kw-dl="csv"]')]);
  check('전환 완료 후 다운로드 정상(부산 CSV)', /^기상정보_부산_\d{8}_\d{4}\.csv$/.test(dlBusan.suggestedFilename()), dlBusan.suggestedFilename());

  /* 같은 지역 새로고침 중에도 다운로드 차단 */
  await page.unroute('**/api/kma-weather*');
  await page.route('**/api/kma-weather*', async (route) => {
    const u = new URL(route.request().url());
    await new Promise((r) => setTimeout(r, 900));
    await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(stubPayload(u.searchParams.get('region'))) });
  });
  await page.click('#kwRefresh');
  await page.waitForTimeout(150);
  const stRef = await page.evaluate(() => window.HKMA.getState());
  check('같은 지역 새로고침 중 loading true · 다운로드 버튼 비활성', stRef.loading === true && (await page.locator('[data-kw-dl]').first().isDisabled()) === true, JSON.stringify(stRef));
  check('같은 지역 새로고침 중 download 호출 → false', (await page.evaluate(() => window.HKMA.download('csv'))) === false);
  await page.waitForTimeout(1100);
  const stRefDone = await page.evaluate(() => window.HKMA.getState());
  check('새로고침 완료 후 loading false · 다운로드 버튼 활성', stRefDone.loading === false && (await page.locator('[data-kw-dl]').first().isDisabled()) === false, JSON.stringify(stRefDone));
  await page.unroute('**/api/kma-weather*');
  await page.click('.kw-chip[data-kw-region="seoul"]');
  await waitRegion(page, '서울');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });

  /* ======================================================================== */
  section('6-d) 신선도(stale 게이트) · 비현실 풍속(9999 m/s) — 화면·예보 표·CA·CSV·Excel 차단');
  const stalePayload = stubPayload('seoul');
  stalePayload.freshness.observed = { date: '20261229', time: '0800', label: '2026.12.29 (화) 08:00 KST', ageMin: 220, ageText: '3시간 40분', stale: true, status: 'stale', source: '기상청 초단기실황(getUltraSrtNcst)' };
  stalePayload.freshness.ultra = { date: '20261229', time: '0800', label: '2026.12.29 (화) 08:00 KST', ageMin: 220, ageText: '3시간 40분', stale: true, status: 'stale', source: '기상청 초단기예보(getUltraSrtFcst)' };
  stalePayload.freshness.stale = true; stalePayload.freshness.status = 'stale'; stalePayload.freshness.forecastStale = true;
  stalePayload.freshness.message = '실황 관측시각이 3시간 이상 경과했습니다(경과 3시간 40분). 현재 현장 상태와 다를 수 있으므로 새로고침하거나 현장 풍향계로 확인하세요.';
  stalePayload.freshness.forecastWarnings = ['초단기예보 발표시각이 3시간 이상 경과했거나 확인할 수 없습니다(2026.12.29 (화) 08:00 KST).'];
  await page.route('**/api/kma-weather*', (route) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(stalePayload) }));
  await page.click('#kwRefresh');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  await waitRegion(page, '서울');
  const staleBlockText = await page.locator('.kw-fresh.is-stale').innerText();
  check('stale 게이트: 실황 카드 주의 상태 · 경과 3시간 40분 · 신선도 주의 문구', (await page.locator('.kw-fresh.is-stale').count()) === 1 && staleBlockText.includes('경과 3시간 40분') && staleBlockText.includes('주의(3시간 이상 경과)') && staleBlockText.includes('신선도 주의') && staleBlockText.includes('3시간 이상 경과'), staleBlockText.replace(/\n/g, ' | ').slice(0, 140));
  const staleFcText = await page.locator('.kw-fc-fresh.is-stale').innerText();
  check('stale 게이트: 예보 표 상단도 주의 상태 · 초단기예보 발표시각 08:00 경고', (await page.locator('.kw-fc-fresh.is-stale').count()) === 1 && staleFcText.includes('08:00 KST') && staleFcText.includes('3시간 이상 경과'), staleFcText.slice(0, 120));
  const staleCsvPath = path.join(OUT_DIR, 'sample-export-stale.csv');
  await downloadCsv(page, staleCsvPath);
  const staleCsvLines = fs.readFileSync(staleCsvPath, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  const scRow = staleCsvLines[1].split(',');
  const scFcRow = staleCsvLines[2].split(',');
  check('stale CSV: 실황 행 경과 220 · 신선도 「주의(3시간 이상 경과)」 · 출처 · 불확실성', scRow[22].includes('기상청 초단기실황') && scRow[24] === '220' && scRow[25] === '주의(3시간 이상 경과)' && scRow[26].includes('현장 풍향계 확인 필요'), JSON.stringify(scRow.slice(22)));
  check('stale CSV: 예보 행 08:00 · 경과 220 · 신선도 주의', scFcRow[23] === '2026.12.29 (화) 08:00 KST' && scFcRow[24] === '220' && scFcRow[25] === '주의(3시간 이상 경과)');
  const staleXlsxPath = path.join(OUT_DIR, 'sample-export-stale.xlsx');
  await downloadXlsx(page, staleXlsxPath);
  let xStale = null;
  try { xStale = readXlsxInfo(staleXlsxPath); } catch (e) { xStale = { error: String(e.message || e).slice(0, 80) }; }
  check('stale XLSX: 열 27 · 실황 행 220 / 주의 / 초단기실황 출처', xStale.cols === 27 && xStale.row2 && xStale.row2[24] === 220 && xStale.row2[25] === '주의(3시간 이상 경과)' && String(xStale.row2[22]).includes('초단기실황') && String(xStale.row2[26]).includes('현장 풍향계 확인 필요'), JSON.stringify({ cols: xStale.cols, tail: xStale.row2 && xStale.row2.slice(22), err: xStale.error }));
  await page.unroute('**/api/kma-weather*');

  /* CA 해석 가드(stale) — 현재 바람으로 단정하지 않고 마지막 관측 시각·현장 확인 경고 */
  const caStaleText = await page.locator('.kw-ca').innerText();
  check('CA stale 가드: "현재 바람은" 없음 · 마지막 관측 08:00 · 경과 3시간 40분 · 현장 확인 경고', !caStaleText.includes('현재 바람은') && caStaleText.includes('08:00 KST') && caStaleText.includes('경과 3시간 40분') && caStaleText.includes('관측 경과(또는 시각 확인 불가)로 현재 풍향과 다를 수 있으므로 현장 풍향계·연기 흐름을 직접 확인하세요'), caStaleText.replace(/\n/g, ' | ').slice(0, 180));

  /* 렌더링·다운로드 시점 now 재계산: 같은 응답(11:00 관측)도 페이지 시계가 15:10 이 되면 다시 그릴 때·내보낼 때 stale 로 바뀐다 */
  await page.click('#kwRefresh');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  await waitRegion(page, '서울');
  const freshBefore = await page.locator('.kw-fresh').innerText();
  check('재계산 전(11:40): 11:00 관측 → 경과 40분 · 최신 · CA "현재 바람은" 유지', freshBefore.includes('경과 40분') && freshBefore.includes('최신') && (await page.locator('.kw-fresh.is-stale').count()) === 0 && (await page.locator('.kw-ca').innerText()).includes('현재 바람은'), freshBefore.replace(/\n/g, ' | ').slice(0, 100));
  await page.evaluate(() => { window.__hkmaNow = Date.parse('2026-12-29T15:10:00+09:00'); });
  await page.click('[data-kw-period="48"]');
  await page.waitForTimeout(120);
  const freshAfter = await page.locator('.kw-fresh.is-stale').innerText();
  const caAfter = await page.locator('.kw-ca').innerText();
  check('같은 응답도 15:10 재렌더 시 now 재계산 → 경과 4시간 10분 · 주의(3시간 이상 경과) · 신선도 주의', (await page.locator('.kw-fresh.is-stale').count()) === 1 && freshAfter.includes('경과 4시간 10분') && freshAfter.includes('주의(3시간 이상 경과)') && freshAfter.includes('신선도 주의'), freshAfter.replace(/\n/g, ' | ').slice(0, 140));
  check('now 재계산 후 CA 가드: "현재 바람은" 없음 · 마지막 관측 11:00 · 경과 4시간 10분 · 현장 확인 경고', !caAfter.includes('현재 바람은') && caAfter.includes('11:00 KST') && caAfter.includes('경과 4시간 10분') && caAfter.includes('현장 풍향계·연기 흐름을 직접 확인하세요'), caAfter.slice(0, 160));
  const lateCsvPath = path.join(OUT_DIR, 'sample-export-late-recomputed.csv');
  await downloadCsv(page, lateCsvPath);
  const lateRow = fs.readFileSync(lateCsvPath, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n')[1].split(',');
  check('다운로드 시점 now 재계산 CSV: 경과 250 · 신선도 「주의(3시간 이상 경과)」', lateRow[24] === '250' && lateRow[25] === '주의(3시간 이상 경과)', JSON.stringify(lateRow.slice(22)));
  await page.evaluate((t) => { window.__hkmaNow = t; }, CLOCK_MS);
  await page.click('[data-kw-period="all"]');
  await page.waitForTimeout(120);
  check('시계 원복 후 재렌더 → 다시 경과 40분 · 최신 · CA "현재 바람은"', (await page.locator('.kw-fresh').innerText()).includes('경과 40분') && (await page.locator('.kw-fresh.is-stale').count()) === 0 && (await page.locator('.kw-ca').innerText()).includes('현재 바람은'));

  /* 미래 관측시각(13:00 @11:40 → ageMin -80) — fresh 아님 · unknown · 0분 표시 없음 · CA 가드 */
  const futPayload = stubPayload('seoul');
  futPayload.observedAt = { date: '20261229', time: '1300', label: '2026.12.29 (화) 13:00 KST' };
  futPayload.baseTimes.ncst = { date: '20261229', time: '1300' };
  futPayload.freshness.observed = { date: '20261229', time: '1300', label: '2026.12.29 (화) 13:00 KST', ageMin: 0, ageText: '0분', stale: false, status: 'fresh' };
  futPayload.freshness.ultra = { date: '20261229', time: '1300', label: '2026.12.29 (화) 13:00 KST', ageMin: 0, ageText: '0분', stale: false, status: 'fresh' };
  await page.route('**/api/kma-weather*', (route) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(futPayload) }));
  await page.click('#kwRefresh');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  await waitRegion(page, '서울');
  const futFresh = await page.locator('.kw-fresh').innerText();
  check('미래 실황 가드: 관측 13:00 → 「관측시각 확인 불가(미래 시각)」 · 경과 0분/최신 아님 · 신선도 주의', futFresh.includes('관측시각 확인 불가(미래 시각)') && !futFresh.includes('경과 0분') && !futFresh.includes('최신') && futFresh.includes('신선도 주의') && futFresh.includes('미래'), futFresh.replace(/\n/g, ' | ').slice(0, 150));
  const futCa = await page.locator('.kw-ca').innerText();
  check('미래 시각 CA 가드: "현재 바람은" 없음 · 13:00 마지막 관측 · 미래 문구 · 현장 확인 경고', !futCa.includes('현재 바람은') && futCa.includes('13:00 KST') && futCa.includes('관측시각 확인 불가(미래 시각)') && futCa.includes('현장 풍향계·연기 흐름을 직접 확인하세요'), futCa.slice(0, 160));
  const futCsvPath = path.join(OUT_DIR, 'sample-export-future-obs.csv');
  await downloadCsv(page, futCsvPath);
  const futCsvLines = fs.readFileSync(futCsvPath, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  const futRow = futCsvLines[1].split(',');
  check('미래 시각 CSV: 경과(분) 공란 · 신선도 「관측시각 확인 불가(미래 시각)」 · 최신 아님', futRow[24] === '' && futRow[25] === '관측시각 확인 불가(미래 시각)' && futCsvLines[2].split(',')[25] === '관측시각 확인 불가(미래 시각)', JSON.stringify(futRow.slice(22)));
  await page.unroute('**/api/kma-weather*');
  await page.click('#kwRefresh');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  await waitRegion(page, '서울');

  const sp9999 = stubPayload('seoul');
  sp9999.current.windSpeedMs = 9999; delete sp9999.current.windState;
  sp9999.forecastAll[0].windSpeedMs = 9999; delete sp9999.forecastAll[0].windState;
  sp9999.forecast = sp9999.forecastAll.slice(0, 24);
  await page.route('**/api/kma-weather*', (route) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(sp9999) }));
  await page.click('#kwRefresh');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  await waitRegion(page, '서울');
  const spDir = await page.locator('.kw-m-dir').innerText();
  const spDown = await page.locator('.kw-m-down').innerText();
  const spWsd = await page.locator('.kw-m-wsd').innerText();
  check('비현실 풍속 9999 m/s: 풍향·풍하 카드 「관측 불가」 · 방향명 없음', spDir.includes('관측 불가') && spDown.includes('관측 불가') && !/서풍|동쪽/.test(spDir + spDown), spDir.replace(/\n/g, ' | '));
  check('비현실 풍속 9999 m/s: 풍속 카드 —(값 없음) · 관측 불가', spWsd.includes('—') && spWsd.includes('관측 불가'), spWsd.replace(/\n/g, ' | '));
  const spCaText = await page.locator('.kw-ca').innerText();
  check('비현실 풍속 CA 안내: 0~100 m/s 범위 · 판단 불가 · 방향 단정 없음', spCaText.includes('0~100 m/s') && spCaText.includes('판단할 수 없습니다') && !/서풍|동쪽/.test(spCaText));
  const spFcFirst = await page.locator('.kw-fc-row:not(.kw-fc-th)').first().innerText();
  check('비현실 풍속 예보 표 첫 행 「관측 불가」 · 서풍/동쪽 없음', spFcFirst.includes('관측 불가') && !/서풍|동쪽/.test(spFcFirst));
  const spCsvPath = path.join(OUT_DIR, 'sample-export-speed-9999.csv');
  await downloadCsv(page, spCsvPath);
  const spRow = fs.readFileSync(spCsvPath, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n')[1].split(',');
  check('비현실 풍속 CSV: 풍향·풍하 「관측 불가」 · 풍속 공란 · 각도 공란', spRow[11] === '' && spRow[12] === '관측 불가' && spRow[14] === '' && spRow[15] === '관측 불가' && spRow[16] === '', JSON.stringify(spRow.slice(11, 17)));
  await page.unroute('**/api/kma-weather*');
  await page.click('#kwRefresh');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  await waitRegion(page, '서울');

  /* 과거 장기 이력 브라우저 검증은 스텁 응답 전용 — LIVE 모드(실시간 실측)에서는 건넌다(실제 다중 청크는 tests/kma-weather-history.live.mjs) */
  if (!LIVE) {
  section('6-e-0) 조회 모드 탭 — 실시간·예보(오늘~3일) ↔ 과거 장기 이력(7일~20년)');
  check('모드 탭 2개 (실시간·예보 오늘~3일 / 과거 장기 이력 7일~20년)', (await page.locator('[data-kw-mode]').count()) === 2 && (await page.locator('#kwModeNow').innerText()).includes('실시간·예보') && (await page.locator('#kwModeNow').innerText()).includes('오늘~3일') && (await page.locator('#kwModeHist').innerText()).includes('과거 장기 이력') && (await page.locator('#kwModeHist').innerText()).includes('7일~20년'));
  check('초기 실시간·예보 탭 활성 · 과거 이력 숨김(스크롤 없이 한 화면에 한 모드만)', (await page.locator('#kwModeNow').getAttribute('aria-selected')) === 'true' && await page.locator('#kwNowPane').isVisible() && !(await page.locator('#kwHistory').isVisible()));
  check('예보 기간 라벨 "예보 기간 (최대 3일)" · 기존 "기한 설정" 없음', (await page.locator('#kwPeriodLabel').innerText()).includes('예보 기간 (최대 3일)') && (await page.locator('#kwPeriodLabel').innerText()).includes('최대 3일'));
  await page.click('#kwModeHist');
  await page.waitForTimeout(100);
  check('「과거 장기 이력」 탭 클릭 → 과거 이력 표시 · 실시간·예보 패널(필터·결과) 숨김', (await page.locator('#kwModeHist').getAttribute('aria-selected')) === 'true' && await page.locator('#kwHistory').isVisible() && !(await page.locator('#kwNowPane').isVisible()) && !(await page.locator('#kwPeriodLabel').isVisible()) && await page.locator('#kwHistRun').isVisible());
  await page.click('#kwModeNow');
  await page.waitForTimeout(100);
  check('「실시간·예보」 탭 복귀 → 결과·예보 표 그대로 유지 · 과거 이력 숨김', await page.locator('#kwNowPane').isVisible() && !(await page.locator('#kwHistory').isVisible()) && (await page.locator('.kw-region-name').innerText()) === '서울');
  await page.click('#kwModeHist');
  await page.waitForTimeout(100);
  section('6-e) 과거 장기 이력 조회 — 1년(12개월) 연속 수집 · 진행률 바 · 요약·표·CSV/Excel');
  await page.evaluate(() => { window.__HKMA_CHUNK_GAP_MS = 0; });
  const toMsK = (k) => Date.UTC(+k.slice(0, 4), +k.slice(4, 6) - 1, +k.slice(6, 8), +k.slice(8, 10), +k.slice(10, 12));
  const expectFromReqs = (reqs) => reqs.reduce((a, u) => { const sp = new URL('http://x' + u).searchParams; return a + Math.round((toMsK(sp.get('tm2')) - toMsK(sp.get('tm1'))) / 3600000) + 1; }, 0);
  const keyLabel = (k) => k.slice(0, 4) + '.' + k.slice(4, 6) + '.' + k.slice(6, 8) + ' ' + k.slice(8, 10) + ':' + k.slice(10, 12);
  check('과거 이력 영역 표시 · 프리셋 8종 · 기본 1년 선택', await page.locator('#kwHistory').isVisible() && (await page.locator('[data-kw-hist-preset]').count()) === 8 && (await page.locator('[data-kw-hist-preset="1y"]').getAttribute('aria-pressed')) === 'true');
  const stationLine = await page.locator('#kwHistStation').innerText();
  check('가장 가까운 공식 종관관측소 안내(서울 108 · 약 1.2km · 관측 시작 1907-10-01)', stationLine.includes('가장 가까운 공식 종관관측소') && stationLine.includes('서울(108)') && stationLine.includes('1.2km') && stationLine.includes('1907-10-01'), stationLine);
  const histNote0 = await page.locator('#kwHistNote').innerText();
  check('조회 예정 안내: 12개월 = 12회 자동 분할 호출 · 2026.01.01 00:00 시작', histNote0.includes('12개월 = 12회 자동 분할 호출') && histNote0.includes('2026.01.01 00:00'), histNote0);
  check('과거 이력 프리셋(1년) → #kwHistStart·#kwHistEnd 날짜도 그 기간으로 동기화(2026-01-01 ~ 2026-12-29)', (await page.inputValue('#kwHistStart')) === '2026-01-01' && (await page.inputValue('#kwHistEnd')) === '2026-12-29', `${await page.inputValue('#kwHistStart')} ~ ${await page.inputValue('#kwHistEnd')}`);
  historyRequests.length = 0;
  historyDelayMs = 120;
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return s.loading && s.done >= 2; }, null, { timeout: 15000 });
  const progMid = await page.locator('#kwHistProgText').innerText();
  check('실시간 진행률: "수집 중… N / 12개월 (N%)" · 진행률 바·취소 버튼', /^수집 중… \d+ \/ 12개월 \(\d+%\)/.test(progMid) && await page.locator('#kwHistProgress').isVisible() && (await page.locator('#kwHistBarFill').evaluate((el) => parseFloat(el.style.width) > 0)) && await page.locator('#kwHistCancelInline').isVisible() && await page.locator('#kwHistCancel').isVisible(), progMid);
  await page.evaluate(() => { const el = document.querySelector('#kwHistory'); window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 78, behavior: 'instant' }); });
  await page.waitForTimeout(60);
  await page.screenshot({ path: path.join(OUT_DIR, 'desktop-1440-history-progress.png') });
  check('진행률 스크린샷 저장', fs.existsSync(path.join(OUT_DIR, 'desktop-1440-history-progress.png')) && fs.statSync(path.join(OUT_DIR, 'desktop-1440-history-progress.png')).size > 10000);
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 60000 });
  historyDelayMs = 0;
  const hs1 = await page.evaluate(() => ({ st: window.HKMA.getHistoryState(), sum: window.HKMA.getHistorySummary() }));
  const expect1y = expectFromReqs(historyRequests);
  check('1년 수집 완료: 12개월·12회 청크(전부 mode=history&region=seoul) · 총 ' + expect1y + '시간', hs1.st.rowsCount === expect1y && historyRequests.length === 12 && historyRequests.every((u) => u.includes('mode=history') && u.includes('region=seoul')) && hs1.st.failures === 0, `${hs1.st.rowsCount}/${expect1y} · req ${historyRequests.length}`);
  const reqMonths = historyRequests.map((u) => new URL('http://x' + u).searchParams.get('tm1').slice(0, 6));
  check('청크가 2026-01 → 2026-12 달력 월 순서로 12개', JSON.stringify(reqMonths) === JSON.stringify(['202601','202602','202603','202604','202605','202606','202607','202608','202609','202610','202611','202612']), reqMonths.join(','));
  const chunkSpansOk = historyRequests.every((u) => { const sp = new URL('http://x' + u).searchParams; const h = (toMsK(sp.get('tm2')) - toMsK(sp.get('tm1'))) / 3600000 + 1; return h >= 1 && h <= 744; });
  check('모든 청크 1회 최대 744시간(31일) 이내', chunkSpansOk);
  const lastKey1y = new URL('http://x' + historyRequests[11]).searchParams.get('tm2');
  check('수집 완료 후 진행률·중단 버튼 숨김 · 조회 버튼 복귀', !(await page.locator('#kwHistProgress').isVisible()) && !(await page.locator('#kwHistCancel').isVisible()) && (await page.locator('#kwHistRun').innerText()) === '과거 이력 조회');
  check('결과 제목·관측소 안내(서울(108) · 약 1.2km · 가장 가까운 공식 종관관측소 기준)', (await page.locator('.kw-hist-res-title').innerText()).includes('서울 과거 이력 결과') && (await page.locator('.kw-hist-res-station').innerText()).includes('서울(108)') && (await page.locator('.kw-hist-res-station').innerText()).includes('약 1.2km') && (await page.locator('.kw-hist-res-station').innerText()).includes('가장 가까운 공식 종관관측소'));
  const hmLabels = await page.locator('.kw-hm-label').allInnerTexts();
  check('요약 카드 12개: 조회 기간·수집 구간·시간 커버리지·총 시간 수·기온·습도·최대 풍속·최대 돌풍·최다 풍향·최다 풍하방향·정온 비율·강수량', hmLabels.length === 12 && ['조회 기간', '수집 구간', '시간 커버리지', '총 시간 수', '기온 (평균)', '상대습도 (평균)', '최대 풍속', '최대 돌풍', '최다 풍향', '최다 풍하방향', '정온(무풍) 비율', '강수량'].every((x) => hmLabels.includes(x)), hmLabels.join(' | '));
  const covText0 = await page.locator('#kwHistCoverage').innerText();
  check('수집 커버리지: 1년 완주 → 요청 12 · 시도 12 · 성공 12 · 실패 0 · 미시도 0 (HTTP 요청 12회) · 시간 커버리지 100%', covText0.includes('요청 12') && covText0.includes('시도 12') && covText0.includes('성공 12') && covText0.includes('실패 0') && covText0.includes('미시도 0') && covText0.includes('HTTP 요청 12회') && covText0.includes('시간 커버리지 100%'), covText0);
  check('수집 커버리지 카드: 성공 12 / 요청 12 · 카드에도 요청/시도/성공/실패/미시도 표시', (await page.locator('.kw-hist-summary').innerText()).includes('요청 12 · 시도 12 · 성공 12 · 실패 0 · 미시도 0 · HTTP 요청 12회'));
  const sumTxt = await page.locator('.kw-hist-summary').innerText();
  check('요약 값: 최고/최저 기온·정온 비율·일최대 강수량·최대 돌풍 표시(undefined/NaN 없음)', sumTxt.includes('최고 ') && sumTxt.includes('최저 ') && /\d+(\.\d)?%/.test(sumTxt) && sumTxt.includes('일최대') && !sumTxt.includes('undefined') && !sumTxt.includes('NaN'), sumTxt.replace(/\n/g, ' · ').slice(0, 140));
  check('요약 통계 일관: 최고>최저 · 정온>0 · 강수>0 · 돌풍>0 · 최다 풍향/풍하방향 존재', hs1.sum.temp.max > hs1.sum.temp.min && hs1.sum.wind.calmCount > 0 && hs1.sum.precip.totalMm > 0 && hs1.sum.wind.maxGust > 0 && !!hs1.sum.wind.topDir && !!hs1.sum.wind.topDownwind, JSON.stringify({ max: hs1.sum.temp.max, min: hs1.sum.temp.min, calm: hs1.sum.wind.calmCount, rain: hs1.sum.precip.totalMm, gust: hs1.sum.wind.maxGust, top: hs1.sum.wind.topDir && hs1.sum.wind.topDir.label }));
  check('요약 일최대 강수: 4.5mm (2026-01-01 첫 최대값)', hs1.sum.precip.maxDailyMm === 4.5 && hs1.sum.precip.maxDailyDate === '20260101');
  const pageInfo1 = await page.locator('#kwHistPageInfo').innerText();
  const totalPages1 = Math.ceil(expect1y / 100);
  check('표 미리보기: 최신순 100행 · 페이지 정보(전체 ' + expect1y.toLocaleString('en-US') + '행 · 1 / ' + totalPages1 + ' 페이지)', (await page.locator('.kw-ht-row:not(.kw-ht-th)').count()) === 100 && pageInfo1.includes('전체 ' + expect1y.toLocaleString('en-US') + '행') && pageInfo1.includes('1 / ' + totalPages1 + ' 페이지'), pageInfo1);
  const firstRowTxt = await page.locator('.kw-ht-row:not(.kw-ht-th)').first().innerText();
  check('표 첫 행 = 최신 시각 ' + keyLabel(lastKey1y) + ' (최신 데이터부터)', firstRowTxt.includes(keyLabel(lastKey1y)), firstRowTxt.replace(/\n/g, ' ').slice(0, 90));
  check('표에 정온(무풍) 표기(풍향 없는 정온 시각)', (await page.locator('#kwHistTableWrap').innerText()).includes('정온(무풍)'));
  await page.click('[data-kw-hist-page="next"]');
  await page.waitForTimeout(60);
  const pageInfo2 = await page.locator('#kwHistPageInfo').innerText();
  const page2First = keyLabel((() => { const d = new Date(toMsK(lastKey1y) - 100 * 3600000); return `${d.getUTCFullYear()}${pad4(d.getUTCMonth() + 1)}${pad4(d.getUTCDate())}${pad4(d.getUTCHours())}00`; })());
  check('다음 페이지 → 2 / ' + totalPages1 + ' · 첫 행 시각 100시간 전(' + page2First + ')', pageInfo2.includes('2 / ' + totalPages1) && (await page.locator('.kw-ht-row:not(.kw-ht-th)').first().innerText()).includes(page2First), page2First);
  await page.click('[data-kw-hist-page="first"]');
  await page.waitForTimeout(60);
  check('« 처음 → 1 페이지 복귀', (await page.locator('#kwHistPageInfo').innerText()).includes('1 / ' + totalPages1));
  await page.evaluate(() => { const el = document.querySelector('#kwHistResult'); window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 78, behavior: 'instant' }); });
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(OUT_DIR, 'desktop-1440-history.png') });
  check('과거 이력 결과 스크린샷 저장', fs.existsSync(path.join(OUT_DIR, 'desktop-1440-history.png')) && fs.statSync(path.join(OUT_DIR, 'desktop-1440-history.png')).size > 20000);

  /* CSV·Excel 다운로드 */
  const histCsvPath = path.join(OUT_DIR, 'sample-history-1y.csv');
  const [dlHistCsv] = await Promise.all([page.waitForEvent('download', { timeout: 40000 }), page.click('[data-kw-hist-dl="csv"]')]);
  await dlHistCsv.saveAs(histCsvPath);
  const hcName = dlHistCsv.suggestedFilename();
  const hcBuf = fs.readFileSync(histCsvPath);
  const hcText = hcBuf.toString('utf8');
  const hcLines = hcText.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  const hcBlankIdx = hcLines.indexOf('');
  const hcDataLines = hcBlankIdx >= 0 ? hcLines.slice(0, hcBlankIdx) : hcLines;
  const hcMetaLines = hcBlankIdx >= 0 ? hcLines.slice(hcBlankIdx + 1) : [];
  const endDateStr = lastKey1y.slice(0, 8);
  check('이력 CSV: 파일명 기상이력_서울_20260101-' + endDateStr + '.csv · UTF-8 BOM', hcName === `기상이력_서울_20260101-${endDateStr}.csv` && hcBuf[0] === 0xEF && hcBuf[1] === 0xBB && hcBuf[2] === 0xBF, hcName);
  check('이력 CSV: 헤더 15열 · 전체 ' + expect1y + '행 + 헤더', hcDataLines.length === expect1y + 1 && hcDataLines[0].split(',').length === 15 && hcDataLines[0].startsWith('관측시각(KST),관측소,기온(°C),상대습도(%),풍향(도),풍향(16방위),풍속(m/s),풍하방향(도),풍하방향(16방위)'), `${hcDataLines.length} / ${hcDataLines[0].split(',').length}`);
  check('이력 CSV: 첫 행 2026.01.01 (목) 00:00 · 마지막 행 ' + keyLabel(lastKey1y), hcDataLines[1].startsWith('2026.01.01 (목) 00:00,서울(108),') && hcDataLines[hcDataLines.length - 1].startsWith(keyLabel(lastKey1y).replace(' ', ' (화) ')), hcDataLines[1].slice(0, 50));
  check('이력 CSV: 정온(무풍) 가드 · undefined/NaN 없음', hcText.includes('정온(무풍)') && !hcText.includes('undefined') && !hcText.includes('NaN'));
  check('이력 CSV: 데이터 아래 [요약·수집 메타] 블록 — 요청 12·시도 12·성공 12·실패 0·미시도 0 · 시간 커버리지 100%', hcMetaLines[0] === '[요약·수집 메타]' && hcMetaLines[1] === '항목,값,비고' && hcMetaLines.some((l) => l === '수집 구간 — 요청,12,계획한 1개월(≤31일) 구간 수') && hcMetaLines.some((l) => l === '수집 구간 — 시도,12,HTTP 요청 12회(재시도 포함)') && hcMetaLines.some((l) => l.startsWith('수집 구간 — 성공,12,')) && hcMetaLines.some((l) => l === '수집 구간 — 실패,0,없음') && hcMetaLines.some((l) => l === '수집 구간 — 미시도,0,없음') && hcMetaLines.some((l) => l.startsWith('시간 커버리지(%),100,')), JSON.stringify(hcMetaLines.slice(0, 8)));
  check('이력 CSV: 전체 행 규모(500KB 이상)', hcBuf.length > 500000, String(hcBuf.length));
  const histXlsxPath = path.join(OUT_DIR, 'sample-history-1y.xlsx');
  const [dlHistX] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('[data-kw-hist-dl="xlsx"]')]);
  await dlHistX.saveAs(histXlsxPath);
  const hxName = dlHistX.suggestedFilename();
  const hxInfo = readXlsxSheetsInfo(histXlsxPath);
  check('이력 Excel: 파일명 기상이력_서울_20260101-' + endDateStr + '.xlsx · 시트 [요약, 시간자료]', hxName === `기상이력_서울_20260101-${endDateStr}.xlsx` && JSON.stringify(hxInfo.sheets) === JSON.stringify(['요약', '시간자료']), hxName + ' / ' + JSON.stringify(hxInfo.sheets));
  check('이력 Excel: 시간자료 시트 ' + (expect1y + 1) + '행 × 15열 · 헤더 CSV와 동일 (openpyxl)', hxInfo.rows['시간자료'] === expect1y + 1 && hxInfo.cols['시간자료'] === 15 && hxInfo.dataHead[0].join(',') === hcDataLines[0], JSON.stringify(hxInfo.rows) + ' / ' + JSON.stringify(hxInfo.cols));
  check('이력 Excel: 요약 시트 25행(기존 17 + 수집 집계 8) — 수집 구간·시간 커버리지 포함', hxInfo.rows['요약'] === 25, JSON.stringify(hxInfo.rows));
  check('다운로드 안내 갱신(내려받음)', (await page.locator('#kwHistDlNote').innerText()).includes('내려받음'));

  /* ======================================================================== */
  section('6-f) 이력 취소 · 지역 전환 중단 · 일시 실패 재시도 · 직접 지정 · Excel 상한');
  /* 1) 결과 있는 상태에서 지역 전환 → 이전 지역 결과 지움 */
  await page.click('.kw-chip[data-kw-region="busan"]');
  await waitRegion(page, '부산');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  const hsAfterSwitch = await page.evaluate(() => window.HKMA.getHistoryState());
  check('지역 전환(서울→부산) → 이전 지역 이력 결과 지움 · 카드 0개', hsAfterSwitch.rowsCount === 0 && (await page.locator('#kwHistResult .kw-hm').count()) === 0);
  check('지역 전환 안내 문구(이전 지역 결과 지움)', (await page.locator('#kwHistNote').innerText()).includes('지역이 바뀌어 이전 지역의 과거 이력 결과를 지웠습니다'), await page.locator('#kwHistNote').innerText());
  check('관측소 안내 갱신(부산 159 · 약 9.2km · 관측 시작 1904-04-09)', (await page.locator('#kwHistStation').innerText()).includes('부산(159)') && (await page.locator('#kwHistStation').innerText()).includes('9.2km') && (await page.locator('#kwHistStation').innerText()).includes('1904-04-09'));

  /* 2) 수집 중 취소 */
  historyRequests.length = 0; historyDelayMs = 250;
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return s.loading && s.done >= 1; }, null, { timeout: 15000 });
  const progCancel = await page.locator('#kwHistProgText').innerText();
  check('부산 1년 수집 중 진행률 텍스트·중단 버튼 표시', /^수집 중… \d+ \/ 12개월 \(\d+%\)/.test(progCancel) && await page.locator('#kwHistCancel').isVisible(), progCancel);
  await page.click('#kwHistCancelInline');
  await page.waitForFunction(() => !window.HKMA.getHistoryState().loading, null, { timeout: 5000 });
  const reqAtCancel = historyRequests.length;
  await page.waitForTimeout(700);
  const hsCancel = await page.evaluate(() => window.HKMA.getHistoryState());
  check('취소 즉시 중단: loading false · 결과 없음 · 추가 요청 없음', hsCancel.loading === false && hsCancel.rowsCount === 0 && historyRequests.length === reqAtCancel && (await page.locator('#kwHistResult .kw-hm').count()) === 0, `done ${hsCancel.done} req ${historyRequests.length}/${reqAtCancel}`);
  check('취소 안내 문구(수집 중단 · 저장하지 않음)', (await page.locator('#kwHistNote').innerText()).includes('수집을 중단했습니다') && (await page.locator('#kwHistNote').innerText()).includes('저장하지 않았습니다'), await page.locator('#kwHistNote').innerText());
  historyDelayMs = 0;

  /* 3) 수집 중 지역 전환 → 즉시 중단 */
  historyRequests.length = 0; historyDelayMs = 300;
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return s.loading && s.done >= 1; }, null, { timeout: 15000 });
  await page.click('.kw-chip[data-kw-region="seoul"]');
  await waitRegion(page, '서울');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  const reqAfterSwitch = historyRequests.length;
  await page.waitForTimeout(800);
  const hsAbort = await page.evaluate(() => window.HKMA.getHistoryState());
  check('수집 중 지역 전환 → 진행 중 이력 중단 · 데이터 섞임 없음 · 추가 요청 없음', hsAbort.loading === false && hsAbort.rowsCount === 0 && historyRequests.length === reqAfterSwitch && (await page.locator('#kwHistResult .kw-hm').count()) === 0, `done ${hsAbort.done} req ${historyRequests.length}/${reqAfterSwitch}`);
  check('수집 중 전환 안내 문구("진행 중이던 과거 이력 수집을 중단")', (await page.locator('#kwHistNote').innerText()).includes('진행 중이던 과거 이력 수집을 중단했습니다'), await page.locator('#kwHistNote').innerText());
  check('서울 관측소 안내 복귀(서울 108)', (await page.locator('#kwHistStation').innerText()).includes('서울(108)'));
  historyDelayMs = 0;

  /* 4) 일시 실패 재시도(같은 청크 502 2회 → 3번째 성공) */
  await page.click('[data-kw-hist-preset="30d"]');
  await page.waitForTimeout(80);
  check('30일 프리셋 → 과거 날짜 입력도 그 기간으로 동기화(2026-11-30 ~ 2026-12-29)', (await page.inputValue('#kwHistStart')) === '2026-11-30' && (await page.inputValue('#kwHistEnd')) === '2026-12-29', `${await page.inputValue('#kwHistStart')} ~ ${await page.inputValue('#kwHistEnd')}`);
  let failAttempts = 0;
  await page.route('**/api/kma-weather?mode=history*', async (route) => {
    failAttempts++;
    if (failAttempts <= 2) { await route.fulfill({ status: 502, contentType: 'application/json; charset=utf-8', body: JSON.stringify({ ok: false, configured: true, mode: 'history', error: 'upstream_timeout', message: '기상청 이력 조회 응답 시간이 초과되었습니다.' }) }); return; }
    await route.continue();
  });
  historyRequests.length = 0;
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 30000 });
  await page.unroute('**/api/kma-weather?mode=history*');
  const hsRetry = await page.evaluate(() => window.HKMA.getHistoryState());
  const expect30 = expectFromReqs(historyRequests);
  check('30일 프리셋: 1회 청크 · 실패 2회 후 3번째 재시도 성공(' + expect30 + '행)', failAttempts === 3 && historyRequests.length === 1 && hsRetry.rowsCount === expect30 && hsRetry.failures === 0, `attempts ${failAttempts} req ${historyRequests.length} rows ${hsRetry.rowsCount}`);

  /* 5) 직접 지정 */
  await page.click('[data-kw-hist-preset="custom"]');
  await page.waitForTimeout(80);
  const defStart = await page.inputValue('#kwHistStart');
  const defEnd = await page.inputValue('#kwHistEnd');
  check('직접 지정 선택 → 시작일·종료일 date 입력 표시(기본 1년 전 ~ 오늘 · max=오늘)', await page.locator('#kwHistRangeBox').isVisible() && /^\d{4}-\d{2}-\d{2}$/.test(defStart) && /^\d{4}-\d{2}-\d{2}$/.test(defEnd) && (await page.locator('#kwHistEnd').getAttribute('max')) === defEnd && (await page.locator('#kwHistStart').getAttribute('max')) === defEnd, `${defStart} ~ ${defEnd}`);
  await page.fill('#kwHistStart', '2026-11-15');
  await page.fill('#kwHistEnd', '2026-12-10');
  await page.waitForTimeout(100);
  check('직접 지정 11.15~12.10 → 안내 "2개월 = 2회 자동 분할 호출"', (await page.locator('#kwHistNote').innerText()).includes('2개월 = 2회 자동 분할 호출'), await page.locator('#kwHistNote').innerText());
  await page.fill('#kwHistStart', '2026-12-20');
  await page.waitForTimeout(100);
  check('직접 지정 역전(시작 > 종료) → 안내 오류·is-err', (await page.locator('#kwHistNote').innerText()).includes('시작일이 종료일보다 늦습니다') && (await page.locator('#kwHistNote').getAttribute('class')).includes('is-err'));
  historyRequests.length = 0;
  await page.fill('#kwHistStart', '2026-11-15');
  await page.waitForTimeout(100);
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 30000 });
  const hsCustom = await page.evaluate(() => window.HKMA.getHistoryState());
  const expectC = expectFromReqs(historyRequests);
  check('직접 지정 2청크(2026-11-15~11-30 · 2026-12-01~12-10 23:00) · ' + expectC + '행', historyRequests.length === 2 && hsCustom.rowsCount === expectC && hsCustom.meta.range.start === '202611150000' && hsCustom.meta.range.end === '202612102300', `req ${historyRequests.length} rows ${hsCustom.rowsCount}/${expectC}`);

  /* 6) 5년(60개월) → Excel 상한 안내·비활성 */
  await page.click('[data-kw-hist-preset="5y"]');
  await page.waitForTimeout(80);
  check('5년 프리셋 → 과거 날짜 입력 동기화(2022-01-01 ~ 2026-12-29)', (await page.inputValue('#kwHistStart')) === '2022-01-01' && (await page.inputValue('#kwHistEnd')) === '2026-12-29', `${await page.inputValue('#kwHistStart')} ~ ${await page.inputValue('#kwHistEnd')}`);
  historyRequests.length = 0;
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 40000; }, null, { timeout: 90000 });
  const hs5 = await page.evaluate(() => window.HKMA.getHistoryState());
  check('5년(60개월) 자동 분할 수집 완료 · 60회 호출 · 4만 행 이상', historyRequests.length === 60 && hs5.rowsCount > 40000 && hs5.failures === 0, `req ${historyRequests.length} rows ${hs5.rowsCount}`);
  check('5년 결과: Excel 버튼 비활성 + 최대 30,000행 안내(CSV 권장)', await page.locator('[data-kw-hist-dl="xlsx"]').isDisabled() && (await page.locator('#kwHistDlNote').innerText()).includes('최대 30,000행') && (await page.locator('#kwHistDlNote').innerText()).includes('CSV'), await page.locator('#kwHistDlNote').innerText());
  check('5년 결과도 CSV 버튼 활성(전체 행)', !(await page.locator('[data-kw-hist-dl="csv"]').isDisabled()) && (await page.locator('[data-kw-hist-dl="csv"]').innerText()).includes('CSV 다운로드'));
  check('상한 초과 downloadHistory("xlsx") → false 차단', (await page.evaluate(() => window.HKMA.downloadHistory('xlsx'))) === false);
  check('5년 표 미리보기 100행 · 전체 행수 페이지 정보', (await page.locator('.kw-ht-row:not(.kw-ht-th)').count()) === 100 && (await page.locator('#kwHistPageInfo').innerText()).includes('전체 ' + hs5.rowsCount.toLocaleString('en-US') + '행'));

  /* 7) 7일 프리셋(1회 호출) */
  await page.click('[data-kw-hist-preset="7d"]');
  await page.waitForTimeout(80);
  check('7일 프리셋 → 과거 날짜 입력 동기화(2026-12-23 ~ 2026-12-29)', (await page.inputValue('#kwHistStart')) === '2026-12-23' && (await page.inputValue('#kwHistEnd')) === '2026-12-29', `${await page.inputValue('#kwHistStart')} ~ ${await page.inputValue('#kwHistEnd')}`);
  historyRequests.length = 0;
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0 && s.rowsCount < 1000; }, null, { timeout: 15000 });
  const hs7 = await page.evaluate(() => window.HKMA.getHistoryState());
  const expect7 = expectFromReqs(historyRequests);
  check('최근 7일: 1회 호출 · 7일 구간 ' + expect7 + '행', historyRequests.length === 1 && hs7.rowsCount === expect7 && expect7 >= 155 && expect7 <= 168, `req ${historyRequests.length} rows ${hs7.rowsCount}`);

  /* 8) 관측소 관측 개시일(start) 이전 기간 자동 트리밍 — 가상 개시일 2026-12-25 */
  const startTrimPayload = stubPayload('seoul');
  startTrimPayload.region.asos = Object.assign({}, startTrimPayload.region.asos, { start: '2026-12-25' });
  await page.route('**/api/kma-weather?region=*', (route) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(startTrimPayload) }));
  await page.click('#kwRefresh');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  await waitRegion(page, '서울');
  await page.waitForTimeout(120);
  const trimNote = await page.locator('#kwHistNote').innerText();
  check('관측 개시일(2026-12-25) 이후만 계획 · 안내에 개시일 표기 · 시작 2026.12.25 00:00', trimNote.includes('조회 기간 2026.12.25 00:00') && trimNote.includes('관측 개시일(2026-12-25) 이후만 요청') && trimNote.includes('1회 호출'), trimNote);
  historyRequests.length = 0;
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 15000 });
  const hsTrim = await page.evaluate(() => window.HKMA.getHistoryState());
  check('7일 프리셋이어도 개시일 전 기간은 요청하지 않음 → tm1=202612250000 · 5일 구간(' + hsTrim.rowsCount + '행)', historyRequests.length === 1 && historyRequests[0].includes('tm1=202612250000') && hsTrim.meta.range.start === '202612250000' && hsTrim.rowsCount === expectFromReqs(historyRequests), historyRequests[0]);
  await page.unroute('**/api/kma-weather?region=*');
  await page.click('#kwRefresh');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  await waitRegion(page, '서울');
  await page.waitForTimeout(100);

  /* 9) 401/403 영구 오류 → 재시도·후속 청크 없이 즉시 중단 · 부분 결과·커버리지 보존 */
  await page.click('[data-kw-hist-preset="1y"]');
  await page.waitForTimeout(80);
  let authCalls = 0;
  await page.route('**/api/kma-weather?mode=history*', async (route) => {
    authCalls++;
    if (authCalls >= 3) { await route.fulfill({ status: 502, contentType: 'application/json; charset=utf-8', body: JSON.stringify({ ok: false, configured: true, mode: 'history', error: 'upstream_auth', message: '기상청 API 인증에 실패했습니다. API허브 활용신청 상태와 KMA_API_KEY 를 확인해 주세요.' }) }); return; }
    await route.continue();
  });
  historyRequests.length = 0;
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 30000 });
  await page.unroute('**/api/kma-weather?mode=history*');
  const hsAuth = await page.evaluate(() => window.HKMA.getHistoryState());
  const expectAuth = expectFromReqs(historyRequests);
  check('upstream_auth(401/403) → 재시도 없이 즉시 중단(요청 3회: 성공 2 + 인증오류 1) · 후속 청크 호출 없음', authCalls === 3 && historyRequests.length === 2, `authCalls ${authCalls} req ${historyRequests.length}`);
  check('즉시 중단해도 그때까지 모은 2개월(' + expectAuth + '행)과 커버리지(2026-01-01 ~ 2026-02-28 23:00) 보존 — 요청 12·시도 3·성공 2·실패 1·미시도 9·HTTP 요청 3회', hsAuth.rowsCount === expectAuth && hsAuth.meta.range.start === '202601010000' && hsAuth.meta.range.end === '202602282300' && hsAuth.partial && hsAuth.partial.requested === 12 && hsAuth.partial.attempted === 3 && hsAuth.partial.succeeded === 2 && hsAuth.partial.failed === 1 && hsAuth.partial.notAttempted === 9 && hsAuth.partial.requestCount === 3 && hsAuth.partial.reason === 'upstream_auth' && hsAuth.collection && hsAuth.collection.requested === 12 && hsAuth.collection.attempted === 3 && hsAuth.collection.succeeded === 2 && hsAuth.collection.failed === 1 && hsAuth.collection.notAttempted === 9 && hsAuth.collection.requestCount === 3 && hsAuth.collection.observed.hours === expectAuth && hsAuth.collection.complete === false, JSON.stringify({ rows: hsAuth.rowsCount, range: hsAuth.meta && hsAuth.meta.range, partial: hsAuth.partial && { r: hsAuth.partial.requested, a: hsAuth.partial.attempted, s: hsAuth.partial.succeeded, f: hsAuth.partial.failed, n: hsAuth.partial.notAttempted, q: hsAuth.partial.requestCount } }));
  const authCov = await page.locator('#kwHistCoverage').innerText();
  check('부분 결과 커버리지 줄: 요청 12 · 시도 3 · 성공 2 · 실패 1 · 미시도 9 (HTTP 요청 3회) — 성공 2/12 만 표시', authCov.includes('요청 12') && authCov.includes('시도 3') && authCov.includes('성공 2') && authCov.includes('실패 1') && authCov.includes('미시도 9') && authCov.includes('HTTP 요청 3회') && !authCov.includes('성공 3 /'), authCov);
  check('부분 결과 화면·요약 카드 12개 유지 · 중단 배너·안내 문구', (await page.locator('#kwHistResult .kw-hm').count()) === 12 && (await page.locator('#kwHistResult .kw-partial').innerText()).includes('수집 중단') && (await page.locator('#kwHistResult .kw-partial').innerText()).includes('요청 12구간 중 성공 2 · 실패 1 · 미시도 9구간') && (await page.locator('#kwHistNote').innerText()).includes('즉시 중단'), (await page.locator('#kwHistNote').innerText()).slice(0, 120));
  }

  /* ======================================================================== */
  section('6-g) 릴리 엣지 4건 — 혼합 실패(1월 성공→2월 503→3월 502) · daily_cap_reached rows 보존 · 무기준시각 레거시 unknown · 자동 만료 갱신');
  if (!LIVE) {
  const msOfK = (k) => Date.UTC(+k.slice(0, 4), +k.slice(4, 6) - 1, +k.slice(6, 8), +k.slice(8, 10), +k.slice(10, 12));
  /* 1) 혼합 실패: 2026-01 성공 → 2026-02 HTTP 503 upstream_rate_limit(재시도 3회) → 2026-03 HTTP 502 upstream_auth → 2026-04 미시도 */
  await page.click('[data-kw-hist-preset="custom"]');
  await page.waitForTimeout(80);
  await page.fill('#kwHistStart', '2026-01-01');
  await page.fill('#kwHistEnd', '2026-04-30');
  await page.waitForTimeout(100);
  await page.evaluate(() => { window.__HKMA_RETRY_WAIT_MS = 5; window.__HKMA_CHUNK_GAP_MS = 0; });
  let mixCalls = 0; let aprRequested = 0;
  await page.route('**/api/kma-weather?mode=history*', async (route) => {
    const sp = new URL(route.request().url()).searchParams;
    const m = sp.get('tm1').slice(0, 6);
    if (m === '202604') { aprRequested++; await route.continue(); return; }
    if (m === '202602') { mixCalls++; await route.fulfill({ status: 503, contentType: 'application/json; charset=utf-8', body: JSON.stringify({ ok: false, configured: true, mode: 'history', error: 'upstream_rate_limit', message: '기상청 API허브 호출 한도에 걸렸습니다.' }) }); return; }
    if (m === '202603') { mixCalls++; await route.fulfill({ status: 502, contentType: 'application/json; charset=utf-8', body: JSON.stringify({ ok: false, configured: true, mode: 'history', error: 'upstream_auth', message: '기상청 API 인증에 실패했습니다. API허브 활용신청 상태와 KMA_API_KEY 를 확인해 주세요.' }) }); return; }
    mixCalls++; await route.continue();
  });
  historyRequests.length = 0;
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 30000 });
  await page.unroute('**/api/kma-weather?mode=history*');
  const hsMix = await page.evaluate(() => window.HKMA.getHistoryState());
  const janHours = Math.round((msOfK('202601312300') - msOfK('202601010000')) / 3600000) + 1;
  const monthsHours = Math.round((msOfK('202604302300') - msOfK('202601010000')) / 3600000) + 1;
  const mixPct = Math.round(janHours / monthsHours * 1000) / 10;
  check('혼합 실패: 4개월 계획 · 실제 HTTP 요청 [01, 02×3, 03] = 5회 · 4월은 요청하지 않음(미시도)', hsMix.partial && hsMix.collection.requested === 4 && hsMix.collection.attempted === 3 && hsMix.collection.succeeded === 1 && hsMix.collection.failed === 2 && hsMix.collection.notAttempted === 1 && hsMix.collection.requestCount === 5 && mixCalls === 5 && aprRequested === 0, JSON.stringify({ collection: { r: hsMix.collection.requested, a: hsMix.collection.attempted, s: hsMix.collection.succeeded, f: hsMix.collection.failed, n: hsMix.collection.notAttempted, q: hsMix.collection.requestCount }, mixCalls, aprRequested }));
  check('혼합 실패: 실패한 2월을 성공 커버리지로 오인하지 않음 — meta.range.end 202601312300 (202602282300 아님) · 관측 범위 1월만', hsMix.meta.range.start === '202601010000' && hsMix.meta.range.end === '202601312300' && hsMix.meta.range.hours === janHours && hsMix.meta.observed.start === '202601010000' && hsMix.meta.observed.end === '202601312300' && hsMix.meta.observed.hours === janHours && hsMix.rowsCount === janHours && hsMix.meta.plannedRange.end === '202604302300', JSON.stringify({ range: hsMix.meta.range, observed: hsMix.meta.observed, rows: hsMix.rowsCount }));
  check('혼합 실패: partial — 요청 4·시도 3·성공 1·실패 2·미시도 1 (2/4 아님) · 실패 구간 2026-02(upstream_rate_limit), 2026-03(upstream_auth) · 미시도 2026-04', hsMix.partial.requested === 4 && hsMix.partial.attempted === 3 && hsMix.partial.succeeded === 1 && hsMix.partial.failed === 2 && hsMix.partial.notAttempted === 1 && hsMix.partial.requestCount === 5 && hsMix.partial.reason === 'upstream_auth' && JSON.stringify(hsMix.partial.succeededLabels) === JSON.stringify(['2026-01']) && JSON.stringify(hsMix.partial.failedLabels) === JSON.stringify(['2026-02', '2026-03']) && JSON.stringify(hsMix.partial.notAttemptedLabels) === JSON.stringify(['2026-04']) && hsMix.failureList.some((f) => f.label === '2026-02' && f.error === 'upstream_rate_limit' && f.attempts === 3) && hsMix.failureList.some((f) => f.label === '2026-03' && f.error === 'upstream_auth' && f.attempts === 1), JSON.stringify(hsMix.partial));
  const mixCovTxt = await page.locator('#kwHistCoverage').innerText();
  check('혼합 실패 화면: 수집 구간 줄 — 요청 4 · 시도 3 · 성공 1 · 실패 2 · 미시도 1 (HTTP 요청 5회) · 시간 커버리지 ' + mixPct + '%', mixCovTxt.includes('요청 4') && mixCovTxt.includes('시도 3') && mixCovTxt.includes('성공 1') && mixCovTxt.includes('실패 2') && mixCovTxt.includes('미시도 1') && mixCovTxt.includes('HTTP 요청 5회') && mixCovTxt.includes('시간 커버리지 ' + mixPct + '%'), mixCovTxt);
  const mixCardsTxt = await page.locator('.kw-hist-summary').innerText();
  check('혼합 실패 카드: 수집 구간 1 / 4 성공 · 시간 커버리지 ' + mixPct + '% · 조회 기간 카드는 계획 기간(2026.01.01 ~ 2026.04.30)', mixCardsTxt.includes('1 / 4') && mixCardsTxt.includes('요청 4 · 시도 3 · 성공 1 · 실패 2 · 미시도 1 · HTTP 요청 5회') && mixCardsTxt.includes(String(mixPct)) && mixCardsTxt.includes('2026.01.01 ~ 2026.04.30'), mixCardsTxt.replace(/\n/g, ' | ').slice(0, 220));
  const mixPartialTxt = await page.locator('#kwHistResult .kw-partial').innerText();
  check('혼합 실패 배너: 실패 구간 라벨(2026-02(upstream_rate_limit), 2026-03(upstream_auth)) · 요청 4구간 중 성공 1 · 실패 2 · 미시도 1', mixPartialTxt.includes('수집 중단') && mixPartialTxt.includes('2026-02(upstream_rate_limit)') && mixPartialTxt.includes('2026-03(upstream_auth)') && mixPartialTxt.includes('요청 4구간 중 성공 1 · 실패 2 · 미시도 1구간'), mixPartialTxt.slice(0, 200));
  /* CSV·Excel에도 같은 수집 근거 반영 */
  const mixCsvPath = path.join(OUT_DIR, 'sample-history-mixed-failure.csv');
  const [dlMixCsv] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('[data-kw-hist-dl="csv"]')]);
  await dlMixCsv.saveAs(mixCsvPath);
  const mixCsvText = fs.readFileSync(mixCsvPath, 'utf8');
  const mixCsvLines = mixCsvText.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  const mixMeta = mixCsvLines.slice(mixCsvLines.indexOf(''));
  check('혼합 실패 CSV 메타: 요청 4·시도 3·성공 1·실패 2·미시도 1 · 실패 라벨(오류코드) · 실제 관측 범위 · 시간 커버리지 · 중단 사유 upstream_auth', mixMeta.some((l) => l === '수집 구간 — 요청,4,계획한 1개월(≤31일) 구간 수') && mixMeta.some((l) => l === '수집 구간 — 시도,3,HTTP 요청 5회(재시도 포함)') && mixMeta.some((l) => l.startsWith('수집 구간 — 성공,1,2026-01')) && mixMeta.some((l) => /^수집 구간 — 실패,2,.*2026-02\(upstream_rate_limit\).*2026-03\(upstream_auth\)/.test(l)) && mixMeta.some((l) => l === '수집 구간 — 미시도,1,2026-04') && mixMeta.some((l) => l.startsWith('실제 관측 범위,2026.01.01') && l.includes(janHours + '시간(행)')) && mixMeta.some((l) => l.startsWith('시간 커버리지(%),' + mixPct + ',')) && mixMeta.some((l) => l.startsWith('수집 중단 사유,upstream_auth,')), JSON.stringify(mixMeta.filter((l) => /수집 구간|실제 관측 범위|시간 커버리지|수집 중단/.test(l))));
  const mixXlsxPath = path.join(OUT_DIR, 'sample-history-mixed-failure.xlsx');
  const [dlMixX] = await Promise.all([page.waitForEvent('download', { timeout: 40000 }), page.click('[data-kw-hist-dl="xlsx"]')]);
  await dlMixX.saveAs(mixXlsxPath);
  const mixXI = readXlsxSummaryCells(mixXlsxPath);
  check('혼합 실패 Excel 요약 시트: 26행(17 + 집계 8 + 중단 사유 1) · 수집 구간·시간 커버리지·수집 중단 사유 셀 포함', mixXI.rows === 26 && mixXI.byKey['수집 구간 — 요청'] === 4 && mixXI.byKey['수집 구간 — 시도'] === 3 && mixXI.byKey['수집 구간 — 성공'] === 1 && mixXI.byKey['수집 구간 — 실패'] === 2 && mixXI.byKey['수집 구간 — 미시도'] === 1 && mixXI.byKey['시간 커버리지(%)'] === mixPct && String(mixXI.byKey['수집 중단 사유']).includes('upstream_auth') && String(mixXI.failedNote).includes('2026-02(upstream_rate_limit)') && String(mixXI.failedNote).includes('2026-03(upstream_auth)'), JSON.stringify(mixXI));

  /* 2) daily_cap_reached 도달 → 즉시 중단하되 그때까지 모은 rows 보존(화면·CSV/Excel 제공) */
  await page.click('[data-kw-hist-preset="custom"]');
  await page.waitForTimeout(80);
  await page.fill('#kwHistStart', '2026-11-01');
  await page.fill('#kwHistEnd', '2026-12-10');
  await page.waitForTimeout(100);
  await page.evaluate(() => { window.__HKMA_RETRY_WAIT_MS = 5; window.__HKMA_CHUNK_GAP_MS = 0; });
  let capCalls = 0;
  await page.route('**/api/kma-weather?mode=history*', async (route) => {
    const sp = new URL(route.request().url()).searchParams;
    capCalls++;
    if (sp.get('tm1').slice(0, 6) === '202612') {
      await route.fulfill({ status: 503, contentType: 'application/json; charset=utf-8', headers: { 'Retry-After': '3600' }, body: JSON.stringify({ ok: false, error: 'daily_cap_reached', message: '오늘 사이트 전체 AI·조회 호출이 안전 상한에 도달했습니다. 내일(한국 시간 자정) 이후 다시 이용해 주세요.', retryAfterSec: 3600 }) });
      return;
    }
    await route.continue();
  });
  historyRequests.length = 0;
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 20000 });
  await page.unroute('**/api/kma-weather?mode=history*');
  const hsCap = await page.evaluate(() => window.HKMA.getHistoryState());
  const novHours = Math.round((msOfK('202611302300') - msOfK('202611010000')) / 3600000) + 1;
  check('daily_cap_reached: 재시도 없이 즉시 중단(HTTP 요청 2회: 11월 성공 1 + 12월 상한 1) · 11월 ' + novHours + '행 보존', capCalls === 2 && hsCap.rowsCount === novHours && hsCap.partial && hsCap.partial.reason === 'daily_cap_reached' && hsCap.partial.succeeded === 1 && hsCap.partial.failed === 1 && hsCap.partial.notAttempted === 0 && hsCap.partial.requested === 2 && hsCap.partial.requestCount === 2 && hsCap.meta.range.end === '202611302300', JSON.stringify({ capCalls, rows: hsCap.rowsCount, partial: hsCap.partial && { r: hsCap.partial.requested, a: hsCap.partial.attempted, s: hsCap.partial.succeeded, f: hsCap.partial.failed, n: hsCap.partial.notAttempted, reason: hsCap.partial.reason }, range: hsCap.meta && hsCap.meta.range }));
  check('daily_cap_reached: rows 보존 화면 — 요약 카드 12개·수집 구간 줄·수집 중단 배너·안내(한도 문구)', (await page.locator('#kwHistResult .kw-hm').count()) === 12 && (await page.locator('#kwHistCoverage').innerText()).includes('요청 2') && (await page.locator('#kwHistCoverage').innerText()).includes('성공 1') && (await page.locator('#kwHistCoverage').innerText()).includes('실패 1') && (await page.locator('#kwHistResult .kw-partial').innerText()).includes('수집 중단') && (await page.locator('#kwHistNote').innerText()).includes('daily_cap_reached'), (await page.locator('#kwHistNote').innerText()).slice(0, 160));
  const capCsvPath = path.join(OUT_DIR, 'sample-history-daily-cap.csv');
  const [dlCapCsv] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('[data-kw-hist-dl="csv"]')]);
  await dlCapCsv.saveAs(capCsvPath);
  const capCsvText = fs.readFileSync(capCsvPath, 'utf8');
  check('daily_cap_reached: CSV 다운로드 가능 — 보존 ' + novHours + '행 + 메타 블록(수집 구간 — 요청 2 · 중단 사유 daily_cap_reached)', (capCsvText.match(/2026\.11\./g) || []).length >= novHours && capCsvText.includes('수집 구간 — 요청,2,') && capCsvText.includes('수집 중단 사유,daily_cap_reached,'), String((capCsvText.match(/2026\.11\./g) || []).length));
  const capXlsxPath = path.join(OUT_DIR, 'sample-history-daily-cap.xlsx');
  const [dlCapX] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('[data-kw-hist-dl="xlsx"]')]);
  await dlCapX.saveAs(capXlsxPath);
  const capXI = readXlsxSummaryCells(capXlsxPath);
  check('daily_cap_reached: Excel 다운로드 가능 — 요약 26행 · 수집 중단 사유 daily_cap_reached · 시간자료 시트 보존', capXI.rows === 26 && String(capXI.byKey['수집 중단 사유']).includes('daily_cap_reached') && capXI.byKey['수집 구간 — 성공'] === 1 && capXI.dataRows === novHours + 1, JSON.stringify({ rows: capXI.rows, key: capXI.byKey['수집 중단 사유'], ok: capXI.byKey['수집 구간 — 성공'], d: capXI.dataRows }));

  /* 3) 한도 오류 분류 일관성(HTTP 429/503 + 코드) */
  check('limitErrorKindOf: rate_limit·daily_quota 분류 — 503+upstream_rate_limit · 429+무코드 · daily_cap_reached(503) · daily_limit(429) · 일반 503(코드 없음)은 한도 아님', await page.evaluate(() => { const f = window.HKMA.limitErrorKindOf; return f(503, 'upstream_rate_limit') === 'rate_limit' && f(429, '') === 'rate_limit' && f(503, 'http_503') === '' && f(503, 'upstream_http') === '' && f(503, '') === '' && f(503, 'daily_cap_reached') === 'daily_quota' && f(429, 'daily_limit') === 'daily_quota' && f(429, 'rate_limited') === 'rate_limit' && f(502, 'upstream_auth') === '' && f(400, 'invalid_range') === ''; }));

  /* 4) 기준시각 없는 레거시 캐시 엔트리 → 보수적 unknown · CA 가드 */
  const legacyPayload = stubPayload('seoul');
  delete legacyPayload.observedAt; delete legacyPayload.baseTimes;
  legacyPayload.freshness = {
    observed: { ageMin: 5, ageText: '5분', stale: false, status: 'fresh', label: '2026.12.29 (화) 11:00 KST', source: '기상청 초단기실황(getUltraSrtNcst)' },
    ultra: { ageMin: 5, ageText: '5분', stale: false, status: 'fresh', label: '2026.12.29 (화) 11:00 KST' },
    village: { ageMin: 5, ageText: '5분', stale: false, status: 'fresh', label: '2026.12.29 (화) 11:00 KST' }
  };
  await page.click('#kwModeNow');
  await page.waitForTimeout(80);
  await page.route('**/api/kma-weather*', (route) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(legacyPayload) }));
  await page.click('#kwRefresh');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  await waitRegion(page, '서울');
  const legacyFreshTxt = await page.locator('.kw-fresh').innerText();
  check('레거시(기준시각 없음 + 캐시 ageMin 5/fresh) → unknown: 경과 확인 불가 · 신선도 기준시각 미상 · 최신/5분 아님 · 신선도 주의', legacyFreshTxt.includes('경과 확인 불가') && legacyFreshTxt.includes('신선도: 기준시각 미상') && !legacyFreshTxt.includes('최신') && !legacyFreshTxt.includes('경과 5분') && legacyFreshTxt.includes('신선도 주의') && legacyFreshTxt.includes('확인할 수 없습니다'), legacyFreshTxt.replace(/\n/g, ' | ').slice(0, 180));
  const legacyCaTxt = await page.locator('.kw-ca').innerText();
  check('레거시 unknown CA 가드: "현재 바람은" 단정 금지 · 마지막 관측 11:00 · 현장 확인 경고', !legacyCaTxt.includes('현재 바람은') && legacyCaTxt.includes('11:00 KST') && legacyCaTxt.includes('확인 불가') && legacyCaTxt.includes('현장 풍향계·연기 흐름을 직접 확인하세요'), legacyCaTxt.slice(0, 180));
  const legacyCsvPath = path.join(OUT_DIR, 'sample-export-legacy-unknown.csv');
  await downloadCsv(page, legacyCsvPath);
  const legacyRow = fs.readFileSync(legacyCsvPath, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n')[1].split(',');
  check('레거시 내보내기 CSV: 경과(분) 공란 · 신선도 「기준시각 미상」 (최신 아님) · 예보 행도 기준시각 미상', legacyRow[24] === '' && legacyRow[25] === '기준시각 미상' && !legacyRow.includes('최신'), JSON.stringify(legacyRow.slice(22)));
  await page.unroute('**/api/kma-weather*');
  await page.click('#kwRefresh');
  await page.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
  await waitRegion(page, '서울');
  }

  /* ======================================================================== */
  section('6-h) 릴리 PR74 잔여 2건 — Retry-After:60 헤더 존중 · 반복 upstream_rate_limit 중단 · 중간 configured:false/bad_request rows 보존');
  if (!LIVE) {
  const msOfK = (k) => Date.UTC(+k.slice(0, 4), +k.slice(4, 6) - 1, +k.slice(6, 8), +k.slice(8, 10), +k.slice(10, 12));
  const expectFromReqs = (reqs) => reqs.reduce((a, u) => { const sp = new URL('http://x' + u).searchParams; return a + Math.round((msOfK(sp.get('tm2')) - msOfK(sp.get('tm1'))) / 3600000) + 1; }, 0);
  const watchHistStatus = () => page.evaluate(() => {
    window.__kwStatusLog = [];
    const el = document.getElementById('kwHistStatus');
    if (!el) return;
    if (window.__kwStatusObs) { try { window.__kwStatusObs.disconnect(); } catch (e) {} }
    window.__kwStatusObs = new MutationObserver(() => { window.__kwStatusLog.push(el.textContent); });
    window.__kwStatusObs.observe(el, { childList: true, characterData: true, subtree: true });
  });
  const statusLogOf = () => page.evaluate(() => window.__kwStatusLog || []);
  const setHistRange = async (start, end) => {
    await page.click('[data-kw-hist-preset="custom"]');
    await page.waitForTimeout(80);
    await page.fill('#kwHistStart', start);
    await page.fill('#kwHistEnd', end);
    await page.waitForTimeout(100);
    await page.evaluate(() => { window.__HKMA_RETRY_WAIT_MS = 5; window.__HKMA_CHUNK_GAP_MS = 0; });
  };
  const augHours = Math.round((msOfK('202608312300') - msOfK('202608010000')) / 3600000) + 1;

  /* 6-g 4)가 실시간 모드로 돌아왔으므로 과거 이력 모드로 전환 */
  await page.click('#kwModeHist');
  await page.waitForTimeout(80);

  /* 1) Retry-After: 60 HTTP 헤더만 있고 body.retryAfterSec 없음 → 60초를 존중해 대기·표시(3초 기본값·30초 클램프 아님) */
  await setHistRange('2026-11-01', '2026-12-10');
  let raCalls = 0; let raDec = 0;
  await page.route('**/api/kma-weather?mode=history*', async (route) => {
    const sp = new URL(route.request().url()).searchParams;
    raCalls++;
    if (sp.get('tm1').slice(0, 6) === '202612') {
      raDec++;
      if (raDec === 1) {
        await route.fulfill({ status: 429, contentType: 'application/json; charset=utf-8', headers: { 'Retry-After': '60' }, body: JSON.stringify({ ok: false, configured: true, mode: 'history', error: 'upstream_rate_limit', message: '기상청 API허브 호출 한도에 걸렸습니다.' }) });
        return;
      }
    }
    await route.continue();
  });
  historyRequests.length = 0;
  await watchHistStatus();
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 30000 });
  await page.unroute('**/api/kma-weather?mode=history*');
  const hsRa = await page.evaluate(() => window.HKMA.getHistoryState());
  const raLog = await statusLogOf();
  const expectRa = expectFromReqs(historyRequests);
  check('Retry-After:60 헤더(본문 힌트 없음) → 429 1회 뒤 재시도 성공 · HTTP 요청 3회(11월 1 + 12월 실패 1·성공 1) · ' + expectRa + '행', raCalls === 3 && raDec === 2 && historyRequests.length === 2 && hsRa.rowsCount === expectRa && hsRa.failures === 0 && !hsRa.partial, JSON.stringify({ raCalls, raDec, req: historyRequests.length, rows: hsRa.rowsCount, expectRa }));
  check('Retry-After:60 표시: 상태 문구에 "요청 한도 대기 60초…" (기본 3초·30초 클램프 아님)', raLog.some((t) => t.includes('요청 한도 대기 60초…')) && !raLog.some((t) => t.includes('요청 한도 대기 3초')), JSON.stringify(raLog.filter((t) => t.includes('대기'))));

  /* 2) 반복 upstream_rate_limit(연속 2청크 3회씩 실패) → 다음 청크 2026-12 미시도 · 8~9월 rows 보존(partial) · 60초 대기 표시 */
  await setHistRange('2026-08-01', '2026-12-10');
  let rlCalls = 0; let rlDec = 0; const rlByMonth = {};
  await page.route('**/api/kma-weather?mode=history*', async (route) => {
    const sp = new URL(route.request().url()).searchParams;
    const m = sp.get('tm1').slice(0, 6);
    rlCalls++; rlByMonth[m] = (rlByMonth[m] || 0) + 1;
    if (m === '202612') rlDec++;
    if (m === '202610' || m === '202611') {
      await route.fulfill({ status: 429, contentType: 'application/json; charset=utf-8', headers: { 'Retry-After': '60' }, body: JSON.stringify({ ok: false, configured: true, mode: 'history', error: 'upstream_rate_limit', message: '기상청 API허브 호출 한도에 걸렸습니다.' }) });
      return;
    }
    await route.continue();
  });
  historyRequests.length = 0;
  await watchHistStatus();
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 40000 });
  await page.unroute('**/api/kma-weather?mode=history*');
  const hsRl = await page.evaluate(() => window.HKMA.getHistoryState());
  const rlLog = await statusLogOf();
  const okHoursRl = Math.round((msOfK('202609302300') - msOfK('202608010000')) / 3600000) + 1;
  check('반복 upstream_rate_limit: 10·11월 각 3회 실패 뒤 중단 · 8·9월 성공 · 12월 미시도(요청 0) · HTTP 요청 8회', rlCalls === 8 && rlByMonth['202608'] === 1 && rlByMonth['202609'] === 1 && rlByMonth['202610'] === 3 && rlByMonth['202611'] === 3 && rlDec === 0 && historyRequests.length === 2, JSON.stringify({ rlCalls, rlByMonth, rlDec }));
  check('반복 한도 중단 partial: 요청 5·시도 4·성공 2·실패 2·미시도 1 · 사유 upstream_rate_limit · 성공 2026-08,2026-09 · 실패 2026-10,2026-11 · 미시도 2026-12', hsRl.partial && hsRl.partial.requested === 5 && hsRl.partial.attempted === 4 && hsRl.partial.succeeded === 2 && hsRl.partial.failed === 2 && hsRl.partial.notAttempted === 1 && hsRl.partial.requestCount === 8 && hsRl.partial.reason === 'upstream_rate_limit' && hsRl.partial.stoppedAt === '2026-11' && JSON.stringify(hsRl.partial.succeededLabels) === JSON.stringify(['2026-08', '2026-09']) && JSON.stringify(hsRl.partial.failedLabels) === JSON.stringify(['2026-10', '2026-11']) && JSON.stringify(hsRl.partial.notAttemptedLabels) === JSON.stringify(['2026-12']) && hsRl.collection.complete === false && hsRl.failureList.filter((f) => f.error === 'upstream_rate_limit' && f.attempts === 3).length === 2, JSON.stringify({ partial: hsRl.partial, failures: hsRl.failureList }));
  check('반복 한도 중단 rows 보존: 8~9월 ' + okHoursRl + '행 · meta.range 202608010000~202609302300 · plannedRange.end 202612102300', hsRl.rowsCount === okHoursRl && hsRl.meta.range.start === '202608010000' && hsRl.meta.range.end === '202609302300' && hsRl.meta.range.hours === okHoursRl && hsRl.meta.plannedRange.end === '202612102300' && hsRl.meta.observed.hours === okHoursRl, JSON.stringify({ rows: hsRl.rowsCount, okHoursRl, range: hsRl.meta.range, planned: hsRl.meta.plannedRange }));
  const rlCovTxt = await page.locator('#kwHistCoverage').innerText();
  const rlBannerTxt = await page.locator('#kwHistResult .kw-partial').innerText();
  check('반복 한도 중단 화면: 커버리지 줄 요청 5·시도 4·성공 2·실패 2·미시도 1(HTTP 요청 8회) · 배너 수집 중단·upstream_rate_limit · 요약 카드 12개', rlCovTxt.includes('요청 5') && rlCovTxt.includes('시도 4') && rlCovTxt.includes('성공 2') && rlCovTxt.includes('실패 2') && rlCovTxt.includes('미시도 1') && rlCovTxt.includes('HTTP 요청 8회') && rlBannerTxt.includes('수집 중단') && rlBannerTxt.includes('upstream_rate_limit') && (await page.locator('#kwHistResult .kw-hm').count()) === 12, rlCovTxt + ' | ' + rlBannerTxt.slice(0, 120));
  check('반복 한도 60초 대기 표시: 상태 로그에 "요청 한도 대기 60초…" 존재', rlLog.some((t) => t.includes('요청 한도 대기 60초…')), JSON.stringify(rlLog.filter((t) => t.includes('대기')).slice(0, 4)));

  /* 3) 일반 503(한도 코드 없음, 에러 코드 upstream_http) → 한도로 단정하지 않고 일반 재시도 · 다음 청크 계속 · 반복 한도 중단 아님 */
  await setHistRange('2026-10-01', '2026-12-10');
  let genCalls = 0; let genNov = 0;
  await page.route('**/api/kma-weather?mode=history*', async (route) => {
    const sp = new URL(route.request().url()).searchParams;
    genCalls++;
    if (sp.get('tm1').slice(0, 6) === '202611') {
      genNov++;
      await route.fulfill({ status: 503, contentType: 'application/json; charset=utf-8', headers: { 'Retry-After': '7' }, body: JSON.stringify({ ok: false, configured: true, mode: 'history', error: 'upstream_http', message: '기상청 API가 HTTP 503 로 응답했습니다.' }) });
      return;
    }
    await route.continue();
  });
  historyRequests.length = 0;
  await watchHistStatus();
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 40000 });
  await page.unroute('**/api/kma-weather?mode=history*');
  const hsGen = await page.evaluate(() => window.HKMA.getHistoryState());
  const genLog = await statusLogOf();
  const okHoursGen = Math.round((msOfK('202610312300') - msOfK('202610010000')) / 3600000) + 1 + Math.round((msOfK('202612102300') - msOfK('202612010000')) / 3600000) + 1;
  check('일반 503(한도 코드 없음): 11월 3회 실패해도 중단 없이 12월 계속 조회(요청 5회: 10월 1 + 11월 3 + 12월 1) · partial 아님 · 실패 1구간', genCalls === 5 && genNov === 3 && historyRequests.length === 2 && hsGen.rowsCount === okHoursGen && hsGen.partial === null && hsGen.failures === 1 && hsGen.failureList[0].label === '2026-11' && hsGen.failureList[0].error === 'upstream_http' && hsGen.failureList[0].attempts === 3 && hsGen.collection.requested === 3 && hsGen.collection.attempted === 3 && hsGen.collection.succeeded === 2 && hsGen.collection.failed === 1 && hsGen.collection.notAttempted === 0 && hsGen.collection.requestCount === 5, JSON.stringify({ genCalls, genNov, req: historyRequests.length, rows: hsGen.rowsCount, okHoursGen, partial: hsGen.partial, failures: hsGen.failureList }));
  check('일반 503: "요청 한도 대기" 아님 · 헤더 Retry-After:7 은 "서버 응답 대기 7초 후 재시도"로 표시 · 실패 배너(수집 중단 아님)', !genLog.some((t) => t.includes('요청 한도 대기')) && genLog.some((t) => t.includes('서버 응답 대기 7초 후 재시도')) && (await page.locator('#kwHistResult .kw-partial').innerText()).includes('실패 1구간') && !(await page.locator('#kwHistResult .kw-partial').innerText()).includes('수집 중단'), JSON.stringify(genLog.filter((t) => t.includes('대기') || t.includes('재시도')).slice(0, 4)));

  /* 4) 8월 성공 후 9월 configured:false / bad_request → rows 보존 · partial(성공 1·실패 1·미시도 3) · 중단 배너·CSV/Excel 메타 */
  for (const midCase of [
    { name: 'configured:false', err: 'not_configured', status: 200, body: { ok: false, configured: false, mode: 'history', error: 'not_configured', message: '기상청 API 인증키(KMA_API_KEY)가 서버 환경변수에 등록되지 않았습니다. 운영(Vercel) 환경변수에 KMA_API_KEY 를 등록하면 바로 조회됩니다.' } },
    { name: 'bad_request', err: 'bad_request', status: 400, body: { ok: false, configured: true, mode: 'history', error: 'bad_request', message: '요청 형식이 올바르지 않습니다.' } }
  ]) {
    await setHistRange('2026-08-01', '2026-12-10');
    let midCalls = 0; const midBy = {};
    await page.route('**/api/kma-weather?mode=history*', async (route) => {
      const sp = new URL(route.request().url()).searchParams;
      const m = sp.get('tm1').slice(0, 6);
      midCalls++; midBy[m] = (midBy[m] || 0) + 1;
      if (m === '202609') {
        await route.fulfill({ status: midCase.status, contentType: 'application/json; charset=utf-8', body: JSON.stringify(midCase.body) });
        return;
      }
      await route.continue();
    });
    historyRequests.length = 0;
    await watchHistStatus();
    await page.click('#kwHistRun');
    await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 30000 });
    await page.unroute('**/api/kma-weather?mode=history*');
    const hsMid = await page.evaluate(() => window.HKMA.getHistoryState());
    check('중간 ' + midCase.name + ': 9월에서 즉시 중단(요청 2회: 8월 성공 1 + 9월 오류 1 · 10~12월 요청 0) · 8월 ' + augHours + '행 보존(rows=[] 덮어쓰기 없음)', midCalls === 2 && midBy['202608'] === 1 && midBy['202609'] === 1 && !midBy['202610'] && !midBy['202611'] && !midBy['202612'] && historyRequests.length === 1 && hsMid.rowsCount === augHours, JSON.stringify({ midCalls, midBy, rows: hsMid.rowsCount, augHours }));
    check('중간 ' + midCase.name + ' partial: 요청 5·시도 2·성공 1·실패 1·미시도 3·HTTP 요청 2회 · 사유 ' + midCase.err + ' · range 8월(202608010000~202608312300) · plannedRange.end 202612102300', hsMid.partial && hsMid.partial.requested === 5 && hsMid.partial.attempted === 2 && hsMid.partial.succeeded === 1 && hsMid.partial.failed === 1 && hsMid.partial.notAttempted === 3 && hsMid.partial.requestCount === 2 && hsMid.partial.reason === midCase.err && hsMid.partial.stoppedAt === '2026-09' && JSON.stringify(hsMid.partial.succeededLabels) === JSON.stringify(['2026-08']) && JSON.stringify(hsMid.partial.failedLabels) === JSON.stringify(['2026-09']) && JSON.stringify(hsMid.partial.notAttemptedLabels) === JSON.stringify(['2026-10', '2026-11', '2026-12']) && hsMid.collection.complete === false && hsMid.collection.observed.hours === augHours && hsMid.meta && hsMid.meta.range.start === '202608010000' && hsMid.meta.range.end === '202608312300' && hsMid.meta.range.hours === augHours && hsMid.meta.plannedRange.end === '202612102300' && hsMid.meta.observed.hours === augHours && hsMid.failureList.length === 1 && hsMid.failureList[0].error === midCase.err, JSON.stringify({ partial: hsMid.partial, meta: hsMid.meta, rows: hsMid.rowsCount }));
    const midCovTxt = await page.locator('#kwHistCoverage').innerText();
    const midBannerTxt = await page.locator('#kwHistResult .kw-partial').innerText();
    check('중간 ' + midCase.name + ' 화면: 수집 구간 줄 요청 5·시도 2·성공 1·실패 1·미시도 3 · 중단 배너(수집 중단·' + midCase.err + ') · 요약 카드 12개 · 오류 안내로 덮어쓰지 않음', midCovTxt.includes('요청 5') && midCovTxt.includes('시도 2') && midCovTxt.includes('성공 1') && midCovTxt.includes('실패 1') && midCovTxt.includes('미시도 3') && midBannerTxt.includes('수집 중단') && midBannerTxt.includes(midCase.err) && (await page.locator('#kwHistResult .kw-hm').count()) === 12 && (await page.locator('#kwHistResult .kw-notice').count()) === 0 && (await page.locator('#kwHistNote').innerText()).includes('즉시 중단'), midCovTxt + ' | ' + midBannerTxt.slice(0, 140));
    const midCsvPath = path.join(OUT_DIR, 'sample-history-mid-' + midCase.err + '.csv');
    const [dlMidCsv] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('[data-kw-hist-dl="csv"]')]);
    await dlMidCsv.saveAs(midCsvPath);
    const midCsvLines = fs.readFileSync(midCsvPath, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n');
    const midMeta = midCsvLines.slice(midCsvLines.indexOf(''));
    check('중간 ' + midCase.name + ' CSV 메타: 요청 5·시도 2·성공 1·실패 1(' + midCase.err + ')·미시도 3 · 실제 관측 8월 ' + augHours + '시간 · 중단 사유 ' + midCase.err, midMeta.some((l) => l === '수집 구간 — 요청,5,계획한 1개월(≤31일) 구간 수') && midMeta.some((l) => l === '수집 구간 — 시도,2,HTTP 요청 2회(재시도 포함)') && midMeta.some((l) => l.startsWith('수집 구간 — 성공,1,2026-08')) && midMeta.some((l) => l.startsWith('수집 구간 — 실패,1,2026-09(' + midCase.err + ')')) && midMeta.some((l) => /^수집 구간 — 미시도,3,"2026-10, 2026-11, 2026-12"$/.test(l)) && midMeta.some((l) => l.startsWith('실제 관측 범위,2026.08.01') && l.includes(augHours + '시간(행)')) && midMeta.some((l) => l.startsWith('수집 중단 사유,' + midCase.err + ',')) && midCsvLines.some((l) => l.startsWith('2026.08.01')) && !midCsvLines.some((l) => l.startsWith('2026.09.')), JSON.stringify(midMeta.filter((l) => /수집 구간|실제 관측 범위|중단 사유/.test(l))));
    const midXPath = path.join(OUT_DIR, 'sample-history-mid-' + midCase.err + '.xlsx');
    const [dlMidX] = await Promise.all([page.waitForEvent('download', { timeout: 40000 }), page.click('[data-kw-hist-dl="xlsx"]')]);
    await dlMidX.saveAs(midXPath);
    const midXI = readXlsxSummaryCells(midXPath);
    check('중간 ' + midCase.name + ' Excel 요약 시트: 26행 · 수집 구간(요청 5·시도 2·성공 1·실패 1·미시도 3) · 수집 중단 사유 ' + midCase.err + ' · 시간자료 ' + (augHours + 1) + '행', midXI.rows === 26 && midXI.byKey['수집 구간 — 요청'] === 5 && midXI.byKey['수집 구간 — 시도'] === 2 && midXI.byKey['수집 구간 — 성공'] === 1 && midXI.byKey['수집 구간 — 실패'] === 1 && midXI.byKey['수집 구간 — 미시도'] === 3 && String(midXI.byKey['수집 중단 사유']).includes(midCase.err) && midXI.dataRows === augHours + 1, JSON.stringify({ rows: midXI.rows, by: midXI.byKey, d: midXI.dataRows }));
  }

  /* 4-b) 모든 rate_limit 결과(rate_limited · 코드 없는 429) 연속 2청크 → 즉시 중단 · 기존 rows partial 보존 */
  for (const rlCase of [
    { name: 'rate_limited', body: { ok: false, configured: true, mode: 'history', error: 'rate_limited', message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' }, expectErr: 'rate_limited' },
    { name: 'codeless-429', body: null, expectErr: 'http_429' }
  ]) {
    await setHistRange('2026-08-01', '2026-12-10');
    let cCalls = 0; const cBy = {};
    await page.route('**/api/kma-weather?mode=history*', async (route) => {
      const sp = new URL(route.request().url()).searchParams;
      const m = sp.get('tm1').slice(0, 6);
      cCalls++; cBy[m] = (cBy[m] || 0) + 1;
      if (m === '202610' || m === '202611') {
        await route.fulfill({ status: 429, contentType: 'application/json; charset=utf-8', body: rlCase.body ? JSON.stringify(rlCase.body) : '' });
        return;
      }
      await route.continue();
    });
    historyRequests.length = 0;
    await watchHistStatus();
    await page.click('#kwHistRun');
    await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 40000 });
    await page.unroute('**/api/kma-weather?mode=history*');
    const hsC = await page.evaluate(() => window.HKMA.getHistoryState());
    const cLog = await statusLogOf();
    check('rate_limit(' + rlCase.name + '): 10·11월 각 3회 실패 뒤 즉시 중단 · 8·9월 성공 · 12월 미시도(요청 0) · HTTP 요청 8회 · 한도 대기 표시', cCalls === 8 && cBy['202608'] === 1 && cBy['202609'] === 1 && cBy['202610'] === 3 && cBy['202611'] === 3 && !cBy['202612'] && historyRequests.length === 2 && cLog.some((t) => t.includes('요청 한도 대기')), JSON.stringify({ cCalls, cBy, log: cLog.filter((t) => t.includes('대기')).slice(0, 2) }));
    check('rate_limit(' + rlCase.name + ') partial 보존: 요청 5·시도 4·성공 2·실패 2·미시도 1 · 사유 ' + rlCase.expectErr + ' · 8·9월 ' + okHoursRl + '행 · meta.range 202608010000~202609302300', hsC.partial && hsC.partial.requested === 5 && hsC.partial.attempted === 4 && hsC.partial.succeeded === 2 && hsC.partial.failed === 2 && hsC.partial.notAttempted === 1 && hsC.partial.requestCount === 8 && hsC.partial.reason === rlCase.expectErr && hsC.partial.stoppedAt === '2026-11' && JSON.stringify(hsC.partial.succeededLabels) === JSON.stringify(['2026-08', '2026-09']) && JSON.stringify(hsC.partial.failedLabels) === JSON.stringify(['2026-10', '2026-11']) && JSON.stringify(hsC.partial.notAttemptedLabels) === JSON.stringify(['2026-12']) && hsC.rowsCount === okHoursRl && hsC.meta.range.start === '202608010000' && hsC.meta.range.end === '202609302300' && hsC.collection.complete === false, JSON.stringify({ partial: hsC.partial, rows: hsC.rowsCount, okHoursRl }));
    const cCov = await page.locator('#kwHistCoverage').innerText();
    const cBan = await page.locator('#kwHistResult .kw-partial').innerText();
    check('rate_limit(' + rlCase.name + ') 화면: 커버리지 요청 5·시도 4·성공 2·실패 2·미시도 1 · 중단 배너(수집 중단·' + rlCase.expectErr + ') · 요약 카드 12개', cCov.includes('요청 5') && cCov.includes('시도 4') && cCov.includes('성공 2') && cCov.includes('실패 2') && cCov.includes('미시도 1') && cBan.includes('수집 중단') && cBan.includes(rlCase.expectErr) && (await page.locator('#kwHistResult .kw-hm').count()) === 12, cCov + ' | ' + cBan.slice(0, 120));
    const cCsvPath = path.join(OUT_DIR, 'sample-history-ratelimit-' + rlCase.name + '.csv');
    const [dlCCsv] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('[data-kw-hist-dl="csv"]')]);
    await dlCCsv.saveAs(cCsvPath);
    const cCsvLines = fs.readFileSync(cCsvPath, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n');
    check('rate_limit(' + rlCase.name + ') CSV 메타: 보존 8·9월 행(10월 행 없음) · 수집 중단 사유 ' + rlCase.expectErr + ' · 연속 한도 중단 안내', cCsvLines.some((l) => l.startsWith('2026.08.01')) && cCsvLines.some((l) => l.startsWith('2026.09.30')) && !cCsvLines.some((l) => l.startsWith('2026.10.')) && cCsvLines.some((l) => l.startsWith('수집 중단 사유,' + rlCase.expectErr + ',') && l.includes('호출 한도가 연속으로 걸려 장기 수집을 중단했습니다')), JSON.stringify(cCsvLines.filter((l) => l.startsWith('수집 중단 사유'))));
  }

  /* 4-c) Retry-After: 1200(>600초) → 600초로 잘라 재시도하지 않고 즉시 중단 · 11월 rows partial 보존 · 안내 표시/CSV/Excel */
  await setHistRange('2026-11-01', '2026-12-10');
  let bigCalls = 0; let bigDec = 0;
  await page.route('**/api/kma-weather?mode=history*', async (route) => {
    const sp = new URL(route.request().url()).searchParams;
    bigCalls++;
    if (sp.get('tm1').slice(0, 6) === '202612') {
      bigDec++;
      await route.fulfill({ status: 429, contentType: 'application/json; charset=utf-8', headers: { 'Retry-After': '1200' }, body: JSON.stringify({ ok: false, configured: true, mode: 'history', error: 'upstream_rate_limit', message: '기상청 API허브 호출 한도에 걸렸습니다.' }) });
      return;
    }
    await route.continue();
  });
  historyRequests.length = 0;
  await watchHistStatus();
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 30000 });
  await page.unroute('**/api/kma-weather?mode=history*');
  const hsBig = await page.evaluate(() => window.HKMA.getHistoryState());
  const bigLog = await statusLogOf();
  const novHours = Math.round((msOfK('202611302300') - msOfK('202611010000')) / 3600000) + 1;
  const stopMsg = '서버가 약 20분 뒤 재시도를 요청해 중단했습니다. 나중에 다시 시도해 주세요.';
  check('Retry-After:1200: 12월 1회 응답 뒤 재시도 없이 즉시 중단(HTTP 요청 1회) · 11월 ' + novHours + '행 보존', bigCalls === 2 && bigDec === 1 && historyRequests.length === 1 && hsBig.rowsCount === novHours, JSON.stringify({ bigCalls, bigDec, req: historyRequests.length, rows: hsBig.rowsCount, novHours }));
  check('Retry-After:1200: 600초로 잘라 재시도한 표시 없음(상태 로그에 "요청 한도 대기"·"재시도" 없음)', !bigLog.some((t) => t.includes('요청 한도 대기') || t.includes('재시도')), JSON.stringify(bigLog));
  check('Retry-After:1200 partial: 요청 2·시도 2·성공 1·실패 1·미시도 0·HTTP 요청 2회 · 사유 upstream_rate_limit · stoppedAt 2026-12 · 안내 "약 20분 뒤" · meta.range.end 202611302300', hsBig.partial && hsBig.partial.requested === 2 && hsBig.partial.attempted === 2 && hsBig.partial.succeeded === 1 && hsBig.partial.failed === 1 && hsBig.partial.notAttempted === 0 && hsBig.partial.requestCount === 2 && hsBig.partial.reason === 'upstream_rate_limit' && hsBig.partial.stoppedAt === '2026-12' && hsBig.partial.message === stopMsg && hsBig.meta.range.end === '202611302300' && hsBig.collection.complete === false, JSON.stringify({ partial: hsBig.partial, range: hsBig.meta && hsBig.meta.range }));
  const bigBan = await page.locator('#kwHistResult .kw-partial').innerText();
  const bigCov = await page.locator('#kwHistCoverage').innerText();
  check('Retry-After:1200 화면: 중단 배너에 "약 20분 뒤" 안내·사유 upstream_rate_limit · 커버리지 요청 2·성공 1·실패 1 · 요약 카드 12개 · 오류 안내 아님', bigBan.includes('수집 중단') && bigBan.includes('약 20분 뒤 재시도를 요청해 중단했습니다') && bigBan.includes('나중에 다시 시도해 주세요') && bigBan.includes('upstream_rate_limit') && bigCov.includes('요청 2') && bigCov.includes('성공 1') && bigCov.includes('실패 1') && (await page.locator('#kwHistResult .kw-hm').count()) === 12 && (await page.locator('#kwHistResult .kw-notice').count()) === 0, bigBan.slice(0, 180));
  const bigCsvPath = path.join(OUT_DIR, 'sample-history-retry-after-1200.csv');
  const [dlBigCsv] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('[data-kw-hist-dl="csv"]')]);
  await dlBigCsv.saveAs(bigCsvPath);
  const bigCsvLines = fs.readFileSync(bigCsvPath, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  check('Retry-After:1200 CSV 메타: 보존 11월 ' + novHours + '행(12월 행 없음) · 수집 중단 사유 행에 upstream_rate_limit·"약 20분 뒤" 안내 기록', bigCsvLines.some((l) => l.startsWith('2026.11.01')) && !bigCsvLines.some((l) => l.startsWith('2026.12.')) && bigCsvLines.includes('수집 중단 사유,upstream_rate_limit,' + stopMsg), JSON.stringify(bigCsvLines.filter((l) => l.startsWith('수집 중단 사유'))));
  const bigXPath = path.join(OUT_DIR, 'sample-history-retry-after-1200.xlsx');
  const [dlBigX] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('[data-kw-hist-dl="xlsx"]')]);
  await dlBigX.saveAs(bigXPath);
  const bigXI = readXlsxSummaryCells(bigXPath);
  check('Retry-After:1200 Excel 요약 시트: 26행 · 수집 중단 사유 upstream_rate_limit · 비고에 "약 20분 뒤" 안내 · 시간자료 ' + (novHours + 1) + '행', bigXI.rows === 26 && bigXI.byKey['수집 중단 사유'] === 'upstream_rate_limit' && bigXI.stopNote.includes('약 20분 뒤 재시도를 요청해 중단했습니다') && bigXI.dataRows === novHours + 1, JSON.stringify({ rows: bigXI.rows, reason: bigXI.byKey['수집 중단 사유'], stopNote: bigXI.stopNote, d: bigXI.dataRows }));
  }

  /* 5) 장시간 화면 방치 시 자동 만료 갱신 — 별도 페이지에서 120ms 타이머로 확인 */
  if (!LIVE) {
  const ctxAuto = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pAuto = await ctxAuto.newPage();
  const autoErrors = [];
  pAuto.on('pageerror', (e) => autoErrors.push(String(e && e.message || e)));
  await installFakeNow(pAuto, CLOCK_MS);
  await pAuto.addInitScript(() => { window.__HKMA_FRESH_TICK_MS = 120; });
  await pAuto.goto(`${BASE}/index.html#calc`, { waitUntil: 'domcontentloaded' });
  await pAuto.waitForSelector('#panel-calc:not(.hidden)', { timeout: 15000 });
  await pAuto.click('#calcSubTabWeather');
  await waitRegion(pAuto, '서울');
  check('자동 갱신 타이머: 기동 시 활성(120ms 테스트 간격) · 11:40 기준 경과 40분 · 최신 · CA "현재 바람은"', (await pAuto.evaluate(() => window.HKMA.getFreshTimerState())).active === true && (await pAuto.locator('.kw-fresh').innerText()).includes('경과 40분') && (await pAuto.locator('.kw-fresh').innerText()).includes('최신') && (await pAuto.locator('.kw-ca').innerText()).includes('현재 바람은'));
  /* 아무 클릭·재렌더 없이 시계만 15:10 으로 흐르게 한 뒤 타이머가 스스로 만료 상태를 갱신하는지 확인 */
  await pAuto.evaluate(() => { window.__hkmaNow = Date.parse('2026-12-29T15:10:00+09:00'); });
  await pAuto.waitForFunction(() => { const el = document.querySelector('#kwFresh'); return el && el.classList.contains('is-stale'); }, null, { timeout: 5000 });
  const autoFresh = await pAuto.locator('.kw-fresh').innerText();
  const autoFc = await pAuto.locator('#kwFcFresh').innerText();
  const autoCa = await pAuto.locator('.kw-ca').innerText();
  check('자동 만료 갱신(무클릭): 15:10 이 되자 실황 카드 stale · 경과 4시간 10분 · 주의(3시간 이상 경과) · 신선도 주의', (await pAuto.locator('#kwFresh.is-stale').count()) === 1 && autoFresh.includes('경과 4시간 10분') && autoFresh.includes('주의(3시간 이상 경과)') && autoFresh.includes('신선도 주의'), autoFresh.replace(/\n/g, ' | ').slice(0, 150));
  check('자동 만료 갱신: 예보 발표시각 줄도 is-stale · CA 풍향 가드 문구 자동 전환("현재 바람은" 없음 · 마지막 관측 11:00 · 경과 4시간 10분 · 현장 확인 경고)', (await pAuto.locator('#kwFcFresh.is-stale').count()) === 1 && autoFc.includes('3시간 이상 경과') && !autoCa.includes('현재 바람은') && autoCa.includes('11:00 KST') && autoCa.includes('경과 4시간 10분') && autoCa.includes('현장 풍향계·연기 흐름을 직접 확인하세요'), autoCa.slice(0, 170));
  /* 자동 갱신 뒤에도 시계를 돌려놓으면 다시 최신으로 돌아온다 */
  await pAuto.evaluate(() => { window.__hkmaNow = Date.parse('2026-12-29T11:40:00+09:00'); });
  await pAuto.waitForFunction(() => { const el = document.querySelector('#kwFresh'); return el && !el.classList.contains('is-stale'); }, null, { timeout: 5000 });
  check('자동 갱신: 시계 원복(11:40) → 다시 최신 · CA "현재 바람은" 복귀', (await pAuto.locator('.kw-fresh').innerText()).includes('경과 40분') && (await pAuto.locator('.kw-ca').innerText()).includes('현재 바람은'));
  check('자동 갱신: 다운로드 버튼·예보 표 등 다른 DOM 유지(타이머는 신선도 관련 노드만 갱신)', (await pAuto.locator('[data-kw-dl="csv"]').count()) === 1 && (await pAuto.locator('.kw-fc-row:not(.kw-fc-th)').count()) === 28);
  /* 페이지 이탈(pagehide) 시 타이머 정리(메모리 누수 방지) */
  await pAuto.evaluate(() => { window.dispatchEvent(new Event('pagehide')); });
  check('타이머 정리: pagehide 후 비활성(active false) · 페이지 오류 0', (await pAuto.evaluate(() => window.HKMA.getFreshTimerState().active)) === false && autoErrors.length === 0, autoErrors.join(' | ').slice(0, 120));
  await ctxAuto.close();
  }


  /* ======================================================================== */
  section('6-i) CA USE HOLD 잔여 — 이력 자료 품질(비정시·중복·충돌·타지점·지점 누락) 명시 · 실패 vs 자료 없음 구분');
  if (!LIVE) {
  /* 1) 자료 품질 이상 행 — 화면 배너·상태·CSV·Excel 요약에 명시 */
  await page.click('[data-kw-hist-preset="30d"]');
  await page.waitForTimeout(80);
  const qualityRoute = async (route) => {
    const u = new URL(route.request().url());
    const body = stubHistoryPayload({ region: u.searchParams.get('region') || '', tm1: u.searchParams.get('tm1') || '', tm2: u.searchParams.get('tm2') || '' });
    if (body && body.meta) {
      body.meta.rawCount = body.rows.length + 8;
      body.meta.dropped = 1; body.meta.stationMissing = 1; body.meta.nonHourly = 2;
      body.meta.otherStation = 1; body.meta.duplicates = 1; body.meta.conflicts = 1;
    }
    await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });
  };
  await page.route('**/api/kma-weather?mode=history*', qualityRoute);
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0 && !!s.quality; }, null, { timeout: 30000 });
  const hsQ = await page.evaluate(() => window.HKMA.getHistoryState());
  const qBanner = await page.locator('#kwHistQuality').innerText();
  check('자료 품질 상태: 1구간 · 비정시 2·다른 지점 1·지점 누락 1·형식 오류 1·같은 값 중복 1·충돌 1 (meta.quality 동일)', hsQ.quality && hsQ.quality.chunks === 1 && hsQ.quality.nonHourly === 2 && hsQ.quality.otherStation === 1 && hsQ.quality.stationMissing === 1 && hsQ.quality.dropped === 1 && hsQ.quality.duplicates === 1 && hsQ.quality.conflicts === 1 && hsQ.meta.quality && hsQ.meta.quality.nonHourly === 2, JSON.stringify(hsQ.quality));
  check('자료 품질 배너: 비정시 2건 제외 · 다른 지점 1건 · 지점 정보 없음 1건 · 형식·값 오류 1건 · 같은 값 중복 1건 · 값 충돌 1건 표시', qBanner.includes('자료 품질') && qBanner.includes('정시 위반(비정시) 행 2건 제외') && qBanner.includes('다른 지점 행 1건 제외') && qBanner.includes('지점 정보 없는 행 1건 제외') && qBanner.includes('형식·값 오류 행 1건 제외') && qBanner.includes('같은 값 중복 관측 1건 제거') && qBanner.includes('값 충돌 중복 관측 1건(먼저 온 값 유지)'), qBanner.replace(/\n/g, ' | ').slice(0, 220));
  const qCsvPath = path.join(OUT_DIR, 'sample-history-quality.csv');
  const [dlQCsv] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('[data-kw-hist-dl="csv"]')]);
  await dlQCsv.saveAs(qCsvPath);
  const qCsvLines = fs.readFileSync(qCsvPath, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  check('자료 품질 CSV 요약 메타: 자료 품질 — 원시 행 · 제외 — 비정시 2 · 지점 정보 없음 1 · 형식 오류 1 · 중복 관측 — 같은 값 1 · 값 충돌 1', qCsvLines.some((l) => l.startsWith('자료 품질 — 원시 행,')) && qCsvLines.some((l) => l.startsWith('제외 — 비정시(정시 위반) 행,2,')) && qCsvLines.some((l) => l.startsWith('제외 — 지점 정보 없는 행,1,')) && qCsvLines.some((l) => l.startsWith('제외 — 형식·값 오류 행,1,')) && qCsvLines.some((l) => l.startsWith('중복 관측 — 같은 값,1,')) && qCsvLines.some((l) => l.startsWith('중복 관측 — 값 충돌,1,')), JSON.stringify(qCsvLines.filter((l) => /자료 품질|제외 —|중복 관측/.test(l))));
  const qXlsxPath = path.join(OUT_DIR, 'sample-history-quality.xlsx');
  const [dlQX] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('[data-kw-hist-dl="xlsx"]')]);
  await dlQX.saveAs(qXlsxPath);
  const qXI = readXlsxSummaryCells(qXlsxPath);
  check('자료 품질 Excel 요약 시트 32행(기존 25 + 품질 7) · 「제외 — 비정시(정시 위반) 행」 2 · 「중복 관측 — 같은 값」 1 · 「중복 관측 — 값 충돌」 1', qXI.rows === 32 && qXI.byKey['제외 — 비정시(정시 위반) 행'] === 2 && qXI.byKey['제외 — 다른 지점 행'] === 1 && qXI.byKey['제외 — 지점 정보 없는 행'] === 1 && qXI.byKey['제외 — 형식·값 오류 행'] === 1 && qXI.byKey['중복 관측 — 같은 값'] === 1 && qXI.byKey['중복 관측 — 값 충돌'] === 1, JSON.stringify({ rows: qXI.rows, keys: Object.keys(qXI.byKey).filter((k) => /자료 품질|제외 —|중복 관측/.test(k)) }));
  await page.unroute('**/api/kma-weather?mode=history*');

  /* 2) 성공 구간 0 + 실패만 있는 단일 청크 → "관측자료 없음"이 아니라 오류 안내 */
  await page.click('[data-kw-hist-preset="30d"]');
  await page.waitForTimeout(80);
  let failCalls = 0;
  await page.route('**/api/kma-weather?mode=history*', async (route) => {
    failCalls++;
    await route.fulfill({ status: 502, contentType: 'application/json; charset=utf-8', body: JSON.stringify({ ok: false, configured: true, mode: 'history', error: 'upstream_http', message: '기상청 API가 HTTP 502 로 응답했습니다.' }) });
  });
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.failures > 0; }, null, { timeout: 30000 });
  const hsFail = await page.evaluate(() => window.HKMA.getHistoryState());
  const failNotice = await page.locator('#kwHistResult .kw-notice').innerText();
  check('단일 청크 모두 실패(502×3): 오류 안내(「과거 이력을 불러오지 못했습니다」·요청 1구간 중 성공 0·실패 1·오류 upstream_http) — 「수집된 관측자료가 없습니다」 아님', hsFail.loading === false && hsFail.rowsCount === 0 && hsFail.failures === 1 && hsFail.failureList[0] && hsFail.failureList[0].error === 'upstream_http' && failNotice.includes('과거 이력을 불러오지 못했습니다') && failNotice.includes('요청 1구간 중 성공 0 · 실패 1 · 미시도 0구간') && failNotice.includes('오류: upstream_http') && !failNotice.includes('수집된 관측자료가 없습니다') && (await page.locator('#kwHistNote').innerText()).includes('불러오지 못했습니다') && (await page.locator('#kwHistResult .kw-hm').count()) === 0, failNotice.replace(/\n/g, ' | ').slice(0, 180));
  check('단일 청크 실패: 요청 3회 시도(재시도 2회) · 커버리지 성공 0/1', failCalls === 3 && hsFail.collection && hsFail.collection.requested === 1 && hsFail.collection.attempted === 1 && hsFail.collection.succeeded === 0 && hsFail.collection.failed === 1 && hsFail.collection.requestCount === 3, JSON.stringify({ failCalls, c: hsFail.collection && { r: hsFail.collection.requested, s: hsFail.collection.succeeded, f: hsFail.collection.failed, q: hsFail.collection.requestCount } }));
  await page.unroute('**/api/kma-weather?mode=history*');

  /* 3) 성공(200)했는데 빈 배열 → 자료 없음 안내(오류와 구분) */
  await page.route('**/api/kma-weather?mode=history*', async (route) => {
    const u = new URL(route.request().url());
    const body = stubHistoryPayload({ region: u.searchParams.get('region') || '', tm1: u.searchParams.get('tm1') || '', tm2: u.searchParams.get('tm2') || '' });
    body.rows = []; body.count = 0;
    body.meta.rawCount = 0; body.meta.count = 0; body.meta.empty = true; body.meta.firstTm = null; body.meta.lastTm = null;
    await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });
  });
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount === 0 && s.failures === 0; }, null, { timeout: 30000 });
  const emptyNotice = await page.locator('#kwHistResult .kw-notice').innerText();
  const hsEmpty = await page.evaluate(() => window.HKMA.getHistoryState());
  check('성공(200) · 빈 배열 → 「수집된 관측자료가 없습니다」 안내 · 오류 아님 · 실패 0', emptyNotice.includes('수집된 관측자료가 없습니다') && !emptyNotice.includes('과거 이력을 불러오지 못했습니다') && hsEmpty.rowsCount === 0 && hsEmpty.failures === 0, emptyNotice.replace(/\n/g, ' | ').slice(0, 120));
  await page.unroute('**/api/kma-weather?mode=history*');

  /* 4) 성공(200) · 원시 행은 있으나 전부 품질 제외(rows 0 · rawCount 3 · stationMissing 3) → 「관측자료 없음」 아님 · 사유·품질 보류 표시 */
  await page.route('**/api/kma-weather?mode=history*', async (route) => {
    const u = new URL(route.request().url());
    const body = stubHistoryPayload({ region: u.searchParams.get('region') || '', tm1: u.searchParams.get('tm1') || '', tm2: u.searchParams.get('tm2') || '' });
    body.rows = []; body.count = 0;
    body.meta.rawCount = 3; body.meta.dropped = 0; body.meta.stationMissing = 3; body.meta.nonHourly = 0; body.meta.otherStation = 0; body.meta.duplicates = 0; body.meta.conflicts = 0;
    body.meta.count = 0; body.meta.empty = true; body.meta.firstTm = null; body.meta.lastTm = null;
    await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });
  });
  await page.click('#kwHistRun');
  await page.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount === 0 && s.quality && s.quality.rawCount === 3; }, null, { timeout: 30000 });
  const allExNotice = await page.locator('#kwHistResult .kw-notice').innerText();
  const allExQuality = await page.locator('#kwHistQuality').innerText();
  const allExFoot = await page.locator('#kwHistResult .kw-foot').innerText();
  const hsAllEx = await page.evaluate(() => window.HKMA.getHistoryState());
  check('전량 품질 제외(rawCount 3·stationMissing 3·rows 0): 「전량 제외」·원시 3건·「지점 정보 없는 행 3건 제외」·품질 보류(HOLD) — 「수집된 관측자료가 없습니다」·오류 아님', allExNotice.includes('전량 제외') && allExNotice.includes('원시 행 3건') && allExNotice.includes('지점 정보 없는 행 3건 제외') && allExNotice.includes('품질 보류(HOLD)') && !allExNotice.includes('수집된 관측자료가 없습니다') && !allExNotice.includes('불러오지 못했습니다') && allExQuality.includes('지점 정보 없는 행 3건 제외') && allExQuality.includes('품질 보류(HOLD)') && (await page.locator('#kwHistResult .kw-notice').getAttribute('id')) === 'kwHistAllExcluded', allExNotice.replace(/\n/g, ' | ').slice(0, 200));
  check('전량 품질 제외 상태: rows 0 · 실패 0 · quality rawCount 3·stationMissing 3 · 수집 성공 1/1 · CA 주의 문구 유지', hsAllEx.rowsCount === 0 && hsAllEx.failures === 0 && hsAllEx.quality && hsAllEx.quality.rawCount === 3 && hsAllEx.quality.stationMissing === 3 && hsAllEx.collection && hsAllEx.collection.succeeded === 1 && hsAllEx.collection.requested === 1 && allExFoot.includes('실제 대피·방재 판단은 관할 기상청 특보·지자체 지시와 현장 확인을 기준으로 하세요'), JSON.stringify({ q: hsAllEx.quality, c: hsAllEx.collection && { s: hsAllEx.collection.succeeded, r: hsAllEx.collection.requested }, foot: allExFoot.slice(0, 80) }));
  await page.unroute('**/api/kma-weather?mode=history*');
  }

  /* ======================================================================== */
  section('7) 상단 메뉴 경로 — 현장 실무 > 실무 도구 > 기상청 기상정보');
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
  section('8) 모바일 390×844 — 2단 선택 · 기한/항목 필터 · 가로 넘침 0 · 다운로드');
  const ctxM = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true });
  const pm = await ctxM.newPage();
  if (!LIVE) await installFakeNow(pm, CLOCK_MS);
  const mErrors = [];
  pm.on('pageerror', (e) => mErrors.push(String(e && e.message || e)));
  await pm.goto(`${BASE}/index.html#calc`, { waitUntil: 'domcontentloaded' });
  await pm.waitForSelector('#panel-calc:not(.hidden)', { timeout: 15000 });
  await pm.click('#calcSubTabWeather');
  await pm.waitForSelector('#kwRegion', { timeout: 15000 });
  await waitRegion(pm, '서울');
  check('모바일 기상 탭 표시 · 카드 7개', await pm.locator('#calcSubWeather').isVisible() && (await metricCount(pm)) === 7);
  check('모바일 1차·2차 선택·기한·항목 필터 표시', await pm.locator('#kwSido').isVisible() && await pm.locator('#kwRegion').isVisible() && await pm.locator('[data-kw-period]').first().isVisible() && await pm.locator('#kwFields input[data-kw-field]').first().isVisible());
  let ov = await pm.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bodyW: document.body.scrollWidth }));
  check('모바일 390px 가로 넘침 0(기본)', ov.sw <= ov.iw + 1 && ov.bodyW <= ov.iw + 1, JSON.stringify(ov));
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

  /* 모바일에서 2단 선택·필터 조작 */
  await pm.selectOption('#kwSido', '울산광역시');
  await pm.waitForTimeout(120);
  await pm.selectOption('#kwRegion', 'ulsan');
  await waitRegion(pm, '울산');
  check('모바일 2단 선택 울산 전환', (await pm.locator('.kw-region-name').innerText()) === '울산');
  await pm.click('[data-kw-period="6"]');
  await pm.waitForTimeout(100);
  check('모바일 6시간 프리셋 → 예보 6행', (await fcRowCount(pm)) === 6);
  await pm.click('[data-kw-period="custom"]');
  await pm.waitForTimeout(100);
  ov = await pm.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bodyW: document.body.scrollWidth }));
  const mSelVis = await pm.locator('#kwRangeStartDate').isVisible() && await pm.locator('#kwRangeStartHour').isVisible() && await pm.locator('#kwRangeEndDate').isVisible() && await pm.locator('#kwRangeEndHour').isVisible() && await pm.locator('#kwRangeApply').isVisible();
  check('모바일 직접 지정 → 날짜·시각 셀렉트 4개+「예보 조회」 버튼 표시 · 가로 넘침 0', ov.sw <= ov.iw + 1 && ov.bodyW <= ov.iw + 1 && mSelVis, JSON.stringify(ov));
  const mBoxes = {};
  for (const id of ['kwRangeStartDate', 'kwRangeStartHour', 'kwRangeEndDate', 'kwRangeEndHour', 'kwRangeApply']) mBoxes[id] = await pm.locator('#' + id).boundingBox();
  check('모바일 직접 지정 컨트롤이 모두 화면 안(390px)에 들어옴', Object.values(mBoxes).every((bx) => bx && bx.x >= 0 && bx.x + bx.width <= 391), JSON.stringify(mBoxes));
  await pm.selectOption('#kwRangeStartDate', '2026-12-30');
  await pm.selectOption('#kwRangeStartHour', '00');
  await pm.selectOption('#kwRangeEndDate', '2026-12-30');
  await pm.selectOption('#kwRangeEndHour', '09');
  await pm.click('#kwRangeApply');
  await pm.waitForTimeout(120);
  const mFb = await pm.locator('#kwRangeFeedback').innerText();
  check('모바일 직접 지정 적용(12.30 00:00~09:00) → 4행 · 피드백 표시', (await fcRowCount(pm)) === 4 && mFb.includes('적용됨') && mFb.includes('예보 4건'), mFb);
  ov = await pm.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bodyW: document.body.scrollWidth }));
  check('모바일 직접 지정 피드백 표시 후에도 가로 넘침 0', ov.sw <= ov.iw + 1 && ov.bodyW <= ov.iw + 1, JSON.stringify(ov));
  await pm.click('[data-kw-period="all"]');
  await pm.click('[data-kw-fields="ca"]');
  await pm.waitForTimeout(100);
  ov = await pm.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bodyW: document.body.scrollWidth }));
  check('모바일 CA 필수만 → 카드 6개 · 가로 넘침 0', (await metricCount(pm)) === 6 && ov.sw <= ov.iw + 1 && ov.bodyW <= ov.iw + 1, JSON.stringify(ov));

  const dlM = await downloadCsv(pm, path.join(OUT_DIR, 'sample-export-mobile-ulsan-ca.csv'));
  check('모바일 CSV 다운로드 동작(울산·CA 필수만)', /^기상정보_울산_\d{8}_\d{4}\.csv$/.test(dlM.suggestedFilename()), dlM.suggestedFilename());
  const csvM = fs.readFileSync(path.join(OUT_DIR, 'sample-export-mobile-ulsan-ca.csv'), 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  check('모바일 CSV 헤더 24열(CA 필수만 + 신선도 5열)', csvM[0].split(',').length === 24 && !csvM[0].includes('체감'), String(csvM[0].split(',').length));

  await pm.click('[data-kw-fields="all"]');
  await pm.waitForTimeout(100);
  await pm.evaluate(() => {
    const el = document.querySelector('#panel-calc');
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 158);
  });
  await pm.waitForTimeout(250);
  await pm.screenshot({ path: path.join(OUT_DIR, 'mobile-390-weather.png') });
  await pm.locator('.kw-card').screenshot({ path: path.join(OUT_DIR, 'mobile-390-weather-panel.png') });
  check('모바일 스크린샷 저장', fs.existsSync(path.join(OUT_DIR, 'mobile-390-weather.png')) && fs.statSync(path.join(OUT_DIR, 'mobile-390-weather.png')).size > 10000);
  await pm.click('[data-kw-period="custom"]');
  await pm.waitForTimeout(120);
  if (!LIVE) {
    await pm.selectOption('#kwRangeStartDate', '2026-12-30');
    await pm.selectOption('#kwRangeStartHour', '00');
    await pm.selectOption('#kwRangeEndDate', '2026-12-30');
    await pm.selectOption('#kwRangeEndHour', '12');
    await pm.click('#kwRangeApply');
    await pm.waitForTimeout(120);
  }
  await pm.evaluate(() => {
    const el = document.querySelector('#panel-calc');
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 158);
  });
  await pm.waitForTimeout(200);
  await pm.locator('.kw-card').screenshot({ path: path.join(OUT_DIR, 'mobile-390-weather-custom.png') });
  check('모바일 직접 지정 스크린샷 저장', fs.existsSync(path.join(OUT_DIR, 'mobile-390-weather-custom.png')));

  /* 모바일: CA stale(08:00 @11:40 · 3시간 40분 경과) 가드 */
  if (!LIVE) {
    const mStale = stubPayload('ulsan');
    mStale.freshness.observed = { date: '20261229', time: '0800', label: '2026.12.29 (화) 08:00 KST', ageMin: 220, ageText: '3시간 40분', stale: true, status: 'stale', source: '기상청 초단기실황(getUltraSrtNcst)' };
    mStale.freshness.stale = true; mStale.freshness.status = 'stale';
    await pm.route('**/api/kma-weather*', (route) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(mStale) }));
    await pm.click('#kwRefresh');
    await pm.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
    await waitRegion(pm, '울산');
    const mCaStale = await pm.locator('.kw-ca').innerText();
    check('모바일 CA stale 가드: "현재 바람은" 없음 · 마지막 관측 08:00 · 경과 3시간 40분 · 현장 확인 경고', !mCaStale.includes('현재 바람은') && mCaStale.includes('08:00 KST') && mCaStale.includes('경과 3시간 40분') && mCaStale.includes('관측 경과(또는 시각 확인 불가)로 현재 풍향과 다를 수 있으므로 현장 풍향계·연기 흐름을 직접 확인하세요'), mCaStale.slice(0, 140));
    /* 모바일: 미래 관측시각(13:00 @11:40 = -80분) 가드 */
    const mFuture = stubPayload('ulsan');
    mFuture.observedAt = { date: '20261229', time: '1300', label: '2026.12.29 (화) 13:00 KST' };
    mFuture.freshness.observed = { date: '20261229', time: '1300', label: '2026.12.29 (화) 13:00 KST', ageMin: 0, ageText: '0분', stale: false, status: 'fresh' };
    mFuture.freshness.ultra = { date: '20261229', time: '1300', label: '2026.12.29 (화) 13:00 KST', ageMin: 0, ageText: '0분', stale: false, status: 'fresh' };
    await pm.unroute('**/api/kma-weather*');
    await pm.route('**/api/kma-weather*', (route) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(mFuture) }));
    await pm.click('#kwRefresh');
    await pm.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
    await waitRegion(pm, '울산');
    const mFreshTxt = await pm.locator('.kw-fresh').innerText();
    const mCaFut = await pm.locator('.kw-ca').innerText();
    check('모바일 미래 시각 가드: 고지 배너 「관측시각 확인 불가(미래 시각)」 · 0분/최신 아님', mFreshTxt.includes('관측시각 확인 불가(미래 시각)') && !mFreshTxt.includes('최신') && !mFreshTxt.includes('경과 0분'), mFreshTxt.replace(/\n/g, ' | ').slice(0, 150));
    check('모바일 미래 시각 CA 가드: "현재 바람은" 없음 · 13:00 마지막 관측 · 미래 문구 · 현장 확인 경고', !mCaFut.includes('현재 바람은') && mCaFut.includes('13:00 KST') && mCaFut.includes('관측시각 확인 불가(미래 시각)') && mCaFut.includes('현장 풍향계·연기 흐름을 직접 확인하세요'), mCaFut.slice(0, 140));
    await pm.unroute('**/api/kma-weather*');
    await pm.click('#kwRefresh');
    await pm.waitForFunction(() => window.HKMA && !window.HKMA.getState().loading, null, { timeout: 15000 });
    await waitRegion(pm, '울산');
  }

  /* 모바일 과거 이력 조회(7일 · 1회 호출) — 스텁 전용 */
  if (!LIVE) {
  await pm.click('#kwModeHist');
  await pm.waitForTimeout(100);
  check('모바일 「과거 장기 이력」 탭 전환 → 과거 이력 표시 · 실시간·예보 패널 숨김', (await pm.locator('#kwModeHist').getAttribute('aria-selected')) === 'true' && await pm.locator('#kwHistory').isVisible() && !(await pm.locator('#kwNowPane').isVisible()));
  await pm.evaluate(() => { window.__HKMA_CHUNK_GAP_MS = 0; });
  historyDelayMs = 0;
  await pm.click('[data-kw-hist-preset="7d"]');
  await pm.waitForTimeout(80);
  check('모바일 과거 이력 영역·프리셋 8종·관측소 안내(울산 152)', await pm.locator('#kwHistory').isVisible() && (await pm.locator('[data-kw-hist-preset]').count()) === 8 && (await pm.locator('#kwHistStation').innerText()).includes('울산(152)'), await pm.locator('#kwHistStation').innerText());
  await pm.click('#kwHistRun');
  await pm.waitForFunction(() => { const s = window.HKMA.getHistoryState(); return !s.loading && s.rowsCount > 0; }, null, { timeout: 20000 });
  ov = await pm.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bodyW: document.body.scrollWidth }));
  check('모바일 7일 이력 결과: 가로 넘침 0 · 요약 카드 12개', ov.sw <= ov.iw + 1 && ov.bodyW <= ov.iw + 1 && (await pm.locator('.kw-hm').count()) === 12, JSON.stringify(ov));
  const mHistCss = await pm.evaluate(() => {
    const hs = document.querySelector('.kw-hist-summary');
    const th = document.querySelector('.kw-ht-th');
    const row = document.querySelector('.kw-ht-row:not(.kw-ht-th)');
    return { sumCols: hs ? getComputedStyle(hs).gridTemplateColumns.split(' ').length : 0, thDisplay: th ? getComputedStyle(th).display : '', rowCols: row ? getComputedStyle(row).gridTemplateColumns.split(' ').length : 0 };
  });
  check('모바일 이력 요약 2열 · 표 카드형(헤더 숨김·2열)', mHistCss.sumCols === 2 && mHistCss.thDisplay === 'none' && mHistCss.rowCols === 2, JSON.stringify(mHistCss));
  const [dlHistM] = await Promise.all([pm.waitForEvent('download', { timeout: 20000 }), pm.click('[data-kw-hist-dl="csv"]')]);
  await dlHistM.saveAs(path.join(OUT_DIR, 'sample-history-mobile-7d.csv'));
  check('모바일 이력 CSV 다운로드(울산 · 7일)', /^기상이력_울산_\d{8}-\d{8}\.csv$/.test(dlHistM.suggestedFilename()), dlHistM.suggestedFilename());
  await pm.evaluate(() => { const el = document.querySelector('#kwHistory'); window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 158, behavior: 'instant' }); });
  await pm.waitForTimeout(200);
  await pm.screenshot({ path: path.join(OUT_DIR, 'mobile-390-history.png') });
  check('모바일 과거 이력 스크린샷 저장', fs.existsSync(path.join(OUT_DIR, 'mobile-390-history.png')) && fs.statSync(path.join(OUT_DIR, 'mobile-390-history.png')).size > 10000);
  }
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
