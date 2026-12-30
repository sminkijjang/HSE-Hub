/**
 * 기상청 실시간 기상정보(CA 대응) — 단위·API 핸들러 오프라인 테스트
 *
 *   node tests/kma-weather.test.mjs
 *
 * 대상: api/kma-weather.js · api/_ratelimit.js('kma-weather' 규칙) ·
 *       data/kmaRegions.json · js/kma-weather.js(순수 함수) · js/kma-xlsx.js
 * 외부 네트워크·실제 KMA_API_KEY 를 쓰지 않는다(fetch 스텁 + 합성 기상청 응답).
 * 여기의 키·좌표·수치는 모두 테스트용 값이다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

let passed = 0;
let failed = 0;
const failures = [];
const check = (label, cond, detail = '') => {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
};
const section = (t) => console.log('\n■ ' + t);

const handler = require(path.join(ROOT, 'api/kma-weather.js'));
const T = handler.__test;
const RL = require(path.join(ROOT, 'api/_ratelimit.js'));
const HKMA = require(path.join(ROOT, 'js/kma-weather.js'));
const HKX = require(path.join(ROOT, 'js/kma-xlsx.js'));
const REGIONS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/kmaRegions.json'), 'utf8'));

/* ------------------------------ 합성 기상청 응답 ------------------------------ */
const FAKE_KEY = 'TEST-KEY+/=not-a-real-kma-key-0000';
const BASE = { date: '20261229', time: '1100', nx: 98, ny: 76 };

function ncstJson(over = {}) {
  const b = Object.assign({}, BASE, over.base || {});
  const vals = Object.assign({ PTY: '0', REH: '40', RN1: '0', T1H: '4.2', UUU: '2.5', VEC: '263', VVV: '0.3', WSD: '2.5' }, over.vals || {});
  const items = Object.keys(vals).map((category) => ({ baseDate: b.date, baseTime: b.time, category, nx: b.nx, ny: b.ny, obsrValue: vals[category] }));
  return { response: { header: { resultCode: over.code || '00', resultMsg: over.code ? 'TEST' : 'NORMAL_SERVICE' }, body: { dataType: 'JSON', items: { item: over.noItems ? [] : items }, totalCount: items.length } } };
}

function ufcstJson(over = {}) {
  const b = Object.assign({}, BASE, over.base || {});
  const cats = ['T1H', 'REH', 'VEC', 'WSD', 'PTY', 'RN1', 'SKY', 'POP', 'LGT', 'UUU', 'VVV'];
  const times = ['1200', '1300', '1400', '1500', '1600', '1700'];
  const items = [];
  times.forEach((t, i) => {
    cats.forEach((c) => {
      let v = '0';
      if (c === 'T1H') v = String(5 + i);
      if (c === 'REH') v = String(45 + i);
      if (c === 'VEC') v = String(250 + i * 5);
      if (c === 'WSD') v = String(2 + i * 0.5);
      if (c === 'SKY') v = '1';
      if (c === 'POP') v = String(10 + i);
      items.push({ baseDate: b.date, baseTime: b.time, category: c, fcstDate: b.date, fcstTime: t, fcstValue: v, nx: b.nx, ny: b.ny });
    });
  });
  return { response: { header: { resultCode: over.code || '00', resultMsg: over.code ? 'TEST' : 'NORMAL_SERVICE' }, body: { dataType: 'JSON', items: { item: over.noItems ? [] : items }, totalCount: items.length } } };
}

function vfcstJson(over = {}) {
  const b = Object.assign({}, BASE, over.base || {});
  const steps = [
    ['20261229', '1200'], ['20261229', '1500'], ['20261229', '1800'], ['20261229', '2100'],
    ['20261230', '0000'], ['20261230', '0300'], ['20261230', '0600'], ['20261230', '0900'],
    ['20261230', '1200'], ['20261230', '1500'], ['20261230', '1800'], ['20261230', '2100'],
    ['20261231', '0000'], ['20261231', '0300'], ['20261231', '0600'], ['20261231', '0900'],
    ['20261231', '1200'], ['20261231', '1500'], ['20261231', '1800'], ['20261231', '2100'],
    ['20270101', '0000'], ['20270101', '0300'], ['20270101', '0600'], ['20270101', '0900']
  ];
  const items = [];
  steps.forEach(([d, t], i) => {
    const cats = {
      TMP: String(4 + (i % 5)), REH: String(40 + (i % 4) * 5), VEC: String((200 + i * 10) % 360), WSD: String(1 + (i % 4)),
      POP: String((i % 3) * 10), PTY: '0', PCP: '강수없음', SKY: String(i % 2 ? 3 : 1), SNO: '0', UUU: '1', VVV: '0'
    };
    Object.keys(cats).forEach((c) => items.push({ baseDate: b.date, baseTime: b.time, category: c, fcstDate: d, fcstTime: t, fcstValue: cats[c], nx: b.nx, ny: b.ny }));
  });
  [['20261229', '7.0', null], ['20261230', '9.0', '-2.0'], ['20261231', '5.0', '1.0'], ['20270101', '0.0', '-5.0']].forEach(([d, tmax, tmin]) => {
    items.push({ baseDate: b.date, baseTime: b.time, category: 'TMX', fcstDate: d, fcstTime: '1500', fcstValue: tmax, nx: b.nx, ny: b.ny });
    if (tmin !== null) items.push({ baseDate: b.date, baseTime: b.time, category: 'TMN', fcstDate: d, fcstTime: '0600', fcstValue: tmin, nx: b.nx, ny: b.ny });
  });
  return { response: { header: { resultCode: over.code || '00', resultMsg: over.code ? 'TEST' : 'NORMAL_SERVICE' }, body: { dataType: 'JSON', items: { item: over.noItems ? [] : items }, totalCount: items.length } } };
}

function mockRes() {
  const headers = {};
  let statusCode = 200;
  let body = null;
  let ended = false;
  const res = {
    setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
    status(c) { statusCode = c; return res; },
    json(b) { body = b; return res; },
    end() { ended = true; return res; }
  };
  return { res, get: () => ({ status: statusCode, body, headers, ended }) };
}
const reqOf = (query, extra = {}) => Object.assign({ method: 'GET', query: query || {}, headers: { 'x-forwarded-for': '10.1.2.3' } }, extra);

const origFetch = globalThis.fetch;
const origKey = process.env.KMA_API_KEY;
let fetchCalls = [];
function stubFetch(impl) {
  fetchCalls = [];
  globalThis.fetch = async (url, opts) => {
    fetchCalls.push(String(url));
    return impl(String(url), opts);
  };
}
const jsonResp = (obj, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => obj });

/* ============================================================================ */
section('1) 16방위 · 풍하방향 · 체감온도(기상청 산출식)');
check('0° → 북(N)', T.dir16(0).ko === '북' && T.dir16(0).en === 'N');
check('90° → 동(E)', T.dir16(90).ko === '동' && T.dir16(90).en === 'E');
check('180° → 남(S)', T.dir16(180).ko === '남');
check('270° → 서(W)', T.dir16(270).ko === '서' && T.dir16(270).en === 'W');
check('263° → 서(W)', T.dir16(263).ko === '서' && T.dir16(263).en === 'W');
check('22.5° → 북북동(NNE)', T.dir16(22.5).ko === '북북동' && T.dir16(22.5).en === 'NNE');
check('348.8° → 북(N) 경계', T.dir16(348.8).ko === '북');
check('360° → 북(N)', T.dir16(360).ko === '북');
check('null → null', T.dir16(null) === null && T.dir16(undefined) === null);
check('16방위 표 16개', T.DIRS16.length === 16);
check('풍하방향 263° → 83°', T.downwindOf(263) === 83);
check('풍하방향 0° → 180°', T.downwindOf(0) === 180);
check('풍하방향 180° → 0°', T.downwindOf(180) === 0);
check('풍하방향 350° → 170°', T.downwindOf(350) === 170);
check('null 풍하방향 → null', T.downwindOf(null) === null);

const flWinter = T.calcFeelsLike({ tempC: -5, humidityPct: 30, windSpeedMs: 3, month: 1 });
check('겨울철 체감 -5°C·3m/s → -9.5°C (공식)', flWinter.value === -9.5 && flWinter.applied === true && flWinter.season === 'winter', JSON.stringify(flWinter));
const flObs = T.calcFeelsLike({ tempC: 4.2, humidityPct: 40, windSpeedMs: 2.5, month: 12 });
check('겨울철 체감 4.2°C·2.5m/s → 1.9°C', flObs.value === 1.9 && flObs.applied === true);
check('겨울철 체감 근거 문구(기온 10°C 이하·풍속 1.3 m/s 이상)', /기온 10°C 이하/.test(flObs.basis) && /풍속 1\.3 m\/s/.test(flObs.basis));
const flWarm = T.calcFeelsLike({ tempC: 15, humidityPct: 40, windSpeedMs: 5, month: 12 });
check('겨울철 조건 밖(15°C) → 기온 그대로·미적용', flWarm.value === 15 && flWarm.applied === false);
const flCalm = T.calcFeelsLike({ tempC: 5, humidityPct: 40, windSpeedMs: 1.0, month: 12 });
check('겨울철 조건 밖(풍속 1.0m/s) → 기온 그대로·미적용', flCalm.value === 5 && flCalm.applied === false);
const flEdge = T.calcFeelsLike({ tempC: 10, humidityPct: 40, windSpeedMs: 1.3, month: 12 });
check('겨울철 경계값(10°C·1.3m/s) → 공식 적용', flEdge.applied === true);
const flSummer = T.calcFeelsLike({ tempC: 30, humidityPct: 70, windSpeedMs: 1, month: 7 });
check('여름철 체감 30°C·습도 70% → 31.3°C (Stull 습구온도 식)', flSummer.value === 31.3 && flSummer.applied === true && flSummer.season === 'summer', JSON.stringify(flSummer));
const flSummer2 = T.calcFeelsLike({ tempC: 33, humidityPct: 60, windSpeedMs: 0, month: 8 });
check('여름철 체감 33°C·습도 60% → 33.5°C', flSummer2.value === 33.5 && flSummer2.applied === true);
check('여름철 경계 9월 → 여름 식', T.calcFeelsLike({ tempC: 28, humidityPct: 60, windSpeedMs: 0, month: 9 }).season === 'summer');
check('겨울철 경계 10월 → 겨울 식', T.calcFeelsLike({ tempC: 15, humidityPct: 60, windSpeedMs: 0, month: 10 }).season === 'winter');
check('여름철 습도 없음 → 미적용', T.calcFeelsLike({ tempC: 28, humidityPct: null, windSpeedMs: 0, month: 7 }).applied === false);
check('기온 없음 → null', T.calcFeelsLike({ tempC: null, humidityPct: 50, windSpeedMs: 1, month: 1 }).value === null);

/* ============================================================================ */
section('1-b) 풍향·풍속 유효성 — 정온(무풍)·결측·이상치(-999°) 방향 오표시 방지');
check('dir16(-999) → null (이상치)', T.dir16(-999) === null);
check('dir16(361) → null (범위 밖)', T.dir16(361) === null);
check('downwindOf(-999) → null', T.downwindOf(-999) === null);
check('downwindOf(361) → null', T.downwindOf(361) === null);
check('validWindDir 0~360만 허용 · 360→0', T.validWindDir(0) === 0 && T.validWindDir(360) === 0 && T.validWindDir(-0.1) === null && T.validWindDir(400) === null && T.validWindDir(null) === null);
check('validWindSpeed 음수·결측 → null · 0 허용', T.validWindSpeed(-0.1) === null && T.validWindSpeed(null) === null && T.validWindSpeed(0) === 0);
check('CALM_SPEED_MS 0.5', T.CALM_SPEED_MS === 0.5);
[
  ['정온 0 m/s·0°', 0, 0, 'calm'],
  ['정온 0.4 m/s·263°', 263, 0.4, 'calm'],
  ['정온 0 m/s·-999°(정온 우선)', -999, 0, 'calm'],
  ['풍속 결측·263°', 263, null, 'unknown'],
  ['풍속 음수 -1·263°', 263, -1, 'unknown'],
  ['풍향 -999·2.5 m/s', -999, 2.5, 'unknown'],
  ['풍향 361·2.5 m/s', 361, 2.5, 'unknown'],
  ['경계 0.5 m/s·263° → 정상', 263, 0.5, 'ok']
].forEach(([label, deg, sp, exp]) => check('analyzeWind ' + label + ' → ' + exp, T.analyzeWind(deg, sp).state === exp));

const baseCur = { baseDate: '20261229', baseTime: '1100', observedLabel: '2026.12.29 (화) 11:00 KST', tempC: 4.2, humidityPct: 40, precipTypeCode: '0', precipType: '없음', precipAmount1h: 0, precipAmount1hText: '0 mm', uMs: null, vMs: null, _month: 12 };
const calmEn = T.enrichCurrent(Object.assign({}, baseCur, { windDirDeg: 0, windSpeedMs: 0 }));
check('정온 enrich: windState calm · 「정온(무풍)」 · 방향 필드 없음', calmEn.windState === 'calm' && calmEn.windDirLabel === '정온(무풍)' && calmEn.downwindDirLabel === '정온(무풍)' && calmEn.windDir16 === null && calmEn.windDir16En === null && calmEn.downwindDeg === null && calmEn.downwindDir16 === null && calmEn.windDirDeg === null && calmEn.windSpeedMs === 0, JSON.stringify({ st: calmEn.windState, d: calmEn.windDirLabel, dw: calmEn.downwindDirLabel }));
check('정온 enrich: 풍향/풍하 라벨에 「풍·쪽」 없음', !/풍$/.test(calmEn.windDirLabel) && !/쪽$/.test(calmEn.downwindDirLabel));
const calm263 = T.enrichCurrent(Object.assign({}, baseCur, { windDirDeg: 263, windSpeedMs: 0 }));
check('정온(풍향 263° 남아 있어도) → 서풍/동쪽 아님 · 정온(무풍)', calm263.windState === 'calm' && calm263.windDirLabel === '정온(무풍)' && calm263.downwindDirLabel === '정온(무풍)' && calm263.windDir16 === null && calm263.downwindDeg === null);
const missSp = T.enrichCurrent(Object.assign({}, baseCur, { windDirDeg: 90, windSpeedMs: null }));
check('풍속 결측 → windState unknown · 「관측 불가」 · 방향 없음', missSp.windState === 'unknown' && missSp.windDirLabel === '관측 불가' && missSp.downwindDirLabel === '관측 불가' && missSp.downwindDeg === null && missSp.windSpeedMs === null);
const negSp = T.enrichCurrent(Object.assign({}, baseCur, { windDirDeg: 180, windSpeedMs: -2 }));
check('풍속 음수 → windState unknown · 풍속 null · 「관측 불가」', negSp.windState === 'unknown' && negSp.windSpeedMs === null && negSp.windDirLabel === '관측 불가' && negSp.downwindDirLabel === '관측 불가');
const sentDir = T.enrichCurrent(Object.assign({}, baseCur, { windDirDeg: -999, windSpeedMs: 2.5 }));
check('-999°·2.5 m/s → windState unknown · 「관측 불가」 · 풍속 2.5 보존', sentDir.windState === 'unknown' && sentDir.windDirLabel === '관측 불가' && sentDir.windDirDeg === null && sentDir.downwindDirLabel === '관측 불가' && sentDir.downwindDeg === null && sentDir.windSpeedMs === 2.5);
check('이상치 라벨에 방향 명(풍/쪽) 없음', !/풍$/.test(sentDir.windDirLabel) && !/쪽$/.test(sentDir.downwindDirLabel));
check('정온/이상치 windNote 안내 포함', /정온/.test(calmEn.windNote) && /이상치|범위/.test(sentDir.windNote));
const fCalm = T.enrichForecastRow({ source: 'ultra', date: '20261229', time: '1200', tempC: 5, humidityPct: 40, windDirDeg: 0, windSpeedMs: 0 });
const fBad = T.enrichForecastRow({ source: 'village', date: '20261229', time: '1500', tempC: 5, humidityPct: 40, windDirDeg: -999, windSpeedMs: 3 });
const fMiss = T.enrichForecastRow({ source: 'village', date: '20261229', time: '1800', tempC: 5, humidityPct: 40, windDirDeg: 270, windSpeedMs: null });
check('예보 정온 → windState calm · 「정온(무풍)」 · downwind null', fCalm.windState === 'calm' && fCalm.windDirLabel === '정온(무풍)' && fCalm.downwindDirLabel === '정온(무풍)' && fCalm.downwindDeg === null);
check('예보 -999° → unknown · 「관측 불가」 · downwind null', fBad.windState === 'unknown' && fBad.windDirLabel === '관측 불가' && fBad.downwindDirLabel === '관측 불가' && fBad.downwindDeg === null);
check('예보 풍속 결측 → unknown · 「관측 불가」', fMiss.windState === 'unknown' && fMiss.windDirLabel === '관측 불가' && fMiss.downwindDeg === null);
check('정상 풍향은 기존대로 16방위·풍하 산출', T.enrichForecastRow({ source: 'ultra', date: '20261229', time: '1200', tempC: 5, humidityPct: 40, windDirDeg: 263, windSpeedMs: 2.5 }).windDirLabel === '서풍' && T.enrichForecastRow({ source: 'ultra', date: '20261229', time: '1200', tempC: 5, humidityPct: 40, windDirDeg: 263, windSpeedMs: 2.5 }).downwindDirLabel === '동쪽');

/* ============================================================================ */
section('1-c) 엄격한 수치 스키마 · 풍속 물리 유효 범위(0~100 m/s) — 공백·boolean·null·객체·9999 m/s 차단');
const isNaNv = (x) => typeof x === 'number' && Number.isNaN(x);
check('toStrictFiniteNumber 숫자·숫자 문자열 허용(4.2 · " -2.5 " · "1e2")', T.toStrictFiniteNumber(4.2) === 4.2 && T.toStrictFiniteNumber(' -2.5 ') === -2.5 && T.toStrictFiniteNumber('1e2') === 100);
check('toStrictFiniteNumber 빈·공백 문자열 → NaN', isNaNv(T.toStrictFiniteNumber('')) && isNaNv(T.toStrictFiniteNumber('   ')) && isNaNv(T.toStrictFiniteNumber('\t\n')));
check('toStrictFiniteNumber boolean(true/false) → NaN', isNaNv(T.toStrictFiniteNumber(true)) && isNaNv(T.toStrictFiniteNumber(false)));
check('toStrictFiniteNumber null·undefined → NaN', isNaNv(T.toStrictFiniteNumber(null)) && isNaNv(T.toStrictFiniteNumber(undefined)));
check('toStrictFiniteNumber 객체·배열 → NaN', isNaNv(T.toStrictFiniteNumber({})) && isNaNv(T.toStrictFiniteNumber({ value: 1 })) && isNaNv(T.toStrictFiniteNumber([])) && isNaNv(T.toStrictFiniteNumber([5])));
check('toStrictFiniteNumber 잘못된 문자열·NaN·Infinity → NaN', isNaNv(T.toStrictFiniteNumber('abc')) && isNaNv(T.toStrictFiniteNumber('12abc')) && isNaNv(T.toStrictFiniteNumber('0x10')) && isNaNv(T.toStrictFiniteNumber('NaN')) && isNaNv(T.toStrictFiniteNumber('Infinity')) && isNaNv(T.toStrictFiniteNumber(NaN)) && isNaNv(T.toStrictFiniteNumber(Infinity)));
check('strictOrNull 무효 → null · 유효 → 숫자', T.strictOrNull('   ') === null && T.strictOrNull(true) === null && T.strictOrNull(null) === null && T.strictOrNull({}) === null && T.strictOrNull('2.5') === 2.5);

check('validWindDir 공백·boolean·null·undefined·객체·배열 → null', T.validWindDir('   ') === null && T.validWindDir(true) === null && T.validWindDir(false) === null && T.validWindDir(null) === null && T.validWindDir(undefined) === null && T.validWindDir({}) === null && T.validWindDir([]) === null);
check('validWindSpeed 공백·boolean·null·undefined·객체·배열 → null', T.validWindSpeed('   ') === null && T.validWindSpeed(true) === null && T.validWindSpeed(false) === null && T.validWindSpeed(null) === null && T.validWindSpeed(undefined) === null && T.validWindSpeed({}) === null && T.validWindSpeed([2]) === null);
check('MAX_WIND_SPEED_MS 100 · 경계 0·100 허용 · 100.1·-0.1·9999 → null', T.MAX_WIND_SPEED_MS === 100 && T.validWindSpeed(0) === 0 && T.validWindSpeed(100) === 100 && T.validWindSpeed(100.1) === null && T.validWindSpeed(-0.1) === null && T.validWindSpeed(9999) === null);
[
  ['공백 풍향("   ")·2.5 m/s', '   ', 2.5, 'unknown'],
  ['boolean 풍향(true)·2.5 m/s', true, 2.5, 'unknown'],
  ['boolean 풍향(false)·2.5 m/s', false, 2.5, 'unknown'],
  ['객체 풍향({})·2.5 m/s', {}, 2.5, 'unknown'],
  ['배열 풍향([1])·2.5 m/s', [1], 2.5, 'unknown'],
  ['공백 풍속("   ")·263°', 263, '   ', 'unknown'],
  ['boolean 풍속(true)·263°', 263, true, 'unknown'],
  ['boolean 풍속(false)·263°', 263, false, 'unknown'],
  ['null 풍속·263°', 263, null, 'unknown'],
  ['undefined 풍속·263°', 263, undefined, 'unknown'],
  ['객체 풍속({})·263°', 263, {}, 'unknown'],
  ['비현실 풍속 9999 m/s·263°', 263, 9999, 'unknown'],
  ['비현실 풍속 100.1 m/s·263°', 263, 100.1, 'unknown'],
  ['경계 풍속 100 m/s·263° → 정상', 263, 100, 'ok']
].forEach(([label, deg, spd, exp]) => check('analyzeWind ' + label + ' → ' + exp, T.analyzeWind(deg, spd).state === exp));
check('analyzeWind 공백 풍향 reason dir_invalid · reasoning 문구', T.analyzeWind('   ', 2.5).reason === 'dir_invalid');
check('analyzeWind 9999 m/s reason speed_invalid · windNote 물리 범위 안내', T.analyzeWind(263, 9999).reason === 'speed_invalid' && /0~100 m\/s/.test(T.windFieldsOf(T.analyzeWind(263, 9999)).windNote));
const malDirWs = T.enrichCurrent(Object.assign({}, baseCur, { windDirDeg: '   ', windSpeedMs: 2.5 }));
const malDirBool = T.enrichCurrent(Object.assign({}, baseCur, { windDirDeg: true, windSpeedMs: 2.5 }));
const malSpBool = T.enrichCurrent(Object.assign({}, baseCur, { windDirDeg: 263, windSpeedMs: true }));
const malSp9999 = T.enrichCurrent(Object.assign({}, baseCur, { windDirDeg: 263, windSpeedMs: 9999 }));
check('실황 공백 풍향 → unknown · 「관측 불가」 · 각도/방향 null', malDirWs.windState === 'unknown' && malDirWs.windDirLabel === '관측 불가' && malDirWs.windDirDeg === null && malDirWs.downwindDirLabel === '관측 불가' && malDirWs.downwindDeg === null);
check('실황 boolean 풍향 → unknown · 「관측 불가」 (0° 북풍 아님)', malDirBool.windState === 'unknown' && malDirBool.windDirLabel === '관측 불가' && !/북풍/.test(malDirBool.windDirLabel) && malDirBool.windDirDeg === null);
check('실황 boolean 풍속 → unknown · 풍속 null · 「관측 불가」 (1 m/s 아님)', malSpBool.windState === 'unknown' && malSpBool.windSpeedMs === null && malSpBool.windDirLabel === '관측 불가' && malSpBool.downwindDirLabel === '관측 불가');
check('실황 9999 m/s → unknown · 풍속 null · 「관측 불가」 · 방향 없음', malSp9999.windState === 'unknown' && malSp9999.windSpeedMs === null && malSp9999.windDirLabel === '관측 불가' && malSp9999.downwindDirLabel === '관측 불가' && malSp9999.windDirDeg === null && malSp9999.downwindDeg === null);
check('실황 9999 m/s windNote 물리 범위 안내', /0~100 m\/s/.test(malSp9999.windNote));
const fMal = T.enrichForecastRow({ source: 'ultra', date: '20261229', time: '1200', tempC: 5, humidityPct: 40, windDirDeg: '   ', windSpeedMs: 2.5 });
const fMal9999 = T.enrichForecastRow({ source: 'village', date: '20261229', time: '1500', tempC: 5, humidityPct: 40, windDirDeg: 263, windSpeedMs: '9999' });
check('예보 공백 풍향 → unknown · 「관측 불가」', fMal.windState === 'unknown' && fMal.windDirLabel === '관측 불가' && fMal.downwindDeg === null);
check('예보 9999 m/s(문자열) → unknown · 풍속 null · 「관측 불가」', fMal9999.windState === 'unknown' && fMal9999.windSpeedMs === null && fMal9999.windDirLabel === '관측 불가' && fMal9999.downwindDirLabel === '관측 불가');
const pStrict1 = T.parseNcst(ncstJson({ vals: { VEC: '   ', WSD: '2.5', T1H: '   ', REH: true } }));
check('parseNcst 공백 VEC·T1H · boolean REH → null (0/1 아님)', pStrict1.current.windDirDeg === null && pStrict1.current.tempC === null && pStrict1.current.humidityPct === null && pStrict1.current.windSpeedMs === 2.5);
const pStrict2 = T.parseNcst(ncstJson({ vals: { VEC: true, WSD: true } }));
check('parseNcst boolean VEC·WSD → null', pStrict2.current.windDirDeg === null && pStrict2.current.windSpeedMs === null);
const pStrict3 = T.parseNcst(ncstJson({ vals: { VEC: '263', WSD: '9999' } }));
const pStrict3e = T.enrichCurrent(pStrict3.current);
check('parseNcst WSD 9999 → enrich unknown · 풍속 null', pStrict3e.windState === 'unknown' && pStrict3e.windSpeedMs === null && pStrict3e.windDirLabel === '관측 불가');
const pStrictF = T.parseUltraFcst(ufcstJson());
pStrictF.rows.forEach((r) => { if (r.time === '1200') { r.windDirDeg = true; r.windSpeedMs = 2.5; } });
const pStrictFe = T.enrichForecastRow(pStrictF.rows[0]);
check('parseUltraFcst boolean 풍향 → enrich unknown(0° 아님)', pStrictFe.windState === 'unknown' && pStrictFe.windDirDeg === null && pStrictFe.windDirLabel === '관측 불가');

