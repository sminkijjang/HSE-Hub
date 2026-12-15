# 🚧 대표 도메인(khsehub.com)에서 교육·위험성평가 「준비 중」 잠금

> **Draft** — 검토용입니다. `main` 병합·Production 배포는 하지 않습니다(검토자 지정 + 민기님 최종 승인 뒤).
> Vercel Preview(`*.vercel.app`)에서는 지금과 **100% 똑같이** 열립니다.
> Preview: https://hse-hub-git-feat-khsehub-edu-coming-soon-hse-hub1.vercel.app (Vercel SUCCESS, 실서버 확인 완료 — `/edu.html` 정상 43과정 노출)

## 왜

개편 중인 안전보건교육(`edu.html`)과 위험성평가(`risk.html`)를 대표 도메인(`khsehub.com`,
`www.khsehub.com`)에서 그대로 노출하면, 방문자가 아직 정리되지 않은 화면을 보고 헛걸음합니다.
위험성평가는 안전보건교육 안의 **전문화 교육 과정**으로 옮길 예정이라 함께 막습니다.

## 어떻게 (판별은 `location.hostname` 하나로만)

| 접속 호스트 | 동작 |
|---|---|
| `khsehub.com`, `www.khsehub.com` | 교육·위험성평가 = **준비 중** 모드 |
| `*.vercel.app`(Preview 포함), `localhost`, `127.0.0.1`, 그 밖의 모든 호스트 | 지금과 100% 동일(교육·위험성평가·내 강의실 모두 정상) |

- 쿼리스트링·헤더·테스트 플래그로는 우회되지 않습니다(`?host=khsehub.com` 무효 — 로컬 실측 확인).
- 새 파일 `js/coming-soon.js` 한 곳에서만 판단하고, 네 페이지(head)가 이 파일을 먼저 읽습니다.

## 공식 도메인에서 보이는 것

1. **`edu.html` 직접 진입** → 기존 콘텐츠 대신 「안전보건교육 서비스 준비 중」 안내
   (공통 헤더·푸터 유지, `포털 홈 / AI JSA 열기 / 법령 검색하기` 3개 버튼, 그동안 쓸 수 있는 메뉴 6개)
2. **`risk.html` 직접 진입** → 「위험성평가 교육 준비 중 — 전문화 교육 과정으로 개편 중」 안내
3. **모든 페이지의 교육·위험성평가 링크**(헤더 4대 축 드롭다운·모바일 시트·드로어, 첫 화면 교육 패널,
   작업실 바로가기, 바닥글) → `준비 중` 배지 + `href` 제거(눌리지 않음). 화면 구조는 그대로 둡니다.
4. **내 작업실 「내 강의실」·「교육·수료증」 탭** → 개편 안내 + 대체 링크(브리핑·법령·AI JSA).
   첫 화면 「현재 강의실」 요약 카드도 같은 안내로 대체합니다. **진도·수료증 기록은 지우지 않습니다.**
5. **`sitemap.xml`** → `/edu.html`·`/risk.html` 제외(주석으로 보관, 공개 시 주석만 풀면 복구).
   준비 중 화면은 `noindex,follow` 로 응답합니다.

## 변경 파일

| 파일 | 변경 |
|---|---|
| `js/coming-soon.js` | **신규** — 호스트 판별·준비 중 화면·링크 배지·작업실 안내·스타일(공식 도메인에서만 주입) |
| `index.html`·`edu.html`·`risk.html`·`jsa.html` | `<head>` 에 게이트 스크립트 1줄 |
| `js/edu.js`·`js/risk.js` | `boot()` 첫 줄에서 `window.HSECS.blocked` 이면 return(가린 화면을 그리지 않음 → 콘솔 오류 0) |
| `sitemap.xml` | `/edu.html`·`/risk.html` 주석 처리 |
| `tests/coming_soon_check.py` | 재현 테스트 60항목(`--host-resolver-rules` 로 실제 호스트명 검증) |
| `tests/coming_soon_detail_shots.py` | 패널 확대 스크린샷 |

기존 마크업은 **한 줄도 지우지 않았습니다**(숨기기만). 공개할 때는 `js/coming-soon.js` 의
`OFFICIAL_HOSTS`/`kind` 판단만 풀고 `sitemap.xml` 주석을 풀면 됩니다.

## 검증 (Playwright 실측)

`python3 tests/coming_soon_check.py --shots` → **60/60 passed**

- 공식 도메인 검증은 Chromium `--host-resolver-rules=MAP khsehub.com 127.0.0.1` 로 **실제 호스트명 그대로** 확인했습니다(테스트용 플래그 없음).
- 로컬(127.0.0.1) 대조: `edu.html` 카탈로그·`#/course/hire8` 상세, `risk.html` `#/course/A` 상세, 내 강의실 목록이 모두 그대로 → **기존 동작 회귀 없음**.
- `www.khsehub.com` 도 동일하게 잠깁니다.
- 콘솔 오류 0건(정적 테스트 서버에 없는 `/api/*` 404 는 별도 분리해 표기).
- 1440×900 / 390×844 가로 넘침 0.

### 스크린샷 (`deliverables/pr-coming-soon/shots/`)

| 파일 | 내용 |
|---|---|
| `official-edu-1440x900.png` / `official-edu-390x844.png` | 공식 도메인 교육 준비 중 (PC/모바일) |
| `official-risk-1440x900.png` / `official-risk-390x844.png` | 공식 도메인 위험성평가 준비 중 |
| `official-index-1440x900.png` / `official-index-390x844.png` | 첫 화면(포털 정상, 교육 링크 잠금) |
| `official-index-edu-panel.png` / `official-nav-field-panel.png` | 첫 화면 교육 패널·헤더 「현장 실무」 드롭다운의 `준비 중` 배지 |
| `official-ws-class-panel.png` / `official-workspace-edu-1440x900.png` / `official-workspace-home-1440x900.png` | 내 작업실 「내 강의실」·「교육·수료증」·첫 화면 안내 |
| `official-workspace-class-390x844.png` | 모바일 내 강의실 안내 |
| `official-jsa-1440x900.png` | JSA 화면(정상) + 헤더·바닥글 링크 잠금 |
| `local-*.png` | 로컬(비공식 호스트) 대조 — 지금과 동일 |

### 기존 회귀 테스트

| 테스트 | 결과 |
|---|---|
| `tests/pr17_workspace_stay_save.py` | PASS 전체 |
| `tests/stage3_tabs.py` | 콘솔 오류 0·가로 넘침 0(320/390/768/1440), 기존 클리핑 5건은 `main` 과 동일 |
| `tests/stage3_smoke.py` | 앞 28항목 PASS, 이후 `#wsRecentList` 널 참조에서 중단 — **`origin/main`(302ddb8)에서도 같은 지점에서 동일하게 중단**(선행 결함, 이 PR 과 무관) |
| `tests/ws_mode_check.py` | 작업실 탭·패널·행 렌더 정상(로컬), 콘솔 404(`/api/live-news`)·401(Supabase 미로그인)만 기존과 동일 |

## 롤백

`js/coming-soon.js` 의 `OFFICIAL_HOSTS` 를 비우면(또는 스크립트 태그 4줄을 지우면) 즉시 원상복구됩니다.
데이터·DB 변경은 없습니다.
