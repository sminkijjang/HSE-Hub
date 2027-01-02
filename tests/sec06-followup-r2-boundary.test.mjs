/**
 * SEC-06 FOLLOW-UP R2 — 부분 가림 보수 표기 · 동의 직후 불변 스냅샷 경계 테스트 (오프라인 vm)
 *
 *   node tests/sec06-followup-r2-boundary.test.mjs
 *
 * 대상: js/jsa.js (analyze·사진별 일괄 batchGenerateAll·runUpgrade·maskResultState·addMaskInfo·maskPhotoForSend)
 *       · js/jsa-eval.js (maskStandardImages·표준 문서 analyzeStandard)
 *       · js/jsa-p45.js (maskFramePeople·영상 runVideoAnalyze)
 * 방법: 실제 소스를 vm 안에서 실행하고 DOM·fetch·confirm 만 가짜로 둔다.
 *       실제 사진·영상·네트워크·AI·DB·키·비용 0 (가상 base64 문자열만 사용).
 *
 * 계약(수정 후 기대값):
 *  A. 가림 결과 한 장의 상태는 보수적이다 — 얼굴 ON/OCR OFF(ocr_off 부분 OFF), unverified,
 *     textUnverified, out.error, 엔진 없음/engine null, out=null 은 절대 'ok'(자동 가림 확인)가 아니고
 *     'unverified'(미확인)로 집계된다. 확인 창의 "자동 가림 확인 N장 / 미확인 M장" 이 장별 상태와 일치한다.
 *  B. 동의(confirm) 시점의 이미지 묶음·내용 해시·가림 상태·공급자 경로·계정/문서 세대를 스냅샷으로 고정하고,
 *     같은 장수로 내용이 바뀌거나(same-count) 경로·계정이 바뀌면 전송하지 않는다(fetch 0 또는 남은 항목 중단).
 *  C. 취소하면 요청 0건. A안 정책(미확인도 명시 경고 뒤 동의하면 전송)은 유지된다.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

let passed = 0, failed = 0;
const failures = [];
const check = (label, cond, detail = '') => {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
};
const section = (t) => console.log('\n■ ' + t);

/* ------------------------------ 소스 + 테스트 연결점 ------------------------------ */
const JSA_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
const TYPEOF = (n) => '(typeof ' + n + ' === \'function\' ? ' + n + ' : null)';
const JSA_HOOK = '\n  window.__sec06r2 = { state: state, analyze: analyze, runUpgrade: runUpgrade, batchGenerateAll: batchGenerateAll, ' +
  'maskResultState: ' + TYPEOF('maskResultState') + ', sendImageStateOf: ' + TYPEOF('sendImageStateOf') + ', imageSendSnapshot: ' + TYPEOF('imageSendSnapshot') + ', ' +
  'imageSendSnapshotSame: ' + TYPEOF('imageSendSnapshotSame') + ', addMaskInfo: ' + TYPEOF('addMaskInfo') + ', maskPhotoForSend: ' + TYPEOF('maskPhotoForSend') + ', routeSnapshotSame: ' + TYPEOF('routeSnapshotSame') + ' };\n})();\n';
const JSA_SRC = JSA_RAW.replace(/\}\)\(\);\s*$/, JSA_HOOK);
if (JSA_SRC === JSA_RAW) { console.error('jsa.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

const EVAL_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa-eval.js'), 'utf8');
const EVAL_HOOK = '\n  window.__sec06r2Eval = { analyzeStandard: analyzeStandard, maskStandardImages: maskStandardImages, ' +
  'evalMaskStateOf: ' + TYPEOF('evalMaskStateOf') + ', evalImageSnapshot: ' + TYPEOF('evalImageSnapshot') + ', evalImageSnapshotSame: ' + TYPEOF('evalImageSnapshotSame') + ', state: st };\n})();\n';
const EVAL_SRC = EVAL_RAW.replace(/\}\)\(\);\s*$/, EVAL_HOOK);
if (EVAL_SRC === EVAL_RAW) { console.error('jsa-eval.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

const P45_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa-p45.js'), 'utf8');
const P45_HOOK = '\n  window.__sec06r2P45 = { runVideoAnalyze: runVideoAnalyze, maskFramePeople: maskFramePeople, ' +
  'p45MaskStateOf: ' + TYPEOF('p45MaskStateOf') + ', p45FrameSnapshot: ' + TYPEOF('p45FrameSnapshot') + ', V: V };\n})();\n';
const P45_SRC = P45_RAW.replace(/\}\)\(\);\s*$/, P45_HOOK);
if (P45_SRC === P45_RAW) { console.error('jsa-p45.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

/* ------------------------------ 가상 응답 ------------------------------ */
const ANALYZE_PHOTO = {
  summary: '가상 사진 기반 작업개요', flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: '가상 확인', hazard: '전도', measure: '정리정돈', evidence: 'virtual-scene.jpg' }] },
    { phase: '2. 작업시', rows: [{ task: '가상 본작업', hazard: '협착', measure: '방호덮개', evidence: 'virtual-scene.jpg' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '가상 정리', hazard: '재가동', measure: '확인 후 재가동', evidence: 'virtual-scene.jpg' }] }
  ],
  observed: ['가상 관찰'], needCheck: ['가상 확인'], ppe: ['안전모'], tools: ['렌치']
};
const UPGRADE_GOOD = {
  diagnosis: { summary: '가상 진단 요약입니다.', missingSteps: ['LOTO'], weakHazards: [], weakControls: [], improvements: [{ before: '전원 차단', after: 'LOTO 확인' }] },
  upgraded: {
    meta: { docTitle: '가상 JSA', processName: '가상 공정', equipment: '가상 설비', ppe: ['안전화'], tools: ['렌치'], jobSummary: '가상 요약' },
    flowSteps: ['1. 준비', '2. 작업'],
    items: [
      { phase: '1. 작업전', work: '확인', hazard: '전도', control: '정리', evidence: '기존 문서', needCheck: false },
      { phase: '2. 작업시', work: '가상 본작업', hazard: '협착', control: '방호', evidence: '기존 문서', needCheck: true }
    ]
  }
};
const STANDARD_GOOD = {
  rules: {
    technique: { key: 'freq_sev', name: '빈도×강도', source: '가상 표 1' },
    freq: { label: '빈도', items: [{ label: '1', desc: '드묾', score: '1' }] },
    sev: { label: '강도', items: [{ label: '1', desc: '경미', score: '1' }] },
    formula: '빈도 × 강도', grades: [{ label: '허용', min: '1', max: '2', action: '유지' }],
    cutoff: '', residual: 'yes', columns: ['구분', '작업내용'], missing: []
  },
  provider: 'gemini'
};
const VIRTUAL_B64 = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=';      /* 가상 바이트(실사진 아님) */
const VIRTUAL_B64_B = VIRTUAL_B64.split('').reverse().join('');          /* 같은 길이·다른 내용(같은 장수 내용 변경용) */
const FAKE_KEY = 'FAKE-SEC06-R2-TEST-KEY-NOT-REAL';                      /* 실키 아님 — 보안 테스트 더미 */

