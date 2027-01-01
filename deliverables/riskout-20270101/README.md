# 위험성평가 출력표 열 꼬임·평가 속도 진단 (2027-01-01)

제보: IMG_0420(빈도×강도 3×3 미리보기), IMG_0421(3단계 판단법 미리보기), IMG_0422(AI 분석 완료 23.1초 + 뒤로 알약 겹침)

## 1. 출력표 열이 뒤섞인 원인 (IMG_0420·IMG_0421)

- 증상은 **모바일(≤767px)에서만** 재현된다. PC(1280px)는 같은 데이터로 정상이었다(`screens/before_pc1280_freq_sev.png`).
- 원인: `css/components.css` 의 모바일 공통 표 규칙
  `@media (max-width:767px) { body[data-hb-page] main :where(table:not(.jsa-sheet):not(.ff-sheet)) { display:block } ... thead, tbody { display:table; min-width:520px } }`
  이 평가표(`table.ev-sheet`)를 제외하지 않았다.
  → 표가 `display:block` 이 되어 머리행(`thead`)과 본문(`tbody`)이 **서로 다른 표로 따로 배치**된다.
  → 머리행은 머리 글자 길이대로(빈도(가능성)·강도(중대성)가 넓게), 본문은 내용 길이대로(감소 대책이 넓게, 숫자·등급 칸은 낱글자 폭) 열 너비를 잡아 세로 경계가 어긋났다.
  → 그래서 감소 대책 문장이 `빈도(가능성)` 아래에, `3·2·6` 이 좁은 칸에 세로로, `보통` 이 `보/통` 으로 찍혔다.
  (표준 JSA 양식 `.jsa-sheet`·내 양식 `.ff-sheet` 는 2026-12-16 IMG_9873 때 이미 같은 이유로 제외돼 있었고, 12-17 에 추가된 평가표 `.ev-sheet`·`.ev-meta` 만 빠져 있었다.)
- 수정
  - `css/components.css`: 모바일 제외 목록에 `.ev-sheet`·`.ev-meta` 추가.
  - `jsa.html`: 모바일에서 `.ev-doc table.ev-sheet`, `#evalResultWrap table.ev-sheet`, `.ev-meta` 를 다시 `display:table; thead=table-header-group; tbody=table-row-group` 로 고정(components.css 캐시가 남아도 막히도록).
  - `jsa.html`: 점수·등급·구분 칸 `word-break:keep-all`(낱글자 중간 줄바꿈 금지).
  - `js/jsa-eval.js` `WIDTHS`: 구분 7→9%, 등급 6→6.5%, 강도 8→7.5%, 작업 16→15%, 위험요인 20→19%, 감소 대책 20→18%. → `3. 작업종료 후` 가 PC·모바일 모두 한 줄/자연 줄바꿈으로 표시.
- 전 평가 방식(빈도×강도 3×3·체크리스트·3단계·4M·잔여위험·회사기준·표준문서 열)에 대해 미리보기(=인쇄 PDF 와 같은 `docHtml`)와 Excel(`buildXlsxWorkbook`)의 머리행/데이터 셀 순서를 전수 대조 → 전부 일치.
- PR #89 법정 기록(실시·참여·공유·보존 3년 만료일)은 출력표 머리 정보 표에 그대로 유지됨을 확인.

## 2. "평가 시 느려" 23.1초의 원인 — 실측

| 측정 (2027-01-01, 같은 상세 프롬프트·스키마) | 결과 |
|---|---|
| Gemini 3.6-flash (detailed, 글만) | **28.34초** (정상 응답 5108자) · 재측정 **45초 타임아웃** |
| Gemini 3.5-flash-lite (detailed, 글만) | 6.01초 (3650자) |
| Groq qwen/qwen3.8-27b (detailed, 글만) | **4.19초** (입력 1612토큰 → 출력 1974토큰, 추론토큰 0) |
| Groq qwen/qwen3.8-27b (detailed, 720×960 JPEG 1장 포함) | **8.68초** (입력 3414토큰 → 출력 1550토큰, 추론토큰 0) |

