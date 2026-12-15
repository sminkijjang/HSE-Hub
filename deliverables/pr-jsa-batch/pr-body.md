## 요약

`/jsa.html` ① 신규 JSA 작성에서 **한 번에 여러 건의 JSA**를 만들 수 있게 했습니다.

> "한번에 여러개 jsa를 생성가능한가? 사진 여러개, 혹은 파일에 여러가지 작업이나 jsa가 있는경우"
> "선택하는 버튼이나 다른 방법을 만들면 될것같은데 파일은 자동으로 공정별로 나누고"

- **사진 여러 장** → 「① 한 작업으로 통합(JSA 1건)」 / 「② 작업별 분리(사진마다 JSA 여러 건)」 선택 버튼 (사진 2장 이상일 때만, 1장이면 묻지 않음)
- **작업 목록 파일**(Excel·CSV·TXT·PDF·Word·HWPX) → AI가 **공정·작업별로 자동 분리** → 작업명·공정·개요·체크박스 카드 → 고른 항목만 **1건씩 순차 생성**(진행률 `1/N 완료`, 중지·이어서 생성)
- 문서에 작업이 **1개뿐**이면 목록 없이 기존처럼 1건으로 생성
- **📚 생성된 JSA 목록**에서 건 전환·편집·저장, **건별 PDF/Excel**, **일괄 인쇄(검토 완료 건만 · 한 파일 PDF)**

## 구현 메모

- 서버: 새 엔드포인트 없이 `api/jsa-analyze.js` 에 `mode:'split'` 만 추가 → **BYOK·레이트리밋·본문 가드·무료 3단 백업 구조 그대로**. 텍스트 전용(사진 미전송)이라 토큰이 작고, AI가 모두 실패해도 **규칙 기반 분리**로 항상 목록을 돌려줍니다.
- 화면: 배치 문서도 `docFromResult()` 한 함수에서 만들어 **PR #29(복수 위험요소·구분 병합·4번 칸 정렬·다중 페이지)** 와 편집·미리보기·PDF·Excel 경로가 100% 같습니다.
- 무료 AI 한도(분당 8회)는 **완화하지 않고** 클라이언트가 순차·간격으로 맞춥니다. 429를 만나면 `Retry-After` 만큼 기다렸다 재시도하고, 그래도 막히면 남은 항목을 「대기」로 남겨 이어서 만들 수 있습니다.
- 일괄 인쇄는 **검토 완료한 건만** 인쇄합니다(초안이 승인본처럼 찍히지 않게 하는 기존 출력 잠금 규칙 유지).

## 검증

| 테스트 | 결과 |
|---|---|
| `node tests/jsa-split.test.mjs` (신규 · API 25항목) | **25/25** |
| `node tests/jsa-batch.test.mjs` (신규 · 실제 브라우저 PC 1440×900 · 모바일 390×844 46항목) | **46/46** |
| `node tests/jsa-pdf.test.mjs` (기존 회귀) | **192/192** |
| `node tests/jsa-multi-hazards.test.mjs` | **14/14** |
| `node tests/security_hotfix_test.mjs` | **63 통과 / 0 실패** |
| `node tests/jsa-ai-budget.test.mjs` | **20/20** |

브라우저 테스트는 `/api/jsa-analyze` 만 스텁으로 바꿔 끼우고 **화면 코드 경로는 실제 코드**를 그대로 돌립니다(요청 본문·문서 생성·목록 전환·PDF/Excel 생성·인쇄본까지 실행). 모바일·PC 모두 **콘솔 오류 0건, 가로 넘침 0px**.

## 스크린샷

| 화면 | 파일 |
|---|---|
| 사진 3장 → 생성 방식 선택(② 선택) | `deliverables/pr-jsa-batch/pc-01-photo-mode-select.png` |
| 사진별 3건 완료 목록 | `deliverables/pr-jsa-batch/pc-02-results-list-3.png` |
| 목록 전환 후 편집·미리보기 | `deliverables/pr-jsa-batch/pc-03-result-switch-preview.png` |
| CSV → AI 자동 분리 카드 4개 | `deliverables/pr-jsa-batch/pc-04-file-split-cards.png` |
| 4건 순차 생성 완료 | `deliverables/pr-jsa-batch/pc-05-file-batch-done.png` |
| 모바일 생성 방식 선택 | `deliverables/pr-jsa-batch/mobile-01-photo-mode.png` |
| 모바일 생성된 JSA 목록 | `deliverables/pr-jsa-batch/mobile-02-results-tabs.png` |

문서: [`docs/jsa-batch.md`](../blob/feat/jsa-batch-multi/docs/jsa-batch.md)

## 범위

- **Draft** 입니다 — `main` 병합·Production 배포는 하지 않습니다. 열린 Draft PR #9·#11·#12·#21·#26 과 `backup/*` 는 건드리지 않았습니다.
- 기존 단건 흐름·저장/이력/유사 JSA/업그레이드 탭·PDF 생성기·승인 워크플로는 그대로입니다.
