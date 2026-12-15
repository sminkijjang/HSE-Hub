/**
 * HSE Hub — 실시간 법규·뉴스·사고 조회 API
 * GET /api/live-news            → 15분 Vercel CDN 캐시(s-maxage=900) + stale-while-revalidate=300
 * GET /api/live-news?refresh=1  → 캐시 무시하고 즉시 재조회(no-store)
 *
 * 동작
 *  - 공개 RSS(Google News 검색 RSS · 연합뉴스 · 뉴시스 · 정부 보도자료)를 Promise.allSettled로 병렬 조회
 *  - 피드별 4초 타임아웃, 하나가 실패해도 나머지로 응답(200 OK)
 *  - data/hseData.json(아카이브)과 제목·URL이 겹치는 항목은 제외하고 최신순으로 반환
 *  - 가짜·하드코딩 기사는 만들지 않는다. 실패 시 해당 피드는 빈 결과.
 *
 * 매체 정리 (2026-12-16 추가)
 *  - 공식 기관 보도자료(korea.kr·moel.go.kr·me.go.kr·kosha.or.kr·law.go.kr·nfa.go.kr·osha.gov·epa.gov)와
 *    광고가 적고 신뢰도 높은 주요 언론사(연합뉴스·KBS·MBC·SBS·YTN·한겨레·경향·한국경제·매일경제·서울경제·
 *    조선·중앙·동아 등)에 높은 점수를 주어 같은 날짜 안에서 위로 올린다.
 *  - 블로그·카페·포털 재배포·동영상 링크처럼 기사 원문이 아닌 곳은 아예 제외한다.
 *  - 같은 사건을 다룬 여러 매체 기사는 한 건으로 합치고, 대표 원문은 가장 높은 등급의 매체 링크를 쓴다.
 *    다른 매체 보도는 alsoReportedBy 에 이름만 남긴다.
 *
 * 응답
 *  { ok, fetchedAt, windowDays, briefings: [...], accidents: [...], sources: [...] }
 *  · briefings : 법규·뉴스 브리핑 탭 항목 (data/hseData.json briefings 스키마 호환 + isLive:true)
 *  · accidents : 최근 사고 탭 항목 (recentAccidents 스키마 호환 + isLive:true)
 *  · 추가 필드(기존 스키마 유지): sourceTier, sourceScore, alsoReportedBy
 */
'use strict';

const HSE = require('../data/hseData.json');
const RL = require('./_ratelimit');

const UA = 'Mozilla/5.0 (compatible; HSE-Hub/2.0; +https://hse-hub-mu.vercel.app)';
const FEED_TIMEOUT_MS = 4000;
const MAX_BRIEFINGS = 40;
const MAX_PER_FEED = 12;
const MAX_DRAFTS_PER_FEED = 60;
const MAX_ACCIDENTS = 24;
const MAX_COLLECT_FACTOR = 3;
const WINDOW_DAYS = 14;

/* ---------- 피드 정의 (2026-12-10 실제 접근 확인, 2026-12-16 공식 보도자료 피드 추가) ---------- */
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
    id: 'kr-official', kind: 'briefings', category: 'safety', lang: 'ko',
    label: '공식 보도자료 · 고용노동부·환경부·공단·소방청',
    url: gnews('(site:moel.go.kr OR site:me.go.kr OR site:kosha.or.kr OR site:nfa.go.kr) when:14d', 'ko'),
    /* 정부 누리집의 안내·기관 소개·채용 공고 페이지가 섞여 들어와, 제목에 HSE 주제어가 있는
       보도자료만 이 피드의 기사로 인정한다 */
    require: /산업안전|안전보건|산재|중대재해|위험성평가|산업재해|화학물질|화관법|화평법|유해화학|위험물|안전관리|안전보건공단|특별감독|근로감독|화학사고|안전문화|공정안전/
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

/* ---------- 매체 등급 — 광고 적은 공식·주요 매체를 위로 ----------
   기사 원문을 직접 내는 매체만 등급표에 넣는다. score 가 높을수록 같은 날짜 안에서 위에 놓인다. */
