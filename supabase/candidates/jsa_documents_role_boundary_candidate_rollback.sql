-- ============================================================================
-- HSE-Hub AI JSA — 서버 역할 경계 후보 롤백(복구)
--   supabase/candidates/jsa_documents_role_boundary_candidate.sql 을 적용한 경우에만 실행한다.
--   2027-01-01 · 오프라인 초안 · 운영 DB 미적용 상태(이 파일도 운영 DB 에서 실행하지 않았다).
--
--   R5 통합 보완(2027-01-01 · Issue #23 릴리 `#8270544494`·`#8270613016` 대응):
--     · 후보 SQL R5 와 jsa_draft_only_state 본문(workflow.compliance 허용 10키·문자열 값 검증)을 100% 동기화한다.
--       롤백 preflight 는 이 R5 본문과 정확히 일치하는 함수 2개·정책 2개만 삭제한다(R5 이전 본문이 남은 DB 는 불일치로 중단).
--     · 롤백은 삭제만 하므로 DDL 이후 사후 ACL 블록은 없다(사전 preflight 가 직접 ACL·유효 권한을 계속 검사).
--   R4 통합 보완(2027-01-01 · Issue #23 릴리 `#8264643422`·`#8270102597` / 뮤즈 `#8270131940` 대응):
--     · 적용 SQL 과 같은 수준의 정확한 fail-closed preflight 를 롤백에도 적용한다.
--     · pg_proc 의미 속성 누락 7종(proisstrict·proretset·prokind·proparallel·proleakproof·pronargdefaults·proargmodes)과
--       prosecdef(false=SECURITY INVOKER)·provolatile·prorettype·proargtypes·proallargtypes·proargnames·proconfig·
--       prosrc·probin·prosqlbody·proowner·prolang 를 모두 정확 비교한다. proconfig 는 원본 text[] 정확 일치
--       (ARRAY['search_path=public, pg_temp']::text[]). pg_get_functiondef(oid) 정확 문자열 대조로 이중 검증한다.
--     · 정책식은 pg_get_expr(polqual/polwithcheck, polrelid) 원본 문자열을 대소문자·따옴표·스키마·인자 그대로 비교한다.
--       손실 정규화(lower·따옴표/공백/괄호 제거) 없음. pg_depend 로 정책이 참조하는 함수 OID 정체성을 확인한다.
--     · 함수명 충돌 검사는 lower(proname) 기준으로 오버로드·대소문자 변형까지 차단한다.
--     · RAISE EXCEPTION 메시지에 불일치 항목명·기대/실제 상태·다음 조치를 담는다(뮤즈 `#8270131940`).
--   R3 보완(2027-01-01 · Issue #23 댓글 #8264049435 대응) — fail-closed 카탈로그 preflight:
--     · 삭제(DROP) 전에 읽기 전용 DO 블록이 pg_proc(+pg_namespace/pg_roles/pg_language/소유자·ACL·prosecdef·prosrc·proconfig)와
--       pg_policy(+pg_class/permissive/cmd/roles/qual/with_check; pg_get_expr)를 점검한다.
--     · 후보가 설치한 객체 4개(함수 2 · 정책 2)가 모두 이 후보의 정확한 정의·소유자·ACL·정책식과 일치할 때만 삭제한다.
--       (전부 없음 = 이미 롤백됨 → DROP IF EXISTS no-op / 일부만 존재 = partial drift / 하나라도 다름 = unknown drift)
--     · 예상과 다른 객체(unknown drift)나 일부만 남은 상태이면 DO 블록이 RAISE EXCEPTION 으로 중단해
--       어떤 DROP 도 실행되지 않는다(삭제 0건). 알 수 없는 객체를 절대 지우지 않는다.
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

-- ---------------------------------------------------------------- 0. fail-closed 카탈로그 preflight (R4)
-- 삭제 전에 후보 객체 4개(함수 2 · 정책 2)의 현재 상태를 카탈로그에서 읽어 3상태로 판별한다.
--   · Clean initial install(후보 객체 0개, 같은 이름 오버로드·대소문자 변형 0개) → 이미 롤백됨, DROP IF EXISTS 는 no-op
--   · Exact known installed candidate(4개 모두 이 후보가 설치한 정확한 상태) → 삭제 진행
--   · Unexpected / partial collision(일부만 존재 · 정의·속성·ACL·정책식 다름 · 오버로드·대소문자 변형)
--       → RAISE EXCEPTION(삭제 0건). 알 수 없는 객체를 지우지 않는다.
-- 이 블록은 카탈로그 읽기만 하며 DDL/DML 을 하지 않는다. 실제 PostgreSQL 엔진에서 실행해 검증하지 않은 오프라인 초안이다.
do $$
declare
  v_owner        oid;
  v_auth         oid;
  v_anon         oid;
  v_anon_super   boolean := false;
  v_svc          oid;
  v_sql          oid;
  v_ns           oid;
  v_rel          oid;
  v_fn           oid;
  v_role_fn      oid;
  v_draft_fn     oid;
  v_variant_cnt  int := 0;
  v_variant_list text := '';
  v_fn_found     int := 0;
  v_pol_found    int := 0;
  v_total        int := 0;
  v_missing      text := '';
  v_bad          text := '';
  v_expected_q   text;
  v_expected_u   text;
  v_cfg          text[];
  v_acl_actual   text;
  v_expr         text;
  v_deps         oid[];
  v_fdef         text;
  r              record;
  p              record;
begin
  -- 기대값 — 함수 설정은 원본 text[] 정확 일치(따옴표 단일 스키마 search_path="public, pg_temp" 와 구분).
  v_cfg := array['search_path=public, pg_temp']::text[];
  -- 기대 정책식 — PostgreSQL pg_get_expr 원본 문자열. 공백 외 정규화 없음(대소문자·따옴표·스키마·인자 보존).
  v_expected_q := '((public.jsa_confirmed_role() IS NOT NULL) OR public.jsa_draft_only_state(status, workflow))';
  v_expected_u := '((jsa_confirmed_role() IS NOT NULL) OR jsa_draft_only_state(status, workflow))';

  select oid into v_owner from pg_roles where rolname = current_user;
  select oid into v_auth from pg_roles where rolname = 'authenticated';
  select oid, rolsuper into v_anon, v_anon_super from pg_roles where rolname = 'anon';
  select oid into v_svc from pg_roles where rolname = 'service_role';
  select oid into v_sql from pg_language where lanname = 'sql';
  select oid into v_ns from pg_namespace where nspname = 'public';
  if v_ns is null then
    raise exception 'JSA role-boundary rollback preflight 중단 [환경 불충족] 불일치 항목: schema public · 기대: 존재 · 실제: 없음 · 다음 조치: 기준선 스키마가 있는 DB에서 다시 실행하세요. 삭제 0건(트랜잭션 롤백).';
  end if;
  if v_auth is null then
    raise exception 'JSA role-boundary rollback preflight 중단 [환경 불충족] 불일치 항목: role authenticated · 기대: 존재 · 실제: 없음 · 다음 조치: Supabase 기준 역할이 있는 DB에서 다시 실행하세요. 삭제 0건(트랜잭션 롤백).';
  end if;
  if v_anon is null then
    raise exception 'JSA role-boundary rollback preflight 중단 [환경 불충족] 불일치 항목: role anon · 기대: 존재 · 실제: 없음 · 다음 조치: Supabase 기준 역할이 있는 DB에서 다시 실행하세요. 삭제 0건(트랜잭션 롤백).';
  end if;
  if v_sql is null then
    raise exception 'JSA role-boundary rollback preflight 중단 [환경 불충족] 불일치 항목: language sql · 기대: 존재 · 실제: 없음 · 다음 조치: PostgreSQL 기준 언어가 있는 DB에서 다시 실행하세요. 삭제 0건(트랜잭션 롤백).';
  end if;
  select c.oid into v_rel
    from pg_class c
   where c.relnamespace = v_ns and c.relname = 'jsa_documents' and c.relkind in ('r', 'p');
  if v_rel is null then
    raise exception 'JSA role-boundary rollback preflight 중단 [환경 불충족] 불일치 항목: public.jsa_documents 테이블 · 기대: 존재 · 실제: 없음 · 다음 조치: 이 후보가 설치된 DB인지 확인한 뒤 다시 실행하세요. 삭제 0건(트랜잭션 롤백).';
  end if;

  -- 0-1. 후보 함수 2개 — 정확한 스키마·이름·시그니처로 찾고, 모든 의미 속성·원본 proconfig·원본 prosrc·
  --      pg_get_functiondef·ACL 을 정확히 검사한다(손실 정규화 없음).
  for r in
    select * from (values
      ('jsa_confirmed_role'::text, ''::text, ''::text, null::text[], 'text'::text, 'text'::regtype,
       $src_role$
  select mp.role
    from public.member_profiles mp
   where mp.user_id = auth.uid()
     and mp.role in ('member', 'admin', 'super_admin')
   limit 1
$src_role$::text),
      ('jsa_draft_only_state'::text, 'text, jsonb'::text, 'p_status text, p_workflow jsonb'::text,
       array['p_status', 'p_workflow']::text[], 'boolean'::text, 'boolean'::regtype,
       $src_draft$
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
$src_draft$::text)
    ) as t(fname, sigtypes, dargs, argnames, retname, rettype, src_body)
  loop
    v_fn := to_regprocedure('public.' || r.fname || '(' || r.sigtypes || ')')::oid;
    if v_fn is null then
      v_missing := v_missing || format('function public.%s(%s); ', r.fname, r.sigtypes);
      continue;
    end if;
    v_fn_found := v_fn_found + 1;
    if r.fname = 'jsa_confirmed_role' then
      v_role_fn := v_fn;
    else
      v_draft_fn := v_fn;
    end if;

    select * into p from pg_proc pp where pp.oid = v_fn;

    if p.pronamespace is distinct from v_ns then
      v_bad := v_bad || format('function %s: pronamespace(기대=%s, 실제=%s); ', r.fname, v_ns, coalesce(p.pronamespace::text, 'NULL'));
    end if;
    if p.proname is distinct from r.fname then
      v_bad := v_bad || format('function %s: proname(기대=%s, 실제=%s); ', r.fname, r.fname, coalesce(p.proname, 'NULL'));
    end if;
    if p.proowner is distinct from v_owner then
      v_bad := v_bad || format('function %s: proowner(기대=%s, 실제=%s); ', r.fname, v_owner, coalesce(p.proowner::text, 'NULL'));
    end if;
    if p.prolang is distinct from v_sql then
      v_bad := v_bad || format('function %s: prolang(기대=%s, 실제=%s); ', r.fname, v_sql, coalesce(p.prolang::text, 'NULL'));
    end if;
    if p.prokind is distinct from 'f' then
      v_bad := v_bad || format('function %s: prokind(기대=f, 실제=%s); ', r.fname, coalesce(p.prokind::text, 'NULL'));
    end if;
    if p.prorettype is distinct from r.rettype then
      v_bad := v_bad || format('function %s: prorettype(기대=%s, 실제=%s); ', r.fname, r.rettype, coalesce(p.prorettype::text, 'NULL'));
    end if;
    if p.proretset is distinct from false then
      v_bad := v_bad || format('function %s: proretset(기대=false, 실제=%s); ', r.fname, coalesce(p.proretset::text, 'NULL'));
    end if;
    if p.provolatile is distinct from 's' then
      v_bad := v_bad || format('function %s: provolatile(기대=s, 실제=%s); ', r.fname, coalesce(p.provolatile::text, 'NULL'));
    end if;
    if p.proisstrict is distinct from false then
      v_bad := v_bad || format('function %s: proisstrict(기대=false, 실제=%s); ', r.fname, coalesce(p.proisstrict::text, 'NULL'));
    end if;
    if p.proleakproof is distinct from false then
      v_bad := v_bad || format('function %s: proleakproof(기대=false, 실제=%s); ', r.fname, coalesce(p.proleakproof::text, 'NULL'));
    end if;
    if p.proparallel is distinct from 'u' then
      v_bad := v_bad || format('function %s: proparallel(기대=u, 실제=%s); ', r.fname, coalesce(p.proparallel::text, 'NULL'));
    end if;
    if p.prosecdef is distinct from false then
      v_bad := v_bad || format('function %s: prosecdef(기대=false(SECURITY INVOKER), 실제=%s); ', r.fname, coalesce(p.prosecdef::text, 'NULL'));
    end if;
    if oidvectortypes(p.proargtypes) is distinct from r.sigtypes then
      v_bad := v_bad || format('function %s: proargtypes(기대=%s, 실제=%s); ', r.fname, r.sigtypes, coalesce(oidvectortypes(p.proargtypes), 'NULL'));
    end if;
    if p.proallargtypes is not null then
      v_bad := v_bad || format('function %s: proallargtypes(기대=NULL, 실제=%s); ', r.fname, p.proallargtypes::text);
    end if;
    if p.proargmodes is not null then
      v_bad := v_bad || format('function %s: proargmodes(기대=NULL, 실제=%s); ', r.fname, p.proargmodes::text);
    end if;
    if p.proargnames is distinct from r.argnames then
      v_bad := v_bad || format('function %s: proargnames(기대=%s, 실제=%s); ', r.fname, coalesce(r.argnames::text, 'NULL'), coalesce(p.proargnames::text, 'NULL'));
    end if;
    if p.pronargdefaults is distinct from 0 then
      v_bad := v_bad || format('function %s: pronargdefaults(기대=0, 실제=%s); ', r.fname, coalesce(p.pronargdefaults::text, 'NULL'));
    end if;
    if p.proconfig is distinct from v_cfg then
      v_bad := v_bad || format('function %s: proconfig 원본 배열(기대=%s, 실제=%s); ', r.fname, v_cfg::text, coalesce(p.proconfig::text, 'NULL'));
    end if;
    if p.prosrc is distinct from r.src_body then
      v_bad := v_bad || format('function %s: prosrc 원본 정의(기대=%s, 실제=%s); ', r.fname, r.src_body, coalesce(p.prosrc, 'NULL'));
    end if;
    if p.probin is not null then
      v_bad := v_bad || format('function %s: probin(기대=NULL, 실제=%s); ', r.fname, p.probin);
    end if;
    if p.prosqlbody is not null then
      v_bad := v_bad || format('function %s: prosqlbody(기대=NULL, 실제=존재); ', r.fname);
    end if;

    -- pg_get_functiondef 원본 문자열 대조(이중 검증) — PostgreSQL 15~17 출력 형식 그대로.
    v_fdef := 'CREATE OR REPLACE FUNCTION public.' || r.fname || '(' || r.dargs || ')' || chr(10)
              || ' RETURNS ' || r.retname || chr(10)
              || ' LANGUAGE sql' || chr(10)
              || ' STABLE' || chr(10)
              || ' SET search_path TO ''public'', ''pg_temp''' || chr(10)
              || 'AS $function$' || r.src_body || '$function$' || chr(10);
    if pg_catalog.pg_get_functiondef(v_fn) is distinct from v_fdef then
      v_bad := v_bad || format('function %s: pg_get_functiondef(기대=%s, 실제=%s); ', r.fname, v_fdef, coalesce(pg_catalog.pg_get_functiondef(v_fn), 'NULL'));
    end if;

    -- ACL: 직접 부여된 ACL 형태(PUBLIC/anon/기타/grantable 금지 · authenticated EXECUTE 필수) + 유효 권한(상속 역할 포함)
    if exists (
         select 1
           from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          where a.is_grantable
             or a.grantee = 0
             or a.grantee = v_anon
             or (a.grantee <> p.proowner and a.grantee <> v_auth
                 and (v_svc is null or a.grantee <> v_svc))
       )
       or not exists (
         select 1
           from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          where a.grantee = v_auth and a.privilege_type = 'EXECUTE' and not a.is_grantable
       ) then
      v_acl_actual := case when p.proacl is null then 'NULL(기본 ACL)' else p.proacl::text end;
      v_bad := v_bad || format('function %s: proacl 직접 ACL(기대=owner+authenticated(+service_role) EXECUTE만·PUBLIC/anon/기타/grantable 없음, 실제=%s); ', r.fname, v_acl_actual);
    end if;
    if not pg_catalog.has_function_privilege(v_auth, v_fn, 'EXECUTE') then
      v_bad := v_bad || format('function %s: 유효 ACL authenticated EXECUTE(기대=true, 실제=false); ', r.fname);
    end if;
    if coalesce(v_anon_super, false) = false and pg_catalog.has_function_privilege(v_anon, v_fn, 'EXECUTE') then
      v_bad := v_bad || format('function %s: 유효 ACL anon EXECUTE(기대=false, 실제=true); ', r.fname);
    end if;
  end loop;

  -- 0-2. 후보 정책 2개 — public.jsa_documents 의 같은 이름 정책의 permissive/cmd/roles/qual/with_check 를 검사한다.
  --      정책식은 pg_get_expr 원본 문자열을 대소문자·따옴표·스키마·인자 보존 그대로 비교한다(손실 정규화 금지).
  for r in
    select * from (values
      ('jsa_documents_role_boundary_insert'::text, 'a'::text, false),
      ('jsa_documents_role_boundary_update'::text, 'w'::text, true)
    ) as t(pname, pcmd, needs_qual)
  loop
    select * into p
      from pg_policy pp
     where pp.polrelid = v_rel and pp.polname = r.pname;
    if not found then
      v_missing := v_missing || format('policy %s; ', r.pname);
      continue;
    end if;
    v_pol_found := v_pol_found + 1;

    if p.polrelid is distinct from v_rel then
      v_bad := v_bad || format('policy %s: polrelid(기대=%s, 실제=%s); ', r.pname, v_rel, coalesce(p.polrelid::text, 'NULL'));
    end if;
    if p.polpermissive is distinct from false then
      v_bad := v_bad || format('policy %s: polpermissive(기대=false, 실제=%s); ', r.pname, coalesce(p.polpermissive::text, 'NULL'));
    end if;
    if p.polcmd::text is distinct from r.pcmd then
      v_bad := v_bad || format('policy %s: polcmd(기대=%s, 실제=%s); ', r.pname, r.pcmd, coalesce(p.polcmd::text, 'NULL'));
    end if;
    if p.polroles is distinct from array[v_auth]::oid[] then
      v_bad := v_bad || format('policy %s: polroles(기대={authenticated oid %s}, 실제=%s); ', r.pname, v_auth, coalesce(p.polroles::text, 'NULL'));
    end if;

    if r.needs_qual then
      if p.polqual is null then
        v_bad := v_bad || format('policy %s: polqual(기대=정책식, 실제=NULL); ', r.pname);
      else
        v_expr := pg_catalog.pg_get_expr(p.polqual, p.polrelid);
        if v_expr is distinct from v_expected_q and v_expr is distinct from v_expected_u then
          v_bad := v_bad || format('policy %s: polqual pg_get_expr(기대=%s 또는 %s, 실제=%s); ', r.pname, v_expected_q, v_expected_u, v_expr);
        end if;
      end if;
    else
      if p.polqual is not null then
        v_bad := v_bad || format('policy %s: polqual(기대=NULL, 실제=%s); ', r.pname, pg_catalog.pg_get_expr(p.polqual, p.polrelid));
      end if;
    end if;

    if p.polwithcheck is null then
      v_bad := v_bad || format('policy %s: polwithcheck(기대=정책식, 실제=NULL); ', r.pname);
    else
      v_expr := pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid);
      if v_expr is distinct from v_expected_q and v_expr is distinct from v_expected_u then
        v_bad := v_bad || format('policy %s: polwithcheck pg_get_expr(기대=%s 또는 %s, 실제=%s); ', r.pname, v_expected_q, v_expected_u, v_expr);
      end if;
    end if;

    -- 정책식이 참조하는 함수 OID 정체성 — pg_depend(classid=pg_policy) 가 후보 함수 2개 OID 와 정확히 일치해야 한다.
    if v_role_fn is not null and v_draft_fn is not null then
      select coalesce(array_agg(distinct d.refobjid order by d.refobjid), array[]::oid[])
        into v_deps
        from pg_depend d
       where d.classid = 'pg_policy'::regclass
         and d.objid = p.oid
         and d.refclassid = 'pg_proc'::regclass
         and d.deptype = 'n';
      if array_length(v_deps, 1) is distinct from 2
         or not (v_deps @> array[v_role_fn, v_draft_fn])
         or not (v_deps <@ array[v_role_fn, v_draft_fn]) then
        v_bad := v_bad || format('policy %s: 참조 함수 OID(pg_depend)(기대={jsa_confirmed_role oid %s, jsa_draft_only_state oid %s}, 실제=%s); ', r.pname, v_role_fn, v_draft_fn, coalesce(v_deps::text, 'NULL'));
      end if;
    end if;
  end loop;

  -- 0-3. 같은 이름의 오버로드·대소문자 변형(public."JSA_CONFIRMED_ROLE"() 등)도 충돌로 본다.
  select count(*),
         coalesce(string_agg(format('public.%I(%s)', pp.proname, oidvectortypes(pp.proargtypes)), ', ' order by pp.proname, pp.oid), '')
    into v_variant_cnt, v_variant_list
    from pg_proc pp
   where pp.pronamespace = v_ns
     and lower(pp.proname) in ('jsa_confirmed_role', 'jsa_draft_only_state');
  if v_variant_cnt <> v_fn_found then
    raise exception 'JSA role-boundary rollback preflight 중단 [함수 이름 충돌: 오버로드/대소문자 변형] 불일치 항목: public 스키마 후보 함수명 / 기대: public.jsa_confirmed_role(), public.jsa_draft_only_state(text, jsonb) 정확히 2개(또는 0개) / 실제: %개 [%], 정확 일치 %개 / 다음 조치: 같은 이름의 대소문자 변형·오버로드 함수를 확인해 제거하거나 충돌이 없는 DB에서 실행하세요. 삭제 0건(트랜잭션 롤백).', v_variant_cnt, v_variant_list, v_fn_found;
  end if;

  v_total := v_fn_found + v_pol_found;

  if v_total = 0 then
    -- Clean initial install(후보 객체 0개, 오버로드·대소문자 변형 0개) — 이미 롤백됨 또는 적용 전. DROP IF EXISTS 는 no-op.
    return;
  end if;

  if v_total < 4 then
    -- partial collision(일부만 존재 = partial drift) — 어느 것이 후보가 만든 것인지 확정할 수 없어 삭제하지 않는다.
    raise exception 'JSA role-boundary rollback preflight 중단 [partial collision: 후보 객체 일부만 존재] 불일치 항목: 후보 객체 4개 중 %개만 존재 / 기대: 4개 모두 정확 일치(또는 0개) / 실제: 존재 %, 누락: %, 불일치: % / 다음 조치: 남은 객체가 이 후보가 만든 것인지 확인하고 수동 정리한 뒤 다시 실행하세요. 이번 실행은 삭제 0건입니다(트랜잭션 롤백).', v_total, v_total, coalesce(nullif(v_missing, ''), '없음'), coalesce(nullif(v_bad, ''), '없음');
  end if;

  if v_bad <> '' then
    -- Unexpected / unknown drift — 이름은 같지만 정의·속성·ACL·정책식이 이 후보가 설치한 상태와 다르다 = 지우지 않는다.
    raise exception 'JSA role-boundary rollback preflight 중단 [unexpected collision: 기존 객체가 후보 설치 상태와 다름] 불일치 항목: % / 기대: 후보가 설치한 정확한 정의·의미 속성·ACL·정책식 / 실제: 위 항목 불일치 / 다음 조치: 이 후보가 만든 객체가 아니므로 삭제하지 않았습니다. 해당 객체를 수동으로 확인·백업한 뒤 다시 실행하세요. 이번 실행은 삭제 0건입니다(트랜잭션 롤백).', v_bad;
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
