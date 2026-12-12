-- =====================================================================
-- 07. board-images Storage INSERT 정책 — 역할(RLS) 보강
--   2026-12-12 · HSE-Hub 운영 DB(brvimcswnwizbmipukpe)
--
--  무엇을 바꾸나
--    지금은 "로그인 사용자면 누구나" 사진을 올릴 수 있다(정책에 역할 조건 없음).
--    클라이언트(board.js canWrite())는 승인 대기·정지 회원의 업로드를 막지만,
--    서버(Storage RLS)는 막지 않으므로 API를 직접 호출하면 우회할 수 있다.
--    → INSERT 정책에 "member_profiles.role 이 member/admin/super_admin 인가"를 더한다.
--
--  바뀌지 않는 것
--    · board_images_read  : 로그인 사용자 + 본인 소유 (그대로)
--    · board_images_delete: 로그인 사용자 + 본인 소유 (그대로)
--    · 비회원(anon) 업로드 차단, 비회원 목록 조회 차단 (그대로)
--    · 버킷 public = true → 공개 URL 이미지 표시는 정책과 무관하게 그대로 동작
--    · posts/ 아래 2단계 이상 경로 · owner = auth.uid() 조건 (그대로)
--
--  적용 전 백업 : supabase/07_board_images_insert_role_backup_20261212.sql
--  되돌리기     : supabase/07_board_images_insert_role_rollback.sql
-- =====================================================================
begin;

-- ---------------------------------------------------------------- 1) 역할 확인 함수
--   · SECURITY DEFINER + search_path 고정 : 호출자(authenticated)가 member_profiles 를
--     직접 읽을 권한이 없어도 함수 안에서만 안전하게 조회한다.
--   · 행이 없거나 role 이 NULL/pending/suspended 면 false (클라이언트 canWrite() 와 같은 기준).
--   · hse_can_post() 는 재사용하지 않는다 — 그 함수는 member_profiles 행이 없으면
--     'member' 로 간주해 true 를 돌려주므로, "미등록 계정 거부" 요구를 만족하지 못한다.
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

-- 실행 권한: PUBLIC·anon 금지, 로그인 사용자만 (비회원은 정책 평가 자체가 없다)
revoke all on function public.hse_can_write_board_storage() from public;
revoke all on function public.hse_can_write_board_storage() from anon;
grant execute on function public.hse_can_write_board_storage() to authenticated;

-- ---------------------------------------------------------------- 2) INSERT 정책
--   기존 조건 4개는 글자 그대로 유지하고, 마지막에 역할 조건만 더한다.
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

commit;

-- ---------------------------------------------------------------- 3) 적용 확인
select policyname, cmd, roles::text as roles, qual, with_check
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
   and policyname like 'board_images%'
 order by policyname;

select p.proname,
       p.prosecdef                as security_definer,
       p.proconfig                as proconfig,
       has_function_privilege('anon', p.oid, 'execute')          as anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_can_execute
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname = 'hse_can_write_board_storage';
