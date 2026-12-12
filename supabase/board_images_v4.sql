-- =====================================================================
-- HSE-Hub 게시판 v4 — 게시글 수정 + 사진(이미지) 첨부
--  * hse_posts.image_urls jsonb  (공개 URL 배열)
--  * 글 수정 RPC update_hse_post  (작성자·관리자·게스트 비밀번호)
--  * Storage 버킷 board-images (공개 읽기, 로그인 + member/admin/super_admin 만 업로드)
-- =====================================================================

-- 1) 컬럼
alter table public.hse_posts
  add column if not exists image_urls jsonb not null default '[]'::jsonb;

-- 2) 공개 뷰 (image_urls 포함)
drop view if exists public.hse_posts_public;
create view public.hse_posts_public as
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

grant select on public.hse_posts_public to anon, authenticated;

-- 3) 게스트 자유게시판 글쓰기 (이미지 포함)
drop function if exists public.create_hse_free_post(text, text, text, text, text);
create or replace function public.create_hse_free_post(
  p_title       text,
  p_content     text,
  p_author_name text,
  p_author_role text,
  p_password    text,
  p_image_urls  jsonb default '[]'::jsonb
) returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
begin
  if length(coalesce(btrim(p_title), '')) < 2 then
    raise exception '제목을 2자 이상 입력해 주세요.';
  end if;
  if length(coalesce(btrim(p_content), '')) < 1 then
    raise exception '내용을 입력해 주세요.';
  end if;
  if length(coalesce(btrim(p_author_name), '')) < 1 then
    raise exception '닉네임을 입력해 주세요.';
  end if;
  if p_password is null or length(p_password) < 4 then
    raise exception '삭제 비밀번호는 4자 이상 입력해 주세요.';
  end if;

  insert into public.hse_posts (user_id, category, is_notice, title, content,
                                author_name, author_role, password_hash, image_urls)
  values (null, 'free', false,
          left(btrim(p_title), 200),
          left(p_content, 20000),
          left(btrim(p_author_name), 40),
          nullif(btrim(coalesce(p_author_role, '')), ''),
          crypt(p_password, gen_salt('bf')),
          coalesce(p_image_urls, '[]'::jsonb))
  returning id into v_id;

  return v_id;
end;
$$;
grant execute on function public.create_hse_free_post(text, text, text, text, text, jsonb) to anon, authenticated;

-- 4) 관리자 공지 작성 (이미지 포함)
drop function if exists public.create_hse_notice(text, text, text, text, text);
create or replace function public.create_hse_notice(
  p_title       text,
  p_content     text,
  p_author_name text,
  p_author_role text,
  p_admin_code  text,
  p_image_urls  jsonb default '[]'::jsonb
) returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
begin
  if not (public.hse_admin_code_ok(p_admin_code) or public.hse_is_admin()) then
    raise exception '관리자 코드가 올바르지 않습니다.';
  end if;
  if length(coalesce(btrim(p_title), '')) < 2 then
    raise exception '제목을 2자 이상 입력해 주세요.';
  end if;
  if length(coalesce(btrim(p_content), '')) < 2 then
    raise exception '내용을 입력해 주세요.';
  end if;
  if length(coalesce(btrim(p_author_name), '')) < 1 then
    raise exception '닉네임을 입력해 주세요.';
  end if;

  insert into public.hse_posts (user_id, category, is_notice, title, content,
                                author_name, author_role, image_urls)
  values (auth.uid(), 'notice', true,
          left(btrim(p_title), 200),
          left(p_content, 20000),
          left(btrim(p_author_name), 40),
          nullif(btrim(coalesce(p_author_role, '')), ''),
          coalesce(p_image_urls, '[]'::jsonb))
  returning id into v_id;

  return v_id;
end;
$$;
grant execute on function public.create_hse_notice(text, text, text, text, text, jsonb) to anon, authenticated;

-- 5) 글 수정 RPC (작성자·관리자·게스트 비밀번호)
create or replace function public.update_hse_post(
  p_post_id    uuid,
  p_title      text,
  p_content    text,
  p_category   text,
  p_image_urls jsonb default '[]'::jsonb,
  p_password   text default null
) returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_post  public.hse_posts%rowtype;
  v_admin boolean := public.hse_is_admin();
begin
  select * into v_post from public.hse_posts where id = p_post_id;
  if not found then
    raise exception '게시글을 찾을 수 없습니다.';
  end if;

  if v_post.category = 'notice' then
    if not (v_admin or public.hse_admin_code_ok(p_password)) then
      raise exception '공지·칼럼은 관리자만 수정할 수 있습니다.';
    end if;
  elsif auth.uid() is not null and v_post.user_id = auth.uid() then
    null; -- 작성자 본인
  elsif v_post.password_hash is not null and p_password is not null
        and v_post.password_hash = crypt(p_password, v_post.password_hash) then
    null; -- 게스트 비밀번호 일치
  elsif v_admin then
    null; -- 관리자
  else
    raise exception '수정 권한이 없습니다. 본인 글 또는 관리자만 수정할 수 있습니다.';
  end if;

  update public.hse_posts
     set title      = left(btrim(p_title), 200),
         content    = left(p_content, 20000),
         category   = case when v_post.category = 'notice' then 'notice'
                           else coalesce(nullif(btrim(p_category), ''), v_post.category) end,
         is_notice  = (v_post.category = 'notice'),
         image_urls = coalesce(p_image_urls, image_urls)
   where id = p_post_id;

  return true;
end;
$$;
grant execute on function public.update_hse_post(uuid, text, text, text, jsonb, text) to anon, authenticated;

-- 6) Storage 버킷 + 정책
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('board-images', 'board-images', true, 5242880,
        array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update
  set public = true,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

drop policy if exists "board_images_read" on storage.objects;
create policy "board_images_read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'board-images'
    and owner = auth.uid()
  );

-- 역할 확인 함수: member/admin/super_admin 만 업로드 허용 (2026-12-12 보강, 07_board_images_insert_role_policy.sql)
--   SECURITY DEFINER + search_path 고정, PUBLIC·anon 실행 금지, authenticated 만 실행 가능
create or replace function public.hse_can_write_board_storage()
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
revoke all on function public.hse_can_write_board_storage() from public;
revoke all on function public.hse_can_write_board_storage() from anon;
grant execute on function public.hse_can_write_board_storage() to authenticated;

drop policy if exists "board_images_insert" on storage.objects;
create policy "board_images_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'board-images'
    and (storage.foldername(name))[1] = 'posts'
    and array_length(string_to_array(name, '/'), 1) >= 2
    and owner = auth.uid()
    and public.hse_can_write_board_storage()
  );

drop policy if exists "board_images_delete" on storage.objects;
create policy "board_images_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'board-images' and owner = auth.uid());

-- 위 세 정책은 2026-12-12 운영 DB 실측값(pg_policies)과 동일하게 맞춘 것이다.
--   · read  : 비회원(anon) 목록 조회 차단, 로그인 사용자는 자기 파일만 (06_board_images_read_restrict.sql)
--   · insert: 로그인 사용자 · posts/ 아래 2단계 이상 경로 · 본인 소유 · **member/admin/super_admin 역할만**
--             (2026-12-12 역할 보강. pending·suspended·프로필 없음은 서버에서 거부)
--   · delete: 로그인 사용자 · 본인 소유
--   · 버킷이 public=true 이므로 공개 URL 이미지 표시는 정책과 무관하게 동작한다.
--   · UPDATE 정책은 없다(운영 DB 실측과 동일).
