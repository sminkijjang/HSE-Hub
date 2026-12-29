# HSE-Hub Supabase 스키마 (public)

Supabase 프로젝트 `brvimcswnwizbmipukpe`(hse-hub)의 PostgreSQL `public` 스키마 SQL 모음입니다.
이 폴더는 저장소에 빠져 있던 핵심 운영 DB DDL을 보완하기 위해 2026-12-18 운영 DB의
**읽기 전용 메타데이터**(`information_schema`, `pg_class`, `pg_proc`, `pg_policies`, `pg_indexes`,
`pg_trigger`, `pg_constraint` 등)만 대조해 정리했습니다.

## 보안 원칙 (이 폴더의 SQL에 담지 않은 것)

- 테이블 **데이터 행**(`SELECT * FROM ...` 결과)은 조회·기록하지 않았습니다.
- `hse_config` 의 **실제 값**(관리자 이메일 배열, 관리자 코드 해시, 기본값)은 옮기지 않았습니다.
  `schema-core-tables.sql` 에는 **테이블 구조만** 있습니다.
- `hse_admin_code_ok(text)` 는 **시그니처·속성만** 주석으로 남기고 내부 구현(코드 비교 로직)은
  저장소에 옮기지 않았습니다. 이 함수를 덮어쓰는 `CREATE OR REPLACE` 문은 어느 파일에도 두지 않았습니다.
- 개인 이메일·사용자 정보·비밀값은 0건입니다(커밋 전 grep 검증).

## 운영 DB 실측 요약 (2026-12-18 기준)

| 종류 | 수 | 목록 |
|---|---:|---|
| 테이블 | 27 | 아래 표 참고 |
| 뷰 | 2 | `hse_posts_public`, `hse_comments_public` |
| 시퀀스 | 8 | `hse_admin_attempts_id_seq` + `risk_*_id_seq` 7개 |
| 트리거 | 5 | `jsa_documents_touch`, `jsa_eval_profiles_touch`, `risk_legal_refs_touch`, `risk_remediation_touch`, `risk_submissions_touch` (그 밖에 `auth.users` 의 `on_auth_user_created_member_profile`) |
| 함수(public) | 29 | 아래 “함수 29개” 참고 |
| RLS 정책 | 52 (public 49 + storage.objects 3) | 게시판·회원·JSA·교육·위험성평가·storage `board-images` |
| 확장 | 5 | `pgcrypto`(extensions), `uuid-ossp`(extensions), `pg_stat_statements`(extensions), `supabase_vault`(vault), `plpgsql` |
| Storage 버킷 | 1 | `board-images` (public=true, 5 MiB, png/jpeg/webp/gif) |

### 테이블 27개

- **코어/게시판**: `site_settings`, `member_profiles`, `hse_config`, `hse_posts`, `hse_comments`, `chem_reports`
- **보안 로그**: `hse_admin_attempts`
- **AI JSA**: `jsa_documents`, `jsa_eval_profiles`
- **안전교육 LMS (`edu_lms.sql`)**: `hse_edu_courses`, `hse_edu_modules`, `hse_edu_enrollments`, `hse_edu_progress`, `hse_edu_certificates`
- **위험성평가 아카데미 (`risk_academy.sql`)**: `risk_legal_refs`, `risk_content_versions`, `risk_lessons`, `risk_learning_state`, `risk_questions`, `risk_answers`, `risk_attempts`, `risk_submissions`, `risk_reviews`, `risk_assessments`, `risk_remediation`, `risk_media`, `risk_audit_logs`

## 파일별 역할과 운영 DB 대조 상태

