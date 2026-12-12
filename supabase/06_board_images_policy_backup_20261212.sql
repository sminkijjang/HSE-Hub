-- ============================================================
-- ⚠️ 경고: 이 SQL을 실행하면 비회원(anon)의 board-images 목록 조회가 다시 열립니다.
--    2026-12-12 이전 상태로 되돌리는 복원용 SQL입니다. 평상시에는 실행하지 마세요.
-- ============================================================
-- ============================================================
-- board-images Storage 정책 백업 (실측값, 적용 전 상태)
--   · 실측: 2026-12-12 15:05 KST, Supabase 대시보드 SQL Editor
--     select policyname, permissive, cmd, roles::text, qual, with_check
--       from pg_policies where schemaname='storage' and tablename='objects';
--   · 이 파일은 "되돌릴 때 그대로 다시 실행"할 수 있는 재구성 SQL이다.
--   · 버킷(board-images) 설정: public=true, file_size_limit=5242880,
--     allowed_mime_types={image/png,image/jpeg,image/webp,image/gif}
-- ============================================================
begin;

-- 1) SELECT — 적용 전: 비회원 포함 전체 허용
drop policy if exists "board_images_read" on storage.objects;
create policy "board_images_read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'board-images');

-- 2) INSERT — 적용 전: 로그인 사용자, posts/ 아래 2단계 이상 경로, 본인 소유
drop policy if exists "board_images_insert" on storage.objects;
create policy "board_images_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'board-images'
    and (storage.foldername(name))[1] = 'posts'
    and array_length(string_to_array(name, '/'), 1) >= 2
    and owner = auth.uid()
  );

-- 3) DELETE — 적용 전: 로그인 사용자, 본인 소유
drop policy if exists "board_images_delete" on storage.objects;
create policy "board_images_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'board-images' and owner = auth.uid());

commit;
