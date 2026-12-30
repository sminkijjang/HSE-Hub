# 홈 화면 아이콘·이름 — 공식(K-HSE) / 테스트(K-HSE 테스트)

아이폰 "홈 화면에 추가"에서 공식(`khsehub.com`)과 테스트서버(`hse-hub-*.vercel.app`)가
같은 아이콘·같은 이름으로 보여 구분이 안 되던 문제(2026-12-16 제보 `IMG_9859`)를 푼 방식.

## 2026-12-30 확정·정비

- **브랜드명 확정**: 민기님 2026-12-30 15:52 KST 확정(릴리 `#8212830293`) — 정식 풀 브랜드명은 **`K HSE insight HUB`**(공백, 하이픈 없음, insight 소문자, HUB 대문자)이고 도메인은 그대로다. 아이폰 홈 화면의 짧은 식별 이름은 공식 `K-HSE` / 테스트 `K-HSE 테스트` 로 따로 유지한다.
  (이전에 보류 사유였던 K-HSE 이름 겹침 문제는 민기님 2026-12-30 13:31 KST `#61018` 확정으로 종결.)
- **최신 main `4a70f92` 위로 rebase** — 같은 날 병합된 PR #26(`edu.html` iOS standalone)·PR #70·PR #76(`jsa.html` AI 위험성평가 모바일 UX, `.evmx-*`)을 포함한 main 기준이다. PR #76 의 `jsa.html` `.evmx-*` CSS 와 `js/jsa-eval.js`·`js/jsa.js` 변경은 그대로 보존한다.
- **PR #26 의 edu.html standalone 동작은 그대로 보존**한다.
  `apple-mobile-web-app-capable=yes` · `mobile-web-app-capable=yes` · `apple-mobile-web-app-status-bar-style=default` ·
  `css/ios-standalone.css`(상단 안전영역 `env(safe-area-inset-top)`).
  단, 홈 화면 **이름·아이콘**은 PR #26 의 별도 `HSE 안전교육`·`assets/apple-touch-icon.png` 대신
  아래 `@app-identity` 블록 한 곳(공식 `K-HSE` / 테스트 `K-HSE 테스트`, PNG 3종, 매니페스트)에서 정한다.
  같은 `<head>` 안에 이름 메타·`apple-touch-icon` 링크를 중복으로 두지 않는다(PR #26 의 옛 180 아이콘 파일은 미참조가 되어 제거).
- **정정**: 예전 HTML 주석의 `proxy.ts` 표기는 실제 파일 이름 `middleware.ts` 로 맞췄다.

## 지금 동작

| 호스트 | 아이콘 | 홈 화면 이름 | 매니페스트 |
| --- | --- | --- | --- |
| `khsehub.com` · `www.khsehub.com` | 딥네이비/틸 배경 + 호박색 방패·체크 | **K-HSE** | `/manifest.webmanifest` |
| 그 밖의 모든 호스트 (`hse-hub-*.vercel.app`, Preview, `*.pages.dev`, localhost) | 앰버/오렌지 배경 + 네이비 방패·체크 | **K-HSE 테스트** | `/manifest-test.webmanifest` |

아이폰은 `apple-touch-icon` 이 없으면 `theme-color` 배경 + 제목 첫 글자로 아이콘을 만들고,
이름은 `apple-mobile-web-app-title`(없으면 `<title>`)에서 가져온다. 그래서 두 값을
`<head>` 단계에서 호스트별로 다르게 내려보내야 확실하다.

## 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` · `edu.html` · `jsa.html` · `risk.html` | `<head>` 의 `@app-identity:START` ~ `END` 블록 = **공식 기본값** (edu.html 은 PR #26 standalone 메타를 함께 유지) |
| `middleware.ts` | Vercel Routing Middleware — 비공식 호스트면 그 블록만 테스트 값으로 바꿔 내려보낸다 |
| `js/app-identity.js` | Vercel 이 아닌 호스트를 위한 클라이언트 보완(같은 값으로 한 번 더 맞춤) |
| `assets/app-icons/` | `apple-touch-icon[-test][-192|-512].png` (180·192·512) |
| `manifest.webmanifest` · `manifest-test.webmanifest` | 안드로이드·PWA 용 이름·아이콘·테마색 |
| `scripts/generate_app_icons.py` | 아이콘 PNG 재생성(1024로 그려 LANCZOS 축소, 글꼴 의존 없음) |
| `tests/app_identity_check.py` | 표식·치환·매니페스트·아이콘·PR #26 standalone 보존 검사 104건 |
| `tests/app_identity_browser_check.py` | 헤드리스 Chromium 4페이지 실측 73건(공식 호스트 시뮬레이션·테스트 호스트) |
| `tests/ios_standalone_check.py` | PR #26 edu.html standalone 스모크 28건(이름·아이콘 기대값을 K-HSE·PNG 3종으로 정합) |

## 공식 호스트는 내용이 바뀌지 않는다

`middleware.ts` 첫 줄에서 `khsehub.com`·`www.khsehub.com` 은 `passThrough()` 로 그대로 진행시킨다.
고치는 코드(치환)를 타지 않으므로 운영 도메인의 HTML 은 지금 파일 그대로 나가고, 캐시·SEO·「오픈 준비 중」
가림(js/coming-soon.js)도 그대로다. 매처는 네 페이지와 `/` 만 덮어 PDF·API·이미지 요청은 실행되지 않는다.
`.vercelignore`(PR #67)도 `middleware.ts`·`assets/`·`js/`·`manifest*.webmanifest` 를 제외하지 않는다.

## 테스트 호스트에서 하는 일

1. 같은 주소에 `?khse-app-identity-raw=1` 을 붙여 원본 정적 HTML 을 받는다(그 표식이 붙은 요청은 다시 치환하지 않으므로 재귀 없음).
   이 요청에는 브라우저의 같은 오리진 쿠키를 그대로 넘긴다 — 배포 보호(Vercel Authentication)가 켜진
   Preview 에서도 원본 HTML 을 받을 수 있게 하기 위해서다(다른 오리진으로 나가는 값은 없다).
2. `@app-identity` 블록만 테스트 블록으로 치환한다. 나머지 바이트는 손대지 않는다(검사 3번이 확인).
3. 원본을 못 받거나 표식을 못 찾으면 아무것도 바꾸지 않고 원본을 통과시킨다.
4. `cache-control: no-store` — 테스트 호스트에서 아이콘·이름이 캐시에 눌러앉지 않게.

## 아이콘 바꾸는 법

```bash
# scripts/generate_app_icons.py 의 색 상수를 고친 뒤
python3 scripts/generate_app_icons.py
python3 tests/app_identity_check.py
python3 tests/app_identity_browser_check.py
python3 tests/ios_standalone_check.py
```

## 확인

```bash
python3 tests/app_identity_check.py          # 정적 검사 (표식·치환·매니페스트·아이콘·PR #26 standalone 보존)
python3 tests/app_identity_browser_check.py  # 헤드리스 Chromium 4페이지 (공식 khsehub.com 시뮬레이션 + 테스트 호스트)
python3 tests/ios_standalone_check.py        # edu.html standalone 28건
curl -s https://<preview> | grep -A7 '@app-identity:START'   # K-HSE 테스트 값
curl -s https://khsehub.com  | grep -A7 '@app-identity:START' # K-HSE 값(운영 반영 후)
```
