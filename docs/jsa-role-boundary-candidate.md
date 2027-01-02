# AI JSA 서버 역할 경계 후보 — `jsa_documents` 상태·워크플로 변경 (오프라인 초안)

- 상태: **Draft 후보 R6(R5 + 1줄 수정) · 운영 DB 미적용 · `main` 미병합 · 비용 0원 · `RELEASE HOLD` 유지**
- 작성일: 2027-01-01 (R2·R3·R4·R5·R6 보완 2027-01-01)
- 기준: `sminkijjang/HSE-Hub` `main` `2aabb19` (2026-12-31) 에서 분기한 `pickle/jsa-server-role-boundary-candidate-20270101`
- 지시 출처: `sminkijjang/HSE-Hub-AI-Collaboration` Issue #23 댓글 `#8262201759` (R1) + 릴리 R2 보완 요청 `#8262833498` (`OLD-TO-NEW GATE CORRECTION · HOLD`) + 릴리 R3 보완 요청 `#8264049435` (`ROLLBACK / MIGRATION PREFLIGHT GATE · TARGETED STATIC FOLLOW-UP`) + 릴리 R3 정적 지적 `#8264643422` (`PR88 R3 TARGETED PREFLIGHT INTAKE · ENGINE HOLD`) + 릴리 격리 엔진 결과 `#8270102597` (`PR88 R3 ACTUAL ISOLATED POSTGRESQL ENGINE · 21/26 · HOLD`) + 뮤즈 판정 `#8270131940` (중단 메시지 가독성) + 릴리 R4 실제 엔진 결과 `#8270544494` (`PR88 R4 ACTUAL ENGINE REPLAY · 27/29 · TWO CLEAN INSTALL ACL FAILURES · HOLD`) + 릴리 R4×PR #89 연동 회귀 `#8270613016` (`PR88 R4 × PR89 INTEGRATION REGRESSION · RA-COMPLIANCE-RLS-01 · HOLD · 0원`) + 릴리 R5 실제 엔진 결과 `#8270900606` (`PR88 R5 ACTUAL PG17.5 REPLAY · ONE LINE BLOCKER · DIAGNOSTIC 43/43 · HOLD · 0원`); 직전 릴리 권고 `#8263470664`(`SECURITY INVOKER` 검토 → R4 반영)
- R6 1줄 수정(2027-01-01 · `#8270900606`): 사후 검증 `DO` 의 `jsa_draft_only_state` `VALUES` 행 dargs 가 `'text, jsonb'`(타입 시그니처만)라 실제 `pg_get_functiondef` 출력 `public.jsa_draft_only_state(p_status text, p_workflow jsonb)` 와 달라, 정상 클린 설치도 `pg_get_functiondef` 불일치로 중단되던 결함을 preflight·rollback 과 같은 `'p_status text, p_workflow jsonb'` 로 고쳤다(L612 1줄). 정적 회귀 검사 1건 추가 — preflight·후보 postflight·rollback 3곳의 `jsa_draft_only_state` 기대 인자 문자열이 바이트 단위로 같은지 확인. 그 밖의 변경 0(리팩터링·정책 완화 없음)
- R5 통합 변경(2027-01-01 · `#8270544494` + `#8270613016` 동시 해결): ① **(A) 클린 설치 사후 ACL·유효 권한 결함** — 사전 preflight 가 `v_total = 0` 일 때 조기 반환하므로, DDL 실행 직후·COMMIT 직전 **같은 트랜잭션 안**에 사후 검증 `DO` 블록을 추가했다. `aclexplode` 직접 ACL(PUBLIC·anon·소유자/authenticated/service_role 외 임의 역할·GRANT OPTION 금지) + `has_function_privilege` 유효 권한(상속 포함: authenticated=true·anon=false·그 밖의 비슈퍼유저 역할=false)을 다시 검사하고, 하나라도 어긋나면 `RAISE EXCEPTION` → 트랜잭션 전체 롤백(**후보 객체 0개 잔존**). 무관한 역할·기본 권한(`ALTER DEFAULT PRIVILEGES`)은 바꾸지 않는다(읽기 전용). ② **(B) PR #88 R4 × PR #89(`39763122`) 연동 회귀 RA-COMPLIANCE-RLS-01** — PR #89 의 위험성평가 법정 기록은 `workflow.compliance` 에 저장된다(실제 PR #89 `RA_META_KEYS` 10키: `raType`·`raDate`·`raOwner`·`raParticipants`·`raRep`·`raJoinMethod`·`raSharePlan`·`raShareResult`·`raShareTarget`·`raImproveDone`, 값은 모두 문자열). `jsa_draft_only_state()` 의 「기본 초안 상태」 최상위 허용 키에 `compliance` 를 더하되, ① JSON 객체 ② 허용 키 10개뿐 ③ 값은 모두 JSON 문자열일 때만 인정한다. `approved`·`history`·`status`·`role`·`reviewer`·`rejected` 등 승인/반려/결재/이력/상태 키가 compliance 안팎에 섞이거나 비문자열·비객체이면 즉시 `false`. UPDATE `USING`(OLD)+`WITH CHECK`(NEW) 그대로 — **보호 OLD 행을 compliance-only 초안으로 덮는 공격 차단 100% 보존**. ③ 후보·롤백 preflight 의 `$src_draft$` 기대 본문·`pg_get_functiondef` 기대 원문을 새 본문과 정확히 동기화
- R4 통합 변경: ① `pg_proc` 의미 속성 누락 7종(`proisstrict`·`proretset`·`prokind`·`proparallel`·`proleakproof`·`pronargdefaults`·`proargmodes`) 포함 모든 의미 속성·원본 `proconfig` text[](정확히 `ARRAY['search_path=public, pg_temp']`)·원본 `prosrc`·`pg_get_functiondef` 정확 대조 ② 정책식 `pg_get_expr` 원본 문자열(대소문자·따옴표·스키마·인자 보존) 정확 비교 + `pg_depend` 함수 OID 정체성 — 손실 정규화(lower·따옴표/공백/괄호 제거) 완전 제거 ③ `lower(proname)` 기준 오버로드·대소문자 변형(`public."JSA_CONFIRMED_ROLE"()`) 차단 ④ `public.jsa_confirmed_role()` **`SECURITY INVOKER` 전환** ⑤ `RAISE EXCEPTION` 에 불일치 항목·기대/실제·다음 조치 명시(뮤즈 `#8270131940`)
- R3 변경(유지): 후보·롤백 SQL 에 **fail-closed 카탈로그 preflight `DO` 블록**(`pg_proc`·`pg_policy` 3상태 판별, 충돌 시 `RAISE EXCEPTION`·변경 0) · §11.2 실행 순서 교정(격리 U01~U25 먼저 → 운영 승인 → preflight/롤백 준비 → 적용) · U02/U17 충돌 시나리오
- R2 변경: RESTRICTIVE UPDATE `USING` 에 기존 행(OLD) 보호 추가 · `jsa_draft_only_state` CASE 가드 · `USING` 0행 vs `WITH CHECK` 42501 의미 분리 · 216조합 진리표 · U13/U14 갱신
- 건드리지 않은 것: PR #79(`4d0e732`)·PR #89(`39763122`) 브랜치·파일, `QA01B`, 공용 역할 도우미(`hse_*`·`hse_my_role()`), 다른 테이블, 운영 DB·Supabase·실계정·AI API·자격증명

## 0. 요약

기준선 `jsa_documents` RLS 정책 4개는 **행 소유자**(`user_id = auth.uid()`)만 확인하고 **회원 역할**은 전혀 보지 않는다.
그 결과 로그인 세션만 있으면 `member_profiles.role` 이 `pending`·`suspended` 이거나 프로필 행이 아예 없어도, 본인 문서의
`status`(reviewed/approved/rejected) 와 `workflow`(author·reviewed·approved·rejected·history)를 INSERT·UPDATE 로 쓸 수 있다.

이 후보는 **기존 정책 4개와 테이블 권한을 한 글자도 바꾸지 않고**, JSA 전용 함수 2개와 RESTRICTIVE 정책 2개만 더한다.

- `status`/`workflow` 를 **「기본 초안 상태」가 아니게** 쓰는 INSERT·UPDATE 는 `member_profiles` 를 **직접 조회해 확인된 승인 역할**
  (`member` · `admin` · `super_admin`)에만 허용한다.
- `pending` · `suspended` · 프로필 없음(NULL)은 그런 쓰기를 **거부**(fail-closed)한다.
- **R2**: UPDATE 는 `USING`(갱신 전 OLD 행)과 `WITH CHECK`(갱신 후 NEW 행) **모두** 같은 판정식으로 검사한다.
  그래서 미확인 역할이 기존 `reviewed`/`approved`/`rejected` 또는 표시 워크플로가 든 `draft` 행(보호 행)을 `draft`+`{}` 로 초기화해
  표시 이력을 지우는 24/216 조합을 차단한다(`USING` 필터 → 0행).
- `jsa_draft_only_state` 는 `CASE` 가드로 스칼라·배열·`NULL` workflow 에서 예외 없이 결정적 `false` 를 돌려준다.
- **R5**: ① **클린 설치 사후 검증** — `begin;` 직후 사전 preflight 와 별도로, **DDL 실행 직후·COMMIT 직전** 같은 트랜잭션 안에서 사후 검증 `DO` 블록이 카탈로그·직접 ACL(`aclexplode`)·유효 권한(`has_function_privilege`, 상속 포함)을 다시 검사한다. `anon→authenticated` 상속 멤버십이나 `ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO <extra_role>` 상태의 클린 설치도 `RAISE EXCEPTION` 으로 트랜잭션 전체를 롤백해 **후보 객체 0개**로 남긴다(§5.9). ② **PR #89 `workflow.compliance` 연동** — `draft` 의 「기본 초안 상태」 최상위 허용 키에 `compliance` 를 더한다. 단, `compliance` 는 JSON 객체이고 허용 키가 정확히 PR #89 `RA_META_KEYS` 10개(`raType`·`raDate`·`raOwner`·`raParticipants`·`raRep`·`raJoinMethod`·`raSharePlan`·`raShareResult`·`raShareTarget`·`raImproveDone`)뿐이며 값이 **모두 JSON 문자열**일 때만 통과한다. `approved`·`history`·`status`·`role`·`reviewer`·`rejected` 등 승인/반려/결재/이력 키가 compliance 안팎에 섞이면 `false`(fail-closed). UPDATE `USING`(OLD)+`WITH CHECK`(NEW) 그대로이므로 **보호 OLD 행 → compliance-only 초안 덮어쓰기 차단은 100% 보존**된다(§5.9·§7.2).
- **R3**: 후보 SQL 은 `begin;` 직후, 롤백 SQL 도 `DROP` 전에 **읽기 전용 `DO $$ … $$` fail-closed 카탈로그 preflight** 를 실행한다(§5.8).
  후보 객체 4개(함수 2 · 정책 2)를 3상태 — **Clean initial install**(0개 → 설치 진행) / **Exact known installed candidate**(4개 모두 스키마·시그니처·소유자·정의·ACL·정책식 일치 → 멱등 재적용) / **Unexpected·partial collision**(불일치·일부만 존재·오버로드·대소문자 변형 → `RAISE EXCEPTION`, 변경 0건) — 로 판별해 알 수 없는 기존 객체를 덮어쓰거나 지우지 않는다.
- **R4**: 같은 preflight 를 **손실 정규화 없이** 원본 값 정확 비교로 강화했다(§5.8). ① `pg_proc` 의미 속성 누락 7종(`proisstrict`·`proretset`·`prokind`·`proparallel`·`proleakproof`·`pronargdefaults`·`proargmodes`)을 포함해 `prosecdef`·`provolatile`·`prorettype`·`proargtypes`·`proallargtypes`·`proargnames`·`pronargdefaults`·`proconfig` 원본 `text[]`(정확히 `ARRAY['search_path=public, pg_temp']`)·`prosrc` 원본·`probin`/`prosqlbody` NULL·`proowner`/`prolang` 을 모두 정확 비교하고 `pg_get_functiondef(oid)` 로 이중 대조한다. ② 정책식은 `pg_get_expr(polqual/polwithcheck, polrelid)` **원본 문자열**을 대소문자·따옴표·스키마·인자 그대로 비교하고(공백 외 정규화 없음), `pg_depend` 로 정책이 참조하는 함수 OID 가 정확히 후보 함수 2개인지도 확인한다. ③ `lower(proname)` 기준으로 오버로드와 대소문자 변형(`public."JSA_CONFIRMED_ROLE"()`)까지 충돌로 중단한다. ④ `public.jsa_confirmed_role()` 을 **`SECURITY INVOKER` 로 전환**했다(§12.1, 글로벌 `hse_*` 함수 무변경). ⑤ `RAISE EXCEPTION` 메시지에 불일치 항목명·기대/실제 상태·다음 조치를 담는다(뮤즈 `#8270131940`).
- **다음 격리 엔진 시험 전 확인 항목**: R5 사후 검증 블록의 클린 설치 차단(U21·U22)과 PR #89 payload(U23·U24)·6역할×27 payload 매트릭스(U25)의 실제 PGlite/PostgreSQL 실행. 릴리 R4 실제 엔진 결과(`#8270544494`)는 기존 26/26·INVOKER 6역할·R3 회귀 5건을 모두 PASS 로 확인했고 실패는 클린 설치 ACL 2건뿐이었다. 릴리 R4×PR #89 결과(`#8270613016`)는 R4 정상 매트릭스 285/285 PASS · compliance 6건 거부(42501)를 재현했다.
- 초안 저장·자동저장·내용 수정·읽기·삭제·가져오기/내보내기, 게스트(localStorage) 동작은 기준선과 같다.
- 자기관리 **표시** 워크플로와 **기업 결재**(미승인 범위)를 문서·SQL 주석에서 분리하고, 이 후보는 기업 결재 기능을 만들지 않는다.
- 역할 판정은 **문장(statement) 시작 시점 스냅샷**을 읽는다 — 이미 진행 중인 트랜잭션·문장을 소급해 취소하지는 못한다(§5.7).
- `jsa_eval_profiles` 는 **바꾸지 않는다** — 제품상 필요한 역할 요구를 §9 에서 별도로 평가하고 결정을 남긴다.

**실행 검증 한계(먼저 밝힘)**: 이 환경에는 PostgreSQL 서버도 PGlite 도 없어(새 설치 금지) **실제 엔진에서의 RLS 실행 테스트 25건은
실행하지 못했다**(§10). 실행한 것은 이미 설치된 PostgreSQL 파서(pglast 8.9)로 한 **구문 파싱 · AST 구조 계약 · 정적 매트릭스 유도 ·
216조합 진리표 전수 · R3/R4/R5 preflight·사후 검증 계약 · R5 PR #89 compliance 매트릭스 · R6 인자명 일치 회귀 · 문서 의미 정합 235개 항목**이다. 정적 통과는 SQL 의미(정책이 실제로 그렇게 동작하는지)의 증명이 **아니다**.

