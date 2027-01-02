/**
 * SEC-06 FOLLOW-UP R3 — jsa-redact 근본 원인(실제 상류 연결) 기대값 매트릭스 (오프라인 vm)
 *
 *   node tests/sec06-followup-r3-upstream-chain.test.mjs
 *
 * 대상: 실제 js/jsa-redact.js (autoMaskCanvas → maskDataUrl / maskDocDataUrl)
 *       → 실제 소비자 js/jsa.js (단건 analyze·사진별 일괄·문서 업그레이드·수동 편집)
 *       · js/jsa-eval.js (표준 문서) · js/jsa-p45.js (영상 프레임)
 * 방법: 실제 소스를 vm 안에서 실행. 얼굴/OCR 감지기·DOM·이미지·fetch·confirm 만 결정적 가짜로 둔다.
 *       실제 사진·영상·네트워크·AI·DB·키·비용 0 (가상 base64 문자열만 사용).
 *
 * 계약(수정 후 기대값):
 *  A. 토글 2개(얼굴×글자: ON/ON·ON/OFF·OFF/ON·OFF/OFF) × 래퍼 2개(maskDataUrl·maskDocDataUrl) = 8조합.
 *     양쪽 ON + 0검출 성공 두 스캔 done → 'ok'. 부분 ON(한쪽 OFF)·둘 다 OFF → 반드시 'unverified'.
 *     (수정 전 102a0d3f: 부분 ON 4조합이 'ok' 로 잘못 승격되는 4/8 실패가 재현되어야 한다.)
 *  B. autoMaskCanvas 는 faceScan/textScan 을 명시 반환(done/disabled/failed/unknown)하고 래퍼가 전파한다.
 *     0검출 성공(done)과 스킵(disabled)을 구분하고, 옵션(face:false/text:false)·감지 오류·미확인도 unverified.
 *     사용자가 끈 detector 를 강제로 켜지 않는다(호출 0).
 *  C. 캐시/수동 편집 사진은 설정 변경 뒤 옛 'ok'를 상속하지 않는다(현재 정책 서명과 다르면 unverified).
 *  D. 소비자 실제 연결: jsa.js 단건·일괄·문서 업그레이드, jsa-eval.js 표준 문서, jsa-p45.js 영상.
 *     A안 정책 유지 — 부분 OFF/미확인도 명시 경고 뒤 동의하면 전송하고, 취소하면 fetch 0.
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
const REDACT_SRC = fs.readFileSync(path.join(ROOT, 'js/jsa-redact.js'), 'utf8');
const TYPEOF = (n) => '(typeof ' + n + " === 'function' ? " + n + ' : null)';

const JSA_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
const JSA_HOOK = '\n  window.__r3Jsa = { state: state, analyze: analyze, runUpgrade: runUpgrade, batchGenerateAll: batchGenerateAll, ' +
  'maskResultState: ' + TYPEOF('maskResultState') + ', sendImageStateOf: ' + TYPEOF('sendImageStateOf') + ', imageSendSnapshot: ' + TYPEOF('imageSendSnapshot') + ', ' +
  'imageSendStats: ' + TYPEOF('imageSendStats') + ', maskPhotoForSend: ' + TYPEOF('maskPhotoForSend') + ', openPhotoRedactor: ' + TYPEOF('openPhotoRedactor') + ' };\n})();\n';
const JSA_SRC = JSA_RAW.replace(/\}\)\(\);\s*$/, JSA_HOOK);
if (JSA_SRC === JSA_RAW) { console.error('jsa.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

const EVAL_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa-eval.js'), 'utf8');
const EVAL_HOOK = '\n  window.__r3Eval = { analyzeStandard: analyzeStandard, maskStandardImages: maskStandardImages, ' +
  'evalMaskStateOf: ' + TYPEOF('evalMaskStateOf') + ' };\n})();\n';
const EVAL_SRC = EVAL_RAW.replace(/\}\)\(\);\s*$/, EVAL_HOOK);
if (EVAL_SRC === EVAL_RAW) { console.error('jsa-eval.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

const P45_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa-p45.js'), 'utf8');
const P45_HOOK = '\n  window.__r3P45 = { runVideoAnalyze: runVideoAnalyze, maskFramePeople: maskFramePeople, ' +
  'p45MaskStateOf: ' + TYPEOF('p45MaskStateOf') + ', p45FrameStateOf: ' + TYPEOF('p45FrameStateOf') + ', openFrameRedactor: ' + TYPEOF('openFrameRedactor') + ', V: V };\n})();\n';
const P45_SRC = P45_RAW.replace(/\}\)\(\);\s*$/, P45_HOOK);
if (P45_SRC === P45_RAW) { console.error('jsa-p45.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

/* ------------------------------ 가상 응답·값 ------------------------------ */
const VIRTUAL_B64 = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=';
const VIRTUAL_B64_B = VIRTUAL_B64.split('').reverse().join('');
const DATA_URL = 'data:image/jpeg;base64,' + VIRTUAL_B64;
const ANALYZE_PHOTO = {
  summary: '가상 사진 기반 작업개요', flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: '가상 확인', hazard: '전도', measure: '정리정돈', evidence: 'virtual.jpg' }] },
    { phase: '2. 작업시', rows: [{ task: '가상 본작업', hazard: '협착', measure: '방호덮개', evidence: 'virtual.jpg' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '가상 정리', hazard: '재가동', measure: '확인 후 재가동', evidence: 'virtual.jpg' }] }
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
const UPGRADE_TEXT = '가상 기존 JSA 문서 원문입니다. 작업 전 전원 차단과 잠금을 확인하고 작업 종료 후 덮개를 닫고 재가동합니다.';

const tick = () => new Promise((r) => setTimeout(r, 20));

