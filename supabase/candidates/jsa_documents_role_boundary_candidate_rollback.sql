-- ============================================================================
-- HSE-Hub AI JSA — 서버 역할 경계 후보 롤백(복구)
--   supabase/candidates/jsa_documents_role_boundary_candidate.sql 을 적용한 경우에만 실행한다.
--   2027-01-01 · 오프라인 초안 · 운영 DB 미적용 상태(이 파일도 운영 DB 에서 실행하지 않았다).
--
--   순서·범위
--     · 후보가 더한 것만 지운다 — RESTRICTIVE 정책 2개 → JSA 전용 함수 2개(의존성 역순).
--     · 기존 permissive 정책 4개 · 테이블 권한 · 컬럼 · 데이터는 후보가 건드리지 않았으므로
--       따로 되돌릴 것이 없다.
--     · 기존 정책 4개가 그대로인지 확인: 아래 「확인」의 pg_policies 조회가 4행이고
--       jsa_documents_role_boundary_* 가 0행이면 된다.
-- ============================================================================

begin;

drop policy if exists jsa_documents_role_boundary_insert on public.jsa_documents;
drop policy if exists jsa_documents_role_boundary_update on public.jsa_documents;

drop function if exists public.jsa_draft_only_state(text, jsonb);
drop function if exists public.jsa_confirmed_role();

commit;

-- 확인(읽기 전용):
--   select policyname, permissive, cmd from pg_policies
--    where schemaname = 'public' and tablename = 'jsa_documents' order by policyname;
--    → jsa_documents_delete_own, jsa_documents_insert_own, jsa_documents_select_own,
--       jsa_documents_update_own 4행만 남으면 완료.
--   select proname from pg_proc where proname in ('jsa_confirmed_role', 'jsa_draft_only_state');
--    → 0행이면 완료.
