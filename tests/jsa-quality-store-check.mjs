/**
 * HSE-JSA-QUALITY-FIX-01 (Issue #34) — 저장/복사/개정·업그레이드·영상 반영 경로의 평가 칸 보존 회귀 (Node vm, 오프라인)
 *
 *   node tests/jsa-quality-store-check.mjs
 *
 * js/jsa.js 를 vm 안에서 실제 소스 그대로 실행하고 DOM·fetch 만 가짜로 둔다.
 *  - currentRecord → (JSON 직렬화) → docFromRec 왕복에서 모든 위험쌍의 평가 칸과
 *    수동 전문 판단·보정·재검토 메타(manual/calc/ai/review)가 보존되는지
 *  - recToRow → rowToRec(서버 저장 행) 왕복에서도 items 의 평가 메타가 보존되는지
 *  - applyUpgrade(업그레이드)·JSA.p45.applyExternal(전용 영상)가 평가 칸·메타를 버리지 않는지
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
const SRC = SRC_RAW.replace(/\}\)\(\);\s*$/, '\n  window.__q34store = { state: state, currentRecord: currentRecord, phasesFromItems: phasesFromItems, docFromRec: docFromRec, applyUpgrade: applyUpgrade, recToRow: recToRow, rowToRec: rowToRec };\n})();\n');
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
    id, value: '', innerHTML: '', textContent: '', className: '', placeholder: '', style: {}, __jsaHtml: undefined, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return ''; }, removeAttribute() {},
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, focus() {}, blur() {},
    insertAdjacentHTML() {}, scrollIntoView() {}, click() {},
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
  const calls = [];
  const fetchStub = async (url, opts) => {
    calls.push({ url: String(url), bodyText: String((opts && opts.body) || '') });
    return { status: 200, ok: true, headers: { get() { return ''; } }, json: async () => ({}), text: async () => '{}' };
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
  return { JSA: window.JSA, T: window.__q34store, el: (id) => document.getElementById(id) };
}

const env = makeEnv();
const { JSA, T } = env;

console.log('\n============================================================');
console.log(' HSE-JSA-QUALITY-FIX-01 — 저장/복사/개정·업그레이드·영상 평가 칸 보존');
console.log('============================================================');

const manualPair = {
  hazard: '누출', measure: '점검', freq: '2', sev: '3', score: '5', grade: '보통',
  scoreSource: 'manual', calcScore: '6', calcGrade: '보통', manualScore: '5', manualGrade: '보통',
  manualBasis: '현장 경험상 노출 시간이 짧음', manualAt: '2026-12-22T00:00:00.000Z',
  reviewRequired: '1', reviewLabel: '수동 전문 판단 — 근거 확인·재검토 필요'
};
const aiPair = {
  hazard: '협착', measure: '고정', freq: '3', sev: '3', score: '9', grade: '높음',
  scoreSource: 'computed', aiScore: '1', aiGrade: '낮음',
  reviewRequired: '1', reviewLabel: 'AI 제공 점수 보정됨 — 재검토 필요'
};

section('저장 레코드 → 다시 열기 왕복 (복사·개정도 같은 변환을 쓴다)');
{
  T.state.doc = {
    meta: { docNo: 'HSE-JSA-2026-001', rev: '0', taskName: '밸브 점검' },
    flow: ['1. 준비', '2. 작업'],
    basis: 'photo', photosSent: 2, textOnly: false, edited: true,
    phases: [
      { phase: '1. 작업전', rows: [] },
      { phase: '2. 작업시', rows: [{ task: '밸브 점검', hazard: '누출', measure: '점검', evidence: 'IMG_1.jpg', hazards: [manualPair, aiPair] }] },
      { phase: '3. 작업종료 후', rows: [] }
    ]
  };
  T.state.current = { id: 'loc-1', origin: 'local', meta: T.state.doc.meta, media: [], workflow: {}, createdAt: '2026-12-22T00:00:00.000Z' };
  T.state.reference = null;
  T.state.appliedLevel = 'simple'; T.state.detailLevel = 'simple'; T.state.dirty = true;
  const rec = T.currentRecord();
  const rec2 = JSON.parse(JSON.stringify(rec));   /* localStorage·전송 직렬화와 같은 왕복 */
  const it = rec2.items && rec2.items[0];
  check('저장 items: 두 위험쌍 모두 유지', it && Array.isArray(it.hazards) && it.hazards.length === 2, it && JSON.stringify(it.hazards && it.hazards.map((h) => h.hazard)));
  check('저장 items 쌍1: 수동 판단 분리 필드·근거·재검토 보존', it && it.hazards[0].manualScore === '5' && it.hazards[0].calcScore === '6' && it.hazards[0].manualBasis === '현장 경험상 노출 시간이 짧음' && it.hazards[0].reviewRequired === '1', it && JSON.stringify(it.hazards[0]));
  check('저장 items 쌍2: AI 원문·보정·재검토 보존', it && it.hazards[1].aiScore === '1' && it.hazards[1].aiGrade === '낮음' && it.hazards[1].reviewRequired === '1', it && JSON.stringify(it.hazards[1]));
  check('저장 items 첫 쌍 별칭에도 메타 복사', it && it.manualScore === '5' && it.reviewRequired === '1');
  const doc = T.docFromRec(rec2);
  const row = doc.phases[1].rows[0];
  check('다시 열기: 두 위험쌍 유지 + 쌍1 수동·쌍2 보정 메타 보존',
    row && row.hazards.length === 2 && row.hazards[0].manualScore === '5' && row.hazards[0].manualBasis === '현장 경험상 노출 시간이 짧음' &&
    row.hazards[1].aiScore === '1' && row.hazards[1].reviewRequired === '1',
    row && JSON.stringify(row.hazards));
  check('다시 열기: 행 별칭에도 첫 쌍 평가 메타 보존', row && row.score === '5' && row.manualScore === '5' && row.reviewRequired === '1');
  const srvRow = T.recToRow(rec);
  const backRec = T.rowToRec(Object.assign({ id: 'r1', doc_date: null, doc_no: 'HSE-JSA-2026-001', revision_no: 0, job_title: '밸브 점검', status: 'draft', created_at: '', updated_at: '', flow_steps: rec.flow }, srvRow));
  const backItem = backRec.items && backRec.items[0];
  check('서버 저장 행(recToRow→rowToRec) 왕복에서도 평가 메타 보존', backItem && backItem.hazards[0].manualScore === '5' && backItem.hazards[1].aiScore === '1' && backItem.hazards[1].reviewRequired === '1');
}

