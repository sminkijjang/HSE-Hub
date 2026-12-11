/* ============================================================
   HSE Insight Hub — 🤖 HSE AI 어시스턴트 (플로팅 대화창)
   · 서버: api/hse-agent.js (실제 데이터 근거 + 구조화 답변)
   · 어디서든 우측 하단 버튼으로 열고 닫기
   ============================================================ */
const HAI = (function () {
  'use strict';

  const ENDPOINT = '/api/hse-agent';
  const RETRY_DELAY_MS = 600;           /* 일시적 네트워크 끊김 시 자동 재시도 대기 */
  const RETRYABLE_STATUS = [502, 503, 504]; /* 게이트웨이·일시 장애만 자동 재시도 */
  const CHIPS = [
    { label: 'PSV 안전검사 주기', q: 'PSV 안전검사 주기랑 관련 KOSHA GUIDE 알려줘' },
    { label: 'BLEVE', q: 'BLEVE(비등액체팽창증기폭발)가 뭐고 방지대책은?' },
    { label: 'HAZOP 공정위험성평가', q: 'HAZOP 위험과 운전분석이 뭐고 관련 KOSHA GUIDE 알려줘' },
    { label: '분진폭발', q: '분진폭발 원인과 방지대책 알려줘' },
    { label: '벤젠 화관법·산안법', q: '벤젠 취급 시 화관법·산안법 기준 정리해줘' },
    { label: '최근 화재·폭발 사고', q: '최근 1년 화재·폭발 사고 주요 사례 알려줘' },
    { label: '지게차 법적 점검', q: '지게차 법적 점검 사항 알려줘' }
  ];

  let name = 'HSE AI 어시스턴트';
  let greeting = '법규·KOSHA GUIDE·화학물질·사고사례를 실제 데이터로 찾아 드립니다. 무엇이 궁금하신가요?';
  let busy = false;
  let greeted = false;

  const $ = (id) => document.getElementById(id);
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function ensure() {
    if ($('hseAgentRoot')) return;
    bindEsc();
    document.body.insertAdjacentHTML('beforeend', `
<div id="hseAgentRoot" class="print-hide">
  <button id="hseAgentFab" onclick="HAI.toggle()" aria-label="HSE AI 어시스턴트 열기" aria-expanded="false"
    class="fixed right-4 bottom-4 sm:right-5 sm:bottom-5 z-[55] inline-flex items-center gap-2 pl-3 pr-3.5 py-3 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white shadow-xl shadow-orange-600/30 active:scale-95 transition">
    <svg viewBox="0 0 24 24" fill="none" class="w-5 h-5" aria-hidden="true"><rect x="4" y="7" width="16" height="12" rx="3.2" stroke="currentColor" stroke-width="1.8"/><path d="M12 7V4M9 12h.01M15 12h.01M9.5 15.5h5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="12" cy="3" r="1.2" fill="currentColor"/></svg>
    <span class="text-[12.5px] font-bold whitespace-nowrap">HSE AI</span>
  </button>

  <section id="hseAgentPanel" class="hidden fixed inset-x-2 bottom-2 sm:inset-auto sm:right-5 sm:bottom-24 sm:w-[400px] lg:w-[430px] z-[56] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col" style="max-height:min(80vh,660px);" aria-label="HSE AI 어시스턴트 대화창">
    <div class="px-3.5 py-3 bg-navy-900 text-white shrink-0">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <p class="text-[13.5px] font-bold flex items-center gap-1.5 flex-wrap">
            <span class="inline-flex w-6 h-6 rounded-lg bg-amber-500/20 text-amber-300 items-center justify-center text-[12px]">🤖</span>
            <span id="hseAgentName">HSE AI 어시스턴트</span>
            <span id="hseByokBadge"></span>
          </p>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <div id="hseByokChip"></div>
          <button type="button" onclick="HAI.close()" aria-label="닫기 (Esc)" title="닫기 (Esc)"
            class="shrink-0 inline-flex items-center gap-1 h-8 px-2.5 rounded-lg font-bold text-[11.5px] transition"
            style="background:rgba(255,255,255,0.18);color:#ffffff;border:1px solid rgba(255,255,255,0.55);box-shadow:0 0 0 1px rgba(0,0,0,0.25) inset;">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/></svg>
            <span style="color:#ffffff;">닫기</span>
          </button>
        </div>
      </div>
      <p class="text-[10.5px] text-slate-400 mt-0.5">법규·KOSHA GUIDE·화학물질·사고사례 실제 데이터 기반</p>
    </div>

    <div id="hseAgentThread" class="flex-1 overflow-y-auto p-3 space-y-3 bg-slate-50" style="min-height:220px;"></div>

    <div id="hseAgentChips" class="px-2.5 pt-2 pb-1 flex gap-1.5 overflow-x-auto shrink-0 bg-white tab-scroll border-t border-slate-100"></div>

    <form onsubmit="HAI.sendFromInput(event)" class="p-2.5 pt-1.5 bg-white flex items-end gap-1.5 shrink-0">
      <input id="hseAgentInput" type="text" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-form-type="other" aria-autocomplete="none" maxlength="300" placeholder="예: PSV 안전검사 주기랑 KOSHA GUIDE 알려줘"
        class="flex-1 text-[12.5px] px-3 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500">
      <button id="hseAgentSend" type="submit" class="shrink-0 px-3 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-[12px] font-bold transition disabled:opacity-50">전송</button>
    </form>
    <p class="text-[10px] text-slate-400 px-3 pb-2 bg-white shrink-0">근거 조문·원문 링크를 함께 보여 드립니다. 법령 해석은 원문 기준으로 최종 확인하세요.</p>
  </section>
</div>`);
    renderChips();
    /* 🔑 내 AI 키 — 어시스턴트에서도 같은 키를 쓴다(js/byok.js) */
    if (window.HSEBYOK) {
      try {
        HSEBYOK.mount($('hseByokBadge'), { variant: 'badge' });
        HSEBYOK.mount($('hseByokChip'), { variant: 'chip' });
      } catch (e) { /* 키 모듈 문제로 대화창이 막히지 않게 */ }
    }
  }

  function renderChips() {
    const box = $('hseAgentChips');
    if (!box) return;
    box.innerHTML = CHIPS.map((c) => `<button type="button" onclick="HAI.ask(${JSON.stringify(c.q).replace(/"/g, '&quot;')})" class="shrink-0 px-2.5 py-1.5 rounded-full text-[10.5px] font-semibold bg-slate-100 hover:bg-amber-100 text-slate-600 hover:text-amber-800 border border-slate-200 transition">${esc(c.label)}</button>`).join('');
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

  function open() {
    ensure();
    const p = $('hseAgentPanel');
    p.classList.remove('hidden');
    p.classList.add('flex');
    const fab = $('hseAgentFab');
    if (fab) fab.setAttribute('aria-expanded', 'true');
    if (!greeted) {
      greeted = true;
      pushAssistantHtml(greetingHtml());
    }
    setTimeout(() => { const i = $('hseAgentInput'); if (i && window.innerWidth > 640) i.focus(); }, 150);
  }

  function close() {
    const p = $('hseAgentPanel');
    if (!p) return;
    p.classList.add('hidden');
    p.classList.remove('flex');
    const fab = $('hseAgentFab');
    if (fab) fab.setAttribute('aria-expanded', 'false');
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
  /* 로딩 문구를 부드럽게 바꿔 끼움 (재시도 안내 등) */
  function setLoadingText(msg) {
    const t = $('hseAgentLoadingText');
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
      html += section('⚖️ 근거 법령 (의무)', legal.length + '건', legal.map((l) => `
        <div class="py-1.5 border-b border-slate-200/70 last:border-0">
          <a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" class="font-bold text-navy-800 hover:text-orange-600 underline underline-offset-2 break-all">${esc(l.law)} ${esc(l.article)}</a>
          <span class="text-slate-700"> ${esc(l.title || '')}</span>
          ${l.point ? `<p class="mt-0.5 text-[11.5px] text-slate-600 break-keep">${esc(l.point)}</p>` : ''}
          ${(l.figures || []).length ? `<div class="mt-1 flex flex-wrap gap-1">${l.figures.slice(0, 4).map((f) => `<span class="px-1.5 py-0.5 rounded bg-orange-50 border border-orange-100 text-orange-800 text-[10px] font-semibold">${esc(f)}</span>`).join('')}</div>` : ''}
          ${l.period ? `<p class="mt-0.5 text-[10.5px] text-slate-400">주기: ${esc(l.period)}</p>` : ''}
        </div>`).join(''), true);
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

  /* 요청 1회 — 실패하면 e.retryable 로 재시도 가능 여부를 표시 */
  async function postOnce(question) {
    let res;
    /* 저장된 내 AI 키가 있을 때만 함께 보낸다(없으면 서버 기본 AI) */
    let keyBody = {};
    try { keyBody = (window.HSEBYOK && HSEBYOK.payload) ? HSEBYOK.payload() : {}; } catch (e) { keyBody = {}; }
    try {
      res = await fetch(ENDPOINT, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ question }, keyBody))
      });
    } catch (e) {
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
      throw err;
    }
    return data;
  }

  async function ask(q, opts) {
    ensure();
    const question = String(q || '').trim();
    if (!question || busy) return;
    const replay = !!(opts && opts.replay);
    if ($('hseAgentPanel').classList.contains('hidden')) open();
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
    const stepTimers = steps.map(([ms, msg]) => setTimeout(() => setLoadingText(msg), ms));
    const stopSteps = () => { stepTimers.forEach((t) => clearTimeout(t)); };

    try {
      let lastErr = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const data = await postOnce(question);
          stopSteps();
          removeLoading();
          pushAssistantHtml(answerHtml(data));
          return;
        } catch (e) {
          lastErr = e;
          /* 일시적 끊김·502/503/504 → 짧게 기다렸다가 자동 1회 재시도 */
          if (attempt === 1 && e && e.retryable) {
            stopSteps();
            setLoadingText('서버 연결을 다시 시도하고 있어요…');
            await sleep(RETRY_DELAY_MS);
            continue;
          }
          break;
        }
      }
      stopSteps();
      removeLoading();
      pushError(question, lastErr);
    } finally {
      stopSteps();
      busy = false;
      if (send) send.disabled = false;
      setTimeout(() => { if ($('hseAgentInput') && window.innerWidth > 640) $('hseAgentInput').focus(); }, 50);
    }
  }

  /* 실패 시 마지막 질문을 원클릭으로 다시 보낼 수 있는 에러 박스 */
  function pushError(question, err) {
    const detail = String((err && err.message) || err || '알 수 없는 오류');
    const box = pushAssistantHtml(`<div class="bg-rose-50 border border-rose-200 rounded-2xl rounded-tl-sm p-3">
        <p class="text-[12px] text-rose-700 font-semibold">답변을 만들지 못했습니다.</p>
        <p class="text-[11px] text-rose-600 mt-1 leading-relaxed">${esc(detail)}</p>
        <p class="text-[11px] text-slate-500 mt-1">잠시 후 다시 시도하거나, 법규·조문 검색 탭에서 직접 검색해 보세요.</p>
        <button type="button" data-hai-retry class="mt-2 inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11.5px] font-bold transition active:scale-95">🔄 다시 시도</button>
      </div>`);
    const btn = box && box.querySelector('[data-hai-retry]');
    if (btn) btn.addEventListener('click', function () {
      if (busy) return;
      ask(question, { replay: true });
    });
  }

  function removeLoading() {
    const l = $('hseAgentLoading');
    if (l && l.parentNode && l.parentNode.parentNode) l.parentNode.parentNode.removeChild(l.parentNode);
  }

  function sendFromInput(ev) {
    if (ev) ev.preventDefault();
    const i = $('hseAgentInput');
    if (!i) return;
    const v = i.value;
    i.value = '';
    ask(v);
  }

  function jump(tab, q) {
    close();
    if (window.HU && HU.go) HU.go(tab);
    if (!q) return;
    let tries = 0;
    const timer = setInterval(function () {
      tries += 1;
      if (tab === 'laws') {
        if (window.HL && HL.chip && document.getElementById('lawSearchInput')) { clearInterval(timer); try { HL.chip(q); } catch (e) {} return; }
      } else if (tab === 'chem') {
        if (window.HC && HC.search && document.getElementById('chemIdle')) { clearInterval(timer); try { HC.search([q]); } catch (e) {} return; }
      } else if (tab === 'briefing' || tab === 'recent' || tab === 'lessons') {
        const s = document.getElementById('searchInput');
        if (s && window.HU && HU.onSearch) { clearInterval(timer); s.value = q; HU.onSearch(q); return; }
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

  document.addEventListener('DOMContentLoaded', function () { ensure(); });
  if (document.readyState !== 'loading') ensure();

  return { toggle, open, close, ask, sendFromInput, jump, applySettings };
})();
window.HAI = HAI;
