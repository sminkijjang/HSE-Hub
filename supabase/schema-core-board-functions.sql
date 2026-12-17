-- =====================================================================
-- HSE-Hub 코어 스키마 ② — 게시판 RPC(누락분) · 게시판/화학 이력 RLS 정책
--   2026-12-18 · Supabase 프로젝트 brvimcswnwizbmipukpe (public schema)
--   작성 근거: 운영 DB 읽기 전용 메타데이터(pg_proc, pg_policies) 대조
--              (데이터 행은 조회하지 않았음)
--
--   이 파일은 member_roles.sql 다음에 실행한다.
--     · 정책이 public.hse_is_admin(), public.hse_can_post() 를 참조한다.
--     · 함수가 public.hse_admin_code_ok(text) 를 참조한다(hse_admin_code_ok 자체는
--       보안상 저장소에 두지 않는다 — 아래 §1 주석 참고).
--
--   담은 누락 객체
--     · 함수  : create_hse_free_comment, delete_hse_comment, delete_hse_post,
--               increment_hse_post_views
--     · 정책  : hse_posts_select, hse_posts_insert, hse_posts_delete,
--               hse_comments_select, hse_comments_insert, hse_comments_delete,
--               chem_reports_all
--   ※ hse_posts_insert · hse_comments_insert 는 member_roles.sql 에도 있다(같은 조건).
--     이 파일이 정본으로서 DROP POLICY IF EXISTS → CREATE POLICY 로 다시 맞춘다.
--
--   안전 구문: CREATE OR REPLACE / DROP ... IF EXISTS. 데이터는 바꾸지 않는다.
-- =====================================================================


-- ---------------------------------------------------------------- §1. 보안상 저장소에 두지 않는 함수(참고)
--   public.hse_admin_code_ok(p_code text) returns boolean
--     · state: sql · stable · security definer · search_path = public, extensions
--     · ACL  : postgres, service_role 만 실행 (anon/authenticated/public 회수 — p0-3)
--     · 관리자 코드 해시 비교 내부 구현은 시그니처만 문서화하고 구현은 옮기지 않는다.
--     · 이 파일에는 CREATE/REPLACE 문을 두지 않는다(운영 DB 기존 함수를 덮어쓰지 않도록).
--       새 환경 구축 시에는 Supabase SQL Editor에서 별도 보안 절차로 설정한다.


-- ---------------------------------------------------------------- §2. 게시판 RPC — 누락 함수 4개
--   운영 DB 정의(pg_get_functiondef)와 같은 로직. 줄바꿈만 LF로 정리했다.

-- 자유게시판 게스트 댓글 작성 (자유게시판 글에만 허용)
create or replace function public.create_hse_free_comment(
  p_post_id     uuid,
  p_author_name text,
  p_content     text,
  p_password    text
) returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id       uuid;
  v_category text;
begin
  select category into v_category from public.hse_posts where id = p_post_id;
  if not found then
    raise exception '게시글을 찾을 수 없습니다.';
  end if;
  if v_category <> 'free' then
    raise exception '자유게시판 글에만 게스트 댓글을 쓸 수 있습니다. 로그인 후 댓글을 남겨 주세요.';
  end if;
  if length(coalesce(btrim(p_author_name), '')) < 1 then
    raise exception '닉네임을 입력해 주세요.';
  end if;
  if length(coalesce(btrim(p_content), '')) < 1 then
    raise exception '댓글 내용을 입력해 주세요.';
  end if;
  if p_password is null or length(p_password) < 4 then
    raise exception '댓글 비밀번호는 4자 이상 입력해 주세요.';
  end if;

  insert into public.hse_comments (post_id, user_id, author_name, is_admin, content, password_hash)
  values (p_post_id, null, left(btrim(p_author_name), 40), false,
          left(p_content, 5000), crypt(p_password, gen_salt('bf')))
  returning id into v_id;

  return v_id;
end;
$$;

grant execute on function public.create_hse_free_comment(uuid, text, text, text) to anon, authenticated;

-- 댓글 삭제 (게스트 비밀번호 일치 또는 관리자 코드)
create or replace function public.delete_hse_comment(
  p_comment_id uuid,
  p_password   text
) returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_ok   boolean := false;
begin
  select password_hash into v_hash from public.hse_comments where id = p_comment_id;
  if not found then
    raise exception '댓글을 찾을 수 없습니다.';
  end if;

  if p_password is not null and length(p_password) > 0 then
    if v_hash is not null then
      v_ok := (v_hash = crypt(p_password, v_hash));
    end if;
    if not v_ok then
      v_ok := public.hse_admin_code_ok(p_password);
    end if;
  end if;

  if not v_ok then
    raise exception '비밀번호가 일치하지 않습니다.';
  end if;

  delete from public.hse_comments where id = p_comment_id;
  return true;
end;
$$;

grant execute on function public.delete_hse_comment(uuid, text) to anon, authenticated;

-- 게시글 삭제 (게스트 비밀번호 일치 또는 관리자 코드)
create or replace function public.delete_hse_post(
  p_post_id  uuid,
  p_password text
) returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_ok   boolean := false;
begin
  select password_hash into v_hash from public.hse_posts where id = p_post_id;
  if not found then
    raise exception '게시글을 찾을 수 없습니다.';
  end if;

  if p_password is not null and length(p_password) > 0 then
    if v_hash is not null then
      v_ok := (v_hash = crypt(p_password, v_hash));
    end if;
    if not v_ok then
      v_ok := public.hse_admin_code_ok(p_password);
    end if;
  end if;

  if not v_ok then
    raise exception '비밀번호가 일치하지 않습니다.';
  end if;

  delete from public.hse_posts where id = p_post_id;
  return true;
end;
$$;

grant execute on function public.delete_hse_post(uuid, text) to anon, authenticated;

-- 조회수 증가
create or replace function public.increment_hse_post_views(p_post_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_views int;
begin
  update public.hse_posts
     set views = views + 1
   where id = p_post_id
  returning views into v_views;
  return coalesce(v_views, 0);
end;
$$;

grant execute on function public.increment_hse_post_views(uuid) to anon, authenticated;


-- ---------------------------------------------------------------- §3. RLS 정책 — hse_posts
drop policy if exists hse_posts_select on public.hse_posts;
create policy hse_posts_select on public.hse_posts
  for select to authenticated
  using (true);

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

drop policy if exists hse_posts_delete on public.hse_posts;
create policy hse_posts_delete on public.hse_posts
  for delete to authenticated
  using (user_id = auth.uid() or public.hse_is_admin());


-- ---------------------------------------------------------------- §4. RLS 정책 — hse_comments
drop policy if exists hse_comments_select on public.hse_comments;
create policy hse_comments_select on public.hse_comments
  for select to authenticated
  using (true);

drop policy if exists hse_comments_insert on public.hse_comments;
create policy hse_comments_insert on public.hse_comments
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and password_hash is null
    and (is_admin = false or public.hse_is_admin())
    and public.hse_can_post()
  );

drop policy if exists hse_comments_delete on public.hse_comments;
create policy hse_comments_delete on public.hse_comments
  for delete to authenticated
  using (user_id = auth.uid() or public.hse_is_admin());


-- ---------------------------------------------------------------- §5. RLS 정책 — chem_reports
--   로그인 사용자 본인 행만 조회·생성·수정·삭제.
drop policy if exists chem_reports_all on public.chem_reports;
create policy chem_reports_all on public.chem_reports
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
