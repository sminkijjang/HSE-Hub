/**
 * HSE Hub — 실시간 법규 검색 API
 * GET /api/law-search?q=<검색어>&scope=all|kr|intl
 *
 * 국내: 국가법령정보센터(open.law.go.kr DRF) 법령 본문검색 + 법령 본문(조문) 조회
 * 해외: eCFR 공개 검색 API (29 CFR = OSHA, 40 CFR = EPA)
 *
 * 응답: { query, scope, generatedAt, domestic: [...], intl: [...], notes: [], errors: [] }
 */

const LAW_OC = process.env.LAW_OC || 'abcd';
const LAW_BASE = 'https://www.law.go.kr/DRF';
const UA = 'Mozilla/5.0 (compatible; HSE-Hub/1.0; +https://hse-hub-mu.vercel.app)';

/* 핵심 EHS 법령 — 본문검색 결과 정렬 시 우선순위 */
const CORE_LAWS = [
  '산업안전보건기준에 관한 규칙',
  '산업안전보건법 시행규칙',
  '산업안전보건법 시행령',
  '산업안전보건법',
  '중대재해 처벌 등에 관한 법률',
  '화학물질관리법',
  '화학물질의 등록 및 평가 등에 관한 법률',
  '위험물안전관리법',
  '고압가스 안전관리법',
  '건설기계관리법',
  '대기환경보전법',
  '물환경보전법',
  '폐기물관리법',
  '소방시설 설치 및 관리에 관한 법률',
  '전기안전관리법',
  '승강기 안전관리법',
  '석면안전관리법',
  '소음ㆍ진동관리법'
];

/* 한글 검색어 → eCFR 영문 검색어 보조 매핑 */
const KO_EN = [
  [/지게차|포크리프트/g, 'powered industrial truck forklift'],
  [/안전검사|정기검사/g, 'inspection'],
  [/안전인증|자율안전확인/g, 'certification'],
  [/기계\s*방호|방호장치|방호조치|덮개|울\b/g, 'machine guarding'],
  [/조도|조명|럭스|채광/g, 'illumination lighting'],
  [/크레인|호이스트|양중기/g, 'crane hoist'],
  [/고소작업대|비계|추락/g, 'fall protection aerial lift scaffold'],
  [/보호구|개인보호구|안전모|안전화|방진마스크/g, 'personal protective equipment'],
  [/작업환경측정/g, 'workplace exposure monitoring'],
  [/특수건강진단|건강진단/g, 'medical surveillance health examination'],
  [/소음|청력/g, 'noise hearing conservation'],
  [/석면/g, 'asbestos'],
  [/계단|계단참/g, 'stairway stairs'],
  [/정전기/g, 'static electricity'],
  [/분진|먼지/g, 'dust'],
  [/아황산가스|이산화황/g, 'sulfur dioxide'],
  [/일산화탄소/g, 'carbon monoxide'],
  [/황화수소/g, 'hydrogen sulfide'],
  [/밀폐공간|산소결핍/g, 'confined space'],
  [/화기작업|용접|용단/g, 'hot work welding'],
  [/위험물|인화성|인화점/g, 'flammable liquids'],
  [/방폭|폭발위험장소/g, 'explosion proof hazardous location'],
  [/위험성평가/g, 'risk assessment'],
  [/화학물질|MSDS|물질안전보건자료/g, 'hazard communication safety data sheet'],
  [/전기|감전/g, 'electrical safety'],
  [/환기|국소배기/g, 'ventilation exhaust'],
  [/압력용기|안전밸브/g, 'pressure vessel relief valve'],
  [/사다리/g, 'ladder'],
  [/난간/g, 'guardrail'],
  [/굴착|토공/g, 'excavation'],
  [/해체|철거/g, 'demolition']
];

const cache = new Map();
const lawTextCache = new Map();
const lawMetaCache = new Map();
const TTL = 5 * 60 * 1000;

/* 어떤 EHS 검색어든 가장 많이 인용되는 법령 — 검색 결과에 없어도 함께 조회 */
const ALWAYS_LAWS = ['산업안전보건기준에 관한 규칙'];

