-- ============================================================
-- 06. board-images 목록 조회(SELECT) 정책 제한
--   · 대상: 운영 DB hse-hub (brvimcswnwizbmipukpe), storage.objects
--   · 목적: 비회원(anon)의 객체 목록(list) 조회 차단, 로그인 사용자는 자기 파일만
--   · 영향 없음: 버킷이 public 이므로 공개 URL(/storage/v1/object/public/...) 이미지 표시는
--     RLS SELECT 정책을 사용하지 않는다. 업로드(INSERT)·삭제(DELETE) 정책도 그대로.
--   · 실행 전 백업: 06_board_images_policy_backup_20261212.sql
--   · 되돌리기: 06_board_images_read_restrict_rollback.sql
-- ============================================================
begin;

drop policy if exists "board_images_read" on storage.objects;

create policy "board_images_read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'board-images'
    and owner = auth.uid()
  );

commit;

-- 적용 후 확인(읽기 전용)
-- select policyname, cmd, roles::text, qual
--   from pg_policies
--  where schemaname = 'storage' and tablename = 'objects'
--    and policyname = 'board_images_read';
