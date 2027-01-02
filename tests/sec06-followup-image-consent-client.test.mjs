/**
 * SEC-06 FOLLOW-UP — 이미지 전송 직전 확인(동의·가림 확인) 관문 · 프런트 VM 테스트 (오프라인)
 *
 *   node tests/sec06-followup-image-consent-client.test.mjs
 *
 * 대상: js/jsa.js (단건 analyze·사진별 일괄·runUpgrade) · js/jsa-p45.js (영상 프레임)
 *       · js/jsa-eval.js (회사 표준 문서 이미지)
 * 방법: 실제 소스를 vm 안에서 그대로 실행하고 DOM·fetch·confirm 만 가짜로 둔다.
 *       실제 네트워크·브라우저·DB·AI 호출 없음. 사진·영상 프레임·문서 이미지는 전부 가상 base64.
 *
 * 계약(수정 후 기대값):
 *   - 이미지가 있는 전송은 전송 직전 확인 창(confirm)에서 동의한 경우에만 요청에 싣는다.
 *     취소하면 fetch 0건 · 이미지 전송 없음(보류).
 *   - 확인 창에는 전송 이미지 수·전송처(Gemini/Groq/OpenRouter/BYOK)·원본 영상·소리 미전송·
 *     가림 미확인 장수·자동 가림 한계가 적힌다.
 *   - 동의한 요청에는 본문 imageConsent = { v:1, acknowledged:true, maskReviewed:true, images:<수> } 가 실린다.
 *   - 텍스트만 있는 요청·textOnly 대체 요청은 확인 창 없이도 동작하고 imageConsent 를 싣지 않는다.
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
const JSA_HOOK = '\n  window.__sec06fu = { state: state, analyze: analyze, runUpgrade: runUpgrade, batchGenerateAll: batchGenerateAll, ' +
  'imageSendStats: (typeof imageSendStats === "function") ? imageSendStats : null, ' +
  'confirmImageSend: (typeof confirmImageSend === "function") ? confirmImageSend : null, ' +
  'imageConsentOf: (typeof imageConsentOf === "function") ? imageConsentOf : null };\n})();\n';
const JSA_SRC = JSA_RAW.replace(/\}\)\(\);\s*$/, JSA_HOOK);
if (JSA_SRC === JSA_RAW) { console.error('jsa.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

const EVAL_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa-eval.js'), 'utf8');
const EVAL_HOOK = '\n  window.__sec06fuEval = { analyzeStandard: analyzeStandard, state: st };\n})();\n';
const EVAL_SRC = EVAL_RAW.replace(/\}\)\(\);\s*$/, EVAL_HOOK);
if (EVAL_SRC === EVAL_RAW) { console.error('jsa-eval.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

const P45_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa-p45.js'), 'utf8');
const P45_HOOK = '\n  window.__sec06fuP45 = { runVideoAnalyze: runVideoAnalyze, V: V };\n})();\n';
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
const VIRTUAL_B64 = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=';  /* 가상 바이트(실사진 아님) */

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
  const window = {
    innerWidth: 1440,
    location: { search: '', href: 'https://hse.example/jsa.html' },
    localStorage, sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm(msg) { confirmMsgs.push(String(msg || '')); return typeof confirmAnswer === 'function' ? confirmAnswer(String(msg || '')) : confirmAnswer; },
    alert() {}, console,
    fetch: fetchStub,
    HSELibs: { load() { return Promise.resolve(false); } },
    supabase: { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null }, error: null }) } }) },
    CustomEvent: class { constructor(t) { this.type = t; } },
    print() { window.__printCount = (window.__printCount || 0) + 1; },
    JSARedact: {
      isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {},
      maskPolicySig() { return 'ft'; },
      maskMeta(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
      maskMetaForSend(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
      maskText(t) { return { text: t, hits: {}, total: 0 }; },
      maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; },
      maskDocDataUrl: async (d) => ({ dataUrl: d, b64: VIRTUAL_B64, w: 100, h: 100, masked: true, count: 1, regions: [], faces: 0, text: 1, keptCount: 0, unverified: false, error: '' }),
      restoreDeep(v) { return v; }, init() {}
    }
  };
  window.window = window;
  window.HSEBYOK = { analysisAllowed: () => true, state: () => ({ blocked: false, route: 'free', hasKey: false, provider: '', fallbackToServer: false }), payload: () => ({ aiRoute: 'free' }) };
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
  const T = window.__sec06fu;
  T.state.accountUid = ''; T.state.authState = 'guest';
  const el = (id) => document.getElementById(id);
  return { JSA, T, els, el, calls, window, localStorage, confirmMsgs, setConfirm(v) { confirmAnswer = v; } };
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
  const window = {
    location: { search: '', href: 'https://hse.example/jsa.html' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm(msg) { confirmMsgs.push(String(msg || '')); return typeof confirmAnswer === 'function' ? confirmAnswer(String(msg || '')) : confirmAnswer; },
    alert() {}, console,
    fetch: fetchStub, CustomEvent: class { constructor(t) { this.type = t; } },
    HSEDocExtract: { extract: async () => ({ text: opts.text || '가상 표준 문서 본문입니다. 빈도와 강도, 위험도 등급 기준이 표로 적혀 있습니다. 작업 전 점검 항목을 정리합니다.', images: opts.images || [] }) },
    HSEDocText: { extract: async () => ({ text: opts.text || '' }) },
    JSARedact: {
      isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {},
      maskText(t) { return { text: t, hits: {}, total: 0 }; },
      maskMeta(m) { return { meta: m, hits: {}, total: 0, map: {} }; },
      maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; },
      maskDataUrl: async (d) => ({ dataUrl: d, b64: VIRTUAL_B64, w: 100, h: 100, masked: false, error: '', keptCount: 0 }),
      maskDocDataUrl: async (d) => ({ dataUrl: d, b64: VIRTUAL_B64, w: 100, h: 100, masked: true, count: 1, regions: [], faces: 0, text: 0, keptCount: 0, unverified: false, error: '' })
    }
  };
  window.window = window;
  window.HSEBYOK = { analysisAllowed: () => true, state: () => ({ blocked: false, route: 'free', hasKey: false, provider: '', fallbackToServer: false }), payload: () => ({ aiRoute: 'free' }) };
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
  return { EV: window.JSAEval, T: window.__sec06fuEval, el: (id) => document.getElementById(id), calls, confirmMsgs, setConfirm(v) { confirmAnswer = v; } };
}

