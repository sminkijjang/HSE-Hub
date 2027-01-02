/**
 * SEC-06 FOLLOW-UP R4 — 수동 가림 저장 ≠ 자동 가림 확인 · 서명 없는 legacy 'ok' 차단 (오프라인 vm)
 *
 *   node tests/sec06-followup-r4-manual-legacy.test.mjs
 *
 * 대상: 실제 js/jsa.js (openPhotoRedactor · sendImageStateOf · imageSendStats · confirmImageSend)
 *       실제 js/jsa-p45.js (openFrameRedactor · p45FrameStateOf · runVideoAnalyze)
 * 방법: 실제 소스를 vm 안에서 실행. DOM·이미지·fetch·confirm 만 결정적 가짜.
 *       실제 사진·영상·네트워크·AI·DB·키·비용 0 (가상 base64 문자열만 사용).
 *
 * 계약(수정 후 기대값 — 릴리 R3 수용 코멘트의 남은 수동 경로 4건):
 *  1) 사진 수동 저장(openPhotoRedactor onSave, regions=[] 포함) → 'ok'(자동 가림 확인) 아님.
 *  2) 영상 프레임 수동 저장(openFrameRedactor onSave, regions=[]) → 'ok' 아님.
 *  3) 사진 legacy {maskState:'ok'} (maskSig 없음) → sendImageStateOf 'unverified'.
 *  4) 영상 legacy {maskState:'ok'} (maskSig 없음) → p45FrameStateOf 'unverified'.
 *  + 서명 불일치·현재 서명 불가·자동 정상(양쪽 스캔 done + 서명 일치) 대조,
 *    A안 유지(미확인 경고 뒤 명시 동의 시 전송·취소 시 0건).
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

const TYPEOF = (n) => '(typeof ' + n + " === 'function' ? " + n + ' : null)';

const JSA_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
const JSA_HOOK = '\n  window.__r4Jsa = { state: state, ' +
  'maskResultState: ' + TYPEOF('maskResultState') + ', sendImageStateOf: ' + TYPEOF('sendImageStateOf') + ', ' +
  'imageSendStats: ' + TYPEOF('imageSendStats') + ', imageSendSnapshot: ' + TYPEOF('imageSendSnapshot') + ', ' +
  'confirmImageSend: ' + TYPEOF('confirmImageSend') + ', openPhotoRedactor: ' + TYPEOF('openPhotoRedactor') + ', ' +
  'maskPhotoForSend: ' + TYPEOF('maskPhotoForSend') + ' };\n})();\n';
const JSA_SRC = JSA_RAW.replace(/\}\)\(\);\s*$/, JSA_HOOK);
if (JSA_SRC === JSA_RAW) { console.error('jsa.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

const P45_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa-p45.js'), 'utf8');
const P45_HOOK = '\n  window.__r4P45 = { V: V, ' +
  'p45MaskStateOf: ' + TYPEOF('p45MaskStateOf') + ', p45FrameStateOf: ' + TYPEOF('p45FrameStateOf') + ', ' +
  'p45FrameSnapshot: ' + TYPEOF('p45FrameSnapshot') + ', openFrameRedactor: ' + TYPEOF('openFrameRedactor') + ', ' +
  'runVideoAnalyze: ' + TYPEOF('runVideoAnalyze') + ', maskFramePeople: ' + TYPEOF('maskFramePeople') + ' };\n})();\n';
const P45_SRC = P45_RAW.replace(/\}\)\(\);\s*$/, P45_HOOK);
if (P45_SRC === P45_RAW) { console.error('jsa-p45.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

const VIRTUAL_B64 = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=';
const DATA_URL = 'data:image/jpeg;base64,' + VIRTUAL_B64;
const SIG_NOW = 'ft';
const ANALYZE_PHOTO = {
  summary: '가상 사진 기반 작업개요', flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: '가상 확인', hazard: '전도', measure: '정리정돈', evidence: 'virtual.jpg' }] },
    { phase: '2. 작업시', rows: [{ task: '가상 본작업', hazard: '협착', measure: '방호덮개', evidence: 'virtual.jpg' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '가상 정리', hazard: '재가동', measure: '확인 후 재가동', evidence: 'virtual.jpg' }] }
  ],
  observed: ['가상 관찰'], needCheck: ['가상 확인'], ppe: ['안전모'], tools: ['렌치']
};
const tick = () => new Promise((r) => setTimeout(r, 20));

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
const byokApi = () => ({
  analysisAllowed: () => true,
  state: () => ({ blocked: false, route: 'free', hasKey: false, provider: '', fallbackToServer: false }),
  payload: () => ({ aiRoute: 'free' })
});

/* ------------------------------ jsa.js VM 환경 ------------------------------ */
function makeJsaEnv(opts = {}) {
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
    let parsed = null; try { parsed = JSON.parse(String((o && o.body) || '')); } catch (e) { /* ignore */ }
    calls.push({ url: String(url), body: parsed });
    return { status: 200, ok: true, headers: { get() { return ''; } }, json: async () => ({ ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' }), text: async () => '{}' };
  };
  const confirmMsgs = [];
  let confirmAnswer = opts.confirmAnswer === undefined ? true : opts.confirmAnswer;
  const red = {
    sig: opts.sig === undefined ? SIG_NOW : opts.sig,
    openEditor: null,
    isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {},
    maskPolicySig() { return this.sig; },
    maskMeta(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
    maskMetaForSend(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
    maskText(t) { return { text: t, hits: {}, total: 0 }; },
    maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; },
    restoreDeep(v) { return v; }, init() {}
  };
  const window = {
    innerWidth: 1440,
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
    alert() {}, console, fetch: fetchStub,
    HSELibs: { load() { return Promise.resolve(false); } },
    supabase: { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null }, error: null }) } }) },
    CustomEvent: class { constructor(t) { this.type = t; } },
    print() {}, JSARedact: red
  };
  window.window = window;
  window.HSEBYOK = byokApi();
  const sandbox = {
    window, HSEBYOK: window.HSEBYOK, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchStub, URLSearchParams, CustomEvent: window.CustomEvent, JSARedact: red,
    navigator: window.navigator, location: window.location, localStorage: window.localStorage,
    performance: { now: () => Date.now() }, alert() {}, confirm(msg) { return window.confirm(msg); }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(JSA_SRC, sandbox, { filename: 'jsa.js' });
  const T = window.__r4Jsa;
  T.state.accountUid = ''; T.state.authState = 'guest';
  return { JSA: window.JSA, T, el: (id) => document.getElementById(id), calls, window, confirmMsgs, red, setConfirm(v) { confirmAnswer = v; } };
}

