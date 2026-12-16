/**
 * 실시간 뉴스 매체 정리(광고 적은 공식·주요 언론사 우선) 회귀 테스트
 *
 *   node tests/live-news-clean-sources.test.mjs
 *
 * 하는 일
 *  - 실제로 받아 둔 RSS 표본(tests/fixtures/live-news/*.xml)으로 api/live-news.js 핸들러를 돌린다.
 *    표본의 pubDate 는 실행 시각 기준으로 함께 이동시켜, 언제 돌려도 14일 창 안에 들어오게 한다.
 *  - 네트워크는 쓰지 않는다(전역 fetch 를 표본으로 바꿔 끼운다).
 *  - 확인 항목: 응답 스키마 유지 · 공식/주요 매체 우선 정렬 · 블로그·카페·재배포 제외 ·
 *    같은 사건 병합 시 대표 원문이 높은 등급 매체 · 없는 기사(환각) 0건.
 *
 * 결과는 PASS/FAIL 목록과 마지막 줄 `N/M passed`. 하나라도 실패하면 exit code 1.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const FIX = new URL('./fixtures/live-news/', import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, FIX), 'utf8');

/* ---------- 표본 ---------- */
const RAW = {
  accidents: read('google-accidents.xml'),
  official: read('google-official.xml'),
  safetyLaw: read('google-safety-law.xml'),
  mixed: read('google-mixed-duplicates.xml'),
  yna: read('yna-society.xml')
};
const EMPTY = '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>empty</title></channel></rss>';

/* 모든 표본의 날짜를 같은 폭으로 밀어, 가장 최근 기사가 지금 2시간 전이 되게 한다.
   → 날짜가 지나도 테스트가 깨지지 않고, 피드 사이 날짜 비교도 그대로 유지된다. */
function rebaseDates(files) {
  const all = [];
  Object.values(files).forEach((xml) => {
    const re = /<pubDate>([^<]+)<\/pubDate>/g;
    let m;
    while ((m = re.exec(xml))) all.push(new Date(m[1]).getTime());
  });
  const max = Math.max.apply(null, all.filter((t) => !isNaN(t)));
  const delta = (Date.now() - 2 * 3600000) - max;
  const out = {};
  Object.keys(files).forEach((k) => {
    out[k] = files[k].replace(/<pubDate>([^<]+)<\/pubDate>/g, (full, d) => {
      const t = new Date(d).getTime();
      if (isNaN(t)) return full;
      return '<pubDate>' + new Date(t + delta).toUTCString() + '</pubDate>';
    });
  });
  return out;
}
const DATED = rebaseDates(RAW);

/* ---------- 실행 ---------- */
const handler = require('../api/live-news.js');
const internals = handler.__test;

/* ---------- fetch 스텁 ---------- */
const FEED_XML = {
  'kr-accident-news': DATED.accidents,
  'yna-society': DATED.yna,
  'newsis-society': EMPTY,
  'kr-official': DATED.official,
  'kr-safety-law': DATED.safetyLaw,
  'kr-env-law': DATED.mixed,
  'kr-psm': EMPTY,
  'kr-fire-hazmat': EMPTY,
  'global-osha-epa': EMPTY
};
const URL_TO_XML = new Map();
internals.FEEDS.forEach((f) => { URL_TO_XML.set(f.url, FEED_XML[f.id] || EMPTY); });
let fetchCalls = 0;
globalThis.fetch = async (url) => {
  fetchCalls++;
  const xml = URL_TO_XML.has(String(url)) ? URL_TO_XML.get(String(url)) : EMPTY;
  return { ok: true, status: 200, text: async () => xml };
};

const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail: detail || '' });
}
function eq(name, a, b) { check(name, a === b, `got ${JSON.stringify(a)} / want ${JSON.stringify(b)}`); }