/* ============================================================================ */
section('2) KST 발표시각 계산 · 시간 라벨 · 강수량 파싱');
const kst = (s) => Date.parse(s);
let b = T.computeBases(kst('2026-12-29T11:37:00+09:00'));
check('11:37 KST → 초단기실황 11:00', b.ncst.date === '20261229' && b.ncst.time === '1100', JSON.stringify(b.ncst));
check('11:37 KST → 초단기예보 11:00', b.ufcst.date === '20261229' && b.ufcst.time === '1100');
check('11:37 KST → 단기예보 11:00', b.vfcst.date === '20261229' && b.vfcst.time === '1100');
b = T.computeBases(kst('2026-12-29T11:05:00+09:00'));
check('11:05 KST → 초단기 10:00', b.ncst.time === '1000');
check('11:05 KST → 단기예보 08:00 (제공 10분 후)', b.vfcst.time === '0800', JSON.stringify(b.vfcst));
b = T.computeBases(kst('2026-12-29T14:12:00+09:00'));
check('14:12 KST → 단기예보 14:00', b.vfcst.time === '1400');
b = T.computeBases(kst('2026-12-29T00:05:00+09:00'));
check('00:05 KST → 초단기 전날 23:00', b.ncst.date === '20261228' && b.ncst.time === '2300', JSON.stringify(b.ncst));
check('00:05 KST → 단기예보 전날 23:00', b.vfcst.date === '20261228' && b.vfcst.time === '2300', JSON.stringify(b.vfcst));
check('prevSlot 00:00 -1h → 전날 23:00', JSON.stringify(T.prevSlot('20261229', '0000', 1)) === JSON.stringify({ date: '20261228', time: '2300' }));
check('prevSlot 단기 02:00 -3h → 전날 23:00', JSON.stringify(T.prevSlot('20261229', '0200', 3)) === JSON.stringify({ date: '20261228', time: '2300' }));
check('prevSlot 단기 11:00 -3h → 08:00', JSON.stringify(T.prevSlot('20261229', '1100', 3)) === JSON.stringify({ date: '20261229', time: '0800' }));

check('요일 20261229 → 화', T.weekdayKo('20261229') === '화');
check('요일 20270101 → 금', T.weekdayKo('20270101') === '금');
check('시간 라벨', T.dateTimeLabelOf('20261229', '1100') === '2026.12.29 (화) 11:00', T.dateTimeLabelOf('20261229', '1100'));

check('강수량 0 → "0 mm"/0', T.rainAmount('0').mm === 0 && T.rainAmount('0').text === '0 mm');
check('강수량 강수없음 → "없음"/0', T.rainAmount('강수없음').mm === 0 && T.rainAmount('강수없음').text === '없음');
check('강수량 1.5 → "1.5 mm"/1.5', T.rainAmount('1.5').mm === 1.5 && T.rainAmount('1.5').text === '1.5 mm');
check('강수량 "1mm 미만" 문구 유지', T.rainAmount('1mm 미만').text === '1mm 미만');
check('toNum "-2.5" → -2.5', T.toNum('-2.5') === -2.5 && T.toNum('') === null && T.toNum(null) === null);

/* 신선도(freshness) 순수 함수 — 3시간(180분) 이상 경과 시 주의 */
const F_NOW = Date.parse('2026-12-29T14:30:00+09:00');
check('STALE_THRESHOLD_MIN 180 · formatAgeMinutes(17)=17분 · 185=3시간 5분 · null=확인 불가', T.STALE_THRESHOLD_MIN === 180 && T.formatAgeMinutes(17) === '17분' && T.formatAgeMinutes(185) === '3시간 5분' && T.formatAgeMinutes(null) === '확인 불가' && T.formatAgeMinutes(120) === '2시간');
check('ageMinutesOf 20261229 1100 @ 14:30 KST → 210분', T.ageMinutesOf('20261229', '1100', F_NOW) === 210);
check('ageMinutesOf 잘못된 날짜 → null', T.ageMinutesOf('20261340', '1100', F_NOW) === null && T.ageMinutesOf('', '', F_NOW) === null);
const frFresh = T.freshnessEntry('ncst', { date: '20261229', time: '1200' }, F_NOW);
const frEdge = T.freshnessEntry('ncst', { date: '20261229', time: '1130' }, F_NOW);
const frStale = T.freshnessEntry('ncst', { date: '20261229', time: '1100' }, F_NOW);
const frUnknown = T.freshnessEntry('ncst', null, F_NOW);
check('freshnessEntry 2.5시간 경과(150분) → fresh · stale false', frFresh.ageMin === 150 && frFresh.status === 'fresh' && frFresh.stale === false && /기상청 초단기실황/.test(frFresh.source), JSON.stringify(frFresh));
check('freshnessEntry 경계 180분 → stale(3시간 이상)', frEdge.ageMin === 180 && frEdge.status === 'stale' && frEdge.stale === true);
check('freshnessEntry 3.5시간 경과(210분) → stale · ageText 3시간 30분', frStale.ageMin === 210 && frStale.status === 'stale' && frStale.ageText === '3시간 30분' && frStale.label === '2026.12.29 (화) 11:00 KST');
check('freshnessEntry 기준시각 없음 → unknown · stale true', frUnknown.status === 'unknown' && frUnknown.stale === true && frUnknown.ageMin === null);
const frBuildStale = T.buildFreshness({ observed: { date: '20261229', time: '1000' }, ultra: { date: '20261229', time: '1000' }, village: { date: '20261229', time: '1400' } }, F_NOW);
check('buildFreshness 실황 4.5시간 경과 → stale · message 3시간 이상 경과', frBuildStale.stale === true && frBuildStale.status === 'stale' && /3시간 이상 경과/.test(frBuildStale.message), frBuildStale.message);
check('buildFreshness 예보 발표시각 출처·경과·주의(초단기·단기)', frBuildStale.ultra.source === T.DATA_SOURCES.ufcst && frBuildStale.village.source === T.DATA_SOURCES.vfcst && frBuildStale.ultra.status === 'stale' && frBuildStale.village.status === 'fresh' && frBuildStale.forecastWarnings.length === 1 && /초단기예보/.test(frBuildStale.forecastWarnings[0]));
check('buildFreshness 불확실성 문구 고정', frBuildStale.uncertainty === T.UNCERTAINTY_NOTE && /기상청 관측소\/격자 기준/.test(T.UNCERTAINTY_NOTE) && /현장 풍향계 확인 필요/.test(T.UNCERTAINTY_NOTE));
const frBuildFresh = T.buildFreshness({ observed: { date: '20261229', time: '1400' }, ultra: { date: '20261229', time: '1400' }, village: { date: '20261229', time: '1400' } }, F_NOW);
check('buildFreshness 30분 경과 → fresh · stale false · message 빈 문자열', frBuildFresh.stale === false && frBuildFresh.status === 'fresh' && frBuildFresh.message === '' && frBuildFresh.forecastStale === false);

/* 미래 관측·발표 시각(ageMin < 0) — 0분/fresh 로 분류하지 않고 unknown(미래)·stale:true 로 처리 */
check('FUTURE_OBS_TEXT 상수 = "관측시각 확인 불가(미래 시각)"', T.FUTURE_OBS_TEXT === '관측시각 확인 불가(미래 시각)');
check('formatAgeMinutes(-30) → 관측시각 확인 불가(미래 시각) (0분 아님)', T.formatAgeMinutes(-30) === T.FUTURE_OBS_TEXT && T.formatAgeMinutes(0) === '0분' && T.formatAgeMinutes(-1) === T.FUTURE_OBS_TEXT);
const frFutureEntry = T.freshnessEntry('ncst', { date: '20261229', time: '1500' }, F_NOW);   /* 14:30 → -30분 */
check('freshnessEntry 미래(15:00 @ 14:30): ageMin -30 · status unknown · future true · stale true · ageText 미래 문구', frFutureEntry.ageMin === -30 && frFutureEntry.status === 'unknown' && frFutureEntry.future === true && frFutureEntry.stale === true && frFutureEntry.ageText === T.FUTURE_OBS_TEXT, JSON.stringify(frFutureEntry));
const frFutureBuild = T.buildFreshness({ observed: { date: '20261229', time: '1500' }, ultra: { date: '20261229', time: '1500' }, village: null }, F_NOW);
check('buildFreshness 미래 실황: status unknown · future true · stale true · message에 「관측시각 확인 불가(미래 시각)」 · 0분 없음', frFutureBuild.status === 'unknown' && frFutureBuild.observed.future === true && frFutureBuild.stale === true && frFutureBuild.message.includes(T.FUTURE_OBS_TEXT) && !/0분/.test(frFutureBuild.message) && /15:00/.test(frFutureBuild.message), frFutureBuild.message);
check('buildFreshness 미래 예보·누락 예보 → forecastWarnings 2건(미래 명시 · 누락 명시)', frFutureBuild.forecastStale === true && frFutureBuild.forecastWarnings.length === 2 && /초단기예보/.test(frFutureBuild.forecastWarnings[0]) && frFutureBuild.forecastWarnings[0].includes(T.FUTURE_OBS_TEXT) && /미래/.test(frFutureBuild.forecastWarnings[0]) && /단기예보/.test(frFutureBuild.forecastWarnings[1]) && /누락/.test(frFutureBuild.forecastWarnings[1]), frFutureBuild.forecastWarnings.join(' | '));
const frMissing = T.buildFreshness({ observed: { date: '20261229', time: '1400' }, ultra: null, village: null }, F_NOW);
check('buildFreshness 예보 발표시각 누락 → forecastWarnings에 누락 명시(초단기·단기)', frMissing.status === 'fresh' && frMissing.forecastStale === true && frMissing.forecastWarnings.length === 2 && frMissing.forecastWarnings.every((w) => /누락/.test(w)));

/* ============================================================================ */
section('3) 기상청 응답 파싱 (실황 · 초단기예보 · 단기예보)');
const pN = T.parseNcst(ncstJson());
check('실황 resultCode 00 파싱', pN.ok === true && pN.current.tempC === 4.2 && pN.current.humidityPct === 40);
check('실황 풍향 263° · 풍속 2.5', pN.current.windDirDeg === 263 && pN.current.windSpeedMs === 2.5);
check('실황 강수형태 0 → 없음', pN.current.precipType === '없음' && pN.current.precipTypeCode === '0');
const pN2 = T.parseNcst(ncstJson({ code: '03', noItems: true }));
check('실황 resultCode 03 → ok:false', pN2.ok === false && pN2.code === '03');
const pN3 = T.parseNcst(ncstJson({ noItems: true }));
check('실황 자료 0건 → ok:false', pN3.ok === false);

const en = T.enrichCurrent(pN.current);
check('실황 enrich: 서풍 · 동쪽 풍하 · 체감 1.9', en.windDirLabel === '서풍' && en.windDir16En === 'W' && en.downwindDir16 === '동' && en.downwindDirLabel === '동쪽' && en.downwindDeg === 83 && en.feelsLikeC === 1.9);
check('실황 enrich: 관측 시각 라벨', en.observedLabel === '2026.12.29 (화) 11:00 KST', en.observedLabel);
check('실황 enrich: _month 임시필드 제거', !('_month' in en));

const pU = T.parseUltraFcst(ufcstJson());
check('초단기예보 6시간 파싱', pU.ok === true && pU.rows.length === 6 && pU.rows[0].time === '1200' && pU.rows[5].time === '1700');
check('초단기예보 값(기온 5 · 습도 45 · 풍향 250 · 풍속 2)', pU.rows[0].tempC === 5 && pU.rows[0].humidityPct === 45 && pU.rows[0].windDirDeg === 250 && pU.rows[0].windSpeedMs === 2);
check('초단기예보 하늘 맑음 · 강수확률 10', pU.rows[0].sky === '맑음' && pU.rows[0].precipProbPct === 10);

const pV = T.parseVillageFcst(vfcstJson());
check('단기예보 시간행 24개', pV.ok === true && pV.rows.length === 24, String(pV.rows.length));
check('단기예보 시간행에 TMX/TMN 미포함', pV.rows.every((r) => r.tempC !== null));
check('단기예보 일별 4일(최고/최저)', pV.daily.length === 4 && pV.daily[1].tminC === -2 && pV.daily[1].tmaxC === 9 && pV.daily[0].tminC === null && pV.daily[0].tmaxC === 7, JSON.stringify(pV.daily));
check('단기예보 일별 라벨', pV.daily[1].dateLabel === '2026.12.30' && pV.daily[1].weekday === '수');

const merged = T.buildForecast(pU.rows, pV.rows, 24);
check('합친 예보 24행 제한', merged.length === 24, String(merged.length));
check('합친 예보 첫 행은 초단기(12:00)', merged[0].source === 'ultra' && merged[0].timeLabel === '2026.12.29 (화) 12:00');
check('초단기 6행 뒤 단기행(18:00)부터', merged[5].source === 'ultra' && merged[6].source === 'village' && merged[6].time === '1800', JSON.stringify({ s: merged[6].source, t: merged[6].time }));
const keys = merged.map((r) => r.date + r.time);
check('합친 예보 시각 중복 없음·오름차순', new Set(keys).size === keys.length && keys.every((k, i) => i === 0 || keys[i - 1] < k));
const lastV = merged[merged.length - 1];
check('합친 예보 마지막 행 풍향·풍하·체감 필드', typeof lastV.windDir16 === 'string' && typeof lastV.downwindDirLabel === 'string' && typeof lastV.feelsLikeC === 'number');
const onlyVillage = T.buildForecast([], pV.rows, 5);
check('초단기 없이 단기만 → 5행', onlyVillage.length === 5 && onlyVillage[0].source === 'village');

/* ============================================================================ */
section('4) 지역 목록(kmaRegions.json) · 격자 검증');
check('지역 286곳 (시·도 대표 + 전국 시·군·구·일반구 + 주요 산단 18)', REGIONS.regions.length === 286, String(REGIONS.regions.length));
check('지역 id 중복 0', new Set(REGIONS.regions.map((r) => r.id)).size === REGIONS.regions.length);
check('지역 이름 중복 0', new Set(REGIONS.regions.map((r) => r.name)).size === REGIONS.regions.length);
check('모든 격자 nx 1~149 · ny 1~253', REGIONS.regions.every((r) => Number.isInteger(r.nx) && Number.isInteger(r.ny) && r.nx >= 1 && r.nx <= 149 && r.ny >= 1 && r.ny <= 253));

/* 기상청 격자 변환식(Lambert 정각원추도법) — 공식 dfs_xy_conv 를 그대로 구현해 전 지역을 대조한다. */
function kmaGrid(lat, lon) {
  const RE = 6371.00877, GRID = 5.0, SLAT1 = 30.0, SLAT2 = 60.0, OLON = 126.0, OLAT = 38.0, XO = 43, YO = 136;
  const DEGRAD = Math.PI / 180.0;
  const re = RE / GRID;
  const slat1 = SLAT1 * DEGRAD, slat2 = SLAT2 * DEGRAD, olon = OLON * DEGRAD, olat = OLAT * DEGRAD;
  let sn = Math.tan(Math.PI * 0.25 + slat2 * 0.5) / Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(sn);
  let sf = Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sf = Math.pow(sf, sn) * Math.cos(slat1) / sn;
  let ro = Math.tan(Math.PI * 0.25 + olat * 0.5);
  ro = re * sf / Math.pow(ro, sn);
  const ra = re * sf / Math.pow(Math.tan(Math.PI * 0.25 + (lat * DEGRAD) * 0.5), sn);
  let theta = lon * DEGRAD - olon;
  if (theta > Math.PI) theta -= 2 * Math.PI;
  if (theta < -Math.PI) theta += 2 * Math.PI;
  theta *= sn;
  return [Math.floor(ra * Math.sin(theta) + XO + 0.5), Math.floor(ro - ra * Math.cos(theta) + YO + 0.5)];
}
check('전 지역 286곳 격자 = 기상청 변환식(lat·lon) 결과', REGIONS.regions.every((r) => { const g = kmaGrid(r.lat, r.lon); return g[0] === r.nx && g[1] === r.ny; }));
check('기준점 대조: 서울시청 60,127 · 부산시청 98,76', JSON.stringify(kmaGrid(37.5665, 126.978)) === '[60,127]' && JSON.stringify(kmaGrid(35.1796, 129.0756)) === '[98,76]');
const byName = (n) => REGIONS.regions.find((r) => r.name === n);
const required = [
  '서울 강남구', '서울 종로구', '부산 강서구', '부산 사하구', '부산 기장군',
  '울산 남구', '울산 울주군', '울산 온산산단', '울산 미포산단',
  '여수국가산단', '대산 석유화학단지(서산)', '부산 녹산산단', '대구 군위군', '인천 미추홀구',
  '수원시 장안구', '창원시 마산회원구', '안양', '고양', '안산시 단원구',
  '안산 반월국가산단', '부산 신평·장림산단', '영암 대불국가산단', '동해 북평국가산단'
];
const missingReq = required.filter((n) => !byName(n));
check('요구 상세 거점 23곳 모두 포함(구·군·일반구·산단)', missingReq.length === 0, missingReq.join(', '));
check('산단 구분 18곳 · 모두 category:sandan', REGIONS.regions.filter((r) => r.category === 'sandan').length === 18 && REGIONS.regions.filter((r) => r.category === 'sandan').every((r) => r.sido && r.nx && r.ny));
const sidosInData = new Set(REGIONS.regions.map((r) => r.sido));
check('17개 시·도 모두 지역 보유', ['서울특별시', '부산광역시', '울산광역시', '인천광역시', '대구광역시', '대전광역시', '광주광역시', '세종특별자치시', '경기도', '강원특별자치도', '충청북도', '충청남도', '전북특별자치도', '전라남도', '경상북도', '경상남도', '제주특별자치도'].every((s) => sidosInData.has(s)));
check('서울 26곳(대표+25개 구) · 부산 19곳(대표+16개 구·군+2개 산단)', REGIONS.regions.filter((r) => r.sido === '서울특별시').length === 26 && REGIONS.regions.filter((r) => r.sido === '부산광역시').length === 19);
check('울산 8곳(대표+5개 구·군+2개 산단)', REGIONS.regions.filter((r) => r.sido === '울산광역시').length === 8);
check('울산 남구 102,84 · 울산 울주군 98,84(변환식)', byName('울산 남구').nx === 102 && byName('울산 남구').ny === 84 && byName('울산 울주군').nx === 98 && byName('울산 울주군').ny === 84);
check('부산 강서구 95,75 · 부산 사하구 96,74', byName('부산 강서구').nx === 95 && byName('부산 강서구').ny === 75 && byName('부산 사하구').nx === 96 && byName('부산 사하구').ny === 74);
check('대구 군위군(대구 편입) 90,97 · 인천 미추홀구 54,124', byName('대구 군위군').sido === '대구광역시' && byName('대구 군위군').nx === 90 && byName('대구 군위군').ny === 97 && byName('인천 미추홀구').nx === 54 && byName('인천 미추홀구').ny === 124);
check('빠른 선택 지역 14곳 모두 존재', REGIONS.quick.length === 14 && REGIONS.quick.every((id) => REGIONS.regions.some((r) => r.id === id)));
const rSeoul = REGIONS.regions.find((r) => r.id === 'seoul');
const rBusan = REGIONS.regions.find((r) => r.id === 'busan');
const rUlsan = REGIONS.regions.find((r) => r.id === 'ulsan');
const rYeosu = REGIONS.regions.find((r) => r.id === 'yeosu');
const rDaesan = REGIONS.regions.find((r) => r.id === 'daesan');
const rGumi = REGIONS.regions.find((r) => r.id === 'gumi');
const rPohang = REGIONS.regions.find((r) => r.id === 'pohang');
const rChangwon = REGIONS.regions.find((r) => r.id === 'changwon');
const rPyeongtaek = REGIONS.regions.find((r) => r.id === 'pyeongtaek');
const rCheongju = REGIONS.regions.find((r) => r.id === 'cheongju');
check('서울 격자 60,127 (공식 변환식)', rSeoul.nx === 60 && rSeoul.ny === 127);
check('부산 격자 98,76 (공식 변환식)', rBusan.nx === 98 && rBusan.ny === 76);
check('울산 102,84 · 여수 73,66', rUlsan.nx === 102 && rUlsan.ny === 84 && rYeosu.nx === 73 && rYeosu.ny === 66);
check('주요 산단(대산·구미·포항·창원·평택·청주)', rDaesan.nx === 49 && rDaesan.ny === 113 && !!rGumi && !!rPohang && rChangwon.nx === 91 && rChangwon.ny === 77 && rPyeongtaek.nx === 62 && rPyeongtaek.ny === 114 && rCheongju.nx === 69 && rCheongju.ny === 107);

const rg1 = T.resolveRegion({ region: 'busan' });
check('resolveRegion region=busan → 98,76', rg1.ok && rg1.region.name === '부산' && rg1.region.nx === 98 && rg1.region.ny === 76);
const rg2 = T.resolveRegion({ region: 'no-such' });
check('resolveRegion 모르는 지역 → 400', !rg2.ok && rg2.status === 400 && rg2.error === 'unknown_region');
const rg3 = T.resolveRegion({ nx: '60', ny: '127' });
check('resolveRegion nx/ny → 등록 지역(서울) 이름', rg3.ok && rg3.region.name === '서울' && rg3.region.nx === 60);
const rg4 = T.resolveRegion({ nx: '200', ny: '10' });
check('resolveRegion 격자 범위 밖 → 400 invalid_grid', !rg4.ok && rg4.error === 'invalid_grid');
const rg5 = T.resolveRegion({});
check('resolveRegion 지역 없음 → 400 missing_region', !rg5.ok && rg5.error === 'missing_region');
const rg6 = T.resolveRegion({ nx: '10', ny: '10' });
check('resolveRegion 미등록 격자 → custom 이름', rg6.ok && rg6.region.id === null && rg6.region.name === '격자 10,10');

