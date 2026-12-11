-- ============================================================
-- HSE Insight Hub — 안전보건교육 LMS v2 스키마·시드
--   39개 특별교육 작업별 16교시(공통 8 + 작업별 8) · 채용 시 8교시 · 단기간 2교시
--   과정/모듈: 공개 읽기 · 이수/진도/수료증: 로그인 본인만
--   v2: 공통 8교시는 course_id 'hire8' 의 모듈을 모든 특별교육이 공유합니다.
--       특별교육 수료 판정 = hire8 8모듈 이수 + 해당 작업 8모듈 이수.
--   모듈 본문(슬라이드·강사 해설·도해)은 data/edu/*.json 에서 제공하고, DB에는 목차만 둡니다.
--   기존 테이블(board_posts, chem_reports 등)은 건드리지 않습니다.
--   Supabase SQL Editor 에서 이 파일 전체를 실행하세요.
-- ============================================================

create table if not exists public.hse_edu_courses (
  id text primary key, title text not null, subtitle text, hours numeric not null, minutes int not null,
  audience text, legal_basis text, legal_short text, summary text, notice text,
  sort_order int not null default 0, is_active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists public.hse_edu_modules (
  id text primary key, course_id text not null references public.hse_edu_courses(id) on delete cascade,
  module_no int not null, title text not null, minutes int, goal text, content jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(), unique (course_id, module_no));
create table if not exists public.hse_edu_enrollments (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  course_id text not null references public.hse_edu_courses(id) on delete cascade,
  started_at timestamptz not null default now(), completed_at timestamptz, unique (user_id, course_id));
create table if not exists public.hse_edu_progress (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  course_id text not null references public.hse_edu_courses(id) on delete cascade,
  module_id text not null references public.hse_edu_modules(id) on delete cascade,
  quiz_score int, attempts int not null default 1, completed_at timestamptz not null default now(),
  unique (user_id, module_id));
create table if not exists public.hse_edu_certificates (
  id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete set null,
  course_id text not null references public.hse_edu_courses(id), holder_name text not null,
  cert_no text not null unique, hours numeric not null, issued_at timestamptz not null default now(),
  note text, meta jsonb not null default '{}'::jsonb);

create index if not exists hse_edu_modules_course_idx on public.hse_edu_modules(course_id, module_no);
create index if not exists hse_edu_progress_user_idx on public.hse_edu_progress(user_id, course_id);
create index if not exists hse_edu_cert_user_idx on public.hse_edu_certificates(user_id, issued_at desc);

alter table public.hse_edu_courses enable row level security;
alter table public.hse_edu_modules enable row level security;
alter table public.hse_edu_enrollments enable row level security;
alter table public.hse_edu_progress enable row level security;
alter table public.hse_edu_certificates enable row level security;
drop policy if exists hse_edu_courses_read on public.hse_edu_courses;
create policy hse_edu_courses_read on public.hse_edu_courses for select using (true);
drop policy if exists hse_edu_modules_read on public.hse_edu_modules;
create policy hse_edu_modules_read on public.hse_edu_modules for select using (true);
drop policy if exists hse_edu_enr_own on public.hse_edu_enrollments;
create policy hse_edu_enr_own on public.hse_edu_enrollments for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists hse_edu_prog_own on public.hse_edu_progress;
create policy hse_edu_prog_own on public.hse_edu_progress for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists hse_edu_cert_read on public.hse_edu_certificates;
create policy hse_edu_cert_read on public.hse_edu_certificates for select using (auth.uid() = user_id);
drop policy if exists hse_edu_cert_ins on public.hse_edu_certificates;
create policy hse_edu_cert_ins on public.hse_edu_certificates for insert with check (auth.uid() = user_id);

grant select on public.hse_edu_courses, public.hse_edu_modules to anon, authenticated;
grant select, insert, update, delete on public.hse_edu_enrollments, public.hse_edu_progress to authenticated;
grant select, insert on public.hse_edu_certificates to authenticated;


-- 과정 시드: 39개 특별교육 + 채용 시 + 단기간 ------------------

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('hire8','채용 시 안전보건교육','채용 시 교육',8,480,'신규 채용 근로자(일용·1주일 이하 기간제는 별도 시간 기준)','산안법 제29조② · 시행규칙 별표 4','',100)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('special2','단기간·간헐적 작업 특별교육','단기간 특별교육',2,120,'단기간·간헐적 유해·위험작업에 종사하는 근로자','시행규칙 제26조(2시간 이상)','',200)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('hyperbaric','고압실 내 작업(잠함·압기공법)','고압실 내 작업',16,960,'잠함공법 등 압기공법으로 대기압을 넘는 기압인 작업실·수갱 내부에서 작업하는 근로자','별표 5 제1호라목 제1호','고압실 내 작업(잠함공법이나 그 밖의 압기공법으로 대기압을 넘는 기압인 작업실 또는 수갱 내부에서 하는 작업)이 대상이다(별표 5 제1호라목 제1호).',1)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('gas-welding','아세틸렌·가스집합 용접장치를 사용하는 금속 용접·용단·가열작업','가스용접·용단',16,960,'가스용접기·압력조정기·호스를 사용해 용접·용단·가열하는 근로자와 화기감시자','별표 5 제1호라목 제2호','아세틸렌 용접장치 또는 가스집합 용접장치(발생기·도관 등으로 구성되는 용접장치)를 사용하는 금속의 용접·용단 또는 가열작업이 특별교육 대상이다(별표 5 제1호라목 제2호).',2)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('confined-welding','밀폐된 장소·습한 장소에서의 용접작업','밀폐·습한 곳 용접',16,960,'탱크 내·환기 불량한 좁은 장소 또는 습한 장소에서 용접·전기용접하는 근로자','별표 5 제1호라목 제3호','밀폐된 장소(탱크 내 또는 환기가 극히 불량한 좁은 장소)에서 하는 용접작업 또는 습한 장소에서 하는 전기용접 작업이 대상이다(별표 5 제1호라목 제3호).',3)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('explosive-substances','폭발성·물반응성·자기반응성·자기발열성 물질·자연발화성 물질·인화성 액체의 제조·취급','폭발성·인화성 물질',16,960,'폭발성·물반응성·자기반응성 물질과 인화성 액체를 제조·취급·저장하는 근로자(시험연구 목적 제외)','별표 5 제1호라목 제4호','폭발성·물반응성·자기반응성·자기발열성 물질, 자연발화성 액체·고체 및 인화성 액체의 제조 또는 취급작업이 대상이다. 시험연구를 위한 취급작업은 제외된다(별표 5 제1호라목 제4호…',4)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('gas-generator','액화석유가스·수소 등 인화성 가스·폭발성 물질 가스 발생장치 취급','인화성가스 발생장치',16,960,'LPG·수소·아세틸렌 등 인화성 가스를 발생·저장·공급하는 설비 운전·취급 근로자','별표 5 제1호라목 제5호','액화석유가스·수소가스 등 인화성 가스 또는 폭발성 물질 중 가스의 발생장치를 취급하는 작업이 대상이다(별표 5 제1호라목 제5호).',5)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('reactor-agitator','화학설비 중 반응기·교반기·추출기의 사용 및 세척작업','반응기·교반기·추출기',16,960,'반응기·교반기·추출기를 운전·세척하는 화학설비 운전원과 정비 인력','별표 5 제1호라목 제6호','화학설비 중 반응기, 교반기·추출기의 사용 및 세척작업이 대상이다(별표 5 제1호라목 제6호).',6)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('chemical-tank-in','화학설비의 탱크 내 작업','화학설비 탱크 내 작업',16,960,'화학설비 탱크·반응기 내부에서 청소·점검·보수하는 근로자','별표 5 제1호라목 제7호','화학설비의 탱크 내 작업이 대상이다(별표 5 제1호라목 제7호).',7)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('hopper-silo','분말·원재료를 담은 호퍼·저장창고·저장탱크 내부작업','호퍼·저장탱크 내부',16,960,'시멘트·석회·분말 원료 호퍼·사일로·저장탱크 내부에서 청소·점검하는 근로자','별표 5 제1호라목 제8호','분말·원재료 등을 담은 호퍼(하부가 깔대기 모양인 저장통)·저장창고 등 저장탱크의 내부작업이 대상이다(별표 5 제1호라목 제8호).',8)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('dryer','건조설비에 의한 물건의 가열·건조작업','건조설비 가열·건조',16,960,'위험물·일반 물질을 건조설비로 가열·건조하는 운전·취급 근로자','별표 5 제1호라목 제9호','속부피 1㎥ 이상 위험물 관계 건조설비, 연료 최대연소소비량 시간당 10kg 이상 또는 정격소비전력 10kW 이상 건조설비에 의한 가열·건조작업이 대상이다(별표 5 제1호라목 제…',9)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('log-yard','동력 집재장치 조립·해체·수리 및 집재·운반작업','집재장치',16,960,'동력 집재장치(집재기·가선·운반기구·지주)를 조립·해체·수리하거나 집재·운반하는 근로자','별표 5 제1호라목 제10호','원동기 정격출력 7.5kW 초과, 지간 경사거리 합계 350m 이상, 최대사용하중 200kg 이상인 집재장치의 조립·해체·변경·수리작업 및 집재·운반작업이 대상이다(별표 5 제1…',10)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('press','동력 프레스기계 5대 이상 사업장의 프레스 작업','프레스',16,960,'동력 프레스기계를 5대 이상 보유한 사업장에서 프레스로 성형·전단 작업을 하는 근로자','별표 5 제1호라목 제11호','동력에 의하여 작동되는 프레스기계를 5대 이상 보유한 사업장에서 해당 기계로 하는 작업이 대상이다(별표 5 제1호라목 제11호).',11)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('woodworking','목재가공용 기계 5대 이상 사업장의 목재가공 작업','목재가공기계',16,960,'둥근톱·띠톱·대패·모떼기·라우터 등 목재가공용 기계를 5대 이상 보유한 사업장의 작업자','별표 5 제1호라목 제12호','목재가공용 기계(둥근톱기계·띠톱기계·대패기계·모떼기기계·라우터기, 휴대용 제외)를 5대 이상 보유한 사업장에서 해당 기계로 하는 작업이 대상이다(별표 5 제1호라목 제12호).',12)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('loading-machine','운반용 등 하역기계 5대 이상 사업장의 하역 작업','운반·하역기계',16,960,'지게차·구내운반차 등 운반·하역기계를 5대 이상 보유한 사업장의 운전·하역 근로자','별표 5 제1호라목 제13호','운반용 등 하역기계를 5대 이상 보유한 사업장에서 해당 기계로 하는 작업이 대상이다(별표 5 제1호라목 제13호).',13)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('crane','1톤 이상 크레인·호이스트 5대 이상 사업장의 양중작업','크레인 양중',16,960,'1톤 이상 크레인을 사용하거나 1톤 미만 크레인·호이스트를 5대 이상 보유한 사업장에서 양중작업을 하는 근로자(제39호 신호작업 제외)','별표 5 제1호라목 제14호','1톤 이상 크레인을 사용하는 작업 또는 1톤 미만 크레인·호이스트를 5대 이상 보유한 사업장에서 해당 기계로 하는 작업(제39호 작업 제외)이 대상이다.',14)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('lift-gondola','건설용 리프트·곤돌라를 이용한 작업','건설용 리프트·곤돌라',16,960,'건설용 리프트·곤돌라를 설치·운전·이용하는 근로자','별표 5 제1호라목 제15호','건설용 리프트·곤돌라를 이용한 작업이 대상이다(별표 5 제1호라목 제15호).',15)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('foundry','주물 및 단조 작업','주물·단조',16,960,'용해·주조·단조 공정에서 고열물을 취급하는 근로자','별표 5 제1호라목 제16호','주물 및 단조(금속을 두들기거나 눌러서 형체를 만드는 일) 작업이 대상이다(별표 5 제1호라목 제16호).',16)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('electrical','75V 이상 정전·활선작업','정전·활선작업',16,960,'전압 75V 이상의 전기설비를 정전·활선 상태에서 점검·보수하는 전기 작업자','별표 5 제1호라목 제17호','전압이 75볼트 이상인 정전 및 활선작업이 대상이다(별표 5 제1호라목 제17호).',17)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('concrete-breaker','콘크리트 파쇄기를 사용한 2m 이상 구축물 파쇄작업','콘크리트 파쇄',16,960,'콘크리트 파쇄기로 높이 2m 이상 구축물을 파쇄하는 근로자','별표 5 제1호라목 제18호','콘크리트 파쇄기를 사용하여 하는 파쇄작업 중 2미터 이상인 구축물의 파쇄작업이 대상이다(별표 5 제1호라목 제18호).',18)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('excavation','굴착면 높이 2m 이상 지반 굴착작업','지반 굴착',16,960,'굴착면 높이가 2m 이상이 되는 지반 굴착작업을 하는 근로자와 장비 운전자','별표 5 제1호라목 제19호','굴착면의 높이가 2미터 이상이 되는 지반 굴착(터널 및 수직갱 외의 갱 굴착은 제외)작업이 대상이다(별표 5 제1호라목 제19호).',19)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('earth-retaining','흙막이 지보공 보강·동바리 설치·해체작업','흙막이·동바리 보강',16,960,'흙막이 지보공을 보강하거나 동바리를 설치·해체하는 근로자','별표 5 제1호라목 제20호','흙막이 지보공의 보강 또는 동바리를 설치하거나 해체하는 작업이 대상이다(별표 5 제1호라목 제20호).',20)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('tunnel','터널 내 굴착·거푸집 지보공 조립·콘크리트 작업','터널 굴착',16,960,'터널 내부에서 굴착하거나 터널 거푸집 지보공을 조립하고 콘크리트를 타설하는 근로자','별표 5 제1호라목 제21호','터널 안에서의 굴착작업(근로자가 칼날 밑에 접근하지 않고 하는 굴착기계 작업은 제외) 또는 같은 작업에서의 터널 거푸집 지보공 조립·콘크리트 작업이 대상이다(별표 5 제1호라목…',21)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('rock-excavation','굴착면 높이 2m 이상 암석 굴착작업','암석 굴착',16,960,'굴착면 높이 2m 이상의 암석을 굴착·발파하는 근로자','별표 5 제1호라목 제22호','굴착면의 높이가 2미터 이상이 되는 암석의 굴착작업이 대상이다(별표 5 제1호라목 제22호).',22)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('stacking','높이 2m 이상 물건 쌓기·무너뜨리기 작업','높이 2m 적재·해체',16,960,'높이 2m 이상으로 물건을 쌓거나 무너뜨리는 작업을 하는 근로자(하역기계만 사용하는 작업 제외)','별표 5 제1호라목 제23호','높이가 2미터 이상인 물건을 쌓거나 무너뜨리는 작업(하역기계로만 하는 작업은 제외)이 대상이다(별표 5 제1호라목 제23호).',23)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('ship-cargo','선박에 짐을 쌓거나 부리거나 이동시키는 작업','선박 화물 하역',16,960,'항만·부두에서 선박 화물을 하역·적재·이동하는 근로자','별표 5 제1호라목 제24호','선박에 짐을 쌓거나 부리거나 이동시키는 작업이 대상이다(별표 5 제1호라목 제24호).',24)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('formwork-shoring','거푸집 동바리 조립·해체작업','거푸집 동바리',16,960,'거푸집 동바리를 조립·해체하는 근로자','별표 5 제1호라목 제25호','거푸집 동바리의 조립 또는 해체작업이 대상이다(별표 5 제1호라목 제25호).',25)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('scaffold','비계의 조립·해체·변경작업','비계 조립·해체',16,960,'강관비계·틀비계·달비계 등 비계를 조립·해체·변경하는 근로자','별표 5 제1호라목 제26호','비계의 조립·해체 또는 변경작업이 대상이다(별표 5 제1호라목 제26호).',26)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('steel-frame','5m 이상 건축물 골조·교량 상부·탑 금속부재 조립·해체·변경','철골 조립·해체',16,960,'높이 5m 이상 건축물 골조, 교량 상부 구조, 탑의 금속제 부재를 조립·해체·변경하는 근로자','별표 5 제1호라목 제27호','건축물의 골조, 다리의 상부구조 또는 탑의 금속제 부재로 구성되는 것(5미터 이상인 것)의 조립·해체 또는 변경작업이 대상이다(별표 5 제1호라목 제27호).',27)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('wood-structure','처마 높이 5m 이상 목조건축물 구조부재 조립·지붕·외벽 설치','목조건축 지붕·외벽',16,960,'처마 높이 5m 이상 목조건축물의 구조부재를 조립하거나 지붕·외벽 아래에서 설치작업을 하는 근로자','별표 5 제1호라목 제28호','처마 높이가 5미터 이상인 목조건축물의 구조 부재의 조립이나 건축물의 지붕 또는 외벽 밑에서의 설치작업이 대상이다(별표 5 제1호라목 제28호).',28)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('concrete-demolition','높이 2m 이상 콘크리트 인공구조물 해체·파괴작업','콘크리트 구조물 해체',16,960,'높이 2m 이상 콘크리트 구조물을 해체·파괴하는 근로자','별표 5 제1호라목 제29호','콘크리트 인공구조물(높이 2미터 이상)의 해체 또는 파괴작업이 대상이다(별표 5 제1호라목 제29호).',29)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('tower-crane-erect','타워크레인 설치(상승 포함)·해체작업','타워크레인 설치·해체',16,960,'타워크레인을 설치·상승(클라이밍)·해체하는 근로자','별표 5 제1호라목 제30호','타워크레인을 설치(상승작업 포함)·해체하는 작업이 대상이다(별표 5 제1호라목 제30호).',30)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('boiler','보일러의 설치 및 취급작업','보일러',16,960,'증기·온수보일러를 설치·운전·취급하는 근로자(소형 보일러 등 제외 대상 확인)','별표 5 제1호라목 제31호','보일러(소형 보일러 및 별표 5 제1호라목 제31호 각 목에서 정하는 보일러 제외)의 설치 및 취급작업이 대상이다.',31)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('pressure-vessel','게이지압 1kg/㎠ 이상 압력용기의 설치·취급','압력용기',16,960,'게이지 압력 1kg/㎠ 이상으로 사용하는 압력용기를 설치·취급하는 근로자','별표 5 제1호라목 제32호','게이지 압력을 제곱센티미터당 1킬로그램 이상으로 사용하는 압력용기의 설치 및 취급작업이 대상이다(별표 5 제1호라목 제32호).',32)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('radiation','방사선 업무에 관계되는 작업(의료·실험용 제외)','방사선 작업',16,960,'비파괴검사·방사선 조사 등 산업용 방사선 업무에 종사하는 근로자(의료·실험용 제외)','별표 5 제1호라목 제33호','방사선 업무에 관계되는 작업(의료 및 실험용은 제외)이 대상이다(별표 5 제1호라목 제33호).',33)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('confined-space','밀폐공간에서의 작업','밀폐공간 작업',16,960,'탱크·반응기·맨홀·피트·저장조 등 밀폐공간에 들어가 작업하는 근로자와 감시인','별표 5 제1호라목 제34호','산소결핍 또는 유해가스로 인한 질식·화재·폭발 등의 위험이 있는 장소로서 별표 18에서 정한 장소에서의 작업이 대상이다(별표 5 제1호라목 제34호).',34)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('hazardous-substance','허가 또는 관리 대상 유해물질의 제조·취급작업','허가·관리대상 유해물질',16,960,'허가물질·관리대상 유해물질을 제조·취급·저장하는 근로자','별표 5 제1호라목 제35호','허가 또는 관리 대상 유해물질의 제조 또는 취급작업이 대상이다(별표 5 제1호라목 제35호).',35)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('robot','로봇작업','로봇작업',16,960,'산업용 로봇의 운전·교시·정비 작업을 하는 근로자','별표 5 제1호라목 제36호','로봇작업이 대상이다(별표 5 제1호라목 제36호).',36)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('asbestos','석면해체·제거작업','석면 해체·제거',16,960,'건축물·설비의 석면 함유 자재를 해체·제거하는 근로자','별표 5 제1호라목 제37호','석면해체·제거작업이 대상이다(별표 5 제1호라목 제37호).',37)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('hot-work','가연물이 있는 장소에서 하는 화재위험작업','화재위험작업',16,960,'용접·용단·연삭·가열 등 불꽃·불티를 발생시키는 작업을 가연물이 있는 장소에서 하는 근로자와 화재감시자','별표 5 제1호라목 제38호','가연물이 있는 장소에서 하는 화재위험작업이 대상이다(별표 5 제1호라목 제38호).',38)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();

insert into public.hse_edu_courses (id,title,subtitle,hours,minutes,audience,legal_short,summary,sort_order)
values ('tower-crane-signal','타워크레인 사용 작업의 신호업무','타워크레인 신호',16,960,'타워크레인 양중작업에서 신호업무를 하는 신호수','별표 5 제1호라목 제39호','타워크레인을 사용하는 작업에서 신호업무를 하는 작업이 대상이다(별표 5 제1호라목 제39호).',39)
on conflict (id) do update set title=excluded.title, subtitle=excluded.subtitle, hours=excluded.hours, minutes=excluded.minutes, audience=excluded.audience, legal_short=excluded.legal_short, summary=excluded.summary, sort_order=excluded.sort_order, updated_at=now();


-- 모듈 목차 시드 (본문은 data/edu/*.json) ----------------------

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hire8-m01','hire8',1,'안전보건 법령과 근로자의 권리·의무',60,'','{"source": "data/edu/common.json#hire8", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hire8-m02','hire8',2,'산업재해의 발생 원리와 재해 유형',60,'','{"source": "data/edu/common.json#hire8", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hire8-m03','hire8',3,'산업보건·건강장해와 직무스트레스',60,'','{"source": "data/edu/common.json#hire8", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hire8-m04','hire8',4,'위험성평가와 작업 전 안전점검',60,'','{"source": "data/edu/common.json#hire8", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hire8-m05','hire8',5,'기계·기구의 위험과 방호',60,'','{"source": "data/edu/common.json#hire8", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hire8-m06','hire8',6,'작업 개시 전 점검과 정리정돈',60,'','{"source": "data/edu/common.json#hire8", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hire8-m07','hire8',7,'사고 발생 시 긴급조치와 응급처치',60,'','{"source": "data/edu/common.json#hire8", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hire8-m08','hire8',8,'MSDS와 화학물질 안전',60,'','{"source": "data/edu/common.json#hire8", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('special2-m01','special2',1,'단기간 작업 전 30분 준비',60,'','{"source": "data/edu/common.json#special2", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('special2-m02','special2',2,'고위험 작업별 핵심 수칙',60,'','{"source": "data/edu/common.json#special2", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hyperbaric-m01','hyperbaric',1,'고압실 내 작업의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/hyperbaric.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hyperbaric-m02','hyperbaric',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/hyperbaric.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hyperbaric-m03','hyperbaric',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/hyperbaric.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hyperbaric-m04','hyperbaric',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/hyperbaric.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hyperbaric-m05','hyperbaric',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/hyperbaric.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hyperbaric-m06','hyperbaric',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/hyperbaric.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hyperbaric-m07','hyperbaric',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/hyperbaric.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hyperbaric-m08','hyperbaric',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/hyperbaric.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-welding-m01','gas-welding',1,'가스용접·용단의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/gas-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-welding-m02','gas-welding',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/gas-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-welding-m03','gas-welding',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/gas-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-welding-m04','gas-welding',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/gas-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-welding-m05','gas-welding',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/gas-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-welding-m06','gas-welding',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/gas-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-welding-m07','gas-welding',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/gas-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-welding-m08','gas-welding',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/gas-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-welding-m01','confined-welding',1,'밀폐·습한 곳 용접의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/confined-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-welding-m02','confined-welding',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/confined-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-welding-m03','confined-welding',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/confined-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-welding-m04','confined-welding',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/confined-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-welding-m05','confined-welding',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/confined-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-welding-m06','confined-welding',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/confined-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-welding-m07','confined-welding',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/confined-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-welding-m08','confined-welding',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/confined-welding.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('explosive-substances-m01','explosive-substances',1,'폭발성·인화성 물질의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/explosive-substances.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('explosive-substances-m02','explosive-substances',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/explosive-substances.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('explosive-substances-m03','explosive-substances',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/explosive-substances.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('explosive-substances-m04','explosive-substances',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/explosive-substances.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('explosive-substances-m05','explosive-substances',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/explosive-substances.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('explosive-substances-m06','explosive-substances',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/explosive-substances.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('explosive-substances-m07','explosive-substances',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/explosive-substances.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('explosive-substances-m08','explosive-substances',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/explosive-substances.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-generator-m01','gas-generator',1,'인화성가스 발생장치의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/gas-generator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-generator-m02','gas-generator',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/gas-generator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-generator-m03','gas-generator',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/gas-generator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-generator-m04','gas-generator',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/gas-generator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-generator-m05','gas-generator',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/gas-generator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-generator-m06','gas-generator',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/gas-generator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-generator-m07','gas-generator',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/gas-generator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('gas-generator-m08','gas-generator',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/gas-generator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('reactor-agitator-m01','reactor-agitator',1,'반응기·교반기·추출기의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/reactor-agitator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('reactor-agitator-m02','reactor-agitator',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/reactor-agitator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('reactor-agitator-m03','reactor-agitator',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/reactor-agitator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('reactor-agitator-m04','reactor-agitator',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/reactor-agitator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('reactor-agitator-m05','reactor-agitator',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/reactor-agitator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('reactor-agitator-m06','reactor-agitator',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/reactor-agitator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('reactor-agitator-m07','reactor-agitator',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/reactor-agitator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('reactor-agitator-m08','reactor-agitator',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/reactor-agitator.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('chemical-tank-in-m01','chemical-tank-in',1,'화학설비 탱크 내 작업의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/chemical-tank-in.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('chemical-tank-in-m02','chemical-tank-in',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/chemical-tank-in.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('chemical-tank-in-m03','chemical-tank-in',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/chemical-tank-in.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('chemical-tank-in-m04','chemical-tank-in',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/chemical-tank-in.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('chemical-tank-in-m05','chemical-tank-in',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/chemical-tank-in.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('chemical-tank-in-m06','chemical-tank-in',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/chemical-tank-in.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('chemical-tank-in-m07','chemical-tank-in',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/chemical-tank-in.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('chemical-tank-in-m08','chemical-tank-in',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/chemical-tank-in.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hopper-silo-m01','hopper-silo',1,'호퍼·저장탱크 내부의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/hopper-silo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hopper-silo-m02','hopper-silo',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/hopper-silo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hopper-silo-m03','hopper-silo',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/hopper-silo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hopper-silo-m04','hopper-silo',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/hopper-silo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hopper-silo-m05','hopper-silo',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/hopper-silo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hopper-silo-m06','hopper-silo',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/hopper-silo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hopper-silo-m07','hopper-silo',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/hopper-silo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hopper-silo-m08','hopper-silo',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/hopper-silo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('dryer-m01','dryer',1,'건조설비 가열·건조의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/dryer.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('dryer-m02','dryer',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/dryer.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('dryer-m03','dryer',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/dryer.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('dryer-m04','dryer',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/dryer.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('dryer-m05','dryer',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/dryer.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('dryer-m06','dryer',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/dryer.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('dryer-m07','dryer',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/dryer.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('dryer-m08','dryer',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/dryer.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('log-yard-m01','log-yard',1,'집재장치의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/log-yard.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('log-yard-m02','log-yard',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/log-yard.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('log-yard-m03','log-yard',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/log-yard.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('log-yard-m04','log-yard',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/log-yard.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('log-yard-m05','log-yard',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/log-yard.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('log-yard-m06','log-yard',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/log-yard.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('log-yard-m07','log-yard',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/log-yard.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('log-yard-m08','log-yard',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/log-yard.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('press-m01','press',1,'프레스의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/press.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('press-m02','press',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/press.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('press-m03','press',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/press.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('press-m04','press',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/press.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('press-m05','press',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/press.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('press-m06','press',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/press.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('press-m07','press',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/press.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('press-m08','press',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/press.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('woodworking-m01','woodworking',1,'목재가공기계의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/woodworking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('woodworking-m02','woodworking',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/woodworking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('woodworking-m03','woodworking',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/woodworking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('woodworking-m04','woodworking',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/woodworking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('woodworking-m05','woodworking',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/woodworking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('woodworking-m06','woodworking',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/woodworking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('woodworking-m07','woodworking',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/woodworking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('woodworking-m08','woodworking',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/woodworking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('loading-machine-m01','loading-machine',1,'운반·하역기계의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/loading-machine.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('loading-machine-m02','loading-machine',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/loading-machine.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('loading-machine-m03','loading-machine',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/loading-machine.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('loading-machine-m04','loading-machine',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/loading-machine.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('loading-machine-m05','loading-machine',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/loading-machine.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('loading-machine-m06','loading-machine',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/loading-machine.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('loading-machine-m07','loading-machine',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/loading-machine.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('loading-machine-m08','loading-machine',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/loading-machine.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('crane-m01','crane',1,'크레인 양중의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/crane.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('crane-m02','crane',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/crane.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('crane-m03','crane',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/crane.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('crane-m04','crane',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/crane.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('crane-m05','crane',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/crane.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('crane-m06','crane',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/crane.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('crane-m07','crane',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/crane.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('crane-m08','crane',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/crane.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('lift-gondola-m01','lift-gondola',1,'건설용 리프트·곤돌라의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/lift-gondola.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('lift-gondola-m02','lift-gondola',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/lift-gondola.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('lift-gondola-m03','lift-gondola',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/lift-gondola.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('lift-gondola-m04','lift-gondola',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/lift-gondola.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('lift-gondola-m05','lift-gondola',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/lift-gondola.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('lift-gondola-m06','lift-gondola',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/lift-gondola.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('lift-gondola-m07','lift-gondola',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/lift-gondola.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('lift-gondola-m08','lift-gondola',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/lift-gondola.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('foundry-m01','foundry',1,'주물·단조의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/foundry.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('foundry-m02','foundry',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/foundry.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('foundry-m03','foundry',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/foundry.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('foundry-m04','foundry',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/foundry.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('foundry-m05','foundry',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/foundry.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('foundry-m06','foundry',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/foundry.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('foundry-m07','foundry',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/foundry.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('foundry-m08','foundry',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/foundry.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('electrical-m01','electrical',1,'정전·활선작업의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/electrical.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('electrical-m02','electrical',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/electrical.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('electrical-m03','electrical',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/electrical.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('electrical-m04','electrical',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/electrical.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('electrical-m05','electrical',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/electrical.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('electrical-m06','electrical',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/electrical.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('electrical-m07','electrical',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/electrical.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('electrical-m08','electrical',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/electrical.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-breaker-m01','concrete-breaker',1,'콘크리트 파쇄의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/concrete-breaker.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-breaker-m02','concrete-breaker',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/concrete-breaker.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-breaker-m03','concrete-breaker',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/concrete-breaker.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-breaker-m04','concrete-breaker',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/concrete-breaker.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-breaker-m05','concrete-breaker',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/concrete-breaker.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-breaker-m06','concrete-breaker',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/concrete-breaker.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-breaker-m07','concrete-breaker',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/concrete-breaker.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-breaker-m08','concrete-breaker',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/concrete-breaker.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('excavation-m01','excavation',1,'지반 굴착의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('excavation-m02','excavation',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('excavation-m03','excavation',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('excavation-m04','excavation',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('excavation-m05','excavation',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('excavation-m06','excavation',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('excavation-m07','excavation',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('excavation-m08','excavation',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('earth-retaining-m01','earth-retaining',1,'흙막이·동바리 보강의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/earth-retaining.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('earth-retaining-m02','earth-retaining',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/earth-retaining.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('earth-retaining-m03','earth-retaining',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/earth-retaining.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('earth-retaining-m04','earth-retaining',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/earth-retaining.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('earth-retaining-m05','earth-retaining',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/earth-retaining.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('earth-retaining-m06','earth-retaining',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/earth-retaining.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('earth-retaining-m07','earth-retaining',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/earth-retaining.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('earth-retaining-m08','earth-retaining',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/earth-retaining.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tunnel-m01','tunnel',1,'터널 굴착의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/tunnel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tunnel-m02','tunnel',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/tunnel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tunnel-m03','tunnel',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/tunnel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tunnel-m04','tunnel',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/tunnel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tunnel-m05','tunnel',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/tunnel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tunnel-m06','tunnel',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/tunnel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tunnel-m07','tunnel',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/tunnel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tunnel-m08','tunnel',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/tunnel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('rock-excavation-m01','rock-excavation',1,'암석 굴착의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/rock-excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('rock-excavation-m02','rock-excavation',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/rock-excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('rock-excavation-m03','rock-excavation',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/rock-excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('rock-excavation-m04','rock-excavation',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/rock-excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('rock-excavation-m05','rock-excavation',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/rock-excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('rock-excavation-m06','rock-excavation',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/rock-excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('rock-excavation-m07','rock-excavation',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/rock-excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('rock-excavation-m08','rock-excavation',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/rock-excavation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('stacking-m01','stacking',1,'높이 2m 적재·해체의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/stacking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('stacking-m02','stacking',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/stacking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('stacking-m03','stacking',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/stacking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('stacking-m04','stacking',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/stacking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('stacking-m05','stacking',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/stacking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('stacking-m06','stacking',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/stacking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('stacking-m07','stacking',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/stacking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('stacking-m08','stacking',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/stacking.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('ship-cargo-m01','ship-cargo',1,'선박 화물 하역의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/ship-cargo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('ship-cargo-m02','ship-cargo',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/ship-cargo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('ship-cargo-m03','ship-cargo',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/ship-cargo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('ship-cargo-m04','ship-cargo',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/ship-cargo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('ship-cargo-m05','ship-cargo',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/ship-cargo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('ship-cargo-m06','ship-cargo',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/ship-cargo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('ship-cargo-m07','ship-cargo',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/ship-cargo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('ship-cargo-m08','ship-cargo',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/ship-cargo.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('formwork-shoring-m01','formwork-shoring',1,'거푸집 동바리의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/formwork-shoring.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('formwork-shoring-m02','formwork-shoring',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/formwork-shoring.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('formwork-shoring-m03','formwork-shoring',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/formwork-shoring.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('formwork-shoring-m04','formwork-shoring',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/formwork-shoring.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('formwork-shoring-m05','formwork-shoring',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/formwork-shoring.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('formwork-shoring-m06','formwork-shoring',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/formwork-shoring.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('formwork-shoring-m07','formwork-shoring',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/formwork-shoring.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('formwork-shoring-m08','formwork-shoring',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/formwork-shoring.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('scaffold-m01','scaffold',1,'비계 조립·해체의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/scaffold.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('scaffold-m02','scaffold',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/scaffold.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('scaffold-m03','scaffold',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/scaffold.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('scaffold-m04','scaffold',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/scaffold.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('scaffold-m05','scaffold',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/scaffold.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('scaffold-m06','scaffold',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/scaffold.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('scaffold-m07','scaffold',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/scaffold.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('scaffold-m08','scaffold',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/scaffold.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('steel-frame-m01','steel-frame',1,'철골 조립·해체의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/steel-frame.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('steel-frame-m02','steel-frame',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/steel-frame.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('steel-frame-m03','steel-frame',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/steel-frame.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('steel-frame-m04','steel-frame',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/steel-frame.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('steel-frame-m05','steel-frame',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/steel-frame.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('steel-frame-m06','steel-frame',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/steel-frame.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('steel-frame-m07','steel-frame',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/steel-frame.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('steel-frame-m08','steel-frame',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/steel-frame.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('wood-structure-m01','wood-structure',1,'목조건축 지붕·외벽의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/wood-structure.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('wood-structure-m02','wood-structure',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/wood-structure.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('wood-structure-m03','wood-structure',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/wood-structure.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('wood-structure-m04','wood-structure',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/wood-structure.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('wood-structure-m05','wood-structure',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/wood-structure.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('wood-structure-m06','wood-structure',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/wood-structure.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('wood-structure-m07','wood-structure',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/wood-structure.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('wood-structure-m08','wood-structure',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/wood-structure.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-demolition-m01','concrete-demolition',1,'콘크리트 구조물 해체의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/concrete-demolition.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-demolition-m02','concrete-demolition',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/concrete-demolition.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-demolition-m03','concrete-demolition',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/concrete-demolition.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-demolition-m04','concrete-demolition',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/concrete-demolition.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-demolition-m05','concrete-demolition',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/concrete-demolition.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-demolition-m06','concrete-demolition',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/concrete-demolition.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-demolition-m07','concrete-demolition',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/concrete-demolition.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('concrete-demolition-m08','concrete-demolition',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/concrete-demolition.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-erect-m01','tower-crane-erect',1,'타워크레인 설치·해체의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/tower-crane-erect.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-erect-m02','tower-crane-erect',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/tower-crane-erect.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-erect-m03','tower-crane-erect',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/tower-crane-erect.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-erect-m04','tower-crane-erect',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/tower-crane-erect.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-erect-m05','tower-crane-erect',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/tower-crane-erect.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-erect-m06','tower-crane-erect',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/tower-crane-erect.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-erect-m07','tower-crane-erect',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/tower-crane-erect.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-erect-m08','tower-crane-erect',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/tower-crane-erect.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('boiler-m01','boiler',1,'보일러의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/boiler.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('boiler-m02','boiler',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/boiler.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('boiler-m03','boiler',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/boiler.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('boiler-m04','boiler',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/boiler.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('boiler-m05','boiler',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/boiler.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('boiler-m06','boiler',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/boiler.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('boiler-m07','boiler',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/boiler.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('boiler-m08','boiler',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/boiler.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('pressure-vessel-m01','pressure-vessel',1,'압력용기의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/pressure-vessel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('pressure-vessel-m02','pressure-vessel',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/pressure-vessel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('pressure-vessel-m03','pressure-vessel',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/pressure-vessel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('pressure-vessel-m04','pressure-vessel',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/pressure-vessel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('pressure-vessel-m05','pressure-vessel',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/pressure-vessel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('pressure-vessel-m06','pressure-vessel',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/pressure-vessel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('pressure-vessel-m07','pressure-vessel',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/pressure-vessel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('pressure-vessel-m08','pressure-vessel',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/pressure-vessel.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('radiation-m01','radiation',1,'방사선 작업의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/radiation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('radiation-m02','radiation',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/radiation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('radiation-m03','radiation',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/radiation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('radiation-m04','radiation',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/radiation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('radiation-m05','radiation',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/radiation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('radiation-m06','radiation',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/radiation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('radiation-m07','radiation',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/radiation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('radiation-m08','radiation',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/radiation.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-space-m01','confined-space',1,'밀폐공간 작업의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/confined-space.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-space-m02','confined-space',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/confined-space.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-space-m03','confined-space',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/confined-space.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-space-m04','confined-space',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/confined-space.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-space-m05','confined-space',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/confined-space.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-space-m06','confined-space',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/confined-space.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-space-m07','confined-space',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/confined-space.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('confined-space-m08','confined-space',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/confined-space.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hazardous-substance-m01','hazardous-substance',1,'허가·관리대상 유해물질의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/hazardous-substance.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hazardous-substance-m02','hazardous-substance',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/hazardous-substance.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hazardous-substance-m03','hazardous-substance',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/hazardous-substance.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hazardous-substance-m04','hazardous-substance',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/hazardous-substance.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hazardous-substance-m05','hazardous-substance',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/hazardous-substance.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hazardous-substance-m06','hazardous-substance',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/hazardous-substance.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hazardous-substance-m07','hazardous-substance',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/hazardous-substance.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hazardous-substance-m08','hazardous-substance',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/hazardous-substance.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('robot-m01','robot',1,'로봇작업의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/robot.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('robot-m02','robot',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/robot.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('robot-m03','robot',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/robot.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('robot-m04','robot',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/robot.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('robot-m05','robot',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/robot.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('robot-m06','robot',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/robot.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('robot-m07','robot',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/robot.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('robot-m08','robot',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/robot.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('asbestos-m01','asbestos',1,'석면 해체·제거의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/asbestos.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('asbestos-m02','asbestos',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/asbestos.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('asbestos-m03','asbestos',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/asbestos.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('asbestos-m04','asbestos',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/asbestos.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('asbestos-m05','asbestos',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/asbestos.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('asbestos-m06','asbestos',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/asbestos.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('asbestos-m07','asbestos',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/asbestos.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('asbestos-m08','asbestos',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/asbestos.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hot-work-m01','hot-work',1,'화재위험작업의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/hot-work.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hot-work-m02','hot-work',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/hot-work.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hot-work-m03','hot-work',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/hot-work.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hot-work-m04','hot-work',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/hot-work.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hot-work-m05','hot-work',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/hot-work.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hot-work-m06','hot-work',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/hot-work.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hot-work-m07','hot-work',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/hot-work.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('hot-work-m08','hot-work',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/hot-work.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-signal-m01','tower-crane-signal',1,'타워크레인 신호의 작업 범위와 재해 유형',60,'','{"source": "data/edu/jobs/tower-crane-signal.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-signal-m02','tower-crane-signal',2,'관련 법령·기준과 작업계획',60,'','{"source": "data/edu/jobs/tower-crane-signal.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-signal-m03','tower-crane-signal',3,'위험 메커니즘과 기술기준',60,'','{"source": "data/edu/jobs/tower-crane-signal.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-signal-m04','tower-crane-signal',4,'작업 전 준비와 점검',60,'','{"source": "data/edu/jobs/tower-crane-signal.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-signal-m05','tower-crane-signal',5,'작업 중 안전작업방법',60,'','{"source": "data/edu/jobs/tower-crane-signal.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-signal-m06','tower-crane-signal',6,'보호구·계측기·방호장치',60,'','{"source": "data/edu/jobs/tower-crane-signal.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-signal-m07','tower-crane-signal',7,'비상대응·구조·사후관리',60,'','{"source": "data/edu/jobs/tower-crane-signal.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;

insert into public.hse_edu_modules (id,course_id,module_no,title,minutes,goal,content)
values ('tower-crane-signal-m08','tower-crane-signal',8,'사고사례 분석과 현장 적용',60,'','{"source": "data/edu/jobs/tower-crane-signal.json", "slides": 6}'::jsonb)
on conflict (course_id,module_no) do update set title=excluded.title, minutes=excluded.minutes, goal=excluded.goal, content=excluded.content;


-- 5) 되돌리기 (필요할 때만 주석을 풀어 실행)
-- drop table if exists public.hse_edu_certificates;
-- drop table if exists public.hse_edu_progress;
-- drop table if exists public.hse_edu_enrollments;
-- drop table if exists public.hse_edu_modules;
-- drop table if exists public.hse_edu_courses;