section('업그레이드 반영(applyUpgrade) — 평가 칸·메타를 버리지 않는다');
{
  const up = {
    diagnosis: { summary: '진단', missingSteps: [], weakHazards: [], weakControls: [], improvements: [] },
    upgraded: {
      meta: { docTitle: '밸브 교체', processName: '공정', equipment: '설비', ppe: [], tools: [], jobSummary: '개요' },
      flowSteps: ['1. 준비', '2. 작업'],
      items: [{
        phase: '2. 작업시', work: '밸브 교체', evidence: '기존 문서', needCheck: false,
        hazards: [
          { hazard: '누출', control: '점검', freq: '2', sev: '3', score: '5', grade: '보통', manualScore: '5', calcScore: '6', manualBasis: '현장 판단', reviewRequired: '1', reviewLabel: '수동 전문 판단' },
          { hazard: '협착', control: '고정', freq: '3', sev: '3', score: '9', grade: '높음', aiScore: '1', aiGrade: '낮음', reviewRequired: '1' }
        ]
      }]
    }
  };
  T.state.upFiles = []; T.state.upDocImages = []; T.state.upPhotos = []; T.state.upDocScanned = false;
  T.applyUpgrade(up, { model: 'test', detailLevel: 'simple' });
  const row = T.state.doc.phases[1].rows[0];
  check('업그레이드 반영: 두 위험쌍 평가 칸(freq·sev·score·grade) 보존',
    row && row.hazards.length === 2 && row.hazards[0].freq === '2' && row.hazards[0].sev === '3' && row.hazards[0].score === '5' && row.hazards[0].grade === '보통' &&
    row.hazards[1].freq === '3' && row.hazards[1].score === '9' && row.hazards[1].grade === '높음',
    row && JSON.stringify(row.hazards));
  check('업그레이드 반영: 수동 판단·AI 보정 메타 보존', row && row.hazards[0].manualScore === '5' && row.hazards[0].manualBasis === '현장 판단' && row.hazards[1].aiScore === '1');
}