/* ============================================================================ */
section('5) API 핸들러 — 미설정 · 오류 · 성공(스텁 fetch)');
RL.resetAll();
try {
  delete process.env.KMA_API_KEY;
  stubFetch(async () => { throw new Error('should not be called'); });
  let m = mockRes();
  await handler(reqOf({ region: 'busan' }), m.res);
  let o = m.get();
  check('KMA_API_KEY 미설정 → 200 · ok:false · configured:false', o.status === 200 && o.body.ok === false && o.body.configured === false && o.body.error === 'not_configured', JSON.stringify(o.body).slice(0, 140));
  check('미설정 응답에 안내 문구 KMA_API_KEY', /KMA_API_KEY/.test(o.body.message || ''));
  check('미설정 시 기상청 호출 0회', fetchCalls.length === 0);
  check('미설정 응답 no-store', /no-store/.test(o.headers['cache-control'] || ''));

  process.env.KMA_API_KEY = FAKE_KEY;
  RL.resetAll();
  m = mockRes();
  await handler(reqOf({ region: 'no-such' }), m.res);
  o = m.get();
  check('모르는 지역 → 400 unknown_region · 호출 0', o.status === 400 && o.body.error === 'unknown_region' && fetchCalls.length === 0);

  m = mockRes();
  await handler(reqOf({}, { method: 'POST' }), m.res);
  o = m.get();
  check('POST → 405', o.status === 405 && o.body.error === 'method_not_allowed');

  m = mockRes();
  await handler(reqOf({}, { method: 'OPTIONS' }), m.res);
  o = m.get();
  check('OPTIONS → 204', o.status === 204 && o.ended === true);

  // 성공 경로
  RL.resetAll();
  stubFetch(async (url) => {
    const u = new URL(url);
    if (u.searchParams.get('authKey') !== FAKE_KEY) return jsonResp({ response: { header: { resultCode: '30', resultMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR' }, body: {} } });
    if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson());
    if (url.includes('getUltraSrtFcst')) return jsonResp(ufcstJson());
    if (url.includes('getVilageFcst')) return jsonResp(vfcstJson());
    return jsonResp({}, 404);
  });
  m = mockRes();
  await handler(reqOf({ region: 'busan' }), m.res);
  o = m.get();
  const bodyStr = JSON.stringify(o.body);
  check('성공 200 · ok:true · configured:true', o.status === 200 && o.body.ok === true && o.body.configured === true);
  check('지역 정보(부산 98,76 · 부산광역시)', o.body.region.name === '부산' && o.body.region.sido === '부산광역시' && o.body.region.nx === 98 && o.body.region.ny === 76);
  check('실황 기온 4.2 · 습도 40 · 풍속 2.5 · 풍향 263', o.body.current.tempC === 4.2 && o.body.current.humidityPct === 40 && o.body.current.windSpeedMs === 2.5 && o.body.current.windDirDeg === 263);
  check('실황 풍향 서풍 · 풍하 동쪽(83°)', o.body.current.windDirLabel === '서풍' && o.body.current.downwindDirLabel === '동쪽' && o.body.current.downwindDeg === 83);
  check('실황 체감온도 1.9°C 적용', o.body.current.feelsLikeC === 1.9 && o.body.current.feelsLikeApplied === true);
  check('실황 강수 없음 · 0 mm', o.body.current.precipType === '없음' && o.body.current.precipAmount1hText === '0 mm' && o.body.current.precipAmount1h === 0);
  check('관측 시각 라벨', o.body.observedAt.label === '2026.12.29 (화) 11:00 KST', o.body.observedAt.label);
  check('예보 24행 · 초단기+단기 혼합', o.body.forecast.length === 24 && o.body.forecast[0].source === 'ultra' && o.body.forecast.some((f) => f.source === 'village'));
  check('forecastAll 28행 · 24행 제한 없이 전체 유효 예보', Array.isArray(o.body.forecastAll) && o.body.forecastAll.length === 28, String(o.body.forecastAll && o.body.forecastAll.length));
  check('forecast === forecastAll 앞 24행 (기존 호환)', JSON.stringify(o.body.forecast) === JSON.stringify(o.body.forecastAll.slice(0, 24)));
  const fa = o.body.forecastAll;
  check('forecastAll 오름차순·시각 중복 0', fa.every((r, i) => i === 0 || (fa[i - 1].date + fa[i - 1].time) < (r.date + r.time)));
  check('forecastAll 첫 행 초단기 12:00 · 마지막 단기 2027.01.01 09:00', fa[0].source === 'ultra' && fa[0].time === '1200' && fa[fa.length - 1].source === 'village' && fa[fa.length - 1].date === '20270101' && fa[fa.length - 1].time === '0900', JSON.stringify({ f: fa[0].time, l: fa[fa.length - 1].date + fa[fa.length - 1].time }));
  check('forecastAll 행에도 풍향·풍하·체감·시각 라벨', fa.every((r) => /풍$/.test(r.windDirLabel || '') && /쪽$/.test(r.downwindDirLabel || '') && typeof r.feelsLikeC === 'number' && /^\d{4}\.\d{2}\.\d{2} \([일월화수목금토]\) \d{2}:\d{2}$/.test(r.timeLabel || '')));
  check('meta.forecastAllRows 28 · forecastRange 첫/마지막', o.body.meta.forecastAllRows === 28 && o.body.meta.forecastRows === 24 && o.body.meta.forecastRange && o.body.meta.forecastRange.first === '202612291200' && o.body.meta.forecastRange.last === '202701010900', JSON.stringify(o.body.meta.forecastRange));
  check('MAX_FORECAST_ROWS 24 · MAX_FORECAST_ALL 200', T.MAX_FORECAST_ROWS === 24 && T.MAX_FORECAST_ALL === 200);
  check('예보 행 풍향·풍하·체감·시각 라벨', /풍$/.test(o.body.forecast[0].windDirLabel) && /쪽$/.test(o.body.forecast[0].downwindDirLabel) && typeof o.body.forecast[0].feelsLikeC === 'number' && /^2026\.12\.29/.test(o.body.forecast[0].timeLabel));
  check('일별 4일 최고/최저', o.body.daily.length === 4 && o.body.daily[1].tmaxC === 9 && o.body.daily[1].tminC === -2);
  check('기상특보 미제공 안내(의존 안 함)', o.body.warnings && o.body.warnings.available === false && o.body.warnings.reason === 'not_integrated');
  check('partial 없음', Array.isArray(o.body.partial) && o.body.partial.length === 0);
  check('응답에 키 평문 없음', !bodyStr.includes(FAKE_KEY) && !bodyStr.includes(encodeURIComponent(FAKE_KEY)));
  check('Cache-Control s-maxage=300', /s-maxage=300/.test(o.headers['cache-control'] || ''));
  check('레이트리밋 헤더 X-RateLimit-Limit 60', o.headers['x-ratelimit-limit'] === '60', String(o.headers['x-ratelimit-limit']));
  check('기상청 호출 3회(실황·초단기·단기)', fetchCalls.length === 3, String(fetchCalls.length));
  const callU = fetchCalls.map((x) => new URL(x));
  const vUrl = callU.find((u) => u.pathname.includes('getVilageFcst'));
  const nUrl = callU.find((u) => u.pathname.includes('getUltraSrtNcst'));
  const expA = T.computeBases(Date.now());
  const expB = T.computeBases(Date.now());
  const baseHit = (b) => nUrl && nUrl.searchParams.get('base_date') === b.ncst.date && nUrl.searchParams.get('base_time') === b.ncst.time;
  check('URL 에 base_date·base_time·nx·ny·authKey', nUrl && (baseHit(expA) || baseHit(expB)) && nUrl.searchParams.get('nx') === '98' && nUrl.searchParams.get('ny') === '76' && nUrl.searchParams.get('authKey') === FAKE_KEY);
  check('단기예보 numOfRows=1000', vUrl && vUrl.searchParams.get('numOfRows') === '1000');

  // 실황 정온(0 m/s) → 방향 라벨·풍하 없음 · 응답 전체에서 정온(무풍) 표기
  RL.resetAll();
  stubFetch(async (url) => {
    if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson({ vals: { VEC: '0', WSD: '0' } }));
    if (url.includes('getUltraSrtFcst')) return jsonResp(ufcstJson());
    return jsonResp(vfcstJson());
  });
  m = mockRes();
  await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.10' } }), m.res);
  o = m.get();
  check('실황 정온(0 m/s) → 200 · windState calm · 「정온(무풍)」 · 방향 없음', o.status === 200 && o.body.current.windState === 'calm' && o.body.current.windDirLabel === '정온(무풍)' && o.body.current.downwindDirLabel === '정온(무풍)' && o.body.current.downwindDeg === null && o.body.current.windDir16 === null && o.body.current.windSpeedMs === 0, JSON.stringify({ st: o.body.current && o.body.current.windState, d: o.body.current && o.body.current.windDirLabel }));

  // 실황 풍향 -999° 이상치 → 관측 불가 · 풍속은 보존
  RL.resetAll();
  stubFetch(async (url) => {
    if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson({ vals: { VEC: '-999', WSD: '2.5' } }));
    if (url.includes('getUltraSrtFcst')) return jsonResp(ufcstJson());
    return jsonResp(vfcstJson());
  });
  m = mockRes();
  await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.11' } }), m.res);
  o = m.get();
  check('실황 풍향 -999° → windState unknown · 「관측 불가」 · downwindDeg null · 풍속 2.5', o.status === 200 && o.body.current.windState === 'unknown' && o.body.current.windDirLabel === '관측 불가' && o.body.current.downwindDirLabel === '관측 불가' && o.body.current.downwindDeg === null && o.body.current.windDirDeg === null && o.body.current.windSpeedMs === 2.5);

  // 예보 첫 행도 정온(0 m/s) → 같은 규칙
  RL.resetAll();
  stubFetch(async (url) => {
    if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson());
    if (url.includes('getUltraSrtFcst')) {
      const u = ufcstJson();
      u.response.body.items.item.forEach((it) => { if (it.fcstTime === '1200' && (it.category === 'WSD' || it.category === 'VEC')) it.fcstValue = '0'; });
      return jsonResp(u);
    }
    return jsonResp(vfcstJson());
  });
  m = mockRes();
  await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.12' } }), m.res);
  o = m.get();
  check('예보 첫 행 정온(0 m/s) → windState calm · 「정온(무풍)」 · downwindDeg null', o.status === 200 && o.body.forecast[0].windState === 'calm' && o.body.forecast[0].windDirLabel === '정온(무풍)' && o.body.forecast[0].downwindDirLabel === '정온(무풍)' && o.body.forecast[0].downwindDeg === null);
  check('같은 응답의 정상 예보 행은 기존대로 풍향·풍하 산출', o.body.forecast[1].windState === 'ok' && /풍$/.test(o.body.forecast[1].windDirLabel) && /쪽$/.test(o.body.forecast[1].downwindDirLabel));

  // 실황 첫 기준시각이 03(NODATA) → 이전 시간으로 되돌아가 성공
  RL.resetAll();
  let ncstCalls = 0;
  stubFetch(async (url) => {
    if (url.includes('getUltraSrtNcst')) {
      ncstCalls++;
      if (ncstCalls === 1) return jsonResp(ncstJson({ code: '03', noItems: true }));
      return jsonResp(ncstJson({ base: { date: '20261229', time: '1000' } }));
    }
    if (url.includes('getUltraSrtFcst')) return jsonResp(ufcstJson());
    return jsonResp(vfcstJson());
  });
  m = mockRes();
  await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.4' } }), m.res);
  o = m.get();
  check('실황 NODATA → 이전 기준시각(10:00)으로 재시도 성공', o.status === 200 && o.body.ok === true && o.body.observedAt.time === '1000' && ncstCalls === 2, JSON.stringify({ status: o.status, t: o.body && o.body.observedAt, ncstCalls }));

  // 인증 오류(코드 30) → 502 upstream_auth · 키 노출 없음
  RL.resetAll();
  stubFetch(async (url) => {
    if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson({ code: '30', noItems: true }));
    return url.includes('getUltraSrtFcst') ? jsonResp(ufcstJson()) : jsonResp(vfcstJson());
  });
  m = mockRes();
  await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.5' } }), m.res);
  o = m.get();
  check('기상청 인증 오류(30) → 502 upstream_auth', o.status === 502 && o.body.ok === false && o.body.error === 'upstream_auth' && /인증/.test(o.body.message || ''));
  check('오류 응답에 키 없음', !JSON.stringify(o.body).includes(FAKE_KEY));

  // HTTP 403 → upstream_auth
  RL.resetAll();
  stubFetch(async (url) => {
    if (url.includes('getUltraSrtNcst')) return jsonResp({ message: 'forbidden' }, 403);
    return url.includes('getUltraSrtFcst') ? jsonResp(ufcstJson()) : jsonResp(vfcstJson());
  });
  m = mockRes();
  await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.6' } }), m.res);
  o = m.get();
  check('기상청 HTTP 403 → 502 upstream_auth', o.status === 502 && o.body.error === 'upstream_auth');

  // 네트워크 오류 → upstream_network
  RL.resetAll();
  stubFetch(async (url) => {
    if (url.includes('getUltraSrtNcst')) throw new TypeError('fetch failed');
    return url.includes('getUltraSrtFcst') ? jsonResp(ufcstJson()) : jsonResp(vfcstJson());
  });
  m = mockRes();
  await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.7' } }), m.res);
  o = m.get();
  check('네트워크 오류 → 502 upstream_network · 주소/키 미노출', o.status === 502 && o.body.error === 'upstream_network' && !JSON.stringify(o.body).includes(FAKE_KEY) && !JSON.stringify(o.body).includes('apihub'));

  // 부분 실패 — 초단기예보만 계속 NODATA → 실황+단기로 200
  RL.resetAll();
  stubFetch(async (url) => {
    if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson());
    if (url.includes('getUltraSrtFcst')) return jsonResp(ufcstJson({ code: '03', noItems: true }));
    return jsonResp(vfcstJson());
  });
  m = mockRes();
  await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.8' } }), m.res);
  o = m.get();
  check('초단기예보 실패 → 200 · partial:[ufcst]', o.status === 200 && o.body.ok === true && o.body.partial.length === 1 && o.body.partial[0] === 'ufcst');
  check('부분 실패 시 단기예보로 예보 채움', o.body.forecast.length > 0 && o.body.forecast[0].source === 'village');
  check('부분 실패 시 실황은 정상', o.body.current.tempC === 4.2);

  // 직접 격자 조회(nx·ny)
  RL.resetAll();
  stubFetch(async (url) => {
    if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson());
    if (url.includes('getUltraSrtFcst')) return jsonResp(ufcstJson());
    return jsonResp(vfcstJson());
  });
  m = mockRes();
  await handler(reqOf({ nx: '60', ny: '127', name: '서울현장' }, { headers: { 'x-forwarded-for': '10.1.2.9' } }), m.res);
  o = m.get();
  check('nx·ny 직접 조회(60,127) → 서울(등록 지역명)', o.status === 200 && o.body.ok === true && o.body.region.nx === 60 && o.body.region.ny === 127 && o.body.region.name === '서울');

  // 엄격한 수치 스키마(핸들러): 공백 풍향·boolean·9999 m/s → 관측 불가
  RL.resetAll();
  stubFetch(async (url) => {
    if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson({ vals: { VEC: '   ', WSD: '2.5' } }));
    if (url.includes('getUltraSrtFcst')) return jsonResp(ufcstJson());
    return jsonResp(vfcstJson());
  });
  m = mockRes();
  await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.20' } }), m.res);
  o = m.get();
  check('핸들러 공백 풍향("   ") → unknown · 「관측 불가」 (0° 북풍 아님)', o.status === 200 && o.body.current.windState === 'unknown' && o.body.current.windDirLabel === '관측 불가' && o.body.current.downwindDirLabel === '관측 불가' && o.body.current.windDirDeg === null && o.body.current.downwindDeg === null, JSON.stringify({ st: o.body.current && o.body.current.windState, d: o.body.current && o.body.current.windDirLabel }));

  RL.resetAll();
  stubFetch(async (url) => {
    if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson({ vals: { VEC: true, WSD: true } }));
    if (url.includes('getUltraSrtFcst')) return jsonResp(ufcstJson());
    return jsonResp(vfcstJson());
  });
  m = mockRes();
  await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.21' } }), m.res);
  o = m.get();
  check('핸들러 boolean 풍향·풍속 → unknown · 풍속 null · 「관측 불가」', o.status === 200 && o.body.current.windState === 'unknown' && o.body.current.windSpeedMs === null && o.body.current.windDirLabel === '관측 불가' && o.body.current.downwindDirLabel === '관측 불가');

  RL.resetAll();
  stubFetch(async (url) => {
    if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson({ vals: { VEC: '263', WSD: '9999' } }));
    if (url.includes('getUltraSrtFcst')) {
      const u = ufcstJson();
      u.response.body.items.item.forEach((it) => { if (it.fcstTime === '1200' && it.category === 'WSD') it.fcstValue = '9999'; });
      return jsonResp(u);
    }
    return jsonResp(vfcstJson());
  });
  m = mockRes();
  await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.22' } }), m.res);
  o = m.get();
  check('핸들러 실황 9999 m/s → unknown · 풍속 null · 「관측 불가」', o.status === 200 && o.body.current.windState === 'unknown' && o.body.current.windSpeedMs === null && o.body.current.windDirLabel === '관측 불가' && o.body.current.downwindDirLabel === '관측 불가' && o.body.current.windDirDeg === null && o.body.current.downwindDeg === null);
  check('핸들러 예보 9999 m/s 첫 행 → unknown · 풍속 null · 「관측 불가」', o.body.forecast[0].windState === 'unknown' && o.body.forecast[0].windSpeedMs === null && o.body.forecast[0].windDirLabel === '관측 불가' && o.body.forecast[0].downwindDirLabel === '관측 불가');

  // 신선도(freshness) 핸들러 — 기준시각 고정(Date.now 스텁)
  const realDateNow = Date.now;
  try {
    Date.now = () => F_NOW;   // 2026-12-29 14:30 KST
    RL.resetAll();
    stubFetch(async (url) => {
      if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson({ base: { date: '20261229', time: '1100' } }));
      if (url.includes('getUltraSrtFcst')) return jsonResp(ufcstJson());
      return jsonResp(vfcstJson());
    });
    m = mockRes();
    await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.23' } }), m.res);
    o = m.get();
    const frS = o.body.freshness;
    check('핸들러 freshness: 실황 11:00 @ 14:30 → 경과 210분 · stale true · 주의 문구', o.status === 200 && frS && frS.observed.ageMin === 210 && frS.observed.status === 'stale' && frS.stale === true && /3시간 이상 경과/.test(frS.message), JSON.stringify({ age: frS && frS.observed.ageMin, st: frS && frS.status, msg: frS && frS.message }));
    check('핸들러 freshness: 예보 발표시각·출처(초단기·단기) 포함', frS.ultra.label === '2026.12.29 (화) 11:00 KST' && frS.village.label === '2026.12.29 (화) 11:00 KST' && /getUltraSrtFcst/.test(frS.ultra.source) && /getVilageFcst/.test(frS.village.source));
    check('핸들러 dataSources·uncertainty·meta 신선도 기준', o.body.dataSources && /getUltraSrtNcst/.test(o.body.dataSources.ncst) && o.body.uncertainty === T.UNCERTAINTY_NOTE && /현장 풍향계 확인 필요/.test(o.body.uncertainty) && o.body.meta.freshnessThresholdMin === 180);

    RL.resetAll();
    stubFetch(async (url) => {
      if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson({ base: { date: '20261229', time: '1400' } }));
      if (url.includes('getUltraSrtFcst')) return jsonResp(ufcstJson());
      return jsonResp(vfcstJson());
    });
    m = mockRes();
    await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.24' } }), m.res);
    o = m.get();
    const frF = o.body.freshness;
    check('핸들러 freshness: 실황 14:00 @ 14:30 → 경과 30분 · fresh · stale false · message 빈 문자열', o.status === 200 && frF.observed.ageMin === 30 && frF.observed.status === 'fresh' && frF.stale === false && frF.message === '');

    /* 미래 관측·발표 시각(ageMin < 0) — 핸들러가 fresh 로 분류하지 않고 future·unknown·stale true 로 내린다 */
    RL.resetAll();
    stubFetch(async (url) => {
      if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson({ base: { date: '20261229', time: '1500' } }));
      if (url.includes('getUltraSrtFcst')) return jsonResp(ufcstJson({ base: { date: '20261229', time: '1500' } }));
      return jsonResp(vfcstJson({ base: { date: '20261229', time: '1500' } }));
    });
    m = mockRes();
    await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.25' } }), m.res);
    o = m.get();
    const frFut = o.body.freshness;
    check('핸들러 freshness 미래 실황(15:00 @ 14:30): ageMin -30 · status unknown · future true · stale true · 미래 시각 문구', o.status === 200 && frFut.observed.ageMin === -30 && frFut.observed.status === 'unknown' && frFut.observed.future === true && frFut.observed.stale === true && frFut.observed.ageText === '관측시각 확인 불가(미래 시각)' && frFut.status === 'unknown' && frFut.stale === true && frFut.message.includes('관측시각 확인 불가(미래 시각)'), JSON.stringify(frFut.observed));
    check('핸들러 freshness 미래 예보 발표시각 → forecastWarnings 2건 모두 미래 문구', frFut.forecastWarnings.length === 2 && frFut.forecastWarnings.every((w) => /미래/.test(w) && w.includes('관측시각 확인 불가(미래 시각)')), frFut.forecastWarnings.join(' | '));
    check('핸들러 미래 응답에 0분/fresh 없음 · 키 미노출', !/0분/.test(JSON.stringify(frFut)) && !JSON.stringify(o.body).includes(FAKE_KEY));

    /* 예보 발표시각 누락 → forecastWarnings에 누락 명시 */
    RL.resetAll();
    stubFetch(async (url) => {
      if (url.includes('getUltraSrtNcst')) return jsonResp(ncstJson({ base: { date: '20261229', time: '1400' } }));
      if (url.includes('getUltraSrtFcst')) { const u = ufcstJson(); u.response.body.items.item.forEach((it) => { it.baseDate = ''; it.baseTime = ''; }); return jsonResp(u); }
      return jsonResp(vfcstJson());
    });
    m = mockRes();
    await handler(reqOf({ region: 'busan' }, { headers: { 'x-forwarded-for': '10.1.2.26' } }), m.res);
    o = m.get();
    const frMiss = o.body.freshness;
    check('핸들러 예보 발표시각 누락 → freshness.ultra.status unknown · forecastWarnings에 누락 표시', o.status === 200 && frMiss.ultra.status === 'unknown' && frMiss.forecastWarnings.length >= 1 && frMiss.forecastWarnings.some((w) => /초단기예보/.test(w) && /누락/.test(w)), JSON.stringify({ u: frMiss.ultra, w: frMiss.forecastWarnings }));
  } finally {
    Date.now = realDateNow;
  }

  check('RL 규칙 kma-weather 분당 60 · 일 1200', RL.RULES['kma-weather'] && RL.RULES['kma-weather'].perMin === 60 && RL.RULES['kma-weather'].perDay === 1200);
} finally {
  globalThis.fetch = origFetch;
  if (origKey === undefined) delete process.env.KMA_API_KEY; else process.env.KMA_API_KEY = origKey;
}

/* ============================================================================ */
section('6) 프론트 순수 함수 — CSV(UTF-8 BOM) · XLSX 시트 · 파일명 · 지역 검색');
/* 응답 기준시각 11:00 을 기준으로 한 검증 시각 (신선도는 이제 Date.now() 기준으로 매번 재계산한다) */
const S_NOW = Date.parse('2026-12-29T11:17:00+09:00');
const sample = {
  ok: true, region: { id: 'busan', name: '부산', sido: '부산광역시', nx: 98, ny: 76 },
  observedAt: { date: '20261229', time: '1100', label: '2026.12.29 (화) 11:00 KST' },
  baseTimes: { ncst: { date: '20261229', time: '1100' }, ufcst: { date: '20261229', time: '1100' }, vfcst: { date: '20261229', time: '1100' } },
  freshness: {
    thresholdMin: 180,
    observed: { date: '20261229', time: '1100', label: '2026.12.29 (화) 11:00 KST', ageMin: 17, ageText: '17분', stale: false, status: 'fresh', source: HKMA.DATA_SOURCES.ncst },
    ultra: { date: '20261229', time: '1100', label: '2026.12.29 (화) 11:00 KST', ageMin: 17, ageText: '17분', stale: false, status: 'fresh', source: HKMA.DATA_SOURCES.ufcst },
    village: { date: '20261229', time: '1100', label: '2026.12.29 (화) 11:00 KST', ageMin: 17, ageText: '17분', stale: false, status: 'fresh', source: HKMA.DATA_SOURCES.vfcst },
    stale: false, status: 'fresh', message: '', forecastWarnings: [], uncertainty: HKMA.UNCERTAINTY_NOTE
  },
  current: {
    tempC: 4.2, humidityPct: 40, windDirDeg: 263, windSpeedMs: 2.5, windDir16: '서', windDir16En: 'W', windDirLabel: '서풍',
    downwindDeg: 83, downwindDir16: '동', downwindDir16En: 'E', downwindDirLabel: '동쪽',
    precipType: '없음', precipAmount1h: 0, precipAmount1hText: '0 mm',
    feelsLikeC: 1.9, feelsLikeApplied: true, feelsLikeSeason: 'winter', feelsLikeBasis: '겨울철 식'
  },
  forecast: [
    { source: 'ultra', timeLabel: '2026.12.29 (화) 12:00', tempC: 5, humidityPct: 45, windDirDeg: 250, windSpeedMs: 2, windDirLabel: '서서풍', windDir16En: 'WSW', downwindDeg: 70, downwindDirLabel: '동북동쪽', precipProbPct: 10, precipType: '없음', precipAmount: '없음', sky: '맑음', feelsLikeC: 3.6, feelsLikeApplied: true },
    { source: 'village', timeLabel: '2026.12.29 (화) 15:00', tempC: 6, humidityPct: 40, windDirDeg: 0, windSpeedMs: 0.8, windDirLabel: '북풍', windDir16En: 'N', downwindDeg: 180, downwindDirLabel: '남쪽', precipProbPct: 0, precipType: '없음', precipAmount: '없음', sky: '맑음', feelsLikeC: 6, feelsLikeApplied: false }
  ],
  daily: [{ date: '20261229', dateLabel: '2026.12.29', weekday: '화', tminC: null, tmaxC: 7 }, { date: '20261230', dateLabel: '2026.12.30', weekday: '수', tminC: -2, tmaxC: 9 }]
};

const rows = HKMA.buildTableRows(sample, { nowMs: S_NOW });
check('표 헤더 27열(기존 22열 + 신선도·출처·불확실성 5열)', HKMA.TABLE_HEADER.length === 27 && rows[0].length === 27 && HKMA.FRESH_TAIL_HEADERS.join(',') === '데이터출처,예보발표시각(KST),경과(분),신선도,불확실성안내');
check('기존 열 위치 보존: 자료종류 21열 · 신선도 열 22~26열', rows[1][21] === '초단기실황' && rows[1][22] === HKMA.DATA_SOURCES.ncst && rows[1][25] === '최신' && rows[1][26] === HKMA.UNCERTAINTY_NOTE, JSON.stringify(rows[1].slice(21)));
check('실황 행: 예보발표시각 공란 · 경과분 17 · 데이터출처 초단기실황', rows[1][23] === '' && rows[1][24] === 17 && /getUltraSrtNcst/.test(rows[1][22]));
check('예보 행: 초단기/단기 출처 · 발표시각 · 경과분 · 신선도 · 불확실성', rows[2][22] === HKMA.DATA_SOURCES.ufcst && rows[2][23] === '2026.12.29 (화) 11:00 KST' && rows[2][24] === 17 && rows[2][25] === '최신' && rows[2][26] === HKMA.UNCERTAINTY_NOTE && rows[3][22] === HKMA.DATA_SOURCES.vfcst, JSON.stringify(rows[2].slice(21)));
check('표 행 = 헤더 + 실황 1 + 예보 2', rows.length === 4);
check('실황 행 필드(구분·지역·풍향·풍하·자료종류)', rows[1][0] === '실황' && rows[1][1] === '부산' && rows[1][11] === 263 && rows[1][14] === 83 && rows[1][21] === '초단기실황');
check('예보 행 자료종류(초단기/단기)', rows[2][21] === '초단기예보' && rows[3][21] === '단기예보');

const csv = HKMA.buildCsv(sample);
check('CSV 선두 UTF-8 BOM(U+FEFF)', csv.charCodeAt(0) === 0xFEFF);
check('CSV 헤더 첫 줄', csv.slice(1).split('\r\n')[0].startsWith('구분,지역,시도,격자nx,격자ny,'));
check('CSV 줄 수 = 4행 + 끝 빈 줄', csv.split('\r\n').length === 5 && csv.endsWith('\r\n'));
check('CSV 실황 값 포함', csv.includes('실황,부산,부산광역시,98,76,2026.12.29 (화) 11:00 KST'));
check('CSV 예보 2행 포함', csv.includes('예보,부산') && csv.includes('초단기예보') && csv.includes('단기예보'));
const csvQ = HKMA.buildCsv({ ok: true, region: { name: '테스트,지역', sido: '시도 "A"', nx: 1, ny: 1 }, observedAt: { label: 'x' }, current: { tempC: 1, feelsLikeC: 1, feelsLikeApplied: false, humidityPct: 1, windDirDeg: 1, windDirLabel: '북풍', windDir16En: 'N', downwindDeg: 181, downwindDirLabel: '남쪽', windSpeedMs: 1, precipType: '없음', precipAmount1hText: '0 mm' }, forecast: [], daily: [] });
check('CSV 쉼표·따옴표 이스케이프', csvQ.includes('"테스트,지역"') && csvQ.includes('"시도 ""A"""'));

const sheets = HKMA.buildXlsxSheets(sample);
check('XLSX 시트 2개(실황·예보 + 일별)', sheets.length === 2 && sheets[0].name === '실황·예보' && sheets[1].name === '일별 최고최저');
check('XLSX 첫 시트 행 = 표 행 그대로', sheets[0].rows.length === 4 && sheets[0].rows[1][1] === '부산');
check('XLSX 일별 시트(빈 최저는 공란)', sheets[1].rows.length === 3 && sheets[1].rows[1][2] === '' && sheets[1].rows[2][2] === -2 && sheets[1].rows[2][3] === 9);

check('파일명 CSV', HKMA.filenameOf(sample, 'csv') === '기상정보_부산_20261229_1100.csv', HKMA.filenameOf(sample, 'csv'));
check('파일명 XLSX', HKMA.filenameOf(sample, 'xlsx') === '기상정보_부산_20261229_1100.xlsx');
check('파일명 공백·괄호 안전 처리', HKMA.filenameOf({ region: { name: '대산 석유화학단지(서산)' }, observedAt: { date: '20261229', time: '1100' } }, 'csv') === '기상정보_대산_석유화학단지(서산)_20261229_1100.csv');

check('지역 검색 "여수" → 여수 + 여수국가산단', HKMA.filterRegions(REGIONS.regions, '여수').length >= 2 && HKMA.filterRegions(REGIONS.regions, '여수').some((r) => r.id === 'yeosu-sandan'));
check('지역 검색 "대산" → 대산 석유화학단지', HKMA.filterRegions(REGIONS.regions, '대산').some((r) => r.id === 'daesan'));
check('지역 검색 "울산" → 울산 대표·구·군·미포·온산 8곳', HKMA.filterRegions(REGIONS.regions, '울산').length === 8 && ['ulsan', 'ulsan-mipo', 'ulsan-onsan', 'ulsan-nam-gu', 'ulsan-ulju-gun'].every((id) => HKMA.filterRegions(REGIONS.regions, '울산').some((r) => r.id === id)));
check('지역 검색 "강서구" → 서울 강서구·부산 강서구', HKMA.filterRegions(REGIONS.regions, '강서구').length === 2 && HKMA.filterRegions(REGIONS.regions, '강서구').some((r) => r.name === '부산 강서구'));
check('지역 검색 "여수 산단" → 여수국가산단', HKMA.filterRegions(REGIONS.regions, '여수 산단').length === 1 && HKMA.filterRegions(REGIONS.regions, '여수 산단')[0].id === 'yeosu-sandan');
check('지역 검색 "울주군" → 울산 울주군', HKMA.filterRegions(REGIONS.regions, '울주군').some((r) => r.id === 'ulsan-ulju-gun'));
check('지역 검색 없는 말 → 0곳', HKMA.filterRegions(REGIONS.regions, '없는지역명xyz').length === 0);
check('지역 검색 빈 문자열 → 전체 286곳', HKMA.filterRegions(REGIONS.regions, '   ').length === 286);
check('풍속 km/h 변환 2.5 m/s → 9.0', HKMA.windKmh(2.5) === 9);

