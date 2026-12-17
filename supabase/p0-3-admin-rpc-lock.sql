-- =====================================================================
-- P0-3 · 관리자 RPC 권한 잠금 (회원 조회·등급 변경·관리자 코드 경로)
--   작성 2026-12-17 · HSE-Hub (Supabase 프로젝트 brvimcswnwizbmipukpe)
--   근거: 2차 보안 컴플라이언스 감사 P0-3 (hse_list_members anon 실행 가능)
--   실행 위치: Supabase 대시보드 → SQL Editor (한 번에 붙여 실행)
--
--   ※ 이 파일은 데이터를 바꾸지 않는다.
--      회원 등급·가입 승인 방식·레이아웃 설정 값은 그대로 두고,
--      "누가 관리자 함수를 실행할 수 있는가"만 바꾼다.
--
--   무엇이 바뀌나
--     1) hse_list_members / hse_update_member_role / hse_set_member_approval_mode
--        → 로그인 세션(auth.uid())의 등급이 member_profiles.role = 'super_admin' 일 때만 통과.
--          공유 관리자 코드(p_admin_code)만으로는 통과하지 못한다(인자는 호환용으로 남기고 판정에 쓰지 않음).
--     2) hse_is_super() → 비로그인(auth.uid() is null)은 항상 false. 코드 경로도 로그인 세션에서만 인정.
--     3) hse_admin_mode_check / hse_admin_access → 로그인 세션 기준으로만 판정하고,
--        코드를 넣어 틀린 횟수가 10분에 10회를 넘으면 429(PT429)로 잠근다.
--     4) PUBLIC·anon 의 EXECUTE 회수 (아래 §9)
--        · 관리자 함수: hse_list_members, hse_update_member_role, hse_set_member_approval_mode,
--          hse_save_site_settings, hse_admin_access, hse_admin_mode_check, hse_is_super
--        · 정보 노출 차단: hse_is_owner(이메일 허용목록 탐색 방지), hse_admin_code_ok(내부 전용)
--        · 로그인 전용 유지: sync_my_member_profile
--        → authenticated 에게만 EXECUTE 를 다시 준다.
--     5) hse_admin_attempts 테이블(코드 시도 기록) — RLS 켜고 anon/authenticated 직접 접근 차단.
--
--   바뀌지 않는 것
--     · 게시판: create_hse_notice(관리자 코드로 공지 작성)·무료 글/댓글 RPC·뷰 권한 그대로.
--     · hse_my_role()·hse_is_admin()·hse_can_post() — 비로그인도 호출 가능(공개 판정, null/false 반환).
--     · 사이트 설정 읽기(site_settings SELECT to anon) 그대로. 쓰기만 로그인 필요.
--     · 테이블 데이터·설정 값·회원 등급 변경 없음.
--
--   실행 뒤 반드시 바뀌는 사용 흐름 (프론트엔드 동반 수정: admin.js)
--     · 관리자 모드는 "최고 관리자 계정 로그인"이 먼저다. 비로그인 상태에서 관리자 코드만으로는
--       회원 목록·등급 변경·설정 저장이 되지 않는다(그래서 admin.js 가 로그인을 먼저 안내한다).
--     · 회원·등급 관리는 최고 관리자(super_admin) 로그인에서만 동작한다. 운영 관리자(admin)는 지금처럼 제한 화면.
-- =====================================================================


-- ---------------------------------------------------------------- §0. 실행 전 확인 (읽기 전용)
--   지금 ACL 을 먼저 본다. anon=X 가 보이면 이 파일로 회수된다.
--   (실행 전에 한 번 돌려 결과를 남겨 두면 조치 전/후 비교가 된다)
select p.proname                                        as function_name,
       pg_get_function_identity_arguments(p.oid)        as args,
       p.prosecdef                                      as security_definer,
       coalesce(array_to_string(p.proacl, ' | '), '(default: PUBLIC EXECUTE)') as acl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in (
         'hse_list_members', 'hse_update_member_role', 'hse_set_member_approval_mode',
         'hse_save_site_settings', 'hse_admin_access', 'hse_admin_mode_check',
         'hse_is_super', 'hse_is_owner', 'hse_admin_code_ok', 'sync_my_member_profile')
 order by 1;


