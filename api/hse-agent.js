/**
 * HSE Hub — 홈페이지 HSE AI 어시스턴트 엔진  (RAG + 무료 내장 엔진 Fallback)
 *   POST /api/hse-agent   { "question": "PSV 안전검사 주기랑 관련 KOSHA GUIDE 알려줘" }
 *   GET  /api/hse-agent?q=<질문>
 *
 * 동작
 *  1) 질문 의도 분류 (법규 / 화학물질 / 사고사례 / KOSHA GUIDE / 혼합)
 *     · CAS 번호가 있으면 CAS 정확 일치 전용 경로(내부 DB → PubChem)로만 답한다.
 *  2) 실제 데이터 조회·결합
 *     - data/hseData.json            브리핑 · 최근 사고 · SIF Lessons
 *     - data/lawsData.json           국내법 조문 · 해외기준 · 실무 주제(26개)
 *     - api/law-search (실시간)      law.go.kr 법령 본문 · eCFR · KOSHA GUIDE
 *     - data/koshaGuides.json        KOSHA GUIDE 인덱스(1,039건)
 *     - data/chemData.json + api/chem-search   화학물질 규제·MSDS
 *  3) ① 핵심 답변 → ② 근거 법령(의무) / KOSHA GUIDE(권고) → ③ 원문 링크·탭 바로가기
 *     구조화된 답변을 반환합니다.
 *
 * 선택: Vercel 환경변수 GEMINI_API_KEY가 있으면 위 근거를 바탕으로 Gemini가 실무 기준(목적·수치표·예외·현장 주의)으로
 *       정리해 answer.markdown 으로 돌려준다. 무료 한도 초과(429)·타임아웃·키 오류면 조회 없이 내장 엔진 답변으로 자동 전환한다.
 */
'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const BYOK = require('./_byok');
const HTTP400 = require('./_gemini-http400-retry');
const RESPONSE = require('./_safe-ai-response');
const RL = require('./_ratelimit');
const G = require('./_guard');
const L = require('./_limit');
const P = require('./_privacy');
const FMG = require('./_free-model-guard');

const HSE = require('../data/hseData.json');
const LAWS = require('../data/lawsData.json');
const KOSHA = require('../data/koshaGuides.json');
const CHEM = require('../data/chemData.json');
const PST = require('../data/processSafetyTerms.json');

const BASE = process.env.HSE_AGENT_BASE
  || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : '')
  || (process.env.VERCEL_URL ? 'https://' + process.env.VERCEL_URL : '')
  || 'https://hse-hub-mu.vercel.app';

const KOSHA_PORTAL = 'https://portal.kosha.or.kr/archive/resources/tech-support/search/all';
const LAW_HOME = 'https://www.law.go.kr';

/* 위험물안전관리법 시행령 별표 1(위험물의 종류 및 지정수량) 중 물질군별 핵심 수치.
   ★2026-12-10 국가법령정보센터 현행 본문에서 직접 확인한 값만 적는다.
   조문(제3조)은 "별표 1의 지정수량란"으로만 위임하므로, 별표 수치를 근거로 함께 제시한다. */
const HAZMAT_CLASS_FACTS = [
  {
    re: /과산화물|자기반응성|제5류/, // 제5류 위험물
    source: '위험물안전관리법 시행령 별표 1(현행)',
    facts: [
      '제5류 자기반응성물질 1. 유기과산화물 — 지정수량 제1종 10킬로그램, 제2종 100킬로그램',
      '제5류 2. 질산에스터류·3. 나이트로화함물 등도 같은 지정수량(제1종 10kg·제2종 100kg)',
      '자기반응성물질은 고시로 정하는 시험에서 폭발 위험성·가열분해 격렬함에 따라 제1종·제2종으로 분류한다'
    ]
  }
];

function hazmatFacts(q) {
  const nq = String(q || '');
  const rows = HAZMAT_CLASS_FACTS.filter((g) => g.re.test(nq));
  if (!rows.length) return null;
  return {
    주의: '국가법령정보센터 현행 별표 본문에서 직접 확인한 수치입니다. 조문 제3조는 별표 1을 인용할 뿐입니다.',
    출처: rows.map((r) => r.source),
    수치: rows.flatMap((r) => r.facts)
  };
}

/* 대기오염물질·휘발성유기화합물(VOC) 지정 기준 — ★2026-12-14 국가법령정보센터 현행 본문(법령·시행령·시행규칙·고시 별표)에서
   직접 확인한 값만 적는다. "아세톤이 대기오염물질이냐 VOC냐" 같은 지정 여부 질문에서 AI가 없는 개정 연혁·
   조문·별표 번호를 지어내던 문제(사용자 제보: '2010년 개정으로 제외', '시행령 제2조 별표 1')를 막기 위해,
   확인된 목록과 근거만 LLM에 건넨다. 여기에 없는 연도·이력은 어떤 경우에도 답에 쓰지 않는다. */
const AIR_VOC_FACTS = {
  확인일: '2026-12-16 (국가법령정보센터 현행본 · 예규 제891호 별표 1 원문)',
  출처: [
    '대기환경보전법(시행 2026-12-10) 제2조제1호·제9호·제10호, 제44조·제44조의2',
    '대기환경보전법 시행규칙(시행 2026-12-10) 제2조·별표 1(대기오염물질), 제4조·별표 2(특정대기유해물질)',
    '대기환경보전법 시행령(시행 2026-12-10) 제45조제1항',
    '휘발성유기화합물 지정 고시(환경부고시 제2015-181호, 2015-09-11 시행) 별표 원문',
    '도료 함유 휘발성유기화합물의 면제물질 지정에 관한 규정(국립환경과학원예규 제891호, 2025-07-16 시행) 제2조·별표 1 원문',
    '도료 중 휘발성유기화합물의 함유량 산정방법, 용기 표시사항 등에 관한 고시(국립환경과학원고시 제2026-30호, 2026-07-27 시행) 별표 주 4'
  ],
  대기오염물질: {
    정의: '법 제2조제1호 — 대기 중에 존재하는 물질 중 제7조에 따른 심사·평가 결과 대기오염의 원인으로 인정된 가스·입자상물질로서 기후에너지환경부령으로 정하는 것',
    목록근거: '시행규칙 제2조(대기오염물질)가 별표 1로 정한다',
    해석주의: '별표 1 제24호 「탄화수소」는 여러 물질을 묶은 물질군 항목이라, 아세톤 같은 개별 유기화합물이 대기오염물질로 지정되었는지는 항목별 대조 결과로만 말한다. 대기배출시설(도장·세정 등) 설치·배출허용기준·자가측정 의무는 시설과 측정항목(THC 등) 기준으로 정해지는 별개의 축이며, 물질의 대기오염물질 지정 여부를 뜻하지 않는다',
    별표1_항목수: 64,
    목록: [
      '입자상물질', '브롬 및 그 화합물', '알루미늄 및 그 화합물', '바나듐 및 그 화합물', '망간화합물',
      '철 및 그 화합물', '아연 및 그 화합물', '셀렌 및 그 화합물', '안티몬 및 그 화합물', '주석 및 그 화합물',
      '텔루륨 및 그 화합물', '바륨 및 그 화합물', '일산화탄소', '암모니아', '질소산화물', '황산화물',
      '황화수소', '황화메틸', '이황화메틸', '메르캅탄류', '아민류', '사염화탄소', '이황화탄소', '탄화수소',
      '인 및 그 화합물', '붕소화합물', '아닐린', '벤젠', '스틸렌', '아크롤레인', '카드뮴 및 그 화합물',
      '시안화물', '납 및 그 화합물', '크롬 및 그 화합물', '비소 및 그 화합물', '수은 및 그 화합물',
      '구리 및 그 화합물', '염소 및 그 화합물', '불소화물', '석면', '니켈 및 그 화합물', '염화비닐',
      '다이옥신', '페놀 및 그 화합물', '베릴륨 및 그 화합물', '프로필렌옥사이드', '폴리염화비페닐',
      '클로로포름', '포름알데히드', '아세트알데히드', '벤지딘', '1,3-부타디엔', '다환 방향족 탄화수소류',
      '에틸렌옥사이드', '디클로로메탄', '테트라클로로에틸렌', '1,2-디클로로에탄', '에틸벤젠',
      '트리클로로에틸렌', '아크릴로니트릴', '히드라진', '아세트산비닐', '비스(2-에틸헥실)프탈레이트', '디메틸포름아미드'
    ]
  },
  특정대기유해물질: {
    정의: '법 제2조제9호 — 유해성대기감시물질 중 저농도 장기노출로 사람의 건강·동식물 생육에 위해를 끼칠 수 있어 대기 배출 관리가 필요하다고 인정되어 기후에너지환경부령으로 정하는 것',
    목록근거: '시행규칙 제4조가 별표 2로 정한다',
    별표2_항목수: 35,
    목록: [
      '카드뮴 및 그 화합물', '시안화수소', '납 및 그 화합물', '폴리염화비페닐', '크롬 및 그 화합물',
      '비소 및 그 화합물', '수은 및 그 화합물', '프로필렌 옥사이드', '염소 및 염화수소', '불소화물',
      '석면', '니켈 및 그 화합물', '염화비닐', '다이옥신', '페놀 및 그 화합물', '베릴륨 및 그 화합물',
      '벤젠', '사염화탄소', '이황화메틸', '아닐린', '클로로포름', '포름알데히드', '아세트알데히드',
      '벤지딘', '1,3-부타디엔', '다환 방향족 탄화수소류', '에틸렌옥사이드', '디클로로메탄', '스틸렌',
      '테트라클로로에틸렌', '1,2-디클로로에탄', '에틸벤젠', '트리클로로에틸렌', '아크릴로니트릴', '히드라진'
    ]
  },
  휘발성유기화합물: {
    정의: '법 제2조제10호 — 탄화수소류 중 석유화학제품, 유기용제, 그 밖의 물질로서 기후에너지환경부장관이 관계 중앙행정기관의 장과 협의하여 고시하는 것',
    고시: '휘발성유기화합물 지정 고시(환경부고시 제2015-181호) — 관련근거: 법 제2조제10호 및 제44조',
    가목_배출시설_관리대상_수: 37,
    가목_37종: [
      { 명: '아세트알데히드', cas: '75-07-0' }, { 명: '아세틸렌', cas: '74-86-2' },
      { 명: '아세틸렌 디클로라이드', cas: '540-59-0' }, { 명: '아크롤레인', cas: '107-02-8' },
      { 명: '아크릴로니트릴', cas: '107-13-1' }, { 명: '벤젠', cas: '71-43-2' },
      { 명: '1,3-부타디엔', cas: '106-99-0' }, { 명: '부탄', cas: '106-97-8' },
      { 명: '1-부텐·2-부텐', cas: '106-98-9/107-01-7' }, { 명: '사염화탄소', cas: '56-23-5' },
      { 명: '클로로포름', cas: '67-66-3' }, { 명: '사이클로헥산', cas: '110-82-7' },
      { 명: '1,2-디클로로에탄', cas: '107-06-2' }, { 명: '디에틸아민', cas: '109-89-7' },
      { 명: '디메틸아민', cas: '124-40-3' }, { 명: '에틸렌', cas: '74-85-1' },
      { 명: '포름알데히드', cas: '50-00-0' }, { 명: 'n-헥산', cas: '110-54-3' },
      { 명: '이소프로필 알코올', cas: '67-63-0' }, { 명: '메탄올', cas: '67-56-1' },
      { 명: '메틸에틸케톤', cas: '78-93-3' }, { 명: '메틸렌클로라이드', cas: '75-09-2' },
      { 명: 'MTBE', cas: '1634-04-4' }, { 명: '프로필렌', cas: '115-07-1' },
      { 명: '프로필렌옥사이드', cas: '75-56-9' }, { 명: '1,1,1-트리클로로에탄', cas: '71-55-6' },
      { 명: '트리클로로에틸렌', cas: '79-01-6' }, { 명: '휘발유', cas: '86290-81-5' },
      { 명: '납사', cas: '8030-30-6' }, { 명: '원유', cas: '8002-05-9' },
      { 명: '아세트산(초산)', cas: '64-19-7' }, { 명: '에틸벤젠', cas: '100-41-4' },
      { 명: '니트로벤젠', cas: '98-95-3' }, { 명: '톨루엔', cas: '108-88-3' },
      { 명: '테트라클로로에틸렌', cas: '127-18-4' }, { 명: '자일렌', cas: '1330-20-7' },
      { 명: '스틸렌', cas: '100-42-5' }
    ],
    나목_배출시설외_관리대상: '1기압 250℃ 이하에서 최소 비등점을 가지는 유기화합물(탄산 및 그 염류 등 국립환경과학원장이 정하여 공고하는 물질은 제외)',
    나목_면제물질: {
      근거: '도료 함유 휘발성유기화합물의 면제물질 지정에 관한 규정(국립환경과학원예규 제891호, 시행 2025-07-16) 제2조·별표 1',
      정의: '면제물질 — 도료 중 1기압 250℃ 이하에서 최소비등점을 가지는 유기화합물에서 국립환경과학원장이 정하여 제외하는 물질(별표 1). 나목 단서의 "국립환경과학원장이 정하여 공고하는 물질"에 해당한다',
      별표1: [
        { 명: '아세톤(Acetone)', cas: '67-64-1' },
        { 명: '디메틸카보네이트(Dimethyl carbonate)', cas: '616-38-6' },
        { 명: 't-부틸아세테이트(Tert-butylacetate)', cas: '540-88-5' },
        { 명: '2-아미노-2-메틸-1-프로판올(2-amino-2-methyl-1-propanol)', cas: '124-68-5' }
      ],
      예외: '도료 중 휘발성유기화합물의 함유량 산정방법, 용기 표시사항 등에 관한 고시(국립환경과학원고시 제2026-30호, 시행 2026-07-27) 별표 주 4 — 자동차 보수용 도료 중 상도-basecoat용 도료의 휘발성유기화합물 함유량을 산정할 때에는 면제물질을 적용하지 않는다'
    },
    배출시설_범위: '시행령 제45조제1항 — 석유정제·석유화학제품 제조의 제조·저장·출하시설, 저유소 저장·출하시설, 주유소 저장·주유시설, 세탁시설, 그 밖에 기후에너지환경부장관이 고시하는 시설(시설 유형 기준이며 물질 목록과 별개)'
  },
  답변지침: [
    '물질이 별표 1·2 목록에 있는지는 목록 대조 결과(물질별_판정)만 말한다 — 목록에 없으면 "대기오염물질 목록에 없음"이며, 목록에 있는 물질을 없다고 하지 않는다',
    '가목 37종에 없는 물질이라도 나목(1기압 250℃ 이하 비등점 유기화합물)에 해당하면 VOC 관리대상이다 — "VOC 아니다"로 단정하지 않는다',
    '나목_면제물질.별표1 에 있는 물질은 나목 단서에 따라 도료 중 VOC 함유량 산정에서 제외되는 면제물질이다 — 면제 사실과 근거(예규 제891호 별표 1)를 함께 적고, 예외(자동차 보수용 도료 중 상도-basecoat용 도료는 면제물질을 적용하지 않음)도 있으면 함께 적는다',
    '판정값을 문장에 넣을 때 "없음"·"포함" 같은 라벨을 그대로 이어 붙여 "없음하지만"·"포함하지만"처럼 쓰지 않는다 — "목록에 없다", "포함되어 있지 않다", "면제물질로 지정되어 있다"처럼 서술형으로 쓴다',
    '배출시설 설치·배출허용기준·자가측정 조문은 배출시설을 운영하는 사업장에 대한 일반 규정이며, 어떤 물질이 대기오염물질로 지정되었는지의 근거가 아니다',
    '"과거에는 대상이었는데 ○○년 개정으로 제외되었다" 같은 개정 연혁·사유는 이 근거에 없다 — 쓰지 않는다'
  ]
};

/* 물질명·CAS·별칭으로 목록 대조 — 목록은 현행 별표 원문을 그대로 옮긴 것이라 "없음"도 확인된 사실이다 */
const KQ = (x) => String(x == null ? '' : x).replace(/\s+/g, '').replace(/\(.*?\)/g, '');
function inRuleList(list, c) {
  if (!c) return '확인되지 않음';
  const keys = [c.name, c.en, ...(c.aliases || [])].filter(Boolean).map(KQ).filter((k) => k.length >= 2);
  const hasKorean = keys.some((k) => /[가-힣]/.test(k));
  for (const item of list) {
    const it = KQ(item);
    for (const k of keys) {
      if (it === k) return '포함';
      /* "크롬 및 그 화합물"·"메르캅탄류"처럼 물질군으로 열거한 항목 */
      const base = it.replace(/및그화합물$|그화합물$|화합물$|류$/, '');
      if (base.length >= 2 && base === k) return '포함';
    }
  }
  return hasKorean ? '없음' : '확인되지 않음';
}
function inVoc37(c) {
  if (!c) return '확인되지 않음';
  const cas = String(c.cas || '').replace(/\s+/g, '');
  const list = AIR_VOC_FACTS.휘발성유기화합물.가목_37종;
  if (cas && list.some((x) => x.cas.split('/').indexOf(cas) > -1)) return '포함';
  return inRuleList(list.map((x) => x.명), c);
}
/* 물질별 대기·VOC 판정 — 목록 대조 결과와 DB의 환경 표시를 함께 돌려준다 */
const BOIL_LE_250 = { '67-64-1': 56 };   /* 확인된 비등점(℃, 1기압)만 적는다 — 모르면 판단하지 않는다 */
/* 나목 단서의 면제물질(도료 함유 VOC) — 별표 1 원문에서 확인한 4종만 적는다 */
function inExemptList(c) {
  if (!c) return '확인되지 않음';
  const cas = String(c.cas || '').replace(/\s+/g, '');
  const list = AIR_VOC_FACTS.휘발성유기화합물.나목_면제물질.별표1;
  if (cas && list.some((x) => x.cas === cas)) return '면제물질';
  const hit = inRuleList(list.map((x) => x.명), c);
  return hit === '포함' ? '면제물질' : (hit === '없음' ? '아님' : '확인되지 않음');
}
function airVocVerdict(c) {
  if (!c) return null;
  const bp = BOIL_LE_250[String(c.cas || '')];
  const a37 = inVoc37(c);
  const exempt = inExemptList(c);
  /* 나목: 비등점 조건(물리)과 면제물질 지정(법)은 다른 축이다 — 둘 다 적어야 오해가 없다.
     예: 아세톤은 비등점 56℃로 나목의 물리 조건에 해당하지만, 예규 제891호 별표 1의 면제물질이라
     도료 중 VOC 함유량 산정에서는 제외된다(자동차 보수용 상도-basecoat용 도료만 예외). */
  const bpText = bp != null ? `해당(비등점 약 ${bp}℃)` : '';
  let na;
  if (exempt === '면제물질') {
    na = (bpText ? bpText + ', 다만 ' : '') + '나목 단서의 면제물질(예규 제891호 별표 1)로 지정되어 도료 중 VOC 함유량 산정에서는 제외';
  } else if (bp != null) {
    na = bpText;
  } else if (a37 === '포함') {
    na = '판단 불필요(가목 포함)';
  } else {
    na = '비등점이 250℃ 이하이면 해당 — 이번 조회에서 비등점·면제물질 여부가 확인되지 않음';
  }
  let manage;
  if (a37 === '포함') manage = '가목 37종 — VOC 배출시설 관리대상';
  else if (exempt === '면제물질') manage = '가목 37종에 없고, 나목 면제물질로 지정되어 도료 중 VOC 함유량 산정 대상에서는 제외(자동차 보수용 상도-basecoat용 도료는 예외)';
  else if (bp != null) manage = '가목 37종에 없으나 나목(비등점 250℃ 이하)에 해당 — VOC 관리대상';
  else manage = '확인되지 않음(비등점·면제물질 여부 미확인)';
  return {
    명칭: c.name, cas: c.cas || '',
    대기오염물질_별표1: inRuleList(AIR_VOC_FACTS.대기오염물질.목록, c),
    특정대기유해물질_별표2: inRuleList(AIR_VOC_FACTS.특정대기유해물질.목록, c),
    VOC_가목37종: a37,
    VOC_나목: na,
    VOC_나목_면제물질: exempt,
    VOC_관리대상: manage,
    DB_대기표시: c.envFlags ? (c.envFlags.air === 'y' ? '해당' : c.envFlags.air === 'n' ? '비대상' : '확인 필요') : '확인되지 않음'
  };
}

function airVocFacts(q) {
  const nq = String(q || '');
  if (!/대기오염물질|휘발성유기화합물|휘발성\s*유기|\bVOCs?\b|대기환경보전법|대기\s*규제/i.test(nq)) return null;
  return AIR_VOC_FACTS;
}

/* 답변 끝에 고정으로 붙이는 근거 대조표 — 모델 답변이 흔들려도 확인된 목록 결과는 남긴다 */
function airVocVerifiedBlock(c) {
  const a = AIR_VOC_FACTS;
  const v = airVocVerdict(c);
  const name = (c && c.name) || '질문한 물질';
  if (!v) {
    return ['', '### 확인된 사실(근거 대조)',
      `- 대기오염물질: 시행규칙 제2조·별표 1(${a.대기오염물질.별표1_항목수}항목) 대조 — 물질 특정 안 됨`,
      '- 지정 연혁(개정 연도·개정 사유): 이번 DB·법령 조회에서 확인되지 않음'].join('\n');
  }
  return [
    '',
    '### 확인된 사실(근거 대조)',
    `- 대기오염물질: 시행규칙 제2조·별표 1(${a.대기오염물질.별표1_항목수}항목) — ${name} ${v.대기오염물질_별표1}`,
    `- 특정대기유해물질: 시행규칙 제4조·별표 2(${a.특정대기유해물질.별표2_항목수}항목) — ${v.특정대기유해물질_별표2}`,
    `- VOC: 휘발성유기화합물 지정 고시(제2015-181호) 가목 배출시설 관리대상 37종 — ${v.VOC_가목37종} · 나목(1기압 250℃ 이하 비등점 유기화합물) — ${v.VOC_나목}`,
    `- VOC 면제물질: 도료 함유 VOC 면제물질 지정 규정(국립환경과학원예규 제891호) 별표 1 — ${name} ${v.VOC_나목_면제물질}`,
    ...(v.VOC_나목_면제물질 === '면제물질'
      ? [`- 적용 범위: ${a.휘발성유기화합물.나목_면제물질.예외}`]
      : []),
    '- 지정 연혁(개정 연도·개정 사유): 이번 DB·법령 조회에서 확인되지 않음'
  ].join('\n');
}

/* DB가 "대기 비대상"으로 확인한 물질인데 답변이 "대기오염물질 : 해당·지정대상"처럼 반대로 쓰는 줄을 걸러 낸다.
   (사용자 제보의 바로 그 오류: 아세톤을 대기오염물질로 답한 경우) */
function dropContradictingAirClaims(md, c) {
  if (!c || !c.envFlags || c.envFlags.air !== 'n') return { text: String(md || ''), dropped: 0 };
  let dropped = 0;
  const kept = String(md || '').split('\n').filter((line) => {
    const t = line.replace(/\s+/g, ' ');
    const claimsTarget = /대기오염물질[^.\n]{0,14}?(해당|지정\s*대상|규제\s*대상|지정\s*물질)/.test(t);
    const negated = /비대상|아니다|아님|없음|없다|미포함|미해당|제외/.test(t);
    if (claimsTarget && !negated) { dropped += 1; return false; }
    return true;
  });
  return { text: kept.join('\n'), dropped };
}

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
/* 국내 조문 직행 URL (법령 첫 화면이 아니라 해당 조문으로 이동) */
function lawArticlePath(lawName, no) {
  const name = String(lawName || '').replace(/\s+/g, '');
  let art = String(no || '').replace(/\s+/g, '');
  if (!name || !art) return '';
  if (!/^제/.test(art)) art = '제' + art;
  if (!/조$/.test(art)) art = art + '조';
  return 'https://www.law.go.kr/법령/' + encodeURIComponent(name) + '/' + encodeURIComponent(art);
}
/* 조사 선택 — 괄호·CAS·기호로 끝나는 말('톨루엔(108-88-3)')은 마지막 한글 글자로 판정한다.
   (예전에는 마지막 글자가 ')'여서 '은(는)'이 그대로 나왔다) */
function josa(word, withFinal, withoutFinal) {
  const s = String(word == null ? '' : word);
  const hangul = s.match(/[가-힣]/g);
  if (!hangul || !hangul.length) return withoutFinal;
  const ch = hangul[hangul.length - 1].charCodeAt(0);
  return (ch - 0xac00) % 28 > 0 ? withFinal : withoutFinal;
}
/* ---------------------- PSM 제출 대상 확정 목록 ----------------------
   시행령 제43조는 대상을 업종으로 열거하므로 LLM에 맡기면 호출마다 목록이 달라진다(2026-12-11 QA S1).
   data/lawsData.json에 고정한 8개 업종(표준산업분류)과 별표 13 규정량을 코드에서 그대로 주입한다. */
const PSM_Q_RE = /PSM|공정안전관리|공정안전\s*보고서|공정안전자료/i;
const CCA_PLAN_RE = /화학사고\s*예방\s*관리\s*계획서|장외\s*영향\s*평가/;
/* 혼합물·상가작용 질문 판별 */
const MIXTURE_RE = /상가\s*작용|혼합\s*노출|복합\s*노출|시너지|노출\s*기준\s*합|Σ/;
function psmIntent(q) {
  const s = String(q || '');
  return PSM_Q_RE.test(s) && /대상|업종|적용|해당|보유\s*설비|규정\s*량|7대|8개/.test(s);
}
function psmArticle() {
  const law = (LAWS.laws || []).find((l) => l.id === 'osh_d');
  const art = law && (law.articles || []).find((a) => a.no === '제43조');
  return art && (art.targets || []).length ? art : null;
}
function psmMarkdown(art) {
  const rows = (art.targets || []).map((t, i) => `| ${i + 1} | ${t.name} | ${t.code || '—'} | ${t.note || ''} |`);
  const qty = (art.quantities || []).slice(0, 14)
    .map((q) => `${q.name} ${q.limit.replace(/제조·취급·저장 /, '')}`).join(' · ');
  return [
    '',
    '### PSM 제출 대상 업종 — 산업안전보건법 시행령 제43조 (확정 목록)',
    '',
    '| 번호 | 업종 | 표준산업분류 | 비고 |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    '- 위 8개 업종에 해당하는 사업장은 **보유설비 전체**가 공정안전보고서 제출 대상입니다(제43조제1항).',
    '- 그 밖의 사업장은 별표 13의 유해·위험물질을 **규정량 이상** 제조·취급·저장하는 설비와 그 운영 관련 공정설비가 대상입니다.',
    `- 별표 13 주요 규정량: ${qty}`,
    '- 두 종류 이상 물질을 취급하면 물질별 (하루 최대량 ÷ 규정량)을 합산한 값 R이 1 이상일 때 대상입니다(R = C1/T1 + C2/T2 + … + Cn/Tn, 별표 13 비고 7).',
    '- 제외 설비: 원자력 설비, 군사시설, 사업장 내 직접 사용하는 난방용 연료 저장·사용설비, 도매·소매시설, 차량 등 운송설비, LPG 충전·저장시설, 도시가스 공급시설(제43조제2항).',
    '- 위 목록은 data/lawsData.json에 고정한 법령 원문(2026-12-08 시행본) 기준입니다.',
    ''
  ].join('\n');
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

/* ------------------------------ CAS 번호 ------------------------------ */
const CAS_SOURCE = '\\d{2,7}-\\d{2}-\\d';
const CAS_EXACT = new RegExp('^' + CAS_SOURCE + '$');

/** 질문에서 CAS 번호만 추출한다. 숫자에 붙은 조각(예: 010-1234-5678)은 제외. */
function casNumbers(q) {
  const s = String(q || '');
  const re = new RegExp(CAS_SOURCE, 'g');
  const out = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    const before = s[m.index - 1] || '';
    const after = s[m.index + m[0].length] || '';
    if (/[0-9]/.test(before) || /[0-9]/.test(after)) continue;
    if (out.indexOf(m[0]) === -1) out.push(m[0]);
  }
  return out;
}

/** CAS 검증숫자(마지막 자리) 확인 — 형식이 맞는 CAS만 물질로 취급한다. */
function casChecksumOk(cas) {
  const m = String(cas || '').match(new RegExp('^(\\d{2,7})-(\\d{2})-(\\d)$'));
  if (!m) return false;
  const digits = (m[1] + m[2]).split('').reverse();
  const sum = digits.reduce((a, d, i) => a + Number(d) * (i + 1), 0);
  return sum % 10 === Number(m[3]);
}

/* --------------------------------- 색인 ---------------------------------- */
const LAW_BY_ID = {};
LAWS.laws.forEach((l) => { LAW_BY_ID[l.id] = l; });
const LAW_BY_NAME = {};
LAWS.laws.forEach((l) => { LAW_BY_NAME[norm(l.name)] = l; LAW_BY_NAME[norm(l.short)] = l; (l.keywords || []).forEach((k) => { if (k) LAW_BY_NAME[norm(k)] = l; }); });

/* -------------------- 법령명 직접 지칭 · 법령 관계 질문 --------------------
   '근로기준법과 산업안전보건법의 관계'처럼 법령 이름을 직접 부르는 질문은 그 법령의 조문만 근거로 삼는다.
   다른 법령이 본문에서 그 이름을 인용만 한 조문(도시가스사업법 제29조의 "산업안전보건법 제17조에 따라…",
   산업안전보건법 시행규칙 제201조의 "산업안전보건법 제130조…")은 그 질문의 근거가 아니다. */
const EXTRA_LAW_NAMES = [
  '근로기준법', '근로기준법 시행령', '근로기준법 시행규칙', '산업재해보상보험법',
  '민법', '노동조합 및 노동관계조정법', '기간제 및 단시간근로자 보호 등에 관한 법률'
];
const NAMED_LAW_INDEX = [];
LAWS.laws.forEach((l) => {
  NAMED_LAW_INDEX.push({ key: norm(l.name), name: l.name, law: l });
  /* 약칭(화관법·중처법·산안법)도 법령 지칭으로 본다 — 3자 이상만 */
  if (l.short && l.short !== l.name && norm(l.short).length >= 3) NAMED_LAW_INDEX.push({ key: norm(l.short), name: l.name, law: l });
});
EXTRA_LAW_NAMES.forEach((n) => NAMED_LAW_INDEX.push({ key: norm(n), name: n, law: null }));
NAMED_LAW_INDEX.splice(0, NAMED_LAW_INDEX.length,
  ...uniqBy(NAMED_LAW_INDEX.slice().sort((a, b) => b.key.length - a.key.length), (x) => x.key));

/* 법령 이름에서 '시행령·시행규칙'을 뗀 가족 키 — 같은 법의 하위 법령은 같은 가족으로 본다 */
function lawFamily(name) {
  return norm(name).replace(/(시행령|시행규칙|시행세칙)$/, '');
}
const LAW_NAME_KEYS = new Set(NAMED_LAW_INDEX.map((x) => x.key));

/* 질문에 직접 적힌 법령 이름 — 긴 이름을 먼저 대조하고 겹친 구간은 지워 이중 계수하지 않는다
   ('산업안전보건법 시행령' 질문에서 '산업안전보건법'이 또 잡히지 않게). */
function namedLawsIn(q) {
  let masked = norm(q);
  const out = [];
  for (const e of NAMED_LAW_INDEX) {
    if (masked.indexOf(e.key) < 0) continue;
    if (!out.some((x) => x.name === e.name)) out.push(e);
    let m = masked;
    let idx = m.indexOf(e.key);
    while (idx > -1) {
      m = m.slice(0, idx) + '\u0000'.repeat(e.key.length) + m.slice(idx + e.key.length);
      idx = m.indexOf(e.key);
    }
    masked = m;
  }
  return out;
}