const SOURCE_TIERS = [
  {
    tier: 'official', score: 100, label: '공식 자료',
    domains: {
      'korea.kr': '정책브리핑',
      'moel.go.kr': '고용노동부',
      'me.go.kr': '환경부',
      'kosha.or.kr': '한국산업안전보건공단',
      'law.go.kr': '법제처',
      'nfa.go.kr': '소방청',
      'molit.go.kr': '국토교통부',
      'motie.go.kr': '산업통상자원부',
      'kdca.go.kr': '질병관리청',
      'osha.gov': 'OSHA',
      'epa.gov': 'EPA'
    }
  },
  {
    tier: 'major', score: 70, label: '주요 언론사',
    domains: {
      'yna.co.kr': '연합뉴스',
      'kbs.co.kr': 'KBS',
      'imbc.com': 'MBC',
      'sbs.co.kr': 'SBS',
      'ytn.co.kr': 'YTN',
      'hani.co.kr': '한겨레',
      'khan.co.kr': '경향신문',
      'hankyung.com': '한국경제',
      'mk.co.kr': '매일경제',
      'sedaily.com': '서울경제',
      'chosun.com': '조선일보',
      'joongang.co.kr': '중앙일보',
      'joins.com': '중앙일보',
      'donga.com': '동아일보',
      'hankookilbo.com': '한국일보',
      'segye.com': '세계일보',
      'kmib.co.kr': '국민일보',
      'newsis.com': '뉴시스',
      'news1.kr': '뉴스1',
      'ohmynews.com': '오마이뉴스',
      'pressian.com': '프레시안',
      'kookje.co.kr': '국제신문',
      'busan.com': '부산일보'
    }
  },
  {
    tier: 'specialist', score: 55, label: '전문지',
    domains: {
      'anjunj.com': '안전저널',
      'labortoday.co.kr': '매일노동뉴스',
      'greened.kr': '녹색경제신문'
    }
  }
];

/* 기사 원문이 아니거나 광고·팝업 위주의 재배포 경로 — 아예 제외한다 */
const BLOCKED_DOMAINS = [
  'blog.naver.com', 'blog.daum.net', 'tistory.com', 'brunch.co.kr', 'velog.io', 'medium.com',
  'cafe.naver.com', 'cafe.daum.net',
  'news.naver.com', 'news.daum.net', 'v.daum.net', 'news.nate.com', 'news.zum.com', 'msn.com',
  'news.google.com', 'vietnam.vn', 'youtube.com', 'youtu.be'
];
/* 알 수 없는 매체 — 버리지는 않고 공식·주요 매체보다 아래에 둔다 */
const OTHER_SCORE = 25;

/* 제목에 붙는 광고성 문구 — 매체와 무관하게 제외 */
const AD_TITLE = /무료\s*상담|상담\s*문의|광고\s*문의|제휴\s*문의|최저가|쿠폰\s*할인|대출\s*광고|카지노|토토\s*사이트|성인\s*용품|분양\s*문의|보험료\s*비교/;
/* 정부 누리집의 메뉴·안내 페이지(보도자료 아님) */
const SITE_PAGE_TITLE = /^(?:고용노동부\s*\S*?(?:지청|출장소|청)|환경부\s*\S*?(?:청|과)|Untitled|문서뷰어|신|메인_.*|K2B|교육일정|대표누리집|열린장관실|언론보도대응|최근\s*제[·ㆍ]개정\s*법령)$/;
/* 포털형 제목 꼬리 — 정책브리핑의 '전체 | 카드/한컷 | 멀티미디어' 같은 분류 표기 */
const PORTAL_TAIL = /[\s\-|]+(?:전체|카드\/한컷|멀티미디어|사진|영상|포토|정책뉴스)(?:[\s\-|]+(?:전체|카드\/한컷|멀티미디어|사진|영상|포토|정책뉴스))*\s*$/;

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
    /* Google News 는 <source url="https://www.yna.co.kr">연합뉴스</source> 로 실제 발행처를 준다 */
    const srcTag = raw.match(/<source[^>]*\surl="([^"]+)"[^>]*>/i);
    const srcUrl = srcTag ? decodeEntities(srcTag[1]).trim() : '';
    if (!title || !link) return;
    out.push({ title, link, pub, desc, src, srcUrl });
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

