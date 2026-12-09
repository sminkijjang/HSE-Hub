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

/* 핵심 EHS 법령 — 항상 함께 조회하고 우선 정렬 */
const CORE_LAWS = [
  '산업안전보건기준에 관한 규칙',
  '산업안전보건법',
  '산업안전보건법 시행령',
  '산업안전보건법 시행규칙',
  '중대재해 처벌 등에 관한 법률',
  '연구실 안전환경 조성에 관한 법률',
  '건설기술 진흥법',
  '건설기계관리법',
  '에너지이용 합리화법',
  '에너지이용 합리화법 시행령',
  '에너지이용 합리화법 시행규칙',
  '고압가스 안전관리법',
  '도시가스사업법',
  '액화석유가스의 안전관리 및 사업법',
  '전기안전관리법',
  '전기사업법',
  '화학물질관리법',
  '화학물질의 등록 및 평가 등에 관한 법률',
  '생활화학제품 및 살생물제의 안전관리에 관한 법률',
  '위험물안전관리법',
  '화재의 예방 및 안전관리에 관한 법률',
  '소방시설 설치 및 관리에 관한 법률',
  '소방기본법',
  '대기환경보전법',
  '물환경보전법',
  '폐기물관리법',
  '토양환경보전법',
  '소음ㆍ진동관리법',
  '악취방지법',
  '환경오염시설의 통합관리에 관한 법률',
  '승강기 안전관리법',
  '석면안전관리법'
];
const ALWAYS_LAWS = ['산업안전보건기준에 관한 규칙', '산업안전보건법'];

/* 검색어 영역별로 반드시 함께 조회할 법령 */
const DOMAIN_LAWS = [
  { re: /보일러|압력용기|검사대상기기|열사용기자재|에너지진단|에너지이용/, laws: ['에너지이용 합리화법'] },
  { re: /전기안전|전기설비|감전|누전|배선|차단기|전기사업/, laws: ['전기안전관리법'] },
  { re: /도시가스|가스배관|가스누출|가스시설/, laws: ['도시가스사업법'] },
  { re: /LPG|액화석유가스/i, laws: ['액화석유가스의 안전관리 및 사업법'] },
  { re: /고압가스/, laws: ['고압가스 안전관리법'] },
  { re: /소방|화재|자체소방대/, laws: ['소방시설 설치 및 관리에 관한 법률', '화재의 예방 및 안전관리에 관한 법률'] },
  { re: /토양/, laws: ['토양환경보전법'] },
  { re: /악취/, laws: ['악취방지법'] },
  { re: /통합허가|통합환경/, laws: ['환경오염시설의 통합관리에 관한 법률'] },
  { re: /연구실/, laws: ['연구실 안전환경 조성에 관한 법률'] },
  { re: /건설기술|안전관리계획|건설공사/, laws: ['건설기술 진흥법'] },
  { re: /온실가스|배출권|탄소중립|CBAM|넷제로/i, laws: ['온실가스 배출권의 할당 및 거래에 관한 법률', '기후위기 대응을 위한 탄소중립ㆍ녹색성장 기본법'] },
  { re: /석면/, laws: ['석면안전관리법'] },
  { re: /화학물질|MSDS|화관법/, laws: ['화학물질관리법'] }
];

