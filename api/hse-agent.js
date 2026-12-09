/**
 * HSE Hub — 홈페이지 HSE AI 어시스턴트 엔진  (100% 무료 내장 엔진)
 *   POST /api/hse-agent   { "question": "PSV 안전검사 주기랑 관련 KOSHA GUIDE 알려줘" }
 *   GET  /api/hse-agent?q=<질문>
 *
 * 동작
 *  1) 질문 의도 분류 (법규 / 화학물질 / 사고사례 / KOSHA GUIDE / 혼합)
 *  2) 실제 데이터 조회·결합
 *     - data/hseData.json            브리핑 · 최근 사고 · SIF Lessons
 *     - data/lawsData.json           국내법 조문 · 해외기준 · 실무 주제(24개)
 *     - api/law-search (실시간)      law.go.kr 법령 본문 · eCFR · KOSHA GUIDE
 *     - data/koshaGuides.json        KOSHA GUIDE 인덱스(1,039건)
 *     - data/chemData.json + api/chem-search   화학물질 규제·MSDS
 *  3) ① 핵심 답변 → ② 근거 법령(의무) / KOSHA GUIDE(권고) → ③ 원문 링크·탭 바로가기
 *     구조화된 답변을 반환합니다.
 *
 * 선택: Vercel 환경변수에 GEMINI_API_KEY 또는 OPENAI_API_KEY가 있으면
 *       조회된 근거를 바탕으로 핵심 답변 문장만 자연어로 다듬습니다(없으면 내장 엔진).
 */
'use strict';

const HSE = require('../data/hseData.json');
const LAWS = require('../data/lawsData.json');
const KOSHA = require('../data/koshaGuides.json');
const CHEM = require('../data/chemData.json');

const BASE = process.env.HSE_AGENT_BASE
  || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : '')
  || (process.env.VERCEL_URL ? 'https://' + process.env.VERCEL_URL : '')
  || 'https://hse-hub-mu.vercel.app';

const KOSHA_PORTAL = 'https://portal.kosha.or.kr/archive/resources/tech-support/search/all';
const LAW_HOME = 'https://www.law.go.kr';

