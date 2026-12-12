-- ============================================================
-- 06. board-images 목록 조회 정책 — 즉시 원복(롤백)
--   2026-12-12 적용 전 운영 상태(비회원 포함 전체 허용)로 되돌린다.
-- ============================================================
begin;

drop policy if exists "board_images_read" on storage.objects;

create policy "board_images_read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'board-images');

commit;