/* ------------------------------ jsa-p45.js VM 환경 ------------------------------ */
function makeP45Env(opts = {}) {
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
    let parsed = null; try { parsed = JSON.parse(String((o && o.body) || '')); } catch (e) { /* ignore */ }
    calls.push({ url: String(url), body: parsed });
    return { status: 200, ok: true, headers: { get() { return ''; } }, json: async () => ({ ok: true, result: ANALYZE_PHOTO, model: 'stub', ms: 9, detailLevel: 'simple' }), text: async () => '{}' };
  };
  const confirmMsgs = [];
  let confirmAnswer = opts.confirmAnswer === undefined ? true : opts.confirmAnswer;
  const JSA = {
    state: { docEpoch: 0, detailLevel: 'simple', analyzing: false, busy: false, doc: null, edited: false, docs: [], view: 'new', dirty: false },
    mediaBudget: () => ({ ok: true, count: 3 }),
    readForm: () => ({ taskName: '가상 영상 작업', process: '가상 공정', taskSummary: '', permit: '', equipment: '', site: '', dept: '', owner: '' }),
    setView() {}, readFormRaw: null, p45: { applyExternal() {} }
  };
  const red = {
    sig: opts.sig === undefined ? SIG_NOW : opts.sig,
    openEditor: null,
    isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {},
    maskPolicySig() { return this.sig; },
    maskMeta(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
    maskText(t) { return { text: t, hits: {}, total: 0 }; },
    maskDataUrl: async (d) => ({ dataUrl: d, b64: VIRTUAL_B64, w: 100, h: 100, masked: true, regions: [{ x: 1, y: 1, w: 2, h: 2 }], faces: 1, text: 0, error: '', unverified: false, textUnverified: false, engine: 'yunet-worker', textEngine: 'tesseract.js-ko-en', faceScan: 'done', textScan: 'done', policy: SIG_NOW }),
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
      return typeof confirmAnswer === 'function' ? confirmAnswer(String(msg || '')) : confirmAnswer;
    },
    alert() {}, console, fetch: fetchStub, JSA, history: { replaceState() {} },
    CustomEvent: class { constructor(t) { this.type = t; } },
    HSEAuth: { authHeaders: () => ({}) },
    HSEBYOK: { analysisAllowed: () => true, state: () => ({ blocked: false, route: 'free', hasKey: false, provider: '', fallbackToServer: false }), payload: () => ({ aiRoute: 'free' }) },
    JSARedact: red
  };
  window.window = window;
  window.JSAP45 = undefined;
  const sandbox = {
    window, JSA, document, console, setTimeout, clearTimeout, setInterval, clearInterval, JSARedact: red,
    fetch: fetchStub, URLSearchParams, CustomEvent: window.CustomEvent,
    navigator: window.navigator, location: window.location, localStorage: window.localStorage,
    performance: { now: () => Date.now() }, alert() {}, confirm(msg) { return window.confirm(msg); }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(P45_SRC, sandbox, { filename: 'jsa-p45.js' });
  return { P45: window.JSAP45, T: window.__r4P45, el: (id) => document.getElementById(id), calls, window, confirmMsgs, red, setConfirm(v) { confirmAnswer = v; } };
}

