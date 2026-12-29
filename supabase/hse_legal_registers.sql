-- =====================================================================
-- HSE-Hub — HSE 법규등록부 및 법규준수평가 기간별 저장 (hse_legal_registers)
--   2026-12-29 (Draft PR · 운영 DB 미적용)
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
--       사용자가 작성한 자기평가 내용만 담는다(파일·개인정보·회사 기밀 저장 없음).
--
--   누가 쓰나
--     · 로그인한 정회원 본인만 — user_id = auth.uid() RLS(읽기/쓰기/수정/삭제).
--     · 비회원(게스트)은 예시 데이터만 보는 읽기 전용이며 이 테이블을 건드리지 않는다.
--     · 정회원이라도 이 표가 아직 없으면 화면이 자동으로 「계정 DB 표 없음」을 감지해
--       이 기기의 계정 전용 브라우저 보관함(localStorage)에 저장하고 안내한다.
--
--   적용 순서 (운영 반영 전 Supabase SQL 실행 필요)
--     1) Supabase 대시보드 → SQL Editor 에 이 파일 전체를 붙여 실행한다.
--     2) 실행 전에는 화면이 표 없음(PGRST205 등)을 감지해 기기 보관함 저장으로 넘어간다.
--     3) 실행 뒤 index.html#checklist 를 새로고침하면 저장 위치가 「계정 DB」로 바뀐다.
--
--   되돌리기
--     drop table if exists public.hse_legal_registers;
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
  'HSE 법규등록부·법규준수평가 — 정회원 본인의 연도·반기(H1/H2)별 자기평가 JSON.';
comment on column public.hse_legal_registers.period_year is
  '평가 연도(예: 2026). 반기 1회 이상 안전·보건 관계 법령 의무 이행 점검(중대재해처벌법 시행령 제5조 제2항) 주기와 맞춘다.';
comment on column public.hse_legal_registers.period_half is
  'H1 = 상반기, H2 = 하반기.';
comment on column public.hse_legal_registers.data is
  '화면이 저장하는 기간 객체(기본정보·사업장 프로파일·등록 항목·평가 필드). 개인정보·회사 기밀 저장 금지.';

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

-- RLS — 본인 행만
alter table public.hse_legal_registers enable row level security;

drop policy if exists hse_legal_registers_select_own on public.hse_legal_registers;
create policy hse_legal_registers_select_own on public.hse_legal_registers
  for select to authenticated using (user_id = auth.uid());

drop policy if exists hse_legal_registers_insert_own on public.hse_legal_registers;
create policy hse_legal_registers_insert_own on public.hse_legal_registers
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists hse_legal_registers_update_own on public.hse_legal_registers;
create policy hse_legal_registers_update_own on public.hse_legal_registers
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists hse_legal_registers_delete_own on public.hse_legal_registers;
create policy hse_legal_registers_delete_own on public.hse_legal_registers
  for delete to authenticated using (user_id = auth.uid());

grant select, insert, update, delete on public.hse_legal_registers to authenticated;
revoke all on public.hse_legal_registers from anon;

-- 확인용 (실행 뒤)
-- select period_year, period_half, updated_at, jsonb_array_length(coalesce(data->'items','[]'::jsonb)) as items
--   from public.hse_legal_registers order by updated_at desc limit 10;