function nowMs() { return Date.now(); }

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error((label || 'request') + ' timeout ' + ms + 'ms')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function fetchText(url, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/xml,application/json,text/html,*/*' }, signal: ctl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

function decodeXml(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function cleanText(s) {
  return decodeXml(String(s || ''))
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tag(body, name) {
  const m = body.match(new RegExp('<' + name + '>([\\s\\S]*?)</' + name + '>'));
  return m ? decodeXml(m[1]).trim() : '';
}

function normKO(s) {
  return String(s || '').toLowerCase().replace(/[\s·ㆍ,\-_/()[\]{}'"“”‘’]/g, '');
}

function asArray(v) {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

function lawUrl(name) {
  return 'https://www.law.go.kr/법령/' + encodeURIComponent(String(name || '').replace(/\s+/g, ''));
}

/* ------------------------------- 국내 ------------------------------- */

function coreRank(name) {
  const n = String(name || '').replace(/\s+/g, '');
  for (let i = 0; i < CORE_LAWS.length; i++) {
    if (n === CORE_LAWS[i].replace(/\s+/g, '')) return 1000 - i * 10;
  }
  for (let i = 0; i < CORE_LAWS.length; i++) {
    if (n.includes(CORE_LAWS[i].replace(/\s+/g, ''))) return 500 - i * 5;
  }
  return 0;
}

async function resolveLawByName(name) {
  const key = 'name:' + name.replace(/\s+/g, '');
  const hit = lawMetaCache.get(key);
  if (hit && nowMs() - hit.t < 30 * 60 * 1000) return hit.law;
  const url = `${LAW_BASE}/lawSearch.do?OC=${LAW_OC}&target=law&type=JSON&query=${encodeURIComponent(name)}&search=1&display=10&sort=lapd`;
  const raw = await fetchText(url, 6000);
  let j;
  try { j = JSON.parse(raw); } catch (e) { return null; }
  const root = (j && j.LawSearch) || {};
  const items = asArray(root.law || []);
  const target = name.replace(/\s+/g, '');
  const found = items.find((x) => String(x['법령명한글'] || '').replace(/\s+/g, '') === target);
  if (!found) return null;
  const law = {
    name: found['법령명한글'] || name,
    mst: String(found['법령일련번호'] || ''),
    id: String(found['법령ID'] || ''),
    kind: found['법령구분명'] || '',
    ministry: found['소관부처명'] || '',
    eff: String(found['시행일자'] || ''),
    rank: 2000
  };
  lawMetaCache.set(key, { t: nowMs(), law });
  return law;
}

async function searchLawList(q) {
  const url = `${LAW_BASE}/lawSearch.do?OC=${LAW_OC}&target=law&type=JSON&query=${encodeURIComponent(q)}&search=2&display=100&sort=lapd`;
  const raw = await fetchText(url, 7000);
  let j;
  try { j = JSON.parse(raw); } catch (e) { throw new Error('법령 검색 응답 파싱 실패'); }
  const root = (j && (j.LawSearch || j.lawSearch)) || {};
  const items = asArray((root.law) || (root.법령) || []);
  return items.map((x) => ({
    name: x['법령명한글'] || x['법령명'] || '',
    mst: String(x['법령일련번호'] || ''),
    id: String(x['법령ID'] || ''),
    kind: x['법령구분명'] || '',
    ministry: x['소관부처명'] || '',
    eff: String(x['시행일자'] || ''),
    rank: coreRank(x['법령명한글'] || '')
  })).filter((x) => x.name && x.mst);
}

function parseArticles(xml) {
  const body = String(xml || '');
  const units = body.match(/<조문단위[^>]*>[\s\S]*?<\/조문단위>/g) || [];
  const out = [];
  for (const u of units) {
    if (tag(u, '조문여부') !== '조문') continue;
    const no = tag(u, '조문번호');
    const gaji = tag(u, '조문가지번호');
    const title = tag(u, '조문제목');
    const parts = [];
    const re = /<(조문내용|항내용|호내용|목내용)>([\s\S]*?)<\/\1>/g;
    let m;
    while ((m = re.exec(u))) parts.push(cleanText(m[2]));
    const text = parts.join(' ').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    let noLabel = no ? '제' + no + '조' : '';
    if (gaji && gaji !== '00' && gaji !== '0') noLabel += '의' + String(Number(gaji));
    out.push({ no: noLabel, title: title || titleFromText(text) || '', text });
  }
  return out;
}

function titleFromText(text) {
  const m = String(text).match(/^제\s*\d+조(?:의\s*\d+)?\s*\(([^)]{1,60})\)/);
  return m ? m[1] : '';
}

