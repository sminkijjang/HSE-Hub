/* Issue #34 — 사전 구축 참고 DB Batch 1·2 (30종 · 240위험 · 720감소대책) 조회·선택 모듈
 *
 * - 데이터: js/jsa-risk-db-data.js (window.JSARiskDbData — Batch 1 10종 + Batch 2 20종, 4대 업종군)
 * - JSA 첫 화면의 접이식 「사전 구축 참고 DB 30종」 영역(#refRiskDbBox)에서 업종군 필터(4군)·검색(KSIC 5자리 코드/
 *   업종명/작업명/레코드 ID)으로 찾아, 「JSA 표로 불러오기」로 ③ 검토·편집의 전/중/후 3단계 작업표에 적재한다.
 * - 화면·불러온 문서 모두 「사전 구축 참고 DB (현장 검토 전 · 초안)」·HOLD 를 분명히 표시하고,
 *   낮음 등급을 자동으로 허용·확정하는 표현을 쓰지 않는다(등급은 초안 우선순위 참고값이며 허용·수용 판정 아님).
 * - 로컬 정적 데이터만 사용한다(AI·네트워크 호출 0 · fetch/XHR 0). 불러오기 자체도 로컬 DOM 작업만 한다.
 * - 기존 참고 시나리오 카탈로그 20종(#refCatalogBox)·JSA 로직은 건드리지 않는다(이 모듈은 자기 영역 DOM 만 조작).
 */
