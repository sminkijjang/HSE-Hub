# Issue #34 — HSE-JSA-UX-01 검증 기록 (2026-12-22)

## 환경·범위
- **실기기 iPhone Safari 접근 불가** — 아래 결과는 모두 headless Chromium 시뮬레이션이다(실기기 검증 아님).
  - 모바일: 390×844, `is_mobile/has_touch`, 가상 파일(JPEG/PNG/WEBM) 업로드
  - PC: 1440×900
  - 계정: 게스트 / 정회원(`member`) / 관리자(`super_admin`) 별도 확인 — Supabase 는 테스트용 가짜 클라이언트, AI 응답은 `/api/jsa-analyze`·`/api/jsa-upgrade` 모의 응답
  - 실제 AI 호출·운영 DB·운영 설정 변경·배포 없음
- 기준 브랜치: `origin/main` `3c81e2f`

## 재현(수정 전 / `3c81e2f`)
`python3 tests/jsa-ux01-baseline-probe.py` → `baseline-probe.json`
- 상단 탭 6개(`new/history/similar/upgrade/video/dashboard`), 접힘 패널 없음
- 같은 이름 다른 사진 2장: 둘 다 들어가지만 `uid:null`, `contentKey:null`, 둘 다 `image.jpg`
- 기존 JSA 문서 열기 후 이전 첨부 유지(`photosStill:5`), dirty 확인창 없음(`dialogsShown:0`, 수정 내용 소실)
- 분석 중 새 문서 클릭 후 늦은 응답이 새 문서에 붙음(`hasDoc:true`, `resultVisible:true`)
- 분석 버튼 연속 클릭 → 요청 2회
- 문서 번호 충돌: 조용히 `HSE-JSA-2026-002` 로 자동 변경 저장(충돌 안내 없음)
- 기존 파일 개선: 같은 이름 다른 문서 사진 2장 중 1장만 남음(이름 기준 중복 제거, `toast:"이미 올린 문서 사진입니다: image.jpg"`)

## 수정 후 자동 검증
- `python3 tests/jsa-ux01-check.py --tag after` → `results-after.json` **74/74 PASS** (최신 FIX-02 반영 — 기존 61건 + FIX-02 회귀 13건)
- `node tests/jsa-eval.test.mjs` → **159/159 PASS**
- `node tests/jsa-pdf.test.mjs` → **192/192 PASS** (`pdf-after.out`, FIX-01 재실행 `pdf-fix01.out`)
- `node tests/jsa-batch.test.mjs` → **49/49 PASS** (`batch-fix01.out`)
- `node tests/jsa-sec06-fix1-front.test.mjs` → **40/40 PASS** (`sec06-fix1-fix01.out`)
- `node tests/jsa-sec06-fix2-front.test.mjs` → **89/89 PASS** (`sec06-fix2-fix01.out`)
- `python3 tests/jsa_privacy_check.py` → **27/27 PASS** (`privacy-fix01.out`)
- `node tests/jsa-redaction.test.mjs` → **63/66 PASS** (`redaction-after.out`) — 실패 3건은 기준 `3c81e2f` 에서도 동일하게 실패하는 기존 문제(아래 참고)
- API 단위 시험(`jsa-multi-hazards`, `jsa-split`, `jsa-ai-budget`, `jsa-upgrade-budget`)은 이 작업 환경의 보안 플래그/env 미설정으로 기준에서도 실패(`flag_unset_fail_closed` 등) — 프론트 화면 변경과 무관, 미수정

## FIX-01 보완 (UX34-01 · UX34-02, 2026-12-22)
릴리 정적 검토(댓글 `7933318100`)가 지적한 2건을 `e41c77d` 위에서 보완했다. 변경 파일: `js/jsa.js`, `tests/jsa-ux01-check.py`.
- **UX34-01 (`replacePhoto`)**: 비동기 변환 전에 배열 위치(`idx`)를 고정하지 않는다. 변환이 끝난 뒤 문서 세대(`docEpoch`)가 바뀌었으면 폐기, 대상 `uid` 를 현재 목록에서 다시 찾아 사라졌으면 폐기(덮어쓰기·부활 금지), 위치가 옮겨졌으면 그 uid 가 있는 자리만 교체한다.
- **UX34-02 (`doSave` copy/revision 멱등)**: 최초 시도에서 발급한 `{key, docNo, rev}` 를 `state.saveAttempt` 에 저장해 응답 유실 뒤 재시도가 그대로 재사용한다(충돌 검사에서 같은 저장 키의 행은 내 응답 유실 행으로 보고 제외). 저장 방식 변경·대상 문서 변경·문서번호 직접 수정·저장 완료 시에만 `saveAttempt` 를 비워 의도적인 새 저장에 새 키·번호·개정을 발급한다. 응답 유실로 이미 기록된 행을 재시도로 찾았을 때는 새 행을 만들지 않고 재시도 사이 고친 편집 내용을 같은 행에 반영한다.

