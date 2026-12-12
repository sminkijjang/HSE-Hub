/**
 * HSE Hub — 실시간 법규·뉴스·사고 조회 API
 * GET /api/live-news            → 15분 Vercel CDN 캐시(s-maxage=900) + stale-while-revalidate=300
 * GET /api/live-news?refresh=1  → 캐시 무시하고 즉시 재조회(no-store)
 *
 * 동작
 *  - 공개 RSS(Google News 검색 RSS · 연합뉴스 · 뉴시스)를 Promise.allSettled로 병렬 조회
 *  - 피드별 4초 타임아웃, 하나가 실패해도 나머지로 응답(200 OK)
 *  - data/hseData.json(아카이브)과 제목·URL이 겹치는 항목은 제외하고 최신순으로 반환
 *  - 가짜·하드코딩 기사는 만들지 않는다. 실패 시 해당 피드는 빈 결과.
 *
 * 응답
 *  { ok, fetchedAt, windowDays, briefings: [...], accidents: [...], sources: [...] }
 *  · briefings : 법규·뉴스 브리핑 탭 항목 (data/hseData.json briefings 스키마 호환 + isLive:true)
 *  · accidents : 최근 사고 탭 항목 (recentAccidents 스키마 호환 + isLive:true)
 */
'use strict';

const HSE = require('../data/hseData.json');
const RL = require('./_ratelimit');

const UA = 'Mozilla/5.0 (compatible; HSE-Hub/2.0; +https://hse-hub-mu.vercel.app)';
const FEED_TIMEOUT_MS = 4000;
const MAX_BRIEFINGS = 40;
const MAX_PER_FEED = 12;
const MAX_ACCIDENTS = 24;
const WINDOW_DAYS = 14;

/* ---------- 피드 정의 (2026-12-10 실제 접근 확인) ---------- */
function gnews(q, lang) {
  const ko = lang !== 'en';
  return 'https://news.google.com/rss/search?q=' + encodeURIComponent(q) +
    (ko ? '&hl=ko&gl=KR&ceid=KR:ko' : '&hl=en-US&gl=US&ceid=US:en');
}

const FEEDS = [
  /* 사고 속보를 먼저 처리해 같은 기사가 브리핑·사고 양쪽에 중복되지 않게 한다 */
  {
    id: 'kr-accident-news', kind: 'accidents', lang: 'ko',
    label: 'Google 뉴스 · 산업재해·화재·폭발 속보',
    url: gnews('산업재해 OR 공장 화재 OR 화학사고 OR 근로자 사망 when:7d', 'ko')
  },
  {
    id: 'yna-society', kind: 'accidents', lang: 'ko',
    label: '연합뉴스 · 사회 RSS',
    url: 'https://www.yna.co.kr/rss/society.xml'
  },
  {
    id: 'newsis-society', kind: 'accidents', lang: 'ko',
    label: '뉴시스 · 사회 RSS',
    url: 'https://www.newsis.com/RSS/society.xml'
  },
  {
    id: 'kr-safety-law', kind: 'briefings', category: 'safety', lang: 'ko',
    label: 'Google 뉴스 · 산업안전·중대재해 법규',
    url: gnews('산업안전보건법 OR 중대재해처벌법 OR 산업안전보건기준 when:14d', 'ko')
  },
  {
    id: 'kr-env-law', kind: 'briefings', category: 'env', lang: 'ko',
    label: 'Google 뉴스 · 화관법·화평법·환경규제',
    url: gnews('화학물질관리법 OR 화평법 OR 유해화학물질 when:14d', 'ko')
  },
  {
    id: 'kr-psm', kind: 'briefings', category: 'psm', lang: 'ko',
    label: 'Google 뉴스 · PSM·공정안전',
    url: gnews('공정안전관리 OR 정밀안전진단 OR 공정안전보고서 OR PSM when:30d', 'ko'),
    /* 단독 약어 'PSM'은 인도네시아 축구팀(PSM Makassar) 등 동음이의를 끌어온다.
       공정안전 맥락어가 제목에 있어야만 이 피드의 기사로 인정한다. */
    require: /공정안전|정밀안전진단|공정\s*안전\s*보고서|위험성\s*평가|석유화학|플랜트|정유|화학설비|PSM\s*(?:제도|도입|관리|대상|평가|인증)/
  },
  {
    id: 'kr-fire-hazmat', kind: 'briefings', category: 'fire', lang: 'ko',
    label: 'Google 뉴스 · 소방·위험물안전관리법',
    url: gnews('위험물안전관리법 OR 소방시설법 OR 위험물 안전관리 OR 화재예방법 when:14d', 'ko')
  },
  {
    id: 'global-osha-epa', kind: 'briefings', category: 'global', lang: 'en',
    label: 'Google 뉴스 · OSHA·EPA (영문)',
    url: gnews('OSHA OR EPA chemical safety when:14d', 'en')
  }
];

