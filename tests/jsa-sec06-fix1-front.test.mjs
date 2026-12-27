/**
 * SEC-06 FIX-01 — DEF-SEC06-04 (JSA 안전 품질) 프런트 회귀 테스트 (Node vm, 오프라인)
 *
 *   node tests/jsa-sec06-fix1-front.test.mjs
 *
 * js/jsa.js 를 vm 안에서 실제 소스 그대로 실행하고 DOM·fetch 만 가짜로 둔다.
 *  - (2026-12-21 제품 결정: 사진·영상 유지) 클라이언트 가림 미확인 표시가 있어도 사진을 빼지 않고 그대로 전송하는지
 *  - 서버가 422 privacy_image_blocked 를 돌려줄 때 사진 분석 완료로 처리하지 않는지(방어적 처리 유지)
 *  - 텍스트 대체(retryTextOnly/retryUpgradeTextOnly)는 충분한 입력 + 명시적 선택(버튼) 후에만
 *  - 텍스트 대체 결과·일괄 카드·출력(formHtml/printModel)에 텍스트 기반 근거와 이미지 제외 사실 유지
 *  - 이미지 없는 정상 JSA(텍스트) 보존
 * 실제 네트워크·브라우저를 쓰지 않는다.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
/* 테스트용 연결점 — 배포 소스는 그대로 두고, vm 안에서만 내부 함수를 꺼내 본다. */
const SRC = SRC_RAW.replace(/\}\)\(\);\s*$/, '\n  window.__sec06test = { state: state, analyze: analyze, runUpgrade: runUpgrade, formHtml: formHtml, currentDoc: currentDoc, buildPrintModel: buildPrintModel, renderBatchTasks: renderBatchTasks, renderNotes: renderNotes, renderUpgradeReport: renderUpgradeReport, paintUpgrade: paintUpgrade };\n})();\n');
if (SRC === SRC_RAW) { console.error('jsa.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }
const EVAL_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa-eval.js'), 'utf8');
const EVAL_SRC = EVAL_RAW.replace(/\}\)\(\);\s*$/, '\n  window.__sec06eval = { analyzeStandard: analyzeStandard, state: st };\n})();\n');
if (EVAL_SRC === EVAL_RAW) { console.error('jsa-eval.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

let passed = 0, failed = 0;
const failures = [];
const check = (label, cond, detail = '') => {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
};
const section = (t) => console.log('\n■ ' + t);

const ANALYZE_GOOD = {
  summary: '테스트 작업개요', flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: '작업장 확인', hazard: '전도', measure: '정리정돈', evidence: 'IMG_1.jpg' }] },
    { phase: '2. 작업시', rows: [{ task: '본작업', hazard: '협착', measure: '방호덮개', evidence: 'IMG_2.jpg' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '정리', hazard: '재가동', measure: '확인 후 재가동', evidence: '' }] }
  ],
  observed: [], needCheck: ['테스트 확인'], ppe: ['안전모'], tools: ['렌치']
};
const UPGRADE_GOOD = {
  diagnosis: { summary: '테스트 진단 요약입니다.', missingSteps: ['LOTO'], weakHazards: [], weakControls: [], improvements: [{ before: '전원 차단', after: 'LOTO 확인' }] },
  upgraded: {
    meta: { docTitle: '테스트 JSA', processName: '공정', equipment: '설비', ppe: ['안전화'], tools: ['렌치'], jobSummary: '작업 요약' },
    flowSteps: ['1. 준비', '2. 작업'], items: [{ phase: '1. 작업전', work: '확인', hazard: '전도', control: '정리', evidence: '기존 문서' }]
  }
};
const IMG422 = {
  ok: false, error: 'privacy_image_blocked', code: 'image_external_transfer_blocked', categories: ['image'],
  message: '사진·문서 이미지·영상 프레임은 서버에서 개인정보 가림(얼굴·글자·서명)을 검증할 수 없어 외부 AI로 전송하지 않았습니다. 사진을 빼고 가려진 작업정보·문서 텍스트만으로 다시 시도해 주세요.'
};