### FIX-01 회귀시험 (신규 13건)
`python3 tests/jsa-ux01-check.py --tag after` → `results-after.json` **61/61 PASS** (`check-fix01-after.out`)
- UX34-01 4건 — 사진 변환(가림 단계)을 시험 게이트로 붙잡아 둔 채 ① 대상 삭제 ② 대상 삭제 후 같은 자리에 새 사진 추가 ③ 앞 사진 삭제로 인덱스 이동(+추가) ④ 새 문서로 전환 후 새 사진 추가 — 각각 덮어쓰기 없음·옮겨진 자리의 원래 사진만 교체를 확인.
- UX34-02 9건 — 첫 저장 준비·콘솔 오류 외 7건: 개정판 응답 유실(키·문서번호·Rev 유지, 편집 보존) / 개정판 재시도 연결(중복·충돌 없음, 재시도 사이 편집 반영) / 저장 후 의도적 새 개정판(새 키·Rev+1) / 복사 응답 유실(키·새 문서번호·Rev 0 유지) / 복사 재시도 연결(중복 복사 없음) / 저장 후 의도적 새 복사(새 번호·새 키) / 실패한 복사 뒤 저장 방식 전환(의도적 새 저장 → 새 키로 현재 문서 제자리 갱신).

### 수정 전 SHA(`e41c77d`) 대조
같은 시험을 `e41c77d` 의 `js/jsa.js` 에 돌리면 `results-fix01-baseline.json` **50/61 PASS** (`fix01-baseline.out`) — 기존 48건+준비·콘솔 2건만 통과하고 신규 회귀 11건이 모두 FAIL(삭제된 자리의 다른 사진 덮어쓰기, 응답 유실 재시도에서 새 키 발급→문서 번호·개정 충돌)한다.

### 기존 `jsa-redaction` 실패 3건(기준 브랜치와 동일)
1. `썸네일에 「가리기」 버튼·가림 배지 표시` — 배지 문구가 `얼굴 2` (시험은 `/가림/` 기대) → 기준에서도 동일 실패
2. `모델이 없으면 수동 가리기(브러시)로 안내` — 토스트 문구 타이밍 → 기준에서도 동일 실패
3. `영상 요청: 작업정보도 가려서 전송` — `meta.owner` 가 `[작업책임자]` 로 가려짐(시험은 `[이름]`+`[연락처]` 기대) → 기준에서도 동일 실패

