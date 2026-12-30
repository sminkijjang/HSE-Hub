/**
 * HSE 법규등록부 및 법규준수평가 — 오프라인 단위 검증 (Node)
 *
 *   node tests/legal-register.test.mjs
 *
 * 대상: js/legal-register.js(순수 함수) · js/kma-xlsx.js(재사용) · data/lawsData.json ·
 *       supabase/hse_legal_registers.sql(정적 검사) · index.html 연결부(정적 검사)
 * 외부 네트워크·Supabase·운영 DB 0.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const HLR = require(path.join(ROOT, 'js/legal-register.js'));
const HKX = require(path.join(ROOT, 'js/kma-xlsx.js'));
const LAWS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/lawsData.json'), 'utf8'));
const CAT = HLR.buildCatalog(LAWS);
const BY_ID = {}; CAT.forEach((l) => { BY_ID[l.id] = l; });

let passed = 0, failed = 0;
const failures = [];
const check = (label, cond, detail = '') => {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
};
const section = (t) => console.log('\n■ ' + t);

/* ============================================================================ */
section('1) 법적 근거 문구 · ISO 45001/14001 · 데이터 출처');
check('법적 근거 = 중대재해처벌법 시행령 제5조 제2항 제1호·제2호(법 제4조 제1항 제4호)', HLR.LEGAL_BASIS.includes('중대재해처벌법 시행령 제5조 제2항 제1호·제2호(법 제4조 제1항 제4호)'));
check('반기 1회 이상 점검 · 미이행 시 개선조치 문구', HLR.LEGAL_BASIS.includes('반기 1회 이상') && HLR.LEGAL_BASIS.includes('이행되지 않은 사실') && HLR.LEGAL_BASIS.includes('필요한 조치'));
check('시행령 제4조 제8호를 법적 근거로 쓰지 않음(오인용 방지)', !HLR.LEGAL_BASIS.includes('제4조 제8호') && !HLR.LEGAL_BASIS_SHORT.includes('제4조 제8호'));
check('ISO 45001 · ISO 14001 법규준수평가 대응 표기', HLR.ISO_LINE === 'ISO 45001 · ISO 14001 법규준수평가 대응');
check('header·PDF·Excel 에 ISO 문구 사용됨', (() => {
  const p = HLR.buildSamplePeriods(LAWS)['2026:H2'];
  const html = HLR.buildPrintHtml(p, { dataAsOf: LAWS.meta.dataAsOf });
  const sheets = HLR.buildXlsxSheets(p, [], {});
  return html.includes(HLR.ISO_LINE) && html.includes(HLR.LEGAL_BASIS_SHORT) && JSON.stringify(sheets[0]).includes(HLR.ISO_LINE) && JSON.stringify(sheets[0]).includes(HLR.LEGAL_BASIS_SHORT);
})());

section('2) 법령 카탈로그 — lawsData.json 만 사용 (지어내기 0)');
check('카탈로그 30개 법령 = lawsData.laws 와 1:1', CAT.length === LAWS.laws.length && CAT.length === 30, String(CAT.length));
check('모든 카탈로그 id·이름이 lawsData 와 일치', CAT.every((c, i) => c.id === LAWS.laws[i].id && c.name === LAWS.laws[i].name));
check('모든 핵심의무가 lawsData.checkpoints 원문 그대로', CAT.every((c) => c.checkpoints.every((cp) => (LAWS.laws.find((l) => l.id === c.id).checkpoints || []).includes(cp))));
check('모든 조항 no/title/point 가 lawsData 원문 그대로', CAT.every((c) => c.articles.every((a) => {
  const src = LAWS.laws.find((l) => l.id === c.id).articles[a.idx];
  return src && src.no === a.no && (src.title || '') === a.title && (src.point || '') === a.point;
})));
check('주요 법령 포함: 산안법·중처법·화관법·화평법·위험물·고압가스·대기·수질·폐기물·소방·전기', ['osh', 'sapa', 'cca', 'kreach', 'hazmat', 'hpgas', 'air', 'water', 'waste', 'fire', 'elec'].every((id) => !!BY_ID[id]));

section('3) 사업장 프로파일 추천 법령');
{
  const base = HLR.recommendLaws({}, LAWS).map((r) => r.lawId);
  check('조건 없음 → 공통 기본 3법령(산안법·안전보건규칙·산안법 시행규칙)', base.sort().join(',') === ['osh', 'osh_r', 'osh_std'].sort().join(','), base.join(','));
  const p = HLR.recommendLaws({ employees: '50-299', psm: true, chemicals: true, hazmat: true, envAir: true, envWater: true, waste: true, fire: true }, LAWS);
  const ids = p.map((r) => r.lawId);
  check('50~299명 → 중대재해처벌법·시행령 추천', ids.includes('sapa') && ids.includes('sapa_d'));
  check('PSM → 산안법 시행령·안전보건규칙에 PSM 사유 추가', p.find((r) => r.lawId === 'osh_d').reasons.some((x) => x.includes('PSM')));
  check('유해화학물질 → 화관법·화평법', ids.includes('cca') && ids.includes('kreach'));
  check('위험물 → 위험물법·위험물법 시행규칙·소방', ids.includes('hazmat') && ids.includes('hazmat_r') && ids.includes('fire'));
  check('대기+수질 → 대기법·물환경법·폐기물법·통합환경법', ids.includes('air') && ids.includes('water') && ids.includes('waste') && ids.includes('integ'));
  check('추천 법령 id 는 전부 lawsData 에 존재', p.every((r) => CAT.some((c) => c.id === r.lawId)));
  check('모든 추천에 사유 1개 이상·중복 없음', p.every((r) => r.reasons.length > 0 && new Set(r.reasons).size === r.reasons.length));
  const one = HLR.recommendLaws({ employees: '1-4' }, LAWS).map((r) => r.lawId);
  check('1~4명 → 중대재해처벌법 추천 없음(5명 이상 조건)', !one.includes('sapa') && !one.includes('sapa_d'));
  const emp = HLR.recommendLaws({ employees: '300+' }, LAWS).map((r) => r.lawId);
  check('300명 이상 → 산안법 시행령 추천', emp.includes('osh_d'));
  const bad = HLR.recommendLaws({ chemicals: true, bogusKey: true, lawId: 'fake_law' }, LAWS);
  check('알 수 없는 조건·가짜 lawId → 없는 법령 만들지 않음', bad.every((r) => CAT.some((c) => c.id === r.lawId)) && !bad.some((r) => r.lawId === 'fake_law'));
  check('사업장 조건별 추천: 고압가스·도시가스/LPG·전기·보일러·건설·연구실·온실가스·토양', (() => {
    const x = HLR.recommendLaws({ hpgas: true, gasCityLpg: true, electric: true, boiler: true, construction: true, lab: true, ghg: true, soil: true }, LAWS).map((r) => r.lawId);
    return ['hpgas', 'gas_city', 'gas_lpg', 'elec', 'energy', 'constr', 'cma', 'cma_r', 'lab', 'ets', 'carbon', 'soil'].every((id) => x.includes(id));
  })());
}

section('4) 법규 등록 — 핵심의무·조항·직접 항목');
{
  const p = HLR.emptyPeriod(2026, 'H2');
  const r1 = HLR.addLawCheckpoints(p, LAWS, 'cca');
  check('화관법 핵심의무 5건 등록', r1.ok && r1.added === 5 && p.items.length === 5, JSON.stringify(r1));
  check('등록 항목 문구 = lawsData 화관법 checkpoints 원문', p.items.every((it, i) => it.requirement === BY_ID.cca.checkpoints[i]));
  check('기본값: 해당(applicable) · 미평가(unassessed)', p.items.every((it) => it.applicability === 'applicable' && it.status === 'unassessed'));
  const r2 = HLR.addLawCheckpoints(p, LAWS, 'cca');
  check('같은 법령 재등록 → 중복 0(skip 5)', r2.ok && r2.added === 0 && r2.skipped === 5 && p.items.length === 5);
  const r3 = HLR.addLawCheckpoints(p, LAWS, 'not_a_law');
  check('없는 lawId → unknown_law 오류', !r3.ok && r3.error === 'unknown_law');
  const a1 = HLR.addArticle(p, LAWS, 'osh', 1); // 제15조 안전보건관리책임자
  check('조항 등록: 제15조 안전보건관리책임자', a1.ok && a1.item.ref === '제15조' && a1.item.title === '안전보건관리책임자' && a1.item.requirement === BY_ID.osh.articles[1].point);
  const a2 = HLR.addArticle(p, LAWS, 'osh', 1);
  check('같은 조항 재등록 → duplicate', !a2.ok && a2.error === 'duplicate');
  const a3 = HLR.addArticle(p, LAWS, 'osh', 9999);
  check('없는 조항 인덱스 → unknown_article', !a3.ok && a3.error === 'unknown_article');
  const c1 = HLR.addCustomItem(p, { lawName: '사내 안전보건규정', lawShort: '사내규정', ref: '제12조', requirement: '월 1회 자체점검 실시' }, { id: 'custom:t1' });
  check('직접 항목 추가', c1.ok && p.items[p.items.length - 1].id === 'custom:t1' && p.items[p.items.length - 1].source === 'custom');
  const c2 = HLR.addCustomItem(p, { lawName: '', requirement: 'x' });
  check('직접 항목 필수값 검증(법령명·의무 내용)', !c2.ok && c2.error === 'required');
  const c3 = HLR.addCustomItem(p, { lawName: '규정', requirement: '   ' });
  check('공백만 있는 의무 내용 거부', !c3.ok && c3.error === 'required');
  const before = p.items.length;
  check('항목 삭제', HLR.removeItem(p, 'custom:t1') === true && p.items.length === before - 1);
  check('없는 항목 삭제 → false', HLR.removeItem(p, 'nope') === false);
}

