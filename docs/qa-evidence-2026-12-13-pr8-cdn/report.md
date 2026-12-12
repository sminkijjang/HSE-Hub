# PR #8 — iPhone CDN 대응 · 셸 배지 대기 · 스타일 CDN 실패 실측 (4차 보완) · Tailwind 정적 CSS 내장 (5차)

작성 2026-12-13 KST · 브랜치 `feat/design-stage1-shell` · 3차 HEAD `7c2f25e` → 4차 보완 커밋(§10) → **5차: Tailwind 정적 CSS 내장(§11)**

요약
- **게시판·교안 PPT**: 원인은 `cdn.jsdelivr.net` 단일 의존이었다. `vendor/` 로컬 사본 + 다중 CDN 폴백 로더로 고쳤고, CDN을 전부 끊어도 게시판 목록과 49장 `.pptx`(3,180,794 B)가 그대로 나온다(§3·§8).
- **셸 로그인 배지**: 100ms×40회(약 4초) 폴링 후 포기하던 로직을 없애고 `HSELibs.ensureSupabase()`(로더 완료 Promise)를 기다리게 바꿨다. 폴백이 6초 걸린 상황에서 **수정 전에는 배지가 갱신되지 않았고, 수정 후에는 도착 직후 갱신**됨을 실측했다(§6).
- **Tailwind·폰트 CDN 실패**: 폰트 실패는 글꼴만 바뀌고 레이아웃은 유지된다(치명 아님). **Tailwind 실패는 화면이 사실상 붕괴한다** — 문서 높이가 최대 12.7배로 늘고, 탭이 맨 글자로 풀리고, SVG 아이콘이 화면 폭만큼 커진다. 이는 `main`에도 똑같이 존재하는 기존 위험이며 PR #8이 새로 만든 것이 아니다(§5·§7). 남은 단일 CDN 의존 목록에 그대로 적었다.
- 재검증: CDN 차단 상태 게시판 오류 문구 0·목록 렌더, 전체 교안 PPT 49장 다운로드 성공, 320~1440px 넘침 0, 콘솔 오류 0(브라우저가 자동 요청하는 `/favicon.ico` 404 1건 제외)(§8).
- **5차(§11): `cdn.tailwindcss.com` 단일 의존을 없앴다.** 같은 버전(3.4.17)의 Tailwind CLI 로 만든 정적 CSS(`css/tailwind-built.css`, 69,053 B · gzip 11,832 B)를 4개 HTML 에 내장하고 CDN 스크립트·인라인 config 를 제거했다. 이전 커밋(a1060c4) normal 대비 **4화면 × PC·모바일 8조합 full-page 픽셀 8/8 바이트 단위 동일(diff 0.000%)**, 외부 CDN 전면 차단에서도 문서 높이·레이아웃이 폰트만 차단한 상태와 **완전히 동일**해졌다(차단 시 51,584px → 4,166px). 남은 외부 의존은 폰트와 JSA/자료 변환 도구뿐이다.

---

## 1. 원인 분석 (CDN 차단 — 5관점 구분)

| 관점 | 확인한 것 | 증거 | 판정 |
| --- | --- | --- | --- |
| **CDN 차단** | 실패한 두 요청의 호스트가 **둘 다 `cdn.jsdelivr.net`** 이다. 저장소에서 외부 라이브러리를 받는 곳은 이 한 호스트뿐이고, 이 호스트가 닿지 않으면 `window.supabase`·`window.PptxGenJS`가 `undefined`가 된다. 재현: 로컬 서버 + iPhone 뷰포트에서 `cdn.jsdelivr.net`만 `route.abort()` → **두 증상이 문자 그대로 재현** | `tools/repro_before.md`, `verify-nocdn-before.json` | **원인 (확정)** |
| **CSP** | `vercel.json` 없음 · HTML CSP `<meta>` 0건 · Production 실응답 헤더에 CSP 계열 0건 | Production `GET https://hse-hub-mu.vercel.app/` 응답 헤더 | 원인 아님 |
| **스크립트 로딩 순서** | `index.html`: supabase(동기) → `board.js`(동기). `edu.html`: pptxgen `defer` 가 `js/edu.js`(동기)보다 늦게 실행되는 잠재 결함 → 로더 대기 방식으로 함께 정리 | `index.html:2093~`, `edu.html:699~` | 잠재 결함(수정함) |
| **캐시** | 서비스워커 0건, HTML `cache-control: public, max-age=0, must-revalidate`, 스크립트 `?v=` 버전 관리. 실패한 스크립트는 캐시되지 않음 | HTML 응답 헤더 | 원인 아님 |
| **Preview 환경 차이** | `origin/main` ↔ 브랜치의 HTML 스크립트 구성: index·edu 모두 `js/shell.js` 한 줄 차이 — **CDN 참조는 main과 동일**. Preview 고유 차이는 Vercel Authentication(302 SSO)뿐 | `git diff origin/main...HEAD -- index.html edu.html`, Preview `GET /index.html` → 302 | 환경 차이는 원인 아님 |