const photo = (name, over = {}) => Object.assign({
  name: name || 'virtual.jpg', mimeType: 'image/jpeg', b64: VIRTUAL_B64, dataUrl: DATA_URL,
  w: 100, h: 100, sizeKB: 1, regions: [], masked: true, keptCount: 0, maskGate: '자동 가림 결과', maskState: 'unverified'
}, over);
const vframe = (i, over = {}) => Object.assign({
  b64: VIRTUAL_B64, ts: '00:0' + i, t: i, w: 100, h: 100, kb: 1,
  thumb: DATA_URL, regions: [], masked: false, maskState: 'unverified'
}, over);

console.log('\n============================================================');
console.log(' SEC-06 FOLLOW-UP R4 — 수동 저장 ≠ 자동 가림 확인 · legacy 서명 없는 ok 차단 (vm, 오프라인)');
console.log('============================================================');

/* ================================================================ A. 사진 수동 저장 */
section('A) 사진 openPhotoRedactor 수동 저장 → 자동 가림 확인(ok) 아님 · A안 동의 유지');
{
  const env = makeJsaEnv({ confirmAnswer: false });
  const p = photo('virtual-manual.jpg', { uid: 'p1', id: 'p1', regions: [], masked: false, maskGate: '가림 전 원본', maskState: 'unverified' });
  env.T.state.photos = [p];
  /* 실제 편집기 onSave 콜백 그대로 호출 — 변경 없음(regions=[]) */
  env.red.openEditor = async function (o) { await o.onSave({ dataUrl: DATA_URL, b64: VIRTUAL_B64, w: 100, h: 100, regions: [] }); };
  await env.T.openPhotoRedactor('p1');
  await tick();
  const st = env.T.sendImageStateOf(p);
  check('R4-1 사진 수동 저장(regions=[]) → maskState·전송 상태 모두 ok 아님(manual 또는 unverified)',
    p.maskState !== 'ok' && st !== 'ok' && (p.maskState === 'manual' || p.maskState === 'unverified'),
    'maskState=' + p.maskState + ' state=' + st + ' maskGate=' + p.maskGate);
  const stats = env.T.imageSendStats([p]);
  check('R4-2 수동 저장 사진은 전송 통계에서 미확인 1장', stats.count === 1 && stats.unverified === 1, JSON.stringify(stats));

  /* A안 유지: 확인 창에 미확인 경고, 취소(false)면 보내지 않음 */
  const allowCancel = env.T.confirmImageSend('새 JSA', [p]);
  const msg = env.confirmMsgs.join('\n');
  check('R4-3 확인 창 「자동 가림 확인 0장 / 미확인 1장」·「직접 확인」 경고 · 취소 시 false',
    allowCancel === false && /자동 가림 확인 0장 \/ 미확인 1장/.test(msg) && /직접 확인/.test(msg),
    msg.replace(/\n/g, ' / ').slice(0, 240));
  env.setConfirm(true);
  const allowOk = env.T.confirmImageSend('새 JSA', [p]);
  check('R4-4 경고 뒤 사용자 명시 동의(A안) 시 전송 허용(true)', allowOk === true, 'allow=' + allowOk);

  /* 변경 1곳(regions 1개) 저장도 자동 스캔 증빙 없음 → ok 아님 */
  env.red.openEditor = async function (o) { await o.onSave({ dataUrl: DATA_URL, b64: VIRTUAL_B64, w: 100, h: 100, regions: [{ x: 1, y: 1, w: 5, h: 5 }] }); };
  await env.T.openPhotoRedactor('p1');
  await tick();
  check('R4-5 사진 수동 저장(regions 1곳) 도 ok 아님', p.maskState !== 'ok' && env.T.sendImageStateOf(p) !== 'ok' && p.regions.length === 1,
    'maskState=' + p.maskState + ' state=' + env.T.sendImageStateOf(p) + ' regions=' + p.regions.length);

  /* 수동 저장 뒤 설정 변경(서명 불일치) → 여전히 ok 아님 */
  env.red.sig = 'other-policy';
  check('R4-6 수동 저장 뒤 설정 변경(서명 불일치) → ok 아님(unverified)', env.T.sendImageStateOf(p) === 'unverified',
    'state=' + env.T.sendImageStateOf(p));
}

