/* ============================================================
   HSE Insight Hub — 개인 모드 · 내 작업실 (js/workspace.js)
   ------------------------------------------------------------
   2026-12-14 시안 겸 실동작:
     포털 헤더의 [작업공간] 또는 #workspace 로 들어오면 포털 화면에서 완전히
     분리된 개인 모드로 전환한다.
       · 상단 바: [← 포털로 | 내 작업실 | 내 작업실·내 JSA·교육·학습 기록·저장함·내 글 | 계정]
       · 포털 4대 축 메뉴·모바일 축 바·통합검색·히어로·포털 탭은 모두 숨긴다(css/unified.css).
       · 탭 5종의 내용은 이 브라우저와 내 계정에 이미 쌓인 실제 기록만 읽어 그린다.
           - 내 JSA      : localStorage(hse.jsa.docs.v1·hse.jsa.cache.v1) + 내 계정 jsa_documents
           - 교육·학습 기록 : localStorage(hsehub.edu.v2) + data/edu/catalog.json + 발급한 이수 기록
           - 저장함      : 포털에서 ★ 로 담은 항목(hsehub.ws.saved.v1) + 최근 본 화학물질(hsehub.ws.chem.v1)
           - 내 글      : 게시판 뷰 hse_posts_public 의 is_mine=true (로그인한 본인 글만)
       · 정회원이 아니면 아무것도 그리지 않는다 — #workspaceGate 안내만 보인다(권한 우회 없음).
         게이트의 '샘플 미리보기'는 실제 데이터를 읽지 않는 정적 안내다.
   ============================================================ */