/* ============================================================================ */
section('6-a) 정온(무풍)·관측 불가 — 표·CSV·Excel·CA 안내 문구 일관 적용');
check('windStateOf: 정온 0 m/s → calm · -999° → unknown · 정상 → ok', HKMA.windStateOf({ windSpeedMs: 0, windDirDeg: 0, windDirLabel: '북풍', downwindDirLabel: '남쪽' }) === 'calm' && HKMA.windStateOf({ windSpeedMs: 2.5, windDirDeg: -999, windDirLabel: '동풍', downwindDirLabel: '서쪽' }) === 'unknown' && HKMA.windStateOf(sample.current) === 'ok');
check('windDirText/downwindText 정상: 「서풍 263°」·「동쪽 83°」', HKMA.windDirText(sample.current) === '서풍 263°' && HKMA.downwindText(sample.current) === '동쪽 83°');
check('windDirText 정온/이상치: 「정온(무풍)」·「관측 불가」', HKMA.windDirText({ windSpeedMs: 0, windDirLabel: '정온(무풍)', downwindDirLabel: '정온(무풍)' }) === '정온(무풍)' && HKMA.windDirText({ windSpeedMs: 2.5, windDirDeg: -999, windDirLabel: '동풍', downwindDirLabel: '서쪽' }) === '관측 불가' && HKMA.downwindText({ windSpeedMs: 2.5, windDirDeg: -999, windDirLabel: '동풍', downwindDirLabel: '서쪽' }) === '관측 불가');
const calmData = {
  ok: true, region: { id: 'busan', name: '부산', sido: '부산광역시', nx: 98, ny: 76 },
  observedAt: { date: '20261229', time: '1100', label: '2026.12.29 (화) 11:00 KST' },
  current: { tempC: 4.2, humidityPct: 40, windSpeedMs: 0, windDirDeg: null, windDirLabel: '정온(무풍)', windDir16: null, windDir16En: null, downwindDeg: null, downwindDirLabel: '정온(무풍)', downwindDir16: null, downwindDir16En: null, windState: 'calm', windNote: '풍속 0 m/s — 정온(무풍) 상태이므로 풍향·풍하 방향을 표시하지 않습니다.', precipType: '없음', precipAmount1h: 0, precipAmount1hText: '0 mm', feelsLikeC: 4.2, feelsLikeApplied: false, feelsLikeSeason: 'winter', feelsLikeBasis: 'x' },
  forecast: [{ source: 'ultra', date: '20261229', time: '1200', timeLabel: '2026.12.29 (화) 12:00', tempC: 5, humidityPct: 45, windSpeedMs: 0, windDirDeg: null, windState: 'calm', windDirLabel: '정온(무풍)', downwindDirLabel: '정온(무풍)', downwindDeg: null, windDir16: null, windDir16En: null, downwindDir16: null, downwindDir16En: null, precipProbPct: 10, precipType: '없음', precipAmount: '없음', sky: '맑음', feelsLikeC: 5, feelsLikeApplied: false }],
  daily: []
};
const calmRows = HKMA.buildTableRows(calmData);
check('정온 실황 행: 풍향(도)·풍하(도) 공란 · 16방위 「정온(무풍)」 · 풍속 0', calmRows[1][11] === '' && calmRows[1][12] === '정온(무풍)' && calmRows[1][13] === '' && calmRows[1][14] === '' && calmRows[1][15] === '정온(무풍)' && calmRows[1][16] === 0, JSON.stringify(calmRows[1].slice(11, 17)));
check('정온 예보 행도 동일(도 공란 · 「정온(무풍)」)', calmRows[2][11] === '' && calmRows[2][12] === '정온(무풍)' && calmRows[2][14] === '' && calmRows[2][15] === '정온(무풍)');
const calmCsv = HKMA.buildCsv(calmData);
check('정온 CSV: 「정온(무풍)」 포함 · 풍향 방향명(북풍/남쪽/동풍/서쪽) 없음', calmCsv.includes('정온(무풍)') && !/북풍|남쪽|동풍|서쪽/.test(calmCsv));
const calmSheets = HKMA.buildXlsxSheets(calmData);
check('정온 XLSX: 「정온(무풍)」 · 방향명 없음', JSON.stringify(calmSheets[0].rows).includes('정온(무풍)') && !/북풍|남쪽|동풍|서쪽/.test(JSON.stringify(calmSheets[0].rows)));
const badData = JSON.parse(JSON.stringify(sample));
badData.current.windDirDeg = -999; badData.current.windSpeedMs = 2.5; badData.current.windDirLabel = '동풍'; badData.current.windDir16En = 'E'; badData.current.downwindDeg = -99; badData.current.downwindDirLabel = '서쪽'; badData.current.downwindDir16En = 'W';
delete badData.current.windState;
const badRows = HKMA.buildTableRows(badData);
check('-999° 이상치(레거시 필드) → 풍향·풍하 「관측 불가」 · 도 공란 · 방향명 제거', badRows[1][11] === '' && badRows[1][12] === '관측 불가' && badRows[1][13] === '' && badRows[1][14] === '' && badRows[1][15] === '관측 불가' && !/동풍|서쪽/.test(badRows[1].join(',')));
const badCsv = HKMA.buildCsv(badData);
check('-999° CSV: 「관측 불가」 · 동풍/서쪽 없음', badCsv.includes('관측 불가') && !/동풍|서쪽/.test(badCsv));
const caCalm = HKMA.caWindOf(calmData.current);
const caBad = HKMA.caWindOf(badData.current);
const caOk = HKMA.caWindOf(sample.current);
check('CA 문구 정온 → 「정온(무풍)」·특정 불가 · 방향 단정 없음', caCalm.includes('정온(무풍)') && caCalm.includes('특정할 수 없습니다') && !/북풍|남쪽|동풍|서쪽/.test(caCalm), caCalm);
check('CA 문구 이상치 → 판단 불가 · 방향 단정 없음', caBad.includes('판단할 수 없습니다') && !/동풍|서쪽/.test(caBad), caBad);
check('CA 문구 정상 → 기존 서풍·동쪽 안내 유지', caOk.includes('서풍(263°)') && caOk.includes('동쪽(83°, E)'), caOk);

/* ============================================================================ */
section('6-b) 기한 설정 · 필요 데이터 항목 — 예보 필터 · 열 선택(표·CSV·Excel)');
const pad = (n) => String(n).padStart(2, '0');
function ymdTime(ms) {
  const d = new Date(ms);
  return { date: `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`, time: pad(d.getUTCHours()) + pad(d.getUTCMinutes()) };
}
function fcRow(source, ms, i) {
  const y = ymdTime(ms);
  const dateLabel = `${y.date.slice(0, 4)}.${y.date.slice(4, 6)}.${y.date.slice(6, 8)}`;
  return {
    source, date: y.date, time: y.time, dateTime: y.date + y.time,
    timeLabel: `${dateLabel} (화) ${y.time.slice(0, 2)}:${y.time.slice(2, 4)}`,
    tempC: 5 + i * 0.5, humidityPct: 40 + (i % 5), windDirDeg: 250 + (i * 5) % 100, windSpeedMs: 2 + (i % 3) * 0.3,
    windDirLabel: '서풍', windDir16En: 'W', downwindDeg: 83, downwindDirLabel: '동쪽', downwindDir16En: 'E',
    precipProbPct: (i % 4) * 10, precipType: '없음', precipAmount: '없음', sky: '맑음',
    feelsLikeC: 3 + i * 0.4, feelsLikeApplied: true
  };
}
const T0 = Date.UTC(2026, 11, 29, 11, 0); // 2026-12-29 11:00 (KST 벽시계를 UTC 기준 숫자로만 계산)
const forecastAll = [];
for (let i = 0; i < 6; i++) forecastAll.push(fcRow('ultra', T0 + (1 + i) * 3600 * 1000, i)); // 12:00~17:00
for (let i = 0; i < 22; i++) forecastAll.push(fcRow('village', T0 + (7 + i * 3) * 3600 * 1000, i + 6)); // 18:00 부터 3시간 간격 22행
const sampleV2 = Object.assign({}, sample, { forecastAll: forecastAll, forecast: forecastAll.slice(0, 24) });

check('필요 데이터 항목 8종 · 순서(기온·체감온도·상대습도·풍속·풍향·풍하방향·강수·하늘상태)', HKMA.ALL_FIELDS.join(',') === 'temp,feel,humidity,windSpeed,windDir,downwind,precip,sky' && HKMA.FIELDS.length === 8);
check('CA 필수만 = 기온·상대습도·풍속·풍향·풍하방향·강수(6종)', HKMA.CA_FIELDS.join(',') === 'temp,humidity,windSpeed,windDir,downwind,precip');
check('normalizeFields(없음) → 전체 8종 · 순서 보정', HKMA.normalizeFields(undefined).length === 8 && HKMA.normalizeFields(['sky', 'temp']).join(',') === 'temp,sky');
check('normalizeFields(모르는 키 무시)', HKMA.normalizeFields(['bogus', 'temp']).join(',') === 'temp');

check('toCompactKey(datetime-local) → YYYYMMDDHHMM', HKMA.toCompactKey('2026-12-30T00:00') === '202612300000' && HKMA.toCompactKey('202612291100') === '202612291100' && HKMA.toCompactKey('') === null);
check('keyToInput / keyToLabel 왕복', HKMA.keyToInput('202612300000') === '2026-12-30T00:00' && HKMA.keyToLabel('202612300000') === '2026.12.30 00:00');
check('addHoursKey 24시간·날짜 넘김·연말 넘김', HKMA.addHoursKey('202612291100', 24) === '202612301100' && HKMA.addHoursKey('202612312300', 2) === '202701010100' && HKMA.addHoursKey('202612291100', 6) === '202612291700');

/* 예보 기간 「직접 지정」 날짜·시각 셀렉트 · 과거 이력 프리셋 날짜 동기화 (신규) */
const rhOpts = HKMA.rangeHourOptions();
check('rangeHourOptions 24개(00:00~23:00)', rhOpts.length === 24 && rhOpts[0].value === '00' && rhOpts[0].label === '00:00' && rhOpts[23].value === '23' && rhOpts[23].label === '23:00');
const rdBounds = HKMA.forecastBounds(sampleV2);
const rdOpts = HKMA.rangeDateOptions(rdBounds, S_NOW);
check('rangeDateOptions: 예보 범위 첫날~마지막날 4일만(12.29 오늘 ~ 01.01) · 과거 날짜 없음', rdOpts.length === 4 && rdOpts[0].value === '2026-12-29' && rdOpts[0].label === '12.29 (화) · 오늘' && rdOpts[3].value === '2027-01-01' && rdOpts[3].label === '01.01 (금)' && !rdOpts.some((o) => o.value < '2026-12-29'), JSON.stringify(rdOpts));
const rdNoData = HKMA.rangeDateOptions({ firstKey: null, lastKey: null }, S_NOW);
check('rangeDateOptions 데이터 없음 → 오늘~3일 뒤 4일', rdNoData.length === 4 && rdNoData[0].value === '2026-12-29' && rdNoData[3].value === '2027-01-01');
check('rangeKeyOf 날짜+시 → datetime 문자열 · 잘못된 값 → ""', HKMA.rangeKeyOf('2026-12-30', '00') === '2026-12-30T00:00' && HKMA.rangeKeyOf('2026-12-30', '12') === '2026-12-30T12:00' && HKMA.rangeKeyOf('2026-12-30', '24') === '' && HKMA.rangeKeyOf('bad', '05') === '');
check('splitRangeKey: compact/datetime → { date, hour } · 왕복 일치', JSON.stringify(HKMA.splitRangeKey('202612301200')) === JSON.stringify({ date: '2026-12-30', hour: '12' }) && JSON.stringify(HKMA.splitRangeKey('2026-12-30T00:00')) === JSON.stringify({ date: '2026-12-30', hour: '00' }) && HKMA.rangeKeyOf('2026-12-30', '09') === '2026-12-30T09:00', JSON.stringify(HKMA.splitRangeKey('202612301200')));
check('histPresetRange 7일·30일·1년 → 과거 이력 날짜 입력 동기화용 시작일·종료일', HKMA.histPresetRange('7d', S_NOW).start === '2026-12-23' && HKMA.histPresetRange('7d', S_NOW).end === '2026-12-29' && HKMA.histPresetRange('30d', S_NOW).start === '2026-11-30' && HKMA.histPresetRange('1y', S_NOW).start === '2026-01-01' && HKMA.histPresetRange('1y', S_NOW).end === '2026-12-29' && HKMA.histPresetRange('custom', S_NOW) === null, JSON.stringify({ d7: HKMA.histPresetRange('7d', S_NOW), y1: HKMA.histPresetRange('1y', S_NOW) }));
check('forecastBounds(전체 28행) 첫 12:00 · 마지막 2027.01.01 09:00', HKMA.forecastBounds(sampleV2).firstKey === '202612291200' && HKMA.forecastBounds(sampleV2).lastKey === '202701010900', JSON.stringify(HKMA.forecastBounds(sampleV2)));

const f6 = HKMA.filterForecast(sampleV2, { period: '6' });
const f24 = HKMA.filterForecast(sampleV2, { period: '24' });
const f48 = HKMA.filterForecast(sampleV2, { period: '48' });
const fAll = HKMA.filterForecast(sampleV2, { period: 'all' });
check('기한 6시간 → 예보 6건(12:00~17:00)', f6.length === 6 && f6[0].time === '1200' && f6[5].time === '1700', String(f6.length));
check('기한 24시간 → 예보 12건(익일 11:00 이하)', f24.length === 12 && (f24[f24.length - 1].date + f24[f24.length - 1].time) === '202612300900', `${f24.length} ${f24[f24.length - 1].date}${f24[f24.length - 1].time}`);
check('기한 48시간 → 예보 20건', f48.length === 20 && (f48[f48.length - 1].date + f48[f48.length - 1].time) === '202612310900', `${f48.length} ${f48[f48.length - 1].date}${f48[f48.length - 1].time}`);
check('기한 전체 → 28건(24행 제한 없음)', fAll.length === 28);
const fCustom = HKMA.filterForecast(sampleV2, { period: 'custom', start: '2026-12-30T00:00', end: '2026-12-30T12:00' });
check('직접 지정 12.30 00:00~12:00 → 5건(00·03·06·09·12시)', fCustom.length === 5 && fCustom.every((r) => r.date === '20261230') && fCustom[0].time === '0000' && fCustom[4].time === '1200', String(fCustom.length));
const fSingle = HKMA.filterForecast(sampleV2, { period: 'custom', start: '2026-12-30T09:00', end: '2026-12-30T09:00' });
check('직접 지정 같은 시각 한 건 → 그 시각 1건', fSingle.length === 1 && fSingle[0].time === '0900');
check('직접 지정 시작>종료 → 0건', HKMA.filterForecast(sampleV2, { period: 'custom', start: '2026-12-30T12:00', end: '2026-12-30T00:00' }).length === 0);
check('직접 지정 과거 날짜(전날) → 0건', HKMA.filterForecast(sampleV2, { period: 'custom', start: '2026-12-28T00:00', end: '2026-12-28T23:00' }).length === 0);
check('기한 비우면 시작 전~종료 후 구간만 반환', HKMA.filterForecast(sampleV2, { period: 'custom', start: '2026-12-30T00:00', end: '' }).length === 20, String(HKMA.filterForecast(sampleV2, { period: 'custom', start: '2026-12-30T00:00', end: '' }).length));
check('forecastAll 없는 기존 응답 → forecast 로 대체(기한 전체 2건)', HKMA.filterForecast(sample, { period: 'all' }).length === 2);

const rowsAll = HKMA.buildTableRows(sampleV2);
check('기본(전체 항목·전체 기한) 표 행 = 헤더 + 실황 1 + 예보 28', rowsAll.length === 30 && rowsAll[0].length === 27, `${rowsAll.length} / ${rowsAll[0].length}`);
check('기본 표 마지막 예보 행 2027.01.01 09:00', rowsAll[rowsAll.length - 1][6].includes('2027.01.01') && rowsAll[rowsAll.length - 1][6].includes('09:00'), rowsAll[rowsAll.length - 1][6]);
const rowsCa = HKMA.buildTableRows(sampleV2, { fields: HKMA.CA_FIELDS });
check('CA 필수만 → 열 24개(체감 2열·하늘 1열 제외 + 신선도 5열)', rowsCa[0].length === 24, String(rowsCa[0].length));
check('CA 필수만 헤더에 기온·습도·풍향·풍하·풍속·강수 포함, 체감·하늘 제외', ['기온(°C)', '상대습도(%)', '풍향(도)', '풍하방향(16방위)', '풍속(m/s)', '강수형태', '강수확률(%)'].every((h) => rowsCa[0].includes(h)) && !rowsCa[0].some((h) => h.includes('체감') || h === '하늘상태'));
const rowsPick = HKMA.buildTableRows(sampleV2, { fields: ['temp', 'precip', 'sky'], period: '6' });
check('기온·강수·하늘만 + 6시간 → 열 18개 · 행 8개(헤더+실황+6)', rowsPick[0].length === 18 && rowsPick.length === 8, `${rowsPick[0].length} / ${rowsPick.length}`);
check('기온·강수·하늘 열 구성', rowsPick[0].join(',') === '구분,지역,시도,격자nx,격자ny,실황발표시각(KST),예보시각(KST),기온(°C),강수형태,강수량(mm),강수확률(%),하늘상태,자료종류,데이터출처,예보발표시각(KST),경과(분),신선도,불확실성안내', rowsPick[0].join(','));

const csvCa = HKMA.buildCsv(sampleV2, { fields: HKMA.CA_FIELDS, period: '48' });
const csvCaLines = csvCa.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean);
check('CSV(CA 필수만·48h) 헤더 24열 · 행 = 헤더+실황+20', csvCaLines.length === 22 && csvCaLines[0].split(',').length === 24, `${csvCaLines.length} / ${csvCaLines[0].split(',').length}`);
check('CSV(CA 필수만) 헤더에 체감·하늘 없음', !csvCaLines[0].includes('체감') && !csvCaLines[0].includes('하늘상태') && csvCaLines[0].includes('기온(°C)'));
check('CSV(CA 필수만) 첫 줄 BOM 유지', csvCa.charCodeAt(0) === 0xFEFF);
const csv6 = HKMA.buildCsv(sampleV2, { fields: ['temp', 'sky'], period: '6' });
const csv6Lines = csv6.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean);
check('CSV(기온·하늘·6h) 열 15개 · 행 8개', csv6Lines.length === 8 && csv6Lines[0].split(',').length === 15, `${csv6Lines.length} / ${csv6Lines[0].split(',').length}`);

const sheetsCa = HKMA.buildXlsxSheets(sampleV2, { fields: HKMA.CA_FIELDS, period: '48' });
check('XLSX(CA 필수만·48h) 시트 2개 · 첫 시트 열 24 · 행 22', sheetsCa.length === 2 && sheetsCa[0].cols.length === 24 && sheetsCa[0].rows.length === 22, `${sheetsCa[0].cols.length} / ${sheetsCa[0].rows.length}`);
check('XLSX 열 너비도 선택 열 수와 일치 · 헤더에 체감 없음', sheetsCa[0].cols.every((c) => typeof c === 'number' && c > 0) && !sheetsCa[0].rows[0].some((h) => h.includes('체감')));
const xbCa = HKX.buildWorkbook(sheetsCa);
check('XLSX(필터) 생성 ZIP 서명 유효', xbCa[0] === 0x50 && xbCa[1] === 0x4B && xbCa.length > 2000, String(xbCa.length));
const sheets6 = HKMA.buildXlsxSheets(sampleV2, { fields: ['temp', 'sky'], period: '6' });
check('XLSX(기온·하늘·6h) 헤더 15열 · 행 8개', sheets6[0].cols.length === 15 && sheets6[0].rows.length === 8);

/* ============================================================================ */
section('6-c) 프론트 엄격 수치 스키마 · 신선도(stale 게이트) · 출처·불확실성 내보내기');
const isNaNj = (x) => typeof x === 'number' && Number.isNaN(x);
check('HKMA toStrictFiniteNumber 공백·boolean·null·객체·배열 → NaN · 숫자 문자열 허용', isNaNj(HKMA.toStrictFiniteNumber('   ')) && isNaNj(HKMA.toStrictFiniteNumber(true)) && isNaNj(HKMA.toStrictFiniteNumber(null)) && isNaNj(HKMA.toStrictFiniteNumber({})) && isNaNj(HKMA.toStrictFiniteNumber([])) && HKMA.toStrictFiniteNumber('2.5') === 2.5);
check('HKMA validWindDir 공백·boolean·null → null · 360→0', HKMA.validWindDir('   ') === null && HKMA.validWindDir(true) === null && HKMA.validWindDir(null) === null && HKMA.validWindDir(360) === 0);
check('HKMA validWindSpeed boolean·공백·9999 → null · 100 허용 · MAX 100', HKMA.validWindSpeed(true) === null && HKMA.validWindSpeed('   ') === null && HKMA.validWindSpeed(9999) === null && HKMA.validWindSpeed(100.1) === null && HKMA.validWindSpeed(100) === 100 && HKMA.MAX_WIND_SPEED_MS === 100);
const w9999 = { windSpeedMs: 9999, windDirDeg: 263, windDirLabel: '서풍', downwindDirLabel: '동쪽', windState: 'ok' };
check('HKMA windStateOf 9999 m/s(windState ok 이라도) → unknown', HKMA.windStateOf(w9999) === 'unknown');
check('HKMA windDirText/downwindText 9999 m/s → 「관측 불가」 · 풍속값 공란/—', HKMA.windDirText(w9999) === '관측 불가' && HKMA.downwindText(w9999) === '관측 불가' && HKMA.windSpeedValue(w9999) === '' && HKMA.windSpeedText(w9999) === '—');
const wsBadData = JSON.parse(JSON.stringify(sample));
wsBadData.current.windSpeedMs = 9999; delete wsBadData.current.windState;
const wsBadRows = HKMA.buildTableRows(wsBadData);
check('표 9999 m/s → 풍향·풍하 「관측 불가」 · 풍속 공란 · 각도 공란 (레거시 필드라도 차단)', wsBadRows[1][11] === '' && wsBadRows[1][12] === '관측 불가' && wsBadRows[1][13] === '' && wsBadRows[1][14] === '' && wsBadRows[1][15] === '관측 불가' && wsBadRows[1][16] === '' && !/서풍|동쪽/.test([wsBadRows[1][12], wsBadRows[1][15]].join(',')), JSON.stringify(wsBadRows[1].slice(11, 17)));

const fr1 = HKMA.freshnessOf(sample, S_NOW);
check('freshnessOf(sample, 11:17): 실황 17분·fresh·출처 초단기실황', fr1.observed.ageMin === 17 && fr1.observed.ageText === '17분' && fr1.observed.status === 'fresh' && fr1.stale === false && fr1.observed.source === HKMA.DATA_SOURCES.ncst && fr1.warning === '', JSON.stringify(fr1.observed));
check('freshnessOf(sample): 예보 발표시각·출처·경과·불확실성', fr1.ultra.label === '2026.12.29 (화) 11:00 KST' && fr1.ultra.source === HKMA.DATA_SOURCES.ufcst && fr1.village.source === HKMA.DATA_SOURCES.vfcst && fr1.uncertainty === HKMA.UNCERTAINTY_NOTE && fr1.forecastStale === false);
check('freshBadgeOf: fresh=최신 · stale=주의(3시간 이상 경과) · unknown=기준시각 미상', HKMA.freshBadgeOf(fr1.observed) === '최신' && HKMA.freshBadgeOf({ status: 'stale', stale: true }) === '주의(3시간 이상 경과)' && HKMA.freshBadgeOf({ status: 'unknown', stale: true }) === '기준시각 미상');

/* now 재계산 — 서버가 응답 시점에 캐시해 둔 ageMin 17·status fresh·message 는 무시하고 기준시각과 현재 시각으로 다시 계산 */
const frRecomp = HKMA.freshnessOf(sample, F_NOW);   /* 14:30 → 11:00 는 210분 경과 */
check('now 재계산: 캐시 17분/fresh 무시 → 14:30 기준 210분·stale·경과 3시간 30분', frRecomp.observed.ageMin === 210 && frRecomp.observed.ageText === '3시간 30분' && frRecomp.observed.status === 'stale' && frRecomp.stale === true && /3시간 이상 경과/.test(frRecomp.warning) && /경과 3시간 30분/.test(frRecomp.warning), JSON.stringify(frRecomp.observed));
check('now 재계산: 예보 발표시각(11:00 @ 14:30)도 stale → forecastWarnings 2건', frRecomp.ultra.status === 'stale' && frRecomp.village.status === 'stale' && frRecomp.forecastStale === true && frRecomp.forecastWarnings.length === 2 && frRecomp.forecastWarnings.every((w) => /3시간 이상 경과/.test(w) && /210|3시간 30분/.test(w)), frRecomp.forecastWarnings.join(' | '));
const laterRows = HKMA.buildTableRows(sample, { nowMs: F_NOW });
check('내보내기 시점 now 재계산: 경과(분) 210 · 주의 · CSV에도 반영', laterRows[1][24] === 210 && laterRows[1][25] === '주의(3시간 이상 경과)' && laterRows[2][24] === 210 && HKMA.buildCsv(sample, { nowMs: F_NOW }).includes('주의(3시간 이상 경과)'));
const staleData = JSON.parse(JSON.stringify(sample));
staleData.freshness.observed = { date: '20261229', time: '0800', label: '2026.12.29 (화) 08:00 KST', ageMin: 220, stale: true, status: 'stale' };
staleData.freshness.stale = true; staleData.freshness.status = 'stale';
staleData.freshness.message = '실황 관측시각이 3시간 이상 경과았습니다(옛 캐시 문구).';
staleData.freshness.ultra = { date: '20261229', time: '0800', label: '2026.12.29 (화) 08:00 KST', ageMin: 220, stale: true, status: 'stale' };
const frSt = HKMA.freshnessOf(staleData, S_NOW);   /* 08:00 @ 11:17 → 197분 */
check('freshnessOf stale: stale true · 경고 3시간 이상 경과 · 예보 경고 포함(08:00)', frSt.stale === true && frSt.status === 'stale' && frSt.observed.ageMin === 197 && /3시간 이상 경과/.test(frSt.warning) && !/옛 캐시 문구/.test(frSt.warning) && frSt.forecastStale === true && frSt.forecastWarnings.length === 1 && /08:00/.test(frSt.forecastWarnings[0]), frSt.warning);
const staleRows = HKMA.buildTableRows(staleData, { nowMs: S_NOW });
check('내보내기 stale: 실황 행 신선도 「주의(3시간 이상 경과)」 · 경과 197 · 출처·불확실성', staleRows[1][22] === HKMA.DATA_SOURCES.ncst && staleRows[1][24] === 197 && staleRows[1][25] === '주의(3시간 이상 경과)' && staleRows[1][26] === HKMA.UNCERTAINTY_NOTE, JSON.stringify(staleRows[1].slice(22)));
check('내보내기 stale: 예보 행 발표시각 08:00 · 경과 197 · 신선도 주의 · 정상 발표 행은 최신', staleRows[2][23] === '2026.12.29 (화) 08:00 KST' && staleRows[2][24] === 197 && staleRows[2][25] === '주의(3시간 이상 경과)' && staleRows[3][25] === '최신');
const staleCsv = HKMA.buildCsv(staleData, { nowMs: S_NOW });
check('CSV stale: 3시간 이상 경과 · 출처 3종 · 불확실성 문구 포함', staleCsv.includes('주의(3시간 이상 경과)') && staleCsv.includes(HKMA.DATA_SOURCES.ncst) && staleCsv.includes(HKMA.DATA_SOURCES.ufcst) && staleCsv.includes(HKMA.DATA_SOURCES.vfcst) && staleCsv.includes(HKMA.UNCERTAINTY_NOTE));
const staleSheetsOut = HKMA.buildXlsxSheets(staleData, { nowMs: S_NOW });
check('XLSX stale: 27열 · 신선도 주의 · 출처·불확실성 셀', staleSheetsOut[0].cols.length === 27 && staleSheetsOut[0].rows[1][25] === '주의(3시간 이상 경과)' && staleSheetsOut[0].rows[1][22] === HKMA.DATA_SOURCES.ncst && staleSheetsOut[0].rows[1][26] === HKMA.UNCERTAINTY_NOTE);