/* ------------------------------ jsa-redact VM 환경 ------------------------------ */
function makeRedactEnv() {
  const store = Object.create(null);
  const localStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; }
  };
  function mkCtx(cv) {
    return {
      canvas: cv, fillStyle: '', imageSmoothingEnabled: true, imageSmoothingQuality: '',
      fillRect() {}, clearRect() {}, drawImage() {}, save() {}, restore() {}, translate() {}, scale() {},
      getImageData() { return { data: new Uint8ClampedArray(100 * 100 * 4), width: 100, height: 100 }; },
      putImageData() {}
    };
  }
  function mkCanvas() {
    const cv = {
      width: 0, height: 0,
      getContext() { if (!cv._ctx) cv._ctx = mkCtx(cv); return cv._ctx; },
      toDataURL() { return 'data:image/jpeg;base64,' + VIRTUAL_B64; }
    };
    return cv;
  }
  class FakeImage {
    constructor() { this.naturalWidth = 100; this.naturalHeight = 100; this.width = 100; this.height = 100; }
    set src(v) { this._src = v; if (typeof this.onload === 'function') Promise.resolve().then(() => this.onload()); }
    get src() { return this._src; }
  }
  const document = {
    getElementById() { return null; },
    createElement(tag) {
      if (tag === 'canvas') return mkCanvas();
      return { id: '', textContent: '', style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, remove() {} };
    },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {},
    head: { appendChild() {} }, body: { appendChild() {} },
    baseURI: 'https://hse.example/jsa.html'
  };
  const window = {
    document, localStorage,
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    location: { search: '', href: 'https://hse.example/jsa.html' },
    navigator: { userAgent: 'node' },
    Image: FakeImage, console, setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm() { return true; }, alert() {}, URL
  };
  window.window = window;
  const sandbox = {
    window, document, localStorage, console, setTimeout, clearTimeout, setInterval, clearInterval,
    Image: FakeImage, navigator: window.navigator, location: window.location,
    performance: { now: () => Date.now() }, alert() {}, confirm() { return true; }, URL,
    Uint8ClampedArray, Uint8Array, Math, JSON, Object, Promise, String, Number, Array, Error
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(REDACT_SRC, sandbox, { filename: 'jsa-redact.js' });
  const R = window.JSARedact;
  if (!R) throw new Error('JSARedact 로드 실패');

  const det = {
    calls: { face: 0, text: 0 },
    face: { regions: [], engine: 'yunet-worker', ms: 1, faces: 0 },
    text: { regions: [], kept: [], engine: 'tesseract.js-ko-en', ms: 1, error: '', unverified: false }
  };
  R.detectFaces = async function () {
    det.calls.face++;
    return Object.assign({ regions: [], engine: 'yunet-worker', ms: 1, faces: 0 }, det.face);
  };
  R.detectText = async function () {
    det.calls.text++;
    return Object.assign({ regions: [], kept: [], engine: 'tesseract.js-ko-en', ms: 1, error: '', unverified: false }, det.text);
  };
  return {
    R, window, det,
    reset(faceOn, textOn) {
      R.set({ person: !!faceOn, text: !!textOn });
      det.calls.face = 0; det.calls.text = 0;
      det.face = { regions: [], engine: 'yunet-worker', ms: 1, faces: 0 };
      det.text = { regions: [], kept: [], engine: 'tesseract.js-ko-en', ms: 1, error: '', unverified: false };
    },
    setFace(out) { det.face = Object.assign({ regions: [], engine: 'yunet-worker', ms: 1, faces: 0 }, out); },
    setText(out) { det.text = Object.assign({ regions: [], kept: [], engine: 'tesseract.js-ko-en', ms: 1, error: '', unverified: false }, out); },
    makeCanvas() { return mkCanvas(); }
  };
}

/* ------------------------------ 공통 가짜 DOM ------------------------------ */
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
function mkByok() {
  return {
    route: 'free', hasKey: false, provider: '', fallbackToServer: false, blocked: false,
    payload: { aiRoute: 'free' }
  };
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
  const redact = {
    isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {},
    maskMeta(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
    maskText(t) { return { text: t, hits: {}, total: 0 }; },
    maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; },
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
      return typeof confirmAnswer === 'function' ? confirmAnswer(String(msg || '')) : confirmAnswer;
    },
    alert() {}, console, fetch: fetchStub,
    HSELibs: { load() { return Promise.resolve(false); } },
    supabase: { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null }, error: null }) } }) },
    CustomEvent: class { constructor(t) { this.type = t; } },
    print() { window.__printCount = (window.__printCount || 0) + 1; },
    JSARedact: redact
  };
  window.window = window;
  window.HSEBYOK = byokApi(mkByok());
  const sandbox = {
    window, HSEBYOK: window.HSEBYOK, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchStub, URLSearchParams, CustomEvent: window.CustomEvent,
    navigator: window.navigator, location: window.location, localStorage,
    performance: { now: () => Date.now() }, alert() {}, confirm(msg) { return window.confirm(msg); }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(JSA_SRC, sandbox, { filename: 'jsa.js' });
  const JSA = window.JSA;
  const T = window.__r3Jsa;
  T.state.accountUid = ''; T.state.authState = 'guest';
  const el = (id) => document.getElementById(id);
  return { JSA, T, els, el, calls, window, sandbox, confirmMsgs, setConfirm(v) { confirmAnswer = v; } };
}