/* 검색어 동의어 확장 (국내) */
const KO_SYN_GROUPS = [
  ['지게차', 'forklift', '포크리프트', '차량계 하역운반기계', '구내운반차'],
  ['안전검사', '검사주기', '정기검사', '검사', '합격표시'],
  ['안전인증', '자율안전확인', '자율검사프로그램', '인증'],
  ['기계방호장치', '기계방호', '방호장치', '방호조치', '덮개', '울', '안전매트'],
  ['조도', '조명', '럭스', '채광'],
  ['크레인', '호이스트', '양중기', '달기구', '줄걸이'],
  ['고소작업대', '비계', '추락', '추락방지', '안전난간', '개구부'],
  ['보호구', '개인보호구', '안전모', '안전화', '방진마스크', '보안경'],
  ['작업환경측정', '특수건강진단', '건강진단', '배치전건강진단'],
  ['소음', '청력보호'],
  ['석면', 'asbestos'],
  ['계단', '계단참'],
  ['정전기', '정전기화'],
  ['분진', '먼지'],
  ['아황산가스', '이산화황'],
  ['밀폐공간', '산소결핍'],
  ['화기작업', '용접', '용단'],
  ['위험물', '인화성', '인화점'],
  ['방폭', '폭발위험장소'],
  ['위험성평가', '유해위험요인'],
  ['보일러', '검사대상기기', '특정열사용기자재', '압력용기'],
  ['전기안전', '전기설비', '자가용전기설비', '감전'],
  ['가스', '가스시설', '도시가스', '액화석유가스'],
  ['소방', '소방시설', '화재'],
  ['토양오염', '토양'],
  ['악취', '악취배출시설'],
  ['온실가스', '배출권', '탄소중립', '온실가스배출']
];

/* 한글 검색어 → eCFR 영문 검색어 */
const KO_EN = [
  [/지게차|포크리프트/g, 'powered industrial truck'],
  [/안전검사|검사주기|정기검사/g, 'periodic inspection'],
  [/안전인증|자율안전확인/g, 'certification'],
  [/기계\s*방호|방호장치|방호조치|덮개/g, 'machine guarding'],
  [/조도|조명|럭스|채광/g, 'illumination'],
  [/크레인|호이스트|양중기/g, 'overhead and gantry cranes'],
  [/고소작업대/g, 'aerial lift'],
  [/비계/g, 'scaffold'],
  [/추락/g, 'fall protection'],
  [/보호구|개인보호구|안전모|안전화|방진마스크/g, 'personal protective equipment'],
  [/작업환경측정/g, 'workplace exposure monitoring'],
  [/특수건강진단|건강진단/g, 'medical surveillance'],
  [/소음|청력/g, 'occupational noise exposure'],
  [/석면/g, 'asbestos'],
  [/계단|계단참/g, 'stairways'],
  [/정전기/g, 'static electricity'],
  [/분진|먼지/g, 'dust'],
  [/아황산가스|이산화황/g, 'sulfur dioxide'],
  [/일산화탄소/g, 'carbon monoxide'],
  [/황화수소/g, 'hydrogen sulfide'],
  [/밀폐공간|산소결핍/g, 'permit-required confined space'],
  [/화기작업|용접|용단/g, 'hot work welding'],
  [/위험물|인화성|인화점/g, 'flammable liquids'],
  [/방폭|폭발위험장소/g, 'explosion proof'],
  [/위험성평가/g, 'risk assessment'],
  [/화학물질|MSDS|물질안전보건자료/g, 'hazard communication safety data sheet'],
  [/전기|감전/g, 'electrical safety'],
  [/환기|국소배기/g, 'ventilation'],
  [/압력용기|안전밸브/g, 'pressure vessel relief valve'],
  [/보일러/g, 'boiler'],
  [/전기안전|전기설비|누전/g, 'electrical safety'],
  [/도시가스|가스배관|가스누출/g, 'gas pipeline distribution'],
  [/액화석유가스|LPG/gi, 'liquefied petroleum gas'],
  [/소방|소화설비|화재예방/g, 'fire protection'],
  [/토양오염|토양/g, 'soil contamination'],
  [/악취/g, 'odor'],
  [/연구실/g, 'laboratory safety'],
  [/위험물\s*운송|유해화학물질\s*운송/g, 'hazardous materials transportation'],
  [/온실가스|탄소배출/g, 'greenhouse gas reporting'],
  [/배출권|배출권거래|탄소시장/g, 'emissions trading'],
  [/탄소중립|넷제로|감축목표/g, 'carbon neutrality emissions reduction'],
  [/CBAM|탄소국경조정/gi, 'carbon border adjustment mechanism'],
  [/사다리/g, 'ladder'],
  [/난간/g, 'guardrail'],
  [/굴착|토공/g, 'excavation'],
  [/해체|철거/g, 'demolition']
];