/* ---------- 매체 판별 ---------- */
function hostOf(u) {
  try {
    return new URL(String(u || '').trim()).hostname.replace(/^www\./, '').toLowerCase();
  } catch (e) {
    return '';
  }
}
function domainMatches(host, domain) {
  return host === domain || host.endsWith('.' + domain);
}
function tierOf(host) {
  for (const t of SOURCE_TIERS) {
    for (const d of Object.keys(t.domains)) {
      if (domainMatches(host, d)) return { tier: t.tier, score: t.score, tierLabel: t.label, name: t.domains[d], domain: d };
    }
  }
  return null;
}
function isBlockedHost(host) {
  if (!host) return false;
  return BLOCKED_DOMAINS.some((d) => domainMatches(host, d));
}
/* 기사 발행처 — Google News 는 <source url>, 직접 RSS 는 링크 도메인 */
function publisherHost(item) {
  const fromSource = hostOf(item.srcUrl);
  if (fromSource && fromSource !== 'news.google.com') return fromSource;
  const fromLink = hostOf(item.link);
  if (fromLink && fromLink !== 'news.google.com') return fromLink;
  return '';
}
function sourceMeta(item) {
  const host = publisherHost(item);
  if (isBlockedHost(host)) return { blocked: true, host: host, tier: 'blocked', score: 0, tierLabel: '제외 매체', name: '' };
  const t = host ? tierOf(host) : null;
  if (t) return { blocked: false, host: host, tier: t.tier, score: t.score, tierLabel: t.tierLabel, name: t.name };
  return { blocked: false, host: host, tier: 'other', score: OTHER_SCORE, tierLabel: '기타 매체', name: '' };
}
function looksLikeUrl(s) {
  return /^https?:\/\//i.test(String(s || '').trim());
}
/* 화면에 보일 매체 이름 — 등급표 이름 → 피드가 준 이름 → 도메인 */
function sourceLabelOf(item, meta, feed) {
  if (meta && meta.name) return meta.name;
  const given = String(item.src || '').trim();
  if (given && !looksLikeUrl(given) && given.length <= 20) return given;
  if (meta && meta.host) return meta.host;
  return feed.label;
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
  t = t.replace(PORTAL_TAIL, '').trim();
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

/* ---------- 중복 병합 ----------
   요청마다 초기화한다 — 웜 인스턴스에서 이전 요청의 중복 집합이 남아 전부 걸러지는 것을 막는다 */
let seenTitles = new Set();
let seenUrls = new Set();
let accepted = [];
/* 같은 제목(정확히 같은 기사)으로 이미 채택된 행 — 다른 매체 이름을 덧붙일 때 쓴다 */
let titleRows = new Map();

function resetDedupe() {
  seenTitles = new Set();
  seenUrls = new Set();
  accepted = [];
  titleRows = new Map();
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
/* 같은 사건을 다룬 다른 매체 기사(제목만 조금 다른 경우) 찾기 */
function similarIndex(title) {
  const a = tokenSet(title);
  const g = bigrams(title);
  for (let i = 0; i < accepted.length; i++) {
    const prev = accepted[i];
    if (!prev) continue;
    const b = prev.tokens;
    if (a.size >= 3 && b.size >= 3) {
      let inter = 0;
      a.forEach((w) => { if (b.has(w)) inter++; });
      const union = a.size + b.size - inter;
      if (union > 0 && inter / union >= 0.45) return i;
    }
    if (dice(g, prev.grams) >= 0.45) return i;
  }
  return -1;
}

/* 같은 사건을 이미 다룬 기사에 다른 매체 이름을 남긴다(최대 5곳) */
function noteOther(row, other) {
  if (!row || !other) return;
  const name = other.sourceName;
  if (!name || name === row.sourceName) return;
  const list = row.alsoReportedBy || (row.alsoReportedBy = []);
  if (list.length < 5 && list.indexOf(name) < 0) list.push(name);
}

/* 반환: 'new' | 'duplicate' | 'seen' | 'archive'
   'duplicate' 면 같은 사건을 이미 다룬 기사가 있으므로 그 기사에 매체 이름만 덧붙인다. */
function register(row, key, url) {
  if (!key) return 'seen';
  if (ARCHIVE_TITLES.has(key)) return 'archive';
  const nu = normUrl(url);
  if (nu && ARCHIVE_URLS.has(nu)) return 'archive';
  if (seenTitles.has(key)) {
    noteOther(titleRows.get(key), row);
    return 'seen';
  }
  if (nu && seenUrls.has(nu)) return 'seen';
  const si = similarIndex(key);
  if (si > -1) {
    noteOther(accepted[si].row, row);
    return 'duplicate';
  }
  seenTitles.add(key);
  if (nu) seenUrls.add(nu);
  titleRows.set(key, row);
  accepted.push({ tokens: tokenSet(key), grams: bigrams(key), row: row });
  return 'new';
}

/* ---------- 후보 만들기 (게이트만 — 채택·병합은 collect 에서) ---------- */
function draftBriefing(item, feed, now) {
  const date = item.pub ? new Date(item.pub) : null;
  if (!date || isNaN(date)) return null;
  const ts = date.getTime();
  if (now - ts > WINDOW_DAYS * 86400000) return null;
  const meta = sourceMeta(item);
  if (meta.blocked) return null;
  const srcLabel = sourceLabelOf(item, meta, feed);
  const title = cleanTitle(cleanTitle(item.title, item.src || ''), srcLabel);
  if (!title) return null;
  if (AD_TITLE.test(title) || SITE_PAGE_TITLE.test(title)) return null;
  const gate = feed.lang === 'en' ? EN_BRIEFING_KEYS : KR_BRIEFING_KEYS;
  const hay = title.toLowerCase();
  if (!gate.some((k) => hay.includes(k.toLowerCase()))) return null;
  if (OFFTOPIC.test(title) || VERSUS.test(title)) return null;
  /* 피드별 맥락 게이트 — PSM·공식 보도자료 피드는 주제어가 제목에 있어야 인정한다 */
  if (feed.require && !feed.require.test(title)) return null;
  return { key: titleKey(title, srcLabel), title, date, ts, srcLabel, meta, summary: '', category: feed.category || 'safety' };
}

function draftAccident(item, feed, now) {
  const date = item.pub ? new Date(item.pub) : null;
  if (!date || isNaN(date)) return null;
  const ts = date.getTime();
  if (now - ts > WINDOW_DAYS * 86400000) return null;
  const meta = sourceMeta(item);
  if (meta.blocked) return null;
  const srcLabel = sourceLabelOf(item, meta, feed);
  const title = cleanTitle(cleanTitle(item.title, item.src || ''), srcLabel);
  if (!title) return null;
  if (AD_TITLE.test(title) || SITE_PAGE_TITLE.test(title)) return null;
  if (!EVENT_KEYS.some((k) => title.includes(k))) return null;
  if (ACCIDENT_EXCLUDE.test(title) || OFFTOPIC.test(title) || VERSUS.test(title)) return null;
  if (!WORK_KEYS.some((k) => title.includes(k))) return null;
  if (ACCIDENT_NOISE.test(title) && !/사망|숨져|부상|중상|발생/.test(title)) return null;
  if (NOT_AN_ACCIDENT.test(title)) return null;
  return { key: titleKey(title, srcLabel), title, date, ts, srcLabel, meta, summary: '' };
}

function finalizeBriefing(d) {
  return {
    id: 'live-b-' + hash(d.key),
    date: kstDate(d.date),
    publishedAt: d.date.toISOString(),
    category: detectCategory(d.title, d.category || 'safety'),
    status: '',
    title: d.title,
    summary: d.summary,
    core: '',
    target: '',
    action: '',
    tags: tagsFor(d.title, ['실시간']),
    source: { label: d.srcLabel, url: '' },
    url: '',
    sourceName: d.srcLabel,
    sourceUrl: '',
    feed: d.feed,
    isLive: true,
    sourceTier: d.meta.tier,
    sourceScore: d.meta.score,
    sourceDomain: d.meta.host || ''
  };
}

function finalizeAccident(d) {
  return {
    id: 'live-a-' + hash(d.key),
    date: kstDate(d.date),
    publishedAt: d.date.toISOString(),
    title: d.title,
    industry: detectIndustry(d.title),
    type: detectType(d.title),
    detailType: detectDetailType(d.title),
    location: '',
    casualties: '',
    summary: d.summary,
    cause: '',
    isMajor: false,
    sourceName: d.srcLabel,
    sourceUrl: '',
    url: '',
    tags: tagsFor(d.title, ['실시간', '속보']),
    feed: d.feed,
    isLive: true,
    sourceTier: d.meta.tier,
    sourceScore: d.meta.score,
    sourceDomain: d.meta.host || ''
  };
}

/* 같은 날짜 안에서는 공식·주요 매체가 먼저, 그다음 최신순 */
function compareRows(a, b) {
  const d = String(b.date || '').localeCompare(String(a.date || ''));
  if (d) return d;
  const sa = Number(a.sourceScore) || 0;
  const sb = Number(b.sourceScore) || 0;
  if (sb !== sa) return sb - sa;
  return String(b.publishedAt || '').localeCompare(String(a.publishedAt || ''));
}
/* 대표 원문을 고를 때는 날짜보다 매체 등급을 먼저 본다 */
function comparePick(a, b) {
  const sb = Number(b.meta.score) || 0;
  const sa = Number(a.meta.score) || 0;
  if (sb !== sa) return sb - sa;
  return b.ts - a.ts;
}

/* 후보를 등급 순으로 채택하고, 같은 사건은 대표 한 건으로 합친다.
   한 피드가 목록을 독차지하지 않도록 '채택된 기사' 기준 피드당 상한을 둔다
   (중복 병합으로 걸러진 후보는 상한에 세지 않는다). */
function collect(drafts, kind, now, limit) {
  drafts.sort(comparePick);
  const rows = [];
  const perFeed = {};
  const cap = limit * MAX_COLLECT_FACTOR;
  for (const d of drafts) {
    if (rows.length >= cap) break;
    if ((perFeed[d.feed] || 0) >= MAX_PER_FEED) continue;
    const row = kind === 'accidents' ? finalizeAccident(d) : finalizeBriefing(d);
    row.summary = summarize(d.desc, d.key, kind === 'accidents' ? 260 : 220);
    const hours = (now - d.ts) / 3600000;
    if (kind === 'accidents') {
      row.sourceName = d.srcLabel;
      row.sourceUrl = d.url;
      row.url = d.url;
    } else {
      row.status = hours <= 30 ? '속보' : '뉴스';
      row.source = { label: d.srcLabel, url: d.url };
      row.sourceUrl = d.url;
      row.url = d.url;
    }
    const verdict = register(row, d.key, d.url);
    if (verdict === 'new') { rows.push(row); perFeed[d.feed] = (perFeed[d.feed] || 0) + 1; }
  }
  rows.sort(compareRows);
  return rows.slice(0, limit).map((r) => {
    const out = Object.assign({}, r);
    if (r.alsoReportedBy && r.alsoReportedBy.length) out.alsoReportedBy = r.alsoReportedBy.slice(0, 5);
    else delete out.alsoReportedBy;
    return out;
  });
}

/* ---------- 조회 ---------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchOnce(url, ms) {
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

/* 구글 뉴스는 같은 IP에서 한꺼번에 여러 번 부르면 429를 준다. 한 번은 0.5초 뒤 재시도한다. */
async function fetchText(url, ms) {
  try {
    return await fetchOnce(url, ms);
  } catch (e) {
    if (!/HTTP 429/.test(String((e && e.message) || e))) throw e;
    await sleep(500);
    return fetchOnce(url, ms);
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

  const settled = await Promise.allSettled(FEEDS.map(async (f, i) => {
    /* 구글 뉴스 피드가 한꺼번에 몰리지 않게 시작 시점을 조금씩 어긋나게 한다 */
    if (f.url.indexOf('news.google.com') > -1 && i > 0) await sleep(i * 120);
    return { feed: f, xml: await fetchText(f.url, FEED_TIMEOUT_MS) };
  }));

  /* 1) 피드별 파싱 — 성공·실패를 sources 에 그대로 남긴다 */
  const parsedByFeed = new Map();
  const sources = FEEDS.map((f, i) => {
    const s = settled[i];
    const base = { id: f.id, label: f.label, url: f.url, kind: f.kind };
    if (s.status !== 'fulfilled') {
      return Object.assign(base, { ok: false, count: 0, error: String((s.reason && s.reason.message) || s.reason || 'failed').slice(0, 120) });
    }
    try {
      const items = parseRss(s.value.xml);
      parsedByFeed.set(f.id, items);
      if (debug) {
        base.sample = items.slice(0, 3).map((it) => ({
          title: String(it.title).slice(0, 50),
          pub: it.pub,
          ageDays: Math.round((now - new Date(it.pub)) / 86400000),
          publisher: publisherHost(it)
        }));
      }
      return Object.assign(base, { ok: true, parsed: items.length, count: 0 });
    } catch (e) {
      return Object.assign(base, { ok: false, count: 0, error: String(e.message || e).slice(0, 120) });
    }
  });
  const sourceById = {};
  sources.forEach((s) => { sourceById[s.id] = s; });

  /* 2) 후보 수집 — 피드당 최대 12건(한 피드가 목록을 독차지하지 않게) */
  const draftsOf = (kind) => {
    const out = [];
    FEEDS.filter((f) => f.kind === kind).forEach((f) => {
      const items = parsedByFeed.get(f.id);
      if (!items) return;
      let n = 0;
      for (const it of items) {
        if (n >= MAX_DRAFTS_PER_FEED) break;
        const d = kind === 'accidents' ? draftAccident(it, f, now) : draftBriefing(it, f, now);
        if (!d) continue;
        d.feed = f.id;
        d.url = it.link;
        d.desc = it.desc;
        n++;
        out.push(d);
      }
    });
    return out;
  };

  /* 사고를 먼저 채택해 같은 기사가 브리핑·사고 양쪽에 중복되지 않게 한다 */
  const accidents = collect(draftsOf('accidents'), 'accidents', now, MAX_ACCIDENTS);
  const briefings = collect(draftsOf('briefings'), 'briefings', now, MAX_BRIEFINGS);

  /* 3) 피드별 채택 건수 */
  const counts = {};
  accidents.concat(briefings).forEach((r) => { counts[r.feed] = (counts[r.feed] || 0) + 1; });
  sources.forEach((s) => { s.count = counts[s.id] || 0; });

  const payload = {
    ok: true,
    fetchedAt: new Date(now).toISOString(),
    fetchedAtKST: kstDate(new Date(now)) + ' ' + kstTime(new Date(now)),
    windowDays: WINDOW_DAYS,
    briefings: briefings,
    accidents: accidents,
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

/* 단위 테스트용 내부 노출 — 응답 스키마와 무관하다(핸들러가 반환하는 값이 아님). */
module.exports.__test = {
  FEEDS: FEEDS,
  SOURCE_TIERS: SOURCE_TIERS,
  BLOCKED_DOMAINS: BLOCKED_DOMAINS,
  parseRss: parseRss,
  draftBriefing: draftBriefing,
  draftAccident: draftAccident,
  sourceMeta: sourceMeta,
  sourceLabelOf: sourceLabelOf,
  register: register,
  resetDedupe: resetDedupe,
  collect: collect,
  compareRows: compareRows
};
