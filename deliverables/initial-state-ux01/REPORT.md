# HSE-INITIAL-STATE-UX-01 — 초기 상태·게스트 노출 UX 오프라인 후보 검증 리포트

- 기준 `main`: `714bbfefdaa7cfaec02e8ec6e18e9343682c7ce8` (2026-12-27)
- 작업 브랜치(후보): `pickle/hse-initial-state-ux01-20261227` — **Draft PR 후보, main 병합·운영 배포 금지**
- 성격: 오프라인·인메모리 합성 시험만. 실제 DB·실제 계정·실제 회사/사용자 데이터·외부 API 호출·비용 0원, 새 API/DB 변경 없음, JSA 벤치마크/모델 프로토콜 변경 없음.
- 발단: `sminkijjang/HSE-Hub-AI-Collaboration` Issue #34 댓글 `#8115951703`(코드 레벨 원인 분석) · `#8116002511`(대표 중요 오류 지정)

## 1. 증명된 원인 → 구현 대응

| 릴리 지적(#8115951703) | 원인 | 후보 변경 |
|---|---|---|
| 초기 HTML `guest`/`login` 렌더 (index L262–264, jsa L440–442, edu L350–352, risk L217–219) | 정적 HTML 이 게스트로 시작 | 4개 HTML 헤더 배지를 `data-state="checking"` · `확인 중` · `aria-busy=true` · `aria-disabled=true` 중립 셸로 변경 |
| `auth.js` `paintBadge` 가 `sessionReady` 무시 · 비동기 `getSession` 전에 게스트 페인트 | `paintBadge`가 `state.session`만 봄 | `HSEAuth.authState()` 도입(`auth_pending`/`guest`/`member`/`consent`/`error`). `paintBadge`가 상태를 따르고 확인 전·실패·동의 상태를 구분. 확인 전 배지 클릭·`[data-hse-login]` 링크·`onBadgeClick` 무시. 확인 실패는 `다시 시도`(재조회). 상태 전환 시 `hse:auth-state` 1회 발송(`lastPhase` 중복 억제) |
| `shell.js` 예비 배지 페인터가 확인 중을 guest로 덮음 (실브라우저에서 재현된 추가 원인) | `shell.js init → paintRole(initialRole())` 가 `HSEAuth` 존재 시에도 guest 기록 | `HSEAuth`가 있으면 `shell.js paintRole`은 `HSEAuth.paint()`로 위임(단일 페인터) |
| `board.js` 지연 `hse:role {role:null}` 이 확인된 등급을 덮음 (실브라우저에서 재현된 추가 원인) | `auth.js` `hse:role` 리스너가 `roleReady && role` 인데도 null 덮어씀 | 공통 인증이 이미 등급을 확인했으면 예전 `hse:role(null)` 무시 |
| `index.html` L3833–3871 작업공간 게이트 fallback guest · L978–981 로그인 CTA | 게이트 초기 문구 `로그인 필요`, CTA 항상 표시 | 게이트 초기 `checking`(준비 중) · 상태별 배지/제목/문구 표 · **확인 전·승인대기·정지·동의에는 로그인 CTA 숨김**, `guest` 확정에만 표시, `error`에만 `다시 확인` 표시. `hse:auth-state`/`hse:account-*`도 재페인트 트리거 |
| `workspace.js` L273–325/L583–608/L658–708 원격 결과 전 빈 값(0)·캐시값 먼저 그림 | `loadJsaRemote` 실패를 `[]`로 뭉갬, 빈 상태 즉시 렌더, 카탈로그 실패도 빈 상태로 표시 | 데이터 상태 분리(`idle/pending/ok/error`) + `data-data-state`/`aria-busy`. 성공(`ok`) 후 실제로 0건일 때만 빈 상태. 실패는 `error` + `다시 시도`(탭별 실제 재조회). 지연 중에는 `불러오는 중` 셸만 |
| `workspace.js` L23–31 레거시 공유 캐시 리더 vs 계정 귀속 저장소 | `hse.jsa.cache.v1`·`hse.jsa.docs.v1`·`hsehub.edu.v2`·`hsehub.risk.v1`을 소유자 검증 없이 읽음 | `edu.js` v3 봉투·`risk.js` v2 봉투·`jsa.js` `hse.jsa.cache.v2.<uid>`와 **같은 소유자 검증 읽기**로 정렬(봉투 ownerId 일치, guest:true 금지, 내부 소유자 필드 전부 일치, JSA 각 문서 소유자 일치). 구 공용 캐시는 읽지 않음(보존). 원격 `jsa_documents`는 `user_id` 명시 일치 행만 |
| `edu.html` L408 / `risk.html` L286 브라우저 진도 기본값 · `edu.js` L3896–3921 / `risk.js` L2248–2261 초기 게스트 스토리지·라우트 | boot 에서 `loadStoreForOwner('')` 로 게스트 진도를 먼저 읽고 그림 | boot 는 게스트 저장소를 읽지 않고 빈 store + `storeOwner=null` 로 시작. 세션 확인 전 `route()`는 `renderDataPending()` 중립 확인 셸만 그리고 hash·라우트 보존. 확인 후 `refreshSession` 이 소유자 저장소를 읽고 현재 라우트를 다시 그림. 실패(`session-error`)는 error 셸 + `다시 확인`(`retryAuth`) |
| `jsa.js` L4569–4595 게스트 스토리지 배지 · L7352–7381 `docsLoaded` 전 빈 이력/0건 · L7720–7743 라우트·비동기 분리 | `paintStorage`가 `session`만 보고 게스트 모드 기록, `renderHistory`가 로드 전 "아직 저장된 JSA가 없습니다"·"전체 0건" 렌더 | `paintStorage`가 `authState`(`unknown/transition`→저장소 확인 중, `failed`→로그인 확인 실패+다시 확인, `guest`→게스트 모드, `member`→서버 저장)를 따름. `loadDocs`는 인증 미확정·실패 상태에서 목록을 확정하지 않고 `docsError` 표시. `renderHistory`는 pending/error(재시도)/ok(actual empty) 분리. 초기 HTML `#histList`도 pending 셸 |

## 2. 상태 계약

- **인증**: `auth_pending`(확인 전) → `guest`(명시적 null 확정) | `member`(user.id 세션 확인) | `error`(확인 실패·재시도) | `consent`(예약: 약관 동의 확인 — 현재 스키마·화면 미구현으로 계약만 둠).
- **데이터**: `idle` → `pending` → `ok`(이후에만 actual empty 표시) | `error`(재시도 경로).
- **소유자/epoch**: `resetAccountState`/`resetWorkspaceData` 가 계정 전환마다 epoch 증가. 원격 응답은 epoch·uid 일치 시에만 반영. 게스트 저장소·구 공용 캐시는 작업공간(정회원 전용)에서 읽지 않음(fail-closed).
- **클릭 경계**: 확인 전 배지 클릭·로그인 링크·게이트 로그인 CTA 비활성/숨김. `guest` 확정에만 로그인 CTA, `error`에만 다시 확인.

## 3. 테스트 결과 (합성 계정 `synth-user-A` / `synth-user-B` · 합성 문서만)

### 3-1. 오프라인 단위 검증 — `node tests/initial-state-ux01.test.mjs`
- **68 / 68 PASS** (Node vm, 가짜 DOM/localStorage/Supabase)
- A. auth.js: `auth_pending` 중립 셸·확인 전 클릭 차단·`guest`/`member`/`error` 전환·`hse:auth-state` 중복 0·로그아웃 즉시 중립 셸·확인 실패 재시도 → member
- B. workspace.js: legacy 공용 캐시 무시·A/B/위조 봉투(fail-closed) 소유자 검증·내 JSA pending→error(재시도)→성공 후 actual empty·epoch(A 조회 중 B 전환 시 늦은 A 응답 폐기)·교육 catalog 실패→error→재시도
- C. jsa.js: `paintStorage` unknown/failed/guest/member 문구·`renderHistory` pending/error/empty·`loadDocs` 가 failed/unknown 에서 목록을 확정하지 않음
- D. edu.js·risk.js: 세션 확인 전 pending 셸(게스트 진도·0/N 미표시)·error 셸·`retryAuth` 버튼·boot 가 게스트 저장소를 읽지 않음

### 3-2. 실제 브라우저 검증(Playwright Chromium · 로컬 정적 서버 · 가짜 Supabase) — `node tests/initial-state-ux01.browser.mjs`
- **60 / 60 PASS** — Desktop 1440×900, iPhone 390×844

| 회차 | 화면 | 시나리오 | 결과 |
|---|---|---|---|
| G1 | Desktop index `#workspace` | 회원 A auth 1500ms + data 1500ms 지연 타임라인 | 확인 중(0/500ms) → member(1650ms, 데이터 pending) → 합성A JSA 카드. guest 페인트 0 |
| G2 | iPhone workspace·내 JSA | auth 500ms + data 1500ms → A→B 전환 → 로그아웃 → 이메일 재로그인 | A 문서만 → B 문서만(A 텍스트 교차 0, 연속 관찰) → guest → A 복귀 |
| G3 | iPhone 게스트 | auth 1500ms 지연 | 확인 중 로그인 CTA 숨김 → guest 확정 후 CTA 표시 |
| G4 | Desktop 인증 실패 | getSession 오류 → 다시 확인 → 성공 | error 배지·게이트 error·CTA 숨김·재시도 버튼 → member·작업공간 열림 |
| G5 | Desktop 데이터 실패 | jsa_documents 조회 실패 → 재시도 → 성공(실제 0건) | error(빈 상태 아님) → 재시도 후 actual empty |
| G6 | Desktop `jsa.html#history` | auth 1500ms + data 1500ms 타임라인 | 저장소 확인 중·목록 pending(0건 없음) → 서버 저장·pending → 합성A 문서 전체 1건 |
| G7 | iPhone `edu.html` | auth 1500ms | 확인 셸(게스트 진도 없음) → member·서버 저장·카탈로그 |
| G8 | Desktop `edu.html` 인증 실패 | error 셸 → 다시 확인 → 회원 확정 | PASS |
| G9 | Desktop/iPhone `risk.html` | auth 1500ms / 인증 실패 | 확인 셸 → 카탈로그 / error 셸+다시 확인 |
| G11 | iPhone `jsa.html#history` | auth 1500ms + data 800ms | 확인 셸 → 합성A 문서 |
| G10 | Desktop 동선 | home → workspace → 내 JSA 문서 → jsa.html → back → edu/risk → back | `index.html#workspace`·`내 JSA` 탭 보존, guest 깜박임 없음, JS 오류 0 |

- 관찰자(MutationObserver + 25ms 샘플) 기준 **확인 중 로그인 CTA 노출 0건 · 확인 중 게스트 문구 0건 · pending 중 가짜 빈 상태 0건 · 배지 guest 오페인트 0건 · 페이지 JS 예외 0건**
- 산출물: `deliverables/initial-state-ux01/timeline/*.png` 36장, `deliverables/initial-state-ux01/browser-results.json`

### 3-3. 기존 게이트 보존 확인 (변경 후 동일)
- `tests/edu-account-isolation.mjs` 91/91 · `tests/risk-account-isolation.mjs` 84/84 · `tests/auth-account-events.mjs` 34/34 · `tests/byok-account-isolation.mjs` 68/68 · `tests/fix02-boundary-isolation.mjs` 63/63 · `tests/fix03-boundary-isolation.mjs` 66/66 · `tests/integration-auth-edu-risk-byok.mjs` 16/16 · `tests/lily-auth-race.test.mjs` 6/6
- `tests/jsa-account-isolation-p0.mjs` **334 / 1** — 실패 1건(`분석 요청이 진행 중이다`)은 기준 `main` 클린 체크아웃에서도 동일하게 실패(선행 결함, 본 변경 무관·회귀 아님)
- `tests/fix03-ai-call-guard.mjs` 26/28 (`analyzeStandard` 2건) — 기준 `main`에서도 동일(선행 결함)
- 그 외 `ai-guard·ai-limit·jsa-*` 등에서 기준 `main`과 동일한 기존 실패 세트 외 신규 실패 0건(변경 전후 비교표는 PR 본문 참조)

### 3-4. 재현 명령
```bash
# 단위 (오프라인)
node tests/initial-state-ux01.test.mjs

# 브라우저 (로컬 서버 + 가짜 Supabase, 외부 호출 0)
PLAYWRIGHT_CORE=/workspace/tmp/pw/node_modules/playwright-core/index.mjs \
PW_EXE=/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell \
node tests/initial-state-ux01.browser.mjs
```

## 4. 변경 파일

- `js/auth.js` — authPhase/announcePhase/retryAuth, paintBadge 상태 분리, 클릭 경계, logout 시작/실패 상태, `hse:role` 덮어쓰기 방지
- `js/shell.js` — `HSEAuth` 존재 시 배지 페인터 위임
- `index.html` — 헤더 배지 checking 초기값, 작업공간 게이트 중립 셸·상태별 문구·CTA 경계·다시 확인, `retryWsAuth`, auth 이벤트 구독
- `js/workspace.js` — 소유자 검증 읽기(edu v3/risk v2/jsa v2/원격 user_id), 데이터 상태 머신·재시도·epoch·계정 변경 초기화, 카드 데이터 지연 반영
- `js/jsa.js` + `jsa.html` — `paintStorage` authState 반영, `loadDocs` 미확정 가드·`docsError`, `renderHistory` pending/error/empty, 재시도(`data-jsa-retry`, `data-jsa-auth-retry`), 초기 목록 셸
- `js/edu.js` + `edu.html`, `js/risk.js` + `risk.html` — boot 게스트 스토리지 선읽기 제거, `dataPending`/`renderDataPending`, `session-error` error 셸, `retryAuth`, 초기 저장 배지 `로그인 확인 중…`
- `css/unified.css`, `css/portal.css` — 확인 중/실패 배지 스타일·펄스, `[data-data-state=pending]`, 게이트 버튼 `[hidden]`
- `tests/initial-state-ux01.test.mjs`, `tests/initial-state-ux01.browser.mjs`, `deliverables/initial-state-ux01/**`

## 5. 범위 밖·남은 것

- 실제 iPhone 실기기 확인은 하지 않았다(합성 브라우저 시험만). 실기기 확인은 대표 승인 뒤.
- `consent`(약관 동의) 상태는 현재 `member_profiles` 에 동의 필드·화면이 없어 **계약·배지 분기만 준비**했고 실제 동의 UI/게이트는 짓지 않았다.
- `board.js` 자체 게시판 상태(글쓰기 폼 등)와 `workspace.js` 저장함(브라우저 로컬 ★)은 이번 범위의 "이전 계정 프로필/기록" 데이터 경로가 아니라 기존 동작 유지.
- JSA 무료 AI 벤치마크/모델 프로토콜·`api/*`·DB 스키마는 건드리지 않았다.