/* ---------------------------------- utils ---------------------------------- */
function clip(s, n) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}
function norm(s) {
  return String(s == null ? '' : s).toLowerCase()
    .replace(/[\s\u00a0]+/g, '')
    .replace(/[()[\]{}"'`´“”‘’·ㆍ・,.;:!?~\/\\|<>]/g, '')
    .replace(/－|–|—/g, '-');
}
function hasAny(text, words) {
  const t = String(text || '').toLowerCase();
  return words.some((w) => t.indexOf(String(w).toLowerCase()) > -1);
}
function uniqBy(arr, keyFn) {
  const seen = new Set();
  const out = [];
  for (const it of arr) {
    const k = keyFn(it);
    if (k && seen.has(k)) continue;
    if (k) seen.add(k);
    out.push(it);
  }
  return out;
}
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error((label || 'timeout') + ' 시간 초과')), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/* --------------------------------- 색인 ---------------------------------- */
const LAW_BY_ID = {};
LAWS.laws.forEach((l) => { LAW_BY_ID[l.id] = l; });
const LAW_BY_NAME = {};
LAWS.laws.forEach((l) => { LAW_BY_NAME[norm(l.name)] = l; LAW_BY_NAME[norm(l.short)] = l; (l.keywords || []).forEach((k) => { if (k) LAW_BY_NAME[norm(k)] = l; }); });

const CHEM_INDEX = [];
CHEM.substances.forEach((s) => {
  const keys = [s.ko, s.en, s.cas, ...(s.aliases || [])].filter(Boolean);
  keys.forEach((k) => CHEM_INDEX.push({ key: norm(k), raw: String(k), s }));
});

const STOP = new Set(['알려', '알려줘', '줘', '관련', '대해', '대한', '정리', '정리해줘', '어떻게', '무엇', '뭐', '인가요', '인지', '있나요', '있어', '좀', '그리고', '랑', '하고', '에서', '으로', '하는', '해야', '되나요', '기준', '사항', '내용', '경우', '때', '및', '등', '더', '현재', '최근']);
const WEAK = new Set(['안전', '관리', '검사', '점검', '기준', '조치', '작업', '사업', '위험', '보건', '산업', '설비', '시설', '의무', '규정', '법령', '법', '주기', '화학', '물질', '사고']);

const SYN = {
  psv: ['안전밸브', '파열판', 'psv', '릴리프', '압력방출'],
  안전변: ['안전밸브'],
  산안법: ['산업안전보건법'],
  산업안전보건법: ['산안법', '산업안전보건기준에 관한 규칙'],
  화관법: ['화학물질관리법'],
  화평법: ['화학물질의 등록 및 평가 등에 관한 법률'],
  중처법: ['중대재해 처벌 등에 관한 법률', '중대재해'],
  msds: ['물질안전보건자료', 'msds'],
  twa: ['노출기준'],
  psm: ['공정안전관리', '공정안전보고서'],
  loto: ['잠금장치', '표지', '에너지 차단'],
  밀폐공간: ['산소결핍', '적정공기'],
  지게차: ['차량계 하역운반기계', '지게차'],
  크레인: ['양중기', '이동식크레인'],
  화재: ['화재·폭발', '화재'],
  폭발: ['화재·폭발', '폭발'],
  추락: ['떨어짐'],
  떨어짐: ['추락'],
  끼임: ['끼임'],
  위험성평가: ['위험성 평가'],
  안전검사: ['안전검사', '정기검사'],
  석면: ['석면안전관리법', '석면'],
  소음: ['소음·진동', '소음'],
  조도: ['조명', '조도'],
  환기: ['환기설비'],
  전기: ['전기안전관리법', '감전'],
  보일러: ['압력용기', '보일러']
};

function tokenize(q) {
  const raw = String(q || '').toLowerCase()
    .replace(/[^0-9a-z가-힣ㄱ-ㅎ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const out = [];
  raw.forEach((t) => {
    let w = t.replace(/(은|는|이|가|을|를|의|에|와|과|로|으로|에서|에게|부터|까지|보다|처럼|만|도|랑|하고|이며|인지)$/, '');
    if (!w) return;
    if (STOP.has(w)) return;
    if (w.length < 2 && !/^(psv|prv|psm|msds|cctv|twa|sts|sif|loto|kosha|epa|osha|cas)$/.test(w)) return;
    out.push(w);
  });
  return out;
}

function expandTerms(tokens) {
  const set = new Set(tokens);
  tokens.forEach((t) => {
    (SYN[t] || []).forEach((x) => set.add(String(x).toLowerCase()));
    (SYN[norm(t)] || []).forEach((x) => set.add(String(x).toLowerCase()));
  });
  return [...set];
}

/* ------------------------------ 의도 분류 ------------------------------ */
function detectChem(q) {
  const nq = norm(q);
  const hits = [];
  for (const e of CHEM_INDEX) {
    if (e.key.length < 2) continue;
    if (nq.indexOf(e.key) > -1) {
      const dup = hits.find((h) => h.s.id === e.s.id);
      if (dup) dup.score += 1;
      else hits.push({ s: e.s, key: e.raw, score: e.key.length + (e.key.length >= 4 ? 2 : 0) });
    }
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, 3);
}

function detectTopics(q, terms) {
  const nq = norm(q);
  const tokenSet = new Set(terms.map((t) => norm(t)).filter((t) => t.length >= 2));
  const scored = [];
  LAWS.topics.forEach((t) => {
    let s = 0;
    (t.keywords || []).forEach((k) => {
      const nk = norm(k);
      if (!nk || nk.length < 2) return;
      if (nq.indexOf(nk) > -1) s += nk.length >= 4 ? 6 : 4;
      if (tokenSet.has(nk)) s += 5; // 질문에 주제어가 그대로 들어 있으면 우선
    });
    terms.forEach((x) => {
      const nx = norm(x);
      if (nx.length >= 2 && norm(t.label).indexOf(nx) > -1) s += 2;
    });
    if (s > 0) scored.push({ t, s });
  });
  scored.sort((a, b) => b.s - a.s);
  return scored.slice(0, 2).map((x) => x.t);
}

/* ------------------------------ 법령 조문 ------------------------------ */
function lawOf(idOrName) {
  if (!idOrName) return null;
  if (LAW_BY_ID[idOrName]) return LAW_BY_ID[idOrName];
  return LAW_BY_NAME[norm(idOrName)] || null;
}
function articleOf(law, no) {
  if (!law || !no) return null;
  return (law.articles || []).find((a) => norm(a.no) === norm(no)) || null;
}
function topicLegal(topic) {
  const out = [];
  (topic.domestic || []).forEach((d) => {
    const law = lawOf(d.law);
    const art = articleOf(law, d.no);
    out.push({
      law: law ? law.name : String(d.law),
      lawShort: law ? (law.short || law.name) : '',
      article: d.no,
      title: art ? art.title : '',
      point: art ? art.point : (d.note || ''),
      target: art ? (art.target || '') : '',
      period: art ? (art.period || '') : '',
      note: d.note || '',
      url: (art && art.url) || (law && law.url) || LAW_HOME,
      basis: '의무',
      source: 'curation'
    });
  });
  return out;
}
function searchArticles(terms) {
  const strong = terms.map(norm).filter((t) => t.length >= 2 && !WEAK.has(t));
  const weak = terms.map(norm).filter((t) => t.length >= 2 && WEAK.has(t));
  if (!strong.length && !weak.length) return [];
  const rows = [];
  LAWS.laws.forEach((law) => {
    (law.articles || []).forEach((a) => {
      const hay = norm([a.title, a.point, a.target, a.period].join(' '));
      let s = 0;
      strong.forEach((t) => { if (hay.indexOf(t) > -1) s += t.length >= 4 ? 7 : 4; });
      weak.forEach((t) => { if (hay.indexOf(t) > -1) s += 1; });
      if (s >= 4) {
        rows.push({
          law: law.name, lawShort: law.short || law.name, article: a.no, title: a.title,
          point: a.point, target: a.target || '', period: a.period || '', note: '',
          url: a.url || law.url || LAW_HOME, basis: '의무', source: 'curation', score: s
        });
      }
    });
  });
  rows.sort((a, b) => b.score - a.score);
  return uniqBy(rows, (r) => norm(r.law) + '|' + norm(r.article)).slice(0, 6);
}

/* ------------------------------ KOSHA ------------------------------ */
function koshaSearch(terms, limit) {
  const list = [];
  const tokens = terms.map(norm).filter((t) => t.length >= 2 && !WEAK.has(t));
  if (!tokens.length) return [];
  KOSHA.guides.forEach((g) => {
    const name = norm(g.name);
    let s = 0;
    tokens.forEach((t) => { if (name.indexOf(t) > -1) s += t.length >= 3 ? 5 : 3; });
    if (!s) return;
    if (g.status !== '폐지') s += 2;
    list.push({ g, s });
  });
  list.sort((a, b) => b.s - a.s || String(b.g.date || '').localeCompare(String(a.g.date || '')));
  return list.slice(0, limit || 4).map((x) => ({
    code: x.g.code, name: x.g.name, cat: x.g.cat, status: x.g.status, date: x.g.date,
    url: KOSHA_PORTAL, basis: '권고', source: 'index', score: x.s
  }));
}

/* ------------------------------ 실시간 API ------------------------------ */
async function liveLawSearch(q) {
  try {
    const url = BASE + '/api/law-search?q=' + encodeURIComponent(q) + '&scope=kr';
    const res = await withTimeout(fetch(url, { headers: { 'User-Agent': 'HSE-Hub-Agent/1.0' } }), 14000, 'law-search');
    if (!res.ok) return { legal: [], kosha: [], ok: false, error: 'HTTP ' + res.status };
    const data = await res.json();
    const legal = uniqBy((data.domestic || []).map((x) => ({
      law: x.law, lawShort: '', article: x.no, title: x.title || '',
      point: (x.keyClauses || []).map((c) => (c.label ? c.label + ' ' : '') + c.text).join(' ').slice(0, 400),
      figures: x.figures || [], url: x.url || LAW_HOME, basis: '의무', source: 'live'
    })), (r) => norm(r.law) + '|' + norm(r.article)).slice(0, 5);
    const kosha = uniqBy((data.kosha || []).map((g) => ({
      code: g.code || '', name: g.name || '', cat: g.cat || g.field || '', status: g.status || '',
      excerpt: clip(g.excerpt || g.summary || '', 240), url: g.url || KOSHA_PORTAL, basis: '권고', source: 'live'
    })), (g) => norm(g.name)).slice(0, 4);
    return { legal, kosha, ok: true, counts: data.counts || {} };
  } catch (e) {
    return { legal: [], kosha: [], ok: false, error: String((e && e.message) || e) };
  }
}

async function liveChemSearch(name) {
  try {
    const url = BASE + '/api/chem-search?q=' + encodeURIComponent(name);
    const res = await withTimeout(fetch(url, { headers: { 'User-Agent': 'HSE-Hub-Agent/1.0' } }), 12000, 'chem-search');
    if (!res.ok) return null;
    const data = await res.json();
    const first = (data.items || data.results || [])[0] || data.item || null;
    return first;
  } catch (e) { return null; }
}

/* ------------------------------ 사고 · 브리핑 ------------------------------ */
function searchAccidents(terms, limit) {
  const tokens = terms.map(norm).filter((t) => t.length >= 2);
  const rows = [];
  (HSE.recentAccidents || []).forEach((r) => {
    const hay = norm([r.title, r.summary, r.cause, r.type, r.industry, (r.tags || []).join(' '), r.location].join(' '));
    let s = 0;
    tokens.forEach((t) => {
      if (hay.indexOf(t) > -1) s += WEAK.has(t) ? 1 : (t.length >= 4 ? 6 : 4);
    });
    if (s > 0) rows.push({ r, s });
  });
  rows.sort((a, b) => b.s - a.s || String(b.r.date).localeCompare(String(a.r.date)));
  return rows.slice(0, limit || 5).map((x) => ({
    date: x.r.date, title: x.r.title, type: x.r.type, industry: x.r.industry,
    casualties: x.r.casualties, location: x.r.location, summary: clip(x.r.summary, 220),
    url: x.r.sourceUrl, sourceName: x.r.sourceName, isMajor: !!x.r.isMajor
  }));
}
function searchLessons(terms, limit) {
  const tokens = terms.map(norm).filter((t) => t.length >= 2);
  const rows = [];
  (HSE.lessons || []).forEach((l) => {
    const hay = norm([l.title, l.accidentSummary, l.directCause, l.rootCause, l.prevention, (l.tags || []).join(' ')].join(' '));
    let s = 0;
    tokens.forEach((t) => { if (hay.indexOf(t) > -1) s += WEAK.has(t) ? 1 : (t.length >= 4 ? 6 : 4); });
    if (s > 0) rows.push({ l, s });
  });
  rows.sort((a, b) => b.s - a.s);
  return rows.slice(0, limit || 3).map((x) => ({
    year: x.l.year, title: x.l.title, summary: clip(x.l.accidentSummary, 200),
    sif: clip(x.l.sifPerspective, 200), prevention: clip(x.l.prevention, 200),
    url: x.l.sourceUrl, sourceName: x.l.sourceName
  }));
}
function searchBriefings(terms, limit) {
  const tokens = terms.map(norm).filter((t) => t.length >= 2);
  const rows = [];
  (HSE.briefings || []).forEach((b) => {
    const hay = norm([b.title, b.summary, b.core, b.action, b.status, (b.tags || []).join(' '), (b.source || {}).label].join(' '));
    let s = 0;
    tokens.forEach((t) => { if (hay.indexOf(t) > -1) s += WEAK.has(t) ? 1 : (t.length >= 4 ? 5 : 3); });
    if (s > 0) rows.push({ b, s });
  });
  rows.sort((a, b) => b.s - a.s || String(b.b.date).localeCompare(String(a.b.date)));
  return rows.slice(0, limit || 3).map((x) => ({
    date: x.b.date, title: x.b.title, status: x.b.status,
    summary: clip(x.b.summary, 200), url: (x.b.source || {}).url || '', sourceLabel: (x.b.source || {}).label || '', id: x.b.id
  }));
}

/* ------------------------------ 화학물질 답변 ------------------------------ */
function chemEntry(s) {
  const h = s.hwaryung || {};
  const san = s.sanan || {};
  const acc = h.accident || {};
  return {
    name: s.ko, en: s.en, cas: s.cas, formula: s.formula || '', group: s.group || '',
    twa: s.twa || '', stel: s.stel || '',
    ghs: s.ghs ? { signal: s.ghs.signal || '', h: (s.ghs.h || []).slice(0, 6), note: clip(s.ghs.note || '', 180) } : null,
    hwaryung: {
      toxic: h.toxic === 'y', accident: !!acc.designated,
      accidentPct: acc.pct || '', limit: clip(h.limit || '', 160), regNo: h.regNo || ''
    },
    sanan: {
      managed: san.managed === 'y', special: san.special === 'y', specialPct: san.specialPct || '',
      measure: san.measure || '', exam: san.exam || ''
    },
    dangerous: s.dangerous ? { cls: s.dangerous.class || '', qty: s.dangerous.qty || '' } : null,
    env: s.env ? clip([s.env.air === 'y' ? '대기' : '', s.env.water === 'y' ? '수질' : '', s.env.waste === 'y' ? '폐기물' : ''].filter(Boolean).join('·') + ' ' + (s.env.note || ''), 160) : '',
    url: 'https://hse-hub-mu.vercel.app/#chem'
  };
}

function chemPoints(c) {
  const out = [];
  if (c.twa || c.stel) out.push(`노출기준: TWA ${c.twa || '—'}${c.stel ? ' · STEL ' + c.stel : ''} (산업안전보건법 노출기준 고시)`);
  if (c.hwaryung.accident) out.push(`화관법: 사고대비물질 지정${c.hwaryung.accidentPct ? ' — 규정수량 ' + c.hwaryung.accidentPct + '%' : ''}${c.hwaryung.limit ? ' · ' + c.hwaryung.limit : ''}`);
  else if (c.hwaryung.toxic) out.push(`화관법: 유독물질 지정${c.hwaryung.limit ? ' · ' + c.hwaryung.limit : ''}`);
  if (c.sanan.special) out.push(`산안법: 특별관리물질${c.sanan.specialPct ? ' (' + c.sanan.specialPct + ')' : ''} — ${c.sanan.measure ? '작업환경측정 ' + c.sanan.measure + ', ' : ''}${c.sanan.exam ? '특수건강진단 ' + c.sanan.exam : ''}`);
  else if (c.sanan.managed) out.push(`산안법: 관리대상 유해물질 — ${c.sanan.measure ? '작업환경측정 ' + c.sanan.measure + ', ' : ''}${c.sanan.exam ? '특수건강진단 ' + c.sanan.exam : ''}`);
  if (c.dangerous && c.dangerous.qty) out.push(`위험물안전관리법: ${c.dangerous.cls} · 지정수량 ${c.dangerous.qty}`);
  if (c.env) out.push(`환경: ${c.env}`);
  if (c.ghs && c.ghs.note) out.push(`GHS: ${c.ghs.note}`);
  out.push('MSDS 작성·게시, 취급시설 정기검사(화관법 제24조)·자체점검(제26조), 작업환경측정·특수건강진단은 물질별 주기를 확인하세요.');
  return out;
}

/* ------------------------------ 선택: LLM 다듬기 ------------------------------ */
async function polish(question, evidence) {
  const prompt = [
    '다음은 한국 HSE(보건·안전·환경) 데이터베이스에서 검색한 실제 근거입니다.',
    '근거에 없는 내용은 쓰지 말고, 3~5문장의 한국어 핵심 답변만 작성하세요. 수치·주기·조문번호는 근거 그대로 인용하세요.',
    '',
    '질문: ' + question,
    '근거(JSON): ' + JSON.stringify(evidence).slice(0, 6000)
  ].join('\n');

  if (process.env.GEMINI_API_KEY) {
    try {
      const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;
      const res = await withTimeout(fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 600 } })
      }), 12000, 'gemini');
      if (res.ok) {
        const j = await res.json();
        const text = (((j.candidates || [])[0] || {}).content || {}).parts;
        const out = Array.isArray(text) ? text.map((p) => p.text || '').join(' ').trim() : '';
        if (out.length > 40) return { text: out, engine: 'builtin+gemini' };
      }
    } catch (e) { /* 내장 엔진 결과 유지 */ }
  }

  if (process.env.OPENAI_API_KEY) {
    try {
      const res = await withTimeout(fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.OPENAI_API_KEY },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
          temperature: 0.2, max_tokens: 600,
          messages: [{ role: 'system', content: '한국 HSE 실무 보조자입니다. 주어진 근거만 사용해 간결한 한국어로 답합니다.' }, { role: 'user', content: prompt }]
        })
      }), 12000, 'openai');
      if (res.ok) {
        const j = await res.json();
        const out = ((((j.choices || [])[0] || {}).message || {}).content || '').trim();
        if (out.length > 40) return { text: out, engine: 'builtin+openai' };
      }
    } catch (e) { /* 내장 엔진 결과 유지 */ }
  }

  return null;
}