## FIX-02 보완 (기존 행 회복 뒤 편집 반영 UPDATE 실패 보존, 2026-12-22)
릴리 보완 요청(`HSE-JSA-UX-01-FIX-02`, 댓글 `7935440804`, `target_sha: c86491f4b70cede65f9ebe9a207dcf061cdfd1c2`)이 지적한 결함을 보완했다. 변경 파일: `js/jsa.js`, `tests/jsa-ux01-check.py`.
- **지적 결함**: 이미 저장된 행을 같은 저장 키로 재시도할 때 `jsa_documents.update(...).single()` 이 오류를 반환하거나 예외를 던져도 `saveDoc` 이 이전 저장본(`prev`·`mine`)을 성공처럼 반환했고, `doSave` 성공 분기가 `dirty`·`saveKey`·`saveAttempt` 를 지워 사용자 편집이 저장되지 않은 채 저장 완료로 표시됐다. `23505` 회복 분기도 기존 행을 UPDATE 없이 그대로 반환했다.
- **수정 (`saveDoc`)**: 같은 저장 키 회복 경로와 `23505` 유일키 충돌 회복 경로 모두 `applyRecoveredEdits` 로 기존 행에 재시도 사이 편집을 `UPDATE` 반영하고, 응답 오류·예외·빈 응답이면 이전 저장본을 성공으로 돌려주지 않고 `kind: recover_update_failed` 오류를 던진다(오류에 `saved`·`unsaved` 정보 포함). 두 도우미 함수는 `saveDoc` 추출 검증에서도 함께 잡히도록 `saveDoc` 안에 둔다.
- **수정 (`doSave`)**: `recover_update_failed` 를 받으면 편집 내용·`dirty`·`edited`·`state.saveKey`·`state.saveAttempt`(논리 키·문서번호·개정)·`state.current`(이전 저장본)를 그대로 둔 채, `svHint` 와 토스트에 **이전 저장본**과 **아직 저장되지 않은 편집**을 분리 표시한다. 「저장」을 다시 누르면 같은 키·문서번호·개정으로 재시도한다. 정당한 새 복사·개정만 새 키를 발급하는 계약을 유지하고, 개정 모드에서 문서번호를 직접 바꾼 새 논리 저장에서는 `saveAttempt` 와 함께 `saveKey` 도 비운다.

### FIX-02 회귀시험 (신규 13건, 총 74/74 PASS)
`python3 tests/jsa-ux01-check.py --tag after` → `results-after.json` **74/74 PASS** (`check-fix02-after.out`)
- 일반 동일 키 재시도 경로: 개정판 응답 유실 뒤 편집 → `UPDATE` 오류 반환 / `UPDATE` 예외(던짐) / `UPDATE` 응답 재유실 각각에서 성공 표시 없음·이전 저장본과 미저장 편집 분리 표시·편집 내용 보존·키·문서번호·개정·`saveAttempt` 유지 확인, 이어서 같은 논리 저장으로 재시도 성공(기존 행 갱신·중복 없음·편집 일치·상태 정리).
- `23505` 회복 경로: 첫 키 조회 누락 + insert 유일키 충돌 회복 뒤 `UPDATE` 오류 / 예외에서 같은 보존 확인, 이어서 재시도 성공(Rev2 기존 행 갱신·중복 없음).
- 기존 정상 흐름 회귀: 정상 덮어쓰기 저장, 의도적 새 개정판(새 키·Rev+1) 정상 완료, 콘솔 오류 없음.

### 수정 전 SHA(`c86491f`) 대조
같은 시험을 `c86491f` 의 `js/jsa.js` 에 돌리면 `results-fix02-baseline.json` **67/74 PASS** (`fix02-baseline.out`) — FIX-02 결함 검증 7건이 모두 FAIL(오류/예외/응답 유실에서도 이전 저장본을 성공으로 반환, 23505 회복에서 기존 행 반환·편집 유실)하고, 준비·기존 정상 흐름 회귀 6건은 PASS.

### FIX-02 기존 회귀시험 재실행 (모두 PASS)
- `node tests/jsa-eval.test.mjs` **159/159** (`eval-fix02.out`)
- `node tests/jsa-pdf.test.mjs` **192/192** (`pdf-fix02.out`)
- `node tests/jsa-batch.test.mjs` **49/49** (`batch-fix02.out`)
- `node tests/jsa-sec06-fix1-front.test.mjs` **40/40** (`sec06-fix1-fix02.out`)
- `node tests/jsa-sec06-fix2-front.test.mjs` **89/89** (`sec06-fix2-fix02.out`)
- `python3 tests/jsa_privacy_check.py` **27/27** (`privacy-fix02.out`)

## 남은 제한
- iPhone Safari 실기기 미확인(동일 파일명 연속 촬영·HEIC 변환·메모리 압박 등은 실기기에서 재확인 필요)
- 모의 Supabase 로 저장 응답 유실·유일키 충돌·UPDATE 오류/예외를 재현했다. 실제 운영 DB·RLS 환경은 확인하지 않음
- 승인·이력 영역은 게스트에게 보이지 않게 했고, 정회원·관리자는 기존처럼 자기 문서 범위에서 사용한다(관리자 전용 추가 도구 없음)
- `jsa-redaction` 기존 실패 3건과 API 단위 시험 환경 문제는 이번 변경 범위 밖
