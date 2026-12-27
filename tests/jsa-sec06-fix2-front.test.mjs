/**
 * SEC-06 FIX-02 — DEF-SEC06-05~07 (JSA 근거 표시·보존·일괄 실패 상태) 프런트 회귀 테스트 (Node vm, 오프라인)
 *
 *   node tests/jsa-sec06-fix2-front.test.mjs
 *
 * JS/jsa.js · js/jsa-formfit.js · js/jsa-pdf.js 를 vm 안에서 실제 소스 그대로 실행하고 DOM·fetch·localStorage 만 가짜로 둔다.
 *  - DEF-SEC06-05: 이미지 0장인 최초 일반 텍스트 분석·파일 일괄·업그레이드에서 renderNotes 가
 *      "사진에서 확인된 사실" 을 표시하지 않고 doc.basis='text'·행 근거 '입력정보 기반' 으로 일관되게 기록하는지.
 *      실제 사진을 보낸 경로는 photo 근거를 유지하고, 명시적 사진 제외(retryTextOnly)와 일반 무이미지 경로의 의미 차이 유지.
 *  - DEF-SEC06-06: currentRecord().basis · JSON 저장→docFromRec · recToRow→rowToRec→docFromRec · 게스트 재열기 formHtml ·
 *      개정/복제 · 표준 PDF/Excel/HTML 및 사용자 양식(j/sa-formfit.js) 출력까지 근거와 경고가 유지되는지,
 *      레거시(출처 미상) 행을 사진 분석으로 간주하지 않고 승인·이력·사용자 입력을 훼손하지 않는지.
 *  - DEF-SEC06-07: paintBatchProgress 가 실패를 완료로 합산하지 않는지(전체 실패 422 · 혼합 · 429 · 중단 · 기존 생성 건 · 전체 성공).
 * 실제 네트워크·브라우저·DB·AI 호출은 없다.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
const HOOK = '\n  window.__sec06fix2 = { state: state, analyze: analyze, runUpgrade: runUpgrade, renderNotes: renderNotes, renderBatchTasks: renderBatchTasks, currentDoc: currentDoc, currentRecord: currentRecord, recToRow: recToRow, rowToRec: rowToRec, docFromRec: docFromRec, formHtml: formHtml, buildPrintModel: buildPrintModel, buildWorkbook: buildWorkbook, doSave: doSave, openRecord: openRecord, loadAsNew: loadAsNew, batchGenerateAll: batchGenerateAll, paintBatchProgress: paintBatchProgress };\n})();\n';
const SRC = SRC_RAW.replace(/\}\)\(\);\s*$/, HOOK);
if (SRC === SRC_RAW) { console.error('jsa.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

let passed = 0, failed = 0;
const failures = [];
const check = (label, cond, detail = '') => {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
};
const section = (t) => console.log('\n■ ' + t);

const IMG422 = {
  ok: false, error: 'privacy_image_blocked', code: 'image_external_transfer_blocked', categories: ['image'],
  message: '사진·문서 이미지·영상 프레임은 서버에서 개인정보 가림(얼굴·글자·서명)을 검증할 수 없어 외부 AI로 전송하지 않았습니다. 사진을 빼고 가려진 작업정보·문서 텍스트만으로 다시 시도해 주세요.'
};
/* 무이미지 스텁 응답 — 사진에서 확인했다는 observed·사진 파일명 evidence 를 일부러 담아 오표시를 재현한다 */
const ANALYZE_TXT = {
  summary: '테스트 작업개요', flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: '작업장 확인', hazard: '전도', measure: '정리정돈', evidence: 'IMG_1.jpg' }] },
    { phase: '2. 작업시', rows: [{ task: '본작업', hazard: '협착', measure: '방호덮개', evidence: 'IMG_2.jpg' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '정리', hazard: '재가동', measure: '확인 후 재가동', evidence: '' }] }
  ],
  observed: ['사진에서 확인된 작업자가 안전모를 착용하지 않음', '사진 속 작업대 주변 정리가 안 됨'],
  needCheck: ['현장에서 작업자 보호구 착용 확인'], ppe: ['안전모'], tools: ['렌치']
};
const ANALYZE_PHOTO = {
  summary: '사진 기반 작업개요', flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: '작업장 확인', hazard: '전도', measure: '정리정돈', evidence: 'p1.jpg' }] },
    { phase: '2. 작업시', rows: [{ task: '본작업', hazard: '협착', measure: '방호덮개', evidence: 'p1.jpg' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '정리', hazard: '재가동', measure: '확인 후 재가동', evidence: 'p1.jpg' }] }
  ],
  observed: ['사진에서 확인된 작업자 위치'], needCheck: ['현장 확인'], ppe: ['안전모'], tools: ['렌치']
};
const UPGRADE_FIX2 = {
  diagnosis: { summary: '테스트 진단 요약입니다.', missingSteps: ['LOTO'], weakHazards: [], weakControls: [], improvements: [{ before: '전원 차단', after: 'LOTO 확인' }] },
  upgraded: {
    meta: { docTitle: '테스트 JSA', processName: '공정', equipment: '설비', ppe: ['안전화'], tools: ['렌치'], jobSummary: '작업 요약' },
    flowSteps: ['1. 준비', '2. 작업'],
    items: [
      { phase: '1. 작업전', work: '확인', hazard: '전도', control: '정리', evidence: 'IMG_9.jpg', needCheck: false },
      { phase: '2. 작업시', work: '본작업', hazard: '협착', control: '방호', evidence: '기존 문서', needCheck: true }
    ]
  }
};
const TEXT_WARNING = '사진·이미지는 전송하지 않음 — 입력정보(텍스트)만으로 AI 분석한 초안입니다.';

function mkEl(id) {
  return {
    id, value: '', innerHTML: '', textContent: '', className: '', placeholder: '', checked: false,
    style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return ''; }, removeAttribute() {},
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, focus() {}, blur() {},
    insertAdjacentHTML() {}, scrollIntoView() {}, click() {},
    getContext() { return null; }, getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0 }; }
  };
}

