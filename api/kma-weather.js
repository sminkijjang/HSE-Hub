/**
 * HSE Hub — 기상청 API허브 실시간 기상 조회 API (화학사고 CA 비상대응용)
 *
 *   GET /api/kma-weather?region=busan                         — 실시간(초단기실황·초단기예보·단기예보)
 *   GET /api/kma-weather?nx=98&ny=76&name=부산               — 실시간(직접 격자)
 *   GET /api/kma-weather?mode=history&region=busan&tm1=202612010000&tm2=202612312300
 *   GET /api/kma-weather?mode=history&stn=159&tm1=...&tm2=... — 과거 ASOS 시간자료(기간 조회, 1회 최대 31일)
 *
 * · 과거 장기 이력(mode=history)은 기상청 API허브 지상관측 > 종관기상관측(ASOS) >
 *   시간자료(기간 조회) kma_sfctm3.php 를 서버에서 1회 최대 31일 범위로 조회해
 *   가벼운 정규화 행 배열로 돌려준다(프런트가 1개월 단위로 연속 호출해 1년~20년을 모은다).
 *   관측소는 286개 상세지역 대표 좌표와 가장 가까운 공식 ASOS 지점(96곳, data/kmaAsosStations.json)을
 *   하버사인 거리로 매핑한다. KMA_API_KEY 는 서버에서만 쓰고 응답·오류에 남기지 않는다.
 *
 * · 실시간 모드는 기상청 API허브(apihub.kma.go.kr) VilageFcstInfoService_2.0 3종을 서버에서 병렬 조회한다.
 *     1) getUltraSrtNcst — 초단기실황(매시간) : 기온 T1H · 습도 REH · 풍향 VEC · 풍속 WSD · 강수형태 PTY · 1시간 강수량 RN1
 *     2) getUltraSrtFcst — 초단기예보(향후 6시간, 매시간)
 *     3) getVilageFcst   — 단기예보(3시간 간격, 최대 3일) : 기온 TMP · 습도 REH · 풍향 VEC · 풍속 WSD · 강수확률 POP · 최저/최고 TMN·TMX
 * · 인증키(process.env.KMA_API_KEY)는 서버 밖으로 나가지 않는다 — 응답·로그·오류 메시지에 URL·키를 남기지 않는다.
 * · KMA_API_KEY 가 아직 등록되지 않은 환경에서도 500 으로 깨지지 않고
 *   HTTP 200 { ok:false, configured:false, error:'not_configured', message } 를 돌려준다.
 * · 기상특보(wrn_now_data.php)는 현재 API허브 활용신청 상태(403)에 따라 제공되지 않으므로 호출에 의존하지 않는다.
 *   응답의 warnings 는 { available:false, reason:'not_integrated', message } 로 고정된다.
 * · 레이트리밋은 api/_ratelimit.js 의 'kma-weather' 규칙(분당 60 · 일 1,200 · 전역 일일 상한 공유)을 따른다.
 *
 * 응답(성공) 요약
 *   {
 *     ok:true, configured:true,
 *     region:{ id,name,sido,nx,ny,lat,lon },
 *     observedAt:{ date,time,label }, baseTimes:{ ncst,ufcst,vfcst },
 *     current:{ tempC, humidityPct, windDirDeg, windDir16, windDir16En, windDirLabel, downwindDeg, downwindDir16, downwindDir16En, downwindDirLabel,
 *               windSpeedMs, windState('ok'|'calm'|'unknown'), windNote, precipTypeCode, precipType, precipAmount1h, precipAmount1hText,
 *               feelsLikeC, feelsLikeApplied, feelsLikeSeason, feelsLikeBasis, uMs, vMs },
 *               · windState
 *                   - 'ok'      : 풍속 0.5 m/s 이상 · 풍향 0~360° 정상 → 풍향 16방위·풍하방향 산출
 *                   - 'calm'    : 풍속 0.5 m/s 미만(정온·무풍) → 풍향·풍하방향을 산출하지 않고 「정온(무풍)」로 표기
 *                   - 'unknown' : 풍속/풍향 결측·음수·범위 밖(예 -999°) → 「관측 불가」로 표기하고 방향을 추정하지 않음
 *                   (화학사고 CA 비상대응에서 풍하 방향 오판을 막기 위한 안전 규칙)
 *     forecast:[ ... ]            // 기존 호환 — 앞 24행(초단기 6 + 단기 18)
 *     forecastAll:[ ... ]        // 전체 유효 예보 행(초단기예보 + 단기예보 최대 3일, 24행 제한 없음) — 기한 필터용
 *                  각 행: { source:'ultra'|'village', date, time, dateTime, timeLabel, tempC, humidityPct, windDirDeg, windDir16, windDir16En, windDirLabel,
 *                           downwindDeg, downwindDir16, downwindDir16En, downwindDirLabel, windSpeedMs, windState, windNote,
 *                           precipProbPct, precipTypeCode, precipType,
 *                           precipAmount, skyCode, sky, lightning, feelsLikeC, feelsLikeApplied, feelsLikeSeason, feelsLikeBasis }
 *     daily:[ { date, dateLabel, weekday, tminC, tmaxC } ],
 *     warnings:{ available:false, reason:'not_integrated', message },
 *     freshness:{ thresholdMin:180, observed:{...}, ultra:{...}, village:{...}, stale, status, message, forecastWarnings:[...], uncertainty },
 *                  · 실황 관측시각·예보 발표시각 기준 경과 분(ageMin)과 3시간(180분) 이상 경과 주의(stale) 판정
 *                  · 관측·발표시각이 현재보다 미래(ageMin < 0)이면 fresh 로 분류하지 않고 status:'unknown' · future:true · stale:true ·
 *                    "관측시각 확인 불가(미래 시각)" 로 처리한다. 예보 발표시각 누락·미래도 forecastWarnings 에 명시한다.
 *     dataSources:{ ncst, ufcst, vfcst }  // 기상청 초단기실황·초단기예보·단기예보 출처
 *     uncertainty: '기상청 관측소/격자 기준이며 현장 국지 돌풍·설비 차폐와 다를 수 있으므로 현장 풍향계 확인 필요.'
 *     partial:[ 'endpoint' ... ]   // 일부 예보 조회 실패 시
 *     fetchedAt, fetchedAtKST, source, meta:{ ... }
 *   }
 *
 * 수치 스키마 — 기상청 응답값은 toStrictFiniteNumber()로만 해석한다(boolean·null·undefined·공백 문자열·객체/배열은 NaN → 결측).
 * 풍속 물리 유효 범위는 0 <= ws <= 100 m/s — 벗어나면 windState:'unknown' 「관측 불가」로 표기하고 방향을 산출하지 않는다.
 */
'use strict';

const RL = require('./_ratelimit');
const REGIONS_DATA = require('../data/kmaRegions.json');
const ASOS_STATIONS = require('../data/kmaAsosStations.json');

const KMA_ORIGIN = 'https://apihub.kma.go.kr';
const KMA_ASOS_URL = KMA_ORIGIN + '/api/typ01/url/kma_sfctm3.php';
const HISTORY_SOURCE_LABEL = '기상청 API허브 · 지상관측(ASOS) 시간자료(기간 조회) kma_sfctm3.php';
const HISTORY_FETCH_TIMEOUT_MS = 10000;   // 과거 이력 KMA 호출 1회 상한(응답이 느릴 때가 있어 10초 · maxDuration 15초 안)
const HISTORY_MAX_SPAN_HOURS = 743;      // 1회 최대 31일(31일 달 1일 00:00 ~ 말일 23:00 = 743시간 차) — API 허용 상한
const KMA_BASE = KMA_ORIGIN + '/api/typ02/openApi/VilageFcstInfoService_2.0';
const ENDPOINTS = {
  ncst: KMA_BASE + '/getUltraSrtNcst',
  ufcst: KMA_BASE + '/getUltraSrtFcst',
  vfcst: KMA_BASE + '/getVilageFcst'
};
const SOURCE_LABEL = '기상청 API허브 · VilageFcstInfoService_2.0 (초단기실황·초단기예보·단기예보)';
const FETCH_TIMEOUT_MS = 6000;       // KMA 호출 1회 상한(응답이 느릴 때가 있어 6초)
const KIND_BUDGET_MS = 11000;      // 한 종류(실황/예보)에 쓰는 전체 시간 상한 — maxDuration 15초 안에 응답한다
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const VILLAGE_BASE_SLOTS = ['0200', '0500', '0800', '1100', '1400', '1700', '2000', '2300'];
const MAX_FORECAST_ROWS = 24;   // 기존 forecast 호환용 상한 — 초단기 6행 + 단기 18행(3시간 간격 약 54시간)
const MAX_FORECAST_ALL = 200;   // forecastAll 상한(안전장치) — 초단기 6행 + 단기예보 최대 3일(3시간 간격 약 20~30행)
const MAX_ROWS_VFCST = 1000;    // 단기예보 3일치는 약 800~900행 — 한 번에 받는다
const MAX_WIND_SPEED_MS = 100;      // 풍속 물리 유효 상한(m/s) — 초과는 이상치(관측 불가)
const STALE_THRESHOLD_MIN = 180;    // 관측·발표시각 경과 주의 기준(분) — 3시간 이상 경과 시 주의
const FUTURE_OBS_TEXT = '관측시각 확인 불가(미래 시각)';   // 관측·발표시각이 현재보다 미래일 때 표기(신선도 단정 금지)
const DATA_SOURCES = {
  ncst: '기상청 초단기실황(getUltraSrtNcst)',
  ufcst: '기상청 초단기예보(getUltraSrtFcst)',
  vfcst: '기상청 단기예보(getVilageFcst)'
};
const UNCERTAINTY_NOTE = '기상청 관측소/격자 기준이며 현장 국지 돌풍·설비 차폐와 다를 수 있으므로 현장 풍향계 확인 필요.';