async function fetchLawXml(law) {
  const key = law.mst;
  const hit = lawTextCache.get(key);
  if (hit && nowMs() - hit.t < 30 * 60 * 1000) return hit.xml;
  const url = `${LAW_BASE}/lawService.do?OC=${LAW_OC}&target=law&type=XML&MST=${law.mst}&efYd=${law.eff || ''}`;
  const xml = await fetchText(url, 9000);
  if (!xml || xml.indexOf('<조문') < 0) throw new Error('법령 본문 없음');
  lawTextCache.set(key, { t: nowMs(), xml });
  return xml;
}

function makeExcerpt(text, tokens, width) {
  const t = String(text || '');
  const lower = t.toLowerCase();
  let pos = -1, hitTok = '';
  for (const tok of tokens) {
    const p = lower.indexOf(tok.toLowerCase());
    if (p >= 0 && (pos < 0 || p < pos)) { pos = p; hitTok = tok; }
  }
  const w = width || 240;
  if (pos < 0) return t.length > w ? t.slice(0, w) + '…' : t;
  const start = Math.max(0, pos - Math.floor(w * 0.35));
  const end = Math.min(t.length, start + w);
  return (start > 0 ? '…' : '') + t.slice(start, end).trim() + (end < t.length ? '…' : '');
}

async function searchKorean(q, notes) {
  const tokens = String(q).split(/\s+/).map((s) => s.trim()).filter((s) => s.length >= 1);
  const normQ = normKO(q);
  const laws = await searchLawList(q);
  if (!laws.length) {
    notes.push('국가법령정보센터 본문검색 결과가 없습니다.');
    return [];
  }
  laws.sort((a, b) => (b.rank - a.rank) || (a.name.length - b.name.length));
  const picks = [];
  const seenMst = new Set();
  try {
    for (const nm of ALWAYS_LAWS) {
      const base = await resolveLawByName(nm);
      if (base && base.mst && !seenMst.has(base.mst)) { picks.push(base); seenMst.add(base.mst); }
    }
  } catch (e) { /* 보조 조회 실패는 무시 */ }
  laws.forEach((l) => {
    if (picks.length >= 3) return;
    if (seenMst.has(l.mst)) return;
    seenMst.add(l.mst);
    picks.push(l);
  });
  const picked = picks.slice(0, 3);

  const results = await Promise.allSettled(picked.map(async (law) => {
    const xml = await fetchLawXml(law);
    const arts = parseArticles(xml);
    const scored = [];
    for (const a of arts) {
      const hay = normKO(a.text + ' ' + a.title + ' ' + a.no);
      if (!hay.includes(normQ) && !tokens.some((t) => t.length >= 2 && hay.includes(normKO(t)))) continue;
      let score = 0;
      if (normKO(a.title).includes(normQ)) score += 6;
      tokens.forEach((t) => {
        const n = normKO(t);
        if (n.length >= 2 && normKO(a.text).includes(n)) score += n.length >= 3 ? 3 : 2;
      });
      score += law.rank / 200;
      scored.push({ a, score });
    }
    scored.sort((x, y) => y.score - x.score);
    return scored.slice(0, 4).map(({ a }) => ({
      law: law.name,
      lawId: law.id,
      kind: law.kind,
      ministry: law.ministry,
      eff: law.eff,
      no: a.no,
      title: a.title || a.no,
      excerpt: makeExcerpt(a.text, tokens.concat([q]), 260),
      url: lawUrl(law.name)
    }));
  }));

  const out = [];
  const seen = new Set();
  results.forEach((r) => {
    if (r.status !== 'fulfilled') return;
    r.value.forEach((x) => {
      const k = x.law + '|' + x.no;
      if (seen.has(k)) return;
      seen.add(k);
      out.push(x);
    });
  });
  if (!out.length) notes.push('본문검색으로 법령은 찾았지만 검색어가 포함된 조문을 추출하지 못했습니다.');
  return out.slice(0, 14);
}

/* ------------------------------- 해외 ------------------------------- */

function toEnglish(q) {
  let s = String(q);
  let mapped = false;
  KO_EN.forEach(([re, en]) => {
    if (re.test(s)) { s = s.replace(re, ' ' + en + ' '); mapped = true; }
    re.lastIndex = 0;
  });
  s = s.replace(/[^\x00-\x7F]+/g, ' ').replace(/\s+/g, ' ').trim();
  return { text: s, mapped };
}

