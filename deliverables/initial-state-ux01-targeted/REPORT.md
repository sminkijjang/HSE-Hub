# HSE-INITIAL-STATE-UX-01 — 릴리 4건 표적 보완 검증 리포트 (#8116923230)

- 대상: `sminkijjang/HSE-Hub` Draft PR #64 (`pickle/hse-initial-state-ux-01-20261227`) — **Draft · RELEASE HOLD · main 병합·운영 배포 금지**
- 요청: `sminkijjang/HSE-Hub-AI-Collaboration` Issue #34 댓글 `#8116923230` (`[LILY][HSE-INITIAL-STATE-UX-01 INDEPENDENT REVIEW / TARGETED FIX / RELEASE HOLD]`) — 이전 후보 `d9866c2d6d1fd654532551990cb27ee598f590c9`
- 성격: 오프라인 단위(vm) + Playwright Chromium 격리 합성 시험만. 실제 DB·실제 계정·운영 데이터·외부 API 호출·비용 0원, 새 API/DB 변경 없음, JSA 벤치마크/모델 프로토콜 무변경.
- 기존 승인분 유지: `tests/initial-state-ux01.test.mjs` **68/68**, `tests/initial-state-ux01.browser.mjs` **60/60** 그대로 통과 + 표적 신규 시험 **단위 67/67 · 브라우저 46/46** 통과.

## 1. 릴리 지적 4건 → 표적 보완

| # | 릴리 지적 | 원인 | 표적 보완 |
|---|---|---|---|
| 1 | `edu.js` L646–655, L3896 & `risk.js` L549–557, L719–744 — 비동기 서버 진도 완료 전 복원 캐시를 '현재 최신'처럼 먼저 그림 | 세션 확인 직후 `loadStoreForOwner(uid)` 캐시로 `route()` 렌더(`data-data-state=ok`), 서버 진도/수료/이어학습 위치는 나중에 병합 | 소유자·세대에 묶인 **준비 상태(readiness)** 분리 — `edu.js`: `state.ready = {owner, epoch, progress(pending\|ok\|error\|local), certs(pending\|ok\|error\|local)}`, `risk.js`: `{owner, epoch, progress, last}`. 회원은 확인 전 `dataPending()=true` → 중립 확인 셸(`학습 기록을 확인하는 중입니다…`). 조회 성공 후에만 `ok` 렌더. 조회 실패는 ① 같은 계정 캐시가 있으면 `data-data-state=stale` + **"이 기기에 저장된 이전 기록입니다"** 라벨 + `다시 확인`(재조회), ② 캐시도 없으면 `error` 셸 + `다시 확인`(가짜 0 금지). `risk` 이어 학습 위치(`last`) 실패 시 캐시된 슬라이드 번호를 현재 위치처럼 표시하지 않고(`renderResume` stale 안내, `#/learn/<id>`는 첫 슬라이드로만 시작), `edu` 수료 기록(`#/certs`·`#/cert/<id>`)은 `certs` 준비 상태로 별도 게이팅. `stale`일 때 캐시 기준 '내 수강 중인 과정'(pinned)은 숨김. 게스트(`uid=''`)는 서버 기록이 없는 **이 기기(로컬) 저장 범위**로 바로 표시. |
| 2 | `workspace.js` L585–605, L623–649, L909–935 — 카탈로그 로드 완료만으로 서버 기반 학습 이력을 단정 / 새 기기·빈 캐시에서 "회원 기록 없음" 단정 | 작업공간 강의실·교육 탭이 `localStorage` 캐시(`readEduStore`)만 읽고 catalog ok면 빈 상태를 그림 | `edu.js`와 같은 테이블·같은 소유자 검증 읽기로 **계정 서버 기록 리더 추가** — `loadEduRemote()`가 `hse_edu_progress`·`hse_edu_certificates`를 조회(현재 uid의 `user_id` 명시 일치 행만), `viewEduStore(uid)`가 이 기기 캐시 + 서버 기록을 메모리에서 합침. `renderHomeClass`·`renderClass`·`renderEdu`는 catalog ok 뒤에도 `eduRemote`가 `pending`이면 `학습 기록을 불러오는 중…` 셸, 실패면 `error`+`다시 시도`(빈 상태 아님), **서버 확인 성공 후에만** 실제 0건 빈 상태를 표시. 새 기기·빈 캐시에서도 서버 기록(진도·수료)이 그대로 보임. |
| 3 | `workspace.js` L837–849, L1308–1314 — A→B epoch 전환으로 이전 카탈로그 요청이 폐기되면 `pending/inflight` 교착 | `loadCatalog`/`loadRiskCat`이 `epochOk(ep)` 실패 시 반환만 하고 `status='pending'`·`inflight`을 남김. 렌더는 pending이면 callback을 안 붙여 영원히 pending 셸 | 공개 카탈로그(교육·위험성평가)를 계정 epoch와 **분리** — `catalogSeq`/`riskCatSeq` 요청 세대로만 최신 요청을 가림(늦은 응답은 자기 세대가 아니면 무시). `resetWorkspaceData()`는 계정 전환 시 `pending`인 공개 카탈로그만 원자적으로 `idle`+`inflight=null`+세대 증가로 리셋해 새 계정 렌더가 새 조회를 시작. 렌더는 idle/pending 모두 `ensureCatalog()`로 후속 렌더를 붙여 pending 교착 0. `eduRemote` 등 계정 데이터는 `resetWorkspaceData()`에서 즉시 무효화. |
| 4 | `js/auth.js` L224–252 — 역할 조회 오류/unknown 시 무조건 `member` 폴백 | `loadRole`이 RPC 실패·빈 값·`hse_is_admin=false`마다 `'member'` 반환, `state.role = role \|\| 'member'`. `board.js`도 `member` 폴백 후 `hse:role`로 전파 | **인증 완료(`authenticated`, `authState()='member'`)와 확인된 역할(`confirmed role`, `roleConfirmed()`)을 분리**. `loadRole`은 `sync_my_member_profile.role` → `hse_my_role` → `hse_is_admin===true`(admin) 중 **확인된 알려진 역할 값만** 채택. 실패·unknown은 `role=null · roleConfirmed=false · rolePhase()='error'`(member 폴백 없음). `isAdmin()/isMember()`는 `roleConfirmed===true`일 때만 true. UI fail-closed: 배지 `등급 확인 필요`(data-state=error, 정회원 표시 없음), `[data-hb-admin]` 숨김, 계정 메뉴에서 작업공간·API 키·관리자 CTA 숨김(+`회원 등급 다시 확인`), 작업공간 게이트 `unknown`으로 닫힘+`다시 확인` 버튼(index.html `retryBtn`을 unknown에도 표시). `retryAuth()`가 세션 확인 후 역할 미확인 상태면 역할 조회를 재시도. `board.js`의 `member` 폴백 제거 + `hse:role` legacy 이벤트가 auth.js 판정을 덮지 못하게 차단(이중 방어). |

