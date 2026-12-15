/* ============================================================
   HSE Insight Hub — 소통·게시판 (Supabase)
   하이브리드 인증
     · notice   : 관리자 이메일 또는 관리자 코드
     · qna/case : Supabase Auth 이메일 로그인 사용자
     · free     : 게스트(닉네임 + 4자리 비밀번호) 또는 로그인 사용자
   ============================================================ */
const HB = (function () {
  'use strict';

  const SUPABASE_URL = 'https://brvimcswnwizbmipukpe.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe';

  /* 게시판 분류 — 표시 이름만 바꾼다. key(notice/qna/case/free)와 DB 값은 그대로다. */
  const CATS = {
    notice: { key: 'notice', label: '공지·칼럼', short: '공지', cls: '' },
    qna:    { key: 'qna',    label: '실무 Q&A',  short: 'Q&A',  cls: '' },
    case:   { key: 'case',   label: '현장 사례',  short: '사례', cls: '' },
    free:   { key: 'free',   label: '자유게시판', short: '자유', cls: '' }
  };
  const ORDER = ['notice', 'qna', 'case', 'free'];

  /* 단색 SVG 아이콘 — 화면 장식용(문구에는 이모지를 쓰지 않는다) */
  const ICON_EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.6"/></svg>';
  const ICON_COMMENT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>';

  /* 회원 등급 (Supabase public.member_profiles.role) — 색은 무채색 한 가지 */
  const ROLES = {
    super_admin: { label: '최고관리자', cls: 'bg-slate-100 text-slate-700 border-slate-300' },
    admin:       { label: '운영관리자', cls: 'bg-slate-100 text-slate-700 border-slate-300' },
    member:      { label: '정회원',     cls: 'bg-slate-100 text-slate-700 border-slate-300' },
    pending:     { label: '승인대기',   cls: 'bg-white text-slate-500 border-slate-300' },
    suspended:   { label: '이용정지',   cls: 'bg-white text-slate-500 border-slate-300' }
  };
  const ROLE_TEXT = { super_admin: '최고관리자', admin: '운영관리자', member: '정회원', pending: '승인대기', suspended: '이용정지' };

  let sb = null;
  const state = { posts: [], filter: 'all', q: '', session: null, sessionReady: false, isAdmin: false, isSuper: false, role: null, roleReady: false, roleLoading: false, roleUser: null, current: null, comments: [], busy: false, page: 1, size: null, editing: null, images: [] };

  /* ---------------- utils ---------------- */
  const $ = (id) => document.getElementById(id);
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function nl2br(s) { return esc(s).replace(/\r\n|\r|\n/g, '<br>'); }
  function fmt(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const p = new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    }).formatToParts(d);
    const g = (t) => (p.find((x) => x.type === t) || {}).value;
    return `${g('year')}.${g('month')}.${g('day')} ${g('hour')}:${g('minute')}`;
  }
  function ago(iso) {
    const t = new Date(iso).getTime();
    if (isNaN(t)) return '';
    const diff = Math.floor((Date.now() - t) / 1000);
    if (diff < 60) return '방금 전';
    if (diff < 3600) return Math.floor(diff / 60) + '분 전';
    if (diff < 86400) return Math.floor(diff / 3600) + '시간 전';
    if (diff < 86400 * 7) return Math.floor(diff / 86400) + '일 전';
    return fmt(iso).slice(0, 10);
  }
  function toast(msg, type) {
    const box = $('toastContainer');
    if (!box) return;
    const el = document.createElement('div');
    /* 틸 계열 한 가지 색만 — 성공은 틸, 나머지는 짙은 무채색 */
    const bg = type === 'ok' ? '#0F766E' : type === 'error' ? '#1B3A34' : type === 'warn' ? '#2F4A44' : '#12211E';
    el.className = 'text-white text-xs font-medium px-3.5 py-2.5 rounded-xl shadow-lg pointer-events-auto max-w-xs whitespace-pre-line';
    el.style.background = bg;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; }, 3200);
    setTimeout(() => el.remove(), 3600);
  }
  /* 닉네임 저장 키
     - v2: 게스트가 "새로 직접 입력한" 값만 저장한다. 로그인 사용자의 이름·프로필명은 어떤 경우에도 저장하지 않는다.
     - 예전 키(hsehub.nick)는 로그인 실명이 섞여 들어갔던 오염 가능성이 있어 쓰지 않고, 발견 즉시 지운다. */
  const NICK_KEY = 'hsehub.guestNick.v2';
  const NICK_LEGACY = 'hsehub.nick';
  function nick() {
    try { return localStorage.getItem(NICK_KEY) || ''; } catch (e) { return ''; }
  }
  function setNick(v) { try { localStorage.setItem(NICK_KEY, v); } catch (e) {} }
  function clearNick() {
    try { localStorage.removeItem(NICK_KEY); } catch (e) {}
  }
  /* 앱 초기화·로그인 확인·글쓰기 진입마다 예전 키를 지운다(새 버전은 이 키를 읽지도 쓰지도 않는다). */
  function purgeLegacyNick() {
    try { localStorage.removeItem(NICK_LEGACY); } catch (e) {}
  }
  /* 예전 버전은 로그인 사용자의 실명을 localStorage에 남겼다. 그 값이 지금 로그인한 계정의 표시명과 같으면
     실명이므로 기기에서 지운다(게스트가 같은 이름을 직접 입력한 경우에만 남는다). */
  function purgePollutedNick() {
    purgeLegacyNick();
    if (!state.session || !state.session.user) return;
    const saved = nick();
    if (!saved) return;
    if (saved === userName(state.session.user)) clearNick();
  }
  /* 로그인 계정의 표시명. 이메일 주소는 어떤 경우에도 닉네임 기본값으로 쓰지 않는다(공개 게시판에 이메일이 노출되므로).
     이름이 없으면 빈 값을 돌려주고, 화면에 보여 줄 때만 displayName()이 일반 별칭을 붙인다. */
  function userName(u) {
    if (!u) return '';
    const m = u.user_metadata || {};
    const raw = m.name || m.preferred_username || m.full_name || m.nickname || m.user_name || m.username || '';
    const name = String(raw).trim();
    if (!name || name.indexOf('@') !== -1) return '';
    return name;
  }
  function userPic(u) {
    const m = (u && u.user_metadata) || {};
    return m.avatar_url || m.picture || m.profile_image_url || '';
  }
  function isKakaoUser(u) {
    try { return /kakao/i.test((u && u.app_metadata && u.app_metadata.provider) || ''); } catch (e) { return false; }
  }
  /* 화면 표시용 이름: 이름이 없거나 이메일뿐인 계정은 일반 별칭으로 대신한다. */
  function displayName(u) {
    return userName(u) || (isKakaoUser(u) ? '카카오 사용자' : '회원');
  }
  /* 닉네임 기본값: 게스트가 마지막에 직접 입력한 값만 재사용한다.
     - 로그인 사용자의 프로필 이름(실명)을 기본값으로 쓰지 않는다.
     - 로그인 상태에서는 localStorage에 저장된 값도 불러오지 않는다(예전에 실명이 저장된 기기 오염 차단). */
  function defaultNick() {
    // 세션 확인이 끝나기 전에는 아무 값도 채우지 않는다(그 사이 로그인 사용자의 옛 실명이 보이지 않도록).
    if (!state.sessionReady) return '';
    if (state.session) return '';
    const saved = nick();
    if (!saved || saved.indexOf('@') !== -1) return '';
    return saved;
  }
  function errMsg(e, fallback) {
    if (!e) return fallback || '알 수 없는 오류가 발생했습니다.';
    const m = e.message || String(e);
    if (/row-level security/i.test(m)) return '이 작업을 할 권한이 없습니다. (로그인 상태·작성자를 확인해 주세요)';
    if (/JWT|token|session/i.test(m) && /expired|invalid/i.test(m)) return '로그인이 만료되었습니다. 다시 로그인해 주세요.';
    return m;
  }

  /* ---------------- 입력 중 초안 보존 ----------------
     세션·역할 재확인으로 댓글 폼을 다시 그려도 사용자가 입력하던 값이 지워지지 않도록,
     '사용자가 직접 입력한 필드'만 기억해 두었다가 되돌린다.
     프로그램이 채운 기본값(게스트가 저장해 둔 닉네임 등)은 입력이 아니므로 복원 대상이 아니다. */
  const BC_FIELDS = ['bcName', 'bcContent', 'bcPass'];
  const WRITE_FIELDS = ['wTitle', 'wContent', 'wName', 'wRole', 'wPass', 'wAdmin'];
  const TRACKED_FIELDS = BC_FIELDS.concat(WRITE_FIELDS);
  const typed = Object.create(null);
  function markTyped(id) { if (id && TRACKED_FIELDS.indexOf(id) > -1) typed[id] = true; }
  function clearTyped(ids) { (ids || TRACKED_FIELDS).forEach((id) => { delete typed[id]; }); }
  function captureCommentForm() {
    const snap = { values: {}, typed: {}, focus: null, sel: null };
    BC_FIELDS.forEach((id) => {
      const el = $(id);
      if (el) { snap.values[id] = el.value; snap.typed[id] = !!typed[id]; }
    });
    const ae = document.activeElement;
    if (ae && ae.id && snap.values[ae.id] !== undefined && snap.typed[ae.id]) {
      snap.focus = ae.id;
      try { snap.sel = [ae.selectionStart, ae.selectionEnd]; } catch (e) {}
    }
    return snap;
  }
  function restoreCommentForm(snap) {
    if (!snap) return;
    Object.keys(snap.values).forEach((id) => {
      const el = $(id);
      if (!el || !snap.typed[id]) return;
      el.value = snap.values[id];
    });
    if (snap.focus) {
      const el = $(snap.focus);
      if (el && !el.disabled && !el.readOnly) {
        try {
          el.focus({ preventScroll: true });
          if (snap.sel) el.setSelectionRange(snap.sel[0], snap.sel[1]);
        } catch (e) {}
      }
    }
  }

  /* ---------------- boot ---------------- */
  function boot() {
    purgeLegacyNick();   // 새 버전은 예전 키를 읽지 않는다 — 남아 있으면 즉시 제거
    if (typeof window.supabase === 'undefined' || !window.supabase.createClient) {
      /* 로컬 벤더 사본이 없거나 느린 경우에는 로더(HSELibs)가 CDN 폴백까지 시도한다.
         준비되면 boot() 를 다시 부르고, 모든 후보가 실패했을 때만 오류를 보여준다.
         (2026-12-13: iPhone에서 cdn.jsdelivr.net 이 막혀 게시판이 멈추던 문제) */
      if (window.HSELibs && window.HSELibs.load) {
        const box = $('boardList');
        if (box && !state.bootWaiting) {
          state.bootWaiting = true;
          box.innerHTML = '<div class="bd-error">게시판을 준비하는 중입니다…</div>';
        }
        window.HSELibs.load('supabase').then(function (ok) {
          state.bootWaiting = false;
          if (ok) boot();
          else renderListError('인증 라이브러리를 불러오지 못했습니다. 새로고침해 주세요.');
        });
        return;
      }
      renderListError('인증 라이브러리를 불러오지 못했습니다. 새로고침해 주세요.');
      return;
    }
    /* 3단계: 인증 클라이언트는 js/auth.js(HSEAuth)가 페이지당 하나만 만든다.
       게시판도 같은 클라이언트를 써서 토큰 갱신이 서로 엇갈리지 않게 한다. */
    sb = (window.HSEAuth && typeof HSEAuth.client === 'function' && HSEAuth.client())
      || window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
      });

    paintCats();
    bindUi();
    loadSession();
    loadPosts();

    sb.auth.onAuthStateChange((evt, session) => {
      state.session = session;
      // 계정이 바뀐 순간부터 역할은 '확인 중'이다. (예전 등급을 그대로 두면 승인 대기로 잘못 그려진다)
      const uid = (session && session.user && session.user.id) || null;
      if (uid !== state.roleUser) {
        state.role = null;
        state.isAdmin = false;
        state.isSuper = false;
        state.roleReady = !uid;
        state.roleLoading = !!uid;
      }
      // 콜백 안에서 Supabase 호출을 await 하면 교착될 수 있어 다음 tick으로 미룬다
      setTimeout(() => {
        loadSession(true);
        if (state.current) openPost(state.current.id, true);
      }, 0);
      if (evt === 'SIGNED_IN' && hasAuthHash) cleanAuthHash();
    });

    // 매직링크 복귀 처리
    if (/access_token=/.test(location.hash || '')) {
      // supabase-js가 해시의 토큰을 읽어 세션을 만든 뒤 정리한다
      setTimeout(() => {
        if (state.session) cleanAuthHash();
      }, 4000);
    } else if (/error=/.test(location.hash || '')) {
      setTimeout(() => {
        toast('로그인 링크가 만료되었거나 올바르지 않습니다. 다시 시도해 주세요.', 'error');
        /* 실패해도 보던 화면에 그대로 둔다(주소의 error 해시만 정리). 예전에는 게시판으로 튕겼다.
           복귀가 작업공간(#workspace)으로 돌아간 경우에는 그 주소를 지우지 않는다(새로고침해도 같은 화면). */
        const keep = location.hash === '#workspace' ? '#workspace' : '';
        try { history.replaceState(null, '', location.pathname + location.search + keep); } catch (e) {}
      }, 600);
    }
  }

  let hasAuthHash = /access_token=/.test(location.hash || '');

  function cleanAuthHash() {
    hasAuthHash = false;
    /* 3단계: 카카오·매직링크로 돌아왔으면 '떠나기 전 화면'으로 되돌린다.
       공통 모듈(js/auth.js)이 처리했으면 여기서 끝낸다. */
    if (window.HSEAuth && typeof HSEAuth.resumeReturn === 'function') {
      try { if (HSEAuth.resumeReturn()) { renderAuthBar(); refreshWriteHints(); return; } } catch (e) {}
    }
    /* 공통 모듈이 처리하지 못했을 때도 게시판으로 보내지 않는다 — 지금 화면에 그대로 머물고
       주소의 토큰 해시만 정리한다(예전에는 무조건 #board 로 이동했다). */
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    renderAuthBar();
    refreshWriteHints();
    toast('로그인되었습니다.', 'ok');
  }

  /* 세션 확인 → 역할(회원 등급) 확인을 두 단계로 나눈다.
     역할 조회가 끝나기 전에는 '가입 승인 대기'가 아니라 '회원 권한 확인 중'으로 보여 주고,
     조회가 끝나면 열려 있는 댓글 폼·글쓰기 모달을 다시 그린다(입력 중이던 초안은 그대로 둔다). */
  async function loadSession(silent) {
    try {
      const { data } = await sb.auth.getSession();
      state.session = (data && data.session) || null;
    } catch (e) { state.session = null; }
    state.sessionReady = true;
    if (state.session) purgePollutedNick();
    syncRoleStage();
    rerenderAuthUi();
    dispatchRole();
    if (state.session && state.session.user) await loadRole();
    if (!silent) renderWriteHints();
  }

  /* 세션은 확인됐지만 역할은 아직인 상태를 정리한다.
     - 처음 보는 계정(로그인·계정 전환): roleReady=false → '확인 중'
     - 같은 계정을 다시 확인: 이전 등급을 그대로 둔 채 조용히 갱신(화면이 흔들리지 않는다) */
  function syncRoleStage() {
    const u = state.session && state.session.user;
    const uid = (u && u.id) || null;
    const same = !!uid && state.roleUser === uid && !!state.role;
    state.roleUser = uid;
    if (!uid) {
      state.role = null;
      state.isAdmin = false;
      state.isSuper = false;
      state.roleReady = true;
      state.roleLoading = false;
      return;
    }
    if (!same) {
      state.role = null;
      state.isAdmin = false;
      state.isSuper = false;
      state.roleReady = false;
    }
    state.roleLoading = true;
  }

  let roleSeq = 0;
  async function loadRole() {
    const s = state.session;
    if (!s || !s.user) { syncRoleStage(); rerenderAuthUi(); dispatchRole(); return; }
    const seq = ++roleSeq;
    if (!state.role) state.roleReady = false;
    state.roleLoading = true;

    const u = s.user;
    let role = null;
    try {
      // 이름이 없는 계정은 빈 값을 보내 DB에 저장된 표시명을 그대로 둔다(이메일을 표시명으로 저장하지 않도록)
      const { data, error } = await sb.rpc('sync_my_member_profile', { p_display_name: userName(u) });
      if (!error && data && data.role) role = data.role;
    } catch (e) {}
    if (seq !== roleSeq) return;   // 더 새로운 조회가 시작됐으면 이 결과는 버린다
    if (!role) {
      try {
        const { data } = await sb.rpc('hse_my_role');
        if (typeof data === 'string' && data) role = data;
      } catch (e) {}
    }
    if (seq !== roleSeq) return;
    if (!role) {
      // 구버전 DB 호환
      try {
        const { data } = await sb.rpc('hse_is_admin');
        role = data === true ? 'admin' : 'member';
      } catch (e) { role = 'member'; }
    }
    if (seq !== roleSeq) return;

    state.role = role || null;
    state.isAdmin = role === 'admin' || role === 'super_admin';
    state.isSuper = role === 'super_admin';
    state.roleReady = true;
    state.roleLoading = false;
    rerenderAuthUi();
    dispatchRole();
  }

  /* 배지·안내·열려 있는 폼(댓글·글쓰기)을 지금 세션·역할 상태로 다시 그린다.
     댓글 폼은 innerHTML로 통째로 다시 그려지므로, 입력 중이던 값은 먼저 읽어 두었다가 되돌린다. */
  function rerenderAuthUi() {
    const snap = (state.current && $('boardDetailModal') && !$('boardDetailModal').classList.contains('hidden'))
      ? captureCommentForm() : null;
    const wm = $('writeModal');
    const writeOpen = !!(wm && !wm.classList.contains('hidden'));
    renderAuthBar();
    paintRoleNotice();
    if (state.current) paintCommentForm(state.current);
    restoreCommentForm(snap);
    if (state.current && state.comments.length) paintComments();
    if (writeOpen) {
      const nameEl = $('wName');
      const locked = !!(nameEl && (nameEl.readOnly || state.editing));
      // 직접 입력한 닉네임은 건드리지 않는다. 비어 있으면 지금 상태의 기본값(로그인 = 빈 값)으로 맞춘다.
      if (nameEl && !locked && !typed['wName']) nameEl.value = defaultNick();
      refreshWriteHints();
    }
  }

  function dispatchRole() {
    if (state.roleReady !== true) return;   // '확인 중'에는 알리지 않는다(다른 모듈이 승인 대기로 오해하지 않도록)
    // 다른 모듈(화학물질 탭 등)도 등급 배지를 다시 그릴 수 있게 알린다
    try { document.dispatchEvent(new CustomEvent('hse:role', { detail: { role: state.role, ready: true } })); } catch (e) {}
  }

  /* ---------------- 등급 배지 ---------------- */
  function roleInfo(role) { return ROLES[role] || null; }
  function roleBadgeHtml(role) {
    const r = roleInfo(role);
    /* whitespace-nowrap — 좁은 화면에서 이름과 나란히 놓일 때 배지 글자가 두 줄로 꺾이지 않게 */
    return r ? `<span class="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border whitespace-nowrap ${r.cls}">${r.label}</span>` : '';
  }
  function roleText(role) { return ROLE_TEXT[role] || ''; }
  function canWrite() { return ['member', 'admin', 'super_admin'].indexOf(state.role) > -1; }
  function isBlocked() {
    return !!state.session && (state.role === 'pending' || state.role === 'suspended');
  }
  /* 세션은 확인됐지만 역할 조회가 아직 끝나지 않은 상태 */
  function roleLoading() { return !!state.session && !state.roleReady; }
  /* 조회는 끝났는데 등급을 받지 못한 상태(서버 오류 등) */
  function roleUnknown() { return !!state.session && state.roleReady && !state.role; }

  function paintRoleNotice() {
    const el = $('boardRoleNotice');
    if (!el) return;
    if (!state.session) { el.className = 'hidden'; el.innerHTML = ''; return; }
    if (roleLoading()) {
      el.className = 'bd-notice bd-notice-info';
      el.innerHTML = '<span class="bd-spin"></span><b>회원 권한 확인 중입니다.</b> 확인이 끝나면 글·댓글 작성 권한이 바로 적용됩니다.';
      return;
    }
    if (roleUnknown()) {
      el.className = 'bd-notice bd-notice-warn';
      el.innerHTML = '<b>회원 권한을 확인하지 못했습니다.</b> 잠시 후 다시 시도해 주세요. '
        + '<button type="button" onclick="HB.refreshRole()">권한 다시 확인</button>';
      return;
    }
    if (state.role === 'pending') {
      el.className = 'bd-notice bd-notice-warn';
      el.innerHTML = '<b>가입 승인 대기 중입니다.</b> 최고 관리자가 승인하면 실무 Q&amp;A·현장 사례 글쓰기와 화학물질 이력 저장을 쓸 수 있습니다. 읽기는 지금도 가능합니다.';
    } else if (state.role === 'suspended') {
      el.className = 'bd-notice bd-notice-warn';
      el.innerHTML = '<b>이용이 정지된 계정입니다.</b> 글·댓글 작성과 이력 저장이 제한됩니다.';
    } else {
      el.className = 'hidden';
      el.innerHTML = '';
    }
  }

  /* ---------------- auth bar ---------------- */
  function renderAuthBar() {
    const el = $('boardAuthBar');
    if (!el) return;
    if (state.session) {
      const u = state.session.user || {};
      const name = displayName(u);
      const pic = userPic(u);
      el.innerHTML = `
        <span class="bd-who" title="${esc(name)}">
          ${pic
            ? `<img class="bd-avatar" src="${esc(pic)}" alt="" referrerpolicy="no-referrer">`
            : '<span class="bd-dot-live"></span>'}
          <span>${esc(name)}</span>
        </span>
        ${isKakaoUser(u) ? '<span class="bd-chip bd-chip-line">카카오</span>' : ''}
        ${state.roleReady
          ? roleBadgeHtml(state.role)
          : '<span class="bd-chip bd-chip-line"><span class="bd-spin"></span>권한 확인 중</span>'}
        <button type="button" onclick="HB.logout()" class="bd-btn bd-btn-quiet">로그아웃</button>`;
    } else {
      el.innerHTML = `
        <span class="bd-guest">게스트로 읽는 중</span>
        <button type="button" onclick="HB.kakaoLogin()" class="bd-btn" title="카카오 계정으로 로그인">카카오로 로그인</button>
        <button type="button" onclick="HB.openAuth('login')" class="bd-btn bd-btn-line">이메일 로그인</button>`;
    }
  }

  /* ---------------- 분류 탭 (전체·공지·칼럼·Q&A·현장 사례·자유게시판) ---------------- */
  function catCounts() {
    const counts = { all: state.posts.length };
    ORDER.forEach((k) => { counts[k] = 0; });
    state.posts.forEach((p) => { if (counts[p.category] != null) counts[p.category] += 1; });
    return counts;
  }
  let catSig = '';
  function paintCats(force) {
    const box = $('boardCats');
    if (!box) return;
    const counts = catCounts();
    const sig = state.filter + '|' + ORDER.map((k) => counts[k]).join(',') + '|' + counts.all;
    if (!force && sig === catSig) return;
    catSig = sig;
    const items = [{ key: 'all', label: '전체' }].concat(ORDER.map((k) => ({ key: k, label: CATS[k].label })));
    box.innerHTML = items.map((it) => {
      const on = state.filter === it.key;
      return `<button type="button" role="tab" aria-selected="${on ? 'true' : 'false'}" data-bd-tab="${it.key}" onclick="HB.setFilter('${it.key}')" class="bd-tab">${esc(it.label)}<span class="bd-tab-n">${counts[it.key] || 0}</span></button>`;
    }).join('');
  }
  function setFilter(k) {
    state.filter = k;
    state.page = 1;
    paintCats(true);
    renderList();
  }
  function onSearch(v) {
    state.q = (v || '').trim().toLowerCase();
    state.page = 1;
    renderList();
  }

  /* ---------------- list ---------------- */
  async function loadPosts() {
    const box = $('boardList');
    if (box) box.innerHTML = skeleton();
    const { data, error } = await sb.from('hse_posts_public')
      .select('id,category,is_notice,title,content,author_name,author_role,views,created_at,is_guest,has_guest_password,is_mine,comment_count,image_urls')
      .order('is_notice', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) { renderListError(errMsg(error, '게시글을 불러오지 못했습니다.')); return; }
    state.posts = data || [];
    renderList();
  }

  function skeleton() {
    return `<div class="bd-skel"><i style="width:62%"></i><i style="width:41%"></i><i style="width:76%"></i></div>`;
  }
  function renderListError(msg) {
    const box = $('boardList');
    if (!box) return;
    box.innerHTML = `<div class="bd-error">${esc(msg)}</div>`;
  }

  /* 목록 미리보기 — 본문을 한 줄로 줄인다(특정 정보를 빼지 않고 공개 범위도 바꾸지 않는다) */
  function excerpt(s, n) {
    const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    if (!t) return '';
    const max = n || 140;
    return t.length > max ? t.slice(0, max - 1) + '…' : t;
  }
  /* 실무 Q&A 답변 상태 — 목록 응답에 답변 여부 필드가 없어 댓글 수로만 표시한다(DB·조회 구조 변경 없음) */
  function answerBadge(p) {
    if (p.category !== 'qna') return '';
    return p.comment_count > 0
      ? '<span class="bd-badge bd-badge-done">답변 완료</span>'
      : '<span class="bd-badge bd-badge-wait">답변 대기</span>';
  }

  function matches(p) {
    if (state.filter !== 'all' && p.category !== state.filter) return false;
    if (!state.q) return true;
    const hay = [p.title, p.content, p.author_name, (CATS[p.category] || {}).label].join(' ').toLowerCase();
    return hay.indexOf(state.q) > -1;
  }

  function boardPageSize() {
    const own = state.size;
    const def = (window.HS ? ((HS.settings().layout || {}).pageSize) : 10) || 10;
    if ([5, 10, 20].includes(own)) return own;
    return [5, 10, 20].includes(def) ? def : 10;
  }
  function paintPager(total, size, page) {
    const pages = Math.max(1, Math.ceil(total / size) || 1);
    /* 한 페이지뿐이면 페이지 도구를 숨긴다(기능은 그대로 — 2페이지 이상일 때 나타난다) */
    const html = pages > 1 && (window.HU && HU.pagerHtml) ? HU.pagerHtml('board', total, size, page) : '';
    const top = $('pager-board-top');
    const bottom = $('pager-board-bottom');
    if (top) top.innerHTML = html;
    if (bottom) bottom.innerHTML = html;
  }
  function goPage(p) {
    state.page = Number(p) || 1;
    renderList();
    const el = $('panel-board');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function setPageSize(n) {
    const v = Number(n);
    if (![5, 10, 20].includes(v)) return;
    state.size = v;
    state.page = 1;
    renderList();
  }

  function renderList() {
    const box = $('boardList');
    if (!box) return;
    const list = state.posts.filter(matches);
    const total = list.length;
    const cnt = $('boardCount');
    if (cnt) {
      const label = state.filter === 'all' ? '전체' : ((CATS[state.filter] || {}).label || '전체');
      cnt.textContent = label + ' ' + total + '건';
    }
    paintCats();

    const size = boardPageSize();
    const pages = Math.max(1, Math.ceil(total / size) || 1);
    const page = Math.min(Math.max(1, state.page || 1), pages);
    state.page = page;
    paintPager(total, size, page);

    if (!total) {
      box.innerHTML = `<div class="bd-empty">
        <p>${state.q ? '검색 결과가 없습니다.' : '아직 등록된 글이 없습니다.'}</p>
        ${state.q ? '' : '<button type="button" onclick="HB.openWrite()" class="bd-btn">첫 글 쓰기</button>'}
      </div>`;
      return;
    }

    box.innerHTML = list.slice((page - 1) * size, page * size).map((p) => {
      const c = CATS[p.category] || { label: p.category };
      const pin = p.is_notice ? '<span class="bd-badge bd-badge-pin">고정</span>' : '';
      const ex = excerpt(p.content);
      return `<button type="button" onclick="HB.openPost('${p.id}')" class="bd-row${p.is_notice ? ' is-pin' : ''}">
        <span class="bd-row-head">
          <span class="bd-cat">${esc(c.label)}</span>
          ${pin}${answerBadge(p)}
        </span>
        <span class="bd-row-title">${esc(p.title)}</span>
        ${ex ? `<span class="bd-row-ex">${esc(ex)}</span>` : ''}
        <span class="bd-row-meta">
          <span class="bd-row-author">${esc(p.author_name)}${p.author_role ? ' · ' + esc(p.author_role) : ''}</span>
          <span>${esc(fmt(p.created_at).slice(0, 10))}</span>
          <span class="bd-meta-item">${ICON_EYE}${p.views}</span>
          <span class="bd-meta-item">${ICON_COMMENT}댓글 ${p.comment_count}</span>
        </span>
      </button>`;
    }).join('');
  }

  /* ---------------- detail ---------------- */
  async function openPost(id, silent) {
    const p = state.posts.find((x) => x.id === id) || state.current;
    if (!p) return;
    const samePost = !!(state.current && state.current.id === id);
    // 세션·역할 재확인으로 같은 글을 다시 열 때는 입력 중인 댓글 초안을 지우지 않는다.
    const snap = samePost ? captureCommentForm() : null;
    if (!samePost) clearTyped(BC_FIELDS);
    state.current = p;
    const m = $('boardDetailModal');
    if (!m) return;
    m.classList.remove('hidden');
    m.classList.add('flex');
    document.body.style.overflow = 'hidden';
    paintDetail(p);
    restoreCommentForm(snap);
    state.comments = [];
    paintComments(true);
    const c = await sb.from('hse_comments_public')
      .select('id,post_id,author_name,is_admin,content,created_at,is_guest,is_mine')
      .eq('post_id', id).order('created_at', { ascending: true });
    state.comments = c.data || [];
    paintComments();

    if (!silent) {
      try {
        const { data } = await sb.rpc('increment_hse_post_views', { p_post_id: id });
        if (typeof data === 'number') {
          p.views = data;
          const v = $('bdViews');
          if (v) v.textContent = '조회 ' + data;
          const inList = state.posts.find((x) => x.id === id);
          if (inList) { inList.views = data; renderList(); }
        }
      } catch (e) { /* 조회수 실패는 무시 */ }
    }
  }

  function paintDetail(p) {
    const c = CATS[p.category] || { label: p.category };
    const catEl = $('bdCat');
    if (catEl) { catEl.textContent = c.label; catEl.className = 'bd-cat'; }
    const pinEl = $('bdPin');
    if (pinEl) pinEl.classList.toggle('hidden', !p.is_notice);
    const ansEl = $('bdAnswer');
    if (ansEl) {
      if (p.category === 'qna') {
        const done = p.comment_count > 0;
        ansEl.textContent = done ? '답변 완료' : '답변 대기';
        ansEl.className = 'bd-badge ' + (done ? 'bd-badge-done' : 'bd-badge-wait');
      } else {
        ansEl.textContent = '';
        ansEl.className = 'bd-badge hidden';
      }
    }
    $('bdTitle').textContent = p.title;
    $('bdMeta').innerHTML = `<b>${esc(p.author_name)}</b>`
      + (p.author_role ? ` · ${esc(p.author_role)}` : '')
      + ` · ${esc(fmt(p.created_at))}`;
    $('bdViews').textContent = '조회 ' + p.views;
    $('bdContent').innerHTML = nl2br(p.content);

    // 첨부 사진
    const imgs = Array.isArray(p.image_urls) ? p.image_urls.filter(Boolean) : [];
    const imgBox = $('bdImages');
    if (imgBox) {
      imgBox.innerHTML = imgs.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">
          <img src="${esc(u)}" alt="첨부 사진 ${i + 1}" loading="lazy">
        </a>`).join('');
      imgBox.classList.toggle('hidden', !imgs.length);
    }

    // 수정·삭제 버튼 노출 규칙
    const canEdit = p.is_mine || state.isAdmin || p.has_guest_password;
    const edit = $('bdEdit');
    if (edit) {
      edit.classList.toggle('hidden', !canEdit);
      edit.textContent = (p.is_mine || state.isAdmin) ? '수정' : '비밀번호로 수정';
    }
    const canDelete = p.is_mine || state.isAdmin || p.has_guest_password;
    const del = $('bdDelete');
    del.classList.toggle('hidden', !canDelete);
    del.textContent = (p.is_mine || state.isAdmin) ? '삭제' : '비밀번호로 삭제';

    // 댓글 입력 영역
    paintCommentForm(p);
  }

  function paintCommentForm(p) {
    const box = $('bdCommentForm');
    if (!box) return;
    const freeGuest = p.category === 'free' && !state.session;
    const loading = roleLoading();
    if (state.session && !loading) {
      if (roleUnknown()) {
        box.innerHTML = `<div class="bd-hintbox" data-tone="info">
          <b>회원 권한을 확인하지 못했습니다.</b> 잠시 후 다시 시도해 주세요.
          <button type="button" onclick="HB.refreshRole()">권한 다시 확인</button></div>`;
        return;
      }
      if (!canWrite()) {
        box.innerHTML = `<div class="bd-hintbox" data-tone="info">
          ${state.role === 'suspended'
            ? '<b>이용이 정지된 계정입니다.</b> 댓글을 쓸 수 없습니다.'
            : '<b>가입 승인 대기 중입니다.</b> 승인 후 바로 댓글을 쓸 수 있습니다.'}</div>`;
        return;
      }
    }
    if (state.session) {
      /* 역할 확인 중에도 입력은 미리 해 둘 수 있게 두고, 등록 버튼만 잠근다.
         확인이 끝나면 다시 그려지면서 입력한 값은 그대로 살아난다. */
      const status = loading
        ? `<p id="bcRoleStatus" class="bd-help" style="margin-top:8px"><span class="bd-spin"></span>회원 권한 확인 중입니다. 확인이 끝나면 바로 등록할 수 있습니다.</p>`
        : '';
      box.innerHTML = `
        <div class="bd-form">
          <div class="bd-form-head">
            <p class="bd-form-t">댓글 남기기${state.isAdmin ? ' · 관리자' : ''}</p>
            <div class="bd-form-side">
              <input id="bcName" value="${esc(defaultNick())}" placeholder="닉네임 (실명 대신 별명)" class="bd-input bd-input-name" />
              <p id="bcNameNote" class="bd-help">게시판에 공개됩니다 · 실명 대신 별명을 권장합니다</p>
            </div>
          </div>
          <textarea id="bcContent" rows="2" placeholder="현장 경험이나 답변을 남겨 주세요." class="bd-input"></textarea>
          ${status}
          <div class="bd-form-foot">
            <button type="button" id="bcSubmit" onclick="HB.submitComment()"${loading ? ' disabled aria-disabled="true"' : ''} class="bd-btn-submit">댓글 등록</button>
          </div>
        </div>`;
    } else if (freeGuest) {
      box.innerHTML = `
        <div class="bd-form">
          <p class="bd-form-t">게스트 댓글 (닉네임 + 비밀번호)</p>
          <div class="bd-grid2">
            <input id="bcName" value="${esc(defaultNick())}" placeholder="닉네임 (실명 대신 별명)" class="bd-input" />
            <input id="bcPass" type="text" style="-webkit-text-security:disc" class="hse-secret-mask bd-input" inputmode="numeric" autocomplete="off" name="hse-comment-pin" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other" placeholder="비밀번호 4자리 이상" />
          </div>
          <p id="bcNameNote" class="bd-help">게시판에 공개됩니다 · 실명 대신 별명을 권장합니다</p>
          <textarea id="bcContent" rows="2" placeholder="댓글 내용" class="bd-input" style="margin-top:8px"></textarea>
          <div class="bd-form-foot">
            <button type="button" id="bcSubmit" onclick="HB.submitComment()" class="bd-btn-submit">댓글 등록</button>
          </div>
        </div>`;
    } else {
      box.innerHTML = `
        <div class="bd-form bd-loginrow">
          <p class="bd-form-t">이 글의 댓글은 로그인 후 작성할 수 있습니다.</p>
          <div class="bd-form-actions">
            <button type="button" onclick="HB.kakaoLogin()" class="bd-btn bd-btn-sm">카카오로 로그인</button>
            <button type="button" onclick="HB.openAuth('login')" class="bd-btn bd-btn-line bd-btn-sm">이메일 로그인</button>
          </div>
        </div>`;
    }
  }

  function paintComments(loading) {
    const box = $('bdComments');
    if (!box) return;
    const n = $('bdCommentCount');
    if (n) n.textContent = state.comments.length;
    if (loading) { box.innerHTML = `<p class="bd-c-empty">댓글을 불러오는 중…</p>`; return; }
    if (!state.comments.length) { box.innerHTML = `<p class="bd-c-empty">첫 댓글을 남겨 주세요.</p>`; return; }
    box.innerHTML = state.comments.map((c) => {
      const canDel = c.is_mine || state.isAdmin || (state.current && state.current.category === 'free' && !state.session);
      return `<div class="bd-c">
        <div class="bd-c-head">
          <span class="bd-c-name">${esc(c.author_name)}</span>
          ${c.is_admin ? '<span class="bd-badge bd-badge-done">관리자</span>' : ''}
          <span class="bd-c-time">${esc(ago(c.created_at))}</span>
          ${canDel ? `<button type="button" onclick="HB.deleteComment('${c.id}')" class="bd-c-del">${c.is_mine || state.isAdmin ? '삭제' : '비번삭제'}</button>` : ''}
        </div>
        <p class="bd-c-body">${esc(c.content)}</p>
      </div>`;
    }).join('');
  }

  function closeDetail() {
    const m = $('boardDetailModal');
    if (!m) return;
    m.classList.add('hidden');
    m.classList.remove('flex');
    document.body.style.overflow = '';
    state.current = null;
    clearTyped(BC_FIELDS);   // 닫으면 초안도 버린다(다음에 열 때는 새로 시작)
  }

  /* ---------------- comments ---------------- */
  async function submitComment() {
    const p = state.current;
    if (!p) return;
    const name = ($('bcName') && $('bcName').value || '').trim();
    const content = ($('bcContent') && $('bcContent').value || '').trim();
    if (!name) return toast('닉네임을 입력해 주세요.', 'warn');
    if (!content) return toast('댓글 내용을 입력해 주세요.', 'warn');

    if (state.session) {
      if (roleLoading()) return toast('회원 권한을 확인 중입니다. 잠시 후 다시 등록해 주세요.', 'warn');
      if (roleUnknown()) return toast('회원 권한을 확인하지 못했습니다. 새로고침 후 다시 시도해 주세요.', 'warn');
      if (!canWrite()) {
        return toast(state.role === 'suspended' ? '이용이 정지된 계정이라 댓글을 쓸 수 없습니다.' : '가입 승인 대기 중입니다. 승인 후 댓글을 쓸 수 있습니다.', 'warn');
      }
      const { error } = await sb.from('hse_comments').insert({
        post_id: p.id, author_name: name, content: content,
        is_admin: state.isAdmin, user_id: state.session.user.id
      });
      if (error) return toast(errMsg(error, '댓글 등록에 실패했습니다.'), 'error');
    } else {
      const pass = ($('bcPass') && $('bcPass').value || '').trim();
      if (pass.length < 4) return toast('댓글 비밀번호는 4자리 이상 입력해 주세요.', 'warn');
      const { error } = await sb.rpc('create_hse_free_comment', {
        p_post_id: p.id, p_author_name: name, p_content: content, p_password: pass
      });
      if (error) return toast(errMsg(error, '댓글 등록에 실패했습니다.'), 'error');
    }
    // INSERT가 실제로 성공한 뒤에만 게스트 닉네임을 저장한다(실패 시 저장 안 함)
    if (!state.session) setNick(name);
    toast('댓글을 등록했습니다.', 'ok');
    const c = await sb.from('hse_comments_public')
      .select('id,post_id,author_name,is_admin,content,created_at,is_guest,is_mine')
      .eq('post_id', p.id).order('created_at', { ascending: true });
    state.comments = c.data || [];
    paintComments();
    clearTyped(BC_FIELDS);   // 등록한 내용은 남기지 않는다(닉네임은 게스트일 때만 저장된 값으로 다시 채워진다)
    paintCommentForm(p);
    await refreshCounts();
  }

  async function deleteComment(id) {
    const p = state.current;
    let done = false;
    if (state.session) {
      const { error } = await sb.from('hse_comments').delete().eq('id', id);
      if (!error) done = true;
      else if (!/permission|row-level/i.test(error.message || '')) return toast(errMsg(error), 'error');
    }
    if (!done) {
      const pw = window.prompt('댓글 비밀번호를 입력해 주세요. (관리자는 관리자 코드)');
      if (pw == null) return;
      const { error } = await sb.rpc('delete_hse_comment', { p_comment_id: id, p_password: pw.trim() });
      if (error) return toast(errMsg(error, '비밀번호가 일치하지 않습니다.'), 'error');
    }
    toast('댓글을 삭제했습니다.', 'ok');
    const c = await sb.from('hse_comments_public')
      .select('id,post_id,author_name,is_admin,content,created_at,is_guest,is_mine')
      .eq('post_id', p.id).order('created_at', { ascending: true });
    state.comments = c.data || [];
    paintComments();
    await refreshCounts();
  }

  /* ---------------- delete post ---------------- */
  async function deletePost() {
    const p = state.current;
    if (!p) return;
    if (!window.confirm('이 글을 삭제하시겠습니까? 삭제 후에는 되돌릴 수 없습니다.')) return;

    let done = false;
    if (state.session && (p.is_mine || state.isAdmin)) {
      const { error } = await sb.from('hse_posts').delete().eq('id', p.id);
      if (!error) done = true;
      else if (!/permission|row-level/i.test(error.message || '')) return toast(errMsg(error), 'error');
    }
    if (!done) {
      const pw = window.prompt(p.has_guest_password ? '작성 시 입력한 비밀번호를 입력해 주세요.' : '관리자 코드를 입력해 주세요.');
      if (pw == null) return;
      const { error } = await sb.rpc('delete_hse_post', { p_post_id: p.id, p_password: pw.trim() });
      if (error) return toast(errMsg(error, '비밀번호가 일치하지 않습니다.'), 'error');
    }

    // 실제로 사라졌는지 확인
    const { data } = await sb.from('hse_posts_public').select('id').eq('id', p.id);
    if (data && data.length) {
      return toast('삭제 권한이 없습니다. 본인 글 또는 관리자만 삭제할 수 있습니다.', 'error');
    }
    toast('글을 삭제했습니다.', 'ok');
    closeDetail();
    await loadPosts();
  }

  async function refreshCounts() {
    const { data } = await sb.from('hse_posts_public').select('id,comment_count,views,is_notice,category,title,content,author_name,author_role,created_at,is_guest,has_guest_password,is_mine,image_urls');
    if (data) {
      state.posts = data.sort((a, b) => (b.is_notice - a.is_notice) || (new Date(b.created_at) - new Date(a.created_at)));
      renderList();
    }
  }

  /* ---------------- auth (3단계: 공통 모듈 위임) ----------------
     예전에는 이 안에 로그인 모달·카카오·매직링크가 모두 있었다. 그래서 로그인하면
     무조건 게시판으로 튕겼다. 지금은 js/auth.js(HSEAuth)가 전 페이지 공통으로 맡고,
     게시판의 기존 호출(HB.openAuth 등)은 그대로 동작하도록 얇게 연결만 한다. */
  function Auth() { return window.HSEAuth || null; }
  function openAuth(mode) { const a = Auth(); if (a) return a.open(mode || 'login'); }
  function closeAuth() { const a = Auth(); if (a) return a.close(); }
  function setAuthTab(t) { const a = Auth(); if (a) return a.setTab(t); }
  function submitAuth() { const a = Auth(); if (a) return a.submit(); }
  function sendMagicLink() { const a = Auth(); if (a) return a.magic(); }
  async function kakaoLogin() { const a = Auth(); if (a) return a.kakao(); }
  async function logout() {
    const a = Auth();
    if (a) return a.logout();
    if (sb) await sb.auth.signOut();
    state.session = null; state.role = null; state.roleUser = null; state.roleReady = true;
    state.isAdmin = false; state.isSuper = false;
    rerenderAuthUi(); dispatchRole();
  }
  function authMsg() { /* 공통 모듈이 메시지를 그린다 */ }
  function setBusy() { /* 공통 모듈이 버튼 상태를 맡는다 */ }

  /* ---------------- write modal ---------------- */
  function openWrite(cat, post) {
    const m = $('writeModal');
    if (!m) return;
    purgeLegacyNick();
    clearTyped(WRITE_FIELDS);   // 새로 열면 지난번 입력 표시는 지운다(기본값을 다시 계산하기 위해)
    state.editing = post || null;
    state.images = (post && Array.isArray(post.image_urls)) ? post.image_urls.map((u) => ({ url: u })) : [];
    m.classList.remove('hidden');
    m.classList.add('flex');
    document.body.style.overflow = 'hidden';
    const first = cat || (post && post.category) || (state.filter === 'all' ? (state.session ? 'qna' : 'free') : state.filter);
    const titleEl = $('writeTitle');
    if (titleEl) titleEl.textContent = post ? '글 수정' : '새 글 쓰기';
    const submitEl = $('wSubmit');
    if (submitEl) submitEl.textContent = post ? '수정 저장' : '등록';
    $('wTitle').value = post ? (post.title || '') : '';
    $('wContent').value = post ? (post.content || '') : '';
    /* 수정 모달: update_hse_post RPC는 author_name을 바꾸지 않는다.
       입력칸을 읽기 전용으로 두어 "바뀐 이름이 글에는 반영되지 않고 기기에만 저장되는" 일을 막는다. */
    const nameEl = $('wName');
    if (nameEl) {
      nameEl.value = post ? (post.author_name || '') : defaultNick();
      nameEl.readOnly = !!post;
      nameEl.setAttribute('aria-readonly', post ? 'true' : 'false');
      nameEl.classList.toggle('is-locked', !!post);
      nameEl.title = post ? '작성자 닉네임은 수정할 수 없습니다.' : '';
    }
    const lockEl = $('wNameLock');
    if (lockEl) lockEl.classList.toggle('hidden', !post);
    $('wRole').value = post ? (post.author_role || '') : '';
    $('wPass').value = '';
    $('wAdmin').value = '';
    setWriteCat(first);
    if (post) {
      const radio = document.querySelector(`input[name="wcat"][value="${post.category}"]`);
      if (radio) radio.checked = true;
      refreshWriteHints();
    }
    renderImagePreview();
  }

  /* 글 상세 → 수정 모달 */
  function openEdit() {
    const p = state.current;
    if (!p) return;
    const post = Object.assign({}, p);
    closeDetail();
    openWrite(post.category, post);
  }
  function closeWrite() {
    const m = $('writeModal');
    if (!m) return;
    state.editing = null;
    state.images = [];
    renderImagePreview();
    const t = $('writeTitle'); if (t) t.textContent = '새 글 쓰기';
    const sb2 = $('wSubmit'); if (sb2) sb2.textContent = '등록';
    m.classList.add('hidden');
    m.classList.remove('flex');
    if (($('boardDetailModal') ? $('boardDetailModal').classList.contains('hidden') : true) &&
        ($('authModal') ? $('authModal').classList.contains('hidden') : true)) {
      document.body.style.overflow = '';
    }
  }
  function writeCat() {
    const v = document.querySelector('input[name="wcat"]:checked');
    return v ? v.value : 'free';
  }
  function setWriteCat(cat) {
    const el = document.querySelector(`input[name="wcat"][value="${cat}"]`);
    if (el) el.checked = true;
    refreshWriteHints();
  }
  /* (구) 호출부 호환 — 실제 구현은 refreshWriteHints */
  function renderWriteHints() {
    refreshWriteHints();
  }

  function refreshWriteHints() {
    if (!$('writeModal')) return;
    const cat = writeCat();
    const logged = !!state.session;
    const loading = roleLoading();
    const unknown = roleUnknown();
    const blocked = logged && (state.role === 'pending' || state.role === 'suspended');

    // 비밀번호(게스트 자유게시판)
    const passRow = $('wPassRow');
    passRow.classList.toggle('hidden', !(cat === 'free' && !logged));

    // 관리자 코드
    const adminRow = $('wAdminRow');
    adminRow.classList.toggle('hidden', cat !== 'notice');

    // 로그인 필요 · 권한 확인 중 · 승인대기 안내
    const hint = $('wHint');
    const needLogin = (cat === 'qna' || cat === 'case') && !logged;
    const showHint = needLogin || blocked || loading || unknown;
    hint.className = 'bd-hintbox' + (showHint ? '' : ' hidden');
    hint.setAttribute('data-tone', loading || needLogin ? 'info' : 'plain');
    if (loading) {
      hint.innerHTML = '<p><b>회원 권한 확인 중입니다.</b></p>'
        + '<p>회원 등급을 확인하고 있습니다. 확인이 끝나면 이 화면에서 바로 등록할 수 있습니다. 입력한 내용은 그대로 남습니다.</p>';
    } else if (unknown) {
      hint.innerHTML = '<p><b>회원 권한을 확인하지 못했습니다.</b></p>'
        + '<p>잠시 후 다시 시도해 주세요. <button type="button" onclick="HB.refreshRole()">권한 다시 확인</button></p>';
    } else if (blocked) {
      hint.innerHTML = state.role === 'suspended'
        ? '<p><b>이용이 정지된 계정입니다.</b></p><p>글·댓글 작성이 제한됩니다. 문의는 사이트 운영자에게 남겨 주세요.</p>'
        : '<p><b>가입 승인 대기 중입니다.</b></p><p>최고 관리자가 승인하면 글을 쓸 수 있습니다. 승인되면 이 화면에서 바로 작성할 수 있습니다.</p>';
    } else if (needLogin) {
      hint.innerHTML = `<p><b>이 카테고리는 로그인이 필요합니다.</b></p>
        <p>실무 Q&amp;A·현장 사례는 로그인 후 작성합니다. 카카오 계정으로 바로 로그인할 수 있습니다.</p>
        <div class="bd-hint-actions">
          <button type="button" onclick="HB.closeWrite(); HB.kakaoLogin()" class="bd-btn bd-btn-sm">카카오로 로그인</button>
          <button type="button" onclick="HB.closeWrite(); HB.openAuth('login')" class="bd-btn bd-btn-line bd-btn-sm">이메일 로그인 / 회원가입</button>
        </div>`;
    } else {
      hint.innerHTML = '';
    }

    const submit = $('wSubmit');
    submit.disabled = needLogin || blocked || loading || unknown;
    submit.className = 'bd-btn-primary';

    // 안내 문구
    const note = $('wNote');
    if (cat === 'notice') {
      note.textContent = state.isAdmin
        ? '관리자 계정으로 로그인되어 있습니다. 공지·칼럼이 목록 상단에 고정됩니다.'
        : '공지·칼럼은 운영진만 작성합니다. 관리자 코드가 필요합니다.';
    } else if (cat === 'free') {
      note.textContent = logged
        ? '로그인 상태로 작성합니다. 본인 계정으로 삭제할 수 있습니다.'
        : '로그인 없이 게스트로 작성합니다. 삭제 비밀번호(4자리 이상)를 꼭 기억해 주세요.';
    } else if (cat === 'qna') {
      note.textContent = '실무 질문과 답변을 남기는 공간입니다. 로그인 계정으로 작성·삭제됩니다.';
    } else {
      note.textContent = '개선 사례·아차사고·점검 노하우를 공유해 주세요. 로그인 계정으로 작성·삭제됩니다.';
    }
    const p = $('wPassHelp');
    if (p) p.classList.toggle('hidden', !(cat === 'free' && !logged));

    // 사진 첨부: board-images insert 정책은 글쓰기 권한(canWrite())이 있는 회원만 허용한다.
    // 비회원·승인 대기·정지·권한 확인 중·권한 확인 실패는 사진 선택과 업로드를 모두 잠그고,
    // 지금 상태에 맞는 사유를 먼저 보여 준다. 승인된 회원(member·admin·super_admin)만 열린다.
    const canPhoto = canWrite();
    const imgInput = $('wImages');
    if (imgInput) imgInput.disabled = !canPhoto;
    const pickBtn = $('wPickBtn');
    if (pickBtn) {
      pickBtn.disabled = !canPhoto;
      pickBtn.className = 'bd-pick';
    }
    const photoHint = $('wImageHint');
    if (photoHint) {
      photoHint.classList.toggle('hidden', canPhoto);
      if (!canPhoto) {
        if (loading) {
          photoHint.innerHTML = '사진 첨부는 <b>회원 권한 확인</b>이 끝나면 사용할 수 있습니다.';
        } else if (unknown) {
          photoHint.innerHTML = '회원 권한을 확인하지 못해 사진을 첨부할 수 없습니다. '
            + '<button type="button" onclick="HB.refreshRole()">권한 다시 확인</button> 후 첨부해 주세요.';
        } else if (state.role === 'pending') {
          photoHint.innerHTML = '사진 첨부는 <b>가입 승인 대기</b> 중에는 사용할 수 없습니다. 최고 관리자가 승인하면 이 화면에서 바로 첨부할 수 있습니다.';
        } else if (state.role === 'suspended') {
          photoHint.innerHTML = '<b>이용이 정지된 계정</b>은 사진을 첨부할 수 없습니다. 문의는 사이트 운영자에게 남겨 주세요.';
        } else if (logged) {
          photoHint.innerHTML = '사진 첨부는 <b>글쓰기 권한이 있는 회원</b>만 사용할 수 있습니다.';
        } else {
          photoHint.innerHTML = '사진 첨부는 <b>로그인 후</b> 사용할 수 있습니다. '
            + '<button type="button" onclick="HB.closeWrite(); HB.openAuth(\'login\')">이메일 로그인</button> · '
            + '<button type="button" onclick="HB.closeWrite(); HB.kakaoLogin()">카카오 로그인</button>';
        }
      } else {
        photoHint.innerHTML = '';
      }
    }
  }

  /* ---------------- 사진 첨부 (Supabase Storage: board-images) ---------------- */
  const IMG_MAX = 5;
  const IMG_BYTES = 5 * 1024 * 1024;

  /* 사진 첨부가 막힌 사유 — 지금 상태에 맞는 안내 문구(허용이면 null) */
  function photoBlockMsg() {
    if (!state.session) return '사진 첨부는 로그인 후 사용할 수 있습니다.';
    if (roleLoading()) return '회원 권한을 확인 중입니다. 잠시 후 다시 시도해 주세요.';
    if (roleUnknown()) return '회원 권한을 확인하지 못해 사진을 첨부할 수 없습니다. 권한을 다시 확인해 주세요.';
    if (state.role === 'pending') return '가입 승인 대기 중에는 사진을 첨부할 수 없습니다.';
    if (state.role === 'suspended') return '이용이 정지된 계정은 사진을 첨부할 수 없습니다.';
    if (!canWrite()) return '사진 첨부는 글쓰기 권한이 있는 회원만 사용할 수 있습니다.';
    return null;
  }

  function pickImages() {
    const blocked = photoBlockMsg();
    if (blocked) return toast(blocked, 'warn');
    const el = $('wImages');
    if (el && !el.disabled) el.click();
  }

  async function uploadImage(file) {
    const blocked = photoBlockMsg();
    if (blocked) throw new Error(blocked);
    const ext = (String(file.name || '').split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const uid = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now() + '-' + Math.random().toString(36).slice(2));
    const path = `posts/${new Date().toISOString().slice(0, 10)}/${uid}.${ext}`;
    const { error } = await sb.storage.from('board-images').upload(path, file, {
      cacheControl: '31536000', contentType: file.type || 'image/jpeg', upsert: false
    });
    if (error) throw error;
    const { data } = sb.storage.from('board-images').getPublicUrl(path);
    return data.publicUrl;
  }

  async function onImagesPicked(e) {
    // 비회원·승인 대기·정지·권한 확인 중·확인 실패는 저장소 업로드 권한이 없다
    const blocked = photoBlockMsg();
    if (blocked) {
      const guard = e && e.target;
      if (guard) guard.value = '';
      return toast(blocked, 'warn');
    }
    const input = e && e.target;
    const files = Array.from((input && input.files) || []);
    if (input) input.value = '';
    if (!files.length) return;
    const room = IMG_MAX - state.images.length;
    if (room <= 0) return toast('사진은 최대 ' + IMG_MAX + '장까지 첨부할 수 있습니다.', 'warn');
    const list = files.slice(0, room);
    if (files.length > room) toast('사진은 최대 ' + IMG_MAX + '장까지 첨부됩니다.', 'warn');
    const status = $('wImageStatus');
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!/^image\//.test(f.type || '')) { toast('이미지 파일만 첨부할 수 있습니다: ' + f.name, 'warn'); continue; }
      if (f.size > IMG_BYTES) { toast('5MB 이하 이미지만 첨부할 수 있습니다: ' + f.name, 'warn'); continue; }
      if (status) status.textContent = `업로드 중… (${i + 1}/${list.length})`;
      try {
        const url = await uploadImage(f);
        state.images.push({ url, name: f.name });
        renderImagePreview();
      } catch (err) {
        toast(errMsg(err, '사진 업로드에 실패했습니다.'), 'error');
      }
    }
    if (status) status.textContent = state.images.length ? `${state.images.length}/${IMG_MAX}장 첨부됨` : '';
  }

  function removeImage(i) {
    state.images.splice(i, 1);
    renderImagePreview();
  }

  function renderImagePreview() {
    const box = $('wImagePreview');
    if (!box) return;
    box.innerHTML = state.images.map((im, i) => `<div>
        <img src="${esc(im.url)}" alt="첨부 사진 ${i + 1}">
        <button type="button" onclick="HB.removeImage(${i})" aria-label="사진 삭제">×</button>
      </div>`).join('');
    const status = $('wImageStatus');
    if (status && !/업로드 중/.test(status.textContent || '')) {
      status.textContent = state.images.length ? `${state.images.length}/${IMG_MAX}장 첨부됨` : '';
    }
  }

  async function submitPost() {
    const cat = writeCat();
    const title = ($('wTitle').value || '').trim();
    const content = ($('wContent').value || '').trim();
    const name = ($('wName').value || '').trim();
    const role = ($('wRole').value || '').trim();
    if (state.session && !state.editing) {
      if (roleLoading()) return toast('회원 권한을 확인 중입니다. 잠시 후 다시 등록해 주세요.', 'warn');
      if (roleUnknown()) return toast('회원 권한을 확인하지 못했습니다. 새로고침 후 다시 시도해 주세요.', 'warn');
      if (!canWrite()) {
        return toast(state.role === 'suspended' ? '이용이 정지된 계정입니다. 글을 쓸 수 없습니다.' : '가입 승인 대기 중입니다. 최고 관리자 승인 후 글을 쓸 수 있습니다.', 'warn');
      }
    }
    if (title.length < 2) return toast('제목을 2자 이상 입력해 주세요.', 'warn');
    if (!content) return toast('내용을 입력해 주세요.', 'warn');
    if (!name) return toast('닉네임을 입력해 주세요.', 'warn');

    const btn = $('wSubmit');
    const old = btn.textContent;
    const images = state.images.map((x) => x.url);

    /* 수정 저장 */
    if (state.editing) {
      const post = state.editing;
      const needsAdminCode = post.category === 'notice' && !state.isAdmin;
      const needsGuestPass = post.has_guest_password && !post.is_mine && !state.isAdmin;
      let pass = null;
      if (needsAdminCode) pass = window.prompt('공지·칼럼 수정에는 관리자 코드가 필요합니다. 코드를 입력해 주세요.');
      else if (needsGuestPass) pass = window.prompt('작성 시 입력한 비밀번호를 입력해 주세요.');
      if ((needsAdminCode || needsGuestPass) && (pass == null || !pass.trim())) return;
      btn.disabled = true; btn.textContent = '저장 중…';
      try {
        const { error } = await sb.rpc('update_hse_post', {
          p_post_id: post.id, p_title: title, p_content: content,
          p_category: cat, p_image_urls: images, p_password: pass ? pass.trim() : null
        });
        if (error) return toast(errMsg(error, '수정에 실패했습니다.'), 'error');
        toast('글을 수정했습니다.', 'ok');
        const id = post.id;
        closeWrite();
        await loadPosts();
        await openPost(id, true);
      } finally {
        btn.disabled = false; btn.textContent = old;
      }
      return;
    }

    btn.disabled = true; btn.textContent = '등록 중…';
    try {
      if (cat === 'notice') {
        const code = ($('wAdmin').value || '').trim();
        if (!state.isAdmin && !code) return toast('관리자 코드를 입력해 주세요.', 'warn');
        const { error } = await sb.rpc('create_hse_notice', {
          p_title: title, p_content: content, p_author_name: name,
          p_author_role: role || '운영자', p_admin_code: code || null, p_image_urls: images
        });
        if (error) return toast(errMsg(error, '공지 등록에 실패했습니다.'), 'error');
      } else if (cat === 'free' && !state.session) {
        const pass = ($('wPass').value || '').trim();
        if (pass.length < 4) return toast('삭제 비밀번호는 4자리 이상 입력해 주세요.', 'warn');
        const { error } = await sb.rpc('create_hse_free_post', {
          p_title: title, p_content: content, p_author_name: name,
          p_author_role: role || null, p_password: pass, p_image_urls: images
        });
        if (error) return toast(errMsg(error, '글 등록에 실패했습니다.'), 'error');
      } else {
        if (!state.session) { closeWrite(); return openAuth('login'); }
        const { error } = await sb.from('hse_posts').insert({
          category: cat, is_notice: false, title: title, content: content,
          author_name: name, author_role: role || null, user_id: state.session.user.id,
          image_urls: images
        });
        if (error) return toast(errMsg(error, '글 등록에 실패했습니다.'), 'error');
      }
      // 등록(INSERT/RPC)이 성공한 뒤에만 게스트 닉네임을 저장한다(실패 시 저장 안 함)
      if (!state.session) setNick(name);
      toast('글을 등록했습니다.', 'ok');
      closeWrite();
      state.filter = 'all';
      paintCats();
      await loadPosts();
      if (window.HU && HU.go) HU.go('board');
    } finally {
      btn.disabled = false; btn.textContent = old;
    }
  }

  /* ---------------- bind ---------------- */
  function bindUi() {
    const s = $('boardSearch');
    if (s) {
      s.addEventListener('input', (e) => onSearch(e.target.value));
      s.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        onSearch(s.value);
      });
    }
    document.querySelectorAll('input[name="wcat"]').forEach((el) => {
      el.addEventListener('change', refreshWriteHints);
    });
    // 사용자가 직접 입력한 필드 표시(재렌더링 때 이 값만 되돌린다)
    const track = (e) => { const t = e.target; if (t && t.id) markTyped(t.id); };
    document.addEventListener('input', track, true);
    document.addEventListener('change', track, true);
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if ($('writeModal') && !$('writeModal').classList.contains('hidden')) closeWrite();
      else if ($('authModal') && !$('authModal').classList.contains('hidden')) closeAuth();
      else if ($('boardDetailModal') && !$('boardDetailModal').classList.contains('hidden')) closeDetail();
    });
  }

  return {
    boot, openPost, closeDetail, setFilter, onSearch,
    openAuth, closeAuth, setAuthTab, submitAuth, sendMagicLink, logout, kakaoLogin,
    openWrite, closeWrite, setWriteCat, submitPost, openEdit,
    pickImages, onImagesPicked, removeImage,
    submitComment, deleteComment, deletePost, loadPosts,
    goPage, setPageSize,
    isAdmin: () => state.isAdmin,
    isSuper: () => state.isSuper,
    role: () => state.role,
    roleReady: () => state.roleReady,
    roleLoading: () => state.roleLoading,
    refreshRole: async () => { if (state.session) await loadRole(); },
    roleText,
    roleInfo,
    roleBadgeHtml,
    canWrite,
    rpc: async (name, args) => {
      if (!sb) return { data: null, error: new Error('게시판 모듈을 불러오지 못했습니다.') };
      try { return await sb.rpc(name, args || {}); } catch (e) { return { data: null, error: e }; }
    },
    session: () => state.session,
    sessionReady: () => state.sessionReady,
    client: () => sb,
    accessToken: () => (state.session && state.session.access_token) || null
  };
})();
window.HB = HB;