/* ---------- 키워드 게이트 (무관 기사 차단) ---------- */
const KR_BRIEFING_KEYS = ['산업안전', '산재', '중대재해', '안전보건', '화학물질', '화관법', '화평법', '유해화학',
  '환경부', '고용노동부', '공정안전', 'PSM', '위험물', '근로자', '안전관리', '법령', '시행령', '시행규칙',
  '개정', '고시', '행정예고', '규제', '감독', '점검', '안전기준', '석면', '화학사고', '화재예방',
  '소방', '위험물', '소방청', '소방시설', '방화', '화재안전'];
const EN_BRIEFING_KEYS = ['osha', 'epa', 'chemical', 'safety', 'hazard', 'refinery', 'worker', 'explosion',
  'fire', 'regulation', 'rule', 'enforcement', 'citation', 'ppe', 'toxic', 'pfas', 'risk management'];
const ACCIDENT_KEYS = ['화재', '폭발', '누출', '유출', '추락', '떨어', '끼임', '끼여', '질식', '붕괴', '감전',
  '사망', '숨져', '중상', '부상', '산재', '산업재해', '안전사고', '화학물질', '유해물질', '매몰'];
/* 사업장·산업 맥락 — 개인정보 유출·교통사고 같은 무관 기사 차단 */
const WORK_KEYS = ['사업장', '근로자', '노동자', '작업자', '작업', '공장', '현장', '공사', '건설', '제조',
  '설비', '생산', '물류', '창고', '지게차', '크레인', '탱크', '배관', '화학', '유해', '위험물', '산재',
  '산업', '공정', '용접', '철거', '조선', '항만', '광산', '발전', '정유', '석유', '근로', '사업주', '하청', '도급'];
const ACCIDENT_EXCLUDE = /개인정보|정보\s*유출|해킹|랜섬|보이스피싱|마약|음주운전|교통사고|뺑소니|국회|선거|프로야구|주가|코인/;
/* 실제 사건·사고성 표현 — 점검·훈련·정책 기사는 사고 탭에서 제외 */
const EVENT_KEYS = ['화재', '폭발', '누출', '추락', '떨어', '끼임', '끼여', '질식', '붕괴', '감전', '사망',
  '숨져', '중상', '매몰', '화학사고', '폭발사고'];
