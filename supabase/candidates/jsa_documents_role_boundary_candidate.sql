-- ============================================================================
-- HSE-Hub AI JSA — 서버 역할 경계(role boundary) 후보 · jsa_documents 상태/워크플로 변경
--   2027-01-01 · 오프라인 초안(Draft PR #88) · 운영 DB 미적용 · 무료(0원)
--   R2 보완(2027-01-01 · Issue #23 댓글 #8262833498 대응):
--     · RESTRICTIVE UPDATE 의 USING 도 「확인된 승인 역할 OR 기본 초안 상태」로 강화 —
--       갱신 전 기존 행(OLD, USING)과 갱신 후 새 행(NEW, WITH CHECK)을 모두 검사한다.
--       → 미확인 역할(pending/suspended/프로필 없음)이 기존 reviewed/approved/rejected 또는
--         표시 워크플로 키가 든 draft 행(보호 행)을 draft+{} 로 초기화해 표시 이력을 지우는
--         경로를 막는다.
--     · jsa_draft_only_state 는 CASE 가드로 비객체 workflow(스칼라·배열·문자열)와 NULL 에서
--       jsonb 빼기 연산(-)을 실행하지 않고 결정적 false 를 반환한다(예외 없음).
--     · UPDATE 차단 의미 구분: USING 불통과 = 그 행이 갱신 대상에서 필터됨(0행, SQL 오류 아님) /
--       WITH CHECK 불통과 = SQLSTATE 42501 (new row violates row-level security policy).
--     · 역할 판정(jsa_confirmed_role)은 문장(statement) 시작 시점 스냅샷의 member_profiles 를 읽는다.
--       이미 진행 중인 트랜잭션·문장의 판정을 소급해 취소하지 못한다(감사·기업 결재 미포함).
--
--   무엇을 하나
--     · public.jsa_documents 의 기존 permissive 정책 4개(select/insert/update/delete_own)와
--       테이블 권한(grant/revoke)은 한 글자도 바꾸지 않는다.
--     · 그 위에 RESTRICTIVE 정책 2개(INSERT·UPDATE)와 JSA 전용 함수 2개만 더한다.
--       → status/workflow 를 「기본 초안 상태」가 아니게 쓰는 요청은
--         member_profiles 에서 확인된 승인 역할(member/admin/super_admin)만 통과한다.
--       → pending · suspended · 프로필 없음(member_profiles 행 없음)은 거부한다(fail-closed).
--     · 행 소유권(user_id = auth.uid()), 읽기, 삭제, 초안 저장·자동저장·가져오기·내보내기는
--       기준선과 똑같이 동작한다.
--
--   무엇을 하지 않나
--     · 공용 역할 도우미(hse_my_role · hse_is_admin · hse_can_post · hse_is_owner · hse_is_super)와
--       member_profiles · 다른 테이블(risk_* · edu_* · hse_posts 등)은 건드리지 않는다.
--     · hse_my_role() 은 프로필이 없으면 'member' 로 폴백하므로 이 후보의 근거로 쓰지 않는다.
--       (member_profiles 를 직접 조회해 승인 역할이 확인될 때만 통과 — 아래 jsa_confirmed_role)
--     · 트리거를 쓰지 않는다. service_role · postgres(테이블 소유자) 같은 신뢰 서비스 역할은
--       RLS 우회 그대로이며 이 후보의 영향을 받지 않는다.
--     · 기업 결재(enterprise approval) 기능을 만들지 않는다. 여기서 다루는
--       status(reviewed/approved/rejected) · workflow(author/reviewed/approved/rejected/history)는
--       지금처럼 「본인 문서의 자기관리 표시」(self-managed display workflow)이고, 서버가 부여하는
--       결재 권한이 아니다. 결재 권한·서명·승인자 지정은 별도 정책 결정과 검증이 필요한 미승인 범위다.
--     · jsa_eval_profiles 는 이 파일에서 바꾸지 않는다(별도 평가 — docs/jsa-role-boundary-candidate.md).
--
--   「기본 초안 상태」 = 승인 역할 없이도 쓸 수 있는 유일한 상태 (통과 조건, 대소문자·공백까지 그대로)
--     status 가 'draft' 이고, workflow 가 JSON 객체이며,
--     최상위 키 중 namespaced 키 'analysis' · 'save' 외에는 아무 키도 없다.
--     · 'analysis' : 사진/텍스트 분석 근거 — js/jsa.js recToRow 가 기록
--     · 'save'     : 저장 멱등 키 — js/jsa.js recToRow 가 기록
--     · 'author' · 'reviewed' · 'approved' · 'rejected' · 'history' : Phase 5 표시 워크플로
--       → 이 키가 하나라도 있거나 모르는 키가 생기면 기본 초안 상태가 아니다(fail-closed).
--       → workflow 가 객체가 아니거나(배열·문자열·null) status 가 'draft' 가 아니어도 아니다.
--
--   적용 전제/순서
--     · PostgreSQL 15+ (Supabase). SQL 편집기에서 postgres 역할로 실행. 파일 전체가 한 트랜잭션.
--     · 선행(운영 DB 는 이미 적용 상태 — supabase/README.md 참조):
--       supabase/jsa_documents.sql → supabase/jsa_phase5_workflow.sql → supabase/member_roles.sql
--     · 롤백: supabase/candidates/jsa_documents_role_boundary_candidate_rollback.sql
--     · 이 파일은 운영 DB · Supabase 대시보드 · 실계정에 접속하지 않고 작성한 초안이다.
-- ============================================================================

begin;

-- ---------------------------------------------------------------- 1. 함수
-- 1-1. 이 요청의 「확인된 승인 역할」 — member_profiles 직접 조회, 폴백 없음.
--      승인 역할이 아니거나(pending · suspended) 프로필 행이 없으면 NULL.
--      (hse_my_role 처럼 'member' 로 채우지 않는다. 소유자 이메일 예외도 이 후보에서는 쓰지 않는다 —
--       소유자 계정의 member_profiles 행은 가입 트리거·sync_my_member_profile 이 super_admin 으로 심는다.)
create or replace function public.jsa_confirmed_role()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select mp.role
    from public.member_profiles mp
   where mp.user_id = auth.uid()
     and mp.role in ('member', 'admin', 'super_admin')
   limit 1
$$;

comment on function public.jsa_confirmed_role() is
  'JSA 상태/워크플로 경계 후보: member_profiles 에서 확인된 승인 역할(member/admin/super_admin)만 반환. pending/suspended/프로필 없음은 NULL(fail-closed). hse_my_role 폴백을 쓰지 않는다.';

-- 1-2. 그 상태가 「기본 초안 상태」인가 —
--      status = 'draft' + workflow 가 JSON 객체 + 최상위 키가 analysis · save 뿐.
--      CASE 가드: status/workflow 가 NULL 이거나 workflow 가 객체가 아니면(스칼라·배열·문자열·null)
--      jsonb 빼기 연산(-)을 실행하지 않고 ELSE false 로 결정적 false 를 돌려준다(예외 없음).
create or replace function public.jsa_draft_only_state(p_status text, p_workflow jsonb)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select case
           when p_status = 'draft'
            and jsonb_typeof(p_workflow) = 'object'
           then (p_workflow - 'analysis' - 'save') = '{}'::jsonb
           else false
         end
$$;

comment on function public.jsa_draft_only_state(text, jsonb) is
  'JSA 상태/워크플로 경계 후보: 기본 초안 상태(status=draft, workflow 객체, 최상위 키가 analysis·save 뿐)일 때만 true. CASE 가드로 비객체·NULL workflow 에서도 예외 없이 false. 표시 워크플로 키·모르는 키·비객체는 false.';

-- 함수 EXECUTE — 공개(PUBLIC)·anon 회수, authenticated 만 허용.
revoke all on function public.jsa_confirmed_role() from public, anon;
revoke all on function public.jsa_draft_only_state(text, jsonb) from public, anon;
grant execute on function public.jsa_confirmed_role() to authenticated;
grant execute on function public.jsa_draft_only_state(text, jsonb) to authenticated;

-- ---------------------------------------------------------------- 2. 정책
-- 기존 permissive 정책(jsa_documents_insert_own · jsa_documents_update_own)은 그대로 둔다.
-- 추가하는 RESTRICTIVE 정책은 기존 허용 조건(소유자 본인 행)과 AND 로 묶인다.
--   · INSERT: 새 행(NEW)이 기본 초안 상태이거나, 요청자가 확인된 승인 역할이면 통과.
--   · UPDATE: 갱신 전 행(OLD, USING)과 갱신 후 행(NEW, WITH CHECK) 모두
--     「확인된 승인 역할」이거나 「기본 초안 상태」여야 통과한다.
--     · USING 불통과 → 그 행은 갱신 후보에서 필터되어 0행 갱신(PostgreSQL 오류 없음).
--     · WITH CHECK 불통과 → SQLSTATE 42501 (신규 행 RLS 위반).
--     → 미확인 역할은 기본 초안 상태인 행만 갱신할 수 있다. 기존 reviewed/approved/rejected
--       또는 표시 워크플로 키가 든 draft 행(보호 행)은 USING 에서 필터되고(0행),
--       새 행을 보호 상태로 바꾸는 갱신은 WITH CHECK 에서 42501 로 거부된다.

drop policy if exists jsa_documents_role_boundary_insert on public.jsa_documents;
create policy jsa_documents_role_boundary_insert on public.jsa_documents
  as restrictive
  for insert
  to authenticated
  with check (
    public.jsa_confirmed_role() is not null
    or public.jsa_draft_only_state(status, workflow)
  );

drop policy if exists jsa_documents_role_boundary_update on public.jsa_documents;
create policy jsa_documents_role_boundary_update on public.jsa_documents
  as restrictive
  for update
  to authenticated
  using (
    public.jsa_confirmed_role() is not null
    or public.jsa_draft_only_state(status, workflow)
  )
  with check (
    public.jsa_confirmed_role() is not null
    or public.jsa_draft_only_state(status, workflow)
  );

commit;

-- 확인(읽기 전용, 적용 뒤):
--   select policyname, permissive, cmd, roles from pg_policies
--    where schemaname = 'public' and tablename = 'jsa_documents' order by policyname;
--    → 기존 4정책(select/insert/update/delete_own, permissive=t) +
--      jsa_documents_role_boundary_insert/update (permissive=f) = 6행.
--   select proname, prosecdef, proconfig from pg_proc
--    where proname in ('jsa_confirmed_role', 'jsa_draft_only_state');
--    → 2행, prosecdef=t, proconfig 에 search_path 포함.