function mkEl(id) {
  const el = {
    id, value: '', innerHTML: '', textContent: '', className: '', placeholder: '',
    style: {}, __jsaHtml: undefined, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return ''; }, removeAttribute() {},
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, focus() {}, blur() {},
    insertAdjacentHTML() {}, scrollIntoView() {}, click() {},
    getContext() { return null; }, getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0 }; }
  };
  return el;
}

function makeEnv(fetchImpl) {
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
    const bodyText = String((opts && opts.body) || '');
    let parsed = null; try { parsed = JSON.parse(bodyText); } catch (e) { /* ignore */ }
    const rec = { url: String(url), bodyText, body: parsed };
    calls.push(rec);
    const r = await fetchImpl(rec, calls.length);
    return {
      status: r.status, ok: r.status >= 200 && r.status < 300, headers: { get() { return ''; } },
      json: async () => r.body, text: async () => JSON.stringify(r.body)
    };
  };
  const window = {
    location: { search: '', href: 'https://hse.example/jsa.html' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm() { return true; }, alert() {}, console,
    fetch: fetchStub,
    CustomEvent: class { constructor(t) { this.type = t; } },
    JSARedact: {
      isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; },
      maskMeta(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
      maskText(t) { return { text: t, hits: {}, total: 0 }; },
      maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; },
      maskDataUrl: async (d) => ({ dataUrl: d, b64: d, w: 100, h: 100, masked: false, error: '', keptCount: 0 }),
      maskDocDataUrl: async (d) => ({ dataUrl: d, b64: d, w: 100, h: 100, masked: false, error: 'ocr_unavailable', keptCount: 0, textError: 'ocr_unavailable' }),
      restoreDeep(v) { return v; }, refresh() {}, init() {}
    }
  };
  window.window = window;
  window.HSEBYOK = {analysisAllowed:()=>true,state:()=>({blocked:false,route:'free',hasKey:false,provider:'',fallbackToServer:false}),payload:()=>({aiRoute:'free'})};
  /* Issue #34 계정 격리(authSnap) — 명시적 확정 게스트 픽스처 */
  window.HSEAuth = { sessionReady: () => true, session: () => null };
  window.JSA = window.JSA || { state: { authState: 'guest', accountUid: '', accountEpoch: 0, docEpoch: 0 } };
  const sandbox = {
    window, HSEBYOK: window.HSEBYOK, HSEAuth: window.HSEAuth, JSA: window.JSA, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchStub, URLSearchParams, CustomEvent: window.CustomEvent,
    navigator: window.navigator, location: window.location, localStorage: window.localStorage,
    performance: { now: () => Date.now() }, alert() {}, confirm() { return true; }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'jsa.js' });
  const JSA = window.JSA;
  const T = window.__sec06test;
  const el = (id) => document.getElementById(id);
  return { JSA, T, els, el, calls };
}
function makeEvalEnv(fetchImpl, opts = {}) {
  const els = new Map();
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
    calls.push({ url: String(url), bodyText, body: parsed });
    const r = await fetchImpl(parsed, calls.length);
    return { status: r.status, ok: r.status >= 200 && r.status < 300, headers: { get() { return ''; } }, json: async () => r.body, text: async () => JSON.stringify(r.body) };
  };
  const window = {
    location: { search: '', href: 'https://hse.example/jsa.html' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm() { return true; }, alert() {}, console,
    fetch: fetchStub, CustomEvent: class { constructor(t) { this.type = t; } },
    HSEDocExtract: { extract: async () => ({ text: opts.text || '테스트용 위험성평가 표준 문서 본문입니다. 빈도와 강도, 위험도 등급 기준이 표로 적혀 있습니다. 작업 전 점검 항목을 정리합니다.', images: opts.images || [] }) },
    HSEDocText: { extract: async () => ({ text: opts.text || '' }) },
    JSARedact: {
      isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {},
      maskText(t) { return { text: t, hits: {}, total: 0 }; },
      maskMeta(m) { return { meta: m, hits: {}, total: 0, map: {} }; },
      maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; },
      maskDataUrl: async (d) => ({ dataUrl: d, b64: d, w: 100, h: 100, masked: false, error: opts.maskError || 'ocr_unavailable', keptCount: 0 }),
      maskDocDataUrl: async (d) => ({ dataUrl: d, b64: 'RkVBAAAA', w: 100, h: 100, masked: false, error: opts.maskError || 'ocr_unavailable', keptCount: 0 })
    }
  };
  window.window = window;
  window.HSEBYOK = {analysisAllowed:()=>true,state:()=>({blocked:false,route:'free',hasKey:false,provider:'',fallbackToServer:false}),payload:()=>({aiRoute:'free'})};
  /* Issue #34 계정 격리(authSnap) — 명시적 확정 게스트 픽스처 */
  window.HSEAuth = { sessionReady: () => true, session: () => null };
  window.JSA = window.JSA || { state: { authState: 'guest', accountUid: '', accountEpoch: 0, docEpoch: 0 } };
  const sandbox = {
    window, HSEBYOK: window.HSEBYOK, HSEAuth: window.HSEAuth, JSA: window.JSA, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchStub, URLSearchParams, CustomEvent: window.CustomEvent,
    navigator: window.navigator, location: window.location, localStorage: window.localStorage,
    performance: { now: () => Date.now() }, alert() {}, confirm() { return true; }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(EVAL_SRC, sandbox, { filename: 'jsa-eval.js' });
  return { EV: window.JSAEval, T: window.__sec06eval, el: (id) => document.getElementById(id), calls };
}
const photo = (name, over = {}) => Object.assign({
  name: name || 'p.jpg', mimeType: 'image/jpeg', b64: 'RkVBAAAA', regions: [], masked: false, keptCount: 0,
  maskGate: { verified: true, reason: '' }
}, over);

