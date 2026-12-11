-- =====================================================================
-- HSE-Hub 회원제 · 관리자 등급 (v1)   2026-12-10
--   등급  : super_admin(👑) / admin(🛡️) / member(⭐) / pending(⏳) / suspended(🚫)
--   가입  : site_settings.member_approval_mode = 'auto'(가입 시 자동 정회원) | 'manual'(관리자 승인)
--   원칙  : public.site_settings.settings(JSON)은 절대 건드리지 않는다. (레이아웃·탭 설정 보존)
-- =====================================================================

-- ---------------------------------------------------------------- 1. 가입 승인 방식 컬럼
alter table public.site_settings add column if not exists member_approval_mode text;
update public.site_settings
   set member_approval_mode = 'auto'
 where member_approval_mode is null or member_approval_mode not in ('auto', 'manual');
alter table public.site_settings alter column member_approval_mode set default 'auto';
alter table public.site_settings alter column member_approval_mode set not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'site_settings_approval_chk') then
    alter table public.site_settings
      add constraint site_settings_approval_chk check (member_approval_mode in ('auto', 'manual'));
  end if;
end $$;

-- ---------------------------------------------------------------- 2. 회원 프로필 테이블
create table if not exists public.member_profiles (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  email        text,
  provider     text,                      -- 'kakao' | 'email' | 기타
  role         text not null default 'member',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint member_profiles_role_chk
    check (role in ('super_admin', 'admin', 'member', 'pending', 'suspended'))
);
create index if not exists member_profiles_role_idx on public.member_profiles (role);
create index if not exists member_profiles_created_idx on public.member_profiles (created_at desc);

alter table public.member_profiles enable row level security;

drop policy if exists member_profiles_self_read on public.member_profiles;
create policy member_profiles_self_read on public.member_profiles
  for select to authenticated using (user_id = auth.uid());

revoke all on public.member_profiles from anon, authenticated;
grant select on public.member_profiles to authenticated;

-- ---------------------------------------------------------------- 3. 등급 판별 함수
-- 사이트 소유자(고정 최고 관리자)인가?  → 관리자 이메일 목록, 카카오 소유자 UID, 또는 DB에서 super_admin으로 지정된 계정
create or replace function public.hse_is_owner(p_uid uuid, p_email text)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select coalesce(
    (p_uid is not null and p_uid = '00000000-0000-0000-0000-000000000000'::uuid)
    or (
      coalesce(p_email, '') <> ''
      and exists (
        select 1
          from public.hse_config c, unnest(c.admin_emails) e
         where c.id = 1 and lower(btrim(e)) = lower(btrim(p_email))
      )
    )
    or (p_uid is not null and exists (
          select 1 from public.member_profiles mp
           where mp.user_id = p_uid and mp.role = 'super_admin'
        )),
    false
  );
$$;
grant execute on function public.hse_is_owner(uuid, text) to anon, authenticated;

-- 현재 로그인 사용자의 등급 (비로그인 null)
create or replace function public.hse_my_role()
returns text
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_uid   uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_role  text;
begin
  if v_uid is null then
    return null;
  end if;
  if public.hse_is_owner(v_uid, v_email) then
    return 'super_admin';
  end if;
  select mp.role into v_role from public.member_profiles mp where mp.user_id = v_uid;
  return coalesce(v_role, 'member');
end;
$$;
grant execute on function public.hse_my_role() to anon, authenticated;

-- 최고 관리자(소유자) 또는 유효한 관리자 코드인가?
create or replace function public.hse_is_super(p_admin_code text default null)
returns boolean
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if public.hse_is_owner(auth.uid(), lower(coalesce(auth.jwt() ->> 'email', ''))) then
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
grant execute on function public.hse_is_super(text) to anon, authenticated;

-- 운영 관리자 이상(🛡️ admin, 👑 super_admin)인가? — 공지 작성·게시글/댓글 관리
create or replace function public.hse_is_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_role text;
begin
  if auth.uid() is null then
    return false;
  end if;
  v_role := public.hse_my_role();
  return v_role in ('admin', 'super_admin');
end;
$$;
grant execute on function public.hse_is_admin() to anon, authenticated;

-- 글·댓글을 쓸 수 있는 등급인가? (⏳ 승인대기·🚫 정지 제외)
create or replace function public.hse_can_post()
returns boolean
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  return public.hse_my_role() in ('member', 'admin', 'super_admin');
end;
$$;
grant execute on function public.hse_can_post() to anon, authenticated;

