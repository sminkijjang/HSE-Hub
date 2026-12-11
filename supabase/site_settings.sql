-- =====================================================================
-- HSE-Hub 사이트 설정 (관리자 모드) — site_settings
--  * 읽기: 모든 방문자 (anon SELECT)
--  * 쓰기: 관리자 이메일 로그인 또는 관리자 코드 (SECURITY DEFINER RPC)
--  * 직접 INSERT/UPDATE/DELETE 정책 없음 → anon/authenticated 직접 쓰기 차단
-- =====================================================================

create table if not exists public.site_settings (
  id          smallint primary key default 1,
  settings    jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  updated_by  text,
  constraint site_settings_singleton check (id = 1)
);

alter table public.site_settings enable row level security;

drop policy if exists site_settings_read on public.site_settings;
create policy site_settings_read on public.site_settings
  for select to anon, authenticated using (true);

grant select on public.site_settings to anon, authenticated;
revoke insert, update, delete on public.site_settings from anon, authenticated;

insert into public.site_settings (id, settings)
values (1, '{}'::jsonb)
on conflict (id) do nothing;

-- 관리자 설정 저장 (이메일 관리자 또는 관리자 코드)
create or replace function public.hse_save_site_settings(p_settings jsonb, p_admin_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_ok boolean;
begin
  v_ok := public.hse_is_admin();
  if not v_ok and p_admin_code is not null and length(trim(p_admin_code)) > 0 then
    v_ok := public.hse_admin_code_ok(p_admin_code);
  end if;
  if not v_ok then
    raise exception '관리자 권한이 필요합니다.' using errcode = '42501';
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

-- 관리자 모드 잠금 해제 확인 (관리자 코드 또는 관리자 이메일 로그인)
create or replace function public.hse_admin_mode_check(p_code text default null)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select public.hse_is_admin()
      or coalesce(public.hse_admin_code_ok(p_code), false);
$$;

grant execute on function public.hse_admin_mode_check(text) to anon, authenticated;

-- 확인
select id, settings, updated_at, updated_by from public.site_settings;