/* 가림 결과 스텁 — 실제 maskDocDataUrl/maskDataUrl 반환 모양(엔진·unverified·textUnverified 포함) */
const maskOk = (over = {}) => Object.assign({
  dataUrl: 'data:image/jpeg;base64,' + VIRTUAL_B64, b64: VIRTUAL_B64, w: 100, h: 100,
  masked: true, count: 1, regions: [], faces: 0, text: 0, keptCount: 0,
  error: '', unverified: false, textUnverified: false, engine: 'yunet-worker', textEngine: 'tesseract.js-ko-en',
  faceScan: 'done', textScan: 'done', policy: 'ft'
}, over);

/* ------------------------------ DOM 가짜 ------------------------------ */
function mkEl(id) {
  return {
    id, value: '', innerHTML: '', textContent: '', className: '', placeholder: '', checked: false,
    style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return ''; }, removeAttribute() {},
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, focus() {}, blur() {},
    insertAdjacentHTML() {}, scrollIntoView() {}, click() {}, remove() {},
    getContext() { return null; }, getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0 }; }
  };
}

/* 가변 BYOK 경로 상태 — 테스트가 confirm 도중에 바꿔 '경로 변경'을 만든다 */
function mkByok() {
  const b = {
    route: 'free', hasKey: false, provider: '', fallbackToServer: false, blocked: false,
    payload: { aiRoute: 'free' },
    toByok(provider = 'gemini') {
      this.route = 'byok'; this.hasKey = true; this.provider = provider; this.fallbackToServer = false;
      this.payload = { aiRoute: 'byok', userKey: { provider: provider, apiKey: FAKE_KEY, fallbackToServer: false }, fallbackToServer: false };
    },
    toFree() {
      this.route = 'free'; this.hasKey = false; this.provider = ''; this.fallbackToServer = false;
      this.payload = { aiRoute: 'free' };
    }
  };
  return b;
}
const byokApi = (b) => ({
  analysisAllowed: () => true,
  state: () => ({ blocked: b.blocked, route: b.route, hasKey: b.hasKey, provider: b.provider, fallbackToServer: b.fallbackToServer }),
  payload: () => JSON.parse(JSON.stringify(b.payload))
});

/* ------------------------------ jsa.js VM 환경 ------------------------------ */
function makeJsaEnv(fetchImpl, opts = {}) {
  const els = new Map();
  const store = Object.create(null);
  const localStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; }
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
    calls.push({ url: String(url), bodyText, body: parsed });
    const r = await fetchImpl(parsed, calls.length, els);
    return {
      status: r.status, ok: r.status >= 200 && r.status < 300, headers: { get() { return ''; } },
      json: async () => r.body, text: async () => JSON.stringify(r.body)
    };
  };
  const confirmMsgs = [];
  let confirmAnswer = opts.confirmAnswer === undefined ? true : opts.confirmAnswer;
  const byok = mkByok();
  const redact = {
    isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {},
    maskPolicySig() { return 'ft'; },
    maskMeta(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
    maskMetaForSend(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
    maskText(t) { return { text: t, hits: {}, total: 0 }; },
    maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; },
    maskDataUrl: async (d) => maskOk({ dataUrl: d, masked: true, regions: [{ x: 1, y: 1, w: 2, h: 2 }], faces: 1, text: 0 }),
    maskDocDataUrl: async (d) => maskOk({ dataUrl: d, b64: VIRTUAL_B64, masked: true, count: 1, regions: [], faces: 0, text: 1, keptCount: 0 }),
    restoreDeep(v) { return v; }, init() {}
  };
  const window = {
    innerWidth: 1440,
    location: { search: '', href: 'https://hse.example/jsa.html' },
    localStorage, sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm(msg) {
      confirmMsgs.push(String(msg || ''));
      if (typeof opts.onConfirm === 'function') opts.onConfirm(String(msg || ''));
      return typeof confirmAnswer === 'function' ? confirmAnswer(String(msg || '')) : confirmAnswer;
    },
    alert() {}, console,
    fetch: fetchStub,
    HSELibs: { load() { return Promise.resolve(false); } },
    supabase: { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null }, error: null }) } }) },
    CustomEvent: class { constructor(t) { this.type = t; } },
    print() { window.__printCount = (window.__printCount || 0) + 1; },
    JSARedact: redact
  };
  window.window = window;
  window.HSEBYOK = byokApi(byok);
  const sandbox = {
    window, HSEBYOK: window.HSEBYOK, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchStub, URLSearchParams, CustomEvent: window.CustomEvent,
    navigator: window.navigator, location: window.location, localStorage,
    performance: { now: () => Date.now() }, alert() {},
    confirm(msg) { return window.confirm(msg); }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(JSA_SRC, sandbox, { filename: 'jsa.js' });
  const JSA = window.JSA;
  const T = window.__sec06r2;
  T.state.accountUid = ''; T.state.authState = 'guest';
  const el = (id) => document.getElementById(id);
  return { JSA, T, els, el, calls, window, localStorage, confirmMsgs, byok, redact, setConfirm(v) { confirmAnswer = v; } };
}
const photo = (name, over = {}) => Object.assign({
  name: name || 'virtual-scene.jpg', mimeType: 'image/jpeg', b64: VIRTUAL_B64,
  dataUrl: 'data:image/jpeg;base64,' + VIRTUAL_B64, w: 100, h: 100, sizeKB: 1,
  regions: [], masked: true, keptCount: 0, maskGate: '자동 가림 결과', maskState: 'ok', maskSig: 'ft'
}, over);
const docImg = (name, over = {}) => Object.assign({
  name: name || 'virtual-existing-jsa-scan.png', b64: VIRTUAL_B64,
  dataUrl: 'data:image/png;base64,' + VIRTUAL_B64, w: 100, h: 100, sizeKB: 1, mask: null
}, over);
const UPGRADE_TEXT = '가상 기존 JSA 문서 원문입니다. 작업 전 전원 차단과 잠금을 확인하고 작업 종료 후 덮개를 닫고 재가동합니다.';