/* 미래 관측·발표 시각 (ageMin < 0) — 0분/fresh 로 분류하지 않는다 */
const futureData = JSON.parse(JSON.stringify(sample));
futureData.observedAt = { date: '20261229', time: '1500', label: '2026.12.29 (화) 15:00 KST' };
futureData.baseTimes.ncst = { date: '20261229', time: '1500' };
futureData.freshness.observed = { date: '20261229', time: '1500', label: '2026.12.29 (화) 15:00 KST', ageMin: 0, ageText: '0분', stale: false, status: 'fresh' };
futureData.freshness.ultra = { date: '20261229', time: '1500', label: '2026.12.29 (화) 15:00 KST', ageMin: 0, ageText: '0분', stale: false, status: 'fresh' };
futureData.freshness.village = null;   /* 발표시각 누락 */
const frFuture = HKMA.freshnessOf(futureData, F_NOW);   /* 15:00 @ 14:30 → -30분 */
check('미래 실황: ageMin -30 · status unknown · future true · stale true · 「관측시각 확인 불가(미래 시각)」', frFuture.observed.ageMin === -30 && frFuture.observed.future === true && frFuture.observed.status === 'unknown' && frFuture.observed.stale === true && frFuture.observed.ageText === '관측시각 확인 불가(미래 시각)' && frFuture.stale === true && frFuture.status === 'unknown', JSON.stringify(frFuture.observed));
check('미래 실황: 캐시 0분/fresh 무시 · 경고에 미래 시각 문구·15:00 · 0분 없음', /관측시각 확인 불가\(미래 시각\)/.test(frFuture.warning) && /15:00/.test(frFuture.warning) && !/0분/.test(frFuture.warning), frFuture.warning);
check('미래 예보 발표시각 → forecastWarnings 미래 명시 · 누락된 예보 → 누락 경고', frFuture.forecastWarnings.length === 2 && /초단기예보/.test(frFuture.forecastWarnings[0]) && /미래/.test(frFuture.forecastWarnings[0]) && /관측시각 확인 불가\(미래 시각\)/.test(frFuture.forecastWarnings[0]) && /단기예보/.test(frFuture.forecastWarnings[1]) && /누락/.test(frFuture.forecastWarnings[1]), frFuture.forecastWarnings.join(' | '));
check('freshBadgeOf 미래 → 관측시각 확인 불가(미래 시각) · formatAgeMinutes(-30) 동일', HKMA.freshBadgeOf(frFuture.observed) === '관측시각 확인 불가(미래 시각)' && HKMA.formatAgeMinutes(-30) === '관측시각 확인 불가(미래 시각)');
const futureRows = HKMA.buildTableRows(futureData, { nowMs: F_NOW });
check('내보내기 미래: 경과(분) 공란 · 신선도 「관측시각 확인 불가(미래 시각)」 · 최신/0 아님', futureRows[1][24] === '' && futureRows[1][25] === '관측시각 확인 불가(미래 시각)' && futureRows[2][24] === '' && futureRows[2][25] === '관측시각 확인 불가(미래 시각)' && !/최신/.test(futureRows[1][25]), JSON.stringify(futureRows[1].slice(22)));

/* CA 해석 가드 — stale·unknown·미래 시각에는 "현재 바람은" 단정 금지 + 마지막 관측 시각·현장 확인 경고 */
const caFresh = HKMA.caWindOf(sample.current, fr1.observed);
check('CA 정상 신선도(fresh) → 기존 "현재 바람은 서풍(263°)..." 유지', caFresh.includes('현재 바람은 서풍(263°)') && caFresh.includes('동쪽(83°, E)'), caFresh);
const caStale = HKMA.caWindOf(sample.current, frSt.observed);
check('CA stale → "현재 바람은" 단정 금지 · 마지막 관측 시각(08:00)·경과 3시간 17분 명시', !caStale.includes('현재 바람은') && /마지막 관측 시각 2026\.12\.29 \(화\) 08:00 KST/.test(caStale) && caStale.includes('경과 3시간 17분'), caStale);
check('CA stale → 안전 경고 문구 포함', caStale.includes('관측 경과(또는 시각 확인 불가)로 현재 풍향과 다를 수 있으므로 현장 풍향계·연기 흐름을 직접 확인하세요'));
const caFuture = HKMA.caWindOf(sample.current, frFuture.observed);
check('CA 미래 시각 → 단정 금지 · 「관측시각 확인 불가(미래 시각)」·15:00·경고', !caFuture.includes('현재 바람은') && caFuture.includes('관측시각 확인 불가(미래 시각)') && /15:00 KST/.test(caFuture) && caFuture.includes('관측 경과(또는 시각 확인 불가)로 현재 풍향과 다를 수 있으므로'), caFuture);
const caUnknown = HKMA.caWindOf(sample.current, { status: 'unknown', label: '2026.12.29 (화) 11:00 KST', ageText: '확인 불가' });
check('CA unknown → 단정 금지 · 마지막 관측 시각·경고', !caUnknown.includes('현재 바람은') && /11:00 KST/.test(caUnknown) && caUnknown.includes('현장 풍향계·연기 흐름을 직접 확인하세요'), caUnknown);
const caStaleCalm = HKMA.caWindOf(calmData.current, frSt.observed);
check('CA stale + 정온 → "현재" 단정 없이 마지막 관측 기준·경고 포함', !caStaleCalm.includes('현재 풍속') && caStaleCalm.includes('정온(무풍)') && caStaleCalm.includes('08:00 KST') && caStaleCalm.includes('관측 경과(또는 시각 확인 불가)로 현재 풍향과 다를 수 있으므로 현장 풍향계·연기 흐름을 직접 확인하세요'), caStaleCalm);

const noFrData = { ok: true, region: { id: 'busan', name: '부산', sido: '부산광역시', nx: 98, ny: 76 }, observedAt: { date: '20261229', time: '1100', label: '2026.12.29 (화) 11:00 KST' }, baseTimes: { ufcst: { date: '20261229', time: '1100' }, vfcst: { date: '20261229', time: '1100' } }, current: sample.current, forecast: sample.forecast, daily: [] };
const frFallback = HKMA.freshnessOf(noFrData, F_NOW);
check('freshness 없음 → observedAt·baseTimes로 계산(11:00 @ 14:30 · 210분 · stale)', frFallback.observed.ageMin === 210 && frFallback.stale === true && frFallback.ultra.ageMin === 210 && frFallback.village.ageMin === 210, JSON.stringify(frFallback.observed));
const unknownData = JSON.parse(JSON.stringify(noFrData)); delete unknownData.observedAt; delete unknownData.baseTimes;
const frUnk = HKMA.freshnessOf(unknownData, F_NOW);
const unkRows = HKMA.buildTableRows(unknownData, { nowMs: F_NOW });
check('기준시각 없음 → status unknown · 신선도 「기준시각 미상」 · 경과분 공란', frUnk.observed.status === 'unknown' && frUnk.stale === false && unkRows[1][25] === '기준시각 미상' && unkRows[1][24] === '' && /확인할 수 없습니다/.test(frUnk.warning));
check('ageText 3시간 30분 · 2시간 형식', HKMA.formatAgeMinutes(210) === '3시간 30분' && HKMA.formatAgeMinutes(120) === '2시간' && HKMA.formatAgeMinutes(null) === '확인 불가');

/* ============================================================================ */
section('7) 가벼운 XLSX 생성기(js/kma-xlsx.js) — ZIP/OOXML 무결성');
check('CRC32("123456789") = CBF43926', HKX.crc32(new TextEncoder().encode('123456789')) === 0xCBF43926);
check('열 문자 변환 A·Z·AA', HKX.colLetters(0) === 'A' && HKX.colLetters(25) === 'Z' && HKX.colLetters(26) === 'AA');
check('XML 이스케이프', HKX.xmlEsc('a & <b> "c"') === 'a &amp; &lt;b&gt; &quot;c&quot;');
const xb = HKX.buildWorkbook(sheets);
check('XLSX PK 서명(PK\\x03\\x04)', xb instanceof Uint8Array && xb[0] === 0x50 && xb[1] === 0x4B && xb[2] === 0x03 && xb[3] === 0x04);
const dv = new DataView(xb.buffer, xb.byteOffset, xb.byteLength);
const eocd = xb.length - 22;
check('EOCD 서명 06054b50', dv.getUint32(eocd, true) === 0x06054b50);
check('ZIP 엔트리 7개(시트2+공통5)', dv.getUint16(eocd + 10, true) === 7, String(dv.getUint16(eocd + 10, true)));
const xbText = new TextDecoder('utf-8').decode(xb);
check('ZIP 안에 워크시트·워크북·스타일 경로', xbText.includes('xl/worksheets/sheet1.xml') && xbText.includes('xl/worksheets/sheet2.xml') && xbText.includes('xl/workbook.xml') && xbText.includes('xl/styles.xml'));
check('시트 이름 UTF-8 기록(실황·예보)', xbText.includes('name="실황·예보"'));
check('셀 값 inlineStr·숫자 기록', xbText.includes('<t xml:space="preserve">부산</t>') && xbText.includes('<v>4.2</v>'));
check('XLSX 파일 크기 2KB 이상', xb.length > 2000, String(xb.length));
const x1 = HKX.buildWorkbook([{ name: '단일시트', rows: [['a', 'b'], [1, 2]] }]);
const dv1 = new DataView(x1.buffer, x1.byteOffset, x1.byteLength);
check('시트 1개 → ZIP 엔트리 6개', dv1.getUint16(x1.length - 22 + 10, true) === 6);

/* ============================================================================ */
section('8) 과거 장기 이력 — ASOS 관측소 96곳 ↔ 상세지역 286곳 최근접 매핑');
const ASOS_LIST = T.ASOS_STATIONS.stations;
check('ASOS 관측소 96곳 · stn 중복 0', ASOS_LIST.length === 96 && T.ASOS_STATION_COUNT === 96 && new Set(ASOS_LIST.map((s) => s.stn)).size === 96, String(ASOS_LIST.length));
check('관측소 명칭·좌표 유효(한반도 범위) · 부산 159 · 서울 108', ASOS_LIST.every((s) => typeof s.name === 'string' && s.name.length > 0 && s.lat > 33 && s.lat < 39 && s.lon > 124 && s.lon < 132) && ASOS_LIST.find((s) => s.stn === 159).name === '부산' && ASOS_LIST.find((s) => s.stn === 108).name === '서울');
const s159 = ASOS_LIST.find((s) => s.stn === 159);
const s108 = ASOS_LIST.find((s) => s.stn === 108);
check('부산(159) 좌표 35.10468/129.03203 · 관측 시작 1904-04-09', s159.lat === 35.10468 && s159.lon === 129.03203 && s159.start === '1904-04-09', JSON.stringify(s159));
check('서울(108) 좌표 37.57142/126.9658', s108.lat === 37.57142 && s108.lon === 126.9658);
check('관측소 메타: 출처 기상청 관측 지점 정보 · 2026-12-29 조회', /minwon\.kma\.go\.kr/.test(T.ASOS_STATIONS.meta.url) && T.ASOS_STATIONS.meta.fetched === '2026-12-29' && T.ASOS_STATIONS.meta.count === 96);

const NMAP = new Map(REGIONS.regions.map((r) => [r.id, T.nearestAsos(r.lat, r.lon)]));
check('상세지역 286곳 모두 ASOS 관측소로 매핑 · 거리 0~55km', NMAP.size === 286 && Array.from(NMAP.values()).every((a) => a && ASOS_LIST.some((s) => s.stn === a.stn) && a.distanceKm >= 0 && a.distanceKm <= 55), String(NMAP.size));
check('대표 매핑: 서울→108(1.2km) · 부산→159(9.2km) · 울산→152(5.3km)', NMAP.get('seoul').stn === 108 && NMAP.get('seoul').distanceKm === 1.2 && NMAP.get('busan').stn === 159 && NMAP.get('busan').distanceKm === 9.2 && NMAP.get('ulsan').stn === 152 && NMAP.get('ulsan').distanceKm === 5.3, JSON.stringify({ seoul: NMAP.get('seoul'), busan: NMAP.get('busan'), ulsan: NMAP.get('ulsan') }));
check('산단 대표 매핑: 여수국가산단→168(12.2km) · 대산 석유화학단지→129(21.7km) · 구미→279(2.5km)', NMAP.get('yeosu-sandan').stn === 168 && NMAP.get('yeosu-sandan').distanceKm === 12.2 && NMAP.get('daesan').stn === 129 && NMAP.get('daesan').distanceKm === 21.7 && NMAP.get('gumi').stn === 279 && NMAP.get('gumi').distanceKm === 2.5, JSON.stringify({ yeosu: NMAP.get('yeosu-sandan'), daesan: NMAP.get('daesan'), gumi: NMAP.get('gumi') }));
check('부산 강서구→296 북부산(7.0km) · 제주→184(1.6km) · 세종→239(4.0km)', NMAP.get('busan-gangseo-gu').stn === 296 && NMAP.get('busan-gangseo-gu').distanceKm === 7 && NMAP.get('jeju').stn === 184 && NMAP.get('jeju').distanceKm === 1.6 && NMAP.get('sejong').stn === 239 && NMAP.get('sejong').distanceKm === 4, JSON.stringify({ gangseo: NMAP.get('busan-gangseo-gu'), jeju: NMAP.get('jeju'), sejong: NMAP.get('sejong') }));
check('매핑된 관측소 종수 90곳 이상(지역별 다양한 지점)', new Set(Array.from(NMAP.values()).map((a) => a.stn)).size >= 90, String(new Set(Array.from(NMAP.values()).map((a) => a.stn)).size));
check('resolveRegion(region=busan) → region.asos {159, 부산, 9.2km}', (() => { const r = T.resolveRegion({ region: 'busan' }); return r.ok && r.region.asos && r.region.asos.stn === 159 && r.region.asos.name === '부산' && r.region.asos.distanceKm === 9.2; })());
check('resolveRegion(nx=60,ny=127) → 등록 지역 서울의 asos(108)', (() => { const r = T.resolveRegion({ nx: '60', ny: '127' }); return r.ok && r.region.asos && r.region.asos.stn === 108; })());
check('미등록 격자(10,10) → asos null', (() => { const r = T.resolveRegion({ nx: '10', ny: '10' }); return r.ok && r.region.asos === null; })());

/* ============================================================================ */
section('9) 과거 이력 API 핸들러 — mode=history · 36방위·결측 가드 · 오류 처리(스텁)');
check('WD 36방위 변환: 1→10° · 29→290° · 36→0°(북) · 0→null(정온) · -9→null · 37→null', T.wd36ToDeg('1') === 10 && T.wd36ToDeg('29') === 290 && T.wd36ToDeg('36') === 0 && T.wd36ToDeg('0') === null && T.wd36ToDeg('-9') === null && T.wd36ToDeg('37') === null);
check('histNum: "-.2"→-0.2 · ""·"-"·"."→null · "-9"→-9', T.histNum('-.2') === -0.2 && T.histNum('.2') === 0.2 && T.histNum('') === null && T.histNum('-') === null && T.histNum('.') === null && T.histNum('-9') === -9);
check('gustTimeOf: "0150"→0150 · "55"→0055 · "-9"→null', T.gustTimeOf('0150') === '0150' && T.gustTimeOf('55') === '0055' && T.gustTimeOf('-9') === null);
const asosRaw = (tm, over = {}) => Object.assign({ TM: tm, STN_ID: '159', WD: '29', WS: '3.7', WD_GST: '-9', WS_GST: '-9', WS_GST_TM: '-9', PA: '1013.8', PS: '1022.6', TA: '-.1', TD: '-7.6', HM: '57', RN: '-9' }, over);
const nRow0 = T.normalizeAsosRow(asosRaw('202612280000'));
check('정규화 기본 행: ta -0.1 · hm 57 · wd 290 · ws 3.7 · rn null · pa 1013.8', nRow0.ta === -0.1 && nRow0.hm === 57 && nRow0.wd === 290 && nRow0.ws === 3.7 && nRow0.rn === null && nRow0.pa === 1013.8 && nRow0.gs === null && nRow0.gd === null && nRow0.gt === null, JSON.stringify(nRow0));
const nRowCalm = T.normalizeAsosRow(asosRaw('202612280100', { WD: '0', WS: '.2', TA: '-9', HM: '-9', RN: '-9' }));
check('정온(WD 0·WS 0.2) → wd null · ws 0.2 / 기온 -9는 실제값으로 보존 / HM -9 → null', nRowCalm.wd === null && nRowCalm.ws === 0.2 && nRowCalm.ta === -9 && nRowCalm.hm === null && nRowCalm.rn === null, JSON.stringify(nRowCalm));
const nRowGust = T.normalizeAsosRow(asosRaw('202612280200', { WD: '-9', WS: '3.0', WD_GST: '31', WS_GST: '12.3', WS_GST_TM: '0150', TA: '15.0', HM: '40', RN: '2.5', PA: '1010' }));
check('결측 풍향 -9 → wd null · 돌풍 31→310° · 12.3m/s · 0150 · 강수 2.5', nRowGust.wd === null && nRowGust.ws === 3 && nRowGust.gd === 310 && nRowGust.gs === 12.3 && nRowGust.gt === '0150' && nRowGust.rn === 2.5 && nRowGust.pa === 1010, JSON.stringify(nRowGust));
check('이슬점 -9.5·기온 결측 범위 밖(99)·기압 -9 → null 규칙', T.normalizeAsosRow(asosRaw('202612280300', { TA: '99', PA: '-9', HM: '', RN: '0' })).ta === null && T.normalizeAsosRow(asosRaw('202612280300', { PA: '-9' })).pa === null && T.normalizeAsosRow(asosRaw('202612280300', { HM: '' })).hm === null && T.normalizeAsosRow(asosRaw('202612280300', { RN: '0' })).rn === 0);
check('잘못된 TM(형식·달력) → null', T.normalizeAsosRow(asosRaw('20261228000')) === null && T.normalizeAsosRow(asosRaw('202613400000')) === null);
const pHistParse = T.parseAsosHistory([asosRaw('202612280200'), asosRaw('202612280000'), asosRaw('202612280100'), asosRaw('202612280100'), { TM: 'bad' }]);
check('parseAsosHistory: 오름차순 정렬 · 중복 제거 · 무효행 drop', pHistParse.ok && pHistParse.rows.length === 3 && pHistParse.rows[0].tm === '202612280000' && pHistParse.rows[2].tm === '202612280200' && pHistParse.rawCount === 5 && pHistParse.dropped === 1 && pHistParse.duplicates === 1, JSON.stringify({ n: pHistParse.rows.length, raw: pHistParse.rawCount, dropped: pHistParse.dropped }));
check('parseAsosHistory(result.status 403) → upstream_auth', (() => { const r = T.parseAsosHistory({ result: { status: 403, message: '활용신청이 필요' } }); return r.ok === false && r.code === 'upstream_auth'; })());

/* 신규: 스키마 검증 · 지점/정시/충돌 가드 */
const pBad1 = T.parseAsosHistory(null);
const pBad2 = T.parseAsosHistory('not json array');
const pBad3 = T.parseAsosHistory({ unexpected: true });
check('parseAsosHistory null·문자열·예상 밖 객체 → ok:false · unexpected_schema (0행 ok:true 아님)', pBad1.ok === false && pBad1.code === 'unexpected_schema' && pBad2.ok === false && pBad2.code === 'unexpected_schema' && pBad3.ok === false && pBad3.code === 'unexpected_schema', JSON.stringify([pBad1.code, pBad2.code, pBad3.code]));
check('parseAsosHistory 빈 배열 → ok:true · rows 0 · empty true (관측값 없음)', (() => { const r = T.parseAsosHistory([]); return r.ok === true && r.rows.length === 0 && r.empty === true; })());
const pStnMix = T.parseAsosHistory([asosRaw('202612280000', { STN_ID: '159' }), asosRaw('202612280100', { STN_ID: '108' }), asosRaw('202612280200', { STN: '159' })], { expectedStn: 159 });
check('expectedStn=159 → 다른 지점(108) 행 제외 otherStation 1 · STN 키도 인식', pStnMix.ok && pStnMix.rows.length === 2 && pStnMix.otherStation === 1 && pStnMix.rows.every((r) => r.tm !== '202612280100'), JSON.stringify({ n: pStnMix.rows.length, o: pStnMix.otherStation }));
const pNonHour = T.parseAsosHistory([asosRaw('202612280000'), asosRaw('202612280815'), asosRaw('202612280900')]);
check('비정시(08:15) 행 제외 nonHourly 1 · 정시 2행 유지', pNonHour.ok && pNonHour.rows.length === 2 && pNonHour.nonHourly === 1 && pNonHour.rows.every((r) => r.tm.slice(10, 12) === '00'), JSON.stringify({ n: pNonHour.rows.length, nh: pNonHour.nonHourly }));
const pConflict = T.parseAsosHistory([asosRaw('202612280000', { TA: '1.0' }), asosRaw('202612280000', { TA: '5.0' }), asosRaw('202612280000', { TA: '1.0' })]);
check('같은 시각 값 충돌 → conflicts 1 · 같은 값 중복 duplicates 1 · 첫 행(1.0) 덮어쓰지 않음', pConflict.ok && pConflict.rows.length === 1 && pConflict.conflicts === 1 && pConflict.duplicates === 1 && pConflict.rows[0].ta === 1, JSON.stringify({ c: pConflict.conflicts, d: pConflict.duplicates, ta: pConflict.rows[0].ta }));
check('정규화 행에 지점 stn 포함 · 없으면 null', T.normalizeAsosRow(asosRaw('202612280000', { STN_ID: '159' })).stn === 159 && T.normalizeAsosRow(asosRaw('202612280000', { STN_ID: undefined, STN: undefined })).stn === null);
const asosUrl = T.buildAsosUrl('202612010000', '202612312300', 159, FAKE_KEY);
check('ASOS URL: kma_sfctm3.php · tm1·tm2·stn=159·help=0·disp=1·authKey', asosUrl.startsWith('https://apihub.kma.go.kr/api/typ01/url/kma_sfctm3.php?') && asosUrl.includes('tm1=202612010000') && asosUrl.includes('tm2=202612312300') && asosUrl.includes('stn=159') && asosUrl.includes('help=0') && asosUrl.includes('disp=1') && asosUrl.includes('authKey=' + encodeURIComponent(FAKE_KEY)));

