/* ============================================================
   HSE-Hub — 위험물 지정수량 계산기 : 마스터 데이터 (무료·정적)
   ------------------------------------------------------------
   근거 법령 (2026-12-29 확인)
     · 위험물안전관리법 시행령 [별표 1] 위험물 및 지정수량 (제1류~제6류, 품명·지정수량)
       - 제5류 지정수량은 2024. 4. 30. 개정(2024. 7. 31. 시행): 유기과산화물·질산에스테르류 10kg,
         니트로·니트로소·아조·디아조화합물·히드라진 유도체 200kg, 히드록실아민·염류 100kg
     · 위험물안전관리법 시행규칙 [별표 19] 부표 2 유별을 달리하는 위험물의 혼재기준 (운반)
     · 위험물안전관리법 시행규칙 [별표 18] Ⅲ. 저장의 기준 2호·3호 (저장소 혼재)
     · 위험물안전관리법 시행령 제15조(예방규정)·제16조(정기점검)·제17조(정기검사)·제18조(자체소방대)
     · 위험물안전관리법 제4조(지정수량 미만 → 시·도 조례), 제6조(설치허가), 제15조(안전관리자)
   ※ 대표 품목·별칭 사전이며, 현장 제품은 성상·농도·인화점·함량에 따라 달라질 수 있습니다.
     최종 판단은 법령 별표 원문과 관할 소방서 확인을 기준으로 하세요.
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HazmatCatalog = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var META = {
    version: '2026-12-29',
    title: '위험물 지정수량·혼재·다법규 판정 데이터',
    basisDate: '2026-12-29',
    legalBasis: '위험물안전관리법 시행령 별표 1(2024.7.31. 시행 제5류 개정 반영) · 시행규칙 별표 18·별표 19 · 시행령 제15~18조 · 법 제4조·제6조·제15조'
  };

  var CLASSES = [
    { no: 1, name: '제1류', property: '산화성 고체', short: '제1류' },
    { no: 2, name: '제2류', property: '가연성 고체', short: '제2류' },
    { no: 3, name: '제3류', property: '자연발화성 물질 및 금수성 물질', short: '제3류' },
    { no: 4, name: '제4류', property: '인화성 액체', short: '제4류' },
    { no: 5, name: '제5류', property: '자기반응성 물질', short: '제5류' },
    { no: 6, name: '제6류', property: '산화성 액체', short: '제6류' }
  ];

  var ITEMS = [
  {
    "cls": 1,
    "sub": "아염소산염류",
    "name": "아염소산염류",
    "threshold": 50,
    "unit": "kg",
    "aliases": [
      "아염소산염류",
      "아염소산나트륨",
      "아염소산칼륨",
      "아염소산리튬",
      "아염소산염",
      "sodium chlorite"
    ],
    "id": "h001",
    "tags": [],
    "note": ""
  },
  {
    "cls": 1,
    "sub": "염소산염류",
    "name": "염소산염류",
    "threshold": 50,
    "unit": "kg",
    "aliases": [
      "염소산염류",
      "염소산칼륨",
      "염소산나트륨",
      "염소산암모늄",
      "염소산리튬",
      "염소산염",
      "potassium chlorate",
      "sodium chlorate"
    ],
    "id": "h002",
    "tags": [],
    "note": ""
  },
  {
    "cls": 1,
    "sub": "과염소산염류",
    "name": "과염소산염류",
    "threshold": 50,
    "unit": "kg",
    "aliases": [
      "과염소산염류",
      "과염소산칼륨",
      "과염소산암모늄",
      "과염소산나트륨",
      "과염소산리튬",
      "과염소산염",
      "potassium perchlorate",
      "sodium perchlorate"
    ],
    "id": "h003",
    "tags": [],
    "note": ""
  },
  {
    "cls": 1,
    "sub": "무기과산화물",
    "name": "무기과산화물",
    "threshold": 50,
    "unit": "kg",
    "aliases": [
      "과산화나트륨",
      "과산화칼륨",
      "과산화리튬",
      "과산화바륨",
      "과산화칼슘",
      "과산화마그네슘",
      "무기과산화물",
      "sodium peroxide",
      "potassium peroxide"
    ],
    "note": "과산화나트륨·과산화칼륨·과산화리튬은 별표 18 Ⅲ.2 가목 예외 제외 대상인 알칼리금속의 과산화물입니다.",
    "id": "h004",
    "tags": []
  },
  {
    "cls": 1,
    "sub": "브로민산염류",
    "name": "브로민산염류",
    "threshold": 300,
    "unit": "kg",
    "aliases": [
      "브로민산염류",
      "브로민산칼륨",
      "브로민산나트륨",
      "브롬산칼륨",
      "브롬산나트륨",
      "브롬산염",
      "브로민산염"
    ],
    "id": "h005",
    "tags": [],
    "note": ""
  },
  {
    "cls": 1,
    "sub": "질산염류",
    "name": "질산염류",
    "threshold": 300,
    "unit": "kg",
    "aliases": [
      "질산염류",
      "질산칼륨",
      "질산나트륨",
      "질산암모늄",
      "질산은",
      "질산칼슘",
      "질산마그네슘",
      "질산바륨",
      "질산염",
      "potassium nitrate",
      "sodium nitrate"
    ],
    "id": "h006",
    "tags": [],
    "note": ""
  },
  {
    "cls": 1,
    "sub": "아이오딘산염류",
    "name": "아이오딘산염류",
    "threshold": 300,
    "unit": "kg",
    "aliases": [
      "아이오딘산염류",
      "아이오딘산칼륨",
      "요오드산칼륨",
      "아이오딘산나트륨",
      "요오드산나트륨",
      "아이오딘산염",
      "요오드산염"
    ],
    "id": "h007",
    "tags": [],
    "note": ""
  },
  {
    "cls": 1,
    "sub": "과망가니즈산염류",
    "name": "과망가니즈산염류",
    "threshold": 1000,
    "unit": "kg",
    "aliases": [
      "과망가니즈산염류",
      "과망가니즈산칼륨",
      "과망간산칼륨",
      "과망가니즈산나트륨",
      "과망간산나트륨",
      "과망간산염",
      "potassium permanganate"
    ],
    "id": "h008",
    "tags": [],
    "note": ""
  },
  {
    "cls": 1,
    "sub": "다이크로뮴산염류",
    "name": "다이크로뮴산염류",
    "threshold": 1000,
    "unit": "kg",
    "aliases": [
      "다이크로뮴산염류",
      "다이크로뮴산칼륨",
      "다이크롬산칼륨",
      "중크롬산칼륨",
      "다이크로뮴산나트륨",
      "다이크롬산나트륨",
      "중크롬산나트륨",
      "중크롬산암모늄",
      "다이크로뮴산암모늄",
      "중크롬산염",
      "다이크롬산염",
      "potassium dichromate"
    ],
    "id": "h009",
    "tags": [],
    "note": ""
  },
  {
    "cls": 1,
    "sub": "그 밖에 행정안전부령으로 정하는 것(산화성 고체)",
    "name": "차아염소산염류·아질산염류 등",
    "threshold": 300,
    "unit": "kg",
    "aliases": [
      "차아염소산염류·아질산염류 등",
      "차아염소산나트륨",
      "차아염소산칼슘",
      "차아염소산리튬",
      "차아염소산염",
      "아질산나트륨",
      "아질산칼륨",
      "아질산염",
      "염소화아이소사이아누르산",
      "염소화이소시아눌산",
      "트리클로로이소시아누르산",
      "TCCA",
      "퍼옥소이황산염",
      "과황산나트륨",
      "과황산칼륨",
      "과황산암모늄",
      "과황산염",
      "퍼옥소붕산염",
      "과붕산나트륨",
      "과붕산칼륨",
      "과요오드산칼륨",
      "과요오드산나트륨",
      "과요오드산",
      "산화크로뮴",
      "삼산화크로뮴",
      "크롬산",
      "산화납",
      "이산화납",
      "산화요오드"
    ],
    "note": "시행령 별표 1 제1류 제10호·시행규칙 제3조제1항 품명(과요오드산염류, 크로뮴·납·아이오딘 산화물, 아질산염류, 차아염소산염류, 염소화아이소사이아누르산, 퍼옥소이황산염류, 퍼옥소붕산염류)입니다. 제품의 성상·농도에 따라 위험물 해당 여부가 달라질 수 있어 확인이 필요합니다.",
    "subName": "그 밖에 행안부령(산화성 고체)",
    "aliasOnly": true,
    "id": "h010",
    "tags": []
  },
  {
    "cls": 2,
    "sub": "황화인",
    "name": "황화인",
    "threshold": 100,
    "unit": "kg",
    "aliases": [
      "황화인",
      "삼황화인",
      "오황화린",
      "오황화인",
      "칠황화린",
      "칠황화인",
      "삼황화린",
      "P4S3"
    ],
    "id": "h011",
    "tags": [],
    "note": ""
  },
  {
    "cls": 2,
    "sub": "적린",
    "name": "적린",
    "threshold": 100,
    "unit": "kg",
    "aliases": [
      "적린",
      "red phosphorus"
    ],
    "id": "h012",
    "tags": [],
    "note": ""
  },
  {
    "cls": 2,
    "sub": "황",
    "name": "황(유황)",
    "threshold": 100,
    "unit": "kg",
    "aliases": [
      "황(유황)",
      "황",
      "유황",
      "황분",
      "sulfur"
    ],
    "note": "순도 60중량% 이상인 것(불순물은 활석 등 불연성물질과 수분에 한함).",
    "id": "h013",
    "tags": []
  },
  {
    "cls": 2,
    "sub": "철분",
    "name": "철분",
    "threshold": 500,
    "unit": "kg",
    "aliases": [
      "철분",
      "철분말",
      "iron powder"
    ],
    "note": "53μm 표준체를 통과하는 것이 50중량% 미만인 것은 제외.",
    "id": "h014",
    "tags": []
  },
  {
    "cls": 2,
    "sub": "금속분",
    "name": "금속분",
    "threshold": 500,
    "unit": "kg",
    "aliases": [
      "금속분",
      "알루미늄분",
      "알미늄분",
      "알루미늄분말",
      "알미늄분말",
      "아연분",
      "주석분",
      "망간분",
      "티타늄분",
      "알루미늄 파우더",
      "aluminum powder"
    ],
    "note": "알칼리금속·알칼리토류금속·철·마그네슘 외 금속의 분말. 구리분·니켈분 및 150μm 체 통과 50% 미만 제외.",
    "id": "h015",
    "tags": []
  },
  {
    "cls": 2,
    "sub": "마그네슘",
    "name": "마그네슘",
    "threshold": 500,
    "unit": "kg",
    "aliases": [
      "마그네슘",
      "마그네슘분",
      "magnesium"
    ],
    "note": "2mm 체를 통과하지 않는 덩어리, 직경 2mm 이상 막대 모양은 제외.",
    "id": "h016",
    "tags": []
  },
  {
    "cls": 2,
    "sub": "인화성 고체",
    "name": "인화성 고체(고형알코올 등)",
    "threshold": 1000,
    "unit": "kg",
    "aliases": [
      "인화성 고체(고형알코올 등)",
      "인화성고체",
      "인화성 고체",
      "고형알코올",
      "고체알코올",
      "메타알데하이드"
    ],
    "tags": [
      "flammableSolid"
    ],
    "note": "1기압에서 인화점이 40℃ 미만인 고체(고형알코올 등).",
    "id": "h017"
  },
  {
    "cls": 3,
    "sub": "칼륨",
    "name": "칼륨",
    "threshold": 10,
    "unit": "kg",
    "aliases": [
      "칼륨",
      "포타슘",
      "potassium"
    ],
    "tags": [
      "waterReactive"
    ],
    "id": "h018",
    "note": ""
  },
  {
    "cls": 3,
    "sub": "나트륨",
    "name": "나트륨",
    "threshold": 10,
    "unit": "kg",
    "aliases": [
      "나트륨",
      "소듐",
      "sodium"
    ],
    "tags": [
      "waterReactive"
    ],
    "id": "h019",
    "note": ""
  },
  {
    "cls": 3,
    "sub": "알킬알루미늄",
    "name": "알킬알루미늄",
    "threshold": 10,
    "unit": "kg",
    "aliases": [
      "알킬알루미늄",
      "트리에틸알루미늄",
      "트라이에틸알루미늄",
      "트리메틸알루미늄",
      "디에틸알루미늄클로라이드",
      "teal",
      "triethylaluminum"
    ],
    "tags": [
      "waterReactive",
      "alkylAl"
    ],
    "id": "h020",
    "note": ""
  },
  {
    "cls": 3,
    "sub": "알킬리튬",
    "name": "알킬리튬",
    "threshold": 10,
    "unit": "kg",
    "aliases": [
      "알킬리튬",
      "n-부틸리튬",
      "부틸리튬",
      "tert-부틸리튬",
      "메틸리튬",
      "sec-부틸리튬",
      "butyllithium"
    ],
    "tags": [
      "waterReactive",
      "alkylLi"
    ],
    "id": "h021",
    "note": ""
  },
  {
    "cls": 3,
    "sub": "황린",
    "name": "황린",
    "threshold": 20,
    "unit": "kg",
    "aliases": [
      "황린",
      "백린",
      "백린탄",
      "white phosphorus"
    ],
    "tags": [
      "yellowPhosphorus"
    ],
    "note": "물속에 저장하는 물품 — 금수성물질과 같은 저장소에 저장 금지(시행규칙 별표 18 Ⅲ.3).",
    "id": "h022"
  },
  {
    "cls": 3,
    "sub": "알칼리금속(칼륨·나트륨 제외) 및 알칼리토금속",
    "name": "알칼리금속(칼륨·나트륨 제외)·알칼리토금속",
    "threshold": 50,
    "unit": "kg",
    "aliases": [
      "알칼리금속(칼륨·나트륨 제외)·알칼리토금속",
      "리튬",
      "칼슘",
      "스트론튬",
      "바륨",
      "알칼리금속",
      "알칼리토금속",
      "칼슘금속",
      "lithium",
      "calcium"
    ],
    "tags": [
      "waterReactive"
    ],
    "id": "h023",
    "note": ""
  },
  {
    "cls": 3,
    "sub": "유기금속화합물",
    "name": "유기금속화합물",
    "threshold": 50,
    "unit": "kg",
    "aliases": [
      "유기금속화합물",
      "그리냐르시약",
      "테트라에틸납",
      "테트라메틸납",
      "유기주석",
      "유기금속"
    ],
    "tags": [
      "waterReactive"
    ],
    "note": "알킬알루미늄·알킬리튬은 제외.",
    "id": "h024"
  },
  {
    "cls": 3,
    "sub": "금속의 수소화물",
    "name": "금속의 수소화물",
    "threshold": 300,
    "unit": "kg",
    "aliases": [
      "금속의 수소화물",
      "수소화물",
      "수소화나트륨",
      "수소화칼슘",
      "수소화리튬알루미늄",
      "수소화알루미늄리튬",
      "수소화리튬",
      "수소화붕소나트륨",
      "수소화붕소칼륨",
      "lah"
    ],
    "tags": [
      "waterReactive"
    ],
    "id": "h025",
    "note": ""
  },
  {
    "cls": 3,
    "sub": "금속의 인화물",
    "name": "금속의 인화물",
    "threshold": 300,
    "unit": "kg",
    "aliases": [
      "금속의 인화물",
      "금속인화물",
      "인화칼슘",
      "인화아연",
      "인화알루미늄",
      "인화마그네슘"
    ],
    "tags": [
      "waterReactive"
    ],
    "id": "h026",
    "note": ""
  },
  {
    "cls": 3,
    "sub": "칼슘 또는 알루미늄의 탄화물",
    "name": "칼슘·알루미늄의 탄화물",
    "threshold": 300,
    "unit": "kg",
    "aliases": [
      "칼슘·알루미늄의 탄화물",
      "탄화칼슘",
      "칼슘카바이드",
      "탄화알루미늄",
      "알루미늄카바이드",
      "calcium carbide"
    ],
    "tags": [
      "waterReactive"
    ],
    "id": "h027",
    "note": ""
  },
  {
    "cls": 3,
    "sub": "염소화규소화합물",
    "name": "염소화규소화합물",
    "threshold": 300,
    "unit": "kg",
    "aliases": [
      "염소화규소화합물",
      "염소화규소",
      "트리클로로실란",
      "트리클로로실레인",
      "테트라클로로실란",
      "디클로로실란",
      "chlorosilane"
    ],
    "tags": [
      "waterReactive"
    ],
    "note": "시행령 별표 1 제3류 제11호·시행규칙 제3조제2항 품명.",
    "id": "h028"
  },
  {
    "cls": 4,
    "sub": "특수인화물",
    "name": "특수인화물(이황화탄소·디에틸에테르 등)",
    "threshold": 50,
    "unit": "L",
    "aliases": [
      "특수인화물(이황화탄소·디에틸에테르 등)",
      "특수인화물",
      "이황화탄소",
      "cs2",
      "디에틸에테르",
      "에틸에테르",
      "diether",
      "diethyl ether",
      "아세트알데히드",
      "산화프로필렌",
      "프로필렌옥사이드",
      "1,2-에폭시프로판",
      "n-펜탄",
      "펜탄",
      "이소프렌"
    ],
    "note": "이황화탄소, 디에틸에테르 그 밖에 1기압에서 발화점 100℃ 이하 또는 인화점 -20℃ 이하이고 비점 40℃ 이하인 것.",
    "id": "h029",
    "tags": []
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "제1석유류(비수용성)",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "제1석유류비수용성",
      "제1석유류(비수용성)"
    ],
    "aliasOnly": true,
    "id": "h030",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "휘발유(가솔린)",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "휘발유(가솔린)",
      "휘발유",
      "가솔린",
      "자동차용휘발유",
      "무연휘발유",
      "gasoline",
      "petrol"
    ],
    "chem": "휘발유",
    "id": "h031",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "벤젠",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "벤젠",
      "벤졸",
      "benzene"
    ],
    "chem": "벤젠",
    "id": "h032",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "톨루엔",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "톨루엔",
      "메틸벤젠",
      "toluene"
    ],
    "chem": "톨루엔",
    "id": "h033",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "o-자일렌",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "o-자일렌",
      "오르소자일렌",
      "오르토자일렌",
      "o-xylene",
      "1,2-디메틸벤젠"
    ],
    "note": "o-자일렌만 제1석유류(인화점 21℃ 미만). m/p-자일렌·혼합 자일렌은 제2석유류 1,000L.",
    "chem": "오르소자일렌",
    "id": "h034",
    "tags": []
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "시클로헥산",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "시클로헥산",
      "사이클로헥산",
      "cyclohexane"
    ],
    "chem": "시클로헥산",
    "id": "h035",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "n-헥산",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "n-헥산",
      "노말헥산",
      "헥산",
      "hexane"
    ],
    "chem": "노말헥산",
    "id": "h036",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "n-헵탄",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "n-헵탄",
      "노말헵탄",
      "헵탄",
      "heptane"
    ],
    "chem": "n-헵탄",
    "id": "h037",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "메틸에틸케톤(MEK)",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "메틸에틸케톤(MEK)",
      "메틸에틸케톤",
      "mek",
      "2-부타논",
      "methyl ethyl ketone"
    ],
    "note": "물과 1:1로 섞으면 균일 외관을 유지하지 않아 비수용성(200L)으로 분류합니다.",
    "chem": "메틸에틸케톤",
    "id": "h038",
    "tags": []
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "메틸이소부틸케톤(MIBK)",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "메틸이소부틸케톤(MIBK)",
      "메틸이소부틸케톤",
      "mibk",
      "4-메틸-2-펜타논"
    ],
    "chem": "메틸이소부틸케톤",
    "id": "h039",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "에틸벤젠",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "에틸벤젠",
      "ethylbenzene"
    ],
    "chem": "에틸벤젠",
    "id": "h040",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "아세트산에틸(초산에틸)",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "아세트산에틸(초산에틸)",
      "아세트산에틸",
      "초산에틸",
      "에틸아세테이트",
      "ethyl acetate",
      "etoac"
    ],
    "chem": "에틸아세테이트",
    "id": "h041",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "아세트산메틸(초산메틸)",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "아세트산메틸(초산메틸)",
      "아세트산메틸",
      "초산메틸",
      "메틸아세테이트",
      "methyl acetate"
    ],
    "chem": "메틸아세테이트",
    "id": "h042",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "아세트산프로필(초산프로필)",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "아세트산프로필(초산프로필)",
      "아세트산프로필",
      "초산프로필",
      "프로필아세테이트",
      "n-프로필아세테이트"
    ],
    "chem": "초산프로필",
    "id": "h043",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "아세트산이소프로필(초산이소프로필)",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "아세트산이소프로필(초산이소프로필)",
      "아세트산이소프로필",
      "초산이소프로필",
      "이소프로필아세테이트"
    ],
    "id": "h044",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "아크릴로니트릴",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "아크릴로니트릴",
      "아크릴니트릴",
      "acrylonitrile",
      "acn"
    ],
    "chem": "아크릴로니트릴",
    "id": "h045",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "트리에틸아민",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "트리에틸아민",
      "triethylamine",
      "tea"
    ],
    "chem": "트리에틸아민",
    "id": "h046",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "메틸아크릴레이트",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "메틸아크릴레이트",
      "methyl acrylate"
    ],
    "chem": "메틸아크릴레이트",
    "id": "h047",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "에틸아크릴레이트",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "에틸아크릴레이트",
      "ethyl acrylate"
    ],
    "chem": "에틸아크릴레이트",
    "id": "h048",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "비닐아세테이트",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "비닐아세테이트",
      "vinyl acetate"
    ],
    "chem": "비닐아세테이트",
    "id": "h049",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "메틸시클로헥산",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "메틸시클로헥산",
      "메틸사이클로헥산",
      "methylcyclohexane"
    ],
    "chem": "메틸시클로헥산",
    "id": "h050",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "시클로펜탄",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "시클로펜탄",
      "사이클로펜탄",
      "cyclopentane"
    ],
    "chem": "시클로펜탄",
    "id": "h051",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "n-옥탄",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "n-옥탄",
      "노말옥탄",
      "옥탄",
      "octane"
    ],
    "chem": "n-옥탄",
    "id": "h052",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "이소옥탄",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "이소옥탄",
      "isooctane"
    ],
    "chem": "이소옥탄",
    "id": "h053",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(비수용성)",
    "name": "메틸터셔리부틸에테르(MTBE)",
    "threshold": 200,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "메틸터셔리부틸에테르(MTBE)",
      "메틸터셔리부틸에테르",
      "mtbe",
      "tert-부틸메틸에테르"
    ],
    "chem": "메틸터셔리부틸에테르",
    "id": "h054",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "초산아밀(아세트산아밀)",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "초산아밀(아세트산아밀)",
      "초산아밀",
      "아세트산아밀",
      "아밀아세테이트",
      "n-아밀아세테이트",
      "amyl acetate"
    ],
    "note": "초산아밀(아밀아세테이트)은 인화점 약 25℃ → 제2석유류(1,000L)로 분류합니다. 제품별 인화점 확인.",
    "chem": "초산아밀",
    "id": "h055",
    "tags": []
  },
  {
    "cls": 4,
    "sub": "제1석유류(수용성)",
    "name": "제1석유류(수용성)",
    "threshold": 400,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "제1석유류수용성",
      "제1석유류(수용성)"
    ],
    "aliasOnly": true,
    "id": "h056",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(수용성)",
    "name": "아세톤",
    "threshold": 400,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "아세톤",
      "acetone",
      "2-프로파논"
    ],
    "chem": "아세톤",
    "id": "h057",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(수용성)",
    "name": "피리딘",
    "threshold": 400,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "피리딘",
      "pyridine"
    ],
    "chem": "피리딘",
    "id": "h058",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(수용성)",
    "name": "아세토니트릴",
    "threshold": 400,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "아세토니트릴",
      "acetonitrile",
      "메틸시아나이드"
    ],
    "chem": "아세토니트릴",
    "id": "h059",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(수용성)",
    "name": "테트라하이드로퓨란(THF)",
    "threshold": 400,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "테트라하이드로퓨란(THF)",
      "테트라하이드로퓨란",
      "thf",
      "tetrahydrofuran"
    ],
    "chem": "테트라하이드로퓨란",
    "id": "h060",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(수용성)",
    "name": "1,4-다이옥산",
    "threshold": 400,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "1,4-다이옥산",
      "다이옥산",
      "1,4-dioxane",
      "dioxane"
    ],
    "chem": "1,4-다이옥산",
    "id": "h061",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제1석유류(수용성)",
    "name": "tert-부탄올",
    "threshold": 400,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "tert-부탄올",
      "t-부탄올",
      "tert-부틸알코올",
      "2-메틸-2-프로판올"
    ],
    "note": "탄소수 4 포화 1가 알코올이라 알코올류(탄소수 1~3)가 아니며, 물에 완전히 섞여 수용성 제1석유류(400L)로 분류합니다.",
    "chem": "tert-부탄올",
    "id": "h062",
    "tags": []
  },
  {
    "cls": 4,
    "sub": "알코올류",
    "name": "알코올류",
    "threshold": 400,
    "unit": "L",
    "aliases": [
      "알코올류",
      "변성알코올"
    ],
    "aliasOnly": true,
    "id": "h063",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "알코올류",
    "name": "메탄올",
    "threshold": 400,
    "unit": "L",
    "aliases": [
      "메탄올",
      "메틸알코올",
      "methyl alcohol",
      "methanol"
    ],
    "chem": "메탄올",
    "id": "h064",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "알코올류",
    "name": "에탄올",
    "threshold": 400,
    "unit": "L",
    "aliases": [
      "에탄올",
      "에틸알코올",
      "ethyl alcohol",
      "ethanol",
      "주정"
    ],
    "chem": "에탄올",
    "id": "h065",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "알코올류",
    "name": "이소프로필알코올(IPA)",
    "threshold": 400,
    "unit": "L",
    "aliases": [
      "이소프로필알코올(IPA)",
      "이소프로필알코올",
      "ipa",
      "이소프로판올",
      "2-프로판올",
      "isopropanol"
    ],
    "chem": "이소프로필알코올",
    "id": "h066",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "알코올류",
    "name": "1-프로판올(n-프로판올)",
    "threshold": 400,
    "unit": "L",
    "aliases": [
      "1-프로판올(n-프로판올)",
      "1-프로판올",
      "n-프로판올",
      "프로판올",
      "1-propanol",
      "propyl alcohol"
    ],
    "chem": "1-프로판올",
    "id": "h067",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "제2석유류(비수용성)",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "제2석유류비수용성",
      "제2석유류(비수용성)"
    ],
    "aliasOnly": true,
    "id": "h068",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "등유",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "등유",
      "케로신",
      "kerosene"
    ],
    "chem": "등유",
    "id": "h069",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "경유(디젤)",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "경유(디젤)",
      "경유",
      "디젤",
      "디젤유",
      "diesel"
    ],
    "chem": "경유",
    "id": "h070",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "자일렌(크실렌, 혼합)",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "자일렌(크실렌, 혼합)",
      "자일렌",
      "크실렌",
      "혼합자일렌",
      "m-자일렌",
      "p-자일렌",
      "메타자일렌",
      "파라자일렌",
      "메타크실렌",
      "파라크실렌",
      "xylene"
    ],
    "note": "혼합 자일렌·m-자일렌·p-자일렌은 제2석유류(1,000L). o-자일렌은 제1석유류(200L).",
    "chem": "자일렌",
    "id": "h071",
    "tags": []
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "스티렌",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "스티렌",
      "스티롤",
      "styrene",
      "비닐벤젠"
    ],
    "chem": "스티렌",
    "id": "h072",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "클로로벤젠",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "클로로벤젠",
      "염화벤젠",
      "chlorobenzene"
    ],
    "chem": "클로로벤젠",
    "id": "h073",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "테레핀유(테레빈유)",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "테레핀유(테레빈유)",
      "테레핀유",
      "테레빈유",
      "송근유",
      "turpentine"
    ],
    "chem": "테레핀유",
    "id": "h074",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "부틸아세테이트(초산부틸)",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "부틸아세테이트(초산부틸)",
      "부틸아세테이트",
      "초산부틸",
      "n-부틸아세테이트",
      "butyl acetate"
    ],
    "chem": "부틸아세테이트",
    "id": "h075",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "에피클로로히드린",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "에피클로로히드린",
      "epichlorohydrin"
    ],
    "chem": "에피클로로히드린",
    "id": "h076",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "시클로헥사논",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "시클로헥사논",
      "사이클로헥사논",
      "cyclohexanone"
    ],
    "chem": "시클로헥사논",
    "id": "h077",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "아세트산이소부틸(초산이소부틸)",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "아세트산이소부틸(초산이소부틸)",
      "아세트산이소부틸",
      "초산이소부틸",
      "이소부틸아세테이트"
    ],
    "note": "인화점이 21℃ 이상인지 제품별 확인 필요.",
    "chem": "초산이소부틸",
    "id": "h078",
    "tags": []
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "n-부탄올",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "n-부탄올",
      "부탄올",
      "1-부탄올",
      "n-butanol"
    ],
    "chem": "n-부탄올",
    "id": "h079",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(비수용성)",
    "name": "이소부탄올",
    "threshold": 1000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "이소부탄올",
      "isobutanol"
    ],
    "chem": "이소부탄올",
    "id": "h080",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(수용성)",
    "name": "제2석유류(수용성)",
    "threshold": 2000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "제2석유류수용성",
      "제2석유류(수용성)"
    ],
    "aliasOnly": true,
    "id": "h081",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(수용성)",
    "name": "아세트산(초산)",
    "threshold": 2000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "아세트산(초산)",
      "아세트산",
      "초산",
      "acetic acid"
    ],
    "chem": "아세트산",
    "id": "h082",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(수용성)",
    "name": "아크릴산",
    "threshold": 2000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "아크릴산",
      "acrylic acid"
    ],
    "chem": "아크릴산",
    "id": "h083",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(수용성)",
    "name": "N,N-디메틸포름아미드(DMF)",
    "threshold": 2000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "N,N-디메틸포름아미드(DMF)",
      "n,n-디메틸포름아미드",
      "디메틸포름아미드",
      "dmf"
    ],
    "chem": "N,N-디메틸포름아미드",
    "id": "h084",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(수용성)",
    "name": "N,N-디메틸아세트아미드(DMAc)",
    "threshold": 2000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "N,N-디메틸아세트아미드(DMAc)",
      "n,n-디메틸아세트아미드",
      "디메틸아세트아미드",
      "dmac"
    ],
    "chem": "N,N-디메틸아세트아미드",
    "id": "h085",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(수용성)",
    "name": "2-부톡시에탄올(부틸셀로솔브)",
    "threshold": 2000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "2-부톡시에탄올(부틸셀로솔브)",
      "2-부톡시에탄올",
      "부틸셀로솔브",
      "butyl cellosolve"
    ],
    "chem": "2-부톡시에탄올",
    "id": "h086",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(수용성)",
    "name": "2-메톡시에탄올(메틸셀로솔브)",
    "threshold": 2000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "2-메톡시에탄올(메틸셀로솔브)",
      "2-메톡시에탄올",
      "메틸셀로솔브",
      "methyl cellosolve"
    ],
    "chem": "2-메톡시에탄올",
    "id": "h087",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(수용성)",
    "name": "2-에톡시에탄올(에틸셀로솔브)",
    "threshold": 2000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "2-에톡시에탄올(에틸셀로솔브)",
      "2-에톡시에탄올",
      "에틸셀로솔브",
      "ethyl cellosolve"
    ],
    "chem": "2-에톡시에탄올",
    "id": "h088",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제2석유류(수용성)",
    "name": "히드라진",
    "threshold": 2000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "히드라진",
      "하이드라진",
      "hydrazine"
    ],
    "note": "히드라진(유도체 아님) 자체는 제4류 제2석유류(인화점 38℃·수용성)로 분류합니다. 제5류는 히드라진 유도체입니다.",
    "chem": "히드라진",
    "id": "h089",
    "tags": []
  },
  {
    "cls": 4,
    "sub": "제3석유류(비수용성)",
    "name": "제3석유류(비수용성)",
    "threshold": 2000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "제3석유류비수용성",
      "제3석유류(비수용성)"
    ],
    "aliasOnly": true,
    "id": "h090",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제3석유류(비수용성)",
    "name": "중유",
    "threshold": 2000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "중유",
      "벙커c유",
      "fuel oil"
    ],
    "chem": "중유",
    "id": "h091",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제3석유류(비수용성)",
    "name": "크레오소트유",
    "threshold": 2000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "크레오소트유",
      "크레오소트",
      "creosote"
    ],
    "id": "h092",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제3석유류(비수용성)",
    "name": "아닐린",
    "threshold": 2000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "아닐린",
      "aniline"
    ],
    "chem": "아닐린",
    "id": "h093",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제3석유류(비수용성)",
    "name": "니트로벤젠",
    "threshold": 2000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "니트로벤젠",
      "nitrobenzene"
    ],
    "chem": "니트로벤젠",
    "id": "h094",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제3석유류(비수용성)",
    "name": "페놀",
    "threshold": 2000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "페놀",
      "석탄산",
      "phenol"
    ],
    "chem": "페놀",
    "id": "h095",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제3석유류(비수용성)",
    "name": "벤질알코올",
    "threshold": 2000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "벤질알코올",
      "벤질 알코올",
      "benzyl alcohol"
    ],
    "note": "방향족 알코올이라 탄소수 1~3 알코올류가 아님(인화점 93℃ → 제3석유류).",
    "chem": "벤질알코올",
    "id": "h096",
    "tags": []
  },
  {
    "cls": 4,
    "sub": "제3석유류(비수용성)",
    "name": "황산디메틸",
    "threshold": 2000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "황산디메틸",
      "디메틸설페이트",
      "dimethyl sulfate"
    ],
    "chem": "황산디메틸",
    "id": "h097",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제3석유류(비수용성)",
    "name": "담금질유",
    "threshold": 2000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "담금질유",
      "열처리유"
    ],
    "id": "h098",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제3석유류(비수용성)",
    "name": "아세토페논",
    "threshold": 2000,
    "unit": "L",
    "water": "비수용성",
    "aliases": [
      "아세토페논",
      "acetophenone"
    ],
    "chem": "아세토페논",
    "id": "h099",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제3석유류(수용성)",
    "name": "제3석유류(수용성)",
    "threshold": 4000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "제3석유류수용성",
      "제3석유류(수용성)"
    ],
    "aliasOnly": true,
    "id": "h100",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제3석유류(수용성)",
    "name": "에틸렌글리콜",
    "threshold": 4000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "에틸렌글리콜",
      "ethylene glycol",
      "eg"
    ],
    "chem": "에틸렌글리콜",
    "id": "h101",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제3석유류(수용성)",
    "name": "글리세린(글리세롤)",
    "threshold": 4000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "글리세린(글리세롤)",
      "글리세린",
      "글리세롤",
      "glycerin",
      "glycerol"
    ],
    "chem": "글리세린",
    "id": "h102",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제3석유류(수용성)",
    "name": "프로필렌글리콜",
    "threshold": 4000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "프로필렌글리콜",
      "propylene glycol",
      "pg"
    ],
    "chem": "프로필렌글리콜",
    "id": "h103",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제3석유류(수용성)",
    "name": "디메틸설폭사이드(DMSO)",
    "threshold": 4000,
    "unit": "L",
    "water": "수용성",
    "aliases": [
      "디메틸설폭사이드(DMSO)",
      "디메틸설폭사이드",
      "dmso",
      "dimethyl sulfoxide"
    ],
    "chem": "디메틸설폭사이드",
    "id": "h104",
    "tags": [],
    "note": ""
  },
  {
    "cls": 4,
    "sub": "제4석유류",
    "name": "제4석유류",
    "threshold": 6000,
    "unit": "L",
    "aliases": [
      "제4석유류",
      "기어유",
      "실린더유",
      "압축기유",
      "유압유",
      "터빈유"
    ],
    "note": "기어유·실린더유 그 밖에 1기압에서 인화점 200℃ 이상 250℃ 미만(유압유·터빈유는 제품별 인화점 확인).",
    "aliasOnly": false,
    "id": "h105",
    "tags": []
  },
  {
    "cls": 4,
    "sub": "동식물유류",
    "name": "동식물유류",
    "threshold": 10000,
    "unit": "L",
    "aliases": [
      "동식물유류",
      "아마인유",
      "채종유",
      "유채유",
      "대두유",
      "콩기름",
      "옥수수유",
      "면실유",
      "해바라기유",
      "동물유",
      "식물유",
      "식용유"
    ],
    "note": "인화점 250℃ 미만 동·식물성 기름. 법 제20조 용기기준·표시(통칭명·수량·화기엄금)를 갖춘 경우는 제외.",
    "id": "h106",
    "tags": []
  },
  {
    "cls": 5,
    "sub": "유기과산화물",
    "name": "유기과산화물",
    "threshold": 10,
    "unit": "kg",
    "aliases": [
      "유기과산화물",
      "과산화벤조일",
      "bpo",
      "벤조일퍼옥사이드",
      "메틸에틸케톤퍼옥사이드",
      "mekp",
      "쿠멘하이드로퍼옥사이드",
      "쿠멘퍼옥사이드",
      "다이쿠밀퍼옥사이드",
      "dcp",
      "tert-부틸퍼옥사이드",
      "t-부틸퍼옥사이드",
      "tert-부틸하이드로퍼옥사이드",
      "과산화아세틸",
      "사이클로헥산온퍼옥사이드",
      "과산화요소"
    ],
    "tags": [
      "organicPeroxide"
    ],
    "note": "별표 1 비고 20에 따라 불활성 고체와 혼합된 일부 제품(과산화벤조일 35.5% 미만 등)은 제외될 수 있음. 함량 확인 필요.",
    "chem": "과산화벤조일",
    "id": "h107"
  },
  {
    "cls": 5,
    "sub": "질산에스테르류",
    "name": "질산에스테르류",
    "threshold": 10,
    "unit": "kg",
    "aliases": [
      "질산에스테르류",
      "질산에스터류",
      "질산에스테르",
      "질산셀룰로오스",
      "니트로셀룰로오스",
      "질산메틸",
      "질산에틸",
      "질산아밀",
      "질산글리콜",
      "니트로글리콜",
      "펜타에리트리톨테트라나이트레이트",
      "petn"
    ],
    "note": "질산에스테르류. 니트로셀룰로오스 등 화약류 해당 여부는 총포·도검·화약류 등의 안전관리에 관한 법률 확인 필요.",
    "chem": "니트로셀룰로오스",
    "id": "h108",
    "tags": []
  },
  {
    "cls": 5,
    "sub": "니트로화합물",
    "name": "니트로화합물",
    "threshold": 200,
    "unit": "kg",
    "aliases": [
      "니트로화합물",
      "트리니트로톨루엔",
      "tnt",
      "피크린산",
      "트리니트로페놀",
      "디니트로톨루엔",
      "디니트로벤젠",
      "니트로톨루엔",
      "테트릴"
    ],
    "note": "니트로벤젠(모노니트로)은 제4류 제3석유류임.",
    "chem": "트리니트로톨루엔",
    "id": "h109",
    "tags": []
  },
  {
    "cls": 5,
    "sub": "니트로소화합물",
    "name": "니트로소화합물",
    "threshold": 200,
    "unit": "kg",
    "aliases": [
      "니트로소화합물",
      "n-니트로소디페닐아민",
      "니트로소벤젠"
    ],
    "id": "h110",
    "tags": [],
    "note": ""
  },
  {
    "cls": 5,
    "sub": "아조화합물",
    "name": "아조화합물",
    "threshold": 200,
    "unit": "kg",
    "aliases": [
      "아조화합물",
      "아조디이소부티로니트릴",
      "aibn",
      "아조디카본아미드",
      "아조디카르본아미드",
      "아조벤젠"
    ],
    "chem": "아조디이소부티로니트릴",
    "id": "h111",
    "tags": [],
    "note": ""
  },
  {
    "cls": 5,
    "sub": "디아조화합물",
    "name": "디아조화합물",
    "threshold": 200,
    "unit": "kg",
    "aliases": [
      "디아조화합물",
      "디아조벤젠",
      "디아조메탄"
    ],
    "id": "h112",
    "tags": [],
    "note": ""
  },
  {
    "cls": 5,
    "sub": "히드라진 유도체",
    "name": "히드라진 유도체",
    "threshold": 200,
    "unit": "kg",
    "aliases": [
      "히드라진 유도체",
      "히드라진유도체",
      "1,1-디메틸히드라진",
      "udmh",
      "페닐히드라진",
      "2,4-디니트로페닐히드라진"
    ],
    "note": "히드라진(N2H4) 자체는 유도체가 아니므로 제5류가 아님(제4류 제2석유류로 분류).",
    "chem": "페닐히드라진",
    "id": "h113",
    "tags": []
  },
  {
    "cls": 5,
    "sub": "히드록실아민",
    "name": "히드록실아민",
    "threshold": 100,
    "unit": "kg",
    "aliases": [
      "히드록실아민",
      "하이드록실아민",
      "hydroxylamine"
    ],
    "chem": "히드록실아민",
    "id": "h114",
    "tags": [],
    "note": ""
  },
  {
    "cls": 5,
    "sub": "히드록실아민염류",
    "name": "히드록실아민염류",
    "threshold": 100,
    "unit": "kg",
    "aliases": [
      "히드록실아민염류",
      "황산히드록실아민",
      "황산하이드록실아민",
      "하이드록실아민황산염",
      "염산히드록실아민",
      "하이드록실아민염산염",
      "하이드록실아민염류"
    ],
    "chem": "황산히드록실아민",
    "id": "h115",
    "tags": [],
    "note": ""
  },
  {
    "cls": 6,
    "sub": "과염소산",
    "name": "과염소산",
    "threshold": 300,
    "unit": "kg",
    "aliases": [
      "과염소산",
      "perchloric acid"
    ],
    "note": "과염소산 용액(농도 확인). 과염소산염류(제1류 50kg)와 구분.",
    "chem": "과염소산",
    "id": "h116",
    "tags": []
  },
  {
    "cls": 6,
    "sub": "과산화수소",
    "name": "과산화수소(농도 36중량% 이상)",
    "threshold": 300,
    "unit": "kg",
    "aliases": [
      "과산화수소(농도 36중량% 이상)",
      "과산화수소",
      "h2o2",
      "hydrogen peroxide",
      "하이드로젠퍼옥사이드"
    ],
    "minPct": 36,
    "note": "농도 36중량% 이상인 것만 제6류 위험물(300kg). 36% 미만은 위험물 비해당.",
    "chem": "과산화수소",
    "id": "h117",
    "tags": []
  },
  {
    "cls": 6,
    "sub": "질산",
    "name": "질산(비중 1.49 이상)",
    "threshold": 300,
    "unit": "kg",
    "aliases": [
      "질산(비중 1.49 이상)",
      "질산",
      "발연질산",
      "nitric acid",
      "hno3"
    ],
    "note": "비중 1.49 이상(약 98% 이상 발연질산)인 것만 제6류 위험물(300kg). 일반 질산(예: 65%)은 위험물 비해당.",
    "chem": "질산",
    "id": "h118",
    "tags": []
  },
  {
    "cls": 6,
    "sub": "할로젠간화합물",
    "name": "할로젠간화합물",
    "threshold": 300,
    "unit": "kg",
    "aliases": [
      "할로젠간화합물",
      "할로겐간화합물",
      "삼불화염소",
      "삼불화브롬",
      "오불화브롬",
      "오불화요오드",
      "삼염화요오드",
      "일염화요오드",
      "브롬화클로린",
      "clf3",
      "brf3"
    ],
    "note": "시행령 별표 1 제6류 제4호·시행규칙 제3조제4항 품명(할로젠간화합물).",
    "id": "h119",
    "tags": []
  }
];

  var FACILITIES = [
    { key: '제조소', name: '제조소', kind: '제조소', desc: '위험물을 제조하거나 제조와 함께 저장·취급하는 시설',
      prevention: { mode: '취급', mult: 10, text: '지정수량의 10배 이상의 위험물을 취급하는 제조소' } },
    { key: '옥내저장소', name: '옥내저장소', kind: '저장소', desc: '건축물 안에 설치된 저장소', mixExceptionOk: true,
      prevention: { mode: '저장', mult: 150, text: '지정수량의 150배 이상의 위험물을 저장하는 옥내저장소' } },
    { key: '옥외저장소', name: '옥외저장소', kind: '저장소', desc: '건축물 밖에 설치된 저장소', mixExceptionOk: true,
      prevention: { mode: '저장', mult: 100, text: '지정수량의 100배 이상의 위험물을 저장하는 옥외저장소' } },
    { key: '옥외탱크저장소', name: '옥외탱크저장소', kind: '저장소', desc: '옥외에 설치된 탱크 저장소',
      prevention: { mode: '저장', mult: 200, text: '지정수량의 200배 이상의 위험물을 저장하는 옥외탱크저장소' } },
    { key: '옥내탱크저장소', name: '옥내탱크저장소', kind: '저장소', desc: '건축물 안에 설치된 탱크 저장소', prevention: null },
    { key: '지하탱크저장소', name: '지하탱크저장소', kind: '저장소', desc: '지하에 매설한 탱크 저장소', prevention: null },
    { key: '간이탱크저장소', name: '간이탱크저장소', kind: '저장소', desc: '간이한 구조의 탱크 저장소', prevention: null },
    { key: '암반탱크저장소', name: '암반탱크저장소', kind: '저장소', desc: '암반 내 공간을 이용한 탱크 저장소',
      prevention: { mode: '무조건', mult: null, text: '암반탱크저장소(수량과 무관)' } },
    { key: '이동탱크저장소', name: '이동탱크저장소', kind: '저장소', desc: '차량에 고정된 탱크 저장소', prevention: null },
    { key: '주유취급소', name: '주유취급소', kind: '취급소', desc: '자동차 등에 위험물을 주유하는 취급소', prevention: null },
    { key: '판매취급소', name: '판매취급소', kind: '취급소', desc: '위험물을 용기에 담아 판매하는 취급소', prevention: null },
    { key: '이송취급소', name: '이송취급소', kind: '취급소', desc: '배관 등으로 위험물을 이송하는 취급소',
      prevention: { mode: '무조건', mult: null, text: '이송취급소(수량과 무관)' } },
    { key: '일반취급소', name: '일반취급소', kind: '취급소', desc: '주유·판매·이송 외 목적으로 위험물을 취급하는 취급소',
      prevention: { mode: '취급', mult: 10, text: '지정수량의 10배 이상의 위험물을 취급하는 일반취급소(제4류(특수인화물 제외)만 지정수량 50배 이하 + 제1석유류·알코올류 10배 이하로서 보일러·버너형 또는 용기에 옮겨 담는 일반취급소는 제외)' } }
  ];

  /* 위험물 제외(고압가스 등) — '미분류'와 구분해 표시 */
  var NON_HAZARD = [
    { names: ['물', '증류수', '소금', '모래', '요소', '시트르산', '구연산'], reason: '위험물안전관리법상 위험물(별표 1)에 해당하지 않는 물질로 입력되었습니다.' },
    { names: ['lpg', '액화석유가스', '프로판', '부탄', '도시가스', 'lng', '천연가스', '메탄', '에탄', '수소', '산소', '질소', '아르곤', '이산화탄소', '헬륨', '아세틸렌', '에틸렌', '산화에틸렌', '염화비닐', '암모니아', '염소', '황화수소', '이산화황', '일산화탄소', '포스겐', '시안화수소', '염화수소', '불화수소', '삼불화질소', '삼불화염소', '사불화규소', '포스핀', '아르신', '디보란', '브롬화메틸'], reason: '고압가스 안전관리법 대상(가스)으로 위험물안전관리법 위험물(별표 1)이 아닙니다. 고압가스 별도 기준을 확인하세요.' }
  ];

  /* 시행규칙 [별표 19] 부표 2 — 유별을 달리하는 위험물의 혼재기준(운반)
     1=제1류 … 6=제6류.  'O'=혼재 가능, 'X'=혼재 불가.
     비고 3: 이 표는 지정수량의 1/10 이하의 위험물에 대하여는 적용하지 아니한다. */
  var MIX19 = {
    grid: {
      '1': { '1': '', '2': 'X', '3': 'X', '4': 'X', '5': 'X', '6': 'O' },
      '2': { '1': 'X', '2': '', '3': 'X', '4': 'O', '5': 'O', '6': 'X' },
      '3': { '1': 'X', '2': 'X', '3': '', '4': 'O', '5': 'X', '6': 'X' },
      '4': { '1': 'X', '2': 'O', '3': 'O', '4': '', '5': 'O', '6': 'X' },
      '5': { '1': 'X', '2': 'O', '3': 'X', '4': 'O', '5': '', '6': 'X' },
      '6': { '1': 'O', '2': 'X', '3': 'X', '4': 'X', '5': 'X', '6': '' }
    },
    exemptRatio: 0.1,
    basis: '위험물안전관리법 시행규칙 [별표 19] 위험물의 운반에 관한 기준 — 부표 2 유별을 달리하는 위험물의 혼재기준 (시행규칙 제50조)',
    note: '비고 3: 이 표는 지정수량의 1/10 이하의 위험물에 대하여는 적용하지 아니한다.'
  };

  /* 시행규칙 [별표 18] Ⅲ. 저장의 기준 제2호 단서(옥내저장소·옥외저장소에서 유별로 정리 저장하고 서로 1m 이상 간격을 두면 허용) */
  var STORAGE_EXCEPTIONS = [
    { pair: [1, 5], key: '가', text: '가. 제1류 위험물(알칼리금속의 과산화물 또는 이를 함유한 것을 제외한다)과 제5류 위험물', rejectTagOnCls1: 'alkaliPeroxide' },
    { pair: [1, 6], key: '나', text: '나. 제1류 위험물과 제6류 위험물' },
    { pair: [1, 3], key: '다', text: '다. 제1류 위험물과 제3류 위험물 중 자연발화성물질(황린 또는 이를 함유한 것에 한한다)', requireTagOnCls3: 'yellowPhosphorus' },
    { pair: [2, 4], key: '라', text: '라. 제2류 위험물 중 인화성고체와 제4류 위험물', requireTagOnCls2: 'flammableSolid' },
    { pair: [3, 4], key: '마', text: '마. 제3류 위험물 중 알킬알루미늄등과 제4류 위험물(알킬알루미늄 또는 알킬리튬을 함유한 것에 한한다)', requireTagOnCls3Any: ['alkylAl', 'alkylLi'], noteOnly: '제4류 위험물이 알킬알루미늄·알킬리튬을 함유한 경우에 한한 예외로, 해당 여부는 제품 구성 확인이 필요합니다.' },
    { pair: [4, 5], key: '바', text: '바. 제4류 위험물 중 유기과산화물 또는 이를 함유하는 것과 제5류 위험물 중 유기과산화물 또는 이를 함유한 것', requireTagOnCls5: 'organicPeroxide', noteOnly: '제4류 위험물 중 유기과산화물을 함유한 경우에 한한 예외로, 해당 여부는 제품 구성 확인이 필요합니다.' }
  ];

  /* R값(지정수량 배수) 구간 안내 — 모두 법령·조례에 근거한 사실만 기재 */
  var BANDS = [
    { max: 0.2, key: 'under02', label: '지정수량 미만', tone: 'ok',
      desc: '제조소등 설치허가 대상이 아닙니다. 지정수량 미만 위험물의 저장·취급 기준은 시·도 조례(위험물안전관리법 제4조)에 따릅니다.' },
    { max: 1, key: 'small', label: '소량위험물(지정수량의 1/5 이상 ~ 1배 미만)', tone: 'warn',
      desc: '제조소등 설치허가 대상은 아니지만 대부분 시·도 조례에서 지정수량의 1/5 이상을 「소량 위험물」로 정해 표지·게시판·환기 등의 기준을 두고 있습니다. 조례 원문을 확인하세요.' },
    { max: Infinity, key: 'permit', label: '제조소등 설치허가 대상(지정수량 이상)', tone: 'danger',
      desc: '지정수량 이상 저장·취급 시 위험물안전관리법 제6조에 따른 제조소등 설치허가 대상입니다. 시설 유형별 기준(예방규정·안전관리자·정기점검 등)을 함께 확인하세요.' }
  ];

  var LEGAL_REFS = [
    { id: 'decree1', title: '위험물 및 지정수량 — 시행령 별표 1', basis: '위험물안전관리법 시행령 제2조·제3조 [별표 1]',
      summary: '제1류(산화성 고체)·제2류(가연성 고체)·제3류(자연발화성·금수성)·제4류(인화성 액체)·제5류(자기반응성 물질)·제6류(산화성 액체)의 품명별 지정수량. 제5류는 2024.4.30. 개정(2024.7.31. 시행)으로 유기과산화물·질산에스테르류 10kg, 니트로·니트로소·아조·디아조화합물·히드라진 유도체 200kg, 히드록실아민·염류 100kg이 되었습니다.',
      url: 'https://www.law.go.kr/법령/위험물안전관리법시행령' },
    { id: 'permit', title: '제조소등 설치허가 (지정수량 이상)', basis: '위험물안전관리법 제6조',
      summary: '지정수량 이상의 위험물을 저장·취급하는 제조소등을 설치하려면 시·도지사의 허가를 받아야 합니다(제조소등의 정의: 법 제2조).',
      url: 'https://www.law.go.kr/법령/위험물안전관리법' },
    { id: 'small', title: '지정수량 미만 위험물 · 소량위험물 (시·도 조례)', basis: '위험물안전관리법 제4조, 각 시·도 위험물안전관리 조례',
      summary: '지정수량 미만 위험물의 저장·취급 기술상 기준은 시·도 조례로 정합니다. 다수 조례가 지정수량의 1/5 이상 ~ 지정수량 미만을 「소량 위험물」로 정해 표지·게시판·환기·소화기 등의 기준을 둡니다. 구체 기준은 해당 시·도 조례 원문을 확인하세요.',
      url: 'https://www.law.go.kr/법령/위험물안전관리법' },
    { id: 'mix19', title: '유별을 달리하는 위험물의 혼재기준 (운반) — 시행규칙 별표 19 부표 2', basis: '위험물안전관리법 시행규칙 제50조 [별표 19] 부표 2',
      summary: '제1~6류 간 혼재 가능(○)/불가(×) 표. ○: 제1류-제6류, 제2류-제4류·제5류, 제3류-제4류, 제4류-제5류. 나머지 유별 조합은 ×. 비고 3에 따라 지정수량의 1/10 이하 위험물에는 적용하지 않습니다.',
      url: 'https://www.law.go.kr/법령/위험물안전관리법시행규칙' },
    { id: 'mix18', title: '제조소등에서의 위험물 저장·취급 기준 — 시행규칙 별표 18 Ⅲ.2·3', basis: '위험물안전관리법 시행규칙 제49조 [별표 18] Ⅲ. 저장의 기준 2호·3호',
      summary: '유별을 달리하는 위험물은 동일한 저장소(격벽으로 구획된 실은 동일한 실)에 저장하지 않아야 합니다. 다만 옥내저장소·옥외저장소에서 가~바 각목의 위험물을 유별로 정리 저장하고 서로 1m 이상 간격을 두면 허용됩니다(제1류-제5류(알칼리금속 과산화물 제외), 제1류-제6류, 제1류-황린, 인화성고체-제4류, 알킬알루미늄등-제4류(함유품), 유기과산화물-유기과산화물). 황린 등 물속 저장 물품과 금수성물질은 같은 저장소 저장 금지(제3호).',
      url: 'https://www.law.go.kr/법령/위험물안전관리법시행규칙' },
    { id: 'prevention', title: '예방규정·정기점검·정기검사 대상 — 시행령 제15조~제17조', basis: '위험물안전관리법 시행령 제15조·제16조·제17조',
      summary: '예방규정: 제조소(지정수량 10배 이상 취급), 옥외저장소(100배 저장), 옥내저장소(150배 저장), 옥외탱크저장소(200배 저장), 암반탱크저장소, 이송취급소, 일반취급소(10배 이상 취급, 일부 제외). 예방규정 이행 실태 평가 대상은 최대수량 합계 지정수량 3,000배 이상(제15조②). 정기점검: 제15조① 대상 제조소등 + 지하탱크저장소·이동탱크저장소 + 지하 매설탱크가 있는 제조소·주유취급소·일반취급소(제16조). 정기검사: 액체위험물을 저장·취급하는 50만리터 이상 옥외탱크저장소(제17조).',
      url: 'https://www.law.go.kr/법령/위험물안전관리법시행령' },
    { id: 'manager', title: '위험물안전관리자 선임 — 법 제15조·시행령 별표 6', basis: '위험물안전관리법 제15조, 시행령 제11조~제13조 [별표 6]',
      summary: '제조소등의 관계인은 제조소등마다 위험물취급자격자(별표 5)를 안전관리자로 선임해야 합니다(이동탱크저장소 등 일부 제외). 선임할 안전관리자의 자격은 제조소등의 종류·규모별로 시행령 별표 6에 따릅니다.',
      url: 'https://www.law.go.kr/법령/위험물안전관리법시행령' },
    { id: 'firebrigade', title: '자체소방대 — 시행령 제18조', basis: '위험물안전관리법 제19조, 시행령 제18조',
      summary: '제4류 위험물을 취급하는 제조소·일반취급소(제4류 최대수량 합계 지정수량 3,000배 이상)와 제4류 위험물을 저장하는 옥외탱크저장소(제4류 최대수량 지정수량 50만배 이상)는 자체소방대를 설치해야 합니다.',
      url: 'https://www.law.go.kr/법령/위험물안전관리법시행령' }
  ];

  return {
    META: META, CLASSES: CLASSES, ITEMS: ITEMS, FACILITIES: FACILITIES, NON_HAZARD: NON_HAZARD,
    MIX19: MIX19, STORAGE_EXCEPTIONS: STORAGE_EXCEPTIONS, BANDS: BANDS, LEGAL_REFS: LEGAL_REFS
  };
});
