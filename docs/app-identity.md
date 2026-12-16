# 홈 화면 아이콘·이름 — 공식(K-HSE) / 테스트(K-HSE 테스트)

아이폰 "홈 화면에 추가"에서 공식(`khsehub.com`)과 테스트서버(`hse-hub-*.vercel.app`)가
같은 아이콘·같은 이름으로 보여 구분이 안 되던 문제(2026-12-16 제보 `IMG_9859`)를 푼 방식.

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
| `index.html` · `edu.html` · `jsa.html` · `risk.html` | `<head>` 의 `@app-identity:START` ~ `END` 블록 = **공식 기본값** |
| `proxy.ts` | Vercel Routing Middleware — 비공식 호스트면 그 블록만 테스트 값으로 바꿔 내려보낸다 |
| `vercel.json` | `proxy.entrypoint: proxy.ts` + 매처(4개 페이지·`/`) + 공식 호스트 제외·원본 요청 제외 조건 |
| `js/app-identity.js` | Vercel 이 아닌 호스트를 위한 클라이언트 보완(같은 값으로 한 번 더 맞춤) |
| `assets/app-icons/` | `apple-touch-icon[-test][-192|-512].png` (180·192·512) |
| `manifest.webmanifest` · `manifest-test.webmanifest` | 안드로이드·PWA 용 이름·아이콘·테마색 |
| `scripts/generate_app_icons.py` | 아이콘 PNG 재생성(1024로 그려 LANCZOS 축소, 글꼴 의존 없음) |
| `tests/app_identity_check.py` | 표식·치환·매니페스트·아이콘 검사 95건 |

## 공식 호스트는 이 경로를 타지 않는다

`vercel.json` 매처의 `has.host` 정규식이 `khsehub.com`·`www.khsehub.com` 을 제외하므로,
운영 도메인의 HTML 은 지금처럼 CDN 정적 파일 그대로 나간다(미들웨어 실행 없음, 캐시·SEO 변화 없음).
`proxy.ts` 안에도 같은 확인이 한 번 더 있어, 매처 조건이 걸리지 않는 상황에서도 공식 호스트는 통과만 한다.

## 테스트 호스트에서 하는 일

1. 같은 주소에 `?khse-app-identity-raw=1` 을 붙여 원본 정적 HTML 을 받는다(매처의 `missing` 조건으로 재귀 없음).
2. `@app-identity` 블록만 테스트 블록으로 치환한다. 나머지 바이트는 손대지 않는다(검사 3번이 확인).
3. 원본을 못 받거나 표식을 못 찾으면 아무것도 바꾸지 않고 원본을 통과시킨다.
4. `cache-control: no-store` — 테스트 호스트에서 아이콘·이름이 캐시에 눌러앉지 않게.

## 아이콘 바꾸는 법

```bash
# scripts/generate_app_icons.py 의 색 상수를 고친 뒤
python3 scripts/generate_app_icons.py
python3 tests/app_identity_check.py
```

## 확인

```bash
python3 tests/app_identity_check.py
curl -s https://<preview> | grep -A7 '@app-identity:START'   # K-HSE 테스트 값
curl -s https://khsehub.com  | grep -A7 '@app-identity:START' # K-HSE 값(운영 반영 후)
```
