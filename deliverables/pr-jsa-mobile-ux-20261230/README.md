# HSE-Hub Draft PR — AI 위험성평가 모바일 실사용 UX·문구·순서·위험도 매트릭스 개선 (2026-12-30)

> **R3 (2026-12-30)**: 릴리 `#8211623878` 보완 — 4/5단계 등급에서도 이름 의미·점수 범위가 모순이면 중립색 + 등급 기준 확인 안내.
> `api/jsa-analyze.js` 무료 모델 변경분은 이 PR 에서 **분리(원복, `main` 과 diff 0)** — 별도 API 게이트 후속으로 넘겼습니다(§R3 참고).

민기님 아이폰 실기기 실사용 제보(`IMG_0351`~`IMG_0361`, 2026-12-30 13:12 KST) 5건 + 추가 요청 1건
(2026-12-30 13:19 KST "빈도강도는 위험도 매트릭스도 같이 볼수있어야할것 같은데…")을 반영한 오프라인 수정입니다.

- 범위: `0원 · 오프라인 · Draft PR 유지 · main 병합/운영 배포 금지 · 유료 API 0`
- 기준: `origin/main` `127803a` (PR #65 `046770f`·PR #75 포함)
- 변경 파일(R3 기준): `jsa.html`, `js/jsa.js`, `js/jsa-eval.js`, `tests/jsa-eval-formats-ux.test.mjs`(기대값 1줄 정합), `tests/jsa-mobile-ux-20261230.test.mjs`, `deliverables/pr-jsa-mobile-ux-20261230/` — **`api/jsa-analyze.js` 변경 없음(R3 분리, main 과 동일)**

## 반영 내용

1. **기법별 「JSA」 잔여 문구 동적화** (`jsa.html`, `js/jsa.js`, `js/jsa-eval.js`)
   - `생성 방식 선택` ①/② 이름·설명, 하단 안내, 분석 버튼(`작업별 위험성평가 N건 만들기`), `내 JSA 양식으로 출력`·`회사에서 쓰는 JSA 양식(...)`·`생성된 JSA 목록` 제목이
     JSA(기본)가 아닌 기법(`freq_sev`·`checklist`·`level3`·`fourm`·`custom`)에서는 **「위험성평가」**로 바뀝니다(`JSA.paintEvalWording` — `JSAEval.setKind` 가 매 전환마다 호출).
   - JSA 선택 시에는 기존 「JSA」 문구 그대로.
2. **화면 순서 개편 — ③ AI 분석 결과 → ④ 평가표 → ⑤ 표준 양식 미리보기·출력** (`jsa.html`, `js/jsa.js`)
   - `#evalResultCard`(평가표)를 미리보기 카드 **위**로 옮기고 번호를 4로, 미리보기 카드를 5로 바꿨습니다.
   - 미리보기 안내 `👆 고치는 곳은 위 「4. 평가표」입니다`, 평가표 하단 `아래 「표준 양식 미리보기」…`, 업그레이드 결과 버튼 `⑤ 표준 양식 미리보기` 정합.
3. **모바일 평가표 select 글자 크기** (`jsa.html` CSS)
   - 원인: `css/components.css` 의 `@media (max-width:1024px) select { font-size:16px !important }` 전역 규칙(iOS 입력 확대 방지)이 평가표 select 에도 적용 + `.ev-mob-sel{max-width:7.5rem}`.
   - 조치: `#evalResultWrap select.ev-mob-sel { font-size:13px !important; max-width:100%; height:2rem; padding:0 4px }`(모바일 카드), `#evalResultWrap select.ev-cell-sel { font-size:11px !important }`(태블릿 표).
   - 390px 실측: 「2 · 가끔 (1주일에 1회 정도)」가 잘리지 않고 들어감(텍스트 153px ≤ 선택상자 208px).
4. **위험도 `—` 누락 1건 — 원인: 의도된 「치명 위험」 보류** (`js/jsa-eval.js`)
   - `IMG_0361` 의 `3. 작업종료 후 · 화물 착지 완료 확인` 은 위험문에 `붕괴` 가 있어 `FATAL_EVAL_RE`(치명 위험)에 걸리고,
     빈도·강도가 AI 미평가 **기본값(2·2, 미확인)** 이라 2026-12-28 릴리 P0 규칙(`치명 위험 + 미확인 기본값 → 점수·등급 비움`, `evalIssue=fatal_unconfirmed`)이 작동한 상태입니다(버그 아님).
   - 카드 안에서 바로 이해되도록: 모바일 카드에 보류 안내(`⚠ 치명 위험 — 빈도·강도가 아직 현장 미확인 기본값이라 위험도·등급을 보류했습니다. 빈도·강도를 직접 고르거나 옆의 「기본값」 배지를 눌러 확인하면 규칙대로 계산됩니다.`) 표시,
     빈 등급 칸의 `기본값` 배지 제거(값 없는 칸에 배지가 붙어 오해), PC 표 score/grade 칸 title 에 같은 사유.
5. **무료 AI 폴백 개선 (`provider_failed` · 타임아웃)** (`api/jsa-analyze.js`)
   - OpenRouter 백업: 남은 시간을 **남은 무료 모델 수로 공평 배분** → 앞 모델이 응답 없이 끌어도 세 번째 무료 모델까지 시도(전: 28초×2가 예산을 다 써 3번째 모델은 `skipped:budget`).
   - Groq: 설정된 무료 비전 모델을 차례로 시도 + **일시 실패(타임아웃·transport·빈 응답·5xx) 같은 모델 1회 재시도**(429 한도는 재시도 안 함), 재시도는 Gemini 단계 종료 전 남은 시간 안에서만.
   - Gemini: 429·503 외 500·502·504 도 1회 재시도. 응답 형식 불량(unusable)이면 다음 모델로 가면서 Groq 도 함께 기동.
   - 전부 실패 시 응답에 `serverDetail`(시도 사유 요약, 300자) 기록 — 원인 추적용(키·본문 없음).
   - 가상 시계 실측: 기존 `tests/jsa-ai-budget.test.mjs` 28/28 통과 + 신규 케이스(3번째 무료 모델로 성공 87초·Groq 재시도 33초·429 재시도 없음·503 재시도 성공·serverDetail).
6. **위험도 매트릭스 (추가 요청)** (`js/jsa-eval.js`, `jsa.html`)
   - `freq_sev` 또는 빈도·강도 축이 있는 `custom` 에서 평가표 상단(`evalResultRule` 바로 아래)에 3×3 매트릭스: 세로=빈도(높은 값이 위), 가로=강도(1이 왼쪽),
     칸마다 점수·등급(등급별 초록/노랑/빨강)·현재 평가표의 위험 건수 배지(`N건`), 건수 있는 칸은 진한 테두리.
   - `render()` 마다 다시 그려 빈도·강도를 바꾸면 건수가 즉시 이동. checklist·level3·JSA 에서는 숨김.
   - 390px: 표가 카드 안에 꼭 맞음(312px ≤ 390px). 공통 모바일 표 규칙(`table{display:block}`, `thead,tbody{min-width:520px}`)을 매트릭스에서만 해제.

## 테스트 결과 (0원 · 오프라인 · 헤드리스 Chromium)

- 신규 `tests/jsa-mobile-ux-20261230.test.mjs` — **40/40 PASS**
  - 서버 폴백 6 · 390×844 모바일(순서·번호·매트릭스 9칸·건수·실시간 갱신·select 13px·잘림 없음·안내 문구) · 문구 동적화 · 치명 위험 보류 카드 · 1440 PC 매트릭스 · JSA 숨김
- 회귀:
  - `tests/jsa-ai-budget.test.mjs` **28/28** (HSE_AI_PERSISTENT_LIMIT=offline-test-only)
  - `tests/jsa-eval.test.mjs` **172/172**
  - `tests/jsa-eval-formats-ux.test.mjs` **366/366** (구간 분할 실행 합계: 51+40+81+101+93) — 2026-12-30 순서 개편에 맞춰 기대값 1줄(`위 「4. 평가표」`) 정합
  - `tests/jsa-r7-method-projection.test.mjs` **10/10**, `jsa-r8-coverage-formfit.test.mjs` **45/45**, `jsa-r9-unique-source-ids.test.mjs` **28/28**, `jsa-multi-hazards.test.mjs` **14/14**
  - 참고: `tests/jsa-batch.test.mjs` 는 29/30(개별 PDF 버튼 클릭 타임아웃) — 기준 main(`046770f`)에서도 동일하게 29/30 으로 실패(이번 변경과 무관).

## 스크린샷 (`screens/`)

- `mobile-390-freqsev-eval-matrix.png`, `mobile-390-freqsev-eval-matrix-viewport.png` — 390px 평가표 ④ + 매트릭스 + select 13px
- `mobile-390-freqsev-result.png` — 모바일 결과 화면(④ 평가표 → ⑤ 미리보기 순서)
- `mobile-390-wording-checklist-batchmode.png` — 체크리스트 선택 시 생성 방식 「위험성평가」
- `mobile-390-wording-freqsev-formfit.png` — 「내 위험성평가 양식으로 출력」
- `mobile-390-fatal-hold-cards.png` — 치명 위험 보류 안내 + 빈 등급 기본값 배지 제거
- `pc-1440-freqsev-eval-matrix.png` — PC 매트릭스 + 평가표 표
- `mobile-390-matrix-hold-note.png` — (R2) 확정 0건·보류 4건일 때 매트릭스 하단 보류·미확정 안내

---

## R2 보완 (2026-12-30 · 릴리 PR #76 독립 표적 실행 `#8210800780` · `MATRIX HOLD`)

릴리의 `#8210800780` 지적 2건(매트릭스 결함)과 `api/jsa-analyze.js` 표적 확인 요청을 오프라인으로 보완했습니다.
경계: `0원 · 오프라인 · Draft PR #76 유지 · main 병합/운영 배포 금지 · 유료 API/외부 실호출 0 · RELEASE HOLD`

### 결함 (1) 매트릭스 확정/보류 건수 분리 — `js/jsa-eval.js` `matrixHtml`·`matrixRowClass`
- 이전: `{freq:'2', sev:'2', score:'', grade:'', evalIssue:'fatal_unconfirmed'}` 같은 치명 위험 보류 행도 2·2 칸 「1건」 배지로 집계 → 평가표의 HOLD 와 상반되는 확정처럼 보임.
- 보완: 칸 배지(`N건`)에는 **확정(confirmed) 행만** 센다. 확정 = `score`·`grade`가 있고 `evalIssue`·`evalPending`·`scoreSource=pending` 없음, 미확인 기본값(`scoreSource=default`·`defaultFields`) 없음, 저장 `score`/`grade`가 규칙 계산(`evalScore`)과 같음.
- 확정에서 빠지는 행: ① 치명 위험·계산 보류(`evalIssue`=`fatal_unconfirmed`·`score_pending`·`scale_invalid`, `scoreSource=pending`) ② 미확인 기본값 초안(`scoreSource=default`) ③ 점수·등급 누락 ④ 수동점수·등급이 규칙 계산과 불일치 ⑤ 빈도·강도 미입력·척도 밖(위치 없음).
- 매트릭스 하단에 사유별 별도 안내: `⚠ 보류·미확정 N건은 확정 건수에서 제외 — 치명 위험·계산 보류 n건 · 미확인 기본값(초안) n건 · 점수·등급 누락 n건 · 수동점수·규칙 불일치 n건 · 빈도·강도 미입력·척도 밖 n건` (0건이면 안내 없음). 머리 안내도 `현재 평가표 확정 N건 위치 · 보류·미확정 M건 제외`.
- 셀 자체의 규칙 점수·등급·색은 그대로 유지(예: 2·2 칸은 4 · 보통 유지, 건수 배지·진한 테두리만 제외). 안전 게이트·점수/등급 계산·저장 데이터 변경 0.

### 결함 (2) 매트릭스 색상 기준 — `js/jsa-eval.js` `matrixGradeTone`·`gradeNameRank`
- 이전: `grades` 배열 인덱스로 초록/노랑/빨강을 정해 배열 순서가 뒤집히면 색도 뒤바뀜.
- 보완: ① 검증된 점수 범위(`gradeProblems` 통과·숫자 min/max 정렬: 낮은 범위=초록 `evmx-g0`, 3단계 가운데=노랑 `evmx-g1`, 높은 범위=빨강 `evmx-g2`)와 ② 등급 이름 의미(낮음/하/저·보통/중·높음/상/고 등)를 대조해 결정. 3단계 이하에서 이름 의미와 점수 범위 순위가 어긋나거나 기준에 문제가 있으면 **중립색 `evmx-g9`**. `data-evmx-tone` 속성(0/1/2/-1) 부가.
- 실측: `grades=[높음 7~9, 보통 4~6, 낮음 1~3]` 및 릴리 재현 `[높음 5~9, 보통 3~4, 낮음 1~2]` → 9점 높음=빨강 · 4점 보통=노랑 · 1점 낮음=초록. 이름과 범위가 어긋난 `[낮음 8~9, 높음 1~4]` → 중립색.
- CSS: `jsa.html` `.evmx-hold` 안내 스타일 추가(390px 넘침 없음 346px ≤ 358px).

### (3) `api/jsa-analyze.js` 표적 확인 (코드·합성 테스트 · 외부 실호출 0)
- **무료 모델 route 제한(기본 설정, env override 없음)** — 기본 호출 목록: Gemini `gemini-3.5-flash`·`gemini-3.6-flash`·`gemini-3.5-flash-lite`, Groq 비전 `qwen/qwen3.8-27b`, OpenRouter `nvidia/nemotron-3.5-super-vl:free`·`google/gemma-4-31b-it:free`·`google/gemma-4-26b-a4b-it:free`(모두 `:free`). 기본 설정에서는 목록 밖 제공자·모델 호출 0(합성 시험).
- **환경 override로 비무료 모델 지정 가능 — 코드에 무료 allowlist·`:free` 강제 없음** — `JSA_MODEL`(Gemini 목록 전체 교체), `JSA_GROQ_MODEL`, `JSA_OPENROUTER_MODEL`, `JSA_GROQ_TEXT_MODEL` 은 env 문자열을 그대로 모델로 호출한다. 합성 시험: `JSA_MODEL=gemini-3-pro-paid-synthetic` → 호출 모델이 그 이름 그대로(기본 무료 목록 미사용). **따라서 운영 환경변수에 override 가 없는지 명시 확인 전에는 「무료 모델만 호출」 단정 금지**(기본값 기준으로만 무료 목록).
- **재시도 횟수(합성)** — Gemini: 모델 3개 × 모델당 최대 1회 재시도(429/500/502/503/504) = 최대 6회. Groq: 모델 1개 × 일시 실패(타임아웃·transport·빈 응답·5xx) 1회 재시도 = 최대 2회, 429는 재시도 없음. OpenRouter: `:free` 3개 각 1회(재시도 없음). **최악 호출 상한 = 6+2+3 = 11회**(모두 무료 한도 내 호출 수).
- **timeout/429/503(합성·가상 시계)** — 전부 무응답: 200 `ai_failed` + 빈 뼈대 · 소요 **106.5초 ≤ 110초**(예산 `BUDGET_MS` 기본 110000, 최소 30000) · 호출 7회 ≤ 상한 11 · `serverDetail` 에 시도 사유. 429: Gemini 6회·Groq 1회·OpenRouter 3회. 503: Gemini 6회·Groq 2회. 기존 6건(OpenRouter 3번째 성공 87초·Groq 재시도 33초·429 무재시도·503 재시도 등)도 유지.
- **사용자 전송 동의 흐름** — ① `aiRoute='free'`: body 에 `userKey`+`fallbackToServer:true` 가 와도 개인 키를 쓰지 않고(무료 서버 키만) 어떤 요청에도 개인 키를 싣지 않음. ② `aiRoute='byok'`+키 없음: 무음 무료 전환 없이 `user_key_missing`·외부 호출 0. ③ `aiRoute='byok'`+실패+`fallbackToServer` 없음: `user_key_failed`·`fallbackOccurred=false`·서버 무료 체인 호출 0(개인 키 호출 1회만, 키는 헤더로만·본문/응답에 원문 없음). ④ `fallbackToServer:true` 명시 시에만 서버 무료 체인 전환 + `userKeyWarning`. ⑤ 고지: `jsa.html` 「AI 전송 안내 · 사진 저장 정책」·「내 AI 키를 연결한 경우에는 선택한 공급자(내 계정)로만 전송됩니다」 문구 유지, 클라이언트는 AI 경로 상태를 확인하지 못하면 자동 전환 없이 요청 중단.
- **최대 시간** — `module.exports.config = { maxDuration: 120 }` · `BUDGET_MS` 기본 110초. **API 코드 변경 없음**(확인·시험만 추가).
- 미확인(정직하게 남김): 기본 모델 이름들이 실제 제공자 무료 티어인지는 오프라인으로 확인 불가(운영 실호출 0) · 실제 iOS 확대 동작 미실측(전 라운드와 동일) · 운영 env 에 override 존재 여부 미확인.

### R2 테스트 결과 (0원 · 오프라인 · 헤드리스 Chromium · 가상 시계)
- `tests/jsa-mobile-ux-20261230.test.mjs` **78/78 PASS** (R1 40 → R2 78: API 표적 25건[1b] + 매트릭스 결함 표적 11건[5] + [2]/[3] 확정·보류 확인 2건 추가, 기존 40건 유지)
  - 실행: `HSE_AI_PERSISTENT_LIMIT=offline-test-only node tests/jsa-mobile-ux-20261230.test.mjs`
- `tests/jsa-eval.test.mjs` **172/172 PASS** (매트릭스 변경 회귀 — 전체 스위트 재반복 안 함)
- 스크린샷 8장(기존 7장 갱신 + `mobile-390-matrix-hold-note.png` 추가)

### R2 변경 파일
- `js/jsa-eval.js` (매트릭스 보류 분리·색상 기준), `jsa.html` (`.evmx-hold` CSS), `tests/jsa-mobile-ux-20261230.test.mjs`, `deliverables/pr-jsa-mobile-ux-20261230/` (README·result.json·스크린샷)
- `api/jsa-analyze.js` 변경 없음

---

## R3 보완 (2026-12-30 · 릴리 `#8211623878` `4+ GRADE RESIDUAL HOLD` · `api` 분리)

경계: `0원 · 오프라인 · Draft PR #76 유지 · main 병합/운영 배포 금지 · 유료 API/외부 실호출 0 · RELEASE HOLD`

### (1) 4/5단계 등급 모순 색상 — `js/jsa-eval.js` `matrixGradeConflict`·`matrixGradeOrder`·`matrixGradeRuleConflict`·`matrixGradeTone`
- 이전: `matrixGradeTone` 이 이름 의미와 점수 범위 순위의 모순을 `n <= 3` 일 때만 감지 → 4단계 이상 회사 맞춤 규칙 `[높음 1~2, 중상 3~4, 중하 5~6, 낮음 7~9]` 에서 9점 「낮음」이 초록(안심 색)·1점 「높음」이 빨강으로 칠해짐.
- 보완: 4단계 이상(`n >= 4`)에서도 **점수 범위 오름차순으로 놓았을 때 등급 이름 의미(낮음 0 < 보통 1 < 높음 2)가 뒤로 갈수록 낮아지거나**(예: 낮은 점수=높음·높은 점수=낮음), **가장 낮은 범위가 「높음」이거나 가장 높은 범위가 「낮음」이면** 모순으로 판정 → **모든 칸 중립색 `evmx-g9`** (`data-evmx-tone=-1`).
- 모순이면 매트릭스 아래 **등급 기준 확인 안내**(`.evmx-rulecheck[data-evmx-rulecheck="1"]`): `⚠ 등급 기준 확인 필요 — 등급 이름(높음·낮음)과 점수 범위 순서가 서로 맞지 않아 매트릭스 칸 색을 중립색으로 표시했습니다. 「등급 기준」에서 등급 이름과 점수 범위를 확인해 주세요. 이 칸의 점수·등급 글자는 규칙대로 계산한 값 그대로입니다.`
- 정상 4/5단계 오름차순 규칙(예: `[낮음 1~2, 중하 3~4, 중상 5~6, 높음 7~9]`, `[낮음 1~2, 보통 3~4, 높음 5~7, 매우높음 8~9]`, `[매우낮음 1~2, 낮음 3~4, 보통 5~6, 높음 7~8, 매우높음 9]`)은 **색 그대로 보존** — 모순 안내 없음. `n <= 3` 규칙(역순 3단계·2단계 모순)은 R2 그대로.
- **점수·등급 계산(`evalScore`)·확정 게이트·저장·출력 데이터 변경 0** — 표시 색과 안내만.
- CSS: `jsa.html` `.evmx-rulecheck` 추가.

### (2) `api/jsa-analyze.js` 분리 — PR #76 은 순수 프런트(매트릭스/UI)만
- PR #76 에서 `api/jsa-analyze.js` 를 `origin/main` 과 **동일하게 원복**(diff 0). 무료 모델 폴백 변경(OpenRouter 공평 배분·Groq 일시 실패 재시도·Gemini 5xx 재시도·`serverDetail`)은 **별도 API 게이트 후속 이슈/PR** 로 분리합니다.
- `tests/jsa-mobile-ux-20261230.test.mjs` 에서도 서버 API 직접 실행(Part 1·1b, 31건)을 제거 — 이 테스트 파일은 서버 API 를 실행하지 않습니다.
- 릴리 R2 확인대로 운영 env override 는 실제 호출/운영 env 확인 전까지 확정 불가한 별도 게이트입니다. (분리된 패치는 `work/hse-hub-pr76-r3/api-split-followup/` 에 보관)

### R3 테스트 결과 (0원 · 오프라인 · 헤드리스 Chromium)
- `tests/jsa-mobile-ux-20261230.test.mjs` **54/54 PASS** — [2] 16 · [3] 14 · [4] 6 · [5] 18(보류 분리 6 · 역순/불명확 3 · R3 4/5단계 모순·정상 6 + 390px 넘침 확인 2 + 콘솔 0 1)
- `tests/jsa-eval.test.mjs` **172/172 PASS** · `tests/jsa-ai-budget.test.mjs` **28/28 PASS**(원복된 main API 기준)
- R3 스크린샷: `screens/mobile-390-matrix-rulecheck.png` — 390px 매트릭스, 4단계 모순 규칙에서 9칸 중립색 + 등급 기준 확인 안내(넘침 346px ≤ 358px)

