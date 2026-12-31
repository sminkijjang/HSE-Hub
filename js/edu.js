/* ============================================================
   HSE Insight Hub — 안전보건교육 LMS v2 (js/edu.js)
   · 이러닝 슬라이드 플레이어: 교시당 6슬라이드 + 강사 해설 + TTS
   · 데이터: data/edu/catalog.json → 과정 클릭 시 data/edu/jobs/*.json 지연 로드
   · 수강 통제: 순차 잠금 + 슬라이드 최소 체류 + 스크롤 확인 + 퀴즈 합격
   ============================================================ */
(function () {
  'use strict';

  var SUPABASE_URL = 'https://brvimcswnwizbmipukpe.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe';
  /* Issue #34 ISO-EDU-01 — 계정별 로컬 저장 격리
     · 구 공용 캐시 hsehub.edu.v2 · hsehub.edu.v1 은 소유자 정보가 없어 읽지도 쓰지도 삭제하지도 않는다(보존).
     · 로그인 계정은 hsehub.edu.v3.<user_id>, 게스트는 hsehub.edu.v3.guest 에만 저장한다. */
  var LS_KEY_LEGACY = 'hsehub.edu.v2';
  var LS_OLD_LEGACY = 'hsehub.edu.v1';
  var LS_PREFIX = 'hsehub.edu.v3.';
  var LS_GUEST = 'hsehub.edu.v3.guest';
  var NAME_PREFIX = 'hsehub.edu.name.v3.';
  var NAME_GUEST = 'hsehub.edu.name.v3.guest';
  var BASE = 'data/edu/';
  /* 현장 사진이 교체될 때 브라우저 캐시가 옛 사진을 보여 주지 않도록 버전 쿼리를 붙인다. */
  var ASSET_V = '20261216-signs-v1';
  function assetUrl(u) {
    u = String(u == null ? '' : u);
    if (!u || !/^assets\//.test(u)) return u;
    return u + (u.indexOf('?') >= 0 ? '&' : '?') + 'v=' + ASSET_V;
  }

  var state = {
    store: null,
    settings: { mode: 'strict', dwell: 3000, gate: 'voice', voice: 'hyunsu' },
    cat: null,
    course: null,        // 카탈로그 항목
    body: null,          // 과정 본문 {modules:[...]}
    common: null,        // 공통 8교시(지연 로드)
    bodyId: null,        // state.body 가 어느 과정인지
    seq: 0,              // 1..total (과정 교시)
    slide: 0,            // 0..5
    gate: null,
    quiz: null,
    tts: { on: false, auto: false, autoNext: true, rate: 1, voice: 'hyunsu', engine: '', playId: 0, audio: null, queue: [], idx: 0, blobs: {}, unlocked: false, unlocking: false, silentAt: 0, script: false, started: false },
    sync: null,          // 음성-화면 싱크 상태(섹션 포커스·자막)
    sb: null, session: null, serverReady: null,
    certDraft: null,
    tracks: {},          // 과정별 이수 트랙(정기교육 6시간·12시간 등)
    loadingCourse: false,
    /* Issue #34 계정 격리 — 계정 주체·세대·저장소 소유자 */
    accountUid: null,    // null = 확인 전, '' = 게스트, user.id = 로그인 계정
    accountEpoch: 0,     // 로그인·로그아웃·계정 전환마다 오른다
    storeOwner: null,    // state.store 가 어느 계정 저장소인지(null = 비어 있음)
    reqGen: 0,           // 늦은 비동기 응답 무효화 세대
    /* HSE-INITIAL-STATE-UX-01 — 세션 확인 실패 표시(게스트로 단정하지 않음) */
    authError: false,
    /* HSE-INITIAL-STATE-UX-01 표적 보완 — 소유자·세대에 묶인 서버 기록 준비 상태(readiness).
       progress = hse_edu_progress(진도) · certs = hse_edu_certificates(수료 기록).
       값: pending(조회 중) | ok(서버 확인 완료) | error(조회 실패) | local(게스트 — 이 기기 저장 범위).
       로컬 캐시(state.store)는 서버 확인이 끝나기 전에는 '현재 최신'으로 그리지 않는다. */
    ready: { owner: null, epoch: -1, progress: 'pending', certs: 'pending' },
    pendingShown: false
  };

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function todayStr() { var d = new Date(); return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate()); }
  function ymd() { var d = new Date(); return '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()); }
  function mmss(sec) { sec = Math.max(0, Math.ceil(sec)); return Math.floor(sec / 60) + ':' + pad(sec % 60); }
  function get(o, path, dv) { var p = path.split('.'); for (var i = 0; i < p.length; i++) { if (o == null) return dv; o = o[p[i]]; } return o == null ? dv : o; }

  /* ---------------- 저장소 (계정별 격리 · Issue #34 ISO-EDU-01) ----------------
     · 로그인 계정 진도·수료증은 계정별 키 hsehub.edu.v3.<user_id> 에만 저장한다.
     · 게스트(비로그인)는 게스트 전용 키 hsehub.edu.v3.guest — 로그인 계정과 섞지 않는다.
     · 구 공용 캐시 hsehub.edu.v2 · hsehub.edu.v1 은 소유자 정보가 없어 읽지도 쓰지도 삭제하지도
       않는다(자동 귀속 금지·보존). */
  var OWNER_FIELDS = ['ownerId', 'owner_id', 'userId', 'user_id'];

  function defaultSettings() { return { mode: 'strict', dwell: 3000, gate: 'voice', voice: 'hyunsu' }; }
  function blankStore() { return { v: 3, courses: {}, certs: [], migrated: true }; }

  function currentUid() {
    return (state.session && state.session.user && state.session.user.id) ? String(state.session.user.id) : '';
  }
  function storeKeyFor(uid) { return uid ? (LS_PREFIX + uid) : LS_GUEST; }
  function certNameKeyFor(uid) { return uid ? (NAME_PREFIX + uid) : NAME_GUEST; }

  function ownerValuesOf(obj) {
    var out = [];
    if (!obj || typeof obj !== 'object') return out;
    for (var i = 0; i < OWNER_FIELDS.length; i++) {
      var k = OWNER_FIELDS[i];
      if (Object.prototype.hasOwnProperty.call(obj, k)) out.push(String(obj[k] == null ? '' : obj[k]));
    }
    return out;
  }
  /* 저장 객체 안 어디에든 남아 있는 소유자 필드(ownerId/owner_id/userId/user_id)를 모두 모은다. */
  function deepOwnerValues(obj) {
    var out = [], stack = [obj], seen = 0;
    while (stack.length && seen < 20000) {
      var cur = stack.pop(); seen++;
      if (!cur || typeof cur !== 'object') continue;
      if (Array.isArray(cur)) { for (var i = 0; i < cur.length; i++) if (cur[i] && typeof cur[i] === 'object') stack.push(cur[i]); continue; }
      var vals = ownerValuesOf(cur);
      for (var j = 0; j < vals.length; j++) out.push(vals[j]);
      for (var k in cur) {
        if (!Object.prototype.hasOwnProperty.call(cur, k)) continue;
        if (OWNER_FIELDS.indexOf(k) >= 0) continue;
        var v = cur[k];
        if (v && typeof v === 'object') stack.push(v);
      }
    }
    return out;
  }
  /* 소유자 필드가 하나라도 있으면 전부 현재 소유자와 같아야 한다(다중 소유자 필드 일관성 검증).
     게스트는 소유자 필드가 하나라도 남아 있으면 거부한다(계정 데이터 잔류 방어). */
  function ownerValuesConsistent(vals, uid) {
    for (var i = 0; i < vals.length; i++) {
      if (!uid) return false;
      if (String(vals[i]) !== String(uid)) return false;
    }
    return true;
  }
  /* 저장 봉투 {v:3, ownerId:<uid>|guest:true, savedAt, store} 검증 — 하나라도 어긋나면 fail-closed */
  function validOwnerEnvelope(box, uid) {
    if (!box || typeof box !== 'object' || Array.isArray(box)) return false;
    if (box.v !== 3) return false;
    var top = ownerValuesOf(box);
    if (uid) {
      if (!Object.prototype.hasOwnProperty.call(box, 'ownerId')) return false;
      if (String(box.ownerId) !== uid) return false;
      if (box.guest === true) return false;
      if (!ownerValuesConsistent(top, uid)) return false;
      if (!ownerValuesConsistent(deepOwnerValues(box.store), uid)) return false;
      return true;
    }
    if (top.length) return false;            /* 게스트 봉투에 owner 필드 금지 */
    if (deepOwnerValues(box.store).length) return false;
    if (box.guest !== true) return false;
    return true;
  }
  function readOwnerStore(uid) {
    var raw = null;
    try { raw = localStorage.getItem(storeKeyFor(uid)); } catch (e) { return null; }
    if (!raw) return null;
    try {
      var box = JSON.parse(raw);
      if (!validOwnerEnvelope(box, uid)) return null;
      var s = box.store;
      if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
      return s;
    } catch (e) { return null; }
  }
  function writeOwnerStore(uid, s) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) return false;
    if (!ownerValuesConsistent(deepOwnerValues(s), uid)) return false;   /* 다른 소유자·게스트 잔류 필드 거부 */
    var key = storeKeyFor(uid), existing = null;
    try { existing = localStorage.getItem(key); } catch (e) { existing = null; }
    if (existing) {
      /* 이미 있는 레코드의 소유권이 불일치·손상이면 읽기를 막는 것에서 끝내지 않고 덮어쓰지도 않는다 —
         접근 차단된 원본 레코드는 명시적 처리 정책 전까지 그대로 보존한다. */
      var okExisting = false;
      try { okExisting = validOwnerEnvelope(JSON.parse(existing), uid); } catch (e) { okExisting = false; }
      if (!okExisting) return false;
    }
    var box = uid
      ? { v: 3, ownerId: uid, savedAt: new Date().toISOString(), store: s }
      : { v: 3, guest: true, savedAt: new Date().toISOString(), store: s };
    try { localStorage.setItem(key, JSON.stringify(box)); return true; } catch (e) { return false; }
  }

  /* 현재 계정(또는 게스트)의 저장소를 메모리로 읽는다. 소유자 불일치·손상 봉투는 빈 저장소로 본다(fail-closed). */
  function loadStoreForOwner(uid) {
    var s = readOwnerStore(uid);
    if (!s || typeof s !== 'object') s = blankStore();
    if (!s.courses) s.courses = {};
    if (!Array.isArray(s.certs)) s.certs = [];
    state.settings = Object.assign(defaultSettings(), s.settings || {});
    if (['sunhi', 'injoon', 'hyunsu'].indexOf(String(state.settings.voice)) < 0) state.settings.voice = 'hyunsu';
    // v3: 기본 체류시간 50분(3,000초). v2 기본값(60초)만 남아 있으면 1회 3,000초로 승계
    try {
      var okDwell = [0, 60, 600, 1200, 1800, 3000];
      if (okDwell.indexOf(Number(state.settings.dwell)) < 0) state.settings.dwell = 3000;
      if (!s.settingsV3) {
        if (Number(state.settings.dwell) === 60) state.settings.dwell = 3000;
        s.settingsV3 = true;
      }
    } catch (e) { }
    state.settings.mode = state.settings.mode === 'preview' ? 'preview' : 'strict';
    state.settings.gate = state.settings.gate === 'timer' ? 'timer' : 'voice';
    state.store = s;
    state.storeOwner = uid || '';
    state.tts.voice = state.settings.voice || 'hyunsu';
    return s;
  }
  function saveStore() {
    if (transitionGate.active) return false;                 /* 전환 잠금 중에는 저장하지 않는다 */
    var uid = currentUid();
    if (state.accountUid !== uid) return false;              /* Issue #34 FIX03 — 세션 확인 전(null)에는 저장하지 않는다(fail-closed) */
    if (state.storeOwner !== uid) return false;              /* 쓰기 소유자 일관성 — 다른 계정 키로 쓰지 않는다 */
    if (!state.store) return false;
    state.store.v = 3;
    state.store.settings = state.settings; state.store.settingsV3 = true;
    return writeOwnerStore(uid, state.store);
  }

  /* ---------------- 계정 전환 잠금 (transition gate) ----------------
     · 로그아웃·계정 전환을 누른 순간부터 세션 확인이 끝날 때까지 읽기·저장·렌더를 막는다.
     · 로그아웃 의도와 최초 이전 계정(fromUid)은 중복 이벤트·세션 null 로 덮이지 않는다.
     · 로그아웃 확인 중 같은 이전 계정 세션이 다시 확인되면(실패·지연) 잠금을 유지하고 화면을 비운다(fail-closed).
       세션이 비었거나(게스트) 다른 계정이 확인돼야 풀리며, 이후 명시적 로그인 의도(login/switch)가 확인되면
       그 계정 세션으로 풀 수 있다. */
  var sessionSeq = 0, authResyncTimer = null;
  /* Issue #34 FIX02 — 전환마다 기대 UID(intentUid)와 세대(intentSeq)를 묶는다.
     · intentSeq = beginTransition 시점까지 증가한 sessionSeq — 그 이후에 시작된 getSession 조회만 유효하다(낡은 응답 무효화).
     · logout·storage 등 목표 UID 가 없는 전환은 intentUid='' 이고, 인증 세션이 확정될 때만 해제한다. */
  var transitionGate = { active: false, reason: '', fromUid: '', fromKnown: false, intentUid: '', intentGuest: false, intentSame: false, intentSeq: 0, seq: 0 };
  var transitionSeq = 0;

  function inTransition() { return transitionGate.active === true; }
  function beginTransition(reason, opt) {
    opt = opt || {};
    reason = String(reason || 'change');
    var hintFrom = opt.fromUid != null ? String(opt.fromUid) : '';
    var hintTo = opt.toUid != null ? String(opt.toUid) : '';
    var hintFromKnown = opt.fromKnown === true;
    var hintGuest = opt.toGuest === true;
    var hintSame = opt.sameOwner === true;
    var cur = currentUid();
    var prevKnown = (state.accountUid !== null && state.accountUid !== undefined);
    if (!transitionGate.active) {
      transitionGate.active = true;
      transitionGate.reason = reason;
      transitionGate.fromUid = hintFrom || cur || '';
      transitionGate.fromKnown = hintFromKnown || prevKnown || !!hintFrom;
      transitionGate.intentUid = hintTo || '';
      transitionGate.intentGuest = hintGuest;
      transitionGate.intentSame = hintSame;
      transitionGate.seq = ++transitionSeq;
    } else {
      /* 잠금 중 중복 이벤트 — 로그아웃 의도·최초 fromUid 를 잃지 않는다 */
      if (!transitionGate.fromUid && !transitionGate.fromKnown) {
        transitionGate.fromUid = hintFrom || cur || '';
        transitionGate.fromKnown = hintFromKnown || prevKnown || !!hintFrom;
      }
      if (reason === 'login' || reason === 'switch') {
        transitionGate.reason = reason;
        if (hintTo) { transitionGate.intentUid = hintTo; transitionGate.intentGuest = false; transitionGate.intentSame = false; }      /* 명시적 로그인/전환 의도 — 기대 UID */
      } else if (reason === 'logout') {
        if (!transitionGate.intentUid && !transitionGate.intentGuest) transitionGate.reason = 'logout';
      } else if (hintTo || hintGuest) {
        /* storage 등에서 새로 확인된 기대 대상 — 이전 storage 기대는 새 값으로 갱신, logout/switch 잠금은 견하지 않는다 */
        if (transitionGate.reason !== 'logout' && transitionGate.reason !== 'login' && transitionGate.reason !== 'switch') {
          transitionGate.intentUid = hintTo || '';
          transitionGate.intentGuest = hintGuest;
          transitionGate.intentSame = hintSame;
          transitionGate.reason = reason;
        }
      } else if (!transitionGate.intentUid && !transitionGate.intentGuest) {
        /* logout·기대 UID 없는 login/switch 잠금은 일반 storage/reset 으로 견하지 않는다 */
        if (transitionGate.reason !== 'logout' && transitionGate.reason !== 'login' && transitionGate.reason !== 'switch') transitionGate.reason = reason;
      }
      transitionGate.seq = ++transitionSeq;
    }
    sessionSeq++;                                            /* 늦은 getSession 응답 무효화 */
    transitionGate.intentSeq = sessionSeq;                   /* 이 세대 이후에 시작된 조회만 유효 */
    return transitionGate;
  }
  function endTransition() {
    transitionGate.active = false;
    transitionGate.reason = '';
    transitionGate.fromUid = '';
    transitionGate.fromKnown = false;
    transitionGate.intentUid = '';
    transitionGate.intentGuest = false;
    transitionGate.intentSame = false;
    transitionGate.intentSeq = 0;
  }
  function accountToken() { return { epoch: state.accountEpoch || 0, uid: currentUid() }; }
  function tokenValid(tok) {
    return !transitionGate.active && !!tok && tok.epoch === (state.accountEpoch || 0) && tok.uid === currentUid();
  }
  /* 쓰기 응답(.select('user_id'))의 모든 행이 명시적 user_id=현재 계정과 일치할 때만 허용한다(fail-closed). */
  function echoOwnerOk(data, uid) {
    if (!data) return false;
    var rows = Array.isArray(data) ? data : [data];
    if (!rows.length) return false;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row || typeof row !== 'object') return false;
      if (!Object.prototype.hasOwnProperty.call(row, 'user_id')) return false;   /* 소유자 없는 응답 거부 */
      if (String(row.user_id) !== String(uid)) return false;
    }
    return true;
  }

  /* 계정 주체가 바뀔 때(로그인·로그아웃·전환) 메모리 상태·화면·진행 중 작업을 초기화한다.
     저장된 계정별 캐시 자체는 지우지 않는다(그 계정 키에만 남아 다른 계정은 못 본다). */
  function resetAccountState(reason, detail) {
    detail = detail || {};
    beginTransition(reason || 'reset', { fromUid: detail.previousUserId, toUid: detail.userId, fromKnown: detail.fromKnown, toGuest: detail.toGuest === true, sameOwner: detail.sameOwner === true });
    /* HSE-INITIAL-STATE-UX-01 — 인증 확인 실패(session-error)는 게스트 확정이 아니다: error 셸을 보여 준다. */
    state.authError = (reason === 'session-error');
    state.session = null;                                   /* 이전 계정 세션 즉시 비움(잠금 중 currentUid 로 새지 않게) */
    state.accountEpoch = (state.accountEpoch || 0) + 1;
    state.reqGen = (state.reqGen || 0) + 1;
    try { cancelAutoNext(); } catch (e) { }
    try { stopTts({ keepReveal: true }); } catch (e) { }
    try { if (window.EDU_PLANA && typeof window.EDU_PLANA.close === 'function' && window.EDU_PLANA.isOpen && window.EDU_PLANA.isOpen()) window.EDU_PLANA.close(); } catch (e) { }
    try { if (state.gate && state.gate.timer) clearInterval(state.gate.timer); } catch (e) { }
    state.store = blankStore();
    state.storeOwner = null;
    state.settings = defaultSettings();
    state.course = null; state.body = null; state.bodyId = null; state.common = null;
    state.seq = 0; state.slide = 0; state.gate = null; state.quiz = null; state.sync = null;
    state.certDraft = null; state.tracks = {}; state.loadingCourse = false;
    state.tts.auto = false; state.tts.on = false; state.tts.script = false; state.tts.started = false;
    state.tts.queue = []; state.tts.idx = 0; state.tts.playId = (state.tts.playId || 0) + 1;
    state.serverReady = null;
    state.ready = { owner: null, epoch: -1, progress: 'pending', certs: 'pending' };
    state.pendingShown = false;
    try {
      var vp = $('viewPlayer'); if (vp) vp.classList.add('hidden');
      if (document.body) document.body.classList.remove('no-scroll');
      ['viewCourse', 'viewCert'].forEach(function (v) { var el = $(v); if (el) el.classList.add('hidden'); });
      var vc = $('viewCatalog'); if (vc) vc.classList.remove('hidden');
      ['courseGrid', 'courseHead', 'moduleList', 'certHistory', 'certPreview', 'slideInner', 'printRoot'].forEach(function (id) {
        var el = $(id); if (el) el.innerHTML = '';
      });
      var cb = $('certPreviewBox'); if (cb) cb.classList.add('hidden');
      var cn = $('certName'); if (cn) cn.value = '';
      var cin = $('certIssueNote'); if (cin) cin.textContent = '';
      var sm = $('settingsModal'); if (sm) sm.classList.add('hidden');
      setStorageBadge(state.authError ? 'error' : 'checking');
    } catch (e) { /* 화면이 아직 준비되지 않은 경우(초기 부팅 등)는 상태 초기화만 한다 */ }
    if (state.authError && state.cat) { try { route(); } catch (e) { } }
  }
  function resetAccountView(reason, prevUid) { resetAccountState(reason || 'reset', { previousUserId: prevUid || '' }); }
  function onAccountChange(reason, detail) {
    resetAccountState(reason || 'account-change', detail || {});   /* 내부에서 전환 잠금 시작 */
    syncAccountFromAuth(reason || 'account-change');
  }
  function syncAccountFromAuth() {
    if (authResyncTimer) return;
    authResyncTimer = setTimeout(function () {
      authResyncTimer = null;
      try { refreshSession().catch(function () { }); } catch (e) { }
    }, 0);
  }
  /* 현재 라우트 화면을 새 계정 저장소 기준으로 다시 그린다. 계정이 바뀌며 플레이어 중이었다면 과정 화면으로 돌아간다.
     첫 확인(switched=false)에서는 직접 진입한 교시 해시(#/learn/<id>/<n>)를 그대로 보존한다. */
  function resumeAccountView(switched) {
    if (transitionGate.active) return;
    if (!state.cat) return;
    try {
      var h = (location.hash || '').replace(/^#\/?/, '');
      if (switched && h.indexOf('learn/') === 0) {
        var cid = h.split('/')[1];
        if (findCourse(cid)) setHash('#/course/' + cid);
      }
    } catch (e) { }
    route();
  }
  /* Issue #34 FIX03 — storage 이벤트의 새 값/키에서 전환 기대 대상을 읽는다.
     · auth 토큰이 null 로 지워짐 → 명시적 게스트 기대
     · auth 토큰 JSON 에 user.id 가 있으면 → 그 계정 기대
     · 데이터 키(hsehub.edu.v3.<uid> 등) → 그 저장소 소유자 기대, 게스트 키 → 게스트 기대
     · 판독할 수 없으면 → 기대 없음(이전 소유자와 다른 확정 상태만 해제) */
  function storageExpectation(ev) {
    var k = (ev && ev.key) || '';
    if (k === '' || k.indexOf('sb-') === 0 || /-auth-token/.test(k)) {
      var nv = ev && ev.newValue;
      if (nv === null || nv === undefined) return { toGuest: true };
      try {
        var j = JSON.parse(String(nv));
        if (j && typeof j === 'object') {
          var uid = (j.user && j.user.id != null && String(j.user.id) !== '') ? String(j.user.id)
            : (j.user_id != null && String(j.user_id) !== '' ? String(j.user_id) : '');
          if (uid) return { toUid: uid };
        }
      } catch (e) { /* 형식 판독 불가 — 기대 UID 없이 이전 계정과 다른 확정 상태만 허용 */ }
      return {};
    }
    if (k.indexOf(LS_PREFIX) === 0 && k.length > LS_PREFIX.length) return { toUid: k.slice(LS_PREFIX.length) };
    if (k.indexOf(NAME_PREFIX) === 0 && k.length > NAME_PREFIX.length) return { toUid: k.slice(NAME_PREFIX.length) };
    if (k === LS_GUEST || k === NAME_GUEST) return { toGuest: true };
    return {};
  }
  function bindAccountSyncListeners() {
    if (window.__eduAccountSyncBound) return;
    window.__eduAccountSyncBound = true;
    document.addEventListener('hse:account-reset', function (e) {
      var d = (e && e.detail) || {};
      resetAccountView(d.reason || 'reset', d.previousUserId || '');
    });
    document.addEventListener('hse:account-changed', function (e) {
      var d = (e && e.detail) || {};
      onAccountChange(d.reason || 'account-change', d);
    });
    window.addEventListener('storage', function (ev) {
      var k = (ev && ev.key) || '';
      if (k === LS_KEY_LEGACY || k === LS_OLD_LEGACY) return;   /* 구 공용 캐시 변경은 무시(보존) */
      if (k === '' || k.indexOf('sb-') === 0 || /-auth-token/.test(k)) {
        /* Issue #34 FIX03 — storage 전환도 세대·기대 UID 검증: 새 값의 기대 대상, 없으면 이전 소유자와 다른 확정 상태만 해제 */
        if (!transitionGate.active) resetAccountState('storage', storageExpectation(ev));
        syncAccountFromAuth();
      } else if (k.indexOf(LS_PREFIX) === 0 || k === LS_GUEST || k.indexOf(NAME_PREFIX) === 0 || k === NAME_GUEST) {
        /* 다른 탭의 같은 계정 저장소 변경 — 현재 소유자 저장소일 때만 그 소유자를 기대 UID 로 잠그고 재동기화 */
        var exp = storageExpectation(ev);
        var owner = exp.toGuest ? '' : (exp.toUid || '');
        if (state.accountUid === null || state.accountUid !== owner) return;
        if (!transitionGate.active) beginTransition('storage', { toUid: exp.toGuest ? null : owner, toGuest: !!exp.toGuest, sameOwner: true });   /* 같은 소유자 데이터 키 재동기화 */
        syncAccountFromAuth();
      }
    });
  }
  function courseStore(cid) {
    if (!state.store.courses[cid]) state.store.courses[cid] = { started: new Date().toISOString(), modules: {} };
    return state.store.courses[cid];
  }
  function isDone(cid, no) {
    var c = state.store.courses[cid];
    return !!(c && c.modules && c.modules[no] && c.modules[no].done);
  }
  function markDone(cid, no, score) {
    if (transitionGate.active) return false;
    if (state.accountUid !== currentUid()) return false;      /* Issue #34 FIX03 — 세션 확인 전(null)에는 쓰지 않는다 */
    if (state.storeOwner !== currentUid()) return false;
    var cs = courseStore(cid);
    cs.modules[no] = { done: true, score: score, at: new Date().toISOString() };
    saveStore();
    return true;
  }

  /* ---------------- 과정 모델 ---------------- */
  function proCourses() { return (state.cat && state.cat.pro && state.cat.pro.courses) || []; }
  function regularCourses() { return (state.cat && state.cat.regular) || []; }
  function allCourses() {
    if (!state.cat) return [];
    return (state.cat.extras || []).concat(state.cat.courses || []).concat(regularCourses()).concat(proCourses());
  }
  function isPro(c) { return !!c && (c.group === 'pro' || c.cat === 'pro'); }
  function isRegular(c) { return !!c && (c.group === 'regular' || c.cat === 'regular'); }
  function trackOf(c) {
    if (!c || !c.tracks || !c.tracks.length) return null;
    var want = state.tracks[c.id], fallback = c.tracks[0];
    for (var i = 0; i < c.tracks.length; i++) {
      if (c.tracks[i].id === want) return c.tracks[i];
      if (c.tracks[i].count > fallback.count) fallback = c.tracks[i];
    }
    return fallback;
  }
  function requiredModules(c) {
    if (isPro(c) || isRegular(c)) {
      var t = trackOf(c);
      if (t && t.count) return Math.min(t.count, (c.modules || []).length);
      return (c.modules || []).length;
    }
    return (c.modules || []).length;
  }
  function findCourse(id) {
    var list = allCourses(); for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function isCommonCredited() {
    if (isCourseComplete('hire8')) return true;
    // 기존(v1) 특별교육 16시간을 모두 이수한 기록도 공통 8시간 이수로 인정
    var legacy = state.store.courses['special16'];
    if (legacy && legacy.modules) {
      var n = 0; Object.keys(legacy.modules).forEach(function (k) { if (legacy.modules[k] && legacy.modules[k].done) n++; });
      if (n >= 16) return true;
    }
    return false;
  }
  function jobDoneCount(c) {
    var n = 0, need = requiredModules(c);
    (c.modules || []).forEach(function (m, i) {
      if (i < need && isDone(c.id, m.no)) n++;
    });
    return n;
  }
  function isCourseComplete(id) {
    var c = (id && typeof id === 'object') ? id : findCourse(id); if (!c) return false;
    id = c.id;
    if (id === 'hire8') { return jobDoneCount(c) >= (c.modules || []).length; }
    if (id === 'special2') { return jobDoneCount(c) >= (c.modules || []).length; }
    if (isPro(c) || isRegular(c)) { var need = requiredModules(c); return need > 0 && jobDoneCount(c) >= need; }
    return isCommonCredited() && jobDoneCount(c) >= 8;
  }
  function coursePercent(c) {
    if (_isSpecial(c)) {
      var total = 16, done = (isCommonCredited() ? 8 : commonDoneCount()) + jobDoneCount(c);
      return Math.round(done / total * 100);
    }
    var len = requiredModules(c);
    return len ? Math.round(jobDoneCount(c) / len * 100) : 0;
  }
  function _isSpecial(c) { return c && !isPro(c) && !isRegular(c) && c.id !== 'hire8' && c.id !== 'special2' && c.cat !== 'common'; }
  function commonDoneCount() {
    var c = findCourse('hire8'); if (!c) return 0;
    return Math.min(8, jobDoneCount(c));
  }
  function courseDoneCount(c) {
    if (_isSpecial(c)) return (isCommonCredited() ? 8 : commonDoneCount()) + jobDoneCount(c);
    return jobDoneCount(c);
  }
  function courseTotal(c) { return _isSpecial(c) ? 16 : requiredModules(c); }

  /* ---------------- Supabase ---------------- */
  function ensureSupabase() {
    if (state.sb) return Promise.resolve(state.sb);
    function create() {
      if (window.supabase && window.supabase.createClient && !state.sb) {
        try {
          state.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
            auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
          });
        } catch (e) { state.sb = null; }
      }
      return state.sb;
    }
    if (window.supabase && window.supabase.createClient) return Promise.resolve(create());
    if (window.HSELibs && window.HSELibs.load) {
      return Promise.resolve(window.HSELibs.load('supabase')).then(function (ok) {
        if (ok && window.supabase && window.supabase.createClient) return create();
        return state.sb || null;
      }, function () { return state.sb || null; });
    }
    return Promise.resolve(state.sb || null);
  }
  function initSupabase() {
    if (!window.supabase || !window.supabase.createClient) {
      /* Issue #34 FIX03 — Supabase 클라이언트가 없으면 세션을 확인할 수 없으므로 게스트 확정 대신 fail-closed(잠금 유지) */
      setStorageBadge('checking');
      /* 로컬 사본 대신 CDN 폴백으로 늦게 도착하는 경우 한 번 더 시도한다(2026-12-13) */
      if (window.HSELibs && window.HSELibs.load) {
        window.HSELibs.load('supabase').then(function (ok) {
          if (ok && window.supabase && window.supabase.createClient && !state.sb) initSupabase();
          else if (!state.sb) refreshSession();
        }, function () { if (!state.sb) refreshSession(); });
      } else {
        refreshSession();
      }
      return;
    }
    ensureSupabase();
    refreshSession();
  }

  /* 로그인·로그아웃·계정 전환 뒤 세션을 다시 읽는다. 늦게 도착한 이전 세션 응답은 sessionSeq 로 버리고,
     계정 주체가 바뀌었으면 상태를 먼저 초기화한 뒤 그 계정의 저장소만 다시 불러온다.
     Issue #34 FIX02 — getSession 응답은 엄격히 검증한다:
       · data.session === null 만 '세션 없음 확정'(게스트)
       · {data:{}} 처럼 session 프로퍼티가 없거나 data 가 없거나 user.id 가 없는 응답은 형식 오류(fail-closed)
       · 모든 전환 reason(login·switch·logout·storage·reset)에서 기대 UID(intentUid)와 세대(intentSeq)를 검증한다. */
  async function refreshSession() {
    var seq = ++sessionSeq;
    var sb = await ensureSupabase();
    var next = null, readFailed = false, confirmedNone = false;
    if (!sb) readFailed = true;      /* Issue #34 FIX03 — Supabase 클라이언트 부재도 세션 확인 실패(fail-closed) — guest 확정 금지 */
    if (sb) {
      try {
        var r = await sb.auth.getSession();
        if (!r || typeof r !== 'object') readFailed = true;
        else if (r.error) readFailed = true;                       /* 인증 오류 — 세션 없음 확정 아님 */
        else if (!r.data || typeof r.data !== 'object' || Array.isArray(r.data)) readFailed = true;
        else if (!Object.prototype.hasOwnProperty.call(r.data, 'session')) readFailed = true;   /* {data:{}} */
        else if (r.data.session === null) confirmedNone = true;    /* 명시적 null 만 확정 게스트 */
        else if (r.data.session && typeof r.data.session === 'object' && r.data.session.user &&
                 r.data.session.user.id != null && String(r.data.session.user.id) !== '') next = r.data.session;
        else readFailed = true;                                    /* user.id 누락 등 형식 오류 */
      } catch (e) { readFailed = true; }
    }
    if (seq !== sessionSeq) return state.session;   /* 더 새로운 세션 조회/전환 잠금이 있다 — 늦은 응답 무시 */
    var nextUid = (next && next.user && next.user.id) ? String(next.user.id) : '';
    if (transitionGate.active) {
      if (readFailed || !sb) {
        /* 네트워크 오류·인증 오류·형식 오류·클라이언트 부재는 게스트 확정이 아니다 — 잠금 유지(fail-closed) */
        state.session = null; state.accountUid = null; setStorageBadge('checking');
        return null;
      }
      if (seq <= transitionGate.intentSeq) {
        /* 전환 의도 세대 이전에 시작된 조회 — 낡은 응답으로 잠금을 풀지 않는다 */
        state.session = null; state.accountUid = null; setStorageBadge('checking');
        return null;
      }
      var expected = transitionGate.intentUid;
      var confirmedId = confirmedNone ? '' : nextUid;
      var authIntent = (transitionGate.reason === 'login' || transitionGate.reason === 'switch' || transitionGate.reason === 'logout');
      if (expected) {
        /* 기대 UID 가 있는 전환(login/switch·데이터 키 storage) — 모든 reason 에서 일치하는 확정 세션만 허용 */
        if (!nextUid || nextUid !== expected) {
          state.session = null; state.accountUid = null; setStorageBadge('checking');
          return null;
        }
      } else if (transitionGate.intentGuest) {
        /* 명시적 게스트 기대 — 명시적 session:null 일 때만 */
        if (!confirmedNone) {
          state.session = null; state.accountUid = null; setStorageBadge('checking');
          return null;
        }
      } else if (transitionGate.reason === 'logout') {
        /* 로그아웃 확인 — 명시적 session:null 만. 이전 UID 미상이거나 같은 계정 세션이 남아 있으면 유지(fail-closed).
           이전 UID 가 확인돼 있고 다른 계정 세션이 확인된 경우만 새 계정으로 넘어간다. */
        if (!confirmedNone) {
          var otherConfirmed = !!(transitionGate.fromUid && nextUid && nextUid !== transitionGate.fromUid);
          if (!otherConfirmed) {
            state.session = null; state.accountUid = null; setStorageBadge('checking');
            return null;
          }
        }
      } else if (transitionGate.reason === 'login' || transitionGate.reason === 'switch') {
        /* 기대 UID 없는 로그인/전환은 확정하지 않는다(fail-closed) */
        state.session = null; state.accountUid = null; setStorageBadge('checking');
        return null;
      } else {
        /* storage·reset 등 기대 UID 없는 전환 — 이전 소유자가 확인돼 있고,
           확정 상태가 이전 소유자와 달라야 해제한다(이전 계정 A 가 그대로 남아 있으면 잠금 유지). */
        if (!transitionGate.fromKnown || confirmedId === transitionGate.fromUid) {
          state.session = null; state.accountUid = null; setStorageBadge('checking');
          return null;
        }
      }
      /* storage(비로그인/전환 reason) — 이전 소유자와 같은 확정 상태는 같은 소유자 데이터 키 재동기화(intentSame)가 아닌 한 해제 금지 */
      if (!authIntent && !transitionGate.intentSame && transitionGate.fromKnown && confirmedId === transitionGate.fromUid) {
        state.session = null; state.accountUid = null; setStorageBadge('checking');
        return null;
      }
    } else if (readFailed) {
      /* 잠금 없음 + 세션 확인 실패 — 이전에 계정을 보여주고 있었다면 계속 보여주지 않는다(fail-closed) */
      state.authError = true;
      if (state.accountUid !== null && state.accountUid !== undefined) {
        resetAccountState('session-error', {});
        state.session = null; state.accountUid = null; setStorageBadge('error');
        if (state.cat) route();
        return null;
      }
      setStorageBadge('error');
      if (state.cat) route();
      return state.session;   /* 게스트 상태 유지(보여줄 계정 데이터 없음) */
    }
    state.authError = false;
    var uid = nextUid;
    var prev = state.accountUid;
    if (prev !== null && prev !== uid) {
      /* 이벤트 없이 계정 주체가 바뀐 경우(예: 다른 탭) — 상태 초기화 후 확인된 세션으로 확정 */
      resetAccountState('session-change', { previousUserId: prev, userId: uid });
      endTransition();
    }
    state.session = next;
    state.accountUid = uid;
    endTransition();
    loadStoreForOwner(uid);
    try { syncSettings(); } catch (e) { }
    state.pendingShown = false;
    if (uid) {
      /* 로컬 캐시는 읽었지만 서버 진도·수료 기록이 확인되기 전에는 현재 최신으로 그리지 않는다(readiness=pending). */
      state.ready = { owner: uid, epoch: state.accountEpoch || 0, progress: 'pending', certs: 'pending' };
      setStorageBadge('checking');
      pullServer();
    } else {
      state.serverReady = null;
      /* 게스트 — 서버 기록이 없는 이 기기(로컬) 저장 범위다. */
      state.ready = { owner: '', epoch: state.accountEpoch || 0, progress: 'local', certs: 'local' };
      setStorageBadge('local');
    }
    if (state.cat) resumeAccountView(prev !== null && prev !== uid);
    return state.session;
  }

  function setStorageBadge(mode) {
    var txt = $('storageText'), dot = $('storageDot'); if (!txt) return;
    if (mode === 'local') { txt.textContent = '진도는 이 브라우저에 저장됩니다 (로그인 없이 이용 가능)'; if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-emerald-400'; }
    else if (mode === 'checking') { txt.textContent = '로그인 확인 중…'; if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-amber-400'; }
    else if (mode === 'error') { txt.textContent = '로그인 확인 실패 — 다시 확인해 주세요'; if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-rose-400'; }
    else if (mode === 'readfail') { txt.textContent = '로그인됨 · 서버 기록을 불러오지 못했습니다 — 다시 확인해 주세요'; if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-rose-400'; }
    else if (mode === 'server') { txt.textContent = '로그인됨 · 진도를 서버에 저장합니다'; if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-sky-400'; }
    else { txt.textContent = '로그인됨 · 서버 테이블 준비 전이라 브라우저에 저장합니다'; if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-amber-400'; }
  }
  /* 소유자·세대가 일치하는 서버 기록 준비 상태인지 — 계정이 바뀌면 즉시 false. */
  function memberOwnerReady() {
    return state.accountUid !== null && state.accountUid !== '' && state.ready.owner === state.accountUid && state.ready.epoch === (state.accountEpoch || 0);
  }
  function hasCachedProgress() {
    var st = state.store || {};
    var cs = st.courses || {};
    for (var cid in cs) {
      if (!Object.prototype.hasOwnProperty.call(cs, cid)) continue;
      var ms = cs[cid] && cs[cid].modules; if (!ms) continue;
      for (var k in ms) {
        if (!Object.prototype.hasOwnProperty.call(ms, k)) continue;
        var m = ms[k];
        if (m && (m.done || m.heard || m.quizPass || m.score != null)) return true;
      }
    }
    return false;
  }
  function hasCachedCerts() { return !!(state.store && state.store.certs && state.store.certs.length); }
  /* 서버 조회가 끝났을 때: 대기 셸을 보여 주던 중이면 현재 라우트를 그대로 다시 타고(해시 보존),
     이미 화면이 있으면 플레이어를 방해하지 않게 그 자리만 다시 그린다. */
  function onReadinessChange() {
    if (transitionGate.active) return;
    if (state.pendingShown) { state.pendingShown = false; if (state.cat) route(); return; }
    if (state.cat) render();
  }
  function pullServer(which) {
    if (!state.sb || !state.session) return;
    if (transitionGate.active) return;
    var uid = currentUid(); if (!uid) return;
    var epoch = state.accountEpoch || 0;
    if (state.ready.owner !== uid || state.ready.epoch !== epoch) {
      state.ready = { owner: uid, epoch: epoch, progress: 'pending', certs: 'pending' };
    }
    var still = function () { return !transitionGate.active && epoch === (state.accountEpoch || 0) && uid === currentUid() && state.storeOwner === uid && state.ready.owner === uid && state.ready.epoch === epoch; };
    var doProgress = which !== 'certs';
    var doCerts = which !== 'progress';
    if (doProgress) {
      state.ready.progress = 'pending';
      state.sb.from('hse_edu_progress').select('user_id,course_id,module_id,quiz_score,completed_at').then(function (r) {
        if (!still()) return;
        if (r && r.error) { state.serverReady = false; setStorageBadge('readfail'); state.ready.progress = 'error'; onReadinessChange(); return; }
        state.serverReady = true; setStorageBadge('server');
        var rows = (r && Array.isArray(r.data)) ? r.data : [];
        var changed = false;
        rows.forEach(function (row) {
          if (!row || !row.user_id || String(row.user_id) !== uid) return;   /* 명시 소유자 일치만 허용(fail-closed) */
          var m = /-m(\d+)$/.exec(row.module_id || ''); if (!m) return;
          var no = parseInt(m[1], 10); if (!no) return;
          var cs = courseStore(row.course_id);
          if (!(cs.modules[no] && cs.modules[no].done)) { cs.modules[no] = { done: true, score: row.quiz_score, at: row.completed_at }; changed = true; }
        });
        if (!still()) return;
        if (changed) saveStore();
        state.ready.progress = 'ok';
        onReadinessChange();
      }).catch(function () { if (still()) { state.serverReady = false; setStorageBadge('readfail'); state.ready.progress = 'error'; onReadinessChange(); } });
    }
    if (doCerts) {
      state.ready.certs = 'pending';
      state.sb.from('hse_edu_certificates').select('user_id,id,course_id,holder_name,cert_no,hours,issued_at,note').then(function (r) {
        if (!still()) return;
        if (!r || r.error || !Array.isArray(r.data)) { state.ready.certs = 'error'; onReadinessChange(); return; }
        var changed = false;
        r.data.forEach(function (row) {
          if (!row || !row.user_id || String(row.user_id) !== uid) return;   /* 명시 소유자 일치만 허용(fail-closed) */
          if (!state.store.certs.some(function (c) { return c.no === row.cert_no; })) {
            state.store.certs.push({ no: row.cert_no, courseId: row.course_id, name: row.holder_name, hours: Number(row.hours), issued: (row.issued_at || '').slice(0, 10).replace(/-/g, '.'), note: row.note || '', at: row.issued_at });
            changed = true;
          }
        });
        if (!still()) return;
        if (changed) saveStore();
        state.ready.certs = 'ok';
        onReadinessChange();
      }).catch(function () { if (still()) { state.ready.certs = 'error'; onReadinessChange(); } });
    }
  }
  function retryProgress() {
    if (transitionGate.active) return;
    if (!memberOwnerReady()) return;
    state.ready.progress = 'pending';
    state.pendingShown = false;
    if (state.cat) route(); else renderDataPending();
    pullServer('progress');
  }
  function retryCerts() {
    if (transitionGate.active) return;
    if (!memberOwnerReady()) return;
    state.ready.certs = 'pending';
    state.pendingShown = false;
    if (state.cat) route();
    pullServer('certs');
  }
  function pushModule(cid, no, score) {
    if (!state.sb || !state.session || state.serverReady === false) return;
    if (transitionGate.active) return;
    var uid = currentUid(); if (!uid) return;
    var epoch = state.accountEpoch || 0;
    var same = function () { return !transitionGate.active && epoch === (state.accountEpoch || 0) && uid === currentUid(); };
    state.sb.from('hse_edu_enrollments').upsert({ user_id: uid, course_id: cid }, { onConflict: 'user_id,course_id' }).then(function () { }).catch(function () { });
    state.sb.from('hse_edu_progress').upsert({ user_id: uid, course_id: cid, module_id: cid + '-m' + pad(no), quiz_score: score }, { onConflict: 'user_id,module_id' }).select('user_id').then(function (r) {
      if (!same()) return;
      if (r && r.error) { state.serverReady = false; setStorageBadge('noserver'); return; }
      if (r && !echoOwnerOk(r.data, uid)) { state.serverReady = false; setStorageBadge('noserver'); }
    }).catch(function () { if (same()) { state.serverReady = false; setStorageBadge('noserver'); } });
  }
  function markEnrollmentComplete(cid) {
    if (!state.sb || !state.session || state.serverReady === false) return;
    if (transitionGate.active) return;
    var uid = currentUid(); if (!uid) return;
    var epoch = state.accountEpoch || 0;
    var same = function () { return !transitionGate.active && epoch === (state.accountEpoch || 0) && uid === currentUid(); };
    state.sb.from('hse_edu_enrollments').upsert({ user_id: uid, course_id: cid, completed_at: new Date().toISOString() }, { onConflict: 'user_id,course_id' }).then(function (r) {
      if (!same()) return;
      if (r && r.error) console.warn('[edu] 수강 완료 기록 실패', r.error.message);
    }).catch(function () { });
  }
  function pushCertificate(rec) {
    if (!state.sb || !state.session || state.serverReady === false) return;
    if (transitionGate.active) return;
    var uid = currentUid(); if (!uid) return;
    var epoch = state.accountEpoch || 0;
    var same = function () { return !transitionGate.active && epoch === (state.accountEpoch || 0) && uid === currentUid(); };
    state.sb.from('hse_edu_certificates').insert({ user_id: uid, course_id: rec.courseId, holder_name: rec.name, cert_no: rec.no, hours: rec.hours, note: rec.note || '' }).select('user_id').then(function (r) {
      if (!same()) return;
      if (r && r.error) { console.warn('[edu] 수료증 서버 저장 실패', r.error.message); return; }
      if (r && !echoOwnerOk(r.data, uid)) { state.serverReady = false; setStorageBadge('noserver'); }
    }).catch(function () { });
  }

  /* ---------------- 데이터 로드 ---------------- */
  function loadCatalog() {
    return fetch(BASE + 'catalog.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (j) {
      state.cat = j;
      if (j.orientation && j.orientation.strict_default) { /* 기본 엄격 */ }
      renderCatalog();
    }).catch(function (e) {
      if ($('courseGrid')) $('courseGrid').innerHTML = '<div class="card p-5 text-[13px] text-rose-600">교육 과정 목록을 불러오지 못했습니다. 새로고침해 주세요.</div>';
    });
  }
  function fetchJson(path) {
    return fetch(path, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  function loadCommon() {
    if (state.common) return Promise.resolve(state.common);
    return fetchJson(BASE + 'common.json').then(function (j) { state.common = j.courses; return state.common; });
  }
  function loadCourseBody(c) {
    return fetchJson(c.file).then(function (j) {
      if (c.cat === 'common') return j.courses ? j.courses[c.key] : j;
      return j;
    });
  }

  /* ---------------- 확인 퀴즈 기준 계산 ----------------
     문항 수와 합격 기준을 데이터(board.quiz · board.pass_rule)에서 직접 계산한다.
     과정 개요·퀴즈 슬라이드·PPT 표지·PPT 퀴즈 칸이 같은 숫자를 쓰게 하기 위한 단일 계산기다. */
  function quizMetaOfBoard(b) {
    b = b || {};
    var n = (b.quiz || []).length;
    var rule = String(b.pass_rule || '');
    var need = Math.max(1, Math.ceil(n * 0.75));
    var m = /(\d+)\s*문항\s*중\s*(\d+)\s*문항/.exec(rule);
    if (m && n) need = Math.min(n, Math.max(1, Number(m[2])));
    return { n: n, need: need, text: (n ? n + '문항 중 ' + need + '문항 이상 정답' : rule) };
  }
  function quizMetaFromModules(mods) {
    mods = mods || [];
    for (var i = 0; i < mods.length; i++) {
      var ss = (mods[i] && mods[i].slides) || [];
      for (var j = 0; j < ss.length; j++) if (ss[j].kind === 'quiz') return quizMetaOfBoard(ss[j].board);
    }
    return null;
  }
  function courseQuizMeta(c) {
    if (!c) return null;
    if (state.body && state.bodyId === c.id) {
      var m0 = quizMetaFromModules(state.body.modules);
      if (m0) return m0;
    }
    return quizMetaFromModules(c.modules);
  }

  /* ---------------- 화면 ---------------- */
  function show(id) {
    ['viewCatalog', 'viewCourse', 'viewCert'].forEach(function (v) { var el = $(v); if (el) el.classList.toggle('hidden', v !== id); });
    $('viewPlayer').classList.add('hidden');
    document.body.classList.remove('no-scroll');
    window.scrollTo(0, 0);
  }
  function showPlayer() {
    ['viewCatalog', 'viewCourse', 'viewCert'].forEach(function (v) { var el = $(v); if (el) el.classList.add('hidden'); });
    $('viewPlayer').classList.remove('hidden');
    document.body.classList.add('no-scroll');
  }
  function setHash(h) { if (location.hash !== h) { try { history.replaceState(null, '', h); } catch (e) { location.hash = h; } } }
  function render() {
    if (transitionGate.active) return;               /* 계정 전환 잠금 중에는 그리지 않는다 */
    if (!$('viewPlayer') || !$('viewPlayer').classList.contains('hidden')) return;
    if (state.course) renderCourse(state.course.id, true);
    else renderCatalog();
  }

  /* ---------------- 카탈로그 ---------------- */
  var filter = { q: '', group: 'legal', cat: 'all', track: 'all' };

  function countBy(list) { return list.length; }
  function groupTabs() {
    var tabs = [{ id: 'legal', label: '법정안전보건교육', sub: '채용 시·단기간·정기·특별교육' },
                { id: 'pro', label: '전문화교육', sub: '실무 심화 · 위험성평가 · 자격증(산업안전지도사)' }];
    return tabs.map(function (t) {
      var on = filter.group === t.id;
      return '<button onclick="EDU.setGroup(\'' + t.id + '\')" class="gtab' + (on ? ' on' : '') + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
        '<span class="gtab-t">' + esc(t.label) + '</span><span class="gtab-s">' + esc(t.sub) + '</span></button>';
    }).join('');
  }
  function chipRow() {
    var cats = [];
    if (filter.group === 'legal') {
      cats = [{ id: 'all', label: '전체' }, { id: 'apply', label: '채용 시·단기간' },
              { id: 'regular', label: '정기안전보건교육' }, { id: 'special', label: '특별교육 39종' }];
      var n = function (id) {
        if (id === 'all') return (state.cat.extras || []).length + regularCourses().length + (state.cat.courses || []).length;
        if (id === 'apply') return (state.cat.extras || []).length;
        if (id === 'regular') return regularCourses().length;
        return (state.cat.courses || []).length;
      };
      return cats.map(function (c) {
        var on = filter.cat === c.id;
        return '<button onclick="EDU.setCat(\'' + c.id + '\')" class="chip ' + (on ? 'bg-navy-900 text-white border border-navy-900' : 'bg-white text-slate-600 border border-slate-300 hover:border-amber-400') + ' px-2.5 py-1.5">' + esc(c.label + (c.id === 'all' ? '' : ' ' + n(c.id))) + '</button>';
      }).join('') + (filter.cat === 'special' ? '<span class="w-px h-5 bg-slate-200 mx-1"></span>' + jobChips() : '');
    }
    var tracks = [{ id: 'all', label: '전체' }].concat(((state.cat.pro && state.cat.pro.tracks) || []).map(function (t) { return { id: t.id, label: t.label }; }));
    return tracks.map(function (t) {
      var on = filter.track === t.id;
      var n = t.id === 'all' ? proCourses().length : proCourses().filter(function (c) { return c.track === t.id; }).length;
      return '<button onclick="EDU.setTrack(\'' + t.id + '\')" class="chip ' + (on ? 'bg-navy-900 text-white border border-navy-900' : 'bg-white text-slate-600 border border-slate-300 hover:border-amber-400') + ' px-2.5 py-1.5">' + esc(t.label + (t.id === 'all' ? '' : ' ' + n)) + '</button>';
    }).join('');
  }
  function jobChips() {
    var cats = [{ id: 'all', label: '작업 분류 전체' }].concat((state.cat.categories || []).map(function (c) { return { id: c.id, label: c.label }; }));
    return cats.map(function (c) {
      var on = filter.special === c.id;
      var n = c.id === 'all' ? (state.cat.courses || []).length : (state.cat.courses || []).filter(function (x) { return x.cat === c.id; }).length;
      return '<button onclick="EDU.setSpecial(\'' + c.id + '\')" class="chip ' + (on ? 'bg-amber-100 text-amber-900 border border-amber-400' : 'bg-white text-slate-500 border border-slate-200') + ' px-2 py-1 text-[11px]">' + esc(c.label + ' ' + n) + '</button>';
    }).join('');
  }
  function match(c) {
    if (filter.group === 'pro') {
      if (!isPro(c)) return false;
      if (filter.track !== 'all' && c.track !== filter.track) return false;
    } else {
      if (isPro(c)) return false;
      if (filter.cat === 'apply') { if ((state.cat.extras || []).indexOf(c) < 0) return false; }
      else if (filter.cat === 'regular') { if (!isRegular(c)) return false; }
      else if (filter.cat === 'special') { if (!_isSpecial(c)) return false; if (filter.special !== 'all' && c.cat !== filter.special) return false; }
      else if (isRegular(c) || _isSpecial(c) || (state.cat.extras || []).indexOf(c) >= 0) { /* 전체 */ }
      else return false;
    }
    if (!filter.q) return true;
    var q = filter.q.toLowerCase().replace(/\s+/g, '');
    var blob = (c.title + ' ' + c.short + ' ' + (c.keywords || []).join(' ') + ' ' + (c.audience || '') + ' ' + (c.summary || '')).toLowerCase().replace(/\s+/g, '');
    return blob.indexOf(q) >= 0;
  }
  function trackLabel(c) {
    if (isPro(c)) {
      var ts = ((state.cat.pro && state.cat.pro.tracks) || []);
      for (var i = 0; i < ts.length; i++) if (ts[i].id === c.track) return ts[i].label;
      return '전문교육';
    }
    return '정기교육';
  }
  function card(c, compact) {
    var pct = coursePercent(c), done = courseDoneCount(c), total = courseTotal(c), complete = isCourseComplete(c);
    var started = done > 0;
    var label = complete ? '복습하기' : (started ? '이어서 학습' : '교육 시작');
    var img = assetUrl(c.image || 'assets/edu/ppe.webp');
    var badge = _isSpecial(c) ? ('별표 5 제' + c.no + '호')
      : isPro(c) ? ('전문 ' + (c.lessons || (c.modules || []).length) + '교시')
        : (c.tracks && c.tracks.length ? '매반기 6·12시간' : (c.hours + '시간'));
    var cap = _isSpecial(c) ? '특별교육 16시간 과정'
      : isPro(c) ? (trackLabel(c) + ' · ' + c.hours + '시간')
        : (isRegular(c) ? ('정기교육 ' + c.hours + '시간') : (c.hours + '시간 과정'));
    return '<div class="card overflow-hidden flex flex-col lift">' +
      (compact ? '' : '<div class="img-wrap"><img src="' + esc(img) + '" alt="' + esc(c.short || c.title) + ' 현장 이미지" loading="lazy" decoding="async" width="800" height="450"><span class="img-cap">' + esc(cap) + '</span></div>') +
      '<div class="p-3.5 flex flex-col flex-1">' +
        '<div class="flex items-center gap-1.5 flex-wrap mb-1">' +
          '<span class="chip ' + (isPro(c) ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-100 text-amber-800 border-amber-200') + '">' + esc(isPro(c) ? (c.track === 'cert' ? '자격증 준비' : '실무 심화') : isRegular(c) ? '정기교육' : shortCat(c.cat)) + '</span>' +
          '<span class="chip bg-slate-100 text-slate-500 border border-slate-200">' + esc(badge) + '</span>' +
          (complete ? '<span class="chip bg-emerald-100 text-emerald-700 border border-emerald-200">이수 완료</span>' : '') +
        '</div>' +
        '<h3 class="text-[14px] font-extrabold text-navy-900 leading-snug">' + esc(c.title) + '</h3>' +
        (compact ? '' : '<p class="text-[11.5px] text-slate-500 mt-1 leading-snug line-clamp-3">' + esc(c.audience || c.summary || '') + '</p>') +
        '<div class="mt-auto pt-2.5">' +
          '<div class="flex items-center justify-between text-[10.5px] font-bold text-slate-500 mb-1"><span>' + done + ' / ' + total + '교시</span><span class="mono">' + pct + '%</span></div>' +
          '<div class="prog"><span style="width:' + pct + '%"></span></div>' +
          '<button onclick="EDU.openCourse(\'' + c.id + '\')" class="mt-2.5 w-full btn ' + (complete ? 'btn-line' : 'btn-dark') + '">' + label + ' →</button>' +
        '</div>' +
      '</div></div>';
  }
  function shortCat(id) {
    var cats = (state.cat && state.cat.categories) || []; for (var i = 0; i < cats.length; i++) if (cats[i].id === id) return cats[i].label;
    return id === 'common' ? '공통' : id;
  }
  function sectionHead(title, desc, tone) {
    return '<div class="sm:col-span-2 lg:col-span-3 mt-2"><h2 class="text-[13px] font-black text-navy-900 flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full ' + (tone || 'bg-amber-500') + '"></span>' + esc(title) + '</h2>' +
      (desc ? '<p class="text-[11.5px] text-slate-500 mt-0.5 ml-3">' + esc(desc) + '</p>' : '') + '</div>';
  }
  /* 전문화교육 맨 앞 — 위험성평가 아카데미(4과정 20모듈)로 이어지는 진입 카드.
     2026-12-16 요청: 포털의 독립 메뉴를 걷어 내고 이 안으로 옮겼다. 위험성평가는 여전히
     risk.html(아카데미)이 그리므로, 카드는 링크 하나로 두고 준비 중 게이트(js/coming-soon.js)가
     평소처럼 <a href="risk.html"> 를 잡게 한다. */
  function riskAcademyBand() {
    return '<div class="sm:col-span-2 lg:col-span-3 mt-1">'
      + '<a class="risk-band" href="risk.html" data-risk-academy="1" aria-label="위험성평가 아카데미 열기 — 4과정 20모듈">'
      + '<span class="risk-band-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 4v6c0 4.4-3.4 7.6-8 8-4.6-.4-8-3.6-8-8V7l8-4z"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/></svg></span>'
      + '<span class="risk-band-body">'
      + '<span class="risk-band-kicker">전문화교육 · 위험성평가</span>'
      + '<b>위험성평가 실무 <span class="risk-band-n">4과정 · 20모듈</span></b>'
      + '<span class="risk-band-sub">A 기초·법적 제도 → B 실무기법 → C 전문분야 → D 종합 실습 (22시간 30분). 아카데미에서 이어서 학습합니다.</span>'
      + '</span>'
      + '<span class="risk-band-go">아카데미 열기<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></span>'
      + '</a></div>';
  }
  function renderCatalog() {
    if (!state.cat) return;
    if ($('groupTabs')) $('groupTabs').innerHTML = groupTabs();
    if ($('catChips')) $('catChips').innerHTML = chipRow();
    var html = '';
    var shown = 0;
    if (filter.group === 'pro') {
      var proList = proCourses().filter(match);
      shown = proList.length;
      /* 검색어가 없고 트랙이 전체·실무 심화일 때만 맨 앞에 둔다(검색 결과를 가리지 않게) */
      if (!filter.q && (filter.track === 'all' || filter.track === 'practice')) html += riskAcademyBand();
      var groups = [{ id: 'practice', title: '실무 심화과정', desc: '위험성평가 · LOTO · PSM · 화학물질 — 4교시 × 15슬라이드' },
                    { id: 'cert', title: '자격증 준비 — 산업안전지도사 (1·2·3차)', desc: '법령 5 · 산업안전일반 4 · 기업진단·지도 3 · 화공안전 6 · 면접 2 = 20교시' }];
      groups.forEach(function (g) {
        if (filter.track !== 'all' && filter.track !== g.id) return;
        var sub = proList.filter(function (c) { return c.track === g.id; });
        if (!sub.length) return;
        html += sectionHead(g.title, g.desc, g.id === 'cert' ? 'bg-emerald-500' : 'bg-sky-500');
        html += sub.map(function (c) { return card(c); }).join('');
      });
      if (!shown) html = '<div class="card p-6 text-center text-[13px] text-slate-500 sm:col-span-2 lg:col-span-3">검색 결과가 없습니다. 다른 키워드로 찾아보세요.</div>';
    } else {
      var extras = (state.cat.extras || []).filter(match);
      var regs = regularCourses().filter(match);
      var specials = (state.cat.courses || []).filter(match);
      shown = extras.length + regs.length + specials.length;
      if (extras.length) {
        html += sectionHead('채용 시 · 단기간 교육', '산업안전보건법 제29조 · 시행규칙 별표 4·5', 'bg-emerald-500');
        html += extras.map(function (c) { return card(c); }).join('');
      }
      if (regs.length) {
        html += sectionHead('정기안전보건교육', '사무직·판매직 매반기 6시간 / 그 외 매반기 12시간 / 관리감독자 연 16시간', 'bg-sky-500');
        html += regs.map(function (c) { return card(c); }).join('');
      }
      if (specials.length) {
        html += sectionHead('특별교육 39개 작업 과정', '별표 5 제1호라목 — 공통 8 + 작업별 8 = 16교시', 'bg-amber-500');
        html += specials.map(function (c) { return card(c); }).join('');
      }
      if (!shown) html = '<div class="card p-6 text-center text-[13px] text-slate-500 sm:col-span-2 lg:col-span-3">검색 결과가 없습니다. 다른 키워드로 찾아보세요.</div>';
    }
    if ($('resultCount')) $('resultCount').textContent = shown;
    var pinned = allCourses().filter(function (c) { var d = courseDoneCount(c); return d > 0 && !isCourseComplete(c); });
    var pinWrap = $('pinnedWrap');
    var staleProg = memberOwnerReady() && state.ready.progress === 'error';
    /* stale 캐시일 때는 캐시 기준 '내 수강 중인 과정' 카드를 현재 최신처럼 따로 띄우지 않는다(아래 courseGrid 의 이전 기록 라벨로만 표시). */
    if (pinned.length && !staleProg) { pinWrap.classList.remove('hidden'); $('pinnedGrid').innerHTML = pinned.slice(0, 3).map(function (c) { return card(c, true); }).join(''); }
    else { pinWrap.classList.add('hidden'); $('pinnedGrid').innerHTML = ''; }
    $('courseGrid').innerHTML = staleProg ? staleNoticeHtml('학습 진도를', 'EDU.retryProgress()') + html : html;
    $('courseGrid').setAttribute('data-data-state', staleProg ? 'stale' : 'ok'); $('courseGrid').setAttribute('aria-busy', 'false');
    show('viewCatalog');
  }
  /* 서버 기록을 확인하지 못했지만 이 기기에 같은 계정의 이전 캐시가 있을 때 — 현재 최신으로 단정하지 않고 '이전 기록'이라고 표시한다. */
  function staleNoticeHtml(whatPhrase, retry) {
    return '<div class="card p-4 mb-3 text-[12.5px] text-amber-900 bg-amber-50 border border-amber-300 sm:col-span-2 lg:col-span-3" role="alert" data-stale-cache="1">'
      + '<b>이 기기에 저장된 이전 기록입니다.</b> ' + esc(whatPhrase) + ' 서버에서 확인하지 못했습니다. 최신 기록이 아닐 수 있습니다. '
      + '<button type="button" class="underline font-bold" onclick="' + esc(retry) + '">다시 확인</button></div>';
  }
  function setGroup(g) { filter.group = g; filter.cat = 'all'; filter.track = 'all'; renderCatalog(); }
  function setCat(c) { filter.cat = c; if (c !== 'special') filter.special = 'all'; renderCatalog(); }
  function setTrack(t) { filter.track = t; renderCatalog(); }
  function setSpecial(s) { filter.special = s; renderCatalog(); }

  /* ---------------- 과정 안내 ---------------- */
  function renderCourse(id, keepView) {
    var c = findCourse(id); if (!c) { goCatalog(); return; }
    state.course = c;
    var total = courseTotal(c), done = courseDoneCount(c), pct = coursePercent(c), complete = isCourseComplete(c);
    var tr = trackOf(c);
    var trackHours = tr ? tr.hours : c.hours;
    var qm = courseQuizMeta(c);
    if (!qm && c.file) {
      loadCourseBody(c).then(function (b) {
        if (transitionGate.active) return;
        if (!state.course || state.course.id !== c.id) return;
        var m = quizMetaFromModules(b && b.modules);
        var el = $('orientQuizRule');
        if (m && el) el.textContent = '교시당 ' + m.text;
      }).catch(function () { });
    }
    var headBadge = isPro(c) ? (c.track === 'cert' ? '자격증 준비 · 산업안전지도사' : '실무 심화과정')
      : isRegular(c) ? '법정 정기안전보건교육' : shortCat(c.cat);
    var trackPick = (c.tracks && c.tracks.length)
      ? '<div class="mt-3 rounded-xl bg-white/5 border border-white/15 p-2.5"><p class="text-[10.5px] font-black text-slate-300 mb-1.5">이수 트랙 선택 — 법정 시간 기준</p><div class="flex flex-wrap gap-1.5">' +
        c.tracks.map(function (t) {
          var on = tr && tr.id === t.id;
          return '<button onclick="EDU.setCourseTrack(\'' + esc(c.id) + '\',\'' + esc(t.id) + '\')" class="chip ' + (on ? 'bg-amber-500 text-navy-900 border-amber-400 font-black' : 'bg-white/10 text-slate-200 border-white/20') + ' px-2.5 py-1.5">' + esc(t.label) + '</button>';
        }).join('') + '</div></div>'
      : '';
    var staleHead = (memberOwnerReady() && state.ready.progress === 'error') ? staleNoticeHtml('학습 진도를', 'EDU.retryProgress()') : '';
    $('courseHead').innerHTML = staleHead +
      '<div class="rounded-2xl bg-navy-900 text-white border border-slate-800 overflow-hidden">' +
        '<div class="p-5 sm:p-6">' +
          '<div class="flex flex-wrap gap-2 mb-2">' +
            '<span class="chip bg-amber-500/20 text-amber-300 border border-amber-500/30">' + esc(headBadge) + '</span>' +
            (_isSpecial(c) ? '<span class="chip bg-slate-700/50 text-slate-200 border border-slate-600">별표 5 제1호라목 제' + c.no + '호</span>' : '') +
            '<span class="chip bg-slate-700/50 text-slate-200 border border-slate-600">' + total + '교시 · ' + trackHours + '시간</span>' +
            (complete ? '<span class="chip bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">이수 완료</span>' : '') +
          '</div>' +
          '<h1 class="text-xl sm:text-2xl font-bold tracking-tight">' + esc(c.title) + '</h1>' +
          '<p class="mt-1.5 text-[12.5px] text-slate-300">' + esc(c.audience || '') + '</p>' +
          (c.summary ? '<p class="mt-2 text-[12px] text-slate-400">' + esc(c.summary) + '</p>' : '') +
          '<div class="mt-4 flex items-center gap-3"><div class="prog flex-1" style="background:#1E293B"><span style="width:' + pct + '%"></span></div><span class="text-[11.5px] font-bold text-slate-300 mono">' + done + '/' + total + '</span></div>' +
          trackPick +
          '<div class="mt-3 flex flex-wrap items-center gap-2">' +
            '<button onclick="EDU.pptxAll()" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold text-[11.5px]">📊 전체 교안 PPT (.pptx)</button>' +
            (c.video_count ? '<button onclick="EDU.openVideos(\'' + esc(c.id) + '\')" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-bold text-[11.5px]">🎬 공단 공식 영상 ' + (c.video_count || 0) + '편</button>' : '') +
            '<span class="text-[10.5px] text-slate-400">교시당 15슬라이드 · 발표자 노트에 강사 해설 포함</span>' +
          '</div>' +
        '</div></div>';

    var ori = (state.cat && state.cat.orientation) || {};
    $('orientBox').innerHTML =
      '<div class="card p-4 sm:p-5">' +
        '<div class="flex items-center gap-2 mb-3"><span class="w-8 h-8 rounded-lg bg-navy-900 text-amber-300 flex items-center justify-center text-[13px] font-black">i</span><h2 class="text-[15px] font-black text-navy-900">교육 오리엔테이션</h2></div>' +
        '<div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">' +
          '<div class="rounded-xl bg-slate-50 border border-slate-200 p-3"><p class="text-[10.5px] font-black text-slate-500">' + (isPro(c) ? '과정 시간' : '법정 교육시간') + '</p><p class="text-[13px] font-extrabold text-navy-900 mt-0.5">' + (trackHours) + '시간</p><p class="text-[10.5px] text-slate-500 mt-1">' + esc(c.legal_short || '') + '</p></div>' +
          '<div class="rounded-xl bg-slate-50 border border-slate-200 p-3"><p class="text-[10.5px] font-black text-slate-500">수료 기준</p><p class="text-[12.5px] font-extrabold text-navy-900 mt-0.5">' + (c.tracks && c.tracks.length ? '선택한 트랙 교시 이수' : '전 교시 이수') + ' + 퀴즈 합격</p><p class="text-[10.5px] text-slate-500 mt-1" id="orientQuizRule">' + esc(qm ? ('교시당 ' + qm.text) : '교시 확인 퀴즈 · 기준은 교시 슬라이드에 표시') + '</p></div>' +
          '<div class="rounded-xl bg-slate-50 border border-slate-200 p-3"><p class="text-[10.5px] font-black text-slate-500">평가·이수</p><p class="text-[12.5px] font-extrabold text-navy-900 mt-0.5">슬라이드 학습 후 확인 퀴즈</p><p class="text-[10.5px] text-slate-500 mt-1">진도 자동 저장</p></div>' +
        '</div>' +
        '<p class="mt-3 text-[11.5px] text-slate-500 leading-relaxed">' + esc(ori.notice || 'K HSE insight HUB 자체 온라인 안전보건교육입니다.') + '</p>' +
        (_isSpecial(c) ? '<p class="mt-1.5 text-[11.5px] ' + (isCommonCredited() ? 'text-emerald-700 font-bold' : 'text-slate-600') + '">' + (isCommonCredited() ? '✓ 공통 8교시가 이미 인정되어 제9교시(작업별 전문)부터 학습하면 16시간 수료증이 발급됩니다.' : '공통 8교시(채용 시 교육 내용)를 먼저 이수하면 이후 다른 특별교육에서 공통 8교시가 자동 인정됩니다.') + '</p>' : '') +
      '</div>';

    $('courseProgressText').textContent = done + ' / ' + total + (complete ? ' (이수)' : '');
    $('courseProgressBar').style.width = pct + '%';
    var btn = $('btnCert'); btn.disabled = !complete;
    btn.className = 'btn ' + (complete ? 'btn-amber' : 'btn-line');

    if ($('moduleListTitle')) $('moduleListTitle').textContent = '교육 과정 (' + total + '교시)';
    $('moduleList').innerHTML = curriculumHtml(c);
    if ($('viewPlayer').classList.contains('hidden')) show('viewCourse');
  }

  function curriculumHtml(c) {
    var rows = [];
    if (_isSpecial(c)) {
      var credited = isCommonCredited();
      rows.push('<div class="flex items-center justify-between gap-2 px-1"><p class="text-[11px] font-black text-slate-500">공통 8교시 · 채용 시 교육 내용(별표 5 다목)</p>' + (credited ? '<span class="chip bg-emerald-100 text-emerald-700 border border-emerald-200">자동 인정</span>' : '<span class="chip bg-amber-100 text-amber-800 border border-amber-200">먼저 이수 필요</span>') + '</div>');
      var hire = findCourse('hire8');
      var hmods = (hire && hire.modules) || [];
      for (var i = 0; i < 8; i++) {
        var hm = hmods[i] || { no: i + 1, title: '공통 교시 ' + (i + 1) };
        var hdone = credited || isDone('hire8', i + 1);
        rows.push(rowHtml(1, i + 1, '제' + (i + 1) + '교시', hm.title, hdone, credited ? '인정' : (hdone ? '완료' : '학습'), 'hire8', credited));
      }
      for (var j = 0; j < 8; j++) {
        var jm = (c.modules || [])[j] || { no: j + 1, title: '' };
        rows.push(rowHtml(2, 9 + j, '제' + (9 + j) + '교시', jm.title, isDone(c.id, j + 1), isDone(c.id, j + 1) ? '복습' : '학습', c.id, false));
      }
    } else {
      (c.modules || []).forEach(function (m, idx) {
        rows.push(rowHtml(1, idx + 1, '제' + (idx + 1) + '교시', m.title, isDone(c.id, m.no), isDone(c.id, m.no) ? '복습' : '학습', c.id, false));
      });
    }
    return rows.join('');
  }
  function rowHtml(group, seq, label, title, done, action, cid, credited) {
    var locked = !done && !isSeqUnlocked(state.course, seq - 1);
    var cls = done ? 'bg-emerald-50/40 border-emerald-200' : (locked ? 'opacity-70' : '');
    var icon = done ? '✓' : (locked ? '🔒' : '▶');
    var right = credited ? '<span class="chip bg-emerald-100 text-emerald-700 border border-emerald-200">자동 인정</span>'
      : locked ? '<span class="chip bg-slate-100 text-slate-500 border border-slate-200">🔒 이전 교시 완료 필요</span>'
        : '<button onclick="EDU.openSeq(' + seq + ')" class="shrink-0 px-3 py-2 rounded-lg ' + (done ? 'bg-white border border-slate-300 text-slate-600' : 'bg-navy-900 text-white') + ' font-bold text-[11.5px]">' + action + '</button>';
    return '<div class="module-row card p-3 flex items-center gap-3 ' + cls + '">' +
      '<div class="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 font-extrabold text-[12px] ' + (done ? 'bg-emerald-500 text-white' : (locked ? 'bg-slate-200 text-slate-500' : 'bg-slate-100 text-slate-500 border border-slate-200')) + '">' + icon + '</div>' +
      '<div class="min-w-0 flex-1"><div class="flex items-center gap-1.5 flex-wrap"><span class="text-[10.5px] font-black text-amber-700">' + label + '</span>' + (done ? '<span class="chip bg-emerald-100 text-emerald-700 border border-emerald-200">완료</span>' : '') + '</div>' +
      '<p class="text-[13px] font-bold text-navy-900 truncate">' + esc(String(title).replace(/^제\d+교시 · /, '')) + '</p></div>' + right + '</div>';
  }
  function isSeqUnlocked(c, zeroIndex) {
    // zeroIndex: 0-based sequence position; unlocked if all prior done/credited
    if (!c) return false;
    if (!_isSpecial(c)) return zeroIndex === 0 || isDone(c.id, (c.modules[zeroIndex - 1] || {}).no || zeroIndex);
    if (zeroIndex < 8) {
      if (isCommonCredited()) return true;
      return zeroIndex === 0 || isDone('hire8', zeroIndex);
    }
    var jobIdx = zeroIndex - 8;
    if (jobIdx === 0) return isCommonCredited() || commonDoneCount() >= 8;
    return isDone(c.id, jobIdx);
  }

  /* ---------------- 플레이어 ---------------- */
  function openCourse(id) {
    closeVideos();
    var c = findCourse(id); if (!c) return;
    state.course = c; state.seq = 0; state.body = null; state.bodyId = null; state.slide = 0;
    setHash('#/course/' + id); renderCourse(id);
  }
  function openSeq(seq) {
    closeVideos();
    var c = state.course; if (!c) return;
    if (!isSeqUnlocked(c, seq - 1)) { toast('이전 교시를 먼저 완료해야 합니다.', 'warn'); return; }
    /* A안(포털 라이트) 플레이어 — 채용 시 교육 제1교시만 이 플레이어로 연다.
       다른 교시·과정은 아래 기존 플레이어를 그대로 쓴다(사용자 승인 전 확대 금지). */
    if (c.id === 'hire8' && seq === 1 && window.EDU_PLANA) {
      window.EDU_PLANA.open({ autoplay: true });
      setHash('#/learn/' + c.id + '/' + seq);
      return;
    }
    unlockIosAudio();              /* 클릭 제스처 안에서 iOS 오디오 잠금 해제 */
    state.tts.auto = true;         /* 교시 시작 → 1번 슬라이드 음성 자동 재생 */
    state.seq = seq; state.slide = 0;
    loadPlayerData(c).then(function () {
      if (transitionGate.active) return;                 /* 계정 전환 잠금 중에는 열지 않는다 */
      setupGate(); renderSlide(); showPlayer();
      if (state.gate && state.gate.review) toast('이미 이수한 교시입니다. 복습으로 열어 체류 시간 없이 자유롭게 볼 수 있어요.', 'ok');
      setHash('#/learn/' + c.id + '/' + seq);
    }).catch(function () { toast('과정 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.', 'err'); });
  }
  function loadPlayerData(c) {
    if (c.cat === 'common') {
      if (state.body && state.bodyId === c.id) return Promise.resolve();
      return loadCommon().then(function (cm) {
        state.body = cm[c.key] || (c.key === 'hire8' ? cm.hire8 : cm.special2);
        state.bodyId = c.id;
      });
    }
    if (state.body && state.bodyId === c.id) return Promise.resolve();
    return Promise.all([loadCourseBody(c), loadCommon()]).then(function (r) {
      state.body = r[0]; state.bodyId = c.id;
    });
  }
  function seqModule() {
    var c = state.course, s = state.seq;
    if (!c || !state.body) return null;
    if (c.cat === 'common' || isPro(c) || isRegular(c)) return state.body.modules[s - 1];
    if (s <= 8) return (state.common && state.common.hire8 && state.common.hire8.modules[s - 1]) || null;
    return state.body.modules[s - 9];
  }
  function seqCourseId() {
    var c = state.course;
    if (!c) return null;
    if (c.cat === 'common' || isPro(c) || isRegular(c)) return c.id;
    return state.seq <= 8 ? 'hire8' : c.id;
  }
  function seqModuleNo() {
    var c = state.course;
    if (!c) return 0;
    if (c.cat === 'common' || isPro(c) || isRegular(c)) return state.seq;
    return state.seq <= 8 ? state.seq : state.seq - 8;
  }
  function seqIsDone() {
    var c = state.course;
    if (!c) return false;
    if (_isSpecial(c) && state.seq <= 8 && isCommonCredited()) return true;
    return isDone(seqCourseId(), seqModuleNo());
  }
  function setupGate() {
    var m = null;
    try { m = seqModule(); } catch (e) { m = null; }
    var n = (m && m.slides && m.slides.length) ? m.slides.length : 15;
    var per = Math.ceil((state.settings.dwell || 0) / n);
    // 이미 이수한 교시를 복습으로 다시 열면 체류 시간·스크롤 잠금을 면제
    var review = false;
    try { review = !!seqIsDone(); } catch (e) { review = false; }
    var arr = function () { var a = []; for (var i = 0; i < n; i++) a.push(false); return a; };
    state.gate = {
      per: per, start: Date.now(), elapsed: 0, review: review, armed: false,
      scrolled: arr(), visited: arr(), passed: arr(), voiceDone: arr(),
      quizPassed: false, timer: null
    };
    state.quiz = { answers: {}, results: {}, submitted: false };
  }
  function renderSlide() {
    var m = seqModule(); if (!m) { toast('교시 정보를 찾을 수 없습니다.', 'err'); closePlayer(); return; }
    var sl = m.slides[state.slide];
    var c = state.course;
    $('pCourse').textContent = c.title;
    $('pModule').textContent = m.title;
    $('pSeq').textContent = state.seq + ' / ' + courseTotal(c) + '교시';
    var done = courseDoneCount(c), pct = Math.round(done / courseTotal(c) * 100);
    $('pCourseBar').style.width = pct + '%'; $('pCoursePct').textContent = pct + '%';
    $('pSlideNo').textContent = (state.slide + 1) + ' / ' + m.slides.length;
    $('pSlideBar').style.width = Math.round((state.slide + 1) / m.slides.length * 100) + '%';
    $('pDots').innerHTML = m.slides.map(function (s, i) {
      var cls = 'p-seg' + (i === state.slide ? ' on' : (state.gate.visited[i] ? ' done' : ''));
      return '<button class="' + cls + '" onclick="EDU.goSlide(' + i + ')" aria-label="슬라이드 ' + (i + 1) + ' ' + esc(s.title || '') + '" title="' + (i + 1) + '. ' + esc(s.title || '') + '"></button>';
    }).join('');
    var jump = $('pJump');
    if (jump) {
      jump.innerHTML = m.slides.map(function (s, i) { return '<option value="' + i + '"' + (i === state.slide ? ' selected' : '') + '>' + (i + 1) + '. ' + esc(String(s.title || '').slice(0, 26)) + '</option>'; }).join('');
    }
    $('slideInner').innerHTML = slideHtml(sl, m);
    setupReveal(sl);
    syncNarrVisibility();
    capCache = { i: -2, s: -1 };
    paintSeek(0);
    setTimeout(fitSlide, 40);
    $('pBody').scrollTop = 0;
    syncClear();
    syncSetup(sl);
    state.gate.start = Date.now();
    state.gate.visited[state.slide] = true;
    state.gate.scrolled[state.slide] = false;
    bindScroll();
    startTimer();
    updateNav();
    cancelAutoNext();
    stopTts({ keepReveal: true });      /* 슬라이드를 새로 그릴 때는 아직 차례가 아닌 항목을 숨긴 채로 둔다 */
    $('pBody').scrollTop = 0;
    setTimeout(function () {
      var b = $('pBody');
      if (b && (!state.sync || !state.sync.userLock) && b.scrollTop > 0) b.scrollTop = 0;
    }, 160);
    if (state.tts.auto) autoSpeak(); else { revealAll(); warmTts(sl); }
  }
  // 음성을 한 번이라도 쓴 사용자라면, 다음 슬라이드의 첫 청크를 미리 받아 두어
  // 🔊 을 누를 때 기다리지 않고 바로 재생되게 한다(CDN·브라우저 캐시에 남아 즉시 응답).
  function warmTts(sl) {
    if (!state.tts.unlocked) return;
    try {
      var chunks = narrationChunks((sl && sl.narration) || '');
      if (!chunks.length || !window.fetch) return;
      fetch(ttsUrl(chunks[0])).then(function (r) { return r && r.ok ? r.blob() : null; }).catch(function () { });
    } catch (e) { }
  }
  function bindScroll() {
    var body = $('pBody');
    var check = function () {
      var atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 36;
      if (atEnd || body.scrollHeight <= body.clientHeight + 8) { state.gate.scrolled[state.slide] = true; state.gate.armed = true; updateNav(); }
    };
    body.onscroll = check;
    setTimeout(check, 60);
  }
  function startTimer() {
    if (state.gate.timer) clearInterval(state.gate.timer);
    var tick = function () {
      var el = $('pTimer'); if (!el) return;
      var g = state.gate; if (!g) return;
      if (state.settings.mode === 'preview') { el.textContent = '미리보기'; el.className = 'chip bg-sky-50 text-sky-700 border border-sky-200 mono'; }
      else if (g.review) { el.textContent = '복습 중 · 제한 없음'; el.className = 'chip bg-emerald-50 text-emerald-700 border border-emerald-200 mono'; }
      else if (g.passed[state.slide]) { el.textContent = '✓ 통과한 슬라이드'; el.className = 'chip bg-emerald-50 text-emerald-700 border border-emerald-200 mono'; }
      else if (state.settings.gate !== 'timer') {
        if (g.voiceDone && g.voiceDone[state.slide]) { el.textContent = '✓ 해설 완료 · 통과'; el.className = 'chip bg-emerald-50 text-emerald-700 border border-emerald-200 mono'; }
        else if (state.tts.on) { el.textContent = '🎧 해설 듣는 중'; el.className = 'chip bg-sky-50 text-sky-700 border border-sky-200 mono'; }
        else {
          var leftR = Math.max(0, READ_SEC - (Date.now() - g.start) / 1000);
          if (leftR > 0) { el.textContent = '🎧 해설 시작 대기 · ' + Math.ceil(leftR) + '초'; el.className = 'chip bg-amber-50 text-amber-800 border border-amber-200 mono'; }
          else { el.textContent = '✓ 체류 충족'; el.className = 'chip bg-emerald-50 text-emerald-700 border border-emerald-200 mono'; }
        }
      }
      else {
        var left = g.per - (Date.now() - g.start) / 1000;
        if (g.per <= 0) { el.textContent = '시간 제한 없음'; el.className = 'chip bg-slate-100 text-slate-600 border border-slate-200 mono'; }
        else if (left > 0) { el.textContent = '⏱ ' + mmss(left); el.className = 'chip bg-amber-50 text-amber-800 border border-amber-200 mono'; }
        else { el.textContent = '✓ 체류 충족'; el.className = 'chip bg-emerald-50 text-emerald-700 border border-emerald-200 mono'; }
      }
      updateNav();
    };
    tick(); state.gate.timer = setInterval(tick, 500);
  }
  /* 음성이 없거나 끈 상태에서 눈으로만 볼 때의 최소 읽기 시간(초) */
  var READ_SEC = 20;
  function gateOk() {
    var g = state.gate; if (!g) return false;
    if (state.settings.mode === 'preview' || g.review) return true;
    if (g.passed[state.slide]) return true;          // 한 번 통과한 슬라이드는 다시 기다리지 않음
    var voiced = !!(g.voiceDone && g.voiceDone[state.slide]);
    if (!g.armed && !voiced) return false;            // 진입 직후 즉시 통과 금지
    var elapsed = (Date.now() - g.start) / 1000;
    var timeOk;
    if (state.settings.gate === 'timer') {
      timeOk = g.per <= 0 || elapsed >= g.per;        // ⚙️ 설정한 교시 타이머(엄격)
    } else {
      /* 기본: 강사 해설을 끝까지 들으면 통과. 음성이 없으면 읽기 시간(20초) */
      timeOk = voiced || elapsed >= READ_SEC;
    }
    var ok = timeOk && (voiced || g.scrolled[state.slide]);
    if (ok) g.passed[state.slide] = true;
    return ok;
  }
  function updateNav() {
    var m = seqModule(); if (!m) return;
    var last = state.slide === m.slides.length - 1;
    var btn = $('btnNextSlide'), label = $('btnNextLabel');
    $('btnPrevSlide').disabled = state.slide === 0;
    if (!last) { btn.disabled = !gateOk(); label.textContent = '다음'; btn.className = 'btn shrink-0 px-3 ' + (gateOk() ? 'btn-amber' : 'btn-line'); }
    else {
      var passed = state.gate.quizPassed || seqIsDone();
      btn.disabled = !passed;
      label.textContent = passed ? '교시 완료' : '퀴즈 합격 필요';
      btn.className = 'btn shrink-0 px-3 ' + (passed ? 'btn-amber' : 'btn-line');
    }
  }
  function nextSlide() {
    var m = seqModule(); if (!m) return;
    if (state.slide < m.slides.length - 1) { state.slide++; renderSlide(); return; }
    finishModule();
  }
  function prevSlide() { if (state.slide > 0) { state.slide--; renderSlide(); } }
  function goSlide(i) {
    var m = seqModule(); if (!m) return;
    if (i > state.slide && !state.settings.mode.startsWith('preview')) {
      // 앞으로 이동은 현재 슬라이드 게이트 충족 필요
      if (!gateOk()) { toast('이 슬라이드를 끝까지 읽고 최소 체류 시간을 채워야 다음으로 이동할 수 있습니다.', 'warn'); return; }
    }
    state.slide = Math.max(0, Math.min(m.slides.length - 1, i));
    renderSlide();
  }
  function finishModule() {
    var m = seqModule(); if (!m) return;
    var c = state.course, cid = seqCourseId(), no = seqModuleNo();
    if (!(state.gate.quizPassed || seqIsDone())) { toast('확인 퀴즈에 합격해야 교시를 마칠 수 있습니다.', 'warn'); return; }
    if (!seqIsDone()) {
      var score = currentScore();
      markDone(cid, no, score);
      pushModule(cid, no, score);
      if (isCourseComplete(c)) markEnrollmentComplete(c.id);
      toast('제' + state.seq + '교시를 이수했습니다.', 'ok');
    }
    stopTts();
    var total = courseTotal(c);
    if (state.seq < total) {
      var next = state.seq + 1;
      if (!isSeqUnlocked(c, next - 1)) { // 공통 미이수 상태에서 작업 교시로 못 넘어감
        closePlayer(); renderCourse(c.id); return;
      }
      state.seq = next; state.slide = 0;
      if (state.seq <= 8 && c.cat !== 'common' && !isPro(c) && !isRegular(c)) { loadCommon().then(function () { if (transitionGate.active) return; setupGate(); renderSlide(); }); }
      else { setupGate(); renderSlide(); }
      setHash('#/learn/' + c.id + '/' + state.seq);
    } else {
      closePlayer();
      renderCourse(c.id);
      toast(isCourseComplete(c) ? '과정을 모두 이수했습니다. 수료증을 발급할 수 있습니다.' : '마지막 교시를 마쳤습니다.', 'ok');
    }
  }
  function quizSlide() {
    var m = seqModule(); if (!m || !m.slides || !m.slides.length) return null;
    return m.slides[m.slides.length - 1];
  }
  function currentScore() {
    var n = 0, ok = 0; var q = quizSlide().board.quiz;
    q.forEach(function (item, i) { if (state.quiz.answers[i] != null) { n++; if (state.quiz.results[i]) ok++; } });
    return ok;
  }
  function closePlayer() {
    state.tts.auto = false;
    state.tts.script = false;
    state.tts.started = false;
    cancelAutoNext();
    stopTts();
    if (state.gate && state.gate.timer) clearInterval(state.gate.timer);
    $('viewPlayer').classList.add('hidden');
    document.body.classList.remove('no-scroll');
    if (state.course) { setHash('#/course/' + state.course.id); renderCourse(state.course.id); }
    else goCatalog();
  }

  /* ---------------- 음성-화면 싱크 (자막 하이라이트 + 섹션 포커스) ---------------- */
  /* 강사 해설은 문장 청크 단위로 재생된다. 그 청크가 슬라이드의 어느 카드·표·도해를
     설명하는지 단어 겹임으로 짚어(앵커) 순서를 지키며 포커스를 옮기고, 화면 밖이면
     부드럽게 따라간다. 겹임이 약한 슬라이드는 재생 진행률로 고르게 나눈다. */
  var SYNC_STOP = {
    '그리고': 1, '그러면': 1, '그러나': 1, '또한': 1, '때문에': 1, '대한': 1, '대해': 1,
    '에서': 1, '으로': 1, '하고': 1, '하는': 1, '되는': 1, '있습니다': 1, '합니다': 1, '입니다': 1,
    '이것은': 1, '그것은': 1, '여러분': 1, '다음': 1, '먼저': 1, '이번': 1, '오늘': 1,
    '현장': 1, '작업': 1, '확인': 1, '기준': 1, '경우': 1, '정도': 1, '위험': 1, '안전': 1
  };
  function syncTokens(s) {
    var out = {}, m = String(s || '').toLowerCase().match(/[가-힣]{2,}|[a-z]{2,}|\d+(?:\.\d+)?/g) || [];
    m.forEach(function (w) { if (!SYNC_STOP[w]) out[w] = 1; });
    return out;
  }
  function syncOverlap(a, b) {
    var s = 0, k;
    for (k in a) if (b[k]) s += Math.min(6, k.length) / 2;
    return s;
  }
  /* 포커스를 옮길 대상 — 슬라이드 본문의 주요 블록(제목·해설 상자는 제외) */
  function collectSyncTargets() {
    var root = $('slideInner'); if (!root || !root.children) return [];
    var out = [];
    Array.prototype.forEach.call(root.children, function (ch) {
      if (!ch || ch.id === 'narrBox') return;
      if (ch.querySelector && ch.querySelector('.slide-title')) return;   // 제목 헤더
      var marks = [];
      if (ch.hasAttribute && ch.hasAttribute('data-sync')) marks = [ch];
      else if (ch.querySelectorAll) marks = Array.prototype.slice.call(ch.querySelectorAll('[data-sync]'));
      if (marks.length) { marks.forEach(function (m) { out.push(m); }); return; }
      var tag = (ch.tagName || '').toLowerCase();
      if (tag === 'p' || tag === 'h2' || tag === 'h3' || tag === 'h4') return;   // 소제목·설명문
      var txt = (ch.textContent || '').trim();
      var hasVisual = !!(ch.querySelector && ch.querySelector('svg,img'));
      if (txt.length < 12 && !hasVisual) return;
      if (!hasVisual && ch.querySelector && ch.querySelector('.chip') && txt.length < 80) return;  // 칩 한 줄 메타
      out.push(ch);
    });
    return out;
  }
  function buildSyncMap(targets, chunks) {
    var n = chunks.length, T = targets.length, map = [], i, k, t;
    if (!n || !T) return map;
    if (T === 1) { for (i = 0; i < n; i++) map.push(0); return map; }
    var ct = chunks.map(syncTokens);
    var tt = targets.map(function (el) {
      return syncTokens((el.textContent || '') + ' ' + (el.getAttribute && el.getAttribute('aria-label') || ''));
    });
    var sc = ct.map(function (a) { return tt.map(function (b) { return syncOverlap(a, b); }); });
    /* 앵커: 각 섹션이 가장 잘 맞는 청크(청크 순서를 거슬러 가지 않게) */
    var anchors = [], last = 0;
    for (t = 0; t < T; t++) {
      var bi = -1, bs = 0;
      for (i = last; i < n; i++) if (sc[i][t] > bs) { bs = sc[i][t]; bi = i; }
      if (bi >= 0) { anchors.push({ t: t, i: bi }); last = bi; }
    }
    if (anchors.length < 2) {                       // 겹임이 약하면 진행률로 나누기
      for (k = 0; k < n; k++) map.push(Math.min(T - 1, Math.floor(k * T / n)));
      return map;
    }
    var ai = 0;
    /* 앵커 사이에 건너뛴 섞션은 그 사이 청크에 고르게 채워, 0 → 3 처럼 건너뛰지 않게 한다 */
    var full = [anchors[0]];
    for (var a2 = 1; a2 < anchors.length; a2++) {
      var pv = full[full.length - 1], nx = anchors[a2];
      var gapT = nx.t - pv.t, gapI = nx.i - pv.i;
      if (gapT > 1 && gapI > 1) {
        for (var g = 1; g < gapT; g++) full.push({ t: pv.t + g, i: pv.i + Math.round(gapI * g / gapT) });
      }
      full.push(nx);
    }
    /* 첫 앵커보다 앞선 청크는 앞쪽 섞션들로 나누어 배치 */
    if (full[0].i > 0 && full[0].t > 0 && full[0].i >= full[0].t) {
      var lead = [];
      for (var lg = 0; lg < full[0].t; lg++) lead.push({ t: lg, i: Math.round(full[0].i * (lg + 1) / (full[0].t + 1)) });
      full = lead.concat(full);
    }
    for (k = 0; k < n; k++) {
      while (ai + 1 < full.length && full[ai + 1].i <= k) ai++;
      map.push(full[ai].t);
    }
    return map;
  }
  function syncSetup(sl) {
    var chunks = narrationChunks((sl && sl.narration) || '');
    var reveal = state.reveal && state.reveal.units.length ? state.reveal : null;
    /* 순차 등장 계획이 있으면 같은 항목을 포커스 대상으로 쓴다(등장과 강조가 어긋나지 않게) */
    var targets = reveal ? reveal.units.map(function (u) { return u.el; }) : collectSyncTargets();
    var map = reveal ? [] : buildSyncMap(targets, chunks);
    if (reveal) {
      var starts = state.reveal.starts || [];
      for (var i = 0; i < chunks.length; i++) {
        var pos = starts[i] || 0, t = 0;
        for (var k = 0; k < reveal.units.length; k++) if (reveal.units[k].off <= pos + 1) t = k;
        map.push(t);
      }
    }
    state.sync = { targets: targets, chunks: chunks, map: map, active: -1, userLock: false };
    bindScrollIntent();
    paintCaption(-1);
  }
  function prefersReduce() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }
  /* 하단 자막 — 지금 재생 중인 청크(1~2문장)만 보여 주고, 그 안에서도 오디오가 지나간
     문장을 노랗게 짚어 준다. 청크가 곧 오디오 한 개이므로 자막과 음성이 어긋나지 않는다. */
  var capCache = { i: -2, s: -1 };
  function captionChunks() {
    if (state.tts.on && state.tts.queue && state.tts.queue.length) return state.tts.queue;
    return (state.sync && state.sync.chunks) || [];
  }
  function paintCaption(i, frac) {
    var cap = $('pCaption'); if (!cap) return;
    var chunks = captionChunks();
    if (!state.tts.on || !chunks.length || i < 0) {
      cap.classList.add('hidden'); capCache = { i: -2, s: -1 }; return;
    }
    cap.classList.remove('hidden');
    var who = $('pCapWho'); if (who) who.textContent = '🎙️ 강사 해설 · ' + voiceKindLabel(state.tts.voice);
    var cnt = $('pCapCount'); if (cnt) cnt.textContent = (i + 1) + ' / ' + chunks.length;
    var box = $('pCapText'); if (!box) return;
    var cur = String(chunks[i] || '');
    var parts = sentParts(cur).filter(Boolean);
    if (!parts.length) parts = [cur];
    /* 오디오 진행률로 지금 말하는 문장을 고른다 — 청크 안에서도 문장 단위로 넘긴다 */
    var total = 0, lens = parts.map(function (p) { total += p.length; return p.length; });
    var at = Math.max(0, Math.min(total - 1, (frac || 0) * total)), acc = 0, si = 0;
    for (var k = 0; k < lens.length; k++) { acc += lens[k]; si = k; if (at < acc) break; }
    if (capCache.i === i && capCache.s === si) return;
    var prev = si > 0 ? parts[si - 1] : (i > 0 ? String(chunks[i - 1] || '') : '');
    box.innerHTML = (prev ? '<span class="prev">…' + esc(prev.slice(-22)) + '</span> ' : '') +
      '<b>' + esc(parts[si]) + '</b>';
    capCache = { i: i, s: si };
  }
  function paintCaptionProgress(i, frac) { paintCaption(i, frac); }
  function scrollSyncIntoView(el) {
    var body = $('pBody'); if (!body || !el || !el.getBoundingClientRect) return;
    if (state.sync && state.sync.userLock) return;
    var er = el.getBoundingClientRect(), br = body.getBoundingClientRect();
    var topGap = br.top + 12, bottomGap = br.bottom - 12;
    if (er.top >= topGap && er.bottom <= bottomGap) return;    // 이미 화면 안
    /* 화면 중앙으로 끌어오면 위쪽 제목·인용 배너가 밀려 잘린다. 필요한 만큼만 움직인다. */
    var delta = er.top < topGap ? er.top - topGap : er.bottom - bottomGap;
    if (delta < 0 && body.scrollTop + delta < 0) delta = -body.scrollTop;   // 맨 위에서 음수로 밀리지 않게
    try { body.scrollBy({ top: delta, behavior: prefersReduce() ? 'auto' : 'smooth' }); }
    catch (e) { body.scrollTop = Math.max(0, body.scrollTop + delta); }
  }
  function syncScrollToEnd() {
    if (state.sync && state.sync.userLock) return;     // 사용자가 직접 보고 있는 중
    var body = $('pBody'); if (!body) return;
    try { body.scrollTo({ top: body.scrollHeight, behavior: prefersReduce() ? 'auto' : 'smooth' }); }
    catch (e) { body.scrollTop = body.scrollHeight; }
  }
  function syncClear() {
    var sy = state.sync;
    if (sy) {
      for (var i = 0; i < sy.targets.length; i++) sy.targets[i].classList.remove('edu-sync-active');
      sy.active = -1;
    }
    var text = $('narrText');
    if (text) {
      var spans = text.querySelectorAll('.narr-chunk');
      for (var k = 0; k < spans.length; k++) spans[k].classList.remove('on', 'done');
    }
    var cap = $('pCaption'); if (cap) cap.classList.add('hidden');
  }
  function setChunkActive(i) {
    paintCaption(i, 0);
    paintSeekForChunk(i);
    var sy = state.sync; if (!sy) return;
    var text = $('narrText');
    if (text) {
      var spans = text.querySelectorAll('.narr-chunk');
      for (var k = 0; k < spans.length; k++) {
        if (k === i) { spans[k].classList.add('on'); spans[k].classList.remove('done'); }
        else if (k < i) { spans[k].classList.remove('on'); spans[k].classList.add('done'); }
        else { spans[k].classList.remove('on'); spans[k].classList.remove('done'); }
      }
    }
    if (state.reveal && state.reveal.units.length) {
      /* 순차 등장 모드: 청크 시작 시점의 항목으로 맞춰 둔다(문장 진행에 따른
         세밀한 강조는 revealToOffset 이 이어서 처리한다) */
      var pos0 = (state.reveal.starts && state.reveal.starts[i]) || 0;
      revealToOffset(pos0);
      return;
    }
    var t = sy.map[i];
    if (t == null || t === sy.active) return;
    sy.active = t;
    for (var j = 0; j < sy.targets.length; j++) sy.targets[j].classList.remove('edu-sync-active');
    var el = sy.targets[t]; if (!el) return;
    el.classList.add('edu-sync-active');
    if (!sy.userLock) scrollSyncIntoView(el);
  }
  /* 사용자가 직접 스크롤하는 동안에만 자동 스크롤을 잠시 멈춘다(다음 슬라이드에서 재개). */
  var scrollLockTimer = null;
  function bindScrollIntent() {
    var body = $('pBody');
    if (!body || body.__eduSyncBound) return;
    body.__eduSyncBound = true;
    var mark = function () {
      if (!state.sync) return;
      state.sync.userLock = true;
      if (scrollLockTimer) clearTimeout(scrollLockTimer);
      scrollLockTimer = setTimeout(function () { if (state.sync) state.sync.userLock = false; }, 4500);
    };
    body.addEventListener('wheel', mark, { passive: true });
    body.addEventListener('touchmove', mark, { passive: true });
    body.addEventListener('keydown', function (e) {
      if (/^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End| )$/.test(e.key)) mark();
    });
  }

  /* ---------------- 슬라이드 HTML ---------------- */
  function tbl(head, rows, cls) {
    return '<div class="card overflow-hidden"><table class="check-table ' + (cls || '') + '"><thead><tr>' +
      head.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr>' + r.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }
  function lawBox(a) {
    return '<div class="law-box" data-sync><p class="cite">' + esc(a.cite) + '</p>' +
      (a.text ? '<p class="mt-0.5">' + esc(a.text) + '</p>' : '') +
      (a.point ? '<p class="mt-1 text-[11px] text-amber-800"><b>현장 적용</b> · ' + esc(a.point) + '</p>' : '') + '</div>';
  }
  function caseBlock(c, withWhy) {
    var h = '<div class="case-box"><h4>' + esc(c.t || c.title) + '</h4><dl>' +
      '<dt>상황</dt><dd>' + esc(c.o || c.overview || '') + '</dd>' +
      '<dt>직접 원인</dt><dd>' + esc(c.c || c.cause || '') + '</dd>';
    if (withWhy && c.why && c.why.length) {
      h += '<dt>5-Why 추적</dt><dd><ol class="list-decimal pl-4 space-y-0.5">' +
        c.why.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ol></dd>';
    }
    h += '<dt>교훈</dt><dd class="font-bold">' + esc(c.l || c.lesson || '') + '</dd></dl></div>';
    return h;
  }
  /* 슬라이드 보조 시각자료 — 현장 사진 또는 인라인 SVG 도해 */
  function svgBlock(key) {
    if (!key || !window.EDU_DIAGRAM) return '';
    var info = window.EDU_SVG_INFO ? window.EDU_SVG_INFO(key) : null;
    var hints = (info && info.hints) ? info.hints : [];
    return '<div class="svg-block my-3"><div class="svg-wrap">' + window.EDU_DIAGRAM(key) + '</div>' +
      '<div class="mt-1.5 flex flex-wrap items-center gap-1.5">' +
      hints.map(function (x) {
        return '<span class="chip bg-slate-50 text-slate-600 border border-slate-200">' + esc(x) + '</span>';
      }).join('') +
      '<button type="button" class="chip bg-white text-slate-600 border border-slate-300 sm:hidden ml-auto" onclick="EDU.zoomSvg(this)" aria-label="도해 확대">🔍 확대</button>' +
      '</div></div>';
  }
  /* 휴대폰에서는 도해를 화면 폭에 맞춰 전부 보여 주고, 필요할 때만 확대해 좌우로 본다 */
  function zoomSvg(btn) {
    var wrap = btn && btn.closest ? btn.closest('.svg-block').querySelector('.svg-wrap') : null;
    if (!wrap) return;
    var on = wrap.classList.toggle('zoom');
    btn.textContent = on ? '↩ 전체 보기' : '🔍 확대';
    if (on) { try { wrap.scrollLeft = 0; } catch (e) { } }
  }
  function slideVisual(b) {
    if (!b) return '';
    if (b.image) {
      return '<div class="img-wrap my-3"><img src="' + esc(assetUrl(b.image)) + '" alt="' + esc(b.caption || '') + '" loading="eager" decoding="async" width="800" height="450">' +
        (b.caption ? '<span class="img-cap">' + esc(b.caption) + '</span>' : '') + '</div>';
    }
    if (b.svg) return svgBlock(b.svg);
    return '';
  }

  function lectureQuoteText(sl, b) {
    var q = '';
    if (sl.kind === 'orient') q = b.focus ? ('오늘의 초점 — ' + b.focus) : ((b.goals || [])[0] || '');
    else if (sl.kind === 'scene') q = b.caption || (b.points || [])[1] || '';
    else if (sl.kind === 'case1' || sl.kind === 'case2') q = (b.case && b.case.l) || '';
    else if (sl.kind === 'diagram') q = (b.bullets || [])[0] || '';
    else if (sl.kind === 'quiz') { var qm2 = quizMetaOfBoard(b); q = '오늘 배운 내용을 상황으로 확인합니다. ' + qm2.text + '이면 통과입니다.'; }
    else q = b.lead || (b.points || [])[0] || (b.criteria && b.criteria[0] ? (b.criteria[0].k + ' — ' + b.criteria[0].v) : '');
    q = String(q || '').replace(/\s+/g, ' ').trim();
    if (q.length > 110) q = q.slice(0, 108).trim() + '…';
    return q;
  }
  function lectureQuote(sl, b) {
    var q = lectureQuoteText(sl, b);
    if (!q) return '';
    return '<div class="lecture-quote" role="note"><span class="lq-mark" aria-hidden="true">“</span><p>' + esc(q) + '</p></div>';
  }
  /* 본문 첫 줄(b.lead)이 위 인용 배너와 같은 문장이면 두 번 쓰지 않는다 */
  function leadP(b, q) {
    var t = String((b && b.lead) || '').replace(/\s+/g, ' ').trim();
    if (!t) return '';
    if (q && q.slice(0, 16) === t.slice(0, 16)) return '';
    return '<p class="text-[12px] text-slate-600 leading-relaxed mb-2">' + esc(t) + '</p>';
  }
  function slideHtml(sl, m) {
    var b = sl.board || {};
    var total = m.slides.length;
    var qtxt = lectureQuoteText(sl, b);
    var head = lectureQuote(sl, b) +
      '<div class="mb-3"><p class="slide-kicker">' + esc((m.title.split(' · ')[0] || '') + ' · 슬라이드 ' + (state.slide + 1) + '/' + total) + '</p>' +
      '<h2 class="slide-title">' + esc(sl.title) + '</h2></div>';
    var body = '';

    if (sl.kind === 'orient') {
      body += '<div class="flex flex-wrap items-center gap-1.5 mb-2">' +
        '<span class="chip bg-amber-100 text-amber-800 border border-amber-200">' + esc(b.focus || '') + '</span>' +
        '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">15슬라이드 · 약 50분 강의</span></div>';
      body += '<div class="space-y-2">' + (b.goals || []).map(function (g, i) {
        return '<div class="goal" data-sync><b>' + (i + 1) + '</b><span class="text-[12.5px] leading-relaxed text-slate-700">' + esc(g) + '</span></div>';
      }).join('') + '</div>';
      if (b.why && b.why.length) {
        body += '<div class="mt-3 space-y-1.5">' + b.why.map(function (p) {
          return '<div class="pt"><span class="text-amber-500 font-black shrink-0">▪</span><span>' + esc(p) + '</span></div>';
        }).join('') + '</div>';
      }
      body += '<div class="mt-3 card p-3"><p class="board-h mb-2">이 교시 15단계 로드맵</p><div class="grid grid-cols-2 sm:grid-cols-3 gap-1.5">' +
        (b.roadmap || []).map(function (t, i) {
          return '<div class="flex items-start gap-1.5 text-[10.5px] leading-snug ' + (i === 0 ? 'text-amber-800 font-bold' : 'text-slate-500') + '"><span class="mono shrink-0">' + (i + 1) + '.</span><span>' + esc(t) + '</span></div>';
        }).join('') + '</div></div>';
    } else if (sl.kind === 'law') {
      body += leadP(b, qtxt);
      body += '<div class="space-y-2">' + (b.articles || []).map(lawBox).join('') + '</div>';
      if (b.sanction) body += '<div class="em-box mt-3"><p class="board-h mb-1">위반 시 법적 쟁점</p><p class="text-[11.5px] text-orange-900 leading-relaxed">' + esc(b.sanction) + '</p></div>';
      if (b.note) body += '<p class="mt-2 text-[10.5px] text-slate-400 leading-relaxed">' + esc(b.note) + '</p>';
    } else if (sl.kind === 'tech') {
      body += leadP(b, qtxt);
      body += tbl(['항목', '기준·수치', '근거'], (b.criteria || []).map(function (c) { return [c.k, c.v, c.b]; }));
      if (b.guides && b.guides.length) {
        body += '<div class="mt-3" data-reveal><p class="board-h mb-1.5">KOSHA GUIDE</p><div class="flex flex-wrap gap-1.5">' +
          b.guides.map(function (g) { return '<span class="chip bg-sky-50 text-sky-800 border border-sky-200">' + esc(g.code) + '</span>'; }).join('') + '</div>' +
          '<p class="text-[10.5px] text-slate-400 mt-1">기술지침은 조문의 요구를 구현하는 방법을 제시합니다. 원문은 KOSHA 홈페이지에서 확인하세요.</p></div>';
      }
      if (b.note) body += '<p class="mt-2 text-[10.5px] text-slate-400 leading-relaxed">' + esc(b.note) + '</p>';
    } else if (sl.kind === 'scene') {
      body += '<div class="img-wrap"><img src="' + esc(assetUrl(b.image || '')) + '" alt="' + esc(b.caption || '') + '" loading="eager" decoding="async" width="800" height="450"><span class="img-cap">' + esc(b.caption || '') + '</span></div>';
      body += '<div class="mt-3 space-y-1.5">' + (b.points || []).map(function (p) {
        return '<div class="pt"><span class="text-amber-500 font-black shrink-0">▪</span><span>' + esc(p) + '</span></div>';
      }).join('') + '</div>';
      if (b.components && b.components.length) body += '<div class="mt-3">' + tbl(['설비·구역', '역할', '주요 위험'], b.components.map(function (c) { return [c.n, c.r, c.k]; })) + '</div>';
    } else if (sl.kind === 'mech1') {
      body += leadP(b, qtxt);
      body += '<div class="space-y-2">' + (b.items || []).map(function (it, i) {
        return '<div class="card p-3" data-sync><p class="text-[13px] font-black text-navy-900">' + (i + 1) + '. ' + esc(it.n) + '</p>' +
          '<p class="text-[12px] text-slate-600 leading-relaxed mt-1">' + esc(it.body) + '</p>' +
          '<p class="text-[11px] font-bold text-amber-800 mt-1.5">관리 기준 · ' + esc(it.threshold) + '</p></div>';
      }).join('') + '</div>';
      if (b.chain) body += '<div class="mt-3 flex items-stretch gap-1 overflow-x-auto pb-1">' + b.chain.map(function (c, i) {
        return '<div class="flex items-center gap-1 shrink-0"><div class="rounded-lg bg-slate-100 border border-slate-200 px-2 py-1.5 text-[10.5px] font-bold text-slate-700">' + esc(c) + '</div>' +
          (i < b.chain.length - 1 ? '<span class="text-amber-500 font-black">→</span>' : '') + '</div>';
      }).join('') + '</div>';
    } else if (sl.kind === 'mech2') {
      body += leadP(b, qtxt);
      body += '<p class="board-h mb-1.5">인적 오류 요인</p>' + tbl(['요인', '현장 양상'], (b.human || []).map(function (x) { return [x.f, x.b]; }));
      body += '<p class="board-h mt-3 mb-1.5">작업환경 악화 요인</p>' + tbl(['요인', '영향'], (b.env || []).map(function (x) { return [x.f, x.b]; }));
      if (b.trap) body += '<div class="em-box mt-3"><p class="text-[11.5px] text-orange-900 leading-relaxed"><b>함정</b> · ' + esc(b.trap) + '</p></div>';
    } else if (sl.kind === 'diagram') {
      body += svgBlock(b.diagram || '');
      if (b.bullets) body += '<div class="mt-2.5 space-y-1.5">' + b.bullets.map(function (p) {
        return '<div class="pt"><span class="text-sky-600 font-black shrink-0">›</span><span>' + esc(p) + '</span></div>';
      }).join('') + '</div>';
      if (b.table) body += '<div class="mt-3"><p class="board-h mb-1.5">핵심 수치·한계 기준표</p>' + tbl(b.table.head, b.table.rows) + '</div>';
      body += '<p class="mt-1.5 text-[10.5px] text-slate-400 sm:hidden">도해는 화면 폭에 맞춰 표시됩니다. 글자가 작으면 🔍 확대를 눌러 주세요.</p>';
    } else if (sl.kind === 'pre' || sl.kind === 'during' || sl.kind === 'after') {
      body += leadP(b, qtxt);
      body += slideVisual(b);
      if (b.rules) body += '<div class="space-y-1.5 mb-2">' + b.rules.map(function (r) {
        return '<div class="pt"><span class="text-amber-500 font-black shrink-0">▪</span><span>' + esc(r) + '</span></div>';
      }).join('') + '</div>';
      if (b.rows) body += tbl(['단계', '확인 항목', '기준·방법', '불량·이상 시'], b.rows, 'quad');
      if (b.permit) body += '<div class="mt-3 card p-3"><p class="board-h mb-1.5">허가·TBM</p><ul class="space-y-1">' + b.permit.map(function (p) {
        return '<li class="pt"><span class="text-emerald-600 font-black shrink-0">✓</span><span>' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
      if (b.tbm) body += '<div class="mt-2 card p-3"><p class="board-h mb-1.5">오늘 TBM 전달사항</p><ul class="space-y-1">' + b.tbm.map(function (p) {
        return '<li class="pt"><span class="text-sky-600 font-black shrink-0">›</span><span>' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
      if (b.loto) body += '<div class="mt-2 em-box"><p class="board-h mb-1">에너지 격리(LOTO)</p><ol class="list-decimal pl-4 space-y-0.5 text-[11.5px] text-orange-900">' + b.loto.map(function (p) {
        return '<li>' + esc(p) + '</li>';
      }).join('') + '</ol></div>';
      if (b.stop) body += '<div class="mt-2 case-box"><p class="board-h mb-1 text-rose-900">즉시 중지 기준</p><ul class="space-y-1">' + b.stop.map(function (p) {
        return '<li class="pt"><span class="text-rose-600 font-black shrink-0">!</span><span class="text-rose-900">' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
      if (b.restore) body += '<div class="mt-2 card p-3"><p class="board-h mb-1.5">원상복구</p><ul class="space-y-1">' + b.restore.map(function (p) {
        return '<li class="pt"><span class="text-emerald-600 font-black shrink-0">✓</span><span>' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
      if (b.handover) body += '<div class="mt-2 card p-3"><p class="board-h mb-1.5">인계 사항</p><ul class="space-y-1">' + b.handover.map(function (p) {
        return '<li class="pt"><span class="text-sky-600 font-black shrink-0">›</span><span>' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
    } else if (sl.kind === 'ppe') {
      body += leadP(b, qtxt);
      body += slideVisual(b);
      body += tbl(['보호구', '선정 기준', '점검'], (b.ppe || []).map(function (p) { return [p.n, p.s, p.c]; }));
      if (b.inst) body += '<div class="mt-3">' + tbl(['계측기', '용도', '점검'], b.inst.map(function (p) { return [p.n, p.u, p.c]; })) + '</div>';
      if (b.fit) body += '<div class="mt-3 em-box"><p class="board-h mb-1">착용·점검 원칙</p><ul class="space-y-0.5 text-[11.5px] text-orange-900">' + b.fit.map(function (p) { return '<li>· ' + esc(p) + '</li>'; }).join('') + '</ul></div>';
    } else if (sl.kind === 'case1') {
      body += caseBlock(b.case, true);
      if (b.controls) body += '<p class="board-h mt-3 mb-1.5">계층적 통제</p><div class="space-y-1">' + b.controls.map(function (c) {
        return '<div class="flex gap-2 items-start"><span class="chip shrink-0 bg-slate-100 text-slate-700 border border-slate-200">' + esc(c.lv) + '</span><span class="text-[11.5px] text-slate-700 leading-relaxed">' + esc(c.b) + '</span></div>';
      }).join('') + '</div>';
      if (b.note) body += '<p class="mt-2 text-[10.5px] text-slate-400 leading-relaxed">' + esc(b.note) + '</p>';
      body += slideVisual(b);
    } else if (sl.kind === 'case2') {
      body += caseBlock(b.case, true);
      if (b.near) body += '<div class="mt-3 card p-3 border-sky-200"><p class="text-[12px] font-black text-sky-900">아차사고 · ' + esc(b.near.t) + '</p><p class="text-[11.5px] text-slate-600 leading-relaxed mt-1">' + esc(b.near.o) + '</p><p class="text-[11.5px] font-bold text-sky-800 mt-1">' + esc(b.near.l) + '</p></div>';
      if (b.stop) body += '<div class="mt-2 em-box"><p class="text-[12px] font-black text-orange-900">작업중지권 · ' + esc(b.stop.t) + '</p><p class="text-[11.5px] text-orange-900 leading-relaxed mt-1">' + esc(b.stop.o) + '</p><p class="text-[11.5px] font-bold mt-1">' + esc(b.stop.l) + '</p></div>';
      body += slideVisual(b);
    } else if (sl.kind === 'practice') {
      body += leadP(b, qtxt);
      body += slideVisual(b);
      if (b.emerg) body += '<div class="em-box"><p class="board-h mb-1.5">비상조치 순서</p><ol class="list-decimal pl-4 space-y-1 text-[11.5px] text-orange-900">' + b.emerg.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ol></div>';
      if (b.report) body += '<div class="mt-2 card p-3"><p class="board-h mb-1.5">보고체계</p><ul class="space-y-1">' + b.report.map(function (p) {
        return '<li class="pt"><span class="text-sky-600 font-black shrink-0">›</span><span>' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
      if (b.ox) body += '<p class="board-h mt-3 mb-1.5">실무 OX 판단</p><div class="space-y-2">' + b.ox.map(function (x, i) {
        return '<details class="card p-3"><summary class="text-[12px] font-bold text-navy-900 cursor-pointer">OX ' + (i + 1) + '. ' + esc(x.q) + '</summary>' +
          '<p class="mt-2 text-[12px] font-black ' + (x.a ? 'text-emerald-700' : 'text-rose-700') + '">정답 ' + (x.a ? 'O' : 'X') + '</p>' +
          '<p class="text-[11.5px] text-slate-600 leading-relaxed mt-0.5">' + esc(x.x) + '</p></details>';
      }).join('') + '</div>';
    } else if (sl.kind === 'quiz') {
      body += quizHtml(b);
    } else if (sl.kind === 'objectives') {
      body += '<div class="space-y-2">' + (b.goals || []).map(function (g, i) {
        return '<div class="goal" data-sync><b>' + (i + 1) + '</b><span class="text-[12.5px] leading-relaxed text-slate-700">' + esc(g) + '</span></div>';
      }).join('') + '</div>';
      body += '<div class="mt-3 space-y-2">' + (b.law || []).map(lawBox).join('') + '</div>';
    } else if (sl.kind === 'checklist') {
      body += tbl(['단계', '확인 항목', '불량·이상 시'], b.rows || []);
    }
    var hasNarr = !!(sl.narration && String(sl.narration).trim());
    var chunks = hasNarr ? narrationChunks(sl.narration) : [];
    var narrBody = hasNarr
      ? '<p class="narr-body" id="narrText">' + chunks.map(function (c, i) {
          return '<span class="narr-chunk" data-chunk="' + i + '">' + esc(c) + '</span>';
        }).join(' ') + '</p>'
      : '<p class="narr-body text-slate-400" id="narrText">이 슬라이드에는 강사 해설 음성이 없습니다. 화면의 확인 퀴즈를 풀어 주세요.</p>';
    var narr = '<div class="narr edu-narration-box mt-3" id="narrBox"><div class="flex items-center justify-between gap-2 flex-wrap"><p class="who">🎙️ 강사 해설</p>' +
      '<div class="flex items-center gap-1.5">' +
      '<button onclick="EDU.openVideos()" class="chip bg-white/10 text-amber-200 border border-white/20" title="안전보건공단 공식 영상 보기">🎬 공단 영상 보기</button>' +
      '<button id="narrTtsBtn" onclick="EDU.toggleTts()" class="chip bg-white/10 text-amber-200 border border-white/20">' + (state.tts.on ? '⏸ 음성 정지' : '🔊 음성 듣기') + '</button></div></div>' +
      narrBody + '</div>';
    return head + body + narr;
  }

  function quizHtml(b) {
    var qs = b.quiz || [];
    var passed = state.gate.quizPassed;
    var html = '<div class="space-y-3" id="quizWrap">';
    qs.forEach(function (q, qi) {
      var sel = state.quiz.answers[qi];
      var answered = sel != null;
      html += '<div class="card p-3.5"><p class="text-[13px] font-bold text-navy-900 mb-2">Q' + (qi + 1) + '. ' + esc(q.q) + '</p><div class="space-y-1.5">';
      (q.o || []).forEach(function (opt, oi) {
        var cls = 'opt';
        if (answered) { if (oi === q.a) cls += ' ok'; else if (oi === sel) cls += ' ng'; }
        html += '<button type="button" class="' + cls + '" ' + (answered || passed ? 'disabled' : '') + ' onclick="EDU.answer(' + qi + ',' + oi + ')"><span class="font-black shrink-0">' + '①②③④'.charAt(oi) + '</span><span>' + esc(opt) + '</span></button>';
      });
      html += '</div>';
      if (answered || passed) html += '<div class="mt-2 pl-2.5 py-1" style="border-left:3px solid #F59E0B"><p class="text-[11.5px] font-bold ' + (state.quiz.results[qi] || passed ? 'text-emerald-700' : 'text-rose-700') + '">' + (state.quiz.results[qi] || passed ? '정답입니다.' : '오답입니다. 정답은 ' + '①②③④'.charAt(q.a) + '입니다.') + '</p><p class="text-[11.5px] text-slate-600 leading-relaxed mt-0.5">' + esc(q.x) + '</p></div>';
      html += '</div>';
    });
    html += '</div>';
    if (!passed) {
      var ansCount = Object.keys(state.quiz.answers).length;
      html += '<div class="mt-3 flex items-center justify-between gap-2 flex-wrap"><span class="text-[11.5px] text-slate-500">' + ansCount + ' / ' + qs.length + '문항 응답 · ' + quizMetaOfBoard(b).text + '</span>' +
        '<button onclick="EDU.submitQuiz()" class="btn btn-dark" ' + (ansCount < qs.length ? 'disabled' : '') + '>채점하기</button></div>';
      html += state.quiz.submitted ? '<p class="mt-2 text-[11.5px] text-slate-500">합격 기준 미달입니다. 해설을 확인하고 다시 응시할 수 있습니다. <button onclick="EDU.retryQuiz()" class="font-bold text-amber-700 underline">다시 풀기</button></p>' : '';
    } else {
      html += '<div class="mt-3 rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-[12px] font-bold text-emerald-800">합격했습니다. 오른쪽 아래 ‘교시 완료’를 눌러 다음 교시로 진행하세요.</div>';
      html += '<button onclick="EDU.retryQuiz()" class="mt-2 text-[11.5px] font-bold text-slate-500 underline">해설 다시 보기</button>';
    }
    return html;
  }
  function answer(qi, oi) {
    if (state.quiz.answers[qi] != null) return;
    var q = quizSlide().board.quiz[qi];
    state.quiz.answers[qi] = oi;
    state.quiz.results[qi] = (oi === q.a);
    $('slideInner').innerHTML = slideHtml(seqModule().slides[state.slide], seqModule());
    syncClear(); syncSetup(seqModule().slides[state.slide]);
    bindScroll();
  }
  function submitQuiz() {
    var qs = quizSlide().board.quiz;
    var ok = 0; qs.forEach(function (q, i) { if (state.quiz.results[i]) ok++; });
    state.quiz.submitted = true;
    var need = quizMetaOfBoard(quizSlide().board).need;
    if (ok >= need) {
      state.gate.quizPassed = true;
      $('slideInner').innerHTML = slideHtml(seqModule().slides[state.slide], seqModule());
      syncClear(); syncSetup(seqModule().slides[state.slide]);
      updateNav();
      toast('확인 퀴즈 합격 (' + ok + '/' + qs.length + ')', 'ok');
    } else {
      $('slideInner').innerHTML = slideHtml(seqModule().slides[state.slide], seqModule());
      syncClear(); syncSetup(seqModule().slides[state.slide]);
      toast('합격 기준 미달입니다. 해설을 확인하고 다시 풀어 주세요.', 'warn');
    }
  }
  function retryQuiz() {
    state.quiz = { answers: {}, results: {}, submitted: false };
    $('slideInner').innerHTML = slideHtml(seqModule().slides[state.slide], seqModule());
    syncClear(); syncSetup(seqModule().slides[state.slide]);
    bindScroll();
  }

  /* ---------------- TTS (서버 MP3 + <audio> · iOS Safari 대응) ---------------- */
  /* 아이폰 Safari는 speechSynthesis가 화면 전환·잠금에서 끊기거나 무음이 되므로,
     /api/edu-tts 에서 받은 MP3를 <audio>로 재생하는 것을 기본 엔진으로 쓴다.
     서버 음성을 못 받으면 기기 음성(speechSynthesis)으로 자동 폴백한다. */
  var TTS_API = '/api/edu-tts';
  var TTS_SILENT = 'data:audio/mp3;base64,SUQzBAAAAAAAIlRTU0UAAAAOAAADTGF2ZjYzLjEuMTAyAAAAAAAAAAAAAAD/84TAAAAAAAAAAAAASW5mbwAAAA8AAAALAAAE4AA7Ozs7Ozs7OztOTk5OTk5OTk5iYmJiYmJiYmJ2dnZ2dnZ2dnaJiYmJiYmJiYmdnZ2dnZ2dnZ2xsbGxsbGxsbHExMTExMTExMTY2NjY2NjY2Njs7Ozs7Ozs7Oz///////////8AAAAATGF2YzYzLjEuAAAAAAAAAAAAAAAAJAPAAAAAAAAABOAri9zfAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/80TEAAAAA0gAAAAATEFNRTQuMSAoYWxwaGEgMClVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FNC7/80TEUwAAA0gAAAAAMSAoYWxwaGEgMClVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FNC7/80TEpgAAA0gAAAAAMSAoYWxwaGEgMClVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FNC7/80TErAAAA0gAAAAAMSAoYWxwaGEgMClVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FNC7/80TErAAAA0gAAAAAMSAoYWxwaGEgMClVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FNC7/80TErAAAA0gAAAAAMSAoYWxwaGEgMClVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FNC7/80TErAAAA0gAAAAAMSAoYWxwaGEgMClVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FNC7/80TErAAAA0gAAAAAMSAoYWxwaGEgMClVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/80TErAAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/80TErAAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVU=';
  var VOICES = [];
  function refreshVoices() {
    try { VOICES = window.speechSynthesis.getVoices() || []; } catch (e) { VOICES = []; }
    return VOICES;
  }
  function koVoice() {
    var vs = refreshVoices();
    for (var i = 0; i < vs.length; i++) if (/ko(-|_)?KR/i.test(vs[i].lang)) return vs[i];
    for (var j = 0; j < vs.length; j++) if (/^ko/i.test(vs[j].lang)) return vs[j];
    return null;
  }
  if (window.speechSynthesis) { try { window.speechSynthesis.onvoiceschanged = function () { refreshVoices(); }; } catch (e) { } }

  // 문장 단위 188자 이내 청크 — 서버 TTS 요청 1건의 길이이자 끊김 없는 재생 단위
  // 문장 끝(. ! ? 。) 뒤가 공백일 때만 끊는다 → "1.5배" 같은 소수점은 한 문장으로 유지
  function sentParts(s) {
    var parts = [], start = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if ((c === '.' || c === '!' || c === '?' || c === '。') && (i + 1 >= s.length || /\s/.test(s.charAt(i + 1)))) {
        parts.push(s.slice(start, i + 1).trim());
        start = i + 1;
      }
    }
    if (start < s.length) parts.push(s.slice(start).trim());
    return parts.filter(Boolean);
  }
  /* 자막 한 덩어리 길이. 한 청크를 1~2문장(최대 92자)으로 묶어 두면 하단 자막에
     '지금 말하는 문장'만 남고, 오디오 태그 하나가 곧 그 문장이라 싱크가 어긋나지 않는다.
     (예전에는 400자씩 묶어 한 화면에 네댓 문장이 한꺼번에 떠서 지금 말하는 문장과 달랐다) */
  var CHUNK_MAX = 92;
  /* 너무 긴 문장은 쉼표·접속어에서 한 번 더 끊어 자막이 두 줄을 넘지 않게 한다. */
  function softParts(p, max) {
    var out = [], rest = String(p || '').trim();
    while (rest.length > max) {
      var win = rest.slice(0, max + 26), cut = -1, m;
      var re = /[,·、]\s|\s(?:그리고|또는|하지만|그런데|즉|및|먼저|다음으로|마지막으로)\s/g;
      while ((m = re.exec(win))) cut = m.index + m[0].length;
      if (cut < max * 0.45) { var sp = win.lastIndexOf(' ', max); cut = sp > max * 0.5 ? sp + 1 : max; }
      out.push(rest.slice(0, cut).trim()); rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
    return out;
  }
  function narrationChunks(txt) {
    var s = String(txt || '').replace(/\s+/g, ' ').trim();
    if (!s) return [];
    var parts = [];
    sentParts(s).forEach(function (p) {
      softParts(p, CHUNK_MAX).forEach(function (q) { if (q) parts.push(q); });
    });
    var chunks = [], buf = '', cnt = 0;
    parts.forEach(function (p) {
      if (!buf) { buf = p; cnt = 1; return; }
      if ((buf + ' ' + p).length > CHUNK_MAX || cnt >= 2) { chunks.push(buf); buf = p; cnt = 1; } else { buf += ' ' + p; cnt++; }
    });
    if (buf) chunks.push(buf);
    return chunks.filter(Boolean);
  }
  /* 청크가 나레이션 원문의 몇 번째 글자에서 시작하는지 — 자막·순차 등장 위치 계산의 기준 */
  function chunkStarts(narration, chunks) {
    var s = String(narration || '').replace(/\s+/g, ' ').trim(), pos = 0, out = [];
    (chunks || []).forEach(function (c) {
      var i = s.indexOf(c, pos); if (i < 0) i = Math.min(pos, Math.max(0, s.length - 1));
      out.push(i); pos = i + c.length;
    });
    return out;
  }
  // 기기 음성(speechSynthesis)으로 말할 때의 약어·기호 발음 정규화.
  // 서버(/api/edu-tts)도 같은 규칙으로 한 번 더 정리하므로 여기서는 기기 음성용으로만 쓴다.
  var TTS_PRONOUNCE = [
    [/\bKOSHA[\s-]*GUIDE\b/gi, '코샤 가이드'], [/\bKOSHA\b/gi, '코샤'], [/\bOSHA\b/gi, '오샤'],
    [/\bLOTO\b/gi, '로토'], [/\bTBM\b/gi, '티비엠'],
    [/\bMSDS\b/gi, '엠에스디에스'], [/\bSDS\b/gi, '에스디에스'],
    [/\bPSM\b/gi, '피에스엠'], [/\bPPE\b/gi, '피피이'], [/\bJSA\b/gi, '제이에스에이'],
    [/([가-힣])법\s*제(\d+)조/g, '$1법 제$2조'],
    [/(^|[^가-힣])법\s*제(\d+)조/g, '$1법, 제$2조'],
    [/(^|[^A-Za-z])ppm(?![A-Za-z])/gi, '$1피피엠'], [/(^|[^A-Za-z])dB(?![A-Za-z])/g, '$1데시벨'],
    [/%/g, ' 퍼센트'],
    [/[·・]/g, ', '], [/[—–]/g, ', '], [/[‘’“”「」『』]/g, '']
  ];
  function normalizeTtsText(txt) {
    var t = String(txt || '');
    TTS_PRONOUNCE.forEach(function (r) { t = t.replace(r[0], r[1]); });
    return t.replace(/\s+/g, ' ').trim();
  }
  function ttsUrl(text) { return TTS_API + '?voice=' + encodeURIComponent(state.tts.voice || 'sunhi') + '&text=' + encodeURIComponent(text); }
  function ttsHint() { return '음성 재생이 차단됐거나 아이폰 무음(매너) 모드가 켜져 있을 수 있어요. 무음 모드를 해제한 뒤 🔊 음성을 다시 눌러 주세요.'; }

  function ttsAudio() {
    if (!state.tts.audio) {
      var a = new Audio();
      a.preload = 'auto';
      try { a.setAttribute('playsinline', ''); } catch (e) { }
      a.addEventListener('ended', function () {
        // 아이폰 잠금 해제용 무음 클립의 ended는 재생 끝으로 치지 않는다.
        // (무음 클립의 ended는 첫 청크 소스로 바꾼 뒤에 늦게 도착하기도 해서,
        //  소스가 data: 이거나 무음 클립을 튼 직후 1.5초 안이면 무시한다)
        var silent = (a.currentSrc || a.src || '').indexOf('data:') === 0
          || (state.tts.silentAt > 0 && Date.now() - state.tts.silentAt < 1500);
        if (silent) { state.tts.unlocking = false; state.tts.silentAt = 0; return; }
        state.tts.unlocking = false;
        if (!state.tts.on || state.tts.engine !== 'audio') return;
        playChunk(state.tts.playId, state.tts.idx + 1);
      });
      a.addEventListener('error', function () {
        if (!state.tts.on || state.tts.engine !== 'audio') return;
        // 첫 청크부터 실패하면 기기 음성으로 폴백, 중간 실패면 다음 청크로 넘어간다
        if (state.tts.idx === 0) speechFallback(state.tts.playId, true);
        else playChunk(state.tts.playId, state.tts.idx + 1);
      });
      state.tts.audio = a;
    }
    return state.tts.audio;
  }
  function ttsClearBlobs() {
    var blobs = state.tts.blobs || {};
    Object.keys(blobs).forEach(function (k) { try { URL.revokeObjectURL(blobs[k]); } catch (e) { } });
    state.tts.blobs = {};
  }
  function ttsPrefetch(playId, i) {
    var chunks = state.tts.queue || [];
    if (i >= chunks.length) return;
    if (state.tts.blobs[i]) return;
    var url = ttsUrl(chunks[i]);
    fetch(url).then(function (r) {
      if (!r.ok) throw new Error('tts ' + r.status);
      return r.blob();
    }).then(function (b) {
      if (playId !== state.tts.playId || !state.tts.on) return;
      state.tts.blobs[i] = URL.createObjectURL(b);
    }).catch(function () { });
  }
  /* ---------------- PPT식 순차 공개 + 현재 항목 하이라이트 ---------------- */
  var REVEAL_SEL = '.goal,.card,.pt,.law-box,.case-box,.em-box,.img-wrap,.svg-wrap,.check-table tbody tr,.p-inner li,.opt,[data-reveal]';
  function fitSlide() {
    var body = $('pBody'), inner = $('slideInner');
    if (!body || !inner) return;
    inner.style.zoom = '';
    var avail = body.clientHeight, need = inner.scrollHeight;
    if (avail > 120 && need > avail + 4) {
      var z = Math.max(0.78, Math.min(1, (avail - 6) / need));
      if (z < 0.995) inner.style.zoom = z.toFixed(3);
    }
  }
  /* 각 항목이 ‘실제로 설명되는 문장’을 찾아, 그 문장이 시작되는 순간 등장시킨다.
     문장↔항목 짝짓기 규칙은 js/edu-reveal.js 에 있다(조문·수치·이름 우선, 목록 문장 제외,
     항목 순서 유지, 같은 문장에 걸린 항목은 그 키워드가 나오는 글자 위치에서 등장). */
  function matches(el, sel) {
    var f = el.matches || el.msMatchesSelector || el.webkitMatchesSelector;
    try { return f ? f.call(el, sel) : false; } catch (e) { return false; }
  }
  /* 순차 등장 단위 — 표는 행(tbody tr) 하나하나, 카드는 카드 하나하나.
     표를 감싼 카드는 행에 자리를 내준다(예전에는 표 전체가 한 덩어리로 떠 버렸다). */
  function collectRevealUnits(root) {
    var all = [].slice.call(root.querySelectorAll(REVEAL_SEL)), out = [];
    all.forEach(function (el) {
      if (el.closest && el.closest('.narr')) return;
      if (el.classList.contains('lecture-quote')) return;      // 상단 인용 배너는 늘 보이게
      if (matches(el, '.card') && el.querySelector('.check-table tbody tr')) return;
      out.push(el);
    });
    return out.filter(function (el) {
      for (var i = 0; i < out.length; i++) {
        if (out[i] !== el && el.contains(out[i])) return false;  // 안쪽 항목이 있으면 부모는 뺀다
      }
      return true;
    });
  }
  /* 항목 텍스트 — 칸(td)·문단 사이를 띄어 읽는다. textContent 만 쓰면
     "목적재해 예방·쾌적한 작업환경법 제1조" 처럼 붙어 버려 단어가 어긋난다. */
  var UNIT_BLOCK = { td: 1, th: 1, tr: 1, p: 1, div: 1, li: 1, h1: 1, h2: 1, h3: 1, h4: 1, dd: 1, dt: 1, span: 1, b: 1, br: 1 };
  function unitText(el) {
    var t = '';
    (function walk(n, top) {
      if (n.nodeType === 3) { t += n.nodeValue; return; }
      if (n.nodeType !== 1) return;
      var tag = (n.tagName || '').toLowerCase(), block = !!UNIT_BLOCK[tag];
      if (block && !top) t += ' ';
      for (var c = n.firstChild; c; c = c.nextSibling) walk(c, false);
      if (block && !top) t += ' ';
    })(el, true);
    return t.replace(/\s+/g, ' ').trim();
  }
  function setupReveal(sl) {
    state.reveal = null;
    var root = $('slideInner'); if (!root || !sl) return;
    if (sl.kind === 'quiz') return;
    /* 음성을 켜기 전(정지 상태)에는 교안을 다 펼쳐 두고, 재생이 시작되면
       1번 항목부터 다시 차례로 등장시킨다. 복습으로 다시 듣는 교시도 똑같이 적용된다. */
    if (!(state.tts.on || state.tts.auto)) return;
    var narration = String(sl.narration || '').replace(/\s+/g, ' ').trim();
    if (narration.length < 60) return;
    if (!window.EDU_REVEAL) return;
    var els = collectRevealUnits(root);
    if (els.length < 2) return;
    var texts = els.map(function (el) {
      return unitText(el) + ' ' + ((el.getAttribute && el.getAttribute('aria-label')) || '');
    });
    var chunks = narrationChunks(narration);
    var starts = chunkStarts(narration, chunks);
    /* 마지막 자막이 시작되는 순간에는 남은 항목이 모두 떠 있어야 한다(마감선). */
    var deadline = chunks.length > 1 ? starts[starts.length - 1] : narration.length;
    var plan = window.EDU_REVEAL.plan(texts, narration, {
      groups: revealGroups(root, els),
      tags: els.map(function (el) { return String(el.tagName || '').toLowerCase(); }),
      deadline: deadline
    });
    if (!plan || !plan.off || !plan.off.length) return;
    var units = els.map(function (el, i) { return { el: el, off: plan.off[i], si: plan.si[i] }; });
    var sents = plan.sents.map(function (s) { return { off: s.off, len: s.text.length }; });
    units.forEach(function (u) { u.el.classList.add('rv'); u.el.classList.remove('in', 'cur'); });
    state.reveal = { units: units, sents: sents, focus: plan.focus || [], chunks: chunks, starts: starts, pos: -1 };
    if (state.sync) syncSetup(sl);      /* 포커스 대상도 같은 항목으로 다시 잡는다 */
  }
  /* 항목이 속한 묶음(블록) 번호 — 포인트 목록과 표는 서로 다른 묶음이라
     표 첫 행이 나중 포인트보다 먼저 설명되어도 그 포인트 뒤로 밀리지 않는다. */
  function revealGroups(root, els) {
    var kids = [].slice.call(root.children);
    return els.map(function (el) {
      var n = el;
      while (n.parentElement && n.parentElement !== root) n = n.parentElement;
      var gi = kids.indexOf(n);
      return gi < 0 ? 0 : gi;
    });
  }
  function revealToOffset(pos) {
    var r = state.reveal; if (!r) return;
    if (r.pos === pos) return;
    r.pos = pos;
    var last = -1, lastOff = -1;
    for (var k = 0; k < r.units.length; k++) {
      var u = r.units[k];
      if (u.off <= pos + 1) {
        if (!u.el.classList.contains('in')) u.el.classList.add('in');
        if (u.off > lastOff) { lastOff = u.off; last = k; }   /* 묶음이 달라 순서가 겹칠 수 있다 */
      } else if (u.el.classList.contains('in')) {
        u.el.classList.remove('in');        /* 뒤로 되감으면 아직 차례가 아닌 항목은 다시 숨긴다 */
      }
    }
    /* 지금 말하는 항목 하나만 부드럽게 강조하고, 화면 밖이면 따라간다.
       강조 대상은 '방금 등장한 항목'이 아니라 '이 문장에서 설명 중인 항목'이다. */
    var cur = last;
    var sents = r.sents || [];
    var curSent = -1;
    for (var sj = 0; sj < sents.length; sj++) {
      if (sents[sj].off > pos + 1) break;
      curSent = sj;
      var f = r.focus ? r.focus[sj] : -1;
      if (f >= 0 && r.units[f] && r.units[f].off <= pos + 1) cur = f;
    }
    /* 이 문장에서 막 등장한 항목이 있고 그 문장에 따로 주인공이 없으면 그 항목을 강조 */
    if (cur !== last && r.units[last] && r.units[last].si === curSent) cur = last;
    for (var j = 0; j < r.units.length; j++) {
      var on = j === cur;
      r.units[j].el.classList.toggle('cur', on);
      r.units[j].el.classList.toggle('edu-sync-active', on);
    }
    var sy = state.sync;
    if (sy && cur >= 0) {
      sy.active = cur;
      for (var j2 = 0; j2 < sy.targets.length; j2++) if (sy.targets[j2] !== r.units[cur].el) sy.targets[j2].classList.remove('edu-sync-active');
      if (!sy.userLock) scrollSyncIntoView(r.units[cur].el);
    }
  }
  function revealToChunk(i) {
    var r = state.reveal; if (!r) return;
    revealToOffset((r.starts && r.starts[i]) || 0);
  }
  /* 같은 청크 안에서도 문장이 진행되는 만큼 한 줄씩 등장시킨다(오디오 진행률 기반). */
  function revealChunkProgress(i, frac) {
    var r = state.reveal; if (!r) return;
    var start = (r.starts && r.starts[i]) || 0;
    var len = String(r.chunks[i] || '').length;
    revealToOffset(start + Math.round(len * Math.max(0, Math.min(1, frac || 0))));
  }
  function revealAll() {
    var r = state.reveal; if (!r) return;
    r.units.forEach(function (u) { u.el.classList.add('in'); u.el.classList.remove('cur', 'edu-sync-active'); });
    r.pos = -1;
  }

  /* ---------------- 관련 공단 유튜브 영상 ---------------- */
  function videoListFor(c, cb) {
    if (!c) return cb([]);
    if (c.cat === 'common') {
      loadCommon().then(function (cm) { var b = cm[c.key] || cm[c.id]; cb((b && b.videos) || []); })
        .catch(function () { cb([]); });
      return;
    }
    loadCourseBody(c).then(function (b) { cb((b && b.videos) || []); }).catch(function () { cb([]); });
  }
  function openVideos(cid) {
    stopTts();
    revealAll();
    var c = cid ? findCourse(cid) : state.course;
    if (!c) return;
    videoListFor(c, function (list) { renderVideoModal(c, list); });
  }
  function renderVideoModal(c, list) {
    var m = $('videoModal'); if (!m) return;
    $('videoTitle').textContent = c.title + ' — 관련 공단 영상 ' + list.length + '편';
    var cur = (state.course && state.course.id === c.id && state.seq > 8) ? seqModuleNo() : 0;
    $('videoPlayer').classList.add('hidden');
    $('videoPlayer').innerHTML = '';
    var rows = list.map(function (v) {
      var mine = v.module && cur && v.module === cur;
      return '<div class="card p-3 ' + (mine ? 'border-amber-300' : '') + '">' +
        '<div class="flex items-start gap-2">' +
        '<button type="button" onclick="EDU.playVideo(\'' + esc(v.youtube_id) + '\')" class="flex-1 min-w-0 text-left">' +
        '<span class="shrink-0 mt-0.5 chip ' + (mine ? 'bg-amber-100 text-amber-800 border border-amber-200' : 'bg-slate-100 text-slate-600 border border-slate-200') + '">' + (mine ? '이 교시' : (v.role === 'primary' ? '대표' : '보조')) + '</span>' +
        '<p class="mt-1 text-[13px] font-bold text-navy-900 leading-snug">' + esc(v.title) + '</p>' +
        '<p class="mt-1 text-[11px] text-slate-500">' + esc(v.channel || '') + (v.duration ? ' · ' + esc(v.duration) : '') + (v.published ? ' · ' + esc(v.published) : '') + '</p>' +
        '</button>' +
        '<a href="' + esc(v.url) + '" target="_blank" rel="noopener" class="shrink-0 chip bg-sky-50 text-sky-700 border border-sky-200" title="유튜브 원본으로 열기">원본 ↗</a>' +
        '</div></div>';
    }).join('');
    if (!list.length) {
      rows = '<div class="card p-4 text-[12.5px] text-slate-600 leading-relaxed">' + esc(c.video_note || '이 과정에 연결된 공단 공식 영상이 없습니다. 자체 교안으로 학습하세요.') + '</div>';
    }
    $('videoList').innerHTML = rows;
    m.classList.remove('hidden');
    document.body.classList.add('no-scroll');
  }
  function playVideo(id) {
    stopTts();
    var box = $('videoPlayer'); if (!box) return;
    box.classList.remove('hidden');
    box.innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/' + encodeURIComponent(id) + '?rel=0&modestbranding=1&playsinline=1&autoplay=1" title="안전보건공단 공식 영상" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen style="width:100%;height:100%;border:0"></iframe>';
    try { box.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { }
  }
  function closeVideos() {
    var m = $('videoModal'); if (!m) return;
    var box = $('videoPlayer');
    if (box) { box.innerHTML = ''; box.classList.add('hidden'); }
    m.classList.add('hidden');
    document.body.classList.remove('no-scroll');
  }

  function playChunk(playId, i) {
    if (playId !== state.tts.playId || !state.tts.on || state.tts.engine !== 'audio') return;
    var chunks = state.tts.queue || [];
    if (i >= chunks.length) { finishTts(playId, true); return; }
    state.tts.idx = i;
    setChunkActive(i);
    revealToChunk(i);
    var a = ttsAudio();
    try { a.src = state.tts.blobs[i] || ttsUrl(chunks[i]); } catch (e) { speechFallback(playId, false); return; }
    a.playbackRate = state.tts.rate;
    a.ontimeupdate = function () {
      if (playId !== state.tts.playId || !state.tts.on || state.tts.idx !== i) return;
      var d = a.duration;
      if (d && isFinite(d) && d > 0) {
        var f = a.currentTime / d;
        revealChunkProgress(i, f);
        paintCaptionProgress(i, f);
        var tl = ttsTimeline();
        if (tl) paintSeek((tl.starts[i] + String(tl.chunks[i] || '').length * f) / tl.total);
      }
    };
    var pr = null;
    try { pr = a.play(); } catch (e) { speechFallback(playId, false); return; }
    if (pr && pr.catch) {
      pr.catch(function (err) {
        if (playId !== state.tts.playId || !state.tts.on) return;
        if (state.tts.engine === 'audio' && state.tts.idx === i) speechFallback(playId, !!(err && err.name === 'NotAllowedError'));
      });
    }
    ttsPrefetch(playId, i + 1);
    ttsPrefetch(playId, i + 2);
  }
  function finishTts(playId, complete) {
    if (playId !== state.tts.playId) return;
    state.tts.on = false;
    var b = $('narrBox'); if (b) b.classList.remove('playing');
    try { var a = state.tts.audio; if (a) a.pause(); } catch (e) { }
    ttsClearBlobs();
    syncClear();
    updateTtsBtn();
    if (complete) onNarrationEnd();     // 실제로 끝까지 재생된 경우에만 통과 처리
  }
  /* 해설이 끝나면 해당 슬라이드를 '체류 충족'으로 처리하고, 자동넘김이 켜져 있으면 다음으로 */
  var autoNextTimer = null;
  function cancelAutoNext() {
    if (autoNextTimer) { clearInterval(autoNextTimer); autoNextTimer = null; var c = $('autoBar'); if (c) c.remove(); }
  }
  function onNarrationEnd() {
    var g = state.gate; if (!g) return;
    if (g.voiceDone) g.voiceDone[state.slide] = true;
    if (g.scrolled) g.scrolled[state.slide] = true;
    g.armed = true;
    syncScrollToEnd();               // 마지막 청크가 끝나면 화면도 끝까지(수강 완료 조건)
    updateNav();
    if (!state.tts.auto || !state.tts.autoNext) return;
    var m = seqModule(); if (!m) return;
    if (state.slide >= m.slides.length - 1) return;   // 15/15 퀴즈 슬라이드에서는 멈춤
    scheduleAutoNext();
  }
  function scheduleAutoNext() {
    cancelAutoNext();
    var bar = document.createElement('div');
    bar.id = 'autoBar';
    bar.className = 'fixed left-1/2 -translate-x-1/2 bottom-36 z-[75] px-4 py-2 rounded-full bg-navy-900/90 text-white text-[12px] font-bold shadow-lg';
    document.body.appendChild(bar);
    var left = 1.5;
    var paint = function () { bar.textContent = '⏭ ' + left.toFixed(1) + '초 후 다음 슬라이드 · 터치하면 취소'; };
    paint();
    autoNextTimer = setInterval(function () {
      left -= 0.1;
      if (left <= 0) {
        cancelAutoNext();
        var m = seqModule();
        if (!m) return;
        if (state.slide < m.slides.length - 1) { state.slide++; renderSlide(); }
        return;
      }
      paint();
    }, 100);
  }

  /* 서버 음성을 못 쓰는 환경(오프라인·API 차단·아이폰 잠금 해제 실패)에서 기기 음성으로 */
  function speechFallback(playId, announce) {
    if (playId !== state.tts.playId) return;
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      finishTts(playId); toast(ttsHint(), 'warn'); return;
    }
    var chunks = state.tts.queue || [];
    var synth = window.speechSynthesis;
    state.tts.engine = 'speech';
    try { var a = state.tts.audio; if (a) { a.pause(); } } catch (e) { }
    ttsClearBlobs();
    if (announce) toast('서버 음성을 불러오지 못해 기기 음성으로 재생합니다.', 'warn');
    var v = koVoice();
    function speakAt(i) {
      if (playId !== state.tts.playId || !state.tts.on) return;
      if (i >= chunks.length) { finishTts(playId, true); return; }
      var u = new SpeechSynthesisUtterance(normalizeTtsText(chunks[i]));
      u.lang = 'ko-KR'; u.rate = state.tts.rate; u.pitch = 1; u.volume = 1;
      if (v) u.voice = v;
      u.onstart = function () {
        if (playId !== state.tts.playId) return;
        setChunkActive(i);
        revealToChunk(i);
        var b = $('narrBox'); if (b) b.classList.add('playing');
      };
      u.onend = function () {
        if (playId !== state.tts.playId) return;
        speakAt(i + 1);
      };
      u.onerror = function (ev) {
        if (playId !== state.tts.playId) return;
        var err = (ev && ev.error) || '';
        finishTts(playId);
        if (err && err !== 'canceled' && err !== 'interrupted') toast(ttsHint(), 'warn');
      };
      try { synth.speak(u); } catch (e) { finishTts(playId); toast(ttsHint(), 'warn'); }
    }
    var paused = false; try { paused = !!synth.paused; } catch (e) { }
    if (paused) { try { synth.resume(); } catch (e) { } }
    speakAt(0);
  }

  /* 사용자 클릭(제스처) 안에서 호출 — iOS <audio> 잠금을 미리 풀어 두면
     이후 슬라이드 이동 시 자동 재생이 차단되지 않는다. */
  function unlockIosAudio() {
    if (state.tts.unlocked) return;
    try {
      var a = ttsAudio();
      state.tts.unlocking = true;
      state.tts.silentAt = Date.now();
      try { a.src = TTS_SILENT; var p0 = a.play(); if (p0 && p0.catch) p0.catch(function () { }); } catch (e) { }
      state.tts.unlocked = true;
    } catch (e) { }
  }
  /* 자동 재생: 슬라이드 이동·교시 시작 시 현재 슬라이드 음성을 바로 시작 */
  function autoSpeak() {
    var sl = seqModule() && seqModule().slides[state.slide];
    var chunks = narrationChunks((sl && sl.narration) || '');
    if (!chunks.length) { state.tts.on = false; updateTtsBtn(); return; }
    speakCurrent(true);
  }

  function speakCurrent(quiet, startIdx) {
    var sl = seqModule() && seqModule().slides[state.slide];
    var chunks = narrationChunks((sl && sl.narration) || '');
    var box = $('narrBox');
    if (!chunks.length) {
      state.tts.on = false; updateTtsBtn();
      if (box) box.classList.remove('playing');
      if (!quiet) toast('이 슬라이드에는 강사 해설 음성이 없습니다. 다음 슬라이드에서 ▶ 음성 재생을 눌러 주세요.', 'warn');
      return;
    }
    state.tts.playId = (state.tts.playId || 0) + 1;
    var playId = state.tts.playId;
    var at = Math.max(0, Math.min(chunks.length - 1, parseInt(startIdx, 10) || 0));
    state.tts.on = true;
    state.tts.started = true;
    state.tts.engine = 'audio';
    state.tts.queue = chunks;
    state.tts.idx = at;
    ttsClearBlobs();
    if (box) box.classList.add('playing');
    updateTtsBtn();

    var a = ttsAudio();
    var firstEver = !state.tts.unlocked;
    state.tts.unlocked = true;
    a.playbackRate = state.tts.rate;
    if (firstEver) {
      // 아이폰: 클릭(제스처) 안에서 조용한 소리를 재생해 <audio> 잠금을 푼다
      state.tts.unlocking = true;
      state.tts.silentAt = Date.now();
      try { a.src = TTS_SILENT; var p0 = a.play(); if (p0 && p0.catch) p0.catch(function () { }); } catch (e) { state.tts.unlocking = false; state.tts.silentAt = 0; }
    }
    playChunk(playId, at);
    ttsPrefetch(playId, at + 1);
  }
  function stopTts(opts) {
    if (!(opts && opts.keepReveal)) revealAll();
    state.tts.playId = (state.tts.playId || 0) + 1;   // 진행 중인 재생 무효화
    state.tts.on = false;
    state.tts.unlocking = false;
    state.tts.silentAt = 0;
    try {
      var a = state.tts.audio;
      if (a) { a.pause(); a.removeAttribute('src'); try { a.load(); } catch (e) { } }
    } catch (e) { }
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { }
    ttsClearBlobs();
    state.tts.queue = []; state.tts.idx = 0;
    var box = $('narrBox'); if (box) box.classList.remove('playing');
    syncClear();
    updateTtsBtn();
  }
  function toggleAutoNext() {
    state.tts.autoNext = !state.tts.autoNext;
    if (!state.tts.autoNext) cancelAutoNext();
    updateTtsBtn();
    toast(state.tts.autoNext ? '자동넘김을 켰습니다. 해설이 끝나면 다음 슬라이드로 넘어갑니다.' : '자동넘김을 껐습니다. 직접 넘길 수 있습니다.', 'ok');
  }
  function toggleTts() {
    if (state.tts.on) { state.tts.auto = false; stopTts(); return; }
    state.tts.auto = true;
    unlockIosAudio();
    speakCurrent();
  }
  function cycleRate() {
    var rates = [1, 1.25, 1.5, 1.75]; var i = rates.indexOf(state.tts.rate);
    if (i < 0) i = 2;
    state.tts.rate = rates[(i + 1) % rates.length];
    var b = $('btnRate'); if (b) b.textContent = state.tts.rate.toFixed(2).replace(/0$/, '') + 'x';
    if (state.tts.on) {
      if (state.tts.engine === 'audio' && state.tts.audio) {
        state.tts.audio.playbackRate = state.tts.rate;   // 재생 중 즉시 반영
      } else {
        stopTts(); speakCurrent();                      // 기기 음성은 처음부터 다시
      }
    }
  }
  /* ---------------- 강사 목소리 선택 (SunHi · InJoon · Hyunsu) ---------------- */
  var TTS_VOICES = [
    { key: 'sunhi', label: '선희', kind: '여성' },
    { key: 'injoon', label: '인준', kind: '남성' },
    { key: 'hyunsu', label: '현수', kind: '남성' }
  ];
  function voiceInfo(k) {
    for (var i = 0; i < TTS_VOICES.length; i++) if (TTS_VOICES[i].key === k) return TTS_VOICES[i];
    return TTS_VOICES[0];
  }
  function voiceKindLabel(k) { var v = voiceInfo(k); return v.kind + ' ' + v.label; }
  function updateVoiceBtn() {
    var b = $('btnVoice');
    if (b) {
      var v = voiceInfo(state.tts.voice);
      b.textContent = '🎙 ' + v.label;
      b.title = '강사 목소리: ' + v.kind + ' ' + v.label + ' (누르면 다음 목소리로)';
    }
    var rs = document.querySelectorAll('input[name=ttsvoice]');
    for (var i = 0; i < rs.length; i++) rs[i].checked = (rs[i].value === state.tts.voice);
    var who = $('pCapWho');
    if (who && state.tts.on) who.textContent = '🎙️ 강사 해설 · ' + voiceKindLabel(state.tts.voice);
  }
  function setVoice(k, quiet) {
    var v = voiceInfo(k);
    if (!v || v.key === state.tts.voice) { updateVoiceBtn(); return; }
    state.tts.voice = v.key;
    state.settings.voice = v.key;
    saveStore();
    updateVoiceBtn();
    if (state.tts.on) {
      if (state.tts.engine === 'audio') {
        ttsClearBlobs();                                   // 새 목소리로 다시 받기
        playChunk(state.tts.playId, state.tts.idx);
        ttsPrefetch(state.tts.playId, state.tts.idx + 1);
      } else {                                             // 기기 음성은 처음부터
        stopTts(); state.tts.auto = true; speakCurrent(true);
      }
    }
    if (!quiet) toast('강사 목소리를 ' + v.kind + ' ' + v.label + ' 목소리로 바꿨습니다.', 'ok');
  }
  function cycleVoice() {
    var i = 0;
    for (var j = 0; j < TTS_VOICES.length; j++) if (TTS_VOICES[j].key === state.tts.voice) i = j;
    setVoice(TTS_VOICES[(i + 1) % TTS_VOICES.length].key);
  }
  function syncNarrVisibility() {
    var box = $('narrBox'); if (!box) return;
    var sl = seqModule() && seqModule().slides[state.slide];
    var hasNarr = !!(sl && sl.narration && String(sl.narration).trim());
    /* 음성을 한 번이라도 시작하면 본문 대본 상자는 숨긴다(재생·일시정지 무관).
       대본이 필요할 때만 자막 바의 📜 대본 버튼으로 연다. */
    var hide = hasNarr && !state.tts.script && !!state.tts.started;
    box.classList.toggle('tts-hide', hide);
    box.setAttribute('aria-hidden', hide ? 'true' : 'false');
    var sb = $('pCapScript');
    if (sb) {
      sb.textContent = state.tts.script ? '📜 대본 접기' : '📜 대본';
      sb.setAttribute('aria-pressed', state.tts.script ? 'true' : 'false');
      sb.classList.toggle('on', !!state.tts.script);
    }
  }
  function toggleScript() {
    state.tts.script = !state.tts.script;
    if (!state.tts.script) state.tts.started = true;      /* 대본 접기 = 다시 숨김 */
    syncNarrVisibility();
    if (state.tts.script) {
      var box = $('narrBox');
      if (box) { var t = $('narrText'); if (t && t.scrollIntoView) t.scrollIntoView({ block: 'nearest' }); }
      toast('강사 해설 대본을 폅니다. 다시 누르면 접습니다.', 'ok');
    }
  }
  function updateTtsBtn() {
    syncNarrVisibility();
    if (state.tts.on && !state.reveal) {
      var m = seqModule();
      if (m && m.slides) setupReveal(m.slides[state.slide]);
    }
    var b = $('btnTts');
    if (b) {
      b.innerHTML = state.tts.on
        ? '<svg viewBox="0 0 24 24" class="w-3.5 h-3.5" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg><span>일시정지</span>'
        : '<svg viewBox="0 0 24 24" class="w-3.5 h-3.5" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.87l10-6.5a1 1 0 0 0 0-1.74l-10-6.5A1 1 0 0 0 8 5.5Z"/></svg><span>음성 재생</span>';
      b.className = state.tts.on
        ? 'p-play on shrink-0'
        : 'p-play shrink-0';
      b.setAttribute('aria-pressed', state.tts.on ? 'true' : 'false');
    }
    var n = $('narrTtsBtn');
    if (n) n.textContent = state.tts.on ? '⏸ 일시정지' : '▶ 음성 재생';
    var an = $('btnAuto');
    if (an) {
      an.className = state.tts.autoNext ? 'p-rate on' : 'p-rate';
      an.setAttribute('aria-pressed', state.tts.autoNext ? 'true' : 'false');
      an.textContent = (state.tts.autoNext ? '⏭ 자동넘김' : '⏸ 자동넘김');
    }
    var h = $('ttsHint');
    if (h) h.textContent = state.tts.auto ? '자동 재생 중 — 슬라이드를 넘기면 이어서 재생됩니다' : '음성 정지 — 슬라이드를 넘겨도 재생하지 않습니다';
  }

  /* ---------------- 해설 시크바 — 복습·통과 슬라이드에서 문장 단위로 이동 ---------------- */
  function seekAllowed() {
    if (state.settings.mode === 'preview') return true;
    var g = state.gate; if (!g) return false;
    return !!g.review || !!(g.passed && g.passed[state.slide]);
  }
  function ttsTimeline() {
    var sl = seqModule() && seqModule().slides[state.slide];
    var chunks = narrationChunks((sl && sl.narration) || '');
    if (!chunks.length) return null;
    var starts = [], total = 0;
    chunks.forEach(function (c) { starts.push(total); total += c.length; });
    return { chunks: chunks, starts: starts, total: Math.max(1, total) };
  }
  function paintSeek(frac) {
    var row = $('pSeekRow'), fill = $('pSeekFill'), knob = $('pSeekKnob'), lab = $('pSeekLab'), el = $('pSeek');
    if (!row) return;
    var t = ttsTimeline();
    if (!t) { row.classList.add('hidden'); return; }
    row.classList.remove('hidden');
    var f = Math.max(0, Math.min(1, frac || 0));
    var pct = (f * 100).toFixed(2) + '%';
    if (fill) fill.style.width = pct;
    if (knob) knob.style.left = pct;
    if (el) {
      var ok = seekAllowed();
      el.classList.toggle('locked', !ok);
      el.setAttribute('aria-valuenow', String(Math.round(f * 100)));
      el.title = ok ? '해설 위치로 이동 (문장 단위)' : '이미 들은 교시(복습)나 통과한 슬라이드에서만 위치를 옮길 수 있습니다';
    }
    if (lab) lab.textContent = state.tts.on ? ((state.tts.idx + 1) + '/' + t.chunks.length) : ('해설 ' + t.chunks.length + '문장');
  }
  function paintSeekForChunk(i) {
    var t = ttsTimeline(); if (!t) return;
    var k = Math.max(0, Math.min(t.chunks.length - 1, i));
    paintSeek((t.starts[k] || 0) / t.total);
  }
  function seekToChunk(k) {
    if (!seekAllowed()) { toast('이미 들은 교시(복습)·통과한 슬라이드에서만 위치를 옮길 수 있습니다.', 'warn'); return; }
    var t = ttsTimeline(); if (!t) return;
    var idx = Math.max(0, Math.min(t.chunks.length - 1, k));
    unlockIosAudio();
    if (state.tts.on && state.tts.engine === 'audio' && (state.tts.queue || []).length === t.chunks.length) {
      playChunk(state.tts.playId, idx);
    } else {
      state.tts.auto = true;
      speakCurrent(true, idx);
    }
    syncNarrVisibility();
  }
  function seekToFrac(f) {
    var t = ttsTimeline(); if (!t) return;
    var pos = Math.max(0, Math.min(1, f)) * t.total, k = 0;
    for (var i = 0; i < t.chunks.length; i++) if (pos + 1 >= t.starts[i]) k = i;
    seekToChunk(k);
  }
  function bindSeek() {
    var el = $('pSeek'); if (!el || el.__bound) return; el.__bound = true;
    var drag = false;
    var fracOf = function (ev) {
      var r = el.getBoundingClientRect();
      return Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width)));
    };
    el.addEventListener('pointerdown', function (ev) {
      if (!seekAllowed()) { seekToChunk(-1); return; }
      drag = true;
      try { el.setPointerCapture(ev.pointerId); } catch (e) { }
      paintSeek(fracOf(ev));
      try { ev.preventDefault(); } catch (e) { }
    });
    el.addEventListener('pointermove', function (ev) { if (drag) paintSeek(fracOf(ev)); });
    el.addEventListener('pointerup', function (ev) { if (!drag) return; drag = false; seekToFrac(fracOf(ev)); });
    el.addEventListener('pointercancel', function () { drag = false; });
    el.addEventListener('keydown', function (ev) {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault(); ev.stopPropagation();
      seekToChunk(state.tts.idx + (ev.key === 'ArrowRight' ? 1 : -1));
    });
  }

  /* ---------------- 수료증 ---------------- */
  function openCert() {
    var c = state.course; if (!c || !isCourseComplete(c)) { toast('모든 교시를 이수해야 수료증을 발급할 수 있습니다.', 'warn'); return; }
    state.course = c; setHash('#/cert/' + c.id); renderCertIssue(c);
  }
  function renderCertIssue(c) {
    if (transitionGate.active) return;
    $('certPicker').classList.add('hidden'); $('certIssue').classList.remove('hidden');
    $('certPreviewBox').classList.add('hidden'); $('certPreview').innerHTML = '';
    $('certCourseBadge').textContent = c.title + (_isSpecial(c) ? ' · 특별교육 16시간' : ' · ' + (trackOf(c) ? trackOf(c).hours : c.hours) + '시간');
    var keeps = state.store.certs.filter(function (x) { return x.courseId === c.id; });
    var staleCert = memberOwnerReady() && state.ready.certs === 'error';
    $('certIssueNote').innerHTML = (staleCert ? staleNoticeHtml('수료 기록을', 'EDU.retryCerts()') : '') +
      (keeps.length ? '이미 발급한 수료증이 ' + keeps.length + '건 있습니다. 이름을 바꿔 새로 발급할 수 있습니다. (최근 ' + esc(keeps[keeps.length - 1].no) + ')' : '모든 교시를 이수했습니다. 이름을 입력하면 수료증이 만들어집니다.');
    /* 수료자 이름도 계정별로 분리한다 — 이전 공용 이름 키(hsehub.edu.name)는 읽지도 쓰지도 않는다(보존). */
    try { $('certName').value = localStorage.getItem(certNameKeyFor(currentUid())) || ''; } catch (e) { }
    show('viewCert');
  }
  function issueCert() {
    if (transitionGate.active || state.storeOwner !== currentUid()) { toast('계정을 확인하는 중입니다. 잠시 후 다시 시도해 주세요.', 'warn'); return; }
    var c = state.course, name = ($('certName').value || '').trim();
    if (!name) { toast('수료자 이름을 입력해 주세요.', 'warn'); $('certName').focus(); return; }
    if (name.length > 30) { toast('이름은 30자 이내로 입력해 주세요.', 'warn'); return; }
    try { localStorage.setItem(certNameKeyFor(currentUid()), name); } catch (e) { }
    var tr = trackOf(c);
    var hours = tr ? tr.hours : c.hours;
    var code = _isSpecial(c) ? 'SP16' : (c.id === 'hire8' ? 'HR8' : isPro(c) ? (c.track === 'cert' ? 'CERT' : 'PRO') : isRegular(c) ? (tr ? 'REG' + tr.count : 'REG') : 'SP2');
    var no = 'HSE-EDU-' + ymd() + '-' + code + '-' + Math.random().toString(36).slice(2, 8).toUpperCase();
    var rec = { no: no, courseId: c.id, name: name, hours: hours, legalHours: hours,
      doneHours: _isSpecial(c) ? '16시간 (공통 8 + 작업별 8)' : (courseTotal(c) + '교시 · ' + hours + '시간'),
      issued: todayStr(), includesHire: _isSpecial(c),
      note: _isSpecial(c) ? '공통 8교시와 작업별 전문 8교시를 이수함. 특별교육 16시간 이수로 채용 시 안전보건교육을 실시한 것으로 인정(산업안전보건법 제29조③).'
        : isPro(c) ? '전문화교육 ' + courseTotal(c) + '교시를 이수함. 법정 교육기관 위탁 과정이 아닌 자체 온라인 교육입니다.'
          : isRegular(c) ? '정기안전보건교육을 이수함. ' + (tr ? tr.label + ' 기준' : '') : '',
      at: new Date().toISOString() };
    state.certDraft = rec;
    state.store.certs.push({ no: rec.no, courseId: rec.courseId, name: rec.name, hours: rec.hours, doneHours: rec.doneHours, issued: rec.issued, note: rec.note, includesHire: rec.includesHire, at: rec.at });
    saveStore(); pushCertificate(rec);
    markEnrollmentComplete(c.id);
    $('certPreview').innerHTML = certHtml(rec, c);
    $('certPreviewBox').classList.remove('hidden');
    $('certIssueNote').textContent = '수료증이 생성되었습니다. 인쇄 또는 PDF 저장으로 보관하세요. 발급번호 ' + rec.no;
    $('certPreviewBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function certHtml(rec, c) {
    var trc = trackOf(c);
    var sub = _isSpecial(c) ? '특별교육 · 별표 5 제1호라목 제' + c.no + '호'
      : isPro(c) ? '전문화교육 · ' + (c.track === 'cert' ? '자격증 준비(산업안전지도사)' : '실무 심화과정')
        : isRegular(c) ? '정기안전보건교육 · ' + (trc ? trc.label : '관리감독자 연 16시간')
          : (c.id === 'hire8' ? '산업안전보건법 제29조 · 시행규칙 별표 4' : '산업안전보건법 제29조 · 시행규칙 별표 5');
    return '<div class="cert-sheet"><div class="cert-inner"><div class="cert-inner2">' +
      '<div style="display:flex;justify-content:space-between;align-items:flex-start"><div>' +
        '<p class="cert-kicker">K HSE insight HUB · SAFETY EDUCATION</p>' +
        '<p class="cert-sub">산업안전보건법 제29조 · 시행규칙 제26조 및 별표 4·5</p></div>' +
        '<div class="cert-seal">HSE<br>EDU<br>CERT</div></div>' +
      '<div style="text-align:center;margin-top:22px"><p class="cert-title">수 료 증</p><p class="cert-sub">CERTIFICATE OF COMPLETION</p></div>' +
      '<div style="text-align:center;margin-top:24px"><p class="cert-name">' + esc(rec.name) + '</p></div>' +
      '<p style="text-align:center;font-size:13.5px;color:#334155;margin-top:18px">위 사람은 아래 안전보건교육 과정을 이수하였음을 증명합니다.</p>' +
      '<div style="margin-top:18px;border-top:1px solid #E2E8F0;border-bottom:1px solid #E2E8F0;padding:14px 4px">' +
        '<p style="text-align:center;font-size:11.5px;color:#B45309;font-weight:700;letter-spacing:.16em;margin-bottom:7px">교육 과정</p>' +
        '<p class="cert-course" style="text-align:center">' + esc(c.title) + '</p>' +
        '<p style="text-align:center;font-size:11.5px;color:#64748B;margin-top:5px">' + esc(sub) + '</p>' +
        '<table class="cert-meta" style="margin:14px auto 0;border-collapse:collapse">' +
          '<tr><td class="k">법정 교육시간</td><td>' + esc(String(rec.legalHours)) + '시간 이상</td><td class="k" style="padding-left:34px">이수 시간</td><td>' + esc(String(rec.doneHours)) + '</td></tr>' +
          '<tr><td class="k">교육 내용</td><td colspan="3">' + esc(_isSpecial(c) ? '공통 8교시 + 작업별 전문 8교시' : isPro(c) ? (courseTotal(c) + '교시 · 교시당 15슬라이드') : isRegular(c) ? (courseTotal(c) + '교시 정기안전보건교육') : (c.id === 'special2' ? '단기간·간헐적 작업 특별교육 2교시' : '채용 시 안전보건교육 8교시')) + '</td></tr>' +
          (rec.includesHire ? '<tr><td class="k">포함 사항</td><td colspan="3" style="color:#065F46;font-weight:700">채용 시 안전보건교육 포함 (산안법 제29조③)</td></tr>' : '') +
        '</table></div>' +
      '<div style="display:flex;justify-content:space-between;align-items:flex-end;gap:28px;margin-top:auto;padding-top:14px">' +
        '<div><p class="cert-no">발급일 ' + esc(rec.issued) + '</p><p class="cert-no" style="margin-top:3px">발급번호 ' + esc(rec.no) + '</p></div>' +
        '<div style="text-align:center"><p style="font-size:12.5px;color:#334155;margin-bottom:5px">K HSE insight HUB 안전보건교육 LMS</p><p style="font-size:11px;color:#94A3B8">개인 학습 이수 확인용 · 회사 공식 증빙은 사내 절차로 발급</p></div>' +
      '</div></div></div></div>';
  }
  function printCert() {
    if (transitionGate.active) return;
    var rec = state.certDraft, c = findCourse(rec && rec.courseId), root = $('printRoot');
    if (!rec || !c || !root) { toast('먼저 수료증을 만들어 주세요.', 'warn'); return; }
    root.innerHTML = certHtml(rec, c);
    document.body.classList.add('print-cert');
    void root.offsetHeight;
    var ended = false, timer = null;
    function finish() { if (ended) return; ended = true; if (timer) clearTimeout(timer); document.body.classList.remove('print-cert'); window.removeEventListener('afterprint', finish); window.removeEventListener('focus', focusH); }
    function focusH() { setTimeout(function () { finish(); }, 400); }
    window.addEventListener('afterprint', finish); window.addEventListener('focus', focusH);
    timer = setTimeout(finish, 20000);
    try { window.print(); } catch (e) { finish(); toast('인쇄 창을 열지 못했습니다. 브라우저 메뉴의 인쇄를 이용해 주세요.', 'err'); }
  }
  function closeCertPreview() { $('certPreviewBox').classList.add('hidden'); $('certPreview').innerHTML = ''; }
  function showCerts() {
    state.course = null; setHash('#/certs');
    var list = state.store.certs.slice().reverse();
    var staleCert = memberOwnerReady() && state.ready.certs === 'error';
    var ch = $('certHistory');
    ch.innerHTML = (staleCert ? staleNoticeHtml('수료 기록을', 'EDU.retryCerts()') : '') + (!list.length
      ? '<div class="card p-5 text-center"><p class="text-[13px] text-slate-500">아직 발급한 수료증이 없습니다.</p><button onclick="EDU.goCatalog()" class="mt-3 btn btn-dark">과정 둘러보기</button></div>'
      : list.map(function (r) {
        var cc = findCourse(r.courseId);
        return '<div class="card p-3.5 flex items-center gap-3"><div class="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">🏅</div>' +
          '<div class="min-w-0 flex-1"><p class="text-[13px] font-bold text-navy-900 truncate">' + esc(cc ? cc.short || cc.title : r.courseId) + ' · ' + esc(r.name || '') + '</p><p class="text-[11px] text-slate-500">' + esc(r.issued || '') + ' · ' + esc(r.no) + '</p></div>' +
          '<button onclick="EDU.reprint(\'' + esc(r.no) + '\')" class="btn btn-line shrink-0">다시 보기</button></div>';
      }).join(''));
    ch.setAttribute('data-data-state', staleCert ? 'stale' : 'ok'); ch.setAttribute('aria-busy', 'false');
    $('certPicker').classList.remove('hidden'); $('certIssue').classList.add('hidden'); show('viewCert');
  }
  function reprint(no) {
    var r = null; state.store.certs.forEach(function (x) { if (x.no === no) r = x; }); if (!r) return;
    var c = findCourse(r.courseId); if (!c) return;
    state.course = c;
    state.certDraft = { no: r.no, courseId: r.courseId, name: r.name, hours: r.hours, legalHours: c.hours, doneHours: r.doneHours || (c.hours + '시간'), issued: r.issued, includesHire: !!r.includesHire, note: r.note || '' };
    renderCertIssue(c); $('certName').value = r.name;
    $('certPreview').innerHTML = certHtml(state.certDraft, c);
    $('certPreviewBox').classList.remove('hidden');
    $('certIssueNote').textContent = '발급된 수료증을 다시 표시합니다. 발급번호 ' + r.no;
  }
  function backFromCert() { if (state.course) { setHash('#/course/' + state.course.id); renderCourse(state.course.id); } else goCatalog(); }
  function goCatalog() {
    closeVideos(); state.course = null; state.body = null; state.bodyId = null; state.seq = 0; stopTts(); setHash('#/catalog'); renderCatalog(); }

  /* ---------------- 교안 PPT (브라우저에서 .pptx 생성) ---------------- */
  /* 디자인 원칙: 진한 네이비 + 안전 오렌지, 카드·표·사진·도해로 정보 구조를 보여준다.
     강사 해설 전문은 슬라이드 본문이 아니라 발표자 노트에 넣는다(강의용 교안). */
  var PPT_FONT = 'Malgun Gothic';
  var P = {
    navy: '0F172A', navy2: '1E293B', slate: '334155', muted: '64748B', line: 'E2E8F0',
    soft: 'F8FAFC', white: 'FFFFFF', orange: 'F97316', amber: 'F59E0B',
    amberSoft: 'FFF7ED', amberLine: 'FDBA74', amberText: '9A3412',
    red: 'B91C1C', redSoft: 'FEF2F2', redLine: 'FCA5A5', redText: '7F1D1D',
    green: '047857', greenSoft: 'ECFDF5', greenLine: '6EE7B7', greenText: '065F46',
    blue: '1D4ED8', blueSoft: 'EFF6FF', blueLine: 'BFDBFE', blueText: '1E3A8A',
    sky: '0369A1'
  };
  var pptBusy = false;
  var PPT_IMG = {}, PPT_SVG = {};

  function pptSafe(s) {
    return String(s || 'course').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'course';
  }
  /* 한글은 1자 ≈ 1em. 상자 폭/글자 크기로 줄당 글자 수를 계산한다. */
  function pptPerLine(wIn, pt) { return Math.max(6, Math.floor((wIn * 72 - 10) / (pt * 0.98))); }
  /* 이 파일의 PPTX 생성에는 '글자수로 잘라 말줄임표(…)를 붙이는' 함수를 두지 않는다.
     제목·조문·현장 적용 문장은 모두 pptFitSize/pptFitBlockSize 로 크기를 줄여 상자에 넣는다.
     (잘린 텍스트는 scripts/verify_edu_symbols_qa.py 의 말줄임표 검사에서 FAIL 이 된다) */
  /* 문장을 자르지 않고, 상자(폭·높이)에 들어가는 가장 큰 글자 크기를 고른다.
     말줄임표(…)로 조문·현장 적용 문장이 끊기면 교육 내용이 사라지므로 크기를 줄인다. */
  function pptLinesOf(txt, wIn, pt) {
    return Math.max(1, Math.ceil(String(txt || '').length / pptPerLine(wIn, pt)));
  }
  function pptFitSize(txt, wIn, hIn, pt, lsm, minPt) {
    var floor = Math.max(5.2, minPt || pt * 0.72), p = pt, lh = (lsm || 1.06) * 1.2;
    function need(q) { return pptLinesOf(txt, wIn, q) * q * lh / 72; }
    while (p > floor && need(p) > hIn + 0.004) p = Math.round((p - 0.2) * 10) / 10;
    return Math.max(floor, p);
  }
  /* 여러 문단(불릿 목록)을 한 상자에 넣을 때의 글자 크기. */
  function pptFitBlockSize(items, wIn, hIn, pt, lsm, gapPt) {
    var floor = Math.max(5.2, pt * 0.72), p = pt, lh = (lsm || 1.06) * 1.2;
    function need(q) {
      var t = 0;
      (items || []).forEach(function (s1) {
        t += pptLinesOf(s1, wIn, q) * q * lh / 72;
      });
      t += Math.max(0, (items || []).length - 1) * (gapPt || 0) / 72;
      return t;
    }
    while (p > floor && need(p) > hIn + 0.004) p = Math.round((p - 0.2) * 10) / 10;
    return Math.max(floor, p);
  }

  /* 현장 사진·도해를 pptx 안에 넣을 수 있는 dataURL로 만든다(서버 저장 없음). */
  function pptLoadImage(url, w, h, type) {
    url = assetUrl(url);
    var key = url + '|' + w + 'x' + h + '|' + (type || 'jpeg');
    if (PPT_IMG[key]) return Promise.resolve(PPT_IMG[key]);
    if (!url) return Promise.resolve(null);
    return new Promise(function (resolve) {
      var img = new Image();
      var done = false;
      img.onload = function () {
        if (done) return; done = true;
        try {
          var cv = document.createElement('canvas');
          cv.width = w; cv.height = h;
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#0F172A'; ctx.fillRect(0, 0, w, h);
          var s = Math.max(w / img.width, h / img.height);
          var dw = img.width * s, dh = img.height * s;
          ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
          var d = cv.toDataURL(type === 'png' ? 'image/png' : 'image/jpeg', 0.86);
          PPT_IMG[key] = d; resolve(d);
        } catch (e) { resolve(null); }
      };
      img.onerror = function () { if (!done) { done = true; resolve(null); } };
      img.decoding = 'async';
      img.src = url;
    });
  }
  function pptLoadDiagram(key) {
    if (!key) return Promise.resolve(null);
    if (PPT_SVG[key]) return Promise.resolve(PPT_SVG[key]);
    var svg = window.EDU_DIAGRAM ? window.EDU_DIAGRAM(key) : '';
    if (!svg) return Promise.resolve(null);
    var m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
    var vw = m ? parseFloat(m[1]) : 800, vh = m ? parseFloat(m[2]) : 320;
    var s = svg.replace(/width="100%"/, 'width="' + vw + '"');
    if (!/height="/.test(s)) s = s.replace('<svg ', '<svg height="' + vh + '" ');
    var scale = 2;
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        try {
          var cv = document.createElement('canvas');
          cv.width = Math.round(vw * scale); cv.height = Math.round(vh * scale);
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, cv.width, cv.height);
          ctx.drawImage(img, 0, 0, cv.width, cv.height);
          var d = cv.toDataURL('image/png');
          PPT_SVG[key] = d; resolve(d);
        } catch (e) { resolve(null); }
      };
      img.onerror = function () { resolve(null); };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
    });
  }

  /* ---- 도형·글자 기본 요소 ---- */
  function pptBox(s, o) {
    s.addShape(o.round ? 'roundRect' : 'rect', {
      x: o.x, y: o.y, w: o.w, h: o.h,
      rectRadius: o.round ? (o.radius || Math.min(o.h / 2, 0.08)) : undefined,
      fill: o.fill ? { color: o.fill, transparency: o.tr || 0 } : { color: 'FFFFFF', transparency: 100 },
      line: o.line ? { color: o.line, width: o.lw == null ? 0.9 : o.lw } : { color: 'FFFFFF', transparency: 100 }
    });
  }
  /* PowerPoint·모바일 뷰어에서 깨지는 컬러 이모지·변형 선택자를 제거한다. */
  function pptClean(t) {
    return String(t == null ? '' : t)
      .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/gu, '')
      .replace(/[\uFE0F\u200D]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }
  function pptTxt(s, txt, o) {
    var body = pptClean(txt);
    var size = o.size || 10;
    if (o.fitSize) size = pptFitSize(body, o.w, o.h, o.size || 10, o.lsm, o.minSize);
    s.addText(body, {
      x: o.x, y: o.y, w: o.w, h: o.h,
      fontFace: PPT_FONT, fontSize: size, color: o.color || P.slate,
      bold: !!o.bold, italic: !!o.italic, align: o.align || 'left', valign: o.valign || 'top',
      margin: o.margin == null ? 1.5 : o.margin,
      charSpacing: o.spacing || 0,
      lineSpacingMultiple: o.lsm || 1.06,
      fit: 'shrink'
    });
  }
  function pptBadge(s, x, y, d, n, fill, color) {
    pptBox(s, { x: x, y: y, w: d, h: d, fill: fill || P.orange, round: true, radius: d / 2 });
    pptTxt(s, String(n), { x: x, y: y + d * 0.02, w: d, h: d, size: d * 19, color: color || 'FFFFFF', bold: true, align: 'center', valign: 'middle' });
  }
  function pptCard(s, o) {
    pptBox(s, { x: o.x, y: o.y, w: o.w, h: o.h, fill: o.fill || 'FFFFFF', line: o.line || P.line, round: true, radius: o.radius, lw: o.lw });
    if (o.accent) pptBox(s, { x: o.x, y: o.y + 0.035, w: 0.055, h: o.h - 0.07, fill: o.accent, round: true, radius: 0.027 });
  }
  function pptHeader(s, o) {
    pptBox(s, { x: 0, y: 0, w: 10, h: 0.66, fill: 'FFFFFF' });
    pptTxt(s, o.lesson, { fitSize: 1, x: 0.42, y: 0.085, w: 7.7, h: 0.19, size: 7.5, color: P.orange, bold: true, spacing: 0.6 });
    pptTxt(s, o.title || '', { fitSize: 1, x: 0.42, y: 0.265, w: 7.85, h: 0.32, size: 15, bold: true, color: P.navy });
    pptBox(s, { x: 8.42, y: 0.165, w: 1.16, h: 0.30, fill: P.navy, round: true, radius: 0.15 });
    pptTxt(s, o.idx + ' / ' + o.total, { x: 8.42, y: 0.165, w: 1.16, h: 0.30, size: 8.5, color: 'FFFFFF', bold: true, align: 'center', valign: 'middle' });
    pptBox(s, { x: 0, y: 0.655, w: 10, h: 0.012, fill: P.line });
    pptBox(s, { x: 0.42, y: 0.638, w: 0.66, h: 0.05, fill: P.orange });
  }
  function pptFooter(s, page) {
    pptBox(s, { x: 0, y: 5.40, w: 10, h: 0.008, fill: P.line });
    pptTxt(s, 'K HSE insight HUB 온라인 안전보건교육', { x: 0.42, y: 5.44, w: 6.2, h: 0.17, size: 6.8, color: '94A3B8' });
    pptTxt(s, String(page), { x: 9.0, y: 5.44, w: 0.58, h: 0.17, size: 6.8, color: '94A3B8', align: 'right' });
  }
  /* 표 셀 줄바꿈 — 뷰어(파워포인트·LibreOffice)에 따라 표 셀 자동 줄바꿈이 다르게 처리되므로
     셀 폭에 맞춰 줄을 직접 나누고 개행으로 넣는다(넘침·잘림 없이 같은 모양으로 보이게). */
  function pptWrap(txt, n) {
    var s1 = String(txt == null ? '' : txt).replace(/\s+/g, ' ').trim();
    var out = [];
    while (s1.length > n) {
      var cut = s1.lastIndexOf(' ', n);
      if (cut < Math.floor(n * 0.6)) cut = n;
      out.push(s1.slice(0, cut).trim());
      s1 = s1.slice(cut).trim();
    }
    if (s1) out.push(s1);
    return out;
  }

  /* 표 한 페이지에 실제로 들어가는 행 수(높이 기준) — 행을 조용히 잘라 버리지 않기 위한 계산. */
  function pptRowsThatFit(o, rowH) {
    var avail = Y1 - o.y - 0.16;
    return Math.max(1, Math.floor(avail / Math.max(0.16, rowH)) - 1);
  }

  function pptTable(s, o) {
    var maxRows = o.maxRows || 7;
    var maxLines = o.maxLines || 2;
    var size = o.size || 8.2, rowH = o.rowH || 0.28;
    var all = o.rows || [];
    var limit = Math.max(maxRows, pptRowsThatFit(o, rowH));
    /* 9행 이상처럼 한 장에 다 들어가지 않는 표는 (계속) 슬라이드로 나눠 그린다.
       나눌 수 없는 자리(cont 없음)에서는 행을 버리지 않고 행 높이를 줄여 전부 그린다. */
    if (all.length > limit && typeof o.cont === 'function') {
      var first = all.slice(0, limit), rest = all.slice(limit);
      var o1 = {}; for (var k1 in o) o1[k1] = o[k1];
      o1.rows = first; o1.cont = null;
      pptTable(s, o1);
      var nextSlide = o.cont(first.length);
      var o2 = {}; for (var k2 in o) o2[k2] = o[k2];
      o2.rows = rest;
      o2.rowH = Math.max(0.22, Math.min(rowH, (Y1 - o.y - 0.16) / (rest.length + 1)));
      pptTable(nextSlide, o2);
      return;
    }
    var body = all.length > limit ? all : all.slice(0, limit);
    if (all.length > limit) rowH = Math.max(0.16, Math.min(rowH, (Y1 - o.y - 0.10) / (body.length + 1)));
    var cells = [o.head].concat(body);
    function linesAt(txt, ci, pt) { return pptWrap(txt, pptPerLine(o.colW[ci] - 0.05, pt)).length; }
    /* 셀이 잘리거나 넘치지 않도록, 표 전체에서 가장 긴 셀이 maxLines 안에 들어오는 크기를 고른다. */
    function worst(pt) {
      var m = 1;
      cells.forEach(function (r) {
        r.forEach(function (c2, ci) {
          if (c2 == null || c2 === '') return;
          m = Math.max(m, linesAt(String(c2), ci, pt));
        });
      });
      return m;
    }
    while (size > 5.4 && (worst(size) > maxLines || worst(size) * size * 1.16 / 72 > rowH * maxLines)) {
      size = Math.round((size - 0.2) * 10) / 10;
    }
    var head = o.head.map(function (h, i) {
      return { text: pptWrap(pptClean(h), pptPerLine(o.colW[i] - 0.05, size)).join('\n'),
               options: { bold: true, color: 'FFFFFF', fill: { color: o.headFill || P.navy }, fontSize: size, align: 'left', valign: 'middle' } };
    });
    var rows = [head];
    body.forEach(function (r, ri) {
      rows.push(r.map(function (c2, ci) {
        return {
          text: pptWrap(pptClean(c2), pptPerLine(o.colW[ci] - 0.05, size)).join('\n'),
          options: {
            color: o.bodyColor || P.slate, fontSize: size, bold: !!(o.boldCol && ci === o.boldCol),
            fill: { color: ri % 2 === 1 ? P.soft : 'FFFFFF' }, valign: 'middle'
          }
        };
      }));
    });
    s.addTable(rows, {
      x: o.x, y: o.y, w: o.w, colW: o.colW, rowH: rowH,
      fontFace: PPT_FONT, border: { type: 'solid', pt: 0.5, color: P.line },
      margin: 1.5, valign: 'middle', autoPage: false
    });
  }

  function pptBulletBlock(s, items, o) {
    var list = (items || []).slice(0, o.max || 5).map(function (t) { return pptClean(t); });
    if (!list.length) return;
    var gap = o.gap == null ? 3 : o.gap;
    var size = pptFitBlockSize(list, o.w, o.h, o.size || 9.5, 1.12, gap);
    var txt = list.map(function (t) {
      return { text: t, options: { bullet: { code: '25AA' }, breakLine: true, paraSpaceAfter: gap } };
    });
    s.addText(txt, {
      x: o.x, y: o.y, w: o.w, h: o.h, fontFace: PPT_FONT, fontSize: size,
      color: o.color || P.slate, valign: 'top', margin: 0, lineSpacingMultiple: 1.12, fit: 'shrink'
    });
  }

  /* 슬라이드 보조 시각자료(사진·도해) — 비율 유지(contain)로 넣는다. */
  function pptVisual(s, x, y, w, h, vis) {
    pptBox(s, { x: x, y: y, w: w, h: h, fill: 'FFFFFF', line: P.line, round: true, radius: 0.06 });
    if (!vis || !vis.data) {
      pptTxt(s, '시각자료를 불러오지 못했습니다.', { x: x, y: y + h / 2 - 0.10, w: w, h: 0.20, size: 7.5, color: P.muted, align: 'center', valign: 'middle' });
      return;
    }
    var head = (vis.type === 'img' && vis.label) ? 0.22 : 0;
    if (head) {
      pptBox(s, { x: x, y: y, w: w, h: head, fill: P.soft, round: true, radius: 0.06 });
      pptTxt(s, vis.label, { fitSize: 1, x: x + 0.10, y: y + 0.035, w: w - 0.20, h: 0.15, size: 6.6, color: P.navy, bold: true });
    }
    var iw = w - 0.10, ih = h - head - 0.10;
    s.addImage({ data: vis.data, x: x + 0.05, y: y + head + 0.05, w: iw, h: ih, sizing: { type: 'contain', w: iw, h: ih } });
  }

  function pptImgFrame(s, x, y, w, h, color) {
    var c = color || P.orange, L = 0.20, t = 0.05;
    [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]].forEach(function (p) {
      pptBox(s, { x: p[2] > 0 ? p[0] : p[0] - L, y: p[1], w: L, h: t, fill: c });
      pptBox(s, { x: p[2] > 0 ? p[0] : p[0] - t, y: p[3] > 0 ? p[1] : p[1] - L, w: t, h: L, fill: c });
    });
  }

  /* ---- 슬라이드 레이아웃 ---- */
  var Y0 = 0.78, Y1 = 5.30, CW = 9.16, CX = 0.42;

  function pptCover(pptx, ctx) {
    var c = ctx.course, s = pptx.addSlide();
    s.background = { color: P.navy };
    pptBox(s, { x: 0, y: 0, w: 10, h: 0.09, fill: P.orange });
    pptTxt(s, 'K HSE insight HUB · SAFETY EDUCATION', { x: 0.42, y: 0.52, w: 6.0, h: 0.24, size: 8.5, color: P.amber, bold: true, spacing: 2.2 });
    pptTxt(s, '안전보건교육 교안', { x: 0.42, y: 0.86, w: 5.2, h: 0.30, size: 12.5, color: 'CBD5E1', spacing: 1.2 });
    var titleTxt = String(ctx.label || c.title || '');
    var titleSize = titleTxt.length > 26 ? 21 : (titleTxt.length > 18 ? 25 : 30);
    pptTxt(s, titleTxt, { fitSize: 1, minSize: 16, x: 0.42, y: 1.28, w: 5.55, h: 1.30, size: titleSize, bold: true, color: 'FFFFFF', lsm: 1.05 });
    pptBox(s, { x: 0.42, y: 2.62, w: 1.10, h: 0.05, fill: P.orange });
    pptTxt(s, ctx.subtitle || c.short || '', { fitSize: 1, x: 0.42, y: 2.18, w: 5.4, h: 0.40, size: 10, color: 'E2E8F0' });

    var badges = [
      '법정 ' + (c.hours || 8) + '시간',
      ctx.lessonCount + '교시',
      '교시당 15슬라이드'
    ];
    var bx = 0.42;
    badges.forEach(function (t) {
      var w = 0.24 + t.length * 0.104;
      pptBox(s, { x: bx, y: 2.74, w: w, h: 0.30, fill: '1E293B', line: P.orange, round: true, radius: 0.06 });
      pptTxt(s, t, { x: bx, y: 2.74, w: w, h: 0.30, size: 8.5, color: 'FFFFFF', bold: true, align: 'center', valign: 'middle' });
      bx += w + 0.10;
    });
    pptTxt(s, '근거 · 산업안전보건법 제29조 · 시행규칙 제26조 및 별표 4·5', { x: 0.42, y: 3.22, w: 5.5, h: 0.24, size: 8.5, color: '94A3B8' });
    pptTxt(s, '본 교안은 K HSE insight HUB 자체 온라인 안전보건교육 자료입니다. 법정 교육기관 지정·위탁 과정이 아니며, 회사 공식 이수 증빙은 사내 절차로 발급합니다.', { x: 0.42, y: 3.62, w: 5.45, h: 0.62, size: 7.5, color: '94A3B8', lsm: 1.2 });
    pptTxt(s, '생성일 ' + new Date().toISOString().slice(0, 10) + ' · 발표자 노트에 강사 해설 수록', { x: 0.42, y: 4.36, w: 5.5, h: 0.22, size: 7.5, color: '64748B' });

    /* 우측 현장 이미지 — 오렌지 프레임 + 둥근 모서리 */
    var img = ctx.coverImage;
    var ix = 6.06, iy = 1.30, iw = 3.50, ih = iw * 9 / 16;
    if (img) {
      pptBox(s, { x: ix, y: iy, w: iw, h: ih, fill: '1E293B' });
      s.addImage({ data: img, x: ix, y: iy, w: iw, h: ih, sizing: { type: 'contain', w: iw, h: ih } });
    } else {
      pptBox(s, { x: ix, y: iy, w: iw, h: ih, fill: '1E293B', line: '334155' });
      pptTxt(s, '현장 이미지', { x: ix, y: iy + ih / 2 - 0.12, w: iw, h: 0.24, size: 9, color: '64748B', align: 'center' });
    }
    pptImgFrame(s, ix - 0.07, iy - 0.07, iw + 0.14, ih + 0.14);
    pptTxt(s, ctx.coverCaption || '', { fitSize: 1, x: ix, y: iy + ih + 0.18, w: iw, h: 0.38, size: 7.2, color: '94A3B8', align: 'center', lsm: 1.1 });
    s.addNotes('교안 표지. 과정명·법정 교육시간·근거·자체 교육 고지를 확인한다.');
    return s;
  }

  function pptSection(pptx, ctx, L) {
    var s = pptx.addSlide();
    s.background = { color: P.navy2 };
    pptBox(s, { x: 0, y: 0, w: 10, h: 0.09, fill: P.orange });
    pptTxt(s, String(ctx.no).padStart(2, '0'), { x: 7.05, y: 0.70, w: 2.6, h: 2.6, size: 150, bold: true, color: '334155', align: 'right' });
    pptTxt(s, '제' + ctx.no + '교시', { x: 0.62, y: 1.22, w: 6.6, h: 0.50, size: 30, bold: true, color: P.orange });
    pptTxt(s, ctx.lessonTitle || '', { fitSize: 1, x: 0.62, y: 1.76, w: 6.2, h: 1.05, size: 21, bold: true, color: 'FFFFFF', lsm: 1.1 });
    pptBox(s, { x: 0.62, y: 2.95, w: 0.60, h: 0.045, fill: P.orange });
    var goals = (((L.module || {}).slides || [])[0] || {}).board || {};
    var gl = (goals.goals || []).slice(0, 3);
    if (gl.length) {
      var gx = 0.62, gy = 3.02, gw = 5.10, gh = 0.52 + gl.length * 0.33;
      pptBox(s, { x: gx, y: gy, w: gw, h: gh, fill: 'FFFFFF', tr: 92, line: '475569', round: true, radius: 0.08 });
      pptTxt(s, '이 교시 학습 목표', { x: gx + 0.18, y: gy + 0.12, w: gw - 0.36, h: 0.22, size: 8, color: P.amber, bold: true, spacing: 0.8 });
      var glText = gl.map(function (g, i) { return (i + 1) + '. ' + pptClean(g); });
      var glSize = pptFitBlockSize(glText, gw - 0.36, gh - 0.48, 9, 1.2, 7);
      var items = glText.map(function (t) {
        return { text: t, options: { breakLine: true, paraSpaceAfter: 7 } };
      });
      s.addText(items, { x: gx + 0.18, y: gy + 0.38, w: gw - 0.36, h: gh - 0.48, fontFace: PPT_FONT, fontSize: glSize, color: 'E2E8F0', margin: 0, lineSpacingMultiple: 1.2, fit: 'shrink' });
    }
    var qmetaSec = quizMetaFromModules([L.module]);
    pptTxt(s, (ctx.courseName || '') + ' · 15슬라이드 · 약 50분 · 확인 퀴즈 ' + (qmetaSec.n || '') + '문항', { x: 0.62, y: 4.98, w: 6.2, h: 0.26, size: 8.5, color: '94A3B8' });
    pptTxt(s, ctx.courseName || '', { x: 0.62, y: 0.52, w: 5.8, h: 0.26, size: 8.5, color: '64748B', spacing: 0.8 });
    s.addNotes('교시 구분 슬라이드. 이 교시의 학습 목표와 순서를 안내한다.');
    return s;
  }

  /* 1. 오리엔테이션 */
  function pptOrient(s, b, ctx) {
    var goals = (b.goals || []).slice(0, 4);
    var gw = (CW - 0.16) / 2, gh = 0.80;
    pptTxt(s, '학습 목표', { x: CX, y: Y0 - 0.02, w: 3.0, h: 0.22, size: 8.8, color: P.navy, bold: true });
    goals.forEach(function (g, i) {
      var x = CX + (i % 2) * (gw + 0.16), y = Y0 + 0.26 + Math.floor(i / 2) * (gh + 0.12);
      pptCard(s, { x: x, y: y, w: gw, h: gh, fill: 'FFFFFF', line: P.line, accent: P.orange });
      pptBadge(s, x + 0.16, y + (gh - 0.30) / 2, 0.30, i + 1, P.orange);
      pptTxt(s, g, { fitSize: 1, x: x + 0.54, y: y + 0.10, w: gw - 0.66, h: gh - 0.20, size: 9, color: P.slate, lsm: 1.16, valign: 'middle' });
    });
    var wy = Y0 + 0.26 + 2 * gh + 0.12 + 0.20;
    pptCard(s, { x: CX, y: wy, w: CW, h: 0.86, fill: P.soft, line: P.line, accent: P.navy });
    pptTxt(s, '왜 이 교시를 배우나', { x: CX + 0.18, y: wy + 0.10, w: 1.85, h: 0.22, size: 8.4, color: P.navy, bold: true });
    pptBulletBlock(s, (b.why || []).slice(0, 3), { x: CX + 1.95, y: wy + 0.08, w: CW - 2.12, h: 0.70, size: 7.8, lines: 2, max: 3, gap: 2 });
    var ry = wy + 0.98;
    pptTxt(s, '이 교시 15단계 로드맵', { x: CX, y: ry, w: 4.0, h: 0.20, size: 8.4, color: P.navy, bold: true });
    var items = (b.roadmap || []).slice(0, 15);
    var cols = 5, cw2 = (CW - 0.10 * (cols - 1)) / cols, ch2 = 0.32;
    items.forEach(function (t, i) {
      var cx2 = CX + (i % cols) * (cw2 + 0.10), cy2 = ry + 0.24 + Math.floor(i / cols) * (ch2 + 0.055);
      var first = i === 0;
      pptBox(s, { x: cx2, y: cy2, w: cw2, h: ch2, fill: first ? 'FFF7ED' : P.soft, line: first ? P.amberLine : P.line, round: true, radius: 0.04 });
      pptTxt(s, (i + 1) + '. ' + t, { fitSize: 1, x: cx2 + 0.05, y: cy2 + 0.02, w: cw2 - 0.10, h: ch2 - 0.04, size: 6.2, color: first ? P.amberText : P.muted, bold: first, valign: 'middle', lsm: 1.0 });
    });
  }

  /* 2. 법령 */
  function pptLaw(s, b, ctx) {
    if (b.lead) pptTxt(s, b.lead, { fitSize: 1, x: CX, y: Y0, w: CW, h: 0.42, size: 8.6, color: P.muted, lsm: 1.15 });
    var all = (b.articles || []);
    var top = Y0 + (b.lead ? 0.48 : 0);
    var hasSan = !!b.sanction, hasNote = !!b.note;
    var bottom = Y1 - (hasSan ? 0.58 : 0) - (hasNote ? 0.30 : 0);

    /* 조문이 4개면 2×2 배치 — 세로 4단은 카드 높이가 0.74in까지 줄어 본문이 잘린다.
       4번째 조문(§111 제공 등)이 통째로 빠지지 않도록 네 개를 모두 담는다. */
    if (all.length === 4) {
      var gw = (CW - 0.16) / 2, gh = (bottom - top - 0.10) / 2;
      all.forEach(function (a, i) {
        var x = CX + (i % 2) * (gw + 0.16), y = top + Math.floor(i / 2) * (gh + 0.10);
        pptCard(s, { x: x, y: y, w: gw, h: gh, fill: 'FFFFFF', line: P.line, accent: P.navy });
        pptTxt(s, a.cite, { fitSize: 1, x: x + 0.16, y: y + 0.07, w: gw - 0.32, h: 0.22, size: 9.6, bold: true, color: P.navy });
        pptTxt(s, a.text || '', { fitSize: 1, x: x + 0.16, y: y + 0.28, w: gw - 0.32, h: Math.max(0.30, gh - 0.90), size: 7.9, color: P.slate, lsm: 1.12 });
        if (a.point) {
          /* 현장 적용 문장은 3줄까지 — 2줄로 제한하면 "…"로 문장이 끊긴다. */
          var py = y + gh - 0.62;
          pptBox(s, { x: x + 0.16, y: py, w: gw - 0.32, h: 0.56, fill: P.amberSoft, round: true, radius: 0.04 });
          pptTxt(s, '현장 적용 · ' + a.point, { fitSize: 1, x: x + 0.24, y: py + 0.045, w: gw - 0.44, h: 0.48, size: 7.1, color: P.amberText, bold: true, lsm: 1.1 });
        }
      });
    } else {
      var arts = all.slice(0, 3);
      var gap = 0.10, hh = (bottom - top - gap * (arts.length - 1)) / Math.max(1, arts.length);
      arts.forEach(function (a, i) {
        var y = top + i * (hh + gap);
        pptCard(s, { x: CX, y: y, w: CW, h: hh, fill: 'FFFFFF', line: P.line, accent: P.navy });
        pptTxt(s, a.cite, { fitSize: 1, x: CX + 0.18, y: y + 0.08, w: CW - 0.36, h: 0.22, size: 10, bold: true, color: P.navy });
        pptTxt(s, a.text || '', { fitSize: 1, x: CX + 0.18, y: y + 0.30, w: CW - 0.36, h: Math.max(0.18, hh - 0.78), size: 8.2, color: P.slate, lsm: 1.12 });
        if (a.point) {
          var py = y + hh - 0.46;
          pptBox(s, { x: CX + 0.18, y: py, w: CW - 0.36, h: 0.40, fill: P.amberSoft, round: true, radius: 0.04 });
          pptTxt(s, '현장 적용 · ' + a.point, { fitSize: 1, x: CX + 0.28, y: py + 0.04, w: CW - 0.50, h: 0.34, size: 7.6, color: P.amberText, bold: true });
        }
      });
    }
    var sy = bottom + 0.10;
    if (hasSan) {
      pptCard(s, { x: CX, y: sy, w: CW, h: 0.46, fill: P.redSoft, line: P.redLine, accent: P.red });
      pptTxt(s, '위반 시 법적 쟁점 · ' + b.sanction, { fitSize: 1, x: CX + 0.20, y: sy + 0.05, w: CW - 0.40, h: 0.36, size: 7.8, color: P.redText, lsm: 1.1 });
      sy += 0.54;
    }
    if (hasNote) pptTxt(s, b.note, { fitSize: 1, x: CX, y: Math.min(sy, Y1 - 0.26), w: CW, h: 0.26, size: 6.8, color: '94A3B8', lsm: 1.02 });
  }

  /* 3. 기술기준 표 */
  function pptTech(s, b, ctx) {
    if (b.lead) pptTxt(s, b.lead, { fitSize: 1, x: CX, y: Y0, w: CW, h: 0.40, size: 8.6, color: P.muted, lsm: 1.15 });
    var top = Y0 + (b.lead ? 0.46 : 0);
    var rows = (b.criteria || []).slice(0, 6);
    var hasGuides = !!(b.guides && b.guides.length), hasNote = !!b.note;
    var rowH = Math.min(0.46, (Y1 - top - 0.30) / Math.max(1, rows.length));
    var blockH = rowH * (rows.length + 1) + (hasGuides ? 0.44 : 0) + (hasNote ? 0.24 : 0);
    var shift = Math.max(0, Math.min(0.45, (Y1 - top - blockH) / 3));
    top += shift;
    pptTable(s, {
      x: CX, y: top, w: CW, colW: [2.05, 4.55, 2.56], size: 8.8, rowH: rowH,
      head: ['항목', '기준·수치', '근거'], rows: rows.map(function (c) { return [c.k, c.v, c.b]; }), boldCol: 0, maxLines: 2
    });
    var gy = top + rowH * (rows.length + 1) + 0.16;
    if (hasGuides) {
      pptTxt(s, 'KOSHA GUIDE (기술지침)', { x: CX, y: gy, w: 2.2, h: 0.22, size: 8, color: P.sky, bold: true });
      var gx = CX + 2.10;
      b.guides.slice(0, 4).forEach(function (g) {
        var t = g.code + ' · ' + (g.use || '');
        var w = Math.min(2.2, 0.30 + t.length * 0.075);
        if (gx + w > CX + CW) return;
        pptBox(s, { x: gx, y: gy - 0.07, w: w, h: 0.38, fill: P.blueSoft, line: P.blueLine, round: true, radius: 0.05 });
        pptTxt(s, t, { fitSize: 1, x: gx + 0.06, y: gy - 0.04, w: w - 0.12, h: 0.32, size: 7.2, color: P.blueText, bold: true, valign: 'middle' });
        gx += w + 0.08;
      });
      gy += 0.40;
    }
    if (hasNote) pptTxt(s, b.note, { fitSize: 1, x: CX, y: Math.min(gy + 0.02, Y1 - 0.32), w: CW, h: 0.30, size: 7, color: '94A3B8', lsm: 1.05 });
  }

  /* 4. 현장 사진 + 핵심 포인트 카드 */
  function pptScene(s, b, ctx) {
    var iw = 4.55, ih = iw * 9 / 16;
    if (ctx.image) {
      pptBox(s, { x: CX, y: Y0, w: iw, h: ih, fill: P.soft });
      s.addImage({ data: ctx.image, x: CX, y: Y0, w: iw, h: ih, sizing: { type: 'contain', w: iw, h: ih } });
    } else {
      pptBox(s, { x: CX, y: Y0, w: iw, h: ih, fill: P.soft, line: P.line });
    }
    pptImgFrame(s, CX - 0.06, Y0 - 0.06, iw + 0.12, ih + 0.12);
    pptTxt(s, b.caption || '', { fitSize: 1, x: CX, y: Y0 + ih + 0.10, w: iw, h: 0.34, size: 7.4, color: P.muted, lsm: 1.1 });
    /* 좌측 하단: 설비·구역 구성 */
    var comps = (b.components || []).slice(0, 5);
    if (comps.length) {
      var cy = Y0 + ih + 0.48;
      pptTxt(s, '설비·구역 구성', { x: CX, y: cy, w: iw, h: 0.20, size: 8, color: P.navy, bold: true });
      comps.forEach(function (cmp2, i) {
        var y = cy + 0.24 + i * 0.27;
        pptBox(s, { x: CX, y: y, w: iw, h: 0.24, fill: i % 2 ? 'FFFFFF' : P.soft, line: P.line, round: true, radius: 0.04 });
        pptTxt(s, cmp2.n, { fitSize: 1, x: CX + 0.08, y: y + 0.02, w: 1.5, h: 0.20, size: 7.4, color: P.navy, bold: true, valign: 'middle' });
        pptTxt(s, cmp2.k, { fitSize: 1, x: CX + 1.62, y: y + 0.02, w: iw - 1.70, h: 0.20, size: 7.4, color: P.red, valign: 'middle' });
      });
    }
    /* 우측: 핵심 포인트 카드 */
    var px = CX + iw + 0.22, pw = CW - iw - 0.22;
    pptTxt(s, '이 장면에서 볼 것', { x: px, y: Y0, w: pw, h: 0.22, size: 9, color: P.navy, bold: true });
    var pts = (b.points || []).slice(0, 4);
    var ph = (Y1 - Y0 - 0.30 - 0.10 * (pts.length - 1)) / Math.max(1, pts.length);
    pts.forEach(function (p, i) {
      var y = Y0 + 0.30 + i * (ph + 0.10);
      pptCard(s, { x: px, y: y, w: pw, h: ph, fill: 'FFFFFF', line: P.line, accent: P.orange });
      pptBadge(s, px + 0.14, y + 0.13, 0.26, i + 1, '1E293B');
      pptTxt(s, p, { fitSize: 1, x: px + 0.48, y: y + 0.10, w: pw - 0.60, h: ph - 0.20, size: 8.6, color: P.slate, lsm: 1.15 });
    });
  }

  /* 5. 위험 메커니즘 ① */
  function pptMech1(s, b, ctx) {
    if (b.lead) pptTxt(s, b.lead, { fitSize: 1, x: CX, y: Y0, w: CW, h: 0.38, size: 8.6, color: P.muted, lsm: 1.15 });
    var items = (b.items || []).slice(0, 3);
    var hasChain = !!(b.chain && b.chain.length);
    var top = Y0 + (b.lead ? 0.44 : 0);
    var bottom = Y1 - (hasChain ? 0.56 : 0);
    var gap = 0.13, hh = Math.min(1.55, (bottom - top - gap * (items.length - 1)) / Math.max(1, items.length));
    items.forEach(function (it, i) {
      var y = top + i * (hh + gap);
      pptCard(s, { x: CX, y: y, w: CW, h: hh, fill: 'FFFFFF', line: P.line, accent: P.red });
      pptBadge(s, CX + 0.18, y + 0.18, 0.32, i + 1, P.red);
      pptTxt(s, it.n, { fitSize: 1, x: CX + 0.60, y: y + 0.16, w: CW - 2.30, h: 0.26, size: 10.5, bold: true, color: P.navy });
      pptTxt(s, it.body, { fitSize: 1, x: CX + 0.60, y: y + 0.46, w: CW - 2.30, h: hh - 0.58, size: 8.6, color: P.slate, lsm: 1.16 });
      var tw = 1.46, th = Math.min(1.00, hh - 0.30);
      var ty = y + (hh - th) / 2;
      pptBox(s, { x: CX + CW - tw - 0.16, y: ty, w: tw, h: th, fill: P.amberSoft, line: P.amberLine, round: true, radius: 0.06 });
      pptTxt(s, '관리 기준', { x: CX + CW - tw - 0.10, y: ty + 0.08, w: tw - 0.12, h: 0.18, size: 6.8, color: P.amberText, bold: true, align: 'center' });
      pptTxt(s, it.threshold, { fitSize: 1, x: CX + CW - tw - 0.10, y: ty + 0.30, w: tw - 0.12, h: th - 0.36, size: 7.6, color: P.amberText, align: 'center', lsm: 1.12 });
    });
    if (hasChain) {
      var cy = Y1 - 0.44;
      var its = b.chain.slice(0, 6);
      var step = CW / its.length;
      its.forEach(function (t, i) {
        var x = CX + i * step;
        pptBox(s, { x: x, y: cy, w: step - 0.20, h: 0.36, fill: 'E2E8F0', round: true, radius: 0.05 });
        pptTxt(s, t, { fitSize: 1, x: x, y: cy + 0.06, w: step - 0.20, h: 0.24, size: 7.6, color: P.navy, bold: true, align: 'center', valign: 'middle' });
        if (i < its.length - 1) pptTxt(s, '→', { x: x + step - 0.21, y: cy + 0.05, w: 0.21, h: 0.24, size: 9, color: P.orange, bold: true, align: 'center' });
      });
    }
  }

  /* 6. 위험 메커니즘 ② — 인적/환경 2단 */
  function pptMech2(s, b, ctx) {
    if (b.lead) pptTxt(s, b.lead, { fitSize: 1, x: CX, y: Y0, w: CW, h: 0.38, size: 8.6, color: P.muted, lsm: 1.15 });
    var top = Y0 + (b.lead ? 0.44 : 0);
    var hasTrap = !!b.trap;
    var bottom = Y1 - (hasTrap ? 0.66 : 0);
    var colW = (CW - 0.16) / 2;
    var human = (b.human || []).slice(0, 4), env = (b.env || []).slice(0, 4);
    var rH = Math.min(0.46, (bottom - top - 0.26) / Math.max(1, Math.max(human.length, env.length)));
    var need = 0.26 + rH * (Math.max(human.length, env.length) + 1) + (hasTrap ? 0.70 : 0);
    top += Math.max(0, Math.min(0.40, (Y1 - top - need) / 3));
    pptTxt(s, '인적 오류 요인', { x: CX, y: top, w: colW, h: 0.22, size: 9, color: P.red, bold: true });
    pptTable(s, { x: CX, y: top + 0.26, w: colW, colW: [1.45, colW - 1.45], size: 7.8, headFill: P.red, rowH: rH, head: ['요인', '현장 양상'], rows: human.map(function (x) { return [x.f, x.b]; }), boldCol: 0, maxLines: 2 });
    var rx = CX + colW + 0.16;
    pptTxt(s, '작업환경 악화 요인', { x: rx, y: top, w: colW, h: 0.22, size: 9, color: P.blue, bold: true });
    pptTable(s, { x: rx, y: top + 0.26, w: colW, colW: [1.45, colW - 1.45], size: 7.8, headFill: P.blue, rowH: rH, head: ['요인', '영향'], rows: env.map(function (x) { return [x.f, x.b]; }), boldCol: 0, maxLines: 2 });
    if (hasTrap) {
      var ty = Math.min(Y1 - 0.56, top + 0.26 + rH * (Math.max(human.length, env.length) + 1) + 0.18);
      pptCard(s, { x: CX, y: ty, w: CW, h: 0.52, fill: P.amberSoft, line: P.amberLine, accent: P.amber });
      pptTxt(s, '함정 · ' + b.trap, { fitSize: 1, x: CX + 0.20, y: ty + 0.07, w: CW - 0.40, h: 0.38, size: 8, color: P.amberText, lsm: 1.12 });
    }
  }

  /* 도해 없이 표만 있는 슬라이드 — 표를 전폭으로 그리고 하단에 해설 불릿을 둔다.
     행이 많아 한 장에 다 들어가지 않으면 (계속) 슬라이드로 나눠 그린다(행 누락 방지). */
  function pptWideTable(s, b, table, ctx) {
    if (b.lead) pptTxt(s, b.lead, { fitSize: 1, x: CX, y: Y0, w: CW, h: 0.34, size: 8.4, color: P.muted, lsm: 1.15 });
    var top = Y0 + (b.lead ? 0.40 : 0.12);
    var head = table.head || [], rows = (table.rows || []);
    var ox = (head[1] || '').indexOf('정답') >= 0;
    var colW = ox ? [3.45, 0.62, 1.45, 3.64] : [1.55, 1.55, 3.70, 2.36];
    if (head.length !== colW.length) colW = head.map(function () { return CW / head.length; });
    var bl = (b.bullets || []).slice(0, 2);
    var noteH = bl.length ? 0.44 : 0;
    var bodyH = Y1 - top - 0.12 - noteH;
    /* 한 페이지에 8행까지, 행 높이가 0.30in 아래로 내려가지 않게 나눈다. */
    var perPage = Math.max(1, Math.min(8, Math.floor(bodyH / 0.30) - 1));
    var pages = [];
    for (var i = 0; i < Math.max(1, rows.length); i += perPage) pages.push(rows.slice(i, i + perPage));
    if (!pages.length) pages = [[]];
    var slide = s;
    pages.forEach(function (pageRows, pi) {
      if (pi > 0) slide = ctx && ctx.cont ? ctx.cont('(계속)') : s;
      var last = pi === pages.length - 1;
      var rowH = Math.min(0.46, (Y1 - top - 0.12 - (last ? noteH : 0)) / Math.max(1, pageRows.length + 1));
      pptTable(slide, { x: CX, y: top, w: CW, colW: colW, size: 8.0, rowH: rowH, head: head,
                        rows: pageRows, boldCol: 0, maxLines: 3, maxRows: pageRows.length });
      if (last && bl.length) {
        var by = top + rowH * (pageRows.length + 1) + 0.10;
        pptCard(slide, { x: CX, y: by, w: CW, h: 0.38, fill: P.amberSoft, line: P.amberLine, accent: P.amber });
        pptBulletBlock(slide, bl, { x: CX + 0.20, y: by + 0.06, w: CW - 0.40, h: 0.28, size: 7.4, max: 2, gap: 1 });
      }
    });
  }

  /* 7. 도해 + 핵심 수치 */
  function pptDiagram(s, b, ctx) {
    var dw = 5.50, dh = dw * 2 / 5;
    var wideTable = b.table || { head: [], rows: [] };
    /* 도해가 없고 3열 이상 표가 있으면(법령 과정 5대 의무·주기·OX 표 등)
       빈 도해 자리에 '도해를 불러오지 못했습니다'를 띄우지 않고 표를 전폭으로 그린다. */
    if (!ctx.diagram && (wideTable.head || []).length >= 3) {
      pptWideTable(s, b, wideTable, ctx);
      return;
    }
    if (ctx.diagram) s.addImage({ data: ctx.diagram, x: CX, y: Y0, w: dw, h: dh, sizing: { type: 'contain', w: dw, h: dh } });
    else {
      pptBox(s, { x: CX, y: Y0, w: dw, h: dh, fill: P.soft, line: P.line });
      pptTxt(s, '도해를 불러오지 못했습니다.', { x: CX, y: Y0 + dh / 2, w: dw, h: 0.3, size: 9, color: P.muted, align: 'center' });
    }
    var table = b.table || { head: [], rows: [] };
    var px = CX + dw + 0.24, pw = CW - dw - 0.24;
    pptTxt(s, '핵심 수치·한계 기준', { x: px, y: Y0 - 0.02, w: pw, h: 0.20, size: 8.6, color: P.navy, bold: true });
    var rows = (table.rows || []).slice(0, 4);
    var ch = Math.min(0.56, (dh - 0.26 - 0.08 * (rows.length - 1)) / Math.max(1, rows.length));
    rows.forEach(function (r, i) {
      var y = Y0 + 0.24 + i * (ch + 0.08);
      pptBox(s, { x: px, y: y, w: pw, h: ch, fill: i % 2 ? 'FFFFFF' : P.soft, line: P.line, round: true, radius: 0.05 });
      pptTxt(s, r[0], { fitSize: 1, x: px + 0.12, y: y + 0.05, w: pw - 0.24, h: 0.16, size: 6.8, color: P.muted, bold: true });
      pptTxt(s, r[1], { fitSize: 1, x: px + 0.12, y: y + 0.21, w: pw - 0.24, h: ch - 0.24, size: 8.4, color: P.navy, bold: true, lsm: 1.08 });
    });
    var by = Y0 + dh + 0.22;
    var bl = (b.bullets || []).slice(0, 3);
    if (bl.length) {
      var bw = (CW - 0.16 * (bl.length - 1)) / bl.length;
      bl.forEach(function (t, i) {
        var x = CX + i * (bw + 0.16);
        pptCard(s, { x: x, y: by, w: bw, h: 1.02, fill: 'FFFFFF', line: P.line, accent: P.sky });
        pptTxt(s, t, { fitSize: 1, x: x + 0.18, y: by + 0.12, w: bw - 0.32, h: 0.80, size: 8.2, color: P.slate, lsm: 1.16 });
      });
    }
    var ny = by + 1.14;
    if (ny < Y1 - 0.30) {
      pptBox(s, { x: CX, y: ny, w: CW, h: 0.36, fill: P.amberSoft, round: true, radius: 0.05 });
      pptTxt(s, '수치는 설비·물질·지반 조건에 따라 달라질 수 있습니다. 현장 설계값과 제조사 기준을 함께 확인하세요.', { x: CX + 0.16, y: ny + 0.08, w: CW - 0.32, h: 0.22, size: 7.4, color: P.amberText, valign: 'middle' });
    }
  }

  /* 8~10. 작업 전/중/후 — 체크리스트 표 + 시각자료·사이드 카드 */
  function pptWork(s, b, ctx) {
    var vis = ctx && ctx.vis;
    if (b.lead) pptTxt(s, b.lead, { fitSize: 1, x: CX, y: Y0, w: CW, h: 0.34, size: 8.4, color: P.muted, lsm: 1.15 });
    var top = Y0 + (b.lead ? 0.40 : 0);
    var tw = vis ? 5.30 : 6.05;
    var sideX = CX + tw + 0.18, sideW = CW - tw - 0.18;
    var rows = (b.rows || []).slice(0, 5);

    /* 오른쪽: 시각자료 + 종류별 카드 */
    var vh = 0;
    if (vis) {
      var want = vis.type === 'svg' ? sideW * 0.40 + 0.22 : sideW * 0.5625;
      vh = Math.min(want, 2.10);
      pptVisual(s, sideX, top, sideW, vh, vis);
      vh += 0.12;
    }
    var sides = [];
    if (b.stop) sides.push({ t: '즉시 중지 기준', color: P.red, fill: P.redSoft, line: P.redLine, items: b.stop });
    if (b.loto) sides.push({ t: '에너지 격리(LOTO)', color: P.orange, fill: P.amberSoft, line: P.amberLine, items: b.loto });
    if (b.permit) sides.push({ t: '허가 · TBM', color: P.green, fill: P.greenSoft, line: P.greenLine, items: b.permit });
    if (b.restore) sides.push({ t: '원상복구', color: P.green, fill: P.greenSoft, line: P.greenLine, items: b.restore });
    if (b.handover) sides.push({ t: '인계 사항', color: P.blue, fill: P.blueSoft, line: P.blueLine, items: b.handover });
    if (!sides.length && b.rules) sides.push({ t: '핵심 수칙', color: P.navy, fill: P.soft, line: P.line, items: b.rules });
    if (vis && sides.length > 2) sides = sides.slice(0, 2);      // 시각자료가 있으면 카드 2개로
    var cardsTop = top + vh, avail = Y1 - cardsTop, sg = 0.12;
    var wants = sides.map(function (x) { return 0.44 + Math.min(4, x.items.length) * 0.30; });
    if (sides.length === 1) wants = [avail];
    var sum = wants.reduce(function (a, c) { return a + c; }, 0) + sg * Math.max(0, sides.length - 1);
    var scale = sum > avail && sum > 0 ? avail / sum : 1;
    var sy = cardsTop;
    sides.forEach(function (card, ci) {
      var h = Math.max(0.52, wants[ci] * scale);
      if (sy + h > Y1) h = Math.max(0.40, Y1 - sy);
      var n = Math.min(card.items.length, vis ? 3 : 4);
      var step = Math.max(0.16, Math.min(0.40, (h - 0.44) / Math.max(1, n)));
      if (0.44 + step * n > h) n = Math.max(1, Math.floor((h - 0.44) / step));
      pptCard(s, { x: sideX, y: sy, w: sideW, h: h, fill: card.fill, line: card.line, accent: card.color });
      pptTxt(s, card.t, { fitSize: 1, x: sideX + 0.16, y: sy + 0.06, w: sideW - 0.28, h: 0.20, size: 8, color: card.color, bold: true });
      for (var k = 0; k < n; k++) {
        var y = sy + 0.30 + k * step;
        if (y + 0.16 > sy + h - 0.04) break;
        pptBadge(s, sideX + 0.14, y + 0.005, 0.17, k + 1, card.color);
        pptTxt(s, card.items[k], { fitSize: 1, x: sideX + 0.38, y: y - 0.015, w: sideW - 0.50, h: step - 0.02, size: 7.0, color: P.slate, lsm: 1.06 });
      }
      sy += h + sg;
    });

    /* 왼쪽: 체크리스트 표 (+ TBM) */
    var tbm = b.tbm || null;
    var leftH = Y1 - top - (tbm ? 0.86 : 0);
    var rowH = Math.max(0.26, Math.min(0.46, (leftH - 0.30) / Math.max(1, rows.length)));
    var blockH = rowH * (rows.length + 1) + (tbm ? 0.86 : 0);
    if (blockH < leftH) top += Math.min(0.20, (leftH - blockH) / 3);
    pptTable(s, {
      x: CX, y: top, w: tw, colW: vis ? [0.70, 1.58, 1.55, 1.47] : [0.85, 1.95, 1.80, 1.45],
      size: vis ? 7.2 : 7.6, rowH: rowH, head: ['단계', '확인 항목', '기준·방법', '불량·이상 시'],
      rows: rows, boldCol: 1, maxLines: 2, maxRows: 5
    });
    if (tbm) {
      var ty2 = top + rowH * (rows.length + 1) + 0.12;
      pptCard(s, { x: CX, y: ty2, w: tw, h: Math.min(0.74, Y1 - ty2), fill: P.blueSoft, line: P.blueLine, accent: P.blue });
      pptTxt(s, '오늘 TBM 전달사항', { x: CX + 0.14, y: ty2 + 0.06, w: tw - 0.28, h: 0.18, size: 7.4, color: P.blueText, bold: true });
      pptBulletBlock(s, tbm, { x: CX + 0.14, y: ty2 + 0.25, w: tw - 0.28, h: Math.min(0.42, Y1 - ty2 - 0.28), size: 7.0, lines: 1, max: 2, gap: 1 });
    }
  }

  /* 11. 보호구 */
  function pptPpe(s, b, ctx) {
    var vis = ctx && ctx.vis;
    if (b.lead) pptTxt(s, b.lead, { fitSize: 1, x: CX, y: Y0, w: CW, h: 0.34, size: 8.4, color: P.muted, lsm: 1.15 });
    var top = Y0 + (b.lead ? 0.38 : 0);
    var ppe = (b.ppe || []).slice(0, 5);
    var inst = (b.inst || []).slice(0, 3);
    var hasFit = !!(b.fit && b.fit.length);
    var rowH = Math.min(0.36, (vis ? 2.10 : 2.30) / Math.max(1, ppe.length + 1));
    pptTxt(s, '보호구 선정·점검', { x: CX, y: top, w: 4.0, h: 0.18, size: 8.2, color: P.navy, bold: true });
    pptTable(s, {
      x: CX, y: top + 0.20, w: CW, colW: [2.05, 4.55, 2.56], size: 8, rowH: rowH,
      head: ['보호구', '선정 기준', '점검'], rows: ppe.map(function (p) { return [p.n, p.s, p.c]; }), boldCol: 0, maxLines: 2
    });
    var y2 = top + 0.20 + rowH * (ppe.length + 1) + 0.16;
    var bottomAvail = Y1 - y2;
    if (vis) {
      var vw = 4.30;
      var vh = Math.min(vis.type === 'svg' ? vw * 0.40 + 0.22 : vw * 0.5625, bottomAvail);
      pptVisual(s, CX, y2, vw, vh, vis);
      var fx = CX + vw + 0.20, fw = CW - vw - 0.20;
      if (hasFit) {
        pptCard(s, { x: fx, y: y2, w: fw, h: Math.min(bottomAvail, 1.16), fill: P.greenSoft, line: P.greenLine, accent: P.green });
        pptTxt(s, '착용·점검 원칙', { x: fx + 0.16, y: y2 + 0.07, w: fw - 0.28, h: 0.18, size: 8, color: P.greenText, bold: true });
        pptBulletBlock(s, b.fit, { x: fx + 0.16, y: y2 + 0.27, w: fw - 0.28, h: 0.78, size: 7.0, lines: 1, max: 3, gap: 2 });
      }
      if (inst.length) {
        var iy = y2 + Math.min(bottomAvail, 1.16) + 0.10, ih2 = Math.max(0.26, Y1 - iy);
        pptTxt(s, '계측기', { x: fx, y: iy, w: fw, h: 0.16, size: 7.4, color: P.sky, bold: true });
        pptTxt(s, inst.map(function (p) { return p.n; }).join(' · '), { fitSize: 1, x: fx, y: iy + 0.16, w: fw, h: ih2 - 0.18, size: 7.2, color: P.slate, lsm: 1.1 });
      }
      return;
    }
    if (inst.length) {
      var iw = hasFit ? 4.70 : CW;
      pptTxt(s, '계측기 사용', { x: CX, y: y2, w: 3.0, h: 0.20, size: 8.4, color: P.sky, bold: true });
      pptTable(s, { x: CX, y: y2 + 0.22, w: iw, colW: [1.55, iw - 3.05, 1.50], size: 7.8, rowH: Math.min(0.30, (Y1 - y2 - 0.30) / (inst.length + 1)), head: ['계측기', '용도', '점검'], rows: inst.map(function (p) { return [p.n, p.u, p.c]; }), boldCol: 0, maxLines: 1 });
    }
    if (hasFit) {
      var fx2 = CX + 4.88, fw2 = CW - 4.88, fy = y2 + 0.02, fh = Y1 - fy;
      pptCard(s, { x: fx2, y: fy, w: fw2, h: fh, fill: P.greenSoft, line: P.greenLine, accent: P.green });
      pptTxt(s, '착용·점검 원칙', { x: fx2 + 0.18, y: fy + 0.09, w: fw2 - 0.30, h: 0.20, size: 8.4, color: P.greenText, bold: true });
      pptBulletBlock(s, b.fit, { x: fx2 + 0.18, y: fy + 0.33, w: fw2 - 0.30, h: fh - 0.42, size: 7.4, lines: 2, max: 4, gap: 3 });
    }
  }

  /* 12~13. 사고사례 — 좌(원인) / 우(대책·시각자료) 2단 */
  function pptCase(s, b, ctx) {
    var c = b.case || {};
    var vis = ctx && ctx.vis;
    var lw = 4.40, rx = CX + lw + 0.20, rw = CW - lw - 0.20;
    var CB = b.note ? Y1 - 0.22 : Y1;
    var vh = 0;
    if (vis) {
      vh = Math.min(vis.type === 'svg' ? rw * 0.40 + 0.22 : rw * 0.5625, 1.78);
      pptVisual(s, rx, Y0, rw, vh, vis);
      vh += 0.12;
    }
    var rTop = Y0 + vh;
    pptCard(s, { x: CX, y: Y0, w: lw, h: CB - Y0, fill: P.redSoft, line: P.redLine, accent: P.red });
    pptTxt(s, '사고 경과 · 직접 원인', { x: CX + 0.16, y: Y0 + 0.10, w: lw - 0.30, h: 0.20, size: 8.8, color: P.red, bold: true });
    pptTxt(s, c.t || c.title || '', { fitSize: 1, x: CX + 0.16, y: Y0 + 0.34, w: lw - 0.30, h: 0.22, size: 10, color: P.redText, bold: true });
    pptTxt(s, c.o || '', { fitSize: 1, x: CX + 0.16, y: Y0 + 0.60, w: lw - 0.30, h: 0.38, size: 8, color: P.slate, lsm: 1.12 });
    pptTxt(s, '직접 원인 · ' + (c.c || ''), { fitSize: 1, x: CX + 0.16, y: Y0 + 1.02, w: lw - 0.30, h: 0.38, size: 8, color: P.redText, bold: true, lsm: 1.12 });
    var why = (c.why || []).slice(0, 5);
    pptTxt(s, '5-Why 추적', { x: CX + 0.16, y: Y0 + 1.46, w: lw - 0.30, h: 0.20, size: 8.2, color: P.red, bold: true });
    var wy0 = Y0 + 1.70, wyMax = CB - 0.62;
    var wstep = Math.max(0.22, Math.min(0.34, (wyMax - wy0) / Math.max(1, why.length)));
    why.forEach(function (w, wi) {
      var y = wy0 + wi * wstep;
      if (y + 0.18 > wyMax) return;
      pptBadge(s, CX + 0.16, y + 0.01, 0.20, wi + 1, 'FFFFFF', P.red);
      pptTxt(s, w, { fitSize: 1, x: CX + 0.44, y: y - 0.01, w: lw - 0.58, h: wstep - 0.03, size: 7.4, color: P.slate, lsm: 1.06 });
    });
    if (c.l) {
      pptBox(s, { x: CX + 0.16, y: CB - 0.50, w: lw - 0.32, h: 0.38, fill: 'FFFFFF', line: P.redLine, round: true, radius: 0.05 });
      pptTxt(s, '교훈 · ' + c.l, { fitSize: 1, x: CX + 0.26, y: CB - 0.46, w: lw - 0.48, h: 0.32, size: 7.6, color: P.redText, bold: true });
    }

    if (b.controls) {
      pptCard(s, { x: rx, y: rTop, w: rw, h: CB - rTop, fill: P.greenSoft, line: P.greenLine, accent: P.green });
      pptTxt(s, '계층적 통제 — 위에서부터', { x: rx + 0.16, y: rTop + 0.09, w: rw - 0.30, h: 0.20, size: 8.6, color: P.greenText, bold: true });
      var cl = b.controls.slice(0, 5);
      var area = CB - rTop - 0.44;
      var step2 = area / Math.max(1, cl.length);
      cl.forEach(function (x, ci2) {
        var y = rTop + 0.40 + ci2 * step2;
        var hh = step2 - 0.05;
        pptBox(s, { x: rx + 0.16, y: y, w: rw - 0.32, h: hh, fill: 'FFFFFF', line: P.greenLine, round: true, radius: 0.05 });
        pptBox(s, { x: rx + 0.16, y: y, w: 0.78, h: hh, fill: ci2 < 2 ? P.green : 'A7F3D0', round: true, radius: 0.05 });
        pptTxt(s, x.lv, { fitSize: 1, x: rx + 0.16, y: y + hh / 2 - 0.09, w: 0.78, h: 0.18, size: 7.2, color: ci2 < 2 ? 'FFFFFF' : P.greenText, bold: true, align: 'center', valign: 'middle' });
        pptTxt(s, x.b, { fitSize: 1, x: rx + 1.02, y: y + 0.03, w: rw - 1.16, h: hh - 0.06, size: 7.4, color: P.slate, valign: 'middle', lsm: 1.06 });
      });
    } else {
      var near = b.near, stop = b.stop, cards = [];
      if (near) cards.push({ t: '아차사고 · ' + near.t, o: near.o, l: near.l, fill: P.blueSoft, line: P.blueLine, accent: P.blue, color: P.blueText });
      if (stop) cards.push({ t: '작업중지권 · ' + stop.t, o: stop.o, l: stop.l, fill: P.amberSoft, line: P.amberLine, accent: P.amber, color: P.amberText });
      var avail2 = CB - rTop;
      var chh = Math.min(1.9, (avail2 - 0.12 * Math.max(0, cards.length - 1)) / Math.max(1, cards.length));
      cards.forEach(function (cd, ci3) {
        var y = rTop + ci3 * (chh + 0.12);
        pptCard(s, { x: rx, y: y, w: rw, h: chh, fill: cd.fill, line: cd.line, accent: cd.accent });
        pptTxt(s, cd.t, { fitSize: 1, x: rx + 0.16, y: y + 0.10, w: rw - 0.30, h: 0.22, size: 8.6, color: cd.color, bold: true });
        pptTxt(s, cd.o, { fitSize: 1, x: rx + 0.16, y: y + 0.38, w: rw - 0.30, h: chh - 0.80, size: 7.8, color: P.slate, lsm: 1.12 });
        pptTxt(s, cd.l, { fitSize: 1, x: rx + 0.16, y: y + chh - 0.40, w: rw - 0.30, h: 0.32, size: 7.8, color: cd.color, bold: true });
      });
    }
    if (b.note) pptTxt(s, b.note, { fitSize: 1, x: CX, y: CB + 0.04, w: CW, h: 0.16, size: 6.6, color: '94A3B8' });
  }

  /* 14. 비상조치·보고체계·OX */
  function pptPractice(s, b, ctx) {
    var vis = ctx && ctx.vis;
    if (b.lead) pptTxt(s, b.lead, { fitSize: 1, x: CX, y: Y0, w: CW, h: 0.34, size: 8.4, color: P.muted, lsm: 1.15 });
    var top = Y0 + (b.lead ? 0.40 : 0);
    var lw = 4.30, rx = CX + lw + 0.20, rw = CW - lw - 0.20;
    var em = (b.emerg || []).slice(0, 6);
    var lh = Math.min(Y1 - top, 0.50 + em.length * 0.62);
    pptCard(s, { x: CX, y: top, w: lw, h: lh, fill: P.amberSoft, line: P.amberLine, accent: P.orange });
    pptTxt(s, '비상조치 순서', { x: CX + 0.16, y: top + 0.10, w: lw - 0.30, h: 0.20, size: 8.8, color: P.amberText, bold: true });
    var step = em.length ? Math.min(0.62, (lh - 0.46) / em.length) : 0.55;
    em.forEach(function (t, i2) {
      var y = top + 0.40 + i2 * step;
      pptBadge(s, CX + 0.16, y + 0.02, 0.26, i2 + 1, P.orange);
      pptTxt(s, t, { fitSize: 1, x: CX + 0.52, y: y - 0.01, w: lw - 0.64, h: Math.min(0.56, step - 0.02), size: 8, color: P.slate, lsm: 1.1 });
    });

    var rTop = top, vh = 0;
    if (vis) {
      vh = Math.min(vis.type === 'svg' ? rw * 0.40 + 0.22 : rw * 0.5625, 1.70);
      pptVisual(s, rx, rTop, rw, vh, vis);
      vh += 0.10;
    }
    var rh = Math.min(1.40, (Y1 - rTop - vh) * 0.40);
    var ry = rTop + vh;
    if (b.report) {
      pptCard(s, { x: rx, y: ry, w: rw, h: rh, fill: P.blueSoft, line: P.blueLine, accent: P.blue });
      pptTxt(s, '보고체계 · 기록', { x: rx + 0.16, y: ry + 0.08, w: rw - 0.30, h: 0.20, size: 8.6, color: P.blueText, bold: true });
      pptBulletBlock(s, b.report, { x: rx + 0.16, y: ry + 0.30, w: rw - 0.30, h: rh - 0.36, size: 7.2, lines: 1, max: 3, gap: 2 });
    }
    var oy = ry + rh + 0.10, oh = Math.min(1.60, Y1 - oy);
    if (oh > 0.6 && b.ox) {
      pptCard(s, { x: rx, y: oy, w: rw, h: oh, fill: 'FFFFFF', line: P.line, accent: P.navy });
      pptTxt(s, '실무 OX 판단', { x: rx + 0.16, y: oy + 0.08, w: rw - 0.30, h: 0.20, size: 8.6, color: P.navy, bold: true });
      var ox = (b.ox || []).slice(0, vis ? 2 : 3);
      var ostep = (oh - 0.40) / Math.max(1, ox.length);
      ox.forEach(function (x, i3) {
        var y = oy + 0.34 + i3 * ostep, hh = Math.min(0.62, ostep - 0.06);
        if (y + hh > oy + oh - 0.04) return;
        pptBox(s, { x: rx + 0.16, y: y + 0.02, w: 0.26, h: 0.22, fill: x.a ? P.green : P.red, round: true, radius: 0.04 });
        pptTxt(s, x.a ? 'O' : 'X', { x: rx + 0.16, y: y + 0.02, w: 0.26, h: 0.22, size: 7.6, color: 'FFFFFF', bold: true, align: 'center', valign: 'middle' });
        pptTxt(s, x.q, { fitSize: 1, x: rx + 0.50, y: y - 0.02, w: rw - 0.62, h: hh, size: 7.2, color: P.slate, lsm: 1.08 });
      });
    }
  }

  /* 15. 확인 퀴즈 */
  function pptQuiz(s, b, ctx) {
    var qs = (b.quiz || []).slice(0, 6);
    var rows = Math.max(1, Math.ceil(qs.length / 2));
    var gw = (CW - 0.18) / 2, gh = (Y1 - Y0 - 0.62 - 0.14 * (rows - 1)) / rows;
    qs.forEach(function (q, i) {
      var x = CX + (i % 2) * (gw + 0.18), y = Y0 + Math.floor(i / 2) * (gh + 0.14);
      pptCard(s, { x: x, y: y, w: gw, h: gh, fill: 'FFFFFF', line: P.line, accent: P.navy });
      pptBox(s, { x: x + 0.14, y: y + 0.12, w: 0.36, h: 0.24, fill: P.navy, round: true, radius: 0.05 });
      pptTxt(s, 'Q' + (i + 1), { x: x + 0.14, y: y + 0.12, w: 0.36, h: 0.24, size: 8, color: 'FFFFFF', bold: true, align: 'center', valign: 'middle' });
      pptTxt(s, q.q, { fitSize: 1, x: x + 0.66, y: y + 0.10, w: gw - 0.80, h: 0.48, size: 8.4, color: P.navy, bold: true, lsm: 1.1 });
      /* 보기 4개는 같은 글자 크기로 — 보기마다 크기가 달라 보이지 않게 가장 긴 보기에 맞춘다. */
      var opts = (q.o || []).slice(0, 4);
      var optSize = 7.8;
      opts.forEach(function (o, oi) {
        optSize = Math.min(optSize, pptFitSize('①②③④'.charAt(oi) + ' ' + o, gw - 0.38, 0.28, 7.8, 1.06, 5.4));
      });
      opts.forEach(function (o, oi) {
        pptTxt(s, '①②③④'.charAt(oi) + ' ' + o, { x: x + 0.22, y: y + 0.60 + oi * 0.30, w: gw - 0.38, h: 0.28, size: optSize, color: P.slate, lsm: 1.06 });
      });
    });
    var ay = Y1 - 0.50;
    pptCard(s, { x: CX, y: ay, w: CW, h: 0.46, fill: P.greenSoft, line: P.greenLine, accent: P.green });
    var ans = qs.map(function (q, i) { return 'Q' + (i + 1) + ' ' + '①②③④'.charAt(q.a || 0); }).join('   ');
    pptTxt(s, '정답  ' + ans, { x: CX + 0.18, y: ay + 0.06, w: 3.4, h: 0.34, size: 8.6, color: P.greenText, bold: true, valign: 'middle' });
    pptTxt(s, quizMetaOfBoard(b).text + ' · 해설은 발표자 노트', { fitSize: 1, x: CX + 3.55, y: ay + 0.06, w: CW - 3.75, h: 0.34, size: 8, color: P.slate, valign: 'middle', align: 'right' });
  }

  function pptLessonName(label) {
    return String(label || '').replace(/^\s*제\s*\d+\s*교시\s*[·\-–—:]?\s*/, '').trim() || String(label || '');
  }

  /* 현장 사진 슬라이드는 과정별 현장 이미지를 우선 사용한다(공통 보호구 사진은 대체). */
  function pptSceneImage(b, c) {
    var img = (b || {}).image || '';
    if ((!img || /ppe\.webp$/i.test(img)) && c && c.image && !/ppe\.webp$/i.test(c.image)) return c.image;
    return img;
  }

  function pptBoardNotes(b, kind) {
    return pptBullets(b, kind).join('\n');
  }

  /* ---- 과정 → 교시 목록 ---- */
  function courseLessonList(c) {
    if (c.cat === 'common') {
      return loadCommon().then(function (cm) {
        var body = cm[c.key] || cm.hire8;
        return {
          label: c.title,
          lessons: body.modules.map(function (m, i) { return { no: i + 1, label: m.title || ('제' + (i + 1) + '교시'), module: m }; })
        };
      });
    }
    if (isPro(c) || isRegular(c)) {
      return loadCourseBody(c).then(function (body) {
        var list = (body.modules || []).map(function (m, i) { return { no: i + 1, label: m.title || ('제' + (i + 1) + '교시'), module: m }; });
        return { label: c.title, lessons: list };
      });
    }
    return Promise.all([loadCourseBody(c), loadCommon()]).then(function (r) {
      var body = r[0], cm = r[1];
      var list = [];
      (cm.hire8.modules || []).forEach(function (m, i) { list.push({ no: i + 1, label: m.title || ('제' + (i + 1) + '교시'), module: m }); });
      (body.modules || []).forEach(function (m, i) { list.push({ no: i + 9, label: m.title || ('제' + (i + 9) + '교시'), module: m }); });
      return { label: c.title, lessons: list };
    });
  }
  function pptBullets(b, kind) {
    var out = [];
    var push = function (t) { if (t) out.push(String(t)); };
    if (!b) return out;
    if (kind === 'orient' || kind === 'objectives') { (b.goals || []).forEach(push); }
    else if (kind === 'law') { out.push(b.lead || ''); (b.articles || []).forEach(function (a) { push(a.cite + ' — ' + (a.point || a.text || '')); }); }
    else if (kind === 'tech') { (b.criteria || []).forEach(function (c) { push(c.k + ': ' + c.v + ' (' + c.b + ')'); }); }
    else if (kind === 'scene') { (b.points || []).forEach(push); (b.components || []).forEach(function (c) { push(c.n + ' — ' + c.k); }); }
    else if (kind === 'mech1') { (b.items || []).forEach(function (x) { push(x.n + ': ' + x.body); push('기준: ' + x.threshold); }); }
    else if (kind === 'mech2') { (b.human || []).forEach(function (x) { push(x.f + ': ' + x.b); }); (b.env || []).forEach(function (x) { push(x.f + ': ' + x.b); }); }
    else if (kind === 'diagram') { ((b.table || {}).rows || []).forEach(function (r) { push(r[0] + ': ' + r[1] + ' (' + r[2] + ')'); }); }
    else if (kind === 'pre' || kind === 'during' || kind === 'after' || kind === 'checklist') {
      (b.rows || []).forEach(function (r) { push(r[1] + ' — ' + r[2] + ' / 불량 시 ' + r[3]); });
      (b.rules || []).forEach(push); (b.loto || []).forEach(push); (b.restore || []).forEach(push);
    }
    else if (kind === 'ppe') { (b.ppe || []).forEach(function (p) { push(p.n + ': ' + p.s + ' / 점검 ' + p.c); }); (b.inst || []).forEach(function (p) { push('계측기 ' + p.n + ': ' + p.u); }); }
    else if (kind === 'case1' || kind === 'case2') {
      var c = b.case || {};
      out.push('상황: ' + (c.o || '')); out.push('직접 원인: ' + (c.c || ''));
      (c.why || []).forEach(function (w, i) { push('Why' + (i + 1) + ': ' + w); });
      out.push('교훈: ' + (c.l || ''));
      (b.controls || []).forEach(function (x) { push(x.lv + ': ' + x.b); });
      if (b.near) push('아차사고: ' + b.near.t); if (b.stop) push('작업중지권: ' + b.stop.t);
    }
    else if (kind === 'practice') { (b.emerg || []).forEach(push); (b.report || []).forEach(function (r) { push('보고: ' + r); }); (b.ox || []).forEach(function (x) { push('OX: ' + x.q + ' (정답 ' + (x.a ? 'O' : 'X') + ')'); }); }
    else if (kind === 'quiz') { (b.quiz || []).forEach(function (q, i) { push('Q' + (i + 1) + '. ' + q.q); }); }
    return out;
  }

  var PPT_LAYOUT = {
    orient: pptOrient, objectives: pptOrient, law: pptLaw, tech: pptTech, scene: pptScene,
    mech1: pptMech1, mech2: pptMech2, diagram: pptDiagram, pre: pptWork, during: pptWork, after: pptWork,
    checklist: pptWork, ppe: pptPpe, case1: pptCase, case2: pptCase, practice: pptPractice, quiz: pptQuiz
  };

  function pptBuildDeck(info, c, lessonFilter, asBlob) {
    if (!window.PptxGenJS) {
      return pptEnsurePptx().then(function (ok) {
        if (!ok) throw new Error('no-pptx');
        return pptBuildDeck(info, c, lessonFilter, asBlob);
      });
    }
    var pptx = new window.PptxGenJS();
    pptx.layout = 'LAYOUT_16x9';
    pptx.author = 'K HSE insight HUB';
    pptx.company = 'K HSE insight HUB';
    pptx.subject = '안전보건교육 교안';
    pptx.title = info.label + ' 교안';

    var lessons = lessonFilter ? [lessonFilter] : info.lessons;
    var page = 0;

    /* 표지 이미지·도해를 미리 dataURL로 변환 */
    var pre = [];
    pre.push(pptLoadImage(c.image || '', 1400, 954, 'jpeg').then(function (d) { PPT_IMG.cover = d; }));
    lessons.forEach(function (L) {
      ((L.module || {}).slides || []).forEach(function (sl) {
        var b = sl.board || {};
        if (!b) return;
        if (sl.kind === 'scene') {
          var si = pptSceneImage(b, c);
          if (si) pre.push(pptLoadImage(si, 1400, 788, 'jpeg'));
        } else if (sl.kind === 'diagram') {
          if (b.diagram) pre.push(pptLoadDiagram(b.diagram));
        } else if (b.image) {
          pre.push(pptLoadImage(b.image, 1200, 675, 'jpeg'));
        } else if (b.svg) {
          pre.push(pptLoadDiagram(b.svg));
        }
      });
    });

    return Promise.all(pre).then(function () {
      var coverImg = PPT_IMG['cover'] || null;
      if (!coverImg) {
        /* 과정 이미지가 없거나 실패하면 첫 현장 사진으로 대체 */
        var firstScene = null;
        lessons.forEach(function (L) { ((L.module || {}).slides || []).forEach(function (sl) { if (!firstScene && sl.kind === 'scene' && sl.board && sl.board.image) firstScene = sl.board.image; }); });
        coverImg = firstScene ? (PPT_IMG[firstScene + '|1400x788|jpeg'] || null) : null;
      }
      page++;
      pptCover(pptx, { course: c, label: info.label, subtitle: c.audience ? '대상 · ' + c.audience : (c.short || c.title), lessonCount: info.lessons.length, coverImage: coverImg, coverCaption: (c.short || c.title) + ' 현장' });

      lessons.forEach(function (L) {
        var m = L.module || {};
        var slides = m.slides || [];
        var sIdx = 0;
        var flow = slides.slice(0, 6).map(function (x, i) { return (i + 1) + '. ' + String(x.title || '').split(' — ')[0]; }).join(' · ');
        page++;
        pptSection(pptx, { no: L.no || 1, lessonTitle: pptLessonName(L.label), courseName: (c.short || c.title), lessonFlow: flow }, L);
        slides.forEach(function (sl) {
          sIdx++;
          page++;
          var s = pptx.addSlide();
          s.background = { color: 'FFFFFF' };
          var lessonLabel = '제' + (L.no || 1) + '교시 · ' + pptLessonName(L.label);
          pptHeader(s, { lesson: lessonLabel, title: sl.title, idx: sIdx < 10 ? '0' + sIdx : String(sIdx), total: String(slides.length) });
          pptFooter(s, page);
          var b = sl.board || {};
          var fn = PPT_LAYOUT[sl.kind] || pptOrient;
          var vis = null;
          if (sl.kind !== 'scene' && sl.kind !== 'diagram') {
            if (b.image) {
              vis = { type: 'img', data: PPT_IMG[assetUrl(b.image) + '|1200x675|jpeg'] || null, label: b.caption || '' };
            } else if (b.svg) {
              var info = window.EDU_SVG_INFO ? window.EDU_SVG_INFO(b.svg) : null;
              vis = { type: 'svg', data: PPT_SVG[b.svg] || null, label: info ? info.label : '', hints: info ? info.hints : [] };
            }
          }
          var ctx = {
            lesson: L,
            image: sl.kind === 'scene' ? PPT_IMG[assetUrl(pptSceneImage(b, c) || '') + '|1400x788|jpeg'] : null,
            diagram: b.diagram ? PPT_SVG[b.diagram] : null,
            course: c,
            vis: vis,
            /* 표가 한 장을 넘길 때 이어지는 슬라이드를 만든다(행 누락 방지) — 제목에 (계속) 표기 */
            cont: function (suffix) {
              page++;
              var ns = pptx.addSlide();
              ns.background = { color: 'FFFFFF' };
              pptHeader(ns, {
                lesson: lessonLabel,
                title: String(sl.title || '') + ' ' + (suffix || '(계속)'),
                idx: sIdx < 10 ? '0' + sIdx : String(sIdx),
                total: String(slides.length)
              });
              pptFooter(ns, page);
              ns.addNotes('이전 슬라이드 표의 계속입니다. 같은 기준표의 나머지 행입니다.');
              return ns;
            }
          };
          fn(s, b, ctx);
          s.addNotes((sl.narration || '') + '\n\n[보드 요약]\n' + pptBoardNotes(b, sl.kind));
        });
      });

      var name = 'HSE-Hub_' + pptSafe(c.short || c.title) + (lessonFilter ? '_' + pptSafe(lessonFilter.label) : '_전체교안') + '.pptx';
      if (asBlob) return pptx.write({ outputType: 'base64' }).then(function (b64) { return { name: name, base64: b64 }; });
      return pptx.writeFile({ fileName: name }).then(function () { return name; });
    });
  }

  /* PPT 생성 도구(PptxGenJS)를 준비한다.
     · 이미 준비돼 있으면 즉시 true
     · 아니면 로더(HSELibs)로 로컬 벤더 사본 → CDN 폴백 순서로 시도한다.
     (2026-12-13: iPhone에서 cdn.jsdelivr.net 이 막혀 'PPT 생성 도구를 불러오지 못했습니다'가 뜨던 문제) */
  function pptEnsurePptx() {
    if (window.PptxGenJS) return Promise.resolve(true);
    if (window.HSELibs && window.HSELibs.load) {
      return window.HSELibs.load('pptx').then(function (ok) { return !!ok && !!window.PptxGenJS; },
        function () { return false; });
    }
    return Promise.resolve(false);
  }

  function pptRun(info, c, lessonFilter) {
    if (pptBusy) { toast('교안 PPT를 만드는 중입니다. 잠시만 기다려 주세요.', 'warn'); return; }
    if (!window.PptxGenJS) {
      pptBusy = true;
      toast('PPT 생성 도구를 준비하는 중입니다…', 'ok');
      pptEnsurePptx().then(function (ok) {
        pptBusy = false;
        if (!ok) { toast('PPT 생성 도구를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.', 'err'); return; }
        pptRun(info, c, lessonFilter);
      });
      return;
    }
    pptBusy = true;
    toast(lessonFilter ? '현재 교시 교안 PPT를 만드는 중입니다…' : '전체 교안 PPT를 만드는 중입니다… (슬라이드가 많아 잠시 걸립니다)', 'ok');
    pptBuildDeck(info, c, lessonFilter).then(function (name) {
      pptBusy = false; toast('교안 PPT를 내려받았습니다: ' + name, 'ok');
    }).catch(function (e) {
      pptBusy = false;
      console.error('[edu] pptx', e);
      toast('PPT 생성에 실패했습니다. 잠시 후 다시 시도해 주세요.', 'err');
    });
  }
  function pptxAll() {
    var c = state.course; if (!c) return;
    courseLessonList(c).then(function (info) { pptRun(info, c, null); }).catch(function () { toast('과정 데이터를 불러오지 못했습니다.', 'err'); });
  }
  function pptxCurrent() {
    var c = state.course, m = seqModule(); if (!c || !m) return;
    var info = { label: c.title, lessons: [{ label: m.title, module: m }] };
    pptRun(info, c, { no: seqModuleNo(), label: m.title, module: m });
  }

  /* ---------------- 설정 ---------------- */
  function openSettings() { $('settingsModal').classList.remove('hidden'); syncSettings(); }
  function closeSettings() { $('settingsModal').classList.add('hidden'); }
  function syncSettings() {
    document.querySelectorAll('input[name=mode]').forEach(function (r) { r.checked = (r.value === state.settings.mode); });
    if ($('dwellSelect')) $('dwellSelect').value = String(state.settings.dwell);
    updateVoiceBtn();
    var b = $('modeBadge'); if (b) b.textContent = state.settings.mode === 'strict' ? '엄격 모드' : '테스트/미리보기 모드';
  }
  function setMode(m) {
    state.settings.mode = m === 'preview' ? 'preview' : 'strict'; saveStore(); syncSettings();
    if (!$('viewPlayer').classList.contains('hidden')) { setupGate(); renderSlide(); }
    toast(state.settings.mode === 'strict' ? '엄격 모드로 전환했습니다.' : '테스트/미리보기 모드로 전환했습니다.', 'ok');
  }
  function setGate(g) {
    state.settings.gate = g === 'timer' ? 'timer' : 'voice';
    saveStore();
    if (!$('viewPlayer').classList.contains('hidden')) { updateNav(); startTimer(); }
    toast(state.settings.gate === 'voice' ? '수강 규칙: 강사 해설 완료 기준으로 설정했습니다.' : '수강 규칙: 타이머 기준으로 설정했습니다.', 'ok');
  }
  function setDwell(v) {
    state.settings.dwell = parseInt(v, 10) || 0; saveStore();
    if (!$('viewPlayer').classList.contains('hidden')) { setupGate(); renderSlide(); }
    var lab = { 0: '제한 없음', 60: '1분(빠른 확인)', 600: '10분', 1200: '20분', 1800: '30분', 3000: '50분(법정 1교시)' };
    toast('교시당 최소 학습 시간을 ' + (lab[state.settings.dwell] || (state.settings.dwell + '초')) + '(으)로 설정했습니다.', 'ok');
  }
  function resetProgress() {
    if (transitionGate.active || state.storeOwner !== currentUid()) return;
    /* 지금 로그인한 계정(또는 게스트)의 저장소만 초기화한다 — 다른 계정 키·구 공용 캐시는 건드리지 않는다. */
    if (!confirm('이 계정의 학습 진도를 모두 지웁니다. 계속할까요?')) return;
    state.store = blankStore(); state.store.migrated = true; saveStore();
    closeSettings(); renderCatalog(); toast('진도를 초기화했습니다.', 'ok');
  }

  function retryAuth() {
    /* HSE-INITIAL-STATE-UX-01 — 인증 확인 실패 뒤 다시 확인: 공통 인증 모듈을 먼저 깨우고(있으면) 이 모듈도 다시 읽는다. */
    try { if (window.HSEAuth && typeof HSEAuth.retry === 'function') { HSEAuth.retry(); return; } } catch (e) { }
    try { refreshSession(); } catch (e) { }
  }

  /* ---------------- 토스트 ---------------- */
  var toastTimer = null;
  function toast(msg, kind) {
    var el = $('eduToast');
    if (!el) { el = document.createElement('div'); el.id = 'eduToast'; el.className = 'fixed left-1/2 -translate-x-1/2 bottom-28 z-[80] max-w-[92vw] px-4 py-2.5 rounded-xl shadow-xl text-[12.5px] font-semibold text-white transition-opacity duration-200'; document.body.appendChild(el); }
    el.style.background = kind === 'ok' ? '#059669' : (kind === 'warn' ? '#D97706' : '#DC2626');
    el.textContent = msg; el.style.opacity = '1';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.style.opacity = '0'; }, 4200);
  }

  /* HSE-INITIAL-STATE-UX-01 — 세션 확인 전(또는 전환 잠금 중·회원 서버 진도 확인 중)에는 캐시·게스트 진도로 그리지 않는다.
     공개 카탈로그 데이터는 따로 불러오되, 진도에 기대는 화면은 중립 확인 셸만 보여 준다.
     게스트(accountUid='')는 서버 기록이 없는 이 기기 저장 범위라 기다리지 않는다. */
  function dataPending() {
    if (state.accountUid === null || transitionGate.active) return true;
    if (state.accountUid === '') return false;
    if (!memberOwnerReady()) return true;
    return state.ready.progress === 'pending';
  }
  function renderDataPending() {
    try {
      var vp = $('viewPlayer'); if (vp) vp.classList.add('hidden');
      ['viewCourse', 'viewCert'].forEach(function (v) { var el = $(v); if (el) el.classList.add('hidden'); });
      var vc = $('viewCatalog'); if (vc) vc.classList.remove('hidden');
      var g = $('courseGrid');
      if (g) {
        if (state.authError) {
          g.setAttribute('data-data-state', 'error'); g.setAttribute('aria-busy', 'false');
          g.innerHTML = '<div class="card p-5 text-[13px] text-rose-700" role="alert">로그인 상태를 확인하지 못했습니다. <button type="button" class="underline font-bold" onclick="EDU.retryAuth()">다시 확인</button></div>';
        } else if (memberOwnerReady() && state.ready.progress === 'error') {
          g.setAttribute('data-data-state', 'error'); g.setAttribute('aria-busy', 'false');
          g.innerHTML = '<div class="card p-5 text-[13px] text-rose-700" role="alert">학습 기록을 불러오지 못했습니다. <button type="button" class="underline font-bold" onclick="EDU.retryProgress()">다시 확인</button></div>';
        } else if (state.accountUid !== null && state.accountUid !== undefined && state.accountUid !== '') {
          g.setAttribute('data-data-state', 'pending'); g.setAttribute('aria-busy', 'true');
          g.innerHTML = '<div class="card p-5 text-[13px] text-slate-500" role="status" aria-live="polite">학습 기록을 확인하는 중입니다…</div>';
        } else {
          g.setAttribute('data-data-state', 'pending'); g.setAttribute('aria-busy', 'true');
          g.innerHTML = '<div class="card p-5 text-[13px] text-slate-500" role="status" aria-live="polite">로그인 상태와 학습 기록을 확인하는 중입니다…</div>';
        }
      }
      state.pendingShown = true;
    } catch (e) { }
  }
  /* 수료 기록(#/certs·#/cert/<id>)도 별도 준비 상태(certs)를 따른다 — 진도(progress)와 섞지 않는다. */
  function renderCertPending() {
    try {
      var vp = $('viewPlayer'); if (vp) vp.classList.add('hidden');
      ['viewCatalog', 'viewCourse'].forEach(function (v) { var el = $(v); if (el) el.classList.add('hidden'); });
      var vc = $('viewCert'); if (vc) vc.classList.remove('hidden');
      var cp = $('certPicker'); if (cp) cp.classList.remove('hidden');
      var ci = $('certIssue'); if (ci) ci.classList.add('hidden');
      var ch = $('certHistory');
      if (ch) {
        ch.setAttribute('data-data-state', 'pending'); ch.setAttribute('aria-busy', 'true');
        ch.innerHTML = '<div class="card p-5 text-[13px] text-slate-500" role="status" aria-live="polite">수료 기록을 확인하는 중입니다…</div>';
      }
      if (document.body) document.body.classList.remove('no-scroll');
      state.pendingShown = true;
    } catch (e) { }
  }
  function renderCertError() {
    try {
      var vp = $('viewPlayer'); if (vp) vp.classList.add('hidden');
      ['viewCatalog', 'viewCourse'].forEach(function (v) { var el = $(v); if (el) el.classList.add('hidden'); });
      var vc = $('viewCert'); if (vc) vc.classList.remove('hidden');
      var cp = $('certPicker'); if (cp) cp.classList.remove('hidden');
      var ci = $('certIssue'); if (ci) ci.classList.add('hidden');
      var ch = $('certHistory');
      if (ch) {
        ch.setAttribute('data-data-state', 'error'); ch.setAttribute('aria-busy', 'false');
        ch.innerHTML = '<div class="card p-5 text-[13px] text-rose-700" role="alert">수료 기록을 불러오지 못했습니다. <button type="button" class="underline font-bold" onclick="EDU.retryCerts()">다시 확인</button></div>';
      }
      if (document.body) document.body.classList.remove('no-scroll');
      state.pendingShown = true;
    } catch (e) { }
  }

  /* ---------------- 라우팅 ---------------- */
  function route() {
    if (transitionGate.active) {
      /* HSE-INITIAL-STATE-UX-01 — 인증 확인 실패(session-error) 셸은 잠금 중에도 보여 준다 */
      if (state.authError) renderDataPending();
      return;                 /* 계정 전환 잠금 중에는 그리지 않는다 */
    }
    if (dataPending()) { renderDataPending(); return; } /* 세션 확인 전·진도 확인 중 — 캐시/게스트 진도로 그리지 않는다(현재 라우트·hash 유지) */
    var h = (location.hash || '').replace(/^#\/?/, ''); var p = h.split('/');
    if (!state.cat) return;
    if (memberOwnerReady()) {
      var needsCerts = (p[0] === 'certs') || (p[0] === 'cert' && !!findCourse(p[1]));
      if (needsCerts && state.ready.certs === 'pending') { renderCertPending(); return; }
      if (needsCerts && state.ready.certs === 'error' && !hasCachedCerts()) { renderCertError(); return; }
      /* 진도 조회 실패: 이 기기에 같은 계정의 캐시가 있을 때만 '이전 기록'으로 표시하고, 없으면 오류 셸(가짜 0 금지) */
      if (!needsCerts && state.ready.progress === 'error' && !hasCachedProgress()) { renderDataPending(); return; }
    }
    state.pendingShown = false;
    (function () { var g = $('courseGrid'); if (g) { g.setAttribute('data-data-state', 'ok'); g.setAttribute('aria-busy', 'false'); } })();
    /* edu.html#pro — 포털에서 전문화교육 탭으로 바로 들어오는 길(위험성평가 진입 카드가 맨 앞에 있다) */
    if (p[0] === 'pro') { filter.group = 'pro'; filter.cat = 'all'; filter.track = 'all'; renderCatalog(); return; }
    if (p[0] === 'course' && findCourse(p[1])) { state.course = findCourse(p[1]); renderCourse(p[1]); return; }
    if (p[0] === 'learn' && findCourse(p[1])) {
      var c = findCourse(p[1]); state.course = c; state.seq = parseInt(p[2], 10) || 1;
      loadPlayerData(c).then(function () { if (transitionGate.active) return; setupGate(); renderSlide(); showPlayer(); }).catch(function () { goCatalog(); });
      return;
    }
    if (p[0] === 'cert' && findCourse(p[1])) { var cc = findCourse(p[1]); state.course = cc; if (isCourseComplete(cc)) { renderCertIssue(cc); return; } }
    if (p[0] === 'certs') { showCerts(); return; }
    renderCatalog();
  }

  /* ---------------- 시작 ---------------- */
  function boot() {
    /* 공식 도메인(khsehub.com)에서는 교육 영역을 「준비 중」으로 가린다.
       그 화면은 js/coming-soon.js 가 그리고, 여기서는 그리지 않는다(없는 요소를 건드리지 않게). */
    if (window.HSECS && window.HSECS.blocked) return;
    /* 처음에는 게스트 저장소를 읽지 않는다(HSE-INITIAL-STATE-UX-01) — 세션이 확인되면(~게스트 확정 포함)
       refreshSession 이 그 소유자 저장소를 읽고 지금 라우트를 다시 그린다. */
    state.accountUid = null;
    state.store = blankStore();
    state.storeOwner = null;
    state.authError = false;
    setStorageBadge('checking');
    /* v5: 기본 강사 음성을 남성 '현수'로 변경. 예전 기본값(선희)을 그대로 쓰던 사용자만 1회 승계하고,
       이미 인준·현수를 고른 사용자의 선택은 건드리지 않는다. */
    if (!state.store.settingsV5) {
      if (String(state.settings.voice) === 'sunhi') state.settings.voice = 'hyunsu';
      state.store.settingsV5 = true;
      saveStore();
    }
    state.tts.voice = state.settings.voice || 'hyunsu';
    bindAccountSyncListeners();
    initSupabase();
    var search = $('searchBox');
    if (search) search.addEventListener('input', function () { filter.q = search.value.trim(); renderCatalog(); });
    document.addEventListener('keydown', function (e) {
      if ($('viewPlayer').classList.contains('hidden')) return;
      if (e.key === 'ArrowRight') nextSlide();
      if (e.key === 'ArrowLeft') prevSlide();
      if (e.key === 'Escape') closePlayer();
    });
    loadCatalog().then(function () { route(); syncSettings(); bindSeek(); });
    window.addEventListener('hashchange', route);
    window.addEventListener('beforeunload', stopTts);
  }

  window.EDU = {
    openCourse: openCourse,
    openSeq: openSeq,
    goCatalog: goCatalog,
    setCat: setCat, setGroup: setGroup, setTrack: setTrack, setSpecial: setSpecial,
    setCourseTrack: function (cid, tid) { state.tracks[cid] = tid; if (state.course && state.course.id === cid) renderCourse(cid, true); else renderCatalog(); toast('이수 트랙을 바꿨습니다.', 'ok'); },
    nextSlide: nextSlide, prevSlide: prevSlide, goSlide: goSlide,
    answer: answer, submitQuiz: submitQuiz, retryQuiz: retryQuiz,
    toggleTts: toggleTts, cycleRate: cycleRate, toggleScript: toggleScript,
    seekToChunk: seekToChunk, seekToFrac: seekToFrac,
    setVoice: setVoice, cycleVoice: cycleVoice,
    openCert: openCert, issueCert: issueCert, printCert: printCert, closeCertPreview: closeCertPreview, showCerts: showCerts, reprint: reprint, backFromCert: backFromCert,
    closePlayer: closePlayer,
    /* Issue #34 계정 격리 — auth.js 계정 이벤트 계약(직접 호출·이벤트 둘 다 호환) */
    refreshSession: refreshSession,
    retryAuth: retryAuth,
    retryProgress: retryProgress,
    retryCerts: retryCerts,
    resetAccountView: resetAccountView,
    onAccountChange: onAccountChange,
    openSettings: openSettings, closeSettings: closeSettings, setMode: setMode, setDwell: setDwell, resetProgress: resetProgress,
    jumpSlide: function (i) { goSlide(parseInt(i, 10) || 0); },
    toggleAutoNext: toggleAutoNext, setGate: setGate,
    _narrEnd: function () { onNarrationEnd(); },
    openVideos: openVideos, closeVideos: closeVideos, playVideo: playVideo,
    pptxAll: pptxAll, pptxCurrent: pptxCurrent, zoomSvg: zoomSvg,
    _pptB64: function (cid, lessonNo) {
      var c = findCourse(cid); if (!c) return Promise.reject(new Error('no-course'));
      state.course = c;
      return courseLessonList(c).then(function (info) {
        var lf = null;
        if (lessonNo) lf = info.lessons.filter(function (l) { return l.no === parseInt(lessonNo, 10); })[0] || null;
        return pptBuildDeck(info, c, lf, true);
      });
    },
    state: state,
    /* ---- A안 플레이어 연동 ---- */
    registerPlana: function (api) { state.plana = api; },
    _planaSlideDone: function (cid, no, slideNo, total) {
      if (transitionGate.active || state.storeOwner !== currentUid()) return;
      var cs = courseStore(cid);
      var m = cs.modules[no] || (cs.modules[no] = { done: false });
      m.heard = Math.max(m.heard || 0, slideNo);
      if (total) m.slides = total;
      saveStore();
    },
    _planaQuiz: function (cid, no, score, pass) {
      if (transitionGate.active || state.storeOwner !== currentUid()) return;
      var cs = courseStore(cid);
      var m = cs.modules[no] || (cs.modules[no] = { done: false });
      m.score = Math.max(m.score || 0, score || 0);
      m.quizPass = !!pass;
      saveStore();
    },
    _planaComplete: function (cid, no, score) {
      if (transitionGate.active || state.storeOwner !== currentUid()) return;
      markDone(cid, no, score);
      pushModule(cid, no, score);
    },
    _planaClosed: function (cid, no) {
      if (transitionGate.active) return;
      var c = findCourse(cid);
      if (c) { state.course = c; renderCourse(cid, true); show('viewCourse'); }
      else goCatalog();
    },
    _module: function(){ return seqModule(); },
    _complete: function(id){ var c=findCourse(id); return { id:id, found:!!c, modules:c?c.modules.length:0, job:jobDoneCount(c||{id:id,modules:[]}), credited:isCommonCredited(), complete:isCourseComplete(id), hireDone:isCourseComplete('hire8') }; },
    _debug: function () { return { seq: state.seq, slide: state.slide, gate: state.gate, quiz: state.quiz, store: state.store, settings: state.settings }; },
    _sync: function () { var sy = state.sync; return sy ? { targets: sy.targets.length, chunks: sy.chunks.length, map: sy.map.slice(), active: sy.active, locked: sy.userLock } : null; }
  };

  window.addEventListener('resize', function () { try { fitSlide(); } catch (e) { } });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
