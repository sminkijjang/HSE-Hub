## 무엇을 고쳤나 (Draft · 0원 · 병합·운영 배포 안 함)

민기님 제보 3건(IMG_0420·0421·0422)을 고친 초안입니다.

### 1. 위험성평가 출력표의 열이 뒤섞임 (IMG_0420 · 치명)

- **원인**: 모바일(≤767px)에서만 나는 문제였습니다. `css/components.css` 의 공통 모바일 표 규칙(`table:not(.jsa-sheet):not(.ff-sheet)` → `display:block`)이 평가표 `table.ev-sheet` 를 빼지 않아, 머리행과 본문 행이 **서로 다른 표로 따로 계산**됐습니다. 머리 글자 길이와 본문 내용 길이가 달라 세로선이 어긋나면서 감소 대책이 `빈도(가능성)` 아래로, `3·2·6` 은 좁은 칸에 세로로, `보통` 은 `보/통` 으로 찍혔습니다. (PC 는 정상)
- **수정**
  - `css/components.css`: 모바일 제외 목록에 `.ev-sheet`·`.ev-meta` 추가.
  - `jsa.html`: 모바일에서 `.ev-doc table.ev-sheet`·`#evalResultWrap table.ev-sheet`·`.ev-meta` 를 `display:table`(thead=table-header-group, tbody=table-row-group)로 고정. 점수·등급·구분 칸 `word-break:keep-all`.
  - `js/jsa-eval.js`: 열 너비 조정 — 구분 7→9%, 등급 6→6.5%, 강도 8→7.5%, 작업 16→15%, 위험요인 20→19%, 감소 대책 20→18% (`3. 작업종료 후`·`1. 작업전` 이 자연스럽게 표시).
- **전수 대조**: 빈도×강도 3×3 · 체크리스트 · 3단계 판단법 · 4M · 잔여위험 · 회사기준 · 표준문서 열(7종)의 미리보기(=인쇄 PDF 와 같은 표)와 Excel 머리행/데이터 순서 1:1 확인. PR #89 법정 기록(실시·참여·공유·보존 3년)은 그대로 유지.

### 2. "평가 시 느려" 23.1초 — 원인은 Groq 이 아니라 상세 모드의 16.2초 대기였음

같은 상세 프롬프트로 2027-01-01 실측:

| 대상 | 시간 |
|---|---|
| Gemini 3.6-flash (상세, 글만) | 28.34초 · 재측정 45초 타임아웃 |
| Gemini 3.5-flash-lite (상세, 글만) | 6.01초 |
| Groq qwen/qwen3.8-27b (상세, 글만) | 4.19초 (입력 1612 → 출력 1974토큰, 추론토큰 0) |
| Groq qwen/qwen3.8-27b (상세, 720×960 사진 1장) | 8.68초 (입력 3414 → 출력 1550토큰, 추론토큰 0) |

- 상세 모드는 `9초 × 1.8 = 16.2초` 를 Gemini 응답 없이 기다린 뒤 Groq 을 띄웁니다. Gemini 3.6-flash 상세가 28~45초로 그 안에 못 오기 때문에 실제 흐름은 **16.2초 대기 + Groq 7~9초 = 23.1초** — 제보와 정확히 맞습니다.
- qwen3.8-27b 는 기본에서 추론 토큰을 내지 않고(`reasoning_effort:'low'` 일 때만 생김), 프롬프트도 크지 않습니다(약 3,200자). → 추론 토큰·프롬프트 과다가 원인이 아닙니다.
- 화면의 `자동 전환(폴백): 발생 안 함` 은 '내 키 → 서버 기본 AI' 전환만 본 값이라, 실제로 일어난 **병렬 대체(hedge, `hedged:true`)** 를 보여 주지 않았습니다.
- **수정**
  - `api/jsa-analyze.js`·`api/jsa-upgrade.js`: `HEDGE_DETAILED_FACTOR` 1.8 → 1.0(상세도 9초에 Groq 병렬 시작). 실측 조건에서 먼저 채택되는 쪽이 Groq 그대로라 결과는 같고 대기 7.2초가 줄어 상세 약 17~18초 예상. 되돌리려면 이 상수만 1.8.
  - `js/jsa.js`: `hedged:true` 이면 경로 줄에 `병렬 대체(헤지): 발생함` 표시, 분석 중 문구에 상세 10~25초·병렬 처리 안내.

### 3. 뒤로 알약이 「저장·출력으로 이동 ↓」 를 덮음 (IMG_0422 좌하단)

- `jsa.html` 의 「작업 여러 건을 한꺼번에 만들기 ↓」·「저장·출력으로 이동 ↓」 문단에 `data-hb-fab-avoid="1"` 추가(알약 자리로 내려오면 알약이 숨는 기존 장치). 390×844 실측에서 알약이 숨고 링크가 눌리는 것 확인.

### 검증

- `python3 tests/riskout_columns.py` — 390×844·1280×900, 7개 방식 × (헤더/열 수/행 그리드/헤더-셀 좌표 ±2.5px/낱글자 줄바꿈/법정 기록) + Excel 열 대조 → **14/14 PASS** (수정 전 origin/main 기준선: 모바일 7/7 + PC 잔여위험 1/1 FAIL)
- `python3 tests/riskout_ui_overlap.py` → **2/2 PASS**
- `node tests/jsa-ai-budget.test.mjs` 28/28 · `tests/jsa-upgrade-budget.test.mjs` 18/18 · `tests/jsa-analyze-free-fallback.test.mjs` 78/78 · `tests/free-model-allowlist-guard-20261231.test.mjs` 73/73 · `tests/http400-retry-guard-20261231.test.mjs` 103/103 PASS (`HSE_AI_PERSISTENT_LIMIT=offline-test-only`)
- 스크린샷: `deliverables/riskout-20270101/screens/compare_*.png`, `after_mobile390_backpill_overlap.png`

### 충돌 주의

- 열린 PR #79가 `jsa.html` 의 `js/jsa.js?v=` 한 줄과 `js/jsa.js` 일부(계정 격리, 4991행 이후)를 바꿉니다. 이 PR은 `jsa.html` 1670행 버전 문자열 한 줄과 `js/jsa.js` 1666·1899행 부근만 건드립니다. 병합 시 버전 문자열 한 줄만 최신 값으로 맞추면 됩니다.

### 미확인

- 실기기(iPhone) Safari 인쇄·미리보기, Vercel Preview 배포 후 실서버 AI 응답 시간(운영 배포 안 함), 실제 제보 사진으로의 재측정(실측은 글 프롬프트 + 합성 720×960 JPEG 로 진행).
- 실측에 쓴 무료 한도: Groq 요청 5회 내외, Gemini 2회(모두 무료 티어, 결제 0원).

### Preview

- Vercel: https://hse-hub-git-pickle-risk-output-columns-speed-20270101-hse-hub1.vercel.app (Draft 빌드 완료 · Vercel 로그인 보호)
- Cloudflare Pages: https://pickle-risk-output-columns-s.hse-hub-3zv.pages.dev/jsa (정적 자산 확인용 · `/api/*` 미동작)
- 첫 푸시(30abe9e)는 Vercel 이 "Ignored Build Step" 으로 건너뛰어 빈 커밋(2d52639)으로 다시 띄웠습니다. 코드 내용은 30abe9e 와 같습니다.
