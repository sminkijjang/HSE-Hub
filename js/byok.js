/* ============================================================================
   BYOK (Bring Your Own Key) — 내 AI 키 연결 — js/byok.js
   · AI 위험성평가 (JSA 등)(jsa.html)와 HSE AI 어시스턴트(index.html)가 함께 쓰는 공용 모듈.
   · Issue #34 ISO-BYOK-01 — 키는 계정별로 분리 보관한다.
       · 로그인 계정: 이 브라우저 localStorage `hse.userApiKey.v2.<user_id>` (ownerId 일치 검증)
       · 게스트(비로그인): 현재 탭 sessionStorage `hse.userApiKey.v2.guest` (탭을 닫으면 삭제)
       · 구 공용 키 `hse.userApiKey` 는 소유자 확인이 불가능해 읽지도 쓰지도 삭제하지도 않는다(보존·자동 귀속 금지).
   · 로그아웃·계정 전환 즉시 메모리·화면의 키 상태를 비우고 새 소유자 기준으로만 읽는다(전환 잠금).
   · 요청할 때만 userKey 로 실어 보내고, 화면 텍스트·콘솔에 키 값을 쓰지 않는다.
   · 공개 API
       HSEBYOK.mount(el, { variant: 'bar' | 'chip' | 'badge' })
       HSEBYOK.open() / close()
       HSEBYOK.payload()   → {} 또는 { userKey: { provider, apiKey }, fallbackToServer }
       HSEBYOK.state()     → { hasKey, provider, fallbackToServer }
       HSEBYOK.onChange(fn)
       HSEBYOK.refreshSession() / resetAccountView(reason) / onAccountChange(reason, detail)
   ========================================================================== */
