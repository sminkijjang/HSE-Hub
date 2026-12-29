/* ============================================================
   HSE-Hub — 실무도구: 기상청 실시간 기상정보 (화학사고 CA 비상대응)
   ------------------------------------------------------------
   · 현장 실무 > 실무 도구 > 계산기(calc) 패널의 하위 탭 「기상청 기상정보」.
   · api/kma-weather.js(서버)에서 기상청 초단기실황·초단기예보·단기예보를
     받아 지역별로 기온·습도·풍향·풍속·풍하방향·강수·체감온도를 표시한다.
   · 도시별 상세지역 2단 선택(1차 시·도 → 2차 시·군·구·일반구·주요 산단) + 통합 검색.
   · 기한 설정(6시간·24시간·48시간·전체(최대 3일)·직접 지정)으로 선택한 기한 내
     예보만 표·CSV·Excel에 반영한다.
   · 필요 데이터 항목 선택(기온·체감온도·상대습도·풍속·풍향·풍하방향·강수·하늘상태) —
     선택 해제한 항목은 화면 예보 표와 CSV/Excel 열에서 제외된다.
   · 조회 결과(실황 + 시간별 예보)를 CSV(UTF-8 BOM) · Excel(.xlsx) 로
     브라우저에서 바로 내려받는다(외부 라이브러리 0 · 0원).
   · 실황·예보 기준시각과 경과 시간(3시간 이상 경과 시 주의), 데이터 출처
     (기상청 초단기실황·초단기예보·단기예보), CA 참고 불확실성을 카드·예보 표 상단·
     CSV/Excel에 함께 표시한다. 수치는 toStrictFiniteNumber로만 해석하고 풍속은
     0~100 m/s 물리 유효 범위만 인정한다(초과 시 「관측 불가」).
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
  /* CA 비상대응 참고 문구 — 정온/관측 불가일 때 풍하 방향을 단정하지 않는다. */
  function caWindOf(c) {
    c = c || {};
    var st = windStateOf(c);
    if (st === 'calm') {
      return '현재 풍속 ' + fmtNum(validWindSpeed(c.windSpeedMs), 1) + ' m/s로 정온(무풍) 상태입니다. 바람이 사실상 없어 풍향·풍하 방향을 특정할 수 없습니다. 국지 기류·지형·건물 영향으로 방향이 바뀔 수 있으므로 현장 풍향계·연기 흐름으로 직접 확인하세요.';
    }
    if (st === 'unknown') {
      return '풍향·풍속 자료가 결측이거나 정상 범위(풍향 0~360°, 풍속 0~100 m/s)를 벗어난 이상치여서 풍향·풍하 방향을 판단할 수 없습니다. 방향을 추정하지 말고 현장 풍향계·연기 흐름으로 직접 확인하세요.';
    }
    var fromKo = String(c.windDirLabel).replace(/풍$/, '');
    var toKo = String(c.downwindDirLabel).replace(/쪽$/, '');
    return '현재 바람은 ' + c.windDirLabel + '(' + Math.round(c.windDirDeg) + '°)으로 ' + fromKo + '에서 ' + toKo +
      ' 방향으로 붑니다. 풍하 방향은 ' + c.downwindDirLabel + '(' + Math.round(c.downwindDeg) + '°, ' + (c.downwindDir16En || '') + ')입니다.';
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
    var v = Math.max(0, Math.round(Number(min)));
    if (v < 60) return v + '분';
    var h = Math.floor(v / 60), r = v % 60;
    return r ? h + '시간 ' + r + '분' : h + '시간';
  }
  function freshEntryOf(kind, src, nowMs) {
    var date = src && src.date ? String(src.date) : '', time = src && src.time ? String(src.time) : '';
    var label = (src && src.label) ? String(src.label) : kstLabelOf(date, time);
    var ageMin = null;
    if (src && src.ageMin !== undefined && src.ageMin !== null && src.ageMin !== '' && isFinite(toStrictFiniteNumber(src.ageMin))) {
      ageMin = Number(src.ageMin);
    } else if (date && time) {
      ageMin = ageMinutesOf(date, time, nowMs);
    }
    var explicit = src && (src.status === 'fresh' || src.status === 'stale' || src.status === 'unknown') ? src.status : null;
    var status = explicit;
    if (!status) {
      if (src && typeof src.stale === 'boolean') status = src.stale ? 'stale' : (ageMin === null ? 'unknown' : 'fresh');
      else status = ageMin === null ? 'unknown' : (ageMin >= STALE_THRESHOLD_MIN ? 'stale' : 'fresh');
    }
    if (status === 'fresh' && ageMin === null) status = 'unknown';
    return {
      kind: kind,
      date: date, time: time, label: label,
      ageMin: ageMin, ageText: formatAgeMinutes(ageMin),
      status: status, stale: status === 'stale',
      thresholdMin: STALE_THRESHOLD_MIN,
      source: (src && src.source) ? String(src.source) : (DATA_SOURCES[kind] || '')
    };
  }
  /* 응답의 freshness(서버 계산)를 우선 쓰고, 없으면 observedAt·baseTimes 와 (fetchedAt 또는 nowMs)로 계산한다. */
  function freshnessOf(data, nowMs, fetchedAtMs) {
    var d = data || {};
    var f = (d.freshness && typeof d.freshness === 'object') ? d.freshness : null;
    var base = (d.baseTimes && typeof d.baseTimes === 'object') ? d.baseTimes : {};
    var obs = (d.observedAt && typeof d.observedAt === 'object') ? d.observedAt : {};
    var now = (nowMs === undefined || nowMs === null || nowMs === '' || !isFinite(toStrictFiniteNumber(nowMs))) ? Date.now() : Number(nowMs);
    var observedSrc = (f && f.observed) ? f.observed : obs;
    var ultraSrc = (f && f.ultra) ? f.ultra : base.ufcst;
    var villageSrc = (f && f.village) ? f.village : base.vfcst;
    var observed = freshEntryOf('ncst', observedSrc, now);
    var ultra = freshEntryOf('ufcst', ultraSrc, now);
    var village = freshEntryOf('vfcst', villageSrc, now);
    var message = '';
    if (observed.stale) {
      message = (f && f.message) ? String(f.message) : ('실황 관측시각이 ' + Math.round(STALE_THRESHOLD_MIN / 60) + '시간 이상 경과했습니다(경과 ' + observed.ageText + '). 현재 현장 상태와 다를 수 있으므로 새로고침하거나 현장 풍향계로 확인하세요.');
    } else if (observed.status === 'unknown') {
      message = (f && f.message) ? String(f.message) : '실황 관측시각을 확인할 수 없습니다. 현재 현장 상태를 현장 풍향계로 직접 확인하세요.';
    }
    var fw = [];
    if (ultra.stale) fw.push('초단기예보 발표시각이 ' + Math.round(STALE_THRESHOLD_MIN / 60) + '시간 이상 경과했거나 확인할 수 없습니다(' + (ultra.label || '발표시각 미상') + ').');
    if (village.stale) fw.push('단기예보 발표시각이 ' + Math.round(STALE_THRESHOLD_MIN / 60) + '시간 이상 경과했거나 확인할 수 없습니다(' + (village.label || '발표시각 미상') + ').');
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
  function freshBadgeOf(e) {
    if (!e || e.status === 'unknown') return '기준시각 미상';
    return e.stale ? '주의(3시간 이상 경과)' : '최신';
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
    var ageCell = function (e) { return (e && e.ageMin !== null && e.ageMin !== undefined && isFinite(e.ageMin)) ? e.ageMin : ''; };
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
    VAR_COLUMNS: VAR_COLUMNS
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
    regionsError: null,
    sido: '', period: 'all', range: { start: '', end: '' },
    fields: ALL_FIELDS.slice()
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
            '<input id="kwSearch" class="kw-search" type="text" placeholder="지역·산단 검색 (예: 여수, 대산, 강서구)" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-form-type="other" aria-label="지역 검색">' +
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
        '<div class="kw-filters">' +
          '<div class="kw-filter kw-filter-period">' +
            '<div class="kw-filter-head">' +
              '<span class="kw-filter-t" id="kwPeriodLabel">기한 설정 (예보 기간)</span>' +
              '<span class="kw-filter-note" id="kwPeriodNote"></span>' +
            '</div>' +
            '<div class="kw-seg" role="group" aria-labelledby="kwPeriodLabel">' + periodBtns + '</div>' +
            '<div class="kw-range" id="kwRangeBox" hidden>' +
              '<label class="kw-range-f" for="kwRangeStart"><span>시작 시각</span>' +
                '<input type="datetime-local" id="kwRangeStart" class="kw-dt" step="3600" aria-label="기한 시작 시각"></label>' +
              '<span class="kw-range-sep" aria-hidden="true">~</span>' +
              '<label class="kw-range-f" for="kwRangeEnd"><span>종료 시각</span>' +
                '<input type="datetime-local" id="kwRangeEnd" class="kw-dt" step="3600" aria-label="기한 종료 시각"></label>' +
            '</div>' +
            '<p class="kw-hint">현재 연결된 기상청 예특보 API는 실시간~최대 3일(단기예보) 예보만 제공합니다. 과거 날짜·기간의 이력 자료는 별도 관측 API가 필요해 지원하지 않습니다.</p>' +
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
      '</div>';

    fillSido();
    fillRegionSelect();
    renderQuick();
    renderFieldChecks();
    paintPeriod();
    paintFieldNote();

    var search = $('kwSearch');
    if (search) search.addEventListener('input', function () { S.q = this.value; fillRegionSelect(); });
    var selSido = $('kwSido');
    if (selSido) selSido.addEventListener('change', function () { onSidoChange(this.value); });
    var sel = $('kwRegion');
    if (sel) sel.addEventListener('change', function () { if (this.value) selectFromDetail(this.value); });
    var refresh = $('kwRefresh');
    if (refresh) refresh.addEventListener('click', function () { loadWeather(true); });
    var rangeBox = $('kwRangeBox');
    if (rangeBox) {
      rangeBox.addEventListener('change', function (e) {
        if (e.target && (e.target.id === 'kwRangeStart' || e.target.id === 'kwRangeEnd')) onRangeInput();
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
      var chip = t.closest('[data-kw-region]');
      if (chip) { selectRegion(chip.getAttribute('data-kw-region'), true); return; }
      var dl = t.closest('[data-kw-dl]');
      if (dl) { download(dl.getAttribute('data-kw-dl')); return; }
      var per = t.closest('[data-kw-period]');
      if (per) { setPeriod(per.getAttribute('data-kw-period')); return; }
      var pf = t.closest('[data-kw-fields]');
      if (pf) { applyFieldPreset(pf.getAttribute('data-kw-fields')); return; }
      if (t.closest('[data-kw-retry]')) { loadWeather(true); }
    });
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
    loadWeather(false);
    return true;
  }

  /* ----- 기한 설정 ----- */
  function periodOpts() {
    return { period: S.period, start: S.range.start, end: S.range.end };
  }

  function setPeriod(p) {
    if (!PERIOD_NOTES[p]) p = 'all';
    S.period = p;
    if (p === 'custom') {
      var b = forecastBounds(S.data);
      if (b.firstKey) {
        var baseKey = baseKeyOf(S.data) || b.firstKey;
        var sk = toCompactKey(S.range.start) || b.firstKey;
        if (sk < b.firstKey) sk = b.firstKey;
        var defEnd = addHoursKey(baseKey, 24);
        if (defEnd > b.lastKey) defEnd = b.lastKey;
        if (defEnd < b.firstKey) defEnd = b.lastKey;
        var ek = toCompactKey(S.range.end) || defEnd;
        if (ek > b.lastKey) ek = b.lastKey;
        if (ek < b.firstKey) ek = b.lastKey;
        S.range = { start: keyToInput(sk), end: keyToInput(ek) };
      }
    } else {
      storeSet('hsehub.kma.period', p);
    }
    paintPeriod();
    if (S.data) renderResult();
  }

  function onRangeInput() {
    var a = $('kwRangeStart'), b = $('kwRangeEnd');
    S.period = 'custom';
    S.range = { start: (a && a.value) || '', end: (b && b.value) || '' };
    paintPeriod();
    if (S.data) renderResult();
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
    var startEl = $('kwRangeStart'), endEl = $('kwRangeEnd');
    if (box) box.hidden = S.period !== 'custom';
    if (startEl && endEl) {
      if (bounds.firstKey) startEl.min = keyToInput(bounds.firstKey);
      if (bounds.lastKey) { startEl.max = keyToInput(bounds.lastKey); endEl.max = keyToInput(bounds.lastKey); }
      if (bounds.firstKey) endEl.min = keyToInput(bounds.firstKey);
      if (S.period === 'custom') {
        if (S.range.start) startEl.value = S.range.start;
        if (S.range.end) endEl.value = S.range.end;
      }
    }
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
    var fObs = fr.observed, fUl = fr.ultra, fVil = fr.village;
    var freshWarnText = [fr.warning].concat(fr.forecastWarnings).filter(Boolean).join(' ');
    html += '<div class="kw-fresh' + (fr.stale ? ' is-stale' : '') + '" role="note" aria-label="관측·예보 기준시각 및 신선도">' +
      '<p class="kw-fresh-line kw-fresh-obs"><b>실황 관측</b> ' + esc(fObs.label || '—') + ' · 경과 ' + esc(fObs.ageText) + ' · 신선도: ' + esc(freshBadgeOf(fObs)) + ' · 출처: ' + esc(fObs.source) + '</p>' +
      '<p class="kw-fresh-line kw-fresh-fc"><b>예보 발표</b> 초단기예보 ' + esc(fUl.label || '—') + ' · 단기예보 ' + esc(fVil.label || '—') + ' · 출처: ' + esc(DATA_SOURCES.ufcst) + ' · ' + esc(DATA_SOURCES.vfcst) + '</p>' +
      (freshWarnText ? '<p class="kw-fresh-line kw-fresh-warn"><b>신선도 주의</b> ' + esc(freshWarnText) + '</p>' : '') +
      '<p class="kw-fresh-line kw-fresh-unc"><b>불확실성</b> ' + esc(fr.uncertainty) + '</p>' +
    '</div>';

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
    if (has('precip')) mHtml += metricHtml('kw-m-rain', '강수', c.precipType || '없음', '', '1시간 강수량 ' + (c.precipAmount1hText || '—'));
    if (mHtml) html += '<div class="kw-metrics">' + mHtml + '</div>';

    /* CA 비상대응 참고 — 풍향·풍하·대기 조건·체감온도 근거 (정온·관측 불가는 방향을 단정하지 않는다) */
    var caWind = caWindOf(c);
    var caGeneric = windSt === 'ok'
      ? ' 누출 시 가스·증기는 주로 풍하 방향으로 이동하므로 대피·접근 통제와 주민 안내는 풍하 방향과 풍상(바람을 맞는 쪽) 방향을 구분해 판단하세요. 실제 확산은 지형·건물·풍속 변화와 물질 특성(증기밀도)에 따라 달라집니다.'
      : ' 풍향·풍하 방향을 특정할 수 없는 상태이므로 방향을 추정하지 말고, 대피·접근 통제는 관할 기상청 특보·지자체 지시와 현장 확인(풍향계·연기 흐름·가스감지기)을 기준으로 판단하세요. 실제 확산은 지형·건물·풍속 변화와 물질 특성(증기밀도)에 따라 달라집니다.';
    var windNoteLine = (c.windNote && windSt !== 'ok')
      ? '<p class="kw-ca-line kw-ca-warn"><b>풍향·풍속 상태</b> ' + esc(c.windNote) + '</p>'
      : '';
    html += '<div class="kw-ca">' +
      '<p class="kw-ca-title">화학사고(CA) 비상대응 참고</p>' +
      '<p class="kw-ca-line"><b>풍향·풍하</b> ' + esc(caWind) + esc(caGeneric) + '</p>' +
      windNoteLine +
      '<p class="kw-ca-line"><b>대기 조건</b> 기온 ' + esc(fmtNum(c.tempC, 1)) + '°C · 습도 ' + esc(fmtNum(c.humidityPct, 0)) + '% · 풍속 ' +
        esc(fmtNum(c.windSpeedMs, 1)) + ' m/s(' + esc(fmtNum(windKmh(c.windSpeedMs), 1)) + ' km/h) · 강수 ' +
        esc(c.precipType || '없음') + '(' + esc(c.precipAmount1hText || '—') + ')</p>' +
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
    var fcFreshText = [fr.forecastWarnings.join(' ')].filter(Boolean).join(' ');
    html += '<div class="kw-forecast">' +
      '<div class="kw-fc-head"><h4>향후 시간별 예보</h4><span>' + esc(rangeText) + ' · 기한 내 ' + fc.length + '건 / 전체 ' + fcAll.length + '건 · 초단기예보(매시간) + 단기예보(3시간 간격)</span></div>' +
      '<p class="kw-fc-fresh' + (fr.forecastStale ? ' is-stale' : '') + '"><b>예보 발표시각</b> 초단기예보 ' + esc(fUl.label || '—') + ' · 단기예보 ' + esc(fVil.label || '—') + ' · 출처: ' + esc(DATA_SOURCES.ufcst) + ' · ' + esc(DATA_SOURCES.vfcst) + (fcFreshText ? ' · <span class="kw-fresh-warn-inline">' + esc(fcFreshText) + '</span>' : '') + '</p>';
    if (!fc.length) {
      var emptyMsg = '선택한 기한 내 예보가 없습니다.';
      var sk = toCompactKey(S.range.start), ek = toCompactKey(S.range.end);
      if (S.period === 'custom' && sk && ek && sk > ek) emptyMsg = '시작 시각이 종료 시각보다 늦습니다. 기한을 다시 지정해 주세요.';
      else if (S.period === 'custom') emptyMsg = '선택한 기한 내 예보가 없습니다. 현재 연결된 API는 실시간~최대 3일 예보만 제공하며 과거 이력은 지원하지 않습니다.';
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

  api.boot = boot;
  api.showSub = showSub;
  api.selectRegion = selectRegion;
  api.loadWeather = loadWeather;
  api.download = download;
  api.setPeriod = setPeriod;
  api.applyFieldPreset = applyFieldPreset;
  api.buildCsv = buildCsv;
  api.buildXlsxSheets = buildXlsxSheets;
  api.getState = function () {
    return {
      booted: S.booted, regionId: S.regionId, sido: S.sido, loading: S.loading, pendingRegion: S.pendingRegion, sub: S.sub,
      hasData: !!S.data, dataRegionId: regionIdOfData(S.data), regions: S.regions.length, period: S.period, fields: S.fields.slice(), range: S.range
    };
  };

  /* 스크립트는 본문 끝에서 불러오므로 하위 탭 버튼·메뉴 링크에 바로 리스너를 붙인다 */
  bindSubTabs();
  return api;
});