section('전용 영상 결과 반영(JSA.p45.applyExternal) — 평가 칸·메타·근거 상태 보존');
{
  const result = {
    flow: ['1. 준비', '2. 작업'],
    phases: [{
      phase: '2. 작업시', rows: [{
        task: '롤러 청소', evidence: '영상 00분03초', evidenceStatus: 'observed', evidenceLabel: '관측',
        hazards: [
          { hazard: '말림', measure: '정지 확인', freq: '3', sev: '3', score: '9', grade: '높음', reviewRequired: '1', reviewLabel: 'AI 제공 점수 보정됨 — 재검토 필요', aiScore: '1', aiGrade: '낮음' },
          { hazard: '분진', measure: '방진마스크', freq: '2', sev: '2', score: '4', grade: '보통' }
        ]
      }]
    }],
    observed: [], needCheck: []
  };
  JSA.p45.applyExternal(result, { model: 'test', detailLevel: 'simple' }, 'simple');
  const row = T.state.doc.phases[1].rows[0];
  check('영상 반영: 두 위험쌍 평가 칸 모두 보존', row && row.hazards.length === 2 && row.hazards[0].score === '9' && row.hazards[1].score === '4', row && JSON.stringify(row.hazards));
  check('영상 반영: 보정·재검토 메타와 근거 상태 보존', row && row.hazards[0].aiScore === '1' && row.hazards[0].reviewRequired === '1' && row.evidence === '영상 00분03초' && row.evidenceStatus === 'observed');
}

section('한 작업 8위험 × 각 5대책 저장/재열기/출력');
{
  const hazards=Array.from({length:8},(_,i)=>({hazard:'H-'+i,measure:Array.from({length:5},(_,k)=>(k+1)+'. M-'+i+'-'+k).join('\n')}));
  T.state.doc={meta:{docNo:'QA-ONLY',taskName:'가상 작업'},flow:['준비','작업','종료'],phases:[{phase:'1. 작업전',rows:[{task:'가상 단계',hazards}]},{phase:'2. 작업시',rows:[]},{phase:'3. 작업종료 후',rows:[]}]};
  T.state.current=null; T.state.reference=null; T.state.appliedLevel='detailed';
  const record=JSON.parse(JSON.stringify(T.currentRecord()));
  const rec2=T.rowToRec(Object.assign({id:'synthetic',doc_no:'QA-ONLY',job_title:'가상 작업'},T.recToRow(record)));
  const doc=T.docFromRec(rec2), after=doc.phases[0].rows[0].hazards;
  check('한 작업 8개 위험 저장·재열기',after.length===8);
  check('각 위험 5개 대책 줄바꿈·순서·내용 보존',after.every((h,i)=>h.hazard===hazards[i].hazard&&h.measure===hazards[i].measure));
  const html=JSA.formHtml(doc,{withEvidence:true,noRowspan:true});
  check('HTML 미리보기·인쇄에 40개 대책 모두 존재',hazards.every(h=>h.measure.split('\n').every(m=>html.includes(m))));
}
console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
console.log('==============================================');
if (failures.length) { console.log('실패 목록:\n - ' + failures.join('\n - ')); process.exit(1); }
