/* Issue #34 — 작업별 JSA 참고자료 (통합 참고 라이브러리 · 로컬 정적 · Zero-AI · Zero-네트워크)
 *
 * - 통합 대상: 검증된 참고자료 20종(window.JSACatalogData) + 검토 대기 초안 30종(window.JSARiskDbData, Batch 1·2)
 * - 하나의 접힌 섹션(#refLibBox) 안에서 공용 검색어 · 업종 단일 선택(사람이 읽기 쉬운 업종명) ·
 *   구조화된 작업 다중 선택을 함께 쓰고, 카드 레이아웃은 하나로 통일한다.
 * - '정확 일치'(선택한 업종·작업 조건과 검색어가 모두 맞음)와 '관련/부분 일치'를 분리 표시하고,
 *   중복 없는 동적 개수를 보여 준다. 50종 모두가 유일하거나 현장 준비 완료인 것처럼 표현하지 않는다.
 * - 검증된 참고자료(기존 카탈로그 20종)에는 기존 간단/상세 정적 Excel·PDF 내려받기를 유지하고,
 *   검토 대기 초안(Batch 1·2 30종)은 '미승인 검토 전용 초안'으로 표시하고 「JSA 표로 불러오기」만 제공한다
 *   (불러온 뒤 다운로드·현장적용·AI 자동전송은 js/jsa.js 게이트가 차단).
 * - 출처·상세 안내는 접힌 #rlProvenanceDetails 뒤에 두고, 데이터와 상세 모델의 제목·ID·날짜·개정·
 *   적용성·근거/한계(provenance)는 생략 없이 그대로 보존한다.
 * - 기존 JSA 편집·저장·출력·업그레이드 로직은 건드리지 않는다(이 블록 내부 DOM 만 조작).
 */