/* ---------- 내부 함수 단위 확인 ---------- */
const metaBlog = internals.sourceMeta({ srcUrl: 'https://blog.naver.com/x/1', link: '' });
check('블로그 도메인은 제외 매체로 판정', metaBlog.blocked === true, JSON.stringify(metaBlog));
const metaCafe = internals.sourceMeta({ srcUrl: 'https://cafe.naver.com/x', link: '' });
check('카페 도메인은 제외 매체로 판정', metaCafe.blocked === true);
const metaYna = internals.sourceMeta({ srcUrl: 'https://www.yna.co.kr/view/1', link: '' });
eq('연합뉴스 등급', metaYna.tier, 'major');
eq('연합뉴스 이름', metaYna.name, '연합뉴스');
const metaMbc = internals.sourceMeta({ srcUrl: 'https://imnews.imbc.com/news/1', link: '' });
eq('MBC 하위도메인 등급', metaMbc.tier, 'major');
eq('MBC 이름', metaMbc.name, 'MBC');
const metaChosun = internals.sourceMeta({ srcUrl: 'https://biz.chosun.com/site/data/1', link: '' });
eq('조선비즈(하위도메인) 이름', metaChosun.name, '조선일보');
const metaMoel = internals.sourceMeta({ srcUrl: 'https://www.moel.go.kr/news/1', link: '' });
eq('고용노동부 등급', metaMoel.tier, 'official');
eq('고용노동부 점수', metaMoel.score, 100);
const metaOther = internals.sourceMeta({ srcUrl: 'https://www.bsnews21.co.kr/news/1', link: '' });
eq('알 수 없는 매체는 기타 등급', metaOther.tier, 'other');
const orderSame = internals.compareRows(
  { date: '2026-12-16', sourceScore: 100, publishedAt: '2026-12-16T01:00:00Z' },
  { date: '2026-12-16', sourceScore: 25, publishedAt: '2026-12-16T05:00:00Z' }
);
check('같은 날짜면 공식 매체가 먼저', orderSame < 0, String(orderSame));
const orderDiff = internals.compareRows(
  { date: '2026-12-16', sourceScore: 25, publishedAt: '2026-12-16T05:00:00Z' },
  { date: '2026-12-15', sourceScore: 100, publishedAt: '2026-12-15T05:00:00Z' }
);
check('날짜가 다르면 최신이 먼저', orderDiff < 0, String(orderDiff));

/* ---------- 핸들러 실행 ---------- */
const req = {
  method: 'GET', query: {},
  headers: { 'x-forwarded-for': '203.0.113.7' },
  socket: {}
};
const res = {
  headers: {}, code: 0, body: null,
  setHeader(k, v) { this.headers[k] = v; },
  status(c) { this.code = c; return this; },
  json(o) { this.body = o; return this; },
  end() {}
};

await handler(req, res);
const body = res.body;
check('핸들러가 200 응답', res.code === 200, String(res.code));
check('응답 ok', body && body.ok === true);
check('네트워크 대신 표본만 사용', fetchCalls === 9, 'fetch calls ' + fetchCalls);

const briefs = (body && body.briefings) || [];
const accs = (body && body.accidents) || [];
check('브리핑 결과 있음', briefs.length > 0, String(briefs.length));
check('사고 결과 있음', accs.length > 0, String(accs.length));
check('브리핑 상한 40건 유지', briefs.length <= 40, String(briefs.length));
check('사고 상한 24건 유지', accs.length <= 24, String(accs.length));

/* 스키마 — 기존 필드가 그대로 있는지 */
const BRIEF_KEYS = ['id', 'date', 'publishedAt', 'category', 'status', 'title', 'summary', 'core', 'target', 'action',
  'tags', 'source', 'url', 'sourceName', 'sourceUrl', 'feed', 'isLive'];
const ACC_KEYS = ['id', 'date', 'publishedAt', 'title', 'industry', 'type', 'detailType', 'location', 'casualties',
  'summary', 'cause', 'isMajor', 'sourceName', 'sourceUrl', 'url', 'tags', 'feed', 'isLive'];
const missingB = [];
briefs.forEach((b) => {
  BRIEF_KEYS.forEach((k) => { if (!(k in b)) missingB.push(b.title + ':' + k); });
  if (!b.source || typeof b.source.label !== 'string' || typeof b.source.url !== 'string') missingB.push(b.title + ':source');
});
check('브리핑 응답 스키마 유지', missingB.length === 0, missingB.slice(0, 3).join(', '));
const missingA = [];
accs.forEach((a) => { ACC_KEYS.forEach((k) => { if (!(k in a)) missingA.push(a.title + ':' + k); }); });
check('사고 응답 스키마 유지', missingA.length === 0, missingA.slice(0, 3).join(', '));

/* 제외 매체 */
const blockedHit = briefs.concat(accs).filter((x) => internals.BLOCKED_DOMAINS.some((d) => (x.sourceDomain || '') === d || (x.sourceDomain || '').endsWith('.' + d)));
check('블로그·카페·재배포 링크 없음', blockedHit.length === 0, blockedHit.map((x) => x.sourceDomain).join(','));
const blogRows = briefs.filter((x) => /HSE 블로그|HSE 카페/.test(x.sourceName || ''));
check('블로그·카페 출처 기사 제외', blogRows.length === 0, blogRows.map((x) => x.title).join(','));

/* 중복 병합 — 같은 사건은 한 건, 대표는 주요 언론사 */
const dupTitle = '울산 석유화학공장 화재로 협력업체 근로자 2명 사망';
const dupRows = briefs.filter((x) => x.title.indexOf(dupTitle) > -1);
eq('같은 사건은 한 건으로 병합', dupRows.length, 1);
if (dupRows.length === 1) {
  eq('대표 원문은 연합뉴스', dupRows[0].sourceName, '연합뉴스');
  const other = dupRows[0].alsoReportedBy || [];
  check('다른 매체 보도를 alsoReportedBy 에 기록', other.indexOf('부산경제신문') > -1, JSON.stringify(other));
  check('블로그는 다른 매체 목록에 없음', other.indexOf('HSE 블로그') < 0, JSON.stringify(other));
  check('대표 링크는 연합뉴스 원문', String(dupRows[0].url).indexOf('yna.co.kr') > -1, String(dupRows[0].url));
}
briefs.concat(accs).forEach((x) => {
  if (x.alsoReportedBy) check('alsoReportedBy 는 5곳 이하', x.alsoReportedBy.length <= 5, String(x.alsoReportedBy.length));
});

