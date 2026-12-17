-- =====================================================================
-- HSE-Hub 코어 스키마 ① — 테이블 · 뷰 · RLS 활성화 · 테이블/뷰 권한
--   2026-12-18 · Supabase 프로젝트 brvimcswnwizbmipukpe (public schema)
--   작성 근거: 운영 DB 읽기 전용 메타데이터(information_schema, pg_catalog) 대조
--              (데이터 행은 조회하지 않았음)
--
--   이 파일에 담은 누락 객체
--     · 테이블  : hse_config, hse_posts, hse_comments, chem_reports
--     · 뷰      : hse_posts_public, hse_comments_public
--     · 인덱스  : 위 테이블의 인덱스(운영 DB와 동일 이름)
--     · RLS 활성화 및 테이블/뷰 권한(GRANT/REVOKE)
--
--   보안상 담지 않은 것
--     · hse_config 의 데이터(관리자 이메일 목록·관리자 코드 해시)와 실제 기본값
--     · 모든 테이블의 데이터 행, 개인 이메일, 사용자 정보
--
--   안전 구문: IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS.
--   운영 DB에 다시 실행해도 기존 데이터와 객체를 바꾸지 않는다.
--   (정책과 게시판 RPC 함수는 schema-core-board-functions.sql 에 따로 있다.)
--
--   적용 순서(전체 재구축 시)
--     1) site_settings.sql
--     2) schema-core-tables.sql          ← 이 파일
--     3) member_roles.sql
--     4) schema-core-board-functions.sql
--     5) board_images_v4.sql
--     6) p0-3-admin-rpc-lock.sql
--     7) jsa_documents.sql → jsa_phase5_workflow.sql → jsa_eval_profiles.sql
--     8) edu_lms.sql → risk_academy.sql
--   자세한 설명과 파일별 역할은 supabase/README.md 참고.
-- =====================================================================


-- ---------------------------------------------------------------- §1. hse_config
--   사이트 소유자(최고 관리자) 이메일 목록과 관리자 코드 해시를 보관하는 1행 테이블.
--   · 운영 DB에는 id=1 행 1개가 있고, admin_emails 에 관리자 이메일 배열,
--     admin_code_hash 에 bcrypt 해시가 들어 있다.
--   · 개인정보·비밀값이므로 이 파일에는 실제 값·기본값·시드 INSERT 를 넣지 않는다.
--     새 환경에서는 Supabase SQL Editor 등으로 별도 입력한다.
--   · RLS 활성화 + 정책 없음 → anon/authenticated 직접 접근 불가(정의자 함수 내부에서만 사용).
create table if not exists public.hse_config (
  id              integer primary key default 1,
  admin_emails    text[] not null,
  admin_code_hash text not null,
  created_at      timestamptz not null default now(),
  constraint hse_config_single_row check (id = 1)
);

alter table public.hse_config enable row level security;
revoke all on table public.hse_config from public;
revoke all on table public.hse_config from anon, authenticated;


-- ---------------------------------------------------------------- §2. hse_posts
--   게시판 글. 노출은 hse_posts_public 뷰로 하고, 원본 테이블 직접 SELECT 권한은 주지 않는다.
--   (운영 DB ACL: postgres·service_role 전체 / authenticated = INSERT, DELETE 만)
create table if not exists public.hse_posts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid default auth.uid() references auth.users (id) on delete set null,
  category      text not null
                constraint hse_posts_category_check
                check (category in ('notice', 'qna', 'free', 'case')),
  is_notice     boolean not null default false,
  title         text not null,
  content       text not null,
  author_name   text not null,
  author_role   text,
  password_hash text,
  views         integer not null default 0,
  created_at    timestamptz not null default now(),
  image_urls    jsonb not null default '[]'::jsonb
);

create index if not exists hse_posts_category_idx on public.hse_posts (category);
create index if not exists hse_posts_created_idx  on public.hse_posts (created_at desc);
create index if not exists hse_posts_user_idx     on public.hse_posts (user_id);

alter table public.hse_posts enable row level security;
revoke all on table public.hse_posts from public;
revoke all on table public.hse_posts from anon, authenticated;
grant insert, delete on table public.hse_posts to authenticated;