### 외부 의존 현황 (수정 전)

| 라이브러리 | 쓰는 화면 | 수정 전 출처 |
| --- | --- | --- |
| `@supabase/supabase-js` | index·edu·risk·jsa (+ `js/jsa.js`, `js/jsa-p45.js` 동적 주입) | `cdn.jsdelivr.net` **1곳** |
| `pptxgenjs@3.12.0` | edu (전체 교안 PPT·현재 교시 PPT) | `cdn.jsdelivr.net` **1곳** |

### 재현 (수정 전, iPhone 390×844 뷰포트)

```
board : "인증 라이브러리를 불러오지 못했습니다. 새로고침해 주세요." / typeof window.supabase == undefined
edu   : "PPT 생성 도구를 불러오지 못했습니다…" / typeof window.PptxGenJS == undefined
```

---

## 2. 수정 내역

### 2-1. 로컬 벤더 사본 (`vendor/`)

| 파일 | 버전 | 라이선스 | 크기 | SHA-256 |
| --- | --- | --- | --- | --- |
| `vendor/supabase-js/supabase-2.120.0.min.js` | 2.120.0 (UMD) | MIT | 223,103 B | `7e292638…721bc8d` |
| `vendor/pptxgenjs/pptxgen.bundle-3.12.0.js` | 3.12.0 (bundle) | MIT | 477,529 B | `cd078ca9…7266ff` |

라이선스 원문(`vendor/*/LICENSE`), 해시·버전·갱신 절차는 `vendor/README.md`, `docs/vendor-libs.md`.

### 2-2. 로더 (`js/lib-loader.js`, 신규)

- 순서: **① `vendor/` 로컬 → ② `cdn.jsdelivr.net` → ③ `fastly.jsdelivr.net`/`unpkg.com`/`gcore.jsdelivr.net`**, 한 바퀴 실패하면 300ms 뒤 **한 번 더**.
- 후보당 타임아웃(supabase 8s·pptx 12s), 동시 호출 1회로 합치기, 내려받았는데 전역이 없으면 다음 후보로.
- **완료 Promise**: `HSELibs.load(name)` / `HSELibs.ensure(name)` / `HSELibs.ensureSupabase()` — 같은 Promise를 돌려주므로 여러 모듈이 기다려도 요청은 한 번만 나간다.
- `HSELibs.status()` 로 `ok / source / ms / attempts[]` 를 남겨 검증에 쓴다.

### 2-3. 화면 연결

| 파일 | 변경 |
| --- | --- |
| `index.html`·`edu.html`·`risk.html`·`jsa.html` | CDN `<script>` → `js/lib-loader.js` + **로컬 벤더 사본(동기)**. 로컬 사본을 못 받으면 `onerror` 로 로더가 CDN 체인 시작 |
| `board.js` | `window.supabase` 없으면 오류 대신 "게시판을 준비하는 중입니다…" 표시 후 로더 대기 → 성공하면 `boot()` 재진입, 전부 실패할 때만 오류 |
| `js/edu.js` | `pptEnsurePptx()` 추가 — PPT 버튼·`pptBuildDeck` 이 로더를 기다렸다가 진행. `initSupabase()` 도 늦게 도착한 라이브러리로 재시도 |
| `js/risk.js` | `initSupabase()` 동일 보강 |
| `js/jsa.js`·`js/jsa-p45.js` | 동적 주입 URL(`cdn.jsdelivr.net` 단일) → 로더 경유 |
| `js/shell.js` | **4차 보완**: 역할 배지가 로더 완료 Promise를 끝까지 기다린다(폴링·포기 시간 없음) — §6 |
| 4개 HTML | `window.tailwind` 가드 — tailwind CDN이 죽어도 `tailwind.config` 인라인 스크립트가 예외로 멈추지 않음 |

쿼리 버전은 바뀐 파일 모두 `?v=20261213-lib2` 로 올렸다(3차의 `lib1` 포함, `vendor/` 동기 태그와 로더의 로컬 URL을 같은 버전으로 맞춤).

---

## 3. 검증 (iPhone 390×844 · CDN 차단 상태)