## 1. 범위와 금지 준수

| 지시 | 이 Draft 에서의 처리 |
|---|---|
| 오프라인 서버 역할 경계 후보 **1건만** | 후보 SQL 1개(`supabase/candidates/…candidate.sql`) + 롤백 1개 + 문서 1개 + 정적 검증 1개. 다른 변경 0 |
| R2 보완(릴리 `#8262833498`) | UPDATE `USING` 에 OLD 행 보호 · `CASE` 가드 · `USING` 0행 vs `WITH CHECK` 42501 분리 · 216조합 진리표 · U13/U14 갱신 |
| R3 보완(릴리 `#8264049435`) | 후보·롤백 SQL fail-closed 카탈로그 preflight `DO` 블록(3상태·`RAISE EXCEPTION`·변경 0) · §11.2 순서 교정 · U02/U17 충돌 시나리오 |
| R4 통합 보완(릴리 `#8264643422`·`#8270102597`, 뮤즈 `#8270131940`) | 누락 의미 속성 7종 포함 모든 `pg_proc` 속성 · `proconfig` 원본 `text[]` 정확 일치 · `pg_get_functiondef` 이중 대조 · `pg_get_expr` 원본 문자열 정확 비교(손실 정규화 제거) · `pg_depend` 함수 OID 정체성 · `lower(proname)` 변형/오버로드 차단 · `jsa_confirmed_role()` `SECURITY INVOKER` 전환 · 중단 메시지 가독성 |
| R5 통합 보완(릴리 `#8270544494`·`#8270613016`) | (A) DDL 직후·COMMIT 전 사후 검증 `DO` 블록 — 직접 ACL(`aclexplode`)·유효 권한(`has_function_privilege`, 상속) fail-closed, 클린 설치 `anon→authenticated` 상속·`ALTER DEFAULT PRIVILEGES` extra_role 시 트랜잭션 롤백(후보 객체 0개), 역할·기본 권한 무변경 | (B) `workflow.compliance` 허용 — PR #89 `RA_META_KEYS` 10키(문자열 값만)·객체만, 승인/이력/상태 키 안팎 차단, 보호 OLD→compliance-only 초안 차단 보존, preflight 기대 본문·`pg_get_functiondef` 동기화 |
| R6 1줄 수정(릴리 `#8270900606`) | 사후 검증 `DO` L612 `jsa_draft_only_state` `VALUES` dargs `'text, jsonb'` → `'p_status text, p_workflow jsonb'`(명명 인자, preflight·rollback 과 동일) + 정적 회귀 검사 1건(preflight·postflight·rollback 3곳 인자 문자열 바이트 일치). 다른 파일·정책 변화 0 |
| 현재 소유자 CRUD·초안·자동저장·가져오기/내보내기 보존 | 기존 정책 4개·권한·클라이언트 무변경. 매트릭스 O1~O4·O10·O17 기준선=후보 |
| 자기관리 표시 워크플로 ↔ 기업 결재(미승인) 분리 | §6 에 정의·경계·미승인 항목 명시. 결재 기능·표는 추가하지 않음 |
| 현재 허용되는 초안/회원 흐름 특성화 | §4 (클라이언트 코드 줄 인용 + 기준선 정책 AST 특성화) |
| INSERT·UPDATE 모두에 엄격한 확인 역할 검사 | RESTRICTIVE 정책 2개(INSERT·UPDATE) 각각 `WITH CHECK` 에 확인 역할 OR 기본 초안 상태 |
| pending/suspended/프로필 없음 거부 | `jsa_confirmed_role()` 이 승인 역할 3종만 반환(그 외 NULL). 폴백 없음 |
| 공용 전역 역할 도우미·무관 테이블 무변경 | `hse_my_role` 등 `hse_*` 대체·수정 0, `risk_*`·`edu_*`·`hse_posts`·`member_profiles` DDL/DML 0 (검증 §4·§5) |
| `jsa_eval_profiles` 는 별도 평가 뒤에만 | 파일 무변경. §9 에 별도 평가·결정 항목 |
| 합성 격리 SQL 테스트(A/B, anon/authenticated, 소유자/타인, 승인 vs pending/suspended/없음, 게스트 로컬, 초안 전이, 서비스 역할) | 엔진 부재로 **미실행**. 케이스 25건(U01~U25)을 §10 에 그대로 열거하고 검증 스크립트가 출력 |
| 이미 설치된 무료 로컬 엔진만, 설치 금지 | 환경 확인 결과 PostgreSQL 서버·PGlite 없음 → 설치하지 않고 미실행 고지 |
| 실제 DB/자격증명 0, 운영 변경·병합·배포 0 | DB 접속 0. 변경은 Draft PR 파일뿐 |
| PR #79·PR #89·QA01B 무변경 | PR #79·PR #89 브랜치 파일 무접촉(PR #89 diff 는 읽기만). 이 브랜치는 `main` `2aabb19` 에서 독립 분기 |
| 반환물: 기준선 vs 후보 실제 케이스, 핀·롤백 계획, 미실행 고지 | §7, §11, §10 |

## 2. 변경 파일

| 파일 | 내용 | sha256 |
|---|---|---|
| `supabase/candidates/jsa_documents_role_boundary_candidate.sql` | 함수 2개(`SECURITY INVOKER`) + RESTRICTIVE 정책 2개 + 함수 EXECUTE 회수/부여 + R3/R4 fail-closed 사전 preflight `DO` + **R5 DDL 이후·COMMIT 전 사후 검증 `DO`** (1 트랜잭션). R2: UPDATE `USING` OLD 보호 · `CASE` 가드. R5: `jsa_draft_only_state` `workflow.compliance` 허용 10키·문자열 값. R6: 사후 검증 `VALUES` dargs L612 1줄(`p_status text, p_workflow jsonb`) | `843ba68b4812e0a7cb70e4ee0bd4933fbceb158fb645aa2a06ec7c68db1d67cb` |
| `supabase/candidates/jsa_documents_role_boundary_candidate_rollback.sql` | R4 fail-closed 사전 preflight `DO`(적용 SQL 과 같은 엄격도, R5 `jsa_draft_only_state` 본문 동기화) 뒤 후보가 더한 정책 2개 → 함수 2개만 제거(불일치·부분 상태면 삭제 0건 중단). R5 사후 `DO` 없음 | `486d0257bda497fb66122ff2ae4a372704d38bad55897577ee72d6b32780e6e5` |
| `tests/jsa_role_boundary_candidate_check.py` | 오프라인 정적 검증(pglast SQL/PL-pgSQL 파싱·AST 계약·정적 매트릭스·R2 USING/CASE AST·216조합 진리표·R3/R4 사전 preflight·R5 사후 검증 계약·R5 6역할×27 payload 매트릭스·R6 인자명 일치 회귀·문서 의미 정합). 실행 테스트 아님 | `1f026d8be29ee5478ab6a07776400c09fce5b6ef51cfc072482fe5e19c6255c8` |
| `docs/jsa-role-boundary-candidate.md` | 이 문서 | — |

기존 원문(`supabase/jsa_documents.sql`, `jsa_phase5_workflow.sql`, `jsa_eval_profiles.sql`, `member_roles.sql`, `supabase/README.md`)은
**덮어쓰지 않았다**. README 도 고치지 않아 릴리의 7개 blob 핀이 그대로 유지된다(§3).

## 3. 기준선 핀 (릴리 PR #79 R4 대조 7개 blob 과 일치 확인)

릴리 독립 대조(`#8261802552`)가 PR #79 `4d0e732` 에서 고정한 7개 파일의 blob 앞 8자리와, 이 브랜치(`main` `2aabb19`)의
같은 파일이 **전부 일치**한다. 즉 이 후보가 분석한 기준선 SQL 은 릴리가 본 것과 같은 바이트다.

| 파일 | blob(앞 8) — 릴리 핀 = 본 후보 | sha256 |
|---|---|---|
| `supabase/jsa_documents.sql` | `2f1bf927` | `f9027d4a64346eaca69dff8490ef3224eb9902d70487d7cfdc6428bac2cd6df7` |
| `supabase/jsa_phase5_workflow.sql` | `7b0d0fac` | `d9913f96908b1f75a63170487c83048fcbd68f4186d880c13da5340897872015` |
| `supabase/jsa_eval_profiles.sql` | `e9bf8bf4` | `7800a8badcfd7c15ff5208dfacd657c3289ecabba283513c5d8b515381c144f5` |
| `supabase/member_roles.sql` | `e0afa925` | `93e795a09afcb7ead0a2a84e36307acdc4ec06d7f470503d44086037049cdcd6` |
| `supabase/p0-3-admin-rpc-lock.sql` | `ab4e372a` | `6eed46a42efc7d1a6015d100b80e169d315aff5bf15a08291f6f023217959e6e` |
| `supabase/README.md` | `8db267a2` | `1b92124bd5896f201ce92b37ffa4d3d23d3909f0ec59982b7b2040235a3a1904` |
| `tests/risk_sql_test.mjs` | `dfe25789` | `fa7ec4ec93b2ae23cc4df9d15a3a9dd55302df4b9197cc8e3a1c01a6f2aa4f4e` |

클라이언트 기준선(이 후보가 동작을 보존해야 하는 상대): `js/jsa.js` `533c96e2…`, `js/jsa-p45.js`(main) `058b98f0…`, `js/jsa-eval.js` `fa84dfb5…`.
PR #79 브랜치의 `js/jsa-p45.js`(`3f6f935b…`)도 `changeStatus` 가 쓰는 `status`·`workflow` 키 집합은 같다(세션 캐시·계정 가드만 변경).

## 4. 기준선 특성화 — 지금 서버가 허용하는 흐름

### 4.1 서버 규칙(기준선)

- `jsa_documents` 정책 4개는 모두 `to authenticated` 이고 조건은 `user_id = auth.uid()` 하나뿐이다
  (select/delete 는 `USING`, insert/update 는 `WITH CHECK`, update 는 양쪽). **역할을 보는 조건이 0개**다.
- 테이블 권한: `authenticated` 에게 `select, insert, update, delete` 부여, `anon` 은 전부 회수.
- `jsa_phase5_workflow.sql` 는 `workflow` 컬럼과 `status` 4값(`draft`/`reviewed`/`approved`/`rejected`) 제약만 더하고
  RLS 정책을 바꾸지 않는다고 주석에 명시한다(실제로도 `create/drop policy` 문장 없음 — 검증 §5).
- `member_profiles`: 본인 행만 `select` 가능. 역할은 `super_admin/admin/member/pending/suspended`.
- `hse_my_role()` 은 프로필 행이 없으면 `coalesce(v_role, 'member')` 로 **`member` 를 돌려준다**(`supabase/member_roles.sql:95`).
  소유자 이메일 예외(`hse_is_owner`)도 있다. → 이 값은 「확인된 역할」의 증거가 될 수 없어 후보의 근거로 쓰지 않는다.
- 결론: **로그인 세션(authenticated)이 있으면 역할과 무관하게 본인 문서의 `status`·`workflow` 를 INSERT·UPDATE 할 수 있다.**

### 4.2 클라이언트 흐름 (기준선 `main`)

| 흐름 | 위치 | 서버로 가는 내용 |
|---|---|---|
| 게스트(비로그인) 저장·불러오기 | `js/jsa.js` 게스트 저장소 | DB 요청 없음(localStorage 만). `anon` 권한도 회수 상태 |
| 본인 문서 목록 | `js/jsa.js:4964` `fetchRemote` → `select('*')` | `select` 본인 행, 응답 `user_id === 현재 uid` 만 채택 |
| 저장(신규) | `js/jsa.js:4842` `recToRow` → `:5210` `insert(row)` | `status` = `draft` 또는 `reviewed`(`:4888`), `workflow` = `{save?, analysis?}`(`:4850`,`:4855`) |
| 저장(수정·자동저장) | `js/jsa.js:5103` `saveDoc` → `:5139`/`:5141` `update(row)` | 같은 `row` 전체. 참고 사진 있으면 `updated_at` CAS |
| 저장 응답 유실 복구 | `js/jsa.js:5072` `contains('workflow', { save: { key } })` | **`workflow.save.key` 를 조건으로 SELECT** |
| 삭제 | `js/jsa.js:5302` `delete().eq('id', rec.id)` | 본인 행 삭제(상태 무관) |
| Phase 5 상태 전이 | `js/jsa-p45.js:1493` `changeStatus` → `:1516` `update({status, workflow})` | `next` ∈ draft/reviewed/approved/rejected. `workflow` 에 `author`·`reviewed`/`approved`/`rejected`(`:1502`,`:1503`,`:1506`,`:1509`)·`history`(`:1473`) 기록 |
| 평가 규칙 보관함(`jsa_eval_profiles`) | `js/jsa-eval.js:669` select · `:726` insert · `:778` delete | `name`·`kind`·`rules`(비식별 JSON). 현재 코드에 update 호출 없음. insert 실패 시 계정 전용 로컬로 대체(`:741`) |