(function () {
  'use strict';

  var STORE_KEY_LEGACY = 'hse.userApiKey';           /* 구 공용 키 — 읽기·쓰기·삭제·귀속 금지(보존) */
  var STORE_PREFIX = 'hse.userApiKey.v2.';           /* 계정별 키 — hse.userApiKey.v2.<user_id> */
  var GUEST_STORE_KEY = 'hse.userApiKey.v2.guest';   /* 게스트 전용 — sessionStorage */
  var ROUTE_PREFIX = 'hse.aiRoute.v1.';              /* AI 경로 선택 — hse.aiRoute.v1.<user_id> */
  var GUEST_ROUTE_KEY = 'hse.aiRoute.v1.guest';      /* 게스트 경로 선택 — sessionStorage */
  var BYOS = {
    id: 'byos', label: '개인 구독 로그인(BYOS)', short: 'BYOS',
    status: 'pending_approval', available: false,
    labelText: '개인 구독 로그인(BYOS) · 승인 대기(사용 불가)',
    note: '공식 승인 전까지 사용할 수 없습니다(승인 대기). 로그인 시뮬레이션은 제공하지 않습니다.'
  };
  var OWNER_FIELDS = ['ownerId', 'owner_id', 'userId', 'user_id'];
  var PROVIDERS = [
    {
      id: 'gemini', name: 'Google Gemini', short: 'Gemini', sub: '무료 키 발급 · 사진 분석',
      url: 'https://aistudio.google.com/apikey', ph: 'AIza…',
      free: '무료 — 카드 등록 없이 Google 계정만으로 발급',
      use: '사진·도면·법령 근거 분석 주력 (가장 추천)',
      steps: [
        'aistudio.google.com 접속 → Google 계정으로 로그인',
        '왼쪽 위 「Get API key」 → 「Create API key」 클릭',
        '「AIza…」로 시작하는 키를 복사( Ctrl/Cmd+C )'
      ],
      hint: 'gemini-3.5-flash 로 글·사진을 분석합니다. Google AI Studio에서 무료 키를 발급받을 수 있습니다.'
    },
    {
      id: 'openai', name: 'OpenAI', short: 'OpenAI', sub: 'GPT-4o · 4o-mini',
      url: 'https://platform.openai.com/api-keys', ph: 'sk-…',
      free: '유료 — 사용한 만큼 과금(크레딧 충전 필요, 무료 아님)',
      use: 'GPT-4o 사진 분석 — 결제 가능할 때만',
      steps: [
        'platform.openai.com/api-keys 접속 → 로그인',
        '「Create new secret key」 클릭 → 이름 입력',
        '「sk-…」 키를 복사 (한 번만 보이므로 바로 복사)'
      ],
      hint: 'gpt-4o-mini → gpt-4o 순서로 시도합니다. 사진 분석을 지원하며 사용량만큼 과금됩니다.'
    },
    {
      id: 'groq', name: 'Groq', short: 'Groq', sub: '빠른 무료 티어',
      url: 'https://console.groq.com/keys', ph: 'gsk_…',
      free: '무료 티어 — 한도가 넉넉하고 응답이 매우 빠름',
      use: '글 답변을 빠르게 받는 백업(초고속)',
      steps: [
        'console.groq.com 접속 → Google·GitHub 계정으로 로그인',
        '왼쪽 메뉴 「API Keys」 → 「Create API Key」 클릭',
        '「gsk_…」로 시작하는 키를 복사'
      ],
      hint: 'gpt-oss-120b(글)·qwen3.8-27b(사진)를 씁니다. 무료 티어 한도가 넉넉하고 응답이 빠릅니다.'
    },
    {
      id: 'openrouter', name: 'OpenRouter', short: 'OpenRouter', sub: '무료 모델 선택',
      url: 'https://openrouter.ai/settings/keys', ph: 'sk-or-…',
      free: '무료 :free 모델 사용(모델별 한도 있음)',
      use: '한도 초과 시 예비 백업(무료 모델)',
      steps: [
        'openrouter.ai/keys 접속 → 로그인',
        '「Create Key」 클릭 → 이름 입력 후 Create',
        '「sk-or-…」로 시작하는 키를 복사'
      ],
      hint: 'gemma-4-31b 등 :free 모델을 씁니다. 여러 공급자를 한 키로 쓰고 싶을 때 편합니다.'
    }
  ];

  function providerOf(id) {
    for (var i = 0; i < PROVIDERS.length; i++) if (PROVIDERS[i].id === id) return PROVIDERS[i];
    return PROVIDERS[0];
  }

  /* ---------------------------------------------------------------- 계정 소유자·전환 잠금
     · 키는 현재 계정 소유자(또는 게스트 세션)의 저장소에만 읽고 쓴다.
     · 로그아웃·계정 전환을 누른 순간부터 새 소유자가 확인될 때까지는 잠금 상태로 키를 읽지 않는다. */
  /* Issue #34 FIX02 — 인증 상태 계약(4개 모듈 공통 경계):
       · confirmed-member / confirmed-guest : 인증 세션으로 확인된 소유자
       · transition                         : 로그아웃·계정 전환 진행 중(분석 금지)
       · failed                             : 인증 오류·형식 오류·준비 전(분석 금지)
     HSEAuth.session() 의 동적 값을 그대로 믿지 않는다 — 확인된 ownerState 와 전환 잠금(gate)의
     목표 UID(gate.toUid)·세대(gate.seq)가 모두 일치할 때만 잠금을 풀고 키를 읽는다(fail-closed). */
  var ownerState = { uid: '', known: false, epoch: 0 };
  var gate = { active: false, reason: '', fromUid: '', fromKnown: false, toUid: '', toGuest: false, seq: 0 };
  var gateSeq = 0, authResyncTimer = null;

  /* HSEAuth 세션을 읽어 확정 상태를 분류한다.
     Issue #34 FIX03 — fail-closed 경계:
     · available=false: HSEAuth 모듈 없음 — 인증을 확인할 수 없으므로 절대 confirmed 로 풀지 않는다
     · guest=true: session() 이 **명시적 null** 일 때만(확정 게스트). undefined·비객체·user.id 누락은 오류
     · error=true: session() 예외·형식 오류(undefined·비객체·user.id 없음)
     · ready=false: sessionReady() 가 false (로그인 확인 준비 중) */
  function authProbe() {
    var H = window.HSEAuth;
    if (!H || typeof H.session !== 'function') return { available: false, ready: false, uid: '', guest: false, error: false };
    var ready = false;
    if (typeof H.sessionReady === 'function') {
      try { ready = H.sessionReady() === true; } catch (e) { ready = false; }
    }
    try {
      var s = H.session();
      if (s === null) return { available: true, ready: ready, uid: '', guest: true, error: false };
      if (s === undefined || typeof s !== 'object' || !s.user || typeof s.user !== 'object' || s.user.id == null || String(s.user.id) === '') {
        return { available: true, ready: ready, uid: '', guest: false, error: true };
      }
      return { available: true, ready: ready, uid: String(s.user.id), guest: false, error: false };
    } catch (e) {
      return { available: true, ready: false, uid: '', guest: false, error: true };
    }
  }

  /* 접근 판정 — blocked 이면 payload/write/remove 모두 거부한다(fail-closed). */
  function resolveAccess() {
    if (gate.active) {
      return { blocked: true, uid: '', reason: 'transition-' + (gate.reason || 'change'), authState: 'transition' };
    }
    var a = authProbe();
    if (!a.available) {
      /* HSEAuth 부재 — 인증 미확인이므로 이벤트만으로 confirmed 로 풀지 않는다(fail-closed). */
      return { blocked: true, uid: '', reason: 'auth-unavailable', authState: 'failed' };
    }
    if (a.error) return { blocked: true, uid: '', reason: 'auth-invalid', authState: 'failed' };
    if (!a.ready) return { blocked: true, uid: '', reason: 'auth-preparing', authState: 'transition' };
    if (!ownerState.known) {
      /* 게이트 없이 인증 세션이 확정됨 — 이 시점의 확정 세션을 소유자로 고정한다(동적 값 우선 아님). */
      ownerState.uid = a.uid;
      ownerState.known = true;
      ownerState.epoch = (ownerState.epoch || 0) + 1;
      return { blocked: false, uid: a.uid, reason: '', authState: a.guest ? 'confirmed-guest' : 'confirmed-member' };
    }
    if (ownerState.uid !== a.uid) {
      /* 확인된 소유자와 인증 세션이 어긋남 — 어느 쪽 키도 읽지 않는다(fail-closed). */
      return { blocked: true, uid: '', reason: 'owner-mismatch', authState: 'transition' };
    }
    return { blocked: false, uid: ownerState.uid, reason: '', authState: a.guest ? 'confirmed-guest' : 'confirmed-member' };
  }

  function currentOwner() {
    var access = resolveAccess();
    if (access.blocked) return '';                 /* 잠금·미확정 상태에서는 소유자를 주장하지 않는다 */
    return access.uid || '';
  }
  function beginTransition(reason, opt) {
    opt = opt || {};
    var r = String(reason || 'change');
    var hintFrom = opt.fromUid != null ? String(opt.fromUid) : '';
    var hintTo = opt.toUid != null ? String(opt.toUid) : '';
    var hintFromKnown = opt.fromKnown === true;
    var hintGuest = opt.toGuest === true;
    var cur = ownerState.known ? ownerState.uid : '';
    if (!gate.active) {
      gate.active = true;
      gate.reason = r;
      gate.fromUid = hintFrom || cur || '';
      gate.fromKnown = hintFromKnown || ownerState.known || !!hintFrom;
      gate.toUid = hintTo || '';
      gate.toGuest = hintGuest;
      gate.seq = ++gateSeq;
    } else {
      if (!gate.fromUid && !gate.fromKnown) {
        gate.fromUid = hintFrom || cur || '';
        gate.fromKnown = hintFromKnown || ownerState.known || !!hintFrom;
      }
      if (r === 'login' || r === 'switch') {
        gate.reason = r;
        if (hintTo) { gate.toUid = hintTo; gate.toGuest = false; }   /* 명시적 로그인/전환 목표 UID */
      } else if (r === 'logout') {
        if (!gate.toUid && !gate.toGuest) gate.reason = 'logout';
      } else if (hintTo || hintGuest) {
        /* storage 등에서 새로 확인된 기대 대상 — 이전 storage 기대는 새 값으로 갱신, logout/switch 잠금은 견하지 않는다 */
        if (gate.reason !== 'logout' && gate.reason !== 'login' && gate.reason !== 'switch') {
          gate.toUid = hintTo || ''; gate.toGuest = hintGuest; gate.reason = r;
        }
      } else if (!gate.toUid && !gate.toGuest) {
        if (gate.reason !== 'logout' && gate.reason !== 'login' && gate.reason !== 'switch') gate.reason = r;   /* logout·기대 UID 없는 login/switch 잠금은 일반 storage/reset 으로 견하지 않는다 */
      }
      gate.seq = ++gateSeq;
    }
    return gate;
  }
  function endTransition() { gate.active = false; gate.reason = ''; gate.fromUid = ''; gate.fromKnown = false; gate.toUid = ''; gate.toGuest = false; }

  /* 인증 세션이 전환의 목표와 일치하고 세대(seq)가 그대로일 때만 잠금을 해제한다.
     Issue #34 FIX03 — fail-closed:
     · HSEAuth 부재·로그인 준비(sessionReady=false)·인증 오류·형식 오류(undefined·비객체·user.id 누락): 잠금 유지
     · login/switch: detail.userId 로 지정한 기대 UID 와 일치하는 세션만
     · logout: HSEAuth 세션이 명시적으로 null(게스트)일 때만 — 이전 계정 세션이 남아 있으면 유지
     · storage/reset 등: 기대 UID/게스트가 있으면 그 대상만, 없으면 이전 소유자(fromUid)가 확인된 상태에서
       확정 상태가 이전 소유자와 다를(다른 계정 또는 명시적 게스트) 때만 해제한다. */
  function confirmTransition(expectedSeq) {
    if (!gate.active) return true;
    if (expectedSeq != null && gate.seq !== expectedSeq) return false;   /* 세대 불일치 — 낡은 확인 */
    var a = authProbe();
    if (!a.available) return false;                 /* HSEAuth 부재 — 인증 미확인, 절대 확정하지 않는다 */
    if (a.error || !a.ready) return false;
    var confirmedUid = a.guest ? '' : a.uid;
    if (gate.reason === 'login' || gate.reason === 'switch') {
      if (!gate.toUid) return false;               /* 기대 UID 없는 로그인/전환은 확정하지 않는다 */
      if (a.guest || a.uid !== gate.toUid) return false;
    } else if (gate.reason === 'logout') {
      if (!a.guest || a.uid) return false;         /* 명시적 세션 없음(게스트)만 로그아웃 확정 */
    } else if (gate.toGuest) {
      if (!a.guest || a.uid) return false;
      if (gate.fromKnown && confirmedUid === gate.fromUid) return false;   /* 이전 소유자(게스트) 그대로면 해제 금지 */
    } else if (gate.toUid) {
      if (a.guest || a.uid !== gate.toUid) return false;
      if (gate.fromKnown && confirmedUid === gate.fromUid) return false;   /* 기대 UID 가 이전 소유자 A 여도 해제 금지 */
    } else {
      /* storage·reset 등 기대 UID 없는 전환 — 이전 소유자가 확인돼 있고,
         확정 상태가 이전 소유자와 달라야 해제한다(이전 계정 A 가 그대로 남아 있으면 유지). */
      if (!gate.fromKnown) return false;
      if (confirmedUid === gate.fromUid) return false;
    }
    if (expectedSeq != null && gate.seq !== expectedSeq) return false;
    ownerState.uid = confirmedUid;                 /* 게스트면 '' */
    ownerState.known = true;
    ownerState.epoch = (ownerState.epoch || 0) + 1;
    endTransition();
    return true;
  }

  /* 저장 레코드 검증 — 모든 존재하는 소유자 필드(ownerId/owner_id/userId/user_id)가 일관돼야 한다.
     계정: 최소 ownerId 가 있어야 하고 모든 소유자 필드가 그 계정과 같아야 한다.
     게스트: 소유자 필드가 하나라도 남아 있으면 거부한다(계정 키 잔류 방어). */
  function validOwnerRecord(rec, uid) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return false;
    if (rec.v !== 2) return false;
    var vals = [];
    for (var i = 0; i < OWNER_FIELDS.length; i++) {
      var k = OWNER_FIELDS[i];
      if (Object.prototype.hasOwnProperty.call(rec, k)) vals.push(String(rec[k] == null ? '' : rec[k]));
    }
    if (uid) {
      if (!Object.prototype.hasOwnProperty.call(rec, 'ownerId')) return false;
      if (String(rec.ownerId) !== uid) return false;
      if (rec.guest === true) return false;
      for (var j = 0; j < vals.length; j++) if (vals[j] !== uid) return false;
      return true;
    }
    if (vals.length) return false;
    if (rec.guest !== true) return false;
    return true;
  }

  /* ---------------------------------------------------------------- 저장소 */
  function readRawFor(uid) {
    try {
      if (uid) return window.localStorage ? window.localStorage.getItem(STORE_PREFIX + uid) : null;
      return window.sessionStorage ? window.sessionStorage.getItem(GUEST_STORE_KEY) : null;
    } catch (e) { return null; }
  }
  function readForUid(uid) {
    var raw = readRawFor(uid);
    if (!raw) return null;
    try {
      var s = JSON.parse(raw);
      if (!validOwnerRecord(s, uid)) return null;
      var id = String(s.provider || '');
      if (!providerOf(id) || providerOf(id).id !== id) return null;
      var key = String(s.apiKey || '');
      if (key.length < 8) return null;
      return { provider: id, apiKey: key, fallbackToServer: s.fallbackToServer === true };
    } catch (e) { return null; }
  }
  function read() {
    var access = resolveAccess();
    if (access.blocked) return null;                    /* 전환·미확정·오류 상태에서는 키를 읽지 않는다 */
    return readForUid(access.uid);
  }
  /* 기존 레코드가 소유권 불일치·손상으로 읽기 거부된 상태면 덮어쓰기·삭제를 하지 않고 원본을 그대로 보존한다. */
  function existingRecordUsable(uid) {
    var raw = readRawFor(uid);
    if (!raw) return true;
    try { return validOwnerRecord(JSON.parse(raw), uid); } catch (e) { return false; }
  }
  function write(s) {
    var access = resolveAccess();
    if (access.blocked) return false;
    var uid = access.uid;
    if (!existingRecordUsable(uid)) return false;
    var rec = uid
      ? { v: 2, ownerId: uid, savedAt: new Date().toISOString(), provider: s.provider, apiKey: s.apiKey, fallbackToServer: s.fallbackToServer === true }
      : { v: 2, guest: true, savedAt: new Date().toISOString(), provider: s.provider, apiKey: s.apiKey, fallbackToServer: s.fallbackToServer === true };
    try {
      if (uid) {
        if (!window.localStorage) return false;
        window.localStorage.setItem(STORE_PREFIX + uid, JSON.stringify(rec));
      } else {
        if (!window.sessionStorage) return false;
        window.sessionStorage.setItem(GUEST_STORE_KEY, JSON.stringify(rec));
      }
      return true;
    } catch (e) { return false; }
  }
  function remove() {
    var access = resolveAccess();
    if (access.blocked) return false;
    var uid = access.uid;
    var raw = readRawFor(uid);
    if (!raw) return true;                                /* 지울 레코드 없음 */
    var ok = false;
    try { ok = validOwnerRecord(JSON.parse(raw), uid); } catch (e) { ok = false; }
    if (!ok) return false;                                /* 불일치·손상 원본은 삭제하지 않음 */
    try {
      if (uid) {
        if (!window.localStorage) return false;
        window.localStorage.removeItem(STORE_PREFIX + uid);
      } else {
        if (!window.sessionStorage) return false;
        window.sessionStorage.removeItem(GUEST_STORE_KEY);
      }
      return true;
    } catch (e) { return false; }
  }

  /* ---------------------------------------------------------------- AI 경로 선택 (Issue #34 HSE-JSA-EXPLICIT-AI-ROUTE-01)
     · 'free' : 사이트 기본 무료 AI — 저장된 개인 키가 있어도 키를 전송하지 않으며 삭제하지도 않는다.
     · 'byok' : 개인 API 키(BYOK) — 사용자가 이 경로를 명시적으로 선택한 경우에만 저장 키를 실어 보낸다.
                실패 시 사이트 기본 AI 자동 전환은 기존의 명시적 opt-in(fallbackToServer)이 켜진 경우에만 일어난다.
     · 'byos' : 개인 구독 로그인(BYOS) — 공식 승인 전까지 승인 대기/사용 불가 표시만 한다(로그인 시뮬레이션 금지).
     선택 기록이 없는 기존 계정은 저장 키가 있으면 'byok'(기존 동작 유지), 없으면 'free' 로 본다. */
  function readRouteRaw(uid) {
    try {
      if (uid) return window.localStorage ? window.localStorage.getItem(ROUTE_PREFIX + uid) : null;
      return window.sessionStorage ? window.sessionStorage.getItem(GUEST_ROUTE_KEY) : null;
    } catch (e) { return null; }
  }
  function readStoredRoute(uid) {
    var raw = readRouteRaw(uid);
    if (!raw) return '';
    try {
      var j = JSON.parse(raw);
      if (!j || typeof j !== 'object' || j.v !== 1) return '';
      var r = String(j.route || '');
      return (r === 'free' || r === 'byok') ? r : '';
    } catch (e) { return ''; }
  }
  function writeRoute(route) {
    var access = resolveAccess();
    if (access.blocked) return false;
    if (route !== 'free' && route !== 'byok') return false;
    var rec = { v: 1, route: route, savedAt: new Date().toISOString() };
    try {
      if (access.uid) {
        if (!window.localStorage) return false;
        window.localStorage.setItem(ROUTE_PREFIX + access.uid, JSON.stringify(rec));
      } else {
        if (!window.sessionStorage) return false;
        window.sessionStorage.setItem(GUEST_ROUTE_KEY, JSON.stringify(rec));
      }
      return true;
    } catch (e) { return false; }
  }
  function effectiveRoute(uid, s) {
    var stored = readStoredRoute(uid);
    if (stored) return stored;
    return s ? 'byok' : 'free';
  }
  function routeLabelOf(route, s) {
    if (route === 'byok') return '개인 API 키(BYOK' + (s ? ' · 내 ' + providerOf(s.provider).short + ' 키' : ' · 키 미등록') + ')';
    return '사이트 기본 무료 AI';
  }
  function byosInfo() {
    return { id: BYOS.id, label: BYOS.label, status: BYOS.status, available: BYOS.available, labelText: BYOS.labelText, note: BYOS.note };
  }

  /* 상태 계약(Issue #34 FIX02) — '키 없음'과 '인증 전환 중이라 분석 금지'를 구분한다.
       status: 'active' (내 키 사용 중 — BYOK 경로 선택+키 있음) | 'stored' (키는 보관 중이나 사이트 기본 무료 AI 선택)
             | 'none' (확정된 소유자·키 없음 — 사이트 기본 AI 사용 가능)
             | 'blocked' (전환·인증 준비·오류·불일치 — 분석 금지, 사이트 기본 AI로 묵시 전환 금지)
       authState: confirmed-member | confirmed-guest | transition | failed */
  function state() {
    var access = resolveAccess();
    if (access.blocked) {
      return {
        hasKey: false, provider: '', fallbackToServer: false,
        status: 'blocked', blocked: true, reason: access.reason, authState: access.authState,
        keyAbsent: false, analysisBlocked: true,
        route: '', routeStored: false, routeLabel: '', usingKey: false, keyStored: false, keyMissing: false,
        byos: byosInfo()
      };
    }
    var s = readForUid(access.uid);
    var stored = readStoredRoute(access.uid);
    var route = effectiveRoute(access.uid, s);
    var usingKey = route === 'byok' && !!s;
    if (s) {
      return {
        hasKey: true, provider: s.provider, fallbackToServer: s.fallbackToServer,
        status: usingKey ? 'active' : 'stored', blocked: false, reason: '', authState: access.authState,
        keyAbsent: false, analysisBlocked: false,
        route: route, routeStored: !!stored, routeLabel: routeLabelOf(route, s), usingKey: usingKey, keyStored: true, keyMissing: false,
        byos: byosInfo()
      };
    }
    return {
      hasKey: false, provider: '', fallbackToServer: false,
      status: 'none', blocked: false, reason: '', authState: access.authState,
      keyAbsent: true, analysisBlocked: false,
      route: route, routeStored: !!stored, routeLabel: routeLabelOf(route, null), usingKey: false, keyStored: false, keyMissing: route === 'byok',
      byos: byosInfo()
    };
  }

  /* 전환 잠금을 알리는 상태 — 호출부가 빈 payload 로 사이트 기본 AI 묵시 fallback 하지 않도록 확인한다. */
  function blocked() {
    var access = resolveAccess();
    return access.blocked
      ? { blocked: true, reason: access.reason, authState: access.authState }
      : { blocked: false, reason: '', authState: access.authState };
  }
  function analysisAllowed() { return !resolveAccess().blocked; }

  function payload() {
    var access = resolveAccess();
    if (access.blocked) return {};
    var s = readForUid(access.uid);
    var route = effectiveRoute(access.uid, s);
    if (route !== 'byok' || !s) return {};   /* 사이트 기본 무료 AI — 저장된 키는 보내지도, 지우지도 않는다 */
    return { aiRoute: 'byok', userKey: { provider: s.provider, apiKey: s.apiKey }, fallbackToServer: !!s.fallbackToServer };
  }

  /* AI 경로 선택(명시적) — 'free' | 'byok' 만 저장한다. 'byos' 는 승인 대기/사용 불가로 거부. */
  function selectRoute(route) {
    var access = resolveAccess();
    if (access.blocked) return { ok: false, reason: access.reason || 'blocked', message: '로그인 확인 중에는 AI 경로를 바꿀 수 없습니다.' };
    if (route === 'byos') return { ok: false, reason: 'pending_approval', message: '개인 구독 로그인(BYOS)은 공식 승인 전까지 사용할 수 없습니다.' };
    if (route !== 'free' && route !== 'byok') return { ok: false, reason: 'invalid_route', message: '알 수 없는 AI 경로입니다.' };
    if (route === 'byok' && !readForUid(access.uid)) return { ok: false, reason: 'no_key', message: '개인 API 키(BYOK)를 쓰려면 먼저 키를 등록해 주세요.' };
    if (!writeRoute(route)) return { ok: false, reason: 'storage', message: 'AI 경로 선택을 저장하지 못했습니다.' };
    renderAll();
    refreshModalForOwner();
    return { ok: true, state: state() };
  }
  function routes() {
    var st = state();
    return [
      { id: 'free', label: '사이트 기본 무료 AI', available: true, selected: st.route === 'free' },
      { id: 'byok', label: '개인 API 키(BYOK)', available: true, selected: st.route === 'byok' },
      { id: BYOS.id, label: BYOS.label, status: BYOS.status, available: false, labelText: BYOS.labelText, selected: false }
    ];
  }
  function chooseRoute(route) {
    if (route === 'byos') { toast('개인 구독 로그인(BYOS)은 공식 승인 전까지 사용할 수 없습니다(승인 대기).', 'warn'); return; }
    if (route === 'byok' && !read()) {
      open();
      msg('개인 API 키(BYOK)를 선택하려면 먼저 아래에 API 키를 등록해 주세요. 저장하면 AI 경로가 개인 API 키(BYOK)로 선택됩니다.', 'err');
      return;
    }
    var r = selectRoute(route);
    if (!r.ok) { toast(r.message || 'AI 경로를 변경하지 못했습니다.', 'err'); return; }
    if (route === 'free') toast('사이트 기본 무료 AI를 선택했습니다. 저장된 내 키는 삭제하지 않고 보관합니다.', 'ok');
    else toast('개인 API 키(BYOK)를 선택했습니다.', 'ok');
  }

  /* ------------------------------------------------------------- 상태 문구 */
  function labelText() {
    var st = state();
    if (st.blocked) return '로그인 확인 중…';
    if (st.route === 'byok' && st.hasKey) return '개인 API 키(BYOK · ' + providerOf(st.provider).short + ') 선택 · 자동 전환 ' + (st.fallbackToServer ? '켜짐' : '꺼짐');
    if (st.route === 'byok' && !st.hasKey) return '개인 API 키(BYOK) 선택 · 키 미등록';
    return '사이트 기본 무료 AI 선택' + (st.hasKey ? ' · 저장된 내 키는 전송하지 않음' : '');
  }
  function badgeTone() { return read() ? 'user' : 'default'; }

  /* -------------------------------------------------------------- 마운트 */
  var mounts = [];
  var listeners = [];

  function btnBar() {
    return '<button type="button" data-byok-open class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white font-bold text-[11.5px] transition active:scale-95 shrink-0">🔑 내 AI 키</button>';
  }

  function routeButtonsHtml(variant) {
    var st = state();
    return '<div class="byok-routes" role="radiogroup" aria-label="AI 경로 선택" data-byok-route-group="' + esc(variant || 'bar') + '">' +
      '<button type="button" class="byok-route-btn' + (st.route === 'free' ? ' on' : '') + '" data-byok-route="free" role="radio" aria-checked="' + (st.route === 'free' ? 'true' : 'false') + '">사이트 기본 무료 AI<small style="display:block">저장된 내 키는 보내지 않음</small></button>' +
      '<button type="button" class="byok-route-btn' + (st.route === 'byok' ? ' on' : '') + '" data-byok-route="byok" role="radio" aria-checked="' + (st.route === 'byok' ? 'true' : 'false') + '">개인 API 키(BYOK)<small style="display:block">' + (st.hasKey ? '내 ' + esc(providerOf(st.provider).short) + ' 키 사용' : '키 등록 필요') + '</small></button>' +
      '<button type="button" class="byok-route-btn" data-byok-route="byos" role="radio" aria-checked="false" disabled aria-disabled="true" title="' + esc(BYOS.note) + '">' + esc(BYOS.labelText) + '<small style="display:block">공식 승인 전 사용 불가</small></button>' +
      '</div>';
  }

  function renderMount(m) {
    var el = m.el;
    if (!el) return;
    ensureStyle();
    var st = state();
    var s = st.blocked ? null : readForUid(resolveAccess().uid);
    if (m.variant === 'chip') {
      var chipTxt = st.blocked ? '내 AI 키' : (st.route === 'byok' && st.hasKey ? '내 키 사용' : '무료 AI');
      el.innerHTML = '<button type="button" data-byok-open title="AI 경로·내 AI 키 설정 — 현재 ' + esc(labelText()) + '"' +
        ' class="inline-flex items-center gap-1 h-8 px-2 rounded-lg font-bold text-[11.5px] transition active:scale-95 whitespace-nowrap"' +
        ' style="background:rgba(255,255,255,0.18);color:#ffffff;border:1px solid rgba(255,255,255,0.55);">' +
        '🔑<span class="hidden sm:inline">' + esc(chipTxt) + '</span></button>';
      return;
    }
    if (m.variant === 'badge') {
      var blockedNow = st.blocked;
      var stStyle = (st.route === 'byok' && st.hasKey)
        ? 'background:rgba(245,158,11,0.22);color:#FCD34D;border:1px solid rgba(245,158,11,0.5);'
        : blockedNow
          ? 'background:rgba(245,158,11,0.18);color:#FCD34D;border:1px solid rgba(245,158,11,0.4);'
          : 'background:rgba(255,255,255,0.14);color:#CBD5E1;border:1px solid rgba(255,255,255,0.22);';
      var bTxt = blockedNow ? '인증 확인 중'
        : st.route === 'byok' ? (st.hasKey ? '🔑 내 API 선택' : '🔑 키 등록 필요')
          : '무료 AI 선택';
      var bTitle = blockedNow ? '인증 확인 중 — 잠시 후 다시 시도해 주세요'
        : st.route === 'byok' ? (st.hasKey ? providerOf(st.provider).name + ' 키를 사용하도록 선택됨' : '개인 API 키(BYOK) 선택됨 — 키를 등록해 주세요')
          : '사이트 기본 무료 AI 선택' + (st.hasKey ? ' — 저장된 내 키는 전송하지 않습니다' : '');
      el.innerHTML = '<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9.5px] font-bold whitespace-nowrap" data-byok-badge-route="' + esc(st.route || 'blocked') + '" title="' + esc(bTitle) + '" style="' + stStyle + '">' + esc(bTxt) + '</span>';
      return;
    }
    /* bar */
    var blockedBar = st.blocked;
    var dot = st.route === 'byok' && st.hasKey ? '#F59E0B' : (blockedBar ? '#F59E0B' : '#10B981');
    var note;
    if (blockedBar) note = '인증 상태를 확인하는 중입니다. 확인 전에는 분석하지 않습니다(잠시 후 다시 시도).';
    else if (st.route === 'byok' && st.hasKey) note = '선택한 개인 키로 분석합니다. 실패·한도 초과 시 ' + (st.fallbackToServer ? '사이트 기본 AI로 자동 전환합니다.' : '자동 전환하지 않습니다(설정에서 변경).');
    else if (st.route === 'byok' && !st.hasKey) note = '개인 API 키(BYOK)가 선택되어 있지만 저장된 키가 없습니다. 키를 등록하거나 「사이트 기본 무료 AI」를 선택해 주세요.';
    else note = st.hasKey
      ? '사이트 기본 무료 AI로 분석합니다. 저장된 내 ' + providerOf(st.provider).short + ' 키는 삭제하지 않고 보관하며, 이 경로에서는 전송하지 않습니다.'
      : '사이트 기본 무료 AI로 분석합니다. 내 계정 한도로 분석하려면 개인 API 키(BYOK)를 선택해 등록하세요.';
    el.innerHTML = '<div data-byok-bar-route="' + esc(st.route || 'blocked') + '">' +
      '<div class="flex flex-wrap items-center gap-2">' +
      '<span class="inline-flex items-center gap-1.5 text-[11.5px] text-slate-600">' +
      '<span class="w-1.5 h-1.5 rounded-full shrink-0" style="background:' + dot + '"></span>' +
      'AI 경로 · <b class="' + (st.route === 'byok' || blockedBar ? 'text-amber-700' : 'text-emerald-700') + '">' + esc(labelText()) + '</b>' +
      '</span>' + btnBar() +
      '</div>' +
      '<div class="mt-1.5">' + routeButtonsHtml('bar') + '</div>' +
      '<span class="block mt-1 text-[11px] text-slate-500 leading-snug">' + esc(note) + '</span>' +
      '</div>';
  }

  function renderAll() {
    mounts.forEach(renderMount);
    listeners.forEach(function (fn) { try { fn(state()); } catch (e) { /* ignore */ } });
  }

  function mount(el, opts) {
    if (!el) return null;
    ensureStyle();
    var m = { el: el, variant: (opts && opts.variant) || 'bar' };
    mounts = mounts.filter(function (x) { return x.el !== el; });
    mounts.push(m);
    renderMount(m);
    bindDelegates(el);
    return m;
  }

  function onChange(fn) { if (typeof fn === 'function') listeners.push(fn); }

  /* 마운트된 요소 안의 클릭은 한 번만 위임으로 받는다 */
  function bindDelegates(el) {
    if (el.getAttribute('data-byok-bound') === '1') return;
    el.setAttribute('data-byok-bound', '1');
    el.addEventListener('click', function (ev) {
      var t = ev.target;
      while (t && t !== el) {
        if (t.hasAttribute && t.hasAttribute('data-byok-open')) { ev.preventDefault(); open(); return; }
        if (t.hasAttribute && t.hasAttribute('data-byok-route')) { ev.preventDefault(); chooseRoute(t.getAttribute('data-byok-route')); return; }
        t = t.parentNode;
      }
    });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------------------------------------------------------------- 토스트 */
  var toastTimer = null;
  function toast(msg, kind) {
    var el = document.getElementById('byokToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'byokToast';
      el.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:28px;z-index:100;padding:10px 16px;border-radius:12px;color:#fff;font-size:12.5px;font-weight:700;box-shadow:0 10px 30px rgba(8,13,24,.3);font-family:inherit;max-width:90vw;text-align:center;transition:opacity .2s;';
      document.body.appendChild(el);
    }
    el.style.background = kind === 'err' ? '#E11D48' : kind === 'warn' ? '#B45309' : '#0F172A';
    el.textContent = msg;
    el.style.display = 'block';
    el.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.style.opacity = '0'; setTimeout(function () { el.style.display = 'none'; }, 220); }, 2600);
  }

  /* ------------------------------------------------------------- 모달 UI */
  var STYLE = [
    '#byokOverlay{position:fixed;inset:0;z-index:95;display:none;overflow-y:auto;background:rgba(8,13,24,.62);padding:16px;font-family:"Noto Sans KR",system-ui,-apple-system,sans-serif;-webkit-overflow-scrolling:touch}',
    '#byokOverlay.on{display:block}',
    '.byok-modal{width:100%;max-width:540px;margin:20px auto;background:#fff;border-radius:18px;box-shadow:0 24px 60px rgba(8,13,24,.38);overflow:hidden;color:#0F172A}',
    '.byok-head{display:flex;align-items:flex-start;gap:10px;padding:14px 16px;background:#0F172A;color:#fff}',
    '.byok-head h3{margin:0;font-size:14.5px;font-weight:800;letter-spacing:-.01em;display:flex;align-items:center;gap:6px}',
    '.byok-head p{margin:3px 0 0;font-size:11px;color:#94A3B8;line-height:1.45}',
    '.byok-x{margin-left:auto;flex:none;width:30px;height:30px;border-radius:9px;border:1px solid rgba(255,255,255,.45);background:rgba(255,255,255,.16);color:#fff;font-size:15px;line-height:1;cursor:pointer}',
    '.byok-body{padding:14px 16px 16px}',
    '.byok-note{border:1px solid #FDE68A;background:#FFFBEB;color:#7C2D12;border-radius:12px;padding:9px 11px;font-size:11.5px;line-height:1.55}',
    '.byok-lbl{display:block;margin:14px 0 6px;font-size:11.5px;font-weight:800;color:#334155}',
    '.byok-grid{display:grid;grid-template-columns:1fr 1fr;gap:7px}',
    '.byok-prov{text-align:left;border:1px solid #CBD5E1;background:#fff;border-radius:11px;padding:8px 10px;cursor:pointer;transition:border-color .12s,background .12s,box-shadow .12s}',
    '.byok-prov:hover{border-color:#F59E0B;background:#FFFBEB}',
    '.byok-prov.on{border-color:#F59E0B;background:#FFF7ED;box-shadow:0 0 0 2px rgba(245,158,11,.28)}',
    '.byok-prov b{display:block;font-size:12px;font-weight:800;color:#0F172A;line-height:1.3}',
    '.byok-prov span{display:block;font-size:10px;color:#64748B;margin-top:2px;line-height:1.3}',
    '.byok-prov.on span{color:#92400E}',
    '.byok-keyrow{display:flex;gap:6px;align-items:stretch}',
    '.byok-keyrow input{flex:1;min-width:0;border:1px solid #CBD5E1;border-radius:10px;padding:9px 11px;font-size:13px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.02em}',
    '.byok-keyrow input:focus{outline:none;border-color:#F59E0B;box-shadow:0 0 0 3px rgba(245,158,11,.16)}',
    '.byok-eye{flex:none;border:1px solid #CBD5E1;background:#F8FAFC;border-radius:10px;padding:0 11px;font-size:11.5px;font-weight:700;color:#475569;cursor:pointer}',
    '.byok-subline{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:6px;font-size:11px;color:#64748B}',
    '.byok-link{color:#B45309;font-weight:800;text-decoration:none;border-bottom:1px solid #FCD34D}',
    '.byok-link:hover{color:#92400E}',
    '.byok-hint{margin-top:6px;font-size:11px;color:#475569;line-height:1.5;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:7px 9px}',
    '.byok-chk{display:flex;gap:7px;align-items:flex-start;margin-top:13px;font-size:11.5px;color:#334155;line-height:1.5;cursor:pointer}',
    '.byok-chk input{margin-top:2px;width:15px;height:15px;accent-color:#D97706;flex:none}',
    '.byok-foot{display:flex;flex-wrap:wrap;gap:7px;margin-top:15px}',
    '.byok-btn{border:0;border-radius:11px;padding:10px 15px;font-size:12.5px;font-weight:800;cursor:pointer;transition:background .12s,opacity .12s}',
    '.byok-btn.save{background:linear-gradient(90deg,#F59E0B,#EA580C);color:#fff;box-shadow:0 6px 16px rgba(234,88,12,.24)}',
    '.byok-btn.save:hover{filter:brightness(1.05)}',
    '.byok-btn.del{background:#fff;border:1px solid #E11D48;color:#BE123C}',
    '.byok-btn.del:hover{background:#FFF1F2}',
    '.byok-btn.del[disabled]{opacity:.4;cursor:default;border-color:#CBD5E1;color:#94A3B8;background:#fff}',
    '.byok-msg{margin-top:9px;font-size:11.5px;line-height:1.5;border-radius:9px;padding:7px 9px;display:none}',
    '.byok-msg.err{display:block;background:#FFF1F2;border:1px solid #FECDD3;color:#BE123C}',
    '.byok-msg.ok{display:block;background:#ECFDF5;border:1px solid #A7F3D0;color:#065F46}',
    '.byok-foot-note{margin-top:10px;font-size:10.5px;color:#94A3B8;line-height:1.5}',
    /* ── 발급·등록 설명서 (Step 11) ── */
    '.byok-guide{border:1px solid #BFDBFE;background:#F5F9FF;border-radius:12px;overflow:hidden}',
    '.byok-guide > summary{list-style:none;cursor:pointer;display:flex;flex-wrap:wrap;align-items:center;gap:5px;padding:10px 12px;font-size:12px;font-weight:800;color:#1E3A8A;background:#E8F1FF}',
    '.byok-guide > summary::-webkit-details-marker{display:none}',
    '.byok-guide > summary > b{color:#B45309}',
    '.byok-guide[open] > summary{border-bottom:1px solid #D3E4FB}',
    '.byok-guide-in{padding:11px 12px 12px}',
    '.byok-why{margin:0 0 10px;font-size:11.5px;line-height:1.6;color:#1E293B;background:#fff;border:1px solid #DBEAFE;border-radius:10px;padding:8px 10px}',
    '.byok-why b{color:#1D4ED8}',
    '.byok-steps{margin:0 0 12px;padding:0 0 0 2px;list-style:none;display:grid;gap:7px}',
    '.byok-steps li{position:relative;padding:7px 9px 7px 30px;background:#fff;border:1px solid #E2E8F0;border-radius:10px;font-size:11.5px;line-height:1.5;color:#0F172A}',
    '.byok-steps li > b{display:block;font-size:11.5px;font-weight:800;color:#B45309;margin-bottom:1px}',
    '.byok-steps li span b{display:inline;color:#1D4ED8;font-weight:800}',
    '.byok-steps li::before{content:counter(step);counter-increment:step;position:absolute;left:7px;top:8px;width:17px;height:17px;border-radius:50%;background:#2563EB;color:#fff;font-size:10.5px;font-weight:800;display:grid;place-items:center}',
    '.byok-steps{counter-reset:step}',
    '.byok-steps code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;background:#F1F5F9;border:1px solid #E2E8F0;border-radius:4px;padding:0 3px}',
    '.byok-guide-t{margin:0 0 7px;font-size:11px;font-weight:800;color:#334155;letter-spacing:-.01em}',
    '.byok-issues{display:grid;gap:6px;margin-bottom:9px}',
    '.byok-issue{border:1px solid #DBEAFE;border-radius:10px;background:#fff;overflow:hidden}',
    '.byok-issue.rec{border-color:#FCD34D;background:#FFFDF5}',
    '.byok-issue > summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:6px;padding:8px 10px;font-size:11.5px}',
    '.byok-issue > summary::-webkit-details-marker{display:none}',
    '.byok-issue .n{flex:none;width:16px;height:16px;border-radius:50%;background:#E2E8F0;color:#0F172A;font-size:10px;font-weight:800;display:grid;place-items:center}',
    '.byok-issue summary b{font-size:12px;font-weight:800;color:#0F172A}',
    '.byok-issue .tag{font-style:normal;font-size:9.5px;font-weight:800;color:#92400E;background:#FEF3C7;border:1px solid #FCD34D;border-radius:999px;padding:1px 6px}',
    '.byok-issue .s{margin-left:auto;font-size:10px;color:#64748B}',
    '.byok-issue .in{padding:0 10px 10px;font-size:11px;color:#334155;line-height:1.55}',
    '.byok-issue .in p{margin:6px 0 0}',
    '.byok-issue .in p b{color:#0F172A}',
    '.byok-issue .in ol{margin:6px 0 0;padding-left:16px;display:grid;gap:2px}',
    '.byok-issue .in ol li{font-size:11px;color:#0F172A}',
    '.byok-issue .acts{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:7px}',
    '.byok-pick{border:1px solid #CBD5E1;background:#F8FAFC;border-radius:8px;padding:4px 9px;font-size:10.5px;font-weight:800;color:#334155;cursor:pointer}',
    '.byok-pick:hover{border-color:#F59E0B;background:#FFFBEB;color:#92400E}',
    '.byok-guide-note{margin:0;font-size:10px;color:#64748B;line-height:1.5}',
    /* AI 경로 선택 버튼 */
    '.byok-routes{display:flex;flex-wrap:wrap;gap:6px}',
    '.byok-route-btn{flex:1 1 150px;min-width:0;text-align:left;border:1px solid #CBD5E1;background:#fff;border-radius:10px;padding:7px 10px;font-size:11.5px;font-weight:800;color:#334155;cursor:pointer;line-height:1.35;transition:border-color .12s,background .12s,box-shadow .12s}',
    '.byok-route-btn:hover{border-color:#F59E0B;background:#FFFBEB}',
    '.byok-route-btn.on{border-color:#F59E0B;background:#FFF7ED;color:#92400E;box-shadow:0 0 0 2px rgba(245,158,11,.22)}',
    '.byok-route-btn small{display:block;font-size:10px;font-weight:600;color:#64748B;margin-top:2px;line-height:1.3}',
    '.byok-route-btn.on small{color:#92400E}',
    '.byok-route-btn:disabled{opacity:.62;cursor:not-allowed;background:#F8FAFC;color:#64748B;border-style:dashed}',
    /* API 키 입력칸 — 브라우저 비밀번호 관리자(Chrome·Edge) 대응
       type="password" 를 쓰면 브라우저가 AI 질문 입력칸을 아이디로 오인해
       "비밀번호를 저장할까요?" 팝업을 띄운다. 그래서 type=text + -webkit-text-security 로 가린다. */
    '.byok-key-mask{-webkit-text-security:disc;text-security:disc}',
    '.byok-key-mask.is-shown{-webkit-text-security:none;text-security:none}'
  ].join('');

  var selected = 'gemini';

  /* API 키 칸을 가린다 — type=password 를 쓰지 않기 위한 처리(브라우저 비밀번호 저장 팝업 방지).
     -webkit-text-security 를 쓸 수 없는 브라우저에서만 type 으로 대신 가린다. */
  var MASK_CSS = (function () {
    try {
      var probe = document.createElement('input');
      probe.setAttribute('style', '-webkit-text-security:disc');
      probe.style.position = 'absolute';
      probe.style.left = '-9999px';
      (document.body || document.documentElement).appendChild(probe);
      var cs = window.getComputedStyle(probe);
      var v = (cs.webkitTextSecurity || cs.getPropertyValue('-webkit-text-security') || '').trim();
      probe.remove();
      return v === 'disc';
    } catch (e) { return false; }
  })();
  function setKeyMask(input, show) {
    if (!input) return;
    if (MASK_CSS) {
      input.classList.toggle('is-shown', !!show);
      if (input.type !== 'text') input.type = 'text';
    } else {
      input.type = show ? 'text' : 'password';
    }
  }
  function isKeyShown(input) {
    if (!input) return false;
    return MASK_CSS ? input.classList.contains('is-shown') : input.type === 'text';
  }

  /* AI 경로 버튼 CSS 는 모달을 열지 않아도 늘 적용되어야 한다 — 예전에는 ensureModal() 안에서만
     <style> 을 넣어서, 모달을 아직 안 연 화면의 「AI 경로」 버튼이 CSS 없이 글자만 붙어 보였다. */
  function ensureStyle() {
    try {
      if (document.getElementById('byokStyle')) return;
      var st = document.createElement('style');
      st.id = 'byokStyle';
      st.textContent = STYLE;
      (document.head || document.documentElement).appendChild(st);
    } catch (e) { /* ignore */ }
  }

  function ensureModal() {
    if (document.getElementById('byokOverlay')) return;
    ensureStyle();

    var wrap = document.createElement('div');
    wrap.id = 'byokOverlay';
    wrap.setAttribute('aria-hidden', 'true');
    wrap.innerHTML =
      '<div class="byok-modal" role="dialog" aria-modal="true" aria-labelledby="byokTitle">' +
        '<div class="byok-head">' +
          '<div style="min-width:0">' +
            '<h3 id="byokTitle">🔑 내 AI 키 연결</h3>' +
            '<p>내 키를 쓰면 사이트 기본 무료 AI 대신 내 계정 한도로 처리합니다. AI 위험성평가 (JSA 등)와 HSE AI 어시스턴트에 함께 적용됩니다.</p>' +
          '</div>' +
          '<button type="button" class="byok-x" data-byok-close aria-label="닫기">×</button>' +
        '</div>' +
        '<div class="byok-body">' +
          '<details class="byok-guide" id="byokGuide" open>' +
            '<summary><span aria-hidden="true">📖</span> 처음이세요? 개인 무료 API 키 발급·등록 설명서 <b>(3단계)</b></summary>' +
            '<div class="byok-guide-in">' +
              '<p class="byok-why"><b>왜 등록하나요?</b> 사이트 기본 AI는 공용 무료 한도를 여러 사람이 함께 쓰기 때문에, 사람이 몰리면 느려지거나 잠시 제한될 수 있습니다. 내 무료 키를 넣으면 <b>내 한도·내 속도</b>로 답하고, 키는 <b>이 계정 전용으로 이 브라우저에만</b>(비로그인 시에는 이 탭에만) 저장됩니다(서버 DB 저장 없음).</p>' +
              '<ol class="byok-steps">' +
                '<li><b>1단계 · 무료 키 발급</b><span>아래 「발급처별 안내」에서 하나를 고르고 순서대로 클릭합니다. Google 계정이 있다면 <b>Google Gemini</b>가 가장 쉽습니다.</span></li>' +
                '<li><b>2단계 · 키 복사</b><span><code>AIza…</code> <code>gsk_…</code> <code>sk-or-…</code> 처럼 생긴 문자열 <b>전체</b>를 복사합니다(빈칸·줄바꿈 없이).</span></li>' +
                '<li><b>3단계 · 붙여넣고 저장</b><span>아래 「공급자 선택」에서 같은 서비스를 고르고 「API 키」칸에 붙여넣은 뒤 <b>저장</b>. 저장되면 상단 배지가 <b>내 API 사용 중</b>으로 바뀍니다.</span></li>' +
              '</ol>' +
              '<p class="byok-guide-t">발급처별 안내 — 등록 가능한 4종</p>' +
              '<div class="byok-issues" id="byokIssues"></div>' +
              '<p class="byok-guide-note">발급처 페이지·무료 한도는 각 서비스 정책에 따라 바뀔 수 있습니다. 이미 다른 곳에서 쓰는 키가 있다면 발급받지 않고 그 키를 그대로 넣어도 됩니다.</p>' +
            '</div>' +
          '</details>' +
          '<div class="byok-note">API 키는 서버 DB에 저장되지 않습니다. 로그인한 계정 전용으로 이 브라우저(localStorage)에만 보관되고, 로그아웃·계정 전환 시 화면과 메모리에서 즉시 지워집니다. 비로그인 상태에서는 이 탭(sessionStorage)에만 보관되며 탭을 닫으면 삭제됩니다. 요청 시 HTTPS로 일회성 전달되며 서버 로그에 남기지 않습니다.</div>' +
          '<label class="byok-lbl">AI 경로 선택</label>' +
          '<div id="byokRouteGrid" role="radiogroup" aria-label="AI 경로 선택"></div>' +
          '<div class="byok-hint" id="byokRouteHint"></div>' +
          '<label class="byok-lbl">공급자 선택</label>' +
          '<div class="byok-grid" id="byokProvGrid"></div>' +
          '<label class="byok-lbl" for="byokKeyInput">API 키</label>' +
          '<div class="byok-keyrow">' +
            '<input id="byokKeyInput" type="text" name="hse-byok-api-key" class="byok-key-mask" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" inputmode="text" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-protonpass-ignore="true" data-form-type="other" aria-autocomplete="none" placeholder="" aria-describedby="byokKeyHint">' +
            '<button type="button" class="byok-eye" id="byokEye" aria-label="키 보기 전환">보기</button>' +
          '</div>' +
          '<div class="byok-subline" id="byokSubline"></div>' +
          '<div class="byok-hint" id="byokKeyHint"></div>' +
          '<label class="byok-chk"><input type="checkbox" id="byokFallback">' +
            '<span>내 키 실패/한도 초과 시 <b>사이트 기본 AI로 자동 전환</b> <span style="color:#B45309">(기본: 꺼짐)</span><br><span style="color:#64748B;font-size:10.5px">끄면 내 키가 실패할 때 사이트 무료 키로 넘어가지 않고, 키 오류를 그대로 알려 줍니다.</span></span>' +
          '</label>' +
          '<div class="byok-foot">' +
            '<button type="button" class="byok-btn save" id="byokSave">저장</button>' +
            '<button type="button" class="byok-btn del" id="byokDelete">키 삭제(기본 AI로 복귀)</button>' +
          '</div>' +
          '<div class="byok-msg" id="byokMsg"></div>' +
          '<p class="byok-foot-note">키는 현재 계정 전용으로 이 브라우저에만 남습니다. 로그아웃하면 화면에서 즉시 사라지고, 브라우저 방문 기록·사이트 데이터를 지우면 함께 삭제됩니다. 공용 PC에서는 쓰지 마세요.</p>' +
        '</div>' +
      '</div>';
    document.body.appendChild(wrap);
    bindModal();
    paintIssues();
  }

  function paintIssues() {
    var box = document.getElementById('byokIssues');
    if (!box) return;
    box.innerHTML = PROVIDERS.map(function (p, i) {
      var rec = p.id === 'gemini';
      return '<details class="byok-issue' + (rec ? ' rec' : '') + '">' +
        '<summary><span class="n">' + (i + 1) + '</span><b>' + esc(p.name) + '</b>' +
        (rec ? '<i class="tag">가장 추천</i>' : '') +
        '<span class="s">' + esc(p.sub) + '</span></summary>' +
        '<div class="in">' +
          '<p><b>무료 여부</b> ' + esc(p.free) + '</p>' +
          '<p><b>추천 용도</b> ' + esc(p.use) + '</p>' +
          '<ol>' + p.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
          '<div class="acts"><a class="byok-link" href="' + p.url + '" target="_blank" rel="noopener noreferrer">' + esc(p.name) + ' 키 발급 페이지 열기 ↗</a>' +
          '<button type="button" class="byok-pick" data-byok-prov="' + p.id + '">이 서비스 선택</button></div>' +
        '</div></details>';
    }).join('');
  }

  function paintProvider() {
    var grid = document.getElementById('byokProvGrid');
    if (!grid) return;
    grid.innerHTML = PROVIDERS.map(function (p) {
      return '<button type="button" class="byok-prov' + (p.id === selected ? ' on' : '') + '" data-byok-prov="' + p.id + '" aria-pressed="' + (p.id === selected ? 'true' : 'false') + '">' +
        '<b>' + esc(p.name) + '</b><span>' + esc(p.sub) + '</span></button>';
    }).join('');
    var p = providerOf(selected);
    var input = document.getElementById('byokKeyInput');
    if (input) {
      input.placeholder = p.ph;
      /* 저장된 키가 이미 있으면 입력칸은 비워 두고 안내만 한다(키 값을 DOM에 다시 쓰지 않는다) */
      var s = read();
      input.placeholder = s ? '새 키를 넣으면 교체됩니다' : p.ph;
    }
    var hint = document.getElementById('byokKeyHint');
    if (hint) hint.textContent = p.hint;
    var sub = document.getElementById('byokSubline');
    if (sub) {
      var saved = read();
      sub.innerHTML = '<a class="byok-link" href="' + p.url + '" target="_blank" rel="noopener noreferrer">' + esc(p.name) + ' 키 발급 페이지 열기 ↗</a>' +
        (saved && saved.provider === selected
          ? '<span>· ' + (currentOwner() ? '이 계정에 저장된 ' : '이 탭에 저장된 ') + esc(p.short) + ' 키가 있습니다</span>'
          : '');
    }
    /* 방금 저장해도 삭제 버튼이 바로 쓸 수 있게 상태를 맞춘다 */
    var del = document.getElementById('byokDelete');
    if (del) del.disabled = !read();
  }

  function msg(text, kind) {
    var el = document.getElementById('byokMsg');
    if (!el) return;
    if (!text) { el.className = 'byok-msg'; el.textContent = ''; return; }
    el.className = 'byok-msg ' + (kind || 'err');
    el.textContent = text;
  }

  function paintRouteGrid() {
    var grid = document.getElementById('byokRouteGrid');
    if (!grid) return;
    var st = state();
    grid.innerHTML = routeButtonsHtml('modal');
    var hint = document.getElementById('byokRouteHint');
    if (hint) hint.textContent = '현재 선택: ' + (st.routeLabel || '확인 중') + ' · ' + BYOS.note;
  }

  function bindModal() {
    var wrap = document.getElementById('byokOverlay');
    wrap.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t === wrap) { close(); return; }
      while (t && t !== wrap) {
        if (t.hasAttribute && t.hasAttribute('data-byok-close')) { close(); return; }
        if (t.hasAttribute && t.hasAttribute('data-byok-route')) { ev.preventDefault(); chooseRoute(t.getAttribute('data-byok-route')); return; }
        if (t.hasAttribute && t.hasAttribute('data-byok-prov')) {
          selected = t.getAttribute('data-byok-prov');
          paintProvider();
          msg('');
          return;
        }
        t = t.parentNode;
      }
    });
    document.getElementById('byokEye').addEventListener('click', function () {
      var i = document.getElementById('byokKeyInput');
      if (!i) return;
      var show = !isKeyShown(i);
      setKeyMask(i, show);
      this.textContent = show ? '가리기' : '보기';
      this.setAttribute('aria-label', show ? '키 가리기' : '키 보기');
    });
    document.getElementById('byokSave').addEventListener('click', function () {
      var input = document.getElementById('byokKeyInput');
      var raw = String((input && input.value) || '').trim();
      if (!raw) { msg('API 키를 입력해 주세요. 발급 페이지에서 복사해 붙여 넣으면 됩니다.'); if (input) input.focus(); return; }
      if (raw.length < 8) { msg('API 키가 너무 짧습니다. 발급 페이지에서 전체 키를 복사해 주세요.'); return; }
      if (/\s/.test(raw)) { msg('키에 공백이 들어갔습니다. 복사한 키를 그대로 붙여 넣어 주세요.'); return; }
      var ok = write({ provider: selected, apiKey: raw, fallbackToServer: document.getElementById('byokFallback').checked });
      if (!ok) { msg('브라우저 저장소를 쓸 수 없습니다(시크릿 모드 등). 일반 창에서 다시 시도해 주세요.'); return; }
      /* 키를 저장하는 명시적 동작 — AI 경로도 개인 API 키(BYOK)로 선택한다 */
      writeRoute('byok');
      if (input) input.value = '';
      paintProvider();
      paintRouteGrid();
      renderAll();
      var p = providerOf(selected);
      msg('저장했습니다. ' + (currentOwner() ? '이 계정' : '이 탭') + ' AI 경로가 「개인 API 키(BYOK · 내 ' + p.short + ' 키)」로 선택되었습니다.', 'ok');
      toast('🔑 내 ' + p.short + ' 키를 연결하고 개인 API 키(BYOK) 경로를 선택했습니다.', 'ok');
      setTimeout(function () { close(); }, 900);
    });
    document.getElementById('byokDelete').addEventListener('click', function () {
      var s = read();
      if (!s) { msg('저장된 키가 없습니다.', 'ok'); return; }
      var ask = window.confirm('저장된 API 키를 이 브라우저에서 삭제하고 사이트 기본 AI로 돌아갈까요?');
      if (!ask) return;
      remove();
      writeRoute('free');
      paintProvider();
      paintRouteGrid();
      renderAll();
      msg('키를 삭제했습니다. 이제 사이트 기본 무료 AI로 동작합니다.', 'ok');
      toast('키를 삭제했습니다. 사이트 기본 무료 AI로 돌아갑니다.', 'ok');
      setTimeout(function () { close(); }, 800);
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && wrap.classList.contains('on')) close();
    });
  }

  function open() {
    ensureModal();
    var s = read();
    selected = s ? s.provider : 'gemini';
    document.getElementById('byokFallback').checked = s ? s.fallbackToServer === true : false;
    var input = document.getElementById('byokKeyInput');
    if (input) { input.value = ''; setKeyMask(input, false); }
    var eye = document.getElementById('byokEye');
    if (eye) { eye.textContent = '보기'; eye.setAttribute('aria-label', '키 보기 전환'); }
    var del = document.getElementById('byokDelete');
    if (del) del.disabled = !s;
    msg('');
    paintProvider();
    paintRouteGrid();
    /* 처음 쓰는 사람에게는 설명서를 펼쳐 둔다(이미 키가 있으면 접어 둔다) */
    var gd = document.getElementById('byokGuide');
    if (gd) gd.open = !s;
    var wrap = document.getElementById('byokOverlay');
    wrap.classList.add('on');
    wrap.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    setTimeout(function () { if (input && window.innerWidth > 640) input.focus(); }, 120);
  }

  /* AI 패널의 「무료 API 키 등록 · 방법 보기」 → 설명서를 펼친 상태로 열기 */
  function openGuide() {
    ensureModal();
    open();
    var gd = document.getElementById('byokGuide');
    if (gd) {
      gd.open = true;
      /* 넓은 화면은 설명서 위치로, 폰은 머리말(제목·닫기)이 보이게 맨 위로 */
      setTimeout(function () {
        try {
          if (window.innerWidth > 640) gd.scrollIntoView({ behavior: 'smooth', block: 'start' });
          else document.getElementById('byokOverlay').scrollTop = 0;
        } catch (e) {}
      }, 160);
    }
  }

  function close() {
    var wrap = document.getElementById('byokOverlay');
    if (!wrap) return;
    var input = document.getElementById('byokKeyInput');
    if (input) { input.value = ''; setKeyMask(input, false); if (input.blur) { try { input.blur(); } catch (e) {} } }   /* 닫을 때 키를 화면에 남기지 않는다 */
    wrap.classList.remove('on');
    wrap.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }

  /* ---------------------------------------------- 계정 전환·로그아웃 처리 (Issue #34)
     · 누른 즉시 화면의 키 입력칸·메시지·모달을 비우고 잠금을 건다(메모리에 키를 남기지 않는다).
     · auth.js 가 계정 변경을 확인해 알려 오면 새 소유자로 즉시 바꾸고 잠금을 푼다. */
  function clearEphemeralUI() {
    try {
      var input = document.getElementById('byokKeyInput');
      if (input) { input.value = ''; setKeyMask(input, false); if (input.blur) { try { input.blur(); } catch (e) {} } }
      var eye = document.getElementById('byokEye'); if (eye) { eye.textContent = '보기'; eye.setAttribute('aria-label', '키 보기 전환'); }
      var fb = document.getElementById('byokFallback'); if (fb) fb.checked = false;
      var del = document.getElementById('byokDelete'); if (del) del.disabled = true;
      var msgEl = document.getElementById('byokMsg'); if (msgEl) { msgEl.className = 'byok-msg'; msgEl.textContent = ''; }
      var sub = document.getElementById('byokSubline'); if (sub) sub.innerHTML = '';
      var grid = document.getElementById('byokProvGrid'); if (grid) grid.innerHTML = '';
      var hint = document.getElementById('byokKeyHint'); if (hint) hint.textContent = '';
      var rg = document.getElementById('byokRouteGrid'); if (rg) rg.innerHTML = '';
      var rh = document.getElementById('byokRouteHint'); if (rh) rh.textContent = '';
      selected = 'gemini';
      var wrap = document.getElementById('byokOverlay');
      if (wrap) { wrap.classList.remove('on'); wrap.setAttribute('aria-hidden', 'true'); }
      if (document.body) document.body.style.overflow = '';
    } catch (e) { /* DOM 준비 전 */ }
  }
  function refreshModalForOwner() {
    try {
      if (!document.getElementById('byokOverlay')) return;
      var s = read();
      selected = s ? s.provider : 'gemini';
      paintProvider();
      paintRouteGrid();
      var del = document.getElementById('byokDelete'); if (del) del.disabled = !s;
    } catch (e) { /* ignore */ }
  }
  /* storage 이벤트의 새 값에서 전환 기대 대상을 읽는다.
     · auth 토큰이 null 로 지워짐 → 명시적 게스트 기대
     · auth 토큰 JSON 에 user.id 가 있으면 → 그 계정 기대
     · 판독할 수 없으면 → 기대 없음(이전 소유자와 다른 확정 상태만 해제) */
  function storageExpectation(ev) {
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
  function resetAccountView(reason, prevUid, opt) {
    /* 잠금 시작 — fromUid 는 첫 전환 값 보존(중복 이벤트로 덮지 않음) */
    opt = opt || {};
    var r = String(reason || 'reset');
    var wasKnown = ownerState.known === true;
    var cur = wasKnown ? ownerState.uid : '';
    var from = (prevUid != null && String(prevUid) !== '') ? String(prevUid) : cur;
    beginTransition(r, { fromUid: from, fromKnown: wasKnown || (prevUid != null && String(prevUid) !== ''), toUid: opt.toUid, toGuest: opt.toGuest });
    ownerState.known = false;                            /* 새 소유자 확인 전까지 미확정 */
    clearEphemeralUI();
    renderAll();
  }
  /* 계정 변경 통지 — 인증 세션이 목표 UID와 일치하고 세대가 그대로일 때만 잠금을 푼다.
     expectedSeq 를 주면(지연 재동기화) 그 세대가 아직 현재일 때만 처리한다. */
  function onAccountChange(reason, detail, expectedSeq) {
    detail = detail || {};
    if (expectedSeq != null && gate.active && gate.seq !== expectedSeq) return false;   /* 낡은 세대 — 무시 */
    var r = String(reason || 'account-change');
    var prev = (detail.previousUserId != null && String(detail.previousUserId) !== '') ? String(detail.previousUserId) : '';
    var hasUser = Object.prototype.hasOwnProperty.call(detail, 'userId');
    var target = (detail.userId != null && String(detail.userId) !== '') ? String(detail.userId) : '';
    resetAccountView(r, prev);
    if (r === 'login' || r === 'switch') {
      if (hasUser && target) { gate.toUid = target; gate.toGuest = false; }   /* 기대 UID — 이 값과 일치하는 세션만 */
      else if (hasUser && !target) { gate.toUid = ''; gate.toGuest = false; } /* 기대 UID 없는 login/switch → fail-closed */
    } else if (r === 'logout') {
      gate.toUid = ''; gate.toGuest = false;
    }
    var seq = gate.seq;
    confirmTransition(seq);                              /* 세대·목표 UID·확정 세션 동시 일치 시에만 해제 */
    refreshModalForOwner();
    renderAll();
    return !gate.active;
  }
  /* auth 세션만 바뀌고 이벤트가 없을 때(다른 탭·초기 확인) — 확정 검증을 거쳐 맞춘다. */
  function syncOwnerFromAuth() {
    if (gate.active) return confirmTransition(gate.seq);
    var a = authProbe();
    if (!a.available) return false;                      /* HSEAuth 부재 — 인증 미확인(fail-closed) */
    if (a.error || !a.ready) return false;               /* 인증 준비 중·오류 → 확정하지 않는다 */
    if (!ownerState.known) {
      ownerState.uid = a.uid;
      ownerState.known = true;
      ownerState.epoch = (ownerState.epoch || 0) + 1;
      refreshModalForOwner(); renderAll();
      return true;
    }
    if (ownerState.uid === a.uid) return true;
    /* 확인된 소유자와 인증 세션이 어긋남 — 새 전환으로 잡고 확정 세션으로만 해제한다. */
    var prev = ownerState.uid;
    var r = a.uid ? (prev ? 'switch' : 'login') : 'logout';
    resetAccountView(r, prev);
    if (r === 'login' || r === 'switch') gate.toUid = a.uid;
    confirmTransition(gate.seq);
    refreshModalForOwner(); renderAll();
    return !gate.active;
  }
  /* 공개 refreshSession — 전환 잠금 중에는 닫힌 목표 UID·세대가 맞을 때만 해제한다. */
  function refreshSession() {
    if (gate.active) {
      confirmTransition(gate.seq);
      refreshModalForOwner();
      renderAll();
      return state();
    }
    syncOwnerFromAuth();
    return state();
  }
  function bindAccountEvents() {
    if (window.__byokAccountBound) return;
    window.__byokAccountBound = true;
    document.addEventListener('hse:account-reset', function (e) {
      var d = (e && e.detail) || {};
      resetAccountView(d.reason || 'reset', d.previousUserId);
    });
    document.addEventListener('hse:account-changed', function (e) {
      var d = (e && e.detail) || {};
      onAccountChange(d.reason || 'account-change', d);
    });
    if (typeof window.addEventListener !== 'function') return;   /* 최소 모의 환경 대비 */
    window.addEventListener('storage', function (ev) {
      var k = (ev && ev.key) || '';
      if (k === STORE_KEY_LEGACY) return;                /* 구 공용 키 변경은 무시(보존) */
      if (k === '' || k.indexOf('sb-') === 0 || /-auth-token/.test(k)) {
        /* Issue #34 FIX03 — storage 전환도 세대·기대 UID 검증: 새 값의 기대 대상(없으면 이전 소유자와 다른 확정 상태)만 해제 */
        resetAccountView('storage', null, storageExpectation(ev));
        var seq = gate.seq;                               /* 이 재동기화의 세대 — 그 사이 새 전환은 무효화 */
        if (authResyncTimer) clearTimeout(authResyncTimer);
        authResyncTimer = setTimeout(function () {
          authResyncTimer = null;
          if (!gate.active || gate.seq !== seq) return;
          onAccountChange('storage', {}, seq);
        }, 30);
      } else if (k.indexOf(STORE_PREFIX) === 0) {
        /* 다른 탭에서 같은 계정 키를 바꿈 — 현재 소유자 키만 다시 읽어 표시 */
        if (!gate.active) { refreshModalForOwner(); renderAll(); }
      }
    });
  }

  /* 초기 마운트(페이지에 id 로 자리가 있으면 자동 연결) */
  function autoMount() {
    var bar = document.getElementById('hseByokBar');
    if (bar) mount(bar, { variant: 'bar' });
    var chip = document.getElementById('hseByokChip');
    if (chip) mount(chip, { variant: 'chip' });
    var badge = document.getElementById('hseByokBadge');
    if (badge) mount(badge, { variant: 'badge' });
  }
  bindAccountEvents();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoMount);
  } else {
    autoMount();
  }

  window.HSEBYOK = {
    mount: mount,
    open: open,
    openGuide: openGuide,
    close: close,
    payload: payload,
    state: state,
    route: function () { return state().route; },
    routes: routes,
    selectRoute: selectRoute,
    onChange: onChange,
    providers: PROVIDERS,
    toast: toast,
    /* Issue #34 계정 격리 — auth.js 계정 이벤트 계약 */
    refreshSession: refreshSession,
    resetAccountView: resetAccountView,
    onAccountChange: onAccountChange,
    blocked: blocked,
    analysisAllowed: analysisAllowed
  };
})();