function makeEnv(fetchImpl, opts = {}) {
  const els = new Map();
  const store = Object.create(null);
  const localStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); },
    removeItem(k) { delete store[k]; }
  };
  const document = {
    readyState: 'loading',
    getElementById(id) { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {},
    createElement() { return mkEl('_new'); },
    body: mkEl('body'), head: mkEl('head'), documentElement: mkEl('html'),
    baseURI: 'https://hse.example/jsa.html', activeElement: null
  };
  const calls = [];
  const fetchStub = async (url, o) => {
    const bodyText = String((o && o.body) || '');
    let parsed = null; try { parsed = JSON.parse(bodyText); } catch (e) { /* ignore */ }
    const rec = { url: String(url), bodyText, body: parsed };
    calls.push(rec);
    const r = await fetchImpl(rec, calls.length, els, store);
    return {
      status: r.status, ok: r.status >= 200 && r.status < 300, headers: { get() { return ''; } },
      json: async () => r.body, text: async () => JSON.stringify(r.body)
    };
  };
  const window = {
    innerWidth: 1440,
    location: { search: '', href: 'https://hse.example/jsa.html' },
    localStorage, sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm() { return true; }, alert() {}, console,
    fetch: fetchStub,
    HSELibs: { load() { return Promise.resolve(false); } },
    supabase: { createClient: () => ({auth:{getSession:async()=>({data:{session:null},error:null})}}) }, // synthetic explicit guest
    CustomEvent: class { constructor(t) { this.type = t; } },
    print() { window.__printCount = (window.__printCount || 0) + 1; },
    JSARedact: {
      isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {},
      maskMeta(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
      maskText(t) { return { text: t, hits: {}, total: 0 }; },
      maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; },
      restoreDeep(v) { return v; }, init() {}
    }
  };
  window.window = window;
  window.HSEBYOK = {analysisAllowed:()=>true,state:()=>({blocked:false,route:'free',hasKey:false,provider:'',fallbackToServer:false}),payload:()=>({aiRoute:'free'})};
  const sandbox = {
    window, HSEBYOK: window.HSEBYOK, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchStub, URLSearchParams, CustomEvent: window.CustomEvent,
    navigator: window.navigator, location: window.location, localStorage,
    performance: { now: () => Date.now() }, alert() {}, confirm() { return true; }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'jsa.js' });
  if (opts.ExcelJS) window.ExcelJS = opts.ExcelJS;
  const JSA = window.JSA;
  const T = window.__sec06fix2;
  T.state.accountUid = ''; T.state.authState = 'guest'; // explicit confirmed guest fixture; auth transitions have separate coverage
  const el = (id) => document.getElementById(id);
  return { JSA, T, els, el, calls, window, localStorage };
}
const photo = (name, over = {}) => Object.assign({
  name: name || 'p1.jpg', mimeType: 'image/jpeg', b64: 'RkVBAAAA', dataUrl: 'data:image/jpeg;base64,RkVBAAAA',
  w: 100, h: 100, sizeKB: 1, regions: [], masked: false, keptCount: 0, maskGate: { verified: true, reason: '' }
}, over);
const fileItem = (name) => ({
  id: 'b' + Math.random().toString(36).slice(2, 7), kind: 'file', taskName: name, process: '제1공정', summary: '', permit: '',
  photoName: '', photo: null, status: 'ready', checked: true, level: 'simple',
  doc: null, meta: null, current: null, reviewed: false, error: '', ai: null
});
const allEvidence = (doc) => (doc.phases || []).reduce((a, p) => a.concat((p.rows || []).map((r) => r.evidence)), []);
const validRowKeys = ['doc_no', 'revision_no', 'doc_date', 'site_name', 'process_name', 'job_title', 'job_summary', 'department', 'manager_name', 'participants', 'equipment', 'permit_type', 'ppe', 'tools', 'notes', 'detail_level', 'status', 'source_doc_id', 'flow_steps', 'items', 'media_refs', 'workflow'];

console.log('\n============================================================');
console.log(' SEC-06 FIX-02 — DEF-SEC06-05~07 JSA 프런트 회귀 (vm, 오프라인)');
console.log('============================================================');

/* ================================================================ 1 */
section('1) DEF-SEC06-05 — 이미지 0장 최초 일반 텍스트 분석: 사진 관찰 오표시 0 · basis/근거 일관');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_TXT, model: 'stub', ms: 9, detailLevel: 'simple' } }));
  const { JSA, T, el, calls } = env;
  T.state.batch.mode = 'single'; T.state.photos = [];
  el('fTaskName').value = '컨베이어 롤러 청소'; el('fDocNo').value = 'HSE-JSA-2026-001';
  await JSA.analyze();
  const doc = T.state.doc, ai = T.state.ai || {};
  const notes = String(el('aiNotes').innerHTML);
  check('요청 photos: [] (실제 전송 이미지 0장)', calls.length === 1 && Array.isArray(calls[0].body.photos) && calls[0].body.photos.length === 0);
  check('doc.basis="text" · state.ai.basis="text" · photosSent=0', doc && doc.basis === 'text' && ai.basis === 'text' && ai.photosSent === 0, 'doc=' + (doc && doc.basis) + ' ai=' + ai.basis + '/' + ai.photosSent);
  check('일반 텍스트 경로는 명시적 사진 제외(textOnly)와 구분 유지(textOnly=false)', ai.textOnly === false);
  const evs = allEvidence(doc);
  check('모든 행 evidence 가 「입력정보 기반」으로 고정(사진 파일명 잔존 0)', evs.length > 0 && evs.every((x) => x === '입력정보 기반'), JSON.stringify(evs));
  check('renderNotes 에 "사진에서 확인된 사실" 없음(photoClaim=false)', notes.indexOf('사진에서 확인된 사실') < 0);
  check('renderNotes 에 텍스트 기반 안내·입력정보 기반·현장 확인 필요 표시', notes.indexOf('텍스트 기반 분석(사진 제외)') >= 0 && notes.indexOf('입력정보 기반') >= 0 && notes.indexOf('현장 확인 필요') >= 0);
  check('observed 의 사진 관찰 표현이 AI 추론 표현으로 정제됨', notes.indexOf('사진에서 확인된') < 0 && notes.indexOf('사진 속') < 0 && notes.indexOf('입력정보에서 추정한') >= 0);
  check('aiMeta 에 텍스트 기반(사진 제외) 표시', String(el('aiMeta').textContent).indexOf('텍스트 기반(사진 제외)') >= 0, el('aiMeta').textContent);
  check('완료 상태에 텍스트 기반(사진 제외 · 근거: 입력정보 기반) 표시', String(el('analyzeStatus').innerHTML).indexOf('텍스트 기반 분석(사진 제외') >= 0 && String(el('analyzeStatus').innerHTML).indexOf('입력정보 기반') >= 0);
  const html = T.formHtml(T.currentDoc(), { withEvidence: true });
  check('formHtml 에 jsa-basis-note 경고문', html.indexOf('jsa-basis-note') >= 0 && html.indexOf(TEXT_WARNING) >= 0);
  const model = T.buildPrintModel(T.currentDoc(), true);
  check('PDF 인쇄 모델 basis="text"', model.basis === 'text');
}