/* 개념·관계 질문 — '수치·배수별 기준' 표를 만들 질문이 아니라 법령 사이의 관계를 설명할 질문 */
const RELATION_RE = /관계|차이|구분|비교|일반법|특별법|상위\s*법|우선\s*적용|연계|어떻게\s*다른/;
/* 법령의 성격 — 개념 질문에서 '일반법·특별법' 자리를 설명할 때만 쓴다(조문 근거는 따로 붙인다) */
const LAW_ROLES = {
  '근로기준법': '근로조건의 최저기준을 정하는 일반법',
  '산업안전보건법': '산업 안전·보건에 관한 기준과 사업주의 책임을 정하는 특별법',
  '산업안전보건기준에 관한 규칙': '산업안전보건법이 위임한 안전·보건 조치의 세부 기술기준',
  '중대재해 처벌 등에 관한 법률': '중대재해 발생 시 경영책임자 등의 의무와 처벌을 정하는 특별법',
  '화학물질관리법': '화학물질의 안전관리와 화학사고 예방을 정하는 특별법',
  '위험물안전관리법': '위험물의 저장·취급 시설기준과 안전관리를 정하는 특별법'
};
/* law.go.kr 실시간 조회가 실패해도 관계 설명의 뼈대가 남도록, 2026-12-10 현행 본문에서 직접 확인한 인용 조문만 적어 둔다 */
const RELATION_SEED = [
  {
    law: '근로기준법',
    articles: [
      { no: '제1조', title: '목적', text: '제1조(목적) 이 법은 헌법에 따라 근로조건의 기준을 정함으로써 근로자의 기본적 생활을 보장, 향상시키며 균형 있는 국민경제의 발전을 꾀하는 것을 목적으로 한다.' },
      { no: '제3조', title: '근로조건의 기준', text: '제3조(근로조건의 기준) 이 법에서 정하는 근로조건은 최저기준이므로 근로 관계 당사자는 이 기준을 이유로 근로조건을 낮출 수 없다.' },
      { no: '제76조', title: '안전과 보건', text: '제76조(안전과 보건) 근로자의 안전과 보건에 관하여는 「산업안전보건법」에서 정하는 바에 따른다.' }
    ]
  },
  {
    law: '산업안전보건법',
    articles: [
      { no: '제1조', title: '목적', text: '제1조(목적) 이 법은 산업 안전 및 보건에 관한 기준을 확립하고 그 책임의 소재를 명확하게 하여 산업재해를 예방하고 쾌적한 작업환경을 조성함으로써 노무를 제공하는 사람의 안전 및 보건을 유지·증진함을 목적으로 한다.' },
      { no: '제3조', title: '적용 범위', text: '제3조(적용 범위) 이 법은 모든 사업에 적용한다. 다만, 유해·위험의 정도, 사업의 종류, 사업장의 상시근로자 수 등을 고려하여 대통령령으로 정하는 종류의 사업 또는 사업장에는 이 법의 전부 또는 일부를 적용하지 아니할 수 있다.' },
      { no: '제28조', title: '다른 법률의 준용', text: '제28조(다른 법률의 준용) 안전보건관리규정에 관하여 이 법에서 규정한 것을 제외하고는 그 성질에 반하지 아니하는 범위에서 「근로기준법」 중 취업규칙에 관한 규정을 준용한다.' }
    ]
  }
];
function relationSeedFor(lawName) {
  return RELATION_SEED.find((s) => norm(s.law) === norm(lawName)) || null;
}

/* 화학식(NaOH·H2SO4·NO2/N2O4 …)은 '/'로 나눠 각각을 별칭처럼 색인한다. */
const ASCII_KEY = /^[a-z0-9]+$/;
function formulaParts(f) {
  return String(f || '').split('/').map((x) => x.trim()).filter(Boolean);
}

const CHEM_INDEX = [];
CHEM.substances.forEach((s) => {
  const keys = [s.ko, s.en, s.cas, ...formulaParts(s.formula), ...(s.aliases || [])].filter(Boolean);
  const seenKeys = new Set();
  keys.forEach((k) => {
    const nk = norm(k);
    if (!nk || seenKeys.has(nk)) return;
    seenKeys.add(nk);
    CHEM_INDEX.push({ key: nk, raw: String(k), s });
  });
});

/* HSE 어휘 색인 — 질문의 한 단어가 HSE 영역에서 쓰이는 말인지 판단한다.
   '오늘·날씨' 같은 일반어를 법령 본문검색 검색어로 쓰거나 근거 카드의 연결고리로 인정하던 문제를 막는다. */
const DOMAIN_VOCAB = (() => {
  const parts = [];
  (LAWS.laws || []).forEach((l) => {
    parts.push(l.name || '', l.short || '', l.summary || '');
    (l.articles || []).forEach((a) => parts.push(a.title || '', a.point || '', a.target || '', (a.tags || []).join(' ')));
  });
  (LAWS.topics || []).forEach((t) => {
    parts.push(t.label || '', t.headline || '', (t.keywords || []).join(' '), (t.summary || []).join(' '));
  });
  (LAWS.intl || []).forEach((x) => parts.push(String((x && (x.name || x.title)) || '')));
  (KOSHA.guides || []).forEach((g) => parts.push(g.name || ''));
  (CHEM.substances || []).forEach((s) => parts.push(s.ko || '', s.en || '', (s.aliases || []).join(' ')));
  (PST.terms || []).forEach((t) => parts.push(t.label || '', (t.aliases || []).join(' '), t.definition || ''));
  (HSE.briefings || []).forEach((b) => parts.push(b.title || '', b.category || '', (b.tags || []).join(' ')));
  (HSE.recentAccidents || []).forEach((a) => parts.push(a.title || '', a.type || '', a.industry || ''));
  (HSE.lessons || []).forEach((x) => parts.push(x.title || '', (x.tags || []).join(' ')));
  return norm(parts.join(' '));
})();

/** 이 말이 HSE 법령·기술기준·물질에서 실제로 쓰이는 말인가 */
function inDomainVocab(term) {
  const n = norm(term);
  return n.length >= 2 && DOMAIN_VOCAB.indexOf(n) > -1;
}

/* HSE 질문의 검색어로 쓰면 안 되는 말 — 시간·날씨·지명처럼 법령 본문에 우연히 들어 있는 일반어.
   (이 말로 law.go.kr 본문검색을 걸면 「국가보훈 기본법」 같은 무관한 법령이 결과로 온다) */
const NON_DOMAIN = new Set([
  '오늘', '어제', '내일', '모레', '지금', '오전', '오후', '아침', '저녁', '점심', '날짜', '요일', '시간',
  '날씨', '기온', '강수', '비', '눈', '바람', '습도', '미세먼지', '초미세먼지', '황사', '대기질',
  '서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '제주', '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남',
  '뭐', '뭐야', '어때', '어떄', '얼마', '누구', '언제', '어디'
]);

/** 실시간 법령 본문검색 검색어로 쓸 수 있는 말인가 */
function isLiveQueryTerm(term) {
  const n = norm(term);
  return n.length >= 2 && !NON_DOMAIN.has(n) && inDomainVocab(n);
}

/* 근거 카드 관련도 판정 — 질문 핵심어와 겹치지 않는 조문은 근거에서 뺀다.
   (법령 본문검색이 '오늘' 같은 흔한 말에 걸려 「국가보훈 기본법」을 끌어오던 문제) */
function legalCoreTerms(terms) {
  const out = [];
  (terms || []).forEach((t) => {
    const n = norm(t);
    if (n.length < 2 || STOP.has(n) || WEAK.has(n)) return;
    if (out.indexOf(n) === -1) out.push(n);
  });
  return out;
}

/** 2글자 일반어(오늘·서울·날씨)는 근거 연결고리로 인정하지 않는다 — 2글자여도 석면·조도·소음 같은 HSE 말은 인정 */
function isSpecificTerm(n) {
  if (!n || n.length < 2) return false;
  return !NON_DOMAIN.has(n);
}

function legalCardRelevant(r, ctx) {
  const core = (ctx && ctx.core) || [];
  if (!core.length) return true;
  /* 주제 요약·용어 사전 큐레이션(검색어 매칭 표시가 없는 것)은 그 주제의 근거이므로 그대로 둔다 */
  if (r.source === 'curation' && !(r.matched && r.matched.length)) return true;
  if (ctx.namedFams && ctx.namedFams.has(lawFamily(r.law))) return true;
  const titleN = norm(r.title);
  const bodyN = norm([r.title, r.point, r.note, r.target].join(' '));
  const matchedN = (r.matched || []).map(norm);
  return core.some((t) => {
    if (!isSpecificTerm(t)) return false;
    if (titleN.indexOf(t) > -1) return true;
    if (matchedN.indexOf(t) > -1) return true;
    /* 본문만 걸린 경우 — HSE 어휘에 있는 말만(‘오늘’처럼 흔한 말은 제목에 있을 때만) */
    return inDomainVocab(t) && bodyN.indexOf(t) > -1;
  });
}

/* ------------------ 물질 중심 질의의 근거 카드 구분 (PR #19) ------------------
   2026-12-14 제보: "아세톤은 대기오염물질이 아닌데 왜 …" 질의에 화관법 유해화학물질 의무 조문 6건이,
   "톨루엔은 대기오염물질이야?" 질의에 물환경보전법 개선명령이 '근거 법령(의무)' 카드로 열렸다.
   원인은 모든 legal 조문을 basis '의무'로 내려보내고, 물질이 비대상인 법령과 질문 영역 밖 매체
   (대기 질의의 물환경) 조문을 거르지 않은 것이다.
   → ① 물질이 비대상인 법령의 의무 조문은 근거에서 빼고(그 법령을 직접 지목했을 때만 '참고'로 내림),
     ② 배출허용기준·자가측정 같은 시설 일반 규정과 정의·목록 조항은 '참고'로 내리며,
     ③ 물질이 실제로 해당하는 규제(위험물·MSDS·작업환경측정·특수건강진단)를 의무 근거로 세운다.
   일반 법령·제도 질문(방유제·PSM 등)은 물질이 잡히지 않아 이 함수를 거치지 않는다(회귀 없음). */
const LAW_KIND_RULES = [
  ['cca', /^화학물질관리법/],
  ['air', /^대기환경보전법/],
  ['water', /^물환경보전법/],
  ['waste', /^폐기물관리법/],
  ['hazmat', /^위험물안전관리법/],
  ['osh', /^산업안전보건법|^산업안전보건기준에관한규칙/],
  ['kreach', /^화학물질의등록및평가/]
];
function lawKindOf(name) {
  const n = String(name || '').replace(/\s+/g, '');
  for (const [k, re] of LAW_KIND_RULES) if (re.test(n)) return k;
  return '';
}
/* 대기오염물질·VOC 지정 질의에 근거가 될 수 있는 법령군 — 나머지는 그 질문의 근거가 아니다 */
const AIR_Q_LAW_KINDS = new Set(['air', 'cca', 'osh', 'hazmat', 'kreach']);
/* 질문이 다루는 매체 — 대기 질의에 물환경·폐기물 조문이 섞이지 않게 한다 */
function mediaScopeOf(q, named) {
  const hay = norm(q) + ' ' + (named || []).map((x) => norm(x.name)).join(' ');
  const air = /대기|vocs?|휘발성유기|미세먼지|배출가스/.test(hay);
  const water = /수질|폐수|물환경|방류수/.test(hay);
  const waste = /폐기물/.test(hay);
  return { air, water, waste, airOnly: air && !water && !waste, waterOnly: water && !air && !waste };
}

/* 근거 조문을 물질의 실제 규제 범위에 맞춰 다시 나눈다 — 반환값의 legal 을 그대로 응답에 쓴다 */
function scopeSubstanceLegal(legal, ctx) {
  const chems = (ctx && ctx.chems) || [];
  const c = chems[0];
  if (!c) return { legal, removed: 0, demoted: 0, added: 0, refCount: 0 };
  const q = String((ctx && ctx.q) || '');
  const named = (ctx && ctx.named) || [];
  const namedKinds = new Set(named.map((n) => lawKindOf(n.name)).filter(Boolean));

  const h = c.hwaryung || {};
  const san = c.sanan || {};
  /* KReACH·PubChem 실시간 조회는 '확인되지 않음'이지 '비대상'이 아니다 — 그때는 아무것도 빼지 않는다 */
  const known = c.source !== 'pubchem' && h.unknown !== true && san.unknown !== true;
  const ccaPay = known && (h.toxic === true || h.accident === true);
  const oshPay = known && san.managed === true;
  /* 위험물법 적용 여부 — 고압가스(위험물법 대상 아님)·지정수량 미기재 항목은 위험물 조문으로 연결하지 않는다 */
  const hazmatPay = !!(c.dangerous && c.dangerous.qty
    && !/^[-–—]$/.test(String(c.dangerous.qty).trim())
    && !/고압가스/.test(String(c.dangerous.cls || '')));
  const airQ = !!airVocFacts(q);
  const verdict = airVocVerdict(c) || {};
  const airPay = verdict.대기오염물질_별표1 === '포함' || verdict.특정대기유해물질_별표2 === '포함';
  const media = mediaScopeOf(q, named);
  /* 물질의 규제 내용을 묻는 질문인가 — 누출 대응 절차 같은 현장 대응 질문에는 해당 규제 조문을 더하지 않는다 */
  const regQ = airQ || /규제|지정|대상|노출|msds|물질안전|취급|기준|유해|독성|분류|금지|허가|등록|함량|고시|시행일|법령|조문|의무/.test(norm(q));

  let removed = 0;
  let demoted = 0;
  let rows = [];
  legal.forEach((r) => {
    const kind = lawKindOf(r.law);
    /* ① 물질이 비대상인 법령의 의무 조문은 근거가 아니다 */
    if (kind === 'cca' && known && !ccaPay) {
      if (namedKinds.has('cca')) { demoted++; rows.push(Object.assign({}, r, { basis: '참고' })); }
      else removed++;
      return;
    }
    /* ② 질문 영역 밖 매체 조문 — '배출허용기준' 같은 공통 키워드로만 끌려온 것 */
    const offMedia = (media.airOnly && (kind === 'water' || kind === 'waste'))
      || (media.waterOnly && (kind === 'air' || kind === 'waste'));
    if (offMedia) {
      if (namedKinds.has(kind)) { demoted++; rows.push(Object.assign({}, r, { basis: '참고' })); }
      else removed++;
      return;
    }
    /* ③ 대기오염물질·VOC 지정 질의에서 그 물질이 대기오염물질이 아니면 배출시설 일반 규정은 참고 */
    if (airQ && kind === 'air' && !airPay) {
      demoted++;
      rows.push(Object.assign({}, r, { basis: '참고' }));
      return;
    }
    /* ④ 대기오염물질·VOC 지정 질의에 시설 허가류(통합환경법·소방·전기 등)가 섞이지 않게 —
       그 조문은 어떤 물질이 지정되었는지와 무관하다 */
    if (airQ && !AIR_Q_LAW_KINDS.has(kind)) { removed++; return; }
    rows.push(Object.assign({}, r, { basis: r.basis || '의무' }));
  });

  const have = new Set(rows.map((r) => norm(r.law) + '|' + norm(r.article)));
  const push = (row) => {
    const key = norm(row.law) + '|' + norm(row.article);
    if (have.has(key)) return false;
    have.add(key);
    rows.push(row);
    return true;
  };
  /* 조문 본문은 lawsData에 있는 것만 쓴다 — 제목·요지를 새로 만들지 않는다 */
  const addArticle = (lawName, no) => {
    const law = lawOf(lawName);
    const art = articleOf(law, no);
    if (!law || !art) return false;
    return push({
      law: law.name, lawShort: law.short || law.name, article: art.no, title: art.title,
      point: art.point, target: art.target || '', period: art.period || '', note: '', figures: [],
      url: art.url || lawArticlePath(law.name, art.no) || law.url || LAW_HOME, basis: '의무', source: 'curation'
    });
  };

  /* ③-보완: 물질이 실제로 해당하는 규제를 의무 근거로 세운다 — 비대상 조문을 뺀 자리에 정확한 근거가 남게.
     대기 지정 질의는 대기법 조문이 그 역할을 하므로 화관법 취급기준을 겹쳐 넣지 않는다. */
  let added = 0;
  if (!regQ) return { legal: rows, removed, demoted, added: 0, refCount: rows.filter((r) => r.basis === '참고').length };
  if (!airQ && ccaPay && addArticle('화학물질관리법', '제13조')) added++;
  if (hazmatPay && addArticle('위험물안전관리법', '제5조')) added++;
  if (oshPay) ['제110조', '제125조', '제130조'].forEach((no) => { if (addArticle('산업안전보건법', no)) added++; });

  /* 대기오염물질·VOC 지정 질의에는 판정 근거(별표 1·2 목록)를 '참고'로 세운다 */
  if (airQ) {
    const a = AIR_VOC_FACTS;
    const mark = (v) => (v === '포함' ? '포함' : v === '없음' ? '없음' : '확인되지 않음');
    const addRef = (lawName, no, title, point) => push({
      law: lawName, lawShort: lawName, article: no, title, point, target: '', period: '', note: '', figures: [],
      url: lawArticlePath(lawName, no) || LAW_HOME, basis: '참고', source: 'law.go.kr'
    });
    addRef('대기환경보전법 시행규칙', '제2조', '대기오염물질(별표 1)',
      `시행규칙 제2조가 별표 1로 대기오염물질을 정합니다(현행 ${a.대기오염물질.별표1_항목수}항목). ${c.name} — ${mark(verdict.대기오염물질_별표1)}`);
    addRef('대기환경보전법 시행규칙', '제4조', '특정대기유해물질(별표 2)',
      `시행규칙 제4조가 별표 2로 특정대기유해물질을 정합니다(현행 ${a.특정대기유해물질.별표2_항목수}항목). ${c.name} — ${mark(verdict.특정대기유해물질_별표2)}`);
  }

  /* 카드 순서: ① 질문 영역의 법령(대기·화관법) → ② 위험물법 → ③ 산안법 → ④ 그 밖의 의무 →
     ⑤ 목록·정의 조항 → ⑥ 시설 일반 규정. 대기 지정 질의는 의무 6건·참고 2건으로 제한해
     근거 대조(별표 목록)가 카드에서 밀려나지 않게 한다. (정렬은 안정 정렬) */
  const rank = (r) => {
    if (r.basis !== '참고') {
      const k = lawKindOf(r.law);
      /* 질문이 법령을 직접 지목했으면 그 법령 조문이 가장 앞이다 */
      if (k && namedKinds.has(k)) return -1;
      if (k === 'air' || k === 'cca') return 0;
      if (k === 'hazmat') return 1;
      if (k === 'osh') return 2;
      return 3;
    }
    return r.source === 'law.go.kr' ? 4 : 5;
  };
  rows.sort((x, y) => rank(x) - rank(y));
  /* 카드 수: 대기 지정 질의는 의무 6・참고 2, 비대상 법령을 '참고'로 내린 경우에는 의무 4・참고 4 */
  if (airQ) {
    rows = rows.filter((r) => r.basis !== '참고').slice(0, 6)
      .concat(rows.filter((r) => r.basis === '참고').slice(0, 2));
  } else if (demoted > 0) {
    rows = rows.filter((r) => r.basis !== '참고').slice(0, 4)
      .concat(rows.filter((r) => r.basis === '참고').slice(0, 4));
  }
  return { legal: rows, removed, demoted, added, refCount: rows.filter((r) => r.basis === '참고').length };
}

/* 질문에서 빼야 하는 조사·어미·요청 표현 — 검색어로 쓰면 엉뚱한 조문에 걸린다. */
const STOP = new Set([
  '알려', '알려줘', '알려주세요', '알려주십시오', '설명', '설명해', '설명해줘', '설명해주세요', '정리', '정리해', '정리해줘', '정리해주세요',
  '무엇', '무엇인가요', '무엇인지', '뭔가요', '뭐', '뭐야', '뭡니까', '이란', '이라는', '란', '대해', '대해서', '대하여', '대한', '관해', '관해서', '관하여', '관한',
  '관련', '관련해', '관련해서', '관련된', '궁금', '궁금해', '궁금해요', '궁금합니다', '질문', '질문입니다', '좀', '그리고', '또', '및', '등', '등등', '더',
  '어떻게', '어떤', '어디', '언제', '왜', '있나요', '있어', '있습니까', '인가요', '인지', '되나요', '될까요', '해야', '하는', '하는지', '하나요',
  '현재', '최근', '일반', '일반적인', '기본', '기본적인', '간단', '간단히', '자세', '자세히', '핵심', '주요', '내용', '사항', '경우', '때', '시', '사용', '사용시', '이용', '이용시',
  '번호', '화학물질', '법규', '법령', '규정', '조문', '조회', '확인', '검색', '요청', '부탁', '도와', '도와줘', '도움', '정보', '자료', '정도', '부분',
  'kosha', 'guide', '가이드', '기술지침', '권고'
]);
/* 일반어 — 단독으로는 조문·지침을 매칭하지 않는다. */
const WEAK = new Set(['안전', '관리', '검사', '점검', '기준', '조치', '작업', '사업', '위험', '보건', '산업', '설비', '시설', '의무', '규정', '법령', '법', '주기', '화학', '물질', '사고', '허가', '신고', '교육', '설치', '운영', '사용', '작성', '실시', '대상', '개선', '대책', '검토', '장비', '공정', '절차', '현장',
  /* 일반 복합어 — '안전관리'가 '안전관리자·안전관리전문기관'을 끌어오지 않게 한다 */
  '안전관리', '안전보건관리', '안전보건', '안전대책', '관리계획', '안전관리계획', '안전보건관리계획', '보건관리', '안전보건조치', '안전보건활동']);
/* 조사·어미가 붙은 토큰에서 떼어낸다. 한 글자 조사는 어간이 2자 이상 남을 때만 뗀다. */
const TAIL = /(으로서|으로써|에서는|에게서|에대해서|대해서|대하여|대한|관해서|관하여|관한|이라고|라는|이란|이며|인지|에서|에게|부터|까지|보다|처럼|하고|으로|은|는|이|가|을|를|의|에|와|과|로|만|도|랑|란)$/;
/* 조사로 오인하면 안 되는 단어(평가·온도 등) */
const PROTECT = new Set(['위험성평가', '노출평가', '리스크평가', '영향평가', '안전성평가', '유해성평가', '위해성평가', '자가평가', '정기평가', '최초평가', '수시평가', '종합평가', '성과평가', '공정위험성평가', '환경평가', '적합성평가', '위험평가', '평가']);

const SYN = {
  psv: ['안전밸브', '파열판', 'psv', '릴리프', '압력방출'],
  안전변: ['안전밸브'],
  산안법: ['산업안전보건법'],
  산업안전보건법: ['산안법', '산업안전보건기준에 관한 규칙'],
  화관법: ['화학물질관리법'],
  화평법: ['화학물질의 등록 및 평가 등에 관한 법률'],
  중처법: ['중대재해 처벌 등에 관한 법률', '중대재해'],
  msds: ['물질안전보건자료', 'msds', 'sds'],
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
  안전작업허가서: ['안전작업허가', '작업허가', '작업허가서'],
  물질안전보건자료: ['msds', 'sds', '물질안전보건자료'],
  안전작업허가: ['안전작업허가서', '작업허가', '작업허가서'],
  작업허가서: ['작업허가', '안전작업허가'],
  작업허가: ['안전작업허가', '작업허가서', '화기허가'],
  화기허가: ['화기작업', '안전작업허가'],
  출입허가: ['밀폐공간', '안전작업허가'],
  석면: ['석면안전관리법', '석면'],
  소음: ['소음·진동', '소음'],
  조도: ['조명', '조도'],
  환기: ['환기설비'],
  전기: ['전기안전관리법', '감전'],
  보일러: ['압력용기', '보일러'],
  /* 실무 약칭 — 법령은 '관리대상 유해물질'·'허가대상 유해물질'로 적는다 */
  관리대상물질: ['관리대상 유해물질', '관리대상유해물질', '특별관리물질'],
  관리대상유해물질: ['관리대상물질', '관리대상 유해물질', '특별관리물질'],
  허가대상물질: ['허가대상 유해물질', '허가대상유해물질'],
  허가대상유해물질: ['허가대상물질', '허가대상 유해물질'],
  유독물질: ['인체등유해성물질', '유해화학물질'],
  인체등유해성물질: ['유독물질', '유해화학물질'],
  특검: ['특수건강진단'],
  /* 건강진단 — 법령은 '특수건강진단·일반건강진단·배치전건강진단'으로 적고 현장은 '특수검진·배치전검진'이라 부른다 */
  특수검진: ['특수건강진단', '배치전건강진단', '수시건강진단', '임시건강진단', '건강진단'],
  특수건강진단: ['특수검진', '특검', '배치전건강진단', '수시건강진단', '건강진단'],
  배치전검진: ['배치전건강진단', '특수건강진단'],
  수시검진: ['수시건강진단', '특수건강진단'],
  임시검진: ['임시건강진단', '특수건강진단'],
  일반검진: ['일반건강진단', '건강진단', '건강검진'],
  일반건강진단: ['일반검진', '건강진단', '건강검진'],
  건강검진: ['일반건강진단', '건강진단', '일반검진'],
  건강진단: ['특수건강진단', '일반건강진단', '배치전건강진단', '수시건강진단', '건강검진'],
  /* '근로자 건강 상담' — 법령은 '사후관리'·'건강관리'로 적는다 */
  건강상담: ['사후관리', '건강진단', '건강관리', '근로자건강센터', '산업보건의'],
  상담: ['건강상담', '사후관리', '건강관리'],
  사후관리: ['건강진단', '건강상담', '건강관리'],
  근로자건강센터: ['건강상담', '건강관리'],
  산업보건의: ['건강관리', '건강상담'],
  건강: ['건강진단', '건강관리', '건강상담'],
  /* 기타 현장 약칭 */
  작업측정: ['작업환경측정'],
  근골: ['근골격계', '근골격계질환'],
  근골격계: ['근골격계질환', '근골격계부담작업'],
  국소배기: ['국소배기장치', '환기'],
  밀폐: ['밀폐공간', '산소결핍'],
  방독마스크: ['호흡보호구', '보호구'],
  방진마스크: ['호흡보호구', '보호구'],
  /* 실무에서는 '단기간 작업'이라 부르지만 법령 용어는 '단시간작업'이다 */
  단기간작업: ['단시간작업', '단기간', '단시간'],
  단기간: ['단시간', '단시간작업', '단기간작업'],
  단시간작업: ['단기간작업', '단기간', '단시간'],
  단시간: ['단기간', '단기간작업', '단시간작업'],
  중대법: ['중대재해처벌법', '중대재해 처벌 등에 관한 법률'],
  /* 도급·협력업체 — 법령은 도급인·수급인·관계수급인으로 적는다 */
  도급업체: ['도급', '도급인', '수급인', '관계수급인', '적격수급인', '안전보건총괄책임자', '협력업체', '하도급', 'contractor'],
  협력업체: ['도급', '도급인', '수급인', '관계수급인', '안전보건총괄책임자', '도급업체', '하도급'],
  외주업체: ['도급', '도급인', '수급인', '하도급', '도급업체'],
  외주: ['도급', '도급인', '수급인', '하도급'],
  하청: ['도급', '하도급', '수급인', '하수급인', '도급인'],
  하도급: ['도급', '수급인', '하수급인', '도급인'],
  도급: ['도급인', '수급인', '관계수급인', '적격수급인', '안전보건총괄책임자'],
  수급인: ['도급', '도급인', '관계수급인', '적격수급인', '안전보건총괄책임자']
};

/* 한국어 복합명사 띄어쓰기 무시 — 붙여 쓴 말도 띄어 쓴 검색어와 같은 토큰을 갖게 한다.
   (단기간작업 → 단기간 + 단기간작업) */
const KO_TAILS = ['작업', '관리', '검사', '점검', '설비', '기준', '물질', '허가', '신고', '교육', '측정', '진단', '보호구', '장치', '시설',
  '공사', '운반', '하역', '해체', '철거', '굴착', '비계', '전기', '가스', '소방', '화재', '폭발', '누출', '중독', '질식', '감전', '추락', '끼임',
  '설치', '운영', '사용', '제조', '저장', '보관', '처리', '평가', '계획', '기록', '표지', '경고', '방호', '환기', '배기', '조명', '조도', '소음',
  '분진', '석면', '압력', '안전', '보건', '대상', '약품', '용기', '배관', '밸브', '화학', '독성', '노출', '건강', '재해', '사고', '대응', '대피',
  '비상', '훈련', '기계', '공구', '현장', '공정', '배출', '폐기'];

function koCompoundHeads(t) {
  const s = String(t || '');
  if (!/^[가-힣]{5,}$/.test(s)) return [];
  for (const tail of KO_TAILS) {
    const head = s.slice(0, s.length - tail.length);
    if (s.endsWith(tail) && head.length >= 3) return [head];
  }
  return [];
}

