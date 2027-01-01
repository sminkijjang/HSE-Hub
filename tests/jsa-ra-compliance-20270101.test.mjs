/**
 * 위험성평가 과태료 4대 항목(실시·참여·공유·3년 보존) 양식 보완 — 회귀 테스트 (Node vm, 오프라인·0원)
 *
 *   node tests/jsa-ra-compliance-20270101.test.mjs
 *
 * 확인하는 것
 *   1. jsa.html 에 실시(평가 구분·실시일·담당자) · 참여(참여 근로자·근로자대표·방법) ·
 *      공유(실시 전 일정/실시 후 결과 일시·방법·대상) · 보존(개선대책 완료일 → 3년 만료 계산) 입력칸이 있다.
 *   2. 기존 jsa_documents 스키마 컬럼을 바꾸지 않고 workflow(jsonb).compliance 에만 저장된다.
 *   3. recToRow → rowToRec → docFromRec 왕복에서 법정 기록이 보존되고, 기존 approval·history·analysis 키는 유지된다.
 *   4. 기존 문서(법정 기록 없음)는 오류 없이 열리고, 출력(itemValues·buildPrintModel)에 법정 기록 줄이 추가되지 않는다.
 *   5. 입력이 있으면 itemValues·인쇄 HTML·PDF 모델의 기본정보에 실시·참여·공유·보존 줄이 나온다.
 *   6. 보존 만료일 = 개선대책 수립 완료일 + 3년(고시 제21조 기산), 윤년 2/29 안전.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
const HOOK = '\n  window.__ra = { state: state, currentRecord: currentRecord, docFromRec: docFromRec, recToRow: recToRow, rowToRec: rowToRec, itemValues: itemValues, readForm: readForm, fillForm: fillForm, buildPrintModel: buildPrintModel, formHtml: formHtml, updateRaRetentionUI: updateRaRetentionUI };\n})();\n';
const SRC = SRC_RAW.replace(/\}\)\(\);\s*$/, HOOK);
if (SRC === SRC_RAW) { console.error('jsa.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

let passed = 0, failed = 0;
const failures = [];
function check(label, cond, detail = '') {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
}
function section(t) { console.log('\n■ ' + t); }

function mkEl(id) {
  return {
    id, value: '', innerHTML: '', textContent: '', className: '', placeholder: '', style: {}, dataset: {},
    checked: false, disabled: false, files: [],
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return ''; }, removeAttribute() {},
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, focus() {}, blur() {},
    insertAdjacentHTML() {}, scrollIntoView() {}, click() {}, closest() { return null; },
    getContext() { return null; }, getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0 }; }
  };
}
function makeEnv() {
  const els = new Map();
  const document = {
    readyState: 'loading',
    getElementById(id) { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {},
    createElement() { return mkEl('_new'); },
    body: mkEl('body'), head: mkEl('head'), documentElement: mkEl('html'),
    baseURI: 'https://hse.example/jsa.html'
  };
  const fetchStub = async () => ({ status: 200, ok: true, headers: { get() { return ''; } }, json: async () => ({}), text: async () => '{}' });
  const window = {
    location: { search: '', href: 'https://hse.example/jsa.html' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm() { return true; }, alert() {}, console, fetch: fetchStub,
    CustomEvent: class { constructor(t) { this.type = t; } },
    JSARedact: {
      isOn() { return false; }, isPersonOn() { return false; }, isTextOn() { return false; },
      maskMeta(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
      maskText(t) { return { text: t, hits: {}, total: 0 }; },
      maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; },
      maskDataUrl: async (d) => ({ dataUrl: d, b64: d, w: 100, h: 100, masked: false, error: '', keptCount: 0 }),
      maskDocDataUrl: async (d) => ({ dataUrl: d, b64: d, w: 100, h: 100, masked: false, error: 'ocr_unavailable', keptCount: 0, textError: 'ocr_unavailable' }),
      restoreDeep(v) { return v; }, refresh() {}, init() {}
    }
  };
  window.window = window;
  const sandbox = {
    window, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchStub, URLSearchParams, CustomEvent: window.CustomEvent,
    navigator: window.navigator, location: window.location, localStorage: window.localStorage,
    performance: { now: () => Date.now() }, alert() {}, confirm() { return true; }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'jsa.js' });
  return { JSA: window.JSA, T: window.__ra, el: (id) => document.getElementById(id) };
}

const env = makeEnv();
const { JSA, T, el } = env;

console.log('\n============================================================');
console.log(' 위험성평가 법정 기록(실시·참여·공유·3년 보존) — 양식·저장·출력');
console.log('============================================================');

section('1) jsa.html 입력칸 — 과태료 4대 항목과 1:1');
{
  const html = fs.readFileSync(path.join(ROOT, 'jsa.html'), 'utf8');
  const ids = ['fRaType', 'fRaDate', 'fRaOwner', 'fRaParticipants', 'fRaRep', 'fRaJoinMethod',
    'fRaSharePlan', 'fRaShareResult', 'fRaShareTarget', 'fRaImproveDone', 'raRetentionDue'];
  ids.forEach(function (id) {
    check('입력칸 #' + id + ' 존재', new RegExp('id="' + id + '"').test(html));
  });
  check('평가 구분 선택지 최초·정기·수시', /id="fRaType"[\s\S]*?<option>최초<\/option><option>정기<\/option><option>수시<\/option>/.test(html));
  check('실시 전 일정 공유는 일시·방법 라벨', html.indexOf('실시 전 일정 공유 (일시·방법)') >= 0);
  check('실시 후 결과 공유는 일시·방법 라벨', html.indexOf('실시 후 결과 공유 (일시·방법)') >= 0);
  check('3년 보존 법정 문구(시행규칙 제37조의4·고시 제21조)', html.indexOf('3년간 보존') >= 0 && html.indexOf('고시 제21조') >= 0);
  check('과태료 시행일·규모 안내(2027-01-01·50인 이상)', html.indexOf('2027-01-01') >= 0 && html.indexOf('50인 이상') >= 0);
  const evalSrc = fs.readFileSync(path.join(ROOT, 'js/jsa-eval.js'), 'utf8');
  check('평가표(jsa-eval.js)가 같은 법정 기록 줄을 출력', evalSrc.indexOf('raLinesOf') >= 0 && evalSrc.indexOf('JSA.raLines') >= 0 && evalSrc.indexOf('법정 기록') >= 0);
}

section('2) 읽기/쓰기 — 기존 메타와 함께 법정 기록 왕복');
{
  el('fRaType').value = '정기';
  el('fRaDate').value = '2027-01-05';
  el('fRaOwner').value = '안전관리자 홍길동';
  el('fRaParticipants').value = '생산2팀 홍길동(조작)\n정비팀 김철수(정비)';
  el('fRaRep').value = '근로자대표 박대표(일정·범위 협의)';
  el('fRaJoinMethod').value = '사업장 순회 점검 + 면담';
  el('fRaSharePlan').value = '2026-12-30 09:00 설명회·게시';
  el('fRaShareResult').value = '2027-01-08 10:00 안전보건교육';
  el('fRaShareTarget').value = '전 근로자';
  el('fRaImproveDone').value = '2027-02-01';
  const m = T.readForm();
  check('readForm 이 법정 기록 10개 키를 읽는다', JSA.raMetaKeys.every(function (k) { return k in m; }) && m.raType === '정기' && m.raImproveDone === '2027-02-01');

  T.state.doc = { meta: m, flow: [], phases: [] };
  T.state.current = null;
  T.state.ai = null;
  const rec = T.currentRecord({ status: 'draft' });
  check('currentRecord.meta 에 법정 기록 보존', rec.meta.raParticipants.indexOf('생산2팀') >= 0 && rec.meta.raSharePlan.indexOf('설명회') >= 0);

  const row = T.recToRow(rec);
  const allowed = ['doc_no', 'revision_no', 'doc_date', 'site_name', 'process_name', 'job_title', 'job_summary',
    'department', 'manager_name', 'participants', 'equipment', 'permit_type', 'ppe', 'tools', 'notes',
    'detail_level', 'status', 'source_doc_id', 'flow_steps', 'items', 'media_refs', 'workflow'];
  const badKeys = Object.keys(row).filter(function (k) { return allowed.indexOf(k) < 0; });
  check('recToRow 가 기존 스키마 컬럼만 사용(신규 컬럼 없음)', badKeys.length === 0, JSON.stringify(badKeys));
  check('workflow.compliance 에만 법정 기록 저장', !!(row.workflow && row.workflow.compliance) && row.workflow.compliance.raType === '정기' && row.workflow.compliance.raShareResult.indexOf('안전보건교육') >= 0);

  const back = T.rowToRec(Object.assign({ id: 'r1', created_at: '', updated_at: '' }, row));
  check('rowToRec → meta 로 법정 기록 복원', back.meta.raDate === '2027-01-05' && back.meta.raOwner === '안전관리자 홍길동' && back.meta.raShareTarget === '전 근로자');

  const doc = T.docFromRec(back);
  check('docFromRec → meta 로 법정 기록 복원', doc.meta.raType === '정기' && doc.meta.raImproveDone === '2027-02-01' && doc.meta.raRep.indexOf('박대표') >= 0);

  /* JSON 직렬화 저장(게스트·캐시) → docFromRec */
  const recJson = JSON.parse(JSON.stringify(rec));
  const doc2 = T.docFromRec(recJson);
  check('JSON 직렬화 → docFromRec 에서도 법정 기록 보존', doc2.meta.raParticipants.indexOf('김철수') >= 0 && doc2.meta.raSharePlan.indexOf('설명회') >= 0);

  /* 승인·이력 workflow 키 보존 */
  rec.workflow = Object.assign({}, rec.workflow, { approved: { by: '승인자', at: '2027-01-06' }, history: [{ act: 'create' }] });
  const row2 = T.recToRow(rec);
  check('기존 workflow 의 approved·history 보존', !!(row2.workflow.approved && row2.workflow.approved.by === '승인자' && row2.workflow.history.length === 1));
  check('workflow.compliance 와 analysis 키 공존', !!(row2.workflow.compliance && row2.workflow.compliance.raType === '정기'));
}

