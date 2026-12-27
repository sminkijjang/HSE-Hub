/* Issue #34 R8 — JSA 참고 시나리오 카탈로그 정적 데이터 (자동 생성: catalog-generator/build-catalog-data.mjs)
 * 20개 가상 시나리오 · 7개 업종 · 17개 작업유형 · 12개 설비·방호(보조) 태그 · 간단/상세 · 모두 로컬 정적 데이터(AI·네트워크 호출 없음).
 * 원문: Issue #34 #8016084977(PART A)·#8016079580(PART B)·#8016071352(PART C) + R2 교정 #8017686294(51행)·SG 보완 #8019102061 + R6 예시 3종 R8 정비본.
 * 버전 1.0 · 개정 R8 · 기준일 2026-12-24 — 가상 참고용 / 현장 승인 아님(HOLD).
 */
(function (g) { g.JSACatalogData = {
 "meta": {
  "corpusId": "JSA-REF-CATALOG",
  "version": "1.0",
  "revision": "R8",
  "date": "2026-12-24",
  "notice": "가상 참고용 — 현장 승인 아님(HOLD)",
  "noticeFull": "가상 참고용 자료입니다. 현장 승인·법적 적합성·안전 인증이 아니며, 현장 조건 미확인 시 작업을 보류(HOLD)하고 책임자 승인을 받으세요. 자동 병합·위험 승인 없음.",
  "sourceNote": "출처: HSE-Hub-AI-Collaboration Issue #34 댓글 #8016084977(PART A)·#8016079580(PART B)·#8016071352(PART C) 검증 데이터 + R2 교정 #8017686294(51행)·SG 보완 #8019102061 + R6 참고 예시 3종 R8 정비본",
  "issue": 34,
  "sourceComments": [
   8016084977,
   8016079580,
   8016071352
  ],
  "generatedBy": "catalog-generator/build-catalog-data.mjs (offline, deterministic)",
  "r2Applied": 51,
  "sgSupplements": 4
 },
 "industries": [
  "제조",
  "건설",
  "화학",
  "토목",
  "조선",
  "반도체",
  "화학섬유"
 ],
 "workTags": [
  "고소작업",
  "정비·LOTO",
  "전기(무전압)",
  "크레인",
  "화학물질 취급",
  "굴착",
  "컨베이어 청소",
  "설비점검",
  "금형교체",
  "비계",
  "설비개방",
  "활선전기",
  "도장·코팅",
  "지게차",
  "밀폐공간",
  "화기작업",
  "매설관 교체"
 ],
 "ancillaryTags": [
  "환기",
  "가스측정",
  "에너지격리",
  "추락방호",
  "화재감시",
  "구조계획",
  "보호구",
  "교통통제",
  "감시인",
  "방열·차폐",
  "인양·줄걸이",
  "접지·검전"
 ],
 "scenarios": [
  {
   "id": "height",
   "title": "고소작업",
   "industry": "공통",
   "workType": "고소작업",
   "summary": "가상 작업발판에서의 점검. 작업 높이·발판 구조·추락방지 조건 미확인 시 HOLD.",
   "sourceName": "KOSHA 추락 예방 자료",
   "sourceUrl": "https://oshri.kosha.or.kr/kosha/data/construction.do?articleNo=453778&attachNo=260018&mode=download",
   "simple": {
    "phases": [
     {
      "name": "작업 전 준비",
      "rawName": "작업 전 준비",
      "items": [
       {
        "hazard": "작업발판 불안정·미검사",
        "measure": "발판 구조·지지·허용 적재하중과 기상 조건을 적격자가 점검",
        "condition": "안정성 미확인 시 사용 보류"
       },
       {
        "hazard": "난간·추락방지 시설 누락",
        "measure": "난간·개구부 방호 확인; 안전대 필요 시 적합 부착설비·장비 사전점검",
        "condition": "방호 미확보 시 접근 금지"
       }
      ]
     },
     {
      "name": "작업 중 점검",
      "rawName": "작업 중 점검",
      "items": [
       {
        "hazard": "몸을 과도하게 내밀어 추락",
        "measure": "안전한 작업 위치와 접근 방법 선정",
        "condition": "범위·방호조건 변경 또는 악천후 시 작업중지·재평가 전 HOLD"
       },
       {
        "hazard": "도구·자재 낙하",
        "measure": "낙하 방지 및 하부 출입 제한",
        "condition": "하부 작업과 충돌 시 작업 정지"
       }
      ]
     },
     {
      "name": "작업 종료",
      "rawName": "작업 종료",
      "items": [
       {
        "hazard": "설치물·개구부 방호 복구 누락",
        "measure": "작업 종료 시 방호 상태 재확인",
        "condition": "현장 책임자 인계 후 구역 개방"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "작업 전 준비",
      "items": [
       {
        "hazard": "작업발판 불안정·미검사",
        "measure": "발판 구조·지지·허용 적재하중과 기상 조건을 적격자가 점검",
        "condition": "안정성 미확인 시 사용 보류"
       },
       {
        "hazard": "난간·추락방지 시설 누락",
        "measure": "난간·개구부 방호 확인; 안전대 필요 시 적합 부착설비·장비 사전점검",
        "condition": "방호 미확보 시 접근 금지"
       }
      ]
     },
     {
      "name": "작업 중 점검",
      "items": [
       {
        "hazard": "몸을 과도하게 내밀어 추락",
        "measure": "안전한 작업 위치와 접근 방법 선정",
        "condition": "범위·방호조건 변경 또는 악천후 시 작업중지·재평가 전 HOLD"
       },
       {
        "hazard": "도구·자재 낙하",
        "measure": "낙하 방지 및 하부 출입 제한",
        "condition": "하부 작업과 충돌 시 작업 정지"
       }
      ]
     },
     {
      "name": "작업 종료",
      "items": [
       {
        "hazard": "설치물·개구부 방호 복구 누락",
        "measure": "작업 종료 시 방호 상태 재확인",
        "condition": "현장 책임자 인계 후 구역 개방"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "노후·취약 지붕 또는 지지 구조의 강도 미확인",
        "measure": "유자격 담당자가 구조 확인자료와 현장 상태를 대조하고 작업발판 지지능력을 검증",
        "condition": "취약부·하중 조건이 불명확하면 접근통제 및 작업 HOLD"
       },
       {
        "hazard": "인접 전로·이동 장비·설비와 고소작업 동선 간섭",
        "measure": "관련 담당자가 접근구역과 동시작업 위험을 조정하고 필요한 안전통제의 적합성을 검증",
        "condition": "간섭 통제 실패·설비 상태 변경 시 즉시 안전한 위치로 대피하고 재평가"
       },
       {
        "hazard": "추락 사고 또는 충격을 받은 보호장비의 재사용·후속 피해",
        "measure": "사고 시 안전한 구조·의료 대응 계획에 따라 전문 구조 요청 및 작업중지",
        "condition": "충격·손상 의심 장비는 격리하고 적격자 평가·기록 전 재사용 금지"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "고소작업"
   ],
   "ancillaryTags": [
    "추락방호",
    "보호구"
   ],
   "exactCombos": [
    [
     "고소작업"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "고소작업",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016084977",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "loto",
   "title": "정비·LOTO",
   "industry": "공통",
   "workType": "정비·LOTO",
   "summary": "가상 설비 정비. 모든 에너지원 및 재기동 조건 확인 전 작업 보류.",
   "sourceName": "KOSHA 정비작업 재해 예방 자료",
   "sourceUrl": "https://oshri.kosha.or.kr/kosha/business/patrol_b.do?articleNo=420916&attachNo=237837&mode=download",
   "simple": {
    "phases": [
     {
      "name": "정비 전 준비",
      "rawName": "정비 전 준비",
      "items": [
       {
        "hazard": "예기치 않은 기동",
        "measure": "설비별 에너지원과 격리 지점 확인",
        "condition": "현장 승인된 잠금·표지 절차 적용"
       },
       {
        "hazard": "잔류·저장 에너지 방출",
        "measure": "모든 관련 에너지원의 격리 및 잔류에너지 안전 해소 상태를 승인 절차로 검증",
        "condition": "안전 상태 미확인 시 정비 HOLD"
       }
      ]
     },
     {
      "name": "정비 작업",
      "rawName": "정비 작업",
      "items": [
       {
        "hazard": "타인에 의한 격리 해제",
        "measure": "개인 잠금과 인수인계 절차 확인",
        "condition": "격리 변경 시 중지 및 재승인"
       },
       {
        "hazard": "가드 제거 후 위험부 접촉",
        "measure": "위험에너지 재축적 가능성 및 격리 유지 검증, 작업별 적합한 도구 확인",
        "condition": "가동 또는 에너지 재유입 징후 시 철수"
       }
      ]
     },
     {
      "name": "정비 종료",
      "rawName": "정비 종료",
      "items": [
       {
        "hazard": "복구·재기동 과정 인원 잔류",
        "measure": "공구·인원 철수 및 가드 복원 확인",
        "condition": "개인 보호 상태·잠금 해제 권한·인계 검증 및 적격 책임자 승인 전 재기동 금지"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "정비 전 준비",
      "items": [
       {
        "hazard": "예기치 않은 기동",
        "measure": "설비별 에너지원과 격리 지점 확인",
        "condition": "현장 승인된 잠금·표지 절차 적용"
       },
       {
        "hazard": "잔류·저장 에너지 방출",
        "measure": "모든 관련 에너지원의 격리 및 잔류에너지 안전 해소 상태를 승인 절차로 검증",
        "condition": "안전 상태 미확인 시 정비 HOLD"
       }
      ]
     },
     {
      "name": "정비 작업",
      "items": [
       {
        "hazard": "타인에 의한 격리 해제",
        "measure": "개인 잠금과 인수인계 절차 확인",
        "condition": "격리 변경 시 중지 및 재승인"
       },
       {
        "hazard": "가드 제거 후 위험부 접촉",
        "measure": "위험에너지 재축적 가능성 및 격리 유지 검증, 작업별 적합한 도구 확인",
        "condition": "가동 또는 에너지 재유입 징후 시 철수"
       }
      ]
     },
     {
      "name": "정비 종료",
      "items": [
       {
        "hazard": "복구·재기동 과정 인원 잔류",
        "measure": "공구·인원 철수 및 가드 복원 확인",
        "condition": "개인 보호 상태·잠금 해제 권한·인계 검증 및 적격 책임자 승인 전 재기동 금지"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "다수 작업자·협력업체·교대 간 잠금 책임 및 작업범위 공백",
        "measure": "담당자가 참여 작업자 명단·장치 책임·교대 인계계획을 검증",
        "condition": "개인별 또는 승인된 그룹 보호와 의사소통 체계의 검증 전 정비 착수 HOLD"
       },
       {
        "hazard": "시험운전·조정 요청으로 인해 일시 격리가 해제되어 작업자 노출",
        "measure": "시험 필요성을 별도 평가하고 승인된 안전계획·작업자 보호 상태를 담당자가 검증",
        "condition": "임의 격리해제 금지, 조건변화 시 작업중지 및 통제 재검증 전 재개 금지"
       },
       {
        "hazard": "잠금 담당자 부재 또는 잠금장치 분실로 인한 임의 철거·재가동",
        "measure": "잠금장치·담당자·작업완료 상태의 교차 확인 및 인계 증빙 검토",
        "condition": "분실·부재 등 예외는 승인된 공식 절차와 권한자 확인 전 잠금 유지; 무단 철거 금지"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "정비·LOTO"
   ],
   "ancillaryTags": [
    "에너지격리",
    "보호구"
   ],
   "exactCombos": [
    [
     "정비·LOTO"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "정비-LOTO",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016084977",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "electrical",
   "title": "전기 무전압 점검",
   "industry": "공통",
   "workType": "전기(무전압)",
   "summary": "가상 무전압 확인 작업. 활선 작업 아님; 적격자 및 격리 조건 미확인 시 HOLD.",
   "sourceName": "KOSHA B-E-10-2026 전기 안전 자료",
   "sourceUrl": "https://portal.kosha.or.kr/openapi/v1/file/down/CTC2026012913263450093332/2",
   "simple": {
    "phases": [
     {
      "name": "점검 준비",
      "rawName": "점검 준비",
      "items": [
       {
        "hazard": "대상 회로 오인",
        "measure": "도면·표지·설비 식별 정보를 적격자가 대조",
        "condition": "대상 불명확 시 작업 보류"
       },
       {
        "hazard": "충전부 접촉 위험",
        "measure": "유자격자가 모든 관련 전원 차단·잠금·표지 및 격리 조건을 검증",
        "condition": "충전부 노출 방호 및 적합 보호구 확인"
       }
      ]
     },
     {
      "name": "무전압 점검",
      "rawName": "무전압 점검",
      "items": [
       {
        "hazard": "잔류·유도·역전압",
        "measure": "유자격자가 잔류전하·무전압 및 유도·역송전 시 필요한 단락접지 증빙 검증",
        "condition": "무전압·필요 방호 미확인 시 충전부로 취급, 정전 점검 범위 외 접근·작업 금지"
       },
       {
        "hazard": "타인의 전원 투입",
        "measure": "잠금·표지와 접근 제한 상태 확인",
        "condition": "격리 이탈 또는 상태 변화 시 철수"
       }
      ]
     },
     {
      "name": "점검 종료",
      "rawName": "점검 종료",
      "items": [
       {
        "hazard": "복전 시 절연·외함 상태 이상",
        "measure": "절연·외함·임시 접지·작업기구·인원 철수 및 설치자 잠금·표지 철거 확인",
        "condition": "복구 검토·승인 전 임의 복전 금지"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "점검 준비",
      "items": [
       {
        "hazard": "대상 회로 오인",
        "measure": "도면·표지·설비 식별 정보를 적격자가 대조",
        "condition": "대상 불명확 시 작업 보류"
       },
       {
        "hazard": "충전부 접촉 위험",
        "measure": "유자격자가 모든 관련 전원 차단·잠금·표지 및 격리 조건을 검증",
        "condition": "충전부 노출 방호 및 적합 보호구 확인"
       }
      ]
     },
     {
      "name": "무전압 점검",
      "items": [
       {
        "hazard": "잔류·유도·역전압",
        "measure": "유자격자가 잔류전하·무전압 및 유도·역송전 시 필요한 단락접지 증빙 검증",
        "condition": "무전압·필요 방호 미확인 시 충전부로 취급, 정전 점검 범위 외 접근·작업 금지"
       },
       {
        "hazard": "타인의 전원 투입",
        "measure": "잠금·표지와 접근 제한 상태 확인",
        "condition": "격리 이탈 또는 상태 변화 시 철수"
       }
      ]
     },
     {
      "name": "점검 종료",
      "items": [
       {
        "hazard": "복전 시 절연·외함 상태 이상",
        "measure": "절연·외함·임시 접지·작업기구·인원 철수 및 설치자 잠금·표지 철거 확인",
        "condition": "복구 검토·승인 전 임의 복전 금지"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "인접 충전부·복수 전원에서 예상치 못한 전압 유입",
        "measure": "적격 전기작업자가 도면과 실제 전원·회로 경계 대조",
        "condition": "차단 대상 및 인접 충전부 보호조건 미확인 시 HOLD"
       },
       {
        "hazard": "검전기 불량·부적합으로 무전압 오판",
        "measure": "적격자가 해당 설비에 적합한 검전기와 기능 확인 절차 적용",
        "condition": "검전 결과나 기기의 정상 작동에 의문이 있으면 접근 중지"
       },
       {
        "hazard": "복전 전 임시 접지·공구·인원 잔류",
        "measure": "작업 종료 후 적격자가 현장별 복전 체크리스트 확인",
        "condition": "관련 작업자 인계·이탈 및 원상복구 미확인 시 복전 보류"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "전기(무전압)"
   ],
   "ancillaryTags": [
    "접지·검전",
    "에너지격리",
    "보호구"
   ],
   "exactCombos": [
    [
     "전기(무전압)"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "전기-무전압-점검",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016084977",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "crane",
   "title": "크레인 중량물 인양",
   "industry": "공통",
   "workType": "크레인",
   "summary": "가상 중량물 이동. 장비·하중·작업구역 및 지반 조건 검토 전 HOLD.",
   "sourceName": "KOSHA B-M-34-2026 인양 작업 자료",
   "sourceUrl": "https://portal.kosha.or.kr/openapi/v1/file/down/CTC2026012913080347832828/2",
   "simple": {
    "phases": [
     {
      "name": "인양 준비",
      "rawName": "인양 준비",
      "items": [
       {
        "hazard": "허용 하중 초과·장비 전도",
        "measure": "작업계획·지휘자 확인; 실제 총하중·장비 구성과 허용하중 검증",
        "condition": "하중·지반·지지·기상 조건 미확인 시 인양 HOLD"
       },
       {
        "hazard": "줄걸이 파손·이탈",
        "measure": "인양구의 상태와 적합성 확인",
        "condition": "손상·규격 미확인 장비 사용 금지"
       }
      ]
     },
     {
      "name": "중량물 이동",
      "rawName": "중량물 이동",
      "items": [
       {
        "hazard": "인양물 아래 근로자 깔림",
        "measure": "인양·이동 반경 출입통제 및 작업자 머리 위 하물 통과 금지",
        "condition": "통제구역 침입 시 작업 정지"
       },
       {
        "hazard": "인양물 흔들림·충돌",
        "measure": "운전자·신호자 역할과 신호체계 합의",
        "condition": "시야 또는 신호 확보 불가 시 작동 보류"
       }
      ]
     },
     {
      "name": "인양 종료",
      "rawName": "인양 종료",
      "items": [
       {
        "hazard": "결속 해제 중 손 끼임",
        "measure": "착지·받침·하물 안정 상태 및 접근 조건 확인",
        "condition": "하물 안정 확인 전 결속 해제 금지; 압착 위치 접근 방지"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "인양 준비",
      "items": [
       {
        "hazard": "허용 하중 초과·장비 전도",
        "measure": "작업계획·지휘자 확인; 실제 총하중·장비 구성과 허용하중 검증",
        "condition": "하중·지반·지지·기상 조건 미확인 시 인양 HOLD"
       },
       {
        "hazard": "줄걸이 파손·이탈",
        "measure": "인양구의 상태와 적합성 확인",
        "condition": "손상·규격 미확인 장비 사용 금지"
       }
      ]
     },
     {
      "name": "중량물 이동",
      "items": [
       {
        "hazard": "인양물 아래 근로자 깔림",
        "measure": "인양·이동 반경 출입통제 및 작업자 머리 위 하물 통과 금지",
        "condition": "통제구역 침입 시 작업 정지"
       },
       {
        "hazard": "인양물 흔들림·충돌",
        "measure": "운전자·신호자 역할과 신호체계 합의",
        "condition": "시야 또는 신호 확보 불가 시 작동 보류"
       }
      ]
     },
     {
      "name": "인양 종료",
      "items": [
       {
        "hazard": "결속 해제 중 손 끼임",
        "measure": "착지·받침·하물 안정 상태 및 접근 조건 확인",
        "condition": "하물 안정 확인 전 결속 해제 금지; 압착 위치 접근 방지"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "인양물 무게중심·인양점 불명확으로 불균형",
        "measure": "설계자료·인양물 표시 또는 적격자 검토로 확인",
        "condition": "중량·중심·인양점 적합성 미확인 시 인양 보류"
       },
       {
        "hazard": "상부 장애물·전선과 인양물 또는 장비 접촉",
        "measure": "인양 전 전체 이동 경로 및 상부 접근 제한 조건 확인",
        "condition": "안전 이격·격리 조건을 확보하지 못하면 작업 정지"
       },
       {
        "hazard": "착지 후 지지대 불안정으로 중량물 전도",
        "measure": "착지면·받침의 적합성 및 물체 안정 여부 확인",
        "condition": "안정 확인 전 결속 해제 및 작업자 접근 금지"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "크레인"
   ],
   "ancillaryTags": [
    "인양·줄걸이",
    "감시인",
    "보호구"
   ],
   "exactCombos": [
    [
     "크레인"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "크레인-중량물-인양",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016084977",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "chemical",
   "title": "화학물질 이송·취급",
   "industry": "공통",
   "workType": "화학물질 취급",
   "summary": "가상 용기 간 이송 작업. 물질 정보·설비 적합성·비상절차 미확인 시 HOLD.",
   "sourceName": "KOSHA 화학물질 안전보건 자료",
   "sourceUrl": "https://www.kosha.or.kr/ebook/fcatalog/access/ecatalogt.jsp?Dir=562&callmode=normal&catimage=&eclang=ko&start=26&um=s",
   "simple": {
    "phases": [
     {
      "name": "이송 준비",
      "rawName": "이송 준비",
      "items": [
       {
        "hazard": "유해성·취급 조건 미확인",
        "measure": "실제 물질·SDS·수용 용기 적합성 및 혼입·반응금지 조건 확인; 미확인 시 HOLD",
        "condition": "적합 보호구·비상설비 미확인 시 작업 보류"
       },
       {
        "hazard": "가연성 물질의 점화",
        "measure": "적합 설비와 점화원·정전기 통제(필요 시 본딩·접지) 및 환기·감지 적합성 확인",
        "condition": "착화 위험 통제조건 미확인 시 HOLD"
       }
      ]
     },
     {
      "name": "이송 작업",
      "rawName": "이송 작업",
      "items": [
       {
        "hazard": "용기 넘침·액체 비산",
        "measure": "이송 감시와 현장 승인된 용량·절차 확인",
        "condition": "이상 발생 시 작업 중지 및 비상절차 적용"
       },
       {
        "hazard": "증기·유해물질 흡입",
        "measure": "환기와 노출 저감 대책 상태 확인",
        "condition": "노출 의심·증상 시 작업 중단 및 안전지대로 이동"
       }
      ]
     },
     {
      "name": "이송 종료",
      "rawName": "이송 종료",
      "items": [
       {
        "hazard": "용기 마개·표지 누락",
        "measure": "물질별 승인된 용기 마감·필요 통기/압력 안전장치 및 물질 표시 확인; 임의 밀폐 금지",
        "condition": "미확인 용기 격리 후 담당자에게 인계"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "이송 준비",
      "items": [
       {
        "hazard": "유해성·취급 조건 미확인",
        "measure": "실제 물질·SDS·수용 용기 적합성 및 혼입·반응금지 조건 확인; 미확인 시 HOLD",
        "condition": "적합 보호구·비상설비 미확인 시 작업 보류"
       },
       {
        "hazard": "가연성 물질의 점화",
        "measure": "적합 설비와 점화원·정전기 통제(필요 시 본딩·접지) 및 환기·감지 적합성 확인",
        "condition": "착화 위험 통제조건 미확인 시 HOLD"
       }
      ]
     },
     {
      "name": "이송 작업",
      "items": [
       {
        "hazard": "용기 넘침·액체 비산",
        "measure": "이송 감시와 현장 승인된 용량·절차 확인",
        "condition": "이상 발생 시 작업 중지 및 비상절차 적용"
       },
       {
        "hazard": "증기·유해물질 흡입",
        "measure": "환기와 노출 저감 대책 상태 확인",
        "condition": "노출 의심·증상 시 작업 중단 및 안전지대로 이동"
       }
      ]
     },
     {
      "name": "이송 종료",
      "items": [
       {
        "hazard": "용기 마개·표지 누락",
        "measure": "물질별 승인된 용기 마감·필요 통기/압력 안전장치 및 물질 표시 확인; 임의 밀폐 금지",
        "condition": "미확인 용기 격리 후 담당자에게 인계"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "서로 다른 물질 혼입으로 유해 반응 발생",
        "measure": "물질 식별표지·SDS 및 연결 대상의 적합성 확인",
        "condition": "물질명·혼합금지 조건이 불명확하면 이송 보류"
       },
       {
        "hazard": "호스 훼손 또는 잘못된 연결로 비산·누출",
        "measure": "이송 전 연결부·호스의 상태와 물질 적합성 확인",
        "condition": "누출 징후 발생 시 접근 금지 및 현장 비상절차 적용"
       },
       {
        "hazard": "잔류물·오염된 보호구에 의한 이차 노출",
        "measure": "작업 종료 시 잔류물·오염구역을 확인하고 지정 절차 적용",
        "condition": "제독·폐기물 처리 방식 미확인 시 임의 세척·폐기 금지"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "화학물질 취급"
   ],
   "ancillaryTags": [
    "환기",
    "가스측정",
    "보호구"
   ],
   "exactCombos": [
    [
     "화학물질 취급"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "화학물질-이송-취급",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016084977",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "excavation",
   "title": "굴착",
   "industry": "공통",
   "workType": "굴착",
   "summary": "가상 굴착 작업. 지반·매설물·붕괴방지 계획 미확인 시 HOLD.",
   "sourceName": "KOSHA C-C-49-2026 굴착 안전 자료",
   "sourceUrl": "https://portal.kosha.or.kr/openapi/v1/file/down/CTC2026012916110491082899/3",
   "simple": {
    "phases": [
     {
      "name": "굴착 준비",
      "rawName": "굴착 준비",
      "items": [
       {
        "hazard": "지하 매설설비 파손",
        "measure": "승인된 매설물 확인과 작업범위 협의",
        "condition": "매설물 위험 미확인 구역 작업 금지"
       },
       {
        "hazard": "굴착면 붕괴",
        "measure": "적격자가 지반·주변 하중·지보와 해당 작업계획·지휘 체계 확인",
        "condition": "균열·용수·동결/해빙·침하 등 안정성 의문 시 중지·대피·재평가"
       }
      ]
     },
     {
      "name": "굴착 진행",
      "rawName": "굴착 진행",
      "items": [
       {
        "hazard": "굴착장비와 보행자 충돌",
        "measure": "장비 회전 반경 및 접근 제한 구역 설정",
        "condition": "운전·신호 체계 확인 후 작업"
       },
       {
        "hazard": "굴착 구역 추락·고립",
        "measure": "적합 붕괴·추락 방호 실제 설치와 안전한 출입경로 확인",
        "condition": "방호 설치·지반 안정성·출입 조건 미확인 시 진입 HOLD"
       }
      ]
     },
     {
      "name": "굴착 종료",
      "rawName": "굴착 종료",
      "items": [
       {
        "hazard": "주변 지반 침하·복구 불량",
        "measure": "굴착부 복구와 인접 시설 상태 점검",
        "condition": "불안정 또는 이상 발견 시 구역 인계 보류"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "굴착 준비",
      "items": [
       {
        "hazard": "지하 매설설비 파손",
        "measure": "승인된 매설물 확인과 작업범위 협의",
        "condition": "매설물 위험 미확인 구역 작업 금지"
       },
       {
        "hazard": "굴착면 붕괴",
        "measure": "적격자가 지반·주변 하중·지보와 해당 작업계획·지휘 체계 확인",
        "condition": "균열·용수·동결/해빙·침하 등 안정성 의문 시 중지·대피·재평가"
       }
      ]
     },
     {
      "name": "굴착 진행",
      "items": [
       {
        "hazard": "굴착장비와 보행자 충돌",
        "measure": "장비 회전 반경 및 접근 제한 구역 설정",
        "condition": "운전·신호 체계 확인 후 작업"
       },
       {
        "hazard": "굴착 구역 추락·고립",
        "measure": "적합 붕괴·추락 방호 실제 설치와 안전한 출입경로 확인",
        "condition": "방호 설치·지반 안정성·출입 조건 미확인 시 진입 HOLD"
       }
      ]
     },
     {
      "name": "굴착 종료",
      "items": [
       {
        "hazard": "주변 지반 침하·복구 불량",
        "measure": "굴착부 복구와 인접 시설 상태 점검",
        "condition": "불안정 또는 이상 발견 시 구역 인계 보류"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "기존 지하 매설물 자료와 실제 위치 불일치",
        "measure": "관계 기관·설비 관리자 자료와 현장 탐사 결과 대조",
        "condition": "위치 및 굴착 제한조건 미확인 시 굴착 보류"
       },
       {
        "hazard": "강우·용출수로 굴착면 안정성 악화",
        "measure": "적격자가 변화된 지반·배수 및 지보 상태 재점검",
        "condition": "붕괴 징후 또는 안정성 의문 발생 시 철수 및 접근 제한"
       },
       {
        "hazard": "굴착 종료 후 열린 구간 무단 접근",
        "measure": "남은 개구부의 방호·표지 및 안전한 우회 동선 확인",
        "condition": "임시 방호와 인계책임 미확인 시 작업구역 개방 금지"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "굴착"
   ],
   "ancillaryTags": [
    "교통통제",
    "추락방호",
    "보호구"
   ],
   "exactCombos": [
    [
     "굴착"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "굴착",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016084977",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "conveyor",
   "title": "컨베이어 청소",
   "industry": "공통",
   "workType": "컨베이어 청소",
   "summary": "가상 정지 컨베이어 청소. 가동 중 위험부 청소나 접근 아님; 안전격리 미확인 시 HOLD.",
   "sourceName": "KOSHA 컨베이어 재해 예방 자료",
   "sourceUrl": "https://oshri.kosha.or.kr/kosha/data/machine.do?articleNo=450684&attachNo=256203&mode=download",
   "simple": {
    "phases": [
     {
      "name": "청소 준비",
      "rawName": "청소 준비",
      "items": [
       {
        "hazard": "벨트·롤러 사이 끼임",
        "measure": "정지 후 연동기동·장력·중력/역주행 포함 승인 격리 적용",
        "condition": "비상정지 단독은 격리 아님; 위험에너지 안전 상태 검증 전 접근 금지"
       },
       {
        "hazard": "근처 작업자와 동시작업 충돌",
        "measure": "청소 구역·담당자·작업범위 공유",
        "condition": "동시작업 충돌 시 일정 조정 후 착수"
       }
      ]
     },
     {
      "name": "청소 진행",
      "rawName": "청소 진행",
      "items": [
       {
        "hazard": "청소 중 미끄러짐·넘어짐",
        "measure": "통로의 오염·걸림물 제거 및 접근경로 확인",
        "condition": "안전한 발판과 작업 자세 확보"
       },
       {
        "hazard": "세정제 등 접촉·흡입",
        "measure": "사용 물질 SDS와 환기·보호구 확인",
        "condition": "적합성 미확인 세정제 사용 금지"
       }
      ]
     },
     {
      "name": "청소 종료",
      "rawName": "청소 종료",
      "items": [
       {
        "hazard": "이물·공구 잔류, 방호 미복구 또는 인원 잔류 상태 재기동",
        "measure": "이물·공구·인원 철수 및 가드/인터록·비상정지 정상 여부 검증",
        "condition": "적격 책임자의 재기동 조건 확인·승인 전 기동 금지"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "청소 준비",
      "items": [
       {
        "hazard": "벨트·롤러 사이 끼임",
        "measure": "정지 후 연동기동·장력·중력/역주행 포함 승인 격리 적용",
        "condition": "비상정지 단독은 격리 아님; 위험에너지 안전 상태 검증 전 접근 금지"
       },
       {
        "hazard": "근처 작업자와 동시작업 충돌",
        "measure": "청소 구역·담당자·작업범위 공유",
        "condition": "동시작업 충돌 시 일정 조정 후 착수"
       }
      ]
     },
     {
      "name": "청소 진행",
      "items": [
       {
        "hazard": "청소 중 미끄러짐·넘어짐",
        "measure": "통로의 오염·걸림물 제거 및 접근경로 확인",
        "condition": "안전한 발판과 작업 자세 확보"
       },
       {
        "hazard": "세정제 등 접촉·흡입",
        "measure": "사용 물질 SDS와 환기·보호구 확인",
        "condition": "적합성 미확인 세정제 사용 금지"
       }
      ]
     },
     {
      "name": "청소 종료",
      "items": [
       {
        "hazard": "이물·공구 잔류, 방호 미복구 또는 인원 잔류 상태 재기동",
        "measure": "이물·공구·인원 철수 및 가드/인터록·비상정지 정상 여부 검증",
        "condition": "적격 책임자의 재기동 조건 확인·승인 전 기동 금지"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "연동 설비의 원격 기동·저장 에너지 간과",
        "measure": "설비별 격리 계획에 연동 구동원 및 저장 에너지 포함",
        "condition": "모든 관련 에너지의 안전 상태 미확인 시 청소 HOLD"
       },
       {
        "hazard": "청소 도구·작업복 걸림 또는 날카로운 프레임 접촉",
        "measure": "정지·격리 후 승인된 도구로 위험부 접근 최소화",
        "condition": "날카로운 모서리·잔류물 등 추가 위험 발견 시 작업 중지 후 검토"
       },
       {
        "hazard": "가드 복구 누락 및 청소 인원 잔류 상태에서 기동",
        "measure": "가드·설비 상태와 인원·도구 철수 여부 확인",
        "condition": "적격 책임자가 재기동 조건을 확인하기 전 기동 금지"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "컨베이어 청소"
   ],
   "ancillaryTags": [
    "에너지격리",
    "환기",
    "보호구"
   ],
   "exactCombos": [
    [
     "컨베이어 청소"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "컨베이어-청소",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016084977",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "forklift",
   "title": "지게차 상하차",
   "industry": "공통",
   "workType": "지게차",
   "summary": "지게차로 팔레트 화물을 트럭에 상차·하차하는 작업을 가정한 가상 참고 예시입니다. 실제 현장 조건에 맞게 검토·수정 후 사용하세요.",
   "sourceName": "R6 가상 KOSHA 참고 예시 3종(R8 안전 문구·구조 정비본) — KOSHA 공개 안내자료를 참고한 가상 예시",
   "sourceUrl": "",
   "simple": {
    "phases": [
     {
      "name": "작업전",
      "items": [
       {
        "hazard": "제동·조향 불량으로 충돌 / 타이어 마모·포크 균열",
        "measure": "운행 전 제동·조향·경음기·유압 점검표 작성",
        "condition": "타이어 마모·포크 균열·체인 장력 육안 점검"
       },
       {
        "hazard": "보행자와 지게차 충돌 / 시야 가림으로 접촉",
        "measure": "보행자 통제선 설치·유도자 배치",
        "condition": "후진 경보음 확인·불필요한 인원 출입 금지"
       }
      ]
     },
     {
      "name": "작업시",
      "items": [
       {
        "hazard": "화물 낙하로 협착·충격 / 과적·편적재로 전도",
        "measure": "적재 기준 준수·포크 아래 출입 금지",
        "condition": "허용 하중 확인·무게 중심 유지"
       },
       {
        "hazard": "경사로 전도·전복 / 모서리 충돌·끼임",
        "measure": "제조사 허용 기준(적재·무적재·경사도)·현장 조건 적격자 검토(HOLD)",
        "condition": "유도자 신호에 따라 서행·측면 안전거리 확보"
       }
      ]
     },
     {
      "name": "작업종료 후",
      "items": [
       {
        "hazard": "시동 미차단으로 움직임 / 주차 위치 방해로 2차 충돌",
        "measure": "포크 내림·시동 차단·열쇠 분리",
        "condition": "지정 주차구역 주차·주차 브레이크 체결"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "작업전",
      "items": [
       {
        "hazard": "제동·조향 불량으로 충돌 / 타이어 마모·포크 균열",
        "measure": "운행 전 제동·조향·경음기·유압 점검표 작성",
        "condition": "타이어 마모·포크 균열·체인 장력 육안 점검"
       },
       {
        "hazard": "보행자와 지게차 충돌 / 시야 가림으로 접촉",
        "measure": "보행자 통제선 설치·유도자 배치",
        "condition": "후진 경보음 확인·불필요한 인원 출입 금지"
       }
      ]
     },
     {
      "name": "작업시",
      "items": [
       {
        "hazard": "화물 낙하로 협착·충격 / 과적·편적재로 전도",
        "measure": "적재 기준 준수·포크 아래 출입 금지",
        "condition": "허용 하중 확인·무게 중심 유지"
       },
       {
        "hazard": "경사로 전도·전복 / 모서리 충돌·끼임",
        "measure": "제조사 허용 기준(적재·무적재·경사도)·현장 조건 적격자 검토(HOLD)",
        "condition": "유도자 신호에 따라 서행·측면 안전거리 확보"
       }
      ]
     },
     {
      "name": "작업종료 후",
      "items": [
       {
        "hazard": "시동 미차단으로 움직임 / 주차 위치 방해로 2차 충돌",
        "measure": "포크 내림·시동 차단·열쇠 분리",
        "condition": "지정 주차구역 주차·주차 브레이크 체결"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "현장 바닥 파손·경사로 안정성 저하",
        "measure": "이동경로 바닥·경사 및 가장자리 상태 확인",
        "condition": "허용 운행조건 확인 불가 또는 손상 구간 발견 시 이동 보류"
       },
       {
        "hazard": "운반물 돌출·낙하로 인접 작업자 타격",
        "measure": "운반물 결속·돌출부 및 포크 지지 상태 확인",
        "condition": "운행 중 주변 작업자가 위험범위에 들어오면 정지 후 재확인"
       },
       {
        "hazard": "상차·하차 종료 후 차량 또는 화물 이동",
        "measure": "적재물 안정 및 운송차량 움직임 방지조치 확인",
        "condition": "인계 전 작업구역 인원·장비 이탈을 확인하고 미확인 시 보류"
       }
      ]
     }
    ]
   },
   "origin": "R6-reference-example-corrected",
   "primaryTags": [
    "지게차"
   ],
   "ancillaryTags": [
    "보호구",
    "감시인"
   ],
   "exactCombos": [
    [
     "지게차"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "지게차-상하차",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "R8-corrected-reference-example",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "confined",
   "title": "밀폐공간 작업(맨홀·탱크 내부)",
   "industry": "공통",
   "workType": "밀폐공간",
   "summary": "맨홀·탱크 내부 청소·점검 작업을 가정한 가상 참고 예시입니다. 실제 현장 조건에 맞게 검토·수정 후 사용하세요.",
   "sourceName": "R6 가상 KOSHA 참고 예시 3종(R8 안전 문구·구조 정비본) — KOSHA 공개 안내자료를 참고한 가상 예시",
   "sourceUrl": "",
   "simple": {
    "phases": [
     {
      "name": "작업전",
      "items": [
       {
        "hazard": "허가 없는 출입·감시자 부재 / 구조자·감시인 미배치",
        "measure": "밀폐공간 작업 허가서 발급·출입 금지 표지",
        "condition": "감시인·구조 담당자 배치·역할 확인"
       },
       {
        "hazard": "산소 결핍으로 질식 / 유해가스 중독",
        "measure": "적격자 승인 조건·작업 전/재개 전 산소 농도 측정",
        "condition": "유해인자별 작업 전/재개 전 측정·기준 초과 시 출입 금지"
       }
      ]
     },
     {
      "name": "작업시",
      "items": [
       {
        "hazard": "환기 불량으로 가스 체류 / 송풍 위치 부적절",
        "measure": "지속 환기 유지·재개 전 환기·농도 재평가",
        "condition": "적합 위치에서 깨끗한 공기 공급·유해인자별 모니터링"
       },
       {
        "hazard": "추락·낙하물 충격 / 사고 시 구조 지연",
        "measure": "안전대·생명줄 착용·낙하물 방지 및 관련 설비 위험에너지 격리·잠금·표지 현장 검증",
        "condition": "구조자용 공기호흡기/송기마스크 등 구조 호흡보호구 지참·검증, 무보호 구조 금지·구조계획 수립·전문 구조 요청(HOLD)"
       }
      ]
     },
     {
      "name": "작업종료 후",
      "items": [
       {
        "hazard": "인원 미확인으로 방치 / 자재·기구 미철수",
        "measure": "출입 인원 전원 확인·출입 기록 마감",
        "condition": "자재 철수·개구부 폐쇄·재개방 금지 확인"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "작업전",
      "items": [
       {
        "hazard": "허가 없는 출입·감시자 부재 / 구조자·감시인 미배치",
        "measure": "밀폐공간 작업 허가서 발급·출입 금지 표지",
        "condition": "감시인·구조 담당자 배치·역할 확인"
       },
       {
        "hazard": "산소 결핍으로 질식 / 유해가스 중독",
        "measure": "적격자 승인 조건·작업 전/재개 전 산소 농도 측정",
        "condition": "유해인자별 작업 전/재개 전 측정·기준 초과 시 출입 금지"
       }
      ]
     },
     {
      "name": "작업시",
      "items": [
       {
        "hazard": "환기 불량으로 가스 체류 / 송풍 위치 부적절",
        "measure": "지속 환기 유지·재개 전 환기·농도 재평가",
        "condition": "적합 위치에서 깨끗한 공기 공급·유해인자별 모니터링"
       },
       {
        "hazard": "추락·낙하물 충격 / 사고 시 구조 지연",
        "measure": "안전대·생명줄 착용·낙하물 방지 및 관련 설비 위험에너지 격리·잠금·표지 현장 검증",
        "condition": "구조자용 공기호흡기/송기마스크 등 구조 호흡보호구 지참·검증, 무보호 구조 금지·구조계획 수립·전문 구조 요청(HOLD)"
       }
      ]
     },
     {
      "name": "작업종료 후",
      "items": [
       {
        "hazard": "인원 미확인으로 방치 / 자재·기구 미철수",
        "measure": "출입 인원 전원 확인·출입 기록 마감",
        "condition": "자재 철수·개구부 폐쇄·재개방 금지 확인"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "세정제·불활성가스·잔류물 상호작용으로 예기치 않은 분위기 변화",
        "measure": "책임자가 배관·물질정보와 추가 사용 물질의 위험성을 함께 평가",
        "condition": "상호작용 및 분위기 위험 통제 계획·측정 조건 미검증 시 진입 HOLD"
       },
       {
        "hazard": "열부하·시야 악화·피로로 인해 대피능력 저하",
        "measure": "작업 환경과 작업강도에 맞는 열스트레스·조명·휴식계획을 사전 평가·유지",
        "condition": "어지럼증·시야 장애·의사소통 이상 시 즉시 퇴거, 사람 확인 및 재허가 전 진입 금지"
       },
       {
        "hazard": "오염된 장비·보호구·폐기물로 인한 작업 후 2차 노출",
        "measure": "오염물의 특성과 승인된 폐기·제염 절차를 담당자가 확인하고 구역 분리",
        "condition": "노출 의심 인원은 의료 평가 및 기록, 오염 상태 미확인 장비는 재사용 금지"
       }
      ]
     }
    ]
   },
   "origin": "R6-reference-example-corrected",
   "primaryTags": [
    "밀폐공간"
   ],
   "ancillaryTags": [
    "환기",
    "가스측정",
    "구조계획",
    "감시인",
    "보호구"
   ],
   "exactCombos": [
    [
     "밀폐공간"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "밀폐공간-맨홀-탱크",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "R8-corrected-reference-example",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "hot-work",
   "title": "화기작업(용접·용단)",
   "industry": "공통",
   "workType": "화기작업",
   "summary": "용접·용단 등 화기작업을 가정한 가상 참고 예시입니다. 실제 현장 조건에 맞게 검토·수정 후 사용하세요.",
   "sourceName": "R6 가상 KOSHA 참고 예시 3종(R8 안전 문구·구조 정비본) — KOSHA 공개 안내자료를 참고한 가상 예시",
   "sourceUrl": "",
   "simple": {
    "phases": [
     {
      "name": "작업전",
      "items": [
       {
        "hazard": "가연물 잔류로 화재 / 잔류 가스·분진 폭발",
        "measure": "작업 허가서 발급·작업 반경 가연물 제거",
        "condition": "가스 농도 측정·폭발 위험 구역 통제"
       },
       {
        "hazard": "초기 화재 대응 지연 / 비상 연락 지연",
        "measure": "소화기 비치·화재감시자 배치",
        "condition": "비상 연락망·대피 경로 사전 확인"
       }
      ]
     },
     {
      "name": "작업시",
      "items": [
       {
        "hazard": "불티 비산으로 화재 / 아크·복사열 화상",
        "measure": "방열판·불연포 설치·비산 방지",
        "condition": "방화복·차광면·내열장갑 착용"
       },
       {
        "hazard": "잔류 가스 폭발·중독 / 산소 결핍",
        "measure": "밀폐·사람 출입 불가 — 격리·분위기·화기허가 별도 적격 평가(HOLD)",
        "condition": "충분한 환기·산소 농도 확인"
       }
      ]
     },
     {
      "name": "작업종료 후",
      "items": [
       {
        "hazard": "잔불·잠재 화원 지연 발화 / 가스 밸브·전원 미차단",
        "measure": "잔불 확인·화재감시 — 30분은 권고 최소 기준(KOSHA), 현장 기준 우선",
        "condition": "가스 밸브·용접기 전원 차단 확인"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "작업전",
      "items": [
       {
        "hazard": "가연물 잔류로 화재 / 잔류 가스·분진 폭발",
        "measure": "작업 허가서 발급·작업 반경 가연물 제거",
        "condition": "가스 농도 측정·폭발 위험 구역 통제"
       },
       {
        "hazard": "초기 화재 대응 지연 / 비상 연락 지연",
        "measure": "소화기 비치·화재감시자 배치",
        "condition": "비상 연락망·대피 경로 사전 확인"
       }
      ]
     },
     {
      "name": "작업시",
      "items": [
       {
        "hazard": "불티 비산으로 화재 / 아크·복사열 화상",
        "measure": "방열판·불연포 설치·비산 방지",
        "condition": "방화복·차광면·내열장갑 착용"
       },
       {
        "hazard": "잔류 가스 폭발·중독 / 산소 결핍",
        "measure": "밀폐·사람 출입 불가 — 격리·분위기·화기허가 별도 적격 평가(HOLD)",
        "condition": "충분한 환기·산소 농도 확인"
       }
      ]
     },
     {
      "name": "작업종료 후",
      "items": [
       {
        "hazard": "잔불·잠재 화원 지연 발화 / 가스 밸브·전원 미차단",
        "measure": "잔불 확인·화재감시 — 30분은 권고 최소 기준(KOSHA), 현장 기준 우선",
        "condition": "가스 밸브·용접기 전원 차단 확인"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "동시작업 또는 공정변경으로 새로운 누출·점화 위험 발생",
        "measure": "공정 담당자와 주변 작업팀이 작업범위·공정 상태·변경 사항을 대조",
        "condition": "상충 작업 또는 변경사항이 미해결이면 화기 작업 HOLD, 대안을 재검토"
       },
       {
        "hazard": "용접 흄·자외선·고온물체·전기 위험에 복합 노출",
        "measure": "적격자가 작업환경에 맞는 환기·차폐·전기안전 및 방호 적합성을 확인",
        "condition": "필요한 보호구·출입통제의 확보를 검증하고 결함·경보·증상 시 작업중지"
       },
       {
        "hazard": "용접장비·임시 전원·가스장비의 종료 상태 미확인",
        "measure": "작업책임자가 해당 장비의 안전한 종료·격리와 통로 장애물 제거 증빙을 확인",
        "condition": "이상 장비는 사용금지·표시하고 설비 인계 및 허가 종료 전 미결 항목 확인"
       }
      ]
     }
    ]
   },
   "origin": "R6-reference-example-corrected",
   "primaryTags": [
    "화기작업"
   ],
   "ancillaryTags": [
    "화재감시",
    "방열·차폐",
    "환기",
    "보호구"
   ],
   "exactCombos": [
    [
     "화기작업"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "화기작업-용접-용단",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "R8-corrected-reference-example",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "system-opening",
   "title": "배관·공정설비 개방(시스템 오픈)",
   "industry": "공통",
   "workType": "설비개방",
   "summary": "가상 참고 사례: 내부 물질·압력·온도·격리 상태 미확인. 작업책임자가 물질·위험에너지 확인 및 안전작업허가·격리 증빙을 검증하기 전 개방 금지(HOLD). 현장별 평가·승인 별도.",
   "sourceName": "국가법령정보센터 · 산업안전보건기준에 관한 규칙 제92조, 제277~279조(특히 제278조 개조·수리 등)",
   "sourceUrl": "https://www.law.go.kr/법령/산업안전보건기준에관한규칙/제278조",
   "simple": {
    "phases": [
     {
      "name": "개방 전 대상 설비·작업 조건 확인",
      "rawName": "개방 전 대상 설비·작업 조건 확인",
      "items": [
       {
        "hazard": "잘못된 배관 선택 또는 미확인 유해물질 접촉",
        "measure": "도면·현장 설비 식별표시와 배관의 실제 취급 물질 및 잔류물 정보를 책임자가 대조",
        "condition": "물질 정보·작업범위·작업허가 미확인 시 개방 금지 및 위험성 재평가"
       },
       {
        "hazard": "잔류 압력·온도 또는 예상 밖 위험에너지 방출",
        "measure": "승인된 격리계획에 따른 관련 배관·동력·잔류에너지 통제 증빙 확인",
        "condition": "유자격 담당자의 무에너지·잔류위험 확인 및 작업책임자 승인 전 HOLD"
       }
      ]
     },
     {
      "name": "승인된 개방 작업의 위험통제 유지",
      "rawName": "승인된 개방 작업의 위험통제 유지",
      "items": [
       {
        "hazard": "잔류물 비산·누출·유해가스·고온물질에 노출",
        "measure": "승인된 밀폐·회수·환기·방호와 해당 화학설비 작업 시 필요한 인화성 증기·가스 수시 측정 유지",
        "condition": "적합한 보호구와 비상대응 수단·출입통제 확인; 누출·경보·불확실 시 즉시 중지·대피"
       },
       {
        "hazard": "격리 상태 변경·타 작업 간섭으로 예상 외 유입 또는 가동",
        "measure": "격리 상태 및 인접 공정 작업을 작업책임자와 조정하고 관계자 외 조작·출입 제한",
        "condition": "조건 변화·격리 훼손 또는 감시 상실 시 작업중지·재평가 후 재허가 전까지 HOLD"
       }
      ]
     },
     {
      "name": "종료·설비 복구 및 인계",
      "rawName": "종료·설비 복구 및 인계",
      "items": [
       {
        "hazard": "잔류 부품·누출·방호 미복구로 인한 재가동 사고",
        "measure": "책임자가 개방부 복구·방호장치·누출 가능성 및 작업자 철수 상태를 현장에서 확인",
        "condition": "이상 해소·안전검사/점검 및 작업허가 종료·운전 인계 증빙 전 재가동 금지"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "개방 전 대상 설비·작업 조건 확인",
      "items": [
       {
        "hazard": "잘못된 배관 선택 또는 미확인 유해물질 접촉",
        "measure": "도면·현장 설비 식별표시와 배관의 실제 취급 물질 및 잔류물 정보를 책임자가 대조",
        "condition": "물질 정보·작업범위·작업허가 미확인 시 개방 금지 및 위험성 재평가"
       },
       {
        "hazard": "잔류 압력·온도 또는 예상 밖 위험에너지 방출",
        "measure": "승인된 격리계획에 따른 관련 배관·동력·잔류에너지 통제 증빙 확인",
        "condition": "유자격 담당자의 무에너지·잔류위험 확인 및 작업책임자 승인 전 HOLD"
       }
      ]
     },
     {
      "name": "승인된 개방 작업의 위험통제 유지",
      "items": [
       {
        "hazard": "잔류물 비산·누출·유해가스·고온물질에 노출",
        "measure": "승인된 밀폐·회수·환기·방호와 해당 화학설비 작업 시 필요한 인화성 증기·가스 수시 측정 유지",
        "condition": "적합한 보호구와 비상대응 수단·출입통제 확인; 누출·경보·불확실 시 즉시 중지·대피"
       },
       {
        "hazard": "격리 상태 변경·타 작업 간섭으로 예상 외 유입 또는 가동",
        "measure": "격리 상태 및 인접 공정 작업을 작업책임자와 조정하고 관계자 외 조작·출입 제한",
        "condition": "조건 변화·격리 훼손 또는 감시 상실 시 작업중지·재평가 후 재허가 전까지 HOLD"
       }
      ]
     },
     {
      "name": "종료·설비 복구 및 인계",
      "items": [
       {
        "hazard": "잔류 부품·누출·방호 미복구로 인한 재가동 사고",
        "measure": "책임자가 개방부 복구·방호장치·누출 가능성 및 작업자 철수 상태를 현장에서 확인",
        "condition": "이상 해소·안전검사/점검 및 작업허가 종료·운전 인계 증빙 전 재가동 금지"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "부식·지지부 열화로 개방 대상 주변 구조물의 안정성 저하",
        "measure": "설비 담당자가 건전성·지지 구조의 검사자료와 현물 상태를 확인",
        "condition": "불확실한 지지·부식 상태를 평가하고 안전조치 승인 전 개방 HOLD"
       },
       {
        "hazard": "분리되는 부품의 예상 외 이동·낙하·협착",
        "measure": "부품 중량·지지 조건과 적합한 취급 장비·방호의 검토 기록 확인",
        "condition": "분리 중 위험구역 출입 제한 및 이동·지지 상태 이상 시 즉시 중지"
       },
       {
        "hazard": "유해 잔류물에 오염된 부품·회수 용기·보호구로 인한 2차 노출",
        "measure": "확인된 물질에 맞는 승인된 폐기·제염·보관 절차를 확인하고 오염구역 유지",
        "condition": "오염 자재 상태와 인계 기록을 담당자가 확인하고 불명확한 자재의 일반 처리 금지"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "설비개방"
   ],
   "ancillaryTags": [
    "에너지격리",
    "가스측정",
    "환기",
    "보호구"
   ],
   "exactCombos": [
    [
     "설비개방"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "배관-공정설비-개방",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016079580",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "live-electrical",
   "title": "활선 전기작업의 위험 검토(정전 우선)",
   "industry": "공통",
   "workType": "활선전기",
   "summary": "가상 참고 사례: 감전·아크·화재 가능성이 있는 전기작업. 원칙적으로 정전 작업으로 변경하고, 법령상 예외 필요성을 유자격자가 문서화하고 승인된 전문 절차와 현장별 방호를 검증하기 전 예외 작업 금지(HOLD). 실행 지침·현장 승인 아님.",
   "sourceName": "국가법령정보센터 · 산업안전보건기준에 관한 규칙 제319조(정전 원칙·예외), 관련 제318조·제321조",
   "sourceUrl": "https://www.law.go.kr/lsLinkCommonInfo.do?lsJoLnkSeq=1029038619",
   "simple": {
    "phases": [
     {
      "name": "전기작업 필요성 및 정전 대안 검토",
      "rawName": "전기작업 필요성 및 정전 대안 검토",
      "items": [
       {
        "hazard": "정전 가능성을 검토하지 않은 활선 작업에서 감전·아크 노출",
        "measure": "전기 유자격자가 작업의 필요성과 정전 가능성을 우선 검토하여 비활선 방식 선택",
        "condition": "예외 사유와 현장별 위험·승인된 전문 절차가 명확히 검증되기 전 활선 작업 금지(HOLD)"
       },
       {
        "hazard": "전기설비·공급원 상태 또는 작업자 자격 미확인",
        "measure": "유자격자가 설비 식별·전기 위험·관련 공급원과 작업범위를 확인",
        "condition": "작업팀의 자격·권한·보호구 및 승인된 전문 작업계획 확인 전 착수 금지"
       }
      ]
     },
     {
      "name": "예외 작업 승인 여부 및 위험통제 유지",
      "rawName": "예외 작업 승인 여부 및 위험통제 유지",
      "items": [
       {
        "hazard": "노출 충전부 또는 아크에 의한 감전·화상",
        "measure": "전문가가 현장별 적합한 방호 및 보호구의 검증 근거를 검토",
        "condition": "검증·승인된 안전통제의 유지가 확인되지 않으면 즉시 중지·안전한 장소로 대피"
       },
       {
        "hazard": "제삼자 접근·현장조건 변화로 인한 추가 피해",
        "measure": "관계자 외 출입 제한 및 안전구역·비상연락체계 확인",
        "condition": "조건 변화·방호 이상·통신 장애·위험 발생 시 즉시 작업중지, 재평가·재승인 없이 재개 금지"
       }
      ]
     },
     {
      "name": "작업 종료 및 전기설비 인계",
      "rawName": "작업 종료 및 전기설비 인계",
      "items": [
       {
        "hazard": "작업 종료 후 잔류 위험 또는 예기치 않은 통전",
        "measure": "유자격 책임자가 인원 철수·설비 및 안전방호 상태와 잔류 위험 확인",
        "condition": "권한 있는 담당자의 종료 점검·기록·인계 승인 전 무단 조작 및 재투입 금지"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "전기작업 필요성 및 정전 대안 검토",
      "items": [
       {
        "hazard": "정전 가능성을 검토하지 않은 활선 작업에서 감전·아크 노출",
        "measure": "전기 유자격자가 작업의 필요성과 정전 가능성을 우선 검토하여 비활선 방식 선택",
        "condition": "예외 사유와 현장별 위험·승인된 전문 절차가 명확히 검증되기 전 활선 작업 금지(HOLD)"
       },
       {
        "hazard": "전기설비·공급원 상태 또는 작업자 자격 미확인",
        "measure": "유자격자가 설비 식별·전기 위험·관련 공급원과 작업범위를 확인",
        "condition": "작업팀의 자격·권한·보호구 및 승인된 전문 작업계획 확인 전 착수 금지"
       }
      ]
     },
     {
      "name": "예외 작업 승인 여부 및 위험통제 유지",
      "items": [
       {
        "hazard": "노출 충전부 또는 아크에 의한 감전·화상",
        "measure": "전문가가 현장별 적합한 방호 및 보호구의 검증 근거를 검토",
        "condition": "검증·승인된 안전통제의 유지가 확인되지 않으면 즉시 중지·안전한 장소로 대피"
       },
       {
        "hazard": "제삼자 접근·현장조건 변화로 인한 추가 피해",
        "measure": "관계자 외 출입 제한 및 안전구역·비상연락체계 확인",
        "condition": "조건 변화·방호 이상·통신 장애·위험 발생 시 즉시 작업중지, 재평가·재승인 없이 재개 금지"
       }
      ]
     },
     {
      "name": "작업 종료 및 전기설비 인계",
      "items": [
       {
        "hazard": "작업 종료 후 잔류 위험 또는 예기치 않은 통전",
        "measure": "유자격 책임자가 인원 철수·설비 및 안전방호 상태와 잔류 위험 확인",
        "condition": "권한 있는 담당자의 종료 점검·기록·인계 승인 전 무단 조작 및 재투입 금지"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "예비 공급원·유도·잔류 전기에너지로 인한 정전 상태 오판",
        "measure": "전기 유자격자가 관련 공급원과 정전 상태 검증 근거를 검토",
        "condition": "비활선 방식 및 그 안전 상태가 미확인되면 작업 HOLD; 예외는 전문가 승인 절차 별도"
       },
       {
        "hazard": "습기·오염·외부 도전성 물체 등으로 전기 방호 신뢰성 저하",
        "measure": "유자격자가 환경 변화와 현장별 승인된 방호의 적합성 검증",
        "condition": "방호·작업조건 불확실 시 즉시 이탈 및 정전 우선 재평가; 임의 재개 금지"
       },
       {
        "hazard": "설비 변경 후 도면·식별표시·인계 기록 불일치로 차후 오조작",
        "measure": "권한 있는 담당자가 현장 상태와 승인된 도면·표시·인계 기록의 일치 여부를 확인",
        "condition": "변경사항 반영 및 검증·승인 전 임의 조작과 미검증 설비의 사용 금지"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "활선전기"
   ],
   "ancillaryTags": [
    "접지·검전",
    "보호구"
   ],
   "exactCombos": [
    [
     "활선전기"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "활선-전기작업",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016079580",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "painting",
   "title": "도장·코팅 작업",
   "industry": "공통",
   "workType": "도장·코팅",
   "summary": "가상 참고 사례: 도료·희석제 성분, 도포방법, 공간 및 환기·화기 통제 미확인. MSDS와 현장 평가에 따른 보호조치 검증 전 작업 금지(HOLD). 현장별 승인 별도.",
   "sourceName": "안전보건공단 안전보건 실무정보 · 도장작업(MSDS, 환기, 화기관리)",
   "sourceUrl": "https://www.kosha.or.kr/ebook/fcatalog/access/ecatalogt.jsp?Dir=483&callmode=normal&catimage=&eclang=ko&start=182&um=s",
   "simple": {
    "phases": [
     {
      "name": "도료·작업공간 확인",
      "rawName": "도료·작업공간 확인",
      "items": [
       {
        "hazard": "미확인 도료·희석제 성분으로 인한 중독·피부손상",
        "measure": "MSDS·경고표지와 실제 도료를 대조하고 저유해성 대체·취급 위험을 평가",
        "condition": "해당 제품의 유해성·교육·응급조치·보호구 적합성 검증 전 작업 HOLD"
       },
       {
        "hazard": "환기 부족과 점화원으로 인한 화재·폭발",
        "measure": "도료의 인화성 및 작업공간 환기·국소배기 상태를 담당자가 실물 확인",
        "condition": "인화성 위험에 적합한 장비·점화원 통제 및 소방설비 검증 전 작업 금지"
       }
      ]
     },
     {
      "name": "승인된 도장 작업 중 안전통제 유지",
      "rawName": "승인된 도장 작업 중 안전통제 유지",
      "items": [
       {
        "hazard": "도료 증기·분무 입자 흡입 및 눈·피부 노출",
        "measure": "현장 평가에 따른 환기·노출 감시 등 공학적 조치를 유지",
        "condition": "경화제 등 물질·노출 수준별 호흡·피부·눈 보호 적합성 검증; 이상·환기 상실 시 중지·대피"
       },
       {
        "hazard": "증기 확산 또는 주변 화기작업·정전기와 충돌",
        "measure": "화재 위험구역·상충 작업 분리, 점화원·정전기 통제와 장비 적합성(필요 시 방폭·감지) 유지",
        "condition": "증기·경보 또는 주변 조건이 변하거나 상충 작업이 있으면 즉시 중지·재평가 및 재승인 전 HOLD"
       }
      ]
     },
     {
      "name": "작업 종료·정리 및 인계",
      "rawName": "작업 종료·정리 및 인계",
      "items": [
       {
        "hazard": "잔류 증기·미경화 도료·오염 폐기물에 의한 화재 및 2차 노출",
        "measure": "승인된 폐기·보관·환기 유지계획에 따라 오염물 및 남은 도료를 관리하고 출입통제 유지",
        "condition": "책임자의 잔류 위험 검증 및 기록 전 화기작업·통제 해제·일반 사용 금지"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "도료·작업공간 확인",
      "items": [
       {
        "hazard": "미확인 도료·희석제 성분으로 인한 중독·피부손상",
        "measure": "MSDS·경고표지와 실제 도료를 대조하고 저유해성 대체·취급 위험을 평가",
        "condition": "해당 제품의 유해성·교육·응급조치·보호구 적합성 검증 전 작업 HOLD"
       },
       {
        "hazard": "환기 부족과 점화원으로 인한 화재·폭발",
        "measure": "도료의 인화성 및 작업공간 환기·국소배기 상태를 담당자가 실물 확인",
        "condition": "인화성 위험에 적합한 장비·점화원 통제 및 소방설비 검증 전 작업 금지"
       }
      ]
     },
     {
      "name": "승인된 도장 작업 중 안전통제 유지",
      "items": [
       {
        "hazard": "도료 증기·분무 입자 흡입 및 눈·피부 노출",
        "measure": "현장 평가에 따른 환기·노출 감시 등 공학적 조치를 유지",
        "condition": "경화제 등 물질·노출 수준별 호흡·피부·눈 보호 적합성 검증; 이상·환기 상실 시 중지·대피"
       },
       {
        "hazard": "증기 확산 또는 주변 화기작업·정전기와 충돌",
        "measure": "화재 위험구역·상충 작업 분리, 점화원·정전기 통제와 장비 적합성(필요 시 방폭·감지) 유지",
        "condition": "증기·경보 또는 주변 조건이 변하거나 상충 작업이 있으면 즉시 중지·재평가 및 재승인 전 HOLD"
       }
      ]
     },
     {
      "name": "작업 종료·정리 및 인계",
      "items": [
       {
        "hazard": "잔류 증기·미경화 도료·오염 폐기물에 의한 화재 및 2차 노출",
        "measure": "승인된 폐기·보관·환기 유지계획에 따라 오염물 및 남은 도료를 관리하고 출입통제 유지",
        "condition": "책임자의 잔류 위험 검증 및 기록 전 화기작업·통제 해제·일반 사용 금지"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "혼합 도료·경화제·세정제의 상호작용 또는 재료 변경",
        "measure": "실제 제품별 MSDS와 변경 재료의 적합성을 담당자가 평가",
        "condition": "혼합·변경 위험 미검증 또는 승인되지 않은 재료 사용 전 HOLD"
       },
       {
        "hazard": "분무 장비 압력·호스 손상으로 인한 비산·주입 상해",
        "measure": "장비 제조사 기준과 장비 건전성·방호의 점검 증빙을 확인",
        "condition": "압력 관련 이상·누출·결함 발견 시 중지·격리 후 적격자 점검 전 재사용 금지"
       },
       {
        "hazard": "도료 오염 보호구·작업복·용제걸레 재취급 중 피부 노출·발화",
        "measure": "오염물 특성에 적합한 폐기·보관·제염 절차를 확인",
        "condition": "오염 구역 분리와 인계 기록을 확인하고 노출 의심자는 의료 평가"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "도장·코팅"
   ],
   "ancillaryTags": [
    "환기",
    "화재감시",
    "보호구"
   ],
   "exactCombos": [
    [
     "도장·코팅"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "도장-코팅",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016079580",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "shipyard-combined",
   "title": "조선·밀폐구획 도장 및 화기 복합위험",
   "industry": "조선",
   "workType": "복합위험(밀폐구획 도장+화기)",
   "summary": "가상 참고 사례: 동일·연결된 선박 밀폐구획에서 도장과 화기작업이 계획됨. 인화성 증기·도료가 존재하거나 잔류 여부가 미확인된 상태의 동시 화기작업은 금지(HOLD). 서로 양립할 수 없는 작업은 독립 일정·별도 허가로 분리하며, 앞선 작업 종료와 다음 작업의 안전조건을 전문가가 독립 검증하기 전 후속 활동 금지. 현장 허가 아님.",
   "sourceName": "안전보건공단 · 용접·용단 작업 시 화재예방에 관한 기술지원규정(도장 등과 동시작업 금지), 안전보건규칙 제239~241조·제619조 관련",
   "sourceUrl": "https://portal.kosha.or.kr/openapi/v1/file/down/CTC2026012909355295338479/2#page=10",
   "simple": {
    "phases": [
     {
      "name": "복합작업 양립성·허가·구획 검토",
      "rawName": "복합작업 양립성·허가·구획 검토",
      "items": [
       {
        "hazard": "도장 증기·인화성 잔류물과 화기 진행이 중첩되어 폭발·화재",
        "measure": "도장 및 화기작업을 독립 일정·별도 허가로 분리하고 동일·연결 구획의 상충 작업을 중지",
        "condition": "인화성 증기·도료 존재 또는 잔류 미확인 상태의 화기작업은 금지; 독립 전문가가 앞선 작업 종결 및 다음 작업 적합성을 검증하기 전 HOLD"
       },
       {
        "hazard": "밀폐구획의 산소·유해가스 상태 미확인 및 구조시설 부족",
        "measure": "적격자에 의한 관련 설비·위험에너지 격리·잠금·표지와 분위기·환기·출입·감시·통신·구조계획 검토 및 현장 실물 확인",
        "condition": "밀폐공간 허가·작업 전/재개 전 측정·격리·구조팀과 구조자용 공기호흡기/송기마스크 검증 전 진입 HOLD"
       }
      ]
     },
     {
      "name": "승인된 개별 작업 중 상충 위험 감시",
      "rawName": "승인된 개별 작업 중 상충 위험 감시",
      "items": [
       {
        "hazard": "증기가 맨홀·덕트 등 연결 경로를 통해 타 구획으로 확산",
        "measure": "관련 구획과 통풍경로를 포함해 유해·가연성 분위기 및 환기 상태를 지속 감시",
        "condition": "경보·측정/환기/감시 상실·작업조건 변경 시 즉시 중지·대피 및 재평가; 도장·용접 물질의 최신 SDS·실제 노출조건·흄과 호흡·피부·눈 보호구 적합성 검증 전 HOLD"
       },
       {
        "hazard": "화기 불꽃·열전도·인접 작업에 따른 점화 및 비상구 차단",
        "measure": "독립 검증·별도 허가를 거친 경우에만 승인된 방화·정전기(본딩·접지)·점화원 통제, 흄·열전도·비산불티 차단, 화재감시자·출입통제와 방폭·감지 등 장비의 현장 적합성 검증을 유지",
        "condition": "동시작업·잔류 증기·감시/비상통로 이상 시 중지·대피·긴급 호출; 즉흥 진입 구조 금지"
       }
      ]
     },
     {
      "name": "앞선 작업 종료·후속 작업 검증",
      "rawName": "앞선 작업 종료·후속 작업 검증",
      "items": [
       {
        "hazard": "도료 잔류 증기·잠복 발화 또는 허가 인계 오류에 따른 후속 화재",
        "measure": "승인된 도장 종료 후 잔류 도료·증기 및 연결 구획 위험, 또는 화기 종료 후 화재감시자의 잔류 불씨·잔열 감시 상태를 독립 전문가가 확인·기록",
        "condition": "앞선 작업 허가 종료와 독립적인 후속 작업 검증·별도 허가 완료 전 화기·도장·재진입 모두 HOLD"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "복합작업 양립성·허가·구획 검토",
      "items": [
       {
        "hazard": "도장 증기·인화성 잔류물과 화기 진행이 중첩되어 폭발·화재",
        "measure": "도장 및 화기작업을 독립 일정·별도 허가로 분리하고 동일·연결 구획의 상충 작업을 중지",
        "condition": "인화성 증기·도료 존재 또는 잔류 미확인 상태의 화기작업은 금지; 독립 전문가가 앞선 작업 종결 및 다음 작업 적합성을 검증하기 전 HOLD"
       },
       {
        "hazard": "밀폐구획의 산소·유해가스 상태 미확인 및 구조시설 부족",
        "measure": "적격자에 의한 관련 설비·위험에너지 격리·잠금·표지와 분위기·환기·출입·감시·통신·구조계획 검토 및 현장 실물 확인",
        "condition": "밀폐공간 허가·작업 전/재개 전 측정·격리·구조팀과 구조자용 공기호흡기/송기마스크 검증 전 진입 HOLD"
       }
      ]
     },
     {
      "name": "승인된 개별 작업 중 상충 위험 감시",
      "items": [
       {
        "hazard": "증기가 맨홀·덕트 등 연결 경로를 통해 타 구획으로 확산",
        "measure": "관련 구획과 통풍경로를 포함해 유해·가연성 분위기 및 환기 상태를 지속 감시",
        "condition": "경보·측정/환기/감시 상실·작업조건 변경 시 즉시 중지·대피 및 재평가; 도장·용접 물질의 최신 SDS·실제 노출조건·흄과 호흡·피부·눈 보호구 적합성 검증 전 HOLD"
       },
       {
        "hazard": "화기 불꽃·열전도·인접 작업에 따른 점화 및 비상구 차단",
        "measure": "독립 검증·별도 허가를 거친 경우에만 승인된 방화·정전기(본딩·접지)·점화원 통제, 흄·열전도·비산불티 차단, 화재감시자·출입통제와 방폭·감지 등 장비의 현장 적합성 검증을 유지",
        "condition": "동시작업·잔류 증기·감시/비상통로 이상 시 중지·대피·긴급 호출; 즉흥 진입 구조 금지"
       }
      ]
     },
     {
      "name": "앞선 작업 종료·후속 작업 검증",
      "items": [
       {
        "hazard": "도료 잔류 증기·잠복 발화 또는 허가 인계 오류에 따른 후속 화재",
        "measure": "승인된 도장 종료 후 잔류 도료·증기 및 연결 구획 위험, 또는 화기 종료 후 화재감시자의 잔류 불씨·잔열 감시 상태를 독립 전문가가 확인·기록",
        "condition": "앞선 작업 허가 종료와 독립적인 후속 작업 검증·별도 허가 완료 전 화기·도장·재진입 모두 HOLD"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "구획 번호·인접 공간·환기 경로 확인 누락으로 상충 작업 허가 오류",
        "measure": "구획도·현장 식별과 작업허가 일정을 독립 검토자가 교차 확인",
        "condition": "공간 경계 또는 연결 경로가 미확인되면 관련 작업 모두 HOLD"
       },
       {
        "hazard": "비상 시 탈출·구조 지연 및 비훈련자 진입으로 2차 재해",
        "measure": "감시자·출입인원 계수 및 안전한 비진입 구조 가능성과 전문 구조계획을 유지",
        "condition": "동료 쓰러짐·화재·경보 시 긴급 호출, 즉흥 진입 구조 금지 및 전문 대응팀 연계"
       },
       {
        "hazard": "교대·공정 변경으로 도장 종료 또는 화기 금지 상태가 잘못 전달됨",
        "measure": "작업허가별 종료·잔류위험·구획 변동과 교대 인계 문서를 담당자가 대조",
        "condition": "불완전 인계·잔류 위험·상충 작업 가능성 시 전 작업 HOLD 유지; 독립 재검증 및 별도 허가 전 재개 금지"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "조선",
    "밀폐공간",
    "도장·코팅",
    "화기작업"
   ],
   "ancillaryTags": [
    "환기",
    "가스측정",
    "화재감시",
    "구조계획",
    "감시인",
    "보호구"
   ],
   "exactCombos": [
    [
     "조선"
    ],
    [
     "조선",
     "밀폐공간"
    ],
    [
     "조선",
     "도장·코팅"
    ],
    [
     "조선",
     "화기작업"
    ],
    [
     "조선",
     "밀폐공간",
     "도장·코팅"
    ],
    [
     "조선",
     "밀폐공간",
     "화기작업"
    ],
    [
     "조선",
     "도장·코팅",
     "화기작업"
    ],
    [
     "조선",
     "밀폐공간",
     "도장·코팅",
     "화기작업"
    ]
   ],
   "compoundHold": "양립 불가 — 도장과 화기작업은 동시 진행할 수 없습니다. 독립 일정·별도 허가·적격자 독립 검증 전까지 HOLD하며, 동시 작업 허용을 의미하지 않습니다.",
   "fileLabel": "조선-밀폐구획-도장-화기-복합",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016079580",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "industry-manufacturing",
   "title": "일반 제조업 사출성형기 금형 교체",
   "industry": "제조",
   "workType": "금형교체",
   "summary": "가상 금형 교체. 설비별 격리 및 교체·인양 적합성 미확인 시 HOLD.",
   "sourceName": "KOSHA 제조업 기계 안전보건 자료",
   "sourceUrl": "https://www.kosha.or.kr/ebook/fcatalog/access/ecatalogt.jsp?Dir=487&callmode=normal&catimage=&eclang=ko&start=190&um=s",
   "simple": {
    "phases": [
     {
      "name": "교체 준비",
      "rawName": "교체 준비",
      "items": [
       {
        "hazard": "형체부의 예기치 않은 움직임",
        "measure": "전원·유압·중력·잔류압력 등 격리와 위험에너지 안전 상태 검증",
        "condition": "격리 조건 미확인 시 금형 교체 금지"
       },
       {
        "hazard": "금형 낙하·중량물 취급 부적합",
        "measure": "금형 하중·중심·인양점·지지 및 취급설비 적합성 검토",
        "condition": "적합성 미확인 시 운반·설치 보류"
       }
      ]
     },
     {
      "name": "금형 교체",
      "rawName": "금형 교체",
      "items": [
       {
        "hazard": "금형 정렬·고정 중 손 끼임",
        "measure": "압착 구역 접근 제한 및 승인 도구 사용",
        "condition": "인양·정렬 상태 불안정 시 작업 정지"
       },
       {
        "hazard": "고온부·날카로운 표면 접촉",
        "measure": "접근 가능 온도 및 접촉 위험 확인",
        "condition": "현장별 적합 보호조치 마련 전 접근 금지"
       }
      ]
     },
     {
      "name": "설치 종료",
      "rawName": "설치 종료",
      "items": [
       {
        "hazard": "고정·가드 복구 불량으로 시운전 위험",
        "measure": "금형 고정과 가드/인터록 등 안전장치 복원·기능 검증",
        "condition": "인원 철수·적격 책임자의 별도 시운전 승인 전 재기동 금지"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "교체 준비",
      "items": [
       {
        "hazard": "형체부의 예기치 않은 움직임",
        "measure": "전원·유압·중력·잔류압력 등 격리와 위험에너지 안전 상태 검증",
        "condition": "격리 조건 미확인 시 금형 교체 금지"
       },
       {
        "hazard": "금형 낙하·중량물 취급 부적합",
        "measure": "금형 하중·중심·인양점·지지 및 취급설비 적합성 검토",
        "condition": "적합성 미확인 시 운반·설치 보류"
       }
      ]
     },
     {
      "name": "금형 교체",
      "items": [
       {
        "hazard": "금형 정렬·고정 중 손 끼임",
        "measure": "압착 구역 접근 제한 및 승인 도구 사용",
        "condition": "인양·정렬 상태 불안정 시 작업 정지"
       },
       {
        "hazard": "고온부·날카로운 표면 접촉",
        "measure": "접근 가능 온도 및 접촉 위험 확인",
        "condition": "현장별 적합 보호조치 마련 전 접근 금지"
       }
      ]
     },
     {
      "name": "설치 종료",
      "items": [
       {
        "hazard": "고정·가드 복구 불량으로 시운전 위험",
        "measure": "금형 고정과 가드/인터록 등 안전장치 복원·기능 검증",
        "condition": "인원 철수·적격 책임자의 별도 시운전 승인 전 재기동 금지"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "작업 전: 교체 금형 식별 오류 및 동시 작업 간섭",
        "measure": "금형 식별번호·적합성·인계 담당자를 작업지시와 대조",
        "condition": "작업자 간 인계 누락 또는 금형 사양 불명 시 HOLD"
       },
       {
        "hazard": "작업 중: 금형의 불안정 지지·전도",
        "measure": "금형 하중과 무게중심에 적합한 승인된 지지·취급구 사용",
        "condition": "임시 지지 안정성 확인 전 하부 접근 금지"
       },
       {
        "hazard": "작업 후: 정비공구 또는 체결부품 잔류",
        "measure": "공구와 탈거 부품을 대조·회수",
        "condition": "누락이나 체결 불확실 시 시운전 HOLD"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "제조",
    "금형교체"
   ],
   "ancillaryTags": [
    "에너지격리",
    "인양·줄걸이",
    "보호구"
   ],
   "exactCombos": [
    [
     "제조"
    ],
    [
     "금형교체"
    ],
    [
     "제조",
     "금형교체"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "제조-사출성형기-금형교체",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016084977",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "industry-construction",
   "title": "건설업 시스템비계·작업발판 설치 점검",
   "industry": "건설",
   "workType": "비계",
   "summary": "가상 임시 비계 설치 점검. 설계·지반·숙련 인력·추락방호 미확인 시 HOLD.",
   "sourceName": "KOSHA D-C-7-2026 시스템비계 안전 자료",
   "sourceUrl": "https://portal.kosha.or.kr/openapi/v1/file/down/CTC2026012914243912403149/3",
   "simple": {
    "phases": [
     {
      "name": "설치 준비",
      "rawName": "설치 준비",
      "items": [
       {
        "hazard": "지반 및 지지부 불안정",
        "measure": "적격자가 설치 계획·지지·가공전로 간섭과 기상 조건 확인",
        "condition": "설계·지반·전로 방호 미확인 또는 위험 기상 시 설치 HOLD"
       },
       {
        "hazard": "부재 손상·규격 혼용",
        "measure": "부재의 상태 및 설계 적합성 검토",
        "condition": "손상·부적합 부재 사용 금지"
       }
      ]
     },
     {
      "name": "설치 진행",
      "rawName": "설치 진행",
      "items": [
       {
        "hazard": "조립 중 작업자 추락",
        "measure": "조립 단계별 추락방호 및 안전한 접근방법 확인",
        "condition": "방호조건 미충족 시 높은 위치 작업 금지"
       },
       {
        "hazard": "부재 낙하·조립체 불안정",
        "measure": "하부 접근 제한과 승인된 설치 순서 준수",
        "condition": "미완성 비계의 무단 접근·사용 금지; 별도 조립 방호 확인 전 HOLD"
       }
      ]
     },
     {
      "name": "설치 완료 점검",
      "rawName": "설치 완료 점검",
      "items": [
       {
        "hazard": "미완성 비계 또는 발판 사용",
        "measure": "구조·연결·발판·난간·출입로 점검 및 제조자 최대적재하중 표시",
        "condition": "점검·보수·인계 승인 전 사용 금지; 조립·변경·악천후 후 재점검"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "설치 준비",
      "items": [
       {
        "hazard": "지반 및 지지부 불안정",
        "measure": "적격자가 설치 계획·지지·가공전로 간섭과 기상 조건 확인",
        "condition": "설계·지반·전로 방호 미확인 또는 위험 기상 시 설치 HOLD"
       },
       {
        "hazard": "부재 손상·규격 혼용",
        "measure": "부재의 상태 및 설계 적합성 검토",
        "condition": "손상·부적합 부재 사용 금지"
       }
      ]
     },
     {
      "name": "설치 진행",
      "items": [
       {
        "hazard": "조립 중 작업자 추락",
        "measure": "조립 단계별 추락방호 및 안전한 접근방법 확인",
        "condition": "방호조건 미충족 시 높은 위치 작업 금지"
       },
       {
        "hazard": "부재 낙하·조립체 불안정",
        "measure": "하부 접근 제한과 승인된 설치 순서 준수",
        "condition": "미완성 비계의 무단 접근·사용 금지; 별도 조립 방호 확인 전 HOLD"
       }
      ]
     },
     {
      "name": "설치 완료 점검",
      "items": [
       {
        "hazard": "미완성 비계 또는 발판 사용",
        "measure": "구조·연결·발판·난간·출입로 점검 및 제조자 최대적재하중 표시",
        "condition": "점검·보수·인계 승인 전 사용 금지; 조립·변경·악천후 후 재점검"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "작업 전: 비계 설치 구역의 인접 공정 간 동시 작업 간섭",
        "measure": "상하부 및 인접 작업 일정과 통제구역 조정",
        "condition": "작업 간섭 해소 전 착수 HOLD"
       },
       {
        "hazard": "작업 중: 기상 변화로 비계·발판·자재 불안정",
        "measure": "기상과 비계 연결·고정 상태를 수시 확인",
        "condition": "설계·현장기준을 벗어나면 작업 중지 및 안전한 경로로 대피"
       },
       {
        "hazard": "작업 후: 비계 통로에 자재·폐기물 잔류",
        "measure": "자재 고정 및 폐기물 지정장소 반출",
        "condition": "통로와 비상대피 경로 확인 후 책임자 인계"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "건설",
    "비계"
   ],
   "ancillaryTags": [
    "추락방호",
    "교통통제",
    "보호구"
   ],
   "exactCombos": [
    [
     "건설"
    ],
    [
     "비계"
    ],
    [
     "건설",
     "비계"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "건설-시스템비계-작업발판",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016084977",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "industry-civil",
   "title": "토목 | 도로변 매설관 교체",
   "industry": "토목",
   "workType": "매설관 교체",
   "summary": "가상 도로변 배관 굴착·교체 예시. 매설물·지반·교통 조건 미확인 시 HOLD, 현장 작업허가와 책임자 승인 필수.",
   "sourceName": "국가법령정보센터 산업안전보건기준에 관한 규칙 제338~341조",
   "sourceUrl": "https://www.law.go.kr/법령/산업안전보건기준에관한규칙/제338조",
   "simple": {
    "phases": [
     {
      "name": "작업 전: 매설물 조사 및 교통 통제",
      "rawName": "작업 전: 매설물 조사 및 교통 통제",
      "items": [
       {
        "hazard": "지중 전선·가스관 등 손상",
        "measure": "관계 기관 도면과 탐사 결과를 대조하여 위치 확인",
        "condition": "미확인 구간 굴착 중지 및 관리기관 확인"
       },
       {
        "hazard": "도로 차량·보행자 충돌",
        "measure": "승인된 교통관리계획에 따라 차로와 작업구역 물리적 분리",
        "condition": "유도원 배치 및 우회 동선 확보"
       }
      ]
     },
     {
      "name": "작업 중: 굴착·관로 반입",
      "rawName": "작업 중: 굴착·관로 반입",
      "items": [
       {
        "hazard": "토사 붕괴·매몰",
        "measure": "승인 설계에 따른 굴착면·흙막이 및 인접 시설 방호 실제 확보",
        "condition": "균열·용수·동결/해빙·침하 발견 시 중지·대피, 재검토 전 HOLD"
       },
       {
        "hazard": "굴착기 선회·관로 인양 중 협착",
        "measure": "장비 작업반경과 인양물 하부 출입 통제",
        "condition": "장비 적합·점검 및 별도 인양계획·신호수 검증 전 인양 금지"
       }
      ]
     },
     {
      "name": "작업 후: 되메우기·도로 복구",
      "rawName": "작업 후: 되메우기·도로 복구",
      "items": [
       {
        "hazard": "개방 굴착부 추락·복구면 침하",
        "measure": "잔여 개구부 방호 및 출입 통제 유지",
        "condition": "복구·지반 안정성 검증 후 현장 책임자 및 관계자 승인 전 통행 금지"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "작업 전: 매설물 조사 및 교통 통제",
      "items": [
       {
        "hazard": "지중 전선·가스관 등 손상",
        "measure": "관계 기관 도면과 탐사 결과를 대조하여 위치 확인",
        "condition": "미확인 구간 굴착 중지 및 관리기관 확인"
       },
       {
        "hazard": "도로 차량·보행자 충돌",
        "measure": "승인된 교통관리계획에 따라 차로와 작업구역 물리적 분리",
        "condition": "유도원 배치 및 우회 동선 확보"
       }
      ]
     },
     {
      "name": "작업 중: 굴착·관로 반입",
      "items": [
       {
        "hazard": "토사 붕괴·매몰",
        "measure": "승인 설계에 따른 굴착면·흙막이 및 인접 시설 방호 실제 확보",
        "condition": "균열·용수·동결/해빙·침하 발견 시 중지·대피, 재검토 전 HOLD"
       },
       {
        "hazard": "굴착기 선회·관로 인양 중 협착",
        "measure": "장비 작업반경과 인양물 하부 출입 통제",
        "condition": "장비 적합·점검 및 별도 인양계획·신호수 검증 전 인양 금지"
       }
      ]
     },
     {
      "name": "작업 후: 되메우기·도로 복구",
      "items": [
       {
        "hazard": "개방 굴착부 추락·복구면 침하",
        "measure": "잔여 개구부 방호 및 출입 통제 유지",
        "condition": "복구·지반 안정성 검증 후 현장 책임자 및 관계자 승인 전 통행 금지"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "작업 전: 도로 굴착 경계 주변 지반 지지력 불명",
        "measure": "사전 지반·배수 상태 조사 및 승인된 굴착계획 확인",
        "condition": "지반조건 판단 불가 시 장비 배치 HOLD"
       },
       {
        "hazard": "작업 중: 침수·용수 유입으로 굴착부 안정성 저하",
        "measure": "배수설비 및 유입수 상태 확인",
        "condition": "갑작스러운 유입·변형 시 즉시 철수 후 책임자 재평가"
       },
       {
        "hazard": "작업 후: 보행통로 임시 포장 단차",
        "measure": "보행경로 임시 복구 상태와 단차 점검",
        "condition": "불완전한 구간 통제 유지 및 책임자 확인 후 개방"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "토목",
    "굴착",
    "매설관 교체"
   ],
   "ancillaryTags": [
    "교통통제",
    "가스측정",
    "추락방호"
   ],
   "exactCombos": [
    [
     "토목"
    ],
    [
     "매설관 교체"
    ],
    [
     "토목",
     "굴착"
    ],
    [
     "토목",
     "매설관 교체"
    ],
    [
     "토목",
     "굴착",
     "매설관 교체"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "토목-도로변-매설관-교체",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016071352",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "industry-chemical",
   "title": "화학플랜트 순환펌프 외부 점검",
   "industry": "화학",
   "workType": "설비점검",
   "summary": "가상 화학설비 외관 및 계기 점검만 수행. 배관 개방·분해·가동 중 접촉 없음. 조건 미확인 시 HOLD.",
   "sourceName": "KOSHA C-C-48-2026 화학설비 안전 자료",
   "sourceUrl": "https://portal.kosha.or.kr/openapi/v1/file/down/CTC2026012916101329247136/3",
   "simple": {
    "phases": [
     {
      "name": "점검 준비",
      "rawName": "점검 준비",
      "items": [
       {
        "hazard": "설비 및 물질 정보 오인",
        "measure": "설비 식별·물질 SDS·현장 승인된 점검 범위 대조",
        "condition": "대상 또는 위험조건 불명확 시 보류"
       },
       {
        "hazard": "주변 누출 또는 유해 분위기",
        "measure": "접근 전 현장 감지·경보 및 출입 조건 확인",
        "condition": "이상 경보·누출 의심 시 접근 금지"
       }
      ]
     },
     {
      "name": "외부 점검",
      "rawName": "외부 점검",
      "items": [
       {
        "hazard": "회전체·고온 표면 접촉",
        "measure": "가드 외부에서 승인된 관찰 위치 유지",
        "condition": "접촉·가드 개방이 필요하면 작업 중지 후 별도 평가"
       },
       {
        "hazard": "비정상 진동·소음·누출",
        "measure": "서면 기준에 따라 외부 관찰 결과 기록",
        "condition": "이상 징후 시 안전거리 확보 및 현장 비상절차에 따라 보고"
       }
      ]
     },
     {
      "name": "점검 종료",
      "rawName": "점검 종료",
      "items": [
       {
        "hazard": "이상 상태 미인계·정상 판단 오인",
        "measure": "관찰 사실과 미확인 조건을 구분하여 기록",
        "condition": "이상 해소·운전 적합성은 적격 책임자가 별도 확인"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "점검 준비",
      "items": [
       {
        "hazard": "설비 및 물질 정보 오인",
        "measure": "설비 식별·물질 SDS·현장 승인된 점검 범위 대조",
        "condition": "대상 또는 위험조건 불명확 시 보류"
       },
       {
        "hazard": "주변 누출 또는 유해 분위기",
        "measure": "접근 전 현장 감지·경보 및 출입 조건 확인",
        "condition": "이상 경보·누출 의심 시 접근 금지"
       }
      ]
     },
     {
      "name": "외부 점검",
      "items": [
       {
        "hazard": "회전체·고온 표면 접촉",
        "measure": "가드 외부에서 승인된 관찰 위치 유지",
        "condition": "접촉·가드 개방이 필요하면 작업 중지 후 별도 평가"
       },
       {
        "hazard": "비정상 진동·소음·누출",
        "measure": "서면 기준에 따라 외부 관찰 결과 기록",
        "condition": "이상 징후 시 안전거리 확보 및 현장 비상절차에 따라 보고"
       }
      ]
     },
     {
      "name": "점검 종료",
      "items": [
       {
        "hazard": "이상 상태 미인계·정상 판단 오인",
        "measure": "관찰 사실과 미확인 조건을 구분하여 기록",
        "condition": "이상 해소·운전 적합성은 적격 책임자가 별도 확인"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "작업 전: 펌프 태그 오인 및 임시 조작 상태 불명",
        "measure": "점검 대상 태그·운전 상태를 승인된 작업지시와 대조",
        "condition": "불일치 시 접근·점검 HOLD, 운전담당자에게 확인"
       },
       {
        "hazard": "작업 중: 소음·조도 부족으로 경보나 통로 위험 미인지",
        "measure": "통행로와 안전거리 확보, 충분한 조도와 전달 방법 확인",
        "condition": "확인되지 않은 경보 또는 접근 곤란 시 외관점검 중지"
       },
       {
        "hazard": "작업 후: 미세 누출 흔적 또는 이상 소음 후속 누락",
        "measure": "외관에서 확인한 이상을 상태·위치와 함께 운전담당자에게 인계",
        "condition": "원인 불명 시 점검결과 HOLD, 개방·분해하지 않고 별도 정비허가 요청"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "화학",
    "설비점검"
   ],
   "ancillaryTags": [
    "가스측정",
    "에너지격리",
    "보호구"
   ],
   "exactCombos": [
    [
     "화학"
    ],
    [
     "설비점검"
    ],
    [
     "화학",
     "설비점검"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "화학플랜트-순환펌프-외부점검",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016084977",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "industry-semiconductor",
   "title": "반도체 | 공정장비 정기 정비",
   "industry": "반도체",
   "workType": "설비점검",
   "summary": "가상 공정장비 챔버·부품 정비. 물질·잔류농도·에너지 격리 상태 미확인 시 HOLD, 장비별 SOP·SDS·허가 확인 후 승인된 정비인력만 수행.",
   "sourceName": "국가법령정보센터 산업안전보건기준에 관한 규칙 제92조 및 유해물질 관련 규정",
   "sourceUrl": "https://www.law.go.kr/lsLinkProc.do?joNo=009200&lsNm=산업안전보건기준에%20관한%20규칙&mode=11",
   "simple": {
    "phases": [
     {
      "name": "작업 전: 정비 인계·격리",
      "rawName": "작업 전: 정비 인계·격리",
      "items": [
       {
        "hazard": "전기·공압·진공 등 잔류에너지",
        "measure": "장비별 절차에 따른 모든 에너지원 식별 및 잠금·표지",
        "condition": "잔류에너지 해소와 무에너지 상태를 승인된 방법으로 검증"
       },
       {
        "hazard": "잔류 유해가스·화학물질 노출",
        "measure": "공정 물질과 SDS 확인 후 승인된 가스·약품 공급 차단",
        "condition": "승인 장비 절차로 잔류 가스·고체 반응물과 개방 시 반응/자연발화 가능성 검증 전 HOLD"
       }
      ]
     },
     {
      "name": "작업 중: 챔버 개방 및 부품 정비",
      "rawName": "작업 중: 챔버 개방 및 부품 정비",
      "items": [
       {
        "hazard": "잔류 약품·반응생성물 접촉·흡입·반응 위험",
        "measure": "잔류 위험 검증 및 승인된 배기·방호·물질별 적합한 보호구 유지",
        "condition": "잔류 이상·누출 경보 발생 시 작업 중지 및 비상절차 적용"
       },
       {
        "hazard": "무거운 부품 낙하·손 협착",
        "measure": "부품 중량과 중심을 검토하여 승인된 취급기구 사용",
        "condition": "지지 확인 후 분리하고 협착부 접근 제한"
       }
      ]
     },
     {
      "name": "작업 후: 조립·복구 인계",
      "rawName": "작업 후: 조립·복구 인계",
      "items": [
       {
        "hazard": "인터록 미복구 또는 누출 상태 재가동",
        "measure": "가드·인터록·배기 및 연결부 복구 상태를 승인 절차로 검증",
        "condition": "정비책임자와 운전담당자의 인계 승인 후 통제된 시운전"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "작업 전: 정비 인계·격리",
      "items": [
       {
        "hazard": "전기·공압·진공 등 잔류에너지",
        "measure": "장비별 절차에 따른 모든 에너지원 식별 및 잠금·표지",
        "condition": "잔류에너지 해소와 무에너지 상태를 승인된 방법으로 검증"
       },
       {
        "hazard": "잔류 유해가스·화학물질 노출",
        "measure": "공정 물질과 SDS 확인 후 승인된 가스·약품 공급 차단",
        "condition": "승인 장비 절차로 잔류 가스·고체 반응물과 개방 시 반응/자연발화 가능성 검증 전 HOLD"
       }
      ]
     },
     {
      "name": "작업 중: 챔버 개방 및 부품 정비",
      "items": [
       {
        "hazard": "잔류 약품·반응생성물 접촉·흡입·반응 위험",
        "measure": "잔류 위험 검증 및 승인된 배기·방호·물질별 적합한 보호구 유지",
        "condition": "잔류 이상·누출 경보 발생 시 작업 중지 및 비상절차 적용"
       },
       {
        "hazard": "무거운 부품 낙하·손 협착",
        "measure": "부품 중량과 중심을 검토하여 승인된 취급기구 사용",
        "condition": "지지 확인 후 분리하고 협착부 접근 제한"
       }
      ]
     },
     {
      "name": "작업 후: 조립·복구 인계",
      "items": [
       {
        "hazard": "인터록 미복구 또는 누출 상태 재가동",
        "measure": "가드·인터록·배기 및 연결부 복구 상태를 승인 절차로 검증",
        "condition": "정비책임자와 운전담당자의 인계 승인 후 통제된 시운전"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "작업 전: 반대편 공정장비·공용 공급라인 정비 간섭",
        "measure": "공용 배기·약품·가스 계통 및 인접 설비 운전조건 확인",
        "condition": "격리 경계 불확실 시 정비 시작 HOLD"
       },
       {
        "hazard": "작업 중: 장비 내 뜨거운 표면·잔류 반응물 접촉",
        "measure": "장비별 냉각·잔류물 확인 절차 준수",
        "condition": "안전한 상태 검증 전 접촉하지 않고 이상 시 작업 중지"
       },
       {
        "hazard": "작업 후: 가스감지기·배기 이상 상태에서 정상 운전 전환",
        "measure": "감지기·배기 기능을 승인된 방법으로 확인",
        "condition": "기능 확인 실패 시 정상 운전 HOLD·전문 담당자 인계"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "반도체",
    "설비점검"
   ],
   "ancillaryTags": [
    "에너지격리",
    "가스측정",
    "환기",
    "보호구"
   ],
   "exactCombos": [
    [
     "반도체"
    ],
    [
     "설비점검"
    ],
    [
     "반도체",
     "설비점검"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "반도체-공정장비-정기정비",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016071352",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  },
  {
   "id": "industry-fiber",
   "title": "화학섬유 | 가상 방사·권취기 정비",
   "industry": "화학섬유",
   "workType": "설비점검",
   "summary": "특정 회사와 무관한 합성 사례. 회전부·잔류장력·열원·사용물질 미확인 시 HOLD, 현장 절차와 책임자 승인 필수.",
   "sourceName": "국가법령정보센터 산업안전보건기준에 관한 규칙 제92조",
   "sourceUrl": "https://www.law.go.kr/lsLinkProc.do?joNo=009200&lsNm=산업안전보건기준에%20관한%20규칙&mode=11",
   "simple": {
    "phases": [
     {
      "name": "작업 전: 설비 정지 및 정비 인계",
      "rawName": "작업 전: 설비 정지 및 정비 인계",
      "items": [
       {
        "hazard": "자동 재기동·회전체 말림",
        "measure": "운전 정지 후 전기·공압 등 에너지원 잠금·표지 실시",
        "condition": "회전체 정지와 무에너지 상태를 승인된 절차로 검증"
       },
       {
        "hazard": "잔류 장력·열에너지에 의한 반동·화상",
        "measure": "장비 SOP에 따라 장력 및 저장에너지 안전 해소",
        "condition": "온도·잔류 장력 확인 전 접근 금지"
       }
      ]
     },
     {
      "name": "작업 중: 정지 상태 롤러·권취부 정비",
      "rawName": "작업 중: 정지 상태 롤러·권취부 정비",
      "items": [
       {
        "hazard": "롤러 사이 협착·손 베임",
        "measure": "정지·격리 상태 유지 및 가동 중 청소 금지",
        "condition": "전용 도구와 작업별 적합한 보호구 사용"
       },
       {
        "hazard": "섬유 찌꺼기·세정제 노출 및 조건부 가연성 분진·화재 위험",
        "measure": "실제 사용 물질·분진의 가연성 및 정전기 위험 평가 후 승인된 세정 및 점화원 통제 적용",
        "condition": "적합한 환기·점화원 관리 및 잔재물 안전 수거"
       }
      ]
     },
     {
      "name": "작업 후: 방호 복구 및 인계",
      "rawName": "작업 후: 방호 복구 및 인계",
      "items": [
       {
        "hazard": "방호장치 제거 상태 재기동",
        "measure": "가드·인터록 복구와 공구·인원 철수 확인",
        "condition": "현장 책임자의 재가동 승인 후 통제된 시운전"
       }
      ]
     }
    ]
   },
   "detailed": {
    "phases": [
     {
      "name": "작업 전: 설비 정지 및 정비 인계",
      "items": [
       {
        "hazard": "자동 재기동·회전체 말림",
        "measure": "운전 정지 후 전기·공압 등 에너지원 잠금·표지 실시",
        "condition": "회전체 정지와 무에너지 상태를 승인된 절차로 검증"
       },
       {
        "hazard": "잔류 장력·열에너지에 의한 반동·화상",
        "measure": "장비 SOP에 따라 장력 및 저장에너지 안전 해소",
        "condition": "온도·잔류 장력 확인 전 접근 금지"
       }
      ]
     },
     {
      "name": "작업 중: 정지 상태 롤러·권취부 정비",
      "items": [
       {
        "hazard": "롤러 사이 협착·손 베임",
        "measure": "정지·격리 상태 유지 및 가동 중 청소 금지",
        "condition": "전용 도구와 작업별 적합한 보호구 사용"
       },
       {
        "hazard": "섬유 찌꺼기·세정제 노출 및 조건부 가연성 분진·화재 위험",
        "measure": "실제 사용 물질·분진의 가연성 및 정전기 위험 평가 후 승인된 세정 및 점화원 통제 적용",
        "condition": "적합한 환기·점화원 관리 및 잔재물 안전 수거"
       }
      ]
     },
     {
      "name": "작업 후: 방호 복구 및 인계",
      "items": [
       {
        "hazard": "방호장치 제거 상태 재기동",
        "measure": "가드·인터록 복구와 공구·인원 철수 확인",
        "condition": "현장 책임자의 재가동 승인 후 통제된 시운전"
       }
      ]
     },
     {
      "name": "상세 추가 — 현장 검토(HOLD)",
      "items": [
       {
        "hazard": "작업 전: 인접 설비와 공용 구동부 또는 작업구역의 간섭",
        "measure": "설비별 격리 경계와 인접 작업자의 접근 범위를 확인",
        "condition": "공용 구동부·작업 경계 미확인 시 HOLD"
       },
       {
        "hazard": "작업 중: 작업자의 불안정한 자세·중량 부품 수작업 취급",
        "measure": "적절한 작업발판과 장비별 취급보조구 사용",
        "condition": "불편 자세나 취급능력 초과 시 방법 재설계"
       },
       {
        "hazard": "작업 후: 섬유 잔재가 회전체 또는 구동부에 걸려 재기동 이상",
        "measure": "작업구역과 설비 내부 잔재를 격리 상태에서 확인·제거",
        "condition": "잔재·이물 및 방호 복구 확인 전 재기동 HOLD"
       }
      ]
     }
    ]
   },
   "origin": "A-B-C-source-data",
   "primaryTags": [
    "화학섬유",
    "설비점검"
   ],
   "ancillaryTags": [
    "에너지격리",
    "환기",
    "보호구"
   ],
   "exactCombos": [
    [
     "화학섬유"
    ],
    [
     "설비점검"
    ],
    [
     "화학섬유",
     "설비점검"
    ]
   ],
   "compoundHold": "",
   "fileLabel": "화학섬유-방사-권취기-정비",
   "version": "1.0",
   "revision": "R8",
   "date": "2026-12-24",
   "hold": "가상 참고용 — 현장 승인 아님(HOLD)",
   "sourceRef": "#8016071352",
   "counts": {
    "simpleHazards": 5,
    "detailedHazards": 8,
    "simplePhases": 3,
    "detailedPhases": 4,
    "simpleControls": 10,
    "detailedControls": 16
   }
  }
 ]
}; })(typeof window !== 'undefined' ? window : globalThis);
