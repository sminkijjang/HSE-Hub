# HSE-Hub Draft PR — AI 위험성평가 모바일 실사용 UX·문구·순서·폴백 개선 (2026-12-30)

민기님 아이폰 실기기 실사용 제보(`IMG_0351`~`IMG_0361`, 2026-12-30 13:12 KST) 5건 + 추가 요청 1건
(2026-12-30 13:19 KST "빈도강도는 위험도 매트릭스도 같이 볼수있어야할것 같은데…")을 반영한 오프라인 수정입니다.

- 범위: `0원 · 오프라인 · Draft PR 유지 · main 병합/운영 배포 금지 · 유료 API 0`
- 기준: `origin/main` `127803a` (PR #65 `046770f`·PR #75 포함)
- 변경 파일: `jsa.html`, `js/jsa.js`, `js/jsa-eval.js`, `api/jsa-analyze.js`, `tests/jsa-eval-formats-ux.test.mjs`(기대값 1줄 정합), `tests/jsa-mobile-ux-20261230.test.mjs`(신규 40건)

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