| 파일 | 담은 객체 | 운영 DB 대조 상태 |
|---|---|---|
| `schema-core-tables.sql` | `hse_config`·`hse_posts`·`hse_comments`·`chem_reports` 테이블/인덱스/RLS/권한, 뷰 `hse_posts_public`·`hse_comments_public` | **이번 PR에서 추가한 누락 DDL.** 운영 DB 구조와 동일 |
| `schema-core-board-functions.sql` | 게시판 RPC 4개(`create_hse_free_comment`, `delete_hse_comment`, `delete_hse_post`, `increment_hse_post_views`), RLS 정책 7개(`hse_posts_select/insert/delete`, `hse_comments_select/insert/delete`, `chem_reports_all`) | **이번 PR에서 추가한 누락 DDL.** 운영 DB 정의와 동일(줄바꿈 LF 정리) |
| `site_settings.sql` | `site_settings` 테이블, 초기 `hse_save_site_settings`·`hse_admin_mode_check` | 구조·정책 일치. 두 함수의 최신 정의는 `member_roles.sql`·`p0-3-admin-rpc-lock.sql`이 덮어쓴다 |
| `member_roles.sql` | `member_profiles`, `site_settings.member_approval_mode`, `hse_is_owner`·`hse_my_role`·`hse_is_admin`·`hse_can_post`·`hse_is_super` 등 함수, `hse_seed_member_profile` 트리거, 게시판 INSERT 정책, `hse_save_site_settings` 최신 정의 | 함수 원문 md5 일치(일부 함수는 운영 DB에 CRLF가 섞여 있어 줄바꿈만 차이). 정책 조건 일치 |
| `board_images_v4.sql` | `hse_posts.image_urls`, `hse_posts_public` 뷰, `create_hse_free_post`·`create_hse_notice`·`update_hse_post`, `hse_can_write_board_storage`, Storage 버킷·정책 3개 | 의미 일치. 세 RPC 함수는 운영 DB에서 공백·주석을 압축한 형태라 원문 md5만 다름(로직 동일) |
| `06_board_images_*`, `07_board_images_*` | Storage 정책 이력(백업·롤백 포함) | historical 스냅샷. 현재 최종 정책은 `board_images_v4.sql` 기준 — 새 환경 구축에는 쓰지 않는다 |
| `p0-3-admin-rpc-lock.sql` | `hse_admin_attempts`, `hse_admin_attempt_guard`·`hse_admin_attempt_log`, `hse_is_super`·`hse_admin_access`·`hse_admin_mode_check`·`hse_list_members`·`hse_update_member_role`·`hse_set_member_approval_mode`, ACL 회수 | 원문 md5 일치(적용 완료) |
| `jsa_documents.sql` | `jsa_documents` 테이블·RLS·트리거, `jsa_touch_updated_at` | 일치(함수는 공백만 차이) |
| `jsa_phase5_workflow.sql` | `jsa_documents.workflow` 컬럼, 4단계 status 제약·인덱스 | 일치 |
| `jsa_eval_profiles.sql` | `jsa_eval_profiles` 테이블·RLS·트리거 | 일치 |
| `hse_legal_registers.sql` | `hse_legal_registers` 테이블(연도·반기별 법규등록부·준수평가 JSON)·유니크 인덱스·RLS(본인 행만)·트리거 | **운영 미적용(2026-12-29 Draft PR)** — 운영 반영 전 Supabase SQL 실행 필요 |
| `edu_lms.sql` | `hse_edu_*` 5개 테이블·인덱스·정책 | 운영 DB 객체 목록·정책과 일치 |
| `risk_academy.sql` | `risk_*` 13개 테이블·인덱스·정책·트리거, `risk_*` 함수 4개 | 함수 원문 md5 일치, 테이블·정책 존재 확인 |

### 함수 29개 — 정의 위치

