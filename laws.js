/* ============================================================
   HSE Insight Hub — 법규·조문 검색 & 통합 검토 보고서 (laws.js)
   데이터: data/lawsData.json (큐레이션) + /api/law-search (실시간)
   ============================================================ */
const HL = (function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let DATA = null, loading = false, ready = false;
  const state = { scope: 'all', q: '' };
  let lastModel = null;
  const LAW = {}, INT = {}, TOP = {};

  const SCOPE_LABEL = { all: '전체 (국내+해외 통합)', kr: '🇰🇷 국내법', intl: '🌐 해외법·국제기준' };

  /* 실시간 검색 상태 */
  const live = { token: 0, q: '', loading: false, data: null, error: '' };

  /* 동의어·유사어 그룹: 하나가 걸리면 그룹 전체로 확장 */
  const SYN_GROUPS = [
    ['지게차', 'forklift', 'fork lift', '포크리프트', '포크 리프트', 'powered industrial truck', '차량계 하역운반기계', '하역운반기계', '구내운반차'],
    ['안전검사', '검사주기', '정기검사', '안전검사 주기', '검사', '합격표시'],
    ['안전인증', '자율안전확인', '자율안전확인신고', '자율검사프로그램', '인증', '안전인증대상'],
    ['기계방호장치', '기계 방호장치', '방호장치', '방호조치', '기계방호', '덮개', '울', '안전매트', '말림', '끼임'],
    ['조도', '조명', '럭스', 'lux', '채광', '밝기', 'foot-candle', 'foot candle', '눈부심'],
    ['크레인', '호이스트', '양중기', '이동식 크레인', '타워크레인', '줄걸이', '달기구'],
    ['고소작업대', '비계', '추락', '추락방지', '안전난간', '개구부', '작업발판', '안전대'],
    ['보호구', '개인보호구', 'ppe', '안전모', '안전화', '보안경', '보안면', '방진마스크', '귀마개'],
    ['작업환경측정', '특수건강진단', '건강진단', '배치전건강진단', '수시건강진단'],
    ['소음', '청력보호', '청력보존', 'noise'],
    ['석면', 'asbestos'],
    ['계단', 'stair', 'stairway', '계단참'],
    ['정전기', 'static electricity', 'static'],
    ['분진', 'dust'],
    ['아황산가스', 'sulfur dioxide', 'so2'],
    ['밀폐공간', 'confined space'],
    ['화기작업', 'hot work', '용접', 'welding'],
    ['위험물', 'flammable', '인화성'],
    ['방폭', 'explosion proof', 'explosion-proof'],
    ['위험성평가', 'risk assessment'],
    ['중대재해', '안전보건관리체계', '경영책임자']
  ];
  const SYN = SYN_GROUPS.map((g) => g.map(norm));

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function norm(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[\s\u00b7\u318d\u30fb,\-_/()[\]{}'"“”‘’ㆍ]/g, '');
  }
  function today() {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const g = (t) => (p.find((x) => x.type === t) || {}).value;
    return `${g('year')}-${g('month')}-${g('day')}`;
  }
  function toast(msg, type) {
    const box = $('toastContainer');
    if (!box) return;
    const el = document.createElement('div');
    el.className = `${type === 'warn' ? 'bg-amber-600' : 'bg-navy-900'} text-white text-xs font-medium px-3.5 py-2.5 rounded-xl shadow-lg pointer-events-auto max-w-xs`;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; }, 2000);
    setTimeout(() => el.remove(), 2400);
  }

  /* ---------------- boot / data ---------------- */
  async function boot() {
    if (ready || loading) return;
    loading = true;
    try {
      const res = await fetch('data/lawsData.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      DATA = await res.json();
      (DATA.laws || []).forEach((l) => { LAW[l.id] = l; });
      (DATA.intl || []).forEach((s) => { INT[s.id] = s; });
      (DATA.topics || []).forEach((t) => { TOP[t.id] = t; });
      ready = true;
      renderScope();
      renderChips();
      if (state.q) renderReport(); else renderStart();
    } catch (err) {
      $('lawReport').innerHTML = `<div class="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700">
        법규 데이터를 불러오지 못했습니다. (<span class="font-mono text-xs">${esc(err.message)}</span>)<br>페이지를 새로고침해 주세요.</div>`;
    } finally {
      loading = false;
    }
  }

  /* ---------------- scope / chips ---------------- */
  function renderScope() {
    const defs = [
      ['all', '전체 (국내+해외 통합)'],
      ['kr', '🇰🇷 국내법'],
      ['intl', '🌐 해외법·국제기준']
    ];
    $('lawScopeBtns').innerHTML = defs.map(([k, label]) => {
      const on = state.scope === k;
      const cls = on
        ? 'bg-navy-900 text-white border-navy-900 shadow-sm'
        : 'bg-white text-slate-600 border-slate-300 hover:border-amber-400 hover:text-amber-700';
      return `<button type="button" onclick="HL.setScope('${k}')" class="px-3 py-1.5 rounded-lg text-[12px] font-semibold border transition ${cls}">${label}</button>`;
    }).join('');
  }

  function renderChips() {
    const list = ['지게차', '안전검사', '기계방호장치', '조도', '보일러', '전기안전', '가스', '온실가스',
      '크레인', '고소작업대', '보호구', '방호조치', '안전인증', 'PSV', 'PSM', '위험성평가', 'LOTO',
      '화기작업', '밀폐공간', '유해화학물질', '위험물 지정수량', '방폭', '중대재해 안전보건관리체계',
      '국소배기장치', '대기·수질·폐기물', 'Seveso', 'OSHA'];
    $('lawChips').innerHTML = `<span class="text-[11px] font-semibold text-slate-400 mr-1 self-center">추천 검색어</span>` +
      list.map((c) => `<button type="button" onclick="HL.chip('${esc(c)}')" class="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-amber-100 hover:text-amber-800 text-slate-600 text-[11.5px] font-medium border border-slate-200 transition">${esc(c)}</button>`).join('');
  }

  function setScope(k) {
    state.scope = k;
    renderScope();
    if (state.q) renderReport(); else renderStart();
  }

  function chip(q) {
    $('lawSearchInput').value = q;
    state.q = q;
    renderReport();
  }

  function searchFromInput() {
    const v = ($('lawSearchInput').value || '').trim();
    state.q = v;
    if (!v) { renderStart(); return; }
    renderReport();
  }

  function onInput(v) {
    state.q = v.trim();
    if (!state.q) { renderStart(); return; }
    clearTimeout(onInput._t);
    onInput._t = setTimeout(renderReport, 220);
  }

  /* ---------------- matching ---------------- */
  function terms(q) {
    const nq = norm(q);
    const out = new Set();
    if (!nq) return [];
    out.add(nq);
    String(q).toLowerCase().split(/[\s,\u00b7/]+/).forEach((t) => {
      const n = norm(t);
      if (n.length >= 1) out.add(n);
    });
    SYN.forEach((g, i) => {
      const hit = g.some((m) => m && (nq.includes(m) || (nq.length >= 2 && m.includes(nq))));
      if (hit) SYN_GROUPS[i].forEach((m) => { const n = norm(m); if (n) out.add(n); });
    });
    return [...out].filter((t) => t.length >= 1);
  }

  function scoreText(ts, text, weight) {
    const nh = norm(text);
    if (!nh) return { s: 0, hit: 0 };
    let s = 0, hit = 0;
    ts.forEach((t) => {
      if (!t) return;
      if (nh === t) { s += 12 * weight; hit++; return; }
      if (t.length >= 2 && nh.includes(t)) { s += (t.length >= 4 ? 7 : t.length >= 3 ? 6 : 4) * weight; hit++; }
    });
    return { s, hit };
  }

  function scoreKeys(q, keys) {
    const ts = terms(q);
    let best = 0;
    (keys || []).forEach((k) => {
      const r = scoreText(ts, k, 1);
      if (r.hit) best = Math.max(best, r.s * 6);
    });
    return best;
  }

  function matchTopics(q) {
    const ts = terms(q);
    const out = [];
    Object.values(TOP).forEach((t) => {
      const keyText = [t.label].concat(t.keywords || []).join(' ');
      const ex = scoreText(ts, keyText, 3);
      const head = scoreText(ts, (t.headline || '') + ' ' + (t.summary || []).join(' '), 1);
      const dom = (t.domestic || []).length ? 1 : 0;
      let s = ex.s + head.s * 0.6;
      if (ex.hit) s += 20;
      if (s > 0 && dom) out.push({ t, s });
    });
    return out.sort((a, b) => b.s - a.s);
  }

  function searchArticles(q) {
    const ts = terms(q);
    const out = [];
    Object.values(LAW).forEach((l) => {
      (l.articles || []).forEach((a) => {
        const titleHay = (a.title || '') + ' ' + (a.no || '');
        const bodyHay = [l.name, l.short, a.point, a.target, (a.tags || []).join(' ')].join(' ');
        const t1 = scoreText(ts, titleHay, 2);
        const t2 = scoreText(ts, bodyHay, 1);
        const score = t1.s + t2.s;
        if (score > 0 && (t1.hit || t2.hit)) out.push({ law: l, art: a, score, hits: t1.hit + t2.hit, titleHit: t1.hit });
      });
    });
    return out.sort((a, b) => b.score - a.score || b.hits - a.hits);
  }

  function searchClauses(q) {
    const nq = norm(q);
    const ts = terms(q).filter((t) => t === nq || t.length >= 3);
    const out = [];
    Object.values(INT).forEach((s0) => {
      const stdHit = scoreText(ts, [s0.name, s0.title, (s0.keywords || []).join(' ')].join(' '), 2);
      const matched = [];
      (s0.clauses || []).forEach((c) => {
        const r = scoreText(ts, [c.ref, c.title, c.point].join(' '), 1);
        if (r.hit) matched.push({ c, s: r.s });
      });
      matched.sort((a, b) => b.s - a.s);
      const score = stdHit.s + matched.reduce((x, m) => x + m.s, 0);
      if (stdHit.hit || matched.length >= 2) out.push({ std: s0, score, clauses: matched });
    });
    return out.sort((a, b) => b.score - a.score);
  }

  /* ---------------- report model ---------------- */
  function articleOf(lawId, no) {
    const L = LAW[lawId];
    if (!L) return null;
    return L.articles.find((a) => a.no === no) || null;
  }
  function clauseOf(intlId, ref) {
    const S = INT[intlId];
    if (!S) return null;
    return S.clauses.find((c) => c.ref === ref) || null;
  }

  function buildModel(q) {
    const topics = matchTopics(q);
    const mains = [];
    if (topics[0] && topics[0].s >= 40) mains.push(topics[0].t);
    if (topics[1] && topics[1].s >= 90 && topics[1].t !== topics[0].t) mains.push(topics[1].t);

    const domItems = [];
    const seenDom = new Set();
    const pushDom = (law, art, note) => {
      const k = law.id + '|' + art.no;
      if (seenDom.has(k)) return;
      seenDom.add(k);
      domItems.push({ law, art, note: note || '' });
    };
    mains.forEach((t) => {
      (t.domestic || []).forEach((d) => {
        const L = LAW[d.law], a = articleOf(d.law, d.no);
        if (L && a) pushDom(L, a, d.note);
      });
    });

    /* 자동 조문 매칭: 큐레이션 주제에 없어도 전체 조문을 토큰 검색 */
    const auto = searchArticles(q);
    const autoLimit = mains.length ? 26 : 18;
    auto.forEach((r) => {
      if (domItems.length >= autoLimit) return;
      pushDom(r.law, r.art, mains.length ? '' : '검색어 토큰 자동 매칭');
    });

    /* 해외 기준 */
    const intlItems = [];
    const seenStd = new Set();
    mains.forEach((t) => {
      (t.overseas || []).forEach((o) => {
        const S = INT[o.std];
        if (!S) return;
        const clauses = (o.refs || []).map((r) => clauseOf(o.std, r)).filter(Boolean);
        if (!clauses.length) return;
        if (seenStd.has(S.id)) {
          const cur = intlItems.find((x) => x.std.id === S.id);
          if (cur) clauses.forEach((c) => { if (!cur.clauses.some((x) => x.ref === c.ref)) cur.clauses.push(c); });
          return;
        }
        seenStd.add(S.id);
        intlItems.push({ std: S, clauses, note: o.note || '' });
      });
    });
    const autoIntl = searchClauses(q);
    autoIntl.forEach((r) => {
      const cur = intlItems.find((x) => x.std.id === r.std.id);
      if (cur) {
        r.clauses.forEach((m) => { if (!cur.clauses.some((x) => x.ref === m.c.ref)) cur.clauses.push(m.c); });
        return;
      }
      if (intlItems.length >= 6) return;
      seenStd.add(r.std.id);
      intlItems.push({
        std: r.std,
        clauses: (r.clauses.length ? r.clauses.map((m) => m.c) : r.std.clauses.slice(0, 3)),
        note: r.clauses.length ? '검색어 토큰 자동 매칭 조항' : ''
      });
    });

    /* 체크포인트 */
    const checkpoints = [];
    mains.forEach((t) => (t.checkpoints || []).forEach((c) => { if (checkpoints.indexOf(c) < 0) checkpoints.push(c); }));
    if (!checkpoints.length) {
      auto.slice(0, 5).forEach((r) => {
        const c = `「${r.art.title}」(${r.law.short || r.law.name} ${r.art.no}) 요건을 현장 기준·기록과 대조해 확인`;
        if (checkpoints.indexOf(c) < 0) checkpoints.push(c);
      });
    }

    return { q, mains, main: mains[0] || null, topics, domItems, intlItems, checkpoints };
  }

  /* ---------------- HTML renderers ---------------- */
  function refLink(url, label) {
    return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-[11.5px] font-semibold text-navy-700 hover:text-orange-600 underline underline-offset-2 break-all">${esc(label || '원문')}
      <svg viewBox="0 0 24 24" fill="none" class="w-3 h-3 shrink-0" aria-hidden="true"><path d="M14 4h6v6M20 4l-8 8M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></a>`;
  }

  function scopeIncluded(scope) {
    return state.scope === 'all' || state.scope === scope;
  }

  function liveBadge() {
    if (live.loading && live.q === state.q) {
      return `<span class="inline-flex items-center gap-1.5 rounded-full bg-sky-50 border border-sky-200 text-sky-800 text-[11px] font-semibold px-2.5 py-1">
        <span class="w-2 h-2 rounded-full bg-sky-500 animate-pulse"></span>실시간 법령 조회 중…</span>`;
    }
    if (live.data && live.q === state.q) {
      const n = (live.data.domestic || []).length, m = (live.data.intl || []).length;
      return `<span class="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold px-2.5 py-1">
        <span class="w-2 h-2 rounded-full bg-emerald-500"></span>실시간 조회 완료 · 국내 ${n} · 해외 ${m}</span>`;
    }
    if (live.error && live.q === state.q) {
      return `<span class="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold px-2.5 py-1">실시간 조회 실패 · 큐레이션 결과만 표시</span>`;
    }
    return '';
  }

  function reportHeader(m) {
    return `
    <div class="law-print-block rounded-2xl bg-gradient-to-br from-navy-900 to-navy-800 text-white p-5 sm:p-6 shadow-sm">
      <div class="flex items-start justify-between gap-3 flex-wrap">
        <div class="min-w-0">
          <p class="text-[11px] font-semibold text-amber-300 tracking-wide">통합 법규 검토 보고서 · INTEGRATED LEGAL REVIEW</p>
          <h2 class="mt-1 text-xl sm:text-2xl font-bold tracking-tight break-words">${esc(m.q)}</h2>
          <p class="mt-1.5 text-[12px] text-slate-300 break-keep">${m.main ? esc(m.main.label) : '검색어 기반 통합 검토 (큐레이션 + 실시간 법령)'}</p>
          <div class="mt-2 print-hide">${liveBadge()}</div>
        </div>
        <div class="flex gap-2 shrink-0 print-hide">
          <button type="button" onclick="HL.print()" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-[12px] font-semibold transition">
            <svg viewBox="0 0 24 24" fill="none" class="w-3.5 h-3.5" aria-hidden="true"><path d="M7 9V4h10v5M7 18H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><rect x="7" y="14" width="10" height="7" rx="1" stroke="currentColor" stroke-width="1.8"/></svg>
            인쇄 / PDF
          </button>
          <button type="button" onclick="HL.copy()" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-navy-900 text-[12px] font-bold transition">
            <svg viewBox="0 0 24 24" fill="none" class="w-3.5 h-3.5" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M15 5H6a1 1 0 0 0-1 1v9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
            텍스트 복사
          </button>
        </div>
      </div>
      <dl class="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11.5px]">
        <div class="rounded-lg bg-white/5 border border-white/10 px-3 py-2"><dt class="text-slate-400">검색어</dt><dd class="font-semibold mt-0.5 break-all">${esc(m.q)}</dd></div>
        <div class="rounded-lg bg-white/5 border border-white/10 px-3 py-2"><dt class="text-slate-400">적용 범위</dt><dd class="font-semibold mt-0.5">${esc(SCOPE_LABEL[state.scope])}</dd></div>
        <div class="rounded-lg bg-white/5 border border-white/10 px-3 py-2"><dt class="text-slate-400">생성 기준일</dt><dd class="font-semibold mt-0.5">${esc(today())}</dd></div>
        <div class="rounded-lg bg-white/5 border border-white/10 px-3 py-2"><dt class="text-slate-400">데이터 기준일</dt><dd class="font-semibold mt-0.5">${esc((DATA.meta || {}).dataAsOf || '—')}</dd></div>
      </dl>
    </div>`;
  }

  function sectionTitle(no, title, sub) {
    return `<div class="flex items-baseline gap-2 mb-3">
      <span class="w-6 h-6 shrink-0 rounded-lg bg-navy-900 text-white text-[11px] font-bold flex items-center justify-center">${no}</span>
      <h3 class="text-[15px] font-bold text-navy-900">${esc(title)}</h3>
      ${sub ? `<span class="text-[11px] text-slate-400">${esc(sub)}</span>` : ''}
    </div>`;
  }

  function renderSummary(m) {
    const t = m.main;
    const liveDom = (live.data && live.q === m.q) ? (live.data.domestic || []) : [];
    const liveIntl = (live.data && live.q === m.q) ? (live.data.intl || []) : [];
    let bullets = [], chain = '', headline = '';
    if (!t && !m.domItems.length && !m.intlItems.length && (liveDom.length || liveIntl.length)) {
      headline = `「${m.q}」 실시간 법령 조회에서 국내 현행 조문 ${liveDom.length}건과 해외 기준 ${liveIntl.length}건을 찾았습니다. 아래 ②③에서 조문 원문과 출처를 확인하세요.`;
      bullets = liveDom.slice(0, 4).map((x) => `${x.law} ${x.no}(${x.title}): ${(x.excerpt || '').slice(0, 110)}`);
      liveIntl.slice(0, 2).forEach((x) => bullets.push(`${x.agency} ${x.ref} ${x.heading || ''}: ${(x.excerpt || '').slice(0, 100)}`));
      if (!bullets.length) bullets = ['실시간 조회 결과가 없습니다. ⑤의 공식 사이트 검색 링크를 이용하세요.'];
    } else if (t) {
      headline = t.headline || '';
      bullets = (t.summary || []).slice();
      chain = t.chain || '';
      if (m.mains[1]) {
        bullets = bullets.concat((m.mains[1].summary || []).slice(0, 2));
        if (m.mains[1].chain) chain = chain ? chain + ' ⟂ ' + m.mains[1].chain : m.mains[1].chain;
      }
    } else if (m.domItems.length || m.intlItems.length) {
      const names = m.domItems.slice(0, 3).map((x) => x.law.name + ' ' + x.art.no)
        .concat(m.intlItems.slice(0, 2).map((x) => x.std.name));
      headline = `「${m.q}」에 해당하는 국내 조문 ${m.domItems.length}건과 해외 기준 ${m.intlItems.length}건을 찾았습니다. 아래 조문·조항 상세와 원문 링크에서 실제 요건을 확인하세요.`;
      bullets = m.domItems.slice(0, 4).map((x) => `${x.law.name} ${x.art.no}(${x.art.title}): ${(x.art.point || '').slice(0, 120)}`);
      m.intlItems.slice(0, 2).forEach((x) => bullets.push(`${x.std.name} — ${x.std.title}: ${x.std.summary}`));
      if (!bullets.length) bullets = ['큐레이션 DB에 직접 일치하는 항목이 없습니다. 아래 ⑤의 공식 사이트 검색 링크를 이용하세요.'];
    } else {
      headline = `「${m.q}」는 큐레이션 DB에 직접 일치하는 항목이 없습니다. 실시간 법령 조회 결과와 ⑤의 공식 사이트 검색 링크를 확인하세요.`;
      bullets = [
        '국내법은 국가법령정보센터에서 법령명·조문·키워드로 검색할 수 있습니다(법령명을 모르면 본문 검색 활용).',
        '미국 기준은 OSHA 표준번호(예: 1910.178) 또는 eCFR 파트 번호로 검색하면 원문에 바로 도달합니다.',
        'EU 기준은 EUR-Lex에서 CELEX 번호나 지침 번호로 검색하세요.'
      ];
    }

    const bulletsHtml = bullets.map((b, i) => `<li class="flex gap-2.5 text-[13px] leading-relaxed text-slate-700">
        <span class="shrink-0 mt-0.5 w-4 h-4 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold flex items-center justify-center">${i + 1}</span>
        <span class="break-keep">${esc(b)}</span></li>`).join('');

    const chainHtml = chain ? `<div class="mt-4 rounded-xl bg-slate-50 border border-slate-200 p-3.5">
        <p class="text-[11px] font-bold text-slate-500 mb-1">법령 연계 구조</p>
        <p class="text-[12px] font-medium text-navy-800 leading-relaxed break-keep">${esc(chain)}</p>
      </div>` : '';

    const related = (m.topics || []).slice(0, 4).filter((x) => x.t !== m.main);
    const relHtml = related.length ? `<div class="mt-3 flex flex-wrap items-center gap-1.5">
        <span class="text-[11px] font-semibold text-slate-400">관련 주제</span>
        ${related.map((x) => `<button type="button" onclick="HL.chip('${esc((x.t.keywords || [x.t.label])[0])}')" class="px-2.5 py-1 rounded-full bg-white border border-slate-200 hover:border-amber-400 hover:text-amber-700 text-[11.5px] font-medium text-slate-600 transition">${esc(x.t.label)}</button>`).join('')}
      </div>` : '';

    return `<div class="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5">
      ${sectionTitle('①', '핵심 통합 요약', '실무자가 먼저 알아야 할 결론과 연계 구조')}
      <div class="rounded-xl bg-amber-50 border border-amber-200 p-3.5 mb-3">
        <p class="text-[13px] font-bold text-amber-900 leading-relaxed break-keep">${esc(headline)}</p>
      </div>
      <ul class="space-y-2.5">${bulletsHtml}</ul>
      ${chainHtml}
      ${relHtml}
    </div>`;
  }

  function renderDomestic(m) {
    if (!scopeIncluded('kr')) return '';
    const liveDom = (live.data && live.q === m.q) ? (live.data.domestic || []) : [];
    const liveRows = liveDom.filter((x) => !m.domItems.some((it) => it.law.name === x.law && it.art.no === x.no));
    if (!m.domItems.length && !liveRows.length) {
      return `<div class="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5">
        ${sectionTitle('②', '국내 적용 법규 및 조문 상세', '국내법')}
        <p class="text-[12.5px] text-slate-500">국내법 매칭 결과가 없습니다. ⑤의 국가법령정보센터 검색 링크를 이용하세요.</p>
      </div>`;
    }
    const items = m.domItems.map((it, i) => `
      <div class="rounded-xl border border-slate-200 p-3.5 ${i % 2 ? 'bg-slate-50/60' : 'bg-white'}">
        <div class="flex items-start justify-between gap-2 flex-wrap">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-navy-900 text-white">${esc(it.law.short || it.law.name)}</span>
              <span class="text-[10px] font-semibold text-slate-500">${esc(it.law.kind)} · 시행 ${esc(it.law.eff)}</span>
            </div>
            <p class="mt-1 text-[13.5px] font-bold text-navy-900 break-keep">${esc(it.law.name)} <span class="text-orange-700">${esc(it.art.no)}</span> ${esc(it.art.title)}</p>
          </div>
          <span class="text-[10px] font-bold text-slate-400 shrink-0">${String(i + 1).padStart(2, '0')}</span>
        </div>
        <p class="mt-2 text-[12.5px] text-slate-700 leading-relaxed break-keep">${esc(it.art.point)}</p>
        ${it.note ? `<p class="mt-1.5 text-[11.5px] text-orange-800 bg-orange-50 border border-orange-100 rounded-lg px-2.5 py-1.5 break-keep">▸ ${esc(it.note)}</p>` : ''}
        <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
          <span>적용 대상: <b class="font-semibold text-slate-700">${esc(it.art.target || '—')}</b></span>
          <span>주기: <b class="font-semibold text-slate-700">${esc(it.art.period || '—')}</b></span>
          ${refLink(it.art.url, '원문(국가법령정보센터)')}
        </div>
      </div>`).join('');

    const liveBlock = liveRows.length ? `
      <div class="mt-3 rounded-xl border border-sky-200 bg-sky-50/60 p-3">
        <p class="text-[11.5px] font-bold text-sky-900 mb-2">실시간 국가법령정보센터 조회 · ${liveRows.length}건 <span class="font-normal text-sky-700">(현행 법령 본문에서 검색어가 포함된 조문)</span></p>
        <div class="space-y-2">
          ${liveRows.map((x, i) => `<div class="rounded-lg bg-white border border-sky-100 p-2.5">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-700 text-white">${esc(x.law)}</span>
              <span class="text-[10px] font-semibold text-slate-500">${esc(x.kind || '')}${x.eff ? ' · 시행 ' + esc(x.eff) : ''}</span>
            </div>
            <p class="mt-1 text-[12.5px] font-bold text-navy-900 break-keep"><span class="text-orange-700">${esc(x.no)}</span> ${esc(x.title)}</p>
            <p class="mt-1 text-[12px] text-slate-600 leading-relaxed break-keep">${esc(x.excerpt)}</p>
            <div class="mt-1.5">${refLink(x.url, '원문 보기')}</div>
          </div>`).join('')}
        </div>
      </div>` : '';

    const loadingBlock = (live.loading && live.q === m.q) ? `
      <div class="mt-3 rounded-xl border border-sky-200 bg-sky-50/60 p-3 text-[11.5px] font-semibold text-sky-800">실시간 국가법령정보센터 조회 중…</div>` : '';

    return `<div class="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5">
      ${sectionTitle('②', '국내 적용 법규 및 조문 상세', `${m.domItems.length}개 조문${liveRows.length ? ' + 실시간 ' + liveRows.length + '건' : ''}`)}
      <div class="space-y-2.5">${items}</div>
      ${liveBlock}
      ${loadingBlock}
      <p class="mt-3 text-[11px] text-slate-400 leading-relaxed">국가법령정보센터 링크는 해당 법령 본문으로 이동합니다. 조문 번호는 본문 내 '화면내 검색'으로 찾을 수 있습니다.</p>
    </div>`;
  }

  function renderIntl(m) {
    if (!scopeIncluded('intl')) return '';
    const liveIntl = (live.data && live.q === m.q) ? (live.data.intl || []) : [];
    if (!m.intlItems.length && !liveIntl.length) {
      return `<div class="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5">
        ${sectionTitle('③', '해외 관련 법규 및 국제 기준', '해외법·국제기준')}
        <p class="text-[12.5px] text-slate-500">해외 기준 매칭 결과가 없습니다. ⑤의 OSHA·eCFR·EPA·EUR-Lex 검색 링크를 이용하세요.</p>
      </div>`;
    }
    const blocks = m.intlItems.map((it, i) => {
      const clauses = it.clauses.map((c) => `
        <li class="border-t border-slate-100 pt-2 mt-2 first:border-0 first:pt-0 first:mt-0">
          <div class="flex items-start gap-2">
            <span class="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">${esc(c.ref)}</span>
            <div class="min-w-0">
              <p class="text-[12.5px] font-bold text-navy-900 break-keep">${esc(c.title)}</p>
              <p class="mt-0.5 text-[12.5px] text-slate-700 leading-relaxed break-keep">${esc(c.point)}</p>
              <p class="mt-1 text-[11.5px] text-emerald-800 bg-emerald-50 border border-emerald-100 rounded-lg px-2.5 py-1.5 break-keep"><b class="font-bold">국내법 비교</b> · ${esc(c.compare)}</p>
            </div>
          </div>
        </li>`).join('');
      return `<div class="rounded-xl border border-slate-200 p-3.5 ${i % 2 ? 'bg-slate-50/60' : 'bg-white'}">
        <div class="flex items-start justify-between gap-2 flex-wrap">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-[13px]">${esc(it.std.flag || '🌐')}</span>
              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 border border-sky-200">${esc(it.std.region)}</span>
              <span class="text-[10px] font-semibold text-slate-500">${esc(it.std.kind)}</span>
            </div>
            <p class="mt-1 text-[13.5px] font-bold text-navy-900 break-keep">${esc(it.std.name)} — ${esc(it.std.title)}</p>
            <p class="text-[11px] text-slate-500 mt-0.5">${esc(it.std.agency)} · ${esc(it.std.eff)}</p>
          </div>
          <div class="shrink-0 text-right">
            <p class="text-[10px] font-bold text-slate-400">${String(i + 1).padStart(2, '0')}</p>
            ${refLink(it.std.url, '원문')}
          </div>
        </div>
        ${it.note ? `<p class="mt-2 text-[11.5px] text-sky-900 bg-sky-50 border border-sky-100 rounded-lg px-2.5 py-1.5 break-keep">▸ ${esc(it.note)}</p>` : ''}
        <ul class="mt-2.5">${clauses}</ul>
      </div>`;
    }).join('');

    const liveBlock = liveIntl.length ? `
      <div class="mt-3 rounded-xl border border-sky-200 bg-sky-50/60 p-3">
        <p class="text-[11.5px] font-bold text-sky-900 mb-2">실시간 eCFR 조회 · ${liveIntl.length}건 <span class="font-normal text-sky-700">(OSHA 29 CFR · EPA 40 CFR 현행 원문)</span></p>
        <div class="space-y-2">
          ${liveIntl.map((x) => `<div class="rounded-lg bg-white border border-sky-100 p-2.5">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded ${x.titleNo === '40' ? 'bg-emerald-700' : 'bg-sky-700'} text-white">${esc(x.agency || (x.titleNo === '40' ? 'EPA' : 'OSHA'))}</span>
              <span class="text-[10px] font-semibold text-slate-500">${esc(x.title || '')}</span>
            </div>
            <p class="mt-1 text-[12.5px] font-bold text-navy-900 break-keep">${esc(x.ref)} ${esc(x.heading || '')}</p>
            <p class="mt-1 text-[12px] text-slate-600 leading-relaxed break-keep">${esc(x.excerpt)}</p>
            <div class="mt-1.5">${refLink(x.url, 'eCFR 원문')}</div>
          </div>`).join('')}
        </div>
      </div>` : '';

    return `<div class="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5">
      ${sectionTitle('③', '해외 관련 법규 및 국제 기준', `${m.intlItems.length}개 기준${liveIntl.length ? ' + 실시간 ' + liveIntl.length + '건' : ''}`)}
      <div class="space-y-2.5">${blocks}</div>
      ${liveBlock}
      ${(live.loading && live.q === m.q) ? `<div class="mt-3 rounded-xl border border-sky-200 bg-sky-50/60 p-3 text-[11.5px] font-semibold text-sky-800">실시간 eCFR 조회 중…</div>` : ''}
    </div>`;
  }

  function renderCheckpoints(m) {
    let list = (m.checkpoints || []).slice();
    if (!list.length) {
      const ld = (live.data && live.q === m.q) ? (live.data.domestic || []) : [];
      ld.slice(0, 5).forEach((x) => {
        const c = `「${x.title}」(${x.law} ${x.no}) 요건과 현장 기록·조치를 대조 확인`;
        if (list.indexOf(c) < 0) list.push(c);
      });
    }
    const body = list.length
      ? `<ul class="grid grid-cols-1 sm:grid-cols-2 gap-2">${list.map((c) => `
          <li class="flex gap-2 items-start rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
            <span class="mt-0.5 w-3.5 h-3.5 shrink-0 rounded-[3px] border-2 border-slate-400"></span>
            <span class="text-[12.5px] text-slate-700 leading-relaxed break-keep">${esc(c)}</span>
          </li>`).join('')}</ul>`
      : `<p class="text-[12.5px] text-slate-500">이 검색어에 대한 체크포인트가 아직 없습니다. ②③의 조문 요건을 기준으로 점검항목을 구성하세요.</p>`;
    return `<div class="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5">
      ${sectionTitle('④', '실무 이행·점검 체크포인트', '현장에서 바로 확인할 항목')}
      ${body}
    </div>`;
  }

  function collectRefs(m) {
    const refs = [];
    const seen = new Set();
    const push = (url, label, meta) => {
      if (!url || seen.has(url)) return;
      seen.add(url);
      refs.push({ url, label, meta });
    };
    if (scopeIncluded('kr')) {
      m.domItems.forEach((it) => push(it.art.url, `${it.law.name} ${it.art.no}`, `${it.law.kind} · 시행 ${it.law.eff}`));
      ((live.data && live.q === m.q) ? (live.data.domestic || []) : []).forEach((x) => push(x.url, `${x.law} ${x.no}`, `실시간 조회 · ${x.kind || ''}`));
    }
    if (scopeIncluded('intl')) {
      m.intlItems.forEach((it) => {
        push(it.std.url, `${it.std.name} — ${it.std.title}`, `${it.std.region} · ${it.std.agency}`);
        if (it.std.altUrl) push(it.std.altUrl, `${it.std.name} 추가 원문(${new URL(it.std.altUrl).hostname})`, '공식 원문');
      });
      ((live.data && live.q === m.q) ? (live.data.intl || []) : []).forEach((x) => push(x.url, `${x.ref} ${x.heading || ''}`.trim(), `실시간 eCFR · ${x.agency || ''}`));
    }
    return refs;
  }

  function searchLinks(q) {
    const e = encodeURIComponent(q);
    return [
      { label: '국가법령정보센터 (law.go.kr)', url: `https://www.law.go.kr/LSW/lsSc.do?query=${e}`, desc: '국내 법령·조문 통합 검색' },
      { label: 'OSHA (osha.gov)', url: `https://www.osha.gov/search/site?search_api_fulltext=${e}`, desc: '미국 산업안전보건 기준·해석' },
      { label: 'eCFR (ecfr.gov)', url: `https://www.ecfr.gov/search?search%5Bquery%5D=${e}`, desc: '미국 연방규정 원문(29·40 CFR)' },
      { label: 'US EPA (search.epa.gov)', url: `https://search.epa.gov/epasearch/?querytext=${e}`, desc: 'EPA 규정·지침·자료' },
      { label: 'EUR-Lex', url: `https://eur-lex.europa.eu/search.html?text=${e}&scope=EURLEX&type=quick&lang=en`, desc: 'EU 법령 원문(CELEX)' }
    ];
  }

  function renderRefs(m) {
    const refs = collectRefs(m);
    const rows = refs.map((r, i) => `
      <li class="flex gap-2.5 items-start py-1.5 border-b border-slate-100 last:border-0">
        <span class="shrink-0 w-6 h-5 rounded bg-slate-100 text-slate-600 text-[10.5px] font-bold flex items-center justify-center mono">[${i + 1}]</span>
        <div class="min-w-0">
          <a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer" class="text-[12.5px] font-semibold text-navy-800 hover:text-orange-600 underline underline-offset-2 break-all">${esc(r.label)}</a>
          <p class="text-[10.5px] text-slate-400 break-all">${esc(r.meta)} · ${esc(r.url)}</p>
        </div>
      </li>`).join('');

    const fallback = searchLinks(m.q).map((s) => `
      <a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" class="flex items-center justify-between gap-2 rounded-lg border border-slate-200 hover:border-amber-400 hover:bg-amber-50/60 px-3 py-2 transition">
        <span class="min-w-0">
          <span class="block text-[12px] font-bold text-navy-800">${esc(s.label)}</span>
          <span class="block text-[10.5px] text-slate-500">${esc(s.desc)}</span>
        </span>
        <svg viewBox="0 0 24 24" fill="none" class="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </a>`).join('');

    return `<div class="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5">
      ${sectionTitle('⑤', '관련 참조 링크 모음 (All References)', `${refs.length}개 공식 출처`)}
      ${refs.length ? `<ol class="mb-4">${rows}</ol>` : `<p class="text-[12.5px] text-slate-500 mb-4">이 보고서에 인용된 원문 링크가 없습니다.</p>`}
      <div class="rounded-xl bg-slate-50 border border-slate-200 p-3">
        <p class="text-[11.5px] font-bold text-slate-600 mb-2">「${esc(m.q)}」 공식 사이트 직접 검색 <span class="font-normal text-slate-400">(새 창에서 검색 결과가 열립니다)</span></p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">${fallback}</div>
      </div>
      <p class="mt-3 text-[10.5px] text-slate-400 leading-relaxed">${esc((DATA.meta || {}).disclaimer || '')} ${esc((DATA.meta || {}).intlNote || '')}</p>
    </div>`;
  }

  function paint(m) {
    const html = [
      reportHeader(m),
      renderSummary(m),
      renderDomestic(m),
      renderIntl(m),
      renderCheckpoints(m),
      renderRefs(m)
    ].join('<div class="h-4"></div>');
    $('lawReport').innerHTML = `<div class="space-y-4">${html}</div>`;
  }

  function renderReport(opts) {
    const q = (state.q || '').trim();
    if (!ready) { boot(); return; }
    if (!q) { renderStart(); return; }
    const m = buildModel(q);
    lastModel = m;
    paint(m);
    if (!(opts && opts.noLive)) loadLive(q);
  }

  /* ---------------- 실시간 API ---------------- */
  function loadLive(q) {
    const token = ++live.token;
    live.q = q;
    live.loading = true;
    live.data = null;
    live.error = '';
    if (lastModel && lastModel.q === q) paint(lastModel);
    const scope = (state.scope === 'kr' || state.scope === 'intl') ? state.scope : 'all';
    const ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 12000) : null;
    fetch(`/api/law-search?q=${encodeURIComponent(q)}&scope=${scope}`, ctl ? { signal: ctl.signal } : undefined)
      .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then((d) => {
        if (token !== live.token) return;
        live.data = d;
        live.loading = false;
        if (timer) clearTimeout(timer);
        if (lastModel) paint(lastModel);
      })
      .catch((e) => {
        if (token !== live.token) return;
        live.loading = false;
        live.error = String((e && e.message) || e);
        if (timer) clearTimeout(timer);
        if (lastModel) paint(lastModel);
      });
  }

  /* ---------------- start screen ---------------- */
  function renderStart() {
    if (!ready) { boot(); return; }
    const cards = Object.values(TOP).map((t) => `
      <button type="button" onclick="HL.chip('${esc((t.keywords || [t.label])[0])}')" class="text-left rounded-xl border border-slate-200 bg-white hover:border-amber-400 hover:shadow-md hover:-translate-y-0.5 transition p-3.5">
        <div class="flex items-center gap-2">
          <span class="text-base">${esc(t.emoji || '📘')}</span>
          <span class="text-[12.5px] font-bold text-navy-900 break-keep">${esc(t.label)}</span>
        </div>
        <p class="mt-1.5 text-[11.5px] text-slate-500 leading-relaxed line-clamp-3 break-keep">${esc(t.headline)}</p>
      </button>`).join('');

    const counts = {
      laws: (DATA.laws || []).length,
      arts: (DATA.laws || []).reduce((a, l) => a + l.articles.length, 0),
      intl: (DATA.intl || []).length
    };

    $('lawReport').innerHTML = `
      <div class="rounded-2xl bg-gradient-to-br from-navy-900 to-navy-800 text-white p-5">
        <p class="text-[11px] font-semibold text-amber-300 tracking-wide">법규·조문 통합 검색</p>
        <h2 class="mt-1 text-lg sm:text-xl font-bold">검색어를 입력하면 통합 검토 보고서가 만들어집니다</h2>
        <p class="mt-1.5 text-[12px] text-slate-300 leading-relaxed">국내법 ${counts.laws}개 법령 ${counts.arts}개 조문 · 해외법·국제기준 ${counts.intl}건 · 실무 주제 ${Object.keys(TOP).length}개를 한 번에 검색하고, 국가법령정보센터·eCFR에서 현행 법령을 실시간으로 함께 조회합니다.</p>
        <div class="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
          ${[['①', '핵심 통합 요약'], ['②', '국내 조문 상세'], ['③', '해외 기준 비교'], ['④', '점검 체크포인트']].map(([n, t]) => `<div class="rounded-lg bg-white/5 border border-white/10 px-2.5 py-2"><span class="text-amber-300 font-bold">${n}</span> ${esc(t)}</div>`).join('')}
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-4">${cards}</div>
      <p class="mt-4 text-[11px] text-slate-400 leading-relaxed">원문 링크는 국가법령정보센터·OSHA·eCFR·EPA·EUR-Lex·ASME·API·NFPA의 공식 페이지이며, 2026-12-09 기준 접속을 확인했습니다. ASME·API·NFPA 원문은 구매·구독 자료입니다.</p>`;
    lastModel = null;
  }

  /* ---------------- print / copy ---------------- */
  function print() {
    if (!lastModel) { toast('먼저 검색해 보고서를 만든 뒤 인쇄하세요.', 'warn'); return; }
    window.print();
  }

  function plainText(m) {
    const L = [];
    L.push('[법규·조문 통합 검토 보고서]');
    L.push(`검색어: ${m.q}`);
    L.push(`적용 범위: ${SCOPE_LABEL[state.scope]}`);
    L.push(`생성 기준일: ${today()} / 데이터 기준일: ${(DATA.meta || {}).dataAsOf || '-'}`);
    L.push('');
    L.push('① 핵심 통합 요약');
    if (m.main) {
      L.push('- ' + m.main.headline);
      m.mains.forEach((t) => (t.summary || []).forEach((s) => L.push('- ' + s)));
      m.mains.forEach((t) => { if (t.chain) L.push('- 연계 구조: ' + t.chain); });
    } else {
      L.push('- 직접 일치하는 큐레이션 항목이 없습니다. 아래 실시간 조회 결과와 참조 링크를 확인하세요.');
      m.domItems.slice(0, 5).forEach((x) => L.push(`- ${x.law.name} ${x.art.no} ${x.art.title}`));
      m.intlItems.slice(0, 3).forEach((x) => L.push(`- ${x.std.name} (${x.std.title})`));
    }
    L.push('');
    if (scopeIncluded('kr')) {
      L.push('② 국내 적용 법규 및 조문');
      m.domItems.forEach((it, i) => {
        L.push(`${i + 1}) ${it.law.name} ${it.art.no} ${it.art.title}`);
        L.push(`   · 기준: ${it.art.point}`);
        L.push(`   · 적용: ${it.art.target || '-'} / 주기: ${it.art.period || '-'}`);
        if (it.note) L.push(`   · 참고: ${it.note}`);
        L.push(`   · 원문: ${it.art.url}`);
      });
      if (live.data && live.q === m.q && (live.data.domestic || []).length) {
        L.push('');
        L.push('[실시간 국가법령정보센터 조회]');
        live.data.domestic.forEach((x, i) => {
          L.push(`${i + 1}) ${x.law} ${x.no} ${x.title}`);
          L.push(`   · ${x.excerpt}`);
          L.push(`   · 원문: ${x.url}`);
        });
      }
      L.push('');
    }
    if (scopeIncluded('intl')) {
      L.push('③ 해외 관련 법규 및 국제 기준');
      m.intlItems.forEach((it, i) => {
        L.push(`${i + 1}) ${it.std.name} — ${it.std.title} (${it.std.region})`);
        it.clauses.forEach((c) => {
          L.push(`   · ${c.ref} ${c.title}: ${c.point}`);
          L.push(`     국내법 비교: ${c.compare}`);
        });
        L.push(`   · 원문: ${it.std.url}`);
      });
      if (live.data && live.q === m.q && (live.data.intl || []).length) {
        L.push('');
        L.push('[실시간 eCFR 조회]');
        live.data.intl.forEach((x, i) => {
          L.push(`${i + 1}) ${x.ref} ${x.heading || ''} (${x.agency || ''})`);
          L.push(`   · ${x.excerpt}`);
          L.push(`   · 원문: ${x.url}`);
        });
      }
      L.push('');
    }
    L.push('④ 실무 이행·점검 체크포인트');
    (m.checkpoints || []).forEach((c) => L.push('□ ' + c));
    L.push('');
    L.push('⑤ 참조 링크');
    collectRefs(m).forEach((r, i) => L.push(`[${i + 1}] ${r.label} — ${r.url}`));
    L.push('');
    L.push('공식 사이트 직접 검색:');
    searchLinks(m.q).forEach((s) => L.push(`- ${s.label}: ${s.url}`));
    L.push('');
    L.push((DATA.meta || {}).disclaimer || '');
    return L.join('\n');
  }

  async function copy() {
    if (!lastModel) { toast('먼저 검색해 보고서를 만든 뒤 복사하세요.', 'warn'); return; }
    const text = plainText(lastModel);
    try {
      await navigator.clipboard.writeText(text);
      toast('보고서 텍스트를 복사했습니다.');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('보고서 텍스트를 복사했습니다.'); }
      catch (e2) { toast('복사에 실패했습니다. 브라우저 권한을 확인하세요.', 'warn'); }
      ta.remove();
    }
  }

  function focusInput() {
    if (!ready) boot();
    const el = $('lawSearchInput');
    if (el) setTimeout(() => el.focus({ preventScroll: true }), 120);
  }

  document.addEventListener('DOMContentLoaded', boot);
  if (document.readyState !== 'loading') boot();

  return { boot, setScope, chip, searchFromInput, onInput, print, copy, focusInput, renderReport };
})();
window.HL = HL;