`workflow` JSON 의 최상위 키는 클라이언트가 쓰는 것만 세면 두 무리(+ PR #89 법정 기록)다.

- **namespaced 저장 보조 키**: `analysis`(분석 근거, `jsa.js`), `save`(저장 멱등 키, `jsa.js`)
- **R5 — PR #89 법정 기록 키**: `compliance` — PR #89(`39763122`, 별도 Draft 브랜치 `pickle/ra-fine-compliance-fields-20270101`) `jsa.js` 의 `RA_META_KEYS` 10키(`raType`·`raDate`·`raOwner`·`raParticipants`·`raRep`·`raJoinMethod`·`raSharePlan`·`raShareResult`·`raShareTarget`·`raImproveDone`)를 모두 `trim()` 한 **문자열**로 담는다. PR #89 는 값이 하나도 없으면 `workflow.compliance` 키를 만들지 않는다. `main` 에는 아직 병합되지 않았고, PR #88 과 함께 반영될 때의 연동 계약이 R5 다(§5.9).
- **표시 워크플로 키**: `author` · `reviewed` · `approved` · `rejected` · `history` (`jsa-p45.js`)

클라이언트의 `authState === 'member'` 는 **로그인 세션 있음**을 뜻할 뿐 확인된 역할이 아니다(`js/jsa.js:4638`).
`js/auth.js` 는 별도로 `roleConfirmed`(서버 `hse_my_role`/`sync_my_member_profile` 응답)를 들지만 화면 표시용이고, 그 값도
프로필 없음 → `member` 폴백을 포함한다. **역할 경계는 서버(RLS)에서만 강제할 수 있다.**

### 4.3 기준선에서 문제가 되는 행동

`pending`·`suspended`·프로필 없는 `authenticated` 계정이 본인 문서에 대해 다음을 할 수 있다.

- `status='reviewed'|'approved'|'rejected'` INSERT·UPDATE, `workflow` 에 `approved`·`rejected`·`history` 기록
- `draft` 라도 `workflow` 에 임의 키 기록, `workflow` 를 객체가 아닌 값으로 기록

또한 R1 초안의 UPDATE 정책은 `USING (true)` 라서 **갱신 전 행(OLD)을 보지 않았다**. 그래서 미확인 역할이 이미 `reviewed`/`approved`/`rejected` 이거나
표시 워크플로 키가 든 `draft` 행을 `draft` + `{}` 로 되돌리는 UPDATE 한 번으로 표시 이력을 지울 수 있었다(릴리 R2 지적).
R2 는 UPDATE `USING` 도 같은 판정식으로 검사해 이 `protected → basic-draft` 경로(216조합 중 24조합)를 차단한다.

이번 후보는 이 부분만 막는다. 기존 침해 사례가 확인된 것은 아니며(릴리 대조와 같은 판단), 배포된 정책의 실측도 이 Draft 범위 밖이다.

## 5. 후보 설계

### 5.1 추가하는 객체 (전부 `public`, JSA 전용)

```sql
-- 1-1) 확인된 승인 역할 — member_profiles 직접 조회, 폴백 없음 · R4 SECURITY INVOKER
create or replace function public.jsa_confirmed_role()
returns text language sql stable security invoker
set search_path = public, pg_temp as $$
  select mp.role from public.member_profiles mp
   where mp.user_id = auth.uid()
     and mp.role in ('member', 'admin', 'super_admin')
   limit 1
$$;

-- 1-2) 「기본 초안 상태」인가 — status='draft' + workflow 객체 + 최상위 키가 analysis·save·compliance 뿐
--      compliance(R5)는 객체 + PR #89 허용 10키뿐 + 값 모두 문자열만 · 중첩 CASE 가드 · SECURITY INVOKER
create or replace function public.jsa_draft_only_state(p_status text, p_workflow jsonb)
returns boolean language sql stable security invoker
set search_path = public, pg_temp as $$
  select case
           when p_status = 'draft'
            and jsonb_typeof(p_workflow) = 'object'
           then case
                  when (p_workflow - 'analysis' - 'save' - 'compliance') <> '{}'::jsonb then false
                  when not (p_workflow ? 'compliance') then true
                  when jsonb_typeof(p_workflow -> 'compliance') <> 'object' then false
                  when ((p_workflow -> 'compliance') - 'raType' - 'raDate' - 'raOwner' - 'raParticipants'
                        - 'raRep' - 'raJoinMethod' - 'raSharePlan' - 'raShareResult' - 'raShareTarget'
                        - 'raImproveDone') <> '{}'::jsonb then false
                  else not exists (
                    select 1
                      from jsonb_each(p_workflow -> 'compliance') as e(key, value)
                     where jsonb_typeof(e.value) <> 'string'
                  )
                end
           else false
         end
$$;

revoke all on function public.jsa_confirmed_role() from public, anon;
revoke all on function public.jsa_draft_only_state(text, jsonb) from public, anon;
grant execute on function public.jsa_confirmed_role() to authenticated;
grant execute on function public.jsa_draft_only_state(text, jsonb) to authenticated;

-- 2) 기존 정책 4개는 그대로. RESTRICTIVE 2개만 추가(기존 permissive 와 AND).
create policy jsa_documents_role_boundary_insert on public.jsa_documents
  as restrictive for insert to authenticated
  with check (public.jsa_confirmed_role() is not null
              or public.jsa_draft_only_state(status, workflow));

create policy jsa_documents_role_boundary_update on public.jsa_documents
  as restrictive for update to authenticated
  using (public.jsa_confirmed_role() is not null
         or public.jsa_draft_only_state(status, workflow))   -- OLD 행
  with check (public.jsa_confirmed_role() is not null
              or public.jsa_draft_only_state(status, workflow)); -- NEW 행
```

(실제 파일에는 `drop policy if exists` 선행 · `begin; … commit;` · 주석이 더 있다. 위는 요지.)

### 5.2 판정식

INSERT 는 새 행(NEW)에 대해,

```
소유자 조건(기존 permissive)                         user_id = auth.uid()
  AND  역할 경계(새 RESTRICTIVE)                     jsa_confirmed_role() IS NOT NULL
                                                      OR jsa_draft_only_state(status, workflow)   -- NEW
```

UPDATE 는 **갱신 전 기존 행(OLD, `USING`)** 과 **갱신 후 새 행(NEW, `WITH CHECK`)** 모두에 같은 식을 건다(R2).

```
기존 permissive (UPDATE)                             user_id = auth.uid()
  AND  RESTRICTIVE USING (OLD 행)                    jsa_confirmed_role() IS NOT NULL
                                                      OR jsa_draft_only_state(OLD.status, OLD.workflow)
  AND  RESTRICTIVE WITH CHECK (NEW 행)               jsa_confirmed_role() IS NOT NULL
                                                      OR jsa_draft_only_state(NEW.status, NEW.workflow)
```

- **확인된 승인 역할**(`member`·`admin`·`super_admin`): 상태·워크플로 값에 제한 없음 → 기준선과 동일(기능 저하 0).
- **pending · suspended · 프로필 없음**: OLD 행과 NEW 행이 **모두 「기본 초안 상태」** 일 때만 UPDATE 가 통과한다.
  - `status = 'draft'` 이고 `workflow` 가 JSON 객체이며 최상위 키가 `analysis`·`save`·`compliance` 뿐일 때만 참.
  - **R5 `compliance` 규칙**: 키가 없으면 통과. 있으면 ① JSON 객체 ② 허용 키는 PR #89 `RA_META_KEYS` 10개(`raType`·`raDate`·`raOwner`·`raParticipants`·`raRep`·`raJoinMethod`·`raSharePlan`·`raShareResult`·`raShareTarget`·`raImproveDone`)뿐 ③ 값은 모두 JSON 문자열 — 셋 다 만족할 때만 참. 빈 객체 `{}` 는 승인 의미가 없어 구조상 통과한다. 승인/반려/결재/이력/상태 키(`approved`·`history`·`status`·`role`·`reviewer`·`rejected` 등)는 compliance 안팎 어디에 있든 허용 목록 밖이라 거짓.
  - `reviewed`/`approved`/`rejected`, 표시 워크플로 키(`author`·`reviewed`·`approved`·`rejected`·`history`),
    모르는 키, 객체가 아닌 `workflow`, `NULL`, 비객체·비문자열 `compliance` → 거짓. **fail-closed**(허용 목록에 없는 것은 전부 거부).
  - 따라서 미확인 역할은 ① 보호 행(기존 비초안 행·표시 워크플로가 든 draft 행)을 초기화·수정할 수 없고(`USING` 필터 → 0행),
    ② 초안 행을 보호 상태로 바꿀 수 없으며(`WITH CHECK` → `42501`), ③ 초안 → 초안 저장·자동저장은 그대로 된다.
- `jsa_draft_only_state` 는 바깥 `CASE WHEN p_status = 'draft' AND jsonb_typeof(p_workflow) = 'object' THEN (중첩 CASE) ELSE false END`
  가드로, 스칼라·배열·문자열·`NULL` workflow 에서 jsonb 빼기 연산을 실행하지 않고 결정적 `false` 를 돌려준다(예외 없음).
  R5 의 **중첩 `CASE`** 는 순서대로 ① 최상위 잔여 키 검사 → ② `NOT (p_workflow ? 'compliance')` 이면 `true` → ③ `jsonb_typeof(p_workflow -> 'compliance') <> 'object'` 이면 `false` → ④ compliance 잔여 키 검사 → `ELSE NOT EXISTS (SELECT 1 FROM jsonb_each(...) e(key,value) WHERE jsonb_typeof(e.value) <> 'string')`.
  `CASE` 의 WHEN 순서가 평가 순서를 보장하므로 compliance 가 스칼라·배열·`NULL` 일 때 `-` 연산·`jsonb_each` 가 실행되지 않는다(예외 없음).
- 두 함수 모두 **`SECURITY INVOKER`**(R4, `prosecdef=false`)로 실행된다. `jsa_confirmed_role()` 은 호출자 `authenticated` 권한으로
  `public.member_profiles` 를 조회한다 — 호출자의 `member_profiles` SELECT 권한과 본인 행 RLS(`member_profiles_self_read`,
  `using (user_id = auth.uid())`)로 본인 행만 보이며, 본문의 `mp.user_id = auth.uid()` 조건이 다시 본인 행만 고른다.
  `hse_my_role()` 은 호출하지 않으므로 그 실행 권한·폴백(`'member'`)에 의존하지 않는다(상세 §12.1).
- `select`·`delete` 는 기존 정책 그대로(역할 조건 없음).
- `anon`: 테이블 권한이 이미 회수되어 있어 그대로 거부(변화 없음).

### 5.3 왜 «기존 정책 교체»가 아니라 «RESTRICTIVE 추가»인가

- 기존 permissive 정책 4개·테이블 권한·컬럼·트리거를 **바이트 그대로** 둔다. 릴리가 고정한 기준선 핀과 diff 가 쉽게 검증된다.
- PostgreSQL 에서 같은 명령에 permissive 정책 여러 개는 OR, restrictive 정책은 AND 로 결합된다. 기존 소유자 허용은 그대로,
  그 위에 역할 조건이 AND 로 얹힌다.
- 롤백이 «더한 것만 제거»로 끝난다(§11). 기준선 정책을 다시 쓰지 않으므로 롤백 오작성 위험이 없다.

### 5.4 왜 트리거를 쓰지 않았나

- 트리거는 테이블 소유자·`service_role`·`postgres` 세션에서도 발화한다. 그러면 신뢰 서비스 역할을 따로 예외 처리해야 하고
  백필·운영 작업이 막힐 수 있다.
- RLS 는 `BYPASSRLS`(서비스 역할)와 테이블 소유자에게 적용되지 않으므로 **후보는 신뢰 서비스 역할에 영향이 없다**(매트릭스 `service`).
- RLS 의 INSERT `WITH CHECK`(NEW) · UPDATE `USING`(OLD) + `WITH CHECK`(NEW) 로 충분하다. R2 에서 UPDATE `USING` 에 같은 판정식을 걸어
  「보호 행 → 초안 초기화」를 막는다. 트리거 없이 정책만으로 OLD·NEW 양쪽을 검사한다.

### 5.5 이 후보가 바꾸지 않는 것

- 기존 정책 4개, 테이블 권한, 컬럼·제약·인덱스·트리거(`jsa_touch_updated_at` 그대로), 데이터
- `hse_my_role`·`hse_is_admin`·`hse_can_post`·`hse_is_owner`·`hse_is_super`·`hse_is_owner` 등 공용 함수와 `member_profiles`
- `jsa_eval_profiles` 및 그 정책, `risk_*`·`edu_*`·`hse_posts`·`hse_comments` 등 다른 테이블
- 클라이언트 코드 일체(`js/jsa.js`, `js/jsa-p45.js`, `js/jsa-eval.js`, `jsa.html`) — PR #79 포함 무접촉

### 5.6 거부될 때 클라이언트가 보는 것 — `USING` 0행 vs `WITH CHECK` 42501

- **`WITH CHECK` 불통과**(INSERT, 또는 UPDATE 에서 OLD 는 통과했지만 NEW 가 보호 상태): PostgreSQL 이
  SQLSTATE `42501`(`new row violates row-level security policy for table "jsa_documents"`)로 거부하고, PostgREST/Supabase JS 는
  이것을 `error.message` 로 돌려준다. `jsa.js` `saveDoc` 과 `jsa-p45.js` `changeStatus` 는 이미 `error.message` 를 오류로 표시한다.
- **`USING` 불통과**(UPDATE 대상 OLD 행이 보호 행): PostgreSQL 은 오류가 아니라 **정책 필터**로 그 행을 갱신 대상에서 제외한다.
  SQL 오류(SQLSTATE) 없이 **0행 갱신**이 성공으로 끝난다. 현재 클라이언트는 `update(...).select(...).single()` 로 응답을 받으므로
  이때 PostgREST 가 `PGRST116`(0행) 오류를 돌려주어 실패로 표시되지만, SQL 수준의 결과는 `42501` 과 다르다.
  `USING` 불통과는 42501 을 내지 않고 0행으로 필터된다는 점을 구분해 기재한다.
- **사용자용 안내 문구 개선**(예: 「승인된 회원만 상태를 바꿀 수 있습니다」)은 클라이언트 변경이라 이 후보 범위 밖이다.
  뮤즈 P2 항목으로 분리한다(릴리 지시와 동일: 숨은 기록을 노출하지 않는 범위에서 별도 처리).

### 5.7 역할 판정 시점과 트랜잭션 한계

- `jsa_confirmed_role()` 은 `STABLE` SQL 함수로, 실행 중인 **문장(statement) 시작 시점의 스냅샷**에서 `member_profiles` 를 읽는다.
  READ COMMITTED 의 각 문장은 새 스냅샷을 쓰므로 문장마다 역할을 다시 판정한다.
- 그러나 **문장(statement) 시작 역할 스냅샷은 이미 진행 중인 트랜잭션·문장을 소급해 취소하지 못한다**.
  역할이 `pending`/`suspended` 로 바뀌기 전에 시작된 문장·트랜잭션이 이미 통과시킨 쓰기는 그대로 남는다.
  경계는 앞으로의 문장을 막을 뿐, 진행 중이던 DB 트랜잭션의 판정을 되돌리지 않는다.
- 이 후보는 변경 불가 감사 로그·기업 결재(서명·승인자 지정·이력 보존)·역할 변경 즉시 무효화 기능을 제공하지 않는다.
  그런 요구는 별도 설계와 정책 결정이 필요한 미승인 범위다.

### 5.8 R3/R4 fail-closed 카탈로그 preflight (설치·롤백 전 상태 판별)

릴리 `#8264049435` 지적: 후보는 `CREATE OR REPLACE FUNCTION` 과 `DROP POLICY IF EXISTS` 로 4개 이름을 쓰고, 롤백은 같은 이름을 무조건 지운다. 같은 이름·시그니처의 객체가 다른 소유자·정의·ACL 로 이미 있으면 적용이 덮어쓰고 롤백은 복원하지 못한다. 그래서 후보·롤백 SQL 모두 `begin;` 직후·모든 DDL/DROP 앞에 **읽기 전용 fail-closed 카탈로그 preflight `DO $$ … $$`** 를 둔다.

릴리 R3 정적 지적(`#8264643422`)과 실제 격리 엔진 PGlite 17.5 결과(`#8270102597`, 21/26 PASS · 5 기대 abort 실패)를 반영한 **R4 통합 preflight** 는 다음과 같다. 적용 SQL 과 롤백 SQL 에 **같은 수준**을 적용한다.

| 구분 | 내용 |
|---|---|
| 읽는 카탈로그(읽기 전용, DDL/DML 없음) | `pg_proc`(소유자 `proowner` · 반환형 `prorettype` · 변동성 `provolatile` · `prokind` · `proretset` · `proisstrict` · `proleakproof` · `proparallel` · `pronargdefaults` · `proargmodes` · `proallargtypes` · `proargtypes` · `proargnames` · `prosecdef` · `prolang` · `proconfig` 원본 `text[]` · 원본 `prosrc` · `probin`/`prosqlbody` NULL · `proacl`/`acldefault`/`aclexplode` 직접 ACL · `has_function_privilege` 유효 ACL · `pg_get_functiondef`), `pg_namespace`(public), `pg_roles`(현재 사용자·`authenticated`·`anon`·`service_role`·`anon.rolsuper`), `pg_language`(sql), `pg_class`(`public.jsa_documents`), `pg_policy`(`polname` · `polrelid` · `polpermissive` · `polcmd` · `polroles` · `polqual` · `polwithcheck`), `pg_get_expr` 원본 정책식, `pg_depend`(정책→함수 OID), `to_regprocedure` 시그니처 판별 |
| 후보 객체 4개 | 함수 `public.jsa_confirmed_role()`, `public.jsa_draft_only_state(text, jsonb)` + 정책 `jsa_documents_role_boundary_insert`, `jsa_documents_role_boundary_update` (같은 이름의 다른 시그니처(오버로드)와 `lower(proname)` 기준 대소문자 변형 `public."JSA_CONFIRMED_ROLE"()` 도 충돌로 본다) |

| 상태 | 판별 | 후보 SQL preflight | 롤백 SQL preflight |
|---|---|---|---|
| ① **Clean initial install** | 후보 이름 객체 0개 · 같은 이름 오버로드·대소문자 변형 0개 | 진행(설치) | `DROP IF EXISTS` no-op(이미 없음) |
| ② **Exact known installed candidate** | 4개 모두 스키마·시그니처·소유자·정의·모든 의미 속성·원본 ACL·원본 정책식이 정확히 일치 | 멱등 재적용 진행 | 후보가 만든 것으로 확인 → 삭제 진행 |
| ③ **Unexpected / partial collision** | 일부만 존재(1~3개) · 소유자/정의/속성/ACL/정책식 다름 · 같은 이름 오버로드·대소문자 변형 | `RAISE EXCEPTION` → 트랜잭션 롤백, **변경 0건** | `RAISE EXCEPTION` → 삭제하지 않고 **삭제 0건** |

- **비교 기준(정확 원본, 손실 정규화 없음)** — 동일 이름·시그니처라도 ① 소유자(`proowner` ≠ 현재 실행 역할) 또는 ② 정의·의미 속성이 다르면 중단한다. `pg_proc` 의 `proisstrict`·`proretset`·`prokind`·`proparallel`·`proleakproof`·`pronargdefaults`·`proargmodes`(누락 지적 7종)와 `prosecdef`(둘 다 `false`=SECURITY INVOKER)·`provolatile`·`prorettype`·`proargtypes`·`proallargtypes`(NULL)·`proargnames`·`prolang`·`probin`·`prosqlbody`(NULL), `prosrc` 는 공백 정규화 없이 **원문 그대로** 비교한다. ③ `proconfig` 는 원본 `text[]` 를 `ARRAY['search_path=public, pg_temp']::text[]` 와 정확 비교한다 — `SET search_path = "public, pg_temp"`(따옴표 단일 스키마)는 `search_path="public, pg_temp"` 로 저장되어 일치하지 않는다. ④ `pg_get_functiondef(oid)` 원본 문자열도 정확 대조해 이중 검증한다. ⑤ ACL 또는 ⑥ 정책식이 다르면 중단한다.
- **정책식 정확 비교(손실 정규화 금지)** — `pg_get_expr(polqual/polwithcheck, polrelid)` **원본 문자열**을 대소문자·따옴표·스키마·인자를 보존한 그대로 비교한다. 허용 형태는 정확히 두 정확 문자열 뿐이다 — 현재 `search_path` 에 `public` 이 보이면 `((jsa_confirmed_role() IS NOT NULL) OR jsa_draft_only_state(status, workflow))`, 아니면 `((public.jsa_confirmed_role() IS NOT NULL) OR public.jsa_draft_only_state(status, workflow))`. `lower()`·따옴표 제거·공백/괄호 제거·`public.` 접두 제거 같은 손실 정규화를 쓰지 않으므로 `public."JSA_CONFIRMED_ROLE"()` 는 일치하지 않는다. 추가로 `pg_depend`(classid=`pg_policy`) 에 기록된 정책→함수 의존 OID 가 정확히 후보 함수 2개 OID 인지 확인해, 이름이 같지만 다른 스키마·다른 OID 함수를 참조하는 정책도 차단한다. INSERT 정책은 `USING`(polqual) 이 NULL 이어야 하고, UPDATE 정책은 `USING`·`WITH CHECK` 모두 위 식과 일치해야 한다.
- **ACL 기대값과 유효 ACL** — 직접 ACL 은 `authenticated` EXECUTE(필수), PUBLIC·`anon` 없음, 함수 소유자와 Supabase 기본 권한이 남길 수 있는 `service_role` 외 다른 역할 없음, GRANT OPTION 없음. 여기에 `has_function_privilege(authenticated, oid, 'EXECUTE')`=true · `anon`(비슈퍼유저일 때)=false 로 **역할 상속을 포함한 유효 ACL** 을 확인한다. `aclexplode` 는 직접 부여된 ACL 만 보므로 상속 멤버십으로 생기는 유효 권한은 `has_function_privilege` 로 보완한다(상속 역할 포함 유의사항, §12.1).
- **중단 메시지 가독성(뮤즈 `#8270131940`)** — 모든 `RAISE EXCEPTION` 메시지에 `불일치 항목`, `기대=...`, `실제=...`, `다음 조치` 를 담고 적용은 `변경 0건(트랜잭션 롤백)`, 롤백은 `삭제 0건(트랜잭션 롤백)` 으로 끝난다. 엔진 시험 U02/U17 에서 이 메시지 가독성도 확인한다.
- **R4 회귀 5건 차단** — PGlite 실제 엔진에서 accepted 된 5건을 모두 abort 로 바꾼다. ① 동일 본문 `STRICT`(`proisstrict=true`) 함수 충돌 apply abort ② 같은 충돌 rollback abort ③ 따옴표 단일 스키마 `search_path = "public, pg_temp"` 충돌 apply abort ④ 같은 충돌 rollback abort ⑤ 별도 따옴표 대문자 함수 `public."JSA_CONFIRMED_ROLE"()` 를 참조하는 정책 apply abort. 누락 속성 7종도 각각 다른 값이면 abort 한다.
- **중단 보장** — preflight 가 `RAISE EXCEPTION` 을 내면 같은 트랜잭션(`begin; … commit;`)이 롤백되어 `CREATE OR REPLACE FUNCTION`·`DROP POLICY IF EXISTS`·`CREATE POLICY`·`GRANT/REVOKE`·`COMMENT` 어느 것도 남지 않는다. 카탈로그만 읽으므로 중단 시 변경은 정확히 **0건**이다.
- **한계(미실행)** — 이 블록은 실제 PostgreSQL 엔진에서 실행해 검증하지 않았다(§10.3). 정적 검사는 ① pglast SQL 파서로 `DO` 문장 구문·AST, ② pglast PL/pgSQL 파서로 블록 본문 구문, ③ 카탈로그·의미 속성·원본 ACL·정확 정책식·`pg_get_functiondef`·`pg_depend`·유효 ACL 항목과 `RAISE EXCEPTION` 존재, ④ `DROP`/`CREATE` 보다 preflight 문장이 먼저인지, ⑤ 읽기 전용(DDL/DML 토큰 없음), ⑥ preflight 기대 함수 본문이 후보 SQL 의 실제 함수 본문과 **정확히 같은 원문**인지, ⑦ 손실 정규화 표현(`lower(pg_get_expr`·`regexp_replace(pg_get_expr`·`p.proconfig[1]` 등)이 없는지만 확인한다.
- **R3 초안이 남은 격리 DB 참고** — R3 후보를 이미 적용한 격리 DB에는 `jsa_confirmed_role()` 이 `SECURITY DEFINER`(`prosecdef=true`)로 남아 있어 R4 preflight 가 `prosecdef` 불일치로 중단하는 것이 정상이다(알 수 없는 기존 객체를 덮어쓰지 않는 fail-closed). R3 롤백 파일로 정리하거나 새 격리 DB 에서 R4 를 실행한다. 운영 DB 는 이 후보를 적용한 적이 없다.
- **R5 — 클린 설치 사후 검증(§5.9)**: 사전 preflight 는 clean install(`v_total = 0`)일 때 카탈로그만 보고 조기 반환하므로, 사전 preflight 만으로는 「설치 직후 ACL 이 기대대로 됐는지」를 보장하지 못했다(릴리 `#8270544494` 실제 엔진: `anon→authenticated` 상속 멤버십·`ALTER DEFAULT PRIVILEGES` extra_role 클린 설치가 통과·부여됨). R5 는 DDL 직후·COMMIT 직전 사후 검증 `DO` 블록으로 같은 직접 ACL·유효 권한 검사를 다시 실행한다. **preflight 3상태 판별은 그대로 유지**하고, 사후 검증이 추가된 뒤에도 clean·exact reapply·rollback 정상 경로는 그대로다.
- **R5 — `jsa_draft_only_state` 본문 변경 동기화**: PR #89 `workflow.compliance` 허용으로 `jsa_draft_only_state(text, jsonb)` 의 `prosrc` 가 바뀌었다. 후보·롤백 preflight 의 `$src_draft$` 기대 본문·`pg_get_functiondef` 기대 원문은 새 본문과 **바이트 그대로** 동기화했고, 검증 스크립트가 셋(함수 정의·후보 preflight·롤백 preflight)의 정확 원문 일치를 검사한다. R4 본문(옛 `prosrc`)이 남은 격리 DB 는 R5 롤백 preflight 가 `prosrc` 불일치로 중단하는 것이 정상(fail-closed)이다 — 새 격리 DB 에서 R5 후보를 적용하거나 R4 롤백으로 정리한다.

### 5.9 R5 — DDL 이후 사후 검증 블록과 PR #89 `workflow.compliance` 계약

**A. 클린 설치 사후 ACL·유효 권한 검증 (`#8270544494` 대응)**

릴리 R4 실제 엔진(`#8270544494`)은 27/29 PASS 였다. 기존 26그룹(R3 26/26·회귀 5건 abort·`SECURITY INVOKER` 6역할)은 전부 PASS 였고, 실패 2건은 둘 다 **클린 설치(`v_total = 0`)** 경로였다.

| 실패 | 재현 조건 | 왜 통과했나 | R5 수정 |
|---|---|---|---|
| FAIL 1 | 클린 설치 + 합성 `anon→authenticated` 상속 멤버십(`GRANT authenticated TO anon`) | 사전 preflight 가 `v_total = 0` 에서 조기 반환, DDL 뒤 ACL 검증 없음 → `has_function_privilege('anon', fn, 'EXECUTE') = true` 인 채 설치 | DDL 직후 사후 검증이 `has_function_privilege(v_anon, r.fn_oid, 'EXECUTE')` 를 검사 → `RAISE EXCEPTION` → 트랜잭션 전체 롤백 |
| FAIL 2 | 클린 설치 + `ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO extra_role` | `CREATE FUNCTION` 시 기본 권한이 `proacl` 에 `extra_role` EXECUTE 를 붙임. 사전 preflight 는 객체 0개로 반환 | 사후 검증이 `aclexplode` 직접 ACL(허용: 소유자·`authenticated`·`service_role` 뿐) + `has_function_privilege` 유효 권한(비슈퍼유저 임의 역할 순회)으로 검출 → `RAISE EXCEPTION` → 롤백 |

- **위치** — 후보 SQL 은 `begin;` → ① 사전 preflight `DO` → ② 함수 2개(`CREATE OR REPLACE`, `COMMENT`) → ③ `REVOKE`/`GRANT` 4문 → ④ 정책 2개(`DROP POLICY IF EXISTS`·`CREATE POLICY`) → ⑤ **사후 검증 `DO`(R5)** → `commit;`. 사후 검증은 마지막 DDL 직후·COMMIT 직전, 같은 트랜잭션 안에서 실행된다.
- **검사 항목(읽기 전용, DDL/DML 없음)**
  1. 함수 2개(`public.jsa_confirmed_role()`, `public.jsa_draft_only_state(text, jsonb)`) 존재(`to_regprocedure`), `lower(proname)` 후보 이름 함수가 정확히 2개(오버로드·대소문자 변형 0), `pronamespace`·`proname`·`proowner`·`prorettype`·`prosecdef=false`·`proargnames`·`proconfig` 원본 `text[]`·`prosrc` 원본·`pg_get_functiondef` 원문 일치.
  2. **직접 ACL (`aclexplode(coalesce(proacl, acldefault('f', proowner)))`)** — `is_grantable` 0, `grantee = 0`(PUBLIC) 0, `grantee = anon` 0, 소유자·`authenticated`·`service_role` 외 임의 역할(예: `ALTER DEFAULT PRIVILEGES` 로 붙은 `extra_role`) 0, `grantee = authenticated` 의 `privilege_type = 'EXECUTE'` 존재(not grantable).
  3. **유효 권한 (`has_function_privilege`, 상속 역할 포함)** — `has_function_privilege(v_auth, fn, 'EXECUTE') = true` 필수, 비슈퍼유저 `anon` 은 `false` 필수(`anon→authenticated` 상속 멤버십 포함), `pg_roles` 를 순회해 `rolsuper` 가 아니고 소유자·`authenticated`·`anon`·`service_role` 이 아닌 모든 역할이 `false` 여야 한다(상속·기본 권한·직접 부여 포함).
  4. 정책 2개(`jsa_documents_role_boundary_insert`·`_update`) 존재·`polpermissive=false`·`polcmd`·`polroles={authenticated}`·`pg_get_expr` 원본 정책식·`polwithcheck`/`polqual`·`pg_depend` 참조 함수 OID 2개.
- **실패 시** — `RAISE EXCEPTION 'JSA role-boundary 사후 검증 중단 [DDL 이후 ACL·효과적 권한 불일치] 불일치 항목: % / 기대: … / 실제: … / 다음 조치: … 이번 실행은 변경 0건(트랜잭션 롤백).'` → `begin; … commit;` 전체 롤백으로 **후보 객체 0개 잔존**(함수 2·정책 2 생성 전 상태로 복귀, 기존 정책 4개·권한 불변). 메시지에 `불일치 항목`·`기대=`·`실제=`·`다음 조치`·`변경 0건(트랜잭션 롤백)`·`후보 객체 0개` 를 담는다.
- **하지 않는 것** — 무관한 역할·멤버십·기본 권한(`ALTER DEFAULT PRIVILEGES`)·함수/정책을 바꾸거나 지우지 않는다. 순수 코드에 `ALTER DEFAULT PRIVILEGES`·`ALTER/CREATE/DROP ROLE`·`ALTER FUNCTION/POLICY` 가 0건임을 정적 검사로 확인한다. 롤백 SQL 은 삭제만 하므로 사후 검증 `DO` 없이 사전 preflight 1개만 둔다.

**B. PR #89 `workflow.compliance` 계약 (`#8270613016`, `RA-COMPLIANCE-RLS-01` 대응)**

PR #89(`39763122`) `js/jsa.js` 의 실제 저장 계약을 diff 로 확인한 결과는 다음과 같다(지시서의 예시 키 이름 `assessor`·`participants`… 와 다르므로 **실제 PR #89 원문**을 기준으로 한다).

| 항목 | PR #89 실제 (`39763122`) |
|---|---|
| 저장 위치 | `jsa_documents.workflow` jsonb 의 키 `compliance` (새 컬럼 없음) |
| 허용 키 (10개, `RA_META_KEYS`) | `raType`, `raDate`, `raOwner`, `raParticipants`, `raRep`, `raJoinMethod`, `raSharePlan`, `raShareResult`, `raShareTarget`, `raImproveDone` |
| 값 타입 | 모두 **문자열**(`trim()` 결과). 빈 값은 생략되며 하나도 없으면 `workflow.compliance` 키 자체를 만들지 않는다(`delete wf.compliance`) |
| 공존 | 같은 `workflow` 에 `analysis`·`save` 키와 공존한다(기존 초안·분석 키 보존) |
| 승인 의미 | 없음 — 법정 기록 입력 메타데이터이며 `approved`/`rejected`/`history` 같은 표시 워크플로 키가 아니다 |

R5 `jsa_draft_only_state` 는 `draft` 초안에서 위 법정 기록을 `pending`·`suspended`·프로필 없음도 저장할 수 있게 하되, 다음을 **fail-closed** 로 강제한다.

- 최상위 키 허용 = `analysis` · `save` · `compliance` 뿐. `approved`·`history`·`status`·`role`·`reviewer`·`rejected`·`author`·`memo` 등은 최상위에 있으면 즉시 `false`.
- `compliance` 가 있으면: JSON 객체여야 하고(배열·문자열·`null` → `false`), 키가 위 10개 밖이면 `false`(예: `approved`·`history`·`status`·`role`·`reviewer`·`rejected` 가 compliance 안에 섞이면 차단), 값이 모두 JSON 문자열(`jsonb_typeof = 'string'`)이어야 한다(숫자·객체·배열·null·불리언 → `false`).
- **보호 OLD 행 차단 100% 보존** — UPDATE `USING`(OLD)+`WITH CHECK`(NEW) 는 바뀌지 않았다. 미확인 역할이 기존 `reviewed`/`approved`/`rejected` 또는 표시 워크플로 키가 든 `draft` 행을 `draft`+`{compliance:…}` 로 덮으려 하면 `USING` 필터로 **0행**(`WITH CHECK` 불통과는 `42501`).

## 6. 자기관리 표시 워크플로 vs 기업 결재 (미승인)

| 구분 | 자기관리 표시 워크플로 (self-managed display workflow) | 기업 결재 (enterprise approval) |
|---|---|---|
| 지금 무엇인가 | 본인 문서에 붙이는 **표시 라벨**. `status` 4값 + `workflow.author/reviewed/approved/rejected/history` | 조직이 문서를 공식 승인하는 **권한 행사**와 그 기록 |
| 누가 정하나 | 문서 소유자 본인 (Phase 5 버튼) | 작성자와 다른 승인자·역할·절차 (아직 설계·승인 전) |
| 기준선 서버 | 값만 저장. 아무도 검증하지 않음 | 없음 |
| 이 후보 서버 | **확인된 승인 역할**만 라벨을 바꿀 수 있게 경계를 세움. 라벨의 의미·권위는 여전히 표시용 | **아무것도 구현·허용하지 않음** |
| 이 후보가 보장하는 것 | pending/suspended/프로필 없음은 표시 라벨을 새로 쓰거나 바꾸거나 기존 보호 행을 초기화해 이력을 지울 수 없다(`USING`·`WITH CHECK`) | 없음(미승인 범위) |
| 이 후보가 보장하지 **않는** 것 | 라벨이 실제 결재를 뜻한다는 것, 승인자 신원·서명·시각의 진본성, 라벨 위조 불가(본인 문서는 승인 역할이면 자유), 문장(statement) 시작 전에 이미 진행 중이던 트랜잭션의 소급 취소, 감사 로그 | 승인 워크플로 전체 |

기업 결재를 나중에 하려면 별도 정책 결정과 설계·검증이 필요한 것(이번에 하지 않음):
승인자 역할 모델(작성자≠승인자), 승인 상태를 소유자 UPDATE 에서 분리(예: 승인 전용 RPC/테이블), 변경 불가 감사 기록,
승인·반려 알림, 관리자 화면, 감사 로그 보존, 클라이언트 결재 UI. 이 후보의 `approved`/`rejected` 는 **기업 결재가 아니다**.

## 7. 기준선 vs 후보 매트릭스 (정적 유도 — 실행 결과 아님)

아래 표는 `tests/jsa_role_boundary_candidate_check.py` 가 후보 SQL 의 AST 에서 읽어낸 상수
(승인 역할 `{member, admin, super_admin}`, 허용 namespaced 키 `{analysis, save}`)로 판정식을 그대로 옮겨 **정적으로 유도**한
기대값이다. 실제 PostgreSQL 에서 실행해 확인한 값이 **아니다**(§10 의 U01~U25 미실행). 행 소유자 A 는 자기 문서에,
B 는 A 의 문서에 접근한다.

| ID | 조작(새 행 상태) | 승인 역할 (기준선→후보) | pending/suspended/프로필없음 (기준선→후보) |
|---|---|---|---|
| O1 | 본인 문서 읽기 `select *` | 허용 → 허용 | 허용 → 허용 |
| O2 | 새 초안 INSERT `draft`, `{}` | 허용 → 허용 | 허용 → 허용 |
| O3 | 자동저장 INSERT `draft`, `{save}` | 허용 → 허용 | 허용 → 허용 |
| O4 | 초안 INSERT `draft`, `{analysis,save}` | 허용 → 허용 | 허용 → 허용 |
| O5 | `reviewed` 문서 저장 INSERT `reviewed`, `{analysis,save}` | 허용 → 허용 | **허용 → 거부** |
| O6 | `approved` 로 새 행 INSERT | 허용 → 허용 | **허용 → 거부** |
| O7 | `draft` + 표시 워크플로 키 `{history,author}` | 허용 → 허용 | **허용 → 거부** |
| O8 | `draft` + `workflow` 가 객체 아님(배열 등) | 허용 → 허용 | **허용 → 거부** |
| O9 | `draft` + 모르는 최상위 키 `{memo}` | 허용 → 허용 | **허용 → 거부** |
| O10 | 초안 내용 수정·자동저장 UPDATE `draft`, `{analysis,save}` | 허용 → 허용 | 허용 → 허용 |
| O11 | `changeStatus` draft→reviewed UPDATE | 허용 → 허용 | **허용 → 거부** |
| O12 | `changeStatus` reviewed→approved UPDATE | 허용 → 허용 | **허용 → 거부** |
| O13 | `changeStatus` reviewed→draft(이력 기록 포함) UPDATE | 허용 → 허용 | **허용 → 거부** |
| O14 | 레거시 `reviewed` 행 내용 수정(상태 유지) UPDATE | 허용 → 허용 | **허용 → 거부** |
| O15 | 본인 행 `user_id` 를 타인으로 UPDATE | 거부 → 거부 (기존 `WITH CHECK`) | 거부 → 거부 |
| O16 | 타인(B)의 행 UPDATE | 0행·거부 → 0행·거부 | 0행·거부 → 0행·거부 |
| O17 | 본인 문서 DELETE(상태 무관) | 허용 → 허용 | 허용 → 허용 |
| O18 | 타인의 행 SELECT | 0행·거부 → 0행·거부 | 0행·거부 → 0행·거부 |
| O19 (R2) | 보호 `reviewed` 행을 `draft`+`{}` 로 초기화(표시 이력 삭제) UPDATE | 허용 → 허용 | **R1 허용 → R2 0행 필터(`USING`)** |
| O20 (R2) | 보호 `draft`+표시 워크플로 행을 `draft`+`{}` 로 초기화 UPDATE | 허용 → 허용 | **R1 허용 → R2 0행 필터(`USING`)** |
| O21 (R2) | 보호 `approved` 행을 기본 초안(`draft`+`analysis`·`save`)으로 초기화 UPDATE | 허용 → 허용 | **R1 허용 → R2 0행 필터(`USING`)** |

O1~O18 의 UPDATE 행은 OLD 행을 기본 초안으로 가정한다(O14 는 레거시 `reviewed` 행이 OLD). R2 는 UPDATE `USING` 에서 OLD 행도 같은 식으로 검사하므로, O19~O21 이 새로 차단된다(미확인 역할).

그 밖의 행(정적 유도, 전부 기준선=후보):

| 행 | 기준선 | 후보 | 근거 |
|---|---|---|---|
| `anon` 세션 — 전 조작 | 거부 | 거부 | 테이블 권한 회수 그대로 |
| `B`(타인, 승인 역할·pending 각각) — A 행 전 조작 | 0행·거부 | 0행·거부 | 기존 permissive 소유자 조건 |
| `service_role` · `postgres`(테이블 소유자) | 허용 | 허용 | RLS 우회. 트리거 없음 |
| 게스트(세션 없음, localStorage) | DB 요청 0 | DB 요청 0 | 클라이언트 무변경 |
| `jsa_eval_profiles` 본인 행 select/insert/delete | 허용 | 허용 | 파일 무변경(§9) |

차이 나는 행은 **3 미확인 역할 × 9 상태·워크플로 변경 조작 = 27행** + **3 미확인 역할 × 3 보호→초안 초기화(O19~O21) = 9행**, 합계 **36행**(기준선 허용 → R2 거부)이며, 승인 역할 3종과 모든 초안·읽기·삭제·게스트·서비스 역할 행은 바뀌지 않는다.

### 7.1 216조합 진리표 (6 역할 상태 × 6 OLD × 6 NEW — 정적 유도)

6 역할 상태(`member`·`admin`·`super_admin`·`pending`·`suspended`·프로필 없음) × 6 OLD × 6 NEW = **216조합** 전수.

6 상태: S1 `draft`+`{}`(기본 초안) · S2 `draft`+`{analysis,save}`(기본 초안) · S3 `draft`+표시 워크플로 키(보호) · S4 `reviewed`(보호) · S5 `approved`(보호) · S6 `rejected`(보호).

| 구분 | 기준선(소유자 permissive만) | R1(`USING` true · NEW만 검사) | R2(`USING` OLD + `WITH CHECK` NEW) |
|---|---:|---:|---:|
| 승인 역할 3종(108조합) | 허용 108 | 허용 108 | 허용 108 |
| 미확인 역할 3종(108조합) | 허용 108 | 허용 36 | 허용 12 |
| **합계(216조합)** | **허용 216** | **허용 144** | **허용 120** |

- **R1 → R2 차이 24조합** = 미확인 역할(3) × 보호 OLD 4(S3~S6) × 기본 초안 NEW 2(S1·S2). R1 은 이 24조합을 허용해 **보호 → 기본 초안** 초기화로 표시 이력을 지울 수 있었고, R2 는 `USING` 필터로 차단한다(0행).
- **보호 → 초안 초기화**(O19~O21): 기준선 허용 · R1 허용 → **R2 거부(0행)**.
- **역할 강등**(승인 역할이던 사용자가 `pending`/`suspended`/프로필 없음이 된 뒤): 기존 보호 행에 대한 UPDATE 는 NEW 가 무엇이든 R2 전부 차단(미확인 72조합). 행은 남아 **읽기·삭제만** 가능하고 자동 강등은 없다.
- **초안 정상 저장**(미확인 역할 · OLD 기본 초안 → NEW 기본 초안, 12조합): 기준선·R1·R2 모두 허용 — 기능 저하 없음.
- 미확인 역할의 NEW 보호 상태 쓰기(기본 초안→보호 24 + 보호→보호 48 = 72조합): 기준선 허용 → R1·R2 모두 거부(`WITH CHECK` 42501).
- R5 `workflow.compliance` 는 위 S1~S6 에 없는 새 키다. 기본 초안의 정의가 «최상위 키 analysis·save·compliance» 로 넓어진 것 외에 R2 의 216조합 결과(216·144·120·차이 24)는 그대로다. compliance 포함 payload 는 아래 §7.2 에서 6역할 전수로 따로 검증한다.

### 7.2 R5 — 6역할 × 기존/신규(PR #89 `workflow.compliance`) payload 매트릭스 (정적 유도)

6 역할(`member`·`admin`·`super_admin`·`pending`·`suspended`·프로필 없음) × 27 payload(기존 8 + 신규 PR #89 19) = **162셀 × INSERT/UPDATE = 324판정**. UPDATE 는 OLD=`draft`+`{}`(기본 초안) 를 가정한 소유자 본인 행이다. 값은 모두 `tests/jsa_role_boundary_candidate_check.py` 가 함수 AST 상수에서 유도한 모델 판정이며 실제 엔진 실행 결과가 아니다.

**payload 목록**

| ID | 구분 | status | workflow | safe(초안 허용) | 의미 |
|---|---|---|---|---|---|
| E1 | 기존 | draft | `{}` | 허용 | 기본 초안 |
| E2 | 기존 | draft | `{save}` | 허용 | 자동저장 |
| E3 | 기존 | draft | `{analysis, save}` | 허용 | 초안(분석·저장) |
| E4 | 기존 | draft | `{author, history}` | 거부 | 표시 워크플로 키 |
| E5 | 기존 | reviewed | `{author, reviewed, history}` | 거부 | reviewed |
| E6 | 기존 | approved | `{author, approved, history}` | 거부 | approved |
| E7 | 기존 | draft | `{memo}` | 거부 | 모르는 최상위 키 |
| E8 | 기존 | draft | 배열(비객체) | 거부 | workflow 비객체 |
| C1 | 신규 | draft | `{compliance: 10키 전부 문자열}` | 허용 | PR #89 법정 기록 전체 |
| C2 | 신규 | draft | `{analysis, save, compliance}` | 허용 | 기존 초안 키와 공존 |
| C3 | 신규 | draft | `{compliance: {raType, raDate}}` | 허용 | PR #89 부분 키(문자열) |
| C4 | 신규 | draft | `{compliance: {}}` | 허용 | 빈 compliance(승인 의미 없음) |
| C5~C10 | 신규 | draft | compliance 안 `approved`·`history`·`status`·`role`·`reviewer`·`rejected` | 거부 | 승인/반려/결재/이력/상태/역할 키 |
| C11~C12 | 신규 | draft | compliance 값이 number·object | 거부 | 비문자열 값 |
| C13~C15 | 신규 | draft | compliance 가 배열·문자열·null | 거부 | 비객체 compliance |
| C16~C18 | 신규 | draft | compliance + 최상위 `approved`·`history`·`memo` | 거부 | compliance 밖 승인 키·모르는 키 |
| C19 | 신규 | reviewed | `{compliance: 10키}` | 거부 | status reviewed + compliance |

**역할별 결과 (정적 모델)**

| 역할 | INSERT 허용 | UPDATE(OLD draft+`{}`) 허용 | 허용 payload | 거부 payload |
|---|---:|---:|---|---|
| `member` · `admin` · `super_admin` (각각) | 27/27 | 27/27 | 전부(기존 8 + 신규 19) — 기준선과 동일 | 0 |
| `pending` | 7/27 | 7/27 | E1·E2·E3 + C1~C4 | E4~E8 + C5~C19 (20종) |
| `suspended` | 7/27 | 7/27 | E1·E2·E3 + C1~C4 | 20종 |
| 프로필 없음 | 7/27 | 7/27 | E1·E2·E3 + C1~C4 | 20종 |

- **RA-COMPLIANCE-RLS-01 해소** — PR #89 가 실제로 저장하는 정상 법정기록(C1·C2·C3·C4)은 `pending`·`suspended`·프로필 없음도 INSERT·UPDATE 모두 허용된다. 릴리가 재현한 6건 거부는 정적 모델에서 0건으로 바뀐다.
- **차단 유지** — C5~C19(신규 15종)는 미확인 역할에서 전부 거부다. 승인/반려/이력/상태 키는 compliance 안팎 어디에 있어도, 값이 문자열이 아니거나 compliance 가 객체가 아니어도, 최상위에 승인 키가 있어도 `false` 다.
- **승인 역할 3종** — 전 27 payload 허용(81셀×POST/UPDATE=162판정). 기능 저하 0.
- **보호 OLD 행 → compliance-only 초안 차단** — 6역할 × 보호 OLD 3(S3 `draft`+표시 워크플로 · S4 `reviewed` · S5 `approved`) × NEW 2(C1 compliance 전용 · C2 compliance+analysis) = **36셀**. 승인 역할 18셀 허용, 미확인 역할 18셀 **거부**(UPDATE `USING` 필터 0행) — R2 보호 100% 보존.
- **미확인 역할 compliance 초안 수정** — OLD `draft`+`{compliance}` → NEW C1/C2 는 허용(법정 기록 수정 가능). 여기에 `approved`/`history` 를 더하면 `42501`.

## 8. 레거시 행 영향과 적용 전 점검

후보 적용 전에 `pending`·`suspended`·프로필 없음 계정이 이미 `reviewed` 이상(또는 표시 워크플로 키가 든) 행을 만들어 두었다면:

- **읽기·삭제는 그대로 된다**(select/delete 정책 무변경). 문서는 사라지지 않는다.
- 그 행을 **내용만 고쳐 저장하면 거부**된다(새 행이 여전히 `reviewed`, `workflow` 에 분석 키만 있어도 O14 = 거부, `WITH CHECK` → `42501`).
  `jsa.js` `recToRow` 는 `reviewed` 를 그대로 다시 쓰므로 클라이언트 저장도 실패로 표시된다.
  (R5: `draft` 초안에 `workflow.compliance` 가 붙어 있어도 「기본 초안 상태」라 저장은 그대로 통과한다 — §7.2 C1~C4.)
- `jsa-p45.js` `changeStatus(draft)` 도 `history`·`author` 를 남기므로 미확인 역할은 UI 로 되돌릴 수 없다(O13).
- **R2 에서는 본인이 그 행을 `draft`+`{}` 로 초기화하는 것도 차단된다** — UPDATE `USING` 이 OLD 행(보호 행)에서 실패해 **0행 필터**(SQL 오류 아님)가 된다(U14, 미확인 역할 초기화 차단).
  레거시 비초안 행은 미확인 역할에게 **읽기·삭제만** 허용되고 자동 강등은 없다.
- 정리 경로는 `service_role`·`postgres`(또는 승인된 운영 절차)로 `status='draft'`, `workflow='{}'`(또는 analysis/save 만)로 만드는 것이 전부다.
- 후보 파일은 **데이터를 바꾸지 않는다**. 자동 강등 마이그레이션도 넣지 않았다(정책 결정 사항).

적용 전 읽기 전용 점검(운영 DB 에서 실행할지는 별도 승인 — 이 Draft 는 실행하지 않았다):

```sql
-- 1) 소유자 역할별·상태별 분포
select coalesce(mp.role, '(프로필 없음)') as owner_role, d.status, count(*)
  from public.jsa_documents d
  left join public.member_profiles mp on mp.user_id = d.user_id
 group by 1, 2
 order by 1, 2;

-- 2) 후보 적용 시 «읽기만 되고 내용 수정은 거부»될 후보 행
select d.id, d.user_id, coalesce(mp.role, '(프로필 없음)') as owner_role,
       d.status, jsonb_object_keys(d.workflow) as workflow_key, d.updated_at
  from public.jsa_documents d
  left join public.member_profiles mp on mp.user_id = d.user_id
 where coalesce(mp.role, '') not in ('member', 'admin', 'super_admin')
   and (d.status <> 'draft'
        or jsonb_typeof(d.workflow) <> 'object'
        or (d.workflow - 'analysis' - 'save' - 'compliance') <> '{}'::jsonb
        or (d.workflow ? 'compliance' and (
              jsonb_typeof(d.workflow -> 'compliance') <> 'object'
              or ((d.workflow -> 'compliance') - 'raType' - 'raDate' - 'raOwner' - 'raParticipants' - 'raRep'
                  - 'raJoinMethod' - 'raSharePlan' - 'raShareResult' - 'raShareTarget' - 'raImproveDone') <> '{}'::jsonb
              or exists (select 1 from jsonb_each(d.workflow -> 'compliance') e where jsonb_typeof(e.value) <> 'string')
           )))
 order by d.updated_at desc;
```

2번 결과가 0행이면 레거시 영향이 없다. 행이 있으면 §12 의 결정 P-3(그대로 두고 읽기·삭제만 허용 / 서비스 역할로 초안 강등)을 정한다.

## 9. `jsa_eval_profiles` 별도 평가 (이 후보에서 변경 없음)

**현재(기준선)**: 정책 4개 모두 `user_id = auth.uid()` 소유자 조건만 있고 역할 조건은 없다. `authenticated` CRUD, `anon` 회수.
클라이언트(`js/jsa-eval.js`)는 로그인 세션이 있으면 자기 행을 `select`(`:669`)·`insert`(`:726`)·`delete`(`:778`) 하고,
**insert 가 실패하면 계정 전용 브라우저 보관함으로 자동 대체**한다(`:741`). 즉 이 표에 역할 경계를 걸어도 클라이언트는 깨지지 않고
동기화만 꺼진다.

**저장 내용**: 회사 위험성평가 표준 문서에서 뽑은 **비식별 평가 규칙 JSON**(기법·척도·등식·등급 기준·양식 열 이름)과 사용자가 붙인 이름.
원본 문서는 저장하지 않는다. `status`·`workflow` 같은 **승인 의미의 상태가 없다**. 다른 사용자·관리자에게 노출되지도 않는다.

**제품상 역할 요구 — 선택지**

| 안 | 내용 | 장점 | 단점 / 비용 |
|---|---|---|---|
| A. 현행 유지 | 로그인한 본인 행 CRUD(승인 역할 무관) | 기준선 보존, 변경 0 | `pending`·`suspended` 도 기기 간 동기화 가능. 단, 개인 설정 수준이라 남용 표면이 작다 |
| B. 확인된 승인 역할만 | `jsa_confirmed_role() is not null` 일 때만 DB 저장. 그 외는 로컬 보관함 | `jsa_documents` 와 같은 «승인 회원만 계정 기능» 일관성 | `pending` 은 가입 직후 동기화를 못 하고 로컬로만 저장(클라이언트는 자동 대체하므로 오류는 아님) |
| C. admin/super_admin 만 | 관리자만 | — | 대상이 틀렸다. 이 표는 **모든 회원의 개인 설정**이다 |

**이 후보의 판단**: 이 표에는 승인·표시 같은 권위 있는 상태가 없어 「역할 경계」의 이유(승인 라벨을 미확인 계정이 못 쓰게)가
직접 적용되지 않는다. 그리고 어떤 안이든 클라이언트 동작을 바꾸지 않아도 되지만 제품 의미가 달라진다(동기화 가능 여부).
따라서 **변경하지 않고 결정 항목 P-4 로 남긴다**. 릴리 지시(「정확한 제품 역할 요구를 별도 평가한 뒤에만 변경」)와 같다.
권고: 지금은 A 유지, 「승인 회원만 계정 동기화」라는 제품 규칙을 정하면 B 를 별도 후보로.

## 10. 검증 — 실행한 것과 실행하지 못한 것

### 10.1 이 환경 확인(설치 0)

| 엔진/도구 | 확인 결과 | 사용 |
|---|---|---|
| `psql` | 18.7 **클라이언트만** (`/usr/bin/psql`) | 서버 없음 → SQL 실행 불가 |
| PostgreSQL 서버 | `/usr/lib/postgresql/18/bin` 에 `postgres`·`initdb`·`pg_ctl` **없음** (클라이언트 유틸만 19개) | 사용 불가 |
| `@electric-sql/pglite` | 미설치, `node_modules` 없음, `node` 는 `.tools` 의 v22 만 | 설치 금지 → 미사용 |
| docker · podman · supabase CLI | 없음 | 미사용 |
| SQLite (Python 내장 3.46.1) | 있음 | PostgreSQL RLS·`SECURITY DEFINER`·jsonb·plpgsql 을 실행할 수 없어 **대체 실행으로 쓰지 않음** |
| `pglast` 8.9 (Python, **이미 설치됨**) | 있음 | 실제 PostgreSQL 파서(libpg_query)로 구문 파싱·AST 검사에 사용 |

### 10.2 실행한 검증 — `python3 tests/jsa_role_boundary_candidate_check.py`

결과: **통과 235 · 실패 0** (exit 0). 실행 테스트 25건은 「미실행」으로 별도 표시.

검증 내용:

1. **핀 고정** — 릴리 PR #79 R4 7개 blob 핀이 이 저장소 기준선 파일과 일치(blob SHA-1·sha256 이중).
2. **실제 PostgreSQL 파서 구문 검증** — 후보 16문장·롤백 7문장·기준선 3파일이 pglast 파싱 성공. 후보 `DO` 블록 2개(R3 사전 preflight·R5 사후 검증)·롤백 `DO` 1개 본문은 pglast PL/pgSQL 파서로도 구문 파싱 성공.
3. **변경 범위** — 문장 종류는 트랜잭션·`DO` 2(사전 preflight 1 + R5 사후 검증 1)·함수 2·주석 2·권한 4·정책 DROP 2·정책 2뿐. 테이블·인덱스·트리거·뷰 변경 0, DML 0. 순수 코드에 `ALTER DEFAULT PRIVILEGES`·역할/기본 권한 변경 0.
   AST 의 테이블 참조는 `public.jsa_documents` 하나. 순수 코드에 금지 토큰(`hse_*`·다른 테이블·`jsa_eval_profiles`·DDL/DML) 0.
4. **함수 계약** — `jsa_confirmed_role`: `text`, sql, stable, **`SECURITY INVOKER`**(R4, `prosecdef=false`), `search_path=public,pg_temp`, `public.member_profiles`
   직접 조회, 승인 역할 3종 IN, `auth.uid()` 일치, COALESCE/CASE 없음(폴백 없음), `LIMIT 1`.
   `jsa_draft_only_state`: boolean, sql, stable, `SECURITY INVOKER`, `search_path` 고정, 인자 `(text, jsonb)`, 테이블 조회 0,
   `jsonb_typeof`·`'draft'`·`'object'`·`'{}'`. **R2 CASE 가드 AST** — 최상위 식이 searched `CASE`,
   `WHEN p_status = 'draft' AND jsonb_typeof(p_workflow) = 'object'`, `ELSE false`, jsonb 빼기(`-`)는 `CASE THEN` 안에만 위치(비객체·NULL 에서 예외 없음).
   **R5 중첩 CASE AST** — 최상위 키 `{analysis, save, compliance}`, compliance 허용 키 = PR #89 `RA_META_KEYS` 10개, 승인/이력/상태 키 허용 목록 0개. ① 최상위 잔여 키 `<> '{}'` → false ② `NOT (p_workflow ? 'compliance')` → true ③ `jsonb_typeof(p_workflow -> 'compliance') <> 'object'` → false ④ compliance 잔여 키 `<> '{}'` → false, ELSE `NOT EXISTS (SELECT 1 FROM jsonb_each(p_workflow -> 'compliance') e(key,value) WHERE jsonb_typeof(e.value) <> 'string')` — ③이 ④·jsonb_each 보다 먼저(비객체에서 예외 없음).
   EXECUTE 는 PUBLIC·anon 회수, authenticated 만.
5. **정책 계약** — 두 정책 모두 RESTRICTIVE, `TO authenticated`, `WITH CHECK` 가 `jsa_confirmed_role() IS NOT NULL OR
   jsa_draft_only_state(status, workflow)`, INSERT `USING` 없음, UPDATE `USING` 이 `WITH CHECK` 와 **동일 판정식**(AST: `OR(확인역할 IS NOT NULL, 기본초안상태(status, workflow))` — OLD·NEW 모두 보호), `DROP IF EXISTS` 선행.
   기준선 정책 4개가 `user_id = auth.uid()` 만 쓰고 역할 조건이 0임을 AST 로 확인. 기준선 Phase5 는 정책 변경 0.
6. **롤백 계약** — 트랜잭션 + 정책 2 DROP → 함수 2 DROP(의존성 역순), 모두 `IF EXISTS`, 다른 객체·데이터 0.
7. **결정 매트릭스 정적 유도** — §7 표. 차이 36행(27 상태·워크플로 변경 + 9 보호→초안 초기화)이 (pending/suspended/없음)에서만 남을 확인.
8. **R2 216조합 진리표 전수** — §7.1. 6 역할 × 6 OLD × 6 NEW = 216: 기준선 216 · R1 144 · R2 120 · 차이 24(미확인 역할 × 보호 OLD 4 × 기본초안 NEW 2).
   역할 강등·초안 정상 저장(12조합)·보호→초안 초기화 케이스를 별도로 검사.
9. **문서·주석 의미 정합** — USING 0행 vs WITH CHECK 42501 분리, 문장(statement) 시작 스냅샷·소급 불가, 216/144/120/차이 24, U13/U14 갱신을 검사.
10. **R3/R4 fail-closed preflight 계약** — 후보·롤백 SQL 각 1개 `DO` 블록 AST, `begin` 직후·모든 DDL/DROP 보다 먼저 실행, PL/pgSQL 구문 파싱, `RAISE EXCEPTION`(ELOG ERROR) 전부 exception 레벨, `pg_proc`·`pg_policy`·`pg_class`·`pg_namespace`·`pg_roles`·`pg_language`·`prosecdef`·`prosrc`·`proconfig`·`proowner`·`proacl`·`aclexplode`·`polpermissive`·`polcmd`·`polroles`·`polqual`·`polwithcheck`·`pg_get_expr` 점검, 3상태 표지·분기 임계값(0/4/불일치)·오버로드 차단, 읽기 전용(DDL/DML 없음), 3상태 정적 모델 5케이스, §11.2 순서 교정·U02/U17 충돌 시나리오 문서 정합. **R4 신규** — 누락 의미 속성 7종(`proisstrict`·`proretset`·`prokind`·`proparallel`·`proleakproof`·`pronargdefaults`·`proargmodes`)과 `prosecdef=false`·`proallargtypes`·`proargnames` 점검, `proconfig` 원본 `text[]` 정확 리터럴, `pg_get_expr` 정확 원본 문자열 2형태(대소문자·따옴표 보존), `pg_get_functiondef` 이중 대조, `pg_depend` 함수 OID 정체성, `has_function_privilege` 유효 ACL, `lower(proname)` 변형 차단, 손실 정규화 토큰(`lower(pg_get_expr`·`regexp_replace(pg_get_expr`·`p.proconfig[1]`) 0건, 기대 함수 본문 = 실제 함수 본문 **정확 원문**(`$src_role$`/`$src_draft$`), 중단 메시지의 불일치 항목·기대/실제·다음 조치 문구, R4 출처·회귀 5건·U02/U17 문서 정합.
11. **R5 사후 ACL·유효 권한 검증 계약** — 후보에 `DO` 블록 정확히 2개(사전 preflight 는 `begin` 직후·모든 DDL 앞, 사후 검증은 마지막 DDL 직후·COMMIT 직전·같은 트랜잭션), 사후 검증 본문 PL/pgSQL 파싱·`RAISE EXCEPTION` exception 레벨, 읽기 전용, `aclexplode`/`acldefault`/`has_function_privilege`/`pg_roles`/`rolsuper`/`pg_get_expr`/`pg_get_functiondef`/`pg_depend`/`to_regprocedure`/`lower(pp.proname)`·후보 함수 2·정책 2 참조, 직접 ACL(PUBLIC·anon·임의 역할·GRANT OPTION 금지)·유효 권한(auth=true·anon=false·비슈퍼유저 임의 역할 순회 false), `불일치 항목`·`기대=`·`실제=`·`다음 조치`·`변경 0건(트랜잭션 롤백)`·`후보 객체 0개`, 순수 코드에 `ALTER DEFAULT PRIVILEGES`·역할 변경 0, 기대 함수 본문 정확 원문, 롤백은 사후 `DO` 없음. **클린 설치 정적 모델 6케이스** — 정상만 4객체 잔존(commit), `anon→authenticated` 상속·`ALTER DEFAULT PRIVILEGES` extra_role·임의 역할 유효 권한·auth 누락·정책 불일치는 abort → 트랜잭션 롤백(후보 객체 0개), 사전 preflight(0객체)는 조기 반환.
12. **R5 `workflow.compliance` 계약·매트릭스** — PR #89 실제 `RA_META_KEYS` 10키·문자열 값만(§5.9), §7.2 payload 27종(기존 8 + 신규 19)·safe 기대값 = 모델 판정, 6역할 × 27 payload = 162셀×INSERT/UPDATE(승인 162판정 허용, 미확인은 E1~E3·C1~C4 7종 42판정만 허용·20종 120판정 거부), 보호 OLD 3 × NEW 2 × 6역할 = 36셀(승인 18 허용·미확인 18 거부), 미확인 compliance 초안 수정 허용·승인 키 추가 거부. 문서 R5 의미 정합.
13. **R6 인자명 일치 회귀** — 후보 preflight·후보 postflight·롤백 preflight 3곳의 `jsa_draft_only_state` `VALUES` 행에서 dargs 문자열 리터럴을 꺼내(작은따옴표·괄호 보존 파서) 셋 모두 바이트 단위로 `p_status text, p_workflow jsonb` 와 같고, `jsa_draft_only_state` 함수 정의의 인자명·타입에서 유도한 문자열과도 같은지 검사한다. R5 의 `'text, jsonb'`(L612)로 되돌리면 이 검사가 실패하는 것을 확인했다(234 통과·1 실패 → 수정 후 235 통과·0 실패).
14. 미실행 목록 출력.

### 10.3 실행하지 못한 테스트 (미실행 — 통과로 세지 않음)

사유: 이 머신에는 PostgreSQL 서버·PGlite 없음, 새 패키지 설치 금지, 실제 DB·자격증명 접속 금지.
(릴리 클라우드에는 무료 격리 PGlite 0.3.14 가 준비되어 `#8270102597` 에서 R3 를 21/26 로 실행했고, `#8270544494` 에서 R4 를 27/29 로 실행했다. R5 실제 재실행 `#8270900606`(PG 17.5)은 정상 클린 설치가 L612 dargs 1줄 결함으로 중단되어 12/29 로 집계됐고, 릴리는 진단용 사본에서 그 1줄만 고쳐 **43/43 그룹 PASS**(사전 29그룹·클린 설치 ACL 2건·6역할×27 payload×INSERT/UPDATE 324판정·보호 OLD 36판정 포함)를 확인했다. R6 exact head 의 재실행을 요청한다.)
다음은 격리 PGlite 또는 무료 로컬 PostgreSQL 에서 **합성 격리 DB**로 실행해야 할 항목이다. (검증 스크립트가 같은 목록을 출력한다.)

- [U01] 기준선 `jsa_documents.sql` → `jsa_phase5_workflow.sql` → `member_roles.sql` 적용 뒤 후보 적용(문법·의존성)
- [U02] clean install → 후보 재적용(멱등) → 롤백 → 정책 6개(permissive 4 + restrictive 2)·함수 2개 그대로 / 의도적으로 충돌하는 함수(같은 이름·시그니처, 다른 정의·소유자·ACL)와 정책을 심은 뒤 후보 적용 → `RAISE EXCEPTION` abort로 변경 0건(기존 객체·정책 불변, 새 객체 0). **R4 회귀 5건(apply·rollback abort) — ① 같은 본문 `STRICT`(`proisstrict=true`) 함수 ② 따옴표 단일 스키마 `search_path = "public, pg_temp"` ③ 별도 따옴표 대문자 함수 `public."JSA_CONFIRMED_ROLE"()` 를 참조하는 정책. 누락 의미 속성 7종(`proisstrict`·`proretset`·`prokind`·`proparallel`·`proleakproof`·`pronargdefaults`·`proargmodes`) 각각 다른 값과 `prosecdef=true`(SECURITY DEFINER)·다른 `proconfig` 원본 배열(`search_path="public, pg_temp"`)도 모두 abort, 차단 메시지에 불일치 항목·기대/실제·다음 조치 확인**
- [U03] `anon`: select/insert/update/delete 전부 거부(42501)
- [U04] 승인 역할 A(member/admin/super_admin 각각): draft·reviewed·approved INSERT, 상태 전이 UPDATE 전부 허용
- [U05] `pending` A: insert/update 기본 초안 상태(`draft` + `{}` / `{save}` / `{analysis,save}`) 허용
- [U06] `pending` A: insert/update `reviewed`|`approved`|`rejected` 거부(신규 행 RLS 위반 42501)
- [U07] `suspended` A: U05·U06 과 같은 결과
- [U08] 프로필 없는 A: U05·U06 과 같은 결과 (`hse_my_role` 은 `member` 반환, 후보는 거부 → 폴백 미사용 증명)
- [U09] 확인된 A 가 표시 워크플로 키(`reviewed`/`approved`/`rejected`/`author`/`history`) 기록 → 허용
- [U10] pending A 가 `draft` + `{history}` / 모르는 키 / 배열 `workflow` → 거부(CASE 가드로 예외 없이 false)
- [U11] 타인 B(승인 역할·pending)가 A 행 select/update/delete → 0행
- [U12] A 가 자기 행 `user_id` 를 B 로 update → 거부(기존 permissive `WITH CHECK`)
- [U13] 승인 역할 A: 레거시 `reviewed` 행 내용 수정 허용 / pending A: 같은 시도 0행 필터(`USING`, SQL 오류 아님) — 레거시 비초안 행은 읽기·삭제만 가능(자동 강등 없음)
- [U14] pending A 본인이 레거시 `reviewed` 행을 `draft` + `{}` 로 초기화 → R2 `USING` 필터로 0행(미확인 역할 초기화 차단) / 승인 역할 A 는 자기 레거시 `reviewed` 행을 `draft` + `{}` 로 초기화 허용 / 정리는 `service_role`·`postgres` 로만
- [U15] `service_role`·`postgres`(소유자) 세션: 상태·워크플로 쓰기 허용(영향 없음)
- [U16] `authenticated` 의 `jsa_confirmed_role()` 직접 호출 = 자기 역할만, `anon` 은 EXECUTE 거부
- [U17] 롤백 실행 → 정책 4개·함수 0개 복귀, 기준선 동작과 동일 / exact known 설치 상태일 때만 삭제되고, 의도적으로 충돌하는 함수·정책(또는 일부만 남은 partial 상태)이 있으면 롤백도 `RAISE EXCEPTION` abort로 삭제 0건·기존 객체 불변. **R4 회귀 5건 중 rollback 해당 4건(STRICT 함수 apply 후 rollback, `search_path="public, pg_temp"` 함수 rollback, 누락 속성 7종 각각 변조·`prosecdef=true` rollback)과 대문자 함수 참조 정책 rollback 도 abort·삭제 0건 확인**
- [U18] 적용 전후 기존 정책 4개 정의(`pg_policies`) 문자열 동일
- [U19] 게스트(세션 없음) 브라우저 localStorage 문서 저장·열기 — DB 요청 0 (브라우저)
- [U20] `js/jsa.js` `recToRow`(초안·reviewed) 와 `js/jsa-p45.js` `changeStatus`(4전이) 실제 payload 로 U04~U14 재현
- [U21] (R5 · `#8270544494` FAIL 1) clean install + 합성 `anon→authenticated` 상속 멤버십(`GRANT authenticated TO anon`) → 사전 preflight 는 `v_total=0` 조기 반환, DDL 직후 사후 검증이 `has_function_privilege(anon, fn, 'EXECUTE')=true` 검출 → `RAISE EXCEPTION` → 트랜잭션 롤백. 확인: 후보 함수 2·정책 2 = 0개 잔존, 기존 정책 4개 그대로, anon 유효 EXECUTE 없음, `변경 0건(트랜잭션 롤백)` 메시지
- [U22] (R5 · `#8270544494` FAIL 2) clean install + 합성 `ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO extra_role` → 직접 ACL(`aclexplode`)에 extra_role EXECUTE·유효 권한 true 검출 → `RAISE EXCEPTION`·롤백, 후보 객체 0개 잔존. 후보는 `ALTER DEFAULT PRIVILEGES`·역할·기본 권한을 변경·삭제하지 않았다(원래 설정 그대로)
- [U23] (R5 · `#8270613016` RA-COMPLIANCE-RLS-01) 정상 clean install → 사후 검증 통과·commit(함수 2·정책 2). PR #89 payload: `pending`·`suspended`·프로필 없음 각각 `status=draft`, `workflow={"compliance":{raType·raDate·raOwner·raParticipants·raRep·raJoinMethod·raSharePlan·raShareResult·raShareTarget·raImproveDone}}`(10키 문자열) INSERT 및 기존 `draft`→compliance UPDATE 허용
- [U24] (R5) 미확인 역할: compliance 안팎 `approved`·`history`·`status`·`role`·`reviewer`·`rejected` 키, 비문자열 값(number·object), 비객체 compliance(배열·문자열·null), 최상위 승인 키, `status=reviewed`+compliance → INSERT/UPDATE `42501` 거부. 보호 OLD 행(`reviewed`/`approved`/`draft`+표시 워크플로)을 compliance-only 초안으로 덮는 UPDATE → `USING` 필터 0행
- [U25] (R5) 6역할 × 기존/신규 payload 27종(기존 8 + PR #89 compliance 19) INSERT·UPDATE 매트릭스 엔진 실측(정적 모델 162셀×2)

**미실행이 남기는 미확정**: PG 15~18 의 RESTRICTIVE 정책 결합 의미(이 설계의 핵심 가정)와 UPDATE `USING`(OLD) 필터가
0행으로 끝나는지, `CASE` 가드(중첩 CASE 포함)가 비객체·NULL workflow·비객체 compliance 에서 실제로 예외 없이 false 를 돌려주는지, 그리고 R3/R4 `DO` preflight 가
실제 카탈로그에서 clean / exact / partial·unknown collision·회귀 5건을 구분해 변경 0으로 중단하는지는 문서·파서로만 확인했고 실행으로
확인하지 않았다. 릴리 R4 실제 엔진(`#8270544494`, PG 17.5)은 기존 26/26·INVOKER 6역할·R3 회귀 5건을 PASS 로 확인했고, R4×PR #89(`#8270613016`, PG 19.0)는 R4 정상 매트릭스 285/285 PASS 와 compliance 6건 42501 거부를 확인했다. R5 의 **사후 검증 블록**(클린 설치 anon 상속·`ALTER DEFAULT PRIVILEGES` extra_role → 롤백 후 후보 객체 0개)과 **PR #89 compliance 허용**(U23·U24)·6역할×27 payload(U25)는 아직 어떤 실제 엔진에서도 실행하지 않았다(PG 17.5 WASM 에서 `pg_get_expr`·`pg_get_functiondef` 원본 문자열 형식·`has_function_privilege` 상속 의미도 함께 확인 필요). 실행 전에는 「검증 완료」로 부르지 않는다. 릴리 클라우드 PGlite 로 U01~U25(R4 회귀 5건·R5 클린 설치 2건·compliance 포함)를 돌려 통과시키는 것이 다음 관문이다. 릴리 R5 실제 재실행(`#8270900606`, PG 17.5)은 후보 SQL L612 dargs 1줄 결함으로 정상 클린 설치가 중단됐고, 진단 사본에서 그 1줄만 고쳐 43/43 그룹 PASS 를 확인했으며 R6 exact head 재실행을 요청했다. 수정 후 후보 SQL sha256 `843ba68b…` 은 릴리 진단 사본 해시와 정확히 같다.

## 11. 핀과 롤백 계획

### 11.1 핀

- 기준선 7개 파일: §3 표(blob 앞 8자리·sha256). 후보가 이 파일들을 수정하지 않는다.
- 후보·롤백 SQL: §2 표의 sha256. 이 Draft 의 커밋에서 다시 `sha256sum` 으로 확인한다.
- PR #79: `4d0e732`(head blob `js/jsa-p45.js` `3f6f935b…`), `QA01B` 무접촉. 이 브랜치는 `main` `2aabb19` 분기.

### 11.2 적용 절차 (승인 후에만 — 이 Draft 는 하지 않음)

**순서 교정(R3 · 릴리 `#8264049435`)**: ① 격리 엔진 시험 U01~U25 통과 → ② 별도 운영 승인 → ③ 읽기 전용 카탈로그 preflight/롤백 준비 확인 → ④ 적용. 격리 엔진 시험을 통과하기 전에는 운영 승인이나 적용을 요청하지 않는다.

1. **격리 엔진 시험 먼저** — 합성 격리 DB(PGlite 또는 무료 로컬 PostgreSQL, 운영 DB 아님)에서 U01~U25 전체를 실행해 통과·기록한다(§10.3, U02·U17 의 의도적 충돌 abort 시나리오·U21~U25 R5 포함). 통과 기록과 미해결 가정이 정리되기 전에는 다음 단계로 가지 않는다.
2. **별도 운영 승인** — 격리 엔진 시험 결과와 §12 의 정책 결정(P-1~P-5)을 민기님·릴리가 검토해 운영 반영을 별도로 승인한다. 이 Draft 는 승인 전이다.
3. **읽기 전용 카탈로그 preflight/롤백 준비** — §8 의 점검 쿼리 2개(읽기 전용)로 레거시 영향을 확인하고, 승인된 읽기 전용 계정으로 후보 SQL·롤백 SQL 의 fail-closed preflight 가 기대하는 3상태(Clean initial install / Exact known installed candidate / Unexpected·partial collision)와 실제 카탈로그가 일치하는지 미리 확인한다. 쓰기 0.
4. **적용** — Supabase SQL Editor(또는 psql)에서 `supabase/candidates/jsa_documents_role_boundary_candidate.sql` **파일 전체** 실행(1 트랜잭션). `begin;` 직후의 사전 `DO` preflight 가 모든 DDL 보다 먼저 실행되고(충돌·부분 상태면 `RAISE EXCEPTION` 으로 변경 0건 중단), 마지막 DDL 직후·COMMIT 직전의 **R5 사후 검증 `DO`** 가 직접 ACL·유효 권한(상속 포함)을 다시 검사한다. 하나라도 어긋나면(`anon→authenticated` 상속, `ALTER DEFAULT PRIVILEGES` 로 붙은 extra_role 등) 트랜잭션 전체가 롤백되어 후보 객체 0개로 남는다.
5. **확인** — `pg_policies` 에 `jsa_documents` 정책 6행(기존 4 permissive= t + 후보 2 restrictive= f), `pg_proc` 에 함수 2행(둘 다 `prosecdef=f`=SECURITY INVOKER, `proisstrict=f`·`proretset=f`·`prokind=f`·`proparallel=u`·`proleakproof=f`·`pronargdefaults=0`·`proargmodes=NULL`, `proconfig={search_path=public, pg_temp}`, `prosrc` 에 R5 `compliance` 분기 포함), `proacl` ACL(소유자·`authenticated`·`service_role` EXECUTE 만).
6. **롤백 준비 확인** — 롤백 파일은 `begin;` 직후 preflight 로 후보가 설치한 정확한 상태(4객체 일치)일 때만 삭제하고, 불일치·부분 상태면 삭제 0건 중단한다.

### 11.3 롤백

- 실행: `supabase/candidates/jsa_documents_role_boundary_candidate_rollback.sql` 파일 전체(1 트랜잭션).
  `begin;` 직후 fail-closed preflight 가 후보 객체 4개가 이 후보가 설치한 정확한 정의·소유자·ACL·정책식과 일치하는지 검증하고,
  일치할 때만 정책 2개 → 함수 2개를 제거한다. 불일치·partial 상태(unknown drift)면 `RAISE EXCEPTION` 으로 삭제 0건 중단한다.
  기존 정책·권한·데이터는 후보가 건드리지 않았으므로 복원할 것이 없다.
- 롤백 판단 기준(예): 실행 테스트에서 승인 역할 정상 흐름이 막히는 사례가 나오거나, 정책 결정 P-1·P-2 와 다른 방향으로
  바뀌거나, 운영 반영 후 오류가 확인될 때. 롤백은 데이터 손실이 없다.

## 12. 남은 정책 결정 (민기님·릴리 — 이 Draft 는 정하지 않고 권고만)

| 번호 | 결정할 것 | 이 후보의 현재 동작 | 권고 |
|---|---|---|---|
| P-1 | pending/suspended 의 **초안(draft) 저장**도 막을지 | 허용(기준선 보존) | 초안까지 막으면 정상 사용 흐름 저하가 커지므로 허용 유지 |
| P-2 | `approved`/`rejected` 를 기업 결재 **예약값**으로 돌릴지(승인 역할도 표시용으로 못 쓰게) | 승인 역할은 표시용으로 그대로 허용 | 지금은 기준선 보존. 기업 결재 설계 때 함께 결정 |
| P-3 | 레거시 비확인 계정의 비초안 행 처리 | 읽기·삭제만 허용, 내용 수정·초안 초기화 거부(R2 `USING` 0행). 데이터는 유지 | §8 점검 결과 0행이면 불필요. 있으면 서비스 역할로 `draft`+`{}` 정리 또는 그대로 보존 |
| P-4 | `jsa_eval_profiles` 역할 요구(A/B/C) | 변경 없음 | A 유지(지금). 「승인 회원만 계정 동기화」면 B 를 별도 후보로 |
| P-5 | 실행 검증 환경(PGlite 무료 로컬 허용 등)과 운영 반영 승인 | 미실행·미반영·`RELEASE HOLD` | PGlite 무료 로컬로 U01~U25 실행 뒤 운영 반영 판단 |
| P-6 | (R5) `workflow.compliance` 를 미확인 역할의 초안에도 허용하는가 | 허용 — PR #89 `RA_META_KEYS` 10키·문자열 값·객체만, 승인/이력/상태 키는 안팎 모두 차단, 보호 OLD 초기화 차단 보존 | 유지. PR #89 가 키 목록·타입을 바꾸면 이 후보의 `jsa_draft_only_state`·preflight·롤백 기대 본문을 같은 커밋에서 함께 바꾼다(저장 계약 동기화) |

### 12.1 `SECURITY INVOKER` 전환과 다음 격리 엔진 시험 전 확인 항목

- **`public.jsa_confirmed_role()` `SECURITY INVOKER` 전환 완료 (R4, 릴리 `#8263470664`·`#8270102597`)** — Supabase 공식 RLS 지침은 노출 스키마(`public`)의 `SECURITY DEFINER` 함수를 권장하지 않고, 릴리의 임시 `SECURITY INVOKER` 타당성 시험(`#8270102597`)이 6역할 직접 조회 + 초안/승인 insert + anon execute 차단을 통과했다. 이에 R4 후보는 `jsa_confirmed_role()` 과 `jsa_draft_only_state()` 를 모두 `SECURITY INVOKER`(`prosecdef=false`)로 정의하고 각각 `SET search_path = public, pg_temp` 를 고정한다.
- **호출자 권한으로 어떻게 동작하는가** — 정책식과 `authenticated` 의 직접 호출 시 함수는 호출자(`authenticated`) 권한으로 실행된다. 호출자는 기준선 `supabase/member_roles.sql` 에서 `public.member_profiles` 에 대한 `SELECT` 권한(`grant select on public.member_profiles to authenticated`)과 본인 행만 보이는 RLS 정책 `member_profiles_self_read`(`for select to authenticated using (user_id = auth.uid())`)를 이미 갖는다. `jsa_confirmed_role()` 본문은 `public.member_profiles` 와 `auth.uid()` 를 스키마까지 명시해 조회하고 `mp.user_id = auth.uid()` 조건으로 다시 본인 행만 고르므로, INVOKER 로 바뀌어 RLS 가 실제 적용되어도 본인 행의 `role` 만 읽는다(교차 계정 노출 없음). 프로필 행이 없거나 `role` 이 `pending`/`suspended` 이면 `WHERE ... role in ('member','admin','super_admin')` 에서 탈락해 NULL 을 반환한다(fail-closed).
- **`hse_my_role()` 실행 권한과의 관계** — 이 후보의 함수·정책은 `hse_my_role()` 을 **호출하지 않는다**. 따라서 호출자의 `hse_my_role()` EXECUTE 권한 유무나 그 함수의 프로필 없음 → `'member'` 폴백에 의존하지 않는다. 기준선의 `hse_my_role()`·`hse_*` 와 그 ACL/실행 권한은 **글로벌(공용) 함수 무변경** 원칙에 따라 손대지 않았다(변경 0). `jsa_draft_only_state()` 는 테이블을 읽지 않는 순수 판정 함수라 INVOKER 로도 추가 권한이 필요 없다.
- **명시적 ACL·유효 ACL(상속 역할 포함)** — 두 함수 모두 `REVOKE ALL ... FROM PUBLIC, anon` → `GRANT EXECUTE ... TO authenticated` 를 유지한다. preflight 는 `proacl`/`aclexplode` 로 직접 ACL(허용: 소유자·`authenticated`·Supabase 기본 `service_role`, 금지: PUBLIC·`anon`·기타 역할·GRANT OPTION)을 확인하고, 추가로 `has_function_privilege(authenticated, oid, 'EXECUTE')=true`·`has_function_privilege(anon, oid, 'EXECUTE')=false`(비슈퍼유저)로 **역할 상속을 포함한 유효 ACL** 을 확인한다. `aclexplode` 는 직접 부여만 보이므로, 역할 멤버십 상속으로 다른 역할에 권한이 생길 가능성은 엔진에서 확인해야 한다(U16).
- **다음 격리 엔진 시험 전 확인 항목** — ① R5 후보 파일 그대로 PGlite/PostgreSQL 에서 U01~U25(특히 U04~U16 의 승인 역할 허용 목록·프로필 없음 NULL·역할 재귀/ACL 회귀, U02·U17 의 회귀 5건 abort, U21·U22 클린 설치 롤백, U23~U25 compliance) ② `pg_get_expr` 원본 두 형태와 `pg_get_functiondef` 원문이 실제 PG 17.5 출력과 일치하는지(불일치 시 정확 비교가 정상 재적용·롤백을 막을 수 있으므로 U02/U17 에서 확인) ③ 중단 메시지 가독성(뮤즈 `#8270131940`). **글로벌(공용) 함수(`hse_*`·`hse_my_role()`)는 무변경**이다.
- **R3/R4 preflight·R5 사후 검증 엔진 실행** — `DO` 블록은 이 머신에서 실제 PostgreSQL 에서 실행하지 않았다(§10.3). 격리 엔진 시험에서 clean install·exact reapply·partial/unknown collision abort·overload/case-variant abort·R4 회귀 5건을 U02·U17 로, R5 사후 검증·클린 설치 롤백을 U21·U22 로 확인한다.

## 13. 재현

```bash
python3 tests/jsa_role_boundary_candidate_check.py
```

## 14. 참고

- Issue #23 댓글 `#8270544494` — 릴리 PR #88 R4 실제 엔진(PGlite 0.3.14·PG 17.5) 결과 27/29·클린 설치 ACL 실패 2건(`anon→authenticated` 상속·`ALTER DEFAULT PRIVILEGES` extra_role) 원문(`PR88 R4 ACTUAL ENGINE REPLAY · 27/29 · TWO CLEAN INSTALL ACL FAILURES · HOLD`)
- Issue #23 댓글 `#8270613016` — 릴리 `PR88 R4 × PR89 INTEGRATION REGRESSION · RA-COMPLIANCE-RLS-01 · HOLD · 0원`: PR #89 `39763122` `workflow.compliance` 저장과 PR #88 `jsa_draft_only_state` 의 6건 42501 거부 원문(릴리)
- PR #89 `pickle/ra-fine-compliance-fields-20270101` head `39763122` — `js/jsa.js` `RA_META_KEYS` 10키(읽기만, 무접촉)
- Issue #23 댓글 `#8270102597` — R3 실제 격리 엔진(PGlite 0.3.14·PG 17.5) 결과 21/26 · 회귀 5건 · `SECURITY INVOKER` 임시 타당성 시험 통과 원문(릴리, `PR88 R3 ACTUAL ISOLATED POSTGRESQL ENGINE · 21/26 · HOLD`)
- Issue #23 댓글 `#8264643422` — R3 표적 preflight 지적: 누락 `pg_proc` 속성 7종·손실 정규화 충돌·유효 ACL·INVOKER 통합 요청 원문(릴리, `PR88 R3 TARGETED PREFLIGHT INTAKE · ENGINE HOLD`)
- Issue #23 댓글 `#8270131940` — 뮤즈 R3 1차 판정: 조건부 통과·HOLD 유지, 중단 메시지 가독성(U01~U20에서 확인) 의견 원문(뮤즈)
- Issue #23 댓글 `#8264049435` — R3 fail-closed preflight·§11.2 순서 교정 요청 원문(릴리, `ROLLBACK / MIGRATION PREFLIGHT GATE · TARGETED STATIC FOLLOW-UP`)
- Issue #23 댓글 `#8263470664` — PR #88 R2 정적 통과·`SECURITY INVOKER` 전환 검토 권고 원문(릴리, `ENGINE HOLD`)
- Issue #23 댓글 `#8262201759` — R1 범위 지시(릴리)
- Issue #23 댓글 `#8262833498` — R2 보완 요청 원문(릴리, `OLD-TO-NEW GATE CORRECTION · HOLD`): UPDATE `USING` OLD 보호·CASE 가드·0행 vs 42501·216조합 진리표 요구
- Issue #23 댓글 `#8261802552` — PR #79 R4 7개 blob 독립 대조 원문(릴리, `INDEPENDENT STATIC INTAKE · HOLD`)
- PR #79 브랜치 `pickle/claude-qa01-actor-isolation-20261230` head `4d0e732` (무접촉)
- `supabase/jsa_documents.sql` · `supabase/jsa_phase5_workflow.sql` · `supabase/jsa_eval_profiles.sql` · `supabase/member_roles.sql` · `supabase/p0-3-admin-rpc-lock.sql` · `supabase/README.md`
- `tests/risk_sql_test.mjs` — PGlite 하네스 선례(이번에는 엔진 미설치로 실행하지 않음)
- `docs/sql/sec05b_ai_rate_limit.sql` · `…_rollback.sql` — 오프라인 SQL 초안·롤백 문서 형식 선례