-- ---------------------------------------------------------------- 4. 로그인/가입 시 프로필 동기화
create or replace function public.sync_my_member_profile(p_display_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid      uuid := auth.uid();
  v_meta     jsonb := coalesce(auth.jwt() -> 'user_metadata', '{}'::jsonb);
  v_provider text := coalesce(auth.jwt() -> 'app_metadata' ->> 'provider', '');
  v_email    text;
  v_name     text;
  v_role     text;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '42501';
  end if;

  v_email := lower(coalesce(nullif(auth.jwt() ->> 'email', ''), (select u.email from auth.users u where u.id = v_uid), ''));
  -- 표시명에는 이메일 주소를 쓰지 않는다 (member_profiles 는 관리자 화면·회원 목록에 노출됨).
  -- 이름이 없으면 null 로 두고, 저장할 때만 '회원'으로 채우며 기존 표시명은 덮어쓰지 않는다.
  v_name  := coalesce(
               nullif(btrim(coalesce(p_display_name, '')), ''),
               nullif(v_meta ->> 'name', ''),
               nullif(v_meta ->> 'nickname', ''),
               nullif(v_meta ->> 'preferred_username', ''),
               nullif(v_meta ->> 'full_name', ''));
  if v_name is not null and position('@' in v_name) > 0 then
    v_name := null;
  end if;
  v_name := left(v_name, 60);
  v_provider := case
                  when v_provider ilike '%kakao%' then 'kakao'
                  when v_provider = '' then 'email'
                  else v_provider
                end;

  insert into public.member_profiles (user_id, display_name, email, provider, role)
  values (
    v_uid,
    coalesce(v_name, '회원'),
    nullif(v_email, ''),
    v_provider,
    case when (select member_approval_mode from public.site_settings where id = 1) = 'manual'
         then 'pending' else 'member' end
  )
  on conflict (user_id) do update
    set display_name = coalesce(v_name, public.member_profiles.display_name),
        email        = coalesce(excluded.email, public.member_profiles.email),
        provider     = coalesce(nullif(excluded.provider, ''), public.member_profiles.provider),
        updated_at   = now();

  -- 소유자 계정은 항상 최고 관리자로 고정
  if public.hse_is_owner(v_uid, v_email) then
    update public.member_profiles set role = 'super_admin', updated_at = now()
     where user_id = v_uid and role <> 'super_admin';
  end if;

  select role into v_role from public.member_profiles where user_id = v_uid;

  return jsonb_build_object(
    'user_id', v_uid,
    'display_name', v_name,
    'email', v_email,
    'provider', v_provider,
    'role', v_role,
    'approval_mode', (select member_approval_mode from public.site_settings where id = 1)
  );
end;
$$;
grant execute on function public.sync_my_member_profile(text) to authenticated;

-- 새 가입자 자동 프로필 생성 (Supabase Auth 트리거)
create or replace function public.hse_seed_member_profile()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_mode   text := coalesce((select member_approval_mode from public.site_settings where id = 1), 'auto');
  v_role   text;
  v_prov   text := coalesce(new.raw_app_meta_data ->> 'provider', '');
  v_name   text;
begin
  -- 표시명에 이메일 주소를 넣지 않는다 (신규 가입자 포함)
  v_name := coalesce(
              nullif(btrim(coalesce(new.raw_user_meta_data ->> 'name', '')), ''),
              nullif(btrim(coalesce(new.raw_user_meta_data ->> 'nickname', '')), ''),
              nullif(btrim(coalesce(new.raw_user_meta_data ->> 'preferred_username', '')), ''));
  if v_name is not null and position('@' in v_name) > 0 then
    v_name := null;
  end if;
  v_name := left(v_name, 60);

  v_role := case when v_mode = 'manual' then 'pending' else 'member' end;

  if new.id = '00000000-0000-0000-0000-000000000000'::uuid
     or (coalesce(new.email, '') <> '' and exists (
           select 1 from public.hse_config c, unnest(c.admin_emails) e
            where c.id = 1 and lower(btrim(e)) = lower(new.email)
         ))
  then
    v_role := 'super_admin';
  end if;

  insert into public.member_profiles (user_id, display_name, email, provider, role)
  values (
    new.id,
    coalesce(v_name, '회원'),
    lower(new.email),
    case when v_prov ilike '%kakao%' then 'kakao' when v_prov = '' then 'email' else v_prov end,
    v_role
  )
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_member_profile on auth.users;
create trigger on_auth_user_created_member_profile
  after insert on auth.users
  for each row execute function public.hse_seed_member_profile();

-- ---------------------------------------------------------------- 5. 관리자 모드 접근 수준
create or replace function public.hse_admin_access(p_code text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_role  text := public.hse_my_role();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if public.hse_is_super(p_code) then
    return jsonb_build_object(
      'level', 'super',
      'role', 'super_admin',
      'email', v_email,
      'approval_mode', (select member_approval_mode from public.site_settings where id = 1)
    );
  end if;
  if v_role = 'admin' then
    return jsonb_build_object('level', 'admin', 'role', 'admin', 'email', v_email);
  end if;
  return jsonb_build_object('level', 'none', 'role', v_role, 'email', v_email);
end;
$$;
grant execute on function public.hse_admin_access(text) to anon, authenticated;

-- 기존 호환: 관리자 모드 잠금 해제 확인 (운영 관리자도 통과)
create or replace function public.hse_admin_mode_check(p_code text default null)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select public.hse_is_super(p_code) or public.hse_is_admin();
$$;
grant execute on function public.hse_admin_mode_check(text) to anon, authenticated;

-- ---------------------------------------------------------------- 6. 회원 목록 · 등급 변경 · 가입 승인 방식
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
  if not public.hse_is_super(p_admin_code) then
    raise exception '최고 관리자만 회원 목록을 볼 수 있습니다.' using errcode = '42501';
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
         case when u.id = '00000000-0000-0000-0000-000000000000'::uuid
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
            mp.created_at asc;
end;
$$;
grant execute on function public.hse_list_members(text) to anon, authenticated;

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
  if not public.hse_is_super(p_admin_code) then
    raise exception '최고 관리자만 회원 등급을 바꿀 수 있습니다.' using errcode = '42501';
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
  if p_user_id = '00000000-0000-0000-0000-000000000000'::uuid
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
grant execute on function public.hse_update_member_role(uuid, text, text) to anon, authenticated;

create or replace function public.hse_set_member_approval_mode(p_mode text, p_admin_code text default null)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_mode text := nullif(btrim(coalesce(p_mode, '')), '');
begin
  if not public.hse_is_super(p_admin_code) then
    raise exception '최고 관리자만 가입 승인 방식을 바꿀 수 있습니다.' using errcode = '42501';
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
grant execute on function public.hse_set_member_approval_mode(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- 7. 게시판 RLS — 등급 반영
drop policy if exists hse_posts_insert on public.hse_posts;
create policy hse_posts_insert on public.hse_posts
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and views = 0
    and password_hash is null
    and is_notice = (category = 'notice')
    and (category <> 'notice' or public.hse_is_admin())
    and public.hse_can_post()
  );

drop policy if exists hse_comments_insert on public.hse_comments;
create policy hse_comments_insert on public.hse_comments
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and password_hash is null
    and (is_admin = false or public.hse_is_admin())
    and public.hse_can_post()
  );

-- ---------------------------------------------------------------- 8. 사이트 설정 저장은 최고 관리자 전용
create or replace function public.hse_save_site_settings(p_settings jsonb, p_admin_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public.hse_is_super(p_admin_code) then
    raise exception '레이아웃·테마·메뉴 설정은 최고 관리자만 저장할 수 있습니다.' using errcode = '42501';
  end if;
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then
    raise exception '설정 형식이 올바르지 않습니다.';
  end if;

  -- updated_by 는 누구나 조회 가능한 공개 테이블이므로 개인 이메일을 남기지 않는다.
  insert into public.site_settings (id, settings, updated_at, updated_by)
  values (1, p_settings, now(), 'admin')
  on conflict (id) do update
    set settings   = excluded.settings,
        updated_at = now(),
        updated_by = 'admin';

  return p_settings;
end;
$$;
grant execute on function public.hse_save_site_settings(jsonb, text) to anon, authenticated;

-- ---------------------------------------------------------------- 9. 기존 가입자 시드
insert into public.member_profiles (user_id, display_name, email, provider, role)
select u.id,
       left(coalesce(nullif(u.raw_user_meta_data ->> 'name', ''),
                     nullif(u.raw_user_meta_data ->> 'nickname', ''),
                     nullif(u.email, ''), '회원'), 60),
       lower(u.email),
       case when coalesce(u.raw_app_meta_data ->> 'provider', '') ilike '%kakao%' then 'kakao'
            else coalesce(u.raw_app_meta_data ->> 'provider', 'email') end,
       case when u.id = '00000000-0000-0000-0000-000000000000'::uuid
              or (coalesce(u.email, '') <> '' and exists (
                    select 1 from public.hse_config c, unnest(c.admin_emails) e
                     where c.id = 1 and lower(btrim(e)) = lower(u.email)))
            then 'super_admin'
            when (select member_approval_mode from public.site_settings where id = 1) = 'manual' then 'pending'
            else 'member' end
  from auth.users u
on conflict (user_id) do nothing;

-- 소유자 이메일 목록은 DB(public.hse_config.admin_emails)에만 두고, 이 스크립트에는 남기지 않는다.
update public.member_profiles set role = 'super_admin', updated_at = now()
 where role <> 'super_admin'
   and (user_id = '00000000-0000-0000-0000-000000000000'::uuid
        or lower(coalesce(email, '')) in (
             select lower(btrim(e)) from public.hse_config c, unnest(c.admin_emails) e where c.id = 1));

-- ---------------------------------------------------------------- 10. 확인
select (select member_approval_mode from public.site_settings where id = 1) as approval_mode,
       (select count(*) from public.member_profiles) as members,
       (select count(*) from public.member_profiles where role = 'super_admin') as super_admins,
       (select settings from public.site_settings where id = 1) as settings_untouched;