const PTY = {
  '0': '없음', '1': '비', '2': '비/눈', '3': '눈', '4': '소나기',
  '5': '빗방울', '6': '빗방울·눈날림', '7': '눈날림'
};
const SKY = { '1': '맑음', '3': '구름많음', '4': '흐림' };

/* 16방위 — 기상청 풍향(VEC)은 바람이 '불어오는' 방향이다. */
const DIRS16 = [
  { ko: '북', en: 'N' }, { ko: '북북동', en: 'NNE' }, { ko: '북동', en: 'NE' }, { ko: '동북동', en: 'ENE' },
  { ko: '동', en: 'E' }, { ko: '동남동', en: 'ESE' }, { ko: '남동', en: 'SE' }, { ko: '남남동', en: 'SSE' },
  { ko: '남', en: 'S' }, { ko: '남남서', en: 'SSW' }, { ko: '남서', en: 'SW' }, { ko: '서남서', en: 'WSW' },
  { ko: '서', en: 'W' }, { ko: '서북서', en: 'WNW' }, { ko: '북서', en: 'NW' }, { ko: '북북서', en: 'NNW' }
];

const WARNINGS_UNAVAILABLE = {
  available: false,
  reason: 'not_integrated',
  message: '기상특보는 기상청 API허브 활용신청 승인 전이라 이 화면에서는 제공하지 않습니다. 초단기실황·초단기예보·단기예보 기준 정보입니다.'
};

/* ------------------------------ 공통 유틸 ------------------------------ */
function pad2(n) { return (n < 10 ? '0' : '') + n; }

/* 엄격한 수치 해석 — boolean·null·undefined·공백 문자열·객체/배열·숫자 아닌 문자열은 즉시 NaN.
   (Number('')·Number('   ')·Number(true) 를 0/1 로 받아들이지 않는다.) */
function toStrictFiniteNumber(v) {
  if (typeof v === 'number') return isFinite(v) ? v : NaN;
  if (typeof v !== 'string') return NaN;
  const s = v.trim();
  if (s === '') return NaN;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return NaN;
  const n = Number(s);
  return isFinite(n) ? n : NaN;
}
/* 강수형태(PTY) 코드 해석 — 코드 누락·빈 값은 「없음」이 아니라 「결측」으로 구분한다(비 오는지 안 오는지 단정 금지). */
function precipTypeOf(code) {
  if (code === null || code === undefined) return '결측';
  const s = String(code).trim();
  if (s === '') return '결측';
  return PTY[s] || s;
}
/* 관측시각 라벨 — 기준시각이 없거나 형식이 어긋나면 빈 문자열(가짜 " () 00:00 KST" 라벨을 만들지 않는다). */
function observedLabelOf(dateStr, timeStr) {
  if (kstMillisOf(dateStr, timeStr) === null) return '';
  return dateTimeLabelOf(dateStr, timeStr) + ' KST';
}
/* ASOS 원시 행에서 별칭이 다른 필드를 고른다 — 공식 API 명세는 GST_WD·GST_WS·GST_TM 을 쓴다. */
function pickAlias(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null) return obj[k];
  }
  return undefined;
}
function strictOrNull(v) {
  const n = toStrictFiniteNumber(v);
  return isFinite(n) ? n : null;
}

function toNum(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (v === null || v === undefined) return null;
  const m = String(v).trim().match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

function round1(n) {
  return Math.round(Number(n) * 10) / 10;
}

/* 강수량 해석 — 빈 값·음수(-9 센티널)·물리 범위 밖은 '강수 없음(0 mm)'이 아니라 결측(null)으로 구분한다. */
function rainAmount(v) {
  if (v === null || v === undefined) return { text: '', mm: null };
  const s = String(v).trim();
  if (!s) return { text: '', mm: null };                     // 빈 값 = 결측(강수 없음 0 mm 아님)
  if (/강수없음|없음/.test(s)) return { text: '없음', mm: 0 };
  const n = toNum(s);
  if (n === null) return { text: s, mm: null };
  if (n < 0 || n > 500) return { text: '', mm: null };      // -9 센티널·물리 범위 밖 = 결측
  if (n === 0) return { text: '0 mm', mm: 0 };
  return { text: /\d\s*(?:mm|cm)/i.test(s) ? s : s + ' mm', mm: n };
}

/* 풍향·풍속 유효성 — CA 비상대응에서는 정온·결측·이상치를 방향으로 바꾸지 않는다. */
const CALM_SPEED_MS = 0.5;   // 이 값 미만은 정온(무풍)으로 본다. 기상청 관측 풍속은 0.1 m/s 단위.

function validWindDir(deg) {
  const n = toStrictFiniteNumber(deg);
  if (!isFinite(n) || n < 0 || n > 360) return null;   // 공백·boolean·음수·-999 등 결측/이상치·360 초과 = 무효
  return ((n % 360) + 360) % 360;
}

function validWindSpeed(ms) {
  const n = toStrictFiniteNumber(ms);
  if (!isFinite(n) || n < 0 || n > MAX_WIND_SPEED_MS) return null;   // 0 <= ws <= 100 m/s 물리 유효 범위
  return n;
}

/** 풍향·풍속을 상태로 분류한다: ok | calm | unknown */
function analyzeWind(dirDeg, speedMs) {
  const rawSp = toStrictFiniteNumber(speedMs);
  if (!isFinite(rawSp)) return { state: 'unknown', dirDeg: null, speedMs: null, reason: 'speed_missing' };
  if (rawSp < 0 || rawSp > MAX_WIND_SPEED_MS) return { state: 'unknown', dirDeg: null, speedMs: null, reason: 'speed_invalid' };
  if (rawSp < CALM_SPEED_MS) return { state: 'calm', dirDeg: null, speedMs: rawSp, reason: 'calm' };
  const dg = validWindDir(dirDeg);
  if (dg === null) return { state: 'unknown', dirDeg: null, speedMs: rawSp, reason: 'dir_invalid' };
  return { state: 'ok', dirDeg: dg, speedMs: rawSp, reason: '' };
}

function dir16(deg) {
  const d = validWindDir(deg);
  if (d === null) return null;
  const i = Math.floor((d + 11.25) / 22.5) % 16;
  return DIRS16[i];
}

function downwindOf(deg) {
  const d = validWindDir(deg);
  if (d === null) return null;
  return (d + 180) % 360;
}

/**
 * 기상청 체감온도 산출식
 *  · 여름철(5~9월) — 기온·습도(Stull 습구온도 추정식) 기반
 *      Tw = Ta*atan(0.151977*(RH+8.313659)^0.5) + atan(Ta+RH) - atan(RH-1.676331)
 *           + 0.00391838*RH^1.5*atan(0.023101*RH) - 4.686035
 *      체감온도 = -0.2442 + 0.55399*Tw + 0.45535*Ta - 0.0022*Tw^2 + 0.00278*Tw*Ta + 3.0
 *  · 겨울철(10~4월) — 기온·풍속 기반 (기온 10°C 이하, 풍속 1.3 m/s 이상일 때만 산출)
 *      V(km/h) = 풍속(m/s)*3.6,  체감온도 = 13.12 + 0.6215*Ta - 11.37*V^0.16 + 0.3965*V^0.16*Ta
 *  · 조건을 벗어나면 기온을 그대로 쓴다(applied:false).
 * 근거: 기상자료개방포털 「체감온도」 자료설명(2022.6.2. 여름철 식 변경), 기상청 보도자료(2023.5.15. 체감온도 기반 폭염특보).
 */
function calcFeelsLike(input) {
  const tempC = strictOrNull(input && input.tempC);
  const humidityPct = strictOrNull(input && input.humidityPct);
  const windSpeedMs = validWindSpeed(input && input.windSpeedMs);
  const month = Number(input && input.month);
  if (tempC === null || !isFinite(month) || month < 1 || month > 12) {
    return { value: null, applied: false, season: null, basis: '체감온도 계산 불가(기온·월 정보 없음)' };
  }
  if (month >= 5 && month <= 9) {
    if (humidityPct === null) {
      return { value: round1(tempC), applied: false, season: 'summer', basis: '여름철 체감온도 계산에 필요한 습도가 없어 기온을 그대로 표시합니다.' };
    }
    const rh = Math.max(0, Math.min(100, humidityPct));
    const Tw = tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
      + Math.atan(tempC + rh)
      - Math.atan(rh - 1.676331)
      + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh)
      - 4.686035;
    const v = -0.2442 + 0.55399 * Tw + 0.45535 * tempC - 0.0022 * Tw * Tw + 0.00278 * Tw * tempC + 3.0;
    return {
      value: round1(v), applied: true, season: 'summer',
      basis: '기상청 여름철 체감온도 산출식(5~9월, 기온·습구온도(Stull 추정식))'
    };
  }
  const ws = windSpeedMs === null ? 0 : windSpeedMs;
  if (tempC <= 10 && ws >= 1.3) {
    const vKmh = ws * 3.6;
    const p = Math.pow(vKmh, 0.16);
    const v = 13.12 + 0.6215 * tempC - 11.37 * p + 0.3965 * tempC * p;
    return {
      value: round1(v), applied: true, season: 'winter',
      basis: '기상청 겨울철 체감온도 산출식(10~4월, 기온 10°C 이하·풍속 1.3 m/s 이상)'
    };
  }
  return {
    value: round1(tempC), applied: false, season: 'winter',
    basis: '기상청 겨울철 체감온도 산출 조건(기온 10°C 이하·풍속 1.3 m/s 이상) 미충족 — 기온을 그대로 표시'
  };
}