| 함수 | 정의 파일 |
|---|---|
| `create_hse_free_comment`, `delete_hse_comment`, `delete_hse_post`, `increment_hse_post_views` | `schema-core-board-functions.sql` (**신규**) |
| `create_hse_free_post`, `create_hse_notice`, `update_hse_post`, `hse_can_write_board_storage` | `board_images_v4.sql` (세 RPC는 서식만 다름) |
| `hse_my_role`, `hse_is_admin`, `hse_can_post`, `hse_is_owner`, `hse_seed_member_profile`, `sync_my_member_profile`, `hse_save_site_settings` | `member_roles.sql` |
| `hse_admin_access`, `hse_admin_attempt_guard`, `hse_admin_attempt_log`, `hse_admin_mode_check`, `hse_is_super`, `hse_list_members`, `hse_update_member_role`, `hse_set_member_approval_mode` | `p0-3-admin-rpc-lock.sql` |
| `jsa_touch_updated_at` | `jsa_documents.sql` / `jsa_eval_profiles.sql` (공백만 차이) |
| `risk_is_admin`, `risk_log`, `risk_publish_version`, `risk_touch_updated_at` | `risk_academy.sql` |
| `hse_admin_code_ok(text)` | **저장소 미포함(의도적).** 시그니처·속성·ACL만 `schema-core-tables.sql` §6 주석에 기록. 내부 구현은 운영 DB에만 있음 |

## 적용 순서

### ① 운영 DB(이미 운영 중)에 다시 적용할 때 — Draft PR 검토 뒤

현재 운영 DB는 이미 이 스키마 상태입니다. 새 두 파일은 idempotent(다시 실행해도 변화 없음)이지만,
운영 DB에 실행하는 것은 별도 승인 후 진행합니다.

1. `schema-core-tables.sql` — 기존 객체에는 no-op. 뷰(`CREATE OR REPLACE`)와 권한도 실측값과 동일.
2. `schema-core-board-functions.sql` — 누락 함수 4개 `CREATE OR REPLACE`, 정책 7개
   `DROP POLICY IF EXISTS` → `CREATE`. 조건은 실측 `pg_policies` 값과 같다.

> 주의: `hse_admin_code_ok(text)` 는 이 파일들이 건드리지 않는다(운영 DB 기존 함수 유지).

### ② 완전히 빈 새 Supabase 프로젝트에서 처음부터 구축할 때

1. `site_settings.sql` — `site_settings` 테이블(초기값은 `{}`).
2. `schema-core-tables.sql` — `hse_config`·`hse_posts`·`hse_comments`·`chem_reports`·뷰·권한.
   - `hse_config` 에는 1행(`id=1`)을 **보안 채널로 직접** 넣어야 한다
     (`admin_emails` 관리자 이메일 배열, `admin_code_hash` bcrypt 해시, `id=1`).
     이 저장소에는 실제 값을 넣지 않는다.
   - `hse_admin_code_ok(text)` 구현도 운영 DB와 같은 별도 보안 절차로 준비한다(저장소 미포함).
3. `member_roles.sql` — `member_profiles`, 등급/관리자 함수, 가입 트리거, 게시판 INSERT 정책.
   (하단 확인용 `select` 는 결과 확인용이며 데이터를 바꾸지 않는다.)
4. `schema-core-board-functions.sql` — 게시판 RPC 4개, 게시판·`chem_reports` RLS 정책 7개.
5. `board_images_v4.sql` — `hse_posts_public` 재생성, 게시판 RPC 3개, Storage 버킷 `board-images` 와 정책.
   - `06_*`·`07_*` 파일은 이력/백업용이므로 새 환경에서는 실행하지 않는다.
6. `p0-3-admin-rpc-lock.sql` — `hse_admin_attempts`, 관리자 RPC 잠금(§1~§9만 실행; §10~§12는 확인·롤백 주석).
7. `jsa_documents.sql` → `jsa_phase5_workflow.sql` → `jsa_eval_profiles.sql`.
8. `edu_lms.sql`.
9. `risk_academy.sql`.

필요 확장: `pgcrypto`(extensions 스키마 — `crypt()`, `gen_salt()`, `gen_random_uuid()`), `uuid-ossp`.
(운영 DB에는 위 확장과 `pg_stat_statements`, `supabase_vault`도 설치되어 있다.)

## 기존 드리프트(저장소 ↔ 운영 DB) 요약

