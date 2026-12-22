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
- `python3 tests/jsa-ux01-check.py --tag after` → `results-after.json` **48/48 PASS**
- `node tests/jsa-eval.test.mjs` → **159/159 PASS**
- `node tests/jsa-pdf.test.mjs` → **192/192 PASS** (`pdf-after.out`)
- `node tests/jsa-batch.test.mjs` → **49/49 PASS**
- `node tests/jsa-sec06-fix1-front.test.mjs` → **40/40 PASS**
- `node tests/jsa-sec06-fix2-front.test.mjs` → **89/89 PASS**
- `python3 tests/jsa_privacy_check.py` → **27/27 PASS**
- `node tests/jsa-redaction.test.mjs` → **63/66 PASS** (`redaction-after.out`) — 실패 3건은 기준 `3c81e2f` 에서도 동일하게 실패하는 기존 문제(아래 참고)
- API 단위 시험(`jsa-multi-hazards`, `jsa-split`, `jsa-ai-budget`, `jsa-upgrade-budget`)은 이 작업 환경의 보안 플래그/env 미설정으로 기준에서도 실패(`flag_unset_fail_closed` 등) — 프론트 화면 변경과 무관, 미수정

### 기존 `jsa-redaction` 실패 3건(기준 브랜치와 동일)
1. `썸네일에 「가리기」 버튼·가림 배지 표시` — 배지 문구가 `얼굴 2` (시험은 `/가림/` 기대) → 기준에서도 동일 실패
2. `모델이 없으면 수동 가리기(브러시)로 안내` — 토스트 문구 타이밍 → 기준에서도 동일 실패
3. `영상 요청: 작업정보도 가려서 전송` — `meta.owner` 가 `[작업책임자]` 로 가려짐(시험은 `[이름]`+`[연락처]` 기대) → 기준에서도 동일 실패

## 남은 제한
- iPhone Safari 실기기 미확인(동일 파일명 연속 촬영·HEIC 변환·메모리 압박 등은 실기기에서 재확인 필요)
- 모의 Supabase 로 저장 응답 유실·유일키 충돌을 재현했다. 실제 운영 DB·RLS 환경은 확인하지 않음
- 승인·이력 영역은 게스트에게 보이지 않게 했고, 정회원·관리자는 기존처럼 자기 문서 범위에서 사용한다(관리자 전용 추가 도구 없음)
- `jsa-redaction` 기존 실패 3건과 API 단위 시험 환경 문제는 이번 변경 범위 밖
