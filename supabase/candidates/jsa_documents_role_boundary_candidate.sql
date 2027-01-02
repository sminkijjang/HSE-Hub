-- ============================================================================
-- HSE-Hub AI JSA — 서버 역할 경계(role boundary) 후보 · jsa_documents 상태/워크플로 변경
--   2027-01-01 · 오프라인 초안(Draft PR #88) · 운영 DB 미적용 · 무료(0원)
--   R5 통합 보완(2027-01-01 · Issue #23 릴리 `#8270544494`·`#8270613016` 대응):
--     · (A) 클린 설치(v_total=0) 사후 ACL 결함: 사전 preflight 는 객체 0개일 때 조기 반환하므로, DDL 실행 직후·COMMIT 직전
--       같은 트랜잭션 안에서 사후 검증 DO 블록이 카탈로그·직접 ACL(aclexplode)·유효 권한(has_function_privilege, 상속 포함)을
--       다시 fail-closed 로 검사한다. PUBLIC·anon·소유자/authenticated/service_role 외 임의 역할(ALTER DEFAULT PRIVILEGES 로
--       붙은 extra_role 포함)에 EXECUTE 가 있거나 anon→authenticated 상속으로 anon 유효 EXECUTE 가 true 이면
--       RAISE EXCEPTION → 트랜잭션 전체 롤백(후보 객체 0개 잔존). 무관한 역할·기본 권한은 바꾸지 않는다(읽기 전용).
--     · (B) PR #88 R4 × PR #89(`39763122`) 연동 회귀(RA-COMPLIANCE-RLS-01): PR #89 의 위험성평가 법정 기록은
--       workflow.compliance jsonb 키에 저장된다(실제 PR #89 RA_META_KEYS 10키: raType·raDate·raOwner·raParticipants·raRep·
--       raJoinMethod·raSharePlan·raShareResult·raShareTarget·raImproveDone — 값은 모두 문자열). jsa_draft_only_state 는
--       「기본 초안 상태」의 최상위 허용 키에 'compliance' 하나를 더하되, compliance 는 ① JSON 객체 ② 위 10키 외 키 없음
--       ③ 값은 모두 JSON 문자열 일 때만 인정한다. approved·history·status·role·reviewer·rejected 같은 승인/반려/결재/이력·
--       상태 키가 compliance 안팎에 섞이거나 값이 문자열이 아니거나 객체가 아니면 즉시 false(fail-closed).
--       UPDATE USING(OLD)+WITH CHECK(NEW) 는 그대로이므로 보호 행을 compliance-only 초안으로 덮는 공격 차단은 100% 보존.
--   R4 통합 보완(2027-01-01 · Issue #23 릴리 `#8264643422`·`#8270102597` / 뮤즈 `#8270131940` 대응):
--     · pg_proc 의미 속성 누락 7종(proisstrict·proretset·prokind·proparallel·proleakproof·pronargdefaults·proargmodes) 포함,
--       prosecdef(false=SECURITY INVOKER)·provolatile·prorettype·proargtypes·proallargtypes·proargnames·proconfig·prosrc·
--       probin·prosqlbody·proowner·prolang 를 모두 정확 비교한다.
--     · proconfig 는 원본 text[] 정확 일치(ARRAY['search_path=public, pg_temp']::text[]) — 따옴표 단일 스키마
--       `SET search_path = "public, pg_temp"`(proconfig = {search_path="public, pg_temp"})와 구분한다.
--       pg_get_functiondef(oid) 원본 문자열 정확 대조로 이중 검증한다.
--     · 정책식은 pg_get_expr(polqual/polwithcheck, polrelid) 원본 문자열을 대소문자·따옴표·스키마·인자 그대로 비교한다.
--       lower()·따옴표 제거·공백/괄호 제거 같은 손실 정규화를 쓰지 않는다. pg_depend 로 정책이 참조하는 함수 OID 가
--       정확히 후보 함수 2개인지도 확인한다(따옴표 대문자 함수 public."JSA_CONFIRMED_ROLE"() 등 차단).
--     · 함수명 충돌 검사는 public 스키마의 lower(proname) 기준으로 오버로드와 대소문자 변형까지 차단한다.
--     · public.jsa_confirmed_role() 을 SECURITY INVOKER 로 전환한다(릴리 `#8263470664`·`#8270102597` 임시 INVOKER 시험 통과).
--       호출자 authenticated 의 member_profiles 본인 행 SELECT RLS(member_profiles_self_read)·auth.uid() 로 판정하며
--       hse_my_role() 은 호출하지 않는다. 명시적 ACL(REVOKE ALL FROM PUBLIC, anon / GRANT EXECUTE TO authenticated) 유지,
--       has_function_privilege 로 상속 역할을 포함한 유효 ACL 도 확인한다(상속 역할 주의사항은 docs §5.8·§12.1).
--     · RAISE EXCEPTION 메시지에 불일치 항목명·기대/실제 상태·다음 조치를 담는다(뮤즈 `#8270131940` 가독성 요청).
--   R3 보완(2027-01-01 · Issue #23 댓글 #8264049435 대응) — fail-closed 카탈로그 preflight:
--     · begin 직후, 어떤 DDL(CREATE OR REPLACE FUNCTION · DROP POLICY · CREATE POLICY · GRANT/REVOKE · COMMENT)보다
--       먼저 읽기 전용 DO 블록이 pg_proc(+pg_namespace/pg_roles/pg_language/소유자·ACL·prosecdef·prosrc·proconfig)와
--       pg_policy(+pg_class/permissive/cmd/roles/qual/with_check; pg_get_expr)를 점검한다.
--     · 우리 후보 객체 4개(함수 2 · 정책 2)를 3상태로 판별한다.
--         ① Clean initial install      — 우리 이름 객체 0개 → 정상 설치 진행
--         ② Exact known installed      — 4개 모두 스키마·시그니처·소유자·정의·ACL·정책식이 정확히 일치 → 멱등 재적용 통과
--         ③ Unexpected / partial       — 동일 이름·시그니처인데 소유자/정의/ACL/정책식이 다르거나, 일부만 존재하거나,
--                                        같은 이름의 다른 시그니처(오버로드)·대소문자 변형이 있음 → RAISE EXCEPTION 으로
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
--     최상위 키 중 namespaced 키 'analysis' · 'save' · 'compliance' 외에는 아무 키도 없다.
--     · 'analysis'   : 사진/텍스트 분석 근거 — js/jsa.js recToRow 가 기록
--     · 'save'       : 저장 멱등 키 — js/jsa.js recToRow 가 기록
--     · 'compliance' : R5 — PR #89(`39763122`) 위험성평가 법정 기록(실시·참여·공유·3년 보존) 메타.
--                      JSON 객체이고, 허용 키는 정확히 10개(raType · raDate · raOwner · raParticipants · raRep ·
--                      raJoinMethod · raSharePlan · raShareResult · raShareTarget · raImproveDone)뿐이며,
--                      모든 값은 JSON 문자열이어야 한다. 키가 하나라도 다르거나 값이 문자열이 아니거나 객체가 아니면 false.
--     · 'author' · 'reviewed' · 'approved' · 'rejected' · 'history' : Phase 5 표시 워크플로
--       → 이 키가 하나라도 있거나 모르는 키가 생기면 기본 초안 상태가 아니다(fail-closed).
--       → approved·history·status·role·reviewer·rejected 등은 compliance 안팎 어디에 섞여도 모르는 키로 차단된다.
--       → workflow 가 객체가 아니거나(배열·문자열·null) status 가 'draft' 가 아니어도 아니다.
--
--   적용 전제/순서 (자세한 절차는 docs/jsa-role-boundary-candidate.md §11.2)
--     · PostgreSQL 15+ (Supabase). SQL 편집기에서 postgres 역할로 실행. 파일 전체가 한 트랜잭션.
--     · 선행(운영 DB 는 이미 적용 상태 — supabase/README.md 참조):
--       supabase/jsa_documents.sql → supabase/jsa_phase5_workflow.sql → supabase/member_roles.sql
--     · 적용 전에 반드시 격리 엔진 시험 U01~U25(U21~U25 R5 사후 ACL·compliance)을 먼저 통과한다. 그 뒤 별도 운영 승인과
--       읽기 전용 카탈로그 preflight/롤백 준비가 확인된 경우에만 이 파일을 실행한다.
--     · 롤백: supabase/candidates/jsa_documents_role_boundary_candidate_rollback.sql (롤백에도 fail-closed preflight 있음)
--     · 이 파일은 운영 DB · Supabase 대시보드 · 실계정에 접속하지 않고 작성한 초안이다.
-- ============================================================================

begin;

-- ---------------------------------------------------------------- 0. fail-closed 카탈로그 preflight (R4)
-- 설치·재적용 전에 이 후보 이름의 객체(함수 2 · 정책 2)만 카탈로그에서 읽어 3상태로 판별한다.
--   ① clean initial install : 4개 모두 없음 → 진행
--   ② exact known candidate : 4개 모두 이 후보가 설치한 상태와 정확히 일치 → 멱등 재적용 진행
--   ③ unexpected/partial    : 하나라도 다르거나 일부만 존재, 또는 같은 이름의 다른 시그니처·대소문자 변형 → RAISE EXCEPTION(변경 0)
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
  -- 기대값 — 함수 설정은 원본 text[] 정확 일치. 따옴표 단일 스키마 search_path="public, pg_temp" 는
  --   proconfig 원소가 'search_path="public, pg_temp"' 이므로 아래 배열과 다르다(손실 정규화 없음).
  v_cfg := array['search_path=public, pg_temp']::text[];
  -- 기대 정책식 — PostgreSQL pg_get_expr 원본 문자열. 공백 외 어떤 정규화도 하지 않는다.
  --   대소문자·따옴표·스키마·인자를 그대로 보존한다. 현재 search_path 에 public 이 보이면 함수명이
  --   접미어 없이 나오고, 아니면 public. 이 붙는다. 이 두 정확한 형태만 일치로 인정한다.
  v_expected_q := '((public.jsa_confirmed_role() IS NOT NULL) OR public.jsa_draft_only_state(status, workflow))';
  v_expected_u := '((jsa_confirmed_role() IS NOT NULL) OR jsa_draft_only_state(status, workflow))';

  select oid into v_owner from pg_roles where rolname = current_user;
  select oid into v_auth from pg_roles where rolname = 'authenticated';
  select oid, rolsuper into v_anon, v_anon_super from pg_roles where rolname = 'anon';
  select oid into v_svc from pg_roles where rolname = 'service_role';
  select oid into v_sql from pg_language where lanname = 'sql';
  select oid into v_ns from pg_namespace where nspname = 'public';
  if v_ns is null then
    raise exception 'JSA role-boundary preflight 중단 [환경 불충족] 불일치 항목: schema public · 기대: 존재 · 실제: 없음 · 다음 조치: 기준선 스키마가 있는 DB에서 다시 실행하세요. 변경 0건(트랜잭션 롤백).';
  end if;
  if v_auth is null then
    raise exception 'JSA role-boundary preflight 중단 [환경 불충족] 불일치 항목: role authenticated · 기대: 존재 · 실제: 없음 · 다음 조치: Supabase 기준 역할이 있는 DB에서 다시 실행하세요. 변경 0건(트랜잭션 롤백).';
  end if;
  if v_anon is null then
    raise exception 'JSA role-boundary preflight 중단 [환경 불충족] 불일치 항목: role anon · 기대: 존재 · 실제: 없음 · 다음 조치: Supabase 기준 역할이 있는 DB에서 다시 실행하세요. 변경 0건(트랜잭션 롤백).';
  end if;
  if v_sql is null then
    raise exception 'JSA role-boundary preflight 중단 [환경 불충족] 불일치 항목: language sql · 기대: 존재 · 실제: 없음 · 다음 조치: PostgreSQL 기준 언어가 있는 DB에서 다시 실행하세요. 변경 0건(트랜잭션 롤백).';
  end if;
  select c.oid into v_rel
    from pg_class c
   where c.relnamespace = v_ns and c.relname = 'jsa_documents' and c.relkind in ('r', 'p');
  if v_rel is null then
    raise exception 'JSA role-boundary preflight 중단 [환경 불충족] 불일치 항목: public.jsa_documents 테이블 · 기대: 존재 · 실제: 없음 · 다음 조치: 기준선 supabase/jsa_documents.sql 적용 상태를 확인한 뒤 다시 실행하세요. 변경 0건(트랜잭션 롤백).';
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
  --      public 스키마에서 lower(proname) 기준 후보 이름과 같은 함수가 정확 일치한 2개 밖에 있으면 중단(0개일 때도 중단).
  select count(*),
         coalesce(string_agg(format('public.%I(%s)', pp.proname, oidvectortypes(pp.proargtypes)), ', ' order by pp.proname, pp.oid), '')
    into v_variant_cnt, v_variant_list
    from pg_proc pp
   where pp.pronamespace = v_ns
     and lower(pp.proname) in ('jsa_confirmed_role', 'jsa_draft_only_state');
  if v_variant_cnt <> v_fn_found then
    raise exception 'JSA role-boundary preflight 중단 [함수 이름 충돌: 오버로드/대소문자 변형] 불일치 항목: public 스키마 후보 함수명 / 기대: public.jsa_confirmed_role(), public.jsa_draft_only_state(text, jsonb) 정확히 2개(또는 0개) / 실제: %개 [%], 정확 일치 %개 / 다음 조치: 같은 이름의 대소문자 변형·오버로드 함수를 확인해 제거하거나 충돌이 없는 DB에서 실행하세요. 변경 0건(트랜잭션 롤백).', v_variant_cnt, v_variant_list, v_fn_found;
  end if;

  v_total := v_fn_found + v_pol_found;

  if v_total = 0 then
    -- ① clean initial install — 어떤 후보 객체도 없다. 정상 설치로 진행.
    return;
  end if;

  if v_total < 4 then
    -- ③ partial collision — 일부만 존재. 아무것도 바꾸지 않고 중단.
    raise exception 'JSA role-boundary preflight 중단 [partial collision: 후보 객체 일부만 존재] 불일치 항목: 후보 객체 4개 중 %개만 존재 / 기대: 4개 모두 정확 일치(또는 0개) / 실제: 존재 %, 누락: %, 불일치: % / 다음 조치: 남은 객체가 이 후보가 만든 것인지 확인하고 수동 정리한 뒤 다시 실행하세요. 이번 실행은 변경 0건입니다(트랜잭션 롤백).', v_total, v_total, coalesce(nullif(v_missing, ''), '없음'), coalesce(nullif(v_bad, ''), '없음');
  end if;

  if v_bad <> '' then
    -- ③ unexpected collision — 이름은 같지만 정의·속성·ACL·정책식이 이 후보의 설치 상태와 다르다. 덮어쓰지 않는다.
    raise exception 'JSA role-boundary preflight 중단 [unexpected collision: 기존 객체가 후보 설치 상태와 다름] 불일치 항목: % / 기대: 후보가 설치한 정확한 정의·의미 속성·ACL·정책식 / 실제: 위 항목 불일치 / 다음 조치: 이름이 같은 기존 객체를 덮어쓰지 않았습니다. 해당 객체를 수동으로 확인·백업·정리한 뒤 다시 실행하세요. 이번 실행은 변경 0건입니다(트랜잭션 롤백).', v_bad;
  end if;

  -- ② exact known installed candidate — 멱등 재적용으로 진행.
  return;
end
$$;

-- ---------------------------------------------------------------- 1. 함수
-- 1-1. 이 요청의 「확인된 승인 역할」 — member_profiles 직접 조회, 폴백 없음.
--      SECURITY INVOKER(R4): 호출자(authenticated) 권한으로 실행된다. 호출자는 public.member_profiles SELECT 권한
--      (member_roles.sql: grant select to authenticated)과 RLS 정책 member_profiles_self_read
--      (using user_id = auth.uid())를 통해 본인 행만 읽는다. 본문은 public.member_profiles 와 auth.uid() 를
--      스키마까지 명시해 호출하고, hse_my_role() 은 호출하지 않는다(폴백 'member' 미사용).
--      승인 역할이 아니거나(pending · suspended) 프로필 행이 없으면 NULL.
create or replace function public.jsa_confirmed_role()
returns text
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select mp.role
    from public.member_profiles mp
   where mp.user_id = auth.uid()
     and mp.role in ('member', 'admin', 'super_admin')
   limit 1
$$;

comment on function public.jsa_confirmed_role() is
  'JSA 상태/워크플로 경계 후보: member_profiles 에서 확인된 승인 역할(member/admin/super_admin)만 반환. pending/suspended/프로필 없음은 NULL(fail-closed). SECURITY INVOKER·hse_my_role 폴백을 쓰지 않는다.';

-- 1-2. 그 상태가 「기본 초안 상태」인가 —
--      status = 'draft' + workflow 가 JSON 객체 + 최상위 키가 analysis · save · compliance 뿐.
--      compliance(R5, PR #89 법정 기록)는 JSON 객체 + 허용 키 10개(raType·raDate·raOwner·raParticipants·raRep·
--      raJoinMethod·raSharePlan·raShareResult·raShareTarget·raImproveDone)만 + 값은 모두 JSON 문자열일 때만 인정.
--      CASE 가드(중첩): status/workflow 가 NULL 이거나 workflow 가 객체가 아니면 jsonb 빼기(-)를 실행하지 않고
--      ELSE false, compliance 가 객체가 아니면 빼기/jsonb_each 를 실행하지 않고 false 로 결정적 false 를 돌려준다(예외 없음).
create or replace function public.jsa_draft_only_state(p_status text, p_workflow jsonb)
returns boolean
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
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

comment on function public.jsa_draft_only_state(text, jsonb) is
  'JSA 상태/워크플로 경계 후보: 기본 초안 상태(status=draft, workflow 객체, 최상위 키가 analysis·save·compliance 뿐)일 때만 true. compliance 는 R5 법정 기록 10키(모두 문자열)만 허용. 중첩 CASE 가드로 비객체·NULL workflow·비객체 compliance 에서도 예외 없이 false. 표시 워크플로 키·승인/이력 키·모르는 키·비문자열 값은 false.';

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

-- ---------------------------------------------------------------- 3. DDL 이후·COMMIT 전 사후 검증 (R5)
-- 사전 preflight 는 clean install(v_total=0)일 때 카탈로그만 보고 조기 반환하므로, DDL 직후 같은 트랜잭션 안에서
-- ① 카탈로그(함수 2·정책 2·정의·정책식) ② 직접 ACL(aclexplode) ③ 상속을 포함한 유효 권한(has_function_privilege)을
-- 다시 fail-closed 로 검증한다. 하나라도 어긋나면 RAISE EXCEPTION → 트랜잭션 전체 롤백(후보 객체 0개 잔존).
--   · 직접 ACL 금지: PUBLIC(0)·anon·소유자/authenticated/service_role 외 임의 역할(ALTER DEFAULT PRIVILEGES 로 붙는
--     extra_role 포함)·GRANT OPTION.
--   · 유효 권한 금지: anon→authenticated 상속 멤버십처럼 직접 ACL 에 없어도 EXECUTE 가 생기는 경우와
--     authenticated·소유자·service_role 외 비슈퍼유저 역할에 EXECUTE 가 생기는 경우.
--   · 무관한 역할·기본 권한(ALTER DEFAULT PRIVILEGES)·권한을 바꾸거나 지우지 않는다(읽기 전용).
do $$
declare
  v_owner        oid;
  v_auth         oid;
  v_anon         oid;
  v_anon_super   boolean := false;
  v_svc          oid;
  v_ns           oid;
  v_rel          oid;
  v_role_fn      oid;
  v_draft_fn     oid;
  v_variant_cnt  int := 0;
  v_variant_list text := '';
  v_bad          text := '';
  v_acl_actual   text;
  v_expr         text;
  v_deps         oid[];
  v_cfg          text[];
  v_expected_q   text;
  v_expected_u   text;
  v_fdef         text;
  r              record;
  p              record;
  g              record;
begin
  v_cfg := array['search_path=public, pg_temp']::text[];
  v_expected_q := '((public.jsa_confirmed_role() IS NOT NULL) OR public.jsa_draft_only_state(status, workflow))';
  v_expected_u := '((jsa_confirmed_role() IS NOT NULL) OR jsa_draft_only_state(status, workflow))';

  select oid into v_owner from pg_roles where rolname = current_user;
  select oid into v_auth from pg_roles where rolname = 'authenticated';
  select oid, rolsuper into v_anon, v_anon_super from pg_roles where rolname = 'anon';
  select oid into v_svc from pg_roles where rolname = 'service_role';
  select oid into v_ns from pg_namespace where nspname = 'public';
  select c.oid into v_rel
    from pg_class c
   where c.relnamespace = v_ns and c.relname = 'jsa_documents' and c.relkind in ('r', 'p');

  v_role_fn := to_regprocedure('public.jsa_confirmed_role()')::oid;
  v_draft_fn := to_regprocedure('public.jsa_draft_only_state(text, jsonb)')::oid;
  if v_role_fn is null then
    v_bad := v_bad || 'function public.jsa_confirmed_role(): 기대=존재 · 실제=없음; ';
  end if;
  if v_draft_fn is null then
    v_bad := v_bad || 'function public.jsa_draft_only_state(text, jsonb): 기대=존재 · 실제=없음; ';
  end if;

  select count(*),
         coalesce(string_agg(format('public.%I(%s)', pp.proname, oidvectortypes(pp.proargtypes)), ', ' order by pp.proname, pp.oid), '')
    into v_variant_cnt, v_variant_list
    from pg_proc pp
   where pp.pronamespace = v_ns
     and lower(pp.proname) in ('jsa_confirmed_role', 'jsa_draft_only_state');
  if v_variant_cnt <> 2 then
    v_bad := v_bad || format('function 후보 이름 집합: 기대=정확히 2개(jsa_confirmed_role·jsa_draft_only_state) · 실제=%s개 [%s]; ', v_variant_cnt, v_variant_list);
  end if;

  -- 3-1. 함수 2개 — 정의·속성 재확인 + 직접 ACL(aclexplode) + 유효 권한(has_function_privilege, 상속 포함)
  for r in
    select * from (values
      (v_role_fn, 'jsa_confirmed_role'::text, ''::text, 'text'::text, null::text[], 'text'::regtype,
       $src_role$
  select mp.role
    from public.member_profiles mp
   where mp.user_id = auth.uid()
     and mp.role in ('member', 'admin', 'super_admin')
   limit 1
$src_role$::text),
      (v_draft_fn, 'jsa_draft_only_state'::text, 'p_status text, p_workflow jsonb'::text, 'boolean'::text,
       array['p_status', 'p_workflow']::text[], 'boolean'::regtype,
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
    ) as t(fn_oid, fname, dargs, retname, argnames, rettype, src_body)
  loop
    if r.fn_oid is null then
      continue;
    end if;
    select * into p from pg_proc pp where pp.oid = r.fn_oid;

    if p.pronamespace is distinct from v_ns then
      v_bad := v_bad || format('function %s: pronamespace(기대=%s · 실제=%s); ', r.fname, v_ns, coalesce(p.pronamespace::text, 'NULL'));
    end if;
    if p.proname is distinct from r.fname then
      v_bad := v_bad || format('function %s: proname(기대=%s · 실제=%s); ', r.fname, r.fname, coalesce(p.proname, 'NULL'));
    end if;
    if p.proowner is distinct from v_owner then
      v_bad := v_bad || format('function %s: proowner(기대=%s · 실제=%s); ', r.fname, v_owner, coalesce(p.proowner::text, 'NULL'));
    end if;
    if p.prorettype is distinct from r.rettype then
      v_bad := v_bad || format('function %s: prorettype(기대=%s · 실제=%s); ', r.fname, r.rettype, coalesce(p.prorettype::text, 'NULL'));
    end if;
    if p.prosecdef is distinct from false then
      v_bad := v_bad || format('function %s: prosecdef(기대=false(SECURITY INVOKER) · 실제=%s); ', r.fname, coalesce(p.prosecdef::text, 'NULL'));
    end if;
    if p.proargnames is distinct from r.argnames then
      v_bad := v_bad || format('function %s: proargnames(기대=%s · 실제=%s); ', r.fname, coalesce(r.argnames::text, 'NULL'), coalesce(p.proargnames::text, 'NULL'));
    end if;
    if p.proconfig is distinct from v_cfg then
      v_bad := v_bad || format('function %s: proconfig 원본 배열(기대=%s · 실제=%s); ', r.fname, v_cfg::text, coalesce(p.proconfig::text, 'NULL'));
    end if;
    if p.prosrc is distinct from r.src_body then
      v_bad := v_bad || format('function %s: prosrc 원본 정의(기대=%s · 실제=%s); ', r.fname, r.src_body, coalesce(p.prosrc, 'NULL'));
    end if;

    v_fdef := 'CREATE OR REPLACE FUNCTION public.' || r.fname || '(' || r.dargs || ')' || chr(10)
              || ' RETURNS ' || r.retname || chr(10)
              || ' LANGUAGE sql' || chr(10)
              || ' STABLE' || chr(10)
              || ' SET search_path TO ''public'', ''pg_temp''' || chr(10)
              || 'AS $function$' || r.src_body || '$function$' || chr(10);
    if pg_catalog.pg_get_functiondef(r.fn_oid) is distinct from v_fdef then
      v_bad := v_bad || format('function %s: pg_get_functiondef(기대=%s · 실제=%s); ', r.fname, v_fdef, coalesce(pg_catalog.pg_get_functiondef(r.fn_oid), 'NULL'));
    end if;

    -- 직접 ACL(aclexplode): 허용 = 소유자·authenticated·service_role EXECUTE 만. PUBLIC(0)·anon·임의 역할·GRANT OPTION 금지.
    if exists (
         select 1
           from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          where a.is_grantable
             or a.grantee = 0
             or a.grantee = v_anon
             or (a.grantee <> p.proowner and a.grantee <> v_auth
                 and (v_svc is null or a.grantee <> v_svc))
       ) then
      v_acl_actual := case when p.proacl is null then 'NULL(기본 ACL)' else p.proacl::text end;
      v_bad := v_bad || format('function %s: 직접 ACL(기대=소유자+authenticated(+service_role) EXECUTE 만·PUBLIC/anon/기타 역할/grantable 없음 · 실제=%s); ', r.fname, v_acl_actual);
    end if;
    if not exists (
         select 1
           from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          where a.grantee = v_auth and a.privilege_type = 'EXECUTE' and not a.is_grantable
       ) then
      v_acl_actual := case when p.proacl is null then 'NULL(기본 ACL)' else p.proacl::text end;
      v_bad := v_bad || format('function %s: 직접 ACL authenticated EXECUTE(기대=있음 · 실제=없음 · proacl=%s); ', r.fname, v_acl_actual);
    end if;

    -- 유효 권한(상속 역할 포함): authenticated=true · anon=false · 그 외 비슈퍼유저 역할(소유자·authenticated·service_role 외)은 모두 false.
    if not pg_catalog.has_function_privilege(v_auth, r.fn_oid, 'EXECUTE') then
      v_bad := v_bad || format('function %s: 유효 ACL authenticated EXECUTE(기대=true · 실제=false); ', r.fname);
    end if;
    if coalesce(v_anon_super, false) = false and pg_catalog.has_function_privilege(v_anon, r.fn_oid, 'EXECUTE') then
      v_bad := v_bad || format('function %s: 유효 ACL anon EXECUTE(기대=false · 실제=true — anon→authenticated 상속 멤버십 포함); ', r.fname);
    end if;
    for g in
      select ro.oid, ro.rolname
        from pg_roles ro
       where not ro.rolsuper
         and ro.oid <> v_auth
         and ro.oid <> p.proowner
         and (v_anon is null or ro.oid <> v_anon)
         and (v_svc is null or ro.oid <> v_svc)
         and pg_catalog.has_function_privilege(ro.oid, r.fn_oid, 'EXECUTE')
    loop
      v_bad := v_bad || format('function %s: 유효 ACL 역할 %s EXECUTE(기대=false · 실제=true — 직접 부여·기본 권한(ALTER DEFAULT PRIVILEGES)·역할 상속); ', r.fname, g.rolname);
    end loop;
  end loop;

  -- 3-2. 정책 2개 — 존재·속성·정책식 원본·참조 함수 OID 재확인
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
      v_bad := v_bad || format('policy %s: 기대=존재 · 실제=없음; ', r.pname);
      continue;
    end if;
    if p.polpermissive is distinct from false then
      v_bad := v_bad || format('policy %s: polpermissive(기대=false · 실제=%s); ', r.pname, coalesce(p.polpermissive::text, 'NULL'));
    end if;
    if p.polcmd::text is distinct from r.pcmd then
      v_bad := v_bad || format('policy %s: polcmd(기대=%s · 실제=%s); ', r.pname, r.pcmd, coalesce(p.polcmd::text, 'NULL'));
    end if;
    if p.polroles is distinct from array[v_auth]::oid[] then
      v_bad := v_bad || format('policy %s: polroles(기대={authenticated oid %s} · 실제=%s); ', r.pname, v_auth, coalesce(p.polroles::text, 'NULL'));
    end if;
    if r.needs_qual then
      if p.polqual is null then
        v_bad := v_bad || format('policy %s: polqual(기대=정책식 · 실제=NULL); ', r.pname);
      else
        v_expr := pg_catalog.pg_get_expr(p.polqual, p.polrelid);
        if v_expr is distinct from v_expected_q and v_expr is distinct from v_expected_u then
          v_bad := v_bad || format('policy %s: polqual pg_get_expr(기대=%s 또는 %s · 실제=%s); ', r.pname, v_expected_q, v_expected_u, v_expr);
        end if;
      end if;
    elsif p.polqual is not null then
      v_bad := v_bad || format('policy %s: polqual(기대=NULL · 실제=%s); ', r.pname, pg_catalog.pg_get_expr(p.polqual, p.polrelid));
    end if;
    if p.polwithcheck is null then
      v_bad := v_bad || format('policy %s: polwithcheck(기대=정책식 · 실제=NULL); ', r.pname);
    else
      v_expr := pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid);
      if v_expr is distinct from v_expected_q and v_expr is distinct from v_expected_u then
        v_bad := v_bad || format('policy %s: polwithcheck pg_get_expr(기대=%s 또는 %s · 실제=%s); ', r.pname, v_expected_q, v_expected_u, v_expr);
      end if;
    end if;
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
        v_bad := v_bad || format('policy %s: 참조 함수 OID(pg_depend)(기대={jsa_confirmed_role oid %s, jsa_draft_only_state oid %s} · 실제=%s); ', r.pname, v_role_fn, v_draft_fn, coalesce(v_deps::text, 'NULL'));
      end if;
    end if;
  end loop;

  if v_bad <> '' then
    raise exception 'JSA role-boundary 사후 검증 중단 [DDL 이후 ACL·효과적 권한 불일치] 불일치 항목: % / 기대: 후보 함수 2개·정책 2개 생성, 직접 ACL 은 소유자+authenticated(+service_role) EXECUTE 만, authenticated 유효 EXECUTE=true, anon 과 그 밖의 역할 유효 EXECUTE=false, 정책식 원본 일치 / 실제: 위 항목 불일치 / 다음 조치: 같은 트랜잭션 전체가 롤백되어 후보 객체 0개로 남습니다. anon→authenticated 상속 멤버십이나 ALTER DEFAULT PRIVILEGES 로 EXECUTE 를 주는 역할을 정리한 뒤 다시 실행하세요. 이번 실행은 변경 0건(트랜잭션 롤백).', v_bad;
  end if;
end
$$;

commit;

-- 확인(읽기 전용, 적용 뒤):
--   select policyname, permissive, cmd, roles from pg_policies
--    where schemaname = 'public' and tablename = 'jsa_documents' order by policyname;
--    → 기존 4정책(select/insert/update/delete_own, permissive=t) +
--      jsa_documents_role_boundary_insert/update (permissive=f) = 6행.
--   select proname, prosecdef, proisstrict, proretset, prokind, proparallel, proleakproof,
--          pronargdefaults, proargmodes, proconfig
--    from pg_proc
--    where proname in ('jsa_confirmed_role', 'jsa_draft_only_state');
--    → 2행, prosecdef=f(SECURITY INVOKER), proisstrict=f, proretset=f, prokind=f, proparallel=u,
--      proleakproof=f, pronargdefaults=0, proargmodes=NULL, proconfig={search_path=public, pg_temp}.