/* ------------------------------ jsa-eval VM 환경 ------------------------------ */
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
  const confirmMsgs = [];
  let confirmAnswer = opts.confirmAnswer === undefined ? true : opts.confirmAnswer;
  const byok = mkByok();
  const redact = {
    isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {},
    maskText(t) { return { text: t, hits: {}, total: 0 }; },
    maskMeta(m) { return { meta: m, hits: {}, total: 0, map: {} }; },
    maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; },
    maskDataUrl: async (d) => maskOk({ dataUrl: d, masked: false, regions: [], count: 0 }),
    maskDocDataUrl: async (d) => maskOk({ dataUrl: d, b64: VIRTUAL_B64, masked: true, count: 1, regions: [], faces: 0, text: 0 })
  };
  const window = {
    location: { search: '', href: 'https://hse.example/jsa.html' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm(msg) {
      confirmMsgs.push(String(msg || ''));
      if (typeof opts.onConfirm === 'function') opts.onConfirm(String(msg || ''));
      return typeof confirmAnswer === 'function' ? confirmAnswer(String(msg || '')) : confirmAnswer;
    },
    alert() {}, console,
    fetch: fetchStub, CustomEvent: class { constructor(t) { this.type = t; } },
    HSEDocExtract: { extract: async () => ({ text: opts.text || '가상 표준 문서 본문입니다. 빈도와 강도, 위험도 등급 기준이 표로 적혀 있습니다. 작업 전 점검 항목을 정리합니다.', images: opts.images || [] }) },
    HSEDocText: { extract: async () => ({ text: opts.text || '' }) },
    JSARedact: redact
  };
  window.window = window;
  window.HSEBYOK = byokApi(byok);
  window.HSEAuth = { sessionReady: () => true, session: () => null };
  window.JSA = { state: { authState: 'guest', accountUid: '', accountEpoch: 0, docEpoch: 0 } };
  const sandbox = {
    window, HSEBYOK: window.HSEBYOK, HSEAuth: window.HSEAuth, JSA: window.JSA, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchStub, URLSearchParams, CustomEvent: window.CustomEvent,
    navigator: window.navigator, location: window.location, localStorage: window.localStorage,
    performance: { now: () => Date.now() }, alert() {},
    confirm(msg) { return window.confirm(msg); }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(EVAL_SRC, sandbox, { filename: 'jsa-eval.js' });
  return { EV: window.JSAEval, T: window.__sec06r2Eval, el: (id) => document.getElementById(id), calls, confirmMsgs, byok, redact, setConfirm(v) { confirmAnswer = v; } };
}

/* ------------------------------ jsa-p45 VM 환경 ------------------------------ */
function makeP45Env(fetchImpl, opts = {}) {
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
  const confirmMsgs = [];
  let confirmAnswer = opts.confirmAnswer === undefined ? true : opts.confirmAnswer;
  const JSA = {
    state: { docEpoch: 0, detailLevel: 'simple', analyzing: false, busy: false, doc: null, edited: false, docs: [], view: 'new', dirty: false },
    mediaBudget: () => ({ ok: true, count: 3 }),
    readForm: () => ({ taskName: '가상 영상 작업', process: '가상 공정', taskSummary: '', permit: '', equipment: '', site: '', dept: '', owner: '' }),
    setView() {}, readFormRaw: null,
    p45: { applyExternal() {} }
  };
  const redact = {
    isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {},
    maskPolicySig() { return 'ft'; },
    maskMeta(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
    maskText(t) { return { text: t, hits: {}, total: 0 }; },
    maskDataUrl: async (d) => maskOk({ dataUrl: d, masked: true, regions: [{ x: 1, y: 1, w: 2, h: 2 }], faces: 1, text: 0 }),
    makeThumb: async (d) => ({ thumb: d, tw: 10, th: 10 })
  };
  const window = {
    innerWidth: 1440,
    location: { search: '', hash: '', href: 'https://hse.example/jsa.html' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm(msg) {
      confirmMsgs.push(String(msg || ''));
      if (typeof opts.onConfirm === 'function') opts.onConfirm(String(msg || ''));
      return typeof confirmAnswer === 'function' ? confirmAnswer(String(msg || '')) : confirmAnswer;
    },
    alert() {}, console,
    fetch: fetchStub,
    JSA, history: { replaceState() {} },
    CustomEvent: class { constructor(t) { this.type = t; } },
    HSEAuth: { authHeaders: () => ({}) },
    HSEBYOK: { analysisAllowed: () => true, state: () => ({ blocked: false, route: 'free', hasKey: false, provider: '', fallbackToServer: false }), payload: () => ({ aiRoute: 'free' }) },
    JSARedact: redact
  };
  window.window = window;
  window.JSAP45 = undefined;
  const sandbox = {
    window, JSA, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchStub, URLSearchParams, CustomEvent: window.CustomEvent,
    navigator: window.navigator, location: window.location, localStorage: window.localStorage,
    performance: { now: () => Date.now() }, alert() {},
    confirm(msg) { return window.confirm(msg); }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(P45_SRC, sandbox, { filename: 'jsa-p45.js' });
  return { P45: window.JSAP45, T: window.__sec06r2P45, el: (id) => document.getElementById(id), calls, confirmMsgs, redact, setConfirm(v) { confirmAnswer = v; } };
}

console.log('\n============================================================');
console.log(' SEC-06 FOLLOW-UP R2 — 부분 가림 보수 표기 · 불변 스냅샷 경계 (vm, 오프라인)');
console.log('============================================================');

/* ================================================================ A. 보수적 가림 상태 단위 계약 */
section('A) 가림 결과 한 장 상태(maskResultState) — 보수적 표기 단위 검증');
{
  const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true } }));
  const S = (m) => (typeof env.T.maskResultState === 'function' ? env.T.maskResultState(m) : 'MISSING');
  check('A-1 깨끗한 결과(error "", unverified false, textUnverified false, engine 있음)만 ok',
    S(maskOk()) === 'ok', JSON.stringify(S(maskOk())));
  check('A-2 얼굴 ON / OCR OFF 부분 OFF(out.error="ocr_off") → unverified',
    S(maskOk({ error: 'ocr_off', faces: 1, text: 0 })) === 'unverified');
  check('A-3 unverified:true → unverified',
    S(maskOk({ unverified: true })) === 'unverified');
  check('A-4 textUnverified:true → unverified',
    S(maskOk({ unverified: true, textUnverified: true })) === 'unverified');
  check('A-5 out.error 있음(ocr_unavailable 등) → unverified',
    S(maskOk({ error: 'ocr_unavailable' })) === 'unverified');
  check('A-6 결과 없음(out=null) → unverified', S(null) === 'unverified' && S(undefined) === 'unverified');
  check('A-7 engine null/빈값/"none" → unverified',
    S(maskOk({ engine: null })) === 'unverified' && S(maskOk({ engine: '' })) === 'unverified' && S(maskOk({ engine: 'none' })) === 'unverified');
  check('A-8 unverified 필드 누락(가림 꺼짐 조기 반환 모양) → unverified',
    S({ dataUrl: 'data:image/jpeg;base64,' + VIRTUAL_B64, b64: VIRTUAL_B64, regions: [], masked: false }) === 'unverified');
  check('A-9 eval/영상 파일의 같은 헬퍼도 같은 계약',
    (() => {
      const ev = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }));
      const p4 = makeP45Env(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO } }));
      if (typeof ev.T.evalMaskStateOf !== 'function' || typeof p4.T.p45MaskStateOf !== 'function') return false;
      return ev.T.evalMaskStateOf(maskOk()) === 'ok' && ev.T.evalMaskStateOf(maskOk({ error: 'ocr_off' })) === 'unverified' &&
        p4.T.p45MaskStateOf(maskOk()) === 'ok' && p4.T.p45MaskStateOf(null) === 'unverified' && p4.T.p45MaskStateOf(maskOk({ textUnverified: true, unverified: true })) === 'unverified';
    })());
}

