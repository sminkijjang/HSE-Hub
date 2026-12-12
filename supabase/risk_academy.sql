-- ============================================================================
-- HSE-Hub · 위험성평가 아카데미 — 데이터베이스 설계 (2단계)
--   파일: supabase/risk_academy.sql
--   작성: 2026-12-12 / 기준 법령: 2026-12-12 현행
--   설계 원칙
--     1) 기존 테이블은 절대 변경하지 않는다. (create table if not exists 만 사용,
--        기존 hse_edu_* / member_profiles / site_settings 에 대한 alter 없음)
--     2) 콘텐츠 본문은 DB 가 아니라 Git 의 data/risk/*.json 이다.
--        DB 에는 목차(hse_edu_courses/modules) · 법령 근거 · 버전 스냅샷 · 진도 · 응시 ·
--        제출 · 검토 · 감사 기록만 둔다. (무료 티어 500MB 보호)
--     3) 기존 LMS 와 진도·수료증을 공유한다.
--        course_id 'risk-a'~'risk-d', module_id 'risk-a01'~'risk-d03' 시드 4+20행만 추가하면
--        hse_edu_progress / hse_edu_certificates 가 그대로 동작한다.
--     4) 법령 개정 이력은 '당시 콘텐츠 스냅샷'으로 보존한다.
--        risk_content_versions.payload 에 발행 시점 모듈 JSON 전문을 동결 저장한다.
--     5) 실행 전 백업: Supabase Dashboard > Database > Backups, 또는
--        기존 방식(HSE-Hub-Backup 저장소)으로 DDL·데이터를 먼저 백업한다.
--
--   실행 순서 (Supabase SQL Editor)
--     0. (선행, 이미 적용됨) site_settings.sql → edu_lms.sql → member_roles.sql
--     1. 이 파일 전체 실행
--     2. 검증 쿼리는 파일 맨 아래 "적용 후 검증" 참고
--
--   롤백(필요 시, 데이터 삭제 주의):
--     drop table if exists public.risk_audit_logs, public.risk_reviews,
--       public.risk_remediation, public.risk_assessments, public.risk_attempts,
--       public.risk_answers, public.risk_questions, public.risk_submissions,
--       public.risk_learning_state, public.risk_lessons, public.risk_media,
--       public.risk_content_versions, public.risk_legal_refs cascade;
--     delete from public.hse_edu_modules where id like 'risk-%';
--     delete from public.hse_edu_courses  where id like 'risk-%';
--   ※ 기존 hse_edu_progress/certificates 에 risk-* 행이 생겼다면 함께 정리해야 한다.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 0. 공통 함수
-- ----------------------------------------------------------------------------
-- 현재 로그인 사용자가 관리자(super_admin/admin)인가?
--   member_roles.sql 의 hse_my_role() 이 없어도 이 파일이 실패하지 않도록 방어한다.
create or replace function public.risk_is_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
begin
  if auth.uid() is null then
    return false;
  end if;
  if to_regprocedure('public.hse_my_role()') is null then
    return false;
  end if;
  execute 'select public.hse_my_role()' into v_role;
  return coalesce(v_role in ('super_admin', 'admin'), false);
end;
$$;
comment on function public.risk_is_admin() is '위험성평가 아카데미 관리자 여부(기존 member_profiles 등급 재사용)';
grant execute on function public.risk_is_admin() to anon, authenticated;

-- updated_at 자동 갱신
create or replace function public.risk_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 감사 로그 적재(로그인 사용자)
create or replace function public.risk_log(
  p_action text,
  p_target text default null,
  p_before jsonb default null,
  p_after jsonb default null,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception '감사 로그는 로그인 사용자만 기록할 수 있습니다';
  end if;
  insert into public.risk_audit_logs (actor, action, target, before, after, note)
  values (auth.uid(), p_action, p_target, p_before, p_after, p_note);
end;
$$;
grant execute on function public.risk_log(text, text, jsonb, jsonb, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 1. 법령 근거 레지스트리 (LegalReferences)
--    data/risk/legal-references.json 을 관리자 화면에서 반영하는 정본.
--    명세서 2장의 11필드를 컬럼으로 강제한다(전부 not null).
-- ----------------------------------------------------------------------------
create table if not exists public.risk_legal_refs (
  id              text primary key,                    -- 'osh-36', 'rule-37-3', 'notice-6'
  law             text not null,                       -- 법령명
  article         text not null,                       -- 조문번호
  item            text not null default '',            -- 호·목 단위(제175조 제4항 제2호의2 등)
  title           text not null,
  law_level       text not null default '법률'
                  check (law_level in ('법률', '시행령', '시행규칙', '고시', '지침', '기타')),
  text_full       text not null,                       -- 조문 원문(발췌 시 excerpt=true)
  excerpt         boolean not null default false,
  plain           text not null,                       -- 쉬운 해설
  target          text not null,                       -- 적용 대상
  employer_duty   text not null,                       -- 사업주 의무
  worker_role     text not null,                       -- 근로자 역할
  example         text not null,                       -- 실무 적용 사례
  effective_date  date not null,                       -- 조문 시행일(현행 표시)
  content_since   date,                                -- 개정 내용 적용 시작일(부칙)
  history         text not null,                       -- 개정 이력
  source_url      text not null,                       -- 공식 출처 링크
  module_ids      text[] not null default '{}',        -- 이 근거를 쓰는 모듈
  tags            text[] not null default '{}',
  status          text not null default 'verified'
                  check (status in ('draft', 'verified', 'changed', 'retired')),
  checked_at      date not null default current_date,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (law, article, item)
);
comment on table public.risk_legal_refs is
  '위험성평가 법령 근거(11필드 강제). 법 개정 시 status=changed 로 표시하고 관리자 승인 후 반영한다(자동 수정 금지).';
create index if not exists risk_legal_refs_law_idx on public.risk_legal_refs (law, article);
create index if not exists risk_legal_refs_modules_idx on public.risk_legal_refs using gin (module_ids);

-- ----------------------------------------------------------------------------
-- 2. 콘텐츠 버전·스냅샷 (ContentVersions)
--    payload = 발행 시점 모듈 JSON 전문(동결). 과거 응시·수료증의 근거를 보존한다.
-- ----------------------------------------------------------------------------
create table if not exists public.risk_content_versions (
  id               bigserial primary key,
  module_id        text not null,                      -- 'A-02'
  version          text not null,                      -- '1.0.0'
  legal_basis_date date not null,                      -- 콘텐츠가 기준한 법령일
  law_effective    jsonb not null default '{}'::jsonb, -- {osh, rule, notice, decree}
  status           text not null default 'draft'
                   check (status in ('draft', 'reviewed', 'approved', 'retired')),
  payload          jsonb,                              -- 발행 시점 모듈 JSON 전문(동결 스냅샷)
  payload_hash     text,                               -- sha256(payload::text)
  changed_by       uuid references auth.users (id) on delete set null,
  change_note      text,
  approved_at      timestamptz,
  created_at       timestamptz not null default now(),
  unique (module_id, version)
);
comment on table public.risk_content_versions is
  '모듈 콘텐츠 버전. approved 행의 payload 는 발행 시점 JSON 전문으로, 이후 Git 이 바뀌어도 보존된다.';
create index if not exists risk_content_versions_module_idx on public.risk_content_versions (module_id, created_at desc);
create index if not exists risk_content_versions_status_idx on public.risk_content_versions (status);

-- 콘텐츠 버전 발행(관리자) — payload 해시·감사 로그까지 한 번에
create or replace function public.risk_publish_version(
  p_module_id text,
  p_version text,
  p_payload jsonb,
  p_legal_basis_date date,
  p_law_effective jsonb default '{}'::jsonb,
  p_note text default null
)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id bigint;
  v_hash text;
begin
  if not public.risk_is_admin() then
    raise exception '관리자만 콘텐츠 버전을 발행할 수 있습니다';
  end if;
  v_hash := encode(digest(p_payload::text, 'sha256'), 'hex');
  insert into public.risk_content_versions
    (module_id, version, legal_basis_date, law_effective, status, payload, payload_hash, changed_by, change_note, approved_at)
  values
    (p_module_id, p_version, p_legal_basis_date, coalesce(p_law_effective, '{}'::jsonb), 'approved', p_payload, v_hash, auth.uid(), p_note, now())
  on conflict (module_id, version) do update
    set payload = excluded.payload,
        payload_hash = excluded.payload_hash,
        legal_basis_date = excluded.legal_basis_date,
        law_effective = excluded.law_effective,
        status = 'approved',
        changed_by = excluded.changed_by,
        change_note = excluded.change_note,
        approved_at = now()
  returning id into v_id;

  insert into public.risk_audit_logs (actor, action, target, after)
  values (auth.uid(), 'content.publish', p_module_id || '@' || p_version,
          jsonb_build_object('hash', v_hash, 'legal_basis_date', p_legal_basis_date));
  return v_id;
end;
$$;
grant execute on function public.risk_publish_version(text, text, jsonb, date, jsonb, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. 교시(슬라이드) 메타 (Lessons)
--    본문은 JSON. DB 에는 목록·진도·분석용 메타만 둔다.
--    data/risk/modules/*.json 을 읽어 관리자 화면/스크립트가 upsert 한다.
-- ----------------------------------------------------------------------------
create table if not exists public.risk_lessons (
  id              bigserial primary key,
  module_id       text not null references public.hse_edu_modules (id) on delete cascade,
  lesson_no       int not null,                        -- 슬라이드 번호
  kind            text not null,                        -- orient/law/tech/...
  title           text not null,
  minutes         numeric(5, 2) not null default 2,
  content_version text not null default '1.0.0',
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  unique (module_id, lesson_no, content_version)
);
comment on table public.risk_lessons is
  '모듈 내 슬라이드(교시) 메타. 본문은 data/risk/*.json, DB 는 목록·통계·이어보기용.';
create index if not exists risk_lessons_module_idx on public.risk_lessons (module_id, lesson_no);

-- 이어보기 상태(사용자 1명 × 모듈 1개 = 1행)
create table if not exists public.risk_learning_state (
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  module_id       text not null references public.hse_edu_modules (id) on delete cascade,
  last_lesson_no  int not null default 1,
  watched_sec     int not null default 0,
  content_version text,
  updated_at      timestamptz not null default now(),
  primary key (user_id, module_id)
);
comment on table public.risk_learning_state is
  '모듈별 이어보기 위치. 이수 판정은 기존 hse_edu_progress 를 그대로 사용한다.';
create index if not exists risk_learning_state_user_idx on public.risk_learning_state (user_id, updated_at desc);

-- ----------------------------------------------------------------------------
-- 4. 문제은행 (Questions / Answers)
-- ----------------------------------------------------------------------------
create table if not exists public.risk_questions (
  id              bigserial primary key,
  module_id       text not null,                       -- 'A-02' 또는 'D-03'
  kind            text not null default 'mc'
                  check (kind in ('mc', 'case', 'worksheet', 'photo', 'video')),
  level           text not null default 'basic'
                  check (level in ('basic', 'practitioner', 'advanced')),
  stem            text not null,
  options         jsonb not null default '[]'::jsonb,  -- mc: ["①",...] (4개)
  answer          int,                                 -- mc: 0~3
  explain         text,                                -- 정답 해설
  points          int not null default 2,
  refs            text[] not null default '{}',        -- risk_legal_refs.id
  content_version text not null default '1.0.0',
  active          boolean not null default true,
  created_at      timestamptz not null default now()
);
comment on table public.risk_questions is '모듈·종합시험 문제은행. mc 는 options/answer, 사례·실무형은 risk_answers 의 모범답안을 쓴다.';
create index if not exists risk_questions_module_idx on public.risk_questions (module_id, active);

create table if not exists public.risk_answers (
  id              bigserial primary key,
  question_id     bigint not null references public.risk_questions (id) on delete cascade,
  answer_text     text not null,                       -- 모범답안
  rubric          jsonb not null default '[]'::jsonb,  -- ["채점 기준", ...]
  acceptable      jsonb not null default '[]'::jsonb,  -- 인정 가능한 표현/키워드
  created_at      timestamptz not null default now()
);
comment on table public.risk_answers is '사례형·실무형 문항의 모범답안과 루브릭(객관식 정답은 risk_questions.answer).';
create index if not exists risk_answers_question_idx on public.risk_answers (question_id);

-- 응시 1회 = 1행
create table if not exists public.risk_attempts (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  module_id       text,                                -- 모듈 퀴즈
  exam_id         text,                                -- 'D-03' 등 종합시험
  score           int,
  max_score       int,
  passed          boolean,
  answers         jsonb not null default '{}'::jsonb,  -- {"문항id": true/false} 정오만 압축 저장
  spent_sec       int,
  content_version text,
  created_at      timestamptz not null default now()
);
comment on table public.risk_attempts is '모듈 퀴즈·종합시험 응시 이력(정오만 저장, 개인정보 최소화).';
create index if not exists risk_attempts_user_idx on public.risk_attempts (user_id, created_at desc);
create index if not exists risk_attempts_module_idx on public.risk_attempts (module_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 5. 실습 제출 (Submissions) · AI/강사 검토 (AIReviews)
-- ----------------------------------------------------------------------------
create table if not exists public.risk_submissions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  module_id       text not null,
  kind            text not null
                  check (kind in ('worksheet', 'jsa', 'hazop', 'fmea', 'sheet', 'photo', 'video', 'moc', 'bowtie')),
  state           text not null default 'draft'
                  check (state in ('draft', 'submitted', 'returned', 'accepted')),
  payload         jsonb not null default '{}'::jsonb,  -- 워크시트 입력값
  media           jsonb not null default '[]'::jsonb,  -- [{type,thumb,timestamp}] ※원본 미저장
  score           jsonb,                               -- 항목별 점수(강사 확정)
  content_version text,
  submitted_at    timestamptz,
  updated_at      timestamptz not null default now(),
  created_at      timestamptz not null default now()
);
comment on table public.risk_submissions is
  '실습 제출물. 원본 사진·영상은 저장하지 않고, 교육생이 선택한 경량 썸네일만 media 에 둔다.';
create index if not exists risk_submissions_user_idx on public.risk_submissions (user_id, module_id, updated_at desc);
create index if not exists risk_submissions_state_idx on public.risk_submissions (state, updated_at desc);

create table if not exists public.risk_reviews (
  id              bigserial primary key,
  submission_id   uuid not null references public.risk_submissions (id) on delete cascade,
  source          text not null check (source in ('ai', 'instructor')),
  provider        text,                                -- gemini/groq/openrouter/byok
  model           text,
  rubric          text,
  findings        jsonb not null default '[]'::jsonb,  -- [{item,severity,comment,evidence}]
  verdict         text,                                -- pass/return/na
  score           jsonb,
  confirmed_by    uuid references auth.users (id) on delete set null,
  confirmed_at    timestamptz,
  created_at      timestamptz not null default now()
);
comment on table public.risk_reviews is
  'AI 검토와 강사 확정을 분리 저장. AI 는 감점 후보만, 최종 점수는 강사가 confirmed_by 로 확정한다.';
create index if not exists risk_reviews_submission_idx on public.risk_reviews (submission_id, created_at desc);
create index if not exists risk_reviews_source_idx on public.risk_reviews (source, created_at desc);

-- ----------------------------------------------------------------------------
-- 6. 100점 역량평가 (Assessments) · 재교육 (Remediation)
-- ----------------------------------------------------------------------------
create table if not exists public.risk_assessments (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  exam_id         text not null default 'D-03',
  items           jsonb not null default '{}'::jsonb,  -- {"법령":13,"발굴":17,...}
  total           int,
  level           text,
  passed          boolean,
  retraining      boolean not null default false,
  content_version text,
  decided_by      uuid references auth.users (id) on delete set null,
  decided_at      timestamptz,
  created_at      timestamptz not null default now()
);
comment on table public.risk_assessments is 'D-03 100점 역량평가 결과. 80점 미만·핵심항목 미달·중대위험 미조치 시 retraining=true.';
create index if not exists risk_assessments_user_idx on public.risk_assessments (user_id, created_at desc);
create index if not exists risk_assessments_retrain_idx on public.risk_assessments (retraining, created_at desc);

create table if not exists public.risk_remediation (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  assessment_id   uuid references public.risk_assessments (id) on delete set null,
  module_ids      text[] not null default '{}',        -- 재학습 대상 모듈
  reason          text,                                -- 점수 미달/핵심항목/중대위험 미조치
  status          text not null default 'assigned'
                  check (status in ('assigned', 'in_progress', 'done', 'waived')),
  assigned_by     uuid references auth.users (id) on delete set null,
  due_date        date,
  completed_at    timestamptz,
  note            text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
comment on table public.risk_remediation is '재교육 배정·이행(관리자 탭4).';
create index if not exists risk_remediation_user_idx on public.risk_remediation (user_id, status);

-- ----------------------------------------------------------------------------
-- 7. 사진·도면·영상 (Videos / Images)
--    scope='content' 는 공개 콘텐츠(assets/risk/*), scope='submission' 은 본인·관리자만.
-- ----------------------------------------------------------------------------
create table if not exists public.risk_media (
  id              bigserial primary key,
  scope           text not null default 'content' check (scope in ('content', 'submission')),
  module_id       text,
  lesson_no       int,
  kind            text not null check (kind in ('photo', 'diagram', 'video')),
  src             text,                                -- content: assets/risk/... , submission: storage path/thumb
  thumb           text,                                -- 경량 썸네일(data URL 또는 storage path)
  alt             text,
  caption         text,
  timestamp_label text,                                -- 영상 구간 '00:15~00:30'
  verify_note     text not null default '현장 확인 필요',
  owner_user_id   uuid references auth.users (id) on delete cascade,
  consent         boolean not null default false,       -- 얼굴·개인정보 저장 동의(제출물)
  expires_at      date,                                -- 제출물 정리 기준(기본 90일)
  created_at      timestamptz not null default now()
);
comment on table public.risk_media is
  '콘텐츠 미디어 메타 + 제출물 썸네일. 원본 영상은 서버에 저장하지 않는다(프레임만).';
create index if not exists risk_media_module_idx on public.risk_media (module_id, lesson_no);
create index if not exists risk_media_owner_idx on public.risk_media (owner_user_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 8. 감사 로그 (AuditLogs)
-- ----------------------------------------------------------------------------
create table if not exists public.risk_audit_logs (
  id              bigserial primary key,
  actor           uuid,                                -- auth.uid() (탈퇴 시 보존)
  action          text not null,                       -- content.publish, cert.issue, role.change ...
  target          text,
  before          jsonb,
  after           jsonb,
  note            text,
  created_at      timestamptz not null default now()
);
comment on table public.risk_audit_logs is '관리자·시스템 변경 이력(콘텐츠 발행, 수료증, 재교육, 권한).';
create index if not exists risk_audit_logs_created_idx on public.risk_audit_logs (created_at desc);
create index if not exists risk_audit_logs_action_idx on public.risk_audit_logs (action, created_at desc);

-- updated_at 트리거
drop trigger if exists risk_submissions_touch on public.risk_submissions;
create trigger risk_submissions_touch before update on public.risk_submissions
  for each row execute function public.risk_touch_updated_at();

drop trigger if exists risk_remediation_touch on public.risk_remediation;
create trigger risk_remediation_touch before update on public.risk_remediation
  for each row execute function public.risk_touch_updated_at();

drop trigger if exists risk_legal_refs_touch on public.risk_legal_refs;
create trigger risk_legal_refs_touch before update on public.risk_legal_refs
  for each row execute function public.risk_touch_updated_at();

-- ============================================================================
-- 9. RLS — 콘텐츠는 공개 읽기, 사용자 데이터는 본인, 관리자는 전체
-- ============================================================================
alter table public.risk_legal_refs        enable row level security;
alter table public.risk_content_versions  enable row level security;
alter table public.risk_lessons           enable row level security;
alter table public.risk_learning_state    enable row level security;
alter table public.risk_questions         enable row level security;
alter table public.risk_answers           enable row level security;
alter table public.risk_attempts          enable row level security;
alter table public.risk_submissions       enable row level security;
alter table public.risk_reviews           enable row level security;
alter table public.risk_assessments       enable row level security;
alter table public.risk_remediation       enable row level security;
alter table public.risk_media             enable row level security;
alter table public.risk_audit_logs        enable row level security;

-- 9-1. 공개 읽기(콘텐츠)
drop policy if exists risk_legal_refs_read on public.risk_legal_refs;
create policy risk_legal_refs_read on public.risk_legal_refs
  for select using (true);

drop policy if exists risk_lessons_read on public.risk_lessons;
create policy risk_lessons_read on public.risk_lessons
  for select using (true);

drop policy if exists risk_questions_read on public.risk_questions;
create policy risk_questions_read on public.risk_questions
  for select using (active);

drop policy if exists risk_answers_read on public.risk_answers;
create policy risk_answers_read on public.risk_answers
  for select to authenticated using (true);

drop policy if exists risk_content_versions_read on public.risk_content_versions;
create policy risk_content_versions_read on public.risk_content_versions
  for select using (status = 'approved');

drop policy if exists risk_media_content_read on public.risk_media;
create policy risk_media_content_read on public.risk_media
  for select using (scope = 'content');

-- 9-2. 관리자 쓰기(콘텐츠)
drop policy if exists risk_legal_refs_admin on public.risk_legal_refs;
create policy risk_legal_refs_admin on public.risk_legal_refs
  for all using (public.risk_is_admin()) with check (public.risk_is_admin());

drop policy if exists risk_lessons_admin on public.risk_lessons;
create policy risk_lessons_admin on public.risk_lessons
  for all using (public.risk_is_admin()) with check (public.risk_is_admin());

drop policy if exists risk_questions_admin on public.risk_questions;
create policy risk_questions_admin on public.risk_questions
  for all using (public.risk_is_admin()) with check (public.risk_is_admin());

drop policy if exists risk_answers_admin on public.risk_answers;
create policy risk_answers_admin on public.risk_answers
  for all using (public.risk_is_admin()) with check (public.risk_is_admin());

drop policy if exists risk_content_versions_admin on public.risk_content_versions;
create policy risk_content_versions_admin on public.risk_content_versions
  for all using (public.risk_is_admin()) with check (public.risk_is_admin());

drop policy if exists risk_media_admin on public.risk_media;
create policy risk_media_admin on public.risk_media
  for all using (public.risk_is_admin()) with check (public.risk_is_admin());

-- 9-3. 사용자 본인 데이터
drop policy if exists risk_learning_state_own on public.risk_learning_state;
create policy risk_learning_state_own on public.risk_learning_state
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists risk_learning_state_admin_read on public.risk_learning_state;
create policy risk_learning_state_admin_read on public.risk_learning_state
  for select using (public.risk_is_admin());

drop policy if exists risk_attempts_own on public.risk_attempts;
create policy risk_attempts_own on public.risk_attempts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists risk_attempts_admin_read on public.risk_attempts;
create policy risk_attempts_admin_read on public.risk_attempts
  for select using (public.risk_is_admin());

drop policy if exists risk_submissions_own on public.risk_submissions;
create policy risk_submissions_own on public.risk_submissions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists risk_submissions_admin_read on public.risk_submissions;
create policy risk_submissions_admin_read on public.risk_submissions
  for select using (public.risk_is_admin());

drop policy if exists risk_reviews_own_read on public.risk_reviews;
create policy risk_reviews_own_read on public.risk_reviews
  for select using (
    exists (select 1 from public.risk_submissions s
             where s.id = risk_reviews.submission_id and s.user_id = auth.uid())
  );

drop policy if exists risk_reviews_admin on public.risk_reviews;
create policy risk_reviews_admin on public.risk_reviews
  for all using (public.risk_is_admin()) with check (public.risk_is_admin());

drop policy if exists risk_assessments_own on public.risk_assessments;
create policy risk_assessments_own on public.risk_assessments
  for select using (auth.uid() = user_id);

drop policy if exists risk_assessments_admin on public.risk_assessments;
create policy risk_assessments_admin on public.risk_assessments
  for all using (public.risk_is_admin()) with check (public.risk_is_admin());

drop policy if exists risk_remediation_own_read on public.risk_remediation;
create policy risk_remediation_own_read on public.risk_remediation
  for select using (auth.uid() = user_id);

drop policy if exists risk_remediation_admin on public.risk_remediation;
create policy risk_remediation_admin on public.risk_remediation
  for all using (public.risk_is_admin()) with check (public.risk_is_admin());

drop policy if exists risk_media_submission_own on public.risk_media;
create policy risk_media_submission_own on public.risk_media
  for all using (scope = 'submission' and auth.uid() = owner_user_id)
  with check (scope = 'submission' and auth.uid() = owner_user_id);

-- 9-4. 감사 로그 — 관리자만 읽기, 쓰기는 risk_log/risk_publish_version(security definer)
drop policy if exists risk_audit_logs_admin_read on public.risk_audit_logs;
create policy risk_audit_logs_admin_read on public.risk_audit_logs
  for select using (public.risk_is_admin());

-- ============================================================================
-- 10. 권한(GRANT)
-- ============================================================================
grant select on public.risk_legal_refs, public.risk_lessons, public.risk_questions,
  public.risk_answers, public.risk_content_versions, public.risk_media to anon, authenticated;

grant select, insert, update, delete on public.risk_learning_state to authenticated;
grant select, insert, update on public.risk_attempts to authenticated;
grant select, insert, update, delete on public.risk_submissions to authenticated;
grant select on public.risk_reviews to authenticated;
grant select on public.risk_assessments, public.risk_remediation to authenticated;
grant select, insert, update, delete on public.risk_media to authenticated;

-- 관리자 화면은 서버 함수(/api/risk-admin, service role)에서 처리하므로
-- 브라우저(authenticated)에 콘텐츠 테이블 쓰기 권한을 주지 않는다.
revoke insert, update, delete on public.risk_legal_refs from anon, authenticated;
revoke insert, update, delete on public.risk_lessons from anon, authenticated;
revoke insert, update, delete on public.risk_questions from anon, authenticated;
revoke insert, update, delete on public.risk_answers from anon, authenticated;
revoke insert, update, delete on public.risk_content_versions from anon, authenticated;

-- ============================================================================
-- 11. 시드 — 4개 과정 + 20개 모듈 (기존 41과정·322모듈과 공존)
--     id 규칙: 과정 risk-a~risk-d, 모듈 risk-a01~risk-d03
--     hse_edu_modules.id 는 기존 'hire8-m01' 등과 겹치지 않는다.
--     본문 파일: data/risk/modules/{id 소문자}.json
-- ============================================================================
insert into public.hse_edu_courses
  (id, title, subtitle, hours, minutes, audience, legal_basis, legal_short, summary, notice, sort_order, is_active)
values
  ('risk-a', 'A. 위험성평가 기초 및 법적 제도', '법령과 위험성평가 기본', 5.00, 300,
   '전 직원·현장 근로자·관리감독자',
   '산업안전보건법 제36조, 시행규칙 제37조~제37조의4, 고용노동부고시 제2026-73호',
   '산안법 §36 · 규칙 §37~§37의4 · 고시 제2026-73호',
   '위험성평가의 개념, 법적 의무, 실시 시기, 조직과 역할, 요인 분류, 전체 절차를 조문과 사례로 익힙니다.',
   'HSE-Hub 자체 교육 · 법정 교육기관 위탁 아님', 501, true),
  ('risk-b', 'B. 위험성평가 실무기법', '위험성평가 수행기법', 6.83, 410,
   '관리감독자·작업반장·생산·정비 담당자',
   '고용노동부고시 제2026-73호 제9조~제12조, 산업안전보건법 제36조',
   '고시 제2026-73호 §9~§12',
   'KRAS·체크리스트, 빈도·강도법, 3단계 판단법, One Point Sheet, JSA, 평가서 작성과 개선관리를 워크시트로 익힙니다.',
   'HSE-Hub 자체 교육 · 법정 교육기관 위탁 아님', 502, true),
  ('risk-c', 'C. 전문 분야별 위험성평가', '공정·설비·보건·도급', 7.17, 430,
   'HSE·공정기술·설비기술·전문 평가자',
   '산업안전보건법 제63조~제66조, 고용노동부고시 제2026-73호 제12조',
   '산안법 §63~§66 · 고시 제2026-73호',
   'PHA·HAZOP, FMEA·What-if, 화학물질 노출, 도급·동시작업, MOC·Bow-tie를 워크시트로 익힙니다. 전문 검토 권장.',
   'HSE-Hub 자체 교육 · 전문 검토 권장(자체 이수 확인용)', 503, true),
  ('risk-d', 'D. 종합 실무 및 역량 검증', '현장 평가 및 실무 검증', 3.50, 210,
   '전 과정 수강자',
   '산업안전보건법 제36조, 고용노동부고시 제2026-73호, 개발명세서 9장 배점',
   '산안법 §36 · 고시 제2026-73호',
   '사진·동영상 위험요인 분석, 실제 위험성평가서 작성, 100점 종합시험으로 실무역량을 검증합니다.',
   'HSE-Hub 자체 교육 · 법정 자격 아님', 504, true)
on conflict (id) do update set
  title = excluded.title, subtitle = excluded.subtitle, hours = excluded.hours, minutes = excluded.minutes,
  audience = excluded.audience, legal_basis = excluded.legal_basis, legal_short = excluded.legal_short,
  summary = excluded.summary, notice = excluded.notice, sort_order = excluded.sort_order,
  is_active = excluded.is_active, updated_at = now();

insert into public.hse_edu_modules (id, course_id, module_no, title, minutes, goal, content)
values
  ('risk-a01','risk-a',1,'위험성평가의 개념과 산업재해 예방 원리',40,'위험원·위험한 상황·사건·결과를 구분해 4단 명세로 쓸 수 있다','{"source":"data/risk/modules/a-01.json","level":"Basic","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-a02','risk-a',2,'산업안전보건법 및 위험성평가 법적 의무',60,'조문을 근거로 사업주 의무와 근로자 권리를 설명하고, 가상 사업장의 위반을 찾아낼 수 있다','{"source":"data/risk/modules/a-02.json","level":"Basic","status":"pilot","slides":23,"legal_basis_date":"2026-12-12","review_status":"draft"}'::jsonb),
  ('risk-a03','risk-a',3,'최초·정기·수시·상시평가',50,'상황을 보고 어느 평가인지, 언제까지 해야 하는지 판단할 수 있다','{"source":"data/risk/modules/a-03.json","level":"Basic","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-a04','risk-a',4,'위험성평가 조직 및 책임과 역할',40,'역할별 책임(RACI)을 배치하고 회의에서 말할 수 있다','{"source":"data/risk/modules/a-04.json","level":"Basic","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-a05','risk-a',5,'유해·위험요인 분류 및 발굴',60,'12분류 틀로 현장 사진에서 요인을 빠뜨리지 않고 발굴할 수 있다','{"source":"data/risk/modules/a-05.json","level":"Basic","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-a06','risk-a',6,'위험성평가 전체 절차와 문서관리',50,'절차 9단계를 세우고 기록에 반드시 들어갈 항목을 갖춰 관리할 수 있다','{"source":"data/risk/modules/a-06.json","level":"Basic","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-b01','risk-b',1,'KRAS 및 체크리스트법',60,'체크리스트를 직접 만들어 적합/부적합/해당없음과 근거를 기록할 수 있다','{"source":"data/risk/modules/b-01.json","level":"Practitioner","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-b02','risk-b',2,'빈도·강도법 및 위험성 3단계 판단법',70,'자체 기준표를 만들고 위험도를 계산해 상/중/하로 판정할 수 있다','{"source":"data/risk/modules/b-02.json","level":"Practitioner","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-b03','risk-b',3,'핵심요인 기술법과 평가방법 선택',50,'상황에 맞는 기법을 고르고 선택 이유와 한계를 설명할 수 있다','{"source":"data/risk/modules/b-03.json","level":"Practitioner","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-b04','risk-b',4,'위험성 감소대책 및 잔여위험',70,'대책을 위계에 맞게 배치하고 보호구만으로 끝난 대책을 고쳐 쓸 수 있다','{"source":"data/risk/modules/b-04.json","level":"Practitioner","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-b05','risk-b',5,'JSA 및 작업단계별 위험성평가',90,'실제 작업 1건의 JSA를 표준 양식으로 완성할 수 있다','{"source":"data/risk/modules/b-05.json","level":"Practitioner","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-b06','risk-b',6,'평가서 작성·검토·개선관리',70,'평가서에서 오류를 찾아 고치고 담당자·기한·확인까지 붙일 수 있다','{"source":"data/risk/modules/b-06.json","level":"Practitioner","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-c01','risk-c',1,'공정 위험성평가(PHA, HAZOP)',90,'노드를 나누고 Guide Word로 편차·원인·결과·보호장치·권고를 쓸 수 있다','{"source":"data/risk/modules/c-01.json","level":"Advanced","status":"planned","review":"전문 검토 권장","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-c02','risk-c',2,'설비 위험성평가(FMEA, What-if)',80,'설비 1종의 FMEA를 작성하고 RPN을 법정 위험도와 혼동하지 않고 해석할 수 있다','{"source":"data/risk/modules/c-02.json","level":"Advanced","status":"planned","review":"전문 검토 권장","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-c03','risk-c',3,'화학물질 및 산업보건 위험성평가',90,'노출 시나리오를 쓰고 별도 법정 의무(측정·특수건강진단)를 구분할 수 있다','{"source":"data/risk/modules/c-03.json","level":"Advanced","status":"planned","review":"전문 검토 권장","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-c04','risk-c',4,'도급·동시작업·작업허가 위험성평가',80,'동시작업 시나리오에서 간섭 위험과 격리·허가 조치를 판단할 수 있다','{"source":"data/risk/modules/c-04.json","level":"Advanced","status":"planned","review":"전문 검토 권장","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-c05','risk-c',5,'변경관리·비상상황·중대위험 분석',90,'변경 1건의 MOC 검토서와 Bow-tie 1장을 완성할 수 있다','{"source":"data/risk/modules/c-05.json","level":"Advanced","status":"planned","review":"전문 검토 권장","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-d01','risk-d',1,'현장 사진·동영상 위험요인 분석',60,'사진·영상에서 요인 5개 이상을 찾아 시나리오·대책으로 연결하고 미확인을 구분할 수 있다','{"source":"data/risk/modules/d-01.json","level":"Basic","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-d02','risk-d',2,'실제 위험성평가서 작성',90,'실제 사례 1건의 위험성평가서를 처음부터 끝까지 완성할 수 있다','{"source":"data/risk/modules/d-02.json","level":"Basic","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb),
  ('risk-d03','risk-d',3,'종합시험 및 평가서 검증',60,'100점 기준에서 80점 이상과 핵심항목 최소기준을 통과할 수 있다','{"source":"data/risk/modules/d-03.json","level":"Basic","status":"planned","legal_basis_date":"2026-12-12"}'::jsonb)
on conflict (id) do update set
  course_id = excluded.course_id, module_no = excluded.module_no, title = excluded.title,
  minutes = excluded.minutes, goal = excluded.goal, content = excluded.content;

-- ============================================================================
-- 12. 적용 후 검증 (SQL Editor 에서 실행해 결과를 확인)
-- ============================================================================
-- 12-1. 과정·모듈 시드 확인 (4 / 20 이어야 함)
--   select count(*) as risk_courses from public.hse_edu_courses where id like 'risk-%';
--   select count(*) as risk_modules from public.hse_edu_modules where id like 'risk-%';
--
-- 12-2. 기존 과정이 그대로인지 확인 (실행 전 값과 같아야 함)
--   select count(*) as all_courses from public.hse_edu_courses;
--   select count(*) as all_modules from public.hse_edu_modules;
--
-- 12-3. RLS 정책 확인 (신규 테이블 13개에 정책이 붙었는지)
--   select tablename, policyname, cmd from pg_policies
--    where tablename like 'risk_%' order by tablename, policyname;
--
-- 12-4. 비로그인(anon)이 사용자 데이터를 못 보는지 — 0행이어야 함
--   set role anon;
--   select count(*) from public.risk_submissions;   -- RLS 로 0
--   reset role;
--
-- 12-5. 진도·수료증 재사용 확인 (로그인 사용자로)
--   insert into public.hse_edu_progress (user_id, course_id, module_id, quiz_score)
--   values (auth.uid(), 'risk-a', 'risk-a02', 4)
--   on conflict (user_id, module_id) do update set quiz_score = excluded.quiz_score;
--   select * from public.hse_edu_progress where module_id = 'risk-a02';
--
-- 12-6. 콘텐츠 버전 발행 테스트 (관리자 계정으로)
--   select public.risk_publish_version('A-02','1.0.0','{"id":"A-02"}'::jsonb,'2026-12-12'::date,
--          '{"osh":"2026-06-01","rule":"2026-06-01","notice":"2026-11-04"}'::jsonb,'2단계 시범 발행');
-- ============================================================================