section('3) 기존 문서(법정 기록 없음) 하위 호환');
{
  const legacyRow = {
    id: 'legacy', doc_no: 'HSE-JSA-2026-001', revision_no: 0, job_title: '밸브 점검', status: 'draft',
    flow_steps: [], items: [{ phase: '1. 작업전', task: '밸브 점검', hazard: '누출', measure: '잠금' }],
    workflow: { approved: { by: '', at: '' } }, created_at: '', updated_at: ''
  };
  const rec = T.rowToRec(legacyRow);
  const doc = T.docFromRec(rec);
  check('법정 기록 없는 문서도 오류 없이 열림', doc.meta.raType === '' && doc.meta.raParticipants === '' && doc.meta.raImproveDone === '');
  check('법정 기록 없는 문서는 출력 줄이 추가되지 않음', JSA.raLines(doc.meta).length === 0);
  const v = T.itemValues(doc);
  check('itemValues summary 에 실시·참여·공유·보존 줄 없음', !/^(실시|참여|공유|보존):/m.test(v.summary || ''));
  const row = T.recToRow(rec);
  check('법정 기록 없는 문서는 workflow.compliance 를 만들지 않음', !row.workflow.compliance);
  check('빈 값만 있는 recToRow → workflow.compliance 없음', !T.recToRow(Object.assign({}, rec, { meta: Object.assign({}, rec.meta, { raType: '', raImproveDone: '' }) })).workflow.compliance);
  const model = T.buildPrintModel(doc, false);
  check('buildPrintModel(법정 기록 없음) 정상 생성', model && Array.isArray(model.items) && model.items.length === 6);
}