async function searchEcFR(q, notes) {
  const { text: en, mapped } = toEnglish(q);
  if (!en) {
    notes.push('한글 검색어를 eCFR 영문 검색어로 변환하지 못해 해외 조회를 건너뛰었습니다.');
    return [];
  }
  const url = `https://www.ecfr.gov/api/search/v1/results?query=${encodeURIComponent(en)}&per_page=25`;
  const raw = await fetchText(url, 8000);
  let j;
  try { j = JSON.parse(raw); } catch (e) { throw new Error('eCFR 응답 파싱 실패'); }
  const rows = asArray(j.results || []);
  const out = [];
  const seen = new Set();
  for (const r of rows) {
    const h = r.hierarchy || {};
    const title = String(h.title || '');
    if (title !== '29' && title !== '40') continue;
    const section = h.section || '';
    const key = title + '|' + (section || h.part || '') + '|' + (r.headings && r.headings.section ? cleanText(r.headings.section) : '');
    if (seen.has(key)) continue;
    seen.add(key);
    const heading = cleanText((r.headings && r.headings.section) || '');
    const part = h.part || '';
    const ref = section ? '§ ' + section : (part ? 'Part ' + part : '');
    const pageUrl = section
      ? `https://www.ecfr.gov/current/title-${title}/section-${section}`
      : `https://www.ecfr.gov/current/title-${title}/part-${part}`;
    const excerpt = cleanText(r.full_text_excerpt || '').replace(/\s*…\s*/g, ' … ').slice(0, 320);
    if (!ref) continue;
    out.push({
      agency: title === '40' ? 'EPA' : 'OSHA',
      titleNo: title,
      part,
      ref,
      heading: heading.replace(/\.$/, ''),
      excerpt,
      url: pageUrl
    });
    if (out.length >= 10) break;
  }
  if (!out.length) notes.push(`eCFR에서 "${en}" 검색 결과(29·40 CFR)가 없습니다.`);
  return out;
}

/* ------------------------------- handler ------------------------------- */

module.exports = async function handler(req, res) {
  const started = nowMs();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'GET') { res.status(405).json({ error: 'method_not_allowed' }); return; }

  const query = String((req.query && req.query.q) || '').trim();
  const scopeRaw = String((req.query && req.query.scope) || 'all');
  const scope = ['all', 'kr', 'intl'].includes(scopeRaw) ? scopeRaw : 'all';

  if (!query) { res.status(400).json({ error: 'missing_query', message: 'q 파라미터가 필요합니다.' }); return; }
  if (query.length > 80) { res.status(400).json({ error: 'query_too_long' }); return; }

  const key = scope + '|' + query.toLowerCase();
  const cached = cache.get(key);
  if (cached && nowMs() - cached.t < TTL) {
    res.setHeader('X-Cache', 'HIT');
    res.status(200).json(Object.assign({}, cached.data, { cached: true }));
    return;
  }

  const notes = [];
  const errors = [];
  const wantKR = scope === 'all' || scope === 'kr';
  const wantIntl = scope === 'all' || scope === 'intl';

  const [kr, intl] = await Promise.all([
    wantKR ? withTimeout(searchKorean(query, notes), 12000, 'law.go.kr').catch((e) => { errors.push('국내: ' + e.message); return []; }) : Promise.resolve([]),
    wantIntl ? withTimeout(searchEcFR(query, notes), 10000, 'eCFR').catch((e) => { errors.push('해외: ' + e.message); return []; }) : Promise.resolve([])
  ]);

  const data = {
    query,
    scope,
    generatedAt: new Date().toISOString(),
    domestic: kr,
    intl,
    counts: { domestic: kr.length, intl: intl.length },
    notes,
    errors,
    source: {
      kr: '국가법령정보센터 법령데이터 API (law.go.kr)',
      intl: 'eCFR 공개 검색 API (ecfr.gov) — OSHA 29 CFR / EPA 40 CFR'
    },
    elapsedMs: nowMs() - started
  };

  if (kr.length || intl.length) cache.set(key, { t: nowMs(), data });
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
  res.status(200).json(data);
};

module.exports.config = { maxDuration: 30 };
