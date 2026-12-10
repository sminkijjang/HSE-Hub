/**
 * KOSHA GUIDE(기술지원규정) 검색 코어 — /api/law-search, /api/kosha-guide 공용
 *
 * 1) 정적 인덱스: data/koshaGuides.json
 *    - 산업안전포털(portal.kosha.or.kr) 기술지원규정 조회 API에서 2026-12-09 수집
 *    - 현행 1,039건 + 폐지 683건 (코드 · 규정명 · 분야 · 공표일자 · 소개)
 * 2) 실시간 보완: 스마트검색(smartsearch.kosha.or.kr) KOSHA GUIDE(category=7)
 *    - 지침 본문 발췌를 가져와 인덱스 항목에 붙이고, 인덱스에 없는 지침은 실시간으로만 표시
 */
'use strict';

const PORTAL_URL = 'https://portal.kosha.or.kr/archive/resources/tech-support/search/all';
const SMART_URL = 'http://smartsearch.kosha.or.kr/wz/api/kosha/srch/smartSearch';
const UA = 'Mozilla/5.0 (compatible; HSE-Hub/2.0; +https://hse-hub-mu.vercel.app)';

let INDEX = null;

function loadIndex() {
  if (INDEX) return INDEX;
  try {
    // require로 두면 Vercel 빌드 시 데이터 파일이 함수 번들에 포함된다.
    const raw = require('../data/koshaGuides.json');
    INDEX = raw && Array.isArray(raw.guides) ? raw : { guides: [] };
  } catch (e) {
    try {
      const fs = require('fs');
      const path = require('path');
      const p = path.join(process.cwd(), 'data', 'koshaGuides.json');
      INDEX = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (e2) {
      INDEX = { guides: [], meta: { error: String(e2.message || e2) } };
    }
  }
  return INDEX;
}

function norm(s) {
  return String(s == null ? '' : s).toLowerCase()
    .replace(/[\s\u00b7\u318d\u30fb,\-_/()[\]{}'"“”‘’ㆍ·]/g, '');
}

/* 한국어 복합명사 띄어쓰기 무시 — norm()이 공백을 지우므로 비교는 이미 공백 무관이다.
   토큰 단위에서도 같게 만들기 위해 붙여 쓴 말의 머리말을 함께 찾는다(단기간작업 → 단기간). */
const KO_TAILS = ['물질안전보건자료', '작업환경측정', '특수건강진단', '유해화학물질', '안전보건관리', '안전작업허가', '작업허가서', '위험성평가', '관리체계',
  '유해물질', '화학물질', '건강진단', '작업환경', '작업허가', '보건자료', '안전보건', '보호구', '배출량', '작업계획', '점검표',
  '작업', '관리', '검사', '점검', '설비', '기준', '물질', '허가', '신고', '교육', '측정', '진단', '장치', '시설', '공간', '조치', '조명', '조도',
  '공사', '운반', '하역', '해체', '철거', '굴착', '비계', '전기', '가스', '소방', '화재', '폭발', '누출', '중독', '질식', '감전', '추락', '끼임',
  '설치', '운영', '사용', '제조', '저장', '보관', '처리', '평가', '계획', '기록', '표지', '경고', '방호', '환기', '배기', '소음',
  '분진', '석면', '압력', '안전', '보건', '대상', '약품', '용기', '배관', '밸브', '화학', '독성', '노출', '건강', '재해', '사고', '대응', '대피',
  '비상', '훈련', '기계', '공구', '현장', '공정', '배출', '폐기'];

/* 가장 긴 꼬리말 하나로만 나누고, 꼬리말이 3자 이상일 때만 꼬리말도 토큰으로 쓴다.
   ('허가대상유해물질' → 허가대상 + 유해물질 / '단기간작업' → 단기간 + 작업)' */
function koCompoundHeads(t) {
  const s = String(t || '');
  if (!/^[가-힣]{5,}$/.test(s)) return [];
  let best = '';
  for (const tail of KO_TAILS) {
    if (!s.endsWith(tail)) continue;
    if (s.length - tail.length < 2) continue;
    if (tail.length > best.length) best = tail;
  }
  if (!best) return [];
  const head = s.slice(0, s.length - best.length);
  return head.length >= 2 ? [head].concat(best.length >= 3 ? [best] : []) : [];
}

/* 실시간 검색어 — 입력한 띄어쓰기를 공백 하나로 정리한다(가운데 공백만 다르면 같은 질의) */
function koLiveQuery(q) {
  return String(q || '').replace(/\s+/g, ' ').trim();
}

/* 실시간 검색에 함께 보낼 띄어쓰기 변형 — 입력한 띄어쓰기가 달라도 같은 질의를 보낸다 */
function koVariants(q) {
  const live = koLiveQuery(q);
  if (!live) return [];
  const out = [live];
  const glued = norm(live);
  const heads = koCompoundHeads(glued);
  if (heads.length) out.push(heads[0] + ' ' + glued.slice(heads[0].length));
  return [...new Set(out)].slice(0, 2);
}

/* 검색어 확장(국내 법령 검색과 같은 계열의 현장 용어) */
const SYN_GROUPS = [
  ['지게차', 'forklift', '포크 리프트', '포크리프트', '차량계 하역운반기계', '구내운반차'],
  ['안전검사', '검사주기', '정기검사', '검사', '합격표시'],
  ['안전인증', '자율안전확인', '자율검사프로그램', '인증'],
  ['기계방호장치', '기계방호', '방호장치', '방호조치', '덮개', '울', '안전매트', '끼임'],
  ['조도', '조명', '럭스', 'lux', '채광', '밝기'],
  ['크레인', '호이스트', '양중기', '달기구', '줄걸이'],
  ['고소작업대', '비계', '추락', '추락방지', '안전난간', '개구부'],
  ['보호구', '개인보호구', '안전모', '안전화', '방진마스크', '방독마스크', '호흡보호구', '보안경', '귀마개'],
  ['작업환경측정', '특수건강진단', '건강진단', '배치전건강진단'],
  /* 건강진단 — 지침명은 '특수건강진단'으로 적고 현장은 '특수검진·배치전검진'이라 부른다 */
  ['특수검진', '특검', '특수건강진단', '배치전검진', '배치전건강진단', '수시검진', '수시건강진단', '임시검진', '임시건강진단'],
  ['일반검진', '일반건강진단', '건강검진'],
  ['건강상담', '사후관리', '근로자건강센터', '산업보건의'],
  ['작업측정', '작업환경측정'],
  ['근골', '근골격계', '근골격계질환'],
  ['직무스트레스', '스트레스'],
  ['소음', '청력보호', '청력보존'],
  ['석면', 'asbestos'],
  ['계단', '계단참', '통로', '경사로'],
  ['정전기', '정전기화'],
  ['분진', '먼지'],
  ['밀폐공간', '밀폐', '산소결핍', '산소결핍증'],
  ['화기작업', '용접', '용단', '불티'],
  ['안전작업허가서', '안전작업허가', '작업허가서', '작업허가', 'PTW', 'permit to work', '화기허가'],
  ['위험물', '인화성', '인화점'],
  ['방폭', '폭발위험장소'],
  ['위험성평가', '유해위험요인', '리스크평가'],
  ['압력용기', 'psv', '안전밸브', '파열판', '압력방출'],
  ['보일러', '검사대상기기', '열사용기자재'],
  ['전기안전', '전기설비', '감전', '누전'],
  ['화학물질', 'msds', '물질안전보건자료', '화관법'],
  ['중대재해', '안전보건관리체계', '경영책임자'],
  ['국소배기', '국소배기장치', '환기', '환기장치'],
  ['도급업체', '도급', '도급인', '수급인', '관계수급인', '협력업체', '협력사', '하도급', '하청', '외주', '수급사업'],
  ['LOTO', '잠금', '표지', '에너지차단'],
  /* 실무 약칭 — 지침명은 '관리대상 유해물질'·'특별관리물질'로 적는다 */
  ['관리대상물질', '관리대상 유해물질', '관리대상유해물질', '특별관리물질'],
  ['허가대상물질', '허가대상 유해물질', '허가대상유해물질'],
  ['유독물질', '인체등유해성물질', '유해화학물질'],
  ['특검', '특수건강진단'],
  /* 실무에서는 '단기간 작업'이라 부르지만 법령 용어는 '단시간작업'이다 */
  ['단기간 작업', '단기간작업', '단시간 작업', '단시간작업', '단기간', '단시간']
];
const SYN = SYN_GROUPS.map((g) => g.map(norm));

/* 화공안전 전문용어 사전 — BLEVE·UVCE처럼 지침명에 약어가 없는 용어를 현행 지침 코드로 잇는다.
   코드는 data/processSafetyTerms.json에 적힌 현행 항목만 쓴다. */
const PST = require('../data/processSafetyTerms.json');
const PST_ALIASES = [];
((PST && PST.terms) || []).forEach((t) => {
  (t.aliases || []).forEach((a) => {
    const k = norm(a);
    if (k && k.length >= 2) PST_ALIASES.push({ key: k, raw: String(a), t });
  });
});
PST_ALIASES.sort((a, b) => b.key.length - a.key.length);

function pstGuideCodes(q) {
  const nq = norm(q);
  const raw = String(q || '');
  for (const e of PST_ALIASES) {
    let hit = false;
    if (/^[a-z0-9]+$/.test(e.key)) {
      hit = new RegExp('(?<![a-z0-9])' + Array.from(e.key).map(escRe).join('\\s*') + '(?![a-z0-9])', 'i').test(raw);
    } else {
      hit = nq.indexOf(e.key) > -1;
    }
    if (hit) return (e.t.kosha || []).slice(0, 6);
  }
  return [];
}
const WEAK = new Set(['검사', '안전', '관리', '기준', '작업', '설비', '시설', '위반', '조치', '사용', '안전보건', '기술', '공간',
  /* 일반 복합어 — 지침명에 흔히 붙어 엉뚱한 지침을 끌어온다 */
  '안전관리', '안전보건관리', '안전대책', '관리계획', '안전관리계획', '보건관리',
  /* '근로자 건강 상담'의 일반어 — 지침명 '…근로자의 건강관리' 전반에 걸려 주제가 흐려진다 */
  '근로자', '건강', '상담']);

/* 검색 개념 → 현행 KOSHA GUIDE 코드.
   지침명에 검색어가 들어 있지 않아도(규정명이 '특별관리물질…'·'작업환경측정…'인 경우) 같은 주제의
   지침을 보여준다. 코드는 data/koshaGuides.json의 현행 항목만 적는다. */
const CONCEPT_GUIDES = [
  {
    /* 관리대상물질 = 산안규칙 제420조의 '관리대상 유해물질' → 작업환경 측정·특검·환기·MSDS 지침이 짝을 이룬다 */
    re: /관리대상\s*(?:유해)?\s*물질/,
    codes: ['H-147-2021', 'H-102-2014', 'A-180-2020', 'H-45-2022', 'E-G-21-2026', 'W-15-2020']
  },
  {
    /* 허가대상물질 — 산안법 제118조 허가 대상 물질의 취급·노출관리 */
    re: /허가대상\s*(?:유해)?\s*물질/,
    codes: ['H-147-2021', 'H-102-2014', 'A-180-2020', 'H-45-2022']
  },
  {
    re: /특별관리\s*물질/,
    codes: ['H-147-2021', 'E-G-17-2026', 'H-45-2022']
  },
  {
    /* 유독물질 → 화관법 '인체등유해성물질' */
    re: /유독물질|인체등유해성물질/,
    codes: ['H-102-2014', 'W-15-2020', 'H-147-2021']
  },
  {
    /* 특검·특수검진 → 특수건강진단 지침(사전조사·신경행동검사·야간작업 사후관리) */
    re: /특검|특수\s*검진|특수\s*건강\s*진단|배치전\s*검진|수시\s*검진|임시\s*검진/,
    codes: ['H-45-2022', 'H-223-2023', 'H-217-2022', 'H-218-2022']
  },
  {
    /* 일반검진 → 일반건강진단 결과에 따른 사후관리 지침 */
    re: /일반\s*검진|일반\s*건강\s*진단|건강\s*검진/,
    codes: ['H-4-2021', 'G-37-2012']
  },
  {
    /* 건강상담·사후관리 → 건강진단 결과 사후관리·뇌심혈관 발병위험 평가·직무스트레스 지침 */
    re: /건강\s*상담|사후관리|근로자\s*건강\s*센터|산업보건의|직무\s*스트레스|뇌심혈관|근골격계/,
    codes: ['H-217-2022', 'H-218-2022', 'H-4-2021', 'H-200-2018', 'E-G-2-2025', 'E-G-1-2025']
  }
];

function expand(q) {
  const nq = norm(q);
  const out = new Set();
  if (nq) out.add(nq);
  String(q).split(/[\s,·/]+/).forEach((t) => {
    const n = norm(t);
    if (!n) return;
    out.add(n);
    /* '안전작업허가서' → '안전작업허가'처럼 서술형 꼬리를 뗀 변형도 함께 찾는다 */
    if (/허가서$/.test(n) && n.length >= 4) out.add(n.replace(/서$/, ''));
    /* 붙여 쓴 복합명사의 머리말(단기간작업 → 단기간)도 띄어 쓴 검색어와 같게 본다 */
    koCompoundHeads(n).forEach((h) => { const hn = norm(h); if (hn) out.add(hn); });
  });
  if (nq) koCompoundHeads(nq).forEach((h) => { const hn = norm(h); if (hn) out.add(hn); });
  SYN.forEach((g, i) => {
    if (g.some((m) => m && (nq.includes(m) || (nq.length >= 2 && m.includes(nq))))) {
      SYN_GROUPS[i].forEach((m) => { const n = norm(m); if (n) out.add(n); });
    }
  });
  return [...out];
}

function cleanExcerpt(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 정적 인덱스 검색 */
function escRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 2글자 토큰은 뒤 글자 경계를 본다(설계단계 ≠ 계단) */
function strictHit(rawLower, term) {
  if (!term) return false;
  try {
    return new RegExp(termPattern(term), 'i').test(rawLower);
  } catch (e) {
    return rawLower.includes(term);
  }
}

const PARTICLE = '을|를|이|가|은|는|의|에|와|과|로|도|만|께|서|부터|까지|보다|처럼|등|및|이다|에서는|으로|라고|라는';

function termPattern(term) {
  const chars = Array.from(term).map(escRe).join('\\s*');
  if (Array.from(term).length > 2) return chars;
  // 2글자 이하 토큰은 단어의 앞이나 뒤에 걸쳐야 인정한다(가설계단·조도계 ○, 설계단계 ✗)
  return '(?:^|[^가-힣a-z0-9])' + chars + '|' + chars + '(?=$|[^가-힣]|' + PARTICLE + ')';
}

function searchStatic(query, limit) {
  const { guides } = loadIndex();
  const nq = norm(query);
  const terms = expand(query);
  const strong = terms.filter((t) => t && t !== nq);
  const scored = [];

  for (const g of guides) {
    const rawName = String(g.name || '').toLowerCase();
    const rawSum = String(g.summary || '').toLowerCase();
    const nCode = norm(g.code);
    const nCat = norm(g.cat + ' ' + g.sub);
    let s = 0, nameHits = 0, sumHits = 0;

    // 규정번호 직접 검색
    if (nq && nCode) {
      if (nCode === nq) { s += 140; nameHits += 3; }
      else if (nq.length >= 4 && nCode.includes(nq)) { s += 60; nameHits += 2; }
    }

    if (nq) {
      if (strictHit(rawName, nq)) {
        s += 60 + (nq.length >= 3 ? 10 : 0);
        nameHits += 2;
        const pos = rawName.indexOf(String(nq).charAt(0));
        if (pos >= 0 && pos <= 4) s += 6;
      }
      if (strictHit(rawSum, nq)) { s += 8; sumHits++; }
    }

    for (const t of strong) {
      if (t.length < 2 || WEAK.has(t)) continue;
      const w = t.length >= 4 ? 10 : t.length >= 3 ? 6 : 4;
      if (strictHit(rawName, t)) { s += w; nameHits++; }
      else if (nCat.includes(t)) { s += 2; }
      else if (strictHit(rawSum, t)) { sumHits++; s += 1; }
    }

    // 규정명에 검색어가 걸린 지침만 노출한다(정밀도 우선, 본문 검색은 실시간 보완이 담당)
    if (!nameHits) continue;
    if (g.status !== '폐지') s += 6;
    else s -= 8;
    if (g.date) s += Math.max(0, Math.min(4, (Number(g.date.slice(0, 4)) - 2014) / 3));
    scored.push({ g, s, nameHits });
  }
  scored.sort((a, b) => b.s - a.s || b.nameHits - a.nameHits);

  /* 개념 매핑 — 규정명에 검색어가 없어도 그 주제의 현행 지침을 앞에 둔다 */
  const conceptCodes = [];
  CONCEPT_GUIDES.forEach((c) => {
    if (!c.re.test(String(query || ''))) return;
    c.codes.forEach((code) => { if (!conceptCodes.includes(code)) conceptCodes.push(code); });
  });
  /* 전문용어 사전의 현행 지침 코드(예: BLEVE → 물분무·고열로부터 용기 보호·내화구조) */
  pstGuideCodes(query).forEach((code) => { if (!conceptCodes.includes(code)) conceptCodes.push(code); });
  if (conceptCodes.length) {
    const byCode = new Map();
    guides.forEach((g) => { const k = String(g.code || '').toUpperCase(); if (k && !byCode.has(k)) byCode.set(k, g); });
    conceptCodes.forEach((code, i) => {
      const g = byCode.get(String(code).toUpperCase());
      if (!g || g.status === '폐지') return;
      const cur = scored.find((x) => x.g === g);
      const s = 130 - i;
      if (cur) { cur.s += s; cur.nameHits += 1; cur.concept = true; }
      else scored.push({ g, s, nameHits: 1, concept: true });
    });
    scored.sort((a, b) => b.s - a.s || b.nameHits - a.nameHits);
  }

  return (limit ? scored.slice(0, limit) : scored).map((x) => ({ ...x.g, score: Math.round(x.s), source: x.concept ? 'concept' : 'index' }));
}

/** 실시간(스마트검색) 보완 — 지침 본문 발췌 */
async function fetchLive(query, limit) {
  const url = `${SMART_URL}?type=detail&category=7&searchValue=${encodeURIComponent(query)}`
    + `&limit=${limit || 20}&skip=0&sort=&stopword=&booleanyn=1&btnId=srchGuideBtn&exinternal_code=1`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 5000);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'http://smartsearch.kosha.or.kr/' }, signal: ctl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    const rows = (j && j.data && j.data.result) || [];
    const out = [];
    for (const r of rows) {
      const title = String(r.title || '');
      const m = title.match(/^(.*?)\s*-\s*(.+)$/);
      const name = (m ? m[1] : title).trim();
      const section = (m ? m[2] : '').trim();
      if (!name) continue;
      out.push({
        name,
        section,
        excerpt: cleanExcerpt(r.highlight_content || r.content || '').slice(0, 320),
        docId: r.doc_id || '',
        source: 'live'
      });
    }
    return out;
  } catch (e) {
    return { error: String((e && e.message) || e) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * KOSHA GUIDE 통합 검색 — 정적 인덱스 + 실시간 본문
 * @returns {{query, guides:Array, live:{ok:boolean,error?:string,count:number}, meta}}
 */
async function searchKosha(query, opts) {
  const options = opts || {};
  const limit = options.limit || 6;
  const meta = loadIndex().meta || {};
  const idx = searchStatic(query, 12);
  /* 실시간 검색도 띄어쓰기와 무관하게 — '밀폐 공간'과 '밀폐공간'이 같은 결과를 내도록
     입력한 띄어쓰기는 공백 하나로 정리하고, 붙여 쓴 질의만 띄어 쓴 형태를 함께 보낸다. */
  const liveQueries = koVariants(query);
  const liveParts = await Promise.all(liveQueries.slice(0, 1).map((q) => fetchLive(q, 20)));
  const liveRows = [];
  let liveError = '';
  liveParts.forEach((part) => {
    if (Array.isArray(part)) liveRows.push(...part);
    else if (part && part.error && !liveError) liveError = part.error;
  });
  const seenLive = new Set();
  const live = liveRows.filter((row) => {
    const k = norm(row.name) + '|' + norm(row.section);
    if (seenLive.has(k)) return false;
    seenLive.add(k);
    return true;
  });
  const liveResult = (live.length || !liveError) ? live : { error: liveError };

  const guides = [];
  const used = new Set();
  let livesOnly = 0;
  const baseName = (v) => norm(v)
    .replace(/기술지원규정/g, '')
    .replace(/기술지침/g, '')
    .replace(/안전기술지침/g, '')
    .replace(/안전보건작업|안전작업/g, '')
    .replace(/에관한|등에관한|관한/g, '')
    .replace(/지침|규정/g, '')
    .replace(/[의및등]/g, '');
  const add = (g) => {
    const k = norm(g.code || '') + '|' + norm(g.name);
    if (used.has(k)) return;
    used.add(k);
    guides.push(g);
  };

  idx.forEach((g) => {
    if (guides.length >= limit) return;
    /* 폐지 지침은 현행 '권고' 목록에 섞지 않는다(abolished로 따로 돌려준다) */
    if (g.status === '폐지') return;
    add({ ...g });
  });

  if (Array.isArray(liveResult)) {
    // 실시간 결과를 지침 단위로 묶어 인덱스 항목에 본문 발췌를 붙인다
    for (const row of liveResult) {
      const target = guides.find((g) => {
        const a = baseName(g.name), b = baseName(row.name);
        return a === b || (a.length >= 7 && b.length >= 7 && (a.includes(b) || b.includes(a)));
      });
      if (target) {
        const ex = row.excerpt || '';
        const good = ex.length >= 50 && !/^연관검색어/.test(ex) && !/^목\s*적/.test(ex);
        if (good && ex.length > (target.excerpt || '').length) target.excerpt = ex;
        if (!target.section && row.section && row.section.length < 40) target.section = row.section;
        continue;
      }
      if (guides.length >= limit) continue;
      if (livesOnly >= 2) continue;
      // 본문 어딘가에 스친 지침은 제외하고, 지침명에 검색어가 있는 경우만 별도 항목으로 넣는다
      const nRowName = norm(row.name);
      const nQuery = norm(query);
      const titleHit = (nQuery && (nRowName.includes(nQuery) || nQuery.includes(nRowName)))
        || expand(query).some((t) => t.length >= 3 && nRowName.includes(t));
      if (!titleHit) continue;
      const inIdx = idx.find((g) => baseName(g.name) === baseName(row.name) || norm(g.name) === norm(row.name));
      if (inIdx) continue;
      livesOnly++;
      add({
        code: '',
        name: row.name,
        cat: 'KOSHA GUIDE',
        sub: '',
        status: '현행',
        date: '',
        summary: '',
        excerpt: row.excerpt,
        section: row.section,
        url: PORTAL_URL,
        source: 'live'
      });
    }
  }

  const toGuide = (g) => ({
    code: g.code || '',
    name: g.name,
    field: g.cat || '',
    sub: g.sub || '',
    status: g.status || '현행',
    date: g.date || '',
    section: g.section || '',
    excerpt: g.excerpt || '',
    summary: g.summary && !/^연관검색어/.test(g.summary) ? String(g.summary).slice(0, 220) : '',
    url: g.url || PORTAL_URL,
    source: g.source || 'index'
  });

  return {
    query,
    guides: guides.map(toGuide),
    /* 폐지된 지침은 현행 권고 건수와 섞지 않고 참고용으로만 따로 전달한다 */
    abolished: idx.filter((g) => g.status === '폐지').slice(0, 3).map(toGuide),
    live: Array.isArray(liveResult)
      ? { ok: true, count: liveResult.length }
      : { ok: false, error: liveResult && liveResult.error, count: 0 },
    meta: {
      source: '한국산업안전보건공단 산업안전포털 · 스마트검색(KOSHA GUIDE)',
      sourceUrl: PORTAL_URL,
      indexCurrent: meta.currentCount || 0,
      indexAbolished: meta.abolishedCount || 0,
      collectedAt: meta.collectedAt || '',
      notice: 'KOSHA GUIDE(기술지원규정)는 법적 강제 의무가 아닌 안전보건공단의 기술지침(권고 기준)입니다.'
    }
  };
}

module.exports = { searchKosha, loadIndex, PORTAL_URL, SMART_URL };
