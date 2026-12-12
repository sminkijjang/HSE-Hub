/**
 * HSE Hub — 실시간 법규·기준 검색 API  (v2)
 * GET /api/law-search?q=<검색어>&scope=all|kr|intl
 *
 * 국내 : 국가법령정보센터(open.law.go.kr DRF) 법령 본문검색 + 법령 본문(조문) 조회
 * 해외 : eCFR 공개 검색 API (29 CFR = OSHA, 40 CFR = EPA, 49 CFR = DOT)
 * 권고 : KOSHA GUIDE(기술지원규정) — 산업안전포털 정적 인덱스 + 스마트검색 실시간 보완
 *
 * v2 개선
 *  - EHS 핵심 법령 우선 + 조문제목 일치·검색어 인접도·본문 빈도 가중 스코어링
 *  - 단일 짧은 토큰만 걸린 조문(예: '안전검사' 검색 시 '품질검사') 컷오프
 *  - 조문의 실제 항·호 단위 본문과 수치·주기(figure) 추출
 *  - 법률 → 시행령 → 시행규칙/고시 위계(hier) 표시
 */
'use strict';

const { searchKosha } = require('./_kosha');
const RL = require('./_ratelimit');
const PST = require('../data/processSafetyTerms.json');

const LAW_OC = process.env.LAW_OC || 'abcd';
const LAW_BASE = 'https://www.law.go.kr/DRF';
const UA = 'Mozilla/5.0 (compatible; HSE-Hub/2.0; +https://hse-hub-mu.vercel.app)';

/* 핵심 EHS 법령 — 항상 함께 조회하고 우선 정렬 */
const CORE_LAWS = [
  '산업안전보건기준에 관한 규칙',
  '산업안전보건법',
  '산업안전보건법 시행령',
  '산업안전보건법 시행규칙',
  '중대재해 처벌 등에 관한 법률',
  '중대재해 처벌 등에 관한 법률 시행령',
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

/* ---------- 법령명 직접 지칭 검색 ----------
   '위험물안전관리법'처럼 법령명 자체를 검색하면 그 법령과 시행령·시행규칙 소속 조문을 최우선으로 보여 주고,
   다른 법령이 그 법령명을 본문에서 인용만 한 조문(예: 산업안전보건법 시행규칙 제52조의 "「위험물안전관리법」에 따른")은
   소속 조문 뒤로 보낸다. */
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
  '산안규칙': '산업안전보건기준에 관한 규칙',
  'LPG법': '액화석유가스의 안전관리 및 사업법'
};
const LAW_FAMILIES = (() => {
  const out = [];
  CORE_LAWS.forEach((name) => {
    if (/시행령$|시행규칙$/.test(name)) return;
    const members = [name];
    if (!/규칙$/.test(name)) members.push(name + ' 시행령', name + ' 시행규칙');
    out.push({ name, members });
  });
  return out;
})();

/** 검색어가 특정 법령명을 직접 가리키면 그 법령과 소속 법령(시행령·시행규칙)을 돌려준다. */
function lawTarget(q) {
  const raw = String(q || '');
  const nq = normKO(raw);
  if (!nq || nq.length < 4) return null;
  let best = null;
  const consider = (name, canonical) => {
    const key = normKO(name);
    if (!key || key.length < 4) return;
    let score = 0;
    if (nq === key) score = 1000 + key.length;
    else if (nq.startsWith(key)) score = 800 + key.length;
    else if (key.startsWith(nq)) score = 600 + nq.length * 2 - (key.length - nq.length);
    if (!score) return;
    if (!best || score > best.score) best = { score, key, canonical, matched: name };
  };
  LAW_FAMILIES.forEach((f) => f.members.forEach((m) => consider(m, f.name)));
  Object.keys(LAW_ALIASES).forEach((a) => consider(a, LAW_ALIASES[a]));
  if (!best) return null;
  const family = LAW_FAMILIES.find((f) => f.name === best.canonical);
  if (!family) return null;
  /* 질문이 지칭한 법령(법·시행령·시행규칙) — 다른 호의 같은 번호 조문을 요청 조문으로 착각하지 않게 */
  const memberNorm = family.members.map(normKO);
  let targetLaw = normKO(best.matched || '');
  if (memberNorm.indexOf(targetLaw) < 0) targetLaw = normKO(family.name);
  /* '산업안전보건법 제29조'처럼 조문을 함께 지정하면 그 조문을 점수와 무관하게 1순위로 넣는다 */
  const am = raw.match(/제\s*(\d{1,4})\s*조(?:\s*의\s*(\d{1,2}))?/);
  const articleNo = am ? '제' + am[1] + '조' + (am[2] ? '의' + Number(am[2]) : '') : '';
  return {
    name: family.name,
    keyNorm: best.key,
    members: family.members,
    names: family.members.map(normKO),
    lawKey: targetLaw, // 요청 조문이 소속된 법령의 normKO
    articleRef: !!articleNo,
    articleNo
  };
}

/** 법령명 지칭 검색에서 이 법령이 소속 법령인지 — 소속이면 순번(법 0·시행령 1·시행규칙 2), 아니면 9 */
function lawFamilyIndex(lawName, target) {
  if (!target) return 9;
  const nl = normKO(lawName);
  const i = target.names.indexOf(nl);
  return i >= 0 ? i : 9;
}

/* 실무 약칭 ↔ 법령 정식 용어 — 관리대상물질·허가대상물질·유독물질 계열.
   normKO가 공백을 지우므로 '관리대상유해물질'과 '관리대상 유해물질'이 같은 말로 취급된다. */
const MANAGED_SUBSTANCE_RE = /관리대상\s*(?:유해)?\s*물질|특별관리\s*물질|허가대상\s*(?:유해)?\s*물질|유독물질|인체등유해성물질|유해화학물질/;

/* 화공안전 전문용어 사전(data/processSafetyTerms.json)
   — BLEVE·UVCE·HAZOP·LOPA·MOC·QRA 같은 약어를 법령 본문에 실제로 적히는 한글 용어로 확장한다. */
const PST_ALIASES = [];
(PST.terms || []).forEach((t) => {
  (t.aliases || []).forEach((a) => {
    const k = normKO(a);
    if (k && k.length >= 2) PST_ALIASES.push({ key: k, raw: String(a), t });
  });
});
PST_ALIASES.sort((a, b) => b.key.length - a.key.length);

/** 질의에 포함된 전문용어를 찾는다(영문 약어는 단어 경계, 한글은 부분일치). */
function pstTerm(q) {
  const nq = normKO(q);
  const raw = String(q || '');
  for (const e of PST_ALIASES) {
    let hit = false;
    if (/^[a-z0-9]+$/.test(e.key)) {
      hit = new RegExp('(?<![a-z0-9])' + Array.from(e.key).map(escRe).join('\\s*') + '(?![a-z0-9])', 'i').test(raw);
    } else {
      hit = nq.indexOf(e.key) > -1;
    }
    if (hit) return e.t;
  }
  return null;
}

