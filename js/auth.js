/* ============================================================
   HSE Insight Hub — 공통 인증 (3단계 1단계)
   ------------------------------------------------------------
   왜 이 파일이 생겼나
     · 예전에는 로그인 UI(모달)와 흐름이 board.js(게시판) 안에만 있었다.
       그래서 edu·risk·jsa 에서 [로그인]을 누르면 게시판(index.html#board)으로
       보내 버렸고, 로그인을 마쳐도 보던 화면으로 돌아오지 못했다.
     · 이제 로그인 모달·세션·회원 등급·계정 메뉴를 이 모듈이 한 번만 만들고,
       모든 페이지(index · edu · risk · jsa)가 같은 것을 쓴다.

   지키는 것
     · 로그인·회원가입·카카오·매직링크·로그아웃은 여기서만 한다.
     · 로그인 후에는 board 로 튕기지 않는다 — 지금 보던 페이지·탭 그대로.
       (카카오/매직링크처럼 페이지를 떠났다 돌아오는 경우에는
        떠나기 전 주소를 저장했다가 그 주소로 되돌린다.)
     · board.js 는 게시판 기능(글·댓글·권한)만 남고, 인증은 이 모듈에 위임한다.
     · Supabase 클라이언트는 페이지당 하나만 만든다(여러 개가 토큰을 동시에
       갱신하면 세션이 꼬인다). board.js 도 이 클라이언트를 함께 쓴다.

   공개 API (window.HSEAuth)
     open(mode) close() toggle() setTab(t) submit() magic() kakao() logout()
     onBadgeClick() session() role() roleReady() sessionReady() roleText(r)
     client() takeReturnUrl() resumeReturn() refresh() isOpen()
   ============================================================ */
