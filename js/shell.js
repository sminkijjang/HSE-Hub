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

  /* ---------------- 비밀번호 관리자 오인 방지 --------------
     로그인용이 아닌 비밀 값(관리자 코드·게시글 삭제 비밀번호·댓글 비밀번호·개인 API 키)은
     type="password" 를 쓰지 않고 -webkit-text-security 로 가린다.
     type="password" 가 페이지에 있으면 Chrome·Edge 가 AI 질문 입력란을 아이디로 오인해
     「비밀번호를 저장할까요?」 팝업을 띄우기 때문이다.
     이 함수는 그 CSS 를 지원하지 않는 브라우저(Firefox 등)에서만 type 으로 대신 가린다. */
  function fixSecretMasks() {
    var ok = false;
    try {
      var probe = document.createElement('input');
      probe.setAttribute('style', '-webkit-text-security:disc;position:absolute;left:-9999px');
      document.body.appendChild(probe);
      var cs = window.getComputedStyle(probe);
      ok = ((cs.webkitTextSecurity || cs.getPropertyValue('-webkit-text-security') || '').trim() === 'disc');
      probe.remove();
    } catch (e) { ok = false; }
    if (ok) return;
    qa('.hse-secret-mask').forEach(function (i) {
      if (i.getAttribute('type') === 'text') i.setAttribute('type', 'password');
    });
  }

  function init() {
    el.header = q('[data-hb-header]');
    el.menu = q('[data-hb-menu]');
    el.menuBtn = q('[data-hb-menu-btn]');
    el.role = q('[data-hb-role-badge]');
    el.search = q('[data-hb-search]');
    el.searchInput = q('#searchInput');

    ensureMain();
    bindMenu();
    bindNav();
    bindSearch();
    bindScroll();
    bindHeaderMetrics();
    bindRole();
    fixSecretMasks();
    syncNavFromLocation();
    bindActiveWatch();
    paintRole(initialRole());
    syncRoleFromSession();
  }

  /* ---------------- 본문 바로가기 / 앵커 ----------------
     본문 바로가기는 각 페이지에 정적 마크업으로 들어 있다(<a class="hb-skip" href="#mainWrap">).
     여기서는 그 href 가 실제 <main> 의 id 와 100% 일치하는지 확인·보정하고,
     키보드 Tab→Enter 로 실제 포커스가 옮겨가도록 <main> 에 tabindex="-1" 을 준다.
     (마크업이 없는 페이지를 위해 링크가 없으면 같은 모양으로 만들어 준다) */
  function ensureMain() {
    var main = q('main');
    if (!main) return;
    if (!main.id) main.id = 'mainWrap';
    if (main.getAttribute('tabindex') === null) main.setAttribute('tabindex', '-1');
    var a = q('.hb-skip');
    if (!a) {
      a = document.createElement('a');
      a.className = 'hb-skip';
      a.textContent = '본문으로 바로가기';
      document.body.insertBefore(a, document.body.firstChild);
    }
    if (a.getAttribute('href') !== '#' + main.id) a.setAttribute('href', '#' + main.id);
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

  /* 활성 메뉴 표시 — 페이지가 직접 호출할 수도 있다(HU.go 등)
     aria-current="page" 는 문서 전체에서 한 곳에만 붙인다.
     PC 주 메뉴(.hb-nav)와 접히는 메뉴(.hb-menu)에 같은 항목이 함께 있어
     양쪽에 붙으면 스크린리더가 "현재 페이지"를 두 번 읽는다.
     지금 화면에 실제로 보이는 쪽(넓은 화면=주 메뉴, 좁은 화면=접히는 메뉴)에만 준다. */
  function navVisible() {
    var nav = q('.hb-nav');
    if (!nav) return false;
    var cs = window.getComputedStyle(nav);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && nav.getBoundingClientRect().width > 0;
  }

  function setActive(key) {
    var links = qa('[data-hb-key]'), active = [];
    links.forEach(function (a) {
      var on = !!key && a.getAttribute('data-hb-key') === key;
      a.classList.toggle('is-active', on);
      if (on) active.push(a);
    });

    var pick = null;
    if (active.length) {
      var inNav = active.filter(function (a) { return !!a.closest('.hb-nav'); });
      var inMenu = active.filter(function (a) { return !!a.closest('.hb-menu'); });
      /* 화면에 실제로 보이는 후보를 먼저 고른다 — 통합 헤더(PC 메뉴 ↔ 모바일 축 바)에서는
         같은 data-hb-key(AI JSA 등)가 양쪽에 있어, 숨은 쪽에 aria-current 가 붙지 않게 한다. */
      var shown = function (a) {
        var r = a.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      if (inNav.length && navVisible()) pick = inNav[0];
      else if (inMenu.length) pick = inMenu[0];
      else if (inNav.length) pick = inNav[0];
      else pick = active.filter(shown)[0] || active[0];
    }
    qa('[aria-current="page"]').forEach(function (a) {
      if (a !== pick) a.removeAttribute('aria-current');
    });
    if (pick) pick.setAttribute('aria-current', 'page');
  }

  function syncNavFromLocation() {
    var page = document.body.getAttribute('data-hb-page');
    if (page) { setActive(page); return; }
    var hash = (location.hash || '').replace('#', '');
    if (hash) setActive(hash);
    else setActive('briefing');
  }

  /* 화면 폭이 바뀌면 aria-current 가 붙는 자리(주 메뉴 ↔ 접히는 메뉴)를 다시 고른다 */
  function bindActiveWatch() {
    var timer = null;
    function reapply() {
      clearTimeout(timer);
      timer = setTimeout(syncNavFromLocation, 120);
    }
    window.addEventListener('resize', reapply);
    if (!window.matchMedia) return;
    var mq = window.matchMedia('(min-width: 1180px)');
    if (mq.addEventListener) mq.addEventListener('change', reapply);
    else if (mq.addListener) mq.addListener(reapply);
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
      el.role.setAttribute('href', '#login');
      return;
    }

    el.role.setAttribute('data-state', meta.state);
    if (textEl) textEl.textContent = meta.text;
    if (meta.state === 'guest') {
      el.role.setAttribute('title', '로그인');
      el.role.setAttribute('aria-label', '로그인');
      el.role.setAttribute('href', '#login');
    } else {
      var name = info.name ? ' · ' + info.name : '';
      var tail = meta.state === 'pending' ? ' — 최고관리자 승인을 기다리는 중입니다.'
        : meta.state === 'blocked' ? ' — 이용이 제한된 계정입니다.'
        : ' — 계정 메뉴에서 내 글·로그아웃을 확인할 수 있습니다.';
      el.role.setAttribute('title', meta.text + name + tail);
      el.role.setAttribute('aria-label', meta.text + name);
      /* 로그인·계정 메뉴는 지금 화면에서 열린다(게시판으로 보내지 않는다) */
      el.role.setAttribute('href', '#login');
    }
  }

  function bindRole() {
    if (!el.role) return;
    /* 3단계: 배지 클릭과 배지 그리기(이름·등급)는 공통 인증 모듈(js/auth.js)이 맡는다.
       여기서도 연결하면 클릭 한 번에 두 번 토글되어 메뉴가 열리자마자 닫힌다. */
    if (window.HSEAuth) return;
    el.role.addEventListener('click', function (e) {
      /* 3단계: 로그인·계정 메뉴는 공통 인증 모듈(js/auth.js)이 맡는다.
         비로그인 → 그 자리에서 로그인 모달, 로그인 → 계정 메뉴. */
      if (window.HSEAuth && typeof HSEAuth.onBadgeClick === 'function') {
        e.preventDefault();
        try { HSEAuth.onBadgeClick(); } catch (err) {}
        return;
      }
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

  /* ---------------- 하위 페이지의 로그인 상태 ----------------
     첫 화면(index.html)은 board.js(HB)가 세션과 회원 등급을 알고 hse:role 로 알려 준다.
     edu·risk·jsa 에는 board.js 가 없어 예전에는 배지가 "로그인"으로 고정됐다.
     같은 Supabase 프로젝트의 공개 키로 세션을 읽고 등급(hse_my_role)을 조회해
     로그인 상태·회원 등급을 그린다(비로그인 → "로그인").
     · 이 클라이언트는 토큰을 새로 고치지 않는다(autoRefreshToken:false).
       각 페이지 모듈(edu.js/risk.js/jsa.js)이 이미 세션을 유지하므로
       여러 인스턴스가 동시에 갱신을 시도하지 않게 한다.
     · 라이브러리 도착은 공용 로더(HSELibs)의 완료 Promise 로 기다린다.
       로컬 벤더 사본 → 다중 CDN 폴백이 아무리 느려도 끝까지 기다렸다가 붙으면 그리고,
       후보를 전부 실패한 경우에만 조용히 끝낸다(배지는 '로그인' 그대로).
       2026-12-13 이전에는 100ms×40회(약 4초) 폴링하다 포기해서, 느린 CDN 폴백에는
       배지가 영영 갱신되지 않았다. */
  var SB = {
    url: 'https://brvimcswnwizbmipukpe.supabase.co',
    key: 'sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe'   /* 공개(publishable) 키 — board.js·settings.js 와 같은 값 */
  };

  function sessionName(user) {
    if (!user) return '';
    var m = user.user_metadata || {};
    return m.name || m.full_name || m.nickname || user.email || '';
  }

  /* supabase-js 가 준비될 때까지 기다리는 Promise<boolean>.
     이미 있으면 즉시 true, 없으면 공용 로더(lib-loader)의 완료 Promise.
     로더가 없는 페이지에서는 즉시 false — 4초 폴링 같은 자체 재시도는 두지 않는다. */
  function whenSupabase() {
    if (window.supabase && window.supabase.createClient) return Promise.resolve(true);
    if (window.HSELibs) {
      if (typeof window.HSELibs.ensureSupabase === 'function') return window.HSELibs.ensureSupabase();
      if (typeof window.HSELibs.load === 'function') return window.HSELibs.load('supabase');
    }
    return Promise.resolve(false);
  }

  function syncRoleFromSession() {
    /* 3단계: 모든 페이지의 배지·등급은 공통 인증 모듈이 그린다(아래 코드는 예비). */
    if (window.HSEAuth) return;
    if (!el.role || window.HB) return;      // 첫 화면은 board.js 가 맡는다

    /* 페이지에 따라 supabase-js 를 나중에 불러오는 곳(jsa)이 있다.
       공용 로더의 완료 Promise 로 "끝까지" 기다린다 — 폴링·포기 시간 없음. */
    whenSupabase().then(function (ok) {
      if (!ok || !window.supabase || !window.supabase.createClient) return;   // 전부 실패 → 조용히 종료
      connect();
    }, function () { /* 로더가 없거나 예외 → 조용히 종료 */ });

    function connect() {
      var client;
      try {
        client = window.supabase.createClient(SB.url, SB.key, {
          auth: { persistSession: true, autoRefreshToken: false, detectSessionInUrl: false }
        });
      } catch (err) { return; }

      function apply(session) {
        var user = session && session.user;
        if (!user) { paintRole({ role: null, name: '', ready: true, session: false }); return; }
        var name = sessionName(user), done = false;
        var timer = setTimeout(function () {
          if (done) return;
          done = true;
          paintRole({ role: 'member', name: name, ready: true, session: true });
        }, 4000);
        var settle = function (role) {
          if (done) return;
          done = true; clearTimeout(timer);
          paintRole({ role: role || 'member', name: name, ready: true, session: true });
        };
        try {
          client.rpc('hse_my_role').then(function (res) {
            settle((res && typeof res.data === 'string') ? res.data : '');
          }, function () { settle(''); });
        } catch (err) { settle(''); }
      }

      try {
        client.auth.getSession().then(function (res) {
          apply(res && res.data && res.data.session);
        }, function () { paintRole(null); });
        client.auth.onAuthStateChange(function (evt, session) { apply(session); });
      } catch (err) {}
    }
  }


  /* ---------------- 맨 위로 (하위 페이지 공통, 2단계) ----------------
     첫 화면(index)은 자체 버튼(#scrollTopBtn)을 쓰고, 그 밖의 페이지에만 만든다.
     HSE AI 버튼 위에 12px 간격으로 쌓이고, AI 패널이 열리면 숨는다. */
  function initTopButton() {
    if (document.getElementById('scrollTopBtn') || document.querySelector('.hb-totop')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hb-totop print-hide';
    btn.setAttribute('aria-label', '맨 위로 이동');
    btn.setAttribute('title', '맨 위로 이동');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 19V6M6 11l6-6 6 6" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    btn.addEventListener('click', function () {
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    });
    document.body.appendChild(btn);
    function panelOpen() {
      var p = document.getElementById('hseAgentPanel');
      return !!(p && !p.classList.contains('hidden'));
    }
    function paint() {
      var on = window.scrollY > 480 && !panelOpen();
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-hidden', on ? 'false' : 'true');
      btn.tabIndex = on ? 0 : -1;
    }
    window.addEventListener('scroll', paint, { passive: true });
    window.addEventListener('resize', paint);
    var panel = document.getElementById('hseAgentPanel');
    if (panel && window.MutationObserver) {
      new MutationObserver(paint).observe(panel, { attributes: true, attributeFilter: ['class'] });
    }
    paint();
  }

  /* ---------------- 플로팅 뒤로 (2단계 Step 9) ----------------
     Step 8 에서는 목록 맨 위에 정적인 `← 뒤로` 를 두었다. 목록이 길면 스크롤을 올려야
     누를 수 있어서, 스크롤해도 화면에 따라오는 플로팅 알약(#hbBackBar)으로 바꿨다.
       · 첫 화면(index)은 탭마다 화면이 바뀌므로 index 스크립트(HU)가
         HBShell.floatBack.setShown() 으로 보임/숨김을 정한다.
       · edu·jsa·risk 같은 하위 페이지(data-hb-page)는 여기서 스스로 만든다(항상 보임 — 홈이 아님).
       · 위치는 좌측 하단(한 손으로 닿는 자리). HSE AI 는 우측 하단이라 겹치지 않는다.
       · AI 패널이 열리면 패널 "위"로 올려 입력창·대화를 가리지 않고, 누르면 패널을 닫는다.
       · 올릴 자리가 없으면(모바일처럼 패널이 화면 위쪽까지 차는 경우) 버튼을 숨긴다 —
         패널 하단 안내 문구를 덮거나 헤더와 겹치는 것보다, 패널 자체의 ✕ 닫기를 쓰는 편이 낫다.
       · 화면을 가득 덮는 모달은 가운데 흰 카드가 좌측 여백까지 차지하면(좁은 화면)
         카드 내용을 가리지 않도록 버튼을 숨긴다(모달 자체에 ✕ 닫기가 있다).
         넓은 화면처럼 카드 왼쪽에 여백이 있으면 그 자리에 그대로 보인다. */
  var FB = { el: null, btn: null, on: false, watched: false };
  var BAR_GAP = 10;         /* 패널 위로 띄우는 간격(px) */
  var BAR_ROOM_TOP = 104;   /* 이보다 위로 올라가야 하면 헤더를 덮는다 — 그때는 버튼을 숨긴다 */
  var BAR_BOTTOM = 14;      /* 기본 자리(css 의 bottom 14~16px) — 패널이 이 자리를 덮는지 본다 */

  function anyOpenModal() {
    var list = qa('.hb-modal'), i, m, cs;
    for (i = 0; i < list.length; i++) {
      m = list[i];
      if (m.classList.contains('hidden')) continue;
      cs = window.getComputedStyle(m);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      return m;
    }
    return null;
  }

  function ensureFloatBack() {
    if (FB.el) return;
    var wrap = document.createElement('div');
    wrap.id = 'hbBackBar';
    wrap.className = 'hb-floatback print-hide';
    wrap.hidden = true;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'hbBackBtn';
    btn.className = 'hb-floatback-btn';
    btn.setAttribute('aria-label', '이전 화면으로 돌아가기');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 5l-7 7 7 7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>뒤로</span>';
    btn.addEventListener('click', function () { goBack(); });
    wrap.appendChild(btn);
    document.body.appendChild(wrap);
    FB.el = wrap;
    FB.btn = btn;
  }

  /* 첫 화면(index)은 HU.back 이 AI 패널·상세 모달 → 이전 화면 순서로 닫는다.
     하위 페이지는 같은 사이트에서 들어왔으면 히스토리로(아이폰 스와이프와 같은 길),
     새 탭·직접 링크로 열었으면 첫 화면(index.html)으로 보낸다. */
  function goBack() {
    if (window.HU && typeof window.HU.back === 'function') {
      try { window.HU.back(); return; } catch (e) {}
    }
    var sameSite = false;
    try { sameSite = !!document.referrer && new URL(document.referrer).origin === location.origin; } catch (e) {}
    if (sameSite && window.history.length > 1) { window.history.back(); return; }
    location.href = 'index.html';
  }

  function panelEl() {
    var p = document.getElementById('hseAgentPanel');
    return p && !p.classList.contains('hidden') ? p : null;
  }

  /* data-hb-fab-avoid 가 붙은 카드(예: JSA 「전송 전 민감정보 가림」)가 버튼 자리 위로
     내려오는지 — 알약 영역의 실제 요소를 찍어 본다(카드가 지나가면 false). */
  function avoiderAtButton() {
    if (!document.elementsFromPoint) return false;
    var bw = (FB.el && Math.round(FB.el.getBoundingClientRect().width)) || 96;
    var bh = (FB.el && Math.round(FB.el.getBoundingClientRect().height)) || 44;
    var left = window.innerWidth <= 767 ? 12 : 16;
    var y = Math.round(window.innerHeight - BAR_BOTTOM - bh / 2);
    var xs = [left + 6, left + bw / 2];
    for (var i = 0; i < xs.length; i++) {
      var els = document.elementsFromPoint(xs[i], y) || [];
      for (var j = 0; j < els.length; j++) {
        var el = els[j];
        if (el && el.closest && el.closest('[data-hb-fab-avoid]')) return true;
      }
    }
    return false;
  }

  function modalCoversButton() {
    var m = anyOpenModal();
    if (!m) return false;
    var card = m.firstElementChild || m;
    var box = card.getBoundingClientRect();
    var w = FB.el ? FB.el.getBoundingClientRect().width : 96;
    var left = window.innerWidth <= 767 ? 12 : 16;
    return box.left < left + w + 8;
  }

  function syncFloatBack() {
    if (!FB.el) return;
    ensureFloatBack();
    var panel = panelEl();
    /* 하위 페이지: 화면 맨 위(히어로)에서는 '뒤로'를 띄우지 않는다.
       스크롤을 내려 헤더가 사라진 뒤에만 보여 첫 화면의 큰 카드·버튼을 가리지 않게. */
    var sub = !!document.body.getAttribute('data-hb-page');
    var topZone = sub && window.scrollY < 160;
    /* 전체 메뉴(≡) 드로어가 열려 있으면 좌측 하단 플로팅 버튼은 숨긴다.
       2026-12-14 사용자 제보(IMG_9765): 드로어 하단 안내 문구 위에 '← 뒤로'가 겹쳐 글자를 가렸다.
       드로어(client 로 '닫기' 가능)가 열린 동안에는 버튼이 필요 없다. */
    var menuOpenNow = document.body.classList.contains('hb-menu-open');
    /* 개인 모드(내 작업실)에서는 화면 전환을 헤더의 '← 포털로'가 맡으므로 띄우지 않는다. */
    var wsMode = document.body.getAttribute('data-portal-view') === 'workspace';
    var show = (FB.on && !topZone && !menuOpenNow && !wsMode) || (!!panel && !menuOpenNow);
    if (show && modalCoversButton()) show = false;
    /* 2026-12-16 제보(IMG_9868): JSA 「전송 전 민감정보 가림」 카드의 마지막 문구가
       좌측 하단 「← 뒤로」 알약에 가렸다. data-hb-fab-avoid 가 붙은 카드가 알약 자리까지
       내려오면 알약을 잠시 숨기고, 그 카드가 지나가면 다시 보인다. */
    if (show && avoiderAtButton()) show = false;
    FB.el.hidden = !show;
    FB.el.style.top = '';
    FB.el.style.bottom = '';
    if (!show) return;
    if (panel) {
      /* 패널이 '뒤로' 자리(좌측 하단)까지 덮을 때만 패널 위 10px 로 올린다.
         덮지 않으면(PC 처럼 패널이 우측에 떠 있을 때) 기본 자리에 그대로 둔다.
         올릴 자리가 헤더(약 94px)와 겹칠 만큼이면 버튼을 숨긴다
         — 2026-12-16 사용자 제보(IMG_9856: 390x844 에서 패널이 화면을 거의 다 덮어
         '← 뒤로' 알약이 하단 안내 문구를 가렸다). */
      var box = panel.getBoundingClientRect();
      var bw = Math.round(FB.el.getBoundingClientRect().width) || 96;
      var bh = Math.round(FB.el.getBoundingClientRect().height) || 44;
      var gapLeft = window.innerWidth <= 767 ? 12 : 16;
      var defTop = window.innerHeight - BAR_BOTTOM - bh;
      var coversBar = box.left < gapLeft + bw + 8 && box.bottom > defTop - 8;
      if (coversBar) {
        var top = Math.round(box.top);
        if (top - BAR_GAP - bh < BAR_ROOM_TOP) { FB.el.hidden = true; return; }
        FB.el.style.bottom = Math.max(0, Math.round(window.innerHeight - top + BAR_GAP)) + 'px';
      }
    }
  }

  function initFloatBack() {
    ensureFloatBack();
    /* 하위 페이지는 홈이 없으므로 늘 보인다 */
    if (document.body.getAttribute('data-hb-page')) FB.on = true;
    syncFloatBack();
    window.addEventListener('resize', syncFloatBack);
    window.addEventListener('scroll', syncFloatBack, { passive: true });
    var panel = document.getElementById('hseAgentPanel');
    if (panel && window.MutationObserver) {
      new MutationObserver(syncFloatBack).observe(panel, { attributes: true, attributeFilter: ['class'] });
    }
    if (panel && window.ResizeObserver) {
      try { new ResizeObserver(syncFloatBack).observe(panel); } catch (e) {}
    }
    if (window.MutationObserver) {
      new MutationObserver(syncFloatBack).observe(document.body, { attributes: true, attributeFilter: ['class'] });
      /* 모달(상세·글쓰기·로그인·게시판)이 열리거나 닫히면 좌측 여백을 다시 본다 */
      qa('.hb-modal').forEach(function (m) {
        new MutationObserver(syncFloatBack).observe(m, { attributes: true, attributeFilter: ['class'] });
      });
    }
  }

  /* ---------------- 공개 API ---------------- */
  window.HBShell = {
    setActive: setActive,
    floatBack: {
      setShown: function (on) { FB.on = !!on; ensureFloatBack(); syncFloatBack(); },
      sync: syncFloatBack,
      el: function () { return FB.el; }
    },
    setRole: function (role, name) { paintRole({ role: role, name: name || '', ready: true, session: !!role }); },
    closeMenu: closeMenu,
    openMenu: openMenu,
    refresh: function () { syncNavFromLocation(); }
  };

  /* ---------------- 개인 모드에서 넘어온 하위 페이지 (2026-12-14) ----------------
     작업실에서 jsa.html?from=workspace · edu.html?from=workspace · risk.html?from=workspace 로
     들어오면 화면 맨 위에 '← 내 작업실' 복귀 동선을 둔다. 본문을 밀지 않고 첫 카드 위에 한 줄로 놓는다. */
  function initWorkspaceEntry() {
    var from = '';
    try { from = new URLSearchParams(location.search).get('from') || ''; } catch (e) { from = ''; }
    if (from !== 'workspace') return;
    var main = q('main');
    if (!main || document.getElementById('uhWsEntry')) return;
    document.body.classList.add('from-workspace');
    var row = document.createElement('div');
    row.id = 'uhWsEntry';
    row.className = 'uh-ws-entry print-hide';
    row.innerHTML = '<a href="index.html#workspace"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg><span>내 작업실</span></a>'
      + '<span class="uh-ws-entry-t">작업실 흐름으로 돌아갑니다 — 포털로 나가지 않습니다</span>';
    main.insertBefore(row, main.firstChild);
  }

  function bootShell() { init(); initTopButton(); initFloatBack(); initWorkspaceEntry(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootShell);
  else bootShell();
})();