const ACCIDENT_NOISE = /점검|훈련|캠페인|교육|간담회|협약|선정|수상|표창|모의|예방|대비|분석|통계|실태|캠페인/;
/* 사고 자체가 아닌 통계·정책·재판·후속 보도 — 최근 사고 탭에서 제외 */
const NOT_AN_ACCIDENT = /통계|집계|현황|추이|전망|폭증|증가율|감소율|줄었|줄어|늘었|늘어|최다|년간|법원|판결|선고|징역|금고형|벌금|과태료|무죄|유죄|항소|비판|논란|공모|수상|선정|캠페인|세미나|토론회|개최|간담회|장관|정부대책|대책 발표|안내|당부|공시|가이드|입법|국회|개정안|시행령|고시|원인|조사 결과|합동조사|미흡|개선|칼부림|흉기|폭행|살인|사건·사고|집행유예|사례|주의|오늘\s*\(/;
/* 스포츠·연예 등 동음이의 노이즈 (예: 축구팀 PSM) */
const OFFTOPIC = /축구|야구|농구|배구|리그|구단|득점|골\s*기록|경기\s*(?:결과|중계|일정|시작|종료|하이라이트)|월드컵|올림픽|경기\s*분석|로또|연예|아이돌|드라마\s*(?:촬영|출연|시청률)|영화\s*(?:개봉|시사회|제작발표)|주식|코인/;
/* 'A vs B' 대진 표기 — 스포츠 기사의 전형적 제목 */
const VERSUS = /\bvs\.?\b|대\s*\S+\s*전\b/i;

/* ---------- 아카이브 중복 제거용 인덱스 ---------- */
function normTitle(t) {
  return String(t || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/[\s"'“”‘’\[\]()·ㆍ,.\-–—:;!?|/\\]/g, '')
    .toLowerCase()
    .trim();
}
function normUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  try {
    const x = new URL(s);
    return (x.hostname.replace(/^www\./, '') + x.pathname).toLowerCase().replace(/\/+$/, '');
  } catch (e) {
    return s.toLowerCase();
  }
}

const ARCHIVE_TITLES = new Set();
const ARCHIVE_URLS = new Set();
(HSE.briefings || []).forEach((b) => {
  if (b.title) ARCHIVE_TITLES.add(normTitle(b.title));
  const u = (b.source && b.source.url) || b.url;
  if (u) ARCHIVE_URLS.add(normUrl(u));
});
(HSE.recentAccidents || []).forEach((r) => {
  if (r.title) ARCHIVE_TITLES.add(normTitle(r.title));
  if (r.sourceUrl) ARCHIVE_URLS.add(normUrl(r.sourceUrl));
});

/* ---------- RSS 파싱 ---------- */
function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (m, d) => { try { return String.fromCharCode(+d); } catch (e) { return ' '; } })
    .replace(/&amp;/g, '&');
}
function stripHtml(s) {
  return decodeEntities(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function pick(xml, tag) {
  const m = xml.match(new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>', 'i'));
  return m ? decodeEntities(m[1]).trim() : '';
}
function parseRss(xml) {
  const out = [];
  const blocks = String(xml || '').match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];
  blocks.forEach((raw) => {
    const title = stripHtml(pick(raw, 'title'));
    let link = pick(raw, 'link');
    if (!link) {
      const alt = raw.match(/<link[^>]*href="([^"]+)"/i);
      if (alt) link = alt[1];
    }
    const pub = pick(raw, 'pubDate') || pick(raw, 'dc:date') || pick(raw, 'updated');
    const desc = stripHtml(pick(raw, 'description') || pick(raw, 'summary') || '');
    const src = stripHtml(pick(raw, 'source'));
    if (!title || !link) return;
    out.push({ title, link, pub, desc, src });
  });
  return out;
}

/* ---------- 날짜 ---------- */
function kstDate(d) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const g = (t) => (p.find((x) => x.type === t) || {}).value;
  return g('year') + '-' + g('month') + '-' + g('day');
}
function kstTime(d) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const g = (t) => (p.find((x) => x.type === t) || {}).value;
  return g('hour') + ':' + g('minute');
}

/* ---------- 정규화 ---------- */
function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
function titleKey(title, sourceLabel) {
  let t = String(title || '');
  const lbl = String(sourceLabel || '').trim();
  if (lbl && t.endsWith(' - ' + lbl)) t = t.slice(0, -(lbl.length + 3));
  t = t.replace(/\s*[-|｜]\s*[^-|｜]{1,20}$/, '').trim() || t.trim();
  return normTitle(t);
}
function cleanTitle(title, sourceLabel) {
  let t = String(title || '').trim();
  const lbl = String(sourceLabel || '').trim();
  if (lbl && t.endsWith(' - ' + lbl)) t = t.slice(0, -(lbl.length + 3)).trim();
  return t;
}
function detectCategory(title, fallback) {
  const t = title.toLowerCase();
  if (/위험물안전관리법|위험물 안전|소방시설|소방청|소방법|화재예방법|화재의 예방|방화|소방\s*안전|화재감정|소방시설법/.test(title)) return 'fire';
  if (/화학물질|화관법|화평법|유해화학|환경부|화학사고|폐수|대기|악취|토양|환경규제/.test(title)) return 'env';
  if (/공정안전|정밀안전진단|위험성평가|석유화학|플랜트|정유|화학설비/.test(title)) return 'psm';
  if (/psm\s*(?:제도|도입|관리|대상|평가|인증)/i.test(t)) return 'psm';
  if (/osha|epa|chemical safety|process safety/.test(t)) return 'global';
  return fallback;
}
function detectIndustry(title) {
  if (/건설|공사|현장|비계|크레인|굴착|철근|항타|철거|터널|교량/.test(title)) return '건설';
  if (/화학|석유|정유|가스|탱크|유해물질|배관|공장|제조|생산라인|설비|발전소/.test(title)) return '화학·에너지';
  if (/물류|창고|운반|지게차|항만|선박|조선/.test(title)) return '제조';
  return '기타';
}
/* 사고유형 표준 분류 — data/hseData.json 아카이브와 동일 체계
   화재·폭발 / 누출·화학 / 질식·중독 / 추락·붕괴 / 끼임·충돌 / 감전·기타 */
