-- =====================================================================
-- HSE-Hub — HSE 법규등록부 및 법규준수평가 기간별 저장 (hse_legal_registers)
--   2026-12-29 (Draft PR · 운영 DB 미적용 · 이 파일은 아직 운영 Supabase 에 실행하지 않았다)
--
--   무엇을 저장하나
--     · 정회원 한 사람이 연도(period_year) × 반기(period_half: H1 상반기 / H2 하반기)
--       단위로 작성한 법규등록부·준수평가 한 벌을 JSON(data)으로 보관한다.
--       data = { year, half, info{siteName,evaluator,dept},
--                profile{employees,psm,chemicals,hazmat,...},
--                items[{id, lawId, lawName, lawShort, source, ref, title, requirement,
--                       target, period, applicability, status, evalDate, owner, evidence,
--                       actionPlan, dueDate}], updatedAt }
--     · 법령 후보·의무 문구의 원천은 저장소의 data/lawsData.json 이며, 이 표에는
--       사용자가 작성한 자기평가 내용만 담는다.
--
--   데이터 최소화 메모 (화면의 권한 잠금은 UX 일 뿐 인가 경계가 아니다)
--     · info.siteName·info.evaluator·info.dept 와 items[].owner·evidence·actionPlan 에는
--       사업장 이름·담당자 이름·부서·증빙 파일명처럼 민감할 수 있는 값이 들어갈 수 있다.
--       화면은 "개인정보·회사 기밀을 적지 마세요"라고 안내하지만, 서버는 그 내용을 줄일 수
--       없으므로 (1) 주민등록번호·연락처·계약 금액 같은 식별·기밀 정보는 입력하지 않도록 하고
--       (2) 증빙은 문서명·보관 위치 정도만 적는 것을 권장하며 (3) 이 표는 본인만 읽고 쓴다
--       (관리자도 다른 회원의 행을 읽지 못한다 — 아래 RLS 참고).
--     · 컬럼 단위 최소화(예: 증빙 필드 분리·암호화)는 운영 적용 전 별도 설계로 다룬다.
--
--   누가 쓰나 — 서버(Supabase RLS)가 유일한 인가 경계
--     · 로그인한 "정회원" 본인 행만 — 아래 4개 정책 모두
--         user_id = auth.uid()  그리고  public.hse_can_use_legal_registers()
--       를 함께 요구한다.
--     · hse_can_use_legal_registers() 는 public.member_profiles 를 SECURITY DEFINER 로 조회해
--       role 이 'member' | 'admin' | 'super_admin' 인 경우에만 true 다.
--       → member_profiles 행이 없거나 role 이 NULL·'pending'·'suspended' 인 계정은
--         select/insert/update/delete 모두 거부된다(화면의 isMember() 잠금과 같은 기준).
--       → 클라이언트 UI 의 권한 검사(비회원 예시 잠금 등)는 화면 보호용 UX 일 뿐이며
--         인가의 근거가 아니다. 클라이언트가 무엇을 보내든 서버가 이 함수와 RLS 로 막는다.
--     · 전제: public.member_profiles 표( supabase/member_roles.sql )가 이미 운영에 적용되어 있어야 한다.
--       그 표가 없는 환경에서는 이 스크립트 적용 전에 member_roles.sql 을 먼저 확인한다.
--     · 관리자(admin/super_admin)도 다른 회원의 법규등록부 행은 읽지 못한다(본인 행만).
--     · 비회원(anon)은 권한 자체를 회수(revoke all ... from anon)해 이 표를 건드리지 못한다.
--     · 정회원이라도 이 표가 아직 없으면 화면이 자동으로 「계정 DB 표 없음」을 감지해
--       이 기기의 계정 전용 브라우저 보관함(localStorage)에 저장하고 안내한다.
--
--   적용 순서 (운영 반영 전 Supabase SQL 실행 필요 — 아직 실행하지 않음)
--     1) Supabase 대시보드 → SQL Editor 에 이 파일 전체를 붙여 실행한다.
--     2) 실행 전에는 화면이 표 없음(PGRST205 등)을 감지해 기기 보관함 저장으로 넘어간다.
--     3) 실행 뒤 index.html#checklist 를 새로고침하면 저장 위치가 「계정 DB」로 바뀐다.
--     4) 적용 후 아래 "확인용" 쿼리로 정책·함수를 확인한다.
--
--   되돌리기
--     drop table if exists public.hse_legal_registers;
--     drop function if exists public.hse_can_use_legal_registers();
-- =====================================================================

create extension if not exists pgcrypto;

