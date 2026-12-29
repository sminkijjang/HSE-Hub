/* ============================================================
   HSE-Hub — 실무도구: 기상청 실시간 기상정보 (화학사고 CA 비상대응)
   ------------------------------------------------------------
   · 현장 실무 > 실무 도구 > 계산기(calc) 패널의 하위 탭 「기상청 기상정보」.
   · api/kma-weather.js(서버)에서 기상청 초단기실황·초단기예보·단기예보를
     받아 지역별로 기온·습도·풍향·풍속·풍하방향·강수·체감온도를 표시한다.
   · 조회 결과(실황 + 시간별 예보)를 CSV(UTF-8 BOM) · Excel(.xlsx) 로
     브라우저에서 바로 내려받는다(외부 라이브러리 0 · 0원).
   · 브라우저에서는 window.HKMA, Node(단위 테스트)에서는 module.exports.
   ============================================================ */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HKMA = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  /* ------------------------------ 순수 함수(내려받기·검색) ------------------------------ */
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

  var TABLE_HEADER = [
    '구분', '지역', '시도', '격자nx', '격자ny', '실황발표시각(KST)', '예보시각(KST)',
    '기온(°C)', '체감온도(°C)', '체감온도적용', '상대습도(%)',
    '풍향(도)', '풍향(16방위)', '풍향(영문)', '풍하방향(도)', '풍하방향(16방위)',
    '풍속(m/s)', '강수형태', '강수량(mm)', '강수확률(%)', '하늘상태', '자료종류'
  ];

  /* 실황 1행 + 예보 행들을 하나의 표(배열)로 만든다 — CSV·Excel 공통 */
  function buildTableRows(data) {
    if (!data || !data.ok || !data.region || !data.current) return [TABLE_HEADER.slice()];
    var r = data.region, c = data.current;
    var obs = (data.observedAt && data.observedAt.label) || '';
    var rows = [TABLE_HEADER.slice()];
    rows.push([
      '실황', r.name || '', r.sido || '', numOrBlank(r.nx), numOrBlank(r.ny), obs, obs,
      numOrBlank(c.tempC), numOrBlank(c.feelsLikeC), c.feelsLikeApplied ? '적용' : '미적용(기온)',
      numOrBlank(c.humidityPct), numOrBlank(c.windDirDeg), c.windDirLabel || '', c.windDir16En || '',
      numOrBlank(c.downwindDeg), c.downwindDirLabel || '', numOrBlank(c.windSpeedMs),
      c.precipType || '', c.precipAmount1hText || '', '', '', '초단기실황'
    ]);
    var list = Array.isArray(data.forecast) ? data.forecast : [];
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      rows.push([
        '예보', r.name || '', r.sido || '', numOrBlank(r.nx), numOrBlank(r.ny), obs, f.timeLabel || '',
        numOrBlank(f.tempC), numOrBlank(f.feelsLikeC), f.feelsLikeApplied ? '적용' : '미적용(기온)',
        numOrBlank(f.humidityPct), numOrBlank(f.windDirDeg), f.windDirLabel || '', f.windDir16En || '',
        numOrBlank(f.downwindDeg), f.downwindDirLabel || '', numOrBlank(f.windSpeedMs),
        f.precipType || '', f.precipAmount || '', numOrBlank(f.precipProbPct), f.sky || '',
        f.source === 'ultra' ? '초단기예보' : (f.source === 'village' ? '단기예보' : '')
      ]);
    }
    return rows;
  }

  /* CSV — UTF-8 BOM(엑셀에서 한글 깨짐 방지) + CRLF */
  function buildCsv(data) {
    var rows = buildTableRows(data);
    var lines = rows.map(function (row) { return row.map(csvCell).join(','); });
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  /* Excel(.xlsx) 시트 정의 — 실황·예보 + 일별 최고·최저 */
  function buildXlsxSheets(data) {
    var rows = buildTableRows(data);
    var sheets = [{
      name: '실황·예보',
      cols: [7, 16, 14, 8, 8, 22, 22, 10, 11, 12, 10, 9, 11, 9, 11, 12, 10, 12, 12, 11, 10, 11],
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
    buildTableRows: buildTableRows,
    buildCsv: buildCsv,
    buildXlsxSheets: buildXlsxSheets,
    filenameOf: filenameOf,
    filterRegions: filterRegions,
    windKmh: windKmh,
    TABLE_HEADER: TABLE_HEADER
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

  var S = {
    booted: false, regions: [], quick: [], byId: {}, regionId: '',
    q: '', data: null, loading: false, reqSeq: 0, sub: null, subBound: false,
    regionsError: null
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

  /* ----- 부트 ----- */
  function boot() {
    bindSubTabs();
    if (S.booted) {
      if (S.sub === 'weather' && !S.data && !S.loading) loadWeather(false);
      return;
    }
    S.booted = true;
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
    app.innerHTML =
      '<div class="kw-card">' +
        '<div class="kw-head">' +
          '<div class="kw-head-txt">' +
            '<p class="kw-kicker">현장 실무 · 기상청 API허브 실시간 조회</p>' +
            '<h2 class="kw-title">실시간 기상정보 <span class="kw-title-sub">화학사고(CA) 비상대응</span></h2>' +
            '<p class="kw-sub">지역을 고르면 기상청 초단기실황·초단기예보·단기예보를 불러와 기온·습도·풍향·풍속·풍하방향·강수·체감온도를 보여 줍니다. 조회 결과는 CSV·Excel로 내려받을 수 있습니다.</p>' +
          '</div>' +
          '<span class="kw-badge">기상청 API허브 · 무료</span>' +
        '</div>' +
        '<div class="kw-controls">' +
          '<div class="kw-field kw-field-search">' +
            '<label class="kw-label" for="kwSearch">지역 검색</label>' +
            '<input id="kwSearch" class="kw-search" type="text" placeholder="지역·산단 검색 (예: 여수, 대산, 울산)" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-form-type="other" aria-label="지역 검색">' +
          '</div>' +
          '<div class="kw-field kw-field-select">' +
            '<label class="kw-label" for="kwRegion">지역 선택 (시·도 · 시·군·구 · 주요 산단)</label>' +
            '<select id="kwRegion" class="kw-select" aria-label="지역 선택"></select>' +
          '</div>' +
          '<button type="button" id="kwRefresh" class="kw-btn kw-btn-refresh" aria-label="기상정보 새로고침">' +
            '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 11a8 8 0 10-2.3 5.7M20 5v6h-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
            '<span>새로고침</span>' +
          '</button>' +
        '</div>' +
        '<div id="kwQuick" class="kw-quick" role="group" aria-label="주요 지역 빠른 선택"></div>' +
        '<p id="kwStatus" class="kw-status" role="status" aria-live="polite"></p>' +
        '<div id="kwResult" class="kw-result"></div>' +
      '</div>';

    fillSelect('');
    renderQuick();

    var search = $('kwSearch');
    if (search) search.addEventListener('input', function () { S.q = this.value; fillSelect(S.q); });
    var sel = $('kwRegion');
    if (sel) sel.addEventListener('change', function () { if (this.value) selectRegion(this.value, true); });
    var refresh = $('kwRefresh');
    if (refresh) refresh.addEventListener('click', function () { loadWeather(true); });
    app.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var chip = t.closest('[data-kw-region]');
      if (chip) { selectRegion(chip.getAttribute('data-kw-region'), true); return; }
      var dl = t.closest('[data-kw-dl]');
      if (dl) { download(dl.getAttribute('data-kw-dl')); return; }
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

  function fillSelect(q) {
    var sel = $('kwRegion');
    if (!sel) return;
    var list = filterRegions(S.regions, q);
    var html = '';
    var hasCurrent = false;
    var curSido = null;
    list.forEach(function (r) {
      if (r.id === S.regionId) hasCurrent = true;
      if (r.sido !== curSido) {
        if (curSido !== null) html += '</optgroup>';
        html += '<optgroup label="' + esc(r.sido || '기타') + '">';
        curSido = r.sido;
      }
      html += '<option value="' + esc(r.id) + '"' + (r.id === S.regionId ? ' selected' : '') + '>' + esc(r.name) + '</option>';
    });
    if (curSido !== null) html += '</optgroup>';
    if (!list.length) {
      html = '<option value="">검색 결과가 없습니다</option>';
    } else if (!hasCurrent) {
      html = '<option value="" selected disabled>지역을 고르세요 (' + list.length + '곳)</option>' + html;
    }
    sel.innerHTML = html;
    if (hasCurrent) sel.value = S.regionId;
  }

  function selectRegion(id, refetch) {
    if (!S.byId[id]) return;
    S.regionId = id;
    storeSet('hsehub.kma.region', id);
    var sel = $('kwRegion');
    if (sel) {
      /* 검색 필터 때문에 현재 지역이 목록에 없으면 필터를 비우고 다시 채운다 */
      var has = false;
      for (var i = 0; i < sel.options.length; i++) { if (sel.options[i].value === id) { has = true; break; } }
      if (!has) { S.q = ''; var si = $('kwSearch'); if (si) si.value = ''; fillSelect(''); }
      sel.value = id;
    }
    paintQuick();
    if (refetch) loadWeather(false);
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
    var res = $('kwResult');
    if (res) res.classList.toggle('is-loading', !!busy);
  }

  function loadWeather(force) {
    if (!S.regionId) return;
    var r = S.byId[S.regionId];
    var seq = ++S.reqSeq;
    S.loading = true;
    setStatus((r ? r.name + ' · ' : '') + '기상청 데이터를 불러오는 중…', true);
    var url = 'api/kma-weather?region=' + encodeURIComponent(S.regionId) + (force ? '&refresh=1' : '');
    fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (res) {
        return res.text().then(function (t) {
          var body = null;
          try { body = t ? JSON.parse(t) : null; } catch (e) { body = null; }
          return { status: res.status, body: body };
        });
      })
      .then(function (out) {
        if (seq !== S.reqSeq) return;
        S.loading = false;
        var body = out.body;
        if (body && body.ok) {
          S.data = body;
          renderResult();
          setStatus('', false);
          return;
        }
        S.data = null;
        if (body && body.configured === false) {
          renderNotice('not_configured', body.message || '기상청 API 키가 아직 등록되지 않았습니다.');
        } else {
          renderNotice('error', (body && body.message) || ('기상청 데이터를 불러오지 못했습니다. (HTTP ' + out.status + ')'));
        }
        setStatus('', false);
      })
      .catch(function () {
        if (seq !== S.reqSeq) return;
        S.loading = false;
        S.data = null;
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

  function renderResult() {
    var res = $('kwResult');
    if (!res || !S.data) return;
    var data = S.data;
    var r = data.region || {};
    var c = data.current || {};
    var partial = Array.isArray(data.partial) ? data.partial : [];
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
    '<p class="kw-dl-note" id="kwDlNote">실황 1건 + 시간별 예보 ' + ((data.forecast || []).length) + '건이 CSV·Excel에 함께 저장됩니다.</p>';

    if (partial.length) {
      var names = partial.map(function (p) { return p === 'ufcst' ? '초단기예보' : p === 'vfcst' ? '단기예보' : p === 'ncst' ? '초단기실황' : p; });
      html += '<p class="kw-partial">일부 자료(' + esc(names.join(' · ')) + ')를 불러오지 못해 있는 자료만 표시합니다.</p>';
    }

    var dirSub = (c.windDirDeg !== null && c.windDirDeg !== undefined && c.windDirLabel)
      ? Math.round(c.windDirDeg) + '° · 바람이 불어오는 방향'
      : '—';
    var dwSub = (c.downwindDeg !== null && c.downwindDeg !== undefined && c.downwindDirLabel)
      ? Math.round(c.downwindDeg) + '° · 누출 시 증기 이동 방향(풍하)'
      : '—';
    var wsSub = c.windSpeedMs !== null && c.windSpeedMs !== undefined
      ? fmtNum(windKmh(c.windSpeedMs), 1) + ' km/h'
      : '';
    var feelSub = c.feelsLikeApplied
      ? (c.feelsLikeSeason === 'summer' ? '여름철 식(기온·습도) 적용' : '겨울철 식(기온·풍속) 적용')
      : '산출 조건 미충족 · 기온 그대로 표시';

    html += '<div class="kw-metrics">' +
      metricHtml('kw-m-temp', '기온', fmtNum(c.tempC, 1), '°C', '체감 ' + fmtNum(c.feelsLikeC, 1) + '°C', c.feelsLikeBasis || '') +
      metricHtml('kw-m-feel', '체감온도', fmtNum(c.feelsLikeC, 1), '°C', feelSub, c.feelsLikeBasis || '') +
      metricHtml('kw-m-hum', '상대습도', fmtNum(c.humidityPct, 0), '%', '결로 · 증기 확산 참고') +
      metricHtml('kw-m-wsd', '풍속', fmtNum(c.windSpeedMs, 1), 'm/s', wsSub) +
      metricHtml('kw-m-dir', '풍향 (16방위)', c.windDirLabel || '—', '', dirSub) +
      metricHtml('kw-m-down', '풍하 방향', c.downwindDirLabel || '—', '', dwSub) +
      metricHtml('kw-m-rain', '강수', c.precipType || '없음', '', '1시간 강수량 ' + (c.precipAmount1hText || '—')) +
    '</div>';

    /* CA 비상대응 참고 — 풍향·풍하·대기 조건·체감온도 근거 */
    var caWind = '풍향 정보를 확인할 수 없습니다.';
    if (c.windDirLabel && c.downwindDirLabel) {
      var fromKo = String(c.windDirLabel).replace(/풍$/, '');
      var toKo = String(c.downwindDirLabel).replace(/쪽$/, '');
      caWind = '현재 바람은 ' + c.windDirLabel + '(' + Math.round(c.windDirDeg) + '°)으로 ' + fromKo + '에서 ' + toKo +
        ' 방향으로 붑니다. 풍하 방향은 ' + c.downwindDirLabel + '(' + Math.round(c.downwindDeg) + '°, ' + (c.downwindDir16En || '') + ')입니다.';
    }
    html += '<div class="kw-ca">' +
      '<p class="kw-ca-title">화학사고(CA) 비상대응 참고</p>' +
      '<p class="kw-ca-line"><b>풍향·풍하</b> ' + esc(caWind) +
        ' 누출 시 가스·증기는 주로 풍하 방향으로 이동하므로 대피·접근 통제와 주민 안내는 풍하 방향과 풍상(바람을 맞는 쪽) 방향을 구분해 판단하세요. 실제 확산은 지형·건물·풍속 변화와 물질 특성(증기밀도)에 따라 달라집니다.</p>' +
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

    /* 향후 시간별 예보 */
    var fc = Array.isArray(data.forecast) ? data.forecast : [];
    html += '<div class="kw-forecast">' +
      '<div class="kw-fc-head"><h4>향후 시간별 예보</h4><span>초단기예보(매시간, 6시간) + 단기예보(3시간 간격) · 총 ' + fc.length + '건</span></div>';
    if (!fc.length) {
      html += '<p class="kw-fc-empty">예보 자료를 불러오지 못했습니다.</p>';
    } else {
      html += '<div class="kw-fc-table" role="table" aria-label="향후 시간별 기상 예보">' +
        '<div class="kw-fc-row kw-fc-th" role="row">' +
          '<div class="kw-fc-c kw-fc-time" role="columnheader">시각</div>' +
          '<div class="kw-fc-c" role="columnheader">기온</div>' +
          '<div class="kw-fc-c" role="columnheader">체감</div>' +
          '<div class="kw-fc-c" role="columnheader">습도</div>' +
          '<div class="kw-fc-c" role="columnheader">풍향</div>' +
          '<div class="kw-fc-c" role="columnheader">풍속</div>' +
          '<div class="kw-fc-c" role="columnheader">풍하방향</div>' +
          '<div class="kw-fc-c" role="columnheader">강수확률</div>' +
          '<div class="kw-fc-c" role="columnheader">강수</div>' +
          '<div class="kw-fc-c" role="columnheader">하늘</div>' +
        '</div>';
      fc.forEach(function (f) {
        var srcLabel = f.source === 'ultra' ? '초단기' : '단기';
        var dirTxt = f.windDirLabel ? (f.windDirLabel + ' ' + Math.round(f.windDirDeg) + '°') : '—';
        var dwTxt = f.downwindDirLabel ? (f.downwindDirLabel + ' ' + Math.round(f.downwindDeg) + '°') : '—';
        html += '<div class="kw-fc-row" role="row">' +
          '<div class="kw-fc-c kw-fc-time" data-label="시각"><b>' + esc(shortTimeLabel(f.timeLabel)) + '</b><span class="kw-fc-src kw-src-' + esc(f.source) + '">' + srcLabel + '</span></div>' +
          '<div class="kw-fc-c" data-label="기온">' + esc(fmtNum(f.tempC, 1)) + '°C</div>' +
          '<div class="kw-fc-c" data-label="체감">' + esc(fmtNum(f.feelsLikeC, 1)) + '°C</div>' +
          '<div class="kw-fc-c" data-label="습도">' + esc(fmtNum(f.humidityPct, 0)) + '%</div>' +
          '<div class="kw-fc-c" data-label="풍향">' + esc(dirTxt) + '</div>' +
          '<div class="kw-fc-c" data-label="풍속">' + esc(fmtNum(f.windSpeedMs, 1)) + ' m/s</div>' +
          '<div class="kw-fc-c" data-label="풍하방향">' + esc(dwTxt) + '</div>' +
          '<div class="kw-fc-c" data-label="강수확률">' + (f.precipProbPct === null || f.precipProbPct === undefined ? '—' : esc(fmtNum(f.precipProbPct, 0)) + '%') + '</div>' +
          '<div class="kw-fc-c" data-label="강수">' + esc(f.precipAmount || '—') + '</div>' +
          '<div class="kw-fc-c" data-label="하늘">' + esc(f.sky || '—') + '</div>' +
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
    if (!S.data) return false;
    var note = $('kwDlNote');
    try {
      if (kind === 'xlsx') {
        var lib = xlsxLib();
        var bytes = lib.buildWorkbook(buildXlsxSheets(S.data));
        var name = filenameOf(S.data, 'xlsx');
        triggerDownload(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name);
        if (note) note.textContent = '내려받음: ' + name + ' (일별 최고·최저 시트 포함)';
        return true;
      }
      var csv = buildCsv(S.data);
      var cname = filenameOf(S.data, 'csv');
      triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), cname);
      if (note) note.textContent = '내려받음: ' + cname + ' (UTF-8 BOM · Excel에서 바로 열림)';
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
  api.buildCsv = buildCsv;
  api.buildXlsxSheets = buildXlsxSheets;
  api.getState = function () {
    return { booted: S.booted, regionId: S.regionId, loading: S.loading, sub: S.sub, hasData: !!S.data, regions: S.regions.length };
  };

  /* 스크립트는 본문 끝에서 불러오므로 하위 탭 버튼·메뉴 링크에 바로 리스너를 붙인다 */
  bindSubTabs();
  return api;
});
