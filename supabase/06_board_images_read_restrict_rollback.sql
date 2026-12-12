-- ============================================================
-- ⚠️ 경고: 이 SQL을 실행하면 비회원(anon)의 board-images 목록 조회가 다시 열립니다.
--    (게시판 글에 첨부된 사진 파일 목록·경로가 비회원에게 노출됩니다. 되돌릴 때만 사용)
-- ============================================================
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
