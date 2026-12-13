# 디자인 2단계 — 단계별 백업·롤백 절차

- 브랜치: `feat/design-stage2` (기준 `main` `1313ed4`, PR #8·#10·#13 반영 상태)
- **main 병합·Production 배포·DB 변경: 하지 않음** (Song 승인 전 금지 조건)
- 데이터(`data/hseData.json`·Supabase) **변경 없음** — 화면(CSS/HTML/JS)만 바꿨습니다. 그래서 롤백은 코드 되돌리기만으로 끝납니다.

## 1. 브랜치 지도

| 브랜치 | 시점 | 내용 |
|---|---|---|
| `backup/pre-design-stage2-1313ed4` | `1313ed4` (main) | 작업 시작 전 원본 스냅샷 |
| `feat/design-stage2` `215af06` | Step 1 | 포털 홈 히어로·오늘의 브리핑(7/30일)·빠른 진입 |
| `backup/design-s2-step1-home` | `215af06` | Step 1 백업 |
| `feat/design-stage2` `e9f5701` | Step 2 | 브리핑 taxonomyV3 — 4분류·시행 예정 필터·카드·페이지네이션(5/10/20) |
| `backup/design-s2-step2-briefing` | `e9f5701` | Step 2 백업 |
| `feat/design-stage2` `43b27ff` | Step 3 | 플로팅 HSE AI 패널 4페이지 통일(맥락·3모드·포커스 트랩) |
| `backup/design-s2-step3-ai` | `43b27ff` | Step 3 백업 |
| `feat/design-stage2` `ea5e058` | Step 4 | 하위 페이지(edu·risk·jsa) 카드·표·버튼·폼·배지·상태 통일 |
| `backup/design-s2-step4-subpages` | `ea5e058` | Step 4 백업 |
| `feat/design-stage2` `1fd2520` | Step 5 | 모바일 화면 분리 — 홈/목록 전환(`data-hb-mode`)·빠른 탭 바(`#hbMtab`)·중복 제거 |
| `backup/design-s2-step5-mobile-ux` | `1fd2520` | Step 5 백업 |
| `feat/design-stage2` (Step 6 커밋) | Step 6 | muse 「HSE-Hub 예시 페이지」 반영 — 헤더 1줄(검색창 제거)·히어로+오늘의 브리핑 통합 배너·브리핑 카드 3열(출처/기준일/영향/조치)·핵심 기능·업무관련 툴·이어서 하기·작업공간 화면·딥틸 HSE AI 버튼 |
| `backup/design-s2-step6-muse-ui` | Step 6 커밋 | Step 6 백업 |
| `feat/design-stage2` `236c9a6` | Step 7 | 모바일 상단 3아이콘 바(법률검토·안전환경교육▾·업무관련 툴▾)·헤더 정리 |
| `backup/design-s2-step7-muse-mobile` | `236c9a6` | Step 7 백업 |
| `feat/design-stage2` (Step 8 커밋) | Step 8 | 중복 줄·메뉴 정리(브리핑 머리 건수 줄·모바일 업무관련 툴 ▾ 중복 제거·홈 툴 한 줄) + `← 뒤로` 버튼·`pushState`/`popstate` 뒤로가기 |
| `backup/design-s2-step8-dedup-back` | Step 8 커밋 | Step 8 백업 |

## 2. 되돌리기 — 어느 한 단계만

```bash
# 예: Step 3 직후 상태로 화면을 되돌린다
git checkout feat/design-stage2
git reset --hard backup/design-s2-step3-ai     # 로컬 브랜치를 그 시점으로
git push --force-with-lease origin feat/design-stage2

# 예: Step 2 까지만 남기고 Step 3·4 를 취소
git revert --no-commit 43b27ff..ea5e058 && git commit -m "revert: 디자인 2단계 Step 3·4 취소"
```

- 원격 브랜치만 되돌릴 때: `git push --force-with-lease origin backup/design-s2-step3-ai:feat/design-stage2`
- **Production 은 건드리지 않습니다.** Preview 는 브랜치를 되돌리면 다음 배포에서 그 상태로 다시 만들어집니다.

## 3. 전부 취소 (2단계 이전으로)

```bash
git checkout main && git reset --hard backup/pre-design-stage2-1313ed4   # 로컬 main 확인용
# 원격 feat 브랜치 폐기
git push origin --delete feat/design-stage2
```

`main` 은 처음부터 바뀌지 않았으므로 **Production 사이트는 이 작업의 영향을 받지 않았습니다.** 2단계를 적용하지 않으려면 Draft PR 을 닫고 브랜치만 지우면 됩니다.

## 4. 단계별 변경 파일

| 단계 | 파일 | 되돌릴 때 주의 |
|---|---|---|
| 1 | `index.html`, `css/components.css`, `settings.js`, `admin.js` | 관리자 스위치 `layout.showToday`(기본 표시)가 새 요약을 켜고 끕니다. `showKpi` 는 예전 KPI 카드용 값으로 남아 있습니다. |
| 2 | `index.html`, `css/components.css`, `settings.js`, `board.js` | `briefing.taxonomyV3` 값은 화면 코드가 읽습니다(기본 true). 데이터의 `section`·`effectiveFrom` 필드는 그대로 두어도 구 화면이 무시합니다. |
| 3 | `agent.js`, `js/shell.js`, `edu.html`, `risk.html`, `jsa.html`, `css/components.css` | `agent.js` 로드 줄을 빼면 AI 패널만 사라지고 나머지 화면은 그대로입니다. |
| 4 | `css/components.css`(+4페이지 CSS 버전) | CSS 한 파일만 되돌리면 됩니다. HTML 구조 변경 없음. |
| 5 | `index.html`, `css/components.css`, `edu·risk·jsa.html`(버전 문자열만) | `html[data-hb-mode]` 속성과 `#hbMtab` 마크업·`HU.home()` 이 함께 빠져야 합니다. CSS 만 되돌리면 탭 바가 화면에 남습니다. |
| 6 | `index.html`, `css/portal.css`(신규), `css/components.css`(HSE AI 버튼 색), `agent.js`(버튼 아이콘), `edu·risk·jsa.html`(CSS·JS 버전 문자열만) | `css/portal.css` 링크를 빼면 첫 화면이 옛 `hb-*` 모양으로 돌아갑니다(마크업은 `mx-*` 클래스라 일부 정렬이 흐트러질 수 있어, 되돌릴 때는 `index.html` 도 함께 되돌리세요). 탭 바(`nav#tabNav`)는 Step 6 에서 없앴으므로 되돌리면 함께 살아납니다. |

- CSS 캐시 버전(`components.css?v=20261214-s17`, `agent.js?v=20261214-s3`, `portal.css?v=20261214-muse1`)은 파일을 되돌릴 때 함께 내리세요. 올리기만 하면 브라우저 캐시가 갱신됩니다.
- Step 6 은 Tailwind 재빌드가 **필요 없습니다**: 새 화면은 전부 `css/portal.css` 의 `mx-*` 클래스로 만들었고 `css/tailwind-built.css` 는 그대로입니다.

## 5. Step 6 — muse 예시 페이지 반영에서 지킨 것

- **실데이터 100%**: 히어로 「오늘의 브리핑」 2×2 숫자(`kpiBrief`·`kpiLessons`·`kpiChecks`·`kpiNext`)와 TOP 3 는 `data/hseData.json`(브리핑 114건)에서 계산합니다. 카드의 출처/기준일/사업장 영향/다음 조치는 `source.label`·`date`/`effectiveFrom`·`target`·`action` 실필드입니다.
- **기능 보존**: 시행 예정·주제 필터, 페이지네이션(5/10/20), 상세 모달, 원문 링크, 실시간 동기화, D-Day, 관리자 모드(코드 입력), 게시판 인증, `jsa-p45.js?v=20261213-hedge2` 는 손대지 않았습니다.
- **관리자 스위치**: `layout.showToday` 는 지금도 `#kpiSection`(히어로 안 「오늘의 브리핑」)을 켜고 끕니다.
- **브랜드 글자**: 예시 페이지의 `HSE-Hub` 대신 관리자 설정값(`siteTitle`/`siteSubtitle`)을 그대로 씁니다 — 지금 값은 「K-HSE Insight Hub」입니다.
- **이어서 하기**: 이 브라우저(`localStorage` `hsehub.recentWorks.v1`)에만 쌓입니다. 서버 전송 없음.
- **모바일**: `<768px` 빠른 탭 바 유지, 탭을 고르면 히어로를 감춤(`data-hb-mode=section`), 320·360·390·768·1440px 가로 넘침 0px.
- Tailwind 재빌드는 **필요 없습니다**: 새 UI 는 전부 `hb-*` 클래스로 만들었고 `css/tailwind-built.css` 는 바꾸지 않았습니다. CDN 차단(`allcdn`) 상태에서도 4페이지 모두 가로 넘침 0·JS 오류 0 으로 확인했습니다.

## 6. 검증 기록 (로컬 정적 서버 + Chromium)

| 뷰포트 | 4페이지 가로 넘침 | JS 콘솔 오류 | 포커스 링 |
|---|---|---|---|
| 320×568 · 360×800 · 390×844 · 844×390 · 768×1024 · 1440×900 | **0px** (24조합) | 0 (로컬 `/api/live-news` 404 제외) | `outline: solid 3px` |

### Step 6 재검증 (2026-12-14)

| 뷰포트 | 가로 넘침 | 콘솔 오류 | 브리핑 카드 열 | 확인한 전환 |
|---|---|---|---|---|
| 320 · 360 · 390 | **0px** | 0 (`/api/live-news` 404 제외) | 1열 | 홈↔목록(히어로 감춤), 필터 2×2(320) |
| 768 | **0px** | 0 | 2열 | 히어로 1단 |
| 1440 | **0px** | 0 | 3열 (394.7px × 3) | 법령·화학·계산기·게시판·사고사례·최근사고 탭, 작업공간, 관리자 코드창, 카드 「HSE AI에게 묻기」, 검색 1건, 페이지당 20개 |

- `tests/portal_ui_check.py` 로 자동 측정(넘침·콘솔·주요 전환), `tests/portal_shots.py` 로 스크린샷.

- 브리핑 칩: 전체 114 / 법령·고시 개정 17 / 주요 사고 11 / HSE 뉴스 86, 시행 예정 19(D-7 2·D-30 11) — 칩 숫자와 목록 건수 일치.
- 주요 사고: 사건 카드 23건(브리핑 후속 11건 포함).
- HSE AI 패널: 4페이지 모두 뷰포트 안(모바일 좌우 8px·아래 8px, PC 우 20px·아래 88px), Esc 닫기, 닫기 62×44, Tab 25회 연속 포커스가 패널 안에 머묾.
- 기존 테스트: `security_hotfix_test.mjs` 63/63, `jsa-ai-budget.test.mjs` 20/20, `jsa-upgrade-budget.test.mjs` 10/10 통과.

## 7. Step 8 — 중복 줄·메뉴 정리 + 뒤로가기 (2026-12-14)

사용자가 아이폰 화면(IMG_9748·IMG_9749)으로 짚은 중복 2건과 뒤로가기 요청을 그대로 반영했습니다.

| 바꾼 것 | 파일 | 되돌릴 때 |
|---|---|---|
| 브리핑 머리의 `총 N건 · 출처·기준일…` 줄, `법령 개정 154건 · 전체 154건 / 검색 결과 17건` 오표시 줄 제거 → 제목 + 필터 칩 + 시행 예정/주제 필터 + 페이지네이션만 | `index.html`(`#briefingTotal`·`#briefingScope`·`#visibleCount`·`.mx-filter-meta` 삭제) | 마크업을 되살리면 `renderCategories()` 의 `briefingScope` 블록도 함께 되살려야 합니다(지금은 삭제). |
| 실시간 동기화 띠 — 모바일에서 두 줄로 부풀던 것을 한 줄로, 새로고침은 아이콘만 | `index.html`, `css/portal.css` | `#liveBar .live-btn-label` 규칙과 `flex-wrap` 클래스만 되돌리면 됩니다. |
| 모바일 `업무관련 툴 ▾` — 중복이던 `브리핑`·`최근 사고` 제거, 업무 도구 5종 + `소통·게시판` + `내 계정` 으로 정리 | `index.html`(`#mxSubToolsBar`) | `#mxSubToolsBar` 마크업만 되돌리면 됩니다(데스크톱 `#mxSubTools` 는 그대로). |
| 홈 아래 `업무관련 툴` 3장 카드 → 한 줄 칩(`.mx-toolrow`/`.mx-toolchip`) | `index.html`, `css/portal.css` | 카드 마크업과 `.mx-tools` 규칙이 남아 있어 되돌리기 쉽습니다. |
| `← 뒤로` 버튼 + `pushState`/`popstate` — 탭 이동은 히스토리에 쌓고, 뒤로는 AI 패널 → 상세 모달 → 이전 화면 → 홈 순서 | `index.html`(`HU.back`·`pushNav`·`onPopState`·`paintBackBar`), `js/shell.js`(`initBackBar` — edu·jsa·risk), `css/portal.css`, `css/components.css` | `js/shell.js` 의 `initBackBar` 호출만 빼면 하위 페이지 뒤로 버튼이 사라집니다. 첫 화면은 `HU.back` 이 없으면 `#hbBackBar` 의 `onclick` 이 오류를 냅니다 — 마크업과 함께 되돌리세요. |

- **데이터·DB·Supabase 변경 없음** — 화면(CSS/HTML/JS)만 바꿨습니다.
- CSS·JS 캐시 버전: `css/components.css?v=20261214-s18`, `css/portal.css?v=20261214-s8`, `js/shell.js?v=20261214-s8` (4페이지 공통).

### Step 8 실측 (`tests/pr14_step8_check.py`)

| 뷰포트 | 가로 넘침 | JS 오류 | 중복 줄 제거 | 업무관련 툴 ▾ 중복 | `← 뒤로` 노출 | `page.go_back()` |
|---|---|---|---|---|---|---|
| 390×844 | **0px** | 0 (`/api/live-news` 404 제외) | 확인 | 브리핑·최근 사고 없음 | 법령·사고·사례·계산기·게시판·작업공간·모바일 목록 | 홈 복귀(히어로·뒤로 버튼 숨김) |
| 1440×900 | **0px** | 0 | 확인 | — | 같은 7곳 | 홈 복귀 |

- 상세 모달은 열 때 히스토리 항목을 하나 쌓아 브라우저 뒤로가기로 닫힙니다. AI 패널은 뒤로가기·`← 뒤로` 어느 쪽으로도 닫힙니다.
- 하위 페이지(edu·jsa·risk)는 본문 맨 위 `← 뒤로` 1개. 같은 사이트에서 들어왔으면 문서 히스토리로, 새 탭·직접 링크면 `index.html` 로 갑니다.
- 연속 뒤로: 계산기 → 사례 → 최근 사고 → 법령 → 홈(모바일은 히어로까지) 순서로 한 단계씩 돌아가고, 더 갈 곳이 없으면 홈으로 떨어집니다(무한 루프 없음).
- 스크린샷: `deliverables/pr14-step8/` (`briefing-390-top`, `menu-tools-390`, `back-390-laws`, `back-390-edu`, `briefing-1440`, `tools-1440`, `back-1440-laws`, `accident-390` 등).
