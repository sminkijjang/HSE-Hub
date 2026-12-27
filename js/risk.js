/* ============================================================
   HSE Insight Hub — 위험성평가 아카데미 (js/risk.js)  ·  3단계
   ------------------------------------------------------------
   · 4개 과정(A~D) · 20개 모듈 카탈로그와 대시보드
   · A-02 시범 모듈 학습 화면 — 명세서 4장의 10개 항목
     ① 교육목표 ② 사전지식 ③ 법적 근거(11필드) ④ 상세 이론·슬라이드
     ⑤ 전문용어 ⑥ 현장 사례(9필드) ⑦ 도면·시각자료 ⑧ 실습 12상황 판정
     ⑨ 퀴즈 12문항·해설 ⑩ 현장 적용 체크리스트
   · 이러닝 슬라이드 플레이어: 기존 LMS(js/edu.js)의 규약(kind/board/narration)을
     그대로 따르고, 음성은 /api/edu-tts 를 재사용한다. 순차 등장은 js/edu-reveal.js.
   · 진도: localStorage + 로그인 시 hse_edu_progress · risk_learning_state · risk_attempts
   ============================================================ */
(function () {
  'use strict';

  var SUPABASE_URL = 'https://brvimcswnwizbmipukpe.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe';
  /* Issue #34 ISO-RISK-01 — 계정별 로컬 저장 격리
     · 구 공용 캐시 hsehub.risk.v1 은 소유자 정보가 없어 읽지도 쓰지도 삭제하지도 않는다(보존).
     · 로그인 계정은 hsehub.risk.v2.<user_id>, 게스트는 hsehub.risk.v2.guest 에만 저장한다. */
  var LS_KEY_LEGACY = 'hsehub.risk.v1';
  var LS_PREFIX = 'hsehub.risk.v2.';
  var LS_GUEST = 'hsehub.risk.v2.guest';
  var DATA = 'data/risk/';
  var TTS_API = '/api/edu-tts';
  var TTS_SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAABErAAABAAgAZGF0YQAAAAA=';

  var state = {
    store: null,
    cat: null,
    legal: null,
    mod: null,          // 현재 열어 둔 모듈 JSON
    modId: null,
    view: 'home',
    filterLvl: 'all',
    legalQ: '',
    legalLvl: 'all',
    practice: {},       // { 'A-02': { 1:'위반', ... } }
    quiz: {},           // { 'A-02': { answers:{}, submitted:false } }
    player: { open: false, slides: [], slide: 0, watched: {} },
    secSpy: null,
    tts: { on: false, auto: false, autoNext: true, rate: 1, voice: 'hyunsu', engine: 'audio', playId: 0, audio: null, queue: [], idx: 0, blobs: {}, unlocked: false, unlocking: false, silentAt: 0, started: false },
    reveal: null,
    sb: null,
    session: null,
    serverReady: null,
    /* Issue #34 계정 격리 — 계정 주체·세대·저장소 소유자 */
    accountUid: null,    // null = 확인 전, '' = 게스트, user.id = 로그인 계정
    accountEpoch: 0,     // 로그인·로그아웃·계정 전환마다 오른다
    storeOwner: null,    // state.store 가 어느 계정 저장소인지(null = 비어 있음)
    reqGen: 0,           // 늦은 비동기 응답 무효화 세대
    /* HSE-INITIAL-STATE-UX-01 — 세션 확인 실패 표시(게스트로 단정하지 않음) */
    authError: false,
    /* HSE-INITIAL-STATE-UX-01 표적 보완 — 소유자·세대에 묶인 서버 기록 준비 상태(readiness).
       progress = hse_edu_progress(이수) · last = risk_learning_state(이어 학습 위치).
       값: pending | ok | error | local(게스트 — 이 기기 저장 범위).
       로컬 캐시는 서버 확인이 끝나기 전에는 '현재 최신'으로 그리지 않는다. */
    ready: { owner: null, epoch: -1, progress: 'pending', last: 'pending' },
    pendingShown: false
  };

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hhmm(min) {
    min = Number(min || 0);
    var h = Math.floor(min / 60), m = min % 60;
    return h + '시간' + (m ? ' ' + pad(m) + '분' : ' 00분');
  }
  function toast(msg, kind) {
    var w = $('toastWrap'); if (!w) return;
    var d = document.createElement('div');
    d.className = 'toast ' + (kind || '');
    d.textContent = msg;
    w.appendChild(d);
    setTimeout(function () { d.style.opacity = '0'; d.style.transition = 'opacity .3s'; }, 2600);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 3000);
  }

  /* ---------------- 저장소(계정별 격리 · Issue #34 ISO-RISK-01) ----------------
     · 로그인 계정 진도는 계정별 키 hsehub.risk.v2.<user_id> 에만 저장한다.
     · 게스트(비로그인)는 게스트 전용 키 hsehub.risk.v2.guest — 로그인 계정과 섞지 않는다.
     · 구 공용 캐시 hsehub.risk.v1 은 소유자 정보가 없어 읽지도 쓰지도 삭제하지도 않는다(자동 귀속 금지·보존). */
  var OWNER_FIELDS = ['ownerId', 'owner_id', 'userId', 'user_id'];

  function defaultSettings() { return { voice: 'hyunsu', rate: 1, autoNext: true }; }
  function blankStore() { return { v: 2, modules: {}, settings: defaultSettings() }; }

  function currentUid() {
    return (state.session && state.session.user && state.session.user.id) ? String(state.session.user.id) : '';
  }
  function storeKeyFor(uid) { return uid ? (LS_PREFIX + uid) : LS_GUEST; }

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
  /* 저장 봉투 {v:2, ownerId:<uid>|guest:true, savedAt, store} 검증 — 하나라도 어긋나면 fail-closed */
  function validOwnerEnvelope(box, uid) {
    if (!box || typeof box !== 'object' || Array.isArray(box)) return false;
    if (box.v !== 2) return false;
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
      ? { v: 2, ownerId: uid, savedAt: new Date().toISOString(), store: s }
      : { v: 2, guest: true, savedAt: new Date().toISOString(), store: s };
    try { localStorage.setItem(key, JSON.stringify(box)); return true; } catch (e) { return false; }
  }

  /* 현재 계정(또는 게스트)의 저장소를 메모리로 읽는다. 소유자 불일치·손상 봉투는 빈 저장소로 본다(fail-closed). */
  function loadStoreForOwner(uid) {
    var s = readOwnerStore(uid);
    if (!s || typeof s !== 'object') s = blankStore();
    if (!s.modules) s.modules = {};
    if (!s.settings) s.settings = defaultSettings();
    if (['sunhi', 'injoon', 'hyunsu'].indexOf(String(s.settings.voice)) < 0) s.settings.voice = 'hyunsu';
    state.store = s;
    state.storeOwner = uid || '';
    state.tts.voice = s.settings.voice;
    state.tts.rate = [1, 1.25, 1.5, 1.75].indexOf(Number(s.settings.rate)) >= 0 ? Number(s.settings.rate) : 1;
    state.tts.autoNext = s.settings.autoNext !== false;
    return s;
  }
  function saveStore() {
    if (transitionGate.active) return false;                 /* 전환 잠금 중에는 저장하지 않는다 */
    var uid = currentUid();
    if (state.accountUid !== uid) return false;              /* Issue #34 FIX03 — 세션 확인 전(null)에는 저장하지 않는다(fail-closed) */
    if (state.storeOwner !== uid) return false;              /* 쓰기 소유자 일관성 — 다른 계정 키로 쓰지 않는다 */
    if (!state.store) return false;
    state.store.v = 2;
    state.store.settings = { voice: state.tts.voice, rate: state.tts.rate, autoNext: state.tts.autoNext };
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
    state.store = blankStore();
    state.storeOwner = null;
    state.mod = null; state.modId = null;
    state.practice = {}; state.quiz = {};
    state.player = { open: false, slides: [], slide: 0, watched: {} };
    state.tts.auto = false; state.tts.on = false; state.tts.started = false;
    state.tts.queue = []; state.tts.idx = 0; state.tts.playId = (state.tts.playId || 0) + 1;
    state.tts.voice = 'hyunsu'; state.tts.rate = 1; state.tts.autoNext = true;
    state.serverReady = null;
    state.ready = { owner: null, epoch: -1, progress: 'pending', last: 'pending' };
    state.pendingShown = false;
    try {
      var vp = $('viewPlayer'); if (vp) vp.classList.add('hidden');
      if (document.body) document.body.classList.remove('no-scroll');
      ['resumeBox', 'courseGrid', 'courseHead', 'courseModules', 'moduleHead', 'moduleBody', 'secNavWrap', 'slideInner'].forEach(function (id) {
        var el = $(id); if (el) el.innerHTML = '';
      });
      var rb = $('resumeBox'); if (rb) rb.classList.add('hidden');
      showView('viewHome');
      state.view = 'home';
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
  function resumeAccountView() {
    if (transitionGate.active) return;
    if (!state.cat) return;
    try { closePlayer(true); } catch (e) { }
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
    if (k === LS_GUEST) return { toGuest: true };
    return {};
  }
  function bindAccountSyncListeners() {
    if (window.__riskAccountSyncBound) return;
    window.__riskAccountSyncBound = true;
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
      if (k === LS_KEY_LEGACY) return;   /* 구 공용 캐시 변경은 무시(보존) */
      if (k === '' || k.indexOf('sb-') === 0 || /-auth-token/.test(k)) {
        /* Issue #34 FIX03 — storage 전환도 세대·기대 UID 검증: 새 값의 기대 대상, 없으면 이전 소유자와 다른 확정 상태만 해제 */
        if (!transitionGate.active) resetAccountState('storage', storageExpectation(ev));
        syncAccountFromAuth();
      } else if (k.indexOf(LS_PREFIX) === 0 || k === LS_GUEST) {
        /* 다른 탭의 같은 계정 저장소 변경 — 현재 소유자 저장소일 때만 그 소유자를 기대 UID 로 잠그고 재동기화 */
        var exp = storageExpectation(ev);
        var owner = exp.toGuest ? '' : (exp.toUid || '');
        if (state.accountUid === null || state.accountUid !== owner) return;
        if (!transitionGate.active) beginTransition('storage', { toUid: exp.toGuest ? null : owner, toGuest: !!exp.toGuest, sameOwner: true });   /* 같은 소유자 데이터 키 재동기화 */
        syncAccountFromAuth();
      }
    });
  }
  function modStore(id) {
    id = String(id || '').toUpperCase();
    if (!state.store.modules[id]) state.store.modules[id] = { last: 1, watched: {}, done: false, quizScore: null, practice: {}, checklist: [] };
    var m = state.store.modules[id];
    if (!m.watched) m.watched = {};
    if (!m.practice) m.practice = {};
    if (!Array.isArray(m.checklist)) m.checklist = [];
    return m;
  }
  function modDone(id) { var m = state.store.modules[String(id || '').toUpperCase()]; return !!(m && m.done); }

  /* ---------------- Supabase (기존 LMS와 같은 테이블 재사용) ---------------- */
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
     계정 주체가 바뀌었으면 상태를 먼저 초기화한 뒤 그 계정의 저장소만 다시 불러온다. */
  /* Issue #34 FIX02 — getSession 응답은 엄격히 검증한다:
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
    state.pendingShown = false;
    if (uid) {
      /* 로컬 캐시는 읽었지만 서버 이수·이어 학습 위치가 확인되기 전에는 현재 최신으로 그리지 않는다. */
      state.ready = { owner: uid, epoch: state.accountEpoch || 0, progress: 'pending', last: 'pending' };
      setStorageBadge('checking');
      pullServer();
    } else {
      state.serverReady = null;
      /* 게스트 — 서버 기록이 없는 이 기기(로컬) 저장 범위다. */
      state.ready = { owner: '', epoch: state.accountEpoch || 0, progress: 'local', last: 'local' };
      setStorageBadge('local');
    }
    if (state.cat) resumeAccountView();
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
    var ms = (state.store && state.store.modules) || {};
    for (var k in ms) {
      if (!Object.prototype.hasOwnProperty.call(ms, k)) continue;
      var m = ms[k];
      if (m && (m.done || m.quizScore != null || (m.practice && Object.keys(m.practice).length))) return true;
    }
    return false;
  }
  function hasCachedLast() {
    var ms = (state.store && state.store.modules) || {};
    for (var k in ms) {
      if (!Object.prototype.hasOwnProperty.call(ms, k)) continue;
      if (ms[k] && Number(ms[k].last) > 1) return true;
    }
    return false;
  }
  /* 서버 조회가 끝났을 때: 대기 셸을 보여 주던 중이면 현재 라우트(해시 보존)를 다시 타고,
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
      state.ready = { owner: uid, epoch: epoch, progress: 'pending', last: 'pending' };
    }
    var still = function () { return !transitionGate.active && epoch === (state.accountEpoch || 0) && uid === currentUid() && state.storeOwner === uid && state.ready.owner === uid && state.ready.epoch === epoch; };
    var doProgress = which !== 'last';
    var doLast = which !== 'progress';
    if (doProgress) {
      state.ready.progress = 'pending';
      state.sb.from('hse_edu_progress').select('user_id,course_id,module_id,quiz_score,completed_at').then(function (r) {
        if (!still()) return;
        if (r && r.error) { state.serverReady = false; setStorageBadge('readfail'); state.ready.progress = 'error'; onReadinessChange(); return; }
        state.serverReady = true; setStorageBadge('server');
        var changed = false;
        (r && Array.isArray(r.data) ? r.data : []).forEach(function (row) {
          if (!row || !row.user_id || String(row.user_id) !== uid) return;   /* 명시 소유자 일치만 허용(fail-closed) */
          var mid = /^risk-[a-d](\d{2})$/.exec(String(row.module_id || ''));
          if (!mid) return;
          var id = String(row.course_id || '').replace('risk-', '').toUpperCase() + '-' + mid[1];
          var ms = modStore(id);
          if (!ms.done) { ms.done = true; ms.quizScore = row.quiz_score; changed = true; }
        });
        if (!still()) return;
        if (changed) saveStore();
        state.ready.progress = 'ok';
        onReadinessChange();
      }).catch(function () { if (still()) { state.serverReady = false; setStorageBadge('readfail'); state.ready.progress = 'error'; onReadinessChange(); } });
    }
    if (doLast) {
      state.ready.last = 'pending';
      state.sb.from('risk_learning_state').select('user_id,module_id,last_lesson_no,content_version,updated_at').then(function (r) {
        if (!still()) return;
        if (!r || r.error || !Array.isArray(r.data)) { state.ready.last = 'error'; onReadinessChange(); return; }
        var changed = false;
        r.data.forEach(function (row) {
          if (!row || !row.user_id || String(row.user_id) !== uid) return;   /* 명시 소유자 일치만 허용(fail-closed) */
          var id = moduleIdFromRow(row.module_id);
          if (!id) return;
          var ms = modStore(id);
          var last = Math.max(1, Number(row.last_lesson_no) || 1);
          if (ms.last !== last) { ms.last = last; changed = true; }
        });
        if (!still()) return;
        if (changed) saveStore();
        state.ready.last = 'ok';
        onReadinessChange();
      }).catch(function () { if (still()) { state.ready.last = 'error'; onReadinessChange(); } });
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
  function retryLast() {
    if (transitionGate.active) return;
    if (!memberOwnerReady()) return;
    state.ready.last = 'pending';
    state.pendingShown = false;
    if (state.cat) route();
    pullServer('last');
  }
  function moduleIdFromRow(mid) {
    var m = /^risk-([a-d])(\d{2})$/.exec(String(mid || ''));
    return m ? (m[1].toUpperCase() + '-' + m[2]) : null;
  }
  function rowId(id) {
    var m = /^([A-D])-(\d{2})$/.exec(String(id || '').toUpperCase());
    return m ? ('risk-' + m[1].toLowerCase() + m[2]) : null;
  }
  function pushLearningState(id, lessonNo) {
    if (!state.sb || !state.session || state.serverReady === false) return;
    if (transitionGate.active) return;
    var rid = rowId(id); if (!rid) return;
    var uid = currentUid(); if (!uid) return;
    var epoch = state.accountEpoch || 0;
    var same = function () { return !transitionGate.active && epoch === (state.accountEpoch || 0) && uid === currentUid(); };
    state.sb.from('risk_learning_state').upsert({
      user_id: uid, module_id: rid, last_lesson_no: lessonNo,
      content_version: (state.mod && state.mod.version) || '1.0.0'
    }, { onConflict: 'user_id,module_id' }).select('user_id').then(function (r) {
      if (!same()) return;
      if (r && r.error) { state.serverReady = false; setStorageBadge('noserver'); return; }
      if (r && !echoOwnerOk(r.data, uid)) { state.serverReady = false; setStorageBadge('noserver'); }
    }).catch(function () { });
  }
  function pushProgress(id, score) {
    if (!state.sb || !state.session || state.serverReady === false) return;
    if (transitionGate.active) return;
    var rid = rowId(id); if (!rid) return;
    var uid = currentUid(); if (!uid) return;
    var epoch = state.accountEpoch || 0;
    var same = function () { return !transitionGate.active && epoch === (state.accountEpoch || 0) && uid === currentUid(); };
    var courseId = 'risk-' + rid.charAt(5);
    state.sb.from('hse_edu_progress').upsert({
      user_id: uid, course_id: courseId, module_id: rid, quiz_score: score
    }, { onConflict: 'user_id,module_id' }).select('user_id').then(function (r) {
      if (!same()) return;
      if (r && r.error) { state.serverReady = false; setStorageBadge('noserver'); return; }
      if (r && !echoOwnerOk(r.data, uid)) { state.serverReady = false; setStorageBadge('noserver'); }
    }).catch(function () { });
  }
  function pushAttempt(id, score, max, passed, answers) {
    if (!state.sb || !state.session || state.serverReady === false) return;
    if (transitionGate.active) return;
    var uid = currentUid(); if (!uid) return;
    var epoch = state.accountEpoch || 0;
    var same = function () { return !transitionGate.active && epoch === (state.accountEpoch || 0) && uid === currentUid(); };
    state.sb.from('risk_attempts').insert({
      user_id: uid, module_id: String(id).toUpperCase(), score: score, max_score: max,
      passed: !!passed, answers: answers || {}, content_version: (state.mod && state.mod.version) || '1.0.0'
    }).select('user_id').then(function (r) {
      if (!same()) return;
      if (r && r.error) { /* 테이블 미적용이면 조용히 로컬 저장만 */ return; }
      if (r && !echoOwnerOk(r.data, uid)) { state.serverReady = false; setStorageBadge('noserver'); }
    }).catch(function () { });
  }

  /* ---------------- 데이터 로드 ---------------- */
  function fetchJson(path) {
    return fetch(path, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }
  function loadCatalog() {
    return fetchJson(DATA + 'catalog-risk.json').then(function (j) { state.cat = j; });
  }
  function loadLegal() {
    return fetchJson(DATA + 'legal-references.json').then(function (j) { state.legal = j; });
  }
  function findCourse(id) {
    var cs = (state.cat && state.cat.courses) || [];
    for (var i = 0; i < cs.length; i++) if (cs[i].id === id) return cs[i];
    return null;
  }
  function allModules() {
    var out = [];
    ((state.cat && state.cat.courses) || []).forEach(function (c) {
      (c.modules || []).forEach(function (m) { out.push({ course: c, m: m }); });
    });
    return out;
  }
  function findModule(id) {
    var list = allModules();
    for (var i = 0; i < list.length; i++) if (String(list[i].m.id).toUpperCase() === String(id).toUpperCase()) return list[i];
    return null;
  }
  function loadModule(id) {
    var found = findModule(id);
    if (!found) return Promise.reject(new Error('module_not_found'));
    if (state.mod && state.modId === String(id).toUpperCase()) return Promise.resolve(state.mod);
    return fetchJson(found.m.file).then(function (j) { state.mod = j; state.modId = String(id).toUpperCase(); return j; });
  }
  function levelLabel(l) { return ({ Basic: '기초', Practitioner: '실무', Advanced: '전문' })[l] || l; }
  /* 과정 레벨 표시 — 모듈 레벨을 모아 3단계를 모두 포함하면 '전체 레벨'(예: D 종합실무) */
  function courseLevel(c) {
    var seen = {};
    (c.modules || []).forEach(function (m) { (m.level || []).forEach(function (l) { seen[l] = 1; }); });
    var keys = Object.keys(seen);
    if (keys.length >= 3) return { label: '전체 레벨', tone: 'bg-slate-100 text-slate-700 border-slate-300' };
    if (c.level && seen[c.level]) return { label: levelLabel(c.level), tone: levelTone(c.level) };
    return { label: keys.map(levelLabel).join('·') || levelLabel(c.level), tone: levelTone(c.level) };
  }
  function levelTone(l) {
    return ({ Basic: 'bg-emerald-50 text-emerald-700 border-emerald-200', Practitioner: 'bg-sky-50 text-sky-700 border-sky-200', Advanced: 'bg-violet-50 text-violet-700 border-violet-200' })[l] || 'bg-slate-100 text-slate-600 border-slate-200';
  }

  /* ---------------- 라우팅 ---------------- */
  function go(h) { if (location.hash === h) route(); else location.hash = h; }
  /* HSE-INITIAL-STATE-UX-01 — 세션 확인 전(또는 전환 잠금 중·회원 서버 기록 확인 중)에는 캐시·게스트 진도로 그리지 않는다.
     공개 카탈로그 데이터는 따로 불러오되, 진도에 기대는 화면은 중립 확인 셸만 보여 준다.
     게스트(accountUid='')는 서버 기록이 없는 이 기기 저장 범위라 기다리지 않는다. */
  function dataPending() {
    if (state.accountUid === null || transitionGate.active) return true;
    if (state.accountUid === '') return false;
    if (!memberOwnerReady()) return true;
    return state.ready.progress === 'pending' || state.ready.last === 'pending';
  }
  function renderDataPending() {
    try {
      showView('viewHome');
      var rb = $('resumeBox'); if (rb) { rb.classList.add('hidden'); rb.innerHTML = ''; }
      var g = $('courseGrid');
      if (g) {
        if (state.authError) {
          g.setAttribute('data-data-state', 'error'); g.setAttribute('aria-busy', 'false');
          g.innerHTML = '<div class="card p-5 text-[13px] text-rose-700" role="alert">로그인 상태를 확인하지 못했습니다. <button type="button" class="underline font-bold" onclick="RISK.retryAuth()">다시 확인</button></div>';
        } else if (memberOwnerReady() && state.ready.progress === 'error') {
          g.setAttribute('data-data-state', 'error'); g.setAttribute('aria-busy', 'false');
          g.innerHTML = '<div class="card p-5 text-[13px] text-rose-700" role="alert">학습 기록을 불러오지 못했습니다. <button type="button" class="underline font-bold" onclick="RISK.retryProgress()">다시 확인</button></div>';
        } else if (state.accountUid !== null && state.accountUid !== undefined && state.accountUid !== '') {
          g.setAttribute('data-data-state', 'pending'); g.setAttribute('aria-busy', 'true');
          g.innerHTML = '<div class="card p-5 text-[13px] text-slate-500" role="status" aria-live="polite">학습 기록을 확인하는 중입니다…</div>';
        } else {
          g.setAttribute('data-data-state', 'pending'); g.setAttribute('aria-busy', 'true');
          g.innerHTML = '<div class="card p-5 text-[13px] text-slate-500" role="status" aria-live="polite">로그인 상태와 학습 진도를 확인하는 중입니다…</div>';
        }
      }
      ['homeStats', 'levelChips'].forEach(function (id) { var el = $(id); if (el) el.innerHTML = ''; });
      state.pendingShown = true;
    } catch (e) { }
  }
  function route() {
    if (transitionGate.active) {
      /* HSE-INITIAL-STATE-UX-01 — 인증 확인 실패(session-error) 셸은 잠금 중에도 보여 준다 */
      if (state.authError) renderDataPending();
      return;                 /* 계정 전환 잠금 중에는 그리지 않는다 */
    }
    if (dataPending()) { renderDataPending(); return; } /* 세션 확인 전·서버 기록 확인 중 — 캐시/게스트 진도로 그리지 않는다(현재 hash 유지) */
    var h = String(location.hash || '').replace(/^#/, '');
    if (state.cat && memberOwnerReady() && state.ready.progress === 'error' && !hasCachedProgress()) { renderDataPending(); return; }
    state.pendingShown = false;
    (function () { var g = $('courseGrid'); if (g) { g.setAttribute('data-data-state', 'ok'); g.setAttribute('aria-busy', 'false'); } })();
    closePlayer(true);
    if (h === '' || h === '/' || h === '/home') { state.view = 'home'; showView('viewHome'); renderHome(); window.scrollTo(0, 0); return; }
    var m;
    if ((m = /^\/course\/([\w-]+)$/.exec(h))) { state.view = 'course'; showView('viewCourse'); renderCourse(m[1]); window.scrollTo(0, 0); return; }
    if ((m = /^\/legal$/.exec(h))) { state.view = 'legal'; showView('viewLegal'); renderLegal(); window.scrollTo(0, 0); return; }
    if ((m = /^\/learn\/([\w-]+)(?:\/(\d+))?$/.exec(h))) {
      state.view = 'module'; showView('viewModule');
      var sidx = m[2] ? parseInt(m[2], 10) - 1 : null;
      /* 이어 학습 위치(last)를 서버에서 확인하지 못했으면 캐시 위치로 시작하지 않고 첫 슬라이드로 연다(잘못된 단원 방지). */
      if (sidx == null && memberOwnerReady() && state.ready.last !== 'ok') sidx = 0;
      openModuleLearn(m[1], sidx);
      return;
    }
    if ((m = /^\/module\/([\w-]+)$/.exec(h))) { state.view = 'module'; showView('viewModule'); renderModule(m[1].toUpperCase()); return; }
    state.view = 'home'; showView('viewHome'); renderHome();
  }
  function showView(id) {
    ['viewHome', 'viewCourse', 'viewModule', 'viewLegal'].forEach(function (v) {
      var el = $(v); if (el) el.classList.toggle('hidden', v !== id);
    });
  }

  /* ---------------- 대시보드 ---------------- */
  function courseProgress(c) {
    var total = (c.modules || []).length, done = 0;
    (c.modules || []).forEach(function (m) { if (modDone(m.id)) done++; });
    return { total: total, done: done, pct: total ? Math.round(done / total * 100) : 0 };
  }
  function filteredCourses() {
    var cs = (state.cat && state.cat.courses) || [];
    if (state.filterLvl === 'all') return cs;
    return cs.filter(function (c) {
      if (c.level === state.filterLvl) return true;
      return (c.modules || []).some(function (m) { return (m.level || []).indexOf(state.filterLvl) >= 0; });
    });
  }
  function renderHome() {
    if (!state.cat) {
      $('courseGrid').innerHTML = '<div class="card p-5 text-[13px] text-slate-500">과정 목록을 불러오는 중입니다…</div>';
      return;
    }
    var t = state.cat.totals || {};
    var st = $('homeStats');
    if (st) {
      var kpis = [
        { k: '과정', v: (state.cat.courses || []).length + '개' },
        { k: '모듈', v: (t.modules || 0) + '개' },
        { k: '전체 시간', v: t.hours_label || '22시간 30분' },
        { k: '기본 트랙', v: t.basic_track_label || '15시간 20분' }
      ];
      st.innerHTML = kpis.map(function (x) {
        return '<div class="kpi"><span class="v mono">' + esc(x.v) + '</span><span class="k">' + esc(x.k) + '</span></div>';
      }).join('');
    }
    var levels = [{ id: 'all', label: '전체' }].concat((state.cat.levels || []).map(function (l) {
      return { id: l.id, label: l.label + ' · ' + l.id };
    }));
    $('levelChips').innerHTML = levels.map(function (l) {
      return '<button type="button" class="lvl-btn' + (state.filterLvl === l.id ? ' on' : '') + '" data-lvl="' + esc(l.id) + '">' + esc(l.label) + '</button>';
    }).join('');
    Array.prototype.forEach.call($('levelChips').querySelectorAll('[data-lvl]'), function (b) {
      b.onclick = function () { state.filterLvl = b.getAttribute('data-lvl'); renderHome(); };
    });

    var cs = filteredCourses();
    var modCount = 0;
    cs.forEach(function (c) { modCount += (c.modules || []).length; });
    $('shownCount').textContent = cs.length;
    $('shownModules').textContent = modCount;

    var staleProg = memberOwnerReady() && state.ready.progress === 'error';
    $('courseGrid').setAttribute('data-data-state', staleProg ? 'stale' : 'ok');
    $('courseGrid').setAttribute('aria-busy', 'false');
    $('courseGrid').innerHTML = (staleProg ? staleNoticeHtml('이수 기록을', 'RISK.retryProgress()') : '') + cs.map(function (c) {
      var p = courseProgress(c);
      var lv = courseLevel(c);
      var tones = { A: '#0EA5E9', B: '#10B981', C: '#8B5CF6', D: '#F59E0B' };
      return '<article class="card course-card p-4 sm:p-5">' +
        '<span class="bar" style="background:' + (tones[c.code] || '#0F172A') + '"></span>' +
        '<div class="flex items-start justify-between gap-2">' +
        '<div class="min-w-0">' +
        '<p class="text-[11px] font-black tracking-wider text-slate-400">COURSE ' + esc(c.code) + '</p>' +
        '<h3 class="text-[15px] font-black text-navy-900 leading-snug mt-0.5">' + esc(c.title) + '</h3>' +
        '<p class="text-[11.5px] text-slate-500 mt-0.5">' + esc(c.subtitle || '') + '</p>' +
        '</div>' +
        '<span class="chip border ' + lv.tone + '">' + esc(lv.label) + '</span>' +
        '</div>' +
        '<p class="mt-2 text-[12px] leading-relaxed text-slate-600">' + esc(c.summary || '') + '</p>' +
        (c.review_note ? '<p class="mt-2 text-[11px] font-bold text-violet-700 bg-violet-50 border border-violet-200 rounded-lg px-2.5 py-1.5">' + esc(c.review_note) + '</p>' : '') +
        '<div class="mt-2.5 flex flex-wrap gap-1.5 text-[10.5px]">' +
        '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">' + (c.modules || []).length + '모듈</span>' +
        '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">' + esc(c.hours_label || hhmm(c.minutes)) + '</span>' +
        '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">' + esc(c.audience || '') + '</span>' +
        '</div>' +
        '<div class="mt-3 flex items-center gap-2">' +
        '<div class="prog flex-1"><span style="width:' + p.pct + '%"></span></div>' +
        '<span class="text-[11px] font-bold text-slate-500 mono">' + p.done + '/' + p.total + '</span>' +
        '</div>' +
        '<div class="mt-3 flex flex-wrap gap-1.5">' +
        '<a href="#/course/' + esc(c.id) + '" class="btn btn-dark">' + (p.done ? '이어서 학습' : '과정 보기') + '</a>' +
        '</div>' +
        '</article>';
    }).join('');

    renderResume();
  }
  /* 서버 기록을 확인하지 못했지만 이 기기에 같은 계정의 이전 캐시가 있을 때 — 현재 최신으로 단정하지 않고 '이전 기록'이라고 표시한다. */
  function staleNoticeHtml(whatPhrase, retry) {
    return '<div class="card p-4 mb-3 text-[12.5px] text-amber-900 bg-amber-50 border border-amber-300" role="alert" data-stale-cache="1">'
      + '<b>이 기기에 저장된 이전 기록입니다.</b> ' + esc(whatPhrase) + ' 서버에서 확인하지 못했습니다. 최신 기록이 아닐 수 있습니다. '
      + '<button type="button" class="underline font-bold" onclick="' + esc(retry) + '">다시 확인</button></div>';
  }
  function renderResume() {
    var box = $('resumeBox'); if (!box) return;
    /* 이어 학습 위치(last)를 서버에서 확인하지 못했으면 캐시된 슬라이드 번호를 현재 위치처럼 보여 주지 않는다. */
    if (memberOwnerReady() && state.ready.last === 'error') {
      if (!hasCachedLast()) { box.classList.add('hidden'); box.innerHTML = ''; return; }
      box.classList.remove('hidden');
      box.innerHTML = '<div class="card p-3.5 sm:p-4 border-amber-300 bg-amber-50/60" role="alert" data-stale-cache="1">' +
        '<div class="flex flex-wrap items-center gap-2">' +
        '<span class="chip bg-amber-500 text-white border border-amber-500">이어서 학습</span>' +
        '<span class="text-[12.5px] font-bold text-amber-900">이어 학습 위치를 서버에서 확인하지 못했습니다.</span>' +
        '<span class="text-[11px] text-slate-600">이 기기에 저장된 이전 위치는 최신이 아닐 수 있어 표시하지 않습니다.</span>' +
        '<button type="button" onclick="RISK.retryLast()" class="btn btn-line ml-auto">다시 확인</button>' +
        '</div></div>';
      return;
    }
    var list = allModules().filter(function (x) { return modDone(x.m.id) || (state.store.modules[x.m.id] && state.store.modules[x.m.id].last > 1); });
    if (!list.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    var x = list[0], ms = state.store.modules[x.m.id];
    box.classList.remove('hidden');
    box.innerHTML = '<div class="card p-3.5 sm:p-4 border-amber-300 bg-amber-50/60">' +
      '<div class="flex flex-wrap items-center gap-2">' +
      '<span class="chip bg-amber-500 text-white border border-amber-500">이어서 학습</span>' +
      '<span class="text-[13px] font-black text-navy-900">' + esc(x.m.id) + ' · ' + esc(x.m.title) + '</span>' +
      '<span class="text-[11px] text-slate-500">' + (modDone(x.m.id) ? '이수 완료 · 복습' : ('슬라이드 ' + (ms.last || 1) + '부터')) + '</span>' +
      '<a href="#/learn/' + esc(x.m.id) + '/' + (ms.last || 1) + '" class="btn btn-amber ml-auto">' + (modDone(x.m.id) ? '복습하기' : '이어보기') + '</a>' +
      '<a href="#/module/' + esc(x.m.id) + '" class="btn btn-line">학습 화면</a>' +
      '</div></div>';
  }

  /* ---------------- 과정 상세 ---------------- */
  function renderCourse(cid) {
    var c = findCourse(cid);
    if (!c) { $('courseHead').innerHTML = '<div class="card p-5 text-[13px] text-rose-600">과정을 찾을 수 없습니다.</div>'; $('courseModules').innerHTML = ''; return; }
    var p = courseProgress(c);
    var lvc = courseLevel(c);
    var staleProg2 = memberOwnerReady() && state.ready.progress === 'error';
    var staleLast2 = memberOwnerReady() && state.ready.last === 'error';
    var lastOk2 = !(memberOwnerReady() && state.ready.last !== 'ok');
    $('courseHead').innerHTML = (staleProg2 ? staleNoticeHtml('이수 기록을', 'RISK.retryProgress()') : '') + (staleLast2 ? staleNoticeHtml('이어 학습 위치를', 'RISK.retryLast()') : '') +
      '<div class="card p-4 sm:p-6">' +
      '<div class="flex flex-wrap items-center gap-2">' +
      '<span class="chip bg-navy-900 text-amber-300 border border-navy-900">COURSE ' + esc(c.code) + '</span>' +
      '<span class="chip border ' + lvc.tone + '">' + esc(lvc.label) + (lvc.label === '전체 레벨' ? '' : ' · ' + esc(c.level || '')) + '</span>' +
      '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">' + esc(c.hours_label || hhmm(c.minutes)) + '</span>' +
      '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">' + (c.modules || []).length + '개 모듈</span>' +
      '</div>' +
      '<h1 class="mt-2 text-lg sm:text-xl font-black text-navy-900">' + esc(c.title) + '</h1>' +
      '<p class="mt-1 text-[12.5px] leading-relaxed text-slate-600">' + esc(c.summary || '') + '</p>' +
      '<div class="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11.5px]">' +
      '<p class="text-slate-500"><b class="text-slate-700">대상</b> · ' + esc(c.audience || '') + '</p>' +
      '<p class="text-slate-500"><b class="text-slate-700">근거</b> · ' + esc(c.legal_short || '') + '</p>' +
      '</div>' +
      (c.review_note ? '<p class="mt-2.5 text-[11.5px] font-bold text-violet-700 bg-violet-50 border border-violet-200 rounded-lg px-2.5 py-2">전문 검토 권장 · ' + esc(c.review_note.replace('전문 검토 권장 — ', '')) + '</p>' : '') +
      '<div class="mt-3 flex items-center gap-2"><div class="prog flex-1"><span style="width:' + p.pct + '%"></span></div>' +
      '<span class="text-[11.5px] font-bold text-slate-600 mono">' + p.done + ' / ' + p.total + ' 이수</span></div>' +
      '</div>';

    $('courseModules').innerHTML = '<div class="card p-4 sm:p-5">' +
      '<div class="flex items-center justify-between gap-2 flex-wrap"><h2 class="text-[15px] font-black text-navy-900">모듈 (' + (c.modules || []).length + ')</h2>' +
      '<span class="text-[11px] text-slate-500">지금은 A-02 모듈을 학습할 수 있고, 나머지 모듈은 순차 공개됩니다</span></div>' +
      '<div class="mt-3 space-y-2">' + (c.modules || []).map(function (m) {
        var ready = !!(m.file && String(m.file).indexOf('a-02') >= 0);
        var done = modDone(m.id);
        var ms = state.store.modules[m.id];
        return '<div class="mod-row' + (ready ? ' ready' : '') + '">' +
          '<span class="mod-no">' + esc(m.id) + '</span>' +
          '<div class="min-w-0 flex-1">' +
          '<div class="flex flex-wrap items-center gap-1.5">' +
          '<a href="#/module/' + esc(m.id) + '" class="text-[13px] font-black text-navy-900 hover:text-amber-700">' + esc(m.title) + '</a>' +
          (ready ? '<span class="pill bg-amber-100 text-amber-800 border border-amber-200">학습 가능 · 시범</span>' : '<span class="pill bg-slate-100 text-slate-500 border border-slate-200">준비 중</span>') +
          (done ? '<span class="pill bg-emerald-100 text-emerald-700 border border-emerald-200">이수</span>' : '') +
          '</div>' +
          '<p class="text-[11px] text-slate-500 mt-0.5">' + m.minutes + '분 · ' + (m.level || []).map(levelLabel).join('·') + ' · 산출물: ' + esc(m.deliverable || '') + '</p>' +
          (ms && ms.last > 1 && !done && lastOk2 ? '<p class="text-[10.5px] text-amber-700 mt-0.5">이어보기 위치 · 슬라이드 ' + ms.last + '</p>' : '') +
          '</div>' +
          '<div class="flex flex-col gap-1 shrink-0">' +
          '<a href="' + (ready ? ('#/module/' + esc(m.id)) : ('#/module/' + esc(m.id))) + '" class="btn btn-line !py-1.5 !px-2.5 !text-[11px]">' + (ready ? '학습' : '안내') + '</a>' +
          '</div></div>';
      }).join('') + '</div></div>';
  }

  /* ---------------- 모듈 — 준비 중 ---------------- */
  function renderPlanned(id) {
    if (transitionGate.active) return;
    var f = findModule(id); if (!f) { $('moduleHead').innerHTML = ''; $('moduleBody').innerHTML = '<div class="card p-5 text-[13px] text-rose-600">모듈을 찾을 수 없습니다.</div>'; $('secNavWrap').innerHTML = ''; return; }
    $('modBackLabel').textContent = f.course.title;
    $('modBackLabel').parentNode.setAttribute('href', '#/course/' + f.course.id);
    $('moduleHead').innerHTML = '<div class="card p-4 sm:p-6">' +
      '<div class="flex flex-wrap items-center gap-2">' +
      '<span class="chip bg-navy-900 text-amber-300 border border-navy-900">' + esc(f.m.id) + '</span>' +
      '<span class="chip border ' + levelTone((f.m.level || ['Basic'])[0]) + '">' + esc((f.m.level || []).map(levelLabel).join(' · ')) + '</span>' +
      '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">' + f.m.minutes + '분</span>' +
      '<span class="chip bg-slate-100 text-slate-500 border border-slate-200">준비 중</span>' +
      '</div>' +
      '<h1 class="mt-2 text-lg sm:text-xl font-black text-navy-900">' + esc(f.m.title) + '</h1>' +
      '<p class="mt-1 text-[12.5px] text-slate-600">' + esc(f.course.title) + ' · ' + esc(f.m.deliverable || '') + '</p>' +
      '</div>';
    $('secNavWrap').innerHTML = '';
    $('moduleBody').innerHTML = '<div class="planned">' +
      '<p class="text-[14px] font-black text-navy-900">이 모듈은 아직 제작 전입니다</p>' +
      '<p class="mt-1.5 text-[12.5px] leading-relaxed text-slate-600">이 모듈은 아직 공개 전입니다. 지금은 <a href="#/module/A-02" class="font-bold text-amber-700 underline">A-02 산업안전보건법 및 위험성평가 법적 의무</a>를 먼저 학습하실 수 있습니다.</p>' +
      '<div class="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11.5px] text-slate-600">' +
      '<p><b class="text-slate-800">선수 모듈</b> · ' + esc((f.m.prerequisites || []).join(', ') || '없음') + '</p>' +
      '<p><b class="text-slate-800">산출물</b> · ' + esc(f.m.deliverable || '') + '</p>' +
      '<p><b class="text-slate-800">과정</b> · ' + esc(f.course.title) + '</p>' +
      '<p><b class="text-slate-800">레벨</b> · ' + esc((f.m.level || []).map(levelLabel).join(' · ')) + '</p>' +
      '</div>' +
      '<div class="mt-3"><a href="#/course/' + esc(f.course.id) + '" class="btn btn-line">과정으로 돌아가기</a></div>' +
      '</div>';
  }

  /* ---------------- 모듈 — A-02 전체 학습 화면 ---------------- */
  var SEC = [
    { id: 'sec-obj', no: 1, t: '교육목표', s: '이 모듈을 마치면 할 수 있는 것' },
    { id: 'sec-pre', no: 2, t: '사전지식', s: '시작 전에 알아야 할 것' },
    { id: 'sec-law', no: 3, t: '법적 근거', s: '11필드 조문 카드' },
    { id: 'sec-theory', no: 4, t: '상세 이론 · 슬라이드', s: '23장 강의 · 8개 이론 섹션' },
    { id: 'sec-gloss', no: 5, t: '전문용어', s: '용어 해설' },
    { id: 'sec-case', no: 6, t: '현장 사례', s: '9필드 사례 카드' },
    { id: 'sec-media', no: 7, t: '도면 · 시각자료', s: '사진 · 도해' },
    { id: 'sec-practice', no: 8, t: '실습 12상황', s: '위반/적법 판정' },
    { id: 'sec-quiz', no: 9, t: '퀴즈 12문항', s: '해설 포함' },
    { id: 'sec-check', no: 10, t: '체크리스트', s: '현장 적용' }
  ];
  function renderModule(id) {
    id = String(id).toUpperCase();
    var f = findModule(id);
    if (!f) { renderPlanned(id); return; }
    if (id !== 'A-02') { renderPlanned(id); return; }
    loadModule(id).then(function (mod) {
      if (transitionGate.active) return;                 /* 계정 전환 잠금 중에는 그리지 않는다 */
      renderModuleFull(mod, f);
    }).catch(function () {
      renderPlanned(id);
    });
  }
  function renderModuleFull(mod, f) {
    if (transitionGate.active) return;
    $('modBackLabel').textContent = f.course.title;
    $('modBackLabel').parentNode.setAttribute('href', '#/course/' + f.course.id);
    var ms = modStore(mod.id);
    var practiceDone = practiceScore(mod), quizDone = quizPassed(mod);
    var qn = quizTotal(mod), qneed = quizNeed(mod), pn = pracTotal(mod), pneed = pracNeed(mod);
    SEC[7].t = '실습 ' + pn + '상황'; SEC[7].s = '위반/적법 판정';
    SEC[8].t = '퀴즈 ' + qn + '문항'; SEC[8].s = '해설 포함';
    var lastOkM = !(memberOwnerReady() && state.ready.last !== 'ok');
    var lastAt = (lastOkM && ms.last > 1) ? ms.last : 1;
    var staleProgM = memberOwnerReady() && state.ready.progress === 'error';
    var staleLastM = memberOwnerReady() && state.ready.last === 'error';
    $('moduleHead').innerHTML = (staleProgM ? staleNoticeHtml('이수 기록을', 'RISK.retryProgress()') : '') + (staleLastM ? staleNoticeHtml('이어 학습 위치를', 'RISK.retryLast()') : '') +
      '<div class="card p-4 sm:p-6">' +
      '<div class="flex flex-wrap items-center gap-1.5">' +
      '<span class="chip bg-navy-900 text-amber-300 border border-navy-900">' + esc(mod.id) + '</span>' +
      '<span class="chip border ' + levelTone((mod.level || ['Basic'])[0]) + '">' + esc((mod.level || []).map(levelLabel).join(' · ')) + ' · ' + esc((mod.level || []).join('/')) + '</span>' +
      '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">' + mod.minutes + '분 · 슬라이드 ' + mod.slides.length + '장</span>' +
      '<span class="chip bg-amber-50 text-amber-800 border border-amber-200">시범 모듈 전체 공개</span>' +
      '<span class="chip bg-slate-100 text-slate-500 border border-slate-200">' + esc(mod.version) + '</span>' +
      '</div>' +
      '<h1 class="mt-2 text-lg sm:text-xl font-black text-navy-900">' + esc(mod.title) + '</h1>' +
      '<p class="mt-1 text-[12.5px] text-slate-600 leading-relaxed">' + esc(mod.subtitle || '') + '</p>' +
      '<div class="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1 text-[11.5px] text-slate-500">' +
      '<p><b class="text-slate-700">대상</b> · ' + esc(mod.audience || '') + '</p>' +
      '<p><b class="text-slate-700">법령 기준일</b> · ' + esc(mod.legal_basis_date || '') + ' (법 ' + esc((mod.law_effective || {}).osh || '') + ' · 고시 ' + esc((mod.law_effective || {}).notice || '') + ')</p>' +
      '<p><b class="text-slate-700">선수 모듈</b> · ' + esc((mod.prerequisite_modules || []).join(', ') || '없음') + '</p>' +
      '<p id="hdrPassRule"><b class="text-slate-700">이수 기준</b> · 퀴즈 ' + qn + '문항 중 ' + qneed + '문항 이상 · 실습 ' + pn + '상황 중 ' + pneed + '상황 이상</p>' +
      '</div>' +
      '<div class="mt-3 flex flex-wrap items-center gap-2">' +
      '<a href="#/learn/' + esc(mod.id) + '/' + lastAt + '" class="btn btn-amber">▶ ' + (lastAt > 1 ? '슬라이드 ' + lastAt + '부터 이어보기' : '슬라이드 강의 시작') + '</a>' +
      '<button type="button" class="btn btn-line" data-goto="sec-law">법령 근거 ' + (mod.legal_refs || []).length + '</button>' +
      '<button type="button" class="btn btn-line" data-goto="sec-practice">실습 ' + pn + '</button>' +
      '<button type="button" class="btn btn-line" data-goto="sec-quiz">퀴즈 ' + qn + '</button>' +
      '<span class="ml-auto flex flex-wrap items-center gap-1.5 text-[11px]">' +
      '<span id="hdrPracPill" class="pill ' + (practiceDone.passed ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-600 border border-slate-200') + '">실습 ' + practiceDone.ok + '/' + practiceDone.total + '</span>' +
      '<span id="hdrQuizPill" class="pill ' + (quizDone ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-600 border border-slate-200') + '">퀴즈 ' + (ms.quizScore == null ? '미응시' : ms.quizScore + '/' + qn) + '</span>' +
      '<span id="hdrDonePill" class="pill bg-emerald-600 text-white border border-emerald-600"' + (ms.done ? '' : ' style="display:none"') + '>이수 완료</span>' +
      '</span></div>' +
      '</div>';

    $('secNavWrap').innerHTML = '<div class="inner">' + SEC.map(function (s) {
      return '<button type="button" class="an-btn" data-goto="' + s.id + '" aria-label="' + esc(s.no + '. ' + s.t) + '로 이동">' + s.no + '. ' + esc(s.t) + '</button>';
    }).join('') + '</div>';
    Array.prototype.forEach.call(document.querySelectorAll('[data-goto]'), function (b) {
      b.onclick = function () {
        var el = $(b.getAttribute('data-goto'));
        if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      };
    });
    syncSecOffset();

    $('moduleBody').innerHTML =
      secObjectives(mod) + secPrereq(mod) + secLegal(mod) + secTheory(mod) +
      secGlossary(mod) + secCases(mod) + secMedia(mod) + secPractice(mod) + secQuiz(mod) + secChecklist(mod);

    bindModuleEvents(mod);
    bindSectionSpy();
  }
  function secHead(s, extra) {
    return '<div class="flex items-start gap-2.5 mb-3">' +
      '<span class="sec-no">' + s.no + '</span>' +
      '<div class="min-w-0"><h2 class="sec-title">' + esc(s.t) + '</h2><p class="sec-sub">' + esc(s.s) + (extra ? ' · ' + extra : '') + '</p></div></div>';
  }
  function secObjectives(mod) {
    return '<section id="sec-obj" class="sec card p-4 sm:p-5">' + secHead(SEC[0], (mod.objectives || []).length + '개') +
      '<div class="space-y-2">' + (mod.objectives || []).map(function (g, i) {
        return '<div class="goal"><b>' + (i + 1) + '</b><span class="text-[12.5px] leading-relaxed text-slate-700">' + esc(g) + '</span></div>';
      }).join('') + '</div>' +
      '<p class="mt-2.5 text-[11px] text-slate-400 leading-relaxed">모든 목표는 행동 동사로 적었습니다. 수업 후 스스로 말해 보고, 아래 실습·퀴즈에서 확인하세요.</p>' +
      '</section>';
  }
  function secPrereq(mod) {
    return '<section id="sec-pre" class="sec card p-4 sm:p-5">' + secHead(SEC[1], (mod.prereq_compact || (mod.prerequisites || [])).length + '개') +
      '<div class="space-y-2">' + (mod.prerequisites || []).map(function (p, i) {
        return '<div class="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-2.5">' +
          '<span class="w-5 h-5 rounded-md bg-white border border-slate-300 text-[10.5px] font-black text-slate-500 flex items-center justify-center shrink-0">' + (i + 1) + '</span>' +
          '<span class="text-[12.5px] leading-relaxed text-slate-700">' + esc(p) + '</span></div>';
      }).join('') + '</div>' +
      '<div class="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">' +
      '<span class="text-slate-500">선수 모듈:</span>' +
      (mod.prerequisite_modules || []).map(function (x) { return '<a href="#/module/' + esc(x) + '" class="chip bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200">' + esc(x) + '</a>'; }).join('') +
      '</div></section>';
  }
  function legalFieldCard(ref, open) {
    var has = function (v) { return v != null && String(v).trim() !== ''; };
    var body = '';
    if (has(ref.text_full)) body += '<div class="fld-row"><div class="fld-k">조문 원문</div><div class="fld-v whitespace-pre-line">' + esc(ref.text_full) + (ref.excerpt ? ' <span class="chip bg-slate-100 text-slate-500 border border-slate-200">발췌</span>' : '') + '</div></div>';
    if (ref.paragraphs && ref.paragraphs.length) {
      body += '<div class="fld-row"><div class="fld-k">항별 정리</div><div class="fld-v"><ul class="space-y-1">' + ref.paragraphs.map(function (p) {
        return '<li><b class="text-navy-900">' + esc(p.no) + '</b> ' + esc(p.text) + (p.amended ? ' <span class="text-[10.5px] text-slate-400">(' + esc(p.amended) + ')</span>' : '') + '</li>';
      }).join('') + '</ul></div></div>';
    }
    if (has(ref.plain)) body += '<div class="fld-row"><div class="fld-k">쉬운 해설</div><div class="fld-v">' + esc(ref.plain) + '</div></div>';
    if (has(ref.target)) body += '<div class="fld-row"><div class="fld-k">적용 대상</div><div class="fld-v">' + esc(ref.target) + '</div></div>';
    if (has(ref.employer_duty)) body += '<div class="fld-row"><div class="fld-k">사업주 의무</div><div class="fld-v">' + esc(ref.employer_duty) + '</div></div>';
    if (has(ref.worker_role)) body += '<div class="fld-row"><div class="fld-k">근로자 역할</div><div class="fld-v">' + esc(ref.worker_role) + '</div></div>';
    if (has(ref.example)) body += '<div class="fld-row"><div class="fld-k">실무 사례</div><div class="fld-v">' + esc(ref.example) + '</div></div>';
    if (has(ref.effective_date) || has(ref.content_since)) body += '<div class="fld-row"><div class="fld-k">시행일</div><div class="fld-v">현행 표시 ' + esc(ref.effective_date || '-') + (has(ref.content_since) ? ' · 개정 내용 적용 ' + esc(ref.content_since) : '') + '</div></div>';
    if (has(ref.history)) body += '<div class="fld-row"><div class="fld-k">개정 이력</div><div class="fld-v">' + esc(ref.history) + '</div></div>';
    if (has(ref.source_url)) body += '<div class="fld-row"><div class="fld-k">공식 출처</div><div class="fld-v"><a href="' + esc(ref.source_url) + '" target="_blank" rel="noopener" class="text-sky-700 underline break-all">' + esc(ref.source_url) + '</a></div></div>';
    return '<details class="lawcard" ' + (open ? 'open' : '') + '>' +
      '<summary><span class="chip bg-navy-900 text-amber-300 border border-navy-900 shrink-0">' + esc(ref.law_level || '조문') + '</span>' +
      '<span class="min-w-0"><span class="block text-[12.5px] font-black text-navy-900 leading-snug">' + esc(ref.law) + ' ' + esc(ref.article) + (ref.item ? ' ' + esc(ref.item) : '') + '</span>' +
      '<span class="block text-[11px] text-slate-500 mt-0.5">' + esc(ref.title || '') + '</span></span>' +
      '<span class="ml-auto text-[10.5px] text-slate-400 shrink-0">11필드</span></summary>' +
      '<div class="body">' + body + '</div></details>';
  }
  function secLegal(mod) {
    var refs = mod.legal_refs || [];
    return '<section id="sec-law" class="sec card p-4 sm:p-5">' + secHead(SEC[2], refs.length + '개 조문 · 항목을 누르면 원문이 열립니다') +
      '<div class="space-y-2">' + refs.map(function (r, i) { return legalFieldCard(r, i === 0); }).join('') + '</div>' +
      '<div class="mt-3 flex flex-wrap items-center gap-2">' +
      '<a href="#/legal" class="btn btn-line">법령 근거 전체 ' + ((state.legal && state.legal.entries) ? state.legal.entries.length : 23) + '항목 보기</a>' +
      '<span class="text-[11px] text-slate-400">개정 이력·출처까지 포함한 원문은 법령 근거 화면에 있습니다.</span>' +
      '</div></section>';
  }
  function secTheory(mod) {
    var th = mod.theory || [];
    return '<section id="sec-theory" class="sec card p-4 sm:p-5">' + secHead(SEC[3], '슬라이드 ' + mod.slides.length + '장 · ' + mod.minutes + '분') +
      '<div class="rounded-xl bg-navy-900 text-white p-3.5 sm:p-4 flex flex-wrap items-center gap-2">' +
      '<div class="min-w-0"><p class="text-[13px] font-black text-amber-300">🎙️ 강사 해설이 있는 슬라이드 강의</p>' +
      '<p class="text-[11.5px] text-slate-300 mt-0.5">' + mod.slides.length + '장 · ' + mod.minutes + '분 · 나레이션 자동 자막 · 순차 등장</p></div>' +
      '<a href="#/learn/' + esc(mod.id) + '/1" class="btn btn-amber ml-auto">강의 시작</a>' +
      '</div>' +
      '<div class="mt-3 space-y-3">' + th.map(function (s, i) {
        var h = '<div class="rounded-xl border border-slate-200 p-3.5">' +
          '<h3 class="text-[13.5px] font-black text-navy-900 leading-snug">' + esc(s.h2) + '</h3>' +
          '<div class="mt-1.5 space-y-1.5">' + (s.paras || []).map(function (p) {
            return '<p class="text-[12.5px] leading-relaxed text-slate-600">' + esc(p) + '</p>';
          }).join('') + '</div>';
        if (s.table && s.table.head) h += '<div class="mt-2.5 overflow-x-auto">' + tableHtml(s.table.head, s.table.rows) + '</div>';
        if (s.callout) {
          var tone = s.callout.type === 'warn' ? 'em-box' : 'bg-sky-50 border border-sky-200 rounded-xl p-3';
          h += '<div class="mt-2.5 ' + tone + '"><p class="text-[12px] leading-relaxed ' + (s.callout.type === 'warn' ? 'text-orange-900' : 'text-sky-900') + '"><b>' + (s.callout.type === 'warn' ? '주의' : '참고') + '</b> · ' + esc(s.callout.text) + '</p></div>';
        }
        h += '</div>';
        return h;
      }).join('') + '</div></section>';
  }
  function tableHtml(head, rows, cls) {
    return '<table class="check-table ' + (cls || '') + '"><thead><tr>' + head.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      (rows || []).map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') +
      '</tbody></table>';
  }
  function secGlossary(mod) {
    var g = mod.glossary || [];
    return '<section id="sec-gloss" class="sec card p-4 sm:p-5">' + secHead(SEC[4], g.length + '개 용어') +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">' + g.map(function (x) {
        return '<dl class="gloss"><dt>' + esc(x.term) + (x.en ? ' <span class="text-[10.5px] font-bold text-slate-400">' + esc(x.en) + '</span>' : '') + '</dt>' +
          '<dd>' + esc(x.def) + '</dd>' +
          (x.example ? '<dd class="mt-1 text-[11px] text-amber-800"><b>예</b> · ' + esc(x.example) + '</dd>' : '') + '</dl>';
      }).join('') + '</div></section>';
  }
  function secCases(mod) {
    var cs = mod.cases || [];
    var F = [['situation', '상황'], ['hazard', '유해·위험요인'], ['hazardous_situation', '위험한 상황'], ['consequence', '결과(재해 형태)'], ['existing_controls', '기존 안전조치'], ['risk_decision', '위험성 결정'], ['countermeasures', '개선대책'], ['residual_risk', '잔여위험'], ['refs', '근거']];
    return '<section id="sec-case" class="sec card p-4 sm:p-5">' + secHead(SEC[5], cs.length + '건 · 모두 가상(교육용)') +
      '<div class="space-y-3">' + cs.map(function (c) {
        return '<div class="case-box"><h4>' + esc(c.title) + ' <span class="chip bg-white/70 text-rose-800 border border-rose-200">' + esc(c.case_type || '가상(교육용)') + '</span></h4><dl>' +
          F.map(function (f) { return c[f[0]] ? '<dt>' + f[1] + '</dt><dd>' + esc(c[f[0]]) + '</dd>' : ''; }).join('') +
          '</dl></div>';
      }).join('') + '</div>' +
      '<p class="mt-2 text-[11px] text-slate-400">실제 재해 사례를 지어내지 않기 위해 A-02는 모두 가상 사례로 표기했습니다. 실제 사례는 공개 자료(KOSHA·고용노동부)를 인용하는 A-05·D-01에서 다룹니다.</p>' +
      '</section>';
  }
  function secMedia(mod) {
    var md = mod.media || [];
    var ready = md.filter(function (m) { return m.status === 'ready'; }).length;
    return '<section id="sec-media" class="sec card p-4 sm:p-5">' + secHead(SEC[6], ready + '/' + md.length + ' 제작 완료') +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' + md.map(function (m) {
        var inner = '';
        if (m.type === 'photo' && m.src) {
          inner = '<div class="img-wrap"><img src="' + esc(m.src) + '" alt="' + esc(m.alt || '') + '" loading="lazy" decoding="async" width="800" height="450">' + (m.caption ? '<span class="img-cap">' + esc(m.caption) + '</span>' : '') + '</div>';
        } else if (m.type === 'diagram') {
          var svg = window.RISK_DIAGRAM ? window.RISK_DIAGRAM(m.diagram_key) : '';
          inner = svg ? '<div class="svg-wrap">' + svg + '</div>' : '<div class="planned text-[12px] text-slate-500">도해 <b>' + esc(m.diagram_key) + '</b> 준비 중</div>';
        } else {
          inner = '<div class="planned"><p class="text-[12px] font-bold text-slate-600">' + esc(m.alt || '영상') + '</p><p class="text-[11px] text-slate-500 mt-1">' + esc(m.caption || '') + '</p></div>';
        }
        return '<figure class="rounded-xl border border-slate-200 p-2.5">' + inner +
          '<figcaption class="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">' +
          '<span class="chip ' + (m.status === 'ready' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500 border border-slate-200') + '">' + (m.status === 'ready' ? '제작 완료' : '제작 예정') + '</span>' +
          '<span>' + esc(m.verify_note || '') + '</span>' + (m.timestamp ? '<span class="mono">' + esc(m.timestamp) + '</span>' : '') +
          '</figcaption></figure>';
      }).join('') + '</div></section>';
  }
  /* 고정 섹션 내비 높이에 맞춰 점프 여백을 실측값으로 맞춘다(본문 첫 줄이 가려지지 않게). */
  function syncSecOffset() {
    var nav = $('secNavWrap');
    var h = nav ? nav.getBoundingClientRect().height : 0;
    var off = Math.round(h + 12);
    if (off < 56) off = 56;
    document.documentElement.style.setProperty('--sec-offset', off + 'px');
  }
  function updateHeaderBadges(mod) {
    if (!mod) return;
    var ms = modStore(mod.id);
    var sc = practiceScore(mod), qn = quizTotal(mod), qneed = quizNeed(mod);
    var p = $('hdrPracPill');
    if (p) {
      p.className = 'pill ' + (sc.passed ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-600 border border-slate-200');
      p.textContent = '실습 ' + sc.ok + '/' + sc.total;
    }
    var q = $('hdrQuizPill');
    if (q) {
      var qp = ms.quizScore != null && ms.quizScore >= qneed;
      q.className = 'pill ' + (qp ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-600 border border-slate-200');
      q.textContent = '퀴즈 ' + (ms.quizScore == null ? '미응시' : ms.quizScore + '/' + qn);
    }
    var d = $('hdrDonePill');
    if (d) d.style.display = ms.done ? '' : 'none';
  }
  function practiceScore(mod) {
    var ms = modStore(mod.id);
    var items = (mod.practice && mod.practice.items) || [];
    var ok = 0;
    items.forEach(function (it) { if (ms.practice[it.no] === it.answer) ok++; });
    return { ok: ok, total: items.length, passed: ok >= pracNeed(mod), answered: Object.keys(ms.practice).length };
  }
  function secPractice(mod) {
    var p = mod.practice || {}, items = p.items || [];
    var sc = practiceScore(mod);
    return '<section id="sec-practice" class="sec card p-4 sm:p-5">' + secHead(SEC[7], items.length + '상황 · ' + pracNeed(mod) + '개 이상 정답이면 통과') +
      '<p class="text-[12.5px] leading-relaxed text-slate-600">' + esc(p.prompt || '') + '</p>' +
      '<p class="mt-1.5 text-[11.5px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">' + esc(p.scenario || '') + '</p>' +
      '<div id="pracScore" class="mt-2.5 flex flex-wrap items-center gap-2">' +
      '<div class="prog flex-1 min-w-[140px]"><span style="width:' + Math.round(sc.ok / Math.max(1, sc.total) * 100) + '%"></span></div>' +
      '<span class="text-[11.5px] font-bold text-slate-600 mono">' + sc.ok + ' / ' + sc.total + ' 정답</span>' +
      (sc.passed ? '<span class="pill bg-emerald-100 text-emerald-700 border border-emerald-200">통과</span>' : '<span class="pill bg-slate-100 text-slate-500 border border-slate-200">' + pracNeed(mod) + '개 이상 필요</span>') +
      '</div>' +
      '<div class="mt-3 space-y-2">' + items.map(function (it) {
        var picked = modStore(mod.id).practice[it.no];
        var cls = picked ? (picked === it.answer ? 'ok' : 'ng') : '';
        return '<div class="prac-item ' + cls + '" data-prac="' + it.no + '">' +
          '<div class="flex items-start gap-2">' +
          '<span class="chip bg-navy-900 text-amber-300 border border-navy-900 shrink-0">' + it.no + '</span>' +
          '<p class="text-[12.5px] leading-relaxed text-slate-800">' + esc(it.situation) + '</p></div>' +
          '<div class="mt-2 flex flex-wrap gap-1.5">' + ['위반', '적법', '해당 없음'].map(function (v) {
            return '<button type="button" class="verdict' + (picked === v ? ' on' : '') + '" data-prac-ans="' + it.no + '" data-v="' + esc(v) + '">' + esc(v) + '</button>';
          }).join('') + '</div>' +
          (picked ? '<div class="mt-2 text-[11.5px] leading-relaxed ' + (picked === it.answer ? 'text-emerald-800' : 'text-rose-800') + '">' +
            '<b>' + (picked === it.answer ? '정답' : '오답 — 정답은 ' + esc(it.answer)) + '</b> · ' + esc(it.explain) +
            (it.refs && it.refs.length ? ' <span class="text-slate-500">[' + it.refs.map(refLabel).join(', ') + ']</span>' : '') + '</div>' : '') +
          '</div>';
      }).join('') + '</div>' +
      '<details class="mt-3 rounded-xl bg-slate-50 border border-slate-200 p-3"><summary class="text-[12px] font-black text-slate-700 cursor-pointer">채점 기준(루브릭) · AI 검토 포커스</summary>' +
      '<ol class="mt-2 list-decimal pl-4 space-y-1 text-[11.5px] text-slate-600">' + (p.rubric || []).map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ol>' +
      '<p class="mt-2 text-[11.5px] font-bold text-slate-700">AI 검토 포커스</p><ul class="mt-1 space-y-0.5 text-[11.5px] text-slate-600">' + (p.ai_review_focus || []).map(function (r) { return '<li>· ' + esc(r) + '</li>'; }).join('') + '</ul>' +
      '</details></section>';
  }
  function refLabel(id) {
    var refs = (state.mod && state.mod.legal_refs) || [];
    for (var i = 0; i < refs.length; i++) if (refs[i].id === id) return refs[i].law.replace('산업안전보건법', '산안법') + ' ' + refs[i].article + (refs[i].item ? ' ' + refs[i].item : '');
    var ent = (state.legal && state.legal.entries) || [];
    for (var j = 0; j < ent.length; j++) if (ent[j].id === id) return ent[j].law.replace('산업안전보건법', '산안법') + ' ' + ent[j].article;
    return id;
  }
  function quizStore(id) {
    id = String(id).toUpperCase();
    if (!state.quiz[id]) state.quiz[id] = { answers: {}, submitted: false, lastSig: null };
    return state.quiz[id];
  }
  /* 합격 기준은 모듈 데이터에서 계산한다(문항 수의 75%, 현재 12문항 → 9문항).
     모듈에 pass_rule 이 있으면 그 값을 우선 사용한다. */
  function passNeed(total, rule) {
    if (rule && typeof rule === 'object') {
      if (rule.min != null) return Number(rule.min);
      if (rule.ratio != null) return Math.max(1, Math.ceil(Number(total) * Number(rule.ratio)));
    }
    if (typeof rule === 'number' && rule > 0) return rule;
    return Math.max(1, Math.ceil(Number(total || 0) * 0.75));
  }
  function quizTotal(mod) { return ((mod && mod.quiz) || []).length; }
  function quizNeed(mod) { return passNeed(quizTotal(mod), mod && (mod.pass_rule || mod.quiz_pass)); }
  function pracTotal(mod) { return ((mod && mod.practice && mod.practice.items) || []).length; }
  function pracNeed(mod) { return passNeed(pracTotal(mod), mod && (mod.practice && (mod.practice.pass_rule || mod.practice.pass))); }
  function quizPassed(mod) {
    var ms = modStore(mod.id);
    return ms.quizScore != null && ms.quizScore >= quizNeed(mod);
  }
  function secQuiz(mod) {
    var qs = mod.quiz || [], q = quizStore(mod.id), ms = modStore(mod.id);
    var answered = Object.keys(q.answers).length;
    var qneed = quizNeed(mod);
    var ok = 0; qs.forEach(function (item, i) { if (q.answers[i] === item.a) ok++; });
    return '<section id="sec-quiz" class="sec card p-4 sm:p-5">' + secHead(SEC[8], qs.length + '문항 · ' + qneed + '문항 이상 통과') +
      '<div class="flex flex-wrap items-center gap-2 mb-2.5">' +
      '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">응답 ' + answered + '/' + qs.length + '</span>' +
      '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">정답 ' + ok + '</span>' +
      (ms.quizScore != null ? '<span class="pill ' + (ms.quizScore >= qneed ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' : 'bg-rose-100 text-rose-700 border border-rose-200') + '">최근 점수 ' + ms.quizScore + '/' + qs.length + '</span>' : '') +
      '<button type="button" id="btnQuizSubmit" class="btn btn-dark ml-auto" ' + (answered < qs.length ? 'disabled' : '') + '>채점하기(최종)</button>' +
      '<button type="button" id="btnQuizReset" class="btn btn-line">다시 풀기</button>' +
      '</div>' +
      '<div class="space-y-2.5">' + qs.map(function (item, i) {
        var sel = q.answers[i];
        return '<div class="rounded-xl border border-slate-200 p-3" data-quiz="' + i + '">' +
          '<p class="text-[12.5px] font-bold text-navy-900 leading-snug">Q' + (i + 1) + '. ' + esc(item.q) + ' <span class="chip bg-slate-100 text-slate-500 border border-slate-200 ml-1">' + esc(item.level || 'basic') + '</span></p>' +
          '<div class="mt-1.5 space-y-1">' + (item.o || []).map(function (o, oi) {
            var cls = 'opt';
            if (sel != null) { if (oi === item.a) cls += ' ok'; else if (oi === sel) cls += ' ng'; }
            return '<button type="button" class="' + cls + '" ' + (sel != null ? 'disabled' : '') + ' data-quiz-ans="' + i + '" data-o="' + oi + '"><span class="font-black shrink-0">' + '①②③④'.charAt(oi) + '</span><span>' + esc(o) + '</span></button>';
          }).join('') + '</div>' +
          (sel != null ? '<div class="mt-1.5 pl-2.5 py-1 border-l-[3px] border-amber-400"><p class="text-[11.5px] font-bold ' + (sel === item.a ? 'text-emerald-700' : 'text-rose-700') + '">' + (sel === item.a ? '정답입니다.' : '오답 — 정답은 ' + '①②③④'.charAt(item.a) + '입니다.') + '</p>' +
            '<p class="text-[11.5px] leading-relaxed text-slate-600 mt-0.5">' + esc(item.x) + '</p>' +
            (item.refs && item.refs.length ? '<p class="text-[10.5px] text-slate-500 mt-0.5">근거 · ' + item.refs.map(refLabel).join(', ') + '</p>' : '') + '</div>' : '') +
          '</div>';
      }).join('') + '</div></section>';
  }
  function secChecklist(mod) {
    var sm = mod.summary || {}, list = sm.field_checklist || [], ms = modStore(mod.id);
    var done = 0; list.forEach(function (_, i) { if (ms.checklist[i]) done++; });
    return '<section id="sec-check" class="sec card p-4 sm:p-5">' + secHead(SEC[9], list.length + '항목 · 누르면 체크') +
      '<div class="rounded-xl bg-slate-50 border border-slate-200 p-3 mb-3">' +
      '<p class="text-[12px] font-black text-slate-800 mb-1.5">핵심 요약</p>' +
      '<ul class="space-y-1 text-[11.8px] leading-relaxed text-slate-600">' + (sm.key_points || []).map(function (k) { return '<li>· ' + esc(k) + '</li>'; }).join('') + '</ul></div>' +
      '<div class="flex items-center gap-2 mb-2"><div class="prog flex-1"><span style="width:' + Math.round(done / Math.max(1, list.length) * 100) + '%"></span></div>' +
      '<span class="text-[11.5px] font-bold text-slate-600 mono" id="chkCount">' + done + '/' + list.length + '</span></div>' +
      '<div class="space-y-1.5">' + list.map(function (c, i) {
        return '<label class="chk' + (ms.checklist[i] ? ' done' : '') + '" data-chk="' + i + '"><input type="checkbox" ' + (ms.checklist[i] ? 'checked' : '') + ' data-chk-box="' + i + '"><span class="text-[12px] leading-relaxed text-slate-700">' + esc(c) + '</span></label>';
      }).join('') + '</div>' +
      (sm.next_modules && sm.next_modules.length ? '<p class="mt-3 text-[11.5px] text-slate-500">다음 모듈 · ' + sm.next_modules.map(function (x) { return '<span class="chip bg-slate-100 text-slate-700 border border-slate-200 mr-1">' + esc(x) + '</span>'; }).join('') + '</p>' : '') +
      '</section>';
  }

  /* ---------------- 모듈 이벤트 (실습·퀴즈·체크리스트·섹션 스파이) ---------------- */
  function bindModuleEvents(mod) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-prac-ans]'), function (b) {
      b.onclick = function () {
        if (transitionGate.active || state.storeOwner !== currentUid()) return;
        var no = Number(b.getAttribute('data-prac-ans')), v = b.getAttribute('data-v');
        var ms = modStore(mod.id);
        ms.practice[no] = v; saveStore();
        var card = document.querySelector('[data-prac="' + no + '"]');
        var it = (mod.practice.items || []).filter(function (x) { return x.no === no; })[0];
        if (card && it) {
          card.classList.remove('ok', 'ng');
          card.classList.add(v === it.answer ? 'ok' : 'ng');
          Array.prototype.forEach.call(card.querySelectorAll('[data-prac-ans]'), function (x) {
            x.classList.toggle('on', x.getAttribute('data-v') === v);
          });
          var old = card.querySelector('.prac-fb'); if (old) old.parentNode.removeChild(old);
          var fb = document.createElement('div');
          fb.className = 'prac-fb mt-2 text-[11.5px] leading-relaxed ' + (v === it.answer ? 'text-emerald-800' : 'text-rose-800');
          fb.innerHTML = '<b>' + (v === it.answer ? '정답' : '오답 — 정답은 ' + esc(it.answer)) + '</b> · ' + esc(it.explain) +
            (it.refs && it.refs.length ? ' <span class="text-slate-500">[' + it.refs.map(refLabel).join(', ') + ']</span>' : '');
          card.appendChild(fb);
        }
        refreshPracticeScore(mod);
        updateHeaderBadges(mod);
      };
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-quiz-ans]'), function (b) {
      b.onclick = function () {
        if (transitionGate.active || state.storeOwner !== currentUid()) return;
        var qi = Number(b.getAttribute('data-quiz-ans')), oi = Number(b.getAttribute('data-o'));
        var q = quizStore(mod.id);
        if (q.answers[qi] != null) return;
        q.answers[qi] = oi; q.submitted = false;
        rerenderSectionQuiz(mod);
      };
    });
    var sub = $('btnQuizSubmit');
    if (sub) sub.onclick = function () {
      if (transitionGate.active || state.storeOwner !== currentUid()) return;
      var q = quizStore(mod.id), qs = mod.quiz || [];
      var ok = 0, ans = {};
      qs.forEach(function (item, i) { ans[i] = q.answers[i] === item.a; if (ans[i]) ok++; });
      /* 같은 답안을 다시 제출해도 risk_attempts 에 중복 기록하지 않는다. */
      var sig = qs.map(function (_, i) { return q.answers[i]; }).join(',');
      if (q.lastSig === sig && modStore(mod.id).quizScore != null) {
        toast('이미 채점한 답안입니다. 다시 평가하려면 ‘다시 풀기’를 누르세요.', 'warn');
        return;
      }
      q.submitted = true;
      q.lastSig = sig;
      var qneed = quizNeed(mod), qn = qs.length;
      var passed = ok >= qneed;
      var ms = modStore(mod.id);
      ms.quizScore = ok;
      if (passed) ms.done = true;
      saveStore();
      pushProgress(mod.id, ok);
      pushAttempt(mod.id, ok, qn, passed, ans);
      toast(passed ? ('퀴즈 통과 ' + ok + '/' + qn + ' — 모듈을 이수했습니다.') : ('퀴즈 ' + ok + '/' + qn + ' — ' + qneed + '문항 이상이면 통과입니다.'), passed ? 'ok' : 'warn');
      rerenderSectionQuiz(mod);
      updateHeaderBadges(mod);
    };
    var rst = $('btnQuizReset');
    if (rst) rst.onclick = function () { state.quiz[mod.id] = { answers: {}, submitted: false, lastSig: null }; rerenderSectionQuiz(mod); };
    Array.prototype.forEach.call(document.querySelectorAll('[data-chk-box]'), function (b) {
      b.onchange = function () {
        if (transitionGate.active || state.storeOwner !== currentUid()) return;
        var i = Number(b.getAttribute('data-chk-box'));
        var ms = modStore(mod.id);
        ms.checklist[i] = b.checked; saveStore();
        var lab = b.closest('.chk'); if (lab) lab.classList.toggle('done', b.checked);
        var c = $('chkCount'); if (c) {
          var n = 0; ms.checklist.forEach(function (v) { if (v) n++; });
          c.textContent = n + '/' + (mod.summary.field_checklist || []).length;
        }
      };
    });
  }
  function refreshPracticeScore(mod) {
    var sc = practiceScore(mod), box = $('pracScore'); if (!box) return;
    var need = pracNeed(mod);
    box.innerHTML = '<div class="prog flex-1 min-w-[140px]"><span style="width:' + Math.round(sc.ok / Math.max(1, sc.total) * 100) + '%"></span></div>' +
      '<span class="text-[11.5px] font-bold text-slate-600 mono">' + sc.ok + ' / ' + sc.total + ' 정답</span>' +
      (sc.passed ? '<span class="pill bg-emerald-100 text-emerald-700 border border-emerald-200">통과</span>' : '<span class="pill bg-slate-100 text-slate-500 border border-slate-200">' + need + '개 이상 필요</span>');
  }
  function rerenderSectionQuiz(mod) {
    var old = $('sec-quiz'); if (!old) return;
    var tmp = document.createElement('div');
    tmp.innerHTML = secQuiz(mod);
    var nu = tmp.firstChild;
    old.parentNode.replaceChild(nu, old);
    bindModuleEvents(mod);
  }
  function renderModuleHeaderOnly(mod) {
    var f = findModule(mod.id); if (f) renderModuleFull(mod, f);
  }
  function bindSectionSpy() {
    var btns = document.querySelectorAll('.an-btn');
    if (!btns.length) return;
    var secs = SEC.map(function (s) { return { id: s.id, el: $(s.id) }; }).filter(function (x) { return !!x.el; });
    if (!secs.length) return;
    function upd() {
      var off = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sec-offset')) || 72;
      var y = window.scrollY + off + 8;
      var cur = secs[0].id;
      secs.forEach(function (s) { if (s.el.getBoundingClientRect().top + window.scrollY <= y) cur = s.id; });
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) cur = secs[secs.length - 1].id;
      Array.prototype.forEach.call(btns, function (b) { b.classList.toggle('on', b.getAttribute('data-goto') === cur); });
    }
    var ticking = false;
    function onScroll() {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(function () { ticking = false; upd(); });
    }
    if (state.secSpy) {
      window.removeEventListener('scroll', state.secSpy.scroll);
      window.removeEventListener('resize', state.secSpy.upd);
    }
    state.secSpy = { scroll: onScroll, upd: upd };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', upd);
    upd();
  }

  /* ---------------- 법령 근거 화면 ---------------- */
  function renderLegal() {
    var j = state.legal;
    if (!j) { $('legalList').innerHTML = '<div class="card p-5 text-[13px] text-slate-500">법령 근거를 불러오는 중입니다…</div>'; return; }
    var ent = j.entries || [];
    var rfN = Array.isArray(j.required_fields) ? j.required_fields.length : (j.required_fields || 11);
    $('legalMeta').innerHTML = '<span class="chip bg-white/10 text-amber-200 border border-white/20">기준일 ' + esc(j.legal_basis_date) + '</span>' +
      '<span class="chip bg-white/10 text-slate-200 border border-white/20">항목 ' + ent.length + '</span>' +
      '<span class="chip bg-white/10 text-slate-200 border border-white/20">필수 필드 ' + rfN + '개</span>' +
      '<span class="chip bg-white/10 text-slate-200 border border-white/20">검토 ' + esc(j.checked_at || '') + '</span>';
    var levels = [{ id: 'all', label: '전체' }].concat(['법률', '시행령', '시행규칙', '고시'].map(function (x) { return { id: x, label: x }; }));
    $('legalLevels').innerHTML = levels.map(function (l) {
      return '<button type="button" class="lvl-btn !py-1.5 !px-2.5 !text-[11px]' + (state.legalLvl === l.id ? ' on' : '') + '" data-legal-lvl="' + esc(l.id) + '">' + esc(l.label) + '</button>';
    }).join('');
    Array.prototype.forEach.call($('legalLevels').querySelectorAll('[data-legal-lvl]'), function (b) {
      b.onclick = function () { state.legalLvl = b.getAttribute('data-legal-lvl'); renderLegal(); };
    });
    var sb = $('legalSearch');
    if (sb && !sb.__bound) {
      sb.__bound = true;
      sb.oninput = function () { state.legalQ = sb.value; paintLegalList(); };
    }
    if (sb) sb.value = state.legalQ;
    paintLegalList();
  }
  function paintLegalList() {
    var ent = (state.legal && state.legal.entries) || [];
    var q = String(state.legalQ || '').replace(/\s+/g, '').toLowerCase();
    var list = ent.filter(function (e) {
      if (state.legalLvl !== 'all' && e.law_level !== state.legalLvl) return false;
      if (!q) return true;
      var hay = [e.law, e.article, e.item, e.title, e.text_full, e.plain, (e.tags || []).join(' ')].join(' ').replace(/\s+/g, '').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    $('legalCount').textContent = list.length;
    $('legalList').innerHTML = list.length ? list.map(function (r) { return legalFieldCard(r, false); }).join('')
      : '<div class="card p-5 text-[13px] text-slate-500">검색 결과가 없습니다.</div>';
  }

  /* ---------------- 슬라이드 플레이어 ---------------- */
  function openModuleLearn(id, slideIdx) {
    if (transitionGate.active) return;
    renderModule(id);
    loadModule(String(id).toUpperCase()).then(function (mod) {
      if (transitionGate.active) return;
      openPlayer(mod, slideIdx);
    }).catch(function () { toast('이 모듈은 아직 준비 중입니다.', 'warn'); go('#/module/' + String(id).toUpperCase()); });
  }
  function openPlayer(mod, slideIdx) {
    if (transitionGate.active) return;
    state.player.slides = mod.slides || [];
    var ms = modStore(mod.id);
    var at = (slideIdx == null) ? Math.max(0, (ms.last || 1) - 1) : slideIdx;
    state.player.slide = Math.max(0, Math.min(state.player.slides.length - 1, at));
    state.player.open = true;
    state.player.watched = ms.watched || {};
    $('viewPlayer').classList.remove('hidden');
    document.body.classList.add('no-scroll');
    state.tts.auto = false;
    $('pModule').textContent = mod.id + ' · ' + mod.title;
    var mf = findModule(mod.id);
    $('pCourse').textContent = mf ? mf.course.title : '위험성평가 아카데미';
    state.player.q = { answers: {}, passed: false };
    $('pSeq').textContent = mod.id + ' · ' + mod.minutes + '분';
    updateRateBtn(); updateVoiceBtn(); updateTtsBtn(); updateAutoBtn();
    renderSlide();
    if (state.tts.autoNext) { /* 자동 재생은 사용자가 누를 때 시작 */ }
  }
  function closePlayer(silent) {
    if (!$('viewPlayer') || $('viewPlayer').classList.contains('hidden')) return;
    stopTts();
    state.player.open = false;
    $('viewPlayer').classList.add('hidden');
    document.body.classList.remove('no-scroll');
    if (!silent && location.hash.indexOf('#/learn/') === 0) {
      var mid = (state.mod && state.mod.id) || 'A-02';
      location.hash = '#/module/' + mid;
    }
  }
  function renderSlide() {
    if (transitionGate.active) return;                 /* 계정 전환 잠금 중에는 그리지 않는다 */
    var sl = state.player.slides[state.player.slide]; if (!sl) return;
    var mod = state.mod;
    var total = state.player.slides.length;
    $('pSlideNo').textContent = (state.player.slide + 1) + ' / ' + total;
    $('pSlideBar').style.width = Math.round((state.player.slide + 1) / total * 100) + '%';
    var doneCount = 0; Object.keys(state.player.watched || {}).forEach(function (k) { if (state.player.watched[k]) doneCount++; });
    $('pCoursePct').textContent = Math.round(doneCount / total * 100) + '%';
    $('pCourseBar').style.width = Math.round(doneCount / total * 100) + '%';
    $('pSegs').innerHTML = state.player.slides.map(function (s, i) {
      var cls = 'p-seg' + (i === state.player.slide ? ' on' : (state.player.watched[i] ? ' done' : ''));
      return '<button class="' + cls + '" data-seg="' + i + '" aria-label="슬라이드 ' + (i + 1) + ' ' + esc(s.title || '') + '" title="' + (i + 1) + '. ' + esc(s.title || '') + '"></button>';
    }).join('');
    Array.prototype.forEach.call($('pSegs').querySelectorAll('[data-seg]'), function (b) {
      b.onclick = function () { goSlide(Number(b.getAttribute('data-seg'))); };
    });
    var jump = $('pJump');
    if (jump) {
      jump.innerHTML = state.player.slides.map(function (s, i) {
        return '<option value="' + i + '"' + (i === state.player.slide ? ' selected' : '') + '>' + (i + 1) + '. ' + esc(String(s.title || '').slice(0, 24)) + '</option>';
      }).join('');
      jump.onchange = function () { goSlide(Number(jump.value)); };
    }
    $('slideInner').innerHTML = slideHtml(sl, mod);
    syncNarrVisibility();
    setupReveal(sl);
    capCache = { i: -2, s: -1 };
    paintSeek(0);
    bindPlayerSlideEvents();
    bindPlayerQuiz();
    $('pBody').scrollTop = 0;
    state.player.watched[state.player.slide] = state.player.watched[state.player.slide] || false;
    var ms = modStore(mod.id); ms.last = state.player.slide + 1; ms.watched = state.player.watched; saveStore();
    pushLearningState(mod.id, ms.last);
    updateTimerChip();
    updateNavBtns();
    stopTts({ keepReveal: true });
    if (!state.tts.on) revealAll();
  }
  function goSlide(i) {
    i = Math.max(0, Math.min(state.player.slides.length - 1, i));
    if (i === state.player.slide) return;
    state.player.slide = i;
    renderSlide();
  }
  function nextSlide() {
    if (state.player.slide < state.player.slides.length - 1) { state.player.slide++; renderSlide(); return; }
    onAllSlidesDone();
  }
  function onAllSlidesDone() {
    var mod = state.mod;
    var ms = modStore(mod.id);
    if (!ms.done) {
      toast('마지막 슬라이드입니다. 본문 8번(실습 ' + pracTotal(mod) + '상황)과 9번(퀴즈 ' + quizTotal(mod) + '문항) 섹션을 마치면 이수로 기록됩니다.', 'warn');
      closePlayer();
      setTimeout(function () { var el = $('sec-quiz'); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 80);
      return;
    }
    toast('이 모듈을 이수했습니다.', 'ok');
  }
  function updateNavBtns() {
    $('btnPrev').disabled = state.player.slide === 0;
    var last = state.player.slide === state.player.slides.length - 1;
    $('btnNextLabel').textContent = last ? '학습 마치기' : '다음';
  }
  function updateTimerChip() {
    var el = $('pTimer'); if (!el) return;
    var mod = state.mod; var ms = mod ? modStore(mod.id) : null;
    if (ms && ms.done) { el.textContent = '이수 완료 · 복습'; el.className = 'chip bg-emerald-50 text-emerald-700 border border-emerald-200 mono'; return; }
    if (state.tts.on) { el.textContent = '🎧 해설 듣는 중'; el.className = 'chip bg-sky-50 text-sky-700 border border-sky-200 mono'; return; }
    if (state.player.watched[state.player.slide]) { el.textContent = '✓ 해설 완료'; el.className = 'chip bg-emerald-50 text-emerald-700 border border-emerald-200 mono'; return; }
    el.textContent = '자유롭게 이동 가능'; el.className = 'chip bg-slate-100 text-slate-600 border border-slate-200 mono';
  }
  function markWatched() {
    state.player.watched[state.player.slide] = true;
    var mod = state.mod; if (mod) { var ms = modStore(mod.id); ms.watched = state.player.watched; saveStore(); }
    updateTimerChip(); updateNavBtns(); renderSegsOnly();
  }
  function renderSegsOnly() {
    var els = $('pSegs') ? $('pSegs').querySelectorAll('[data-seg]') : [];
    Array.prototype.forEach.call(els, function (b, i) {
      b.classList.toggle('done', !!state.player.watched[i] && i !== state.player.slide);
    });
    var total = state.player.slides.length, doneCount = 0;
    Object.keys(state.player.watched || {}).forEach(function (k) { if (state.player.watched[k]) doneCount++; });
    $('pCoursePct').textContent = Math.round(doneCount / total * 100) + '%';
    $('pCourseBar').style.width = Math.round(doneCount / total * 100) + '%';
  }
  function bindPlayerSlideEvents() {
    $('btnPrev').onclick = function () { if (state.player.slide > 0) goSlide(state.player.slide - 1); };
    $('btnNext').onclick = function () { nextSlide(); };
    $('btnClosePlayer').onclick = function () { closePlayer(); };
    $('btnTts').onclick = function () { toggleTts(); };
    $('btnRate').onclick = function () { cycleRate(); };
    $('btnVoice').onclick = function () { cycleVoice(); };
    $('btnAuto').onclick = function () { toggleAutoNext(); };
    var nb = $('narrTtsBtn'); if (nb) nb.onclick = function () { toggleTts(); };
    bindSeek();
  }

  /* ---------------- 슬라이드 HTML (edu.js 규약) ---------------- */
  function lawBox(a) {
    return '<div class="law-box" data-sync><p class="cite">' + esc(a.cite) + '</p>' +
      (a.text ? '<p class="mt-0.5">' + esc(a.text) + '</p>' : '') +
      (a.point ? '<p class="mt-1 text-[11px] text-amber-800"><b>현장 적용</b> · ' + esc(a.point) + '</p>' : '') + '</div>';
  }
  function svgBlock(key) {
    var svg = window.RISK_DIAGRAM ? window.RISK_DIAGRAM(key) : '';
    if (!svg) return '';
    var info = window.RISK_DIAGRAM_INFO ? window.RISK_DIAGRAM_INFO(key) : null;
    var hints = (info && info.hints) || [];
    return '<div class="my-3"><div class="svg-wrap">' + svg + '</div>' +
      '<div class="mt-1.5 flex flex-wrap items-center gap-1.5">' + hints.map(function (x) {
        return '<span class="chip bg-slate-50 text-slate-600 border border-slate-200">' + esc(x) + '</span>';
      }).join('') + '</div></div>';
  }
  function slideVisual(b) {
    if (!b) return '';
    if (b.image) {
      return '<div class="img-wrap my-3"><img src="' + esc(b.image) + '" alt="' + esc(b.caption || '') + '" loading="eager" decoding="async" width="800" height="450">' +
        (b.caption ? '<span class="img-cap">' + esc(b.caption) + '</span>' : '') + '</div>';
    }
    if (b.svg) return svgBlock(b.svg);
    return '';
  }
  function lectureQuoteText(sl, b) {
    var q = '';
    if (sl.kind === 'orient') q = b.focus ? ('오늘의 초점 — ' + b.focus) : ((b.goals || [])[0] || '');
    else if (sl.kind === 'scene') q = b.caption || (b.points || [])[1] || '';
    else if (sl.kind === 'case1' || sl.kind === 'case2') q = (b.case && b.case.l) || ((b.case && b.case.c) || '');
    else if (sl.kind === 'diagram') q = (b.bullets || [])[0] || '';
    else if (sl.kind === 'quiz') q = '오늘 배운 내용을 5문항으로 확인합니다. 3문항 이상이면 통과입니다.';
    else q = b.lead || (b.points || [])[0] || (b.criteria && b.criteria[0] ? (b.criteria[0].k + ' — ' + b.criteria[0].v) : '');
    q = String(q || '').replace(/\s+/g, ' ').trim();
    if (q.length > 110) q = q.slice(0, 108).trim() + '…';
    return q;
  }
  function slideHtml(sl, mod) {
    var b = sl.board || {};
    var total = state.player.slides.length;
    var qtxt = lectureQuoteText(sl, b);
    var head = (qtxt ? '<div class="lecture-quote" role="note"><span class="lq-mark" aria-hidden="true">“</span><p>' + esc(qtxt) + '</p></div>' : '') +
      '<div class="mb-3"><p class="slide-kicker">' + esc(mod.id + ' · 슬라이드 ' + (state.player.slide + 1) + '/' + total) + '</p>' +
      '<h2 class="slide-title">' + esc(sl.title) + '</h2></div>';
    var body = '';
    if (sl.kind === 'orient') {
      body += '<div class="flex flex-wrap items-center gap-1.5 mb-2">' +
        '<span class="chip bg-amber-100 text-amber-800 border border-amber-200">' + esc(b.focus || '') + '</span>' +
        '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">' + total + '슬라이드 · 약 ' + mod.minutes + '분</span></div>' +
        '<div class="space-y-2">' + (b.goals || []).map(function (g, i) {
          return '<div class="goal" data-sync><b>' + (i + 1) + '</b><span class="text-[12.5px] leading-relaxed text-slate-700">' + esc(g) + '</span></div>';
        }).join('') + '</div>';
      if (b.why) body += '<div class="mt-3 space-y-1.5">' + b.why.map(function (p) {
        return '<div class="pt"><span class="text-amber-500 font-black shrink-0">▪</span><span>' + esc(p) + '</span></div>';
      }).join('') + '</div>';
      if (b.roadmap) body += '<div class="mt-3 card p-3"><p class="board-h mb-2">이 모듈 ' + b.roadmap.length + '단계 로드맵</p><div class="grid grid-cols-2 sm:grid-cols-3 gap-1.5">' +
        b.roadmap.map(function (t, i) {
          return '<div class="flex items-start gap-1.5 text-[11px] leading-snug ' + (i === state.player.slide ? 'text-amber-800 font-bold' : 'text-slate-500') + '"><span class="mono shrink-0">' + (i + 1) + '.</span><span>' + esc(t) + '</span></div>';
        }).join('') + '</div></div>';
    } else if (sl.kind === 'law') {
      if (b.lead) body += '<p class="text-[13px] text-slate-600 leading-relaxed mb-2">' + esc(b.lead) + '</p>';
      body += '<div class="space-y-2">' + (b.articles || []).map(lawBox).join('') + '</div>';
      if (b.sanction) body += '<div class="em-box mt-3"><p class="board-h mb-1">위반 시 법적 쟁점</p><p class="text-[12px] text-orange-900 leading-relaxed">' + esc(b.sanction) + '</p></div>';
      if (b.note) body += '<p class="mt-2 text-[11px] text-slate-400 leading-relaxed">' + esc(b.note) + '</p>';
    } else if (sl.kind === 'tech') {
      if (b.lead) body += '<p class="text-[13px] text-slate-600 leading-relaxed mb-2">' + esc(b.lead) + '</p>';
      body += '<div class="overflow-x-auto">' + tableHtml(['항목', '기준·수치', '근거'], (b.criteria || []).map(function (c) { return [c.k, c.v, c.b]; })) + '</div>';
      if (b.note) body += '<p class="mt-2 text-[11px] text-slate-400 leading-relaxed">' + esc(b.note) + '</p>';
    } else if (sl.kind === 'scene') {
      body += slideVisual(b);
      body += '<div class="mt-3 space-y-1.5">' + (b.points || []).map(function (p) {
        return '<div class="pt"><span class="text-amber-500 font-black shrink-0">▪</span><span>' + esc(p) + '</span></div>';
      }).join('') + '</div>';
      if (b.components) body += '<div class="mt-3 overflow-x-auto">' + tableHtml(['설비·구역', '역할', '주요 위험'], b.components.map(function (c) { return [c.n, c.r, c.k]; })) + '</div>';
    } else if (sl.kind === 'mech1') {
      if (b.lead) body += '<p class="text-[13px] text-slate-600 leading-relaxed mb-2">' + esc(b.lead) + '</p>';
      body += '<div class="space-y-2">' + (b.items || []).map(function (it, i) {
        return '<div class="card p-3" data-sync><p class="text-[13px] font-black text-navy-900">' + (i + 1) + '. ' + esc(it.n) + '</p>' +
          '<p class="text-[12px] text-slate-600 leading-relaxed mt-1">' + esc(it.body) + '</p>' +
          '<p class="text-[11px] font-bold text-amber-800 mt-1.5">관리 기준 · ' + esc(it.threshold) + '</p></div>';
      }).join('') + '</div>';
      if (b.chain) body += '<div class="mt-3 flex items-stretch gap-1 overflow-x-auto pb-1">' + b.chain.map(function (c, i) {
        return '<div class="flex items-center gap-1 shrink-0"><div class="rounded-lg bg-slate-100 border border-slate-200 px-2 py-1.5 text-[11px] font-bold text-slate-700">' + esc(c) + '</div>' +
          (i < b.chain.length - 1 ? '<span class="text-amber-500 font-black">→</span>' : '') + '</div>';
      }).join('') + '</div>';
    } else if (sl.kind === 'diagram') {
      body += svgBlock(b.diagram || '');
      if (b.bullets) body += '<div class="mt-2.5 space-y-1.5">' + b.bullets.map(function (p) {
        return '<div class="pt"><span class="text-sky-600 font-black shrink-0">›</span><span>' + esc(p) + '</span></div>';
      }).join('') + '</div>';
      if (b.table) body += '<div class="mt-3"><p class="board-h mb-1.5">핵심 수치·한계 기준표</p><div class="overflow-x-auto">' + tableHtml(b.table.head, b.table.rows) + '</div></div>';
    } else if (sl.kind === 'pre' || sl.kind === 'during' || sl.kind === 'after') {
      if (b.lead) body += '<p class="text-[13px] text-slate-600 leading-relaxed mb-2">' + esc(b.lead) + '</p>';
      body += slideVisual(b);
      if (b.rules) body += '<div class="space-y-1.5 mb-2">' + b.rules.map(function (r) {
        return '<div class="pt"><span class="text-amber-500 font-black shrink-0">▪</span><span>' + esc(r) + '</span></div>';
      }).join('') + '</div>';
      if (b.rows) body += '<div class="overflow-x-auto">' + tableHtml(['단계', '확인 항목', '기준·방법', '불량·이상 시'], b.rows) + '</div>';
      if (b.permit) body += '<div class="mt-3 card p-3"><p class="board-h mb-1.5">허가·입증</p><ul class="space-y-1">' + b.permit.map(function (p) {
        return '<li class="pt"><span class="text-emerald-600 font-black shrink-0">✓</span><span>' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
      if (b.tbm) body += '<div class="mt-2 card p-3"><p class="board-h mb-1.5">오늘 TBM 전달사항</p><ul class="space-y-1">' + b.tbm.map(function (p) {
        return '<li class="pt"><span class="text-sky-600 font-black shrink-0">›</span><span>' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
      if (b.stop) body += '<div class="mt-2 case-box"><p class="board-h mb-1 text-rose-900">즉시 중지 기준</p><ul class="space-y-1">' + b.stop.map(function (p) {
        return '<li class="pt"><span class="text-rose-600 font-black shrink-0">!</span><span class="text-rose-900">' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
      if (b.handover) body += '<div class="mt-2 card p-3"><p class="board-h mb-1.5">인계 사항</p><ul class="space-y-1">' + b.handover.map(function (p) {
        return '<li class="pt"><span class="text-sky-600 font-black shrink-0">›</span><span>' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
    } else if (sl.kind === 'case1' || sl.kind === 'case2') {
      var c = b.case || {};
      body += '<div class="case-box"><h4>' + esc(c.t || '사례') + '</h4><dl>' +
        '<dt>상황</dt><dd>' + esc(c.o || '') + '</dd>' +
        '<dt>직접 원인</dt><dd>' + esc(c.c || '') + '</dd>' +
        (c.why && c.why.length ? '<dt>5-Why 추적</dt><dd><ol class="list-decimal pl-4 space-y-0.5">' + c.why.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ol></dd>' : '') +
        '</dl></div>';
      if (b.controls) body += '<p class="board-h mt-3 mb-1.5">계층적 통제</p><div class="space-y-1">' + b.controls.map(function (x) {
        return '<div class="flex gap-2 items-start"><span class="chip shrink-0 bg-slate-100 text-slate-700 border border-slate-200">' + esc(x.lv) + '</span><span class="text-[12px] text-slate-700 leading-relaxed">' + esc(x.b) + '</span></div>';
      }).join('') + '</div>';
      if (b.near) body += '<div class="mt-3 card p-3 border-sky-200"><p class="text-[12px] font-black text-sky-900">아차사고 · ' + esc(b.near.t) + '</p><p class="text-[12px] text-slate-600 leading-relaxed mt-1">' + esc(b.near.o) + '</p><p class="text-[12px] font-bold text-sky-800 mt-1">' + esc(b.near.l) + '</p></div>';
      if (b.stop) body += '<div class="mt-2 em-box"><p class="text-[12px] font-black text-orange-900">작업중지권 · ' + esc(b.stop.t) + '</p><p class="text-[12px] text-orange-900 leading-relaxed mt-1">' + esc(b.stop.o) + '</p><p class="text-[12px] font-bold mt-1">' + esc(b.stop.l) + '</p></div>';
      if (b.note) body += '<p class="mt-2 text-[11px] text-slate-400 leading-relaxed">' + esc(b.note) + '</p>';
    } else if (sl.kind === 'checklist') {
      body += '<div class="overflow-x-auto">' + tableHtml(['#', '상황·항목', '판정·기준'], b.rows || []) + '</div>';
    } else if (sl.kind === 'quiz') {
      body += quizSlideHtml(b);
    } else if (sl.kind === 'objectives') {
      body += '<div class="space-y-2">' + (b.goals || []).map(function (g, i) {
        return '<div class="goal" data-sync><b>' + (i + 1) + '</b><span class="text-[12.5px] leading-relaxed text-slate-700">' + esc(g) + '</span></div>';
      }).join('') + '</div>';
    }
    var hasNarr = !!(sl.narration && String(sl.narration).trim());
    var chunks = hasNarr ? narrationChunks(sl.narration) : [];
    var narrBody = hasNarr
      ? '<p class="narr-body" id="narrText">' + chunks.map(function (c, i) {
        return '<span class="narr-chunk" data-chunk="' + i + '">' + esc(c) + '</span>';
      }).join(' ') + '</p>'
      : '<p class="narr-body text-slate-400" id="narrText">이 슬라이드에는 강사 해설 음성이 없습니다.</p>';
    var narr = '<div class="narr mt-3" id="narrBox"><div class="flex items-center justify-between gap-2 flex-wrap"><p class="who">🎙️ 강사 해설 · ' + esc(voiceKindLabel(state.tts.voice)) + '</p>' +
      '<button type="button" id="narrTtsBtn" class="chip bg-white/10 text-amber-200 border border-white/20">' + (state.tts.on ? '⏸ 음성 정지' : '🔊 음성 듣기') + '</button></div>' +
      narrBody + '</div>';
    return head + body + narr;
  }
  /* 플레이어 확인 퀴즈 (5문항) — 정답 즉시 표시, 3문항 이상 통과 */
  function quizSlideHtml(b) {
    var qs = b.quiz || [];
    var st = state.player.q || (state.player.q = { answers: {}, passed: false });
    var html = '<p class="board-h mb-1.5">확인 퀴즈 (' + qs.length + '문항 · ' + esc(b.pass_rule || '') + ')</p><div class="space-y-2">';
    qs.forEach(function (q, qi) {
      var sel = st.answers[qi];
      html += '<div class="card p-3"><p class="text-[12.5px] font-bold text-navy-900 mb-1.5">Q' + (qi + 1) + '. ' + esc(q.q) + '</p><div class="space-y-1">';
      (q.o || []).forEach(function (o, oi) {
        var cls = 'opt';
        if (sel != null) { if (oi === q.a) cls += ' ok'; else if (oi === sel) cls += ' ng'; }
        html += '<button type="button" class="' + cls + '" ' + (sel != null ? 'disabled' : '') + ' data-pq="' + qi + '" data-po="' + oi + '"><span class="font-black shrink-0">' + '①②③④'.charAt(oi) + '</span><span>' + esc(o) + '</span></button>';
      });
      html += '</div>';
      if (sel != null) html += '<p class="mt-1.5 text-[11.5px] leading-relaxed ' + (sel === q.a ? 'text-emerald-700' : 'text-rose-700') + '"><b>' + (sel === q.a ? '정답' : '오답 — 정답은 ' + '①②③④'.charAt(q.a)) + '</b> · ' + esc(q.x) + '</p>';
      html += '</div>';
    });
    html += '</div>';
    var ansCount = Object.keys(st.answers).length;
    html += '<p class="mt-2 text-[11.5px] text-slate-500">' + ansCount + ' / ' + qs.length + ' 응답' + (st.passed ? ' · <b class="text-emerald-700">통과</b>' : '') + ' — 이 슬라이드 퀴즈는 연습용이며, 이수 판정은 본문 8번(실습)·9번(퀴즈) 섹션에서 합니다.</p>';
    return html;
  }
  function bindPlayerQuiz() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-pq]'), function (b) {
      b.onclick = function () {
        var qi = Number(b.getAttribute('data-pq')), oi = Number(b.getAttribute('data-po'));
        var st = state.player.q || (state.player.q = { answers: {}, passed: false });
        if (st.answers[qi] != null) return;
        st.answers[qi] = oi;
        var qs = (state.player.slides[state.player.slide].board || {}).quiz || [];
        var ok = 0; qs.forEach(function (q, i) { if (st.answers[i] === q.a) ok++; });
        st.passed = ok >= 3;
        $('slideInner').innerHTML = slideHtml(state.player.slides[state.player.slide], state.mod);
        bindPlayerQuiz(); syncNarrVisibility(); revealAll();
        if (st.passed) toast('확인 퀴즈 통과 (' + ok + '/' + qs.length + ')', 'ok');
      };
    });
  }

  /* ---------------- 순차 등장 (edu-reveal.js 계획 사용) ---------------- */
  var REVEAL_SEL = '.goal,.card,.pt,.law-box,.case-box,.em-box,.img-wrap,.svg-wrap,.check-table tbody tr,li,.opt,[data-sync]';
  function matches(el, sel) {
    var f = el.matches || el.msMatchesSelector || el.webkitMatchesSelector;
    try { return f ? f.call(el, sel) : false; } catch (e) { return false; }
  }
  function collectRevealUnits(root) {
    var all = [].slice.call(root.querySelectorAll(REVEAL_SEL)), out = [];
    all.forEach(function (el) {
      if (el.closest && el.closest('.narr')) return;
      if (el.classList.contains('lecture-quote')) return;
      if (matches(el, '.card') && el.querySelector('.check-table tbody tr')) return;
      out.push(el);
    });
    return out.filter(function (el) {
      for (var i = 0; i < out.length; i++) if (out[i] !== el && el.contains(out[i])) return false;
      return true;
    });
  }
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
    if (!(state.tts.on || state.tts.auto)) return;      // 정지 상태에서는 전부 펼친다
    var narration = String(sl.narration || '').replace(/\s+/g, ' ').trim();
    if (narration.length < 60) return;
    if (!window.EDU_REVEAL) return;
    var els = collectRevealUnits(root);
    if (els.length < 2) return;
    var texts = els.map(function (el) { return unitText(el) + ' ' + ((el.getAttribute && el.getAttribute('aria-label')) || ''); });
    var chunks = narrationChunks(narration);
    var starts = chunkStarts(narration, chunks);
    var deadline = chunks.length > 1 ? starts[starts.length - 1] : narration.length;
    var plan = window.EDU_REVEAL.plan(texts, narration, {
      groups: revealGroups(root, els),
      tags: els.map(function (el) { return String(el.tagName || '').toLowerCase(); }),
      deadline: deadline
    });
    if (!plan || !plan.off || !plan.off.length) return;
    var units = els.map(function (el, i) { return { el: el, off: plan.off[i], si: plan.si[i] }; });
    units.forEach(function (u) { u.el.classList.add('rv'); u.el.classList.remove('in', 'cur'); });
    state.reveal = { units: units, chunks: chunks, starts: starts, pos: -1 };
  }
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
    var last = -1;
    for (var k = 0; k < r.units.length; k++) {
      var u = r.units[k];
      if (u.off <= pos + 1) { if (!u.el.classList.contains('in')) u.el.classList.add('in'); last = k; }
      else if (u.el.classList.contains('in')) u.el.classList.remove('in');
    }
    for (var j = 0; j < r.units.length; j++) {
      var on = j === last;
      r.units[j].el.classList.toggle('cur', on);
      r.units[j].el.classList.toggle('edu-sync-active', on);
    }
  }
  function revealToChunk(i) {
    var r = state.reveal; if (!r) return;
    revealToOffset((r.starts && r.starts[i]) || 0);
  }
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

  /* ---------------- 음성(TTS) — /api/edu-tts 재사용 ---------------- */
  var VOICES = [];
  function refreshVoices() {
    try { VOICES = window.speechSynthesis.getVoices() || []; } catch (e) { VOICES = []; }
    return VOICES;
  }
  function koVoice() {
    var vs = refreshVoices();
    for (var i = 0; i < vs.length; i++) if (/ko(-|_)?KR/i.test(vs[i].lang)) return vs[i];
    return null;
  }
  if (window.speechSynthesis) { try { window.speechSynthesis.onvoiceschanged = function () { refreshVoices(); }; } catch (e) { } }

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
  var CHUNK_MAX = 92;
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
    sentParts(s).forEach(function (p) { softParts(p, CHUNK_MAX).forEach(function (q) { if (q) parts.push(q); }); });
    var chunks = [], buf = '', cnt = 0;
    parts.forEach(function (p) {
      if (!buf) { buf = p; cnt = 1; return; }
      if ((buf + ' ' + p).length > CHUNK_MAX || cnt >= 2) { chunks.push(buf); buf = p; cnt = 1; } else { buf += ' ' + p; cnt++; }
    });
    if (buf) chunks.push(buf);
    return chunks.filter(Boolean);
  }
  function chunkStarts(narration, chunks) {
    var s = String(narration || '').replace(/\s+/g, ' ').trim(), pos = 0, out = [];
    (chunks || []).forEach(function (c) {
      var i = s.indexOf(c, pos); if (i < 0) i = Math.min(pos, Math.max(0, s.length - 1));
      out.push(i); pos = i + c.length;
    });
    return out;
  }
  var TTS_PRONOUNCE = [
    [/\bKOSHA[\s-]*GUIDE\b/gi, '코샤 가이드'], [/\bKOSHA\b/gi, '코샤'], [/\bOSHA\b/gi, '오샤'],
    [/\bLOTO\b/gi, '로토'], [/\bTBM\b/gi, '티비엠'], [/\bMSDS\b/gi, '엠에스디에스'], [/\bPSM\b/gi, '피에스엠'],
    [/\bPPE\b/gi, '피피이'], [/\bJSA\b/gi, '제이에스에이'], [/\bPHA\b/gi, '피에이치에이'], [/\bHAZOP\b/gi, '하조프'],
    [/(^|[^A-Za-z])ppm(?![A-Za-z])/gi, '$1피피엠'], [/%/g, ' 퍼센트'], [/[·・]/g, ', '], [/[—–]/g, ', ']
  ];
  function normalizeTtsText(txt) {
    var t = String(txt || '');
    TTS_PRONOUNCE.forEach(function (r) { t = t.replace(r[0], r[1]); });
    return t.replace(/\s+/g, ' ').trim();
  }
  function ttsUrl(text) { return TTS_API + '?voice=' + encodeURIComponent(state.tts.voice || 'hyunsu') + '&text=' + encodeURIComponent(text); }
  function ttsHint() { return '음성 재생이 차단됐거나 아이폰 무음(매너) 모드가 켜져 있을 수 있어요. 무음 모드를 해제한 뒤 🔊 음성을 다시 눌러 주세요.'; }

  function ttsAudio() {
    if (!state.tts.audio) {
      var a = new Audio();
      a.preload = 'auto';
      try { a.setAttribute('playsinline', ''); } catch (e) { }
      a.addEventListener('ended', function () {
        var silent = (a.currentSrc || a.src || '').indexOf('data:') === 0
          || (state.tts.silentAt > 0 && Date.now() - state.tts.silentAt < 1500);
        if (silent) { state.tts.unlocking = false; state.tts.silentAt = 0; return; }
        state.tts.unlocking = false;
        if (!state.tts.on || state.tts.engine !== 'audio') return;
        playChunk(state.tts.playId, state.tts.idx + 1);
      });
      a.addEventListener('error', function () {
        if (!state.tts.on || state.tts.engine !== 'audio') return;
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
    if (i >= chunks.length || state.tts.blobs[i]) return;
    fetch(ttsUrl(chunks[i])).then(function (r) {
      if (!r.ok) throw new Error('tts ' + r.status);
      return r.blob();
    }).then(function (b) {
      if (playId !== state.tts.playId || !state.tts.on) return;
      state.tts.blobs[i] = URL.createObjectURL(b);
    }).catch(function () { });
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
    clearCaption();
    updateTtsBtn(); updateTimerChip();
    if (complete) onNarrationEnd();
  }
  function onNarrationEnd() {
    markWatched();
    var root = $('pBody'); if (root) { try { root.scrollTo({ top: root.scrollHeight, behavior: 'smooth' }); } catch (e) { root.scrollTop = root.scrollHeight; } }
    if (!state.tts.auto || !state.tts.autoNext) return;
    if (state.player.slide >= state.player.slides.length - 1) return;
    scheduleAutoNext();
  }
  var autoNextTimer = null;
  function cancelAutoNext() { if (autoNextTimer) { clearInterval(autoNextTimer); autoNextTimer = null; } }
  function scheduleAutoNext() {
    cancelAutoNext();
    var left = 2.0;
    autoNextTimer = setInterval(function () {
      left -= 0.1;
      if (left <= 0) { cancelAutoNext(); if (state.player.slide < state.player.slides.length - 1) { state.player.slide++; renderSlide(); } }
    }, 100);
  }
  function speechFallback(playId, announce) {
    if (playId !== state.tts.playId) return;
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) { finishTts(playId); toast(ttsHint(), 'warn'); return; }
    var chunks = state.tts.queue || [], synth = window.speechSynthesis;
    state.tts.engine = 'speech';
    try { var a = state.tts.audio; if (a) a.pause(); } catch (e) { }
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
        setChunkActive(i); revealToChunk(i);
        var b = $('narrBox'); if (b) b.classList.add('playing');
      };
      u.onend = function () { if (playId !== state.tts.playId) return; speakAt(i + 1); };
      u.onerror = function () { if (playId !== state.tts.playId) return; finishTts(playId); };
      try { synth.speak(u); } catch (e) { finishTts(playId); toast(ttsHint(), 'warn'); }
    }
    speakAt(0);
  }
  function speakCurrent(quiet, startIdx) {
    var sl = state.player.slides[state.player.slide];
    var chunks = narrationChunks((sl && sl.narration) || '');
    var box = $('narrBox');
    if (!chunks.length) {
      state.tts.on = false; updateTtsBtn(); updateTimerChip();
      if (box) box.classList.remove('playing');
      if (!quiet) toast('이 슬라이드에는 강사 해설 음성이 없습니다.', 'warn');
      return;
    }
    state.tts.playId = (state.tts.playId || 0) + 1;
    var playId = state.tts.playId;
    var at = Math.max(0, Math.min(chunks.length - 1, parseInt(startIdx, 10) || 0));
    state.tts.on = true; state.tts.started = true; state.tts.engine = 'audio';
    state.tts.queue = chunks; state.tts.idx = at;
    ttsClearBlobs();
    if (box) box.classList.add('playing');
    updateTtsBtn(); updateTimerChip(); syncNarrVisibility();
    var a = ttsAudio();
    var firstEver = !state.tts.unlocked;
    state.tts.unlocked = true;
    a.playbackRate = state.tts.rate;
    if (firstEver) {
      state.tts.unlocking = true; state.tts.silentAt = Date.now();
      try { a.src = TTS_SILENT; var p0 = a.play(); if (p0 && p0.catch) p0.catch(function () { }); } catch (e) { state.tts.unlocking = false; state.tts.silentAt = 0; }
    }
    setupReveal(sl);
    playChunk(playId, at);
    ttsPrefetch(playId, at + 1);
  }
  function stopTts(opts) {
    if (!(opts && opts.keepReveal)) revealAll();
    state.tts.playId = (state.tts.playId || 0) + 1;
    state.tts.on = false; state.tts.unlocking = false; state.tts.silentAt = 0;
    try {
      var a = state.tts.audio;
      if (a) { a.pause(); a.removeAttribute('src'); try { a.load(); } catch (e) { } }
    } catch (e) { }
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { }
    ttsClearBlobs();
    state.tts.queue = []; state.tts.idx = 0;
    var box = $('narrBox'); if (box) box.classList.remove('playing');
    clearCaption();
    updateTtsBtn();
  }
  function toggleTts() {
    if (state.tts.on) { state.tts.auto = false; stopTts(); updateTimerChip(); return; }
    state.tts.auto = true;
    speakCurrent();
  }
  function toggleAutoNext() {
    state.tts.autoNext = !state.tts.autoNext;
    if (!state.tts.autoNext) cancelAutoNext();
    saveStore(); updateAutoBtn();
    toast(state.tts.autoNext ? '자동넘김을 켰습니다.' : '자동넘김을 껐습니다.', 'ok');
  }
  function updateAutoBtn() {
    var b = $('btnAuto'); if (!b) return;
    b.className = state.tts.autoNext ? 'p-rate on' : 'p-rate';
    b.textContent = state.tts.autoNext ? '⏭ 자동넘김' : '⏸ 자동넘김';
    b.setAttribute('aria-pressed', state.tts.autoNext ? 'true' : 'false');
  }
  function cycleRate() {
    var rates = [1, 1.25, 1.5, 1.75], i = rates.indexOf(state.tts.rate);
    state.tts.rate = rates[(i + 1) % rates.length];
    updateRateBtn(); saveStore();
    if (state.tts.on && state.tts.engine === 'audio' && state.tts.audio) state.tts.audio.playbackRate = state.tts.rate;
  }
  function updateRateBtn() { var b = $('btnRate'); if (b) b.textContent = String(state.tts.rate).replace(/0$/, '') + 'x'; }
  var TTS_VOICES = [{ key: 'sunhi', label: '선희', kind: '여성' }, { key: 'injoon', label: '인준', kind: '남성' }, { key: 'hyunsu', label: '현수', kind: '남성' }];
  function voiceInfo(k) {
    for (var i = 0; i < TTS_VOICES.length; i++) if (TTS_VOICES[i].key === k) return TTS_VOICES[i];
    return TTS_VOICES[2];
  }
  function voiceKindLabel(k) { var v = voiceInfo(k); return v.kind + ' ' + v.label; }
  function updateVoiceBtn() {
    var b = $('btnVoice');
    if (b) { var v = voiceInfo(state.tts.voice); b.textContent = '🎙 ' + v.label; }
    var who = $('pCapWho'); if (who && state.tts.on) who.textContent = '🎙️ 강사 해설 · ' + voiceKindLabel(state.tts.voice);
  }
  function cycleVoice() {
    var i = 0;
    for (var j = 0; j < TTS_VOICES.length; j++) if (TTS_VOICES[j].key === state.tts.voice) i = j;
    var v = TTS_VOICES[(i + 1) % TTS_VOICES.length];
    state.tts.voice = v.key; saveStore(); updateVoiceBtn();
    if (state.tts.on) {
      if (state.tts.engine === 'audio') { ttsClearBlobs(); playChunk(state.tts.playId, state.tts.idx); ttsPrefetch(state.tts.playId, state.tts.idx + 1); }
      else { stopTts(); state.tts.auto = true; speakCurrent(true); }
    }
    toast('강사 목소리를 ' + v.kind + ' ' + v.label + ' 목소리로 바꿨습니다.', 'ok');
  }
  function updateTtsBtn() {
    syncNarrVisibility();
    var b = $('btnTts');
    if (b) {
      b.innerHTML = state.tts.on
        ? '<svg viewBox="0 0 24 24" class="w-3.5 h-3.5" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg><span>일시정지</span>'
        : '<svg viewBox="0 0 24 24" class="w-3.5 h-3.5" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.87l10-6.5a1 1 0 0 0 0-1.74l-10-6.5A1 1 0 0 0 8 5.5Z"/></svg><span>음성 재생</span>';
      b.className = state.tts.on ? 'p-play on shrink-0' : 'p-play shrink-0';
      b.setAttribute('aria-pressed', state.tts.on ? 'true' : 'false');
    }
    var n = $('narrTtsBtn'); if (n) n.textContent = state.tts.on ? '⏸ 음성 정지' : '🔊 음성 듣기';
  }
  function syncNarrVisibility() {
    var box = $('narrBox'); if (!box) return;
    var sl = state.player.slides[state.player.slide];
    var hasNarr = !!(sl && sl.narration && String(sl.narration).trim());
    // 재생 중에는 하단 자막만 쓰고 본문 대본 상자는 접는다(정지하면 다시 보인다)
    box.classList.toggle('tts-hide', !!(state.tts.on && hasNarr));
  }

  /* ---------------- 자막 · 시크바 ---------------- */
  var capCache = { i: -2, s: -1 };
  function captionChunks() {
    if (state.tts.on && state.tts.queue && state.tts.queue.length) return state.tts.queue;
    return [];
  }
  function paintCaption(i, frac) {
    var cap = $('pCaption'); if (!cap) return;
    var chunks = captionChunks();
    if (!state.tts.on || !chunks.length || i < 0) { cap.classList.add('hidden'); capCache = { i: -2, s: -1 }; return; }
    cap.classList.remove('hidden');
    var who = $('pCapWho'); if (who) who.textContent = '🎙️ 강사 해설 · ' + voiceKindLabel(state.tts.voice);
    var cnt = $('pCapCount'); if (cnt) cnt.textContent = (i + 1) + ' / ' + chunks.length;
    var box = $('pCapText'); if (!box) return;
    var cur = String(chunks[i] || '');
    var parts = sentParts(cur).filter(Boolean);
    if (!parts.length) parts = [cur];
    var total = 0, lens = parts.map(function (p) { total += p.length; return p.length; });
    var at = Math.max(0, Math.min(total - 1, (frac || 0) * total)), acc = 0, si = 0;
    for (var k = 0; k < lens.length; k++) { acc += lens[k]; si = k; if (at < acc) break; }
    if (capCache.i === i && capCache.s === si) return;
    var prev = si > 0 ? parts[si - 1] : (i > 0 ? String(chunks[i - 1] || '') : '');
    box.innerHTML = (prev ? '<span class="prev">…' + esc(prev.slice(-22)) + '</span> ' : '') + '<b>' + esc(parts[si]) + '</b>';
    capCache = { i: i, s: si };
  }
  function paintCaptionProgress(i, frac) { paintCaption(i, frac); }
  function clearCaption() { var cap = $('pCaption'); if (cap) cap.classList.add('hidden'); capCache = { i: -2, s: -1 }; }
  function setChunkActive(i) {
    paintCaption(i, 0);
    paintSeekForChunk(i);
    var text = $('narrText');
    if (text) {
      var spans = text.querySelectorAll('.narr-chunk');
      for (var k = 0; k < spans.length; k++) {
        if (k === i) { spans[k].classList.add('on'); spans[k].classList.remove('done'); }
        else if (k < i) { spans[k].classList.remove('on'); spans[k].classList.add('done'); }
        else { spans[k].classList.remove('on'); spans[k].classList.remove('done'); }
      }
    }
    if (state.reveal) { revealToOffset((state.reveal.starts && state.reveal.starts[i]) || 0); return; }
  }
  function ttsTimeline() {
    var sl = state.player.slides[state.player.slide];
    var chunks = narrationChunks((sl && sl.narration) || '');
    if (!chunks.length) return null;
    var starts = [], total = 0;
    chunks.forEach(function (c) { starts.push(total); total += c.length; });
    return { chunks: chunks, starts: starts, total: Math.max(1, total) };
  }
  function paintSeek(frac) {
    var fill = $('pSeekFill'), knob = $('pSeekKnob'), lab = $('pSeekLab'), el = $('pSeek');
    var t = ttsTimeline();
    if (!fill) return;
    var f = Math.max(0, Math.min(1, frac || 0));
    var pct = (f * 100).toFixed(2) + '%';
    fill.style.width = pct;
    if (knob) knob.style.left = pct;
    if (el) el.setAttribute('aria-valuenow', String(Math.round(f * 100)));
    if (lab && t) lab.textContent = state.tts.on ? ((state.tts.idx + 1) + '/' + t.chunks.length) : ('해설 ' + t.chunks.length + '문장');
  }
  function paintSeekForChunk(i) {
    var t = ttsTimeline(); if (!t) return;
    var k = Math.max(0, Math.min(t.chunks.length - 1, i));
    paintSeek((t.starts[k] || 0) / t.total);
  }
  function seekToChunk(k) {
    var t = ttsTimeline(); if (!t) return;
    var idx = Math.max(0, Math.min(t.chunks.length - 1, k));
    if (state.tts.on && state.tts.engine === 'audio' && (state.tts.queue || []).length === t.chunks.length) playChunk(state.tts.playId, idx);
    else { state.tts.auto = true; speakCurrent(true, idx); }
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
      drag = true; try { el.setPointerCapture(ev.pointerId); } catch (e) { }
      paintSeek(fracOf(ev)); try { ev.preventDefault(); } catch (e) { }
    });
    el.addEventListener('pointermove', function (ev) { if (drag) paintSeek(fracOf(ev)); });
    el.addEventListener('pointerup', function (ev) { if (!drag) return; drag = false; seekToFrac(fracOf(ev)); });
    el.addEventListener('pointercancel', function () { drag = false; });
    el.addEventListener('keydown', function (ev) {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault(); seekToChunk(state.tts.idx + (ev.key === 'ArrowRight' ? 1 : -1));
    });
  }

  /* ---------------- 시작 ---------------- */
  function retryAuth() {
    /* HSE-INITIAL-STATE-UX-01 — 인증 확인 실패 뒤 다시 확인: 공통 인증 모듈을 먼저 깨우고(있으면) 이 모듈도 다시 읽는다. */
    try { if (window.HSEAuth && typeof HSEAuth.retry === 'function') { HSEAuth.retry(); return; } } catch (e) { }
    try { refreshSession(); } catch (e) { }
  }
  function render() {
    if (transitionGate.active) return;                 /* 계정 전환 잠금 중에는 그리지 않는다 */
    if (state.view === 'home') renderHome();
    else if (state.view === 'course') { var m = /^#\/course\/([\w-]+)/.exec(location.hash); if (m) renderCourse(m[1]); }
    else if (state.view === 'module') { var m2 = /^#\/(?:module|learn)\/([\w-]+)/.exec(location.hash); if (m2) renderModule(m2[1].toUpperCase()); }
    else if (state.view === 'legal') renderLegal();
  }
  function boot() {
    /* 공식 도메인(khsehub.com)에서는 위험성평가를 「준비 중」으로 가린다.
       그 화면은 js/coming-soon.js 가 그리고, 여기서는 그리지 않는다(없는 요소를 건드리지 않게). */
    if (window.HSECS && window.HSECS.blocked) return;
    /* 처음에는 게스트 저장소를 읽지 않는다(HSE-INITIAL-STATE-UX-01) — 세션이 확인되면(~게스트 확정 포함)
       refreshSession 이 그 소유자 저장소를 읽고 지금 라우트를 다시 그린다. */
    state.accountUid = null;
    state.store = blankStore();
    state.storeOwner = null;
    state.authError = false;
    setStorageBadge('checking');
    bindAccountSyncListeners();
    initSupabase();
    window.addEventListener('hashchange', route);
    window.addEventListener('resize', syncSecOffset);
    if (window.ResizeObserver) { try { new ResizeObserver(syncSecOffset).observe(document.body); } catch (e) { } }
    Promise.all([loadCatalog(), loadLegal().catch(function () { })])
      .then(function () { route(); })
      .catch(function () {
        $('courseGrid').innerHTML = '<div class="card p-5 text-[13px] text-rose-600">과정 목록을 불러오지 못했습니다. 새로고침해 주세요.</div>';
      });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.RISK = {
    go: go, openModule: function (id) { go('#/module/' + id); },
    play: function (id, n) { go('#/learn/' + id + '/' + (n || 1)); },
    /* Issue #34 계정 격리 — auth.js 계정 이벤트 계약(직접 호출·이벤트 둘 다 호환) */
    refreshSession: refreshSession,
    retryAuth: retryAuth,
    retryProgress: retryProgress,
    retryLast: retryLast,
    resetAccountView: resetAccountView,
    onAccountChange: onAccountChange,
    state: state
  };
})();
