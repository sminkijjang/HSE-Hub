/* ============================================================
   HSE Insight Hub — ⚙️ 관리자 모드
   · 기존 관리자 인증 재사용: 관리자 이메일 로그인(hse_is_admin) 또는 관리자 코드
   · 설정은 Supabase public.site_settings (모든 방문자 읽기 / 관리자만 쓰기)에 저장
   · 화면 반영은 settings.js(HS) → index.html HU.applySettings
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

  const $ = (id) => document.getElementById(id);
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function msg(text, type) {
    const el = $('adminMsg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'text-[11.5px] leading-relaxed rounded-lg px-3 py-2 ' + (type === 'error'
      ? 'bg-rose-50 text-rose-700 border border-rose-200'
      : type === 'ok' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
        : 'bg-slate-50 text-slate-600 border border-slate-200');
  }

  /* ---------------- modal ---------------- */
  function modalHtml() {
    return `<div id="adminModal" class="fixed inset-0 z-[60] hidden bg-navy-950/75 backdrop-blur-sm items-center justify-center p-3 sm:p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="adminTitle" onclick="if(event.target===this)HA.close()">
  <div class="bg-white rounded-2xl w-full max-w-3xl my-6 shadow-2xl border border-slate-200 overflow-hidden">
    <div class="px-4 sm:px-5 py-4 bg-navy-900 text-white flex items-start justify-between gap-3">
      <div class="min-w-0">
        <h2 id="adminTitle" class="text-base sm:text-lg font-bold flex items-center gap-2">⚙️ 관리자 모드</h2>
        <p class="text-[11.5px] text-slate-400 mt-0.5">레이아웃·메뉴·티커·AI 에이전트 설정 — 저장하면 모든 방문자 화면에 반영됩니다.</p>
      </div>
      <button onclick="HA.close()" class="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition shrink-0" aria-label="닫기">
        <svg viewBox="0 0 24 24" fill="none" class="w-5 h-5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </button>
    </div>

    <div id="adminLocked" class="p-5 sm:p-6">
      <p class="text-[13px] text-slate-700 leading-relaxed">관리자만 설정을 바꿀 수 있습니다. <b>관리자 코드</b>를 입력하거나, <b>관리자 이메일 계정</b>으로 로그인한 뒤 잠금을 해제하세요.</p>
      <div class="mt-4 flex flex-col sm:flex-row gap-2">
        <input id="adminCode" type="text" autocomplete="off" name="hse-admin-code" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other" style="-webkit-text-security:disc" class="hse-secret-mask flex-1 text-sm px-3 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500" placeholder="관리자 코드" aria-label="관리자 코드"
               onkeydown="if(event.key==='Enter')HA.tryUnlock()"
               class="flex-1 text-sm px-3 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500">
        <button onclick="HA.tryUnlock()" class="px-4 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-sm font-semibold transition">잠금 해제</button>
      </div>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <button onclick="HA.emailLogin()" class="text-[11.5px] font-semibold text-navy-900 border border-slate-300 rounded-lg px-3 py-1.5 hover:border-amber-400 transition">관리자 이메일 로그인</button>
        <button onclick="HA.checkSession()" class="text-[11.5px] font-semibold text-slate-600 border border-slate-300 rounded-lg px-3 py-1.5 hover:border-amber-400 transition">이미 로그인했다면 여기로</button>
      </div>
      <div id="adminMsg" class="mt-4 text-[11.5px] leading-relaxed rounded-lg px-3 py-2 bg-slate-50 text-slate-600 border border-slate-200">관리자 코드는 게시판 공지 작성에 쓰는 코드와 같습니다.</div>
    </div>

    <div id="adminRestricted" class="hidden p-5 sm:p-6">
      <div class="rounded-xl border border-sky-200 bg-sky-50 p-4">
        <p class="text-[13.5px] font-bold text-sky-900">🛡️ 운영 관리자 계정입니다</p>
        <p class="text-[12px] text-sky-800 mt-2 leading-relaxed">운영 관리자는 <b>공지사항 작성</b>과 <b>게시글·댓글 관리(수정·삭제)</b>를 맡습니다.<br>사이트 레이아웃·테마·메뉴 설정과 <b>회원·관리자 등급 변경</b>은 <b>👑 최고 관리자</b> 전용입니다.</p>
        <button onclick="HA.close(); if(window.HU)HU.go('board')" class="mt-3.5 px-3.5 py-2 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-[12px] font-semibold transition">게시판에서 공지·게시글 관리하기</button>
      </div>
    </div>

    <div id="adminEditor" class="hidden">
      <div class="px-3 sm:px-5 pt-3 border-b border-slate-200 flex items-center gap-1 overflow-x-auto tab-scroll bg-slate-50">
        <button data-atab="layout" onclick="HA.setTab('layout')" class="admin-tab shrink-0 px-3 py-2 rounded-t-lg text-[12px] font-semibold transition">레이아웃</button>
        <button data-atab="menu" onclick="HA.setTab('menu')" class="admin-tab shrink-0 px-3 py-2 rounded-t-lg text-[12px] font-semibold transition">메뉴(탭)</button>
        <button data-atab="content" onclick="HA.setTab('content')" class="admin-tab shrink-0 px-3 py-2 rounded-t-lg text-[12px] font-semibold transition">콘텐츠·티커</button>
        <button data-atab="agent" onclick="HA.setTab('agent')" class="admin-tab shrink-0 px-3 py-2 rounded-t-lg text-[12px] font-semibold transition">AI 에이전트</button>
        <button data-atab="members" onclick="HA.setTab('members')" class="admin-tab shrink-0 px-3 py-2 rounded-t-lg text-[12px] font-semibold transition">👥 회원·등급 관리</button>
      </div>
      <div id="adminBody" class="p-4 sm:p-5 max-h-[62vh] overflow-y-auto"></div>
      <div class="admin-foot px-4 sm:px-5 pt-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
        <div id="adminMsg2" class="text-[11px] text-slate-500">저장하면 새로고침·다른 기기에서도 동일하게 적용됩니다.</div>
        <div class="flex items-center gap-2">
          <button onclick="HA.resetAll()" class="px-3 py-2 rounded-xl text-[12px] font-semibold text-slate-600 border border-slate-300 hover:border-rose-400 hover:text-rose-600 transition">기본값 복원</button>
          <button id="adminSaveBtn" onclick="HA.save()" class="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white text-[12.5px] font-bold shadow-sm transition">저장</button>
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
  }

  function show() {
    const m = $('adminModal');
    m.classList.remove('hidden');
    m.classList.add('flex');
    document.body.style.overflow = 'hidden';
  }
  function close() {
    const m = $('adminModal');
    if (!m) return;
    /* 저장하지 않은 미리보기 변경을 되돌린다 */
    try { if (window.HS && HS.pushToPage) HS.pushToPage(); } catch (e) { /* noop */ }
    m.classList.add('hidden');
    m.classList.remove('flex');
    document.body.style.overflow = '';
  }

  function open() {
    ensureDom();
    show();
    if (unlocked) {
      if (level === 'admin') {
        $('adminLocked').classList.add('hidden');
        $('adminEditor').classList.add('hidden');
        $('adminRestricted').classList.remove('hidden');
        return;
      }
      $('adminLocked').classList.add('hidden');
      $('adminRestricted').classList.add('hidden');
      $('adminEditor').classList.remove('hidden');
      loadDraft();
      render();
    } else {
      $('adminLocked').classList.remove('hidden');
      $('adminEditor').classList.add('hidden');
      $('adminRestricted').classList.add('hidden');
      msg('관리자 코드는 게시판 공지 작성에 쓰는 코드와 같습니다.');
      setTimeout(() => { const i = $('adminCode'); if (i) i.focus(); }, 120);
    }
  }

  async function unlock() {
    unlocked = true;
    $('adminLocked').classList.add('hidden');
    const restricted = level === 'admin';
    $('adminEditor').classList.toggle('hidden', restricted);
    $('adminRestricted').classList.toggle('hidden', !restricted);
    loadDraft();
    if (!restricted) render();
  }

  /* 등급 확인: 최고 관리자(super) / 운영 관리자(admin) / 권한 없음(none) */
  async function fetchAccess(code) {
    let data = null;
    if (window.HB && HB.rpc) {
      try {
        const r = await HB.rpc('hse_admin_access', { p_code: code || null });
        if (!r.error && r.data && r.data.level) data = r.data;
      } catch (e) {}
    }
    if (!data) data = { level: 'super', role: 'super_admin' }; // 구버전 DB 호환
    level = data.level;
    myRole = data.role || null;
    if (data.approval_mode) approvalMode = data.approval_mode;
    membersLoaded = false;
    return level;
  }

  async function tryUnlock() {
    const code = (($('adminCode') || {}).value || '').trim();
    msg('확인 중…');
    let ok = false;
    try { ok = await HS.checkAdmin(code || null); } catch (e) { ok = false; }
    if (!ok) {
      msg('확인할 수 없습니다. 관리자 코드가 올바른지, 또는 관리자 이메일로 로그인했는지 확인해 주세요.', 'error');
      return;
    }
    await fetchAccess(code);
    if (level === 'none') {
      msg('이 계정에는 관리자 권한이 없습니다.', 'error');
      return;
    }
    adminCode = code;
    await unlock();
    msg(level === 'admin'
      ? '운영 관리자 권한으로 열렸습니다. 공지·게시판 관리는 게시판에서 하실 수 있습니다.'
      : '최고 관리자 모드가 열렸습니다. 설정을 바꾼 뒤 저장하세요.', level === 'admin' ? 'warn' : 'ok');
  }

  async function checkSession() {
    msg('로그인 상태 확인 중…');
    let ok = false;
    try { ok = await HS.checkAdmin(null); } catch (e) { ok = false; }
    if (!ok) { msg('관리자 이메일 계정으로 로그인되어 있지 않습니다. 아래 버튼으로 로그인 후 다시 시도하세요.', 'error'); return; }
    await fetchAccess(null);
    if (level === 'none') { msg('이 계정에는 관리자 권한이 없습니다.', 'error'); return; }
    adminCode = '';
    await unlock();
    msg(level === 'admin' ? '운영 관리자 계정으로 확인되었습니다.' : '최고 관리자 계정으로 확인되었습니다.', 'ok');
  }

  function emailLogin() {
    if (window.HB && HB.openAuth) {
      close();
      /* 지금 화면에서 로그인 모달을 연다 — 게시판으로 보내지 않는다 */
      HB.openAuth('login');
    } else if (window.HSEAuth && HSEAuth.open) {
      close();
      HSEAuth.open('login');
    } else {
      msg('로그인 모듈을 불러오지 못했습니다. 페이지를 새로고침해 주세요.', 'error');
    }
  }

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
  const SEG_ON = 'bg-white text-navy-900 shadow-sm border border-slate-200';
  const SEG_OFF = 'text-slate-500 hover:text-navy-900';
  function seg(pathKey, opts, cur) {
    return `<div data-seg="${pathKey}" class="grid gap-1.5 rounded-xl bg-slate-100 p-1" style="grid-template-columns:repeat(${opts.length},minmax(0,1fr))">${opts.map((o) => `<button type="button" data-key="${o.key}" onclick="HA.pick('${pathKey}','${o.key}')" class="px-2 py-2 rounded-lg text-[11.5px] font-semibold transition ${String(cur) === String(o.key) ? SEG_ON : SEG_OFF}">${o.label}</button>`).join('')}</div>`;
  }

  /* 선택 표시만 다시 칠한다(모달 본문을 통째로 다시 그리면 스크롤 위치가 맨 위로 튄다) */
  function paintSeg(pathKey, value) {
    const root = document.querySelector(`#adminBody [data-seg="${pathKey}"]`);
    if (!root) return;
    root.querySelectorAll('button[data-key]').forEach((b) => {
      b.className = 'px-2 py-2 rounded-lg text-[11.5px] font-semibold transition ' + (b.dataset.key === String(value) ? SEG_ON : SEG_OFF);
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
    document.querySelectorAll('#adminEditor .admin-tab').forEach((b) => {
      const on = b.dataset.atab === tab;
      b.className = 'admin-tab shrink-0 px-3 py-2 rounded-t-lg text-[12px] font-semibold transition ' + (on
        ? 'bg-white text-navy-900 border border-slate-200 border-b-white -mb-px'
        : 'text-slate-500 hover:text-navy-900');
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

    return `<div class="space-y-4">
      <div class="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-900 leading-relaxed">
        👑 <b>최고 관리자 전용</b> · 값을 바꾸면 <b>뒤 화면에 바로 반영</b>됩니다(미리보기). 마음에 들면 <b>저장</b>을 누르세요 — 저장하지 않고 닫으면 원래 화면으로 돌아갑니다.
      </div>

      <div>
        <p class="text-[12px] font-bold text-navy-900 mb-1.5">🖥️ 컨테이너 폭</p>
        ${seg('width', LO.widths, l.width || 'default')}
        <p class="text-[10.5px] text-slate-500 mt-1">헤더·본문이 쓸 수 있는 최대 폭입니다. 넓은 모니터에서는 「넓게」·「전체 폭」이 표를 더 많이 보여줍니다.</p>
      </div>

      <div>
        <p class="text-[12px] font-bold text-navy-900 mb-1.5">🧭 사이드바 위치</p>
        ${seg('sidebar', LO.sides, side)}
        <p class="text-[10.5px] text-slate-500 mt-1">D-Day·아카이브 정보 상자의 위치입니다. 「숨김」은 상단 KPI 설정과 별개로 동작합니다.</p>
      </div>

      <div>
        <p class="text-[12px] font-bold text-navy-900 mb-1.5">🚪 첫 화면 기본 탭</p>
        <select onchange="HA.pick('defaultTab', this.value)" class="w-full text-sm px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-amber-500">${tabOpts}</select>
        <p class="text-[10.5px] text-slate-500 mt-1">주소에 <code class="mono">#탭</code>이 없을 때 처음 열리는 탭입니다. 숨긴 탭은 목록에 나오지 않습니다.</p>
      </div>

      <div class="grid sm:grid-cols-2 gap-3">
        <div>
          <p class="text-[12px] font-bold text-navy-900 mb-1.5">▦ 카드·목록 밀도</p>
          ${seg('density', LO.densities, l.density || 'normal')}
        </div>
        <div>
          <p class="text-[12px] font-bold text-navy-900 mb-1.5">▥ 목록 열 수</p>
          ${seg('cols', LO.cols, String(l.cols || 'auto'))}
        </div>
      </div>
      <p class="text-[10.5px] text-slate-500">밀도·열 수는 브리핑·최근 사고·사고사례 목록에 적용됩니다. 2열은 넓은 화면(lg 이상)에서만 나란히 배치됩니다.</p>

      <div class="rounded-xl border border-slate-200 p-3 space-y-2.5">
        <p class="text-[12px] font-bold text-navy-900">상단 영역 표시</p>
        <label class="flex items-center gap-2 text-[12.5px] text-slate-700"><input type="checkbox" ${l.showTicker !== false ? 'checked' : ''} onchange="HA.setPath('layout.showTicker',this.checked)" class="w-4 h-4 accent-emerald-600">상단 「오늘의 핵심」 티커 표시</label>
        <label class="flex items-center gap-2 text-[12.5px] text-slate-700"><input type="checkbox" ${l.showKpi !== false ? 'checked' : ''} onchange="HA.setKpi(this.checked)" class="w-4 h-4 accent-emerald-600">「오늘의 브리핑」 요약 표시 <span id="kpiStateNote" class="text-[10px] text-slate-400">(현재 ${l.showKpi === false ? '숨김' : '표시'})</span></label>
        <label class="flex items-center gap-2 text-[12.5px] text-slate-700"><input id="sideShowChk" type="checkbox" ${side !== 'hidden' ? 'checked' : ''} onchange="HA.pick('sidebar', this.checked ? 'right' : 'hidden')" class="w-4 h-4 accent-emerald-600">우측 사이드바(D-Day·아카이브 정보) 표시</label>
      </div>

      <div>
        <p class="text-[12px] font-bold text-navy-900 mb-2">사이트 제목·헤더 부제목</p>
        <div class="grid sm:grid-cols-2 gap-2">
          <label class="block"><span class="block text-[11px] font-semibold text-slate-500 mb-1">사이트 제목</span>
            <input value="${esc(draft.site.title)}" oninput="HA.setPath('site.title',this.value)" class="w-full text-sm px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-amber-500"></label>
          <label class="block"><span class="block text-[11px] font-semibold text-slate-500 mb-1">헤더 부제목 문구</span>
            <input value="${esc(draft.site.subtitle)}" oninput="HA.setPath('site.subtitle',this.value)" class="w-full text-sm px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-amber-500"></label>
        </div>
      </div>

      <div class="grid sm:grid-cols-2 gap-2">
        <label class="block"><span class="block text-[11px] font-semibold text-slate-500 mb-1">기본 페이지당 항목 수</span>
          <select onchange="HA.setPath('layout.pageSize',Number(this.value))" class="w-full text-sm px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-amber-500">${sizes}</select></label>
        <label class="block"><span class="block text-[11px] font-semibold text-slate-500 mb-1">강조 컬러 테마</span>
          <select onchange="HA.setPath('layout.theme',this.value)" class="w-full text-sm px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-amber-500">${opts}</select></label>
      </div>
      <div class="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-500 leading-relaxed">
        페이지당 항목 수는 방문자가 각 목록에서 직접 10/20/30개로 바꿀 수 있고, 처음 보이는 값이 여기서 정한 기본값입니다.
        탭 이름·순서·숨김은 옆의 <b>메뉴(탭)</b> 탭에서 함께 바꿀 수 있습니다.
      </div>
    </div>`;
  }

  function menuHtml() {
    const labels = draft.tabs.labels || {};
    const hidden = draft.tabs.hidden || [];
    const defaults = HS.tabDefaults();
    const rows = draft.tabs.order.map((k, i) => {
      const d = defaults.find((x) => x.key === k) || { label: k };
      return `<tr class="border-b border-slate-100">
        <td class="py-2 pr-1 align-middle">
          <div class="flex flex-col">
            <button onclick="HA.moveTab('${k}',-1)" ${i === 0 ? 'disabled' : ''} class="text-[10px] leading-none px-1 py-0.5 rounded ${i === 0 ? 'text-slate-300' : 'text-slate-500 hover:bg-slate-100'}" aria-label="위로">▲</button>
            <button onclick="HA.moveTab('${k}',1)" ${i === draft.tabs.order.length - 1 ? 'disabled' : ''} class="text-[10px] leading-none px-1 py-0.5 rounded ${i === draft.tabs.order.length - 1 ? 'text-slate-300' : 'text-slate-500 hover:bg-slate-100'}" aria-label="아래로">▼</button>
          </div>
        </td>
        <td class="py-2 pr-2 align-middle"><input value="${esc(labels[k] || '')}" placeholder="${esc(d.label)}" oninput="HA.setLabel('${k}',this.value)" class="w-full text-[12.5px] px-2.5 py-1.5 rounded-lg border border-slate-300 focus:outline-none focus:border-amber-500"></td>
        <td class="py-2 pl-1 align-middle text-right">
          <label class="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer"><input type="checkbox" ${hidden.indexOf(k) < 0 ? 'checked' : ''} onchange="HA.toggleArr('tabs.hidden','${k}')" class="w-4 h-4 accent-emerald-600">표시</label>
        </td>
      </tr>`;
    }).join('');
    return `<div class="space-y-3">
      <p class="text-[12px] text-slate-600 leading-relaxed">탭 이름을 비워 두면 기본 이름을 씁니다. ▲/▼로 순서를 바꾸고, 체크를 풀면 방문자 화면에서 그 탭이 숨겨집니다.</p>
      <table class="w-full"><thead><tr class="text-[10.5px] text-slate-400 border-b border-slate-200">
        <th class="text-left font-semibold pb-1.5 w-8">순서</th><th class="text-left font-semibold pb-1.5">탭 이름</th><th class="text-right font-semibold pb-1.5 w-16">노출</th>
      </tr></thead><tbody>${rows}</tbody></table>
    </div>`;
  }

  function contentHtml() {
    const items = draft.ticker.items || [];
    const tickerRows = items.length ? items.map((it, i) => `<div class="flex items-center gap-1.5">
      <input value="${esc(it.text)}" placeholder="예: 내일부터 화관법 시행규칙 개정 시행" oninput="HA.setTicker(${i},'text',this.value)" class="flex-1 text-[12px] px-2.5 py-1.5 rounded-lg border border-slate-300 focus:outline-none focus:border-amber-500">
      <button onclick="HA.delTicker(${i})" class="shrink-0 text-[11px] text-slate-400 hover:text-rose-600 px-2 py-1" aria-label="삭제">삭제</button>
    </div>`).join('') : '<p class="text-[11.5px] text-slate-400 py-1">등록된 티커 문구가 없습니다. 비워 두면 「핵심」 브리핑이 자동으로 표시됩니다.</p>';

    const data = dataCache;
    const briefs = data && data.briefings ? data.briefings.slice(0, 40) : [];
    const lessons = data && data.lessons ? data.lessons : [];
    const hiddenB = draft.content.hiddenBriefings || [];
    const pinB = draft.content.pinnedBriefings || [];
    const hiddenL = draft.content.hiddenLessons || [];
    const pinL = draft.content.pinnedLessons || [];

    const bRows = briefs.map((b) => `<tr class="border-b border-slate-100">
      <td class="py-1.5 pr-2 text-[11.5px] text-slate-700 leading-snug">${esc(b.title)}<span class="text-slate-400 ml-1">${esc(b.date || '')}</span></td>
      <td class="py-1.5 text-center w-12"><input type="checkbox" ${hiddenB.indexOf(b.id) > -1 ? 'checked' : ''} onchange="HA.toggleArr('content.hiddenBriefings','${b.id}')" class="w-3.5 h-3.5 accent-rose-600" aria-label="숨김"></td>
      <td class="py-1.5 text-center w-12"><input type="checkbox" ${pinB.indexOf(b.id) > -1 ? 'checked' : ''} onchange="HA.toggleArr('content.pinnedBriefings','${b.id}')" class="w-3.5 h-3.5 accent-emerald-600" aria-label="상단 고정"></td>
    </tr>`).join('');

    const lRows = lessons.map((l) => `<tr class="border-b border-slate-100">
      <td class="py-1.5 pr-2 text-[11.5px] text-slate-700 leading-snug">${esc(l.title)}<span class="text-slate-400 ml-1">${esc(l.year || '')}</span></td>
      <td class="py-1.5 text-center w-12"><input type="checkbox" ${hiddenL.indexOf(l.id) > -1 ? 'checked' : ''} onchange="HA.toggleArr('content.hiddenLessons','${l.id}')" class="w-3.5 h-3.5 accent-rose-600" aria-label="숨김"></td>
      <td class="py-1.5 text-center w-12"><input type="checkbox" ${pinL.indexOf(l.id) > -1 ? 'checked' : ''} onchange="HA.toggleArr('content.pinnedLessons','${l.id}')" class="w-3.5 h-3.5 accent-emerald-600" aria-label="상단 고정"></td>
    </tr>`).join('');

    return `<div class="space-y-4">
      <div>
        <div class="flex items-center justify-between mb-1.5">
          <p class="text-[12px] font-bold text-navy-900">📢 상단 「오늘의 핵심」 티커</p>
          <button onclick="HA.addTicker()" class="text-[11px] font-semibold text-navy-900 border border-slate-300 rounded-lg px-2 py-1 hover:border-amber-400">+ 문구 추가</button>
        </div>
        <div class="space-y-1.5">${tickerRows}</div>
      </div>
      <div class="grid md:grid-cols-2 gap-4">
        <div>
          <p class="text-[12px] font-bold text-navy-900 mb-1">브리핑 숨김·고정 <span class="text-slate-400 font-normal">(최근 40건)</span></p>
          <div class="rounded-lg border border-slate-200 overflow-hidden max-h-64 overflow-y-auto">
            <table class="w-full"><thead class="bg-slate-50 sticky top-0"><tr class="text-[10px] text-slate-400">
              <th class="text-left font-semibold px-2 py-1">제목</th><th class="font-semibold px-1 py-1 w-10">숨김</th><th class="font-semibold px-1 py-1 w-10">고정</th>
            </tr></thead><tbody class="px-2">${bRows || '<tr><td class="p-2 text-[11px] text-slate-400" colspan="3">브리핑 데이터를 불러오는 중…</td></tr>'}</tbody></table>
          </div>
        </div>
        <div>
          <p class="text-[12px] font-bold text-navy-900 mb-1">사고사례 숨김·고정</p>
          <div class="rounded-lg border border-slate-200 overflow-hidden max-h-64 overflow-y-auto">
            <table class="w-full"><thead class="bg-slate-50 sticky top-0"><tr class="text-[10px] text-slate-400">
              <th class="text-left font-semibold px-2 py-1">제목</th><th class="font-semibold px-1 py-1 w-10">숨김</th><th class="font-semibold px-1 py-1 w-10">고정</th>
            </tr></thead><tbody>${lRows || '<tr><td class="p-2 text-[11px] text-slate-400" colspan="3">사고사례 데이터를 불러오는 중…</td></tr>'}</tbody></table>
          </div>
        </div>
      </div>
    </div>`;
  }

  function agentHtml() {
    return `<div class="space-y-3">
      <p class="text-[12px] text-slate-600 leading-relaxed">화면 우측 하단 🤖 버튼으로 열리는 HSE AI 어시스턴트의 이름과 첫 인사말입니다.</p>
      <label class="block"><span class="block text-[11px] font-semibold text-slate-500 mb-1">에이전트 이름</span>
        <input value="${esc(draft.agent.name)}" oninput="HA.setPath('agent.name',this.value)" class="w-full text-sm px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-amber-500"></label>
      <label class="block"><span class="block text-[11px] font-semibold text-slate-500 mb-1">인사말</span>
        <textarea rows="3" oninput="HA.setPath('agent.greeting',this.value)" class="w-full text-sm px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-amber-500">${esc(draft.agent.greeting)}</textarea></label>
      <div class="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-500 leading-relaxed">
        답변은 서버의 <code class="mono">api/hse-agent</code>가 data/hseData·lawsData·koshaGuides·chemData와 실시간 법령·화학물질 API를 조회해 만듭니다.
      </div>
    </div>`;
  }

  function setLabel(key, value) {
    draft.tabs.labels = draft.tabs.labels || {};
    if (value && value.trim()) draft.tabs.labels[key] = value.trim();
    else delete draft.tabs.labels[key];
  }

  /* ---------------- 👥 회원 · 등급 관리 ---------------- */
  const ROLE_OPTIONS = [
    { key: 'super_admin', label: '👑 최고관리자' },
    { key: 'admin', label: '🛡️ 운영관리자' },
    { key: 'member', label: '⭐ 정회원' },
    { key: 'pending', label: '⏳ 승인대기' },
    { key: 'suspended', label: '🚫 이용정지' }
  ];
  const ROLE_BADGE = {
    super_admin: 'bg-amber-100 text-amber-900 border-amber-300',
    admin: 'bg-sky-100 text-sky-800 border-sky-200',
    member: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    pending: 'bg-slate-100 text-slate-600 border-slate-300',
    suspended: 'bg-rose-100 text-rose-700 border-rose-200'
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
    if (err) { memberMsg = '회원 목록을 불러오지 못했습니다: ' + String(err.message || err); }
    else { members = rows; membersLoaded = true; memberMsg = ''; }
    if (tab === 'members') render();
  }

  function membersHtml() {
    if (level !== 'super') {
      return `<div class="rounded-xl border border-sky-200 bg-sky-50 p-4 text-[12px] text-sky-800 leading-relaxed">
        🛡️ 회원·등급 관리는 <b>최고 관리자(👑)</b> 전용입니다. 운영 관리자는 공지·게시글 관리를 맡습니다.</div>`;
    }
    const mode = approvalMode || 'auto';
    const counts = members.reduce((a, m) => { a[m.role] = (a[m.role] || 0) + 1; return a; }, {});

    const rows = members.length ? members.map((m) => {
      const name = m.display_name || m.email || '(이름 없음)';
      const sub = m.email && m.email !== name ? m.email : (m.email ? '' : '—');
      /* 최고관리자 계정은 목록에서 등급을 바꿀 수 없다(서버 RPC가 소유자 계정 강등을 막는다). */
      const locked = m.role === 'super_admin';
      const opts = ROLE_OPTIONS.map((o) => `<option value="${o.key}" ${m.role === o.key ? 'selected' : ''}>${o.label}</option>`).join('');
      return `<tr class="border-b border-slate-100">
        <td class="py-2 pr-2 align-middle">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="font-semibold text-slate-800">${esc(name)}</span>
            <span class="px-1.5 py-0.5 rounded text-[9.5px] font-bold border ${ROLE_BADGE[m.role] || 'bg-slate-100 text-slate-600 border-slate-200'}">${esc((ROLE_OPTIONS.find((o) => o.key === m.role) || {}).label || m.role)}</span>
          </div>
          <p class="text-[10.5px] text-slate-400 truncate max-w-[220px]">${esc(sub)}</p>
        </td>
        <td class="py-2 pr-2 align-middle text-slate-600">${esc(PROVIDER_LABEL[m.provider] || m.provider || '-')}</td>
        <td class="py-2 pr-2 align-middle text-slate-500 whitespace-nowrap">${esc(dateOnly(m.created_at))}</td>
        <td class="py-2 pr-2 align-middle">
          ${locked
            ? '<span class="text-[10.5px] text-slate-400">최고 관리자 고정</span>'
            : `<select id="mrole-${m.user_id}" class="text-[11.5px] px-2 py-1.5 rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-amber-500">${opts}</select>`}
        </td>
        <td class="py-2 align-middle text-right">
          ${locked ? '' : `<button onclick="HA.saveRole('${m.user_id}')" class="text-[11px] font-semibold text-navy-900 border border-slate-300 rounded-lg px-2.5 py-1 hover:border-amber-400 transition">저장</button>`}
        </td>
      </tr>`;
    }).join('') : '<tr><td colspan="5" class="p-3 text-[11.5px] text-slate-400">회원이 없습니다.</td></tr>';

    return `<div class="space-y-4">
      <div class="rounded-xl border border-slate-200 p-3">
        <div class="flex items-center justify-between gap-2 mb-2">
          <p class="text-[12px] font-bold text-navy-900">가입 승인 방식</p>
          <span class="text-[10.5px] px-2 py-0.5 rounded-full border ${mode === 'auto' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}">현재: ${mode === 'auto' ? '가입 시 자동 정회원' : '관리자 승인 후 정회원'}</span>
        </div>
        <div class="space-y-2">
          <label class="flex items-start gap-2 rounded-lg border ${mode === 'auto' ? 'border-emerald-300 bg-emerald-50/60' : 'border-slate-200'} px-3 py-2 cursor-pointer">
            <input type="radio" name="approvalMode" value="auto" ${mode === 'auto' ? 'checked' : ''} onchange="HA.setApprovalMode('auto')" class="mt-0.5 w-3.5 h-3.5 accent-emerald-600">
            <span class="text-[12px] text-slate-700 leading-relaxed"><b>가입 시 자동 정회원</b> — 가입하면 바로 ⭐ 정회원으로 글·댓글·이력 저장을 씁니다.</span>
          </label>
          <label class="flex items-start gap-2 rounded-lg border ${mode === 'manual' ? 'border-amber-300 bg-amber-50/60' : 'border-slate-200'} px-3 py-2 cursor-pointer">
            <input type="radio" name="approvalMode" value="manual" ${mode === 'manual' ? 'checked' : ''} onchange="HA.setApprovalMode('manual')" class="mt-0.5 w-3.5 h-3.5 accent-amber-600">
            <span class="text-[12px] text-slate-700 leading-relaxed"><b>관리자 승인 후 정회원</b> — 신규 가입자는 ⏳ 승인대기가 되고, 아래 목록에서 승인해야 정회원이 됩니다.</span>
          </label>
        </div>
        <p class="mt-2 text-[10.5px] text-slate-500 leading-relaxed">이 설정은 <b>앞으로 가입하는 회원</b>에게 적용됩니다. 이미 가입한 회원의 등급은 아래 목록에서 바꿀 수 있습니다.</p>
      </div>

      <div>
        <div class="flex items-center justify-between gap-2 mb-1.5">
          <p class="text-[12px] font-bold text-navy-900">전체 회원 <span class="text-slate-400 font-normal">(${members.length}명 · 👑 ${counts.super_admin || 0} / 🛡️ ${counts.admin || 0} / ⭐ ${counts.member || 0} / ⏳ ${counts.pending || 0} / 🚫 ${counts.suspended || 0})</span></p>
          <button onclick="HA.reloadMembers()" class="text-[11px] font-semibold text-slate-600 border border-slate-300 rounded-lg px-2 py-1 hover:border-amber-400 transition">↻ 새로고침</button>
        </div>
        <div class="admin-members rounded-lg border border-slate-200 overflow-x-auto">
          <table class="w-full text-[11.5px]">
            <thead class="bg-slate-50"><tr class="text-[10.5px] text-slate-400">
              <th class="text-left font-semibold px-2.5 py-1.5">회원 · 이메일</th>
              <th class="text-left font-semibold px-2 py-1.5">로그인</th>
              <th class="text-left font-semibold px-2 py-1.5">가입일</th>
              <th class="text-left font-semibold px-2 py-1.5">등급</th>
              <th class="text-right font-semibold px-2.5 py-1.5"></th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <p id="memberMsg" class="mt-2 text-[11px] ${/실패|못했습니다/.test(memberMsg) ? 'text-rose-600 font-semibold' : /저장|바꿨|승인/.test(memberMsg) ? 'text-emerald-600 font-semibold' : 'text-slate-500'}">${esc(memberMsg || '')}</p>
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
      memberMsg = '저장하지 못했습니다: ' + String(r.error.message || r.error);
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
      memberMsg = '등급을 바꾸지 못했습니다: ' + String(r.error.message || r.error);
      render();
      return;
    }
    const idx = members.findIndex((m) => m.user_id === userId);
    if (idx > -1) members[idx].role = role;
    const label = (ROLE_OPTIONS.find((o) => o.key === role) || {}).label || role;
    memberMsg = `${target.display_name || target.email || '회원'} 님의 등급을 ${label}로 바꿨습니다.`;
    render();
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
      if (box) { box.textContent = '저장되었습니다 · 모든 방문자에게 반영됩니다.'; box.className = 'text-[11px] font-semibold text-emerald-600'; }
      msg('설정을 저장했습니다.', 'ok');
    } catch (e) {
      if (box) { box.textContent = '저장 실패: ' + String((e && e.message) || e); box.className = 'text-[11px] font-semibold text-rose-600'; }
      msg('저장하지 못했습니다: ' + String((e && e.message) || e), 'error');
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
      if (box) { box.textContent = '기본값으로 복원되었습니다.'; box.className = 'text-[11px] font-semibold text-emerald-600'; }
    } catch (e) {
      msg('복원하지 못했습니다: ' + String((e && e.message) || e), 'error');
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
