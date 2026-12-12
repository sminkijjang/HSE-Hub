-- =====================================================================
-- 07. board-images Storage INSERT 역할(RLS) 보강 — 롤백
--   2026-12-12
--
--  이 파일을 실행하면 2026-12-12 적용 이전 상태로 정확히 돌아간다.
--    · board_images_insert 정책: 역할 조건 제거 (로그인 사용자 + posts/ + 2단계 + owner)
--    · public.hse_can_write_board_storage() 함수 삭제
--    · read / delete 정책은 건드리지 않는다 (보강 전후 동일)
--  나머지 정책의 적용 전 원문은
--    supabase/07_board_images_insert_role_backup_20261212.sql 참고.
-- =====================================================================
begin;

-- 1) INSERT 정책을 보강 전 정의로 되돌린다 (조건 4개, 역할 조건 없음)
drop policy if exists "board_images_insert" on storage.objects;
create policy "board_images_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'board-images'
    and (storage.foldername(name))[1] = 'posts'
    and array_length(string_to_array(name, '/'), 1) >= 2
    and owner = auth.uid()
  );

-- 2) 역할 확인 함수 삭제
drop function if exists public.hse_can_write_board_storage();

commit;

-- 확인: 정책 3개(read/insert/delete)와 함수 0건이면 롤백 완료
select policyname, cmd, roles::text as roles, qual, with_check
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
   and policyname like 'board_images%'
 order by policyname;

select count(*) as role_function_count
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'hse_can_write_board_storage';