/* ================================================================ B. jsa.js analyze — 불변 스냅샷 경계 */
section('B) js/jsa.js analyze — 혼합 2장 · 같은 장수 내용 변경 · 경로 변경 · 계정 무효화 · 취소');
{
  /* B-1 혼합 2장(확인 1 + 미확인 1) → 확인 창 장수 일치 · 동의 시 2장 전송 */
  const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: true });
  const { JSA, T, el, calls, confirmMsgs } = env;
  T.state.batch.mode = 'single';
  T.state.photos = [photo('virtual-scene.jpg'), photo('virtual-scene-2.jpg', { maskState: 'unverified', maskGate: '자동 가림 일부 미확인' })];
  el('fTaskName').value = '가상 혼합 2장'; el('fDocNo').value = 'HSE-JSA-2027-R201';
  await JSA.analyze();
  const m1 = confirmMsgs.join('\n');
  const b1 = calls[0] && calls[0].body;
  check('B-1 혼합 2장 → 「자동 가림 확인 1장 / 미확인 1장」 안내', /자동 가림 확인 1장 \/ 미확인 1장/.test(m1), m1.replace(/\n/g, ' / ').slice(0, 260));
  check('B-2 혼합 2장 동의 → 요청 1건 · photos 2장 · imageConsent.images=2',
    calls.length === 1 && b1.photos.length === 2 && b1.imageConsent && b1.imageConsent.images === 2, 'calls=' + calls.length);

  /* B-3 같은 장수 내용 변경(same-count) — confirm 직후 await 사이에 사진 내용만 교체(장수 동일·길이 동일) */
  {
    let envB = null;
    envB = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), {
      confirmAnswer: true,
      onConfirm: () => { envB.T.state.photos[0].b64 = VIRTUAL_B64_B; }   /* 같은 1장 · 같은 길이 · 다른 내용 */
    });
    envB.T.state.batch.mode = 'single'; envB.T.state.photos = [photo('virtual-scene.jpg')];
    envB.el('fTaskName').value = '가상 내용 교체'; envB.el('fDocNo').value = 'HSE-JSA-2027-R202';
    await envB.JSA.analyze();
    check('B-3 동의 직후 같은 장수·같은 길이로 내용 변경 → fetch 0건(전송 중단)',
      envB.calls.length === 0, 'calls=' + envB.calls.length);
    check('B-4 중단 안내에 「바뀌어」·「전송하지 않았」 표시',
      /바뀌어/.test(String(envB.el('analyzeStatus').innerHTML)) && /전송하지 않았/.test(String(envB.el('analyzeStatus').innerHTML)),
      String(envB.el('analyzeStatus').innerHTML).slice(0, 120));
  }
  /* B-5 장수 동일 · 다른 사진으로 통째 교체(같은 개수, 다른 배열) */
  {
    let envC = null;
    envC = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), {
      confirmAnswer: true,
      onConfirm: () => { envC.T.state.photos = [photo('virtual-other.jpg', { b64: VIRTUAL_B64_B })]; }
    });
    envC.T.state.batch.mode = 'single'; envC.T.state.photos = [photo('virtual-scene.jpg')];
    envC.el('fTaskName').value = '가상 다른 사진'; envC.el('fDocNo').value = 'HSE-JSA-2027-R203';
    await envC.JSA.analyze();
    check('B-5 동의 직후 같은 개수의 다른 사진으로 교체 → fetch 0건', envC.calls.length === 0, 'calls=' + envC.calls.length);
  }
  /* B-6 AI 경로 변경(무료 → BYOK) */
  {
    let envD = null;
    envD = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), {
      confirmAnswer: true,
      onConfirm: () => { envD.byok.toByok('gemini'); }
    });
    envD.T.state.batch.mode = 'single'; envD.T.state.photos = [photo('virtual-scene.jpg')];
    envD.el('fTaskName').value = '가상 경로 변경'; envD.el('fDocNo').value = 'HSE-JSA-2027-R204';
    await envD.JSA.analyze();
    check('B-6 동의 직후 AI 경로(무료→BYOK) 변경 → fetch 0건', envD.calls.length === 0, 'calls=' + envD.calls.length);
    check('B-7 경로 변경 중단 안내 표시',
      /경로/.test(String(envD.el('analyzeStatus').innerHTML)) && /중단/.test(String(envD.el('analyzeStatus').innerHTML)),
      String(envD.el('analyzeStatus').innerHTML).slice(0, 120));
  }
  /* B-8 계정 무효화(accountEpoch 증가) */
  {
    let envE = null;
    envE = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), {
      confirmAnswer: true,
      onConfirm: () => { envE.T.state.accountEpoch = (envE.T.state.accountEpoch || 0) + 1; }
    });
    envE.T.state.batch.mode = 'single'; envE.T.state.photos = [photo('virtual-scene.jpg')];
    envE.el('fTaskName').value = '가상 계정 무효화'; envE.el('fDocNo').value = 'HSE-JSA-2027-R205';
    await envE.JSA.analyze();
    check('B-8 동의 직후 계정 epoch 변경 → fetch 0건', envE.calls.length === 0, 'calls=' + envE.calls.length);
    check('B-9 계정 변경 중단 안내 표시',
      /계정/.test(String(envE.el('analyzeStatus').innerHTML)) && /중단/.test(String(envE.el('analyzeStatus').innerHTML)),
      String(envE.el('analyzeStatus').innerHTML).slice(0, 120));
  }
  /* B-10 취소 → 요청 0건 */
  {
    const envF = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: false });
    envF.T.state.batch.mode = 'single'; envF.T.state.photos = [photo('virtual-scene.jpg')];
    envF.el('fTaskName').value = '가상 취소'; envF.el('fDocNo').value = 'HSE-JSA-2027-R206';
    await envF.JSA.analyze();
    check('B-10 취소 → fetch 0건 · 전송 없음', envF.calls.length === 0 && /취소/.test(String(envF.el('analyzeStatus').innerHTML)), 'calls=' + envF.calls.length);
  }
  /* B-11 사진 0장 → 동의 뒤 사진이 추가된 경우(승인 없음) */
  {
    let envG = null;
    envG = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), {
      confirmAnswer: true,
      onConfirm: () => { /* 사진 0장이라 confirm 은 안 뜸 — 아래 analyze 시작 전 상태 변경 대신 await 사이 변경을 흉내 */ }
    });
    envG.T.state.batch.mode = 'single'; envG.T.state.photos = [];
    envG.el('fTaskName').value = '가상 사진 추가'; envG.el('fDocNo').value = 'HSE-JSA-2027-R207';
    /* 사진 없이 analyze 진입 → prepareNewDocNo await 사이에 사진이 추가되는 상황 */
    const origPrepare = envG.window.JSA;
    const p = envG.JSA.analyze();
    envG.T.state.photos.push(photo('virtual-late.jpg'));
    await p;
    check('B-11 동의 없이 사진이 추가되면 fetch 0건(전송 중단)·텍스트만으로 보내지 않음',
      envG.calls.length === 0, 'calls=' + envG.calls.length + ' status=' + String(envG.el('analyzeStatus').innerHTML).slice(0, 80));
    void origPrepare;
  }
}

