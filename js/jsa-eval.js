'use strict';
/* ============================================================================
   js/jsa-eval.js — 「평가 방식 선택 + 회사 표준 분석 + 평가표」 (2026-12-17)

   사용자 요구(#24002 · #24011 · #24016 · #24025 · #24032 · #24223)
     · 기본은 JSA. 원하는 양식/회사 표준에 따라 평가 방식을 골라 그 방식대로 출력한다.
     · 기본 프리셋은 KOSHA 공식 기준(안내서 25p 3×3 빈도×강도 · 체크리스트 적정/보완 · 3단계 판단법 상·중·하).
       고용노동부고시 제2026-73호 「사업장 위험성평가에 관한 지침」 · 안전보건공단 위험성평가 안내서.
     · 회사 위험성평가 표준 문서를 올리면 그 기준으로 덮어쓰고, 「KOSHA 공식 기준으로 초기화」로 되돌린다.
     · 규칙은 정회원이면 본인 계정(Supabase)에, 비로그인이면 브라우저에만 저장한다.
       원본 표준 문서는 서버에 남기지 않는다(추출한 비식별 규칙만 저장).

   무엇을 하나
     1) 평가 방식: JSA(기본) · KOSHA 빈도×강도법(3×3) · KOSHA 체크리스트법(적정/보완) · KOSHA 3단계 판단법(상·중·하)
     2) 표준 문서(PDF·Word·Excel·TXT·스캔 PDF) → api/jsa-standard-analyze → 규칙 카드
        · 규칙 카드에서 기법명·계산식·척도·등급 기준·잔여위험 재평가를 직접 고친다.
        · AI가 실패해도 「규칙 직접 입력」으로 이어진다(빈 화면 없음).
     3) 평가표: 위험요소(쌍)마다 빈도·강도·위험도·등급·잔여위험을 붙여 보여 주고,
        칸을 눌러 고치면 위험도·등급을 규칙대로 다시 계산한다. Excel · PDF/인쇄 지원.
     4) 「내 양식으로 출력」(jsa-formfit)에 점수·판정·등급 열까지 채운다.

   원칙
     · 규칙에 없는 등급 이름·점수를 만들지 않는다. 계산할 수 없으면 빈칸 + 「기준 미확인」.
     · KOSHA 프리셋은 「KOSHA 공식 기준 (안내서)」 배지와 출처로, 그 밖의 예시는 「예시」 배지로 표시한다.
   ========================================================================= */