-- ---------------------------------------------------------------- §1. 코드 시도 기록 테이블
create table if not exists public.hse_admin_attempts (
  id         bigserial primary key,
  actor      uuid,                                  -- auth.uid() (로그인 계정)
  action     text not null,                         -- 'admin_code'
  ok         boolean not null,                      -- 코드/권한 확인이 통과했는가
  created_at timestamptz not null default now()
);
create index if not exists hse_admin_attempts_actor_idx
  on public.hse_admin_attempts (actor, action, created_at desc);

alter table public.hse_admin_attempts enable row level security;
-- 정책을 만들지 않는다 → RLS 로 모든 직접 접근 차단. 권한도 명시적으로 회수한다.
revoke all on public.hse_admin_attempts from public;
revoke all on public.hse_admin_attempts from anon, authenticated;


-- ---------------------------------------------------------------- §2. 내부 헬퍼 (시도 제한)
--   security definer 함수 안에서만 호출한다. 클라이언트 EXECUTE 는 주지 않는다(§9).
create or replace function public.hse_admin_attempt_guard(p_action text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid  uuid := auth.uid();
  v_fail integer;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '42501';
  end if;

  -- 기록은 하루만 남긴다(테이블이 계속 커지지 않게)
  delete from public.hse_admin_attempts where created_at < now() - interval '1 day';

  select count(*) into v_fail
    from public.hse_admin_attempts
   where actor = v_uid
     and action = coalesce(p_action, 'admin_code')
     and ok = false
     and created_at > now() - interval '10 minutes';

  if v_fail >= 10 then
    raise exception '관리자 코드 입력이 너무 많습니다. 10분 뒤에 다시 시도해 주세요.'
      using errcode = 'PT429';
  end if;
end;
$$;

create or replace function public.hse_admin_attempt_log(p_action text, p_ok boolean)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if auth.uid() is null then
    return;
  end if;
  insert into public.hse_admin_attempts (actor, action, ok)
  values (auth.uid(), coalesce(p_action, 'admin_code'), coalesce(p_ok, false));
end;
$$;


-- ---------------------------------------------------------------- §3. hse_is_super — 비로그인은 항상 false
--   기존: 소유자/최고관리자 이거나, 관리자 코드가 맞으면 true (비로그인 포함).
--   변경: 로그인 세션이 없으면 코드가 맞아도 false. 코드는 로그인한 사람의 두 번째 확인 수단으로만 쓴다.
create or replace function public.hse_is_super(p_admin_code text default null)
returns boolean
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return false;
  end if;
  if public.hse_is_owner(v_uid, lower(coalesce(auth.jwt() ->> 'email', ''))) then
    return true;
  end if;
  if public.hse_my_role() = 'super_admin' then
    return true;
  end if;
  if p_admin_code is not null and length(btrim(p_admin_code)) > 0 then
    return public.hse_admin_code_ok(p_admin_code);
  end if;
  return false;
end;
$$;


-- ---------------------------------------------------------------- §4. hse_admin_mode_check — 로그인 + 시도 제한
--   기존: stable sql, hse_is_super(p_code) or hse_is_admin() — 비로그인도 코드로 true.
--   변경: 비로그인은 false 고정. 코드를 넣었을 때만 시도 기록(틀린 횟수 10회/10분 → 429).
--   (게시판 공지 작성은 create_hse_notice 가 hse_admin_code_ok 를 직접 쓰므로 영향 없음)
create or replace function public.hse_admin_mode_check(p_code text default null)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_ok         boolean := false;
  v_code_given boolean := (p_code is not null and length(btrim(p_code)) > 0);
begin
  if auth.uid() is null then
    return false;
  end if;

  if v_code_given then
    perform public.hse_admin_attempt_guard('admin_code');
  end if;

  begin
    v_ok := public.hse_is_super(p_code) or public.hse_is_admin();
  exception when others then
    v_ok := false;
  end;

  if v_code_given then
    perform public.hse_admin_attempt_log('admin_code', v_ok);
  end if;
  return v_ok;
end;
$$;


-- ---------------------------------------------------------------- §5. hse_admin_access — 로그인 + 시도 제한
--   관리자 모달이 잠금 해제 직전에 부르는 함수. 비로그인은 level='none' 이다.
create or replace function public.hse_admin_access(p_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_role       text;
  v_email      text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_code_given boolean := (p_code is not null and length(btrim(p_code)) > 0);
begin
  if auth.uid() is null then
    return jsonb_build_object('level', 'none', 'role', null, 'email', '');
  end if;

  if v_code_given then
    perform public.hse_admin_attempt_guard('admin_code');
  end if;

  v_role := public.hse_my_role();

  if public.hse_is_super(p_code) then
    if v_code_given then perform public.hse_admin_attempt_log('admin_code', true); end if;
    return jsonb_build_object(
      'level', 'super',
      'role', 'super_admin',
      'email', v_email,
      'approval_mode', (select member_approval_mode from public.site_settings where id = 1)
    );
  end if;
  if v_role = 'admin' then
    if v_code_given then perform public.hse_admin_attempt_log('admin_code', true); end if;
    return jsonb_build_object('level', 'admin', 'role', 'admin', 'email', v_email);
  end if;

  -- 코드가 틀렸는지 여부는 알려 주지 않는다(코드 탐색 방지) — 시도만 기록한다.
  if v_code_given then perform public.hse_admin_attempt_log('admin_code', false); end if;
  return jsonb_build_object('level', 'none', 'role', v_role, 'email', v_email);
end;
$$;


-- ---------------------------------------------------------------- §6. hse_list_members — 최고 관리자 세션만
--   기존: hse_is_super(p_admin_code) → 비로그인도 유효한 코드만 있으면 회원 전체 이메일 조회 가능.
--   변경: auth.uid() 필수 + role = 'super_admin' 필수. p_admin_code 는 호환용(판정에 쓰지 않음).
--   본문의 나머지(프로필 누락 보충·정렬)는 2026-12-17 실DB의 현재 정의와 같다
--   (실DB는 정렬이 u.created_at asc — 저장소 member_roles.sql 의 mp.created_at asc 와 다르므로 실DB 기준으로 맞춤).
create or replace function public.hse_list_members(p_admin_code text default null)
returns table (
  user_id        uuid,
  display_name   text,
  email          text,
  provider       text,
  role           text,
  created_at     timestamptz,
  updated_at     timestamptz,
  last_sign_in_at timestamptz
)
language plpgsql
security definer
set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  v_mode text := coalesce((select member_approval_mode from public.site_settings where id = 1), 'auto');
begin
  -- p_admin_code 는 예전 프론트 호환용. 권한 판정에는 쓰지 않는다(P0-3).
  if auth.uid() is null then
    raise exception '로그인이 필요합니다. 최고 관리자 계정으로 로그인해 주세요.' using errcode = '42501';
  end if;
  if coalesce(public.hse_my_role(), '') <> 'super_admin' then
    raise exception '최고 관리자(super_admin) 계정으로 로그인해야 회원 목록을 볼 수 있습니다.' using errcode = '42501';
  end if;

  -- 프로필이 없는 기존 가입자를 현재 승인 방식에 맞춰 채운다 (기존 등급은 건드리지 않음)
  insert into public.member_profiles (user_id, display_name, email, provider, role)
  select u.id,
         left(coalesce(nullif(u.raw_user_meta_data ->> 'name', ''),
                       nullif(u.raw_user_meta_data ->> 'nickname', ''),
                       nullif(u.raw_user_meta_data ->> 'preferred_username', ''),
                       nullif(u.email, ''), '회원'), 60),
         lower(u.email),
         case when coalesce(u.raw_app_meta_data ->> 'provider', '') ilike '%kakao%' then 'kakao'
              when coalesce(u.raw_app_meta_data ->> 'provider', '') = '' then 'email'
              else u.raw_app_meta_data ->> 'provider' end,
         case when u.id = '2d9b763d-cb1e-4fff-b6c6-da1b9e7bb20a'::uuid
                or (coalesce(u.email, '') <> '' and exists (
                      select 1 from public.hse_config c, unnest(c.admin_emails) e
                       where c.id = 1 and lower(btrim(e)) = lower(u.email)))
              then 'super_admin'
              when v_mode = 'manual' then 'pending'
              else 'member' end
    from auth.users u
   where not exists (select 1 from public.member_profiles mp where mp.user_id = u.id)
  on conflict (user_id) do nothing;

  return query
  select mp.user_id, mp.display_name, mp.email, mp.provider, mp.role,
         u.created_at,             -- 가입일은 Auth 계정 생성일
         mp.updated_at, u.last_sign_in_at
    from public.member_profiles mp
    join auth.users u on u.id = mp.user_id
   order by case mp.role
              when 'super_admin' then 0
              when 'admin' then 1
              when 'pending' then 2
              when 'member' then 3
              else 4
            end,
            u.created_at asc;
end;
$$;


-- ---------------------------------------------------------------- §7. hse_update_member_role — 최고 관리자 세션만
--   기존: hse_is_super(p_admin_code) → 비로그인도 코드만 있으면 정회원을 최고관리자로 승격 가능.
--   변경: 로그인 최고 관리자만. 소유자 계정 보호·자기 강등 금지 규칙은 그대로.
create or replace function public.hse_update_member_role(p_user_id uuid, p_role text, p_admin_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid   uuid := auth.uid();
  v_role  text := nullif(btrim(coalesce(p_role, '')), '');
  v_cur   text;
  v_email text;
begin
  -- p_admin_code 는 예전 프론트 호환용. 권한 판정에는 쓰지 않는다(P0-3).
  if v_uid is null then
    raise exception '로그인이 필요합니다. 최고 관리자 계정으로 로그인해 주세요.' using errcode = '42501';
  end if;
  if coalesce(public.hse_my_role(), '') <> 'super_admin' then
    raise exception '최고 관리자(super_admin)만 회원 등급을 바꿀 수 있습니다.' using errcode = '42501';
  end if;
  if v_role is null or v_role not in ('super_admin', 'admin', 'member', 'pending', 'suspended') then
    raise exception '알 수 없는 등급입니다: %', coalesce(p_role, '(빈 값)');
  end if;
  if p_user_id is null then
    raise exception '회원을 지정해 주세요.';
  end if;

  select lower(coalesce(u.email, '')) into v_email from auth.users u where u.id = p_user_id;
  if not found then
    raise exception '회원을 찾을 수 없습니다.';
  end if;

  -- 고정 소유자 계정은 등급 변경 불가
  if p_user_id = '2d9b763d-cb1e-4fff-b6c6-da1b9e7bb20a'::uuid
     or (v_email <> '' and exists (
           select 1 from public.hse_config c, unnest(c.admin_emails) e
            where c.id = 1 and lower(btrim(e)) = v_email))
  then
    raise exception '이 계정은 사이트 소유자(고정 최고 관리자)입니다. 등급을 바꿀 수 없습니다.';
  end if;

  select mp.role into v_cur from public.member_profiles mp where user_id = p_user_id;

  if p_user_id = v_uid and v_cur = 'super_admin' and v_role <> 'super_admin' then
    raise exception '자기 자신의 최고 관리자 등급은 내릴 수 없습니다.' using errcode = '42501';
  end if;

  update public.member_profiles
     set role = v_role, updated_at = now()
   where user_id = p_user_id;

  return jsonb_build_object('user_id', p_user_id, 'role', v_role, 'previous_role', v_cur);
end;
$$;


-- ---------------------------------------------------------------- §8. hse_set_member_approval_mode — 최고 관리자 세션만
create or replace function public.hse_set_member_approval_mode(p_mode text, p_admin_code text default null)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_mode text := nullif(btrim(coalesce(p_mode, '')), '');
begin
  -- p_admin_code 는 예전 프론트 호환용. 권한 판정에는 쓰지 않는다(P0-3).
  if auth.uid() is null then
    raise exception '로그인이 필요합니다. 최고 관리자 계정으로 로그인해 주세요.' using errcode = '42501';
  end if;
  if coalesce(public.hse_my_role(), '') <> 'super_admin' then
    raise exception '최고 관리자(super_admin)만 가입 승인 방식을 바꿀 수 있습니다.' using errcode = '42501';
  end if;
  if v_mode is null or v_mode not in ('auto', 'manual') then
    raise exception '가입 승인 방식은 auto(가입 시 자동 정회원) 또는 manual(관리자 승인)만 가능합니다.';
  end if;

  -- updated_by 는 누구나 조회 가능한 공개 테이블이므로 개인 이메일을 남기지 않는다.
  update public.site_settings
     set member_approval_mode = v_mode,
         updated_at = now(),
         updated_by = 'admin'
   where id = 1;

  return v_mode;
end;
$$;


-- ---------------------------------------------------------------- §9. 권한 회수·부여 (핵심)
--   함수는 만들 때 기본으로 PUBLIC EXECUTE 가 붙는다. PUBLIC 만 회수해도 anon 은 막히지만,
--   anon 역할에 직접 준 권한이 남아 있을 수 있어 둘 다 회수하고 authenticated 에게만 다시 준다.

-- 관리자 전용 — 로그인(authenticated)만
revoke all on function public.hse_list_members(text)                        from public, anon;
revoke all on function public.hse_update_member_role(uuid, text, text)      from public, anon;
revoke all on function public.hse_set_member_approval_mode(text, text)      from public, anon;
revoke all on function public.hse_save_site_settings(jsonb, text)           from public, anon;
revoke all on function public.hse_admin_access(text)                        from public, anon;
revoke all on function public.hse_admin_mode_check(text)                    from public, anon;
revoke all on function public.hse_is_super(text)                            from public, anon;

grant execute on function public.hse_list_members(text)                     to authenticated;
grant execute on function public.hse_update_member_role(uuid, text, text)   to authenticated;
grant execute on function public.hse_set_member_approval_mode(text, text)   to authenticated;
grant execute on function public.hse_save_site_settings(jsonb, text)        to authenticated;
grant execute on function public.hse_admin_access(text)                     to authenticated;
grant execute on function public.hse_admin_mode_check(text)                 to authenticated;
grant execute on function public.hse_is_super(text)                         to authenticated;

-- 소유자 판별(이메일 허용목록) — 함수 내부에서만 쓴다. 비로그인 이메일 탐색 차단.
revoke all on function public.hse_is_owner(uuid, text)                      from public, anon, authenticated;

-- 관리자 코드 검증 — 내부 전용(create_hse_notice·hse_is_super 등 definer 함수가 부른다)
revoke all on function public.hse_admin_code_ok(text)                       from public, anon, authenticated;

-- 내부 헬퍼 — 클라이언트 실행 금지
revoke all on function public.hse_admin_attempt_guard(text)                 from public, anon, authenticated;
revoke all on function public.hse_admin_attempt_log(text, boolean)          from public, anon, authenticated;

-- 회원 프로필 동기화 — 로그인 사용자만(이미 authenticated 만 있었지만 PUBLIC 기본 권한을 확실히 회수)
revoke all on function public.sync_my_member_profile(text)                  from public, anon;
grant execute on function public.sync_my_member_profile(text)               to authenticated;

-- 공개 판정 함수는 그대로 둔다(비로그인 호출 가능, 개인정보 없음)
--   hse_my_role()  : 비로그인 → null
--   hse_is_admin() : 비로그인 → false
--   hse_can_post() : 비로그인 → false
grant execute on function public.hse_my_role()                              to anon, authenticated;
grant execute on function public.hse_is_admin()                             to anon, authenticated;
grant execute on function public.hse_can_post()                             to anon, authenticated;


-- ---------------------------------------------------------------- §10. 실행 후 확인 (읽기 전용)
--   ① ACL — anon 이 하나도 없어야 한다(authenticated=X 만).
select p.proname                                        as function_name,
       pg_get_function_identity_arguments(p.oid)        as args,
       coalesce(array_to_string(p.proacl, ' | '), '(default: PUBLIC EXECUTE)') as acl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in (
         'hse_list_members', 'hse_update_member_role', 'hse_set_member_approval_mode',
         'hse_save_site_settings', 'hse_admin_access', 'hse_admin_mode_check',
         'hse_is_super', 'hse_is_owner', 'hse_admin_code_ok', 'sync_my_member_profile')
 order by 1;

--   ② 데이터는 그대로인지 — 실행 전 값과 같아야 한다.
select (select member_approval_mode from public.site_settings where id = 1) as approval_mode,
       (select count(*) from public.member_profiles)                        as members,
       (select count(*) from public.member_profiles where role = 'super_admin') as super_admins;


-- ---------------------------------------------------------------- §11. 실행 후 외부 검증 (터미널)
--   공개 키(anon)로 부르면 이제 함수 실행 자체가 거부되어야 한다.
--     기대: 401/403 + "permission denied for function hse_list_members"
--           (본문 예외 "최고 관리자만 회원 목록을 볼 수 있습니다." 가 나오면 아직 안 잠긴 것)
--
--   curl -s -o /dev/null -w '%{http_code}\n' \
--     -X POST 'https://brvimcswnwizbmipukpe.supabase.co/rest/v1/rpc/hse_list_members' \
--     -H 'apikey: sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe' \
--     -H 'Authorization: Bearer sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe' \
--     -H 'Content-Type: application/json' -d '{}'
--
--   같은 방식으로 확인할 것:
--     · hse_is_owner   → permission denied (지금은 200 false)
--     · hse_admin_access → permission denied (지금은 200 {"level":"none"})
--     · hse_admin_mode_check → permission denied
--     · 로그인한 일반 회원 JWT 로 hse_list_members → 401 + "최고 관리자(super_admin) 계정으로 로그인해야…"
--     · 로그인한 최고 관리자 JWT 로 hse_list_members → 200 + 회원 목록
--     · 로그인한 최고 관리자 세션에서 틀린 코드로 hse_admin_access 10회 → 11번째 429
--     · 게시판 공지 작성(create_hse_notice + 관리자 코드) → 종전과 동작 같아야 함


-- ---------------------------------------------------------------- §12. 되돌리기 (권장하지 않음)
--   함수 본문은 supabase/member_roles.sql 의 §3·§5·§6 정의로 다시 만들고(단, 그 파일에는 P0-3 잠금이 없음),
--   아래를 실행하면 예전 ACL 로 돌아간다. 관리자 코드만으로 회원 목록이 다시 열리므로 비상시에만 쓴다.
--
--   grant execute on function public.hse_list_members(text)                   to anon;
--   grant execute on function public.hse_update_member_role(uuid, text, text) to anon;
--   grant execute on function public.hse_set_member_approval_mode(text, text) to anon;
--   grant execute on function public.hse_save_site_settings(jsonb, text)      to anon;
--   grant execute on function public.hse_admin_access(text)                   to anon;
--   grant execute on function public.hse_admin_mode_check(text)               to anon;
--   grant execute on function public.hse_is_super(text)                       to anon;
--   grant execute on function public.hse_is_owner(uuid, text)                 to anon, authenticated;
--   drop table if exists public.hse_admin_attempts;