/* ================================================================ C. 사진별 일괄 batchGenerateAll */
section('C) js/jsa.js 사진별 일괄(batchGenerateAll) — 동의 뒤 내용 변경 시 남은 항목 중단');
{
  /* C-1 항목 2개 중 2번째 사진 내용 변경(같은 장수) → 1번째만 전송 · 2번째 중단 */
  {
    let env = null;
    env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), {
      confirmAnswer: true,
      onConfirm: () => { env.T.state.batch.items[1].photo.data = VIRTUAL_B64_B; }
    });
    env.T.state.batch.mode = 'perPhoto';
    env.T.state.photos = [photo('virtual-scene.jpg'), photo('virtual-scene-2.jpg')];
    env.el('fTaskName').value = '가상 일괄 내용 변경'; env.el('fDocNo').value = 'HSE-JSA-2027-R301';
    await env.JSA.analyze();
    check('C-1 일괄 2건 중 2번째 사진 내용 변경 → 요청 1건만 전송(2번째 중단)',
      env.calls.length === 1 && env.calls[0].body.photos[0].data === VIRTUAL_B64, 'calls=' + env.calls.length);
    check('C-2 일괄 중단 안내 표시',
      /바뀌어/.test(String(env.el('batchStatus').innerHTML)) && /중단/.test(String(env.el('batchStatus').innerHTML)),
      String(env.el('batchStatus').innerHTML).slice(0, 140));
    check('C-3 중단 뒤 일괄 실행 상태 해제(batch.running=false)',
      env.T.state.batch.running === false, 'running=' + env.T.state.batch.running);
  }
  /* C-4 일괄 동의 뒤 경로 변경 → 요청 0건 */
  {
    let env = null;
    env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), {
      confirmAnswer: true,
      onConfirm: () => { env.byok.toByok('gemini'); }
    });
    env.T.state.batch.mode = 'perPhoto';
    env.T.state.photos = [photo('virtual-scene.jpg'), photo('virtual-scene-2.jpg')];
    env.el('fTaskName').value = '가상 일괄 경로 변경'; env.el('fDocNo').value = 'HSE-JSA-2027-R302';
    await env.JSA.analyze();
    check('C-4 일괄 동의 직후 AI 경로 변경 → 요청 0건', env.calls.length === 0, 'calls=' + env.calls.length);
    check('C-5 일괄 경로 중단 안내에 「경로」 표시', /경로/.test(String(env.el('batchStatus').innerHTML)), String(env.el('batchStatus').innerHTML).slice(0, 120));
  }
  /* C-6 일괄 취소 → 요청 0건 */
  {
    const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: false });
    env.T.state.batch.mode = 'perPhoto';
    env.T.state.photos = [photo('virtual-scene.jpg'), photo('virtual-scene-2.jpg')];
    env.el('fTaskName').value = '가상 일괄 취소'; env.el('fDocNo').value = 'HSE-JSA-2027-R303';
    await env.JSA.analyze();
    check('C-6 일괄 취소 → 요청 0건 · 「취소」 안내', env.calls.length === 0 && /취소/.test(String(env.el('batchStatus').innerHTML)), 'calls=' + env.calls.length);
  }
}