(function () {
  'use strict';

  var TABS = ['home', 'class', 'jsa', 'edu', 'cert', 'saved', 'posts'];
  /* 예전 이름(quiz) → 자격시험(cert). 저장된 탭 이름이 남아 있어도 열린다. */
  var TAB_ALIAS = { quiz: 'cert' };
  var LS = {
    saved: 'hsehub.ws.saved.v1',
    chem: 'hsehub.ws.chem.v1',
    tab: 'hsehub.ws.tab.v1',
    works: 'hsehub.recentWorks.v1'
  };
  /* HSE-INITIAL-STATE-UX-01 — 계정별 소유자 검증 저장소 키(edu.js·risk.js·jsa.js 와 동일 규칙).
     · 구 공용 캐시(hsehub.edu.v2 · hsehub.risk.v1 · hse.jsa.cache.v1)는 소유자 정보가 없어 읽지 않는다.
     · 로그인 계정은 자기 uid 키의 봉투만, 게스트는 게스트 키만 읽는다(fail-closed). */
  var OWNER_FIELDS = ['ownerId', 'owner_id', 'userId', 'user_id'];
  var EDU_PREFIX = 'hsehub.edu.v3.';
  var RISK_PREFIX = 'hsehub.risk.v2.';
  var JSA_CACHE_PREFIX = 'hse.jsa.cache.v2.';
  var MAX_SAVED = 60;
  var MAX_CHEM = 12;

  var S = {
    view: 'portal',
    tab: 'home',
    catalog: null,        /* edu catalog (한 번만 받는다 · 공개 데이터 — 계정 epoch 와 분리) */
    riskCat: null,
    jsaRemote: null,      /* 내 계정 jsa_documents 요약 — 현재 uid 검증된 행만 */
    jsaRemoteUid: '',
    eduRemote: null,      /* 내 계정 hse_edu_progress · hse_edu_certificates — 현재 uid 검증된 행만 */
    eduRemoteUid: '',
    posts: null,
    postsUid: '',
    postsLoaded: false,
    detail: { id: '', title: '' },
    lawStarBound: false,
    chemBound: false,
    wrapped: {},
    /* 데이터 상태 분리 — pending | error | ok (ok 이후에만 actual empty 를 표시한다) */
    epoch: 0,
    status: { jsaRemote: 'idle', catalog: 'idle', riskCat: 'idle', posts: 'idle', eduRemote: 'idle' },
    inflight: {},
    /* 공개 카탈로그(교육·위험성평가)는 계정과 무관한 공개 데이터다 — 계정 epoch 가 아니라 요청 세대(seq)로만 최신 요청을 가린다. */
    catalogSeq: 0, riskCatSeq: 0,
    /* F-01 — 카탈로그 완료(성공·실패) 뒤 홈 「이어서 하기」를 다시 그릴 대기 토큰(최신 1개만 유효) */
    homeCatalogWait: null
  };

  function $(id) { return document.getElementById(id); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function lsGet(key, dv) {
    try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : dv; } catch (e) { return dv; }
  }
  function lsSet(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch (e) { return false; }
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDate(v) {
    if (!v) return '';
    var d = new Date(v);
    if (isNaN(d.getTime())) return String(v).slice(0, 10).replace(/-/g, '.');
    return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate());
  }
  function relWhen(ts) {
    var t = Date.parse(ts || '') || Number(ts) || 0;
    if (!t) return '';
    var diff = Date.now() - t;
    if (diff < 0) return '예정';
    var m = Math.floor(diff / 60000);
    if (m < 1) return '방금';
    if (m < 60) return m + '분 전';
    var h = Math.floor(m / 60);
    if (h < 24) return h + '시간 전';
    var d = Math.floor(h / 24);
    if (d === 1) return '어제';
    if (d < 7) return d + '일 전';
    if (d < 30) return Math.floor(d / 7) + '주 전';
    return fmtDate(ts);
  }
  function toast(msg, kind) {
    var box = $('toastContainer');
    if (!box) { try { console.log('[ws]', msg); } catch (e) {} return; }
    var el = document.createElement('div');
    var tone = kind === 'warn' ? '#B45309' : kind === 'err' ? '#B91C1C' : '#0F172A';
    el.style.cssText = 'background:' + tone + ';color:#fff;font-size:12.5px;font-weight:600;padding:10px 14px;'
      + 'border-radius:12px;box-shadow:0 10px 24px -12px rgba(15,23,42,.6);max-width:420px;margin:0 auto;line-height:1.5';
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(function () { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; }, 3200);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 3600);
  }

  /* ============================================================
     0. HSE-INITIAL-STATE-UX-01 — 소유자 검증 읽기 · 데이터 상태 helpers
     ============================================================ */
  function currentUid() {
    var A = window.HSEAuth;
    try {
      if (A && typeof A.session === 'function') {
        var s = A.session();
        if (s && s.user && s.user.id) return String(s.user.id);
      }
    } catch (e) {}
    var hb = window.HB;
    try {
      if (hb && typeof hb.session === 'function') {
        var s2 = hb.session();
        if (s2 && s2.user && s2.user.id) return String(s2.user.id);
      }
    } catch (e) {}
    return '';
  }
  function wsClient() {
    var A = window.HSEAuth, hb = window.HB;
    try { if (A && typeof A.client === 'function') { var c = A.client(); if (c) return c; } } catch (e) {}
    try { if (hb && typeof hb.client === 'function') { var c2 = hb.client(); if (c2) return c2; } } catch (e) {}
    return null;
  }
  function ownerValuesOf(obj) {
    var out = [];
    if (!obj || typeof obj !== 'object') return out;
    for (var i = 0; i < OWNER_FIELDS.length; i++) {
      var k = OWNER_FIELDS[i];
      if (Object.prototype.hasOwnProperty.call(obj, k)) out.push(String(obj[k] == null ? '' : obj[k]));
    }
    return out;
  }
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
  function ownerValuesConsistent(vals, uid) {
    for (var i = 0; i < vals.length; i++) {
      if (!uid) return false;
      if (String(vals[i]) !== String(uid)) return false;
    }
    return true;
  }
  /* edu(v3) · risk(v2) 저장 봉투 {v, ownerId|guest:true, store} — 소유자 필드가 하나라도 어긋나면 거부 */
  function readOwnerEnvelope(key, uid, ver) {
    if (!uid || !key) return null;
    var raw = null;
    try { raw = localStorage.getItem(key); } catch (e) { return null; }
    if (!raw) return null;
    try {
      var box = JSON.parse(raw);
      if (!box || typeof box !== 'object' || Array.isArray(box) || box.v !== ver) return null;
      if (!Object.prototype.hasOwnProperty.call(box, 'ownerId') || String(box.ownerId) !== String(uid)) return null;
      if (box.guest === true) return null;
      if (!ownerValuesConsistent(ownerValuesOf(box), uid)) return null;
      var st = box.store;
      if (!st || typeof st !== 'object' || Array.isArray(st)) return null;
      if (!ownerValuesConsistent(deepOwnerValues(st), uid)) return null;
      return st;
    } catch (e) { return null; }
  }
  function readEduStore(uid) { return readOwnerEnvelope(uid ? (EDU_PREFIX + uid) : '', uid, 3); }
  function readRiskStore(uid) { return readOwnerEnvelope(uid ? (RISK_PREFIX + uid) : '', uid, 2); }
  /* JSA 계정 캐시(hse.jsa.cache.v2.<uid>) — jsa.js readOwnerCache 와 같은 검증.
     봉투와 각 문서의 모든 소유자 필드가 현재 uid 와 일치할 때만 읽는다. */
  function jsaOwnerMatches(obj, uid) {
    if (!uid || !obj || typeof obj !== 'object') return false;
    var f = ownerValuesOf(obj);
    if (!f.length) return false;
    for (var i = 0; i < f.length; i++) if (String(f[i]) !== String(uid)) return false;
    return true;
  }
  function readWorkspaceJsa(uid) {
    if (!uid) return [];   /* 작업공간은 정회원 전용 — 게스트 저장소·구 공용 캐시를 읽지 않는다 */
    var raw = null;
    try { raw = localStorage.getItem(JSA_CACHE_PREFIX + uid); } catch (e) { return []; }
    if (!raw) return [];
    try {
      var box = JSON.parse(raw);
      if (!box || typeof box !== 'object' || Array.isArray(box) || box.v !== 2) return [];
      if (!jsaOwnerMatches(box, uid)) return [];
      var arr = Array.isArray(box.docs) ? box.docs : [];
      return arr.filter(function (d) { return d && d.id && jsaOwnerMatches(d, uid); })
        .map(function (d) { return Object.assign({}, d, { ownerId: uid }); });
    } catch (e) { return []; }
  }

  function pendingHtml(label) {
    return '<div class="ws-empty" role="status" aria-live="polite" data-data-state="pending" aria-busy="true"><p><b>' + esc(label || '불러오는 중…') + '</b></p></div>';
  }
  function errorHtml(title, sub, retry) {
    return '<div class="ws-empty" role="alert" data-data-state="error"><p><b>' + esc(title) + '</b></p>'
      + (sub ? '<p>' + esc(sub) + '</p>' : '')
      + '<button type="button" class="uh-btn uh-btn-sm" data-ws-retry="' + esc(retry || '') + '">다시 시도</button></div>';
  }
  function markBox(box, state) {
    if (!box) return;
    box.setAttribute('data-data-state', state);
    box.setAttribute('aria-busy', state === 'pending' ? 'true' : 'false');
  }
  function epochOk(ep) { return ep === S.epoch; }

  /* F-01 — 빈 계정의 홈 「이어서 하기」가 카탈로그 대기(pending)에 머물지 않도록,
     카탈로그가 끝(성공·실패)나면 renderHome 을 한 번 다시 그린다.
     · 현재 owner·epoch·view·tab 이 예약 시점과 모두 같을 때만 실행한다(계정 전환 뒤 stale 콜백 무시).
     · 같은 대기에 콜백이 겹치면 최신 토큰만 살아남게 해 중복 렌더·중복 조회를 막는다. */
  function scheduleHomeAfterCatalog(uid) {
    var token = { ep: S.epoch, uid: uid, view: S.view, tab: S.tab };
    S.homeCatalogWait = token;
    var p = (S.status.catalog === 'pending' && S.inflight.catalog) ? S.inflight.catalog
      : (S.status.catalog === 'idle' ? loadCatalog() : null);
    if (!p || typeof p.then !== 'function') return;
    p.then(function () {
      if (S.homeCatalogWait !== token) return;
      S.homeCatalogWait = null;
      if (!epochOk(token.ep) || currentUid() !== token.uid) return;
      if (token.view !== 'workspace' || token.tab !== 'home') return;
      if (S.view !== token.view || S.tab !== token.tab) return;
      if (S.status.catalog === 'pending') return;   /* 새 조회가 진행 중이면 그 조회의 콜백에 맡긴다 */
      renderHome();
    });
  }

  /* ============================================================
     1. 상단 바 · 탭 전환
     ============================================================ */
  function cap(k) { return k.charAt(0).toUpperCase() + k.slice(1); }

  function readTab() {
    var t = '';
    try { t = sessionStorage.getItem(LS.tab) || ''; } catch (e) {}
    if (TAB_ALIAS[t]) t = TAB_ALIAS[t];
    return TABS.indexOf(t) > -1 ? t : 'home';
  }

  var HEAD = {
    home: ['내 작업실', '하던 작업을 그대로 이어서 — JSA·강의·저장한 자료·내 글을 이 한 화면에서 엽니다.'],
    class: ['내 강의실', '지금 듣고 있는 안전교육을 마지막 교시부터 그대로 이어 듣습니다. 교시를 마치면 다음 교시가 열립니다.'],
    jsa: ['내 JSA', '이 브라우저와 내 계정에 저장된 작업안전분석(JSA)입니다. 열어서 고치거나 PDF로 다시 출력하세요.'],
    edu: ['교육·학습 기록', '수강 중인 과정의 진도와 학습 기록을 모아 봅니다. 모든 교시를 마치면 이수 기록을 남길 수 있습니다.'],
    cert: ['자격시험', (window.HSECS && window.HSECS.certBlocked)
      ? '자격시험 모의고사를 개편 준비 중입니다. 그동안 오늘의 브리핑·법령 검색·AI 위험성평가 (JSA 등)는 그대로 쓸 수 있습니다.'
      : '산업안전지도사(화공안전) 1차 객관식·2차 서술을 직접 풀고 채점합니다 — 점수·해설·오답 노트까지 한 화면.'],
    saved: ['저장함', '포털에서 ★로 담은 자료와 최근에 열어 본 화학물질을 모았습니다.'],
    posts: ['내 글', '정보공유 게시판에 내가 쓴 글입니다. 누르면 그 글로 이동합니다.']
  };

  function certOn() {
    /* 「자격시험」 탭은 켠 사람만 — 기본 OFF (js/cert-quiz.js HSCQ.enabled) */
    try { return !!(window.HSCQ && typeof HSCQ.enabled === 'function' && HSCQ.enabled()); } catch (e) { return false; }
  }

  function setTab(t, silent) {
    if (TAB_ALIAS[t]) t = TAB_ALIAS[t];
    if (TABS.indexOf(t) < 0) t = 'home';
    if (t === 'cert' && !certOn()) t = 'home';
    S.tab = t;
    var tabsEl = document.querySelector('.uh-ws-tabs');
    var h = HEAD[t] || HEAD.home;
    if ($('mxWsTitle')) $('mxWsTitle').textContent = h[0];
    if ($('wsHeadSub')) $('wsHeadSub').textContent = h[1];
    try { sessionStorage.setItem(LS.tab, t); } catch (e) {}
    TABS.forEach(function (k) {
      var p = $('wsPanel' + cap(k));
      if (p) p.hidden = (k !== t);
      var b = document.querySelector('[data-ws-tab="' + k + '"]');
      if (b) {
        b.setAttribute('aria-selected', k === t ? 'true' : 'false');
        b.tabIndex = k === t ? 0 : -1;
        b.classList.toggle('is-on', k === t);
        /* 모바일 탭 줄은 한 줄 스크롤이다 — 고른 탭이 가려지지 않게 좌우로 밀어 준다 */
        if (k === t && tabsEl) {
          var left = b.offsetLeft;
          var right = left + b.offsetWidth;
          if (left < tabsEl.scrollLeft) tabsEl.scrollLeft = Math.max(0, left - 8);
          else if (right > tabsEl.scrollLeft + tabsEl.clientWidth) tabsEl.scrollLeft = right - tabsEl.clientWidth + 8;
        }
      }
    });
    renderTab(t);
    if (!silent) {
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    }
  }

  function onView(view) {
    S.view = view;
    var bar = $('uhWsBar');
    var on = view === 'workspace';
    if (bar) bar.hidden = !on;
    document.body.classList.toggle('uh-workspace', on);
    if (!on) return;
    /* 포털 메뉴·검색줄·드로어·축 시트가 열린 채 남지 않게 */
    if (window.HSENav && typeof HSENav.close === 'function') { try { HSENav.close(); } catch (e) {} }
    if (window.HBShell && typeof HBShell.closeMenu === 'function') { try { HBShell.closeMenu(false); } catch (e) {} }
    var row = $('uhSearchRow');
    if (row) row.hidden = true;
    setTab(S.tab || readTab(), true);
    if (window.HSCQ && typeof HSCQ.applyVisibility === 'function') { try { HSCQ.applyVisibility(); } catch (e) {} }
    bindChemWatch();
    bindLawStar();
  }

  function bindTabs() {
    document.addEventListener('click', function (e) {
      var tab = e.target.closest && e.target.closest('[data-ws-tab]');
      if (tab) {
        e.preventDefault();
        setTab(tab.getAttribute('data-ws-tab'));
        return;
      }
      if (e.target.closest && e.target.closest('[data-ws-portal]')) {
        e.preventDefault();
        if (window.HU && typeof HU.setPortalView === 'function') HU.setPortalView('portal');
        return;
      }
      var write = e.target.closest && e.target.closest('[data-ws-write]');
      if (write) {
        e.preventDefault();
        if (window.HB && typeof HB.openWrite === 'function') HB.openWrite();
        else location.href = 'index.html#board';
        return;
      }
    });
    /* 탭 좌우 이동(←/→) */
    var tabsEl = document.querySelector('.uh-ws-tabs');
    if (tabsEl) {
      tabsEl.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        var i = TABS.indexOf(S.tab);
        var step = e.key === 'ArrowRight' ? 1 : -1;
        /* 숨김 탭(자격시험 OFF)은 건너뛴다 */
        for (var guard = 0; guard < TABS.length; guard++) {
          i = (i + step + TABS.length) % TABS.length;
          if (TABS[i] !== 'cert' || certOn()) break;
        }
        setTab(TABS[i]);
        var b = document.querySelector('[data-ws-tab="' + TABS[i] + '"]');
        if (b) { try { b.focus(); } catch (err) {} }
      });
    }
    var portalBtn = $('uhWsPortal');
    if (portalBtn) {
      portalBtn.addEventListener('click', function (e) {
        e.preventDefault();
        if (window.HU && typeof HU.setPortalView === 'function') HU.setPortalView('portal');
      });
    }
    /* 게이트의 샘플 미리보기 */
    var sBtn = $('wsSampleBtn');
    if (sBtn) {
      sBtn.addEventListener('click', function () {
        var box = $('wsSamplePreview');
        if (!box) return;
        var on = box.hidden;
        box.hidden = !on;
        sBtn.setAttribute('aria-expanded', on ? 'true' : 'false');
      });
    }
  }

  /* ============================================================
     2. 공통 행 HTML
     ============================================================ */
  function rowHtml(o) {
    var tag = o.tag ? '<span class="ws-row-tag ' + (o.tone || '') + '">' + esc(o.tag) + '</span>' : '';
    var when = o.when ? '<span class="ws-row-when">' + esc(o.when) + '</span>' : '';
    var acts = (o.actions || []).map(function (a, i) {
      return '<a class="ws-row-act' + (a.primary ? ' primary' : '') + '" href="' + esc(a.href) + '"'
        + (a.attrs || '') + '>' + esc(a.label) + '</a>';
    }).join('');
    /* 행 전체를 링크로 감싸면 그 안의 '열어 수정/PDF' 링크와 겹쳐(<a> 안 <a>) 브라우저가
       마크업을 끊는다. 그래서 행은 div 로 두고 제목만 링크로 만든다. */
    var title = o.href
      ? '<a class="ws-row-t ws-row-tlink" href="' + esc(o.href) + '"' + (o.attrs || '') + '>' + esc(o.title || '') + '</a>'
      : '<span class="ws-row-t">' + esc(o.title || '') + '</span>';
    var inner = '<div class="ws-row-main">' + tag + title
      + (o.sub ? '<span class="ws-row-sub">' + esc(o.sub) + '</span>' : '')
      + (o.bar != null ? '<span class="ws-row-bar"><i style="width:' + Math.max(0, Math.min(100, o.bar)) + '%"></i></span>' : '')
      + '</div>' + when + (acts ? '<span class="ws-row-acts">' + acts + '</span>' : '');
    return '<div class="ws-row">' + inner + '</div>';
  }
  function emptyHtml(title, sub, href, label) {
    return '<div class="ws-empty"><p><b>' + esc(title) + '</b></p>'
      + (sub ? '<p>' + esc(sub) + '</p>' : '')
      + (href ? '<a class="uh-btn uh-btn-sm uh-btn-primary" href="' + esc(href) + '">' + esc(label || '시작하기') + '</a>' : '')
      + '</div>';
  }

  /* ============================================================
     3. ① 내 작업실 — 이어서 하기
     ============================================================ */
  function readWorks() {
    var v = lsGet(LS.works, []);
    return Array.isArray(v) ? v.filter(function (x) { return x && x.title; }).slice(0, 3) : [];
  }

  function renderHome() {
    var box = $('wsContinueList');
    if (!box) return;
    var uid = currentUid();
    /* 데이터 상태 분리 — 원격 목록이 도착하기 전에는 0건/없음이라고 그리지 않는다 */
    if (uid && S.status.jsaRemote === 'idle') {
      var epHome = S.epoch;
      loadJsaRemote().then(function () {
        if (!epochOk(epHome) || currentUid() !== uid || S.view !== 'workspace' || S.tab !== 'home') return;
        renderHome();
      });
    }
    renderHomeClass();
    var st = S.status.jsaRemote;
    if (uid && (st === 'idle' || st === 'pending')) {
      markBox(box, 'pending');
      box.innerHTML = pendingHtml('이어서 할 작업을 불러오는 중…');
      return;
    }
    if (!uid || st === 'error') {
      markBox(box, 'error');
      box.innerHTML = errorHtml('이어서 할 작업을 불러오지 못했습니다', '네트워크를 확인한 뒤 다시 시도해 주세요.', 'home');
      return;
    }
    markBox(box, 'ok');
    var cards = [];

    /* 최근 JSA (이 브라우저·내 계정) */
    var jsa = jsaDocs()[0];
    if (jsa) {
      cards.push({
        kind: 'AI 위험성평가 (JSA 등)',
        title: (jsa.meta && (jsa.meta.taskName || jsa.meta.docNo)) || '내 JSA',
        sub: [(jsa.meta && jsa.meta.docNo), 'Rev ' + ((jsa.meta && jsa.meta.rev) || 0), relWhen(jsa.updatedAt)].filter(Boolean).join(' · '),
        when: '수정',
        href: 'jsa.html?from=workspace&doc=' + encodeURIComponent(jsa.id),
        icon: '<path d="M7 3h7l4 4v14H7z"/><path d="M10 11h6M10 15h4"/>'
      });
    }

    /* 위험성평가 */
    var risk = riskProgress();
    if (risk && risk.done > 0) {
      cards.push({
        kind: '위험성평가',
        title: risk.lastTitle || '위험성평가 아카데미',
        sub: '이수 모듈 ' + risk.done + '개' + (risk.lastId ? ' · 최근 ' + risk.lastId : ''),
        when: '계속',
        href: risk.lastId ? ('risk.html?from=workspace#/module/' + encodeURIComponent(risk.lastId)) : 'risk.html?from=workspace',
        icon: '<path d="M12 3l8 4v6c0 4.4-3.4 7.6-8 8-4.6-.4-8-3.6-8-8V7l8-4z"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>'
      });
    }

    /* 강의실 데이터 상태 분리 — 완료(ok) 전에는 빈 상태로 단정하지 않고, 오류(error)는 pending 으로 두지 않고 재시도를 보여 준다 */
    var cst = S.status.catalog;
    var classPending = (cst === 'idle' || cst === 'pending');
    var classError = (cst === 'error' || (cst === 'ok' && !S.catalog));

    if (!cards.length && classError) {
      markBox(box, 'error');
      box.innerHTML = errorHtml('이어서 할 작업을 불러오지 못했습니다', '강의실 정보를 불러오지 못했습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.', 'home-class');
      return;
    }

    /* 위 카드들이 비면 최근 방문 기록으로 */
    if (!cards.length && !classPending) {
      readWorks().forEach(function (w) {
        cards.push({ kind: w.kind || '작업', title: w.title, sub: '', when: relWhen(w.ts), href: w.href || 'index.html#workspace', icon: '<circle cx="12" cy="12" r="8.5"/>' });
      });
    }

    if (!cards.length && classPending) {
      box.innerHTML = pendingHtml('이어서 할 작업을 준비하는 중…');
      markBox(box, 'pending');
      scheduleHomeAfterCatalog(uid);
      return;
    }

    if (!cards.length) {
      box.innerHTML = emptyHtml('아직 이어서 할 작업이 없습니다', '새 JSA를 쓰거나 교육을 시작하면 여기에 이어서 하기가 쌓입니다.', 'jsa.html?from=workspace', '첫 AI 위험성평가 만들기');
      return;
    }
    box.innerHTML = cards.slice(0, 3).map(function (c) {
      return '<a class="ws-cont-card" href="' + esc(c.href) + '">'
        + '<span class="ws-cont-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + c.icon + '</svg></span>'
        + '<span class="ws-cont-body"><span class="ws-cont-kind">' + esc(c.kind) + '</span>'
        + '<b class="ws-cont-title">' + esc(c.title) + '</b>'
        + (c.sub ? '<span class="ws-cont-sub">' + esc(c.sub) + '</span>' : '')
        + (c.bar != null ? '<span class="ws-row-bar"><i style="width:' + Math.max(0, Math.min(100, c.bar)) + '%"></i></span>' : '')
        + '</span>'
        + '<span class="ws-cont-go">' + esc(c.when || '열기') + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></span>'
        + '</a>';
    }).join('');
  }

  /* ============================================================
     3-b. 내 강의실 — 지금 듣고 있는 강의(교시·슬라이드까지 이어 듣기)
     ------------------------------------------------------------
     edu.html 이 이 브라우저에 남기는 진도(hsehub.edu.v2)를 그대로 읽는다.
       · courses[과정id].modules[교시no] = { done, score, at }
       · 특별교육(16시간 등)은 1~8교시가 공통(hire8) 교시라 저장 위치가 나뉜다
         → 앞 8교시는 hire8 기록, 9교시부터는 그 과정 기록
     이 화면은 '듣는 중'만 보여 준다. 수료·학습 기록은 「교육·학습 기록」 탭이 맡는다.
     ============================================================ */
  var SPECIAL_IDS = { hire8: 1, special2: 1 };
  function isProC(c) { return !!c && (c.group === 'pro' || c.cat === 'pro'); }
  function isRegC(c) { return !!c && (c.group === 'regular' || c.cat === 'regular'); }
  function isSpecialC(c) { return !!c && !isProC(c) && !isRegC(c) && !SPECIAL_IDS[c.id] && c.cat !== 'common'; }
  function storeDone(store, cid, no) {
    var c = store && store.courses && store.courses[cid];
    return !!(c && c.modules && c.modules[no] && c.modules[no].done);
  }
  function hire8Mods() { return ((eduCourses(S.catalog).filter(function (c) { return c.id === 'hire8'; })[0] || {}).modules) || []; }
  function lectureTitle(c, seq) {
    var special = isSpecialC(c);
    var m = special && seq <= 8 ? hire8Mods()[seq - 1] : (c.modules || [])[special ? seq - 9 : seq - 1];
    return (m && m.title) || ('제' + seq + '교시');
  }
  function classTag(c) {
    if (isProC(c)) return '전문';
    if (isRegC(c)) return '정기';
    if (c.id === 'hire8') return '채용';
    if (c.id === 'special2') return '단기';
    return '특별';
  }
  /* 공통 8교시를 이미 인정받았는지 — edu.js isCommonCredited() 와 같은 기준 */
  function commonCredited(store) {
    var h = store.courses['hire8'];
    if (h && h.modules) {
      var need = hire8Mods().length || 8;
      var n = 0;
      Object.keys(h.modules).forEach(function (k) { if (h.modules[k] && h.modules[k].done) n++; });
      if (n >= need) return true;
    }
    var lg = store.courses['special16'];
    if (lg && lg.modules) {
      var m = 0;
      Object.keys(lg.modules).forEach(function (k) { if (lg.modules[k] && lg.modules[k].done) m++; });
      if (m >= 16) return true;
    }
    return false;
  }
  function lectures() {
    var store = viewEduStore(currentUid());
    if (!store || !store.courses || !S.catalog) return [];
    var credited = commonCredited(store);
    var out = [];
    eduCourses(S.catalog).forEach(function (c) {
      var rec = store.courses[c.id];
      if (!rec) return;
      var special = isSpecialC(c);
      var req = eduReqOf(c);
      var total = special ? 8 + req : req;
      var done = 0, nextSeq = 0, lastAt = '';
      var touch = function (t) {
        if (t && (!lastAt || (Date.parse(t) || 0) > (Date.parse(lastAt) || 0))) lastAt = t;
      };
      if (special && credited) done += 8;
      else if (special) {
        for (var s = 1; s <= 8; s++) {
          if (storeDone(store, 'hire8', s)) {
            done++;
            touch((store.courses.hire8.modules[s] || {}).at);
          } else if (!nextSeq) nextSeq = s;
        }
      }
      (c.modules || []).slice(0, req).forEach(function (m, i) {
        var no = (m && m.no) || (i + 1);
        var dm = rec.modules && rec.modules[no];
        var seq = special ? 9 + i : i + 1;
        if (dm && dm.done) { done++; touch(dm.at); }
        else if (!nextSeq) nextSeq = seq;
      });
      touch(rec.started);
      if (!done && !rec.started) return;
      out.push({
        id: c.id, title: c.title || c.short || c.id, hours: c.hours || '',
        tag: classTag(c), pro: isProC(c), done: done, total: total,
        pct: total ? Math.min(100, Math.round(done / total * 100)) : 0,
        nextSeq: nextSeq, nextTitle: nextSeq ? lectureTitle(c, nextSeq) : '',
        complete: !nextSeq, lastAt: lastAt
      });
    });
    out.sort(function (a, b) { return (Date.parse(b.lastAt) || 0) - (Date.parse(a.lastAt) || 0); });
    return out;
  }
  function learnHref(L) {
    return L.nextSeq
      ? 'edu.html?from=workspace#/learn/' + encodeURIComponent(L.id) + '/' + L.nextSeq
      : 'edu.html?from=workspace#/course/' + encodeURIComponent(L.id);
  }
  function courseHref(id) { return 'edu.html?from=workspace#/course/' + encodeURIComponent(id); }

  /* 첫 화면의 「현재 강의실」 요약 — 듣는 중 2개만 (전체는 내 강의실 탭) */
  function renderHomeClass() {
    var box = $('wsHomeClass');
    if (!box) return;
    var st = S.status.catalog;
    if (st === 'idle' || st === 'pending') {
      markBox(box, 'pending');
      box.innerHTML = pendingHtml('강의실을 불러오는 중…');
      ensureCatalog(function () { if (S.view === 'workspace' && S.tab === 'home') renderHomeClass(); });
      return;
    }
    if (st === 'error' || !S.catalog) {
      markBox(box, 'error');
      box.innerHTML = errorHtml('강의실을 불러오지 못했습니다', '네트워크를 확인한 뒤 다시 시도해 주세요.', 'class');
      return;
    }
    /* 카탈로그 완료만으로 학습 이력을 단정하지 않는다 — 내 계정 서버 기록(진도·수료)을 확인한 뒤에만 그린다. */
    var uid0 = currentUid();
    if (uid0) {
      if (S.status.eduRemote === 'error') {
        markBox(box, 'error');
        box.innerHTML = errorHtml('학습 기록을 불러오지 못했습니다', '네트워크를 확인한 뒤 다시 시도해 주세요.', 'class');
        return;
      }
      if (S.status.eduRemote !== 'ok' || S.eduRemoteUid !== uid0) {
        markBox(box, 'pending');
        box.innerHTML = pendingHtml('학습 기록을 불러오는 중…');
        ensureEduRemote(function () { if (S.view === 'workspace' && S.tab === 'home') renderHomeClass(); });
        return;
      }
    }
    markBox(box, 'ok');
    var all = lectures().filter(function (L) { return !L.complete; });
    var hint = $('wsHomeClassHint');
    if (hint) hint.textContent = all.length ? '듣는 중 ' + all.length + '개 · 최근 학습 순' : '최근 학습 순';
    if (!all.length) {
      box.innerHTML = emptyHtml('듣고 있는 강의가 없습니다', '교육 페이지에서 강의를 고르면 마지막 교시부터 여기에 이어 듣기가 쌓입니다.', 'edu.html?from=workspace', '교육 페이지에서 강의 고르기');
      return;
    }
    box.innerHTML = all.slice(0, 2).map(function (L) {
      return '<div class="ws-row">'
        + '<div class="ws-row-main">'
        + '<span class="ws-row-tag' + (L.pro ? '' : ' amber') + '">' + esc(L.tag) + '</span>'
        + '<a class="ws-row-t ws-row-tlink" href="' + esc(learnHref(L)) + '">' + esc(L.title) + '</a>'
        + '<span class="ws-row-sub">다음 ' + esc(L.nextTitle) + ' · ' + L.done + '/' + L.total + '교시</span>'
        + '<span class="ws-row-bar"><i style="width:' + L.pct + '%"></i></span>'
        + '</div>'
        + '<span class="ws-row-when">' + esc(relWhen(L.lastAt)) + '</span>'
        + '<span class="ws-row-acts"><a class="ws-row-act primary" href="' + esc(learnHref(L)) + '">이어 듣기</a></span>'
        + '</div>';
    }).join('');
  }

  /* 내 강의실 탭 — 듣는 중 강의 전체 + 이어 들을 강의 추천 */
  function renderClass() {
    var box = $('wsClassList');
    if (!box) return;
    var st = S.status.catalog;
    if (st === 'idle' || st === 'pending') {
      markBox(box, 'pending');
      box.innerHTML = pendingHtml('강의실을 불러오는 중…');
      ensureCatalog(function () { if (S.view === 'workspace' && S.tab === 'class') renderClass(); });
      return;
    }
    if (st === 'error' || !S.catalog) {
      markBox(box, 'error');
      box.innerHTML = errorHtml('강의실을 불러오지 못했습니다', '네트워크를 확인한 뒤 다시 시도해 주세요.', 'class');
      return;
    }
    /* 새 기기·빈 캐시에서도 내 계정 서버 기록을 먼저 확인한다 — 확인 전 '듣고 있는 강의 없음'을 단정하지 않는다. */
    var uidC = currentUid();
    if (uidC) {
      if (S.status.eduRemote === 'error') {
        markBox(box, 'error');
        box.innerHTML = errorHtml('학습 기록을 불러오지 못했습니다', '네트워크를 확인한 뒤 다시 시도해 주세요.', 'class');
        return;
      }
      if (S.status.eduRemote !== 'ok' || S.eduRemoteUid !== uidC) {
        markBox(box, 'pending');
        box.innerHTML = pendingHtml('학습 기록을 불러오는 중…');
        ensureEduRemote(function () { if (S.view === 'workspace' && S.tab === 'class') renderClass(); });
        return;
      }
    }
    markBox(box, 'ok');
    var all = lectures();
    var going = all.filter(function (L) { return !L.complete; });
    var hint = $('wsClassHint');
    if (hint) hint.textContent = going.length ? '듣는 중 ' + going.length + '개 · 최근 학습 순' : '최근 학습 순';
    if (!going.length) {
      box.innerHTML = '<div class="ws-empty">'
        + '<p><b>아직 듣고 있는 강의가 없습니다</b></p>'
        + '<p>' + (all.length
          ? '듣던 강의를 모두 마쳤습니다. 학습 기록은 「교육·학습 기록」 탭에서 확인·인쇄할 수 있고, 새 강의는 교육 페이지에서 고릅니다.'
          : '산업안전지도사 1차 「산업안전보건법령」처럼 지금 준비하는 과목부터 시작해 보세요. 교시를 마치면 다음 교시가 열리고, 이 화면에 이어 듣기가 쌓입니다.') + '</p>'
        + '<a class="uh-btn uh-btn-sm uh-btn-primary" href="' + esc(courseHref('cert-law1')) + '">지도사 1차 법령부터 시작</a>'
        + '<a class="uh-btn uh-btn-sm" href="edu.html?from=workspace" data-ws-pick-lecture>교육 페이지에서 강의 고르기</a>'
        + '</div>';
    } else {
      box.innerHTML = going.map(function (L) {
        return '<div class="ws-class">'
          + '<div class="ws-class-top">'
          + '<span class="ws-row-tag' + (L.pro ? '' : ' amber') + '">' + esc(L.tag) + '</span>'
          + '<a class="ws-class-t" href="' + esc(learnHref(L)) + '">' + esc(L.title) + '</a>'
          + '<span class="ws-row-when">' + esc(relWhen(L.lastAt)) + '</span>'
          + '</div>'
          + '<p class="ws-class-next">다음 교시 · <b>' + esc(L.nextTitle) + '</b></p>'
          + '<div class="ws-class-meta">'
          + '<span class="ws-row-bar"><i style="width:' + L.pct + '%"></i></span>'
          + '<span class="ws-class-pct">' + L.done + '/' + L.total + '교시 · ' + L.pct + '%' + (L.hours ? ' · 총 ' + esc(String(L.hours)) + '시간' : '') + '</span>'
          + '</div>'
          + '<div class="ws-class-acts">'
          + '<a class="ws-row-act primary" href="' + esc(learnHref(L)) + '">이어 듣기 ▶</a>'
          + '<a class="ws-row-act" href="' + esc(courseHref(L.id)) + '">교시 목록</a>'
          + '</div>'
          + '</div>';
      }).join('');
    }
    renderClassReco();
  }

  function renderClassReco() {
    var box = $('wsClassReco');
    if (!box || !S.catalog) return;
    var recos = ['cert-law1', 'cert-chem2', 'cert-general1', 'hire8'];
    var byId = {};
    eduCourses(S.catalog).forEach(function (c) { byId[c.id] = c; });
    box.innerHTML = recos.map(function (id) {
      var c = byId[id];
      if (!c) return '';
      var pro = isProC(c);
      return '<a class="ws-quick-a" href="' + esc(courseHref(c.id)) + '">'
        + '<span class="ws-quick-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M6 10.5V15c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.5"/><path d="M21 8v5"/></svg></span>'
        + '<span><b>' + esc(c.title || c.short || c.id) + '</b><small>' + esc((pro ? '전문화' : '법정') + ' · ' + (c.modules || []).length + '교시' + (c.hours ? ' · 총 ' + c.hours + '시간' : '')) + '</small></span>'
        + '</a>';
    }).join('');
  }

  /* 위험성평가 진도 (계정별 hsehub.risk.v2.<uid> 소유자 검증 · data/risk/catalog-risk.json) */
  function loadRiskCat() {
    if (S.riskCat && S.status.riskCat === 'ok') return Promise.resolve(S.riskCat);
    if (S.status.riskCat === 'pending' && S.inflight.riskCat) return S.inflight.riskCat;
    S.status.riskCat = 'pending';
    var seq = ++S.riskCatSeq;
    var cur = function () { return seq === S.riskCatSeq; };
    var p = fetch('data/risk/catalog-risk.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function (j) { if (!cur()) return null; if (!j || !Array.isArray(j.courses)) throw new Error('bad catalog'); S.riskCat = j; S.status.riskCat = 'ok'; return j; })
      .catch(function () { if (cur()) S.status.riskCat = 'error'; return null; });
    S.inflight.riskCat = p;
    return p;
  }
  function riskModTitle(id) {
    var cat = S.riskCat;
    if (!cat || !id) return '';
    var hit = '';
    (cat.courses || []).forEach(function (c) {
      (c.modules || []).forEach(function (m) { if (!hit && String(m.id).toUpperCase() === String(id).toUpperCase()) hit = m.title || ''; });
    });
    return hit;
  }
  function riskProgress() {
    var st = readRiskStore(currentUid()) || {};
    var mods = st.modules || {};
    var ids = Object.keys(mods);
    var done = ids.filter(function (k) { return mods[k] && mods[k].done; }).length;
    var lastId = ids.length ? ids[ids.length - 1] : '';
    var lastTitle = riskModTitle(lastId);
    if (lastId && !S.riskCat && S.status.riskCat !== 'error') {
      loadRiskCat().then(function () {
        if (S.view === 'workspace' && S.tab === 'home') renderHome();
      });
    }
    return { done: done, total: ids.length, lastId: lastId, lastTitle: lastTitle };
  }

  /* ============================================================
     4. ② 내 JSA
     ============================================================ */
  function jsaDocs() {
    var uid = currentUid();
    var map = {};
    /* 이 브라우저의 계정별 캐시(소유자 검증) — 구 공용 캐시(hse.jsa.cache.v1)·게스트 저장은 읽지 않는다 */
    readWorkspaceJsa(uid).forEach(function (d) { if (d && d.id) map[d.id] = d; });
    /* 내 계정(jsa_documents)에만 있는 문서 — 현재 uid 로 검증된 원격 행만 */
    if (uid && S.jsaRemoteUid === uid) {
      (S.jsaRemote || []).forEach(function (r) {
        if (!r || !r.id) return;
        if (r.user_id && String(r.user_id) !== String(uid)) return;
        if (!map[r.id]) {
          map[r.id] = {
            id: r.id, origin: 'remote',
            meta: { docNo: r.doc_no || '', rev: String(r.revision_no == null ? 0 : r.revision_no), taskName: r.job_title || '' },
            status: r.status || 'draft', updatedAt: r.updated_at || '', createdAt: r.created_at || ''
          };
        }
      });
    }
    var list = Object.keys(map).map(function (k) { return map[k]; });
    list.sort(function (a, b) { return (Date.parse(b.updatedAt || 0) || 0) - (Date.parse(a.updatedAt || 0) || 0); });
    return list;
  }

  /* 데이터 상태 분리 — pending | ok | error. 실패·미완료를 0건으로 추론하지 않는다. */
  function loadJsaRemote(force) {
    var uid = currentUid();
    if (!uid) { S.status.jsaRemote = 'error'; return Promise.resolve(null); }
    if (!force && S.status.jsaRemote === 'ok' && S.jsaRemoteUid === uid) return Promise.resolve(S.jsaRemote);
    if (!force && S.status.jsaRemote === 'pending' && S.inflight.jsaRemote) return S.inflight.jsaRemote;
    var c = wsClient();
    if (!c) { S.status.jsaRemote = 'error'; return Promise.resolve(null); }
    S.status.jsaRemote = 'pending';
    var ep = S.epoch;
    var p = Promise.resolve()
      .then(function () { return c.from('jsa_documents')
        .select('id,user_id,doc_no,revision_no,job_title,status,updated_at,created_at')
        .order('updated_at', { ascending: false }).limit(50); })
      .then(function (res) {
        if (!epochOk(ep)) return null;
        if (!res || res.error || !Array.isArray(res.data)) { S.status.jsaRemote = 'error'; S.jsaRemote = null; S.jsaRemoteUid = ''; return null; }
        S.jsaRemote = res.data.filter(function (r) { return r && r.user_id && String(r.user_id) === uid; });
        S.jsaRemoteUid = uid;
        S.status.jsaRemote = 'ok';
        return S.jsaRemote;
      }, function () {
        if (epochOk(ep)) { S.status.jsaRemote = 'error'; S.jsaRemote = null; S.jsaRemoteUid = ''; }
        return null;
      });
    S.inflight.jsaRemote = p;
    return p;
  }

  function renderJsa() {
    var box = $('wsJsaList');
    if (!box) return;
    var uid = currentUid();
    if (!uid) {
      markBox(box, 'error');
      box.innerHTML = errorHtml('로그인 상태를 확인하지 못했습니다', '다시 확인한 뒤 내 JSA를 불러와 주세요.', 'jsa');
      return;
    }
    if (S.status.jsaRemote === 'error') {
      markBox(box, 'error');
      box.innerHTML = errorHtml('내 JSA를 불러오지 못했습니다', '네트워크를 확인한 뒤 다시 시도해 주세요.', 'jsa');
      return;
    }
    if (S.status.jsaRemote !== 'ok' || S.jsaRemoteUid !== uid) {
      markBox(box, 'pending');
      box.innerHTML = pendingHtml('내 JSA를 불러오는 중…');
      var ep = S.epoch;
      loadJsaRemote().then(function () {
        if (!epochOk(ep) || S.view !== 'workspace' || S.tab !== 'jsa') return;
        renderJsa();
      });
      return;
    }
    markBox(box, 'ok');
    var list = jsaDocs();
    if (!list.length) {
      box.innerHTML = emptyHtml('저장된 JSA가 없습니다', '사진·문서로 3단계 위험성 분석표를 만들면 여기에 쌓입니다.', 'jsa.html?from=workspace', '첫 AI 위험성평가 만들기');
      return;
    }
    box.innerHTML = list.slice(0, 30).map(function (d) {
      var m = d.meta || {};
      var st = { draft: '임시저장', reviewed: '검토완료', approved: '승인완료', rejected: '반려' }[d.status] || '임시저장';
      var href = 'jsa.html?from=workspace&doc=' + encodeURIComponent(d.id);
      return rowHtml({
        tag: 'JSA',
        tone: d.status === 'draft' ? 'amber' : 'teal',
        title: m.taskName || m.taskSummary || '제목 없음',
        sub: [m.docNo, 'Rev ' + (m.rev || 0), st, d.origin === 'remote' ? '내 계정' : '이 브라우저'].filter(Boolean).join(' · '),
        when: relWhen(d.updatedAt),
        href: href,
        actions: [
          { label: '열어 수정', href: href, primary: true },
          { label: 'PDF 재출력', href: href + '&pdf=1' }
        ]
      });
    }).join('');
  }

  /* ============================================================
     5. ③ 교육·학습 기록
     ============================================================ */
  function loadCatalog(force) {
    if (!force && S.catalog && S.status.catalog === 'ok') return Promise.resolve(S.catalog);
    if (!force && S.status.catalog === 'pending' && S.inflight.catalog) return S.inflight.catalog;
    S.status.catalog = 'pending';
    /* 공개 카탈로그는 계정과 무관하다 — 계정 전환(epoch)으로 폐기하지 않고 요청 세대로만 최신 요청을 가린다. */
    var seq = ++S.catalogSeq;
    var cur = function () { return seq === S.catalogSeq; };
    var p = fetch('data/edu/catalog.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function (j) {
        if (!cur()) return null;
        if (!j || !eduCourses(j).length) throw new Error('empty catalog');
        S.catalog = j; S.status.catalog = 'ok'; return j;
      })
      .catch(function () { if (cur()) { S.catalog = null; S.status.catalog = 'error'; } return null; });
    S.inflight.catalog = p;
    return p;
  }
  /* 대기 중인 카탈로그 조회(또는 새 조회)에 후속 렌더를 붙인다 — 계정 전환 뒤에도 pending 에 갈리지 않는다. */
  function ensureCatalog(cb) {
    var p = (S.status.catalog === 'pending' && S.inflight.catalog) ? S.inflight.catalog : loadCatalog();
    if (p && typeof p.then === 'function') p.then(function () { cb(); });
  }
  /* 내 계정 학습 기록(진도·수료 기록) 서버 조회 — 새 기기·빈 캐시에서도 회원 기록을 정확히 보여 주고,
     카탈로그 로드 완료만으로 '기록 없음'을 단정하지 않게 한다(edu.js 와 같은 테이블·같은 소유자 검증 읽기). */
  function loadEduRemote(force) {
    var uid = currentUid();
    if (!uid) { S.status.eduRemote = 'error'; return Promise.resolve(null); }
    if (!force && S.status.eduRemote === 'ok' && S.eduRemoteUid === uid) return Promise.resolve(S.eduRemote);
    if (!force && S.status.eduRemote === 'pending' && S.inflight.eduRemote) return S.inflight.eduRemote;
    var c = wsClient();
    if (!c) { S.status.eduRemote = 'error'; return Promise.resolve(null); }
    S.status.eduRemote = 'pending';
    var ep = S.epoch;
    var p = Promise.resolve()
      .then(function () { return c.from('hse_edu_progress').select('user_id,course_id,module_id,quiz_score,completed_at'); })
      .then(function (pr) {
        if (!epochOk(ep)) return null;
        if (!pr || pr.error || !Array.isArray(pr.data)) throw new Error('progress');
        return Promise.resolve(c.from('hse_edu_certificates').select('user_id,id,course_id,holder_name,cert_no,hours,issued_at,note')).then(function (cr) {
          if (!epochOk(ep)) return null;
          if (!cr || cr.error || !Array.isArray(cr.data)) throw new Error('certs');
          var rows = pr.data.filter(function (r) { return r && r.user_id && String(r.user_id) === uid; });
          var certs = cr.data.filter(function (r) { return r && r.user_id && String(r.user_id) === uid; });
          S.eduRemote = { progress: rows, certs: certs };
          S.eduRemoteUid = uid;
          S.status.eduRemote = 'ok';
          return S.eduRemote;
        });
      })
      .catch(function () {
        if (epochOk(ep)) { S.status.eduRemote = 'error'; S.eduRemote = null; S.eduRemoteUid = ''; }
        return null;
      });
    S.inflight.eduRemote = p;
    return p;
  }
  function ensureEduRemote(cb) {
    var p = (S.status.eduRemote === 'pending' && S.inflight.eduRemote) ? S.inflight.eduRemote : loadEduRemote();
    if (p && typeof p.then === 'function') p.then(function () { cb(); });
  }
  /* 이 기기의 소유자 검증 캐시 + 방금 확인한 내 계정 서버 기록을 합친 읽기 전용 저장소(메모리). */
  function viewEduStore(uid) {
    var base = readEduStore(uid);
    var overlay = (uid && S.eduRemoteUid === uid && S.eduRemote) ? S.eduRemote : null;
    if (!overlay) return base;
    var out;
    try { out = base ? JSON.parse(JSON.stringify(base)) : { courses: {}, certs: [] }; } catch (e) { out = { courses: {}, certs: [] }; }
    if (!out.courses) out.courses = {};
    if (!Array.isArray(out.certs)) out.certs = [];
    (overlay.progress || []).forEach(function (row) {
      if (!row || String(row.user_id) !== String(uid)) return;
      var m = /-m(\d+)$/.exec(row.module_id || ''); if (!m) return;
      var no = parseInt(m[1], 10); if (!no) return;
      var cid = row.course_id; if (!cid) return;
      var cs = out.courses[cid];
      if (!cs) { cs = out.courses[cid] = { started: row.completed_at || '', modules: {} }; }
      if (!cs.modules) cs.modules = {};
      if (!(cs.modules[no] && cs.modules[no].done)) cs.modules[no] = { done: true, score: row.quiz_score, at: row.completed_at || '' };
      if (row.completed_at && (!cs.started || (Date.parse(row.completed_at) || 0) > (Date.parse(cs.started) || 0))) cs.started = row.completed_at;
    });
    (overlay.certs || []).forEach(function (row) {
      if (!row || String(row.user_id) !== String(uid)) return;
      if (!out.certs.some(function (x) { return x && x.no === row.cert_no; })) {
        out.certs.push({ no: row.cert_no, courseId: row.course_id, name: row.holder_name, hours: Number(row.hours), issued: (row.issued_at || '').slice(0, 10).replace(/-/g, '.'), note: row.note || '', at: row.issued_at });
      }
    });
    return out;
  }

  function eduCourses(cat) {
    if (!cat) return [];
    return [].concat(cat.extras || [], cat.courses || [], cat.regular || [], (cat.pro && cat.pro.courses) || []);
  }

  /* 과정별 이수해야 하는 교시 수 — 정기·전문교육은 트랙(6·12시간 등) 기준 */
  function eduReqOf(c) {
    if (!c) return 0;
    if (isProC(c) || isRegC(c)) {
      var t = (c.tracks || [])[0];
      (c.tracks || []).forEach(function (x) { if (x.count > (t ? t.count : 0)) t = x; });
      if (t && t.count) return Math.min(t.count, (c.modules || []).length);
    }
    return (c.modules || []).length;
  }

  function eduProgress() {
    var store = viewEduStore(currentUid());
    var cat = S.catalog;
    if (!store || !store.courses || !cat) return [];
    var courses = eduCourses(cat);
    var jobDone = function (c) {
      return (c.modules || []).filter(function (m) { return storeDone(store, c.id, m.no); }).length;
    };
    var reqOf = eduReqOf;
    var hire = courses.filter(function (c) { return c.id === 'hire8'; })[0];
    var legacy = store.courses['special16'];
    var legacyDone = 0;
    if (legacy && legacy.modules) {
      Object.keys(legacy.modules).forEach(function (k) { if (legacy.modules[k] && legacy.modules[k].done) legacyDone++; });
    }
    var credited = (hire && jobDone(hire) >= (hire.modules || []).length) || legacyDone >= 16;

    var out = [];
    courses.forEach(function (c) {
      /* 실제로 시작한 과정만 보여 준다(공통 8시간이 모든 특별교육 과정에 잡혀
         열어 보지도 않은 과정이 '수강 중'으로 보이던 문제 방지) */
      if (!store.courses[c.id]) return;
      var special = isSpecialC(c);
      var total = special ? 8 + reqOf(c) : reqOf(c);
      var job = jobDone(c);
      var done = special ? ((credited ? 8 : Math.min(8, hire ? jobDone(hire) : 0)) + Math.min(job, reqOf(c))) : Math.min(job, total);
      if (!done) return;
      out.push({
        id: c.id, title: c.title || c.short || c.id, hours: c.hours || '',
        cat: c.cat || '', done: done, total: total,
        pct: total ? Math.round(done / total * 100) : 0,
        complete: total > 0 && done >= total
      });
    });
    out.sort(function (a, b) {
      if (a.complete !== b.complete) return a.complete ? 1 : -1;
      return b.pct - a.pct;
    });
    return out;
  }

  function renderEdu() {
    var box = $('wsEduList');
    if (!box) return;
    var uid = currentUid();
    var st = S.status.catalog;
    if (st === 'error' || !uid) {
      markBox(box, 'error');
      box.innerHTML = errorHtml(!uid ? '로그인 상태를 확인하지 못했습니다' : '수강 기록을 불러오지 못했습니다', '네트워크를 확인한 뒤 다시 시도해 주세요.', 'edu');
      return;
    }
    if (st !== 'ok' || !S.catalog) {
      markBox(box, 'pending');
      box.innerHTML = pendingHtml('수강 기록을 불러오는 중…');
      ensureCatalog(function () { if (S.view === 'workspace' && S.tab === 'edu') renderEdu(); });
      return;
    }
    /* 학습 기록은 이 기기 캐시만으로 단정하지 않는다 — 내 계정 서버 기록(진도·수료)을 확인한 뒤에만 빈 상태를 판단한다. */
    if (S.status.eduRemote === 'error') {
      markBox(box, 'error');
      box.innerHTML = errorHtml('수강 기록을 불러오지 못했습니다', '네트워크를 확인한 뒤 다시 시도해 주세요.', 'edu');
      return;
    }
    if (S.status.eduRemote !== 'ok' || S.eduRemoteUid !== uid) {
      markBox(box, 'pending');
      box.innerHTML = pendingHtml('수강 기록을 불러오는 중…');
      ensureEduRemote(function () { if (S.view === 'workspace' && S.tab === 'edu') renderEdu(); });
      return;
    }
    markBox(box, 'ok');
    var list = eduProgress();
    var store = viewEduStore(uid) || {};
    var certs = Array.isArray(store.certs) ? store.certs.slice(-6).reverse() : [];
    if (!list.length && !certs.length) {
      box.innerHTML = emptyHtml('수강 기록이 없습니다', '법정안전보건교육·전문화교육 39과정을 이 화면에서 듣고 이수 기록까지 남깁니다.', 'edu.html?from=workspace', '과정 둘러보기');
      return;
    }
    var rows = list.slice(0, 10).map(function (c) {
      /* 마친 과정은 학습 기록, 듣는 중인 과정은 교시 목록으로 — 교시 바로 이어 듣기는
         「내 강의실」 탭이 맡는다(같은 동작을 두 탭에 두지 않는다). */
      var href = c.complete
        ? 'edu.html?from=workspace#/cert/' + encodeURIComponent(c.id)
        : 'edu.html?from=workspace#/course/' + encodeURIComponent(c.id);
      return rowHtml({
        tag: c.complete ? '수료' : '수강 중',
        tone: c.complete ? 'teal' : 'amber',
        title: c.title,
        sub: c.done + '/' + c.total + '교시 · ' + c.pct + '%' + (c.hours ? ' · ' + c.hours + '시간' : ''),
        bar: c.pct,
        href: href,
        actions: [{ label: c.complete ? '학습 기록' : '교시 목록', href: href, primary: true }]
      });
    }).join('');
    var certRows = certs.map(function (x) {
      return rowHtml({
        tag: '이수 기록',
        tone: 'teal',
        title: (x.name ? x.name + ' · ' : '') + (x.no || ''),
        sub: [x.issued, x.doneHours || (x.hours ? x.hours + '시간' : '')].filter(Boolean).join(' · '),
        when: x.courseId ? '' : '',
        href: 'edu.html?from=workspace#/cert/' + encodeURIComponent(x.courseId || ''),
        actions: [{ label: '다시 인쇄', href: 'edu.html?from=workspace#/cert/' + encodeURIComponent(x.courseId || '') }]
      });
    }).join('');
    box.innerHTML = rows + (certRows ? '<p class="ws-sub ws-sub-strong">남긴 이수 기록</p>' + certRows : '');
  }

  /* ============================================================
     6. ④ 저장함 (★ 북마크 + 최근 본 화학물질)
     ============================================================ */
  function savedAll() {
    var v = lsGet(LS.saved, []);
    return Array.isArray(v) ? v.filter(function (x) { return x && x.title; }) : [];
  }
  function saveKey(x) { return (x.type || 'portal') + '|' + (x.id || x.title); }
  function isSaved(type, id) {
    var k = (type || 'portal') + '|' + id;
    return savedAll().some(function (x) { return saveKey(x) === k; });
  }
  function toggleSave(item) {
    if (!item || !item.title) return false;
    var all = savedAll();
    var k = saveKey(item);
    var i = -1;
    all.forEach(function (x, idx) { if (saveKey(x) === k) i = idx; });
    if (i > -1) {
      all.splice(i, 1);
      lsSet(LS.saved, all);
      renderSaved();
      return false;
    }
    item.ts = Date.now();
    all.unshift(item);
    lsSet(LS.saved, all.slice(0, MAX_SAVED));
    renderSaved();
    return true;
  }

  function chemRecent() {
    var v = lsGet(LS.chem, []);
    return Array.isArray(v) ? v.filter(function (x) { return x && x.name; }) : [];
  }
  function noteChem(name, idx) {
    name = String(name || '').trim();
    if (!name) return;
    var list = chemRecent().filter(function (x) { return x.name !== name; });
    list.unshift({ name: name, idx: idx, ts: Date.now() });
    lsSet(LS.chem, list.slice(0, MAX_CHEM));
    if (S.view === 'workspace' && S.tab === 'saved') renderSaved();
  }

  /* 화학물질 카드를 열면 '최근 본 화학물질'에 쌓는다(포털 화학물질 탭) */
  function bindChemWatch() {
    if (S.chemBound) return;
    var wrap = $('chemCards');
    if (!wrap) return;
    S.chemBound = true;
    wrap.addEventListener('toggle', function (e) {
      var d = e.target;
      if (!d || d.tagName !== 'DETAILS' || !d.open) return;
      var sum = d.querySelector('summary');
      var name = '';
      var el = sum ? sum.querySelector('.chem-name, b, strong') : null;
      if (el) name = (el.textContent || '').trim();
      if (!name && sum) name = (sum.textContent || '').trim().split('\n')[0].slice(0, 60);
      var id = d.id || '';
      noteChem(name, id.replace('chemCard-', ''));
    }, true);
  }

  /* 법령 탭 검색어를 저장함에 담는 ★ (검색 결과 전체가 아니라 '그 검색'을 담는다) */
  function bindLawStar() {
    if (S.lawStarBound) return;
    var wrap = $('lawSearchWrap');
    if (!wrap) return;
    S.lawStarBound = true;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'lawSaveBtn';
    btn.className = 'ws-law-star';
    btn.setAttribute('aria-label', '이 검색을 저장함에 담기');
    btn.title = '이 검색을 저장함에 담기';
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.6l2.7 5.5 6 .9-4.3 4.2 1 6-5.4-2.8-5.4 2.8 1-6L3.3 10l6-.9z"/></svg>';
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      var input = $('lawSearchInput');
      var q = (input && input.value || '').trim();
      if (!q) { toast('검색어를 입력한 뒤 ★ 를 눌러 주세요.', 'warn'); return; }
      var on = toggleSave({ type: 'law', id: 'q:' + q, title: '법령 검색 — ' + q, sub: '법규·조문 통합 검토 보고서', query: q });
      btn.classList.toggle('is-on', on);
      toast(on ? '저장함에 담았습니다. (법령 검색 — ' + q + ')' : '저장함에서 뺐습니다.', 'ok');
    });
    wrap.appendChild(btn);
  }

  /* 브리핑·사고 상세의 ★ — 지금 열린 항목을 담는다 */
  function wrapDetail() {
    if (!window.HU || typeof HU.openDetail !== 'function' || S.wrapped.detail) return;
    var orig = HU.openDetail;
    HU.openDetail = function (id) {
      var r = orig.apply(this, arguments);
      try {
        var t = $('detailTitle');
        S.detail = { id: String(id || ''), title: (t && t.textContent || '').trim() };
        paintDetailStar();
      } catch (e) {}
      return r;
    };
    S.wrapped.detail = true;
  }
  function paintDetailStar() {
    var b = $('detailStar');
    if (!b) return;
    var on = !!S.detail.id && isSaved('portal', S.detail.id);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    /* 보이는 말풍선(title)과 화면읭지기 이름(aria-label)을 같이 바꾼다 — 한쪽만 바뀌면
       ★ 저장됨인데 화면읭지기에는 '담기'로 읽힌다. */
    b.setAttribute('aria-label', on ? '저장함에서 빼기' : '저장함에 담기');
    b.classList.toggle('is-on', on);
    b.title = on ? '저장함에서 빼기' : '저장함에 담기';
  }
  /* 상세 창이 열리면 지금 항목을 기억한다 — index.html 의 openDetail() 이 보내는 이벤트.
     히어로·브리핑 카드·D-Day·저장함은 HU.openDetail 래퍼를 거치지 않고 클로저 안의
     openDetail() 을 직접 부르므로, 이 이벤트가 없으면 S.detail 이 비어 ★ 저장이 막혔다. */
  function onDetailOpen(e) {
    var d = (e && e.detail) || {};
    var m = $('detailModal');
    var id = String(d.id || (m && m.dataset && m.dataset.itemId) || '');
    var t = $('detailTitle');
    S.detail = { id: id, title: ((t && t.textContent) || '').trim() };
    paintDetailStar();
  }
  function bindDetailStar() {
    var b = $('detailStar');
    if (!b || b.getAttribute('data-ws-bound') === '1') return;
    b.setAttribute('data-ws-bound', '1');
    b.addEventListener('click', function (e) {
      e.preventDefault();
      /* 이벤트를 놓쳤거나 래퍼를 거치지 않은 경로를 위해 모달에 기록된 값으로 폴백한다 */
      var id = S.detail.id;
      var title = S.detail.title;
      if (!id || !title) {
        var m = $('detailModal');
        var t = $('detailTitle');
        if (!id) id = (m && m.dataset && m.dataset.itemId) || '';
        if (!title) title = ((t && t.textContent) || '').trim();
      }
      if (!title) { toast('저장할 항목을 먼저 열어 주세요.', 'warn'); return; }
      S.detail = { id: String(id || ''), title: String(title) };
      var on = toggleSave({ type: 'portal', id: S.detail.id, title: S.detail.title, sub: '브리핑·사고 상세' });
      paintDetailStar();
      toast(on ? '저장함에 담았습니다.' : '저장함에서 뺐습니다.', 'ok');
    });
  }

  function openSaved(x) {
    if (!x) return;
    if (x.type === 'law') {
      if (window.HU) { try { HU.setPortalView('portal', true); HU.go('laws'); } catch (e) {} }
      if (window.HL && x.query) { try { HL.chip(x.query); } catch (e) {} }
      return;
    }
    if (x.type === 'chem') {
      if (window.HU) { try { HU.setPortalView('portal', true); HU.go('chem'); } catch (e) {} }
      var inp = $('chemInput');
      if (inp && x.title) {
        inp.value = x.title;
        try { inp.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
      }
      toast('화학물질 탭에서 "' + x.title + '"을(를) 확인하세요.', 'ok');
      return;
    }
    /* 브리핑·사고 — 내 작업실 저장함 위에 그대로 모달을 연다(포털로 나가지 않는다).
       닫으면 보던 저장함 탭에 그대로 남는다. */
    if (window.HU && typeof HU.openDetail === 'function') { try { HU.openDetail(x.id); } catch (e) {} }
  }

  function renderSaved() {
    var box = $('wsSavedList');
    var chemBox = $('wsChemList');
    var all = savedAll();
    if (box) {
      if (!all.length) {
        box.innerHTML = emptyHtml('저장한 자료가 없습니다', '포털에서 브리핑·사고를 열고 ★ 를 누르거나, 법령 검색을 ★ 로 담아 보세요.', 'index.html#briefing', '포털 브리핑으로');
      } else {
        box.innerHTML = all.slice(0, 30).map(function (x, i) {
          var tag = x.type === 'law' ? '법령' : x.type === 'chem' ? 'MSDS' : '브리핑·사고';
          return '<div class="ws-row">'
            + '<div class="ws-row-main"><span class="ws-row-tag">' + esc(tag) + '</span>'
            + '<button type="button" class="ws-row-tlink" data-ws-open="' + i + '">' + esc(x.title) + '</button>'
            + (x.sub ? '<span class="ws-row-sub">' + esc(x.sub) + '</span>' : '') + '</div>'
            + '<span class="ws-row-when">' + esc(relWhen(x.ts)) + '</span>'
            + '<span class="ws-row-acts"><button type="button" class="ws-row-act" data-ws-unsave="' + i + '" aria-label="저장함에서 빼기">★ 빼기</button></span>'
            + '</div>';
        }).join('');
      }
    }
    if (chemBox) {
      var chem = chemRecent();
      if (!chem.length) {
        chemBox.innerHTML = '<div class="ws-empty"><p>최근에 연 화학물질이 없습니다.</p><p>포털의 「화학물질 규제·MSDS」에서 물질 카드를 펼치면 여기에 쌓입니다.</p></div>';
      } else {
        chemBox.innerHTML = chem.map(function (x) {
          var on = isSaved('chem', x.name);
          return '<div class="ws-row">'
            + '<div class="ws-row-main"><span class="ws-row-tag">MSDS</span>'
            + '<button type="button" class="ws-row-tlink" data-ws-open-chem="' + esc(x.name) + '">' + esc(x.name) + '</button>'
            + '</div><span class="ws-row-when">' + esc(relWhen(x.ts)) + '</span>'
            + '<span class="ws-row-acts"><button type="button" class="ws-row-act' + (on ? ' is-on' : '') + '" data-ws-save-chem="' + esc(x.name) + '">'
            + (on ? '★ 담음' : '★ 담기') + '</button></span></div>';
        }).join('');
      }
    }
  }

  function bindSavedActions() {
    document.addEventListener('click', function (e) {
      var open = e.target.closest && e.target.closest('[data-ws-open]');
      if (open) {
        e.preventDefault();
        openSaved(savedAll()[Number(open.getAttribute('data-ws-open'))]);
        return;
      }
      var un = e.target.closest && e.target.closest('[data-ws-unsave]');
      if (un) {
        e.preventDefault();
        var list = savedAll();
        var it = list[Number(un.getAttribute('data-ws-unsave'))];
        if (it) { toggleSave(it); toast('저장함에서 뺐습니다.', 'ok'); }
        return;
      }
      var chem = e.target.closest && e.target.closest('[data-ws-open-chem]');
      if (chem) {
        e.preventDefault();
        openSaved({ type: 'chem', title: chem.getAttribute('data-ws-open-chem') });
        return;
      }
      var saveChem = e.target.closest && e.target.closest('[data-ws-save-chem]');
      if (saveChem) {
        e.preventDefault();
        var name = saveChem.getAttribute('data-ws-save-chem');
        var on = toggleSave({ type: 'chem', id: name, title: name, sub: '화학물질 규제·MSDS' });
        toast(on ? '저장함에 담았습니다.' : '저장함에서 뺐습니다.', 'ok');
        return;
      }
    });
  }

  /* ============================================================
     7. ⑤ 내 글
     ============================================================ */
  function renderPosts() {
    var box = $('wsPostList');
    if (!box) return;
    var uid = currentUid();
    var c = wsClient();
    if (!uid || !c) {
      markBox(box, 'error');
      box.innerHTML = errorHtml('내 글을 불러오지 못했습니다', '로그인 상태를 다시 확인한 뒤 시도해 주세요.', 'posts');
      return;
    }
    if (S.postsLoaded && S.posts && S.postsUid === uid) { markBox(box, 'ok'); paintPosts(); return; }
    if (S.status.posts === 'error') {
      markBox(box, 'error');
      box.innerHTML = errorHtml('내 글을 불러오지 못했습니다', '네트워크를 확인한 뒤 다시 시도해 주세요.', 'posts');
      return;
    }
    markBox(box, 'pending');
    box.innerHTML = pendingHtml('내 글을 불러오는 중…');
    S.status.posts = 'pending';
    var ep = S.epoch;
    Promise.resolve()
      .then(function () {
        return c.from('hse_posts_public')
          .select('id,title,category,created_at,views,comment_count,is_notice')
          .eq('is_mine', true)
          .order('created_at', { ascending: false })
          .limit(30);
      })
      .then(function (res) {
        if (!epochOk(ep)) return;
        if (!res || res.error || !Array.isArray(res.data)) {
          S.status.posts = 'error'; S.posts = null; S.postsLoaded = false;
          if (S.view === 'workspace' && S.tab === 'posts') renderPosts();
          return;
        }
        S.posts = res.data; S.postsUid = uid; S.postsLoaded = true; S.status.posts = 'ok';
        if (S.view === 'workspace' && S.tab === 'posts') { markBox(box, 'ok'); paintPosts(); }
      }, function () {
        if (!epochOk(ep)) return;
        S.status.posts = 'error'; S.posts = null; S.postsLoaded = false;
        if (S.view === 'workspace' && S.tab === 'posts') renderPosts();
      });
  }
  var CAT_LABEL = { qna: 'Q&A', case: '사례', free: '자유', notice: '공지' };
  function paintPosts() {
    var box = $('wsPostList');
    if (!box) return;
    markBox(box, 'ok');
    var list = S.posts || [];
    if (!list.length) {
      box.innerHTML = emptyHtml('아직 쓴 글이 없습니다', '현장 사례·질문을 남기면 이 화면에 모입니다.', 'index.html#board', '게시판에서 쓰기');
      return;
    }
    box.innerHTML = list.map(function (p) {
      return '<div class="ws-row">'
        + '<div class="ws-row-main">'
        + '<span class="ws-row-tag">' + esc(CAT_LABEL[p.category] || p.category || '글') + '</span>'
        + '<button type="button" class="ws-row-tlink" data-ws-post="' + esc(p.id) + '">' + esc(p.title || '(제목 없음)') + '</button>'
        + '<span class="ws-row-sub">조회 ' + Number(p.views || 0) + ' · 댓글 ' + Number(p.comment_count || 0) + '</span>'
        + '</div>'
        + '<span class="ws-row-when">' + esc(relWhen(p.created_at)) + '</span>'
        + '<span class="ws-row-acts"><button type="button" class="ws-row-act" data-ws-post="' + esc(p.id) + '">열기</button></span>'
        + '</div>';
    }).join('');
  }
  function bindPostActions() {
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-ws-post]');
      if (!b) return;
      e.preventDefault();
      var id = b.getAttribute('data-ws-post');
      /* 내 작업실 「내 글」은 게시판 탭으로 나가지 않고 글 상세 모달만 연다.
         HB.openPost 는 state.posts 에서 글을 찾으므로 먼저 목록을 받아 둔다. */
      if (window.HB && typeof HB.loadPosts === 'function') {
        HB.loadPosts().then(function () {
          try { HB.openPost(id); } catch (err) {}
          /* 목록을 못 받아 모달이 열리지 않은 경우엔 조용한 '먹통'으로 두지 않는다 */
          setTimeout(function () {
            var m = $('boardDetailModal');
            if (m && m.classList.contains('hidden')) toast('글을 열지 못했습니다. 잠시 후 다시 시도해 주세요.', 'warn');
          }, 700);
        });
      } else if (window.HB && typeof HB.openPost === 'function') {
        try { HB.openPost(id); } catch (err) {}
      }
    });
  }

  /* ============================================================
     8. 탭별 렌더 진입
     ============================================================ */
  function allowed() {
    if (window.HU && typeof HU.wsAllowed === 'function') {
      try { return HU.wsAllowed(); } catch (e) {}
    }
    return false;
  }
  function resetWorkspaceData() {
    S.epoch++;
    S.jsaRemote = null; S.jsaRemoteUid = ''; S.postsUid = '';
    S.eduRemote = null; S.eduRemoteUid = '';
    S.status.jsaRemote = 'idle'; S.status.posts = 'idle'; S.status.eduRemote = 'idle';
    S.posts = null; S.postsLoaded = false;
    S.inflight.jsaRemote = null; S.inflight.posts = null; S.inflight.eduRemote = null;
    S.homeCatalogWait = null;
    /* 공개 카탈로그는 계정 epoch 와 분리돼 있다. 다만 전환 중 pending 이면 이전 조회를 버리고(세대 증가) idle 로 되돌려
       새 계정의 화면 렌더가 새 조회를 시작하게 한다(A→B 전환 뒤 pending 교착 0). 이미 ok 인 공개 목록은 그대로 둔다. */
    if (S.status.catalog === 'pending') { S.catalogSeq++; S.status.catalog = 'idle'; S.inflight.catalog = null; }
    if (S.status.riskCat === 'pending') { S.riskCatSeq++; S.status.riskCat = 'idle'; S.inflight.riskCat = null; }
  }
  function retryData(kind) {
    S.homeCatalogWait = null;
    if (kind === 'home' || kind === 'jsa') {
      S.status.jsaRemote = 'idle'; S.jsaRemote = null; S.jsaRemoteUid = ''; S.inflight.jsaRemote = null;
    } else if (kind === 'home-class' || kind === 'class' || kind === 'edu') {
      S.catalogSeq++; S.status.catalog = 'idle'; S.catalog = null; S.inflight.catalog = null;
      S.status.eduRemote = 'idle'; S.eduRemote = null; S.eduRemoteUid = ''; S.inflight.eduRemote = null;
    } else if (kind === 'posts') {
      S.status.posts = 'idle'; S.posts = null; S.postsLoaded = false; S.postsUid = '';
    }
    if (S.view === 'workspace') renderTab(S.tab);
  }
  function bindRetries() {
    document.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-ws-retry]') : null;
      if (!b) return;
      e.preventDefault();
      retryData(b.getAttribute('data-ws-retry'));
    });
  }
  function renderTab(t) {
    if (!allowed()) return;
    if (t === 'home') renderHome();
    else if (t === 'class') renderClass();
    else if (t === 'jsa') renderJsa();
    else if (t === 'edu') renderEdu();
    else if (t === 'cert') {
      /* 공식 도메인에서는 자격시험도 준비 중(js/coming-soon.js) — 시험장을 그리지 않는다 */
      if (!(window.HSECS && window.HSECS.certBlocked)
        && window.HSCQ && typeof HSCQ.render === 'function') HSCQ.render();
    }
    else if (t === 'saved') { renderSaved(); bindChemWatch(); }
    else if (t === 'posts') renderPosts();
  }

  /* ============================================================
     9. boot
     ============================================================ */
  function boot() {
    if (!$('workspaceView')) return;      /* 첫 화면에만 있는 모듈 */
    S.tab = readTab();
    bindTabs();
    bindSavedActions();
    bindPostActions();
    bindRetries();
    bindDetailStar();
    window.addEventListener('hse:detail-open', onDetailOpen);
    wrapDetail();
    /* 포털 화학물질 탭이 늦게 그려져도 관찰을 붙일 수 있게 */
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      bindChemWatch();
      if (S.chemBound || tries > 20) clearInterval(timer);
    }, 500);
    /* 회원 등급이 늦게 확인되면 지금 탭을 다시 그린다 */
    document.addEventListener('hse:role', function () {
      if (S.view === 'workspace' && allowed()) renderTab(S.tab);
    });
    /* HSE-INITIAL-STATE-UX-01 — 계정 주체가 바뀌면 이전 계정의 원격 결과·캐시를 즉시 버린다(epoch) */
    document.addEventListener('hse:account-reset', function () { resetWorkspaceData(); });
    document.addEventListener('hse:account-changed', function () {
      resetWorkspaceData();
      if (S.view === 'workspace' && allowed()) renderTab(S.tab);
    });
    document.addEventListener('hse:auth-state', function () {
      if (S.view === 'workspace' && allowed()) renderTab(S.tab);
    });
  }

  window.HSW = {
    onView: onView,
    setTab: setTab,
    tab: function () { return S.tab; },
    refresh: function () { if (S.view === 'workspace') renderTab(S.tab); },
    toggleDetailStar: function () {
      if (!S.detail.title) return false;
      var on = toggleSave({ type: 'portal', id: S.detail.id, title: S.detail.title, sub: '브리핑·사고 상세' });
      paintDetailStar();
      return on;
    },
    saved: savedAll
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