/* ================================================================ 2 */
section('2) DEF-SEC06-05 — 사진 있는 경로는 photo 근거 유지 · 명시적 retryTextOnly 는 textOnly=true 구분');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }));
  const { JSA, T, el, calls } = env;
  T.state.batch.mode = 'single'; T.state.photos = [photo('p1.jpg')];
  el('fTaskName').value = '컨베이어 롤러 청소'; el('fDocNo').value = 'HSE-JSA-2026-002';
  await JSA.analyze();
  const doc = T.state.doc, ai = T.state.ai || {};
  check('사진 1장 전송 → photos 1장 · doc.basis="photo" · ai.basis="photo" · photosSent=1', calls.length === 1 && calls[0].body.photos.length === 1 && doc.basis === 'photo' && ai.basis === 'photo' && ai.photosSent === 1, 'doc=' + doc.basis + ' ai=' + ai.basis + '/' + ai.photosSent);
  check('사진 근거 행 evidence(p1.jpg) 보존', allEvidence(doc).every((x) => x === 'p1.jpg'), JSON.stringify(allEvidence(doc)));
  check('renderNotes 에 "사진에서 확인된 사실" 표시(photoClaim=true)', String(el('aiNotes').innerHTML).indexOf('사진에서 확인된 사실') >= 0);
  check('사진 기반 초안에는 텍스트 제외 경고(formHtml jsa-basis-note) 없음', T.formHtml(T.currentDoc(), { withEvidence: true }).indexOf('jsa-basis-note') < 0);

  let n = 0;
  const env2 = makeEnv(async () => {
    n++;
    if (n === 1) return { status: 422, body: IMG422 };
    return { status: 200, body: { ok: true, result: ANALYZE_TXT, model: 'stub', ms: 9, detailLevel: 'simple' } };
  });
  const { JSA: JSA2, T: T2, el: el2, calls: calls2 } = env2;
  T2.state.batch.mode = 'single'; T2.state.photos = [photo('p1.jpg')];
  el2('fTaskName').value = '컨베이어 롤러 청소'; el2('fDocNo').value = 'HSE-JSA-2026-003';
  await JSA2.analyze();
  await JSA2.retryTextOnly();
  check('명시적 retryTextOnly → photos: [] · doc.basis="text" · ai.textOnly=true · photosSent=0',
    calls2.length === 2 && calls2[1].body.photos.length === 0 && T2.state.doc.basis === 'text' && T2.state.ai.textOnly === true && T2.state.ai.basis === 'text' && T2.state.ai.photosSent === 0,
    'textOnly=' + T2.state.ai.textOnly + ' basis=' + T2.state.doc.basis);
  check('명시적 텍스트 제외에서도 사진 관찰 표시 0', String(el2('aiNotes').innerHTML).indexOf('사진에서 확인된 사실') < 0);
}

/* ================================================================ 3 */
section('3) DEF-SEC06-05 — 파일 일괄(무이미지) 항목: 텍스트 근거·카드 표시');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_TXT, model: 'stub', ms: 5, detailLevel: 'simple' } }));
  const { T, el } = env;
  T.state.batch.mode = 'single'; T.state.photos = []; T.state.docsLoaded = true;
  el('fTaskName').value = '원료 이송 계통 정비'; el('fDocNo').value = 'HSE-JSA-2026-004';
  T.state.batch.items = [fileItem('컨베이어 정비')];
  await T.batchGenerateAll([0]);
  const it = T.state.batch.items[0];
  check('파일 일괄 항목(사진 없음) → doc.basis="text" · ai.basis="text" · photosSent=0', it.status === 'done' && it.doc && it.doc.basis === 'text' && it.ai && it.ai.basis === 'text' && it.ai.photosSent === 0, 'basis=' + (it.doc && it.doc.basis) + ' ai=' + JSON.stringify(it.ai && { b: it.ai.basis, p: it.ai.photosSent }));
  check('파일 일괄 항목의 모든 행 evidence "입력정보 기반"', allEvidence(it.doc).every((x) => x === '입력정보 기반'), JSON.stringify(allEvidence(it.doc)));
  const card = String(el('batchTaskList').innerHTML);
  check('일괄 카드에 "텍스트 기반(사진 제외) · 각 행의 근거: 입력정보 기반" 표시', card.indexOf('텍스트 기반(사진 제외)') >= 0 && card.indexOf('입력정보 기반') >= 0);
  check('결과 편집기에 열린 문서에도 사진 관찰 표시 0', String(el('aiNotes').innerHTML).indexOf('사진에서 확인된 사실') < 0 && T.state.doc.basis === 'text');
}

/* ================================================================ 4 */
section('4) DEF-SEC06-05 — 사진별 일괄 성공(사진 1장씩)은 photo 근거 유지');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 5, detailLevel: 'simple' } }));
  const { JSA, T, el } = env;
  T.state.batch.mode = 'perPhoto'; T.state.photos = [photo('p1.jpg'), photo('p2.jpg')];
  el('fTaskName').value = '롤러 청소'; el('fDocNo').value = 'HSE-JSA-2026-005';
  await JSA.analyze();
  const it = T.state.batch.items[0];
  check('사진별 항목(1장씩) → doc.basis="photo" · photosSent=1 · evidence(p1.jpg) 보존', T.state.batch.items.length === 2 && it && it.status === 'done' && it.doc.basis === 'photo' && it.ai.basis === 'photo' && it.ai.photosSent === 1 && allEvidence(it.doc).every((x) => x === 'p1.jpg'), JSON.stringify({ b: it && it.doc && it.doc.basis, ev: it && it.doc && allEvidence(it.doc) }));
  check('사진 근거 결과의 aiNotes 에 "사진에서 확인된 사실" 표시', String(el('aiNotes').innerHTML).indexOf('사진에서 확인된 사실') >= 0);
}