/* ------------------------------ jsa-eval VM 환경 ------------------------------ */
function makeEvalEnv(fetchImpl, opts = {}) {
  const els = new Map();
  const document = {
    readyState: 'loading',
    getElementById(id) { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {}, createElement() { return mkEl('_new'); },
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
  const window = {
    location: { search: '', href: 'https://hse.example/jsa.html' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm(msg) {
      confirmMsgs.push(String(msg || ''));
      return typeof confirmAnswer === 'function' ? confirmAnswer(String(msg || '')) : confirmAnswer;
    },
    alert() {}, console, fetch: fetchStub, CustomEvent: class { constructor(t) { this.type = t; } },
    HSEDocExtract: { extract: async () => ({ text: opts.text || '가상 표준 문서 본문입니다. 빈도와 강도, 위험도 등급 기준이 표로 적혀 있습니다. 작업 전 점검 항목을 정리합니다.', images: opts.images || [] }) },
    HSEDocText: { extract: async () => ({ text: opts.text || '' }) },
    JSARedact: { isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {}, maskText(t) { return { text: t, hits: {}, total: 0 }; }, maskMeta(m) { return { meta: m, hits: {}, total: 0, map: {} }; }, maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; } }
  };
  window.window = window;
  window.HSEBYOK = byokApi(mkByok());
  window.HSEAuth = { sessionReady: () => true, session: () => null };
  window.JSA = { state: { authState: 'guest', accountUid: '', accountEpoch: 0, docEpoch: 0 } };
  const sandbox = {
    window, HSEBYOK: window.HSEBYOK, HSEAuth: window.HSEAuth, JSA: window.JSA, document, console,
    setTimeout, clearTimeout, setInterval, clearInterval, fetch: fetchStub, URLSearchParams,
    CustomEvent: window.CustomEvent, navigator: window.navigator, location: window.location,
    localStorage: window.localStorage, performance: { now: () => Date.now() }, alert() {},
    confirm(msg) { return window.confirm(msg); }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(EVAL_SRC, sandbox, { filename: 'jsa-eval.js' });
  return { T: window.__r3Eval, el: (id) => document.getElementById(id), calls, window, sandbox, confirmMsgs, setConfirm(v) { confirmAnswer = v; } };
}

/* ------------------------------ jsa-p45 VM 환경 ------------------------------ */
function makeP45Env(fetchImpl, opts = {}) {
  const els = new Map();
  const document = {
    readyState: 'loading',
    getElementById(id) { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {}, createElement() { return mkEl('_new'); },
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
    setView() {}, readFormRaw: null, p45: { applyExternal() {} }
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
      return typeof confirmAnswer === 'function' ? confirmAnswer(String(msg || '')) : confirmAnswer;
    },
    alert() {}, console, fetch: fetchStub, JSA, history: { replaceState() {} },
    CustomEvent: class { constructor(t) { this.type = t; } },
    HSEAuth: { authHeaders: () => ({}) },
    HSEBYOK: { analysisAllowed: () => true, state: () => ({ blocked: false, route: 'free', hasKey: false, provider: '', fallbackToServer: false }), payload: () => ({ aiRoute: 'free' }) },
    JSARedact: { isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {}, maskMeta(m) { return { meta: m, hits: {}, total: 0, map: {} }; }, maskText(t) { return { text: t, hits: {}, total: 0 }; }, maskDataUrl: async (d) => ({ dataUrl: d, b64: VIRTUAL_B64, w: 100, h: 100, masked: false, regions: [], error: '', unverified: false, textUnverified: false, engine: 'yunet-worker' }), makeThumb: async (d) => ({ thumb: d, tw: 10, th: 10 }) }
  };
  window.window = window;
  window.JSAP45 = undefined;
  const sandbox = {
    window, JSA, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchStub, URLSearchParams, CustomEvent: window.CustomEvent,
    navigator: window.navigator, location: window.location, localStorage: window.localStorage,
    performance: { now: () => Date.now() }, alert() {}, confirm(msg) { return window.confirm(msg); }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(P45_SRC, sandbox, { filename: 'jsa-p45.js' });
  return { T: window.__r3P45, P45: window.JSAP45, el: (id) => document.getElementById(id), calls, window, sandbox, confirmMsgs, setConfirm(v) { confirmAnswer = v; } };
}

/* ------------------------------ 공용 헬퍼 ------------------------------ */
const photoFromMasked = (name, masked) => Object.assign({
  name: name || 'virtual.jpg', mimeType: 'image/jpeg', b64: masked.b64 || VIRTUAL_B64,
  dataUrl: masked.dataUrl || DATA_URL, w: 100, h: 100, sizeKB: 1,
  regions: masked.regions || [], masked: !!(masked.regions && masked.regions.length),
  keptCount: masked.keptCount || 0, maskGate: masked.maskGate || null,
  maskState: masked.maskState || null, maskSig: masked.maskSig || null
}, {});
const docImg = (name, over = {}) => Object.assign({
  name: name || 'virtual-doc.png', b64: VIRTUAL_B64, dataUrl: 'data:image/png;base64,' + VIRTUAL_B64,
  w: 100, h: 100, sizeKB: 1, mask: null
}, over);
const vframe = (i, over = {}) => Object.assign({
  b64: VIRTUAL_B64, ts: '00:0' + i, t: i, w: 100, h: 100, kb: 1,
  thumb: DATA_URL, regions: [], masked: false, maskState: 'unverified'
}, over);

console.log('\n============================================================');
console.log(' SEC-06 FOLLOW-UP R3 — jsa-redact 상류 실제 연결 기대값 매트릭스 (vm, 오프라인)');
console.log('============================================================');

/* ================================================================ A. 8조합 매트릭스 */
section('A) 실제 autoMaskCanvas → maskDataUrl/maskDocDataUrl 8조합 (토글 2 × 래퍼 2)');
const helperJsa = makeJsaEnv(async () => ({ status: 200, body: { ok: true } }));
const RP = makeRedactEnv();
const sigNow = () => (typeof RP.R.maskPolicySig === 'function' ? RP.R.maskPolicySig() : '');
const useRedact = (env, R) => { env.window.JSARedact = R; if (env.sandbox) env.sandbox.JSARedact = R; };
const combos = [
  { face: true, text: true, want: 'ok', key: 'TT' },
  { face: true, text: false, want: 'unverified', key: 'TF' },
  { face: false, text: true, want: 'unverified', key: 'FT' },
  { face: false, text: false, want: 'unverified', key: 'FF' }
];
const matrix = {};
let matrixPass = 0, matrixFail = 0;
for (const c of combos) {
  for (const wrap of ['maskDataUrl', 'maskDocDataUrl']) {
    RP.reset(c.face, c.text);
    const out = await RP.R[wrap](DATA_URL, { w: 100, h: 100 });
    const st = helperJsa.T.maskResultState(out);
    matrix[wrap + ':' + c.key] = { out, st, calls: { face: RP.det.calls.face, text: RP.det.calls.text } };
    const ok = st === c.want;
    if (ok) matrixPass++; else matrixFail++;
    check('A ' + wrap + ' 얼굴 ' + (c.face ? 'ON' : 'OFF') + ' / 글자 ' + (c.text ? 'ON' : 'OFF') + ' → ' + c.want, ok,
      'state=' + st + ' scans=' + out.faceScan + '/' + out.textScan + ' error=' + JSON.stringify(out.error || ''));
  }
}
check('A-matrix 기대값 일치 ' + matrixPass + '/8 (실패 ' + matrixFail + '/8)', matrixPass === 8 && matrixFail === 0,
  matrixPass + '/' + matrixPass + ' 일치, ' + matrixFail + ' 실패');

/* ================================================================ B. 스캔 상태·옵션·오류 */
section('B) autoMaskCanvas scan 상태(done/disabled/failed/unknown) · 0검출 성공 vs 스킵 · opts.face/text · 감지 오류');
{
  for (const wrap of ['maskDataUrl', 'maskDocDataUrl']) {
    const tt = matrix[wrap + ':TT'], tf = matrix[wrap + ':TF'], ft = matrix[wrap + ':FT'], ff = matrix[wrap + ':FF'];
    check('B-1 ' + wrap + ' 양쪽 ON 0검출 성공 → faceScan done · textScan done · 둘 다 실행',
      tt.out.faceScan === 'done' && tt.out.textScan === 'done' && tt.calls.face === 1 && tt.calls.text === 1,
      'scans=' + tt.out.faceScan + '/' + tt.out.textScan + ' calls=' + JSON.stringify(tt.calls));
    check('B-2 ' + wrap + ' 얼굴 ON/글자 OFF → faceScan done · textScan disabled · 글자 감지기 미호출(강제 ON 없음)',
      tf.out.faceScan === 'done' && tf.out.textScan === 'disabled' && tf.calls.face === 1 && tf.calls.text === 0,
      'scans=' + tf.out.faceScan + '/' + tf.out.textScan + ' calls=' + JSON.stringify(tf.calls));
    check('B-3 ' + wrap + ' 얼굴 OFF/글자 ON → faceScan disabled · textScan done · 얼굴 감지기 미호출(강제 ON 없음)',
      ft.out.faceScan === 'disabled' && ft.out.textScan === 'done' && ft.calls.face === 0 && ft.calls.text === 1,
      'scans=' + ft.out.faceScan + '/' + ft.out.textScan + ' calls=' + JSON.stringify(ft.calls));
    check('B-4 ' + wrap + ' 둘 다 OFF → faceScan disabled · textScan disabled · 감지기 호출 0',
      ff.out.faceScan === 'disabled' && ff.out.textScan === 'disabled' && ff.calls.face === 0 && ff.calls.text === 0,
      'scans=' + ff.out.faceScan + '/' + ff.out.textScan + ' calls=' + JSON.stringify(ff.calls));
  }
  check('B-5 0검출 성공(done)과 스킵(disabled) 구분', matrix['maskDataUrl:TT'].out.faceScan === 'done' && matrix['maskDataUrl:TF'].out.textScan === 'disabled' &&
    matrix['maskDataUrl:TT'].out.textScan === 'done' && matrix['maskDataUrl:FT'].out.faceScan === 'disabled');

  /* opts.face:false / opts.text:false — 설정이 ON 이어도 그 호출에서는 끈다 → unverified */
  RP.reset(true, true);
  const c1 = RP.makeCanvas();
  const ar1 = await RP.R.autoMaskCanvas(c1, { face: false });
  check('B-6 autoMaskCanvas opts.face:false (설정 ON/ON) → faceScan disabled · textScan done · 상태 unverified',
    ar1.faceScan === 'disabled' && ar1.textScan === 'done' && RP.det.calls.face === 0 && RP.det.calls.text === 1 &&
    helperJsa.T.maskResultState(ar1) === 'unverified',
    'scans=' + ar1.faceScan + '/' + ar1.textScan + ' calls=' + JSON.stringify(RP.det.calls));

  RP.reset(true, true);
  const c2 = RP.makeCanvas();
  const ar2 = await RP.R.autoMaskCanvas(c2, { text: false });
  check('B-7 autoMaskCanvas opts.text:false (설정 ON/ON) → textScan disabled · faceScan done · 상태 unverified',
    ar2.textScan === 'disabled' && ar2.faceScan === 'done' && RP.det.calls.face === 1 && RP.det.calls.text === 0 &&
    helperJsa.T.maskResultState(ar2) === 'unverified',
    'scans=' + ar2.faceScan + '/' + ar2.textScan + ' calls=' + JSON.stringify(RP.det.calls));

  RP.reset(true, true);
  const wFaceOff = await RP.R.maskDataUrl(DATA_URL, { w: 100, h: 100, face: false });
  check('B-8 maskDataUrl opts.face:false 전달 → faceScan disabled · 상태 unverified', wFaceOff.faceScan === 'disabled' && helperJsa.T.maskResultState(wFaceOff) === 'unverified',
    'scans=' + wFaceOff.faceScan + '/' + wFaceOff.textScan + ' state=' + helperJsa.T.maskResultState(wFaceOff));

  RP.reset(true, true);
  const wTextOff = await RP.R.maskDocDataUrl(DATA_URL, { w: 100, h: 100, text: false });
  check('B-9 maskDocDataUrl opts.text:false → textScan disabled · 상태 unverified', wTextOff.textScan === 'disabled' && helperJsa.T.maskResultState(wTextOff) === 'unverified',
    'scans=' + wTextOff.faceScan + '/' + wTextOff.textScan + ' state=' + helperJsa.T.maskResultState(wTextOff));

  /* 감지 오류 / 미확인 / 엔진 없음 */
  RP.reset(true, true); RP.setFace({ engine: 'none', error: 'face_unavailable' });
  const erFace = await RP.R.maskDataUrl(DATA_URL, { w: 100, h: 100 });
  check('B-10 얼굴 감지 오류(face_unavailable) → faceScan failed · 상태 unverified', erFace.faceScan === 'failed' && helperJsa.T.maskResultState(erFace) === 'unverified',
    'faceScan=' + erFace.faceScan + ' error=' + erFace.error + ' state=' + helperJsa.T.maskResultState(erFace));

  RP.reset(true, true); RP.setText({ engine: 'tesseract.js-ko-en', error: 'ocr_unavailable', unverified: true });
  const erText = await RP.R.maskDocDataUrl(DATA_URL, { w: 100, h: 100 });
  check('B-11 글자 감지 오류(ocr_unavailable) → textScan failed · textUnverified true · 상태 unverified',
    erText.textScan === 'failed' && erText.textUnverified === true && helperJsa.T.maskResultState(erText) === 'unverified',
    'textScan=' + erText.textScan + ' textUnverified=' + erText.textUnverified + ' state=' + helperJsa.T.maskResultState(erText));

  RP.reset(true, true); RP.setText({ engine: 'tesseract.js-ko-en', error: '', unverified: true });
  const unkText = await RP.R.maskDataUrl(DATA_URL, { w: 100, h: 100 });
  check('B-12 글자 판독 미확인(unverified:true, 오류 없음) → textScan unknown(또는 failed) · 상태 unverified',
    (unkText.textScan === 'unknown' || unkText.textScan === 'failed') && helperJsa.T.maskResultState(unkText) === 'unverified',
    'textScan=' + unkText.textScan + ' state=' + helperJsa.T.maskResultState(unkText));

  RP.reset(true, true); RP.setFace({ engine: 'none', error: '' });
  const unkFace = await RP.R.maskDataUrl(DATA_URL, { w: 100, h: 100 });
  check('B-13 얼굴 엔진 없음(오류 없음) → faceScan unknown(또는 failed) · 상태 unverified',
    (unkFace.faceScan === 'unknown' || unkFace.faceScan === 'failed') && helperJsa.T.maskResultState(unkFace) === 'unverified',
    'faceScan=' + unkFace.faceScan + ' state=' + helperJsa.T.maskResultState(unkFace));

  /* 검출 1곳(masked true) 경로에서도 스캔 상태 전파 */
  RP.reset(true, true); RP.setFace({ regions: [{ x: 10, y: 10, w: 20, h: 20 }], faces: 1 });
  const maskedOut = await RP.R.maskDataUrl(DATA_URL, { w: 100, h: 100 });
  check('B-14 검출 1곳(masked true) 경로도 faceScan done · textScan done · 상태 ok',
    maskedOut.masked === true && maskedOut.faceScan === 'done' && maskedOut.textScan === 'done' && helperJsa.T.maskResultState(maskedOut) === 'ok',
    'masked=' + maskedOut.masked + ' scans=' + maskedOut.faceScan + '/' + maskedOut.textScan + ' state=' + helperJsa.T.maskResultState(maskedOut));
}

/* ================================================================ C. 정책 서명·캐시·수동 편집 */
section('C) 캐시/수동 편집 결과가 설정 변경 뒤 옛 ok 를 상속하지 않음 (maskPolicySig)');
let RP_SIG = '';
{
  const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: true });
  useRedact(env, RP.R);
  RP.reset(true, true);
  RP_SIG = typeof RP.R.maskPolicySig === 'function' ? RP.R.maskPolicySig() : '';
  check('C-0 jsa-redact 가 현재 가림 정책 서명(maskPolicySig)을 제공', typeof RP.R.maskPolicySig === 'function' && !!RP_SIG, 'sig=' + RP_SIG);

  const enc = { dataUrl: DATA_URL, b64: VIRTUAL_B64, w: 100, h: 100 };
  const mTT = await env.T.maskPhotoForSend(enc, 'virtual.jpg');
  check('C-1 양쪽 ON 0검출 사진 → maskState ok · maskSig 현재 정책', mTT.maskState === 'ok' && !!mTT.maskSig && mTT.maskSig === RP_SIG,
    'maskState=' + mTT.maskState + ' maskSig=' + mTT.maskSig);

  RP.reset(true, false);
  const mTF = await env.T.maskPhotoForSend(enc, 'virtual.jpg');
  check('C-2 얼굴 ON/글자 OFF 사진 → maskState unverified · 부분 OFF 표기', mTF.maskState === 'unverified' && /미확인/.test(String(mTF.maskGate || '')),
    'maskState=' + mTF.maskState + ' maskGate=' + mTF.maskGate + ' maskSig=' + mTF.maskSig);

  RP.reset(false, false);
  const mFF = await env.T.maskPhotoForSend(enc, 'virtual.jpg');
  check('C-3 둘 다 OFF 사진 → maskGate 자동 가림 꺼짐 · maskState unverified', mFF.maskState === 'unverified' && mFF.maskGate === '자동 가림 꺼짐',
    'maskState=' + mFF.maskState + ' maskGate=' + mFF.maskGate);

  /* 캐시 사진: 양쪽 ON 으로 가린 뒤 설정을 바꾸면 옛 ok 상속 금지 */
  RP.reset(true, true);
  const mCache = await env.T.maskPhotoForSend(enc, 'virtual.jpg');
  const pCache = photoFromMasked('virtual.jpg', mCache);
  check('C-4 설정 변경 전 캐시 사진은 ok', env.T.sendImageStateOf(pCache) === 'ok', 'state=' + env.T.sendImageStateOf(pCache));
  RP.R.set({ person: true, text: false });
  check('C-5 글자 가림 설정을 끈 뒤 캐시 사진 → 옛 ok 상속 금지(unverified)', env.T.sendImageStateOf(pCache) === 'unverified',
    'state=' + env.T.sendImageStateOf(pCache) + ' maskSig=' + pCache.maskSig + ' now=' + sigNow());

  /* 수동 편집: 저장 시점 정책 서명을 남기고, 설정이 바뀌면 unverified */
  RP.reset(true, true);
  const pMan = photoFromMasked('virtual-manual.jpg', { dataUrl: DATA_URL, b64: VIRTUAL_B64, maskState: 'unverified', maskGate: '가림 전 원본' });
  pMan.uid = 'pman'; pMan.id = 'pman';
  env.T.state.photos = [pMan];
  const origOpen = RP.R.openEditor;
  RP.R.openEditor = async function (opts) {
    await opts.onSave({ dataUrl: DATA_URL, b64: VIRTUAL_B64, w: 100, h: 100, regions: [{ x: 1, y: 1, w: 5, h: 5 }] });
  };
  if (typeof env.T.openPhotoRedactor === 'function') await env.T.openPhotoRedactor('pman');
  await tick();
  check('C-6 수동 편집 저장 → 자동 가림 확인(ok) 아님(manual) · 저장 시점 정책 서명 기록', env.T.state.photos[0].maskState === 'manual' && env.T.state.photos[0].maskSig === RP_SIG,
    'maskState=' + env.T.state.photos[0].maskState + ' maskSig=' + env.T.state.photos[0].maskSig);
  RP.R.set({ person: true, text: false });
  check('C-7 수동 편집 사진도 설정 변경 뒤 옛 ok 상속 금지(unverified)', env.T.sendImageStateOf(env.T.state.photos[0]) === 'unverified',
    'state=' + env.T.sendImageStateOf(env.T.state.photos[0]));
  RP.R.openEditor = origOpen;
}

/* ================================================================ D. 소비자 실제 연결 */
section('D1) js/jsa.js analyze 단건 — 부분 ON/캐시 변경은 미확인 경고, 동의 시 전송(A안 유지)·취소 시 0건');
{
  const enc = { dataUrl: DATA_URL, b64: VIRTUAL_B64, w: 100, h: 100 };
  /* 기준: 양쪽 ON 0검출 → 확인 1/0 */
  {
    const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: true });
    useRedact(env, RP.R);
    RP.reset(true, true);
    const m = await env.T.maskPhotoForSend(enc, 'virtual.jpg');
    env.T.state.batch.mode = 'single'; env.T.state.photos = [photoFromMasked('virtual.jpg', m)];
    env.el('fTaskName').value = '가상 단건'; env.el('fDocNo').value = 'HSE-JSA-2027-R3D1';
    await env.JSA.analyze();
    const msg = env.confirmMsgs.join('\n');
    check('D1-1 양쪽 ON 0검출 → 「자동 가림 확인 1장 / 미확인 0장」 · 동의 시 1건 전송',
      /자동 가림 확인 1장 \/ 미확인 0장/.test(msg) && env.calls.length === 1, msg.replace(/\n/g, ' / ').slice(0, 220));
  }
  /* 부분 ON(얼굴 ON/글자 OFF) → 미확인 · 취소 시 0 */
  {
    const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: false });
    useRedact(env, RP.R);
    RP.reset(true, false);
    const m = await env.T.maskPhotoForSend(enc, 'virtual.jpg');
    env.T.state.batch.mode = 'single'; env.T.state.photos = [photoFromMasked('virtual.jpg', m)];
    env.el('fTaskName').value = '가상 부분'; env.el('fDocNo').value = 'HSE-JSA-2027-R3D2';
    await env.JSA.analyze();
    const msg = env.confirmMsgs.join('\n');
    check('D1-2 부분 ON(얼굴 ON/글자 OFF) → 「확인 0장 / 미확인 1장」 · 취소 시 fetch 0',
      /자동 가림 확인 0장 \/ 미확인 1장/.test(msg) && /직접 확인/.test(msg) && env.calls.length === 0,
      msg.replace(/\n/g, ' / ').slice(0, 240));
  }
  /* 부분 ON 이어도 동의하면 전송(A안 유지) */
  {
    const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: true });
    useRedact(env, RP.R);
    RP.reset(true, false);
    const m = await env.T.maskPhotoForSend(enc, 'virtual.jpg');
    env.T.state.batch.mode = 'single'; env.T.state.photos = [photoFromMasked('virtual.jpg', m)];
    env.el('fTaskName').value = '가상 부분 동의'; env.el('fDocNo').value = 'HSE-JSA-2027-R3D3';
    await env.JSA.analyze();
    check('D1-3 부분 ON 도 경고 후 동의하면 전송(A안 유지) → 요청 1건 · photos 1 · imageConsent.images=1',
      env.calls.length === 1 && env.calls[0].body.photos.length === 1 && env.calls[0].body.imageConsent && env.calls[0].body.imageConsent.images === 1,
      'calls=' + env.calls.length);
  }
  /* 캐시 사진: 양쪽 ON ok 뒤 설정 변경 → analyze 확인 창 미확인 */
  {
    const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: false });
    useRedact(env, RP.R);
    RP.reset(true, true);
    const m = await env.T.maskPhotoForSend(enc, 'virtual.jpg');
    const p = photoFromMasked('virtual.jpg', m);
    env.T.state.batch.mode = 'single'; env.T.state.photos = [p];
    RP.R.set({ person: true, text: false });
    env.el('fTaskName').value = '가상 캐시 변경'; env.el('fDocNo').value = 'HSE-JSA-2027-R3D4';
    await env.JSA.analyze();
    const msg = env.confirmMsgs.join('\n');
    check('D1-4 가림 설정 변경 뒤 캐시 사진 analyze → 「미확인 1장」 · 취소 시 fetch 0',
      /자동 가림 확인 0장 \/ 미확인 1장/.test(msg) && env.calls.length === 0, msg.replace(/\n/g, ' / ').slice(0, 220));
  }
}