/* ------------------------------ jsa-p45 VM 환경 ------------------------------ */
function makeP45Env(fetchImpl) {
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
  let confirmAnswer = true;
  const JSA = {
    state: { docEpoch: 0, detailLevel: 'simple', analyzing: false, busy: false, doc: null, edited: false, docs: [], view: 'new', dirty: false },
    mediaBudget: () => ({ ok: true, count: 3 }),
    readForm: () => ({ taskName: '가상 영상 작업', process: '가상 공정', taskSummary: '', permit: '', equipment: '', site: '', dept: '', owner: '' }),
    setView() {}, readFormRaw: null,
    p45: { applyExternal() {} }
  };
  const window = {
    innerWidth: 1440,
    location: { search: '', hash: '', href: 'https://hse.example/jsa.html' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm(msg) { confirmMsgs.push(String(msg || '')); return confirmAnswer; },
    alert() {}, console,
    fetch: fetchStub,
    JSA, history: { replaceState() {} },
    CustomEvent: class { constructor(t) { this.type = t; } },
    HSEAuth: { authHeaders: () => ({}) },
    HSEBYOK: { analysisAllowed: () => true, state: () => ({ blocked: false, route: 'free', hasKey: false, provider: '', fallbackToServer: false }), payload: () => ({ aiRoute: 'free' }) },
    JSARedact: {
      isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {},
      maskPolicySig() { return 'ft'; },
      maskMeta(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
      maskText(t) { return { text: t, hits: {}, total: 0 }; },
      maskDataUrl: async (d) => ({ dataUrl: d, b64: VIRTUAL_B64, w: 100, h: 100, masked: true, regions: [{ x: 1, y: 1, w: 2, h: 2 }], faces: 1, text: 0, error: '' })
    }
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
  return { P45: window.JSAP45, T: window.__sec06fuP45, el: (id) => document.getElementById(id), calls, confirmMsgs, setConfirm(v) { confirmAnswer = v; } };
}

console.log('\n============================================================');
console.log(' SEC-06 FOLLOW-UP 프런트 — 이미지 전송 직전 확인 관문 (vm, 오프라인)');
console.log('============================================================');

/* ================================================================ 1. 단건 JSA analyze */
section('1) js/jsa.js analyze — 사진 전송 직전 확인 · 취소 시 보류 · 동의 시 imageConsent');
{
  /* 1-1 취소 → 요청 0건 */
  const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: false });
  const { JSA, T, el, calls, confirmMsgs } = env;
  T.state.batch.mode = 'single'; T.state.photos = [photo('virtual-scene.jpg')];
  el('fTaskName').value = '가상 컨베이어 청소'; el('fDocNo').value = 'HSE-JSA-2027-031';
  await JSA.analyze();
  check('1-1 이미지 전송 취소(confirm=false) → fetch 0건 · 전송 없음', calls.length === 0, 'calls=' + calls.length);
  check('1-2 취소 안내에 「취소」·「전송하지 않았」 표시', /취소/.test(String(el('analyzeStatus').innerHTML)) && /전송하지 않았/.test(String(el('analyzeStatus').innerHTML)), String(el('analyzeStatus').innerHTML).slice(0, 120));
  const m1 = confirmMsgs.join('\n');
  check('1-3 확인 창에 이미지 장수·전송처·원본 영상/소리 미전송·가림 한계가 적힘',
    /이미지 1장/.test(m1) && /Gemini/.test(m1) && /Groq/.test(m1) && /OpenRouter/.test(m1) && /원본 영상/.test(m1) && /소리/.test(m1) && /가림.*보장하지 않|보장하지 않/.test(m1), m1.replace(/\n/g, ' / ').slice(0, 220));
  check('1-4 확인 창은 이미지 전송 직전 1회만 열림', confirmMsgs.length === 1, 'n=' + confirmMsgs.length);

  /* 1-5 동의 → 요청 1건 + imageConsent */
  const env2 = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: true });
  const { JSA: JSA2, T: T2, el: el2, calls: calls2, confirmMsgs: cm2 } = env2;
  T2.state.batch.mode = 'single'; T2.state.photos = [photo('virtual-scene.jpg')];
  el2('fTaskName').value = '가상 컨베이어 청소'; el2('fDocNo').value = 'HSE-JSA-2027-032';
  await JSA2.analyze();
  const b2 = calls2[0] && calls2[0].body;
  check('1-5 동의(confirm=true) → 요청 1건 · photos 1장', calls2.length === 1 && Array.isArray(b2.photos) && b2.photos.length === 1, 'calls=' + calls2.length);
  check('1-6 요청 본문 imageConsent = {v:1, acknowledged:true, maskReviewed:true, images:1}',
    !!(b2 && b2.imageConsent) && b2.imageConsent.v === 1 && b2.imageConsent.acknowledged === true && b2.imageConsent.maskReviewed === true && b2.imageConsent.images === 1, JSON.stringify(b2 && b2.imageConsent));
  check('1-7 동의 시 확인 창 1회', cm2.length === 1, 'n=' + cm2.length);

  /* 1-8 가림 미확인 사진 → 확인 창에 미확인 경고 + 취소 시 요청 0 */
  const env3 = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: false });
  const { JSA: JSA3, T: T3, el: el3, calls: calls3, confirmMsgs: cm3 } = env3;
  T3.state.batch.mode = 'single'; T3.state.photos = [photo('virtual-scene.jpg', { maskState: 'unverified', maskGate: '자동 가림 일부 미확인' })];
  el3('fTaskName').value = '가상 컨베이어 청소'; el3('fDocNo').value = 'HSE-JSA-2027-033';
  await JSA3.analyze();
  const m3 = cm3.join('\n');
  check('1-8 가림 미확인 1장 → 확인 창에 「미확인 1장」·「직접 확인」 경고', /미확인 1장/.test(m3) && /직접 확인/.test(m3), m3.replace(/\n/g, ' / ').slice(0, 200));
  check('1-9 가림 미확인 + 취소 → fetch 0건(보내지 않음)', calls3.length === 0, 'calls=' + calls3.length);

  /* 1-10 텍스트만 → 확인 창 없이 요청 · imageConsent 없음 */
  const env4 = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: false });
  const { JSA: JSA4, T: T4, el: el4, calls: calls4, confirmMsgs: cm4 } = env4;
  T4.state.batch.mode = 'single'; T4.state.photos = [];
  el4('fTaskName').value = '가상 텍스트 작업'; el4('fDocNo').value = 'HSE-JSA-2027-034';
  await JSA4.analyze();
  const b4 = calls4[0] && calls4[0].body;
  check('1-10 사진 0장 → 확인 창 0회 · 요청 1건 · photos []', cm4.length === 0 && calls4.length === 1 && b4.photos.length === 0, 'confirm=' + cm4.length + ' calls=' + calls4.length);
  check('1-11 사진 0장 → imageConsent 없음', !(b4 && Object.prototype.hasOwnProperty.call(b4, 'imageConsent') && b4.imageConsent !== undefined), JSON.stringify(b4 && b4.imageConsent));

  /* 1-12 textOnly 대체(사진 보유 상태) → 확인 창 없이 텍스트만 전송 */
  const env5 = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: false });
  const { JSA: JSA5, T: T5, el: el5, calls: calls5, confirmMsgs: cm5 } = env5;
  T5.state.batch.mode = 'single'; T5.state.photos = [photo('virtual-scene.jpg')];
  el5('fTaskName').value = '가상 텍스트 대체'; el5('fDocNo').value = 'HSE-JSA-2027-035';
  JSA5.retryTextOnly();
  await new Promise((r) => setTimeout(r, 30));
  const b5 = calls5[0] && calls5[0].body;
  check('1-12 retryTextOnly(사진 제외) → 확인 창 0회 · photos [] 로 1건 전송', cm5.length === 0 && calls5.length === 1 && b5.photos.length === 0, 'confirm=' + cm5.length + ' calls=' + calls5.length);

  /* 1-13 사진 2장(정상 1 + 미확인 1) → 확인 창 미확인 1장 · 동의 시 images:2 */
  const env6 = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: true });
  const { JSA: JSA6, T: T6, el: el6, calls: calls6, confirmMsgs: cm6 } = env6;
  T6.state.batch.mode = 'single';
  T6.state.photos = [photo('virtual-scene.jpg'), photo('virtual-scene-2.jpg', { maskState: 'unverified', maskGate: '자동 가림 실패' })];
  el6('fTaskName').value = '가상 사진 2장'; el6('fDocNo').value = 'HSE-JSA-2027-036';
  await JSA6.analyze();
  const b6 = calls6[0] && calls6[0].body;
  check('1-13 사진 2장(미확인 1) → 확인 창에 미확인 1장 · 동의 시 imageConsent.images=2',
    /미확인 1장/.test(cm6.join('\n')) && calls6.length === 1 && b6.photos.length === 2 && b6.imageConsent && b6.imageConsent.images === 2, JSON.stringify(b6 && b6.imageConsent));
}