/* 정부 누리집 메뉴 페이지 제외 */
const junkRows = briefs.filter((x) => /^고용노동부\s*\S*지청$/.test(x.title));
check('정부 누리집 안내 페이지 제외', junkRows.length === 0, junkRows.map((x) => x.title).join(','));

/* 공식 보도자료 우선 */
const official = briefs.filter((x) => x.sourceTier === 'official');
check('공식 보도자료가 결과에 포함', official.length > 0, String(official.length));
const vr = briefs.find((x) => x.title.indexOf('위험성평가 안내서 개정판 배포') > -1);
check('고용노동부 보도자료 포함', !!vr, vr ? vr.sourceName : 'missing');
if (vr) {
  eq('보도자료 등급 official', vr.sourceTier, 'official');
  eq('보도자료 매체명 표기', vr.sourceName, '고용노동부');
}
const today = briefs.length ? briefs[0].date : '';
const todayFirst = briefs.find((x) => x.date === today);
check('가장 최근 날짜의 첫 기사가 공식 자료', todayFirst && todayFirst.sourceTier === 'official',
  todayFirst ? todayFirst.sourceTier + ' / ' + todayFirst.title : 'none');

/* 같은 날짜 안에서는 등급이 높은 매체가 먼저 */
let orderViolation = '';
for (let i = 1; i < briefs.length; i++) {
  const prev = briefs[i - 1];
  const cur = briefs[i];
  if (prev.date === cur.date && (Number(cur.sourceScore) || 0) > (Number(prev.sourceScore) || 0)) {
    orderViolation = prev.date + ' ' + prev.sourceName + '(' + prev.sourceScore + ') → ' + cur.sourceName + '(' + cur.sourceScore + ')';
    break;
  }
}
check('같은 날짜 안에서 공식·주요 매체가 위', orderViolation === '', orderViolation);

/* 매체 등급이 '기타'인 기사는 주요 매체보다 낮은 점수 */
const badScore = briefs.concat(accs).filter((x) => {
  const s = Number(x.sourceScore);
  if (x.sourceTier === 'official') return s !== 100;
  if (x.sourceTier === 'major') return s !== 70;
  if (x.sourceTier === 'specialist') return s !== 55;
  if (x.sourceTier === 'other') return s !== 25;
  return true;
});
check('등급별 점수 일관', badScore.length === 0, badScore.slice(0, 3).map((x) => x.sourceTier + ':' + x.sourceScore).join(','));

/* 연합뉴스 사회 RSS — 매체 이름이 <source> 없이도 연합뉴스로 표기 */
const ynaRows = accs.filter((x) => (x.sourceDomain || '').indexOf('yna.co.kr') > -1);
check('직접 RSS 도 매체 이름 표기', ynaRows.length > 0 && ynaRows.every((x) => x.sourceName === '연합뉴스'),
  ynaRows.slice(0, 2).map((x) => x.sourceName).join(','));

/* 날짜 창 */
const windowMs = 14 * 86400000;
const tooOld = briefs.concat(accs).filter((x) => (Date.now() - new Date(x.publishedAt).getTime()) > windowMs + 60000);
check('14일 창 유지', tooOld.length === 0, tooOld.map((x) => x.date).join(','));

/* 환각 방지 — 결과 제목은 모두 표본 안에 있어야 한다 */
const norm = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/[^0-9a-z가-힣]/g, '').toLowerCase();
const fixtureTitles = [];
Object.values(DATED).forEach((xml) => {
  const re = /<title>([\s\S]*?)<\/title>/g;
  let m;
  while ((m = re.exec(xml))) fixtureTitles.push(norm(m[1]));
});
const fabricated = briefs.concat(accs).filter((x) => {
  const t = norm(x.title);
  if (!t) return false;
  return !fixtureTitles.some((ft) => ft.indexOf(t) > -1);
});
check('표본에 없는 기사 0건(지어내지 않음)', fabricated.length === 0, fabricated.slice(0, 3).map((x) => x.title).join(' | '));

/* 피드별 채택 수 합 = 전체 건수 */
const sum = ((body && body.sources) || []).reduce((n, s) => n + (s.count || 0), 0);
eq('sources 채택 수 합계', sum, briefs.length + accs.length);

/* ---------- 결과 ---------- */
const pass = results.filter((r) => r.ok).length;
results.forEach((r) => {
  console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.ok || !r.detail ? '' : '  → ' + r.detail));
});
console.log('\n' + pass + '/' + results.length + ' passed');
process.exit(pass === results.length ? 0 : 1);