RL.resetAll();
process.env.KMA_API_KEY = FAKE_KEY;
const asosJsonResp = (arr, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(arr), json: async () => arr });
try {
  const histBody = [asosRaw('202612280000'), asosRaw('202612280100', { WD: '0', WS: '.2', TA: '-9', HM: '-9' }), asosRaw('202612280200', { WD: '-9', WS: '3.0', WD_GST: '31', WS_GST: '12.3', WS_GST_TM: '0150', TA: '15.0', HM: '40', RN: '2.5', PA: '1010' }), asosRaw('202612280300', { TA: '-9.5', HM: '', PA: '-9', RN: '0' }), asosRaw('202612290000')];
  RL.resetAll();
  stubFetch(async (url) => asosJsonResp(histBody));
  let m = mockRes();
  await handler(reqOf({ mode: 'history', region: 'busan', tm1: '202612280000', tm2: '202612280300' }), m.res);
  let o = m.get();
  const hBodyStr = JSON.stringify(o.body);
  check('history 성공 200 · ok:true · mode:history · configured:true', o.status === 200 && o.body.ok === true && o.body.mode === 'history' && o.body.configured === true);
  check('지역·관측소: 부산(159) · 약 9.2km · 관측 시작 1904-04-09', o.body.region.id === 'busan' && o.body.region.asos.stn === 159 && o.body.station.stn === 159 && o.body.station.name === '부산' && o.body.station.distanceKm === 9.2 && o.body.station.start === '1904-04-09', JSON.stringify(o.body.station));
  check('범위 필터로 202612290000 제외 · count 4', o.body.count === 4 && o.body.rows.length === 4 && o.body.rows.every((r) => r.tm >= '202612280000' && r.tm <= '202612280300'), String(o.body.count));
  check('행 정규화: 첫 행 wd 290·ta -0.1 / 둘째 행 wd null·ws 0.2·ta -9·hm null', o.body.rows[0].wd === 290 && o.body.rows[0].ta === -0.1 && o.body.rows[1].wd === null && o.body.rows[1].ws === 0.2 && o.body.rows[1].ta === -9 && o.body.rows[1].hm === null, JSON.stringify(o.body.rows.slice(0, 2)));
  check('행 정규화: 돌풍 310°·12.3m/s·0150 · 강수 2.5 · 기압 1010', o.body.rows[2].gd === 310 && o.body.rows[2].gs === 12.3 && o.body.rows[2].gt === '0150' && o.body.rows[2].rn === 2.5 && o.body.rows[2].pa === 1010);
  check('range·meta: hours 4 · firstTm·lastTm · source', o.body.range.start === '202612280000' && o.body.range.end === '202612280300' && o.body.range.hours === 4 && o.body.meta.firstTm === '202612280000' && o.body.meta.lastTm === '202612280300' && /kma_sfctm3\.php/.test(o.body.meta.source));
  check('KMA 호출 1회 · stn=159·tm1·tm2·disp=1·authKey', fetchCalls.length === 1 && (() => { const u = new URL(fetchCalls[0]); return u.pathname.endsWith('/kma_sfctm3.php') && u.searchParams.get('stn') === '159' && u.searchParams.get('tm1') === '202612280000' && u.searchParams.get('tm2') === '202612280300' && u.searchParams.get('disp') === '1' && u.searchParams.get('help') === '0' && u.searchParams.get('authKey') === FAKE_KEY; })());
  check('응답·오류에 키 평문 없음', !hBodyStr.includes(FAKE_KEY) && !hBodyStr.includes(encodeURIComponent(FAKE_KEY)));
  check('과거 기간 캐시 public s-maxage=3600 · X-RateLimit-Limit 90', /s-maxage=3600/.test(o.headers['cache-control'] || '') && o.headers['x-ratelimit-limit'] === '90', `${o.headers['cache-control']} / ${o.headers['x-ratelimit-limit']}`);
  check('RL 규칙 kma-weather-history 분당 90 · 일 3000 (실시간과 분리)', RL.RULES['kma-weather-history'] && RL.RULES['kma-weather-history'].perMin === 90 && RL.RULES['kma-weather-history'].perDay === 3000 && RL.RULES['kma-weather'].perMin === 60);

  /* 현재가 포함되면 no-store + tm2 미래 → 현재 정시로 보정 */
  RL.resetAll();
  const nowK = T.kstHourKey(Date.now());
  const back2 = T.dateAndHour(nowK.slice(0, 8), Number(nowK.slice(8, 10)) - 2);
  const fut2 = T.dateAndHour(nowK.slice(0, 8), Number(nowK.slice(8, 10)) + 2);
  stubFetch(async () => asosJsonResp([asosRaw(back2.date + back2.time)]));
  m = mockRes();
  await handler(reqOf({ mode: 'history', region: 'seoul', tm1: back2.date + back2.time, tm2: fut2.date + fut2.time }), m.res);
  o = m.get();
  check('tm2 미래 → 현재 정시로 보정 · 현재 포함 범위 no-store', o.status === 200 && o.body.range.end === nowK && /no-store/.test(o.headers['cache-control'] || ''), `${o.body && o.body.range && o.body.range.end} / ${o.headers['cache-control']}`);

  /* stn 직접 지정 · 빈 배열(자료 없음) */
  RL.resetAll();
  stubFetch(async () => asosJsonResp([asosRaw('202612280000', { STN_ID: '108' })]));
  m = mockRes();
  await handler(reqOf({ mode: 'history', stn: '108', tm1: '202612280000', tm2: '202612280300' }), m.res);
  o = m.get();
  check('stn=108 직접 지정 → 200 · region null · station 108 서울 · count 1', o.status === 200 && o.body.ok === true && o.body.region === null && o.body.station.stn === 108 && o.body.station.name === '서울' && o.body.count === 1);
  RL.resetAll();
  stubFetch(async () => asosJsonResp([]));
  m = mockRes();
  await handler(reqOf({ mode: 'history', region: 'busan', tm1: '202001010000', tm2: '202001020000' }), m.res);
  o = m.get();
  check('빈 배열(관측 전 기간) → 200 ok · rows [] · count 0', o.status === 200 && o.body.ok === true && Array.isArray(o.body.rows) && o.body.rows.length === 0 && o.body.count === 0);

  /* 신규: 예상 밖 스키마 → 0행 ok:true 가 아니라 502 unexpected_schema */
  RL.resetAll();
  stubFetch(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ unexpected: true }) }));
  m = mockRes();
  await handler(reqOf({ mode: 'history', region: 'busan', tm1: '202612280000', tm2: '202612280300' }), m.res);
  o = m.get();
  check('예상 밖 응답 스키마(객체) → 502 unexpected_schema (0행 ok:true 아님)', o.status === 502 && o.body.ok === false && o.body.error === 'unexpected_schema' && !JSON.stringify(o.body).includes(FAKE_KEY), JSON.stringify({ s: o.status, e: o.body && o.body.error }));

  /* 신규: 지점 섞임 · 시각 충돌 → meta에 기록하고 걸러냄 */
  RL.resetAll();
  stubFetch(async () => asosJsonResp([asosRaw('202612280000', { STN_ID: '159' }), asosRaw('202612280000', { STN_ID: '159', TA: '9.9' }), asosRaw('202612280100', { STN_ID: '108' }), asosRaw('202612280200', { STN_ID: '159' }), asosRaw('202612280215', { STN_ID: '159' })]));
  m = mockRes();
  await handler(reqOf({ mode: 'history', region: 'busan', tm1: '202612280000', tm2: '202612280300' }), m.res);
  o = m.get();
  check('handler: 다른 지점 1행 제외(otherStation 1) · 비정시 1행 제외(nonHourly 1) · 같은 시각 충돌 1(conflicts 1, 첫 행 TA -0.1 유지)', o.status === 200 && o.body.count === 2 && o.body.meta.otherStation === 1 && o.body.meta.nonHourly === 1 && o.body.meta.conflicts === 1 && o.body.meta.duplicates === 0 && o.body.rows[0].tm === '202612280000' && o.body.rows[0].ta === -0.1 && o.body.rows.every((r) => r.stn === 159), JSON.stringify({ count: o.body.count, meta: { o: o.body.meta.otherStation, nh: o.body.meta.nonHourly, c: o.body.meta.conflicts }, ta: o.body.rows[0] && o.body.rows[0].ta }));

  /* 요청 검증 오류 */
  RL.resetAll();
  stubFetch(async () => { throw new Error('should not be called'); });
  const qErr = async (q) => { const mm = mockRes(); await handler(reqOf(Object.assign({ mode: 'history', region: 'busan' }, q)), mm.res); return mm.get(); };
  o = await qErr({ tm1: '202612280000' });
  check('tm2 없음 → 400 missing_range', o.status === 400 && o.body.error === 'missing_range');
  o = await qErr({ tm1: '2026122', tm2: '202612280300' });
  check('tm1 형식 오류 → 400 invalid_tm1', o.status === 400 && o.body.error === 'invalid_tm1');
  o = await qErr({ tm1: '202612280000', tm2: '202613990000' });
  check('tm2 달력 오류 → 400 invalid_tm2', o.status === 400 && o.body.error === 'invalid_tm2');
  o = await qErr({ tm1: '202612290000', tm2: '202612280000' });
  check('tm1 > tm2 → 400 invalid_range', o.status === 400 && o.body.error === 'invalid_range');
  o = await qErr({ tm1: '202611010000', tm2: '202612032300' });
  check('32일 범위(>31일) → 400 range_too_long', o.status === 400 && o.body.error === 'range_too_long' && /31일/.test(o.body.message || ''));
  o = await qErr({ tm1: '209901010000', tm2: '209901310000' });
  check('미래 시작 시각 → 400 range_future', o.status === 400 && o.body.error === 'range_future');
  o = await qErr({ region: 'no-such', tm1: '202612280000', tm2: '202612280300' });
  check('모르는 지역 → 400 unknown_region', o.status === 400 && o.body.error === 'unknown_region');
  o = await qErr({ region: undefined, stn: '999', tm1: '202612280000', tm2: '202612280300' });
  check('없는 관측소 번호 → 400 unknown_station', o.status === 400 && o.body.error === 'unknown_station');
  o = await qErr({ region: undefined, nx: '10', ny: '10', tm1: '202612280000', tm2: '202612280300' });
  check('ASOS 매핑 없는 미등록 격자 → 400 station_unavailable', o.status === 400 && o.body.error === 'station_unavailable');
  check('검증 오류 시 KMA 호출 0회', fetchCalls.length === 0, String(fetchCalls.length));

  /* 미설정 */
  RL.resetAll();
  const savedKey = process.env.KMA_API_KEY;
  delete process.env.KMA_API_KEY;
  stubFetch(async () => { throw new Error('should not be called'); });
  m = mockRes();
  await handler(reqOf({ mode: 'history', region: 'busan', tm1: '202612280000', tm2: '202612280300' }), m.res);
  o = m.get();
  check('KMA_API_KEY 미설정 → 200 configured:false · region·station 포함 · 호출 0', o.status === 200 && o.body.ok === false && o.body.configured === false && o.body.error === 'not_configured' && o.body.station.stn === 159 && fetchCalls.length === 0);
  process.env.KMA_API_KEY = savedKey;

  /* KMA 상위 오류 */
  const qOk = { mode: 'history', region: 'busan', tm1: '202612280000', tm2: '202612280300' };
  RL.resetAll();
  stubFetch(async () => ({ ok: false, status: 403, text: async () => '{"result":{"status":403,"message":"활용신청이 필요"}}' }));
  m = mockRes(); await handler(reqOf(qOk), m.res); o = m.get();
  check('KMA HTTP 403 → 502 upstream_auth (키 미노출)', o.status === 502 && o.body.error === 'upstream_auth' && !JSON.stringify(o.body).includes(FAKE_KEY));
  RL.resetAll();
  stubFetch(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ result: { status: 403, message: '활용신청이 필요' } }) }));
  m = mockRes(); await handler(reqOf(qOk), m.res); o = m.get();
  check('KMA result.status 403 → 502 upstream_auth', o.status === 502 && o.body.error === 'upstream_auth');
  RL.resetAll();
  stubFetch(async () => ({ ok: false, status: 500, text: async () => 'oops' }));
  m = mockRes(); await handler(reqOf(qOk), m.res); o = m.get();
  check('KMA HTTP 500 → 502 upstream_http', o.status === 502 && o.body.error === 'upstream_http');
  RL.resetAll();
  stubFetch(async () => { throw new TypeError('fetch failed'); });
  m = mockRes(); await handler(reqOf(qOk), m.res); o = m.get();
  check('네트워크 오류 → 502 upstream_network (주소·키 미노출)', o.status === 502 && o.body.error === 'upstream_network' && !JSON.stringify(o.body).includes('apihub') && !JSON.stringify(o.body).includes(FAKE_KEY));
  RL.resetAll();
  stubFetch(async () => ({ ok: true, status: 200, text: async () => '<html>not json</html>' }));
  m = mockRes(); await handler(reqOf(qOk), m.res); o = m.get();
  check('JSON 아님 → 502 upstream_parse', o.status === 502 && o.body.error === 'upstream_parse');
  /* 타임아웃(짧은 제한으로 실제 대기 없이 확인) */
  stubFetch((url, opts) => new Promise((resolve, reject) => {
    if (opts && opts.signal) opts.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
  }));
  let toErr = null;
  try { await T.fetchAsosRange('202612280000', '202612280300', '159', FAKE_KEY, 40); } catch (e) { toErr = e; }
  check('타임아웃(40ms 제한) → upstream_timeout', toErr && toErr.code === 'upstream_timeout', toErr && toErr.code);
  check('HISTORY_MAX_SPAN_HOURS 743 · HISTORY_FETCH_TIMEOUT_MS 10000', T.HISTORY_MAX_SPAN_HOURS === 743 && T.HISTORY_FETCH_TIMEOUT_MS === 10000);
} finally {
  globalThis.fetch = origFetch;
  if (origKey === undefined) delete process.env.KMA_API_KEY; else process.env.KMA_API_KEY = origKey;
}

/* ============================================================================ */
section('10) 과거 이력 프론트 순수 함수 — 수집 계획 · 풍향 가드 · 통계 · CSV · XLSX');
const HNOW = Date.parse('2026-12-29T14:18:11+09:00');
check('프리셋 8종(최근 7일·30일·1년·3년·5년·10년·20년·직접 지정)', HKMA.HISTORY_PRESETS.map((p) => p.key).join(',') === '7d,30d,1y,3y,5y,10y,20y,custom' && HKMA.HISTORY_PRESETS.length === 8);
const pl7 = HKMA.buildHistoryPlan({ preset: '7d', nowMs: HNOW });
check('7일: 2026.12.23 00:00 ~ 12.29 13:00 · 1구간', pl7.ok && pl7.total === 1 && pl7.unit === '구간' && pl7.chunks[0].tm1 === '202612230000' && pl7.chunks[0].tm2 === '202612291300');
const pl30 = HKMA.buildHistoryPlan({ preset: '30d', nowMs: HNOW });
check('30일: 2026.11.30 00:00 ~ 12.29 13:00 · 1구간 (≤30일)', pl30.ok && pl30.total === 1 && pl30.chunks[0].tm1 === '202611300000' && pl30.chunks[0].tm2 === '202612291300');
const pl1y = HKMA.buildHistoryPlan({ preset: '1y', nowMs: HNOW });
check('1년: 최근 12개월(2026-01-01 ~ 2026-12-29 13:00) · 12개월/12청크', pl1y.ok && pl1y.total === 12 && pl1y.unit === '개월' && pl1y.chunks[0].tm1 === '202601010000' && pl1y.chunks[0].tm2 === '202601312300' && pl1y.chunks[11].tm1 === '202612010000' && pl1y.chunks[11].tm2 === '202612291300', `${pl1y.startLabel} ~ ${pl1y.endLabel}`);
const pl3y = HKMA.buildHistoryPlan({ preset: '3y', nowMs: HNOW });
const pl5y = HKMA.buildHistoryPlan({ preset: '5y', nowMs: HNOW });
const pl10y = HKMA.buildHistoryPlan({ preset: '10y', nowMs: HNOW });
const pl20y = HKMA.buildHistoryPlan({ preset: '20y', nowMs: HNOW });
check('3년 36 · 5년 60 · 10년 120 · 20년 240개월', pl3y.total === 36 && pl5y.total === 60 && pl10y.total === 120 && pl20y.total === 240);
check('10년 시작 2017-01 · 20년 시작 2007-01 (지금 달 포함 12N개월)', pl10y.chunks[0].tm1 === '201701010000' && pl20y.chunks[0].tm1 === '200701010000' && pl10y.chunks[119].tm2 === '202612291300');
const spanOk = [pl7, pl30, pl1y, pl3y, pl5y, pl10y, pl20y].every((pl) => pl.chunks.every((c) => {
  const toMs = (k) => Date.UTC(+k.slice(0, 4), +k.slice(4, 6) - 1, +k.slice(6, 8), +k.slice(8, 10), +k.slice(10, 12));
  const h = (toMs(c.tm2) - toMs(c.tm1)) / 3600000 + 1;
  return h >= 1 && h <= 744;
}));
check('모든 청크 1회 최대 744시간(31일) 이내', spanOk);
const contigOk = [pl1y, pl10y, pl20y].every((pl) => {
  const toMs = (k) => Date.UTC(+k.slice(0, 4), +k.slice(4, 6) - 1, +k.slice(6, 8), +k.slice(8, 10), +k.slice(10, 12));
  return pl.chunks.every((c, i) => i === 0 || toMs(c.tm1) - toMs(pl.chunks[i - 1].tm2) === 3600000);
});
check('청크가 빈틈·겹침 없이 이어진다', contigOk);

/* 관측소 관측 개시일(start) 이전 기간 자동 트리밍 (신규) */
const plTrim30 = HKMA.buildHistoryPlan({ preset: '30d', nowMs: HNOW, stationStart: '2026-12-10' });
check('개시일 트리밍 30일: 2026-12-10 이후만 → 시작 202612100000 · trimmedBefore', plTrim30.ok && plTrim30.startKey === '202612100000' && plTrim30.chunks.length === 1 && plTrim30.chunks[0].tm1 === '202612100000' && plTrim30.chunks[0].tm2 === '202612291300' && plTrim30.trimmedBefore === true && plTrim30.stationStart === '2026-12-10', JSON.stringify({ s: plTrim30.startKey, c: plTrim30.chunks }));
const plTrim1y = HKMA.buildHistoryPlan({ preset: '1y', nowMs: HNOW, stationStart: '2026-11-15' });
check('개시일 트리밍 1년: 2026-11-15~11-30 첫 조각 + 12월 = 2청크', plTrim1y.ok && plTrim1y.total === 2 && plTrim1y.chunks[0].tm1 === '202611150000' && plTrim1y.chunks[0].tm2 === '202611302300' && plTrim1y.chunks[1].tm1 === '202612010000' && plTrim1y.startKey === '202611150000' && plTrim1y.trimmedBefore === true, JSON.stringify(plTrim1y.chunks));
const plTrimNone = HKMA.buildHistoryPlan({ preset: '1y', nowMs: HNOW, stationStart: '1907-10-01' });
check('개시일이 기간보다 이전이면 트리밍 없음(1년 12청크 그대로)', plTrimNone.total === 12 && plTrimNone.trimmedBefore === false && plTrimNone.startKey === '202601010000');
const plTrimAll = HKMA.buildHistoryPlan({ preset: '7d', nowMs: HNOW, stationStart: '2026-12-30' });
check('개시일이 조회 기간 이후 → 계획 없음(관측 개시일 안내)', plTrimAll.ok === false && /관측 개시일/.test(plTrimAll.error), plTrimAll.error);
const plTrimCustom = HKMA.buildHistoryPlan({ preset: 'custom', start: '2020-01-01', end: '2021-08-31', nowMs: HNOW, stationStart: '2021-06-15' });
check('개시일 트리밍 직접 지정: 2021-06-15 ~ 2021-08-31 3청크', plTrimCustom.ok && plTrimCustom.total === 3 && plTrimCustom.chunks[0].tm1 === '202106150000' && plTrimCustom.chunks[0].tm2 === '202106302300' && plTrimCustom.chunks[2].tm2 === '202108312300', JSON.stringify(plTrimCustom.chunks));
check('청크 라벨 YYYY-MM (1년 첫 달 2026-01 · 끝 2026-12)', pl1y.chunks[0].label === '2026-01' && pl1y.chunks[11].label === '2026-12');
const plC = HKMA.buildHistoryPlan({ preset: 'custom', start: '2026-01-15', end: '2026-03-10', nowMs: HNOW });
check('직접 지정 1.15~3.10 → 3청크(1.15~1.31·2월 전체·3.1~3.10 23:00)', plC.ok && plC.total === 3 && plC.chunks[0].tm1 === '202601150000' && plC.chunks[0].tm2 === '202601312300' && plC.chunks[1].tm1 === '202602010000' && plC.chunks[1].tm2 === '202602282300' && plC.chunks[2].tm1 === '202603010000' && plC.chunks[2].tm2 === '202603102300');
const plCToday = HKMA.buildHistoryPlan({ preset: 'custom', start: '2026-11-01', end: '2026-12-29', nowMs: HNOW });
check('직접 지정 종료일=오늘 → 현재 완료 정시(13:00)까지', plCToday.ok && plCToday.chunks[plCToday.chunks.length - 1].tm2 === '202612291300');
check('직접 지정 검증: 누락·역전·미래·너무 김', (() => {
  const e1 = HKMA.buildHistoryPlan({ preset: 'custom', start: '', end: '2026-12-29', nowMs: HNOW });
  const e2 = HKMA.buildHistoryPlan({ preset: 'custom', start: '2026-12-30', end: '2026-12-29', nowMs: HNOW });
  const e3 = HKMA.buildHistoryPlan({ preset: 'custom', start: '2026-12-29', end: '2027-01-02', nowMs: HNOW });
  const e4 = HKMA.buildHistoryPlan({ preset: 'custom', start: '2005-01-01', end: '2026-12-29', nowMs: HNOW });
  return !e1.ok && /지정/.test(e1.error) && !e2.ok && /늦습니다/.test(e2.error) && !e3.ok && /오늘 이후/.test(e3.error) && !e4.ok && /최대 20년/.test(e4.error);
})());

/* 풍향 가드 */
const hCalm = { tm: '202601010100', ta: 0.4, hm: 55, wd: 290, ws: 0.2 };
const hUnk = { tm: '202601010200', ta: 5, hm: null, wd: null, ws: 4.0 };
const hOk = { tm: '202601010000', ta: -9, hm: 60, wd: 290, ws: 3.7 };
check('histWindState: 정온(0.2m/s) → calm · wd null(4m/s) → unknown · 정상 → ok', HKMA.histWindState(hCalm) === 'calm' && HKMA.histWindState(hUnk) === 'unknown' && HKMA.histWindState(hOk) === 'ok');
check('histWindLabel/DownwindLabel: 정상 서북서풍·동남동쪽 / 정온(무풍) / 관측 불가', HKMA.histWindLabel(hOk) === '서북서풍' && HKMA.histDownwindLabel(hOk) === '동남동쪽' && HKMA.histWindLabel(hCalm) === '정온(무풍)' && HKMA.histDownwindLabel(hCalm) === '정온(무풍)' && HKMA.histWindLabel(hUnk) === '관측 불가' && HKMA.histDownwindLabel(hUnk) === '관측 불가');
const vOk = HKMA.historyRowValues(hOk, '부산(159)');
const vCalm = HKMA.historyRowValues(hCalm, '부산(159)');
const vUnk = HKMA.historyRowValues(hUnk, '부산(159)');
check('CSV 행 값 정상: 풍향 290·서북서풍·풍하 110·동남동쪽·상태 정상', vOk[4] === 290 && vOk[5] === '서북서풍' && vOk[7] === 110 && vOk[8] === '동남동쪽' && vOk[14] === '정상', JSON.stringify(vOk));
check('CSV 행 값 정온: 풍향도 공란·16방위 정온(무풍)·풍하도 공란', vCalm[4] === '' && vCalm[5] === '정온(무풍)' && vCalm[7] === '' && vCalm[8] === '정온(무풍)' && vCalm[14] === '정온(무풍)');
check('CSV 행 값 관측 불가: 풍향도 공란·16방위 관측 불가·풍속 4 보존', vUnk[4] === '' && vUnk[5] === '관측 불가' && vUnk[7] === '' && vUnk[8] === '관측 불가' && vUnk[6] === 4 && vUnk[14] === '관측 불가');
check('CSV 행 값 기온 -9 보존 · 돌풍 방향/시각 표기', HKMA.historyRowValues({ tm: '202601010300', ta: -9, hm: 70, wd: 290, ws: 4, gd: 310, gs: 12.3, gt: '0250', rn: 0, pa: 1010 }, '부산(159)')[2] === -9 && HKMA.historyRowValues({ tm: '202601010300', ta: -9, hm: 70, wd: 290, ws: 4, gd: 310, gs: 12.3, gt: '0250', rn: 0, pa: 1010 }, '부산(159)')[10] === '북서풍' && HKMA.historyRowValues({ tm: '202601010300', ta: -9, hm: 70, wd: 290, ws: 4, gd: 310, gs: 12.3, gt: '0250', rn: 0, pa: 1010 }, '부산(159)')[11] === '02:50');

/* 장기 통계 */
const histRows = [
  { tm: '202601010000', ta: -9, hm: 60, wd: 290, ws: 3.7, gd: null, gs: null, gt: null, rn: null, pa: 1013.8 },
  { tm: '202601010100', ta: 0.4, hm: 55, wd: 0, ws: 0.2, gd: null, gs: null, gt: null, rn: null, pa: 1013.2 },
  { tm: '202601010200', ta: 5.0, hm: null, wd: null, ws: null, gd: null, gs: null, gt: null, rn: 2.5, pa: null },
  { tm: '202601010300', ta: -0.2, hm: 70, wd: null, ws: 4.0, gd: 310, gs: 12.3, gt: '0250', rn: 0, pa: 1010 },
  { tm: '202601010400', ta: null, hm: null, wd: null, ws: null, gd: null, gs: null, gt: null, rn: null, pa: null }
];
const hs = HKMA.computeHistorySummary(histRows);
check('요약: 총 5행 · 유효 4 · 결측 1', hs.count === 5 && hs.validCount === 4 && hs.missingCount === 1, JSON.stringify({ c: hs.count, v: hs.validCount }));
check('요약 기온: 최저 -9 · 최고 5 · 평균 -0.9 (최저 00:00·최고 02:00)', hs.temp.min === -9 && hs.temp.max === 5 && hs.temp.avg === -0.9 && hs.temp.minTm === '202601010000' && hs.temp.maxTm === '202601010200', JSON.stringify(hs.temp));
check('요약 습도: 최소 55 · 최대 70 · 평균 61.7', hs.humidity.min === 55 && hs.humidity.max === 70 && hs.humidity.avg === 61.7);
check('요약 바람: 최대 4.0m/s·돌풍 12.3m/s(북서풍·0250) · 정온 1시간(33.3%) · 관측 불가 3시간', hs.wind.maxSpeed === 4 && hs.wind.maxGust === 12.3 && hs.wind.maxGustDir === '북서풍' && hs.wind.maxGustGt === '0250' && hs.wind.calmCount === 1 && hs.wind.calmPct === 33.3 && hs.wind.okCount === 1 && hs.wind.unknownCount === 3, JSON.stringify({ w: hs.wind.maxSpeed, g: hs.wind.maxGust, calm: hs.wind.calmPct, unk: hs.wind.unknownCount }));
check('요약 최다 풍향 서북서풍(100%) · 최다 풍하방향 동남동쪽', hs.wind.topDir.label === '서북서풍' && hs.wind.topDir.pct === 100 && hs.wind.topDownwind.label === '동남동쪽');
check('요약 강수: 총 2.5mm · 일최대 2.5mm(20260101) · 강수 1시간', hs.precip.totalMm === 2.5 && hs.precip.maxDailyMm === 2.5 && hs.precip.maxDailyDate === '20260101' && hs.precip.wetHours === 1);
check('혼합 rn: 유효 2건(rn 2.5·0) / 결측 3건(0mm로 섞지 않음)', hs.precip.count === 2 && hs.precip.missingCount === 3 && hs.precip.observed === true, JSON.stringify({ c: hs.precip.count, m: hs.precip.missingCount }));

