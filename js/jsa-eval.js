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

  /* ------------------------------------------------------------------ 저장 키 */
  var LS_METHOD = 'hse.jsa.eval.method.v1';     /* 마지막으로 고른 평가 방식 */
  var LS_ACTIVE = 'hse.jsa.eval.active.v1';     /* 방식별로 마지막에 쓴 규칙 */
  var LS_PROFILES = 'hse.jsa.eval.profiles.v1'; /* 게스트 규칙 보관함 */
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
  var WIDTHS = {
    phase: '7%', task: '16%', hazard: '20%', measure: '20%',
    freq: '8%', sev: '8%', score: '6%', grade: '6%', residual: '6%', check: '8%', m4: '8%'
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
    rec: null           /* 지금 열려 있는 보관 규칙 */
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
  function num(v) {
    var m = String(v == null ? '' : v).match(/-?\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : NaN;
  }
  function uid() { return 'ev-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function lsGet(k) { try { var s = window.localStorage.getItem(k); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  function lsSet(k, v) { try { window.localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }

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

  /* 위험도 = 규칙의 계산식. 숫자를 읽을 수 없으면 빈칸(추측하지 않는다). */
  function computeScore(freq, sev, rules) {
    var f = num(freq), s = num(sev);
    if (!isFinite(f) || !isFinite(s)) return '';
    var formula = String((rules && rules.formula) || '').replace(/\s/g, '');
    if (/[+]|합/.test(formula)) return String(f + s);
    if (/[×xX*]|곱/.test(formula) || !formula) return String(f * s);
    return String(f * s);
  }
  /* 등급 = 규칙의 등급 기준표에 들어가는 이름만. 없으면 빈칸. */
  function gradeOf(score, rules) {
    var n = num(score);
    if (!isFinite(n) || !rules || !rules.grades || !rules.grades.length) return '';
    var hit = '';
    rules.grades.forEach(function (g) {
      if (hit) return;
      var lo = num(g.min), hi = num(g.max);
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
  function readActive() { var v = lsGet(LS_ACTIVE); return (v && typeof v === 'object') ? v : {}; }
  function writeActive(kind, rules) {
    var all = readActive();
    if (rules) all[kind] = rules; else delete all[kind];
    lsSet(LS_ACTIVE, all);
  }
  function readLocalProfiles() { var v = lsGet(LS_PROFILES); return Array.isArray(v) ? v : []; }
  function writeLocalProfiles(arr) { lsSet(LS_PROFILES, (arr || []).slice(0, 40)); }

  function authClient() {
    try { return (window.HSEAuth && window.HSEAuth.client) ? window.HSEAuth.client() : null; } catch (e) { return null; }
  }
  function isMember() {
    try { return !!(window.HSEAuth && window.HSEAuth.session && window.HSEAuth.session()); } catch (e) { return false; }
  }

  /* 계정 DB 표가 없다는 사실(PGRST205/권한 오류)은 이번 방문 동안 기억한다 —
     페이지를 열 때마다 404 를 다시 부르지 않게(로그인 사용자에게 콘솔 오류가 쌓이지 않도록). */
  var DB_MISS_KEY = 'hse.jsa.eval.dbmissing';
  function dbMark() { try { return window.sessionStorage.getItem(DB_MISS_KEY) === '1'; } catch (e) { return false; } }
  function dbMarkSet(on) { try { if (on) window.sessionStorage.setItem(DB_MISS_KEY, '1'); else window.sessionStorage.removeItem(DB_MISS_KEY); } catch (e) { /* ignore */ } }

  async function loadProfiles() {
    var local = readLocalProfiles();
    var c = authClient();
    if (!c || !isMember()) { st.db = 'guest'; st.profiles = local; return st.profiles; }
    if (dbMark()) { st.db = 'none'; st.profiles = local; return st.profiles; }
    try {
      var res = await c.from(SB_TABLE).select('*').order('updated_at', { ascending: false }).limit(40);
      if (res.error) {
        st.db = 'none';
        dbMarkSet(true);
        st.profiles = local;
        return st.profiles;
      }
      st.db = 'ok';
      dbMarkSet(false);
      st.profiles = (res.data || []).map(function (r) {
        var rules = r.rules && typeof r.rules === 'object' ? r.rules : {};
        return Object.assign({}, rules, {
          id: r.id, origin: 'remote', name: r.name || rules.name || '저장 규칙',
          kind: r.kind || rules.kind, updatedAt: r.updated_at || ''
        });
      });
      return st.profiles;
    } catch (e) {
      st.db = 'none';
      dbMarkSet(true);
      st.profiles = local;
      return st.profiles;
    }
  }

  async function saveProfile(name) {
    var rules = st.rules;
    if (!rules) { toast('먼저 평가 기준을 만들어 주세요.', 'err'); return null; }
    var label = trim(name).slice(0, 40) || (rules.name + ' · ' + new Date().toISOString().slice(0, 10));
    var rec = Object.assign({}, rules, { name: label });
    var c = authClient();
    if (c && isMember()) {
      try {
        var res = await c.from(SB_TABLE).insert({ name: label, kind: rec.kind, rules: rec }).select('*').single();
        if (res.error) throw res.error;
        st.db = 'ok';
        dbMarkSet(false);
        rec.id = res.data.id; rec.origin = 'remote';
        st.profiles.unshift(rec);
        toast('내 계정에 저장했습니다 — 다른 기기에서 로그인하면 그대로 불러옵니다.', 'ok');
        return rec;
      } catch (e) {
        /* 표가 아직 없거나 저장이 막힌 경우 — 브라우저에 저장하고 이유를 알린다 */
        st.db = 'none';
        var why = String((e && e.message) || e).slice(0, 120);
        saveLocalProfile(rec);
        toast('계정 DB에 저장하지 못해 이 브라우저에 저장했습니다. (' + why + ')', 'warn');
        return rec;
      }
    }
    saveLocalProfile(rec);
    toast('이 브라우저에 저장했습니다. 로그인하면 내 계정에 저장되어 다른 기기에서도 쓸 수 있습니다.', 'ok');
    return rec;
  }
  function saveLocalProfile(rec) {
    var arr = readLocalProfiles().filter(function (p) { return p && p.name !== rec.name; });
    arr.unshift(Object.assign({}, rec, { id: rec.id || uid(), origin: 'local', updatedAt: new Date().toISOString() }));
    writeLocalProfiles(arr);
    st.profiles = arr;
  }

  async function deleteProfile(rec) {
    if (!rec) return;
    if (rec.origin === 'remote') {
      var c = authClient();
      if (c) {
        try {
          var res = await c.from(SB_TABLE).delete().eq('id', rec.id);
          if (res.error) throw res.error;
        } catch (e) { toast('계정에서 삭제하지 못했습니다: ' + String((e && e.message) || e).slice(0, 100), 'err'); return; }
      }
    } else {
      writeLocalProfiles(readLocalProfiles().filter(function (p) { return p && p.id !== rec.id && p.name !== rec.name; }));
    }
    st.profiles = (st.profiles || []).filter(function (p) { return p.id !== rec.id; });
    toast('보관 규칙을 지웠습니다.', 'ok');
    renderProfiles();
  }

  /* --------------------------------------------------------- 평가 방식 선택 */
  function setKind(kind, opts) {
    opts = opts || {};
    if (!KINDS[kind]) kind = 'jsa';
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
    lsSet(LS_METHOD, kind);
    paintMethods();
    renderActiveRow();
    renderRulesCard();
    renderProfiles();
    render();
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
    lsSet(LS_ACTIVE, all);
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
  async function maskStandardImages(images) {
    var info = { total: images.length, masked: 0, regions: 0, faces: 0, error: '', off: false };
    var R = window.JSARedact;
    if (!R || !R.maskDocDataUrl) { info.error = 'no_engine'; return info; }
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
    }
    return info;
  }

  /* SEC-06 fail-closed — 가림 해제·엔진 실패·OCR 미확인 이미지는 보내지 않는다(원본 전송 금지). */
  function confirmStandardImages(info) {
    if (!info || !info.total) return true;
    if (info.off || info.error) return false;
    return true;
  }
  function standardImageGateMessage(info) {
    if (!info || !info.total) return '';
    if (info.off) return '전송 전 민감정보 가림이 꺼져 있어 이미지는 보내지 않았습니다. 「전송 전 민감정보 가림」을 켠 뒤 다시 시도해 주세요.';
    if (info.error) return '문서 이미지 가림을 확인할 수 없어 이미지는 보내지 않았습니다(사유: ' + info.error + ').';
    return '';
  }

  async function analyzeStandard(file, opts) {
    if (!file || st.busy) return;
    var noImages = !!(opts && opts.noImages);
    st.lastStdFile = file;
    st.busy = true;
    setStdStatus('<b>' + esc(file.name) + '</b> 문서를 읽는 중…', 'busy');
    try {
      var text = '', images = [];
      if (!noImages && /^(jpe?g|png|webp|heic|heif)$/i.test(extOf(file.name))) {
        /* 사진으로 찍은 표준 문서 — 브라우저에서 축소해 1장만 보낸다 */
        images = [{ mimeType: 'image/jpeg', data: await shrinkImage(file) }];
      } else if (/^(jpe?g|png|webp|heic|heif)$/i.test(extOf(file.name))) {
        throw new Error('사진으로 찍은 표준 문서는 이미지 없이 분석하지 못합니다. 스캔이 아닌 PDF·Word·Excel 파일을 올려 주세요.');
      } else {
        if (!window.HSEDocExtract) throw new Error('문서 읽기 모듈을 불러오지 못했습니다. 페이지를 새로고침해 주세요.');
        var res = await window.HSEDocExtract.extract(file);
        text = String((res && res.text) || '');
        images = noImages ? [] : ((res && res.images) || []).slice(0, 2).map(function (im) {
          return { mimeType: im.mimeType || 'image/jpeg', data: im.b64 || im.data };
        }).filter(function (im) { return im.data; });
      }
      if (trim(text).length < 40 && !images.length) {
        throw new Error('문서에서 글자를 거의 읽지 못했습니다(구형 .hwp·스캔 문서). PDF·Word·Excel로 다시 올리거나 「규칙 직접 입력」을 써 주세요.');
      }
      /* 전송 전 가림 — 텍스트 가림이 켜져 있으면 회사명·연락처를 치환한 사본을 보낸다.
         SEC-06 fail-closed — 가림 엔진이 없거나 꺼져 있거나 실패하면 원문을 보내지 않는다. */
      var masked = text, maskedCount = 0;
      var Red = window.JSARedact;
      if (text && trim(text)) {
        if (!Red || !Red.maskText || !Red.isOn || !Red.isOn()) {
          setStdStatus('<b>전송 전 가림이 꺼져 있어 보내지 않았습니다.</b> 「전송 전 민감정보 가림」을 켜거나 수동으로 작성해 주세요.', 'err');
          openEditor(true);
          return;
        }
        try {
          var out = Red.maskText(text);
          if (out && out.text) { masked = out.text; maskedCount = out.total || 0; }
        } catch (e) {
          setStdStatus('<b>전송 전 가림을 하지 못해 보내지 않았습니다.</b> 잠시 뒤 다시 시도해 주세요.', 'err');
          openEditor(true);
          return;
        }
      }

      /* 이미지(문서 사진 1장·스캔 PDF 앞 2쪽)도 보내기 전에 가린다.
         SEC-06 fail-closed — 가림 해제·엔진 실패·OCR 미확인이면 이미지를 보내지 않고 멈춘다.
         텍스트 대체는 본문이 충분할 때만, 버튼(명시적 선택)으로 진행한다. */
      var imgMask = { total: images.length, masked: 0, regions: 0, faces: 0, error: '', off: false };
      if (images.length) {
        imgMask = await maskStandardImages(images);
        if (!confirmStandardImages(imgMask)) {
          var stdImgNote = standardImageGateMessage(imgMask) || '문서 이미지 가림을 확인하지 못해 이미지는 보내지 않았습니다.';
          var canText = trim(text).length >= 40;
          setStdStatus('<b>이미지를 보낼 수 없습니다 — 이미지는 전송하지 않았습니다.</b> ' + esc(stdImgNote) +
            (canText
              ? '<div class="mt-1.5 flex flex-wrap items-center gap-2">' +
                '<button type="button" onclick="window.JSAEval && JSAEval.retryStandardTextOnly && JSAEval.retryStandardTextOnly()" class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11.5px]">이미지 없이 텍스트만으로 분석</button>' +
                '<span class="text-[11px] opacity-80">이 문서에서 읽은 본문 텍스트만으로 기준을 뽑습니다(이미지 제외).</span></div>'
              : '<br>스캔이 아닌 PDF·Word·Excel 파일을 올리면 가려진 본문 텍스트만으로 분석할 수 있습니다.') +
            '<div class="mt-1 text-[11px] opacity-80">문서 이미지는 서버에서 가림을 검증할 수 없는 동안 외부 AI로 전송하지 않습니다.</div>', 'warn');
          toast('문서 이미지는 전송하지 않았습니다 — 텍스트만으로 다시 시도할 수 있습니다.', 'warn');
          openEditor(true);
          return;
        }
      }

      setStdStatus('<b>표준 문서를 분석하는 중…</b> 기법·척도·등급 기준을 문서에서만 뽑습니다. 보통 5~20초 걸립니다.' +
        (noImages ? '<br><span class="text-[11px] text-amber-800">이미지 없이 본문 텍스트만으로 분석합니다(이미지 제외).</span>' : '') +
        (maskedCount ? '<br><span class="text-[11px]">전송 전 가림 ' + maskedCount + '곳을 치환했습니다.</span>' : '') +
        (imgMask.masked ? '<br><span class="text-[11px]">문서 이미지 ' + imgMask.masked + '장 가림(' + imgMask.regions + '곳' + (imgMask.faces ? ' · 얼굴 ' + imgMask.faces : '') + ').</span>' : ''), 'busy');

      var body = {
        text: String(masked).slice(0, 30000), images: images,
        redaction: {
          applied: !!(Red && Red.isOn && Red.isOn()), text: maskedCount,
          images: images.length, imagesMasked: imgMask.masked, imageRegions: imgMask.regions,
          imageFaces: imgMask.faces, audio: 'excluded', local: true
        }
      };
      try {
        var kp = (window.HSEBYOK && window.HSEBYOK.payload) ? window.HSEBYOK.payload() : {};
        Object.assign(body, kp || {});
      } catch (e) { /* 키 없이 서버 기본 AI */ }
      var resp = await fetch(API_STD, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()), body: JSON.stringify(body) });
      var data = null;
      try { data = await resp.json(); } catch (e) { data = null; }
      if (!data) throw new Error('서버 응답을 해석하지 못했습니다. (HTTP ' + resp.status + ')');
      if (!data.ok || !data.rules) {
        var heads = (data.headings || []).map(function (h) { return '<li>' + esc(h) + '</li>'; }).join('');
        var stdPriv = '';
        if (data.error === 'privacy_image_blocked') {
          /* 텍스트 대체는 본문이 충분(40자 이상)할 때만 버튼으로 안내 — 이미지 전용 스캔은 명시적으로 차단 */
          stdPriv = (trim(text).length >= 40
            ? '<div class="mt-1.5"><button type="button" onclick="window.JSAEval && JSAEval.retryStandardTextOnly && JSAEval.retryStandardTextOnly()" class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11.5px]">이미지 없이 텍스트만으로 분석</button></div>'
            : '<div class="mt-1 text-[11px]">사진으로 찍은 스캔 문서는 텍스트만으로 대체할 수 없습니다. 스캔이 아닌 PDF·Word·Excel 파일을 올려 주세요.</div>');
        } else if (data.error === 'privacy_blocked') {
          stdPriv = '<div class="mt-1 text-[11px]">개인정보로 보이는 내용(유형 코드: ' + esc(((data.categories || []).join(', ')) || 'privacy_blocked') + ')은 지우거나 가림을 켜 주세요.</div>';
        }
        setStdStatus('<b>표준 문서를 분석하지 못했습니다.</b> ' + esc(data.message || '') + stdPriv +
          (data.detail ? '<div class="mt-1 text-[10.5px] opacity-70">(' + esc(data.detail) + ')</div>' : '') +
          (heads ? '<details class="mt-1.5"><summary class="cursor-pointer font-bold">문서에서 찾은 관련 줄 보기</summary><ul class="mt-1 list-disc pl-4 text-[11px]">' + heads + '</ul></details>' : '') +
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
      st.rules = rules;
      st.kind = rules.kind;
      writeActive(rules.kind, rules);
      lsSet(LS_METHOD, rules.kind);
      paintMethods();
      renderActiveRow();
      renderRulesCard();
      renderProfiles();
      render();
      var model = data.provider === 'gemini' ? 'Gemini' : data.provider === 'groq' ? 'Groq' : data.provider === 'openrouter' ? 'OpenRouter' : (data.usedUserKey ? '내 AI 키' : 'AI');
      setStdStatus('<b>표준 문서를 분석했습니다.</b> 기법 <b>' + esc(rules.name) + '</b>' +
        (rules.formula ? ' · 계산식 <b>' + esc(rules.formula) + '</b>' : '') +
        (rules.grades.length ? ' · 등급 ' + rules.grades.length + '단계' : '') +
        ' · <span class="opacity-70">' + esc(model) + '</span>' +
        (noImages ? ' · <b>텍스트 기반(문서 이미지 제외)</b>' : '') +
        (missing.length ? '<div class="mt-1.5 rounded-lg bg-amber-100 border border-amber-300 px-2 py-1.5 text-[11px] text-amber-900">문서에서 확인하지 못한 항목: <b>' + esc(missing.join(', ')) + '</b> — 아래에서 직접 채워 주세요.</div>' : '') +
        '<div class="mt-1.5">아래 <b>「이 기준 적용」</b>을 누르면 이 기준으로 분석합니다. 원본 문서는 서버에 저장하지 않고, 뽑아낸 규칙만 저장합니다.</div>', missing.length ? 'warn' : 'ok');
      openEditor(false);
      if (!isMember()) {
        setStdStatus(($('evalStdStatus') || {}).innerHTML + '<div class="mt-1 text-[10.5px] opacity-80">게스트 상태입니다 — 규칙은 이 브라우저에만 저장됩니다. 로그인하면 내 계정에 저장되어 다른 기기에서도 꺼내 씁니다.</div>', 'warn');
      }
    } catch (e) {
      console.error(e);
      setStdStatus('<b>표준 문서를 읽지 못했습니다.</b> ' + esc((e && e.message) || e) + '<div class="mt-1">다른 형식으로 올리거나 <b>「규칙 직접 입력」</b>을 써 주세요.</div>', 'err');
      openEditor(true);
    } finally {
      st.busy = false;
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
    st.rules = normRules(rules);
    st.kind = st.rules.kind === 'jsa' ? 'custom' : st.rules.kind;
    if (forced) { st.rules.example = false; st.rules.kosha = false; }
    writeActive(st.rules.kind, st.rules);
    lsSet(LS_METHOD, st.kind);
    paintMethods();
    renderActiveRow();
    renderRulesCard();
    render();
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
        st.rules = normRules(p);
        st.kind = st.rules.kind === 'jsa' ? 'custom' : st.rules.kind;
        paintMethods(); renderActiveRow(); renderRulesCard(); render();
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
  /* 지금 문서를 「평가표 한 줄 = 위험요소 한 쌍」으로 펼친다 */
  function lines(doc) {
    var out = [];
    if (!doc) return out;
    (doc.phases || []).forEach(function (ph, pi) {
      (ph.rows || []).forEach(function (row, ri) {
        if (!row) return;
        var pairs = (Array.isArray(row.hazards) && row.hazards.length) ? row.hazards : [{ hazard: row.hazard, measure: row.measure }];
        var kept = pairs.filter(function (p) {
          return p && (trim(p.hazard) || trim(p.measure) || trim(p.score) || trim(p.check));
        });
        if (!trim(row.task) && !kept.length) return;
        if (!kept.length) kept = [{ hazard: '', measure: '' }];
        kept.forEach(function (p, hi) {
          /* 예전 저장본은 행에만 점수가 있을 수 있다 — 쌍 → 행 순서로 읽는다 */
          out.push({
            pi: pi, ri: ri, hi: hi, phase: ph.phase, task: trim(row.task),
            hazard: trim(p.hazard), measure: trim(p.measure),
            freq: trim(p.freq) || trim(row.freq), sev: trim(p.sev) || trim(row.sev),
            score: trim(p.score) || trim(row.score), grade: trim(p.grade) || trim(row.grade),
            residual: trim(p.residual) || trim(row.residual),
            check: trim(p.check) || trim(row.check), m4: trim(p.m4) || trim(row.m4)
          });
        });
      });
    });
    return out;
  }

  /* 규칙대로 위험도·등급을 다시 계산해 문서에 되돌린다(비어 있는 칸만 채운다) */
  function ensureScores(doc) {
    var r = st.rules;
    if (!doc || !r) return;
    (doc.phases || []).forEach(function (ph) {
      (ph.rows || []).forEach(function (row) {
        (row.hazards || []).forEach(function (h) {
          if (!h) return;
          if (!trim(h.score) && (trim(h.freq) || trim(h.sev))) h.score = computeScore(h.freq, h.sev, r);
          if (!trim(h.grade) && trim(h.score)) h.grade = gradeOf(h.score, r);
        });
        if (row.hazards && row.hazards[0]) {
          ['freq', 'sev', 'score', 'grade', 'residual', 'check', 'm4'].forEach(function (k) {
            if (trim(row.hazards[0][k])) row[k] = row.hazards[0][k];
          });
        }
      });
    });
  }

  function cellHtml(ln, col) {
    var val = ln[col] == null ? '' : String(ln[col]);
    var editable = SCORE_FIELDS[col] || col === 'task' || col === 'hazard' || col === 'measure';
    var cls = 'ev-c' + (SCORE_FIELDS[col] ? ' ev-score' : '') + (col === 'grade' ? ' ev-grade' : '');
    return '<td class="' + cls + '" data-pi="' + ln.pi + '" data-ri="' + ln.ri + '" data-hi="' + ln.hi + '" data-field="' + col + '"' +
      (editable ? ' contenteditable="true" role="textbox" aria-label="' + esc(HEAD[col] || col) + '"' : '') + '>' + nl2br(val) + '</td>';
  }

  function tableHtml(rows, rules) {
    var cols = columnsOf(rules);
    var h = ['<table class="ev-sheet"><colgroup>' + cols.map(function (c) { return '<col style="width:' + (WIDTHS[c] || '10%') + '">'; }).join('') + '</colgroup>'];
    h.push('<thead><tr>' + cols.map(function (c) { return '<th>' + esc(headerOf(c, rules)) + '</th>'; }).join('') + '</tr></thead><tbody>');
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
              tr.push('<td class="ev-task" rowspan="' + tRows.length + '" data-pi="' + ln.pi + '" data-ri="' + ln.ri + '" data-hi="' + ln.hi + '" data-field="task" contenteditable="true">' + nl2br(ln.task) + '</td>');
              return;
            }
            tr.push(cellHtml(ln, c));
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

  /* 모바일: 표 대신 카드로 나눠 보여 준다(가로 잘림 없음). 점수는 카드 안에서 바로 고친다. */
  function selectFor(col, ln, rules) {
    var opts = [];
    var list = null;
    if (col === 'freq') list = rules && rules.freq && rules.freq.items;
    else if (col === 'sev') list = rules && rules.sev && rules.sev.items;
    else if (col === 'check') {
      list = (rules && rules.check && rules.check.items && rules.check.items.length)
        ? rules.check.items
        : [{ label: '상' }, { label: '중' }, { label: '하' }];
    } else if (col === 'grade' && rules && rules.grades && rules.grades.length) {
      list = rules.grades;
    } else if (col === 'm4') list = [{ label: '인적' }, { label: '기계적' }, { label: '작업환경' }, { label: '관리적' }];
    if (!list || !list.length) return null;
    var cur = trim(ln[col]);
    var known = list.some(function (it) { return it.label === cur; });
    opts.push('<option value=""' + (cur ? '' : ' selected') + '>—</option>');
    list.forEach(function (it) {
      opts.push('<option value="' + esc(it.label) + '"' + (it.label === cur ? ' selected' : '') + '>' + esc(it.label) + (it.desc ? ' · ' + esc(it.desc.slice(0, 10)) : '') + '</option>');
    });
    if (cur && !known) opts.push('<option value="' + esc(cur) + '" selected>' + esc(cur) + '</option>');
    return '<select class="ev-mob-sel" data-pi="' + ln.pi + '" data-ri="' + ln.ri + '" data-hi="' + ln.hi + '" data-field="' + col + '" aria-label="' + esc(headerOf(col, rules)) + '">' + opts.join('') + '</select>';
  }

  function cardsHtml(rows, rules) {
    if (!rows.length) return '<p class="text-[11.5px] text-slate-500">평가할 위험요소가 없습니다.</p>';
    var cols = columnsOf(rules).filter(function (c) { return c !== 'phase' && c !== 'task' && c !== 'hazard' && c !== 'measure'; });
    return rows.map(function (ln) {
      var scoreChips = cols.map(function (c) {
        var v = trim(ln[c]);
        var sel = SCORE_FIELDS[c] ? selectFor(c, ln, rules) : null;
        var inner = sel || ('<input class="ev-mob-inp" type="text" value="' + esc(v) + '" data-pi="' + ln.pi + '" data-ri="' + ln.ri + '" data-hi="' + ln.hi + '" data-field="' + c + '" aria-label="' + esc(headerOf(c, rules)) + '" placeholder="—">');
        return '<label class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-0.5"><b class="text-[10px] text-slate-500 whitespace-nowrap">' + esc(headerOf(c, rules)) + '</b> ' + inner + '</label>';
      }).join('');
      return '<div class="rounded-xl border border-slate-200 bg-white p-2.5">' +
        '<div class="flex items-center justify-between gap-1.5"><span class="chip bg-slate-100 text-slate-600 border border-slate-200">' + esc(ln.phase) + '</span><span class="text-[10.5px] text-slate-400">' + esc(KINDS[st.kind] ? KINDS[st.kind].short : '') + '</span></div>' +
        '<p class="mt-1 text-[12px] font-bold text-slate-800">' + (nl2br(ln.task) || '—') + '</p>' +
        '<p class="mt-1 text-[11.5px] text-rose-900"><b>위험</b> ' + (nl2br(ln.hazard) || '—') + '</p>' +
        '<p class="mt-0.5 text-[11.5px] text-emerald-900"><b>대책</b> ' + (nl2br(ln.measure) || '—') + '</p>' +
        (scoreChips ? '<div class="mt-1.5 flex flex-wrap gap-1">' + scoreChips + '</div>' : '') +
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

  function render() {
    var card = $('evalResultCard');
    if (!card) return;
    var doc = liveDoc();
    if (st.kind === 'jsa' || !st.rules || !doc) {
      card.classList.add('hidden');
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
        ? '칸을 눌러 고칠 수 있습니다 — 빈도·강도를 바꾸면 위험도·등급을 규칙대로 다시 계산합니다.'
        : (st.rules.kind === 'checklist' ? '판정 칸을 눌러 고칠 수 있습니다 — ' + esc(checkLbls) + ' 중에서 고릅니다.' : '등급(위험성 수준) 칸을 눌러 고칠 수 있습니다 — ' + esc(gradeLbls) + ' 중에서 고릅니다.');
      ruleEl.innerHTML = '<p class="text-[11px] leading-relaxed text-slate-600">' + bits.join(' · ') + '</p>' +
        '<p class="mt-0.5 text-[10.5px] text-slate-400">' + editHint + ' 이 표는 「내 양식으로 출력」에도 그대로 채워집니다.</p>';
    }
    var wrap = $('evalResultWrap');
    if (wrap) wrap.innerHTML = '<div class="ev-desk">' + tableHtml(rows, st.rules) + '</div><div class="ev-mob">' + cardsHtml(rows, st.rules) + '</div>';
    card.classList.remove('hidden');
    bindCells();
    bindCards();
  }

  function bindCells() {
    var wrap = $('evalResultWrap');
    if (!wrap) return;
    wrap.querySelectorAll('.ev-desk td[contenteditable]').forEach(function (td) {
      td.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); td.blur(); }
        if (e.key === 'Escape') { e.preventDefault(); render(); }
      });
      td.addEventListener('blur', function () {
        var pi = Number(td.getAttribute('data-pi'));
        var ri = Number(td.getAttribute('data-ri'));
        var hi = Number(td.getAttribute('data-hi'));
        var field = td.getAttribute('data-field');
        var val = trim(td.textContent || '');
        commit(pi, ri, hi, field, val);
      });
    });
  }

  function commit(pi, ri, hi, field, val) {
    var doc = liveDoc();
    if (!doc || !doc.phases[pi]) return;
    var row = doc.phases[pi].rows[ri];
    if (!row) return;
    if (!Array.isArray(row.hazards)) row.hazards = [{ hazard: row.hazard || '', measure: row.measure || '' }];
    var pair = row.hazards[hi] || (row.hazards[hi] = { hazard: '', measure: '' });
    if (trim(pair[field]) === val) return;
    pair[field] = val;
    if (field === 'freq' || field === 'sev') {
      var sc = computeScore(pair.freq, pair.sev, st.rules);
      if (sc) { pair.score = sc; pair.grade = gradeOf(sc, st.rules); }
    }
    if (field === 'score' && !trim(pair.grade)) pair.grade = gradeOf(pair.score, st.rules);
    if (field === 'task') row.task = val;
    if (field === 'hazard') row.hazard = val;
    if (field === 'measure') row.measure = val;
    ['freq', 'sev', 'score', 'grade', 'residual', 'check', 'm4'].forEach(function (k) {
      if (trim(row.hazards[0][k])) row[k] = row.hazards[0][k];
    });
    st.silent = true;
    try {
      if (window.JSA && JSA.markEdited) JSA.markEdited();
      if (window.JSA && JSA.renderPreview) JSA.renderPreview();
    } finally { st.silent = false; }
    render();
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

  async function downloadXlsx() {
    var doc = liveDoc();
    if (!doc || !st.rules) { toast('먼저 평가표를 만들어 주세요.', 'err'); return; }
    try {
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
      title.value = '위험성평가표 (' + st.rules.name + ')';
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
      if (st.rules.formula) info.push(['계산식', st.rules.formula]);
      if (st.rules.freq && st.rules.sev) info.push(['척도', st.rules.freq.label + ' ' + st.rules.freq.items.length + '단계 × ' + st.rules.sev.label + ' ' + st.rules.sev.items.length + '단계']);
      if (st.rules.check && st.rules.check.items && st.rules.check.items.length) info.push([st.rules.check.label || '판정', st.rules.check.items.map(function (i) { return i.label + (i.desc ? '(' + i.desc + ')' : ''); }).join(' / ')]);
      if (st.rules.cutoff) info.push([st.rules.kind === 'checklist' ? '조치 기준' : '허용 기준', st.rules.cutoff]);
      if (st.rules.grades.length) info.push(['등급 기준', st.rules.grades.map(function (g) { return ((g.min || g.max) ? '[' + (g.min || '') + (g.max ? '~' + g.max : '↑') + '] ' : '') + g.label + (g.action ? '→' + g.action : ''); }).join(' / ')]);
      if (st.rules.residual === true) info.push(['잔여위험', '감소대책 후 재평가']);
      info.push(['기준 출처', st.rules.kosha ? 'KOSHA 공식 기준 (안내서) — ' + (st.rules.source || KOSHA_SRC) : st.rules.example ? '예시 기준(회사 문서에서 확인 안 됨)' : (st.rules.source || '직접 입력')]);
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
      var buf = await wb.xlsx.writeBuffer();
      var base = 'evaluation_' + ((doc.meta && doc.meta.docNo) || 'report').replace(/[^\w.-]+/g, '_');
      download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), base + '.xlsx');
      toast('평가표 Excel을 만들었습니다 (' + rows.length + '줄).', 'ok');
    } catch (e) {
      console.error(e);
      toast('Excel을 만들지 못했습니다: ' + ((e && e.message) || e), 'err');
    }
  }

  function printPdf() {
    var doc = liveDoc();
    if (!doc || !st.rules) { toast('먼저 평가표를 만들어 주세요.', 'err'); return; }
    var root = $('printRoot');
    if (!root) return;
    ensureScores(doc);
    var rows = lines(doc);
    var m = doc.meta || {};
    var head = '<div class="ev-print-head">' +
      '<h1>위험성평가표</h1>' +
      '<p>' + esc(st.rules.name) + (st.rules.kosha ? ' (KOSHA 공식 기준 · 안내서)' : st.rules.example ? ' (예시 기준)' : '') + '</p>' +
      '</div>' +
      '<table class="ev-meta"><tbody>' +
      '<tr><th>작업명</th><td>' + esc(m.taskName || '') + '</td><th>공정</th><td>' + esc(m.process || '') + '</td></tr>' +
      '<tr><th>사업장</th><td>' + esc(m.site || '') + '</td><th>작성일</th><td>' + esc(m.date || '') + '</td></tr>' +
      '<tr><th>문서번호</th><td>' + esc((m.docNo || '') + ' (Rev ' + (m.rev || 0) + ')') + '</td><th>계산식</th><td>' + esc(st.rules.formula || '—') + '</td></tr>' +
      (st.rules.source ? '<tr><th>기준 출처</th><td colspan="3">' + esc(st.rules.kosha ? 'KOSHA 공식 기준 (안내서) — ' + st.rules.source : st.rules.source) + '</td></tr>' : '') +
      (st.rules.cutoff ? '<tr><th>' + (st.rules.kind === 'checklist' ? '조치 기준' : '허용 기준') + '</th><td colspan="3">' + esc(st.rules.cutoff) + '</td></tr>' : '') +
      '</tbody></table>';
    root.innerHTML = '<div class="jsa-doc ev-doc">' + head + tableHtml(rows, st.rules) + '</div>';
    document.body.classList.add('print-jsa');
    var done = function () {
      document.body.classList.remove('print-jsa');
      root.innerHTML = '';
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    setTimeout(function () { try { window.print(); } catch (e) { done(); toast('인쇄 창을 열지 못했습니다.', 'err'); } }, 60);
  }

  /* ----------------------------------------------------------- 양식 연결 */
  function recommendFromHeaders(headers) {
    var list = (headers || []).map(function (h) { return String(h || ''); });
    var has = function (re) { return list.some(function (h) { return re.test(h); }); };
    var kind = '';
    if (has(/4M|인적|기계적|작업\s*환경|관리적/)) kind = 'fourm';
    else if (has(/빈\s*도|가\s*능\s*성/) && has(/강\s*도|중\s*대\s*성/)) kind = 'freq_sev';
    else if (has(/적\s*정|보\s*완|체크|판정|적합/)) kind = 'checklist';
    else if (has(/상\s*[·\/]?\s*중\s*[·\/]?\s*하|위험성\s*수준|수준\s*3/)) kind = 'level3';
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
    window.addEventListener('jsa:new-doc', function () { setTimeout(render, 120); });
    window.addEventListener('jsa:formfit-ready', function (e) { onFormfit(e && e.detail); });
    document.addEventListener('hse:auth', function () {
      loadProfiles().then(function () { renderProfiles(); });
    });

    /* 마지막으로 고른 방식 복원(기본 JSA) */
    var saved = '';
    try { saved = window.localStorage.getItem(LS_METHOD) || ''; } catch (e) { saved = ''; }
    saved = String(saved).replace(/"/g, '');
    setKind(KINDS[saved] && saved !== 'jsa' ? saved : 'jsa', { quiet: true });
    loadProfiles().then(function () { renderProfiles(); });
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
  EV.rules = function () { return st.rules ? JSON.parse(JSON.stringify(st.rules)) : null; };
  EV.setKind = setKind;
  EV.resetKosha = resetToKosha;
  EV.koshaSource = KOSHA_SRC;
  EV.render = render;
  EV.recommendFromHeaders = recommendFromHeaders;
  EV.onFormfit = onFormfit;
  EV.state = st;
  /* SEC-06 — 서버의 이미지 전송 차단(422) 뒤 이미지를 빼고 가려진 본문 텍스트만으로 재시도 */
  EV.retryStandardTextOnly = function () { if (st.lastStdFile) return analyzeStandard(st.lastStdFile, { noImages: true }); };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
