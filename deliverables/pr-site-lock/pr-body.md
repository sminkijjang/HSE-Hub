# 🚧 khsehub.com · 백업 전체 「오픈 준비 중」 가림 + 사이트 의도·배경 안내

> **Draft** — 검토용입니다. `main` 병합·Production 배포는 하지 않습니다(민기님 최종 승인 뒤).
> `hse-hub-mu.vercel.app`(개발용)·Preview·로컬에서는 지금과 **100% 똑같이** 열립니다(Playwright 실측 **218/218 PASS**).

## 왜

약관·개인정보처리방침·법률 검토가 끝날 때까지 가림 대상 호스트(`khsehub.com`, `www.khsehub.com`,
백업 `hse-hub-3zv.pages.dev`)는 방문자에게 열지 않습니다. 그동안 주소를 찾아온 사람이 미완성 화면을 보거나 회원가입·글쓰기를
할 수 없도록 **사이트 전체를 「오픈 준비 중」 한 화면으로** 가리고, 그 자리에 **무엇이 곧 열릴지**
궁금해지는 소개를 짧게 둡니다. 개발에 쓰는 `hse-hub-mu.vercel.app` 은 지금처럼 그대로 두어
작업을 이어갑니다.

## 가림 대상 호스트에서 보이는 것 (모든 주소 동일)

`/` · `/index.html` · `/jsa.html` · `/edu.html` · `/risk.html` · `/#board` · `/#workspace` · 쿼리 붙은 주소

- 상단 칩 — `COMING SOON · 정식 오픈 준비 중`
- 헤드라인 — **현장의 모든 안전·환경 실무, 곧 한 화면에서 만납니다.**
- 의도·배경 — 법령과 사고, 화학물질부터 AI 작업안전분석까지, 현장에서 매번 따로 찾고 만들던 실무 기준을 한곳에 / 더 안전하고 정확한 서비스로 인사드리기 위해 지금은 최종 점검과 약관·개인정보 보호 체계를 정비 중
- 티저 카드 **3장**(각 1줄, PC 3열 — 번호 `01`→`03`)
  1. **오늘의 HSE 브리핑** — 출근 5분, 오늘 꼭 봐야 할 법령·사고 변화만.
  2. **AI JSA · 현장 분석** — 작업 사진 한 장이면 위험요인과 대책까지.
  3. **실무자 커뮤니티 · 교육** — 현장의 답을 나누고, 배움은 끊기지 않게.
- 하단 — `K-HSE Insight Hub · 정식 오픈 준비 중`

## 디자인 (지금 디자인 코드 그대로)

- 포털 첫 화면 `.mx-hero` 와 **같은 네이비→딥틸 그라데이션**(`#0C1F3E → #12305C → #0A3D34` + 틸·블루 라디얼),
  같은 모서리(26px), 같은 흰 카드(테두리 `#DDE6F0`·동일 그림자), 같은 틸 포인트(`#0B7A68` / 강조 `#5EE0C3`)
- 같은 **방패 로고 SVG**(브랜드 마크·히어로 워터마크)와 같은 폰트 스택(Noto Sans KR → 시스템 폰트)
- **이모지 0개**, 실명·회사명·직함·내부 주소 0건(`홍길동`·`테스트회사/TestCompany`·`hse-hub-mu` 검사 통과)

## 어떻게 (판별은 `location.hostname` 하나)

| 접속 호스트 | 동작 |
|---|---|
| `khsehub.com`, `www.khsehub.com` | **전체 「오픈 준비 중」** — 포털은 화면에 그려지지 않음 |
| `hse-hub-3zv.pages.dev`(Cloudflare Pages 백업) · `feat-…​.hse-hub-3zv.pages.dev`(브랜치 별칭) · `hse-hub.pages.dev` | 위와 **똑같이 가림** (백업 서버도 외부 노출 차단) |
| `hse-hub-mu.vercel.app`(개발용), Preview(`*.vercel.app`), `localhost`, `127.0.0.1`, 그 밖의 모든 호스트 | **지금과 100% 동일** — 포털 전체가 그대로 열림 |