/* ================================================================ 2. 사진별 일괄 */
section('2) js/jsa.js 사진별 일괄(perPhoto) — 사진 전송 전 확인 1회 · 동의 시 각 요청에 imageConsent');
{
  const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: false });
  const { JSA, T, el, calls, confirmMsgs } = env;
  T.state.batch.mode = 'perPhoto';
  T.state.photos = [photo('virtual-scene.jpg'), photo('virtual-scene-2.jpg')];
  el('fTaskName').value = '가상 컨베이어 청소'; el('fDocNo').value = 'HSE-JSA-2027-041';
  await JSA.analyze();
  check('2-1 일괄 취소 → 개별 요청 0건', calls.length === 0, 'calls=' + calls.length);
  check('2-2 확인 창 1회 · 이미지 2장 안내', confirmMsgs.length === 1 && /이미지 2장/.test(confirmMsgs.join('\n')), 'n=' + confirmMsgs.length);

  const env2 = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }), { confirmAnswer: true });
  const { JSA: JSA2, T: T2, el: el2, calls: calls2, confirmMsgs: cm2 } = env2;
  T2.state.batch.mode = 'perPhoto';
  T2.state.photos = [photo('virtual-scene.jpg'), photo('virtual-scene-2.jpg')];
  el2('fTaskName').value = '가상 컨베이어 청소'; el2('fDocNo').value = 'HSE-JSA-2027-042';
  await JSA2.analyze();
  check('2-3 일괄 동의 → 사진별 요청 2건 · 각 요청 photos 1장 + imageConsent.images=1',
    calls2.length === 2 && calls2.every((c) => c.body.photos.length === 1 && c.body.imageConsent && c.body.imageConsent.v === 1 && c.body.imageConsent.images === 1), 'calls=' + calls2.length + ' ' + JSON.stringify(calls2.map((c) => c.body && c.body.imageConsent)));
  check('2-4 일괄 확인 창 1회', cm2.length === 1, 'n=' + cm2.length);
}