### 이번 PR로 해소한 누락

- **테이블 4개**: `hse_config`, `hse_posts`, `hse_comments`, `chem_reports`
- **뷰 1개**: `hse_comments_public` (`hse_posts_public`은 `board_images_v4.sql`에 있었음)
- **RLS 정책 5개**: `hse_posts_select`, `hse_posts_delete`, `hse_comments_select`, `hse_comments_delete`, `chem_reports_all`
- **함수 4개**: `create_hse_free_comment`, `delete_hse_comment`, `delete_hse_post`, `increment_hse_post_views`
- **함수 계약 기록 1개**: `hse_admin_code_ok(text)` 시그니처·의미만 문서화(구현 제외)

### 남아 있는 의도적·비의미 드리프트

1. **보안상 저장소에 옮기지 않은 것** — `hse_config` 의 데이터·기본값(관리자 이메일 배열), `hse_admin_code_ok` 내부 구현. 운영 DB에만 존재.
2. **서식만 다른 함수** — `create_hse_free_post`, `create_hse_notice`, `update_hse_post`(`board_images_v4.sql`),
   `jsa_touch_updated_at`, `hse_my_role`·`hse_is_admin`·`hse_can_post` 등 운영 DB에 저장된 본문은
   공백·줄바꿈(CRLF)만 다르고 로직은 위 md5/정규화 비교로 동일함을 확인.
3. **뷰 보안** — 두 공개 뷰의 `reloptions`(security_invoker 등)는 비어 있음(기본값: 뷰 소유자 `postgres` 권한으로 실행).
   원본 테이블 대신 안전한 컬럼만 노출하는 설계(주석 컬럼 없음). `security_invoker=true` 로 바꾸면
   authenticated 의 원본 SELECT 권한이 없어 동작하지 않으므로 그대로 두었다.
4. **넓은 테이블 권한(후속 검토 권장, 이번 PR에서 변경하지 않음)**
   - `chem_reports`: `authenticated = arwdDxtm`(TRUNCATE 등 포함).
   - `hse_edu_*` 5개, `risk_*` 테이블 대부분: `anon`·`authenticated` 에게 `arwdDxtm`(혹은 `rDxtm`) 부여.
     행 단위로는 RLS 가 막지만 TRUNCATE 같은 문장은 RLS 를 우회한다.
   - 시퀀스(`hse_admin_attempts_id_seq`, `risk_*_id_seq`)에 `anon`·`authenticated rwU` 기본 권한.
   - `hse_posts`·`hse_comments`: `authenticated` 는 INSERT/DELETE 만(실측대로 파일에도 그렇게 재현).
     SELECT 는 `*_public` 뷰, UPDATE 는 `update_hse_post` RPC 경유.
5. **`hse_posts_public` 정의 중복** — `board_images_v4.sql`(기존, `drop view → create view`)과
   `schema-core-tables.sql`(신규, `create or replace view`)에 같은 정의가 있다. 새 환경 적용 순서에서
   5번 `board_images_v4.sql`이 뷰를 재생성하지만 정의·권한이 동일하다.
6. **`hse_posts_select`·`hse_comments_select` 정책** — 운영 DB에 존재하지만 `authenticated` 의 원본 테이블
   SELECT 권한은 회수되어 있어 뷰 조회 시에만 쓰인다.
7. **Storage 정책** — 운영 DB 실측 3개(`board_images_read` to authenticated 본인 소유,
   `board_images_insert` to authenticated — `posts/` 경로·소유자·`hse_can_write_board_storage()`,
   `board_images_delete` to authenticated 본인 소유)와 `board_images_v4.sql` 이 일치.
8. **`site_settings.sql` 의 오래된 함수 정의** — 같은 파일이 `hse_save_site_settings`·`hse_admin_mode_check`를
   초기 버전으로 정의하지만, 뒤에 적용하는 `member_roles.sql`·`p0-3-admin-rpc-lock.sql`이 최신 정의로 덮어쓴다.