측정 도구: `tools/cdn_block_qa.py` (재현 가능)
※ 이 환경에는 WebKit 런타임(gstreamer/WPE)이 없어 **Chromium + iPhone UA·390×844·touch** 로 측정했다.

| 시나리오 | 게시판 | 교안 PPT | 라이브러리 요청 |
| --- | --- | --- | --- |
| `normal` (차단 없음) | 목록 정상 | 49장 .pptx 3,180,794 B | 로컬 사본만 |
| `nocdn` (jsdelivr·unpkg·cdnjs·fastly·gcore 차단) | 오류 문구 **0**, 목록 렌더 | 버튼 클릭 → **49장 .pptx 3,180,794 B**, `PK\x03\x04` 확인 | `vendor/…supabase…`, `vendor/…pptxgen…` **2건, CDN 요청 0건** |
| `offline` (localhost 외 전부 차단) | 인증 오류 0(백엔드도 막혀 목록 자체는 못 받음) | **49장 .pptx 다운로드 성공** | 로컬 사본만 |
| `nolocal` (로컬 사본만 차단) | 로더가 `cdn.jsdelivr.net` 에서 받아 정상(`source: cdn.jsdelivr.net`, 352ms) | pptx 동일 경로 성공(187ms) | 폴백 체인 실증 |

---

## 4. 커밋·검증 파일

- 로더·벤더 사본·화면 연결: `fa99499`
- 3차 증거: `7c2f25e`
- 4차 보완(셸 배지·스타일 CDN 실측·롤백 문서): 아래 §10 커밋
- 증거 폴더: `docs/qa-evidence-2026-12-13-pr8-cdn/` (`verify-*.json`, `shots/`, `shots-cdn/`, `shots-badge/`, `tools/`)
- 정책 문서: `docs/vendor-libs.md`, `vendor/README.md`, 롤백: `docs/rollback-pr8.md`

---

## 5. 남아 있는 단일 CDN 의존 (보고 — 이번 PR에서 고치지 않음)

| 의존 | 쓰는 곳 | 실패 시 실제 화면 | 심각도 |
| --- | --- | --- | --- |
| **`cdn.tailwindcss.com`** | 4개 화면 전부 (Tailwind Play CDN, 마크업 유틸리티 클래스) | **5차에서 해결(§11)** — 정적 CSS `css/tailwind-built.css` 로 대체. 해결 전에는 차단 시 **사실상 붕괴**(문서 높이 index 4,060→51,584px, edu 7,621→48,544px, jsa 1,623→14,932px, 탭·카드가 맨 글자로 풀림)였고 그 상태를 §7·§11-4 에 before 로 남겼다 | **해결됨 (의존 0)** |
| **`fonts.googleapis.com` / `fonts.gstatic.com`** | 4개 화면 전부 (Noto Sans KR) | 레이아웃 유지, 글꼴만 시스템 산세리프로 대체(문서 높이 변화 ≤2.5%, 픽셀 차이 0.017~0.10) | 낮음 (미관) |
| `exceljs`(jsdelivr·unpkg), `heic2any`(jsdelivr), `pdfjs-dist`·`fflate`·`xlsx`(jsdelivr) | JSA·자료 변환 등 | 해당 기능만 실패 | 중간 |

`cdn.tailwindcss.com` 은 CSS 프레임워크 **런타임**이라 파일 하나를 `vendor/`에 넣는 방식으로는 대체되지 않는다(빌드 산출물 필요). 4차까지는 `window.tailwind` 가드로 "설정 스크립트가 예외로 멈추는 것"만 막았고 레이아웃 붕괴는 그대로였다. **5차에서 사용자 지시로 Tailwind CLI 빌드 산출물(`css/tailwind-built.css`)을 내장해 이 의존을 없앴다 — §11.**

---

## 6. 4차 보완 ① — 셸 로그인 배지: 폴링 제거, 로더 완료 대기

### 무엇이 문제였나

`js/shell.js` 의 `syncRoleFromSession()` 이 100ms 간격 **최대 40회(약 4.1초)** 동안 `window.supabase` 를 폴링하다 포기했다. 로컬 벤더 사본이 없어 CDN 폴백으로 넘어가면 첫 후보 타임아웃(8초)만으로도 4.1초를 넘기므로, **느린 폴백에서는 하위 페이지(edu·risk·jsa)의 배지가 영영 갱신되지 않았다.**

### 바꾼 것