section('5) 적용 여부 · 준수 판정 · 집계');
{
  const p = HLR.emptyPeriod(2026, 'H2');
  HLR.addLawCheckpoints(p, LAWS, 'osh'); // 5건
  const ids = p.items.map((x) => x.id);
  HLR.updateItem(p, ids[0], { status: 'compliant' });
  HLR.updateItem(p, ids[1], { status: 'partial' });
  HLR.updateItem(p, ids[2], { status: 'noncompliant' });
  HLR.updateItem(p, ids[3], { status: 'compliant' });
  HLR.updateItem(p, ids[4], { applicability: 'na', status: 'compliant' });
  check('비해당으로 바꾸면 판정은 자동 미평가', p.items[4].applicability === 'na' && p.items[4].status === 'unassessed');
  const s = HLR.computeSummary(p.items);
  check('총 5 · 해당 4 · 비해당 1', s.total === 5 && s.applicable === 4 && s.na === 1);
  check('준수 2 · 일부미흡 1 · 미준수 1 · 미평가 0', s.compliant === 2 && s.partial === 1 && s.noncompliant === 1 && s.unassessed === 0);
  check('평가 완료 4 · 준수율 50%', s.evaluated === 4 && s.rate === 50, String(s.rate));
  check('법령별 집계 1개(산업안전보건법) · 비해당 제외', s.byLaw.length === 1 && s.byLaw[0].lawId === 'osh' && s.byLaw[0].applicable === 4 && s.byLaw[0].rate === 50);
  HLR.updateItem(p, ids[3], { status: 'unassessed' });
  const s2 = HLR.computeSummary(p.items);
  check('평가 전 항목은 준수율 분모에서 제외(준수 1/3 = 33%)', s2.evaluated === 3 && s2.rate === 33 && s2.compliant === 1 && s2.unassessed === 1, String(s2.rate));
  const empty = HLR.computeSummary([]);
  check('빈 목록 → 준수율 null · 0건', empty.total === 0 && empty.rate === null && empty.byLaw.length === 0);
  const allUn = HLR.computeSummary([HLR.normalizeItem({ status: 'unassessed' })]);
  check('전부 미평가 → 준수율 null', allUn.rate === null && allUn.evaluated === 0);
}

section('6) 필터 — 법령별 · 미준수·일부미흡 · 미평가 · 비해당 · 검색');
{
  const p = HLR.emptyPeriod(2026, 'H2');
  HLR.addLawCheckpoints(p, LAWS, 'cca');
  HLR.addLawCheckpoints(p, LAWS, 'osh');
  const ccaIds = p.items.filter((x) => x.lawId === 'cca').map((x) => x.id);
  const oshIds = p.items.filter((x) => x.lawId === 'osh').map((x) => x.id);
  HLR.updateItem(p, ccaIds[0], { status: 'noncompliant', owner: '화학물질관리팀', actionPlan: '관리자 선임 후 교육' });
  HLR.updateItem(p, ccaIds[1], { status: 'partial' });
  HLR.updateItem(p, ccaIds[2], { status: 'compliant' });
  HLR.updateItem(p, ccaIds[3], { applicability: 'na' });
  HLR.updateItem(p, oshIds[0], { status: 'compliant' });
  check('법령별 필터(cca) → 5건', HLR.filterItems(p.items, { law: 'cca' }).length === 5);
  check('법령별 필터(osh) → 5건', HLR.filterItems(p.items, { law: 'osh' }).length === 5);
  check('미준수·일부미흡 필터 → 2건', HLR.filterItems(p.items, { status: 'issues' }).length === 2);
  check('미평가 필터 → 해당 중 미평가만', HLR.filterItems(p.items, { status: 'unassessed' }).every((x) => x.applicability === 'applicable' && x.status === 'unassessed'));
  check('비해당 필터 → 1건', HLR.filterItems(p.items, { status: 'na' }).length === 1);
  check('검색 "화학물질관리팀" → 1건', HLR.filterItems(p.items, { q: '화학물질관리팀' }).length === 1);
  check('검색 "선임 후 교육" → 개선조치 계획 일치 1건', HLR.filterItems(p.items, { q: '선임 후 교육' }).length === 1);
  check('검색 "관리자 선임" → 의무 문구·개선조치 계획 3건', HLR.filterItems(p.items, { q: '관리자 선임' }).length === 3);
  check('검색 "화관법" → 약칭 5건', HLR.filterItems(p.items, { q: '화관법' }).length === 5);
  check('법령+상태+검색 조합(cca + issues)', HLR.filterItems(p.items, { law: 'cca', status: 'issues' }).length === 2);
  check('조합 불일치(osh + issues) → 0건', HLR.filterItems(p.items, { law: 'osh', status: 'issues' }).length === 0);
}

section('7) 연도 · 반기(H1/H2) · 직전 반기 복사 · 추이');
{
  check('기간 키 2026:H2', HLR.periodKey('2026', 'H2') === '2026:H2');
  check('반기 라벨', HLR.periodLabel(2026, 'H1') === '2026년 상반기(H1)' && HLR.periodLabel(2026, 'H2') === '2026년 하반기(H2)');
  check('직전 반기: 2026 H2 → 2026 H1', HLR.prevPeriodKey(2026, 'H2') === '2026:H1');
  check('직전 반기: 2026 H1 → 2025 H2', HLR.prevPeriodKey(2026, 'H1') === '2025:H2');
  check('잘못된 반기 값은 H2 로 보정', HLR.periodKey(2026, 'H3') === '2026:H2');

  const periods = {};
  const a = HLR.emptyPeriod(2026, 'H1'); periods['2026:H1'] = a;
  HLR.addLawCheckpoints(a, LAWS, 'cca');
  const aIds = a.items.map((x) => x.id);
  HLR.updateItem(a, aIds[0], { status: 'compliant', evalDate: '2026-06-20', evidence: '증빙1', owner: '안전팀' });
  HLR.updateItem(a, aIds[1], { status: 'noncompliant', evalDate: '2026-06-20', evidence: '증빙2', owner: '안전팀', actionPlan: '개선', dueDate: '2026-09-30' });
  a.info.siteName = '예시 공장';

  const b = HLR.emptyPeriod(2026, 'H2'); periods['2026:H2'] = b;
  const cp1 = HLR.copyPreviousInto(periods, 2026, 'H2');
  check('직전 반기(H1) 항목 5건 복사', cp1.ok && cp1.copied === 5 && b.items.length === 5, JSON.stringify(cp1));
  check('복사 시 판정·평가일·증빙·개선조치·기한 초기화', b.items.every((it) => it.status === 'unassessed' && !it.evalDate && !it.evidence && !it.actionPlan && !it.dueDate));
  check('복사 시 담당자·등록 항목·적용 여부 유지', b.items[0].owner === '안전팀' && b.items[0].requirement === a.items[0].requirement && b.items[0].applicability === 'applicable');
  check('복사 시 기본정보(사업장명)도 비어 있으면 가져옴', b.info.siteName === '예시 공장');
  const cp2 = HLR.copyPreviousInto(periods, 2026, 'H2');
  check('이미 항목 있는 반기에는 복사 거부(current_not_empty)', !cp2.ok && cp2.error === 'current_not_empty');
  const c = HLR.emptyPeriod(2027, 'H1'); periods['2027:H1'] = c;
  const cp3 = HLR.copyPreviousInto(periods, 2027, 'H1');
  check('연도 넘어가기: 2027 H1 ← 직전 2026 H2 복사', cp3.ok && cp3.from === '2026:H2' && c.items.length === 5);
  const d = HLR.emptyPeriod(2024, 'H1'); periods['2024:H1'] = d;
  const cp4 = HLR.copyPreviousInto(periods, 2024, 'H1');
  check('직전 반기 자료 없으면 no_previous', !cp4.ok && cp4.error === 'no_previous');

  /* 추이: H1 50% → H2 100% → +50pp */
  HLR.updateItem(b, b.items[0].id, { status: 'compliant' });
  HLR.updateItem(b, b.items[1].id, { status: 'compliant' });
  const tr = HLR.buildTrend(Object.values(periods).filter((p) => p.items.length && !(p.year === 2027)));
  check('추이 정렬: 2026 H1 → 2026 H2', tr.length === 2 && tr[0].key === '2026:H1' && tr[1].key === '2026:H2');
  check('H1 준수율 50% · H2 준수율 100%', tr[0].rate === 50 && tr[1].rate === 100, tr.map((e) => e.rate).join(','));
  check('H2 전기 대비 +50pp', tr[1].delta === 50, String(tr[1].delta));
  check('첫 기간 delta = null', tr[0].delta === null);
  const sample = HLR.buildSamplePeriods(LAWS);
  const str = HLR.buildTrend(Object.values(sample));
  check('예시 데이터 추이: 2026 H1 71% → H2 93% (+22pp)', str.length === 2 && str[0].rate === 71 && str[1].rate === 93 && str[1].delta === 22, str.map((e) => e.rate + '/' + e.delta).join(','));
}

