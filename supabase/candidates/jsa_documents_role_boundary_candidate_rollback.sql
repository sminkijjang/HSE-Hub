-- ============================================================================
-- HSE-Hub AI JSA — 서버 역할 경계 후보 롤백(복구)
--   supabase/candidates/jsa_documents_role_boundary_candidate.sql 을 적용한 경우에만 실행한다.
--   2027-01-01 · 오프라인 초안 · 운영 DB 미적용 상태(이 파일도 운영 DB 에서 실행하지 않았다).
--
--   R3 보완(2027-01-01 · Issue #23 댓글 #8264049435 대응) — fail-closed 카탈로그 preflight:
--     · 삭제(DROP) 전에 읽기 전용 DO 블록이 pg_proc(+pg_namespace/pg_roles/pg_language/소유자·ACL·prosecdef·prosrc·proconfig)와
--       pg_policy(+pg_class/permissive/cmd/roles/qual/with_check; pg_get_expr)를 점검한다.
--     · 후보가 설치한 객체 4개(함수 2 · 정책 2)가 모두 이 후보의 정확한 정의·소유자·ACL·정책식과 일치할 때만 삭제한다.
--       (전부 없음 = 이미 롤백됨 → DROP IF EXISTS no-op / 일부만 존재 = partial drift / 하나라도 다름 = unknown drift)
--     · 예상과 다른 객체(unknown drift)나 일부만 남은 상태이면 DO 블록이 RAISE EXCEPTION 으로 중단해
--       어떤 DROP 도 실행되지 않는다(변경 0). 알 수 없는 객체를 절대 지우지 않는다.
--
--   순서·범위
--     · 후보가 더한 것만 지운다 — RESTRICTIVE 정책 2개 → JSA 전용 함수 2개(의존성 역순).
--     · 기존 permissive 정책 4개 · 테이블 권한 · 컬럼 · 데이터는 후보가 건드리지 않았으므로
--       따로 되돌릴 것이 없다.
--     · 기존 정책 4개가 그대로인지 확인: 아래 「확인」의 pg_policies 조회가 4행이고
--       jsa_documents_role_boundary_* 가 0행이면 된다.
--     · 적용 전 절차는 docs/jsa-role-boundary-candidate.md §11.2 를 따른다 —
--       격리 엔진 시험 U01~U20 을 먼저 통과 → 별도 운영 승인 → 읽기 전용 카탈로그 preflight/롤백 준비 → 적용.
-- ============================================================================

begin;

-- ---------------------------------------------------------------- 0. fail-closed 카탈로그 preflight (R3)
-- 삭제 전에 후보 객체 4개(함수 2 · 정책 2)의 현재 상태를 카탈로그에서 읽어 3상태로 판별한다.
--   · Clean initial install(후보 객체 0개, 같은 이름 오버로드 0개) → 이미 롤백됨, DROP IF EXISTS 는 no-op
--   · Exact known installed candidate(4개 모두 이 후보가 설치한 정확한 상태) → 삭제 진행
--   · Unexpected / partial collision(일부만 존재 · 정의·소유자·ACL·정책식 다름 · 같은 이름 다른 시그니처)
--       → RAISE EXCEPTION(삭제 0건). 알 수 없는 객체를 지우지 않는다.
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
    raise exception 'JSA role-boundary rollback preflight: schema public 없음 — 중단(삭제 0).';
  end if;
  if v_auth is null then
    raise exception 'JSA role-boundary rollback preflight: role authenticated 없음 — 검증 불가, 중단(삭제 0).';
  end if;
  if v_sql is null then
    raise exception 'JSA role-boundary rollback preflight: language sql 없음 — 검증 불가, 중단(삭제 0).';
  end if;
  select c.oid into v_rel
    from pg_class c
   where c.relnamespace = v_ns and c.relname = 'jsa_documents' and c.relkind in ('r', 'p');
  if v_rel is null then
    raise exception 'JSA role-boundary rollback preflight: public.jsa_documents 테이블 없음 — 이 후보가 설치된 상태가 아니므로 중단(삭제 0).';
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

  if v_named <> v_fn_found then
    raise exception 'JSA role-boundary rollback preflight: 후보 함수 이름의 다른 시그니처(오버로드) 또는 예상 밖 함수가 있습니다(named=%, exact=%) — 삭제하지 않고 중단(삭제 0).', v_named, v_fn_found;
  end if;

  v_total := v_fn_found + v_pol_found;

  if v_total = 0 then
    -- Clean initial install(후보 객체 0개, 같은 이름 오버로드 0개) — 이미 롤백됨 또는 적용 전. DROP IF EXISTS 는 no-op.
    return;
  end if;

  if v_total < 4 then
    -- partial collision(일부만 존재 = partial drift) — 어느 것이 후보가 만든 것인지 확정할 수 없어 삭제하지 않는다.
    raise exception 'JSA role-boundary rollback preflight: 후보 객체가 일부만 존재합니다(found=%/4, missing: %) — 알 수 없는 상태이므로 삭제하지 않고 중단(삭제 0).', v_total, v_missing;
  end if;

  if v_bad <> '' then
    -- Unexpected / unknown drift — 이름은 같지만 정의·소유자·ACL·정책식이 이 후보가 설치한 상태와 다르다 = 지우지 않는다.
    raise exception 'JSA role-boundary rollback preflight: 같은 이름의 객체가 이 후보의 설치 상태와 다릅니다(%) — 이 후보가 만든 것이 아니므로 삭제하지 않고 중단(삭제 0).', v_bad;
  end if;

  -- Exact known installed candidate(4개 모두 이 후보가 설치한 정확한 상태) — 삭제 진행.
  return;
end
$$;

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
