/**
 * supabase/risk_academy.sql 로컬 검증 (WASM PostgreSQL = PGlite)
 *
 *   npm i -D @electric-sql/pglite       # 또는 임시 디렉터리에 설치 후 NODE_PATH 지정
 *   node tests/risk_sql_test.mjs
 *
 * 무엇을 검증하나
 *   1) 기존 LMS 스키마(supabase/edu_lms.sql)·회원 등급(member_roles.sql) 위에
 *      risk_academy.sql 이 충돌 없이 적용되는지 (기존 테이블 alter 없음)
 *   2) 시드 4과정·20모듈이 추가되고 기존 41과정·322모듈이 그대로인지 (45 / 342)
 *   3) 재실행(멱등성)해도 행이 늘지 않는지
 *   4) RLS — 비로그인은 콘텐츠만, 사용자 데이터는 본인만, 관리자는 전체
 *   5) 기존 hse_edu_progress / hse_edu_certificates 에 risk-a / risk-a02 행이 들어가는지
 *
 * 주의
 *   · PGlite 에는 pgcrypto 가 없어 'create extension pgcrypto' 한 줄만 제거하고 실행한다.
 *     (운영 Supabase 에는 기본 제공. risk_publish_version 의 digest() 도 그곳에서 동작)
 *   · auth 스키마·auth.uid()·anon/authenticated 역할은 Supabase 흉내로 스텁한다.
 *   · 이 스크립트는 실제 Supabase 에 아무것도 보내지 않는다(로컬 메모리 DB만 사용).
 */
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const db = new PGlite();
let failed = 0;
const log = (...a) => console.log(...a);
const check = (label, cond, detail = '') => {
  log((cond ? '  ✔ ' : '  ✘ ') + label + (detail ? ' — ' + detail : ''));
  if (!cond) failed++;
};

// ---------- Supabase 흉내 ----------
await db.exec(`
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(), email text,
  raw_app_meta_data jsonb default '{}'::jsonb, raw_user_meta_data jsonb default '{}'::jsonb);
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
end $$;
grant usage on schema public to anon, authenticated;
grant usage on schema auth to anon, authenticated;

-- 레포에 없는 선행 객체(초기 마이그레이션) 최소 스텁
create table if not exists public.site_settings (id smallint primary key default 1,
  settings jsonb not null default '{}'::jsonb, member_approval_mode text not null default 'auto',
  updated_at timestamptz default now(), updated_by text);
create table if not exists public.hse_config (id int primary key, admin_emails text[] not null default '{}');
insert into public.hse_config(id) values (1) on conflict do nothing;
create or replace function public.hse_admin_code_ok(p_code text) returns boolean language sql stable as $$ select false $$;
create table if not exists public.hse_posts (id bigserial primary key, user_id uuid, title text,
  views int default 0, password_hash text, is_notice boolean default false, category text);
create table if not exists public.hse_comments (id bigserial primary key, user_id uuid,
  password_hash text, is_admin boolean default false);
insert into auth.users(id,email) values
  ('11111111-1111-4111-8111-111111111111','u1@test'),
  ('22222222-2222-4222-8222-222222222222','u2@test') on conflict do nothing;
`);

async function run(label, rel) {
  let sql = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  sql = sql.split('create extension if not exists pgcrypto;').join('');
  try {
    await db.exec(sql);
    log('  ✔ ' + label);
    return true;
  } catch (e) {
    log('  ✘ ' + label + ' :: ' + String(e.message).split('\n')[0]);
    failed++;
    return false;
  }
}

const rows = async (sql) => (await db.query(sql)).rows;

log('위험성평가 아카데미 SQL 로컬 검증');
log('1) 기존 스키마 위에 적용');
await run('edu_lms.sql', 'supabase/edu_lms.sql');
await run('member_roles.sql', 'supabase/member_roles.sql');
await run('risk_academy.sql', 'supabase/risk_academy.sql');

log('2) 시드·공존');
const c = (await rows("select count(*)::int c from public.hse_edu_courses"))[0].c;
const rc = (await rows("select count(*)::int c from public.hse_edu_courses where id like 'risk-%'"))[0].c;
const m = (await rows("select count(*)::int c from public.hse_edu_modules"))[0].c;
const rm = (await rows("select count(*)::int c from public.hse_edu_modules where id like 'risk-%'"))[0].c;
check('과정 41 + risk 4 = 45', c === 45 && rc === 4, `전체 ${c} / risk ${rc}`);
check('모듈 322 + risk 20 = 342', m === 342 && rm === 20, `전체 ${m} / risk ${rm}`);
const hours = await rows("select id, hours from public.hse_edu_courses where id like 'risk-%' order by sort_order");
check('과정 시간 5.00/6.83/7.17/3.50', hours.map(r => r.hours).join(',') === '5.00,6.83,7.17,3.50', hours.map(r => r.id + '=' + r.hours).join(' '));