section('D2) js/jsa.js 사진별 일괄 — 부분 ON 사진 2장 → 미확인 2장 경고 · 항목에 정책 서명 전달');
{
  const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: true });
  useRedact(env, RP.R);
  RP.reset(true, false);
  const enc = { dataUrl: DATA_URL, b64: VIRTUAL_B64, w: 100, h: 100 };
  const m1 = await env.T.maskPhotoForSend(enc, 'virtual-1.jpg');
  const m2 = await env.T.maskPhotoForSend(enc, 'virtual-2.jpg');
  env.T.state.batch.mode = 'perPhoto';
  env.T.state.photos = [photoFromMasked('virtual-1.jpg', m1), photoFromMasked('virtual-2.jpg', m2)];
  env.el('fTaskName').value = '가상 일괄 부분'; env.el('fDocNo').value = 'HSE-JSA-2027-R3B1';
  await env.JSA.analyze();
  const msg = env.confirmMsgs.join('\n');
  check('D2-1 부분 ON 사진 2장 일괄 → 확인 창 「확인 0장 / 미확인 2장」 · 동의 시 사진별 2건(A안 유지)',
    /자동 가림 확인 0장 \/ 미확인 2장/.test(msg) && env.calls.length === 2 && env.calls.every((c) => c.body.imageConsent && c.body.imageConsent.images === 1),
    'calls=' + env.calls.length + ' msg=' + msg.replace(/\n/g, ' / ').slice(150, 280));
  const it0 = env.T.state.batch.items[0];
  check('D2-2 일괄 항목 photo 에 가림 정책 서명(maskSig) 전달', !!it0 && it0.photo && it0.photo.maskSig === sigNow(),
    'maskSig=' + (it0 && it0.photo && it0.photo.maskSig));
}

