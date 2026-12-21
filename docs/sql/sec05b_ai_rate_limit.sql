-- ============================================================================
-- SEC-05B 초안 — AI 요청 한도 영속 카운터 (Supabase Postgres)
--
-- 상태: 오프라인 초안(SQL 초안만 제출). 운영 DB에 적용하지 않았다.
--       실행은 책임자 승인 후에만 하고, 적용 전 백업·권한 확인이 필요하다.
-- 복구: docs/sql/sec05b_ai_rate_limit_rollback.sql
-- 전제: PostgreSQL 15+ (Supabase), SQL 편집기에서 postgres 역할로 실행.
-- 시간대: 일일 키·리셋은 Asia/Seoul(KST, UTC+9) 자정 기준.
-- 시간 정본: 일자·자정까지 남은 초는 **DB 서버 시각 now()** 로만 정한다.
--   노출 RPC hse_ai_limit_claim 은 시각 인자를 받지 않는다(호출자 시계·clock skew·
--   지연 요청으로 날짜가 바뀌거나 TTL 정리 뒤 오래된 버킷이 재생성되는 문제 차단).
--   시각 주입이 필요한 테스트는 소유자 전용 내부 함수 hse_ai_limit_claim_at(..., p_now) 를
--   격리된 로컬 PG에서만 소유자(postgres) 세션으로 호출한다(API 역할 EXECUTE 전부 회수).
--   한계(실DB 미검증): now() 는 문장이 아니라 트랜잭션 시작 시각 기준이다. 트랜잭션이
--   자정(KST 00:00)을 넘겨 길게 끌리는 자정 경합은 이 초안을 실제 PostgreSQL 에서
--   실행해 보지 않아 미검증이며, 후속 격리 PG 테스트(자정 지연·TTL 경합) 항목이다.
--   상한·정리·잠금 검증 완료 선언은 그 실PG 테스트 뒤에만 한다.
-- 잠금 순서: claim · cleanup 모두 global -> user (교차 잠금 경합 방지).
-- 보관(TTL): day 단위 행은 정리 함수로 다음 날 이후 삭제(최대 약 48시간 보관).
--   cleanup 은 p_keep_days >= 1 강제 + 현재 KST 일자(day < 오늘)만 삭제 — 오늘 카운터 삭제 불가.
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

-- ----------------------------------------------------------------------------
-- 내부 판정·예약 함수 — 시각 주입(p_now)이 가능한 유일한 지점.
-- EXECUTE 는 API 역할(public/anon/authenticated/service_role)에서 전부 회수한다.
-- 노출 RPC hse_ai_limit_claim 만이 now() 를 넘겨 호출한다(소유자 postgres 로 실행).
-- 격리된 로컬 PG 테스트에서 소유자 세션으로만 자정 경계를 주입해 검증할 수 있다.
-- 한 번의 호출(=한 트랜잭션) 안에서 전역 행을 먼저 FOR UPDATE 로 잠가 모든 동시
-- 요청을 직렬화한 뒤 전역 한도 -> 사용자 한도를 확인하고, 허용될 때만 두 카운터를
-- 함께 1씩 증가시킨다(잠금 순서 global -> user, 상한 초과 0).
-- ----------------------------------------------------------------------------
create or replace function public.hse_ai_limit_claim_at(
  p_now          timestamptz,
  p_user_hash    text,
  p_role         text,
  p_user_limit   integer,
  p_global_limit integer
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

  -- 잠금 순서 1) 전역 일일 행을 먼저 잠근다(모든 동시 요청이 이 행에서 직렬화 -> 초과 0).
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

  -- 잠금 순서 2) 그 다음에 사용자 일일 행을 잠근다(global -> user 일관).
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

alter function public.hse_ai_limit_claim_at(timestamptz, text, text, integer, integer) owner to postgres;
revoke all on function public.hse_ai_limit_claim_at(timestamptz, text, text, integer, integer)
  from public, anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 노출 RPC — 시각 인자 없음. DB 서버 시각 now() 를 정본으로 내부 함수를 호출한다.
-- ----------------------------------------------------------------------------
create or replace function public.hse_ai_limit_claim(
  p_user_hash    text,
  p_role         text,
  p_user_limit   integer,
  p_global_limit integer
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
begin
  return query
    select * from public.hse_ai_limit_claim_at(now(), p_user_hash, p_role, p_user_limit, p_global_limit);
end;
$$;

alter function public.hse_ai_limit_claim(text, text, integer, integer) owner to postgres;
revoke all on function public.hse_ai_limit_claim(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.hse_ai_limit_claim(text, text, integer, integer) to service_role;

-- ----------------------------------------------------------------------------
-- TTL 정리 — KST 기준 오늘로부터 p_keep_days(기본 1, 최소 1, 최대 30)일 이전 행 삭제.
--   · p_keep_days < 1 (예: 0) 은 예외로 거부한다 — 오늘 행까지 지워 상한을 초기화하는 경로 차단.
--   · day < 오늘(KST) 조건을 명시해 현재일 행은 어떤 경우에도 삭제하지 않는다.
--   · 잠금 순서는 claim 과 같게 global -> user (global 먼저 삭제, 그 다음 user).
-- 예: 2026-12-21(KST) 실행, keep_days=1 -> day <= 2026-12-20 삭제, 2026-12-21 행은 유지.
-- 하루 1회(pg_cron 또는 외부 스케줄러) service_role 로 실행 권장. 실행 전까지는
-- 활성 사용자 수 × 경과 일수만큼 행이 쌓인다(작은 테이블).
-- 반환: 삭제한 총 행 수(global + user).
-- ----------------------------------------------------------------------------
create or replace function public.hse_ai_limit_cleanup(p_keep_days integer default 1)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today   date;
  v_cutoff  date;
  v_del_g   integer := 0;
  v_del_u   integer := 0;
begin
  if p_keep_days is null or p_keep_days < 1 or p_keep_days > 30 then
    raise exception 'invalid_keep_days';
  end if;
  v_today := (now() at time zone 'Asia/Seoul')::date;
  v_cutoff := v_today - p_keep_days;

  -- 잠금 순서 global -> user (claim 과 동일한 순서로 교차 경합 방지)
  delete from public.hse_ai_rate_limit_global g
   where g.day <= v_cutoff
     and g.day < v_today;
  get diagnostics v_del_g = row_count;

  delete from public.hse_ai_rate_limit_user u
   where u.day <= v_cutoff
     and u.day < v_today;
  get diagnostics v_del_u = row_count;

  return v_del_g + v_del_u;
end;
$$;

alter function public.hse_ai_limit_cleanup(integer) owner to postgres;
revoke all on function public.hse_ai_limit_cleanup(integer) from public, anon, authenticated;
grant execute on function public.hse_ai_limit_cleanup(integer) to service_role;

commit;
