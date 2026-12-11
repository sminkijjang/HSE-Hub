-- =====================================================================
-- HSE-Hub AI JSA Phase 5 — 승인 워크플로 · 이력 (jsa_documents 확장)
--   2026-12-11
--   · Phase 2 에서 만든 public.jsa_documents 를 "확장"만 한다.
--     기존 컬럼·데이터·RLS 정책은 그대로 두고 컬럼 1개와 상태 값 2개를 더한다.
--   · status : draft → reviewed → approved / rejected
--   · workflow JSONB : 작성자·검토자·승인자 이름, 승인/반려 일시, 반려 사유,
--                      변경 이력(history[])을 문서와 함께 보관한다.
--     (이름은 표시용 문자열이며 이메일·사번 등 식별정보를 넣지 않는다.)
--   · RLS 정책은 손대지 않는다 → 로그인 본인 문서만 읽기/쓰기 (기존 그대로).
--   · 되돌리기: 아래 "롤백" 주석의 3줄을 실행하면 된다(데이터는 남는다).
-- =====================================================================

-- ---------------------------------------------------------------- 1. 컬럼 추가
alter table public.jsa_documents
  add column if not exists workflow jsonb not null default '{}'::jsonb;

comment on column public.jsa_documents.workflow is
  '승인 워크플로(Phase 5). {author, reviewed:{by,at}, approved:{by,at}, rejected:{by,at,reason}, history:[{at,from,to,by,note}]} — 이름은 표시용 문자열';

-- ------------------------------------------------- 2. status 값 확장 (4단계)
--    기존 check 제약 이름은 PostgreSQL 자동 생성 이름(jsa_documents_status_check)이다.
alter table public.jsa_documents drop constraint if exists jsa_documents_status_check;
alter table public.jsa_documents
  add constraint jsa_documents_status_check
  check (status in ('draft', 'reviewed', 'approved', 'rejected'));

-- ------------------------------------------------------------ 3. 조회 인덱스
create index if not exists jsa_documents_user_status4_idx
  on public.jsa_documents (user_id, status, updated_at desc);

create index if not exists jsa_documents_user_process_idx
  on public.jsa_documents (user_id, process_name);

-- --------------------------------------------- 4. workflow 형태 보정(방어)
--    오래된 행이 null 이거나 배열/문자열로 들어와도 화면이 깨지지 않게 객체로 맞춘다.
update public.jsa_documents
   set workflow = '{}'::jsonb
 where workflow is null
    or jsonb_typeof(workflow) <> 'object';

-- ---------------------------------------------------------------- 5. 확인용
-- select status, count(*) from public.jsa_documents group by status order by 1;
-- select id, doc_no, status, workflow from public.jsa_documents order by updated_at desc limit 5;

-- ----------------------------------------------------------------- 롤백(참고)
-- alter table public.jsa_documents drop constraint if exists jsa_documents_status_check;
-- alter table public.jsa_documents add constraint jsa_documents_status_check check (status in ('draft','reviewed'));
-- update public.jsa_documents set status = 'reviewed' where status in ('approved','rejected');
-- alter table public.jsa_documents drop column if exists workflow;
-- drop index if exists public.jsa_documents_user_status4_idx;
-- drop index if exists public.jsa_documents_user_process_idx;
