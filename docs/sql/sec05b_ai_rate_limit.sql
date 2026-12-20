-- ============================================================================
-- SEC-05B 초안 — AI 요청 한도 영속 카운터 (Supabase Postgres)
--
-- 상태: 오프라인 초안(SQL 초안만 제출). 운영 DB에 적용하지 않았다.
--       실행은 책임자 승인 후에만 하고, 적용 전 백업·권한 확인이 필요하다.
-- 복구: docs/sql/sec05b_ai_rate_limit_rollback.sql
-- 전제: PostgreSQL 15+ (Supabase), SQL 편집기에서 postgres 역할로 실행.
-- 시간대: 일일 키·리셋은 Asia/Seoul(KST, UTC+9) 자정 기준.
-- 보관(TTL): day 단위 행은 정리 함수로 다음 날 이후 삭제(최대 약 48시간 보관).
-- ============================================================================

begin;

create table if not exists public.hse_ai_rate_limit_user (
  day          date        not null,
  user_hash    text        not null check (user_hash ~ '^[0-9a-f]{64}$'),
  role         text        not null check (role in ('member','admin','super_admin')),
  requests     integer     not null default 0 check (requests >= 0),
  updated_at   timestamptz not null default now(),
  primary key (day, user_hash)
);

comment on table public.hse_ai_rate_limit_user is
  'SEC-05B: 일일 AI 요청 한도 사용자별 카운터 (키는 서버 비밀 HMAC-SHA256 해시)';
comment on column public.hse_ai_rate_limit_user.user_hash is
  'HMAC-SHA256(server secret, "hse-ai-limit:v1:" || auth.users.id) 64 hex — 원문 UUID 저장 금지';

create table if not exists public.hse_ai_rate_limit_global (
  day          date        primary key,
  requests     integer     not null default 0 check (requests >= 0),
  updated_at   timestamptz not null default now()
);

comment on table public.hse_ai_rate_limit_global is
  'SEC-05B: 전역 일일 AI 요청 카운터 (허용된 요청만 증가)';

-- 최소 권한: RLS 켜고 정책 없음 + 테이블 권한 전부 회수.
-- 테이블에는 SECURITY DEFINER 함수(소유자 postgres)만 접근한다.
alter table public.hse_ai_rate_limit_user enable row level security;
alter table public.hse_ai_rate_limit_global enable row level security;
revoke all on table public.hse_ai_rate_limit_user from public, anon, authenticated, service_role;
revoke all on table public.hse_ai_rate_limit_global from public, anon, authenticated, service_role;

-- 원자 판정·예약: 한 번의 호출(=한 트랜잭션) 안에서 전역 행을 먼저 FOR UPDATE 로 잠가
-- 모든 동시 요청을 직렬화한 뒤 전역 한도 → 사용자 한도를 확인하고,
-- 허용될 때만 전역·사용자 카운터를 함께 1씩 증가시킨다. 상한 초과 0.
create or replace function public.hse_ai_limit_claim(
  p_user_hash    text,
  p_role         text,
  p_user_limit   integer,
  p_global_limit integer,
  p_now          timestamptz
) returns table (
  allowed         boolean,
  reason          text,
  user_count      integer,
  user_limit      integer,
  global_count    integer,
  global_limit    integer,
  retry_after_sec integer
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_day    date;
  v_retry  integer;
  v_user   integer;
  v_global integer;
begin
  if p_now is null then
    raise exception 'invalid_now';
  end if;
  if p_user_hash is null or p_user_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_user_hash';
  end if;
  if p_role is null or p_role not in ('member', 'admin', 'super_admin') then
    raise exception 'invalid_role';
  end if;
  if p_user_limit is null or p_user_limit < 1 or p_user_limit > 2000 then
    raise exception 'invalid_user_limit';
  end if;
  if p_global_limit is null or p_global_limit < 1 or p_global_limit > 100000 then
    raise exception 'invalid_global_limit';
  end if;

  v_day := (p_now at time zone 'Asia/Seoul')::date;
  v_retry := greatest(1, ceil(extract(epoch from (
    (((v_day + 1)::timestamp) at time zone 'Asia/Seoul') - p_now
  )))::integer);

  -- 전역 일일 행을 먼저 잠근다(모든 동시 요청이 이 행에서 직렬화 → 초과 0).
  insert into public.hse_ai_rate_limit_global as g (day, requests)
  values (v_day, 0)
  on conflict (day) do nothing;

  select g.requests into v_global
    from public.hse_ai_rate_limit_global g
   where g.day = v_day
   for update;

  if v_global >= p_global_limit then
    return query select false, 'global_daily_cap'::text, null::integer,
      p_user_limit, v_global, p_global_limit, v_retry;
    return;
  end if;

  insert into public.hse_ai_rate_limit_user as u (day, user_hash, role, requests)
  values (v_day, p_user_hash, p_role, 0)
  on conflict (day, user_hash) do nothing;

  select u.requests into v_user
    from public.hse_ai_rate_limit_user u
   where u.day = v_day and u.user_hash = p_user_hash
   for update;

  if v_user >= p_user_limit then
    return query select false, 'user_daily_limit'::text, v_user,
      p_user_limit, v_global, p_global_limit, v_retry;
    return;
  end if;

  update public.hse_ai_rate_limit_user u
     set requests = u.requests + 1, role = p_role, updated_at = now()
   where u.day = v_day and u.user_hash = p_user_hash;

  v_global := v_global + 1;
  update public.hse_ai_rate_limit_global g
     set requests = v_global, updated_at = now()
   where g.day = v_day;

  return query select true, ''::text, v_user + 1,
    p_user_limit, v_global, p_global_limit, 0;
end;
$$;

alter function public.hse_ai_limit_claim(text, text, integer, integer, timestamptz) owner to postgres;
revoke all on function public.hse_ai_limit_claim(text, text, integer, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.hse_ai_limit_claim(text, text, integer, integer, timestamptz) to service_role;

-- TTL 정리 — KST 기준 오늘로부터 p_keep_days(기본 1)일 이전 행 삭제.
-- 예: 2026-12-21(KST) 실행, keep_days=1 → day <= 2026-12-20 삭제, 2026-12-21 행은 유지.
-- 하루 1회(pg_cron 또는 외부 스케줄러) service_role 로 실행 권장. 실행 전까지는
-- 활성 사용자 수 × 경과 일수만큼 행이 쌓인다(작은 테이블).
create or replace function public.hse_ai_limit_cleanup(p_keep_days integer default 1)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cutoff  date;
  v_deleted integer := 0;
begin
  if p_keep_days is null or p_keep_days < 0 or p_keep_days > 30 then
    raise exception 'invalid_keep_days';
  end if;
  v_cutoff := (now() at time zone 'Asia/Seoul')::date - p_keep_days;
  delete from public.hse_ai_rate_limit_user where day <= v_cutoff;
  get diagnostics v_deleted = row_count;
  delete from public.hse_ai_rate_limit_global where day <= v_cutoff;
  return v_deleted;
end;
$$;

alter function public.hse_ai_limit_cleanup(integer) owner to postgres;
revoke all on function public.hse_ai_limit_cleanup(integer) from public, anon, authenticated;
grant execute on function public.hse_ai_limit_cleanup(integer) to service_role;

commit;
