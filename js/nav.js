/* ============================================================
   HSE Insight Hub — 4대 축 내비게이션 (3단계 1단계)
   ------------------------------------------------------------
   상단 메뉴 = 4대 축 + AI JSA 독립 탭
     · AI JSA        — 바로 jsa.html 로 이동 (2026-12-16 사용자 요청: 현장 메뉴 안이 아니라 상단 바에)
     1) 오늘의 HSE   — 포털 홈 · 브리핑 · 법령 개정 · 주요 사고 · 통합검색
     2) 법령·물질     — 법령·KOSHA GUIDE · 화학물질 규제/MSDS
     3) 현장 실무     — 위험성평가 · 안전보건교육 · 안전계산기 · PSM·화관법 점검 · 내 작업공간
     (2026-12-14 사용자 제보: 안전계산기·PSM 점검은 '법령·물질'이 아니라 '현장 실무'가 맞다)
     4) 커뮤니티·관리 — 정보공유 게시판 · 관리자
   이 파일이 맡는 동작
     · PC 드롭다운(클릭·Esc·바깥 클릭·키보드), 모바일 축 바의 시트
     · 헤더의 통합검색 펼침(첫 화면=즉시 검색, 하위 페이지=첫 화면 검색으로 이동)
     · 지금 보고 있는 화면에 맞춘 축 강조
   AI JSA 처럼 패널이 없는 독립 탭([data-uh-axis] 를 가진 a 요소)은 열고 닫지 않고
   그냥 링크로 이동한다 — 클릭을 가로막지 않는다.
   페이지 이동·탭 전환 자체는 각 페이지 모듈(HU)과 공통 셸(shell.js)이 맡는다.
   ============================================================ */