## 2. 표적 테스트 7개 결과 (합성 계정 `synth-user-A/B` · 합성 행만)

### 2-1. 단위(vm) — `node tests/initial-state-ux01-targeted.test.mjs` → **67 / 67 PASS**

| 갭 | 검증 내용 (요약) | 결과 |
|---|---|---|
| T1 auth 100ms + progress 1500ms | auth 100ms 후 `accountUid` 확인·`ready.progress=pending`·pending 셸(가짜 0/이수 없음), progress 1500ms 응답 후 `ok`·서버 진도(1/2교시) 표시. 수료 readiness는 별도(pending이어도 카탈로그 비차단). risk도 이수·위치 pending → ok(서버 1/1·위치 3). | PASS |
| T2 fresh / stale cache | stale 캐시 있어도 확인 전 pending(캐시 진도 미표시) → 성공 후 병합 ok. 캐시+실패→`stale`+"이 기기에 저장된 이전 기록"+다시 확인. 빈 캐시+실패→`error` 셸(가짜 0 없음). risk stale 이수/위치 실패 각각 stale 라벨·캐시 슬라이드 미표시. | PASS |
| T3 failure / retry | edu 진도 실패→`retryProgress()`→ok·서버 진도 병합. 수료 실패 `#/certs` error→`retryCerts()`→ok·CERT-1 표시. auth 역할 실패→`retryAuth()`→confirmed member. | PASS |
| T4 direct lesson / hash | `edu.html#/learn/reg1/2` 대기 중 해시 보존·mid 셸 → 확인 후 `state.course=reg1·seq=2`, 해시 유지(강제 `#/course` 변경 없음). | PASS |
| T5 new-device workspace | 빈 캐시: catalog ok 후 서버 기록 대기 중 pending(‘듣고 있는 강의 없음’ 미표시) → 서버 진도·수료 확인 후 class/edu/home-class에 서버 기록 표시. 서버 실패→error+재시도(빈 상태 아님), 재시도 성공(실제 0건) 후에만 빈 상태. | PASS |
| T6 A→B catalog pending | A 카탈로그 조회 보류 중 B 전환·`resetWorkspaceData` → 리셋 확인·B 새 조회(2차)로 ok(교착 0), 늦은 A 응답 뒤에도 B ok 유지. | PASS |
| T7 role error | RPC 실패→authState=member 이나 rolePhase=error·role=null·confirmed=false·isAdmin/isMember false·배지 ‘등급 확인 필요’·관리자 UI 숨김·계정 메뉴 CTA 숨김·hse:role confirmed=false/error=true. legacy hse:role(member) 승격 0. 재시도→confirmed member. unknown 값·`hse_is_admin=false`만으로 member 폴백 0, `hse_is_admin=true`→admin 확인. 역할 지연 중(`pending`)은 인증 완료와 구분해 ‘등급 확인 중’·정회원 단정 없음. | PASS |