/* ================================================================ 3. 기존 문서 업그레이드 */
section('3) js/jsa.js runUpgrade — 문서 이미지·현장 사진 전송 직전 확인 · 취소 시 보류');
{
  const env = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: UPGRADE_GOOD, model: 'stub', ms: 9, detailLevel: 'simple', usage: { docImages: 1, photos: 0 } } }), { confirmAnswer: false });
  const { T, el, calls, confirmMsgs } = env;
  T.state.upDocImages = [docImg()]; T.state.upPhotos = []; T.state.upFiles = [];
  el('upgPaste').value = UPGRADE_TEXT; el('fTaskName').value = '가상 기존 문서';
  await T.runUpgrade();
  check('3-1 업그레이드 취소(confirm=false) → fetch 0건 · 문서 이미지 전송 없음', calls.length === 0, 'calls=' + calls.length);
  const mu = confirmMsgs.join('\n');
  check('3-2 업그레이드 확인 창에 문서 이미지 1장·전송처·전송 동의 문구', /1장/.test(mu) && /Gemini/.test(mu) && /동의/.test(mu), mu.replace(/\n/g, ' / ').slice(0, 200));
  check('3-3 취소 안내에 「취소」·「전송하지 않았」', /취소/.test(String(el('upgStatus').innerHTML)) && /전송하지 않았/.test(String(el('upgStatus').innerHTML)), String(el('upgStatus').innerHTML).slice(0, 140));

  const env2 = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: UPGRADE_GOOD, model: 'stub', ms: 9, detailLevel: 'simple', usage: { docImages: 1, photos: 0 } } }), { confirmAnswer: true });
  const { T: T2, el: el2, calls: calls2 } = env2;
  T2.state.upDocImages = [docImg()]; T2.state.upPhotos = []; T2.state.upFiles = [];
  el2('upgPaste').value = UPGRADE_TEXT; el2('fTaskName').value = '가상 기존 문서';
  await T2.runUpgrade();
  const bu = calls2[0] && calls2[0].body;
  check('3-4 업그레이드 동의 → 요청 1건 · docImages 1장 · imageConsent.images=1',
    calls2.length === 1 && Array.isArray(bu.docImages) && bu.docImages.length === 1 && bu.imageConsent && bu.imageConsent.v === 1 && bu.imageConsent.images === 1, 'calls=' + calls2.length + ' ' + JSON.stringify(bu && bu.imageConsent));

  /* 문서 이미지 + 현장 사진 = 2장 → 동의 개수 2 */
  const env3 = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: UPGRADE_GOOD, model: 'stub', ms: 9, detailLevel: 'simple', usage: { docImages: 1, photos: 1 } } }), { confirmAnswer: true });
  const { T: T3, el: el3, calls: calls3, confirmMsgs: cm3 } = env3;
  T3.state.upDocImages = [docImg()]; T3.state.upPhotos = [photo('virtual-site.jpg')]; T3.state.upFiles = [];
  el3('upgPaste').value = UPGRADE_TEXT; el3('fTaskName').value = '가상 기존 문서';
  await T3.runUpgrade();
  const bu3 = calls3[0] && calls3[0].body;
  check('3-5 문서1+현장1 → 확인 창 이미지 2장 · imageConsent.images=2',
    /2장/.test(cm3.join('\n')) && calls3.length === 1 && bu3.imageConsent && bu3.imageConsent.images === 2, JSON.stringify(bu3 && bu3.imageConsent));

  /* 텍스트만 업그레이드 → 확인 창 없이 전송 · imageConsent 없음 */
  const env4 = makeJsaEnv(async () => ({ status: 200, body: { ok: true, result: UPGRADE_GOOD, model: 'stub', ms: 9, detailLevel: 'simple', usage: { docImages: 0, photos: 0 } } }), { confirmAnswer: false });
  const { T: T4, el: el4, calls: calls4, confirmMsgs: cm4 } = env4;
  T4.state.upDocImages = []; T4.state.upPhotos = []; T4.state.upFiles = [];
  el4('upgPaste').value = UPGRADE_TEXT; el4('fTaskName').value = '가상 텍스트 문서';
  await T4.runUpgrade();
  const bu4 = calls4[0] && calls4[0].body;
  check('3-6 텍스트만 업그레이드 → 확인 창 0회 · 요청 1건 · imageConsent 없음',
    cm4.length === 0 && calls4.length === 1 && !(bu4 && bu4.imageConsent), 'confirm=' + cm4.length + ' calls=' + calls4.length);
}

