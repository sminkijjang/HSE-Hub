/* ============================================================
   HSE Insight Hub — 공통 셸 동작 (1단계 공통 기반)
   ------------------------------------------------------------
   마크업은 각 페이지에 같은 모양으로 들어 있고(<header class="hb-header">),
   이 파일은 그 셸의 "동작"만 맡는다.
     · 접히는 메뉴(열기·닫기·Esc·바깥 클릭·포커스 복귀)
     · 주 메뉴의 현재 위치 표시(활성 탭)
     · 로그인·회원 등급 배지(board.js 의 hse:role 이벤트 연동)
     · 헤더 그림자(스크롤 상태)
     · 검색 제출(첫 화면=즉시 검색, 하위 페이지=첫 화면으로 이동)
     · 본문 바로가기 링크·본문 앵커
   로직(데이터·권한·검색 결과)은 각 모듈(HU/HB/HL/HC)이 그대로 맡는다.
   ============================================================ */
(function () {
  'use strict';

  var ROLE_LABEL = {
    super_admin: { text: '최고관리자', state: 'super' },
    admin: { text: '운영관리자', state: 'admin' },
    member: { text: '정회원', state: 'member' },
    pending: { text: '승인대기', state: 'pending' },
    suspended: { text: '이용정지', state: 'blocked' }
  };
  var GUEST = { text: '로그인', state: 'guest' };

  var el = {};

  /* ---------------- 준비 ---------------- */
  function q(sel, root) { return (root || document).querySelector(sel); }
  function qa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function init() {
    el.header = q('[data-hb-header]');
    el.menu = q('[data-hb-menu]');
    el.menuBtn = q('[data-hb-menu-btn]');
    el.role = q('[data-hb-role-badge]');
    el.search = q('[data-hb-search]');
    el.searchInput = q('#searchInput');

    addSkipLink();
    anchorMain();
    bindMenu();
    bindNav();
    bindSearch();
    bindScroll();
    bindHeaderMetrics();
    bindRole();
    syncNavFromLocation();
    paintRole(initialRole());
  }

  /* ---------------- 본문 바로가기 / 앵커 ---------------- */
  function addSkipLink() {
    if (q('.hb-skip')) return;
    var main = q('main');
    if (!main) return;
    var a = document.createElement('a');
    a.className = 'hb-skip';
    a.href = '#' + main.id;
    a.textContent = '본문으로 바로가기';
    document.body.insertBefore(a, document.body.firstChild);
  }
  function anchorMain() {
    var main = q('main');
    if (main && !main.id) main.id = 'hbMain';
  }

  /* ---------------- 접히는 메뉴 ---------------- */
  function menuOpen() { return !!(el.menu && !el.menu.hidden); }

  function openMenu() {
    if (!el.menu || !el.menuBtn) return;
    el.menu.hidden = false;
    el.menuBtn.setAttribute('aria-expanded', 'true');
    document.body.classList.add('hb-menu-open');
    var first = q('a, button', el.menu);
    if (first) { try { first.focus(); } catch (e) {} }
  }
  function closeMenu(returnFocus) {
    if (!el.menu || !el.menuBtn) return;
    if (el.menu.hidden) return;
    el.menu.hidden = true;
    el.menuBtn.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('hb-menu-open');
    if (returnFocus) { try { el.menuBtn.focus(); } catch (e) {} }
  }
  function toggleMenu() { menuOpen() ? closeMenu(true) : openMenu(); }

  function bindMenu() {
    if (!el.menuBtn || !el.menu) return;
    el.menuBtn.addEventListener('click', function (e) {
      e.preventDefault();
      toggleMenu();
    });
    /* 메뉴 안의 링크·버튼을 누르면 닫는다(이동은 링크가 처리) */
    el.menu.addEventListener('click', function (e) {
      var hit = e.target.closest('a, button');
      if (hit) closeMenu(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && menuOpen()) { closeMenu(true); }
    });
    document.addEventListener('click', function (e) {
      if (!menuOpen()) return;
      if (el.menu.contains(e.target) || el.menuBtn.contains(e.target)) return;
      closeMenu(false);
    });
    /* 넓은 화면으로 돌아가면 패널을 닫는다(열린 채 남아 본문을 가리지 않게) */
    var mq = window.matchMedia('(min-width: 1180px)');
    var onChange = function () { if (mq.matches) closeMenu(false); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  /* ---------------- 주 메뉴 ---------------- */
  function bindNav() {
    /* 첫 화면 탭으로 연결되는 메뉴는 페이지를 새로 열지 않고 탭만 바꾼다 */
    qa('[data-hb-tab]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        var tab = a.getAttribute('data-hb-tab');
        if (!tab || !window.HU || typeof HU.go !== 'function') return;  // 하위 페이지는 링크 이동
        if (a.getAttribute('href').indexOf('index.html') !== 0) return;
        e.preventDefault();
        try { HU.go(tab); } catch (err) { return; }
        setActive(tab);
        closeMenu(false);
        if (location.hash !== '#' + tab) {
          try { history.replaceState(null, '', '#' + tab); } catch (err) {}
        }
      });
    });

    /* 관리자 모드: 관리자 모듈이 있는 페이지(첫 화면)에서만 보인다 */
    qa('[data-hb-admin]').forEach(function (b) {
      if (window.HA && typeof HA.open === 'function') {
        b.hidden = false;
        b.addEventListener('click', function (e) {
          e.preventDefault();
          try { HA.open(); } catch (err) {}
          closeMenu(false);
        });
      } else {
        b.hidden = true;
      }
    });
  }

  /* 활성 메뉴 표시 — 페이지가 직접 호출할 수도 있다(HU.go 등) */
  function setActive(key) {
    qa('[data-hb-key]').forEach(function (a) {
      a.classList.toggle('is-active', !!key && a.getAttribute('data-hb-key') === key);
      if (a.classList.contains('is-active')) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  function syncNavFromLocation() {
    var page = document.body.getAttribute('data-hb-page');
    if (page) { setActive(page); return; }
    var hash = (location.hash || '').replace('#', '');
    if (hash) setActive(hash);
    else setActive('briefing');
  }

  /* ---------------- 검색 ---------------- */
  function bindSearch() {
    if (!el.search) return;
    el.search.addEventListener('submit', function (e) {
      /* 첫 화면: 이미 페이지가 있으므로 즉시 검색. 하위 페이지: 양식 기본 동작으로
         index.html?q=… 로 이동해 첫 화면이 검색어를 이어받는다. */
      var local = el.search.getAttribute('data-hb-search') === 'local';
      if (!local || !window.HU || typeof HU.onSearch !== 'function') return;
      e.preventDefault();
      try { HU.onSearch(el.searchInput ? el.searchInput.value : ''); } catch (err) {}
    });
  }

  /* ---------------- 헤더 그림자 ---------------- */
  function bindScroll() {
    if (!el.header) return;
    var onScroll = function () {
      el.header.classList.toggle('is-scrolled', window.scrollY > 4);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* ---------------- 헤더 높이 노출 ----------------
     고정 헤더 아래로 앵커 이동할 때 제목이 가려지지 않도록
     실제 헤더 높이를 --hb-header-h-real 로 내보낸다(페이지 CSS가 쓴다). */
  function bindHeaderMetrics() {
    if (!el.header) return;
    var apply = function () {
      var h = Math.round(el.header.getBoundingClientRect().height);
      document.documentElement.style.setProperty('--hb-header-h-real', h + 'px');
    };
    apply();
    window.addEventListener('resize', apply);
    window.addEventListener('load', apply);
    if (window.ResizeObserver) {
      try { new ResizeObserver(apply).observe(el.header); } catch (e) {}
    }
  }

  /* ---------------- 로그인·회원 등급 배지 ---------------- */
  function initialRole() {
    if (!window.HB) return null;
    try {
      if (HB.roleReady && HB.roleReady()) return { role: HB.role(), name: '', ready: true };
    } catch (e) {}
    return null;
  }

  function paintRole(info) {
    if (!el.role) return;
    var textEl = q('[data-hb-role-text]', el.role);
    var role = info && info.role ? String(info.role) : '';
    var meta = info && info.ready ? (ROLE_LABEL[role] || (info.session ? { text: '회원', state: 'member' } : GUEST)) : null;

    if (!info || !info.ready) {
      /* 아직 모를 때: 로그인한 적 없는 방문자에게 '확인 중'을 보여 주지 않는다.
         board.js 가 세션 없음으로 확인하면 곧 '로그인'이 된다. */
      el.role.setAttribute('data-state', 'guest');
      if (textEl) textEl.textContent = GUEST.text;
      el.role.setAttribute('title', '로그인 · 회원 등급');
      el.role.setAttribute('href', 'index.html#board');
      return;
    }

    el.role.setAttribute('data-state', meta.state);
    if (textEl) textEl.textContent = meta.text;
    if (meta.state === 'guest') {
      el.role.setAttribute('title', '로그인');
      el.role.setAttribute('aria-label', '로그인');
      el.role.setAttribute('href', 'index.html#board');
    } else {
      var name = info.name ? ' · ' + info.name : '';
      var tail = meta.state === 'pending' ? ' — 최고관리자 승인을 기다리는 중입니다.'
        : meta.state === 'blocked' ? ' — 이용이 제한된 계정입니다.'
        : ' — 게시판에서 내 글·로그아웃을 확인할 수 있습니다.';
      el.role.setAttribute('title', meta.text + name + tail);
      el.role.setAttribute('aria-label', meta.text + name);
      el.role.setAttribute('href', 'index.html#board');
    }
  }

  function bindRole() {
    if (!el.role) return;
    el.role.addEventListener('click', function (e) {
      /* 로그인 전이면 로그인 창을 바로 연다(첫 화면에 인증 모듈이 있을 때) */
      if (el.role.getAttribute('data-state') === 'guest' && window.HB && typeof HB.openAuth === 'function') {
        e.preventDefault();
        try { HB.openAuth('login'); } catch (err) {}
      }
    });

    document.addEventListener('hse:role', function (e) {
      var d = (e && e.detail) || {};
      if (d.ready !== true) return;
      var name = '';
      try {
        if (window.HB && HB.session && HB.session()) {
          var s = HB.session();
          name = (s.user && (s.user.user_metadata && (s.user.user_metadata.name || s.user.user_metadata.full_name)
            || s.user.email)) || '';
        }
      } catch (err) {}
      paintRole({ role: d.role, name: name, ready: true, session: !!(window.HB && HB.session && HB.session()) });
    });
  }

  /* ---------------- 공개 API ---------------- */
  window.HBShell = {
    setActive: setActive,
    setRole: function (role, name) { paintRole({ role: role, name: name || '', ready: true, session: !!role }); },
    closeMenu: closeMenu,
    openMenu: openMenu,
    refresh: function () { syncNavFromLocation(); }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