(function () {
  'use strict';

  var SUPABASE_URL = 'https://brvimcswnwizbmipukpe.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe';
  var KAKAO_PROVIDER = 'custom:kakao';
  var RETURN_KEY = 'hsehub.returnUrl.v1';

  var ROLE = {
    super_admin: { label: '최고관리자', short: '관리자', state: 'super', order: 5 },
    admin: { label: '운영관리자', short: '관리자', state: 'admin', order: 4 },
    member: { label: '정회원', short: '정회원', state: 'member', order: 3 },
    pending: { label: '승인대기', short: '승인대기', state: 'pending', order: 2 },
    suspended: { label: '이용정지', short: '이용정지', state: 'blocked', order: 1 }
  };

  var state = {
    sb: null, session: null, sessionReady: false,
    /* roleConfirmed — 서버가 확인해 준 역할(confirmed role)만 state.role 에 담는다.
       세션이 확인됐어도(authenticated) 역할 조회가 실패했거나 알 수 없는 값이면 role=null · roleConfirmed=false 로
       두고 권한·역할에 의존하는 UI(관리자·작업공간·등급 배지·권한 CTA)를 fail-closed 한다. member 로 폴백하지 않는다. */
    role: null, roleReady: true, roleUser: null, roleSeq: 0, roleConfirmed: false, roleError: false,
    busy: false, open: false, mode: 'login', resumed: false,
    /* Issue #34 계정 격리(FIX05 공통 계약) — 로그아웃 의도(이전 계정) 보존. 로그아웃 실패·지연 뒤 늦게 확인된
       같은 이전 계정 세션 응답이 화면을 되돌리지 않게 한다(fail-closed). */
    logoutPending: false, logoutFromUid: null, authMutation: 0, authReadSeq: 0, logoutSeq: 0, pendingAuthEvent: 0,
    /* HSE-INITIAL-STATE-UX-01 — 중립 초기 확인 셸.
       authError: 세션 확인 자체가 실패(오류·클라이언트 부재·malformed)한 상태(error).
       consentRequired: 로그인은 확인됐지만 약관·동의 확인이 남은 상태(consent — 현재 스키마에는 미구현, 계약만 둔다).
       lastPhase: 마지막으로 화면에 알린 상태 — 바뀔 때만 hse:auth-state 이벤트를 보낸다. */
    authError: false, consentRequired: false, lastPhase: ''
  };

  function $(id) { return document.getElementById(id); }
  function qa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function dispatch(name, detail) {
    try { document.dispatchEvent(new CustomEvent(name, { detail: detail || {} })); } catch (e) {}
  }
  function toast(msg, type) {
    var box = $('toastContainer');
    if (!box) {
      box = document.createElement('div');
      box.id = 'toastContainer';
      box.style.cssText = 'position:fixed;left:16px;right:16px;bottom:calc(18px + env(safe-area-inset-bottom,0px));z-index:120;display:flex;flex-direction:column;gap:8px;pointer-events:none';
      document.body.appendChild(box);
    }
    var el = document.createElement('div');
    var tone = type === 'warn' ? '#B45309' : type === 'error' ? '#B91C1C' : type === 'ok' ? '#15803D' : '#0F172A';
    el.style.cssText = 'background:' + tone + ';color:#fff;font-size:12.5px;font-weight:600;padding:10px 14px;border-radius:12px;box-shadow:0 10px 24px -12px rgba(15,23,42,.6);max-width:420px;margin:0 auto;line-height:1.5;white-space:pre-line';
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(function () { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; }, 3400);
    setTimeout(function () { el.remove(); }, 3800);
  }

  /* ---------------- Supabase 클라이언트 (페이지당 하나) ---------------- */
  function makeClient() {
    if (!window.supabase || !window.supabase.createClient) return null;
    try {
      return window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: 'implicit'
        }
      });
    } catch (e) { return null; }
  }
  function client() {
    if (state.sb) return state.sb;
    state.sb = makeClient();
    return state.sb;
  }
  function whenLib() {
    if (state.sb || (window.supabase && window.supabase.createClient)) return Promise.resolve(true);
    if (window.HSELibs && typeof window.HSELibs.load === 'function') return window.HSELibs.load('supabase');
    return Promise.resolve(false);
  }

  /* ---------------- 세션·등급 ---------------- */
  function userName(u) {
    if (!u) return '';
    var m = u.user_metadata || {};
    var raw = m.name || m.full_name || m.nickname || m.preferred_username || m.user_name || m.username || '';
    var name = String(raw).trim();
    if (!name || name.indexOf('@') !== -1) return '';
    return name;
  }
  function isKakao(u) {
    try { return /kakao/i.test((u && u.app_metadata && u.app_metadata.provider) || ''); } catch (e) { return false; }
  }
  function displayName(u) { return userName(u) || (isKakao(u) ? '카카오 사용자' : '회원'); }
  function roleText(r) { return (ROLE[r] && ROLE[r].label) || (r ? '회원' : ''); }
  function roleState(r) { return (ROLE[r] && ROLE[r].state) || 'member'; }

  /* Issue #34 계정 격리 — 로그아웃·계정 전환을 페이지 모듈(JSA·EDU·RISK·HSEBYOK)에 즉시 알린다.
     · hse:account-reset + resetAccountView(reason, prevUid): 화면·메모리만 동기적으로 비운다
       (로그아웃을 누른 순간 — 각 모듈은 전환 잠금을 건다).
     · hse:account-changed + notifyAccountChange(reason, prevUid, uid): 계정 주체가 바뀌었을 때 — detail 에
       이전/새 계정 ID 를 함께 싣고 네 모듈 onAccountChange(reason, detail) 를 호출한다.
     FIX05 4모듈 공통 인증 상태 계약: 이벤트와 훅 모두 같은 shape(reason·previousUserId·userId)로 전달한다. */
  function emitAccountEvent(name, detail) {
    try { document.dispatchEvent(new CustomEvent(name, { detail: detail || {} })); } catch (e) { /* ignore */ }
  }
  function callModuleHook(mod, fn, args) {
    try {
      var api = window[mod];
      if (api && typeof api[fn] === 'function') api[fn].apply(api, args || []);
    } catch (e) { /* ignore */ }
  }
  function resetAccountView(reason, prevUid) {
    var r = reason || 'reset';
    var prev = prevUid || '';
    emitAccountEvent('hse:account-reset', { reason: reason || '', previousUserId: prevUid || null });
    callModuleHook('JSA', 'resetAccountView', [r, prev]);
    callModuleHook('EDU', 'resetAccountView', [r, prev]);
    callModuleHook('RISK', 'resetAccountView', [r, prev]);
    callModuleHook('HSEBYOK', 'resetAccountView', [r, prev]);
  }
  function notifyAccountChange(reason, prevUid, uid) {
    var detail = { reason: reason || '', previousUserId: prevUid || null, userId: uid || null };
    emitAccountEvent('hse:account-changed', detail);
    callModuleHook('JSA', 'onAccountChange', [reason || 'account-change', detail]);
    callModuleHook('EDU', 'onAccountChange', [reason || 'account-change', detail]);
    callModuleHook('RISK', 'onAccountChange', [reason || 'account-change', detail]);
    callModuleHook('HSEBYOK', 'onAccountChange', [reason || 'account-change', detail]);
  }
  /* FIX05 — user.id 가 있는 세션 객체만 회원 세션으로 인정한다. user.id 누락 등 malformed 는 null(무효)로 정규화한다. */
  function normalizeSession(session) {
    if (!session || typeof session !== 'object' || Array.isArray(session)) return null;
    var u = session.user;
    if (!u || typeof u !== 'object' || Array.isArray(u)) return null;
    if (typeof u.id !== 'string' || !u.id.trim()) return null;
    return session;
  }
  /* Only an explicit null from a successful auth result confirms guest. */
  function readSessionResult(r) {
    if (!r || typeof r !== 'object' || r.error || !r.data || typeof r.data !== 'object' ||
        Array.isArray(r.data) || !Object.prototype.hasOwnProperty.call(r.data, 'session')) return undefined;
    var value = r.data.session;
    return value === null || normalizeSession(value) ? value : undefined;
  }
  function failAuthSession() {
    state.authMutation++;
    var prior = state.session && state.session.user ? state.session.user.id : null;
    state.sessionReady = false;
    state.authError = true;
    state.session = null;
    state.role = null;
    state.roleUser = null;
    state.roleReady = false;
    state.roleConfirmed = false;
    state.roleError = false;
    state.roleSeq++;
    resetAccountView('session-error', prior);
    paintBadge();
    paintAdmin();
    return Promise.resolve(null);
  }
  /* source: 'login' = 명시적 로그인(SIGNED_IN·PKCE 교환·로컬 검증), 'logout' = SIGNED_OUT,
     'sync' = getSession·refresh 같은 세션 동기 확인 */
  function applySession(session, source) {
    source = source || 'sync';
    if (session !== null && !normalizeSession(session)) return failAuthSession();
    state.authError = false;
    state.authMutation++;
    session = normalizeSession(session);
    var prevUid = (state.session && state.session.user && state.session.user.id) ? String(state.session.user.id) : null;
    var nextUid = (session && session.user && session.user.id) ? String(session.user.id) : null;
    /* 로그아웃 실패·지연 뒤 늦게 도착한 같은 이전 계정의 동기 세션 응답은 되돌리지 않는다(fail-closed).
       명시적 로그인 의도(login)나 다른 계정 세션이 확인되기 전에는 이전 계정을 복원하지 않는다. */
    if (source === 'sync' && state.logoutPending && nextUid && state.logoutFromUid && nextUid === state.logoutFromUid) {
      paintBadge();
      return Promise.resolve(null);
    }
    if (nextUid && state.logoutPending && (source === 'login' || nextUid !== state.logoutFromUid)) state.logoutSeq++;
    if (source === 'login') { state.logoutPending = false; state.logoutFromUid = null; }
    if (!nextUid) { state.logoutPending = false; state.logoutFromUid = null; }
    if (state.logoutPending && nextUid && state.logoutFromUid && nextUid !== state.logoutFromUid) {
      state.logoutPending = false; state.logoutFromUid = null;
    }
    state.session = session || null;
    state.sessionReady = true;
    var u = session && session.user;
    var uid = (u && u.id) || null;
    if (prevUid !== uid) notifyAccountChange(uid ? (prevUid ? 'switch' : 'login') : 'logout', prevUid, uid);
    if (!uid) {
      state.roleSeq++;
      state.role = null; state.roleReady = true; state.roleUser = null; state.roleConfirmed = false; state.roleError = false;
      paintBadge();
      dispatch('hse:role', { role: null, ready: true, confirmed: false, error: false });
      return Promise.resolve(null);
    }
    if (state.roleUser !== uid) { state.role = null; state.roleReady = false; state.roleConfirmed = false; state.roleError = false; }
    state.roleUser = uid;
    paintBadge();
    return loadRole(uid);
  }

  var KNOWN_ROLES = ['super_admin', 'admin', 'member', 'pending', 'suspended'];
  function validRole(r) { return (typeof r === 'string' && KNOWN_ROLES.indexOf(r) > -1) ? r : null; }

  function loadRole(uid) {
    var c = client();
    if (!c) { finishRole(++state.roleSeq, uid, null); return Promise.resolve(null); }
    var seq = ++state.roleSeq;
    var u = state.session && state.session.user;
    var data = { p_display_name: userName(u) };
    /* 같은 계정을 다시 확인하는 경우가 아니면 이전 역할을 즉시 지운다(이전 계정·이전 등급 표시 금지). */
    var sameConfirmed = state.roleConfirmed && state.roleUser === uid && !!state.role;
    if (!sameConfirmed) { state.role = null; state.roleConfirmed = false; }
    state.roleError = false;
    state.roleReady = false;
    if (!sameConfirmed) { paintBadge(); paintAdmin(); }
    function rpcRole(name) {
      var p;
      try { p = c.rpc(name, name === 'sync_my_member_profile' ? data : undefined); }
      catch (e) { return Promise.resolve(null); }
      return Promise.resolve(p).then(function (res) {
        if (seq !== state.roleSeq) return undefined;          /* 더 새로운 역할 조회가 시작됨 */
        if (!res || res.error) return null;
        if (name === 'sync_my_member_profile') return validRole(res.data && res.data.role);
        if (name === 'hse_my_role') return validRole(res.data);
        if (name === 'hse_is_admin') return res.data === true ? 'admin' : null;
        return null;
      }, function () { return null; });
    }
    /* 역할 조회 실패·unknown 을 member 로 폴백하지 않는다 — 확인된 역할(confirmed role)만 채택한다. */
    return rpcRole('sync_my_member_profile').then(function (r0) {
      if (seq !== state.roleSeq) return null;
      if (r0) return r0;
      return rpcRole('hse_my_role').then(function (r1) {
        if (seq !== state.roleSeq) return null;
        if (r1) return r1;
        return rpcRole('hse_is_admin');
      });
    }).then(function (role) {
      return finishRole(seq, uid, role || null);
    });
  }

  /* 역할 조회가 끝났다 — 확인된 역할이면 confirmed, 없으면 fail-closed(error·unknown). */
  function finishRole(seq, uid, role) {
    if (seq !== state.roleSeq) return null;
    if (!state.sessionReady || state.pendingAuthEvent || !state.session || !state.session.user || String(state.session.user.id) !== String(uid)) return null;
    state.role = role || null;
    state.roleConfirmed = !!role;
    state.roleError = !role;
    state.roleReady = true;
    state.roleUser = uid;
    paintBadge();
    paintAccountMenu();
    paintAdmin();
    announcePhase();
    dispatch('hse:role', { role: state.role, ready: true, confirmed: state.roleConfirmed, error: state.roleError });
    return state.role;
  }

  /* 역할 상태: none(세션 없음/확인 전) · pending(세션 확인 후 역할 조회 중) · confirmed(서버가 확인한 역할) · error(조회 실패·unknown) */
  function rolePhase() {
    if (!state.session || !state.sessionReady || state.pendingAuthEvent) return 'none';
    if (state.roleConfirmed && state.role) return 'confirmed';
    if (!state.roleReady) return 'pending';
    return 'error';
  }

  function isAdmin() { return state.roleConfirmed === true && (state.role === 'admin' || state.role === 'super_admin'); }
  function isMemberLike() { return state.roleConfirmed === true && ['member', 'admin', 'super_admin'].indexOf(state.role) > -1; }

  /* ---------------- HSE-INITIAL-STATE-UX-01 — 명시적 인증 상태 ----------------
     auth_pending : 세션·등급 확인 전(중립 확인 셸 — 로그인/게스트 액션을 확정하지 않는다)
     known guest  : getSession 이 명시적 null 을 반환해 비로그인으로 확정
     verified member : user.id 가 있는 세션 확인됨(등급은 별도로 roleReady)
     consent      : 로그인은 확인됐으나 약관·동의 확인이 남음(현재 스키마에는 미구현)
     error        : 세션 확인 실패 — 게스트로 단정하지 않고 다시 확인 경로를 제공한다 */
  function authPhase() {
    if (!state.sessionReady || state.pendingAuthEvent) return state.authError ? 'error' : 'auth_pending';
    if (!state.session) return 'guest';
    if (state.consentRequired) return 'consent';
    return 'member';
  }
  function announcePhase() {
    var ph = authPhase();
    if (ph === state.lastPhase) return;
    state.lastPhase = ph;
    var u = state.session && state.session.user;
    dispatch('hse:auth-state', { phase: ph, sessionReady: state.sessionReady, uid: (u && u.id) ? String(u.id) : null });
  }
  function retryAuth() {
    if (state.sessionReady && !state.pendingAuthEvent) {
      /* 세션은 확인됐지만 역할이 확인되지 않았으면(실패·unknown) 역할 조회를 다시 시도한다. */
      if (state.session && !state.roleConfirmed && state.roleReady) {
        var uid = String(state.session.user.id);
        state.roleError = false;
        paintBadge(); paintAdmin();
        return loadRole(uid);
      }
      paintBadge(); return Promise.resolve(state.session);
    }
    state.authError = false;
    paintBadge();
    var c = client();
    if (!c) { failAuthSession(); return Promise.resolve(null); }
    return readCurrentSession(c);
  }

  /* ---------------- 헤더 배지 + 계정 드롭다운 ---------------- */
  function badgeEls() { return qa('[data-hb-role-badge]'); }

  function paintBadge() {
    var phase = authPhase();
    badgeEls().forEach(function (el) {
      var u = state.session && state.session.user;
      var textEl = el.querySelector('[data-hb-role-text]');
      if (phase === 'auth_pending') {
        /* 확인 전 — 역할별(로그인/게스트) 문구·액션을 확정하지 않는 중립 셸 */
        el.setAttribute('data-state', 'checking');
        el.setAttribute('aria-expanded', 'false');
        el.setAttribute('aria-busy', 'true');
        el.setAttribute('aria-disabled', 'true');
        if (textEl) textEl.textContent = '확인 중';
        el.setAttribute('title', '로그인 상태를 확인하는 중입니다');
        el.setAttribute('aria-label', '로그인 상태 확인 중');
        return;
      }
      if (phase === 'error') {
        /* 확인 실패 — 게스트로 단정하지 않는다. 누르면 다시 확인한다. */
        el.setAttribute('data-state', 'error');
        el.setAttribute('aria-expanded', 'false');
        el.setAttribute('aria-busy', 'false');
        el.setAttribute('aria-disabled', 'false');
        if (textEl) textEl.textContent = '확인 실패 · 다시 시도';
        el.setAttribute('title', '로그인 상태를 확인하지 못했습니다 — 눌러서 다시 확인');
        el.setAttribute('aria-label', '로그인 상태 확인 실패 — 다시 시도');
        return;
      }
      if (phase === 'consent') {
        el.setAttribute('data-state', 'pending');
        el.setAttribute('aria-expanded', 'false');
        el.setAttribute('aria-busy', 'false');
        el.setAttribute('aria-disabled', 'false');
        if (textEl) textEl.textContent = '약관 동의 필요';
        el.setAttribute('title', displayName(u) + ' · 약관 동의를 확인해 주세요');
        el.setAttribute('aria-label', '내 계정 — ' + displayName(u) + ' 약관 동의 필요');
        return;
      }
      el.setAttribute('aria-busy', 'false');
      el.setAttribute('aria-disabled', 'false');
      if (!u) {
        el.setAttribute('data-state', 'guest');
        el.setAttribute('aria-expanded', 'false');
        if (textEl) textEl.textContent = '로그인';
        el.setAttribute('title', '로그인 · 회원 등급');
        el.setAttribute('aria-label', '로그인');
        return;
      }
      var rp = rolePhase();
      /* 확인된 역할일 때만 등급명·등급 상태를 표시한다. 세션만 확인되고 역할이 아직/실패면 fail-closed 표시. */
      var st = rp === 'confirmed' ? roleState(state.role) : (rp === 'pending' ? 'member' : 'error');
      el.setAttribute('data-state', st);
      if (textEl) {
        var nm = displayName(u);
        /* 배지는 짧은 등급명을 쓴다(정회원·관리자·승인대기). 전체 이름은 계정 메뉴·title 에 있다. */
        var rt = rp === 'confirmed' ? ((ROLE[state.role] && ROLE[state.role].short) || '회원')
          : (rp === 'pending' ? '등급 확인 중' : '등급 확인 필요');
        textEl.innerHTML = '<span class="uh-role-name">' + esc(nm) + '</span><span class="uh-role-sep" aria-hidden="true">·</span><span>' + esc(rt) + '</span>';
      }
      el.setAttribute('title', displayName(u) + ' · ' + (rp === 'confirmed' ? roleText(state.role) : (rp === 'pending' ? '등급 확인 중' : '등급 확인 실패 — 눌러서 다시 확인')));
      el.setAttribute('aria-label', '내 계정 — ' + displayName(u) + ' ' + (rp === 'confirmed' ? roleText(state.role) : (rp === 'pending' ? '등급 확인 중' : '등급 확인 필요')));
      el.setAttribute('aria-expanded', state.open ? 'true' : 'false');
    });
    if (phase !== 'member' && phase !== 'consent') { var m0 = $('uhAccountMenu'); if (m0) m0.hidden = true; }
    else paintAccountMenu();
    announcePhase();
  }

  function accountMenu() {
    var m = $('uhAccountMenu');
    if (m) return m;
    m = document.createElement('div');
    m.id = 'uhAccountMenu';
    m.className = 'uh-account-menu';
    m.setAttribute('role', 'menu');
    m.hidden = true;
    var host = document.querySelector('.uh-account') || badgeEls()[0];
    if (!host) return null;
    if (host !== document.body) host.appendChild(m); else document.body.appendChild(m);
    return m;
  }

  function paintAccountMenu() {
    var m = accountMenu();
    if (!m) return;
    var u = state.session && state.session.user;
    if (!u) { m.hidden = true; return; }
    var nm = displayName(u);
    var rp = rolePhase();
    var rt = rp === 'confirmed' ? (roleText(state.role) || '회원') : (rp === 'pending' ? '등급 확인 중' : '등급 확인 필요');
    var confirmed = rp === 'confirmed';
    m.innerHTML =
      '<div class="uh-am-head"><b>' + esc(nm) + '</b><small>' + esc(confirmed ? rt + '으로 로그인했습니다' : '회원 등급을 확인하지 못했습니다') + '</small></div>' +
      /* 역할에 의존하는 메뉴(작업공간·API 키·관리자)는 확인된 역할일 때만 보여 준다(fail-closed). */
      (confirmed ? '<button type="button" role="menuitem" data-ha="workspace">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M9 9.5v10"/></svg>내 작업공간</button>' : '') +
      (confirmed ? '<button type="button" role="menuitem" data-ha="byok">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="12" r="4"/><path d="M12 12h9M17.5 12v3M20 12v2.5"/></svg>API 키 설정</button>' : '') +
      '<button type="button" role="menuitem" data-ha="board">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12.5h5"/></svg>내 글·게시판</button>' +
      (confirmed && isAdmin() ? '<button type="button" role="menuitem" data-ha="admin">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v6c0 4.4-3 7.6-7 8-4-.4-7-3.6-7-8V6l7-3z"/><path d="M9.5 12l1.8 1.8L15 10"/></svg>관리자 모드</button>' : '') +
      (rp === 'error' ? '<button type="button" role="menuitem" data-ha="retry-role">회원 등급 다시 확인</button>' : '') +
      '<div class="uh-am-sep"></div>' +
      '<button type="button" role="menuitem" class="uh-am-out" data-ha="logout">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 4h3a1 1 0 011 1v14a1 1 0 01-1 1h-3"/><path d="M10 8l-4 4 4 4M6 12h9"/></svg>로그아웃</button>';
  }

  function paintAdmin() {
    qa('[data-hb-admin]').forEach(function (b) {
      if (b.hasAttribute('data-ha-admin-static')) return;
      b.hidden = !isAdmin();
    });
  }

  function toggleAccountMenu(force) {
    if (!state.session || !state.sessionReady) { if (authPhase() === 'guest') open('login'); return; }
    var m = accountMenu();
    if (!m) return;
    var on = typeof force === 'boolean' ? force : m.hidden;
    m.hidden = !on;
    badgeEls().forEach(function (el) { el.setAttribute('aria-expanded', on ? 'true' : 'false'); });
    if (on) paintAccountMenu();
  }

  function bindAccount() {
    document.addEventListener('click', function (e) {
      var badge = e.target.closest('[data-hb-role-badge]');
      if (badge) {
        e.preventDefault();
        /* 확인 전에는 로그인/게스트 액션을 실행하지 않는다(중립 확인 셸). 확인 실패는 다시 확인, 확정 게스트만 로그인 연다. */
        var ph = authPhase();
        if (ph === 'auth_pending') return;
        if (ph === 'error') { toast('로그인 상태를 다시 확인하는 중입니다.', 'info'); retryAuth(); return; }
        if (ph === 'consent') { toast('약관·동의 확인이 끝나면 계속할 수 있습니다.', 'warn'); return; }
        if (!state.session) { open('login'); return; }
        /* 세션은 확인됐지만 역할이 확인되지 않았으면 계정 메뉴(등급 다시 확인·로그아웃)만 연다. */
        toggleAccountMenu(rolePhase() === 'error' ? true : undefined);
        return;
      }
      /* 하위 페이지(교육·위험성평가·JSA)의 「로그인 →」 안내 링크 — 게시판으로 보내지 않고
         지금 화면에서 로그인 모달을 연다. 확인 전에는 열지 않는다. */
      var lg = e.target.closest('[data-hse-login]');
      if (lg) {
        e.preventDefault();
        var lp = authPhase();
        if (lp === 'auth_pending') return;
        if (lp === 'error') { retryAuth(); return; }
        if (lp === 'consent') return;
        if (!state.session) open('login');
        return;
      }
      var mi = e.target.closest('[data-ha]');
      if (mi) {
        e.preventDefault();
        var act = mi.getAttribute('data-ha');
        toggleAccountMenu(false);
        if (act === 'workspace') goWorkspace();
        else if (act === 'byok') { if (window.HSEBYOK && HSEBYOK.open) HSEBYOK.open(); else toast('API 키 설정은 첫 화면·교육·JSA·위험성평가 화면에서 사용할 수 있습니다.', 'warn'); }
        else if (act === 'board') goBoard();
        else if (act === 'admin') { if (isAdmin()) { if (window.HA && HA.open) HA.open(); else goBoard(); } }
        else if (act === 'retry-role') { retryAuth(); }
        else if (act === 'logout') logout();
        return;
      }
      var m = $('uhAccountMenu');
      if (m && !m.hidden && !e.target.closest('#uhAccountMenu')) toggleAccountMenu(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        toggleAccountMenu(false);
        if (state.open) close();
      }
    });
  }

  function goWorkspace() {
    if (window.HU && typeof HU.setPortalView === 'function' && document.getElementById('workspaceView')) {
      try { HU.setPortalView('workspace'); return; } catch (e) {}
    }
    location.href = 'index.html#workspace';
  }
  function goBoard() {
    if (window.HU && typeof HU.go === 'function' && document.getElementById('panel-board')) {
      try { HU.setPortalView('portal', true); HU.go('board'); return; } catch (e) {}
    }
    location.href = 'index.html#board';
  }

  /* ---------------- 로그인 모달 ---------------- */
  function modal() {
    var m = $('hauthModal');
    if (m) return m;
    m = document.createElement('div');
    m.id = 'hauthModal';
    m.setAttribute('role', 'dialog');
    m.setAttribute('aria-modal', 'true');
    m.setAttribute('aria-labelledby', 'hauthTitle');
    m.innerHTML =
      '<div class="ha-card">' +
        '<div class="ha-head">' +
          '<div><h2 id="hauthTitle">로그인</h2>' +
          '<p>지금 보시는 화면에서 바로 로그인됩니다. 게시판으로 이동하지 않습니다.</p></div>' +
          '<button type="button" class="ha-x" aria-label="닫기" data-ha-x>✕</button>' +
        '</div>' +
        '<div class="ha-body">' +
          '<button type="button" class="ha-kakao" data-ha-kakao>💬 카카오로 로그인</button>' +
          '<div class="ha-or">또는 이메일로</div>' +
          '<div class="ha-tabs" role="tablist">' +
            '<button type="button" role="tab" id="hauthTabLogin" aria-selected="true" data-ha-tab="login">로그인</button>' +
            '<button type="button" role="tab" id="hauthTabSignup" aria-selected="false" data-ha-tab="signup">회원가입</button>' +
          '</div>' +
          '<form id="hauthForm" novalidate>' +
            '<input type="hidden" id="hauthMode" value="login">' +
            '<label for="hauthEmail">이메일</label>' +
            '<input id="hauthEmail" name="email" type="email" autocomplete="username" inputmode="email" autocapitalize="none" spellcheck="false" placeholder="you@example.com">' +
            '<label for="hauthPass">비밀번호 <span style="font-weight:500;color:#94A3B8">(매직링크는 비밀번호 없이 가능)</span></label>' +
            '<input id="hauthPass" name="password" type="password" autocomplete="current-password" placeholder="6자 이상">' +
            '<div id="hauthMsg" class="ha-msg" role="status" aria-live="polite"></div>' +
            '<button type="submit" class="ha-submit" id="hauthSubmit">로그인</button>' +
          '</form>' +
          '<button type="button" class="ha-link" data-ha-magic>비밀번호 없이 이메일 링크(매직링크)로 로그인</button>' +
          '<p class="ha-note">가입하면 자동으로 정회원이 됩니다. 글쓰기·교육 수료 기록·화학물질 이력이 계정에 저장됩니다.</p>' +
        '</div>' +
      '</div>';
    document.body.appendChild(m);

    m.addEventListener('click', function (e) {
      if (e.target === m) close();
      if (e.target.closest('[data-ha-x]')) close();
      var tab = e.target.closest('[data-ha-tab]');
      if (tab) setTab(tab.getAttribute('data-ha-tab'));
      if (e.target.closest('[data-ha-kakao]')) kakao();
      if (e.target.closest('[data-ha-magic]')) magic();
    });
    var form = $('hauthForm');
    if (form) form.addEventListener('submit', function (e) { e.preventDefault(); submit(); });
    return m;
  }

  function msg(text, type) {
    var el = $('hauthMsg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'ha-msg' + (text ? ' ' + (type === 'error' ? 'err' : type === 'ok' ? 'ok' : 'info') : '');
  }

  function open(mode) {
    var m = modal();
    state.open = true;
    m.classList.add('on');
    document.body.classList.add('uh-locked');
    msg('');
    var p = $('hauthPass'); if (p) p.value = '';
    var e = $('hauthEmail');
    if (e && !e.value && state.session && state.session.user) e.value = state.session.user.email || '';
    setTab(mode === 'signup' ? 'signup' : 'login');
    setTimeout(function () { var f = $('hauthEmail'); if (f) { try { f.focus(); } catch (err) {} } }, 60);
  }
  function close() {
    var m = $('hauthModal');
    state.open = false;
    if (m) m.classList.remove('on');
    document.body.classList.remove('uh-locked');
  }
  function isOpen() { return state.open; }
  function toggle(mode) { state.open ? close() : open(mode); }

  function setTab(t) {
    var login = t !== 'signup';
    state.mode = login ? 'login' : 'signup';
    var a = $('hauthTabLogin'), b = $('hauthTabSignup');
    if (a) a.setAttribute('aria-selected', login ? 'true' : 'false');
    if (b) b.setAttribute('aria-selected', login ? 'false' : 'true');
    var mode = $('hauthMode'); if (mode) mode.value = state.mode;
    var pw = $('hauthPass'); if (pw) pw.setAttribute('autocomplete', login ? 'current-password' : 'new-password');
    var btn = $('hauthSubmit'); if (btn) btn.textContent = login ? '로그인' : '회원가입';
    msg('');
  }

  function busy(b) {
    state.busy = b;
    var btn = $('hauthSubmit');
    if (btn) { btn.disabled = b; btn.textContent = b ? '처리 중…' : (state.mode === 'signup' ? '회원가입' : '로그인'); }
  }

  function errText(err, fallback) {
    var m = (err && (err.message || err.error_description || err.msg)) || '';
    if (/Email not confirmed/i.test(m)) return '이메일 인증이 아직 끝나지 않았습니다. 가입 확인 메일의 링크를 눌러 주세요.';
    if (/Invalid login credentials/i.test(m)) return '이메일 또는 비밀번호가 올바르지 않습니다. 계정이 없다면 회원가입해 주세요.';
    if (/User already registered/i.test(m)) return '이미 가입된 이메일입니다. 로그인해 주세요.';
    if (/rate|too many|429/i.test(m)) return '잠시 후 다시 시도해 주세요(요청이 너무 많습니다).';
    if (/Password should be at least/i.test(m)) return '비밀번호는 6자 이상이어야 합니다.';
    return m || fallback || '문제가 발생했습니다. 잠시 후 다시 시도해 주세요.';
  }

  /* ---------------- 로그인 왕복(카카오·매직링크·가입 확인)의 '돌아갈 곳' ----------------
     · sessionStorage/localStorage 는 같은 브라우저에서만 살아남는다.
     · 메일 앱 인앱 브라우저처럼 저장소가 빈 브라우저에서 링크를 열거나,
       iOS 가 저장소를 비운 뒤에는 기억해 둔 주소가 사라져 포털 홈에 떨어졌다.
     · 그래서 Supabase 에 넘기는 redirectTo 주소에도 의도를 함께 실어 보낸다(?rtn=workspace). */
  function inWorkspaceView() {
    try { return !!(document.body && document.body.getAttribute('data-portal-view') === 'workspace'); } catch (e) { return false; }
  }
  /* 지금 화면 — 작업공간은 해시 없이 열린 경우(setPortalView 직접 호출)도 있어 함께 본다 */
  function currentReturn() {
    var hash = location.hash || '';
    if (!hash && inWorkspaceView()) hash = '#workspace';
    return location.pathname + location.search + hash;
  }
  /* redirectTo 에 실을 짧은 표시 — 첫 화면(포털 홈)이면 비운다(기존 주소 그대로 보낸다) */
  function returnTag() {
    var hash = (location.hash || '').replace(/^#/, '');
    if (hash === 'workspace' || (!hash && inWorkspaceView())) return 'workspace';
    if (hash && /^[a-z][a-z0-9-]{0,15}$/.test(hash)) return hash;
    return '';
  }
  function redirectTo() {
    var tag = returnTag();
    return location.origin + '/' + (tag ? '?rtn=' + encodeURIComponent(tag) : '');
  }
  function rememberReturn() {
    try {
      var here = currentReturn();
      sessionStorage.setItem(RETURN_KEY, here);
      localStorage.setItem(RETURN_KEY, here);
    } catch (e) {}
  }
  /* 기억해 둔 '돌아갈 곳'이 있는지 */
  function hasReturn() {
    try { return !!(sessionStorage.getItem(RETURN_KEY) || localStorage.getItem(RETURN_KEY)); } catch (e) { return false; }
  }
  /* 복귀 주소에 실려 온 ?rtn= 을 '돌아갈 곳'으로 되살린다(저장소가 비어 있는 브라우저 대비) */
  function adoptUrlReturn() {
    var tag = '';
    try { tag = new URLSearchParams(location.search).get('rtn') || ''; } catch (e) { tag = ''; }
    if (!tag || !/^[a-z][a-z0-9-]{0,15}$/.test(tag)) return false;
    var have = '';
    try { have = sessionStorage.getItem(RETURN_KEY) || localStorage.getItem(RETURN_KEY) || ''; } catch (e) {}
    if (have) return false;      /* 이미 기억해 둔 주소가 있으면 그쪽이 더 정확하다 */
    var target = '/#' + tag;
    try { sessionStorage.setItem(RETURN_KEY, target); localStorage.setItem(RETURN_KEY, target); } catch (e) {}
    return true;
  }
  /* 주소에서 인증용 파라미터만 지운다(검색어 q 처럼 다른 값은 남긴다) */
  function cleanAuthSearch() {
    var qs;
    try { qs = new URLSearchParams(location.search); } catch (e) { return location.pathname; }
    ['rtn', 'code', 'error', 'error_code', 'error_description', 'sb'].forEach(function (k) {
      try { qs.delete(k); } catch (e) {}
    });
    var s = qs.toString();
    return location.pathname + (s ? '?' + s : '');
  }

  function submit() {
    var c = client();
    if (!c) { msg('인증 서버를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.', 'error'); return; }
    var email = ($('hauthEmail') && $('hauthEmail').value || '').trim();
    var pass = ($('hauthPass') && $('hauthPass').value) || '';
    var mode = state.mode;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg('올바른 이메일 주소를 입력해 주세요.', 'error'); return; }
    if (pass.length < 6) { msg('비밀번호는 6자 이상이어야 합니다.', 'error'); return; }
    busy(true);
    var done = function (text, type) { busy(false); if (text) msg(text, type); };
    if (mode === 'signup') {
      /* 가입 확인 메일에서 돌아올 때도 보던 화면(작업공간)으로 — 예전에는 이 값을 저장하지 않아
         확인 링크를 누르면 늘 포털 홈으로 떨어졌다. */
      rememberReturn();
      c.auth.signUp({ email: email, password: pass, options: { emailRedirectTo: redirectTo() } })
        .then(function (res) {
          if (res.error) return done(errText(res.error, '회원가입에 실패했습니다.'), 'error');
          if (res.data && res.data.session) { done('가입과 로그인이 완료되었습니다.', 'ok'); setTimeout(close, 600); }
          else done('가입 확인 메일을 보냈습니다. 메일의 링크를 눌러 인증한 뒤 로그인해 주세요.', 'ok');
        }, function (err) { done(errText(err, '회원가입에 실패했습니다.'), 'error'); });
      return;
    }
    var loginLogoutSeq = state.logoutSeq;
    c.auth.signInWithPassword({ email: email, password: pass }).then(function (res) {
      if (res.error) return done(errText(res.error, '로그인에 실패했습니다.'), 'error');
      if (loginLogoutSeq === state.logoutSeq && res.data && normalizeSession(res.data.session) && state.logoutPending) applySession(res.data.session, 'login');
      done('로그인되었습니다.', 'ok');
      setTimeout(function () { close(); afterLogin(); }, 380);
    }, function (err) { done(errText(err, '로그인에 실패했습니다.'), 'error'); });
  }

  function magic() {
    var c = client();
    if (!c) { msg('인증 서버를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.', 'error'); return; }
    var email = ($('hauthEmail') && $('hauthEmail').value || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg('올바른 이메일 주소를 입력해 주세요.', 'error'); return; }
    rememberReturn();
    busy(true);
    c.auth.signInWithOtp({ email: email, options: { emailRedirectTo: redirectTo(), shouldCreateUser: true } })
      .then(function (res) {
        busy(false);
        if (res.error) return msg(errText(res.error, '매직링크 발송에 실패했습니다.'), 'error');
        msg('로그인 링크를 메일로 보냈습니다. 링크를 누르면 보던 화면으로 돌아와 로그인됩니다. (스팸함도 확인해 주세요)', 'ok');
      }, function (err) { busy(false); msg(errText(err, '매직링크 발송에 실패했습니다.'), 'error'); });
  }

  function kakao() {
    var c = client();
    if (!c) { msg('인증 서버를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.', 'error'); return; }
    rememberReturn();
    busy(true);
    c.auth.signInWithOAuth({ provider: KAKAO_PROVIDER, options: { redirectTo: redirectTo() } })
      .then(function (res) {
        if (res && res.error) { busy(false); msg(errText(res.error, '카카오 로그인을 시작하지 못했습니다.'), 'error'); }
      }, function (err) { busy(false); msg(errText(err, '카카오 로그인을 시작하지 못했습니다.'), 'error'); });
  }

  function logout() {
    var c = client();
    var prevUid = (state.session && state.session.user && state.session.user.id) ? String(state.session.user.id) : null;
    /* 로그아웃 의도와 이전 계정을 먼저 붙든다 — 중복 이벤트·늦은 세션 응답으로 소실되지 않게(FIX05 공통 계약). */
    var logoutSeq = ++state.logoutSeq;
    state.authMutation++;
    state.roleSeq++;
    state.role = null; state.roleUser = null; state.roleReady = false; state.roleConfirmed = false; state.roleError = false;
    state.logoutPending = true;
    state.logoutFromUid = prevUid;
    state.sessionReady = false;
    state.authError = false;
    paintBadge();   /* 로그아웃 확인 중 — 이전 계정 이름을 즉시 지우고 중립 확인 셸로 */
    /* 로그아웃 즉시 이 화면의 이전 계정 문서·사진·출력 패널을 비우고 계정 전환 잠금을 건다(네트워크 응답을 기다리지 않는다).
       실제 이전 UID(prevUid)를 함께 넘겨 잠금이 최초 fromUid 를 잃지 않게 한다.
       계정별 저장 캐시(user_id 스코프)는 지우지 않고, 구 공용 캐시(v1)도 건드리지 않는다. */
    resetAccountView('logout', prevUid);
    var settled = false;
    var finish = function (ok, localOnly) {
      if (settled) return;
      settled = true;
      if (logoutSeq !== state.logoutSeq) return;
      state.authMutation++;
      state.roleSeq++;
      state.session = null; state.sessionReady = !!ok; state.role = null; state.roleUser = null; state.roleReady = !!ok; state.roleConfirmed = false; state.roleError = false;
      state.authError = !ok;
      paintBadge(); paintAdmin();
      dispatch('hse:role', { role: null, ready: true, confirmed: false, error: false });
      /* 계정 변경 통지 — 구독 모듈이 세션을 다시 확인해 전환 잠금을 풀거나 유지한다. */
      notifyAccountChange('logout', prevUid, null);
      if (ok) toast('로그아웃했습니다.');
      else if (localOnly) toast('서버 로그아웃을 확인하지 못했습니다. 이 기기의 로그인 정보만 정리해 로그아웃했습니다.', 'warn');
      else toast('서버 로그아웃을 확인하지 못했습니다. 이 화면을 비우고 세션을 다시 확인합니다.', 'warn');
    };
    if (!c) { finish(false, false); return; }
    /* FIX03 — then(onFulfilled, onRejected) 안의 throw 는 같은 then 의 onRejected 가 받지 못한다.
       async/try-catch 로 ① 동기 throw ② rejected ③ resolved {error} ④ 정상 을 모두 구분해 처리한다. */
    (async function () {
      var serverOk = false;
      try {
        var res = await c.auth.signOut();
        serverOk = !(res && res.error);
      } catch (e1) { serverOk = false; }
      if (logoutSeq !== state.logoutSeq) return;
      if (serverOk) { finish(true); return; }
      /* 서버 로그아웃 실패·오류 — 이 기기의 로컬 세션만이라도 지워 공용기기에 이전 계정이 남지 않게 한 번 더 시도한다.
         로컬 재시도의 rejected·동기 throw·resolved {error} 도 모두 확인한다(안전 복구·fail-closed). */
      var localOk = false;
      try {
        if (c.auth && typeof c.auth.signOut === 'function') {
          var retry = c.auth.signOut({ scope: 'local' });
          var res2 = await Promise.resolve(retry);
          localOk = !(res2 && res2.error);
        }
      } catch (e2) { localOk = false; }
      /* 로컬 재시도까지 실패해도 반드시 finish — 세션 초기화·통지·안내(미처리 예외 없음). */
      finish(false, localOk);
    })();
  }

  /* ---------------- 로그인 후: 보던 화면 유지 ---------------- */
  function afterLogin() {
    paintBadge(); paintAdmin();
    dispatch('hse:auth', { session: state.session });
    /* 페이지 모듈이 세션을 다시 읽도록(교육·위험성평가 진도 저장 등) */
    try { document.dispatchEvent(new Event('visibilitychange')); } catch (e) {}
    if (window.EDU && typeof EDU.refreshSession === 'function') { try { EDU.refreshSession(); } catch (e) {} }
    if (window.RISK && typeof RISK.refreshSession === 'function') { try { RISK.refreshSession(); } catch (e) {} }
  }

  /* 로그인을 시작할 때 저장해 둔 주소를 꺼낸다(꺼낸 뒤 지운다).
     첫 화면('/'·'/index.html')에서 로그인한 경우에도 '/'는 엄연한 '돌아갈 곳'이다.
     (예전에는 '/'를 빈 값으로 만들어 버려서, 돌아갈 곳이 없다고 판단해
      board.js 가 게시판(#board)으로 튕겼다.) */
  function takeReturnUrl() {
    var v = '';
    try { v = sessionStorage.getItem(RETURN_KEY) || localStorage.getItem(RETURN_KEY) || ''; } catch (e) {}
    try { sessionStorage.removeItem(RETURN_KEY); localStorage.removeItem(RETURN_KEY); } catch (e) {}
    return v;
  }

  function isHomePath(p) { return p === '/' || p === '/index.html' || p === ''; }

  /* 카카오·매직링크에서 돌아왔을 때: 저장해 둔 주소로 되돌린다.
     · 첫 화면에서 로그인했으면 포털 홈 그대로 머문다(게시판으로 보내지 않는다).
     · #workspace 에서 로그인했으면 작업공간(개인 모드)으로 돌아간다.
     · 돌려보낼 주소가 아예 없을 때만 false — 그때도 부르는 쪽은 화면을 그대로 둔다. */
  function resumeReturn(quiet) {
    if (state.resumed) return false;
    var back = takeReturnUrl();
    if (!back) return false;
    state.resumed = true;
    /* 주소에 남아 있는 access_token·code·error 해시와 ?rtn= 을 먼저 지운다 */
    var herePath = cleanAuthSearch();
    try { history.replaceState(null, '', herePath); } catch (e) {}
    var target = String(back);
    if (target.charAt(0) !== '/') target = '/' + target.replace(/^\.?\//, '');
    var cut = target.indexOf('#');
    var targetPath = cut > -1 ? target.slice(0, cut) : target;
    var hash = cut > -1 ? target.slice(cut) : '';
    if (hash === '#') hash = '';
    /* 돌아갈 곳을 비교할 때는 인증용 파라미터를 뗀 주소로 본다(?rtn=·?code=) */
    var targetClean = targetPath.split('?')[0];
    var samePath = (targetPath === herePath) || (targetClean === herePath.split('?')[0])
      || (isHomePath(targetClean) && isHomePath(herePath.split('?')[0]));
    if (!samePath) { location.replace(target); return true; }
    var tab = hash ? hash.slice(1) : '';
    if (tab === 'workspace') {
      /* 작업공간은 탭이 아니라 별개 화면 — HU.go('workspace') 는 알 수 없는 탭이라 브리핑으로 떨어진다 */
      try { history.replaceState(null, '', herePath + '#workspace'); } catch (e) {}
      if (window.HU && typeof HU.setPortalView === 'function') {
        try { HU.setPortalView('workspace', true); } catch (e) {}
      }
    } else if (tab) {
      try { history.replaceState(null, '', herePath + hash); } catch (e) {}
      if (window.HU && HU.go) { try { HU.go(tab, true); } catch (e) {} }
    }
    /* 첫 화면·해시 없음: 포털 홈에 그대로 머문다 */
    if (!quiet) toast('로그인되었습니다.', 'ok');
    return true;
  }

  /* ---------------- boot ---------------- */
  function bindHeaderButtons() {
    /* 새 헤더의 [포털 | 작업공간] 전환 — index 는 HU, 하위 페이지는 이동 */
    qa('[data-uh-view]').forEach(function (b) {
      if (b.getAttribute('data-uh-bound') === '1') return;
      b.setAttribute('data-uh-bound', '1');
      b.addEventListener('click', function (e) {
        e.preventDefault();
        var v = b.getAttribute('data-uh-view');
        if (window.HU && typeof HU.setPortalView === 'function' && document.getElementById('workspaceView')) {
          try { HU.setPortalView(v); return; } catch (err) {}
        }
        location.href = v === 'workspace' ? 'index.html#workspace' : 'index.html';
      });
    });
  }

  /* An async getSession response cannot supersede a newer auth mutation or read. */
  function readCurrentSession(c, onCurrent) {
    var mutation = state.authMutation, read = ++state.authReadSeq;
    function current() { return !state.pendingAuthEvent && mutation === state.authMutation && read === state.authReadSeq; }
    var pending;
    try { pending = c.auth.getSession(); } catch (e) { if (current()) return failAuthSession(); return Promise.resolve(null); }
    return Promise.resolve(pending).then(function (r) {
      if (!current()) return null;
      var session = readSessionResult(r);
      if (onCurrent) return onCurrent(session);
      return applySession(session, 'sync');
    }, function () { if (current()) return failAuthSession(); return null; });
  }

  function queueAuthEvent(evt, s, tryResume) {
    var mutation = ++state.authMutation;
    state.pendingAuthEvent = mutation;
    setTimeout(function () {
      if (state.pendingAuthEvent === mutation) state.pendingAuthEvent = 0;
      if (mutation !== state.authMutation) return;
      applySession(s, evt === 'SIGNED_IN' && !state.logoutPending ? 'login' : (evt === 'SIGNED_OUT' ? 'logout' : 'sync'));
      if (evt === 'SIGNED_IN' && state.sessionReady && state.session) {
        if (!state.open) afterLogin();
        if (tryResume) tryResume(state.session);
      }
      if (evt === 'SIGNED_OUT') { paintBadge(); paintAdmin(); }
    }, 0);
  }

  function boot() {
    modal();
    accountMenu();
    bindAccount();
    bindHeaderButtons();
    paintBadge();

    var hash = location.hash || '';
    var search = location.search || '';
    /* 로그인 왕복 복귀 표시
       · 카카오·매직링크(implicit): #access_token=…
       · 실패: #error=… / ?error=…
       · 설정이 PKCE 로 바뀌면 ?code=… 로 돌아온다(예전에는 이 경우 복귀를 아예 타지 않았다) */
    var errorBack = /error=/.test(hash) || /[?&]error=/.test(search);
    var hasToken = /access_token=/.test(hash) || errorBack || /[?&]code=/.test(search);
    /* 저장소가 빈 브라우저에서 돌아온 경우 — 주소에 실려 온 ?rtn= 으로 되살린다.
       로그인 왕복(토큰·code·error)이 아닌 주소(북마크 등)에서는 삼키지 않는다. */
    var adopted = hasToken ? adoptUrlReturn() : false;
    var code = '';
    try { code = new URLSearchParams(search).get('code') || ''; } catch (e) { code = ''; }

    whenLib().then(function (ok) {
      if (!ok) { failAuthSession(); return; }
      var c = client();
      if (!c) { failAuthSession(); return; }

      /* 돌아왔으면 보던 화면으로 — getSession·SIGNED_IN 어느 쪽이 먼저 와도 한 번만 */
      function tryResume(session) {
        if (!session || state.resumed || !(hasToken || adopted)) return;
        setTimeout(function () { resumeReturn(); }, 120);
      }

      /* PKCE(?code=)로 돌아온 경우의 보충 — 같은 브라우저에서 시작했다면 교환된다.
         implicit 로 동작 중이라 보통은 없지만, 설정이 바뀌어도 로그인이 되게 둔다. */
      var exchanged = null;
      if (code && c.auth && typeof c.auth.exchangeCodeForSession === 'function') {
        exchanged = c.auth.exchangeCodeForSession(code).then(function (r) {
          return (r && r.data && r.data.session) || null;
        }, function () { return null; });
      }

      readCurrentSession(c, function (s) {
        applySession(s, 'sync');
        if (s) { tryResume(s); return; }
        if (errorBack) {
          /* 로그인 실패(링크 만료 등)로 돌아온 경우 — 돌아갈 곳이 있으면 그 화면으로 조용히 돌려보낸다
             (작업공간에서 링크를 눌렀으면 작업공간 안내 카드에서 바로 다시 시도할 수 있게).
             돌아갈 곳이 없으면 저장해 둔 값을 남기지 않는다 — 다음 로그인 때 엉뚱한 화면으로 끌려가지 않게 */
          if (adopted || hasReturn()) setTimeout(function () { resumeReturn(true); }, 120);
          else takeReturnUrl();
          return;
        }
        var exchangeMutation = state.authMutation;
        if (exchanged) exchanged.then(function (ex) {
          if (!ex || exchangeMutation !== state.authMutation) return;
          applySession(ex, 'login');
          afterLogin();
          tryResume(ex);
        });
      });
      c.auth.onAuthStateChange(function (evt, s) {
        queueAuthEvent(evt, s, tryResume);
      });
    });

    paintAdmin();
    /* 다른 모듈이 등급을 알려 오면(예전 board.js) 배지 문구만 맞춘다.
       HSE-INITIAL-STATE-UX-01 — 공통 인증 모듈이 이미 현재 계정의 등급을 확인했으면(roleReady && role)
       board.js 같은 예전 경로에서 늦게 오는 hse:role(null) 이 현재 등급을 덮어쓰지 못하게 한다. */
    document.addEventListener('hse:role', function (e) {
      var d = e && e.detail;
      if (!d || d.ready !== true) return;
      if (!state.session || !state.sessionReady) return;
      /* 이 모듈이 세션을 확인한 계정이면 역할 조회는 auth.js 가 단독으로 판정한다.
         예전 board.js 가 조회 실패를 member 로 폴백해 알려 와도 그 값으로 등급을 올리지 않는다(fail-closed). */
      if (state.roleUser) return;
      if (state.roleReady && state.role) return;
      var r = validRole(d.role);
      if (!r) return;
      if (state.role !== r) { state.role = r; state.roleConfirmed = true; state.roleError = false; paintBadge(); paintAdmin(); paintAccountMenu(); }
    });
  }

  window.HSEAuth = {
    open: open, close: close, toggle: toggle, isOpen: isOpen,
    setTab: setTab, submit: submit, magic: magic, kakao: kakao, logout: logout,
    onBadgeClick: function () { var ph = authPhase(); if (ph === 'auth_pending') return; if (ph === 'error') { retryAuth(); return; } if (ph === 'consent') return; if (!state.session) { open('login'); return; } toggleAccountMenu(rolePhase() === 'error' ? true : undefined); },
    session: function () { return state.session; },
    /* AI API(/api/jsa-*·/api/hse-agent)에 보낼 로그인 토큰 헤더 — 서버가 서명·만료를 직접 검증한다.
       로그인 전이면 빈 객체(토큰 없이 보내고, JSA 는 서버가 401 로 막는다). */
    authHeaders: function () {
      var t = state.sessionReady && !state.pendingAuthEvent && state.session && state.session.access_token;
      return (typeof t === 'string' && t) ? { Authorization: 'Bearer ' + t } : {};
    },
    sessionReady: function () { return state.sessionReady && !state.pendingAuthEvent; },
    /* HSE-INITIAL-STATE-UX-01 — 명시적 인증 상태: auth_pending | guest | member | consent | error */
    authState: authPhase,
    retry: retryAuth,
    role: function () { return state.roleConfirmed ? state.role : null; },
    roleReady: function () { return state.roleReady; },
    /* 인증(세션) 완료와 별개로 서버가 확인한 역할(confirmed role)만 true */
    roleConfirmed: function () { return state.roleConfirmed === true; },
    roleError: function () { return rolePhase() === 'error'; },
    rolePhase: rolePhase,
    roleText: roleText,
    isAdmin: isAdmin,
    isMember: isMemberLike,
    client: client,
    refresh: function () { var c = client(); if (!c) return failAuthSession(); return readCurrentSession(c); },
    takeReturnUrl: takeReturnUrl,
    resumeReturn: resumeReturn,
    /* 로그인 왕복(카카오·매직링크·가입 확인) 때 Supabase 에 넘기는 복귀 주소 — 검증용으로도 공개 */
    redirectTo: redirectTo,
    returnTag: returnTag,
    paint: paintBadge,
    /* 로컬 검증 전용 — 실제 로그인 없이 '로그인한 화면'을 확인한다.
       localhost/127.0.0.1 에서만 동작하고, 운영 도메인에서는 아무 일도 하지 않는다. */
    testSession: function (session, role) {
      if (!/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) return false;
      var prevUid = (state.session && state.session.user && state.session.user.id) ? String(state.session.user.id) : null;
      session = normalizeSession(session);
      var uid = session && session.user ? session.user.id : null;
      state.authMutation++; state.logoutSeq++; state.roleSeq++;
      state.logoutPending = false; state.logoutFromUid = null;
      state.session = session || null;
      state.sessionReady = true;
      state.authError = false;
      state.consentRequired = false;
      state.role = session ? validRole(role || 'member') : null;
      state.roleConfirmed = !!state.role;
      state.roleError = !!session && !state.role;
      state.roleReady = true;
      state.roleUser = uid;
      if (prevUid !== uid) notifyAccountChange(uid ? (prevUid ? 'switch' : 'login') : 'logout', prevUid, uid);
      paintBadge(); paintAccountMenu(); paintAdmin();
      dispatch('hse:role', { role: state.role, ready: true });
      return true;
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