- 상세 모드는 `HEDGE_MS 9000 × HEDGE_DETAILED_FACTOR 1.8 = 16.2초` 를 Gemini 응답 없이 기다린 뒤에야 Groq 을 띄운다. Gemini 3.6-flash 상세는 실측 28~45초로 이 안에 답하지 못하므로, 실제 흐름은 **16.2초 대기 + Groq 7~9초 = 23~25초** — 제보의 23.1초와 일치한다.
- Groq qwen3.8-27b 는 기본값에서 추론 토큰 0(응답에 `reasoning` 없음), `reasoning_effort:'low'` 일 때만 추론 토큰이 생긴다. 상세 프롬프트 글자 수는 system 2,214자 + prompt 271자 + JSON 안내 714자로 크지 않다 → **추론 토큰·프롬프트 비대가 원인이 아니다.**
- 화면의 `자동 전환(폴백): 발생 안 함` 은 서버 `fallbackOccurred`(내 AI 키→사이트 기본 AI 전환)만 표시한 값이라, 실제로 일어난 **병렬 대체(hedge, `hedged:true`)** 를 보여 주지 않았다 → "Groq에서 23.1초" 로 오해하게 됐다.
- 수정
  - `api/jsa-analyze.js`·`api/jsa-upgrade.js`: `HEDGE_DETAILED_FACTOR` 1.8 → 1.0 (상세도 9초에 Groq 병렬 시작). 실측 조건에서 먼저 채택되는 쪽은 그대로 Groq 이므로 결과는 같고 대기 7.2초가 줄어 상세 약 **17~18초**(글만 ~13초)로 예상. 되돌리려면 이 상수만 1.8.
  - `js/jsa.js`: 응답에 `hedged:true` 면 경로 줄에 `병렬 대체(헤지): 발생함` 표시. 분석 중 문구에 상세 10~25초·병렬 처리 안내.
- 이번에 수정하지 않은 것: Gemini 모델 순서(Gemini 우선은 품질 선택), `max_tokens`(상세 8192), Groq 무료 모델 목록.

## 3. 뒤로 알약 겹침 (IMG_0422)

- 플로팅 `‹ 뒤로`(#hbBackBar)는 좌측 하단 고정이다. `data-hb-fab-avoid` 가 붙은 요소가 알약 자리로 내려오면 알약을 숨기는 장치가 이미 있다(`js/shell.js`).
- `jsa.html` 의 「작업 여러 건을 한꺼번에 만들기 ↓」·「저장·출력으로 이동 ↓」 문단에 `data-hb-fab-avoid="1"` 추가. 390×844 실측에서 두 링크가 알약 자리에 오면 알약이 숨고 그 자리를 누르면 링크가 잡힌다(`tests/riskout_ui_overlap.py`).

## 4. 검증

- `tests/riskout_columns.py` — Python Playwright(Chromium)로 실제 CSS·`js/jsa-eval.js` 를 올려 390×844·1280×900 에서 7개 방식 × (헤더/열 수/행 그리드/좌표 일치/낱글자 줄바꿈/법정 기록) + Excel 열 대조. 수정 전 기준선(origin/main)에서는 모바일 7/7 + PC 잔여위험 1/1 실패, 수정 후 14/14 PASS.
- `tests/riskout_ui_overlap.py` — 2/2 PASS.
- `node tests/jsa-ai-budget.test.mjs` 28/28, `tests/jsa-upgrade-budget.test.mjs` 18/18, `tests/jsa-analyze-free-fallback.test.mjs` 78/78, `tests/free-model-allowlist-guard-20261231.test.mjs` 73/73, `tests/http400-retry-guard-20261231.test.mjs` 103/103 PASS (HSE_AI_PERSISTENT_LIMIT=offline-test-only).
- `tests/riskout_shots.py` 로 실제 `jsa.html`(외부 요청 차단) 화면 캡처 → `screens/compare_*.png`.
- 미확인: 실기기(iPhone) Safari 인쇄, Vercel Preview 배포 후 실서버 AI 호출 시간(운영 배포 금지 원칙).

## 5. 화면 증빙

- `screens/compare_mobile390_freq_sev.png` (좌 수정 전 · 우 수정 후)
- `screens/compare_mobile390_level3.png`
- `screens/compare_pc1280_freq_sev.png`
- `screens/after_mobile390_backpill_overlap.png`
