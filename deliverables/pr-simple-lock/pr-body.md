## 무엇을 바꾸나

`khsehub.com` · `www.khsehub.com` · 백업 `hse-hub-3zv.pages.dev`(+브랜치 별칭) · `hse-hub.pages.dev` 에서 뜨는 「오픈 준비 중」 화면을 **단순 안내 화면 하나**로 줄입니다(민기님 지시: 「그냥 준비중」).

| | 이전 (main) | 이번 PR |
|---|---|---|
| 제목(`<title>`) | `K-HSE Insight Hub · 정식 오픈 준비 중` | `오픈 준비 중` |
| 본문 | 브랜드 블록(방패 로고 + `K-HSE Insight Hub` + `안전보건·환경 실무 플랫폼`), `COMING SOON · 정식 오픈 준비 중` 칩, 대형 헤드라인, 의도·배경 문단 2개, 티저 카드 3장(01 오늘의 HSE 브리핑 / 02 AI JSA · 현장 분석 / 03 실무자 커뮤니티 · 교육), 하단 브랜드 문구 | 딥네이비→딥틸 그라데이션 배경 + 흰 안내 카드 하나, `오픈 준비 중입니다` / `보다 나은 서비스로 찾아뵙기 위해 준비하고 있습니다.` 두 줄 |
| 브랜드명 노출 | 화면 본문 여러 곳 + `<title>` | 화면 본문·`<title>` **0건** |

## 가림 동작은 그대로 (PR #41 그대로 유지)

- 판별은 오직 `location.hostname`. `khsehub.com`·`www.khsehub.com`·`hse-hub-3zv.pages.dev`(+하위)·`hse-hub.pages.dev` → 가림.
- 모든 경로(`/`, `/index.html`, `/jsa.html`, `/edu.html`, `/risk.html`, `#board`, `#workspace`, 쿼리)에서 같은 화면.
- 본문 첫 페인트 전 `html.csl-on` + `body>*:not(#csLock)` 숨김, 포털 모듈이 `body`·`<title>`을 건드려도 guard(0.06·0.4·1.5·3초 + title MutationObserver)가 되돌림.
- `meta robots` → `noindex,follow`.
- 개발용 `hse-hub-mu.vercel.app` · Vercel Preview · 로컬은 지금과 똑같이 포털 전체가 열립니다.

## 파일

- `js/coming-soon.js` — `renderSiteLock()`의 가림 화면 CSS·HTML을 단순 안내 카드로 교체, `LOCK_TITLE = '오픈 준비 중'` 상수 도입(제목·guard 공용). 문서 머리말 주석 갱신.
- `index.html` · `jsa.html` · `edu.html` · `risk.html` — 스크립트 캐시 버스팅 `?v=20261216-cs4` → `?v=20261216-cs5`.
- `tests/site_lock_check.py` — 새 화면 기준으로 검사 갱신: 본문이 두 줄뿐인지, 티저 카드·칩 0개인지, `K-HSE`/`HSE-Hub`/`khse` 등 브랜드명이 화면 본문·`<title>`에 0건인지, 카드 1장이 가로·세로 가운데인지. 스크린샷 저장 위치 `deliverables/pr-simple-lock/`.

## 실측 (Playwright, `python3 tests/site_lock_check.py --shots`)

**229/229 PASS** — 가림 호스트 14개 주소 × (가림 화면 표시·제목·포털 요소 0개·헤더/본문/로그인 안 보임·클릭/터치 전부 가림·가로 넘침 0px·콘솔 오류 0·쓰기 0건), 문구·디자인, 1440/1024/768/390 레이아웃, 로컬 4화면 + `#board`/`#workspace` + vercel.app 2호스트 포털 정상.

- 화면 본문(보이는 글자)과 `<title>`의 브랜드명 0건: `k-hse`, `khse`, `hse-hub`, `hse insight hub`, `hse 허브`, `hsehub` 모두 미검출.
- 스크린샷: `deliverables/pr-simple-lock/official-index-1440x900.png`, `official-index-390x844.png` (그 외 1024·768·jsa/edu/risk 모바일은 워크스페이스에만 보관)

## 확인 부탁

- `main` 병합은 하지 않았습니다(Draft). 미리보기에서 확인 후 알려 주시면 병합하겠습니다.
- 범위 밖으로 남겨 둔 것: `og:title`·`meta description` 같은 공유 메타는 이번에 손대지 않았습니다(화면·제목만 요청). 필요하면 같은 방식으로 일반 문구로 바꾸겠습니다.
