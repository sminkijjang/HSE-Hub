/* ============================================================
   K-HSE Insight Hub — 관리자 모드
   · 관리자 인증: 관리자 이메일 로그인(hse_is_admin) 또는 관리자 코드
   · 설정은 Supabase public.site_settings (모든 방문자 읽기 / 관리자만 쓰기)에 저장
   · 화면 반영은 settings.js(HS) → index.html HU.applySettings
   · 2026-12-16 UI 개편: 딥네이비(#0d2142)·틸(#0b7a68) 포털 디자인 토큰(css/admin.css),
     이모지 대신 단색 SVG 아이콘, 카드형 설정 화면. 권한·저장 로직은 그대로.
   ============================================================ */
const HA = (function () {
  'use strict';

  const CAT_NAMES = { safety: '산업안전', env: '화관법/환경', psm: 'PSM', fire: '소방/위험물', global: '해외' };
  let unlocked = false;
  let adminCode = '';
  let draft = null;
  let tab = 'layout';
  let busy = false;
  let dataCache = null;
  /* 등급 기반 접근 제어 */
  let level = 'super';          // 'super' | 'admin' | 'none'
  let myRole = null;            // super_admin | admin | ...
  let approvalMode = 'auto';    // auto | manual
  let members = [];
  let membersLoaded = false;
  let membersLoading = false;
  let memberMsg = '';

  /* 단색 SVG 아이콘 — 이모지 대신 */
  const I = {
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.2 5.2l1.7 1.7M17.1 17.1l1.7 1.7M18.8 5.2l-1.7 1.7M6.9 17.1l-1.7 1.7"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 018 0v2.5M12 14.5v2.5"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v6c0 4.4-3 7.6-7 8-4-.4-7-3.6-7-8V6l7-3z"/><path d="M9.5 12l1.8 1.8L15 10"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.8h.01"/></svg>',
    layout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M3.5 9h17M9.5 9v11"/></svg>',
    menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
    content: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10v4a1 1 0 001 1h2l5 3V6L7 9H5a1 1 0 00-1 1z"/><path d="M16 9a4 4 0 010 6"/></svg>',
    agent: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg>',
    members: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 20c.7-3.2 2.9-4.8 5.5-4.8s4.8 1.6 5.5 4.8"/><path d="M16.5 6.2a3 3 0 010 5.6M17.5 15.4c1.7.5 2.8 1.9 3.2 4.1"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l.8 12a1.5 1.5 0 001.5 1.4h6.4a1.5 1.5 0 001.5-1.4L17.5 7"/><path d="M10 11v5M14 11v5"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 5v6h-6"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
  };

  const $ = (id) => document.getElementById(id);
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function msg(text, type) {
    const el = $('adminMsg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'adm-msg' + (type === 'error' ? ' is-error' : type === 'ok' ? ' is-ok' : type === 'warn' ? ' is-warn' : '');
  }

  /* ---------------- modal ---------------- */
  function modalHtml() {
    return `<div id="adminModal" class="hidden" role="dialog" aria-modal="true" aria-labelledby="adminTitle" onclick="if(event.target===this)HA.close()">
  <div class="adm-card">
    <div class="adm-head">
      <span class="adm-head-mark" aria-hidden="true">${I.gear}</span>
      <div class="adm-head-text">
        <h2 id="adminTitle">관리자 모드</h2>
        <p>레이아웃·메뉴·콘텐츠·회원 설정 — 저장하면 모든 방문자 화면에 반영됩니다.</p>
      </div>
      <button type="button" onclick="HA.close()" class="adm-x" aria-label="닫기">${I.x}</button>
    </div>

    <div id="adminLocked" class="adm-locked">
      <span class="adm-lock-ico" aria-hidden="true">${I.lock}</span>
      <h3>관리자 인증</h3>
      <p class="adm-lead">관리자 모드는 <b>최고 관리자(👑) 계정으로 로그인</b>한 뒤 열 수 있습니다. 로그인한 세션으로만 관리자 기능이 실행됩니다.</p>
      <div class="adm-lock-alt">
        <button type="button" onclick="HA.emailLogin()" class="adm-btn adm-btn--primary adm-btn--sm">최고 관리자 계정으로 로그인</button>
        <button type="button" onclick="HA.checkSession()" class="adm-btn adm-btn--sm adm-btn--ghost">로그인했으면 확인</button>
      </div>
      <div class="adm-lockrow">
        <input id="adminCode" type="text" autocomplete="off" name="hse-admin-code" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other" style="-webkit-text-security:disc" class="hse-secret-mask adm-input" placeholder="관리자 코드(로그인 후 선택)" aria-label="관리자 코드"
               onkeydown="if(event.key==='Enter')HA.tryUnlock()">
        <button type="button" onclick="HA.tryUnlock()" class="adm-btn">잠금 해제</button>
      </div>
      <div id="adminMsg" class="adm-msg">관리자 코드는 로그인 후 두 번째 확인 수단입니다. (게시판 공지 작성 코드와 같습니다)</div>
    </div>

    <div id="adminRestricted" class="adm-restricted hidden">
      <div class="adm-callout">
        <span class="adm-callout-ico" aria-hidden="true">${I.shield}</span>
        <div>
          <h3>운영 관리자 계정입니다</h3>
          <p>운영 관리자는 <b>공지사항 작성</b>과 <b>게시글·댓글 관리(수정·삭제)</b>를 맡습니다.<br>사이트 레이아웃·테마·메뉴 설정과 <b>회원·관리자 등급 변경</b>은 <b>최고 관리자</b> 전용입니다.</p>
          <button type="button" onclick="HA.close(); if(window.HU)HU.go('board')" class="adm-btn adm-btn--primary">게시판에서 공지·게시글 관리하기</button>
        </div>
      </div>
    </div>

    <div id="adminEditor" class="adm-editor hidden">
      <div class="adm-tabs" role="tablist" aria-label="관리자 설정 탭">
        <button type="button" role="tab" data-atab="layout" onclick="HA.setTab('layout')" class="adm-tab" aria-selected="true">${I.layout}<span>레이아웃</span></button>
        <button type="button" role="tab" data-atab="menu" onclick="HA.setTab('menu')" class="adm-tab" aria-selected="false">${I.menu}<span>메뉴·탭</span></button>
        <button type="button" role="tab" data-atab="content" onclick="HA.setTab('content')" class="adm-tab" aria-selected="false">${I.content}<span>콘텐츠·티커</span></button>
        <button type="button" role="tab" data-atab="agent" onclick="HA.setTab('agent')" class="adm-tab" aria-selected="false">${I.agent}<span>AI 에이전트</span></button>
        <button type="button" role="tab" data-atab="members" onclick="HA.setTab('members')" class="adm-tab" aria-selected="false">${I.members}<span>회원·등급 관리</span></button>
      </div>
      <div id="adminBody" class="adm-body"></div>
      <div class="adm-foot admin-foot">
        <div id="adminMsg2" class="adm-foot-msg">저장하면 새로고침·다른 기기에서도 동일하게 적용됩니다.</div>
        <div class="adm-foot-btns">
          <button type="button" onclick="HA.resetAll()" class="adm-btn adm-btn--danger">기본값 복원</button>
          <button type="button" id="adminSaveBtn" onclick="HA.save()" class="adm-btn adm-btn--primary">저장</button>
        </div>
      </div>
    </div>
  </div>
</div>`;
  }

  function ensureDom() {
    if ($('adminModal')) return;
    document.body.insertAdjacentHTML('beforeend', modalHtml());
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && $('adminModal') && !$('adminModal').classList.contains('hidden')) close();
    });
    /* iOS Safari: 모달 바깥 배경·머리·탭·저장 바에서 손가락을 끌어도 뒤 화면이 잡아당겨지지 않게 한다.
       스크롤 영역(.adm-body·.adm-locked·.adm-restricted) 안에서 시작한 터치는 그대로 통과시킨다. */
    const modal = $('adminModal');
    if (modal) {
      modal.addEventListener('touchmove', (e) => {
        if (!e.cancelable) return;
        const t = e.target;
        if (t && t.closest && t.closest('.adm-body, .adm-locked, .adm-restricted')) return;
        e.preventDefault();
      }, { passive: false });
    }
  }

  /* iOS Safari 는 body { overflow: hidden } 만으로 배경 터치 스크롤이 막히지 않는다.
     모달을 열 때 body 를 position: fixed 로 고정하고 현재 스크롤 위치를 top 에 적어 두었다가
     닫을 때 원래 위치로 되돌린다 — 모달 안 .adm-body 스크롤이 배경과 충돌하지 않게. */
  let scrollLocked = false;
  let lockedScrollY = 0;
  function lockBodyScroll() {
    if (scrollLocked) return;
    lockedScrollY = window.scrollY || window.pageYOffset || 0;
    const s = document.body.style;
    s.position = 'fixed';
    s.top = '-' + lockedScrollY + 'px';
    s.left = '0';
    s.right = '0';
    s.width = '100%';
    s.overflow = 'hidden';
    scrollLocked = true;
  }
  function unlockBodyScroll() {
    const wasLocked = scrollLocked;
    const y = lockedScrollY;
    scrollLocked = false;
    lockedScrollY = 0;
    const s = document.body.style;
    s.position = '';
    s.top = '';
    s.left = '';
    s.right = '';
    s.width = '';
    s.overflow = '';
    if (!wasLocked) return;
    /* html { scroll-behavior: smooth } 때문에 닫을 때 위치가 부드럽게 미끄러지지 않게 즉시 복원 */
    const root = document.documentElement;
    const prev = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    try { window.scrollTo(0, y); } finally { root.style.scrollBehavior = prev; }
  }

  function show() {
    const m = $('adminModal');
    if (!m) return;
    m.classList.remove('hidden');
    lockBodyScroll();
  }
  function close() {
    const m = $('adminModal');
    if (!m) return;
    /* 저장하지 않은 미리보기 변경을 되돌린다 */
    try { if (window.HS && HS.pushToPage) HS.pushToPage(); } catch (e) { /* noop */ }
    m.classList.add('hidden');
    unlockBodyScroll();
  }

  function setView(view) {
    const m = $('adminModal');
    if (m) m.dataset.view = view;
  }

  function open() {
    ensureDom();
    show();
    if (unlocked) {
      if (level === 'admin') {
        $('adminLocked').classList.add('hidden');
        $('adminEditor').classList.add('hidden');
        $('adminRestricted').classList.remove('hidden');
        setView('restricted');
        return;
      }
      $('adminLocked').classList.add('hidden');
      $('adminRestricted').classList.add('hidden');
      $('adminEditor').classList.remove('hidden');
      setView('editor');
      loadDraft();
      render();
    } else {
      $('adminLocked').classList.remove('hidden');
      $('adminEditor').classList.add('hidden');
      $('adminRestricted').classList.add('hidden');
      setView('locked');
      paintLocked();
      if (hasSession()) {
        /* 로그인되어 있으면 바로 등급을 확인한다 (최고 관리자면 바로 열린다) */
        checkSession();
      } else {
        msg('최고 관리자 계정으로 로그인한 뒤 「로그인했으면 확인」을 눌러 주세요. 관리자 코드만으로는 열리지 않습니다.');
      }
    }
  }

  /* ---------------- 로그인 여부 (P0-3: 관리자 기능은 로그인 세션 기준) ---------------- */
  function hasSession() {
    try { if (window.HSEAuth && typeof HSEAuth.session === 'function' && HSEAuth.session()) return true; } catch (e) {}
    try { if (window.HB && typeof HB.session === 'function' && HB.session()) return true; } catch (e) {}
    return false;
  }

  /* 잠금 화면이 지금 로그인 상태에 맞는지 맞춘다 — 비로그인이면 코드 입력을 잠근다 */
  function paintLocked() {
    const logged = hasSession();
    const code = $('adminCode');
    if (code) {
      code.disabled = !logged;
      code.placeholder = logged ? '관리자 코드(선택)' : '로그인 후 입력할 수 있습니다';
      code.value = '';
    }
    if (logged) setTimeout(() => { const i = $('adminCode'); if (i) i.focus(); }, 120);
  }

  /* 권한 오류를 사용자가 읽을 수 있는 말로 */
  function accessErrorText(err) {
    const m = String((err && (err.message || err.msg || err.error_description)) || err || '');
    if (/429|too many|너무 많/.test(m)) return '관리자 코드를 너무 여러 번 틀렸습니다. 10분 뒤에 다시 시도해 주세요.';
    if (/permission denied|42501|로그인이 필요/.test(m)) return '권한을 확인하지 못했습니다. 최고 관리자(👑) 계정으로 로그인한 뒤 다시 시도해 주세요.';
    return '권한을 확인하지 못했습니다: ' + (m || '알 수 없는 오류');
  }

  async function unlock() {
    unlocked = true;
    $('adminLocked').classList.add('hidden');
    const restricted = level === 'admin';
    $('adminEditor').classList.toggle('hidden', restricted);
    $('adminRestricted').classList.toggle('hidden', !restricted);
    setView(restricted ? 'restricted' : 'editor');
    loadDraft();
    if (!restricted) render();
  }

  /* 등급 확인: 최고 관리자(super) / 운영 관리자(admin) / 권한 없음(none)
     P0-3: 실패를 'super' 로 넘기지 않는다(예전에는 RPC 오류 시 편집기가 열렸다). */
  async function fetchAccess(code) {
    let r;
    try {
      r = (window.HB && HB.rpc) ? await HB.rpc('hse_admin_access', { p_code: code || null })
                                : { error: new Error('게시판 모듈을 불러오지 못했습니다.') };
    } catch (e) { r = { error: e }; }
    if (!r || r.error) {
      level = 'none'; myRole = null; membersLoaded = false;
      return { error: (r && r.error) || new Error('권한을 확인하지 못했습니다.') };
    }
    const data = r.data || {};
    level = data.level || 'none';
    myRole = data.role || null;
    if (data.approval_mode) approvalMode = data.approval_mode;
    membersLoaded = false;
    return { data };
  }

  async function tryUnlock() {
    if (!hasSession()) {
      msg('먼저 최고 관리자(👑) 계정으로 로그인해 주세요. 로그인 없이는 관리자 코드만으로 열 수 없습니다.', 'error');
      return;
    }
    const code = (($('adminCode') || {}).value || '').trim();
    msg('확인 중…');
    const res = await fetchAccess(code);
    if (res.error) {
      msg(accessErrorText(res.error), 'error');
      return;
    }
    if (level === 'none') {
      msg('이 계정에는 관리자 권한이 없습니다. 최고 관리자(👑) 계정으로 로그인해 주세요.', 'error');
      return;
    }
    adminCode = code;
    await unlock();
    msg(level === 'admin'
      ? '운영 관리자 권한으로 열렸습니다. 공지·게시판 관리는 게시판에서 하실 수 있습니다.'
      : '최고 관리자 모드가 열렸습니다. 설정을 바꾼 뒤 저장하세요.', level === 'admin' ? 'warn' : 'ok');
  }

  async function checkSession() {
    if (!hasSession()) {
      msg('로그인되어 있지 않습니다. 「최고 관리자 계정으로 로그인」을 먼저 눌러 주세요.', 'error');
      return;
    }
    msg('로그인 상태 확인 중…');
    const res = await fetchAccess(null);
    if (res.error) {
      msg(accessErrorText(res.error), 'error');
      return;
    }
    if (level === 'none') {
      msg('이 계정에는 관리자 권한이 없습니다. 최고 관리자(👑) 계정으로 로그인해 주세요.', 'error');
      return;
    }
    adminCode = '';
    await unlock();
    msg(level === 'admin' ? '운영 관리자 계정으로 확인되었습니다.' : '최고 관리자 계정으로 확인되었습니다.', 'ok');
  }

  let reopenAfterLogin = false;

  function emailLogin() {
    let opened = false;
    if (window.HB && HB.openAuth) {
      /* 지금 화면에서 로그인 모달을 연다 — 게시판으로 보내지 않는다 */
      close();
      HB.openAuth('login');
      opened = true;
    } else if (window.HSEAuth && HSEAuth.open) {
      close();
      HSEAuth.open('login');
      opened = true;
    } else {
      msg('로그인 모듈을 불러오지 못했습니다. 페이지를 새로고침해 주세요.', 'error');
    }
    /* 로그인을 마치면 관리자 모드를 다시 열어 권한을 확인한다 */
    reopenAfterLogin = opened;
  }

  /* 로그인을 마치면 관리자 모드를 다시 열어 권한을 확인한다.
     · 공통 로그인(js/auth.js) → hse:auth
     · 게시판 로그인 모달(board.js) → hse:role(ready) */
  function reopenAfterLoginNow() {
    if (!reopenAfterLogin) return;
    reopenAfterLogin = false;
    setTimeout(function () { if (!unlocked) open(); }, 300);
  }
  document.addEventListener('hse:auth', reopenAfterLoginNow);
  document.addEventListener('hse:role', function (e) {
    if (!e || !e.detail || e.detail.ready !== true) return;
    reopenAfterLoginNow();
  });

  /* ---------------- draft ---------------- */
  function loadDraft() {
    draft = HS.sanitize(HS.settings());
    ensureData().then(() => { if (unlocked && tab === 'content') render(); });
  }
  let siteDataPromise = null;
  function loadSiteData() {
    if (!siteDataPromise) {
      siteDataPromise = fetch('data/hseData.json', { cache: 'no-cache' })
        .then((r) => (r.ok ? r.json() : null)).catch(() => null);
    }
    return siteDataPromise;
  }
  async function ensureData() {
    if (dataCache && dataCache.briefings) return dataCache;
    const v = await loadSiteData();
    if (v) dataCache = v;
    return dataCache;
  }

  function setPath(path, value) {
    const parts = path.split('.');
    let o = draft;
    for (let i = 0; i < parts.length - 1; i++) {
      o[parts[i]] = o[parts[i]] || {};
      o = o[parts[i]];
    }
    o[parts[parts.length - 1]] = value;
    if (tab === 'layout') preview();
  }

  /* 레이아웃 탭은 값을 바꾸는 즉시 화면에 반영한다(미리보기).
     저장하지 않고 닫으면 close()가 저장된 설정으로 되돌린다. */
  function preview() {
    if (!draft || tab !== 'layout') return;
    try { if (window.HU && HU.applySettings) HU.applySettings(HS.sanitize(draft)); } catch (e) { /* noop */ }
  }

  /* 한 줄 선택 버튼(컨테이너 폭·사이드바·밀도·열 수) */
  function seg(pathKey, opts, cur) {
    return `<div data-seg="${pathKey}" class="adm-seg">${opts.map((o) => {
      const on = String(cur) === String(o.key);
      return `<button type="button" data-key="${esc(o.key)}" aria-pressed="${on ? 'true' : 'false'}" onclick="HA.pick('${pathKey}','${esc(o.key)}')" class="${on ? 'is-on' : ''}">${esc(o.label)}</button>`;
    }).join('')}</div>`;
  }

  /* 선택 표시만 다시 칠한다(모달 본문을 통째로 다시 그리면 스크롤 위치가 맨 위로 튄다) */
  function paintSeg(pathKey, value) {
    const root = document.querySelector(`#adminBody [data-seg="${pathKey}"]`);
    if (!root) return;
    root.querySelectorAll('button[data-key]').forEach((b) => {
      const on = b.dataset.key === String(value);
      b.className = on ? 'is-on' : '';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function pick(pathKey, value) {
    setPath('layout.' + pathKey, value);
    /* 사이드바는 예전 showSidebar 값과도 계속 맞춰 둔다 */
    if (pathKey === 'sidebar') setPath('layout.showSidebar', value !== 'hidden');
    paintSeg(pathKey, value);
    if (pathKey === 'sidebar') {
      const cb = $('sideShowChk');
      if (cb) cb.checked = value !== 'hidden';
    }
  }

  function setKpi(on) {
    setPath('layout.showKpi', !!on);
    /* 2단계: 상단 KPI 카드가 「오늘의 브리핑」 요약으로 바뀌었다 — 같은 스위치로 켜고 끈다 */
    setPath('layout.showToday', !!on);
    const n = $('kpiStateNote');
    if (n) n.textContent = on ? '(현재 표시)' : '(현재 숨김)';
  }
  function toggleArr(path, id) {
    const parts = path.split('.');
    let o = draft;
    for (let i = 0; i < parts.length - 1; i++) { o[parts[i]] = o[parts[i]] || {}; o = o[parts[i]]; }
    const key = parts[parts.length - 1];
    const arr = Array.isArray(o[key]) ? o[key] : [];
    const i = arr.indexOf(id);
    if (i > -1) arr.splice(i, 1); else arr.push(id);
    o[key] = arr;
  }
  function moveTab(key, dir) {
    const order = draft.tabs.order.slice();
    const i = order.indexOf(key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return;
    const t = order[i]; order[i] = order[j]; order[j] = t;
    draft.tabs.order = order;
    render();
  }
  function addTicker() {
    draft.ticker.items = (draft.ticker.items || []).concat([{ text: '', briefingId: '' }]);
    render();
  }
  function delTicker(i) {
    draft.ticker.items.splice(i, 1);
    render();
  }
  function setTicker(i, field, value) {
    if (!draft.ticker.items[i]) return;
    draft.ticker.items[i][field] = value;
  }

  /* ---------------- render ---------------- */
  function setTab(t) {
    tab = t;
    render();
  }

  function paintTabs() {
    document.querySelectorAll('#adminEditor .adm-tab').forEach((b) => {
      const on = b.dataset.atab === tab;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function render() {
    if (!draft) loadDraft();
    paintTabs();
    const body = $('adminBody');
    if (!body) return;
    if (tab === 'layout') body.innerHTML = layoutHtml();
    else if (tab === 'menu') body.innerHTML = menuHtml();
    else if (tab === 'content') body.innerHTML = contentHtml();
    else if (tab === 'members') { body.innerHTML = membersHtml(); if (level === 'super' && !membersLoaded && !membersLoading) loadMembers(); }
    else body.innerHTML = agentHtml();
  }

  function layoutHtml() {
    const l = draft.layout;
    const LO = HS.layoutOptions ? HS.layoutOptions() : { widths: [], sides: [], densities: [], cols: [] };
    const opts = HS.themes().map((t) => `<option value="${t.key}" ${l.theme === t.key ? 'selected' : ''}>${t.label}</option>`).join('');
    const sizes = [10, 20, 30].map((n) => `<option value="${n}" ${Number(l.pageSize) === n ? 'selected' : ''}>${n}개씩</option>`).join('');
    const defaults = HS.tabDefaults();
    const side = ['right', 'left', 'hidden'].indexOf(l.sidebar) > -1 ? l.sidebar : (l.showSidebar === false ? 'hidden' : 'right');
    const hiddenTabs = draft.tabs.hidden || [];
    const tabOpts = [`<option value="" ${!l.defaultTab ? 'selected' : ''}>자동 (첫 번째 탭)</option>`]
      .concat(defaults.filter((t) => hiddenTabs.indexOf(t.key) < 0)
        .map((t) => `<option value="${t.key}" ${l.defaultTab === t.key ? 'selected' : ''}>${esc((draft.tabs.labels || {})[t.key] || t.label)}</option>`)).join('');

    return `<div class="adm-stack">
      <div class="adm-notice">${I.info}<div><b>최고 관리자 전용</b> · 값을 바꾸면 <b>뒤 화면에 바로 반영</b>됩니다(미리보기). 마음에 들면 <b>저장</b>을 누르세요 — 저장하지 않고 닫으면 원래 화면으로 돌아갑니다.</div></div>

      <div class="adm-card-sec">
        <p class="adm-sec-t"><span class="bar"></span>화면 폭과 배치</p>
        <div class="adm-fields">
          <div>
            <p class="adm-label">컨테이너 폭</p>
            ${seg('width', LO.widths, l.width || 'default')}
            <p class="adm-help">헤더·본문이 쓸 수 있는 최대 폭입니다. 넓은 모니터에서는 「넓게」·「전체 폭」이 표를 더 많이 보여줍니다.</p>
          </div>
          <div>
            <p class="adm-label">사이드바 위치</p>
            ${seg('sidebar', LO.sides, side)}
            <p class="adm-help">D-Day·아카이브 정보 상자의 위치입니다. 「숨김」은 상단 KPI 설정과 별개로 동작합니다.</p>
          </div>
          <label class="adm-field">
            <span class="adm-label">첫 화면 기본 탭</span>
            <select onchange="HA.pick('defaultTab', this.value)" class="adm-select">${tabOpts}</select>
            <span class="adm-help">주소에 <code class="adm-code">#탭</code>이 없을 때 처음 열리는 탭입니다. 숨긴 탭은 목록에 나오지 않습니다.</span>
          </label>
        </div>
      </div>

      <div class="adm-card-sec">
        <p class="adm-sec-t"><span class="bar"></span>목록 표시</p>
        <div class="adm-grid2">
          <div>
            <p class="adm-label">카드·목록 밀도</p>
            ${seg('density', LO.densities, l.density || 'normal')}
          </div>
          <div>
            <p class="adm-label">목록 열 수</p>
            ${seg('cols', LO.cols, String(l.cols || 'auto'))}
          </div>
        </div>
        <p class="adm-help">밀도·열 수는 브리핑·최근 사고·사고사례 목록에 적용됩니다. 2열은 넓은 화면(lg 이상)에서만 나란히 배치됩니다.</p>
      </div>

      <div class="adm-card-sec">
        <p class="adm-sec-t"><span class="bar"></span>상단 영역 표시</p>
        <div class="adm-checks">
          <label class="adm-check"><input type="checkbox" ${l.showTicker !== false ? 'checked' : ''} onchange="HA.setPath('layout.showTicker',this.checked)"><span>상단 「오늘의 핵심」 티커 표시</span></label>
          <label class="adm-check"><input type="checkbox" ${l.showKpi !== false ? 'checked' : ''} onchange="HA.setKpi(this.checked)"><span>「오늘의 브리핑」 요약 표시 <span id="kpiStateNote" class="adm-opt-note">(현재 ${l.showKpi === false ? '숨김' : '표시'})</span></span></label>
          <label class="adm-check"><input id="sideShowChk" type="checkbox" ${side !== 'hidden' ? 'checked' : ''} onchange="HA.pick('sidebar', this.checked ? 'right' : 'hidden')"><span>우측 사이드바(D-Day·아카이브 정보) 표시</span></label>
        </div>
      </div>

      <div class="adm-card-sec">
        <p class="adm-sec-t"><span class="bar"></span>사이트 이름과 기본값</p>
        <div class="adm-grid2">
          <label class="adm-field"><span class="adm-label">사이트 제목</span>
            <input value="${esc(draft.site.title)}" oninput="HA.setPath('site.title',this.value)" class="adm-input"></label>
          <label class="adm-field"><span class="adm-label">헤더 부제목 문구</span>
            <input value="${esc(draft.site.subtitle)}" oninput="HA.setPath('site.subtitle',this.value)" class="adm-input"></label>
          <label class="adm-field"><span class="adm-label">기본 페이지당 항목 수</span>
            <select onchange="HA.setPath('layout.pageSize',Number(this.value))" class="adm-select">${sizes}</select></label>
          <label class="adm-field"><span class="adm-label">강조 컬러 테마</span>
            <select onchange="HA.setPath('layout.theme',this.value)" class="adm-select">${opts}</select></label>
        </div>
        <p class="adm-help">페이지당 항목 수는 방문자가 각 목록에서 직접 10/20/30개로 바꿀 수 있고, 처음 보이는 값이 여기서 정한 기본값입니다. 탭 이름·순서·숨김은 <b>메뉴·탭</b> 탭에서 함께 바꿀 수 있습니다.</p>
      </div>
    </div>`;
  }

  function menuHtml() {
    const labels = draft.tabs.labels || {};
    const hidden = draft.tabs.hidden || [];
    const defaults = HS.tabDefaults();
    const rows = draft.tabs.order.map((k, i) => {
      const d = defaults.find((x) => x.key === k) || { label: k };
      const last = draft.tabs.order.length - 1;
      return `<div class="adm-menrow">
        <div class="adm-move">
          <button type="button" onclick="HA.moveTab('${k}',-1)" ${i === 0 ? 'disabled' : ''} aria-label="위로">${I.up}</button>
          <button type="button" onclick="HA.moveTab('${k}',1)" ${i === last ? 'disabled' : ''} aria-label="아래로">${I.down}</button>
        </div>
        <input value="${esc(labels[k] || '')}" placeholder="${esc(d.label)}" oninput="HA.setLabel('${k}',this.value)" class="adm-input" aria-label="${esc(d.label)} 탭 이름">
        <label class="adm-toggle"><input type="checkbox" ${hidden.indexOf(k) < 0 ? 'checked' : ''} onchange="HA.toggleArr('tabs.hidden','${k}')">표시</label>
      </div>`;
    }).join('');
    return `<div class="adm-stack">
      <div class="adm-card-sec">
        <p class="adm-sec-t"><span class="bar"></span>방문자 화면의 탭</p>
        <p class="adm-sub">탭 이름을 비워 두면 기본 이름을 씁니다. 위·아래 버튼으로 순서를 바꾸고, 체크를 풀면 방문자 화면에서 그 탭이 숨겨집니다.</p>
        <div class="adm-menlist">${rows}</div>
      </div>
    </div>`;
  }

  function contentHtml() {
    const items = draft.ticker.items || [];
    const tickerRows = items.length ? items.map((it, i) => `<div class="adm-tickrow">
      <input value="${esc(it.text)}" placeholder="예: 내일부터 화관법 시행규칙 개정 시행" oninput="HA.setTicker(${i},'text',this.value)" class="adm-input" aria-label="티커 문구 ${i + 1}">
      <button type="button" onclick="HA.delTicker(${i})" class="adm-iconbtn" aria-label="삭제">${I.trash}</button>
    </div>`).join('') : '<p class="adm-empty">등록된 티커 문구가 없습니다. 비워 두면 「핵심」 브리핑이 자동으로 표시됩니다.</p>';

    const data = dataCache;
    const briefs = data && data.briefings ? data.briefings.slice(0, 40) : [];
    const lessons = data && data.lessons ? data.lessons : [];
    const hiddenB = draft.content.hiddenBriefings || [];
    const pinB = draft.content.pinnedBriefings || [];
    const hiddenL = draft.content.hiddenLessons || [];
    const pinL = draft.content.pinnedLessons || [];

    const bRows = briefs.map((b) => `<div class="adm-lrow">
      <div class="adm-lrow-t">${esc(b.title)}<small>${esc(b.date || '')}</small></div>
      <input type="checkbox" class="is-hide" ${hiddenB.indexOf(b.id) > -1 ? 'checked' : ''} onchange="HA.toggleArr('content.hiddenBriefings','${b.id}')" aria-label="숨김">
      <input type="checkbox" ${pinB.indexOf(b.id) > -1 ? 'checked' : ''} onchange="HA.toggleArr('content.pinnedBriefings','${b.id}')" aria-label="상단 고정">
    </div>`).join('');

    const lRows = lessons.map((l) => `<div class="adm-lrow">
      <div class="adm-lrow-t">${esc(l.title)}<small>${esc(l.year || '')}</small></div>
      <input type="checkbox" class="is-hide" ${hiddenL.indexOf(l.id) > -1 ? 'checked' : ''} onchange="HA.toggleArr('content.hiddenLessons','${l.id}')" aria-label="숨김">
      <input type="checkbox" ${pinL.indexOf(l.id) > -1 ? 'checked' : ''} onchange="HA.toggleArr('content.pinnedLessons','${l.id}')" aria-label="상단 고정">
    </div>`).join('');

    return `<div class="adm-stack">
      <div class="adm-card-sec">
        <div class="adm-sechead">
          <p class="adm-sec-t"><span class="bar"></span>상단 「오늘의 핵심」 티커</p>
          <button type="button" onclick="HA.addTicker()" class="adm-btn adm-btn--sm">${I.plus}문구 추가</button>
        </div>
        <div class="adm-ticklist">${tickerRows}</div>
      </div>
      <div class="adm-twocol">
        <div class="adm-card-sec">
          <p class="adm-sec-t"><span class="bar"></span>브리핑 숨김·고정 <small>(최근 40건)</small></p>
          <div class="adm-listbox">
            <div class="adm-listhead"><span>제목</span><span>숨김</span><span>고정</span></div>
            <div class="adm-listscroll">${bRows || '<p class="adm-empty">브리핑 데이터를 불러오는 중…</p>'}</div>
          </div>
        </div>
        <div class="adm-card-sec">
          <p class="adm-sec-t"><span class="bar"></span>사고사례 숨김·고정</p>
          <div class="adm-listbox">
            <div class="adm-listhead"><span>제목</span><span>숨김</span><span>고정</span></div>
            <div class="adm-listscroll">${lRows || '<p class="adm-empty">사고사례 데이터를 불러오는 중…</p>'}</div>
          </div>
        </div>
      </div>
    </div>`;
  }

  function agentHtml() {
    return `<div class="adm-stack">
      <div class="adm-card-sec">
        <p class="adm-sec-t"><span class="bar"></span>HSE AI 어시스턴트</p>
        <p class="adm-sub">화면 우측 하단 HSE AI 버튼으로 열리는 어시스턴트의 이름과 첫 인사말입니다.</p>
        <div class="adm-fields">
          <label class="adm-field"><span class="adm-label">에이전트 이름</span>
            <input value="${esc(draft.agent.name)}" oninput="HA.setPath('agent.name',this.value)" class="adm-input"></label>
          <label class="adm-field"><span class="adm-label">인사말</span>
            <textarea rows="3" oninput="HA.setPath('agent.greeting',this.value)" class="adm-textarea">${esc(draft.agent.greeting)}</textarea></label>
        </div>
      </div>
      <div class="adm-notice">${I.info}<div>답변은 서버의 <code class="adm-code">api/hse-agent</code>가 data/hseData·lawsData·koshaGuides·chemData와 실시간 법령·화학물질 API를 조회해 만듭니다.</div></div>
    </div>`;
  }

  function setLabel(key, value) {
    draft.tabs.labels = draft.tabs.labels || {};
    if (value && value.trim()) draft.tabs.labels[key] = value.trim();
    else delete draft.tabs.labels[key];
  }

  /* ---------------- 회원 · 등급 관리 ---------------- */
  const ROLE_OPTIONS = [
    { key: 'super_admin', label: '최고관리자' },
    { key: 'admin', label: '운영관리자' },
    { key: 'member', label: '정회원' },
    { key: 'pending', label: '승인대기' },
    { key: 'suspended', label: '이용정지' }
  ];
  const ROLE_CHIP = {
    super_admin: 'adm-pill--navy',
    admin: 'adm-pill--blue',
    member: 'adm-pill--teal',
    pending: 'adm-pill--amber',
    suspended: 'adm-pill--red'
  };
  const PROVIDER_LABEL = { kakao: '카카오', email: '이메일' };

  function dateOnly(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '-';
    return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d).replace(/\s/g, '');
  }

  async function loadMembers() {
    if (membersLoading) return;
    membersLoading = true;
    memberMsg = '회원 목록을 불러오는 중…';
    render();
    let rows = [], err = null;
    if (window.HB && HB.rpc) {
      const r = await HB.rpc('hse_list_members', { p_admin_code: adminCode || null });
      if (r.error) err = r.error; else rows = r.data || [];
    } else {
      err = new Error('게시판 모듈을 불러오지 못했습니다.');
    }
    membersLoading = false;
    if (err) {
      const m = String(err.message || err);
      memberMsg = /permission denied|42501|로그인/.test(m)
        ? '최고 관리자(super_admin) 계정으로 로그인해야 회원 목록을 볼 수 있습니다. 관리자 코드만으로는 열리지 않습니다.'
        : '회원 목록을 불러오지 못했습니다: ' + m;
    }
    else { members = rows; membersLoaded = true; memberMsg = ''; }
    if (tab === 'members') render();
  }

  function membersHtml() {
    if (level !== 'super') {
      return `<div class="adm-card-sec">
        <p class="adm-sub" style="margin:0">회원·등급 관리는 <b>최고 관리자(super_admin) 로그인</b> 전용입니다. 운영 관리자는 공지·게시글 관리를 맡습니다.</p>
      </div>`;
    }
    const mode = approvalMode || 'auto';
    const counts = members.reduce((a, m) => { a[m.role] = (a[m.role] || 0) + 1; return a; }, {});

    const rows = members.length ? members.map((m) => {
      const name = m.display_name || m.email || '(이름 없음)';
      const sub = m.email && m.email !== name ? m.email : (m.email ? '' : '—');
      /* 최고관리자 계정은 목록에서 등급을 바꿀 수 없다(서버 RPC가 소유자 계정 강등을 막는다). */
      const locked = m.role === 'super_admin';
      const roleLabel = (ROLE_OPTIONS.find((o) => o.key === m.role) || {}).label || m.role;
      const opts = ROLE_OPTIONS.map((o) => `<option value="${o.key}" ${m.role === o.key ? 'selected' : ''}>${o.label}</option>`).join('');
      return `<tr>
        <td>
          <div class="adm-mname">
            <b>${esc(name)}</b>
            <span class="adm-pill ${ROLE_CHIP[m.role] || 'adm-pill--muted'}">${esc(roleLabel)}</span>
          </div>
          ${sub ? `<p class="adm-mmail">${esc(sub)}</p>` : ''}
        </td>
        <td>${esc(PROVIDER_LABEL[m.provider] || m.provider || '-')}</td>
        <td class="adm-mdate">${esc(dateOnly(m.created_at))}</td>
        <td>
          ${locked
            ? '<span class="adm-pill adm-pill--muted">최고 관리자 고정</span>'
            : `<select id="mrole-${esc(m.user_id)}" class="adm-select adm-mrole" aria-label="${esc(name)} 등급">${opts}</select>`}
        </td>
        <td>
          ${locked ? '' : `<button type="button" onclick="HA.saveRole('${esc(m.user_id)}')" class="adm-btn adm-btn--sm">저장</button>`}
        </td>
      </tr>`;
    }).join('') : '<tr><td colspan="5" class="adm-mempty">회원이 없습니다.</td></tr>';

    const mmCls = /실패|못했습니다/.test(memberMsg) ? 'is-error' : /저장|바꿨|승인/.test(memberMsg) ? 'is-ok' : '';

    return `<div class="adm-stack">
      <div class="adm-card-sec">
        <div class="adm-approval-head">
          <p class="adm-sec-t"><span class="bar"></span>가입 승인 방식</p>
          <span class="adm-pill ${mode === 'auto' ? 'adm-pill--teal' : 'adm-pill--amber'}">현재: ${mode === 'auto' ? '가입 시 자동 정회원' : '관리자 승인 후 정회원'}</span>
        </div>
        <div>
          <label class="adm-opt ${mode === 'auto' ? 'is-on' : ''}">
            <input type="radio" name="approvalMode" value="auto" ${mode === 'auto' ? 'checked' : ''} onchange="HA.setApprovalMode('auto')">
            <span><b>가입 시 자동 정회원</b> — 가입하면 바로 정회원으로 글·댓글·이력 저장을 씁니다.</span>
          </label>
          <label class="adm-opt ${mode === 'manual' ? 'is-on' : ''}">
            <input type="radio" name="approvalMode" value="manual" ${mode === 'manual' ? 'checked' : ''} onchange="HA.setApprovalMode('manual')">
            <span><b>관리자 승인 후 정회원</b> — 신규 가입자는 승인대기가 되고, 아래 목록에서 승인해야 정회원이 됩니다.</span>
          </label>
        </div>
        <p class="adm-help">이 설정은 <b>앞으로 가입하는 회원</b>에게 적용됩니다. 이미 가입한 회원의 등급은 아래 목록에서 바꿀 수 있습니다.</p>
      </div>

      <div class="adm-card-sec">
        <div class="adm-members-head">
          <p class="adm-sec-t"><span class="bar"></span>전체 회원 <small>(${members.length}명)</small></p>
          <button type="button" onclick="HA.reloadMembers()" class="adm-btn adm-btn--sm">${I.refresh}새로고침</button>
        </div>
        <div class="adm-stats">
          <div class="adm-stat"><b>${members.length}</b><span>전체 회원</span></div>
          <div class="adm-stat adm-stat--super"><b>${counts.super_admin || 0}</b><span>최고관리자</span></div>
          <div class="adm-stat"><b>${counts.admin || 0}</b><span>운영관리자</span></div>
          <div class="adm-stat"><b>${counts.member || 0}</b><span>정회원</span></div>
          <div class="adm-stat adm-stat--pending"><b>${counts.pending || 0}</b><span>승인대기</span></div>
          <div class="adm-stat adm-stat--suspended"><b>${counts.suspended || 0}</b><span>이용정지</span></div>
        </div>
        <div class="adm-members">
          <table>
            <thead><tr>
              <th>회원 · 이메일</th>
              <th>로그인</th>
              <th>가입일</th>
              <th>등급</th>
              <th></th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <p id="memberMsg" class="adm-mmessage ${mmCls}">${esc(memberMsg || '')}</p>
      </div>
    </div>`;
  }

  function reloadMembers() {
    membersLoaded = false;
    members = [];
    memberMsg = '';
    loadMembers();
  }

  async function setApprovalMode(mode) {
    if (mode !== 'auto' && mode !== 'manual') return;
    memberMsg = '가입 승인 방식을 저장하는 중…';
    render();
    const r = window.HB && HB.rpc ? await HB.rpc('hse_set_member_approval_mode', { p_mode: mode, p_admin_code: adminCode || null }) : { error: new Error('게시판 모듈을 불러오지 못했습니다.') };
    if (r.error) {
      const m = String(r.error.message || r.error);
      memberMsg = /permission denied|42501|로그인/.test(m)
        ? '최고 관리자(super_admin) 계정으로 로그인해야 가입 승인 방식을 바꿀 수 있습니다.'
        : '저장하지 못했습니다: ' + m;
    } else {
      approvalMode = r.data || mode;
      memberMsg = approvalMode === 'auto' ? '가입 승인 방식을 「가입 시 자동 정회원」으로 바꿨습니다.' : '가입 승인 방식을 「관리자 승인 후 정회원」으로 바꿨습니다. 신규 가입자는 승인대기가 됩니다.';
    }
    render();
  }

  async function saveRole(userId) {
    const sel = $('mrole-' + userId);
    if (!sel) return;
    const role = sel.value;
    const target = members.find((m) => m.user_id === userId) || {};
    memberMsg = '등급을 저장하는 중…';
    render();
    const r = window.HB && HB.rpc ? await HB.rpc('hse_update_member_role', { p_user_id: userId, p_role: role, p_admin_code: adminCode || null }) : { error: new Error('게시판 모듈을 불러오지 못했습니다.') };
    if (r.error) {
      const m = String(r.error.message || r.error);
      memberMsg = /permission denied|42501|로그인/.test(m)
        ? '최고 관리자(super_admin) 계정으로 로그인해야 회원 등급을 바꿀 수 있습니다.'
        : '등급을 바꾸지 못했습니다: ' + m;
      render();
      return;
    }
    const idx = members.findIndex((m) => m.user_id === userId);
    if (idx > -1) members[idx].role = role;
    const label = (ROLE_OPTIONS.find((o) => o.key === role) || {}).label || role;
    memberMsg = `${target.display_name || target.email || '회원'} 님의 등급을 ${label}로 바꿨습니다.`;
    render();
  }

  function saveErrorText(e) {
    const m = String((e && (e.message || e)) || '');
    if (/401|permission denied|42501|JWT|로그인이 필요/.test(m)) return '로그인이 풀렸습니다. 다시 최고 관리자 계정으로 로그인한 뒤 저장해 주세요.';
    if (/429|too many|너무 많/.test(m)) return '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.';
    return m || '알 수 없는 오류';
  }

  async function save() {
    if (busy) return;
    busy = true;
    const btn = $('adminSaveBtn');
    const old = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '저장 중…'; }
    const box = $('adminMsg2');
    try {
      await HS.save(draft, adminCode);
      if (box) { box.textContent = '저장되었습니다 · 모든 방문자에게 반영됩니다.'; box.className = 'adm-foot-msg is-ok'; }
      msg('설정을 저장했습니다.', 'ok');
    } catch (e) {
      if (box) { box.textContent = '저장 실패: ' + saveErrorText(e); box.className = 'adm-foot-msg is-err'; }
      msg('저장하지 못했습니다: ' + saveErrorText(e), 'error');
    } finally {
      busy = false;
      if (btn) { btn.disabled = false; btn.textContent = old || '저장'; }
    }
  }

  async function resetAll() {
    if (busy) return;
    if (!window.confirm('모든 설정을 기본값으로 되돌릴까요? 저장하면 방문자 화면도 기본값으로 돌아갑니다.')) return;
    busy = true;
    try {
      await HS.reset(adminCode);
      loadDraft();
      render();
      msg('기본값으로 복원했습니다.', 'ok');
      const box = $('adminMsg2');
      if (box) { box.textContent = '기본값으로 복원되었습니다.'; box.className = 'adm-foot-msg is-ok'; }
    } catch (e) {
      msg('복원하지 못했습니다: ' + saveErrorText(e), 'error');
    } finally { busy = false; }
  }

  function applySettings() {
    // 에이전트 UI가 설정 변경을 바로 반영하도록 (열려 있을 때만)
    if (window.HAI && HAI.applySettings && draft && unlocked) { try { HAI.applySettings(HS.settings()); } catch (e) {} }
  }

  return {
    open, close, tryUnlock, checkSession, emailLogin,
    setTab, setPath, toggleArr, moveTab, setLabel, pick, preview, setKpi,
    addTicker, delTicker, setTicker,
    setApprovalMode, saveRole, reloadMembers,
    save, resetAll, applySettings,
    isUnlocked: () => unlocked,
    level: () => level,
    myRole: () => myRole
  };
})();
window.HA = HA;