-- ---------------------------------------------------------------- §3. hse_comments
--   게시글 댓글. 노출은 hse_comments_public 뷰로 한다.
--   (운영 DB ACL: postgres·service_role 전체 / authenticated = INSERT, DELETE 만)
create table if not exists public.hse_comments (
  id            uuid primary key default gen_random_uuid(),
  post_id       uuid not null references public.hse_posts (id) on delete cascade,
  user_id       uuid default auth.uid() references auth.users (id) on delete set null,
  author_name   text not null,
  is_admin      boolean not null default false,
  content       text not null,
  password_hash text,
  created_at    timestamptz not null default now()
);

create index if not exists hse_comments_post_idx on public.hse_comments (post_id, created_at);
create index if not exists hse_comments_user_idx on public.hse_comments (user_id);

alter table public.hse_comments enable row level security;
revoke all on table public.hse_comments from public;
revoke all on table public.hse_comments from anon, authenticated;
grant insert, delete on table public.hse_comments to authenticated;


-- ---------------------------------------------------------------- §4. chem_reports
--   화학물질 규제 비교 이력(로그인 사용자 본인 것만). 운영 DB ACL 은 authenticated 에
--   전체 테이블 권한(arwdDxtm)이 있다 — 이 파일도 실측과 똑같이 맞춘다.
--   ※ 보안 메모: RLS 는 행 단위 SELECT/INSERT/UPDATE/DELETE 만 제한하고 TRUNCATE 등은
--      막지 않는다. 후속 하드닝(권한 축소) 검토 대상 — supabase/README.md 참고.
create table if not exists public.chem_reports (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null,
  input_type  text not null default 'text'
              constraint chem_reports_input_type_check
              check (input_type in ('text', 'msds')),
  query_items jsonb not null default '[]'::jsonb,
  results     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists chem_reports_user_created_idx
  on public.chem_reports (user_id, created_at desc);

alter table public.chem_reports enable row level security;
revoke all on table public.chem_reports from public;
revoke all on table public.chem_reports from anon, authenticated;
grant all on table public.chem_reports to authenticated;


-- ---------------------------------------------------------------- §5. 공개 뷰
--   운영 DB 실측 정의 그대로. 뷰 소유자(postgres) 권한으로 원본 테이블을 읽으므로
--   anon/authenticated 에게는 뷰의 안전한 컬럼만 보인다(password_hash·user_id 제외).
--   · hse_posts_public  : board_images_v4.sql 에도 같은 정의가 있다(새 파일이 정본).
--   · hse_comments_public : 저장소에 없던 누락 뷰.
create or replace view public.hse_posts_public as
select p.id,
       p.category,
       p.is_notice,
       p.title,
       p.content,
       p.author_name,
       p.author_role,
       p.views,
       p.created_at,
       (p.user_id is null) as is_guest,
       (p.password_hash is not null) as has_guest_password,
       coalesce(p.user_id = auth.uid(), false) as is_mine,
       (select count(*)::int from public.hse_comments c where c.post_id = p.id) as comment_count,
       coalesce(p.image_urls, '[]'::jsonb) as image_urls
  from public.hse_posts p;

create or replace view public.hse_comments_public as
select c.id,
       c.post_id,
       c.author_name,
       c.is_admin,
       c.content,
       c.created_at,
       (c.user_id is null) as is_guest,
       coalesce(c.user_id = auth.uid(), false) as is_mine
  from public.hse_comments c;

revoke all on table public.hse_posts_public from public;
revoke all on table public.hse_posts_public from anon, authenticated;
grant select on table public.hse_posts_public to anon, authenticated;

revoke all on table public.hse_comments_public from public;
revoke all on table public.hse_comments_public from anon, authenticated;
grant select on table public.hse_comments_public to anon, authenticated;


-- ---------------------------------------------------------------- §6. 참고 — 이 파일에 없는 코어 함수(시그니처만)
--   hse_admin_code_ok(p_code text) returns boolean
--     · state: sql · stable · security definer · search_path = public, extensions
--     · ACL  : postgres, service_role 만 실행(anon/authenticated/public 회수됨, p0-3)
--     · 관리자 코드 검증(해시 비교) 내부 구현은 보안상 저장소에 옮기지 않는다.
--       → CREATE OR REPLACE 문을 이 파일에 두지 않는다(운영 DB 기존 함수를 덮어쓰지 않도록).
--   hse_my_role() · hse_is_admin() · hse_can_post() · hse_is_owner(uuid, text)
--     · member_roles.sql 정의가 운영 DB와 일치함을 확인(md5).
--   create_hse_free_post · create_hse_notice · update_hse_post
--     · board_images_v4.sql 정의가 운영 DB와 의미상 같음(공백·줄바꿈만 다름).