log('3) 재실행(멱등성)');
await run('risk_academy.sql 재실행', 'supabase/risk_academy.sql');
const c2 = (await rows("select count(*)::int c from public.hse_edu_courses"))[0].c;
const m2 = (await rows("select count(*)::int c from public.hse_edu_modules"))[0].c;
check('재실행 후에도 45 / 342', c2 === 45 && m2 === 342, `${c2} / ${m2}`);

log('4) RLS');
await db.exec(`insert into public.risk_legal_refs (id,law,article,title,law_level,text_full,plain,target,employer_duty,worker_role,example,effective_date,history,source_url,checked_at)
  values ('osh-36','산업안전보건법','제36조','위험성평가의 실시','법률','원문','해설','대상','의무','역할','사례','2026-12-08','이력','https://www.law.go.kr/법령/산업안전보건법','2026-12-12') on conflict (id) do nothing;
insert into public.risk_content_versions (module_id,version,legal_basis_date,status,payload) values
  ('A-02','1.0.0','2026-12-12','approved','{"id":"A-02"}'),('A-02','1.1.0-draft','2026-12-12','draft','{"id":"A-02"}') on conflict do nothing;`);
await db.exec('set role anon;');
check('비로그인 — 법령 근거 읽기', (await rows('select count(*)::int c from public.risk_legal_refs'))[0].c === 1);
check('비로그인 — 승인된 버전만 1건', (await rows('select count(*)::int c from public.risk_content_versions'))[0].c === 1);
let anonBlocked = false;
try { await rows('select count(*) from public.risk_submissions'); } catch { anonBlocked = true; }
check('비로그인 — 제출물 차단', anonBlocked);
await db.exec('reset role;');

const u1 = '11111111-1111-4111-8111-111111111111';
const u2 = '22222222-2222-4222-8222-222222222222';
await db.exec(`select set_config('request.jwt.claim.sub','${u1}',false); set role authenticated;`);
await rows(`insert into public.risk_submissions (module_id, kind, payload) values ('A-02','worksheet','{"q1":"위반"}'::jsonb)`);
await rows(`insert into public.risk_learning_state (module_id, last_lesson_no) values ('risk-a02', 7)`);
check('본인 — 제출물 1건', (await rows('select count(*)::int c from public.risk_submissions'))[0].c === 1);
await db.exec(`reset role; select set_config('request.jwt.claim.sub','${u2}',false); set role authenticated;`);
check('다른 사용자 — 제출물 0건', (await rows('select count(*)::int c from public.risk_submissions'))[0].c === 0);
check('다른 사용자 — 이어보기 0건', (await rows('select count(*)::int c from public.risk_learning_state'))[0].c === 0);
await db.exec('reset role;');

log('5) 관리자 판정');
await db.exec(`insert into public.member_profiles(user_id, role) values ('${u1}','admin')
  on conflict (user_id) do update set role='admin';`);
await db.exec(`select set_config('request.jwt.claim.sub','${u1}',false); set role authenticated;`);
check('admin — risk_is_admin()=true', (await rows('select public.risk_is_admin() b'))[0].b === true);
check('admin — 전체 제출물 조회', (await rows('select count(*)::int c from public.risk_submissions'))[0].c === 1);
await db.exec('reset role;');
await db.exec(`select set_config('request.jwt.claim.sub','${u2}',false); set role authenticated;`);
check('member — risk_is_admin()=false', (await rows('select public.risk_is_admin() b'))[0].b === false);
await db.exec('reset role;');

log('6) 기존 진도·수료증 재사용');
await db.exec(`select set_config('request.jwt.claim.sub','${u2}',false); set role authenticated;`);
await rows(`insert into public.hse_edu_progress (user_id, course_id, module_id, quiz_score)
  values (auth.uid(),'risk-a','risk-a02',5)`);
await rows(`insert into public.hse_edu_certificates (user_id, course_id, holder_name, cert_no, hours, meta)
  values (auth.uid(),'risk-a','테스트','RISK-TEST-1',5.0,'{"level":"Basic"}'::jsonb)`);
check('진도 — risk-a02 저장', (await rows("select count(*)::int c from public.hse_edu_progress where module_id='risk-a02'"))[0].c === 1);
check('수료증 — risk-a 발급', (await rows("select count(*)::int c from public.hse_edu_certificates where course_id='risk-a'"))[0].c === 1);
await db.exec('reset role;');

log(failed === 0 ? '\n통과 — 실패 0건' : `\n실패 ${failed}건`);
process.exit(failed === 0 ? 0 : 1);
