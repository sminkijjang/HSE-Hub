-- =====================================================================
-- HSE-Hub AI JSA — 회사 위험성평가 표준 「평가 규칙」 보관 (jsa_eval_profiles)
--   2026-12-17
--
--   무엇을 저장하나
--     · 사용자가 올린 표준 문서에서 뽑아낸 **비식별 평가 규칙(JSON)** 과 양식 틀(열 이름)만.
--       { kind, name, formula, freq{label,items[]}, sev{...}, grades[], cutoff, residual,
--         columns[{header,key}], example, source }
--     · **원본 표준 문서(PDF·Word·Excel)는 저장하지 않는다** — 브라우저가 글자만 읽어
--       AI 에 넘기고, 서버·DB 에는 파일이 남지 않는다(보안·용량).
--
--   누가 쓰나
--     · 로그인한 정회원 본인만 — user_id = auth.uid() RLS(읽기/쓰기/수정/삭제).
--     · 비로그인(게스트)은 브라우저 localStorage(hse.jsa.eval.profiles.v1)에만 저장되고
--       이 테이블을 건드리지 않는다.
--
--   적용 순서
--     1) Supabase 대시보드 → SQL Editor 에 이 파일 전체를 붙여 실행한다.
--     2) 실행 전에는 화면이 「계정 DB 표 없음」을 감지해 자동으로 브라우저 저장으로 넘어간다
--        (기능은 그대로 동작하고, 기기 간 동기화만 꺼진다).
--     3) 실행 뒤 jsa.html 을 새로고침하면 「저장된 평가 기준」 위치가 「내 계정(DB)」으로 바뀐다.
--
--   되돌리기
--     drop table if exists public.jsa_eval_profiles;
-- =====================================================================

create extension if not exists pgcrypto;

create table if not exists public.jsa_eval_profiles (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null,                                  -- 사용자가 붙인 이름
  kind        text not null default 'custom'
              check (kind in ('freq_sev', 'checklist', 'fourm', 'custom')),
  rules       jsonb not null default '{}'::jsonb,             -- 비식별 평가 규칙(위 설명 참고)
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.jsa_eval_profiles is
  '위험성평가 표준 문서에서 뽑아낸 평가 규칙(비식별 JSON). 원본 문서는 저장하지 않는다.';
comment on column public.jsa_eval_profiles.rules is
  '기법·척도·계산식·등급 기준·잔여위험 재평가 여부·양식 열 이름만 담는다(회사명·개인정보 없음).';

-- 같은 사용자 안에서 이름은 하나만(다시 저장하면 새 줄이 아니라 갱신되도록 화면이 update 를 쓴다)
create unique index if not exists jsa_eval_profiles_user_name_uidx
  on public.jsa_eval_profiles (user_id, name);

create index if not exists jsa_eval_profiles_user_updated_idx
  on public.jsa_eval_profiles (user_id, updated_at desc);

-- updated_at 자동 갱신 — JSA 문서와 같은 함수를 쓴다(없으면 만든다)
create or replace function public.jsa_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists jsa_eval_profiles_touch on public.jsa_eval_profiles;
create trigger jsa_eval_profiles_touch
  before update on public.jsa_eval_profiles
  for each row execute function public.jsa_touch_updated_at();

-- RLS — 본인 규칙만
alter table public.jsa_eval_profiles enable row level security;

drop policy if exists jsa_eval_profiles_select_own on public.jsa_eval_profiles;
create policy jsa_eval_profiles_select_own on public.jsa_eval_profiles
  for select to authenticated using (user_id = auth.uid());

drop policy if exists jsa_eval_profiles_insert_own on public.jsa_eval_profiles;
create policy jsa_eval_profiles_insert_own on public.jsa_eval_profiles
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists jsa_eval_profiles_update_own on public.jsa_eval_profiles;
create policy jsa_eval_profiles_update_own on public.jsa_eval_profiles
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists jsa_eval_profiles_delete_own on public.jsa_eval_profiles;
create policy jsa_eval_profiles_delete_own on public.jsa_eval_profiles
  for delete to authenticated using (user_id = auth.uid());

grant select, insert, update, delete on public.jsa_eval_profiles to authenticated;
revoke all on public.jsa_eval_profiles from anon;

-- 확인용
-- select count(*), kind from public.jsa_eval_profiles group by kind;
-- select id, name, kind, updated_at from public.jsa_eval_profiles order by updated_at desc limit 5;