/* ================================================================ 5 */
section('5) DEF-SEC06-05 — 업그레이드(무이미지 텍스트만) 응답: 사진 근거 오표시 0 · basis="text"');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: UPGRADE_FIX2, model: 'stub-model', ms: 10, detailLevel: 'simple', usage: { textChars: 100 } } }));
  const { T, el, calls } = env;
  T.state.upDocImages = []; T.state.upPhotos = [];
  el('upgPaste').value = '컨베이어 롤러 교체 작업. 전원을 차단하고 덮개를 열어 롤러를 교체한 뒤 덮개를 닫고 재가동한다. 작업자는 안전화와 장갑을 착용한다.';
  el('fTaskName').value = '롤러 교체';
  await T.runUpgrade();
  const doc = T.state.doc, ai = T.state.ai || {}, u = T.state.upgrade || {};
  check('업그레이드 요청 docImages/photos 모두 0장', calls.length === 1 && calls[0].body.docImages.length === 0 && calls[0].body.photos.length === 0, 'calls=' + calls.length);
  check('업그레이드 doc.basis="text" · ai.basis="text" · upgrade.basis="text" · photosSent=0', doc && doc.basis === 'text' && ai.basis === 'text' && ai.photosSent === 0 && u.basis === 'text' && u.photosSent === 0, JSON.stringify({ d: doc && doc.basis, a: ai.basis, u: u.basis }));
  check('무이미지 업그레이드는 명시적 제외(skipImages)와 구분(textOnly=false)', u.textOnly === false && ai.textOnly === false);
  check('사진 파일명 evidence(IMG_9.jpg)가 근거로 남지 않음', JSON.stringify(doc.phases).indexOf('IMG_9.jpg') < 0 && allEvidence(doc).some((x) => x === '기존 문서'));
  check('renderNotes 에 "사진에서 확인된 사실" 없음 · 텍스트 기반 안내 있음', String(el('aiNotes').innerHTML).indexOf('사진에서 확인된 사실') < 0 && String(el('aiNotes').innerHTML).indexOf('텍스트 기반 분석(사진 제외)') >= 0);
  check('진단 리포트 안내 상자·배지에 텍스트 기반 표시', String(el('upgReportBody').innerHTML).indexOf('텍스트 기반 진단(사진·문서 이미지 제외)') >= 0 && String(el('upgMetaBadge').textContent).indexOf('텍스트 기반(사진 제외)') >= 0, el('upgMetaBadge').textContent);
  check('업그레이드 완료 상태에 텍스트 기반 진단 표시', String(el('upgStatus').innerHTML).indexOf('텍스트 기반 진단(사진·문서 이미지 제외)') >= 0);
  check('업그레이드 결과 formHtml/PDF 모델 basis="text"', T.formHtml(T.currentDoc(), { withEvidence: true }).indexOf('jsa-basis-note') >= 0 && T.buildPrintModel(T.currentDoc(), true).basis === 'text');
}

/* ================================================================ 6 */
section('6) DEF-SEC06-06 — currentRecord().basis · JSON 저장→docFromRec · formHtml 보존');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_TXT, model: 'stub', ms: 5, detailLevel: 'simple' } }));
  const { JSA, T, el } = env;
  T.state.batch.mode = 'single'; T.state.photos = [];
  el('fTaskName').value = '컨베이어 롤러 청소'; el('fDocNo').value = 'HSE-JSA-2026-006'; el('fRev').value = '0';
  await JSA.analyze();
  const rec = T.currentRecord();
  check('currentRecord().basis="text" · textOnly=false · photosSent=0', rec.basis === 'text' && rec.textOnly === false && rec.photosSent === 0, JSON.stringify({ b: rec.basis, t: rec.textOnly, p: rec.photosSent }));
  const recJson = JSON.parse(JSON.stringify(rec));
  const doc2 = T.docFromRec(recJson);
  check('JSON 저장→docFromRec 복원 후 basis="text"', doc2.basis === 'text');
  check('복원 문서 formHtml 에 텍스트 기반 근거 경고 유지', T.formHtml(doc2, { withEvidence: true }).indexOf('jsa-basis-note') >= 0 && T.formHtml(doc2, { withEvidence: true }).indexOf(TEXT_WARNING) >= 0);
  const model2 = T.buildPrintModel(doc2, true);
  check('복원 문서 PDF 모델 basis="text"', model2.basis === 'text');
}

/* ================================================================ 7 */
section('7) DEF-SEC06-06 — recToRow→rowToRec→docFromRec 왕복 · 승인·이력 보존 · 스키마 컬럼만');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_TXT, model: 'stub', ms: 5, detailLevel: 'simple' } }));
  const { JSA, T, el } = env;
  T.state.batch.mode = 'single'; T.state.photos = [];
  el('fTaskName').value = '컨베이어 롤러 청소'; el('fDocNo').value = 'HSE-JSA-2026-007'; el('fRev').value = '0';
  await JSA.analyze();
  const wfExisting = {
    author: '작성자',
    approved: { by: '승인자', at: '2026-12-20T00:00:00.000Z' },
    history: [{ at: '2026-12-20T00:00:00.000Z', from: 'reviewed', to: 'approved', by: '승인자', note: '' }]
  };
  T.state.current = { id: '11111111-1111-4111-8111-111111111111', origin: 'remote', meta: T.state.doc.meta, status: 'approved', workflow: wfExisting };
  const rec = T.currentRecord({ status: 'reviewed' });
  const row = T.recToRow(rec);
  const badKeys = Object.keys(row).filter((k) => validRowKeys.indexOf(k) < 0);
  check('recToRow 가 기존 스키마 컬럼만 사용(신규 컬럼 없음)', badKeys.length === 0, JSON.stringify(badKeys));
  check('row.workflow.analysis={basis:"text",photosSent:0} 기록', row.workflow && row.workflow.analysis && row.workflow.analysis.basis === 'text' && row.workflow.analysis.photosSent === 0, JSON.stringify(row.workflow && row.workflow.analysis));
  const rwf = row.workflow || {};
  check('recToRow 가 기존 승인·이력을 보존(approved.by·history)', !!rwf.approved && rwf.approved.by === '승인자' && Array.isArray(rwf.history) && rwf.history.length === 1 && rwf.author === '작성자');
  const rowFull = Object.assign({ id: '11111111-1111-4111-8111-111111111111', created_at: '2026-12-20T00:00:00.000Z', updated_at: '2026-12-20T00:00:00.000Z' }, row);
  const back = T.rowToRec(rowFull);
  check('rowToRec → basis="text" · textOnly=false · photosSent=0', back.basis === 'text' && back.textOnly === false && back.photosSent === 0, JSON.stringify({ b: back.basis, t: back.textOnly, p: back.photosSent }));
  const bwf = back.workflow || {};
  check('rowToRec → workflow 승인·이력 보존', !!bwf.approved && bwf.approved.by === '승인자' && !!bwf.history && bwf.history.length === 1);
  const doc3 = T.docFromRec(back);
  check('rowToRec→docFromRec 후 basis="text" · formHtml 경고 유지 · 승인 스냅샷 유지', doc3.basis === 'text' && T.formHtml(doc3, { withEvidence: true }).indexOf('jsa-basis-note') >= 0 && !!(doc3.record && doc3.record.workflow && doc3.record.workflow.approved) && doc3.record.workflow.approved.by === '승인자');
  check('행 items 의 사용자 입력(작업·위험·대책) 훼손 없음', row.items.length === 3 && row.items[0].task === '작업장 확인' && row.items[0].hazard === '전도' && row.items[0].measure === '정리정돈' && row.items[0].evidence === '입력정보 기반');

  /* photo 근거 왕복 */
  const recP = Object.assign({}, rec, { basis: 'photo', photosSent: 1, textOnly: false, workflow: {} });
  const rowP = T.recToRow(recP);
  const backP = T.rowToRec(Object.assign({ id: 'r2', created_at: '', updated_at: '' }, rowP));
  check('photo 근거 왕복: analysis.basis="photo" · docFromRec basis="photo" · 경고 없음', !!(rowP.workflow && rowP.workflow.analysis && rowP.workflow.analysis.basis === 'photo') && backP.basis === 'photo' && T.docFromRec(backP).basis === 'photo' && T.formHtml(T.docFromRec(backP)).indexOf('jsa-basis-note') < 0);
}