### 2-2. 실제 브라우저(Playwright Chromium) — `node tests/initial-state-ux01-targeted.browser.mjs` → **46 / 46 PASS**

| 갭 | 브라우저 시나리오 (Desktop 1440×900 · iPhone 390×844) | 스크린샷 |
|---|---|---|
| T1 | `edu.html` auth 100ms + `hse_edu_progress` 1500ms: t500 member 배지·`ready.progress=pending`·pending 셸(가짜 0/이수 없음) → 최종 ok `1 / 8교시`. `risk.html` 동일 → 최종 ok `1/6`. | `t1-edu-auth100-progress1500-pending.png`, `t1-edu-final-ok.png`, `t1-risk-*-pending/final-ok.png` |
| T2 | stale 캐시(hire8 5교시) 보유: 확인 전 pending(캐시 5교시 미표시) → 성공 후 병합 `2 / 8교시`. 실패 시 `stale`+"이 기기에 저장된 이전 기록"+다시 확인 → 재시도 ok. 빈 캐시 실패→`error` 셸(가짜 0 없음). | `t2-stale-cache-pending/merged-ok/error-label/retry-ok.png`, `t2-fresh-cache-error.png` |
| T3 | `edu.html#/certs` 수료 조회 실패→error(“아직 발급한 수료증이 없습니다” 미표시)→다시 확인→ok(SYN-CERT-A1). | `t3-certs-error.png`, `t3-certs-retry-ok.png` |
| T4 | `edu.html#/learn/hire8/2` 대기 중 해시 보존·pending → 확인 후 제2교시 플레이어(`2 / 8교시`). `risk.html#/learn/A-02/3` 대기 중 해시 보존 → 확인 후 A-02 슬라이드 3(`3 / N`). | `t4-edu-learn-pending-hash/opened.png`, `t4-risk-learn-pending-hash/opened.png` |
| T5 | 새 기기(빈 localStorage) `index.html#workspace`: 홈 현재 강의실 pending(없음 미표시) → 서버 기록 ok `1/8교시`. 내 강의실·교육·학습 기록 탭 모두 서버 진도·수료 표시(빈 상태 아님). | `t5-newdevice-home-class-pending/ok.png`, `t5-newdevice-class-tab-ok.png`, `t5-newdevice-edu-tab-ok.png` |
| T6 | `data/edu/catalog.json` 1차 요청 보류 중 A→B 전환: B 화면 ok(2차 조회)·`1/8교시`, 보류했던 A 시점 응답을 늦게 풀어도 B ok 유지(교착·pending 복귀 0). | `t6-A-catalog-held-pending.png`, `t6-B-after-switch-ok.png`, `t6-B-after-late-A-response.png` |
| T7 | `roleFail`: authState=member·rolePhase=error·role=null·isAdmin=false·배지 ‘등급 확인 필요’·게이트 unknown(작업공간 숨김·로그인 CTA 숨김·다시 확인 표시)·계정 메뉴에서 작업공간/관리자 CTA 숨김 → `roleFail` 해제 후 다시 확인→confirmed member·작업공간 열림. 역할 1200ms 지연: 인증은 완료됐지만 게이트 checking·배지 ‘등급 확인 중’ → 확인 후 열림. | `t7-role-error-gate-unknown.png`, `t7-role-error-account-menu.png`, `t7-role-error-retry-member-ok.png`, `t7-role-pending-auth-ok.png`, `t7-role-delayed-confirmed-ok.png` |

