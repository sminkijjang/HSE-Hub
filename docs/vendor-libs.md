# 외부 라이브러리 로딩 정책 (Supabase JS · PptxGenJS)

2026-12-13 iPhone Preview에서 게시판과 교안 PPT가 외부 CDN(`cdn.jsdelivr.net`)에 닿지 못해
멈춘 사고를 계기로 정한 규칙이다. 사본·해시·라이선스 표는 [`vendor/README.md`](../vendor/README.md).

## 규칙

1. **로컬 우선**: `vendor/` 의 같은 출처 사본을 1순위로 쓴다. 정상 상태에서 외부 요청은 0건이다.
2. **CDN은 폴백**: 사본이 없거나 깨졌을 때만 CDN을 쓴다. 한 곳에 기대지 않고
   `cdn.jsdelivr.net` → `fastly.jsdelivr.net` / `unpkg.com` / `gcore.jsdelivr.net` 순으로,
   한 바퀴 실패하면 300ms 뒤 **한 번 더** 시도한다(`js/lib-loader.js`).
3. **기다렸다 동작**: 화면 코드는 `window.supabase` / `window.PptxGenJS` 가 그 순간 없더라도
   오류를 띄우지 않고 로더를 기다린다. 모든 후보가 실패했을 때만 사용자에게 오류를 보여준다.
4. **버전 고정**: `@supabase/supabase-js@2` 처럼 떠 있는 버전 대신 **2.120.0** 처럼 고정한다.

## 어디에 붙어 있나

| 페이지 | 라이브러리 | 붙는 곳 |
| --- | --- | --- |
| `index.html` | supabase-js | 로더 + `vendor/…min.js`(동기) → `board.js`, `chem.js`, `admin.js`, `js/shell.js` |
| `edu.html` | supabase-js, pptxgenjs | 로더 + supabase(동기) + pptxgenjs(defer) → `js/edu.js`, `js/shell.js` |
| `risk.html` | supabase-js | 로더 + 로컬 → `js/risk.js`, `js/shell.js` |
| `jsa.html` | supabase-js | 로더 + 로컬 → `js/jsa.js`, `js/jsa-p45.js` (동적 로딩도 로더 경유) |

```html
<script src="js/lib-loader.js?v=20261213-lib1"></script>
<script src="vendor/supabase-js/supabase-2.120.0.min.js?v=20261213-lib1"
        onerror="window.HSELibs&&HSELibs.load('supabase')"></script>
```

`onerror` 는 로컬 사본을 못 받았을 때만 불린다(배포 누락·부분 실패). 이때 로더가 CDN 체인을 시작하고,
화면 코드는 `HSELibs.load('supabase')` / `HSELibs.load('pptx')` 를 기다렸다가 이어서 동작한다.

## 검증용 API

```js
HSELibs.ready('pptx')   // true/false — 이미 준비됐는지
HSELibs.status()        // { supabase: { ok, source, ms, attempts: [{url, ok, ms, err}] }, … }
```

`source` 가 `vendor/…` 이면 로컬에서, `https://…` 이면 CDN 폴백으로 받은 것이다.
CDN을 모두 차단한 상태에서 `source` 가 `vendor/…`, `ok: true` 이면 목표(100% 로컬 동작)를 만족한다.

## 남은 단일 CDN 의존

- `cdn.tailwindcss.com/3.4.17` (전 페이지 스타일) — 라이브러리 두 개와 달리 **CSS 프레임워크 런타임**이라
  로컬 사본으로 바꾸려면 빌드 산출물(tailwind CLI)을 만들어 넣어야 한다. 이번 범위에서 제외했고 별도 과제로 남긴다.
- `js/jsa.js` 의 `exceljs`(jsdelivr·unpkg 2곳), `heic2any`(jsdelivr 1곳), `js/doc-extract.js`·`chem.js` 의
  `pdfjs-dist`·`fflate`·`xlsx`(jsdelivr 1곳). 이번 사고의 두 증상과 무관해 손대지 않았다.