/* ================================================================ 8 */
section('8) DEF-SEC06-06 — 레거시(출처 미상) 행: 사진 분석으로 간주하지 않음 · 원본 값 보존');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_TXT, model: 'stub', ms: 5, detailLevel: 'simple' } }));
  const { T, el } = env;
  const legacyRow = {
    id: 'legacy-1', doc_no: 'OLD-001', revision_no: 0, job_title: '레거시 작업', job_summary: '', detail_level: 'simple', status: 'draft',
    flow_steps: ['1. 기존 절차'],
    items: [{ phase: '1. 작업전', task: '기존작업', hazard: '전도', measure: '정리', evidence: 'IMG_OLD.jpg' }],
    media_refs: [], created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z'
  };
  const rec = T.rowToRec(legacyRow);
  const doc = T.docFromRec(rec);
  check('workflow 없는 레거시 행 → basis="" (사진 분석으로 간주 안 함)', rec.basis === '' && doc.basis === '', 'rec=' + rec.basis + ' doc=' + doc.basis);
  check('레거시 행의 원본 evidence(IMG_OLD.jpg)·작업 값 그대로 보존', doc.phases[0].rows[0].evidence === 'IMG_OLD.jpg' && doc.phases[0].rows[0].task === '기존작업');
  check('레거시 문서 formHtml 에 텍스트 경고 없음 · 사진 관찰 표시 없음', T.formHtml(doc).indexOf('jsa-basis-note') < 0);
  T.openRecord(rec);
  const notes = String(el('aiNotes').innerHTML);
  check('레거시 문서를 열어도 "사진에서 확인된 사실" 을 표시하지 않음', notes.indexOf('사진에서 확인된 사실') < 0 && T.state.ai.basis === '');
  const rowBack = T.recToRow(Object.assign({}, rec, { basis: '', textOnly: false, photosSent: null }));
  check('레거시 레코드를 다시 저장해도 analysis 를 새로 만들지 않음(basis 미상 유지)', !(rowBack.workflow && rowBack.workflow.analysis) && rowBack.items[0].evidence === 'IMG_OLD.jpg');
}

/* ================================================================ 9 */
section('9) DEF-SEC06-06 — 게스트 저장→재열기(formHtml) · 개정/복제 · 승인/이력 훼손 없음');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_TXT, model: 'stub', ms: 5, detailLevel: 'simple' } }));
  const { JSA, T, el, localStorage } = env;
  T.state.batch.mode = 'single'; T.state.photos = []; T.state.batch.items = [];
  el('fTaskName').value = '컨베이어 롤러 청소'; el('fDocNo').value = 'HSE-JSA-2026-010'; el('fRev').value = '0';
  await JSA.analyze();
  T.state.saveMode = 'insert'; T.state.current = null;
  el('svDocNo').value = 'HSE-JSA-2026-010'; el('svReviewed').checked = false; el('chkReviewed').checked = false; el('svThumbs').checked = false;
  await T.doSave();
  const saved = T.state.current;
  check('게스트 저장 성공 · saved.basis="text"', !!saved && saved.origin === 'local' && saved.basis === 'text' && saved.meta.docNo === 'HSE-JSA-2026-010', saved && (saved.origin + '/' + saved.basis));
  const lsRaw = localStorage.getItem('hse.jsa.docs.v1');
  const lsArr = lsRaw ? JSON.parse(lsRaw) : [];
  check('localStorage 에 basis="text" · photosSent=0 이 저장됨', lsArr.length === 1 && lsArr[0].basis === 'text' && lsArr[0].photosSent === 0 && lsArr[0].items && lsArr[0].items.every((x) => x.evidence === '입력정보 기반'));

  /* 게스트 재열기 */
  const savedCopy = JSON.parse(JSON.stringify(saved));
  T.state.doc = null; T.state.current = null;
  T.openRecord(savedCopy);
  check('게스트 재열기 → state.doc.basis="text" · ai.basis="text"', T.state.doc && T.state.doc.basis === 'text' && T.state.ai && T.state.ai.basis === 'text');
  const reopenHtml = T.formHtml(T.currentDoc(), { withEvidence: true });
  check('게스트 재열기 formHtml 에 텍스트 경고 유지 · 미리보기(previewInner)에도 반영', reopenHtml.indexOf('jsa-basis-note') >= 0 && reopenHtml.indexOf(TEXT_WARNING) >= 0 && String(el('previewInner').innerHTML).indexOf('jsa-basis-note') >= 0);
  check('게스트 재열기 aiNotes 에 텍스트 기반 안내 · 사진 관찰 표시 0', String(el('aiNotes').innerHTML).indexOf('텍스트 기반 분석(사진 제외)') >= 0 && String(el('aiNotes').innerHTML).indexOf('사진에서 확인된 사실') < 0);

  /* 개정판 저장 */
  T.state.current = savedCopy; T.state.saveMode = 'revision';
  el('svDocNo').value = savedCopy.meta.docNo; el('svReviewed').checked = true; el('chkReviewed').checked = true;
  await T.doSave();
  const rev = T.state.current;
  check('개정판 저장 → Rev 1 · basis="text" · sourceDocId=원본', !!rev && rev.meta.rev === '1' && rev.basis === 'text' && rev.sourceDocId === savedCopy.id, rev && (rev.meta.rev + '/' + rev.basis + '/' + rev.sourceDocId + '/' + savedCopy.id));
  const revLs = JSON.parse(localStorage.getItem('hse.jsa.docs.v1') || '[]').filter((x) => x.id === rev.id)[0];
  check('개정판도 저장소에 basis="text" 로 남음', !!revLs && revLs.basis === 'text' && revLs.meta.rev === '1');
  check('개정판은 이전 승인 workflow 를 복사하지 않음', rev && rev.workflow && !rev.workflow.approved && !rev.workflow.history);
  const revCopy = JSON.parse(JSON.stringify(rev));
  T.openRecord(revCopy);
  check('개정판 재열기 → basis="text" · formHtml 경고 유지', T.state.doc.basis === 'text' && T.formHtml(T.currentDoc(), { withEvidence: true }).indexOf('jsa-basis-note') >= 0);

  /* 복제(참고본으로 새 JSA) */
  T.loadAsNew(revCopy);
  check('참고본 불러오기(복제) → doc.basis="text" · formHtml 경고 유지 · 원본 참조 유지', T.state.doc && T.state.doc.basis === 'text' && T.formHtml(T.currentDoc(), { withEvidence: true }).indexOf('jsa-basis-note') >= 0 && T.state.reference && T.state.reference.sourceId === revCopy.id);

  /* 새 문서로 저장(copy 모드) */
  T.state.current = savedCopy; T.state.saveMode = 'copy';
  el('chkReviewed').checked = false; el('svReviewed').checked = false;
  await T.doSave();
  const copied = T.state.current;
  check('copy 모드 저장 → 새 Doc No. · Rev 0 · basis="text" · 원본 참조', !!copied && copied.meta.docNo !== savedCopy.meta.docNo && copied.meta.rev === '0' && copied.basis === 'text' && copied.sourceDocId === savedCopy.id, copied && (copied.meta.docNo + '/' + copied.meta.rev + '/' + copied.basis + '/' + copied.sourceDocId));
  const copyLs = JSON.parse(localStorage.getItem('hse.jsa.docs.v1') || '[]').filter((x) => x.id === copied.id)[0];
  check('복제본도 저장소에 basis="text" 로 남음', !!copyLs && copyLs.basis === 'text');
}

