-- =====================================================================
-- HSE-Hub AI JSA Phase 2 — 과거 JSA 저장·조회 (jsa_documents)
--   2026-12-11
--   · 기존 테이블(hse_posts, chem_reports, site_settings, member_profiles)은
--     건드리지 않는다. JSA 전용 테이블 하나만 새로 만든다.
--   · 로그인 사용자(auth.uid()) 본인 문서만 읽기/쓰기/수정/삭제 (RLS).
--     비로그인(게스트)은 브라우저 localStorage 로만 동작한다(DB 접근 없음).
--   · 추후 사내 팀 사용으로 넓힐 때를 위해 org_id / visibility 컬럼을 미리 둔다
--     (지금은 private 고정, RLS 는 user_id 기준).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- 1. 테이블
create table if not exists public.jsa_documents (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  org_id        uuid,                                   -- 사내 조직 확장 대비(현재 미사용)
  visibility    text not null default 'private'
                check (visibility in ('private', 'org', 'public')),
  doc_no        text not null,                          -- HSE-JSA-2026-001
  revision_no   integer not null default 0 check (revision_no >= 0),
  doc_date      date,
  site_name     text,
  process_name  text,
  job_title     text not null,                          -- 작업명(필수)
  job_summary   text,
  department    text,
  manager_name  text,
  participants  text,
  equipment     text,                                   -- 설비·기계장치
  permit_type   text,
  ppe           text,
  tools         text,
  notes         text,
  detail_level  text not null default 'simple' check (detail_level in ('simple', 'detailed')),
  status        text not null default 'draft'  check (status in ('draft', 'reviewed')),
  source_doc_id uuid references public.jsa_documents (id) on delete set null,  -- 복제·개정 원본
  flow_steps    jsonb not null default '[]'::jsonb,     -- ["1. ...", "2. ..."]
  items         jsonb not null default '[]'::jsonb,     -- [{phase, task, hazard, measure, evidence}]
  media_refs    jsonb not null default '[]'::jsonb,     -- [{name, w, h, sizeKB, thumbKB, thumb}] 경량 썸네일
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table public.jsa_documents is
  'AI JSA 문서 이력(Phase 2). items = 3단계 분석표 행, flow_steps = 작업 Flow, media_refs = 사진 메타+경량 썸네일';

comment on column public.jsa_documents.media_refs is
  '무료 티어 정책상 원본 사진/영상은 저장하지 않는다. 320px 경량 썸네일(data URL)과 메타만 선택 저장.';

-- ------------------------------------------- 2. 인덱스 (조회·검색·개정)
create unique index if not exists jsa_documents_user_doc_rev_uidx
  on public.jsa_documents (user_id, doc_no, revision_no);

create index if not exists jsa_documents_user_updated_idx
  on public.jsa_documents (user_id, updated_at desc);

create index if not exists jsa_documents_user_status_idx
  on public.jsa_documents (user_id, status, detail_level);

-- ---------------------------------------------------------- 3. updated_at
create or replace function public.jsa_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists jsa_documents_touch on public.jsa_documents;
create trigger jsa_documents_touch
  before update on public.jsa_documents
  for each row execute function public.jsa_touch_updated_at();

-- ------------------------------------------------------- 4. RLS (본인 문서만)
alter table public.jsa_documents enable row level security;

drop policy if exists jsa_documents_select_own on public.jsa_documents;
create policy jsa_documents_select_own on public.jsa_documents
  for select to authenticated using (user_id = auth.uid());

drop policy if exists jsa_documents_insert_own on public.jsa_documents;
create policy jsa_documents_insert_own on public.jsa_documents
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists jsa_documents_update_own on public.jsa_documents;
create policy jsa_documents_update_own on public.jsa_documents
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists jsa_documents_delete_own on public.jsa_documents;
create policy jsa_documents_delete_own on public.jsa_documents
  for delete to authenticated using (user_id = auth.uid());

grant select, insert, update, delete on public.jsa_documents to authenticated;
revoke all on public.jsa_documents from anon;
