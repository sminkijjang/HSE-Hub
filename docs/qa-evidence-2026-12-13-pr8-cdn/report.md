# PR #8 — iPhone Preview 게시판·교안 PPT 외부 CDN 로딩 실패: 원인 분석과 수정

작성 2026-12-13 04:0x KST · 브랜치 `feat/design-stage1-shell` · 직전 HEAD `242b5c5`

요약: 두 증상은 **같은 원인**이었다. 게시판 인증 라이브러리(Supabase JS)와 교안 PPT 생성
도구(PptxGenJS)를 **`cdn.jsdelivr.net` 한 곳에서만** 받아 왔고, 그 요청이 실패하면 화면 코드가
"불러오지 못했습니다"로 멈췄다. 원인을 5가지 관점으로 갈라 확인해 **CDN 도달 실패**로 확정했고,
로컬 벤더 사본 + 다중 CDN 폴백 + 재시도 로더로 고쳤다. 외부 CDN을 전부 끊어도 두 기능이 동작한다.

---

## 1. 원인 분석 (5관점 구분)

| 관점 | 확인한 것 | 증거 | 판정 |
| --- | --- | --- | --- |
| **CDN 차단** | 실패한 두 요청의 호스트가 **둘 다 `cdn.jsdelivr.net`** 이다. 저장소에서 외부 라이브러리를 받는 곳은 이 한 호스트뿐이고(아래 표), iOS Safari·인앱 브라우저·통신망 어디에서든 이 호스트가 닿지 않으면 `window.supabase`·`window.PptxGenJS`가 `undefined`가 된다. 재현: 로컬 서버 + iPhone 뷰포트에서 `cdn.jsdelivr.net`만 `route.abort()` → **두 증상이 문자 그대로 재현** | `docs/qa-evidence-2026-12-13-pr8-cdn/tools/repro_before.md`, `verify-*` 의 `console_errors`/`request_failed` | **원인 (확정)** |
| **CSP** | `vercel.json` 없음(저장소에 파일 자체가 없음) · HTML `<meta http-equiv="Content-Security-Policy">` 0건 · Production 실응답 헤더에 CSP 계열 헤더 0건 | Production `GET https://hse-hub-mu.vercel.app/` 응답 헤더: `content-security-policy` 없음(server: Vercel, cache-control: public, max-age=0, must-revalidate) | 원인 아님 |
| **스크립트 로딩 순서** | `index.html`: supabase(동기) → `board.js`(동기) 순서라 정상 상태에서는 문제 없음. `edu.html`: pptxgen 에 `defer` 가 붙어 `js/edu.js`(동기)보다 **늦게 실행**되는 잠재 결함이 있었으나 클릭 시점 검사라 이번 증상의 직접 원인은 아님 → 로더 대기 방식으로 함께 정리 | `index.html:2093~`, `edu.html:699~` | 잠재 결함(수정함), 직접 원인 아님 |
| **캐시** | 서비스워커 등록 0건, HTML `cache-control: public, max-age=0, must-revalidate`, 스크립트는 `?v=` 쿼리로 버전 관리. 브라우저는 실패한 스크립트를 캐시하지 않으므로 "캐시된 옛 파일"로는 설명되지 않음 | HTML 응답 헤더, `grep serviceWorker` 0건 | 원인 아님 |
| **Preview 환경 차이** | `origin/main` ↔ `feat/design-stage1-shell` 의 HTML 스크립트 구성을 비교: index 는 `js/shell.js` 한 줄만 추가, edu 는 `js/shell.js` 한 줄만 추가 — **CDN 참조는 main과 완전히 동일**(PR #8이 새로 만든 의존 없음). 즉 Production 도 같은 기기·같은 망에서는 동일하게 실패한다. Preview 고유 차이는 Vercel Authentication(302 SSO, `x-frame-options: DENY`, `x-robots-tag: noindex`)뿐이고 이는 하위 리소스 CDN 요청과 무관 | `git diff origin/main...HEAD -- index.html edu.html`, Preview `GET /index.html` → **302** `location: https://vercel.com/sso-api?…` | 환경 차이는 원인 아님(단, Preview는 로그인 필요) |

### 외부 의존 현황 (수정 전)

| 라이브러리 | 쓰는 화면 | 수정 전 출처 |
| --- | --- | --- |
| `@supabase/supabase-js` | index·edu·risk·jsa (+ `js/jsa.js`, `js/jsa-p45.js` 동적 주입) | `cdn.jsdelivr.net` **1곳** |
| `pptxgenjs@3.12.0` | edu (전체 교안 PPT·현재 교시 PPT) | `cdn.jsdelivr.net` **1곳** |

### 재현 (수정 전)

iPhone 390×844 뷰포트 + `cdn.jsdelivr.net` 차단에서:

```
board : "인증 라이브러리를 불러오지 못했습니다. 새로고침해 주세요." / typeof window.supabase == undefined
edu   : "PPT 생성 도구를 불러오지 못했습니다…" / typeof window.PptxGenJS == undefined
```

차단을 풀면 두 화면 모두 정상 → **코드 결함이 아니라 라이브러리 도달 실패**임을 확정.

---

## 2. 수정 내역

### 2-1. 로컬 벤더 사본 (`vendor/`)

| 파일 | 버전 | 라이선스 | 크기 | SHA-256 |
| --- | --- | --- | --- | --- |
| `vendor/supabase-js/supabase-2.120.0.min.js` | 2.120.0 (UMD) | MIT | 223,103 B | `7e292638…721bc8d` |
| `vendor/pptxgenjs/pptxgen.bundle-3.12.0.js` | 3.12.0 (bundle) | MIT | 477,529 B | `cd078ca9…7266ff` |

라이선스 원문(`vendor/*/LICENSE`), 해시·버전·갱신 절차는 `vendor/README.md` 와 `docs/vendor-libs.md` 에 있다.
떠 있는 버전(`@2`) 대신 **2.120.0으로 고정**해 지금 CDN이 주던 것과 같은 바이너리를 쓴다.

### 2-2. 로더 (`js/lib-loader.js`, 신규)

- 순서: **① `vendor/` 로컬 → ② `cdn.jsdelivr.net` → ③ `fastly.jsdelivr.net`/`unpkg.com`/`gcore.jsdelivr.net`**, 한 바퀴 실패하면 300ms 뒤 **한 번 더**.
- 후보당 타임아웃(supabase 8s·pptx 12s), 동시 호출 1회로 합치기, 내려받았는데 전역이 없으면 다음 후보로.
- `HSELibs.status()` 로 `ok / source / ms / attempts[]` 를 남겨 검증에 쓴다.

### 2-3. 화면 연결

| 파일 | 변경 |
| --- | --- |
| `index.html`·`edu.html`·`risk.html`·`jsa.html` | CDN `<script>` → `js/lib-loader.js` + **로컬 벤더 사본(동기)**. 로컬 사본을 못 받으면 `onerror` 로 로더가 CDN 체인 시작 |
| `board.js` | `window.supabase` 없으면 오류 대신 "게시판을 준비하는 중입니다…" 표시 후 로더 대기 → 성공하면 `boot()` 재진입, 전부 실패할 때만 오류 |
| `js/edu.js` | `pptEnsurePptx()` 추가 — PPT 버튼·`pptBuildDeck` 이 로더를 기다렸다가 진행. `initSupabase()` 도 늦게 도착한 라이브러리로 재시도 |
| `js/risk.js` | `initSupabase()` 동일 보강 |
| `js/jsa.js`·`js/jsa-p45.js` | 동적 주입 URL(`cdn.jsdelivr.net` 단일) → 로더 경유 |
| `js/shell.js` | 역할 배지가 라이브러리를 기다리는 루프에서 로더를 한 번 깨워 둠(최대 4초 유지) |
| 4개 HTML | `window.tailwind` 가드 추가 — tailwind CDN이 죽어도 `tailwind.config` 인라인 스크립트가 예외로 멈추지 않음 |

쿼리 버전은 바뀐 파일 모두 `?v=20261213-lib1` 로 올려 캐시된 옛 스크립트가 물리지 않게 했다.

---

## 3. 검증 (iPhone 390×844 · CDN 차단 상태)

측정 도구: `docs/qa-evidence-2026-12-13-pr8-cdn/tools/cdn_block_qa.py` (재현 가능)
※ 이 환경에는 WebKit 런타임 라이브러리(gstreamer/WPE)가 없어 **Chromium + iPhone UA·390×844·touch** 로 측정했다(WebKit 실행 불가 사유는 보고에 명시).

| 시나리오 | 게시판 | 교안 PPT | 라이브러리 요청 |
| --- | --- | --- | --- |
| `normal` (차단 없음) | 목록 정상 | 49장 .pptx 3,180,794 B | 로컬 사본만 |
| `nocdn` (jsdelivr·unpkg·cdnjs·fastly·gcore 차단) | 오류 문구 **0**, 목록 렌더(첫 글 "HSE 아카이브 포털 소통·Q&A 게시판 오픈 안내") | 버튼 클릭 → **49장 .pptx 3,180,794 B** 다운로드, `PK\x03\x04` 시그니처 확인 | `vendor/…supabase…`, `vendor/…pptxgen…` **2건, CDN 요청 0건** |
| `offline` (localhost 외 전부 차단) | 인증 오류 0(백엔드 API도 막혀 목록 자체는 못 받음) | **49장 .pptx 다운로드 성공** | 로컬 사본만 |
| `nolocal` (로컬 사본만 차단) | 로더가 `cdn.jsdelivr.net` 에서 받아 정상 동작(`source: https://cdn.jsdelivr.net/…`, 305ms) | pptx 도 같은 경로로 성공(`source: cdn.jsdelivr.net`, 153ms) | 폴백 체인 실증 |

### 회귀 (기준: PR #8 직전 HEAD `242b5c5`)

`docs/qa-evidence-2026-12-13-pr8-cdn/tools/regress_compare.py` 를 두 폴더에 동일 실행:

- 가로 넘침: 4개 화면 × 320·360·390·768·1024·1440px = **24조합 전부 0px** (기준과 동일)
- 터치 영역 44×44 미만 요소 집합: **기준과 완전히 동일**(index 23=23, edu 9=9, risk 11=11, jsa 9=9, 신규 0·소실 0)
- 콘솔 오류: 4개 화면 **0건** (normal 조건, 기준과 동일)

---

## 4. 커밋·검증 파일

- 로더·벤더 사본·화면 연결: 이 PR의 새 커밋(아래 PR 코멘트의 SHA)
- 증거: `docs/qa-evidence-2026-12-13-pr8-cdn/` (`verify-*.json`, `shots/`, `tools/`)
- 정책 문서: `docs/vendor-libs.md`, `vendor/README.md`

## 5. 남은 단일 CDN 의존 (이번 범위 밖, 보고용)

- `cdn.tailwindcss.com` (전 페이지 스타일) — CSS 프레임워크 런타임이라 로컬 사본은 tailwind CLI 빌드 산출물이 필요하다. 지금은 가드만 넣어 예외는 막았다.
- `exceljs`(jsdelivr·unpkg 2곳), `heic2any`(jsdelivr 1곳), `pdfjs-dist`·`fflate`·`xlsx`(jsdelivr 1곳) — 이번 두 증상과 무관.