```js
function whenSupabase() {
  if (window.supabase && window.supabase.createClient) return Promise.resolve(true);
  if (window.HSELibs) {
    if (typeof window.HSELibs.ensureSupabase === 'function') return window.HSELibs.ensureSupabase();
    if (typeof window.HSELibs.load === 'function') return window.HSELibs.load('supabase');
  }
  return Promise.resolve(false);
}
// 로더 완료까지 기다렸다가 붙으면 connect() → 배지 갱신, 전부 실패하면 조용히 종료
whenSupabase().then(function (ok) { if (ok) connect(); }, function () {});
```

- 폴링·포기 시간 없음. 로컬 → 다중 CDN 폴백이 몇 초 걸려도 도착하는 순간 배지를 그린다.
- 후보 전부 실패 → Promise 가 `false` 로 끝나고 배지는 `로그인`(초기값) 그대로. 예외·콘솔 오류 없음.
- `js/lib-loader.js` 에 `ensure(name)`·`ensureSupabase()` 추가(같은 로딩 Promise 반환).

### 실측 (`tools/shell_badge_qa.py`, iPhone 390×844)

시나리오 `slow_cdn` = `vendor/` 차단 + supabase CDN 응답 **6초 지연**(= 로컬 실패 후 느린 폴백).

| 측정 | 수정 전 (`7c2f25e`) | 수정 후 (4차) |
| --- | --- | --- |
| edu 배지 그리기 횟수 | **1회**(초기 168ms) | **3회**, 마지막 **6,218ms** |
| risk | **1회**(154ms) | **3회**, 마지막 **6,213ms** |
| jsa | **1회**(253ms) | **3회**, 마지막 **6,275ms** |
| 라이브러리 실제 도착 | 6.06~6.16s (`source: cdn.jsdelivr.net`) | 6.07~6.12s (`source: cdn.jsdelivr.net`) |
| 라이브러리 도착 뒤 배지 갱신 | **없음**(4.1초에 이미 포기) | **있음** (`paint − 도착 = +11~+60ms`) |

- `normal`(로컬 사본 즉시): 수정 후 3회, 마지막 134~189ms — 평소 동작 그대로.
- `allfail`(로컬+모든 CDN 차단): 그리기 1회(초기)로 끝, 배지 `로그인` 유지, JS 예외 0 — 조용히 종료 확인.
- `index.html` 은 board.js가 배지를 맡으므로 이 경로를 타지 않는다(수정 전에도 6.8초에 갱신됨 — board.js 는 이미 로더 대기 방식).
- 한계: 로그인 세션이 없는 상태에서 측정했으므로 배지 **문구**는 `로그인` 그대로다. 확인한 것은 "라이브러리 도착 후 배지 갱신 코드가 실제로 다시 실행됐다"는 점(MutationObserver 타임라인)이다. 실제 계정 문구(최고관리자·정회원 등)는 실제 로그인이 필요해 이 환경에서는 재현하지 않았다.

---

## 7. 4차 보완 ② — Tailwind·폰트 CDN 실패 시 화면 (PC 1440 · 모바일 390)

측정 도구: `tools/cdn_style_qa.py` (`route.abort()` 로 호스트 차단)
시나리오: `normal` / `notailwind`(`cdn.tailwindcss.com`만) / `nofonts`(Google Fonts만) / `nostylecdn`(둘 다)
스크린샷: `shots-cdn/{페이지}_{pc|mobile}_{시나리오}.png` · main 기준선은 `shots-cdn-main/`(nostylecdn 8장)

### 결과 요약

| 화면 | 문서 높이 normal → Tailwind 차단 (PC) | 픽셀 차이 `nostylecdn` (PC / 모바일) | 실제로 보이는 것 |
| --- | --- | --- | --- |
| index | 4,060 → **51,584px** (12.7배) | 0.204 / 0.182 | 탭 바·카드·배지가 맨 글자로 풀리고, 안내 SVG가 화면 폭만큼 확대 |
| edu | 7,621 → **48,544px** (6.4배) | 0.331 / 0.452 | 과정 카드 그리드 소실, 스피너가 화면 절반을 덮음, 버튼이 문단 글자와 겹침(모바일 겹침 4쌍) |
| risk | 1,562 → **5,309px** (3.4배) | 0.263 / 0.469 | 단계 카드가 세로로만 쌓이고 아이콘 비대 |
| jsa | 1,623 → **14,932px** (9.2배) | 0.054 / 0.100 | 라벨·입력이 붙어 버리고 상단 5개 카드가 한 줄에 눌림 |