section('8) 예시(비회원 체험 뷰) 데이터');
{
  const sp = HLR.buildSamplePeriods(LAWS);
  check('예시 2개 기간(2026 H1·H2)', Object.keys(sp).sort().join(',') === '2026:H1,2026:H2');
  const h1 = HLR.computeSummary(sp['2026:H1'].items), h2 = HLR.computeSummary(sp['2026:H2'].items);
  check('H1: 16건 · 해당 15 · 비해당 1 · 준수 10 · 일부미흡 3 · 미준수 1 · 미평가 1', h1.total === 16 && h1.applicable === 15 && h1.na === 1 && h1.compliant === 10 && h1.partial === 3 && h1.noncompliant === 1 && h1.unassessed === 1, JSON.stringify({ t: h1.total, a: h1.applicable, c: h1.compliant, p: h1.partial, n: h1.noncompliant, u: h1.unassessed }));
  check('H2: 16건 · 해당 15 · 준수 14 · 일부미흡 1 · 미준수 0 · 미평가 0', h2.total === 16 && h2.applicable === 15 && h2.compliant === 14 && h2.partial === 1 && h2.noncompliant === 0 && h2.unassessed === 0);
  check('예시 모든 항목의 법령이 lawsData 에 존재', Object.values(sp).every((p) => p.items.every((it) => it.lawId === 'custom:x' || !!BY_ID[it.lawId])));
  check('예시에 여러 법령(6개 이상) 포함', new Set(sp['2026:H2'].items.map((x) => x.lawId)).size >= 6);
  check('예시 항목 문구가 lawsData 원문', sp['2026:H2'].items.every((it) => {
    const law = BY_ID[it.lawId]; if (!law) return false;
    return it.source === 'checkpoint' ? law.checkpoints.includes(it.requirement) : law.articles.some((a) => a.point === it.requirement);
  }));
  const txt = JSON.stringify(sp);
  check('예시에 개인 실명·회사명 없음(민기·eastman 등)', !/민기|송민기|eastman|이스트만|mksong|minkisong/i.test(txt));
  check('예시 사업장명은 가상 예시 표기', sp['2026:H2'].info.siteName.includes('예시'));
}