const TYPE_RULES = [
  [/폭발|파열|화재|착화|불꽃|인화|방화|발화/, '화재·폭발'],
  [/누출|유출|화학물질|유해화학|가스\s*누\s*출|질산|암모니아|염소|불산|황산/, '누출·화학'],
  [/질식|중독|산소결핍|산소\s*결핍|황화수소|일산화탄소|매몰/, '질식·중독'],
  [/추락|떨어|곤두박질|무너|붕괴|까짐/, '추락·붕괴'],
  [/끼임|끼여|협착|말림|부딪|충돌|맞|깔림|깔려|전도|뒤집|넘어/, '끼임·충돌'],
  [/감전|익사|폭염|한랭|온열/, '감전·기타']
];
function detectType(title) {
  for (const [re, label] of TYPE_RULES) if (re.test(title)) return label;
  return '감전·기타';
}
/* 세부 재해유형(떨어짐·끼임·맞음 등) — 화면에서 유형 배지 옆에 표시 */
function detectDetailType(title) {
  const map = [[/폭발|파열/, '폭발'], [/화재|착화|불꽃|발화/, '화재'], [/누출|유출/, '누출'],
    [/질식/, '질식'], [/중독/, '중독'], [/추락|떨어|곤두박질/, '떨어짐'], [/끼임|끼여|말림|협착/, '끼임'],
    [/부딪|충돌/, '부딪힘'], [/맞아|맞음/, '맞음'], [/깔림|깔려|전도|뒤집|넘어/, '깔림'],
    [/붕괴|무너/, '붕괴'], [/매몰/, '매몰'], [/감전/, '감전']];
  for (const [re, label] of map) if (re.test(title)) return label;
  return '';
}
function tagsFor(title, base) {
  const tags = base.slice();
  const extra = ['중대재해', '산업안전보건법', '화학물질관리법', '화평법', 'PSM', '공정안전', '환경부', '고용노동부',
    'OSHA', 'EPA', '사고', '화재', '폭발', '추락', '끼임', '사망'];
  extra.forEach((k) => { if (tags.length < 4 && title.toLowerCase().includes(k.toLowerCase()) && !tags.includes(k)) tags.push(k); });
  return tags;
}

/* 구글뉴스 설명은 '제목 + 출처'뿐이라 요약으로 쓰지 않는다 */
function summarize(desc, key, max) {
  const d = String(desc || '').trim();
  if (!d) return '';
  const nd = normTitle(d);
  if (!nd || nd === key || nd.indexOf(key) === 0 || key.indexOf(nd) === 0) return '';
  return d.length > max ? d.slice(0, max) + '…' : d;
}

/* 요청마다 초기화한다 — 웜 인스턴스에서 이전 요청의 중복 집합이 남아 전부 걸러지는 것을 막는다 */
let seenTitles = new Set();
let seenUrls = new Set();
let acceptedTokenSets = [];

function resetDedupe() {
  seenTitles = new Set();
  seenUrls = new Set();
  acceptedTokenSets = [];
}