section('D3) js/jsa.js 문서 업그레이드 — maskDocDataUrl 실제 연결 · 설정 변경 시 원본에서 재가림');
{
  const runUp = async (confirmAnswer, setup) => {
    const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: UPGRADE_GOOD, model: 'stub', ms: 9, detailLevel: 'simple', usage: { docImages: 1, photos: 0 } } }), { confirmAnswer });
    useRedact(env, RP.R);
    env.T.state.upDocImages = [docImg('virtual-doc.png')]; env.T.state.upPhotos = []; env.T.state.upFiles = [];
    env.el('upgPaste').value = UPGRADE_TEXT; env.el('fTaskName').value = '가상 기존 문서';
    if (setup) await setup(env);
    await env.T.runUpgrade();
    return env;
  };
  {
    RP.reset(true, true);
    const env = await runUp(true);
    const p = env.T.state.upDocImages[0];
    const msg = env.confirmMsgs.join('\n');
    check('D3-1 양쪽 ON 0검출 문서 이미지 → maskState ok · 「확인 1장 / 미확인 0장」 · 동의 시 1건 전송',
      p.maskState === 'ok' && /자동 가림 확인 1장 \/ 미확인 0장/.test(msg) && env.calls.length === 1,
      'maskState=' + p.maskState + ' calls=' + env.calls.length);
  }
  {
    RP.reset(true, false);
    const env = await runUp(false);
    const p = env.T.state.upDocImages[0];
    const msg = env.confirmMsgs.join('\n');
    check('D3-2 얼굴 ON/글자 OFF 문서 이미지 → maskState unverified · 「미확인 1장」 · 취소 시 fetch 0',
      p.maskState === 'unverified' && /자동 가림 확인 0장 \/ 미확인 1장/.test(msg) && env.calls.length === 0,
      'maskState=' + p.maskState + ' calls=' + env.calls.length);
  }
  {
    RP.reset(true, true);
    const env = await runUp(false, async (e) => {
      /* 첫 실행에서 양쪽 ON 가림을 저장한 뒤 설정을 바꿔 두 번째 실행에서 재가림 */
      await e.T.runUpgrade();
      RP.R.set({ person: true, text: false });
    });
    const p = env.T.state.upDocImages[0];
    const msg = env.confirmMsgs.join('\n');
    check('D3-3 가림 저장 뒤 설정 변경 → 원본에서 다시 가려 부분 OFF unverified · 옛 ok 상속 금지',
      p.maskState === 'unverified' && /자동 가림 확인 0장 \/ 미확인 1장/.test(msg) && env.calls.length === 0,
      'maskState=' + p.maskState + ' maskSig=' + (p.mask && p.mask.policy) + ' calls=' + env.calls.length);
  }
}