/* ================================================================ D. 업그레이드 runUpgrade */
section('D) js/jsa.js 업그레이드 — 문서 이미지 부분 OFF 표기 · 동의 뒤 내용 변경');
{
  /* D-1 문서 이미지 얼굴 ON/OCR OFF(부분 OFF) + 현장 사진 정상(확인) → 혼합 표기 */
  {
    const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: UPGRADE_GOOD, model: 'stub', ms: 9, detailLevel: 'simple', usage: { docImages: 1, photos: 1 } } }), { confirmAnswer: true });
    env.redact.maskDocDataUrl = async (d) => maskOk({ dataUrl: d, b64: VIRTUAL_B64, masked: true, count: 1, faces: 1, text: 0, error: 'ocr_off', textEngine: '' });
    env.T.state.upDocImages = [docImg()]; env.T.state.upPhotos = [photo('virtual-site.jpg')]; env.T.state.upFiles = [];
    env.el('upgPaste').value = UPGRADE_TEXT; env.el('fTaskName').value = '가상 기존 문서';
    await env.T.runUpgrade();
    const mu = env.confirmMsgs.join('\n');
    check('D-1 업그레이드: 문서 이미지 OCR OFF(부분 OFF)=미확인 · 사진 확인 → 「확인 1장 / 미확인 1장」',
      /자동 가림 확인 1장 \/ 미확인 1장/.test(mu), mu.replace(/\n/g, ' / ').slice(0, 220));
    check('D-2 부분 OFF 상태에서도 동의하면 전송(A안 유지) → docImages 1 + photos 1 · imageConsent.images=2',
      env.calls.length === 1 && env.calls[0].body.imageConsent && env.calls[0].body.imageConsent.images === 2, 'calls=' + env.calls.length);
    const dm = env.T.state.upDocImages[0].mask && env.T.state.upDocImages[0].mask;
    check('D-3 문서 이미지 maskState 가 unverified 로 기록(ok 승격 금지)',
      env.T.state.upDocImages[0].maskState === 'unverified' && dm.count === 1, 'maskState=' + env.T.state.upDocImages[0].maskState);
  }
  /* D-4 업그레이드: 문서 이미지 unverified:true / textUnverified:true / out=null / engine null 모두 미확인 */
  for (const [label, stub] of [
    ['unverified:true', async (d) => maskOk({ dataUrl: d, unverified: true })],
    ['textUnverified:true', async (d) => maskOk({ dataUrl: d, unverified: true, textUnverified: true })],
    ['out=null', async () => null],
    ['engine null', async (d) => maskOk({ dataUrl: d, engine: null })]
  ]) {
    const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: UPGRADE_GOOD, model: 'stub', ms: 9, detailLevel: 'simple', usage: { docImages: 1, photos: 0 } } }), { confirmAnswer: false });
    env.redact.maskDocDataUrl = stub;
    env.T.state.upDocImages = [docImg()]; env.T.state.upPhotos = []; env.T.state.upFiles = [];
    env.el('upgPaste').value = UPGRADE_TEXT; env.el('fTaskName').value = '가상 기존 문서';
    await env.T.runUpgrade();
    check('D-4 업그레이드 문서 이미지 [' + label + '] → 미확인 1장 안내 · 취소 시 요청 0',
      /자동 가림 확인 0장 \/ 미확인 1장/.test(env.confirmMsgs.join('\n')) && env.calls.length === 0,
      env.confirmMsgs.join(' ').replace(/\n/g, ' / ').slice(120, 220));
  }
  /* D-5 업그레이드 동의 직후 내용 변경(same-count) → 전송 중단 */
  {
    let env = null;
    env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: UPGRADE_GOOD, model: 'stub', ms: 9, detailLevel: 'simple', usage: { docImages: 1, photos: 0 } } }), {
      confirmAnswer: true,
      onConfirm: () => { env.T.state.upDocImages[0].b64 = VIRTUAL_B64_B; }
    });
    env.T.state.upDocImages = [docImg()]; env.T.state.upPhotos = []; env.T.state.upFiles = [];
    env.el('upgPaste').value = UPGRADE_TEXT; env.el('fTaskName').value = '가상 기존 문서';
    await env.T.runUpgrade();
    check('D-5 업그레이드 동의 직후 문서 이미지 내용 변경 → fetch 0건', env.calls.length === 0, 'calls=' + env.calls.length);
    check('D-6 업그레이드 중단 안내 표시', /바뀌어/.test(String(env.el('upgStatus').innerHTML)) && /중단/.test(String(env.el('upgStatus').innerHTML)), String(env.el('upgStatus').innerHTML).slice(0, 120));
  }
  /* D-7 addMaskInfo 집계 단위 */
  {
    const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true } }));
    const acc = { masked: 0, regions: 0, faces: 0, text: 0, kept: 0, engine: '' };
    if (typeof env.T.addMaskInfo === 'function') {
      env.T.addMaskInfo(acc, maskOk({ count: 2, regions: [], faces: 1 }));
      env.T.addMaskInfo(acc, maskOk({ error: 'ocr_off', faces: 1, text: 0 }));
      env.T.addMaskInfo(acc, maskOk({ unverified: true, textUnverified: true }));
      env.T.addMaskInfo(acc, null);
    }
    check('D-7 addMaskInfo: 확인 1장 · 미확인 3장(ocr_off·textUnverified·결과 없음) · masked 3',
      acc.verified === 1 && acc.unverified === 3 && acc.masked === 3,
      JSON.stringify({ verified: acc.verified, unverified: acc.unverified, masked: acc.masked, error: acc.error }));
  }
  /* D-8 maskPhotoForSend: 결과 없음/오류/엔진 없음은 unverified · 깨끗한 결과만 ok */
  {
    const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true } }));
    const enc = { dataUrl: 'data:image/jpeg;base64,' + VIRTUAL_B64, b64: VIRTUAL_B64, w: 100, h: 100 };
    if (typeof env.T.maskPhotoForSend !== 'function') {
      check('D-8 maskPhotoForSend: out=null·ocr_off·textUnverified → unverified', false, 'maskPhotoForSend 미정의');
      check('D-9 maskPhotoForSend: 깨끗한 결과만 ok', false, 'maskPhotoForSend 미정의');
    } else {
    env.redact.maskDataUrl = async () => null;
    const rNull = await env.T.maskPhotoForSend(enc, 'virtual.jpg');
    env.redact.maskDataUrl = async () => maskOk({ error: 'ocr_off' });
    const rOff = await env.T.maskPhotoForSend(enc, 'virtual.jpg');
    env.redact.maskDataUrl = async () => maskOk({ unverified: true, textUnverified: true });
    const rTxt = await env.T.maskPhotoForSend(enc, 'virtual.jpg');
    env.redact.maskDataUrl = async (d) => maskOk({ dataUrl: d, masked: true, regions: [{ x: 1, y: 1, w: 2, h: 2 }], faces: 1 });
    const rOk = await env.T.maskPhotoForSend(enc, 'virtual.jpg');
    check('D-8 maskPhotoForSend: out=null·ocr_off·textUnverified → unverified',
      rNull.maskState === 'unverified' && rOff.maskState === 'unverified' && rTxt.maskState === 'unverified',
      [rNull.maskState, rOff.maskState, rTxt.maskState].join(','));
    check('D-9 maskPhotoForSend: 깨끗한 결과만 ok', rOk.maskState === 'ok', String(rOk.maskState));
    }
  }
}

