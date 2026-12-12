# rev.7.1 전수 grep 감사

- 옛 순서 표현 잔존: **0건** (JSON·SVG·PPTX)
- 허용 목록 밖 조문 인용: **0건**
- 자리표시자(TBD·TODO·N/A·placeholder·미정·추후 기재·...): **0건**
- 이미지 캡션 '(교육용 이미지 · AI 생성)' 표기: **3/3**, '자체 제작 도해' 표기: **0건**
- 회전체 주변 '맨손' 표현(JSON·SVG·PPTX): **0건**
- 적용 사진 3장: onb-briefing 114812B, onb-estop 116766B, onb-ppe 154010B
- 검토자 값: 웹/PPTX 메타 `미지정 — 시범 교안 검토 후 확정`

## 검사 범위

- data/edu/common.json hire8.modules[0] 15장
- js/edu-svg.js onb-* 3종
- assets/edu/onboarding/onb-*.webp 3장(파일·해시)
- PPTX 17장 본문+노트
- 문서 4종(조문·표현만)

## 제외 범위(명시)

- git 이력·커밋 메시지·PR 본문 (저장소 파일 아님)
- docs/qa-evidence-onboarding-2026-12-13/ 아래 증거 원자료·감사 스크립트
- data/edu/common.json 의 hire8.modules[0] 밖 과정·모듈 (변경 없음은 semantic_diff.py로 증명)
- js/edu-svg.js 의 onb-* 외 공용 도해 (참고 집계만)
- node_modules·downloads·tmp·attachments·browser (빌드·임시 산출물)
- 문서 그룹의 '멈춤' 단어 집계 (감사 결과를 인용하는 자기참조 방지)
- 마크다운 강조(**·`) 제거 후 검사, 코드블록 안의 명령·경로는 조문 검사에서 제외

## json(제1교시 15장) — 텍스트 45개
- 옛 순서 표현: 0건 · '멈춤' 단어(비순서): 0건
- 인용 조문: 법 제52조 21회, 법 제29조 5회, 안전보건규칙 제92조 5회, 법 제114조 4회, 법 제36조 4회, 법 제31조 3회, 법 제33조 2회, 규칙 제92조 1회, 규칙 제95조 1회, 법 제6조 1회, 안전보건규칙 제95조 1회

## svg(onb 인라인 도해 3종 — 권리·의무/5단계/비상정지) — 텍스트 3개
- 옛 순서 표현: 0건 · '멈춤' 단어(비순서): 1건
- 인용 조문: 법 제52조 12회, 법 제6조 4회, 법 제114조 2회, 법 제29조 2회, 법 제36조 2회, 시행규칙 제26조 1회, 안전보건규칙 제92조 1회

## pptx(슬라이드17+노트17) — 텍스트 34개
- 옛 순서 표현: 0건 · '멈춤' 단어(비순서): 0건
- 인용 조문: 법 제52조 13회, 법 제29조 8회, 법 제114조 4회, 법 제31조 4회, 법 제36조 4회, 안전보건규칙 제92조 4회, 법 제33조 2회, 규칙 제92조 1회, 규칙 제95조 1회, 법 제6조 1회, 시행규칙 제26조 1회, 안전보건규칙 제95조 1회

## docs(보고서·미디어·후보·시각자료 문서) — 단어 집계 제외 — 텍스트 4개
- 조문·단어 집계에서 제외(참고용). 문서가 감사 결과를 인용하므로 자기참조를 막는다.

## 자리표시자
- 합계 0건 (json 0 · svg 0 · pptx 0 · docs 0)

## 확인 항목
- caption_total_image_slides: 3
- caption_with_own_diagram_label: 0/3
- caption_with_ai_label: 3/3건
- caption_with_own_diagram_label_count: 0
- pptx_own_diagram_mentions: 0
- pptx_ai_label_mentions: 5
- bare_hand_mentions_json_svg_pptx: 0
- photo_assets: 3장 (경로·바이트는 grep-audit.json)
- photo_assets_ok: True
- reviewer_pc_meta: 미지정 — 시범 교안 검토 후 확정
- reviewer_last_meta: 미지정 — 시범 교안 검토 후 확정
- reviewer_ok: True
- law_effective_2026_12_08: 2
- rule_amended_2026_12_02: 3
- case1_source_cbs: 3
- case2_source_kh: 6
- laws_go_kr: 2

## 판정 — PASS