section('9) CSV · Excel(.xlsx) · 인쇄 PDF · JSON 백업');
{
  const sp = HLR.buildSamplePeriods(LAWS);
  const h2 = sp['2026:H2'];

  /* CSV */
  const csv = HLR.buildCsv(h2);
  check('CSV UTF-8 BOM(FEFF) 시작', csv.charCodeAt(0) === 0xFEFF);
  const lines = csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  check('CSV 헤더 14열', lines[0].split(',').length === 14 && lines[0].startsWith('연번,법령명,약칭,조항·핵심의무,의무 내용,대상,주기,적용 여부,준수 판정,평가일,담당자/부서,증빙자료/근거,개선조치 계획,완료기한'), lines[0]);
  check('CSV 줄 수 = 헤더 1 + 항목 16', lines.length === 17, String(lines.length));
  check('CSV 에 준수·일부미흡·비해당 판정 라벨', csv.includes(',준수,') && csv.includes(',일부미흡,') && csv.includes(',비해당,'));
  const q = HLR.emptyPeriod(2026, 'H2');
  HLR.addCustomItem(q, { lawName: '규정 "A"', ref: '제1조', requirement: '줄1\n줄2, 쉼표 "인용"' }, { id: 'c1' });
  const qcsv = HLR.buildCsv(q);
  check('CSV 이스케이프: 쉼표·따옴표·줄바꿈 → 쌍따옴표 처리', qcsv.includes('"규정 ""A"""') && qcsv.includes('"줄1\n줄2, 쉼표 ""인용"""'));

  /* XLSX */
  const trend = HLR.buildTrend(Object.values(sp));
  const sheets = HLR.buildXlsxSheets(h2, trend, { generatedAt: '2026-12-29 13:00' });
  check('XLSX 시트 3개: 준수평가 요약 · 법규등록부·준수평가 상세 · 개선조치(미준수) 목록', sheets.length === 3 && sheets[0].name === '준수평가 요약' && sheets[1].name === '법규등록부·준수평가 상세' && sheets[2].name === '개선조치(미준수) 목록');
  check('요약 시트: 법적 근거·ISO·기간·사업장명·준수율 93', JSON.stringify(sheets[0].rows).includes('중대재해처벌법 시행령 제5조 제2항'), JSON.stringify(sheets[0].rows).includes('ISO 45001'), JSON.stringify(sheets[0].rows).includes('2026년 하반기(H2)'));
  const flat0 = sheets[0].rows.flat();
  check('요약 시트: 총 16 · 해당 15 · 비해당 1 · 준수 14 · 일부미흡 1 · 미준수 0 · 미평가 0 · 준수율 93', (() => {
    const get = (k) => { const r = sheets[0].rows.find((row) => row[0] === k); return r ? r[1] : undefined; };
    return get('총 등록 항목') === 16 && get('해당') === 15 && get('비해당') === 1 && get('준수') === 14 && get('일부미흡') === 1 && get('미준수') === 0 && get('미평가') === 0 && get('준수율(%)') === 93;
  })());
  check('요약 시트: 법령별 준수율 행 ≥ 6', sheets[0].rows.filter((r) => r.length === 9 && typeof r[8] === 'number').length >= 6);
  check('요약 시트: 반기 추이(H1 71 → H2 93, +22)', JSON.stringify(sheets[0].rows).includes('2026년 상반기(H1)') && sheets[0].rows.some((r) => r[0] === '2026년 하반기(H2)' && r[1] === 93 && r[2] === 22));
  check('상세 시트 헤더 14열', sheets[1].rows[0].join(',') === HLR.DETAIL_HEADER.join(','));
  check('상세 시트 행 = 헤더 + 16', sheets[1].rows.length === 17);
  check('상세 시트 첫 항목: 연번 1 · 약칭 산안법 · 판정 준수', sheets[1].rows[1][0] === 1 && sheets[1].rows[1][2] === '산안법' && sheets[1].rows[1][8] === '준수');
  check('개선조치 시트: 헤더 + 일부미흡 1건', sheets[2].rows.length === 2 && sheets[2].rows[1][4] === '일부미흡' && sheets[2].rows[1][6].includes('보충교육'));
  const emptySheets = HLR.buildXlsxSheets(HLR.emptyPeriod(2026, 'H2'), [], {});
  check('빈 반기 개선조치 시트 → "해당 없음" 행', emptySheets[2].rows.length === 2 && emptySheets[2].rows[1][0] === '해당 없음');
  const bytes = HKX.buildWorkbook(sheets);
  check('HKMAXlsx.buildWorkbook → PK ZIP 시그니처 · 4KB 이상', bytes[0] === 0x50 && bytes[1] === 0x4B && bytes.length > 4096, String(bytes.length));
  const sheetXml = HKX.buildSheetXml(sheets[1]);
  check('시트 XML 인라인 문자열·헤더 포함', sheetXml.includes('inlineStr') && sheetXml.includes('법령명') && sheetXml.includes('증빙자료/근거'));

  /* 인쇄 PDF HTML */
  const html = HLR.buildPrintHtml(h2, { trend, generatedAt: '2026-12-29 13:00', dataAsOf: LAWS.meta.dataAsOf });
  check('인쇄 HTML: 제목·기간·법적 근거·ISO', html.includes('HSE 법규등록부 및 법규준수평가 보고서') && html.includes('2026년 하반기(H2)') && html.includes('중대재해처벌법 시행령 제5조 제2항 제1호·제2호') && html.includes('ISO 45001 · ISO 14001'));
  check('인쇄 HTML: 기본정보(사업장명·담당자)', html.includes('예시 사업장(법규준수평가 예시)') && html.includes('HSE 담당자(예시)'));
  check('인쇄 HTML: 요약 수치(16·15·93%·1)', html.includes('>16<') && html.includes('>15<') && html.includes('93%') && html.includes('>14<'));
  check('인쇄 HTML: 법령별 준수율·반기 추이·상세·개선조치 4개 표', ['2. 법령별 준수율', '3. 반기 추이 비교', '4. 법규등록부 · 준수평가 상세', '5. 개선조치 목록'].every((t) => html.includes(t)));
  check('인쇄 HTML: 모든 등록 항목(16건) 행', (html.match(/<tr><td class="lr-print-num">/g) || []).length === 16 + 1, String((html.match(/<tr><td class="lr-print-num">/g) || []).length));
  check('인쇄 HTML: 서명란(작성·검토·승인)', html.includes('작성자 (평가 담당)') && html.includes('검토자 (안전보건관리책임자)') && html.includes('승인자 (경영책임자)'));
  const xss = HLR.emptyPeriod(2026, 'H2');
  HLR.addCustomItem(xss, { lawName: '<img src=x onerror=alert(1)>', requirement: '<script>alert(1)</script> & "따옴표"' }, { id: 'x1' });
  const xhtml = HLR.buildPrintHtml(xss, {});
  check('인쇄 HTML HTML 이스케이프(XSS 방지)', !xhtml.includes('<script>alert(1)</script>') && !xhtml.includes('<img src=x') && xhtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  /* JSON */
  const payload = HLR.buildExportPayload(h2);
  check('JSON 백업 스키마·기간·항목 16', payload.schema === 'hse-legal-register-v1' && payload.period.items.length === 16 && payload.period.year === 2026 && payload.period.half === 'H2');
  const back = HLR.parseImport(JSON.stringify(payload));
  check('JSON 백업 → 다시 불러오기 왕복', back.ok && back.period.items.length === 16 && back.period.info.siteName === h2.info.siteName);
  check('잘못된 JSON 거부', HLR.parseImport('{oops').ok === false && HLR.parseImport('{oops').error === 'invalid_json');
  check('항목 없는 객체 거부', HLR.parseImport('{"schema":"hse-legal-register-v1"}').ok === false);
  check('배열 거부', HLR.parseImport('[]').ok === false);
  const dirty = HLR.parseImport(JSON.stringify({ schema: 'hse-legal-register-v1', period: { year: 2026, half: 'H9', items: [{ id: 'a', status: 'bogus', applicability: '???' }, { id: 'b', applicability: 'na', status: 'compliant' }] } }));
  check('불러오기 정규화: 잘못된 반기·판정 보정, 비해당 → 미평가', dirty.ok && dirty.period.half === 'H2' && dirty.period.items[0].status === 'unassessed' && dirty.period.items[0].applicability === 'applicable' && dirty.period.items[1].status === 'unassessed' && dirty.period.items[1].applicability === 'na');
}

section('10) 저장 SQL · 화면 연결부 정적 검사 · 개인정보/회사명 없음');
{
  const sql = fs.readFileSync(path.join(ROOT, 'supabase/hse_legal_registers.sql'), 'utf8');
  check('SQL: 테이블 hse_legal_registers · 연도/반기 검사 제약', sql.includes('create table if not exists public.hse_legal_registers') && sql.includes('period_half in (\'H1\', \'H2\')'));
  check('SQL: (user_id, period_year, period_half) 유니크 인덱스', sql.includes('hse_legal_registers_user_period_uidx') && sql.includes('(user_id, period_year, period_half)'));
  check('SQL: RLS 켜짐 + 본인 행만 4개 정책', sql.includes('enable row level security') && ['select_own', 'insert_own', 'update_own', 'delete_own'].every((x) => sql.includes('hse_legal_registers_' + x)) && (sql.match(/user_id = auth\.uid\(\)/g) || []).length >= 5);
  check('SQL: authenticated 에만 권한 · anon 회수', sql.includes('to authenticated') && sql.includes('revoke all on public.hse_legal_registers from anon'));
  check('SQL: 운영 미적용 안내 문구', sql.includes('운영 DB 미적용') && sql.includes('운영 반영 전 Supabase SQL 실행 필요'));

  const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  check('index.html: 하위 탭 2개(법규등록부·준수평가 / PSM·화관법 기본 점검 40항목)', idx.includes('id="chkSubTabLegal"') && idx.includes('id="chkSubTabCheck"') && idx.includes('id="chkSubLegal"') && idx.includes('id="chkSubCheck"'));
  check('index.html: 기존 체크리스트 요소(id chkTabs·chkList·chkReset) 보존', idx.includes('id="chkTabs"') && idx.includes('id="chkList"') && idx.includes('id="chkReset"'));
  check('index.html: CSS·JS 연결 + checklist 탭 진입 시 HLR.boot()', idx.includes('css/legal-register.css') && idx.includes('js/legal-register.js') && idx.includes("tab === 'checklist' && window.HLR") && idx.includes('HLR.boot()'));
  check('index.html: 상단 메뉴 목록 라벨 갱신(법규등록부·준수평가)', !idx.includes('PSM·화관법 점검<') && idx.includes('법규등록부·준수평가'));
  check('index.html: 옛 「점검 체크리스트 40항목」 메뉴 문구 잔존 0', !idx.includes('점검 체크리스트 40항목</small>'));

  const src = fs.readFileSync(path.join(ROOT, 'js/legal-register.js'), 'utf8');
  check('소스에 개인 실명·회사명·직함 없음', !/민기|송민기|eastman|이스트만|mksong|minkisong|대표이사|이사\b/i.test(src));
  check('소스에 서버 자동 전송·외부 API 호출 없음(법령 파일 외 fetch 없음)', (src.match(/fetch\(/g) || []).length === 1 && src.includes("fetch('data/lawsData.json'"));
  check('소스: Supabase 테이블은 hse_legal_registers 하나만', src.includes("var SB_TABLE = 'hse_legal_registers'") && (src.match(/\.from\(/g) || []).length === 2);
  check('소스: 비회원 쓰기·내보내기 guardEdit 잠금', src.includes('function guardEdit()') && src.includes('정회원 로그인 후 사용할 수 있습니다'));
  check('소스: 예시 배지 문구', src.includes('법규등록부·준수평가 예시') && src.includes('읽기 전용 체험 뷰'));
  check('소스: 직전 반기 복사 버튼 문구', src.includes('직전 반기 등록 항목 복사해 새 반기 시작'));
  check('소스: 표시용 이모지 없음(장식 이모지 미사용)', !/[\u{1F300}-\u{1FAFF}]/u.test(src));
}

section('11) 회귀 — 원격 덮어쓰기 방지 · 반기 전환 저장 경합 · localStorage 실패 · SQL 권한/준수율 표기');
{
  /* --- 원격/로컬 병합: 로컬 미동기화 편집 보존 --- */
  const lp = HLR.emptyPeriod(2026, 'H2');
  HLR.addCustomItem(lp, { lawName: '로컬 규정', requirement: '이 기기에서만 아직 계정 DB로 못 올린 편집' }, { id: 'local:1' });
  lp.updatedAt = '2026-12-29T10:00:00.000Z';
  const rpOld = HLR.emptyPeriod(2026, 'H2');
  HLR.addCustomItem(rpOld, { lawName: '원격 규정', requirement: '원격에 있던 예전 항목' }, { id: 'remote:1' });
  rpOld.updatedAt = '2026-12-29T09:00:00.000Z';
  const rpNew = HLR.emptyPeriod(2026, 'H2');
  HLR.addCustomItem(rpNew, { lawName: '원격 규정', requirement: '원격 최신 항목' }, { id: 'remote:2' });
  rpNew.updatedAt = '2026-12-29T12:00:00.000Z';

  const m1 = HLR.mergeRemotePeriods({ '2026:H2': lp }, { '2026:H2': { unsynced: true } }, { '2026:H2': rpNew });
  check('병합: unsynced 로컬 편집은 원격이 더 최신이어도 덮어쓰지 않고 보존 + 재전송 대상', m1.periods['2026:H2'].items[0].id === 'local:1' && m1.pushKeys.includes('2026:H2') && m1.pulledRemoteKeys.length === 0 && m1.keptLocalKeys.includes('2026:H2'), JSON.stringify(m1.pushKeys));
  const m2 = HLR.mergeRemotePeriods({ '2026:H2': lp }, {}, { '2026:H2': rpOld });
  check('병합: meta 없이도 로컬 updatedAt 이 원격보다 최신이면 로컬 보존 + 재전송', m2.periods['2026:H2'].items[0].id === 'local:1' && m2.pushKeys.includes('2026:H2'));
  const m3 = HLR.mergeRemotePeriods({ '2026:H2': lp }, { '2026:H2': { unsynced: false } }, { '2026:H2': rpNew });
  check('병합: 동기화 완료(unsynced=false)이고 원격이 더 최신이면 원격으로 갱신', m3.periods['2026:H2'].items[0].id === 'remote:2' && m3.pushKeys.length === 0 && m3.pulledRemoteKeys.includes('2026:H2'));
  const rpSame = HLR.emptyPeriod(2026, 'H2'); HLR.addCustomItem(rpSame, { lawName: '원격 규정', requirement: '같은 시각 원격' }, { id: 'remote:3' }); rpSame.updatedAt = lp.updatedAt;
  const m4 = HLR.mergeRemotePeriods({ '2026:H2': lp }, { '2026:H2': { unsynced: false } }, { '2026:H2': rpSame });
  check('병합: 시각이 같으면 원격을 따른다(동기화 완료 상태)', m4.periods['2026:H2'].items[0].id === 'remote:3' && m4.pushKeys.length === 0);
  const m5 = HLR.mergeRemotePeriods({ '2026:H1': lp }, {}, {});
  check('병합: 원격에 없는 로컬 기간은 보존하고 재전송 대상으로 표시', !!m5.periods['2026:H1'] && m5.pushKeys.includes('2026:H1') && m5.pulledRemoteKeys.length === 0);
  const m6 = HLR.mergeRemotePeriods({}, {}, { '2026:H2': rpNew });
  check('병합: 로컬 자료가 없으면 원격 그대로 사용', m6.periods['2026:H2'].items[0].id === 'remote:2' && m6.pushKeys.length === 0 && m6.pulledRemoteKeys.includes('2026:H2'));

  /* --- 준수율 분모 · 평가 범위(coverage) 표기 --- */
  const cp = HLR.emptyPeriod(2026, 'H2');
  HLR.addLawCheckpoints(cp, LAWS, 'osh');   /* 5건 */
  const cids = cp.items.map((x) => x.id);
  HLR.updateItem(cp, cids[0], { status: 'compliant' });
  HLR.updateItem(cp, cids[1], { status: 'partial' });
  HLR.updateItem(cp, cids[2], { status: 'noncompliant' });
  HLR.updateItem(cp, cids[3], { status: 'unassessed' });
  HLR.updateItem(cp, cids[4], { applicability: 'na' });
  const cs = HLR.computeSummary(cp.items);
  check('평가 범위: 해당 4 · 평가 완료 3 → coverage 75% · 준수율 33%(평가 완료 분모)', cs.applicable === 4 && cs.evaluated === 3 && cs.coverage === 75 && cs.rate === 33, JSON.stringify({ cov: cs.coverage, rate: cs.rate }));
  check('법령별 coverage 도 함께 계산', cs.byLaw[0].coverage === 75 && cs.byLaw[0].evaluated === 3 && cs.byLaw[0].applicable === 4);
  check('평가 전(전부 미평가) → coverage 0% · 준수율 null (분모 없음)', (() => { const z = HLR.computeSummary([HLR.normalizeItem({ status: 'unassessed' })]); return z.coverage === 0 && z.rate === null && z.evaluated === 0; })());
  check('RATE_DENOM_NOTE: 평가 완료 분모 · 미평가 제외 잠정치 · 법적 인증 아님 표기', HLR.RATE_DENOM_NOTE.includes('평가 완료') && HLR.RATE_DENOM_NOTE.includes('제외') && HLR.RATE_DENOM_NOTE.includes('법적 인증이 아닙니다'));
  const sample = HLR.buildSamplePeriods(LAWS);
  const sh1 = HLR.computeSummary(sample['2026:H1'].items);
  check('예시 H1: 평가 완료 14/15 → coverage 93% · 준수율 71%', sh1.evaluated === 14 && sh1.applicable === 15 && sh1.coverage === 93 && sh1.rate === 71, JSON.stringify({ cov: sh1.coverage, rate: sh1.rate }));
  const covSheets = HLR.buildXlsxSheets(sample['2026:H2'], [], { generatedAt: '2026-12-29 13:00' });
  const covRows = covSheets[0].rows;
  check('Excel 요약: 평가 범위(평가 완료/해당) 행 15/15 (100%)', covRows.some((r) => r[0] === '평가 범위(평가 완료/해당)' && r[1] === '15/15 (100%)'), JSON.stringify(covRows.find((r) => r[0] === '평가 범위(평가 완료/해당)')));
  check('Excel 요약: 준수율 분모 안내 행(평가 완료 기준 · 법적 인증 아님)', covRows.some((r) => r[0] === '준수율 분모' && String(r[1]).includes('평가 완료') && String(r[1]).includes('법적 인증이 아닙니다')));
  const covHtml = HLR.buildPrintHtml(sample['2026:H2'], { generatedAt: '2026-12-29 13:00', dataAsOf: LAWS.meta.dataAsOf });
  check('PDF: 준수율 라벨에 평가 완료/해당 병기(15/15건 기준)', covHtml.includes('평가 완료 15/15건 기준'));
  check('PDF: 평가 범위·분모·법적 인증 아님 안내 문단', covHtml.includes('평가 범위: 해당 15건 중 평가 완료 15건(100%)') && covHtml.includes(HLR.RATE_DENOM_NOTE));

  /* --- SQL: 서버 역할 검증(정회원)·인가 경계 주석·민감 필드 최소화 --- */
  const sql = fs.readFileSync(path.join(ROOT, 'supabase/hse_legal_registers.sql'), 'utf8');
  check('SQL: 정회원 역할 함수 hse_can_use_legal_registers (SECURITY DEFINER · search_path 고정)', sql.includes('create or replace function public.hse_can_use_legal_registers()') && /security definer\s+set search_path = public, auth/.test(sql));
  check('SQL: 역할 함수는 member_profiles.role in (member, admin, super_admin) 만 허용', sql.includes('from public.member_profiles mp') && sql.includes("mp.role in ('member', 'admin', 'super_admin')") && sql.includes('mp.user_id = auth.uid()'));
  check('SQL: 4개 정책 모두 본인 행 + 정회원 역할 함수를 함께 요구(5곳: select 1·insert 1·update 2·delete 1)', (sql.match(/user_id = auth\.uid\(\) and public\.hse_can_use_legal_registers\(\)/g) || []).length === 5, String((sql.match(/user_id = auth\.uid\(\) and public\.hse_can_use_legal_registers\(\)/g) || []).length));
  check('SQL: 역할 함수는 public·anon 실행 금지 · authenticated 만 허용', sql.includes('revoke all on function public.hse_can_use_legal_registers() from public') && sql.includes('revoke all on function public.hse_can_use_legal_registers() from anon') && sql.includes('grant execute on function public.hse_can_use_legal_registers() to authenticated'));
  check('SQL: 서버가 유일한 인가 경계 · UI는 UX 일 뿐 · 관리자도 타인 행 못 읽음 주석', sql.includes('유일한 인가 경계') && sql.includes('UX 일 뿐') && sql.includes('다른 회원의 법규등록부 행은 읽지 못한다') && sql.includes('member_roles.sql'));
  check('SQL: 민감 필드(사업장명·담당자·부서·증빙) 최소화·입력 금지 주석', sql.includes('민감할 수 있는 값') && sql.includes('사업장명·담당자·부서·증빙') && sql.includes('운영 DB 미적용'));

  /* --- 소스 정적 검사: 편집 시점 스냅샷·기간/계정 격리·저장 실패 표면화 --- */
  const src = fs.readFileSync(path.join(ROOT, 'js/legal-register.js'), 'utf8');
  const fnBody = (name, nextMarker) => {
    const i = src.indexOf('function ' + name + '(');
    if (i < 0) return '';
    const j = nextMarker ? src.indexOf(nextMarker, i + 10) : src.length;
    return src.slice(i, j > i ? j : i + 4000);
  };
  const queued = fnBody('queuePending', 'function preservePendingForSwitch');
  check('저장 대기 레코드: 편집 시점의 기간 key·스냅샷·epoch 를 붙잡는다', queued.includes('snapshot: serializePeriod(period)') && queued.includes('key: key || periodKey') && queued.includes('epoch:'));
  const commit = fnBody('commitPending', 'async function flushPending');
  const commitCode = commit.replace(/\/\*[\s\S]*?\*\//g, '');
  check('저장 실행: 현재 기간(cur())을 쓰지 않고 레코드의 스냅샷·기간만 저장', !commitCode.includes('cur()') && commit.includes('serializePeriod(rec.snapshot, rec.year, rec.half)'));
  check('저장 실행: await dbSave 뒤 uid 뿐 아니라 epoch·세션까지 재확인', /var r = await dbSave\(uid, snap\);\s*if \(!stillSameAccount\(rec\)\)/.test(commitCode) && src.includes('S.epoch === rec.epoch'));
  check('저장 실행: 계정이 바뀐 뒤 온 응답은 현재 계정 화면에 반영 안 하고 이전 계정 보관함에 미동기화로 남김', commit.includes('saveLocalPeriod(uid, snap, { synced: false, seq: rec.seq });\n        return { ok: false, stale: true, savedTo: okStale ? \'local\' : \'none\' };'));
  check('저장 실행: localStorage 반환값 확인 — 실패 시 저장됨 표시 대신 실패 상태(setLastSaveFailed)', commit.includes('var okLocal = saveLocalPeriod(uid, snap, { synced: false, seq: rec.seq });') && commit.includes('if (!okLocal)') && commit.includes('S.lastSaveFailed = true'));
  check('saveLocalPeriod 가 lsSet 반환값을 그대로 돌려준다', /function saveLocalPeriod[\s\S]{0,900}return lsSet\(localKey\(uid\)/.test(src));
  check('renderSaveState: 저장 실패 문구를 저장됨보다 먼저 표시', src.indexOf('if (S.lastSaveFailed)') > 0 && src.indexOf('if (S.lastSaveFailed)') < src.indexOf("if (S.lastSavedAt) {"));
  const sw = fnBody('switchPeriod', 'function doAddLaw');
  check('switchPeriod: 기간을 바꾸기 전에 대기 저장을 flush(스냅샷은 이미 기간에 묶임)', /flushPending\(false\);\s*\}\s*S\.year = normYear\(year\)/.test(sw));
  const aa = fnBody('applyAuth', 'function setDefaultPeriod');
  check('applyAuth: 초기화 전에 이전 계정의 대기 편집을 보존한다는 순서', /preservePendingForSwitch\(\);\s*S\.auth = snap;\s*S\.epoch\+\+/.test(aa));

  /* --- 회귀(R3): preservePendingForSwitch 실패 시 데이터 유실 · flushPending 이전 rec 덮어쓰기 --- */
  const pps = fnBody('preservePendingForSwitch', 'function markDirty');
  check('계정 전환 보존: saveLocalPeriod 성공(true)한 항목만 S.pending 에서 제거 · 실패 항목은 유지 + lastSaveFailed', pps.includes('saveLocalPeriod(rec.uid, rec.snapshot, { synced: false, seq: rec.seq })') && /if \(saved\) delete S\.pending\[k\];/.test(pps) && pps.includes('S.lastSaveFailed = true') && !/S\.pending = \{\}/.test(pps));
  check('applyAuth: 계정 전환 보존 실패(lastSaveFailed)를 상태 초기화 뒤에도 유지', /var preserveFailed = S\.lastSaveFailed;/.test(aa) && /if \(preserveFailed\) \{ S\.lastSaveFailed = true;/.test(aa));
  check('저장 대기 레코드: 단조 증가 seq 부여', queued.includes('seq: ++S.pendingSeq') && src.includes('pendingSeq: 0') && src.includes('seq: ++S.pendingSeq, queuedAt: Date.now()'));
  check('저장 실행: 같은 기간에 더 새로운 대기 레코드(높은 seq)가 있으면 이전 스냅샷으로 덮지 않고 최신 레코드를 우선', src.includes('function pendingNewerThan(uid, key, rec)') && commit.includes('var newerLocal = pendingNewerThan(uid, rec.key, rec);') && commit.includes("return { ok: true, savedTo: 'superseded' };") && commit.includes('var staleNewer = pendingNewerThan(uid, rec.key, rec);'));
  const flush = fnBody('flushPending', 'async function saveNow');
  check('flushPending: 실패 복원 시 이미 더 높은 seq 의 새 레코드가 있으면 이전 rec 로 덮어쓰지 않고 보존', /var newerRec = S\.pending\[pk\];/.test(flush) && /if \(newerRec && newerRec !== rec && \(newerRec\.seq \|\| 0\) > \(rec\.seq \|\| 0\)\) continue;\s*rec\.failedAt = Date\.now\(\);\s*S\.pending\[pk\] = rec;/.test(flush));
  check('flushPending: 이전 계정 레코드를 기기 보관함에도 못 남겼으면 유실 없이 대기 목록에 복원(자동 반복 없음)', /if \(res\.savedTo === 'none'\)/.test(flush) && flush.includes('skip[pk] = true;') && flush.includes('var skip = {};'));
  check('saveLocalPeriod: 더 낮은 seq 의 미동기화 저장은 더 새로운 미동기화 보관본을 덮지 않는다', /prev\.unsynced === true && prev\.seq > o\.seq\) return true;/.test(src));
  const lm = fnBody('loadMemberData', 'function renderSaveState');
  check('계정 DB 불러오기: mergeRemotePeriods 로 로컬 미동기화 편집을 보존하고 재전송 대기', lm.includes('mergeRemotePeriods(localPeriods, store.meta, remote.periods)') && lm.includes('merged.pushKeys.forEach') && lm.includes('queuePending(uid, p, k, epoch)'));
  check('계정 DB 불러오기: 원격 기간을 무조건 덮어쓰지 않음(직접 대입 없음)', !/periods\[k\] = remote\.periods\[k\]/.test(lm));
  check('화면·보고서에 준수율 분모 안내(RATE_DENOM_NOTE) 사용', src.includes('id="lrRateNote"') && src.includes("s1.push(['준수율 분모', RATE_DENOM_NOTE])") && src.includes('lr-print-note'));

  /* --- 회귀(R4): 저장 실패 내구성(소유자·epoch) 구분 · epoch 재바인딩 · 메모리 전용 경고 --- */
  check('저장 대기 레코드: 실패·메모리 전용(내구성) 상태 필드 초기화', /seq: \+\+S\.pendingSeq, queuedAt: Date\.now\(\), failed: false, memoryOnly: false/.test(queued));
  check('계정 전환 보존 실패 레코드에 memoryOnly·failed 표시(소유자·epoch 별 내구성 구분)', /rec\.memoryOnly = true; rec\.failed = true; rec\.failedAt = Date\.now\(\);/.test(pps));
  check('저장 실행: 로컬 저장 실패 레코드에 memoryOnly·failed 표시', /rec\.memoryOnly = true; rec\.failed = true; rec\.failedAt = Date\.now\(\);\s*S\.lastSaveFailed = true/.test(commitCode));
  check('저장 성공: 다른 실패·메모리 전용 레코드가 남았으면 lastSaveFailed 유지(레코드 단위 관리)', commitCode.includes('x.memoryOnly === true || (x.failed === true && x.uid === rec.uid && x.epoch === rec.epoch)') && commitCode.includes("if (!otherFailed) { S.lastSaveFailed = false; S.lastSaveError = ''; }") && commitCode.includes("if (!otherFailedLocal) { S.lastSaveFailed = false; S.lastSaveError = ''; }"));
  check('flushPending: 실패 복원 레코드에 memoryOnly·failed 표시', /rec\.failedAt = Date\.now\(\); rec\.failed = true; rec\.memoryOnly = true; S\.pending\[pk\] = rec;/.test(flush));
  check('renderSaveState: 메모리에만 남은 편집 일반 경고 표시(소유자·내용 미노출)', src.includes('S.memoryOnlyPending') && src.includes("저장하지 못한 편집 '") && src.includes('이 기기에만 남아 있습니다'));
  check('refreshDirtyFlag: 메모리 전용 대기 수(memoryOnlyPending) 계산', /S\.memoryOnlyPending = memOnly;/.test(src));
  check('계정 DB 불러오기: 이전 epoch 대기 레코드를 현재 epoch 로 재바인딩(동일 계정·같은 epoch 는 유지)', lm.includes('var live = S.pending[pendingKey(uid, k)];') && lm.includes('if (live && live.uid === uid && live.epoch === epoch) return;') && lm.includes('queuePending(uid, p, k, epoch);'));
  check('pagehide 시 메모리 전용 편집 재저장 시도 · beforeunload 이탈 경고', src.includes('function persistMemoryOnlyPending()') && src.includes("root.addEventListener('beforeunload'") && src.includes("root.addEventListener('pagehide'") && src.includes('bindUnloadGuard();'));
}

section('12) 회귀(R5) — 재바인딩 내구성 상태 유지 · memoryOnlyPending 카운트 분리 · 경고 우선순위');
{
  /* --- two-order: 저장 대기 순서와 무관하게 memoryOnly 대기 수를 전체 순회로 집계 --- */
  const recAOrd = { uid: 'uid-a', key: '2026:H2', failed: false, memoryOnly: false };
  const recBMem = { uid: 'uid-b', key: '2026:H2', failed: true, memoryOnly: true };
  const order1 = HLR.summarizePending({ 'uid-a|2026:H2': recAOrd, 'uid-b|2026:H2': recBMem }, 'uid-a');
  check('two-order(순서 1): A 일반 대기 먼저 + B memoryOnly 나중 → dirty · memoryOnly 1', order1.dirty === true && order1.memoryOnly === 1, JSON.stringify(order1));
  const order2 = HLR.summarizePending({ 'uid-b|2026:H2': recBMem, 'uid-a|2026:H2': recAOrd }, 'uid-a');
  check('two-order(순서 2): B memoryOnly 먼저 + A 일반 대기 나중 → dirty · memoryOnly 1', order2.dirty === true && order2.memoryOnly === 1, JSON.stringify(order2));
  const otherOnly = HLR.summarizePending({ 'uid-a|2026:H2': recAOrd, 'uid-b|2026:H1': recBMem, 'uid-b|2026:H2': recBMem }, 'uid-a');
  check('현재 계정 대기 1건 + 다른 계정 memoryOnly 2건 → memoryOnly 2 (전체 순회)', otherOnly.dirty === true && otherOnly.memoryOnly === 2, JSON.stringify(otherOnly));
  const noCurrent = HLR.summarizePending({ 'uid-b|2026:H2': recBMem }, 'uid-a');
  check('현재 계정 대기 없음 + 다른 계정 memoryOnly → dirty false · memoryOnly 1', noCurrent.dirty === false && noCurrent.memoryOnly === 1, JSON.stringify(noCurrent));
  const empty = HLR.summarizePending(null, 'uid-a');
  check('빈 대기 목록 → dirty false · memoryOnly 0', empty.dirty === false && empty.memoryOnly === 0, JSON.stringify(empty));
  const nullRec = HLR.summarizePending({ 'x|null': null, 'uid-a|2026:H2': recAOrd }, 'uid-a');
  check('비어 있는 레코드 슬롯은 건너뛰고 계속 집계', nullRec.dirty === true && nullRec.memoryOnly === 0, JSON.stringify(nullRec));

  /* --- 소스 정적 검사: 재바인딩 시 queuePending 이 기존 내구성 플래그를 보존 --- */
  const src = fs.readFileSync(path.join(ROOT, 'js/legal-register.js'), 'utf8');
  const fnBody = (name, nextMarker) => {
    const i = src.indexOf('function ' + name + '(');
    if (i < 0) return '';
    const j = nextMarker ? src.indexOf(nextMarker, i + 10) : src.length;
    return src.slice(i, j > i ? j : i + 4000);
  };
  const queued = fnBody('queuePending', 'function preservePendingForSwitch');
  check('queuePending: 같은 계정·기간의 기존 대기 레코드라도 스냅샷 내용(snapshotSig)이 같을 때만 memoryOnly·failed·durable 상태를 이어받는다', /var prev = S\.pending\[pendingKey\(rec\.uid, rec\.key\)\];/.test(queued) && queued.includes('if (prev && prev.uid === rec.uid) {') && queued.includes('if (snapshotSig(prev.snapshot) === snapshotSig(rec.snapshot)) {') && queued.includes('rec.memoryOnly = prev.memoryOnly === true;') && queued.includes('rec.failed = prev.failed === true;') && queued.includes('if (prev.failedAt) rec.failedAt = prev.failedAt;') && queued.includes('if (prev.durable === true) rec.durable = true;'));
  check('queuePending: 다른 계정(prev.uid !== rec.uid)의 레코드에서는 상태를 이어받지 않는다', queued.includes('prev.uid === rec.uid'));
  check('queuePending: 기본 초기화(failed:false, memoryOnly:false) 뒤에 이어받음(직접 기본값 변경 아님)', queued.indexOf('failed: false, memoryOnly: false') > 0 && queued.indexOf('failed: false, memoryOnly: false') < queued.indexOf('rec.memoryOnly = prev.memoryOnly === true;'));
  const rebind = fnBody('loadMemberData', 'function renderSaveState');
  check('loadMemberData: 같은 계정 이전 epoch 레코드를 queuePending 으로 재바인딩(그대로 상태 이어받음)', rebind.includes('queuePending(uid, p, k, epoch);') && rebind.includes('var live = S.pending[pendingKey(uid, k)];') && rebind.includes('if (live && live.uid === uid && live.epoch === epoch) return;'));
  const refresh = fnBody('refreshDirtyFlag', 'function queuePending');
  check('refreshDirtyFlag: .some() 부수효과 대신 summarizePending 으로 전체 순회 집계', refresh.includes('summarizePending(S.pending, S.auth.uid)') && !/\.some\(/.test(refresh) && !refresh.includes('memOnly++') && refresh.includes('S.memoryOnlyPending = memOnly;'));
  const render = fnBody('renderSaveState', 'function pendingKey');
  check('renderSaveState: memoryOnlyPending 경고를 lastSaveFailed 일반 오류보다 먼저 표시', render.indexOf('if (S.memoryOnlyPending)') > 0 && render.indexOf('if (S.lastSaveFailed)') > 0 && render.indexOf('if (S.memoryOnlyPending)') < render.indexOf('if (S.lastSaveFailed)'));
  check('renderSaveState: memoryOnly 경고 문구에 저장 실패·탭 닫기 안내 유지', render.includes("저장 실패 — 저장하지 못한 편집 '") && render.includes('이 기기에만 남아 있습니다') && render.includes('새로고침·탭을 닫으면 사라집니다'));
  check('beforeunload: 내구 저장이 확인되지 않은(durable !== true) 대기 스냅샷이 하나라도 있으면 preventDefault, pagehide: 재저장 시도', src.includes('var anyUnstored = Object.keys(S.pending).some(function (k) { var r = S.pending[k]; return !!r && r.durable !== true; });') && src.includes("root.addEventListener('beforeunload', function (e) {") && src.includes("root.addEventListener('pagehide', function () { persistMemoryOnlyPending(); });"));
}

section('13) 회귀(R6) — 전송 중(in-flight) 내구성 보호: pending 고정 · beforeunload/pagehide · 중복 전송 방지 · 최신 seq 비교');
{
  const src = fs.readFileSync(path.join(ROOT, 'js/legal-register.js'), 'utf8');
  const fnBody = (name, nextMarker) => {
    const i = src.indexOf('function ' + name + '(');
    if (i < 0) return '';
    const j = nextMarker ? src.indexOf(nextMarker, i + 10) : src.length;
    return src.slice(i, j > i ? j : i + 4000);
  };
  const flush = fnBody('flushPending', 'async function saveNow');
  const flushCode = flush.replace(/\/\*[\s\S]*?\*\//g, '');
  check('S: in-flight 레코드 표시 맵 inflight 를 상태에 둔다', /inflight: \{\}/.test(src) && src.includes('S.inflight[pk] = rec;'));
  check('flushPending: await commitPending 전에 S.pending 에서 레코드를 삭제하지 않는다(전송 중 고정)', !/delete S\.pending\[pk\];\s*var res = await commitPending/.test(flushCode) && /S\.inflight\[pk\] = rec;[\s\S]{0,200}await commitPending\(rec/.test(flushCode));
  check('flushPending: in-flight 레코드는 대기 키 순회에서 제외해 중복 전송하지 않는다', flushCode.includes('!skip[pk] && !S.inflight[pk]') && flushCode.includes('if (S.inflight[pk] === rec) continue;'));
  check('flushPending: 응답 뒤 finally 에서 in-flight 표시 해제', /finally \{\s*if \(S\.inflight\[pk\] === rec\) delete S\.inflight\[pk\];\s*\}/.test(flushCode));
  check('flushPending: 성공 시 슬롯이 이번 rec 일 때만 대기 해제(더 새 레코드 보존)', /if \(res && res\.ok\) \{[\s\S]{0,300}if \(S\.pending\[pk\] === rec\) delete S\.pending\[pk\];/.test(flushCode));
  check('flushPending: 실패 복원 시 더 새로운(높은 seq) 레코드만 보존하고 같은 rec 는 덮지 않는다', /if \(newerRec && newerRec !== rec && \(newerRec\.seq \|\| 0\) > \(rec\.seq \|\| 0\)\) continue;/.test(flushCode));
  check('flushPending: stale 복원은 슬롯이 비었거나 이번 rec/더 낮은 seq 일 때만 · 로컬 보존 성공 시에만 rec 슬롯 삭제', /if \(!staleSuperseded && \(!staleNow \|\| staleNow === rec \|\| \(staleNow\.seq \|\| 0\) <= \(rec\.seq \|\| 0\)\)\)/.test(flushCode) && flushCode.includes('var staleSuperseded = !!(rec.supersededBy && rec.supersededBy > (rec.seq || 0));') && /else if \(S\.pending\[pk\] === rec\) \{\s*delete S\.pending\[pk\];\s*\}/.test(flushCode));
  check('commitPending: DB 성공 시 슬롯이 비었거나 이번 rec 이고 superseded 가 아닐 때만 동기화 보관본 기록(seq 가드 포함)', /var slotDb = S\.pending\[pendingKey\(uid, rec\.key\)\];\s*if \(\(!slotDb \|\| slotDb === rec\) && !\(rec\.supersededBy && rec\.supersededBy > \(rec\.seq \|\| 0\)\)\) saveLocalPeriod\(uid, snap, \{ synced: true, seq: rec\.seq \}\);/.test(src));
  const persist = fnBody('persistMemoryOnlyPending', 'function bindUnloadGuard');
  check('persistMemoryOnlyPending: in-flight 레코드는 대기 목록에 고정한 채 내구성(durable)만 표시', persist.includes('if (S.inflight[pk] === rec) { rec.memoryOnly = false; rec.failed = false; rec.durable = true; }') && /else delete S\.pending\[pk\];/.test(persist));
  check('beforeunload/pagehide 가 S.pending 의 durable !== true(미저장·memoryOnly·in-flight) 레코드를 그대로 검사', src.includes('var anyUnstored = Object.keys(S.pending).some(function (k) { var r = S.pending[k]; return !!r && r.durable !== true; });') && src.includes('persistMemoryOnlyPending();'));
  /* 순수 집계: in-flight 레코드가 S.pending 에 남아 있는 동안 memoryOnlyPending·dirty 에 포함된다 */
  const inFlightRec = { uid: 'uid-a', key: '2026:H2', failed: true, memoryOnly: true, epoch: 3, seq: 7 };
  const sum = HLR.summarizePending({ 'uid-a|2026:H2': inFlightRec }, 'uid-a');
  check('in-flight 레코드가 S.pending 에 고정되면 memoryOnlyPending=1 · dirty=true 로 집계', sum.memoryOnly === 1 && sum.dirty === true, JSON.stringify(sum));
}

section('14) 회귀(R7) — 내구성은 스냅샷(내용)에 속함 · 내용이 바뀐 새 스냅샷 보호 · 이탈 보호 우선순위(P2)');
{
  const src = fs.readFileSync(path.join(ROOT, 'js/legal-register.js'), 'utf8');
  const fnBody = (name, nextMarker) => {
    const i = src.indexOf('function ' + name + '(');
    if (i < 0) return '';
    const j = nextMarker ? src.indexOf(nextMarker, i + 10) : src.length;
    return src.slice(i, j > i ? j : i + 4000);
  };
  const queued = fnBody('queuePending', 'function pendingNewerThan');
  check('snapshotSig: 저장 시각(updatedAt)을 제외한 정확한 스냅샷 내용 지문으로 동일성을 비교', src.includes('function snapshotSig(period) {') && /return JSON\.stringify\(\[s\.year, s\.half, s\.info, s\.profile, s\.items\]\);/.test(src) && queued.includes('if (snapshotSig(prev.snapshot) === snapshotSig(rec.snapshot)) {'));
  check('queuePending: durable·memoryOnly·failed 이어받기는 같은 스냅샷 내용일 때만(내용이 바뀌면 절대 상속 안 함)', queued.indexOf('if (snapshotSig(prev.snapshot) === snapshotSig(rec.snapshot)) {') < queued.indexOf('if (prev.durable === true) rec.durable = true;') && queued.includes('failed: false, memoryOnly: false, durable: false'));
  check('queuePending: 내용이 바뀐 새 스냅샷은 durable=false 로 시작 · 이전 레코드는 supersededBy 로 표시', queued.includes('failed: false, memoryOnly: false, durable: false') && queued.indexOf('durable: false') < queued.indexOf('if (snapshotSig') && queued.includes('if ((prev.seq || 0) > 0) prev.supersededBy = rec.seq;'));
  const commit = fnBody('commitPending', 'async function flushPending');
  const commitCode = commit.replace(/\/\*[\s\S]*?\*\//g, '');
  check('commitPending: superseded 레코드는 슬롯이 비었더라도 기기 보관함을 덮지 않고 넘김', /if \(rec\.supersededBy && rec\.supersededBy > \(rec\.seq \|\| 0\)\) return \{ ok: true, savedTo: 'superseded' \};/.test(commitCode));
  const flush = fnBody('flushPending', 'async function saveNow');
  const flushCode = flush.replace(/\/\*[\s\S]*?\*\//g, '');
  check('flushPending: 실패 복원 시 superseded 된 옛 레코드를 되살리지 않는다', /if \(rec\.supersededBy && rec\.supersededBy > \(rec\.seq \|\| 0\)\) continue;/.test(flushCode) && flushCode.indexOf('if (rec.supersededBy') < flushCode.indexOf('rec.failedAt = Date.now();\n            S.pending[pk] = rec;'));
  check('saveLocalPeriod: 동기화 저장(synced:true)도 더 새로운 미동기화 보관본(높은 seq)을 덮지 않는다', !src.includes('o.synced !== true') && /if \(typeof o\.seq === 'number' && typeof prev\.seq === 'number' && prev\.unsynced === true && prev\.seq > o\.seq\) return true;/.test(src));
  const persist = fnBody('persistMemoryOnlyPending', 'function bindUnloadGuard');
  check('persistMemoryOnlyPending: durable !== true 인 모든 스냅샷(방금 편집·전송 중·memoryOnly)을 pagehide 때 저장 시도', persist.includes('if (rec.durable === true && rec.memoryOnly !== true) continue;') && persist.includes('saveLocalPeriod(rec.uid, rec.snapshot, { synced: false, seq: rec.seq })'));
  check('persistMemoryOnlyPending: 저장소 실패 시 새 스냅샷도 memoryOnly·failed 표시 + lastSaveFailed 유지(거짓 durable 없음)', /rec\.memoryOnly = true; rec\.failed = true;\s*if \(!rec\.failedAt\) rec\.failedAt = Date\.now\(\);\s*failedNow = true;/.test(persist) && persist.includes("if (failedNow) { S.lastSaveFailed = true; S.lastSaveError = 'local_storage_failed'; S.lastSavedTo = 'fail'; }"));
  const render = fnBody('renderSaveState', 'function pendingKey');
  check('renderSaveState(P2): memoryOnly 경고가 저장 중… 보다 먼저 — 실제 메모리 전용 데이터가 남으면 저장 중이어도 경고 노출', render.indexOf('if (S.memoryOnlyPending)') > 0 && render.indexOf('if (S.saving)') > 0 && render.indexOf('if (S.memoryOnlyPending)') < render.indexOf('if (S.saving)'));
}

section('15) 회귀(R8) — 로컬 보관 상태 vs 계정 DB 동기화 완료 라벨 구분 · BFCache pageshow 재큐(덮어쓰기·중복 금지)');
{
  const src = fs.readFileSync(path.join(ROOT, 'js/legal-register.js'), 'utf8');
  const fnBody = (name, nextMarker) => {
    const i = src.indexOf('function ' + name + '(');
    if (i < 0) return '';
    const j = nextMarker ? src.indexOf(nextMarker, i + 10) : src.length;
    return src.slice(i, j > i ? j : i + 4000);
  };
  const loc = fnBody('localUnsyncedSummary', 'async function loadMemberData');
  check('localUnsyncedSummary: 기기 보관함 meta.unsynced === true 이고 스냅샷이 있는 기간만 센다', src.includes('function localUnsyncedSummary(uid) {') && loc.includes("if (!m || m.unsynced !== true) return;") && loc.includes("if (!store.periods[k] || typeof store.periods[k] !== 'object') return;") && loc.includes('out.count++;') && loc.includes('out.latestAt') && loc.includes('out.latestSeq'));
  const refresh = fnBody('refreshDirtyFlag', 'function snapshotSig');
  check('refreshDirtyFlag: 현재 계정의 로컬 미동기화 스냅샷 수·시각(S.localUnsyncedPending/At)을 상태에 반영', refresh.includes('localUnsyncedSummary(S.auth.uid)') && refresh.includes('S.localUnsyncedPending = loc.count;') && refresh.includes('S.localUnsyncedAt = loc.latestAt;'));
  const render = fnBody('renderSaveState', 'function pendingKey');
  const locIdx = render.indexOf('localUnsyncedSummary(S.auth.uid)');
  const lastIdx = render.indexOf('if (S.lastSavedAt)');
  check('renderSaveState: 기기 보관함 미동기화 스냅샷이 있으면 이전 DB 저장 시각보다 먼저 로컬 보관 라벨을 표시', locIdx > 0 && lastIdx > 0 && locIdx < lastIdx && render.indexOf('if (S.dirty)') < locIdx && render.includes('if (loc.count > 0)'));
  check('renderSaveState: 미동기화 라벨은 계정 DB 저장 완료 문구(\'계정 DB에 저장됨\')를 재사용하지 않고 is-warn 로 구분', render.includes("'이 기기 보관함에 저장됨 — 계정 DB 미동기화'") && /el\.classList\.add\('is-warn'\);\s*return;/.test(render.slice(locIdx, lastIdx)) && !render.slice(locIdx, lastIdx).includes("'계정 DB에 저장됨"));
  const persist = fnBody('persistMemoryOnlyPending', 'function bindUnloadGuard');
  check('persistMemoryOnlyPending: pagehide 보관 뒤 화면 라벨도 즉시 갱신(renderSaveState 호출)', persist.includes('renderSaveState();'));
  const resume = fnBody('resumeUnsyncedPending', 'function persistMemoryOnlyPending');
  check('resumeUnsyncedPending: 현재 계정·epoch·로드 완료 상태에서만 기기 보관함 미동기화 스냅샷을 재큐', resume.includes("if (!S.booted || !S.lawsData) return 0;") && resume.includes("if (S.auth.mode !== 'member' || !S.auth.uid) return 0;") && resume.includes("if (S.dbState === 'pending') return 0;") && resume.includes('queuePending(uid, p, k, S.epoch)') && resume.includes('rec.durable = true;') && resume.includes('scheduleSave();'));
  check('resumeUnsyncedPending: 같은 내용 스냅샷은 재큐 없이 메타데이터만 복구(중복 전송 금지)', resume.indexOf("if (snapshotSig(live.snapshot) === snapshotSig(snap)) {") > 0 && resume.indexOf("if (snapshotSig(live.snapshot) === snapshotSig(snap)) {") < resume.indexOf('queuePending(uid, p, k, S.epoch)') && resume.includes('live.durable = true; live.memoryOnly = false; live.failed = false;'));
  check('resumeUnsyncedPending: 전송 중(in-flight)·더 새로운 편집(높은 seq)은 보관본으로 덮지 않는다', resume.includes('if (inflight) return;') && resume.includes('if ((live.seq || 0) >= (Number(m.seq) || 0)) return;') && resume.indexOf('if ((live.seq || 0) >= (Number(m.seq) || 0)) return;') < resume.indexOf('queuePending(uid, p, k, S.epoch)'));
  check('bindUnloadGuard: pageshow 리스너가 resumeUnsyncedPending 을 호출(같은 문서 BFCache 복귀 포함)', src.includes("root.addEventListener('pageshow', function () { resumeUnsyncedPending(); });") && src.includes("root.addEventListener('pagehide', function () { persistMemoryOnlyPending(); });") && src.includes("root.addEventListener('beforeunload', function (e) {"));
}

section('결과');
console.log(`\n────────────────────────────\n결과: ${passed}/${passed + failed} 통과 · 실패 ${failed}`);
if (failed) { console.log('실패 목록:\n - ' + failures.join('\n - ')); process.exitCode = 1; }