/* ================================================================ E. jsa-eval 표준 문서 */
section('E) js/jsa-eval.js 표준 문서 — 장별 상태(states) · 부분 OFF · out=null · textUnverified · 경로 변경');
{
  const imgs1 = () => [{ mimeType: 'image/jpeg', b64: VIRTUAL_B64 }];
  /* E-1 얼굴 ON / OCR OFF 부분 OFF */
  {
    const env = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: imgs1(), confirmAnswer: false });
    env.redact.maskDocDataUrl = async (d) => maskOk({ dataUrl: d, masked: true, count: 1, faces: 1, text: 0, error: 'ocr_off', textEngine: '' });
    const info = await env.T.maskStandardImages([{ mimeType: 'image/jpeg', data: VIRTUAL_B64 }]);
    check('E-1 얼굴 ON/OCR OFF(부분 OFF) → maskStandardImages.states = [unverified] · verified 0 · unverified 1',
      Array.isArray(info.states) && info.states[0] === 'unverified' && info.verified === 0 && info.unverified === 1,
      JSON.stringify({ states: info.states, verified: info.verified, unverified: info.unverified, error: info.error, off: info.off }));
    await env.T.analyzeStandard({ name: 'virtual-standard.pdf' });
    check('E-2 표준 문서 부분 OFF → 확인 창 「자동 가림 확인 0장 / 미확인 1장」 · 취소 시 fetch 0',
      /자동 가림 확인 0장 \/ 미확인 1장/.test(env.confirmMsgs.join('\n')) && env.calls.length === 0,
      env.confirmMsgs.join(' ').replace(/\n/g, ' / ').slice(150, 260));
  }
  /* E-3 textUnverified:true / unverified:true */
  {
    const env = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: imgs1(), confirmAnswer: false });
    env.redact.maskDocDataUrl = async (d) => maskOk({ dataUrl: d, unverified: true, textUnverified: true, masked: true, count: 1 });
    await env.T.analyzeStandard({ name: 'virtual-standard.pdf' });
    check('E-3 textUnverified:true → 미확인 1장 안내 · 취소 시 fetch 0',
      /자동 가림 확인 0장 \/ 미확인 1장/.test(env.confirmMsgs.join('\n')) && env.calls.length === 0,
      env.confirmMsgs.join(' ').replace(/\n/g, ' / ').slice(150, 250));
  }
  /* E-4 out=null / throw */
  {
    const env = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: imgs1(), confirmAnswer: false });
    env.redact.maskDocDataUrl = async () => null;
    const info = await env.T.maskStandardImages([{ mimeType: 'image/jpeg', data: VIRTUAL_B64 }]);
    check('E-4 out=null → states[0]=unverified · error=mask_failed',
      Array.isArray(info.states) && info.states[0] === 'unverified' && info.error === 'mask_failed', JSON.stringify({ states: info.states, error: info.error }));
    await env.T.analyzeStandard({ name: 'virtual-standard.pdf' });
    check('E-5 out=null → 확인 창 미확인 1장 · 취소 시 fetch 0',
      /자동 가림 확인 0장 \/ 미확인 1장/.test(env.confirmMsgs.join('\n')) && env.calls.length === 0);
    env.redact.maskDocDataUrl = async () => { throw new Error('mask_boom'); };
    await env.T.analyzeStandard({ name: 'virtual-standard-2.pdf' });
    check('E-6 maskDocDataUrl 예외(out=null 처리) → 미확인 1장 · fetch 0',
      /자동 가림 확인 0장 \/ 미확인 1장/.test(env.confirmMsgs.join('\n')) && env.calls.length === 0);
  }
  /* E-7 engine null */
  {
    const env = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: imgs1(), confirmAnswer: false });
    env.redact.maskDocDataUrl = async (d) => maskOk({ dataUrl: d, engine: null, masked: true, count: 1, error: '' });
    const info = await env.T.maskStandardImages([{ mimeType: 'image/jpeg', data: VIRTUAL_B64 }]);
    check('E-7 engine null → unverified(ok 승격 금지)', Array.isArray(info.states) && info.states[0] === 'unverified' && info.verified === 0, JSON.stringify(info.states));
  }
  /* E-8 혼합 2장: 1장 확인 + 1장 ocr_off → 확인 1 / 미확인 1 · 동의 시 2장 전송 · imageConsent.images=2 */
  {
    const env = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: [{ mimeType: 'image/jpeg', b64: VIRTUAL_B64 }, { mimeType: 'image/jpeg', b64: VIRTUAL_B64_B }], confirmAnswer: true });
    let n = 0;
    env.redact.maskDocDataUrl = async (d) => (++n === 1 ? maskOk({ dataUrl: d, masked: true, count: 2 }) : maskOk({ dataUrl: d, masked: true, count: 1, faces: 1, text: 0, error: 'ocr_off', textEngine: '' }));
    await env.T.analyzeStandard({ name: 'virtual-standard-mixed.pdf' });
    const be = env.calls[0] && env.calls[0].body;
    check('E-8 표준 문서 혼합 2장(확인 1 + 부분 OFF 1) → 「자동 가림 확인 1장 / 미확인 1장」',
      /자동 가림 확인 1장 \/ 미확인 1장/.test(env.confirmMsgs.join('\n')), env.confirmMsgs.join(' ').replace(/\n/g, ' / ').slice(150, 260));
    check('E-9 혼합 2장 동의(A안 유지) → 요청 1건 · images 2장 · imageConsent.images=2',
      env.calls.length === 1 && be.images.length === 2 && be.imageConsent && be.imageConsent.images === 2, 'calls=' + env.calls.length);
  }
  /* E-10 깨끗한 1장 → 확인 1 · 미확인 0 */
  {
    const env = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: imgs1(), confirmAnswer: true });
    await env.T.analyzeStandard({ name: 'virtual-standard-clean.pdf' });
    check('E-10 깨끗한 1장 → 「자동 가림 확인 1장 / 미확인 0장」 · 동의 시 전송',
      /자동 가림 확인 1장 \/ 미확인 0장/.test(env.confirmMsgs.join('\n')) && env.calls.length === 1, env.confirmMsgs.join(' ').replace(/\n/g, ' / ').slice(150, 250));
  }
  /* E-11 모두 끔(얼굴·글자 OFF) → off=true · 전부 미확인 */
  {
    const env = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: [{ mimeType: 'image/jpeg', b64: VIRTUAL_B64 }, { mimeType: 'image/jpeg', b64: VIRTUAL_B64_B }], confirmAnswer: false });
    env.redact.isPersonOn = () => false; env.redact.isTextOn = () => false;
    const info = await env.T.maskStandardImages([{ mimeType: 'image/jpeg', data: VIRTUAL_B64 }, { mimeType: 'image/jpeg', data: VIRTUAL_B64_B }]);
    check('E-11 가림 모두 꺼짐(off) → 2장 모두 unverified · verified 0',
      info.off === true && Array.isArray(info.states) && info.states.join(',') === 'unverified,unverified' && info.verified === 0, JSON.stringify({ off: info.off, states: info.states }));
    await env.T.analyzeStandard({ name: 'virtual-standard-off.pdf' });
    check('E-12 가림 꺼짐 → 확인 창 「미확인 2장」 · 취소 시 fetch 0',
      /자동 가림 확인 0장 \/ 미확인 2장/.test(env.confirmMsgs.join('\n')) && env.calls.length === 0);
  }
  /* E-13 동의 직후 경로 변경 → 전송 중단 */
  {
    let env = null;
    env = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), {
      images: imgs1(), confirmAnswer: true,
      onConfirm: () => { env.byok.toByok('gemini'); }
    });
    await env.T.analyzeStandard({ name: 'virtual-standard-route.pdf' });
    check('E-13 표준 문서 동의 직후 AI 경로(무료→BYOK) 변경 → fetch 0건', env.calls.length === 0, 'calls=' + env.calls.length);
    check('E-14 표준 문서 경로 중단 안내 표시', /경로/.test(String(env.el('evalStdStatus').innerHTML)) && /중단/.test(String(env.el('evalStdStatus').innerHTML)), String(env.el('evalStdStatus').innerHTML).slice(0, 120));
  }
  /* E-15 eval 스냅샷 헬퍼: 같은 장수·같은 길이 내용 변경 감지 */
  {
    const env = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }));
    const a = [{ data: 'AAAA', mimeType: 'image/jpeg' }, { data: 'BBBB', mimeType: 'image/jpeg' }];
    const b = [{ data: 'AAAA', mimeType: 'image/jpeg' }, { data: 'BBCB', mimeType: 'image/jpeg' }];   /* 같은 2장 · 같은 길이 · 다른 내용 */
    if (typeof env.T.evalImageSnapshot !== 'function') {
      check('E-15 eval 이미지 스냅샷: 동일 → same true · 같은 장수 내용 변경 → false · 가림 상태 변경 → false', false, 'evalImageSnapshot 미정의');
    } else {
    const snap = env.T.evalImageSnapshot(a, ['ok', 'ok']);
    check('E-15 eval 이미지 스냅샷: 동일 → same true · 같은 장수 내용 변경 → false · 가림 상태 변경 → false',
      env.T.evalImageSnapshotSame(snap, a, ['ok', 'ok']) === true &&
      env.T.evalImageSnapshotSame(snap, b, ['ok', 'ok']) === false &&
      env.T.evalImageSnapshotSame(snap, a, ['ok', 'unverified']) === false);
    }
  }
}