/* 강수량 rn:null(결측) vs 0mm 구분 · 최다 풍향 동률 */
const noRainRows = [
  { tm: '202601010000', ta: 1, hm: 50, wd: 90, ws: 2, gd: null, gs: null, gt: null, rn: null, pa: 1013 },
  { tm: '202601010100', ta: 1, hm: 50, wd: null, ws: 0.1, gd: null, gs: null, gt: null, rn: null, pa: 1013 }
];
const hsNoRain = HKMA.computeHistorySummary(noRainRows);
check('모든 행 rn:null → 강수 관측 불가(observed false · totalMm null · maxDailyMm null · 유효 0 / 결측 2) · 0mm 아님', hsNoRain.precip.observed === false && hsNoRain.precip.totalMm === null && hsNoRain.precip.maxDailyMm === null && hsNoRain.precip.count === 0 && hsNoRain.precip.missingCount === 2, JSON.stringify(hsNoRain.precip));
const linesNoRain = HKMA.histSummaryLines(hsNoRain, { stationLabel: 'x' });
check('요약 시트: 총 강수량·일 최대 강수량 「강수 관측 불가」 · 유효 0건 / 결측 2건 표기', linesNoRain.some((l) => l[0] === '총 강수량(mm)' && l[1] === '강수 관측 불가' && /유효 0건/.test(l[2]) && /결측 2건/.test(l[2])) && linesNoRain.some((l) => l[0] === '일 최대 강수량(mm)' && l[1] === '강수 관측 불가'), JSON.stringify(linesNoRain.filter((l) => /강수량/.test(l[0]))));
const hsZero = HKMA.computeHistorySummary(noRainRows.map((r) => Object.assign({}, r, { rn: 0 })));
check('모든 행 rn:0 → 강수 0mm(관측됨 · totalMm 0 · maxDailyMm 0 · 결측 0) — null 과 구분', hsZero.precip.observed === true && hsZero.precip.totalMm === 0 && hsZero.precip.maxDailyMm === 0 && hsZero.precip.count === 2 && hsZero.precip.missingCount === 0, JSON.stringify(hsZero.precip));
const tieRows = [
  { tm: '202601010000', ta: 1, hm: 50, wd: 0, ws: 3, gd: null, gs: null, gt: null, rn: 0, pa: 1013 },
  { tm: '202601010100', ta: 1, hm: 50, wd: 0, ws: 3, gd: null, gs: null, gt: null, rn: 0, pa: 1013 },
  { tm: '202601010200', ta: 1, hm: 50, wd: 180, ws: 3, gd: null, gs: null, gt: null, rn: 0, pa: 1013 },
  { tm: '202601010300', ta: 1, hm: 50, wd: 180, ws: 3, gd: null, gs: null, gt: null, rn: 0, pa: 1013 },
  { tm: '202601010400', ta: 1, hm: 50, wd: 90, ws: 3, gd: null, gs: null, gt: null, rn: 0, pa: 1013 }
];
const hsTie = HKMA.computeHistorySummary(tieRows);
check('최다 풍향 동률(북 2·남 2·동 1 / 유효 5) → 「북풍·남풍 (동률)」 · tie true · tieCount 2 · pct 40 · 첫 방향 단독 1위 아님', hsTie.wind.topDir.tie === true && hsTie.wind.topDir.tieCount === 2 && hsTie.wind.topDir.label === '북풍·남풍 (동률)' && hsTie.wind.topDir.count === 2 && hsTie.wind.topDir.pct === 40 && hsTie.wind.topDir.idxs.join(',') === '0,8', JSON.stringify(hsTie.wind.topDir));
check('동률 최다 풍하방향 → 「남쪽·북쪽 (동률)」 · tie true', hsTie.wind.topDownwind.tie === true && hsTie.wind.topDownwind.label === '남쪽·북쪽 (동률)' && hsTie.wind.topDownwind.tieCount === 2, JSON.stringify(hsTie.wind.topDownwind));
const tieLines = HKMA.histSummaryLines(hsTie, {});
check('요약 시트 동률 → 값에 "(동률)" · "단정하지 말 것" 안내', tieLines.some((l) => l[0] === '최다 풍향' && l[1] === '북풍·남풍 (동률)' && /동률/.test(l[2]) && /단정하지 말 것/.test(l[2])), JSON.stringify(tieLines.find((l) => l[0] === '최다 풍향')));
check('단일 최다 풍향은 기존대로 tie:false · pct 100', hs.wind.topDir.tie === false && hs.wind.topDir.tieCount === 1 && hs.wind.topDir.label === '서북서풍' && hs.wind.topDownwind.tie === false);
check('빈 데이터 요약: count 0 · null 온도 · 강수 관측 불가(null) · 정온 비율 null', (() => { const e = HKMA.computeHistorySummary([]); return e.count === 0 && e.temp.avg === null && e.wind.calmPct === null && e.precip.totalMm === null && e.precip.maxDailyMm === null && e.precip.observed === false; })());
const hsLines = HKMA.histSummaryLines(hs, { stationLabel: '부산(159)', startLabel: 'a', endLabel: 'b' });
check('요약 시트 행(17줄)에 기온·습도·풍속·돌풍·풍향·정온·강수 포함', hsLines.length === 16 && hsLines.some((l) => l[0] === '최대 돌풍(m/s)' && l[1] === 12.3) && hsLines.some((l) => l[0] === '정온(무풍) 비율(%)' && l[1] === 33.3) && hsLines.some((l) => l[0] === '일 최대 강수량(mm)' && l[1] === 2.5), String(hsLines.length));

/* CSV */
const hCsv = HKMA.buildHistoryCsv(histRows, { stationLabel: '부산(159)' });
const hCsvLines = hCsv.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
check('이력 CSV: BOM · 헤더 15열 · 5행+헤더', hCsv.charCodeAt(0) === 0xFEFF && hCsvLines.length === 6 && hCsvLines[0].split(',').length === 15 && hCsvLines[0].startsWith('관측시각(KST),관측소,기온(°C),상대습도(%),풍향(도),풍향(16방위),풍속(m/s),풍하방향(도),풍하방향(16방위)'));
check('이력 CSV: 정온 행 풍향 도 공란·「정온(무풍)」 / 관측 불가 행 구분', hCsvLines[2].includes(',정온(무풍),0.2,,정온(무풍),') && hCsvLines[3].includes(',관측 불가,,,관측 불가,') && hCsvLines[1].includes('서북서풍') && hCsvLines[1].includes('동남동쪽'));
check('이력 CSV: 행 수와 부분 생성 일치(1,000행 묶음)', (() => { const big = new Array(1500).fill(histRows[0]); const parts = HKMA.historyCsvParts(big, { stationLabel: '부산(159)' }); return parts.length === 3 && HKMA.buildHistoryCsv(big, { stationLabel: '부산(159)' }).replace(/^\uFEFF/, '').trimEnd().split('\r\n').length === 1501; })());

/* XLSX */
const hSheets = HKMA.buildHistoryXlsxSheets(histRows, hs, { stationLabel: '부산(159)', startLabel: 'a', endLabel: 'b' });
check('이력 XLSX: 시트 2개(요약·시간자료) · 시간자료 6행×15열', hSheets.length === 2 && hSheets[0].name === '요약' && hSheets[1].name === '시간자료' && hSheets[1].rows.length === 6 && hSheets[1].cols.length === 15, JSON.stringify(hSheets.map((x) => x.name)));
check('이력 XLSX 요약 시트: 평균 기온 -0.9 · 최대 돌풍 12.3 · 정온 비율 33.3', hSheets[0].rows.some((r) => r[0] === '평균 기온(°C)' && r[1] === -0.9) && hSheets[0].rows.some((r) => r[0] === '최대 돌풍(m/s)' && r[1] === 12.3) && hSheets[0].rows.some((r) => r[0] === '정온(무풍) 비율(%)' && r[1] === 33.3));
const hXb = HKX.buildWorkbook(hSheets);
check('이력 XLSX ZIP 서명 유효 · 요약/시간자료 시트 이름 포함', hXb[0] === 0x50 && hXb[1] === 0x4B && hXb.length > 2000 && new TextDecoder('utf-8').decode(hXb).includes('name="시간자료"'));
check('Excel 상한 30,000행 · 초과 시 시트 생성 null', HKMA.HISTORY_EXCEL_MAX_ROWS === 30000 && HKMA.buildHistoryXlsxSheets(new Array(30001).fill(histRows[0]), hs, { stationLabel: '부산(159)' }) === null);
check('이력 파일명: 기상이력_부산_20260101-20261229.csv/.xlsx', HKMA.historyFilenameOf({ region: { id: 'busan', name: '부산' }, station: { stn: 159, name: '부산' }, range: { start: '202601010000', end: '202612291300' } }, 'csv') === '기상이력_부산_20260101-20261229.csv' && HKMA.historyFilenameOf({ region: { id: 'busan', name: '부산' }, range: { start: '202601010000', end: '202612291300' } }, 'xlsx') === '기상이력_부산_20260101-20261229.xlsx');

/* ============================================================================ */
section('11) 릴리 엣지 4건 보완 — 한도 HTTP 일관화 · 수집 커버리지 분리 · 레거시 unknown · 내보내기 메타');

/* 11-a) API 한도 오류 HTTP 일관화 — history upstream_rate_limit 은 429, 구 503 코드도 UI 가 한도로 인식 */
RL.resetAll();
process.env.KMA_API_KEY = FAKE_KEY;
try {
  RL.resetAll();
  stubFetch(async () => ({ ok: false, status: 429, text: async () => 'too many requests' }));
  let m = mockRes();
  await handler(reqOf({ mode: 'history', region: 'busan', tm1: '202612280000', tm2: '202612280300' }), m.res);
  let o = m.get();
  check('history KMA HTTP 429 → HTTP 429 upstream_rate_limit · Retry-After 60 (구 503 아님) · 키 미노출', o.status === 429 && o.body.ok === false && o.body.error === 'upstream_rate_limit' && o.headers['retry-after'] === '60' && /no-store/.test(o.headers['cache-control'] || '') && !JSON.stringify(o.body).includes(FAKE_KEY), JSON.stringify({ s: o.status, e: o.body && o.body.error, ra: o.headers['retry-after'] }));

  RL.resetAll();
  stubFetch(async () => ({ ok: false, status: 429, json: async () => ({}) }));
  m = mockRes();
  await handler(reqOf({ region: 'busan' }), m.res);
  o = m.get();
  check('실시간 KMA HTTP 429 → HTTP 429 upstream_rate_limit · Retry-After 60 · 키 미노출', o.status === 429 && o.body.ok === false && o.body.error === 'upstream_rate_limit' && o.headers['retry-after'] === '60' && !JSON.stringify(o.body).includes(FAKE_KEY), JSON.stringify({ s: o.status, e: o.body && o.body.error }));

  /* RL.guard 한도 코드/HTTP: daily_cap_reached(503) · daily_limit(429) */
  RL.resetAll();
  const savedCap = process.env.AI_GLOBAL_DAILY_CAP;
  process.env.AI_GLOBAL_DAILY_CAP = '1';
  let g1m = mockRes(); const g1 = RL.guard(reqOf({ headers: { 'x-forwarded-for': '10.9.8.1' } }), g1m.res, 'kma-weather-history');
  let g2m = mockRes(); const g2 = RL.guard(reqOf({ headers: { 'x-forwarded-for': '10.9.8.2' } }), g2m.res, 'kma-weather-history');
  const g2o = g2m.get();
  if (savedCap === undefined) delete process.env.AI_GLOBAL_DAILY_CAP; else process.env.AI_GLOBAL_DAILY_CAP = savedCap;
  check('전역 일일 상한 → HTTP 503 · error daily_cap_reached · Retry-After', g1.ok === true && g2.ok === false && g2.status === 503 && g2o.body.error === 'daily_cap_reached' && !!g2o.headers['retry-after'], JSON.stringify({ s: g2o.status, e: g2o.body && g2o.body.error }));

  RL.resetAll();
  const ruleH = RL.RULES['kma-weather-history'];
  const savedPerDay = ruleH.perDay;
  ruleH.perDay = 1;
  let d1m = mockRes(); const d1 = RL.guard(reqOf({ headers: { 'x-forwarded-for': '10.9.8.3' } }), d1m.res, 'kma-weather-history');
  let d2m = mockRes(); const d2 = RL.guard(reqOf({ headers: { 'x-forwarded-for': '10.9.8.3' } }), d2m.res, 'kma-weather-history');
  ruleH.perDay = savedPerDay;
  const d2o = d2m.get();
  check('기능 일일 한도 → HTTP 429 · error daily_limit · Retry-After', d1.ok === true && d2.ok === false && d2.status === 429 && d2o.body.error === 'daily_limit' && !!d2o.headers['retry-after'], JSON.stringify({ s: d2o.status, e: d2o.body && d2o.body.error }));
} finally {
  globalThis.fetch = origFetch;
  if (origKey === undefined) delete process.env.KMA_API_KEY; else process.env.KMA_API_KEY = origKey;
  RL.resetAll();
}

/* 11-b) 한도 오류 분류 일관성 (HTTP 429/503 + 코드) */
check('limitErrorKindOf: daily_cap_reached·daily_limit → daily_quota (즉시 중단·행 보존)', HKMA.limitErrorKindOf(503, 'daily_cap_reached') === 'daily_quota' && HKMA.limitErrorKindOf(429, 'daily_limit') === 'daily_quota');
check('limitErrorKindOf: 확인된 한도(upstream_rate_limit 429/503 구 API 포함·rate_limited·코드 없는 HTTP 429) → rate_limit (대기·재시도)', HKMA.limitErrorKindOf(503, 'upstream_rate_limit') === 'rate_limit' && HKMA.limitErrorKindOf(429, 'upstream_rate_limit') === 'rate_limit' && HKMA.limitErrorKindOf(429, 'rate_limited') === 'rate_limit' && HKMA.limitErrorKindOf(429, '') === 'rate_limit');
check('limitErrorKindOf: 일반 503(한도 코드 없음: http_503·upstream_http)은 rate_limit 아님 · 502 upstream_auth·400 invalid_range·500 도 한도 아님', HKMA.limitErrorKindOf(503, 'http_503') === '' && HKMA.limitErrorKindOf(503, 'upstream_http') === '' && HKMA.limitErrorKindOf(503, '') === '' && HKMA.limitErrorKindOf(502, 'upstream_auth') === '' && HKMA.limitErrorKindOf(400, 'invalid_range') === '' && HKMA.limitErrorKindOf(500, 'upstream_http') === '');

/* 11-c) 레거시(기준시각 없는) 캐시 엔트리 → 보수적 unknown */
const legacyEntry = HKMA.freshEntryOf('ncst', { ageMin: 5, ageText: '5분', status: 'fresh', stale: false, label: '2026.12.29 (화) 11:00 KST', source: HKMA.DATA_SOURCES.ncst }, F_NOW);
check('레거시 freshEntryOf: 기준시각 없는 캐시 ageMin 5 다시 신뢰 금지 → status unknown · ageMin null · 경과 확인 불가 · future false', legacyEntry.status === 'unknown' && legacyEntry.ageMin === null && legacyEntry.ageText === '확인 불가' && legacyEntry.stale === false && legacyEntry.future === false && legacyEntry.label === '2026.12.29 (화) 11:00 KST', JSON.stringify(legacyEntry));
const legacyData = JSON.parse(JSON.stringify(sample));
delete legacyData.observedAt; delete legacyData.baseTimes;
legacyData.freshness = {
  observed: { ageMin: 5, ageText: '5분', stale: false, status: 'fresh', label: '2026.12.29 (화) 11:00 KST', source: HKMA.DATA_SOURCES.ncst },
  ultra: { ageMin: 5, ageText: '5분', stale: false, status: 'fresh' },
  village: { ageMin: 5, ageText: '5분', stale: false, status: 'fresh' }
};
const frLegacy = HKMA.freshnessOf(legacyData, F_NOW);
check('레거시 응답(observedAt·baseTimes 없음 + 캐시 observed/ultra/village ageMin 5/fresh) → 모두 unknown·ageMin null·경과 확인 불가', frLegacy.observed.status === 'unknown' && frLegacy.observed.ageMin === null && frLegacy.observed.ageText === '확인 불가' && frLegacy.ultra.status === 'unknown' && frLegacy.ultra.ageMin === null && frLegacy.village.status === 'unknown' && frLegacy.village.ageMin === null && frLegacy.status === 'unknown' && frLegacy.stale === false, JSON.stringify({ o: frLegacy.observed, u: frLegacy.ultra }));
check('레거시 응답 경고: 관측시각 확인 불가 문구 · 예보 발표시각 누락 경고 2건 · 신선도 주의에 5분 없음', /확인할 수 없습니다/.test(frLegacy.warning) && frLegacy.forecastWarnings.length === 2 && frLegacy.forecastWarnings.every((w) => /누락/.test(w)) && !/5분/.test(frLegacy.warning + frLegacy.forecastWarnings.join(' ')), frLegacy.warning);
const caLegacy = HKMA.caWindOf(sample.current, frLegacy.observed);
check('레거시 unknown CA 가드: "현재 바람은" 단정 금지 · 마지막 관측 11:00 KST · 확인 불가 · 현장 확인 경고', !caLegacy.includes('현재 바람은') && caLegacy.includes('11:00 KST') && caLegacy.includes('경과 확인 불가') && caLegacy.includes('현장 풍향계·연기 흐름을 직접 확인하세요'), caLegacy);
const legacyRowsOut = HKMA.buildTableRows(legacyData, { nowMs: F_NOW });
check('레거시 내보내기: 경과(분) 공란 · 신선도 「기준시각 미상」 · 최신 아님', legacyRowsOut[1][24] === '' && legacyRowsOut[1][25] === '기준시각 미상' && legacyRowsOut[2][25] === '기준시각 미상' && !/최신/.test(legacyRowsOut.slice(1).map((r) => r[25]).join(',')), JSON.stringify(legacyRowsOut[1].slice(22)));

/* 11-d) 부분 실패/성공 분리 — 1월 성공 → 2월 503 upstream_rate_limit → 3월 502 upstream_auth → 4월 미시도 */
const plan4m = HKMA.buildHistoryPlan({ preset: 'custom', start: '2026-01-01', end: '2026-04-30', nowMs: HNOW });
const mixOutcomes = [
  { attempts: 1, ok: true, error: null },
  { attempts: 3, ok: false, error: 'upstream_rate_limit' },
  { attempts: 1, ok: false, error: 'upstream_auth' },
  { attempts: 0, ok: false, error: null }
];
const mixRows = [{ tm: '202601010000', ta: 1, hm: 50, wd: 290, ws: 3, rn: 0 }, { tm: '202601010100', ta: 2, hm: 51, wd: 290, ws: 3, rn: 0 }];
const mixCov = HKMA.computeHistoryCoverage(plan4m, mixOutcomes, mixRows);
check('혼합 실패 집계: 요청 4 · 시도 3 · 성공 1 · 실패 2 · 미시도 1 · HTTP 요청 5회 (실패 2월을 성공으로 세지 않음)', mixCov.requested === 4 && mixCov.attempted === 3 && mixCov.succeeded === 1 && mixCov.failed === 2 && mixCov.notAttempted === 1 && mixCov.requestCount === 5 && mixCov.okLabels.join(',') === '2026-01' && mixCov.failedLabels.join(',') === '2026-02,2026-03' && mixCov.notAttemptedLabels.join(',') === '2026-04' && mixCov.complete === false, JSON.stringify({ r: mixCov.requested, a: mixCov.attempted, s: mixCov.succeeded, f: mixCov.failed, n: mixCov.notAttempted, q: mixCov.requestCount }));
check('혼합 실패 커버리지: 성공 구간(1월)만 744시간 · 계획 2,880시간 · 실제 관측 2시간(0.1%) · 성공 구간 커버리지 25.8%', mixCov.covered.start === '202601010000' && mixCov.covered.end === '202601312300' && mixCov.covered.hours === 744 && mixCov.planned.hours === 2880 && mixCov.observed.start === '202601010000' && mixCov.observed.end === '202601010100' && mixCov.observed.hours === 2 && mixCov.observed.rows === 2 && mixCov.coveragePct === 0.1 && mixCov.coveredPct === 25.8, JSON.stringify({ c: mixCov.covered, p: mixCov.planned, o: mixCov.observed, pct: mixCov.coveragePct, cpct: mixCov.coveredPct }));
const mixMeta = HKMA.applyCollectionToMeta({}, plan4m, mixCov);
check('혼합 실패 meta: range.end = 성공 마지막 구간 202601312300 (실패한 2월 202602282300 아님) · plannedRange.end 202604302300 · observed 1월', mixMeta.range.start === '202601010000' && mixMeta.range.end === '202601312300' && mixMeta.range.hours === 744 && mixMeta.range.plannedEnd === '202604302300' && mixMeta.plannedRange.start === '202601010000' && mixMeta.plannedRange.end === '202604302300' && mixMeta.plannedRange.hours === 2880 && mixMeta.observed.start === '202601010000' && mixMeta.observed.end === '202601010100' && mixMeta.observed.hours === 2, JSON.stringify(mixMeta));
check('혼합 실패 failedDetails: 2026-02(upstream_rate_limit, 3회) · 2026-03(upstream_auth, 1회)', mixCov.failedDetails.length === 2 && mixCov.failedDetails[0].label === '2026-02' && mixCov.failedDetails[0].error === 'upstream_rate_limit' && mixCov.failedDetails[0].attempts === 3 && mixCov.failedDetails[1].label === '2026-03' && mixCov.failedDetails[1].error === 'upstream_auth' && mixCov.failedDetails[1].attempts === 1, JSON.stringify(mixCov.failedDetails));
const mixSum = HKMA.computeHistorySummary(mixRows);
const mixDiff = HKMA.buildHistoryCsv(mixRows, { stationLabel: '부산(159)', summary: mixSum, collection: mixCov, plannedStartLabel: '2026.01.01 00:00', plannedEndLabel: '2026.04.30 23:00', partial: { reason: 'upstream_auth', message: '인증 실패' } });
const mixDiffLines = mixDiff.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
check('혼합 실패 CSV 메타: 데이터 뒤 [요약·수집 메타] — 요청 4·시도 3·성공 1·실패 2(오류코드)·미시도 1 · 실제 관측 2시간 · 시간 커버리지 0.1% · 중단 사유 upstream_auth', mixDiff.includes('\r\n\r\n[요약·수집 메타]\r\n항목,값,비고\r\n') && mixDiffLines.includes('수집 구간 — 요청,4,계획한 1개월(≤31일) 구간 수') && mixDiffLines.includes('수집 구간 — 시도,3,HTTP 요청 5회(재시도 포함)') && mixDiffLines.includes('수집 구간 — 성공,1,2026-01') && mixDiffLines.some((l) => /^수집 구간 — 실패,2,"2026-02\(upstream_rate_limit\), 2026-03\(upstream_auth\)"/.test(l)) && mixDiffLines.includes('수집 구간 — 미시도,1,2026-04') && mixDiffLines.some((l) => l.startsWith('실제 관측 범위,2026.01.01 (목) 00:00 ~ 2026.01.01 (목) 01:00,2시간(행)')) && mixDiffLines.some((l) => l.startsWith('시간 커버리지(%),0.1,')) && mixDiffLines.some((l) => l.startsWith('수집 중단 사유,upstream_auth,')), JSON.stringify(mixDiffLines.filter((l) => /수집 구간|실제 관측 범위|시간 커버리지|중단 사유/.test(l))));
const mixDiffSheets = HKMA.buildHistoryXlsxSheets(mixRows, mixSum, { stationLabel: '부산(159)', startLabel: 'a', endLabel: 'b', summary: mixSum, collection: mixCov, plannedStartLabel: '2026.01.01 00:00', plannedEndLabel: '2026.04.30 23:00', partial: { reason: 'upstream_auth', message: '인증 실패' } });
const mixSumRows = mixDiffSheets[0].rows;
const sumRowOf = (rows, k) => rows.find((r) => r[0] === k);
check('혼합 실패 Excel 요약 시트: 17+8+1=26행 · 요청 4·시도 3·성공 1·실패 2·미시도 1 · 시간 커버리지 0.1 · 중단 사유 upstream_auth', mixDiffSheets[0].name === '요약' && mixSumRows.length === 26 && sumRowOf(mixSumRows, '수집 구간 — 요청')[1] === 4 && sumRowOf(mixSumRows, '수집 구간 — 시도')[1] === 3 && sumRowOf(mixSumRows, '수집 구간 — 성공')[1] === 1 && sumRowOf(mixSumRows, '수집 구간 — 실패')[1] === 2 && sumRowOf(mixSumRows, '수집 구간 — 미시도')[1] === 1 && sumRowOf(mixSumRows, '시간 커버리지(%)')[1] === 0.1 && sumRowOf(mixSumRows, '수집 중단 사유')[1] === 'upstream_auth', JSON.stringify(mixSumRows.slice(16)));

/* ============================================================================ */
section('12) 릴리 PR74 잔여 2건 — Retry-After 헤더 파싱/대기 · 반복 한도 중단 · 중간 오류 시 rows 보존');

/* 12-a) Retry-After HTTP 헤더 파싱 — 초 단위 숫자 · HTTP-date · 무효 */
const RA_NOW = Date.UTC(2026, 11, 29, 8, 0, 0);
check('parseRetryAfterHeader: 초 단위 숫자 "60" → 60 · 공백 " 120 " → 120 · "0" → 0', HKMA.parseRetryAfterHeader('60') === 60 && HKMA.parseRetryAfterHeader(' 120 ') === 120 && HKMA.parseRetryAfterHeader('0') === 0, JSON.stringify([HKMA.parseRetryAfterHeader('60'), HKMA.parseRetryAfterHeader(' 120 '), HKMA.parseRetryAfterHeader('0')]));
check('parseRetryAfterHeader: HTTP-date(IMF-fixdate) → 기준 시각 대비 남은 초 · 과거 날짜는 0 · 무효는 null', HKMA.parseRetryAfterHeader('Tue, 29 Dec 2026 08:01:00 GMT', RA_NOW) === 60 && HKMA.parseRetryAfterHeader('Tue, 29 Dec 2026 08:00:00 GMT', RA_NOW) === 0 && HKMA.parseRetryAfterHeader('Tue, 29 Dec 2026 07:59:00 GMT', RA_NOW) === 0 && HKMA.parseRetryAfterHeader('not a date', RA_NOW) === null && HKMA.parseRetryAfterHeader('', RA_NOW) === null && HKMA.parseRetryAfterHeader(null, RA_NOW) === null, JSON.stringify([HKMA.parseRetryAfterHeader('Tue, 29 Dec 2026 08:01:00 GMT', RA_NOW), HKMA.parseRetryAfterHeader('Tue, 29 Dec 2026 07:59:00 GMT', RA_NOW), HKMA.parseRetryAfterHeader('not a date', RA_NOW)]));