/* ------------------------------ 시간(KST) ------------------------------ */
function kstParts(nowMs) {
  const d = new Date(Number(nowMs) + KST_OFFSET_MS);
  return {
    y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(),
    hh: d.getUTCHours(), mm: d.getUTCMinutes()
  };
}
function ymdOf(p) { return String(p.y) + pad2(p.m) + pad2(p.d); }
function hmOf(p) { return pad2(p.hh) + pad2(p.mm); }
function kstDateTimeLabel(nowMs) {
  const p = kstParts(nowMs);
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)} ${pad2(p.hh)}:${pad2(p.mm)} KST`;
}

function weekdayKo(dateStr) {
  const s = String(dateStr || '');
  if (!/^\d{8}$/.test(s)) return '';
  const d = new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8))));
  return ['일', '월', '화', '수', '목', '금', '토'][d.getUTCDay()] || '';
}
function dateLabelOf(dateStr) {
  const s = String(dateStr || '');
  if (!/^\d{8}$/.test(s)) return s;
  return `${s.slice(0, 4)}.${s.slice(4, 6)}.${s.slice(6, 8)}`;
}
function dateTimeLabelOf(dateStr, timeStr) {
  const t = String(timeStr || '').padStart(4, '0');
  return `${dateLabelOf(dateStr)} (${weekdayKo(dateStr)}) ${t.slice(0, 2)}:${t.slice(2, 4)}`;
}

/* ------------------------------ 신선도(경과 시간) ------------------------------ */
function kstMillisOf(dateStr, timeStr) {
  const d = String(dateStr || ''), t = String(timeStr || '');
  if (!/^\d{8}$/.test(d) || !/^\d{4}$/.test(t)) return null;
  const y = Number(d.slice(0, 4)), mo = Number(d.slice(4, 6)) - 1, da = Number(d.slice(6, 8));
  const hh = Number(t.slice(0, 2)), mi = Number(t.slice(2, 4));
  if (hh < 0 || hh > 23 || mi < 0 || mi > 59) return null;
  const back = new Date(Date.UTC(y, mo, da, hh, mi));
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo || back.getUTCDate() !== da || back.getUTCHours() !== hh || back.getUTCMinutes() !== mi) return null;
  return back.getTime() - KST_OFFSET_MS;
}
function ageMinutesOf(dateStr, timeStr, nowMs) {
  const t = kstMillisOf(dateStr, timeStr);
  const now = Number(nowMs);
  if (t === null || !isFinite(now)) return null;
  return Math.round((now - t) / 60000);
}
function formatAgeMinutes(min) {
  const m = strictOrNull(min);
  if (m === null) return '확인 불가';
  if (m < 0) return FUTURE_OBS_TEXT;   // 미래 시각을 0분으로 표시하지 않는다
  const v = Math.round(m);
  if (v < 60) return v + '분';
  const h = Math.floor(v / 60), r = v % 60;
  return r ? h + '시간 ' + r + '분' : h + '시간';
}
/* 신선도 1건 — 관측·발표시각이 현재(now)보다 미래(ageMin < 0)면 fresh 가 아니라
   unknown(미래 시각) · stale:true 로 분류해 CA 방향 단정을 막는다. */
function freshnessEntry(kind, base, nowMs) {
  const date = base && base.date ? String(base.date) : null;
  const time = base && base.time ? String(base.time) : null;
  const ageMin = ageMinutesOf(date, time, nowMs);
  const future = ageMin !== null && ageMin < 0;
  let status = 'unknown';
  if (ageMin !== null && !future) status = ageMin >= STALE_THRESHOLD_MIN ? 'stale' : 'fresh';
  const label = (date && time && kstMillisOf(date, time) !== null) ? dateTimeLabelOf(date, time) + ' KST' : '';
  return {
    kind: kind, date: date, time: time, label: label,
    ageMin: ageMin, ageText: formatAgeMinutes(ageMin),
    future: future,
    stale: future ? true : (status !== 'fresh'), status: status,
    thresholdMin: STALE_THRESHOLD_MIN,
    source: DATA_SOURCES[kind] || ''
  };
}
/* 예보 발표시각 경고 문구 — 미래 시각 · 누락 · 3시간 이상 경과를 구분해 명시한다. */
function forecastFreshWarning(name, e) {
  if (!e) return '';
  if (e.future) return name + ' 발표시각이 현재 시각보다 미래로 표시되어 확인할 수 없습니다(' + FUTURE_OBS_TEXT + ' · ' + (e.label || '발표시각 미상') + ').';
  if (e.status === 'unknown') return name + ' 발표시각이 누락되어 확인할 수 없습니다(발표시각 미상).';
  if (e.status === 'stale') return name + ' 발표시각이 ' + Math.round(STALE_THRESHOLD_MIN / 60) + '시간 이상 경과했습니다(' + (e.label || '발표시각 미상') + ' · 경과 ' + e.ageText + ').';
  return '';
}
function buildFreshness(bases, nowMs) {
  const b = bases || {};
  const observed = freshnessEntry('ncst', b.observed, nowMs);
  const ultra = freshnessEntry('ufcst', b.ultra, nowMs);
  const village = freshnessEntry('vfcst', b.village, nowMs);
  let message = '';
  if (observed.future) {
    message = '실황 관측시각이 현재 시각보다 미래로 표시되어 시각을 확인할 수 없습니다(' + FUTURE_OBS_TEXT + ' · ' + (observed.label || '관측시각 미상') + '). 현재 현장 상태를 현장 풍향계로 직접 확인하세요.';
  } else if (observed.status === 'stale') {
    message = '실황 관측시각이 ' + Math.round(STALE_THRESHOLD_MIN / 60) + '시간 이상 경과했습니다(경과 ' + observed.ageText + '). 현재 현장 상태와 다를 수 있으므로 새로고침하거나 현장 풍향계로 확인하세요.';
  } else if (observed.status === 'unknown') {
    message = '실황 관측시각을 확인할 수 없습니다. 현재 현장 상태를 현장 풍향계로 직접 확인하세요.';
  }
  const forecastWarnings = [];
  const uw = forecastFreshWarning('초단기예보', ultra);
  if (uw) forecastWarnings.push(uw);
  const vw = forecastFreshWarning('단기예보', village);
  if (vw) forecastWarnings.push(vw);
  return {
    thresholdMin: STALE_THRESHOLD_MIN,
    observed: observed, ultra: ultra, village: village,
    stale: observed.status === 'stale' || observed.future, status: observed.status,
    message: message,
    forecastStale: ultra.stale || village.stale, forecastWarnings: forecastWarnings,
    uncertainty: UNCERTAINTY_NOTE
  };
}

/* 발표/제공 시각 — 보수적으로 가장 최근에 제공된 기준시각을 고른다. */
function prevSlot(date, time, steps) {
  // KST 벽시계 기준으로 steps 시간 이전 슬롯 (예: 초단기 1시간, 단기 3시간 — 발표 슬롯을 그대로 유지한다)
  const y = Number(date.slice(0, 4)), m = Number(date.slice(4, 6)), d = Number(date.slice(6, 8));
  const hh = Number(time.slice(0, 2)), mm = Number(time.slice(2, 4));
  const dt = new Date(Date.UTC(y, m - 1, d, hh, mm) - steps * 3600 * 1000);
  const out = { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(), hh: dt.getUTCHours() };
  return { date: ymdOf(out), time: pad2(out.hh) + '00' };
}

function computeBases(nowMs) {
  const p = kstParts(nowMs);
  const date = ymdOf(p);
  // 초단기실황·초단기예보: 매시간 정시 자료. 정시 직후(0~14분)는 직전 시간, 그 이후는 당시 정시로 요청한다.
  // (기상청 API허브가 아직 발표 전이면 직전 자료를 주거나 NODATA 를 주므로 fetchWithFallback 이 한 슬롯씩 되돌린다.)
  const hour = p.mm >= 15 ? p.hh : p.hh - 1;
  const ncst = dateAndHour(date, hour);
  const ufcst = dateAndHour(date, hour);
  // 단기예보: 02·05·08·11·14·17·20·23시 발표, 제공은 발표 10분 후
  const q = kstParts(nowMs - 10 * 60 * 1000);
  const qhm = pad2(q.hh) + pad2(q.mm);
  let vSlot = VILLAGE_BASE_SLOTS[VILLAGE_BASE_SLOTS.length - 1];
  let vDate = ymdOf(q);
  if (qhm < VILLAGE_BASE_SLOTS[0]) {
    vDate = dateAndHour(ymdOf(q), -1).date;   // 00:00~00:09 는 전날 23:00 발표
  } else {
    for (const s of VILLAGE_BASE_SLOTS) { if (s <= qhm) vSlot = s; }
  }
  return {
    ncst: ncst,
    ufcst: ufcst,
    vfcst: { date: vDate, time: vSlot }
  };
}

/* date(YYYYMMDD)에서 hh시간(음수 가능)을 더해 {date,time:'HH00'} 반환 */
function dateAndHour(dateStr, hh) {
  let ms = Date.UTC(Number(dateStr.slice(0, 4)), Number(dateStr.slice(4, 6)) - 1, Number(dateStr.slice(6, 8)), 0, 0) + hh * 3600 * 1000;
  const d = new Date(ms);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, day = d.getUTCDate();
  return { date: String(y) + pad2(m) + pad2(day), time: pad2(d.getUTCHours()) + '00' };
}

/* ------------------------------ KMA 응답 파싱 ------------------------------ */
function kmaItems(json) {
  const r = json && json.response;
  const header = (r && r.header) || {};
  const code = String(header.resultCode || '');
  let items = [];
  try {
    const raw = r.body.items.item;
    items = Array.isArray(raw) ? raw : (raw ? [raw] : []);
  } catch (e) { items = []; }
  return { code: code, msg: String(header.resultMsg || ''), items: items, totalCount: Number(r && r.body && r.body.totalCount) || items.length };
}

function parseNcst(json) {
  const { code, msg, items } = kmaItems(json);
  if (code !== '00') return { ok: false, code: code, message: msg, current: null };
  const m = {};
  let baseDate = '', baseTime = '';
  items.forEach((it) => {
    if (!it) return;
    m[it.category] = it.obsrValue !== undefined ? it.obsrValue : it.fcstValue;
    if (!baseDate && it.baseDate) baseDate = it.baseDate;
    if (!baseTime && it.baseTime) baseTime = it.baseTime;
  });
  if (!items.length) return { ok: false, code: 'nodata', message: '초단기실황 자료 없음', current: null };
  const tempC = strictOrNull(m.T1H);
  const humidityPct = strictOrNull(m.REH);
  const windDirDeg = strictOrNull(m.VEC);
  const windSpeedMs = strictOrNull(m.WSD);
  const ptyCode = m.PTY !== undefined ? String(m.PTY) : '';
  const rain = rainAmount(m.RN1);
  return {
    ok: true, code: code, baseDate: baseDate, baseTime: baseTime,
    current: {
      baseDate: baseDate, baseTime: baseTime,
      observedLabel: observedLabelOf(baseDate, baseTime),
      tempC: tempC, humidityPct: humidityPct,
      windDirDeg: windDirDeg, windSpeedMs: windSpeedMs,
      precipTypeCode: ptyCode, precipType: precipTypeOf(m.PTY),
      precipAmount1h: rain.mm, precipAmount1hText: rain.text,
      uMs: strictOrNull(m.UUU), vMs: strictOrNull(m.VVV),
      _month: Number(baseDate.slice(4, 6)) || null
    }
  };
}

function groupByTime(items) {
  const map = new Map();
  items.forEach((it) => {
    if (!it || !it.fcstDate || !it.fcstTime) return;
    const key = String(it.fcstDate) + String(it.fcstTime);
    if (!map.has(key)) map.set(key, { date: String(it.fcstDate), time: String(it.fcstTime), baseDate: String(it.baseDate || ''), baseTime: String(it.baseTime || ''), v: {} });
    const g = map.get(key);
    g.v[it.category] = it.fcstValue !== undefined ? it.fcstValue : it.obsrValue;
  });
  return Array.from(map.values()).sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : a.date + a.time > b.date + b.time ? 1 : 0));
}

function parseUltraFcst(json) {
  const { code, msg, items } = kmaItems(json);
  if (code !== '00') return { ok: false, code: code, message: msg, rows: [] };
  const groups = groupByTime(items);
  const rows = groups.map((g) => {
    const v = g.v;
    return {
      source: 'ultra', date: g.date, time: g.time, baseDate: g.baseDate, baseTime: g.baseTime,
      tempC: strictOrNull(v.T1H), humidityPct: strictOrNull(v.REH),
      windDirDeg: strictOrNull(v.VEC), windSpeedMs: strictOrNull(v.WSD),
      precipProbPct: strictOrNull(v.POP), precipTypeCode: v.PTY !== undefined ? String(v.PTY) : '',
      precipType: precipTypeOf(v.PTY),
      precipAmount: rainAmount(v.RN1).text,
      skyCode: v.SKY !== undefined ? String(v.SKY) : '', sky: SKY[String(v.SKY)] || '',
      lightning: strictOrNull(v.LGT), uMs: strictOrNull(v.UUU), vMs: strictOrNull(v.VVV)
    };
  }).filter((r) => r.tempC !== null || r.windSpeedMs !== null || r.humidityPct !== null);
  return { ok: true, code: code, baseDate: rows[0] ? rows[0].baseDate : '', baseTime: rows[0] ? rows[0].baseTime : '', rows: rows };
}

function parseVillageFcst(json) {
  const { code, msg, items } = kmaItems(json);
  if (code !== '00') return { ok: false, code: code, message: msg, rows: [], daily: [] };
  const dailyMap = new Map();
  const rest = [];
  items.forEach((it) => {
    if (!it) return;
    if (it.category === 'TMX' || it.category === 'TMN') {
      const key = String(it.fcstDate || '');
      if (!dailyMap.has(key)) dailyMap.set(key, { date: key });
      const d = dailyMap.get(key);
      if (it.category === 'TMX') d.tmaxC = strictOrNull(it.fcstValue);
      else d.tminC = strictOrNull(it.fcstValue);
      return;
    }
    rest.push(it);
  });
  const groups = groupByTime(rest);
  const rows = groups.map((g) => {
    const v = g.v;
    return {
      source: 'village', date: g.date, time: g.time, baseDate: g.baseDate, baseTime: g.baseTime,
      tempC: strictOrNull(v.TMP !== undefined ? v.TMP : v.T1H), humidityPct: strictOrNull(v.REH),
      windDirDeg: strictOrNull(v.VEC), windSpeedMs: strictOrNull(v.WSD),
      precipProbPct: strictOrNull(v.POP), precipTypeCode: v.PTY !== undefined ? String(v.PTY) : '',
      precipType: precipTypeOf(v.PTY),
      precipAmount: rainAmount(v.PCP).text,
      skyCode: v.SKY !== undefined ? String(v.SKY) : '', sky: SKY[String(v.SKY)] || '',
      lightning: null, uMs: strictOrNull(v.UUU), vMs: strictOrNull(v.VVV)
    };
  }).filter((r) => r.tempC !== null || r.windSpeedMs !== null || r.humidityPct !== null);
  const daily = Array.from(dailyMap.values())
    .filter((d) => d.tminC !== undefined || d.tmaxC !== undefined)
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .map((d) => ({
      date: d.date, dateLabel: dateLabelOf(d.date), weekday: weekdayKo(d.date),
      tminC: d.tminC === undefined ? null : d.tminC, tmaxC: d.tmaxC === undefined ? null : d.tmaxC
    }));
  return { ok: true, code: code, baseDate: rows[0] ? rows[0].baseDate : '', baseTime: rows[0] ? rows[0].baseTime : '', rows: rows, daily: daily };
}

/* 풍향·풍속 상태에 따른 공통 필드 — 정온/관측 불가는 방향 라벨을 만들지 않는다. */
const WIND_STATE_LABELS = { calm: '정온(무풍)', unknown: '관측 불가' };

function windNoteOf(an) {
  if (an.state === 'calm') return '풍속 ' + an.speedMs + ' m/s — 정온(무풍) 상태이므로 풍향·풍하 방향을 표시하지 않습니다.';
  if (an.state === 'unknown') {
    if (an.reason === 'dir_invalid') return '풍향 관측값이 0~360° 범위를 벗어났거나 숫자가 아니어서 풍향·풍하 방향을 표시하지 않습니다(관측 불가).';
    if (an.reason === 'speed_invalid') return '풍속 관측값이 물리적 유효 범위(0~100 m/s)를 벗어났거나 숫자가 아니어서 풍향·풍하 방향을 표시하지 않습니다(관측 불가).';
    return '풍속 관측값이 없거나 음수·형식이 잘못되어 풍향·풍하 방향을 표시하지 않습니다(관측 불가).';
  }
  return '';
}

function windFieldsOf(an) {
  const ok = an.state === 'ok';
  const dir = ok ? dir16(an.dirDeg) : null;
  const dwDeg = ok ? downwindOf(an.dirDeg) : null;
  const dw = ok ? dir16(dwDeg) : null;
  const fallback = WIND_STATE_LABELS[an.state] || null;
  return {
    windState: an.state,
    windNote: windNoteOf(an),
    windDirDeg: ok ? round1(an.dirDeg) : null,
    windSpeedMs: an.speedMs,
    windDir16: dir ? dir.ko : null,
    windDir16En: dir ? dir.en : null,
    windDirLabel: dir ? dir.ko + '풍' : fallback,
    downwindDeg: dwDeg === null ? null : round1(dwDeg),
    downwindDir16: dw ? dw.ko : null,
    downwindDir16En: dw ? dw.en : null,
    downwindDirLabel: dw ? dw.ko + '쪽' : fallback
  };
}

/* 예보 행 하나에 풍향 16방위·풍하방향·체감온도·시각 라벨을 붙인다. */
function enrichForecastRow(r) {
  const month = Number(String(r.date || '').slice(4, 6)) || null;
  const an = analyzeWind(r.windDirDeg, r.windSpeedMs);
  const wf = windFieldsOf(an);
  const fl = calcFeelsLike({ tempC: r.tempC, humidityPct: r.humidityPct, windSpeedMs: an.speedMs, month: month });
  return Object.assign({}, r, wf, {
    dateTime: String(r.date || '') + String(r.time || ''),
    timeLabel: dateTimeLabelOf(r.date, r.time),
    feelsLikeC: fl.value, feelsLikeApplied: fl.applied, feelsLikeSeason: fl.season, feelsLikeBasis: fl.basis
  });
}

function enrichCurrent(cur) {
  const an = analyzeWind(cur.windDirDeg, cur.windSpeedMs);
  const wf = windFieldsOf(an);
  const fl = calcFeelsLike({ tempC: cur.tempC, humidityPct: cur.humidityPct, windSpeedMs: an.speedMs, month: cur._month });
  const out = Object.assign({}, cur, wf, {
    feelsLikeC: fl.value, feelsLikeApplied: fl.applied, feelsLikeSeason: fl.season, feelsLikeBasis: fl.basis
  });
  delete out._month;
  return out;
}

function buildForecast(ultraRows, villageRows, maxRows) {
  const limit = maxRows || MAX_FORECAST_ROWS;
  const ultra = (ultraRows || []).slice().sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
  const lastKey = ultra.length ? ultra[ultra.length - 1].date + ultra[ultra.length - 1].time : '';
  const out = ultra.map((r) => enrichForecastRow(Object.assign({}, r, { source: 'ultra' })));
  const village = (villageRows || []).slice().sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
  for (const r of village) {
    if (out.length >= limit) break;
    const key = r.date + r.time;
    if (lastKey && key <= lastKey) continue;
    out.push(enrichForecastRow(Object.assign({}, r, { source: 'village' })));
  }
  return out;
}

/* ------------------------------ ASOS 관측소 매핑(과거 장기 이력) ------------------------------ */
const ASOS_BY_STN = new Map((ASOS_STATIONS.stations || []).map((s) => [Number(s.stn), s]));

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088;
  const p1 = lat1 * Math.PI / 180, p2 = lat2 * Math.PI / 180;
  const dp = (lat2 - lat1) * Math.PI / 180, dl = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** 좌표(lat·lon)와 가장 가까운 공식 ASOS 관측소 — 거리 km(0.1 단위) 포함. */
function nearestAsos(lat, lon) {
  const la = Number(lat), lo = Number(lon);
  if (lat === null || lat === undefined || lon === null || lon === undefined || !isFinite(la) || !isFinite(lo)) return null;
  let best = null, bestKm = Infinity;
  for (const s of (ASOS_STATIONS.stations || [])) {
    const d = haversineKm(la, lo, s.lat, s.lon);
    if (d < bestKm) { bestKm = d; best = s; }
  }
  if (!best) return null;
  return { stn: best.stn, name: best.name, lat: best.lat, lon: best.lon, start: best.start || '', distanceKm: round1(bestKm) };
}

function stationInfoOf(s, region) {
  return {
    stn: s.stn, name: s.name, lat: s.lat, lon: s.lon, start: s.start || '',
    distanceKm: region && region.asos && region.asos.stn === s.stn ? region.asos.distanceKm : null
  };
}

/* ------------------------------ 지역 해석 ------------------------------ */
const REGION_BY_ID = new Map((REGIONS_DATA.regions || []).map((r) => [r.id, r]));

function resolveRegion(query) {
  const q = query || {};
  if (q.region) {
    const r = REGION_BY_ID.get(String(q.region));
    if (!r) return { ok: false, status: 400, error: 'unknown_region', message: '지원하지 않는 지역입니다.' };
    return { ok: true, region: { id: r.id, name: r.name, sido: r.sido, nx: r.nx, ny: r.ny, lat: r.lat, lon: r.lon, asos: nearestAsos(r.lat, r.lon) } };
  }
  if (q.nx !== undefined || q.ny !== undefined) {
    const nx = Number(q.nx), ny = Number(q.ny);
    if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < 1 || nx > 149 || ny < 1 || ny > 253) {
      return { ok: false, status: 400, error: 'invalid_grid', message: '격자 좌표는 nx 1~149 · ny 1~253 범위의 정수여야 합니다.' };
    }
    const name = String(q.name || '').trim().slice(0, 30) || (`격자 ${nx},${ny}`);
    // 등록된 지역과 같은 격자면 그 이름·시도를 쓴다
    const hit = (REGIONS_DATA.regions || []).find((r) => r.nx === nx && r.ny === ny);
    return {
      ok: true,
      region: hit ? { id: hit.id, name: hit.name, sido: hit.sido, nx: hit.nx, ny: hit.ny, lat: hit.lat, lon: hit.lon, asos: nearestAsos(hit.lat, hit.lon) }
        : { id: null, name: name, sido: '', nx: nx, ny: ny, lat: null, lon: null, asos: null }
    };
  }
  return { ok: false, status: 400, error: 'missing_region', message: '지역(region) 또는 격자(nx·ny)를 지정하세요. 예: /api/kma-weather?region=busan' };
}

/* ------------------------------ KMA 호출 ------------------------------ */
function buildKmaUrl(kind, base, nx, ny, authKey) {
  const params = new URLSearchParams();
  params.set('pageNo', '1');
  params.set('numOfRows', kind === 'vfcst' ? String(MAX_ROWS_VFCST) : '100');
  params.set('dataType', 'JSON');
  params.set('base_date', base.date);
  params.set('base_time', base.time);
  params.set('nx', String(nx));
  params.set('ny', String(ny));
  params.set('authKey', authKey);
  return ENDPOINTS[kind] + '?' + params.toString();
}

async function fetchKmaJson(kind, base, nx, ny, authKey, timeoutMs) {
  let url;
  try { url = buildKmaUrl(kind, base, nx, ny, authKey); } catch (e) { throw makeErr('bad_request', '요청 주소를 만들지 못했습니다.'); }
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, timeoutMs || FETCH_TIMEOUT_MS) : null;
  try {
    const res = await fetch(url, { signal: ctrl ? ctrl.signal : undefined, headers: { Accept: 'application/json' } });
    if (res.status === 401 || res.status === 403) throw makeErr('upstream_auth', '기상청 API가 이 요청을 거부했습니다(HTTP ' + res.status + ').');
    if (res.status === 429) throw makeErr('upstream_rate_limit', '기상청 API허브 호출 한도에 걸렸습니다.');
    if (!res.ok) throw makeErr('upstream_http', '기상청 API가 HTTP ' + res.status + ' 로 응답했습니다.');
    let json;
    try { json = await res.json(); } catch (e) { throw makeErr('upstream_parse', '기상청 API 응답을 해석하지 못했습니다.'); }
    return json;
  } catch (e) {
    if (e && e.kma) throw e;   /* 우리가 만든 오류만 그대로 던진다(DOMException 의 code=20 같은 값과 섞이지 않게) */
    const isAbort = e && (e.name === 'AbortError' || Number(e.code) === 20 || /abort/i.test(String(e.message || '')));
    throw makeErr(isAbort ? 'upstream_timeout' : 'upstream_network', isAbort ? '기상청 API 응답 시간이 초과되었습니다.' : '기상청 API에 연결하지 못했습니다.');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function makeErr(code, message) {
  const e = new Error(message);
  e.code = code;
  e.kma = true;
  e.userMessage = message;
  return e;
}

/* 기준시각을 한 칸씩 앞당겨 가며 유효한 응답(resultCode 00 + 자료 있음)을 찾는다. */
async function fetchWithFallback(kind, nowMs, nx, ny, authKey, parseFn, opts) {
  const o = opts || {};
  const timeoutMs = Math.max(1000, Number(o.timeoutMs) || FETCH_TIMEOUT_MS);
  const budgetMs = Math.max(1500, Number(o.budgetMs) || KIND_BUDGET_MS);
  const started = Date.now();
  const bases = computeBases(nowMs);
  let cur = bases[kind];
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    const remain = budgetMs - (Date.now() - started);
    if (i > 0 && remain < 1500) break;
    try {
      const json = await fetchKmaJson(kind, cur, nx, ny, authKey, Math.min(timeoutMs, Math.max(1000, remain)));
      const parsed = parseFn(json);
      if (parsed && parsed.ok) return { parsed: parsed, base: cur };
      lastErr = makeErr('upstream_' + kind + '_' + (parsed ? parsed.code : 'error'), (parsed && parsed.message) || '자료 없음');
      // 인증·권한 오류는 재시도해도 같으므로 바로 멈춘다
      if (parsed && ['30', '31', '32'].indexOf(String(parsed.code)) > -1) {
        lastErr = makeErr('upstream_auth', '기상청 API 인증키가 이 API에 등록되지 않았거나 만료되었습니다.');
        break;
      }
    } catch (e) {
      lastErr = e;
      if (e && e.code === 'upstream_auth') break;   // 401·403 은 기준시각을 바꿔도 같다
    }
    cur = prevSlot(cur.date, cur.time, kind === 'vfcst' ? 3 : 1);
  }
  throw lastErr || makeErr('upstream_no_data', '기상청 자료를 받지 못했습니다.');
}

/* ------------------------------ 과거 ASOS 이력(mode=history) ------------------------------ */
/* KST 벽시계 압축키: YYYYMMDDHHMM(12) · YYYYMMDDHH(10) · YYYYMMDD(8) → 12자리. 형식·달력이 이상하면 null. */
function parseCompactKst(v, isEnd) {
  if (v === null || v === undefined) return null;
  let s = String(v).trim().replace(/\D/g, '');
  if (!s) return null;
  if (s.length === 8) s = s + (isEnd ? '2300' : '0000');
  else if (s.length === 10) s = s + '00';
  if (s.length !== 12) return null;
  const y = Number(s.slice(0, 4)), mo = Number(s.slice(4, 6)), d = Number(s.slice(6, 8));
  const hh = Number(s.slice(8, 10)), mi = Number(s.slice(10, 12));
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mi > 59) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return s;
}
/* KST 벽시계 압축키를 UTC 달력 숫자 ms 로 (KST 는 DST 없음 → 벽시계 산술로 충분) */
function compactKstMs(k) {
  return Date.UTC(Number(k.slice(0, 4)), Number(k.slice(4, 6)) - 1, Number(k.slice(6, 8)), Number(k.slice(8, 10)), Number(k.slice(10, 12)));
}
/* 지금 KST 시각의 정시 키(YYYYMMDDHH00) — 진행 중인 시간은 아직 완성되지 않아 제외한다. */
function kstHourKey(nowMs) {
  const p = kstParts(nowMs);
  return String(p.y) + pad2(p.m) + pad2(p.d) + pad2(p.hh) + '00';
}
function compactLabel(k) {
  return k.slice(0, 4) + '.' + k.slice(4, 6) + '.' + k.slice(6, 8) + ' ' + k.slice(8, 10) + ':' + k.slice(10, 12);
}

/* ASOS 응답 수치 — "-.2" 같은 기상청 표기 포함. "", "-", "." 는 null. */
function histNum(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s || s === '-' || s === '.') return null;
  if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return isFinite(n) ? n : null;
}
function boundedNum(n, min, max) {
  if (n === null || n === undefined || !isFinite(n)) return null;
  if (n < min || n > max) return null;
  return n;
}
/* ASOS WD(36방위): 1→10° … 36→360°(북), 0은 정온(무풍)으로 방향 없음. 범위 밖·결측(-9)은 null. */
function wd36ToDeg(v) {
  const n = histNum(v);
  if (n === null || !Number.isInteger(n) || n < 0 || n > 36) return null;
  if (n === 0) return null;
  if (n === 36) return 0;
  return n * 10;
}
/* 돌풍 시각 hhmm (-9·결측 → null) */
function gustTimeOf(v) {
  const s = String(v === null || v === undefined ? '' : v).trim();
  if (!/^\d{1,4}$/.test(s)) return null;
  const t = s.padStart(4, '0');
  if (Number(t.slice(0, 2)) > 23 || Number(t.slice(2, 4)) > 59) return null;
  return t;
}

/**
 * ASOS 시간행 1개(raw) → 정규화 행(가벼운 키) — 돌풍은 GST_* 공식 명세와 _GST 이전 표기를 모두 읽는다.
 *   { tm:'YYYYMMDDHHMM', ta:기온°C, hm:습도%, wd:풍향°(null=정온/결측), ws:풍속m/s,
 *     gd:돌풍향°, gs:돌풍속m/s, gt:돌풍시각'HHMM', rn:강수량mm, pa:현지기압hPa }
 * · -9 센티널: 풍속·습도·기압·강수·돌풍은 결측(null). 단 기온(TA)·이슬점(TD)의 -9°C 는
 *   겨울철 실제 관측값 사례를 확인해 보존한다(값 범위 검사만 적용).
 * · 강수량 RN -9 는 '무강수 또는 결측'(IR=3) → null. 합계 계산에서는 0으로 본다.
 */
function normalizeAsosRow(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const tm = String(raw.TM === null || raw.TM === undefined ? '' : raw.TM).trim();
  if (!/^\d{12}$/.test(tm) || parseCompactKst(tm, false) === null) return null;
  const rawStn = raw.STN_ID !== undefined ? raw.STN_ID : (raw.STN !== undefined ? raw.STN : raw.stn);
  const stnNum = (rawStn === null || rawStn === undefined || String(rawStn).trim() === '') ? null : Number(String(rawStn).trim());
  const ta = boundedNum(histNum(raw.TA), -60, 60);
  const hm = boundedNum(histNum(raw.HM), 0, 100);
  let ws = histNum(raw.WS);
  if (ws !== null && (ws < 0 || ws > MAX_WIND_SPEED_MS)) ws = null;   /* 0~100 m/s 물리 유효 범위(실시간과 동일) */
  const wd = wd36ToDeg(raw.WD);
  /* 돌풍 필드는 공식 명세(GST_WD·GST_WS·GST_TM)와 이전 표기(WD_GST·WS_GST·WS_GST_TM)를 모두 읽는다. */
  let gs = histNum(pickAlias(raw, ['GST_WS', 'WS_GST']));
  if (gs !== null && (gs < 0 || gs > MAX_WIND_SPEED_MS)) gs = null;
  const gd = wd36ToDeg(pickAlias(raw, ['GST_WD', 'WD_GST']));
  const gt = gustTimeOf(pickAlias(raw, ['GST_TM', 'WS_GST_TM']));
  let rn = histNum(raw.RN);
  if (rn !== null && (rn < 0 || rn > 500)) rn = null;
  const pa = boundedNum(histNum(raw.PA), 500, 1200);
  return { tm: tm, stn: (stnNum !== null && isFinite(stnNum)) ? stnNum : null, ta: ta, hm: hm, wd: wd, ws: ws, gd: gd, gs: gs, gt: gt, rn: rn, pa: pa };
}
/* 같은 시각 중복 행처럼 "값이 같은가" 비교용 시그니처 */
function asosRowSig(r) {
  return JSON.stringify([r.ta, r.hm, r.wd, r.ws, r.gd, r.gs, r.gt, r.rn, r.pa]);
}
/** kma_sfctm3.php(disp=1) JSON → 정규화 행.
 *  · 배열이면 성공(행이 0개인 것과 "관측값 없음"은 rows.length 0 · empty:true 로 구분),
 *  · result 객체면 오류로 해석,
 *  · 그 밖의 예상치 못한 형식(null·문자열·객체 등)은 0행 ok:true 로 통과시키지 않고
 *    code:'unexpected_schema' 오류로 구분한다.
 *  opts.expectedStn 이 있으면 다른 지점(STN_ID/STN) 행은 otherStation, 지점 정보가 없는 행은 stationMissing 으로 제외하고,
 *  정시(00분)가 아닌 행은 nonHourly 로 제외 · 같은 시각의 값이 다른 중복은 첫 행을 유지하고 conflicts 로 기록한다. */
function parseAsosHistory(json, opts) {
  const o = opts || {};
  const expectedStn = (o.expectedStn !== undefined && o.expectedStn !== null && String(o.expectedStn).trim() !== '') ? Number(o.expectedStn) : null;
  if (Array.isArray(json)) {
    const rows = [];
    let dropped = 0, nonHourly = 0, otherStation = 0, stationMissing = 0;
    for (const raw of json) {
      if (!raw || typeof raw !== 'object') { dropped++; continue; }
      if (expectedStn !== null && isFinite(expectedStn)) {
        const rawStn = raw.STN_ID !== undefined ? raw.STN_ID : (raw.STN !== undefined ? raw.STN : raw.stn);
        const stnStr = (rawStn === null || rawStn === undefined) ? '' : String(rawStn).trim();
        if (stnStr === '') { stationMissing++; continue; }   // 지점 출처를 확인할 수 없는 행은 요청 관측소 일치를 요구할 수 없어 제외
        const n = Number(stnStr);
        if (!isFinite(n) || n !== expectedStn) { otherStation++; continue; }
      }
      const r = normalizeAsosRow(raw);
      if (!r) { dropped++; continue; }
      if (String(r.tm).slice(10, 12) !== '00') { nonHourly++; continue; }
      rows.push(r);
    }
    rows.sort((a, b) => (a.tm < b.tm ? -1 : a.tm > b.tm ? 1 : 0));
    const out = [];
    let duplicates = 0, conflicts = 0;
    for (const r of rows) {
      const last = out[out.length - 1];
      if (last && last.tm === r.tm) {
        if (asosRowSig(last) === asosRowSig(r)) duplicates++;
        else conflicts++;   /* 같은 시각 값 충돌 — 덮어쓰지 않고 먼저 온 행을 유지하고 수를 기록 */
        continue;
      }
      out.push(r);
    }
    return { ok: true, rows: out, rawCount: json.length, dropped: dropped, duplicates: duplicates, nonHourly: nonHourly, otherStation: otherStation, stationMissing: stationMissing, conflicts: conflicts, empty: out.length === 0 };
  }
  if (json && typeof json === 'object' && json.result && typeof json.result === 'object') {
    const status = Number(json.result.status || json.result.code || 0);
    const msg = String(json.result.message || '');
    if (status === 401 || status === 403) return { ok: false, code: 'upstream_auth', message: '기상청 API가 이 요청을 거부했습니다. API허브 활용신청 상태를 확인해 주세요.' };
    if (status === 404) return { ok: false, code: 'upstream_not_found', message: '기상청 API 주소를 찾을 수 없습니다.' };
    if (status === 429) return { ok: false, code: 'upstream_rate_limit', message: '기상청 API허브 호출 한도에 걸렸습니다.' };
    return { ok: false, code: 'upstream_error', message: '기상청 API 오류' + (msg ? ': ' + msg.slice(0, 80) : '') };
  }
  return { ok: false, code: 'unexpected_schema', message: '기상청 이력 응답 형식이 예상과 다릅니다(행 배열 아님). 잠시 후 다시 시도해 주세요.' };
}

function buildAsosUrl(tm1, tm2, stn, authKey) {
  const params = new URLSearchParams();
  params.set('tm1', tm1);
  params.set('tm2', tm2);
  params.set('stn', String(stn));
  params.set('help', '0');
  params.set('disp', '1');
  params.set('authKey', authKey);
  return KMA_ASOS_URL + '?' + params.toString();
}

async function fetchAsosRange(tm1, tm2, stn, authKey, timeoutMs) {
  let url;
  try { url = buildAsosUrl(tm1, tm2, stn, authKey); } catch (e) { throw makeErr('bad_request', '요청 주소를 만들지 못했습니다.'); }
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, timeoutMs || HISTORY_FETCH_TIMEOUT_MS) : null;
  try {
    const res = await fetch(url, { signal: ctrl ? ctrl.signal : undefined, headers: { Accept: 'application/json' } });
    if (res.status === 401 || res.status === 403) throw makeErr('upstream_auth', '기상청 API가 이 요청을 거부했습니다(HTTP ' + res.status + ').');
    if (res.status === 429) throw makeErr('upstream_rate_limit', '기상청 API허브 호출 한도에 걸렸습니다.');
    if (!res.ok) throw makeErr('upstream_http', '기상청 API가 HTTP ' + res.status + ' 로 응답했습니다.');
    let text;
    try { text = (typeof res.text === 'function') ? await res.text() : JSON.stringify(await res.json()); }
    catch (e) { throw makeErr('upstream_parse', '기상청 API 응답을 해석하지 못했습니다.'); }
    text = String(text || '').replace(/^\uFEFF/, '').trim();
    let json;
    try { json = JSON.parse(text); } catch (e) { throw makeErr('upstream_parse', '기상청 API 응답을 해석하지 못했습니다.'); }
    const parsed = parseAsosHistory(json, { expectedStn: stn });
    if (!parsed.ok) throw makeErr(parsed.code, parsed.message);
    return parsed;
  } catch (e) {
    if (e && e.kma) throw e;
    const isAbort = e && (e.name === 'AbortError' || Number(e.code) === 20 || /abort/i.test(String(e.message || '')));
    throw makeErr(isAbort ? 'upstream_timeout' : 'upstream_network', isAbort ? '기상청 이력 조회 응답 시간이 초과되었습니다.' : '기상청 API에 연결하지 못했습니다.');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function resolveHistoryTarget(query) {
  const q = query || {};
  if (q.stn !== undefined && q.stn !== null && String(q.stn).trim() !== '') {
    const stn = Number(String(q.stn).trim());
    const st = Number.isInteger(stn) ? ASOS_BY_STN.get(stn) : null;
    if (!st) return { ok: false, status: 400, error: 'unknown_station', message: '지원하지 않는 ASOS 관측소 번호입니다. (예: 108 서울, 159 부산)' };
    return { ok: true, region: null, station: st };
  }
  const reg = resolveRegion(q);
  if (!reg.ok) return reg;
  const asos = reg.region.asos || nearestAsos(reg.region.lat, reg.region.lon);
  if (!asos) {
    return { ok: false, status: 400, error: 'station_unavailable', message: '이 지역은 가장 가까운 ASOS 관측소 정보가 없어 과거 이력을 조회할 수 없습니다. 지역 목록에서 지역을 선택하세요.' };
  }
  const st = ASOS_BY_STN.get(Number(asos.stn)) || { stn: asos.stn, name: asos.name, lat: asos.lat, lon: asos.lon, start: asos.start || '' };
  return { ok: true, region: reg.region, station: st };
}

/* 기상청 ASOS 기간 조회 — 1회 최대 31일(743시간 차) 범위를 정규화 행으로 돌려준다. */
async function handleHistory(req, res, query) {
  const target = resolveHistoryTarget(query);
  if (!target.ok) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(target.status).json({ ok: false, mode: 'history', error: target.error, message: target.message });
    return;
  }
  const regionInfo = target.region;
  const station = target.station;
  const stationOut = stationInfoOf(station, regionInfo);
  const now = Date.now();
  const nowKey = kstHourKey(now);
  const tm1 = parseCompactKst(query.tm1, false);
  const tm2Parsed = parseCompactKst(query.tm2, true);
  const rangeError = (error, message) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(400).json({ ok: false, mode: 'history', error: error, message: message, region: regionInfo, station: stationOut });
  };
  if (!query.tm1 || !query.tm2) return rangeError('missing_range', '조회 기간(tm1·tm2)을 YYYYMMDDHHMM 형식으로 지정하세요. 예: tm1=202612010000&tm2=202612312300');
  if (!tm1) return rangeError('invalid_tm1', '시작 시각(tm1) 형식이 올바르지 않습니다. YYYYMMDDHHMM(예: 202612010000)으로 지정하세요.');
  if (!tm2Parsed) return rangeError('invalid_tm2', '종료 시각(tm2) 형식이 올바르지 않습니다. YYYYMMDDHHMM(예: 202612312300)으로 지정하세요.');
  let tm2 = tm2Parsed;
  const ms1 = compactKstMs(tm1), ms2 = compactKstMs(tm2);
  if (ms1 > ms2) return rangeError('invalid_range', '시작 시각(tm1)이 종료 시각(tm2)보다 늦습니다.');
  if (tm1 > nowKey) return rangeError('range_future', '미래 기간은 조회할 수 없습니다. 종료 시각을 현재 시각 이전으로 지정하세요.');
  if (tm2 > nowKey) tm2 = nowKey;
  const spanHours = (compactKstMs(tm2) - ms1) / 3600000;
  if (spanHours > HISTORY_MAX_SPAN_HOURS) {
    return rangeError('range_too_long', '기상청 ASOS 기간 조회 API는 1회 최대 31일까지 조회할 수 있습니다. 30일(1개월) 이하 범위로 나누어 요청하세요.');
  }

  const authKey = String(process.env.KMA_API_KEY || '').trim();
  if (!authKey) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: false, configured: false, mode: 'history', error: 'not_configured',
      message: '기상청 API 인증키(KMA_API_KEY)가 서버 환경변수에 등록되지 않았습니다. 운영(Vercel) 환경변수에 KMA_API_KEY 를 등록하면 바로 조회됩니다.',
      region: regionInfo, station: stationOut
    });
    return;
  }

  const gate = RL.guard(req, res, 'kma-weather-history');
  if (!gate.ok) return;

  let parsed;
  try {
    parsed = await fetchAsosRange(tm1, tm2, station.stn, authKey);
  } catch (e) {
    const code = (e && e.code) || 'upstream_error';
    /* 한도 오류는 UI·다른 경로와 같은 HTTP 429 로 통일한다(구 503 응답도 UI 는 한도 코드로 인식). */
    const status = code === 'upstream_timeout' ? 504 : (code === 'upstream_rate_limit' ? 429 : 502);
    res.setHeader('Cache-Control', 'no-store');
    if (status === 429) res.setHeader('Retry-After', '60');
    res.status(status).json({
      ok: false, configured: true, mode: 'history', error: code,
      message: code === 'upstream_auth' ? '기상청 API 인증에 실패했습니다. API허브 활용신청 상태와 KMA_API_KEY 를 확인해 주세요.'
        : (code === 'upstream_timeout' ? '기상청 이력 조회 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.'
          : ((e && (e.userMessage || e.message)) || '기상청 이력 자료를 받지 못했습니다. 잠시 후 다시 시도해 주세요.')),
      region: regionInfo, station: stationOut, range: { start: tm1, end: tm2 }
    });
    return;
  }

  const rows = parsed.rows.filter((r) => r.tm >= tm1 && r.tm <= tm2);
  const payload = {
    ok: true,
    configured: true,
    mode: 'history',
    region: regionInfo,
    station: stationOut,
    range: {
      start: tm1, end: tm2, startLabel: compactLabel(tm1), endLabel: compactLabel(tm2),
      hours: Math.round((compactKstMs(tm2) - ms1) / 3600000) + 1
    },
    rows: rows,
    count: rows.length,
    meta: {
      requested: { stn: station.stn, tm1: tm1, tm2: tm2 },
      rawCount: parsed.rawCount, dropped: parsed.dropped, duplicates: parsed.duplicates || 0, count: rows.length,
      nonHourly: parsed.nonHourly || 0, otherStation: parsed.otherStation || 0, stationMissing: parsed.stationMissing || 0, conflicts: parsed.conflicts || 0, empty: rows.length === 0,
      firstTm: rows.length ? rows[0].tm : null, lastTm: rows.length ? rows[rows.length - 1].tm : null,
      source: HISTORY_SOURCE_LABEL,
      fetchedAt: new Date(now).toISOString(), fetchedAtKST: kstDateTimeLabel(now),
      units: { tm: '관측시각 KST YYYYMMDDHHMM', ta: '°C', hm: '%', wd: '°(36방위→도, null=정온/결측)', ws: 'm/s', gd: '°', gs: 'm/s', gt: 'HHMM', rn: 'mm', pa: 'hPa' },
      note: '기상청 공공데이터(ASOS 시간자료) 참고용입니다. 결측·이상치는 null 로 내려가며, 풍속 0.5 m/s 미만은 정온(무풍)으로 보아 방향을 쓰지 않습니다.'
    }
  };
  /* 이미 끝난 과거 기간(오늘 이전)은 CDN 캐시를 짧게 허용, 현재가 포함되면 no-store */
  const todayKey = nowKey.slice(0, 8) + '0000';
  if (tm2 < todayKey) {
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  } else {
    res.setHeader('Cache-Control', 'no-store');
  }
  res.status(200).json(payload);
}

/* ------------------------------ 핸들러 ------------------------------ */
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'GET') { res.status(405).json({ ok: false, error: 'method_not_allowed', message: 'GET 으로 호출하세요.' }); return; }

  const query = req.query || {};
  const mode = String(query.mode || query.action || '').trim().toLowerCase();
  if (mode === 'history') { await handleHistory(req, res, query); return; }

  const reg = resolveRegion(query);
  if (!reg.ok) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(reg.status).json({ ok: false, error: reg.error, message: reg.message });
    return;
  }

  const authKey = String(process.env.KMA_API_KEY || '').trim();
  if (!authKey) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: false, configured: false, error: 'not_configured',
      message: '기상청 API 인증키(KMA_API_KEY)가 서버 환경변수에 등록되지 않았습니다. 운영(Vercel) 환경변수에 KMA_API_KEY 를 등록하면 바로 조회됩니다.',
      region: reg.region
    });
    return;
  }

  const gate = RL.guard(req, res, 'kma-weather');
  if (!gate.ok) return;

  const now = Date.now();
  const nx = reg.region.nx, ny = reg.region.ny;
  const results = await Promise.allSettled([
    fetchWithFallback('ncst', now, nx, ny, authKey, parseNcst),
    fetchWithFallback('ufcst', now, nx, ny, authKey, parseUltraFcst),
    fetchWithFallback('vfcst', now, nx, ny, authKey, parseVillageFcst)
  ]);

  const [rNcst, rUfcst, rVfcst] = results;
  const partial = [];
  if (rNcst.status !== 'fulfilled') partial.push('ncst');
  if (rUfcst.status !== 'fulfilled') partial.push('ufcst');
  if (rVfcst.status !== 'fulfilled') partial.push('vfcst');

  if (!rNcst || rNcst.status !== 'fulfilled' || !rNcst.value || !rNcst.value.parsed || !rNcst.value.parsed.current) {
    const reason = (rNcst && rNcst.reason) || makeErr('upstream_no_data', '기상청 자료를 받지 못했습니다.');
    res.setHeader('Cache-Control', 'no-store');
    const code = (reason && reason.code) || 'upstream_error';
    const status = code === 'upstream_timeout' ? 504 : (code === 'upstream_rate_limit' ? 429 : 502);
    if (status === 429) res.setHeader('Retry-After', '60');
    res.status(status).json({
      ok: false, configured: true, error: code,
      message: code === 'upstream_auth'
        ? '기상청 API 인증에 실패했습니다. API허브 활용신청 상태와 KMA_API_KEY 를 확인해 주세요.'
        : ((reason && (reason.userMessage || reason.message)) || '기상청 실황 자료를 받지 못했습니다. 잠시 후 다시 시도해 주세요.'),
      region: reg.region, partial: partial
    });
    return;
  }

  const ncst = rNcst.value.parsed;
  const current = enrichCurrent(ncst.current);
  const ultraRows = (rUfcst.status === 'fulfilled' && rUfcst.value && rUfcst.value.parsed && rUfcst.value.parsed.ok) ? rUfcst.value.parsed.rows : [];
  const villageParsed = (rVfcst.status === 'fulfilled' && rVfcst.value && rVfcst.value.parsed && rVfcst.value.parsed.ok) ? rVfcst.value.parsed : null;
  const villageRows = villageParsed ? villageParsed.rows : [];
  const forecastAll = buildForecast(ultraRows, villageRows, MAX_FORECAST_ALL);
  const forecast = forecastAll.slice(0, MAX_FORECAST_ROWS);
  const daily = villageParsed ? villageParsed.daily : [];
  const ultraParsed = (rUfcst.status === 'fulfilled' && rUfcst.value && rUfcst.value.parsed && rUfcst.value.parsed.ok) ? rUfcst.value.parsed : null;
  const freshness = buildFreshness({
    observed: { date: ncst.baseDate, time: ncst.baseTime },
    ultra: (ultraParsed && ultraParsed.baseDate) ? { date: ultraParsed.baseDate, time: ultraParsed.baseTime } : null,
    village: (villageParsed && villageParsed.baseDate) ? { date: villageParsed.baseDate, time: villageParsed.baseTime } : null
  }, now);

  const payload = {
    ok: true,
    configured: true,
    region: reg.region,
    observedAt: { date: ncst.baseDate, time: ncst.baseTime, label: current.observedLabel },
    baseTimes: {
      ncst: { date: ncst.baseDate, time: ncst.baseTime },
      ufcst: { date: rUfcst.status === 'fulfilled' && rUfcst.value ? rUfcst.value.base.date : null, time: rUfcst.status === 'fulfilled' && rUfcst.value ? rUfcst.value.base.time : null },
      vfcst: { date: (rVfcst.status === 'fulfilled' && rVfcst.value) ? rVfcst.value.base.date : null, time: (rVfcst.status === 'fulfilled' && rVfcst.value) ? rVfcst.value.base.time : null }
    },
    current: current,
    forecast: forecast,
    forecastAll: forecastAll,
    daily: daily,
    warnings: WARNINGS_UNAVAILABLE,
    freshness: freshness,
    dataSources: DATA_SOURCES,
    uncertainty: UNCERTAINTY_NOTE,
    partial: partial,
    fetchedAt: new Date(now).toISOString(),
    fetchedAtKST: kstDateTimeLabel(now),
    source: SOURCE_LABEL,
    meta: {
      region: reg.region.name,
      grid: { nx: nx, ny: ny },
      forecastRows: forecast.length,
      forecastAllRows: forecastAll.length,
      maxForecastRows: MAX_FORECAST_ROWS,
      forecastRange: forecastAll.length ? { first: forecastAll[0].date + forecastAll[0].time, last: forecastAll[forecastAll.length - 1].date + forecastAll[forecastAll.length - 1].time } : null,
      freshnessThresholdMin: STALE_THRESHOLD_MIN,
      uncertainty: UNCERTAINTY_NOTE,
      note: '기상청 공공데이터 참고용입니다. 실제 대피·방재 판단은 관할 기상청 특보·지자체 지시와 현장 확인을 기준으로 하세요.'
    }
  };

  if (partial.length === 3) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ ok: false, configured: true, error: 'upstream_no_data', message: '기상청 자료를 받지 못했습니다. 잠시 후 다시 시도해 주세요.', region: reg.region });
    return;
  }

  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
  res.setHeader('CDN-Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
  res.status(200).json(payload);
};

module.exports.config = { maxDuration: 15 };

/* 단위 테스트용 내부 노출 — 응답 스키마와 무관하다. */
module.exports.__test = {
  DIRS16: DIRS16,
  PTY: PTY,
  SKY: SKY,
  ENDPOINTS: ENDPOINTS,
  SOURCE_LABEL: SOURCE_LABEL,
  WARNINGS_UNAVAILABLE: WARNINGS_UNAVAILABLE,
  toNum: toNum,
  toStrictFiniteNumber: toStrictFiniteNumber,
  strictOrNull: strictOrNull,
  precipTypeOf: precipTypeOf,
  observedLabelOf: observedLabelOf,
  pickAlias: pickAlias,
  MAX_WIND_SPEED_MS: MAX_WIND_SPEED_MS,
  STALE_THRESHOLD_MIN: STALE_THRESHOLD_MIN,
  FUTURE_OBS_TEXT: FUTURE_OBS_TEXT,
  DATA_SOURCES: DATA_SOURCES,
  UNCERTAINTY_NOTE: UNCERTAINTY_NOTE,
  kstMillisOf: kstMillisOf,
  ageMinutesOf: ageMinutesOf,
  formatAgeMinutes: formatAgeMinutes,
  freshnessEntry: freshnessEntry,
  forecastFreshWarning: forecastFreshWarning,
  buildFreshness: buildFreshness,
  round1: round1,
  rainAmount: rainAmount,
  dir16: dir16,
  downwindOf: downwindOf,
  CALM_SPEED_MS: CALM_SPEED_MS,
  validWindDir: validWindDir,
  validWindSpeed: validWindSpeed,
  analyzeWind: analyzeWind,
  windFieldsOf: windFieldsOf,
  calcFeelsLike: calcFeelsLike,
  kstParts: kstParts,
  weekdayKo: weekdayKo,
  dateLabelOf: dateLabelOf,
  dateTimeLabelOf: dateTimeLabelOf,
  computeBases: computeBases,
  dateAndHour: dateAndHour,
  prevSlot: prevSlot,
  kmaItems: kmaItems,
  parseNcst: parseNcst,
  parseUltraFcst: parseUltraFcst,
  parseVillageFcst: parseVillageFcst,
  MAX_FORECAST_ROWS: MAX_FORECAST_ROWS,
  MAX_FORECAST_ALL: MAX_FORECAST_ALL,
  enrichForecastRow: enrichForecastRow,
  enrichCurrent: enrichCurrent,
  buildForecast: buildForecast,
  resolveRegion: resolveRegion,
  buildKmaUrl: buildKmaUrl,
  fetchWithFallback: fetchWithFallback,
  REGION_COUNT: (REGIONS_DATA.regions || []).length,
  /* 과거 장기 이력 */
  ASOS_STATIONS: ASOS_STATIONS,
  ASOS_STATION_COUNT: (ASOS_STATIONS.stations || []).length,
  HISTORY_SOURCE_LABEL: HISTORY_SOURCE_LABEL,
  HISTORY_FETCH_TIMEOUT_MS: HISTORY_FETCH_TIMEOUT_MS,
  HISTORY_MAX_SPAN_HOURS: HISTORY_MAX_SPAN_HOURS,
  haversineKm: haversineKm,
  nearestAsos: nearestAsos,
  parseCompactKst: parseCompactKst,
  compactKstMs: compactKstMs,
  kstHourKey: kstHourKey,
  histNum: histNum,
  wd36ToDeg: wd36ToDeg,
  gustTimeOf: gustTimeOf,
  normalizeAsosRow: normalizeAsosRow,
  asosRowSig: asosRowSig,
  parseAsosHistory: parseAsosHistory,
  buildAsosUrl: buildAsosUrl,
  fetchAsosRange: fetchAsosRange,
  resolveHistoryTarget: resolveHistoryTarget
};