console.log('\n============================================================');
console.log(' SEC-06 FIX-01 — DEF-SEC06-04 JSA 프런트 회귀 (vm, 오프라인)');
console.log('============================================================');

/* ================================================================ 1 */
section('1) batchAnalyzePhotos (사진별 JSA) — maskGate 복사 · 서버 422 시 완료 처리 금지');
{
  const env = makeEnv(async () => ({ status: 422, body: IMG422 }));
  const { JSA, T, el, calls } = env;
  T.state.batch.mode = 'perPhoto';
  T.state.photos = [photo('p1.jpg'), photo('p2.jpg')];
  el('fTaskName').value = '컨베이어 롤러 청소';
  el('fDocNo').value = 'HSE-JSA-2026-001';
  await JSA.analyze();

  const items = T.state.batch.items;
  check('사진 2장 → perPhoto 일괄 흐름이 실행되고 요청 2건이 나간다', calls.length === 2, 'calls=' + calls.length);
  check('batch item photo 에 maskGate 가 복사된다(누락 없음)',
    items.length === 2 && items.every((it) => it.photo && it.photo.maskGate && it.photo.maskGate.verified === true),
    JSON.stringify(items.map((it) => it.photo && it.photo.maskGate)));
  check('검증된 사진이 조용히 제외되지 않고 요청 photos 에 실린다',
    calls.length === 2 && calls.every((c) => Array.isArray(c.body.photos) && c.body.photos.length === 1 && ['p1.jpg', 'p2.jpg'].indexOf((c.body.photos[0] || {}).name) >= 0),
    JSON.stringify(calls.map((c) => (c.body.photos || []).length)));
  check('서버 422 이미지 차단 → 두 항목 모두 실패(완료 아님 · doc 없음)',
    items.length === 2 && items.every((it) => it.status === 'error' && !it.doc && it.hasDoc !== true),
    JSON.stringify(items.map((it) => ({ s: it.status, doc: !!it.doc }))));
  check('일괄 카드 오류 문구에 이미지 제외·사진 미전송 사실이 남는다',
    items.every((it) => /이미지 제외/.test(it.error) && /사진은 전송되지 않았고/.test(it.error)),
    String(items[0] && items[0].error).slice(0, 120));
  const cardHtml = String(el('batchTaskList').innerHTML);
  check('일괄 카드 HTML 에 오류(사진 미전송·이미지 제외)가 표시되고 완료 칩이 없다',
    cardHtml.indexOf('이미지 제외') >= 0 && cardHtml.indexOf('>완료<') < 0, cardHtml.length + ' chars');
  check('일괄 상태 문구가 "만든 건"으로 완료 보고하지 않는다',
    String(el('batchStatus').innerHTML).indexOf('건을 만들었습니다') < 0 && String(el('batchStatus').innerHTML).indexOf('초안을 만들지 못했습니다') >= 0);
}