function tokenize(q) {
  const raw = String(q || '').toLowerCase()
    .replace(/[^0-9a-z가-힣ㄱ-ㅎ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const out = [];
  raw.forEach((t) => {
    let w = t;
    if (!PROTECT.has(w)) {
      for (let i = 0; i < 2; i++) {
        const nw = w.replace(TAIL, '');
        if (nw === w) break;
        if (nw.length < 2) break;
        w = nw;
      }
    }
    if (!w) return;
    if (/^\d+$/.test(w)) return;                 // CAS 조각·숫자만 남은 토큰
    if (STOP.has(w)) return;
    if (w.length < 2 && !/^(psv|prv|psm|msds|cctv|twa|sts|sif|loto|kosha|epa|osha|cas|co|no|hf)$/.test(w)) return;
    if (out.indexOf(w) === -1) out.push(w);
    /* 붙여 쓴 복합명사는 머리말과 꼬리말을 모두 토큰으로 넣어 '단기간작업'과 '단기간 작업'이 같은 토큰을 갖게 한다 */
    const splitHead = koCompoundHeads(w)[0];
    if (splitHead) {
      if (out.indexOf(splitHead) === -1) out.push(splitHead);
      const tail = w.slice(splitHead.length);
      if (tail.length >= 2 && out.indexOf(tail) === -1) out.push(tail);
    }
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

/* --------------------- 건강진단·건강상담 개념 --------------------- */
/* 법령 원문은 '특수건강진단·일반건강진단·사후관리'로 적고 현장은 '특수검진·배치전검진·건강상담'이라 부른다.
   약칭만으로는 조문이 잡히지 않으므로, 개념별 직접 조문을 정해 앞세우고 실시간 검색어도 이에 맞춰 준다.
   (조문은 data/lawsData.json에 있는 것만 쓰고, 없는 것은 /api/law-search 실시간 결과가 채운다) */
const HEALTH_CONCEPTS = [
  {
    /* 특수검진·배치전검진·수시검진·임시검진 → 특수건강진단 (산안법 제130조, 시행규칙 제201~207조) */
    re: /특검|특수\s*검진|특수\s*건강\s*진단|배치전\s*검진|배치전\s*건강\s*진단|수시\s*검진|수시\s*건강\s*진단|임시\s*검진|임시\s*건강\s*진단/,
    live: '특수건강진단',
    keys: [
      ['산업안전보건법', ['제130조', '제132조']],
      ['산업안전보건법 시행규칙', ['제202조', '제209조', '제210조', '제201조', '제205조', '제203조', '제204조']],
      ['산업안전보건법', ['제129조', '제131조', '제133조', '제134조']]
    ],
    kosha: ['H-45-2022', 'H-223-2023', 'H-217-2022', 'H-218-2022']
  },
  {
    /* 일반검진·일반건강진단·건강검진 → 산안법 제129조, 시행규칙 제197·198조 */
    re: /일반\s*검진|일반\s*건강\s*진단|건강\s*검진/,
    live: '일반건강진단',
    keys: [
      ['산업안전보건법', ['제129조', '제132조', '제134조']],
      ['산업안전보건법 시행규칙', ['제197조', '제198조', '제209조', '제210조']]
    ],
    kosha: ['H-4-2021', 'G-37-2012']
  },
  {
    /* 근로자 건강 상담·사후관리 → 건강진단 결과 조치(제132조)·사후관리(규칙 제210조)·건강관리카드(제137조·규칙 제215조),
       근로자건강센터 상담(규칙 제27조), 직무스트레스·뇌심혈관(규칙 제669조) */
    re: /건강\s*상담|사후\s*관리|근로자\s*건강\s*센터|산업\s*보건의|건강\s*관리\s*카드|건강관리카드|직무\s*스트레스|뇌심혈관|뇌혈관/,
    live: '건강상담',
    keys: [
      ['산업안전보건법', ['제132조']],
      ['산업안전보건법 시행규칙', ['제210조', '제209조']],
      ['산업안전보건법', ['제137조']],
      ['산업안전보건법 시행규칙', ['제215조', '제27조']],
      ['산업안전보건기준에 관한 규칙', ['제669조', '제660조', '제657조']],
      ['산업안전보건법', ['제134조', '제129조', '제130조']]
    ],
    kosha: ['H-217-2022', 'H-218-2022', 'H-4-2021', 'H-200-2018', 'E-G-2-2025']
  },
  {
    /* 근골격계·뇌심혈관 — 산안규칙 제5편 제3장(제656~667조)과 관련 지침 */
    re: /근골격계|근골|뇌심혈관|뇌혈관/,
    live: '근골격계질환',
    keys: [['산업안전보건기준에 관한 규칙', ['제657조', '제660조', '제662조', '제669조']]],
    kosha: ['E-G-1-2025', 'E-G-4-2025', 'H-200-2018']
  }
];

function healthConcept(q) {
  return conceptOf(HEALTH_CONCEPTS, q);
}

/* 선임·자격(안전관리자·보건관리자·안전보건관리책임자·관리감독자) — 법령은 제17조·제18조에서 대통령령으로
   위임하고, 실제 자격 목록은 시행령 별표 4·6에 있다. 현장 질문('보건관리자의 자격')에 바로 답하도록
   법 → 시행령 별표 조문 순서로 앞세운다. */
const DUTY_CONCEPTS = [
  {
    re: /보건관리자|보건관리\s*자격|산업보건의/,
    live: '보건관리자',
    keys: [
      ['산업안전보건법 시행령', ['제21조', '제20조']],
      ['산업안전보건법', ['제18조', '제15조']]
    ]
  },
  {
    re: /안전관리자|안전관리\s*자격/,
    live: '안전관리자',
    keys: [
      ['산업안전보건법 시행령', ['제17조', '제16조']],
      ['산업안전보건법', ['제17조', '제15조']]
    ]
  },
  {
    re: /안전보건관리책임자|관리\s*책임자/,
    live: '안전보건관리책임자',
    keys: [
      ['산업안전보건법', ['제15조']],
      ['산업안전보건법 시행령', ['제14조']]
    ]
  },
  {
    re: /관리감독자/,
    live: '관리감독자',
    keys: [
      ['산업안전보건법', ['제16조']],
      ['산업안전보건법 시행령', ['제15조']]
    ]
  }
];

function dutyConcept(q) {
  return conceptOf(DUTY_CONCEPTS, q);
}

/* 산업안전지도사·산업보건지도사 — 자격·시험·응시자격.
   법 제142조(직무)·제143조(자격 및 시험)·제144조(부정행위자 제재)·제145조(등록),
   시행령 제101~105조(직무·업무영역·자격시험 실시·일부면제·합격자 결정)가 근거다.
   이 개념을 잡아 두면 '안전관리자의 자격'(시행령 제17조)·타워크레인의 지지·유사명칭 사용 금지처럼
   '산업안전지도사'라는 글자만 스친 조문이 근거 카드에 섞이지 않는다. */
const GISA_CONCEPTS = [
  {
    re: /산업안전지도사|산업보건지도사|지도사\s*(?:자격|시험|응시|등록|면제)/,
    live: '산업안전지도사',
    keys: [
      ['산업안전보건법', ['제143조', '제144조', '제142조', '제145조']],
      ['산업안전보건법 시행령', ['제103조', '제104조', '제105조', '제101조', '제102조']]
    ],
    kosha: []
  }
];

function gisaConcept(q) {
  return conceptOf(GISA_CONCEPTS, q);
}

/* 법정 안전보건교육 — '안전교육주기'처럼 현장에서 쓰는 말은 법령 본문에 그대로 없습니다.
   교육시간·주기를 정한 조문(법 제29·31·32조, 시행규칙 제26·28·29조)으로 이어 주고,
   실시간 조회는 '안전보건교육'으로 겁니다. 관리감독자·건강진단 개념보다 교육 질문을 먼저 봅니다. */
const EDU_RE = /안전\s*교육|안전보건\s*교육|법정\s*교육|정기\s*교육|정기안전교육|특별\s*교육|채용\s*시?\s*교육|작업내용\s*변경\s*시?\s*교육|관리감독자\s*교육|직무\s*교육|기초\s*안전\s*보건\s*교육|기초안전보건교육|교육\s*주기|교육시간/;
const EDU_CONCEPTS = [
  {
    re: EDU_RE,
    live: '안전보건교육',
    keys: [
      ['산업안전보건법', ['제29조']],
      ['산업안전보건법 시행규칙', ['제26조']],
      ['산업안전보건법', ['제31조']],
      ['산업안전보건법 시행규칙', ['제28조']],
      ['산업안전보건법', ['제32조']],
      ['산업안전보건법 시행규칙', ['제29조', '제27조']]
    ],
    kosha: ['C-C-51-2026', 'G-93-2012']
  }
];

function educationConcept(q) {
  return conceptOf(EDU_CONCEPTS, q);
}

/* 보유공지·안전거리 — 너비는 위험물안전관리법 시행규칙 별표 4(제조소)·별표 5(옥내저장소)·별표 6(옥외탱크저장소)·
   별표 11(옥외저장소)에 있고, 조문(제28~35조)은 "별표 4와 같다"고만 적습니다. 화학설비 쪽은
   산업안전보건기준에 관한 규칙 제271조·별표 8(10m·20m)과 제272조(방유제)로 답합니다. */
const CLEARANCE_RE = /보유\s*공지|공지\s*너비|이격\s*거리|방유제|안전\s*거리/;
const CLEARANCE_CONCEPTS = [
  {
    re: CLEARANCE_RE,
    live: '보유공지',
    keys: [
      ['위험물안전관리법 시행규칙', ['별표 4', '별표 6', '별표 5', '별표 11']],
      ['위험물안전관리법 시행규칙', ['제28조', '제30조', '제29조', '제35조']],
      ['산업안전보건기준에 관한 규칙', ['제271조', '제272조']]
    ],
    kosha: ['C-C-88-2026', 'P-74-2011', 'C-C-93-2026']
  }
];

function clearanceConcept(q) {  const c = conceptOf(CLEARANCE_CONCEPTS, q);
  /* '방유제'를 직접 물었으면 방유제 조문(안전보건규칙 제272조)과 방유제 기준(별표 6 Ⅸ)을 먼저 보여 준다 */
  if (c && /방유제/.test(String(q || ''))) {
    const first = [{ law: '산업안전보건기준에 관한 규칙', no: '제272조' }, { law: '위험물안전관리법 시행규칙', no: '별표 6' }];
    c.keys = first.concat(c.keys.filter((k) => !first.some((f) => f.law === k.law && f.no === k.no)));
  }
  return c;
}

/* 여러 개념이 함께 걸리면 조문을 개념 순서대로 합친다 */
function conceptOf(list, q) {
  const hits = (list || []).filter((c) => c.re.test(String(q || '')));
  if (!hits.length) return null;
  const keys = [];
  hits.forEach((c) => (c.keys || []).forEach(([law, nos]) => nos.forEach((no) => {
    if (!keys.some((k) => norm(k.law) === norm(law) && norm(k.no) === norm(no))) keys.push({ law, no });
  })));
  const koshaCodes = [];
  hits.forEach((c) => (c.kosha || []).forEach((code) => { if (koshaCodes.indexOf(code) < 0) koshaCodes.push(code); }));
  /* 별표에서만 정하는 기준(환경기술인 자격 등) — 원문 별표를 직접 조회해 근거로 쓴다 */
  const annex = [];
  hits.forEach((c) => (c.annex || []).forEach((a) => {
    if (!annex.some((x) => norm(x.law) === norm(a.law) && String(x.re) === String(a.re))) annex.push(a);
  }));
  return { keys, koshaCodes, live: (hits[0] && hits[0].live) || '', annex };
}

/* 환경기술인(수질·대기) — 현장에서 '수질관리자·대기관리자'라 부르는 자격.
   법(물환경보전법 제47조·대기환경보전법 제40조)은 시행령에 위임하고, 1~5종 사업장별 자격기준은
   별표(물환경보전법 시행령 별표 17·대기환경보전법 시행령 별표 10)에만 있어 별표 원문을 조회한다. */
const ENV_ANNEX_WATER = { law: '물환경보전법 시행령', re: /환경기술인의\s*자격기준/, label: '물환경보전법 시행령 별표 17' };
const ENV_ANNEX_AIR = { law: '대기환경보전법 시행령', re: /환경기술인의\s*자격기준/, label: '대기환경보전법 시행령 별표 10' };
const ENV_CONCEPTS = [
  {
    re: /수질\s*관리자|수질\s*환경\s*기술인|수질\s*기술인|수질\s*환경\s*관리자/,
    live: '수질환경기술인',
    keys: [['물환경보전법', ['제47조']], ['물환경보전법 시행령', ['제59조']]],
    annex: [ENV_ANNEX_WATER]
  },
  {
    re: /대기\s*관리자|대기\s*환경\s*기술인|대기\s*기술인|대기\s*환경\s*관리자/,
    live: '대기환경기술인',
    keys: [['대기환경보전법', ['제40조']], ['대기환경보전법 시행령', ['제39조']]],
    annex: [ENV_ANNEX_AIR]
  },
  {
    /* 통칭 '환경기술인' — 수질·대기 두 별표를 모두 보여 준다 */
    re: /환경\s*기술인|환경\s*관리자(?!\s*제도)/,
    live: '환경기술인',
    keys: [['물환경보전법', ['제47조']], ['대기환경보전법', ['제40조']]],
    annex: [ENV_ANNEX_WATER, ENV_ANNEX_AIR]
  }
];

function envConcept(q) {
  return conceptOf(ENV_CONCEPTS, q);
}

/* 여러 개념이 함께 걸리면 조문을 개념 순서대로 합친다 */
/* 현장 약칭 → 법령 용어 — 답변 첫문장에서 두 용어를 이어 준다('특수검진'은 '특수건강진단') */
const HEALTH_ALIASES = [
  [/특수\s*검진/, '특수검진', '특수건강진단'],
  [/특검/, '특검', '특수건강진단'],
  [/배치전\s*검진/, '배치전검진', '배치전건강진단'],
  [/수시\s*검진/, '수시검진', '수시건강진단'],
  [/임시\s*검진/, '임시검진', '임시건강진단'],
  [/일반\s*검진/, '일반검진', '일반건강진단'],
  [/건강\s*검진/, '건강검진', '일반건강진단(법 제129조)·특수건강진단(법 제130조)'],
  [/건강\s*상담/, '건강 상담', '건강진단 결과에 따른 사후관리·건강관리(법 제132조·시행규칙 제210조)']
];

function healthAlias(q) {
  const s = String(q || '');
  for (const [re, alias, canonical] of HEALTH_ALIASES) {
    if (re.test(s)) return { alias, canonical };
  }
  return null;
}

/* 개념 조문을 lawsData.json에서 꺼낸다 — 인덱스에 없는 조문은 건너뛴다(실시간 조회가 채운다) */
function healthLegal(concept) {
  const out = [];
  concept.keys.forEach((k) => {
    const law = lawOf(k.law);
    const art = articleOf(law, k.no);
    if (!law || !art) return;
    out.push({
      law: law.name, lawShort: law.short || law.name, article: art.no, title: art.title,
      point: art.point, target: art.target || '', period: art.period || '', note: '',
      url: art.url || law.url || LAW_HOME, basis: '의무', source: 'curation'
    });
  });
  return out;
}

/* 개념 지침을 현행 KOSHA GUIDE 인덱스에서 꺼낸다 */
function healthKosha(concept, limit) {
  const out = [];
  (concept.koshaCodes || []).forEach((code) => {
    const g = KOSHA.guides.find((x) => String(x.code || '').toUpperCase() === String(code).toUpperCase() && x.status !== '폐지');
    if (!g) return;
    out.push({ code: g.code, name: g.name, cat: g.cat || '', status: g.status || '', date: g.date || '', url: g.url || KOSHA_PORTAL, basis: '권고', source: 'index' });
  });
  return out.slice(0, limit || 4);
}

/* ------------------------------ 의도 분류 ------------------------------ */
/* 'cas no.'의 no, 'an MSDS'의 an 처럼 화학식과 겹치는 일반 영단어 — 물질로 매칭하지 않는다. */
const ASCII_KEY_STOP = new Set([
  'no', 'an', 'in', 'on', 'at', 'to', 'of', 'or', 'so', 'is', 'be', 'by', 'do', 'if', 'it', 'as',
  'we', 'us', 'me', 'my', 'the', 'and', 'for', 'not', 'was', 'are', 'you', 'can', 'gas', 'cas'
]);

/* 아래첨자 화학식(H₂SO₄)도 숫자로 펴서 매칭한다. */
const SUBSCRIPT = '₀₁₂₃₄₅₆₇₈₉';
function lowerAscii(q) {
  return String(q || '').toLowerCase().replace(/[₀-₉]/g, (ch) => String(SUBSCRIPT.indexOf(ch)));
}

/* 영문명·화학식 경계 검사 — 앞뒤가 영숫자가 아니면 인정하므로 'NAOH에'처럼 조사가 붙어도 잡힌다. */
function asciiKeyHit(key, raw, low) {
  if (ASCII_KEY_STOP.has(key)) return false;
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (key.length <= 2) {
    /* 2자 이하 약어(CO·HF·NH3 등)는 대문자로 적은 경우만 — 소문자 'co'·'no'의 오매칭 방지 */
    return new RegExp('(?<![A-Za-z0-9])' + esc.toUpperCase() + '(?![A-Za-z0-9])').test(String(raw || ''));
  }
  return new RegExp('(?<![A-Za-z0-9])' + esc + '(?![A-Za-z0-9])').test(low);
}

function detectChem(q) {
  const nq = norm(q);
  const low = lowerAscii(q);
  /* 조사·어미를 뗀 토큰 — 2글자 물질명(염소·황산·벤젠)은 이 토큰과 통째로 같을 때만 인정한다. */
  const qTokens = new Set(tokenize(q).map((t) => norm(t)));
  const hits = [];
  for (const e of CHEM_INDEX) {
    if (e.key.length < 2) continue;
    if (CAS_EXACT.test(e.key)) continue;            // CAS는 casNumbers() 정확 일치에서만 처리
    let score = 0;
    if (ASCII_KEY.test(e.key)) {
      /* 영문명·별칭·화학식 — 대소문자 무시 + 영숫자 경계 검사(조사가 붙어도 인정) */
      if (asciiKeyHit(e.key, q, low)) score = e.key.length + (e.key.length <= 3 ? 4 : 3);
    } else if (e.key.length <= 2) {
      /* '과염소산나트륨'을 '염소'로 답하지 않도록 2글자 한글명은 부분일치를 인정하지 않는다. */
      if (qTokens.has(e.key)) score = e.key.length + 4;
    } else if (nq.indexOf(e.key) > -1) {
      score = e.key.length + (e.key.length >= 4 ? 2 : 0);
    }
    if (!score) continue;
    const dup = hits.find((h) => h.s.id === e.s.id);
    if (dup) { dup.score = Math.max(dup.score, score); dup.keys.push(e.raw); }
    else hits.push({ s: e.s, key: e.raw, keys: [e.raw], score });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, 3);
}

/* ------------------ 화공안전 전문용어 사전 (BLEVE·HAZOP·LOPA 등) ------------------ */
/* 용어 하나를 물었을 때는 조문·지침 매칭보다 정의·메커니즘·방지대책을 먼저 보여 준다.
   영문 약어는 단어 경계로, 한글 용어는 조사가 붙어도 잡히도록 부분일치로 찾는다. */
const PST_ALIASES = [];
(PST.terms || []).forEach((t) => {
  (t.aliases || []).forEach((a) => {
    const key = norm(a);
    if (key && key.length >= 2) PST_ALIASES.push({ key, raw: String(a), t });
  });
});
PST_ALIASES.sort((a, b) => b.key.length - a.key.length);

const KOSHA_BY_CODE = {};
KOSHA.guides.forEach((g) => { const c = String(g.code || '').toUpperCase(); if (c && !KOSHA_BY_CODE[c]) KOSHA_BY_CODE[c] = g; });

/* 사전에 적어 둔 지침 코드 → 현행 지침만 답변 형식으로 */
function pstGuides(t) {
  const out = [];
  (t.kosha || []).forEach((code) => {
    const g = KOSHA_BY_CODE[String(code || '').toUpperCase()];
    if (!g || g.status === '폐지') return;
    out.push({ code: g.code, name: g.name, cat: g.cat || '', status: g.status || '', excerpt: '', url: KOSHA_PORTAL, basis: '권고', source: 'glossary' });
  });
  return out;
}

/* 사전에 적어 둔 국내 조문 — 조문 본문은 lawsData에서 제목·요지를 가져오고, 없으면 사전 note를 쓴다 */
function pstLegal(t) {
  return (t.domestic || []).map((d) => {
    const law = lawOf(d.law);
    const art = articleOf(law, d.no);
    return {
      law: law ? law.name : String(d.law),
      lawShort: law ? (law.short || law.name) : '',
      article: d.no,
      title: art ? art.title : '',
      point: art ? art.point : '',
      target: art ? (art.target || '') : '',
      period: art ? (art.period || '') : '',
      note: d.note || '',
      figures: [],
      url: (art && art.url) || (law && law.url) || LAW_HOME,
      basis: '의무',
      source: 'glossary'
    };
  });
}

function detectProcessTerm(q) {
  const nq = norm(q);
  const low = lowerAscii(q);
  const hits = [];
  for (const e of PST_ALIASES) {
    let hit = false;
    if (ASCII_KEY.test(e.key)) hit = asciiKeyHit(e.key, q, low);
    else hit = nq.indexOf(e.key) > -1;
    if (!hit) continue;
    const dup = hits.find((h) => h.t.id === e.t.id);
    if (dup) { dup.score = Math.max(dup.score, e.key.length); dup.keys.push(e.raw); continue; }
    hits.push({ t: e.t, score: e.key.length, keys: [e.raw] });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits;
}

/* 질문에 들어 있는 구체적 복합명사 — 주제(keyword)보다 좁은 범위라 주제 요약으로 답하면 안 되는 말들.
   예: '강관비계'는 '비계'를 키워드로 가진 '추락방지' 주제에 빨려 들어가면 규칙 제59~62조를 놓친다. */
const SPECIFIC_COMPOUNDS = [
  '강관비계', '시스템비계', '시스템 비계', '달비계', '이동식비계', '이동식 비계', '틀비계', '쌍줄비계',
  '외줄비계', '내부비계', '말비계', '비계공', '작업발판', '안전난간', '개구부', '고소작업대'
];

function specificCompoundsIn(q) {
  const nq = norm(q);
  return SPECIFIC_COMPOUNDS.filter((k) => nq.indexOf(norm(k)) > -1);
}

/* 물질명·화학식으로 보이는 질의인지 — 법령·KOSHA에 근거가 0건일 때 KReACH/PubChem 실시간 조회를 시도하는 기준.
   예: 'H2SO4', 'NaOH', 'acetone', '과염소산나트륨', 'CAS 1310-73-2' */
/* 실무 약칭(관리대상물질·특별관리물질 등) — 법령은 '관리대상 유해물질'·'허가대상 유해물질'로 적는다.
   조문 제목에 질문한 말이 없어 내장 색인만으로는 놓치므로, 실시간 법령 검색을 태우고 그 결과를 먼저 보여준다. */
const MANAGED_SUBSTANCE_RE = /관리대상\s*(?:유해)?\s*물질|특별관리\s*물질|허가대상\s*(?:유해)?\s*물질|유독물질|인체등유해성물질/;
const CHEM_INTENT_WORDS = ['화학물질', 'msds', '물질안전보건자료', '유해물질', '독성', '노출기준', '화학식', '분자식', '규제물질'];
const CHEM_TOKEN_SKIP = new Set(['psv', 'prv', 'psm', 'cctv', 'twa', 'sts', 'sif', 'loto', 'kosha', 'epa', 'osha', 'cas', 'msds', 'api', 'hse', 'guide', 'pdf', 'csv', 'hazop', 'lopa', 'moc', 'sds']);
function looksLikeChemQuery(q, tokens) {
  if (hasAny(q, CHEM_INTENT_WORDS)) return 'intent';
  const list = (tokens && tokens.length ? tokens : tokenize(q)).map((t) => norm(t));
  /* 화학식(H2SO4·C6H6) 또는 영문 물질명(acetone·toluene) — 오탐이 적어 법령 근거가 있어도 조회한다. */
  const ascii = list.some((t) => /^[a-z0-9]+$/.test(t) && /[a-z]/.test(t) && t.length >= 2 && t.length <= 24
    && !CHEM_TOKEN_SKIP.has(t) && (/\d/.test(t) || /^[a-z]+$/.test(t)));
  if (ascii) return 'ascii';
  /* 한글 물질명 형태 — 핵심 명사 하나짜리 짧은 질문('과염소산나트륨'). KReACH 한글 검색 적중률이 낮아
     다른 근거가 전혀 없을 때만 시도한다. */
  const nouns = list.filter((t) => /^[가-힣]{2,}$/.test(t) && !WEAK.has(t) && !STOP.has(t));
  if (nouns.length === 1 && nouns[0].length <= 20) return 'korean';
  return '';
}

function detectTopics(q, terms) {
  const nq = norm(q);
  const tokenSet = new Set(terms.map((t) => norm(t)).filter((t) => t.length >= 2));
  const specific = specificCompoundsIn(q);
  const scored = [];
  LAWS.topics.forEach((t) => {
    /* 구체 복합명사가 질문에 있는데 그 주제의 키워드가 그 말을 담고 있지 않으면 주제 요약으로 답하지 않는다. */
    if (specific.length) {
      const kws = (t.keywords || []).map(norm);
      /* 주제 키워드가 구체 명사 자체를 담고 있어야 한다('비계'만으로 '강관비계'를 덮지 않는다). */
      const covers = specific.some((sp) => kws.some((k) => k.indexOf(norm(sp)) > -1));
      if (!covers) return;
    }
    let s = 0;
    (t.keywords || []).forEach((k) => {
      const nk = norm(k);
      if (!nk || nk.length < 2) return;
      if (nq.indexOf(nk) > -1) s += nk.length >= 4 ? 6 : 4;
      if (tokenSet.has(nk)) s += 5; // 질문에 주제어가 그대로 들어 있으면 우선
    });
    terms.forEach((x) => {
      const nx = norm(x);
      /* 두 글자 일반어(작업·관리·설비…)로 주제를 잡으면 엉뚱한 주제가 선택된다 */
      if (nx.length >= 2 && !(WEAK.has(nx) && nx.length <= 2) && norm(t.label).indexOf(nx) > -1) s += 2;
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
  const strong = uniqBy(terms.map(norm).filter((t) => t.length >= 2 && !WEAK.has(t) && !STOP.has(t)), (t) => t);
  const weak = uniqBy(terms.map(norm).filter((t) => t.length >= 2 && WEAK.has(t)), (t) => t);
  if (!strong.length && !weak.length) return [];
  const rows = [];
  LAWS.laws.forEach((law) => {
    (law.articles || []).forEach((a) => {
      const hay = norm([a.title, a.point, a.target, a.period].join(' '));
      let s = 0;
      let hits = 0;
      let maxLen = 0;
      const matched = [];
      strong.forEach((t) => {
        if (hay.indexOf(t) > -1) {
          hits += 1;
          matched.push(t);
          maxLen = Math.max(maxLen, t.length);
          s += t.length >= 4 ? 7 : (t.length === 3 ? 5 : 2);
        }
      });
      weak.forEach((t) => { if (hay.indexOf(t) > -1) s += 1; });
      /* 일반어(WEAK)·불용어(STOP)는 strong에서 이미 빠진다. 2글자라도 고유명사(석면·조도)면 인정. */
      const credible = hits > 0 && s >= (maxLen >= 3 ? 5 : 4);
      if (credible) {
        rows.push({
          law: law.name, lawShort: law.short || law.name, article: a.no, title: a.title,
          point: a.point, target: a.target || '', period: a.period || '', note: '',
          url: a.url || law.url || LAW_HOME, basis: '의무', source: 'curation', score: s, matched
        });
      }
    });
  });
  rows.sort((a, b) => b.score - a.score);
  return uniqBy(rows, (r) => norm(r.law) + '|' + norm(r.article)).slice(0, 6);
}

/* ------------------------------ KOSHA ------------------------------ */
/* 지침명에서 '~에 관한 기술지원규정/지침'을 떼어낸 핵심어 — 안전작업허가서 ↔ 안전작업허가 대조용 */
function guideCore(name) {
  return norm(name)
    .replace(/에관한(기술지원규정|기술지침|지침|규정|안내서|가이드|매뉴얼)$/, '')
    .replace(/(기술지원규정|기술지침|지침|가이드|안내서|매뉴얼)$/, '')
    .replace(/^(kosha)?(guide)?/, '');
}

function koshaSearch(terms, limit) {
  const list = [];
  const tokens = uniqBy(terms.map(norm).filter((t) => t.length >= 2 && !WEAK.has(t) && !STOP.has(t)), (t) => t);
  if (!tokens.length) return [];
  KOSHA.guides.forEach((g) => {
    const name = norm(g.name);
    const core = guideCore(g.name);
    let s = 0;
    tokens.forEach((t) => {
      if (name.indexOf(t) > -1) s += t.length >= 4 ? 6 : (t.length === 3 ? 4 : 2);
      else if (core.length >= 3 && t.length >= 3 && (t.indexOf(core) > -1 || core.indexOf(t) > -1)) s += 4;
    });
    if (!s) return;
    if (g.status !== '폐지') s += 2;
    list.push({ g, s });
  });
  list.sort((a, b) => b.s - a.s || String(b.g.date || '').localeCompare(String(a.g.date || '')));
  return list.slice(0, limit || 4).map((x) => ({
    code: x.g.code, name: x.g.name, cat: x.g.cat, status: x.g.status, date: x.g.date,
    summary: x.g.summary || '', excerpt: '',
    url: KOSHA_PORTAL, basis: '권고', source: 'index', score: x.s
  }));
}

/* 지침 본문에서 답변에 바로 쓸 핵심 문장을 골라 낸다 — '작성자·제개정 경과' 머리말은 걷어 낸다. */
function koshaGist(g) {
  if (!g) return '';
  let s = String(g.excerpt || g.summary || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^\s*(안전보건기술지침의\s*|기술지원규정의\s*)?개요\s*/, '')
    .replace(/\s*[○◦◯〇ㅇo]\s*작성자[\s\S]*$/, '')
    .replace(/\s*[○◦◯〇ㅇo]\s*제\s*[·ㆍ?？]?\s*개정[\s\S]*$/, '')
    .replace(/^\s*가이드\s*명칭\s*변경\s*/, '')
    .replace(/\s*개요\s*$/, '').trim();
  if (!s || s.length < 40) return '';
  if (/기술지원규정 개편|연계표|필수사항 추가|현행화하여 개정|변경ㆍ통폐합|통폐합/.test(s)) return '';
  const n = norm(g.name).slice(0, 10);
  if (n && norm(s).slice(0, 12) === n.slice(0, 12)) s = s.slice(String(g.name || '').length).replace(/^[\s:·-]+/, '');
  return s.length >= 40 ? s : '';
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
    })), (r) => norm(r.law) + '|' + norm(r.article)).slice(0, 8);
    const kosha = uniqBy((data.kosha || []).map((g) => ({
      code: g.code || '', name: g.name || '', cat: g.cat || g.field || '', status: g.status || '',
      excerpt: clip(g.excerpt || g.summary || '', 240), url: g.url || KOSHA_PORTAL, basis: '권고', source: 'live'
    })), (g) => norm(g.name)).slice(0, 4);
    return { legal, kosha, ok: true, counts: data.counts || {} };
  } catch (e) {
    return { legal: [], kosha: [], ok: false, error: String((e && e.message) || e) };
  }
}

/* ---------- 국가법령정보센터(DRF) 직접 조회 — 지목된 법령의 현행 조문 ----------
   내장 lawsData.json은 30개 법령의 핵심 조문만 담고 있어 근로기준법처럼 인접 법령이 비어 있다.
   법령 관계·개념 질문에서는 그 빈 자리를 이 직접 조회로 채운다(실패하면 RELATION_SEED·내장 조문으로 대체). */
const LAW_DRF = 'https://www.law.go.kr/DRF';
const LAW_DRF_OC = process.env.LAW_OC || 'abcd';
const LAW_DRF_UA = 'Mozilla/5.0 (compatible; HSE-Hub/2.0; +https://hse-hub-mu.vercel.app)';

async function drfJson(path, ms) {
  const res = await withTimeout(fetch(LAW_DRF + path, { headers: { 'User-Agent': LAW_DRF_UA } }), ms || 7000, 'law.go.kr');
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return JSON.parse(await res.text());
}
function asList(v) { return v == null ? [] : (Array.isArray(v) ? v : [v]); }
function articleOrder(no) {
  const m = String(no || '').match(/제(\d+)조(?:의(\d+))?/);
  if (!m) return 999999;
  return Number(m[1]) * 100 + Number(m[2] || 0);
}
/* 본문에서 법령명이 처음 나오는 위치 — 띄어쓰기가 달라도 찾는다('산업안전보건법' ↔ '산업 안전보건법') */
function lawMentionIndex(text, name) {
  const chars = String(name || '').replace(/\s+/g, '').split('');
  if (!chars.length) return -1;
  const re = new RegExp(chars.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'));
  const m = re.exec(String(text || ''));
  return m ? m.index : -1;
}
/* 지목된 법령의 목적·적용범위·정의, 다른 법률과의 관계·준용, 상대 법령을 직접 인용한 조문만 꺼낸다.
   나머지 조문은 그 질문에 필요 없으므로 싣지 않는다. */
async function fetchLawProvisions(lawName, others) {
  const search = await drfJson('/lawSearch.do?OC=' + encodeURIComponent(LAW_DRF_OC)
    + '&target=law&type=JSON&query=' + encodeURIComponent(lawName) + '&display=20', 7000);
  const hits = asList(search && search.LawSearch && search.LawSearch.law);
  const exact = hits.find((l) => String(l['법령명한글'] || '') === lawName)
    || hits.find((l) => norm(l['법령명한글']) === norm(lawName));
  if (!exact || !exact['법령일련번호']) return null;
  const svc = await drfJson('/lawService.do?OC=' + encodeURIComponent(LAW_DRF_OC)
    + '&target=law&type=JSON&MST=' + encodeURIComponent(exact['법령일련번호']), 8000);
  const units = asList(svc && svc['법령'] && svc['법령']['조문'] && svc['법령']['조문']['조문단위']);
  const arts = [];
  units.forEach((u) => {
    if (!u || u['조문여부'] !== '조문') return;
    const n = String(u['조문번호'] || '').trim();
    if (!n) return;
    const branch = String(u['조문가지번호'] || '').trim();
    const no = '제' + n + '조' + (branch && branch !== '0' ? '의' + branch : '');
    const title = String(u['조문제목'] || '').replace(/\s+/g, ' ').trim();
    const text = String(u['조문내용'] || '').replace(/\s+/g, ' ').trim();
    if (text) arts.push({ no, title, text });
  });
  if (!arts.length) return null;
  const otherKeys = (others || []).map(norm).filter(Boolean);
  const picked = [];
  const push = (a) => { if (a && !picked.some((p) => p.no === a.no)) picked.push(a); };
  arts.filter((a) => /^(목적|적용 ?범위|정의)$/.test(a.title)).slice(0, 3).forEach(push);
  /* '다른 법률과의 관계'·'준용' 조문만 제목으로 고른다 — 본문에 '준용'이라는 단어가 스치는 조문은 제외 */
  arts.filter((a) => /다른 법률|준용/.test(a.title)).slice(0, 2).forEach(push);
  /* 상대 법령을 직접 인용한 조문 — 본문 앞부분에서 인용하는 순서로 */
  arts.map((a) => ({ a, at: otherKeys.map((k) => lawMentionIndex(a.text, k)).filter((i) => i > -1).sort((x, y) => x - y)[0] }))
    .filter((x) => x.at != null)
    .sort((x, y) => x.at - y.at)
    .slice(0, 3)
    .forEach((x) => push(x.a));
  picked.sort((x, y) => articleOrder(x.no) - articleOrder(y.no));
  return {
    law: String(exact['법령명한글'] || lawName),
    시행일자: String(exact['시행일자'] || ''),
    mst: String(exact['법령일련번호'] || ''),
    source: 'law.go.kr',
    articles: picked.slice(0, 6).map((a) => Object.assign(a, { url: lawArticlePath(lawName, a.no) || LAW_HOME }))
  };
}

/* 지목 법령들의 관계 근거를 모은다 — DRF 성공분, 실패분은 시드 → 내장 색인 순서로 채운다. */
async function relationProvisions(named) {
  const laws = named.slice(0, 3).map((n) => n.name);
  const others = laws.slice();
  const fetched = await Promise.all(laws.map((name) => fetchLawProvisions(name, others.filter((x) => norm(x) !== norm(name))).catch(() => null)));
  const out = [];
  let liveCount = 0;
  laws.forEach((name, i) => {
    const got = fetched[i];
    if (got && got.articles.length) { out.push(got); liveCount += 1; return; }
    const seed = relationSeedFor(name);
    if (seed) {
      out.push({
        law: seed.law,
        시행일자: '',
        mst: '',
        source: 'seed',
        articles: seed.articles.map((a) => Object.assign({}, a, { url: lawArticlePath(seed.law, a.no) || LAW_HOME }))
      });
      return;
    }
    /* 내장 색인에 있는 법령이면 그 조문(목적·적용범위·상호 인용)을 쓴다 */
    const local = lawOf(name);
    if (!local) return;
    const arts = (local.articles || []).filter((a) => /목적|적용|정의|다른 법률|준용/.test(String(a.title || ''))
      || laws.some((x) => norm(x) !== norm(name) && norm(a.point || '').indexOf(norm(x)) > -1))
      .slice(0, 5)
      .map((a) => ({ no: a.no, title: a.title, text: a.point || '', url: a.url || local.url || LAW_HOME }));
    if (arts.length) out.push({ law: local.name, 시행일자: '', mst: '', source: 'curation', articles: arts });
  });
  return { provisions: out, liveCount, tried: laws.length };
}

/* ---------- 별표 직접 조회 — 조문이 시행령 별표로 위임한 기준(환경기술인 자격 등) ----------
   국가법령정보센터 법령 본문(JSON)의 별표단위는 표를 줄별 문자열로 담고 있어, 칸(│) 경계로 다시 행을 만든다. */
function annexRows(v) {
  const lines = Array.isArray(v) ? v : String(v || '').split(/\n/);
  const rows = [];
  lines.forEach((raw) => {
    const s = String(raw == null ? '' : raw).replace(/[\u250c\u2510\u2514\u2518\u251c\u2524\u252c\u2534\u253c\u2500\u2501]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s || /^[\[\]',]+$/.test(s)) return;
    if (s.indexOf('\u2502') > -1) {
      const cells = s.split('\u2502').map((c) => c.trim());
      const key = cells[0] || '';
      const val = cells.slice(1).filter(Boolean).join(' ').trim();
      if (key && val) { rows.push(key + ' — ' + val); return; }
      if (!key && val && rows.length) { rows[rows.length - 1] += ' ' + val; return; }
      if (key && !val) { rows.push(key); return; }
      return;
    }
    rows.push(s);
  });
  return rows;
}

const ANNEX_CACHE = new Map();
async function fetchLawAnnex(lawName, titleRe, label) {
  const cacheKey = norm(lawName) + '|' + String(titleRe);
  if (ANNEX_CACHE.has(cacheKey)) return ANNEX_CACHE.get(cacheKey);
  const search = await drfJson('/lawSearch.do?OC=' + encodeURIComponent(LAW_DRF_OC)
    + '&target=law&type=JSON&query=' + encodeURIComponent(lawName) + '&display=20', 7000);
  const hits = asList(search && search.LawSearch && search.LawSearch.law);
  const exact = hits.find((l) => String(l['법령명한글'] || '') === lawName)
    || hits.find((l) => norm(l['법령명한글']) === norm(lawName));
  if (!exact || !exact['법령일련번호']) return null;
  const svc = await drfJson('/lawService.do?OC=' + encodeURIComponent(LAW_DRF_OC)
    + '&target=law&type=JSON&MST=' + encodeURIComponent(exact['법령일련번호']), 9000);
  const units = asList(svc && svc['법령'] && svc['법령']['별표'] && svc['법령']['별표']['별표단위']);
  const unit = units.find((u) => u && titleRe.test(String(u['별표제목'] || '')));
  if (!unit) return null;
  const out = {
    label: label || (lawName + ' 별표 ' + String(Number(unit['별표번호'] || '0'))),
    title: String(unit['별표제목'] || '').replace(/\s+/g, ' ').trim(),
    law: String(exact['법령명한글'] || lawName),
    시행일자: String(exact['시행일자'] || ''),
    rows: annexRows(unit['별표내용']).slice(0, 40),
    url: 'https://www.law.go.kr/DRF/lawService.do?OC=' + encodeURIComponent(LAW_DRF_OC) + '&target=law&MST=' + encodeURIComponent(exact['법령일련번호']) + '&type=HTML'
  };
  ANNEX_CACHE.set(cacheKey, out);
  return out;
}

async function liveChemSearch(query) {
  try {
    const url = BASE + '/api/chem-search?q=' + encodeURIComponent(query);
    const res = await withTimeout(fetch(url, { headers: { 'User-Agent': 'HSE-Hub-Agent/1.0' } }), 14000, 'chem-search');
    if (!res.ok) return { ok: false, status: 'error', error: 'HTTP ' + res.status };
    const data = await res.json();
    const rows = data.results || data.items || [];
    const first = rows[0] || data.item || null;
    if (!first) return { ok: true, status: 'unknown', data: null };
    if (first.status === 'db' && first.compound) return { ok: true, status: 'db', data: first.compound };
    if (first.status === 'kreach' && first.kreach) return { ok: true, status: 'kreach', data: { kreach: first.kreach, pubchem: first.pubchem || null } };
    if (first.status === 'pubchem' && first.pubchem) return { ok: true, status: 'pubchem', data: first.pubchem };
    if (first.status === 'unknown') return { ok: true, status: 'unknown', data: null };
    /* 이전 형식 호환 */
    if (first.nameEn || first.formula) return { ok: true, status: 'pubchem', data: first };
    if (first.ko || first.cas) return { ok: true, status: 'db', data: first };
    return { ok: true, status: 'unknown', data: null };
  } catch (e) { return { ok: false, status: 'error', error: String((e && e.message) || e) }; }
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
function searchBriefings(terms, limit, requireAny, accept) {
  const tokens = terms.map(norm).filter((t) => t.length >= 2);
  const mustHit = (requireAny || []).map(norm).filter((t) => t.length >= 2);
  const rows = [];
  (HSE.briefings || []).forEach((b) => {
    if (accept && !accept(b)) return;
    const hay = norm([b.title, b.summary, b.core, b.action, b.status, (b.tags || []).join(' '), (b.source || {}).label].join(' '));
    /* requireAny — 본문에 반드시 있어야 하는 말(예: 물질명·고유번호). 없으면 그 브리핑은 그 물질의 근거가 아니다 */
    if (mustHit.length && !mustHit.some((t) => hay.indexOf(t) > -1)) return;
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
/* 환경 규제 해당/비대상 표기 — 예전에는 'y'인 항목만 골라 "대기·수질·폐기물"을 만들었기 때문에
   비대상(n) 사실이 문자열에서 사라졌다. 그 결과 LLM이 '아세톤은 대기오염물질'처럼 없는 지정을 지어냈다.
   비대상·확인 필요도 그대로 적는다. */
const ENV_FLAG_LABEL = { y: '해당', n: '비대상', '?': '확인 필요' };
function envFlagLabel(v) {
  return ENV_FLAG_LABEL[v] || '확인되지 않음';
}
function envText(env) {
  if (!env) return '';
  const bits = ['대기', '수질', '폐기물'].map((label, i) => label + ' ' + envFlagLabel(env[['air', 'water', 'waste'][i]]));
  const note = String(env.note || '').trim();
  return clip(bits.join(' · ') + (note ? '(' + note + ')' : ''), 160);
}
function envFlagsOf(env) {
  if (!env) return null;
  return {
    air: env.air === 'y' || env.air === 'n' || env.air === '?' ? env.air : '',
    water: env.water === 'y' || env.water === 'n' || env.water === '?' ? env.water : '',
    waste: env.waste === 'y' || env.waste === 'n' || env.waste === '?' ? env.waste : ''
  };
}

function chemEntry(s) {
  const h = s.hwaryung || {};
  const san = s.sanan || {};
  const acc = h.accident || {};
  const kre = s.kreach || {};
  return {
    name: s.ko, en: s.en, cas: s.cas, formula: s.formula || '', group: s.group || '',
    /* 목록(별표·고시) 대조에 쓰는 별칭 — '사이클로헥산/시클로헥산'처럼 표기 차이를 메운다 */
    aliases: (s.aliases || []).slice(0, 8),
    twa: s.twa || '', stel: s.stel || '',
    ghs: s.ghs ? { signal: s.ghs.signal || '', h: (s.ghs.h || []).slice(0, 6), note: clip(s.ghs.note || '', 180) } : null,
    hwaryung: {
      toxic: h.toxic === 'y', toxicConf: h.toxicConf || '', accident: !!acc.designated,
      accidentPct: acc.pct || '', accidentLimit: clip(acc.limitText || '', 120),
      accidentQty: acc.lower ? (acc.lower + '/' + acc.upper + '톤') : '',
      accidentQtyNote: acc.lower ? '' : clip(acc.qtyNote || '', 120),
      limit: clip(h.limit || '', 160), regNo: h.regNo || '',
      /* 함량기준 종류·시행일(유예기간)·물질 비고 — 고시 시행일은 여기에만 있는 경우가 많다 */
      limitKinds: (h.limitKinds || []).slice(0, 4), limitNote: clip(h.limitNote || '', 120),
      note: clip(s.note || '', 200),
      restricted: (h.restricted || []).map((r) => r.kind + ' ' + r.no),
      kreachUrl: kre.url || ('https://kreach.mcee.go.kr/repwrt/mttr/kr/mttrList.do?searchCasnoKeyword=' + encodeURIComponent(s.cas || ''))
    },
    sanan: {
      managed: san.managed === 'y', special: san.special === 'y', specialPct: san.specialPct || '',
      limit: san.limit || '', limitNote: san.limitNote || '',
      measure: san.measure || '', exam: san.exam || ''
    },
    dangerous: s.dangerous ? { cls: s.dangerous.class || '', qty: s.dangerous.qty || '', name: s.dangerous.name || '' } : null,
    /* 화평법(등록·평가 등에 관한 법률) 등록대상 여부도 답의 근거가 된다 — 예전에는 LLM 근거에서 통째로 빠졌다 */
    hwapyeong: s.hwapyeong ? {
      status: s.hwapyeong.status || '', register: s.hwapyeong.register || '',
      jungjeom: s.hwapyeong.jungjeom || ''
    } : null,
    /* 물질별 주요 의무(MSDS·작업환경측정·특수건강진단·정전기 등) — 답에 필요한 정보라 함께 넘긴다 */
    duties: (s.duties || []).slice(0, 8),
    gas: s.gas ? { toxic: !!s.gas.toxic, flammable: !!s.gas.flammable } : null,
    env: envText(s.env),
    envFlags: envFlagsOf(s.env),
    note: clip(s.note || '', 200),
    source: 'db',
    url: 'https://hse-hub-mu.vercel.app/#chem'
  };
}

/* KReACH 실시간 조회 결과를 답변 형식으로 변환 */
function chemEntryFromKreach(kr, pc) {
  const g = pc && pc.ghs && ((pc.ghs.h || []).length || pc.ghs.signal) ? pc.ghs : null;
  const kind = kr.toxic ? 'y' : 'n';
  return {
    name: kr.ko || (pc && pc.nameEn) || ('CAS ' + (kr.cas || '')),
    en: kr.en || (pc && pc.nameEn) || '',
    cas: kr.cas || (pc && pc.cas) || '',
    formula: (pc && pc.formula) || '',
    group: '',
    twa: '', stel: '',
    ghs: g ? { signal: g.signal || '', h: (g.h || []).slice(0, 8), note: clip(g.note || '', 180) } : null,
    hwaryung: {
      toxic: kr.toxic, toxicConf: 'h', accident: !!(kr.accident && kr.accident.designated),
      accidentPct: (kr.accident && kr.accident.pct) || '', accidentLimit: clip((kr.accident && kr.accident.limitText) || '', 120),
      accidentQty: '', accidentQtyNote: '',
      limit: clip(kr.limit || '', 160), regNo: kr.regNo || '',
      restricted: (kr.restricted || []).map((r) => r.kind + ' ' + r.no),
      kreachUrl: kr.url || '', toxicKnown: kind
    },
    sanan: { managed: false, special: false, specialPct: '', limit: '', measure: '', exam: '', unknown: true },
    dangerous: null,
    env: '',
    source: 'kreach',
    ke: kr.ke || '',
    pubchemUrl: (pc && pc.url) || '',
    url: 'https://hse-hub-mu.vercel.app/#chem'
  };
}

/* 노출기준 표기 — 천장값(C)은 TWA처럼 비우지 않는다. 예: 'TWA 500 ppm · STEL 750 ppm', '천장값(C) 2 ㎎/㎥' */
function exposureText(c) {
  const bits = [];
  if (c.twa) bits.push('TWA ' + c.twa);
  if (c.stel) {
    const stel = String(c.stel);
    bits.push(/^C(\s|$)/.test(stel) ? '천장값(C) ' + stel.replace(/^C\s*/, '') : 'STEL ' + stel);
  }
  return bits.join(' · ');
}

function chemPoints(c) {
  const out = [];
  if (c.twa || c.stel) out.push(`노출기준: ${exposureText(c)} (산업안전보건법 노출기준 고시)`);
  if (c.hwaryung.accident) {
    const accBits = [];
    if (c.hwaryung.accidentLimit) accBits.push(`함량기준 ${c.hwaryung.accidentLimit}`);
    else if (c.hwaryung.accidentPct) accBits.push(`함량기준 ${c.hwaryung.accidentPct}% 이상 함유 혼합물`);
    if (c.hwaryung.accidentQty) accBits.push(`규정수량 하위 ${c.hwaryung.accidentQty.split('/')[0]}톤·상위 ${c.hwaryung.accidentQty.split('/')[1]}`);
    else if (c.hwaryung.accidentQtyNote) accBits.push(c.hwaryung.accidentQtyNote);
    out.push(`화관법: 사고대비물질 지정${accBits.length ? ' — ' + accBits.join(' · ') : ''}`);
  }
  if (c.hwaryung.toxic) {
    const bits = [];
    if (c.hwaryung.regNo) bits.push(`고유번호 ${c.hwaryung.regNo}`);
    if (c.hwaryung.limit) bits.push(`함량기준 ${c.hwaryung.limit}`);
    /* 시행일·유예기간 — 지정만 알리고 시행일을 빠뜨리면 '언제부터 의무인지'를 답하지 못한다 */
    if (c.hwaryung.limitNote) bits.push(`시행일/유예: ${String(c.hwaryung.limitNote).replace(/^시행일\s*:\s*/, '')}`);
    out.push(`화관법: 인체등유해성물질(구 유독물질) 지정${bits.length ? ' — ' + bits.join(' · ') : ''}`);
    /* 물질 비고는 지정·시행 정보를 더해 줄 때만 한 줄로 붙인다(사고·함량 안내 중복으로 다른 근거를 밀어내지 않게) */
    if (c.hwaryung.note && /시행|유예|경과조치|고시/.test(String(c.hwaryung.note))) out.push(c.hwaryung.note);
  } else if (c.hwaryung.toxic === false && c.hwaryung.toxicConf === 'h') {
    out.push('화관법: 인체등유해성물질(구 유독물질) 비대상 — KReACH 고시정보에 지정 없음');
  }
  if ((c.hwaryung.restricted || []).length) out.push(`화관법: ${c.hwaryung.restricted.join(', ')}`);
  if (c.sanan.special) out.push(`산안법: 특별관리물질${c.sanan.specialPct ? ' — 혼합물 ' + c.sanan.specialPct : ''}${c.sanan.limitNote ? ' (' + c.sanan.limitNote + ')' : ''} — ${c.sanan.measure ? '작업환경측정 ' + c.sanan.measure + ', ' : ''}${c.sanan.exam ? '특수건강진단 ' + c.sanan.exam : ''}`);
  else if (c.sanan.managed) out.push(`산안법: 관리대상 유해물질${c.sanan.limit ? ' — 혼합물 ' + c.sanan.limit : ''} — ${c.sanan.measure ? '작업환경측정 ' + c.sanan.measure + ', ' : ''}${c.sanan.exam ? '특수건강진단 ' + c.sanan.exam : ''}`);
  if (c.dangerous && c.dangerous.qty) out.push(`위험물안전관리법: ${c.dangerous.cls} · 지정수량 ${c.dangerous.qty}`);
  if (c.env) out.push(`환경: ${c.env}`);
  if (c.ghs && c.ghs.note) out.push(`GHS: ${c.ghs.note}`);
  out.push('MSDS 작성·게시, 취급시설 정기검사(화관법 제24조)·자체점검(제26조), 작업환경측정·특수건강진단은 물질별 주기를 확인하세요.');
  return out;
}

/* PubChem(PUG REST)에서 받은 식별정보를 답변 형식으로 변환 */
function chemEntryFromPubchem(pc, cas) {
  const g = pc.ghs && ((pc.ghs.h || []).length || pc.ghs.signal) ? pc.ghs : null;
  return {
    name: pc.ko || pc.nameKo || pc.nameEn || ('CAS ' + cas),
    en: pc.nameEn || '',
    abbr: pc.abbr || '',
    cas: cas,
    formula: pc.formula || '',
    molecularWeight: pc.molecularWeight || '',
    iupac: pc.iupac || '',
    group: '', twa: '', stel: '',
    ghs: g ? { signal: g.signal || '', h: (g.h || []).slice(0, 8), note: clip(g.note || '', 180) } : null,
    hwaryung: { toxic: false, accident: false, accidentPct: '', limit: '', regNo: '', unknown: true },
    sanan: { managed: false, special: false, specialPct: '', measure: '', exam: '', unknown: true },
    dangerous: null, env: '',
    source: 'pubchem',
    pubchemUrl: pc.url || '',
    casList: pc.casList || [],
    url: 'https://hse-hub-mu.vercel.app/#chem'
  };
}
function pubchemHasCas(pc, cas) {
  if (!pc) return false;
  if (String(pc.cas || '') === cas) return true;
  return (pc.casList || []).indexOf(cas) > -1;
}

/* 화학물질 근거를 LLM에 건네는 형태로 바꾼다.
   · 내부 필드명(limitNote·limitKinds 등)을 그대로 건네면 답변에 "limitNote"처럼 새어 나온다 — 한국어 키로 바꾼다.
   · 해당/비대상/확인되지 않음을 모두 값으로 남긴다. false를 그냥 빼면 "정보 없음"과 "비대상"이 구분되지 않아
     LLM이 비대상을 대상으로, 대상을 비대상으로 뒤집거나 없는 지정을 지어낸다. */
function yesNo(v) { return v === 'y' ? '해당' : v === 'n' ? '비대상' : '확인되지 않음'; }
function chemEvidence(c) {
  const h = c.hwaryung || {};
  const sa = c.sanan || {};
  const flags = c.envFlags || null;
  /* 화관법 지정 여부 — KReACH 고시정보(toxicConf 'h')로 확인된 경우만 비대상을 확정한다 */
  const hwKnown = !h.unknown && (h.toxicConf === 'h' || h.toxic === true || h.accident === true);
  const toxicText = h.toxic === true ? '해당' : (hwKnown ? '비대상' : '확인되지 않음');
  const accidentText = h.accident === true ? '해당' : (hwKnown ? '비대상' : '확인되지 않음');
  const sanKnown = !sa.unknown;
  const dangerousText = c.dangerous
    ? ((c.dangerous.cls || '') + (c.dangerous.qty ? ' · 지정수량 ' + c.dangerous.qty : '') + (c.dangerous.name ? ' (' + c.dangerous.name + ')' : '')).trim()
    : (c.source === 'db' ? '해당 없음' : '확인되지 않음');
  return {
    명칭: c.name, cas: c.cas, 화학식: c.formula || '', 노출기준: exposureText(c),
    화관법: {
      인체등유해성물질: toxicText,
      지정여부_확인출처: h.toxicConf === 'h' ? 'KReACH 고시정보' : (hwKnown ? 'DB' : '확인되지 않음'),
      고유번호: h.regNo || '',
      지정_함량기준: h.limit || '',
      함량기준_종류: h.limitKinds || [],
      시행일_유예기간: h.limitNote || '',
      사고대비물질: accidentText,
      사고대비물질_기준: h.accidentLimit || h.accidentPct || '',
      사고대비물질_규정수량: h.accidentQty || h.accidentQtyNote || '',
      제한: h.restricted || [],
      비고: h.note || ''
    },
    산안법: {
      관리대상_유해물질: sanKnown ? yesNo(sa.managed ? 'y' : 'n') : '확인되지 않음',
      특별관리물질: sanKnown ? yesNo(sa.special ? 'y' : 'n') : '확인되지 않음',
      혼합물_기준: sa.limit || '',
      시행일_유예기간: sa.limitNote || '',
      작업환경측정: sa.measure || '',
      특수건강진단: sa.exam || ''
    },
    위험물: dangerousText,
    화평법: c.hwapyeong
      ? { 구분: c.hwapyeong.status || '', 등록: c.hwapyeong.register || '', 비고: c.hwapyeong.jungjeom || '' }
      : null,
    가스: c.gas ? { 독성: c.gas.toxic ? '해당' : '비대상', 가연성: c.gas.flammable ? '해당' : '비대상' } : null,
    환경규제: {
      대기오염물질: flags ? (flags.air === 'y' ? '해당' : flags.air === 'n' ? '비대상' : '확인되지 않음') : '확인되지 않음',
      수질오염물질: flags ? (flags.water === 'y' ? '해당' : flags.water === 'n' ? '비대상' : '확인되지 않음') : '확인되지 않음',
      폐기물: flags ? (flags.waste === 'y' ? '해당' : flags.waste === 'n' ? '비대상' : '확인되지 않음') : '확인되지 않음',
      비고: (String(c.env || '').match(/\(([^()]*)\)\s*$/) || ['', ''])[1]
    },
    주요의무: c.duties || [],
    비고: c.note || ''
  };
}

/* CAS 번호 질문 전용 답변 — CAS 정확 일치 외에는 절대 다른 물질로 매칭하지 않는다. */
async function answerByCas(q, casList) {
  const entries = [];
  const missing = [];
  const notes = [];

  for (const cas of casList) {
    if (!casChecksumOk(cas)) {
      missing.push(cas);
      notes.push('CAS ' + cas + '는 검증숫자(마지막 자리)가 맞지 않는 번호입니다. 번호를 다시 확인해 주세요.');
      continue;
    }
    const local = CHEM.substances.find((s) => String(s.cas || '').replace(/\s+/g, '') === cas);
    if (local) { entries.push(Object.assign(chemEntry(local), { source: 'db' })); continue; }

    const live = await liveChemSearch(cas);
    if (live.status === 'kreach' && live.data && String((live.data.kreach && live.data.kreach.cas) || '') === cas) {
      entries.push(chemEntryFromKreach(live.data.kreach || live.data, live.data.pubchem));
    } else if (live.status === 'pubchem' && live.data && pubchemHasCas(live.data, cas)) {
      entries.push(chemEntryFromPubchem(live.data, cas));
    } else if (live.status === 'db' && live.data && String(live.data.cas || '') === cas) {
      entries.push(Object.assign(chemEntry(live.data), { source: 'db' }));
    } else if (live.status === 'unknown') {
      missing.push(cas);
    } else {
      missing.push(cas);
      notes.push('KReACH·PubChem 실시간 조회가 응답하지 않아 CAS ' + cas + '를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  }

  const head = [];
  entries.forEach((c) => {
    if (c.source === 'pubchem') {
      head.push(`CAS ${c.cas}는 ${c.en || c.name}${c.abbr ? ' (' + c.abbr + ')' : ''}${c.formula ? ' (분자식 ' + c.formula + ')' : ''}${c.molecularWeight ? ', 분자량 ' + c.molecularWeight : ''}입니다. PubChem 실시간 조회로 확인했습니다.`);
    } else if (c.source === 'kreach') {
      const bits = [];
      if (c.hwaryung.accident) bits.push('화관법 사고대비물질');
      if (c.hwaryung.toxic) bits.push('화관법 인체등유해성물질(구 유독물질)');
      if (!c.hwaryung.accident && !c.hwaryung.toxic) bits.push('화관법 인체등유해성물질·사고대비물질 비대상');
      head.push(`CAS ${c.cas}는 ${c.ko || c.name}${c.en ? ' (' + c.en + ')' : ''}${c.ke ? ' · KReACH ' + c.ke : ''}입니다. KReACH 실시간 조회로 확인했습니다. ${bits.join(' · ')}.`);
    } else {
      const parts = [];
      if (c.twa || c.stel) parts.push(`노출기준 TWA ${c.twa || '—'}${c.stel ? '·STEL ' + c.stel : ''}`);
      if (c.hwaryung.accident) parts.push('화관법 사고대비물질');
      else if (c.hwaryung.toxic) parts.push('화관법 인체등유해성물질(구 유독물질)');
      if (c.sanan.special) parts.push('산안법 특별관리물질');
      if (c.dangerous && c.dangerous.qty && c.dangerous.qty !== '—') parts.push(`위험물 ${c.dangerous.cls}`);
      head.push(`${c.name}(${c.cas})${josa(c.name, '은', '는')}${parts.length ? ' ' + parts.join(' · ') + ' 규제 대상입니다.' : ' 국내 화학물질 규제 정보를 확인했습니다.'}`);
    }
  });
  if (missing.length) head.push(`해당 CAS 번호(${missing.join(', ')})는 확인할 수 없습니다.`);

  const bullets = [];
  entries.forEach((c) => {
    if (c.source === 'pubchem') {
      const id = [];
      if (c.formula) id.push('분자식 ' + c.formula);
      if (c.molecularWeight) id.push('분자량 ' + c.molecularWeight);
      if (c.iupac) id.push('IUPAC ' + c.iupac);
      if (id.length) bullets.push(`PubChem 확인 — ${id.join(' · ')}`);
      if (c.ghs && ((c.ghs.h || []).length || c.ghs.signal)) {
        bullets.push(`GHS: ${[c.ghs.signal].concat((c.ghs.h || []).slice(0, 5)).filter(Boolean).join(' · ')}`);
      }
      bullets.push(`국내 규제(화관법·산안법·위험물안전관리법) 지정 여부는 확인되지 않았습니다 — KReACH 화학물질정보처리시스템·KOSHA MSDS에서 CAS ${c.cas}로 원문을 확인하세요.`);
    } else if (c.source === 'kreach') {
      bullets.push(`KReACH 확인 — ${[c.ko || c.name, c.cas, c.ke].filter(Boolean).join(' · ')}`);
      chemPoints(c).slice(0, 6).forEach((p) => bullets.push(p));
    } else {
      chemPoints(c).slice(0, 6).forEach((p) => bullets.push(p));
    }
  });
  if (missing.length) {
    bullets.push(`CAS ${missing.join(', ')}는 KReACH·내부 DB·PubChem 모두에서 일치하는 물질을 찾지 못했습니다. 번호를 다시 확인하거나 KReACH에서 직접 검색하세요.`);
  }
  if (!bullets.length) bullets.push('CAS 번호를 영문명과 함께 다시 조회해 주세요.');

  const links = [];
  entries.forEach((c) => {
    if (c.pubchemUrl) links.push({ label: `PubChem ${c.name} (CID ${(c.pubchemUrl.split('/').pop() || '')})`, url: c.pubchemUrl, kind: 'chem' });
    else links.push({ label: `PubChem CAS ${c.cas}`, url: 'https://pubchem.ncbi.nlm.nih.gov/#query=' + encodeURIComponent(c.cas), kind: 'chem' });
  });
  links.push({ label: 'KReACH 화학물질정보처리시스템 (국내 규제·함량기준 확인)', url: 'https://kreach.mcee.go.kr/repwrt/mttr/kr/mttrList.do', kind: 'chem' });
  links.push({ label: 'KOSHA MSDS 검색', url: 'https://msds.kosha.or.kr/MSDSInfo/', kind: 'chem' });

  return {
    ok: true,
    question: q,
    intent: ['chem'],
    keywords: casList,
    topics: [],
    answer: {
      headline: head.join(' '),
      bullets: uniqBy(bullets.map((b) => clip(b, 380)), (b) => b).slice(0, 8),
      disclaimer: 'PubChem 식별정보는 참고용입니다. 국내 법규 적용·MSDS는 KReACH(화학물질정보처리시스템)·KOSHA 원문과 관할 기관 기준으로 최종 확인하세요.'
    },
    legal: [],
    kosha: [],
    chem: entries,
    accidents: [],
    lessons: [],
    briefings: [],
    links: uniqBy(links, (l) => l.url).slice(0, 6),
    tabs: [{ label: '화학물질·MSDS', tab: 'chem', q: casList[0] }],
    engine: 'builtin',
    liveLaw: false,
    notes: uniqBy(notes, (n) => n),
    generatedAt: new Date().toISOString()
  };
}

/* -------------------- 선택: 무료 AI 3단 백업 체인 (Gemini → Groq → OpenRouter) --------------------
   · 위에서 조회한 실제 근거(조문·KOSHA·화학물질·사고)만 인용해 실무 기준(목적·수치표·예외·현장 주의)으로 정리한다.
   · 1순위 Gemini(무료 Flash) → 429·503·타임아웃·키 오류면 2순위 Groq(무료 티어) → 3순위 OpenRouter(:free)
   · 셋 다 실패하면 내장 엔진으로 무중단 Fallback(500·빈 화면 없음). 답한 AI 는 engine·llm.provider 에 표기. */
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const GEMINI_BUDGET_MS = Math.max(4000, Number(process.env.GEMINI_BUDGET_MS || 24000));

/* -------------------- 무료 AI 3단 백업 체인: Gemini → Groq → OpenRouter --------------------
   1순위 Gemini(무료 Flash)가 429(일일 한도)·503·타임아웃·키 오류로 실패할 때만
   2순위 Groq(openai/gpt-oss-120b → openai/gpt-oss-20b, 무료 티어),
   Groq도 실패할 때만 3순위 OpenRouter 무료 모델(:free)을 호출한다.
   셋 다 실패하면 기존 내장 엔진이 그대로 답한다(500·빈 화면 없음).
   키는 서버 환경변수로만 쓰고 브라우저로 내보내지 않는다. */
/* -------------------- 요청별 BYOK(Bring Your Own Key) 문맥 --------------------
   · 사용자가 브라우저에서 보낸 본인 키는 이 요청 하나에만 적용되어야 한다(동시 요청끼리 섮이지 않게).
   · handler 에서 AsyncLocalStorage 로 문맥을 열어 두면 answer() 안의 llmAnswer 가 어느 경로로
     불리든 같은 키를 본다. 키는 저장하지 않고 응답·로그에 남기지 않는다. */
const reqStore = new AsyncLocalStorage();
function requestContext() { return reqStore.getStore() || null; }

/* -------------------- 대화 맥락(멀티턴) --------------------
   사용자 요청: "위에 물어본 내용도 기억해서 대화가 되도록 … 아세톤을 물어보면 답하고
   다음에 '그것'이라고 칭해도 연결된 답이 나올 수 있도록".
   프론트엔드(agent.js)가 최근 대화 턴을 history 로 보내면
     ① LLM 프롬프트의 <대화맥락>에 넣어 지시어(그것·그거·이거)를 이어 받게 하고,
     ② 이번 질문에서 물질·법령·주제가 잡히지 않는 후속 질문이면 직전 대화의 물질명·질문을
        검색어에 이어 붙여, 화학물질 근거·법령 검색·목록 대조가 비지 않게 한다. */
const HISTORY_MAX_TURNS = 10;
const HISTORY_TEXT_MAX = 700;
function normalizeHistory(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  raw.slice(-HISTORY_MAX_TURNS).forEach((h) => {
    if (!h) return;
    if (typeof h === 'string') {
      const t = String(h).replace(/\s+/g, ' ').trim();
      if (t) out.push({ role: 'user', text: t.slice(0, HISTORY_TEXT_MAX) });
      return;
    }
    const role = /^(assistant|ai|bot|answer|a)$/i.test(String(h.role || '')) ? 'assistant' : 'user';
    const text = String(h.text != null ? h.text : (h.content != null ? h.content : h.markdown != null ? h.markdown : '')).replace(/\s+/g, ' ').trim();
    if (!text) return;
    out.push({ role, text: text.slice(0, HISTORY_TEXT_MAX) });
  });
  return out;
}
function historyForPrompt() {
  const ctx = requestContext();
  return (ctx && ctx.history) || [];
}
/* 후속 질문 판별 — 지시어로 이어 묻거나, 주어를 생략한 아주 짧은 질문 */
const FOLLOWUP_RE = /(그것|그거|그건|그게|그\s*물질|그\s*화학|해당\s*(?:물질|화학물질|성분|제품)|이것|이거|이건|이게|동일\s*물질|같은\s*물질|앞서|앞의|방금|위\s*질문|아까|그럼|그러면)/;
function contextualQuery(asked) {
  const q0 = String(asked == null ? '' : asked);
  const hist = historyForPrompt();
  if (!hist.length) return q0;
  const n = norm(q0);
  const follow = FOLLOWUP_RE.test(n);
  /* 이번 질문이 스스로 물질·법령·주제를 말했으면 그대로 검색한다 */
  const hasOwn = detectChem(q0).length > 0
    || namedLawsIn(q0).length > 0
    || detectTopics(q0, expandTerms(tokenize(q0))).length > 0;
  if (hasOwn && !follow) return q0;
  if (!hasOwn && !follow && n.length > 20) return q0;
  const picks = [];
  hist.slice().reverse().forEach((h) => {
    if (picks.length >= 2) return;
    if (h.role !== 'user') return;
    const t = String(h.text || '').trim();
    if (t) picks.push(t.slice(0, 120));
  });
  const chemNames = [];
  hist.slice().reverse().forEach((h) => {
    detectChem(String(h.text || '')).forEach((x) => {
      const nm = x && x.s && x.s.name;
      if (nm && chemNames.indexOf(nm) < 0) chemNames.push(nm);
    });
  });
  const carry = chemNames.concat(picks).join(' ').trim();
  return carry ? (q0 + ' ' + carry).trim() : q0;
}

const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_REFERER = process.env.OPENROUTER_REFERER || 'https://hse-hub-mu.vercel.app';
const OPENROUTER_TITLE = 'HSE-Hub';
/* Gemini 한 단계에 줄 시간 / 체인 전체에 줄 시간(앞단 근거 조회 시간까지 더해 maxDuration 45초 안에서 끝낸다) */
const GEMINI_PHASE_MS = Math.min(GEMINI_BUDGET_MS, Math.max(6000, Number(process.env.GEMINI_PHASE_MS || 12000)));
const AI_TOTAL_BUDGET_MS = Math.max(9000, Number(process.env.AI_TOTAL_BUDGET_MS || 30000));
/* Groq·OpenRouter 는 Cloudflare 가 기본 런타임 UA 를 막는 경우가 있어 브라우저 UA 를 함께 보낸다 */
const CHAT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const GEMINI_SYSTEM = [
  '너는 한국 HSE(보건·안전·환경) 실무자를 돕는 법규·기술기준 정리 도우미다.',
  '<근거>는 HSE-Hub가 방금 국가법령정보센터·KOSHA·내부 DB·실시간 API에서 실제로 조회한 자료다.',
  '',
  '[최우선 원칙 — 확인된 것만 말한다. 없는 이야기를 지어내지 않는다]',
  '1. <근거>에 없는 사실은 답에 쓰지 않는다. 특히 다음은 <근거>에 적힌 값만 그대로 쓴다: 과거 개정·제정 연도와 개정 이력, 개정·제외·예외의 사유, 조문 번호, 별표 번호, 수치·기한·주기, 고시 번호·시행일. <근거>에 없으면 그 자리에 "제공된 법령·DB 근거에서 확인되지 않음"이라고 적고 넘어간다.',
  '2. 어떤 물질·시설·업종이 "비대상"일 때 "과거에는 대상이었으나 ○○년 개정으로 제외되었다" 같은 배경·연혁·사유를 추측해 붙이지 않는다. 근거에 그런 이력이 없으면 비대상(또는 해당)이라는 사실만 적는다.',
  '3. 근거끼리 충돌하면 더 구체적인 조문·수치를 우선하고, 판단이 서지 않으면 "확인 필요"라고 적는다.',
  '4. 인사말·서론·되묻기 없이 결론부터 쓴다. 한국어로 쓴다.',
  '5. 표의 행·열은 근거에 적힌 구간만 그대로 옮긴다. 근거에 없는 구간·수치를 추정해 채우지 않는다.',
  '6. 제공된 근거 데이터가 질문의 핵심 주제와 직접 관련이 없다면 절대 억지로 인용하거나 연결하지 말고 무시한다. 질문이 A와 B의 관계·개념을 묻는데 근거가 무관한 조문·지침(예: 다른 법령이 법령명을 인용만 한 조문, 엉뚱한 KOSHA 지침)이면 그것은 근거가 아니다.',
  '7. 질문이 개념·법령 간 관계·실무 비교(예: "근로기준법과 산업안전보건법의 관계")일 때는 억지로 "수치·배수별 기준" 표를 만들지 말고, 질문 의도에 맞게 일반법(근로기준법)과 특별법(산업안전보건법)의 관계, 적용 대상·목적 차이, 상호 연계(근로기준법 제76조의 위임, 산업안전보건법 제2조·제3조·제28조 등 근거에 있는 조문)를 명확하게 정리한다.',
  '8. "근거: …" 줄도 실제로 답변에 인용한 관련 법령·지침만 적고, 무관한 조문은 쓰지 않는다.',
  '9. 한국어로만 쓴다. 한자·중국어·일본어 글자나 외국어 단어를 섞지 않는다(예: "유해气体" → "유해가스").',
  /* 수식은 화면(agent.js mdToHtml)이 LaTeX을 렌더하지 않아 `$\frac{Q_1}{D_1}$`가 그대로 보였다 — 일반 문자로 쓰게 한다 */
  '10. 수식은 LaTeX로 쓰지 않는다. `$`, `$$`, `\\(`, `\\frac`, `\\Sigma`, `\\times`, `_{}` 같은 문법을 쓰지 말고 "배수 합계 = Q1/D1 + Q2/D2 + …", "Σ(Q/D)"처럼 일반 문자·유니코드로 적는다. 계산 예는 "250 L ÷ 200 L = 1.25배"처럼 한 줄로 쓴다.',
  '11. 업종·대상·물질처럼 법령이 열거한 목록은 <근거>에 적힌 것만 그대로 인용하고 항목을 더하거나 빼거나 이름을 바꾸지 않는다. <근거>에 확정 목록(예: PSM_확정목록)이 있으면 그 목록을 순서까지 그대로 쓰고, 목록이 없으면 "근거에 목록 없음"이라고 적는다. "7대 업종"처럼 개수를 먼저 정해 놓고 항목을 맞추지 않는다.',
  '12. 조문·별표 번호가 확실하지 않으면 번호를 아예 쓰지 말고 기준 내용만 설명한 뒤 원문(국가법령정보센터 law.go.kr) 확인을 안내한다. <근거>에 있는 번호를 비슷해 보이는 다른 번호로 바꿔 쓰지 않는다.',
  '13. 어떤 물질이 어떤 규제의 "대상·비대상"인지 묻는 질문은 <근거>의 화학물질 근거(화관법·산안법·위험물·환경규제의 해당/비대상 값)와 확인된 목록만 보고 판정한다. 근거의 값이 "확인되지 않음"이면 비대상이라고 단정하지 말고 "확인되지 않음"이라고 적는다.',
  /* 판정 라벨("없음"·"포함") 뒤에 어미를 이어 붙여 "없음하지만" 같은 비문이 나왔다(사용자 제보 IMG_9856) */
  '14. 판정 라벨을 문장에 이어 붙이지 않는다. "없음하지만"·"포함하지만"·"제외하지만"·"없음”하지만" 같은 비문을 쓰지 말고 "목록에 없다", "포함되어 있지 않다", "면제물질로 지정되어 있다"처럼 서술형으로 쓴다. 목록 대조 결과는 표·불렛에서는 라벨로 적어도 되지만, 문장 속에서는 서술형으로 풀어 쓴다.',
  '15. <대화맥락>이 있으면 지시어(그것·그거·그건·이거·이것·해당 물질)는 그 대화에서 마지막으로 다룬 대상(물질·법령·주제)을 가리킨다. 이어 묻는 질문에는 답변 첫 문장에서 그 대상이 무엇인지 밝혀 대화가 이어짐을 드러내고, <대화맥락>에 없는 새로운 사실을 지어내지 않는다.',
  '',
  '[출력 형식] 마크다운',
  '- 첫 1~3문장: 핵심 결론(무엇이 기준이고 어느 법령·조문인지).',
  '- 이어서 필요한 소제목 2~4개: "### 1. 적용 기준", "### 2. 수치·배수별 기준", "### 3. 예외·감면", "### 4. 현장 주의사항" 중 해당되는 것만.',
  '- 여러 구간(배수·용량·주기·거리)으로 나뉘는 수치를 다루는 질문에서만 마크다운 표로 정리한다. 표는 2~4열, 셀은 12자 안팎의 짧은 말로 쓴다. 개념·관계·적용 대상 비교 질문에는 표를 만들지 않는다.',
  '- 표 셀 안에서 여러 값을 나열할 때는 <br> 태그를 쓰지 말고 "·"로 이어 쓴다(셀 안 줄바꿈 금지).',
  '- 목록은 "- " 불릿, 한 문장은 60자 안팎으로 짧게.',
  '- 마지막 줄은 "근거: 법령명 조문, KOSHA 코드"처럼 실제 인용한 근거만 나열한다. 확인하지 못한 항목은 그 위에 "근거에서 확인되지 않음: …"으로 적는다.',
  '- 전체 900자 안팎, 길어도 1,400자를 넘기지 않는다.'
].join('\n');

function geminiPrompt(question, evidence, builtin, typeHint) {
  const hist = historyForPrompt();
  return [
    '<질문>', String(question || '').slice(0, 300), '</질문>',
    ...(hist.length
      ? ['', '<대화맥락 — 같은 대화에서 바로 앞에 오간 질문과 답변. 지시어는 이 맥락의 대상을 가리킨다>',
        ...hist.slice(-HISTORY_MAX_TURNS).map((h) => (h.role === 'user' ? '사용자: ' : '답변: ') + String(h.text || '').slice(0, HISTORY_TEXT_MAX)),
        '</대화맥락>']
      : []),
    ...(typeHint ? ['', '<질문유형>', String(typeHint).slice(0, 300), '</질문유형>'] : []),
    '',
    '<근거>', JSON.stringify(evidence).slice(0, 18000), '</근거>',
    '',
    '<내장엔진 요약 — 문장을 그대로 옮기지 말고 사실 확인용으로만 참고>',
    String((builtin && builtin.headline) || '').slice(0, 700),
    '</내장엔진 요약>'
  ].join('\n');
}

async function geminiCall(model, prompt, timeoutMs, keyOverride) {
  const key = keyOverride || process.env.GEMINI_API_KEY;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  /* Flash 3.x는 thinking 토큰이 출력 한도를 잡아먹어 답변이 중간에 잘린다.
     thinkingLevel low로 두면 4~6초에 완결된 답변이 나온다(thinking 미지원 lite 모델은 설정하지 않는다). */
  const baseGen = { temperature: 0.25, topP: 0.9, maxOutputTokens: 4096 };
  let gen = /-lite/.test(model) ? Object.assign({}, baseGen) : Object.assign({ thinkingConfig: { thinkingLevel: 'low' } }, baseGen);
  const send = async (generationConfig) => {
    const res = await fetch(`${GEMINI_ENDPOINT}/${model}:generateContent`, {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json','x-goog-api-key':key },
      signal: ctl.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: GEMINI_SYSTEM }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig
      })
    });
    const text = await res.text();
    let j = {};
    try { j = JSON.parse(text); } catch (e) { j = {}; }
    return { res, j, rawText: text };
  };
  try {
    let r = await send(gen);
    /* 오류 인식형 400 정책: 응답이 thinkingConfig 등 옵션을 명시적으로 거절할 때만
       그 옵션을 빼서 한 번 더(매번 payload 변경). 일반 400·사유 미상 400 → 재시도 0. */
    const sentConfigs = new Set([JSON.stringify(gen)]);
    for (let retryN = 0; r.res.status === 400 && retryN < 2; retryN++) {
      const next = HTTP400.nextGenerationConfigOn400(gen, r.j, r.rawText);
      if (!next) break;
      const nextKey = JSON.stringify(next);
      if (sentConfigs.has(nextKey)) break;
      sentConfigs.add(nextKey);
      gen = next;
      r = await send(gen);
    }
    const { res, j } = r;
    if (!res.ok) {
      const msg = (j && j.error && j.error.message) || '';
      return { ok: false, status: res.status, reason: 'provider_http_error' };
    }
    const cand = ((j.candidates || [])[0]) || {};
    const parts = (cand.content && cand.content.parts) || [];
    const out = parts.map((p) => p.text || '').join('').trim();
    if (!out) {
      const why = (j.promptFeedback && j.promptFeedback.blockReason) || cand.finishReason || 'empty';
      return { ok: false, status: 200, reason: 'provider_empty' };
    }
    if(RESPONSE.hasCredential(out,undefined))return {ok:false,status:200,kind:'error',reason:'provider_response_blocked'};
    return { ok: true, text: out, truncated: cand.finishReason === 'MAX_TOKENS' };
  } catch (e) {
    return { ok: false, status: 0, reason: ctl.signal.aborted ? 'timeout' : 'provider_transport_error' };
  } finally {
    clearTimeout(timer);
  }
}

/* LaTeX 수식이 `$배수 합계(\Sigma) = \frac{Q_1}{D_1} + …$`처럼 원문으로 노출되던 문제.
   프롬프트로 막고도 Gemini가 수식을 쓰는 경우가 있어 서버에서 한 번 더 일반 문자로 바꿔 내보낸다. */
function stripLatex(src) {
  let s = String(src == null ? '' : src);
  if (!/[\\$]/.test(s)) return s;
  /* 문서 어딘가에 LaTeX 명령이 있으면 $...$는 모두 수식으로 본다($Q$·$D$ 같은 한 글자 수식) */
  const mathDoc = /\\[A-Za-z]|\$\$/.test(s);
  s = s.replace(/\\\\\s*\n/g, '\n');
  s = s.replace(/\$\$([\s\S]*?)\$\$/g, ' $1 ');
  s = s.replace(/\\\[([\s\S]*?)\\\]/g, ' $1 ');
  s = s.replace(/\\\(([\s\S]*?)\\\)/g, ' $1 ');
  /* $…$는 안에 수식 기호가 있을 때만 벗긴다(가격 표기의 $는 건드리지 않는다) */
  s = s.replace(/\$([^$\n]{1,160}?)\$/g, (m, inner) => {
    const mathy = mathDoc || /[\\^_{}=+]/.test(inner) || /^[A-Za-z][A-Za-z0-9_^]*$/.test(inner.trim());
    return mathy ? ' ' + inner + ' ' : m;   /* '$5 … $10' 같은 가격 표기는 건드리지 않는다 */
  });
  for (let i = 0; i < 3; i++) s = s.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)');
  s = s.replace(/\\[dt]?frac\s*([^\s{]+)\s*([^\s}]+)/g, '$1/$2');
  const greek = {
    Sigma: 'Σ', sigma: 'σ', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', pi: 'π',
    times: '×', cdot: '·', div: '÷', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠',
    approx: '≈', sum: 'Σ', infty: '∞', pm: '±', mp: '∓', to: '→', rightarrow: '→',
    dots: '…', ldots: '…', cdots: '…', quad: ' ', qquad: ' '
  };
  s = s.replace(/\\([A-Za-z]+)/g, (m, name) => (greek[name] !== undefined ? greek[name] : ''));
  s = s.replace(/[_^]\{([^{}]*)\}/g, '$1').replace(/[_^]([A-Za-z0-9])/g, '$1');
  s = s.replace(/[{}]/g, '');
  s = s.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+\n/g, '\n');
  return s;
}

/* ---- 근거 밖 사실 차단(후처리) ----
   시스템 프롬프트로 금지해도 모델이 "2010년 개정으로 제외" 같은 문장을 넣는 경우가 있어 서버에서 한 번 더 검사한다.
   · <근거>에 없는 개정·제정 연도를 말하는 문장은 지운다.
   · <근거>에 없는 조문(제N조)·별표(별표 N)·고시 번호는 번호 없이 바꾼다.
   무엇을 바꿨는지는 호출부가 notes로 사용자에게 알린다. */
function sanitizeGroundedAnswer(md, evidenceText) {
  const src = String(md || '');
  const ev = norm(evidenceText || '');
  const changed = { 연혁: 0, 조문: 0, 별표: 0, 고시: 0 };
  if (!src) return { text: src, changed };

  const REVISION_CLAIM = /(19|20)\d{2}\s*년[^.\n]{0,40}?(개정|제정|신설|폐지|제외|추가\s*지정|지정\s*해제|변경)/;
  const sentences = (line) => line.split(/(?<=[.!?])\s+(?=[^\s])/);

  /* 어떤 법령명 안에서 이 번호가 근거에 적혀 있는지 — 법령명이 근거에 없으면 근거 밖 인용이다 */
  const citeSupported = (lawRaw, token) => {
    const nTok = norm(token);
    const raw = String(lawRaw || '').replace(/[「」『』]/g, '').trim();
    if (!raw) return ev.indexOf(nTok) > -1;
    /* "대기환경보전법 시행령"처럼 긴 이름부터 찾아 가장 구체적인 법령명으로 판정한다(조각 "시행령"으로 느슨해지지 않게) */
    const words = raw.split(/\s+/).filter(Boolean);
    const cands = [];
    for (let i = 0; i < words.length; i++) cands.push(norm(words.slice(i).join(' ')));
    const known = cands.filter((x) => x.length >= 2 && /[법령규칙고시]/.test(x) && ev.indexOf(x) > -1);
    if (!known.length) return false;
    const nLaw = known[0];
    let i = ev.indexOf(nLaw);
    while (i > -1) {
      const win = ev.slice(i, i + nLaw.length + 60);
      if (win.indexOf(nTok) > -1) return true;
      i = ev.indexOf(nLaw, i + 1);
    }
    return false;
  };

  const lines = src.split('\n').map((line) => {
    /* 표 행·제목·불릿 머리는 문장 단위로 쪼개도 그대로 이어진다 */
    const prefixMatch = line.match(/^(\s*(?:[-*]|\d+\.|#+|>|\|)[^가-힣\w]*\s*)/);
    const prefix = prefixMatch ? prefixMatch[1] : '';
    const body = prefix ? line.slice(prefix.length) : line;
    const kept = [];
    sentences(body).forEach((s) => {
      const m = s.match(REVISION_CLAIM);
      if (m) {
        const year = m[0].match(/(19|20)\d{2}/)[0];
        /* 근거에 그 연도가 실제로 적혀 있을 때만 개정 연도 서술을 남긴다 */
        if (ev.indexOf(norm(year + '년')) < 0) { changed.연혁 += 1; return; }
      }
      kept.push(s);
    });
    let outLine = prefix + kept.join(' ').trim();
    if (!outLine.trim() && prefix.trim()) return '';

    outLine = outLine.replace(/([「『]?[가-힣ㆍ·]{2,30}(?:\s+시행령|\s+시행규칙)?[」』]?\s*)?(제\s*\d+\s*조(?:의\d+)?)/g, (m, lawRaw, art) => {
      if (citeSupported(lawRaw, art)) return m;
      changed.조문 += 1;
      return lawRaw ? lawRaw + '해당 조문' : '해당 조문';
    });
    outLine = outLine.replace(/별표\s*\d+(?:의\d+)?/g, (m) => {
      if (ev.indexOf(norm(m)) > -1) return m;
      changed.별표 += 1;
      return '해당 별표';
    });
    outLine = outLine.replace(/제\s*(?:19|20)\d{2}\s*-\s*\d+\s*호/g, (m) => {
      if (ev.indexOf(norm(m)) > -1) return m;
      changed.고시 += 1;
      return '해당 고시';
    });
    return outLine.replace(/[ \t]{2,}/g, ' ').replace(/\s+$/, '');
  }).filter((l, i, arr) => !(l === '' && arr.slice(0, i).join('').trim() === ''));

  let text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const total = changed.연혁 + changed.조문 + changed.별표 + changed.고시;
  if (total) {
    text += '\n\n※ 근거에서 확인되지 않은 개정 연도·조문·별표 표기는 지우거나 "해당 조문·별표"로 바꿨습니다. 원문(국가법령정보센터 law.go.kr)에서 확인하세요.';
  }
  return { text, changed };
}

/* 판정 라벨("없음"·"포함") 뒤에 하-어미가 바로 붙어 "없음하지만"·"없음”하지만" 같은 비문이 나왔다(사용자 제보 IMG_9856).
   프롬프트로 막고도 모델이 라벨을 그대로 문장에 이어 붙이는 경우가 있어 서버에서 한 번 더 서술형으로 바꾼다.
   “포함하지만”은 동사 활용(포함하다 + 지만)으로도 쓰이므로, 인용부호가 붙은 라벨일 때만 고친다. */
function fixAwkwardParticles(md) {
  let s = String(md == null ? '' : md);
  let fixed = 0;
  const sub = (re, to) => {
    s = s.replace(re, (...m) => { fixed += 1; return to; });
  };
  /* '없음'은 명사라 하-어미가 바로 붙으면 항상 비문이다.
     “없음”하지만처럼 인용부호로 감싼 라벨은 여는 부호까지 함께 걷어 낸다(“만 남지 않게). */
  sub(/[“"'‘]?없음["'”’]?\s*하지만/g, '없지만');
  sub(/[“"'‘]?없음["'”’]?\s*하므로/g, '없으므로');
  sub(/[“"'‘]?없음["'”’]?\s*하며/g, '없으며');
  sub(/[“"'‘]?없음["'”’]?\s*하고/g, '없고');
  sub(/[“"'‘]?미포함["'”’]?\s*하지만/g, '미포함이지만');
  /* 인용부호로 라벨임을 밝힌 경우("포함"하지만)만 서술형으로 되돌린다 */
  sub(/(포함)["'”’]\s*하지만/g, '포함되지만');
  sub(/(제외)["'”’]\s*하지만/g, '제외되지만');
  sub(/(해당)["'”’]\s*하지만/g, '해당하지만');
  sub(/(면제)["'”’]\s*하지만/g, '면제되지만');
  return { text: s, fixed };
}

function groundingNote(changed) {
  if (!changed) return '';
  const bits = [];
  if (changed.연혁) bits.push('근거에 없는 개정 연도·이력 문장 ' + changed.연혁 + '곳 삭제');
  if (changed.조문) bits.push('확인되지 않은 조문 번호 ' + changed.조문 + '곳');
  if (changed.별표) bits.push('확인되지 않은 별표 번호 ' + changed.별표 + '곳');
  if (changed.고시) bits.push('확인되지 않은 고시 번호 ' + changed.고시 + '곳');
  if (!bits.length) return '';
  return '답변에서 근거로 확인되지 않은 표기를 정리했습니다(' + bits.join(', ') + '). 원문(law.go.kr)에서 확인하세요.';
}

/* 1순위 — Gemini 단독 시도 */
async function geminiPhase(prompt) {
  if (!process.env.GEMINI_API_KEY) return { failed: true, reason: 'no_key' };
  /* [FREE-MODEL-GUARD] 빈 선택 모델은 제공자 호출 0으로 명시 스킵 */
  if (!SELECTED_GEMINI_MODELS.length) return { failed: true, reason: FMG.NO_APPROVED_MODEL };
  const started = Date.now();
  let lastErr = '';
  for (const model of SELECTED_GEMINI_MODELS) {
    const left = GEMINI_PHASE_MS - (Date.now() - started);
    if (left < 2500) { lastErr = lastErr || 'budget'; break; }
    let r = await geminiCall(model, prompt, Math.min(12000, left));
    /* 무료 티어의 일시적 503(수요 급증)·429(한도)는 곧 풀린다 — 시간이 남으면 같은 모델로 한 번 더 시도한다 */
    if (!r.ok && (r.status === 503 || r.status === 429 || r.status === 0)
      && (GEMINI_PHASE_MS - (Date.now() - started)) > 6000) {
      await new Promise((res) => setTimeout(res, 600));
      const left2 = GEMINI_PHASE_MS - (Date.now() - started);
      if (left2 > 3000) r = await geminiCall(model, prompt, Math.min(12000, left2));
    }
    if (r.ok && r.text.length >= 80) {
      return { markdown: stripLatex(r.text), model, ms: Date.now() - started, truncated: !!r.truncated };
    }
    lastErr = model + ' ' + (r.status || '') + ' ' + (r.reason || '');
  }
  return { failed: true, reason: lastErr };
}

/* OpenAI 호환 chat/completions 호출 — Groq·OpenRouter 공용 */
async function chatCompletion(opts) {
  const endpoint = opts.endpoint;
  const key = opts.key;
  const model = opts.model;
  const timeoutMs = opts.timeoutMs;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const body = {
    model: model,
    messages: [
      { role: 'system', content: String(opts.system || '') },
      { role: 'user', content: String(opts.prompt || '') }
    ],
    temperature: 0.25,
    top_p: 0.9,
    max_tokens: opts.maxTokens || 2048
  };
  /* gpt-oss 계열은 reasoning 토큰이 출력 한도를 다 먹어 본문이 비는 경우가 있어 낮춘다 */
  if (opts.reasoningEffort) body.reasoning_effort = opts.reasoningEffort;
  const headers = Object.assign({
    'Content-Type': 'application/json',
    'User-Agent': CHAT_USER_AGENT,
    Authorization: 'Bearer ' + key
  }, opts.headers || {});
  try {
    const res = await fetch(endpoint, {
      method: 'POST', redirect: 'error',
      headers: headers,
      signal: ctl.signal,
      body: JSON.stringify(body)
    });
    const text = await res.text();
    let j = {};
    try { j = JSON.parse(text); } catch (e) { j = {}; }
    if (!res.ok) {
      const err = (j && j.error) || {};
      const msg = typeof err === 'string' ? err : (err.message || err.code || '');
      return { ok: false, status: res.status, reason: 'provider_http_error' };
    }
    const ch = ((j && j.choices) || [])[0] || {};
    const out = String((ch.message && ch.message.content) || '').trim();
    if (!out) return { ok: false, status: 200, reason: 'provider_empty' };
    if(RESPONSE.hasCredential(out,undefined))return {ok:false,status:200,kind:'error',reason:'provider_response_blocked'};
    return { ok: true, text: out, truncated: ch.finish_reason === 'length' };
  } catch (e) {
    return { ok: false, status: 0, reason: ctl.signal.aborted ? 'timeout' : 'provider_transport_error' };
  } finally {
    clearTimeout(timer);
  }
}

/* 2순위 — Groq(무료 티어) */
async function groqPhase(prompt, started) {
  if (!process.env.GROQ_API_KEY) return { failed: true, reason: 'no_key' };
  /* [FREE-MODEL-GUARD] 빈 선택 모델은 제공자 호출 0으로 명시 스킵 */
  if (!SELECTED_GROQ_MODELS.length) return { failed: true, reason: FMG.NO_APPROVED_MODEL };
  const errs = [];
  for (const model of SELECTED_GROQ_MODELS) {
    const left = AI_TOTAL_BUDGET_MS - (Date.now() - started);
    if (left < 6000) { errs.push('budget'); break; }
    const r = await chatCompletion({
      endpoint: GROQ_ENDPOINT,
      key: process.env.GROQ_API_KEY,
      model: model,
      system: GEMINI_SYSTEM,
      prompt: prompt,
      timeoutMs: Math.min(10000, left - 3000),
      maxTokens: 2048,
      reasoningEffort: 'low'
    });
    if (r.ok && r.text.length >= 80) {
      return { markdown: stripLatex(r.text), model: model, ms: Date.now() - started, truncated: !!r.truncated };
    }
    errs.push('groq ' + model + ' ' + (r.status || '') + ' ' + (r.reason || ''));
  }
  return { failed: true, reason: errs.join(' | ') };
}

/* 3순위 — OpenRouter 무료 모델(:free). HTTP-Referer·X-Title 헤더는 OpenRouter 권장 표기다.
   무료 티어는 분당 요청 한도로 429 가 종종 나므로 첫 모델은 짧게 한 번 더 시도한다. */
async function openRouterPhase(prompt, started) {
  if (!process.env.OPENROUTER_API_KEY) return { failed: true, reason: 'no_key' };
  /* [FREE-MODEL-GUARD] 빈 선택 모델은 제공자 호출 0으로 명시 스킵 */
  if (!SELECTED_OPENROUTER_MODELS.length) return { failed: true, reason: FMG.NO_APPROVED_MODEL };
  const errs = [];
  for (const model of SELECTED_OPENROUTER_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const left = AI_TOTAL_BUDGET_MS - (Date.now() - started);
      if (left < 4000) { errs.push('budget'); return { failed: true, reason: errs.join(' | ') }; }
      const r = await chatCompletion({
        endpoint: OPENROUTER_ENDPOINT,
        key: process.env.OPENROUTER_API_KEY,
        model: model,
        system: GEMINI_SYSTEM,
        prompt: prompt,
        timeoutMs: Math.min(20000, left - 1000),
        /* :free 추론형 모델은 thinking 토큰이 본문을 밀어내므로 넉넉히 준다 */
        maxTokens: 4000,
        headers: { 'HTTP-Referer': OPENROUTER_REFERER, 'X-Title': OPENROUTER_TITLE }
      });
      if (r.ok && r.text.length >= 80) {
        return { markdown: stripLatex(r.text), model: model, ms: Date.now() - started, truncated: !!r.truncated };
      }
      errs.push('openrouter ' + model + ' ' + (r.status || '') + ' ' + (r.reason || ''));
      /* 429(분당 한도)만 짧게 쉬고 한 번 더, 나머지는 다음 모델로 */
      if (r.status !== 429 || attempt > 0) break;
      await new Promise((res) => setTimeout(res, 900));
    }
  }
  return { failed: true, reason: errs.join(' | ') };
}

/* 0순위 — 사용자가 연결한 본인 키(BYOK). 실패하면 kind(auth/quota/timeout/error)로 알려 준다. */
async function userKeyPhase(prompt, userKey, started) {
  const models = BYOK.modelsFor(userKey.provider, 'text');
  const errs = [];
  let kind = 'error';
  for (const model of models) {
    const left = AI_TOTAL_BUDGET_MS - (Date.now() - started);
    if (left < 4000) { errs.push('budget'); break; }
    const r = BYOK.callProvider({
      provider: userKey.provider,
      apiKey: userKey.apiKey,
      model: model,
      system: GEMINI_SYSTEM,
      prompt: prompt,
      maxTokens: 4096,
      timeoutMs: Math.min(20000, Math.max(6000, left - 2000))
    });
    const res = await r;
    if (res.ok && res.text.length >= 80) {
      return { markdown: stripLatex(res.text), model: model, ms: Date.now() - started, truncated: !!res.truncated };
    }
    kind = res.kind || 'error';
    errs.push(model + ' ' + (res.status || '') + ' ' + (res.reason || ''));
    /* 키 자체가 잘못됐으면 다른 모델도 같다 — 바로 멈춘다 */
    if (kind === 'auth') break;
  }
  return { failed: true, kind: kind, reason: errs.join(' | ').slice(0, 240) };
}

/* 무료 AI 3단 체인 — 실제로 답한 AI 를 provider 로 돌려준다. 모두 실패하면 failed. */
async function llmAnswer(question, evidence, builtin, typeHint) {
  /* 익명 체험 계약 — 로그인 전에는 서버 AI(및 BYOK)를 호출하지 않고 내장 검색만 돌려준다.
     (책임자 결정으로 HSE_AGENT_ANON_AI=allow 를 명시한 경우에만 예전처럼 허용) */
  const ctxGate = requestContext();
  if (ctxGate && ctxGate.aiAllowed === false) {
    return { failed: true, reason: ctxGate.aiDeniedReason || 'ai_requires_login' };
  }
  const started = Date.now();
  const prompt = geminiPrompt(question, evidence, builtin, typeHint);
  /* 후처리 검사가 대조할 근거 — 프롬프트에 넣은 근거 + 내장엔진 요약(이미 확인된 값) */
  const evidenceText = JSON.stringify(evidence || {}) + '\n' + String((builtin && builtin.headline) || '')
    + '\n' + ((builtin && (builtin.bullets || []).join('\n')) || '');
  const guarded = (res) => {
    if (!res || !res.markdown) return res;
    const s = sanitizeGroundedAnswer(res.markdown, evidenceText);
    /* 근거 밖 표기를 걷어낸 뒤, 남은 "없음하지만" 같은 비문을 한 번 더 다듬는다 */
    const w = fixAwkwardParticles(s.text);
    return Object.assign({}, res, { markdown: w.text, grounding: s.changed, wordingFixed: w.fixed });
  };
  const tries = [];

  /* 0순위: 내 AI 키 — 성공하면 그대로 쓰고, 실패하면 fallbackToServer 설정에 따라 처리한다. */
  const ctx = requestContext();
  const userKey = ctx && ctx.userKey;
  if (userKey) {
    const u = await userKeyPhase(prompt, userKey, started);
    if (u && u.markdown) {
      ctx.usedUserKey = true;
      const g0 = guarded(u);
      return { markdown: g0.markdown, provider: 'user:' + userKey.provider, model: g0.model, ms: Date.now() - started, truncated: !!g0.truncated, grounding: g0.grounding };
    }
    const why = BYOK.messageFor(u && u.kind, userKey.provider);
    if (!userKey.fallbackToServer) {
      const e = new Error('user_key_failed');
      e.userKeyFatal = true;
      e.userKeyProvider = 'user:' + userKey.provider;
      e.userKeyKind = (u && u.kind) || 'error';
      e.userKeyMessage = why + ' 사이트 기본 AI로 자동 전환은 꺼져 있습니다. 키를 다시 확인하거나 사이트 기본 AI로 바꿔 주세요.';
      throw e;
    }
    ctx.userKeyWarning = why + ' 사이트 기본 AI(Gemini·Groq·OpenRouter)로 자동 전환했습니다.';
    tries.push('user:' + userKey.provider + ' ' + ((u && u.reason) || ''));
  }

  /* [FREE-MODEL-GUARD] BYOK 실패 후 서버 체인으로 넘어가는 경우에도 승인 목록 밖 설정이면 제공자 호출 0 */
  if (FREE_MODEL_CONFIG_ERROR) return { failed: true, reason: 'config_free_only_blocked' };

  const g = await geminiPhase(prompt);
  if (g && g.markdown) { const g0 = guarded(g); return { markdown: g0.markdown, provider: 'gemini', model: g0.model, ms: Date.now() - started, truncated: !!g0.truncated, grounding: g0.grounding }; }
  tries.push('gemini ' + ((g && g.reason) || ''));

  const q = await groqPhase(prompt, started);
  if (q && q.markdown) { const q0 = guarded(q); return { markdown: q0.markdown, provider: 'groq', model: q0.model, ms: Date.now() - started, truncated: !!q0.truncated, grounding: q0.grounding }; }
  tries.push((q && q.reason) || 'groq failed');

  const o = await openRouterPhase(prompt, started);
  if (o && o.markdown) { const o0 = guarded(o); return { markdown: o0.markdown, provider: 'openrouter', model: o0.model, ms: Date.now() - started, truncated: !!o0.truncated, grounding: o0.grounding }; }
  tries.push((o && o.reason) || 'openrouter failed');

  return { failed: true, reason: tries.join(' | ').slice(0, 300) };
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

/* -------------------- 개념·법령 관계 질문 전용 답변 --------------------
   '근로기준법과 산업안전보건법의 관계'는 수치·배수표로 답할 질문이 아니다.
   지목된 법령의 목적·적용범위·상호 위임/준용 조문만 근거로 삼고, 다른 법령이 이름만 인용한 조문은 쓰지 않는다. */
const RELATION_PAIR_NOTES = [
  {
    re: /근로기준법/,
    need: /산업안전보건법/,
    notes: [
      '근로기준법은 근로조건의 최저기준을 정하는 일반법, 산업안전보건법은 산업 안전·보건에 관한 사항을 전문적으로 규율하는 특별법 관계입니다(일반 법령·실무 기준).',
      '근로기준법 제76조(안전과 보건)가 “근로자의 안전과 보건에 관하여는 「산업안전보건법」에서 정하는 바에 따른다”고 위임하므로, 안전·보건에 관한 판단은 산업안전보건법이 기준입니다.',
      '산업안전보건법 제2조는 “근로자”를 「근로기준법」 제2조제1항제1호에 따른 근로자로 정의해 적용 대상을 근로기준법과 맞추고, 제28조는 안전보건관리규정에 근로기준법 중 취업규칙 규정을 준용합니다.'
    ]
  }
];

/* 긴 조문(정의 등)은 앞부분만 자르면 상대 법령을 인용한 문장이 잘리므로, 그 문장 주변을 함께 넣는다 */
function articleBody(text, otherNames) {
  const t = String(text || '');
  if (t.length <= 500) return t;
  const at = (otherNames || []).map((n) => lawMentionIndex(t, n)).filter((i) => i > -1).sort((x, y) => x - y)[0];
  if (at == null || at < 380) return clip(t, 500);
  return clip(t, 300) + ' … ' + clip(t.slice(Math.max(0, at - 160), at + 320), 470);
}

async function answerRelation(q, named) {
  const rel = await relationProvisions(named);
  const provisions = rel.provisions;
  if (!provisions.length) return null;
  const names = provisions.map((p) => p.law);
  const notes = [];
  if (rel.liveCount < rel.tried) notes.push('일부 법령은 국가법령정보센터 실시간 조회가 되지 않아 확인된 조문·내장 조문으로 답변했습니다.');

  /* 상대 법령을 직접 인용(위임·준용·정의)한 조문 — 두 법의 관계가 드러나는 자리 */
  const cross = [];
  provisions.forEach((p) => p.articles.forEach((a) => {
    const others = names.filter((n) => norm(n) !== norm(p.law) && norm(a.text).indexOf(norm(n)) > -1);
    if (others.length) cross.push({ law: p.law, no: a.no, title: a.title, text: a.text, others });
  }));

  const legal = [];
  provisions.forEach((p) => p.articles.forEach((a) => legal.push({
    law: p.law, lawShort: p.law, article: a.no, title: a.title,
    point: a.text, target: '', period: '', note: '',
    url: a.url || lawArticlePath(p.law, a.no) || LAW_HOME,
    basis: '의무', source: p.source || 'live'
  })));

  const headline = (() => {
    const pairForLead = RELATION_PAIR_NOTES.find((p) => p.re.test(q) && names.some((n) => p.need.test(n)));
    const roles = names.map((n) => (LAW_ROLES[n] ? `${n}${josa(n, '은', '는')} ${LAW_ROLES[n]}입니다.` : '')).filter(Boolean).join(' ');
    const lead = pairForLead ? pairForLead.notes[0] : roles;
    const linked = uniqBy(cross.map((c) => `${c.law} ${c.no}`), (x) => x).slice(0, 3).join(', ');
    return [
      lead,
      linked ? `${linked}${josa(linked.slice(-1), '이', '가')} 상호 연계 조문입니다.` : '아래 조문에서 두 법의 목적과 적용 범위를 확인하세요.'
    ].filter(Boolean).join(' ');
  })();

  const bullets = [];
  const pair = RELATION_PAIR_NOTES.find((p) => p.re.test(q) && names.some((n) => p.need.test(n)));
  if (pair) pair.notes.slice(1).forEach((n) => bullets.push(n));
  /* 관계가 드러나는 위임·준용·정의 조문을 먼저 */
  cross.forEach((c) => bullets.push(`${c.law} ${c.no}(${c.title}) — ${clip(c.text.replace(/^제\d+조(의\d+)?\s*\([^)]*\)\s*/, ''), 240)}`));
  provisions.forEach((p) => p.articles.forEach((a) => {
    if (cross.some((c) => c.law === p.law && c.no === a.no)) return;
    bullets.push(`${p.law} ${a.no}(${a.title}) — ${clip(a.text.replace(/^제\d+조(의\d+)?\s*\([^)]*\)\s*/, ''), 240)}`);
  }));
  if (!bullets.length) bullets.push('지목된 법령의 목적·적용범위 조문을 확인하지 못했습니다 — 법규·조문 검색에서 법령명으로 직접 조회하세요.');

  const links = [];
  legal.slice(0, 4).forEach((l) => { if (l.url) links.push({ label: `${l.law} ${l.article}`, url: l.url, kind: 'law' }); });

  const out = {
    ok: true,
    question: q,
    intent: ['law'],
    keywords: named.map((n) => n.name).slice(0, 4),
    topics: [],
    answer: {
      headline,
      bullets: uniqBy(bullets.map((b) => clip(b, 380)), (b) => b).slice(0, 8),
      disclaimer: '법령 해석·적용은 원문과 관할 기관 기준으로 최종 판단하세요. KOSHA GUIDE는 법적 강제 의무가 아닌 권고 기준입니다.'
    },
    legal: legal.map((l) => ({
      law: l.law, article: l.article, title: l.title, point: clip(l.point || '', 320),
      period: '', figures: [], url: lawArticlePath(l.law, l.article) || l.url, basis: '의무', source: l.source
    })),
    kosha: [],
    chem: [],
    term: null,
    accidents: [],
    lessons: [],
    briefings: [],
    links: uniqBy(links, (l) => l.url).slice(0, 8),
    tabs: [{ label: '법규·조문 검색', tab: 'laws', q: names[0] }],
    relation: true,
    engine: 'builtin',
    liveLaw: rel.liveCount > 0,
    notes,
    generatedAt: new Date().toISOString()
  };

  const g = await llmAnswer(q, {
    질문유형: '법령 개념·관계 질문',
    지목법령: names,
    법령조문: provisions.map((p) => ({
      법령: p.law, 시행일: p.시행일자 || '',
      조문: p.articles.map((a) => ({ 조문: a.no, 제목: a.title, 본문: articleBody(a.text, names.filter((n) => norm(n) !== norm(p.law))) }))
    })),
    상호인용조문: cross.map((c) => ({ 조문: `${c.law} ${c.no}`, 인용법령: c.others, 본문: clip(c.text, 300) })),
    내장엔진근거: { headline: out.answer.headline, bullets: out.answer.bullets.slice(0, 5) }
  }, out.answer, '개념·법령 관계 질문입니다. 수치·배수별 기준 표를 만들지 말고, 일반법과 특별법의 관계, 적용 대상·목적 차이, 상호 연계 조문(위임·준용·정의)을 중심으로 정리하세요. <근거>에 있는 조문만 인용하고, 무관한 조문·지침은 쓰지 마세요.');

  if (g && g.markdown) {
    out.answer.markdown = g.markdown;
    const gn2 = groundingNote(g.grounding);
    if (gn2) notes.push(gn2);
    out.engine = g.provider || 'gemini';
    out.llm = { provider: g.provider || 'gemini', model: g.model, ms: g.ms, truncated: !!g.truncated };
  } else {
    out.llm = { provider: 'builtin', fallback: !!(g && g.failed), reason: (g && g.reason) || '' };
  }
  return out;
}

/* -------------------- 법정 정의·기준 질문 (중대재해·산업재해) --------------------
   "중대재해란"처럼 용어의 뜻·기준을 묻는 질문은 최근 사고 사례 목록이 아니라 법령의 정의 조문으로 답한다.
   조문 본문은 국가법령정보센터(DRF) 현행 본문을 실시간 조회하고, 조회가 실패한 조문만
   2026-12-11에 직접 확인한 본문으로 채운다. Gemini에도 같은 조문을 근거로 넣어 두 경로의 답을 맞춘다. */
const DEFINITION_CASES_RE = /사례|실제\s*사고|최근\s*(?:\d+\s*(?:년|개월|일|주))?\s*(?:간)?\s*사고|사고\s*목록|발생\s*현황|어떤\s*사고|건수|몇\s*건/;

/* '~란·~이란·정의·개념·뜻'처럼 용어의 뜻을 묻는 질문인지 — 사고 사례를 묻는 말이 있으면 정의 질문이 아니다. */
function isDefinitionQuestion(q) {
  const nq = norm(q);
  if (!nq || DEFINITION_CASES_RE.test(nq)) return false;
  return /(?:이?란|이란)$/.test(nq)
    || /정의|개념|뜻|의미/.test(nq)
    || /(?:란|이란)\s*(?:무엇|뭐|뭔|무슨|어떤|인가요|입니까)/.test(nq)
    || /무엇인가요|무엇입니까|뭐야|뭔가요|뭡니까|무슨\s*뜻/.test(nq);
}

/* 어떤 정의·기준을 물었는지 — all(중대재해 전반) / sanup(중대산업재해) / simin(중대시민재해) */
function majorAccidentKind(q) {
  const nq = norm(q);
  if (!/중대(?:산업|시민)?재해|중처법|중대재해처벌법/.test(nq)) return null;
  if (DEFINITION_CASES_RE.test(nq)) return null;
  const bare = /^(?:중대(?:산업|시민)?재해|중대재해처벌법|중처법)$/.test(nq);
  const defLike = /(?:이?란|이란)|정의|개념|뜻|의미|무슨\s*말|무엇|뭐야|뭔가요|뭡니까|기준|범위|요건|적용\s*대상|언제부터|5인|다르|차이|구분|처벌|벌칙/.test(nq);
  if (!bare && !defLike) return null;
  if (/중대\s*시민\s*재해/.test(nq)) return 'simin';
  if (/중대\s*산업\s*재해/.test(nq)) return 'sanup';
  return 'all';
}

/* 조문 단위 JSON의 본문을 항·호·목까지 펴서 한 문단으로 만든다(정의 조문은 호에 내용이 있다). */
function drfArticleText(u) {
  const parts = [];
  const push = (s) => { const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); if (t) parts.push(t); };
  push(u['조문내용']);
  asList(u['항']).forEach((h) => {
    if (!h || typeof h !== 'object') return;
    push(h['항내용']);
    asList(h['호']).forEach((ho) => {
      if (!ho || typeof ho !== 'object') return;
      push(ho['호내용']);
      asList(ho['목']).forEach((m) => { if (m && typeof m === 'object') push(m['목내용']); });
    });
  });
  asList(u['호']).forEach((ho) => {
    if (!ho || typeof ho !== 'object') return;
    push(ho['호내용']);
    asList(ho['목']).forEach((m) => { if (m && typeof m === 'object') push(m['목내용']); });
  });
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/* 지목 법령의 현행 조문 전부 — 정의 조문은 '정의' 같은 제목으로만 골라낼 수 없어 조문 단위로 받아 둔다. */
const DRF_ARTICLE_CACHE = new Map();
async function drfLawArticles(lawName) {
  if (DRF_ARTICLE_CACHE.has(lawName)) return DRF_ARTICLE_CACHE.get(lawName);
  const search = await drfJson('/lawSearch.do?OC=' + encodeURIComponent(LAW_DRF_OC)
    + '&target=law&type=JSON&query=' + encodeURIComponent(lawName) + '&display=20', 7000);
  const hits = asList(search && search.LawSearch && search.LawSearch.law);
  const exact = hits.find((l) => String(l['법령명한글'] || '') === lawName)
    || hits.find((l) => norm(l['법령명한글']) === norm(lawName));
  if (!exact || !exact['법령일련번호']) return null;
  const svc = await drfJson('/lawService.do?OC=' + encodeURIComponent(LAW_DRF_OC)
    + '&target=law&type=JSON&MST=' + encodeURIComponent(exact['법령일련번호']), 9000);
  const units = asList(svc && svc['법령'] && svc['법령']['조문'] && svc['법령']['조문']['조문단위']);
  const articles = [];
  units.forEach((u) => {
    if (!u || u['조문여부'] !== '조문') return;
    const n = String(u['조문번호'] || '').trim();
    if (!n) return;
    const branch = String(u['조문가지번호'] || '').trim();
    const no = '제' + n + '조' + (branch && branch !== '0' ? '의' + branch : '');
    const text = drfArticleText(u);
    if (!text || /^제\d+장/.test(text)) return;
    articles.push({ no, title: String(u['조문제목'] || '').replace(/\s+/g, ' ').trim(), text });
  });
  const out = articles.length
    ? { law: String(exact['법령명한글'] || lawName), '시행일자': String(exact['시행일자'] || ''), articles }
    : null;
  if (out) DRF_ARTICLE_CACHE.set(lawName, out);
  return out;
}

/* 실시간 조회가 실패했을 때만 쓰는 본문 — 2026-12-11 국가법령정보센터 현행 본문에서 직접 확인한 값. */
const MAJOR_STATIC = {
  '산업안전보건법': {
    '제2조': '제2조(정의) 1. "산업재해"란 노무를 제공하는 사람이 업무에 관계되는 건설물·설비·원재료·가스·증기·분진 등에 의하거나 작업 또는 그 밖의 업무로 인하여 사망 또는 부상하거나 질병에 걸리는 것을 말한다. 2. "중대재해"란 산업재해 중 사망 등 재해 정도가 심하거나 다수의 재해자가 발생한 경우로서 고용노동부령으로 정하는 재해를 말한다.',
    '제3조': '제3조(적용 범위) 이 법은 모든 사업에 적용한다. 다만, 유해·위험의 정도, 사업의 종류, 사업장의 상시근로자 수 등을 고려하여 대통령령으로 정하는 종류의 사업 또는 사업장에는 이 법의 전부 또는 일부를 적용하지 아니할 수 있다.',
    '제54조': '제54조(중대재해 발생 시 사업주의 조치) ① 사업주는 중대재해가 발생하였을 때에는 즉시 해당 작업을 중지시키고 근로자를 작업장소에서 대피시키는 등 안전 및 보건에 관하여 필요한 조치를 하여야 한다. ② 사업주는 중대재해가 발생한 사실을 알게 된 경우에는 고용노동부령으로 정하는 바에 따라 지체 없이 고용노동부장관에게 보고하여야 한다. 다만, 천재지변 등 부득이한 사유가 발생한 경우에는 그 사유가 소멸되면 지체 없이 보고하여야 한다.',
    '제57조': '제57조(산업재해 발생 은폐 금지 및 보고 등) 사업주는 산업재해가 발생하였을 때에는 그 발생 사실을 은폐하여서는 아니 되며, 발생 원인 등을 기록·보존하고 고용노동부령으로 정하는 산업재해에 대해서는 발생 개요·원인, 재발방지 계획 등을 고용노동부장관에게 보고하여야 한다.'
  },
  '산업안전보건법 시행규칙': {
    '제3조': '제3조(중대재해의 범위) 법 제2조제2호에서 "고용노동부령으로 정하는 재해"란 다음 각 호의 어느 하나에 해당하는 재해를 말한다. 1. 사망자가 1명 이상 발생한 재해 2. 3개월 이상의 요양이 필요한 부상자가 동시에 2명 이상 발생한 재해 3. 부상자 또는 직업성 질병자가 동시에 10명 이상 발생한 재해'
  },
  '중대재해 처벌 등에 관한 법률': {
    '제1조': '제1조(목적) 이 법은 사업 또는 사업장, 공중이용시설 및 공중교통수단을 운영하거나 인체에 해로운 원료나 제조물을 취급하면서 안전·보건 조치의무를 위반하여 인명피해를 발생하게 한 사업주, 경영책임자, 공무원 및 법인의 처벌 등을 규정함으로써 중대재해를 예방하고 시민과 종사자의 생명과 신체를 보호함을 목적으로 한다.',
    '제2조': '제2조(정의) 1. "중대재해"란 "중대산업재해"와 "중대시민재해"를 말한다. 2. "중대산업재해"란 「산업안전보건법」 제2조제1호에 따른 산업재해 중 다음 각 목의 어느 하나에 해당하는 결과를 야기한 재해를 말한다. 가. 사망자가 1명 이상 발생 나. 동일한 사고로 6개월 이상 치료가 필요한 부상자가 2명 이상 발생 다. 동일한 유해요인으로 급성중독 등 대통령령으로 정하는 직업성 질병자가 1년 이내에 3명 이상 발생 3. "중대시민재해"란 특정 원료 또는 제조물, 공중이용시설 또는 공중교통수단의 설계, 제조, 설치, 관리상의 결함을 원인으로 하여 발생한 재해로서 다음 각 목의 어느 하나에 해당하는 결과를 야기한 재해를 말한다. 다만, 중대산업재해에 해당하는 재해는 제외한다. 가. 사망자가 1명 이상 발생 나. 동일한 사고로 2개월 이상 치료가 필요한 부상자가 10명 이상 발생 다. 동일한 원인으로 3개월 이상 치료가 필요한 질병자가 10명 이상 발생',
    '제3조': '제3조(적용범위) 상시 근로자가 5명 미만인 사업 또는 사업장의 사업주(개인사업주에 한정한다. 이하 같다) 또는 경영책임자등에게는 이 장의 규정을 적용하지 아니한다.',
    '제4조': '제4조(사업주와 경영책임자등의 안전 및 보건 확보의무) ① 사업주 또는 경영책임자등은 사업주나 법인 또는 기관이 실질적으로 지배·운영·관리하는 사업 또는 사업장에서 종사자의 안전·보건상 유해 또는 위험을 방지하기 위하여 그 사업 또는 사업장의 특성 및 규모 등을 고려하여 다음 각 호에 따른 조치를 하여야 한다.',
    '제6조': '제6조(중대산업재해 사업주와 경영책임자등의 처벌) ① 제4조 또는 제5조를 위반하여 제2조제2호가목의 중대산업재해에 이르게 한 사업주 또는 경영책임자등은 1년 이상의 징역 또는 10억원 이하의 벌금에 처한다. 이 경우 징역과 벌금을 병과할 수 있다. ② 제4조 또는 제5조를 위반하여 제2조제2호나목 또는 다목의 중대산업재해에 이르게 한 사업주 또는 경영책임자등은 7년 이하의 징역 또는 1억원 이하의 벌금에 처한다.'
  }
};

/* 기준 표 — 답변 본문·Gemini 근거·표가 같은 값을 쓰도록 한 곳에 둔다. */
const MAJOR_CRITERIA = [
  {
    구분: '산업안전보건법상 중대재해',
    근거: '산업안전보건법 제2조 제2호 · 시행규칙 제3조',
    사망: '사망자 1명 이상 발생',
    부상: '3개월 이상의 요양이 필요한 부상자가 동시에 2명 이상 발생',
    질병: '부상자 또는 직업성 질병자가 동시에 10명 이상 발생'
  },
  {
    구분: '중대재해처벌법상 중대산업재해',
    근거: '중대재해 처벌 등에 관한 법률 제2조 제2호',
    사망: '사망자 1명 이상 발생',
    부상: '동일한 사고로 6개월 이상 치료가 필요한 부상자가 2명 이상 발생',
    질병: '동일한 유해요인으로 급성중독 등 대통령령으로 정하는 직업성 질병자가 1년 이내에 3명 이상 발생'
  },
  {
    구분: '중대재해처벌법상 중대시민재해',
    근거: '중대재해 처벌 등에 관한 법률 제2조 제3호',
    사망: '사망자 1명 이상 발생',
    부상: '동일한 사고로 2개월 이상 치료가 필요한 부상자가 10명 이상 발생',
    질병: '동일한 원인으로 3개월 이상 치료가 필요한 질병자가 10명 이상 발생'
  }
];

/* 산안법·산안법 시행규칙·중처법의 현행 조문을 실시간 조회하고, 실패분만 확인된 본문으로 채운다. */
async function definitionBasis() {
  const names = ['산업안전보건법', '산업안전보건법 시행규칙', '중대재해 처벌 등에 관한 법률'];
  const got = await Promise.all(names.map((n) => drfLawArticles(n).catch(() => null)));
  const live = new Map();
  let liveCount = 0;
  got.forEach((g, i) => {
    if (!g) return;
    liveCount += 1;
    g.articles.forEach((a) => live.set(names[i] + '|' + a.no, Object.assign({ law: names[i], '시행일자': g['시행일자'] || '', source: 'law.go.kr' }, a)));
  });
  const pick = (law, no) => {
    const hit = live.get(law + '|' + no);
    if (hit && hit.text && hit.text.length >= 20) return hit;
    const st = (MAJOR_STATIC[law] || {})[no];
    if (!st) return null;
    return { law, no, title: (st.match(/\(([^)]*)\)/) || [])[1] || '', text: st, source: 'curation', '시행일자': '' };
  };
  return { pick, liveCount, tried: names.length };
}

function legalCardFromArticle(a, titleOverride) {
  if (!a) return null;
  return {
    law: a.law, lawShort: '', article: a.no, title: titleOverride || a.title || '',
    point: clip(a.text, 620), target: '', period: '', figures: [],
    url: lawArticlePath(a.law, a.urlNo || a.no) || LAW_HOME, basis: '의무', source: a.source || 'curation'
  };
}

/* 중대재해(전반·중대산업재해·중대시민재해)와 산업재해의 법정 정의·기준 답변 */
async function answerLegalDefinition(q, topic) {
  const basis = await definitionBasis();
  const industry = topic === 'industry';
  const wantAll = topic === 'all';
  const wantSanan = wantAll || industry;
  const wantSanup = wantAll || topic === 'sanup' || industry;
  const wantSimin = wantAll || topic === 'simin';

  const aSanan2 = basis.pick('산업안전보건법', '제2조');
  const aSanan3 = basis.pick('산업안전보건법', '제3조');
  const aSanan54 = basis.pick('산업안전보건법', '제54조');
  const aSanan57 = basis.pick('산업안전보건법', '제57조');
  const aRule3 = basis.pick('산업안전보건법 시행규칙', '제3조');
  const aSapa1 = basis.pick('중대재해 처벌 등에 관한 법률', '제1조');
  const aSapa2 = basis.pick('중대재해 처벌 등에 관한 법률', '제2조');
  const aSapa3 = basis.pick('중대재해 처벌 등에 관한 법률', '제3조');
  const aSapa4 = basis.pick('중대재해 처벌 등에 관한 법률', '제4조');
  const aSapa6 = basis.pick('중대재해 처벌 등에 관한 법률', '제6조');

  const c = MAJOR_CRITERIA;
  const nq = norm(q);
  const lawQ = /중대재해처벌법|중처법|중대법/.test(nq);
  const bullets = [];
  let headline = '';

  if (industry) {
    headline = '산업재해는 노무를 제공하는 사람이 업무에 관계되는 건설물·설비·원재료·가스·증기·분진 등에 의하거나 작업 또는 그 밖의 업무로 인하여 사망 또는 부상하거나 질병에 걸리는 것을 말합니다(산업안전보건법 제2조 제1호).';
    bullets.push('정의의 주어가 "근로자"가 아니라 "노무를 제공하는 사람"이라, 근로기준법상 근로자 외에도 도급·용역 등 계약 형식과 관계없이 노무를 제공하는 사람을 포괄하려는 취지입니다(산업안전보건법 제2조 제1호).');
    bullets.push('산업재해보상보험법상 "업무상의 재해"는 보험급여 지급 여부를 정하는 별도 개념으로, 인정 기준은 같은 법 제37조(업무상의 재해의 인정 기준)에 있습니다. 산안법상 산업재해 성립과는 요건·판단 절차가 다릅니다.');
    bullets.push('산업재해 중 산안법 시행규칙 제3조의 기준(사망자 1명 이상 / 3개월 이상 요양 부상자 동시 2명 이상 / 부상자·직업성질병자 동시 10명 이상)에 해당하면 산안법상 "중대재해"가 됩니다.');
    bullets.push('중대재해처벌법의 "중대산업재해"는 별도 기준(사망자 1명 이상 / 동일한 사고로 6개월 이상 치료 부상자 2명 이상 / 동일한 유해요인으로 직업성 질병자 1년 이내 3명 이상)을 충족한 산업재해입니다(중대재해처벌법 제2조 제2호).');
    bullets.push('산업재해가 발생하면 사업주는 산안법 제57조에 따라 은폐하지 않고 발생 원인·재발방지 계획을 기록·보고해야 하고, 중대재해는 제54조에 따라 즉시 작업 중지·근로자 대피 등 조치 후 지체 없이 고용노동부장관에게 보고해야 합니다.');
  } else {
    headline = wantAll
      ? (lawQ
        ? '중대재해처벌법(중대재해 처벌 등에 관한 법률)은 중대재해를 예방하고 시민과 종사자의 생명·신체를 보호하기 위해 사업주·경영책임자등의 안전·보건 확보의무와 처벌을 정한 법률입니다(제1조). 중대재해는 중대산업재해와 중대시민재해로 나뉘고, 그 기준은 제2조에 있습니다.'
        : '중대재해는 「중대산업재해」와 「중대시민재해」를 말하며(중대재해처벌법 제2조 제1호), 산업안전보건법상 중대재해(제2조 제2호·시행규칙 제3조)와 중대재해처벌법상 중대산업재해(제2조 제2호)는 성립 기준이 서로 다릅니다.')
      : topic === 'sanup'
        ? '중대산업재해는 산업재해 중 ① 사망자 1명 이상 ② 동일한 사고로 6개월 이상 치료가 필요한 부상자 2명 이상 ③ 동일한 유해요인에 따른 직업성 질병자가 1년 이내 3명 이상 발생한 재해입니다(중대재해처벌법 제2조 제2호).'
        : '중대시민재해는 특정 원료·제조물, 공중이용시설·공중교통수단의 설계·제조·설치·관리상 결함으로 ① 사망자 1명 이상 ② 동일한 사고로 2개월 이상 치료가 필요한 부상자 10명 이상 ③ 동일한 원인으로 3개월 이상 치료가 필요한 질병자 10명 이상 발생한 재해입니다(중대재해처벌법 제2조 제3호).';
    if (wantSanan) {
      bullets.push(`산업안전보건법상 중대재해(제2조 제2호·시행규칙 제3조) — ① ${c[0].사망} ② ${c[0].부상} ③ ${c[0].질병}. 어느 하나에 해당하면 중대재해입니다.`);
    }
    if (wantSanup) {
      bullets.push(`중대재해처벌법상 중대산업재해(제2조 제2호) — ① ${c[1].사망} ② ${c[1].부상} ③ ${c[1].질병}.`);
    }
    if (wantSimin) {
      bullets.push(`중대재해처벌법상 중대시민재해(제2조 제3호) — ① ${c[2].사망} ② ${c[2].부상} ③ ${c[2].질병}. 중대산업재해에 해당하는 재해는 제외합니다.`);
    }
    if (wantAll) {
      bullets.push('두 기준의 차이 — 산안법은 "동시에" 발생한 부상자·질병자 수(2명·10명)로, 중처법은 "동일한 사고·동일한 유해요인"과 치료기간(6개월, 1년 이내 3명)으로 판단합니다. 산안법상 중대재해라도 중처법상 중대산업재해가 아닐 수 있어, 산안법 제54조 보고와 중처법 처벌은 나눠서 판단해야 합니다.');
    }
    if (wantAll || topic === 'sanup') {
      bullets.push('적용 대상 — 산안법은 모든 사업에 적용하고 유해·위험 정도·사업 종류·상시근로자 수를 고려해 시행령으로 일부 사업을 제외합니다(제3조). 중처법 제2장(중대산업재해)은 상시 근로자 5명 미만 사업·사업장의 사업주(개인사업주)와 경영책임자등에는 적용하지 않아, 상시 5명 이상 사업장부터 적용됩니다(중처법 제3조).');
    }
    if (wantAll) {
      bullets.push('50인 미만 적용 시점 — 중처법 부칙에 따라 상시 50명 미만(건설업은 공사금액 50억원 미만) 사업장도 2024-01-27부터 적용되어, 지금은 상시 5명 이상이면 중대산업재해 규정의 적용 대상입니다.');
    }
    if (wantSimin) {
      bullets.push('중대시민재해 대상 — 공중이용시설(실내공기질 관리법 제3조제1항 시설, 시설물안전법 제2조제1호 시설물, 다중이용업소 중 바닥면적 합계 1천㎡ 이상 등)과 공중교통수단(도시철도차량, 철도차량 중 동력차·객차, 노선 여객자동차운송사업 승합자동차, 여객선, 항공기)이 대상입니다(중대재해처벌법 제2조 제4호·제5호, 시행령이 규모·면적을 정함).');
      bullets.push('적용 범위 — 중대시민재해는 사업장 상시 근로자 수와 관계없이 적용되고, 중대재해처벌법 제3장에서 사업주·경영책임자등의 의무와 처벌을 정합니다.');
    }
    if (wantSanup || wantAll) {
      bullets.push('발생 시 의무 — 산안법 제54조에 따라 즉시 해당 작업을 중지시키고 근로자를 대피시키는 등 조치를 한 뒤 지체 없이 고용노동부장관에게 보고해야 하고, 중처법 제4조·제5조의 안전·보건 확보의무(도급·용역·위탁 포함)가 함께 적용됩니다.');
      bullets.push('처벌 — 중처법 제6조: 제4조·제5조를 위반해 사망자 1명 이상의 중대산업재해를 발생시키면 1년 이상 징역 또는 10억원 이하 벌금, 6개월 이상 치료 부상자 2명 이상·직업성질병자 1년 이내 3명 이상이면 7년 이하 징역 또는 1억원 이하 벌금입니다.');
    }
  }

  /* 중처법 제2조는 중대산업재해(제2호)·중대시민재해(제3호)가 한 조문에 있어 근거 카드에서 둘로 나눠 보여 준다 */
  const sapaSplit = (() => {
    if (!aSapa2) return null;
    const t = String(aSapa2.text || '');
    const at = t.search(/(?:^|\s)3\.\s*["“]?중대시민재해/);
    if (at < 0) return null;
    const base = { law: aSapa2.law, source: aSapa2.source, '시행일자': aSapa2['시행일자'], urlNo: '제2조' };
    return [
      Object.assign({}, base, { no: '제2조 제2호(중대산업재해)', title: '정의', text: t.slice(0, at).trim() }),
      Object.assign({}, base, { no: '제2조 제3호(중대시민재해)', title: '정의', text: t.slice(at).trim() })
    ];
  })();
  const sapaSanupCard = sapaSplit ? sapaSplit[0] : aSapa2;
  const sapaSiminCard = sapaSplit ? sapaSplit[1] : aSapa2;

  const order = industry
    ? [aSanan2, aRule3, aSanan57, aSanan54, aSapa2]
    : wantAll
      ? [aSanan2, aRule3, sapaSanupCard, sapaSiminCard, aSanan54, aSapa6]
      : topic === 'sanup'
        ? [sapaSanupCard, aSapa3, aSanan54, aSapa6, aRule3]
        : [sapaSiminCard, aSapa1];
  const legal = order.map((a) => legalCardFromArticle(a)).filter(Boolean);
  const links = legal.slice(0, 4).map((l) => ({ label: `${l.law} ${l.article}`, url: l.url, kind: 'law' }));

  const 요약 = {
    headline,
    bullets: uniqBy(bullets.map((b) => clip(b, 380)), (b) => b).slice(0, 8),
    disclaimer: '법령 해석·적용은 원문과 관할 기관 기준으로 최종 판단하세요. KOSHA GUIDE는 법적 강제 의무가 아닌 권고 기준입니다.'
  };

  const evidence = {
    질문유형: industry ? '산업재해 정의' : (wantAll ? '중대재해 정의·기준(전반)' : (topic === 'sanup' ? '중대산업재해 정의·기준' : '중대시민재해 정의·기준')),
    법정정의: [aSanan2, aRule3, aSapa2, aSapa3, aSanan54, aSapa6].filter(Boolean).map((a) => ({
      법령: a.law, 시행일: a['시행일자'] || '', 조문: a.no, 제목: a.title || '', 본문: clip(a.text, 1000), 출처: a.source
    })),
    기준표: MAJOR_CRITERIA,
    적용대상: '산업안전보건법 제3조 — 모든 사업에 적용하고, 유해·위험 정도·사업 종류·상시근로자 수를 고려해 대통령령(시행령)으로 정하는 사업은 전부·일부 제외. 중대재해처벌법 제3조 — 상시 근로자 5명 미만 사업·사업장의 사업주(개인사업주)와 경영책임자등에게는 제2장(중대산업재해) 규정을 적용하지 않음. 중대시민재해(제3장)는 사업장 규모 제한 없음.',
    실시간법령조회: basis.liveCount > 0,
    내장엔진근거: { headline, bullets: 요약.bullets.slice(0, 6) }
  };

  const hint = industry
    ? '산업재해의 법적 정의를 묻는 질문입니다. 최근 사고 사례를 나열하지 말고, 산업안전보건법 제2조 제1호의 정의, 산업재해보상보험법상 업무상의 재해와의 차이, 산안법 시행규칙 제3조의 중대재해·중처법 제2조제2호 중대산업재해와의 관계를 정리하세요. <근거>에 있는 조문만 인용하세요.'
    : '중대재해의 법적 정의·기준을 묻는 질문입니다. 최근 사고 사례를 나열하지 마세요. 산업안전보건법상 중대재해(제2조 제2호·시행규칙 제3조)와 중대재해처벌법상 중대산업재해·중대시민재해(제2조 제2호·제3호)의 기준을 표로 정리하고, 적용 대상(상시 5명 이상)과 두 기준의 차이를 설명하세요. <근거>에 있는 조문만 인용하고 사고 사례는 쓰지 마세요.';

  const notes = [];
  if (basis.liveCount < basis.tried) notes.push('일부 법령은 국가법령정보센터 실시간 조회가 되지 않아 2026-12-11에 확인한 현행 조문 본문으로 답변했습니다.');

  const out = {
    ok: true,
    question: q,
    intent: ['law'],
    keywords: industry ? ['산업재해'] : ['중대재해', '중대산업재해', '중대시민재해'],
    topics: [],
    answer: 요약,
    legal,
    kosha: [],
    chem: [],
    term: null,
    accidents: [],
    lessons: [],
    briefings: [],
    links: uniqBy(links, (l) => l.url).slice(0, 6),
    tabs: [{ label: '법규·조문 검색', tab: 'laws', q: industry ? '산업재해' : '중대재해' }],
    engine: 'builtin',
    liveLaw: basis.liveCount > 0,
    definition: true,
    notes,
    generatedAt: new Date().toISOString()
  };

  const g = await llmAnswer(q, evidence, 요약, hint);
  if (g && g.markdown) {
    out.answer.markdown = g.markdown;
    const gn3 = groundingNote(g.grounding);
    if (gn3) notes.push(gn3);
    out.engine = g.provider || 'gemini';
    out.llm = { provider: g.provider || 'gemini', model: g.model, ms: g.ms, truncated: !!g.truncated };
  } else {
    out.engine = 'builtin';
    out.llm = { provider: 'builtin', fallback: !!(g && g.failed), reason: (g && g.reason) || '' };
    notes.push('무료 AI(Gemini·Groq·OpenRouter)가 모두 응답하지 않아 내장 엔진이 국가법령정보센터 조문 본문으로 답변했습니다.');
  }
  return out;
}

async function answer(question) {
  /* asked = 사용자가 이번에 실제로 입력한 질문(화면·프롬프트에 그대로 쓴다)
     q     = 검색·판정에 쓰는 질의 — 후속 질문이면 직전 대화의 물질·주제를 이어 붙인다(contextualQuery) */
  const asked = String(question || '').trim();
  const q = contextualQuery(asked);
  const ctxCarried = q !== asked;
  /* 이번 질문 자체가 대기·VOC를 물었는지 — 맥락으로 이어 붙인 주제어까지 보고 판정하지 않는다
     (예: '이거 지정수량은?'에 대기오염물질 판정을 붙이지 않게) */
  const airAsk = !!airVocFacts(asked);

  /* CAS 번호가 들어 있으면 CAS 정확 매칭 전용 경로로 처리 — 키워드 매칭으로 다른 물질을 답하지 않는다. */
  /* 검증숫자까지 맞는 CAS만 CAS 질문으로 본다(날짜 '2026-12-9' 같은 숫자열 제외). */
  const casList = casNumbers(q).filter(casChecksumOk).slice(0, 3);
  if (casList.length) return answerByCas(q, casList);

  const tokens = tokenize(q);
  const terms = expandTerms(tokens);
  const nq = norm(q);

  /* 중대재해·산업재해의 정의·기준 질문 — 사고 사례 목록보다 법정 정의 조문을 먼저 답한다.
     '중대재해란'이 「끼임·떨어짐…」 사고 목록으로 빠지던 문제의 입구 차단. */
  const defTopic = majorAccidentKind(q)
    || (isDefinitionQuestion(q) && /산업재해/.test(nq) && nq.length <= 24 ? 'industry' : null);
  if (defTopic) return answerLegalDefinition(q, defTopic);

  /* 질문에 직접 적힌 법령 이름 — 지목된 법령의 조문만 근거로 삼는 기준이 된다 */
  const named = namedLawsIn(q);

  const chemHits = detectChem(q);
  const topics = detectTopics(q, terms);
  /* 법정 안전보건교육 — 교육 주기·시간 질문은 교육 조문으로 답한다(관리감독자 선임·자격 아님) */
  const edu = educationConcept(q);
  /* 호칭만 다른 현장 용어 — '특수검진·건강상담'을 법령 조문으로 바로 이어진다 */
  const health = edu ? null : healthConcept(q);
  /* 보유공지·안전거리 — 위험물 시설기준 별표와 안전보건규칙 안전거리 조문으로 바로 이어진다 */
  const clearance = clearanceConcept(q);
  /* 환경기술인(수질·대기 관리자) — 자격기준은 시행령 별표에만 있어 별표 원문까지 조회한다 */
  const env = envConcept(q);
  /* 선임·자격(보건관리자·안전관리자 등) — 시행령 별표 조문으로 바로 이어진다 */
  const duty = edu ? null : dutyConcept(q);
  /* 산업안전지도사·산업보건지도사(자격·시험·응시자격) — 법 제142~145조·시행령 제101~105조만 근거로 쓴다 */
  const gisa = (edu || duty) ? null : gisaConcept(q);
  const focus = env || health || duty || gisa;
  /* 선임·자격 질문은 주제 요약(가스 3법 등)을 끌어오지 않는다 — 법·시행령 조문이 답이다 */
  if (duty || env || gisa) topics.length = 0;

  /* 전문용어 사전 매칭 — 화학물질·구체 설비 질문은 기존 경로를 우선하고, 용어 자체를 물었을 때만 앞세운다 */
  const pstHits = detectProcessTerm(q);
  const pst = (pstHits.length && !chemHits.length && !specificCompoundsIn(q).length) ? pstHits[0].t : null;

  /* 개념·법령 관계 질문 — 수치표가 아니라 법령 사이의 관계를 설명할 질문.
     도급 '관계'처럼 다른 뜻으로 쓰인 경우를 피해, 법령 이름이 둘 이상이거나 일반법·특별법을 직접 물을 때만 탄다. */
  const relationQ = !pst && !chemHits.length && !env && !edu && !health && !duty && !gisa && !clearance
    && ((named.length >= 2 && RELATION_RE.test(nq))
      || (named.length >= 1 && /(법령|법률|법)(간|사이)의?관계|일반법|특별법/.test(nq)));
  if (relationQ) {
    const relOut = await answerRelation(q, named);
    if (relOut) return relOut;
  }

  const wantChem = chemHits.length > 0 || hasAny(q, ['화학물질', 'msds', '물질안전보건자료', '노출기준', '유해물질', '독성', '취급']);
  /* '~란·~이란·정의' 질문은 용어의 뜻을 묻는 것이라, 질문 제목에 '재해·사고'가 들어 있어도 사고 사례를 앞세우지 않는다 */
  const definitionQ = isDefinitionQuestion(nq);
  const wantAccident = !definitionQ && hasAny(q, ['사고', '사례', '재해', '화재', '폭발', '누출', '끼임', '떨어짐', '추락', '질식', '사망', '부상']);
  const wantKosha = hasAny(q, ['kosha', '지침', '가이드', '기술지침', '권고']);
  const wantLaw = !!focus || !!pst || hasAny(q, ['법', '조문', '조', '규칙', '기준', '의무', '주기', '점검', '검사', '허가', '신고', '교육', '평가', '측정', '설치', '보고', '규정'])
    || topics.length > 0 || MANAGED_SUBSTANCE_RE.test(q);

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
  const autoLegal = uniqBy(legal.concat(searchArticles(articleTerms)), (r) => norm(r.law) + '|' + norm(r.article));
  /* 건강진단·건강상담·선임·자격은 개념 조문을 앞에 놓는다 — 주제 요약(작업환경측정·보호구)이 먼저 오지 않게 */
  if (duty) legal = healthLegal(duty);
  else if (gisa) legal = healthLegal(gisa);
  else if (env) legal = uniqBy(healthLegal(env).concat(autoLegal), (r) => norm(r.law) + '|' + norm(r.article));
  else if (edu) legal = uniqBy(healthLegal(edu).concat(autoLegal), (r) => norm(r.law) + '|' + norm(r.article));
  else if (health) legal = uniqBy(healthLegal(health).concat(autoLegal), (r) => norm(r.law) + '|' + norm(r.article));
  else if (clearance) legal = uniqBy(healthLegal(clearance).concat(autoLegal), (r) => norm(r.law) + '|' + norm(r.article));
  else legal = autoLegal;

  let kosha = koshaSearch(terms.concat(topics.flatMap((t) => (t.keywords || []).slice(0, 4))), 5);
  if (edu) kosha = healthKosha(edu, 3);
  if (health) kosha = uniqBy(healthKosha(health, 4).concat(kosha), (g) => norm(g.code || g.name));
  if (duty) kosha = uniqBy(healthKosha(duty, 4).concat(kosha), (g) => norm(g.code || g.name));
  if (clearance) kosha = uniqBy(healthKosha(clearance, 3).concat(kosha), (g) => norm(g.code || g.name));
  /* 환경기술인 질문에는 환경·수질·대기 지침만 — 일반 안전 지침을 끌어오지 않는다 */
  if (env) kosha = kosha.filter((g) => /환경|수질|대기|기술인/.test(String(g.name || '')));

  let accidents = wantAccident ? searchAccidents(terms, 5) : [];
  let lessons = wantAccident ? searchLessons(terms, 3) : [];
  let briefings = wantAccident ? searchBriefings(terms, 3) : [];
  /* 화학물질 질문 — 물질명·영문명·CAS·고유번호로 고시·개정 브리핑까지 찾는다.
     고시 시행일·유예기간은 브리핑 본문에만 적힌 경우가 많아, 물질 정보만 근거로 넘기면 시행일이 답에서 빠진다.
     브리핑을 '그 물질의 근거'로 인용하므로, 본문에 물질명·CAS·고유번호가 실제로 있는 브리핑만 받는다
     (물질명·고유번호가 다른 브리핑은 '인체등유해성물질' 같은 일반 지정 구분만 겹쳐도 끌어오지 않는다). */
  if (chemHits.length) {
    const chemTerms = [];
    const pushTerm = (v) => {
      const t = String(v == null ? '' : v).trim();
      if (t.length >= 2 && chemTerms.indexOf(t) === -1) chemTerms.push(t);
    };
    chemHits.forEach((h) => {
      const s = (h && h.s) || {};
      pushTerm(s.ko); pushTerm(s.en); pushTerm(s.cas);
      pushTerm((s.hwaryung || {}).regNo);
    });
    const ids = chemTerms.map(norm).filter((t) => t.length >= 2);
    if (chemTerms.length) {
      /* 사고보도·해외뉴스는 그 물질의 '규제 근거'가 아니다 — 고시·예고·자료 브리핑만 인용한다 */
      const ruleBrief = (b) => !/사고|일반뉴스|해외/.test(String(b.docType || ''));
      const chemBriefs = searchBriefings(chemTerms, 3, ids, ruleBrief);
      if (chemBriefs.length) briefings = uniqBy(briefings.concat(chemBriefs), (b) => b.id || b.title);
    }
  } else if (wantChem) {
    /* 물질명 없이 규제·제도만 물은 경우 — 화학 규제를 다루는 브리핑만 보탠다. */
    const chemBriefs = searchBriefings(terms.filter((t) => norm(t).length >= 3 && !WEAK.has(norm(t))).slice(0, 4), 6)
      .filter((b) => /화학|화관법|화평법|유해물질|물질안전보건자료|MSDS|안전원/.test(String(b.title || '') + ' ' + String(b.summary || '')))
      .slice(0, 3);
    if (chemBriefs.length) briefings = uniqBy(briefings.concat(chemBriefs), (b) => b.id || b.title);
  }
  let chems = chemHits.map((h) => chemEntry(h.s));

  /* 전문용어 사전 근거를 앞에 둔다 — 사전의 조문·지침이 이 답변의 1차 근거다 */
  if (pst) {
    const gs = pstGuides(pst);
    /* 사전 답변은 현행 지침만 — 폐지 지침이 유용한 현행 지침 자리를 차지하지 않게 한다 */
    kosha = kosha.filter((g) => !/폐지/.test(String(g.status || '')));
    const byCode = new Map();
    gs.concat(kosha).forEach((g) => {
      const k = norm(g.code || g.name);
      const prev = byCode.get(k);
      if (!prev) { byCode.set(k, g); return; }
      /* 같은 지침이면 초록(excerpt)이 있는 항목을 남긴다 */
      if (!prev.excerpt && g.excerpt) byCode.set(k, Object.assign({}, prev, g));
    });
    kosha = [...byCode.values()];
    legal = uniqBy(pstLegal(pst).concat(legal), (r) => norm(r.law) + '|' + norm(r.article));
  }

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
  /* 질문의 핵심 구절 → 로컬 지침 색인에서 핵심어를 얻어 실시간 검색어로 쓴다(예: 안전작업허가서 → 안전작업허가). */
  const phrases = uniqBy(terms.filter((t) => {
    const n = norm(t);
    return n.length >= 3 && !WEAK.has(n) && !STOP.has(n);
  }), (t) => norm(t));
  phrases.sort((a, b) => norm(b).length - norm(a).length);
  /* 동의어 확장으로 들어온 말(수급인·안전보건총괄책임자)보다 질문에 실제로 적힌 말을 실시간 검색어로 쓴다 */
  const inQuestion = phrases.filter((t) => nq.indexOf(norm(t)) > -1);
  if (inQuestion.length) phrases.splice(0, phrases.length, ...inQuestion);
  const specificInQuery = specificCompoundsIn(q);
  /* 마지막 대체 검색어는 HSE 영역 말일 때만 — '오늘·날씨' 같은 일반어로 법령 본문검색을 걸면
     엉뚱한 법령(국가보훈 기본법)이 근거로 붙는다. */
  let liveQuery = specificInQuery[0] || phrases[0] || tokens.find((t) => isLiveQueryTerm(t)) || '';
  /* 용어 사전에 적어 둔 한글 검색어로 실시간 조문을 찾는다(BLEVE → 안전밸브·폭발위험장소 등) */
  if (pst && pst.liveQuery) liveQuery = pst.liveQuery;
  /* 건강진단·건강상담·선임·자격·법정교육은 법령 원문 용어로 실시간 조문을 조회한다(특수검진 → 특수건강진단) */
  if (edu && !pst) liveQuery = edu.live || liveQuery;
  else if (focus && !pst) liveQuery = focus.live || liveQuery;
  if (!pst && !focus && !edu && !specificInQuery.length && !MANAGED_SUBSTANCE_RE.test(q) && !named.length && kosha.length && liveQuery) {
    const best = KOSHA.guides.find((g) => g.code === kosha[0].code);
    if (best && norm(best.name).indexOf(norm(liveQuery)) === -1) {
      const core = guideCore(best.name);
      if (core.length >= 3 && core.length <= 24) liveQuery = core;
    }
  }
  if ((wantLaw || wantKosha || (!legal.length && !kosha.length)
    /* 지칭만 걸리고 본문 발취가 없으면 실시간 조회로 지칭 본문을 가져온다 */
    || (kosha.length && !legal.length && !kosha.some((g) => koshaGist(g)))
    /* 물질·주제 질문에서 내장 근거가 얇으면 실시간 법령으로 보강한다(위험물법·화관법 등 다른 법령 포함) */
    || (legal.length < 4 && !focus && !duty) )
    && liveQuery && liveQuery.length <= 60) {
    const live = await liveLawSearch(liveQuery);
    if (live.ok) {
      liveUsed = true;
      /* 관리대상물질·특별관리물질 계열은 내장 색인이 '관리대상 유해물질'이라는 다른 표기를 놓치므로
         실시간 조문(정의·설비·저장·환기)을 앞에 둔다. */
      const substanceQuery = MANAGED_SUBSTANCE_RE.test(q);
      legal = substanceQuery
        ? uniqBy(live.legal.concat(legal), (r) => norm(r.law) + '|' + norm(r.article))
        : uniqBy(legal.concat(live.legal), (r) => norm(r.law) + '|' + norm(r.article));
      /* 선임·자격은 개념 조문과 제목이 맞는 실시간 조문만 남긴다(무관한 본문 일치 제외) */
      if (duty) {
        const keep = /관리자|책임자|감독자|자격|선임|산업보건의/;
        legal = legal.filter((r) => (r.source === 'curation'
          ? duty.keys.some((k) => norm(k.law) === norm(r.law) && norm(k.no) === norm(r.article))
          : keep.test(String(r.title || ''))));
      }
      /* 지도사 자격·시험도 제목이 지도사·시험인 조문만 — '산업안전지도사' 글자만 본문에 스친
         타워크레인 지지(산안규칙 제142조)·유사명칭 사용 금지를 빼기 */
      if (gisa) {
        const keep = /지도사|자격시험|응시|면제|합격/;
        legal = legal.filter((r) => (r.source === 'curation'
          ? gisa.keys.some((k) => norm(k.law) === norm(r.law) && norm(k.no) === norm(r.article))
          : keep.test(String(r.title || ''))));
      }
      /* 같은 지침이면 초록(excerpt)이 있는 실시간 항목을 남긴다 */
      const byName = new Map();
      kosha.concat(live.kosha).forEach((g) => {
        const k = norm(g.name);
        const prev = byName.get(k);
        if (!prev || (!prev.excerpt && g.excerpt) || (!prev.code && g.code)) byName.set(k, g);
      });
      kosha = [...byName.values()];
      /* 구체 복합명사 질문이면 그 명사를 이름에 담은 지침을 먼저 보여준다(예: 강관비계 → C-30·D-C-7). */
      if (specificInQuery.length) {
        const sp = norm(specificInQuery[0]);
        const generic = sp.replace(/^(강관|시스템|달|이동식|틀|쌍줄|외줄|내부|말)/, '');
        const only = kosha.filter((g) => {
          const n = norm(g.name);
          return n.indexOf(sp) > -1 || (generic.length >= 2 && n.indexOf(generic) > -1);
        });
        if (only.length) kosha = only.slice(0, 4);
      }
    } else {
      notes.push('실시간 법령 조회(law.go.kr)가 응답하지 않아 내장 데이터 기준으로 답변했습니다.');
    }
  }

  /* 화학물질 실시간 보완 — 내부 DB에 없는 물질명·화학식이면 KReACH/PubChem으로 확인한다.
     법령·KOSHA에서도 근거가 0건인데 질문이 물질명·화학식 형태일 때도 시도한다. */
  if (!chems.length && !pst) {
    const chemQuery = (chemHits[0] && (chemHits[0].s.ko || chemHits[0].s.en)) || phrases[0] || strongTerms[0] || tokens[0] || '';
    const noOtherEvidence = !legal.length && !kosha.length && !accidents.length;
    const shape = looksLikeChemQuery(q, strongTerms);
    const shouldTry = chemQuery && chemQuery.length <= 40
      && (wantChem || shape === 'ascii' || (noOtherEvidence && shape === 'korean'));
    if (shouldTry) {
      const live = await liveChemSearch(chemQuery);
      if (live.status === 'kreach' && live.data) {
        const kr = live.data.kreach || live.data;
        chems = [chemEntryFromKreach(kr, live.data.pubchem)];
        notes.push(`내부 화학물질 DB(65종)에 없는 물질이라 KReACH 실시간 조회로 확인했습니다. (${chemQuery})`);
        if (kr.nameExact === false) {
          notes.push('KReACH에 이름이 정확히 일치하는 물질이 없어 가장 유사한 항목으로 답변했습니다. CAS 번호로 다시 확인해 주세요.');
        }
      } else if (live.status === 'pubchem' && live.data) {
        chems = [chemEntryFromPubchem(live.data, live.data.cas || '')];
        notes.push(`국내 규제정보를 찾지 못해 PubChem 식별정보만 표시합니다. (${chemQuery})`);
      } else if (live.status === 'db' && live.data) {
        chems = [Object.assign(chemEntry(live.data), { source: 'db' })];
      }
      if (chems.length && intent.indexOf('chem') === -1) intent.push('chem');
    }
  }

  /* 별표에서만 정하는 기준(환경기술인 자격 등) — 별표 원문을 직접 조회해 근거로 붙인다 */
  let annexes = [];
  if (env && (env.annex || []).length) {
    const got = await Promise.all(env.annex.slice(0, 2).map((a) => fetchLawAnnex(a.law, a.re, a.label).catch(() => null)));
    annexes = got.filter(Boolean);
    if (!annexes.length) notes.push('법령 별표(환경기술인 자격기준)를 실시간으로 불러오지 못했습니다 — 아래 조문과 원문 별표를 함께 확인하세요.');
    /* 별표도 하단 근거 카드에 세운다 — 조문만 보이고 자격기준 원문이 빠지지 않게 */
    annexes.forEach((a) => {
      legal.push({
        law: a.law, lawShort: a.law, article: (a.label.match(/별표\s*(\d+)/) || ['', ''])[1] ? '별표 ' + (a.label.match(/별표\s*(\d+)/) || [])[1] : '별표',
        title: a.title.replace(/\s*\(.*$/, ''), point: a.rows.slice(0, 12).join(' / '), target: '', period: '', note: '',
        url: a.url, basis: '의무', source: 'law.go.kr'
      });
    });
  }

  /* 법령 이름만 스친 조문 차단 — 다른 법령이 질문의 법령명을 본문에서 인용만 한 경우
     (예: '산업안전보건법' 질문에 붙던 도시가스사업법 제29조·산안규칙 제201조) */
  if (named.length) {
    const fams = new Set(named.map((n) => lawFamily(n.name)));
    const topicTokens = tokens.map(norm).filter((t) => t.length >= 2 && !LAW_NAME_KEYS.has(t) && !WEAK.has(t) && !STOP.has(t));
    const kept = legal.filter((r) => {
      if (fams.has(lawFamily(r.law))) return true;
      /* 주제 요약·사전 근거(매칭 표시 없음)는 건드리지 않는다 */
      if (r.source === 'curation' && !(r.matched && r.matched.length)) return true;
      if (r.matched && r.matched.length) return r.matched.some((t) => !LAW_NAME_KEYS.has(t));
      const hay = norm([r.title, r.point, r.note, r.target].join(' '));
      return topicTokens.length ? topicTokens.some((t) => hay.indexOf(t) > -1) : false;
    });
    /* 다 지워져 근거가 비면 차라리 원래 근거를 남긴다 */
    if (kept.length) legal = kept;
  }

  /* 관련도 필터 — 실시간 법령 본문검색을 질문의 일반 단어로 걸었을 때만 적용한다.
     용어사전·개념·법령명처럼 질문이 검색어를 정한 경우(pst·focus·named)는 그 근거를 그대로 쓰고,
     흔한 말에 걸려 온 무관한 조문(예: '오늘' → 국가보훈 기본법 제2조)만 걸러 낸다. */
  const liveConstrained = !!(pst || focus || edu || named.length || specificInQuery.length || MANAGED_SUBSTANCE_RE.test(q));
  if (legal.length && !liveConstrained) {
    const coreTerms = legalCoreTerms(terms.concat(tokens));
    const ctx = { core: coreTerms, namedFams: new Set(named.map((n) => lawFamily(n.name))) };
    const kept = legal.filter((r) => legalCardRelevant(r, ctx));
    if (kept.length) legal = kept;
    else if (focus || edu || clearance) legal = legal.slice(0, 4);
    else legal = [];
  }

  /* 물질·노출기준 질문 — 질문의 물질과 무관한 기계·설비 조문(예: 시행령 제74조 안전인증대상기계등)은 근거에서 뺀다 */
  if (chems.length && !focus && !duty && (MIXTURE_RE.test(q) || /노출\s*기준|노출\s*농도|TWA|STEL|MSDS|상가/.test(q))) {
    const noise = /안전인증|자율안전확인|안전검사|방호|기계|기구|크레인|지게차|보일러|압력용기|전기|건설|비계|추락/;
    const kept = legal.filter((r) => !noise.test(String(r.title || '')));
    if (kept.length) legal = kept;
  }

  /* 물질 중심 질의의 근거 카드 구분 — 비대상 법령 의무 조문 제외, 정의·목록·시설 일반 조항은 '참고'로 (PR #19) */
  if (chems.length && !focus && !pst && !env && !duty && !gisa && !edu && !health && !clearance) {
    const scoped = scopeSubstanceLegal(legal, { chems, q: asked, named });
    legal = scoped.legal;
    if (scoped.removed || scoped.refCount) {
      const bits = [];
      if (scoped.removed) bits.push(`${chems[0].name}${josa(chems[0].name, '이', '가')} 대상이 아닌 법령·질문 밖 매체의 의무 조문 ${scoped.removed}건은 근거에서 제외`);
      if (scoped.refCount) bits.push(`정의·목록·시설 일반 조항 ${scoped.refCount}건은 '참고 법령'으로 구분`);
      notes.push(bits.join(', ') + '했습니다.');
    }
  }

  /* 물질 질의에서 의무·참고가 섞여 있으면 두 섹션이 다 보이게 8건까지 보여 준다 */
  const mixedBasis = chems.length > 0 && legal.some((l) => l.basis === '참고');
  legal = legal.slice(0, (focus || edu || clearance || mixedBasis) ? 8 : 6);
  kosha = kosha.slice(0, (pst || focus) ? 5 : 4);
  /* 건강진단·건강상담·선임·자격 답변에는 폐지 지침을 섞지 않는다 */
  if (focus) kosha = kosha.filter((g) => !/폐지/.test(String(g.status || '')));
  /* 법정 안전보건교육 답변에는 교육·훈련을 다룬 지침만 남긴다(실시간 검색이 끌어온 무관한 지침 제외) */
  if (edu) kosha = kosha.filter((g) => /교육|훈련/.test(String(g.name || '')));
  /* 폐지 지침은 현행 지침 뒤로 — 자격·업무 질문에 폐지본이 먼저 오지 않게(정렬은 안정 정렬) */
  kosha.sort((a, b) => (/^폐지/.test(String(a.status || '')) ? 1 : 0) - (/^폐지/.test(String(b.status || '')) ? 1 : 0));
  chems = chems.slice(0, 3);

  /* -------- ① 핵심 답변 -------- */
  const bullets = [];
  let headline = '';

  /* PSM 제출 대상·업종·규정량 질문 — 목록은 데이터에 고정된 확정값으로만 답한다 */
  const psmArt = psmIntent(q) ? psmArticle() : null;

  const lawExplicit = hasAny(q, ['법령', '법률', '조문', '조', '규칙', '의무', '기준', '주기', '점검', '검사', '허가', '신고', '교육', '평가', '측정', '설치', '보고']);
  const accidentFirst = wantAccident && accidents.length > 0 && !lawExplicit;

  if (pst) {
    headline = pst.definition;
    (pst.mechanism || []).slice(0, 3).forEach((x) => bullets.push(x));
    (pst.prevention || []).slice(0, 3).forEach((x) => bullets.push(x));
    (pst.practice || []).slice(0, 1).forEach((x) => bullets.push(x));
    (pst.cases || []).slice(0, 1).forEach((c) => { if (c && c.note) bullets.push(c.note); });
  } else if (CCA_PLAN_RE.test(q) && !/사례|건수|최근|발생|목록/.test(q)) {
    /* 화학사고예방관리계획서 제도 질문(주체·군·절차·차이)은 사고 사례보다 먼저 제도 요약으로 답한다 */
    headline = '화학사고예방관리계획서는 화학물질관리법 제23조·시행규칙 제19조에 따른 제도로, 2021년 4월 1일부터 기존 장외영향평가서를 대체했습니다. '
      + '유해화학물질 취급시설 검사 개시일 60일 이전까지 화학물질안전원장에게 제출하고, 취급량에 따라 1군(상위 규정수량 이상, 주요취급시설 — 적합통보 후 5년마다 재제출)과 2군(하위 이상~상위 미만)으로 구분합니다.';
  } else if (accidentFirst) {
    const a0 = accidents[0];
    const types = [...new Set(accidents.map((a) => a.type))].join('·');
    headline = `최근 1년 공개자료에서 ${types ? '「' + types + '」 ' : ''}사고 ${accidents.length}건을 확인했습니다. 가장 최근은 ${String(a0.date).replace(/-/g, '.')} ${clip(a0.title, 80)}입니다.`;
    accidents.slice(1, 5).forEach((a) => bullets.push(`${String(a.date).replace(/-/g, '.')} ${a.title} — ${a.casualties} · ${a.location || a.industry || ''}${a.isMajor ? ' (주요 이슈)' : ''}`));
  } else if (psmArt) {
    /* 목록·수치는 데이터에서 결정적으로 짜 맞춘다(호출마다 다른 답을 막는다) */
    const names = (psmArt.targets || []).map((t) => t.name);
    headline = `PSM(공정안전보고서) 제출 대상은 산업안전보건법 시행령 제43조의 8개 업종 — ${names.slice(0, 3).join(', ')} 등 — 에 해당하는 사업장의 보유설비 전체이거나, `
      + '그 밖의 사업장에서 별표 13의 유해·위험물질을 규정량 이상 제조·취급·저장하는 설비 및 그 운영 관련 공정설비입니다.';
    (psmArt.targets || []).forEach((t, i) => bullets.push(`${i + 1}. ${t.name}${t.code ? ' (표준산업분류 ' + t.code + ')' : ''}${t.note ? ' — ' + t.note : ''}`));
    bullets.push('별표 13 주요 규정량 — 인화성 가스·인화성 액체 각각 제조·취급 5,000 kg(저장 200,000 kg), 메틸 이소시아네이트 1,000 kg, 포스겐 500 kg, 염소 1,500 kg, 암모니아 10,000 kg, 황화수소 1,000 kg.');
  } else if (chems.length && !focus && !duty && (MIXTURE_RE.test(q) || /노출\s*기준|노출\s*농도|TWA|STEL|허용\s*농도/.test(q))) {
    /* 혼합물·노출기준 질문은 '보건관리 흐름' 같은 일반 틀 대신 물질별 기준과 판단식을 첫 문장에 둔다 */
    const bits = chems.map((c) => `${c.name}${c.cas ? '(' + c.cas + ')' : ''}${(c.twa || c.stel) ? ' ' + exposureText(c) : ''}`).join(' · ');
    headline = MIXTURE_RE.test(q)
      ? `작용이 유사한 물질이 함께 있으면 각 물질의 노출기준 대비 농도비 C/L을 더한 값(Σ C/L)이 1을 넘는지로 판단합니다. ${chems.length > 1 ? chems.map((c) => c.name).join('·') + '의' : '질문한 물질의'} 기준은 ${bits}입니다.`
      : `${chems.map((c) => c.name).join('·')}의 노출기준은 ${bits}입니다.`;
  } else if (!focus && topics.length && topics[0].headline) {
    headline = topics[0].headline;
  } else if (health && legal.length) {
    const l0 = legal[0];
    const kg = kosha[0];
    const al = healthAlias(q);
    headline = (al ? `현장에서 '${al.alias}'이라고 부르는 것은 법령상 '${al.canonical}'입니다. ` : '')
      + `1차 근거는 ${l0.law} ${l0.article}(${l0.title || ''})`
      + (kg ? `, KOSHA ${kg.code ? kg.code + ' ' : ''}${kg.name}` : '')
      + '입니다. 아래 조문의 대상·주기와 사후관리 절차를 확인하세요.';
  } else if (duty && legal.length) {
    const l0 = legal[0];
    const topic = /자각|자격/.test(q) ? '자격·선임 기준' : (/업무/.test(q) ? '업무·선임 기준' : '선임·자격 기준');
    headline = `${topic}은 ${l0.law} ${l0.article}(${l0.title || ''})`
      + (legal[1] ? `과 ${legal[1].law} ${legal[1].article}(${legal[1].title || ''})` : '')
      + '에 있습니다. 아래와 같이 정리했습니다.';
  } else if (env && legal.length) {
    const l0 = legal[0];
    const a0 = annexes[0];
    const alias = /대기/.test(q) ? '대기관리자' : (/수질/.test(q) ? '수질관리자' : '환경기술인');
    headline = `현장에서 '${alias}'라 부르는 자격은 법령상 '환경기술인'이며, ${l0.law} ${l0.article}(${l0.title || ''})${josa(l0.article, '이', '가')} 사업장별 환경기술인 선임과 자격기준을 정하고`
      + (a0 ? ` 구체적 자격기준은 ${a0.label}(${a0.title})에 있습니다.` : ' 구체적 자격기준은 시행령 별표에 있습니다.');
  } else if (gisa && legal.length) {
    /* 산업안전지도사·산업보건지도사 — '안전관리자 자격' 같은 무관 조문 대신 자격·시험 조문을 먼저 */
    const l0 = legal[0];
    const askQual = /응시|자격|시험/.test(q);
    headline = `${askQual ? '지도사 응시·자격 기준' : '지도사 제도'}은 ${l0.law} ${l0.article}(${l0.title || ''})`
      + (legal[1] ? `·${legal[1].law} ${legal[1].article}(${legal[1].title || ''})` : '')
      + '에 있습니다. 법에 학력·경력 등 별도 응시자격 제한은 두지 않았고, 시험과목·면제 범위는 시행령 별표 32에 있습니다.';
  } else if (legal.length) {
    /* 주제 요약 없이 조문 근거로 답하는 경우 — 첫 조문과 KOSHA 지침을 먼저 제시 */
    const l0 = legal[0];
    const kg = kosha[0];
    headline = `「${clip(asked, 40)}」${josa(clip(asked, 40), '은', '는')} ${l0.law} ${l0.article || ''}(${l0.title || ''})`
      + (kg ? `과 KOSHA ${kg.code ? kg.code + ' ' : ''}${kg.name}${/폐지/.test(kg.status || '') ? '(폐지 — 후속 지침 확인)' : ''}` : '')
      + '에서 확인합니다.';
  }

  if (chems.length) {
    const c = chems[0];
    const parts = [];
    /* 대기오염물질·VOC 지정 여부 질문 — 확인된 별표·고시 목록으로만 답한다.
       질문한 물질이 목록에 없다는 사실과, "VOC 전면 비대상은 아니다"는 구분을 함께 보여 준다. */
    const airVoc = airAsk ? AIR_VOC_FACTS : null;
    const airV = airVoc ? airVocVerdict(c) : null;
    if (airVoc && airV) {
      /* 별표 1·2·고시 목록을 물질명으로 대조한 결과만 적는다 — 목록에 있는 물질을 없다고 하지 않는다 */
      const airLead = airV.대기오염물질_별표1 === '포함'
        ? '「대기환경보전법 시행규칙」 별표 1 대기오염물질 목록에 포함되어 있습니다'
        : (airV.대기오염물질_별표1 === '없음'
          ? `「대기환경보전법 시행규칙」 별표 1 대기오염물질 ${airVoc.대기오염물질.별표1_항목수}개 항목에 없어 대기오염물질 지정 목록에는 포함되지 않습니다`
          : '「대기환경보전법 시행규칙」 별표 1 대기오염물질 목록과의 대조 결과가 확인되지 않았습니다');
      const vocLead = airV.VOC_가목37종 === '포함'
        ? '「휘발성유기화합물 지정 고시」 가목 배출시설 관리대상 37종에 포함되어 VOC 관리대상입니다'
        : (airV.VOC_나목_면제물질 === '면제물질'
          ? `「휘발성유기화합물 지정 고시」 가목 37종에는 없고, 「도료 함유 VOC 면제물질 지정 규정」(국립환경과학원예규 제891호) 별표 1에 면제물질로 지정되어 도료 중 VOC 함유량 산정에서는 제외됩니다${/비등점 약 \d+℃/.test(airV.VOC_나목) ? ' — 다만 1기압 250℃ 이하 최소비등점(약 ' + airV.VOC_나목.match(/비등점 약 (\d+)℃/)[1] + '℃)이라 나목의 물리 조건에는 해당하고, 자동차 보수용 도료 중 상도-basecoat용 도료는 면제물질을 적용하지 않습니다' : ''}`
          : airV.VOC_나목.indexOf('해당') === 0
          ? `「휘발성유기화합물 지정 고시」 가목 37종에는 없으나 나목 기준(1기압 250℃ 이하 최소 비등점 유기화합물)에 해당해 VOC 관리대상에서 빼놓을 수 없습니다${/비등점 약 \d+℃/.test(airV.VOC_나목) ? ' — 비등점 약 ' + airV.VOC_나목.match(/비등점 약 (\d+)℃/)[1] + '℃' : ''}`
          : 'VOC 고시 가목 37종에는 없고, 나목(비등점) 판단은 이번 조회에서 확인되지 않았습니다');
      headline = `${c.name}${c.cas ? '(' + c.cas + ')' : ''}${josa(c.name, '은', '는')} ${airLead}. ${vocLead}.`;
      bullets.push(`대기오염물질: 시행규칙 제2조·별표 1(${airVoc.대기오염물질.별표1_항목수}항목) — ${c.name} ${airV.대기오염물질_별표1}`);
      bullets.push(`특정대기유해물질: 시행규칙 제4조·별표 2(${airVoc.특정대기유해물질.별표2_항목수}항목) — ${airV.특정대기유해물질_별표2}`);
      bullets.push(`VOC: 휘발성유기화합물 지정 고시(제2015-181호) 가목 배출시설 관리대상 37종 — ${airV.VOC_가목37종} · 나목(1기압 250℃ 이하 비등점 유기화합물) — ${airV.VOC_나목}${airV.DB_대기표시 !== '확인되지 않음' ? ' · 내부 DB 대기 표시 ' + airV.DB_대기표시 : ''}`);
      bullets.push(`VOC 면제물질: 도료 함유 VOC 면제물질 지정 규정(국립환경과학원예규 제891호) 별표 1 — ${c.name} ${airV.VOC_나목_면제물질}${airV.VOC_나목_면제물질 === '면제물질' ? ' · 단, 자동차 보수용 도료 중 상도-basecoat용 도료는 면제물질을 적용하지 않음(고시 제2026-30호 별표 주 4)' : ''}`);
      bullets.push('배출시설 신고 대상은 시행령 제45조제1항의 시설 유형(석유정제·저유소·주유소·세탁시설 등) 기준이며 물질 목록과 별개입니다');
      if (airV.대기오염물질_별표1 === '없음') {
        /* 별표 1 제24호 「탄화수소」는 물질군 항목 — 개별 물질 지정과 시설·측정항목 축을 구분해 안내한다 */
        bullets.push('별표 1 제24호 「탄화수소」는 여러 물질을 묶은 항목이므로, 개별 유기화합물의 대기오염물질 지정 여부는 항목별 대조 결과로 판단합니다. 도장·세정 같은 대기배출시설의 설치·배출허용기준·자가측정 의무는 시설과 측정항목(THC 등) 기준으로 따로 확인해야 합니다');
      }
      bullets.push('개정 연도·개정 사유 등 지정 연혁은 이번 DB·법령 조회에서 확인되지 않았습니다 — 확인된 것만 적었습니다');
    }
    if (c.twa || c.stel) parts.push(`노출기준 ${exposureText(c)}`);
    if (c.hwaryung && c.hwaryung.accident) parts.push('화관법 사고대비물질');
    else if (c.hwaryung && c.hwaryung.toxic) parts.push('화관법 인체등유해성물질(구 유독물질)');
    else if (c.hwaryung && c.hwaryung.toxicConf === 'h') parts.push('화관법 인체등유해성물질 비대상');
    if (c.sanan && c.sanan.special) parts.push('산안법 특별관리물질');
    if (c.dangerous && c.dangerous.qty) parts.push(`위험물 ${c.dangerous.cls}`);
    const line = `${c.name}${c.cas ? '(' + c.cas + ')' : ''}${josa(c.name, '은', '는')}${parts.length ? ' ' + parts.join(' · ') + ' 규제 대상입니다.' : ' 국내 화학물질 규제 정보를 확인했습니다.'}`;
    /* 대기오염물질·VOC 질문에서는 첫 문장을 목록 대조 결과로 이미 잡었으므로 같은 주어를 반복해 붙이지 않고 불릿으로 내린다 */
    if (airVoc) bullets.push(line);
    else headline = headline ? headline + ' ' + line : line;
    chemPoints(c).slice(0, 6).forEach((p) => bullets.push(p));
    /* 고시·개정 브리핑이 있으면 시행일의 출처(고시 번호·원문)를 한 줄로 남긴다 */
    if (briefings.length) {
      const b0 = briefings[0];
      bullets.push(`관련 브리핑: ${String(b0.date).replace(/-/g, '.')} 「${clip(b0.title, 80)}」${b0.sourceLabel ? ' (' + b0.sourceLabel + ')' : ''} — ${clip(b0.summary, 200)}`);
    }
  } else if (!focus && topics.length && !accidentFirst && !pst) {
    const t = topics[0];
    (t.summary || []).slice(0, t.summaryLimit ? Math.min(4, t.summaryLimit) : 2).forEach((s) => bullets.push(clip(s, 320)));
  }

  /* '방유제'를 직접 물었으면 보유공지 정의 대신 방유제 기준을 첫 문장·첫 근거로 놓는다 */
  if (/방유제/.test(q) && !pst && !focus && !accidentFirst) {
    headline = '방유제(防油堤)는 인화성 액체 위험물이 누출되어 확산되는 것을 막기 위해 저장탱크 주위에 설치하는 둑입니다. 산업안전보건기준에 관한 규칙 제272조가 설치 의무를 정하고, 위험물안전관리법 시행규칙 별표 6 Ⅸ가 용량·높이·두께·탱크와의 거리 등 세부 기준을 정합니다.';
    bullets.unshift('방유제 기준 — 용량은 방유제 안 탱크가 1기이면 그 탱크 용량의 110%, 2기 이상이면 최대 탱크 용량의 110% 이상이고, 높이 0.5~3m·두께 0.2m 이상·지하매설 깊이 1m 이상, 방유제 안 면적 8만㎡ 이하, 탱크 옆판과의 거리는 지름 15m 미만이면 탱크 높이의 3분의 1·15m 이상이면 2분의 1 이상입니다(위험물안전관리법 시행규칙 별표 6 Ⅸ).');
  }

  if (!bullets.length && accidents.length && !accidentFirst) {
    bullets.push(`최근 1년 공개자료에서 조건에 맞는 사고 ${accidents.length}건을 확인했습니다.`);
    accidents.slice(0, 3).forEach((a) => bullets.push(`${a.date.replace(/-/g, '.')} ${a.title} — ${a.casualties}${a.isMajor ? ' (주요 이슈)' : ''}`));
  }

  if (!bullets.length && legal.length) {
    /* 의무 조문이 있으면 불릿도 그 조문으로 — 목록·정의(참고) 조항은 뒤 섹션에만 둔다 */
    const dutyRows = legal.some((l) => l.basis !== '참고') ? legal.filter((l) => l.basis !== '참고') : legal;
    dutyRows.slice(0, duty ? Math.min(4, duty.keys.length) : (health ? 5 : 3)).forEach((l) => {
      const fig = (l.figures || []).length ? ' [기준: ' + l.figures.slice(0, 3).join(', ') + ']' : '';
      bullets.push(`${l.law} ${l.article} ${l.title} — ${clip(l.point || l.note, 200)}${fig}`);
    });
  }

  /* 근거가 하나도 없는 질문 — HSE 범위 밖이라는 점을 정직하게 알린다 */
  if (!headline && !legal.length && !kosha.length && !chems.length && !accidents.length && !pst) {
    headline = '이 질문에 해당하는 HSE 법령·기준·물질 근거를 찾지 못했습니다.';
    notes.push('HSE-Hub는 산업안전·보건·환경 법령과 기술기준을 다룹니다. 질문에 법령명·물질명·설비명을 넣으면 근거 조문을 찾습니다.');
  }

  /* 별표 원문(환경기술인 자격 등)이 있으면 1~5종 기준을 먼저 보여 준다 */
  if (annexes.length) {
    const rowsOut = [];
    annexes.slice(0, 2).forEach((a) => {
      rowsOut.push(`${a.label}(${a.title.replace(/\s*\(.*$/, '')}) — 사업장 규모별 자격기준`);
      a.rows.filter((r) => !/^(비고|■|\[|사업장별|구분)/.test(r)).slice(0, 8).forEach((r) => rowsOut.push(r));
    });
    bullets.unshift(...rowsOut.slice(0, 10));
  }

  /* KOSHA GUIDE만 걸린 질문 — 건수만 알리지 말고 지침이 다루는 내용을 본문에 정리한다 */
  if (!bullets.length && kosha.length) {
    kosha.slice(0, 3).forEach((g) => {
      const gist = koshaGist(g);
      const tail = gist ? ' — ' + clip(gist, 220)
        : (g.cat ? ` — ${g.cat} 분야 기술지침(권고). 원문에서 세부 기준을 확인하세요.` : '');
      bullets.push(`${g.code ? g.code + ' ' : ''}${g.name}${/폐지/.test(String(g.status || '')) ? '(폐지 — 후속 지침 확인)' : ''}${tail}`);
    });
  }

  if (!headline) {
    /* 지침만 걸렸어도 첫 지침이 다루는 내용으로 핵심 답변을 만든다 */
    if (kosha.length) {
      const g0 = kosha[0];
      const gist = koshaGist(g0);
      headline = `'${clip(asked, 40)}'${josa(clip(asked, 40), '은', '는')} ${g0.code ? g0.code + ' ' : ''}${g0.name}`
        + (gist ? `에서 다룹니다. ${clip(gist, 240)}`
          : ` 등 KOSHA GUIDE ${kosha.length}건으로 확인됩니다. 아래 지침과 법규·조문 검색에서 세부 기준을 확인하세요.`);
    } else {
      const counts = [];
      if (legal.length) counts.push(`법령 조문 ${legal.length}건`);
      if (accidents.length) counts.push(`사고사례 ${accidents.length}건`);
      if (briefings.length) counts.push(`브리핑 ${briefings.length}건`);
      headline = counts.length
        ? `'${clip(asked, 40)}' 관련 자료를 ${counts.join(' · ')} 찾았습니다. 아래 근거를 확인하세요.`
        : `'${clip(asked, 40)}'에 대한 근거를 데이터베이스에서 찾지 못했습니다. 법규·조문 검색 탭에서 직접 검색하거나 질문을 조금 더 구체적으로 적어 주세요.`;
    }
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
  if (pst) (pst.links || []).forEach((l) => { if (l && l.url) links.push({ label: l.label, url: l.url, kind: 'term' }); });
  const uniqueLinks = uniqBy(links, (l) => l.url);

  const out = {
    ok: true,
    question: asked,
    intent,
    keywords: tokens.slice(0, 8),
    topics: topics.map((t) => ({ id: t.id, label: t.label })),
    answer: {
      headline,
      bullets: uniqBy(bullets.map((b) => clip(b, 380)), (b) => b).slice(0, 8),
      disclaimer: '법령 해석·적용은 원문과 관할 기관 기준으로 최종 판단하세요. KOSHA GUIDE는 법적 강제 의무가 아닌 권고 기준입니다.'
    },
    legal: legal.map((l) => ({
      law: l.law, article: l.article, title: l.title, point: clip(l.point || l.note, 320),
      period: l.period || '', figures: l.figures || [], url: lawArticlePath(l.law, l.article) || l.url,
      /* '의무' = 그 물질·상황에 바로 적용되는 조문, '참고' = 정의·목록·시설 일반 규정 */
      basis: l.basis === '참고' ? '참고' : '의무', source: l.source || 'curation'
    })),
    kosha: kosha.map((g) => ({ code: g.code, name: g.name, cat: g.cat || '', status: g.status || '', excerpt: g.excerpt || '', url: g.url || KOSHA_PORTAL, basis: '권고' })),
    chem: chems,
    term: pst ? { id: pst.id, label: pst.label, category: pst.category || '' } : null,
    accidents: accidents.slice(0, 5),
    lessons: lessons.slice(0, 2),
    briefings,
    links: uniqueLinks.slice(0, 8),
    tabs: buildTabs(q, {
      law: (pst && pst.liveQuery) || liveQuery || (topics[0] && (topics[0].keywords || [])[0]) || strongTerms[0] || tokens[0],
      chem: chems[0] ? chems[0].name : (wantChem ? (strongTerms[0] || '') : ''),
      accident: accidents.length > 0,
      lessons: lessons.length > 0,
      briefing: briefings.length > 0
    }),
    engine: 'builtin',
    liveLaw: liveUsed,
    /* 이어 묻는 질문을 직전 대화의 주제로 풀었는지 — 화면·테스트가 확인할 수 있게 남긴다 */
    followUp: ctxCarried,
    notes,
    generatedAt: new Date().toISOString()
  };

  /* -------- 선택: 무료 AI 3단 체인(Gemini → Groq → OpenRouter)으로 실무 기준 정리 -------- */
  const g = await llmAnswer(asked, {
    질문의도: intent,
    주제: topics.map((t) => ({ id: t.id, label: t.label, headline: t.headline, summary: (t.summary || []).slice(0, 2) })),
    /* 대기오염물질·VOC 지정 기준 — 확인된 목록과 물질별 목록 대조 결과. 잘려 나가지 않도록 앞쪽에 둔다 */
    대기오염물질_VOC_확인값: airAsk
      ? Object.assign({}, AIR_VOC_FACTS, { 물질별_판정: out.chem.slice(0, 4).map(airVocVerdict) })
      : undefined,
    법령조문: out.legal.slice(0, 6).map((l) => ({ law: l.law, 조문: l.article, 제목: l.title, 요지: l.point, 수치: l.figures, 주기: l.period, 구분: l.basis })),
    kosha_guide: out.kosha.slice(0, 4).map((k) => ({ 코드: k.code, 명칭: k.name, 상태: k.status, 발췌: String(k.excerpt || '').slice(0, 260) })),
    화학물질: out.chem.slice(0, 4).map(chemEvidence),
    /* 고시·개정 브리핑 — 시행일·유예기간의 1차 출처. LLM이 날짜를 지어내지 않도록 실제 값만 건넨다 */
    브리핑: out.briefings.slice(0, 3).map((b) => ({ 일자: b.date, 제목: b.title, 상태: b.status, 요지: b.summary, 출처: b.sourceLabel, 원문: b.url })),
    사고사례: out.accidents.slice(0, 3).map((a) => ({ 일자: a.date, 제목: a.title, 유형: a.type, 사상자: a.casualties })),
    실시간법령조회: !!out.liveLaw,
    위험물_별표수치: hazmatFacts(q),
    별표원문: annexes.map((a) => ({ 별표: `${a.label} — ${a.title}`, 시행일: a.시행일자 || '', 행: a.rows, 원문: a.url })),
    /* PSM 제출 대상 — LLM이 목록을 창작하지 않도록 확정 목록을 그대로 건넨다 */
    PSM_확정목록: psmArt ? {
      근거: '산업안전보건법 시행령 제43조·별표 13(2026-12-08 시행본)',
      대상업종: (psmArt.targets || []).map((t, i) => `${i + 1}. ${t.name}${t.code ? '(' + t.code + ')' : ''}${t.note ? ' — ' + t.note : ''}`),
      제외설비: psmArt.exclusions || [],
      규정량: (psmArt.quantities || []).map((q) => `${q.name}${q.cas && q.cas !== '-' ? '(' + q.cas + ')' : ''}: ${q.limit}`),
      산정식: 'R = C1/T1 + C2/T2 + … + Cn/Tn 이 1 이상이면 대상(별표 13 비고 7)'
    } : undefined,
    내장엔진근거: { headline: out.answer.headline, bullets: (out.answer.bullets || []).slice(0, 6) }
  }, out.answer, psmArt
    ? 'PSM 제출 대상 질문입니다. 업종 목록은 <근거>의 PSM_확정목록.대상업종 8개를 이름·순서 그대로 빠짐없이 나열하고, 항목을 더하거나 빼지 마세요. 별표 13 규정량도 <근거>에 있는 값만 쓰세요.'
    : (env ? '자격·선임 기준 질문입니다. 사업장 규모(1~5종)별 자격기준은 <근거> 별표원문의 행을 그대로 옮겨 표로 정리하고, <근거>에 없는 세부 요건은 "제공된 법령·DB 근거에서 확인되지 않음"이라고 적고 원문(law.go.kr) 확인을 안내하세요. 별표·조문 번호를 새로 만들지 마세요.'
      : (chems.length && airAsk
        ? '물질의 대기오염물질·VOC 지정 여부 질문입니다. 판정은 <근거> 대기오염물질_VOC_확인값의 목록 대조 결과와 화학물질.환경규제 값만으로 하세요. 별표 1·별표 2 목록에 없는 물질은 "대기오염물질 목록에는 포함되어 있지 않다"고 서술형으로 적고(“없음하지만” 같은 비문 금지), 고시 나목(1기압 250℃ 이하 비등점 유기화합물)에는 해당하되 근거의 VOC_나목_면제물질 값이 "면제물질"이면 「도료 함유 VOC 면제물질 지정에 관한 규정」(국립환경과학원예규 제891호) 별표 1에 따라 도료 중 VOC 함유량 산정에서 제외된다는 사실과 예외(자동차 보수용 도료 중 상도-basecoat용 도료)를 함께 적으세요. 개정 연도·개정 사유·“과거엔 대상이었다” 같은 연혁은 근거에 없으므로 쓰지 마세요. 배출시설 설치·배출허용기준·자가측정 조문은 배출시설 운영 사업장에 대한 일반 규정이며 물질 지정 여부의 근거가 아니라고 밝히세요.'
        : (chems.length && briefings.length && !wantAccident
          ? '화학물질 시행일 질문입니다. 시행일·유예기간은 <근거> 화학물질.화관법.시행일_유예기간·비고와 브리핑에 적힌 값만 그대로 쓰고, 유예기간을 계산해 만들지 마세요. 고유번호(예: 2026-1-1354)는 물질 지정 고유번호이며 고시 번호가 아닙니다 — 고시 번호·법령 이름은 근거의 출처에 적힌 것만 쓰세요. 브리핑 출처에 고시 번호가 있으면 근거 줄에 그 고시를 함께 적고, 영문 필드명은 쓰지 마세요.'
          : ''))));

  if (g && g.markdown) {
    out.answer.markdown = g.markdown;
    const gn = groundingNote(g.grounding);
    if (gn) out.notes.push(gn);
    /* 대기오염물질·VOC 질문은 목록 대조 결과를 고정으로 붙인다 — 모델이 흔들려도 확인된 사실이 남게 */
    if (chems.length && airAsk) {
      const dc = dropContradictingAirClaims(out.answer.markdown, chems[0]);
      if (dc.dropped) out.notes.push('근거(대기 비대상)와 반대로 적힌 대기오염물질 표기 ' + dc.dropped + '줄을 지웠습니다.');
      out.answer.markdown = dc.text.replace(/\s+$/, '') + '\n' + airVocVerifiedBlock(chems[0]);
    }
    /* PSM 대상 목록은 LLM 출력과 무관하게 확정 목록을 항상 뒤에 붙인다(호출마다 다른 목록 방지) */
    if (psmArt) {
      let md = out.answer.markdown.replace(/\s+$/, '');
      /* 본문이 업종을 빠뜨렸으면 어느 목록이 기준인지 먼저 밝힌다 */
      const missing = (psmArt.targets || []).filter((t) => t.code && md.indexOf(t.code) < 0);
      if (missing.length) {
        md = '※ 본문의 업종 목록이 법령 원문과 다를 수 있습니다. 아래 「PSM 제출 대상 업종 — 확정 목록」 8개 업종이 기준입니다.\n\n' + md;
      }
      out.answer.markdown = md + '\n' + psmMarkdown(psmArt);
    }
    out.engine = g.provider || 'gemini';
    out.llm = { provider: g.provider || 'gemini', model: g.model, ms: g.ms, truncated: !!g.truncated };
  } else {
    out.engine = 'builtin';
    out.llm = { provider: 'builtin', fallback: !!(g && g.failed), reason: (g && g.reason) || '' };
    if (g && g.reason === 'ai_requires_login') {
      out.notes.push('AI 상세 답변은 로그인 후 이용할 수 있습니다. 지금은 내장 검색 결과만 보여 드립니다.');
    }
    if (g && g.reason === 'ai_requires_post') {
      out.notes.push('AI 상세 답변은 POST 요청으로만 제공합니다(GET 질문은 URL 로그에 남을 수 있어 내장 검색만 실행). 질문을 다시 보내면 AI 답변을 받을 수 있습니다.');
    }
    if (g && g.reason === 'config_free_only_blocked') {
      out.notes.push('서버 AI 모델 설정이 무료 승인 목록을 벗어나 AI 답변을 실행하지 않았습니다. 관리자에게 문의해 주세요.');
    }
  }

  return out;
}

/* [FREE-MODEL-GUARD] 공용(서버 키) 경로 무료 모델 허용목록 가드 — fail-closed.
   환경변수 override(GEMINI_MODEL·GROQ_MODEL·OPENROUTER_MODEL) 원값만 넘기고, 기본값은
   _free-model-guard.js 의 불변 정규 기본값(ROUTE_DEFAULTS)만 쓴다 — 공백만 override 는 미설정.
   승인 목록 밖 override 면 공용 경로 요청을 어떤 제공자도 호출하지 않고 free_model_not_allowed 로
   거부한다. 사용자가 직접 보낸 본인 키(BYOK) 요청은 이 가드로 막지 않는다(기존 계약 보존).
   BYOK 실패 후 서버 체인으로 넘어가는 경우(llmAnswer)에는 호출 전에 같은 판정을 다시 본다.
   빈 선택 모델은 geminiPhase·groqPhase·openRouterPhase 가 각각 호출 0으로 명시 스킵한다. */
const FREE_CFG = FMG.resolveRouteModels('hse-agent', {
  gemini: process.env.GEMINI_MODEL,
  groq: process.env.GROQ_MODEL,
  openrouter: process.env.OPENROUTER_MODEL
});
const FREE_MODEL_CONFIG_ERROR = FREE_CFG.errors;
const SELECTED_GEMINI_MODELS = FREE_CFG.models.gemini;
const SELECTED_GROQ_MODELS = FREE_CFG.models.groq;
const SELECTED_OPENROUTER_MODELS = FREE_CFG.models.openrouter;

/* ------------------------------ handler ------------------------------ */
module.exports = async function handler(req, res) {
  const responseGuard=RESPONSE.protect(res);
  /* 공통 보안 관문 — Origin/CORS(허용 목록만 반사, * 제거) → 메서드 → Content-Type */
  const g = G.enter(req, res, { route: 'hse-agent', methods: ['GET', 'POST'], methodMessage: 'GET 또는 POST 로 호출하세요.' });
  if (!g.ok) return;

  /* IP 기준 레이트리밋 + 전역 일일 상한(공통 가드) */
  const gate = RL.guard(req, res, 'hse-agent');
  if (!gate.ok) return;

  /* 인증은 선택 — 토큰이 없으면 익명 체험(내장 검색), 토큰이 있는데 틀리면 401(익명으로 내려가지 않음) */
  const a = await G.authorize(req, res, { route: 'hse-agent', policy: 'optional', roles: G.ALLOWED_ROLES });
  if (!a.ok) return;
  const aiAllowedRole = a.auth.authenticated ? a.auth.roleAllowed : G.anonAiAllowed();
  let aiAllowed = aiAllowedRole;
  let aiDeniedReason = aiAllowed ? '' : (a.auth.authenticated ? 'forbidden_role' : 'ai_requires_login');
  /* SEC-06 — GET 쿼리 원문(q)은 URL 에 실려 접속·프록시 로그에 남을 수 있다.
     외부 AI(및 BYOK) 호출은 POST 본문으로만 허용하고 GET 은 내장 검색만 돌려준다. */
  if (req.method === 'GET' && aiAllowed) { aiAllowed = false; aiDeniedReason = 'ai_requires_post'; }

  try {
    let question = '';
    let body = null;
    if (req.method === 'GET') {
      question = String((req.query && (req.query.q || req.query.question)) || '');
    } else if (req.method === 'POST') {
      if (!RL.guardBody(req, res, 'hse-agent')) return;
      body = req.body;
      if (typeof body === 'string') {
        if (!body.trim()) body = {};
        else {
          try { body = JSON.parse(body); } catch (e) {
            res.status(400).json({ ok: false, error: 'invalid_json', message: '요청 본문이 올바른 JSON 이 아닙니다.' });
            return;
          }
        }
      }
      if (body === undefined || body === null) body = {};
    responseGuard.addKey(body && body.userKey && body.userKey.apiKey);
      /* 스키마·텍스트 상한 검증 — 실패하면 외부 AI 호출 0회 */
      const v = G.validate('hse-agent', body);
      if (!v.ok) { res.status(v.status || 400).json({ ok: false, error: v.error, message: v.message }); return; }
      question = String((body && (body.question || body.q)) || '');
    } else {
      res.status(405).json({ ok: false, error: 'method_not_allowed' });
      return;
    }

    question = question.trim();
    if (!question) { res.status(400).json({ ok: false, error: 'missing_question', message: '질문(question)을 입력해 주세요.' }); return; }
    if (question.length > 300) { res.status(400).json({ ok: false, error: 'question_too_long', message: '질문은 300자 이내로 입력해 주세요.' }); return; }

    /* SEC-06 개인정보 전송 가드 — GET·POST, 외부 AI 허용 여부와 무관하게 질문·history 를 먼저 검사한다.
       민감 원문·불확실·검증 실패는 422(유형 코드만)로 끝내고 외부 호출(공급자·BYOK·실시간 조회) 0 · quota 소모 0.
       클라이언트의 redaction.applied/maskedCount 는 신뢰하지 않는다. */
    const pv = P.inspect('hse-agent', req.method === 'POST' ? (body || {}) : { question: question });
    if (!pv.ok) { P.reject(res, pv); return; }

    /* SEC-05B 영속 AI 한도 — 검증된 로그인 사용자 UUID·서버 판정 등급으로 외부 AI 호출 전에 예약·판정.
       기본은 fail-closed — HSE_AI_PERSISTENT_LIMIT=on 이 아니면(미설정·오타 포함) 외부 AI 를 열지 않고
       내장 검색으로 대체한다(오프라인 테스트 전용 우회는 실제 운영 환경에서 거부됨).
       한도 활성/차단 상태에서는 익명 외부 AI 스위치(HSE_AGENT_ANON_AI)도 효력 없음 — 익명 체험·토큰 발급 없음. */
    let gateAiAllowed = aiAllowed;
    let gateDeniedReason = aiDeniedReason;
    if (!a.auth.authenticated && L.enforced()) {
      gateAiAllowed = false;
      gateDeniedReason = 'ai_requires_login';
    }
    const reqUserKey = req.method === 'POST' ? BYOK.readUserKey(body) : null;
    /* [FREE-MODEL-GUARD] 공용(서버 키) 경로만 거부한다 — 명시적 BYOK 요청은 기존 계약대로 통과.
       quota 예약·내장 검색 전에 판정해 제공자 호출 0건으로 끝낸다. */
    if (gateAiAllowed && FREE_MODEL_CONFIG_ERROR && !reqUserKey) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(FMG.blockedPayload(FREE_MODEL_CONFIG_ERROR, 'HSE AI 답변 생성'));
      return;
    }
    if (gateAiAllowed) {
      const lim = await L.reserve({ sub: a.auth.sub, role: a.auth.role, route: 'hse-agent' });
      if (!lim.ok) {
        /* 저장소 실패·시간 초과·미설정 → 기존 형식(내장 검색) 대체, 외부 공급자 호출 0 */
        gateAiAllowed = false;
        gateDeniedReason = 'ai_limit_unavailable';
      } else if (lim.allowed === false) {
        L.sendDenied(res, lim);
        return;
      }
    }

    /* 본인 키는 POST 본문으로만 받는다(GET 은 내장 검색만). 요청 문맥에 넣어 answer() 전체가 본다. */
    const store = {
      aiAllowed: gateAiAllowed,
      aiDeniedReason: gateDeniedReason,
      userKey: reqUserKey,
      /* 최근 대화 턴 — "그거 VOC 대상이야?" 같은 이어 묻기를 직전 주제로 풀어 준다(agent.js 가 보낸다) */
      history: req.method === 'POST' ? normalizeHistory(body && body.history) : [],
      usedUserKey: false,
      userKeyWarning: ''
    };
    const data = await reqStore.run(store, function () { return answer(question); });
    if (data && typeof data === 'object') {
      if (store.usedUserKey) data.usedUserKey = true;
      if (store.userKeyWarning) data.userKeyWarning = store.userKeyWarning;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(data);
  } catch (e) {
    if (e && e.userKeyFatal) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: false,
        error: 'user_key_failed',
        provider: e.userKeyProvider || '',
        userKeyKind: e.userKeyKind || 'error',
        message: e.userKeyMessage || '내 AI 키로 답하지 못했습니다. 키를 확인해 주세요.'
      });
      return;
    }
    res.status(500).json({ ok: false, error: 'agent_failed', message: '답변 생성 중 오류가 발생했습니다.' });
  }
};

module.exports.config = { maxDuration: 45 };
/* 테스트에서 후처리 규칙을 직접 검사할 수 있게 노출한다(응답 형식에는 영향 없음) */
module.exports.sanitizeGroundedAnswer = sanitizeGroundedAnswer;
module.exports.fixAwkwardParticles = fixAwkwardParticles;
module.exports.AIR_VOC_FACTS = AIR_VOC_FACTS;
module.exports.GEMINI_SYSTEM = GEMINI_SYSTEM;
module.exports.chemEvidence = chemEvidence;
/* 테스트에서 근거 카드 구분 규칙을 직접 검사할 수 있게 노출한다(응답 형식에는 영향 없음) */
module.exports.scopeSubstanceLegal = scopeSubstanceLegal;
module.exports.lawKindOf = lawKindOf;
/* 오프라인 회귀 시험용 내부 함수 참조(요청 처리에는 쓰이지 않는다) */
module.exports._test = { geminiCall: geminiCall };