section('4) 출력 — 실시·참여·공유·3년 보존 줄');
{
  const meta = {
    taskName: '컨베이어 청소', date: '2027-01-05',
    raType: '정기', raDate: '2027-01-05', raOwner: '안전관리자 홍길동',
    raParticipants: '생산2팀 홍길동(조작)\n정비팀 김철수(정비)', raRep: '근로자대표 박대표', raJoinMethod: '사업장 순회 점검',
    raSharePlan: '2026-12-30 09:00 설명회', raShareResult: '2027-01-08 10:00 안전보건교육', raShareTarget: '전 근로자',
    raImproveDone: '2027-02-01'
  };
  const doc = { meta: meta, flow: [], phases: [{ phase: '1. 작업전', rows: [{ task: '청소', hazard: '끼임', measure: '전원 차단', hazards: [{ hazard: '끼임', measure: '전원 차단' }] }] }] };
  const v = T.itemValues(doc);
  check('실시 줄', /실시: 구분 정기 · 실시일 2027-01-05 · 담당자 안전관리자 홍길동/.test(v.summary));
  check('참여 줄(참여자·근로자대표·방법)', /참여: 근로자 생산2팀 홍길동\(조작\), 정비팀 김철수\(정비\) · 근로자대표 근로자대표 박대표 · 방법 사업장 순회 점검/.test(v.summary));
  check('공유 줄(실시 전·실시 후·대상)', /공유: 실시 전 2026-12-30 09:00 설명회 · 실시 후 2027-01-08 10:00 안전보건교육 · 대상 전 근로자/.test(v.summary));
  check('보존 줄(3년·만료일)', /보존: 3년 \(개선대책 수립 완료 2027-02-01, 만료 2030-02-01\)/.test(v.summary));

  const model = T.buildPrintModel(doc, false);
  const summaryItem = model.items.filter(function (it) { return it.label === '작업개요'; })[0];
  check('PDF/인쇄 모델 기본정보(작업개요)에 법정 기록 포함', !!(summaryItem && summaryItem.value.indexOf('보존: 3년') >= 0 && summaryItem.value.indexOf('실시: 구분 정기') >= 0));
  const html = T.formHtml(doc, { withEvidence: false });
  check('인쇄 HTML 기본정보에 법정 기록 포함', html.indexOf('실시: 구분 정기') >= 0 && html.indexOf('보존: 3년') >= 0);
}