/* ================================================================ 2 */
section('2) batchRequest — 가림 미확인 표시가 있어도 사진을 빼지 않고 그대로 분석한다(사진·영상 유지)');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_GOOD, model: 'stub', ms: 5 } }));
  const { JSA, T, el, calls } = env;
  T.state.batch.mode = 'perPhoto';
  T.state.photos = [photo('p1.jpg', { maskGate: { verified: false, reason: 'ocr_unavailable' } }), photo('p2.jpg', { maskGate: null })];
  el('fTaskName').value = '컨베이어 롤러 청소';
  el('fDocNo').value = 'HSE-JSA-2026-001';
  await JSA.analyze();

  const items = T.state.batch.items;
  check('가림 미확인 표시(maskGate)가 있어도 사진 2장 → 요청 2건', calls.length === 2, 'calls=' + calls.length);
  check('요청 photos 에 각 사진 1장이 실린다(사진 제외·자동 대체 없음)', calls.length === 2 && calls.every((c) => Array.isArray(c.body.photos) && c.body.photos.length === 1));
  check('두 항목 모두 정상 완료 · doc 생성', items.length === 2 && items.every((it) => it.status === 'done' && !!it.doc));
}

/* ================================================================ 3 */
section('3) 단건 analyze — 서버 422 이미지 차단 → 명시적 차단 + 버튼(명시적 선택)만, 자동 텍스트 전송 없음');
{
  const env = makeEnv(async () => ({ status: 422, body: IMG422 }));
  const { JSA, T, el, calls } = env;
  T.state.batch.mode = 'single';
  T.state.photos = [photo('p1.jpg')];
  el('fTaskName').value = '컨베이어 롤러 청소';
  el('fDocNo').value = 'HSE-JSA-2026-001';
  await JSA.analyze();

  const st = String(el('analyzeStatus').innerHTML);
  check('요청 1건(사진 1장 포함)만 나가고 자동 재전송이 없다', calls.length === 1 && Array.isArray(calls[0].body.photos) && calls[0].body.photos.length === 1, 'calls=' + calls.length);
  check('상태에 사진 전송 불가 안내 + 명시적 텍스트 대체 버튼(JSA.retryTextOnly)이 표시된다',
    st.indexOf('사진·이미지는 외부 AI로 보낼 수 없습니다') >= 0 && st.indexOf('JSA.retryTextOnly()') >= 0);
  check('결과 문서·AI 상태를 만들지 않는다(사진 분석 완료 처리 금지)', T.state.doc === null && T.state.ai === null);
}