/* ================================================================ 10 */
section('10) DEF-SEC06-06 — 표준 Excel(새로 만들기)·사용자 양식 출력 경로에도 근거 경고 유지');
{
  let ExcelJS = null;
  for (const cand of [process.env.JSA_EXCELJS_PATH, '/workspace/tmp/jsadeps/node_modules/exceljs', 'exceljs'].filter(Boolean)) {
    try { ExcelJS = require(cand); break; } catch (e) { /* 다음 후보 */ }
  }
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_TXT, model: 'stub', ms: 5, detailLevel: 'simple' } }), { ExcelJS });
  const { JSA, T, el } = env;
  T.state.batch.mode = 'single'; T.state.photos = [];
  el('fTaskName').value = '컨베이어 롤러 청소'; el('fDocNo').value = 'HSE-JSA-2026-011';
  await JSA.analyze();
  if (ExcelJS) {
    const wb = await T.buildWorkbook({ blank: false, doc: T.currentDoc() });
    const ws = wb.getWorksheet('JSA') || wb.worksheets[0];
    let note = '';
    for (let r = 1; r <= (ws.rowCount || 0); r++) {
      const v = ws.getCell('A' + r).value;
      if (typeof v === 'string' && v.indexOf('입력정보(텍스트)만으로') >= 0) note = v;
    }
    check('표준 Excel 새로 만들기 경로에 텍스트 근거 안내 행 존재', note.indexOf('사진·이미지는 전송하지 않음') >= 0 && note.indexOf('입력정보(텍스트)만으로 AI 분석한 초안') >= 0, note.slice(0, 80));
    /* 레거시 문서에는 근거 안내 없음 */
    const legacyDoc = Object.assign({}, T.currentDoc(), { basis: '' });
    const wb2 = await T.buildWorkbook({ blank: false, doc: legacyDoc });
    const ws2 = wb2.getWorksheet('JSA') || wb2.worksheets[0];
    let legacyNote = '';
    for (let r = 1; r <= (ws2.rowCount || 0); r++) {
      const v = ws2.getCell('A' + r).value;
      if (typeof v === 'string' && v.indexOf('입력정보(텍스트)만으로') >= 0) legacyNote = v;
    }
    check('basis 없는 레거시 문서 Excel 에는 텍스트 근거 안내가 없음', legacyNote === '');
  } else {
    console.log('  (참고) exceljs 모듈을 찾지 못해 실제 통합문서 대신 소스 경로 검증만 수행합니다.');
  }
  const jsaSrc = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
  check('jsa.js — 템플릿·새로 만들기 두 Excel 경로 모두 appendBasisNoteRow 사용', (jsaSrc.match(/appendBasisNoteRow\(ws, lastRow\)/g) || []).length >= 2);
  const pdfSrc = fs.readFileSync(path.join(ROOT, 'js/jsa-pdf.js'), 'utf8');
  check('jsa-pdf.js — PDF 꼬리말 텍스트 제외 표기 유지 · basis photo 값 보존', pdfSrc.indexOf('사진 제외(텍스트 기반)') >= 0 && /m\.basis === 'text' \|\| m\.basis === 'photo'/.test(pdfSrc));

  /* 사용자 양식(jsa-formfit.js) — 내 양식 미리보기·인쇄·Excel 경로 */
  const FF_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa-formfit.js'), 'utf8');
  const docText = {
    meta: { docNo: 'HSE-JSA-2026-012', taskName: '내 양식 테스트' }, flow: ['1. 준비'],
    phases: [{ phase: '1. 작업전', rows: [{ task: '확인', hazard: '전도', measure: '정리', evidence: '입력정보 기반', hazards: [{ hazard: '전도', measure: '정리' }] }] }],
    basis: 'text'
  };
  function runFormfit(doc) {
    const els = new Map();
    const document = {
      readyState: 'loading',
      getElementById(id) { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
      querySelector() { return null; }, querySelectorAll() { return []; },
      addEventListener() {}, removeEventListener() {}, createElement() { return mkEl('_n'); },
      body: mkEl('body'), head: mkEl('head')
    };
    const window = {
      document, addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, print() { window.__printed = (window.__printed || 0) + 1; },
      setTimeout, clearTimeout, console, location: {},
      HSEAuth: { sessionReady: () => true, session: () => null },
      JSA: { currentDoc() { return doc; }, itemValues() { return { taskName: doc.meta.taskName }; }, gateReview(){return window.__reviewed===true;}, toast() {},
        state: { authState: 'guest', accountUid: '', accountEpoch: 0, docEpoch: 0 },
        reviewTicket() { return window.__reviewed === true ? 'tk' : null; },
        reviewTicketValid(t) { return window.__reviewed === true && t === 'tk'; },
        printHtmlFor(html, opts) { document.getElementById('printRoot').innerHTML = html; if (opts && opts.guard && !opts.guard()) return null; return function () {}; } }
    };
    window.window = window;
    const sandbox = { window, document, console, setTimeout, clearTimeout, navigator: {}, location: {}, JSA: window.JSA, JSAPreview: undefined, URL: { createObjectURL() { return 'blob:x'; }, revokeObjectURL() {} }, Blob: class {} };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(FF_RAW, sandbox, { filename: 'jsa-formfit.js' });
    return { FF: window.JSAFormFit, window, document };
  }
  {
    const { FF, document, window } = runFormfit(docText);
    FF.state.kind = 'text'; FF.state.name = '내양식.txt';
    FF.state.schema = { labels: [], table: null };
    const html = (FF && typeof FF.filledHtml === 'function') ? FF.filledHtml() : '';
    check('사용자 양식(텍스트 스키마) 미리보기 HTML 에 jsa-basis-note 경고문 포함', html.indexOf('jsa-basis-note') >= 0 && html.indexOf(TEXT_WARNING) >= 0);
    if (typeof FF.printPdf === 'function') {
      FF.printPdf();
      check('검토 전 사용자 양식 인쇄 차단', String(document.getElementById('printRoot').innerHTML).indexOf('jsa-basis-note') < 0);
      window.__reviewed=true;
      FF.printPdf();   /* 검토 후 filledHtml 을 인쇄 루트에 넣는다 */
      await new Promise((r) => setTimeout(r, 140));
      check('사용자 양식 인쇄(printPdf) 루트에도 근거 경고 포함', String(document.getElementById('printRoot').innerHTML).indexOf('jsa-basis-note') >= 0 && String(document.getElementById('printRoot').innerHTML).indexOf(TEXT_WARNING) >= 0);
    } else {
      check('사용자 양식 인쇄(printPdf) 루트에도 근거 경고 포함', false, 'printPdf 없음');
    }
    check('사용자 양식 — Excel 출력 경로(템플릿·글자 기반) 모두 근거 안내 행 처리', FF_RAW.indexOf('appendBasisRowXlsx') >= 0 && (FF_RAW.match(/isTextBasis\(doc\)/g) || []).length >= 3);
    const { FF: FF2 } = runFormfit(Object.assign({}, docText, { basis: '' }));
    FF2.state.kind = 'text'; FF2.state.name = '내양식.txt'; FF2.state.schema = { labels: [], table: null };
    const html2 = (FF2 && typeof FF2.filledHtml === 'function') ? FF2.filledHtml() : '';
    check('basis 없는 문서의 사용자 양식 HTML 에는 텍스트 경고 없음', html2.length > 0 && html2.indexOf('jsa-basis-note') < 0);
  }
}

