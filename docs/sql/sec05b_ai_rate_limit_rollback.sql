-- ============================================================================
-- SEC-05B 복구(롤백) — docs/sql/sec05b_ai_rate_limit.sql 을 적용한 경우에만 실행.
-- 운영 DB 미적용 상태(이 파일도 실행하지 않았다).
--
-- 순서:
--   1) 앱: Vercel 환경의 HSE_AI_PERSISTENT_LIMIT 제거(또는 'off') — 즉시 기존 SEC-05A 동작.
--   2) 코드: SEC-05B 커밋 되돌리기(개발 브랜치 revert).
--   3) DB: 아래 SQL 실행(함수 → 테이블 순, 의존성 역순).
--   4) HSE_AI_LIMIT_HASH_SECRET 값은 폐기·회전(다른 용도에 재사용하지 않는다).
-- 삭제되는 데이터: 카운터 행(day, user_hash 해시, role, requests). 원문 개인정보는 저장하지 않았다.
-- ============================================================================

begin;

drop function if exists public.hse_ai_limit_cleanup(integer);
drop function if exists public.hse_ai_limit_claim(text, text, integer, integer, timestamptz);
drop table if exists public.hse_ai_rate_limit_user;
drop table if exists public.hse_ai_rate_limit_global;

commit;

-- 확인(읽기 전용):
--   select proname from pg_proc where proname in ('hse_ai_limit_claim','hse_ai_limit_cleanup');
--   select tablename from pg_tables where schemaname = 'public' and tablename like 'hse_ai_rate_limit_%';
--   → 모두 0행이면 복구 완료.
