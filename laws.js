/* ============================================================
   HSE Insight Hub — 법규·조문 검색 & 통합 검토 보고서 (laws.js v2)
   데이터: data/lawsData.json (큐레이션)
          + /api/law-search (국가법령정보센터 실시간 조문 · eCFR · KOSHA GUIDE)
   보고서: ① 핵심 요약 ② 국내 법령[법적 의무] ③ 해외 기준
           ④ KOSHA GUIDE[권고] ⑤ 체크포인트 & 참조 링크
   ============================================================ */
const HL = (function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let DATA = null, loading = false, ready = false;
  const state = { scope: 'all', q: '', showAllTopics: false, showAllChips: false };
  const FEATURED_TOPICS = ['psv', 'psm', 'ra', 'forklift', 'inspection', 'chem'];
  const CHIP_LIMIT = 12;
  let lastModel = null;
  const LAW = {}, INT = {}, TOP = {};
  /* 화공안전 전문용어 사전(data/processSafetyTerms.json) — 약어를 한글 법령 용어로 확장한다 */
  const TERMS = {}, PST_LIST = [], PST_ALIASES = [];

  const SCOPE_LABEL = { all: '전체 (국내+해외 통합)', kr: '🇰🇷 국내법', intl: '🌐 해외법·국제기준' };

  /* 국내 조문 직행 URL — law.go.kr이 해당 조문을 화면 맨 위에 표시한다(검증 완료) */
  function lawArticleUrl(lawName, no) {
    const name = String(lawName || '').replace(/\s+/g, '');
    let art = String(no || '').replace(/\s+/g, '');
    if (!name || !art) return '';
    /* 별표는 조문 직행 주소가 없다('별표4조'가 되어 404) — 큐레이션에 적어 둔 법령 원문 주소를 쓴다 */
    if (/^별표/.test(art)) return '';
    if (!/^제/.test(art)) art = '제' + art;
    if (!/조$/.test(art)) art = art + '조';
    return 'https://www.law.go.kr/법령/' + encodeURIComponent(name) + '/' + encodeURIComponent(art);
  }

  /* eCFR 섹션 직행 URL — '29 CFR 1910.23' → title-29/section-1910.23 */
  function ecfrUrl(ref, section) {
    const m = (String(ref || '') + ' ' + String(section || '')).match(/(\d+)\s*CFR\s*(\d+\.\d+[a-z]?)/i);
    if (m) return 'https://www.ecfr.gov/current/title-' + m[1] + '/section-' + m[2];
    const sm = (String(section || '') + ' ' + String(ref || '')).match(/(\d+\.\d+[a-z]?)/);
    if (sm) {
      const sec = sm[1];
      const title = /^19(10|26|04)\./.test(sec) ? '29' : '40';
      return 'https://www.ecfr.gov/current/title-' + title + '/section-' + sec;
    }
    return '';
  }

  const HIER = { 1: '법률', 2: '시행령', 3: '시행규칙', 4: '고시·예규' };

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
    ['보호구', '개인보호구', 'ppe', '안전모', '안전화', '보안경', '보안면', '방진마스크', '방독마스크', '호흡보호구', '귀마개'],
    ['작업환경측정', '특수건강진단', '건강진단', '배치전건강진단', '수시건강진단'],
    /* 건강진단 — 법령은 '특수건강진단·일반건강진단'으로 적고 현장은 '특수검진·배치전검진'이라 부른다 */
    ['특수검진', '특검', '특수건강진단', '배치전검진', '배치전건강진단', '수시검진', '수시건강진단', '임시검진', '임시건강진단'],
    ['일반검진', '일반건강진단', '건강검진'],
    /* 건강상담·사후관리 — 근로자건강센터 상담(규칙 제27조)과 결과 조치(제210조)로 이어진다 */
    ['건강상담', '사후관리', '건강관리', '근로자건강센터', '산업보건의', '건강관리카드'],
    /* 안전보건교육 — 현장은 '안전교육주기·교육시간'이라 묻고 법령은 '정기교육·채용 시 교육·특별교육·직무교육'으로 적는다 */
    ['안전교육주기', '안전교육 주기', '안전교육', '안전보건교육', '법정교육', '법정 안전보건교육', '정기교육', '정기 안전보건교육', '특별교육', '채용시교육', '채용 시 교육', '작업내용변경교육', '작업내용 변경 시 교육', '관리감독자 교육', '관리감독자교육', '직무교육', '건설업 기초안전보건교육', '기초안전보건교육', '교육시간', '교육 주기'],
    /* 보유공지·안전거리 — 현장은 '보유공지·이격거리'라 묻고 법령은 '보유공지(별표 4·5·6·11)'·'안전거리(별표 8)'로 적는다 */
    ['보유공지', '보유 공지', '공지 너비', '공지의 너비', '안전거리', '이격거리', '이격 거리', '방유제', '경계표시', '위험물 시설 거리', '지정수량 배수', '별표 8'],
    ['작업측정', '작업환경측정'],
    ['근골', '근골격계', '근골격계질환'],
    ['뇌심혈관', '뇌심혈관계', '뇌심혈관계질환', '뇌혈관'],
    ['직무스트레스', '스트레스'],
    ['소음', '청력보호', '청력보존', 'noise'],
    ['석면', 'asbestos'],
    ['계단', 'stair', 'stairway', '계단참'],
    ['정전기', 'static electricity', 'static'],
    ['분진', 'dust'],
    ['아황산가스', 'sulfur dioxide', 'so2'],
    ['밀폐공간', '밀폐', 'confined space'],
    ['화기작업', 'hot work', '용접', 'welding'],
    ['위험물', 'flammable', '인화성'],
    ['방폭', 'explosion proof', 'explosion-proof'],
    ['위험성평가', 'risk assessment'],
    ['중대재해', '안전보건관리체계', '경영책임자'],
    ['도급업체', '도급', '도급인', '수급인', '관계수급인', '적격수급인', '하도급', '하수급인', '협력업체', '협력사', '외주업체', '외주', '하청', '원청', '안전보건총괄책임자', '안전보건협의체', 'contractor', 'contractors'],
    ['PSV', 'psv', '안전밸브', 'relief valve', '파열판', '압력방출'],
    ['LOTO', '잠금', '표지', 'lockout', 'energy control'],
    ['국소배기', '국소배기장치', '환기', '환기장치', '제어풍속'],
    /* 실무 약칭 — 법령은 '관리대상 유해물질'·'허가대상 유해물질'로 적는다 */
    ['관리대상물질', '관리대상유해물질', '관리대상 유해물질', '특별관리물질', '유해물질'],
    ['허가대상물질', '허가대상유해물질', '허가대상 유해물질'],
    ['유독물질', '인체등유해성물질', '유해화학물질'],
    ['특검', '특수건강진단'],
    ['MSDS', '물질안전보건자료', 'SDS'],
    ['BLEVE', '비등액체팽창증기폭발', '저장탱크 폭발', '액화가스'],
    ['UVCE', 'VCE', '증기운폭발', '증기운 폭발'],
    ['HAZOP', '위험과 운전분석', '공정위험성평가'],
    ['LOPA', '방호계층분석'],
    ['MOC', '변경관리', '변경요소관리'],
    ['QRA', '정량적 위험성평가'],
    ['분진폭발', '가연성 분진'],
    /* 실무에서는 '단기간 작업'이라 부르지만 법령 용어는 '단시간작업'이다 */
    ['단기간 작업', '단기간작업', '단시간 작업', '단시간작업', '단기간', '단시간'],
    /* 법령 약칭 */
    ['산안법', '산업안전보건법'],
    ['화관법', '화학물질관리법'],
    ['화평법', '화학물질의 등록 및 평가 등에 관한 법률'],
    ['중처법', '중대법', '중대재해처벌법', '중대재해 처벌 등에 관한 법률']
  ];
  const SYN = SYN_GROUPS.map((g) => g.map(norm));

  /* 선임·자격 — 현장 질문('보건관리자의 자격')에 시행령 별표 조문을 ②의 첫 근거로 놓는다 */
  const ROLE_CONCEPT = [
    { re: /보건관리자/, keys: [['osh_d', '제21조'], ['osh_d', '제20조'], ['osh', '제18조'], ['osh', '제15조']] },
    { re: /안전관리자/, keys: [['osh_d', '제17조'], ['osh_d', '제16조'], ['osh', '제17조'], ['osh', '제15조']] },
    { re: /안전보건관리책임자/, keys: [['osh', '제15조'], ['osh_d', '제14조']] },
    { re: /관리감독자/, keys: [['osh', '제16조'], ['osh_d', '제15조']] }
  ];

  /* 건강진단·건강상담 — 현장 약칭만 적어도 ② 국내 조문의 첫 근거를 해당 조문으로 놉는다.
     (조문 id·번호는 data/lawsData.json 기준) */
  const HEALTH_CONCEPT = [
    {
      /* 특수검진·배치전검진·수시검진·임시검진 → 특수건강진단 */
      re: /특검|특수\s*검진|특수\s*건강\s*진단|배치전\s*검진|배치전\s*건강\s*진단|수시\s*검진|수시\s*건강\s*진단|임시\s*검진|임시\s*건강\s*진단/,
      keys: [['osh', '제130조'], ['osh', '제132조'], ['osh', '제129조'], ['osh', '제131조'], ['osh', '제134조'],
        ['osh_r', '제201조'], ['osh_r', '제202조'], ['osh_r', '제204조'], ['osh_r', '제205조'], ['osh_r', '제209조'], ['osh_r', '제210조']]
    },
    {
      /* 일반검진·일반건강진단·건강검진 */
      re: /일반\s*검진|일반\s*건강\s*진단|건강\s*검진/,
      keys: [['osh', '제129조'], ['osh', '제132조'], ['osh_r', '제197조'], ['osh_r', '제198조'], ['osh_r', '제209조'], ['osh_r', '제210조']]
    },
    {
      /* 근로자 건강 상담·사후관리 — 결과 조치(제132조)·사후관리(규칙 제210조)·건강관리카드·직무스트레스 */
      re: /건강\s*상담|사후\s*관리|근로자\s*건강\s*센터|산업\s*보건의|건강\s*관리\s*카드|건강관리카드|직무\s*스트레스|뇌심혈관/,
      keys: [['osh', '제132조'], ['osh', '제134조'], ['osh', '제137조'], ['osh_r', '제210조'], ['osh_r', '제209조'],
        ['osh_r', '제215조'], ['osh_r', '제27조'], ['osh_std', '제669조']]
    }
  ];

  /* 법정 안전보건교육 — 주기·시간은 시행규칙 제26조가 별표 4로 위임한다.
     '안전교육주기' 같은 현장 말만 적어도 ② 국내 조문의 첫 근거를 해당 조문으로 놉는다. */
  const EDUCATION_CONCEPT = [
    {
      re: /안전\s*교육|안전보건\s*교육|법정\s*교육|정기\s*교육|정기안전교육|특별\s*교육|채용\s*시?\s*교육|작업내용\s*변경\s*시?\s*교육|관리감독자\s*교육|직무\s*교육|기초\s*안전\s*보건\s*교육|기초안전보건교육|교육\s*주기|교육시간/,
      keys: [['osh', '제29조'], ['osh_r', '제26조'], ['osh', '제31조'], ['osh_r', '제28조'], ['osh', '제32조'], ['osh_r', '제29조'], ['osh_r', '제27조']]
    }
  ];

  /* 보유공지·안전거리 — 위험물 시설 주위 공지 너비는 조문이 아니라 시행규칙 별표(4·5·6·11)에 있고,
     화학설비 안전거리는 안전보건규칙 제271조·별표 8에 있다. 그 조문·별표를 ②의 첫 근거로 놉는다. */
  const CLEARANCE_CONCEPT = [
    {
      re: /보유\s*공지|공지\s*너비|이격\s*거리|방유제|안전\s*거리/,
      keys: [['hazmat_r', '별표 4'], ['hazmat_r', '별표 6'], ['hazmat_r', '별표 5'], ['hazmat_r', '별표 11'],
        ['hazmat_r', '제28조'], ['hazmat_r', '제30조'], ['hazmat_r', '제29조'], ['hazmat_r', '제35조'],
        ['osh_std', '제271조'], ['osh_std', '제272조']]
    }
  ];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function escRe(s) {
    return String(s == null ? '' : s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
      resetLawFamilies();
      (DATA.intl || []).forEach((s) => { INT[s.id] = s; });
      (DATA.topics || []).forEach((t) => { TOP[t.id] = t; });
      /* 전문용어 사전 — 없거나 깨져도 기존 검색은 그대로 동작한다 */
      try {
        const tr = await fetch('data/processSafetyTerms.json', { cache: 'no-cache' });
        if (tr.ok) {
          const td = await tr.json();
          (td.terms || []).forEach((t) => {
            if (!t || !t.id) return;
            TERMS[t.id] = t;
            PST_LIST.push(t);
            (t.aliases || []).forEach((a) => {
              const k = norm(a);
              if (k && k.length >= 2) PST_ALIASES.push({ key: k, raw: String(a), t });
            });
          });
          PST_ALIASES.sort((a, b) => b.key.length - a.key.length);
        }
      } catch (e) { /* 사전 로드 실패는 무시 */ }
      ready = true;
      renderScope();
      renderChips();
      // 공유 링크 지원: ?q=PSV#laws
      try {
        const q0 = (new URLSearchParams(location.search).get('q') || '').trim();
        if (q0 && !state.q) {
          state.q = q0;
          const el = $('lawSearchInput');
          if (el) el.value = q0;
        }
      } catch (e) { /* ignore */ }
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
      ['kr', '🇰🇷 국내법 · KOSHA GUIDE'],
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
    const list = ['BLEVE', 'UVCE', 'HAZOP', 'LOPA', 'MOC', '분진폭발', 'PSV', '지게차', '안전검사', '기계방호장치', '조도', '석면', '계단', '보일러', '전기안전', '가스', '온실가스',
      '크레인', '고소작업대', '보호구', '방호조치', '안전인증', 'PSM', '위험성평가', 'LOTO', 'QRA', '특수검진', '근로자 건강상담',
      '화기작업', '밀폐공간', '관리대상물질', '유해화학물질', '위험물 지정수량', '보유공지', '안전거리', '방유제', '방폭', '중대재해 안전보건관리체계', '도급업체 안전관리',
      '안전작업허가서', '국소배기장치', '대기·수질·폐기물', 'Seveso', 'OSHA'];
    const shown = state.showAllChips ? list : list.slice(0, CHIP_LIMIT);
    const rest = list.length - shown.length;
    const more = list.length > CHIP_LIMIT
      ? `<button type="button" onclick="HL.toggleChips()" class="px-2.5 py-1 rounded-full bg-white hover:bg-amber-50 text-navy-800 text-[11.5px] font-bold border border-slate-300 transition">${state.showAllChips ? '접기 ▴' : '+ 더보기 (' + rest + ')'}</button>`
      : '';
    $('lawChips').innerHTML = `<span class="text-[11px] font-semibold text-slate-400 mr-1 self-center">추천 검색어</span>` +
      shown.map((c) => `<button type="button" onclick="HL.chip('${esc(c)}')" class="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-amber-100 hover:text-amber-800 text-slate-600 text-[11.5px] font-medium border border-slate-200 transition">${esc(c)}</button>`).join('') + more;
  }

  function toggleChips() {
    state.showAllChips = !state.showAllChips;
    renderChips();
  }

  function toggleTopics() {
    state.showAllTopics = !state.showAllTopics;
    renderStart();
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

  /* ---------------- 전문용어 사전 ---------------- */
  function termRe(key) {
    return new RegExp('(?<![a-z0-9])' + Array.from(key).map(escRe).join('\\s*') + '(?![a-z0-9])', 'i');
  }
  /** 질의에서 사전 용어를 찾는다(영문 약어는 단어 경계, 한글은 부분일치). 상위 2개까지. */
  function detectTerm(q) {
    if (!PST_ALIASES.length) return [];
    const nq = norm(q);
    const raw = String(q || '');
    const hits = [];
    PST_ALIASES.forEach((e) => {
      const hit = /^[a-z0-9]+$/.test(e.key) ? termRe(e.key).test(raw) : nq.indexOf(e.key) > -1;
      if (!hit) return;
      const dup = hits.find((h) => h.t.id === e.t.id);
      if (dup) { dup.score = Math.max(dup.score, e.key.length); return; }
      hits.push({ t: e.t, score: e.key.length });
    });
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, 2);
  }

  /* ---------------- matching ---------------- */
  /* 단독으로는 근거가 되지 못하는 일반어 — 검색 토큰에서 제외한다. */
  const STOP_TERMS = new Set(['기준', '법규', '규정', '법', '법령', '제도', '안전', '관리', '조치', '점검', '절차', '방법', '사항', '내용', '경우', '때', '관련', '의무', '검사', '작업', '사업', '위험', '보건', '산업', '설비', '시설',
    /* 일반 복합어 — '안전관리'가 '안전관리자·안전관리전문기관' 제목에 걸려 엉뚱한 조문을 끌어온다 */
    '안전관리', '안전보건관리', '안전보건', '안전대책', '관리계획', '안전관리계획', '안전보건관리계획', '보건관리', '안전보건조치', '안전보건활동']);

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
    /* 전문용어 사전의 한글 확장어(BLEVE → 비등액체·저장탱크·안전밸브 등)를 함께 검색한다 */
    const pt = detectTerm(q)[0];
    if (pt) (pt.t.core || []).concat(pt.t.extra || []).forEach((x) => { const n = norm(x); if (n) out.add(n); });
    const all = [...out].filter((t) => t.length >= 1);
    const kept = all.filter((t) => !STOP_TERMS.has(t));
    /* 질문이 전부 일반어로만 이루어진 경우(예: '기준')에만 원래 토큰을 쓴다. */
    return kept.length ? kept : all;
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

  /* ---------------- 법령명 직접 지칭 검색 ---------------- */
  const LAW_ALIASES = {
    '산안법': '산업안전보건법',
    '화관법': '화학물질관리법',
    '화평법': '화학물질의 등록 및 평가 등에 관한 법률',
    '중처법': '중대재해 처벌 등에 관한 법률',
    '중대재해처벌법': '중대재해 처벌 등에 관한 법률',
    '중대법': '중대재해 처벌 등에 관한 법률',
    '고압가스법': '고압가스 안전관리법',
    '위험물법': '위험물안전관리법',
    '소방시설법': '소방시설 설치 및 관리에 관한 법률',
    '화재예방법': '화재의 예방 및 안전관리에 관한 법률',
    '안전보건규칙': '산업안전보건기준에 관한 규칙',
    '산안규칙': '산업안전보건기준에 관한 규칙'
  };
  /* LAW는 boot()에서 data/lawsData.json을 받은 뒤에 채워진다.
     예전에는 스크립트 로드 시점에 한 번만 계산해서 항상 빈 목록이었고,
     그래서 '법령명+조문번호' 검색이 법령 지칭으로 인식되지 않았다. */
  let LAW_FAMILIES_CACHE = null;
  function lawFamilies() {
    if (LAW_FAMILIES_CACHE) return LAW_FAMILIES_CACHE;
    const out = [];
    Object.values(LAW).forEach((l) => {
      const n = String((l && l.name) || '');
      if (!n || /시행령$|시행규칙$/.test(n)) return;
      const members = [n];
      if (!/규칙$/.test(n)) members.push(n + ' 시행령', n + ' 시행규칙');
      out.push({ name: n, members });
    });
    LAW_FAMILIES_CACHE = out;
    return out;
  }
  function resetLawFamilies() { LAW_FAMILIES_CACHE = null; }

  /** 검색어가 법령명을 직접 가리키면 그 법령과 소속 법령(시행령·시행규칙)을 돌려준다 */
  function lawTarget(q) {
    const raw = String(q || '');
    const nq = norm(raw);
    if (!nq || nq.length < 4) return null;
    let best = null;
    const consider = (name, canonical) => {
      const key = norm(name);
      if (!key || key.length < 4) return;
      let score = 0;
      if (nq === key) score = 1000 + key.length;
      else if (nq.startsWith(key)) score = 800 + key.length;
      else if (key.startsWith(nq)) score = 600 + nq.length * 2 - (key.length - nq.length);
      if (!score) return;
      if (!best || score > best.score) best = { score, key, canonical };
    };
    lawFamilies().forEach((f) => f.members.forEach((m) => consider(m, f.name)));
    Object.keys(LAW_ALIASES).forEach((a) => consider(a, LAW_ALIASES[a]));
    if (!best) return null;
    const family = lawFamilies().find((f) => f.name === best.canonical);
    if (!family) return null;
    const am = raw.match(/제\s*(\d{1,4})\s*조(?:\s*의\s*(\d{1,2}))?/);
    const articleNo = am ? '제' + am[1] + '조' + (am[2] ? '의' + Number(am[2]) : '') : '';
    return {
      name: family.name,
      keyNorm: best.key,
      members: family.members,
      names: family.members.map(norm),
      articleRef: !!articleNo,
      articleNo
    };
  }

  /** 소속 법령이면 순번(법 0·시행령 1·시행규칙 2), 아니면 9 */
  function lawFamilyIdx(lawName, target) {
    if (!target) return 9;
    const i = target.names.indexOf(norm(lawName));
    return i >= 0 ? i : 9;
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
    const target = lawTarget(q);
    const out = [];
    Object.values(LAW).forEach((l) => {
      const famIdx = target ? lawFamilyIdx(l.name, target) : 9;
      (l.articles || []).forEach((a) => {
        const titleHay = (a.title || '') + ' ' + (a.no || '');
        const bodyHay = [l.name, l.short, a.point, a.target, (a.tags || []).join(' ')].join(' ');
        const t1 = scoreText(ts, titleHay, 2);
        const t2 = scoreText(ts, bodyHay, 1);
        let score = t1.s + t2.s;
        let targetNote = '';
        if (target) {
          if (famIdx < 9) {
            /* 법령명을 직접 지칭했으면 그 법령·시행령·시행규칙 소속 조문이 1순위 */
            score += 120;
            /* 조문번호까지 지정했으면 그 조문을 1순위로 */
            if (target.articleNo && norm(a.no) === norm(target.articleNo)) score += 300;
          } else if (!target.articleRef && norm(bodyHay).includes(target.keyNorm)) {
            /* 다른 법령이 법령명만 인용한 조문은 소속 조문 뒤로 */
            score = Math.min(score, 20);
          }
          /* 법령명+조문번호를 지정했으면 다른 법령의 같은 번호 조문은 싣지 않는다 */
          if (target.articleNo && famIdx >= 9) score = -1;
        }
        /* 소속 법령의 목적·정의 조문은 검색어가 없어도 법령 개요로 보여 준다 */
        const overview = target && famIdx < 9 && !target.articleRef
          && (/^제1조$/.test(a.no) || /^제2조$/.test(a.no) || /목적|정의|총칙/.test(String(a.title || '')));
        if (overview) targetNote = '법령 개요(목적·정의) 조문';
        if (!overview && !(score > 0 && (t1.hit || t2.hit))) return;
        out.push({ law: l, art: a, score: overview && !score ? 200 - famIdx * 10 : score, hits: t1.hit + t2.hit, titleHit: t1.hit, targetNote });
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
  function hierOfName(law) {
    const n = String((law && law.name) || '');
    const kind = String((law && law.kind) || '');
    if (/시행규칙$/.test(n) || /규칙$/.test(n)) return 3;
    if (/시행령$/.test(n) || /대통령령/.test(kind)) return 2;
    if (/고시|훈령|예규|지침$/.test(n) || /고시/.test(kind)) return 4;
    if (/법$/.test(n) || /법률/.test(kind)) return 1;
    return 2;
  }

  /* ---------------- 물질·주제별 대표 조문(여러 법령 함께 보기) ---------------- */
  /* 조문 본문에 물질명이 없고 별표로만 정해지는 물질 — 여러 법령의 핵심 조문을 함께 놓는다.
     (예: 유기과산화물 = 위험물안전관리법 제5류 위험물 + 산안규칙 폭발성 물질 + 화학물질관리법 취급기준) */
  const SUBSTANCE_ANCHORS = [
    {
      re: /과산화물|자기반응성/,
      keys: [
        ['hazmat', '제5조', '유기과산화물은 위험물안전관리법상 제5류 위험물(자기반응성물질 및 유기과산화물) — 지정수량 이상은 제조소등에서만 저장·취급'],
        ['hazmat_r', '제49조', '제조소등에서의 저장·취급 기준은 시행규칙 별표 18 — 혼재 금지·용기 적재·경계표시'],
        ['cca', '제13조', '유해화학물질 취급기준 — 화학사고 예방대책·방재장비·혼합 보관 금지'],
        ['hazmat', '제4조', '지정수량 미만 위험물의 저장·취급은 시·도 조례의 기술상 기준'],
        ['hazmat', '제6조', '위험물시설(제조소등) 설치·변경은 시·도지사 허가']
      ]
    }
  ];
  function substanceAnchors(q) {
    const out = [];
    SUBSTANCE_ANCHORS.forEach((g) => {
      if (!g.re.test(String(q || ''))) return;
      g.keys.forEach(([lid, no, note]) => out.push({ lid, no, note }));
    });
    return out;
  }

  /** 한 법령이 자동 매칭 목록을 독점하지 않게 법령별로 번갈아 놓는다 */
  function diversifyByLawAuto(rows) {
    if (!rows || rows.length < 4) return rows || [];
    const top = rows[0].score || 0;
    const groups = new Map();
    rows.forEach((r) => {
      const k = (r.law && r.law.name) || '';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    });
    if (groups.size < 2) return rows;
    const major = [...groups.entries()]
      .filter(([, arr]) => (arr[0].score || 0) >= top * 0.45)
      .sort((a, b) => (b[1][0].score || 0) - (a[1][0].score || 0));
    const used = new Set();
    const out = [];
    let round = 0;
    while (major.some(([, arr]) => arr.length > round)) {
      major.forEach(([, arr]) => {
        const x = arr[round];
        if (x && !used.has(x)) { used.add(x); out.push(x); }
      });
      round += 1;
    }
    rows.forEach((x) => { if (!used.has(x)) out.push(x); });
    return out;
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
    const termHit = (detectTerm(q)[0] || {}).t || null;
    /* 전문용어를 물었을 때는 주제 요약 대신 용어 카드를 앞세운다 — 'BLEVE'를 PSV 주제로 라벨링하지 않는다 */
    if (termHit) mains.length = 0;
    /* 사전 대표 조문은 ②에서도 앞에 놓는다(정렬용 키) */
    const termKeys = [];
    /* 법정 안전보건교육 — 교육시간·주기 조문을 ②의 첫 근거로 놉는다. 교육 질문이면 건강진단·선임 개념보다 먼저 */
    const eduHit = EDUCATION_CONCEPT.find((c) => c.re.test(String(q || '')));
    if (eduHit) {
      eduHit.keys.forEach(([lid, no]) => {
        const L = LAW[lid], a = articleOf(lid, no);
        if (L && a) { pushDom(L, a, '법정교육 주기·시간 조문'); termKeys.push(norm(L.name) + '|' + norm(a.no)); }
      });
    }
    /* 보유공지·안전거리 — 시설별 공지 너비(별표 4·5·6·11)와 안전보건규칙 별표 8을 ②의 첫 근거로 놉는다 */
    const clearanceHit = CLEARANCE_CONCEPT.find((c) => c.re.test(String(q || '')));
    if (clearanceHit) {
      clearanceHit.keys.forEach(([lid, no]) => {
        const L = LAW[lid], a = articleOf(lid, no);
        if (L && a) { pushDom(L, a, '보유공지·안전거리 핵심 조문'); termKeys.push(norm(L.name) + '|' + norm(a.no)); }
      });
    }
    /* 건강진단·건강상담 약칭 — 해당 조문을 ②의 첫 근거로 놉는다(작업환경측정·보호구보다 앞) */
    const healthHit = eduHit ? null : HEALTH_CONCEPT.find((c) => c.re.test(String(q || '')));
    if (healthHit) {
      healthHit.keys.forEach(([lid, no]) => {
        const L = LAW[lid], a = articleOf(lid, no);
        if (L && a) { pushDom(L, a, '건강진단·건강상담 핵심 조문'); termKeys.push(norm(L.name) + '|' + norm(a.no)); }
      });
    }
    /* 선임·자격 — 법 조문보다 시행령 별표(자격 목록)를 먼저 (단 '관리감독자 교육' 같은 교육 질문은 교육 조문이 먼저) */
    const roleHit = eduHit ? null : ROLE_CONCEPT.find((c) => c.re.test(String(q || '')));
    if (roleHit) {
      mains.length = 0;
      roleHit.keys.forEach(([lid, no]) => {
        const L = LAW[lid], a = articleOf(lid, no);
        if (L && a) { pushDom(L, a, '선임·자격 기준 조문'); termKeys.push(norm(L.name) + '|' + norm(a.no)); }
      });
    }
    /* 전문용어 사전의 대표 조문을 ②의 첫 근거로 놓는다(BLEVE → 안전밸브·파열판·고압가스법 등) */
    if (termHit) {
      (termHit.domestic || []).forEach((d) => {
        const L = LAW[d.law], a = articleOf(d.law, d.no);
        if (L && a) { pushDom(L, a, d.note || '전문용어 사전 대표 조문'); termKeys.push(norm(L.name) + '|' + norm(a.no)); }
      });
    }
    mains.forEach((t) => {
      (t.domestic || []).forEach((d) => {
        const L = LAW[d.law], a = articleOf(d.law, d.no);
        if (L && a) pushDom(L, a, d.note);
      });
    });

    const auto = diversifyByLawAuto(searchArticles(q));
    /* 물질·주제 검색이면 여러 법령의 대표 조문을 먼저 놓는다(한 법령만 보여 주지 않게) */
    substanceAnchors(q).forEach((a) => {
      const L = LAW[a.lid], art = articleOf(a.lid, a.no);
      if (L && art) pushDom(L, art, a.note || '물질·주제 관련 대표 조문');
    });
    const autoLimit = mains.length ? 26 : 18;
    auto.forEach((r) => {
      if (domItems.length >= autoLimit) return;
      pushDom(r.law, r.art, r.targetNote || (mains.length ? '' : '검색어 토큰 자동 매칭'));
    });

    /* 해외 기준 */
    const intlItems = [];
    const seenStd = new Set();
    /* 전문용어 사전의 해외 기준을 ③의 첫 근거로 놓는다(BLEVE → OSHA 1910.119·1910.110, NFPA 30, API 520/521 등) */
    if (termHit) {
      (termHit.overseas || []).forEach((o) => {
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
        intlItems.push({ std: S, clauses, note: o.note || '전문용어 사전 대표 기준' });
      });
    }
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

    return { q, mains, main: mains[0] || null, topics, domItems, intlItems, checkpoints, termKeys, term: (detectTerm(q)[0] || {}).t || null };
  }

  /* ---------------- 실시간 데이터 헬퍼 ---------------- */
  function liveData(q) {
    return (live.data && live.q === q) ? live.data : null;
  }
  function liveDom(q) { const d = liveData(q); return (d && d.domestic) || []; }
  function liveIntl(q) { const d = liveData(q); return (d && d.intl) || []; }
  function liveKosha(q) { const d = liveData(q); return (d && d.kosha) || []; }
  /** 폐지된 KOSHA GUIDE인가 */
  function isAbolishedGuide(g) {
    return /^폐지/.test(String((g && g.status) || '').replace(/\s+/g, ''));
  }
  /** ④ KOSHA GUIDE[권고]에 실제로 표시되는 현행 지침 — 폐지는 권고 건수에서 뺀다 */
  function koshaCurrent(q) { return liveKosha(q).filter((g) => !isAbolishedGuide(g)); }
  /** 폐지된 지침(참고용) — 권고로 세지 않고 따로 표시한다 */
  function koshaAbolished(q) {
    const d = liveData(q);
    return (((d && d.koshaAbolished) || []).filter(isAbolishedGuide));
  }
  /** KOSHA GUIDE 카드 본문 — 규정명 반복·개정 이력 머리말은 걷어낸다 */
  function koshaBody(g) {
    let b = String(g.excerpt || g.summary || '').trim();
    b = b.replace(/\s*[○◦◯〇ㅇo]\s*작성자[\s\S]*$/, '')
      .replace(/\s*[○◦◯〇ㅇo]\s*제\s*[·ㆍ?？]\s*개정[\s\S]*$/, '')
      .replace(/^\s*(기술지원규정의\s*|안전보건기술지침의\s*)?개요\s*/, '')
      .replace(/^가이드\s*명칭\s*변경\s*/, '')
      .replace(/\s*개요\s*$/, '').trim();
    if (!b || b.length < 60) return '';
    if (/\d{4}\s*년\s*\d{0,2}\s*월?.{0,12}(제정|개정)/.test(b.slice(0, 120)) && /변경|통폐합|폐지/.test(b.slice(0, 200))) return '';
    if (/기술지원규정 개편|연계표|필수사항 추가|현행화하여 개정/.test(b)) return '';
    const n = norm(g.name).slice(0, 10);
    if (n && norm(b).slice(0, 12) === n.slice(0, 12)) {
      const rest = b.slice(g.name.length).replace(/^[\s:·-]+/, '');
      return rest.length >= 40 ? rest : '';
    }
    return b;
  }

  /* ---------------- HTML renderers ---------------- */
  function refLink(url, label, cls) {
    return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" class="${cls || 'inline-flex items-center gap-1 text-[11.5px] font-semibold text-navy-700 hover:text-orange-600 underline underline-offset-2 break-all'}">${esc(label || '원문')}
      <svg viewBox="0 0 24 24" fill="none" class="w-3 h-3 shrink-0" aria-hidden="true"><path d="M14 4h6v6M20 4l-8 8M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></a>`;
  }

  function scopeIncluded(scope) {
    return state.scope === 'all' || state.scope === scope;
  }

  /* 보고서에 실제로 표시되는 건수 — ①②③④의 목록과 같은 기준으로 센다.
     (요약·상태줄이 본문보다 많은 수를 보여 주지 않도록 한 군데에서 계산한다) */
  function reportCounts(m) {
    return {
      dom: scopeIncluded('kr') ? domAll(m).length : 0,
      intl: scopeIncluded('intl') ? (m.intlItems.length + liveIntl(m.q).length) : 0,
      kosha: scopeIncluded('kr') ? koshaCurrent(m.q).length : 0
    };
  }

  function liveBadge(m) {
    if (live.loading && live.q === state.q) {
      return `<span class="inline-flex items-center gap-1.5 rounded-full bg-sky-50 border border-sky-200 text-sky-800 text-[11px] font-semibold px-2.5 py-1">
        <span class="w-2 h-2 rounded-full bg-sky-500 animate-pulse"></span>실시간 법령·KOSHA GUIDE 조회 중…</span>`;
    }
    if (live.data && live.q === state.q) {
      const c = m ? reportCounts(m) : { dom: 0, intl: 0, kosha: 0 };
      const parts = [];
      if (scopeIncluded('kr')) parts.push(`국내 조문 ${c.dom}`);
      if (scopeIncluded('intl')) parts.push(`해외 ${c.intl}`);
      if (scopeIncluded('kr')) parts.push(`KOSHA GUIDE ${c.kosha}`);
      return `<span class="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold px-2.5 py-1">
        <span class="w-2 h-2 rounded-full bg-emerald-500"></span>실시간 조회 완료 · ${parts.join(' · ')} <span class="font-normal text-emerald-700">(보고서 반영 기준)</span></span>`;
    }
    if (live.error && live.q === state.q) {
      return `<span class="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold px-2.5 py-1">실시간 조회 실패 · 큐레이션 결과만 표시</span>`;
    }
    return '';
  }

  function badge(text, kind) {
    const map = {
      law: 'bg-navy-900 text-white',
      intl: 'bg-sky-700 text-white',
      kosha: 'bg-emerald-600 text-white'
    };
    return `<span class="inline-flex items-center gap-1 rounded-md ${map[kind] || 'bg-slate-700 text-white'} text-[10.5px] font-bold px-2 py-0.5">${esc(text)}</span>`;
  }

  function reportHeader(m) {
    const sourceLine = state.scope === 'intl'
      ? 'eCFR (29·40 CFR) · EUR-Lex · OSHA'
      : state.scope === 'kr'
        ? '국가법령정보센터 · KOSHA GUIDE'
        : '법령정보센터 · eCFR · KOSHA';
    return `
    <div class="law-print-block rounded-2xl bg-gradient-to-br from-navy-900 to-navy-800 text-white p-5 sm:p-6 shadow-sm">
      <div class="flex items-start justify-between gap-3 flex-wrap">
        <div class="min-w-0">
          <p class="text-[11px] font-semibold text-amber-300 tracking-wide">통합 법규 검토 보고서 · INTEGRATED LEGAL REVIEW</p>
          <h2 class="mt-1 text-xl sm:text-2xl font-bold tracking-tight break-words">${esc(m.q)}</h2>
          <p class="mt-1.5 text-[12px] text-slate-300 break-keep">${m.term ? esc(m.term.label) : (m.main ? esc(m.main.label) : '검색어 기반 통합 검토 (큐레이션 + 실시간 법령 + KOSHA GUIDE)')}</p>
          <div class="mt-2 print-hide">${liveBadge(m)}</div>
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
        <div class="rounded-lg bg-white/5 border border-white/10 px-3 py-2"><dt class="text-slate-400">실시간 출처</dt><dd class="font-semibold mt-0.5">${esc(sourceLine)}</dd></div>
      </dl>
    </div>`;
  }

  function sectionTitle(no, title, sub, badges) {
    return `<div class="flex items-baseline gap-2 mb-3 flex-wrap">
      <span class="w-6 h-6 shrink-0 rounded-lg bg-navy-900 text-white text-[11px] font-bold flex items-center justify-center">${no}</span>
      <h3 class="text-[15px] font-bold text-navy-900">${esc(title)}</h3>
      ${(badges || []).map((b) => badge(b[0], b[1])).join('')}
      ${sub ? `<span class="text-[11px] text-slate-400">${esc(sub)}</span>` : ''}
    </div>`;
  }

  /* ⓪ 전문용어 카드 — BLEVE·HAZOP 같은 약어를 정의·메커니즘·방지대책으로 먼저 설명한다 */
  function renderTermCard(m) {
    const t = m && m.term;
    if (!t) return '';
    const bullets = (arr) => (arr || []).map((x) => `<li class="flex gap-1.5"><span class="shrink-0 text-orange-500 mt-px">•</span><span class="break-keep">${esc(x)}</span></li>`).join('');
    const caseHtml = (t.cases || []).length
      ? `<div class="mt-2 rounded-xl bg-white border border-slate-200 p-3">
          <p class="text-[11.5px] font-bold text-navy-900 mb-1.5">대표 사례</p>
          <ul class="space-y-1.5 text-[11.5px] text-slate-700">${(t.cases || []).map((c) => `<li class="break-keep">${esc(c.note)}${c.url ? ' ' + refLink(c.url, '사례 원문') : ''}</li>`).join('')}</ul>
        </div>`
      : '';
    const linksHtml = (t.links || []).length
      ? `<div class="mt-2 flex flex-wrap gap-x-3 gap-y-1">${(t.links || []).map((l) => refLink(l.url, l.label)).join('')}</div>`
      : '';
    const expand = (t.core || []).concat(t.extra || []).slice(0, 10);
    return `
    <div class="law-print-block rounded-2xl border border-amber-200 bg-amber-50/50 p-4 sm:p-5">
      <div class="flex items-baseline gap-2 flex-wrap">
        <span class="text-lg">${esc(t.emoji || '📖')}</span>
        <h3 class="text-[15px] font-bold text-navy-900">${esc(t.label)}</h3>
        ${t.category ? badge(t.category, 'intl') : ''}
        <span class="text-[11px] text-slate-400">전문용어 해설 · 발생 메커니즘 · 방지대책</span>
      </div>
      <p class="mt-2 text-[12.5px] leading-relaxed text-slate-700 break-keep">${esc(t.definition)}</p>
      <div class="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div class="rounded-xl bg-white border border-slate-200 p-3">
          <p class="text-[11.5px] font-bold text-navy-900 mb-1.5">발생 메커니즘</p>
          <ul class="space-y-1 text-[11.5px] text-slate-700">${(t.mechanism || []).map((x) => `<li class="break-keep">${esc(x)}</li>`).join('')}</ul>
        </div>
        <div class="rounded-xl bg-white border border-slate-200 p-3">
          <p class="text-[11.5px] font-bold text-navy-900 mb-1.5">핵심 방지대책</p>
          <ul class="space-y-1 text-[11.5px] text-slate-700">${bullets(t.prevention)}</ul>
        </div>
      </div>
      ${(t.practice || []).length ? `<div class="mt-2 rounded-xl bg-white border border-slate-200 p-3"><p class="text-[11.5px] font-bold text-navy-900 mb-1.5">실무 포인트</p><ul class="space-y-1 text-[11.5px] text-slate-700">${bullets(t.practice)}</ul></div>` : ''}
      ${caseHtml}
      ${expand.length ? `<p class="mt-2 text-[10.5px] text-slate-500 break-keep">검색어 확장: <span class="font-semibold text-slate-700">${esc(expand.join(' · '))}</span> 등 관련 한글 용어로 국내 조문·해외기준·KOSHA GUIDE를 함께 조회합니다.</p>` : ''}
      ${linksHtml}
    </div>`;
  }

  /* ① 통합 검토 보고서 — 개요 · 핵심 의무·수치 · 국내/해외/KOSHA 비교 */
  function renderSummary(m) {
    const t = m.main;
    /* 범위 필터: 선택한 범위에 속하지 않는 근거는 ①단계에서부터 가져오지 않는다 */
    const ld = scopeIncluded('kr') ? liveDom(m.q) : [];
    const li = scopeIncluded('intl') ? liveIntl(m.q) : [];
    const lk = scopeIncluded('kr') ? koshaCurrent(m.q) : [];
    const lkAbolished = scopeIncluded('kr') ? koshaAbolished(m.q) : [];

    const shortLaw = (n) => String(n || '')
      .replace(/산업안전보건기준에 관한 규칙/g, '안전보건규칙')
      .replace(/산업안전보건법 시행규칙/g, '산안법 시행규칙')
      .replace(/산업안전보건법 시행령/g, '산안법 시행령')
      .replace(/산업안전보건법/g, '산안법');
    const trim = (v, n) => { const x = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
    /* KOSHA 카드 본문이 작성자·개정 이력 머리말뿐이면 요약 대신 안내 문구 */
    const koshaBrief = (g) => {
      const b = String(koshaBody(g) || g.summary || '').trim();
      if (!b) return '권고 기술지침';
      if (/작성자|개정자|개정\s*경과|연혁/.test(b.slice(0, 90))) return '권고 기술지침 — 상세 절차는 ④ 본문·공단 포털 원문 참조';
      return b;
    };

    /* 핵심 의무·수치 — 실시간 현행 조문 우선, 없으면 큐레이션 */
    const items = [];
    /* 실시간 조문에 수치·주기가 없으면 큐레이션 주기 표기를 빌려온다 */
    const curatedOf = (lawName, no) => (m.domItems || []).find((d) => norm(d.law.name) === norm(lawName) && norm(d.art.no) === norm(no));
    if (scopeIncluded('kr')) {
      ld.slice(0, 5).forEach((x) => {
        const core = (x.keyClauses || [])[0];
        const figs = (x.figures || []).slice(0, 4);
        const cur = curatedOf(x.law, x.no);
        items.push({
          head: `${x.law} ${x.no}(${x.title || ''})`,
          shortHead: `${shortLaw(x.law)} ${x.no}`,
          /* 큐레이션 요약이 있으면 그쪽을 — 현행 조문 본문은 ②에서 함께 보여 준다(별표 내용은 조문에 없다) */
          body: (cur && cur.art.point) ? cur.art.point : ((core && core.text) || x.excerpt || ''),
          figures: figs.length ? figs : (cur && cur.art.period && cur.art.period.length <= 30 ? [cur.art.period] : []),
          url: lawArticleUrl(x.law, x.no) || x.url
        });
      });
      if (!items.length) {
        m.domItems.slice(0, 4).forEach((it) => items.push({
          head: `${it.law.name} ${it.art.no}(${it.art.title || ''})`,
          shortHead: `${shortLaw(it.law.name)} ${it.art.no}`,
          body: it.art.point || '',
          figures: [it.art.period, it.art.target].filter(Boolean),
          url: lawArticleUrl(it.law.name, it.art.no) || it.art.url
        }));
      }
    } else {
      /* 해외법 범위 — 같은 표를 해외 조항 단위로 채운다 */
      m.intlItems.forEach((it) => it.clauses.slice(0, 2).forEach((c) => items.push({
        head: `${it.std.name} ${c.ref}`,
        shortHead: c.title,
        body: c.point || c.compare || '',
        figures: [],
        url: ecfrUrl(it.std.name) || it.std.url
      })));
      li.slice(0, 3).forEach((x) => items.push({
        head: `${x.ref} ${x.heading || ''}`.trim(),
        shortHead: x.heading || '',
        body: x.excerpt || '',
        figures: [],
        url: x.url
      }));
    }
    const koshaTop = lk[0] || null;
    const intlTop = li[0] || null;
    const intlCurated = m.intlItems[0] || null;

    /* 건수는 ②③④에 실제로 표시되는 목록과 같은 기준(reportCounts)으로 센다 */
    const c = reportCounts(m);
    const domCount = c.dom, intlCount = c.intl, koshaCount = c.kosha;
    const top = items[0];

    let overview;
    if (scopeIncluded('kr') && top) {
      const fig = top.figures.filter(Boolean).join(' · ');
      const parts = [];
      if (domCount) parts.push(`국내 조문 ${domCount}건`);
      if (intlCount) parts.push(`해외 기준 ${intlCount}건`);
      if (koshaCount) parts.push(`KOSHA GUIDE ${koshaCount}건`);
      overview = `「${m.q}」에 대해 ${parts.join(' · ')}을 대조했습니다. 국내 핵심 근거는 ${top.head}이며, ${fig ? '조문에 명시된 수치·주기는 ' + fig + '입니다.' : '세부 요건은 아래 표와 ②의 조문 본문에서 확인하세요.'}`
        + (koshaTop ? ` KOSHA ${koshaTop.code || ''}「${koshaTop.name}」은 같은 주제의 권고 기술지침입니다.` : '')
        + (scopeIncluded('intl') && (intlTop || intlCurated) ? ` 해외 기준(${intlTop ? (intlTop.ref || '') + ' ' + (intlTop.heading || '') : intlCurated.std.name})과 비교해 설계·서면절차 요건을 보완하세요.` : '');
    } else if (scopeIncluded('intl') && (intlTop || intlCurated)) {
      const src = intlTop ? `${intlTop.ref || ''} ${intlTop.heading || ''}`.trim() : `${intlCurated.std.name} — ${intlCurated.std.title}`;
      overview = `「${m.q}」에 대해 해외 기준 ${intlCount}건을 정리했습니다. 핵심 조항은 ${src}입니다. 국내 법적 의무는 범위를 '🇰🇷 국내법'으로 바꿔 확인하세요.`;
    } else if (scopeIncluded('kr') && t && t.headline) {
      overview = t.headline;
    } else {
      overview = `「${m.q}」에 대해 이 범위에서 매칭된 근거가 아직 없습니다. 검색어를 ${state.scope === 'intl' ? '영문 규정명·조항 번호' : '조문·물질·작업 유형'} 중심으로 바꾸거나 ⑤의 공식 사이트 검색을 이용하세요.`;
    }

    /* 실시간 조회가 끝나기 전에는 0건 대신 '조회 중'을 보여 준다 */
    const pending = live.loading && live.q === m.q && !live.data;
    const cnt = (n) => (pending ? '조회 중' : `${n}건`);

    const counts = [];
    if (scopeIncluded('kr')) counts.push(['국내 법령 조문', cnt(domCount), 'law']);
    if (scopeIncluded('intl')) counts.push(['해외 기준(eCFR)', cnt(intlCount), 'intl']);
    if (scopeIncluded('kr')) counts.push(['KOSHA GUIDE', live.loading && live.q === m.q ? '조회 중' : `${koshaCount}건`, 'kosha']);
    const countHtml = `<div class="mb-3" style="display:grid;grid-template-columns:repeat(${Math.max(1, counts.length)},minmax(0,1fr));gap:.5rem">
      ${counts.map(([label, v, kind]) => `<div class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
        <p class="text-[10.5px] font-semibold text-slate-500">${esc(label)}</p>
        <p class="text-[15px] font-bold ${kind === 'kosha' ? 'text-emerald-700' : kind === 'intl' ? 'text-sky-700' : 'text-navy-900'}">${esc(v)}</p>
      </div>`).join('')}
    </div>`;

    const tableRows = items.map((it, i) => `
      <tr class="border-t border-slate-100 align-top">
        <td class="py-2 pr-1.5"><span class="inline-flex w-5 h-5 rounded-full bg-amber-500 text-white text-[10px] font-bold items-center justify-center">${i + 1}</span></td>
        <td class="py-2 pr-2 min-w-[180px]"><a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer" class="font-bold text-navy-800 underline underline-offset-2 hover:text-orange-600 break-keep">${esc(it.head)}</a></td>
        <td class="py-2 pr-2 text-slate-600 break-keep">${esc(trim(it.body, 130))}</td>
        <td class="py-2 text-orange-800 font-semibold break-keep whitespace-nowrap">${esc(it.figures.join(' · ') || '—')}</td>
      </tr>`).join('');

    const compareBlocks = [];
    if (scopeIncluded('kr')) compareBlocks.push(`
        <div class="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
          <p class="text-[11px] font-bold text-amber-900">⚖️ 국내법 · 법적 의무 <span class="font-normal">${domCount}건</span></p>
          <p class="mt-1 text-[11.5px] text-slate-700 leading-relaxed break-keep">${top && domCount ? esc(top.shortHead + ' — ' + trim(top.body, 80)) : '국내 조문 미검출'}</p>
        </div>`);
    if (scopeIncluded('intl')) compareBlocks.push(`
        <div class="rounded-xl border border-sky-200 bg-sky-50/60 p-3">
          <p class="text-[11px] font-bold text-sky-900">🌐 해외 기준 · 비교 참고 <span class="font-normal">${intlCount}건</span></p>
          <p class="mt-1 text-[11.5px] text-slate-700 leading-relaxed break-keep">${intlTop ? esc(`${intlTop.ref || ''} ${intlTop.heading || ''} — ${trim(intlTop.excerpt, 80)}`) : (intlCurated ? esc(`${intlCurated.std.name} — ${intlCurated.std.title}`) : '해외 기준 미검출')}</p>
        </div>`);
    if (scopeIncluded('kr')) compareBlocks.push(`
        <div class="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
          <p class="text-[11px] font-bold text-emerald-900">📘 KOSHA GUIDE · 권고 <span class="font-normal">${koshaCount}건</span></p>
          <p class="mt-1 text-[11.5px] text-slate-700 leading-relaxed break-keep">${koshaTop ? esc(`${koshaTop.code || ''} ${koshaTop.name} — ${trim(koshaBrief(koshaTop), 80)}`) : '권고 지침 미검출'}</p>
          ${lkAbolished.length ? `<p class="mt-1 text-[10.5px] text-slate-500 break-keep">폐지 ${lkAbolished.length}건은 권고 건수에서 제외하고 ④에 참고용으로 따로 표시했습니다.</p>` : ''}
        </div>`);
    const compareTitle = state.scope === 'intl' ? '해외 기준 비교 포인트'
      : state.scope === 'kr' ? '국내법 · KOSHA 비교 포인트' : '국내법 · 해외법 · KOSHA 비교 포인트';
    const compareOrder = state.scope === 'intl'
      ? '해외 기준(eCFR·OSHA)은 성능·서면절차를 비교하는 참고입니다. 국내 법적 의무는 범위를 국내법으로 바꿔 확인하세요.'
      : state.scope === 'kr'
        ? '적용 순서 — ① 국내 조문은 법적 의무(위반 시 제재·과태료) ② KOSHA GUIDE는 의무를 구현하는 권고 기술지침입니다.'
        : '적용 순서 — ① 국내 조문은 법적 의무(위반 시 제재·과태료) ② 해외 기준(eCFR·OSHA)은 성능·서면절차를 비교하는 참고 ③ KOSHA GUIDE는 의무를 구현하는 권고 기술지침입니다.';
    const compare = `
      <div class="mt-3" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:.5rem">
        ${compareBlocks.join('')}
      </div>
      <p class="mt-2 text-[11px] text-slate-500 leading-relaxed break-keep">${esc(compareOrder)}</p>`;

    /* 법령 연계 구조 — 국내법 범위에서는 해외 기준 구간을 빼고 보여 준다 */
    const chainText = (t && t.chain)
      ? (state.scope === 'kr'
        ? String(t.chain).split('→').filter((seg) => !/(OSHA|ASME|API|NFPA|eCFR|EU\b|ISO|EN\s*\d)/i.test(seg)).join('→').trim()
        : state.scope === 'intl' ? '' : String(t.chain))
      : '';
    const chain = chainText ? `<div class="mt-4 rounded-xl bg-slate-50 border border-slate-200 p-3.5">
        <p class="text-[11px] font-bold text-slate-500 mb-1">법령 연계 구조</p>
        <p class="text-[12px] font-medium text-navy-800 leading-relaxed break-keep">${esc(chainText)}</p>
      </div>` : '';

    /* 주제 요약 문단 — 국내법 중심 문단이므로 국내법 범위에서만 보여 준다 */
    const otherScopeRe = state.scope === 'kr' ? /^(해외|국외|국제|EU|OSHA|EPA|ASME|API|NFPA|eCFR|ISO)/i : null;
    const bullets = (scopeIncluded('kr') && t ? (t.summary || []) : [])
      .filter((b) => !otherScopeRe || !otherScopeRe.test(String(b).trim()))
      .slice(0, (t && t.summaryLimit) || 4);

    const rel = (m.topics || []).slice(0, 4).filter((x) => x.t !== m.main);
    const relHtml = rel.length ? `<div class="mt-3 flex flex-wrap items-center gap-1.5">
        <span class="text-[11px] font-semibold text-slate-400">관련 주제</span>
        ${rel.map((x) => `<button type="button" onclick="HL.chip('${esc((x.t.keywords || [x.t.label])[0])}')" class="px-2.5 py-1 rounded-full bg-white border border-slate-200 hover:border-amber-400 hover:text-amber-700 text-[11.5px] font-medium text-slate-600 transition">${esc(x.t.label)}</button>`).join('')}
      </div>` : '';

    return `<div class="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5">
      ${sectionTitle('①', '통합 검토 보고서', state.scope === 'intl' ? '개요 · 해외 기준 비교' : state.scope === 'kr' ? '개요 · 핵심 의무·수치 · 국내법/KOSHA 비교' : '개요 · 핵심 의무·수치 · 국내/해외/KOSHA 비교')}
      ${countHtml}
      <div class="rounded-xl bg-amber-50 border border-amber-200 p-3.5 mb-3">
        <p class="text-[13px] font-bold text-amber-900 leading-relaxed break-keep">${esc(overview)}</p>
      </div>
      <p class="text-[11px] font-bold text-slate-500 mb-1.5">${scopeIncluded('intl') && !scopeIncluded('kr') ? '해외 기준 조항 요약' : '핵심 의무 및 수치 기준 요약'}</p>
      <div class="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <table class="w-full text-[12px]">
          <thead><tr class="bg-slate-50 text-[10.5px] text-slate-500">
            <th class="text-left px-2 py-1.5 font-semibold">#</th>
            <th class="text-left px-2 py-1.5 font-semibold">근거</th>
            <th class="text-left px-2 py-1.5 font-semibold">핵심 요건</th>
            <th class="text-left px-2 py-1.5 font-semibold">수치·주기</th>
          </tr></thead>
          <tbody class="px-2">${tableRows || `<tr><td colspan="4" class="px-2 py-3 text-slate-500">조문 매칭 결과가 없습니다.</td></tr>`}</tbody>
        </table>
      </div>
      <p class="mt-3 text-[11px] font-bold text-slate-500 mb-1.5">${esc(compareTitle)}</p>
      ${compare}
      ${bullets.length ? `<ul class="mt-3 space-y-2">${bullets.map((b) => `<li class="text-[12.5px] text-slate-600 leading-relaxed break-keep">· ${esc(b)}</li>`).join('')}</ul>` : ''}
      ${chain}
      ${relHtml}
    </div>`;
  }

  /* ② 국내 법령 [법적 의무] */
  /* 개념 검색에서 그 제도를 다루지 않는 조문(예: PSM 대상 검색에 딸려오는 안전인증·MSDS·건강진단 조문)을 뺀다 */
  const CONCEPT_TITLE_FILTERS = [
    { re: /^(?=.*(?:PSM|공정안전))(?=.*(?:대상|업종|적용|해당|보유\s*설비|규정\s*량))/i, keep: /공정안전|PSM/i },
    { re: /화학사고\s*예방\s*관리\s*계획서|장외\s*영향\s*평가/, keep: /화학사고|취급시설|공정안전보고서/ },
    { re: /밀폐\s*공간[\s\S]*(?:산소|적정\s*공기|농도)|산소\s*농도[\s\S]*밀폐/, keep: /밀폐|산소|환기|감시인/ }
  ];

  function domAll(m) {
    const ld = liveDom(m.q);
    const liveByKey = {};
    ld.forEach((x) => { liveByKey[norm(x.law) + '|' + x.no] = x; });
    let rows = [];
    const seen = new Set();
    m.domItems.forEach((it) => {
      const k = norm(it.law.name) + '|' + it.art.no;
      if (seen.has(k)) return;
      seen.add(k);
      const lv = liveByKey[k];
      rows.push({
        lawName: it.law.name, kind: it.law.kind, eff: it.law.eff,
        no: it.art.no, title: it.art.title, point: it.art.point,
        target: it.art.target, period: it.art.period,
        url: lawArticleUrl(it.law.name, it.art.no) || (lv && lv.url) || it.art.url,
        hier: hierOfName({ name: it.law.name, kind: it.law.kind }),
        source: lv ? 'curation+live' : 'curation',
        keyClauses: (lv && lv.keyClauses) || [],
        figures: (lv && lv.figures) || [],
        note: it.note
      });
    });
    ld.forEach((x) => {
      const k = norm(x.law) + '|' + x.no;
      if (seen.has(k)) return;
      seen.add(k);
      rows.push({
        lawName: x.law, kind: x.kind, eff: x.eff,
        no: x.no, title: x.title, point: '', target: '', period: '',
        url: lawArticleUrl(x.law, x.no) || x.url, hier: x.hier || hierOfName({ name: x.law, kind: x.kind }),
        source: 'live', keyClauses: x.keyClauses || [], figures: x.figures || [], note: '', score: x.score
      });
    });
    /* 개념 검색 — 제목이 그 제도와 무관한 조문은 뺄다 */
    const cf = CONCEPT_TITLE_FILTERS.find((c) => c.re.test(String(m.q || '')));
    if (cf) {
      const rel = rows.filter((r) => cf.keep.test(String(r.title || '')));
      if (rel.length) rows = rel;
    }
    /* 법령명+조문번호를 지정한 검색 — 그 법령(법·시행령·시행규칙)의 요청 조문과 그 조문을 인용한 조문만 남긴다.
       (예전에는 '산업안전보건법 제29조'에 도시가스사업법·건설기계관리법 제29조가 같이 쏬였다) */
    const tgt = lawTarget(m.q);
    if (tgt && tgt.articleNo) {
      const fam = tgt.names;
      const nNo = norm(tgt.articleNo);
      const inFam = rows.filter((r) => fam.indexOf(norm(r.lawName)) > -1);
      const req = inFam.filter((r) => norm(r.no) === nNo);
      const cited = inFam.filter((r) => norm(r.no) !== nNo && String(r.point || '').indexOf(tgt.articleNo) > -1).slice(0, 3);
      rows = req.concat(cited);
      if (!rows.length) rows = inFam.slice(0, 5);
    }
    /* ②는 API가 돌려준 순서(법령 지칭 시 법→시행령→시행규칙 목차순, 주제 검색은 법령 균형순)를 그대로 살린다.
       위계(법률→시행령→시행규칙)로만 묶고, 같은 위계 안에서는 들어온 순서를 유지한다(안정 정렬). */
    rows.sort((a, b) => a.hier - b.hier);
    /* 전문용어 사전 대표 조문을 같은 위계 안에서 앞에 둔다 */
    const tk = (m && m.termKeys) || [];
    if (tk.length) {
      rows.forEach((r) => {
        const i = tk.indexOf(norm(r.lawName) + '|' + norm(r.no));
        if (i >= 0) r.score = 900 - i;
      });
      rows.sort((a, b) => (a.hier - b.hier) || ((b.score || 0) - (a.score || 0)));
    }
    return rows;
  }

  function domItemHtml(it, i) {
    const clauses = (it.keyClauses || []).length
      ? `<ul class="mt-2 space-y-1.5">${it.keyClauses.map((c) => `<li class="text-[12.5px] text-slate-700 leading-relaxed break-keep">${c.label ? `<span class="font-bold text-navy-800">${esc(c.label)}</span> ` : ''}${esc(c.text)}</li>`).join('')}</ul>`
      : '';
    /* 큐레이션 요약(핵심 요건·자격 목록 등)과 현행 조문 발췌를 함께 둔다 — 별표 내용처럼
       조문 본문에 없는 요건은 큐레이션 요약에만 있다 */
    const summary = it.point ? `<p class="mt-2 text-[12.5px] text-slate-700 leading-relaxed break-keep">${esc(it.point)}</p>` : '';
    const figures = (it.figures || []).length
      ? `<div class="mt-2 flex flex-wrap gap-1">${it.figures.slice(0, 5).map((f) => `<span class="px-1.5 py-0.5 rounded bg-orange-50 border border-orange-100 text-orange-800 text-[10.5px] font-semibold">${esc(f)}</span>`).join('')}</div>`
      : '';
    return `
      <div class="rounded-xl border border-slate-200 p-3.5 ${i % 2 ? 'bg-slate-50/60' : 'bg-white'}">
        <div class="flex items-start justify-between gap-2 flex-wrap">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-navy-900 text-white">${esc(it.lawName)}</span>
              <span class="text-[10px] font-semibold text-slate-500">${esc(it.kind || HIER[it.hier] || '')}${it.eff ? ' · 시행 ' + esc(String(it.eff).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')) : ''}</span>
              ${it.source === 'live' ? `<span class="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 border border-sky-200">실시간 현행 조문</span>` : it.source === 'curation+live' ? `<span class="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200">큐레이션 + 현행 조문</span>` : `<span class="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">큐레이션</span>`}
            </div>
            <p class="mt-1 text-[13.5px] font-bold text-navy-900 break-keep"><span class="text-orange-700">${esc(it.no)}</span> ${esc(it.title)}</p>
          </div>
          <span class="text-[10px] font-bold text-slate-400 shrink-0">${String(i + 1).padStart(2, '0')}</span>
        </div>
        ${summary}
        ${clauses}
        ${figures}
        ${it.note ? `<p class="mt-1.5 text-[11.5px] text-orange-800 bg-orange-50 border border-orange-100 rounded-lg px-2.5 py-1.5 break-keep">▸ ${esc(it.note)}</p>` : ''}
        <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
          ${it.target ? `<span>적용 대상: <b class="font-semibold text-slate-700">${esc(it.target)}</b></span>` : ''}
          ${it.period ? `<span>주기: <b class="font-semibold text-slate-700">${esc(it.period)}</b></span>` : ''}
          ${refLink(it.url, '원문(국가법령정보센터)')}
        </div>
      </div>`;
  }

  function renderDomestic(m) {
    if (!scopeIncluded('kr')) return '';
    const rows = domAll(m);
    const groups = {};
    rows.forEach((r) => { (groups[r.hier] = groups[r.hier] || []).push(r); });
    const order = [1, 2, 3, 4].filter((h) => groups[h] && groups[h].length);

    const body = order.map((h) => `
      <div class="mt-3 first:mt-0">
        <div class="flex items-center gap-2 mb-2">
          <span class="text-[11px] font-bold px-2 py-0.5 rounded ${h === 1 ? 'bg-navy-900 text-white' : h === 2 ? 'bg-navy-700 text-white' : h === 3 ? 'bg-navy-600 text-white' : 'bg-slate-600 text-white'}">${HIER[h]}</span>
          <span class="text-[11px] font-semibold text-slate-500">${groups[h].length}건</span>
          <span class="flex-1 h-px bg-slate-200"></span>
        </div>
        <div class="space-y-2.5">${groups[h].map((it, i) => domItemHtml(it, i)).join('')}</div>
      </div>`).join('');

    const empty = `<p class="text-[12.5px] text-slate-500">국내법 매칭 결과가 없습니다. ⑤의 국가법령정보센터 검색 링크를 이용하세요.</p>`;
    const domLoading = live.loading && live.q === m.q;
    return `<div class="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5">
      ${sectionTitle('②', '국내 법령 · 조문', domLoading && !rows.length ? '실시간 조회 중' : `${rows.length}개 조문`, [['⚖️ 법령 · 법적 의무', 'law']])}
      <p class="mb-3 text-[11.5px] text-slate-500 break-keep">법률 → 시행령 → 시행규칙·고시 순으로 정리했습니다. 아래 본문은 국가법령정보센터 현행 조문에서 발췌한 실제 항·호 내용입니다.</p>
      ${rows.length ? body : (domLoading ? '' : empty)}
      ${domLoading ? `<div class="mt-3 rounded-xl border border-sky-200 bg-sky-50/60 p-3 text-[11.5px] font-semibold text-sky-800">국가법령정보센터 현행 조문 조회 중…</div>` : ''}
    </div>`;
  }

  /* ③ 해외 기준 */
  function renderIntl(m) {
    if (!scopeIncluded('intl')) return '';
    const li = liveIntl(m.q);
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
            ${refLink(ecfrUrl(it.std.name) || it.std.url, '원문')}
          </div>
        </div>
        ${it.note ? `<p class="mt-2 text-[11.5px] text-sky-900 bg-sky-50 border border-sky-100 rounded-lg px-2.5 py-1.5 break-keep">▸ ${esc(it.note)}</p>` : ''}
        <ul class="mt-2.5">${clauses}</ul>
      </div>`;
    }).join('');

    const liveBlock = li.length ? `
      <div class="mt-3 rounded-xl border border-sky-200 bg-sky-50/60 p-3">
        <p class="text-[11.5px] font-bold text-sky-900 mb-2">실시간 eCFR 조회 · ${li.length}건 <span class="font-normal text-sky-700">(OSHA 29 CFR · EPA 40 CFR 현행 원문)</span></p>
        <div class="space-y-2">
          ${li.map((x) => `<div class="rounded-lg bg-white border border-sky-100 p-2.5">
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

    const empty = `<p class="text-[12.5px] text-slate-500">해외 기준 매칭 결과가 없습니다. ⑤의 OSHA·eCFR·EPA·EUR-Lex 검색 링크를 이용하세요.</p>`;
    const intlLoading = live.loading && live.q === m.q;
    return `<div class="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5">
      ${sectionTitle('③', '해외 기준 · OSHA / EPA / EU', intlLoading && !(m.intlItems.length || li.length) ? '실시간 조회 중' : `${m.intlItems.length + li.length}건`, [['🌐 해외 규정', 'intl']])}
      ${(m.intlItems.length || li.length) ? blocks + liveBlock : (intlLoading ? '' : empty)}
      ${intlLoading ? `<div class="mt-3 rounded-xl border border-sky-200 bg-sky-50/60 p-3 text-[11.5px] font-semibold text-sky-800">실시간 eCFR 조회 중…</div>` : ''}
    </div>`;
  }

  /* ④ KOSHA GUIDE [권고] */
  function renderKosha(m) {
    if (!scopeIncluded('kr')) return '';
    /* ④에는 현행 지침만 센다 — 폐지 지침은 권고 건수에서 빼고 아래에 참고용으로 따로 표시한다 */
    const lk = koshaCurrent(m.q);
    const lkAbolished = koshaAbolished(m.q);
    const meta = (live.data && live.data.koshaMeta) || {};
    const notice = `※ KOSHA GUIDE는 법적 강제 의무가 아닌 안전보건공단 기술지침(권고 기준)입니다. 법적 의무는 ②의 법령·조문을 기준으로 판단하고, KOSHA GUIDE는 기준을 구현하는 기술적 방법으로 활용하세요.`;

    const cards = lk.map((g, i) => {
      const body = koshaBody(g);
      return `<div class="rounded-xl border ${g.source === 'live' && !g.code ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white'} p-3.5">
        <div class="flex items-start justify-between gap-2 flex-wrap">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              ${g.code ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-600 text-white">${esc(g.code)}</span>` : `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-600 text-white">KOSHA GUIDE</span>`}
              <span class="text-[10px] font-semibold ${g.status === '폐지' ? 'text-rose-600' : 'text-slate-500'}">${esc(g.status || '현행')}${g.date ? ' · 공표 ' + esc(g.date) : ''}</span>
              ${g.field ? `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">${esc(g.field)}${g.sub && g.sub !== g.field ? ' · ' + esc(g.sub) : ''}</span>` : ''}
            </div>
            <p class="mt-1 text-[13px] font-bold text-navy-900 break-keep">${esc(g.name)}</p>
            ${g.section ? `<p class="text-[11px] font-semibold text-emerald-800 mt-0.5">${esc(g.section)}</p>` : ''}
          </div>
          <span class="text-[10px] font-bold text-slate-400 shrink-0">${String(i + 1).padStart(2, '0')}</span>
        </div>
        ${body ? `<p class="mt-1.5 text-[12.5px] text-slate-700 leading-relaxed break-keep">${esc(body.length > 240 ? body.slice(0, 240) + '…' : body)}</p>` : ''}
        <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
          ${refLink(g.url || 'https://portal.kosha.or.kr/archive/resources/tech-support/search/all', 'KOSHA GUIDE 조회(공단 포털)')}
          <span class="text-slate-400">규정번호로 검색하면 원문 PDF를 내려받을 수 있습니다.</span>
        </div>
      </div>`;
    }).join('');

    const loadingNow = live.loading && live.q === m.q;
    const body = lk.length ? `<div class="space-y-2.5">${cards}</div>`
      : (loadingNow ? `<p class="text-[12.5px] text-emerald-800">KOSHA GUIDE를 조회하고 있습니다…</p>`
        : `<p class="text-[12.5px] text-slate-500 leading-relaxed break-keep">현행 KOSHA GUIDE ${meta.indexCurrent ? Number(meta.indexCurrent).toLocaleString() + '건' : ''}의 규정명에 「${esc(m.q)}」가 포함된 지침이 없습니다. 법적 의무가 아닌 권고 지침이므로 ②의 법령 조문으로 판단하면 되고, 본문까지 찾으려면 <a href="http://smartsearch.kosha.or.kr/" target="_blank" rel="noopener noreferrer" class="font-semibold text-navy-700 underline">KOSHA 스마트검색</a> 또는 <a href="${esc('https://portal.kosha.or.kr/archive/resources/tech-support/search/all')}" target="_blank" rel="noopener noreferrer" class="font-semibold text-navy-700 underline">공단 포털 기술지원규정 조회</a>를 이용하세요.</p>`);

    const metaLine = `정적 인덱스 현행 ${Number(meta.indexCurrent || 0).toLocaleString()}건${meta.indexAbolished ? ' · 폐지 ' + Number(meta.indexAbolished).toLocaleString() + '건' : ''}${meta.collectedAt ? ' · ' + meta.collectedAt + ' 수집' : ''} · 실시간 본문 보완 ${((live.data && live.data.counts && live.data.counts.koshaLive) || 0)}건`;
    const metaHtml = (live.loading && live.q === m.q && !meta.indexCurrent) ? '' : `<p class="mt-3 text-[10.5px] text-slate-500 leading-relaxed">${esc(metaLine)}</p>`;

    const abolishedBlock = lkAbolished.length ? `<div class="mt-3 rounded-xl border border-slate-300 bg-slate-50 p-3">
        <p class="text-[11.5px] font-bold text-slate-600 mb-1.5">🗂 폐지된 지침 <span class="font-normal text-slate-500">${lkAbolished.length}건 · 참고용(권고 건수 제외)</span></p>
        <ul class="space-y-1">
          ${lkAbolished.map((g) => `<li class="text-[11.5px] text-slate-500 leading-relaxed break-keep"><span class="line-through">${esc(g.name)}</span>${g.code ? ` <span class="text-[10.5px] text-slate-400">${esc(g.code)}</span>` : ''}${g.date ? ` <span class="text-[10.5px] text-slate-400">· ${esc(g.date)} 폐지</span>` : ''}</li>`).join('')}
        </ul>
        <p class="mt-1.5 text-[10.5px] text-slate-500 leading-relaxed">폐지된 지침은 법적 효력도, 현행 권고 기준도 아닙니다. 설비·작업 기준은 위 현행 지침이나 ②의 법령 조문으로 판단하세요.</p>
      </div>` : '';

    return `<div class="rounded-2xl bg-emerald-50/40 border border-emerald-200 shadow-sm p-4 sm:p-5">
      ${sectionTitle('④', 'KOSHA GUIDE · 안전보건기술지침', `${lk.length}건${lkAbolished.length ? ' · 폐지 ' + lkAbolished.length + '건 별도' : ''}`, [['📘 KOSHA GUIDE · 기술지침(권고)', 'kosha']])}
      <div class="rounded-xl bg-white border border-emerald-300 p-3 mb-3">
        <p class="text-[12px] font-bold text-emerald-900 leading-relaxed break-keep">${esc(notice)}</p>
      </div>
      ${body}
      ${abolishedBlock}
      ${metaHtml}
      ${(live.loading && live.q === m.q) ? `<div class="mt-3 rounded-xl border border-emerald-200 bg-white p-3 text-[11.5px] font-semibold text-emerald-800">KOSHA GUIDE 조회 중…</div>` : ''}
    </div>`;
  }

  /* ⑤ 체크포인트 + 참조 링크 */
  function collectRefs(m) {
    const lawRefs = [], intlRefs = [], koshaRefs = [];
    const seen = new Set();
    const push = (arr, url, label, meta) => {
      if (!url) return;
      const k = url + '|' + (label || '');
      if (seen.has(k)) return;
      seen.add(k);
      arr.push({ url, label, meta });
    };
    if (scopeIncluded('kr')) {
      domAll(m).forEach((it) => push(lawRefs, it.url, `${it.lawName} ${it.no}`, `${it.kind || HIER[it.hier] || ''}${it.eff ? ' · 시행 ' + String(it.eff).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') : ''}`));
    }
    if (scopeIncluded('intl')) {
      m.intlItems.forEach((it) => {
        push(intlRefs, ecfrUrl(it.std.name) || it.std.url, `${it.std.name} — ${it.std.title}`, `${it.std.region} · ${it.std.agency}`);
      });
      liveIntl(m.q).forEach((x) => push(intlRefs, x.url, `${x.ref} ${x.heading || ''}`.trim(), `eCFR · ${x.agency || ''}`));
    }
    if (scopeIncluded('kr')) {
      koshaCurrent(m.q).forEach((g) => push(koshaRefs, g.url || 'https://portal.kosha.or.kr/archive/resources/tech-support/search/all', `${g.code ? g.code + ' ' : ''}${g.name}`, `KOSHA GUIDE(권고) · ${g.field || ''}`));
    }
    return { lawRefs, intlRefs, koshaRefs };
  }

  function searchLinks(q) {
    const e = encodeURIComponent(q);
    return [
      { label: '국가법령정보센터 (law.go.kr)', url: `https://www.law.go.kr/LSW/lsSc.do?query=${e}`, desc: '국내 법령·조문 통합 검색', kind: 'law' },
      { label: 'KOSHA GUIDE 조회 (portal.kosha.or.kr)', url: 'https://portal.kosha.or.kr/archive/resources/tech-support/search/all', desc: '안전보건공단 기술지원규정(권고) 목록·원문 PDF', kind: 'kosha' },
      { label: 'KOSHA 스마트검색 (산재예방 빅데이터)', url: 'http://smartsearch.kosha.or.kr/', desc: '법령·KOSHA GUIDE 본문 통합검색', kind: 'kosha' },
      { label: 'OSHA (osha.gov)', url: `https://www.osha.gov/search/site?search_api_fulltext=${e}`, desc: '미국 산업안전보건 기준·해석', kind: 'intl' },
      { label: 'eCFR (ecfr.gov)', url: `https://www.ecfr.gov/search?search%5Bquery%5D=${e}`, desc: '미국 연방규정 원문(29·40 CFR)', kind: 'intl' },
      { label: 'EUR-Lex', url: `https://eur-lex.europa.eu/search.html?text=${e}&scope=EURLEX&type=quick&lang=en`, desc: 'EU 법령 원문(CELEX)', kind: 'intl' }
    ].filter((s) => (s.kind === 'intl' ? scopeIncluded('intl') : scopeIncluded('kr')));
  }

  function refGroup(title, arr, icon) {
    if (!arr.length) return '';
    return `<div class="mb-3">
      <p class="text-[11.5px] font-bold text-slate-600 mb-1.5">${icon} ${esc(title)} <span class="font-normal text-slate-400">${arr.length}건</span></p>
      <ol class="rounded-xl border border-slate-200 divide-y divide-slate-100">
        ${arr.map((r) => `<li class="flex gap-2.5 items-start p-2.5">
          <div class="min-w-0">
            <a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer" class="text-[12.5px] font-semibold text-navy-800 hover:text-orange-600 underline underline-offset-2 break-all">${esc(r.label)}</a>
            <p class="text-[10.5px] text-slate-400 break-all">${esc(r.meta || '')}</p>
          </div>
        </li>`).join('')}
      </ol>
    </div>`;
  }

  function renderCheckpoints(m) {
    const list = (m.checkpoints || []).slice();
    if (!list.length) {
      domAll(m).slice(0, 5).forEach((x) => {
        const c = `「${x.title}」(${x.lawName} ${x.no}) 요건과 현장 기록·조치를 대조 확인`;
        if (list.indexOf(c) < 0) list.push(c);
      });
      liveKosha(m.q).slice(0, 2).forEach((g) => {
        const c = `KOSHA GUIDE ${g.code || ''} ${g.name}의 권고 절차를 현장 작업표준과 비교(법적 의무 아님)`;
        if (list.indexOf(c) < 0) list.push(c);
      });
    }
    const body = list.length
      ? `<ul class="grid grid-cols-1 sm:grid-cols-2 gap-2">${list.map((c) => `
          <li class="flex gap-2 items-start rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
            <span class="mt-0.5 w-3.5 h-3.5 shrink-0 rounded-[3px] border-2 border-slate-400"></span>
            <span class="text-[12.5px] text-slate-700 leading-relaxed break-keep">${esc(c)}</span>
          </li>`).join('')}</ul>`
      : `<p class="text-[12.5px] text-slate-500">이 검색어에 대한 체크포인트가 아직 없습니다. ②의 조문 요건을 기준으로 점검항목을 구성하세요.</p>`;

    const refs = collectRefs(m);
    const fallback = searchLinks(m.q).map((s) => `
      <a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" class="flex items-center justify-between gap-2 rounded-lg border ${s.kind === 'kosha' ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-200'} hover:border-amber-400 hover:bg-amber-50/60 px-3 py-2 transition">
        <span class="min-w-0">
          <span class="block text-[12px] font-bold text-navy-800">${esc(s.label)}</span>
          <span class="block text-[10.5px] text-slate-500">${esc(s.desc)}</span>
        </span>
        <svg viewBox="0 0 24 24" fill="none" class="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </a>`).join('');

    return `<div class="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5">
      ${sectionTitle('⑤', '실무 확인 체크포인트 & 참조 링크', '법령 · 해외 · KOSHA GUIDE 구분')}
      ${body}
      <div class="mt-5 rounded-xl bg-slate-50 border border-slate-200 p-3">
        <p class="text-[11.5px] font-bold text-slate-600 mb-1">이 보고서에 인용된 원문 링크</p>
        ${refGroup('국내 법령 [법적 의무]', refs.lawRefs, '⚖️')}
        ${refGroup('해외 기준', refs.intlRefs, '🌐')}
        ${refGroup('KOSHA GUIDE [권고]', refs.koshaRefs, '📘')}
        ${(!refs.lawRefs.length && !refs.intlRefs.length && !refs.koshaRefs.length) ? `<p class="text-[12px] text-slate-500">이 보고서에 인용된 원문 링크가 없습니다.</p>` : ''}
      </div>
      <div class="mt-3 rounded-xl bg-slate-50 border border-slate-200 p-3">
        <p class="text-[11.5px] font-bold text-slate-600 mb-2">「${esc(m.q)}」 공식 사이트 직접 검색 <span class="font-normal text-slate-400">(새 창에서 열립니다)</span></p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">${fallback}</div>
      </div>
      <p class="mt-3 text-[10.5px] text-slate-400 leading-relaxed">${esc((DATA.meta || {}).disclaimer || '')} ${esc((DATA.meta || {}).intlNote || '')}</p>
    </div>`;
  }

  function paint(m) {
    const html = [
      reportHeader(m),
      renderTermCard(m),
      renderSummary(m),
      renderDomestic(m),
      renderIntl(m),
      renderKosha(m),
      renderCheckpoints(m)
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
    const timer = ctl ? setTimeout(() => ctl.abort(), 16000) : null;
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
    const allTopics = Object.values(TOP);
    const featured = FEATURED_TOPICS.map((id) => TOP[id]).filter(Boolean);
    const showAll = state.showAllTopics || featured.length < 4;
    const topics = showAll ? allTopics : featured;
    const cards = topics.map((t) => `
      <button type="button" onclick="HL.chip('${esc((t.keywords || [t.label])[0])}')" class="text-left rounded-xl border border-slate-200 bg-white hover:border-amber-400 hover:shadow-md hover:-translate-y-0.5 transition p-3.5">
        <div class="flex items-center gap-2">
          <span class="text-base">${esc(t.emoji || '📘')}</span>
          <span class="text-[12.5px] font-bold text-navy-900 break-keep">${esc(t.label)}</span>
        </div>
        <p class="mt-1.5 text-[11.5px] text-slate-500 leading-relaxed line-clamp-3 break-keep">${esc(t.headline)}</p>
      </button>`).join('');
    const topicToggle = allTopics.length > featured.length
      ? `<div class="mt-3 text-center">
          <button type="button" onclick="HL.toggleTopics()" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white border border-slate-300 hover:border-amber-400 hover:text-amber-700 text-slate-600 text-[12px] font-bold transition">
            ${state.showAllTopics ? '접기 ▴' : '전체 실무 주제 더보기 (총 ' + allTopics.length + '개) ▾'}
          </button>
        </div>`
      : '';

    const counts = {
      laws: (DATA.laws || []).length,
      arts: (DATA.laws || []).reduce((a, l) => a + l.articles.length, 0),
      intl: (DATA.intl || []).length
    };

    $('lawReport').innerHTML = `
      <div class="rounded-2xl bg-gradient-to-br from-navy-900 to-navy-800 text-white p-5">
        <p class="text-[11px] font-semibold text-amber-300 tracking-wide">법규·조문 통합 검색</p>
        <h2 class="mt-1 text-lg sm:text-xl font-bold">검색어를 입력하면 통합 검토 보고서가 만들어집니다</h2>
        <p class="mt-1.5 text-[12px] text-slate-300 leading-relaxed">국내법 ${counts.laws}개 법령 ${counts.arts}개 조문 · 해외법·국제기준 ${counts.intl}건 · 실무 주제 ${Object.keys(TOP).length}개를 한 번에 검색하고, 국가법령정보센터 현행 조문·eCFR·KOSHA GUIDE를 실시간으로 함께 조회합니다.</p>
        <div class="mt-3 grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
          ${[['①', '핵심 통합 요약'], ['②', '국내 법령[의무]'], ['③', '해외 기준'], ['④', 'KOSHA GUIDE[권고]'], ['⑤', '체크포인트·링크']].map(([n, t]) => `<div class="rounded-lg bg-white/5 border border-white/10 px-2.5 py-2"><span class="text-amber-300 font-bold">${n}</span> ${esc(t)}</div>`).join('')}
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-4">${cards}</div>
      ${topicToggle}
      <p class="mt-4 text-[11px] text-slate-400 leading-relaxed">원문 링크는 국가법령정보센터·OSHA·eCFR·EPA·EUR-Lex·한국산업안전보건공단(KOSHA GUIDE)의 공식 페이지입니다. KOSHA GUIDE는 법적 강제 의무가 아닌 기술지침(권고 기준)입니다.</p>`;
    lastModel = null;
  }

  /* ---------------- print / copy ---------------- */
  function print() {
    if (!lastModel) { toast('먼저 검색해 보고서를 만든 뒤 인쇄하세요.', 'warn'); return; }
    window.print();
  }

  function plainText(m) {
    const L = [];
    const ld = scopeIncluded('kr') ? liveDom(m.q) : [];
    const li = scopeIncluded('intl') ? liveIntl(m.q) : [];
    const lk = scopeIncluded('kr') ? koshaCurrent(m.q) : [];
    const lkAbolished = scopeIncluded('kr') ? koshaAbolished(m.q) : [];
    const c = reportCounts(m);
    L.push('[법규·조문 통합 검토 보고서]');
    L.push(`검색어: ${m.q}`);
    L.push(`적용 범위: ${SCOPE_LABEL[state.scope]}`);
    L.push(`생성 기준일: ${today()}`);
    L.push('');
    if (m.term) {
      L.push('⓪ 전문용어 해설 — ' + m.term.label);
      L.push('- ' + m.term.definition);
      if ((m.term.mechanism || []).length) {
        L.push('- 발생 메커니즘');
        m.term.mechanism.forEach((x) => L.push('   · ' + x));
      }
      if ((m.term.prevention || []).length) {
        L.push('- 핵심 방지대책');
        m.term.prevention.forEach((x) => L.push('   · ' + x));
      }
      if ((m.term.practice || []).length) {
        L.push('- 실무 포인트');
        m.term.practice.forEach((x) => L.push('   · ' + x));
      }
      (m.term.cases || []).forEach((c) => L.push('- 사례: ' + c.note + (c.url ? ' (' + c.url + ')' : '')));
      const ex = (m.term.core || []).concat(m.term.extra || []).slice(0, 10);
      if (ex.length) L.push('- 검색어 확장: ' + ex.join(' · '));
      L.push('');
    }
    L.push('① 핵심 통합 요약');
    L.push(`- 반영 건수: ${[scopeIncluded('kr') ? `국내 조문 ${c.dom}건` : '', scopeIncluded('intl') ? `해외 기준 ${c.intl}건` : '', scopeIncluded('kr') ? `KOSHA GUIDE ${c.kosha}건` : ''].filter(Boolean).join(' · ')}`);
    if (m.main && scopeIncluded('kr')) L.push('- ' + m.main.headline);
    ld.slice(0, 4).forEach((x) => {
      L.push(`- [법적 의무] ${x.law} ${x.no}(${x.title})`);
      (x.keyClauses || []).slice(0, 2).forEach((c) => L.push(`   · ${c.label || ''} ${c.text}`));
      if ((x.figures || []).length) L.push(`   · 수치·기준: ${x.figures.join(', ')}`);
    });
    lk.slice(0, 3).forEach((g) => L.push(`- [권고] KOSHA GUIDE ${g.code || ''} ${g.name}${g.excerpt ? ': ' + g.excerpt.slice(0, 120) : ''}`));
    L.push('');
    L.push('② 국내 법령 [법적 의무]');
    if (!scopeIncluded('kr')) L.push('(국내법 범위가 아니므로 생략)');
    if (scopeIncluded('kr')) domAll(m).forEach((it, i) => {
      L.push(`${i + 1}) [${HIER[it.hier]}] ${it.lawName} ${it.no} ${it.title}`);
      (it.keyClauses || []).forEach((c) => L.push(`   · ${c.label || ''} ${c.text}`));
      if (!it.keyClauses.length && it.point) L.push(`   · ${it.point}`);
      if ((it.figures || []).length) L.push(`   · 수치·기준: ${it.figures.join(', ')}`);
      L.push(`   · 원문: ${it.url}`);
    });
    L.push('');
    L.push('③ 해외 기준');
    if (!scopeIncluded('intl')) L.push('(해외법 범위가 아니므로 생략)');
    if (scopeIncluded('intl')) m.intlItems.forEach((it) => {
      L.push(`- ${it.std.name} — ${it.std.title} (${it.std.region})`);
      it.clauses.forEach((c) => L.push(`   · ${c.ref} ${c.title}: ${c.point}`));
      L.push(`   · 원문: ${it.std.url}`);
    });
    li.forEach((x) => L.push(`- ${x.agency} ${x.ref} ${x.heading || ''}: ${x.excerpt} (${x.url})`));
    L.push('');
    L.push('④ KOSHA GUIDE [기술지침·권고] — 법적 강제 의무 아님');
    if (!scopeIncluded('kr')) L.push('(국내법 범위가 아니므로 생략)');
    lk.forEach((g, i) => {
      L.push(`${i + 1}) ${g.code ? '[' + g.code + '] ' : ''}${g.name} (${g.field || ''} ${g.status || ''} ${g.date || ''})`);
      const body = g.excerpt || g.summary;
      if (body) L.push(`   · ${body.slice(0, 200)}`);
      L.push(`   · 원문: ${g.url}`);
    });
    if (lkAbolished.length) {
      L.push(`※ 폐지된 지침 ${lkAbolished.length}건은 권고 건수에서 제외(참고용): ${lkAbolished.map((g) => `${g.code || ''} ${g.name}`.trim()).join(' / ')}`);
    }
    L.push('');
    L.push('⑤ 체크포인트');
    (m.checkpoints || []).forEach((c) => L.push('□ ' + c));
    const refs = collectRefs(m);
    L.push('');
    L.push('[참조 링크]');
    refs.lawRefs.forEach((r, i) => L.push(`법령[${i + 1}] ${r.label} — ${r.url}`));
    refs.intlRefs.forEach((r, i) => L.push(`해외[${i + 1}] ${r.label} — ${r.url}`));
    refs.koshaRefs.forEach((r, i) => L.push(`KOSHA[${i + 1}] ${r.label} — ${r.url}`));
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

  return { boot, setScope, chip, searchFromInput, onInput, print, copy, focusInput, renderReport, toggleChips, toggleTopics };
})();
window.HL = HL;
