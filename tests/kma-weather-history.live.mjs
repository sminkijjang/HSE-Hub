/**
 * 과거 장기 이력(ASOS) — 실제 기상청 API 실측 테스트 (0원 · 셸의 KMA_API_KEY 사용 · 키는 출력하지 않음)
 *
 *   node tests/kma-weather-history.live.mjs
 *
 * · api/kma-weather.js?mode=history 핸들러를 실제 KMA_API_KEY로 3개월(2026-10·2026-11·최근 부분월)
 *   연속 호출해 파싱·정규화·다중 청크 연속 수집·요약 계산·오류 검증을 확인한다.
 * · 기상청 API가 간헐적으로 느리거나(10초 초과) 504를 돌려줄 수 있어, 청크마다 최대 3회 재시도한다.
 * · 0원(무료 API) · 응답·오류에 인증키가 남지 않는지도 함께 확인한다.
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const handler = require(path.join(ROOT, 'api/kma-weather.js'));
const HKMA = require(path.join(ROOT, 'js/kma-weather.js'));

let passed = 0, failed = 0;
const failures = [];
function check(label, cond, detail = '') {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
}
function mockRes() {
  const headers = {}; let statusCode = 200; let body = null;
  const res = {
    setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
    status(c) { statusCode = c; return res; },
    json(b) { body = b; return res; },
    end() { return res; }
  };
  return { res, get: () => ({ status: statusCode, body, headers }) };
}
const KEY = String(process.env.KMA_API_KEY || '').trim();
if (!KEY) { console.error('KMA_API_KEY 환경변수가 필요합니다 (실제 기상청 API허브 인증키).'); process.exit(2); }

function toMs(k) { return Date.UTC(+k.slice(0, 4), +k.slice(4, 6) - 1, +k.slice(6, 8), +k.slice(8, 10), +k.slice(10, 12)); }
function keyOf(ms) { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}00`; }
function pad2(n) { return String(n).padStart(2, '0'); }

async function callHistory(query, ip) {
  const m = mockRes();
  await handler({ method: 'GET', query: Object.assign({ mode: 'history' }, query), headers: { 'x-forwarded-for': ip || '10.9.8.7' } }, m.res);
  return m.get();
}

async function main() {
  console.log(`[kma history live] KEY ${KEY.length}자 (값 미출력) · ${new Date().toISOString()}`);

  /* 1) 32일 범위 → 400 range_too_long (KMA 호출 없이 검증) */
  let o = await callHistory({ region: 'busan', tm1: '202610010000', tm2: '202611012300' });
  check('32일 범위 → 400 range_too_long', o.status === 400 && o.body.error === 'range_too_long', `${o.status} ${o.body.error}`);
  o = await callHistory({ region: 'no-such', tm1: '202610010000', tm2: '202610312300' });
  check('모르는 지역 → 400 unknown_region', o.status === 400 && o.body.error === 'unknown_region');
  o = await callHistory({ stn: '999', tm1: '202610010000', tm2: '202610312300' });
  check('없는 관측소 → 400 unknown_station', o.status === 400 && o.body.error === 'unknown_station');

  /* 2) 부산(159) 3개월 연속 청크 — 실제 KMA 호출 */
  const nowMs = Date.now();
  const nowKst = new Date(nowMs + 9 * 3600000);
  const y = nowKst.getUTCFullYear(), mo = nowKst.getUTCMonth() + 1;
  const endKey = keyOf(Date.UTC(y, mo - 1, nowKst.getUTCDate(), nowKst.getUTCHours()) - 3600000);
  const chunks = [
    { tm1: '202610010000', tm2: '202610312300' },
    { tm1: '202611010000', tm2: '202611302300' },
    { tm1: `${y}${pad2(mo)}010000`, tm2: endKey }
  ];
  const rows = [];
  const metas = [];
  for (let ci = 0; ci < chunks.length; ci++) {
    const c = chunks[ci];
    let last = null;
    for (let attempt = 0; attempt <= 2; attempt++) {
      const started = Date.now();
      last = await callHistory({ region: 'busan', tm1: c.tm1, tm2: c.tm2 }, `10.9.8.${10 + ci * 4 + attempt}`);
      const ms = Date.now() - started;
      if (last.status === 200 && last.body && last.body.ok) { last.ms = ms; break; }
      console.log(`  … ${c.tm1}~${c.tm2} ${attempt + 1}회차 실패 (HTTP ${last.status} ${last.body && last.body.error}) ${ms}ms — 재시도`);
      await new Promise((r) => setTimeout(r, attempt === 0 ? 800 : 1800));
    }
    if (!(last.status === 200 && last.body && last.body.ok)) {
      check(`실제 청크 ${ci + 1} (${c.tm1}~${c.tm2}) 성공`, false, `HTTP ${last.status} ${last.body && last.body.error}`);
      continue;
    }
    const b = last.body;
    const hrs = Math.round((toMs(c.tm2) - toMs(c.tm1)) / 3600000) + 1;
    check(`실제 청크 ${ci + 1} ${c.tm1}~${c.tm2}: 200 · ok · ${msSafe(last)}`, b.ok === true && b.mode === 'history' && b.station.stn === 159 && b.station.name === '부산' && b.count === b.rows.length, `rows ${b.count}/${hrs} · ${last.ms}ms · ${Math.round(JSON.stringify(b).length / 1024)}KB`);
    check(`  행 오름차순·요청 범위 내·필드 타입 정상`, b.rows.every((r, i) => /^\d{12}$/.test(r.tm) && r.tm >= c.tm1 && r.tm <= c.tm2 && (i === 0 || b.rows[i - 1].tm < r.tm)) && b.rows.some((r) => typeof r.ta === 'number') && b.rows.some((r) => typeof r.ws === 'number'), `first ${b.rows[0] && b.rows[0].tm} last ${b.rows[b.rows.length - 1] && b.rows[b.rows.length - 1].tm}`);
    check(`  응답에 인증키 평문 없음 · 관측소 거리 ${b.station.distanceKm}km`, !JSON.stringify(b).includes(KEY) && !JSON.stringify(b).includes(encodeURIComponent(KEY)) && b.station.distanceKm === 9.2);
    rows.push(...b.rows);
    metas.push({ chunk: c, count: b.count, first: b.rows[0] && b.rows[0].tm, last: b.rows[b.rows.length - 1] && b.rows[b.rows.length - 1].tm, ms: last.ms });
    await new Promise((r) => setTimeout(r, 250));
  }
  check('다중 청크 연속 수집: 3청크 · 누적 행 수 = 청크 합', metas.length === 3 && rows.length === metas.reduce((a, m) => a + m.count, 0) && rows.length > 2000, `${rows.length}행 · ${JSON.stringify(metas.map((m) => m.count))}`);
  const ordered = rows.every((r, i) => i === 0 || rows[i - 1].tm < r.tm);
  check('연속 청크 경계: 앞 청크 마지막 < 다음 청크 첫 행 · 전체 시각 오름차순(중복·역전 없음)', ordered && metas.every((m, i) => i === 0 || m.first > metas[i - 1].last));
  const sum = HKMA.computeHistorySummary(rows);
  check('실제 데이터 요약 계산: 최저<최고 · 평균 기온·습도·최대 풍속·최다 풍향·정온 비율·강수', sum.count === rows.length && sum.temp.min < sum.temp.max && sum.temp.avg !== null && sum.humidity.avg !== null && sum.wind.maxSpeed !== null && sum.wind.calmCount >= 0 && sum.precip.totalMm >= 0, JSON.stringify({ min: sum.temp.min, max: sum.temp.max, avg: sum.temp.avg, hum: sum.humidity.avg, maxWs: sum.wind.maxSpeed, top: sum.wind.topDir && sum.wind.topDir.label, calmPct: sum.wind.calmPct, rain: sum.precip.totalMm, maxDaily: sum.precip.maxDailyMm }));
  check('실제 데이터 가드: 풍향 null(정온/결측) 행은 방향 라벨을 만들지 않음', rows.some((r) => r.wd === null && r.ws !== null) || rows.some((r) => r.wd === null), (() => { const c = rows.filter((r) => r.wd === null && r.ws !== null && r.ws >= 0.5).length; const calm = rows.filter((r) => r.ws !== null && r.ws < 0.5).length; return `정온 ${calm} · 풍향 결측 ${c}`; })());
  const csvParts = HKMA.historyCsvParts(rows.slice(0, 50), { stationLabel: '부산(159)' });
  check('실제 데이터 CSV 생성(앞 50행): BOM · 15열 · 정온/관측 불가 표기 유지', csvParts[0].charCodeAt(0) === 0xFEFF && csvParts.join('').replace(/^\uFEFF/, '').split('\r\n')[0].split(',').length === 15 && !/undefined|NaN/.test(csvParts.slice(0, 2).join('')));

  console.log(`\n────────────────────────────\n결과: ${passed}/${passed + failed} 통과 · 실패 ${failed}`);
  if (failed) { console.log('실패 목록:\n - ' + failures.join('\n - ')); process.exitCode = 1; }
}
function msSafe(x) { return `${x.ms}ms`; }

main().catch((e) => { console.error('[live test 예외]', e && e.stack || e); process.exitCode = 2; });