/* 검색어 영역별로 반드시 함께 조회할 법령 */
const DOMAIN_LAWS = [
  { re: /보일러|압력용기|psv|안전밸브|검사대상기기|열사용기자재|에너지진단|에너지이용/i, laws: ['에너지이용 합리화법'] },
  { re: /전기안전|전기설비|감전|누전|배선|차단기|전기사업/, laws: ['전기안전관리법'] },
  { re: /도시가스|가스배관|가스누출|가스시설/, laws: ['도시가스사업법'] },
  { re: /LPG|액화석유가스/i, laws: ['액화석유가스의 안전관리 및 사업법'] },
  { re: /고압가스/, laws: ['고압가스 안전관리법'] },
  { re: /소방|화재|자체소방대/, laws: ['소방시설 설치 및 관리에 관한 법률', '화재의 예방 및 안전관리에 관한 법률'] },
  { re: /토양/, laws: ['토양환경보전법'] },
  { re: /악취/, laws: ['악취방지법'] },
  { re: /통합허가|통합환경/, laws: ['환경오염시설의 통합관리에 관한 법률'] },
  { re: /연구실/, laws: ['연구실 안전환경 조성에 관한 법률'] },
  { re: /건설기술|안전관리계획|건설공사|비계|굴착|철거|해체/, laws: ['건설기술 진흥법'] },
  { re: /온실가스|배출권|탄소중립|CBAM|넷제로/i, laws: ['온실가스 배출권의 할당 및 거래에 관한 법률', '기후위기 대응을 위한 탄소중립ㆍ녹색성장 기본법'] },
  { re: /석면/, laws: ['석면안전관리법'] },
  { re: /화학물질|MSDS|화관법|물질안전보건자료|유독물질|인체등유해성물질|유해화학물질/i, laws: ['화학물질관리법'] },
  { re: /위험물/, laws: ['위험물안전관리법'] },
  /* 지정수량·규정수량 — 위험물안전관리법 시행령 별표 1이 지정수량을 정하고 법 제2·4~6조가 그 수량을 쓴다.
     본문검색(law.go.kr) 결과는 법령명 가나다순이라 'ㄱ' 법령만 잡히므로 법령을 직접 지정한다. */
  { re: /지정\s*수량/, laws: ['위험물안전관리법', '위험물안전관리법 시행령', '위험물안전관리법 시행규칙'] },
  /* 규정수량 — 화학물질관리법 시행규칙 별표 3의2(사고대비물질 규정수량)의 용어 */
  { re: /규정\s*수량/, laws: ['화학물질관리법', '화학물질관리법 시행규칙'] },
  /* 보유공지·안전거리 — 너비는 위험물안전관리법 시행규칙 별표 4·5·6·11에 있고, 조문(제28~35조)은
     "별표 4와 같다"고만 적으므로 시행규칙 본문을 함께 조회한다. */
  { re: /보유\s*공지|공지\s*너비|이격\s*거리|방유제|안전\s*거리/, laws: ['위험물안전관리법 시행규칙', '위험물안전관리법'] },
  { re: /승강기|에스컬레이터/, laws: ['승강기 안전관리법'] },
  { re: /중대재해/, laws: ['중대재해 처벌 등에 관한 법률'] },
  /* 건강진단·건강상담 — 산안법(제129~134조)과 시행규칙(제197·201~215조)이 짝을 이룬다.
     법령명 검색으로는 시행규칙이 잘 잡히지 않아 함께 조회한다. */
  { re: /특검|특수검진|특수\s*건강\s*진단|배치전\s*검진|배치전\s*건강\s*진단|수시\s*검진|수시\s*건강\s*진단|임시\s*검진|임시\s*건강\s*진단|일반\s*검진|일반\s*건강\s*진단|건강\s*검진|건강\s*진단|건강\s*상담|사후관리|산업보건의|근로자\s*건강\s*센터/, laws: ['산업안전보건법 시행규칙'] },
  /* 안전관리자·보건관리자·관리감독자 — 법은 제15~18조에서 대통령령으로 위임하고,
     실제 자격·선임 기준은 시행령 제14~21조와 별표 2~6에 있다. */
  { re: /보건관리자|안전관리자|관리감독자|안전보건관리책임자|안전보건관리담당자/, laws: ['산업안전보건법 시행령'] },
  /* 도급·협력업체는 도급인·수급인 의무가 산안법과 중대재해처벌법에 나뉘어 있어 함께 조회한다 */
  { re: /도급|수급인|하도급|하수급|협력업체|협력사|외주|하청|원청|contractor/i, laws: ['산업안전보건법 시행령', '산업안전보건법 시행규칙', '중대재해 처벌 등에 관한 법률'] },
  /* 안전보건교육 — 교육시간은 시행규칙 제26조가 별표 4·5로 위임하므로 산안법과 시행규칙을 함께 조회한다 */
  { re: /안전\s*교육|안전보건\s*교육|법정\s*교육|정기\s*교육|특별\s*교육|채용\s*시?\s*교육|작업내용\s*변경\s*시?\s*교육|관리감독자\s*교육|직무\s*교육|기초\s*안전\s*보건\s*교육|기초안전보건교육|교육\s*주기|교육시간/, laws: ['산업안전보건법 시행규칙'] },
  /* 보유공지·안전거리 — 너비는 시행규칙 별표 4·5·6·11에만 있어 조문 본문에 검색어가 없다 */
  { re: /보유\s*공지|공지\s*너비|이격\s*거리|방유제|안전\s*거리/, laws: ['위험물안전관리법 시행규칙', '위험물안전관리법'] },
  /* 과산화물·유기과산화물 — 위험물안전관리법(제5류 위험물: 시행령 별표 1)의 저장·취급 제한과
     화학물질관리법(유해화학물질 취급기준)이 함께 적용된다. 산안규칙은 ALWAYS_LAWS로 이미 조회한다. */
  { re: /과산화물|자기반응성/, laws: ['위험물안전관리법', '위험물안전관리법 시행령', '위험물안전관리법 시행규칙', '화학물질관리법'] }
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
  ['보호구', '개인보호구', '안전모', '안전화', '방진마스크', '방독마스크', '호흡보호구', '보안경'],
  ['작업환경측정', '특수건강진단', '건강진단', '배치전건강진단'],
  /* 건강진단 — 법령은 '특수건강진단·일반건강진단'으로 적고 현장은 '특수검진·배치전검진'이라 부른다 */
  ['특수검진', '특검', '특수건강진단', '배치전검진', '배치전건강진단', '수시검진', '수시건강진단', '임시검진', '임시건강진단'],
  ['일반검진', '일반건강진단', '건강검진'],
  /* 건강상담·사후관리 — 근로자건강센터 상담은 시행규칙 제27조, 결과 조치는 제210조로 이어진다 */
  ['건강상담', '사후관리', '건강관리', '근로자건강센터', '산업보건의', '건강관리카드'],
  /* 안전보건교육 — 현장은 '안전교육주기·교육시간'이라 묻고, 법령은 '정기교육·채용 시 교육·작업내용 변경 시 교육·특별교육·직무교육·건설업 기초안전보건교육'으로 적는다 */
  ['안전교육주기', '안전교육 주기', '안전교육', '안전보건교육', '법정교육', '법정 안전보건교육', '정기교육', '정기 안전보건교육', '특별교육', '채용시교육', '채용 시 교육', '작업내용변경교육', '작업내용 변경 시 교육', '관리감독자 교육', '관리감독자교육', '직무교육', '건설업 기초안전보건교육', '기초안전보건교육', '교육시간', '교육 주기'],
  ['작업측정', '작업환경측정', '작업환경 측정'],
  ['근골', '근골격계', '근골격계질환', '근골격계부담작업'],
  ['뇌심혈관', '뇌심혈관계', '뇌심혈관계질환', '뇌혈관'],
  ['직무스트레스', '스트레스'],
  ['소음', '청력보호'],
  ['석면', 'asbestos'],
  ['계단', '계단참'],
  ['정전기', '정전기화'],
  ['분진', '먼지'],
  ['아황산가스', '이산화황'],
  ['밀폐공간', '밀폐', '산소결핍'],
  ['화기작업', '용접', '용단'],
  ['위험물', '인화성', '인화점'],
  /* 과산화물 — 위험물안전관리법은 '제5류 위험물(자기반응성물질 및 유기과산화물)'로 적는다 */
  ['과산화물', '유기과산화물', '유기 과산화물', '지정과산화물', '지정 과산화물', '자기반응성물질'],
  ['방폭', '폭발위험장소'],
  ['위험성평가', '유해위험요인'],
  ['보일러', '검사대상기기', '특정열사용기자재', '압력용기'],
  ['전기안전', '전기설비', '자가용전기설비', '감전'],
  ['가스', '가스시설', '도시가스', '액화석유가스'],
  ['소방', '소방시설', '화재'],
  ['토양오염', '토양'],
  ['악취', '악취배출시설'],
  ['온실가스', '배출권', '탄소중립', '온실가스배출'],
  ['PSV', '안전밸브', '파열판', '압력방출장치'],
  ['LOTO', '잠금장치', '표지', '에너지차단'],
  ['국소배기', '국소배기장치', '환기', '환기장치'],
  /* 실무 약칭 — 법령은 '관리대상 유해물질'·'허가대상 유해물질'로 적는다 */
  ['관리대상물질', '관리대상유해물질', '관리대상 유해물질', '특별관리물질'],
  ['허가대상물질', '허가대상유해물질', '허가대상 유해물질'],
  ['유독물질', '인체등유해성물질', '유해화학물질'],
  ['특검', '특수건강진단'],
  ['MSDS', '물질안전보건자료', 'SDS'],
  /* 실무에서는 '단기간 작업'이라 부르지만 법령 용어는 '단시간작업'(규칙 제420조 제9호·제424조)이다 */
  ['단기간 작업', '단기간작업', '단시간 작업', '단시간작업', '단기간', '단시간'],
  /* 법령 약칭 */
  ['산안법', '산업안전보건법'],
  ['화관법', '화학물질관리법'],
  ['화평법', '화학물질의 등록 및 평가 등에 관한 법률'],
  ['중처법', '중대법', '중대재해처벌법', '중대재해 처벌 등에 관한 법률']
];

/* 검색 개념 → 법령 원문 용어. 법령은 '도급업체'라는 말을 쓰지 않고 '도급인·수급인·관계수급인·도급'으로 적는다.
   core는 조문 매칭의 핵심어로 승격하고, extra는 점수만 보태는 보조어로 둔다. */
const CONCEPT_GROUPS = [
  {
    re: /도급|수급인|하도급|하수급|협력업체|협력사|외주|하청|원청|발주자|contractor/i,
    core: ['도급', '도급인', '수급인', '관계수급인', '적격수급인', '안전보건총괄책임자', '도급사업', '하도급', '협력업체'],
    extra: ['협의체', '순회점검', '합동점검', '안전보건정보']
  },
  /* 관리대상물질·특별관리물질 — 법령 원문은 '관리대상 유해물질'이다. 정의(제420조)와
     설비·저장·환기 조문이 이 말로 서로를 가리키므로 함께 매칭한다. */
  {
    re: /관리대상\s*(?:유해)?\s*물질|특별관리\s*물질/,
    core: ['관리대상 유해물질', '관리대상유해물질', '특별관리물질'],
    extra: ['유해물질', '별표 12', '국소배기장치', '전체환기장치', '작업환경측정', '특수건강진단']
  },
  /* 허가대상물질 — 규칙 제3편 제3장(제452조~)과 산안법 제118조 */
  {
    re: /허가대상\s*(?:유해)?\s*물질/,
    core: ['허가대상 유해물질', '허가대상유해물질'],
    extra: ['허가대상', '유해ㆍ위험물질의 제조 등 허가', '제조 등 허가']
  },
  /* 유독물질 → 화관법의 '인체등유해성물질'(2024년 개편 이후 용어) */
  {
    re: /유독물질|인체등유해성물질/,
    core: ['인체등유해성물질', '인체급성유해성물질', '인체만성유해성물질'],
    extra: ['유해화학물질', '수입신고', '취급제한']
  },
  /* 특검·특수검진 → 특수건강진단 (산안법 제130조·시행규칙 제201~207조) */
  {
    re: /특검|특수\s*검진|특수\s*건강\s*진단|배치전\s*검진|배치전\s*건강\s*진단|수시\s*검진|수시\s*건강\s*진단|임시\s*검진|임시\s*건강\s*진단/,
    core: ['특수건강진단'],
    extra: ['배치전건강진단', '수시건강진단', '임시건강진단', '건강진단']
  },
  /* 건강진단·건강상담·사후관리 — 법령은 '건강진단'·'사후관리'·'건강관리카드'로 적는다.
     현장의 '근로자 건강 상담'은 산안법 제129~134조(건강진단·사업주 의무·결과 통보)와
     시행규칙 제209·210조(결과 보고·사후관리), 규칙 제669조(직무스트레스)로 이어진다. */
  {
    re: /건강\s*(?:검진|진단|상담|관리)|사후관리|산업보건의|근로자\s*건강\s*센터|직무스트레스/,
    core: ['건강진단', '특수건강진단', '일반건강진단', '사후관리', '건강상담', '건강관리카드'],
    extra: ['근로자건강센터', '산업보건의', '직무스트레스', '작업환경측정']
  },
  /* 선임·자격 — 법은 '보건관리자·안전관리자'를 두도록만 정하고 실제 자격은 시행령 별표에 있다 */
  {
    re: /보건관리자|안전관리자|관리감독자|안전보건관리책임자|안전보건관리담당자/,
    core: ['보건관리자', '안전관리자', '관리감독자', '안전보건관리책임자'],
    extra: ['자격', '선임', '별표 4', '별표 6', '산업보건지도사', '산업안전지도사']
  },
  /* 안전보건교육 — '안전교육주기' 같은 실무 표현은 법령 본문에 그대로 나오지 않는다.
     교육시간·주기를 정한 조문 용어(정기교육·채용 시 교육·특별교육·직무교육 등)로 매칭한다. */
  {
    re: /안전\s*교육|안전보건\s*교육|법정\s*교육|정기\s*교육|정기안전교육|특별\s*교육|채용\s*시?\s*교육|작업내용\s*변경\s*시?\s*교육|관리감독자\s*교육|직무\s*교육|기초\s*안전\s*보건\s*교육|기초안전보건교육|교육\s*주기|교육시간|교육\s*대상/,
    core: ['안전보건교육', '정기교육', '채용 시 교육', '작업내용 변경 시 교육', '특별교육', '직무교육', '건설업 기초안전보건교육', '교육시간'],
    extra: ['별표 4', '별표 5', '관리감독자', '매반기', '일용근로자', '보수교육', '신규교육']
  },
  /* 보유공지·안전거리 — 법령은 '보유공지'(시행규칙 별표 4·5·6·11)·'안전거리'(안전보건규칙 별표 8)로 적고,
     조문 본문에는 "별표 4와 같다"처럼만 적는다. 별표를 가리키는 말과 시설명을 함께 매칭한다. */
  {
    re: /보유\s*공지|공지\s*너비|이격\s*거리|방유제|안전\s*거리/,
    core: ['보유공지', '안전거리', '방유제'],
    extra: ['별표 4', '별표 5', '별표 6', '별표 11', '별표 8', '제조소', '옥내저장소', '옥외탱크저장소', '옥외저장소', '지정수량', '경계표시']
  }
];