section('D4) js/jsa-eval.js 표준 문서 — maskDocDataUrl 실제 연결 · 부분 ON 미확인');
{
  {
    RP.reset(true, true);
    const env = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: [{ mimeType: 'image/jpeg', b64: VIRTUAL_B64 }], confirmAnswer: true });
    useRedact(env, RP.R);
    await env.T.analyzeStandard({ name: 'virtual-standard.pdf' });
    const msg = env.confirmMsgs.join('\n');
    check('D4-1 양쪽 ON 0검출 표준 문서 → 「확인 1장 / 미확인 0장」 · 동의 시 1건 전송',
      /자동 가림 확인 1장 \/ 미확인 0장/.test(msg) && env.calls.length === 1 && env.calls[0].body.imageConsent && env.calls[0].body.imageConsent.images === 1,
      'calls=' + env.calls.length);
  }
  {
    RP.reset(true, false);
    const env = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: [{ mimeType: 'image/jpeg', b64: VIRTUAL_B64 }], confirmAnswer: false });
    useRedact(env, RP.R);
    const info = await env.T.maskStandardImages([{ mimeType: 'image/jpeg', data: VIRTUAL_B64 }]);
    check('D4-2 얼굴 ON/글자 OFF 표준 문서 → states [unverified] · verified 0',
      Array.isArray(info.states) && info.states[0] === 'unverified' && info.verified === 0 && info.unverified === 1,
      JSON.stringify({ states: info.states, verified: info.verified, unverified: info.unverified }));
    const env2 = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: [{ mimeType: 'image/jpeg', b64: VIRTUAL_B64 }], confirmAnswer: false });
    useRedact(env2, RP.R);
    await env2.T.analyzeStandard({ name: 'virtual-standard-partial.pdf' });
    const msg = env2.confirmMsgs.join('\n');
    check('D4-3 부분 ON 표준 문서 analyze → 「미확인 1장」 · 취소 시 fetch 0',
      /자동 가림 확인 0장 \/ 미확인 1장/.test(msg) && env2.calls.length === 0, msg.replace(/\n/g, ' / ').slice(150, 250));
  }
  {
    RP.reset(false, false);
    const env = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: [{ mimeType: 'image/jpeg', b64: VIRTUAL_B64 }], confirmAnswer: false });
    useRedact(env, RP.R);
    const info = await env.T.maskStandardImages([{ mimeType: 'image/jpeg', data: VIRTUAL_B64 }]);
    check('D4-4 둘 다 OFF 표준 문서 → off true · states [unverified]', info.off === true && info.states[0] === 'unverified', JSON.stringify({ off: info.off, states: info.states }));
  }
}

