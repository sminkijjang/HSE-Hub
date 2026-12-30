/* ============================================================
   HSE Insight Hub — 🤖 HSE AI 어시스턴트 (플로팅 대화창)
   · 서버: api/hse-agent.js (실제 데이터 근거 + 구조화 답변)
   · 어디서든 우측 하단 버튼으로 열고 닫기
   ============================================================ */
const HAI = (function () {
  'use strict';

  /* 로그인 토큰 헤더 — 서버 공통 보안 관문(SEC-05A)이 서명·만료·회원 등급을 검증한다.
     로그인 전에는 빈 객체(서버는 내장 검색만 돌려준다). */
  function authHeaders() {
    try { return (window.HSEAuth && window.HSEAuth.authHeaders) ? window.HSEAuth.authHeaders() : {}; } catch (e) { return {}; }
  }

  const ENDPOINT = '/api/hse-agent';
  const RETRY_DELAY_MS = 600;           /* 일시적 네트워크 끊김 시 자동 재시도 대기 */
  const RETRYABLE_STATUS = [502, 503, 504]; /* 게이트웨이·일시 장애만 자동 재시도 */
  /* 한 질문이 이 시간을 넘기면 스스로 끊는다 — 서버가 응답하지 않아도 '먹통'으로 잠기지 않게 */
  const REQUEST_TIMEOUT_MS = 90000;
  const CHIPS_BY_PAGE = {
    index: [
      { label: 'PSV 안전검사 주기', q: 'PSV 안전검사 주기랑 관련 KOSHA GUIDE 알려줘' },
      { label: 'BLEVE', q: 'BLEVE(비등액체팽창증기폭발)가 뭐고 방지대책은?' },
      { label: 'HAZOP', q: 'HAZOP 위험과 운전분석이 뭐고 관련 KOSHA GUIDE 알려줘' },
      { label: '분진폭발', q: '분진폭발 원인과 방지대책 알려줘' },
      { label: '벤젠 화관법·산안법', q: '벤젠 취급 시 화관법·산안법 기준 정리해줘' },
      { label: '최근 화재·폭발 사고', q: '최근 1년 화재·폭발 사고 주요 사례 알려줘' },
      { label: '지게차 법적 점검', q: '지게차 법적 점검 사항 알려줘' }
    ],
    edu: [
      { label: '수료 기준', q: '안전보건교육 수료 기준과 법정 교육시간 알려줘' },
      { label: '특별교육 16시간', q: '산업안전보건법 시행규칙 별표5 특별교육 16시간 대상 작업 알려줘' },
      { label: '채용 시 교육', q: '채용 시 안전보건교육 8시간 내용과 기록 의무 알려줘' },
      { label: '관리감독자 교육', q: '관리감독자 정기 안전보건교육 연간 시간 알려줘' }
    ],
    risk: [
      { label: '위험성평가 4단계', q: '위험성평가 4단계 절차와 근거 법령 알려줘' },
      { label: '감소대책 위계', q: '위험성 감소대책 우선순위(위계)와 예시 알려줘' },
      { label: '위험성 판단 기준', q: '위험성 추정·판단 기준과 허용가능 위험성 알려줘' },
      { label: '정기 위험성평가', q: '정기 위험성평가 주기와 실시 시기 알려줘' }
    ],
    jsa: [
      { label: 'JSA 작성 순서', q: 'JSA(작업안전분석) 작성 순서와 방법 알려줘' },
      { label: '사진 분석 유의사항', q: 'JSA 사진·문서 분석 결과를 검토할 때 유의사항 알려줘' },
      { label: '위험요인 도출', q: '작업 단계별 위험요인 도출 방법과 예시 알려줘' },
      { label: '관련 법령', q: 'JSA와 위험성평가 관련 산업안전보건법 조문 알려줘' }
    ]
  };
  const PLACEHOLDER = {
    ask: '예: PSV 안전검사 주기랑 KOSHA GUIDE 알려줘',
    search: '검색어 (브리핑·법령·사고·화학물질)',
    law: '법령명 또는 조문 (예: 산업안전보건법 제36조)'
  };
  const PAGE_LABEL = {
    index: '포털 홈', edu: '안전보건교육 LMS', risk: '위험성평가 아카데미', jsa: 'AI 위험성평가 (JSA 등)'
  };
  let pageKey = (document.body && document.body.dataset.hbPage) || 'index';
  if (!PAGE_LABEL[pageKey]) pageKey = 'index';
  let mode = 'ask';
  let ctxText = '';
  let lastFocus = null;

  let name = 'HSE AI 어시스턴트';
  let greeting = '법규·KOSHA GUIDE·화학물질·사고사례를 실제 데이터로 찾아 드립니다. 무엇이 궁금하신가요?';
  let busy = false;
  let greeted = false;
  /* 요청 세션 — 새 질문이 들어오면 이전 요청을 접고(abort) 마지막 요청만 화면에 반영한다.
     예전에는 진행 중(busy)일 때 ask() 가 아무 것도 하지 않고 돌아가서, 패널을 닫았다가
     같은 카드를 다시 눌러도 팝업이 뜨지 않는 '먹통'이 있었다. */
  let reqSeq = 0;            /* 지금까지 시작한 질문 번호 */
  let inflightCtrl = null;   /* 진행 중인 요청의 AbortController */

  /* --- 대화 맥락(멀티턴) ---
     사용자 요청: "위에 물어본 내용도 기억해서 대화가 되도록 — 아세톤을 물어보면 답하고
     다음에 '그것'이라고 칭해도 연결된 답이 나올 수 있도록".
     최근 턴(사용자 질문 + 답변 요약)을 서버(/api/hse-agent)에 history 로 함께 보낸다.
     · 패널을 닫았다 열어도 이어지고(대화창 DOM 이 그대로 남는다), 새로고침하면 초기화된다.
     · 토큰을 아끼려고 최근 8턴·한 턴 700자까지만 보낸다. */
  const HISTORY_TURNS_SENT = 8;
  const HISTORY_TEXT_MAX = 700;
  let turns = [];
  function pushTurn(role, text) {
    const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (!t) return;
    turns.push({ role: role === 'assistant' ? 'assistant' : 'user', text: t.slice(0, HISTORY_TEXT_MAX) });
    if (turns.length > 24) turns = turns.slice(-24);
  }
  function historyPayload() {
    return turns.slice(-HISTORY_TURNS_SENT).map((t) => ({ role: t.role, text: t.text }));
  }
  /* 답변에서 다음 턴이 이어받을 요약 — 서버가 만든 markdown 이 있으면 그것, 없으면 첫 문장·불릿 */
  function answerSummary(d) {
    const a = (d && d.answer) || {};
    if (a.markdown) return String(a.markdown);
    return [a.headline].concat(a.bullets || []).filter(Boolean).join(' ');
  }

  const $ = (id) => document.getElementById(id);
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function chipsFor() { return CHIPS_BY_PAGE[pageKey] || CHIPS_BY_PAGE.index; }

  function ensure() {
    if ($('hseAgentRoot')) return;
    bindEsc();
    document.body.insertAdjacentHTML('beforeend', `
<div id="hseAgentRoot" class="print-hide">
  <button id="hseAgentFab" type="button" onclick="HAI.toggle()" aria-label="HSE AI 열기 — AI에게 묻기, 통합 검색, 법령 찾기" aria-expanded="false" aria-controls="hseAgentPanel" class="hb-ai-fab">
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3l1.7 4.6L18.3 9.3l-4.6 1.7L12 15.6l-1.7-4.6L5.7 9.3l4.6-1.7L12 3z" fill="currentColor"/><path d="M18.4 14.4l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9.9-2.4z" fill="currentColor" opacity=".85"/></svg>
    <span class="hb-ai-fab-txt">HSE AI</span>
  </button>

  <section id="hseAgentPanel" class="hb-ai-panel hidden" role="dialog" aria-modal="false" aria-labelledby="hseAgentName" aria-describedby="hseAgentSub">
    <!-- PC 창 크기 조절 손잡이(왼쪽·위·왼쪽위) — 모바일에서는 CSS가 숨긴다 -->
    <div class="hb-ai-rs hb-ai-rs-nw" data-rs="nw" aria-hidden="true" title="끌어서 창 크기 조절"></div>
    <div class="hb-ai-rs hb-ai-rs-w" data-rs="w" aria-hidden="true"></div>
    <div class="hb-ai-rs hb-ai-rs-n" data-rs="n" aria-hidden="true"></div>
    <div class="hb-ai-head">
      <div class="hb-ai-head-txt">
        <p class="hb-ai-title"><span class="hb-ai-ico" aria-hidden="true">🤖</span><span id="hseAgentName">HSE AI 어시스턴트</span><span id="hseByokBadge"></span></p>
        <p id="hseAgentSub" class="hb-ai-sub">법규·KOSHA GUIDE·화학물질·사고사례 실제 데이터 기반</p>
      </div>
      <div class="hb-ai-head-act">
        <div id="hseByokChip"></div>
        <button id="hseAgentSize" type="button" onclick="HAI.toggleSize()" aria-label="AI 창을 넓게" title="넓게 보기" class="hb-ai-size"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="hb-ai-size-t">넓게</span></button>
        <button id="hseAgentClose" type="button" onclick="HAI.close()" aria-label="닫기 (Esc)" title="닫기 (Esc)" class="hb-ai-close">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>
          <span>닫기</span>
        </button>
      </div>
    </div>

    <div class="hb-ai-ctx"><span class="hb-ai-ctx-k">현재 화면</span><span id="hseAgentCtx">—</span></div>

    <div class="hb-ai-modes" role="group" aria-label="HSE AI 모드">
      <button type="button" data-mode="ask" class="hb-ai-mode is-on" aria-pressed="true" onclick="HAI.setMode('ask')">AI에게 묻기</button>
      <button type="button" data-mode="search" class="hb-ai-mode" aria-pressed="false" onclick="HAI.setMode('search')">통합 검색</button>
      <button type="button" data-mode="law" class="hb-ai-mode" aria-pressed="false" onclick="HAI.setMode('law')">법령 찾기</button>
    </div>

    <div id="hseAgentThread" class="hb-ai-thread"></div>
    <!-- Step 11: 개인 무료 API 키(BYOK) 등록 권유 — 키를 이미 넣은 사람에게는 숨긴다(js/byok.js 상태 연동) -->
    <div class="hb-ai-tip" id="hseAgentByokTip" hidden>
      <div class="hb-ai-tip-txt">
        <b>더 빠르게 쓰려면 내 무료 API 키를 등록하세요</b>
        <span>사이트 기본 AI는 공용 한도라 사람이 몰리면 느리거나 잠시 제한될 수 있습니다. 개인 무료 키(Gemini·Groq·OpenRouter)를 넣으면 내 한도·내 속도로 답하고, 키는 이 브라우저에만 저장됩니다.</span>
      </div>
      <button type="button" class="hb-ai-tip-btn" onclick="if(window.HSEBYOK&&HSEBYOK.openGuide){HSEBYOK.openGuide()}else if(window.HSEBYOK){HSEBYOK.open()}">무료 API 키 등록 · 방법 보기</button>
      <button type="button" class="hb-ai-tip-x" id="hseAgentByokTipX" aria-label="이 안내 닫기" title="이 안내 닫기">✕</button>
    </div>
    <div id="hseAgentChips" class="hb-ai-chips"></div>

    <form onsubmit="HAI.sendFromInput(event)" class="hb-ai-form" autocomplete="off" data-form-type="other">
      <label class="hb-sr" for="hseAgentInput">질문 입력</label>
      <input id="hseAgentInput" name="hse-agent-q" type="text" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other" aria-autocomplete="none" maxlength="300" placeholder="${PLACEHOLDER.ask}" class="hb-ai-input">
      <button id="hseAgentSend" type="submit" class="hb-ai-send">전송</button>
    </form>
    <p class="hb-ai-note">근거 조문·원문 링크를 함께 보여 드립니다. 법령 해석은 원문 기준으로 최종 확인하세요.</p>
  </section>
</div>`);
    document.body.classList.add('hb-has-ai');
    bindTrap();
    bindResize();
    bindViewport();
    renderChips();
    renderContext();
    /* 🔑 내 AI 키 — 어시스턴트에서도 같은 키를 쓴다(js/byok.js) */
    if (window.HSEBYOK) {
      try {
        HSEBYOK.mount($('hseByokBadge'), { variant: 'badge' });
        HSEBYOK.mount($('hseByokChip'), { variant: 'chip' });
      } catch (e) { /* 키 모듈 문제로 대화창이 막히지 않게 */ }
      /* 키가 없는 사람에게만 등록 권유 배너를 보이고, 저장·삭제하면 바로 반영한다 */
      const TIP_OFF = 'hse.byokTipDismissed';
      const paintTip = () => {
        const tip = $('hseAgentByokTip');
        if (!tip) return;
        let has = false;
        try { has = !!(HSEBYOK.state && HSEBYOK.state().hasKey); } catch (e) { has = false; }
        let off = false;
        try { off = localStorage.getItem(TIP_OFF) === '1'; } catch (e) { off = false; }
        tip.hidden = has || off;
      };
      try { if (typeof HSEBYOK.onChange === 'function') HSEBYOK.onChange(paintTip); } catch (e) {}
      const tipX = $('hseAgentByokTipX');
      if (tipX) {
        tipX.addEventListener('click', () => {
          try { localStorage.setItem(TIP_OFF, '1'); } catch (e) { /* 저장 안 돼도 이번만 숨긴다 */ }
          paintTip();
        });
      }
      paintTip();
    }
  }

  function renderChips() {
    const box = $('hseAgentChips');
    if (!box) return;
    const list = mode === 'ask' ? chipsFor() : [];
    if (!list.length) { box.innerHTML = ''; box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    box.innerHTML = list.map((c) => `<button type="button" onclick="HAI.ask(${JSON.stringify(c.q).replace(/"/g, '&quot;')})" class="hb-ai-chip">${esc(c.label)}</button>`).join('');
  }

  function renderContext() {
    const el = $('hseAgentCtx');
    if (!el) return;
    if (!ctxText) {
      let tab = '';
      const active = document.querySelector('.tab-btn.active');
      if (pageKey === 'index' && active) tab = ' · ' + String(active.textContent || '').trim();
      ctxText = PAGE_LABEL[pageKey] + tab;
    }
    el.textContent = ctxText;
  }

  function setContext(text) {
    ctxText = String(text || '').trim();
    renderContext();
  }

  function setMode(next) {
    mode = ['ask', 'search', 'law'].indexOf(next) > -1 ? next : 'ask';
    document.querySelectorAll('#hseAgentPanel .hb-ai-mode').forEach((b) => {
      const on = b.dataset.mode === mode;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const i = $('hseAgentInput');
    if (i) {
      i.placeholder = PLACEHOLDER[mode];
      i.value = '';
      i.focus();
    }
    renderChips();
  }

  function toggle() { const p = $('hseAgentPanel'); if (!p) return; if (p.classList.contains('hidden')) open(); else close(); }

  /* Esc 키로도 닫기 */
  let escBound = false;
  function bindEsc() {
    if (escBound) return;
    escBound = true;
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' && e.key !== 'Esc') return;
      const p = $('hseAgentPanel');
      if (p && !p.classList.contains('hidden')) { e.stopPropagation(); close(); }
    });
  }

  /* 키보드 포커스 트랩 — Tab 이 패널 밖으로 나가지 않는다 */
  let trapBound = false;
  function bindTrap() {
    if (trapBound) return;
    const p = $('hseAgentPanel');
    if (!p) return;
    trapBound = true;
    p.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || p.classList.contains('hidden')) return;
      const f = Array.prototype.slice.call(p.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'))
        .filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
  }

  /* 우측 하단 플로팅 버튼(HSE AI · 맨 위로)과 좌측 하단 플로팅 `< 뒤로` — 패널이 열려 있는 동안 감춘다.
     CSS(body.hb-ai-open)만으로도 숨기지만, 캐시된 예전 CSS 로도 겹치지 않도록
     요소 자체를 display:none 으로 내렸다가 닫을 때 원래대로 되돌린다. */
  function floatingButtons() {
    const out = [];
    [$('hseAgentFab'), $('scrollTopBtn'), $('hbBackBar')].forEach((el) => { if (el) out.push(el); });
    const more = document.querySelectorAll('.hb-totop, .hb-ai-fab, #hbScrollTop, .hb-floatback');
    for (let i = 0; i < more.length; i++) if (out.indexOf(more[i]) < 0) out.push(more[i]);
    return out;
  }
  function setFloatingHidden(hide) {
    floatingButtons().forEach((el) => {
      if (hide) {
        if (!el.hasAttribute('data-hai-hidden')) {
          el.setAttribute('data-hai-hidden', '1');
          el.style.display = 'none';
        }
      } else if (el.hasAttribute('data-hai-hidden')) {
        el.removeAttribute('data-hai-hidden');
        el.style.display = '';
      }
    });
  }

  function open() {
    ensure();
    lastFocus = document.activeElement;
    const p = $('hseAgentPanel');
    if (!p) return;
    /* 다른 코드가 hidden 속성·인라인 display 를 건드렸어도 반드시 보이게 되돌린다 */
    p.hidden = false;
    p.style.display = '';
    p.classList.remove('hidden');
    p.removeAttribute('aria-hidden');
    document.body.classList.add('hb-ai-open');
    setFloatingHidden(true);
    /* 저장해 둔 PC 창 크기(없으면 기본 크기) — 휴대폰·태블릿에서는 인라인 크기를 만들지 않는다 */
    syncSize();
    syncViewport();
    const fab = $('hseAgentFab');
    if (fab) fab.setAttribute('aria-expanded', 'true');
    if (!greeted) {
      greeted = true;
      pushAssistantHtml(greetingHtml());
    }
    setTimeout(() => {
      const firstFocus = window.innerWidth > 640 ? $('hseAgentInput') : $('hseAgentClose');
      if (firstFocus) firstFocus.focus();
    }, 120);
  }

  function close() {
    const p = $('hseAgentPanel');
    if (!p) return;
    /* iOS: 입력창에 초점이 남은 채 닫으면 자동 확대 배율이 남을 수 있어 먼저 초점을 뺀다 */
    const act = document.activeElement;
    if (act && p.contains(act) && act.blur) { try { act.blur(); } catch (e) {} }
    p.classList.add('hidden');
    document.body.classList.remove('hb-ai-open');
    setFloatingHidden(false);
    syncViewport();
    const fab = $('hseAgentFab');
    if (fab) fab.setAttribute('aria-expanded', 'false');
    const back = (lastFocus && document.body.contains(lastFocus)) ? lastFocus : fab;
    if (back && back.focus) { try { back.focus(); } catch (e) {} }
  }

  /* ---------- PC 창 크기 조절 (2026-12-14 사용자 요청 "pc화면에서 ai창 사용자가 조절가능하도록") ----------
     · 패널이 오른쪽 아래에 붙어 있어 왼쪽 가장자리(w)·위 가장자리(n)·왼쪽 위 모서리(nw)를
       끌면 너비·높이가 바뀐다. 좁은 화면(<768px)은 지금의 전체 폭 시트 그대로.
     · 정한 크기는 localStorage 한 곳에 저장해 4개 화면(index·edu·risk·jsa)과 새로고침 뒤에도 유지한다.
     · 창 크기가 바뀌어도 화면 밖으로 나가지 않게 다시 맞추고, 모바일 폭으로 좁아지면
       인라인 width/height 를 지워 가로 넘침을 만들지 않는다. */
  const SIZE_KEY = 'hse.aiPanel.size';
  const SIZE_MIN = { w: 340, h: 420 };          /* 이보다 작으면 헤더·입력창이 찌그러진다 */
  const SIZE_EDGE = { right: 24, bottom: 24, top: 20 };  /* CSS: right 24px · bottom 24px(데스크톱 도킹) */
  let rsBound = false;

  /* 크기 조절·넓게 버튼·저장 크기는 데스크톱(≥1025px) 전용으로 한다.
     휴대폰(≤640px)은 화면을 거의 다 채우는 풀시트, 태블릿(641~1024px)은 CSS 가 화면에 비례해 자동으로 잡는다. */
  function desktop() { return window.innerWidth >= 1025; }

  function sizeLimits() {
    return {
      maxW: Math.max(SIZE_MIN.w, window.innerWidth - SIZE_EDGE.right - SIZE_EDGE.top),
      maxH: Math.max(SIZE_MIN.h, window.innerHeight - SIZE_EDGE.bottom - SIZE_EDGE.top)
    };
  }

  function clampSize(w, h) {
    const lim = sizeLimits();
    const ww = isFinite(w) ? w : SIZE_MIN.w;
    const hh = isFinite(h) ? h : SIZE_MIN.h;
    return {
      w: Math.round(Math.min(Math.max(ww, Math.min(SIZE_MIN.w, lim.maxW)), lim.maxW)),
      h: Math.round(Math.min(Math.max(hh, Math.min(SIZE_MIN.h, lim.maxH)), lim.maxH))
    };
  }

  function readSavedSize() {
    try {
      const raw = localStorage.getItem(SIZE_KEY);
      if (!raw) return null;
      const o = JSON.parse(raw);
      const w = Number(o && o.w);
      const h = Number(o && o.h);
      if (!isFinite(w) || !isFinite(h) || w <= 0 || h <= 0) return null;
      return { w: w, h: h };
    } catch (e) { return null; }
  }

  function writeSavedSize(size) {
    try {
      if (!size) localStorage.removeItem(SIZE_KEY);
      else localStorage.setItem(SIZE_KEY, JSON.stringify({ w: Math.round(size.w), h: Math.round(size.h) }));
    } catch (e) { /* 저장이 막혀도 이번 화면에서는 그대로 쓴다 */ }
  }

  /* px = {w,h} → 인라인 크기 적용 / null → 기본 크기(CSS)로 */
  function paintSize(px) {
    const p = $('hseAgentPanel');
    if (!p) return;
    if (!px) {
      p.style.width = '';
      p.style.height = '';
      p.style.maxHeight = '';
      p.classList.remove('is-sized');
      return;
    }
    const c = clampSize(px.w, px.h);
    p.style.width = c.w + 'px';
    p.style.height = c.h + 'px';
    p.style.maxHeight = 'none';
    p.classList.add('is-sized');
  }

  /* 「넓게」가 목표로 하는 크기 — 가로 720px(좁은 PC 화면이면 화면 끝까지), 세로는 화면 끝까지 */
  function wideSize() {
    const lim = sizeLimits();
    return { w: Math.min(720, lim.maxW), h: lim.maxH };
  }

  function isWideNow() {
    const p = $('hseAgentPanel');
    if (!p || !p.classList.contains('is-sized')) return false;
    const wd = wideSize();
    const r = p.getBoundingClientRect();
    return r.width >= wd.w - 4 && r.height >= wd.h - 6;
  }

  function paintSizeBtn() {
    const b = $('hseAgentSize');
    const p = $('hseAgentPanel');
    if (!b) return;
    /* 넓은 패널에서만 글자('넓게/기본')를 붙인다 — 기본 440px 폭에서는 헤더가 복잡해진다 */
    if (p) {
      const r = p.getBoundingClientRect();
      p.classList.toggle('is-roomy', r.width >= 560);
      /* 아주 낮은 패널(최소 높이 근처)에서는 부제·BYOK 안내가 입력창 자리를 밀어내지 않게 */
      p.classList.toggle('is-short', r.height > 0 && r.height < 540);
    }
    const wide = isWideNow();
    const label = b.querySelector('.hb-ai-size-t');
    if (label) label.textContent = wide ? '기본' : '넓게';
    b.setAttribute('aria-label', wide ? 'AI 창을 기본 크기로' : 'AI 창을 넓게');
    b.setAttribute('aria-pressed', wide ? 'true' : 'false');
    b.title = wide ? '기본 크기로' : '넓게 보기 (헤더를 더블클릭해도 기본 크기)';
  }

  /* 열 때·창 크기가 바뀔 때: 저장한 크기를 화면 안에 맞춰 다시 적용 */
  function syncSize() {
    const p = $('hseAgentPanel');
    if (!p) return;
    if (!desktop()) { paintSize(null); return; }   /* 휴대폰·태블릿: CSS 자동 크기 — 인라인 크기를 남기지 않는다 */
    paintSize(readSavedSize());
    paintSizeBtn();
  }

  /* ---------- 휴대폰 세로(≤640px) 보이는 영역 추적 (2026-12-16) ----------
     패널을 화면 거의 가득 차게 키우면서, 키보드가 올라올 때 100dvh 는 그대로라 입력창이 키보드 뒤로 숨는다.
     visualViewport 의 실제 보이는 높이·위치를 CSS 변수(--hb-ai-vv-h / --hb-ai-vv-top)로 넘겨
     패널이 언제나 보이는 영역 안에 들어오게 한다. 키보드가 올라온 상태(html.hb-ai-kbd)에서는
     부제·현재 화면·안내 문구·BYOK 배너를 접어 대화 영역을 지킨다(CSS). */
  let vvBound = false;
  function phonePortrait() {
    return !!(window.matchMedia && window.matchMedia('(max-width: 640px)').matches);
  }
  function syncViewport() {
    const root = document.documentElement;
    const p = $('hseAgentPanel');
    if (!p || p.classList.contains('hidden') || !phonePortrait()) {
      root.style.removeProperty('--hb-ai-vv-h');
      root.style.removeProperty('--hb-ai-vv-top');
      root.classList.remove('hb-ai-kbd');
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    root.style.setProperty('--hb-ai-vv-h', Math.round(vv.height) + 'px');
    root.style.setProperty('--hb-ai-vv-top', Math.round(vv.offsetTop) + 'px');
    /* 핀치 확대(scale>1)는 키보드가 아니다 — 높이가 줄어도 키보드로 보지 않는다 */
    const zoomed = vv.scale && vv.scale > 1.01;
    const kbd = !zoomed && window.innerHeight - vv.height > 140;
    root.classList.toggle('hb-ai-kbd', kbd);
  }
  function bindViewport() {
    if (vvBound) return;
    vvBound = true;
    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener('resize', syncViewport);
      vv.addEventListener('scroll', syncViewport);
    }
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', function () { setTimeout(syncViewport, 220); });
    /* 일부 iOS 는 키보드가 다 올라온 뒤에 visualViewport 를 갱신한다 — 초점이 패널 안팎으로 옮겨가면 한 번 더 맞춘다 */
    document.addEventListener('focusin', function (e) {
      if (e.target && e.target.closest && e.target.closest('#hseAgentPanel')) setTimeout(syncViewport, 280);
    });
    document.addEventListener('focusout', function (e) {
      if (e.target && e.target.closest && e.target.closest('#hseAgentPanel')) setTimeout(syncViewport, 280);
    });
  }

  /* 헤더의 「넓게 / 기본」 버튼 — 한 번에 크게, 한 번 더 누르면 기본 크기 */
  function toggleSize() {
    if (!desktop()) return;
    const p = $('hseAgentPanel');
    if (!p) return;
    if (isWideNow()) {
      paintSize(null);            /* 기본 크기(CSS)로 — 저장값도 지운다 */
      writeSavedSize(null);
    } else {
      const wd = wideSize();
      paintSize(wd);
      const r = p.getBoundingClientRect();
      writeSavedSize({ w: r.width, h: r.height });
    }
    paintSizeBtn();
    syncFloatBack();
  }

  function syncFloatBack() {
    if (window.HBShell && HBShell.floatBack && typeof HBShell.floatBack.sync === 'function') {
      try { HBShell.floatBack.sync(); } catch (e) {}
    }
  }

  /* 드래그 리사이즈 — 포인터 이벤트(마우스·펜·터치) 한 가지 길로 처리 */
  function bindResize() {
    if (rsBound) return;
    const p = $('hseAgentPanel');
    if (!p) return;
    rsBound = true;

    ['w', 'n', 'nw'].forEach(function (dir) {
      const grip = p.querySelector('.hb-ai-rs-' + dir);
      if (!grip) return;
      grip.addEventListener('pointerdown', function (e) {
        if (!desktop()) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const box = p.getBoundingClientRect();
        const start = { x: e.clientX, y: e.clientY, w: box.width, h: box.height };
        const cur = { w: box.width, h: box.height };
        p.classList.add('is-resizing');
        document.documentElement.style.cursor = dir === 'w' ? 'w-resize' : (dir === 'n' ? 'n-resize' : 'nw-resize');
        try { grip.setPointerCapture(e.pointerId); } catch (err) {}

        function onMove(ev) {
          const dx = ev.clientX - start.x;
          const dy = ev.clientY - start.y;
          /* 왼쪽·위로 끌면 커진다(패널이 오른쪽 아래에 붙어 있으므로) */
          cur.w = dir.indexOf('w') > -1 ? start.w - dx : start.w;
          cur.h = dir.indexOf('n') > -1 ? start.h - dy : start.h;
          paintSize(cur);   /* 끄는 동안은 저장하지 않는다 */
        }
        function onUp() {
          grip.removeEventListener('pointermove', onMove);
          grip.removeEventListener('pointerup', onUp);
          grip.removeEventListener('pointercancel', onUp);
          p.classList.remove('is-resizing');
          document.documentElement.style.cursor = '';
          const r = p.getBoundingClientRect();
          writeSavedSize({ w: r.width, h: r.height });
          paintSizeBtn();
          syncFloatBack();
        }
        grip.addEventListener('pointermove', onMove);
        grip.addEventListener('pointerup', onUp);
        grip.addEventListener('pointercancel', onUp);
      });
    });

    /* 헤더를 더블클릭하면 기본 크기로 (버튼을 찾기 쉽지 않을 때의 지름길) */
    const head = p.querySelector('.hb-ai-head');
    if (head) {
      head.addEventListener('dblclick', function (e) {
        if (!desktop()) return;
        if (e.target && e.target.closest && e.target.closest('button')) return;
        paintSize(null);
        writeSavedSize(null);
        paintSizeBtn();
        syncFloatBack();
      });
    }

    /* 창 크기 변경·회전: 화면 밖으로 넘치지 않게 보정하고, 모바일 폭이면 인라인 크기 제거 */
    let t = 0;
    function reflow(delay) {
      clearTimeout(t);
      t = setTimeout(syncSize, delay);
    }
    window.addEventListener('resize', function () { reflow(120); });
    window.addEventListener('orientationchange', function () { reflow(220); });
  }

  function greetingHtml() {
    return `<div class="bg-white border border-slate-200 rounded-2xl rounded-tl-sm p-3 shadow-sm">
      <p class="text-[12.5px] text-slate-700 leading-relaxed">${esc(greeting)}</p>
      <p class="mt-1.5 text-[10.5px] text-slate-400">아래 빠른 질문을 눌러 보거나 직접 입력해 보세요.</p>
    </div>`;
  }

  function pushUser(text) {
    const t = $('hseAgentThread');
    if (!t) return;
    const el = document.createElement('div');
    el.className = 'flex justify-end';
    el.innerHTML = `<div class="max-w-[86%] bg-navy-900 text-white rounded-2xl rounded-tr-sm px-3 py-2 text-[12.5px] leading-relaxed whitespace-pre-line">${esc(text)}</div>`;
    t.appendChild(el);
    t.scrollTop = t.scrollHeight;
  }
  function pushAssistantHtml(html) {
    const t = $('hseAgentThread');
    if (!t) return null;
    const el = document.createElement('div');
    el.className = 'flex justify-start';
    el.innerHTML = `<div class="max-w-[94%] w-full">${html}</div>`;
    t.appendChild(el);
    t.scrollTop = t.scrollHeight;
    return el;
  }
  function loadingHtml(msg) {
    return `<div id="hseAgentLoading" class="bg-white border border-slate-200 rounded-2xl rounded-tl-sm p-3 shadow-sm">
      <p class="text-[11.5px] text-slate-500 flex items-center gap-2">
        <span class="inline-flex gap-0.5"><span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-bounce" style="animation-delay:0ms"></span><span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-bounce" style="animation-delay:120ms"></span><span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-bounce" style="animation-delay:240ms"></span></span>
        <span id="hseAgentLoadingText">${esc(msg || '법령·KOSHA GUIDE·사고사례를 조회하고 있습니다…')}</span>
      </p>
    </div>`;
  }
  /* 로딩 문구를 부드럽게 바꿔 끼움 (재시도 안내 등) — 여러 개가 남았으면 마지막 것을 고친다 */
  function setLoadingText(msg) {
    const list = document.querySelectorAll('#hseAgentLoadingText');
    const t = list.length ? list[list.length - 1] : null;
    if (t) t.textContent = msg;
  }

  function section(title, badge, inner, openDefault) {
    return `<details ${openDefault ? 'open' : ''} class="mt-2 rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
      <summary class="px-2.5 py-2 text-[11.5px] font-bold text-navy-900 flex items-center justify-between gap-2 cursor-pointer">
        <span>${title}</span><span class="text-[10px] font-semibold text-slate-500 shrink-0">${badge || ''}</span>
      </summary>
      <div class="px-2.5 pb-2.5">${inner}</div>
    </details>`;
  }

  /* --- Gemini 마크다운(소제목·표·불릿)을 모바일에서 읽기 좋게 렌더링 --- */
  /* LaTeX 수식("$배수 합계(\\Sigma) = \\frac{Q_1}{D_1}$")이 그대로 보이던 문제 — 서버에서도 지우지만
     화면에서도 한 번 더 일반 문자로 바꾼다. */
  function cleanMathText(src) {
    let s = String(src == null ? '' : src);
    if (!/[\\$]/.test(s)) return s;
    const mathDoc = /\\[A-Za-z]|\$\$/.test(s);
    s = s.replace(/\\\\\s*\n/g, '\n');
    s = s.replace(/\$\$([\s\S]*?)\$\$/g, ' $1 ');
    s = s.replace(/\\\[([\s\S]*?)\\\]/g, ' $1 ');
    s = s.replace(/\\\(([\s\S]*?)\\\)/g, ' $1 ');
    s = s.replace(/\$([^$\n]{1,160}?)\$/g, function (m, inner) {
      const mathy = mathDoc || /[\\^_{}=+]/.test(inner) || /^[A-Za-z][A-Za-z0-9_^]*$/.test(inner.trim());
      return mathy ? ' ' + inner + ' ' : m;   /* '$5 … $10' 같은 가격 표기는 건드리지 않는다 */
    });
    for (let i = 0; i < 3; i++) s = s.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)');
    s = s.replace(/\\[dt]?frac\s*([^\s{]+)\s*([^\s}]+)/g, '$1/$2');
    const greek = { Sigma: 'Σ', sigma: 'σ', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', pi: 'π', times: '×', cdot: '·', div: '÷', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', sum: 'Σ', infty: '∞', pm: '±', to: '→', rightarrow: '→', dots: '…', ldots: '…', cdots: '…' };
    s = s.replace(/\\([A-Za-z]+)/g, function (m, name) { return greek[name] !== undefined ? greek[name] : ''; });
    s = s.replace(/[_^]\{([^{}]*)\}/g, '$1').replace(/[_^]([A-Za-z0-9])/g, '$1');
    s = s.replace(/[{}]/g, '');
    s = s.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+\n/g, '\n');
    return s;
  }

  function mdInline(s) {
    return esc(s)
      /* Gemini가 표 셀에 줄바꿈 태그를 그대로 넣는 경우가 있어 표에서 깨지지 않게 살린다 */
      .replace(/&lt;br\s*\/?&gt;/gi, '<br>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong class="font-bold text-navy-900">$1</strong>')
      .replace(/`([^`]+)`/g, '<code class="px-1 py-0.5 rounded bg-slate-100 text-[10.5px]">$1</code>');
  }
  function mdToHtml(md) {
    const lines = String(md || '').replace(/\r/g, '').split('\n');
    let html = '';
    let list = null;
    let table = null;
    const closeList = () => { if (list) { html += '</' + list + '>'; list = null; } };
    const closeTable = () => {
      if (!table) return;
      const head = table.head.length ? `<thead><tr>${table.head.map((h) => `<th class="text-left font-bold bg-slate-100 border border-slate-200 px-1.5 py-1 align-top">${mdInline(h)}</th>`).join('')}</tr></thead>` : '';
      const body = table.rows.length ? `<tbody>${table.rows.map((r) => `<tr>${r.map((c) => `<td class="border border-slate-200 px-1.5 py-1.5 align-top break-keep text-slate-700">${mdInline(c)}</td>`).join('')}</tr>`).join('')}</tbody>` : '';
      html += `<div class="mt-2 -mx-0.5 overflow-x-auto"><table class="w-full text-[11px] leading-snug border-collapse">${head}${body}</table></div>`;
      table = null;
    };
    const flush = () => { closeList(); closeTable(); };
    const isSep = (cells) => cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c.trim()));

    lines.forEach((raw) => {
      const line = raw.replace(/\s+$/, '');
      const t = line.trim();
      if (!t) { flush(); return; }

      /* 표 — | a | b | */
      if (/^\|.*\|$/.test(t)) {
        closeList();
        const cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        if (!table) table = { head: [], rows: [] };
        if (isSep(cells)) return;
        if (!table.head.length) { table.head = cells; return; }
        table.rows.push(cells);
        return;
      }
      closeTable();

      /* 소제목 */
      const h = t.match(/^(#{1,4})\s+(.*)$/);
      if (h) {
        closeList();
        const lvl = h[1].length;
        const cls = lvl <= 2 ? 'mt-3 mb-1 text-[13px] font-bold text-navy-900' : 'mt-2.5 mb-1 text-[12px] font-bold text-navy-900';
        html += `<p class="${cls}">${mdInline(h[2])}</p>`;
        return;
      }

      /* 불릿 */
      const b = t.match(/^[-*•]\s+(.*)$/);
      if (b) {
        if (list !== 'ul') { closeList(); html += '<ul class="mt-1 space-y-1">'; list = 'ul'; }
        html += `<li class="flex gap-1.5"><span class="text-orange-500 shrink-0 mt-px">•</span><span class="text-slate-700 break-keep">${mdInline(b[1])}</span></li>`;
        return;
      }
      /* 번호 목록 */
      const o = t.match(/^(\d+)[.)]\s+(.*)$/);
      if (o) {
        if (list !== 'ol') { closeList(); html += '<ol class="mt-1 space-y-1 list-none">'; list = 'ol'; }
        html += `<li class="flex gap-1.5"><span class="text-orange-600 font-bold shrink-0">${esc(o[1])}.</span><span class="text-slate-700 break-keep">${mdInline(o[2])}</span></li>`;
        return;
      }
      closeList();
      html += `<p class="mt-1.5 text-slate-700 break-keep leading-relaxed">${mdInline(t)}</p>`;
    });
    flush();
    return html;
  }

  function answerHtml(d) {
    const a = d.answer || {};
    const legal = d.legal || [];
    const kosha = d.kosha || [];
    const chem = d.chem || [];
    const acc = d.accidents || [];
    const links = d.links || [];
    const tabs = d.tabs || [];
    const intents = (d.intent || []).map((i) => ({ law: '법규', chem: '화학물질', accident: '사고사례', kosha: 'KOSHA' }[i] || i));

    let html = `<div class="bg-white border border-slate-200 rounded-2xl rounded-tl-sm p-3 shadow-sm text-[12px] leading-relaxed">`;
    if (intents.length) {
      html += `<div class="flex flex-wrap gap-1 mb-1.5">${intents.map((i) => `<span class="px-1.5 py-0.5 rounded bg-navy-900 text-amber-300 text-[9.5px] font-bold">${esc(i)}</span>`).join('')}</div>`;
    }
    if (!a.markdown) {
      html += `<p class="font-bold text-navy-900 text-[13px] leading-snug">${esc(a.headline || '')}</p>`;
    }
    if (a.markdown) {
      /* Gemini가 정리한 답변 — 소제목·표·불릿 (LaTeX 원문은 먼저 일반 문자로 바꿈) */
      html += `<div class="mt-1">${mdToHtml(cleanMathText(a.markdown))}</div>`;
    } else if ((a.bullets || []).length) {
      html += `<ul class="mt-2 space-y-1.5">${a.bullets.map((b) => `<li class="flex gap-1.5"><span class="text-orange-500 shrink-0 mt-px">•</span><span class="text-slate-700 break-keep">${esc(b)}</span></li>`).join('')}</ul>`;
    }

    if (legal.length) {
      /* '참고'(정의·목록·시설 일반 규정)는 '근거 법령(의무)'와 섞지 않고 별도 접힌 섹션으로 내린다 */
      const legalRow = (l) => `
        <div class="py-1.5 border-b border-slate-200/70 last:border-0">
          <a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" class="font-bold text-navy-800 hover:text-orange-600 underline underline-offset-2 break-all">${esc(l.law)} ${esc(l.article)}</a>
          <span class="text-slate-700"> ${esc(l.title || '')}</span>
          ${l.point ? `<p class="mt-0.5 text-[11.5px] text-slate-600 break-keep">${esc(l.point)}</p>` : ''}
          ${(l.figures || []).length ? `<div class="mt-1 flex flex-wrap gap-1">${l.figures.slice(0, 4).map((f) => `<span class="px-1.5 py-0.5 rounded bg-orange-50 border border-orange-100 text-orange-800 text-[10px] font-semibold">${esc(f)}</span>`).join('')}</div>` : ''}
          ${l.period ? `<p class="mt-0.5 text-[10.5px] text-slate-400">주기: ${esc(l.period)}</p>` : ''}
        </div>`;
      const dutyLegal = legal.filter((l) => l.basis !== '참고');
      const refLegal = legal.filter((l) => l.basis === '참고');
      /* 의무 조문이 있는 경우에만 '근거 법령(의무)' 섹션을 띄운다 */
      if (dutyLegal.length) {
        html += section('⚖️ 근거 법령 (의무)', dutyLegal.length + '건', dutyLegal.map(legalRow).join(''), true);
      }
      if (refLegal.length) {
        html += section('📖 참고 법령 (일반·정의 조항)', refLegal.length + '건', refLegal.map(legalRow).join(''), false);
      }
    }

    if (kosha.length) {
      html += section('📘 KOSHA GUIDE (권고)', kosha.length + '건', kosha.map((g) => `
        <div class="py-1.5 border-b border-slate-200/70 last:border-0">
          <a href="${esc(g.url || 'https://portal.kosha.or.kr/archive/resources/tech-support/search/all')}" target="_blank" rel="noopener noreferrer" class="font-bold text-navy-800 hover:text-orange-600 underline underline-offset-2 break-keep">${esc(g.code ? g.code + ' ' : '')}${esc(g.name)}</a>
          <span class="ml-1 px-1 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9.5px] font-bold">권고</span>
          ${g.excerpt ? `<p class="mt-0.5 text-[11.5px] text-slate-600 break-keep">${esc(g.excerpt)}</p>` : ''}
        </div>`).join(''), false);
    }

    if (chem.length) {
      const chemOpen = !legal.length && !kosha.length;
      html += section('🧪 화학물질 정보', chem.length + '건', chem.map((c) => {
        const idLine = [
          c.formula ? '분자식 ' + c.formula : '',
          c.molecularWeight ? '분자량 ' + c.molecularWeight : '',
          c.iupac ? 'IUPAC ' + c.iupac : ''
        ].filter(Boolean).join(' · ');
        const ghsLine = c.ghs && ((c.ghs.h || []).length || c.ghs.signal)
          ? [c.ghs.signal].concat((c.ghs.h || []).slice(0, 6)).filter(Boolean).join(' · ') : '';
        return `
        <div class="py-1.5 border-b border-slate-200/70 last:border-0">
          <p class="font-bold text-navy-800">${esc(c.name)}${c.abbr ? ' <span class="text-[11px] font-semibold text-slate-500">(' + esc(c.abbr) + ')</span>' : ''}${c.cas ? ' <span class="font-mono text-[10.5px] text-slate-500">CAS ' + esc(c.cas) + '</span>' : ''}${c.source === 'pubchem' ? ' <span class="ml-1 px-1 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[9.5px] font-bold">PubChem</span>' : ''}</p>
          ${c.en && c.en !== c.name ? `<p class="text-[11.5px] text-slate-600">${esc(c.en)}</p>` : ''}
          ${idLine ? `<p class="text-[11.5px] text-slate-600">${esc(idLine)}</p>` : ''}
          ${(c.twa || c.stel) ? `<p class="text-[11.5px] text-slate-600">노출기준 ${esc([c.twa ? 'TWA ' + c.twa : '', c.stel ? (/^C(\s|$)/.test(String(c.stel)) ? '천장값(C) ' + String(c.stel).replace(/^C\s*/, '') : 'STEL ' + c.stel) : ''].filter(Boolean).join(' · '))}</p>` : ''}
          ${c.source === 'pubchem'
            ? '<p class="text-[11.5px] text-slate-600">국내 규제 지정 여부: <span class="font-semibold">확인 필요</span> · KReACH·KOSHA MSDS</p>'
            : `<p class="text-[11.5px] text-slate-600">${c.hwaryung && c.hwaryung.accident ? '화관법 사고대비물질' : c.hwaryung && c.hwaryung.toxic ? '화관법 인체등유해성물질(구 유독물질)' : c.hwaryung && c.hwaryung.toxicConf === 'h' ? '화관법 인체등유해성물질 비대상' : '화관법 지정 여부 확인 필요'}${c.hwaryung && c.hwaryung.regNo ? ' (' + esc(c.hwaryung.regNo) + ')' : ''}${c.hwaryung && c.hwaryung.limit ? ' · 함량기준 ' + esc(c.hwaryung.limit) : ''}${c.sanan && c.sanan.special ? ' · 산안법 특별관리물질' : ''}</p>`}
          ${c.dangerous && c.dangerous.qty ? `<p class="text-[11.5px] text-slate-600">위험물: ${esc(c.dangerous.cls)} · 지정수량 ${esc(c.dangerous.qty)}</p>` : ''}
          ${ghsLine ? `<p class="text-[11.5px] text-slate-600">GHS: ${esc(ghsLine)}</p>` : ''}
        </div>`;
      }).join(''), chemOpen);
    }

    if (acc.length) {
      html += section('🚨 관련 사고사례', acc.length + '건', acc.map((x) => `
        <div class="py-1.5 border-b border-slate-200/70 last:border-0">
          <p class="text-[11px] text-slate-400 font-mono">${esc(x.date)} · ${esc(x.industry)} · ${esc(x.type)}</p>
          <p class="font-semibold text-slate-800 leading-snug">${esc(x.title)}</p>
          <p class="text-[11px] text-slate-600">${esc(x.casualties)} ${x.isMajor ? '<span class="ml-1 px-1 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[9.5px] font-bold">주요</span>' : ''}</p>
          ${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" class="text-[10.5px] font-semibold text-navy-800 hover:text-orange-600 underline underline-offset-2 break-all">원문 · ${esc(x.sourceName || '출처')}</a>` : ''}
        </div>`).join(''), true);
    }

    if (links.length) {
      html += section('🔗 원문 링크', links.length + '건', links.map((l) => `
        <a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" class="block py-1 text-[11.5px] font-semibold text-navy-800 hover:text-orange-600 underline underline-offset-2 break-all">${esc(l.label)}</a>`).join(''), false);
    }

    if (tabs.length) {
      html += `<div class="mt-2.5 flex flex-wrap gap-1.5">${tabs.map((t) => `<button type="button" onclick="HAI.jump('${esc(t.tab)}',${JSON.stringify(t.q || '').replace(/"/g, '&quot;')})" class="px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-[10.5px] font-bold transition">${esc(t.label)} →</button>`).join('')}</div>`;
    }

    const notes = (d.notes || []).slice(0, 2);
    if (d.userKeyWarning) {
      html += `<p class="mt-2 text-[10.5px] text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-2 py-1.5 leading-relaxed">⚠️ ${esc(d.userKeyWarning)}</p>`;
    }
    if (notes.length) html += `<p class="mt-2 text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 leading-relaxed">${esc(notes.join(' '))}</p>`;
    if (a.disclaimer) html += `<p class="mt-2 text-[10px] text-slate-400 leading-relaxed">${esc(a.disclaimer)}</p>`;
    const llm = d.llm || {};
    /* 실제로 답한 AI 표시 — 0순위 내 AI 키(🔑) → Gemini → Groq → OpenRouter */
    const AI_LABELS = { gemini: '🤖 Gemini', openai: '🤖 OpenAI', groq: '⚡ Groq', openrouter: '🔀 OpenRouter' };
    const providerRaw = String(llm.provider || d.engine || '').toLowerCase();
    const isUserKey = providerRaw.indexOf('user:') === 0 || !!d.usedUserKey;
    const providerKey = providerRaw.replace(/^user:/, '');
    const engine = isUserKey && AI_LABELS[providerKey]
      ? '🔑 내 ' + AI_LABELS[providerKey].replace(/^[^ ]+ /, '') + ' 키' + (llm.model ? ' ' + llm.model : '') + ' · 내 키로 처리'
      : (AI_LABELS[providerRaw]
        ? AI_LABELS[providerRaw] + (llm.model ? ' ' + llm.model : '') + ' · 실시간 법령·DB 근거 반영'
        : '내장 엔진' + (llm.fallback ? ' · 무료 AI 한도·장애 시 자동 전환' : ''));
    html += `<p class="mt-1 text-[9.5px] text-slate-300">${esc(engine)}${d.liveLaw ? ' · 실시간 법령 조회 반영' : ''}</p>`;
    html += '</div>';
    return html;
  }

  /* --- 네트워크 오류 판별 · 1회 재시도 --- */
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  function isRetryableNetErr(e) {
    if (!e) return false;
    if (e.name === 'AbortError' || e.name === 'TypeError') return true;
    const m = String(e.message || e).toLowerCase();
    return /load failed|failed to fetch|networkerror|network error|fetch failed|internet connection|network connection|timed? ?out|offline/.test(m);
  }

  /* Issue #34 FIX03 — BYOK 전환·인증 실패 상태에서 사이트 기본 AI 로 묵시 fallback 금지(명시 차단) */
  function hseAgentByokBlocked() {
    const B = window.HSEBYOK;
    if (!B || typeof B.analysisAllowed !== 'function' || typeof B.state !== 'function' || typeof B.payload !== 'function') return true;
    try {
      if (typeof B.analysisAllowed === 'function' && B.analysisAllowed() !== true) return true;
      if (typeof B.state === 'function') { const st = B.state(); if (st && st.blocked === true) return true; }
      if (typeof B.blocked === 'function') { const b = B.blocked(); if (b && b.blocked === true) return true; }
      return false;
    } catch (e) { return true; }   /* 상태 확인 예외 — fail-closed */
  }
  /* 요청 1회 — 실패하면 e.retryable 로 재시도 가능 여부를 표시 */
  async function postOnce(question, history, signal) {
    if (hseAgentByokBlocked()) {
      const blockedErr = new Error('로그인 정보를 확인하는 중입니다. 계정 확인이 끝나면 다시 물어봐 주세요.');
      blockedErr.blocked = true; blockedErr.retryable = false;
      throw blockedErr;
    }
    let res;
    /* 저장된 내 AI 키가 있을 때만 함께 보낸다(없으면 서버 기본 AI) */
    let keyBody = {};
    try { keyBody = (window.HSEBYOK && HSEBYOK.payload) ? HSEBYOK.payload() : {}; } catch (e) { keyBody = {}; }
    try {
      res = await fetch(ENDPOINT, {
        method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        /* history = 앞선 대화 턴 — 서버가 지시어(그것·이거)를 이 주제로 풀어 답한다 */
        body: JSON.stringify(Object.assign({ question, history: history || [] }, keyBody)),
        signal: signal
      });
    } catch (e) {
      /* 새 질문이 들어와서 접은 요청 / 시간 초과로 끊은 요청 — 오류 박스를 만들지 않는다 */
      if (e && (e.name === 'AbortError' || String(e.name) === 'TimeoutError')) {
        const stop = new Error('요청을 멈췄습니다');
        stop.aborted = true;
        stop.retryable = false;
        throw stop;
      }
      const detail = (e && e.message) ? ' (' + e.message + ')' : '';
      const err = new Error('네트워크 연결이 끊겼습니다' + detail);
      err.network = true;
      err.retryable = isRetryableNetErr(e);
      throw err;
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok === false) {
      const err = new Error((data && (data.message || data.error)) || ('HTTP ' + res.status));
      err.status = res.status;
      err.retryable = !data ? true : RETRYABLE_STATUS.indexOf(res.status) > -1;
      /* SEC-06 — 개인정보 전송 차단(422)은 같은 질문을 다시 보내도 계속 차단된다(재시도 버튼 숨김) */
      err.privacyCode = (data && (data.code === 'privacy_blocked' || data.error === 'privacy_blocked' || data.error === 'privacy_image_blocked')) ? (data.code || data.error) : '';
      err.privacyCategories = (data && Array.isArray(data.categories)) ? data.categories : [];
      throw err;
    }
    return data;
  }

  /* 진행 중인 요청을 접는다 — 새 질문이 들어오거나 패널을 다시 열었을 때 */
  function cancelInflight() {
    const ctrl = inflightCtrl;
    inflightCtrl = null;
    if (ctrl) { try { ctrl.abort(); } catch (e) {} }
    removeLoading();
  }

  async function ask(q, opts) {
    ensure();
    const question = String(q || '').trim();
    if (!question) return;
    const replay = !!(opts && opts.replay);
    /* 핵심: 이전 요청이 아직 돌고 있어도 패널은 반드시 연다.
       (예전에는 busy 검사가 먼저라 닫았다 다시 누르면 아무 것도 뜨지 않았다.) */
    if ($('hseAgentPanel').classList.contains('hidden')) open();
    /* 이전 질문은 접고 마지막 질문 하나만 답한다 */
    if (busy) cancelInflight();
    const mySeq = ++reqSeq;
    if (!replay) pushUser(question);
    const input = $('hseAgentInput');
    if (input) input.value = '';
    busy = true;
    const send = $('hseAgentSend');
    if (send) send.disabled = true;
    pushAssistantHtml(loadingHtml());
    /* 오래 걸리는 질문(실시간 법령 조회)에도 화면이 멈춘 것처럼 보이지 않게 단계를 알려 준다.
       실제로 하는 일: 내장 근거 검색 → law.go.kr·KOSHA 실시간 조회 → Gemini 정리. */
    const steps = [
      [2500, '법령·기준 조회 중…'],
      [9000, '법령 원문(law.go.kr)·KOSHA 지침 확인 중…'],
      [18000, '답변 정리 중…'],
      [30000, '답변이 길어지고 있습니다. 조문을 확인하는 중이니 잠시만 기다려 주세요…']
    ];
    const stepTimers = steps.map(([ms, msg]) => setTimeout(() => { if (mySeq === reqSeq) setLoadingText(msg); }, ms));
    const stopSteps = () => { stepTimers.forEach((t) => clearTimeout(t)); };

    let ctrl = null;
    if (typeof AbortController === 'function') { ctrl = new AbortController(); inflightCtrl = ctrl; }
    let timedOut = false;
    /* 서버가 응답하지 않아도 영영 잠기지 않게 스스로 끊는다 */
    const hardStop = setTimeout(() => {
      if (mySeq !== reqSeq) return;
      timedOut = true;
      if (ctrl) { try { ctrl.abort(); } catch (e) {} }
    }, REQUEST_TIMEOUT_MS);
    const done = () => { stopSteps(); clearTimeout(hardStop); };

    /* 이번 질문 앞까지의 대화 — 현재 질문은 <질문>으로 따로 가므로 history 에 넣지 않는다 */
    const hist = historyPayload();
    try {
      let lastErr = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const data = await postOnce(question, hist, ctrl ? ctrl.signal : undefined);
          if (mySeq !== reqSeq) return;          /* 더 새 질문이 들어왔다 — 이 답은 버린다 */
          done();
          removeLoading();
          pushAssistantHtml(answerHtml(data));
          /* 이번 턴을 맥락에 남긴다 — 다음 질문이 "그거""이거"로 이어 물을 수 있게 */
          pushTurn('user', question);
          pushTurn('assistant', answerSummary(data));
          return;
        } catch (e) {
          if (mySeq !== reqSeq) return;          /* 새 질문이 이 요청을 접었다 */
          lastErr = e;
          if (e && e.aborted) break;             /* 시간 초과·사용자 전환 — 재시도하지 않는다 */
          /* 일시적 끊김·502/503/504 → 짧게 기다렸다가 자동 1회 재시도 */
          if (attempt === 1 && e && e.retryable) {
            stopSteps();
            setLoadingText('서버 연결을 다시 시도하고 있어요…');
            await sleep(RETRY_DELAY_MS);
            if (mySeq !== reqSeq) return;
            continue;
          }
          break;
        }
      }
      done();
      removeLoading();
      if (mySeq !== reqSeq) return;
      if (timedOut) {
        pushError(question, new Error('응답이 ' + Math.round(REQUEST_TIMEOUT_MS / 1000) + '초 안에 오지 않아 요청을 멈췄습니다. 잠시 후 다시 시도해 주세요.'));
      } else {
        pushError(question, lastErr);
      }
    } finally {
      done();
      if (mySeq === reqSeq) {          /* 마지막 질문만 잠금을 풀고 입력창을 되살린다 */
        busy = false;
        inflightCtrl = null;
        if (send) send.disabled = false;
        setTimeout(() => { if ($('hseAgentInput') && window.innerWidth > 640) $('hseAgentInput').focus(); }, 50);
      }
    }
  }

  /* 실패 시 마지막 질문을 원클릭으로 다시 보낼 수 있는 에러 박스 */
  function pushError(question, err) {
    const detail = String((err && err.message) || err || '알 수 없는 오류');
    const isPriv = !!(err && err.privacyCode);
    const isBlocked = !!(err && err.blocked);
    const privCats = (err && Array.isArray(err.privacyCategories) && err.privacyCategories.length) ? '<p class="text-[10.5px] text-rose-500 mt-1">감지 유형 코드: ' + esc(err.privacyCategories.join(', ')) + '</p>' : '';
    const hint = isBlocked ? '계정 확인이 끝난 뒤 다시 물어봐 주세요.' : (isPriv ? '질문에서 개인정보로 의심되는 부분(전화번호·이름·사업장명 등)을 지운 뒤 다시 보내 주세요.' : '잠시 후 다시 시도하거나, 법규·조문 검색 탭에서 직접 검색해 보세요.');
    const box = pushAssistantHtml(`<div class="bg-rose-50 border border-rose-200 rounded-2xl rounded-tl-sm p-3">
        <p class="text-[12px] text-rose-700 font-semibold">${isBlocked ? '로그인 정보를 확인하는 중이라 보내지 않았습니다.' : (isPriv ? '개인정보 보호를 위해 전송하지 않았습니다.' : '답변을 만들지 못했습니다.')}</p>
        <p class="text-[11px] text-rose-600 mt-1 leading-relaxed">${esc(detail)}</p>${privCats}
        <p class="text-[11px] text-slate-500 mt-1">${hint}</p>
        ${(isPriv || isBlocked) ? '' : '<button type="button" data-hai-retry class="mt-2 inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11.5px] font-bold transition active:scale-95">🔄 다시 시도</button>'}
      </div>`);
    const btn = box && box.querySelector('[data-hai-retry]');
    if (btn) btn.addEventListener('click', function () {
      if (busy) return;
      ask(question, { replay: true });
    });
  }

  function removeLoading() {
    /* 같은 id 를 쓰는 로딩 상자가 여러 개 남아도(이전 요청이 겹친 경우) 모두 치운다 */
    const list = document.querySelectorAll('#hseAgentLoading');
    for (let i = 0; i < list.length; i++) {
      const box = list[i].parentNode && list[i].parentNode.parentNode;
      if (box && box.parentNode) box.parentNode.removeChild(box);
    }
  }

  /* 모드별 전송 — 묻기: AI 답변 / 통합 검색·법령 찾기: 해당 화면의 검색으로 넘긴다 */
  function sendFromInput(ev) {
    if (ev) ev.preventDefault();
    const i = $('hseAgentInput');
    if (!i) return;
    const v = i.value;
    i.value = '';
    submit(v);
  }

  function goSearch(q) {
    if (window.HU && HU.heroSearch) { HU.heroSearch(q); return; }
    location.href = 'index.html?q=' + encodeURIComponent(q);
  }

  function goLaw(q) {
    if (window.HU && HU.go) {
      HU.go('laws');
      let tries = 0;
      const timer = setInterval(function () {
        tries += 1;
        if (window.HL && HL.chip && document.getElementById('lawSearchInput')) {
          clearInterval(timer);
          try { HL.chip(q); } catch (e) {}
          return;
        }
        if (tries >= 20) { clearInterval(timer); goSearch(q); }
      }, 200);
      return;
    }
    goSearch(q);
  }

  function submit(v) {
    const q = String(v || '').trim();
    if (!q) { const i = $('hseAgentInput'); if (i) i.focus(); return; }
    if (mode === 'search') { close(); goSearch(q); return; }
    if (mode === 'law') { close(); goLaw(q); return; }
    ask(q);
  }

  function jump(tab, q) {
    close();
    if (window.HU && HU.go) { HU.go(tab); }
    else {
      const suffix = (q ? '?q=' + encodeURIComponent(q) : '') + '#' + tab;
      location.href = 'index.html' + suffix;
      return;
    }
    if (!q) return;
    let tries = 0;
    const timer = setInterval(function () {
      tries += 1;
      if (tab === 'laws') {
        if (window.HL && HL.chip && document.getElementById('lawSearchInput')) { clearInterval(timer); try { HL.chip(q); } catch (e) {} return; }
      } else if (tab === 'chem') {
        if (window.HC && HC.search && document.getElementById('chemIdle')) { clearInterval(timer); try { HC.search([q]); } catch (e) {} return; }
      } else if (tab === 'briefing' || tab === 'recent' || tab === 'lessons') {
        const s2 = document.getElementById('searchInput');
        if (s2 && window.HU && HU.onSearch) { clearInterval(timer); s2.value = q; HU.onSearch(q); return; }
      }
      if (tries >= 20) clearInterval(timer);
    }, 200);
  }

  function applySettings(s) {
    ensure();
    const a = (s && s.agent) || {};
    name = a.name || name;
    greeting = a.greeting || greeting;
    const n = $('hseAgentName');
    if (n) n.textContent = name;
    if ($('hseAgentFab')) $('hseAgentFab').setAttribute('aria-label', name + ' 열기');
    if (greeted) {
      const first = $('hseAgentThread') && $('hseAgentThread').firstElementChild;
      if (first && $('hseAgentThread').children.length === 1) {
        first.innerHTML = `<div class="max-w-[94%] w-full">${greetingHtml()}</div>`;
      }
    }
  }

  /* 화면 이동(탭·해시·다른 페이지) 시 맥락 칩을 다시 계산한다 */
  function refreshContext() {
    ctxText = '';
    renderContext();
  }
  window.addEventListener('hashchange', refreshContext);
  document.addEventListener('click', function (e) {
    const t = e.target && e.target.closest ? e.target.closest('[data-hb-tab],.tab-btn') : null;
    if (t) setTimeout(refreshContext, 300);
  }, true);

  document.addEventListener('DOMContentLoaded', function () { ensure(); });
  if (document.readyState !== 'loading') ensure();

  return { toggle, open, close, ask, submit, sendFromInput, jump, setMode, setContext, applySettings, toggleSize };
})();
window.HAI = HAI;