/* ================================================================ B. 영상 프레임 수동 저장 */
section('B) 영상 openFrameRedactor 수동 저장 → 자동 가림 확인(ok) 아님 · A안 동의 유지');
{
  const env = makeP45Env({ confirmAnswer: false });
  const f = vframe(1, { maskState: 'unverified', masked: false });
  env.T.V.frames = [f]; env.T.V.sourceEpoch = 0; env.T.V.busy = false; env.T.V.analyzing = false;
  env.red.openEditor = async function (o) { await o.onSave({ dataUrl: DATA_URL, b64: VIRTUAL_B64, w: 100, h: 100, regions: [] }); };
  env.T.openFrameRedactor(0);
  await tick();
  const st = env.T.p45FrameStateOf(f);
  check('R4-7 영상 프레임 수동 저장(regions=[]) → maskState·전송 상태 모두 ok 아님(manual 또는 unverified)',
    f.maskState !== 'ok' && st !== 'ok' && (f.maskState === 'manual' || f.maskState === 'unverified'),
    'maskState=' + f.maskState + ' state=' + st);

  env.T.V.frames = [f]; env.T.V.sourceEpoch = 0; env.T.V.busy = false; env.T.V.analyzing = false;
  await env.T.runVideoAnalyze();
  const msg = env.confirmMsgs.join('\n');
  check('R4-8 영상 수동 저장 프레임 → 확인 창 「자동 가림 확인 0장 / 미확인 1장」 · 취소 시 fetch 0',
    /자동 가림 확인 0장 \/ 미확인 1장/.test(msg) && env.calls.length === 0,
    msg.replace(/\n/g, ' / ').slice(150, 280) + ' calls=' + env.calls.length);

  const env2 = makeP45Env({ confirmAnswer: true });
  const f2 = vframe(2, { maskState: 'unverified', masked: false });
  env2.T.V.frames = [f2]; env2.T.V.sourceEpoch = 0; env2.T.V.busy = false; env2.T.V.analyzing = false;
  env2.red.openEditor = async function (o) { await o.onSave({ dataUrl: DATA_URL, b64: VIRTUAL_B64, w: 100, h: 100, regions: [] }); };
  env2.T.openFrameRedactor(0);
  await tick();
  await env2.T.runVideoAnalyze();
  check('R4-9 영상 수동 저장 프레임도 경고 뒤 명시 동의(A안) 시 1건 전송 · imageConsent.images=1',
    env2.calls.length === 1 && env2.calls[0].body && env2.calls[0].body.photos.length === 1 && env2.calls[0].body.imageConsent && env2.calls[0].body.imageConsent.images === 1,
    'calls=' + env2.calls.length);
}