- 쿼리·헤더·테스트 플래그로는 우회되지 않습니다(`?host=khsehub.com&lock=1` 무효 — 로컬 실측).
- `js/coming-soon.js` **한 파일**에서 처리합니다(네 페이지 `<head>` 는 버전 문자열·주석만 갱신).
  - 본문 첫 페인트 전에 `html.csl-on` + `body` 의 다른 자식 전부 `display:none` → 안내 화면(`#csLock`)만 그림
  - 포털 모듈이 나중에 `body`·`<title>` 을 건드려도 0.06·0.4·1.5·3초 + title 감시로 되돌림
  - 제목·`robots` 메타(`noindex,follow`)를 「오픈 준비 중」으로 교체
- `SITE_LOCK = false` 로 바꾸면 **1차 동작(교육·위험성평가만 준비 중)** 으로 되돌아갑니다(코드 유지).

## 검증 — `tests/site_lock_check.py` (Playwright 실측) **218/218 PASS**

| 항목 | 결과 |
|---|---|
| 가림 호스트 14개 주소: `khsehub.com`·`www`(해시·쿼리 포함) + `hse-hub-3zv.pages.dev`(홈·교육·브랜치 별칭) + `hse-hub.pages.dev` — 가림 화면 표시·제목·`SITE_LOCK` | PASS |
| 가림 호스트: **화면에 보이는 포털 요소 0개**, 헤더·본문·로그인 요소 안 보임 | PASS |
| 가림 호스트: 클릭·터치 히트테스트 7점 **전부 가림 화면 안쪽** | PASS |
| 가림 호스트: **쓰기(POST/PUT/PATCH/DELETE) 0건** | PASS |
| 가림 호스트: 콘솔 오류 0건 · 4xx(Vercel 함수 제외) 0건 | PASS |
| 가로 넘침 0px — 1440×900 · 1024×768 · 768×1024 · 390×844 | PASS |
| 문구: 칩·헤드라인·의도·**카드 3장**·하단 문구 / 이모지 0 / 실명·회사명 0 / 로그인 유도 0 / **`화학물질 · 지정수량` 카드 없음** | PASS |
| 레이아웃: 1440·1024·768 **카드 3열 한 줄·같은 폭·같은 높이·가로를 꽉 채움**(남는 폭 2px 이내), 390은 1열 | PASS |
| 로컬 포털 홈·AI JSA·교육·위험성평가·`#board`·`#workspace` 정상 | PASS |
| **`hse-hub-mu.vercel.app`(개발용)·Preview(`*.vercel.app`) 실제 호스트명**으로 포털 홈·교육 정상 | PASS |
| 로컬 콘솔 오류 0 · 가로 넘침 0 (1440·390) | PASS |

- Vercel Preview 주소는 프로젝트 SSO 보호가 걸려 외부에서 바로 열리지 않습니다. 그래서 `*.vercel.app` 검증은
  **브랜치의 파일을 그대로 응답하면서 주소만 실제 `*.vercel.app` 호스트로 두는 방식**(Playwright route)으로 했습니다.
  Vercel 빌드는 이 커밋에서 `Vercel` 체크 **SUCCESS** 입니다.
- Cloudflare Pages 는 **브랜치 별칭 실서버에서 직접 확인**했습니다 — `https://feat-site-coming-soon-lock.hse-hub-3zv.pages.dev/`
  가 제목 `K-HSE Insight Hub · 정식 오픈 준비 중` + 카드 3장으로 뜨고, 같은 배포의 `hse-hub-mu.vercel.app`(개발용)는
  포털 첫 화면(브리핑 136건)이 그대로 열립니다.
- **주의**: 백업의 운영 주소 `https://hse-hub-3zv.pages.dev/` 는 `main` 을 배포하므로, 이 PR을 **병합하기 전까지는 지금처럼 포털이 보입니다**(가림은 병합 뒤 반영).

### 스크린샷 (`deliverables/pr-site-lock/shots/`)