- **가로 넘침은 0px** (4화면 × 320~1440px). 무너지는 방식이 "가로로 삐져나옴"이 아니라 **"세로로 전부 풀어짐"** 이라 넘침 지표만 보면 정상으로 보인다 — 그래서 문서 높이·겹침·스크린샷을 함께 남겼다.
- **폰트만 차단(`nofonts`)**: 레이아웃 유지(문서 높이 변화 ≤2.5%), 글꼴만 시스템 산세리프로 대체. 픽셀 차이 0.017~0.10 → **치명 아님**.
- 차단 상태 콘솔: `net::ERR_FAILED`(차단된 리소스)만. PR #8의 `window.tailwind` 가드 덕분에 `pageerror: tailwind is not defined` 는 **사라졌다**(main에서는 4개 화면 모두 발생).

### 기준선 비교 (`main` = `19a4234`)

| | PR #8(4차) | main |
| --- | --- | --- |
| index 문서 높이 (Tailwind 차단, PC) | 51,584px | 52,121px |
| edu | 48,544px | 52,449px (**가로 넘침 15px**) |
| risk | 5,309px | 6,710px |
| jsa | 14,932px | 19,082px (**가로 넘침 13px**) |
| `pageerror: tailwind is not defined` | **0건**(가드) | 4화면 전부 발생 |

→ **Tailwind 단일 의존은 PR #8 이전부터 있던 위험**이고, PR #8은 이를 악화시키지 않았다(넘침·예외는 오히려 줄었다). 남은 단일 CDN 의존 목록은 §5에 정리했다.

---

## 8. 4차 보완 ③ — 재검증 (CDN 차단 · 게시판 · PPT · 넘침 · 콘솔)

`tools/cdn_block_qa.py` 재실행 결과 (`verify-normal.json`, `verify-nocdn.json`, `verify-offline.json`, `verify-nolocal.json`)

| 항목 | 결과 |
| --- | --- |
| 게시판(CDN 전면 차단) | 인증 오류 문구 **0**, 목록 렌더(첫 글 "📢 관리자 공지·칼럼 … HSE 아카이브 포털 소통·Q&A 게시판 오픈 안내"), `typeof window.supabase == object` |
| 전체 교안 PPT | **49장 `.pptx` 3,180,794 B** 다운로드, `PK\x03\x04` 시그니처 확인 (normal·nocdn·offline·nolocal 모두 동일) |
| 라이브러리 요청 | nocdn: `vendor/…supabase…`, `vendor/…pptxgen…` 만 — **CDN 요청 0건** / nolocal: 로더가 `cdn.jsdelivr.net` 에서 352ms·187ms 로 대체 |
| 가로 넘침 | 4화면 × 320·360·390·768·1024·1440px = **24조합 전부 0px** (`verify-regress-head.json`) |
| 콘솔 오류 | 4화면 **0건** (`verify-regress-head.json`). `cdn_block_qa` 로그의 `404 /favicon.ico` 1건은 저장소에 파비콘이 없어 브라우저가 자동 요청한 것으로, 스크립트 오류가 아니다 |

`tools/regress_compare.py` 로 `main`(19a4234)과 같은 측정기 비교: 넘침 0 = 0, 콘솔 0 = 0. 터치 영역 44px 미만 집합은 헤더가 새 디자인으로 바뀌어 구성이 달라졌다(신규: `검색` 52×36, `로그인` 61×34, `메뉴` 44×38, 로고 링크 176×30 / 사라짐: 옛 내비 링크 42×34). PR #8 자체의 이전 기준(3차 `242b5c5`)과는 동일하며, 이번 4차에서 새로 생긴 것은 없다.

---

## 9. 재현 방법

```bash
cd docs/qa-evidence-2026-12-13-pr8-cdn
# 게시판·PPT (normal|nocdn|offline|nolocal)
python3 tools/cdn_block_qa.py nocdn --shots
# 가로 넘침·터치·콘솔 회귀
python3 tools/regress_compare.py /workspace/tmp/hse-hub-pr8-rebase > verify-regress-head.json
# 셸 배지(로더 지연)
python3 tools/shell_badge_qa.py /workspace/tmp/hse-hub-pr8-rebase verify-badge-head.json --shots shots-badge
# Tailwind·폰트 CDN 차단 화면
python3 tools/cdn_style_qa.py /workspace/tmp/hse-hub-pr8-rebase verify-style-head.json --shots shots-cdn
```
(이 환경에서는 `LD_LIBRARY_PATH=/workspace/tmp/pwlibs/root/usr/lib/x86_64-linux-gnu` 필요)

---

## 10. 커밋과 산출물