/* 12-b) 대기 초 결정 — 헤더 60 이 본문 3·없음보다 우선, 힌트 없으면 기본 3초, 상한 600초 */
check('historyRetryWaitSecOf: 헤더 Retry-After: 60(body.retryAfterSec 없음) → 60초 (30초 클램프 제거)', HKMA.historyRetryWaitSecOf({ status: 429, body: { error: 'upstream_rate_limit' }, retryAfterSec: 60 }) === 60 && HKMA.historyRetryWaitSecOf({ status: 503, body: { error: 'upstream_rate_limit' }, retryAfterSec: 60 }) === 60, JSON.stringify([HKMA.historyRetryWaitSecOf({ status: 429, body: { error: 'upstream_rate_limit' }, retryAfterSec: 60 }), HKMA.historyRetryWaitSecOf({ status: 503, body: { error: 'upstream_rate_limit' }, retryAfterSec: 60 })]));
check('historyRetryWaitSecOf: 헤더·본문 모두 있으면 큰 값 · 본문만 있으면 본문 값 · 힌트 없으면 기본 3초 · 상한 600초', HKMA.historyRetryWaitSecOf({ body: { retryAfterSec: 3 }, retryAfterSec: 60 }) === 60 && HKMA.historyRetryWaitSecOf({ body: { retryAfterSec: 45 }, retryAfterSec: null }) === 45 && HKMA.historyRetryWaitSecOf({ body: { retryAfterSec: 5 } }) === 5 && HKMA.historyRetryWaitSecOf({ body: {} }) === 3 && HKMA.historyRetryWaitSecOf({ status: 503, body: null, retryAfterSec: null }) === 3 && HKMA.historyRetryWaitSecOf({ retryAfterSec: 99999 }) === 600 && HKMA.HISTORY_RETRY_WAIT_MAX_SEC === 600 && HKMA.HISTORY_RETRY_WAIT_DEFAULT_SEC === 3, JSON.stringify([HKMA.historyRetryWaitSecOf({ body: { retryAfterSec: 3 }, retryAfterSec: 60 }), HKMA.historyRetryWaitSecOf({ body: { retryAfterSec: 45 }, retryAfterSec: null }), HKMA.historyRetryWaitSecOf({ body: {} }), HKMA.historyRetryWaitSecOf({ retryAfterSec: 99999 })]));
check('historyRetryHintSecOf: 일반 503처럼 힌트 없으면 null · 헤더만 있으면 값 · 0은 0', HKMA.historyRetryHintSecOf({ status: 503, body: { error: 'upstream_http' } }) === null && HKMA.historyRetryHintSecOf({ retryAfterSec: 60, body: {} }) === 60 && HKMA.historyRetryHintSecOf({ retryAfterSec: 0 }) === 0, JSON.stringify([HKMA.historyRetryHintSecOf({ status: 503, body: { error: 'upstream_http' } }), HKMA.historyRetryHintSecOf({ retryAfterSec: 60, body: {} })]));
check('반복 한도 중단 상수: HISTORY_RATE_LIMIT_STREAK_MAX = 2 (rate_limit 분류 연속 2청크에서 중단 · 기존 혼합 실패 1청크는 계속)', HKMA.HISTORY_RATE_LIMIT_STREAK_MAX === 2);
check('limitErrorKindOf: 코드 없는 429 의 합성 오류코드 http_429 → rate_limit (연속 한도 중단 카운터 대상)', HKMA.limitErrorKindOf(429, 'http_429') === 'rate_limit' && HKMA.limitErrorKindOf(429, 'rate_limited') === 'rate_limit' && HKMA.limitErrorKindOf(429, 'upstream_rate_limit') === 'rate_limit');
check('historyRetryRawSecOf: 상한(600초)으로 자르지 않은 요구 대기 초 — 1200 → 1200 · 헤더 1200·본문 60 → 1200 · 본문만 1200 → 1200 · 힌트 없으면 null', HKMA.historyRetryRawSecOf({ retryAfterSec: 1200 }) === 1200 && HKMA.historyRetryRawSecOf({ retryAfterSec: 1200, body: { retryAfterSec: 60 } }) === 1200 && HKMA.historyRetryRawSecOf({ body: { retryAfterSec: 1200 } }) === 1200 && HKMA.historyRetryRawSecOf({ body: {} }) === null && HKMA.historyRetryRawSecOf({}) === null, JSON.stringify([HKMA.historyRetryRawSecOf({ retryAfterSec: 1200 }), HKMA.historyRetryRawSecOf({ retryAfterSec: 1200, body: { retryAfterSec: 60 } }), HKMA.historyRetryRawSecOf({ body: {} })]));
check('Retry-After:1200 — raw 1200 은 600초 상한을 넘으므로 즉시 중단 대상 · historyRetryHintSecOf 는 그대로 600 · historyRetryWaitSecOf 는 600', HKMA.historyRetryRawSecOf({ retryAfterSec: 1200 }) > HKMA.HISTORY_RETRY_WAIT_MAX_SEC && HKMA.historyRetryHintSecOf({ retryAfterSec: 1200 }) === 600 && HKMA.historyRetryWaitSecOf({ retryAfterSec: 1200 }) === 600);
const raStopMsg = HKMA.historyRetryStopMessageOf(1200);
check('historyRetryStopMessageOf: 1200초 → "서버가 약 20분 뒤 재시도를 요청해 중단했습니다. 나중에 다시 시도해 주세요." · 601초 → 약 10분 · 최소 1분', raStopMsg === '서버가 약 20분 뒤 재시도를 요청해 중단했습니다. 나중에 다시 시도해 주세요.' && HKMA.historyRetryStopMessageOf(601) === '서버가 약 10분 뒤 재시도를 요청해 중단했습니다. 나중에 다시 시도해 주세요.' && HKMA.historyRetryStopMessageOf(30).includes('약 1분 뒤'), raStopMsg);
const raStopCsv = HKMA.buildHistoryCsv(mixRows, { stationLabel: '부산(159)', summary: mixSum, collection: mixCov, plannedStartLabel: '2026.01.01 00:00', plannedEndLabel: '2026.04.30 23:00', partial: { reason: 'upstream_rate_limit', message: raStopMsg } });
const raStopCsvLines = raStopCsv.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
check('Retry-After:1200 중단 안내 CSV 메타: 수집 중단 사유 행에 upstream_rate_limit · 약 20분 뒤 재시도 요청 안내 문구 기록', raStopCsvLines.includes('수집 중단 사유,upstream_rate_limit,' + raStopMsg), JSON.stringify(raStopCsvLines.filter((l) => l.startsWith('수집 중단 사유'))));
const raStopSheets = HKMA.buildHistoryXlsxSheets(mixRows, mixSum, { stationLabel: '부산(159)', startLabel: 'a', endLabel: 'b', summary: mixSum, collection: mixCov, plannedStartLabel: '2026.01.01 00:00', plannedEndLabel: '2026.04.30 23:00', partial: { reason: 'upstream_rate_limit', message: raStopMsg } });
const raStopRow = raStopSheets[0].rows.find((r) => r[0] === '수집 중단 사유');
check('Retry-After:1200 중단 안내 Excel 요약 시트: 수집 중단 사유 행 [upstream_rate_limit, 약 20분 뒤 안내] 기록', !!raStopRow && raStopRow[1] === 'upstream_rate_limit' && String(raStopRow[2]).includes('약 20분 뒤 재시도를 요청해 중단했습니다') && String(raStopRow[2]).includes('나중에 다시 시도해 주세요'), JSON.stringify(raStopRow));

/* 12-c) 1월 성공 후 2월 중단 오류(configured:false·bad_request) — 1월 rows 보존 · 성공 1·실패 1·미시도 2 · meta.range 1월만 */
for (const stopErr of ['not_configured', 'bad_request']) {
  const stopOutcomes = [
    { attempts: 1, ok: true, error: null },
    { attempts: 1, ok: false, error: stopErr },
    { attempts: 0, ok: false, error: null },
    { attempts: 0, ok: false, error: null }
  ];
  const stopCov = HKMA.computeHistoryCoverage(plan4m, stopOutcomes, mixRows);
  const stopMeta = HKMA.applyCollectionToMeta({}, plan4m, stopCov);
  check('중간 중단(' + stopErr + ') 집계: 요청 4 · 시도 2 · 성공 1 · 실패 1 · 미시도 2 · HTTP 요청 2회 · complete false', stopCov.requested === 4 && stopCov.attempted === 2 && stopCov.succeeded === 1 && stopCov.failed === 1 && stopCov.notAttempted === 2 && stopCov.requestCount === 2 && stopCov.okLabels.join(',') === '2026-01' && stopCov.failedLabels.join(',') === '2026-02' && stopCov.notAttemptedLabels.join(',') === '2026-03,2026-04' && stopCov.complete === false && stopCov.failedDetails[0].error === stopErr, JSON.stringify({ r: stopCov.requested, a: stopCov.attempted, s: stopCov.succeeded, f: stopCov.failed, n: stopCov.notAttempted, q: stopCov.requestCount, fd: stopCov.failedDetails }));
  check('중간 중단(' + stopErr + ') meta: range 1월(202601010000~202601312300)만 · plannedRange 4개월 · observed 1월 행 보존', stopMeta.range.start === '202601010000' && stopMeta.range.end === '202601312300' && stopMeta.range.hours === 744 && stopMeta.plannedRange.end === '202604302300' && stopMeta.observed.start === '202601010000' && stopMeta.observed.end === '202601010100' && stopMeta.observed.hours === 2, JSON.stringify({ range: stopMeta.range, planned: stopMeta.plannedRange, obs: stopMeta.observed }));
  const stopCsv = HKMA.buildHistoryCsv(mixRows, { stationLabel: '부산(159)', summary: mixSum, collection: stopCov, plannedStartLabel: '2026.01.01 00:00', plannedEndLabel: '2026.04.30 23:00', partial: { reason: stopErr, message: stopErr === 'not_configured' ? '키 미설정' : '잘못된 요청' } });
  const stopCsvLines = stopCsv.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  check('중간 중단(' + stopErr + ') CSV 메타: 요청 4·시도 2·성공 1·실패 1(오류코드)·미시도 2 · 수집 중단 사유 ' + stopErr, stopCsvLines.includes('수집 구간 — 요청,4,계획한 1개월(≤31일) 구간 수') && stopCsvLines.includes('수집 구간 — 시도,2,HTTP 요청 2회(재시도 포함)') && stopCsvLines.includes('수집 구간 — 성공,1,2026-01') && stopCsvLines.some((l) => new RegExp('^수집 구간 — 실패,1,2026-02\\(' + stopErr + '\\)').test(l)) && stopCsvLines.some((l) => /^수집 구간 — 미시도,2,"2026-03, 2026-04"$/.test(l)) && stopCsvLines.some((l) => l.startsWith('수집 중단 사유,' + stopErr + ',')), JSON.stringify(stopCsvLines.filter((l) => /수집 구간|중단 사유/.test(l))));
}

/* ============================================================================ */
section('13) CA USE HOLD 잔여 보완 — 돌풍 공식 필드·지점 출처 누락·강수/강수형태 결측 구분·이력 자료 품질 명시');

/* 13-a) ASOS 돌풍 필드 — 공식 명세 GST_* 와 이전 표기 _GST 둘 다 읽는다 */
const s13Gst = T.normalizeAsosRow(asosRaw('202612280000', { STN_ID: undefined, STN: '159', GST_WD: '31', GST_WS: '12.3', GST_TM: '0150', WD_GST: undefined, WS_GST: undefined, WS_GST_TM: undefined }));
check('ASOS 돌풍 공식 필드 GST_WD/GST_WS/GST_TM → gd 310° · gs 12.3 m/s · gt 0150 · STN 지점 159', !!s13Gst && s13Gst.gd === 310 && s13Gst.gs === 12.3 && s13Gst.gt === '0150' && s13Gst.stn === 159, JSON.stringify(s13Gst));
const s13Legacy = T.normalizeAsosRow(asosRaw('202612280000', { WD_GST: '10', WS_GST: '8.0', WS_GST_TM: '0205' }));
check('ASOS 돌풍 이전 표기 WD_GST/WS_GST/WS_GST_TM 도 계속 인식(100° · 8 m/s · 0205)', s13Legacy.gd === 100 && s13Legacy.gs === 8 && s13Legacy.gt === '0205', JSON.stringify({ gd: s13Legacy.gd, gs: s13Legacy.gs, gt: s13Legacy.gt }));
check('pickAlias: 공식 GST_WS 가 _GST 보다 우선 · null/undefined 는 다음 별칭으로', T.pickAlias({ GST_WS: '5', WS_GST: '9' }, ['GST_WS', 'WS_GST']) === '5' && T.pickAlias({ GST_WS: null, WS_GST: '9' }, ['GST_WS', 'WS_GST']) === '9' && T.pickAlias({}, ['GST_WS']) === undefined);
const s13GstRow = T.parseAsosHistory([asosRaw('202612280000', { STN_ID: undefined, STN: '159', WD_GST: undefined, WS_GST: undefined, WS_GST_TM: undefined, GST_WD: '31', GST_WS: '12.3', GST_TM: '0150' })], { expectedStn: 159 });
check('parseAsosHistory(실응답 필드 STN·GST_*): stationMissing 0 · otherStation 0 · 행 1 · 돌풍 310°/12.3/0150', s13GstRow.ok && s13GstRow.rows.length === 1 && s13GstRow.stationMissing === 0 && s13GstRow.otherStation === 0 && s13GstRow.rows[0].gd === 310 && s13GstRow.rows[0].gs === 12.3 && s13GstRow.rows[0].gt === '0150', JSON.stringify({ n: s13GstRow.rows.length, sm: s13GstRow.stationMissing, row: s13GstRow.rows[0] }));

/* 13-b) 지점 출처 없는 행 — expectedStn 이 있으면 stationMissing 으로 제외 */
const s13NoStn = T.parseAsosHistory([asosRaw('202612280000', { STN_ID: undefined, STN: undefined }), asosRaw('202612280100', { STN_ID: '159' }), asosRaw('202612280200', { STN_ID: '108' })], { expectedStn: 159 });
check('expectedStn=159: STN 없는 행 stationMissing 1 제외 · 다른 지점 1 제외 · 159 일치 1행만 유지', s13NoStn.ok && s13NoStn.rows.length === 1 && s13NoStn.rows[0].tm === '202612280100' && s13NoStn.stationMissing === 1 && s13NoStn.otherStation === 1, JSON.stringify({ n: s13NoStn.rows.length, sm: s13NoStn.stationMissing, o: s13NoStn.otherStation }));
check('expectedStn 없으면 지점 없는 행도 유지(stn null) · stationMissing 0', (() => { const r = T.parseAsosHistory([asosRaw('202612280000', { STN_ID: undefined, STN: undefined })]); return r.ok && r.rows.length === 1 && r.rows[0].stn === null && r.stationMissing === 0; })());

/* 13-c) 강수·강수형태 결측 구분 */
check('rainAmount 결측(빈 값·-9·범위 밖) → text "" · mm null (강수 없음 0 mm 아님)', T.rainAmount('').mm === null && T.rainAmount('').text === '' && T.rainAmount('-9').mm === null && T.rainAmount('-9').text === '' && T.rainAmount('600').mm === null && T.rainAmount(null).mm === null && T.rainAmount(undefined).mm === null, JSON.stringify([T.rainAmount(''), T.rainAmount('-9')]));
check('rainAmount 관측 0("0") → "0 mm"/0 · 명시적 강수없음 → "없음"/0 유지', T.rainAmount('0').mm === 0 && T.rainAmount('0').text === '0 mm' && T.rainAmount('강수없음').mm === 0 && T.rainAmount('강수없음').text === '없음');
check('precipTypeOf: 0 → 없음 · 1 → 비 · 누락/빈 값/null → 결측', T.precipTypeOf('0') === '없음' && T.precipTypeOf('1') === '비' && T.precipTypeOf(undefined) === '결측' && T.precipTypeOf(null) === '결측' && T.precipTypeOf('') === '결측' && T.precipTypeOf('  ') === '결측');
const s13Pc = T.parseNcst(ncstJson({ vals: { T1H: '1.0', PTY: undefined, RN1: '-9' } }));
check('parseNcst: PTY 누락 → precipType 「결측」 · RN1 -9 → 강수량 null/빈 문구', s13Pc.ok && s13Pc.current.precipType === '결측' && s13Pc.current.precipTypeCode === '' && s13Pc.current.precipAmount1h === null && s13Pc.current.precipAmount1hText === '', JSON.stringify({ pt: s13Pc.current && s13Pc.current.precipType, rn: s13Pc.current && s13Pc.current.precipAmount1h }));
const s13Ufc = ufcstJson();
s13Ufc.response.body.items.item = s13Ufc.response.body.items.item.filter((it) => it.category !== 'PTY');
check('parseUltraFcst: PTY 범주 누락 행 → precipType 「결측」', T.parseUltraFcst(s13Ufc).rows[0].precipType === '결측');
const s13Vfc = vfcstJson();
s13Vfc.response.body.items.item = s13Vfc.response.body.items.item.filter((it) => it.category !== 'PTY');
check('parseVillageFcst: PTY 범주 누락 행 → precipType 「결측」', T.parseVillageFcst(s13Vfc).rows[0].precipType === '결측');
const s13NoBase = ncstJson();
s13NoBase.response.body.items.item = s13NoBase.response.body.items.item.map((it) => { const o = Object.assign({}, it); delete o.baseDate; delete o.baseTime; return o; });
check('parseNcst: baseDate·baseTime 누락 → observedLabel 빈 문자열(가짜 " () 00:00 KST" 없음)', T.parseNcst(s13NoBase).current.observedLabel === '' && T.observedLabelOf('', '') === '' && T.observedLabelOf('20261229', '1100') === '2026.12.29 (화) 11:00 KST');
const s13Row = HKMA.historyRowValues({ tm: '202612280000', ta: 1, hm: 50, wd: 90, ws: 9999, gs: 9999, gd: 90, rn: 0, pa: 1013 }, '부산(159)');
check('historyRowValues: 풍속 9999 m/s(물리 범위 밖) → 풍속 칸 공란 · 풍향 상태 「관측 불가」 · 돌풍 칸 공란', s13Row[6] === '' && s13Row[4] === '' && s13Row[5] === '관측 불가' && s13Row[9] === '' && s13Row[14] === '관측 불가', JSON.stringify(s13Row));

/* 13-d) 이력 자료 품질 집계·명시(CSV·Excel 요약 포함) */
const s13Q0 = HKMA.emptyHistoryQuality();
const s13Q1 = HKMA.addHistoryQuality(s13Q0, { rawCount: 100, dropped: 1, stationMissing: 1, nonHourly: 2, otherStation: 1, duplicates: 1, conflicts: 1 });
const s13Q2 = HKMA.addHistoryQuality(s13Q1, { rawCount: 50, nonHourly: 1, duplicates: 2 });
check('자료 품질 집계(2구간): rawCount 150 · 비정시 3 · 다른 지점 1 · 지점 누락 1 · 형식 오류 1 · 같은 값 중복 3 · 충돌 1 · 이상 합 10', s13Q2.chunks === 2 && s13Q2.rawCount === 150 && s13Q2.nonHourly === 3 && s13Q2.otherStation === 1 && s13Q2.stationMissing === 1 && s13Q2.dropped === 1 && s13Q2.duplicates === 3 && s13Q2.conflicts === 1 && HKMA.historyQualityIssueCount(s13Q2) === 10, JSON.stringify(s13Q2));
const s13QText = HKMA.historyQualityText(s13Q2);
check('자료 품질 텍스트: 정시 위반 3건 · 다른 지점 1건 · 지점 정보 없음 1건 · 형식·값 오류 1건 · 같은 값 중복 3건 · 값 충돌 1건 명시', s13QText.includes('정시 위반(비정시) 행 3건 제외') && s13QText.includes('다른 지점 행 1건 제외') && s13QText.includes('지점 정보 없는 행 1건 제외') && s13QText.includes('형식·값 오류 행 1건 제외') && s13QText.includes('같은 값 중복 관측 3건 제거') && s13QText.includes('값 충돌 중복 관측 1건(먼저 온 값 유지)'), s13QText);
const s13QL = HKMA.historyQualityLines(s13Q2);
check('자료 품질 요약줄(이상 행 있을 때만): 7줄 — 원시 행 1줄 + 이상 6종 · 이상 없으면 0줄', s13QL.length === 7 && s13QL[0][0] === '자료 품질 — 원시 행' && s13QL[0][1] === 150 && s13QL.some((l) => l[0] === '제외 — 비정시(정시 위반) 행' && l[1] === 3) && s13QL.some((l) => l[0] === '중복 관측 — 값 충돌' && l[1] === 1) && HKMA.historyQualityLines(HKMA.emptyHistoryQuality()).length === 0 && HKMA.historyQualityLines(HKMA.addHistoryQuality(HKMA.emptyHistoryQuality(), { rawCount: 10 })).length === 0, JSON.stringify(s13QL));
const s13Sum = HKMA.computeHistorySummary(histRows);
const s13LinesQ = HKMA.histSummaryLines(s13Sum, { stationLabel: '부산(159)', startLabel: 'a', endLabel: 'b', quality: s13Q2 });
const s13LinesNoQ = HKMA.histSummaryLines(s13Sum, { stationLabel: '부산(159)', startLabel: 'a', endLabel: 'b', quality: HKMA.emptyHistoryQuality() });
const s13LinesNoQArg = HKMA.histSummaryLines(s13Sum, { stationLabel: '부산(159)', startLabel: 'a', endLabel: 'b' });
check('histSummaryLines: quality 이상 있으면 「자료 품질」+제외 6줄 추가 · 이상 없으면(quality 인자 포함) 0줄 추가로 기존과 동일', s13LinesQ.length === s13LinesNoQ.length + 7 && s13LinesNoQ.length === s13LinesNoQArg.length && s13LinesQ.some((l) => l[0] === '제외 — 비정시(정시 위반) 행' && l[1] === 3) && s13LinesQ.some((l) => l[0] === '중복 관측 — 값 충돌' && l[1] === 1), JSON.stringify({ withQ: s13LinesQ.length, noQ: s13LinesNoQ.length, noArg: s13LinesNoQArg.length }));
const s13Csv = HKMA.buildHistoryCsv(histRows, { stationLabel: '부산(159)', summary: s13Sum, quality: s13Q2 });
const s13CsvMeta = s13Csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
check('이력 CSV [요약·수집 메타]에 자료 품질 줄 기록: 비정시 3 · 지점 정보 없음 1 · 형식 오류 1 · 값 충돌 1', s13CsvMeta.includes('자료 품질 — 원시 행,150,수집 2구간 · 이상 행 10건 정리 후 사용') && s13CsvMeta.some((l) => l.startsWith('제외 — 비정시(정시 위반) 행,3,')) && s13CsvMeta.some((l) => l.startsWith('제외 — 지점 정보 없는 행,1,')) && s13CsvMeta.some((l) => l.startsWith('제외 — 형식·값 오류 행,1,')) && s13CsvMeta.some((l) => l.startsWith('중복 관측 — 값 충돌,1,')), JSON.stringify(s13CsvMeta.filter((l) => /자료 품질|제외 —|중복 관측/.test(l))));
const s13Sheets = HKMA.buildHistoryXlsxSheets(histRows, s13Sum, { stationLabel: '부산(159)', startLabel: 'a', endLabel: 'b', quality: s13Q2 });
const s13SumRows = s13Sheets[0].rows;
check('Excel 요약 시트: 자료 품질 7줄 포함 — 「제외 — 비정시(정시 위반) 행」 3 · 「중복 관측 — 값 충돌」 1 · 24행(헤더 17 + 품질 7)', s13SumRows.length === 24 && s13SumRows.some((r) => r[0] === '자료 품질 — 원시 행' && r[1] === 150) && s13SumRows.some((r) => r[0] === '제외 — 비정시(정시 위반) 행' && r[1] === 3) && s13SumRows.some((r) => r[0] === '중복 관측 — 값 충돌' && r[1] === 1), JSON.stringify({ len: s13SumRows.length, keys: s13SumRows.map((r) => r[0]) }));

/* 13-e) mode=history 핸들러 meta.stationMissing — 지점 정보 없는 행을 세어 내려준다 */
RL.resetAll();
process.env.KMA_API_KEY = FAKE_KEY;
try {
  RL.resetAll();
  stubFetch(async () => asosJsonResp([asosRaw('202612280000', { STN_ID: undefined, STN: undefined }), asosRaw('202612280100', { STN_ID: '159' })]));
  const m13 = mockRes();
  await handler(reqOf({ mode: 'history', region: 'busan', tm1: '202612280000', tm2: '202612280300' }), m13.res);
  const o13 = m13.get();
  check('handler meta: stationMissing 1 · count 1 · STN 159 행만 반환 · 키 미노출', o13.status === 200 && o13.body.count === 1 && o13.body.meta.stationMissing === 1 && o13.body.rows.length === 1 && o13.body.rows[0].tm === '202612280100' && !JSON.stringify(o13.body).includes(FAKE_KEY), JSON.stringify({ s: o13.status, c: o13.body && o13.body.count, meta: o13.body && o13.body.meta && { sm: o13.body.meta.stationMissing } }));
} finally {
  globalThis.fetch = origFetch;
  if (origKey === undefined) delete process.env.KMA_API_KEY; else process.env.KMA_API_KEY = origKey;
  RL.resetAll();
}

/* 13-f) 결과 0행 안내 — 원시 행 전량 품질 제외(rawCount>0) vs 진짜 빈 응답(rawCount 0) 구분 */
const s13AllEx = HKMA.historyEmptyNoticeHtml({
  rows: [],
  meta: { region: { id: 'busan', name: '부산' }, station: { stn: 159, name: '부산', start: '1904.01.01' }, source: '기상청 API허브 · ASOS 시간자료', range: { start: '202612010000', end: '202612012300' } },
  quality: { chunks: 1, rawCount: 3, stationMissing: 3 }
});
check('전량 제외(rawCount 3·stationMissing 3): 「전량 제외」·원시 3건·「지점 정보 없는 행 3건 제외」·품질 보류(HOLD) — 「수집된 관측자료가 없습니다」 아님', s13AllEx.includes('전량 제외') && s13AllEx.includes('원시 행 3건') && s13AllEx.includes('지점 정보 없는 행 3건 제외') && s13AllEx.includes('품질 보류(HOLD)') && !s13AllEx.includes('수집된 관측자료가 없습니다') && !s13AllEx.includes('과거 이력을 불러오지 못했습니다'), s13AllEx.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 220));
check('전량 제외 안내: 자료 품질 배너(#kwHistQuality) · 관측소 · CA 참고 한계 문구 유지', s13AllEx.includes('id="kwHistQuality"') && s13AllEx.includes('지점 정보 없는 행 3건 제외') && s13AllEx.includes('이 결과만으로 CA 풍향·대기확산을 판단하지 마세요') && s13AllEx.includes('실제 대피·방재 판단은 관할 기상청 특보·지자체 지시와 현장 확인을 기준으로 하세요') && s13AllEx.includes('관측소 부산(159)'));
const s13Empty = HKMA.historyEmptyNoticeHtml({ rows: [], meta: { region: { id: 'busan', name: '부산' }, station: { stn: 159, name: '부산', start: '1904.01.01' } }, quality: { chunks: 1, rawCount: 0 } });
check('진짜 빈 응답(rawCount 0): 「수집된 관측자료가 없습니다」 유지 · 전량 제외 아님 · 품질 배너 없음', s13Empty.includes('수집된 관측자료가 없습니다') && s13Empty.includes('관측 시작일은 1904.01.01') && !s13Empty.includes('전량 제외') && !s13Empty.includes('kwHistQuality'));
const s13AllExNoReason = HKMA.historyEmptyNoticeHtml({ rows: [], meta: {}, quality: { chunks: 1, rawCount: 3 } });
check('전량 제외인데 사유 건수가 비어도 「전량 제외」로 구분(사유 정보 없음 표시 · 「수집된 관측자료가 없습니다」 아님)', s13AllExNoReason.includes('전량 제외') && s13AllExNoReason.includes('제외 사유별 건수 정보 없음') && !s13AllExNoReason.includes('수집된 관측자료가 없습니다'));
const s13AllExMeta = HKMA.historyEmptyNoticeHtml({ rows: [], meta: { quality: { chunks: 1, rawCount: 4, nonHourly: 2, dropped: 2 } }, quality: null });
check('meta.quality 만 있는 경우도 전량 제외 안내: 비정시 2건·형식·값 오류 2건 제외 · 품질 통과 0행', s13AllExMeta.includes('전량 제외') && s13AllExMeta.includes('정시 위반(비정시) 행 2건 제외') && s13AllExMeta.includes('형식·값 오류 행 2건 제외') && s13AllExMeta.includes('품질 통과 0행'));

/* ============================================================================ */
console.log('\n────────────────────────────');
console.log(`결과: ${passed}/${passed + failed} 통과 · 실패 ${failed}`);
if (failed) { console.log('실패 목록:\n - ' + failures.join('\n - ')); process.exit(1); }