/* ================================================================ 4 */
section('4) 명시적 텍스트 대체(retryTextOnly) — 충분한 입력 후 실행 · 결과/일괄 카드/출력에 텍스트 근거·이미지 제외 유지');
{
  let n = 0;
  const env = makeEnv(async () => {
    n++;
    if (n === 1) return { status: 422, body: IMG422 };
    return { status: 200, body: { ok: true, result: ANALYZE_GOOD, model: 'stub-model', ms: 12, detailLevel: 'simple' } };
  });
  const { JSA, T, el, calls } = env;
  T.state.batch.mode = 'single';
  T.state.photos = [photo('p1.jpg')];
  /* 기존 일괄 목록(파일 기반 항목)이 열려 있는 상태 — 결과가 목록의 한 건으로 붙는다 */
  T.state.batch.items = [{ id: 'b0', kind: 'file', taskName: '기존 항목', process: '', summary: '', status: 'ready', checked: true, level: 'simple', doc: null, meta: null, current: null, reviewed: false, error: '', ai: null }];
  el('fTaskName').value = '컨베이어 롤러 청소';
  el('fDocNo').value = 'HSE-JSA-2026-001';

  await JSA.analyze();               /* 1차: 사진 → 422 차단 */
  await JSA.retryTextOnly();         /* 2차: 사용자가 버튼을 눌러 명시적으로 텍스트만 */

  const second = calls[1];
  check('텍스트 대체 요청은 photos: [] 로 1건만 추가 전송한다', calls.length === 2 && Array.isArray(second.body.photos) && second.body.photos.length === 0, 'calls=' + calls.length + ' photos=' + JSON.stringify(second && second.body.photos));
  check('state.ai.textOnly=true · state.doc.basis="text"', T.state.ai && T.state.ai.textOnly === true && T.state.doc && T.state.doc.basis === 'text');
  const evs = T.state.doc.phases.reduce((a, p) => a.concat(p.rows.map((r) => r.evidence)), []);
  check('모든 행의 근거가 「입력정보 기반」으로 유지된다(사진 파일명 근거 제거)', evs.length > 0 && evs.every((x) => x === '입력정보 기반'), JSON.stringify(evs));
  const statusHtml = String(el('analyzeStatus').innerHTML);
  check('완료 상태 문구에 텍스트 기반·사진 제외 표시', statusHtml.indexOf('텍스트 기반 분석(사진 제외') >= 0 && statusHtml.indexOf('입력정보 기반') >= 0);
  check('결과 메타(aiMeta)에 텍스트 기반(사진 제외) 표시', String(el('aiMeta').textContent).indexOf('텍스트 기반(사진 제외)') >= 0, el('aiMeta').textContent);
  check('결과 안내 상자(aiNotes)에 텍스트 기반 분석(사진 제외) 안내', String(el('aiNotes').innerHTML).indexOf('텍스트 기반 분석(사진 제외)') >= 0);
  const html = env.T.formHtml(T.currentDoc(), { withEvidence: true });
  check('출력 양식(formHtml)에 "사진·이미지는 전송하지 않음 — 입력정보(텍스트)만으로" 안내 유지', html.indexOf('jsa-basis-note') >= 0 && html.indexOf('입력정보(텍스트)만으로 AI 분석한 초안') >= 0);
  const model = T.buildPrintModel(T.currentDoc(), true);
  check('PDF 인쇄 모델에 basis="text" 전달', model.basis === 'text');
  const adopted = T.state.batch.items[T.state.batch.items.length - 1];
  check('일괄 목록에 붙은 결과 항목에 ai.textOnly 가 보존된다', adopted && adopted.ai && adopted.ai.textOnly === true);
  const cardHtml = String(el('batchTaskList').innerHTML);
  check('일괄 카드에 "텍스트 기반(사진 제외) · 각 행의 근거: 입력정보 기반" 표시', cardHtml.indexOf('텍스트 기반(사진 제외)') >= 0 && cardHtml.indexOf('입력정보 기반') >= 0);
}

/* ================================================================ 5 */
section('5) 텍스트 대체 입력 부족 — 작업명이 없으면 거부(전송 0)');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_GOOD, model: 'stub', ms: 5 } }));
  const { JSA, T, el, calls } = env;
  T.state.batch.mode = 'single';
  T.state.photos = [photo('p1.jpg')];
  el('fTaskName').value = '';
  el('fDocNo').value = 'HSE-JSA-2026-001';
  await JSA.retryTextOnly();
  check('작업명 없이 retryTextOnly → 요청 0 · 문서 없음', calls.length === 0 && T.state.doc === null, 'calls=' + calls.length);
  check('상태에 텍스트만으로 분석할 수 없다는 안내(작업명 필요)', String(el('analyzeStatus').innerHTML).indexOf('텍스트만으로 분석할 수 없습니다') >= 0);
}

