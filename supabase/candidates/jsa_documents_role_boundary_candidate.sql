-- ============================================================================
-- HSE-Hub AI JSA — 서버 역할 경계(role boundary) 후보 · jsa_documents 상태/워크플로 변경
--   2027-01-01 · 오프라인 초안(Draft PR #88) · 운영 DB 미적용 · 무료(0원)
--   R3 보완(2027-01-01 · Issue #23 댓글 #8264049435 대응) — fail-closed 카탈로그 preflight:
--     · begin 직후, 어떤 DDL(CREATE OR REPLACE FUNCTION · DROP POLICY · CREATE POLICY · GRANT/REVOKE · COMMENT)보다
--       먼저 읽기 전용 DO 블록이 pg_proc(+pg_namespace/pg_roles/pg_language/소유자·ACL·prosecdef·prosrc·proconfig)와
--       pg_policy(+pg_class/permissive/cmd/roles/qual/with_check; pg_get_expr)를 점검한다.
--     · 우리 후보 객체 4개(함수 2 · 정책 2)를 3상태로 판별한다.
--         ① Clean initial install      — 우리 이름 객체 0개 → 정상 설치 진행
--         ② Exact known installed      — 4개 모두 스키마·시그니처·소유자·정의·ACL·정책식이 정확히 일치 → 멱등 재적용 통과
--         ③ Unexpected / partial       — 동일 이름·시그니처인데 소유자/정의/ACL/정책식이 다르거나, 일부만 존재하거나,
--                                        같은 이름의 다른 시그니처(오버로드)가 있음 → RAISE EXCEPTION 으로
--                                        아무 변경 없이 즉시 중단(트랜잭션 롤백)
--     · preflight 는 카탈로그만 읽는다(DDL/DML 없음). 알 수 없는 기존 객체를 절대 덮어쓰지 않는다.
--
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
--   적용 전제/순서 (자세한 절차는 docs/jsa-role-boundary-candidate.md §11.2)
--     · PostgreSQL 15+ (Supabase). SQL 편집기에서 postgres 역할로 실행. 파일 전체가 한 트랜잭션.
--     · 선행(운영 DB 는 이미 적용 상태 — supabase/README.md 참조):
--       supabase/jsa_documents.sql → supabase/jsa_phase5_workflow.sql → supabase/member_roles.sql
--     · 적용 전에 반드시 격리 엔진 시험 U01~U20 을 먼저 통과한다. 그 뒤 별도 운영 승인과
--       읽기 전용 카탈로그 preflight/롤백 준비가 확인된 경우에만 이 파일을 실행한다.
--     · 롤백: supabase/candidates/jsa_documents_role_boundary_candidate_rollback.sql (롤백에도 fail-closed preflight 있음)
--     · 이 파일은 운영 DB · Supabase 대시보드 · 실계정에 접속하지 않고 작성한 초안이다.
-- ============================================================================

begin;

-- ---------------------------------------------------------------- 0. fail-closed 카탈로그 preflight (R3)
-- 설치·재적용 전에 이 후보 이름의 객체(함수 2 · 정책 2)만 카탈로그에서 읽어 3상태로 판별한다.
--   ① clean initial install : 4개 모두 없음 → 진행
--   ② exact known candidate : 4개 모두 이 후보가 설치한 상태와 정확히 일치 → 멱등 재적용 진행
--   ③ unexpected/partial    : 하나라도 다르거나 일부만 존재, 또는 같은 이름의 다른 시그니처 → RAISE EXCEPTION(변경 0)
-- 이 블록은 카탈로그 읽기만 하며 DDL/DML 을 하지 않는다. 실제 PostgreSQL 엔진에서 실행해 검증하지 않은 오프라인 초안이다.
do $$
declare
  v_owner     oid;
  v_auth      oid;
  v_anon      oid;
  v_svc       oid;
  v_sql       oid;
  v_ns        oid;
  v_rel       oid;
  v_fn        oid;
  v_named     int := 0;
  v_fn_found  int := 0;
  v_pol_found int := 0;
  v_total     int := 0;
  v_missing   text := '';
  v_bad       text := '';
  v_ok        boolean;
  v_expected  text;
  r           record;
begin
  v_expected := lower(replace(regexp_replace(
                  'public.jsa_confirmed_role() is not null or public.jsa_draft_only_state(status, workflow)',
                  '[\s()"]', '', 'g'), 'public.', ''));

  select oid into v_owner from pg_roles where rolname = current_user;
  select oid into v_auth  from pg_roles where rolname = 'authenticated';
  select oid into v_anon  from pg_roles where rolname = 'anon';
  select oid into v_svc   from pg_roles where rolname = 'service_role';
  select oid into v_sql   from pg_language where lanname = 'sql';
  select oid into v_ns    from pg_namespace where nspname = 'public';
  if v_ns is null then
    raise exception 'JSA role-boundary preflight: schema public 없음 — 중단(변경 0).';
  end if;
  if v_auth is null then
    raise exception 'JSA role-boundary preflight: role authenticated 없음 — 중단(변경 0).';
  end if;
  if v_sql is null then
    raise exception 'JSA role-boundary preflight: language sql 없음 — 중단(변경 0).';
  end if;
  select c.oid into v_rel
    from pg_class c
   where c.relnamespace = v_ns and c.relname = 'jsa_documents' and c.relkind in ('r', 'p');
  if v_rel is null then
    raise exception 'JSA role-boundary preflight: public.jsa_documents 테이블 없음 — 중단(변경 0).';
  end if;

  -- 0-1. 후보 함수 2개 — 스키마·이름·시그니처로 찾고 소유자·정의(prosrc)·속성·ACL·같은 이름 오버로드를 검사한다.
  select count(*) into v_named
    from pg_proc
   where pronamespace = v_ns
     and proname in ('jsa_confirmed_role', 'jsa_draft_only_state');

  for r in
    select * from (values
      ('jsa_confirmed_role'::text, ''::text, ''::text, 'text'::regtype, true,
       'select mp.role from public.member_profiles mp where mp.user_id = auth.uid() and mp.role in (''member'', ''admin'', ''super_admin'') limit 1'::text),
      ('jsa_draft_only_state'::text, 'text, jsonb'::text, 'p_status,p_workflow'::text, 'boolean'::regtype, false,
       'select case when p_status = ''draft'' and jsonb_typeof(p_workflow) = ''object'' then (p_workflow - ''analysis'' - ''save'') = ''{}''::jsonb else false end'::text)
    ) as t(fname, sigtypes, argnames, rettype, secdef, src_body)
  loop
    v_fn := to_regprocedure('public.' || r.fname || '(' || r.sigtypes || ')')::oid;
    if v_fn is null then
      v_missing := v_missing || 'function ' || r.fname || '(' || r.sigtypes || ') ';
      continue;
    end if;
    v_fn_found := v_fn_found + 1;
    select p.proowner = v_owner
       and p.prorettype = r.rettype
       and p.provolatile = 's'
       and p.prosecdef = r.secdef
       and p.prolang = v_sql
       and oidvectortypes(p.proargtypes) = r.sigtypes
       and coalesce(array_to_string(p.proargnames, ','), '') = r.argnames
       and p.proconfig is not null
       and array_length(p.proconfig, 1) = 1
       and regexp_replace(replace(p.proconfig[1], '"', ''), '\s', '', 'g') = 'search_path=public,pg_temp'
       and btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g')) = r.src_body
      into v_ok
      from pg_proc p
     where p.oid = v_fn;
    if not coalesce(v_ok, false) then
      v_bad := v_bad || 'function ' || r.fname || ': owner/definition/attribute mismatch; ';
    end if;
    select not exists (
             select 1
               from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              where a.is_grantable
                 or a.grantee = 0
                 or a.grantee = v_anon
                 or (a.grantee <> p.proowner and a.grantee <> v_auth
                     and (v_svc is null or a.grantee <> v_svc))
           )
       and exists (
             select 1
               from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              where a.grantee = v_auth and a.privilege_type = 'EXECUTE' and not a.is_grantable
           )
      into v_ok
      from pg_proc p
     where p.oid = v_fn;
    if not coalesce(v_ok, false) then
      v_bad := v_bad || 'function ' || r.fname || ': ACL mismatch (PUBLIC/anon/other/grantable or authenticated missing); ';
    end if;
  end loop;

  if v_named <> v_fn_found then
    raise exception 'JSA role-boundary preflight: 후보 함수 이름의 다른 시그니처(오버로드) 또는 예상 밖 함수가 있습니다(named=%, exact=%) — 중단(변경 0).', v_named, v_fn_found;
  end if;

  -- 0-2. 후보 정책 2개 — public.jsa_documents 의 같은 이름 정책의 permissive/cmd/roles/qual/with_check 를 검사한다.
  for r in
    select * from (values
      ('jsa_documents_role_boundary_insert'::text, 'a'::text, false),
      ('jsa_documents_role_boundary_update'::text, 'w'::text, true)
    ) as t(pname, pcmd, needs_qual)
  loop
    if not exists (select 1 from pg_policy p where p.polrelid = v_rel and p.polname = r.pname) then
      v_missing := v_missing || 'policy ' || r.pname || ' ';
      continue;
    end if;
    v_pol_found := v_pol_found + 1;
    select p.polcmd::text = r.pcmd
       and p.polpermissive = false
       and p.polroles = array[v_auth]::oid[]
       and (case when r.needs_qual
                 then p.polqual is not null
                      and lower(replace(regexp_replace(pg_get_expr(p.polqual, p.polrelid), '[\s()"]', '', 'g'), 'public.', '')) = v_expected
                 else p.polqual is null
            end)
       and p.polwithcheck is not null
       and lower(replace(regexp_replace(pg_get_expr(p.polwithcheck, p.polrelid), '[\s()"]', '', 'g'), 'public.', '')) = v_expected
      into v_ok
      from pg_policy p
     where p.polrelid = v_rel and p.polname = r.pname;
    if not coalesce(v_ok, false) then
      v_bad := v_bad || 'policy ' || r.pname || ': definition mismatch; ';
    end if;
  end loop;

  v_total := v_fn_found + v_pol_found;

  if v_total = 0 then
    -- ① clean initial install — 어떤 후보 객체도 없다. 정상 설치로 진행.
    return;
  end if;

  if v_total < 4 then
    -- ③ partial collision — 일부만 존재. 아무것도 바꾸지 않고 중단.
    raise exception 'JSA role-boundary preflight: 후보 객체 일부만 존재합니다(found=%/4, missing: %) — 중단(변경 0).', v_total, v_missing;
  end if;

  if v_bad <> '' then
    -- ③ unexpected collision — 이름은 같지만 정의·소유자·ACL·정책식이 이 후보의 설치 상태와 다르다. 덮어쓰지 않는다.
    raise exception 'JSA role-boundary preflight: 같은 이름의 기존 객체가 이 후보의 설치 상태와 다릅니다(%) — 덮어쓰지 않고 중단(변경 0).', v_bad;
  end if;

  -- ② exact known installed candidate — 멱등 재적용으로 진행.
  return;
end
$$;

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
