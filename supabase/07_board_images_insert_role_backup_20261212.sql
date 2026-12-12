-- ============================================================
-- board-images Storage INSERT 정책 — 역할(RLS) 보강 **적용 전 백업**
--   2026-12-12 16:0x KST, 운영 Supabase(brvimcswnwizbmipukpe) SQL Editor 실측
--   · 이 파일은 역할(RLS) 보강 **이전** 상태를 기록한 재구성 SQL이다.
--
--   *** ⚠️ 경고: 지금 실행하면 역할 제한(hse_can_write_board_storage())이 해제됩니다.
--       되돌릴 때만 실행하고, 평소에는 절대 실행하지 마세요. ***
--
--   · 역할 제한을 적용한 뒤에는 이 파일을 실행하지 않는다. 그 상태에서는
--     07_board_images_insert_role_rollback.sql 로 되돌린다(정책 복원 + 함수 삭제).
--   · 이 파일만 실행하면 정책에서 역할 조건이 빠질 뿐 함수는 남으므로,
--     결과적으로 승인 대기·정지 회원도 Storage 에 업로드할 수 있게 된다.
-- ============================================================
-- 실측에 사용한 조회
--   select policyname, permissive, cmd, roles::text, qual, with_check
--     from pg_policies
--    where schemaname = 'storage' and tablename = 'objects'
--      and policyname like 'board_images%'
--    order by policyname;
--   → 3행: board_images_delete / board_images_insert / board_images_read
--   (UPDATE 정책은 없음 — board-images 객체의 수정은 허용하지 않는 현재 상태 그대로다)
--
-- 버킷 설정(board-images): public = true, file_size_limit = 5242880,
--   allowed_mime_types = {image/png,image/jpeg,image/webp,image/gif}
--
-- 역할 확인 함수: public.hse_can_write_board_storage() 는 **없음**
--   (이 백업을 만든 시점, 즉 역할 제한 적용 전 pg_proc 조회 결과 —
--    can_write/storage 이름의 public 함수 0건,
--    기존 hse_can_post() 는 member_profiles 행이 없으면 'member'로 간주해 재사용 불가)
-- ============================================================
begin;

-- 1) SELECT — 로그인 사용자, 본인 소유 파일만 (06_board_images_read_restrict.sql 적용 상태)
drop policy if exists "board_images_read" on storage.objects;
create policy "board_images_read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'board-images'
    and owner = auth.uid()
  );

-- 2) INSERT — 로그인 사용자, posts/ 아래 2단계 이상 경로, 본인 소유 (역할 조건 없음)
drop policy if exists "board_images_insert" on storage.objects;
create policy "board_images_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'board-images'
    and (storage.foldername(name))[1] = 'posts'
    and array_length(string_to_array(name, '/'), 1) >= 2
    and owner = auth.uid()
  );

-- 3) DELETE — 로그인 사용자, 본인 소유
drop policy if exists "board_images_delete" on storage.objects;
create policy "board_images_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'board-images' and owner = auth.uid());

-- 4) UPDATE — 정책 없음(현 상태 유지). 필요하면 아래 주석을 해제해 명시적으로 지운다.
-- drop policy if exists "board_images_update" on storage.objects;

commit;