function tokenSet(title) {
  return new Set(normTitle(title).replace(/[^0-9a-z가-힣\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2));
}
function bigrams(s) {
  const t = normTitle(s);
  const set = new Set();
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
  return set;
}
function dice(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  a.forEach((g) => { if (b.has(g)) inter++; });
  return (2 * inter) / (a.size + b.size);
}
/* 같은 사건을 다룬 다른 매체 기사(제목만 조금 다른 경우) 제거 */
function similarAccepted(title) {
  const a = tokenSet(title);
  const g = bigrams(title);
  for (let i = 0; i < acceptedTokenSets.length; i++) {
    const prev = acceptedTokenSets[i];
    if (!prev) continue;
    const b = prev.tokens;
    if (a.size >= 3 && b.size >= 3) {
      let inter = 0;
      a.forEach((w) => { if (b.has(w)) inter++; });
      const union = a.size + b.size - inter;
      if (union > 0 && inter / union >= 0.45) return true;
    }
    if (dice(g, prev.grams) >= 0.45) return true;
  }
  return false;
}

function addUnique(titleKeyStr, url) {
  if (!titleKeyStr || seenTitles.has(titleKeyStr) || ARCHIVE_TITLES.has(titleKeyStr)) return false;
  const nu = normUrl(url);
  if (nu && (seenUrls.has(nu) || ARCHIVE_URLS.has(nu))) return false;
  if (similarAccepted(titleKeyStr)) return false;
  seenTitles.add(titleKeyStr);
  acceptedTokenSets.push({ tokens: tokenSet(titleKeyStr), grams: bigrams(titleKeyStr) });
  if (nu) seenUrls.add(nu);
  return true;
}

function toBriefing(item, feed, now) {
  const date = item.pub ? new Date(item.pub) : null;
  if (!date || isNaN(date)) return null;
  if (now - date > WINDOW_DAYS * 86400000) return null;
  const srcLabel = item.src || (item.link.indexOf('news.google.com') > -1 ? 'Google 뉴스' : feed.label);
  const title = cleanTitle(item.title, item.src);
  if (!title) return null;
  const gate = feed.lang === 'en' ? EN_BRIEFING_KEYS : KR_BRIEFING_KEYS;
  const hay = title.toLowerCase();
  if (!gate.some((k) => hay.includes(k.toLowerCase()))) return null;
  if (OFFTOPIC.test(title) || VERSUS.test(title)) return null;
  /* 피드별 맥락 게이트 — PSM 피드는 공정안전 맥락어가 제목에 있어야 인정한다 */
  if (feed.require && !feed.require.test(title)) return null;
  const key = titleKey(title, srcLabel);
  if (!addUnique(key, item.link)) return null;
  const summary = summarize(item.desc, key, 220);
  const hours = (now - date) / 3600000;
  return {
    id: 'live-b-' + hash(key),
    date: kstDate(date),
    publishedAt: date.toISOString(),
    category: detectCategory(title, feed.category),
    status: hours <= 30 ? '속보' : '뉴스',
    title: title,
    summary: summary,
    core: '',
    target: '',
    action: '',
    tags: tagsFor(title, ['실시간']),
    source: { label: srcLabel, url: item.link },
    url: item.link,
    sourceName: srcLabel,
    sourceUrl: item.link,
    feed: feed.id,
    isLive: true
  };
}

function toAccident(item, feed, now) {
  const date = item.pub ? new Date(item.pub) : null;
  if (!date || isNaN(date)) return null;
  if (now - date > WINDOW_DAYS * 86400000) return null;
  const title = cleanTitle(item.title, item.src);
  if (!title) return null;
  if (!EVENT_KEYS.some((k) => title.includes(k))) return null;
  if (ACCIDENT_EXCLUDE.test(title) || OFFTOPIC.test(title) || VERSUS.test(title)) return null;
  if (!WORK_KEYS.some((k) => title.includes(k))) return null;
  if (ACCIDENT_NOISE.test(title) && !/사망|숨져|부상|중상|발생/.test(title)) return null;
  if (NOT_AN_ACCIDENT.test(title)) return null;
  const srcLabel = item.src || feed.label;
  const key = titleKey(title, srcLabel);
  if (!addUnique(key, item.link)) return null;
  const type = detectType(title);
  const detailType = detectDetailType(title);
  const summary = summarize(item.desc, key, 260);
  return {
    id: 'live-a-' + hash(key),
    date: kstDate(date),
    publishedAt: date.toISOString(),
    title: title,
    industry: detectIndustry(title),
    type: type,
    detailType: detailType,
    location: '',
    casualties: '',
    summary: summary,
    cause: '',
    isMajor: false,
    sourceName: srcLabel,
    sourceUrl: item.link,
    url: item.link,
    tags: tagsFor(title, ['실시간', '속보']),
    feed: feed.id,
    isLive: true
  };
}

/* ---------- 조회 ---------- */
async function fetchText(url, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/rss+xml,application/xml,text/xml,*/*' },
      signal: ctl.signal,
      redirect: 'follow'
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'GET') { res.status(405).json({ ok: false, error: 'method_not_allowed' }); return; }

  /* IP 기준 레이트리밋 + 전역 일일 상한 — RSS 여러 피드를 매번 가져오므로 남용을 막는다 */
  const gate = RL.guard(req, res, 'live-news');
  if (!gate.ok) return;

  resetDedupe();
  /* debug=1 은 제공 피드 표본·오류를 노출하므로 관리자 키(헤더) 전용으로 제한한다. */
  const wantsDebug = String((req.query && req.query.debug) || '') === '1';
  if (wantsDebug && !RL.adminAuthorized(req)) {
    res.status(403).json({ ok: false, error: 'admin_only', message: 'debug 는 관리자 전용입니다.' });
    return;
  }
  const debug = wantsDebug;
  /* refresh=1 은 캐시를 건너뛰고 원본 피드를 다시 받는다. 화면의 새로고침 버튼이 쓰므로
     공개는 유지하되 같은 IP에서 10분에 3회까지만 허용하고, 넘으면 일반(캐시) 응답으로 돌린다. */
  let force = String((req.query && req.query.refresh) || '') === '1';
  let refreshThrottled = false;
  if (force) {
    const burst = RL.allowBurst(req, 'live-news-refresh', 3, 10 * 60 * 1000);
    if (!burst.ok) { force = false; refreshThrottled = true; res.setHeader('X-Refresh-Throttled', '1'); }
  }
  const now = Date.now();

  const settled = await Promise.allSettled(FEEDS.map(async (f) => ({ feed: f, xml: await fetchText(f.url, FEED_TIMEOUT_MS) })));

  const briefings = [];
  const accidents = [];
  const sources = FEEDS.map((f, i) => {
    const s = settled[i];
    const base = { id: f.id, label: f.label, url: f.url, kind: f.kind };
    if (s.status !== 'fulfilled') {
      return Object.assign(base, { ok: false, count: 0, error: String((s.reason && s.reason.message) || s.reason || 'failed').slice(0, 120) });
    }
    let count = 0;
    let parsed = 0;
    try {
      const items = parseRss(s.value.xml);
      parsed = items.length;
      if (debug) {
        base.sample = items.slice(0, 3).map((it) => ({ title: String(it.title).slice(0, 50), pub: it.pub, ageDays: Math.round((now - new Date(it.pub)) / 86400000) }));
      }
      items.forEach((it) => {
        if (count >= MAX_PER_FEED) return;
        const row = f.kind === 'accidents' ? toAccident(it, f, now) : toBriefing(it, f, now);
        if (!row) return;
        count++;
        if (f.kind === 'accidents') accidents.push(row); else briefings.push(row);
      });
    } catch (e) {
      return Object.assign(base, { ok: false, count: 0, error: String(e.message || e).slice(0, 120) });
    }
    return Object.assign(base, { ok: true, parsed: parsed, count: count });
  });

  const byDate = (a, b) => String(b.publishedAt || b.date).localeCompare(String(a.publishedAt || a.date));
  briefings.sort(byDate);
  accidents.sort(byDate);

  const payload = {
    ok: true,
    fetchedAt: new Date(now).toISOString(),
    fetchedAtKST: kstDate(new Date(now)) + ' ' + kstTime(new Date(now)),
    windowDays: WINDOW_DAYS,
    briefings: briefings.slice(0, MAX_BRIEFINGS),
    accidents: accidents.slice(0, MAX_ACCIDENTS),
    sources: sources
  };
  if (refreshThrottled) payload.refreshThrottled = true;

  if (force) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('CDN-Cache-Control', 'no-store');
  } else {
    res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=300');
    res.setHeader('CDN-Cache-Control', 'public, s-maxage=900, stale-while-revalidate=300');
  }
  res.status(200).json(payload);
};

module.exports.config = { maxDuration: 20 };