/* ================================================================ F. jsa-p45 영상 */
section('F) js/jsa-p45.js 영상 — mr 없음/부분 OFF·이전 ok 잔존 제거 · 스냅샷');
{
  const frame = (i, over = {}) => Object.assign({ b64: VIRTUAL_B64, ts: '00:0' + i, t: i, w: 100, h: 100, kb: 1, thumb: 'data:image/jpeg;base64,' + VIRTUAL_B64, regions: [], masked: true, maskState: 'ok', maskSig: 'ft' }, over);
  /* F-1 mr=null → 이전 ok 여도 unverified */
  {
    const env = makeP45Env(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }));
    env.redact.maskDataUrl = async () => null;
    const f = frame(1, { maskState: 'ok' });
    await env.T.maskFramePeople(f);
    check('F-1 maskFramePeople mr=null → 이전 ok 이어도 unverified', f.maskState === 'unverified', 'maskState=' + f.maskState);
  }
  /* F-2 부분 OFF(ocr_off) / textUnverified / engine null / unverified undefined → unverified */
  for (const [label, stub] of [
    ['ocr_off 부분 OFF', async (d) => maskOk({ dataUrl: d, error: 'ocr_off', faces: 1, text: 0 })],
    ['textUnverified:true', async (d) => maskOk({ dataUrl: d, unverified: true, textUnverified: true })],
    ['engine null', async (d) => maskOk({ dataUrl: d, engine: null })],
    ['unverified 필드 없음(꺼짐)', async (d) => ({ dataUrl: d, b64: VIRTUAL_B64, regions: [], masked: false })]
  ]) {
    const env = makeP45Env(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }));
    env.redact.maskDataUrl = stub;
    const f = frame(2, { maskState: 'ok' });
    await env.T.maskFramePeople(f);
    check('F-2 영상 프레임 [' + label + '] → unverified', f.maskState === 'unverified', 'maskState=' + f.maskState);
  }
  /* F-3 깨끗한 결과 → ok */
  {
    const env = makeP45Env(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }));
    const f = frame(3, { maskState: 'unverified' });
    await env.T.maskFramePeople(f);
    check('F-3 깨끗한 결과(엔진·flags 정상) → ok', f.maskState === 'ok', 'maskState=' + f.maskState);
  }
  /* F-4 프레임 혼합(ok 1 + unverified 1) → 확인 1 / 미확인 1 · 동의 시 2장 전송 */
  {
    const env = makeP45Env(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }));
    env.T.V.frames = [frame(1), frame(2, { maskState: 'unverified' })]; env.T.V.sourceEpoch = 0; env.T.V.busy = false; env.T.V.analyzing = false;
    env.setConfirm(true);
    await env.T.runVideoAnalyze();
    const bv = env.calls[0] && env.calls[0].body;
    check('F-4 영상 프레임 혼합 2장 → 확인 창 「자동 가림 확인 1장 / 미확인 1장」',
      /자동 가림 확인 1장 \/ 미확인 1장/.test(env.confirmMsgs.join('\n')), env.confirmMsgs.join(' ').replace(/\n/g, ' / ').slice(150, 260));
    check('F-5 영상 혼합 동의(A안 유지) → 요청 1건 · photos 2장 · imageConsent.images=2',
      env.calls.length === 1 && bv.photos.length === 2 && bv.imageConsent && bv.imageConsent.images === 2, 'calls=' + env.calls.length);
  }
  /* F-6 동의 직후 프레임 내용 변경(same-count) → 전송 중단 */
  {
    let env = null;
    env = makeP45Env(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), {
      confirmAnswer: true,
      onConfirm: () => { env.T.V.frames[0].b64 = VIRTUAL_B64_B; }
    });
    env.T.V.frames = [frame(1), frame(2)]; env.T.V.sourceEpoch = 0; env.T.V.busy = false; env.T.V.analyzing = false;
    await env.T.runVideoAnalyze();
    check('F-6 영상 동의 직후 같은 장수로 프레임 내용 변경 → fetch 0건', env.calls.length === 0, 'calls=' + env.calls.length);
    check('F-7 영상 중단 안내 표시', /바뀌어/.test(String(env.el('vAnalyzeStatus').innerHTML)) && /중단/.test(String(env.el('vAnalyzeStatus').innerHTML)), String(env.el('vAnalyzeStatus').innerHTML).slice(0, 120));
  }
  /* F-8 취소 → 요청 0건 */
  {
    const env = makeP45Env(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: false });
    env.T.V.frames = [frame(1), frame(3), frame(5)]; env.T.V.sourceEpoch = 0; env.T.V.busy = false; env.T.V.analyzing = false;
    await env.T.runVideoAnalyze();
    check('F-8 영상 취소 → fetch 0건 · 「취소」 안내', env.calls.length === 0 && /취소/.test(String(env.el('vAnalyzeStatus').innerHTML)), 'calls=' + env.calls.length);
  }
  /* F-9 영상 프레임 스냅샷 헬퍼: 같은 장수 내용 변경 감지 */
  {
    const env = makeP45Env(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO } }));
    const f1 = frame(1), f2 = frame(2);
    if (typeof env.T.p45FrameSnapshot !== 'function') {
      check('F-9 영상 프레임 스냅샷: 동일 true · 같은 장수 내용 변경 false', false, 'p45FrameSnapshot 미정의');
    } else {
    const snap = env.T.p45FrameSnapshot([f1, f2]);
    const f2b = frame(2, { b64: VIRTUAL_B64_B });
    check('F-9 영상 프레임 스냅샷: 동일 true · 같은 장수 내용 변경 false',
      env.T.p45FrameSnapshot([f1, f2]).sig === snap.sig && env.T.p45FrameSnapshot([f1, f2b]).sig !== snap.sig);
    }
  }
}

/* ------------------------------ 정리 ------------------------------ */
console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
console.log('==============================================');
if (failures.length) console.log('실패 목록:\n - ' + failures.join('\n - '));
process.exit(failed ? 1 : 0);
