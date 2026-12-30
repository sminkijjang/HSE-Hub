/* ============================================================
   HSE-Hub — 실무도구: 기상청 실시간 기상정보 (화학사고 CA 비상대응)
   ------------------------------------------------------------
   · 현장 실무 > 실무 도구 > 계산기(calc) 패널의 하위 탭 「기상청 기상정보」.
   · 지역 선택 바로 아래 2개 모드 탭 — 「실시간·예보 (오늘~3일)」 ↔ 「과거 장기 이력 (7일~20년)」.
   · api/kma-weather.js(서버)에서 기상청 초단기실황·초단기예보·단기예보를
     받아 지역별로 기온·습도·풍향·풍속·풍하방향·강수·체감온도를 표시한다.
   · 도시별 상세지역 2단 선택(1차 시·도 → 2차 시·군·구·일반구·주요 산단) + 통합 검색(입력칸 우측 「검색」 버튼·Enter).
   · 예보 기간(최대 3일) 설정(6시간·24시간·48시간·전체(최대 3일)·직접 지정)으로 선택한 기한 내
     예보만 표·CSV·Excel에 반영한다. `직접 지정`은 날짜(오늘~3일 날짜만)·시각(00:00~23:00) 셀렉트 4개와
     「예보 조회」 버튼이고, 셀렉트 변경 시 자동 반영·버튼 클릭 시 피드백을 보여 준다.
   · 필요 데이터 항목 선택(기온·체감온도·상대습도·풍속·풍향·풍하방향·강수·하늘상태) —
     선택 해제한 항목은 화면 예보 표와 CSV/Excel 열에서 제외된다.
   · 조회 결과(실황 + 시간별 예보)를 CSV(UTF-8 BOM) · Excel(.xlsx) 로
     브라우저에서 바로 내려받는다(외부 라이브러리 0 · 0원).
   · 실황·예보 기준시각과 경과 시간(3시간 이상 경과 시 주의), 데이터 출처
     (기상청 초단기실황·초단기예보·단기예보), CA 참고 불확실성을 카드·예보 표 상단·
     CSV/Excel에 함께 표시한다. 경과 분·신선도는 렌더링·다운로드 시점의 Date.now() 기준으로
     매번 다시 계산하고, 관측시각이 미래(ageMin < 0)이면 「관측시각 확인 불가(미래 시각)」·
     unknown 으로 처리하며, stale/unknown/미래 시각일 때 CA 풍향은 현재 바람으로 단정하지 않는다.
     수치는 toStrictFiniteNumber로만 해석하고 풍속은 0~100 m/s 물리 유효 범위만 인정한다(초과 시 「관측 불가」).
   · 브라우저에서는 window.HKMA, Node(단위 테스트)에서는 module.exports.
   ============================================================ */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HKMA = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  /* ------------------------------ 공통 순수 함수 ------------------------------ */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function csvCell(v) {
    var s = v === null || v === undefined ? '' : String(v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function numOrBlank(v) {
    return (typeof v === 'number' && isFinite(v)) ? v : '';
  }
  function fmtNum(v, digits) {
    if (v === null || v === undefined || v === '' || !isFinite(Number(v))) return '—';
    var d = digits === undefined ? 1 : digits;
    return Number(v).toFixed(d);
  }
  function shortTimeLabel(label) {
    var s = String(label || '');
    return s.length > 5 ? s.slice(5) : s;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /* ------------------------------ 풍향·풍속 유효성 (CA 오판 방지) ------------------------------ */
  /* 정온(풍속 0.5 m/s 미만)·결측·음수·범위 밖 풍향(-999° 등)은 방향을 만들지 않고
     「정온(무풍)」 또는 「관측 불가」로 표기한다. 카드·예보 표·CA 안내·CSV·Excel 공통. */
  var CALM_SPEED_MS = 0.5;
  var MAX_WIND_SPEED_MS = 100;
  var WIND_STATE_LABELS = { calm: '정온(무풍)', unknown: '관측 불가' };
  var STALE_THRESHOLD_MIN = 180;
  var FUTURE_OBS_TEXT = '관측시각 확인 불가(미래 시각)';   /* 관측·발표시각이 현재보다 미래일 때 표기 */
  var DATA_SOURCES = {
    ncst: '기상청 초단기실황(getUltraSrtNcst)',
    ufcst: '기상청 초단기예보(getUltraSrtFcst)',
    vfcst: '기상청 단기예보(getVilageFcst)'
  };
  var UNCERTAINTY_NOTE = '기상청 관측소/격자 기준이며 현장 국지 돌풍·설비 차폐와 다를 수 있으므로 현장 풍향계 확인 필요.';

  /* 엄격한 수치 해석 — boolean·null·undefined·공백 문자열·객체/배열·숫자 아닌 문자열은 즉시 NaN.
     (Number('')·Number('   ')·Number(true) 를 0/1 로 받아들이지 않는다.) */
  function toStrictFiniteNumber(v) {
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    if (typeof v !== 'string') return NaN;
    var s = v.trim();
    if (s === '') return NaN;
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return NaN;
    var n = Number(s);
    return isFinite(n) ? n : NaN;
  }
  function finiteNum(v) {
    return isFinite(toStrictFiniteNumber(v));
  }
  function validWindDir(deg) {
    var n = toStrictFiniteNumber(deg);
    if (!isFinite(n) || n < 0 || n > 360) return null;
    return ((n % 360) + 360) % 360;
  }
  function validWindSpeed(ms) {
    var n = toStrictFiniteNumber(ms);
    if (!isFinite(n) || n < 0 || n > MAX_WIND_SPEED_MS) return null;
    return n;
  }
  function windStateOf(r) {
    if (!r) return 'unknown';
    var sp = validWindSpeed(r.windSpeedMs);
    if (sp === null) return 'unknown';
    if (sp < CALM_SPEED_MS) return 'calm';
    if (r.windState === 'calm') return 'unknown';
    if (validWindDir(r.windDirDeg) === null) return 'unknown';
    if (!r.windDirLabel || !r.downwindDirLabel) return 'unknown';
    if (!/풍$/.test(String(r.windDirLabel)) || !/쪽$/.test(String(r.downwindDirLabel))) return 'unknown';
    if (r.windState === 'unknown') return 'unknown';
    return 'ok';
  }
  function windDirLabelOf(r) {
    var st = windStateOf(r);
    if (st !== 'ok') return WIND_STATE_LABELS[st];
    return r.windDirLabel || '';
  }
  function downwindDirLabelOf(r) {
    var st = windStateOf(r);
    if (st !== 'ok') return WIND_STATE_LABELS[st];
    return r.downwindDirLabel || '';
  }
  function windDirText(r) {
    var st = windStateOf(r);
    if (st !== 'ok') return WIND_STATE_LABELS[st];
    var d = validWindDir(r.windDirDeg);
    return (r.windDirLabel || '—') + (d === null ? '' : ' ' + Math.round(Number(r.windDirDeg)) + '°');
  }
  function downwindText(r) {
    var st = windStateOf(r);
    if (st !== 'ok') return WIND_STATE_LABELS[st];
    var d = validWindDir(r.downwindDeg);
    return (r.downwindDirLabel || '—') + (d === null ? '' : ' ' + Math.round(Number(r.downwindDeg)) + '°');
  }
  function okWindDirDeg(r) {
    return windStateOf(r) === 'ok' && finiteNum(r.windDirDeg) ? Number(r.windDirDeg) : '';
  }
  function okDownwindDeg(r) {
    return windStateOf(r) === 'ok' && finiteNum(r.downwindDeg) ? Number(r.downwindDeg) : '';
  }
  function windSpeedValue(r) {
    var sp = validWindSpeed(r && r.windSpeedMs);
    return sp === null ? '' : sp;
  }
  function windSpeedText(r) {
    var sp = validWindSpeed(r && r.windSpeedMs);
    return sp === null ? '—' : fmtNum(sp, 1) + ' m/s';
  }
  /* CA 비상대응 참고 문구 — 정온/관측 불가일 때 풍하 방향을 단정하지 않는다.
     둘째 인자 fr(실황 신선도 항목, 또는 {observed:{...}})가 stale·unknown·미래 시각이면
     "현재 바람은 ~"으로 단정하지 않고 마지막 관측 시각 + 현장 확인 경고를 붙인다. */
  function caStaleGuardOf(fr) {
    var f = (fr && fr.observed) ? fr.observed : fr;
    if (!f || typeof f !== 'object') return null;
    var future = !!f.future || (typeof f.ageMin === 'number' && f.ageMin < 0);
    var status = f.status ? String(f.status) : '';
    if (!future && status !== 'stale' && status !== 'unknown' && f.stale !== true) return null;
    return { future: future, label: f.label ? String(f.label) : '', ageText: f.ageText ? String(f.ageText) : '' };
  }
  function caStaleNoteOf(g) {
    var when = g.label || '관측시각 미상';
    if (g.future) return '마지막 관측 시각 ' + when + '(' + FUTURE_OBS_TEXT + ') 기준입니다.';
    return '마지막 관측 시각 ' + when + (g.ageText ? ' · 경과 ' + g.ageText : '') + ' 기준입니다.';
  }
  var CA_STALE_WARNING = '관측 경과(또는 시각 확인 불가)로 현재 풍향과 다를 수 있으므로 현장 풍향계·연기 흐름을 직접 확인하세요.';
  function caWindOf(c, fr) {
    c = c || {};
    var st = windStateOf(c);
    var g = caStaleGuardOf(fr);
    if (st === 'calm') {
      var calmBody = '풍속 ' + fmtNum(validWindSpeed(c.windSpeedMs), 1) + ' m/s로 정온(무풍) 상태입니다. 바람이 사실상 없어 풍향·풍하 방향을 특정할 수 없습니다. 국지 기류·지형·건물 영향으로 방향이 바뀔 수 있으므로 현장 풍향계·연기 흐름으로 직접 확인하세요.';
      if (!g) return '현재 ' + calmBody;
      return caStaleNoteOf(g) + ' ' + calmBody + ' ' + CA_STALE_WARNING;
    }
    if (st === 'unknown') {
      var unkBody = '풍향·풍속 자료가 결측이거나 정상 범위(풍향 0~360°, 풍속 0~100 m/s)를 벗어난 이상치여서 풍향·풍하 방향을 판단할 수 없습니다. 방향을 추정하지 말고 현장 풍향계·연기 흐름으로 직접 확인하세요.';
      if (!g) return unkBody;
      return caStaleNoteOf(g) + ' ' + unkBody + ' ' + CA_STALE_WARNING;
    }
    var fromKo = String(c.windDirLabel).replace(/풍$/, '');
    var toKo = String(c.downwindDirLabel).replace(/쪽$/, '');
    var dirPart = c.windDirLabel + '(' + Math.round(c.windDirDeg) + '°)으로 ' + fromKo + '에서 ' + toKo +
      ' 방향으로 붑니다. 풍하 방향은 ' + c.downwindDirLabel + '(' + Math.round(c.downwindDeg) + '°, ' + (c.downwindDir16En || '') + ')입니다.';
    if (!g) return '현재 바람은 ' + dirPart;
    return caStaleNoteOf(g) + ' 바람은 ' + dirPart + ' ' + CA_STALE_WARNING + ' 현재 풍향·풍하는 현장 확인 결과로 판단하세요.';
  }

  /* ------------------------------ 신선도 · 출처 · 불확실성 ------------------------------ */
  function kstMillisOf(dateStr, timeStr) {
    var d = String(dateStr || ''), t = String(timeStr || '');
    if (!/^\d{8}$/.test(d) || !/^\d{4}$/.test(t)) return null;
    var y = Number(d.slice(0, 4)), mo = Number(d.slice(4, 6)) - 1, da = Number(d.slice(6, 8));
    var hh = Number(t.slice(0, 2)), mi = Number(t.slice(2, 4));
    if (hh < 0 || hh > 23 || mi < 0 || mi > 59) return null;
    var back = new Date(Date.UTC(y, mo, da, hh, mi));
    if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo || back.getUTCDate() !== da || back.getUTCHours() !== hh || back.getUTCMinutes() !== mi) return null;
    return back.getTime() - 9 * 3600 * 1000;
  }
  function kstLabelOf(dateStr, timeStr) {
    var ms = kstMillisOf(dateStr, timeStr);
    if (ms === null) return '';
    var x = new Date(ms + 9 * 3600 * 1000);
    var wd = ['일', '월', '화', '수', '목', '금', '토'][x.getUTCDay()] || '';
    var d = String(dateStr), t = String(timeStr);
    return d.slice(0, 4) + '.' + d.slice(4, 6) + '.' + d.slice(6, 8) + ' (' + wd + ') ' + t.slice(0, 2) + ':' + t.slice(2, 4) + ' KST';
  }
  function ageMinutesOf(dateStr, timeStr, nowMs) {
    var t = kstMillisOf(dateStr, timeStr);
    var now = Number(nowMs);
    if (t === null || !isFinite(now)) return null;
    return Math.round((now - t) / 60000);
  }
  function formatAgeMinutes(min) {
    if (min === null || min === undefined || min === '' || !isFinite(toStrictFiniteNumber(min))) return '확인 불가';
    var raw = Number(min);
    if (raw < 0) return FUTURE_OBS_TEXT;   /* 미래 시각을 0분으로 표시하지 않는다 */
    var v = Math.round(raw);
    if (v < 60) return v + '분';
    var h = Math.floor(v / 60), r = v % 60;
    return r ? h + '시간 ' + r + '분' : h + '시간';
  }
  /* 신선도 1건 — 서버 응답에 캐시된 ageMin/status 를 우선 사용하지 않고,
     관측·발표 기준시각(date·time)과 현재 시각(nowMs)으로 경과 분을 다시 계산한다.
     관측시각이 현재보다 미래(ageMin < 0)이면 fresh 가 아니라 unknown(미래 시각)·stale:true 로 분류한다.
     기준시각(date·time)이 없는 레거시 캐시 엔트리의 ageMin 은 다시 신뢰하지 않는다 — 기준시각이 없으면
     보수적으로 unknown(기준시각 미상) 으로 처리해 오래된 캐시가 계속 fresh 로 남지 않게 한다. */
  function freshEntryOf(kind, src, nowMs) {
    src = src || {};
    var date = src.date ? String(src.date) : '', time = src.time ? String(src.time) : '';
    var label = kstLabelOf(date, time) || (src.label ? String(src.label) : '');
    var validKst = !!(date && time && kstMillisOf(date, time) !== null);
    var ageMin = validKst ? ageMinutesOf(date, time, nowMs) : null;
    var future = ageMin !== null && ageMin < 0;
    var status;
    if (ageMin === null) status = 'unknown';
    else if (future) status = 'unknown';
    else status = ageMin >= STALE_THRESHOLD_MIN ? 'stale' : 'fresh';
    return {
      kind: kind,
      date: date, time: time, label: label,
      ageMin: ageMin, ageText: formatAgeMinutes(ageMin),
      future: future,
      status: status, stale: future ? true : (status === 'stale'),
      thresholdMin: STALE_THRESHOLD_MIN,
      source: src.source ? String(src.source) : (DATA_SOURCES[kind] || '')
    };
  }
  function freshForecastWarning(kindName, e) {
    if (!e) return '';
    if (e.future) return kindName + ' 발표시각이 현재 시각보다 미래로 표시되어 확인할 수 없습니다(' + FUTURE_OBS_TEXT + ' · ' + (e.label || '발표시각 미상') + ').';
    if (e.status === 'unknown') return kindName + ' 발표시각이 누락되어 확인할 수 없습니다(발표시각 미상).';
    if (e.status === 'stale') return kindName + ' 발표시각이 ' + Math.round(STALE_THRESHOLD_MIN / 60) + '시간 이상 경과했습니다(' + (e.label || '발표시각 미상') + ' · 경과 ' + e.ageText + ').';
    return '';
  }
  /* 응답의 기준시각(observedAt·baseTimes)과 현재 시각(nowMs, 기본 Date.now())으로 매번 다시 계산한다.
     서버가 응답 시점에 계산한 freshness.ageMin/status/message 는 근거 시각으로만 쓰고 그대로 신뢰하지 않는다. */
  function freshnessOf(data, nowMs, fetchedAtMs) {
    var d = data || {};
    var f = (d.freshness && typeof d.freshness === 'object') ? d.freshness : null;
    var base = (d.baseTimes && typeof d.baseTimes === 'object') ? d.baseTimes : {};
    var obs = (d.observedAt && typeof d.observedAt === 'object') ? d.observedAt : {};
    var now = (nowMs === undefined || nowMs === null || nowMs === '' || !isFinite(toStrictFiniteNumber(nowMs))) ? Date.now() : Number(nowMs);
    var observedSrc = (f && f.observed) ? mergeTimeSrc(f.observed, obs) : obs;
    /* 서버 freshness 에 ultra/village 키가 있는데 null 이면 "발표시각 누락"으로 그대로 unknown 처리한다.
       freshness 자체가 없는 옛 응답만 baseTimes 로 대신한다. */
    var ultraSrc = f ? (('ultra' in f) ? (f.ultra ? mergeTimeSrc(f.ultra, base.ufcst) : null) : base.ufcst) : base.ufcst;
    var villageSrc = f ? (('village' in f) ? (f.village ? mergeTimeSrc(f.village, base.vfcst) : null) : base.vfcst) : base.vfcst;
    var observed = freshEntryOf('ncst', observedSrc, now);
    var ultra = freshEntryOf('ufcst', ultraSrc, now);
    var village = freshEntryOf('vfcst', villageSrc, now);
    var message = '';
    if (observed.future) {
      message = '실황 관측시각이 현재 시각보다 미래로 표시되어 시각을 확인할 수 없습니다(' + FUTURE_OBS_TEXT + ' · ' + (observed.label || '관측시각 미상') + '). 현재 현장 상태를 현장 풍향계로 직접 확인하세요.';
    } else if (observed.status === 'stale') {
      message = '실황 관측시각이 ' + Math.round(STALE_THRESHOLD_MIN / 60) + '시간 이상 경과했습니다(경과 ' + observed.ageText + '). 현재 현장 상태와 다를 수 있으므로 새로고침하거나 현장 풍향계로 확인하세요.';
    } else if (observed.status === 'unknown') {
      message = '실황 관측시각을 확인할 수 없습니다. 현재 현장 상태를 현장 풍향계로 직접 확인하세요.';
    }
    var fw = [];
    var uw = freshForecastWarning('초단기예보', ultra);
    if (uw) fw.push(uw);
    var vw = freshForecastWarning('단기예보', village);
    if (vw) fw.push(vw);
    return {
      thresholdMin: STALE_THRESHOLD_MIN,
      observed: observed, ultra: ultra, village: village,
      stale: observed.stale, status: observed.status,
      warning: message,
      forecastStale: ultra.stale || village.stale,
      forecastWarnings: fw,
      uncertainty: (f && f.uncertainty) ? String(f.uncertainty) : UNCERTAINTY_NOTE
    };
  }
  /* 신선도 항목에 기준시각(date·time)이 빠졌으면 응답의 observedAt·baseTimes 에서 보완한다. */
  function mergeTimeSrc(entry, fallback) {
    var e = entry || {};
    var fb = fallback || {};
    if ((!e.date && fb.date) || (!e.time && fb.time)) {
      return {
        date: e.date || fb.date, time: e.time || fb.time, label: e.label, source: e.source,
        status: e.status, stale: e.stale, ageMin: e.ageMin, ageText: e.ageText, future: e.future
      };
    }
    return e;
  }
  function freshBadgeOf(e) {
    if (!e) return '기준시각 미상';
    if (e.future) return FUTURE_OBS_TEXT;
    if (e.status === 'unknown') return '기준시각 미상';
    return e.stale ? '주의(3시간 이상 경과)' : '최신';
  }

  /* ------------------------------ 한도·과부하 오류 분류 ------------------------------ */
  /* API 응답의 HTTP 상태와 오류 코드를 한 곳에서 분류한다.
     · 'daily_quota' : daily_cap_reached(전역 일일 상한, API 503) · daily_limit(기능 일일 한도, API 429)
                        → 즉시 중단하고 그때까지 모은 rows 를 보존한다(재시도해도 같은 결과).
     · 'rate_limit'  : 확인된 한도 코드 upstream_rate_limit(기상청 호출 한도)·rate_limited(분당 한도),
                        또는 코드 없는 HTTP 429 → Retry-After 만큼 기다렸다 재시도한다.
                        이 분류에 든 모든 결과(코드 없는 429·rate_limited·upstream_rate_limit)를
                        연속 한도 중단(HISTORY_RATE_LIMIT_STREAK_MAX)에 센다.
     · 일반 503(한도 코드 없음, 예: http_503·upstream_http)은 서버 과부하·일시 장애로 보고 한도로 단정하지 않는다
       → 0.8s→1.8s 일반 재시도 경로를 탄다(반복 한도 중단에 세지 않는다).
     구 API 처럼 upstream_rate_limit 코드를 503 으로 내려보내도 코드로 먼저 인식한다. */
  function limitErrorKindOf(status, err) {
    var code = String(err || '');
    if (code === 'daily_cap_reached' || code === 'daily_limit') return 'daily_quota';
    if (code === 'upstream_rate_limit' || code === 'rate_limited') return 'rate_limit';
    var s = Number(status);
    if (s === 429) return 'rate_limit';
    return '';
  }

  /* Retry-After HTTP 헤더 파싱 — 초 단위 숫자("60") 또는 HTTP-date("Wed, 29 Dec 2026 08:01:00 GMT").
     HTTP-date 는 nowMs 기준 남은 초(올림, 최소 0). 해석할 수 없으면 null. */
  function parseRetryAfterHeader(value, nowMs) {
    if (value === null || value === undefined) return null;
    var s = String(value).trim();
    if (!s) return null;
    if (/^\d+$/.test(s)) {
      var n = Number(s);
      return isFinite(n) ? n : null;
    }
    if (/^\d+\.\d+$/.test(s)) {
      var f = Math.ceil(Number(s));
      return isFinite(f) && f >= 0 ? f : null;
    }
    var t = Date.parse(s);
    if (isNaN(t)) return null;
    var now = (typeof nowMs === 'number' && isFinite(nowMs)) ? nowMs : Date.now();
    var sec = Math.ceil((t - now) / 1000);
    return sec > 0 ? sec : 0;
  }

  /* 한도 응답이 요구한 대기 힌트(초) — Retry-After HTTP 헤더(out.retryAfterSec)와 body.retryAfterSec 중
     큰 유효값을 상한(600초)으로 자르지 않고 그대로 돌려준다. 힌트가 없으면 null.
     HISTORY_RETRY_WAIT_MAX_SEC(600초)를 넘는 값은 대기·재시도하지 않고 즉시 중단하는 판정에 쓴다. */
  function historyRetryRawSecOf(out) {
    var vals = [];
    if (out && out.retryAfterSec !== null && out.retryAfterSec !== undefined) {
      var h = Number(out.retryAfterSec);
      if (isFinite(h)) vals.push(Math.max(0, Math.ceil(h)));
    }
    if (out && out.body && out.body.retryAfterSec !== null && out.body.retryAfterSec !== undefined) {
      var b = Number(out.body.retryAfterSec);
      if (isFinite(b)) vals.push(Math.max(0, Math.ceil(b)));
    }
    if (!vals.length) return null;
    return Math.max.apply(Math, vals);
  }

  /* 한도 응답의 대기 힌트(초) — raw 값을 상한 HISTORY_RETRY_WAIT_MAX_SEC(600초)로 자른 값. 힌트가 없으면 null. */
  function historyRetryHintSecOf(out) {
    var raw = historyRetryRawSecOf(out);
    if (raw === null) return null;
    return Math.min(HISTORY_RETRY_WAIT_MAX_SEC, raw);
  }

  /* 600초 초과 대기 요구로 즉시 중단할 때의 안내 문구 — "서버가 약 N분 뒤 재시도를 요청해 중단했습니다. 나중에 다시 시도해 주세요". */
  function historyRetryStopMessageOf(sec) {
    var n = Number(sec);
    var min = Math.max(1, Math.round((isFinite(n) ? n : 0) / 60));
    return '서버가 약 ' + min + '분 뒤 재시도를 요청해 중단했습니다. 나중에 다시 시도해 주세요.';
  }

  /* 한도 대기 초 — 헤더/본문 힌트를 존중(60초면 60초)하고, 없으면 기본 3초. */
  function historyRetryWaitSecOf(out) {
    var hint = historyRetryHintSecOf(out);
    if (hint === null || hint < 1) return HISTORY_RETRY_WAIT_DEFAULT_SEC;
    return hint;
  }

  /* ------------------------------ 필요 데이터 항목 ------------------------------ */
  /* 기온 · 체감온도 · 상대습도 · 풍속 · 풍향 · 풍하방향 · 강수(형태·강수량·강수확률) · 하늘상태 */
  var FIELDS = [
    { key: 'temp', label: '기온', ca: true },
    { key: 'feel', label: '체감온도', ca: false },
    { key: 'humidity', label: '상대습도', ca: true },
    { key: 'windSpeed', label: '풍속', ca: true },
    { key: 'windDir', label: '풍향', ca: true },
    { key: 'downwind', label: '풍하방향', ca: true },
    { key: 'precip', label: '강수(형태·강수량·강수확률)', ca: true },
    { key: 'sky', label: '하늘상태', ca: false }
  ];
  var ALL_FIELDS = FIELDS.map(function (f) { return f.key; });
  var CA_FIELDS = FIELDS.filter(function (f) { return f.ca; }).map(function (f) { return f.key; });

  function normalizeFields(fields) {
    if (fields === null || fields === undefined) return ALL_FIELDS.slice();
    var arr = Array.isArray(fields) ? fields : [];
    var out = [];
    for (var i = 0; i < ALL_FIELDS.length; i++) {
      if (arr.indexOf(ALL_FIELDS[i]) > -1) out.push(ALL_FIELDS[i]);
    }
    return out;
  }
  function fieldMap(fields) {
    var m = {};
    normalizeFields(fields).forEach(function (k) { m[k] = true; });
    return m;
  }

  /* ------------------------------ 기한(시간 범위) 순수 함수 ------------------------------ */
  /* 키 형식: YYYYMMDDHHMM (KST 벽시계) */
  function toCompactKey(v) {
    if (v === null || v === undefined) return null;
    var s = String(v).trim();
    if (!s) return null;
    var digits = s.replace(/\D/g, '');
    if (digits.length === 12) return digits;
    if (digits.length === 8) return digits + '0000';
    if (digits.length === 10) return digits + '00';
    return null;
  }
  function keyToInput(key) {
    var k = toCompactKey(key);
    if (!k) return '';
    return k.slice(0, 4) + '-' + k.slice(4, 6) + '-' + k.slice(6, 8) + 'T' + k.slice(8, 10) + ':' + k.slice(10, 12);
  }
  function keyToLabel(key) {
    var k = toCompactKey(key);
    if (!k) return '';
    return k.slice(0, 4) + '.' + k.slice(4, 6) + '.' + k.slice(6, 8) + ' ' + k.slice(8, 10) + ':' + k.slice(10, 12);
  }
  function addHoursKey(key, hours) {
    var k = toCompactKey(key);
    if (!k) return null;
    var y = Number(k.slice(0, 4)), mo = Number(k.slice(4, 6)), d = Number(k.slice(6, 8));
    var h = Number(k.slice(8, 10)), mi = Number(k.slice(10, 12));
    var dt = new Date(Date.UTC(y, mo - 1, d, h, mi) + Number(hours) * 3600 * 1000);
    return String(dt.getUTCFullYear()) + pad2(dt.getUTCMonth() + 1) + pad2(dt.getUTCDate()) + pad2(dt.getUTCHours()) + pad2(dt.getUTCMinutes());
  }

  /* ------------------------------ 예보 기간 「직접 지정」 날짜·시각 셀렉트 순수 함수 ------------------------------ */
  /* 시각 선택 옵션 — 00:00 ~ 23:00 (매시 정각). */
  function rangeHourOptions() {
    var out = [];
    for (var h = 0; h < 24; h++) out.push({ value: pad2(h), label: pad2(h) + ':00' });
    return out;
  }
  /* 날짜 선택 옵션 — 받아온 예보의 처음 ~ 마지막 날짜(보통 오늘~3일 뒤)만 노출한다.
     예보 데이터가 없으면 오늘부터 3일 뒤까지 기본 표시. 과거 날짜는 선택지에 넣지 않는다. */
  function rangeDateOptions(bounds, nowMs) {
    var first = bounds && bounds.firstKey ? String(bounds.firstKey).slice(0, 8) : '';
    var last = bounds && bounds.lastKey ? String(bounds.lastKey).slice(0, 8) : '';
    var todayP = histKstParts(nowMs === undefined ? Date.now() : nowMs);
    var today = String(todayP.y) + pad2(todayP.m) + pad2(todayP.d);
    if (!/^\d{8}$/.test(first) || !/^\d{8}$/.test(last) || last < first) {
      first = today; last = addDaysYmd(today, 3);
    }
    var out = [];
    for (var d = first; d <= last && out.length < 15; d = addDaysYmd(d, 1)) {
      var wd = HIST_WD[new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8))).getUTCDay()] || '';
      var label = d.slice(4, 6) + '.' + d.slice(6, 8) + ' (' + wd + ')' + (d === today ? ' · 오늘' : '');
      out.push({ value: d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8), label: label, ymd: d });
    }
    return out;
  }
  /* 'YYYY-MM-DD' + 'HH' → 'YYYY-MM-DDTHH:00' (기존 S.range·toCompactKey 형식과 호환) */
  function rangeKeyOf(dateStr, hour) {
    var d = String(dateStr || '').trim(), h = String(hour || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^\d{1,2}$/.test(h)) return '';
    var hh = Number(h);
    if (hh < 0 || hh > 23) return '';
    return d + 'T' + pad2(hh) + ':00';
  }
  /* compact 키(YYYYMMDDHHMM 또는 'YYYY-MM-DDTHH:MM') → { date:'YYYY-MM-DD', hour:'HH' } */
  function splitRangeKey(key) {
    var k = toCompactKey(key);
    if (!k) return { date: '', hour: '' };
    return { date: k.slice(0, 4) + '-' + k.slice(4, 6) + '-' + k.slice(6, 8), hour: k.slice(8, 10) };
  }
  /* 과거 이력 프리셋(7일·30일·N년)이 가리키는 시작일·종료일 — 날짜 입력칸 동기화용 */
  function histPresetRange(preset, nowMs) {
    var plan = buildHistoryPlan({ preset: String(preset || '1y'), nowMs: nowMs === undefined ? Date.now() : nowMs });
    if (!plan.ok) return null;
    return { start: ymdOfKey(plan.startKey), end: ymdOfKey(plan.endKey), startKey: plan.startKey, endKey: plan.endKey };
  }
  function rowKey(r) {
    if (!r) return null;
    var d = String(r.date || '').replace(/\D/g, '');
    var t = String(r.time || '').replace(/\D/g, '');
    if (d.length !== 8) return null;
    while (t.length < 4) t = '0' + t;
    return d + t.slice(0, 4);
  }
  function forecastRowsOf(data) {
    if (!data) return [];
    if (Array.isArray(data.forecastAll)) return data.forecastAll;
    return Array.isArray(data.forecast) ? data.forecast : [];
  }
  function forecastBounds(data) {
    var rows = forecastRowsOf(data);
    if (!rows.length) return { firstKey: null, lastKey: null };
    var first = null, last = null;
    for (var i = 0; i < rows.length; i++) {
      var k = rowKey(rows[i]);
      if (!k) continue;
      if (!first || k < first) first = k;
      if (!last || k > last) last = k;
    }
    return { firstKey: first, lastKey: last };
  }
  function baseKeyOf(data) {
    if (!data) return null;
    var obs = data.observedAt || {};
    var k = toCompactKey(String(obs.date || '') + String(obs.time || ''));
    if (k) return k;
    var b = forecastBounds(data);
    return b.firstKey;
  }
  function resolvePeriodRange(data, opts) {
    opts = opts || {};
    var period = String(opts.period || 'all');
    var baseKey = baseKeyOf(data);
    if (period === '6' || period === '24' || period === '48') {
      return { period: period, baseKey: baseKey, startKey: baseKey, endKey: baseKey ? addHoursKey(baseKey, Number(period)) : null };
    }
    if (period === 'custom') {
      return { period: 'custom', baseKey: baseKey, startKey: toCompactKey(opts.start), endKey: toCompactKey(opts.end) };
    }
    return { period: 'all', baseKey: baseKey, startKey: null, endKey: null };
  }
  function filterForecast(data, opts) {
    opts = opts || {};
    var rows = forecastRowsOf(data);
    var range = resolvePeriodRange(data, opts);
    if (range.period === 'all') return rows.slice();
    if (range.period === '6' || range.period === '24' || range.period === '48') {
      if (!range.baseKey || !range.endKey) return [];
      return rows.filter(function (r) {
        var k = rowKey(r);
        return !!k && k > range.baseKey && k <= range.endKey;
      });
    }
    if (range.period === 'custom') {
      var s = range.startKey, e = range.endKey;
      if (!s && !e) return [];
      if (s && e && s > e) return [];
      return rows.filter(function (r) {
        var k = rowKey(r);
        if (!k) return false;
        if (s && k < s) return false;
        if (e && k > e) return false;
        return true;
      });
    }
    return rows.slice();
  }

  /* ------------------------------ CSV · Excel 열 정의 ------------------------------ */
  var BASE_HEADER = ['구분', '지역', '시도', '격자nx', '격자ny', '실황발표시각(KST)', '예보시각(KST)'];
  var TAIL_HEADER = '자료종류';
  /* 20261229-kw4 — 자료종류 뒤에 새기는 신선도·출처·발표시각·불확실성 5열(기존 열 위치 보존) */
  var FRESH_TAIL_HEADERS = ['데이터출처', '예보발표시각(KST)', '경과(분)', '신선도', '불확실성안내'];

  /* 항목(field)별 내보내기 열 — 선택 해제한 항목의 열은 CSV·Excel에서 빠진다. */
  var VAR_COLUMNS = [
    { field: 'temp', header: '기온(°C)', live: function (r) { return numOrBlank(r.tempC); }, fcst: function (f) { return numOrBlank(f.tempC); } },
    { field: 'feel', header: '체감온도(°C)', live: function (r) { return numOrBlank(r.feelsLikeC); }, fcst: function (f) { return numOrBlank(f.feelsLikeC); } },
    { field: 'feel', header: '체감온도적용', live: function (r) { return r.feelsLikeApplied ? '적용' : '미적용(기온)'; }, fcst: function (f) { return f.feelsLikeApplied ? '적용' : '미적용(기온)'; } },
    { field: 'humidity', header: '상대습도(%)', live: function (r) { return numOrBlank(r.humidityPct); }, fcst: function (f) { return numOrBlank(f.humidityPct); } },
    { field: 'windDir', header: '풍향(도)', live: function (r) { return okWindDirDeg(r); }, fcst: function (f) { return okWindDirDeg(f); } },
    { field: 'windDir', header: '풍향(16방위)', live: function (r) { return windDirLabelOf(r); }, fcst: function (f) { return windDirLabelOf(f); } },
    { field: 'windDir', header: '풍향(영문)', live: function (r) { return windStateOf(r) === 'ok' ? (r.windDir16En || '') : ''; }, fcst: function (f) { return windStateOf(f) === 'ok' ? (f.windDir16En || '') : ''; } },
    { field: 'downwind', header: '풍하방향(도)', live: function (r) { return okDownwindDeg(r); }, fcst: function (f) { return okDownwindDeg(f); } },
    { field: 'downwind', header: '풍하방향(16방위)', live: function (r) { return downwindDirLabelOf(r); }, fcst: function (f) { return downwindDirLabelOf(f); } },
    { field: 'windSpeed', header: '풍속(m/s)', live: function (r) { return windSpeedValue(r); }, fcst: function (f) { return windSpeedValue(f); } },
    { field: 'precip', header: '강수형태', live: function (r) { return r.precipType || ''; }, fcst: function (f) { return f.precipType || ''; } },
    { field: 'precip', header: '강수량(mm)', live: function (r) { return r.precipAmount1hText || ''; }, fcst: function (f) { return f.precipAmount || ''; } },
    { field: 'precip', header: '강수확률(%)', live: function () { return ''; }, fcst: function (f) { return numOrBlank(f.precipProbPct); } },
    { field: 'sky', header: '하늘상태', live: function () { return ''; }, fcst: function (f) { return f.sky || ''; } }
  ];
  var TABLE_HEADER = BASE_HEADER.concat(VAR_COLUMNS.map(function (c) { return c.header; })).concat([TAIL_HEADER]).concat(FRESH_TAIL_HEADERS);
  var COL_WIDTHS = {
    '구분': 7, '지역': 16, '시도': 14, '격자nx': 8, '격자ny': 8, '실황발표시각(KST)': 22, '예보시각(KST)': 22,
    '기온(°C)': 10, '체감온도(°C)': 11, '체감온도적용': 12, '상대습도(%)': 10,
    '풍향(도)': 9, '풍향(16방위)': 11, '풍향(영문)': 9, '풍하방향(도)': 11, '풍하방향(16방위)': 12,
    '풍속(m/s)': 10, '강수형태': 12, '강수량(mm)': 12, '강수확률(%)': 11, '하늘상태': 10, '자료종류': 11,
    '데이터출처': 30, '예보발표시각(KST)': 22, '경과(분)': 8, '신선도': 20, '불확실성안내': 60
  };

  function activeVarColumns(fields) {
    var m = fieldMap(fields);
    return VAR_COLUMNS.filter(function (c) { return !!m[c.field]; });
  }

  /* 실황 1행 + 기한 내 예보 행들을 하나의 표(배열)로 만든다 — CSV·Excel 공통.
     opts: { fields, period, start, end } */
  function buildTableRows(data, opts) {
    opts = opts || {};
    if (!data || !data.ok || !data.region || !data.current) return [TABLE_HEADER.slice()];
    var cols = activeVarColumns(opts.fields);
    var header = BASE_HEADER.concat(cols.map(function (c) { return c.header; })).concat([TAIL_HEADER]).concat(FRESH_TAIL_HEADERS);
    var r = data.region, c = data.current;
    var obs = (data.observedAt && data.observedAt.label) || '';
    var fr = freshnessOf(data, opts.nowMs, opts.fetchedAtMs);
    var unc = fr.uncertainty || UNCERTAINTY_NOTE;
    var ageCell = function (e) { return (e && !e.future && e.ageMin !== null && e.ageMin !== undefined && isFinite(e.ageMin)) ? e.ageMin : ''; };
    var rows = [header];
    rows.push(['실황', r.name || '', r.sido || '', numOrBlank(r.nx), numOrBlank(r.ny), obs, obs]
      .concat(cols.map(function (col) { return col.live(c); }))
      .concat(['초단기실황', fr.observed.source, '', ageCell(fr.observed), freshBadgeOf(fr.observed), unc]));
    var list = filterForecast(data, opts);
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      var srcKey = f.source === 'ultra' ? 'ufcst' : (f.source === 'village' ? 'vfcst' : '');
      var fe = f.source === 'ultra' ? fr.ultra : (f.source === 'village' ? fr.village : null);
      rows.push(['예보', r.name || '', r.sido || '', numOrBlank(r.nx), numOrBlank(r.ny), obs, f.timeLabel || '']
        .concat(cols.map(function (col) { return col.fcst(f); }))
        .concat([f.source === 'ultra' ? '초단기예보' : (f.source === 'village' ? '단기예보' : ''),
          srcKey ? (DATA_SOURCES[srcKey] || '') : '',
          fe ? (fe.label || '') : '', ageCell(fe), fe ? freshBadgeOf(fe) : '', unc]));
    }
    return rows;
  }

  /* CSV — UTF-8 BOM(엑셀에서 한글 깨짐 방지) + CRLF */
  function buildCsv(data, opts) {
    var rows = buildTableRows(data, opts);
    var lines = rows.map(function (row) { return row.map(csvCell).join(','); });
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  /* Excel(.xlsx) 시트 정의 — 실황·예보 + 일별 최고·최저 */
  function buildXlsxSheets(data, opts) {
    var rows = buildTableRows(data, opts);
    var cols = (rows[0] || []).map(function (h) { return COL_WIDTHS[h] || 12; });
    var sheets = [{
      name: '실황·예보',
      cols: cols,
      rows: rows
    }];
    var daily = (data && Array.isArray(data.daily)) ? data.daily : [];
    if (daily.length) {
      var drows = [['날짜', '요일', '최저기온(°C)', '최고기온(°C)']];
      for (var i = 0; i < daily.length; i++) {
        var d = daily[i];
        drows.push([d.dateLabel || d.date || '', d.weekday || '', numOrBlank(d.tminC), numOrBlank(d.tmaxC)]);
      }
      sheets.push({ name: '일별 최고최저', cols: [14, 8, 14, 14], rows: drows });
    }
    return sheets;
  }

  function safeFilePart(s) {
    return String(s == null ? '' : s).replace(/\s+/g, '_').replace(/[\\/:*?"<>|]/g, '').slice(0, 40) || '지역';
  }
  function filenameOf(data, ext) {
    var r = (data && data.region) || {};
    var o = (data && data.observedAt) || {};
    var stamp = String(o.date || '').replace(/[^0-9]/g, '') + '_' + String(o.time || '').replace(/[^0-9]/g, '');
    if (stamp === '_') stamp = 'now';
    return '기상정보_' + safeFilePart(r.name || '지역') + '_' + stamp + '.' + ext;
  }

  function filterRegions(regions, q) {
    var list = Array.isArray(regions) ? regions : [];
    var query = String(q == null ? '' : q).trim().toLowerCase();
    if (!query) return list.slice();
    var words = query.split(/\s+/).filter(Boolean);
    return list.filter(function (r) {
      var hay = [r.name, r.sido, r.id].concat(r.aliases || []).join(' ').toLowerCase();
      for (var i = 0; i < words.length; i++) { if (hay.indexOf(words[i]) < 0) return false; }
      return true;
    });
  }

  function windKmh(ms) {
    return (ms === null || ms === undefined || !isFinite(Number(ms))) ? null : Number(ms) * 3.6;
  }

  /* ------------------------------ 과거 장기 이력(ASOS) 순수 함수 ------------------------------ */
  /* 기상청 ASOS 시간자료(kma_sfctm3.php)를 1개월(최대 31일) 단위로 나누어 연속 수집한다. */
  var HISTORY_PRESETS = [
    { key: '7d', label: '최근 7일' },
    { key: '30d', label: '최근 30일' },
    { key: '1y', label: '1년' },
    { key: '3y', label: '3년' },
    { key: '5y', label: '5년' },
    { key: '10y', label: '10년' },
    { key: '20y', label: '20년' },
    { key: 'custom', label: '직접 지정' }
  ];
  var HISTORY_EXCEL_MAX_ROWS = 30000;   /* Excel(.xlsx) 한 파일 상한 — 초과 시 CSV 안내 */
  var HISTORY_MAX_MONTHS = 241;         /* 20년(240개월) + 첫 달 부분 포함 */
  var HISTORY_PAGE_SIZE = 100;          /* 화면 표 미리보기 쪽당 행 수 */
  var HISTORY_CHUNK_GAP_MS = 250;       /* 청크 사이 짧은 간격(서버·기상청 부하 완화) */
  var HISTORY_RETRY_MAX = 2;            /* 일시 실패 시 재시도 횟수(총 3회 시도) */
  var HISTORY_RETRY_WAIT_DEFAULT_SEC = 3;   /* Retry-After 힌트가 없을 때 한도 대기 기본 초 */
  var HISTORY_RETRY_WAIT_MAX_SEC = 600;     /* 최대 대화형 대기(10분) — Retry-After 가 이보다 크면 잘라 재시도하지 않고 즉시 중단 */
  var HISTORY_RATE_LIMIT_STREAK_MAX = 2;    /* rate_limit 결과(upstream_rate_limit·rate_limited·코드 없는 429)가 연속 N개 청크에서 지속되면 장기 수집 중단 */

  function round1f(v) { return Math.round(Number(v) * 10) / 10; }
  function fmtInt(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function histKstParts(nowMs) {
    var d = new Date(Number(nowMs) + 9 * 3600 * 1000);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: d.getUTCHours(), mi: d.getUTCMinutes() };
  }
  function padYmd(y, m, d) { return String(y) + '-' + pad2(m) + '-' + pad2(d); }
  function parseYmd(v) {
    var s = String(v == null ? '' : v).trim();
    var m = s.match(/^(\d{4})[-\/.]?(\d{2})[-\/.]?(\d{2})$/);
    if (!m) return null;
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    var dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return { y: y, m: mo, d: d, ymd: String(y) + pad2(mo) + pad2(d), dash: padYmd(y, mo, d) };
  }
  function addDaysYmd(ymd, delta) {
    var dt = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)) + Number(delta)));
    return String(dt.getUTCFullYear()) + pad2(dt.getUTCMonth() + 1) + pad2(dt.getUTCDate());
  }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function shiftMonth(y, m, delta) {
    var idx = (y * 12 + (m - 1)) + Number(delta);
    return { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
  }
  function ymdOfKey(k) { return k ? String(k).slice(0, 4) + '-' + String(k).slice(4, 6) + '-' + String(k).slice(6, 8) : ''; }

  /** 표시용 관측시각 라벨: 'YYYY.MM.DD (요일) HH:MM' */
  var HIST_WD = ['일', '월', '화', '수', '목', '금', '토'];
  function histTmLabel(tm) {
    var s = String(tm || '').replace(/\D/g, '');
    if (s.length < 12) return String(tm || '');
    var dt = new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8))));
    var wd = HIST_WD[dt.getUTCDay()] || '';
    return s.slice(0, 4) + '.' + s.slice(4, 6) + '.' + s.slice(6, 8) + ' (' + wd + ') ' + s.slice(8, 10) + ':' + s.slice(10, 12);
  }
  function histShortTm(tm) {
    var s = String(tm || '').replace(/\D/g, '');
    if (s.length < 12) return String(tm || '');
    return s.slice(0, 4) + '.' + s.slice(4, 6) + '.' + s.slice(6, 8) + ' ' + s.slice(8, 10) + ':' + s.slice(10, 12);
  }
  function histDateLabel8(ymd) {
    var s = String(ymd || '').replace(/\D/g, '');
    if (s.length < 8) return String(ymd || '');
    return s.slice(0, 4) + '.' + s.slice(4, 6) + '.' + s.slice(6, 8);
  }

  /**
   * 과거 이력 조회 계획 — 프리셋(7일·30일·1년·3년·5년·10년·20년)·직접 지정 → 1개월(≤31일) 청크 배열.
   *  · 마지막 관측 시각은 현재 KST 정시의 직전 정시(완료된 시간)까지.
   *  · N년 프리셋은 '최근 12N개월'(N년 전 같은 달 1일 00:00 ~ 지금) — 10년이면 정확히 120개월/120청크.
   *  · 직접 지정은 시작일 00:00 ~ 종료일 23:00(오늘이면 현재 완료 시간까지), 최대 20년(241개월).
   */
  function buildHistoryPlan(opts) {
    opts = opts || {};
    var preset = String(opts.preset || '1y');
    var nowMs = (typeof opts.nowMs === 'number' && isFinite(opts.nowMs)) ? opts.nowMs : Date.now();
    var now = histKstParts(nowMs);
    var todayYmd = String(now.y) + pad2(now.m) + pad2(now.d);
    var nowHourKey = todayYmd + pad2(now.hh) + '00';
    var endNow = addHoursKey(nowHourKey, -1);   /* 완료된 마지막 정시 */
    var chunks = [];
    var startKey, endKey;

    if (preset === '7d' || preset === '30d') {
      var backDays = preset === '7d' ? 6 : 29;
      startKey = addDaysYmd(todayYmd, -backDays) + '0000';
      endKey = endNow;
      chunks.push({ tm1: startKey, tm2: endKey, label: preset === '7d' ? '최근 7일' : '최근 30일' });
    } else if (preset === 'custom') {
      var s = parseYmd(opts.start), e = parseYmd(opts.end);
      if (!s || !e) return { ok: false, error: '시작일과 종료일을 모두 YYYY-MM-DD 형식으로 지정하세요.' };
      if (s.ymd > e.ymd) return { ok: false, error: '시작일이 종료일보다 늦습니다.' };
      if (s.ymd < '19000101') return { ok: false, error: '1900년 1월 1일 이후 날짜만 조회할 수 있습니다.' };
      if (e.ymd > todayYmd) return { ok: false, error: '종료일은 오늘 이후로 지정할 수 없습니다.' };
      var months = (e.y * 12 + e.m) - (s.y * 12 + s.m) + 1;
      if (months > HISTORY_MAX_MONTHS) return { ok: false, error: '최대 20년까지 한 번에 조회할 수 있습니다. 기간을 나누어 조회하세요.' };
      startKey = s.ymd + '0000';
      endKey = (e.ymd === todayYmd) ? endNow : (e.ymd + '2300');
      if (startKey > endKey) return { ok: false, error: '조회할 수 있는 관측 시각이 없습니다. 아직 오늘 관측자료가 없으면 잠시 후 다시 시도해 주세요.' };
      for (var mi = 0; mi < months; mi++) {
        var mk = shiftMonth(s.y, s.m, mi);
        var c1 = (mi === 0) ? startKey : (String(mk.y) + pad2(mk.m) + '010000');
        var c2 = (mi === months - 1) ? endKey : (String(mk.y) + pad2(mk.m) + pad2(daysInMonth(mk.y, mk.m)) + '2300');
        if (c1 > c2) continue;
        chunks.push({ tm1: c1, tm2: c2, label: String(mk.y) + '-' + pad2(mk.m) });
      }
    } else {
      var mYears = preset.match(/^(\d+)y$/);
      var years = mYears ? Number(mYears[1]) : 1;
      if (!(years >= 1)) years = 1;
      var totalMonths = Math.min(years * 12, 240);
      var first = shiftMonth(now.y, now.m, -(totalMonths - 1));
      startKey = String(first.y) + pad2(first.m) + '010000';
      endKey = endNow;
      for (var j = 0; j < totalMonths; j++) {
        var mj = shiftMonth(first.y, first.m, j);
        var t1 = String(mj.y) + pad2(mj.m) + '010000';
        var t2 = (j === totalMonths - 1) ? endKey : (String(mj.y) + pad2(mj.m) + pad2(daysInMonth(mj.y, mj.m)) + '2300');
        if (t1 > t2) continue;
        chunks.push({ tm1: t1, tm2: t2, label: String(mj.y) + '-' + pad2(mj.m) });
      }
    }
    /* 관측소 관측 개시일(start) 이전 기간은 요청하지 않는다 — 불필요한 빈 호출 방지 */
    var stationStart = parseYmd(opts.stationStart);
    var trimmedBefore = false;
    if (stationStart) {
      var floorKey = stationStart.ymd + '0000';
      if (chunks.length && chunks[0].tm1 < floorKey) {
        trimmedBefore = true;
        var kept = [];
        for (var ci = 0; ci < chunks.length; ci++) {
          var ck = chunks[ci];
          if (ck.tm2 < floorKey) continue;
          var t1v = ck.tm1 < floorKey ? floorKey : ck.tm1;
          if (t1v <= ck.tm2) kept.push({ tm1: t1v, tm2: ck.tm2, label: ck.label });
        }
        chunks = kept;
        if (!chunks.length) return { ok: false, error: '관측 개시일(' + stationStart.dash + ') 이후 기간이 없습니다. 조회 종료일을 관측 개시일 이후로 지정하세요.' };
        startKey = chunks[0].tm1;
      }
    }
    if (!chunks.length) return { ok: false, error: '조회할 수 있는 관측 시각이 없습니다. 잠시 후 다시 시도해 주세요.' };
    return {
      ok: true, preset: preset, startKey: startKey, endKey: endKey,
      startLabel: keyToLabel(startKey), endLabel: keyToLabel(endKey),
      chunks: chunks, total: chunks.length, unit: chunks.length > 1 ? '개월' : '구간',
      stationStart: stationStart ? stationStart.dash : null, trimmedBefore: trimmedBefore
    };
  }

  /* 최근 이력 풍향 상태(PR #71 가드와 동일): ws < 0.5 → calm · wd 결측·범위 밖 → unknown */
  function histWindState(r) {
    if (!r) return 'unknown';
    var sp = validWindSpeed(r.ws);
    if (sp === null) return 'unknown';
    if (sp < CALM_SPEED_MS) return 'calm';
    if (validWindDir(r.wd) === null) return 'unknown';
    return 'ok';
  }
  function histDir16(deg) {
    var d = validWindDir(deg);
    if (d === null) return null;
    return Math.floor((d + 11.25) / 22.5) % 16;
  }
  function histWindLabel(r) {
    var st = histWindState(r);
    if (st !== 'ok') return WIND_STATE_LABELS[st];
    return DIRS16_F[histDir16(r.wd)].ko + '풍';
  }
  function histDownwindLabel(r) {
    var st = histWindState(r);
    if (st !== 'ok') return WIND_STATE_LABELS[st];
    return DIRS16_F[(histDir16(r.wd) + 8) % 16].ko + '쪽';
  }
  function histWindStateText(r) {
    var st = histWindState(r);
    return st === 'ok' ? '정상' : WIND_STATE_LABELS[st];
  }
  /* 표·CSV 공통 행 값 — 열 순서는 HISTORY_COLUMNS 와 같다. */
  var HISTORY_COLUMNS = [
    { key: 'tm', header: '관측시각(KST)' },
    { key: 'stn', header: '관측소' },
    { key: 'ta', header: '기온(°C)' },
    { key: 'hm', header: '상대습도(%)' },
    { key: 'wd', header: '풍향(도)' },
    { key: 'windDir', header: '풍향(16방위)' },
    { key: 'ws', header: '풍속(m/s)' },
    { key: 'dwDeg', header: '풍하방향(도)' },
    { key: 'downwind', header: '풍하방향(16방위)' },
    { key: 'gs', header: '돌풍 풍속(m/s)' },
    { key: 'gustDir', header: '돌풍 풍향(16방위)' },
    { key: 'gt', header: '돌풍 시각(KST)' },
    { key: 'rn', header: '강수량(mm)' },
    { key: 'pa', header: '현지기압(hPa)' },
    { key: 'windState', header: '풍향 상태' }
  ];

  function historyRowValues(r, stationLabel) {
    r = r || {};
    var st = histWindState(r);
    var ok = st === 'ok';
    var dirIdx = ok ? histDir16(r.wd) : -1;
    var dwDeg = ok ? ((Number(validWindDir(r.wd)) + 180) % 360) : '';
    var gs = validWindSpeed(r.gs);
    var gustDir = '';
    if (gs !== null) {
      if (gs < CALM_SPEED_MS) gustDir = WIND_STATE_LABELS.calm;
      else if (validWindDir(r.gd) === null) gustDir = WIND_STATE_LABELS.unknown;
      else gustDir = DIRS16_F[histDir16(r.gd)].ko + '풍';
    }
    var gt = r.gt && /^\d{4}$/.test(String(r.gt)) ? String(r.gt).slice(0, 2) + ':' + String(r.gt).slice(2) : '';
    return [
      histTmLabel(r.tm),
      stationLabel || '',
      numOrBlank(r.ta),
      numOrBlank(r.hm),
      ok ? Number(validWindDir(r.wd)) : '',
      ok ? DIRS16_F[dirIdx].ko + '풍' : WIND_STATE_LABELS[st],
      numOrBlank(validWindSpeed(r.ws)),
      ok ? dwDeg : '',
      ok ? DIRS16_F[(dirIdx + 8) % 16].ko + '쪽' : WIND_STATE_LABELS[st],
      numOrBlank(gs),
      gustDir,
      gt,
      numOrBlank(r.rn),
      numOrBlank(r.pa),
      st === 'ok' ? '정상' : WIND_STATE_LABELS[st]
    ];
  }

  function historyCsvHeader() { return HISTORY_COLUMNS.map(function (c) { return c.header; }); }
  /** 전체 수집 행 CSV — 문자열 1개(단위 테스트·소량용). 대량은 historyCsvParts 를 Blob 에 넣는다. */
  function buildHistoryCsv(rows, opts) {
    opts = opts || {};
    var parts = historyCsvParts(rows, opts);
    return parts.join('');
  }
  /** 대용량 Blob 용 CSV 조각 배열 — 선두 BOM + 머리글 + 1,000행씩 묶은 문자열
   *  opts.summary·opts.collection 이 있으면 데이터 아래에 Excel 요약 시트와 같은
   *  '요약·수집 메타' 블록(항목,값,비고)을 이어 붙인다. */
  function historyCsvParts(rows, opts) {
    opts = opts || {};
    var list = Array.isArray(rows) ? rows : [];
    var stnLabel = opts.stationLabel || '';
    var parts = ['\uFEFF' + historyCsvHeader().map(csvCell).join(',') + '\r\n'];
    var buf = [];
    for (var i = 0; i < list.length; i++) {
      buf.push(historyRowValues(list[i], stnLabel).map(csvCell).join(','));
      if (buf.length >= 1000) { parts.push(buf.join('\r\n') + '\r\n'); buf = []; }
    }
    if (buf.length) parts.push(buf.join('\r\n') + '\r\n');
    if (opts.summary || opts.collection) {
      var sum = opts.summary || computeHistorySummary(list);
      var metaLines = histSummaryLines(sum, opts);
      var block = ['', '[요약·수집 메타]', ['항목', '값', '비고'].map(csvCell).join(',')];
      for (var m = 0; m < metaLines.length; m++) block.push(metaLines[m].map(csvCell).join(','));
      parts.push(block.join('\r\n') + '\r\n');
    }
    return parts;
  }

  /** 장기 이력 통계 요약 — 실무(CA·설계)용 최고/최저/평균·최대풍속·돌풍·최다풍향·정온비율·강수·습도 */
  function computeHistorySummary(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var s = {
      count: list.length, validCount: 0, missingCount: 0, firstTm: null, lastTm: null,
      temp: { count: 0, sum: 0, min: null, max: null, minTm: null, maxTm: null, avg: null },
      humidity: { count: 0, sum: 0, min: null, max: null, minTm: null, maxTm: null, avg: null },
      wind: {
        count: 0, calmCount: 0, okCount: 0, unknownCount: 0, calmPct: null, calmPctOfAll: null,
        maxSpeed: null, maxSpeedTm: null, maxGust: null, maxGustTm: null, maxGustGt: null, maxGustDeg: null, maxGustDir: null,
        topDir: null, topDownwind: null, dirCounts: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
      },
      precip: { totalMm: null, wetHours: 0, maxDailyMm: null, maxDailyDate: null, count: 0, missingCount: 0, observed: false }
    };
    if (!list.length) return s;
    s.firstTm = list[0].tm || null;
    s.lastTm = list[list.length - 1].tm || null;
    var daily = {};
    for (var i = 0; i < list.length; i++) {
      var r = list[i] || {};
      var taOk = finiteNum(r.ta), hmOk = finiteNum(r.hm), wsOk = finiteNum(r.ws);
      if (taOk || hmOk || wsOk) s.validCount++;
      if (taOk) {
        var ta = Number(r.ta);
        s.temp.count++; s.temp.sum += ta;
        if (s.temp.min === null || ta < s.temp.min) { s.temp.min = ta; s.temp.minTm = r.tm; }
        if (s.temp.max === null || ta > s.temp.max) { s.temp.max = ta; s.temp.maxTm = r.tm; }
      }
      if (hmOk) {
        var hm = Number(r.hm);
        s.humidity.count++; s.humidity.sum += hm;
        if (s.humidity.min === null || hm < s.humidity.min) { s.humidity.min = hm; s.humidity.minTm = r.tm; }
        if (s.humidity.max === null || hm > s.humidity.max) { s.humidity.max = hm; s.humidity.maxTm = r.tm; }
      }
      var sp = validWindSpeed(r.ws);
      if (sp === null) {
        s.wind.unknownCount++;
      } else {
        s.wind.count++;
        if (sp < CALM_SPEED_MS) s.wind.calmCount++;
        else {
          var dg = validWindDir(r.wd);
          if (dg === null) s.wind.unknownCount++;
          else { s.wind.okCount++; s.wind.dirCounts[Math.floor((dg + 11.25) / 22.5) % 16]++; }
        }
        if (s.wind.maxSpeed === null || sp > s.wind.maxSpeed) { s.wind.maxSpeed = sp; s.wind.maxSpeedTm = r.tm; }
      }
      var gs = validWindSpeed(r.gs);
      if (gs !== null && (s.wind.maxGust === null || gs > s.wind.maxGust)) {
        s.wind.maxGust = gs; s.wind.maxGustTm = r.tm; s.wind.maxGustGt = r.gt || null;
        s.wind.maxGustDeg = validWindDir(r.gd);
      }
      var rnValid = finiteNum(r.rn);
      if (rnValid) {
        var rn = Number(r.rn);
        s.precip.count++;
        if (rn > 0) s.precip.wetHours++;
        s.precip.totalMm = (s.precip.totalMm || 0) + rn;
        var day = String(r.tm || '').slice(0, 8);
        if (day.length === 8) daily[day] = (daily[day] || 0) + rn;
      } else {
        s.precip.missingCount++;   /* rn:null — 0mm(강수 없음)과 구분한다 */
      }
    }
    s.missingCount = s.count - s.validCount;
    s.temp.avg = s.temp.count ? round1f(s.temp.sum / s.temp.count) : null;
    s.humidity.avg = s.humidity.count ? round1f(s.humidity.sum / s.humidity.count) : null;
    s.wind.calmPct = s.wind.count ? round1f(s.wind.calmCount / s.wind.count * 100) : null;
    s.wind.calmPctOfAll = s.count ? round1f(s.wind.calmCount / s.count * 100) : null;
    if (s.wind.okCount > 0) {
      var maxCnt = -1;
      for (var k = 0; k < 16; k++) { if (s.wind.dirCounts[k] > maxCnt) maxCnt = s.wind.dirCounts[k]; }
      var ties = [];
      for (var k2 = 0; k2 < 16; k2++) { if (s.wind.dirCounts[k2] === maxCnt) ties.push(k2); }
      var pct = round1f(maxCnt / s.wind.okCount * 100);
      var dirLabels = ties.map(function (idx) { return DIRS16_F[idx].ko + '풍'; });
      var dwLabels = ties.map(function (idx) { return DIRS16_F[(idx + 8) % 16].ko + '쪽'; });
      var tie = ties.length > 1;
      var dwIdxs = ties.map(function (idx) { return (idx + 8) % 16; });
      /* 최다 풍향이 동률이면 첫 번째 방향만 단독 1위로 찍지 않는다 — "북풍·남풍 (동률)" */
      s.wind.topDir = { idx: ties[0], idxs: ties, ko: dirLabels.join('·'), en: ties.map(function (idx) { return DIRS16_F[idx].en; }).join('·'), label: dirLabels.join('·') + (tie ? ' (동률)' : ''), count: maxCnt, pct: pct, tie: tie, tieCount: ties.length };
      s.wind.topDownwind = { idx: dwIdxs[0], idxs: dwIdxs, ko: dwLabels.join('·'), label: dwLabels.join('·') + (tie ? ' (동률)' : ''), count: maxCnt, pct: pct, tie: tie, tieCount: ties.length };
    }
    s.wind.maxGustDir = s.wind.maxGustDeg === null ? null : DIRS16_F[Math.floor((s.wind.maxGustDeg + 11.25) / 22.5) % 16].ko + '풍';
    s.precip.observed = s.precip.count > 0;
    if (s.precip.observed) {
      s.precip.totalMm = round1f(s.precip.totalMm);
      var bestDay = null, bestMm = -1;
      var days = Object.keys(daily).sort();
      for (var j = 0; j < days.length; j++) { if (daily[days[j]] > bestMm) { bestMm = daily[days[j]]; bestDay = days[j]; } }
      if (bestMm < 0) bestMm = 0;
      s.precip.maxDailyMm = round1f(bestMm);
      s.precip.maxDailyDate = bestDay && bestMm > 0 ? bestDay : null;
    } else {
      s.precip.totalMm = null;
      s.precip.maxDailyMm = null;
      s.precip.maxDailyDate = null;
    }
    return s;
  }

  /**
   * 이력 수집 결과의 정확한 집계 — 요청/시도/성공/실패/미시도 구간 수, 실제 HTTP 요청 수,
   * 성공 구간의 커버리지와 실제 관측 범위·시간 수를 서로 분리해 계산한다.
   *   plan.chunks     : 계획한 1개월(≤31일) 구간 배열
   *   outcomes[i]     : { attempts: HTTP 요청 시도 횟수, ok: 성공 여부, error: 마지막 오류 코드 }
   *   rows            : 실제로 모은 관측 행 (tm 기준 중복 제거해 실제 관측 시간 수를 센다)
   * 실패한 구간은 '시도'와 '실패'에만 들어가고 성공 커버리지(covered·observed)에는 절대 포함하지 않는다. */
  function computeHistoryCoverage(plan, outcomes, rows) {
    var chunks = (plan && Array.isArray(plan.chunks)) ? plan.chunks : [];
    var list = Array.isArray(rows) ? rows : [];
    var outs = Array.isArray(outcomes) ? outcomes : [];
    var requested = chunks.length || (plan && plan.total) || 0;
    var attempted = 0, succeeded = 0, failed = 0, requestCount = 0, coveredHours = 0, plannedHours = 0;
    var okLabels = [], failedLabels = [], notAttemptedLabels = [], failedDetails = [];
    var coveredStart = null, coveredEnd = null;
    for (var i = 0; i < chunks.length; i++) {
      var ch = chunks[i];
      var o = outs[i] || { attempts: 0, ok: false, error: null };
      var h = histRangeHours(ch.tm1, ch.tm2);
      plannedHours += h;
      var at = Math.max(0, Math.round(Number(o.attempts) || 0));
      requestCount += at;
      if (o.ok) {
        attempted++; succeeded++;
        okLabels.push(ch.label);
        coveredHours += h;
        if (!coveredStart || ch.tm1 < coveredStart) coveredStart = ch.tm1;
        if (!coveredEnd || ch.tm2 > coveredEnd) coveredEnd = ch.tm2;
      } else if (at > 0) {
        attempted++; failed++;
        failedLabels.push(ch.label);
        failedDetails.push({ label: ch.label, tm1: ch.tm1, tm2: ch.tm2, error: o.error || null, attempts: at });
      } else {
        notAttemptedLabels.push(ch.label);
      }
    }
    var notAttempted = Math.max(0, requested - attempted);
    var obsStart = null, obsEnd = null, obsHours = 0;
    var seen = {};
    for (var j = 0; j < list.length; j++) {
      var tm = list[j] && list[j].tm ? String(list[j].tm) : '';
      if (!tm || seen[tm]) continue;
      seen[tm] = true; obsHours++;
      if (!obsStart || tm < obsStart) obsStart = tm;
      if (!obsEnd || tm > obsEnd) obsEnd = tm;
    }
    var pctOf = function (part, whole) { return whole > 0 ? Math.round(part / whole * 1000) / 10 : 0; };
    return {
      requested: requested, attempted: attempted, succeeded: succeeded, failed: failed, notAttempted: notAttempted,
      requestCount: requestCount,
      okLabels: okLabels, failedLabels: failedLabels, notAttemptedLabels: notAttemptedLabels, failedDetails: failedDetails,
      planned: { start: (plan && plan.startKey) || null, end: (plan && plan.endKey) || null, hours: plannedHours, chunks: requested },
      covered: { start: coveredStart, end: coveredEnd, hours: coveredHours, chunks: succeeded },
      observed: { start: obsStart, end: obsEnd, hours: obsHours, rows: list.length },
      coveragePct: pctOf(obsHours, plannedHours),
      coveredPct: pctOf(coveredHours, plannedHours),
      complete: requested > 0 && succeeded === requested
    };
  }

  /* --------------------- 과거 이력 자료 품질(API meta) 집계 ---------------------
     서버는 구간별 응답 meta 에 rawCount·dropped·stationMissing·nonHourly·otherStation·duplicates·conflicts 를 담아 보낸다.
     프런트는 이를 구간마다 합산해 화면·요약(CSV/Excel)에 그대로 명시한다 — 조용히 버리지 않는다. */
  var HISTORY_QUALITY_KEYS = ['rawCount', 'dropped', 'stationMissing', 'nonHourly', 'otherStation', 'duplicates', 'conflicts'];
  function emptyHistoryQuality() {
    return { chunks: 0, rawCount: 0, dropped: 0, stationMissing: 0, nonHourly: 0, otherStation: 0, duplicates: 0, conflicts: 0 };
  }
  function cloneHistoryQuality(q) {
    var out = emptyHistoryQuality();
    if (!q || typeof q !== 'object') return out;
    out.chunks = Number(q.chunks) || 0;
    for (var i = 0; i < HISTORY_QUALITY_KEYS.length; i++) {
      var k = HISTORY_QUALITY_KEYS[i];
      out[k] = Number(q[k]) || 0;
    }
    return out;
  }
  function addHistoryQuality(acc, meta) {
    var a = acc || emptyHistoryQuality();
    var m = (meta && typeof meta === 'object') ? meta : {};
    a.chunks = (Number(a.chunks) || 0) + 1;
    for (var i = 0; i < HISTORY_QUALITY_KEYS.length; i++) {
      var k = HISTORY_QUALITY_KEYS[i];
      var v = Number(m[k]);
      a[k] = (Number(a[k]) || 0) + ((isFinite(v) && v > 0) ? Math.floor(v) : 0);
    }
    return a;
  }
  function historyQualityIssueCount(q) {
    if (!q || typeof q !== 'object') return 0;
    return (Number(q.dropped) || 0) + (Number(q.stationMissing) || 0) + (Number(q.nonHourly) || 0) + (Number(q.otherStation) || 0) + (Number(q.duplicates) || 0) + (Number(q.conflicts) || 0);
  }
  function historyQualityText(q) {
    if (!q || typeof q !== 'object') return '';
    var parts = [];
    if (q.nonHourly) parts.push('정시 위반(비정시) 행 ' + q.nonHourly + '건 제외');
    if (q.otherStation) parts.push('다른 지점 행 ' + q.otherStation + '건 제외');
    if (q.stationMissing) parts.push('지점 정보 없는 행 ' + q.stationMissing + '건 제외');
    if (q.dropped) parts.push('형식·값 오류 행 ' + q.dropped + '건 제외');
    if (q.duplicates) parts.push('같은 값 중복 관측 ' + q.duplicates + '건 제거');
    if (q.conflicts) parts.push('값 충돌 중복 관측 ' + q.conflicts + '건(먼저 온 값 유지)');
    return parts.join(' · ');
  }
  /* CSV·Excel 요약 블록용 줄 — 정리한 이상 행이 없으면 빈 배열(기존 요약 행 수 유지). */
  function historyQualityLines(q) {
    var lines = [];
    if (!q || typeof q !== 'object' || historyQualityIssueCount(q) <= 0) return lines;
    lines.push(['자료 품질 — 원시 행', Number(q.rawCount) || 0, '수집 ' + (Number(q.chunks) || 0) + '구간 · 이상 행 ' + historyQualityIssueCount(q) + '건 정리 후 사용']);
    if (q.nonHourly) lines.push(['제외 — 비정시(정시 위반) 행', q.nonHourly, '관측시각 분이 00이 아닌 행(예: 08:15) — 시간자료에서 제외']);
    if (q.otherStation) lines.push(['제외 — 다른 지점 행', q.otherStation, '요청 관측소 번호와 다른 지점(STN) 행 — 제외']);
    if (q.stationMissing) lines.push(['제외 — 지점 정보 없는 행', q.stationMissing, 'STN·STN_ID 없음 — 지점 일치를 확인할 수 없어 제외']);
    if (q.dropped) lines.push(['제외 — 형식·값 오류 행', q.dropped, 'TM 형식·달력 오류 또는 객체 아님 — 제외']);
    if (q.duplicates) lines.push(['중복 관측 — 같은 값', q.duplicates, '같은 시각·같은 값 중복 행 — 1행만 유지']);
    if (q.conflicts) lines.push(['중복 관측 — 값 충돌', q.conflicts, '같은 시각 값이 다른 행 — 먼저 온 행 유지 · 충돌 기록']);
    return lines;
  }

  /* 결과 행이 0건일 때의 안내 HTML — 「성공한 빈 원본 응답(rawCount 0)」과
     「원시 행은 받았으나 품질 기준으로 전량 제외(rawCount > 0)」를 구분한다.
     · rawCount === 0 : 원시 행 자체가 없는 경우 → 기존 「수집된 관측자료가 없습니다」 안내
     · rawCount > 0   : 관측자료 없음으로 오인되지 않게 원시 건수·제외 사유별 건수·품질 보류(HOLD)·CA 참고 한계를 표시
     실패(오류) 분기는 runHistory 의 별도 분기(renderHistError)가 담당한다. */
  function historyEmptyNoticeHtml(h) {
    var st = h || {};
    var meta = st.meta || {};
    var region = meta.region || {};
    var station = meta.station || (region.asos ? { stn: region.asos.stn, name: region.asos.name, distanceKm: region.asos.distanceKm, start: region.asos.start } : null);
    var stnLabel = station ? (station.name + '(' + station.stn + ')') : (region.name || '');
    var hq = st.quality || (meta && meta.quality) || null;
    var rawN = Number(hq && hq.rawCount) || 0;
    if (rawN > 0) {
      var issueN = historyQualityIssueCount(hq);
      var reasonText = issueN > 0 ? historyQualityText(hq) : '제외 사유별 건수 정보 없음';
      var srcLabel = meta.source || '기상청 API허브 · ASOS 시간자료';
      return '<div class="kw-notice kw-notice-warn" role="alert" id="kwHistAllExcluded">' +
          '<p class="kw-notice-t">품질 기준으로 전량 제외된 자료입니다 — 원시 행 ' + fmtInt(rawN) + '건 수집 · 품질 보류(HOLD)</p>' +
          '<p class="kw-notice-b">기상청 API 조회는 성공했고 원시 행 ' + fmtInt(rawN) + '건을 받았으나, 품질 기준을 통과한 시간 관측 행이 0건이라 요약·표·CSV/Excel을 만들지 않았습니다. ' +
            '제외 사유별 건수: ' + esc(reasonText) + ' (이상 행 ' + fmtInt(issueN) + '건 정리). ' +
            '기간을 바꾸기 전에 이 사유를 먼저 확인하세요.</p>' +
          '<p class="kw-notice-s">원시 행 ' + fmtInt(rawN) + '건 · 품질 통과 0행 · 제외 ' + fmtInt(issueN) + '건' +
            (station ? ' · 관측소 ' + esc(station.name + '(' + station.stn + ')') : '') +
            (meta.range && meta.range.start ? ' · 요청 기간 ' + esc(histTmLabel(meta.range.start)) + ' ~ ' + esc(histTmLabel(meta.range.end)) : '') + '</p>' +
        '</div>' +
        '<p class="kw-hist-quality" id="kwHistQuality"><b>자료 품질</b> — 원시 ' + fmtInt(rawN) + '행 중 ' + esc(reasonText) + '. 품질 통과 0행 — 품질 보류(HOLD)로 이 결과만으로 CA 풍향·대기확산을 판단하지 마세요.</p>' +
        '<p class="kw-foot">출처: ' + esc(srcLabel) + ' · 관측소 ' + esc(stnLabel) + ' · 기상청 공공데이터 참고용이며 실제 대피·방재 판단은 관할 기상청 특보·지자체 지시와 현장 확인을 기준으로 하세요.</p>';
    }
    return '<div class="kw-notice kw-notice-warn" role="alert">' +
      '<p class="kw-notice-t">수집된 관측자료가 없습니다</p>' +
      '<p class="kw-notice-b">' + esc((region.name || '이 지역') + '의 가장 가까운 공식 ASOS 관측소' + (station ? ' ' + station.name + '(' + station.stn + ')' : '') + '에서 선택한 기간의 시간자료가 없습니다. ' +
        (station && station.start ? ('이 관측소의 관측 시작일은 ' + station.start + '입니다. 시작일 이후 기간으로 다시 조회하세요.') : '관측소 운용 기간(관측 시작일) 이후 날짜로 다시 조회하세요.')) + '</p>' +
      '</div>';
  }

  /* meta 에 계획 범위·실제 성공 커버리지 범위·실제 관측 범위·수집 집계를 분리해 심는다.
     meta.range 는 '성공한 구간'의 범위만 가리킨다 — 실패한 구간은 끝 시각에 포함되지 않는다. */
  function applyCollectionToMeta(meta, plan, c) {
    var m = meta || {};
    var p = plan || {};
    var col = c || {};
    m.plannedRange = {
      start: p.startKey || null, end: p.endKey || null,
      startLabel: p.startLabel || keyToLabel(p.startKey), endLabel: p.endLabel || keyToLabel(p.endKey),
      hours: col.planned ? col.planned.hours : histRangeHours(p.startKey, p.endKey), chunks: col.requested || p.total || 0
    };
    m.range = {
      start: col.covered && col.covered.start ? col.covered.start : null,
      end: col.covered && col.covered.end ? col.covered.end : null,
      startLabel: col.covered && col.covered.start ? keyToLabel(col.covered.start) : '',
      endLabel: col.covered && col.covered.end ? keyToLabel(col.covered.end) : '',
      hours: col.covered ? col.covered.hours : 0,
      plannedEnd: p.endKey || null
    };
    m.observed = col.observed ? { start: col.observed.start, end: col.observed.end, hours: col.observed.hours } : null;
    m.collection = col;
    return m;
  }

  function histSummaryLines(summary, opts) {
    opts = opts || {};
    var s = summary || {};
    var t = s.temp || {}, h = s.humidity || {}, w = s.wind || {}, p = s.precip || {};
    var lines = [];
    lines.push(['조회 기간', (opts.startLabel || '') + ' ~ ' + (opts.endLabel || ''), opts.periodNote || '']);
    lines.push(['관측소', opts.stationLabel || '', opts.stationNote || '']);
    lines.push(['총 시간 수(행)', s.count || 0, '유효 ' + (s.validCount || 0) + '건 · 결측 ' + (s.missingCount || 0) + '건']);
    lines.push(['평균 기온(°C)', t.avg === null || t.avg === undefined ? '' : t.avg, '유효 ' + (t.count || 0) + '건']);
    lines.push(['최고 기온(°C)', t.max === null || t.max === undefined ? '' : t.max, t.maxTm ? histTmLabel(t.maxTm) : '']);
    lines.push(['최저 기온(°C)', t.min === null || t.min === undefined ? '' : t.min, t.minTm ? histTmLabel(t.minTm) : '']);
    lines.push(['평균 상대습도(%)', h.avg === null || h.avg === undefined ? '' : h.avg, '유효 ' + (h.count || 0) + '건']);
    lines.push(['최소 상대습도(%)', h.min === null || h.min === undefined ? '' : h.min, h.minTm ? histTmLabel(h.minTm) : '']);
    lines.push(['최대 상대습도(%)', h.max === null || h.max === undefined ? '' : h.max, h.maxTm ? histTmLabel(h.maxTm) : '']);
    lines.push(['최대 풍속(m/s)', w.maxSpeed === null || w.maxSpeed === undefined ? '' : w.maxSpeed, w.maxSpeedTm ? histTmLabel(w.maxSpeedTm) : '']);
    lines.push(['최대 돌풍(m/s)', w.maxGust === null || w.maxGust === undefined ? '' : w.maxGust, w.maxGustTm ? (histTmLabel(w.maxGustTm) + ' 관측' + (w.maxGustGt ? ' · 돌풍시각 ' + String(w.maxGustGt).slice(0, 2) + ':' + String(w.maxGustGt).slice(2) : '') + (w.maxGustDir ? ' · ' + w.maxGustDir : '')) : '']);
    lines.push(['최다 풍향', w.topDir ? w.topDir.label : '', w.topDir ? (w.topDir.pct + '% · ' + w.topDir.count + '시간 / 유효 풍향 ' + w.okCount + '시간' + (w.topDir.tie ? ' · ' + w.topDir.tieCount + '개 방향 동률 — 단일 방향으로 단정하지 말 것' : '')) : '유효 풍향 없음']);
    lines.push(['최다 풍하방향', w.topDownwind ? w.topDownwind.label : '', w.topDownwind ? (w.topDownwind.pct + '%' + (w.topDownwind.tie ? ' · 동률' : '')) : '']);
    lines.push(['정온(무풍) 비율(%)', w.calmPct === null || w.calmPct === undefined ? '' : w.calmPct, (w.calmCount || 0) + '시간 / 풍속 유효 ' + (w.count || 0) + '시간']);
    lines.push(['총 강수량(mm)', p.observed ? p.totalMm : '강수 관측 불가', p.observed ? ('강수 시간 ' + (p.wetHours || 0) + '시간 · 유효 ' + (p.count || 0) + '건 / 결측 ' + (p.missingCount || 0) + '건') : ('유효 0건 / 결측 ' + (p.missingCount || 0) + '건')]);
    lines.push(['일 최대 강수량(mm)', p.observed ? p.maxDailyMm : '강수 관측 불가', p.observed ? (p.maxDailyDate ? histDateLabel8(p.maxDailyDate) : '강수 없음') : ('결측 ' + (p.missingCount || 0) + '건')]);
    /* 수집 집계 — 요청/시도/성공/실패/미시도 구간과 실제 관측 범위·시간 커버리지를
       화면·CSV·Excel 요약 시트에 같은 근거로 싣는다. */
    if (opts.collection) {
      var c = opts.collection;
      var okL = Array.isArray(c.okLabels) ? c.okLabels : [];
      var failL = Array.isArray(c.failedDetails) ? c.failedDetails.map(function (f) { return f.label + (f.error ? '(' + f.error + ')' : ''); }) : [];
      var notL = Array.isArray(c.notAttemptedLabels) ? c.notAttemptedLabels : [];
      lines.push(['계획 기간', ((opts.plannedStartLabel || '') + ' ~ ' + (opts.plannedEndLabel || '')).replace(/^ ~ | ~ $/g, ''), '계획 ' + (c.planned ? c.planned.hours : 0) + '시간 · ' + (c.requested || 0) + '구간']);
      lines.push(['수집 구간 — 요청', c.requested, '계획한 1개월(≤31일) 구간 수']);
      lines.push(['수집 구간 — 시도', c.attempted, 'HTTP 요청 ' + c.requestCount + '회(재시도 포함)']);
      lines.push(['수집 구간 — 성공', c.succeeded, okL.length ? okL.join(', ') : '없음']);
      lines.push(['수집 구간 — 실패', c.failed, failL.length ? failL.join(', ') : '없음']);
      lines.push(['수집 구간 — 미시도', c.notAttempted, notL.length ? notL.join(', ') : '없음']);
      lines.push(['실제 관측 범위', (c.observed && c.observed.start) ? (histTmLabel(c.observed.start) + ' ~ ' + histTmLabel(c.observed.end)) : '없음', (c.observed ? c.observed.hours : 0) + '시간(행)']);
      lines.push(['시간 커버리지(%)', c.coveragePct, '실제 관측 ' + (c.observed ? c.observed.hours : 0) + '시간 / 계획 ' + (c.planned ? c.planned.hours : 0) + '시간 · 성공 구간 ' + (c.covered ? c.covered.hours : 0) + '시간(' + c.coveredPct + '%)']);
      if (opts.partial && opts.partial.reason) {
        lines.push(['수집 중단 사유', opts.partial.reason, opts.partial.message || '']);
      }
    }
    var qLines = historyQualityLines(opts.quality);
    for (var qli = 0; qli < qLines.length; qli++) lines.push(qLines[qli]);
    return lines;
  }

  /** Excel(.xlsx) 시트 — 요약 + 시간자료. 상한(HISTORY_EXCEL_MAX_ROWS) 초과 시 null. */
  function buildHistoryXlsxSheets(rows, summary, opts) {
    opts = opts || {};
    var list = Array.isArray(rows) ? rows : [];
    if (list.length > HISTORY_EXCEL_MAX_ROWS) return null;
    var sum = summary || computeHistorySummary(list);
    var sumRows = [['항목', '값', '비고']].concat(histSummaryLines(sum, opts));
    var header = historyCsvHeader();
    var dataRows = [header];
    var stnLabel = opts.stationLabel || '';
    for (var i = 0; i < list.length; i++) dataRows.push(historyRowValues(list[i], stnLabel));
    return [
      { name: '요약', cols: [20, 30, 46], rows: sumRows },
      { name: '시간자료', cols: [22, 14, 10, 11, 9, 11, 10, 11, 12, 12, 12, 13, 10, 12, 11], rows: dataRows }
    ];
  }

  function historyFilenameOf(meta, ext) {
    var r = (meta && meta.region) || {};
    var st = (meta && meta.station) || {};
    var range = (meta && meta.range) || {};
    var name = safeFilePart(r.name || st.name || '지역');
    var s = String(range.start || '').slice(0, 8) || 'start';
    var e = String(range.end || '').slice(0, 8) || 'end';
    return '기상이력_' + name + '_' + s + '-' + e + '.' + ext;
  }

  /* 16방위 표(프런트 전용 — 서버 DIRS16 과 동일) */
  var DIRS16_F = [
    { ko: '북', en: 'N' }, { ko: '북북동', en: 'NNE' }, { ko: '북동', en: 'NE' }, { ko: '동북동', en: 'ENE' },
    { ko: '동', en: 'E' }, { ko: '동남동', en: 'ESE' }, { ko: '남동', en: 'SE' }, { ko: '남남동', en: 'SSE' },
    { ko: '남', en: 'S' }, { ko: '남남서', en: 'SSW' }, { ko: '남서', en: 'SW' }, { ko: '서남서', en: 'WSW' },
    { ko: '서', en: 'W' }, { ko: '서북서', en: 'WNW' }, { ko: '북서', en: 'NW' }, { ko: '북북서', en: 'NNW' }
  ];

  var api = {
    esc: esc,
    csvCell: csvCell,
    FIELDS: FIELDS,
    ALL_FIELDS: ALL_FIELDS,
    CA_FIELDS: CA_FIELDS,
    normalizeFields: normalizeFields,
    toCompactKey: toCompactKey,
    keyToInput: keyToInput,
    keyToLabel: keyToLabel,
    addHoursKey: addHoursKey,
    rangeHourOptions: rangeHourOptions,
    rangeDateOptions: rangeDateOptions,
    rangeKeyOf: rangeKeyOf,
    splitRangeKey: splitRangeKey,
    histPresetRange: histPresetRange,
    rowKey: rowKey,
    forecastRowsOf: forecastRowsOf,
    forecastBounds: forecastBounds,
    resolvePeriodRange: resolvePeriodRange,
    filterForecast: filterForecast,
    buildTableRows: buildTableRows,
    buildCsv: buildCsv,
    buildXlsxSheets: buildXlsxSheets,
    filenameOf: filenameOf,
    filterRegions: filterRegions,
    windKmh: windKmh,
    CALM_SPEED_MS: CALM_SPEED_MS,
    MAX_WIND_SPEED_MS: MAX_WIND_SPEED_MS,
    STALE_THRESHOLD_MIN: STALE_THRESHOLD_MIN,
    FUTURE_OBS_TEXT: FUTURE_OBS_TEXT,
    DATA_SOURCES: DATA_SOURCES,
    UNCERTAINTY_NOTE: UNCERTAINTY_NOTE,
    FRESH_TAIL_HEADERS: FRESH_TAIL_HEADERS,
    WIND_STATE_LABELS: WIND_STATE_LABELS,
    toStrictFiniteNumber: toStrictFiniteNumber,
    kstMillisOf: kstMillisOf,
    ageMinutesOf: ageMinutesOf,
    formatAgeMinutes: formatAgeMinutes,
    freshnessOf: freshnessOf,
    freshBadgeOf: freshBadgeOf,
    freshEntryOf: freshEntryOf,
    freshForecastWarning: freshForecastWarning,
    validWindDir: validWindDir,
    validWindSpeed: validWindSpeed,
    windStateOf: windStateOf,
    windDirLabelOf: windDirLabelOf,
    downwindDirLabelOf: downwindDirLabelOf,
    windDirText: windDirText,
    downwindText: downwindText,
    windSpeedValue: windSpeedValue,
    windSpeedText: windSpeedText,
    caWindOf: caWindOf,
    TABLE_HEADER: TABLE_HEADER,
    BASE_HEADER: BASE_HEADER,
    VAR_COLUMNS: VAR_COLUMNS,
    HISTORY_PRESETS: HISTORY_PRESETS,
    HISTORY_EXCEL_MAX_ROWS: HISTORY_EXCEL_MAX_ROWS,
    HISTORY_MAX_MONTHS: HISTORY_MAX_MONTHS,
    HISTORY_PAGE_SIZE: HISTORY_PAGE_SIZE,
    HISTORY_COLUMNS: HISTORY_COLUMNS,
    buildHistoryPlan: buildHistoryPlan,
    histWindState: histWindState,
    histWindLabel: histWindLabel,
    histDownwindLabel: histDownwindLabel,
    histWindStateText: histWindStateText,
    histTmLabel: histTmLabel,
    historyRowValues: historyRowValues,
    historyCsvHeader: historyCsvHeader,
    historyCsvParts: historyCsvParts,
    buildHistoryCsv: buildHistoryCsv,
    computeHistorySummary: computeHistorySummary,
    computeHistoryCoverage: computeHistoryCoverage,
    emptyHistoryQuality: emptyHistoryQuality,
    cloneHistoryQuality: cloneHistoryQuality,
    addHistoryQuality: addHistoryQuality,
    historyQualityIssueCount: historyQualityIssueCount,
    historyQualityText: historyQualityText,
    historyQualityLines: historyQualityLines,
    historyEmptyNoticeHtml: historyEmptyNoticeHtml,
    HISTORY_QUALITY_KEYS: HISTORY_QUALITY_KEYS,
    applyCollectionToMeta: applyCollectionToMeta,
    limitErrorKindOf: limitErrorKindOf,
    parseRetryAfterHeader: parseRetryAfterHeader,
    historyRetryRawSecOf: historyRetryRawSecOf,
    historyRetryHintSecOf: historyRetryHintSecOf,
    historyRetryWaitSecOf: historyRetryWaitSecOf,
    historyRetryStopMessageOf: historyRetryStopMessageOf,
    HISTORY_RETRY_WAIT_DEFAULT_SEC: HISTORY_RETRY_WAIT_DEFAULT_SEC,
    HISTORY_RETRY_WAIT_MAX_SEC: HISTORY_RETRY_WAIT_MAX_SEC,
    HISTORY_RATE_LIMIT_STREAK_MAX: HISTORY_RATE_LIMIT_STREAK_MAX,
    histSummaryLines: histSummaryLines,
    buildHistoryXlsxSheets: buildHistoryXlsxSheets,
    historyFilenameOf: historyFilenameOf
  };

  /* ------------------------------ 브라우저 UI ------------------------------ */
  var doc = root && root.document ? root.document : null;
  if (!doc) return api;

  var XLSXLibCache = null;
  function xlsxLib() {
    if (XLSXLibCache) return XLSXLibCache;
    if (typeof module === 'object' && module.exports) XLSXLibCache = require('./kma-xlsx.js');
    else XLSXLibCache = root.HKMAXlsx;
    return XLSXLibCache;
  }

  /* 1차 시·도 선택 순서 — 전체 / 서울·부산·울산·인천·대구·대전·광주·세종 / 경기·강원·충북·충남·전북·전남·경북·경남·제주 / 주요 산단 */
  var SANDAN_KEY = '__sandan__';
  var SIDO_OPTIONS = [
    { value: '', label: '전체' },
    { value: '서울특별시', label: '서울특별시' },
    { value: '부산광역시', label: '부산광역시' },
    { value: '울산광역시', label: '울산광역시' },
    { value: '인천광역시', label: '인천광역시' },
    { value: '대구광역시', label: '대구광역시' },
    { value: '대전광역시', label: '대전광역시' },
    { value: '광주광역시', label: '광주광역시' },
    { value: '세종특별자치시', label: '세종특별자치시' },
    { value: '경기도', label: '경기도' },
    { value: '강원특별자치도', label: '강원특별자치도' },
    { value: '충청북도', label: '충청북도' },
    { value: '충청남도', label: '충청남도' },
    { value: '전북특별자치도', label: '전북특별자치도' },
    { value: '전라남도', label: '전라남도' },
    { value: '경상북도', label: '경상북도' },
    { value: '경상남도', label: '경상남도' },
    { value: '제주특별자치도', label: '제주특별자치도' },
    { value: SANDAN_KEY, label: '주요 산업단지' }
  ];
  var PERIODS = [
    { value: '6', label: '6시간' },
    { value: '24', label: '24시간' },
    { value: '48', label: '48시간' },
    { value: 'all', label: '전체(최대 3일)' },
    { value: 'custom', label: '직접 지정' }
  ];
  var PERIOD_NOTES = { '6': '6', '24': '24', '48': '48', 'all': 'all', 'custom': 'custom' };

  var S = {
    booted: false, regions: [], quick: [], byId: {}, regionId: '',
    q: '', data: null, loading: false, reqSeq: 0, pendingRegion: '', sub: null, subBound: false,
    regionsError: null, mode: 'now',
    sido: '', period: 'all', range: { start: '', end: '' },
    fields: ALL_FIELDS.slice(),
    histSeq: 0, histAbort: null, histSleepCancel: null,
    freshTimer: null, freshTickMs: null, freshTimerBound: false,
    hist: {
      preset: '1y', start: '', end: '', loading: false, done: 0, total: 0, unit: '개월',
      rows: [], summary: null, meta: null, failures: [], page: 0, plan: null, collection: null, quality: null
    }
  };

  function $(id) { return doc.getElementById(id); }
  function storeGet(k) { try { return root.localStorage.getItem(k); } catch (e) { return null; } }
  function storeSet(k, v) { try { root.localStorage.setItem(k, v); } catch (e) {} }
  function sessGet(k) { try { return root.sessionStorage.getItem(k); } catch (e) { return null; } }
  function sessSet(k, v) { try { root.sessionStorage.setItem(k, v); } catch (e) {} }

  /* ----- 하위 탭 (지정수량 계산기 ↔ 기상청 기상정보) ----- */
  function applySubDom(sub) {
    var hz = $('calcSubHazard'), wt = $('calcSubWeather');
    if (hz) hz.classList.toggle('hidden', sub !== 'hazard');
    if (wt) wt.classList.toggle('hidden', sub !== 'weather');
    var btns = doc.querySelectorAll('.calc-subtab');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-calc-sub') === sub;
      btns[i].classList.toggle('is-on', on);
      btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }

  function showSub(sub) {
    sub = sub === 'weather' ? 'weather' : 'hazard';
    S.sub = sub;
    applySubDom(sub);
    sessSet('hsehub.calc.subtab', sub);
    if (sub === 'weather') {
      if (!S.booted) boot();
      else if (!S.data && !S.loading) loadWeather(false);
    }
  }

  function bindSubTabs() {
    if (S.subBound) return;
    S.subBound = true;
    var btns = doc.querySelectorAll('.calc-subtab');
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function () { showSub(this.getAttribute('data-calc-sub')); });
    }
    /* 상단 메뉴·바로가기 링크(a[data-calc-sub]) — 같은 페이지면 즉시 하위 탭 전환 */
    doc.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[data-calc-sub]') : null;
      if (!a) return;
      var sub = a.getAttribute('data-calc-sub');
      sessSet('hsehub.calc.subtab', sub);
      if ($('panel-calc')) setTimeout(function () { showSub(sub); }, 0);
    });
  }

  /* ----- 저장된 설정(기간·항목) 불러오기 ----- */
  function loadPrefs() {
    var savedPeriod = storeGet('hsehub.kma.period');
    S.period = (savedPeriod === '6' || savedPeriod === '24' || savedPeriod === '48' || savedPeriod === 'all') ? savedPeriod : 'all';
    S.range = { start: '', end: '' };
    var rawFields = storeGet('hsehub.kma.fields');
    var parsed = null;
    if (rawFields) { try { parsed = JSON.parse(rawFields); } catch (e) { parsed = null; } }
    if (Array.isArray(parsed) && parsed.length) {
      var norm = normalizeFields(parsed);
      S.fields = norm.length ? norm : ALL_FIELDS.slice();
    } else {
      S.fields = ALL_FIELDS.slice();
    }
    var savedHist = storeGet('hsehub.kma.histPreset');
    if (savedHist && HISTORY_PRESETS.some(function (p) { return p.key === savedHist; })) S.hist.preset = savedHist;
  }

  /* ----- 부트 ----- */
  function boot() {
    bindSubTabs();
    if (S.booted) {
      if (S.sub === 'weather' && !S.data && !S.loading) loadWeather(false);
      return;
    }
    S.booted = true;
    loadPrefs();
    startFreshTimer();
    /* 첫 진입 — 마지막으로 보던 하위 탭(없으면 지정수량 계산기)을 적용한다 */
    if (!S.sub) {
      var savedSub = sessGet('hsehub.calc.subtab');
      S.sub = savedSub === 'weather' ? 'weather' : 'hazard';
    }
    applySubDom(S.sub);
    var app = $('kmaWeatherApp');
    if (!app) return;
    app.innerHTML = '<div class="kw-loading">기상청 실시간 기상정보를 준비하는 중…</div>';
    fetch('data/kmaRegions.json', { cache: 'no-cache' })
      .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
      .then(function (json) {
        S.regions = Array.isArray(json.regions) ? json.regions : [];
        S.quick = Array.isArray(json.quick) ? json.quick : [];
        S.byId = {};
        S.regions.forEach(function (r) { S.byId[r.id] = r; });
        var saved = storeGet('hsehub.kma.region');
        S.regionId = (saved && S.byId[saved]) ? saved : (S.byId['seoul'] ? 'seoul' : (S.regions[0] && S.regions[0].id) || '');
        S.sido = (S.byId[S.regionId] && S.byId[S.regionId].sido) || '';
        renderShell();
        if (S.sub === 'weather' || !$('calcSubWeather') || !$('calcSubWeather').classList.contains('hidden')) loadWeather(false);
      })
      .catch(function (err) {
        S.regionsError = String((err && err.message) || err);
        var box = $('kmaWeatherApp');
        if (box) box.innerHTML = noticeHtml('지역 목록을 불러오지 못했습니다.', 'data/kmaRegions.json 파일을 확인하세요. (' + esc(S.regionsError) + ')', true);
      });
  }

  function noticeHtml(title, body, retry) {
    return '<div class="kw-notice' + (retry ? '' : ' kw-notice-warn') + '" role="alert">' +
      '<p class="kw-notice-t">' + esc(title) + '</p>' +
      '<p class="kw-notice-b">' + esc(body) + '</p>' +
      (retry ? '<button type="button" class="kw-btn kw-btn-retry" data-kw-retry="1">다시 불러오기</button>' : '') +
      '</div>';
  }

  /* ----- 조회 모드 탭: 실시간·예보(오늘~3일) ↔ 과거 장기 이력(7일~20년) ----- */
  function setMode(mode) {
    S.mode = mode === 'hist' ? 'hist' : 'now';
    var nowPane = $('kwNowPane'), histPane = $('kwHistory');
    if (nowPane) nowPane.hidden = S.mode !== 'now';
    if (histPane) histPane.hidden = S.mode !== 'hist';
    var btns = doc.querySelectorAll('[data-kw-mode]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-kw-mode') === S.mode;
      btns[i].classList.toggle('is-on', on);
      btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    if (S.mode === 'hist') paintHistAll();
  }
  function gotoHist() {
    setMode('hist');
    var el = $('kwHistory');
    if (el && el.scrollIntoView) {
      try { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { try { el.scrollIntoView(); } catch (e2) {} }
    }
  }
  /* 상단 지역 검색 실행 — Enter·검색 버튼 공통. 결과가 1곳이면 바로 선택·조회한다. */
  function runSearch() {
    var si = $('kwSearch');
    S.q = si ? si.value : '';
    fillRegionSelect();
    var list = regionsForSido(S.sido, S.q);
    if (list.length === 1) { selectFromDetail(list[0].id); return true; }
    var sel = $('kwRegion');
    if (sel && sel.focus) { try { sel.focus(); } catch (e) {} }
    if (list.length === 0) setStatus('검색 결과가 없습니다. 지역명이나 산단명을 바꿔 다시 검색해 보세요.', false);
    else setStatus('검색 결과 ' + list.length + '곳 — 2차 상세 지역에서 고르세요.', false);
    return false;
  }

  function renderShell() {
    var app = $('kmaWeatherApp');
    if (!app) return;
    var periodBtns = PERIODS.map(function (p) {
      return '<button type="button" class="kw-seg-btn" data-kw-period="' + esc(p.value) + '" aria-pressed="false">' + esc(p.label) + '</button>';
    }).join('');
    app.innerHTML =
      '<div class="kw-card">' +
        '<div class="kw-head">' +
          '<div class="kw-head-txt">' +
            '<p class="kw-kicker">현장 실무 · 기상청 API허브 실시간 조회</p>' +
            '<h2 class="kw-title">실시간 기상정보 <span class="kw-title-sub">화학사고(CA) 비상대응</span></h2>' +
            '<p class="kw-sub">시·도에서 상세 지역(구·군·주요 산단)을 고르면 기상청 초단기실황·초단기예보·단기예보를 불러와 기온·습도·풍향·풍속·풍하방향·강수·체감온도를 보여 줍니다. 기한과 필요 데이터 항목을 골라 CSV·Excel로 내려받을 수 있습니다.</p>' +
          '</div>' +
          '<span class="kw-badge">기상청 API허브 · 무료</span>' +
        '</div>' +
        '<div class="kw-controls">' +
          '<div class="kw-field kw-field-search">' +
            '<label class="kw-label" for="kwSearch">지역 검색</label>' +
            '<div class="kw-search-row">' +
              '<input id="kwSearch" class="kw-search" type="text" placeholder="지역·산단 검색 (예: 여수, 대산, 강서구)" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-form-type="other" aria-label="지역 검색">' +
              '<button type="button" id="kwSearchBtn" class="kw-btn kw-btn-search" aria-label="지역 검색 실행">검색</button>' +
            '</div>' +
          '</div>' +
          '<div class="kw-field kw-field-sido">' +
            '<label class="kw-label" for="kwSido">1차 · 시·도</label>' +
            '<select id="kwSido" class="kw-select" aria-label="1차 시·도 선택"></select>' +
          '</div>' +
          '<div class="kw-field kw-field-select">' +
            '<label class="kw-label" for="kwRegion">2차 · 상세 지역 (구·군 · 주요 산단)</label>' +
            '<select id="kwRegion" class="kw-select" aria-label="2차 상세 지역 선택"></select>' +
          '</div>' +
          '<button type="button" id="kwRefresh" class="kw-btn kw-btn-refresh" aria-label="기상정보 새로고침">' +
            '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 11a8 8 0 10-2.3 5.7M20 5v6h-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
            '<span>새로고침</span>' +
          '</button>' +
        '</div>' +
        '<div id="kwQuick" class="kw-quick" role="group" aria-label="주요 지역 빠른 선택"></div>' +
        '<div class="kw-modes" role="tablist" aria-label="기상정보 조회 구분">' +
          '<button type="button" class="kw-mode-btn is-on" id="kwModeNow" role="tab" data-kw-mode="now" aria-selected="true" aria-controls="kwNowPane">실시간·예보 <span>오늘~3일</span></button>' +
          '<button type="button" class="kw-mode-btn" id="kwModeHist" role="tab" data-kw-mode="hist" aria-selected="false" aria-controls="kwHistory">과거 장기 이력 <span>7일~20년</span></button>' +
        '</div>' +
        '<div id="kwNowPane" class="kw-pane" role="tabpanel" aria-labelledby="kwModeNow">' +
        '<div class="kw-filters">' +
          '<div class="kw-filter kw-filter-period">' +
            '<div class="kw-filter-head">' +
              '<span class="kw-filter-t" id="kwPeriodLabel">예보 기간 (최대 3일)</span>' +
              '<span class="kw-filter-note" id="kwPeriodNote"></span>' +
            '</div>' +
            '<div class="kw-seg" role="group" aria-labelledby="kwPeriodLabel">' + periodBtns + '</div>' +
            '<div class="kw-range" id="kwRangeBox" hidden>' +
              '<label class="kw-range-f kw-range-date" for="kwRangeStartDate"><span>시작 날짜</span>' +
                '<select id="kwRangeStartDate" class="kw-dt kw-sel" aria-label="기한 시작 날짜"></select></label>' +
              '<label class="kw-range-f kw-range-time" for="kwRangeStartHour"><span>시작 시각</span>' +
                '<select id="kwRangeStartHour" class="kw-dt kw-sel" aria-label="기한 시작 시각"></select></label>' +
              '<span class="kw-range-sep" aria-hidden="true">~</span>' +
              '<label class="kw-range-f kw-range-date" for="kwRangeEndDate"><span>종료 날짜</span>' +
                '<select id="kwRangeEndDate" class="kw-dt kw-sel" aria-label="기한 종료 날짜"></select></label>' +
              '<label class="kw-range-f kw-range-time" for="kwRangeEndHour"><span>종료 시각</span>' +
                '<select id="kwRangeEndHour" class="kw-dt kw-sel" aria-label="기한 종료 시각"></select></label>' +
              '<button type="button" id="kwRangeApply" class="kw-btn kw-btn-apply">예보 조회</button>' +
              '<span id="kwRangeFeedback" class="kw-range-feedback" role="status" aria-live="polite"></span>' +
              '<p class="kw-range-hist"><span>과거 날짜·시간 기록은 「과거 장기 이력 조회」(7일~20년) 탭에서 조회하세요.</span> ' +
                '<button type="button" class="kw-linkbtn" data-kw-goto-hist="1">과거 장기 이력 탭으로 이동</button></p>' +
            '</div>' +
            '<p class="kw-hint">현재 연결된 기상청 예특보 API는 실시간~최대 3일(단기예보) 예보만 제공합니다. 과거 날짜·시간 기록은 「과거 장기 이력 조회」(기상청 ASOS 시간자료) 탭에서 최대 20년까지 조회할 수 있습니다.</p>' +
          '</div>' +
          '<div class="kw-filter kw-filter-fields">' +
            '<div class="kw-filter-head">' +
              '<span class="kw-filter-t" id="kwFieldsLabel">필요 데이터 항목</span>' +
              '<span class="kw-filter-btns">' +
                '<button type="button" class="kw-mini" data-kw-fields="ca">CA 필수만</button>' +
                '<button type="button" class="kw-mini" data-kw-fields="all">전체</button>' +
              '</span>' +
              '<span class="kw-filter-note" id="kwFieldNote"></span>' +
            '</div>' +
            '<div class="kw-fchecks" id="kwFields" role="group" aria-labelledby="kwFieldsLabel"></div>' +
          '</div>' +
        '</div>' +
        '<p id="kwStatus" class="kw-status" role="status" aria-live="polite"></p>' +
        '<div id="kwResult" class="kw-result"></div>' +
        '</div>' +
        '<div id="kwHistory" class="kw-hist" role="tabpanel" aria-labelledby="kwModeHist" hidden>' +
          '<div class="kw-hist-head">' +
            '<div class="kw-hist-head-txt">' +
              '<h3 class="kw-hist-title">과거 장기 이력 조회 <span>ASOS 시간자료 · 최근 7일 ~ 20년</span></h3>' +
              '<p class="kw-hist-sub">기상청 종관기상관측(ASOS) 시간자료를 최대 31일(1개월)씩 자동으로 나누어 연속 조회합니다. 1년~20년 장기 기간도 한 번에 모아 통계 요약·표·CSV/Excel로 내려받을 수 있습니다.</p>' +
            '</div>' +
          '</div>' +
          '<div class="kw-hist-controls">' +
            '<div class="kw-hist-presets" role="group" aria-labelledby="kwHistPresetLabel">' +
              '<span class="kw-filter-t" id="kwHistPresetLabel">과거 조회 기간</span>' +
              HISTORY_PRESETS.map(function (p) {
                return '<button type="button" class="kw-seg-btn" data-kw-hist-preset="' + esc(p.key) + '" aria-pressed="false">' + esc(p.label) + '</button>';
              }).join('') +
            '</div>' +
            '<div class="kw-hist-range" id="kwHistRangeBox" hidden>' +
              '<label class="kw-hist-range-f" for="kwHistStart"><span>시작일</span>' +
                '<input type="date" id="kwHistStart" class="kw-dt" aria-label="과거 이력 시작일"></label>' +
              '<span class="kw-range-sep" aria-hidden="true">~</span>' +
              '<label class="kw-hist-range-f" for="kwHistEnd"><span>종료일</span>' +
                '<input type="date" id="kwHistEnd" class="kw-dt" aria-label="과거 이력 종료일"></label>' +
            '</div>' +
            '<div class="kw-hist-actions">' +
              '<button type="button" id="kwHistRun" class="kw-btn kw-btn-run">과거 이력 조회</button>' +
              '<button type="button" id="kwHistCancel" class="kw-btn kw-btn-cancel" hidden>수집 중단</button>' +
            '</div>' +
          '</div>' +
          '<p class="kw-hist-station" id="kwHistStation">가장 가까운 공식 종관관측소: —</p>' +
          '<p class="kw-hist-note" id="kwHistNote"></p>' +
          '<div class="kw-hist-progress" id="kwHistProgress" hidden>' +
            '<div class="kw-hist-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span id="kwHistBarFill" class="kw-hist-bar-fill"></span></div>' +
            '<div class="kw-hist-prog-row"><span id="kwHistProgText" class="kw-hist-prog-txt">수집 중… 0 / 0개월 (0%)</span>' +
              '<button type="button" class="kw-mini kw-hist-cancel-inline" id="kwHistCancelInline">취소</button></div>' +
          '</div>' +
          '<p id="kwHistStatus" class="kw-hist-status" role="status" aria-live="polite"></p>' +
          '<div id="kwHistResult" class="kw-hist-result"></div>' +
        '</div>' +
      '</div>';

    fillSido();
    fillRegionSelect();
    renderQuick();
    renderFieldChecks();
    paintPeriod();
    paintFieldNote();
    ensureHistDates();
    paintHistAll();

    var search = $('kwSearch');
    if (search) {
      search.addEventListener('input', function () { S.q = this.value; fillRegionSelect(); });
      search.addEventListener('keydown', function (e) {
        if (e && (e.key === 'Enter' || e.keyCode === 13)) { e.preventDefault(); runSearch(); }
      });
    }
    var searchBtn = $('kwSearchBtn');
    if (searchBtn) searchBtn.addEventListener('click', function () { runSearch(); });
    var selSido = $('kwSido');
    if (selSido) selSido.addEventListener('change', function () { onSidoChange(this.value); });
    var sel = $('kwRegion');
    if (sel) sel.addEventListener('change', function () { if (this.value) selectFromDetail(this.value); });
    var refresh = $('kwRefresh');
    if (refresh) refresh.addEventListener('click', function () { loadWeather(true); });
    var rangeBox = $('kwRangeBox');
    if (rangeBox) {
      rangeBox.addEventListener('change', function (e) {
        var id = e.target && e.target.id;
        if (id === 'kwRangeStartDate' || id === 'kwRangeStartHour' || id === 'kwRangeEndDate' || id === 'kwRangeEndHour') applyCustomRange(false);
      });
    }
    var fieldsBox = $('kwFields');
    if (fieldsBox) {
      fieldsBox.addEventListener('change', function (e) {
        var cb = e.target;
        if (cb && cb.getAttribute && cb.getAttribute('data-kw-field')) onFieldToggle(cb);
      });
    }
    app.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var modeBtn = t.closest('[data-kw-mode]');
      if (modeBtn) { setMode(modeBtn.getAttribute('data-kw-mode')); return; }
      if (t.closest('[data-kw-goto-hist]')) { gotoHist(); return; }
      if (t.closest('#kwRangeApply')) { applyCustomRange(true); return; }
      var chip = t.closest('[data-kw-region]');
      if (chip) { selectRegion(chip.getAttribute('data-kw-region'), true); return; }
      var dl = t.closest('[data-kw-dl]');
      if (dl) { download(dl.getAttribute('data-kw-dl')); return; }
      var per = t.closest('[data-kw-period]');
      if (per) { setPeriod(per.getAttribute('data-kw-period')); return; }
      var pf = t.closest('[data-kw-fields]');
      if (pf) { applyFieldPreset(pf.getAttribute('data-kw-fields')); return; }
      var hp = t.closest('[data-kw-hist-preset]');
      if (hp) { setHistPreset(hp.getAttribute('data-kw-hist-preset')); return; }
      if (t.closest('#kwHistRun')) { runHistory(); return; }
      if (t.closest('#kwHistCancel') || t.closest('#kwHistCancelInline')) { cancelHistory(); return; }
      var hdl = t.closest('[data-kw-hist-dl]');
      if (hdl) { downloadHistory(hdl.getAttribute('data-kw-hist-dl')); return; }
      var hpg = t.closest('[data-kw-hist-page]');
      if (hpg) { histPage(hpg.getAttribute('data-kw-hist-page')); return; }
      if (t.closest('[data-kw-hist-retry]')) { runHistory(); return; }
      if (t.closest('[data-kw-retry]')) { loadWeather(true); }
    });
    var histBox = $('kwHistory');
    if (histBox) {
      histBox.addEventListener('change', function (e) {
        if (e.target && (e.target.id === 'kwHistStart' || e.target.id === 'kwHistEnd')) onHistDateChange();
      });
    }
  }

  function chipLabel(r) {
    if (r.id === 'daesan') return '대산(서산)';
    return r.name;
  }

  function renderQuick() {
    var box = $('kwQuick');
    if (!box) return;
    var html = '<span class="kw-quick-t">주요 지역</span>';
    S.quick.forEach(function (id) {
      var r = S.byId[id];
      if (!r) return;
      var on = id === S.regionId;
      html += '<button type="button" class="kw-chip' + (on ? ' is-on' : '') + '" data-kw-region="' + esc(id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(chipLabel(r)) + '</button>';
    });
    box.innerHTML = html;
  }

  function paintQuick() {
    var box = $('kwQuick');
    if (!box) return;
    var chips = box.querySelectorAll('[data-kw-region]');
    for (var i = 0; i < chips.length; i++) {
      var on = chips[i].getAttribute('data-kw-region') === S.regionId;
      chips[i].classList.toggle('is-on', on);
      chips[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  /* ----- 1차 시·도 · 2차 상세 지역 ----- */
  function regionsForSido(sido, q) {
    var query = String(q == null ? '' : q).trim();
    if (query) return filterRegions(S.regions, query);
    if (sido === SANDAN_KEY) return S.regions.filter(function (r) { return r.category === 'sandan'; });
    if (!sido) return S.regions.slice();
    return S.regions.filter(function (r) { return r.sido === sido; });
  }

  function fillSido() {
    var sel = $('kwSido');
    if (!sel) return;
    var html = '';
    SIDO_OPTIONS.forEach(function (o) {
      html += '<option value="' + esc(o.value) + '"' + (o.value === S.sido ? ' selected' : '') + '>' + esc(o.label) + '</option>';
    });
    sel.innerHTML = html;
    var found = false;
    for (var i = 0; i < SIDO_OPTIONS.length; i++) { if (SIDO_OPTIONS[i].value === S.sido) { found = true; break; } }
    sel.value = found ? S.sido : '';
  }

  function fillRegionSelect() {
    var sel = $('kwRegion');
    if (!sel) return;
    var list = regionsForSido(S.sido, S.q);
    var searching = String(S.q || '').trim() !== '';
    var html = '';
    var hasCurrent = false;
    var curGroup = null;
    list.forEach(function (r) {
      if (r.id === S.regionId) hasCurrent = true;
      var g = r.sido || '기타';
      if (g !== curGroup) {
        if (curGroup !== null) html += '</optgroup>';
        html += '<optgroup label="' + esc(g) + '">';
        curGroup = g;
      }
      html += '<option value="' + esc(r.id) + '"' + (r.id === S.regionId ? ' selected' : '') + '>' + esc(r.name) + '</option>';
    });
    if (curGroup !== null) html += '</optgroup>';
    if (!list.length) {
      html = '<option value="">' + (searching ? '검색 결과가 없습니다' : '선택할 지역이 없습니다') + '</option>';
    } else if (!hasCurrent) {
      var failMsg = searching ? ('검색 결과 ' + list.length + '곳 — 고르세요') : ('상세 지역을 고르세요 (' + list.length + '곳)');
      html = '<option value="" selected disabled>' + esc(failMsg) + '</option>' + html;
    }
    sel.innerHTML = html;
    if (hasCurrent) sel.value = S.regionId;
  }

  function onSidoChange(value) {
    S.sido = value || '';
    if (S.q) { S.q = ''; var si = $('kwSearch'); if (si) si.value = ''; }
    var list = regionsForSido(S.sido, '');
    if (list.length === 1 && list[0].id !== S.regionId) {
      selectFromDetail(list[0].id);
      return;
    }
    fillRegionSelect();
  }

  /* 응답 데이터가 어느 지역 것인지 — 현재 선택 지역과 다르면 현재 지역인 것처럼 보여주지 않는다. */
  function regionIdOfData(d) { return (d && d.region && d.region.id) ? String(d.region.id) : ''; }
  function dataMatchesRegion(d, id) { return !!d && !!id && regionIdOfData(d) === String(id); }

  function paintLoading(regionName) {
    var res = $('kwResult');
    if (!res) return;
    res.innerHTML = '<div class="kw-loading">' + esc((regionName ? regionName + ' · ' : '') + '기상청 데이터를 불러오는 중…') + '</div>';
  }

  /* 빠른 칩·외부 호출 — 해당 지역의 시·도로 1차를 맞추고 검색을 비운다 */
  function selectRegion(id, refetch) {
    if (!S.byId[id]) return false;
    var r = S.byId[id];
    var prev = S.regionId;
    S.regionId = id;
    storeSet('hsehub.kma.region', id);
    S.sido = r.sido || '';
    if (S.q) { S.q = ''; var si = $('kwSearch'); if (si) si.value = ''; }
    fillSido();
    fillRegionSelect();
    paintQuick();
    /* 다른 지역으로 바뀌면 이전 지역 데이터·진행 중인 이전 지역 요청을 무효화한다 */
    if (id !== prev) {
      if (S.data && !dataMatchesRegion(S.data, id)) S.data = null;
      if (S.loading && S.pendingRegion !== id) { S.reqSeq++; S.loading = false; S.pendingRegion = ''; }
      onRegionChangedHistory();
    }
    if (refetch) {
      loadWeather(false);
    } else if (!S.data) {
      paintLoading(r.name);
      paintPeriod();
      setStatus('', false);
    }
    return true;
  }

  /* 2차 상세 지역·검색 결과에서 직접 고른 경우 — 1차 시·도 선택은 유지 */
  function selectFromDetail(id) {
    if (!S.byId[id]) return false;
    var r = S.byId[id];
    var prev = S.regionId;
    S.regionId = id;
    storeSet('hsehub.kma.region', id);
    if (S.q) {
      /* 검색으로 다른 시·도를 골랐으면 검색을 비우고 그 시·도로 맞춘다 */
      S.q = ''; var si = $('kwSearch'); if (si) si.value = '';
      S.sido = r.sido || '';
      fillSido();
    }
    paintQuick();
    fillRegionSelect();
    if (prev !== id) onRegionChangedHistory();
    loadWeather(false);
    return true;
  }

  /* ----- 예보 기간 (최대 3일) ----- */
  function periodOpts() {
    return { period: S.period, start: S.range.start, end: S.range.end };
  }

  /* 직접 지정 범위가 없거나 받아온 예보 범위(오늘~3일) 밖이면 가능한 범위 안으로 맞춘다.
     기본값은 지금부터 24시간 범위. */
  function normalizeCustomRange(bounds) {
    var b = bounds || {};
    if (!b.firstKey || !b.lastKey) return;
    var baseKey = baseKeyOf(S.data) || b.firstKey;
    var sk = toCompactKey(S.range.start) || b.firstKey;
    if (sk < b.firstKey) sk = b.firstKey;
    if (sk > b.lastKey) sk = b.lastKey;
    var defEnd = addHoursKey(baseKey, 24);
    if (defEnd > b.lastKey) defEnd = b.lastKey;
    if (defEnd < b.firstKey) defEnd = b.lastKey;
    var ek = toCompactKey(S.range.end) || defEnd;
    if (ek > b.lastKey) ek = b.lastKey;
    if (ek < b.firstKey) ek = b.firstKey;
    S.range = { start: keyToInput(sk), end: keyToInput(ek) };
  }

  function setPeriod(p) {
    if (!PERIOD_NOTES[p]) p = 'all';
    S.period = p;
    if (p === 'custom') {
      normalizeCustomRange(forecastBounds(S.data));
    } else {
      storeSet('hsehub.kma.period', p);
    }
    setRangeFeedback('', '');
    paintPeriod();
    if (S.data) renderResult();
  }

  /* 날짜(예보가 있는 오늘~3일만) · 시각(00:00~23:00) 셀렉트를 S.range 에 맞춰 채운다. */
  function paintRangeSelects(bounds, nowMs) {
    var dates = rangeDateOptions(bounds, nowMs);
    var dateHtml = dates.map(function (o) { return '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>'; }).join('');
    var hours = rangeHourOptions();
    var hourHtml = hours.map(function (o) { return '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>'; }).join('');
    var sp = splitRangeKey(S.range.start), ep = splitRangeKey(S.range.end);
    var startDate = $('kwRangeStartDate'), startHour = $('kwRangeStartHour'), endDate = $('kwRangeEndDate'), endHour = $('kwRangeEndHour');
    [startDate, endDate].forEach(function (el) {
      if (!el) return;
      if (el.getAttribute('data-kw-opts') !== dateHtml) { el.innerHTML = dateHtml; el.setAttribute('data-kw-opts', dateHtml); }
    });
    [startHour, endHour].forEach(function (el) {
      if (!el) return;
      if (el.getAttribute('data-kw-opts') !== hourHtml) { el.innerHTML = hourHtml; el.setAttribute('data-kw-opts', hourHtml); }
    });
    var hasDate = function (d) { for (var i = 0; i < dates.length; i++) if (dates[i].value === d) return true; return false; };
    if (startDate) startDate.value = hasDate(sp.date) ? sp.date : (dates[0] ? dates[0].value : '');
    if (endDate) endDate.value = hasDate(ep.date) ? ep.date : (dates[dates.length - 1] ? dates[dates.length - 1].value : '');
    if (startHour) startHour.value = sp.hour || '00';
    if (endHour) endHour.value = ep.hour || '00';
  }

  function readRangeSelects() {
    var sd = $('kwRangeStartDate'), sh = $('kwRangeStartHour'), ed = $('kwRangeEndDate'), eh = $('kwRangeEndHour');
    if (!sd || !sh || !ed || !eh) return null;
    return { start: rangeKeyOf(sd.value, sh.value), end: rangeKeyOf(ed.value, eh.value) };
  }

  function setRangeFeedback(text, cls) {
    var fb = $('kwRangeFeedback');
    if (!fb) return;
    fb.textContent = text || '';
    fb.classList.toggle('is-err', cls === 'err');
    fb.classList.toggle('is-ok', cls === 'ok');
  }

  /* 「직접 지정」 적용 — 드롭다운 변경 시 자동 반영, 「예보 조회」 버튼 클릭 시 같은 처리 후 피드백을 보여준다. */
  function applyCustomRange(showFeedback) {
    var r = readRangeSelects();
    if (!r) return false;
    S.period = 'custom';
    S.range = { start: r.start, end: r.end };
    var sk = toCompactKey(r.start), ek = toCompactKey(r.end);
    var rows = S.data ? filterForecast(S.data, periodOpts()).length : 0;
    var ok = false, msg = '';
    if (!sk || !ek) msg = '시작·종료 시각을 모두 지정하세요.';
    else if (sk > ek) msg = '시작 시각이 종료 시각보다 늦습니다. 기한을 다시 지정해 주세요.';
    else {
      ok = true;
      msg = '적용됨 · ' + keyToLabel(sk) + ' ~ ' + keyToLabel(ek) + ' · 예보 ' + rows + '건';
      if (S.data && rows === 0) msg += ' (기한 내 예보 없음 — 과거 날짜 기록은 과거 장기 이력 탭에서 조회)';
    }
    paintPeriod();
    if (S.data) renderResult();
    if (showFeedback) setRangeFeedback(msg, ok ? 'ok' : 'err');
    return ok;
  }

  function paintPeriod() {
    var btns = doc.querySelectorAll('[data-kw-period]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-kw-period') === S.period;
      btns[i].classList.toggle('is-on', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    var box = $('kwRangeBox');
    var bounds = forecastBounds(S.data);
    if (box) box.hidden = S.period !== 'custom';
    if (S.period === 'custom') paintRangeSelects(bounds, Date.now());
    var note = $('kwPeriodNote');
    if (!note) return;
    if (!S.data) { note.textContent = ''; return; }
    var rows = filterForecast(S.data, periodOpts());
    var total = forecastRowsOf(S.data).length;
    if (S.period === 'custom') {
      var sk = toCompactKey(S.range.start), ek = toCompactKey(S.range.end);
      if (!sk || !ek) { note.textContent = '시작·종료 시각을 모두 지정하세요.'; return; }
      if (sk > ek) { note.textContent = '시작 시각이 종료 시각보다 늦습니다.'; return; }
      note.textContent = '적용 기한 ' + keyToLabel(sk) + ' ~ ' + keyToLabel(ek) + ' · 예보 ' + rows.length + '건 / 전체 ' + total + '건';
    } else if (S.period === 'all') {
      note.textContent = '전체 ' + total + '건 (최대 3일)';
    } else {
      note.textContent = '지금부터 ' + S.period + '시간 · 예보 ' + rows.length + '건 / 전체 ' + total + '건';
    }
  }

  /* ----- 필요 데이터 항목 ----- */
  function renderFieldChecks() {
    var box = $('kwFields');
    if (!box) return;
    var selected = fieldMap(S.fields);
    var html = '';
    FIELDS.forEach(function (f) {
      var on = !!selected[f.key];
      html += '<label class="kw-fcheck' + (on ? ' is-on' : '') + '" title="' + esc(f.label) + '">' +
        '<input type="checkbox" data-kw-field="' + esc(f.key) + '"' + (on ? ' checked' : '') + '>' +
        '<span>' + esc(f.label) + '</span></label>';
    });
    box.innerHTML = html;
    syncFieldChecks();
  }

  function syncFieldChecks() {
    var box = $('kwFields');
    if (!box) return;
    var selected = fieldMap(S.fields);
    var cbs = box.querySelectorAll('input[data-kw-field]');
    for (var i = 0; i < cbs.length; i++) {
      var key = cbs[i].getAttribute('data-kw-field');
      var on = !!selected[key];
      cbs[i].checked = on;
      var lbl = cbs[i].closest ? cbs[i].closest('.kw-fcheck') : cbs[i].parentNode;
      if (lbl && lbl.classList) lbl.classList.toggle('is-on', on);
    }
    var btns = doc.querySelectorAll('[data-kw-fields]');
    var isAll = S.fields.length === ALL_FIELDS.length;
    var isCa = S.fields.length === CA_FIELDS.length && CA_FIELDS.every(function (k) { return selected[k]; });
    for (var j = 0; j < btns.length; j++) {
      var preset = btns[j].getAttribute('data-kw-fields');
      var active = (preset === 'all' && isAll) || (preset === 'ca' && isCa);
      btns[j].classList.toggle('is-on', active);
      btns[j].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function paintFieldNote(msg) {
    var note = $('kwFieldNote');
    if (!note) return;
    note.textContent = msg || ('선택 ' + S.fields.length + ' / ' + ALL_FIELDS.length + '개 항목');
  }

  function persistFields() {
    storeSet('hsehub.kma.fields', JSON.stringify(S.fields));
  }

  function onFieldToggle(cb) {
    var key = cb.getAttribute('data-kw-field');
    if (ALL_FIELDS.indexOf(key) < 0) return;
    var list = S.fields.slice();
    var idx = list.indexOf(key);
    if (cb.checked) {
      if (idx < 0) list.push(key);
    } else {
      if (list.length <= 1) {
        cb.checked = true;
        paintFieldNote('최소 1개 항목은 선택해야 합니다.');
        return;
      }
      if (idx > -1) list.splice(idx, 1);
    }
    S.fields = normalizeFields(list);
    persistFields();
    syncFieldChecks();
    paintFieldNote();
    if (S.data) renderResult();
  }

  function applyFieldPreset(preset) {
    if (preset === 'ca') S.fields = CA_FIELDS.slice();
    else S.fields = ALL_FIELDS.slice();
    persistFields();
    syncFieldChecks();
    paintFieldNote();
    if (S.data) renderResult();
  }

  function setStatus(text, busy) {
    var st = $('kwStatus');
    if (st) {
      st.textContent = text || '';
      st.classList.toggle('is-busy', !!busy);
    }
    var btn = $('kwRefresh');
    if (btn) {
      btn.disabled = !!busy;
      btn.classList.toggle('is-busy', !!busy);
    }
    /* 로딩 중에는 이전 데이터를 내려받지 못하게 다운로드 버튼도 잠근다 */
    var dls = doc.querySelectorAll('[data-kw-dl]');
    for (var i = 0; i < dls.length; i++) {
      dls[i].disabled = !!busy;
      dls[i].setAttribute('aria-disabled', busy ? 'true' : 'false');
      dls[i].classList.toggle('is-busy', !!busy);
    }
    var res = $('kwResult');
    if (res) res.classList.toggle('is-loading', !!busy);
  }

  function loadWeather(force) {
    if (!S.regionId) return;
    var regionId = S.regionId;
    var r = S.byId[regionId];
    var seq = ++S.reqSeq;
    S.loading = true;
    S.pendingRegion = regionId;
    /* 다른 지역 데이터가 남아 있으면 현재 지역인 것처럼 보여주지 않고 로딩 표시로 바꾼다 */
    if (S.data && !dataMatchesRegion(S.data, regionId)) {
      S.data = null;
      paintPeriod();
      paintLoading(r ? r.name : '');
    }
    setStatus((r ? r.name + ' · ' : '') + '기상청 데이터를 불러오는 중…', true);
    var url = 'api/kma-weather?region=' + encodeURIComponent(regionId) + (force ? '&refresh=1' : '');
    fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (res) {
        return res.text().then(function (t) {
          var body = null;
          try { body = t ? JSON.parse(t) : null; } catch (e) { body = null; }
          return { status: res.status, body: body };
        });
      })
      .then(function (out) {
        /* 늦게 도착한 이전 요청 응답은 무시한다(요청 세대 + 현재 선택 지역 일치 모두 확인) */
        if (seq !== S.reqSeq) return;
        if (regionId !== S.regionId) return;
        S.loading = false;
        S.pendingRegion = '';
        var body = out.body;
        if (body && body.ok) {
          /* 응답의 지역이 요청한 지역과 다르면 현재 지역 데이터로 쓰지 않는다 */
          if (body.region && body.region.id && String(body.region.id) !== String(regionId)) {
            S.data = null;
            paintPeriod();
            renderNotice('error', '선택한 지역(' + (r ? r.name : regionId) + ')과 다른 지역의 응답이 와서 표시하지 않았습니다. 다시 불러와 주세요.');
            setStatus('', false);
            return;
          }
          S.data = body;
          if (S.period === 'custom') normalizeCustomRange(forecastBounds(S.data));
          paintPeriod();
          renderResult();
          setStatus('', false);
          return;
        }
        S.data = null;
        paintPeriod();
        if (body && body.configured === false) {
          renderNotice('not_configured', body.message || '기상청 API 키가 아직 등록되지 않았습니다.');
        } else {
          renderNotice('error', (body && body.message) || ('기상청 데이터를 불러오지 못했습니다. (HTTP ' + out.status + ')'));
        }
        setStatus('', false);
      })
      .catch(function () {
        if (seq !== S.reqSeq) return;
        if (regionId !== S.regionId) return;
        S.loading = false;
        S.pendingRegion = '';
        S.data = null;
        paintPeriod();
        renderNotice('error', '네트워크 연결을 확인한 뒤 다시 시도해 주세요.');
        setStatus('', false);
      });
  }

  function renderNotice(kind, message) {
    var res = $('kwResult');
    if (!res) return;
    if (kind === 'not_configured') {
      res.innerHTML = '<div class="kw-notice kw-notice-warn" role="alert">' +
        '<p class="kw-notice-t">기상청 API 키가 아직 등록되지 않았습니다</p>' +
        '<p class="kw-notice-b">' + esc(message) + '</p>' +
        '<p class="kw-notice-s">운영(Vercel) 프로젝트 설정 → Environment Variables 에 <b>KMA_API_KEY</b> 를 등록하면 이 화면에 실시간 기상정보가 표시됩니다. 등록 전에는 이 안내만 보이고 다른 기능은 그대로 동작합니다.</p>' +
        '</div>';
      return;
    }
    res.innerHTML = '<div class="kw-notice" role="alert">' +
      '<p class="kw-notice-t">기상정보를 불러오지 못했습니다</p>' +
      '<p class="kw-notice-b">' + esc(message) + '</p>' +
      '<button type="button" class="kw-btn kw-btn-retry" data-kw-retry="1">다시 불러오기</button>' +
      '</div>';
  }

  function metricHtml(cls, label, value, unit, sub, title) {
    return '<div class="kw-metric ' + cls + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>' +
      '<p class="kw-m-label">' + esc(label) + '</p>' +
      '<p class="kw-m-val">' + esc(value) + (unit ? '<span class="kw-m-unit">' + esc(unit) + '</span>' : '') + '</p>' +
      (sub ? '<p class="kw-m-sub">' + esc(sub) + '</p>' : '') +
      '</div>';
  }

  /* 화면 예보 표 열 — 항목 선택에 따라 달라진다. */
  var FC_TABLE_COLS = [
    { field: 'temp', label: '기온', w: '.66fr', render: function (f) { return fmtNum(f.tempC, 1) + '°C'; } },
    { field: 'feel', label: '체감', w: '.66fr', render: function (f) { return fmtNum(f.feelsLikeC, 1) + '°C'; } },
    { field: 'humidity', label: '습도', w: '.6fr', render: function (f) { return fmtNum(f.humidityPct, 0) + '%'; } },
    { field: 'windDir', label: '풍향', w: '1.15fr', render: function (f) { return windDirText(f); } },
    { field: 'windSpeed', label: '풍속', w: '.78fr', render: function (f) { return windSpeedText(f); } },
    { field: 'downwind', label: '풍하방향', w: '.95fr', render: function (f) { return downwindText(f); } },
    { field: 'precip', label: '강수확률', w: '.72fr', render: function (f) { return (f.precipProbPct === null || f.precipProbPct === undefined) ? '—' : fmtNum(f.precipProbPct, 0) + '%'; } },
    { field: 'precip', label: '강수', w: '.8fr', render: function (f) { return f.precipAmount || '—'; } },
    { field: 'sky', label: '하늘', w: '.66fr', render: function (f) { return f.sky || '—'; } }
  ];

  function freshBlockInnerHtml(fr) {
    var fObs = fr.observed, fUl = fr.ultra, fVil = fr.village;
    var freshWarnText = [fr.warning].concat(fr.forecastWarnings).filter(Boolean).join(' ');
    return '<p class="kw-fresh-line kw-fresh-obs"><b>실황 관측</b> ' + esc(fObs.label || '—') + ' · 경과 ' + esc(fObs.ageText) + ' · 신선도: ' + esc(freshBadgeOf(fObs)) + ' · 출처: ' + esc(fObs.source) + '</p>' +
      '<p class="kw-fresh-line kw-fresh-fc"><b>예보 발표</b> 초단기예보 ' + esc(fUl.label || '—') + ' · 단기예보 ' + esc(fVil.label || '—') + ' · 출처: ' + esc(DATA_SOURCES.ufcst) + ' · ' + esc(DATA_SOURCES.vfcst) + '</p>' +
      (freshWarnText ? '<p class="kw-fresh-line kw-fresh-warn"><b>신선도 주의</b> ' + esc(freshWarnText) + '</p>' : '') +
      '<p class="kw-fresh-line kw-fresh-unc"><b>불확실성</b> ' + esc(fr.uncertainty) + '</p>';
  }
  function freshBlockHtml(fr) {
    return '<div id="kwFresh" class="kw-fresh' + (fr.stale ? ' is-stale' : '') + '" role="note" aria-label="관측·예보 기준시각 및 신선도">' + freshBlockInnerHtml(fr) + '</div>';
  }
  function fcFreshInnerHtml(fr) {
    var fUl = fr.ultra, fVil = fr.village;
    var fcFreshText = [fr.forecastWarnings.join(' ')].filter(Boolean).join(' ');
    return '<b>예보 발표시각</b> 초단기예보 ' + esc(fUl.label || '—') + ' · 단기예보 ' + esc(fVil.label || '—') + ' · 출처: ' + esc(DATA_SOURCES.ufcst) + ' · ' + esc(DATA_SOURCES.vfcst) + (fcFreshText ? ' · <span class="kw-fresh-warn-inline">' + esc(fcFreshText) + '</span>' : '');
  }
  function caWindLineHtml(data, fr) {
    var c = (data && data.current) || {};
    var windSt = windStateOf(c);
    var windStale = !!(fr.observed && (fr.observed.status === 'stale' || fr.observed.status === 'unknown' || fr.observed.future || fr.observed.stale === true));
    var caWind = caWindOf(c, fr.observed);
    var caGeneric = (windSt === 'ok' && !windStale)
      ? ' 누출 시 가스·증기는 주로 풍하 방향으로 이동하므로 대피·접근 통제와 주민 안내는 풍하 방향과 풍상(바람을 맞는 쪽) 방향을 구분해 판단하세요. 실제 확산은 지형·건물·풍속 변화와 물질 특성(증기밀도)에 따라 달라집니다.'
      : ' 풍향·풍하 방향을 특정할 수 없는 상태이므로 방향을 추정하지 말고, 대피·접근 통제는 관할 기상청 특보·지자체 지시와 현장 확인(풍향계·연기 흐름·가스감지기)을 기준으로 판단하세요. 실제 확산은 지형·건물·풍속 변화와 물질 특성(증기밀도)에 따라 달라집니다.';
    return '<b>풍향·풍하</b> ' + esc(caWind) + esc(caGeneric);
  }

  function renderResult() {
    var res = $('kwResult');
    if (!res || !S.data || S.loading) return;
    var dataRegionId = regionIdOfData(S.data);
    if (dataRegionId && S.regionId && dataRegionId !== String(S.regionId)) return;
    var data = S.data;
    var r = data.region || {};
    var c = data.current || {};
    var partial = Array.isArray(data.partial) ? data.partial : [];
    var selected = fieldMap(S.fields);
    function has(k) { return !!selected[k]; }
    var fcAll = forecastRowsOf(data);
    var fc = filterForecast(data, periodOpts());
    var fr = freshnessOf(data);
    var html = '';

    html += '<div class="kw-region-head">' +
      '<div class="kw-region-txt">' +
        '<h3 class="kw-region-name">' + esc(r.name || '') + '</h3>' +
        '<p class="kw-region-meta">' + esc(r.sido || '') + (r.sido ? ' · ' : '') +
          '격자 nx ' + esc(r.nx) + ', ny ' + esc(r.ny) + ' (약 5km) · ' +
          '<b>초단기실황 ' + esc((data.observedAt && data.observedAt.label) || '—') + '</b> 기준</p>' +
      '</div>' +
      '<div class="kw-dl">' +
        '<button type="button" class="kw-btn kw-btn-csv" data-kw-dl="csv">CSV 다운로드</button>' +
        '<button type="button" class="kw-btn kw-btn-xlsx" data-kw-dl="xlsx">Excel (.xlsx)</button>' +
      '</div>' +
    '</div>' +
    '<p class="kw-dl-note" id="kwDlNote">실황 1건 + 기한 내 예보 ' + fc.length + '건(전체 ' + fcAll.length + '건) · 선택 항목 ' + S.fields.length + '개가 CSV·Excel에 저장됩니다.</p>';

    /* 실황 관측·예보 발표 기준시각 · 경과 시간(3시간 이상 주의) · 출처 · 불확실성 */
    html += freshBlockHtml(fr);

    if (partial.length) {
      var names = partial.map(function (p) { return p === 'ufcst' ? '초단기예보' : p === 'vfcst' ? '단기예보' : p === 'ncst' ? '초단기실황' : p; });
      html += '<p class="kw-partial">일부 자료(' + esc(names.join(' · ')) + ')를 불러오지 못해 있는 자료만 표시합니다.</p>';
    }

    var windSt = windStateOf(c);
    var dirSub = windSt === 'ok'
      ? Math.round(c.windDirDeg) + '° · 바람이 불어오는 방향'
      : (windSt === 'calm' ? '정온(무풍) · 풍향 판단 불가' : '결측·이상치 · 현장 확인 필요');
    var dwSub = windSt === 'ok'
      ? Math.round(c.downwindDeg) + '° · 누출 시 증기 이동 방향(풍하)'
      : (windSt === 'calm' ? '정온(무풍) · 풍하 방향 없음' : '관측 불가 · 풍하 방향 산정 불가');
    var wsv = validWindSpeed(c.windSpeedMs);
    var wsSub = wsv !== null ? fmtNum(windKmh(wsv), 1) + ' km/h' : '관측 불가';
    var feelSub = c.feelsLikeApplied
      ? (c.feelsLikeSeason === 'summer' ? '여름철 식(기온·습도) 적용' : '겨울철 식(기온·풍속) 적용')
      : '산출 조건 미충족 · 기온 그대로 표시';

    var mHtml = '';
    if (has('temp')) mHtml += metricHtml('kw-m-temp', '기온', fmtNum(c.tempC, 1), '°C', has('feel') ? ('체감 ' + fmtNum(c.feelsLikeC, 1) + '°C') : '현재 기온', c.feelsLikeBasis || '');
    if (has('feel')) mHtml += metricHtml('kw-m-feel', '체감온도', fmtNum(c.feelsLikeC, 1), '°C', feelSub, c.feelsLikeBasis || '');
    if (has('humidity')) mHtml += metricHtml('kw-m-hum', '상대습도', fmtNum(c.humidityPct, 0), '%', '결로 · 증기 확산 참고');
    if (has('windSpeed')) mHtml += metricHtml('kw-m-wsd', '풍속', fmtNum(wsv, 1), 'm/s', wsSub);
    if (has('windDir')) mHtml += metricHtml('kw-m-dir', '풍향 (16방위)', windDirLabelOf(c) || '—', '', dirSub, c.windNote || '');
    if (has('downwind')) mHtml += metricHtml('kw-m-down', '풍하 방향', downwindDirLabelOf(c) || '—', '', dwSub, c.windNote || '');
    if (has('precip')) mHtml += metricHtml('kw-m-rain', '강수', c.precipType || '결측', '', '1시간 강수량 ' + (c.precipAmount1hText || '—'));
    if (mHtml) html += '<div class="kw-metrics">' + mHtml + '</div>';

    /* CA 비상대응 참고 — 풍향·풍하·대기 조건·체감온도 근거 (정온·관측 불가는 방향을 단정하지 않는다).
       실황이 3시간 이상 경과(stale)·미래 시각·기준시각 미상(unknown)이면 현재 바람으로 단정하지 않고
       마지막 관측 시각과 현장 확인 경고를 함께 표시한다. */
    var windNoteLine = (c.windNote && windSt !== 'ok')
      ? '<p class="kw-ca-line kw-ca-warn"><b>풍향·풍속 상태</b> ' + esc(c.windNote) + '</p>'
      : '';
    html += '<div class="kw-ca">' +
      '<p class="kw-ca-title">화학사고(CA) 비상대응 참고</p>' +
      '<p class="kw-ca-line" id="kwCaWindLine">' + caWindLineHtml(data, fr) + '</p>' +
      windNoteLine +
      '<p class="kw-ca-line"><b>대기 조건</b> 기온 ' + esc(fmtNum(c.tempC, 1)) + '°C · 습도 ' + esc(fmtNum(c.humidityPct, 0)) + '% · 풍속 ' +
        esc(fmtNum(c.windSpeedMs, 1)) + ' m/s(' + esc(fmtNum(windKmh(c.windSpeedMs), 1)) + ' km/h) · 강수 ' +
        esc(c.precipType || '결측') + '(' + esc(c.precipAmount1hText || '—') + ')</p>' +
      '<p class="kw-ca-line"><b>체감온도 기준</b> ' + esc(c.feelsLikeBasis || '—') + '</p>' +
      '<p class="kw-ca-line kw-ca-warn"><b>기상특보</b> ' + esc((data.warnings && data.warnings.message) || '기상특보 정보는 제공되지 않습니다.') + '</p>' +
    '</div>';

    /* 일별 최저·최고 */
    var daily = Array.isArray(data.daily) ? data.daily : [];
    if (daily.length) {
      var dh = '<div class="kw-daily" aria-label="일별 최고·최저 기온"><span class="kw-daily-t">일별 최고·최저</span>';
      daily.forEach(function (d) {
        var parts = [];
        if (d.tmaxC !== null && d.tmaxC !== undefined) parts.push('최고 ' + fmtNum(d.tmaxC, 0) + '°C');
        if (d.tminC !== null && d.tminC !== undefined) parts.push('최저 ' + fmtNum(d.tminC, 0) + '°C');
        var dl = String(d.dateLabel || d.date || '');
        var shortDate = dl.length > 5 ? dl.slice(5) : dl;
        dh += '<span class="kw-day"><b>' + esc(shortDate) + (d.weekday ? ' (' + esc(d.weekday) + ')' : '') + '</b> ' + esc(parts.join(' · ')) + '</span>';
      });
      dh += '</div>';
      html += dh;
    }

    /* 향후 시간별 예보 — 기한 내 행만, 선택 항목 열만 */
    var activeCols = FC_TABLE_COLS.filter(function (col) { return has(col.field); });
    var template = ['1.45fr'].concat(activeCols.map(function (col) { return col.w; })).join(' ');
    var rangeText = S.period === 'custom' ? '직접 지정 기한' : (S.period === 'all' ? '전체(최대 3일)' : S.period + '시간');
    html += '<div class="kw-forecast">' +
      '<div class="kw-fc-head"><h4>향후 시간별 예보</h4><span>' + esc(rangeText) + ' · 기한 내 ' + fc.length + '건 / 전체 ' + fcAll.length + '건 · 초단기예보(매시간) + 단기예보(3시간 간격)</span></div>' +
      '<p id="kwFcFresh" class="kw-fc-fresh' + (fr.forecastStale ? ' is-stale' : '') + '">' + fcFreshInnerHtml(fr) + '</p>';
    if (!fc.length) {
      var emptyMsg = '선택한 기한 내 예보가 없습니다.';
      var sk = toCompactKey(S.range.start), ek = toCompactKey(S.range.end);
      if (S.period === 'custom' && sk && ek && sk > ek) emptyMsg = '시작 시각이 종료 시각보다 늦습니다. 기한을 다시 지정해 주세요.';
      else if (S.period === 'custom') emptyMsg = '선택한 기한 내 예보가 없습니다. 현재 연결된 예특보 API는 실시간~최대 3일 예보만 제공합니다. 과거 날짜 이력은 「과거 장기 이력 조회」 탭을 이용하세요.';
      html += '<p class="kw-fc-empty">' + esc(emptyMsg) + '</p>';
    } else {
      html += '<div class="kw-fc-table" role="table" aria-label="향후 시간별 기상 예보" style="--kw-fc-cols:' + esc(template) + '">' +
        '<div class="kw-fc-row kw-fc-th" role="row">' +
          '<div class="kw-fc-c kw-fc-time" role="columnheader">시각</div>' +
          activeCols.map(function (col) { return '<div class="kw-fc-c" role="columnheader">' + esc(col.label) + '</div>'; }).join('') +
        '</div>';
      fc.forEach(function (f) {
        var srcLabel = f.source === 'ultra' ? '초단기' : '단기';
        html += '<div class="kw-fc-row" role="row">' +
          '<div class="kw-fc-c kw-fc-time" data-label="시각"><b>' + esc(shortTimeLabel(f.timeLabel)) + '</b><span class="kw-fc-src kw-src-' + esc(f.source) + '">' + srcLabel + '</span></div>' +
          activeCols.map(function (col) {
            return '<div class="kw-fc-c" data-label="' + esc(col.label) + '">' + esc(col.render(f)) + '</div>';
          }).join('') +
        '</div>';
      });
      html += '</div>';
    }
    html += '</div>';

    html += '<p class="kw-foot">출처: ' + esc(data.source || '기상청 API허브') + ' · 조회 ' + esc(data.fetchedAtKST || '') +
      '. 기상청 공공데이터 참고용이며 실제 대피·방재 판단은 관할 기상청 특보·지자체 지시와 현장 확인을 기준으로 하세요.</p>';

    res.innerHTML = html;
    paintHistStation();
    if (!S.hist.loading) paintHistNote();
  }

  function triggerDownload(blob, name) {
    var url = root.URL.createObjectURL(blob);
    var a = doc.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    a.style.display = 'none';
    doc.body.appendChild(a);
    a.click();
    setTimeout(function () {
      try { a.parentNode.removeChild(a); } catch (e) {}
      try { root.URL.revokeObjectURL(url); } catch (e) {}
    }, 1500);
  }

  function download(kind) {
    var note = $('kwDlNote');
    if (!S.data) return false;
    /* 로딩 중이거나 현재 선택 지역과 다른 데이터는 내려받지 않는다 */
    if (S.loading) {
      if (note) note.textContent = '지역 데이터를 불러오는 중입니다. 완료된 뒤 내려받으세요.';
      return false;
    }
    if (S.regionId && !dataMatchesRegion(S.data, S.regionId)) {
      if (note) note.textContent = '현재 선택한 지역의 데이터가 아니어서 내려받을 수 없습니다.';
      return false;
    }
    var opts = periodOpts();
    opts.fields = S.fields;
    var fcCount = filterForecast(S.data, opts).length;
    try {
      if (kind === 'xlsx') {
        var lib = xlsxLib();
        var bytes = lib.buildWorkbook(buildXlsxSheets(S.data, opts));
        var name = filenameOf(S.data, 'xlsx');
        triggerDownload(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name);
        if (note) note.textContent = '내려받음: ' + name + ' (실황 1 + 예보 ' + fcCount + '행 · 항목 ' + S.fields.length + '개 · 일별 최고·최저 시트 포함)';
        return true;
      }
      var csv = buildCsv(S.data, opts);
      var cname = filenameOf(S.data, 'csv');
      triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), cname);
      if (note) note.textContent = '내려받음: ' + cname + ' (UTF-8 BOM · 실황 1 + 예보 ' + fcCount + '행 · 항목 ' + S.fields.length + '개)';
      return true;
    } catch (e) {
      if (note) note.textContent = '다운로드 파일을 만들지 못했습니다: ' + String((e && e.message) || e);
      return false;
    }
  }

  /* ------------------------------ 신선도 자동 갱신 타이머 ------------------------------ */
  /* 화면을 열어 둔 채 시간이 지나면 실황 관측이 3시간을 넘어 stale 이 되는데,
     기존에는 재렌더(기간 변경·새로고침 등) 때만 신선도를 다시 계산했다.
     1분 간격 타이머가 현재 표시 중인 신선도 블록·예보 발표시각 줄·CA 풍향 가드 문구를
     Date.now() 기준으로 다시 계산해 갱신한다. 페이지를 떠날 때(pagehide·beforeunload) 정리한다. */
  var FRESH_TICK_MS = 60000;
  function freshTickMs() {
    var v = (root && typeof root.__HKMA_FRESH_TICK_MS === 'number') ? root.__HKMA_FRESH_TICK_MS : FRESH_TICK_MS;
    return (v >= 20 && isFinite(v)) ? v : FRESH_TICK_MS;
  }
  /* 현재 표시 중인 신선도 관련 DOM 만 다시 그린다(다운로드 버튼·표 등은 건드리지 않는다). */
  function updateFreshnessDisplay(nowMs) {
    if (!S.data || S.loading || S.sub !== 'weather') return false;
    var dataRegionId = regionIdOfData(S.data);
    if (dataRegionId && S.regionId && dataRegionId !== String(S.regionId)) return false;
    var freshEl = $('kwFresh');
    if (!freshEl) return false;
    var fr = freshnessOf(S.data, nowMs);
    freshEl.className = 'kw-fresh' + (fr.stale ? ' is-stale' : '');
    var fInner = freshBlockInnerHtml(fr);
    if (freshEl.innerHTML !== fInner) freshEl.innerHTML = fInner;
    var fcEl = $('kwFcFresh');
    if (fcEl) {
      fcEl.className = 'kw-fc-fresh' + (fr.forecastStale ? ' is-stale' : '');
      var fcInner = fcFreshInnerHtml(fr);
      if (fcEl.innerHTML !== fcInner) fcEl.innerHTML = fcInner;
    }
    var caEl = $('kwCaWindLine');
    if (caEl) {
      var caInner = caWindLineHtml(S.data, fr);
      if (caEl.innerHTML !== caInner) caEl.innerHTML = caInner;
    }
    return true;
  }
  function freshTimerFire() {
    if (!S.booted) return;
    try { updateFreshnessDisplay(Date.now()); } catch (e) { /* ignore */ }
  }
  function startFreshTimer() {
    if (S.freshTimer || !root || typeof root.setInterval !== 'function') return;
    S.freshTickMs = freshTickMs();
    S.freshTimer = root.setInterval(freshTimerFire, S.freshTickMs);
    bindFreshTimerCleanup();
  }
  function stopFreshTimer() {
    if (S.freshTimer && root && typeof root.clearInterval === 'function') { try { root.clearInterval(S.freshTimer); } catch (e) {} }
    S.freshTimer = null;
  }
  function bindFreshTimerCleanup() {
    if (S.freshTimerBound || !root || typeof root.addEventListener !== 'function') return;
    S.freshTimerBound = true;
    root.addEventListener('pagehide', stopFreshTimer);
    root.addEventListener('beforeunload', stopFreshTimer);
    root.addEventListener('pageshow', function () { if (S.booted) startFreshTimer(); });
  }

  /* ============================== 과거 장기 이력(ASOS) UI ============================== */
  function histKeyMs(k) {
    k = String(k || '').replace(/\D/g, '');
    if (k.length !== 12) return NaN;
    return Date.UTC(Number(k.slice(0, 4)), Number(k.slice(4, 6)) - 1, Number(k.slice(6, 8)), Number(k.slice(8, 10)), Number(k.slice(10, 12)));
  }
  function histRangeHours(a, b) {
    var ms = histKeyMs(a), me = histKeyMs(b);
    if (!isFinite(ms) || !isFinite(me)) return 0;
    return Math.round((me - ms) / 3600000) + 1;
  }
  function histShortMdHm(tm) {
    var s = String(tm || '').replace(/\D/g, '');
    if (s.length < 12) return '—';
    return s.slice(4, 6) + '.' + s.slice(6, 8) + ' ' + s.slice(8, 10) + ':' + s.slice(10, 12);
  }
  function histVal(v, digits, unit) {
    if (v === null || v === undefined || v === '' || !isFinite(Number(v))) return '—';
    return fmtNum(v, digits) + (unit || '');
  }

  function fmtHistStationText(data) {
    var asos = data && data.region && data.region.asos;
    if (!asos) return '가장 가까운 공식 종관관측소: — (지역을 고르면 표시됩니다)';
    var s = '가장 가까운 공식 종관관측소: ' + asos.name + '(' + asos.stn + ') · 약 ' + fmtNum(asos.distanceKm, 1) + 'km';
    if (asos.start) s += ' · 관측 시작 ' + asos.start;
    return s + ' — 이 관측소의 ASOS 시간 관측값 기준';
  }
  function paintHistStation() {
    var el = $('kwHistStation');
    if (!el) return;
    var d = (S.data && dataMatchesRegion(S.data, S.regionId)) ? S.data : null;
    el.textContent = fmtHistStationText(d);
  }

  function defaultHistRange(nowMs) {
    var now = histKstParts(nowMs || Date.now());
    var ly = now.y - 1, lm = now.m, ld = Math.min(now.d, daysInMonth(ly, lm));
    return {
      start: padYmd(ly, lm, ld),
      end: padYmd(now.y, now.m, now.d),
      max: padYmd(now.y, now.m, now.d)
    };
  }
  function ensureHistDates() {
    var d = defaultHistRange();
    if (!parseYmd(S.hist.start)) S.hist.start = d.start;
    if (!parseYmd(S.hist.end)) S.hist.end = d.end;
  }
  /* 프리셋(최근 7일·30일·1년 …)을 누르면 #kwHistStart·#kwHistEnd 입력값도 그 기간 날짜로 맞춘다. */
  function syncHistDatesToPreset() {
    if (S.hist.preset === 'custom') return;
    var r = histPresetRange(S.hist.preset, Date.now());
    if (r) { S.hist.start = r.start; S.hist.end = r.end; }
  }
  /* 현재 선택 지역의 가장 가까운 ASOS 관측소 관측 개시일(start) — 이전 기간은 요청하지 않는다. */
  function currentStationStart() {
    var reg = (S.data && dataMatchesRegion(S.data, S.regionId) && S.data.region) ? S.data.region : null;
    var asos = reg && reg.asos;
    return (asos && asos.start) ? String(asos.start) : '';
  }
  function histPlanNow() {
    return buildHistoryPlan({ preset: S.hist.preset, start: S.hist.start, end: S.hist.end, nowMs: Date.now(), stationStart: currentStationStart() });
  }

  function paintHistAll() {
    paintHistControls();
    paintHistStation();
    paintHistNote();
    paintHistProgress();
  }
  function paintHistControls() {
    var h = S.hist;
    syncHistDatesToPreset();
    var btns = doc.querySelectorAll('[data-kw-hist-preset]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-kw-hist-preset') === h.preset;
      btns[i].classList.toggle('is-on', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    var box = $('kwHistRangeBox');
    if (box) box.hidden = h.preset !== 'custom';
    var sEl = $('kwHistStart'), eEl = $('kwHistEnd');
    if (sEl && eEl) {
      var def = defaultHistRange();
      sEl.max = def.max; eEl.max = def.max;
      sEl.min = '1900-01-01'; eEl.min = '1900-01-01';
      var sp = parseYmd(h.start) || parseYmd(def.start);
      var ep = parseYmd(h.end) || parseYmd(def.end);
      if (sp) sEl.value = sp.dash;
      if (ep) eEl.value = ep.dash;
    }
    var run = $('kwHistRun');
    if (run) {
      run.disabled = !!h.loading || !S.regionId;
      run.textContent = h.loading ? '이력 수집 중…' : '과거 이력 조회';
    }
    var cancel = $('kwHistCancel');
    if (cancel) cancel.hidden = !h.loading;
  }
  function paintHistNote() {
    var el = $('kwHistNote');
    if (!el) return;
    var h = S.hist;
    if (h.loading) { el.textContent = ''; el.classList.remove('is-err'); return; }
    if (h.note) { el.textContent = h.note; el.classList.remove('is-err'); return; }
    var plan = histPlanNow();
    if (!plan.ok) { el.textContent = plan.error; el.classList.add('is-err'); return; }
    el.classList.remove('is-err');
    el.textContent = '조회 기간 ' + plan.startLabel + ' ~ ' + plan.endLabel + ' · ' +
      (plan.total > 1 ? (plan.total + '개월 = ' + plan.total + '회 자동 분할 호출') : '1회 호출') + ' (최대 31일/회)' +
      (plan.trimmedBefore ? ' · 관측 개시일(' + plan.stationStart + ') 이후만 요청' : '');
  }
  function paintHistProgress() {
    var h = S.hist;
    var box = $('kwHistProgress');
    if (!box) return;
    box.hidden = !h.loading;
    if (!h.loading) return;
    var total = h.total || 1, done = h.done || 0;
    var pct = Math.max(0, Math.min(100, Math.round(done / total * 100)));
    var fill = $('kwHistBarFill'); if (fill) fill.style.width = pct + '%';
    var bar = box.querySelector('.kw-hist-bar'); if (bar) bar.setAttribute('aria-valuenow', String(pct));
    var txt = $('kwHistProgText');
    if (txt) txt.textContent = '수집 중… ' + done + ' / ' + total + (h.unit || '개월') + ' (' + pct + '%)' +
      (h.rowCount ? ' · 누적 ' + fmtInt(h.rowCount) + '행' : '');
  }
  function setHistStatus(text, busy) {
    var st = $('kwHistStatus');
    if (!st) return;
    st.textContent = text || '';
    st.classList.toggle('is-busy', !!busy);
  }

  function setHistPreset(key) {
    if (!HISTORY_PRESETS.some(function (p) { return p.key === key; })) key = '1y';
    if (S.hist.loading) return;
    S.hist.preset = key;
    S.hist.note = '';
    storeSet('hsehub.kma.histPreset', key);
    ensureHistDates();
    syncHistDatesToPreset();
    paintHistAll();
  }
  function onHistDateChange() {
    var a = $('kwHistStart'), b = $('kwHistEnd');
    S.hist.start = (a && a.value) || '';
    S.hist.end = (b && b.value) || '';
    S.hist.note = '';
    paintHistNote();
  }

  /* 지역 전환 시: 진행 중인 이력 수집을 즉시 중단하고 이전 지역 이력 결과를 지운다(데이터 섮임 방지). */
  function onRegionChangedHistory() {
    var h = S.hist;
    var wasLoading = h.loading;
    if (wasLoading) {
      S.histSeq++;
      if (S.histAbort) { try { S.histAbort.abort(); } catch (e) {} }
      if (S.histSleepCancel) S.histSleepCancel();
      S.histAbort = null;
    }
    var hadResult = !!(h.meta || (h.rows && h.rows.length) || h.summary || (h.failures && h.failures.length));
    var preset = h.preset, start = h.start, end = h.end;
    S.hist = {
      preset: preset, start: start, end: end, loading: false, done: 0, total: 0, unit: '개월',
      rows: [], summary: null, meta: null, failures: [], page: 0, plan: null, note: '', rowCount: 0, partial: null, collection: null, quality: null
    };
    if (wasLoading) S.hist.note = '지역이 바뀌어 진행 중이던 과거 이력 수집을 중단했습니다. 새 지역 기준으로 다시 조회하세요.';
    else if (hadResult) S.hist.note = '지역이 바뀌어 이전 지역의 과거 이력 결과를 지웠습니다. 새 지역 기준으로 다시 조회하세요.';
    var res = $('kwHistResult'); if (res) res.innerHTML = '';
    setHistStatus('');
    paintHistAll();
  }

  function sleepAbortable(ms) {
    return new Promise(function (resolve) {
      var t = setTimeout(function () { S.histSleepCancel = null; resolve(); }, ms);
      S.histSleepCancel = function () { clearTimeout(t); S.histSleepCancel = null; resolve(); };
    });
  }
  function fetchHistoryChunk(regionId, chunk, signal) {
    var url = 'api/kma-weather?mode=history&region=' + encodeURIComponent(regionId) + '&tm1=' + encodeURIComponent(chunk.tm1) + '&tm2=' + encodeURIComponent(chunk.tm2);
    var opts = { headers: { Accept: 'application/json' }, cache: 'no-store' };
    if (signal) opts.signal = signal;
    return fetch(url, opts).then(function (res) {
      /* Retry-After HTTP 헤더(초 숫자·HTTP-date)를 버리지 않고 파싱해 body.retryAfterSec 와 함께 쓴다. */
      var raRaw = null;
      try { raRaw = (res.headers && typeof res.headers.get === 'function') ? res.headers.get('Retry-After') : null; } catch (e) { raRaw = null; }
      var raSec = parseRetryAfterHeader(raRaw, Date.now());
      return res.text().then(function (t) {
        var body = null;
        try { body = t ? JSON.parse(t) : null; } catch (e) { body = null; }
        return { status: res.status, body: body, retryAfterHeader: raRaw, retryAfterSec: raSec };
      });
    });
  }

  function renderHistError(message) {
    var res = $('kwHistResult');
    if (!res) return;
    res.innerHTML = '<div class="kw-notice" role="alert">' +
      '<p class="kw-notice-t">과거 이력을 불러오지 못했습니다</p>' +
      '<p class="kw-notice-b">' + esc(message) + '</p>' +
      '<button type="button" class="kw-btn kw-btn-retry" data-kw-hist-retry="1">다시 시도</button>' +
      '</div>';
  }

  /* 한도 대기(Retry-After) 실제 대기 ms — 테스트에서는 window.__HKMA_RETRY_WAIT_MS 로 실제 대기만 짧게 바꾼다.
     표시·판정에 쓰는 waitSec 은 그대로 Retry-After 값을 따른다(60초면 표시도 60초, 실제 테스트 대기는 훅 값). */
  function histRetryWaitMs(sec) {
    var forced = (root && typeof root.__HKMA_RETRY_WAIT_MS === 'number') ? root.__HKMA_RETRY_WAIT_MS : null;
    if (forced !== null && forced >= 0) return forced;
    var s = Math.min(HISTORY_RETRY_WAIT_MAX_SEC, Math.max(1, Number(sec) || 1));
    return s * 1000;
  }

  function runHistory() {
    if (S.hist.loading || !S.regionId) return false;
    var plan = histPlanNow();
    if (!plan.ok) { paintHistNote(); return false; }
    var regionId = S.regionId;
    var seq = ++S.histSeq;
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    S.histAbort = ctrl;
    var preset = S.hist.preset, start = S.hist.start, end = S.hist.end;
    S.hist = {
      preset: preset, start: start, end: end, loading: true, done: 0, total: plan.total, unit: plan.unit,
      rows: [], summary: null, meta: null, failures: [], page: 0, plan: plan, note: '', rowCount: 0, partial: null, collection: null, quality: null
    };
    setHistStatus('');
    var res = $('kwHistResult'); if (res) res.innerHTML = '';
    paintHistAll();

    var rows = [];
    var lastMeta = null;
    var quality = emptyHistoryQuality();
    var consecutiveFailures = 0;
    var consecutiveRateLimits = 0;
    var outcomes = plan.chunks.map(function (c) { return { label: c.label, tm1: c.tm1, tm2: c.tm2, attempts: 0, ok: false, error: null }; });

    function collectionNow() { return computeHistoryCoverage(plan, outcomes, rows); }
    function metaWithCoverage(baseMeta) {
      var meta = baseMeta || {};
      var dataRegion = (S.data && dataMatchesRegion(S.data, regionId) && S.data.region) ? S.data.region : null;
      if (!meta.region && dataRegion) meta.region = dataRegion;
      if (!meta.station && dataRegion && dataRegion.asos) meta.station = dataRegion.asos;
      meta.quality = cloneHistoryQuality(quality);
      return applyCollectionToMeta(meta, plan, collectionNow());
    }
    function failuresOf(c) {
      return c.failedDetails.map(function (f) { return { label: f.label, tm1: f.tm1, tm2: f.tm2, error: f.error, attempts: f.attempts }; });
    }

    function stopWithError(message, errCode) {
      if (seq !== S.histSeq) return;
      S.histSeq++;
      S.hist.loading = false;
      S.hist.note = message;
      S.histAbort = null;
      S.hist.collection = collectionNow();
      S.hist.quality = cloneHistoryQuality(quality);
      if (errCode) S.hist.collection.stopReason = errCode;
      setHistStatus('');
      paintHistAll();
      renderHistError(message);
    }

    /* 영구(인증·형식)·일일 한도 오류 — 재시도·후속 청크 호출을 즉시 중단하고
       그때까지 모은 부분 결과와 정확한 커버리지를 보존한다. */
    function stopWithPartial(message, errCode, failedLabel) {
      if (seq !== S.histSeq) return;
      S.histSeq++;
      S.hist.loading = false;
      S.histAbort = null;
      setHistStatus('');
      var c = collectionNow();
      S.hist.collection = c;
      S.hist.failures = failuresOf(c);
      S.hist.quality = cloneHistoryQuality(quality);
      if (rows.length && c.succeeded > 0) {
        var meta = metaWithCoverage(lastMeta);
        S.hist.rows = rows;
        S.hist.rowCount = rows.length;
        S.hist.summary = computeHistorySummary(rows);
        S.hist.meta = meta;
        S.hist.plan = plan;
        S.hist.partial = {
          reason: errCode || 'permanent_error',
          stoppedAt: failedLabel || '',
          requested: c.requested, attempted: c.attempted, succeeded: c.succeeded, failed: c.failed, notAttempted: c.notAttempted,
          requestCount: c.requestCount,
          succeededLabels: c.okLabels.slice(), failedLabels: c.failedLabels.slice(), notAttemptedLabels: c.notAttemptedLabels.slice(),
          message: message || ''
        };
        var obsText = c.observed.start ? (histTmLabel(c.observed.start) + ' ~ ' + histTmLabel(c.observed.end)) : '—';
        S.hist.note = '수집을 즉시 중단했습니다(' + (errCode || 'error') + ') — 요청 ' + c.requested + '구간 중 성공 ' + c.succeeded + ' · 실패 ' + c.failed + ' · 미시도 ' + c.notAttempted + '구간. 실제 관측 ' + obsText +
          ' (' + fmtInt(rows.length) + '행)은 보존했습니다. ' + (message || '');
        paintHistAll();
        renderHistoryResult();
        return;
      }
      S.hist.rows = [];
      S.hist.note = message;
      S.hist.meta = null;
      S.hist.partial = null;
      paintHistAll();
      renderHistError(message);
    }

    (async function () {
      for (var i = 0; i < plan.chunks.length; i++) {
        if (seq !== S.histSeq || regionId !== S.regionId) return;
        var chunk = plan.chunks[i];
        var oc = outcomes[i];
        var body = null;
        var chunkError = null;
        var chunkRateLimited = false;
        setHistStatus((plan.total > 1 ? chunk.label + ' 조회 중…' : '이력 조회 중…'), true);
        for (var attempt = 0; attempt <= HISTORY_RETRY_MAX; attempt++) {
          if (seq !== S.histSeq || regionId !== S.regionId) return;
          var out;
          oc.attempts++;
          try {
            out = await fetchHistoryChunk(regionId, chunk, ctrl ? ctrl.signal : undefined);
          } catch (e) {
            if (e && e.name === 'AbortError') return;
            chunkError = 'network_error';
            if (attempt < HISTORY_RETRY_MAX) {
              setHistStatus(chunk.label + ' · 연결 재시도 ' + (attempt + 1) + '/' + HISTORY_RETRY_MAX + '…', true);
              await sleepAbortable(attempt === 0 ? 800 : 1800);
              continue;
            }
            out = { status: 0, body: null };
          }
          if (out.body && out.body.ok) { body = out.body; break; }
          if (out.body && out.body.configured === false) {
            oc.error = 'not_configured';
            stopWithPartial(out.body.message || '기상청 API 키가 아직 등록되지 않았습니다.', 'not_configured', chunk.label); return;
          }
          var err = (out.body && out.body.error) || (out.status === 0 ? 'network_error' : ('http_' + out.status));
          chunkError = err;
          /* 영구(인증·형식) 오류 — 재시도·후속 청크 없이 즉시 중단하고 수집분 보존 */
          if (out.status === 401 || out.status === 403 || out.status === 404 || err === 'upstream_auth' || err === 'upstream_forbidden' || err === 'upstream_not_found' || err === 'unexpected_schema') {
            oc.error = err;
            stopWithPartial((out.body && out.body.message) || '기상청 API 인증에 실패했습니다. API허브 활용신청 상태와 KMA_API_KEY 를 확인해 주세요.', err, chunk.label); return;
          }
          /* 요청·설정 오류(bad_request·invalid_*·unknown_* 등 4xx, 429 제외) — 재시도·후속 청크 없이 즉시 중단.
             이미 모은 rows 가 있으면 stopWithPartial 이 지우지 않고 그대로 보존한다. */
          if (out.status === 400 || (out.status >= 400 && out.status < 500 && out.status !== 429) || err === 'bad_request' || err === 'unknown_region' || err === 'unknown_station' || err === 'invalid_range' || err === 'invalid_tm1' || err === 'invalid_tm2' || err === 'range_too_long' || err === 'range_future' || err === 'missing_range' || err === 'station_unavailable') {
            oc.error = err;
            stopWithPartial((out.body && out.body.message) || '조회 기간이 올바르지 않습니다.', err, chunk.label); return;
          }
          /* 한도 오류 — daily_cap_reached·daily_limit 은 즉시 중단하고 수집분 보존.
             확인된 한도(upstream_rate_limit·rate_limited·HTTP 429)는 Retry-After(HTTP 헤더 우선) 만큼
             기다렸다 재시도한다. 일반 503(한도 코드 없음)은 여기서 빠져 0.8s→1.8s 일반 재시도로 간다. */
          var limKind = limitErrorKindOf(out.status, err);
          chunkRateLimited = limKind === 'rate_limit';
          if (limKind === 'daily_quota') {
            oc.error = err;
            stopWithPartial((out.body && out.body.message) || '오늘 이용 한도에 도달했습니다. 내일 다시 이용해 주세요.', err, chunk.label); return;
          }
          /* 서버가 최대 대화형 대기(HISTORY_RETRY_WAIT_MAX_SEC=600초)보다 긴 대기를 요구하면
             600초로 줄여 일찍 재요청하지 않고 즉시 중단 + 그때까지 모은 rows 보존(partial). */
          var rawHintSec = historyRetryRawSecOf(out);
          if (rawHintSec !== null && rawHintSec > HISTORY_RETRY_WAIT_MAX_SEC) {
            oc.error = err;
            stopWithPartial(historyRetryStopMessageOf(rawHintSec), err, chunk.label); return;
          }
          if (limKind === 'rate_limit') {
            var waitSec = historyRetryWaitSecOf(out);
            if (attempt < HISTORY_RETRY_MAX) {
              setHistStatus(chunk.label + ' · 요청 한도 대기 ' + waitSec + '초…', true);
              await sleepAbortable(histRetryWaitMs(waitSec));
              continue;
            }
            break;
          }
          if (attempt < HISTORY_RETRY_MAX) {
            var hintSec = historyRetryHintSecOf(out);
            if (hintSec !== null && hintSec >= 1) {
              setHistStatus(chunk.label + ' · 서버 응답 대기 ' + hintSec + '초 후 재시도 ' + (attempt + 1) + '/' + HISTORY_RETRY_MAX + '…', true);
              await sleepAbortable(histRetryWaitMs(hintSec));
            } else {
              setHistStatus(chunk.label + ' · 재시도 ' + (attempt + 1) + '/' + HISTORY_RETRY_MAX + '…', true);
              await sleepAbortable(attempt === 0 ? 800 : 1800);
            }
            continue;
          }
          break;
        }
        if (seq !== S.histSeq || regionId !== S.regionId) return;
        if (!body) {
          oc.error = chunkError || oc.error || 'upstream_error';
          consecutiveFailures++;
          /* rate_limit 분류(upstream_rate_limit·rate_limited·코드 없는 HTTP 429)가 연속
             HISTORY_RATE_LIMIT_STREAK_MAX(2)개 청크에서 지속되면 남은 청크를 무작정 호출하지 않고
             중단 + 그때까지 모은 rows 보존(partial). 일반 503 등은 세지 않는다. */
          if (chunkRateLimited) {
            consecutiveRateLimits++;
            if (consecutiveRateLimits >= HISTORY_RATE_LIMIT_STREAK_MAX) {
              stopWithPartial('기상청 API허브 호출 한도가 연속으로 걸려 장기 수집을 중단했습니다. 잠시 후 다시 시도하거나 조회 기간을 줄여 다시 조회해 주세요.', chunkError || 'rate_limit', chunk.label);
              return;
            }
          } else {
            consecutiveRateLimits = 0;
          }
          if (consecutiveFailures >= 3 && rows.length === 0) {
            stopWithError('기상청 API에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.', oc.error);
            return;
          }
        } else {
          consecutiveFailures = 0;
          consecutiveRateLimits = 0;
          oc.ok = true;
          oc.error = null;
          addHistoryQuality(quality, body.meta);
          lastMeta = { region: body.region, station: body.station, source: body.meta && body.meta.source, fetchedAtKST: body.meta && body.meta.fetchedAtKST };
          var list = Array.isArray(body.rows) ? body.rows : [];
          for (var k = 0; k < list.length; k++) rows.push(list[k]);
        }
        S.hist.done = i + 1;
        S.hist.rowCount = rows.length;
        paintHistProgress();
        if (i < plan.chunks.length - 1) {
          setHistStatus(body ? '' : '일부 기간을 받지 못했습니다 — 다음 기간을 계속 조회합니다.', false);
          var gapMs = (typeof root.__HKMA_CHUNK_GAP_MS === 'number' && root.__HKMA_CHUNK_GAP_MS >= 0) ? root.__HKMA_CHUNK_GAP_MS : HISTORY_CHUNK_GAP_MS;
          await sleepAbortable(gapMs);
          if (seq !== S.histSeq || regionId !== S.regionId) return;
        }
      }
      if (seq !== S.histSeq || regionId !== S.regionId) return;
      /* 완료 */
      var c = collectionNow();
      /* 관측 행이 하나도 없는데 실패 구간이 있으면 "관측자료 없음"이 아니라 오류로 알린다(실패와 자료 없음 구분). */
      if (rows.length === 0 && c.failed > 0) {
        var f0 = (c.failedDetails && c.failedDetails[0]) || null;
        var failMsg = '과거 이력을 불러오지 못했습니다 — 요청 ' + c.requested + '구간 중 성공 ' + c.succeeded + ' · 실패 ' + c.failed + ' · 미시도 ' + c.notAttempted + '구간' +
          (f0 && f0.error ? ' (오류: ' + f0.error + ')' : '') + '. 잠시 후 다시 시도해 주세요.';
        S.hist.loading = false;
        S.hist.rows = [];
        S.hist.rowCount = 0;
        S.hist.collection = c;
        S.hist.quality = cloneHistoryQuality(quality);
        S.hist.failures = failuresOf(c);
        S.hist.summary = null;
        S.hist.meta = null;
        S.hist.partial = null;
        S.histAbort = null;
        S.hist.note = failMsg;
        setHistStatus('');
        paintHistAll();
        renderHistError(failMsg);
        return;
      }
      var meta = metaWithCoverage(lastMeta);
      S.hist.loading = false;
      S.hist.rows = rows;
      S.hist.rowCount = rows.length;
      S.hist.collection = c;
      S.hist.quality = cloneHistoryQuality(quality);
      S.hist.failures = failuresOf(c);
      S.hist.summary = computeHistorySummary(rows);
      S.hist.meta = meta;
      S.hist.partial = null;
      S.hist.abort = null;
      S.histAbort = null;
      setHistStatus('');
      paintHistAll();
      renderHistoryResult();
    })();
    return true;
  }

  function cancelHistory() {
    var h = S.hist;
    if (!h.loading) return false;
    var done = h.done, total = h.total, unit = h.unit;
    S.histSeq++;
    if (S.histAbort) { try { S.histAbort.abort(); } catch (e) {} }
    if (S.histSleepCancel) S.histSleepCancel();
    S.histAbort = null;
    h.loading = false; h.done = 0; h.total = 0; h.rows = []; h.summary = null; h.meta = null; h.failures = []; h.rowCount = 0; h.page = 0; h.collection = null; h.partial = null; h.quality = null;
    h.note = '과거 이력 수집을 중단했습니다 (' + done + ' / ' + total + unit + ' 수집 후 중단 · 수집한 데이터는 저장하지 않았습니다).';
    setHistStatus('');
    var res = $('kwHistResult'); if (res) res.innerHTML = '';
    paintHistAll();
    return true;
  }

  function histPage(action) {
    var h = S.hist;
    if (!h.rows || !h.rows.length) return;
    var totalPages = Math.max(1, Math.ceil(h.rows.length / HISTORY_PAGE_SIZE));
    var p = h.page || 0;
    if (action === 'prev') p = Math.max(0, p - 1);
    else if (action === 'next') p = Math.min(totalPages - 1, p + 1);
    else if (action === 'first') p = 0;
    else if (action === 'last') p = totalPages - 1;
    h.page = p;
    paintHistoryTable();
  }

  function paintHistoryTable() {
    var wrap = $('kwHistTableWrap');
    if (!wrap) return;
    var h = S.hist;
    var rows = h.rows || [];
    if (!rows.length) { wrap.innerHTML = ''; return; }
    var total = rows.length;
    var totalPages = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
    if (h.page >= totalPages) h.page = totalPages - 1;
    if (h.page < 0) h.page = 0;
    var page = h.page;
    var startIdx = total - 1 - page * HISTORY_PAGE_SIZE;
    var endIdx = Math.max(0, startIdx - HISTORY_PAGE_SIZE + 1);
    var html = '<div class="kw-ht-table" role="table" aria-label="과거 시간 관측자료">' +
      '<div class="kw-ht-row kw-ht-th" role="row">' +
        '<div class="kw-ht-c kw-ht-time" role="columnheader">시각(KST)</div>' +
        '<div class="kw-ht-c" role="columnheader">기온</div>' +
        '<div class="kw-ht-c" role="columnheader">습도</div>' +
        '<div class="kw-ht-c" role="columnheader">풍향</div>' +
        '<div class="kw-ht-c" role="columnheader">풍속</div>' +
        '<div class="kw-ht-c" role="columnheader">풍하방향</div>' +
        '<div class="kw-ht-c" role="columnheader">돌풍</div>' +
        '<div class="kw-ht-c" role="columnheader">강수</div>' +
        '<div class="kw-ht-c" role="columnheader">기압</div>' +
      '</div>';
    for (var i = startIdx; i >= endIdx; i--) {
      var r = rows[i] || {};
      var st = histWindState(r);
      var dirTxt = st === 'ok' ? (histWindLabel(r) + ' ' + Math.round(Number(r.wd)) + '°') : WIND_STATE_LABELS[st];
      var dwTxt = st === 'ok' ? (histDownwindLabel(r) + ' ' + Math.round((Number(r.wd) + 180) % 360) + '°') : WIND_STATE_LABELS[st];
      var gustTxt = validWindSpeed(r.gs) === null ? '—' : (fmtNum(r.gs, 1) + ' m/s');
      html += '<div class="kw-ht-row" role="row">' +
        '<div class="kw-ht-c kw-ht-time" data-label="시각" role="cell"><b>' + esc(histShortTm(r.tm)) + '</b></div>' +
        '<div class="kw-ht-c" data-label="기온" role="cell">' + esc(histVal(r.ta, 1, '°C')) + '</div>' +
        '<div class="kw-ht-c" data-label="습도" role="cell">' + esc(histVal(r.hm, 0, '%')) + '</div>' +
        '<div class="kw-ht-c" data-label="풍향" role="cell">' + esc(dirTxt) + '</div>' +
        '<div class="kw-ht-c" data-label="풍속" role="cell">' + esc(histVal(validWindSpeed(r.ws), 1, ' m/s')) + '</div>' +
        '<div class="kw-ht-c" data-label="풍하방향" role="cell">' + esc(dwTxt) + '</div>' +
        '<div class="kw-ht-c" data-label="돌풍" role="cell">' + esc(gustTxt) + '</div>' +
        '<div class="kw-ht-c" data-label="강수" role="cell">' + esc(histVal(r.rn, 1, ' mm')) + '</div>' +
        '<div class="kw-ht-c" data-label="기압" role="cell">' + esc(histVal(r.pa, 1, '')) + '</div>' +
      '</div>';
    }
    html += '</div>';
    html += '<div class="kw-ht-pager">' +
      '<span class="kw-ht-page-info" id="kwHistPageInfo">전체 ' + fmtInt(total) + '행 · 최신순 · ' + (page + 1) + ' / ' + totalPages + ' 페이지 (쪽당 ' + HISTORY_PAGE_SIZE + '행)</span>' +
      '<span class="kw-ht-pager-btns">' +
        '<button type="button" class="kw-mini" data-kw-hist-page="first"' + (page === 0 ? ' disabled' : '') + '>« 처음</button>' +
        '<button type="button" class="kw-mini" data-kw-hist-page="prev"' + (page === 0 ? ' disabled' : '') + '>‹ 이전</button>' +
        '<button type="button" class="kw-mini" data-kw-hist-page="next"' + (page >= totalPages - 1 ? ' disabled' : '') + '>다음 ›</button>' +
        '<button type="button" class="kw-mini" data-kw-hist-page="last"' + (page >= totalPages - 1 ? ' disabled' : '') + '>마지막 »</button>' +
      '</span>' +
    '</div>';
    wrap.innerHTML = html;
  }

  function renderHistoryResult() {
    var res = $('kwHistResult');
    if (!res) return;
    var h = S.hist;
    var rows = h.rows || [];
    var meta = h.meta || {};
    var region = meta.region || {};
    var station = meta.station || (region.asos ? { stn: region.asos.stn, name: region.asos.name, distanceKm: region.asos.distanceKm, start: region.asos.start } : null);
    var range = meta.range || {};
    var stnLabel = station ? (station.name + '(' + station.stn + ')') : (region.name || '');
    if (!rows.length) {
      res.innerHTML = historyEmptyNoticeHtml(h);
      return;
    }
    var s = h.summary || computeHistorySummary(rows);
    var t = s.temp, hm = s.humidity, w = s.wind, p = s.precip;
    var coll = h.collection || meta.collection || null;
    var planRange = meta.plannedRange || { start: (h.plan && h.plan.startKey) || range.start, end: (h.plan && h.plan.endKey) || range.end, hours: range.hours };

    function metric(title, value, unit, sub) {
      return '<div class="kw-hm">' +
        '<p class="kw-hm-label">' + esc(title) + '</p>' +
        '<p class="kw-hm-val">' + esc(value) + (unit ? '<span class="kw-hm-unit">' + esc(unit) + '</span>' : '') + '</p>' +
        (sub ? '<p class="kw-hm-sub">' + esc(sub) + '</p>' : '') +
      '</div>';
    }
    var stationLine = station
      ? ('가장 가까운 공식 종관관측소: <b>' + esc(station.name + '(' + station.stn + ')') + '</b>' +
          (station.distanceKm !== null && station.distanceKm !== undefined ? ' · 약 ' + esc(fmtNum(station.distanceKm, 1)) + 'km' : '') +
          (station.start ? ' · 관측 시작 ' + esc(station.start) : '') + ' 기준')
      : ('관측소: ' + esc(stnLabel));

    var cards = '';
    cards += metric('조회 기간', histDateLabel8(String(planRange.start || '').slice(0, 8)) + ' ~ ' + histDateLabel8(String(planRange.end || '').slice(0, 8)), '',
      (h.plan ? (h.plan.total > 1 ? h.plan.total + '개월 자동 분할 조회' : '1회 조회') : '') + (planRange.hours ? ' · 계획 ' + fmtInt(planRange.hours) + '시간' : ''));
    if (coll) {
      cards += metric('수집 구간', coll.succeeded + ' / ' + coll.requested, '성공',
        '요청 ' + coll.requested + ' · 시도 ' + coll.attempted + ' · 성공 ' + coll.succeeded + ' · 실패 ' + coll.failed + ' · 미시도 ' + coll.notAttempted + ' · HTTP 요청 ' + coll.requestCount + '회');
      cards += metric('시간 커버리지', coll.coveragePct, '%',
        '실제 관측 ' + fmtInt(coll.observed.hours) + '시간 / 계획 ' + fmtInt(coll.planned.hours) + '시간 · 성공 구간 ' + fmtInt(coll.covered.hours) + '시간(' + coll.coveredPct + '%)');
    }
    cards += metric('총 시간 수', fmtInt(s.count), '시간', '결측 제외 유효 ' + fmtInt(s.validCount) + '건 · 결측 ' + fmtInt(s.missingCount) + '건');
    cards += metric('기온 (평균)', t.avg === null ? '—' : fmtNum(t.avg, 1), '°C',
      '최고 ' + histVal(t.max, 1, '°C') + (t.maxTm ? ' (' + histShortMdHm(t.maxTm) + ')' : '') + ' · 최저 ' + histVal(t.min, 1, '°C') + (t.minTm ? ' (' + histShortMdHm(t.minTm) + ')' : ''));
    cards += metric('상대습도 (평균)', hm.avg === null ? '—' : fmtNum(hm.avg, 1), '%',
      '최소 ' + histVal(hm.min, 0, '%') + ' · 최대 ' + histVal(hm.max, 0, '%'));
    cards += metric('최대 풍속', w.maxSpeed === null ? '—' : fmtNum(w.maxSpeed, 1), 'm/s',
      (w.maxSpeedTm ? histTmLabel(w.maxSpeedTm) : '') + (w.maxSpeed !== null ? ' · ' + fmtNum(windKmh(w.maxSpeed), 1) + ' km/h' : ''));
    cards += metric('최대 돌풍', w.maxGust === null ? '—' : fmtNum(w.maxGust, 1), 'm/s',
      w.maxGustTm ? (histTmLabel(w.maxGustTm) + ' 관측' + (w.maxGustGt ? ' · 돌풍시각 ' + String(w.maxGustGt).slice(0, 2) + ':' + String(w.maxGustGt).slice(2) : '') + (w.maxGustDir ? ' · ' + w.maxGustDir : '')) : '돌풍 기록 없음');
    cards += metric('최다 풍향', w.topDir ? w.topDir.label : '—', '',
      w.topDir ? (w.topDir.pct + '% · ' + fmtInt(w.topDir.count) + '시간 / 유효 풍향 ' + fmtInt(w.okCount) + '시간' + (w.topDir.tie ? ' · ' + w.topDir.tieCount + '개 방향 동률 — 과거 통계만으로 단방향 CA 판단 금지' : '')) : '유효 풍향 없음');
    cards += metric('최다 풍하방향', w.topDownwind ? w.topDownwind.label : '—', '',
      w.topDownwind ? (w.topDownwind.pct + '% · 누출 시 증기 이동 방향' + (w.topDownwind.tie ? ' · 동률 — 단일 방향으로 단정하지 말 것' : '')) : '유효 풍향 없음');
    cards += metric('정온(무풍) 비율', w.calmPct === null ? '—' : fmtNum(w.calmPct, 1), '%',
      fmtInt(w.calmCount) + '시간 / 풍속 유효 ' + fmtInt(w.count) + '시간 · 풍향 관측 불가 ' + fmtInt(w.unknownCount) + '시간');
    cards += metric('강수량', p.observed ? fmtNum(p.totalMm, 1) : '강수 관측 불가', p.observed ? 'mm' : '',
      p.observed
        ? ('일최대 ' + histVal(p.maxDailyMm, 1, ' mm') + (p.maxDailyDate ? ' (' + histDateLabel8(p.maxDailyDate) + ')' : '') + ' · 강수 시간 ' + fmtInt(p.wetHours) + '시간 · 유효 ' + fmtInt(p.count) + '건 / 결측 ' + fmtInt(p.missingCount) + '건')
        : ('모든 행 rn 결측(0mm 아님) — 유효 ' + fmtInt(p.count) + '건 / 결측 ' + fmtInt(p.missingCount) + '건'));

    var dlDisabled = rows.length > HISTORY_EXCEL_MAX_ROWS;
    var html = '<div class="kw-hist-res-head">' +
      '<div class="kw-hist-res-txt">' +
        '<h4 class="kw-hist-res-title">' + esc((region.name || (station ? station.name : '지역'))) + ' 과거 이력 결과</h4>' +
        '<p class="kw-hist-res-station">' + stationLine + '</p>' +
        '<p class="kw-hist-res-period">계획 기간 ' + esc(histTmLabel(planRange.start)) + ' ~ ' + esc(histTmLabel(planRange.end)) + ' · 실제 관측 ' + esc(s.firstTm ? histTmLabel(s.firstTm) : '—') + ' ~ ' + esc(s.lastTm ? histTmLabel(s.lastTm) : '—') + '</p>' +
        (coll ? '<p class="kw-hist-coverage" id="kwHistCoverage">수집 구간: 요청 ' + coll.requested + ' · 시도 ' + coll.attempted + ' · 성공 ' + coll.succeeded + ' · 실패 ' + coll.failed + ' · 미시도 ' + coll.notAttempted +
          ' (HTTP 요청 ' + coll.requestCount + '회) · 시간 커버리지 ' + coll.coveragePct + '% (' + fmtInt(coll.observed.hours) + '시간 / 계획 ' + fmtInt(coll.planned.hours) + '시간)</p>' : '') +
      '</div>' +
      '<div class="kw-dl kw-dl-hist">' +
        '<button type="button" class="kw-btn kw-btn-csv" data-kw-hist-dl="csv">CSV 다운로드 (' + fmtInt(rows.length) + '행)</button>' +
        '<button type="button" class="kw-btn kw-btn-xlsx" data-kw-hist-dl="xlsx"' + (dlDisabled ? ' disabled aria-disabled="true" title="Excel은 한 파일 최대 ' + fmtInt(HISTORY_EXCEL_MAX_ROWS) + '행까지"' : '') + '>Excel (.xlsx)</button>' +
      '</div>' +
    '</div>' +
    '<p class="kw-dl-note" id="kwHistDlNote">' + (dlDisabled
      ? 'Excel(.xlsx)은 한 파일 최대 ' + fmtInt(HISTORY_EXCEL_MAX_ROWS) + '행까지 지원합니다 — 현재 ' + fmtInt(rows.length) + '행은 CSV로 전체를 내려받으세요.'
      : 'CSV는 전체 ' + fmtInt(rows.length) + '행 · Excel(.xlsx)은 요약 시트 + 시간자료 시트로 저장됩니다.') + '</p>';
    if (h.failures && h.failures.length && !h.partial) {
      var fl = h.failures.slice(0, 6).map(function (f) { return f.label + (f.error ? '(' + f.error + ')' : ''); }).join(', ');
      html += '<p class="kw-partial kw-hist-fail">실패 ' + h.failures.length + '구간(' + esc(fl) + (h.failures.length > 6 ? ' 외' : '') + ')은 받지 못했습니다. ' +
        (coll ? ('요청 ' + coll.requested + '구간 중 성공 ' + coll.succeeded + ' · 시도 ' + coll.attempted + ' · 미시도 ' + coll.notAttempted + ' · ') : '') +
        '실제 관측 ' + fmtInt(rows.length) + '시간으로 요약했습니다.</p>';
    }
    if (h.partial) {
      var pFailDetails = (h.collection && Array.isArray(h.collection.failedDetails)) ? h.collection.failedDetails : [];
      var pFailed = pFailDetails.length ? (' · 실패 구간: ' + pFailDetails.map(function (f) { return f.label + (f.error ? '(' + f.error + ')' : ''); }).join(', ')) : '';
      html += '<p class="kw-partial kw-hist-fail"><b>수집 중단</b> — ' + esc(h.partial.message || '영구 오류로 수집을 중단했습니다.') +
        (h.partial.reason ? ' (사유: ' + esc(h.partial.reason) + ')' : '') +
        ' · 요청 ' + fmtInt(h.partial.requested) + '구간 중 성공 ' + fmtInt(h.partial.succeeded) + ' · 실패 ' + fmtInt(h.partial.failed) + ' · 미시도 ' + fmtInt(h.partial.notAttempted) + '구간' + esc(pFailed) +
        ' · 실제 관측 ' + esc(s.firstTm ? histTmLabel(s.firstTm) : '—') + ' ~ ' + esc(s.lastTm ? histTmLabel(s.lastTm) : '—') + ' (' + fmtInt(rows.length) + '행)까지 보존했습니다.</p>';
    }
    var hq = h.quality || (meta && meta.quality) || null;
    if (historyQualityIssueCount(hq) > 0) {
      html += '<p class="kw-hist-quality" id="kwHistQuality"><b>자료 품질</b> — 수집 ' + fmtInt(hq.chunks || 0) + '구간 원시 ' + fmtInt(hq.rawCount || 0) + '행 중 ' + esc(historyQualityText(hq)) +
        '. 제외·정리한 행을 뺀 나머지로 요약·표·CSV·Excel을 만들었습니다.</p>';
    }
    html += '<div class="kw-hist-summary">' + cards + '</div>';
    html += '<div class="kw-hist-table-head"><h5>시간 관측자료 미리보기</h5><span>최신순 · 쪽당 ' + HISTORY_PAGE_SIZE + '행 · 전체 ' + fmtInt(rows.length) + '행</span></div>' +
      '<div id="kwHistTableWrap"></div>' +
      '<p class="kw-foot">출처: ' + esc(meta.source || '기상청 API허브 · ASOS 시간자료') + ' · 관측소 ' + esc(stnLabel) + ' · 가장 가까운 공식 종관관측소 기준(지역 대표 좌표와의 직선거리). 기상청 공공데이터 참고용이며 실제 대피·방재 판단은 관할 기상청 특보·지자체 지시와 현장 확인을 기준으로 하세요.</p>';
    res.innerHTML = html;
    paintHistoryTable();
  }

  function downloadHistory(kind) {
    var h = S.hist;
    var note = $('kwHistDlNote');
    if (!h || h.loading || !h.rows || !h.rows.length) return false;
    if (S.regionId && h.meta && h.meta.region && h.meta.region.id && String(h.meta.region.id) !== String(S.regionId)) {
      if (note) note.textContent = '현재 선택한 지역의 이력이 아니어서 내려받을 수 없습니다.';
      return false;
    }
    var meta = h.meta || {};
    var station = meta.station || {};
    var region = meta.region || {};
    var range = meta.range || {};
    var planned = meta.plannedRange || {};
    var coll = h.collection || meta.collection || null;
    var opts = {
      stationLabel: station.stn ? (station.name + '(' + station.stn + ')') : (region.name || ''),
      stationNote: station.distanceKm !== null && station.distanceKm !== undefined ? ('가장 가까운 공식 ASOS 관측소 · 약 ' + fmtNum(station.distanceKm, 1) + 'km' + (station.start ? ' · 관측 시작 ' + station.start : '')) : '',
      startLabel: range.startLabel || histTmLabel(range.start),
      endLabel: range.endLabel || histTmLabel(range.end),
      periodNote: range.hours ? '성공 구간 ' + fmtInt(range.hours) + '시간' : '',
      summary: h.summary,
      collection: coll,
      partial: h.partial || null,
      quality: h.quality || meta.quality || null,
      plannedStartLabel: planned.start ? keyToLabel(planned.start) : '',
      plannedEndLabel: planned.end ? keyToLabel(planned.end) : ''
    };
    try {
      if (kind === 'xlsx') {
        if (h.rows.length > HISTORY_EXCEL_MAX_ROWS) {
          if (note) note.textContent = 'Excel(.xlsx)은 한 파일 최대 ' + fmtInt(HISTORY_EXCEL_MAX_ROWS) + '행까지 지원합니다(현재 ' + fmtInt(h.rows.length) + '행). 전체는 CSV로 내려받으세요.';
          return false;
        }
        var sheets = buildHistoryXlsxSheets(h.rows, h.summary, opts);
        if (!sheets) return false;
        var bytes = xlsxLib().buildWorkbook(sheets);
        var name = historyFilenameOf(meta, 'xlsx');
        triggerDownload(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name);
        if (note) note.textContent = '내려받음: ' + name + ' (' + fmtInt(h.rows.length) + '행 · 요약 + 시간자료 시트 · 관측소 ' + opts.stationLabel + ')';
        return true;
      }
      var parts = historyCsvParts(h.rows, opts);
      var cname = historyFilenameOf(meta, 'csv');
      triggerDownload(new Blob(parts, { type: 'text/csv;charset=utf-8' }), cname);
      if (note) note.textContent = '내려받음: ' + cname + ' (UTF-8 BOM · 전체 ' + fmtInt(h.rows.length) + '행 · 요약·수집 메타 포함 · 관측소 ' + opts.stationLabel + ')';
      return true;
    } catch (e) {
      if (note) note.textContent = '다운로드 파일을 만들지 못했습니다: ' + String((e && e.message) || e);
      return false;
    }
  }

  api.boot = boot;
  api.showSub = showSub;
  api.selectRegion = selectRegion;
  api.loadWeather = loadWeather;
  api.download = download;
  api.setPeriod = setPeriod;
  api.applyCustomRange = applyCustomRange;
  api.setMode = setMode;
  api.runSearch = runSearch;
  api.applyFieldPreset = applyFieldPreset;
  api.runHistory = runHistory;
  api.cancelHistory = cancelHistory;
  api.downloadHistory = downloadHistory;
  api.getHistoryState = function () {
    return {
      loading: S.hist.loading, done: S.hist.done, total: S.hist.total, unit: S.hist.unit, preset: S.hist.preset,
      rowsCount: (S.hist.rows && S.hist.rows.length) || 0, page: S.hist.page, note: S.hist.note,
      hasSummary: !!S.hist.summary, failures: S.hist.failures ? S.hist.failures.length : 0,
      failureList: (S.hist.failures || []).map(function (f) { return { label: f.label, error: f.error || null, attempts: f.attempts || 0 }; }),
      partial: S.hist.partial || null,
      collection: S.hist.collection || null,
      quality: S.hist.quality || null,
      meta: S.hist.meta ? { regionId: S.hist.meta.region && S.hist.meta.region.id, station: S.hist.meta.station && S.hist.meta.station.stn, range: S.hist.meta.range, plannedRange: S.hist.meta.plannedRange || null, observed: S.hist.meta.observed || null, quality: S.hist.meta.quality || null } : null
    };
  };
  api.getFreshTimerState = function () { return { active: !!S.freshTimer, intervalMs: S.freshTickMs || null }; };
  api.refreshFreshnessNow = function (nowMs) { return updateFreshnessDisplay(nowMs); };
  api.getHistorySummary = function () { return S.hist.summary; };
  api.buildCsv = buildCsv;
  api.buildXlsxSheets = buildXlsxSheets;
  api.getState = function () {
    return {
      booted: S.booted, regionId: S.regionId, sido: S.sido, loading: S.loading, pendingRegion: S.pendingRegion, sub: S.sub,
      mode: S.mode, hasData: !!S.data, dataRegionId: regionIdOfData(S.data), regions: S.regions.length, period: S.period, fields: S.fields.slice(), range: S.range,
      hist: { loading: S.hist.loading, done: S.hist.done, total: S.hist.total, unit: S.hist.unit, preset: S.hist.preset,
        hasRows: !!(S.hist.rows && S.hist.rows.length), rowsCount: (S.hist.rows && S.hist.rows.length) || 0, page: S.hist.page }
    };
  };

  /* 스크립트는 본문 끝에서 불러오므로 하위 탭 버튼·메뉴 링크에 바로 리스너를 붙인다 */
  bindSubTabs();
  return api;
});