/* 자주 찾는 주제의 대표 OSHA 조항 — eCFR 검색 상위에 없어도 직접 확인 */
const KNOWN_SECTIONS = [
  [/석면|asbestos/i, '1910.1001'],
  [/결정질\s*실리카|silica/i, '1910.1053'],
  [/납\b|lead\b/i, '1910.1025'],
  [/소음|noise|hearing/i, '1910.95'],
  [/벤젠|benzene/i, '1910.1028'],
  [/포름알데히드|formaldehyde/i, '1910.1048'],
  [/일산화탄소|carbon monoxide/i, '1910.1000'],
  [/황화수소|hydrogen sulfide/i, '1910.1000'],
  [/밀폐공간|confined space/i, '1910.146'],
  [/기계\s*방호|machine guarding/i, '1910.212'],
  [/지게차|forklift|powered industrial/i, '1910.178'],
  [/크레인|crane/i, '1910.179'],
  [/조도|조명|illumination|lighting/i, '1926.56'],
  [/계단|stair/i, '1910.25'],
  [/추락|fall protection/i, '1910.28'],
  [/화기작업|hot work|welding/i, '1910.252'],
  [/위험물|인화성|flammable liquids/i, '1910.106'],
  [/보호구|personal protective|ppe/i, '1910.132'],
  [/전기안전|electrical safety/i, '1910.303']
];

const cache = new Map();
const lawTextCache = new Map();
const lawMetaCache = new Map();
const TTL = 5 * 60 * 1000;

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
    .replace(/<span[^>]*elipsis[^>]*>[\s\S]*?<\/span>/g, ' … ')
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

function expandTerms(q) {
  const nq = normKO(q);
  const set = new Set();
  if (nq) set.add(nq);
  String(q).split(/\s+/).forEach((t) => { const n = normKO(t); if (n) set.add(n); });
  KO_SYN_GROUPS.forEach((g) => {
    const gn = g.map(normKO);
    if (gn.some((m) => m && (nq.includes(m) || (nq.length >= 2 && m.includes(nq))) )) {
      gn.forEach((m) => { if (m) set.add(m); });
    }
  });
  return [...set].filter((t) => t.length >= 1);
}

/* ------------------------------- 국내 ------------------------------- */