- 4차 커밋: 이 커밋(PR #8 코멘트의 SHA) — `js/shell.js`·`js/lib-loader.js`·4개 HTML 버전 태그, 문서·증거
- 도구: `tools/shell_badge_qa.py`, `tools/cdn_style_qa.py` (신규), `tools/cdn_block_qa.py`, `tools/regress_compare.py`
- 증거: `verify-style-head-normal.json`, `verify-style-head-blocked.json`, `verify-style-main.json`, `verify-badge-head.json`, `verify-badge-before.json`, `verify-{normal,nocdn,offline,nolocal}.json`, `verify-regress-{head,main}.json`
- 스크린샷: `shots-cdn/` (4화면 × PC/모바일 × 4시나리오), `shots-cdn-main/` (main 기준선 nostylecdn 8장), `shots-badge/` (배지 영역 12장), `shots/` (게시판·edu 390)
- 롤백 문서 정정: `docs/rollback-pr8.md` (영향 범위에 `vendor/`·`board.js`·`js/lib-loader.js`·`js/shell.js` 포함, 실행 불가능했던 `git checkout 19a4234 -- css/components.css` 예시를 실제 동작하는 명령으로 교체)
- **5차 커밋**: `4cce47a` — `css/tailwind-built.css`·`css/tailwind.src.css`·`tailwind.config.js` 신규, 4개 HTML, `docs/{rollback-pr8,vendor-libs}.md`, 본 문서 §11, QA 도구(`allcdn` 시나리오)·증거(`verify-*-static.json`, `shots-cdn/` 40장, `shots-cdn-before-5th/` 16장)

---

## 11. 5차 보완 — Tailwind 정적 CSS 빌드·내장 (`cdn.tailwindcss.com` 의존 0)

사용자 지시(2026-12-13): "CDN이 죽으면 화면이 붕괴한다 — Tailwind를 정적 파일로 넣어라." 4차까지 §5에 '치명 단일 장애점'으로 남겨 둔 항목을 이번에 없앴다.

### 11-1. 무엇을 했나

| 항목 | 내용 |
| --- | --- |
| 빌드 도구 | `tailwindcss@3.4.17` CLI — **CDN 과 같은 버전**(`cdn.tailwindcss.com/3.4.17`) |
| 설정 | `tailwind.config.js` — 4개 HTML 인라인 `tailwind.config` 를 그대로 옮김. `fontFamily.sans: ['"Noto Sans KR"','system-ui','sans-serif']`, `colors.navy{700,800,900,950}`, `colors.safety{500,600}`, `colors.env{500,600}` (edu·risk 는 env 없음 → index·jsa 기준 합집합) |
| 입력 | `css/tailwind.src.css` (`@tailwind base; @tailwind components; @tailwind utilities;`) |
| 스캔 대상 | `index.html` `edu.html` `risk.html` `jsa.html` · `board.js` `admin.js` `laws.js` `settings.js` `agent.js` `chem.js` · `js/*.js` (12개) |
| 산출물 | **`css/tailwind-built.css` — 69,053 B (gzip 11,832 B)**, 규칙 804개, SHA-256 `db6271c2…088922` |
| 재빌드 | `npx tailwindcss@3.4.17 -c tailwind.config.js -i css/tailwind.src.css -o css/tailwind-built.css` (저장소 루트에서) |
| HTML 변경 | 4개 HTML 에서 `<script src="https://cdn.tailwindcss.com/3.4.17"></script>` + 인라인 `tailwind.config` 스크립트 + `window.tailwind` 가드 **삭제**, `<link rel="stylesheet" href="css/tailwind-built.css?v=20261213-tw1">` 추가 |

**`<link>` 위치를 `</head>` 직전(맨 끝)에 넣은 이유**: Play CDN 은 런타임에 만든 `<style>` 을 `document.head` **끝에 append** 한다(실측: index head 자식 34번째, 페이지 인라인 `<style>`·`css/*.css` 보다 뒤). 같은 자리에 넣어야 페이지 자체 CSS 와의 **cascade 순서가 그대로** 유지된다. `<script>` 가 있던 자리(맨 위)에 넣으면 유틸리티가 페이지 CSS 보다 먼저 와서 `!important` 가 아닌 규칙의 승자가 뒤바뀐다.

### 11-2. 규칙 커버리지 — Play CDN 런타임 CSS 대비 누락 0

Play CDN 이 각 페이지에서 **실제로 생성한 CSS**를 덤프해(로드 직후 + 상호작용 후) 빌드 파일과 규칙 단위로 비교했다(`tools/dump_play_css.py` → `tools/tailwind_css_coverage.py`, 증거 `verify-tailwind-static.json`).

| 페이지 | Play 규칙(로드) | Play 규칙(상호작용 후) | 빌드 규칙 | 누락(실질) |
| --- | --- | --- | --- | --- |
| index | 501 | 502 (탭 5개 전환) | 804 (4페이지 합집합) | **0** |
| edu | 227 | 236 (과정 진입) | 804 | **0** |
| risk | 191 | 191 | 804 | **0** |
| jsa | 272 | 502 (저장·검색 모달) | 804 | **0** |

- 남는 차이는 4건뿐이고 **모두 선택자 따옴표 표기**다(`input:where([type='button'])` ↔ `[type=button]`, `[hidden]:where(:not([hidden="until-found"]))`). 같은 규칙이다.
- 선언 차이는 autoprefixer 세대 차이(`-webkit-text-decoration-line`, `transition-property` 목록의 `-webkit-` 항목)와 값 표기(`-.25em` ↔ `-0.25em`)뿐 → 계산 스타일·픽셀 영향 없음(아래 8/8 동일로 실증).
- 동적 클래스 누락 없음: 소스에 `'bg-' + color` 같은 **부분 문자열 조합이 0건**임을 확인했고, 상호작용으로 DOM 이 늘어난 상태에서도 누락 0.

### 11-3. 픽셀 비교 — 이전(a1060c4 `normal`) 대비 8/8 완전 동일

측정: `pixel_capture.py`(웹폰트 강제 로드 → lazy 이미지 eager → 끝까지 스크롤 → 이미지 로드 대기 → 애니메이션·transition 무력화 → full_page 캡처)로 **두 트리를 같은 브라우저 세션에서** 캡처. 기준: 이전 커밋 `a1060c4`(Play CDN) / 신규: 정적 CSS.

| 화면 | PC 1440×900 | 모바일 390×844 |
| --- | --- | --- |
| index | 4,060px · diff **0.000%** · 바이트 동일 | 7,346px · diff **0.000%** · 바이트 동일 |
| edu | 7,621px · diff **0.000%** · 바이트 동일 | 19,231px · diff **0.000%** · 바이트 동일 |
| risk | 1,562px · diff **0.000%** · 바이트 동일 | 2,666px · diff **0.000%** · 바이트 동일 |
| jsa | 1,623px · diff **0.000%** · 바이트 동일 | 2,498px · diff **0.000%** · 바이트 동일 |

- 8조합 전부 **PNG 바이트 단위 동일**(diffPixels 0).
- 상호작용 상태(탭 5개 전환·게시판 글 열기·과정 진입·JSA 저장/검색 모달) 4장도 3장 바이트 동일, jsa 1장은 **20픽셀·최대 채널차 1**(헤더 우측 시계/배지 안티에일리어싱) — 육안·수치 모두 동일.
- 증거 원본: `/workspace/work/pr8-tw/pix/{base,new}_*.png`(이 환경 경로), 요약 `verify-tailwind-static.json` 의 `pixel`·`pixel_interact`.

### 11-4. CDN 전면 차단 재검증 (`cdn_style_qa.py`, 신규 `allcdn` 시나리오)

`allcdn` = `cdn.tailwindcss.com` + `fonts.googleapis.com` + `fonts.gstatic.com` + `cdn.jsdelivr.net` + `fastly.jsdelivr.net` + `gcore.jsdelivr.net` + `unpkg.com` + `cdnjs.cloudflare.com` + `esm.sh` + `cdn.skypack.dev` 전부 `route.abort()`.

문서 높이(px) — **before = a1060c4**, after = 정적 CSS:

| 화면 | normal(before) | allcdn(before) | normal(after) | notailwind(after) | nofonts(after) | **allcdn(after)** |
| --- | --- | --- | --- | --- | --- | --- |
| index PC | 4,060 | **51,584** (12.7배) | 4,060 | 4,060 | 4,166 | **4,166** |
| edu PC | 7,621 | **48,544** (6.4배) | 7,621 | 7,621 | 7,621 | **7,621** |
| risk PC | 1,562 | **5,309** (3.4배) | 1,562 | 1,562 | 1,582 | **1,582** |
| jsa PC | 1,623 | **14,932** (9.2배) | 1,623 | 1,623 | 1,626 | **1,626** |
| index 390 | 7,346 | **31,311** | 7,346 | 7,346 | 7,701 | **7,701** |
| edu 390 | 19,231 | **22,037** | 19,231 | 19,231 | 19,321 | **19,321** |
| risk 390 | 2,666 | **3,728** | 2,666 | 2,666 | 2,746 | **2,746** |
| jsa 390 | 2,498 | **11,772** | 2,498 | 2,498 | 2,519 | **2,519** |

- **notailwind(=`cdn.tailwindcss.com`만 차단) 결과가 normal 과 완전히 같다**(문서 높이 8/8 동일, 픽셀 diff 0.0000~0.0002 — 티커 애니메이션 프레임 차). 즉 이 호스트는 이제 **화면에 아무 영향이 없다**.
- **allcdn 결과가 nofonts(폰트만 차단)와 8/8 완전히 같다** → 남은 차이는 100% 폰트(Noto Sans KR) 때문이고, 최대 +2.7%(index 390)에 그친다. Tailwind 차단 몫은 0.
- 가로 넘침 0px(4화면 × PC·모바일), 겹침(overlap) 카운트가 normal 과 동일(index 390 1쌍, edu 390 1쌍, risk 390 2쌍 — 차단 전과 같은 값).
- 콘솔: 차단된 리소스의 `net::ERR_FAILED` 와 `/favicon.ico` 404 뿐. **JS 예외 0**(`window.tailwind` 는 이제 `undefined` — 가드 스크립트도 제거됨), `tailwind is not defined` 0.
- 스크린샷: `shots-cdn/{페이지}_{pc|mobile}_{normal|notailwind|nofonts|nostylecdn|allcdn}.png` (40장, 이번에 새로 저장), before 붕괴 화면은 `shots-cdn-before-5th/`(16장).

### 11-5. 게시판·교안 PPT·회귀 (CDN 전면 차단 상태)

`tools/cdn_block_qa.py allcdn` (스타일 CDN + 라이브러리 CDN 전부 차단, 백엔드 Supabase 허용) — `verify-allcdn-static.json`:

| 항목 | 결과 |
| --- | --- |
| 게시판 | 인증 오류 문구 **0**, 목록 렌더(첫 글 "📢 관리자 공지·칼럼 … 게시판 오픈 안내"), `typeof window.supabase == object` |
| 전체 교안 PPT | **49장 3,180,794 B**, `PK\x03\x04` — 정상 다운로드 |
| 라이브러리 요청 | `vendor/` 로컬 3건(`lib-loader.js`·`supabase`·`pptxgen`)뿐, **CDN 요청 0건** |
| 가로 넘침 | 320·360·390·768·1024·1440 **전부 0px** |
| `offline`(외부 전면 차단) | PPT 49장 성공, 넘침 0, 게시판은 백엔드까지 막혀 목록 미표시(4차와 동일) — `verify-offline-static.json` |
| `regress_compare.py` | 4화면 × 6뷰포트 **24조합 넘침 0 · 콘솔 0**, 터치 44px 미만 집합이 이전 HEAD(`verify-regress-head.json`)와 **완전히 동일**(26/9/11/9건) |

### 11-6. 이제 남은 외부 의존 (전부)

| 의존 | 쓰는 곳 | 실패 시 |
| --- | --- | --- |
| `fonts.googleapis.com` / `fonts.gstatic.com` | 4개 화면 (Noto Sans KR) | 레이아웃 유지, 글꼴만 시스템 산세리프(+2.7% 이내) |
| `exceljs`(jsdelivr·unpkg), `heic2any`(jsdelivr) | JSA Excel 내보내기·사진 변환 | 해당 기능만 실패 |
| `pdfjs-dist`·`fflate`·`xlsx`(jsdelivr) | JSA·자료 변환 | 해당 기능만 실패 |

**CSS·레이아웃·라이브러리(supabase·pptxgen) 는 이제 외부 CDN 없이 100% 동작한다.**

### 11-7. 재현

```bash
# 1) 빌드 (저장소 루트)
npx tailwindcss@3.4.17 -c tailwind.config.js -i css/tailwind.src.css -o css/tailwind-built.css

# 2) CDN 전면 차단 화면 (allcdn 시나리오)
cd docs/qa-evidence-2026-12-13-pr8-cdn
python3 tools/cdn_style_qa.py <repo> verify-style-head-static.json --shots shots-cdn \
        --scenarios normal,notailwind,nofonts,nostylecdn,allcdn

# 3) 게시판·PPT (allcdn / offline)
QA_SUFFIX=-static python3 tools/cdn_block_qa.py allcdn --shots
QA_SUFFIX=-static python3 tools/cdn_block_qa.py offline --shots

# 4) 24조합 넘침·콘솔
python3 tools/regress_compare.py <repo> > verify-regress-head-static.json

# 5) 규칙 커버리지 (이전 커밋 a1060c4 = Play CDN 트리 필요)
python3 tools/dump_play_css.py <이전 트리> /tmp/playcss
python3 tools/tailwind_css_coverage.py css/tailwind-built.css /tmp/playcss/*.css
```