/* ================================================================ 4. 영상 프레임 (jsa-p45) */
section('4) js/jsa-p45.js 영상 프레임 — 전송 직전 확인 · 취소 시 보류 · 동의 시 imageConsent');
{
  const frame = (i) => ({ b64: VIRTUAL_B64, ts: '00:0' + i, t: i, w: 100, h: 100, kb: 1, thumb: 'data:image/jpeg;base64,' + VIRTUAL_B64, regions: [], masked: true, maskState: 'ok', maskSig: 'ft' });
  const env = makeP45Env(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }));
  const { P45, T, el, calls, confirmMsgs, setConfirm } = env;
  T.V.frames = [frame(1), frame(3), frame(5)]; T.V.sourceEpoch = 0; T.V.busy = false; T.V.analyzing = false;
  setConfirm(false);
  await T.runVideoAnalyze();
  check('4-1 영상 프레임 전송 취소 → fetch 0건', calls.length === 0, 'calls=' + calls.length);
  const mp = confirmMsgs.join('\n');
  check('4-2 영상 확인 창에 프레임 3장·원본 영상/소리 미전송·전송처', /3장/.test(mp) && /원본 영상/.test(mp) && /소리/.test(mp) && /Gemini/.test(mp), mp.replace(/\n/g, ' / ').slice(0, 200));
  check('4-3 취소 안내 표시', /취소/.test(String(el('vAnalyzeStatus').innerHTML)) && /전송하지 않았/.test(String(el('vAnalyzeStatus').innerHTML)), String(el('vAnalyzeStatus').innerHTML).slice(0, 140));

  const env2 = makeP45Env(async () => ({ status: 200, body: { ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' } }));
  const { T: T2, el: el2, calls: calls2, setConfirm: setConfirm2 } = env2;
  T2.V.frames = [frame(1), frame(3), frame(5)]; T2.V.sourceEpoch = 0; T2.V.busy = false; T2.V.analyzing = false;
  setConfirm2(true);
  await T2.runVideoAnalyze();
  const bv = calls2[0] && calls2[0].body;
  check('4-4 영상 동의 → 요청 1건 · photos 3장(프레임) · sourceType video · imageConsent.images=3',
    calls2.length === 1 && bv.photos.length === 3 && bv.sourceType === 'video' && bv.imageConsent && bv.imageConsent.v === 1 && bv.imageConsent.images === 3, 'calls=' + calls2.length + ' ' + JSON.stringify(bv && bv.imageConsent));
  check('4-5 요청 본문에 영상/오디오 데이터 없음(프레임 이미지만)', !/video\/|audio\//i.test(calls2[0].bodyText) && bv.photos.every((p) => p.mimeType === 'image/jpeg'));
}

/* ================================================================ 5. 표준 문서 (jsa-eval) */
section('5) js/jsa-eval.js 회사 표준 문서 이미지 — 전송 직전 확인 · 취소 시 보류 · 동의 시 imageConsent');
{
  const env = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: [{ mimeType: 'image/jpeg', b64: VIRTUAL_B64 }], confirmAnswer: false });
  const file = { name: 'virtual-standard.pdf' };
  await env.T.analyzeStandard(file);
  check('5-1 표준 문서 이미지 전송 취소 → fetch 0건', env.calls.length === 0, 'calls=' + env.calls.length);
  check('5-2 확인 창에 이미지 1장·전송처·동의 문구', /1장/.test(env.confirmMsgs.join('\n')) && /Gemini/.test(env.confirmMsgs.join('\n')) && /동의/.test(env.confirmMsgs.join('\n')), env.confirmMsgs.join(' / ').slice(0, 200));

  const env2 = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: [{ mimeType: 'image/jpeg', b64: VIRTUAL_B64 }], confirmAnswer: true });
  await env2.T.analyzeStandard(file);
  const be = env2.calls[0] && env2.calls[0].body;
  check('5-3 표준 문서 동의 → 요청 1건 · images 1장 · imageConsent.images=1',
    env2.calls.length === 1 && be.images.length === 1 && be.imageConsent && be.imageConsent.v === 1 && be.imageConsent.images === 1, 'calls=' + env2.calls.length + ' ' + JSON.stringify(be && be.imageConsent));

  /* 텍스트만 → 확인 창 없이 전송 */
  const env3 = makeEvalEnv(async () => ({ status: 200, body: { ok: true, ...STANDARD_GOOD } }), { images: [], confirmAnswer: false });
  await env3.T.analyzeStandard(file);
  const be3 = env3.calls[0] && env3.calls[0].body;
  check('5-4 표준 문서 텍스트만 → 확인 창 0회 · 요청 1건 · imageConsent 없음', env3.confirmMsgs.length === 0 && env3.calls.length === 1 && !(be3 && be3.imageConsent), 'confirm=' + env3.confirmMsgs.length + ' calls=' + env3.calls.length);
}

/* ------------------------------ 정리 ------------------------------ */
console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
console.log('==============================================');
if (failures.length) console.log('실패 목록:\n - ' + failures.join('\n - '));
process.exit(failed ? 1 : 0);