(function () {
  'use strict';

  function qa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function $(id) { return document.getElementById(id); }

  var AXES = ['today', 'law', 'jsa', 'field', 'community'];

  /* 패널(시트) 없이 바로 이동하는 탭 — a 요소는 열고 닫지 않고 링크로 이동한다 */
  function isDirectTab(node) {
    return node.tagName !== 'BUTTON';
  }

  function closePanels(except) {
    qa('[data-uh-panel]').forEach(function (p) {
      if (except && p.getAttribute('data-uh-panel') === except) return;
      p.hidden = true;
    });
    qa('[data-uh-sheet]').forEach(function (s) {
      if (except && s.getAttribute('data-uh-sheet') === except) return;
      s.hidden = true;
    });
    qa('.uh-link[data-uh-axis], .uh-axis[data-uh-axis]').forEach(function (b) {
      if (isDirectTab(b)) return;
      if (except && b.getAttribute('data-uh-axis') === except && !b.classList.contains('uh-axis')) return;
      if (except && b.classList.contains('uh-axis') && b.getAttribute('data-uh-axis') === except) return;
      b.setAttribute('aria-expanded', 'false');
    });
  }

  function bindAxisButtons() {
    qa('.uh-link[data-uh-axis]').forEach(function (btn) {
      if (isDirectTab(btn)) return;   /* AI JSA — 링크 그대로 이동 */
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        var axis = btn.getAttribute('data-uh-axis');
        var panel = document.querySelector('[data-uh-panel="' + axis + '"]');
        var willOpen = !!(panel && panel.hidden);
        closePanels(axis);
        if (panel) panel.hidden = !willOpen;
        btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        qa('.uh-link[data-uh-axis]').forEach(function (b) {
          if (b !== btn) b.setAttribute('aria-expanded', 'false');
        });
      });
    });

    qa('.uh-axis[data-uh-axis]').forEach(function (btn) {
      if (isDirectTab(btn)) return;   /* AI JSA — 링크 그대로 이동 */
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        var axis = btn.getAttribute('data-uh-axis');
        var sheet = document.querySelector('[data-uh-sheet="' + axis + '"]');
        var willOpen = !!(sheet && sheet.hidden);
        closePanels(axis);
        if (sheet) sheet.hidden = !willOpen;
        btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        qa('.uh-axis[data-uh-axis]').forEach(function (b) {
          if (b !== btn) b.setAttribute('aria-expanded', 'false');
        });
      });
    });

    document.addEventListener('click', function (e) {
      if (e.target.closest('.uh-item') || e.target.closest('.uh-axisbar')) return;
      closePanels();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var open = qa('[data-uh-panel]:not([hidden]), [data-uh-sheet]:not([hidden])')[0];
      if (open) closePanels();
    });
  }

  /* 패널 안의 링크를 누르면 패널을 닫는다(이동은 링크·shell.js·HU 가 맡는다) */
  function bindPanelLinks() {
    qa('[data-uh-panel] a, [data-uh-panel] button.uh-pitem, [data-uh-sheet] a, [data-uh-sheet] button.uh-pitem').forEach(function (a) {
      a.addEventListener('click', function () { closePanels(); });
    });
  }

  /* ---------- 탭·필터 이동 ----------
     data-uh-go="briefing"   → 첫 화면의 탭으로
     data-uh-dday="30"       → 브리핑 탭 + 시행 예정 30일 필터
     data-uh-cat="env"       → 브리핑 탭 + 주제 필터
     하위 페이지에서는 첫 화면 주소로 이동한다. */
  function bindGo() {
    document.addEventListener('click', function (e) {
      var a = e.target.closest('[data-uh-go]');
      if (!a) return;
      var tab = a.getAttribute('data-uh-go');
      var dday = a.getAttribute('data-uh-dday');
      var cat = a.getAttribute('data-uh-cat');
      var onIndex = !!(window.HU && typeof HU.go === 'function' && document.getElementById('panel-' + tab));
      if (!onIndex) {
        var href = 'index.html' + (tab && tab !== 'briefing' ? '#' + tab : '');
        if (dday) href += (href.indexOf('#') > -1 ? '&' : '#') + 'dday=' + dday;
        location.href = href;
        return;
      }
      e.preventDefault();
      closePanels();
      try {
        if (window.HU.setPortalView) HU.setPortalView('portal', true);
        HU.go(tab, true);
        if (dday && HU.setDday) HU.setDday(dday);
        if (cat && HU.setCat) HU.setCat(cat);
        /* 주제 필터도 PC 에서 결과가 눈에 보이게 목록으로 (2026-12-14) */
        if (cat && !dday && HU.focusBriefing) HU.focusBriefing();
      } catch (err) {}
    });
  }

  /* ---------- 통합검색 ---------- */
  function openSearch() {
    var row = $('uhSearchRow');
    if (!row) return;
    row.hidden = !row.hidden;
    qa('[data-uh-search]').forEach(function (b) { b.setAttribute('aria-expanded', row.hidden ? 'false' : 'true'); });
    if (!row.hidden) {
      var input = $('uhSearchInput');
      if (input) { try { input.focus(); } catch (e) {} }
      closePanels();
    }
  }
  function bindSearch() {
    qa('[data-uh-search]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); openSearch(); });
    });
    var form = $('uhSearchForm');
    if (form) form.addEventListener('submit', function (e) {
      var input = $('uhSearchInput');
      var v = (input && input.value || '').trim();
      if (window.HU && typeof HU.heroSearch === 'function' && document.getElementById('panel-briefing')) {
        e.preventDefault();
        if (window.HU.setPortalView) { try { HU.setPortalView('portal', true); } catch (err) {} }
        var hero = document.getElementById('searchInput');
        if (hero) hero.value = v;
        HU.heroSearch(v);
        var row = $('uhSearchRow');
        if (row) row.hidden = true;
        return;
      }
      /* 하위 페이지: 첫 화면 통합검색으로 넘긴다(?q=) */
      if (!v) { e.preventDefault(); return; }
    });
  }

  /* ---------- 지금 화면에 맞춘 축 강조 ---------- */
  function currentKey() {
    var page = document.body.getAttribute('data-hb-page');
    if (page) return page;
    var h = (location.hash || '').replace('#', '');
    if (h === 'workspace') return 'workspace';
    return h || 'home';
  }
  var KEY_AXIS = {
    home: 'today', briefing: 'today', recent: 'today', laws: 'law', chem: 'law',
    calc: 'field', checklist: 'field', jsa: 'jsa', risk: 'field', edu: 'field', workspace: 'field',
    board: 'community', lessons: 'today', admin: 'community'
  };
  function paintAxis() {
    var key = currentKey();
    var axis = KEY_AXIS[key] || 'today';
    qa('.uh-link[data-uh-axis], .uh-axis[data-uh-axis]').forEach(function (b) {
      var on = b.getAttribute('data-uh-axis') === axis;
      b.classList.toggle('is-active', on);
      if (isDirectTab(b)) {
        if (on) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      }
    });
    qa('.uh-panel a, .uh-sheet-grid a, .uh-dlist a').forEach(function (a) {
      var k = a.getAttribute('data-hb-key');
      a.classList.toggle('is-active', !!k && k === key);
    });
  }

  /* ---------- 축 바는 좁은 화면에서만 의미가 있다 ----------
     넓은 화면으로 돌아가면 열린 시트를 닫는다. */
  function bindResize() {
    var mq = window.matchMedia('(min-width: 1024px)');
    var onChange = function () { if (mq.matches) closePanels(); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  function init() {
    if (!document.querySelector('.uh-header')) return;
    bindAxisButtons();
    bindPanelLinks();
    bindGo();
    bindSearch();
    bindResize();
    paintAxis();
    window.addEventListener('hashchange', paintAxis);
    window.addEventListener('resize', paintAxis);
    document.addEventListener('hse:nav', paintAxis);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.HSENav = {
    close: closePanels,
    openSearch: openSearch,
    paint: paintAxis
  };
})();