/* ================================================================ 11 */
section('11) DEF-SEC06-07 — 전체 실패(422): "2/2 완료" 오표시 금지 · 카드/요약 일치');
{
  const env = makeEnv(async () => ({ status: 422, body: IMG422 }));
  const { JSA, T, el, calls } = env;
  T.state.batch.mode = 'perPhoto'; T.state.photos = [photo('p1.jpg'), photo('p2.jpg')];
  el('fTaskName').value = '컨베이어 롤러 청소'; el('fDocNo').value = 'HSE-JSA-2026-020';
  await JSA.analyze();
  const items = T.state.batch.items;
  const prog = String(el('batchProgressText').textContent);
  const status = String(el('batchStatus').innerHTML);
  check('사진 2장 422 → 항목 2개 모두 오류 · 생성 문서 0', calls.length === 2 && items.length === 2 && items.every((it) => it.status === 'error' && !it.doc), JSON.stringify(items.map((it) => it.status)));
  check('진행 문구에 "2/2 완료" 없음 · "완료" 자체 없음', !/2\/2 완료/.test(prog) && prog.indexOf('완료') < 0, prog);
  check('진행 문구에 생성 0건·모두 실패·실패 2건 표시', prog.indexOf('생성 0건') >= 0 && prog.indexOf('실패') >= 0, prog);
  check('최종 요약도 실패(생성 성공 0 · 실패 2)로 일치', status.indexOf('초안을 만들지 못했습니다') >= 0 && status.indexOf('실패 2건') >= 0 && status.indexOf('건을 만들었습니다') < 0, status.slice(0, 140));
  const card = String(el('batchTaskList').innerHTML);
  check('카드 상태 칩은 실패 · 완료 칩 없음', card.indexOf('>실패<') >= 0 && card.indexOf('>완료<') < 0);
}

/* ================================================================ 12 */
section('12) DEF-SEC06-07 — 혼합 성공/실패: 성공 1·실패 1 구분(완료로 합산 안 함)');
{
  let n = 0;
  const env = makeEnv(async () => {
    n++;
    if (n === 1) return { status: 200, body: { ok: true, result: ANALYZE_TXT, model: 'stub', ms: 5, detailLevel: 'simple' } };
    return { status: 422, body: IMG422 };
  });
  const { T, el } = env;
  T.state.batch.mode = 'single'; T.state.photos = []; T.state.docsLoaded = true;
  el('fTaskName').value = '혼합 테스트'; el('fDocNo').value = 'HSE-JSA-2026-021';
  const okItem = fileItem('성공 작업');
  const badItem = fileItem('실패 작업'); badItem.photo = { name: 'p2.jpg', mimeType: 'image/jpeg', data: 'RkVBAAAA', maskGate: { verified: true, reason: '' }, regions: [], masked: false, keptCount: 0 };
  T.state.batch.items = [okItem, badItem];
  await T.batchGenerateAll([0, 1]);
  const items = T.state.batch.items;
  const prog = String(el('batchProgressText').textContent);
  const status = String(el('batchStatus').innerHTML);
  check('혼합: 첫 항목 성공(doc) · 둘째 항목 실패(error)', items[0].status === 'done' && !!items[0].doc && items[1].status === 'error' && !items[1].doc);
  check('진행 문구에 "2/2 완료" 없음 · 생성 성공 1건 · 실패 1건 표시', !/2\/2 완료/.test(prog) && prog.indexOf('생성 성공 1건') >= 0 && prog.indexOf('실패 1건') >= 0, prog);
  check('최종 요약도 성공 1·실패 1 로 일치', status.indexOf('이번 생성 성공 1건') >= 0 && status.indexOf('실패 1건') >= 0 && status.indexOf('만들었습니다') >= 0, status.slice(0, 160));
}

/* ================================================================ 13 */
section('13) DEF-SEC06-07 — 429 요청 한도: 대기로 남고 완료로 표시하지 않음');
{
  let n = 0; let waitText = '';
  const env = makeEnv(async (rec, idx, els) => {
    n++;
    if (n === 1) {
      setTimeout(() => { try { envRef.T.state.batch.stop = true; } catch (e) { /* ignore */ } }, 50);
      return { status: 429, body: { ok: false, error: 'rate_limited', retryAfterSec: 5 } };
    }
    waitText = String((els.get('batchProgressText') || {}).textContent || '');
    return { status: 429, body: { ok: false, error: 'rate_limited', retryAfterSec: 5 } };
  });
  const envRef = env;
  const { T, el } = env;
  T.state.batch.mode = 'single'; T.state.photos = []; T.state.docsLoaded = true;
  el('fTaskName').value = '한도 테스트'; el('fDocNo').value = 'HSE-JSA-2026-022';
  T.state.batch.items = [fileItem('한도 작업')];
  await T.batchGenerateAll([0]);
  const it = T.state.batch.items[0];
  const prog = String(el('batchProgressText').textContent);
  const status = String(el('batchStatus').innerHTML);
  check('429 대기 중 진행 문구에 한도·기다리는 중 표시(완료 아님)', waitText.indexOf('한도') >= 0 && waitText.indexOf('기다리는 중') >= 0 && waitText.indexOf('완료') < 0, waitText);
  check('429 지속 → 항목은 대기(ready) 로 남음 · doc 없음', it.status === 'ready' && !it.doc, it.status);
  check('최종 진행 문구는 한도로 멈춤·대기 1 — 완료 표시 없음', prog.indexOf('요청 한도로 멈췄습니다') >= 0 && prog.indexOf('대기 1건') >= 0 && prog.indexOf('완료') < 0, prog);
  check('최종 요약도 요청 한도 안내 · 생성 성공 0 · 대기 1', status.indexOf('무료 AI 요청 한도') >= 0 && status.indexOf('생성 성공 0건') >= 0 && status.indexOf('대기 1건') >= 0, status.slice(0, 160));
  check('카드 상태 칩은 대기', String(el('batchTaskList').innerHTML).indexOf('>대기<') >= 0);
}