section('5) 3년 보존 만료일 계산(고시 제21조 — 완료일 다음 날부터 기산)');
{
  check('2027-02-01 → 2030-02-01', JSA.raRetentionDue({ raImproveDone: '2027-02-01' }) === '2030-02-01');
  check('2027-01-01 → 2030-01-01', JSA.raRetentionDue({ raImproveDone: '2027-01-01' }) === '2030-01-01');
  check('윤년 2028-02-29 → 2031-02-28', JSA.raRetentionDue({ raImproveDone: '2028-02-29' }) === '2031-02-28');
  check('빈 값·형식 오류 → 빈 문자열', JSA.raRetentionDue({}) === '' && JSA.raRetentionDue({ raImproveDone: '2027/02/01' }) === '');
  check('완료일만 있어도 보존 줄 출력', JSA.raLines({ raImproveDone: '2027-02-01' }).join('|').indexOf('보존: 3년 (개선대책 수립 완료 2027-02-01, 만료 2030-02-01)') >= 0);
  check('완료일 없이 다른 항목만 있으면 3년·기산 안내', JSA.raLines({ raType: '최초' }).join('|').indexOf('보존: 3년 (개선대책 수립 완료일 다음 날부터 기산)') >= 0);
  el('fRaImproveDone').value = '2027-02-01';
  T.updateRaRetentionUI();
  check('화면 보존 만료 안내가 실시간 계산값을 표시', el('raRetentionDue').textContent.indexOf('2030-02-01') >= 0, el('raRetentionDue').textContent);
  el('fRaImproveDone').value = '';
  T.updateRaRetentionUI();
  check('완료일 비우면 안내가 기본 문구로 돌아감', el('raRetentionDue').textContent.indexOf('계산합니다') >= 0);
}

section('6) 값 비우기 → workflow.compliance 제거');
{
  const rec = {
    meta: { taskName: '청소', docNo: 'HSE-JSA-2027-001', rev: '0', raType: '', raParticipants: '', raImproveDone: '' },
    flow: [], items: [], status: 'draft', workflow: { compliance: { raType: '정기' }, approved: { by: '승인자' } }
  };
  const row = T.recToRow(rec);
  check('전부 비우면 workflow.compliance 삭제', !row.workflow.compliance);
  check('삭제해도 approved 는 보존', !!(row.workflow.approved && row.workflow.approved.by === '승인자'));
}

console.log('\n============================================================');
console.log(' 결과: PASS ' + passed + ' / FAIL ' + failed);
if (failed) { console.log(' 실패 목록:\n  - ' + failures.join('\n  - ')); process.exit(1); }
