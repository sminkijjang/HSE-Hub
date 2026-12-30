/* ============================================================
   HSE-Hub — 위험물 지정수량 · 혼재 · 다법규 판정 계산기 UI (js/hazmat-calc.js)
   index.html #panel-calc (#hazmatCalcRoot) 에서만 동작한다.
   의존: HazmatCatalog(js/hazmat-catalog.js) · HazmatXlsx(js/hazmat-xlsx.js) · HazmatCore(js/hazmat-calc-core.js)
   ============================================================ */
(function () {
  'use strict';
  var CAT = window.HazmatCatalog, Core = window.HazmatCore, Xlsx = window.HazmatXlsx;
  if (!CAT || !Core || !Xlsx) { if (window.console) console.error('HazmatCalc: 필수 모듈을 불러오지 못했습니다.'); return; }

  var LS_V2 = 'hsehub.calc.v2';
  var LS_V1 = 'hsehub.calc.v1';
  var LS_CHEM_CACHE = 'hsehub.calc.chemcache.v1';
  var MAX_ROWS = (Core && Core.MAX_ROWS) || 300;
  var root = null;
  var uidSeq = 1;
  var state = {
    loaded: false, rows: [], res: null, view: 'class',
    chemIndex: null, chemMeta: null, chemLoadState: 'idle',
    liveEntries: {}, livePending: {}, liveFail: {}, liveUnknown: {}, liveBusy: false,
    mlUnique: [], mlByUid: {}, mlStatus: '대기',
    upload: null, lastFacility: '', recalcTimer: null,
    truncation: null
  };

  /* ---------------- 유틸 ---------------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmt(n, d) { if (n == null || !isFinite(n)) return '—'; var p = Math.pow(10, d == null ? 2 : d); return (Math.round(n * p) / p).toFixed(d == null ? 2 : d); }
  function pct(n) { return (isFinite(n) ? Math.round(n * 10) / 10 : 0) + '%'; }
  function numLocale(n) { if (n == null || !isFinite(n)) return '—'; return Number(n).toLocaleString('ko-KR', { maximumFractionDigits: 3 }); }
  function toast(msg, tone) {
    var old = document.querySelector('.hz-toast'); if (old && old.parentNode) old.parentNode.removeChild(old);
    var t = document.createElement('div');
    t.className = 'hz-toast' + (tone ? ' is-' + tone : '');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 3400);
  }
  function newUid() { return 'r' + (uidSeq++) + '_' + Date.now().toString(36); }
  function blankRow(fac) {
    return { __uid: newUid(), name: '', qty: '', unit: '', threshold: '', thresholdUnit: '', density: '', classHint: '', solubility: '', facility: fac || '', facilityId: '', location: '', note: '' };
  }
  function seedRows() {
    return [
      { __uid: newUid(), name: '톨루엔', qty: 300, unit: 'L', threshold: '', thresholdUnit: '', density: '', classHint: '', solubility: '', facility: '옥내저장소', location: 'A동 유기용제', note: '예시' },
      { __uid: newUid(), name: '아세톤', qty: 200, unit: 'L', threshold: '', thresholdUnit: '', density: '', classHint: '', solubility: '', facility: '옥내저장소', location: 'A동 유기용제', note: '예시' },
      { __uid: newUid(), name: '질산칼륨', qty: 100, unit: 'kg', threshold: '', thresholdUnit: '', density: '', classHint: '', solubility: '', facility: '옥내저장소', location: 'B동 산화제', note: '예시' }
    ];
  }

  /* ---------------- 상태 저장/불러오기 ---------------- */
  function loadState() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS_V2) || 'null'); } catch (e) { saved = null; }
    if (saved && Array.isArray(saved.rows)) {
      state.rows = saved.rows.map(sanitizeRow);
      state.truncation = saved.truncation || null;
      state.view = ['class', 'facility', 'mixing'].indexOf(saved.view) > -1 ? saved.view : 'class';
      return;
    }
    /* 구버전(v1) 계산기 입력 이전 */
    var old = null;
    try { old = JSON.parse(localStorage.getItem(LS_V1) || 'null'); } catch (e) { old = null; }
    if (Array.isArray(old) && old.length) {
      var migrated = old.map(function (o) {
        var r = blankRow('');
        if (o.sel === 'custom') {
          r.threshold = o.base || ''; r.thresholdUnit = Core.normalizeUnit(o.unit) || 'kg'; r.unit = r.thresholdUnit; r.qty = o.qty || '';
        } else if (o.sel) {
          var p = String(o.sel).split('|');
          r.name = p[0] || ''; r.unit = Core.normalizeUnit(p[2]) || ''; r.qty = o.qty || '';
        }
        return r;
      }).filter(function (r) { return r.name || r.qty; });
      if (migrated.length) { state.rows = migrated; return; }
    }
    state.rows = seedRows();
  }
  function sanitizeRow(r) {
    r = r || {};
    return {
      __uid: r.__uid || newUid(), name: r.name || '', qty: r.qty == null ? '' : r.qty, unit: r.unit || '',
      threshold: r.threshold == null ? '' : r.threshold, thresholdUnit: r.thresholdUnit || '',
      density: r.density == null ? '' : r.density, classHint: r.classHint || '', solubility: r.solubility || '',
      facility: r.facility || '', facilityId: r.facilityId || '', location: r.location || '', note: r.note || ''
    };
  }
  function saveState() {
    try { localStorage.setItem(LS_V2, JSON.stringify({ v: 2, rows: state.rows, view: state.view, truncation: state.truncation || null })); } catch (e) { /* 저장 공간 부족 등 무시 */ }
  }
  function loadChemCache() {
    try { return JSON.parse(localStorage.getItem(LS_CHEM_CACHE) || '{}') || {}; } catch (e) { return {}; }
  }
  function saveChemCache(c) { try { localStorage.setItem(LS_CHEM_CACHE, JSON.stringify(c)); } catch (e) { /* ignore */ } }
  function liveCacheGet(key) {
    if (!key) return null;
    if (state.liveEntries[key]) return state.liveEntries[key];
    var c = loadChemCache();
    var hit = c[key];
    if (hit && hit.t && Date.now() - hit.t < 24 * 3600 * 1000 && hit.entry) { state.liveEntries[key] = hit.entry; return hit.entry; }
    return null;
  }
  function liveCacheSet(key, entry) {
    state.liveEntries[key] = entry;
    var c = loadChemCache();
    c[key] = { t: Date.now(), entry: entry };
    var keys = Object.keys(c);
    if (keys.length > 250) keys.sort(function (a, b) { return (c[a].t || 0) - (c[b].t || 0); }).slice(0, keys.length - 200).forEach(function (k) { delete c[k]; });
    saveChemCache(c);
  }

  /* ============================================================
     UI 뼈대
     ============================================================ */
  function buildSkeleton() {
    root.innerHTML =
      '<div class="hz-hero">' +
        '<div class="hz-hero-top">' +
          '<div><span class="hz-kicker">현장 실무 도구</span><h2>위험물 지정수량 · 혼재 · 다법규 판정</h2></div>' +
          '<span class="hz-tag">위험물안전관리법 시행령 별표 1 · 시행규칙 별표 18·19</span>' +
        '</div>' +
        '<p>엑셀·CSV 업로드, 유별(제1~6류) 자동 분류, R값(지정수량 배수 <b>ΣQ<sub>i</sub>/D<sub>i</sub></b>), 혼재 금지 자동 판정, 제조소등별 집계와 법적 기준, 화관법·화평법·산안법 확인까지 한 화면에서 정리합니다.</p>' +
        '<div class="hz-hero-stats">' +
          '<span class="hz-hero-stat">대표 품목·별칭 <b>' + CAT.ITEMS.length + '품목 / ' + CAT.ITEMS.reduce(function (a, b) { return a + b.aliases.length; }, 0) + '키워드</b></span>' +
          '<span class="hz-hero-stat">내장 규제 DB <b>65종 + KReACH 확장 148종</b></span>' +
          '<span class="hz-hero-stat">무료 · 외부 전송 없음(브라우저 처리) · 기준일 <b>2026-12-29</b></span>' +
        '</div>' +
      '</div>' +

      '<div class="hz-limit" id="hzLimitNotice" role="note">' +
        '<b>확정 판정이 아닙니다 — 참고용 도구 · 대표 품목·별칭 사전 기반 자동 분류</b>' +
        '<span>이 계산기는 시행령 별표 1의 <b>대표 품목·별칭 사전(' + CAT.ITEMS.length + '품목 · ' + CAT.ITEMS.reduce(function (a, b) { return a + b.aliases.length; }, 0) + '키워드)</b>으로 유별·지정수량을 추정하는 참고 도구입니다. 실제 제품은 성상·농도·인화점·함량에 따라 달라지므로 반드시 <b>제품 MSDS</b>와 <b>시행령 별표 1·시행규칙 별표 18·19 원문</b>, 관할 소방서 확인을 거쳐 판단하세요. 미분류·확인 필요 항목이 하나라도 있으면 합계·구간·법적 기준은 <b>판정 보류(HOLD)</b>로 표시되며, 「지정수량 미만·비대상」으로 단정하지 않습니다.</span>' +
      '</div>' +

      '<div class="hz-card" id="hzUploadCard">' +
        '<div class="hz-card-head"><div><h3>엑셀 · CSV 일괄 업로드</h3><p>파일을 끌어다 놓으면 헤더(품목명·수량·단위·지정수량·제조소등·보관장소 등)를 자동으로 매핑합니다. 파일은 서버로 보내지 않고 브라우저에서만 읽습니다.</p></div></div>' +
        '<div class="hz-card-body">' +
          '<div class="hz-drop" id="hzDrop">' +
            '<p class="hz-drop-title">엑셀(.xlsx) · CSV 파일을 여기로 끌어다 놓으세요</p>' +
            '<p class="hz-drop-sub">구형 .xls는 Excel에서 .xlsx 또는 CSV로 저장한 뒤 올려 주세요. 최대 20MB · 여러 파일 한 번에 가능 · 한 번에 최대 ' + MAX_ROWS + '행(초과분은 잘리며 잘린 상태로는 결과 내보내기 잠김)</p>' +
            '<div class="hz-drop-actions"><button class="hz-btn hz-btn-primary" id="hzPickBtn" type="button">파일 선택</button>' +
            '<input type="file" id="hzFileInput" accept=".xlsx,.xls,.csv,.tsv,.txt" multiple class="hz-hidden"></div>' +
          '</div>' +
          '<div class="hz-sample-row">표준 양식 내려받기: ' +
            '<button class="hz-btn hz-btn-sm" id="hzSampleXlsx" type="button">샘플 Excel(.xlsx)</button>' +
            '<button class="hz-btn hz-btn-sm" id="hzSampleCsv" type="button">샘플 CSV(.csv)</button>' +
            '<span>헤더 예: 품목명 / 유별 / 성상·세부품명 / 수량 / 단위 / 지정수량 / 지정수량단위 / 밀도(kg/L) / 제조소등 / 보관장소 / 비고</span></div>' +
          '<div class="hz-upload-msg" id="hzUploadMsg"></div>' +
          '<div class="hz-mapping hz-hidden" id="hzMapping"></div>' +
        '</div>' +
      '</div>' +

      '<div class="hz-card">' +
        '<div class="hz-card-head"><div><h3>품목 입력 · 편집 <span class="hz-badge hz-b-no" id="hzRowCount">0품목</span></h3><p>품목명을 입력하면 시행령 별표 1 대표 품목·별칭으로 유별과 지정수량을 자동 분류합니다. 지정수량을 직접 입력·수정하면 그 값을 우선 사용합니다.</p></div>' +
          '<div class="hz-rows-tools"><button id="hzAddRow" class="hz-btn hz-btn-primary hz-btn-sm" type="button">+ 품목 추가</button><button id="hzClearRows" class="hz-btn hz-btn-sm" type="button">전체 비우기</button></div>' +
        '</div>' +
        '<div class="hz-card-body"><div id="hzRowList"></div><datalist id="hzCatalogList"></datalist></div>' +
      '</div>' +

      '<div id="hzSummary"></div>' +

      '<div class="hz-card" id="hzViewsCard">' +
        '<div class="hz-vtabs" id="hzViewTabs" role="tablist" aria-label="판정 보기">' +
          '<button class="hz-vtab" data-view="class" role="tab" type="button">유별(1~6류) 분류 보기</button>' +
          '<button class="hz-vtab" data-view="facility" role="tab" type="button">제조소등별 보기</button>' +
          '<button class="hz-vtab" data-view="mixing" role="tab" type="button">혼재 금지 판정 <span class="hz-vcount" id="hzMixCount">0</span></button>' +
        '</div>' +
        '<div class="hz-view" id="hzViewClass"></div>' +
        '<div class="hz-view hz-hidden" id="hzViewFacility"></div>' +
        '<div class="hz-view hz-hidden" id="hzViewMixing"></div>' +
      '</div>' +

      '<div class="hz-card" id="hzMultiLawCard">' +
        '<div class="hz-card-head"><div><h3>물질별 다법규 확인 — 화관법 · 화평법 · 산안법</h3><p>내장 DB 65종과 KReACH 확장 DB 148종을 먼저 찾고, 없으면 <b>KReACH(화학물질정보처리시스템) 실시간 통합검색 + PubChem</b>으로 확인합니다. 확인되지 않은 항목은 절대 추정하지 않고 「확인 필요」로 표시합니다.</p></div>' +
          '<div class="hz-ml-tools"><span id="hzMlStatus" class="hz-badge hz-b-no">대기</span><button id="hzMlRefresh" class="hz-btn hz-btn-sm" type="button">미확인 물질 다시 조회</button></div></div>' +
        '<div class="hz-card-body"><div id="hzMultiLaw"></div></div>' +
      '</div>' +

      '<div class="hz-card" id="hzLegalCard">' +
        '<div class="hz-card-head"><div><h3>관련 법규 확인</h3><p>이 계산기가 근거로 삼는 법령·조문과 요지를 정리했습니다. 최종 판단은 법령 별표 원문과 관할 소방서 확인을 기준으로 하세요.</p></div></div>' +
        '<div class="hz-card-body" id="hzLegalRefs"></div>' +
      '</div>' +

      '<div class="hz-disclaimer"><b>계산 결과의 한계</b>지정수량은 품명·성상·농도·인화점·함량에 따라 달라지며, 유별 혼재 기준은 운반(시행규칙 별표 19)과 저장소(별표 18) 기준이 서로 다릅니다. 이 계산기는 입력값을 바탕으로 한 실무 참고용 판정이며, 화관법·화평법·산안법 세부 항목 중 확인되지 않은 값은 「확인 필요」로 남겨 두었습니다. 실제 허가·신고·안전관리 판단은 위험물안전관리법 시행령·시행규칙 원문, KReACH, MSDS, 관할 소방서 확인을 기준으로 하세요.</div>';

    /* datalist */
    var dl = $('hzCatalogList');
    if (dl) {
      var seen = {};
      var opts = [];
      CAT.ITEMS.forEach(function (it) {
        it.aliases.forEach(function (al) {
          if (/^[가-힣a-zA-Z0-9]/.test(al) && al.length >= 2 && !seen[al.toLowerCase()]) { seen[al.toLowerCase()] = 1; opts.push('<option value="' + esc(al) + '"></option>'); }
        });
      });
      dl.innerHTML = opts.join('');
    }
    renderLegalRefs();
  }

  /* ============================================================
     행 편집기
     ============================================================ */
  function unitOptions(selected) {
    return Core.UNITS.map(function (u) { return '<option value="' + u.key + '"' + (u.key === selected ? ' selected' : '') + '>' + u.label + '</option>'; }).join('');
  }
  function facilityOptions(selected) {
    var list = CAT.FACILITIES.map(function (f) { return f.key; });
    var opts = '<option value="">제조소등 미지정</option>' + list.map(function (k) { return '<option value="' + esc(k) + '"' + (k === selected ? ' selected' : '') + '>' + esc(k) + '</option>'; }).join('');
    if (selected && list.indexOf(selected) < 0) opts += '<option value="' + esc(selected) + '" selected>' + esc(selected) + ' (목록 외)</option>';
    return opts;
  }
  function clsBadgeHtml(ev) {
    if (!ev) return '';
    if (ev.nonHazard) return '<span class="hz-badge hz-b-no">비위험물 · 별도 법령</span>';
    if (ev.cls != null) return '<span class="hz-badge hz-b-c' + ev.cls + '">' + esc(ev.clsName) + ' · ' + esc(ev.subclass || ev.property) + '</span>';
    if (ev.status === 'unclassified' || ev.unresolved) return '<span class="hz-badge hz-b-unknown">미분류 · 확인 필요</span>';
    return '<span class="hz-badge hz-b-cu">유별 미확인</span>';
  }
  function rowHtml(row, i, ev) {
    var unitVal = ev.unitIn || 'kg';
    var thVal = row.threshold !== '' && row.threshold != null ? row.threshold : (ev.threshold != null ? ev.threshold : '');
    var thUnitVal = row.thresholdUnit || ev.thresholdUnit || 'kg';
    var cls = 'hz-row';
    if (ev.status === 'nonhazard') cls += ' is-nh';
    else if (['invalid_unit', 'invalid_threshold', 'invalid_threshold_unit', 'invalid_qty'].indexOf(ev.status) > -1) cls += ' is-err';
    else if (ev.status === 'ok' || ev.status === 'no_qty') { if (ev.thresholdOverridden || ev.messages.length) cls += ' is-warn'; }
    else cls += ' is-err';
    var ratioCls = ev.ratio == null ? 'is-zero' : (ev.ratio >= 1 ? 'is-danger' : (ev.ratio > 0 ? '' : 'is-zero'));
    var ratioTxt = ev.ratio == null ? '—' : fmt(ev.ratio, 2);
    var msgCls = ev.status === 'ok' ? ((ev.messages.length || ev.unresolved) ? 'is-info' : '') : 'is-err';
    return '<div class="' + cls + '" data-uid="' + esc(row.__uid) + '" data-i="' + i + '">' +
      '<div class="hz-row-head">' +
        '<span class="hz-row-num">' + (i + 1) + '</span>' +
        '<input class="hz-in hz-name" list="hzCatalogList" type="text" autocomplete="off" spellcheck="false" placeholder="품목명 (예: 톨루엔, 경유, 질산칼륨, 과산화수소 36%)" aria-label="품목명" value="' + esc(row.name) + '">' +
        '<span class="hz-cls-badge">' + clsBadgeHtml(ev) + '</span>' +
        '<button class="hz-del" type="button" aria-label="이 행 삭제" title="삭제">×</button>' +
      '</div>' +
      '<div class="hz-row-grid">' +
        '<label class="hz-field"><span>수량</span><input class="hz-in hz-qty" type="number" min="0" step="any" inputmode="decimal" placeholder="수량" value="' + esc(row.qty) + '"></label>' +
        '<label class="hz-field"><span>단위</span><select class="hz-in hz-unit" aria-label="수량 단위">' + unitOptions(unitVal) + '</select></label>' +
        '<label class="hz-field"><span>지정수량</span><input class="hz-in hz-th" type="number" min="0" step="any" inputmode="decimal" placeholder="자동" value="' + esc(thVal) + '" title="비워 두면 시행령 별표 1 자동값, 입력하면 입력값 우선"></label>' +
        '<label class="hz-field"><span>지정단위</span><select class="hz-in hz-thunit" aria-label="지정수량 단위"><option value="kg"' + (thUnitVal === 'kg' ? ' selected' : '') + '>kg</option><option value="L"' + (thUnitVal === 'L' ? ' selected' : '') + '>L</option></select></label>' +
        '<label class="hz-field"><span>밀도 kg/L</span><input class="hz-in hz-density" type="number" min="0" step="any" inputmode="decimal" placeholder="선택" value="' + esc(row.density) + '"></label>' +
        '<label class="hz-field hz-fac-field"><span>제조소등</span><select class="hz-in hz-facility" aria-label="제조소등">' + facilityOptions(row.facility) + '</select></label>' +
        '<label class="hz-field hz-facid-field"><span>제조소등 명칭·허가번호</span><input class="hz-in hz-facid" type="text" placeholder="예: A동 · 제2024-001호(선택)" value="' + esc(row.facilityId || '') + '"></label>' +
        '<label class="hz-field"><span>보관장소</span><input class="hz-in hz-loc" type="text" placeholder="예: A동 1번 창고" value="' + esc(row.location) + '"></label>' +
        '<label class="hz-field hz-note-field"><span>비고</span><input class="hz-in hz-note" type="text" placeholder="메모" value="' + esc(row.note) + '"></label>' +
      '</div>' +
      '<div class="hz-row-foot">' +
        '<span class="hz-r-val ' + ratioCls + '">R ' + ratioTxt + ' 배' + (ev.unresolved ? ' (참고)' : '') + '</span>' +
        '<span class="hz-row-msg ' + msgCls + '">' + esc(ev.messages.join(' · ')) + '</span>' +
      '</div>' +
    '</div>';
  }
  function renderRows() {
    var list = $('hzRowList'); if (!list) return;
    if (!state.rows.length) { list.innerHTML = '<div class="hz-empty">입력된 품목이 없습니다. 「+ 품목 추가」로 한 줄씩 입력하거나 위에서 엑셀·CSV를 올려 주세요.</div>'; }
    else {
      list.innerHTML = state.rows.map(function (row, i) { return rowHtml(row, i, Core.evaluateRow(row, i)); }).join('');
    }
    var cnt = $('hzRowCount'); if (cnt) cnt.textContent = state.rows.length + '품목';
    refreshRowComputed(state.res);
  }
  /* 계산값만 DOM에 갱신(전체 재그리기 없이 입력 포커스 유지) */
  function refreshRowComputed(res) {
    if (!res) return;
    res.rows.forEach(function (ev) {
      var row = state.rows[ev.index]; if (!row) return;
      var el = document.querySelector('#hzRowList .hz-row[data-uid="' + row.__uid + '"]'); if (!el) return;
      el.classList.remove('is-warn', 'is-err', 'is-nh');
      if (ev.status === 'nonhazard') el.classList.add('is-nh');
      else if (['invalid_unit', 'invalid_threshold', 'invalid_threshold_unit', 'invalid_qty'].indexOf(ev.status) > -1) el.classList.add('is-err');
      else if (ev.status === 'ok' || ev.status === 'no_qty') { if (ev.thresholdOverridden || ev.messages.length) el.classList.add('is-warn'); }
      else el.classList.add('is-err');
      var badge = el.querySelector('.hz-cls-badge'); if (badge) badge.innerHTML = clsBadgeHtml(ev);
      var rv = el.querySelector('.hz-r-val');
      if (rv) {
        rv.textContent = 'R ' + (ev.ratio == null ? '—' : fmt(ev.ratio, 2)) + ' 배' + (ev.unresolved ? ' (참고)' : '');
        rv.className = 'hz-r-val ' + (ev.ratio == null ? 'is-zero' : (ev.ratio >= 1 ? 'is-danger' : (ev.ratio > 0 ? '' : 'is-zero')));
      }
      var msg = el.querySelector('.hz-row-msg');
      if (msg) { msg.textContent = ev.messages.join(' · '); msg.className = 'hz-row-msg ' + (ev.status === 'ok' ? ((ev.messages.length || ev.unresolved) ? 'is-info' : '') : 'is-err'); }
      var num = el.querySelector('.hz-row-num'); if (num) num.textContent = ev.index + 1;
    });
  }

  function onRowEdit(e) {
    var t = e.target; if (!t || !t.classList) return;
    var host = t.closest && t.closest('.hz-row'); if (!host) return;
    var uid = host.getAttribute('data-uid');
    var row = state.rows.find(function (r) { return r.__uid === uid; }); if (!row) return;
    var cls = t.classList;
    var field = cls.contains('hz-name') ? 'name' : cls.contains('hz-qty') ? 'qty' : cls.contains('hz-unit') ? 'unit' : cls.contains('hz-th') ? 'threshold' :
      cls.contains('hz-thunit') ? 'thresholdUnit' : cls.contains('hz-density') ? 'density' : cls.contains('hz-facility') ? 'facility' :
        cls.contains('hz-facid') ? 'facilityId' : cls.contains('hz-loc') ? 'location' : cls.contains('hz-note') ? 'note' : null;
    if (!field) return;
    row[field] = t.value;
    if (field === 'facility') state.lastFacility = t.value;
    if (field === 'name') {
      /* 품목이 바뀌면 지정수량·단위 override 초기화 후 자동값을 입력칸에 반영 */
      var ev = Core.evaluateRow(row, 0);
      var nameEl = t;
      var th = host.querySelector('.hz-th'); var tu = host.querySelector('.hz-thunit');
      if (th && (row.threshold === '' || row.threshold == null)) th.value = ev.threshold != null ? ev.threshold : '';
      if (tu && !row.thresholdUnit) tu.value = ev.thresholdUnit || 'kg';
      if (nameEl.value !== row.name) { /* IME 조합 중 방어 */ }
    }
    scheduleRecalc();
  }
  function onRowChange(e) {
    var t = e.target; if (!t || !t.classList) return;
    var host = t.closest && t.closest('.hz-row'); if (!host) return;
    var uid = host.getAttribute('data-uid');
    var row = state.rows.find(function (r) { return r.__uid === uid; }); if (!row) return;
    if (t.classList.contains('hz-name')) {
      /* 이름 확정(blur) 시 단위 자동값·지정수량 자동값을 표시 */
      var ev = Core.evaluateRow(row, 0);
      if (t.value !== row.name) row.name = t.value;
      var th = host.querySelector('.hz-th'); var tu = host.querySelector('.hz-thunit'); var un = host.querySelector('.hz-unit');
      if (th) th.value = row.threshold !== '' ? row.threshold : (ev.threshold != null ? ev.threshold : '');
      if (tu) tu.value = row.thresholdUnit || ev.thresholdUnit || 'kg';
      if (un && !row.unit) un.value = ev.unitIn || 'kg';
      scheduleRecalc();
    } else if (t.classList.contains('hz-unit') || t.classList.contains('hz-thunit')) {
      scheduleRecalc();
    }
  }
  function scheduleRecalc() {
    if (state.recalcTimer) clearTimeout(state.recalcTimer);
    state.recalcTimer = setTimeout(function () { state.recalcTimer = null; recalc(); }, 70);
  }
  function addRow() {
    if (state.rows.length >= MAX_ROWS) { toast('한 번에 ' + MAX_ROWS + '행까지 입력할 수 있습니다.', 'warn'); return; }
    var lastFac = state.rows.length ? state.rows[state.rows.length - 1].facility : state.lastFacility;
    state.rows.push(blankRow(lastFac));
    renderRows(); recalc();
    var list = $('hzRowList'); var last = list && list.querySelector('.hz-row:last-child .hz-name'); if (last) last.focus();
  }
  function removeRow(uid) {
    state.rows = state.rows.filter(function (r) { return r.__uid !== uid; });
    renderRows(); recalc();
  }
  function clearRows() {
    state.rows = [blankRow('')];
    state.truncation = null;
    renderRows(); recalc();
    toast('입력 행을 비웠습니다.', 'warn');
  }

  /* ============================================================
     요약
     ============================================================ */
  function bandTone(b) { return b.tone === 'danger' ? 'danger' : b.tone === 'warn' ? 'warn' : 'ok'; }
  function renderSummary(res) {
    var box = $('hzSummary'); if (!box) return;
    var total = res.totalR;
    var inc = !!res.incomplete;
    var trunc = state.truncation;
    var axisMax = Math.max(2, Math.ceil(total * 1.25 * 2) / 2);
    var w = Math.min(total / axisMax, 1) * 100;
    var tone = inc ? 'warn' : bandTone(res.band);
    var bandHtml = inc
      ? '<div class="hz-sum-band hz-band-warn">판정 보류(HOLD) <span style="opacity:.75">·</span> 확인 필요 ' + res.issueCount + '건이 있어 합계·구간을 확정하지 않습니다. 확인 전에는 「지정수량 미만·허가 비대상」으로 판단할 수 없습니다.</div>'
      : '<div class="hz-sum-band hz-band-' + tone + '">' + esc(res.band.label) + ' <span style="opacity:.75">·</span> ' + esc(res.band.desc) + '</div>';
    var html = '<div class="hz-summary">' +
      (inc ? '<div class="hz-hold-banner" role="status"><b>판정 보류(HOLD)</b> 미분류·확인 필요 ' + res.issueCount + '건(' + esc((res.rows.filter(function (r) { return Core.isIssueRow(r); }).slice(0, 4).map(function (r) { return r.name || '(빈 품목)'; }).join(', '))) + (res.issueCount > 4 ? ' 외' : '') + ')이 있어 전체 R 합계는 <b>확인된 품목만의 부분합 ' + fmt(total, 2) + '배</b>입니다.' + (res.referenceCount ? ' 분류 미확인 참고 계산 ' + res.referenceCount + '건(R ' + fmt(res.referenceR, 2) + '배)은 확정 합계에서 제외했습니다.' : '') + ' 남은 품목을 확인하기 전에는 지정수량 미만·허가 비대상으로 단정할 수 없습니다.</div>' : '') +
      (trunc ? '<div class="hz-trunc-banner" role="alert"><b>업로드 데이터 잘림 — 결과 내보내기 잠김</b> ' + esc(trunc.file || '업로드 파일') + ' 전체 ' + trunc.incomingRows + '행 중 ' + trunc.keptRows + '행만 반영되었고 <b>' + trunc.droppedRows + '행이 누락(미반영)</b>되었습니다. 잘린 데이터로는 최종 법적 보고서(Excel·CSV)를 내보낼 수 없습니다 — 파일을 ' + MAX_ROWS + '행 이하로 나눠 교체 업로드해 전체를 반영한 뒤 다시 내보내세요.</div>' : '') +
      '<div class="hz-sum-top">' +
        '<div><div class="hz-sum-label">전체 지정수량 배수 합계 (R = ΣQ<sub>i</sub>/D<sub>i</sub>)' + (inc ? ' — 확인된 품목 부분합' : '') + '</div>' +
        '<div class="hz-sum-total">' + fmt(total, 2) + '<small>배' + (inc ? ' · 부분합' : '') + '</small></div></div>' +
        bandHtml +
      '</div>' +
      '<div class="hz-bar-wrap"><i class="hz-bar-fill ' + (inc ? '' : res.band.tone === 'danger' ? 'is-danger' : res.band.tone === 'ok' ? 'is-ok' : '') + '" style="width:' + w.toFixed(1) + '%"></i>' +
        '<i class="hz-bar-mark" style="left:' + Math.min(0.2 / axisMax, 1) * 100 + '%"></i>' +
        '<i class="hz-bar-mark" style="left:' + Math.min(1 / axisMax, 1) * 100 + '%"></i>' +
      '</div>' +
      '<div class="hz-bar-legend"><span>0</span><span>흰 눈금 = 0.2(소량) · 1.0(허가) 기준</span><span>눈금 0 ~ ' + axisMax.toFixed(1) + '배</span></div>' +
      '<div class="hz-kpis">' +
        '<div class="hz-kpi"><b>' + res.validCount + '</b><span>R 계산 완료 품목</span></div>' +
        '<div class="hz-kpi' + (res.issueCount ? ' is-warn' : '') + '"><b>' + res.issueCount + '</b><span>확인 필요(미분류·단위 등)</span></div>' +
        '<div class="hz-kpi' + (res.mixing.prohibitCount ? ' is-danger' : '') + '"><b>' + res.mixing.prohibitCount + '</b><span>혼재·저장 금지 경고</span></div>' +
        '<div class="hz-kpi"><b>' + res.groupList.length + '</b><span>제조소등 구분</span></div>' +
      '</div>' +
      '<div class="hz-sum-limit">※ 대표 품목·별칭 사전 기반 자동 분류입니다 — 확정 판정이 아니며, 실제 제품은 MSDS와 시행령 별표 1·시행규칙 별표 18·19 원문 확인이 필요합니다.</div>' +
      '<div class="hz-export-row">' +
        '<button class="hz-btn hz-btn-accent" id="hzExportXlsx" type="button"' + (trunc ? ' disabled title="잘린 업로드 데이터로는 내보낼 수 없습니다"' : '') + '>결과 Excel(.xlsx) 내려받기</button>' +
        '<button class="hz-btn" id="hzExportCsv" type="button"' + (trunc ? ' disabled title="잘린 업로드 데이터로는 내보낼 수 없습니다"' : '') + '>결과 CSV 내려받기</button>' +
        '<span class="hz-export-note">' + (trunc ? '업로드 데이터가 잘려(미반영 ' + trunc.droppedRows + '행) 내보내기가 잠겼습니다.' : '유별·제조소등별 집계, 혼재 점검, 화관법·화평법·산안법 요약 포함') + '</span>' +
      '</div>' +
    '</div>';
    box.innerHTML = html;
    $('hzExportXlsx').onclick = exportXlsx;
    $('hzExportCsv').onclick = exportCsv;
  }

  /* ============================================================
     유별 보기
     ============================================================ */
  function rowTableHtml(rows, opts) {
    opts = opts || {};
    if (!rows.length) return '';
    var showFac = opts.showFacility !== false;
    var h = '<div class="hz-tbl-wrap"><table class="hz-tbl"><thead><tr>' +
      '<th>품목명</th><th>분류</th>' + (showFac ? '<th>제조소등</th>' : '') +
      '<th class="num">수량</th><th class="num">지정수량</th><th class="num">R(배)</th><th>비고·확인</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      var msg = r.messages.join(' · ');
      var rTone = r.ratio != null && r.ratio >= 1 ? ' style="color:#be123c;font-weight:800"' : '';
      h += '<tr>' +
        '<td><b>' + esc(r.name || '(빈 품목)') + '</b>' + (r.location ? '<span style="color:#94a3b8"> · ' + esc(r.location) + '</span>' : '') + '</td>' +
        '<td>' + esc(r.nonHazard ? '비위험물' : (r.cls != null ? (r.clsName + ' · ' + (r.subclass || r.property)) : (r.clsName || '미분류'))) + '</td>' +
        (showFac ? '<td>' + esc(r.facilityName || '미지정') + '</td>' : '') +
        '<td class="num">' + (r.qty !== '' && isFinite(r.qty) ? numLocale(r.qty) + ' ' + esc(r.unitIn || '') : '—') + '</td>' +
        '<td class="num">' + (r.threshold != null ? numLocale(r.threshold) + ' ' + esc(r.thresholdUnit || '') : '—') + '</td>' +
        '<td class="num"' + rTone + '>' + (r.ratio != null ? fmt(r.ratio, 2) : '—') + '</td>' +
        '<td class="hz-msg-cell' + (Core.isIssueRow(r) ? ' is-err' : '') + '">' + esc(msg || (r.status === 'ok' ? (r.location ? '' : '') : Core.statusLabel(r))) + (r.note ? '<span style="color:#94a3b8">' + (msg ? ' · ' : '') + esc(r.note) + '</span>' : '') + '</td>' +
      '</tr>';
    });
    h += '</tbody></table></div>';
    return h;
  }
  function renderClassView(res) {
    var box = $('hzViewClass'); if (!box) return;
    var total = res.totalR;
    var h = '<div class="hz-class-grid">';
    CAT.CLASSES.forEach(function (c) {
      var t = res.classTotals[String(c.no)];
      h += '<div class="hz-class-card is-c' + c.no + '"><div class="hz-cc-name">' + esc(c.name) + '</div><div class="hz-cc-prop">' + esc(c.property) + '</div>' +
        '<div class="hz-cc-r">' + fmt(t.r, 2) + '<small>배</small></div><div class="hz-cc-meta">' + t.count + '품목 · 비중 ' + pct(t.share) + '</div></div>';
    });
    h += '<div class="hz-class-card"><div class="hz-cc-name">미분류</div><div class="hz-cc-prop">지정수량 직접입력 — 참고값(합계 제외)</div><div class="hz-cc-r">' + fmt(res.unclassifiedR, 2) + '<small>배</small></div><div class="hz-cc-meta">' + res.unclassifiedCount + '품목 · 확인 필요(HOLD)</div></div>';
    h += '</div>';

    CAT.CLASSES.forEach(function (c) {
      var t = res.classTotals[String(c.no)];
      if (!t.count) return;
      h += '<details class="hz-class-block" open><summary>' +
        '<span class="hz-cb-title">' + esc(c.name) + ' <span style="font-weight:600;color:#64748b;font-size:11px">' + esc(c.property) + '</span></span>' +
        '<span class="hz-cb-sub">' + t.count + '품목</span><span class="hz-cb-r">유별 R 소계 ' + fmt(t.r, 2) + '배 · 비중 ' + pct(t.share) + '</span>' +
        '</summary><div class="hz-class-body">' + rowTableHtml(t.items, {}) + '</div></details>';
    });
    if (res.unclassifiedCount || res.rows.some(function (r) { return r.status === 'ok' && r.cls == null; })) {
      var un = res.rows.filter(function (r) { return r.status === 'ok' && r.cls == null; });
      if (un.length) {
        h += '<details class="hz-class-block" open><summary><span class="hz-cb-title">미분류 <span style="font-weight:600;color:#64748b;font-size:11px">유별 미확인 — 지정수량 직접입력 참고 계산 · 확정 판정 보류(HOLD)</span></span>' +
          '<span class="hz-cb-sub">' + un.length + '품목</span><span class="hz-cb-r">참고 R ' + fmt(res.unclassifiedR, 2) + '배(합계 제외)</span></summary><div class="hz-class-body">' + rowTableHtml(un, {}) + '</div></details>';
      }
    }
    var issues = res.rows.filter(function (r) { return r.status !== 'ok' && r.status !== 'nonhazard' && r.status !== 'no_qty'; });
    if (issues.length) {
      h += '<details class="hz-class-block" open><summary><span class="hz-cb-title" style="color:#b91c1c">확인 필요 품목 <span style="font-weight:600;font-size:11px">미분류 · 단위 불일치 · 지정수량 없음</span></span>' +
        '<span class="hz-cb-sub">' + issues.length + '품목</span></summary><div class="hz-class-body">' + rowTableHtml(issues, {}) + '</div></details>';
    }
    var nh = res.rows.filter(function (r) { return r.status === 'nonhazard'; });
    if (nh.length) {
      h += '<details class="hz-class-block"><summary><span class="hz-cb-title" style="color:#475569">비위험물 · 별도 법령 <span style="font-weight:600;font-size:11px">고압가스 등</span></span><span class="hz-cb-sub">' + nh.length + '품목</span></summary><div class="hz-class-body">' + rowTableHtml(nh, {}) + '</div></details>';
    }
    if (!res.rows.length) h += '<div class="hz-empty" style="margin-top:10px">품목을 입력하면 유별별 품목 목록과 R값 소계가 여기에 표시됩니다.</div>';
    box.innerHTML = h;
  }

  /* ============================================================
     제조소등별 보기
     ============================================================ */
  function legalItemHtml(label, item, extraCls) {
    if (!item) return '';
    var stateCls = item.applicable === true ? 'is-yes' : 'is-info';
    var badge = item.applicable === true ? '<span class="hz-badge hz-b-danger">대상</span>' : item.applicable === false ? '<span class="hz-badge hz-b-no">비대상</span>' : '<span class="hz-badge hz-b-warn">확인</span>';
    return '<div class="hz-legal-item ' + stateCls + ' ' + (extraCls || '') + '"><div class="hz-li-top"><span>' + esc(label) + '</span>' + badge + '</div>' +
      '<div class="hz-li-text">' + esc(item.text || '') + '</div>' + (item.note ? '<div class="hz-li-text" style="color:#94a3b8">※ ' + esc(item.note) + '</div>' : '') +
      (item.basis ? '<div class="hz-li-basis">' + esc(item.basis) + '</div>' : '') + '</div>';
  }
  function findingHtml(f) {
    var lv = f.level === 'prohibit' ? 'lv-prohibit' : f.level === 'conditional' ? 'lv-conditional' : f.level === 'check' ? 'lv-check' : f.level === 'exempt' ? 'lv-exempt' : 'lv-ok';
    var badge = f.level === 'prohibit' ? '<span class="hz-badge hz-b-danger">금지</span>' : f.level === 'conditional' ? '<span class="hz-badge hz-b-warn">조건부 허용</span>' :
      f.level === 'check' ? '<span class="hz-badge hz-b-unknown">조건부 해당 확인</span>' : f.level === 'exempt' ? '<span class="hz-badge hz-b-no">표 적용 제외</span>' : '<span class="hz-badge hz-b-ok">혼재 가능</span>';
    return '<div class="hz-finding ' + lv + '">' +
      '<div class="hz-f-head">' + badge + '<span class="hz-f-pair">' + esc(f.label) + '</span><span class="hz-f-rule">' + (f.rule === 'mix19' ? '시행규칙 별표 19 부표 2(운반)' : '시행규칙 별표 18 Ⅲ.2·3(저장)') + '</span></div>' +
      '<div class="hz-f-reason">' + esc(f.reason) + '</div>' +
      (f.itemsA && f.itemsA.length ? '<div class="hz-f-items">' + esc(f.label.split('×')[0].trim()) + ': ' + esc(f.itemsA.join(', ')) + '  |  ' + esc(f.label.split('×')[1] ? f.label.split('×')[1].trim() : '') + ': ' + esc((f.itemsB || []).join(', ')) + '</div>' : '') +
      '<div class="hz-f-basis">근거: ' + esc(f.basis) + '</div>' +
    '</div>';
  }
  function renderFacilityView(res) {
    var box = $('hzViewFacility'); if (!box) return;
    if (!res.groupList.length) { box.innerHTML = '<div class="hz-empty">품목을 입력하면 제조소등별 R값 소계·혼재 판정·법적 기준을 보여 줍니다.</div>'; return; }
    var h = '';
    if (res.groups['__none__']) h += '<div class="hz-finding lv-conditional" style="margin-bottom:10px"><div class="hz-f-head"><span class="hz-badge hz-b-warn">확인</span><span class="hz-f-pair">제조소등이 지정되지 않은 품목이 있습니다</span></div><div class="hz-f-reason">각 품목 행의 「제조소등」을 선택하면 제조소등별 R값·혼재 판정·법적 기준(예방규정·정기점검·자체소방대 등)을 정확히 계산합니다.</div></div>';
    if (res.groupList.length > 1 && res.typeGroupList) {
      h += '<div class="hz-typeagg"><h4>제조소등 유형별 합계 — 사업장 참고값</h4>' +
        '<div class="hz-tbl-wrap"><table class="hz-tbl"><thead><tr><th>제조소등 유형</th><th class="num">제조소등 수(인스턴스)</th><th class="num">R 합계(배)</th><th class="num">비중</th><th>비고</th></tr></thead><tbody>' +
        res.typeGroupList.map(function (tg) {
          return '<tr><td><b>' + esc(tg.label) + '</b></td><td class="num">' + tg.instanceCount + '</td><td class="num">' + fmt(tg.totalR, 2) + '</td><td class="num">' + pct(tg.share) + '</td><td>' +
            (tg.instanceCount > 1 ? '같은 유형 ' + tg.instanceCount + '곳을 합친 참고값 — 혼재·법적 기준은 제조소등별로 따로 적용' : (tg.incomplete ? '확인 필요 ' + tg.issues + '건 — 부분합(HOLD)' : '1곳')) + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        '<div class="hz-typeagg-note">※ 유형별 합계는 사업장 참고값입니다. 설치허가·예방규정·혼재 판정 등 법적 기준은 각 제조소등(인스턴스)에 따로 적용하며, 같은 유형이라도 명칭·허가번호가 다르면 별도 제조소등으로 계산합니다.</div></div>';
    }
    res.groupList.forEach(function (g) {
      var lg = res.legal[g.key] || {};
      var gf = res.mixing.byGroup[g.key] || [];
      var proh = gf.filter(function (f) { return f.level === 'prohibit'; });
      var cond = gf.filter(function (f) { return f.level === 'conditional' || f.level === 'check'; });
      var f = g.facility;
      var rDanger = g.totalR >= 1 ? ' is-danger' : '';
      var firstRow = g.rows[0] || {};
      var identTxt = firstRow.facilityInstance ? (' · 제조소등 식별: ' + esc(firstRow.facilityInstance)) : '';
      var bandBadge = g.incomplete
        ? '<span class="hz-badge hz-b-unknown">판정 보류(HOLD) · 확인 필요 ' + g.issues + '건</span>'
        : '<span class="hz-badge ' + (g.band.tone === 'danger' ? 'hz-b-danger' : g.band.tone === 'warn' ? 'hz-b-warn' : 'hz-b-ok') + '">' + esc(g.band.label) + '</span>';
      h += '<div class="hz-fac">' +
        '<div class="hz-fac-head">' +
          '<div><div class="hz-fac-name">' + esc(g.label) + (f ? ' <span style="font-size:11px;color:#64748b;font-weight:600">' + esc(f.kind) + '</span>' : ' <span class="hz-badge hz-b-unknown">시설 유형 미확인</span>') + '</div>' +
          '<div class="hz-fac-desc">' + (f ? esc(f.desc) : '표준 제조소등 명칭(제조소·옥내저장소·옥외저장소·옥외탱크저장소 등)을 선택하면 시설 유형 기준을 적용합니다.') + identTxt + ' · ' + g.rows.length + '품목 · 비중 ' + pct(g.share) + (g.incomplete ? ' · <span style="color:#b45309;font-weight:700">확인 필요 ' + g.issues + '건 — 합계·판정 불완전</span>' : '') + '</div></div>' +
          '<div style="text-align:right"><div class="hz-fac-r' + rDanger + '">' + fmt(g.totalR, 2) + '<small>배' + (g.incomplete ? ' · 부분합' : '') + '</small></div><div style="margin-top:4px">' + bandBadge + '</div></div>' +
        '</div>' +
        '<div class="hz-fac-body">' +
          '<div class="hz-fac-chips">' +
            CAT.CLASSES.filter(function (c) { return g.classCount[String(c.no)] > 0; }).map(function (c) {
              return '<span class="hz-badge hz-b-c' + c.no + '">' + esc(c.name) + ' ' + fmt(g.classR[String(c.no)], 2) + '배 · ' + g.classCount[String(c.no)] + '품목</span>';
            }).join('') +
            (g.unclassifiedR > 0 ? '<span class="hz-badge hz-b-cu">미분류 참고 ' + fmt(g.unclassifiedR, 2) + '배(합계 제외 · 확인 필요)</span>' : '') +
            '<span class="hz-badge ' + (proh.length ? 'hz-b-danger' : 'hz-b-ok') + '">혼재·저장 금지 ' + proh.length + '건</span>' +
            (cond.length ? '<span class="hz-badge hz-b-warn">조건부/확인 ' + cond.length + '건</span>' : '') +
          '</div>' +
          '<div class="hz-fac-sec"><h5>품목 목록</h5>' + rowTableHtml(g.rows, { showFacility: false }) + '</div>' +
          (proh.length || cond.length ? '<div class="hz-fac-sec"><h5>이 제조소등의 혼재·저장 판정</h5>' + proh.concat(cond).map(findingHtml).join('') + '</div>' : '') +
          '<div class="hz-fac-sec"><h5>시설 유형 핵심 법적 기준 (참고' + (g.incomplete ? ' · HOLD' : '') + ')</h5><div class="hz-legal-list">' +
            legalItemHtml('제조소등 설치허가 (R ≥ 1)', lg.permit) +
            legalItemHtml('예방규정 (시행령 제15조)', lg.prevention) +
            legalItemHtml('정기점검 (시행령 제16조)', lg.regularInspect) +
            legalItemHtml('정기검사 (시행령 제17조)', lg.regularTest) +
            legalItemHtml('자체소방대 (시행령 제18조)', lg.fireBrigade) +
            legalItemHtml('위험물안전관리자 선임 (법 제15조)', lg.manager) +
          '</div>' + (lg.stockBasisNote ? '<div class="hz-li-text" style="color:#94a3b8;margin-top:6px">※ ' + esc(lg.stockBasisNote) + '</div>' : '') + '</div>' +
        '</div>' +
      '</div>';
    });
    box.innerHTML = h;
  }

  /* ============================================================
     혼재 판정 보기
     ============================================================ */
  function renderMixingView(res) {
    var box = $('hzViewMixing'); if (!box) return;
    var present = {};
    res.groupList.forEach(function (g) { [1, 2, 3, 4, 5, 6].forEach(function (n) { if (g.classCount[String(n)] > 0) present[n] = 1; }); });
    var h = '<div class="hz-mix-intro"><div style="flex:1 1 320px"><p style="margin:0;font-size:12px;color:#334155;line-height:1.65">입력된 위험물을 <b>제조소등(같은 저장소) 단위</b>로 묶어 두 기준으로 자동 검사합니다. ' +
      '<b>① 시행규칙 별표 19 부표 2</b> — 유별을 달리하는 위험물의 혼재기준(운반, 지정수량 1/10 이하 적용 제외)  ' +
      '<b>② 시행규칙 별표 18 Ⅲ.2·3</b> — 제조소등 저장 기준(동일 저장소 저장 금지, 옥내·옥외저장소 예외 각목).</p></div></div>';
    /* 6x6 matrix */
    h += '<div class="hz-matrix-wrap"><table class="hz-matrix"><thead><tr><th>구분</th>' + CAT.CLASSES.map(function (c) { return '<th>' + esc(c.name) + '</th>'; }).join('') + '</tr></thead><tbody>';
    CAT.CLASSES.forEach(function (a) {
      h += '<tr><th>' + esc(a.name) + '</th>';
      CAT.CLASSES.forEach(function (b) {
        if (a.no === b.no) { h += '<td class="cell cell-self">—</td>'; return; }
        var v = CAT.MIX19.grid[String(a.no)][String(b.no)];
        h += '<td class="cell ' + (v === 'X' ? 'cell-x' : v === 'O' ? 'cell-o' : '') + (present[a.no] && present[b.no] ? ' cell-present' : '') + '" title="' + esc(a.name + ' × ' + b.name + ': ' + (v === 'X' ? '혼재 불가' : '혼재 가능')) + '">' + (v === 'X' ? '×' : '○') + '</td>';
      });
      h += '</tr>';
    });
    h += '</tbody></table><div class="hz-matrix-legend">○ 혼재 가능 · × 혼재 불가 · 노란 테두리 = 현재 입력에 함께 존재하는 유별. 비고 3: 이 표는 지정수량의 1/10 이하의 위험물에 대하여는 적용하지 않습니다. ' +
      '저장소 저장 기준(별표 18 Ⅲ.2)은 별도로 판정하며, 옥내저장소·옥외저장소에서만 가~바 각목 예외가 적용됩니다.</div></div>';

    if (!res.mixing.findings.length) {
      h += '<div class="hz-empty" style="margin-top:12px">혼재 검사할 위험물 조합이 없습니다. 같은 제조소등에 유별이 다른 품목 2개 이상을 입력하면 자동으로 판정합니다.</div>';
      box.innerHTML = h; return;
    }
    Object.keys(res.mixing.byGroup).forEach(function (gkey) {
      var list = res.mixing.byGroup[gkey]; if (!list || !list.length) return;
      var proh = list.filter(function (f) { return f.level === 'prohibit'; });
      var cond = list.filter(function (f) { return f.level === 'conditional' || f.level === 'check'; });
      var rest = list.filter(function (f) { return f.level === 'ok' || f.level === 'exempt'; });
      var gLabel = list[0].groupLabel;
      h += '<div class="hz-mix-group"><h4>' + esc(gLabel) + ' — 금지 ' + proh.length + '건' + (cond.length ? ' · 조건부/확인 ' + cond.length + '건' : '') + '</h4>';
      if (proh.length) h += proh.map(findingHtml).join('');
      if (cond.length) h += cond.map(findingHtml).join('');
      if (rest.length) h += '<details class="hz-mix-ok-details"><summary>혼재 가능·표 적용 제외 조합 ' + rest.length + '건 보기</summary>' + rest.map(findingHtml).join('') + '</details>';
      h += '</div>';
    });
    box.innerHTML = h;
  }

  /* ============================================================
     다법규 확인
     ============================================================ */
  function compileChemIndex(data, extra) {
    state.chemIndex = Core.buildChemIndex((data && data.substances) || [], extra || null);
    state.chemMeta = {
      full: (data && data.substances) ? data.substances.length : 0,
      extra: (extra && extra.substances) ? extra.substances.length : 0,
      extraAt: (extra && extra.meta && extra.meta.queriedAt) || '2026-12-29',
      fullAt: (data && data.meta && data.meta.dataAsOf) || '2026-12-09'
    };
  }
  function loadChemDb() {
    if (state.chemLoadState === 'loading' || state.chemLoadState === 'done') return;
    state.chemLoadState = 'loading';
    var p1 = fetch('data/chemData.json', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).catch(function () { return null; });
    var p2 = fetch('data/hazmatChemExtra.json', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).catch(function () { return null; });
    Promise.all([p1, p2]).then(function (arr) {
      compileChemIndex(arr[0], arr[1]);
      state.chemLoadState = 'done';
      if (state.res) { computeMultiLaw(state.res); renderMultiLaw(); }
    });
  }
  function srcBadge(u) {
    if (u.pending) return '<span class="hz-badge hz-b-warn">KReACH 조회 중…</span>';
    if (!u.ml || u.ml.status === 'unknown') return '<span class="hz-badge hz-b-unknown">미확인</span>';
    if (u.ml.status === 'full') return '<span class="hz-badge hz-b-info">내장 DB 65종</span>';
    if (u.ml.status === 'kreach') return '<span class="hz-badge hz-b-info">KReACH 확장 DB</span>';
    if (u.ml.status === 'live-kreach') return '<span class="hz-badge hz-b-ok">KReACH 실시간</span>';
    if (u.ml.status === 'live-pubchem' || u.status === 'identity') return '<span class="hz-badge hz-b-warn">PubChem 식별만</span>';
    return '<span class="hz-badge hz-b-unknown">' + esc(u.ml.status) + '</span>';
  }
  function mlColHtml(title, group) {
    var lines = (group && group.lines) || [];
    return '<div class="hz-ml-col"><h5>' + esc(title) + '</h5>' + lines.map(function (l) {
      return '<div class="hz-ml-line t-' + esc(l.tone || 'info') + '"><i class="hz-dot"></i><div><b>' + esc(l.label) + '</b> ' + esc(l.text) + '</div></div>';
    }).join('') + '</div>';
  }
  function renderMultiLaw() {
    var box = $('hzMultiLaw'); if (!box) return;
    var uniq = state.mlUnique || [];
    if (!uniq.length) { box.innerHTML = '<div class="hz-empty">품목을 입력하면 각 물질의 화관법 · 화평법 · 산안법 해당 여부를 여기에 표시합니다.</div>'; return; }
    var h = '<div class="hz-ml-intro">물질별 규제 확인 결과입니다. 내장 DB(' + ((state.chemMeta && state.chemMeta.full) || 0) + '종)와 KReACH 확장 DB(' + ((state.chemMeta && state.chemMeta.extra) || 148) + '종)를 먼저 찾고, 없으면 KReACH 실시간 조회 결과를 채웁니다. KReACH에서도 확인되지 않는 산안법 세부 항목·지정 여부는 <b>확인 필요</b>로 표시합니다.</div>';
    uniq.forEach(function (u) {
      if (u.pending) {
        h += '<div class="hz-ml-item"><div class="hz-ml-head"><span class="hz-ml-name">' + esc(u.name) + '</span><span class="hz-ml-pending">KReACH 화학물질정보처리시스템 실시간 조회 중…</span></div></div>';
        return;
      }
      var ml = u.ml || Core.evaluateMultiLaw(u.name, { entry: null });
      h += '<div class="hz-ml-item" data-query="' + esc(u.name) + '">' +
        '<div class="hz-ml-head"><span class="hz-ml-name">' + esc(u.name) + '</span>' +
          (ml.ko && ml.ko !== u.name ? '<span class="hz-ml-cas">→ ' + esc(ml.ko) + '</span>' : '') +
          (ml.cas ? '<span class="hz-ml-cas hz-mono">CAS ' + esc(ml.cas) + '</span>' : '') +
          srcBadge(u) +
          (u.count > 1 ? '<span class="hz-badge hz-b-no">' + u.count + '행</span>' : '') +
          '<span class="hz-ml-src">' + (u.sourceHint ? '<span class="hz-ml-cas">' + esc(u.sourceHint) + '</span>' : '') +
          '<button class="hz-btn hz-btn-sm" type="button" data-chem-open="' + esc(u.name) + '">화학물질 규제·MSDS 탭에서 상세 보기</button></span>' +
        '</div>' +
        (ml.notes && ml.notes.length ? '<div class="hz-ml-note">' + esc(ml.notes.join(' ')) + '</div>' : '') +
        (u.failed ? '<div class="hz-ml-note">KReACH 실시간 조회에 실패했습니다. 네트워크를 확인하거나 「미확인 물질 다시 조회」를 눌러 주세요 — 확인 필요.</div>' : '') +
        (u.notFound ? '<div class="hz-ml-note">KReACH 화학물질정보처리시스템과 PubChem에서 확인되지 않았습니다. CAS 번호나 정확한 물질명으로 다시 확인하세요 — 확인 필요.</div>' : '') +
        '<div class="hz-ml-grid">' +
          mlColHtml('화관법 (화학물질관리법)', ml.hwaryung) +
          mlColHtml('화평법 (화학물질의 등록 및 평가 등에 관한 법률)', ml.hwapyeong) +
          mlColHtml('산업안전보건법', ml.sanan) +
        '</div>' +
      '</div>';
    });
    box.innerHTML = h;
    var st = $('hzMlStatus');
    if (st) {
      var pend = uniq.filter(function (u) { return u.pending; }).length;
      var unk = uniq.filter(function (u) { return !u.pending && (!u.ml || u.ml.status === 'unknown'); }).length;
      if (state.chemLoadState !== 'done') { st.className = 'hz-badge hz-b-no'; st.textContent = '내장 DB 불러오는 중…'; }
      else if (pend) { st.className = 'hz-badge hz-b-warn'; st.textContent = '실시간 조회 중 ' + pend + '건'; }
      else if (unk) { st.className = 'hz-badge hz-b-unknown'; st.textContent = '확인 필요 ' + unk + '건'; }
      else { st.className = 'hz-badge hz-b-ok'; st.textContent = '확인 완료 ' + uniq.length + '물질'; }
    }
  }
  function computeMultiLaw(res) {
    var idx = state.chemIndex;
    var seen = {}, uniq = [];
    res.rows.forEach(function (r) {
      if (!r.name) return;
      var key = Core.norm(r.name); if (!key) return;
      if (!seen[key]) { seen[key] = { key: key, name: r.name, uids: [], rows: [], count: 0 }; uniq.push(seen[key]); }
      seen[key].uids.push(r.input.__uid); seen[key].rows.push(r); seen[key].count++;
    });
    var queue = [];
    uniq.forEach(function (u) {
      var entry = idx ? Core.lookupChem(u.name, idx) : null;
      if (!entry && u.rows[0] && u.rows[0].chem) entry = idx ? Core.lookupChem(u.rows[0].chem, idx) : null;
      if (!entry) entry = liveCacheGet(u.key) || (u.rows[0] && u.rows[0].chem ? liveCacheGet(Core.norm(u.rows[0].chem)) : null);
      if (entry) {
        u.ml = Core.evaluateMultiLaw(u.name, { entry: entry });
      } else if (state.livePending[u.key]) {
        u.pending = true;
      } else if (state.liveUnknown[u.key]) {
        u.ml = Core.evaluateMultiLaw(u.name, { entry: null }); u.notFound = true;
      } else if (state.liveFail[u.key]) {
        u.ml = Core.evaluateMultiLaw(u.name, { entry: null }); u.failed = true;
      } else if (idx) {
        u.pending = true; queue.push({ key: u.key, name: u.name, chem: (u.rows[0] && u.rows[0].chem) || u.name });
      } else {
        u.ml = Core.evaluateMultiLaw(u.name, { entry: null });
      }
    });
    state.mlUnique = uniq;
    state.mlByUid = {};
    uniq.forEach(function (u) {
      u.uids.forEach(function (uid) { state.mlByUid[uid] = u.ml || null; });
    });
    if (queue.length && !state.liveBusy) kickLive(queue);
  }
  function kickLive(queue) {
    if (!window.fetch || location.protocol === 'file:') {
      queue.forEach(function (q) { state.liveFail[q.key] = Date.now(); });
      return;
    }
    queue.forEach(function (q) { state.livePending[q.key] = 1; });
    state.liveBusy = true;
    var chunks = [];
    for (var i = 0; i < queue.length; i += 20) chunks.push(queue.slice(i, i + 20));
    (function run() {
      var ci = 0;
      function next() {
        if (ci >= chunks.length) return Promise.resolve();
        var chunk = chunks[ci++];
        return fetch('/api/chem-search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: chunk.map(function (c) { return { name: c.chem || c.name }; }) }) })
          .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then(function (data) {
            if (!data || !data.ok) throw new Error('응답 오류');
            var byInput = {};
            (data.results || []).forEach(function (res) { byInput[Core.norm(res.input)] = res; });
            chunk.forEach(function (c) {
              var res = byInput[Core.norm(c.chem || c.name)] || null;
              if (res) {
                var entry = Core.apiResultToEntry(res);
                if (entry) { liveCacheSet(c.key, entry); if (c.chem && c.chem !== c.name) liveCacheSet(Core.norm(c.chem), entry); }
                else { state.liveUnknown[c.key] = Date.now(); }
              } else { state.liveFail[c.key] = Date.now(); }
              delete state.livePending[c.key];
            });
          })
          .catch(function () { chunk.forEach(function (c) { state.liveFail[c.key] = Date.now(); delete state.livePending[c.key]; }); })
          .then(next);
      }
      return next();
    })().then(function () {
      state.liveBusy = false;
      if (state.res) { computeMultiLaw(state.res); renderMultiLaw(); }
    });
  }
  function refreshLive() {
    state.liveFail = {}; state.livePending = {}; state.liveEntries = {}; state.liveUnknown = {};
    try { localStorage.removeItem(LS_CHEM_CACHE); } catch (e) { /* ignore */ }
    if (state.res) { computeMultiLaw(state.res); renderMultiLaw(); }
    toast('미확인 물질을 KReACH에서 다시 조회합니다.');
  }
  function openChemDetail(name) {
    try { if (window.HU && window.HU.go) window.HU.go('chem'); } catch (e) { /* ignore */ }
    setTimeout(function () {
      var inp = document.getElementById('chemInput');
      if (inp) { inp.value = name; try { inp.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { /* ignore */ } }
      try { if (window.HC && window.HC.search) window.HC.search([name]); } catch (e) { /* ignore */ }
    }, 380);
  }

  /* ============================================================
     법규 확인 섹션
     ============================================================ */
  function renderLegalRefs() {
    var box = $('hzLegalRefs'); if (!box) return;
    box.innerHTML = CAT.LEGAL_REFS.map(function (r) {
      return '<div class="hz-ref"><h4>' + esc(r.title) + '</h4><div class="hz-ref-basis">' + esc(r.basis) + '</div><p>' + esc(r.summary) + '</p><a href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer">법령 원문 보기 ↗</a></div>';
    }).join('');
  }

  /* ============================================================
     업로드 · 매핑 · 양식
     ============================================================ */
  var MAPPING_FIELDS = [
    { key: 'ignore', label: '— 무시 —' }, { key: 'name', label: '품목명 (필수)' }, { key: 'qty', label: '수량' }, { key: 'unit', label: '단위' },
    { key: 'threshold', label: '지정수량' }, { key: 'thresholdUnit', label: '지정수량 단위' }, { key: 'clsHint', label: '유별 힌트' },
    { key: 'solubility', label: '성상·세부품명' }, { key: 'density', label: '밀도(kg/L)' }, { key: 'facility', label: '제조소등' },
    { key: 'facilityId', label: '제조소등 명칭·허가번호' },
    { key: 'location', label: '보관장소' }, { key: 'note', label: '비고' }
  ];
  function setUploadMsg(msg, err) {
    var el = $('hzUploadMsg'); if (!el) return;
    el.textContent = msg || '';
    el.className = 'hz-upload-msg' + (err ? ' is-err' : '');
  }
  function loadSheetJs() {
    if (window.XLSX) return Promise.resolve(true);
    return new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
      s.async = true;
      var done = false;
      function finish(ok) { if (done) return; done = true; resolve(ok && !!window.XLSX); }
      s.onload = function () { finish(true); };
      s.onerror = function () { finish(false); };
      setTimeout(function () { finish(!!window.XLSX); }, 7000);
      document.head.appendChild(s);
    });
  }
  function readFileTable(file) {
    var ext = (String(file.name || '').split('.').pop() || '').toLowerCase();
    return file.arrayBuffer().then(function (buf) {
      if (ext === 'xlsx' || ext === 'xlsm') {
        return Xlsx.readXlsx(buf).then(function (wb) {
          if (!wb.sheets.length) throw new Error('시트를 찾지 못했습니다.');
          return { sheet: wb.sheets[0].name, rows: wb.sheets[0].rows, note: wb.sheets.length > 1 ? '시트 ' + wb.sheets.length + '개 중 첫 번째 시트를 읽었습니다: ' + wb.sheets[0].name : '' };
        });
      }
      if (ext === 'xls') {
        return loadSheetJs().then(function (ok) {
          if (!ok) throw new Error('구형 .xls는 브라우저에서 읽을 수 없습니다. Excel에서 .xlsx 또는 CSV로 저장한 뒤 올려 주세요.');
          var wb = window.XLSX.read(new Uint8Array(buf), { type: 'array' });
          var ws = wb.Sheets[wb.SheetNames[0]];
          var rows = window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
          return { sheet: wb.SheetNames[0], rows: rows, note: '' };
        });
      }
      var text = Xlsx.decodeCsvBuffer(buf);
      return { sheet: 'CSV', rows: Xlsx.parseCsv(text), note: '' };
    });
  }
  function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    setUploadMsg('파일을 읽는 중…');
    var tables = [], errors = [];
    (function seq(i) {
      if (i >= files.length) return Promise.resolve();
      var f = files[i];
      if (f.size > 20 * 1024 * 1024) { errors.push(f.name + ': 20MB를 초과합니다.'); return seq(i + 1); }
      return readFileTable(f).then(function (t) {
        t.file = f.name; tables.push(t); return seq(i + 1);
      }).catch(function (e) { errors.push(f.name + ': ' + (e && e.message ? e.message : e)); return seq(i + 1); });
    })(0).then(function () {
      if (!tables.length) { setUploadMsg(errors.join(' / ') || '읽을 수 있는 파일이 없습니다.', true); return; }
      var base = tables[0];
      var all = base.rows.slice();
      var hIdx = Core.findHeaderRow(base.rows).idx;
      var h1 = Core.mapHeaders(base.rows[hIdx] || []).map(function (x) { return x.field; }).join(',');
      tables.slice(1).forEach(function (t) {
        var rr = t.rows.slice();
        var hi = Core.findHeaderRow(rr).idx;
        var h2 = Core.mapHeaders(rr[hi] || []).map(function (x) { return x.field; }).join(',');
        if (hi === hIdx && h2 === h1) rr = rr.slice(hi + 1);
        all = all.concat(rr);
      });
      hIdx = Core.findHeaderRow(all).idx;
      var header = all[hIdx] || [];
      var mapped = Core.mapHeaders(header);
      state.upload = {
        file: base.file, sheet: base.sheet, rows: all, headerIndex: hIdx, files: tables.length,
        fields: mapped.map(function (m) { return m.field; }),
        unitHints: mapped.map(function (m) { return m.unitHint || ''; })
      };
      renderMapping();
      var n = Math.max(0, all.length - hIdx - 1);
      var msg = base.file + (tables.length > 1 ? ' 외 ' + (tables.length - 1) + '개' : '') + ' — 데이터 ' + n + '행을 읽었습니다' + (n > MAX_ROWS ? ' (최대 ' + MAX_ROWS + '행 반영 — ' + (n - MAX_ROWS) + '행은 잘림 예정)' : '') + '. 아래 컬럼 매핑을 확인한 뒤 「표에 반영」을 눌러 주세요.';
      if (base.note) msg += ' (' + base.note + ')';
      if (errors.length) msg += ' / 제외: ' + errors.join(' / ');
      setUploadMsg(msg, (errors.length > 0 && !n) || n > MAX_ROWS);
    });
  }
  function renderMapping() {
    var u = state.upload; var box = $('hzMapping'); if (!box) return;
    if (!u) { box.classList.add('hz-hidden'); box.innerHTML = ''; return; }
    var header = u.rows[u.headerIndex] || [];
    var dataRows = u.rows.slice(u.headerIndex + 1).filter(function (r) { return r && r.some(function (c) { return String(c == null ? '' : c).trim() !== ''; }); });
    var h = '<h4>컬럼 매핑 — ' + esc(u.file) + '</h4><div class="hz-map-sub">헤더 ' + (u.headerIndex + 1) + '행 기준 · 데이터 ' + dataRows.length + '행' +
      (dataRows.length > MAX_ROWS ? ' · <b style="color:#b91c1c">최대 ' + MAX_ROWS + '행까지만 반영됩니다 — ' + (dataRows.length - MAX_ROWS) + '행은 잘립니다. 나눠 올려 주세요.</b>' : '') +
      '. 헤더가 다르면 아래에서 맞는 항목으로 바꿔 주세요.</div><div class="hz-map-grid">';
    header.forEach(function (hname, i) {
      var samples = [];
      for (var r = 0; r < Math.min(dataRows.length, 4) && samples.length < 2; r++) {
        var v = dataRows[r][i];
        if (v != null && String(v).trim() !== '') samples.push(String(v).trim());
      }
      h += '<div class="hz-map-col"><div class="hz-map-head" title="' + esc(hname) + '">' + esc(hname || ('(열 ' + (i + 1) + ')')) + '</div><div class="hz-map-sample">예: ' + esc(samples.join(', ') || '—') + '</div>' +
        '<select data-map-col="' + i + '" aria-label="컬럼 매핑">' + MAPPING_FIELDS.map(function (f) { return '<option value="' + f.key + '"' + (u.fields[i] === f.key ? ' selected' : '') + '>' + esc(f.label) + '</option>'; }).join('') + '</select></div>';
    });
    h += '</div><div class="hz-map-actions"><button class="hz-btn hz-btn-accent" type="button" id="hzMapReplace">표를 이 파일로 교체</button>' +
      '<button class="hz-btn hz-btn-primary" type="button" id="hzMapAppend">현재 표에 추가</button>' +
      '<button class="hz-btn" type="button" id="hzMapCancel">취소</button></div>';
    box.innerHTML = h;
    box.classList.remove('hz-hidden');
    box.querySelectorAll('select[data-map-col]').forEach(function (sel) {
      sel.onchange = function () { state.upload.fields[+sel.getAttribute('data-map-col')] = sel.value; };
    });
    $('hzMapReplace').onclick = function () { applyMapping('replace'); };
    $('hzMapAppend').onclick = function () { applyMapping('append'); };
    $('hzMapCancel').onclick = function () { state.upload = null; renderMapping(); setUploadMsg('업로드를 취소했습니다.'); };
  }
  function applyMapping(mode) {
    var u = state.upload; if (!u) return;
    if (u.fields.indexOf('name') < 0) { toast('「품목명」에 해당하는 컬럼을 하나 지정해 주세요.', 'warn'); return; }
    var makeRows = Core.rowsFromTable(u.rows, u.fields, { headerIndex: u.headerIndex });
    if (!makeRows.length) { toast('반영할 데이터 행이 없습니다.', 'warn'); return; }
    var addedAll = makeRows.map(function (r) { r.__uid = newUid(); return sanitizeImportRow(r); });
    var existing = mode === 'replace' ? 0 : state.rows.length;
    var lim = Core.applyImportLimit(existing, addedAll.length, MAX_ROWS);
    var added = addedAll.slice(0, lim.keptRows);
    if (mode === 'replace') state.rows = added; else state.rows = state.rows.concat(added);
    /* 잘림 기록: 한 행이라도 누락되면 파일명·전체 행·반영 행·누락 행을 고정하고 내보내기를 잠근다 */
    if (lim.truncated) {
      var prevDropped = (state.truncation && state.truncation.droppedRows) || 0;
      state.truncation = {
        file: u.file, mode: mode, maxRows: MAX_ROWS,
        incomingRows: lim.incomingRows, keptRows: lim.keptRows,
        droppedRows: lim.droppedRows + prevDropped,
        at: new Date().toISOString()
      };
    } else if (mode === 'replace') {
      state.truncation = null;
    }
    state.upload = null; renderMapping();
    renderRows(); recalc();
    var res = state.res;
    var auto = res ? res.rows.filter(function (r) { return r.status === 'ok' && r.cls != null; }).length : 0;
    var need = res ? res.rows.filter(function (r) { return Core.isIssueRow(r); }).length : 0;
    if (lim.truncated) {
      var tm = '업로드 ' + lim.incomingRows + '행 중 ' + lim.keptRows + '행만 반영되었고 ' + lim.droppedRows + '행이 잘렸습니다(미반영, 최대 ' + MAX_ROWS + '행). 잘린 데이터로는 결과 내보내기가 잠깁니다 — 파일을 ' + MAX_ROWS + '행 이하로 나눠 교체 업로드해 전체를 반영하세요. 지금 표 ' + state.rows.length + '행(자동 분류 ' + auto + ' · 확인 필요 ' + need + ')';
      setUploadMsg(tm, true);
      toast('데이터 잘림 — ' + lim.droppedRows + '행 미반영, 결과 내보내기 잠김', 'err');
    } else if (state.truncation) {
      var tm2 = lim.keptRows + '행을 ' + (mode === 'replace' ? '표에 반영(교체)' : '표에 추가') + '했습니다. 단, 이전에 잘린 업로드 기록(미반영 ' + state.truncation.droppedRows + '행)이 남아 있어 결과 내보내기는 계속 잠깁니다 — 전체를 ' + MAX_ROWS + '행 이하로 나눠 교체 업로드해 주세요.';
      setUploadMsg(tm2, true);
      toast('이전 잘림 기록 잔여 — 내보내기 잠김 유지', 'err');
    } else {
      setUploadMsg(lim.keptRows + '행을 ' + (mode === 'replace' ? '표에 반영(교체)' : '표에 추가') + '했습니다. 자동 분류 ' + auto + '건 · 확인 필요 ' + need + '건');
      toast(lim.keptRows + '행 반영 — 자동 분류 ' + auto + '건, 확인 필요 ' + need + '건');
    }
  }
  function sanitizeImportRow(r) {
    var o = blankRow(r.facility || '');
    o.name = r.name || ''; o.qty = r.qty === '' ? '' : r.qty; o.unit = r.unit || '';
    o.threshold = r.threshold === '' || r.threshold == null ? '' : r.threshold;
    o.thresholdUnit = r.thresholdUnit || ''; o.density = r.density === '' || r.density == null ? '' : r.density;
    o.classHint = r.classHint || ''; o.solubility = r.solubility || ''; o.facilityId = r.facilityId || ''; o.location = r.location || ''; o.note = r.note || '';
    return o;
  }

  /* ---------------- 양식/보고서 내려받기 ---------------- */
  function downloadBlob(blob, filename) {
    var a = document.createElement('a');
    var url = URL.createObjectURL(blob);
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 1200);
  }
  function dateStamp() { var d = new Date(); function p(n) { return (n < 10 ? '0' : '') + n; } return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()); }
  function downloadSampleXlsx() {
    var sheets = [
      { name: '업로드_양식', rows: [Core.TEMPLATE_HEADERS].concat(Core.TEMPLATE_ROWS), colWidths: [20, 8, 24, 10, 8, 10, 14, 12, 14, 20, 24] },
      { name: '작성안내', header: false, colWidths: [96], rows: [
        ['HSE-Hub 위험물 지정수량 계산기 — 업로드 양식 작성 안내'],
        [''],
        ['1. 품목명만 입력해도 시행령 별표 1 대표 품목·별칭으로 유별과 지정수량이 자동 분류됩니다.'],
        ['2. 지정수량 열은 비워 두면 법령값 자동 적용, 직접 입력하면 입력값을 우선 사용합니다.'],
        ['3. 단위: kg, g, t, L, mL, kL, m³ (예: 수량 1.5 t → 1,500 kg)'],
        ['4. 제조소등: ' + CAT.FACILITIES.map(function (f) { return f.key; }).join(', ')],
        ['5. 수량 단위(kg/L)와 지정수량 단위가 다르면 밀도(kg/L)를 입력하세요(예: 톨루엔 0.87 kg/L).'],
        ['6. 유별·성상·세부품명은 참고용입니다. 품목명이 사전에 없을 때 분류 힌트로 사용합니다.'],
        ['7. 헤더 이름이 달라도 업로드 후 화면에서 컬럼을 직접 매핑할 수 있습니다.'],
        ['8. 파일은 서버로 전송되지 않고 브라우저에서만 처리됩니다.']
      ] }
    ];
    downloadBlob(new Blob([Xlsx.buildXlsx(sheets)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'HSE-Hub_위험물_지정수량_업로드양식.xlsx');
    toast('샘플 Excel 양식을 내려받았습니다.');
  }
  function downloadSampleCsv() {
    var text = '\uFEFF' + Xlsx.rowsToCsv([Core.TEMPLATE_HEADERS].concat(Core.TEMPLATE_ROWS));
    downloadBlob(new Blob([text], { type: 'text/csv;charset=utf-8;' }), 'HSE-Hub_위험물_지정수량_업로드양식.csv');
    toast('샘플 CSV 양식을 내려받았습니다. (UTF-8 BOM)');
  }
  function multiLawMapForReport(res) {
    var map = {};
    res.rows.forEach(function (r) { var m = state.mlByUid[r.input.__uid]; if (m) map[r.index] = m; });
    return map;
  }
  function exportXlsx() {
    if (!state.res) return;
    if (state.truncation) { toast('잘린 업로드 데이터(미반영 ' + state.truncation.droppedRows + '행)로는 결과를 내보낼 수 없습니다 — 파일을 나눠 전체를 반영해 주세요.', 'err'); return; }
    var sheets;
    try { sheets = Core.buildReportSheets(state.res, multiLawMapForReport(state.res), { generatedAt: new Date().toLocaleString('ko-KR') }); }
    catch (e) { toast((e && e.message) || '보고서를 만들 수 없습니다.', 'err'); return; }
    var u8 = Xlsx.buildXlsx(sheets);
    downloadBlob(new Blob([u8], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'HSE-Hub_위험물_지정수량_판정_' + dateStamp() + '.xlsx');
    toast('결과 Excel(.xlsx)을 내려받았습니다. (요약·품목별·유별·제조소등별·혼재 점검·다법규)');
  }
  function exportCsv() {
    if (!state.res) return;
    if (state.truncation) { toast('잘린 업로드 데이터(미반영 ' + state.truncation.droppedRows + '행)로는 결과를 내보낼 수 없습니다 — 파일을 나눠 전체를 반영해 주세요.', 'err'); return; }
    var text;
    try { text = '\uFEFF' + Core.buildCsvReport(state.res, multiLawMapForReport(state.res), { generatedAt: new Date().toLocaleString('ko-KR') }); }
    catch (e) { toast((e && e.message) || '보고서를 만들 수 없습니다.', 'err'); return; }
    downloadBlob(new Blob([text], { type: 'text/csv;charset=utf-8;' }), 'HSE-Hub_위험물_지정수량_판정_' + dateStamp() + '.csv');
    toast('결과 CSV를 내려받았습니다. (UTF-8 BOM — Excel 한글 정상)');
  }

  /* ============================================================
     전체 계산 · 보기 전환
     ============================================================ */
  function recalc() {
    if (!state.loaded) return;
    var res = Core.evaluateAll(state.rows);
    state.res = res;
    refreshRowComputed(res);
    renderSummary(res);
    renderClassView(res);
    renderFacilityView(res);
    renderMixingView(res);
    var mc = $('hzMixCount'); if (mc) mc.textContent = String(res.mixing.prohibitCount);
    if (state.chemLoadState === 'done') computeMultiLaw(res);
    renderMultiLaw();
    saveState();
  }
  function setView(view) {
    state.view = view;
    var tabs = document.querySelectorAll('#hzViewTabs .hz-vtab');
    tabs.forEach(function (b) { b.classList.toggle('is-on', b.getAttribute('data-view') === view); b.setAttribute('aria-selected', b.getAttribute('data-view') === view ? 'true' : 'false'); });
    $('hzViewClass').classList.toggle('hz-hidden', view !== 'class');
    $('hzViewFacility').classList.toggle('hz-hidden', view !== 'facility');
    $('hzViewMixing').classList.toggle('hz-hidden', view !== 'mixing');
    saveState();
  }

  function bindEvents() {
    var list = $('hzRowList');
    list.addEventListener('input', onRowEdit);
    list.addEventListener('change', onRowChange);
    list.addEventListener('click', function (e) {
      var del = e.target.closest && e.target.closest('.hz-del');
      if (del) { var host = del.closest('.hz-row'); if (host) removeRow(host.getAttribute('data-uid')); }
    });
    $('hzAddRow').onclick = addRow;
    $('hzClearRows').onclick = clearRows;
    $('hzViewTabs').addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.hz-vtab'); if (b) setView(b.getAttribute('data-view'));
    });
    $('hzPickBtn').onclick = function () { $('hzFileInput').click(); };
    $('hzFileInput').addEventListener('change', function (e) { handleFiles(e.target.files); e.target.value = ''; });
    var drop = $('hzDrop');
    ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); drop.classList.add('is-over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); drop.classList.remove('is-over'); }); });
    drop.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files); });
    $('hzSampleXlsx').onclick = downloadSampleXlsx;
    $('hzSampleCsv').onclick = downloadSampleCsv;
    $('hzMlRefresh').onclick = refreshLive;
    $('hzMultiLawCard').addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-chem-open]');
      if (b) openChemDetail(b.getAttribute('data-chem-open'));
    });
    /* 페이지 어디서든 드래그한 파일이 브라우저에서 열리지 않도록(패널 위 drop만 처리) */
    root.addEventListener('dragover', function (e) { e.preventDefault(); });
    root.addEventListener('drop', function (e) { e.preventDefault(); });
  }

  /* ============================================================
     부팅
     ============================================================ */
  function boot() {
    if (state.loaded) return;
    root = document.getElementById('hazmatCalcRoot');
    if (!root) return;
    buildSkeleton();
    loadState();
    bindEvents();
    setView(state.view);
    state.loaded = true;
    renderRows();
    recalc();
    loadChemDb();
  }

  window.HHC = {
    boot: boot,
    addRow: addRow,
    clearRows: clearRows,
    recalc: recalc,
    setView: setView,
    state: state,
    /* 테스트·연동용 */
    _handleFiles: handleFiles,
    _exportXlsx: exportXlsx,
    _exportCsv: exportCsv,
    _openChem: openChemDetail
  };
})();