/* ------------------------------ 답변 조합 ------------------------------ */
function buildTabs(q, opts) {
  const tabs = [];
  const o = opts || {};
  if (o.law) tabs.push({ label: '법규·조문 검색', tab: 'laws', q: o.law });
  if (o.chem) tabs.push({ label: '화학물질·MSDS', tab: 'chem', q: o.chem });
  if (o.accident) tabs.push({ label: '최근 사고 (1년)', tab: 'recent' });
  if (o.lessons) tabs.push({ label: '사고사례·Lessons', tab: 'lessons' });
  if (o.briefing) tabs.push({ label: '법규·뉴스 브리핑', tab: 'briefing' });
  if (!tabs.length) tabs.push({ label: '법규·조문 검색', tab: 'laws', q: q.slice(0, 40) });
  return tabs;
}

async function answer(question) {
  const q = String(question || '').trim();
  const tokens = tokenize(q);
  const terms = expandTerms(tokens);
  const nq = norm(q);

  const chemHits = detectChem(q);
  const topics = detectTopics(q, terms);

  const wantChem = chemHits.length > 0 || hasAny(q, ['화학물질', 'msds', '물질안전보건자료', '노출기준', '유해물질', '독성', '취급']);
  const wantAccident = hasAny(q, ['사고', '사례', '재해', '화재', '폭발', '누출', '끼임', '떨어짐', '추락', '질식', '사망', '부상']);
  const wantKosha = hasAny(q, ['kosha', '지침', '가이드', '기술지침', '권고']);
  const wantLaw = hasAny(q, ['법', '조문', '조', '규칙', '기준', '의무', '주기', '점검', '검사', '허가', '신고', '교육', '평가', '측정', '설치', '보고', '규정']) || topics.length > 0;

  const intent = [];
  if (wantLaw) intent.push('law');
  if (wantChem) intent.push('chem');
  if (wantAccident) intent.push('accident');
  if (wantKosha) intent.push('kosha');
  if (!intent.length) intent.push('law');

  /* -------- 로컬 검색 -------- */
  let legal = [];
  topics.forEach((t) => { legal = legal.concat(topicLegal(t)); });

  const strongTerms = terms.filter((t) => norm(t).length >= 2 && !WEAK.has(norm(t)));
  const articleTerms = strongTerms.length ? strongTerms : terms;
  legal = legal.concat(searchArticles(articleTerms));
  legal = uniqBy(legal, (r) => norm(r.law) + '|' + norm(r.article));

  let kosha = koshaSearch(terms.concat(topics.flatMap((t) => (t.keywords || []).slice(0, 4))), 5);
  let accidents = searchAccidents(terms, 5);
  let lessons = searchLessons(terms, 3);
  let briefings = searchBriefings(terms, 3);
  let chems = chemHits.map((h) => chemEntry(h.s));

  /* 사고 유형만 지정된 경우(예: 화재·폭발) 유형 필터로 보완 */
  if (!accidents.length && wantAccident) {
    const types = terms.filter((t) => ['화재·폭발', '떨어짐', '끼임', '부딪힘', '맞음', '깔림·뒤집힘', '무너짐·매몰', '질식·중독', '감전'].includes(t) || ['화재', '폭발'].includes(t));
    const wanted = types.map((t) => (t === '화재' || t === '폭발' ? '화재·폭발' : t));
    if (wanted.length) {
      accidents = (HSE.recentAccidents || [])
        .filter((r) => wanted.indexOf(r.type) > -1)
        .sort((a, b) => String(b.date).localeCompare(String(a.date)))
        .slice(0, 6)
        .map((r) => ({
          date: r.date, title: r.title, type: r.type, industry: r.industry, casualties: r.casualties,
          location: r.location, summary: clip(r.summary, 220), url: r.sourceUrl, sourceName: r.sourceName, isMajor: !!r.isMajor
        }));
    }
  }

  /* -------- 실시간 보완 (법규/KOSHA) -------- */
  const notes = [];
  let liveUsed = false;
  const liveQuery = (topics[0] && (topics[0].keywords || []).find((k) => String(k).length >= 2)) || strongTerms[0] || tokens[0] || '';
  if ((wantLaw || wantKosha) && liveQuery && liveQuery.length <= 60) {
    const live = await liveLawSearch(liveQuery);
    if (live.ok) {
      liveUsed = true;
      legal = uniqBy(legal.concat(live.legal), (r) => norm(r.law) + '|' + norm(r.article));
      kosha = uniqBy(kosha.concat(live.kosha), (g) => norm(g.name));
    } else {
      notes.push('실시간 법령 조회(law.go.kr)가 응답하지 않아 내장 데이터 기준으로 답변했습니다.');
    }
  }

  /* 화학물질 실시간 보완 */
  if (wantChem && !chems.length && (chemHits.length || strongTerms.length)) {
    const name = (chemHits[0] && chemHits[0].s.ko) || strongTerms[0];
    const live = await liveChemSearch(name);
    if (live) {
      chems = [{
        name: live.ko || name, en: live.en || '', cas: live.cas || '', twa: live.twa || '', stel: live.stel || '',
        hwaryung: { toxic: false, accident: false, accidentPct: '', limit: '', regNo: '' },
        sanan: { managed: false, special: false, specialPct: '', measure: '', exam: '' },
        dangerous: null, env: '', url: 'https://hse-hub-mu.vercel.app/#chem', liveNote: 'PubChem 보강'
      }];
    }
  }

  legal = legal.slice(0, 6);
  kosha = kosha.slice(0, 4);
  chems = chems.slice(0, 3);

  /* -------- ① 핵심 답변 -------- */
  const bullets = [];
  let headline = '';

  const lawExplicit = hasAny(q, ['법령', '법률', '조문', '조', '규칙', '의무', '기준', '주기', '점검', '검사', '허가', '신고', '교육', '평가', '측정', '설치', '보고']);
  const accidentFirst = wantAccident && accidents.length > 0 && !lawExplicit;

  if (accidentFirst) {
    const a0 = accidents[0];
    const types = [...new Set(accidents.map((a) => a.type))].join('·');
    headline = `최근 1년 공개자료에서 ${types ? '「' + types + '」 ' : ''}사고 ${accidents.length}건을 확인했습니다. 가장 최근은 ${String(a0.date).replace(/-/g, '.')} ${clip(a0.title, 70)} (${a0.casualties})입니다.`;
    accidents.slice(1, 5).forEach((a) => bullets.push(`${String(a.date).replace(/-/g, '.')} ${a.title} — ${a.casualties} · ${a.location || a.industry || ''}${a.isMajor ? ' (주요 이슈)' : ''}`));
  } else if (topics.length && topics[0].headline) {
    headline = topics[0].headline;
  }

  if (chems.length) {
    const c = chems[0];
    const parts = [];
    if (c.twa || c.stel) parts.push(`노출기준 TWA ${c.twa || '—'}${c.stel ? '·STEL ' + c.stel : ''}`);
    if (c.hwaryung && c.hwaryung.accident) parts.push('화관법 사고대비물질');
    else if (c.hwaryung && c.hwaryung.toxic) parts.push('화관법 유독물질');
    if (c.sanan && c.sanan.special) parts.push('산안법 특별관리물질');
    if (c.dangerous && c.dangerous.qty) parts.push(`위험물 ${c.dangerous.cls}`);
    const line = `${c.name}${c.cas ? '(' + c.cas + ')' : ''}은(는)${parts.length ? ' ' + parts.join(' · ') + ' 규제 대상입니다.' : ' 국내 화학물질 규제 정보를 확인했습니다.'}`;
    headline = headline ? headline + ' ' + line : line;
    chemPoints(c).slice(0, 6).forEach((p) => bullets.push(p));
  } else if (topics.length && !accidentFirst) {
    const t = topics[0];
    (t.summary || []).slice(0, 2).forEach((s) => bullets.push(clip(s, 300)));
  }

  if (!bullets.length && accidents.length && !accidentFirst) {
    bullets.push(`최근 1년 공개자료에서 조건에 맞는 사고 ${accidents.length}건을 확인했습니다.`);
    accidents.slice(0, 3).forEach((a) => bullets.push(`${a.date.replace(/-/g, '.')} ${a.title} — ${a.casualties}${a.isMajor ? ' (주요 이슈)' : ''}`));
  }

  if (!bullets.length && legal.length) {
    legal.slice(0, 3).forEach((l) => {
      const fig = (l.figures || []).length ? ' [기준: ' + l.figures.slice(0, 3).join(', ') + ']' : '';
      bullets.push(`${l.law} ${l.article} ${l.title} — ${clip(l.point || l.note, 200)}${fig}`);
    });
  }

  if (!headline) {
    const counts = [];
    if (legal.length) counts.push(`법령 조문 ${legal.length}건`);
    if (kosha.length) counts.push(`KOSHA GUIDE ${kosha.length}건`);
    if (accidents.length) counts.push(`사고사례 ${accidents.length}건`);
    if (briefings.length) counts.push(`브리핑 ${briefings.length}건`);
    headline = counts.length
      ? `'${clip(q, 40)}' 관련 자료를 ${counts.join(' · ')} 찾았습니다. 아래 근거를 확인하세요.`
      : `'${clip(q, 40)}'에 대한 근거를 데이터베이스에서 찾지 못했습니다. 법규·조문 검색 탭에서 직접 검색하거나 질문을 조금 더 구체적으로 적어 주세요.`;
  }

  if (!bullets.length && !legal.length && !kosha.length && !accidents.length && !chems.length) {
    bullets.push('질문에 포함된 법령명·물질명·사고 유형을 조금 더 구체적으로 알려주시면 정확한 조문과 기준을 찾아 드립니다.');
  }

  /* -------- ③ 링크 -------- */
  const links = [];
  legal.slice(0, 4).forEach((l) => { if (l.url) links.push({ label: `${l.law} ${l.article}`, url: l.url, kind: 'law' }); });
  kosha.slice(0, 2).forEach((g) => links.push({ label: `KOSHA ${g.code ? g.code + ' ' : ''}${clip(g.name, 46)}`, url: g.url || KOSHA_PORTAL, kind: 'kosha' }));
  accidents.slice(0, 3).forEach((a) => { if (a.url) links.push({ label: `${a.date} ${clip(a.title, 40)}`, url: a.url, kind: 'accident' }); });
  briefings.slice(0, 2).forEach((b) => { if (b.url) links.push({ label: clip(b.title, 46), url: b.url, kind: 'briefing' }); });
  const uniqueLinks = uniqBy(links, (l) => l.url);

  const out = {
    ok: true,
    question: q,
    intent,
    keywords: tokens.slice(0, 8),
    topics: topics.map((t) => ({ id: t.id, label: t.label })),
    answer: {
      headline,
      bullets: uniqBy(bullets.map((b) => clip(b, 380)), (b) => b).slice(0, 7),
      disclaimer: '법령 해석·적용은 원문과 관할 기관 기준으로 최종 판단하세요. KOSHA GUIDE는 법적 강제 의무가 아닌 권고 기준입니다.'
    },
    legal: legal.map((l) => ({
      law: l.law, article: l.article, title: l.title, point: clip(l.point || l.note, 320),
      period: l.period || '', figures: l.figures || [], url: l.url, basis: '의무', source: l.source || 'curation'
    })),
    kosha: kosha.map((g) => ({ code: g.code, name: g.name, cat: g.cat || '', status: g.status || '', excerpt: g.excerpt || '', url: g.url || KOSHA_PORTAL, basis: '권고' })),
    chem: chems,
    accidents: accidents.slice(0, 5),
    lessons: lessons.slice(0, 2),
    briefings,
    links: uniqueLinks.slice(0, 8),
    tabs: buildTabs(q, {
      law: (topics[0] && (topics[0].keywords || [])[0]) || strongTerms[0] || tokens[0],
      chem: chems[0] ? chems[0].name : (wantChem ? (strongTerms[0] || '') : ''),
      accident: accidents.length > 0,
      lessons: lessons.length > 0,
      briefing: briefings.length > 0
    }),
    engine: 'builtin',
    liveLaw: liveUsed,
    notes,
    generatedAt: new Date().toISOString()
  };

  /* -------- 선택: LLM 다듬기 -------- */
  const polished = await polish(q, {
    topics: topics.map((t) => ({ id: t.id, headline: t.headline, summary: (t.summary || []).slice(0, 2) })),
    legal: out.legal.slice(0, 4),
    kosha: out.kosha.slice(0, 3),
    chem: out.chem.map((c) => ({ name: c.name, cas: c.cas, twa: c.twa, stel: c.stel, hwaryung: c.hwaryung, sanan: c.sanan })),
    accidents: out.accidents.slice(0, 3)
  });
  if (polished) {
    out.answer.headline = polished.text;
    out.engine = polished.engine;
  }

  return out;
}

/* ------------------------------ handler ------------------------------ */
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') { res.status(204).end(); return; }

  try {
    let question = '';
    if (req.method === 'GET') {
      question = String((req.query && (req.query.q || req.query.question)) || '');
    } else if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
      question = String((body && (body.question || body.q)) || '');
    } else {
      res.status(405).json({ ok: false, error: 'method_not_allowed' });
      return;
    }

    question = question.trim();
    if (!question) { res.status(400).json({ ok: false, error: 'missing_question', message: '질문(question)을 입력해 주세요.' }); return; }
    if (question.length > 300) { res.status(400).json({ ok: false, error: 'question_too_long', message: '질문은 300자 이내로 입력해 주세요.' }); return; }

    const data = await answer(question);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(data);
  } catch (e) {
    res.status(500).json({ ok: false, error: 'agent_failed', message: String((e && e.message) || e) });
  }
};

module.exports.config = { maxDuration: 30 };