/* ================================================================ C. legacy 서명 없는 ok */
section('C) 서명 없는 구버전 legacy {maskState:\'ok\'} · 서명 불일치 차단 (사진·영상)');
{
  const env = makeJsaEnv({ confirmAnswer: false });
  const legacy = photo('legacy.jpg', { maskState: 'ok' });                       /* maskSig·mask 없음 */
  check('R4-10 사진 legacy {maskState:\'ok\'} 서명 없음 → unverified', env.T.sendImageStateOf(legacy) === 'unverified',
    'state=' + env.T.sendImageStateOf(legacy));

  const legacyMask = photo('legacy-mask.jpg', { maskState: 'ok', mask: { masked: true, faceScan: 'done', textScan: 'done', engine: 'yunet-worker', error: '', unverified: false, textUnverified: false } });
  check('R4-11 사진 legacy ok + mask 결과(정책 서명 없음) → unverified', env.T.sendImageStateOf(legacyMask) === 'unverified',
    'state=' + env.T.sendImageStateOf(legacyMask));

  const mism = photo('mismatch.jpg', { maskState: 'ok', maskSig: 'old-policy', mask: { masked: true, faceScan: 'done', textScan: 'done', engine: 'yunet-worker', error: '', unverified: false, textUnverified: false, policy: 'old-policy' } });
  check('R4-12 사진 서명 불일치(저장 old-policy ≠ 현재 ft) → unverified', env.T.sendImageStateOf(mism) === 'unverified',
    'state=' + env.T.sendImageStateOf(mism));

  const good = photo('auto-ok.jpg', { maskState: 'ok', maskSig: SIG_NOW, mask: { masked: true, faceScan: 'done', textScan: 'done', engine: 'yunet-worker', error: '', unverified: false, textUnverified: false, policy: SIG_NOW } });
  check('R4-13 대조: 양쪽 스캔 done + 현재 서명 일치 자동 가림 → ok 유지', env.T.sendImageStateOf(good) === 'ok',
    'state=' + env.T.sendImageStateOf(good));

  env.red.sig = '';
  check('R4-14 현재 정책 서명을 확인할 수 없으면 ok 승격 금지 → unverified', env.T.sendImageStateOf(good) === 'unverified',
    'state=' + env.T.sendImageStateOf(good));
}
{
  const env = makeP45Env({ confirmAnswer: false });
  const legacy = vframe(1, { maskState: 'ok', masked: true });                  /* maskSig 없음 */
  check('R4-15 영상 legacy {maskState:\'ok\'} 서명 없음 → p45FrameStateOf unverified', env.T.p45FrameStateOf(legacy) === 'unverified',
    'state=' + env.T.p45FrameStateOf(legacy));

  const mism = vframe(2, { maskState: 'ok', maskSig: 'old-policy', masked: true });
  check('R4-16 영상 서명 불일치(저장 old-policy ≠ 현재 ft) → unverified', env.T.p45FrameStateOf(mism) === 'unverified',
    'state=' + env.T.p45FrameStateOf(mism));

  const good = vframe(3, { maskState: 'ok', maskSig: SIG_NOW, masked: true });
  check('R4-17 대조: 영상 자동 가림 ok + 현재 서명 일치 → ok 유지', env.T.p45FrameStateOf(good) === 'ok',
    'state=' + env.T.p45FrameStateOf(good));

  env.red.sig = '';
  check('R4-18 영상 현재 정책 서명을 확인할 수 없으면 ok 승격 금지 → unverified', env.T.p45FrameStateOf(good) === 'unverified',
    'state=' + env.T.p45FrameStateOf(good));
}

/* ------------------------------ 정리 ------------------------------ */
console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
console.log('==============================================');
if (failures.length) console.log('실패 목록:\n - ' + failures.join('\n - '));
process.exit(failed ? 1 : 0);
