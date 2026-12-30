/* ============================================================
   K HSE insight HUB — 사이트 설정 로더 (관리자 모드 저장값 반영)
   · Supabase public.site_settings 1행(모든 방문자 읽기)
   · localStorage 캐시 병행 → 오프라인/지연 시에도 즉시 반영
   · 실제 화면 반영은 index.html의 HU.applySettings(settings)
   ============================================================ */
const HS = (function () {
  'use strict';

  const SB_URL = 'https://brvimcswnwizbmipukpe.supabase.co';
  const SB_KEY = 'sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe';
  const LS_KEY = 'hsehub.settings.v1';

  const TABS = [
    { key: 'briefing', label: '법규·뉴스 브리핑' },
    { key: 'recent', label: '최근 사고 (1년)' },
    { key: 'lessons', label: '사고사례·Lessons' },
    { key: 'calc', label: '지정수량 계산기' },
    { key: 'checklist', label: 'PSM·화관법 점검' },
    { key: 'laws', label: '법규·조문 검색' },
    { key: 'chem', label: '화학물질·MSDS' },
    { key: 'board', label: '소통·게시판' }
  ];
  const THEMES = [
    { key: 'navy', label: '네이비·오렌지 (기본)' },
    { key: 'blue', label: '블루' },
    { key: 'emerald', label: '에메랄드' },
    { key: 'slate', label: '슬레이트' }
  ];

  /* 레이아웃 편집(👑 최고관리자) — 값이 비어 있으면 기존값·기본값을 쓴다 */
  const WIDTHS = [
    { key: 'default', label: '기본 (1280px)' },
    { key: 'wide', label: '넓게 (1520px)' },
    { key: 'full', label: '전체 폭 (Full)' }
  ];
  const SIDES = [
    { key: 'right', label: '오른쪽' },
    { key: 'left', label: '왼쪽' },
    { key: 'hidden', label: '숨김' }
  ];
  const DENSITIES = [
    { key: 'relaxed', label: '여유롭게' },
    { key: 'normal', label: '보통' },
    { key: 'compact', label: '촘촘하게' }
  ];
  const COLS = [
    { key: 'auto', label: '자동 (기본)' },
    { key: '1', label: '1열' },
    { key: '2', label: '2열' }
  ];

  const DEFAULTS = {
    /* 기본 브랜드명은 'K HSE insight HUB' — index.html <head> 정적 제목과 같은 값 (2026-12-30 PR #37) */
    site: { title: 'K HSE insight HUB', subtitle: '보건·안전·환경 법규 브리핑 & 실무 도구' },
    layout: {
      showKpi: true, showToday: true, showSidebar: true, pageSize: 10, theme: 'navy',
      width: 'default', sidebar: '', defaultTab: '', density: 'normal', cols: 'auto', showTicker: true
    },
    tabs: { order: TABS.map((t) => t.key), labels: {}, hidden: [] },
    ticker: { items: [] },
    content: { hiddenBriefings: [], pinnedBriefings: [], hiddenLessons: [], pinnedLessons: [] },
    briefing: { taxonomyV3: true, windowDays: 7, defaultSection: 'all' },
    agent: { name: 'HSE AI 어시스턴트', greeting: '법규·KOSHA GUIDE·화학물질·사고사례를 실제 데이터로 찾아 드립니다. 무엇이 궁금하신가요?' }
  };

  let settings = clone(DEFAULTS);
  let ready = false;
  let remoteState = 'idle'; // idle | loading | ok | error

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
  function merge(base, patch) {
    const out = clone(base);
    if (!isObj(patch)) return out;
    Object.keys(patch).forEach((k) => {
      if (isObj(patch[k]) && isObj(out[k])) out[k] = merge(out[k], patch[k]);
      else if (patch[k] !== undefined) out[k] = patch[k];
    });
    return out;
  }
  function sanitize(s) {
    const x = merge(DEFAULTS, s);
    // 배열·열거값 보정
    if (!Array.isArray(x.tabs.order) || !x.tabs.order.length) x.tabs.order = DEFAULTS.tabs.order.slice();
    x.tabs.order = x.tabs.order.filter((k) => TABS.some((t) => t.key === k));
    TABS.forEach((t) => { if (x.tabs.order.indexOf(t.key) < 0) x.tabs.order.push(t.key); });
    if (!Array.isArray(x.tabs.hidden)) x.tabs.hidden = [];
    x.tabs.hidden = x.tabs.hidden.filter((k) => TABS.some((t) => t.key === k));
    if (![5, 10, 20].includes(Number(x.layout.pageSize))) x.layout.pageSize = 10;
    x.layout.pageSize = Number(x.layout.pageSize);
    if (!THEMES.some((t) => t.key === x.layout.theme)) x.layout.theme = 'navy';
    /* 컨테이너 폭·사이드바 위치·밀도·열 수·첫 화면 탭 */
    if (!WIDTHS.some((t) => t.key === x.layout.width)) x.layout.width = 'default';
    if (!SIDES.some((t) => t.key === x.layout.sidebar)) {
      /* 예전 값(layout.showSidebar=false)은 「숨김」으로 이어받는다 */
      x.layout.sidebar = x.layout.showSidebar === false ? 'hidden' : 'right';
    }
    x.layout.showSidebar = x.layout.sidebar !== 'hidden';
    if (!DENSITIES.some((t) => t.key === x.layout.density)) x.layout.density = 'normal';
    if (!COLS.some((t) => t.key === x.layout.cols)) x.layout.cols = 'auto';
    if (!TABS.some((t) => t.key === x.layout.defaultTab)) x.layout.defaultTab = '';
    x.layout.showTicker = x.layout.showTicker !== false;
    x.layout.showKpi = x.layout.showKpi !== false;
    if (!Array.isArray(x.ticker.items)) x.ticker.items = [];
    x.ticker.items = x.ticker.items.filter((i) => i && String(i.text || '').trim()).map((i) => ({ text: String(i.text).trim().slice(0, 160), briefingId: i.briefingId || '' }));
    ['hiddenBriefings', 'pinnedBriefings', 'hiddenLessons', 'pinnedLessons'].forEach((k) => {
      if (!Array.isArray(x.content[k])) x.content[k] = [];
      x.content[k] = x.content[k].map(String);
    });
    x.site.title = String(x.site.title || DEFAULTS.site.title).slice(0, 60);
    x.site.subtitle = String(x.site.subtitle || DEFAULTS.site.subtitle).slice(0, 100);
    x.briefing.windowDays = Number(x.briefing.windowDays) === 30 ? 30 : 7;
    x.briefing.taxonomyV3 = x.briefing.taxonomyV3 !== false;
    if (['all', 'law', 'accident', 'news'].indexOf(x.briefing.defaultSection) < 0) x.briefing.defaultSection = 'all';
    x.agent.name = String(x.agent.name || DEFAULTS.agent.name).slice(0, 40);
    x.agent.greeting = String(x.agent.greeting || DEFAULTS.agent.greeting).slice(0, 300);
    return x;
  }

  function loadCache() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function saveCache(s) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(s)); } catch (e) {}
  }

  function pushToPage() {
    if (window.HU && HU.applySettings) { try { HU.applySettings(settings); } catch (e) { console.error(e); } }
    if (window.HAI && HAI.applySettings) { try { HAI.applySettings(settings); } catch (e) {} }
  }

  function init() {
    const cached = loadCache();
    if (cached) settings = sanitize(cached);
    ready = true;
    pushToPage();
    fetchRemote();
  }

  async function fetchRemote() {
    remoteState = 'loading';
    try {
      const res = await fetch(SB_URL + '/rest/v1/site_settings?select=settings,updated_at&id=eq.1', {
        headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY },
        cache: 'no-store'
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const rows = await res.json();
      const row = (rows && rows[0]) || null;
      if (row && row.settings && Object.keys(row.settings).length) {
        settings = sanitize(row.settings);
        saveCache(settings);
        pushToPage();
        remoteState = 'ok';
        return settings;
      }
      remoteState = 'ok';
      return settings;
    } catch (e) {
      remoteState = 'error';
      return settings;
    }
  }

  function authToken() {
    try {
      if (window.HB && HB.accessToken) return HB.accessToken() || SB_KEY;
    } catch (e) {}
    return SB_KEY;
  }

  async function save(next, adminCode) {
    const payload = sanitize(next);
    const res = await fetch(SB_URL + '/rest/v1/rpc/hse_save_site_settings', {
      method: 'POST',
      headers: {
        apikey: SB_KEY,
        Authorization: 'Bearer ' + authToken(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ p_settings: payload, p_admin_code: adminCode || null })
    });
    if (!res.ok) {
      let msg = 'HTTP ' + res.status;
      try { const j = await res.json(); msg = j.message || j.hint || msg; } catch (e) {}
      throw new Error(msg);
    }
    settings = payload;
    saveCache(settings);
    pushToPage();
    return settings;
  }

  async function reset(adminCode) {
    return save(clone(DEFAULTS), adminCode);
  }

  async function checkAdmin(adminCode) {
    const res = await fetch(SB_URL + '/rest/v1/rpc/hse_admin_mode_check', {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + authToken(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_code: adminCode || null })
    });
    if (!res.ok) return false;
    try { return (await res.json()) === true; } catch (e) { return false; }
  }

  return {
    init, fetchRemote, save, reset, checkAdmin, pushToPage,
    settings: () => settings,
    defaults: () => clone(DEFAULTS),
    tabDefaults: () => clone(TABS),
    themes: () => clone(THEMES),
    layoutOptions: () => clone({ widths: WIDTHS, sides: SIDES, densities: DENSITIES, cols: COLS }),
    remoteState: () => remoteState,
    sanitize
  };
})();
window.HS = HS;
