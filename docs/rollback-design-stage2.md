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

- CSS 캐시 버전(`components.css?v=20261213-s16`)은 파일을 되돌릴 때 함께 내리세요. 올리기만 하면 브라우저 캐시가 갱신됩니다.
- Tailwind 재빌드는 **필요 없습니다**: 새 UI 는 전부 `hb-*` 클래스로 만들었고 `css/tailwind-built.css` 는 바꾸지 않았습니다. CDN 차단(`allcdn`) 상태에서도 4페이지 모두 가로 넘침 0·JS 오류 0 으로 확인했습니다.

## 5. 검증 기록 (2026-12-13, 로컬 정적 서버 + Chromium)

| 뷰포트 | 4페이지 가로 넘침 | JS 콘솔 오류 | 포커스 링 |
|---|---|---|---|
| 320×568 · 360×800 · 390×844 · 844×390 · 768×1024 · 1440×900 | **0px** (24조합) | 0 (로컬 `/api/live-news` 404 제외) | `outline: solid 3px` |

- 브리핑 칩: 전체 114 / 법령·고시 개정 17 / 주요 사고 11 / HSE 뉴스 86, 시행 예정 19(D-7 2·D-30 11) — 칩 숫자와 목록 건수 일치.
- 주요 사고: 사건 카드 23건(브리핑 후속 11건 포함).
- HSE AI 패널: 4페이지 모두 뷰포트 안(모바일 좌우 8px·아래 8px, PC 우 20px·아래 88px), Esc 닫기, 닫기 62×44, Tab 25회 연속 포커스가 패널 안에 머묾.
- 기존 테스트: `security_hotfix_test.mjs` 63/63, `jsa-ai-budget.test.mjs` 20/20, `jsa-upgrade-budget.test.mjs` 10/10 통과.