(function () {
  var EV = window.JSAEval = {};
  /* 로그인 토큰 헤더 — 서버 공통 보안 관문(SEC-05A)이 서명·만료·회원 등급을 검증한다 */
  function authHeaders() {
    try { return (window.HSEAuth && window.HSEAuth.authHeaders) ? window.HSEAuth.authHeaders() : {}; } catch (e) { return {}; }
  }

  /* Issue #34 FIX03 — BYOK 전환·인증 실패 상태에서 사이트 기본 AI 로 묵시 fallback 금지(명시 차단) */
  function hseByokBlockInfo() {
    var B = window.HSEBYOK;
    if (!B || typeof B.analysisAllowed !== 'function' || typeof B.state !== 'function' || typeof B.payload !== 'function') return { blocked: true, reason: 'auth-unavailable' };
    var ok = true;
    try {
      if (typeof B.analysisAllowed === 'function' && B.analysisAllowed() !== true) ok = false;
      if (ok && typeof B.state === 'function') { var st = B.state(); if (st && st.blocked === true) ok = false; }
      if (ok && typeof B.blocked === 'function') { var b = B.blocked(); if (b && b.blocked === true) ok = false; }
    } catch (e) { return { blocked: true, reason: 'auth-error' }; }
    return ok ? null : { blocked: true, reason: 'auth' };
  }
  var HSEBYOK_BLOCK_NOTICE = '로그인 정보를 확인하는 중입니다. 계정 확인이 끝나면 다시 시도해 주세요. 계정 확인 전에는 사이트 기본 AI로 자동 전환하지 않습니다.';

  /* ------------------------------------------------------------------ 저장 키 */
  /* Issue #34 HSE-JSA-FINAL-OCR-FIX-01 P0 — 평가 방식·규칙·보관함은 계정 주체별 키로만 읽고 쓴다.
     구 공용 키(hse.jsa.eval.method.v1 / .active.v1 / .profiles.v1)는 소유자를 알 수 없으므로
     자동으로 읽지도, 옮기지도, 지우지도 않는다(레거시 원본 보존).
     아래 상수는 base 이름이며 실제 접근은 scopedKey() 가 붙인 꼬리(.u.<uid> 또는 .guest) 로만 한다. */
  var LS_METHOD = 'hse.jsa.eval.method.v1';     /* [legacy 공용 키 — 미접근] 방식 */
  var LS_ACTIVE = 'hse.jsa.eval.active.v1';     /* [legacy 공용 키 — 미접근] 방식별 규칙 */
  var LS_PROFILES = 'hse.jsa.eval.profiles.v1'; /* [legacy 공용 키 — 미접근] 보관함 */
  var SB_TABLE = 'jsa_eval_profiles';           /* 정회원 규칙 보관함(별도 SQL 필요) */
  var API_STD = '/api/jsa-standard-analyze';

  /* ------------------------------------------------------------- 기법 정의 */
  /* KOSHA 공식 기준 — 안전보건공단(KOSHA) 「위험성평가 안내서」와 고용노동부고시
     제2026-73호에서 확인한 값만 담는다. 임의의 예시 척도·등급을 만들지 않는다. */
  var KOSHA_SRC = '안전보건공단(KOSHA) 위험성평가 안내서 · 고용노동부고시 제2026-73호';
  var KINDS = {
    jsa: { key: 'jsa', name: 'JSA (기본)', short: 'JSA', icon: '📋', desc: '3단계 작업안전분석 · 점수 없음' },
    freq_sev: { key: 'freq_sev', name: 'KOSHA 빈도×강도법 (3×3)', short: '빈도×강도', icon: '⚖️', desc: '빈도·강도 3단계 → 위험도 1~9점·등급' },
    checklist: { key: 'checklist', name: 'KOSHA 체크리스트법 (적정/보완)', short: '체크리스트', icon: '✅', desc: '질문형 점검 항목 · 적정(○)/보완(×) 판정' },
    level3: { key: 'level3', name: 'KOSHA 위험성 수준 3단계 판단법 (상·중·하)', short: '3단계 판단', icon: '📊', desc: '위험성 수준을 상·중·하로 판단' },
    fourm: { key: 'fourm', name: '4M 위험성평가', short: '4M', icon: '🧭', desc: '인적·기계적·작업환경·관리적으로 나눠 평가' },
    custom: { key: 'custom', name: '업로드 표준 기준', short: '표준 기준', icon: '📑', desc: '올린 표준 문서의 기법·척도를 그대로' }
  };

  /* 평가표 열 — key 는 문서 행(hazards[] 쌍)의 필드 이름과 같다 */
  var HEAD = {
    phase: '구분', task: '작업 내용', hazard: '위험 요인', measure: '감소 대책',
    freq: '빈도', sev: '강도', score: '위험도', grade: '등급', residual: '잔여 위험',
    check: '판정', m4: '4M'
  };
  var COLSETS = {
    freq_sev: ['phase', 'task', 'hazard', 'measure', 'freq', 'sev', 'score', 'grade'],
    checklist: ['phase', 'task', 'hazard', 'check', 'measure'],
    level3: ['phase', 'task', 'hazard', 'grade', 'measure'],
    fourm: ['phase', 'task', 'm4', 'hazard', 'measure', 'score', 'grade'],
    custom: ['phase', 'task', 'hazard', 'measure', 'freq', 'sev', 'score', 'grade']
  };
  /* 열 너비(%) — 합이 100이 안 되면 브라우저가 비율대로 늘려 채운다.
     [2027-01-01 제보 IMG_0420·IMG_0421] 구분(7%)·등급(6%) 이 너무 좁아 「1. 작업 / 전」·「보 / 통」처럼
     글자 중간에서 꺽였다. 구분·등급·빈도·강도를 조금 넓히고 작업·위험요인·감소 대책에서 그만큼 덜어 왔다. */
  var WIDTHS = {
    phase: '9%', task: '15%', hazard: '19%', measure: '18%',
    freq: '8%', sev: '7.5%', score: '6%', grade: '6.5%', residual: '6%', check: '8%', m4: '8%'
  };
  var SCORE_FIELDS = { freq: 1, sev: 1, score: 1, grade: 1, residual: 1, check: 1, m4: 1 };

  /* KOSHA 공식 프리셋 — 안내서·고시에서 확인한 기준만. 문서를 올리면 그 회사 기준으로 덮어쓰고,
     「KOSHA 공식 기준으로 초기화」를 누르면 이 값으로 되돌아온다. */
  var KOSHA = {
    freq_sev: {
      kind: 'freq_sev', name: 'KOSHA 빈도×강도법 (3×3)', kosha: true, source: KOSHA_SRC,
      freq: { label: '빈도(가능성)', items: [
        { label: '1', desc: '거의 없음 (3개월에 1회 정도)', score: '1' },
        { label: '2', desc: '가끔 (1주일에 1회 정도)', score: '2' },
        { label: '3', desc: '빈번 (1일에 1회 정도)', score: '3' }
      ] },
      sev: { label: '강도(중대성)', items: [
        { label: '1', desc: '소 (비치료)', score: '1' },
        { label: '2', desc: '중 (휴업 필요)', score: '2' },
        { label: '3', desc: '대 (사망·장애 발생)', score: '3' }
      ] },
      check: null,
      formula: '빈도 × 강도',
      grades: [
        { label: '낮음', min: '1', max: '3', action: '허용 가능 · 현재 조치 유지' },
        { label: '보통', min: '4', max: '6', action: '감소대책 수립·개선' },
        { label: '높음', min: '7', max: '9', action: '즉시 감소대책 수립·실행' }
      ],
      cutoff: '3 이하 허용 / 4~9 감소대책 수립',
      residual: null, columns: []
    },
    checklist: {
      kind: 'checklist', name: 'KOSHA 체크리스트법 (적정/보완)', kosha: true, source: KOSHA_SRC,
      freq: null, sev: null,
      check: { label: '판정', items: [
        { label: '적정', desc: '○', score: '' },
        { label: '보완', desc: '×', score: '' }
      ] },
      formula: '', grades: [], cutoff: '보완(×) 시 개선대책 수립', residual: null, columns: []
    },
    level3: {
      kind: 'level3', name: 'KOSHA 위험성 수준 3단계 판단법 (상·중·하)', kosha: true, source: KOSHA_SRC,
      freq: null, sev: null, check: null, formula: '',
      grades: [
        { label: '하', min: '', max: '', action: '허용 가능' },
        { label: '중', min: '', max: '', action: '감소대책 수립' },
        { label: '상', min: '', max: '', action: '우선 감소대책 수립·실행' }
      ],
      cutoff: '', residual: null, columns: []
    }
  };

  /* 예시 기준 — KOSHA 프리셋이 없는 기법(4M 등)에만 남긴다. 화면·출력 어디서나 「예시」로 표시한다. */
  var EXAMPLES = {
    fourm: {
      kind: 'fourm', name: '4M 위험성평가 (예시)', example: true,
      freq: null, sev: null, check: null, formula: '', grades: [],
      cutoff: '', residual: null, columns: []
    },
    custom: {
      kind: 'custom', name: '업로드 표준 기준', example: false,
      freq: null, sev: null, check: null, formula: '', grades: [], cutoff: '', residual: null, columns: []
    }
  };

  /* ------------------------------------------------------------------ 상태 */
  var st = {
    kind: 'jsa',
    rules: null,        /* 지금 적용 중인 규칙(jsa 면 null) */
    profiles: [],       /* 보관함 */
    db: null,           /* null=모름 · 'ok'=DB 사용 가능 · 'none'=표 없음(브라우저 저장) */
    busy: false,
    silent: false,      /* 표를 다시 그리는 중(커밋 → 재렌더 루프 방지) */
    form: null,         /* 업로드한 양식에서 읽은 열 정보 */
    rec: null,          /* 지금 열려 있는 보관 규칙 */
    identityKey: '',    /* 지금 메모리 상태가 어느 계정·세대의 것인지 */
    remoteRejected: { count: 0, reasons: {} }   /* D05: 소유자 불일치·누락으로 거부한 DB 행 수(기본 정보만) */
  };

  /* ------------------------------------------------------------------ 유틸 */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function trim(s) { return String(s == null ? '' : s).replace(/^\s+|\s+$/g, ''); }
  function nl2br(s) { return esc(s).replace(/\n/g, '<br>'); }
  function toast(msg, kind) { if (window.JSA && JSA.toast) JSA.toast(msg, kind); }
  function liveDoc() { return (window.JSA && JSA.state && JSA.state.doc) || null; }
  /* 2026-12-22 HSE-JSA-QUALITY-FIX-01 — 범위 밖·모호한 값을 끌어내지 않는 엄격 숫자 읽기 */
  function strictNum(v) {
    var s = trim(v);
    if (!/^\d+(?:\.\d+)?$/.test(s)) return NaN;
    return Number(s);
  }
  function uid() { return 'ev-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function lsGet(k) { try { var s = window.localStorage.getItem(k); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  function lsSet(k, v) { try { window.localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }

  /* ----------------------------------------------------- 계정 주체(identity)
     · 확정 회원(JSA.state.authState==='member' + HSEAuth.session().user.id 일치) 또는
       확정 게스트(authState==='guest' + 세션 없음)만 identity 로 인정한다.
     · 그 밖(unknown/transition/failed/불일치)은 fail-closed — 저장소를 읽지 않고 writes 도 거부한다. */
  function authSnap() {
    try {
      var H = window.HSEAuth, S = window.JSA && window.JSA.state;
      if (!H || !H.sessionReady || !H.sessionReady() || !S) return { ok: false, kind: 'unknown', uid: '', key: 'unknown', epoch: -1 };
      var sess = H.session ? H.session() : null;
      var sid = (sess && sess.user && sess.user.id != null) ? String(sess.user.id) : '';
      if (S.authState === 'member') {
        if (!sid || String(S.accountUid || '') !== sid) return { ok: false, kind: 'unknown', uid: '', key: 'unknown', epoch: -1 };
        return { ok: true, kind: 'member', uid: sid, key: 'm:' + sid, epoch: (S.accountEpoch || 0) };
      }
      if (S.authState === 'guest') {
        if (sid) return { ok: false, kind: 'unknown', uid: '', key: 'unknown', epoch: -1 };
        return { ok: true, kind: 'guest', uid: '', key: 'g', epoch: (S.accountEpoch || 0) };
      }
      return { ok: false, kind: 'unknown', uid: '', key: 'unknown', epoch: -1 };
    } catch (e) { return { ok: false, kind: 'unknown', uid: '', key: 'unknown', epoch: -1 }; }
  }
  function sameIdentity(a, b) { return !!(a && b && a.ok && b.ok && a.kind === b.kind && a.uid === b.uid); }
  function scopedKey(base, idn) {
    if (!idn || !idn.ok) return null;
    return idn.kind === 'member' ? (base + '.u.' + encodeURIComponent(idn.uid).slice(0, 80)) : (base + '.guest');
  }
  function readScoped(base) {
    var idn = authSnap();
    var k = scopedKey(base, idn);
    if (!k) return null;
    return lsGet(k);
  }
  function writeScoped(base, v) {
    var idn = authSnap();
    var k = scopedKey(base, idn);
    if (!k) return false;
    return lsSet(k, v);
  }

  /* ------------------------------------------------------- 규칙 정규화·계산 */
  function normScale(s) {
    if (!s || typeof s !== 'object') return null;
    var items = (Array.isArray(s.items) ? s.items : []).map(function (it) {
      if (!it) return null;
      var label = trim(it.label).slice(0, 24);
      if (!label) return null;
      return { label: label, desc: trim(it.desc).slice(0, 120), score: trim(it.score).slice(0, 8) };
    }).filter(Boolean).slice(0, 12);
    if (!items.length) return null;
    return { label: trim(s.label).slice(0, 24) || '척도', items: items };
  }
  function normRules(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var key = trim(raw.kind).toLowerCase();
    if (!KINDS[key] || key === 'jsa') key = 'custom';
    var grades = (Array.isArray(raw.grades) ? raw.grades : []).map(function (g) {
      if (!g) return null;
      var label = trim(g.label).slice(0, 24);
      if (!label) return null;
      return { label: label, min: trim(g.min).slice(0, 8), max: trim(g.max).slice(0, 8), action: trim(g.action).slice(0, 160) };
    }).filter(Boolean).slice(0, 10);
    return {
      kind: key,
      name: trim(raw.name).slice(0, 40) || KINDS[key].name,
      example: !!raw.example,
      kosha: !!raw.kosha,
      freq: normScale(raw.freq),
      sev: normScale(raw.sev),
      check: normScale(raw.check),
      formula: trim(raw.formula).slice(0, 40),
      grades: grades,
      cutoff: trim(raw.cutoff).slice(0, 200),
      residual: (raw.residual === true || raw.residual === false) ? raw.residual : null,
      columns: (Array.isArray(raw.columns) ? raw.columns : []).map(function (c) {
        var h = trim(c && c.header != null ? c.header : c).slice(0, 30);
        var k = trim(c && c.key).slice(0, 12);
        return h ? { header: h, key: k } : null;
      }).filter(Boolean).slice(0, 14),
      source: trim(raw.source).slice(0, 120)
    };
  }

  /* --------------------------------------------------- 계산식·척도 엄격 검증 (Q34-01)
     실제 표준(규칙)에 명시된 척도·계산식만 계산한다.
     · 지원하지 않는 식(예: 빈도÷강도)이나 범위 밖/모호한 값(99, 3abc)은 곱셈으로 추정하지 않고
       계산 보류(빈 값 + 사유)로 돌려준다.
     · 빈 계산식은 지원이 명시된 KOSHA 공식 빈도×강도 기본 프리셋만 곱셈으로 허용한다.
     서버 api/_eval-score.js 와 같은 규칙을 쓴다. */
  var EVAL_F_TOKEN = '(?:빈도|가능성|frequency|likelihood)';
  var EVAL_S_TOKEN = '(?:강도|중대성|severity|consequence)';
  var EVAL_MUL_TOKEN = '(?:×|\\*|x|곱하기|곱셈|곱)';
  var EVAL_ADD_TOKEN = '(?:합계|합|\\+)';
  var EVAL_MUL_RE = new RegExp('^' + EVAL_F_TOKEN + EVAL_MUL_TOKEN + EVAL_S_TOKEN + '$|^' + EVAL_S_TOKEN + EVAL_MUL_TOKEN + EVAL_F_TOKEN + '$', 'i');
  var EVAL_ADD_RE = new RegExp('^' + EVAL_F_TOKEN + EVAL_ADD_TOKEN + EVAL_S_TOKEN + '$|^' + EVAL_S_TOKEN + EVAL_ADD_TOKEN + EVAL_F_TOKEN + '$', 'i');
  /* 토큰을 지우는 방식이 아니라 정확히 두 피연산자 + 연산자 하나의 구조만 허용한다(서버 api/_eval-score.js 와 동일). */
  function formulaOp(rules) {
    var raw = trim(rules && rules.formula);
    if (!raw) return (rules && rules.kosha === true && rules.kind === 'freq_sev') ? 'mul' : '';
    var f = raw.replace(/\s+/g, '');
    f = f.replace(/^위험성?도[=:]?/, '').replace(/[=:]+$/, '');
    if (!f) return '';
    if (/[÷\/\-−]/.test(f)) return '';
    if (EVAL_MUL_RE.test(f)) return 'mul';
    if (EVAL_ADD_RE.test(f)) return 'add';
    return '';
  }
  function scaleProblems(scale) {
    if (!scale || !Array.isArray(scale.items) || !scale.items.length) return '척도 항목 없음';
    var labels = {}, scores = {};
    for (var i = 0; i < scale.items.length; i++) {
      var it = scale.items[i];
      if (!it) return '척도 항목 누락';
      var label = trim(it.label);
      if (!label) return '척도 항목 이름 없음';
      if (labels[label]) return '척도 항목 이름 중복: ' + label;
      labels[label] = 1;
      var raw = trim(it.score) || label;
      if (!/^\d+(?:\.\d+)?$/.test(raw)) return '척도 점수가 숫자가 아님: ' + raw;
      var num = String(Number(raw));
      if (scores[num]) return '척도 점수 중복: ' + raw;
      scores[num] = 1;
    }
    return '';
  }
  function gradeProblems(rules) {
    var grades = (rules && Array.isArray(rules.grades)) ? rules.grades : [];
    if (!grades.length) return '';
    var labels = {}, ranges = [];
    for (var i = 0; i < grades.length; i++) {
      var g = grades[i];
      if (!g) return '등급 항목 누락';
      var label = trim(g.label);
      if (!label) return '등급 이름 없음';
      if (labels[label]) return '등급 이름 중복: ' + label;
      labels[label] = 1;
      var mn = trim(g.min), mx = trim(g.max);
      if (mn !== '' && !/^\d+(?:\.\d+)?$/.test(mn)) return '등급 하한이 숫자가 아님: ' + label + ' (' + mn + ')';
      if (mx !== '' && !/^\d+(?:\.\d+)?$/.test(mx)) return '등급 상한이 숫자가 아님: ' + label + ' (' + mx + ')';
      if (mn === '' && mx === '') return '등급 범위 없음: ' + label;
      var lo = mn === '' ? -Infinity : Number(mn);
      var hi = mx === '' ? Infinity : Number(mx);
      if (lo > hi) return '등급 범위 역전: ' + label + ' (' + mn + ' > ' + mx + ')';
      ranges.push({ lo: lo, hi: hi, label: label });
    }
    ranges.sort(function (a, b) { return a.lo - b.lo; });
    for (var k = 1; k < ranges.length; k++) {
      if (ranges[k].lo <= ranges[k - 1].hi) return '등급 범위 겹침: ' + ranges[k - 1].label + ' / ' + ranges[k].label;
    }
    return '';
  }
  /* 척도(단계 표기)에 정확히 있는 값만 숫자로 읽는다. 범위 밖·모호한 값은 NaN. */
  function scaleNumber(scale, val) {
    var v = trim(val);
    if (!v || !scale || !Array.isArray(scale.items) || !scale.items.length) return NaN;
    var item = null;
    for (var i = 0; i < scale.items.length; i++) {
      var it = scale.items[i];
      if (it && trim(it.label) === v) { item = it; break; }
    }
    if (!item) return NaN;
    var raw = trim(item.score) || trim(item.label);
    if (!/^\d+(?:\.\d+)?$/.test(raw)) return NaN;
    return Number(raw);
  }
  /* AI 응답의 빈도·강도·판정·등급 값에 「척도 표기 + 확인 메모」가 한 문자열로 붙어 온 경우를 분리한다.
     예: "2Check 작업대 주변 통로 상태확인 필요" → { label: "2", memo: "Check 작업대 주변 통로 상태확인 필요" }
     원칙 (2026-12-28 릴리 P1 보완 — 서버 api/_eval-score.js 와 같은 규칙)
       · 척도 항목의 라벨(또는 점수 숫자)과 정확히 같은 선행 토큰이 있을 때만 나눈다.
       · 남는 메모는 ① 명시적 구조 구분자(공백·콜론·괄호·구분선 등)로 시작하거나
         ② 검증된 메모 표지 단어(Check·확인·메모·비고·근거 등)로 바로 이어져야 한다.
       · 단위·수식·범위·숫자 이어짐·소수(2h·2 hours·2kV·2bar·2mA·2ppm·2A·2×3 작업·2−3 작업·2×·
         2회·23·2.5·2~3·2-3 등)은 추측하지 않고 null(모호) — 확인 필요로 남긴다.
       · 메모는 단위 토큰만으로 이루어지거나 숫자·기호뿐이면 안 된다.
       · 판정 기호(○·×) 메모가 그 항목의 설명과 다른 기호면 모순(적정(×) 등) → 분리하지 않는다.
       · evalScore 는 그대로 엄격하다 — 이 함수는 AI 응답 정규화(ensure) 단계에서만 쓴다. */
  var SSV_SEP_RE = /^[\s:：,;·\/|\]\)\}\(\[\-–—]+/;
  var SSV_MARKER_RE = /^(?:Check|확인|메모|비고|근거|판정|사유|이유|참고|Note|Remark)(?=$|[\s:：,;·\/|\]\)\}\(\[가-힣])/i;
  var SSV_AMBIG_START_RE = /^[\d.,~\-−–—×xX*÷/+±<>≤≥=%^°]/;
  /* 단위(검증하지 않은 단위 포함 텍스트 차단) — 한국어 단위는 조사·접미사가 붙은 형태까지, 라틴 단위는 낱말 중간(Check 등)은
     제외하고 단위 뒤가 경계(공백·기호·한글)일 때만 단위로 본다. */
  var SSV_KR_UNIT = '시간|회차|퍼센트|미터|킬로그램|그램|리터|와트|볼트|암페어|회|개|명|건|번|차|분|초|일|주|월|년|점|세|층|가지|배|톤|캔|병|포|박스';
  var SSV_LAT_UNIT = 'kwh|mwh|wh|kw|mw|kva|va|kv|mv|kpa|mpa|gpa|pa|hpa|mbar|bar|psi|atm|mmhg|torr|khz|mhz|ghz|hz|db|lux|lx|ohm|ω|rpm|m/s|m2|m3|㎡|㎥|kj|mj|kgf|lbf|kgs|kg|mg|ug|µg|km|cm|mm|um|µm|inch|ft|yd|mile|ml|µl|ul|gal|lpm|cfm|scfm|ppm|ppb|ppt|℃|°c|°f|mah|hrs|hr|hours|hour|mins|min|minutes|minute|secs|sec|seconds|second|amp|amps|ma|µa|ua|ea|pcs|set|box|bag|deg|w|v|j|n|nm|g|t|ton|m|l|a|s|h|%|‰|mol|mmol|kmol|umol|µmol|kn|knm|degc|degf|volt|volts|watt|watts|joule|joules|pascal|kelvin|coulomb|ampere|amperes|newton|newtons|oz|lb|lbs|ha|acre|btu|cal|kcal';
  var SSV_UNIT_HEAD_RE = new RegExp('^(?:(?:' + SSV_KR_UNIT + ')(?=$|[\\s:：,;·\\/|\\]\\)\\}\\(\\[\\-–—의이은는을를로으와과도만씩쯤째짜리])|(?:' + SSV_LAT_UNIT + ')(?=$|[^A-Za-z]))', 'i');
  /* 범위·근사 표현(2 이상·2 이하·2 미만·2 정도 …)은 값이 하나로 확정되지 않는다 */
  var SSV_RANGE_WORD_RE = /^(?:이상|이하|미만|초과|내외|정도|가량|쯤|이내|about|approx|approximately|over|under|less|more|or)(?=$|[\s:：,;·\/|\]\)\}\(\[])/i;
  /* [2026-12-29 릴리 R3 P1] 긍정 판정·등급(적정·○·상 등)을 메모가 부정·확인 불가로 뒤집는 모순 표현.
     예: 적정(부적합), 적정(부적정), 적정(미확인), 적정(안전조치 미실시) → 정상 값+메모로 통과시키지 않고 HOLD.
     [2026-12-29 릴리 R5 P1] 부정 의미 메모(적정(보호구 착용 안 함), 적정(난간 없음), 적정(설치되지 않음))도 엄격 보류.
     단, 「문제 없음·이상 없음·특이사항 없음·위반 없음·결함 없음·이슈 없음」 같은 명확한 안전·무결성 확인 표현만 예외 허용. */
  var SSV_CONTRA_NEG_RE = /(?:부적합|부적정|부적절|불합격|불량|불가|불허|불충분|미흡|미비|미확인|미실시|미이행|미준수|미조치|미착용|미확보|미설치|미점검|미비치|위반|위험\s*(?:함|있|노출)|안전\s*미)/;
  var SSV_AFFIRM_LABEL_RE = /^(?:적정|적합|양호|합격|우수|좋음|안전|상|높음|이행|준수|시행)$/;
  var SSV_SYM_AFFIRM_RE = /^[○●◎✓✔]+$/;
  /* 안전·무결성 확인 표현(예외 허용): 문제·이상·특이사항·위반·결함·이슈·누락·파손·고장·불량·누출·손상·균열 등이 「없음」으로 확인된 메모 */
  var SSV_INTEGRITY_OK_RE = /(?:문제|이상|특이\s*사항|위반|결함|이슈|누락|파손|고장|불량|미비|부적합|위험|지적|누출|누수|사고|재해|오염|손상|균열|변형)\s*(?:이|가|은|는|도)?\s*없(?:음|다|습니다|으며|고|이)/g;
  /* 부정·결여 표현(안 함·없음·되지 않음·안 됨·누락·파손·고장 …) — 긍정 판정 메모에서는 모순 */
  var SSV_DEFICIT_NEG_RE = /(?:안\s*함|안함|안\s*됨|안됨|되지\s*않|않음|않다|않습니다|않고|않는|없음|없다|없습니다|누락|파손|고장)/;
  function ssvIsAffirmChoice(label, desc) {
    if (SSV_SYM_AFFIRM_RE.test(trim(desc))) return true;
    return SSV_AFFIRM_LABEL_RE.test(trim(label));
  }
  function ssvMemoContradictsAffirm(memo) {
    var text = String(memo == null ? '' : memo).replace(SSV_INTEGRITY_OK_RE, ' ');
    var re = new RegExp(SSV_CONTRA_NEG_RE.source, 'g');
    var m;
    while ((m = re.exec(text))) {
      var after = text.slice(m.index + m[0].length);
      if (/^\s*(?:없음|없다|없습니다|아님|아니|해당\s*없음|미해당|불요)/.test(after)) continue;
      return true;
    }
    if (SSV_DEFICIT_NEG_RE.test(text)) return true;
    return false;
  }
  /* 메모 전체가 안전·무결성 확인 표현(문제 없음·이상 없음 등)뿐인가 — 범위 표현(이상…) 오판 방지 */
  function ssvIsIntegrityOk(memo) {
    var raw = String(memo == null ? '' : memo);
    if (!raw.trim()) return false;
    return raw.replace(SSV_INTEGRITY_OK_RE, ' ').trim() === '';
  }
  function ssvEscRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  /* 고른 판정·등급을 메모가 부정하면(예: "적정 아님") 모순으로 본다 */
  function ssvNegatesLabel(label, memo) {
    if (!label || label.length < 2) return false;
    return new RegExp(ssvEscRe(label) + '\\s*(?:아님|아니|아닌|불가|않|없음|없다|미흡|부적합)').test(memo);
  }
  function splitScaleValue(scale, raw) {
    var v = trim(raw);
    if (!v || !scale || !Array.isArray(scale.items) || !scale.items.length) return null;
    var items = scale.items.filter(Boolean);
    for (var i = 0; i < items.length; i++) {
      if (trim(items[i].label) === v) return { label: trim(items[i].label), memo: '', exact: true };
      /* ○·× 처럼 척도 항목 설명이 짧은 기호인 경우 그 기호도 그 항목의 표기로 본다 */
      var ds = trim(items[i].desc);
      if (ds && ds.length <= 2 && ds === v) return { label: trim(items[i].label), memo: '', exact: true };
    }
    /* 척도 항목 설명이 판정 기호(○·× 등)인지 */
    var symbolDesc = '';
    for (var s = 0; s < items.length; s++) {
      var d = trim(items[s].desc);
      if (d && d.length <= 2 && /^[○●◎×✕✗✓✔]+$/.test(d)) { symbolDesc = d; break; }
    }
    var cands = [];
    items.forEach(function (it) {
      var lb = trim(it.label), sc = trim(it.score);
      if (lb) cands.push({ text: lb, label: lb, desc: trim(it.desc) });
      if (sc && /^\d+(?:\.\d+)?$/.test(sc) && sc !== lb) cands.push({ text: sc, label: lb, desc: trim(it.desc) });
    });
    cands.sort(function (a, b) { return b.text.length - a.text.length; });
    for (var c = 0; c < cands.length; c++) {
      var t = cands[c].text;
      if (v.length <= t.length) continue;
      if (v.slice(0, t.length) !== t) continue;
      var rest = v.slice(t.length);
      var mSep = SSV_SEP_RE.exec(rest);
      var body;
      if (mSep) {
        body = rest.slice(mSep[0].length);
        /* 글자 라벨 뒤에는 구분자(공백·괄호·기호)가 와야 한다 — 단어 중간 일치 배제 */
        if (!/^\d/.test(t) && /^[\uAC00-\uD7A3A-Za-z0-9]/.test(rest)) continue;
      } else {
        /* 구조 구분자 없이 바로 이어지는 경우는 검증된 메모 표지 단어만 허용 (예: "2Check …") */
        if (/^\d/.test(t) && /^\d/.test(rest)) continue;
        if (!/^\d/.test(t) && /^[\uAC00-\uD7A3A-Za-z0-9]/.test(rest)) continue;
        if (!SSV_MARKER_RE.test(rest)) continue;
        body = rest;
      }
      var bodyT = body.replace(/^\s+/, '');
      if (!bodyT) continue;
      var memo = body.replace(/^[\s:：,.;·\/|\]\)\}\(\[\-–—]+/, '').replace(/[\s:：,.;·\/|\]\)\}\(]+$/, '').trim();
      if (!memo) continue;
      /* 숫자·수식·단위가 섞인 메모는 검증된 텍스트가 아니다 — 추측하지 않고 계산 보류로 남긴다 */
      if (/\d/.test(memo)) continue;
      var isSym = /^[○●◎×✕✗✓✔]+$/.test(memo);
      if (isSym) {
        /* 판정 기호 메모는 설명이 기호인 척도에서만, 그 항목의 기호와 같을 때만 허용(적정(×) 등 모순 차단) */
        if (!symbolDesc || cands[c].desc !== memo) continue;
        return { label: cands[c].label, memo: memo, exact: false };
      }
      if (memo.length < 2) continue;
      /* 수식·범위·숫자 이어짐·단위·근사 표현 등은 추측하지 않는다 */
      if (SSV_AMBIG_START_RE.test(bodyT)) continue;
      if (SSV_UNIT_HEAD_RE.test(memo)) continue;
      if (SSV_RANGE_WORD_RE.test(memo) && !(ssvIsAffirmChoice(cands[c].label, cands[c].desc) && ssvIsIntegrityOk(memo))) continue;
      if (!/[\uAC00-\uD7A3]/.test(memo) && !/[A-Za-z]{2,}/.test(memo)) continue;
      /* [2026-12-29 릴리 R3 P1] 라틴문자로 시작하는 메모는 검증된 메모 표지(Check·Note·Remark)만 허용한다.
         mol·mmol·kN·degC·Volt 처럼 목록에 없는 물리·화학 단위·약어를 숫자+메모로 통과시키지 않는다. */
      if (/^[A-Za-z]/.test(memo) && !SSV_MARKER_RE.test(memo)) continue;
      /* 모순 체크리스트 라벨 차단 — 다른 항목의 라벨·기호가 메모에 들어 있거나 고른 라벨을 부정하면 거부 */
      var chosen = cands[c].label;
      var contra = false;
      for (var q = 0; q < items.length; q++) {
        if (!items[q]) continue;
        var ol = trim(items[q].label);
        if (!ol || ol === chosen || /^\d+(?:\.\d+)?$/.test(ol)) continue;
        if (ol.length >= 2 && memo.indexOf(ol) >= 0) { contra = true; break; }
        if (ol.length === 1 && memo.indexOf(ol) === 0) { contra = true; break; }
        var od = trim(items[q].desc);
        if (od && od.length <= 2 && /^[○●◎×✕✗✓✔]+$/.test(od) && memo.indexOf(od) >= 0) { contra = true; break; }
      }
      if (contra) continue;
      if (ssvNegatesLabel(chosen, memo)) continue;
      /* [2026-12-29 릴리 R3 P1] 긍정 판정·등급인데 메모가 부정·확인 불가(부적합·부적정·미확인·미실시 등)면 모순 → 거부 */
      if (ssvIsAffirmChoice(chosen, cands[c].desc) && ssvMemoContradictsAffirm(memo)) continue;
      return { label: chosen, memo: memo, exact: false };
    }
    return null;
  }

  /* 반환: { ok, score, grade, status, reason } */
  function evalScore(freq, sev, rules) {
    if (!rules) return { ok: false, score: '', grade: '', status: 'no_rule', reason: '평가 기준 없음' };
    var op = formulaOp(rules);
    if (!op) {
      var rawF = trim(rules.formula);
      return { ok: false, score: '', grade: '', status: 'unsupported_formula', reason: rawF ? ('지원하지 않는 계산식: ' + rawF) : '계산식 미확인 — 확인 필요' };
    }
    if (!rules.freq || !rules.sev) return { ok: false, score: '', grade: '', status: 'missing_scale', reason: '빈도·강도 척도 미확인' };
    var scProbF = scaleProblems(rules.freq), scProbS = scaleProblems(rules.sev);
    if (scProbF || scProbS) return { ok: false, score: '', grade: '', status: 'invalid_scale', reason: '척도 오류 — ' + (scProbF || scProbS) };
    var grProb = gradeProblems(rules);
    if (grProb) return { ok: false, score: '', grade: '', status: 'invalid_grades', reason: '등급 기준 오류 — ' + grProb };
    if (!trim(freq) || !trim(sev)) return { ok: false, score: '', grade: '', status: 'missing_value', reason: '빈도·강도 미입력' };
    var f = scaleNumber(rules.freq, freq);
    if (!isFinite(f)) return { ok: false, score: '', grade: '', status: 'invalid_freq', reason: '빈도 값이 척도에 없음: ' + trim(freq) };
    var s = scaleNumber(rules.sev, sev);
    if (!isFinite(s)) return { ok: false, score: '', grade: '', status: 'invalid_sev', reason: '강도 값이 척도에 없음: ' + trim(sev) };
    var out = op === 'add' ? f + s : f * s;
    out = Math.round(out * 1e6) / 1e6;
    var sc = String(out);
    return { ok: true, score: sc, grade: gradeOf(sc, rules), status: 'ok', reason: '' };
  }
  /* 위험도 = 규칙의 계산식. 검증되지 않은 값은 빈칸(추측하지 않는다). */
  function computeScore(freq, sev, rules) {
    return evalScore(freq, sev, rules).score;
  }
  /* 등급 = 규칙의 등급 기준표에 들어가는 이름만. 없으면 빈칸. */
  function gradeOf(score, rules) {
    var n = strictNum(score);
    if (!isFinite(n) || !rules || !rules.grades || !rules.grades.length) return '';
    if (gradeProblems(rules)) return '';
    var hit = '';
    rules.grades.forEach(function (g) {
      if (hit || !g) return;
      var lo = strictNum(g.min), hi = strictNum(g.max);
      if (isFinite(lo) && isFinite(hi) && n >= lo && n <= hi) hit = g.label;
      else if (isFinite(lo) && !isFinite(hi) && n >= lo) hit = g.label;
      else if (!isFinite(lo) && isFinite(hi) && n <= hi) hit = g.label;
    });
    return hit;
  }

  function columnsOf(rules) {
    var kind = (rules && rules.kind) || st.kind;
    var base = (COLSETS[kind] || COLSETS.freq_sev).slice();
    /* 잔여위험 칸은 규칙이 재평가를 확인해 준 경우에만 기본 열에 넣는다(KOSHA 프리셋은 없음) */
    if (rules && rules.residual === true && base.indexOf('residual') < 0) base.push('residual');
    /* 표준 문서가 열 이름을 알려 줬으면 그 이름·순서를 먼저 쓴다(양식과 같은 말로 보이게) */
    if (rules && rules.columns && rules.columns.length) {
      var mapped = rules.columns.map(function (c) { return c.key; }).filter(Boolean);
      var hasHazard = mapped.indexOf('hazard') >= 0;
      if (hasHazard) {
        var out = mapped.filter(function (k, i) { return mapped.indexOf(k) === i; });
        ['phase', 'task', 'hazard', 'measure'].forEach(function (k) {
          if (out.indexOf(k) < 0 && (k === 'phase' || k === 'task')) out.unshift(k);
        });
        if (out.indexOf('measure') < 0) out.push('measure');
        return out;
      }
    }
    return base;
  }
  function headerOf(col, rules) {
    if (col === 'freq' && rules && rules.freq && rules.freq.label) return rules.freq.label;
    if (col === 'sev' && rules && rules.sev && rules.sev.label) return rules.sev.label;
    if (rules && rules.columns && rules.columns.length) {
      for (var i = 0; i < rules.columns.length; i++) if (rules.columns[i].key === col) return rules.columns[i].header;
    }
    return HEAD[col] || col;
  }

  /* ------------------------------------------------------------- 규칙 저장 */
  function readActive() {
    var idn = authSnap();
    if (!idn.ok) return {};
    var v = lsGet(scopedKey(LS_ACTIVE, idn));
    return (v && typeof v === 'object') ? v : {};
  }
  function writeActive(kind, rules) {
    var idn = authSnap();
    if (!idn.ok) return false;   /* identity 불명확 — 쓰지 않는다(fail-closed) */
    var all = readActive();
    if (rules) all[kind] = rules; else delete all[kind];
    return writeScoped(LS_ACTIVE, all);
  }
  /* 주어진 객체에서 비어 있지 않은 소유자 표기 값만 중복 없이 모은다(앞뒤 공백 무시). */
  function ownerValuesOf(obj, keys) {
    var out = [];
    (keys || []).forEach(function (k) {
      if (obj && obj[k] != null) { var s = String(obj[k]).replace(/^\s+|\s+$/g, ''); if (s !== '') out.push(s); }
    });
    return out.filter(function (v, i) { return out.indexOf(v) === i; });
  }
  /* D05 — 소유자 별칭(ownerId·owner_id·user_id·userId)을 항상 같은 집합으로 본다.
     존재하는 별칭이 서로 다른 값이면 어느 쪽이 맞든 거부한다(예: {ownerId:B, user_id:A}). */
  var OWNER_KEYS = ['ownerId', 'owner_id', 'user_id', 'userId'];
  /* 로컬 보관함 항목 하나의 소유자 검증 — 존재하는 모든 소유자 별칭이 같아야 하고,
     다르면(충돌) 계정·게스트 모두 거부한다. 회원은 소유자 누락도 거부(fail-closed),
     게스트는 소유자 없음(구형 게스트 항목)·'guest' 만 허용한다. */
  function localProfileOwnedBy(p, idn) {
    if (!p || typeof p !== 'object') return false;
    var vals = ownerValuesOf(p, OWNER_KEYS);
    if (vals.length > 1) return false;                    /* 소유자 별칭 불일치 → 거부 */
    if (idn.kind === 'member') {
      if (!vals.length) return false;                     /* 소유자 누락 → 거부 */
      return vals[0] === idn.uid;
    }
    if (!vals.length) return true;
    return vals[0] === 'guest';
  }
  /* DB 응답 원본 레코드의 소유자 검증(D05) — 매핑·ownerId 덮어쓰기 **전에** 원본만 본다.
     행 자체의 owner 열(user_id 등)이 반드시 있어야 하고 현재 계정 uid 와 같아야 한다.
     rules 안의 owner 표기가 행 소유자와 다르면 충돌로 거부한다(누락·충돌·타 계정 → fail-closed). */
  function remoteRowOwner(r, uid) {
    if (!r || typeof r !== 'object') return { ok: false, why: 'invalid_row' };
    var rowVals = ownerValuesOf(r, OWNER_KEYS);
    if (!rowVals.length) return { ok: false, why: 'owner_missing' };
    if (rowVals.length > 1) return { ok: false, why: 'owner_conflict' };
    if (rowVals[0] !== String(uid)) return { ok: false, why: 'foreign_owner' };
    var rules = r.rules && typeof r.rules === 'object' ? r.rules : null;
    if (rules) {
      var ruleVals = ownerValuesOf(rules, OWNER_KEYS);
      if (ruleVals.length > 1) return { ok: false, why: 'owner_conflict' };
      if (ruleVals.length === 1 && ruleVals[0] !== String(uid)) return { ok: false, why: 'owner_conflict' };
    }
    return { ok: true, owner: String(uid) };
  }
  function readLocalProfiles() {
    var idn = authSnap();
    if (!idn.ok) return [];
    var v = lsGet(scopedKey(LS_PROFILES, idn));
    if (!Array.isArray(v)) return [];
    /* 계정별 키 안이라도 소유자가 다른·충돌하는·누락한 항목은 버린다(방어). */
    return v.filter(function (p) { return localProfileOwnedBy(p, idn); });
  }
  function writeLocalProfiles(arr) {
    var idn = authSnap();
    if (!idn.ok) return false;
    return writeScoped(LS_PROFILES, (arr || []).slice(0, 40));
  }

  function authClient() {
    try { return (window.HSEAuth && window.HSEAuth.client) ? window.HSEAuth.client() : null; } catch (e) { return null; }
  }
  function isMember() {
    var idn = authSnap();
    return !!(idn.ok && idn.kind === 'member');
  }

  /* 계정 DB 표가 없다는 사실(PGRST205/권한 오류)은 이번 방문 동안 기억한다 —
     페이지를 열 때마다 404 를 다시 부르지 않게. 계정별로 구분해 다른 계정·게스트와 섞지 않는다. */
  function dbMissKey() {
    var idn = authSnap();
    if (!idn.ok) return null;
    return 'hse.jsa.eval.dbmissing.' + (idn.kind === 'member' ? ('u.' + encodeURIComponent(idn.uid).slice(0, 80)) : 'guest');
  }
  function dbMark() { try { var k = dbMissKey(); return !!k && window.sessionStorage.getItem(k) === '1'; } catch (e) { return false; } }
  function dbMarkSet(on) { try { var k = dbMissKey(); if (!k) return; if (on) window.sessionStorage.setItem(k, '1'); else window.sessionStorage.removeItem(k); } catch (e) { /* ignore */ } }

  /* 보관함 불러오기 — 계정 주체별 저장소만 읽는다.
     · identity 불명확 → 빈 목록(fail-closed, 저장소 미접근)
     · 회원 → 이 계정 전용 로컬 보관함 + (가능하면) 계정 DB. await 뒤 계정·세대가 바뀌었으면 응답을 버린다.
     · 게스트 → 게스트 전용 로컬 보관함만. */
  async function loadProfiles() {
    var idn = authSnap();
    if (!idn.ok) { st.profiles = []; st.db = 'none'; return st.profiles; }
    var local = readLocalProfiles();
    st.profiles = local.slice();
    if (idn.kind !== 'member') { st.db = 'guest'; return st.profiles; }
    if (dbMark()) { st.db = 'none'; return st.profiles; }
    var c = authClient();
    if (!c) { st.db = 'none'; return st.profiles; }
    var stillSame = function () {
      var now = authSnap();
      return sameIdentity(now, idn) && now.epoch === idn.epoch;
    };
    try {
      var res = await c.from(SB_TABLE).select('*').order('updated_at', { ascending: false }).limit(40);
      if (!stillSame()) return st.profiles;          /* 늦은 응답 — 현재 계정 상태를 덮지 않는다 */
      if (res && res.error) {
        st.db = 'none';
        dbMarkSet(true);
        st.profiles = readLocalProfiles();
        return st.profiles;
      }
      st.db = 'ok';
      dbMarkSet(false);
      /* D05: 매핑 전에 원본 행의 소유자를 검증한다 — 예전에는 ownerId: idn.uid 로 먼저 덮어쓴 뒤
         걸러서, user_id 가 타 계정인 행이 현재 계정 것으로 통과했다. */
      var rejected = { count: 0, reasons: {} };
      var remote = ((res && res.data) || []).map(function (r) {
        var chk = remoteRowOwner(r, idn.uid);
        if (!chk.ok) {
          rejected.count++;
          rejected.reasons[chk.why] = (rejected.reasons[chk.why] || 0) + 1;
          return null;
        }
        var rules = r.rules && typeof r.rules === 'object' ? r.rules : {};
        return Object.assign({}, rules, {
          id: r.id, origin: 'remote', name: r.name || rules.name || '저장 규칙',
          kind: r.kind || rules.kind, updatedAt: r.updated_at || '', ownerId: chk.owner
        });
      }).filter(function (p) { return !!p && String(p.ownerId || '') === idn.uid; });
      st.remoteRejected = rejected;
      var seen = {};
      remote.forEach(function (p) { if (p.name) seen[p.name] = 1; });
      st.profiles = remote.concat(readLocalProfiles().filter(function (p) { return p && !seen[p.name]; }));
      return st.profiles;
    } catch (e) {
      if (!stillSame()) return st.profiles;
      st.db = 'none';
      dbMarkSet(true);
      st.profiles = readLocalProfiles();
      return st.profiles;
    }
  }

  async function saveProfile(name) {
    var rules = st.rules;
    if (!rules) { toast('먼저 평가 기준을 만들어 주세요.', 'err'); return null; }
    var idn = authSnap();
    if (!idn.ok) { toast('계정 정보를 확인하는 중입니다. 잠시 후 다시 시도해 주세요.', 'warn'); return null; }  /* fail-closed */
    var label = trim(name).slice(0, 40) || (rules.name + ' · ' + new Date().toISOString().slice(0, 10));
    var rec = Object.assign({}, rules, { name: label, ownerId: idn.kind === 'member' ? idn.uid : '' });
    /* 소유자 표기는 ownerId 하나로 정규화 — 규칙 안에 남은 다른 owner 표기가 충돌을 만들지 않게 한다 */
    try { delete rec.owner_id; delete rec.user_id; delete rec.userId; } catch (e) { /* ignore */ }
    var stillSame = function () {
      var now = authSnap();
      return sameIdentity(now, idn) && now.epoch === idn.epoch;
    };
    if (idn.kind === 'member') {
      var c = authClient();
      if (c) {
        try {
          var res = await c.from(SB_TABLE).insert({ name: label, kind: rec.kind, rules: rec }).select('*').single();
          if (!stillSame()) return null;            /* 늦은 응답 — 현재 계정 상태를 건드리지 않는다 */
          if (res && res.error) throw res.error;
          st.db = 'ok';
          dbMarkSet(false);
          rec.id = res.data.id; rec.origin = 'remote';
          st.profiles.unshift(rec);
          toast('내 계정에 저장했습니다 — 다른 기기에서 로그인하면 그대로 불러옵니다.', 'ok');
          return rec;
        } catch (e) {
          if (!stillSame()) return null;
          /* 표가 아직 없거나 저장이 막힌 경우 — 공용(게스트) 저장소가 아니라 이 계정 전용 브라우저 보관함에만 저장 */
          st.db = 'none';
          var why = String((e && e.message) || e).slice(0, 120);
          saveLocalProfile(rec);
          toast('계정 DB에 저장하지 못해 이 계정의 브라우저 보관함에만 저장했습니다. (' + why + ')', 'warn');
          return rec;
        }
      }
      st.db = 'none';
      saveLocalProfile(rec);
      toast('계정 DB에 연결하지 못해 이 계정의 브라우저 보관함에만 저장했습니다.', 'warn');
      return rec;
    }
    saveLocalProfile(rec);
    toast('이 브라우저에 저장했습니다. 로그인하면 내 계정에 저장되어 다른 기기에서도 쓸 수 있습니다.', 'ok');
    return rec;
  }
  function saveLocalProfile(rec) {
    var idn = authSnap();
    if (!idn.ok) return;
    var arr = readLocalProfiles().filter(function (p) { return p && p.name !== rec.name; });
    arr.unshift(Object.assign({}, rec, { id: rec.id || uid(), origin: 'local', ownerId: idn.kind === 'member' ? idn.uid : '', updatedAt: new Date().toISOString() }));
    writeLocalProfiles(arr);
    var remoteRest = (st.profiles || []).filter(function (p) { return p && p.origin === 'remote' && p.name !== rec.name; });
    st.profiles = arr.concat(remoteRest);
  }

  async function deleteProfile(rec) {
    if (!rec) return;
    var idn = authSnap();
    if (!idn.ok) { toast('계정 정보를 확인하는 중입니다. 잠시 후 다시 시도해 주세요.', 'warn'); return; }
    var stillSame = function () {
      var now = authSnap();
      return sameIdentity(now, idn) && now.epoch === idn.epoch;
    };
    if (rec.origin === 'remote') {
      /* 원격 삭제는 같은 계정(회원)일 때만 */
      if (idn.kind !== 'member') { toast('계정 정보를 확인하는 중입니다. 잠시 후 다시 시도해 주세요.', 'warn'); return; }
      var c = authClient();
      if (c) {
        try {
          var res = await c.from(SB_TABLE).delete().eq('id', rec.id);
          if (!stillSame()) return;
          if (res && res.error) throw res.error;
        } catch (e) {
          if (!stillSame()) return;
          toast('계정에서 삭제하지 못했습니다: ' + String((e && e.message) || e).slice(0, 100), 'err'); return;
        }
      }
    } else {
      writeLocalProfiles(readLocalProfiles().filter(function (p) { return p && p.id !== rec.id && p.name !== rec.name; }));
    }
    st.profiles = (st.profiles || []).filter(function (p) { return p.id !== rec.id; });
    toast('보관 규칙을 지웠습니다.', 'ok');
    renderProfiles();
  }

  /* ------------------------------------------------- 계정 전환 시 동기 즉시 초기화
     인증 전환(로그아웃·계정 전환·세션 오류)이 일어나면 화면·st.rules·st.profiles·standard pending 을
     그 자리에서(동기로) 비운다. 이전 계정의 기준·프로필이 새 계정 화면에 한 순간도 남지 않게 한다. */
  function resetEvalMemory() {
    st.rules = null; st.kind = 'jsa'; st.profiles = []; st.db = null; st.rec = null;
    st.remoteRejected = { count: 0, reasons: {} };
    try { cancelStandardImport('reset'); } catch (e) { pendingStandard = null; }
    var std = $('evalStdStatus'); if (std) { std.classList.add('hidden'); std.innerHTML = ''; }
    var ed = $('evalEditorBox'); if (ed) { ed.open = false; ed.innerHTML = ''; }
    var kindEl = $('evalResultKind'); if (kindEl) { kindEl.classList.add('hidden'); kindEl.innerHTML = ''; }
    var ruleEl = $('evalResultRule'); if (ruleEl) ruleEl.innerHTML = '';
    try { paintMethods(); renderActiveRow(); renderRulesCard(); renderProfiles(); render(); } catch (e) { /* 초기 부팅 전 */ }
  }
  function clearOnAuthTransition() {
    resetEvalMemory();
    st.identityKey = 'unknown';
    if (printTimer) { clearTimeout(printTimer); printTimer = null; }
    if (printCleanup) { var c = printCleanup; printCleanup = null; try { c(); } catch (e) { /* ignore */ } }
  }
  var identitySyncTimer = null, identitySyncTries = 0;
  function syncEvalIdentity(force) {
    var idn = authSnap();
    var key = idn.ok ? (idn.key + '|' + idn.epoch) : 'unknown';
    if (!force && key === st.identityKey) return;
    resetEvalMemory();
    st.identityKey = key;
    if (!idn.ok) return;   /* identity 불명확 — fail-closed: 저장소를 읽지 않는다 */
    var saved = readScoped(LS_METHOD);
    saved = String(saved == null ? '' : saved).replace(/"/g, '');
    setKind(KINDS[saved] && saved !== 'jsa' ? saved : 'jsa', { quiet: true });
    loadProfiles().then(function () { renderProfiles(); });
  }
  function scheduleIdentitySync() {
    /* 전환 직후에는 JSA 상태 확정까지 한두 틱 걸린다 — identity 가 확정될 때까지 짧게 재시도 */
    if (identitySyncTimer) clearTimeout(identitySyncTimer);
    identitySyncTries = 0;
    var tick = function () {
      identitySyncTimer = null;
      var idn = authSnap();
      var key = idn.ok ? (idn.key + '|' + idn.epoch) : 'unknown';
      if (key !== st.identityKey) { syncEvalIdentity(false); return; }
      if (!idn.ok && identitySyncTries < 20) { identitySyncTries++; identitySyncTimer = setTimeout(tick, 150); }
    };
    identitySyncTimer = setTimeout(tick, 0);
  }

  /* 평가 기준 변경이 문서 내용(점수·등급 등)을 실제로 바꿨는지 판정하기 위한 지문.
     같은 값으로 다시 그리는 단순 render 는 지문이 같아 검토 완료를 불필요하게 풀지 않는다. */
  function docEvalFingerprint(doc) {
    if (!doc || !Array.isArray(doc.phases)) return '';
    try {
      return JSON.stringify(doc.phases.map(function (ph) {
        return ((ph && ph.rows) || []).map(function (row) {
          if (!row) return null;
          var flip = function (h) {
            return h ? [h.freq || '', h.sev || '', h.score || '', h.grade || '', h.residual || '', h.check || '', h.m4 || '',
              h.manualScore || '', h.manualGrade || '', h.calcScore || '', h.calcGrade || '', h.reviewRequired || '',
              h.reviewLabel || '', h.evalPending || '', h.aiScore || '', h.aiGrade || '', h.scoreSource || '',
              h.defaulted || '', h.defaultFields || '', h.evalIssue || '', h.scaleMemoValidated || ''] : null;
          };
          var rowFlip = [row.freq || '', row.sev || '', row.score || '', row.grade || '', row.reviewRequired || '', row.reviewLabel || '', row.evalPending || ''];
          var hs = Array.isArray(row.hazards) ? row.hazards : null;
          return hs ? [rowFlip, hs.map(flip)] : [rowFlip, flip(row)];
        });
      }));
    } catch (e) { return ''; }
  }
  /* 평가 기준 변경(방식 전환·규칙 적용·보관 규칙 불러오기·표준 문서 기준)으로 문서 내용이 바뀔 때만
     JSA.markEdited() 로 편집 표시·검토 완료 해제를 남긴다. */
  function evalBasisSig() {
    return st.kind + '|' + (st.rules ? JSON.stringify(st.rules) : '');
  }
  function markDocIfChanged(beforeFp, beforeSig) {
    var doc = liveDoc();
    if (!doc) return false;
    var changed = false;
    if (beforeFp != null && docEvalFingerprint(doc) !== beforeFp) changed = true;
    if (beforeSig != null && evalBasisSig() !== beforeSig) changed = true;
    if (!changed) return false;
    try {
      if (window.JSA && JSA.markEdited) {
        st.silent = true;
        try { JSA.markEdited(); } finally { st.silent = false; }
      }
    } catch (e) { st.silent = false; }
    return true;
  }

  /* 평가 방식을 바꾸면 앞 방식의 칸(예: 빈도×강도의 등급 '보통')이 새 방식 기준에 없는 값으로 남는다.
     새 방식으로 바꿀 때는 앞 방식 전용 칸·표시를 지우고, 새 기준의 기본값(또는 확인 필요)을 다시 계산한다.
     (JSA 로 돌리거나 JSA 에서 돌릴 때는 저장본 복원을 위해 지우지 않는다.) */
  /* 숫자형(빈도×강도·4M·업로드 표준) 기법인지 — 척도가 호환될 수 있는 숫자-대-숫자 전환 판정에 쓴다 */
  function isNumericKind(k) { return k === 'freq_sev' || k === 'fourm' || k === 'custom'; }
  function clearEvalOnKindChange(doc, newKind, prevKind) {
    if (!doc || !newKind || newKind === 'jsa') return;
    /* 이전 방식 표기가 없으면 문서 내용으로 추정한다(보수적: freq·sev 값이 있으면 숫자형으로 본다) */
    if (!prevKind) {
      var hasNum = false;
      (doc.phases || []).forEach(function (ph) {
        (ph.rows || []).forEach(function (row) {
          if (!row) return;
          (Array.isArray(row.hazards) && row.hazards.length ? row.hazards : [row]).forEach(function (p) {
            if (p && (trim(p.freq) || trim(p.sev))) hasNum = true;
          });
        });
      });
      prevKind = hasNum ? 'freq_sev' : '';
    }
    /* [2026-12-28 릴리 R2 P0] 숫자형 → 숫자형 전환(빈도×강도 ↔ 4M ↔ 업로드 표준):
       기존 값과 필드별 출처(defaultFields·evalIssue=fatal_unconfirmed·scoreSource·reviewRequired)를 보존한다.
       이전에는 출처를 지우고 값만 남겨 ensure 재계산에서 미확인 임시값이 확정(computed)으로 승격됐다.
       출처가 남으므로 ensure 가 다시 계산해도 기본값은 default/pending 으로 남고 치명 위험 HOLD 도 유지된다. */
    if (isNumericKind(newKind) && isNumericKind(prevKind)) {
      (doc.phases || []).forEach(function (ph) {
        (ph.rows || []).forEach(function (row) {
          if (!row) return;
          var pairs = (Array.isArray(row.hazards) && row.hazards.length) ? row.hazards : [row];
          pairs.forEach(function (p) {
            if (!p) return;
            /* 숫자형에 쓰지 않는 칸만 정리 — 등급·잔여위험은 새 기준으로 다시 계산된다 */
            clearKey(p, 'check');
            clearKey(p, 'grade');
            clearKey(p, 'residual');
          });
          syncRowAliases(row);
        });
      });
      return;
    }
    /* 숫자형 ↔ 체크리스트/3단계처럼 호환되지 않는 전환은 앞 방식의 칸·출처를 모두 지우고
       새 기준의 기본값(또는 확인 필요)을 다시 계산한다. */
    var drop = newKind === 'checklist' ? ['freq', 'sev', 'score', 'grade', 'residual', 'm4']
      : newKind === 'level3' ? ['freq', 'sev', 'score', 'grade', 'residual', 'check', 'm4']
        : ['check', 'grade', 'residual'];
    (doc.phases || []).forEach(function (ph) {
      (ph.rows || []).forEach(function (row) {
        if (!row) return;
        var pairs = (Array.isArray(row.hazards) && row.hazards.length) ? row.hazards : [row];
        pairs.forEach(function (p) {
          if (!p) return;
          drop.forEach(function (k) { clearKey(p, k); });
          EVAL_META_KEYS.forEach(function (k) { clearKey(p, k); });
          clearKey(p, 'evalEdited');
        });
        syncRowAliases(row);
      });
    });
  }

  /* --------------------------------------------------------- 평가 방식 선택 */
  function setKind(kind, opts) {
    opts = opts || {};
    if (!KINDS[kind]) kind = 'jsa';
    var prevKind = st.kind;
    var beforeFp = docEvalFingerprint(liveDoc());
    var beforeSig = evalBasisSig();
    st.kind = kind;
    if (kind === 'jsa') {
      st.rules = null;
    } else if (opts.rules) {
      st.rules = normRules(Object.assign({ kind: kind }, opts.rules));
    } else {
      var act = readActive()[kind];
      /* 이전 '예시 기준' 저장본은 버리고 KOSHA 공식 프리셋으로 넘어간다 */
      if (act && act.example && KOSHA[kind]) act = null;
      var preset = KOSHA[kind] || EXAMPLES[kind] || KOSHA.freq_sev;
      st.rules = act ? normRules(act) : normRules(preset);
      if (st.rules && !act && !st.rules.kosha) st.rules.example = true;
    }
    writeScoped(LS_METHOD, kind);
    if (prevKind !== kind && prevKind !== 'jsa' && kind !== 'jsa') clearEvalOnKindChange(liveDoc(), kind, prevKind);
    paintMethods();
    renderActiveRow();
    renderRulesCard();
    renderProfiles();
    render();
    markDocIfChanged(beforeFp, beforeSig);
    try { if (window.JSA && JSA.syncOutputButtons) JSA.syncOutputButtons(); } catch (e) { /* ignore */ }
    /* 기법에 따라 「JSA」/「위험성평가」 문구(생성 방식 선택·내 양식으로 출력)를 바꾼다 */
    try { if (window.JSA && JSA.paintEvalWording) JSA.paintEvalWording(); } catch (e) { /* ignore */ }
    if (kind !== 'jsa' && !opts.quiet) {
      var box = $('evalStdBox');
      if (box && !box.open && !(readActive()[kind])) box.open = true;
    }
  }
  function resetToKosha() {
    var k = KOSHA[st.kind] ? st.kind : 'freq_sev';
    var all = readActive();
    delete all[st.kind];
    delete all[k];
    writeScoped(LS_ACTIVE, all);
    setKind(k, { quiet: true });
    toast('KOSHA 공식 기준(안내서)으로 되돌렸습니다.', 'ok');
  }
  function paintMethods() {
    var box = $('evalMethodSelect');
    if (!box) return;
    box.querySelectorAll('[data-eval]').forEach(function (b) {
      var on = b.getAttribute('data-eval') === st.kind;
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      /* 사이트의 기존 선택 표시(.mode-on = 호박색 테두리)를 그대로 쓴다 */
      b.classList.toggle('mode-on', on);
    });
    var hint = $('evalMethodHint');
    if (hint) {
      hint.innerHTML = st.kind === 'jsa'
        ? '기본은 <b>JSA</b>입니다 — 3단계 분석표를 그대로 만듭니다. 회사 양식·표준이 있으면 위에서 다른 방식을 고르세요.'
        : '<b>' + esc(KINDS[st.kind].name) + '</b> 기준으로 위험도·등급을 함께 만듭니다. ' +
          (st.rules && st.rules.kosha
            ? '기본 제공하는 <b>KOSHA 공식 기준 (안내서)</b>이며, 아래에서 회사 표준 문서를 올리면 회사 기준으로 바뀝니다.'
            : '기준은 아래 「회사 위험성평가 표준·양식 등록」에서 올리거나 직접 고칠 수 있습니다.');
    }
  }
  function renderActiveRow() {
    var el = $('evalActiveRow');
    if (!el) return;
    if (!st.rules) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    var r = st.rules;
    var bits = [];
    bits.push('<span class="chip bg-white text-slate-700 border border-slate-300">' + esc(KINDS[r.kind].icon) + ' ' + esc(r.name) + '</span>');
    if (r.kosha) bits.push('<span class="chip bg-emerald-50 text-emerald-800 border border-emerald-300" title="' + esc(KOSHA_SRC) + '">KOSHA 공식 기준 (안내서)</span>');
    else if (r.example) bits.push('<span class="chip bg-amber-50 text-amber-800 border border-amber-300" title="회사 문서에서 확인한 값이 아니라 사이트가 보여 주는 예시입니다">예시 기준</span>');
    if (r.formula) bits.push('<span class="text-[11px] text-slate-600">계산식 <b>' + esc(r.formula) + '</b></span>');
    if (r.freq && r.sev) bits.push('<span class="text-[11px] text-slate-600">' + esc(r.freq.label) + ' ' + r.freq.items.length + '단계 · ' + esc(r.sev.label) + ' ' + r.sev.items.length + '단계</span>');
    if (r.check && r.check.items && r.check.items.length) bits.push('<span class="text-[11px] text-slate-600">' + esc(r.check.label) + ' ' + r.check.items.length + '단계 (' + esc(r.check.items.map(function (i) { return i.label + (i.desc ? ' ' + i.desc : ''); }).join(' · ')) + ')</span>');
    if (r.cutoff) bits.push('<span class="text-[11px] text-slate-600">' + (r.kind === 'checklist' ? '조치 기준' : '기준') + ' <b>' + esc(r.cutoff) + '</b></span>');
    if (r.residual === true) bits.push('<span class="text-[11px] text-slate-600">잔여위험 재평가</span>');
    var reset = r.kosha ? '' : '<button type="button" id="evalKoshaReset" class="ml-auto shrink-0 px-2 py-1 rounded-lg border border-emerald-300 bg-white text-emerald-800 text-[11px] font-bold hover:bg-emerald-50 transition">KOSHA 공식 기준으로 초기화</button>';
    el.classList.remove('hidden');
    el.innerHTML = '<div class="flex flex-wrap items-center gap-1.5">' + bits.join('') + reset + '</div>' +
      (r.source ? '<p class="mt-1 text-[10.5px] text-slate-500">근거: ' + esc(r.source) + '</p>' : '');
    var rb = $('evalKoshaReset');
    if (rb) rb.addEventListener('click', resetToKosha);
  }

  /* ----------------------------------------------------- 표준 문서 업로드 */
  function setStdStatus(html, kind) {
    var el = $('evalStdStatus');
    if (!el) return;
    if (!html) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    el.classList.remove('hidden');
    el.className = 'mt-2 rounded-xl border p-2.5 text-[11.5px] leading-relaxed ' + (
      kind === 'err' ? 'border-rose-300 bg-rose-50 text-rose-900'
        : kind === 'ok' ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
          : kind === 'warn' ? 'border-amber-300 bg-amber-50 text-amber-900'
            : 'border-slate-200 bg-white text-slate-700');
    el.innerHTML = html;
  }

  function extOf(name) { var m = String(name || '').match(/\.([a-z0-9]+)$/i); return m ? m[1].toLowerCase() : ''; }

  /* ================= 표준 문서 이미지 전송 전 가림 (P0-2 · 2026-12-17)
     PR #55 의 「회사 표준 문서 분석」은 사진·스캔 PDF 의 픽셀을 그대로 보냈다.
     보내기 전에 브라우저에서 회사명·부서·이름·연락처·얼굴만 덮는다 —
     기법·척도·등급·계산식처럼 AI 가 읽어야 하는 글자는 그대로 남긴다. */
  /* SEC-06 FOLLOW-UP R3 — 가림 결과 한 장의 보수적 상태('ok' = 자동 가림 확인).
     'ok' 는 결과가 있고 · 오류·부분 OFF·unverified·textUnverified 가 없으며 · 얼굴/글자 두 스캔이
     모두 done 이고 · 가림 엔진이 실제로 돈 것이 확인될 때만. 결과 없음(out=null)·엔진 없음·
     스캔 누락(disabled/failed/unknown)·판단 불가는 모두 'unverified'. */
  function evalMaskStateOf(m) {
    if (!m || typeof m !== 'object') return 'unverified';
    if (m.error) return 'unverified';
    if (m.unverified !== false || m.textUnverified !== false) return 'unverified';
    if (m.faceScan !== 'done' || m.textScan !== 'done') return 'unverified';
    var eng = String(m.engine == null ? '' : m.engine);
    if (!eng || eng === 'none' || eng === 'off' || eng === 'loading' || eng === 'idle') return 'unverified';
    return 'ok';
  }
  /* 동의 시점의 이미지 묶음·내용 해시·가림 상태 스냅샷 */
  function evalImageDigest(im) {
    var s = String((im && (im.data != null ? im.data : im.b64)) || '');
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return s.length + ':' + (h >>> 0).toString(16) + ':' + String((im && im.mimeType) || '');
  }
  function evalImageSnapshot(images, states) {
    var arr = images || [];
    var st = states || [];
    return Object.freeze({ count: arr.length, sig: arr.map(function (im, i) { return (st[i] === 'ok' ? 'ok' : 'unverified') + '/' + evalImageDigest(im); }).join('|') });
  }
  function evalImageSnapshotSame(snap, images, states) {
    if (!snap) return false;
    var now = evalImageSnapshot(images, states);
    return now.count === snap.count && now.sig === snap.sig;
  }
  async function maskStandardImages(images) {
    var states = images.map(function () { return 'unverified'; });   /* 확인되기 전에는 모두 미확인 */
    var info = { total: images.length, masked: 0, regions: 0, faces: 0, error: '', off: false, verified: 0, unverified: images.length, states: states };
    var R = window.JSARedact;
    if (!R || !R.maskDocDataUrl) { info.error = 'no_engine'; return info; }
    try { if (R.retryText) R.retryText(); } catch (e) { /* ignore */ }
    var anyOn = (R.isPersonOn && R.isPersonOn()) || (R.isTextOn && R.isTextOn());
    if (!anyOn) { info.off = true; return info; }
    for (var i = 0; i < images.length; i++) {
      var im = images[i];
      if (!im || !im.data) continue;
      var url = /^data:/.test(im.data) ? im.data : ('data:' + (im.mimeType || 'image/jpeg') + ';base64,' + im.data);
      setStdStatus('<b>표준 문서 이미지에서 개인정보를 가리는 중…</b> (' + (i + 1) + '/' + images.length + '장) 회사명·부서·이름·연락처·얼굴만 덮고, 기법·척도·등급 글자는 남깁니다.', 'busy');
      var out = null;
      try { out = await R.maskDocDataUrl(url, { form: null }); } catch (e) { out = null; }
      if (!out) { info.error = info.error || 'mask_failed'; continue; }
      if (out.masked && out.b64) { im.data = out.b64; im.mimeType = 'image/jpeg'; info.masked++; }
      info.regions += out.count || 0;
      info.faces += out.faces || 0;
      if (out.error === 'ocr_unavailable') info.error = 'ocr_unavailable';
      else if (out.error && out.error !== 'ocr_off' && !info.error) info.error = out.error;
      /* R2 — 장별 상태: 얼굴만 가려지고 글자 OCR 가 꺼진 부분 OFF(ocr_off), unverified·textUnverified·오류·
         엔진 없음은 절대 'ok' 로 올리지 않는다. */
      states[i] = evalMaskStateOf(out);
    }
    info.verified = states.filter(function (s) { return s === 'ok'; }).length;
    info.unverified = images.length - info.verified;
    return info;
  }

  /* SEC-06 FOLLOW-UP — 표준 문서 이미지 전송 직전 확인(동의·가림 확인). js/jsa.js 와 같은 문구·계약. */
  function evalConfirmImageSend(label, list) {
    var arr = list || [];
    if (!arr.length) return true;
    var unverified = 0;
    arr.forEach(function (p) { if (!p || p.maskState !== 'ok') unverified++; });
    var lines = [
      '[' + (label || '표준 문서') + '] 이미지 ' + arr.length + '장을 외부 AI로 전송합니다.',
      '· 보내는 것: 브라우저에서 가린 문서 이미지 사본과 가려진 문서 본문 텍스트',
      '· 보내지 않는 것: 원본 문서 파일 (서버에 저장하지 않음)',
      '· 전송처: Google Gemini (한도·장애 시 Groq·OpenRouter로 전송될 수 있음, 내 AI 키 연결 시 선택한 공급자)',
      '· 가림 상태: 자동 가림 확인 ' + (arr.length - unverified) + '장 / 미확인 ' + unverified + '장'
    ];
    if (unverified > 0) lines.push('⚠️ 자동 가림을 확인하지 못한 이미지가 ' + unverified + '장 있습니다. 직접 확인하지 않았다면 취소를 눌러 주세요.');
    lines.push('자동 가림은 모든 개인정보를 확인한다고 보장하지 않습니다. 화면에서 가림을 확인했고 위 전송에 동의합니까?');
    try { return !!window.confirm(lines.join('\n')); } catch (e) { return false; }
  }

  function checkedKeyPayload(){
    var B=window.HSEBYOK;
    var s=null,p=null;
    try{
      if(!B||B.analysisAllowed()!==true)throw Error('blocked');
      s=B.state();p=B.payload();
    }catch(_){throw Error('내 AI 키 상태를 확인하지 못해 요청을 중단했습니다. 자동 전환하지 않습니다.');}
    if(!s||s.blocked||!p||typeof p!=='object')throw Error('내 AI 키 상태를 확인하지 못해 요청을 중단했습니다. 자동 전환하지 않습니다.');
    var route=String(s.route||(p&&p.aiRoute)||'');
    if(route==='byok'&&s.hasKey!==true)throw Error('개인 API 키(BYOK) 경로가 선택되었지만 저장된 키가 없습니다. 키를 등록하거나 「사이트 기본 무료 AI」를 선택해 주세요.');
    if(route!=='free'&&route!=='byok')throw Error('내 AI 키 상태를 확인하지 못해 요청을 중단했습니다. 자동 전환하지 않습니다.');
    if(p.aiRoute!==undefined&&p.aiRoute!==route)throw Error('내 AI 키 상태를 확인하지 못해 요청을 중단했습니다. 자동 전환하지 않습니다.');
    if(route==='byok'){
      if(!p.userKey||p.userKey.provider!==s.provider||!p.userKey.apiKey||(p.fallbackToServer===true)!==(s.fallbackToServer===true)||(p.userKey.fallbackToServer===true&&s.fallbackToServer!==true))throw Error('내 AI 키 상태를 확인하지 못해 요청을 중단했습니다. 자동 전환하지 않습니다.');
    }else if(p.userKey)throw Error('내 AI 키 상태를 확인하지 못해 요청을 중단했습니다. 자동 전환하지 않습니다.');
    return p;
  }
  /* Issue #34 ROUTE-01 보완(릴리 8032551568) — 표준 문서 분석도 요청 시작 시점의 불변 경로 스냅샷을 캡처해
     성공·실패 상태 표시에 그 스냅샷만 쓴다(응답 시점의 현재 UI 선택을 다시 읽지 않는다). 키 원문은 담지 않는다. */
  function stdProviderName(id){
    var k=String(id||'').replace(/^user:/,'');
    if(k==='gemini')return 'Gemini';
    if(k==='groq')return 'Groq';
    if(k==='openrouter')return 'OpenRouter';
    if(k==='synthetic'||k==='mock')return '모의 응답';
    return k||'알 수 없음';
  }
  function stdRouteSnapshot(payload){
    var B=window.HSEBYOK,s=null;
    try{s=(B&&typeof B.state==='function')?B.state():null;}catch(_){s=null;}
    var p=(payload&&typeof payload==='object')?payload:{};
    var route=(p.aiRoute==='byok'||(p.userKey&&p.aiRoute!=='free'))?'byok':(p.aiRoute==='free'?'free':(s&&s.route==='byok'?'byok':'free'));
    var provider=route==='byok'?String((p.userKey&&p.userKey.provider)||(s&&s.provider)||'').replace(/^user:/,''):'';
    var fallbackOptIn=route==='byok'&&p.fallbackToServer===true;
    var usingKey=route==='byok'&&(!!p.userKey||!!(s&&s.hasKey&&s.route==='byok'));
    var routeLabel=route==='free'?'사이트 기본 무료 AI':'개인 API 키(BYOK'+(provider?' · 내 '+stdProviderName(provider)+' 키':' · 키 미등록')+')';
    return Object.freeze({route:route,routeLabel:routeLabel,label:routeLabel,provider:provider,usingKey:usingKey,fallbackOptIn:fallbackOptIn});
  }
  /* 경로 스냅샷 비교(동의 시점 stdRouteSnapshot ↔ 요청 직전 snapshot) — 키 원문 없음 */
  function evalRouteSnapshotSame(a,b){
    if(!a||!b)return false;
    return String(a.route||'')===String(b.route||'')&&String(a.provider||'')===String(b.provider||'')&&!!a.usingKey===!!b.usingKey&&!!a.fallbackOptIn===!!b.fallbackOptIn;
  }
  function stdActualInfo(data,snap){
    data=data||{};
    var prov=String(data.provider||'');
    var mock=(data.resultSource==='mock')||data.synthetic===true||/^SYNTHETIC|^MOCK/i.test(String(data.model||''))||/^mock/i.test(prov);
    if(data.usedUserKey)return {mock:mock,actual:'개인 API 키(BYOK · 내 '+stdProviderName(prov)+' 키)'+(data.model?' · '+String(data.model):'')};
    if(/^user:/.test(prov))return {mock:mock,actual:'개인 API 키 실패(내 '+stdProviderName(prov)+' 키)'};
    if(prov)return {mock:mock,actual:(mock?'모의 응답':'사이트 기본 무료 AI')+'('+stdProviderName(prov)+(data.model?' · '+String(data.model):'')+')'};
    if(data.error==='user_key_failed')return {mock:mock,actual:'개인 API 키 실패'};
    if(data.error==='ai_failed'||data.detail==='provider_failed')return {mock:mock,actual:'사이트 기본 무료 AI(제공자 응답 없음)'};
    return {mock:mock,actual:'제공자 응답 없음'};
  }
  function stdRouteStatusHtml(data,snap,opts){
    opts=opts||{};
    var act=stdActualInfo(data,snap);
    var ok=!!(data&&data.ok);
    var bits=[];
    bits.push('<span data-ai-route-selected="'+esc(snap.route)+'" data-ai-route-provider="'+esc(snap.provider||'')+'" data-ai-route-fallback-optin="'+(snap.fallbackOptIn===true?'true':'false')+'">선택 경로: <b>'+esc(snap.routeLabel||snap.label||'요청 경로 정보 없음')+'</b></span>');
    if(opts.actual!==false)bits.push('<span data-ai-actual-provider="'+esc(act.actual)+'">'+(opts.actualPrefix||'실제 사용')+': <b>'+esc(act.actual)+'</b></span>');
    if(ok)bits.push('<span data-ai-result-source="'+(act.mock?'mock':'live')+'">'+(act.mock?'모의(합성) 결과 · 실제 AI 아님':'실제 AI 결과')+'</span>');
    return '<div data-ai-route-status="1" data-ai-route-snapshot="1" class="mt-1 text-[11px] leading-relaxed text-slate-600">'+bits.join(' · ')+'</div>';
  }
  var pendingStandard=null;
  var stdGen = 0, stdAbort = null;   /* 표준 문서 import 세대·요청 취소 */
  function cancelStandardImport(reason) {
    stdGen++;
    if (stdAbort) { try { stdAbort.abort(); } catch (e) { /* ignore */ } stdAbort = null; }
    pendingStandard = null;
    st.busy = false;   /* 이전 요청 세대의 finally 는 gen 불일치로 busy 를 건드리지 않는다 */
  }
  function accountMatchesPending(p) {
    if (!p) return false;
    var idn = authSnap();
    return !!(idn.ok && p.acctKey === (idn.key + '|' + idn.epoch) && p.epoch === ((window.JSA && JSA.state) ? JSA.state.docEpoch : null));
  }
  EV.retryStandardTextOnly=function(){var p=pendingStandard;if(!accountMatchesPending(p)){setStdStatus('문서를 다시 선택해 주세요.','warn');return;}return analyzeStandard(p.file,{textOnly:true});};

  async function analyzeStandard(file,opts) {
    var textOnly=!!(opts&&opts.textOnly),retry=textOnly?pendingStandard:null;
    if(textOnly&&(!retry||retry.file!==file))return;
    if(!file) return;
    if (!textOnly && st.busy) cancelStandardImport('superseded');   /* 새 import = 이전 요청 취소·세대 갱신 */
    if (!textOnly) pendingStandard=null;
    if (!file || st.busy) return;
    var idn0 = authSnap();
    if (!idn0.ok) {
      setStdStatus('<b>계정 정보를 확인하는 중입니다.</b> 잠시 후 다시 시도해 주세요.', 'warn');
      return;
    }
    var acctKey0 = idn0.key + '|' + idn0.epoch;
    var stillAccount = function () {
      var now = authSnap();
      return !!(now.ok && now.key === idn0.key && now.epoch === idn0.epoch);
    };
    if (hseByokBlockInfo()) {
      setStdStatus('<b>표준 문서 분석을 잠시 막았습니다.</b> ' + esc(HSEBYOK_BLOCK_NOTICE), 'warn');
      toast('로그인 정보를 확인하는 중입니다 — 계정 확인 후 다시 시도해 주세요.', 'warn');
      return;
    }
    st.busy = true;
    /* import 세대·계정·문서 세대 재검사 — 늦은 응답은 폐기하고 요청은 취소한다 */
    var myStd = ++stdGen;
    var docEp0 = (window.JSA && JSA.state) ? JSA.state.docEpoch : null;
    var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    stdAbort = ctl;
    var staleStd = function () {
      if (myStd !== stdGen) return true;
      if (!stillAccount()) return true;
      if (((window.JSA && JSA.state) ? JSA.state.docEpoch : null) !== docEp0) return true;
      return false;
    };
    setStdStatus('<b>' + esc(file.name) + '</b> 문서를 읽는 중…', 'busy');
    try {
      var text = '', images = [], sourceCount=0;
      if(retry){text=retry.text;sourceCount=retry.count;}else if (/^(jpe?g|png|webp|heic|heif)$/i.test(extOf(file.name))) {
        /* 사진으로 찍은 표준 문서 — 브라우저에서 축소해 1장만 보낸다 */
        images = [{ mimeType: 'image/jpeg', data: await shrinkImage(file) }];
        if (staleStd()) return;
      } else {
        if (!window.HSEDocExtract) throw new Error('문서 읽기 모듈을 불러오지 못했습니다. 페이지를 새로고침해 주세요.');
        var res = await window.HSEDocExtract.extract(file);
        if (staleStd()) return;
        text = String((res && res.text) || '');
        sourceCount=((res&&res.images)||[]).length;
        images = ((res && res.images) || []).slice(0, 2).map(function (im) {
          return { mimeType: im.mimeType || 'image/jpeg', data: im.b64 || im.data };
        }).filter(function (im) { return im.data; });
      }
      if(!retry)sourceCount=Math.max(sourceCount,images.length);
      if (trim(text).length < 40 && !images.length) {
        throw new Error('문서에서 글자를 거의 읽지 못했습니다(구형 .hwp·스캔 문서). PDF·Word·Excel로 다시 올리거나 「규칙 직접 입력」을 써 주세요.');
      }
      /* 전송 전 가림 — 텍스트 가림이 켜져 있으면 회사명·연락처를 치환한 사본을 보낸다 */
      var masked = text, maskedCount = 0;
      var Red = window.JSARedact;
      try {
        if (Red && Red.isOn && Red.isOn() && text) {
          var out = Red.maskText(text);
          if (out && out.text) { masked = out.text; maskedCount = out.total || 0; }
        }
      } catch (e) { /* 가림 실패는 분석을 막지 않는다 */ }

      var imgMask={total:0,masked:0,regions:0,faces:0,error:'',off:false};
      if(!textOnly&&images.length){
        var p={file:file,text:text,count:sourceCount,originals:images.map(function(x){return Object.assign({},x);}),epoch:(window.JSA&&JSA.state)?JSA.state.docEpoch:null,acctKey:acctKey0};
        pendingStandard=p;
        imgMask=await maskStandardImages(images);
        if(pendingStandard!==p||staleStd())return;
        p.preview=images.map(function(x){return Object.assign({},x);});
      }
      /* SEC-06 FOLLOW-UP — 이미지 전송 직전 확인. 취소하면 이미지·요청을 보내지 않는다(fail-closed).
         R2 — 장별 보수적 가림 상태(states)로 미확인 장수를 세고, 동의 시점의 이미지 묶음·내용 해시·
         가림 상태·공급자 경로를 고정한다. Await 뒤에 달라졌으면 보내지 않는다. */
      var stdImgSnap=null,preRoute=null;
      if(!textOnly&&images.length){
        var imgStates=(imgMask&&imgMask.states)?imgMask.states:[];
        var imgList=images.map(function(_x,i){return {maskState:(imgStates[i]==='ok')?'ok':'unverified'};});
        stdImgSnap=evalImageSnapshot(images,imgStates);
        try{preRoute=stdRouteSnapshot(checkedKeyPayload());}catch(_e){preRoute=null;}
        var gateFn=(window.JSA&&typeof window.JSA.confirmImageSend==='function')?window.JSA.confirmImageSend:evalConfirmImageSend;
        if(!gateFn('표준 문서',imgList)){
          setStdStatus('<b>표준 문서 이미지 전송을 취소했습니다.</b> 이미지는 전송하지 않았습니다. <button type="button" onclick="window.JSAEval && JSAEval.retryStandardTextOnly && JSAEval.retryStandardTextOnly()" class="ml-1 px-2 py-0.5 rounded bg-amber-600 text-white font-bold text-[11px]">이미지 없이 텍스트만으로 분석</button>','warn');
          toast('이미지 전송을 취소했습니다 — 이미지는 전송하지 않았습니다.','warn');
          return;
        }
      }
      if(textOnly&&(!pendingStandard||pendingStandard!==retry))return;
      setStdStatus('<b>표준 문서를 분석하는 중…</b> 기법·척도·등급 기준을 문서에서만 뽑습니다. 보통 5~20초 걸립니다.' +
        (maskedCount ? '<br><span class="text-[11px]">전송 전 가림 ' + maskedCount + '곳을 치환했습니다.</span>' : '') +
        (imgMask.masked ? '<br><span class="text-[11px]">문서 이미지 ' + imgMask.masked + '장 가림(' + imgMask.regions + '곳' + (imgMask.faces ? ' · 얼굴 ' + imgMask.faces : '') + ').</span>' : ''), 'busy');

      var body = {
        text: String(masked).slice(0, 30000), images: textOnly ? [] : images,
        redaction: {
          applied: !!(Red && Red.isOn && Red.isOn()), text: maskedCount,
          images: images.length, imagesMasked: imgMask.masked, imageRegions: imgMask.regions,
          imageFaces: imgMask.faces, audio: 'excluded', local: true
        }
      };
      if (!textOnly && images.length) body.imageConsent = { v: 1, acknowledged: true, maskReviewed: true, images: images.length };
      /* 요청 시작 시점: 전송 payload 와 같은 순간의 불변 경로 스냅샷을 캡처한다 */
      var stdKp=checkedKeyPayload();
      Object.assign(body,stdKp);
      var stdRoute=stdRouteSnapshot(stdKp);
      /* R2 — 동의 시점과 이미지 내용·가림 상태·경로가 다르면 전송을 중단한다 */
      if(stdImgSnap){
        if(!evalImageSnapshotSame(stdImgSnap,images,imgMask&&imgMask.states)){
          setStdStatus('<b>전송 동의 후 문서 이미지가 바뀌어 전송을 중단했습니다.</b> 이미지는 전송하지 않았습니다. 다시 시도해 주세요.','warn');
          toast('동의 후 문서 이미지가 바뀌어 전송을 중단했습니다.','warn');
          return;
        }
        if(preRoute&&!evalRouteSnapshotSame(preRoute,stdRoute)){
          setStdStatus('<b>전송 동의 후 AI 경로가 바뀌어 전송을 중단했습니다.</b> 이미지는 전송하지 않았습니다. 바뀐 경로로 다시 동의해 주세요.','warn');
          toast('동의 후 AI 경로가 바뀌어 전송을 중단했습니다.','warn');
          return;
        }
      }
      if (staleStd()) return;
      var resp = await fetch(API_STD, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()), body: JSON.stringify(body), signal: ctl ? ctl.signal : undefined });
      var data = null;
      try { data = await resp.json(); } catch (e) { data = null; }
      if(textOnly&&pendingStandard!==retry)return;
      /* await 응답 사이 계정·문서·import 세대가 바뀌었으면 결과를 현재 화면·상태에 반영하지 않는다 */
      if (staleStd()) return;
      if (!data) throw new Error('서버 응답을 해석하지 못했습니다. (HTTP ' + resp.status + ')');
      if (!data.ok || !data.rules) {
        var heads = (data.headings || []).map(function (h) { return '<li>' + esc(h) + '</li>'; }).join('');
        setStdStatus('<b>표준 문서를 분석하지 못했습니다.</b> ' + esc(data.message || '') +
          (data.detail ? '<div class="mt-1 text-[10.5px] opacity-70">(' + esc(data.detail) + ')</div>' : '') +
          (heads ? '<details class="mt-1.5"><summary class="cursor-pointer font-bold">문서에서 찾은 관련 줄 보기</summary><ul class="mt-1 list-disc pl-4 text-[11px]">' + heads + '</ul></details>' : '') +
          stdRouteStatusHtml(data, stdRoute, { actualPrefix: '실제 시도/사용' }) +
          '<div class="mt-1.5">아래 <b>「규칙 직접 입력」</b>으로 기법·척도·등급 기준을 직접 적으면 그 기준으로 생성합니다.</div>', 'err');
        openEditor(true);
        return;
      }
      /* 서버 응답(technique 중심) → 화면 규칙 모양 */
      var raw = data.rules || {};
      var tech = raw.technique || {};
      var rules = normRules({
        kind: tech.key, name: tech.name, source: tech.source || '표준 문서에서 추출',
        freq: raw.freq, sev: raw.sev, check: raw.check, formula: raw.formula, grades: raw.grades,
        cutoff: raw.cutoff, residual: raw.residual,
        columns: (Array.isArray(raw.columnKeys) && raw.columnKeys.length) ? raw.columnKeys : raw.columns,
        example: false,
        kosha: false
      });
      rules.example = false;
      rules.kosha = false;
      rules.source = rules.source || '표준 문서에서 추출';
      /* 문서에서 확인하지 못한 항목은 화면에 그대로 알린다(빈칸을 지어내지 않는다) */
      var missing = (data.rules.missing || []).slice(0, 8);
      var beforeFp = docEvalFingerprint(liveDoc());
      var beforeSig = evalBasisSig();
      st.rules = rules;
      st.kind = rules.kind;
      writeActive(rules.kind, rules);
      writeScoped(LS_METHOD, rules.kind);
      paintMethods();
      renderActiveRow();
      renderRulesCard();
      renderProfiles();
      render();
      markDocIfChanged(beforeFp, beforeSig);
      try { if (window.JSA && JSA.syncOutputButtons) JSA.syncOutputButtons(); } catch (e) { /* ignore */ }
      var model = data.provider === 'gemini' ? 'Gemini' : data.provider === 'groq' ? 'Groq' : data.provider === 'openrouter' ? 'OpenRouter' : (data.usedUserKey ? '내 AI 키' : 'AI');
      setStdStatus('<b>표준 문서를 분석했습니다.</b> 기법 <b>' + esc(rules.name) + '</b>' +
        (rules.formula ? ' · 계산식 <b>' + esc(rules.formula) + '</b>' : '') +
        (rules.grades.length ? ' · 등급 ' + rules.grades.length + '단계' : '') +
        ' · <span class="opacity-70">' + esc(model) + '</span>' + (textOnly?' · <b>이미지 '+sourceCount+'장 제외 · 추출 텍스트만 분석</b>':'') +
        stdRouteStatusHtml(data, stdRoute) +
        (missing.length ? '<div class="mt-1.5 rounded-lg bg-amber-100 border border-amber-300 px-2 py-1.5 text-[11px] text-amber-900">문서에서 확인하지 못한 항목: <b>' + esc(missing.join(', ')) + '</b> — 아래에서 직접 채워 주세요.</div>' : '') +
        '<div class="mt-1.5">아래 <b>「이 기준 적용」</b>을 누르면 이 기준으로 분석합니다. 원본 문서는 서버에 저장하지 않고, 뽑아낸 규칙만 저장합니다.</div>', missing.length ? 'warn' : 'ok');
      openEditor(false);
      if (!isMember()) {
        setStdStatus(($('evalStdStatus') || {}).innerHTML + '<div class="mt-1 text-[10.5px] opacity-80">게스트 상태입니다 — 규칙은 이 브라우저에만 저장됩니다. 로그인하면 내 계정에 저장되어 다른 기기에서도 꺼내 씁니다.</div>', 'warn');
      }
    } catch (e) {
      if (e && (e.name === 'AbortError' || staleStd())) return;   /* 취소·계정/문서/세대 변경 — 조용히 폐기 */
      console.error(e);
      setStdStatus('<b>표준 문서를 읽지 못했습니다.</b> ' + esc((e && e.message) || e) + '<div class="mt-1">다른 형식으로 올리거나 <b>「규칙 직접 입력」</b>을 써 주세요.</div>', 'err');
      openEditor(true);
    } finally {
      if (myStd === stdGen) { st.busy = false; if (stdAbort === ctl) stdAbort = null; }
    }
  }

  function shrinkImage(file) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () {
        var scale = Math.min(1, 1600 / Math.max(img.width || 1, img.height || 1));
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round((img.width || 1) * scale));
        c.height = Math.max(1, Math.round((img.height || 1) * scale));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.82).split(',')[1] || '');
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('사진을 열 수 없습니다.')); };
      img.src = url;
    });
  }

  /* ------------------------------------------------------- 규칙 카드·편집기 */
  function scaleText(s) {
    if (!s || !s.items) return '';
    return s.items.map(function (it) { return it.label + (it.desc ? '=' + it.desc : ''); }).join('\n');
  }
  function parseScale(text, label) {
    var items = String(text || '').split('\n').map(function (line) {
      var t = trim(line);
      if (!t) return null;
      var i = t.indexOf('=');
      return i < 0
        ? { label: t.slice(0, 24), desc: '', score: '' }
        : { label: trim(t.slice(0, i)).slice(0, 24), desc: trim(t.slice(i + 1)).slice(0, 120), score: '' };
    }).filter(Boolean);
    return items.length ? { label: label, items: items.slice(0, 12) } : null;
  }
  function gradesText(grades) {
    return (grades || []).map(function (g) { return [g.label, g.min || '', g.max || '', g.action || ''].join('|'); }).join('\n');
  }
  function parseGrades(text) {
    return String(text || '').split('\n').map(function (line) {
      var t = trim(line);
      if (!t) return null;
      var p = t.split('|').map(function (x) { return trim(x); });
      if (!p[0]) return null;
      return { label: p[0].slice(0, 24), min: (p[1] || '').slice(0, 8), max: (p[2] || '').slice(0, 8), action: (p[3] || '').slice(0, 160) };
    }).filter(Boolean).slice(0, 10);
  }

  function renderRulesCard() {
    var box = $('evalStdRules');
    if (!box) return;
    var r = st.rules;
    if (!r) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    box.classList.remove('hidden');
    var scales = '';
    if (r.freq) scales += '<div class="rounded-lg border border-slate-200 bg-white px-2 py-1.5"><p class="text-[11px] font-bold text-slate-700">' + esc(r.freq.label) + ' — ' + r.freq.items.length + '단계</p><p class="text-[10.5px] text-slate-600 leading-snug">' + esc(r.freq.items.map(function (i) { return i.label + (i.desc ? '(' + i.desc + ')' : ''); }).join(' · ')) + '</p></div>';
    if (r.sev) scales += '<div class="rounded-lg border border-slate-200 bg-white px-2 py-1.5"><p class="text-[11px] font-bold text-slate-700">' + esc(r.sev.label) + ' — ' + r.sev.items.length + '단계</p><p class="text-[10.5px] text-slate-600 leading-snug">' + esc(r.sev.items.map(function (i) { return i.label + (i.desc ? '(' + i.desc + ')' : ''); }).join(' · ')) + '</p></div>';
    if (r.check && r.check.items && r.check.items.length) scales += '<div class="rounded-lg border border-slate-200 bg-white px-2 py-1.5"><p class="text-[11px] font-bold text-slate-700">' + esc(r.check.label || '판정') + ' — ' + r.check.items.length + '단계</p><p class="text-[10.5px] text-slate-600 leading-snug">' + esc(r.check.items.map(function (i) { return i.label + (i.desc ? '(' + i.desc + ')' : ''); }).join(' · ')) + '</p></div>';
    var grades = r.grades.length
      ? '<div class="rounded-lg border border-slate-200 bg-white px-2 py-1.5"><p class="text-[11px] font-bold text-slate-700">등급 기준 ' + r.grades.length + '단계</p><p class="text-[10.5px] text-slate-600 leading-snug">' + esc(r.grades.map(function (g) {
        var range = (g.min || g.max) ? ('[' + (g.min || '') + (g.max ? '~' + g.max : '↑') + '] ') : '';
        return range + g.label + (g.action ? ' → ' + g.action : '');
      }).join(' · ')) + '</p></div>'
      : (r.check && r.check.items && r.check.items.length ? '' : '<div class="rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10.5px] text-amber-900">등급 기준이 없습니다 — 등급 칸은 비워 두고 「규칙 직접 입력」에서 채울 수 있습니다.</div>');
    var meta = [];
    if (r.formula) meta.push('계산식 <b>' + esc(r.formula) + '</b>');
    if (r.residual === true) meta.push('감소대책 후 <b>잔여위험 재평가</b>');
    else if (r.residual === false) meta.push('잔여위험 재평가 <b>없음</b>(문서 기준)');
    if (r.cutoff) meta.push((r.kind === 'checklist' ? '조치 기준' : '허용 기준') + ' <b>' + esc(r.cutoff) + '</b>');
    var badge = r.kosha
      ? '<span class="chip bg-emerald-50 text-emerald-800 border border-emerald-300">KOSHA 공식 기준 (안내서)</span>'
      : r.example
        ? '<span class="chip bg-amber-50 text-amber-800 border border-amber-300">예시 기준 — 문서에서 확인 안 됨</span>'
        : r.source === '직접 입력'
          ? '<span class="chip bg-slate-100 text-slate-700 border border-slate-300">직접 입력</span>'
          : '<span class="chip bg-emerald-50 text-emerald-800 border border-emerald-300">문서에서 추출</span>';
    box.innerHTML =
      '<div class="flex flex-wrap items-center gap-1.5 mb-1.5">' +
        '<span class="chip bg-slate-100 text-slate-700 border border-slate-300">' + esc(r.name) + '</span>' + badge +
      '</div>' +
      (r.source ? '<p class="text-[10.5px] text-slate-500 mb-1">출처: ' + esc(r.source) + '</p>' : '') +
      (meta.length ? '<p class="text-[11px] text-slate-600 mb-1.5">' + meta.join(' · ') + '</p>' : '') +
      '<div class="grid grid-cols-1 sm:grid-cols-3 gap-1.5">' + scales + grades + '</div>' +
      '<div class="mt-2 flex flex-wrap items-center gap-1.5">' +
        '<button id="evalApply" type="button" class="px-3 py-2 rounded-xl bg-navy-900 hover:bg-navy-800 text-white font-bold text-[12px] transition active:scale-95">이 기준 적용</button>' +
        '<button id="evalEditToggle" type="button" class="px-3 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold text-[12px] hover:bg-slate-50 transition">규칙 직접 입력·수정</button>' +
        '<span class="text-[10.5px] text-slate-500">원본 문서는 서버에 저장하지 않습니다 · 규칙(비식별)과 양식 틀만 저장</span>' +
      '</div>';
    var ap = $('evalApply');
    if (ap) ap.addEventListener('click', function () { applyRules(); });
    var et = $('evalEditToggle');
    if (et) et.addEventListener('click', function () { openEditor(true); });
  }

  function openEditor(force) {
    var box = $('evalEditorBox');
    if (!box) return;
    if (force) {
      box.classList.remove('hidden');
      box.open = true;
    }
    if (!box.open && !force) return;
    var r = st.rules || normRules(KOSHA.freq_sev);
    var showFS = r.kind === 'freq_sev' || r.kind === 'fourm' || r.kind === 'custom';
    var showCheck = r.kind === 'checklist' || r.kind === 'custom' || !!(r.check && r.check.items);
    var scaleFields = '';
    if (showFS) {
      scaleFields += '<div><label class="lbl" for="evFreq">빈도(가능성) 단계</label><textarea id="evFreq" rows="4" class="fld mono text-[11px]" placeholder="1=거의 없음&#10;2=가끔&#10;3=빈번">' + esc(scaleText(r.freq)) + '</textarea></div>';
      scaleFields += '<div><label class="lbl" for="evSev">강도(중대성) 단계</label><textarea id="evSev" rows="4" class="fld mono text-[11px]" placeholder="1=소&#10;2=중&#10;3=대">' + esc(scaleText(r.sev)) + '</textarea></div>';
    }
    if (showCheck) {
      scaleFields += '<div><label class="lbl" for="evCheck">판정(체크) 단계</label><textarea id="evCheck" rows="4" class="fld mono text-[11px]" placeholder="적정=○&#10;보완=×">' + esc(scaleText(r.check)) + '</textarea></div>';
    }
    var formulaFields = showFS
      ? '<div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">' +
          '<div><label class="lbl" for="evFormula">위험도 계산식</label><input id="evFormula" class="fld" type="text" value="' + esc(r.formula) + '" placeholder="예: 빈도 × 강도"></div>' +
          '<div><label class="lbl" for="evCutoff">허용 기준(컷오프)</label><input id="evCutoff" class="fld" type="text" value="' + esc(r.cutoff) + '" placeholder="예: 3 이하 허용 / 4~9 감소대책 수립"></div>' +
        '</div>'
      : '<div><label class="lbl" for="evCutoff">조치 기준(컷오프)</label><input id="evCutoff" class="fld" type="text" value="' + esc(r.cutoff) + '" placeholder="예: 보완(×) 시 개선대책 수립"></div>';
    var gradesLabel = r.kind === 'level3' ? '등급(위험성 수준) 기준 <span class="text-slate-400 font-medium">(이름|하한|상한|조치)</span>' : '등급 기준 <span class="text-slate-400 font-medium">(이름|하한|상한|조치)</span>';
    box.innerHTML =
      '<summary class="flex cursor-pointer items-center justify-between gap-2 px-2.5 py-2">' +
        '<span class="text-[12px] font-bold text-slate-700">규칙 직접 입력·수정</span>' +
        '<span class="text-[10.5px] text-slate-400">척도는 한 줄에 하나 · 등급은 이름|하한|상한|조치</span>' +
      '</summary>' +
      '<div class="px-2.5 pb-2.5 space-y-1.5">' +
        '<div><label class="lbl" for="evName">기법 이름</label><input id="evName" class="fld" type="text" value="' + esc(r.name) + '" placeholder="예: KOSHA 빈도×강도법 (3×3)"></div>' +
        (scaleFields ? '<div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">' + scaleFields + '</div>' : '') +
        formulaFields +
        '<div><label class="lbl" for="evGrades">' + gradesLabel + '</label><textarea id="evGrades" rows="4" class="fld mono text-[11px]" placeholder="낮음|1|3|허용 가능 · 현재 조치 유지&#10;보통|4|6|감소대책 수립·개선&#10;높음|7|9|즉시 감소대책 수립·실행">' + esc(gradesText(r.grades)) + '</textarea></div>' +
        (showFS ? '<label class="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-600 cursor-pointer"><input id="evResidual" type="checkbox" class="w-3.5 h-3.5 accent-emerald-600"' + (r.residual === true ? ' checked' : '') + '> 감소대책 후 잔여위험을 다시 평가한다</label>' : '') +
        '<div class="flex flex-wrap items-center gap-1.5 pt-0.5">' +
          '<button id="evalEditorSave" type="button" class="px-3 py-2 rounded-xl bg-navy-900 hover:bg-navy-800 text-white font-bold text-[12px] transition active:scale-95">규칙 저장하고 적용</button>' +
          '<span id="evalEditorHint" class="text-[10.5px] text-slate-500"></span>' +
        '</div>' +
      '</div>';
    var btn = $('evalEditorSave');
    if (btn) btn.addEventListener('click', function () {
      var rules = normRules({
        kind: st.kind === 'jsa' ? 'custom' : st.kind,
        name: $('evName') ? $('evName').value : '',
        freq: $('evFreq') ? parseScale($('evFreq').value, (r.freq && r.freq.label) || '빈도') : null,
        sev: $('evSev') ? parseScale($('evSev').value, (r.sev && r.sev.label) || '강도') : null,
        check: $('evCheck') ? parseScale($('evCheck').value, (r.check && r.check.label) || '판정') : null,
        formula: $('evFormula') ? $('evFormula').value : '',
        grades: parseGrades($('evGrades') ? $('evGrades').value : ''),
        cutoff: $('evCutoff') ? $('evCutoff').value : '',
        residual: showFS ? ($('evResidual') && $('evResidual').checked ? true : false) : null,
        columns: (st.rules && st.rules.columns) || [],
        example: false,
        kosha: false,
        source: '직접 입력'
      });
      applyRules(rules);
    });
  }

  function applyRules(forced) {
    var rules = forced || st.rules;
    if (!rules) { toast('적용할 기준이 없습니다.', 'err'); return; }
    var prevKind = st.kind;
    var beforeFp = docEvalFingerprint(liveDoc());
    var beforeSig = evalBasisSig();
    st.rules = normRules(rules);
    st.kind = st.rules.kind === 'jsa' ? 'custom' : st.rules.kind;
    if (prevKind !== st.kind && prevKind !== 'jsa' && st.kind !== 'jsa') clearEvalOnKindChange(liveDoc(), st.kind, prevKind);
    if (forced) { st.rules.example = false; st.rules.kosha = false; }
    writeActive(st.rules.kind, st.rules);
    writeScoped(LS_METHOD, st.kind);
    paintMethods();
    renderActiveRow();
    renderRulesCard();
    render();
    markDocIfChanged(beforeFp, beforeSig);
    try { if (window.JSA && JSA.syncOutputButtons) JSA.syncOutputButtons(); } catch (e) { /* ignore */ }
    toast('평가 기준을 적용했습니다 — 「AI 분석 실행」을 누르면 이 기준으로 만듭니다.', 'ok');
    var box = $('evalStdBox');
    if (box) box.open = false;
  }

  /* ------------------------------------------------------------ 보관함 UI */
  function renderProfiles() {
    var box = $('evalProfilesBox');
    if (!box) return;
    var list = st.profiles || [];
    var where = st.db === 'ok' ? '내 계정(DB)' : st.db === 'none' ? '이 브라우저(계정 DB 표 없음)' : isMember() ? '이 브라우저' : '이 브라우저(게스트)';
    var head = '<div class="flex flex-wrap items-center justify-between gap-1.5 mb-1">' +
      '<p class="text-[11.5px] font-bold text-slate-700">저장된 평가 기준 <span class="chip bg-slate-100 text-slate-600 border border-slate-200">' + esc(where) + '</span></p>' +
      (st.db === 'none' ? '<span class="text-[10.5px] text-amber-800">계정 동기화는 관리자가 <code>supabase/jsa_eval_profiles.sql</code>을 실행하면 켜집니다</span>' : '') +
      '</div>';
    var save = '<div class="flex flex-wrap items-end gap-1.5 mb-1.5">' +
      '<div class="flex-1 min-w-[10rem]"><label class="lbl" for="evSaveName">이름</label><input id="evSaveName" class="fld" type="text" placeholder="예: ○○공장 위험성평가 기준" value=""></div>' +
      '<button id="evSaveBtn" type="button" class="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[12px] transition active:scale-95">저장</button>' +
      '</div>';
    var rows = list.length ? list.map(function (p, i) {
      var isOn = st.rules && p.name === st.rules.name && p.kind === st.rules.kind;
      return '<div class="flex flex-wrap items-center gap-1.5 rounded-lg border ' + (isOn ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200 bg-white') + ' px-2 py-1.5">' +
        '<span class="text-[11.5px] font-bold text-slate-700">' + esc(p.name) + '</span>' +
        '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">' + esc((KINDS[p.kind] || KINDS.custom).short) + '</span>' +
        (p.kosha ? '<span class="chip bg-emerald-50 text-emerald-800 border border-emerald-300">KOSHA 공식 기준</span>' : '') +
        (p.example ? '<span class="chip bg-amber-50 text-amber-800 border border-amber-300">예시</span>' : '') +
        (p.origin === 'remote' ? '<span class="chip bg-sky-50 text-sky-700 border border-sky-200">계정</span>' : '') +
        '<button type="button" data-ev-load="' + i + '" class="ml-auto px-2 py-1 rounded-lg border border-slate-300 text-slate-700 text-[11px] font-bold hover:bg-slate-50">불러오기</button>' +
        '<button type="button" data-ev-del="' + i + '" class="px-2 py-1 rounded-lg border border-rose-300 text-rose-700 text-[11px] font-bold hover:bg-rose-50">삭제</button>' +
        '</div>';
    }).join('') : '<p class="text-[11px] text-slate-500">저장된 기준이 없습니다. 위에서 기준을 만들고 이름을 붙여 저장하면 다음에도 바로 꺼내 쓸 수 있습니다.</p>';
    box.classList.remove('hidden');
    box.innerHTML = head + save + '<div class="space-y-1">' + rows + '</div>';
    var sb = $('evSaveBtn');
    if (sb) sb.addEventListener('click', async function () {
      await saveProfile($('evSaveName') ? $('evSaveName').value : '');
      renderProfiles();
    });
    box.querySelectorAll('[data-ev-load]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = st.profiles[Number(b.getAttribute('data-ev-load'))];
        if (!p) return;
        var beforeFp = docEvalFingerprint(liveDoc());
        var beforeSig = evalBasisSig();
        st.rules = normRules(p);
        st.kind = st.rules.kind === 'jsa' ? 'custom' : st.rules.kind;
        paintMethods(); renderActiveRow(); renderRulesCard(); render();
        markDocIfChanged(beforeFp, beforeSig);
        try { if (window.JSA && JSA.syncOutputButtons) JSA.syncOutputButtons(); } catch (e) { /* ignore */ }
        toast('「' + p.name + '」 기준을 불러왔습니다.', 'ok');
      });
    });
    box.querySelectorAll('[data-ev-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = st.profiles[Number(b.getAttribute('data-ev-del'))];
        if (p && window.confirm('「' + p.name + '」 기준을 지울까요?')) deleteProfile(p);
      });
    });
  }

  /* ============================================================ 평가표(결과) */
  /* Q34-02 — 평가 칸 중 AI 계산 결과와 분리해 보존/표시할 메타 필드 */
  var EVAL_META_KEYS = ['scoreSource', 'calcScore', 'calcGrade', 'manualScore', 'manualGrade', 'manualBasis', 'manualAt', 'reviewRequired', 'reviewLabel', 'aiScore', 'aiGrade', 'evalPending', 'defaulted', 'defaultFields', 'defaultReason', 'evalIssue', 'scaleMemo', 'scaleMemoValidated'];
  function clearKey(o, k) { if (!o) return; try { delete o[k]; } catch (e) { try { o[k] = ''; } catch (e2) { /* ignore */ } } }
  function setOrClear(o, k, v) { if (!o) return; var t = trim(v); if (t) o[k] = t; else clearKey(o, k); }
  function usesScoreRules(r) {
    if (!r) return false;
    if (r.kind === 'checklist' || r.kind === 'level3') return false;
    return !!(r.freq || r.sev);
  }
  /* 한 위험요소 쌍(또는 예전 행 단위)의 계산 결과를 규칙 기준으로 맞춘다.
     mode='ensure': 저장본·AI 응답을 다시 볼 때 — AI가 준 틀린 점수/등급을 규칙값으로 보정하고,
                    원래 AI 값은 aiScore/aiGrade 에 남기며 재검토 표시를 붙인다(원문 기록 보존).
     mode='edit'  : 사용자가 빈도·강도를 수정/삭제했을 때 — 이전 계산·수동 판단·보정 표시를 지우고
                    새 입력으로 계산하거나(불가능하면 파생 score/grade 를 지워) 확인 필요로 남긴다. */
  /* ------------------------------------------- 기본값·허용값 검증 (2026-12-28)
     · 빈도×강도: AI 응답 누락·방식 전환·참고 DB 불러오기에서 빈도/강도가 비면
       규칙 기반 기본값(참고 DB 값이 있으면 그 값, 없으면 척도 중간값)을 채우고
       「기본값(검토 필요)」로 표시한다.
     · 체크리스트/3단계: 판정·등급이 없거나 기준에 없는 값이면 그대로 저장·출력하지 않고
       「확인 필요」로 표시한다. */
  function midLabel(scale) {
    if (!scale || !Array.isArray(scale.items) || !scale.items.length) return '';
    return trim(scale.items[Math.floor((scale.items.length - 1) / 2)].label);
  }
  function itemNum(it) {
    if (!it) return NaN;
    var raw = trim(it.score) || trim(it.label);
    return /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN;
  }
  function pickScaleLabel(scale, n) {
    if (!scale || !Array.isArray(scale.items) || !scale.items.length || !isFinite(n)) return '';
    var exact = '', best = '', bestD = Infinity;
    scale.items.forEach(function (it) {
      if (!it) return;
      var v = itemNum(it);
      if (!isFinite(v)) return;
      var d = Math.abs(v - n);
      if (d === 0 && !exact) exact = trim(it.label);
      if (d < bestD) { bestD = d; best = trim(it.label); }
    });
    return exact || best;
  }
  function numericOp(rules) {
    var op = formulaOp(rules); if (!op) return null;
    return { op: op, calc: function (f, s) { var out = op === 'add' ? f + s : f * s; return Math.round(out * 1e6) / 1e6; } };
  }
  /* 채워야 할 빈도·강도 기본값. 채울 것이 없거나 규칙으로 계산할 수 없으면 null. */
  function defaultScorePair(pair, r) {
    var no = numericOp(r);
    if (!no || !r.freq || !r.sev) return null;
    if (scaleProblems(r.freq) || scaleProblems(r.sev) || gradeProblems(r)) return null;
    var curF = trim(pair.freq), curS = trim(pair.sev);
    var needF = !curF, needS = !curS;
    if (!needF && !needS) return null;
    var dbL = strictNum(pair.dbLikelihood), dbV = strictNum(pair.dbSeverity), dbScore = strictNum(pair.dbScore);
    var dbGrade = trim(pair.dbGrade);
    var f = pickScaleLabel(r.freq, dbL), s = pickScaleLabel(r.sev, dbV);
    var fromDb = false;
    if (needF && f) fromDb = true;
    if (needS && s) fromDb = true;
    /* 가능성/중대성 숫자가 없거나 척도 밖이면 참고 DB 점수에 맞는 조합을 찾는다 */
    if (isFinite(dbScore) && ((needF && !f) || (needS && !s))) {
      var best = null;
      r.freq.items.forEach(function (fi) {
        var fv = itemNum(fi); if (!isFinite(fv)) return;
        r.sev.items.forEach(function (si) {
          var sv = itemNum(si); if (!isFinite(sv)) return;
          var sc = no.calc(fv, sv), g = gradeOf(String(sc), r);
          var d = Math.abs(sc - dbScore) + (dbGrade && g && g !== dbGrade ? 0.5 : 0);
          if (!best || d < best.d) best = { d: d, f: trim(fi.label), s: trim(si.label) };
        });
      });
      if (best) {
        if (needF && !f) { f = best.f; fromDb = true; }
        if (needS && !s) { s = best.s; fromDb = true; }
      }
    }
    if (needF && !f) f = midLabel(r.freq);
    if (needS && !s) s = midLabel(r.sev);
    if (!f || !s) return null;
    var out = { freq: needF ? f : curF, sev: needS ? s : curS, fields: [] };
    if (needF) out.fields.push('freq');
    if (needS) out.fields.push('sev');
    var dbTag = dbGrade ? ('참고 DB ' + dbGrade + (isFinite(dbScore) ? '·' + dbScore : '')) : '참고 DB';
    out.note = fromDb
      ? (dbTag + '에서 매핑 — 빈도 ' + out.freq + '·강도 ' + out.sev)
      : ('빈도·강도 미평가로 중간값(' + out.freq + '·' + out.sev + ') 적용');
    return out;
  }
  function allowedLabels(r, field) {
    if (!r) return [];
    if (field === 'check') {
      if (r.check && r.check.items && r.check.items.length) return r.check.items.map(function (i) { return trim(i.label); }).filter(Boolean);
      return [];
    }
    if (field === 'grade') return (r.grades || []).map(function (g) { return trim(g.label); }).filter(Boolean);
    return [];
  }
  function mapGrade3(text) {
    var t = trim(text);
    if (/^(상|높음|고|high|대)$/i.test(t)) return '상';
    if (/^(중|중간|보통|medium|mid)$/i.test(t)) return '중';
    if (/^(하|낮음|저|low|소)$/i.test(t)) return '하';
    return '';
  }
  /* ------------------------------------------- 필드별 기본값 출처(provenance) (2026-12-28 릴리 P0 보완)
     · defaultFields(쉼표 구분)가 어떤 필드(freq·sev·grade·check)가 아직 현장 미확인 기본값인지 기억한다.
     · 사용자가 실제로 확인/수정한 필드만 해제하고, 남은 필드의 출처는 그대로 보존한다.
     · 두 필수 척도 값이 모두 확인되기 전에는 scoreSource='computed' 로 바꾸지 않는다.
     · 치명 위험(사망·절단·질식·감전 등)인데 미확인 기본값이 남아 있으면 숫자 점수·등급을 내지 않는다. */
  var FATAL_EVAL_RE = /(?:사망|치명|사고사|중대재해|절단|질식|감전|추락|떨어짐|익사|폭발|화재|중독|붕괴|매몰|끼임|협착|말림|말려)/;
  function defaultFieldList(pair, r) {
    if (!pair) return [];
    var raw = trim(pair.defaultFields);
    var list = raw ? raw.split(',').map(trim).filter(Boolean) : [];
    list = list.filter(function (v, i) { return ['freq', 'sev', 'grade', 'check'].indexOf(v) >= 0 && list.indexOf(v) === i; });
    if (!list.length && (pair.defaulted === '1' || trim(pair.scoreSource) === 'default' || /^기본값\(검토 필요\)/.test(trim(pair.reviewLabel)))) {
      var kind = (r && r.kind) || '';
      if (kind === 'checklist') return ['check'];
      if (kind === 'level3') return ['grade'];
      return ['freq', 'sev'];
    }
    return list;
  }
  function setDefaultFieldList(pair, list) {
    if (!pair) return;
    var uniq = (list || []).filter(function (v, i) { return v && list.indexOf(v) === i; });
    if (!uniq.length) { clearKey(pair, 'defaulted'); clearKey(pair, 'defaultFields'); clearKey(pair, 'defaultReason'); return; }
    pair.defaulted = '1';
    pair.defaultFields = uniq.join(',');
  }
  function isDefaultField(pair, field, r) { return defaultFieldList(pair, r).indexOf(field) >= 0; }
  /* 실제로 확인/수정한 필드만 기본값 목록에서 해제한다. 마지막 기본값이 해제되면 출처 표시를 모두 지운다. */
  function confirmDefaultField(pair, field, r) {
    var list = defaultFieldList(pair, r);
    if (list.indexOf(field) < 0) return false;
    var rest = list.filter(function (f) { return f !== field; });
    if (!rest.length) {
      clearKey(pair, 'defaulted'); clearKey(pair, 'defaultFields'); clearKey(pair, 'defaultReason');
      if (trim(pair.scoreSource) === 'default') clearKey(pair, 'scoreSource');
      if (/^기본값\(검토 필요\)/.test(trim(pair.reviewLabel))) { clearKey(pair, 'reviewRequired'); clearKey(pair, 'reviewLabel'); }
      return true;
    }
    setDefaultFieldList(pair, rest);
    return true;
  }
  function evalFieldName(field, r) {
    if (field === 'freq') return (r && r.freq && r.freq.label) || '빈도';
    if (field === 'sev') return (r && r.sev && r.sev.label) || '강도';
    if (field === 'check') return (r && r.check && r.check.label) || '판정';
    if (field === 'grade') return (r && r.kind === 'level3') ? '등급(위험성 수준)' : '등급';
    return field;
  }
  function defaultReviewText(pair, list, r) {
    var reason = trim(pair.defaultReason);
    if (!list.length) return '';
    if (list.length === 1 && (list[0] === 'freq' || list[0] === 'sev')) {
      return '기본값(검토 필요) — ' + evalFieldName(list[0], r) + ' ' + trim(pair[list[0]]) + ' 미확인' + (reason ? ' (' + reason + ')' : '');
    }
    if (list.length === 1 && (list[0] === 'check' || list[0] === 'grade')) {
      return '기본값(검토 필요) — ' + (reason || (evalFieldName(list[0], r) + ' 기본값 적용'));
    }
    return '기본값(검토 필요) — ' + (reason || '빈도·강도 기본값 적용');
  }
  /* 사용자가 직접 고친 뒤에는 이전 계산·수동 판단·보정 표시만 지운다 — 남은 필드의 기본값 출처(defaultFields)는 보존 */
  function clearEditMeta(pair, r) {
    ['calcScore', 'calcGrade', 'manualScore', 'manualGrade', 'manualBasis', 'manualAt', 'aiScore', 'aiGrade', 'evalPending', 'evalIssue', 'reviewRequired', 'reviewLabel'].forEach(function (k) { clearKey(pair, k); });
    /* 검증된(현재 엄격 규칙으로 분리한) 메모만 남긴다 — 구버전·미검증 모호 메모는 사용자가 값을 고친 순간 버린다 */
    if (trim(pair.scaleMemoValidated) !== '1') { clearKey(pair, 'scaleMemo'); clearKey(pair, 'scaleMemoValidated'); }
    if (!defaultFieldList(pair, r).length) clearKey(pair, 'scoreSource');
  }
  function setPendingEval(pair, msg, issue) {
    pair.scoreSource = 'pending';
    pair.evalPending = msg;
    pair.evalIssue = issue;
    pair.reviewRequired = '1';
    pair.reviewLabel = '확인 필요 — ' + msg;
  }
  function clearPendingEval(pair) {
    if (!pair) return;
    clearKey(pair, 'evalPending');
    clearKey(pair, 'evalIssue');
    if (/^확인 필요\s*—/.test(trim(pair.reviewLabel))) { clearKey(pair, 'reviewRequired'); clearKey(pair, 'reviewLabel'); }
  }
  /* 체크리스트 판정 / 3단계 등급 — 허용값 검증 + 누락 표시(+ 참고 DB 등급 매핑) */
  function applyChoiceEval(pair, r, mode, field) {
    if (!pair || !r) return;
    var isChk = r.kind === 'checklist';
    if (mode === 'edit') {
      /* 실제로 편집한 필드만 기본값 목록에서 해제(commit 의 confirmDefaultField) — 남은 필드 출처는 유지 */
      clearEditMeta(pair, r);
    }
    if (isChk) { clearKey(pair, 'score'); clearKey(pair, 'grade'); } else { clearKey(pair, 'score'); }
    /* AI 응답에 판정·등급 표기 뒤에 설명이 붙어 온 경우(예: "적정(○)", "상(우선 감소대책)")는
       표기만 남기고 메모를 분리한다. 직접 고른 값(edit)은 건드리지 않는다. */
    if (mode !== 'edit') {
      var cs = isChk ? r.check : { label: '등급', items: (r.grades || []).map(function (g) { return { label: trim(g && g.label), score: '' }; }).filter(function (x) { return x.label; }) };
      var sp = splitScaleValue(cs, pair[field]);
      if (sp && !sp.exact) {
        pair[field] = sp.label;
        var bit = (field === 'check' ? '판정' : '등급') + ' 확인 메모 분리 — "' + sp.memo.slice(0, 120) + '" (' + sp.label + '로 판정)';
        pair.scaleMemo = trim(pair.scaleMemo) ? pair.scaleMemo + ' / ' + bit : bit;
        pair.scaleMemoValidated = '1';
      }
    }
    var v = trim(pair[field]);
    var labels = allowedLabels(r, field);
    var hasContent = !!(trim(pair.hazard) || trim(pair.measure));
    var word = field === 'check' ? '판정' : '등급';
    var defList = defaultFieldList(pair, r);
    if (!v) {
      if (!hasContent) { clearPendingEval(pair); if (defList.length) setDefaultFieldList(pair, defList); return; }
      var dbG = trim(pair.dbGrade), dbSc = strictNum(pair.dbScore);
      if (field === 'grade' && dbG && pair.evalEdited !== '1') {
        var mapped = '';
        if (labels.length) {
          if (labels.indexOf(dbG) >= 0) mapped = dbG;
          if (!mapped) { var m3 = mapGrade3(dbG); if (m3 && labels.indexOf(m3) >= 0) mapped = m3; }
          if (!mapped && isFinite(dbSc) && labels.indexOf('상') >= 0 && labels.indexOf('중') >= 0 && labels.indexOf('하') >= 0) {
            var mf = 0, ms = 0;
            (r.freq && r.freq.items || []).forEach(function (i) { mf = Math.max(mf, itemNum(i) || 0); });
            (r.sev && r.sev.items || []).forEach(function (i) { ms = Math.max(ms, itemNum(i) || 0); });
            var maxSc = (mf && ms) ? mf * ms : 9, ratio = maxSc ? dbSc / maxSc : 0;
            mapped = ratio >= 0.67 ? '상' : (ratio >= 0.34 ? '중' : '하');
          }
        }
        if (mapped) {
          pair.grade = mapped;
          pair.defaulted = '1';
          pair.defaultFields = 'grade';
          pair.defaultReason = '참고 DB 등급(' + dbG + (isFinite(dbSc) ? '·' + dbSc : '') + ')을 ' + mapped + ' 로 매핑';
          pair.scoreSource = 'default';
          pair.reviewRequired = '1';
          pair.reviewLabel = '기본값(검토 필요) — ' + pair.defaultReason;
          clearKey(pair, 'evalPending'); clearKey(pair, 'evalIssue');
          return;
        }
      }
      setPendingEval(pair, word + ' 미입력' + (labels.length ? ' (' + labels.join('·') + ' 중 선택)' : ''), field + '_missing');
      if (defList.length) setDefaultFieldList(pair, defList);
      return;
    }
    if (labels.length && labels.indexOf(v) < 0) {
      /* 기준에 없는 값(또는 모순 기호) — 그대로 저장·출력하지 않고 비운 뒤 확인 필요로 표시 */
      clearKey(pair, field);
      setPendingEval(pair, word + ' 값이 기준에 없음 — 다시 골라 주세요', field + '_invalid');
      if (defList.length) setDefaultFieldList(pair, defList);
      return;
    }
    if (defList.indexOf(field) >= 0) {
      /* 이 필드가 아직 미확인 기본값(참고 DB 매핑 등) — 확인 전에는 확정 표시하지 않는다 */
      setDefaultFieldList(pair, defList);
      pair.scoreSource = 'default';
      pair.reviewRequired = '1';
      pair.reviewLabel = defaultReviewText(pair, defList, r);
      clearKey(pair, 'evalPending'); clearKey(pair, 'evalIssue');
      return;
    }
    if (defList.length) setDefaultFieldList(pair, defList); else setDefaultFieldList(pair, []);
    pair.scoreSource = isChk ? 'checked' : 'judged';
    clearPendingEval(pair);
    if (trim(pair.scaleMemo)) {
      pair.reviewRequired = '1';
      pair.reviewLabel = 'AI 값 정리(검토 필요) — ' + pair.scaleMemo;
    } else if (/^기본값\(검토 필요\)/.test(trim(pair.reviewLabel))) {
      clearKey(pair, 'reviewRequired');
      clearKey(pair, 'reviewLabel');
    }
  }
  function applyPairEval(pair, r, mode) {
    if (!pair || !r) return;
    if (r.kind === 'checklist') { applyChoiceEval(pair, r, mode, 'check'); return; }
    if (r.kind === 'level3') { applyChoiceEval(pair, r, mode, 'grade'); return; }
    if (!usesScoreRules(r)) return;
    var mScore = trim(pair.manualScore), mGrade = trim(pair.manualGrade);
    if (mode === 'edit') {
      clearEditMeta(pair, r);
    } else {
      /* AI 응답에 「척도 표기 + 확인 메모」가 붙어 온 값(예: "2Check 작업대 주변 통로 상태확인 필요")은
         선행 척도 숫자만 계산에 쓰고 메모는 scaleMemo 로 분리해 보존한다. 직접 고른 값(edit)은 건드리지 않는다. */
      var memos = trim(pair.scaleMemo);
      var invalidScaleCleared = false;
      ['freq', 'sev'].forEach(function (k) {
        var sc = k === 'freq' ? r.freq : r.sev;
        var raw = trim(pair[k]);
        if (!raw) return;
        var sp = splitScaleValue(sc, raw);
        if (!sp) {
          /* [2026-12-29 R7 · 민기님 P0] 기준 척도 밖 원시 문자열(날짜·ID·오염 값)은 값 칸에서 지운다 —
             원문은 남기지 않고 '빈도·강도 확인 필요' 로만 표시(계산·PDF·내보내기에 원문 미노출). */
          clearKey(pair, k);
          var bit = (sc && sc.label ? sc.label : (k === 'freq' ? '빈도' : '강도')) + ' 값이 기준 척도 밖 — 지우고 확인 필요로 표시';
          memos = memos ? memos + ' / ' + bit : bit;
          pair.scaleMemoValidated = '1';
          invalidScaleCleared = true;
          return;
        }
        if (sp.exact) return;
        pair[k] = sp.label;
        var bit = (sc.label || (k === 'freq' ? '빈도' : '강도')) + ' 확인 메모 분리 — "' + sp.memo.slice(0, 120) + '" (숫자 ' + sp.label + '로 계산)';
        memos = memos ? memos + ' / ' + bit : bit;
        pair.scaleMemoValidated = '1';
      });
      if (memos) pair.scaleMemo = memos;
    }
    var hadScore = trim(pair.score), hadGrade = trim(pair.grade);
    var hasContent = !!(trim(pair.hazard) || trim(pair.measure));
    var defList = defaultFieldList(pair, r);
    var wasDefault = defList.length > 0 || pair.defaulted === '1' || trim(pair.scoreSource) === 'default';
    /* AI 응답 누락·방식 전환·참고 DB 불러오기 — 빈도·강도가 비면 규칙 기반 기본값을 채운다.
       사용자가 직접 비운 경우(mode='edit' 또는 evalEdited)는 채우지 않고 확인 필요로 남긴다. */
    if (!wasDefault && mode !== 'edit' && hasContent && pair.evalEdited !== '1' && !mScore && !mGrade &&
        (!trim(pair.freq) || !trim(pair.sev)) && !invalidScaleCleared) {
      var def = defaultScorePair(pair, r);
      if (def) {
        if (def.fields.indexOf('freq') >= 0) pair.freq = def.freq;
        if (def.fields.indexOf('sev') >= 0) pair.sev = def.sev;
        pair.defaulted = '1';
        pair.defaultFields = def.fields.join(',');
        pair.defaultReason = def.note;
        defList = def.fields.slice();
        wasDefault = true;
      }
    }
    var res = evalScore(pair.freq, pair.sev, r);
    /* 내용도 없고 계산할 값도 없으면 빈 행 — 아무 표시도 남기지 않는다 */
    if (!hasContent && !trim(pair.freq) && !trim(pair.sev) && !hadScore && !hadGrade && !mScore && !mGrade && !wasDefault) {
      if (mode === 'edit') { clearKey(pair, 'score'); clearKey(pair, 'grade'); }
      return;
    }
    if (res.ok) {
      if (mScore || mGrade) {
        /* 수동 전문 판단은 AI 계산 결과와 분리해 유지하고 재검토 표시를 붙인다 */
        setOrClear(pair, 'calcScore', res.score);
        setOrClear(pair, 'calcGrade', res.grade);
        setOrClear(pair, 'score', mScore || res.score);
        setOrClear(pair, 'grade', mGrade || res.grade);
        pair.scoreSource = 'manual';
        pair.reviewRequired = '1';
        pair.reviewLabel = '수동 전문 판단 — 근거 확인·재검토 필요';
        clearKey(pair, 'evalPending'); clearKey(pair, 'evalIssue');
        if (defList.length) setDefaultFieldList(pair, defList);
      } else if (defList.length && FATAL_EVAL_RE.test(trim(pair.hazard))) {
        /* 치명 위험 + 미확인 기본값 남음 → 숫자 점수·등급(자동 하향 주장) 금지 */
        if (mode === 'ensure') {
          if (hadScore && hadScore !== res.score && !trim(pair.aiScore)) pair.aiScore = hadScore;
          if (hadGrade && hadGrade !== res.grade && !trim(pair.aiGrade)) pair.aiGrade = hadGrade;
        }
        clearKey(pair, 'score'); clearKey(pair, 'grade');
        setDefaultFieldList(pair, defList);
        pair.scoreSource = 'pending';
        pair.evalPending = '현장 확인 전 점수 확정 보류(미확인 기본값 있음)';
        pair.evalIssue = 'fatal_unconfirmed';
        pair.reviewRequired = '1';
        pair.reviewLabel = '치명 위험 미확정 — ' + pair.evalPending;
      } else if (defList.length) {
        /* 아직 미확인 기본값이 남아 있음 — 점수는 초안용 임시값으로만 두고 확정(computed)으로 바꾸지 않는다 */
        if (mode === 'ensure') {
          if (hadScore && hadScore !== res.score && !trim(pair.aiScore)) pair.aiScore = hadScore;
          if (hadGrade && hadGrade !== res.grade && !trim(pair.aiGrade)) pair.aiGrade = hadGrade;
        }
        setOrClear(pair, 'score', res.score);
        setOrClear(pair, 'grade', res.grade);
        setDefaultFieldList(pair, defList);
        pair.scoreSource = 'default';
        pair.reviewRequired = '1';
        pair.reviewLabel = defaultReviewText(pair, defList, r);
        clearKey(pair, 'evalPending'); clearKey(pair, 'evalIssue');
      } else {
        if (mode === 'ensure') {
          if (hadScore && hadScore !== res.score && !trim(pair.aiScore)) pair.aiScore = hadScore;
          if (hadGrade && hadGrade !== res.grade && !trim(pair.aiGrade)) pair.aiGrade = hadGrade;
        }
        setOrClear(pair, 'score', res.score);
        setOrClear(pair, 'grade', res.grade);
        setDefaultFieldList(pair, []);
        pair.scoreSource = 'computed';
        clearKey(pair, 'evalPending'); clearKey(pair, 'evalIssue');
        if (trim(pair.aiScore) || trim(pair.aiGrade)) {
          pair.reviewRequired = '1';
          pair.reviewLabel = 'AI 제공 점수 보정됨 — 재검토 필요';
        } else if (trim(pair.scaleMemo)) {
          pair.reviewRequired = '1';
          pair.reviewLabel = 'AI 값 정리(검토 필요) — ' + pair.scaleMemo;
        } else if (/^기본값\(검토 필요\)/.test(trim(pair.reviewLabel))) {
          clearKey(pair, 'reviewRequired'); clearKey(pair, 'reviewLabel');
        } else if (!trim(pair.reviewRequired)) {
          clearKey(pair, 'reviewLabel');
        }
      }
    } else {
      if (mScore || mGrade) {
        clearKey(pair, 'calcScore');
        clearKey(pair, 'calcGrade');
        setOrClear(pair, 'score', mScore);
        setOrClear(pair, 'grade', mGrade || gradeOf(mScore, r));
        pair.scoreSource = 'manual';
        pair.reviewRequired = '1';
        pair.reviewLabel = '수동 전문 판단 — 계산 근거 확인 필요(재검토)';
        pair.evalPending = res.reason || '확인 필요';
        pair.evalIssue = 'score_pending';
        if (defList.length) setDefaultFieldList(pair, defList);
      } else {
        if (mode === 'ensure') {
          if (hadScore && !trim(pair.aiScore)) pair.aiScore = hadScore;
          if (hadGrade && !trim(pair.aiGrade)) pair.aiGrade = hadGrade;
        }
        clearKey(pair, 'score');
        clearKey(pair, 'grade');
        /* 남은 미확인 기본값 출처는 그대로 보존한다(예: 빈도만 삭제해도 강도 기본값 출처 유지) */
        if (defList.length) setDefaultFieldList(pair, defList); else setDefaultFieldList(pair, []);
        pair.scoreSource = 'pending';
        /* [2026-12-29 R7] 척도 밖 원문을 지운 경우 — 그 이유를 표시하고, 원문 문자열은 어디에도 남기지 않는다 */
        pair.evalPending = invalidScaleCleared ? '빈도·강도 값이 기준 척도 밖 — 확인 필요' : (res.reason || '확인 필요');
        pair.evalIssue = invalidScaleCleared ? 'scale_invalid' : 'score_pending';
        pair.reviewRequired = '1';
        pair.reviewLabel = '계산 보류 — ' + pair.evalPending;
      }
    }
  }
  /* 행 별칭(row.freq/score/...)은 첫 위험요소 쌍을 그대로 비춘다 — 쌍에서 지운 값은 행에도 남기지 않는다 */
  function syncRowAliases(row) {
    if (!row || !Array.isArray(row.hazards) || !row.hazards.length) return;
    var first = row.hazards[0];
    for (var i = 0; i < row.hazards.length; i++) {
      if (row.hazards[i] && (trim(row.hazards[i].hazard) || trim(row.hazards[i].measure))) { first = row.hazards[i]; break; }
    }
    ['freq', 'sev', 'score', 'grade', 'residual', 'check', 'm4'].concat(EVAL_META_KEYS).forEach(function (k) {
      var v = first ? first[k] : '';
      if (v != null && trim(v) !== '') row[k] = String(v); else clearKey(row, k);
    });
  }

  /* 지금 문서를 「평가표 한 줄 = 위험요소 한 쌍」으로 펼친다 */
  function lines(doc) {
    var out = [];
    if (!doc) return out;
    (doc.phases || []).forEach(function (ph, pi) {
      (ph.rows || []).forEach(function (row, ri) {
        if (!row) return;
        var isPairArray = Array.isArray(row.hazards) && row.hazards.length > 0;
        var pairs = isPairArray ? row.hazards : [{ hazard: row.hazard, measure: row.measure, freq: row.freq, sev: row.sev, score: row.score, grade: row.grade, residual: row.residual, check: row.check, m4: row.m4, manualScore: row.manualScore, manualGrade: row.manualGrade, reviewRequired: row.reviewRequired, reviewLabel: row.reviewLabel, evalPending: row.evalPending, scoreSource: row.scoreSource, defaulted: row.defaulted, defaultFields: row.defaultFields, defaultReason: row.defaultReason, evalIssue: row.evalIssue, scaleMemo: row.scaleMemo, scaleMemoValidated: row.scaleMemoValidated }];
        var kept = pairs.filter(function (p) {
          return p && (trim(p.hazard) || trim(p.measure) || trim(p.score) || trim(p.check) || trim(p.freq) || trim(p.sev) || trim(p.grade));
        });
        if (!trim(row.task) && !kept.length) return;
        if (!kept.length) kept = [{ hazard: '', measure: '' }];
        kept.forEach(function (p, hi) {
          /* 예전 저장본(쌍 배열 없음)만 행 필드를 읽는다 — 쌍 배열의 2번째 쌍에 첫 쌍의 행 별칭이 새지 않게 한다 */
          var legacy = !isPairArray;
          out.push({
            pi: pi, ri: ri, hi: hi, phase: ph.phase, task: trim(row.task),
            hazard: trim(p.hazard), measure: trim(p.measure),
            freq: trim(p.freq) || (legacy ? trim(row.freq) : ''), sev: trim(p.sev) || (legacy ? trim(row.sev) : ''),
            score: trim(p.score) || (legacy ? trim(row.score) : ''), grade: trim(p.grade) || (legacy ? trim(row.grade) : ''),
            residual: trim(p.residual) || (legacy ? trim(row.residual) : ''),
            check: trim(p.check) || (legacy ? trim(row.check) : ''), m4: trim(p.m4) || (legacy ? trim(row.m4) : ''),
            manualScore: trim(p.manualScore), manualGrade: trim(p.manualGrade), manualBasis: trim(p.manualBasis),
            calcScore: trim(p.calcScore), calcGrade: trim(p.calcGrade),
            reviewRequired: trim(p.reviewRequired), reviewLabel: trim(p.reviewLabel), evalPending: trim(p.evalPending),
            scoreSource: trim(p.scoreSource), defaulted: trim(p.defaulted), defaultFields: trim(p.defaultFields), defaultReason: trim(p.defaultReason), evalIssue: trim(p.evalIssue),
            scaleMemo: trim(p.scaleMemo), scaleMemoValidated: trim(p.scaleMemoValidated)
          });
        });
      });
    });
    return out;
  }

  /* 규칙대로 위험도·등급을 다시 계산해 문서에 되돌린다(Q34-02 — 모든 위험요소 쌍).
     AI가 제공한 잘못된 score/grade 도 규칙값으로 재계산하고, 계산할 수 없으면 파생값과
     행 별칭을 지운다. 수동 전문 판단(manualScore/manualGrade)은 분리해 유지하며 재검토로 표시한다. */
  function ensureScores(doc) {
    var r = st.rules;
    if (!doc || !r) return;
    (doc.phases || []).forEach(function (ph) {
      (ph.rows || []).forEach(function (row) {
        if (!row) return;
        if (Array.isArray(row.hazards) && row.hazards.length) {
          row.hazards.forEach(function (h) { if (h) applyPairEval(h, r, 'ensure'); });
          syncRowAliases(row);
        } else {
          applyPairEval(row, r, 'ensure');
        }
      });
    });
  }

  /* 기본값 배지 — 셀 안에 「기본값」 표시(검토 필요).
     기본값이 남은 필드의 배지는 눌러서 그 값 그대로 현장 확인할 수 있다(data-confirm-default). */
  function defBadge(ln, col) {
    if (!ln) return '';
    var f = trim(ln.defaultFields);
    var isDef = ln.defaulted === '1' || trim(ln.scoreSource) === 'default' || /^기본값\(검토 필요\)/.test(trim(ln.reviewLabel));
    if (!isDef) return '';
    if (col === 'freq' || col === 'sev') { if (f && f.indexOf(col) < 0) return ''; }
    else if (col !== 'grade' && col !== 'check') return '';
    /* 값이 비어 있는(—) 등급·판정 칸에는 기본값 배지를 붙이지 않는다 — 보류 상태를 기본값으로 오해하지 않게 */
    if ((col === 'grade' || col === 'check') && !trim(ln[col])) return '';
    var confirmable = (f ? f.split(',').map(trim).indexOf(col) >= 0 : (col === 'freq' || col === 'sev' || ln.defaulted === '1'));
    var tip = (trim(ln.defaultReason) || '기본값 — 검토 필요') + (confirmable ? ' · 눌러서 이 값으로 확인' : '');
    if (!confirmable) return ' <span class="ev-def" title="' + esc(tip) + '">기본값</span>';
    return ' <span class="ev-def" data-confirm-default="1" data-pi="' + ln.pi + '" data-ri="' + ln.ri + '" data-hi="' + ln.hi + '" data-field="' + col + '" role="button" tabindex="0" title="' + esc(tip) + '">기본값</span>';
  }
  function headerTitle(col, rules) {
    if (!rules) return '';
    if (col === 'freq' && rules.freq && rules.freq.items) return (rules.freq.label || '빈도') + ': ' + rules.freq.items.map(function (i) { return trim(i.label) + (trim(i.desc) ? ' ' + trim(i.desc) : ''); }).join(' · ');
    if (col === 'sev' && rules.sev && rules.sev.items) return (rules.sev.label || '강도') + ': ' + rules.sev.items.map(function (i) { return trim(i.label) + (trim(i.desc) ? ' ' + trim(i.desc) : ''); }).join(' · ');
    if (col === 'check' && rules.check && rules.check.items) return (rules.check.label || '판정') + ': ' + rules.check.items.map(function (i) { return trim(i.label) + (trim(i.desc) ? ' ' + trim(i.desc) : ''); }).join(' · ');
    if (col === 'grade' && rules.grades && rules.grades.length) return (rules.kind === 'level3' ? '위험성 수준' : '등급') + ': ' + rules.grades.map(function (g) { return trim(g.label) + (trim(g.action) ? ' → ' + trim(g.action) : ''); }).join(' · ');
    return '';
  }
  /* PC·태블릿 표에서도 타이핑 대신 고르는 드롭다운을 제공한다(빈도·강도·판정·등급·4M).
     위험도·잔여위험처럼 자유 서술·수동 입력이 필요한 칸만 직접 입력으로 둔다. */
  function cellHtml(ln, col, opts) {
    opts = opts || {};
    var val = ln[col] == null ? '' : String(ln[col]);
    var cls = 'ev-c' + (SCORE_FIELDS[col] ? ' ev-score' : '') + (col === 'grade' ? ' ev-grade' : '');
    var attrs = ' data-pi="' + ln.pi + '" data-ri="' + ln.ri + '" data-hi="' + ln.hi + '" data-field="' + col + '"';
    if (!opts.plain && SCORE_FIELDS[col] && col !== 'score' && col !== 'residual') {
      var sel = selectFor(col, ln, opts.rules, { cls: 'ev-cell-sel', compact: true });
      if (sel) return '<td class="' + cls + '"' + attrs + '>' + sel + defBadge(ln, col) + '</td>';
    }
    var editable = !opts.plain && (SCORE_FIELDS[col] || col === 'task' || col === 'hazard' || col === 'measure');
    var tip = headerTitle(col, opts.rules);
    /* 점수·등급을 비워 둔 보류(치명 위험 미확정) 칸은 이유를 마우스 안내에 남긴다 */
    if (!val && trim(ln.evalIssue) === 'fatal_unconfirmed' && (col === 'score' || col === 'grade')) tip = '치명 위험 — 현장 확인 전 점수 확정 보류(미확인 기본값 있음). 빈도·강도를 직접 확인하면 계산됩니다.';
    return '<td class="' + cls + '"' + attrs + (editable ? ' contenteditable="true" spellcheck="false" role="textbox" aria-label="' + esc(HEAD[col] || col) + '"' : '') +
      (tip ? ' title="' + esc(tip) + '"' : '') + '>' + nl2br(val) + defBadge(ln, col) + '</td>';
  }

  function tableHtml(rows, rules, opts) {
    opts = opts || {};
    var cols = columnsOf(rules);
    var h = ['<table class="ev-sheet"><colgroup>' + cols.map(function (c) { return '<col style="width:' + (WIDTHS[c] || '10%') + '">'; }).join('') + '</colgroup>'];
    h.push('<thead><tr>' + cols.map(function (c) { var tip = headerTitle(c, rules); return '<th' + (tip ? ' title="' + esc(tip) + '"' : '') + '>' + esc(headerOf(c, rules)) + '</th>'; }).join('') + '</tr></thead><tbody>');
    var i = 0;
    while (i < rows.length) {
      var phase = rows[i].phase;
      var pStart = i;
      while (i < rows.length && rows[i].phase === phase) i++;
      var pRows = rows.slice(pStart, i);
      var j = 0;
      while (j < pRows.length) {
        var key = pRows[j].pi + ':' + pRows[j].ri;
        var tStart = j;
        while (j < pRows.length && (pRows[j].pi + ':' + pRows[j].ri) === key) j++;
        var tRows = pRows.slice(tStart, j);
        tRows.forEach(function (ln, k) {
          var tr = ['<tr>'];
          if (k === 0 && cols.indexOf('phase') >= 0) tr.push('<td class="ev-phase" rowspan="' + tRows.length + '">' + nl2br(ln.phase) + '</td>');
          cols.forEach(function (c) {
            if (c === 'phase') return;
            if (c === 'task' && k > 0) return;   /* 작업 내용은 위 줄에서 rowspan 으로 덮는다 */
            if (c === 'task') {
              tr.push('<td class="ev-task" rowspan="' + tRows.length + '" data-pi="' + ln.pi + '" data-ri="' + ln.ri + '" data-hi="' + ln.hi + '" data-field="task"' + (opts.plain ? '' : ' contenteditable="true" spellcheck="false"') + '>' + nl2br(ln.task) + '</td>');
              return;
            }
            tr.push(cellHtml(ln, c, { plain: !!opts.plain, rules: rules }));
          });
          tr.push('</tr>');
          h.push(tr.join(''));
        });
      }
    }
    if (!rows.length) h.push('<tr><td colspan="' + cols.length + '" class="ev-empty">평가할 위험요소가 없습니다 — 위 ③ 검토·편집에서 작업 내용·위험요소를 채우거나 「AI 분석 실행」을 눌러 주세요.</td></tr>');
    h.push('</tbody></table>');
    return h.join('');
  }

  /* 선택 목록 — 모바일 카드와 PC·태블릿 표가 같은 목록을 쓴다 */
  function selectList(col, rules) {
    if (col === 'freq') return rules && rules.freq ? rules.freq.items : null;
    if (col === 'sev') return rules && rules.sev ? rules.sev.items : null;
    if (col === 'check') {
      return (rules && rules.check && rules.check.items && rules.check.items.length)
        ? rules.check.items
        : [{ label: '상' }, { label: '중' }, { label: '하' }];
    }
    if (col === 'grade' && rules && rules.grades && rules.grades.length) return rules.grades;
    if (col === 'm4') return [{ label: '인적' }, { label: '기계적' }, { label: '작업환경' }, { label: '관리적' }];
    return null;
  }
  function selectFor(col, ln, rules, opts) {
    opts = opts || {};
    var list = selectList(col, rules);
    if (!list || !list.length) return null;
    var cur = trim(ln[col]);
    var known = list.some(function (it) { return trim(it.label) === cur; });
    var cls = opts.cls || 'ev-mob-sel';
    var html = ['<option value=""' + (cur ? '' : ' selected') + '>—</option>'];
    list.forEach(function (it) {
      var desc = trim(it.desc || '') || (it.action ? trim(it.action) : '');
      var text = opts.compact ? trim(it.label) : (trim(it.label) + (desc ? ' · ' + desc : ''));
      html.push('<option value="' + esc(it.label) + '"' + (trim(it.label) === cur ? ' selected' : '') +
        (desc ? ' title="' + esc(desc) + '"' : '') + '>' + esc(text) + '</option>');
    });
    /* [2026-12-29 R7 · 민기님 P0] 기준 척도 밖 원시 문자열(날짜·ID 같은 값)은 선택 상자에 절대 되비추지 않는다.
       선택은 비워 두고(—) 확인 필요로 남긴다 — 계산·PDF·내보내기에도 원문이 새지 않는다. */
    if (cur && !known) {
      html[0] = '<option value="" selected>—</option>';
      if (!opts.compact) html.push('<option value="" disabled title="기준 척도 밖 값 — 다시 골라 주세요">확인 필요 (기준 척도 밖)</option>');
    }
    return '<select class="' + cls + '" data-pi="' + ln.pi + '" data-ri="' + ln.ri + '" data-hi="' + ln.hi + '" data-field="' + col + '" aria-label="' + esc(headerOf(col, rules)) + '" title="' + esc(headerTitle(col, rules) || headerOf(col, rules)) + '">' + html.join('') + '</select>';
  }

  /* 모바일 카드 선택 상자에 고른 값의 단계 설명을 아래 한 줄로 보여 준다(선택 상자 안에서는 긴 설명이 잘린다) */
  function selectedDesc(col, ln, rules) {
    var list = selectList(col, rules) || [], cur = trim(ln[col]);
    for (var i = 0; i < list.length; i++) {
      if (trim(list[i].label) === cur) return trim(list[i].desc || '') || (list[i].action ? trim(list[i].action) : '');
    }
    if (cur && !list.some(function (it) { return trim(it.label) === cur; })) return '기준 척도 밖 값 — 다시 골라 주세요';
    return '';
  }

  function cardsHtml(rows, rules) {
    if (!rows.length) return '<p class="text-[11.5px] text-slate-500">평가할 위험요소가 없습니다.</p>';
    var cols = columnsOf(rules).filter(function (c) { return c !== 'phase' && c !== 'task' && c !== 'hazard' && c !== 'measure'; });
    return rows.map(function (ln) {
      var scoreChips = cols.map(function (c) {
        var v = trim(ln[c]);
        var sel = SCORE_FIELDS[c] ? selectFor(c, ln, rules) : null;
        var inner = sel || ('<input class="ev-mob-inp" type="text" value="' + esc(v) + '" data-pi="' + ln.pi + '" data-ri="' + ln.ri + '" data-hi="' + ln.hi + '" data-field="' + c + '" aria-label="' + esc(headerOf(c, rules)) + '" placeholder="—">');
        var desc = sel ? selectedDesc(c, ln, rules) : '';
        return '<label class="ev-mob-chip inline-flex flex-col items-start gap-0.5 rounded-lg border border-slate-200 bg-white px-1.5 py-0.5"><span class="inline-flex items-center gap-1"><b class="text-[10px] text-slate-500 whitespace-nowrap">' + esc(headerOf(c, rules)) + '</b> ' + inner + defBadge(ln, c) + '</span>' + (desc ? '<span class="ev-sel-desc">' + esc(desc) + '</span>' : '') + '</label>';
      }).join('');
      /* 치명 위험 + 미확인 기본값 → 위험도·등급을 비워 두는 의도된 보류. 카드 안에서 바로 이유를 보여 준다 */
      var holdNote = (trim(ln.evalIssue) === 'fatal_unconfirmed')
        ? '<p class="ev-hold-note" data-eval-hold="fatal_unconfirmed">⚠ 치명 위험 — 빈도·강도가 아직 현장 미확인 기본값이라 위험도·등급을 보류했습니다. 빈도·강도를 직접 고르거나 옆의 「기본값」 배지를 눌러 확인하면 규칙대로 계산됩니다.</p>'
        : '';
      return '<div class="rounded-xl border border-slate-200 bg-white p-2.5"' + (holdNote ? ' data-eval-hold-card="1"' : '') + '>' +
        '<div class="flex items-center justify-between gap-1.5"><span class="chip bg-slate-100 text-slate-600 border border-slate-200">' + esc(ln.phase) + '</span><span class="text-[10.5px] text-slate-400">' + esc(KINDS[st.kind] ? KINDS[st.kind].short : '') + '</span></div>' +
        '<p class="mt-1 text-[12px] font-bold text-slate-800">' + (nl2br(ln.task) || '—') + '</p>' +
        '<p class="mt-1 text-[11.5px] text-rose-900"><b>위험</b> ' + (nl2br(ln.hazard) || '—') + '</p>' +
        '<p class="mt-0.5 text-[11.5px] text-emerald-900"><b>대책</b> ' + (nl2br(ln.measure) || '—') + '</p>' +
        (scoreChips ? '<div class="mt-1.5 flex flex-wrap gap-1">' + scoreChips + '</div>' : '') +
        holdNote +
        '</div>';
    }).join('');
  }

  /* 모바일 카드의 점수 입력 — 바꾸면 규칙대로 위험도·등급을 다시 계산한다 */
  function bindCards() {
    var wrap = $('evalResultWrap');
    if (!wrap) return;
    wrap.querySelectorAll('.ev-mob [data-field]').forEach(function (el) {
      var go = function () {
        commit(Number(el.getAttribute('data-pi')), Number(el.getAttribute('data-ri')), Number(el.getAttribute('data-hi')),
          el.getAttribute('data-field'), trim(el.value));
      };
      if (el.tagName === 'SELECT') el.addEventListener('change', go);
      else {
        el.addEventListener('change', go);
        el.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } });
      }
    });
  }

  /* 위험도 매트릭스 — 빈도×강도(또는 빈도·강도 축이 있는 회사 기준) 기법에서만.
     세로 = 빈도, 가로 = 강도, 칸마다 점수·등급(색)·현재 평가표의 위험 건수 배지.
     행을 고치면 commit() → render() 로 다시 그려져 건수도 바로 갱신된다. */
  function matrixScaleItems(scale, highFirst) {
    var items = (scale && Array.isArray(scale.items) ? scale.items : []).filter(Boolean);
    if (!items.length) return [];
    var allNum = items.every(function (it) { return isFinite(itemNum(it)); });
    var out = items.slice();
    if (allNum) out.sort(function (a, b) { return highFirst ? (itemNum(b) - itemNum(a)) : (itemNum(a) - itemNum(b)); });
    return out;
  }
  function scaleShort(desc) {
    var t = trim(desc);
    if (!t) return '';
    var m = t.split('(')[0].trim();
    return m || t;
  }
  /* 등급 이름으로 읽은 위험 의미: 0=낮음(초록) · 1=보통(노랑) · 2=높음(빨강) · -1=모르는 이름.
     배열 순서가 아니라 이 의미와 검증된 점수 범위로 색을 정한다(2026-12-30 릴리 PR76 #8210800780 결함 2). */
  var GRADE_NAME_RANK = {
    low: ['낮음', '하', '저', '저위험', '미미', '경미', '매우낮음', '양호', '안전', '허용', '허용가능', '무시가능', '낮다', 'low', 'l'],
    mid: ['보통', '중', '중간', '중간정도', 'medium', 'm'],
    high: ['높음', '상', '고', '고위험', '치명', '심각', '중대', '매우높음', '높다', 'high', 'h']
  };
  function gradeNameRank(label) {
    var s = trim(label).replace(/\s+/g, '').toLowerCase();
    if (!s) return -1;
    if (GRADE_NAME_RANK.low.indexOf(s) >= 0) return 0;
    if (GRADE_NAME_RANK.mid.indexOf(s) >= 0) return 1;
    if (GRADE_NAME_RANK.high.indexOf(s) >= 0) return 2;
    return -1;
  }
  /* 등급을 점수 범위(lo·hi) 오름차순으로 정렬한다. 숫자로 읽을 수 없는 범위가 있으면 null. */
  function matrixGradeOrder(grades) {
    var order = grades.map(function (g, k) {
      return { k: k, lo: strictNum(g.min), hi: strictNum(g.max) };
    });
    for (var a = 0; a < order.length; a++) {
      if (!isFinite(order[a].lo) && !isFinite(order[a].hi)) return null;
    }
    order.sort(function (x, y) {
      var xl = isFinite(x.lo) ? x.lo : -Infinity, yl = isFinite(y.lo) ? y.lo : -Infinity;
      if (xl !== yl) return xl - yl;
      return (isFinite(x.hi) ? x.hi : Infinity) - (isFinite(y.hi) ? y.hi : Infinity);
    });
    return order;
  }
  /* 4단계 이상(4/5단계 등) 등급 기준에서 등급 이름 의미와 점수 범위 순서가 모순인지.
     범위 오름차순(낮은 점수→높은 점수)으로 놓았을 때 이름 의미(낮음 0 < 보통 1 < 높음 2)가
     뒤로 갈수록 낮아지거나(예: [높음 1~2, 중상 3~4, 중하 5~6, 낮음 7~9] → 낮은 점수=높음·높은 점수=낮음),
     가장 낮은 범위가 「높음」이거나 가장 높은 범위가 「낮음」이면 모순으로 본다(2026-12-30 릴리 PR76 R3).
     정상적인 4/5단계 오름차순 규칙은 모순이 아니다. */
  function matrixGradeConflict(grades, order) {
    var n = order.length, prev = -1;
    for (var c = 0; c < n; c++) {
      var rk = gradeNameRank(grades[order[c].k].label);
      if (rk < 0) continue;
      if (prev >= 0 && rk < prev) return true;
      prev = rk;
    }
    if (gradeNameRank(grades[order[0].k].label) === 2) return true;
    if (gradeNameRank(grades[order[n - 1].k].label) === 0) return true;
    return false;
  }
  function matrixGradeRuleConflict(grades) {
    var gs = (grades || []).filter(Boolean);
    if (gs.length < 4) return false;
    if (gradeProblems({ grades: gs }) !== '') return false;
    var order = matrixGradeOrder(gs);
    if (!order) return false;
    return matrixGradeConflict(gs, order);
  }
  /* 등급 하나의 매트릭스 색 — 검증된 점수 범위(낮은 범위→초록, 높은 범위→빨강)와 등급 이름 의미를 대조한다.
     등급 기준에 문제가 있거나(gradeProblems) 이름과 점수 범위가 서로 어긋나면 기준 불명확으로 보고 중립색(evmx-g9). */
  function matrixGradeTone(grades, label, r) {
    if (gradeProblems(r) !== '') return { tone: -1, cls: 'evmx-g9' };
    var idx = -1;
    for (var i = 0; i < grades.length; i++) if (trim(grades[i].label) === trim(label)) { idx = i; break; }
    if (idx < 0) return { tone: -1, cls: 'evmx-g9' };
    var order = matrixGradeOrder(grades);
    if (!order) return { tone: -1, cls: 'evmx-g9' };
    var pos = -1;
    for (var b = 0; b < order.length; b++) if (order[b].k === idx) { pos = b; break; }
    var n = grades.length, byRange = -1;
    if (n === 1) byRange = -1;
    else if (n === 2) byRange = pos === 0 ? 0 : 2;
    else if (n === 3) byRange = pos;                         /* 낮은 범위 0 · 가운데 1 · 높은 범위 2 */
    else byRange = pos === 0 ? 0 : (pos === n - 1 ? 2 : 1);
    var byName = gradeNameRank(grades[idx].label);
    /* 3단계 이하에서 이름 의미와 점수 범위 순위가 다르면 기준 불명확 → 중립색 */
    if (n <= 3 && byName >= 0 && byRange >= 0 && byName !== byRange) return { tone: -1, cls: 'evmx-g9' };
    /* 4단계 이상에서도 이름 의미와 점수 범위 순서가 모순이면 안심 색을 칠하지 않고 중립색 */
    if (n >= 4 && matrixGradeConflict(grades, order)) return { tone: -1, cls: 'evmx-g9' };
    var tone = byName >= 0 ? byName : byRange;
    if (tone === 0) return { tone: 0, cls: 'evmx-g0' };
    if (tone === 1) return { tone: 1, cls: 'evmx-g1' };
    if (tone === 2) return { tone: 2, cls: 'evmx-g2' };
    return { tone: -1, cls: 'evmx-g9' };
  }
  /* 매트릭스 확정 건수 분류 — 확정(confirmed)만 칸 배지에 센다.
     보류(evalIssue=fatal_unconfirmed·score_pending·scale_invalid, scoreSource=pending) ·
     미확인 기본값(scoreSource=default, defaultFields 남음) · 누락(score/grade 없음) ·
     수동점수 불일치(저장 score/grade 가 규칙 계산과 다름) 는 확정 건수에서 뺀다(2026-12-30 릴리 #8210800780 결함 1). */
  function matrixRowClass(ln, res) {
    if (!res || !res.ok) return 'hold';
    var score = trim(ln.score), grade = trim(ln.grade), src = trim(ln.scoreSource);
    if (trim(ln.evalIssue)) return 'hold';
    if (src === 'pending' || trim(ln.evalPending)) return 'hold';
    if (src === 'default' || trim(ln.defaulted) === '1' || trim(ln.defaultFields)) return 'default';
    if (!score || !grade) return 'missing';
    if (score !== res.score || grade !== res.grade) return 'mismatch';
    return 'confirmed';
  }
  function matrixHtml(rows, r) {
    if (!r || !r.freq || !r.sev) return '';
    if (r.kind === 'checklist' || r.kind === 'level3') return '';
    if (!formulaOp(r)) return '';
    var freqItems = matrixScaleItems(r.freq, true);      /* 세로: 높은 빈도(3)가 위, 1 이 아래 */
    var sevItems = matrixScaleItems(r.sev, false);       /* 가로: 낮은 강도(1)가 왼쪽, 3 이 오른쪽 */
    if (!freqItems.length || !sevItems.length) return '';
    var freqSet = {}, sevSet = {};
    freqItems.forEach(function (it) { freqSet[trim(it.label)] = 1; });
    sevItems.forEach(function (it) { sevSet[trim(it.label)] = 1; });
    var counts = {}, total = 0;
    var excl = { hold: 0, def: 0, missing: 0, mismatch: 0, unplaced: 0 };
    (rows || []).forEach(function (ln) {
      if (!ln) return;
      var f = trim(ln.freq), sv = trim(ln.sev);
      var hasAny = !!(trim(ln.hazard) || trim(ln.measure) || f || sv || trim(ln.score) || trim(ln.grade));
      if (!hasAny) return;
      if (!f || !sv || !freqSet[f] || !sevSet[sv]) { excl.unplaced++; return; }
      var cls = matrixRowClass(ln, evalScore(f, sv, r));
      if (cls !== 'confirmed') {
        if (cls === 'default') excl.def++; else if (cls === 'missing') excl.missing++;
        else if (cls === 'mismatch') excl.mismatch++; else excl.hold++;
        return;
      }
      var k = f + '\u0001' + sv;
      counts[k] = (counts[k] || 0) + 1;
      total++;
    });
    var excludedTotal = excl.hold + excl.def + excl.missing + excl.mismatch + excl.unplaced;
    var grades = (Array.isArray(r.grades) ? r.grades : []).filter(Boolean);
    var gradeConflict = matrixGradeRuleConflict(grades);
    var h = ['<div class="evmx-wrap" data-eval-matrix="1" data-evmx-confirmed="' + total + '" data-evmx-excluded="' + excludedTotal + '">' +
      '<div class="evmx-head"><p class="evmx-title">위험도 매트릭스</p>' +
      '<p class="evmx-hint">세로 빈도 · 가로 강도 · 현재 평가표 확정 ' + total + '건 위치(진한 테두리 = 확정 건수 있는 칸)' +
      (excludedTotal ? ' · 보류·미확정 ' + excludedTotal + '건 제외' : '') + '</p></div>' +
      '<table class="evmx" aria-label="위험도 매트릭스 (세로 빈도, 가로 강도)">'];
    h.push('<thead><tr><th class="evmx-corner">빈도＼강도</th>');
    sevItems.forEach(function (si) {
      var d = scaleShort(si.desc);
      h.push('<th title="' + esc(trim((r.sev.label || '강도') + ' ' + si.label + (si.desc ? ' · ' + si.desc : ''))) + '"><b>' + esc(trim(si.label)) + '</b>' + (d ? ' ' + esc(d.slice(0, 6)) : '') + '</th>');
    });
    h.push('</tr></thead><tbody>');
    freqItems.forEach(function (fi) {
      var fd = scaleShort(fi.desc);
      h.push('<tr><th title="' + esc(trim((r.freq.label || '빈도') + ' ' + fi.label + (fi.desc ? ' · ' + fi.desc : ''))) + '"><b>' + esc(trim(fi.label)) + '</b>' + (fd ? ' ' + esc(fd.slice(0, 6)) : '') + '</th>');
      sevItems.forEach(function (si) {
        var fl = trim(fi.label), sl = trim(si.label);
        var res = evalScore(fl, sl, r);
        var k = fl + '\u0001' + sl;
        var c = counts[k] || 0;
        var grade = res.ok ? res.grade : '';
        var tone = res.ok ? matrixGradeTone(grades, grade, r) : { tone: -1, cls: 'evmx-g9' };
        var cellCls = 'evmx-cell ' + tone.cls + (c ? ' has-count' : '');
        var aria = '빈도 ' + fl + (fi.desc ? ' ' + scaleShort(fi.desc) : '') + ' · 강도 ' + sl + (si.desc ? ' ' + scaleShort(si.desc) : '') +
          (res.ok ? ' → 위험도 ' + res.score + (grade ? ' · ' + grade : '') : ' → 계산 불가') + ' · 확정 ' + c + '건';
        h.push('<td class="' + cellCls + '" data-evmx-freq="' + esc(fl) + '" data-evmx-sev="' + esc(sl) + '" data-evmx-score="' + esc(res.ok ? res.score : '') + '" data-evmx-grade="' + esc(grade) + '" data-evmx-tone="' + tone.tone + '" data-evmx-count="' + c + '" aria-label="' + esc(aria) + '">' +
          '<span class="evmx-score">' + esc(res.ok ? res.score : '—') + '</span>' +
          '<span class="evmx-grade">' + esc(grade || '—') + '</span>' +
          '<span class="evmx-count' + (c ? '' : ' is-zero') + '">' + c + '건</span></td>');
      });
      h.push('</tr>');
    });
    h.push('</tbody></table>');
    if (gradeConflict) {
      h.push('<p class="evmx-rulecheck" data-evmx-rulecheck="1">⚠ 등급 기준 확인 필요 — 등급 이름(높음·낮음)과 점수 범위 순서가 서로 맞지 않아 매트릭스 칸 색을 중립색으로 표시했습니다. 「등급 기준」에서 등급 이름과 점수 범위를 확인해 주세요. 이 칸의 점수·등급 글자는 규칙대로 계산한 값 그대로입니다.</p>');
    }
    if (excludedTotal > 0) {
      var parts = [];
      if (excl.hold) parts.push('치명 위험·계산 보류 ' + excl.hold + '건');
      if (excl.def) parts.push('미확인 기본값(초안) ' + excl.def + '건');
      if (excl.missing) parts.push('점수·등급 누락 ' + excl.missing + '건');
      if (excl.mismatch) parts.push('수동점수·규칙 불일치 ' + excl.mismatch + '건');
      if (excl.unplaced) parts.push('빈도·강도 미입력·척도 밖 ' + excl.unplaced + '건');
      h.push('<p class="evmx-hold" data-evmx-hold="' + excludedTotal + '" data-evmx-hold-hold="' + excl.hold + '" data-evmx-hold-default="' + excl.def + '" data-evmx-hold-missing="' + excl.missing + '" data-evmx-hold-mismatch="' + excl.mismatch + '" data-evmx-hold-unplaced="' + excl.unplaced + '">⚠ 보류·미확정 ' + excludedTotal + '건은 확정 건수에서 제외 — ' + esc(parts.join(' · ')) + '</p>');
    }
    h.push('</div>');
    return h.join('');
  }

  function render() {
    var card = $('evalResultCard');
    if (!card) return;
    var doc = liveDoc();
    if (st.kind === 'jsa' || !st.rules || !doc) {
      card.classList.add('hidden');
      var mx0 = $('evalMatrix'); if (mx0) mx0.innerHTML = '';
      /* JSA(기본)로 돌아오면 5번 표준 미리보기도 JSA 4열 양식으로 되돌린다
         (미리보기에 평가표가 떠 있을 때만 — JSA 화면에서는 불필요한 재렌더를 하지 않는다) */
      var pvBox = $('previewInner');
      if (pvBox && pvBox.querySelector('.ev-doc') && window.JSA && JSA.renderPreview && !st.previewing) { try { JSA.renderPreview(); } catch (e) { /* ignore */ } }
      return;
    }
    ensureScores(doc);
    var rows = lines(doc);
    var kindEl = $('evalResultKind');
    if (kindEl) {
      kindEl.classList.remove('hidden');
      kindEl.innerHTML = esc(KINDS[st.kind].icon) + ' ' + esc(st.rules.name) +
        (st.rules.kosha ? ' <span class="text-emerald-700">(KOSHA 공식 기준)</span>' : st.rules.example ? ' <span class="text-amber-700">(예시)</span>' : '');
    }
    var ruleEl = $('evalResultRule');
    if (ruleEl) {
      var bits = [];
      if (st.rules.kosha) bits.push('<span class="text-emerald-800 font-bold">KOSHA 공식 기준 (안내서)</span>');
      if (st.rules.formula) bits.push('계산식 <b>' + esc(st.rules.formula) + '</b>');
      if (st.rules.freq && st.rules.sev) bits.push(esc(st.rules.freq.label) + ' ' + st.rules.freq.items.length + '단계 × ' + esc(st.rules.sev.label) + ' ' + st.rules.sev.items.length + '단계');
      if (st.rules.check && st.rules.check.items && st.rules.check.items.length) bits.push(esc(st.rules.check.label) + ' ' + st.rules.check.items.map(function (i) { return esc(i.label + (i.desc ? '(' + i.desc + ')' : '')); }).join(' · '));
      if (st.rules.cutoff) bits.push((st.rules.kind === 'checklist' ? '조치 기준' : '허용 기준') + ' <b>' + esc(st.rules.cutoff) + '</b>');
      if (st.rules.residual === true) bits.push('잔여위험 재평가');
      if (st.rules.example) bits.push('<span class="text-amber-800 font-bold">예시 기준 — 회사 문서에서 확인한 값이 아닙니다</span>');
      if (st.rules.source) bits.push('근거 ' + esc(st.rules.source));
      var checkLbls = (st.rules.check && st.rules.check.items && st.rules.check.items.length) ? st.rules.check.items.map(function (it) { return it.label; }).join('·') : '판정';
      var gradeLbls = (st.rules.grades && st.rules.grades.length) ? st.rules.grades.map(function (g) { return g.label; }).join('·') : '등급';
      var editHint = st.rules.kind === 'freq_sev' || st.rules.kind === 'custom' || st.rules.kind === 'fourm'
        ? '빈도·강도는 드롭다운에서 고르고, 위험도 칸은 눌러 직접 고칠 수 있습니다 — 바꾸면 위험도·등급을 규칙대로 다시 계산합니다.'
        : (st.rules.kind === 'checklist' ? '판정은 드롭다운에서 ' + esc(checkLbls) + ' 중에서 고릅니다 — 기준에 없는 값은 저장하지 않습니다.' : '등급(위험성 수준)은 드롭다운에서 ' + esc(gradeLbls) + ' 중에서 고릅니다 — 기준에 없는 값은 저장하지 않습니다.');
      ruleEl.innerHTML = '<p class="text-[11px] leading-relaxed text-slate-600">' + bits.join(' · ') + '</p>' +
        '<p class="mt-0.5 text-[10.5px] text-slate-400">' + editHint + ' 이 표는 「내 양식으로 출력」에도 그대로 채워집니다.</p>';
    }
    var wrap = $('evalResultWrap');
    if (wrap) wrap.innerHTML = legendHtml(st.rules) + '<div class="ev-desk">' + tableHtml(rows, st.rules) + '</div><div class="ev-mob">' + cardsHtml(rows, st.rules) + '</div>' + reviewNotesHtml(rows);
    var mx = $('evalMatrix');
    if (mx) mx.innerHTML = matrixHtml(rows, st.rules);
    card.classList.remove('hidden');
    bindCells();
    bindCards();
    bindReviewInputs();
    bindDefaultConfirms();
    /* 미리보기·출력도 선택한 평가 방식의 표로 바로 맞춘다 */
    try { if (window.JSA && JSA.renderPreview && !st.previewing) JSA.renderPreview(); } catch (e) { /* ignore */ }
  }

  /* 단계별 기준 설명 — 접힌 영역에만 숨기지 않고 평가표 위에 늘 보여 준다 */
  function legendHtml(r) {
    if (!r) return '';
    var parts = [];
    function scaleLine(title, s) {
      if (!s || !s.items || !s.items.length) return '';
      return '<span class="ev-lg-item"><b>' + esc(title) + '</b> ' + s.items.map(function (it) {
        return esc(trim(it.label)) + (trim(it.desc) ? ' ' + esc(trim(it.desc)) : '');
      }).join(' · ') + '</span>';
    }
    if (r.freq) parts.push(scaleLine(r.freq.label || '빈도', r.freq));
    if (r.sev) parts.push(scaleLine(r.sev.label || '강도', r.sev));
    if (r.check && r.check.items && r.check.items.length) parts.push(scaleLine(r.check.label || '판정', r.check));
    if (r.grades && r.grades.length && r.kind !== 'checklist') {
      parts.push('<span class="ev-lg-item"><b>' + (r.kind === 'level3' ? '위험성 수준' : '등급 기준') + '</b> ' + r.grades.map(function (g) {
        var range = (g.min || g.max) ? ' [' + (g.min || '') + (g.max ? '~' + g.max : '↑') + ']' : '';
        return esc(trim(g.label)) + esc(range) + (trim(g.action) ? ' → ' + esc(trim(g.action)) : '');
      }).join(' · ') + '</span>');
    }
    if (r.cutoff) parts.push('<span class="ev-lg-item"><b>' + (r.kind === 'checklist' ? '조치 기준' : '허용 기준') + '</b> ' + esc(r.cutoff) + '</span>');
    if (!parts.length) return '';
    return '<div class="ev-legend" data-eval-legend="1" aria-label="평가 단계별 기준">' + parts.join('') + '</div>';
  }

  /* 재검토·수동 판단 표시 — 원문(AI 제공) 기록은 덮지 않고 별도로 보여 준다 */
  function reviewNotesHtml(rows) {
    var flagged = (rows || []).filter(function (ln) { return trim(ln.reviewRequired); });
    if (!flagged.length) return '';
    var items = flagged.map(function (ln) {
      var who = trim(ln.hazard) || trim(ln.task) || ('행 ' + (ln.pi + 1) + '-' + (ln.ri + 1));
      var bits = ['<li class="leading-snug">'];
      bits.push('<b>' + esc(who.slice(0, 40)) + '</b> — ' + esc(trim(ln.reviewLabel) || '재검토 필요'));
      if (trim(ln.aiScore) || trim(ln.aiGrade)) bits.push(' <span class="text-[10px] text-slate-500">(AI 제공값 ' + esc(trim(ln.aiScore) || '—') + ' / ' + esc(trim(ln.aiGrade) || '—') + ')</span>');
      if (trim(ln.manualScore) || trim(ln.manualGrade)) {
        bits.push(' <span class="text-[10px] text-slate-500">[수동 판단 ' + esc(trim(ln.manualScore) || '—') + ' / ' + esc(trim(ln.manualGrade) || '—') + (trim(ln.calcScore) ? ' · 계산 ' + esc(trim(ln.calcScore) + ' / ' + trim(ln.calcGrade)) : '') + ']</span>');
        bits.push(' <input type="text" class="ev-basis-inp ml-1 rounded border border-slate-300 px-1 py-0.5 text-[10.5px]" data-pi="' + ln.pi + '" data-ri="' + ln.ri + '" data-hi="' + ln.hi + '" data-field="manualBasis" value="' + esc(trim(ln.manualBasis)) + '" placeholder="판단 근거" aria-label="수동 판단 근거">');
      }
      if (trim(ln.evalPending) && trim(ln.reviewLabel).indexOf(trim(ln.evalPending)) < 0) bits.push(' <span class="text-[10px] text-rose-700">' + esc(trim(ln.evalPending)) + '</span>');
      bits.push('</li>');
      return bits.join('');
    }).join('');
    return '<div class="ev-review mt-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-[10.5px] text-amber-900"><b>검토 표시</b> — 미검증·재검토가 필요한 항목입니다. 원문 기록은 보존했습니다.<ul class="mt-0.5 list-disc pl-4">' + items + '</ul></div>';
  }

  function bindReviewInputs() {
    var wrap = $('evalResultWrap');
    if (!wrap) return;
    wrap.querySelectorAll('input.ev-basis-inp').forEach(function (inp) {
      inp.addEventListener('change', function () {
        commit(Number(inp.getAttribute('data-pi')), Number(inp.getAttribute('data-ri')), Number(inp.getAttribute('data-hi')),
          'manualBasis', trim(inp.value));
      });
    });
  }

  /* 「기본값」 배지를 누르면 그 값 그대로 현장 확인(기본값 출처 해제) — 같은 값을 다시 골라도 change 가 안 날 수 있어 별도 제공 */
  function bindDefaultConfirms() {
    var wrap = $('evalResultWrap');
    if (!wrap) return;
    wrap.querySelectorAll('.ev-def[data-confirm-default]').forEach(function (b) {
      var go = function (e) {
        if (e) { e.preventDefault(); e.stopPropagation(); }
        var pi = Number(b.getAttribute('data-pi')), ri = Number(b.getAttribute('data-ri')), hi = Number(b.getAttribute('data-hi'));
        var field = b.getAttribute('data-field');
        var doc = liveDoc();
        var row = doc && doc.phases[pi] && doc.phases[pi].rows[ri];
        var pair = row && row.hazards && row.hazards[hi];
        if (!pair) return;
        commit(pi, ri, hi, field, trim(pair[field]));
      };
      b.addEventListener('click', go);
      b.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') go(e); });
    });
  }

  function bindCells() {
    var wrap = $('evalResultWrap');
    if (!wrap) return;
    wrap.querySelectorAll('.ev-desk select[data-field]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        commit(Number(sel.getAttribute('data-pi')), Number(sel.getAttribute('data-ri')), Number(sel.getAttribute('data-hi')),
          sel.getAttribute('data-field'), trim(sel.value), { keepFocus: true });
      });
    });
    wrap.querySelectorAll('.ev-desk td[contenteditable]').forEach(function (td) {
      td.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); td._keepFocusNext = true; td.blur(); }
        if (e.key === 'Escape') { e.preventDefault(); render(); }
      });
      td.addEventListener('blur', function () {
        var keep = !!td._keepFocusNext; td._keepFocusNext = false;
        var pi = Number(td.getAttribute('data-pi'));
        var ri = Number(td.getAttribute('data-ri'));
        var hi = Number(td.getAttribute('data-hi'));
        var field = td.getAttribute('data-field');
        var val = trim(td.textContent || '');
        commit(pi, ri, hi, field, val, { keepFocus: keep });
      });
    });
  }

  /* 수정 뒤에도 같은 칸에 포커스를 남겨 바로 이어서 고칠 수 있게 한다 */
  function focusField(pi, ri, hi, field) {
    var wrap = $('evalResultWrap');
    if (!wrap) return;
    var key = '[data-pi="' + pi + '"][data-ri="' + ri + '"][data-hi="' + hi + '"][data-field="' + field + '"]';
    var el = wrap.querySelector('.ev-desk select' + key) || wrap.querySelector('.ev-desk td' + key);
    if (el) { try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) { /* ignore */ } } }
  }

  /* 허용값 검증 — 체크리스트 판정 / 3단계 등급은 기준 목록에 있는 값만 저장한다 */
  function invalidChoice(field, val) {
    if (!val || !st.rules) return false;
    if (field !== 'check' && field !== 'grade') return false;
    if (st.rules.kind === 'checklist' && field !== 'check') return false;
    if (st.rules.kind === 'level3' && field !== 'grade') return false;
    var labels = allowedLabels(st.rules, field);
    return !!(labels.length && labels.indexOf(val) < 0);
  }

  function commit(pi, ri, hi, field, val, opts) {
    var doc = liveDoc();
    if (!doc || !doc.phases[pi]) return;
    var row = doc.phases[pi].rows[ri];
    if (!row) return;
    if (!Array.isArray(row.hazards)) row.hazards = [{ hazard: row.hazard || '', measure: row.measure || '' }];
    var pair = row.hazards[hi] || (row.hazards[hi] = { hazard: '', measure: '' });
    if (field === 'manualBasis') {
      setOrClear(pair, 'manualBasis', val);
      pair.manualAt = new Date().toISOString();
    } else {
      if (invalidChoice(field, val)) {
        toast((field === 'check' ? '판정' : '등급') + '은 기준에 있는 값(' + allowedLabels(st.rules, field).join('·') + ') 중에서 고르세요 — 잘못된 값은 저장하지 않았습니다.', 'warn');
        val = '';
      }
      var editableDefault = (field === 'freq' || field === 'sev' || field === 'check' || field === 'grade') && isDefaultField(pair, field, st.rules);
      if (trim(pair[field]) === val && !editableDefault) return;
      pair[field] = val;
      if (field === 'freq' || field === 'sev') {
        /* 빈도·강도 수정/삭제 — 실제로 확인·수정한 필드만 기본값 목록에서 해제하고(나머지 필드 출처 보존)
           이전 계산·수동 판단·보정 표시를 지운 뒤 새 입력으로 계산하거나 파생값을 지운다 */
        pair.evalEdited = '1';
        if (editableDefault) confirmDefaultField(pair, field, st.rules);
        applyPairEval(pair, st.rules, 'edit');
      } else if (field === 'check' && st.rules && st.rules.kind === 'checklist') {
        pair.evalEdited = '1';
        if (editableDefault) confirmDefaultField(pair, field, st.rules);
        applyPairEval(pair, st.rules, 'edit');
      } else if (field === 'score') {
        /* 직접 입력한 위험도 = 수동 전문 판단. AI/규칙 계산 결과와 분리해 기록한다 */
        if (!val) {
          clearKey(pair, 'manualScore'); clearKey(pair, 'manualAt');
          clearKey(pair, 'aiScore'); clearKey(pair, 'aiGrade');
          if (!trim(pair.manualGrade)) clearKey(pair, 'manualBasis');
          applyPairEval(pair, st.rules, 'edit');
        } else {
          var calc = evalScore(pair.freq, pair.sev, st.rules);
          setOrClear(pair, 'calcScore', calc.ok ? calc.score : '');
          setOrClear(pair, 'calcGrade', calc.ok ? calc.grade : '');
          pair.manualScore = val;
          if (!trim(pair.manualBasis)) pair.manualBasis = '전문가 직접 입력 — 근거 기재 필요';
          pair.manualAt = new Date().toISOString();
          pair.scoreSource = 'manual';
          pair.reviewRequired = '1';
          pair.reviewLabel = '수동 전문 판단 — 근거 확인·재검토 필요';
          pair.score = val;
          if (!trim(pair.manualGrade)) setOrClear(pair, 'grade', gradeOf(val, st.rules));
        }
      } else if (field === 'grade') {
        if (st.rules && st.rules.kind === 'level3') {
          /* 3단계 판단법의 등급(상·중·하)은 계산식이 없는 판단 칸 — 기준 목록의 값만 저장한다 */
          pair.evalEdited = '1';
          if (editableDefault) confirmDefaultField(pair, field, st.rules);
          applyPairEval(pair, st.rules, 'edit');
        } else if (!val) {
          clearKey(pair, 'manualGrade'); clearKey(pair, 'manualAt');
          clearKey(pair, 'aiGrade');
          if (!trim(pair.manualScore)) { clearKey(pair, 'manualBasis'); applyPairEval(pair, st.rules, 'edit'); }
          else setOrClear(pair, 'grade', gradeOf(pair.manualScore, st.rules));
        } else {
          var calcG = evalScore(pair.freq, pair.sev, st.rules);
          setOrClear(pair, 'calcScore', calcG.ok ? calcG.score : '');
          setOrClear(pair, 'calcGrade', calcG.ok ? calcG.grade : '');
          pair.manualGrade = val;
          if (!trim(pair.manualBasis)) pair.manualBasis = '전문가 직접 입력 — 근거 기재 필요';
          pair.manualAt = new Date().toISOString();
          pair.scoreSource = 'manual';
          pair.reviewRequired = '1';
          pair.reviewLabel = '수동 전문 판단 — 근거 확인·재검토 필요';
          pair.grade = val;
        }
      }
      if (field === 'task') row.task = val;
      if (field === 'hazard') row.hazard = val;
      if (field === 'measure') row.measure = val;
    }
    syncRowAliases(row);
    st.silent = true;
    try {
      if (window.JSA && JSA.markEdited) JSA.markEdited();
      if (window.JSA && JSA.syncOutputButtons) JSA.syncOutputButtons();
      if (window.JSA && JSA.renderPreview) JSA.renderPreview();
    } finally { st.silent = false; }
    render();
    if (opts && opts.keepFocus) focusField(pi, ri, hi, field);
  }

  /* --------------------------------------------------------------- 출력 */
  async function ensureExcelJS() {
    if (window.JSA && JSA.ensureExcelJS) return JSA.ensureExcelJS();
    if (window.ExcelJS) return window.ExcelJS;
    throw new Error('Excel 라이브러리를 불러오지 못했습니다.');
  }
  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
  }

  /* 선택한 평가 방식의 열로 평가표 통합문서를 만든다 — 결과 막대 「Excel(.xlsx)」와 「평가표 Excel」이 같은 함수를 쓴다 */
  async function buildXlsxWorkbook(doc) {
    await ensureExcelJS();
    ensureScores(doc);
    var rows = lines(doc);
    var cols = columnsOf(st.rules);
    var wb = new ExcelJS.Workbook();
    var ws = wb.addWorksheet('평가표');
    var thin = { style: 'thin', color: { argb: 'FF000000' } };
    var r = 1;
    var width = Math.max(4, cols.length);
    ws.mergeCells(r, 1, r, width);
    var title = ws.getCell(r, 1);
    title.value = '위험성평가표 — ' + st.rules.name;
      title.font = { name: '맑은 고딕', size: 14, bold: true };
      title.alignment = { horizontal: 'center', vertical: 'middle' };
      r += 2;
      var info = [];
      var m = doc.meta || {};
      if (m.taskName) info.push(['작업명', m.taskName]);
      if (m.process) info.push(['공정', m.process]);
      if (m.site) info.push(['사업장', m.site]);
      if (m.date) info.push(['작성일', m.date]);
      if (m.docNo) info.push(['문서번호', m.docNo + ' (Rev ' + (m.rev || 0) + ')']);
      raLinesOf(m).forEach(function (ln) {
        var ci = ln.indexOf(':');
        info.push([ci > 0 ? ln.slice(0, ci) : '법정 기록', ci > 0 ? ln.slice(ci + 1).replace(/^\s+/, '') : ln]);
      });
      if (st.rules.formula) info.push(['계산식', st.rules.formula]);
      if (st.rules.freq && st.rules.sev) info.push(['척도', st.rules.freq.label + ' ' + st.rules.freq.items.length + '단계 × ' + st.rules.sev.label + ' ' + st.rules.sev.items.length + '단계']);
      if (st.rules.check && st.rules.check.items && st.rules.check.items.length) info.push([st.rules.check.label || '판정', st.rules.check.items.map(function (i) { return i.label + (i.desc ? '(' + i.desc + ')' : ''); }).join(' / ')]);
      if (st.rules.cutoff) info.push([st.rules.kind === 'checklist' ? '조치 기준' : '허용 기준', st.rules.cutoff]);
      if (st.rules.grades.length) info.push(['등급 기준', st.rules.grades.map(function (g) { return ((g.min || g.max) ? '[' + (g.min || '') + (g.max ? '~' + g.max : '↑') + '] ' : '') + g.label + (g.action ? '→' + g.action : ''); }).join(' / ')]);
      if (st.rules.residual === true) info.push(['잔여위험', '감소대책 후 재평가']);
      info.push(['기준 출처', st.rules.kosha ? 'KOSHA 공식 기준 (안내서) — ' + (st.rules.source || KOSHA_SRC) : st.rules.example ? '예시 기준(회사 문서에서 확인 안 됨)' : (st.rules.source || '직접 입력')]);
      var revsX = rows.filter(function (ln) { return trim(ln.reviewRequired); });
      if (revsX.length) info.push(['검토 표시', '미검증·재검토 필요 ' + revsX.length + '건 — ' + revsX.map(function (ln) { return (trim(ln.hazard) || trim(ln.task) || '').slice(0, 24) + ':' + (trim(ln.reviewLabel) || '재검토'); }).join(' / ')]);
      info.forEach(function (kv) {
        ws.getCell(r, 1).value = kv[0];
        ws.getCell(r, 1).font = { name: '맑은 고딕', size: 10, bold: true };
        ws.mergeCells(r, 2, r, width);
        var c = ws.getCell(r, 2);
        c.value = kv[1];
        c.alignment = { wrapText: true, vertical: 'top' };
        r++;
      });
      r++;
      var head = ws.getRow(r);
      cols.forEach(function (c, i) {
        var cell = head.getCell(i + 1);
        cell.value = headerOf(c, st.rules);
        cell.font = { name: '맑은 고딕', size: 10, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        cell.border = { top: thin, left: thin, bottom: thin, right: thin };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      });
      r++;
      var prevPhase = '', prevTask = '', phaseStart = 0, phaseCount = 0, taskStart = 0, taskCount = 0;
      rows.forEach(function (ln, idx) {
        var cur = { phase: ln.phase, task: ln.task + '|' + ln.pi + ':' + ln.ri };
        if (cur.phase !== prevPhase && idx > 0) {
          /* 이전 단계 병합 마무리 */
          var pc = cols.indexOf('phase');
          if (pc >= 0 && phaseCount > 1) ws.mergeCells(phaseStart, pc + 1, phaseStart + phaseCount - 1, pc + 1);
          phaseCount = 0; phaseStart = r;
        }
        if (phaseCount === 0) phaseStart = r;
        if (cur.task !== prevTask) {
          var tc = cols.indexOf('task');
          if (tc >= 0 && taskCount > 1) ws.mergeCells(taskStart, tc + 1, taskStart + taskCount - 1, tc + 1);
          taskStart = r; taskCount = 0;
        }
        cols.forEach(function (c, i) {
          var cell = ws.getCell(r, i + 1);
          var v = c === 'phase' ? ln.phase : c === 'task' ? ln.task : ln[c];
          cell.value = v == null ? '' : String(v);
          cell.alignment = { wrapText: true, vertical: 'top' };
          cell.font = { name: '맑은 고딕', size: 9 };
          cell.border = { top: thin, left: thin, bottom: thin, right: thin };
        });
        prevPhase = cur.phase; prevTask = cur.task;
        phaseCount++; taskCount++;
        r++;
      });
      var pc2 = cols.indexOf('phase');
      if (pc2 >= 0 && phaseCount > 1) ws.mergeCells(phaseStart, pc2 + 1, phaseStart + phaseCount - 1, pc2 + 1);
      var tc2 = cols.indexOf('task');
      if (tc2 >= 0 && taskCount > 1) ws.mergeCells(taskStart, tc2 + 1, taskStart + taskCount - 1, tc2 + 1);
      ws.getColumn(1).width = 12;
      for (var ci = 2; ci <= width; ci++) ws.getColumn(ci).width = 26;
    ws.pageSetup = { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    try { ws.headerFooter = { oddFooter: '&RPage &P / &N' }; } catch (eF) { /* ignore */ }
    return wb;
  }

  async function downloadXlsx() {
    if (!window.JSA || !JSA.gateReview || !JSA.gateReview()) return;
    var ticket = JSA.reviewTicket();
    var doc = liveDoc();
    if (!doc || !st.rules) { toast('먼저 평가표를 만들어 주세요.', 'err'); return; }
    try {
      var wb = await buildXlsxWorkbook(doc);
      var buf = await wb.xlsx.writeBuffer();
      if (!JSA.reviewTicketValid(ticket)) { toast('검토 상태가 바뀌었습니다. 다시 검토한 뒤 출력하세요.', 'err'); return; }
      var mk = (window.JSA && JSA.methodKindOf) ? JSA.methodKindOf(doc) : 'jsa';
      var mtag = mk === 'freq_sev' ? '빈도강도' : mk === 'checklist' ? '체크리스트' : mk === 'level3' ? '3단계' : (mk && mk !== 'jsa' ? '회사기준' : 'JSA');
      var base = '위험성평가_' + mtag + '_' + ((doc.meta && doc.meta.docNo) || 'report').replace(/[^\w.-]+/g, '_');
      download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), base + '.xlsx');
      toast('평가표 Excel을 만들었습니다 (' + lines(doc).length + '줄).', 'ok');
    } catch (e) {
      console.error(e);
      toast('Excel을 만들지 못했습니다: ' + ((e && e.message) || e), 'err');
    }
  }

  /* 지연 인쇄 방어 — setTimeout 뒤 window.print() 전에 검토 티켓·계정·문서를 다시 확인하고,
     계정·문서 전환·검토 해제·페이지 이탈 때는 예약된 인쇄와 인쇄용 DOM 을 정리한다. */
  var printTimer = null, printCleanup = null;
  function cancelPendingPrint() {
    if (printTimer) { clearTimeout(printTimer); printTimer = null; }
    if (printCleanup) { var c = printCleanup; printCleanup = null; try { c(); } catch (e) { /* ignore */ } }
  }
  function currentPrintAcctKey() {
    try {
      var idn = authSnap();
      var S = window.JSA && window.JSA.state;
      return idn.ok ? (idn.key + '|' + idn.epoch + '|' + (S ? (S.docEpoch || 0) : 0)) : '';
    } catch (e) { return ''; }
  }
  function printNeedsSyncGesture() {
    /* iOS·Safari 는 setTimeout 으로 사용자 제스처(user activation)가 끊긴 뒤 window.print() 를 막는다 — 즉시 호출 */
    try {
      var ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
      if (/iPad|iPhone|iPod/.test(ua)) return true;
      if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return true;
      if (/Safari/.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Android/.test(ua)) return true;
    } catch (e) { /* ignore */ }
    return false;
  }
  function badgeText(r) { return r.kosha ? ' (KOSHA 공식 기준 · 안내서)' : r.example ? ' (예시 기준)' : ''; }
  /* 위험성평가 법정 기록(실시·참여·공유·3년 보존) — jsa.js 의 JSA.raLines 와 같은 문구·같은 날짜 검증 */
  function raDaysInMonthOf(y, mo) {
    if (mo === 2) return ((y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0)) ? 29 : 28;
    return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1] || 0;
  }
  function raYmdPartsOf(s) {
    var tr0 = String(s == null ? '' : s).replace(/^\s+|\s+$/g, '');
    var mm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tr0);
    if (!mm) return null;
    var y = Number(mm[1]), mo = Number(mm[2]), d = Number(mm[3]);
    if (y < 1 || mo < 1 || mo > 12 || d < 1) return null;
    if (d > raDaysInMonthOf(y, mo)) return null;
    return { y: y, mo: mo, d: d };
  }
  function raLinesOf(m) {
    if (window.JSA && typeof window.JSA.raLines === 'function') { try { return window.JSA.raLines(m || {}) || []; } catch (e) { /* 아래 대체 */ } }
    m = m || {};
    function tr(v) { return String(v == null ? '' : v).replace(/^\s+|\s+$/g, ''); }
    var out = [];
    var a = [];
    if (tr(m.raType)) a.push('구분 ' + tr(m.raType));
    if (tr(m.raDate)) a.push('실시일 ' + tr(m.raDate));
    if (tr(m.raOwner)) a.push('담당자 ' + tr(m.raOwner));
    if (a.length) out.push('실시: ' + a.join(' · '));
    var b = [];
    if (tr(m.raParticipants)) b.push('근로자 ' + tr(m.raParticipants).replace(/\s*\n\s*/g, ', '));
    if (tr(m.raRep)) b.push('근로자대표 ' + tr(m.raRep));
    if (tr(m.raJoinMethod)) b.push('방법 ' + tr(m.raJoinMethod));
    if (b.length) out.push('참여: ' + b.join(' · '));
    var c = [];
    if (tr(m.raSharePlan)) c.push('실시 전 ' + tr(m.raSharePlan));
    if (tr(m.raShareResult)) c.push('실시 후 ' + tr(m.raShareResult));
    if (tr(m.raShareTarget)) c.push('대상 ' + tr(m.raShareTarget));
    if (c.length) out.push('공유: ' + c.join(' · '));
    var doneRaw = tr(m.raImproveDone);
    var due = '';
    var p = raYmdPartsOf(doneRaw);
    if (p) {
      var y = p.y + 3, mo = p.mo, d = p.d;
      if (y <= 9999) {
        var last = raDaysInMonthOf(y, mo);
        if (d > last) d = last;
        var ys = String(y);
        while (ys.length < 4) ys = '0' + ys;
        due = ys + '-' + (mo < 10 ? '0' : '') + mo + '-' + (d < 10 ? '0' : '') + d;
      }
    }
    if (out.length || due || doneRaw) {
      if (due) out.push('보존: 3년 (개선대책 수립 완료 ' + doneRaw + ', 만료 ' + due + ')');
      else if (doneRaw) out.push('보존: 3년 (개선대책 수립 완료 ' + doneRaw + ' — 확인/수정 필요 (유효하지 않은 날짜): 달력에 없는 날짜라 3년 기한을 계산하지 않습니다)');
      else out.push('보존: 3년 (개선대책 수립 완료일 다음 날부터 기산)');
    }
    return out;
  }
  function metaTableHtml(doc, r) {
    var m = (doc && doc.meta) || {};
    var rows = [];
    rows.push('<tr><th>작업명</th><td>' + esc(m.taskName || '') + '</td><th>공정</th><td>' + esc(m.process || '') + '</td></tr>');
    rows.push('<tr><th>사업장</th><td>' + esc(m.site || '') + '</td><th>작성일</th><td>' + esc(m.date || '') + '</td></tr>');
    var left = '<tr><th>문서번호</th><td>' + esc((m.docNo || '') + ' (Rev ' + (m.rev || 0) + ')') + '</td>';
    if (r.formula) rows.push(left + '<th>계산식</th><td>' + esc(r.formula) + '</td></tr>');
    else if (r.kind === 'checklist') rows.push(left + '<th>판정 기준</th><td>' + esc((r.check && r.check.items || []).map(function (i) { return i.label + (i.desc ? '(' + i.desc + ')' : ''); }).join(' / ')) + '</td></tr>');
    else if (r.kind === 'level3') rows.push(left + '<th>등급 기준</th><td>' + esc(r.grades.map(function (g) { return g.label + (g.action ? '(' + g.action + ')' : ''); }).join(' / ')) + '</td></tr>');
    else rows.push(left + '<th>평가 기법</th><td>' + esc(r.name) + '</td></tr>');
    if (r.source) rows.push('<tr><th>기준 출처</th><td colspan="3">' + esc(r.kosha ? 'KOSHA 공식 기준 (안내서) — ' + r.source : r.source) + '</td></tr>');
    if (r.cutoff) rows.push('<tr><th>' + (r.kind === 'checklist' ? '조치 기준' : '허용 기준') + '</th><td colspan="3">' + esc(r.cutoff) + '</td></tr>');
    var raLs = raLinesOf(m);
    if (raLs.length) rows.push('<tr><th>법정 기록</th><td colspan="3">' + raLs.map(esc).join('<br>') + '</td></tr>');
    return '<table class="ev-meta"><tbody>' + rows.join('') + '</tbody></table>';
  }
  function reviewSummaryHtml(rows) {
    var flagged = (rows || []).filter(function (ln) { return trim(ln.reviewRequired); });
    if (!flagged.length) return '';
    return '<p class="ev-review-line mt-1 text-[10px] text-amber-800">검토 표시 — 미검증·재검토 필요 ' + flagged.length + '건: ' + flagged.map(function (ln) {
      return esc((trim(ln.hazard) || trim(ln.task) || '').slice(0, 24) + ': ' + (trim(ln.reviewLabel) || '재검토'));
    }).join(' / ') + '</p>';
  }
  /* 초안 미리보기 표시 — 미확인 기본값·확인 필요가 남으면 「초안」임을 분명히 하되(미리보기는 허용),
     최종 Excel·PDF 내보내기는 현장 확인(기본값 해제) 전까지 게이트(js/jsa.js evalOutputBlocked)가 막는다. */
  function draftNoticeHtml(rows, r) {
    var defs = 0, pend = 0, fatal = 0;
    (rows || []).forEach(function (ln) {
      var isDef = !!trim(ln.defaultFields) || ln.defaulted === '1' || trim(ln.scoreSource) === 'default' || /^기본값\(검토 필요\)/.test(trim(ln.reviewLabel));
      var isPend = !!trim(ln.evalPending) || trim(ln.scoreSource) === 'pending';
      if (isDef) defs++;
      if (isPend) { pend++; if (ln.evalIssue === 'fatal_unconfirmed') fatal++; }
    });
    if (!defs && !pend) return '';
    var bits = [];
    if (defs) bits.push('현장 미확인 기본값 ' + defs + '건');
    if (fatal) bits.push('치명 위험 점수 확정 보류 ' + fatal + '건');
    else if (pend) bits.push('확인 필요 ' + pend + '건');
    return '<p class="ev-draft-notice" role="note">초안 미리보기 · ' + esc(bits.join(' / ')) + ' — 현장 확인 전에는 최종 Excel·PDF로 내보낼 수 없습니다.</p>';
  }
  /* 평가표 문서 HTML — 인쇄(PDF)·미리보기가 같은 표를 쓴다(선택한 평가 방식의 열) */
  function docHtml(doc) {
    if (!doc || !st.rules) return '';
    ensureScores(doc);
    var rows = lines(doc);
    var r = st.rules;
    return '<div class="jsa-doc ev-doc">' +
      '<div class="ev-print-head"><h1>위험성평가표</h1><p>' + esc(r.name) + badgeText(r) + '</p></div>' +
      metaTableHtml(doc, r) + legendHtml(r) + draftNoticeHtml(rows, r) +
      tableHtml(rows, r, { plain: true }) + reviewSummaryHtml(rows) +
      '</div>';
  }
  function previewHtml(doc) { return docHtml(doc); }
  function isActive() { return st.kind !== 'jsa' && !!st.rules; }

  function printPdf() {
    if (!window.JSA || !JSA.gateReview || !JSA.gateReview()) return;
    cancelPendingPrint();
    var doc = liveDoc();
    if (!doc || !st.rules) { toast('먼저 평가표를 만들어 주세요.', 'err'); return; }
    var ticket = JSA.reviewTicket ? JSA.reviewTicket() : null;
    if (!ticket) return;
    var acctKey = currentPrintAcctKey();
    var html = docHtml(doc);
    /* R8 — 중앙 인쇄 헬퍼(JSA.printHtmlFor)로 통일: beforeprint 게이트가 요구하는 인쇄 티켓을 발급받는다.
       검토 티켓(reviewTicketValid)·계정/문서 세대 키를 가드로 묶고, iOS 는 클릭 안 동기 window.print() 유지. */
    if (!JSA.printHtmlFor || !acctKey) { toast('인쇄 준비를 하지 못했습니다.', 'err'); return; }
    printCleanup = JSA.printHtmlFor(html, {
      source: 'eval',
      deferMs: printNeedsSyncGesture() ? 0 : 60,
      guard: function () {
        return !!(JSA.reviewTicketValid && JSA.reviewTicketValid(ticket) && currentPrintAcctKey() === acctKey);
      }
    });
  }

  /* ----------------------------------------------------------- 양식 연결 */
  function recommendFromHeaders(headers) {
    var list = (headers || []).map(function (h) { return String(h || ''); });
    var has = function (re) { return list.some(function (h) { return re.test(h); }); };
    var kind = '';
    if (has(/4M|인적|기계적|작업\s*환경|관리적/)) kind = 'fourm';
    else if (has(/빈\s*도|가\s*능\s*성/) && has(/강\s*도|중\s*대\s*성/)) kind = 'freq_sev';
    else if (has(/적\s*정|보\s*완|체크|판정|적합/)) kind = 'checklist';
    else if (has(/상\s*[·\/]?\s*중\s*[·\/]?\s*하|위험성\s*수준|수준\s*3|^\s*위험\s*성\s*$/)) kind = 'level3';
    if (!kind) return null;
    return { kind: kind, headers: list };
  }

  function onFormfit(info) {
    st.form = info || null;
    var el = $('evalFormHint');
    if (!el) return;
    if (!info || !info.headers || !info.headers.length) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    var rec = recommendFromHeaders(info.headers);
    el.classList.remove('hidden');
    if (rec && rec.kind !== st.kind) {
      el.innerHTML = '<div class="flex flex-wrap items-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50 px-2.5 py-2 text-[11.5px] text-sky-900">' +
        '<span>올린 양식의 열(<b>' + esc(info.headers.slice(0, 6).join(' · ')) + '</b>)에 맞는 평가 방식은 <b>' + esc(KINDS[rec.kind].name) + '</b>입니다.</span>' +
        '<button id="evalFromForm" type="button" class="px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-bold text-[11.5px]">이 방식으로 바꾸기</button></div>';
      var b = $('evalFromForm');
      if (b) b.addEventListener('click', function () {
        setKind(rec.kind, { quiet: true });
        toast('양식에 맞춰 「' + KINDS[rec.kind].name + '」로 바꿨습니다.', 'ok');
      });
    } else {
      el.innerHTML = '<div class="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-[11.5px] text-slate-600">올린 양식의 열: <b>' + esc(info.headers.slice(0, 8).join(' · ')) + '</b></div>';
    }
  }

  /* --------------------------------------------------------------- 초기화 */
  function bind() {
    var sel = $('evalMethodSelect');
    if (sel) {
      sel.addEventListener('click', function (e) {
        var b = e.target && e.target.closest ? e.target.closest('[data-eval]') : null;
        if (!b) return;
        setKind(b.getAttribute('data-eval'));
      });
    }
    var drop = $('evalStdDrop'), input = $('evalStdInput');
    if (drop && input) {
      drop.addEventListener('click', function () { input.click(); });
      drop.setAttribute('role', 'button');
      drop.setAttribute('tabindex', '0');
      drop.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
      input.addEventListener('change', function () {
        var f = input.files && input.files[0];
        input.value = '';
        if (f) analyzeStandard(f);
      });
      ['dragenter', 'dragover'].forEach(function (ev) {
        drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('border-sky-500', 'bg-sky-50'); });
      });
      ['dragleave', 'drop'].forEach(function (ev) {
        drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('border-sky-500', 'bg-sky-50'); });
      });
      drop.addEventListener('drop', function (e) {
        var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) analyzeStandard(f);
      });
    }
    var editor = $('evalEditorBox');
    if (editor) {
      editor.addEventListener('toggle', function () { if (editor.open) openEditor(false); });
    }
    var bx = $('evalXlsx'), bp = $('evalPdf'), br = $('evalRegen');
    if (bx) bx.addEventListener('click', downloadXlsx);
    if (bp) bp.addEventListener('click', printPdf);
    if (br) br.addEventListener('click', function () {
      if (!window.JSA || !JSA.analyze) { toast('먼저 작업정보·사진을 준비해 주세요.', 'err'); return; }
      if (liveDoc() && window.JSA.state && JSA.state.edited) {
        if (!window.confirm('직접 수정한 내용이 있습니다. 이 기준으로 다시 만들면 수정 내용이 새 결과로 바뀝니다.\n계속할까요?')) return;
      }
      JSA.analyze({ newNumber: false });
    });
    /* 문서가 바뀌면 평가표를 다시 그린다 — 단, 사용자가 평가표 칸을 고치는 중이면 건드리지 않는다
       (다시 그리면 커서가 사라져 타이핑이 끊긴다) */
    window.addEventListener('jsa:doc-changed', function () {
      if (st.silent) return;
      setTimeout(function () {
        var a = document.activeElement;
        if (a && a.closest && a.closest('#evalResultWrap')) return;
        render();
      }, 160);
    });
    window.addEventListener('jsa:new-doc', function () {
      /* 새 문서 = 진행 중인 표준 문서 import 취소·이전 원본/미리보기 폐기 */
      cancelStandardImport('new_doc');
      var std = $('evalStdStatus'); if (std) { std.classList.add('hidden'); std.innerHTML = ''; }
      setTimeout(render, 120);
    });
    window.addEventListener('jsa:formfit-ready', function (e) { onFormfit(e && e.detail); });
    /* 인증 전환 — 동기 즉시 초기화 후, 새 identity 가 확정되면 그 계정 저장소만 다시 불러온다 */
    ['hse:account-reset', 'hse:account-changed', 'hse:auth'].forEach(function (ev) {
      document.addEventListener(ev, function () { clearOnAuthTransition(); scheduleIdentitySync(); });
    });
    window.addEventListener('jsa:account-reset', function () { clearOnAuthTransition(); scheduleIdentitySync(); });
    /* 지연 인쇄 취소·정리 — 계정·문서 전환, 검토 해제, 페이지 이탈 */
    ['jsa:account-reset', 'jsa:new-doc', 'jsa:doc-changed'].forEach(function (ev) { window.addEventListener(ev, cancelPendingPrint); });
    window.addEventListener('pagehide', cancelPendingPrint);
    var chkBox = $('chkReviewed');
    if (chkBox) chkBox.addEventListener('change', cancelPendingPrint);

    /* 마지막으로 고른 방식 복원(기본 JSA) — 계정별 저장 키에서만 읽는다(구 공용 키는 읽지 않는다) */
    st.identityKey = '';
    syncEvalIdentity(false);
    scheduleIdentitySync();
  }

  EV.payload = function () {
    if (st.kind === 'jsa' || !st.rules) return null;
    var r = st.rules;
    return {
      kind: r.kind, name: r.name, example: r.example, kosha: !!r.kosha, formula: r.formula,
      freq: r.freq, sev: r.sev, check: r.check, grades: r.grades, cutoff: r.cutoff,
      residual: r.residual, columns: (r.columns || []).map(function (c) { return c.header; })
    };
  };
  EV.kind = function () { return st.kind; };
  EV.isActive = isActive;
  EV.previewHtml = previewHtml;
  EV.docHtml = docHtml;
  EV.buildXlsxWorkbook = buildXlsxWorkbook;
  EV.legendHtml = legendHtml;
  EV.matrixHtml = matrixHtml;
  EV.columnHeaders = function () { return st.rules ? columnsOf(st.rules).map(function (c) { return headerOf(c, st.rules); }) : []; };
  EV.applyPairEval = applyPairEval;
  EV.rules = function () { return st.rules ? JSON.parse(JSON.stringify(st.rules)) : null; };
  EV.computeScore = computeScore;
  EV.evalScore = evalScore;
  EV.splitScaleValue = splitScaleValue;
  EV.defaultFieldList = defaultFieldList;
  EV.confirmDefaultField = confirmDefaultField;
  EV.draftNoticeHtml = draftNoticeHtml;
  EV.raLinesOf = raLinesOf;
  EV.gradeOf = gradeOf;
  EV.lines = lines;
  EV.ensureScores = ensureScores;
  EV.ensure = function (doc) { ensureScores(doc || liveDoc()); };
  EV.setKind = setKind;
  EV.resetKosha = resetToKosha;
  EV.koshaSource = KOSHA_SRC;
  EV.render = render;
  EV.recommendFromHeaders = recommendFromHeaders;
  EV.onFormfit = onFormfit;
  EV.state = st;
  EV.identity = authSnap;
  EV.cancelPendingPrint = cancelPendingPrint;
  EV.applyRules = applyRules;
  EV.saveProfile = saveProfile;
  EV.deleteProfile = deleteProfile;
  EV.loadProfiles = loadProfiles;
  EV.renderProfiles = renderProfiles;
  EV.printPdf = printPdf;
  EV.cancelStandardImport = cancelStandardImport;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