(function (g) {
  'use strict';
  var D = g.JSARiskDbData;
  var doc = g.document || null;
  if (!D || !doc) return;

  var PHASES = [
    { key: '전', label: '1. 작업전 (전)' },
    { key: '중', label: '2. 작업시 (중)' },
    { key: '후', label: '3. 작업종료 후 (후)' }
  ];
  var GRADE_NOTE = {
    '낮음': '낮음 — 초안 잠정값(현장 확인 필요)',
    '보통': '보통 — 초안 우선순위(현장 확인 필요)',
    '높음': '높음 — 초안 우선순위(현장 확인 필요)'
  };
  var ledger = {};
  (D.records || []).forEach(function (r) { ledger[r.id] = r; });
  var sourcesById = {};
  (D.sources || []).forEach(function (s) { sourcesById[s.sourceId] = s; });

  var state = { group: 'all', query: '', rendered: false };
  var els = {};
  var mounted = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;';
    });
  }
  function trim(s) { return String(s == null ? '' : s).replace(/^\s+|\s+$/g, ''); }
  function groupIdOf(rec) {
    var m = String(rec.industryGroup || '').match(/^\s*([0-9]+)/);
    return m ? m[1] : '';
  }
  function ksicText(rec) {
    var k = rec.ksic || {};
    return (k.code || '') + ' ' + (k.name || '');
  }
  function recordSources(rec) {
    var out = [];
    (rec.evidenceSourceIds || []).forEach(function (id) {
      if (sourcesById[id]) out.push(sourcesById[id]);
    });
    return out;
  }
  function searchBlob(rec) {
    var parts = [rec.id, rec.batch, rec.industryGroup, rec.industry, rec.title, rec.workType, rec.summary,
      (rec.ksic || {}).code, (rec.ksic || {}).name, (rec.ksic || {}).path];
    (rec.primaryTags || []).concat(rec.ancillaryTags || []).forEach(function (t) { parts.push(t); });
    (rec.risks || []).forEach(function (r) { parts.push(r.hazard, r.consequence, r.holdCondition); });
    return parts.join(' ').toLowerCase();
  }
  var BLOBS = {};
  (D.records || []).forEach(function (r) { BLOBS[r.id] = searchBlob(r); });

  function filtered() {
    var q = trim(state.query).toLowerCase();
    var codeOnly = /^[0-9]{5}$/.test(q);
    return (D.records || []).filter(function (rec) {
      if (state.group !== 'all' && groupIdOf(rec) !== state.group) return false;
      if (!q) return true;
      var k = rec.ksic || {};
      /* 5자리 KSIC 코드를 정확히 입력하면 그 세세분류 코드의 레코드만 보여 준다(요약·근거 문장의 숫자 오매칭 방지) */
      if (codeOnly) return String(k.code || '') === q;
      if (BLOBS[rec.id].indexOf(q) >= 0) return true;
      if (String(k.code || '').indexOf(q) >= 0 || String(k.name || '').toLowerCase().indexOf(q) >= 0) return true;
      if (String(rec.id || '').toLowerCase().indexOf(q) >= 0) return true;
      if (String(rec.title || '').toLowerCase().indexOf(q) >= 0) return true;
      if (String(rec.workType || '').toLowerCase().indexOf(q) >= 0) return true;
      return false;
    });
  }

  function legalShort(inst) {
    var s = String(inst || '');
    if (s.indexOf('산업안전보건기준에 관한 규칙') >= 0) return '안전보건기준규칙';
    if (s.indexOf('산업안전보건법 시행규칙') >= 0) return '산안법 시행규칙';
    if (s.indexOf('산업안전보건법') >= 0) return '산안법';
    return s;
  }
  function srcLink(s) {
    var label = (s.publisher ? '<span class="rdb-dim">' + esc(s.publisher) + '</span> · ' : '') +
      esc(s.title || s.sourceId || '') + (s.identifier ? ' <span class="rdb-dim">(' + esc(s.identifier) + ')</span>' : '');
    if (s.url) return '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    return label;
  }
  function legalRefHtml(lr) {
    var txt = esc(legalShort(lr.instrument)) + ' ' + esc(lr.article || '') + (lr.title ? ' (' + esc(lr.title) + ')' : '');
    if (lr.url) return '<a href="' + esc(lr.url) + '" target="_blank" rel="noopener noreferrer">' + txt + '</a>';
    return txt;
  }
  function phaseCounts(rec) {
    var c = { '전': 0, '중': 0, '후': 0 };
    (rec.risks || []).forEach(function (r) { if (c[r.phaseScope] != null) c[r.phaseScope]++; });
    return c;
  }

  function cardHtml(rec) {
    var pc = phaseCounts(rec);
    var k = rec.ksic || {};
    return '<article class="cat-card rdb-card" data-rdb-card="' + esc(rec.id) + '" data-rdb-ksic="' + esc(k.code || '') + '" data-rdb-group="' + esc(groupIdOf(rec)) + '">' +
      '<div class="cat-card-head">' +
        '<span class="cat-tag cat-tag-sel" data-rdb-ksic-badge="1">KSIC ' + esc(k.code || '') + ' ' + esc(k.name || '') + '</span>' +
        '<span class="cat-tag">' + esc(rec.batch || '') + '</span>' +
        '<span class="cat-tag cat-tag-anc">사전 구축 참고 DB · 초안 · HOLD</span>' +
      '</div>' +
      '<h4 class="cat-title rdb-title">' + esc(rec.id) + ' · ' + esc(rec.title || '') + '</h4>' +
      '<p class="cat-meta">업종군 ' + esc(rec.industryGroup || '') + ' · 업종 ' + esc(rec.industry || '') + ' · 작업유형 ' + esc(rec.workType || '') + '</p>' +
      '<p class="cat-summary">' + esc(rec.summary || '') + '</p>' +
      '<p class="cat-count">3단계(전 ' + pc['전'] + ' · 중 ' + pc['중'] + ' · 후 ' + pc['후'] + ') · 위험요인 ' + (rec.risks || []).length + '건 · 감소대책 ' + (rec.counts && rec.counts.controls ? rec.counts.controls : 0) + '건 · 개정 ' + esc(rec.revision || '') + ' · ' + esc(rec.date || '') + '</p>' +
      '<p class="cat-src">공식 법령·KOSHA 기술지원규정·고용노동부 업종별 가이드 대조 초안 · 릴리(ChatGPT) 교차 검증 전(PENDING) · 현장 승인 아님(HOLD)</p>' +
      '<div class="rdb-btn-row">' +
        '<button type="button" class="cat-btn rdb-load" data-rdb-load="' + esc(rec.id) + '">JSA 표로 불러오기</button>' +
        '<button type="button" class="cat-btn" data-rdb-detail="' + esc(rec.id) + '" aria-expanded="false" aria-controls="rdbDetail-' + esc(rec.id) + '">전·중·후 위험·대책·법령 근거 보기</button>' +
      '</div>' +
      '<div class="rdb-detail-box" id="rdbDetail-' + esc(rec.id) + '" hidden></div>' +
    '</article>';
  }

  function detailHtml(rec) {
    var h = [];
    h.push('<p class="rdb-notice-line"><b>사전 구축 참고 DB (현장 검토 전 · 초안)</b> — 등급·점수는 초안 우선순위용 참고값이며 허용·수용 판정이 아닙니다. 현장 근로자 참여·현장 확인 후 사업장 기준으로 확정하세요(HOLD).</p>');
    h.push('<p class="cat-meta"><b>레코드</b> ' + esc(rec.id) + ' · ' + esc(rec.batch) + ' · 개정 ' + esc(rec.revision || '') + ' · 상태 ' + esc(rec.status || '') + ' · published=' + String(!!rec.published) + ' · approved=' + String(!!rec.approved) + '</p>');
    if (rec.scope) h.push('<p class="cat-meta"><b>적용 범위</b> ' + esc(rec.scope) + '</p>');
    if (rec.scopeExclusions && rec.scopeExclusions.length) h.push('<p class="cat-meta"><b>적용 제외</b> ' + rec.scopeExclusions.map(esc).join(' / ') + '</p>');
    if (rec.holdConditions && rec.holdConditions.length) {
      h.push('<p class="cat-meta"><b>HOLD 조건</b></p><ul class="rdb-legal">' + rec.holdConditions.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>');
    }
    PHASES.forEach(function (ph) {
      var list = (rec.risks || []).filter(function (r) { return r.phaseScope === ph.key; });
      if (!list.length) return;
      h.push('<p class="cat-phase-name">' + esc(ph.label) + ' · 위험 ' + list.length + '건</p>');
      list.forEach(function (r) {
        var gtxt = GRADE_NOTE[r.riskGrade] || (r.riskGrade ? r.riskGrade + ' — 초안 잠정값(현장 확인 필요)' : '');
        h.push('<div class="rdb-risk" data-rdb-risk="' + esc(r.riskId || '') + '">');
        h.push('<p class="rdb-risk-h">' + esc(r.hazard || '') + '</p>');
        if (r.consequence) h.push('<p class="rdb-line"><b>예상 결과</b> ' + esc(r.consequence) + '</p>');
        if (gtxt) h.push('<p class="rdb-line"><span class="rdb-grade">' + esc(gtxt) + '</span> ' + (r.riskScore != null ? '점수 참고 ' + esc(r.riskScore) : '') + '</p>');
        if (r.controls && r.controls.length) {
          h.push('<ol class="rdb-controls">' + r.controls.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ol>');
        }
        if (r.holdCondition) h.push('<p class="rdb-line cat-cond">' + esc(r.holdCondition) + '</p>');
        if (r.contextQuestion) h.push('<p class="rdb-line"><b>현장 확인 질문</b> ' + esc(r.contextQuestion) + '</p>');
        if (r.legalRefs && r.legalRefs.length) {
          h.push('<ul class="rdb-legal">' + r.legalRefs.map(function (lr) { return '<li>' + legalRefHtml(lr) + '</li>'; }).join('') + '</ul>');
        }
        h.push('</div>');
      });
    });
    var srcs = recordSources(rec);
    if (srcs.length) {
      h.push('<p class="cat-meta rdb-src"><b>공식 출처</b></p><ul class="rdb-legal">' + srcs.map(function (s) { return '<li>' + srcLink(s) + '</li>'; }).join('') + '</ul>');
    }
    h.push('<p class="cat-meta"><b>참고</b> 교차 검증: ' + esc(rec.lilyCrossVerification && rec.lilyCrossVerification.status ? rec.lilyCrossVerification.status : 'PENDING') + ' (' + esc((rec.lilyCrossVerification && rec.lilyCrossVerification.issueRef) || '') + ') · 사전 구축 참고 DB이므로 자동 적용·다운로드 없음 — 「JSA 표로 불러오기」 후 현장에 맞게 검토·수정하세요.</p>');
    return h.join('');
  }

  function groupChipsHtml() {
    var out = '<button type="button" class="cat-chip' + (state.group === 'all' ? ' is-on' : '') + '" data-rdb-group="all" aria-pressed="' + (state.group === 'all') + '">전체 <span class="rdb-dim">' + D.records.length + '종</span></button>';
    (D.industryGroups || []).forEach(function (gr) {
      var on = state.group === gr.id;
      out += '<button type="button" class="cat-chip' + (on ? ' is-on' : '') + '" data-rdb-group="' + esc(gr.id) + '" aria-pressed="' + on + '" title="' + esc(gr.name) + '">' + esc(gr.id) + '군 <span class="rdb-dim">' + esc(gr.count) + '종</span></button>';
    });
    return out;
  }

  function buildFilters() {
    els.filters.innerHTML =
      '<div><span class="cat-group-title">업종군 <span>(하나만 선택 · 4대 업종군)</span></span>' +
        '<div class="cat-chips" id="rdbGroups" role="group" aria-label="업종군 필터">' + groupChipsHtml() + '</div></div>' +
      '<div class="cat-query-wrap">' +
        '<label class="cat-small" for="rdbQuery">찾기</label>' +
        '<input id="rdbQuery" type="search" inputmode="search" autocomplete="off" placeholder="KSIC 코드·업종명·작업명·레코드 ID 검색 (예: 19210, 25914, 프레스, 고소작업대)" value="' + esc(state.query) + '">' +
      '</div>' +
      '<div class="cat-btn-row"><button type="button" class="cat-btn" id="rdbReset">검색·업종군 초기화</button>' +
        '<span class="cat-small" id="rdbGroupHint">업종군을 누르면 그 업종군의 레코드만 보여 줍니다. 업종군·KSIC 코드는 위험 수준을 뜻하지 않습니다.</span></div>';
  }

  function updateFilterState() {
    if (!els.filters) return;
    els.filters.querySelectorAll('[data-rdb-group]').forEach(function (b) {
      var on = b.getAttribute('data-rdb-group') === state.group;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var inp = doc.getElementById('rdbQuery');
    if (inp && inp.value !== state.query) inp.value = state.query;
  }

  function renderResults() {
    var list = filtered();
    els.results.innerHTML = list.length ? list.map(cardHtml).join('') : '';
    var grpLabel = state.group === 'all' ? '전체 업종군' : state.group + '군';
    var msg = '표시 ' + list.length + '/' + D.records.length + '종 · ' + grpLabel + (trim(state.query) ? ' · 검색어 “' + trim(state.query) + '”' : '') +
      ' · 위험 ' + list.reduce(function (n, r) { return n + (r.risks || []).length; }, 0) + '건 · 감소대책 ' + list.reduce(function (n, r) { return n + ((r.counts && r.counts.controls) || 0); }, 0) + '건';
    if (!list.length) msg += ' — 일치하는 레코드가 없습니다(KSIC 5자리 코드·작업명을 바꿔 보세요)';
    els.status.textContent = msg;
    if (els.listEl) els.listEl.setAttribute('data-rdb-visible', list.map(function (r) { return r.id; }).join(','));
  }

  function ensureRendered() {
    if (state.rendered) return;
    if (!els.filters || !els.results) return;
    state.rendered = true;
    buildFilters();
    updateFilterState();
    renderResults();
  }

  function setGroup(id) {
    ensureRendered();
    state.group = (id === 'all' || (D.industryGroups || []).some(function (gr) { return gr.id === id; })) ? id : 'all';
    updateFilterState();
    renderResults();
  }
  function setQuery(q) {
    ensureRendered();
    state.query = String(q == null ? '' : q);
    updateFilterState();
    renderResults();
  }
  function resetAll() {
    ensureRendered();
    state.group = 'all';
    state.query = '';
    updateFilterState();
    renderResults();
  }

  function findRecord(id) {
    return ledger[id] || null;
  }

  function metaInfoFor(rec) {
    var sources = recordSources(rec);
    return {
      notice: D.meta.notice,
      noticeFull: D.meta.noticeFull,
      dbRevision: D.meta.dataRevision,
      date: D.meta.date,
      corpusId: D.meta.corpusId,
      sourceNote: D.meta.sourceNote,
      sources: sources.map(function (s) { return { sourceId: s.sourceId, title: s.title, publisher: s.publisher, identifier: s.identifier, url: s.url }; }),
      legalFramework: D.meta.legalFramework || []
    };
  }

  function loadRecord(id) {
    var rec = findRecord(id);
    if (!rec) return false;
    var J = g.JSA;
    if (!J || typeof J.loadRiskDbRecord !== 'function') {
      if (els.status) els.status.textContent = 'JSA 편집 모듈을 불러오지 못해 참고 DB 문서를 열 수 없습니다.';
      return false;
    }
    var ok = J.loadRiskDbRecord(rec, metaInfoFor(rec));
    if (ok && els.status) {
      els.status.textContent = rec.id + ' (KSIC ' + (rec.ksic || {}).code + ' ' + (rec.ksic || {}).name + ')을 ③ 검토·편집에 불러왔습니다 — 사전 구축 참고 DB (현장 검토 전 · 초안) · 위험 ' + (rec.risks || []).length + '건 · 감소대책 ' + ((rec.counts && rec.counts.controls) || 0) + '건 · 현장에 맞게 검토·수정 후 저장하세요(HOLD).';
    }
    return ok;
  }

  /* 불러온 참고 DB 초안을 ④ 기존 JSA AI Upgrade 원문 칸에 로컬에서 옮겨 적는다(전송은 사용자가 실행 버튼을 누를 때만). */
  function docToUpgradeText(doc) {
    doc = doc || {};
    var m = doc.meta || {};
    var lines = ['작업명: ' + (m.taskName || '')];
    if (m.taskSummary) lines.push('개요: ' + String(m.taskSummary).replace(/\s*\n+\s*/g, ' '));
    lines.push('※ 사전 구축 참고 DB (현장 검토 전 · 초안)에서 불러온 문서 — 현장 승인 아님(HOLD)');
    (doc.phases || []).forEach(function (ph) {
      lines.push('');
      lines.push('== ' + (ph.phase || '') + ' ==');
      (ph.rows || []).forEach(function (r) {
        var hs = (r.hazards && r.hazards.length) ? r.hazards : [{ hazard: r.hazard, measure: r.measure }];
        hs.forEach(function (h) {
          if (!trim(h.hazard) && !trim(h.measure)) return;
          lines.push('구분: ' + (ph.phase || '') + ' | 작업내용: ' + String(r.task || '').replace(/\s+/g, ' ') +
            ' | 위험요소: ' + String((h && h.hazard) || '').replace(/\s+/g, ' ') +
            ' | 안전대책: ' + String((h && h.measure) || '').replace(/\s+/g, ' ') +
            (r.evidence ? ' | 근거: ' + r.evidence : ''));
        });
      });
    });
    return lines.join('\n');
  }

  function sendToUpgrade() {
    var J = g.JSA;
    if (!J || typeof J.currentDoc !== 'function') return false;
    /* P0 게이트(8035302729): 미승인 검토 전용 초안은 ④ AI Upgrade 로 자동 원문 전송하지 않는다. */
    if (typeof J.riskDbGate === 'function' && J.riskDbGate()) {
      if (typeof J.toast === 'function') J.toast('미승인 검토 전용 초안은 AI Upgrade로 전송할 수 없습니다. 검토·열람만 가능합니다.', 'warn');
      return false;
    }
    var paste = doc.getElementById('upgPaste');
    if (!paste) return false;
    var text = docToUpgradeText(J.currentDoc());
    paste.value = text;
    try { paste.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { /* ignore */ }
    if (typeof J.setView === 'function') J.setView('upgrade');
    try { paste.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
    if (typeof J.toast === 'function') J.toast('불러온 참고 DB 초안을 ④ 기존 JSA AI Upgrade 원문에 넣었습니다 — 실행은 「기존 JSA 진단·개선 실행」을 누를 때만 전송합니다.', 'ok');
    return true;
  }

  function mount() {
    if (mounted) return true;
    var box = doc.getElementById('refRiskDbBox');
    var body = doc.getElementById('refRiskDbBody');
    if (!box || !body) return false;
    els.box = box;
    els.filters = doc.getElementById('rdbFilters');
    els.results = doc.getElementById('rdbResults');
    els.status = doc.getElementById('rdbResultStatus');
    els.listEl = els.results;
    if (!els.filters || !els.results) return false;
    var notice = doc.getElementById('rdbNotice');
    if (notice) notice.textContent = D.meta.notice;
    var metaEl = doc.getElementById('rdbMeta');
    if (metaEl) metaEl.textContent = D.meta.industryGroupCount + '대 업종군 · ' + D.meta.recordCount + '종 · 위험 ' + D.meta.riskCount + ' · 감소대책 ' + D.meta.controlCount + ' · KSIC 제11차 세세분류 · 개정 ' + D.meta.dataRevision + ' · ' + D.meta.date;
    var nf = doc.getElementById('rdbNoticeFull');
    if (nf) nf.textContent = D.meta.noticeFull;
    var sn = doc.getElementById('rdbSourceNote');
    if (sn) sn.textContent = D.meta.sourceNote;
    box.addEventListener('toggle', function () { if (box.open) ensureRendered(); });
    doc.addEventListener('click', function (ev) {
      var t = ev.target;
      while (t && t !== doc) {
        if (t.getAttribute) {
          if (t.getAttribute('data-rdb-group') !== null && t.classList && t.classList.contains('cat-chip')) {
            ev.preventDefault();
            setGroup(t.getAttribute('data-rdb-group'));
            return;
          }
          if (t.getAttribute('data-rdb-load') !== null) {
            ev.preventDefault();
            loadRecord(t.getAttribute('data-rdb-load'));
            return;
          }
          if (t.getAttribute('data-rdb-detail') !== null) {
            ev.preventDefault();
            var id = t.getAttribute('data-rdb-detail');
            var rec = findRecord(id);
            var detailBox = doc.getElementById('rdbDetail-' + id);
            if (rec && detailBox) {
              if (!detailBox.innerHTML) detailBox.innerHTML = detailHtml(rec);
              var opening = detailBox.hidden;
              detailBox.hidden = !opening;
              t.setAttribute('aria-expanded', opening ? 'true' : 'false');
              t.textContent = opening ? '전·중·후 위험·대책·법령 근거 접기' : '전·중·후 위험·대책·법령 근거 보기';
            }
            return;
          }
          if (t.id === 'rdbReset') { ev.preventDefault(); resetAll(); return; }
          if (t.id === 'rdbUpgradeSend') { ev.preventDefault(); sendToUpgrade(); return; }
        }
        t = t.parentNode;
      }
    });
    doc.addEventListener('input', function (ev) {
      if (ev.target && ev.target.id === 'rdbQuery') {
        ensureRendered();
        state.query = ev.target.value;
        renderResults();
      }
    });
    mounted = true;
    if (box.open) ensureRendered();
    return true;
  }

  g.JSARiskDb = {
    data: D,
    meta: D.meta,
    getState: function () {
      return { group: state.group, query: state.query, rendered: state.rendered, visible: filtered().map(function (r) { return r.id; }) };
    },
    visibleRecords: filtered,
    lookup: findRecord,
    setGroup: setGroup,
    setQuery: setQuery,
    reset: resetAll,
    loadRecord: loadRecord,
    metaInfoFor: metaInfoFor,
    detailHtml: detailHtml,
    docToUpgradeText: docToUpgradeText,
    sendToUpgrade: sendToUpgrade,
    sourceOf: function (sid) { return sourcesById[sid] || null; },
    mount: mount
  };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { mount(); });
  else mount();
})(typeof window !== 'undefined' ? window : globalThis);
