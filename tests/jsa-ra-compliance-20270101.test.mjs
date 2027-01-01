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
 *   7. RA-COMPLIANCE-META-01 — 법정 기록 10키는 AI 전송용 meta 에서 가림 ON/OFF 와 무관하게 0건,
 *      합성 참여자 100줄(2,289자+)이어도 analyze·split·batchRequest·runUpgrade·영상 경로가 _guard.validate ok:true.
 *   8. RA-COMPLIANCE-DATE-01 — 실제 달력 날짜 검증(형식·월 1~12·실제 일수·윤년). 잘못된 완료일은
 *      허위 3년 기한을 계산·표시하지 않고 "확인/수정 필요 (유효하지 않은 날짜)"를 표시하며,
 *      jsa.js ↔ jsa-eval.js 대체 함수·저장/복원·화면·PDF/인쇄·Excel 줄이 모두 일치한다.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
const HOOK = '\n  window.__ra = { state: state, currentRecord: currentRecord, docFromRec: docFromRec, recToRow: recToRow, rowToRec: rowToRec, itemValues: itemValues, readForm: readForm, fillForm: fillForm, buildPrintModel: buildPrintModel, formHtml: formHtml, updateRaRetentionUI: updateRaRetentionUI, maskMetaForSend: maskMetaForSend, raFreeMetaForSend: raFreeMetaForSend, batchRequest: batchRequest, analyze: analyze, splitBatchTasks: splitBatchTasks, runUpgrade: runUpgrade, raDateValid: raDateValid, raYmdParts: raYmdParts };\n})();\n';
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
function makeEnv(opts) {
  opts = opts || {};
  const els = new Map();
  const calls = [];
  const document = {
    readyState: 'loading',
    getElementById(id) { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {},
    createElement() { return mkEl('_new'); },
    body: mkEl('body'), head: mkEl('head'), documentElement: mkEl('html'),
    baseURI: 'https://hse.example/jsa.html'
  };
  const fetchStub = async (url, init) => {
    let body = null;
    try { body = (init && typeof init.body === 'string') ? JSON.parse(init.body) : null; } catch (e) { body = null; }
    calls.push({ url: String(url), body: body });
    return { status: 200, ok: true, headers: { get() { return ''; } }, json: async () => ({}), text: async () => '{}' };
  };
  const redactStub = {
    isOn() { return !!opts.redactOn; }, isPersonOn() { return !!opts.redactOn; }, isTextOn() { return !!opts.redactOn; },
    maskMeta(meta) {
      /* 실제 가림 엔진처럼 새 객체 사본을 돌려주고, 받은 키를 기록한다(원본 meta 변형 없음) */
      window.__maskMetaKeys = Object.keys(meta || {});
      const out = {};
      Object.keys(meta || {}).forEach(function (k) {
        const v = meta[k];
        out[k] = typeof v === 'string' ? v.replace(/010-\d{4}-\d{4}/g, '[연락처]') : v;
      });
      return { meta: out, hits: {}, total: 0, map: {} };
    },
    maskText(t) { return { text: t, hits: {}, total: 0 }; },
    maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; },
    maskDataUrl: async (d) => ({ dataUrl: d, b64: d, w: 100, h: 100, masked: false, error: '', keptCount: 0 }),
    maskDocDataUrl: async (d) => ({ dataUrl: d, b64: d, w: 100, h: 100, masked: false, error: 'ocr_unavailable', keptCount: 0, textError: 'ocr_unavailable' }),
    restoreDeep(v) { return v; }, refresh() {}, init() {}
  };
  const window = {
    location: { search: '', href: 'https://hse.example/jsa.html' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm() { return true; }, alert() {}, console, fetch: fetchStub,
    CustomEvent: class { constructor(t) { this.type = t; } },
    HSEBYOK: {
      providers: [],
      analysisAllowed() { return true; },
      state() { return { route: 'free', blocked: false, hasKey: false }; },
      blocked() { return { blocked: false }; },
      payload() { return { aiRoute: 'free' }; }
    },
    JSARedact: redactStub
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
  return { JSA: window.JSA, T: window.__ra, el: (id) => document.getElementById(id), calls, window, sandbox };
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

/* ==========================================================================
   7) RA-COMPLIANCE-META-01 — AI 전송용 meta 최소수집·긴 참여명단 400 차단 방지
   ========================================================================== */
const G = require(path.join(ROOT, 'api/_guard.js'));
const RA_KEYS = JSA.raMetaKeys.slice();
function fillRaForm(env, participants) {
  env.el('fTaskName').value = '합성 링크 교체 작업';
  env.el('fDate').value = '2027-01-05';
  env.el('fDocNo').value = 'HSE-JSA-2027-777';
  env.el('fSite').value = '합성사업장';
  env.el('fProcess').value = '합성공정';
  env.el('fDept').value = '합성부서';
  env.el('fOwner').value = '합성 담당자 010-1234-5678';
  env.el('fSummary').value = '합성 작업개요';
  env.el('fRaType').value = '정기';
  env.el('fRaDate').value = '2027-01-05';
  env.el('fRaOwner').value = '합성 평가담당자';
  env.el('fRaParticipants').value = participants;
  env.el('fRaRep').value = '합성 근로자대표';
  env.el('fRaJoinMethod').value = '합성 순회 점검';
  env.el('fRaSharePlan').value = '2026-12-30 09:00 합성 설명회';
  env.el('fRaShareResult').value = '2027-01-08 10:00 합성 교육';
  env.el('fRaShareTarget').value = '합성 전 근로자';
  env.el('fRaImproveDone').value = '2027-02-01';
}
function raKeysIn(o) { return RA_KEYS.filter(function (k) { return o && Object.prototype.hasOwnProperty.call(o, k); }); }

section('7) RA-COMPLIANCE-META-01 — AI 전송용 메타에서 법정 기록 10키 완전 제거(가림 ON/OFF)');
{
  const lines = [];
  for (let i = 1; i <= 100; i++) lines.push('합성근로자' + String(i).padStart(3, '0') + ' / 생산' + ((i % 5) + 1) + '팀 보조업무 / 역할' + ((i % 7) + 1) + ' (합성 명단)');
  const participants = lines.join('\n');
  check('합성 참여자 명단 100줄·2,289자 이상', lines.length === 100 && participants.length >= 2289, String(participants.length));

  /* --- 가림 OFF --- */
  const envOff = makeEnv({ redactOn: false });
  fillRaForm(envOff, participants);
  const full = envOff.T.readForm();
  check('원문 readForm 에 법정 기록 10키·긴 참여명단 존재', RA_KEYS.every(function (k) { return k in full; }) && full.raParticipants.length >= 2289, '길이 ' + full.raParticipants.length);
  const sentOff = envOff.T.maskMetaForSend(full);
  check('가림 OFF — 전송용 meta 에 법정 기록 10키 0건', raKeysIn(sentOff.meta).length === 0, JSON.stringify(raKeysIn(sentOff.meta)));
  check('가림 OFF — 원본 meta(화면·저장·출력용)의 10키·긴 명단은 그대로', RA_KEYS.every(function (k) { return k in full; }) && full.raParticipants === participants && full.raImproveDone === '2027-02-01');
  check('가림 OFF — 전송용 meta 에 일반 작업정보는 유지', sentOff.meta.taskName === '합성 링크 교체 작업' && sentOff.meta.owner === '합성 담당자 010-1234-5678');

  /* 경계 재현 — 10키가 실린 원문을 그대로 보내면 서버 _guard 가 400 invalid_schema (실제 서버 필드 상한은 변경하지 않음) */
  const rawA = G.validate('jsa-analyze', { detailLevel: 'simple', meta: full, photos: [] });
  check('(경계 재현) 10키 포함 원문 meta → analyze invalid_schema', rawA.ok === false && rawA.error === 'invalid_schema', JSON.stringify(rawA));
  const rawS = G.validate('jsa-analyze', { mode: 'split', sourceText: '작업 목록\n1. 밸브 교체', meta: full });
  check('(경계 재현) 10키 포함 원문 meta → split invalid_schema', rawS.ok === false && rawS.error === 'invalid_schema', JSON.stringify(rawS));

  const vOffA = G.validate('jsa-analyze', { detailLevel: 'simple', meta: sentOff.meta, photos: [] });
  check('가림 OFF — 전송 meta analyze _guard.validate ok:true', vOffA.ok === true, JSON.stringify(vOffA));
  const vOffS = G.validate('jsa-analyze', { mode: 'split', sourceText: '작업 목록\n1. 밸브 교체', meta: sentOff.meta });
  check('가림 OFF — 전송 meta split _guard.validate ok:true', vOffS.ok === true, JSON.stringify(vOffS));

  /* --- 가림 ON --- */
  const envOn = makeEnv({ redactOn: true });
  fillRaForm(envOn, participants);
  const fullOn = envOn.T.readForm();
  const sentOn = envOn.T.maskMetaForSend(fullOn);
  check('가림 ON — 가림 엔진이 받은 meta 사본에도 10키 0건', raKeysIn(envOn.window.__maskMetaKeys || []).length === 0 && (envOn.window.__maskMetaKeys || []).indexOf('raParticipants') < 0);
  check('가림 ON — 전송용 meta 에 법정 기록 10키 0건', raKeysIn(sentOn.meta).length === 0, JSON.stringify(raKeysIn(sentOn.meta)));
  check('가림 ON — 원본 meta 의 10키·긴 명단은 그대로', RA_KEYS.every(function (k) { return k in fullOn; }) && fullOn.raParticipants === participants);
  check('가림 ON — 남은 일반 필드의 전화번호 가림은 그대로 동작', sentOn.meta.owner.indexOf('[연락처]') >= 0 && sentOn.meta.taskName === '합성 링크 교체 작업');
  const vOnA = G.validate('jsa-analyze', { detailLevel: 'simple', meta: sentOn.meta, photos: [] });
  check('가림 ON — 전송 meta analyze _guard.validate ok:true', vOnA.ok === true, JSON.stringify(vOnA));
  const vOnS = G.validate('jsa-analyze', { mode: 'split', sourceText: '작업 목록\n1. 밸브 교체', meta: sentOn.meta });
  check('가림 ON — 전송 meta split _guard.validate ok:true', vOnS.ok === true, JSON.stringify(vOnS));

  /* --- 실제 요청 경로별 캡처 검증 --- */
  const envA = makeEnv({ redactOn: false });
  fillRaForm(envA, participants);
  await envA.T.analyze({ confirmed: true, newNumber: false });
  const aCall = envA.calls.filter(function (c) { return c.url.indexOf('/api/jsa-analyze') >= 0; }).pop();
  check('analyze 실제 요청 본문 meta 에 10키 0건', !!aCall && raKeysIn(aCall && aCall.body && aCall.body.meta).length === 0, aCall ? JSON.stringify(raKeysIn(aCall.body.meta)) : 'no call');
  check('analyze 실제 요청 _guard.validate ok:true', !!aCall && G.validate('jsa-analyze', aCall.body).ok === true);

  const envAO = makeEnv({ redactOn: true });
  fillRaForm(envAO, participants);
  await envAO.T.analyze({ confirmed: true, newNumber: false });
  const aCallOn = envAO.calls.filter(function (c) { return c.url.indexOf('/api/jsa-analyze') >= 0; }).pop();
  check('analyze(가림 ON) 실제 요청 meta 에 10키 0건 + validate ok:true', !!aCallOn && raKeysIn(aCallOn.body.meta).length === 0 && G.validate('jsa-analyze', aCallOn.body).ok === true);

  const envB = makeEnv({ redactOn: false });
  fillRaForm(envB, participants);
  await envB.T.batchRequest(envB.T.readForm(), [], 'simple');
  const bCall = envB.calls.filter(function (c) { return c.url.indexOf('/api/jsa-analyze') >= 0; }).pop();
  check('batchRequest(일괄 생성) 실제 요청 meta 에 10키 0건', !!bCall && raKeysIn(bCall.body.meta).length === 0, bCall ? JSON.stringify(raKeysIn(bCall.body.meta)) : 'no call');
  check('batchRequest 실제 요청 _guard.validate ok:true', !!bCall && G.validate('jsa-analyze', bCall.body).ok === true);

  const envS = makeEnv({ redactOn: false });
  fillRaForm(envS, participants);
  envS.el('batchPaste').value = '작업 목록\n1. 밸브 교체\n2. 펌프 점검';
  await envS.T.splitBatchTasks();
  const sCall = envS.calls.filter(function (c) { return c.body && c.body.mode === 'split'; }).pop();
  check('split 실제 요청 본문 meta 에 10키 0건', !!sCall && raKeysIn(sCall.body.meta).length === 0, sCall ? JSON.stringify(raKeysIn(sCall.body.meta)) : 'no call');
  check('split 실제 요청 _guard.validate ok:true', !!sCall && G.validate('jsa-analyze', sCall.body).ok === true);

  const envU = makeEnv({ redactOn: false });
  fillRaForm(envU, participants);
  envU.el('upgPaste').value = '기존 위험성평가 문서 원문입니다. 밸브 교체 작업의 위험요소와 안전대책, 개선대책 수립 내용을 정리한 문서입니다.';
  await envU.T.runUpgrade({ skipImages: true });
  const uCall = envU.calls.filter(function (c) { return c.url.indexOf('/api/jsa-upgrade') >= 0; }).pop();
  check('runUpgrade 실제 요청 meta 에 10키 0건', !!uCall && raKeysIn(uCall.body.meta).length === 0, uCall ? JSON.stringify(raKeysIn(uCall.body.meta)) : 'no call');
  check('runUpgrade 실제 요청 _guard.validate ok:true', !!uCall && G.validate('jsa-upgrade', uCall.body).ok === true);

  /* 영상 분석(js/jsa-p45.js)은 maskMetaForSend 대신 공개 JSA.readForm + maskMeta 를 쓴다 — 공개 창구에서도 0건이어야 한다 */
  const envV = makeEnv({ redactOn: true });
  fillRaForm(envV, participants);
  const videoMeta = envV.JSA.readForm();
  check('영상 경로 공개 JSA.readForm 에 법정 기록 10키 0건', raKeysIn(videoMeta).length === 0 && videoMeta.taskName === '합성 링크 교체 작업');
  const videoSent = envV.window.JSARedact.maskMeta(Object.assign({}, videoMeta));
  check('영상 경로 maskMeta 사본에도 법정 기록 10키 0건 + validate ok:true', raKeysIn(videoSent.meta).length === 0 && G.validate('jsa-analyze', { detailLevel: 'simple', sourceType: 'video', meta: videoSent.meta, photos: [] }).ok === true);
  check('내부 readForm(저장·출력용)에는 영상 경로에서도 10키 보존', raKeysIn(envV.T.readForm()).length === 10);

  /* 정적 확인 — js/jsa.js 의 AI 전송 meta 는 모두 maskMetaForSend 파생 */
  const jsaSrc = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
  check('jsa.js 전송 경로가 모두 maskMetaForSend 를 거친다', (jsaSrc.match(/meta:\s*metaSent\.meta/g) || []).length >= 2 && /meta:\s*splitMeta\.meta/.test(jsaSrc) && /meta:\s*upMeta\.meta/.test(jsaSrc) && /var metaSent = maskMetaForSend\(meta\)/.test(jsaSrc));
}

section('8) RA-COMPLIANCE-DATE-01 — 실제 달력 날짜 검증·잘못된 완료일 허위 기한 금지');
{
  function dueOf(d) { return JSA.raRetentionDue({ raImproveDone: d }); }
  function linesOf(d) { return JSA.raLines({ raType: '정기', raImproveDone: d }).join('\n'); }
  check('정상 날짜 2027-02-01 → 2030-02-01', dueOf('2027-02-01') === '2030-02-01');
  check('정상 날짜 2027-12-31 → 2030-12-31', dueOf('2027-12-31') === '2030-12-31');
  check('윤년 2024-02-29 → 2027-02-28', dueOf('2024-02-29') === '2027-02-28', dueOf('2024-02-29'));
  check('윤년 2028-02-29 → 2031-02-28', dueOf('2028-02-29') === '2031-02-28');
  check('윤년 아닌 2027-02-29 는 무효', dueOf('2027-02-29') === '' && JSA.raDateValid('2027-02-29') === false);
  check('세기 윤년 규칙 2000-02-29 유효·1900-02-29 무효', JSA.raDateValid('2000-02-29') === true && JSA.raDateValid('1900-02-29') === false);
  check('빈 값 → 빈 문자열(기한 미계산)', dueOf('') === '' && dueOf(null) === '' && JSA.raDateValid('') === false);
  const invalidDates = ['2027-02-30', '2027-04-31', '2027-13-01', '2027-00-15', '2027-03-00'];
  invalidDates.forEach(function (d) {
    const due = dueOf(d);
    const ln = linesOf(d);
    check('무효 날짜 ' + d + ' → 기한 미계산·"확인/수정 필요 (유효하지 않은 날짜)" 안내', due === '' && ln.indexOf('확인/수정 필요 (유효하지 않은 날짜)') >= 0 && !/만료\s*\d{4}-\d{2}-\d{2}/.test(ln) && ln.indexOf('2030-') < 0, 'due=' + due + ' / ' + ln.replace(/\n/g, ' | '));
  });
  check('무효 날짜는 JSA.raDateValid false', invalidDates.every(function (d) { return JSA.raDateValid(d) === false; }));
  check('형식 오류(2027/02/01·2027-2-1·2027-02-01x) 무효', ['2027/02/01', '2027-2-1', '2027-02-01x'].every(function (d) { return JSA.raDateValid(d) === false; }));
  check('앞뒤 공백은 trim 후 판정(2027-02-01 ) → 유효', JSA.raDateValid('2027-02-01 ') === true);
  check('정상 날짜는 그대로 "만료 2030-02-01" 표시', linesOf('2027-02-01').indexOf('보존: 3년 (개선대책 수립 완료 2027-02-01, 만료 2030-02-01)') >= 0);
  check('완료일 비고 다른 항목만 있으면 기산 안내 유지', JSA.raLines({ raType: '최초' }).join('|').indexOf('보존: 3년 (개선대책 수립 완료일 다음 날부터 기산)') >= 0);
  check('완료일 포함 아무 값도 없으면 빈 배열', JSA.raLines({ raImproveDone: '' }).length === 0);

  /* 화면 실시간 안내 */
  const envD = makeEnv({ redactOn: false });
  envD.el('fRaImproveDone').value = '2027-02-30';
  envD.T.updateRaRetentionUI();
  const uiBad = envD.el('raRetentionDue').textContent;
  check('화면 안내 — 무효 날짜는 "확인/수정 필요 (유효하지 않은 날짜)"·만료 예정일 미표시', uiBad.indexOf('확인/수정 필요 (유효하지 않은 날짜)') >= 0 && uiBad.indexOf('만료 예정일') < 0 && uiBad.indexOf('2030-') < 0, uiBad);
  envD.el('fRaImproveDone').value = '2024-02-29';
  envD.T.updateRaRetentionUI();
  check('화면 안내 — 윤년 2024-02-29 → 2027-02-28 표시', envD.el('raRetentionDue').textContent.indexOf('2027-02-28') >= 0, envD.el('raRetentionDue').textContent);
  envD.el('fRaImproveDone').value = '';
  envD.T.updateRaRetentionUI();
  check('화면 안내 — 빈 값이면 기본 문구', envD.el('raRetentionDue').textContent.indexOf('계산합니다') >= 0);

  /* 저장/복원 → 화면·PDF/인쇄 모델 일치 (무효 날짜가 허위 기한으로 바꾸지 않음) */
  const badMeta = {
    taskName: '합성 복원 작업', docNo: 'HSE-JSA-2027-778', rev: '0', date: '2027-01-05',
    raType: '정기', raDate: '2027-01-05', raOwner: '합성 담당자', raParticipants: '합성 근로자',
    raRep: '합성 대표', raJoinMethod: '합성 점검', raSharePlan: '합성 사전 공유', raShareResult: '합성 사후 공유',
    raShareTarget: '합성 전 근로자', raImproveDone: '2027-02-30'
  };
  const recBad = { meta: badMeta, flow: [], items: [], status: 'draft', workflow: {} };
  const rowBad = T.recToRow(recBad);
  check('저장 — workflow.compliance 에 원문 완료일 보존(임의 보정 없음)', rowBad.workflow.compliance && rowBad.workflow.compliance.raImproveDone === '2027-02-30');
  const recBack = T.rowToRec(Object.assign({ id: 'ra-bad', created_at: '', updated_at: '' }, rowBad));
  const docBack = T.docFromRec(recBack);
  check('복원 — doc.meta 에 원문 완료일 유지', docBack.meta.raImproveDone === '2027-02-30');
  const docBad = { meta: docBack.meta, flow: [], phases: [{ phase: '1. 작업전', rows: [{ task: '점검', hazard: '끼임', measure: '차단', hazards: [{ hazard: '끼임', measure: '차단' }] }] }] };
  const vBad = T.itemValues(docBad);
  check('복원 문서 itemValues — 무효 날짜 안내·허위 만료일 0', vBad.summary.indexOf('확인/수정 필요 (유효하지 않은 날짜)') >= 0 && !/만료\s*\d{4}-\d{2}-\d{2}/.test(vBad.summary) && vBad.summary.indexOf('2030-') < 0);
  const modelBad = T.buildPrintModel(docBad, false);
  const sumItem = modelBad.items.filter(function (it) { return it.label === '작업개요'; })[0];
  check('PDF/인쇄 모델 — 무효 날짜 안내·허위 만료일 0', !!(sumItem && sumItem.value.indexOf('확인/수정 필요 (유효하지 않은 날짜)') >= 0 && !/만료\s*\d{4}-\d{2}-\d{2}/.test(sumItem.value)));
  const htmlBad = T.formHtml(docBad, { withEvidence: false });
  check('인쇄 HTML — 무효 날짜 안내·허위 만료일 0', htmlBad.indexOf('확인/수정 필요 (유효하지 않은 날짜)') >= 0 && !/만료\s*\d{4}-\d{2}-\d{2}/.test(htmlBad));

  /* jsa-eval.js — 같은 날짜 검증(대체 함수 포함)과 평가표 HTML(미리보기·PDF) 일치 */
  const EVAL_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa-eval.js'), 'utf8');
  function makeEvalEnv(jsaRef) {
    const els = new Map();
    const document = {
      readyState: 'loading',
      getElementById(id) { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
      querySelector() { return null; }, querySelectorAll() { return []; },
      addEventListener() {}, removeEventListener() {}, createElement() { return mkEl('_new'); },
      body: mkEl('body'), documentElement: mkEl('html')
    };
    const store = {};
    const window = {
      location: { search: '', href: 'https://hse.example/jsa.html' },
      localStorage: { getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; }, setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; } },
      sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      document, navigator: { userAgent: 'node' },
      setTimeout, clearTimeout, setInterval, clearInterval,
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
      confirm() { return true; }, alert() {}, console,
      CustomEvent: class { constructor(t) { this.type = t; } }
    };
    if (jsaRef) window.JSA = jsaRef;
    window.window = window;
    const sandbox = {
      window, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
      URLSearchParams, CustomEvent: window.CustomEvent, navigator: window.navigator, location: window.location,
      localStorage: window.localStorage, performance: { now: () => Date.now() }, alert() {}, confirm() { return true; }
    };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(EVAL_RAW, sandbox, { filename: 'jsa-eval.js' });
    return { EV: window.JSAEval, window };
  }
  const evNoJsa = makeEvalEnv(null);
  check('jsa-eval.js 대체 raLinesOf 존재', !!(evNoJsa.EV && typeof evNoJsa.EV.raLinesOf === 'function'));
  const dateCases = ['2027-02-01', '2027-01-01', '2024-02-29', '2028-02-29', '2027-02-29', '2027-02-30', '2027-04-31', '2027-13-01', '2027-00-15', '2027-03-00', '', '2027/02/01'];
  dateCases.forEach(function (d) {
    const m = { raType: '정기', raImproveDone: d };
    const a = JSON.stringify(JSA.raLines(m));
    const b = JSON.stringify(evNoJsa.EV.raLinesOf(m));
    check('jsa.js ↔ jsa-eval.js 대체 줄 일치 — 완료일 "' + d + '"', a === b, a === b ? '' : a + ' vs ' + b);
  });
  const evDeleg = makeEvalEnv({ raLines: JSA.raLines });
  check('jsa-eval.js — JSA.raLines 가 있으면 그대로 사용(평가표 Excel·PDF 와 동일 문구)', JSON.stringify(evDeleg.EV.raLinesOf({ raType: '정기', raImproveDone: '2027-02-30' })) === JSON.stringify(JSA.raLines({ raType: '정기', raImproveDone: '2027-02-30' })));
  /* 평가표 미리보기/PDF HTML(metaTableHtml → raLinesOf) */
  try {
    const ev = makeEvalEnv(null);
    ev.EV.setKind('freq_sev', { quiet: true });
    const docEv = { meta: { taskName: '합성 복원 작업', raType: '정기', raImproveDone: '2027-02-30' }, flow: [], phases: [{ phase: '1. 작업전', rows: [{ task: '점검', hazard: '끼임', measure: '차단', hazards: [{ hazard: '끼임', measure: '차단' }] }] }] };
    const hEv = ev.EV.docHtml(docEv);
    check('평가표 미리보기/PDF HTML — 무효 날짜 안내·허위 만료일 0', hEv.indexOf('확인/수정 필요 (유효하지 않은 날짜)') >= 0 && !/만료\s*\d{4}-\d{2}-\d{2}/.test(hEv));
    docEv.meta.raImproveDone = '2027-02-01';
    const hEvOk = ev.EV.docHtml(docEv);
    check('평가표 미리보기/PDF HTML — 정상 날짜는 만료 2030-02-01 표시', hEvOk.indexOf('만료 2030-02-01') >= 0);
  } catch (e) {
    check('평가표 미리보기/PDF HTML 렌더 가능', false, (e && e.message) || String(e));
  }
}

console.log('\n============================================================');
console.log(' 결과: PASS ' + passed + ' / FAIL ' + failed);
if (failed) { console.log(' 실패 목록:\n  - ' + failures.join('\n  - ')); process.exit(1); }