- `official-index-1440x900.png` · `official-index-768x1024.png` · `official-index-1024x768.png` · `official-index-390x844.png`
- `official-jsa-390x844.png` · `official-edu-390x844.png` · `official-risk-390x844.png` (네 주소 모두 같은 화면)
- `local-index-390x844.png` (로컬 = 지금 그대로 열리는 포털)
- `live-pages-branch-1920x945.png` — **실서버 캡처**: `https://feat-site-coming-soon-lock.hse-hub-3zv.pages.dev/` (Cloudflare Pages 브랜치 별칭, 이 커밋 배포분) — 3장 카드·`01`→`03` 확인

## 경계 (정확히 적습니다)

- 포털 **HTML·모듈 파일은 브라우저가 계속 받아갑니다**(화면에 그려지지 않고, 사용자 조작이 없으면
  회원가입·글쓰기·AI 호출 같은 쓰기는 0건 — 실측). 문서 파싱을 끊는 `window.stop()` 은 헤드리스 실측에서
  프레임이 멈춰 화면 자체가 안 나오는 사례가 있어 쓰지 않았습니다.
- HTML 단계에서 아예 내려 보내지 않으려면 **호스트 기준 라우팅(`vercel.json`)** 이 필요합니다.
  이 저장소에는 아직 없고 **운영 배포로만 검증**할 수 있어 이번 범위에서 뺐습니다 — 필요하면 별도 Draft PR로 준비합니다.
- `robots` 메타는 JS 주입이라 검색엔진이 무시할 수 있습니다(확실한 noindex 는 HTTP 헤더 = 위 라우팅과 함께).
  `sitemap.xml` 은 이번 PR에서 건드리지 않았습니다.

## 변경 파일

| 파일 | 변경 |
|---|---|
| `js/coming-soon.js` | **SITE_LOCK 전체 가림** — 가림 대상 호스트 = `khsehub.com`·`www.khsehub.com` + 백업 `hse-hub-3zv.pages.dev`·`hse-hub.pages.dev`(하위 브랜치 별칭 포함). 티저 카드를 **4장→3장**(`화학물질 · 지정수량` 제거, 번호 `01`→`03`)으로 바꾸고 **PC 3열**(`repeat(3,minmax(0,1fr))`)로 조정 |
| `index.html`·`jsa.html`·`edu.html`·`risk.html` | `<head>` 주석·버전 문자열만(`?v=20261216-cs4`) |
| `tests/site_lock_check.py` | **신규** — 위 218개 실측(백업 호스트·3장·3열 검사 포함) |
| `tests/coming_soon_check.py`·`tests/coming_soon_detail_shots.py` | 삭제 — 1차(부분 잠금) 화면을 전제한 검사라 지금 동작과 맞지 않음 |
| `deliverables/pr-site-lock/` | PR 본문·스크린샷 |

## 롤백

`js/coming-soon.js` 의 `SITE_LOCK = true` → `false` (1차 부분 잠금으로 복귀) 또는 `js/coming-soon.js` 의
`LOCK_HOSTS`·`LOCK_SUFFIXES` 를 비우면 모든 호스트가 지금과 같이 열립니다.

## 이번 커밋에서 반영한 민기님 지시 2건

1. **`03 화학물질 · 지정수량` 티저 카드 제거** — 카드 3장(`01 오늘의 HSE 브리핑` · `02 AI JSA · 현장 분석` · `03 실무자 커뮤니티 · 교육`)으로 번호를 다시 매기고, PC 1440×900 이 빈 칸 없이 3열로 꽉 차도록 그리드를 `repeat(3, minmax(0,1fr))` 로 조정했습니다(카드 글자 크기·여백도 3열 폭에 맞춰 조금 키움).
2. **「개발용만 남겨줘」** — 가림 대상을 `khsehub.com`·`www.khsehub.com` 에 더해 **백업 `hse-hub-3zv.pages.dev`(및 `*.hse-hub-3zv.pages.dev` 브랜치 별칭)** 까지 넓히고, 개발용 `hse-hub-mu.vercel.app`·Preview·로컬은 그대로 열리게 두었습니다.