section('D5) js/jsa-p45.js 영상 — maskDataUrl 실제 연결 · 부분 ON/설정 변경·수동 편집 미확인');
{
  const mkVideoEnv = (confirmAnswer) => {
    const env = makeP45Env(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer });
    useRedact(env, RP.R);
    return env;
  };
  {
    RP.reset(true, true);
    const env = mkVideoEnv(true);
    const f = vframe(1);
    await env.T.maskFramePeople(f);
    check('D5-1 양쪽 ON 0검출 영상 프레임 → maskState ok · 정책 서명 기록',
      f.maskState === 'ok' && f.maskSig === sigNow(), 'maskState=' + f.maskState + ' maskSig=' + f.maskSig);
    env.T.V.frames = [f]; env.T.V.sourceEpoch = 0; env.T.V.busy = false; env.T.V.analyzing = false;
    await env.T.runVideoAnalyze();
    const msg = env.confirmMsgs.join('\n');
    check('D5-2 양쪽 ON 프레임 영상 analyze → 「확인 1장 / 미확인 0장」 · 동의 시 1건 전송',
      /자동 가림 확인 1장 \/ 미확인 0장/.test(msg) && env.calls.length === 1, 'calls=' + env.calls.length);
  }
  {
    RP.reset(true, false);
    const env = mkVideoEnv(false);
    const f = vframe(2);
    await env.T.maskFramePeople(f);
    check('D5-3 얼굴 ON/글자 OFF 영상 프레임 → maskState unverified', f.maskState === 'unverified', 'maskState=' + f.maskState);
    env.T.V.frames = [f]; env.T.V.sourceEpoch = 0; env.T.V.busy = false; env.T.V.analyzing = false;
    await env.T.runVideoAnalyze();
    const msg = env.confirmMsgs.join('\n');
    check('D5-4 부분 ON 프레임 영상 analyze → 「미확인 1장」 · 취소 시 fetch 0',
      /자동 가림 확인 0장 \/ 미확인 1장/.test(msg) && env.calls.length === 0, msg.replace(/\n/g, ' / ').slice(150, 250));
  }
  {
    RP.reset(true, true);
    const env = mkVideoEnv(false);
    const f = vframe(3);
    await env.T.maskFramePeople(f);
    RP.R.set({ person: true, text: false });   /* 가림 뒤 설정 변경 */
    env.T.V.frames = [f]; env.T.V.sourceEpoch = 0; env.T.V.busy = false; env.T.V.analyzing = false;
    await env.T.runVideoAnalyze();
    const msg = env.confirmMsgs.join('\n');
    check('D5-5 프레임 가림 뒤 설정 변경 → 옛 ok 상속 금지 · 「미확인 1장」 · 취소 시 fetch 0',
      /자동 가림 확인 0장 \/ 미확인 1장/.test(msg) && env.calls.length === 0,
      'maskSig=' + f.maskSig + ' now=' + sigNow() + ' msg=' + msg.replace(/\n/g, ' / ').slice(150, 250));
  }
  {
    RP.reset(true, true);
    const env = mkVideoEnv(false);
    const f = vframe(4, { maskState: 'unverified' });
    env.T.V.frames = [f]; env.T.V.sourceEpoch = 0; env.T.V.busy = false; env.T.V.analyzing = false;
    const origOpen = RP.R.openEditor;
    RP.R.openEditor = async function (opts) {
      await opts.onSave({ dataUrl: DATA_URL, b64: VIRTUAL_B64, w: 100, h: 100, regions: [{ x: 1, y: 1, w: 6, h: 6 }] });
    };
    if (typeof env.T.openFrameRedactor === 'function') env.T.openFrameRedactor(0);
    await tick();
    check('D5-6 수동 프레임 편집 저장 → 자동 가림 확인(ok) 아님(manual) · 저장 시점 정책 서명 기록', f.maskState === 'manual' && f.maskSig === RP_SIG,
      'maskState=' + f.maskState + ' maskSig=' + f.maskSig);
    RP.R.set({ person: true, text: false });
    await env.T.runVideoAnalyze();
    const msg = env.confirmMsgs.join('\n');
    check('D5-7 수동 편집 프레임도 설정 변경 뒤 옛 ok 상속 금지 · 「미확인 1장」 · 취소 시 fetch 0',
      /자동 가림 확인 0장 \/ 미확인 1장/.test(msg) && env.calls.length === 0, msg.replace(/\n/g, ' / ').slice(150, 250));
    RP.R.openEditor = origOpen;
  }
}

/* ------------------------------ 정리 ------------------------------ */
console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
console.log('==============================================');
if (failures.length) console.log('실패 목록:\n - ' + failures.join('\n - '));
process.exit(failed ? 1 : 0);