/* ================================================================ 14 */
section('14) DEF-SEC06-07 — 중단(stopped): 성공 1·대기 1 구분');
{
  let envRef = null; let n = 0;
  const env = makeEnv(async () => {
    n++;
    if (n === 1) { envRef.T.state.batch.stop = true; return { status: 200, body: { ok: true, result: ANALYZE_TXT, model: 'stub', ms: 5, detailLevel: 'simple' } }; }
    return { status: 200, body: { ok: true, result: ANALYZE_TXT, model: 'stub', ms: 5, detailLevel: 'simple' } };
  });
  envRef = env;
  const { T, el, calls } = env;
  T.state.batch.mode = 'single'; T.state.photos = []; T.state.docsLoaded = true;
  el('fTaskName').value = '중단 테스트'; el('fDocNo').value = 'HSE-JSA-2026-023';
  T.state.batch.items = [fileItem('첫 작업'), fileItem('남은 작업')];
  await T.batchGenerateAll([0, 1]);
  const items = T.state.batch.items;
  const prog = String(el('batchProgressText').textContent);
  const status = String(el('batchStatus').innerHTML);
  check('중단: 요청 1건만 나가고 첫 항목만 생성 · 둘째는 대기', calls.length === 1 && items[0].status === 'done' && !!items[0].doc && items[1].status === 'ready' && !items[1].doc);
  check('진행 문구에 중지·생성 성공 1·대기 1 표시(완료 없음)', prog.indexOf('중지했습니다') >= 0 && prog.indexOf('생성 성공 1건') >= 0 && prog.indexOf('대기 1건') >= 0 && prog.indexOf('완료') < 0, prog);
  check('최종 요약도 중지·성공 1·대기 1 로 일치', status.indexOf('중지') >= 0 && status.indexOf('이번 생성 성공 1건') >= 0 && status.indexOf('대기 1건') >= 0, status.slice(0, 160));
}

/* ================================================================ 15 */
section('15) DEF-SEC06-07 — 기존 생성 건 포함: 성공 1(기존)+실패 1 을 완료로 합산하지 않음');
{
  const env = makeEnv(async () => ({ status: 422, body: { ok: false, error: 'privacy_blocked', message: '개인정보가 있어 보내지 않았습니다.' } }));
  const { T, el, calls } = env;
  T.state.batch.mode = 'single'; T.state.photos = []; T.state.docsLoaded = true;
  el('fTaskName').value = '기존건 테스트'; el('fDocNo').value = 'HSE-JSA-2026-024';
  const existingDoc = {
    meta: { docNo: 'HSE-JSA-2026-050', rev: '0', taskName: '기존 작업' }, flow: ['1. 기존'], basis: 'text',
    phases: [
      { phase: '1. 작업전', rows: [{ task: '기존작업', hazard: '전도', measure: '정리', evidence: '입력정보 기반', hazards: [{ hazard: '전도', measure: '정리' }] }] },
      { phase: '2. 작업시', rows: [{ task: '', hazard: '', measure: '', evidence: '', hazards: [{ hazard: '', measure: '' }] }] },
      { phase: '3. 작업종료 후', rows: [{ task: '', hazard: '', measure: '', evidence: '', hazards: [{ hazard: '', measure: '' }] }] }
    ]
  };
  const existing = Object.assign(fileItem('기존 작업'), { status: 'done', doc: existingDoc, meta: { docNo: 'HSE-JSA-2026-050', taskName: '기존 작업' }, ai: { model: 'prev', ms: 1, observed: [], needCheck: [], basis: 'text', photosSent: 0, textOnly: false } });
  const failing = fileItem('새 작업'); failing.photo = { name: 'p9.jpg', mimeType: 'image/jpeg', data: 'RkVBAAAA', maskGate: { verified: true, reason: '' }, regions: [], masked: false, keptCount: 0 };
  T.state.batch.items = [existing, failing];
  await T.batchGenerateAll([0, 1]);
  const items = T.state.batch.items;
  const prog = String(el('batchProgressText').textContent);
  const status = String(el('batchStatus').innerHTML);
  check('기존 생성 건은 유지 · 새 요청 1건은 실패', calls.length === 1 && items[0].doc && items[0].status === 'done' && items[1].status === 'error' && !items[1].doc);
  check('진행 문구에 "2/2 완료" 없음 · 생성 성공 1·실패 1', !/2\/2 완료/.test(prog) && prog.indexOf('생성 성공 1건') >= 0 && prog.indexOf('실패 1건') >= 0, prog);
  check('최종 요약이 기존 생성 1건 유지·실패 1건으로 일치(모두 성공처럼 보고 안 함)', status.indexOf('기존 생성 JSA 1건을 유지했습니다') >= 0 && status.indexOf('기존 생성 1건') >= 0 && status.indexOf('실패 1건') >= 0 && status.indexOf('만들지 못했습니다') < 0, status.slice(0, 170));
}

/* ================================================================ 16 */
section('16) DEF-SEC06-07 — 전체 성공 회귀: 기존 표기 "N/N 완료" 유지');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_TXT, model: 'stub', ms: 5, detailLevel: 'simple' } }));
  const { T, el } = env;
  T.state.batch.mode = 'single'; T.state.photos = []; T.state.docsLoaded = true;
  el('fTaskName').value = '전체 성공 테스트'; el('fDocNo').value = 'HSE-JSA-2026-025';
  T.state.batch.items = [fileItem('작업 A'), fileItem('작업 B')];
  await T.batchGenerateAll([0, 1]);
  const prog = String(el('batchProgressText').textContent);
  const status = String(el('batchStatus').innerHTML);
  check('전체 성공 2건 → 진행 문구 "2/2 완료" + 생성 성공 2건', /2\/2 완료/.test(prog) && prog.indexOf('생성 성공 2건') >= 0, prog);
  check('전체 성공 최종 요약 "JSA 2건을 만들었습니다."', status.indexOf('JSA 2건을 만들었습니다') >= 0 && status.indexOf('실패') < 0, status.slice(0, 120));
}

/* ------------------------------ 정리 ------------------------------ */
console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
console.log('==============================================');
if (failures.length) console.log('실패 목록:\n - ' + failures.join('\n - '));
process.exit(failed ? 1 : 0);