/* ================================================================ 6 */
section('6) analyze — 클라이언트 가림 미확인 표시가 있어도 사진을 그대로 전송한다(사진·영상 유지)');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_GOOD, model: 'stub', ms: 5 } }));
  const { JSA, T, el, calls } = env;
  T.state.batch.mode = 'single';
  T.state.photos = [photo('p1.jpg', { maskGate: { verified: false, reason: 'text_ocr_unavailable' } })];
  el('fTaskName').value = '컨베이어 롤러 청소';
  el('fDocNo').value = 'HSE-JSA-2026-001';
  await JSA.analyze();
  check('가림 미확인 표시가 있어도 요청 1건 · photos 1장 포함', calls.length === 1 && Array.isArray(calls[0].body.photos) && calls[0].body.photos.length === 1, 'calls=' + calls.length);
  check('결과 문서가 만들어지고 사진 분석 완료로 처리된다', T.state.doc !== null && String(el('analyzeStatus').innerHTML).indexOf('분석 완료') >= 0);

  /* 작업명이 없어도 사진이 있으면 기존처럼 분석한다 */
  const env2 = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_GOOD, model: 'stub', ms: 5 } }));
  env2.T.state.batch.mode = 'single';
  env2.T.state.photos = [photo('p2.jpg', { maskGate: { verified: false, reason: 'face_unavailable' } })];
  env2.el('fTaskName').value = '';
  env2.el('fDocNo').value = 'HSE-JSA-2026-001';
  await env2.JSA.analyze();
  check('작업명 없이도 사진 1장이 있으면 기존처럼 요청·분석', env2.calls.length === 1 && env2.T.state.doc !== null, 'calls=' + env2.calls.length);
}

/* ================================================================ 7 */
section('7) 기존 JSA 업그레이드 — 문서 이미지 가림 미확인 시 기존 확인 절차(confirm) 유지 · 명시적 텍스트 진단도 가능');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: UPGRADE_GOOD, model: 'stub-model', ms: 10, detailLevel: 'simple', usage: { textChars: 100 } } }));
  const { JSA, T, el, calls } = env;
  T.state.upDocImages = [{ name: 'scan.jpg', b64: 'RkVBAAAA', dataUrl: 'data:image/jpeg;base64,RkVBAAAA', w: 100, h: 100 }];
  el('upgPaste').value = '컨베이어 롤러 교체 작업. 전원을 차단하고 덮개를 열어 롤러를 교체한 뒤 덮개를 닫고 재가동한다. 작업자는 안전화와 장갑을 착용한다.';

  await T.runUpgrade();
  check('가림 미확인 문서 이미지 → 사용자 확인(confirm=true) 후 요청 1건 · docImages 1장 포함', calls.length === 1 && calls[0].body.docImages.length === 1, 'calls=' + calls.length);
  check('업그레이드 결과 문서 생성 · 사진 기반(imagesSent=1) 근거', T.state.doc !== null && T.state.doc.basis === 'photo');

  /* 명시적 선택(retryUpgradeTextOnly) → 텍스트만 전송 */
  await JSA.retryUpgradeTextOnly();
  check('retryUpgradeTextOnly → 요청 1건 추가 · docImages/photos 빈 배열', calls.length === 2 && calls[1].body.docImages.length === 0 && calls[1].body.photos.length === 0, 'calls=' + calls.length);
  check('업그레이드 결과에 textOnly·basis=text 기록', T.state.upgrade && T.state.upgrade.textOnly === true && T.state.doc && T.state.doc.basis === 'text' && T.state.ai && T.state.ai.textOnly === true);
  const ust = String(el('upgStatus').innerHTML);
  check('완료 상태에 텍스트 기반 진단(사진·문서 이미지 제외) 표시', ust.indexOf('텍스트 기반 진단(사진·문서 이미지 제외)') >= 0);
  check('진단 리포트에 텍스트 기반 안내 + 배지 표시', String(el('upgReportBody').innerHTML).indexOf('텍스트 기반 진단(사진·문서 이미지 제외)') >= 0 && String(el('upgMetaBadge').textContent).indexOf('텍스트 기반(사진 제외)') >= 0, el('upgMetaBadge').textContent);
  check('출력 양식(formHtml)에 텍스트 기반 안내 유지', T.formHtml(T.currentDoc(), { withEvidence: true }).indexOf('jsa-basis-note') >= 0);
}