/* 한글 검색어 → eCFR 영문 검색어 */
const KO_EN = [
  [/도급업체|도급인|수급인|하도급|하수급인|협력업체|협력사|외주업체|외주|하청|원청|도급/g, 'contractor'],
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
  /* 건강진단 계열 — '특수검진·배치전검진·건강검진'도 같은 영문 검색어로 조회한다 */
  [/특수검진|특검|특수\s*건강\s*진단|배치전\s*검진|배치전\s*건강\s*진단|수시\s*검진|수시\s*건강\s*진단|임시\s*검진|임시\s*건강\s*진단|일반\s*검진|일반\s*건강\s*진단|건강\s*검진|건강\s*진단/g, 'medical surveillance'],
  [/건강\s*상담|사후관리|산업보건의|근로자\s*건강\s*센터|직무스트레스/g, 'medical surveillance health counseling'],
  /* 안전보건교육 — OSHA 1910.30(교육 요건)과 HazCom 1910.1200(h), PSM 1910.119(g) 재교육 */
  [/안전\s*교육|안전보건\s*교육|법정\s*교육|정기\s*교육|특별\s*교육|채용\s*시?\s*교육|직무\s*교육|기초안전보건교육/g, 'training'],
  /* 안전·보건 관리자 — OSHA의 'competent person'(1926.32(f))과 비교한다 */
  [/보건관리자|안전관리자|관리감독자|안전보건관리책임자/g, 'competent person'],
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
  /* 관리대상물질·허가대상물질·특별관리물질 — OSHA는 HazCom(1910.1200)와 Subpart Z(1910.1000)로 규율한다.
     'hazardous substances' 같은 넓은 말은 49 CFR(위험물 운송)만 끌어오므로 HazCom으로 좁힌다. */
  [/관리대상\s*(?:유해)?\s*물질|특별관리\s*물질|허가대상\s*(?:유해)?\s*물질/g, 'hazard communication'],
  [/유독물질|인체등유해성물질/g, 'toxic substances'],
  [/유해화학물질/g, 'hazardous chemicals'],
  [/특수건강진단|특검/g, 'medical surveillance'],
  [/화학물질|MSDS|물질안전보건자료/g, 'hazard communication safety data sheet'],
  [/전기|감전/g, 'electrical safety'],
  [/환기|국소배기/g, 'ventilation'],
  [/압력용기|PSV|안전밸브|파열판/gi, 'pressure vessel relief valve'],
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

/* 자주 찾는 주제의 대표 OSHA 조항 */
const KNOWN_SECTIONS = [
  /* 안전보건교육 — 1910.30(일반산업 교육 요건)과 HazCom 교육(1910.1200(h)) */
  [/안전\s*교육|안전보건\s*교육|법정\s*교육|정기\s*교육|특별\s*교육|채용\s*시?\s*교육|직무\s*교육|교육\s*주기|교육시간|training/i, '1910.30'],
  [/안전\s*교육|안전보건\s*교육|정기\s*교육|특별\s*교육|직무\s*교육|교육\s*주기|교육시간/i, '1910.1200'],
  /* 관리대상 유해물질 — HazCom(1910.1200)과 허용농도(Subpart Z, 1910.1000)를 대표 조항으로 직접 조회한다 */
  [/관리대상\s*(?:유해)?\s*물질|특별관리\s*물질|허가대상\s*(?:유해)?\s*물질|유독물질|인체등유해성물질|유해화학물질/, '1910.1200'],
  [/관리대상\s*(?:유해)?\s*물질|특별관리\s*물질|허가대상\s*(?:유해)?\s*물질|유독물질|인체등유해성물질/, '1910.1000'],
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
  /* 건강진단·건강상담 — 노출·건강기록 열람(1910.1020)과 납 의료감시(1910.1025(j)) */
  [/특수검진|특검|특수\s*건강\s*진단|배치전\s*검진|수시\s*검진|임시\s*검진|일반\s*검진|일반\s*건강\s*진단|건강\s*검진|건강\s*진단|건강\s*상담|사후관리|medical surveillance|health counseling/i, '1910.1020'],
  [/특수검진|특검|특수\s*건강\s*진단|배치전\s*검진|수시\s*검진|임시\s*검진|일반\s*검진|일반\s*건강\s*진단|건강\s*검진|건강\s*진단|건강\s*상담|사후관리|medical surveillance|health counseling/i, '1910.1025(j)'],
  [/보건관리자|안전관리자|관리감독자|안전보건관리책임자|competent person/i, '1926.32'],
  [/전기안전|electrical safety/i, '1910.303'],
  [/안전검사|periodic inspection|inspection/i, '1910.179'],
  [/압력용기|pressure vessel|psv|relief valve/i, '1910.106'],
  /* 도급·협력업체 — OSHA PSM의 계약업체(contractor) 조항과 건설공사 도급 책임 조항 */
  [/도급|수급인|하도급|하수급|협력업체|협력사|외주|하청|원청|contractor/i, '1910.119(h)'],
  [/도급|수급인|하도급|하수급|협력업체|협력사|외주|하청|원청|contractor/i, '1926.16']
];

/* 검색 개념별 핵심 의무 조문 — 점수와 무관하게 먼저 보여 줄 조문 순서.
   (도급업체 검색 시 산안법 제61~66조 → 중대재해처벌법 제5조 → 시행령·시행규칙 순) */
const CONCEPT_PRIORITY = [
  /* PSM 제출 대상·업종·규정량 — 시행령 제43조(업종·별표 13)가 핵심 근거이고,
     작성·제출·심사 조문(법 제44~46조, 시행규칙 제50~52조)이 뒤따른다.
     '대상'을 물었는데 '제출 시기'(시행규칙 제51조)가 첫 근거가 되던 문제를 막는다. */
  {
    re: /^(?=[\s\S]*(?:PSM|공정안전(?:관리|보고서|자료)))(?=[\s\S]*(?:대상|업종|적용|해당|보유\s*설비|규정\s*량|7대|8개))/i,
    laws: ['산업안전보건법 시행령', '산업안전보건법 시행규칙'],
    only: ['산업안전보건법', '산업안전보건법 시행령', '산업안전보건법 시행규칙'],
    keepRe: /공정안전|PSM/i,
    keys: [
      ['산업안전보건법 시행령', ['제43조', '제44조', '제45조']],
      ['산업안전보건법', ['제44조', '제45조', '제46조']],
      ['산업안전보건법 시행규칙', ['제50조', '제51조', '제52조']]
    ]
  },
  /* 화학사고예방관리계획서 — 화관법 제23조(본법) → 시행규칙 제19조(제출·적합통보·5년 재제출) 순.
     '장외영향평가'로 물어도 같은 제도다. */
  {
    re: /화학사고\s*예방\s*관리\s*계획서|장외\s*영향\s*평가/,
    laws: ['화학물질관리법', '화학물질관리법 시행규칙'],
    only: ['화학물질관리법', '화학물질관리법 시행규칙', '화학물질관리법 시행령', '산업안전보건법', '산업안전보건법 시행령'],
    keepRe: /화학사고|취급시설|공정안전보고서/,
    keys: [
      ['화학물질관리법', ['제23조', '제23조의2', '제24조']],
      ['화학물질관리법 시행규칙', ['제19조', '제21조']],
      ['산업안전보건법 시행령', ['제45조']]
    ]
  },
  /* 밀폐공간 산소농도 — 적정공기 기준은 제618조, 측정·기록은 제619조의2,
     작업 프로그램은 제619조다(제619조가 첫 근거가 되던 문제). */
  {
    re: /밀폐\s*공간[\s\S]*(?:산소|적정\s*공기|농도)|산소\s*농도[\s\S]*밀폐/,
    only: ['산업안전보건기준에 관한 규칙'],
    keepRe: /밀폐|산소|환기|감시인/,
    keys: [
      ['산업안전보건기준에 관한 규칙', ['제618조', '제619조의2', '제619조', '제620조', '제623조']]
    ]
  },
  /* 안전보건교육 — 법 제29조(근로자 교육) → 규칙 제26조(교육시간·내용) → 법 제31조·규칙 제28조(건설업 기초안전보건교육)
     → 법 제32조·규칙 제29조(직무교육) → 규칙 제27조(면제·감면) 순으로 보여 준다 */
  {
    re: /안전\s*교육|안전보건\s*교육|법정\s*교육|정기\s*교육|정기안전교육|특별\s*교육|채용\s*시?\s*교육|작업내용\s*변경\s*시?\s*교육|관리감독자\s*교육|직무\s*교육|기초\s*안전\s*보건\s*교육|기초안전보건교육|교육\s*주기|교육시간/,
    keys: [
      ['산업안전보건법', ['제29조', '제31조', '제32조']],
      ['산업안전보건법 시행규칙', ['제26조', '제28조', '제29조', '제27조']]
    ]
  },
  {
    re: /도급|수급인|하도급|하수급|협력업체|협력사|외주|하청|원청|contractor/i,
    keys: [
      ['산업안전보건법', ['제61조', '제62조', '제63조', '제64조', '제65조', '제66조']],
      ['중대재해 처벌 등에 관한 법률', ['제5조']],
      ['산업안전보건법 시행규칙', ['제79조', '제80조', '제81조', '제82조', '제83조']],
      ['산업안전보건법 시행령', ['제52조', '제53조', '제53조의2']]
    ]
  },
  /* 관리대상물질 → 규칙 제3편 제2장(관리대상 유해물질): 정의 → 설비 → 저장 → 국소·전체환기,
     이어서 산안법의 측정·특검 의무 */
  {
    re: /관리대상\s*(?:유해)?\s*물질/,
    keys: [
      ['산업안전보건기준에 관한 규칙', ['제420조', '제422조', '제443조', '제429조', '제430조']],
      ['산업안전보건법', ['제125조', '제130조']]
    ]
  },
  /* 허가대상물질 → 규칙 제3편 제3장(허가대상 유해물질) + 산안법 제118조 */
  {
    re: /허가대상\s*(?:유해)?\s*물질/,
    keys: [
      ['산업안전보건법', ['제118조']],
      ['산업안전보건기준에 관한 규칙', ['제452조', '제453조', '제454조', '제455조', '제457조', '제468조']]
    ]
  },
  /* 특검·특수검진 → 특수건강진단 (산안법 제130조·시행규칙 제201~207조)
     현장에서 '특수검진'이라 부르면 제130조(특수건강진단)를 먼저 보여 준다 */
  {
    re: /특검|특수\s*검진|특수\s*건강\s*진단|배치전\s*검진|배치전\s*건강\s*진단|수시\s*검진|수시\s*건강\s*진단|임시\s*검진|임시\s*건강\s*진단/,
    keys: [
      ['산업안전보건법', ['제130조', '제132조', '제129조', '제131조', '제133조', '제134조']],
      ['산업안전보건법 시행규칙', ['제201조', '제202조', '제203조', '제204조', '제205조', '제209조', '제210조']]
    ]
  },
  /* 일반검진·일반건강진단·건강검진 → 제129조(일반건강진단)와 시행규칙 제197·198조 */
  {
    re: /일반\s*검진|일반\s*건강\s*진단|건강\s*검진/,
    keys: [
      ['산업안전보건법', ['제129조', '제132조']],
      ['산업안전보건법 시행규칙', ['제197조', '제198조', '제209조', '제210조']]
    ]
  },
  /* 건강상담·사후관리 — 결과 조치(제132조)·사후관리(규칙 제210조)·건강관리카드·근로자건강센터·직무스트레스 */
  {
    re: /건강\s*상담|사후관리|산업보건의|근로자\s*건강\s*센터/,
    keys: [
      ['산업안전보건법', ['제132조', '제134조', '제137조']],
      ['산업안전보건법 시행규칙', ['제210조', '제209조', '제215조', '제27조']],
      ['산업안전보건기준에 관한 규칙', ['제669조', '제657조', '제660조']]
    ]
  },
  /* 선임·자격 — 법 제17·18조의 위임에 따른 시행령 제17·21조(자격, 별표 4·6)와 제16·20조(선임)를 먼저 보여 준다 */
  {
    re: /보건관리자/,
    keys: [
      ['산업안전보건법 시행령', ['제21조', '제20조']],
      ['산업안전보건법', ['제18조', '제15조']]
    ]
  },
  {
    re: /안전관리자/,
    keys: [
      ['산업안전보건법 시행령', ['제17조', '제16조']],
      ['산업안전보건법', ['제17조', '제15조']]
    ]
  },
  {
    re: /안전보건관리책임자/,
    keys: [
      ['산업안전보건법', ['제15조']],
      ['산업안전보건법 시행령', ['제14조']]
    ]
  },
  {
    re: /관리감독자/,
    keys: [
      ['산업안전보건법', ['제16조']],
      ['산업안전보건법 시행령', ['제15조']]
    ]
  },
  /* 보유공지·안전거리 — 위험물 시설기준(시행규칙 제28~35조)과 화학설비 안전거리(안전보건규칙 제271·272조)를
     먼저 보여 준다. 별표의 너비 값은 화면의 큐레이션 요약(①·②)이 함께 보여 준다. */
  {
    re: /보유\s*공지|공지\s*너비|이격\s*거리|방유제|안전\s*거리/,
    keys: [
      ['위험물안전관리법 시행규칙', ['제28조', '제30조', '제29조', '제35조']],
      ['산업안전보건기준에 관한 규칙', ['제271조', '제272조']]
    ]
  },
  /* 지정수량 — 시행령 제3조(위험물의 지정수량)가 수량표를 정하고, 법 제2조(정의)·제5조(저장·취급 제한)·
     제6조(시설 설치)가 그 수량을 기준으로 쓴다. */
  {
    re: /지정\s*수량/,
    keys: [
      ['위험물안전관리법 시행령', ['제3조', '제4조', '제5조']],
      ['위험물안전관리법', ['제2조', '제5조', '제6조', '제4조']],
      ['위험물안전관리법 시행규칙', ['제28조', '제30조']]
    ]
  },
  /* 과산화물 — 한 법령이 독점하지 않도록 위험물안전관리법 → 산안규칙 → 시행규칙 → 화관법 순으로 번갈아 놓는다.
     (위험물안전관리법 제5조 저장·취급 제한 / 산안규칙 제113조 폭발성 물질 취급 / 시행규칙 제49조 저장·취급 기준 /
      화학물질관리법 제13조 유해화학물질 취급기준) */
  {
    re: /과산화물|자기반응성/,
    keys: [
      ['위험물안전관리법', ['제5조']],
      ['산업안전보건기준에 관한 규칙', ['제113조']],
      ['위험물안전관리법 시행규칙', ['제49조']],
      ['화학물질관리법', ['제13조']],
      ['위험물안전관리법 시행령', ['제2조', '제3조']],
      ['위험물안전관리법', ['제4조', '제6조']],
      ['산업안전보건기준에 관한 규칙', ['제225조', '제281조']]
    ]
  }
];

/* 조문 본문에 검색어가 없어 점수 매칭으로는 잡히지 않는 개념 — 조문이 별표로 위임하는 경우.
   (예: '보유공지'는 시행규칙 별표 4·5·6·11에만 있고 제28~35조는 "별표 4와 같다"고만 적는다.)
   여기 적은 조문은 점수와 무관하게 실시간 조회 결과에 넣는다. */
const FORCE_PRIORITY = [
  {
    re: /보유\s*공지|공지\s*너비|이격\s*거리|방유제|안전\s*거리/,
    keys: [
      ['위험물안전관리법 시행규칙', ['제28조', '제30조', '제29조', '제35조']],
      ['산업안전보건기준에 관한 규칙', ['제271조', '제272조']]
    ]
  },
  /* 과산화물류는 조문 본문에 물질명이 없고 별표(위험물 시행령 별표 1·시행규칙 별표 18)로만 정해진다.
     조문 본문 점수와 무관하게 관련 법령의 핵심 조문을 함께 넣어 법령별로 고르게 보여 준다. */
  {
    re: /과산화물|자기반응성/,
    base: 120,
    keys: [
      ['위험물안전관리법', ['제5조']],
      ['산업안전보건기준에 관한 규칙', ['제113조']],
      ['위험물안전관리법 시행규칙', ['제49조']],
      ['화학물질관리법', ['제13조']],
      ['위험물안전관리법 시행령', ['제2조', '제3조']],
      ['위험물안전관리법', ['제4조', '제6조']],
      ['산업안전보건기준에 관한 규칙', ['제225조', '제281조']]
    ]
  }
];

/** 강제 포함 조문의 기준 점수(그룹별 base, 없으면 56) */
function forceBase(q) {
  for (const g of FORCE_PRIORITY) {
    if (g.re.test(String(q || ''))) return g.base || 56;
  }
  return 56;
}

function forceRank(q, lawName, no) {
  const nLaw = normKO(lawName), nNo = normKO(no);
  for (const g of FORCE_PRIORITY) {
    if (!g.re.test(String(q || ''))) continue;
    for (let i = 0; i < g.keys.length; i++) {
      if (nLaw !== normKO(g.keys[i][0])) continue;
      const j = g.keys[i][1].findIndex((n) => normKO(n) === nNo);
      if (j >= 0) return i * 10 + j;
    }
  }
  return 9999;
}

function conceptPriorityRank(q, x) {
  const grp = CONCEPT_PRIORITY.find((g) => g.re.test(String(q || '')));
  if (!grp) return 9999;
  const nLaw = normKO(x.law);
  const nNo = normKO(x.no);
  for (let i = 0; i < grp.keys.length; i++) {
    const [lawName, nos] = grp.keys[i];
    if (nLaw !== normKO(lawName)) continue; // '산업안전보건법'이 '산업안전보건법 시행령'을 덮지 않게 정확히 비교
    const j = nos.findIndex((n) => normKO(n) === nNo);
    if (j >= 0) return i * 10 + j;
  }
  return 9999;
}

const cache = new Map();
const lawTextCache = new Map();
const lawMetaCache = new Map();
const TTL = 5 * 60 * 1000;

/* 너무 흔해 단독으로는 근거가 되지 못하는 토큰 — 검색어에서 빼고 조문 매칭에 쓰지 않는다.
   (예: '사다리 기준'의 '기준'이 제270조(내화기준)·제348조(발파의 작업기준)를 끌어오던 문제) */
const WEAK_TOKENS = new Set([
  '기준', '법규', '규정', '법', '법령', '제도', '안전', '관리', '조치', '점검', '절차', '방법', '사항', '내용',
  '경우', '때', '관련', '의무', '검사', '작업', '사업', '위험', '보건', '산업', '설비', '시설',
  /* 일반 복합어 — '안전관리'가 '안전관리자·안전관리전문기관' 제목에 걸려 엉뚱한 조문을 끌어오던 문제 */
  '안전관리', '안전보건관리', '안전보건', '안전대책', '관리계획', '안전관리계획', '안전보건관리계획', '보건관리', '안전보건조치', '안전보건활동'
]);

const FIG_RE = /(\d+(?:\.\d+)?)\s*(개월|년|주|일|시간|분|초|미터|센티미터|밀리미터|킬로그램|톤|킬로|℃|%|퍼센트|럭스|데시벨|회|명|배|mm|cm|kg|dB|lux)/g;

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
  const m = String(body || '').match(new RegExp('<' + name + '>([\\s\\S]*?)</' + name + '>'));
  return m ? decodeXml(m[1]).trim() : '';
}