create table if not exists public.hse_legal_registers (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  period_year  smallint not null check (period_year between 2000 and 2100),
  period_half  text not null check (period_half in ('H1', 'H2')),
  data         jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

comment on table public.hse_legal_registers is
  'HSE 법규등록부·법규준수평가 — 정회원 본인의 연도·반기(H1/H2)별 자기평가 JSON. 서버 RLS(본인 행 + 정회원 역할)로만 접근.';
comment on column public.hse_legal_registers.period_year is
  '평가 연도(예: 2026). 반기 1회 이상 안전·보건 관계 법령 의무 이행 점검(중대재해처벌법 시행령 제5조 제2항) 주기와 맞춘다.';
comment on column public.hse_legal_registers.period_half is
  'H1 = 상반기, H2 = 하반기.';
comment on column public.hse_legal_registers.data is
  '화면이 저장하는 기간 객체(기본정보·사업장 프로파일·등록 항목·평가 필드). 사업장명·담당자·부서·증빙은 민감할 수 있으므로 개인정보·회사 기밀(식별번호·연락처·계약 내용 등) 저장 금지.';

-- 한 사람의 한 반기는 한 줄 — 다시 저장하면 새 줄이 아니라 갱신(upsert onConflict)된다.
create unique index if not exists hse_legal_registers_user_period_uidx
  on public.hse_legal_registers (user_id, period_year, period_half);

create index if not exists hse_legal_registers_user_updated_idx
  on public.hse_legal_registers (user_id, updated_at desc);

-- updated_at 자동 갱신 — jsa_eval_profiles 와 같은 함수를 쓴다(없으면 만든다)
create or replace function public.jsa_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists hse_legal_registers_touch on public.hse_legal_registers;
create trigger hse_legal_registers_touch
  before update on public.hse_legal_registers
  for each row execute function public.jsa_touch_updated_at();

-- ---------------------------------------------------------------- 정회원 역할 확인 함수 (서버 인가)
--   · member_profiles 에서 현재 로그인 사용자의 role 을 확인한다.
--   · member_profiles 행이 없거나 role 이 NULL/'pending'/'suspended' 면 false (거부).
--   · SECURITY DEFINER + search_path 고정: 호출자(authenticated)에게 member_profiles 직접 읽기
--     권한이 없어도 함수 안에서만 안전하게 조회한다.
--   · 기존 hse_can_write_board_storage() 와 같은 기준(member/admin/super_admin)이되,
--     이 표 전용으로 따로 둔다.
create or replace function public.hse_can_use_legal_registers()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
      from public.member_profiles mp
     where mp.user_id = auth.uid()
       and mp.role in ('member', 'admin', 'super_admin')
  );
$$;

revoke all on function public.hse_can_use_legal_registers() from public;
revoke all on function public.hse_can_use_legal_registers() from anon;
grant execute on function public.hse_can_use_legal_registers() to authenticated;

-- ---------------------------------------------------------------- RLS — 본인 행 + 정회원 역할
alter table public.hse_legal_registers enable row level security;

drop policy if exists hse_legal_registers_select_own on public.hse_legal_registers;
create policy hse_legal_registers_select_own on public.hse_legal_registers
  for select to authenticated
  using (user_id = auth.uid() and public.hse_can_use_legal_registers());

drop policy if exists hse_legal_registers_insert_own on public.hse_legal_registers;
create policy hse_legal_registers_insert_own on public.hse_legal_registers
  for insert to authenticated
  with check (user_id = auth.uid() and public.hse_can_use_legal_registers());

drop policy if exists hse_legal_registers_update_own on public.hse_legal_registers;
create policy hse_legal_registers_update_own on public.hse_legal_registers
  for update to authenticated
  using (user_id = auth.uid() and public.hse_can_use_legal_registers())
  with check (user_id = auth.uid() and public.hse_can_use_legal_registers());

drop policy if exists hse_legal_registers_delete_own on public.hse_legal_registers;
create policy hse_legal_registers_delete_own on public.hse_legal_registers
  for delete to authenticated
  using (user_id = auth.uid() and public.hse_can_use_legal_registers());

grant select, insert, update, delete on public.hse_legal_registers to authenticated;
revoke all on public.hse_legal_registers from anon;

-- 확인용 (실행 뒤)
-- select policyname, cmd, roles::text as roles, qual, with_check
--   from pg_policies where schemaname = 'public' and tablename = 'hse_legal_registers' order by cmd;
-- select proname, prosecdef, proacl from pg_proc where proname = 'hse_can_use_legal_registers';
-- select period_year, period_half, updated_at, jsonb_array_length(coalesce(data->'items','[]'::jsonb)) as items
--   from public.hse_legal_registers order by updated_at desc limit 10;
