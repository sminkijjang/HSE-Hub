# PR #8 rebase 검증 증거 (2026-12-13)

PR #7(`19a4234`, `main` 병합) 이후 `feat/design-stage1-shell`을 최신 `main` 기준으로 rebase한 결과의 검증 기록입니다.
**Draft 유지 · `main` 병합·Production 배포 없음.**

## 1. 비교 대상 트리

| 트리 | 커밋 | 설명 |
|---|---|---|
| `main` | `19a4234` (PR #7 병합) | Production 현재 |
| `prerebase` | `54ca39d` | rebase 전 PR #8 HEAD |
| `rebased` | `90bc33c` | rebase 후 PR #8 HEAD (충돌 해결: `edu.html`·`jsa.html` 스크립트 캐시 버전 2곳) |

세 트리를 같은 조건의 로컬 정적 서버(`python3 -m http.server`)로 띄워 측정했습니다.
(로컬에는 `/api/*`·Supabase가 없어 네트워크 요청 실패가 동일하게 발생합니다. 아래 콘솔 오류는 **JS 예외·console.error만** 집계하고 네트워크 실패는 따로 분리했습니다.)

## 2. 충돌 해결 내역 (2곳, 모두 스크립트 캐시 버전 줄)

| 파일 | main(PR #7) | PR #8 | 해결 |
|---|---|---|---|
| `edu.html` | `js/edu.js?v=20261212-cc0-v3` | `js/edu.js?v=20261212-c6` | **`v=20261212-cc0-v3` 유지** + `js/shell.js?v=20261212-s3` 추가 |
| `jsa.html` | `doc-extract sri-a` · `jsa-pdf/pdfprint-e` · `jsa-p45 p45i` | `photodoc-a` · `p45h` | **main의 최신 버전 유지**(`jsa-pdf.js` 포함) + `js/shell.js?v=20261212-s3` 추가 |

공존 확인(코드):

- PR #7: `.img-wrap img { object-fit:contain; aspect-ratio:16/9 }` (edu·risk), `v=20261212-cc0-v3`, 캐시버스팅
- PR #8: `css/tokens.css`·`css/components.css`·`js/shell.js?v=20261212-s3`, `.hb-skip`(본문으로 바로가기), `<main id="mainWrap" tabindex="-1">`, `#btnEduRules`/`#btnEduRulesPlayer`, `[data-hb-role-badge]`, `[aria-current="page"]` 1개

## 3. 4페이지 × PC/모바일 — 가로 넘침·콘솔 오류 (`verify-summary.json`)

| 페이지 | 뷰포트 | HTTP | scrollW / clientW | 넘침 요소 | JS 오류 | 네트워크 실패(로컬 한정) |
|---|---|---|---|---|---|---|
| index.html | 1440×900 | 200 | 1440 / 1440 | 0 | 0 | 1 (`/api/*` 없음) |
| index.html | 390×844 | 200 | 390 / 390 | 0 | 0 | 1 |
| edu.html | 1440×900 | 200 | 1440 / 1440 | 0 | 0 | 0 |
| edu.html | 390×844 | 200 | 390 / 390 | 0 | 0 | 0 |
| risk.html | 1440×900 | 200 | 1440 / 1440 | 0 | 0 | 0 |
| risk.html | 390×844 | 200 | 390 / 390 | 0 | 0 | 0 |
| jsa.html | 1440×900 | 200 | 1440 / 1440 | 0 | 0 | 0 |
| jsa.html | 390×844 | 200 | 390 / 390 | 0 | 0 | 0 |

`main`도 같은 조건에서 JS 오류 0 → rebase가 새 콘솔 오류를 만들지 않았습니다.

## 4. PR #7 기능 공존 실측 (`photos`, `playerState`)

| 대상 | 화면 | object-fit | 박스(px) | 비율 | 원본 | 잘림 |
|---|---|---|---|---|---|---|
| edu 크레인 제9교시 `crane.webp` | 1440 | contain | 649×365 | 1.778 | 720×405 | 0 |
| edu 크레인 제9교시 `crane.webp` | 390 | contain | 371.3×208.8 | 1.778 | 720×405 | 0 |
| risk A-02 `law.webp` | 1440 / 390 | contain | 559×314.4 / 302×169.9 | 1.778 | 720×405 | 0 |
| risk A-02 `plant.webp` | 1440 / 390 | contain | 559×314.4 / 302×169.9 | 1.778 | 720×405 | 0 |

`edu_crane_L9_390.png`, `risk_a02_media_390.png` 참고.

## 5. 수강 규칙 버튼(모바일 390) 접근성

| 요소 | 위치 | 접근성 이름 | 크기 | 화면 안 | 동작 |
|---|---|---|---|---|---|
| `#btnEduRules` | 카탈로그(교육 목록) | **수강 규칙** (가시 텍스트) · `title="수강 규칙 설정 — 엄격/미리보기, 강사 목소리, 슬라이드 통과 기준"` | 89×31 | 예 (right=203 ≤ 390) | 클릭 → `#settingsModal` 열림, 제목 「수강 규칙 설정」, 선택값 `mode=preview`·`ttsvoice=hyunsu` |
| `#btnEduRulesPlayer` | 플레이어 상단 | **수강 규칙 설정** (`aria-label`) | 32×21 | 예 | 표시 확인 |

`rules_btn_390.png`, `rules_modal_390.png`, `rules_btn_1440.png`.

## 6. 본문 픽셀 비교 (`pixel-summary.json`, 임계값 14/255)

준비 절차: 모든 `img[loading=lazy]` → eager, 페이지 끝까지 스크롤, 모든 이미지 로드 대기, `document.fonts.ready`, transition/animation 제거 후 full-page 캡처. 세 트리 모두 깨진 이미지 0.

| 페이지 | rebased vs prerebase(54ca39d) | (헤더 120px 제외 본문) | rebased vs main(19a4234) | (본문) |
|---|---|---|---|---|
| index 1440 | 0.560% | 0.033% | 10.962% | 8.607% |
| edu 1440 | 7.594% | 7.716% | 48.141% | 47.587% |
| risk 1440 | **0.000%** | 0.000% | 20.283% | 14.709% |
| jsa 1440 | **0.000%** | 0.000% | 18.714% | 14.872% |
| index 390 | 0.826% | 0.840% | 23.779% | 24.178% |
| edu 390 | 11.890% | 11.965% | 9.756% | 9.297% |
| risk 390 | **0.043%** | 0.043% | 17.771% | 14.695% |
| jsa 390 | **0.000%** | 0.000% | 9.322% | 5.309% |

해석:

- **risk·jsa는 rebase 전과 픽셀 동일(0.000%)** — PR #7·PR #8 변경이 서로 간섭하지 않았습니다.
- **index 0.56%(본문 0.03%)** — 헤더 영역(캐시 버전·배지)만 다르고 본문은 동일.
- **edu 7.6%(1440)·11.9%(390)** — PR #7이 교체한 현장 사진 10장과 캡션 변경분. `diff_rebased_vs_prerebase_edu_1440.png`에서 빨간 영역이 교체된 사진 카드와 정확히 일치합니다(레이아웃 밀림 없음).
- **vs main 차이(9~48%)** — 디자인 1단계 공통 셸(헤더·내비·카드·푸터·타이포) 적용에 따른 **의도된 변화**.

## 7. 부가 확인 (a11y-skip-aria.json)

- 본문 바로가기(`.hb-skip`): 4페이지 × 2뷰포트 모두 첫 `Tab`에서 포커스·상단 노출, `Enter`로 `<main id="mainWrap" tabindex="-1">`에 포커스 이동.
- `aria-current="page"`는 모든 페이지 DOM에 **정확히 1개**. 390px에서는 접히는 「전체 메뉴」 안에 있어 기본 상태에서 숨김 → 메뉴를 열면 1개 노출(`aria-expanded=true`, `mobile_menu_index_390.png`). 중복 없음.

## 8. 남은 확인

- Vercel Preview(`hse-hub-git-feat-design-stage1-shell-hse-hub1.vercel.app`)는 **Deployment Protection(SSO)** 이 걸려 있어 외부에서 직접 열람할 수 없습니다. 배포 자체는 커밋 상태 **Vercel = success**로 Ready입니다. 위 검증은 해당 커밋과 동일한 트리를 로컬에서 실측한 결과입니다.