/* ================================================================ 8 */
section('8) 이미지 없는 정상 JSA(텍스트) 보존 · 가림 표식 정상 전송');
{
  const env = makeEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_GOOD, model: 'stub', ms: 7, detailLevel: 'simple' } }));
  const { JSA, T, el, calls } = env;
  T.state.batch.mode = 'single';
  T.state.photos = [];
  el('fTaskName').value = '컨베이어 롤러 청소';
  el('fSummary').value = '작업 개요';
  el('fDocNo').value = 'HSE-JSA-2026-001';
  await JSA.analyze();
  check('이미지 없는 정상 요청 → 200 · 요청 1건 · photos: []', calls.length === 1 && calls[0].body.photos.length === 0 && T.state.doc !== null);
  /* SEC-06 FIX-02 — 사진이 0장인 일반 텍스트 분석도 실제 전송 이미지 0장을 정본으로 doc.basis='text' 를
     일관되게 기록한다(명시적 textOnly 선택 여부는 state.ai.textOnly 로 계속 구분). */
  check('무이미지 정상 요청은 doc.basis="text" · 명시적 textOnly=false 로 구분된다', T.state.doc.basis === 'text' && T.state.ai.textOnly === false && T.state.ai.basis === 'text' && T.state.ai.photosSent === 0, 'basis=' + T.state.doc.basis + ' ai.basis=' + T.state.ai.basis + ' textOnly=' + T.state.ai.textOnly);
  check('결과 상태에 완료 표시', String(el('analyzeStatus').innerHTML).indexOf('분석 완료') >= 0);
}

/* ================================================================ 9 */
section('9) 회사 표준 문서 분석(js/jsa-eval.js) — 이미지 가림 미확인 시 기존 확인 절차 유지 · 스캔 이미지 그대로 전송');
{
  const env = makeEvalEnv(async (body, n) => ({ status: 200, body: { ok: true, rules: { technique: { key: 'freq_sev', name: '빈도×강도', source: '표 1' }, freq: { label: '빈도', items: [{ label: '1', desc: '드묾', score: '1' }] }, sev: { label: '강도', items: [{ label: '1', desc: '경미', score: '1' }] }, formula: '빈도 × 강도', grades: [{ label: '허용', min: '1', max: '2', action: '유지' }], cutoff: '', residual: 'yes', columns: ['구분', '작업내용'], missing: [] }, provider: 'gemini' } }), { images: [{ mimeType: 'image/jpeg', b64: 'RkVBAAAA' }] });
  const file = { name: '표준문서.pdf' };
  await env.T.analyzeStandard(file);
  check('문서 이미지 가림 미확인 → 사용자 확인(confirm=true) 후 요청 1건 · images 1장 포함', env.calls.length === 1 && Array.isArray(env.calls[0].body.images) && env.calls[0].body.images.length === 1, 'calls=' + env.calls.length + ' images=' + JSON.stringify(env.calls[0] && env.calls[0].body.images));
  check('표준 문서 분석 완료 상태 표시(중단·실패 아님)', String(env.el('evalStdStatus').innerHTML).length > 0 && !/못했습니다|멈췄습니다/.test(String(env.el('evalStdStatus').innerHTML)));
}

/* ------------------------------ 정리 ------------------------------ */
console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
console.log('==============================================');
if (failures.length) console.log('실패 목록:\n - ' + failures.join('\n - '));
process.exit(failed ? 1 : 0);