(function (g) {
  'use strict';
  var doc = g.document || null;
  if (!doc) return;
  var CAT = g.JSACatalogData || null;
  var DB = g.JSARiskDbData || null;
  if (!CAT && !DB) return;

  var EXTRA_WORKS = ['상하차·운반', '폐기물 처리', '냉동·냉매', '보일러·기계실', '조리·급식', '소독·방제', '청소·세척', '프레스·사출', '배관·플랜지', '해체·철거'];
  var DB_WORK_TAGS = {
    'RDB-B1-001': ['설비점검', '화학물질 취급'],
    'RDB-B1-002': ['설비점검', '화학물질 취급', '정비·LOTO'],
    'RDB-B1-003': ['설비점검', '화학물질 취급', '정비·LOTO'],
    'RDB-B1-004': ['고소작업', '화기작업', '크레인'],
    'RDB-B1-005': ['비계', '고소작업'],
    'RDB-B1-006': ['상하차·운반'],
    'RDB-B1-007': ['설비점검'],
    'RDB-B1-008': ['폐기물 처리', '정비·LOTO', '컨베이어 청소'],
    'RDB-B1-009': ['폐기물 처리', '상하차·운반'],
    'RDB-B1-010': ['전기(무전압)', '설비점검', '보일러·기계실'],
    'RDB-B2-001': ['프레스·사출', '금형교체', '정비·LOTO'],
    'RDB-B2-002': ['프레스·사출', '금형교체', '정비·LOTO'],
    'RDB-B2-003': ['도장·코팅', '화학물질 취급', '밀폐공간'],
    'RDB-B2-004': ['정비·LOTO', '설비개방', '배관·플랜지'],
    'RDB-B2-005': ['밀폐공간', '청소·세척', '정비·LOTO'],
    'RDB-B2-006': ['굴착'],
    'RDB-B2-007': ['고소작업', '크레인'],
    'RDB-B2-008': ['화기작업', '배관·플랜지'],
    'RDB-B2-009': ['전기(무전압)', '활선전기', '설비점검'],
    'RDB-B2-010': ['고소작업', '해체·철거'],
    'RDB-B2-011': ['지게차', '상하차·운반'],
    'RDB-B2-012': ['냉동·냉매', '지게차', '상하차·운반'],
    'RDB-B2-013': ['화학물질 취급', '상하차·운반'],
    'RDB-B2-014': ['컨베이어 청소', '상하차·운반'],
    'RDB-B2-015': ['폐기물 처리', '상하차·운반'],
    'RDB-B2-016': ['고소작업', '청소·세척'],
    'RDB-B2-017': ['보일러·기계실', '설비점검'],
    'RDB-B2-018': ['조리·급식'],
    'RDB-B2-019': ['상하차·운반'],
    'RDB-B2-020': ['소독·방제', '화학물질 취급']
  };
  var GRADE_NOTE = {
    '낮음': '낮음 — 초안 잠정값(현장 확인 필요)',
    '보통': '보통 — 초안 우선순위(현장 확인 필요)',
    '높음': '높음 — 초안 우선순위(현장 확인 필요)'
  };
  var DRAFT_GATE_LABEL = '미승인 검토 전용 초안 — 다운로드·현장적용·AI 자동전송 차단';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;';
    });
  }
  function trim(s) { return String(s == null ? '' : s).replace(/^\s+|\s+$/g, ''); }
  function groupText(gn) { return String(gn || '').replace(/^\s*[0-9]+\s*\.\s*/, ''); }
  function uniq(arr) { var o = []; (arr || []).forEach(function (x) { if (o.indexOf(x) < 0) o.push(x); }); return o; }

  var ENTRIES = [];
  var CAT_WORK = (CAT && CAT.workTags) || [];
  var CAT_INDUSTRIES = (CAT && CAT.industries) || [];

  if (CAT) {
    (CAT.scenarios || []).forEach(function (sc) {
      var works = (sc.primaryTags || []).filter(function (t) { return CAT_WORK.indexOf(t) >= 0; });
      var exactFields = [sc.id, sc.title, sc.industry, sc.workType, sc.fileLabel || ''].concat(works).join(' ').toLowerCase();
      var bodyFields = [sc.summary || '', sc.hold || '', sc.sourceName || ''].join(' ').toLowerCase();
      (sc.simple && sc.simple.phases || []).concat(sc.detailed && sc.detailed.phases || []).forEach(function (ph) {
        (ph.items || []).forEach(function (it) { bodyFields += ' ' + [it.hazard, it.measure, it.condition || ''].join(' '); });
      });
      ENTRIES.push({
        key: 'cat:' + sc.id, kind: 'validated', kindLabel: '검증된 참고자료', id: sc.id, title: sc.title,
        industry: sc.industry || '공통', workType: sc.workType || '', ksic: '', summary: sc.summary || '',
        workTags: works, date: (sc.date || (CAT.meta && CAT.meta.date) || ''), revision: sc.revision || (CAT.meta && CAT.meta.revision) || '',
        exactBlob: exactFields, allBlob: (exactFields + ' ' + bodyFields), raw: sc
      });
    });
  }
  if (DB) {
    (DB.records || []).forEach(function (rec) {
      var works = (DB_WORK_TAGS[rec.id] || []).slice();
      var ksicTxt = ((rec.ksic && rec.ksic.code) || '') + ' ' + ((rec.ksic && rec.ksic.name) || '');
      var exactFields = [rec.id, rec.title, rec.workType, rec.industry, groupText(rec.industryGroup), ksicTxt].concat(works).join(' ').toLowerCase();
      var bodyFields = [rec.summary || '', rec.scope || ''].join(' ').toLowerCase();
      (rec.risks || []).forEach(function (rk) {
        bodyFields += ' ' + [rk.hazard, rk.consequence, rk.holdCondition, rk.contextQuestion].concat(rk.controls || []).join(' ').toLowerCase();
        (rk.legalRefs || []).forEach(function (lr) { bodyFields += ' ' + [lr.instrument, lr.article, lr.title].join(' ').toLowerCase(); });
      });
      ENTRIES.push({
        key: 'db:' + rec.id, kind: 'draft', kindLabel: '검토 대기 초안', id: rec.id, title: rec.title,
        industry: groupText(rec.industryGroup), industrySub: rec.industry || '', workType: rec.workType || '',
        ksic: ksicTxt, summary: rec.summary || '', workTags: works,
        date: rec.date || (DB.meta && DB.meta.date) || '', revision: rec.revision || '',
        exactBlob: exactFields, allBlob: (exactFields + ' ' + bodyFields), raw: rec
      });
    });
  }

  var ALL_INDUSTRIES = uniq(ENTRIES.map(function (e) { return e.industry; }).filter(Boolean));
  var ALL_WORKS = uniq(CAT_WORK.concat(EXTRA_WORKS).filter(function (t) { return ENTRIES.some(function (e) { return e.workTags.indexOf(t) >= 0; }); }));

  var state = { query: '', industry: '', works: [] };
  var els = {};
  var mounted = false, rendered = false;
  var openDetail = {};

  function countBy(fn) {
    var n = 0;
    ENTRIES.forEach(function (e) { if (fn(e)) n++; });
    return n;
  }
  function active() { return !!(trim(state.query) || state.industry || state.works.length); }
  function classify(e) {
    if (!active()) return 'all';
    var q = trim(state.query).toLowerCase();
    var indOk = !state.industry || e.industry === state.industry;
    var wAll = state.works.length ? state.works.every(function (t) { return e.workTags.indexOf(t) >= 0; }) : true;
    var wAny = state.works.length ? state.works.some(function (t) { return e.workTags.indexOf(t) >= 0; }) : false;
    var qExact = !q || e.exactBlob.indexOf(q) >= 0;
    var qAny = !q || e.allBlob.indexOf(q) >= 0;
    if (indOk && wAll && qExact) return 'exact';
    if (qAny && (indOk || wAny)) return 'related';
    if (!q && wAny) return 'related';
    return null;
  }
  function visible() {
    var out = { exact: [], related: [], all: [] };
    ENTRIES.forEach(function (e) {
      var c = classify(e);
      if (c) out[c].push(e);
    });
    return out;
  }

  function badgeKind(e) {
    return e.kind === 'validated'
      ? '<span class="chip rl-badge rl-badge-validated" data-rl-kind="validated">검증된 참고자료</span>'
      : '<span class="chip rl-badge rl-badge-draft" data-rl-kind="draft">검토 대기 초안</span>';
  }
  function badgeMatch(m) {
    if (m === 'exact') return '<span class="chip cat-badge cat-badge-exact" data-rl-match="exact">정확 일치</span>';
    if (m === 'related') return '<span class="chip cat-badge cat-badge-partial" data-rl-match="related">관련·부분 일치 (정확 일치 아님)</span>';
    return '<span class="chip cat-badge cat-badge-all" data-rl-match="all">전체 참고자료</span>';
  }

  /* ---- 검증된 참고자료(카탈로그 20종) 상세 ---- */
  function catContentHtml(sc, level) {
    var phases = (sc[level] && sc[level].phases) || [];
    var out = '<div class="cat-content" data-rl-level="' + esc(level) + '">';
    phases.forEach(function (ph, pi) {
      out += '<div class="cat-phase"><div class="cat-phase-name">' + (pi + 1) + '. ' + esc(ph.name) + '</div><ul class="cat-items">';
      (ph.items || []).forEach(function (it) {
        out += '<li class="cat-item"><b class="cat-hazard">' + esc(it.hazard) + '</b> → <span class="cat-measure">' + esc(it.measure) + '</span>' +
          (it.condition ? ' <span class="cat-cond">[조건: ' + esc(it.condition) + ']</span>' : '') + '</li>';
      });
      out += '</ul></div>';
    });
    out += '</div>';
    return out;
  }
  function catDetailHtml(e) {
    var sc = e.raw;
    var h = [];
    h.push('<p class="rdb-notice-line"><b>참고용 · 현장 확인·승인 필요 (HOLD)</b> — ' + esc(sc.hold || '가상 참고용 — 현장 승인 아님(HOLD)') + '</p>');
    h.push('<p class="cat-meta"><b>업종</b> ' + esc(sc.industry || '') + ' · <b>작업유형</b> ' + esc(sc.workType || '') + ' · <b>ID</b> ' + esc(sc.id) + ' · <b>개정</b> ' + esc(sc.revision || '') + ' · <b>기준일</b> ' + esc(sc.date || '') + '</p>');
    if (sc.primaryTags && sc.primaryTags.length) h.push('<p class="cat-tags"><span class="cat-tags-label">태그</span>' + sc.primaryTags.map(function (t) { return '<span class="cat-tag">' + esc(t) + '</span>'; }).join('') + '</p>');
    h.push('<div data-rl-cat-content="1">' + catContentHtml(sc, 'simple') + '</div>');
    h.push('<p class="cat-src">출처: ' + (sc.sourceUrl ? '<a class="cat-srclink" href="' + esc(sc.sourceUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(sc.sourceName || '') + '</a>' : esc(sc.sourceName || '')) +
      ' · 원문 참조 ' + esc(sc.sourceRef || '') + ' · ' + esc((CAT.meta && CAT.meta.corpusId) || 'JSA-REF-CATALOG') + ' v' + esc((CAT.meta && CAT.meta.version) || '') + '(' + esc((CAT.meta && CAT.meta.revision) || '') + ', ' + esc((CAT.meta && CAT.meta.date) || '') + ') — 가상 참고용·현장 승인 아님(HOLD)</p>');
    h.push('<p class="cat-meta" data-rl-provenance="1"><b>provenance</b> · title ' + esc(sc.title || '') + ' · id ' + esc(sc.id) + ' · date ' + esc(sc.date || '') + ' · revision ' + esc(sc.revision || '') + ' · version ' + esc(sc.version || '') + ' · counts ' + esc(JSON.stringify(sc.counts || {})) + '</p>');
    return h.join('');
  }
  function catDlHtml(e, m) {
    if (m === 'related') {
      return '<p class="cat-small" data-rl-dl-blocked="1">관련·부분 일치 — 정확 일치가 아니므로 내려받기를 제공하지 않습니다. 현장 검토 후 사용하세요(HOLD).</p>';
    }
    var sc = e.raw;
    var base = 'assets/jsa-catalog/' + sc.id + '-';
    var fname = 'HSE-JSA-참고카탈로그(' + (sc.fileLabel || sc.id) + ')';
    return '<div class="cat-dl-row" data-rl-dl-row="1">' +
      '<select data-rl-level-select="' + esc(sc.id) + '" class="fld" style="min-height:44px;max-width:110px" aria-label="카탈로그 내용 수준">' +
        '<option value="simple">간단본</option><option value="detailed">상세본</option></select>' +
      '<a class="cat-dl cat-dl-x" data-rl-dl="xlsx" href="' + esc(base) + 'simple.xlsx" download="' + esc(fname) + '_간단.xlsx">Excel (.xlsx)</a>' +
      '<a class="cat-dl cat-dl-p" data-rl-dl="pdf" href="' + esc(base) + 'simple.pdf" download="' + esc(fname) + '_간단.pdf">PDF</a>' +
    '</div>';
  }

  /* ---- 검토 대기 초안(Batch 1·2 30종) 상세 ---- */
  function dbDetailHtml(rec) {
    var h = [];
    h.push('<p class="rdb-notice-line" data-rl-gate="1"><b>' + esc(DRAFT_GATE_LABEL) + '</b> — 참고용 · 현장 확인·승인 필요(HOLD). 검토·열람만 허용하며 JSA 다운로드·현장적용·AI 자동전송은 차단됩니다.</p>');
    h.push('<p class="cat-meta"><b>레코드</b> ' + esc(rec.id) + ' · ' + esc(rec.batch || '') + ' · 개정 ' + esc(rec.revision || '') + ' · 기준일 ' + esc(rec.date || '') + ' · 상태 ' + esc(rec.status || '') +
      ' · published=' + String(rec.published === true) + ' · approved=' + String(rec.approved === true) + ' · downloadable=' + String(rec.downloadable === true) +
      ' · siteReviewStatus=' + esc(rec.siteReviewStatus || '') + ' · gradeUse=' + esc(rec.scoreUse || '') + '</p>');
    if (rec.scope) h.push('<p class="cat-meta"><b>적용 범위</b> ' + esc(rec.scope) + '</p>');
    if (rec.scopeExclusions && rec.scopeExclusions.length) h.push('<p class="cat-meta"><b>적용 제외</b> ' + rec.scopeExclusions.map(esc).join(' / ') + '</p>');
    if (rec.holdConditions && rec.holdConditions.length) h.push('<p class="cat-meta"><b>HOLD 조건</b></p><ul class="rdb-legal">' + rec.holdConditions.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>');
    var phases = [{ key: '전', label: '1. 작업전 (전)' }, { key: '중', label: '2. 작업시 (중)' }, { key: '후', label: '3. 작업종료 후 (후)' }];
    phases.forEach(function (ph) {
      var list = (rec.risks || []).filter(function (r) { return r.phaseScope === ph.key; });
      if (!list.length) return;
      h.push('<p class="cat-phase-name">' + esc(ph.label) + ' · 위험 ' + list.length + '건</p>');
      list.forEach(function (r) {
        var gtxt = GRADE_NOTE[r.riskGrade] || (r.riskGrade ? r.riskGrade + ' — 초안 잠정값(현장 확인 필요)' : '');
        h.push('<div class="rdb-risk" data-rl-risk="' + esc(r.riskId || '') + '">');
        h.push('<p class="rdb-risk-h">' + esc(r.riskId || '') + ' · ' + esc(r.hazard || '') + '</p>');
        if (r.consequence) h.push('<p class="rdb-line"><b>예상 결과</b> ' + esc(r.consequence) + '</p>');
        if (gtxt) h.push('<p class="rdb-line"><span class="rdb-grade">' + esc(gtxt) + '</span>' + (r.riskScore != null ? ' 점수 참고 ' + esc(r.riskScore) : '') +
          ' · siteReviewStatus=' + esc(r.siteReviewStatus || '') + ' · gradeUse=' + esc(r.gradeUse || '') + ' · likelihoodStatus=' + esc(r.likelihoodStatus || '') + '</p>');
        if (r.controls && r.controls.length) h.push('<ol class="rdb-controls">' + r.controls.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ol>');
        if (r.criticalControls && r.criticalControls.length) h.push('<p class="rdb-line"><b>핵심 통제(독립 게이트)</b></p><ul class="rdb-legal">' + r.criticalControls.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ul>');
        if (r.holdCondition) h.push('<p class="rdb-line cat-cond">' + esc(r.holdCondition) + '</p>');
        if (r.contextQuestion) h.push('<p class="rdb-line"><b>현장 확인 질문</b> ' + esc(r.contextQuestion) + '</p>');
        if (r.legalRefs && r.legalRefs.length) {
          h.push('<ul class="rdb-legal">' + r.legalRefs.map(function (lr) {
            var txt = esc(lr.instrument || '') + ' ' + esc(lr.article || '') + (lr.title ? ' (' + esc(lr.title) + ')' : '');
            var link = lr.url ? '<a href="' + esc(lr.url) + '" target="_blank" rel="noopener noreferrer">' + txt + '</a>' : txt;
            return '<li>' + link + (lr.applicability ? ' — ' + esc(lr.applicability) : '') + (lr.verificationStatus ? ' [' + esc(lr.verificationStatus) + ']' : '') + '</li>';
          }).join('') + '</ul>');
        }
        if (r.evidenceRefs && r.evidenceRefs.length) {
          h.push('<p class="cat-meta"><b>근거(evidenceRefs)</b></p><ul class="rdb-legal">' + r.evidenceRefs.map(function (e) {
            var s = (DB.sources || []).filter(function (x) { return x.sourceId === e.sourceId; })[0] || {};
            return '<li>' + esc(e.sourceId) + (s.title ? ' · ' + esc(s.title) : '') + (e.locator ? ' · ' + esc(e.locator) : '') +
              (e.page != null ? ' · p.' + esc(e.page) : '') + (e.applicability ? ' — ' + esc(e.applicability) : '') + (e.verificationStatus ? ' [' + esc(e.verificationStatus) + ']' : '') + '</li>';
          }).join('') + '</ul>');
        }
        h.push('</div>');
      });
    });
    var srcs = (rec.evidenceSourceIds || []).map(function (id) { return (DB.sources || []).filter(function (x) { return x.sourceId === id; })[0]; }).filter(Boolean);
    if (srcs.length) h.push('<p class="cat-meta rdb-src"><b>공식 출처</b></p><ul class="rdb-legal">' + srcs.map(function (s) {
      var label = esc(s.title || s.sourceId || '') + (s.identifier ? ' <span class="rdb-dim">(' + esc(s.identifier) + ')</span>' : '');
      return '<li>' + (s.url ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>' : label) + '</li>';
    }).join('') + '</ul>');
    h.push('<p class="cat-meta"><b>교차 검증</b> ' + esc((rec.lilyCrossVerification && rec.lilyCrossVerification.status) || 'PENDING') + ' ' + esc((rec.lilyCrossVerification && rec.lilyCrossVerification.issueRef) || '') + '</p>');
    return h.join('');
  }

  function cardHtml(e, m) {
    var html = '<article class="cat-card rl-card" data-rl-card="' + esc(e.key) + '" data-rl-type="' + esc(e.kind) + '" data-rl-match="' + esc(m) + '">';
    html += '<header class="cat-card-head"><h4 class="cat-title">' + esc(e.title) + '</h4>' + badgeKind(e) + badgeMatch(m) + '</header>';
    html += '<p class="cat-meta">' + (e.kind === 'draft' ? '업종 ' + esc(e.industry) + (e.industrySub ? ' · ' + esc(e.industrySub) : '') + ' · KSIC ' + esc(e.ksic) : '업종 ' + esc(e.industry) + ' · 작업유형 ' + esc(e.workType)) +
      ' · 개정 ' + esc(e.revision || '') + ' · ' + esc(e.date || '') + '</p>';
    html += '<p class="cat-summary rl-summary">' + esc(e.summary) + '</p>';
    if (e.workTags.length) html += '<p class="cat-tags"><span class="cat-tags-label">작업</span>' + e.workTags.map(function (t) { return '<span class="cat-tag">' + esc(t) + '</span>'; }).join('') + '</p>';
    html += '<p class="cat-small">' + (e.kind === 'draft'
      ? '참고용 · 현장 확인·승인 필요 (HOLD) — ' + esc(DRAFT_GATE_LABEL)
      : '참고용 · 현장 확인·승인 필요 (HOLD) — 검증된 참고자료(기존 카탈로그)') + '</p>';
    html += '<div class="rdb-btn-row">' +
      '<button type="button" class="cat-btn rl-detail-btn" data-rl-detail="' + esc(e.key) + '" aria-expanded="false">내용·출처 보기</button>' +
      (e.kind === 'draft' ? '<button type="button" class="cat-btn rdb-load" data-rl-load="' + esc(e.id) + '">JSA 표로 불러오기(검토 전용)</button>' : '') +
      '</div>';
    if (e.kind === 'validated') html += catDlHtml(e, m);
    html += '<div class="rdb-detail-box" data-rl-detail-box="' + esc(e.key) + '" hidden></div>';
    html += '</article>';
    return html;
  }

  function sectionHtml(title, list, m, extra) {
    if (!list.length) return '';
    return '<section data-rl-section="' + esc(m) + '"><div class="cat-sec-head"><b>' + esc(title) + '</b> <span class="cat-small">' + list.length + '종</span></div>' +
      (extra ? '<p class="cat-small">' + extra + '</p>' : '') +
      '<div class="cat-list">' + list.map(function (e) { return cardHtml(e, m); }).join('') + '</div></section>';
  }

  function renderResults() {
    if (!els.results) return;
    var v = visible();
    var html = '';
    if (!active()) {
      html += sectionHtml('전체 참고자료', v.all, 'all', '검증된 참고자료 ' + countBy(function (e) { return e.kind === 'validated'; }) + '종과 검토 대기 초안 ' + countBy(function (e) { return e.kind === 'draft'; }) + '종을 함께 보여 줍니다. 검색어·업종·작업을 고르면 정확 일치와 관련·부분 일치를 나눠 표시합니다.');
    } else {
      html += sectionHtml('정확 일치', v.exact, 'exact', '선택한 업종·작업 조건과 검색어가 모두 맞는 항목입니다. 검증된 참고자료와 검토 대기 초안을 배지로 구분합니다.');
      html += sectionHtml('관련·부분 일치', v.related, 'related', '조건 일부만 맞거나 본문에만 검색어가 있는 항목입니다(정확 일치 아님). 관련 결과는 내려받기를 제공하지 않습니다(HOLD).');
      if (!v.exact.length && !v.related.length) {
        html += '<div class="cat-query-empty" data-rl-empty="1"><b>조건에 맞는 참고자료가 없습니다.</b> 검색어를 지우거나 업종·작업을 바꿔 보세요. 아래 「출처·상세 안내」에서 기본 빈 양식을 내려받을 수 있습니다.</div>';
      }
    }
    els.results.innerHTML = html;
    var vc = v.exact.filter(function (e) { return e.kind === 'validated'; }).length, dc = v.exact.filter(function (e) { return e.kind === 'draft'; }).length;
    var vr = v.related.filter(function (e) { return e.kind === 'validated'; }).length, dr = v.related.filter(function (e) { return e.kind === 'draft'; }).length;
    var totalV = countBy(function (e) { return e.kind === 'validated'; }), totalD = countBy(function (e) { return e.kind === 'draft'; });
    els.status.textContent = active()
      ? ('정확 일치 ' + v.exact.length + '종(검증 참고 ' + vc + ' · 검토 대기 초안 ' + dc + ') · 관련·부분 ' + v.related.length + '종(검증 ' + vr + ' · 초안 ' + dr + ') · 전체 ' + ENTRIES.length + '종(검증 ' + totalV + ' · 초안 ' + totalD + ', 중복 제외)')
      : ('전체 ' + ENTRIES.length + '종 · 검증된 참고자료 ' + totalV + '종 · 검토 대기 초안 ' + totalD + '종');
  }

  function workChipHtml(t) {
    var on = state.works.indexOf(t) >= 0;
    var n = countBy(function (e) { return e.workTags.indexOf(t) >= 0; });
    return '<button type="button" class="cat-chip' + (on ? ' is-on' : '') + '" data-rl-work="' + esc(t) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(t) + ' <span class="rdb-dim">' + n + '</span></button>';
  }
  function buildFilters() {
    if (!els.filters) return;
    var indOpts = '<option value="">전체 업종 (' + ENTRIES.length + ')</option>' + ALL_INDUSTRIES.map(function (ind) {
      var n = countBy(function (e) { return e.industry === ind; });
      return '<option value="' + esc(ind) + '"' + (state.industry === ind ? ' selected' : '') + '>' + esc(ind) + ' (' + n + ')</option>';
    }).join('');
    els.filters.innerHTML =
      '<div class="cat-query-wrap"><label class="cat-small" for="rlQuery">검색</label>' +
        '<input id="rlQuery" type="search" inputmode="search" autocomplete="off" placeholder="작업명·KSIC 코드·레코드 ID·작업유형 검색 (예: 밀폐공간, 25914, 프레스)" value="' + esc(state.query) + '"></div>' +
      '<div class="cat-query-wrap"><label class="cat-small" for="rlIndustry">업종</label>' +
        '<select id="rlIndustry" class="fld" style="min-height:44px">' + indOpts + '</select></div>' +
      '<details id="rlWorkDetails" class="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5"' + (state.works.length ? ' open' : '') + '>' +
        '<summary class="text-[11.5px] font-bold text-slate-700 cursor-pointer py-1">작업 선택(복수) <span id="rlWorkCount" class="cat-small">' + (state.works.length ? '— ' + state.works.length + '개 선택: ' + esc(state.works.join(', ')) : '— 선택 없음') + '</span></summary>' +
        '<div class="cat-chips mt-1.5" role="group" aria-label="작업 선택(복수)">' + ALL_WORKS.map(workChipHtml).join('') + '</div>' +
        '<div class="cat-btn-row mt-1.5"><button type="button" class="cat-btn" id="rlReset">검색·조건 초기화</button>' +
        '<span class="cat-small">작업을 여러 개 고르면 고른 작업을 모두 포함하는 항목만 정확 일치로 봅니다.</span></div>' +
      '</details>';
  }

  function openDetailFor(key) {
    var e = ENTRIES.filter(function (x) { return x.key === key; })[0];
    if (!e) return null;
    if (e.kind === 'validated') return catDetailHtml(e);
    return dbDetailHtml(e.raw);
  }
  function renderDetail(key) {
    var box = els.results && els.results.querySelector('[data-rl-detail-box="' + key.replace(/"/g, '') + '"]');
    if (!box) return;
    if (!box.innerHTML) box.innerHTML = openDetailFor(key) || '';
    var btn = els.results.querySelector('[data-rl-detail="' + key.replace(/"/g, '') + '"]');
    box.hidden = !openDetail[key];
    if (btn) { btn.setAttribute('aria-expanded', openDetail[key] ? 'true' : 'false'); btn.textContent = openDetail[key] ? '내용·출처 접기' : '내용·출처 보기'; }
    if (openDetail[key]) {
      var sel = box.querySelector('select[data-rl-level-select]');
      if (sel) syncCatLevel(box, sel.value || 'simple');
    }
  }
  function syncCatLevel(box, level) {
    if (!box) return;
    var key = box.getAttribute('data-rl-detail-box') || '';
    var sc = ENTRIES.filter(function (x) { return x.key === key; })[0];
    if (!sc) return;
    var content = box.querySelector('[data-rl-cat-content]');
    if (content) content.innerHTML = catContentHtml(sc.raw, level);
  }

  function loadDraft(id) {
    var rec = (DB && DB.records || []).filter(function (r) { return r.id === id; })[0];
    if (!rec) return false;
    var J = g.JSA;
    if (!J || typeof J.loadRiskDbRecord !== 'function') return false;
    var srcs = (rec.evidenceSourceIds || []).map(function (sid) { return (DB.sources || []).filter(function (s) { return s.sourceId === sid; })[0]; }).filter(Boolean);
    var ok = J.loadRiskDbRecord(rec, {
      notice: DB.meta.notice, noticeFull: DB.meta.noticeFull, dbRevision: DB.meta.dataRevision, date: DB.meta.date,
      corpusId: DB.meta.corpusId, sourceNote: DB.meta.sourceNote,
      sources: srcs.map(function (s) { return { sourceId: s.sourceId, title: s.title, publisher: s.publisher, identifier: s.identifier, url: s.url }; }),
      legalFramework: DB.meta.legalFramework || []
    });
    if (ok) {
      var box = doc.getElementById('refLibBox'); if (box) box.open = false;
      setTimeout(function () { var sr = doc.getElementById('secResult'); if (sr && sr.scrollIntoView) { try { sr.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* ignore */ } } }, 80);
    }
    return ok;
  }

  function renderProvenance() {
    if (!els.prov) return;
    var h = [];
    if (DB) {
      var m = DB.meta || {};
      h.push('<p class="cat-meta"><b>사전 구축 참고 DB</b> · ' + esc(m.title || '') + ' · 개정 ' + esc(m.dataRevision || '') + ' · 기준일 ' + esc(m.date || '') +
        ' · ' + esc(m.recordCount || 0) + '종/' + esc(m.riskCount || 0) + '위험/' + esc(m.controlCount || 0) + '대책 · 출처 ' + esc(m.sourceCount || 0) + '건 · 상태 ' + esc(m.status || '') +
        ' · published=' + String(m.published === true) + ' · approved=' + String(m.approved === true) + '</p>');
      h.push('<p class="cat-small">' + esc(m.noticeFull || '') + '</p>');
      h.push('<p class="cat-small">' + esc(m.sourceNote || '') + '</p>');
      h.push('<p class="cat-meta"><b>데이터 보존(provenance)</b> — 레코드별 published·approved·downloadable, 위험별 siteReviewStatus·gradeUse·likelihoodStatus·criticalControls·evidenceRefs, 법령 근거 applicability·verificationStatus, 출처 107건 메타를 데이터 번들에 생략 없이 보존합니다.</p>');
    }
    if (CAT) {
      var cm = CAT.meta || {};
      h.push('<p class="cat-meta"><b>검증된 참고 시나리오 카탈로그 20종</b> · 버전 ' + esc(cm.version || '') + ' · 개정 ' + esc(cm.revision || '') + ' · 기준일 ' + esc(cm.date || '') + ' · ' + esc(cm.notice || '') + '</p>');
      h.push('<p class="cat-small">' + esc(cm.noticeFull || '') + '</p>');
      h.push('<p class="cat-small">' + esc(cm.sourceNote || '') + '</p>');
    }
    els.prov.innerHTML = h.join('');
  }

  function ensureRendered() {
    if (rendered) return;
    rendered = true;
    buildFilters();
    renderProvenance();
    renderResults();
    bindBody();
  }
  function bindBody() {
    if (!els.body || els.body.getAttribute('data-rl-bound') === '1') return;
    els.body.setAttribute('data-rl-bound', '1');
    els.body.addEventListener('input', function (ev) {
      if (ev.target && ev.target.id === 'rlQuery') { state.query = ev.target.value; renderResults(); }
    });
    els.body.addEventListener('change', function (ev) {
      if (ev.target && ev.target.id === 'rlIndustry') { state.industry = ev.target.value; renderResults(); }
      if (ev.target && ev.target.hasAttribute && ev.target.hasAttribute('data-rl-level-select')) {
        var card = ev.target.closest ? ev.target.closest('.rl-card') : null;
        var level = ev.target.value === 'detailed' ? 'detailed' : 'simple';
        if (card) {
          var catId = ev.target.getAttribute('data-rl-level-select') || '';
          var ekey = 'cat:' + catId;
          var box = card.querySelector('[data-rl-detail-box]');
          if (box) syncCatLevel(box, level);
          var lx = card.querySelector('[data-rl-dl="xlsx"]'), lp = card.querySelector('[data-rl-dl="pdf"]');
          var lbl = level === 'detailed' ? '상세' : '간단';
          var baseName = 'HSE-JSA-참고카탈로그(' + catId + ')_' + lbl;
          if (lx) { lx.setAttribute('href', 'assets/jsa-catalog/' + catId + '-' + level + '.xlsx'); lx.setAttribute('download', baseName + '.xlsx'); }
          if (lp) { lp.setAttribute('href', 'assets/jsa-catalog/' + catId + '-' + level + '.pdf'); lp.setAttribute('download', baseName + '.pdf'); }
        }
      }
    });
    els.body.addEventListener('click', function (ev) {
      var t = ev.target;
      while (t && t !== els.body && t !== doc) {
        if (t.getAttribute) {
          if (t.hasAttribute('data-rl-work')) {
            ev.preventDefault();
            var w = t.getAttribute('data-rl-work');
            var i = state.works.indexOf(w);
            if (i >= 0) state.works.splice(i, 1); else state.works.push(w);
            buildFilters();
            var wd = doc.getElementById('rlWorkDetails'); if (wd) wd.open = true;
            renderResults();
            return;
          }
          if (t.id === 'rlReset') {
            ev.preventDefault(); state.query = ''; state.industry = ''; state.works = [];
            buildFilters(); renderResults(); return;
          }
          if (t.hasAttribute('data-rl-detail')) {
            ev.preventDefault();
            var key = t.getAttribute('data-rl-detail');
            openDetail[key] = !openDetail[key];
            renderDetail(key);
            return;
          }
          if (t.hasAttribute('data-rl-load')) {
            ev.preventDefault();
            loadDraft(t.getAttribute('data-rl-load'));
            return;
          }
        }
        t = t.parentNode;
      }
    });
  }

  function mount() {
    if (mounted) return true;
    var box = doc.getElementById('refLibBox');
    var body = doc.getElementById('refLibBody');
    if (!box || !body) return false;
    els.box = box; els.body = body;
    els.filters = doc.getElementById('rlFilters');
    els.results = doc.getElementById('rlResults');
    els.status = doc.getElementById('rlStatus');
    els.prov = doc.getElementById('rlProvenanceBody');
    if (!els.filters || !els.results) return false;
    box.addEventListener('toggle', function () { if (box.open) ensureRendered(); });
    mounted = true;
    if (box.open) ensureRendered();
    return true;
  }

  g.JSARefLibrary = {
    entries: function () { return ENTRIES.slice(); },
    classify: classify,
    visible: visible,
    getState: function () { return { query: state.query, industry: state.industry, works: state.works.slice() }; },
    setQuery: function (q) { state.query = String(q == null ? '' : q); if (rendered) { var i = doc.getElementById('rlQuery'); if (i) i.value = state.query; renderResults(); } },
    setIndustry: function (ind) { state.industry = String(ind || ''); if (rendered) { var s = doc.getElementById('rlIndustry'); if (s) s.value = state.industry; renderResults(); } },
    toggleWork: function (t) { var i = state.works.indexOf(t); if (i >= 0) state.works.splice(i, 1); else state.works.push(t); if (rendered) { buildFilters(); renderResults(); } },
    reset: function () { state.query = ''; state.industry = ''; state.works = []; if (rendered) { buildFilters(); renderResults(); } },
    loadDraft: loadDraft,
    mount: mount
  };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { mount(); });
  else mount();
})(typeof window !== 'undefined' ? window : globalThis);