function normKO(s) {
  return String(s || '').toLowerCase()
    // '제59조 도급'처럼 조문번호와 단어가 붙어 '조도' 같은 가짜 일치가 생기는 것을 막기 위해 경계를 넣는다
    .replace(/제\s*\d+\s*조(?:\s*의\s*\d+)?/g, (m) => m.replace(/\s+/g, '') + '|')
    .replace(/제\s*\d+\s*항/g, (m) => m.replace(/\s+/g, '') + '|')
    .replace(/제\s*\d+\s*호/g, (m) => m.replace(/\s+/g, '') + '|')
    .replace(/[\s·ㆍ,\-_/()[\]{}'"“”‘’ㆍ]/g, '');
}

/* 한국어 복합명사 띄어쓰기 무시 — 법령은 '관리대상 유해물질'처럼 띄어 쓰고 실무는 붙여 쓴다.
   normKO가 공백을 지우므로 비교는 이미 공백 무관이고, 토큰 단위에서도 같게 만들기 위해
   붙여 쓴 말에서 머리말(단기간작업 → 단기간, 관리대상물질 → 관리대상)을 뽑아 함께 쓴다. */
const KO_TAILS = ['물질안전보건자료', '작업환경측정', '특수건강진단', '유해화학물질', '안전보건관리', '안전작업허가', '작업허가서', '위험성평가', '관리체계',
  '유해물질', '화학물질', '건강진단', '작업환경', '작업허가', '보건자료', '안전보건', '보호구', '배출량', '작업계획', '점검표',
  '작업', '관리', '검사', '점검', '설비', '기준', '물질', '허가', '신고', '교육', '측정', '진단', '장치', '시설', '공간', '조치', '조명', '조도',
  '공사', '운반', '하역', '해체', '철거', '굴착', '비계', '전기', '가스', '소방', '화재', '폭발', '누출', '중독', '질식', '감전', '추락', '끼임',
  '설치', '운영', '사용', '제조', '저장', '보관', '처리', '평가', '계획', '기록', '표지', '경고', '방호', '환기', '배기', '소음',
  '분진', '석면', '압력', '안전', '보건', '대상', '약품', '용기', '배관', '밸브', '화학', '독성', '노출', '건강', '재해', '사고', '대응', '대피',
  '비상', '훈련', '기계', '공구', '현장', '공정', '배출', '폐기'];

/** 가장 긴 꼬리말 하나로만 나누고, 꼬리말이 3자 이상일 때만 꼬리말도 함께 쓴다.
 *  ('허가대상유해물질' → 허가대상 + 유해물질 / '단기간작업' → 단기간 + 작업) */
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

function uniqStr(arr) {
  return [...new Set(arr.filter(Boolean))];
}

/* law.go.kr 본문검색에 함께 보낼 띄어쓰기 변형 — 입력한 띄어쓰기와 무관하게 같은 질의를 보낸다.
   기준은 공백을 지운 형태(glued)이고, 복합명사 경계에서 띄어 쓴 형태를 하나 더 보낸다.
   ('단기간작업'과 '단기간 작업'이 서로 다른 법령 목록을 받지 않게 하려는 것) */
function queryVariants(q) {
  const glued = String(q || '').replace(/\s+/g, '').trim();
  if (!glued) return [String(q || '').trim()];
  const heads = koCompoundHeads(glued);
  const split = heads.length ? heads[0] + ' ' + glued.slice(heads[0].length) : '';
  return uniqStr([glued, split]).slice(0, 2);
}

function asArray(v) {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

/* 국내 조문 직행 URL — law.go.kr이 해당 조문을 맨 위에 표시한다 */
function articleUrl(lawName, no) {
  const name = String(lawName || '').replace(/\s+/g, '');
  let art = String(no || '').replace(/\s+/g, '');
  if (!name || !art) return '';
  if (!/^제/.test(art)) art = '제' + art;
  if (!/조$/.test(art)) art = art + '조';
  return 'https://www.law.go.kr/법령/' + encodeURIComponent(name) + '/' + encodeURIComponent(art);
}

function lawUrl(law) {
  if (law && law.mst) return 'https://www.law.go.kr/LSW/lsInfoP.do?lsiSeq=' + encodeURIComponent(law.mst);
  return 'https://www.law.go.kr/LSW/lsSc.do?query=' + encodeURIComponent(String((law && law.name) || '').replace(/\s+/g, ''));
}

function termsUsable(t, q) {
  if (!t) return false;
  if (!WEAK_TOKENS.has(t)) return true;
  return normKO(q) === t; // 질문 전체가 그 단어 하나일 때만 유지
}

function expandTerms(q) {
  const nq = normKO(q);
  const set = new Set();
  if (nq) set.add(nq);
  const addTok = (t) => {
    const n = normKO(t);
    if (!n) return;
    set.add(n);
    /* 붙여 쓴 복합명사는 머리말도 함께 찾는다(단기간작업 → 단기간) */
    koCompoundHeads(n).forEach((h) => { const hn = normKO(h); if (hn) set.add(hn); });
  };
  String(q).split(/[\s,·/]+/).forEach(addTok);
  KO_SYN_GROUPS.forEach((g) => {
    const gn = g.map(normKO);
    if (gn.some((m) => m && (nq.includes(m) || (nq.length >= 2 && m.includes(nq))))) {
      gn.forEach((m) => { if (m) set.add(m); });
    }
  });
  const concept = conceptTerms(q);
  concept.core.concat(concept.extra).forEach((t) => { const n = normKO(t); if (n) set.add(n); });
  return [...set].filter((t) => t.length >= 1);
}

/* 검색 개념(도급업체·협력업체 등)에서 법령 원문 용어를 끌어낸다 */
function conceptTerms(q) {
  const core = [], extra = [];
  CONCEPT_GROUPS.forEach((g) => {
    if (g.re.test(String(q || ''))) {
      g.core.forEach((t) => { if (!core.includes(t)) core.push(t); });
      g.extra.forEach((t) => { if (!extra.includes(t)) extra.push(t); });
    }
  });
  /* 전문용어 사전의 핵심어(BLEVE → 안전밸브·파열판·저장탱크 등)를 조문 매칭 핵심어로 승격한다 */
  const pt = pstTerm(q);
  if (pt) {
    (pt.core || []).forEach((t) => { if (!core.includes(t)) core.push(t); });
    (pt.extra || []).forEach((t) => { if (!extra.includes(t)) extra.push(t); });
  }
  return { core, extra };
}

function lawHier(law) {
  const n = String((law && law.name) || '');
  const kind = String((law && law.kind) || '');
  if (/시행규칙$/.test(n)) return { h: 3, label: '시행규칙' };
  if (/시행령$/.test(n)) return { h: 2, label: '시행령' };
  if (/고시|훈령|예규|지침$/.test(n) || /고시/.test(kind)) return { h: 4, label: '고시·예규' };
  if (/법률/.test(kind) || /법$/.test(n)) return { h: 1, label: '법률' };
  if (/대통령령/.test(kind)) return { h: 2, label: '시행령' };
  if (/부령|총리령/.test(kind)) return { h: 3, label: '시행규칙' };
  return { h: 2, label: kind || '법령' };
}

/* ------------------------------- 국내 ------------------------------- */

function coreRank(name) {
  const n = String(name || '').replace(/\s+/g, '');
  for (let i = 0; i < CORE_LAWS.length; i++) {
    if (n === CORE_LAWS[i].replace(/\s+/g, '')) return 1000 - i * 3;
  }
  for (let i = 0; i < CORE_LAWS.length; i++) {
    if (n.includes(CORE_LAWS[i].replace(/\s+/g, ''))) return 500 - i * 2;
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

/** 조문단위 XML → { no, title, text, items:[{label,text,lvl}] } */
function parseArticleUnit(u) {
  const no = tag(u, '조문번호');
  const gaji = tag(u, '조문가지번호');
  const title = cleanText(tag(u, '조문제목'));
  const items = [];

  const mainText = cleanText(tag(u, '조문내용'));
  if (mainText) items.push({ label: '', text: mainText, lvl: 0 });

  const hangBlocks = String(u).match(/<항>[\s\S]*?<\/항>/g) || [];
  hangBlocks.forEach((hb) => {
    const num = cleanText(tag(hb, '항번호'));
    const txt = cleanText(tag(hb, '항내용'));
    if (txt) items.push({ label: num, text: txt, lvl: 1 });
    const hoBlocks = hb.match(/<호>[\s\S]*?<\/호>/g) || [];
    hoBlocks.forEach((hob) => {
      const hn = cleanText(tag(hob, '호번호'));
      const ht = cleanText(tag(hob, '호내용'));
      if (ht) items.push({ label: hn, text: ht, lvl: 2 });
    });
  });

  const rest = String(u).replace(/<항>[\s\S]*?<\/항>/g, '');
  (rest.match(/<호>[\s\S]*?<\/호>/g) || []).forEach((hob) => {
    const hn = cleanText(tag(hob, '호번호'));
    const ht = cleanText(tag(hob, '호내용'));
    if (ht) items.push({ label: hn, text: ht, lvl: 2 });
  });

  if (!items.length) return null;
  let noLabel = no ? '제' + no + '조' : '';
  if (gaji && gaji !== '00' && gaji !== '0') noLabel += '의' + String(Number(gaji));
  if (!noLabel) return null;
  const text = items.map((it) => it.text).join(' ').replace(/\s+/g, ' ').trim();
  return { no: noLabel, title: title || titleFromText(text) || '', text, items };
}

function parseArticles(xml) {
  const body = String(xml || '');
  const units = body.match(/<조문단위[^>]*>[\s\S]*?<\/조문단위>/g) || [];
  const out = [];
  for (const u of units) {
    if (tag(u, '조문여부') !== '조문') continue;
    const a = parseArticleUnit(u);
    if (a) out.push(a);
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
  let xml = '';
  try {
    xml = await fetchText(url, 12000);
    if (!xml || xml.indexOf('<조문') < 0) xml = await fetchText(url, 12000); // 일시 오류 1회 재시도
  } catch (e) {
    xml = await fetchText(url, 12000);
  }
  if (!xml || xml.indexOf('<조문') < 0) throw new Error('법령 본문 없음');
  lawTextCache.set(key, { t: nowMs(), xml });
  return xml;
}

function makeExcerpt(text, tokens, width) {
  const t = String(text || '');
  const lower = t.toLowerCase();
  let pos = -1;
  for (const tok of tokens) {
    const p = lower.indexOf(String(tok).toLowerCase());
    if (p >= 0 && (pos < 0 || p < pos)) pos = p;
  }
  const w = width || 240;
  if (pos < 0) return t.length > w ? t.slice(0, w) + '…' : t;
  const start = Math.max(0, pos - Math.floor(w * 0.3));
  const end = Math.min(t.length, start + w);
  return (start > 0 ? '…' : '') + t.slice(start, end).trim() + (end < t.length ? '…' : '');
}

/** 항·호 번호가 본문 앞에 이미 붙어 있으면 중복 표기를 피한다 */
function stripLeadLabel(label, text) {
  const t = String(text || '').trim();
  const l = String(label || '').trim();
  if (!l) return t;
  for (const v of [l, l.replace(/\.$/, ''), l.replace(/[()]/g, '')]) {
    if (v && t.startsWith(v)) {
      const rest = t.slice(v.length);
      if (!rest || /^[\s)]/.test(rest)) return rest.trim();
    }
  }
  return t;
}

/** 항·호 중 검색어가 걸리고 수치·기준을 담은 본문을 고른다 */
function pickKeyClauses(items, terms, max) {
  const out = [];
  for (const it of items) {
    if (!it.text || it.text.length < 8) continue;
    const n = normKO(it.text);
    let s = 0;
    terms.forEach((t) => {
      if (t.length >= 2 && n.includes(t)) s += t.length >= 4 ? 4 : t.length >= 3 ? 3 : 1.5;
    });
    if (FIG_RE.test(it.text)) { s += 3; FIG_RE.lastIndex = 0; }
    if (/(하여야 한다|해야 한다|이상|이하|이내|마다|초과|미만|금지)/.test(it.text)) s += 1.5;
    if (it.lvl === 0) s -= 1; // 조문 머리말은 후순위
    if (s <= 0) continue;
    out.push({ it, s });
  }
  out.sort((a, b) => b.s - a.s);
  return out.slice(0, max || 3).map(({ it }) => {
    const body = stripLeadLabel(it.label, it.text);
    return {
      label: body === String(it.text || '').trim() ? (it.label || '') : '',
      text: body.length > 260 ? body.slice(0, 260) + '…' : body
    };
  });
}

/** 수치·주기 추출 */
function figuresOf(text) {
  const out = [];
  const seen = new Set();
  const s = String(text || '');
  let m;
  FIG_RE.lastIndex = 0;
  while ((m = FIG_RE.exec(s))) {
    const unit = m[2];
    if (unit === 'm' || unit === 'cm' || unit === 'mm' || unit === 'kg' || unit === 'dB' || unit === 'lux') {
      // 영문 단위는 앞에 공백이 있어야 수치로 인정
      const before = s[m.index + m[0].length] || '';
      if (before && /[a-zA-Z]/.test(before)) continue;
    }
    const key = m[0].replace(/\s+/g, ' ');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= 8) break;
  }
  return out;
}

function escRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 2글자 토큰은 뒤 글자 경계를 본다(설계단계 ≠ 계단) */
function bodyHit(rawLower, term) {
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
  // 2글자 이하 토큰은 뒤에 조사·공백·문장부호가 와야 단어로 인정한다(설계단계 ≠ 계단, 구조도 ≠ 조도)
  return chars + '(?=$|[^가-힣]|' + PARTICLE + ')';
}

function scoreArticle(a, q, terms, core, law, conceptCore, target) {
  const nq = normKO(q);
  const nTitle = normKO(a.title);
  const raw = String(a.text || '').toLowerCase();
  let s = 0;
  let coreHits = 0;
  const synHit = new Set();
  const cc = conceptCore || new Set();
  const famIdx = target ? lawFamilyIndex(law.name, target) : 9;
  /* 법령명+조문번호로 묻는 경우 — 그 법령 소속의 그 조문만 1순위. 다른 법령의 같은 번호 조문은 근거가 아니다 */
  const reqArt = !!(target && target.articleNo && famIdx < 9
    && normKO(law.name) === target.lawKey && normKO(a.no) === normKO(target.articleNo));
  if (target && target.articleNo && famIdx >= 9) return null;
  if (reqArt) return { s: 900, evidence: 9, requested: true };
  /* 법령명만 지정한 검색에서 소속 법령의 목적·정의 조문은 검색어가 없어도 법령 개요로 함께 보여 준다 */
  const overviewByTarget = !!target && famIdx < 9 && !target.articleRef
    && (/^제1조$/.test(a.no) || /^제2조$/.test(a.no) || /목적|정의|총칙/.test(String(a.title || '')));
  /* 법령 원문 용어(도급인·수급인 등)가 조문제목에 있어야 그 개념의 기준 조문으로 인정한다 */
  const conceptInTitle = Array.from(cc).some((t) => t && nTitle.includes(t));

  if (nq.length >= 2) {
    if (nTitle.includes(nq)) { s += 36; coreHits += 2; }
    const inBody = q.length > 30 ? raw.includes(String(q).toLowerCase()) : bodyHit(raw, nq);
    if (inBody) { s += 20; coreHits += 2; }
  }

  for (const t of terms) {
    if (!t || t.length < 2) continue;
    const isCore = core.has(t);
    const isConcept = cc.has(t);
    if (nTitle.includes(t)) {
      if (isConcept) { s += 18; coreHits++; }
      else {
        s += isCore ? 14 : 8;
        if (isCore) coreHits++; else synHit.add(t);
      }
    } else if (bodyHit(raw, t)) {
      if (isConcept) {
        /* 제목에 개념어가 없는 조문은 본문 언급만으로 핵심 근거가 되지 못한다(안전보건위원회·자료제출 등) */
        if (conceptInTitle) { s += 7; coreHits++; }
        else { s += 2.5; synHit.add(t); }
      } else {
        s += isCore ? 5 : 2.5;
        if (isCore) coreHits++; else synHit.add(t);
      }
    }
  }

  // 근거 컷: 검색어(또는 검색어 구성어)가 있거나, 조문제목에 동의어가 있거나, 동의어가 2개 이상 함께 걸려야 한다
  const titleSyn = Array.from(synHit).some((t) => nTitle.includes(t));
  if (!coreHits && !titleSyn && synHit.size < 2 && !overviewByTarget) return null;

  const rank = coreRank(law.name);
  s += Math.min(rank / 60, 16);
  if (figuresOf(a.text).length) s += 2;
  if (target) {
    if (famIdx < 9) {
      /* 법령명을 직접 지칭했으면 그 법령 소속 조문이 1순위 그룹 */
      s += 90;
      if (overviewByTarget && !coreHits) s = Math.max(s, 130);
    } else if (!target.articleRef && target.keyNorm && normKO(a.text).includes(target.keyNorm)) {
      /* 다른 법령이 법령명만 인용한 조문 — 소속 조문 뒤로 민다 */
      s = Math.min(s, 26);
    }
  }
  return { s, evidence: coreHits + synHit.size };
}

async function searchKorean(q, notes) {
  /* 조문 번호만 입력한 경우('제5조') — 어느 법령인지 알 수 없어 조문 추출이 늘 0건이었다.
     산업안전보건법·안전보건규칙의 그 조문을 대표로 보여 주고, 법령명을 함께 입력하도록 안내한다. */
  const refOnly = String(q || '').replace(/\s+/g, '').match(/^(?:제)?(\d{1,4})조(?:의(\d{1,2}))?$/);
  if (refOnly) {
    const noLabel = '제' + refOnly[1] + '조' + (refOnly[2] ? '의' + Number(refOnly[2]) : '');
    const out = [];
    for (const name of ALWAYS_LAWS) {
      let law = null;
      try { law = await resolveLawByName(name); } catch (e) { law = null; }
      if (!law) continue;
      let arts = [];
      try { arts = parseArticles(await fetchLawXml(law)); } catch (e) { arts = []; }
      const a = arts.find((x) => normKO(x.no) === normKO(noLabel));
      if (!a) continue;
      const hier = lawHier(law);
      const keyClauses = pickKeyClauses(a.items, [], 3);
      if (!keyClauses.length && a.text) keyClauses.push({ label: '', text: a.text.slice(0, 260) });
      out.push({
        law: law.name, lawId: law.id, kind: law.kind, ministry: law.ministry, eff: law.eff,
        hier: hier.h, hierLabel: hier.label, no: a.no, title: a.title || a.no,
        excerpt: makeExcerpt(keyClauses[0].text, [noLabel], 260),
        keyClauses, figures: figuresOf(a.text),
        url: articleUrl(law.name, a.no) || lawUrl(law), score: 40
      });
    }
    notes.push('조문 번호만으로 조회했습니다. 법령명을 함께 입력하면(예: 「산업안전보건법 ' + noLabel + '」) 그 법령의 조문으로 바로 찾습니다.');
    if (out.length) return out;
    notes.push('법령명 없이 ' + noLabel + '만으로는 해당 조문을 찾지 못했습니다.');
    return out;
  }

  const rawWords = String(q).split(/[\s,·/]+/).map(normKO).filter((t) => t && t.length >= 2);
  /* 붙여 쓴 복합명사도 띄어 쓴 검색어와 같은 토큰을 갖게 한다(단기간작업 → 단기간 + 단기간작업) */
  const headWords = rawWords.flatMap((w) => koCompoundHeads(w).map(normKO));
  const words = uniqStr(rawWords.concat(headWords)).filter((t) => t.length >= 2);
  const keptWords = words.filter((t) => !WEAK_TOKENS.has(t));
  /* 모든 단어가 일반어뿐이면(예: '기준') 그때만 원래 단어를 쓴다. */
  const useWords = keptWords.length ? keptWords : words;
  const terms = expandTerms(q).filter((t) => termsUsable(t, q));
  const strong = terms.filter((t) => t.length >= 2 && !WEAK_TOKENS.has(t));
  const concept = conceptTerms(q);
  const CORE_TERMS = new Set(useWords.concat(normKO(q) ? [normKO(q)] : []).map(normKO).concat(concept.core.map(normKO)));
  const CONCEPT_CORE = new Set(concept.core.map(normKO));
  /* 법령명 자체를 검색한 경우 — 그 법령·시행령·시행규칙 소속 조문을 우선 조회·정렬한다 */
  const target = lawTarget(q);
  /* 띄어쓰기 변형(붙여 쓰기/띄어 쓰기)도 함께 조회해 결과를 합친다 */
  const lawLists = await Promise.all(queryVariants(q).map((v) => searchLawList(v).catch(() => [])));
  const laws = [];
  const seenLawMst = new Set();
  lawLists.forEach((list) => (list || []).forEach((l) => {
    if (!l || !l.mst || seenLawMst.has(l.mst)) return;
    seenLawMst.add(l.mst);
    laws.push(l);
  }));
  laws.sort((a, b) => (b.rank - a.rank) || (a.name.length - b.name.length));

  const picks = [];
  const seenMst = new Set();
  const domainNames = [];
  if (target) target.members.forEach((n) => { if (!domainNames.includes(n)) domainNames.push(n); });
  /* 개념별로 근거 법령을 직접 지정 — 본문검색이 그 법령을 돌려주지 않아도 그 법령을 받아 와서 조문을 찾는다
     (예: '화학사고예방관리계획서' → 화학물질관리법 시행규칙 제19조) */
  const conceptLaws = CONCEPT_PRIORITY.find((g) => g.re.test(String(q || '')) && (g.laws || []).length);
  if (conceptLaws) conceptLaws.laws.forEach((n) => { if (!domainNames.includes(n)) domainNames.push(n); });
  DOMAIN_LAWS.forEach((d) => {
    if (d.re.test(q)) d.laws.forEach((n) => { if (!domainNames.includes(n)) domainNames.push(n); });
  });
  /* 전문용어 사전의 영역 법령(예: BLEVE → 고압가스·위험물·화학물질관리법)을 함께 조회한다 */
  const pt = pstTerm(q);
  if (pt) (pt.laws || []).forEach((n) => { if (!domainNames.includes(n)) domainNames.push(n); });
  /* 법령명 지칭·주제별 법령이 여러 건이면 그만큼 조회 건수를 늘린다(잘려서 빠지지 않게) */
  const maxPicks = Math.min(9, Math.max(pt ? 6 : 5, domainNames.length + 2));
  const resolved = await Promise.all(domainNames.concat(ALWAYS_LAWS).map((n) => resolveLawByName(n).catch(() => null)));
  resolved.forEach((base) => {
    if (base && base.mst && !seenMst.has(base.mst)) { picks.push(base); seenMst.add(base.mst); }
  });
  laws.forEach((l) => {
    if (picks.length >= maxPicks) return;
    if (seenMst.has(l.mst)) return;
    seenMst.add(l.mst);
    picks.push(l);
  });

  /* 한 법령의 조문을 점수화해 카드로 만든다 — 첫 조회가 0건이면 핵심 법령을 더 훑는 2차 조회에도 같은 함수를 쓴다 */
  const collectLaw = async (law) => {
    const xml = await fetchLawXml(law);
    const arts = parseArticles(xml);
    const scored = [];
    for (const a of arts) {
      if (a.text.length < 12) continue;
      const r = scoreArticle(a, q, strong, CORE_TERMS, law, CONCEPT_CORE, target);
      if (!r) continue;
      scored.push({ a, ...r });
    }
    scored.sort((x, y) => y.s - x.s);
    const hier = lawHier(law);
    /* 법령명 지칭 검색 — 소속 법령은 그 법령의 주요 조문이 골고루 들어가도록 넉넉히 담는다 */
    const famIdx = target ? lawFamilyIndex(law.name, target) : 9;
    const perLaw = target ? (famIdx === 0 ? 6 : famIdx < 9 ? 4 : 2) : 5;
    const prio = scored.filter((x) => conceptPriorityRank(q, { law: law.name, no: x.a.no }) < 9999);
    /* 별표로 위임하는 조문(보유공지의 시행규칙 제28~35조 등)은 본문에 검색어가 없어 점수가 0이므로 강제로 넣는다.
       개념별 핵심 조문(CONCEPT_PRIORITY)도 같은 방식으로 넣어 "본문에 단어가 없어 탈락"하는 일을 막는다. */
    const forced = [];
    arts.forEach((a) => {
      if (scored.some((s2) => s2.a.no === a.no)) return;
      const fr = forceRank(q, law.name, a.no);
      const cr = conceptPriorityRank(q, { law: law.name, no: a.no });
      if (fr < 9999) forced.push({ a, s: forceBase(q) - fr, forced: true });
      else if (cr < 9999) forced.push({ a, s: 92 - Math.min(cr, 40), forced: true });
    });
    const ordered = forced.concat(prio).concat(scored.filter((x) => prio.indexOf(x) < 0 && !forced.some((f) => f.a === x.a)));
    /* 법령명+조문번호 질문 — 요청한 조문을 점수와 상관없이 맨 앞에 놓는다(2차 정렬 전 잘림 방지) */
    if (target && target.articleNo && normKO(law.name) === target.lawKey) {
      const at = ordered.findIndex((x) => normKO(x.a.no) === normKO(target.articleNo));
      if (at > 0) ordered.unshift(ordered.splice(at, 1)[0]);
    }
    /* 법령명만 지정한 검색은 조문번호 순서(법령 목차)로 보여 주고, 목적·정의를 먼저 놓는다 */
    if (target && !target.articleRef && famIdx < 9) {
      const noNum = (a) => {
        const m = String(a.no || '').match(/제\s*(\d+)\s*조(?:\s*의\s*(\d+))?/);
        return m ? Number(m[1]) + (m[2] ? Number(m[2]) / 100 : 0) : 9999;
      };
      const overview = (a) => (/^제1조$/.test(a.no) || /^제2조$/.test(a.no) || /목적|정의|총칙/.test(String(a.title || '')) ? 0 : 1);
      ordered.sort((p, r) => (overview(p.a) - overview(r.a)) || (noNum(p.a) - noNum(r.a)));
    }
    return ordered.slice(0, Math.max(perLaw, prio.length + forced.length)).map(({ a, s, evidence }) => {
      const keyClauses = pickKeyClauses(a.items, strong, 3);
      /* 별표 위임 조문은 본문이 "별표 4와 같다"뿐이므로 시설기준 조문이라는 점을 발췌로 남긴다 */
      if (!keyClauses.length && a.text) keyClauses.push({ label: '', text: a.text.slice(0, 200) });
      return {
        law: law.name,
        lawId: law.id,
        kind: law.kind,
        ministry: law.ministry,
        eff: law.eff,
        hier: hier.h,
        hierLabel: hier.label,
        no: a.no,
        title: a.title || a.no,
        excerpt: makeExcerpt(keyClauses.length ? keyClauses[0].text : a.text, strong.concat([q]), 260),
        keyClauses,
        figures: figuresOf(a.text),
        /* 요청 조문을 본문에서 인용하는가 — 조문번호 질의에서 '관련 조문' 판단에 쓴다 */
        citesTarget: !!(target && target.articleNo && a.text.indexOf(target.articleNo) > -1),
        url: articleUrl(law.name || law.short, a.no) || lawUrl(law),
        score: s,
        evidence: evidence || 0
      };
    });
  };

  const results = await Promise.allSettled(picks.slice(0, maxPicks).map((law) => collectLaw(law)));

  const out = [];
  const seen = new Set();
  const pushCards = (rows) => {
    (rows || []).forEach((x) => {
      const k = x.law + '|' + x.no;
      if (seen.has(k)) return;
      seen.add(k);
      out.push(x);
    });
  };
  results.forEach((r) => {
    if (r.status !== 'fulfilled') return;
    pushCards(r.value);
  });

  /* 2차 조회 — 본문검색이 돌려준 법령 목록은 법령명 가나다순이라 앞쪽 법령만 잡힌다.
     그래서 '지정수량'처럼 여러 법령이 쓰는 말은 조문이 하나도 안 나올 수 있다.
     법령명이 인식됐더라도(target) 0건이면 핵심 법령을 직접 훑어 요청 조문을 찾는다(예: 중대재해처벌법 제4조). */
  if (!out.length) {
    const tried = new Set(picks.map((p) => normKO(p.name)));
    const extraNames = CORE_LAWS.filter((n) => !tried.has(normKO(n))).slice(0, 10);
    const extraLaws = (await Promise.all(extraNames.map((n) => resolveLawByName(n).catch(() => null)))).filter(Boolean);
    if (extraLaws.length) {
      const res2 = await Promise.allSettled(extraLaws.map((law) => collectLaw(law)));
      res2.forEach((r) => { if (r.status === 'fulfilled') pushCards(r.value); });
    }
  }

  if (!out.length) {
    notes.push(laws.length
      ? '본문검색으로 법령은 찾았지만 검색어가 포함된 조문을 추출하지 못했습니다.'
      : '국가법령정보센터 본문검색 결과가 없습니다.');
    return [];
  }
  const top = out.reduce((m, x) => Math.max(m, x.score), 0);
  const cut = Math.max(14, top * 0.3);
  let kept = out.filter((x) => x.score >= cut || conceptPriorityRank(q, x) < 9999 || (target && lawFamilyIndex(x.law, target) < 9));
  /* 법령명+조문번호 질문 — 소속 법령(법·시행령·시행규칙) 외 조문은 다른 번호라도 근거가 아니다.
     (예: '산안법 제29조'에 섮인 도시가스사업법 제29조·건설기계관리법 제29조) */
  if (target && target.articleNo) {
    const fam = kept.filter((x) => lawFamilyIndex(x.law, target) < 9);
    if (fam.length) kept = fam;
    /* 요청 조문 + 그 조문을 본문에서 인용하는 같은 법령 조문만 — 번호만 같은 다른 법령·다른 주제 조문을 막는다 */
    const req = kept.filter((x) => normKO(x.no) === normKO(target.articleNo) && normKO(x.law) === target.lawKey);
    if (req.length) {
      const cited = kept.filter((x) => req.indexOf(x) < 0 && x.citesTarget)
        .sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 3);
      kept = req.concat(cited);
    }
  }
  /* 개념 검색 — 그 제도를 규율하는 법령만 남긴다(예: PSM 대상에 섮인 고용노동부 직제 시행규칙) */
  const conceptGroup = CONCEPT_PRIORITY.find((g) => g.re.test(String(q || '')));
  if (conceptGroup && (conceptGroup.only || []).length) {
    const allow = new Set(conceptGroup.only.map(normKO));
    const rel = kept.filter((x) => allow.has(normKO(x.law)) || conceptPriorityRank(q, x) < 9999);
    if (rel.length) kept = rel;
  }
  /* 개념 검색 — 제목이 그 제도와 무관한 조문(예: '대상' 단어만 겹친 공표대상 사업장)은 뺄다 */
  if (conceptGroup && conceptGroup.keepRe) {
    const rel = kept.filter((x) => conceptGroup.keepRe.test(String(x.title || '')) || conceptPriorityRank(q, x) < 9999);
    if (rel.length) kept = rel;
  }
  /* 보유공지·안전거리는 시설기준 조문과 별표만 근거다 — 같은 법의 허가·승계·폐지 조문이 '위험물'이라는
     동의어로 함께 딸려 오므로, 이 개념에서는 점수가 높거나 강제 포함한 조문만 남긴다. */
  if (FORCE_PRIORITY.some((g) => g.re.test(String(q || '')))) {
    kept = kept.filter((x) => x.score >= 30 || forceRank(q, x.law, x.no) < 9999 || conceptPriorityRank(q, x) < 9999);
  }
  // 점수 순으로 상위 건을 고른 뒤 화면에서 법률→시행령→시행규칙 순으로 묶어 보여준다
  // (개념 우선순위가 있는 검색어는 그 조문을 먼저 놓는다)
  const hasConcept = CONCEPT_PRIORITY.some((g) => g.re.test(String(q || '')))
    || FORCE_PRIORITY.some((g) => g.re.test(String(q || '')));
  let ordered;
  if (target) {
    /* 법령명 지칭 — 소속 법령(법→시행령→시행규칙) 조문 먼저, 같은 법 안에서는 조문번호 순서(목차).
       조문번호까지 지정하면 그 조문이 무조건 첫 번째다. */
    const noNum = (x) => {
      const m = String(x.no || '').match(/제\s*(\d+)\s*조(?:\s*의\s*(\d+))?/);
      return m ? Number(m[1]) + (m[2] ? Number(m[2]) / 100 : 0) : 9999;
    };
    const overview = (x) => (/^제1조$/.test(x.no) || /^제2조$/.test(x.no) || /목적|정의|총칙/.test(String(x.title || '')) ? 0 : 1);
    const reqRank = (x) => (target.articleNo && normKO(x.no) === normKO(target.articleNo)
      && normKO(x.law) === target.lawKey ? 0 : 1);
    ordered = kept.slice().sort((a, b) => target.articleRef
      ? (reqRank(a) - reqRank(b) || lawFamilyIndex(a.law, target) - lawFamilyIndex(b.law, target) || (b.score - a.score))
      : ((lawFamilyIndex(a.law, target) - lawFamilyIndex(b.law, target)) || (overview(a) - overview(b)) || (noNum(a) - noNum(b))));
  } else if (hasConcept) {
    ordered = kept.slice().sort((a, b) => (conceptPriorityRank(q, a) - conceptPriorityRank(q, b)) || (b.score - a.score));
  } else {
    /* 일반 주제·물질 검색 — 한 법령이 상위를 독점하지 않도록 법령별로 번갈아 놓는다(라운드 로빈) */
    ordered = diversifyByLaw(kept);
  }
  const limit = target ? 14 : (CONCEPT_PRIORITY.some((g) => g.re.test(String(q || ''))) ? 14 : 12);
  return ordered.slice(0, limit).map(({ score, ...rest }) => ({ ...rest, score: Math.round(score) }));
}

/** 법령별로 번갈아 놓는다 — 상위 점수 법령이 목록을 독점하지 않게 한다(동점은 원래 점수 순서 유지). */
function diversifyByLaw(items) {
  if (items.length < 4) return items.slice();
  const groups = new Map();
  items.forEach((x) => {
    if (!groups.has(x.law)) groups.set(x.law, []);
    groups.get(x.law).push(x);
  });
  if (groups.size < 2) return items.slice();
  const topScore = items[0].score || 0;
  /* 상위 점수의 45% 이상인 법령만 번갈아 배치하고, 나머지는 뒤에 점수 순으로 붙인다 */
  const major = [...groups.entries()]
    .filter(([, arr]) => (arr[0].score || 0) >= topScore * 0.45)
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
  items.forEach((x) => { if (!used.has(x)) out.push(x); });
  return out;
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
  /* '1910.119(h)'처럼 항 단위까지 지정하면 그 항의 제목·본문을 발취한다 */
  const sm = String(sec || '').match(/^([\d.]+[a-z]?)(?:\(([a-z0-9]+)\))?$/i);
  if (!sm) return null;
  const base = sm[1];
  const para = sm[2] || '';
  const part = base.split('.')[0];
  const url = `https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-29?part=${part}&section=${base}`;
  const raw = await fetchText(url, 8000);
  const text = cleanText(raw);
  let heading = '';
  let start = 0;
  let ref = '§ ' + base;
  if (para) {
    const pm = text.match(new RegExp('\\(\\s*' + para + '\\s*\\)\\s*([A-Z][^.]{0,90})'));
    if (pm) {
      heading = pm[1].trim();
      start = text.indexOf(pm[0]) + pm[0].length;
      ref = '§ ' + base + '(' + para + ')';
    }
  }
  if (!heading) {
    const m = text.match(new RegExp('§+\\s*' + base.replace('.', '\\.') + '\\s*([A-Z][^.]{0,90})'));
    heading = m ? m[1].trim() : '';
    start = heading ? text.indexOf(heading) + heading.length : 0;
  }
  const excerpt = text.slice(start, start + 320).trim();
  /* "Contractors — ( 1 ) Application"처럼 뒤따라오는 단락 표지를 제목에서 띄다 */
  heading = heading.split(/\s+[\u2014\u2013-]\s+/)[0].trim();
  return {
    agency: 'OSHA', titleNo: '29', part,
    ref,
    heading: heading.replace(/\.$/, ''),
    excerpt,
    url: para
      ? `https://www.ecfr.gov/current/title-29/section-${base}#p-${base}(${para})`
      : `https://www.ecfr.gov/current/title-29/section-${base}`
  };
}

async function searchEcFR(q, notes) {
  const pt = pstTerm(q);
  const en = (pt && pt.enQuery) ? pt.enQuery : toEnglish(q);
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
    if (title === '29' && !/^(1910|1926|1904|1903|1902)/.test(String(part))) continue; // OSHA 안전·보건 기준 이외 29편(기록·노동기준 등) 제외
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

  /* 전문용어 사전의 대표 OSHA 조항(예: BLEVE → 1910.119·1910.110)을 먼저 직접 조회한다 */
  const knownSecs = uniqStr(((pt && pt.osha) || []).concat(KNOWN_SECTIONS.filter(([re]) => re.test(q)).map(([, sec]) => sec))).slice(0, 2);
  const knownRecs = [];
  for (const sec of knownSecs) {
    try {
      const rec = await fetchSectionRecord(sec);
      if (rec && rec.excerpt && !out.some((x) => x.ref === rec.ref)) {
        knownRecs.push(Object.assign({ score: 999 }, rec));
      }
    } catch (e) { /* 대표 조항 조회 실패는 무시 */ }
  }
  if (knownRecs.length) out.unshift(...knownRecs);

  if (!out.length) notes.push(`eCFR에서 "${en}" 검색 결과(29·40 CFR)가 없습니다.`);
  const general = out.filter((x) => x.titleNo === '40' || x.part === '1910' || x.part === '1926');
  const general29 = general.filter((x) => x.titleNo === '29');
  let picked = general29.length >= 3 ? general : out;
  /* 용어 사전 매칭(BLEVE 등)은 대표 조항 중심으로 보여 준다 — 단어 하나가 스친 무관 조항은 제외 */
  if (pt) {
    const keep = picked.filter((x) => knownRecs.some((r) => r.ref === x.ref) || x.score >= 12);
    if (keep.length) picked = keep;
  }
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

  /* IP 기준 레이트리밋 + 전역 일일 상한 — 외부 공공 API(law.go.kr·eCFR·KOSHA) 남용 방지 */
  const gate = RL.guard(req, res, 'law-search');
  if (!gate.ok) return;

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
  const wantKosha = scope === 'all' || scope === 'kr';

  const [kr, intl, kosha] = await Promise.all([
    wantKR ? withTimeout(searchKorean(query, notes), 20000, 'law.go.kr').catch((e) => { errors.push('국내: ' + e.message); return []; }) : Promise.resolve([]),
    wantIntl ? withTimeout(searchEcFR(query, notes), 12000, 'eCFR').catch((e) => { errors.push('해외: ' + e.message); return []; }) : Promise.resolve([]),
    wantKosha ? searchKosha(query, { limit: 6 }).catch((e) => { errors.push('KOSHA GUIDE: ' + e.message); return { guides: [], live: { ok: false, error: e.message, count: 0 } }; }) : Promise.resolve({ guides: [] })
  ]);

  if (kosha && kosha.live && kosha.live.ok === false && !((kosha.guides || []).length)) {
    notes.push('KOSHA GUIDE 실시간 본문 조회는 응답하지 않아 정적 인덱스 결과만 표시합니다.');
  }

  const data = {
    query,
    scope,
    generatedAt: new Date().toISOString(),
    domestic: kr,
    intl,
    kosha: (kosha && kosha.guides) || [],
    koshaAbolished: (kosha && kosha.abolished) || [],
    counts: {
      domestic: kr.length,
      intl: intl.length,
      kosha: ((kosha && kosha.guides) || []).length,
      koshaAbolished: ((kosha && kosha.abolished) || []).length,
      koshaLive: (kosha && kosha.live && kosha.live.count) || 0
    },
    notes,
    errors,
    source: {
      kr: '국가법령정보센터 법령데이터 API (law.go.kr)',
      intl: 'eCFR 공개 검색 API (ecfr.gov) — OSHA 29 CFR / EPA 40 CFR / DOT 49 CFR',
      kosha: '한국산업안전보건공단 산업안전포털 · 스마트검색 (KOSHA GUIDE)'
    },
    koshaMeta: (kosha && kosha.meta) || null,
    elapsedMs: nowMs() - started
  };

  if (kr.length || intl.length || data.kosha.length || data.koshaAbolished.length) cache.set(key, { t: nowMs(), data });
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
  res.status(200).json(data);
};

module.exports.config = { maxDuration: 30 };