### 2-3. 회귀(기존 승인분·게이트) — 변경 후 재실행 전부 PASS
- `tests/initial-state-ux01.test.mjs` **68/68** · `tests/initial-state-ux01.browser.mjs` **60/60**
- `tests/edu-account-isolation.mjs` 91/91 · `tests/risk-account-isolation.mjs` 84/84 · `tests/auth-account-events.mjs` 34/34 · `tests/byok-account-isolation.mjs` 68/68 · `tests/fix02-boundary-isolation.mjs` 63/63 · `tests/fix03-boundary-isolation.mjs` 66/66 · `tests/integration-auth-edu-risk-byok.mjs` 16/16 · `tests/lily-auth-race.test.mjs` 6/6

## 3. 재현 명령
```bash
# 단위 (오프라인)
node tests/initial-state-ux01.test.mjs
node tests/initial-state-ux01-targeted.test.mjs

# 브라우저 (로컬 정적 서버 + 가짜 Supabase, 외부 호출 0)
PLAYWRIGHT_CORE=/workspace/tmp/pw/node_modules/playwright-core/index.mjs \
PW_EXE=/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell \
node tests/initial-state-ux01.browser.mjs
PLAYWRIGHT_CORE=/workspace/tmp/pw/node_modules/playwright-core/index.mjs \
PW_EXE=/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell \
node tests/initial-state-ux01-targeted.browser.mjs
```

## 4. 변경 파일 (표적 보완 커밋)
- `js/edu.js` — owner-bound `ready`(progress/certs) 상태 머신, `dataPending`/`renderDataPending`/`renderCertPending`/`renderCertError`, `pullServer(which)`·`retryProgress()`·`retryCerts()`, `staleNoticeHtml`(stale 시 pinned 숨김), 실패 배지 `readfail`, `resumeAccountView(switched)`로 직접 교시 해시 보존
- `js/risk.js` — owner-bound `ready`(progress/last) 상태 머신, `pullServer(which)`·`retryProgress()`·`retryLast()`, `renderResume` stale 안내(캐시 슬라이드 위치 미표시), course/module stale 라벨·이어보기 위치 게이팅, `#/learn/<id>` last 미확인 시 첫 슬라이드
- `js/workspace.js` — `loadEduRemote`/`viewEduStore`(계정 서버 진도·수료 읽기), class/edu/home-class 게이팅, 공개 catalog/riskCat epoch 분리·seq, `resetWorkspaceData` 원자적 pending 리셋, `ensureCatalog`/`ensureEduRemote`
- `js/auth.js` — `roleConfirmed`/`rolePhase`/`finishRole`, `validRole`, member 폴백 제거, `retryAuth` 역할 재시도, 배지·계정 메뉴·게이트 fail-closed, legacy `hse:role` 무시
- `index.html` — 작업공간 게이트 `unknown`에도 `다시 확인` 버튼 표시
- `board.js` — 역할 조회 오류/unknown 시 `member` 폴백 제거(roleUnknown UI 유지)
- `tests/initial-state-ux01-targeted.test.mjs`, `tests/initial-state-ux01-targeted.browser.mjs`, `deliverables/initial-state-ux01-targeted/**` (+ 기존 `deliverables/initial-state-ux01/**` 재실행 산출)

## 5. 한계·남은 것
- 실제 iPhone 실기기 확인은 하지 않았다(합성 Chromium만). 병합·운영 배포는 릴리 독립 검토와 대표 승인 뒤(**RELEASE HOLD**).
- `consent`(약관 동의) 상태는 기존과 같이 계약·배지 분기만 둔다.
- JSA 무료 AI 벤치마크/모델 프로토콜·`api/*`·DB 스키마는 건드리지 않았다.