function coreRank(name) {
  const n = String(name || '').replace(/\s+/g, '');
  for (let i = 0; i < CORE_LAWS.length; i++) {
    if (n === CORE_LAWS[i].replace(/\s+/g, '')) return 1000 - i * 5;
  }
  for (let i = 0; i < CORE_LAWS.length; i++) {
    if (n.includes(CORE_LAWS[i].replace(/\s+/g, ''))) return 400 - i * 3;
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
    rank: 3000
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
  const nq = normKO(q);
  return items.map((x) => {
    const name = x['법령명한글'] || x['법령명'] || '';
    const nn = normKO(name);
    let bonus = 0;
    if (nq && nn.includes(nq)) bonus = 800;
    else if (nq.length >= 2 && nq.includes(nn) && nn.length >= 3) bonus = 300;
    return {
      name,
      mst: String(x['법령일련번호'] || ''),
      id: String(x['법령ID'] || ''),
      kind: x['법령구분명'] || '',
      ministry: x['소관부처명'] || '',
      eff: String(x['시행일자'] || ''),
      rank: coreRank(name) + bonus
    };
  }).filter((x) => x.name && x.mst);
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
    if (!noLabel) continue;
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
  let pos = -1;
  for (const tok of tokens) {
    const p = lower.indexOf(tok.toLowerCase());
    if (p >= 0 && (pos < 0 || p < pos)) pos = p;
  }
  const w = width || 240;
  if (pos < 0) return t.length > w ? t.slice(0, w) + '…' : t;
  const start = Math.max(0, pos - Math.floor(w * 0.3));
  const end = Math.min(t.length, start + w);
  return (start > 0 ? '…' : '') + t.slice(start, end).trim() + (end < t.length ? '…' : '');
}

async function searchKorean(q, notes) {
  const terms = expandTerms(q);
  const strong = terms.filter((t) => t.length >= 2);
  const laws = await searchLawList(q);
  if (!laws.length) {
    notes.push('국가법령정보센터 본문검색 결과가 없습니다.');
    return [];
  }
  laws.sort((a, b) => (b.rank - a.rank) || (a.name.length - b.name.length));

  const picks = [];
  const seenMst = new Set();
  const domainNames = [];
  DOMAIN_LAWS.forEach((d) => {
    if (d.re.test(q)) d.laws.forEach((n) => { if (!domainNames.includes(n)) domainNames.push(n); });
  });
  const resolved = await Promise.all(domainNames.concat(ALWAYS_LAWS).map((n) => resolveLawByName(n).catch(() => null)));
  resolved.forEach((base) => {
    if (base && base.mst && !seenMst.has(base.mst)) { picks.push(base); seenMst.add(base.mst); }
  });
  laws.forEach((l) => {
    if (picks.length >= 3) return;
    if (seenMst.has(l.mst)) return;
    seenMst.add(l.mst);
    picks.push(l);
  });

  const results = await Promise.allSettled(picks.slice(0, 3).map(async (law) => {
    const xml = await fetchLawXml(law);
    const arts = parseArticles(xml);
    const scored = [];
    for (const a of arts) {
      const hay = normKO(a.text + ' ' + a.title + ' ' + a.no);
      let hits = 0;
      let score = 0;
      for (const t of strong) {
        if (!hay.includes(t)) continue;
        hits++;
        const inTitle = normKO(a.title).includes(t) ? 6 : 0;
        score += (t.length >= 4 ? 4 : t.length >= 3 ? 3 : 2) + inTitle;
      }
      if (!hits) continue;
      const nq0 = normKO(q);
      if (nq0.length >= 2) {
        const occ = hay.split(nq0).length - 1;
        score += Math.min(occ, 6) * 1.5;
      }
      score += law.rank / 400;
      scored.push({ a, score });
    }
    scored.sort((x, y) => y.score - x.score);
    return scored.slice(0, 6).map(({ a, score }) => ({
      law: law.name,
      lawId: law.id,
      kind: law.kind,
      ministry: law.ministry,
      eff: law.eff,
      no: a.no,
      title: a.title || a.no,
      excerpt: makeExcerpt(a.text, strong.concat([q]), 260),
      url: lawUrl(law.name),
      score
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
  out.sort((a, b) => b.score - a.score);
  if (!out.length) notes.push('본문검색으로 법령은 찾았지만 검색어가 포함된 조문을 추출하지 못했습니다.');
  return out.slice(0, 14).map(({ score, ...rest }) => rest);
}

/* ------------------------------- 해외 ------------------------------- */

function toEnglish(q) {
  let s = String(q);
  KO_EN.forEach(([re, en]) => {
    if (re.test(s)) s = s.replace(re, ' ' + en + ' ');
    re.lastIndex = 0;
  });
  s = s.replace(/[^\x00-\x7F]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}

async function fetchSectionRecord(sec) {
  const part = String(sec).split('.')[0];
  const url = `https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-29?part=${part}&section=${sec}`;
  const raw = await fetchText(url, 7000);
  const text = cleanText(raw);
  const m = text.match(new RegExp('§+\\s*' + sec.replace('.', '\\.') + '\\s*([A-Z][^.]{0,90})'));
  const heading = m ? m[1].trim() : '';
  const start = heading ? text.indexOf(heading) + heading.length : 0;
  const excerpt = text.slice(start, start + 300).trim();
  return {
    agency: 'OSHA', titleNo: '29', part,
    ref: '§ ' + sec,
    heading: heading.replace(/\.$/, ''),
    excerpt,
    url: `https://www.ecfr.gov/current/title-29/section-${sec}`
  };
}

async function searchEcFR(q, notes) {
  const en = toEnglish(q);
  if (!en) {
    notes.push('한글 검색어를 eCFR 영문 검색어로 변환하지 못해 해외 조회를 건너뛰었습니다.');
    return [];
  }
  const url = `https://www.ecfr.gov/api/search/v1/results?query=${encodeURIComponent(en)}&per_page=50`;
  const raw = await fetchText(url, 8000);
  let j;
  try { j = JSON.parse(raw); } catch (e) { throw new Error('eCFR 응답 파싱 실패'); }
  const rows = asArray(j.results || []);
  const wantDOT = /운송|수송|위험물|DOT|49\s*CFR|transport|hazardous/i.test(q);
  const words = en.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
  const out = [];
  const seen = new Set();
  for (const r of rows) {
    const h = r.hierarchy || {};
    const title = String(h.title || '');
    if (title === '49' && !wantDOT) continue;
    if (title !== '29' && title !== '40' && title !== '49') continue;
    const section = h.section || '';
    const part = h.part || '';
    const heading = cleanText((r.headings && r.headings.section) || '');
    const key = title + '|' + section + '|' + part;
    if (seen.has(key)) continue;
    const ref = section ? '§ ' + section : (part ? 'Part ' + part : '');
    if (!ref) continue;
    const excerpt = cleanText(r.full_text_excerpt || '').replace(/\s*…\s*/g, ' … ').slice(0, 320);
    const hLower = heading.toLowerCase();
    const exLower = excerpt.toLowerCase();
    let score = 0, hScore = 0;
    words.forEach((w) => {
      if (hLower.includes(w)) { score += 6; hScore += 6; }
      if (exLower.includes(w)) score += 1;
    });
    if (title !== '29' && hScore === 0) continue;
    const phrase = en.toLowerCase();
    if (hLower.includes(phrase) || exLower.includes(phrase)) score += 6;
    if (title === '29') score += 2;
    if (section.startsWith('1910.')) score += 2;
    else if (section.startsWith('1926.')) score += 1;
    if (score < 6) continue;
    seen.add(key);
    out.push({
      agency: title === '40' ? 'EPA' : title === '49' ? 'DOT(PhMSA)' : 'OSHA',
      titleNo: title,
      part,
      ref,
      heading: heading.replace(/\.$/, ''),
      excerpt,
      url: section
        ? `https://www.ecfr.gov/current/title-${title}/section-${section}`
        : `https://www.ecfr.gov/current/title-${title}/part-${part}`,
      score
    });
  }
  out.sort((a, b) => b.score - a.score);

  /* 대표 조항 직접 조회 후 맨 앞에 배치 */
  const known = KNOWN_SECTIONS.find(([re]) => re.test(q));
  if (known) {
    try {
      const rec = await fetchSectionRecord(known[1]);
      if (rec && rec.excerpt && !out.some((x) => x.ref === rec.ref && x.url === rec.url)) {
        out.unshift(Object.assign({ score: 999 }, rec));
      }
    } catch (e) { /* 대표 조항 조회 실패는 무시 */ }
  }

  if (!out.length) notes.push(`eCFR에서 "${en}" 검색 결과(29·40 CFR)가 없습니다.`);
  const general = out.filter((x) => x.titleNo === '40' || x.part === '1910' || x.part === '1926');
  const general29 = general.filter((x) => x.titleNo === '29');
  const picked = general29.length >= 3 ? general : out;
  picked.sort((a, b) => b.score - a.score);
  return picked.slice(0, 7).map(({ score, ...rest }) => rest);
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
    wantKR ? withTimeout(searchKorean(query, notes), 18000, 'law.go.kr').catch((e) => { errors.push('국내: ' + e.message); return []; }) : Promise.resolve([]),
    wantIntl ? withTimeout(searchEcFR(query, notes), 12000, 'eCFR').catch((e) => { errors.push('해외: ' + e.message); return []; }) : Promise.resolve([])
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
      intl: 'eCFR 공개 검색 API (ecfr.gov) — OSHA 29 CFR / EPA 40 CFR / DOT 49 CFR'
    },
    elapsedMs: nowMs() - started
  };

  if (kr.length || intl.length) cache.set(key, { t: nowMs(), data });
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
  res.status(200).json(data);
};

module.exports.config = { maxDuration: 30 };
