/**
 * Issue #34 HSE-EDU-RISK-BYOK-ISOLATION-P0-FIX03 — JSA/RISK AI 호출부 ↔ BYOK analysisAllowed()/blocked() 연결 통합 검증
 *
 *   node tests/fix03-ai-call-guard.mjs [js-dir]
 *
 * 실제 js/byok.js 를 vm 에서 돌려 전환 잠금/인증 실패 상태를 만들고, 그 상태를
 * js/jsa.js · js/jsa-eval.js · js/jsa-p45.js · agent.js 의 실제 소스가
 * 사이트 기본 AI 로 묵시 fallback 하지 않고 명시 차단하는지 확인한다.
 * 외부 네트워크·실제 키·DB·운영 데이터 0 (fetch 는 전부 가짜).
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  makeChecker, tick, makeStorage, makeSession, createContext, runCode, injectBridge
} from './isolation-harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const JS_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(HERE, '..', 'js');
const ROOT = path.dirname(JS_DIR);
function readJs(name) { return fs.readFileSync(path.join(JS_DIR, name), 'utf8'); }
function readRoot(name) { return fs.readFileSync(path.join(ROOT, name), 'utf8'); }

const { out, check, section } = makeChecker();

/* ------------------------------------------------------------ 실제 BYOK 모듈 → 상태 파사드 */
const BYOK_BRIDGE = `
  window.__byok = { gate: gate, payload: payload, state: state, blocked: blocked, analysisAllowed: analysisAllowed, currentOwner: currentOwner,
    refreshSession: refreshSession, resetAccountView: resetAccountView, onAccountChange: onAccountChange };
`;
const BYOK_SRC = injectBridge(readJs('byok.js'), BYOK_BRIDGE);
const BYOK_IDS = ['byokKeyInput', 'byokEye', 'byokFallback', 'byokDelete', 'byokMsg', 'byokSubline',
  'byokProvGrid', 'byokKeyHint', 'byokOverlay'];
function keyRecord(uid, apiKey) {
  return JSON.stringify(uid
    ? { v: 2, ownerId: uid, savedAt: '2026-12-23T00:00:00.000Z', provider: 'gemini', apiKey: apiKey, fallbackToServer: false }
    : { v: 2, guest: true, savedAt: '2026-12-23T00:00:00.000Z', provider: 'gemini', apiKey: apiKey, fallbackToServer: false });
}
function makeRealByok(authUid) {
  const env = createContext({
    readyState: 'loading', pathname: '/jsa.html', ids: BYOK_IDS,
    localStorage: makeStorage({ 'hse.userApiKey.v2.user-A': keyRecord('user-A', 'AIzaAAAA-1111') }),
    sessionStorage: makeStorage(), supabase: null
  });
  const holder = { uid: authUid === undefined ? 'user-A' : authUid };
  env.ctx.HSEAuth = { session: () => (holder.uid ? makeSession(holder.uid) : null), sessionReady: () => true };
  runCode(env.context, BYOK_SRC, 'js/byok.js');
  const B = env.ctx.__byok;
  const S = env.ctx.HSEBYOK;
  const facade = {
    analysisAllowed: () => S.analysisAllowed(),
    blocked: () => S.blocked(),
    state: () => S.state(),
    payload: () => S.payload(),
    providers: S.providers
  };
  return { env, B, S, facade, holder };
}

/* ------------------------------------------------------------ 공용 미니 DOM */
function mkEl(id) {
  return {
    id: id || '', value: '', innerHTML: '', textContent: '', className: '', placeholder: '', checked: false,
    disabled: false, hidden: false, style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, focus() {}, blur() {}, click() {},
    insertAdjacentHTML() {}, scrollIntoView() {}, closest() { return null; },
    getContext() { return null; }, getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0 }; }
  };
}
function makeMiniDom() {
  const els = new Map();
  const doc = {
    readyState: 'loading',
    getElementById(id) { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    createElement(tag) { return mkEl(String(tag || 'div')); },
    body: mkEl('body'), head: mkEl('head'), documentElement: mkEl('html'),
    baseURI: 'https://hse.example/jsa.html'
  };
  return { doc, els, el: (id) => doc.getElementById(id) };
}

/* ------------------------------------------------------------ JSA (jsa.js) vm 환경 */
const JSA_HOOK = '\n  window.__fix03jsa = { state: state, analyze: analyze, splitBatchTasks: splitBatchTasks, batchGenerateAll: batchGenerateAll, runUpgrade: runUpgrade };\n})();\n';
const JSA_SRC = readJs('jsa.js').replace(/\}\)\(\);\s*$/, JSA_HOOK);
if (JSA_SRC === readJs('jsa.js')) { console.error('jsa.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

const ANALYZE_TXT = {
  summary: '테스트 작업개요', flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: '작업장 확인', hazard: '전도', measure: '정리정돈', evidence: 'IMG_1.jpg' }] },
    { phase: '2. 작업시', rows: [{ task: '본작업', hazard: '협착', measure: '방호덮개', evidence: 'IMG_2.jpg' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '정리', hazard: '재가동', measure: '확인 후 재가동', evidence: '' }] }
  ],
  observed: [], needCheck: ['현장 확인'], ppe: ['안전모'], tools: ['렌치']
};
const UPGRADE_OK = {
  diagnosis: { summary: '테스트 진단 요약입니다.', missingSteps: [], weakHazards: [], weakControls: [], improvements: [] },
  upgraded: {
    meta: { docTitle: '테스트 JSA' }, flowSteps: ['1. 준비', '2. 작업'],
    items: [{ phase: '1. 작업전', work: '확인', hazard: '전도', control: '정리', evidence: '기존 문서', needCheck: false }]
  }
};

function makeJsaEnv(opts = {}) {
  const dom = makeMiniDom();
  const store = Object.create(null);
  const localStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; }
  };
  const calls = [];
  const fetchStub = async (url, o) => {
    const bodyText = String((o && o.body) || '');
    let parsed = null; try { parsed = JSON.parse(bodyText); } catch (e) { /* ignore */ }
    calls.push({ url: String(url), bodyText, body: parsed });
    let r;
    if (String(url).indexOf('upgrade') >= 0) r = { status: 200, body: { ok: true, result: UPGRADE_OK, model: 'stub', ms: 5, detailLevel: 'simple' } };
    else if (parsed && parsed.mode === 'split') r = { status: 200, body: { ok: true, tasks: [{ taskName: '작업1', process: '공정', summary: '' }] } };
    else r = { status: 200, body: { ok: true, result: ANALYZE_TXT, model: 'stub', ms: 5, detailLevel: 'simple' } };
    return {
      status: r.status, ok: r.status >= 200 && r.status < 300, headers: { get() { return ''; } },
      json: async () => r.body, text: async () => JSON.stringify(r.body)
    };
  };
  const window = {
    innerWidth: 1440,
    location: { search: '', href: 'https://hse.example/jsa.html' },
    localStorage, sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document: dom.doc, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    confirm() { return true; }, alert() {}, console,
    fetch: fetchStub,
    HSELibs: { load() { return Promise.resolve(false); } },
    CustomEvent: class { constructor(t, init) { this.type = t; this.detail = init && init.detail; } },
    print() {},
    JSARedact: {
      isOn() { return true; }, isPersonOn() { return true; }, isTextOn() { return true; }, refresh() {},
      maskMeta(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
      maskText(t) { return { text: t, hits: {}, total: 0 }; },
      maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; },
      restoreDeep(v) { return v; }, init() {}
    }
  };
  window.window = window;
  if (opts.HSEBYOK) window.HSEBYOK = opts.HSEBYOK;
  const sandbox = {
    window, document: dom.doc, console, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchStub, URLSearchParams, CustomEvent: window.CustomEvent,
    navigator: window.navigator, location: window.location, localStorage,
    performance: { now: () => Date.now() }, alert() {}, confirm() { return true; }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(JSA_SRC, sandbox, { filename: 'jsa.js' });
  return { JSA: window.JSA, T: window.__fix03jsa, dom, el: dom.el, calls, window, sandbox };
}
function prepAnalyze(env, taskName) {
  env.T.state.batch.mode = 'single';
  env.T.state.photos = [];
  env.el('fTaskName').value = taskName || '컨베이어 롤러 청소';
  env.el('fDocNo').value = 'HSE-JSA-2026-101';
}

/* ============================================================ JSA 본체 */
section('J1. js/jsa.js — 실제 BYOK 가 전환 잠금이면 분석 요청을 보내지 않고 명시 차단(묵시 fallback 없음)');
{
  const real = makeRealByok('user-A');
  real.B.refreshSession();
  check('준비: BYOK 세션 A 확인 → analysisAllowed true', real.S.analysisAllowed() === true && real.S.state().blocked === false);
  check('준비: A 키 payload 존재', real.S.payload().userKey && real.S.payload().userKey.apiKey === 'AIzaAAAA-1111');

  /* 로그아웃 전환 잠금 시작 — HSEAuth 세션은 아직 A */
  real.B.resetAccountView('logout', 'user-A');
  check('BYOK 로그아웃 전환 잠금 → analysisAllowed false · state.blocked true · blocked().blocked true',
    real.S.analysisAllowed() === false && real.S.state().blocked === true && real.S.blocked().blocked === true);

  const jsa = makeJsaEnv({ HSEBYOK: real.facade });
  prepAnalyze(jsa);
  await jsa.JSA.analyze();
  check('BYOK 잠금 중 JSA analyze → fetch 0건 (사이트 기본 AI 묵시 fallback 금지)', jsa.calls.length === 0, 'calls=' + jsa.calls.length);
  check('BYOK 잠금 중 JSA analyze → 명시 차단 안내 표시', String(jsa.el('analyzeStatus').innerHTML).indexOf('잠시 막았습니다') >= 0 && String(jsa.el('analyzeStatus').innerHTML).indexOf('로그인 정보를 확인하는 중') >= 0);
  check('BYOK 잠금 중 JSA analyze → 문서 생성 없음(state.doc 없음)', !jsa.T.state.doc);

  /* 같은 세션에서 BYOK 만 해제(세션 null → 게스트 확정)하면 정상 요청 */
  real.holder.uid = null;
  real.B.refreshSession();
  check('준비: BYOK 게스트 확정 → analysisAllowed true', real.S.analysisAllowed() === true && real.S.state().blocked === false && real.S.state().status === 'none');
  const jsa2 = makeJsaEnv({ HSEBYOK: real.facade });
  prepAnalyze(jsa2, '컨베이어 롤러 청소 2');
  await jsa2.JSA.analyze();
  check('BYOK 확정(키 없음) 상태에서는 정상 분석 요청 1건 · userKey 없음', jsa2.calls.length === 1 && !('userKey' in (jsa2.calls[0].body || {})));
}

section('J2. js/jsa.js — BYOK 상태 함수 변형(blocked 만 / analysisAllowed 만 / 예외 / 모듈 없음)');
{
  const blockedState = { analysisAllowed: undefined, state: () => ({ blocked: true, reason: 'transition-logout' }), payload: () => ({}) };
  const env1 = makeJsaEnv({ HSEBYOK: { state: blockedState.state } });
  prepAnalyze(env1);
  await env1.JSA.analyze();
  check('HSEBYOK.state().blocked === true (analysisAllowed 없음) → fetch 0건 · 차단 안내', env1.calls.length === 0 && String(env1.el('analyzeStatus').innerHTML).indexOf('잠시 막았습니다') >= 0);

  const env2 = makeJsaEnv({ HSEBYOK: { analysisAllowed: () => false, payload: () => ({}) } });
  prepAnalyze(env2);
  await env2.JSA.analyze();
  check('HSEBYOK.analysisAllowed() === false (state 없음) → fetch 0건 · 차단 안내', env2.calls.length === 0 && String(env2.el('analyzeStatus').innerHTML).indexOf('잠시 막았습니다') >= 0);

  const env3 = makeJsaEnv({ HSEBYOK: { analysisAllowed: () => { throw new Error('byok boom'); }, payload: () => ({}) } });
  prepAnalyze(env3);
  await env3.JSA.analyze();
  check('HSEBYOK 상태 확인 예외 → fail-closed(fetch 0건)', env3.calls.length === 0 && String(env3.el('analyzeStatus').innerHTML).indexOf('잠시 막았습니다') >= 0);

  const env4 = makeJsaEnv();
  prepAnalyze(env4);
  await env4.JSA.analyze();
  check('HSEBYOK 모듈 없음 → 분석 요청 0건 및 안내', env4.calls.length === 0 && String(env4.el('analyzeStatus').innerHTML).includes('잠시 막았습니다'));
}

section('J3. js/jsa.js — 파일 일괄 나누기·일괄 생성·기존 문서 업그레이드도 같은 차단');
{
  const real = makeRealByok('user-A');
  real.B.refreshSession();
  real.B.resetAccountView('logout', 'user-A');     /* 전환 잠금 */

  const env = makeJsaEnv({ HSEBYOK: real.facade });
  env.el('batchPaste').value = '1. 펌프 정비\n2. 배관 용접\n3. 전기 점검';
  await env.T.splitBatchTasks();
  check('BYOK 잠금 중 작업 목록 나누기(split) → fetch 0건 · 명시 차단 안내', env.calls.length === 0 && String(env.el('batchStatus').innerHTML).indexOf('잠시 막았습니다') >= 0);

  await env.T.batchGenerateAll([0]);
  check('BYOK 잠금 중 일괄 생성(batch) → fetch 0건 · 명시 차단 안내', env.calls.length === 0 && String(env.el('batchStatus').innerHTML).indexOf('잠시 막았습니다') >= 0);

  env.el('upgPaste').value = '기존 JSA 원문입니다. '.repeat(8);
  await env.T.runUpgrade({ skipImages: true });
  check('BYOK 잠금 중 업그레이드(upgrade) → fetch 0건 · 명시 차단 안내', env.calls.length === 0 && String(env.el('upgStatus').innerHTML).indexOf('잠시 막았습니다') >= 0);

  /* 해제 후에는 기존처럼 동작 */
  real.holder.uid = null;
  real.B.refreshSession();
  const env2 = makeJsaEnv({ HSEBYOK: real.facade });
  env2.el('batchPaste').value = '1. 펌프 정비\n2. 배관 용접';
  let splitErr = null;
  try { await env2.T.splitBatchTasks(); } catch (e) { splitErr = e; }
  check('BYOK 확정 후 작업 목록 나누기 → 정상 split 요청(1건이면 이어서 생성 요청)', env2.calls.length >= 1 && env2.calls[0].body && env2.calls[0].body.mode === 'split' && !splitErr, 'calls=' + env2.calls.length + ' err=' + (splitErr && splitErr.message));
}

/* ============================================================ jsa-eval.js */
section('J4. js/jsa-eval.js — 표준 문서 분석(analyzeStandard) 도 BYOK 잠금 시 차단');
{
  const EV_SRC_RAW = readJs('jsa-eval.js');
  const EV_HOOK = '\n  window.__fix03eval = { analyzeStandard: analyzeStandard, state: st };\n})();\n';
  const EV_SRC = EV_SRC_RAW.replace(/\}\)\(\);\s*$/, EV_HOOK);
  if (EV_SRC === EV_SRC_RAW) { console.error('jsa-eval.js 끝 구조가 바뀌어 연결점을 붙이지 못했습니다.'); process.exit(2); }

  /* Issue #34 FIX03 테스트 하네스 보완(2026-12-31) — 실제 js/jsa-eval.js 의 authSnap() 은
     HSEAuth.sessionReady() === true · HSEAuth.session() 과 정합된 JSA.state(authState/accountUid/accountEpoch)를
     요구한다. 실제 로그인·실키 없이 합성 fixture 로 확정 게스트 · 확정 회원 · 신원 미확인을 명시적으로 만든다.
     운영 코드의 신원·BYOK 가드는 그대로 둔다(약화 없음). */
  function makeEvalAuth(kind, sessionUid, accountUid) {
    if (kind === 'unavailable') {   /* 기존 변형 1: HSEAuth 없음 + JSA.state = {} (준비 여부 미확인) */
      return { HSEAuth: undefined, jsaState: {} };
    }
    if (kind === 'unready') {       /* 기존 변형 2: HSEAuth.sessionReady() === false */
      return { HSEAuth: { sessionReady: () => false, session: () => null }, jsaState: { authState: 'guest', accountUid: '', accountEpoch: 7, docEpoch: 0 } };
    }
    if (kind === 'state-unknown') { /* HSEAuth 는 준비됐으나 JSA.state.authState 미확정 */
      return { HSEAuth: { sessionReady: () => true, session: () => null }, jsaState: { authState: 'unknown', accountUid: '', accountEpoch: 7, docEpoch: 0 } };
    }
    if (kind === 'guest') {         /* 확정 게스트: 세션 없음 + authState 'guest' */
      return { HSEAuth: { sessionReady: () => true, session: () => null }, jsaState: { authState: 'guest', accountUid: '', accountEpoch: 7, docEpoch: 0 } };
    }
    if (kind === 'member') {        /* 확정 회원: 세션 uid 와 accountUid 일치(또는 호출자가 지정한 불일치) */
      return {
        HSEAuth: { sessionReady: () => true, session: () => makeSession(sessionUid) },
        jsaState: { authState: 'member', accountUid: accountUid === undefined ? sessionUid : accountUid, accountEpoch: 7, docEpoch: 0 }
      };
    }
    throw new Error('unknown eval auth fixture: ' + kind);
  }
  function makeEvalEnv(HSEBYOK, auth) {
    const dom = makeMiniDom();
    const calls = [];
    const fetchStub = async (url, o) => { calls.push({ url: String(url), body: String((o && o.body) || '') }); return { status: 200, ok: true, headers: { get() { return ''; } }, json: async () => ({ ok: true, rules: { technique: { key: 'jsa', name: 'JSA' } } }) }; };
    const fx = auth || makeEvalAuth('unavailable');
    const window = {
      innerWidth: 1200, location: { search: '', href: 'https://hse.example/jsa.html', hash: '' },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      document: dom.doc, navigator: { userAgent: 'node' }, setTimeout, clearTimeout, setInterval, clearInterval,
      addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
      confirm() { return true; }, console, fetch: fetchStub,
      CustomEvent: class { constructor(t, init) { this.type = t; this.detail = init && init.detail; } },
      JSA: { toast() {}, state: fx.jsaState },
      HSEDocExtract: { extract: async () => ({ text: '표준 문서 본문입니다. '.repeat(10), images: [] }) }
    };
    if (fx.HSEAuth) window.HSEAuth = fx.HSEAuth;
    window.window = window;
    if (HSEBYOK) window.HSEBYOK = HSEBYOK;
    const sandbox = { window, document: dom.doc, console, setTimeout, clearTimeout, setInterval, clearInterval, fetch: fetchStub, URLSearchParams,
      navigator: window.navigator, location: window.location, localStorage: window.localStorage, CustomEvent: window.CustomEvent, JSA: window.JSA,
      HSEBYOK: window.HSEBYOK };
    if (fx.HSEAuth) sandbox.HSEAuth = window.HSEAuth;
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(EV_SRC, sandbox, { filename: 'jsa-eval.js' });
    return { T: window.__fix03eval, el: dom.el, calls };
  }
  const ACCOUNT_NOTICE = '계정 정보를 확인하는 중입니다';

  /* (1) 신원 미확인 부정 케이스 — 기존 fixture 변형 2종 + authState 미확정, 모두 0 fetch · 계정 확인 안내 */
  {
    const g0 = makeRealByok(null);
    g0.B.refreshSession();
    check('준비: BYOK 게스트 확정(키 없음) → analysisAllowed true', g0.S.analysisAllowed() === true && g0.S.state().blocked === false);
    for (const kind of ['unavailable', 'unready', 'state-unknown']) {
      const e = makeEvalEnv(g0.facade, makeEvalAuth(kind));
      await e.T.analyzeStandard({ name: '표준문서.pdf' });
      check('신원 미확인 fixture(' + kind + ') analyzeStandard → fetch 0건 · 계정 확인 안내',
        e.calls.length === 0 && String(e.el('evalStdStatus').innerHTML).indexOf(ACCOUNT_NOTICE) >= 0 && String(e.el('evalStdStatus').innerHTML).indexOf('잠시 막았습니다') < 0,
        'calls=' + e.calls.length);
    }
  }

  /* (2) 확정 게스트 + BYOK 전환 잠금 → 0 fetch · 명시적 「잠시 막았습니다」 안내 */
  {
    const locked = makeRealByok('user-A');
    locked.B.refreshSession();
    locked.B.resetAccountView('logout', 'user-A');
    check('준비: BYOK 전환 잠금 → analysisAllowed false', locked.S.analysisAllowed() === false && locked.S.state().blocked === true);
    const e1 = makeEvalEnv(locked.facade, makeEvalAuth('guest'));
    await e1.T.analyzeStandard({ name: '표준문서.pdf' });
    check('확정 게스트 + BYOK 잠금 analyzeStandard → fetch 0건 · 명시 차단 안내(잠시 막았습니다)',
      e1.calls.length === 0 && String(e1.el('evalStdStatus').innerHTML).indexOf('잠시 막았습니다') >= 0, 'calls=' + e1.calls.length);
  }

  /* (3) 확정 게스트 + BYOK 해제(키 없음) → 1 synthetic fetch · userKey 없음 */
  {
    const guest = makeRealByok(null);
    guest.B.refreshSession();
    const e2 = makeEvalEnv(guest.facade, makeEvalAuth('guest'));
    await e2.T.analyzeStandard({ name: '표준문서.pdf' });
    check('확정 게스트 + BYOK 해제 analyzeStandard → 정상 분석 요청 1건 · userKey 없음',
      e2.calls.length === 1 && e2.calls[0].url.indexOf('jsa-standard-analyze') >= 0 && !('userKey' in JSON.parse(e2.calls[0].body)) && String(e2.el('evalStdStatus').innerHTML).indexOf('잠시 막았습니다') < 0,
      'calls=' + e2.calls.length);
  }

  /* (4) 확정 회원 A/A → 1 synthetic fetch (BYOK 키 경로) · (5) 회원 세션 A / 계정 B 불일치 → 0 fetch */
  {
    const mem = makeRealByok('user-A');
    mem.B.refreshSession();
    check('준비: BYOK 회원 A 확정 → analysisAllowed true', mem.S.analysisAllowed() === true && mem.S.state().blocked === false);
    const e3 = makeEvalEnv(mem.facade, makeEvalAuth('member', 'user-A', 'user-A'));
    await e3.T.analyzeStandard({ name: '표준문서.pdf' });
    const body3 = e3.calls.length === 1 ? JSON.parse(e3.calls[0].body) : {};
    check('확정 회원 A/A analyzeStandard → 정상 분석 요청 1건 · userKey 있음',
      e3.calls.length === 1 && e3.calls[0].url.indexOf('jsa-standard-analyze') >= 0 && body3.userKey && body3.userKey.apiKey === 'AIzaAAAA-1111',
      'calls=' + e3.calls.length);

    const e4 = makeEvalEnv(mem.facade, makeEvalAuth('member', 'user-A', 'user-B'));
    await e4.T.analyzeStandard({ name: '표준문서.pdf' });
    check('회원 A/B 불일치 analyzeStandard → fetch 0건 · 계정 확인 안내',
      e4.calls.length === 0 && String(e4.el('evalStdStatus').innerHTML).indexOf(ACCOUNT_NOTICE) >= 0, 'calls=' + e4.calls.length);
  }
}

/* ============================================================ jsa-p45.js */
section('J5. js/jsa-p45.js — 영상 분석(runVideoAnalyze) 도 BYOK 잠금 시 차단');
{
  const P45_SRC_RAW = readJs('jsa-p45.js');
  const P45_HOOK = '\n  window.__fix03p45 = { runVideoAnalyze: runVideoAnalyze, V: V };\n})();\n';
  const P45_SRC = P45_SRC_RAW.replace(/\}\)\(\);\s*$/, P45_HOOK);
  if (P45_SRC === P45_SRC_RAW) { console.error('jsa-p45.js 끝 구조가 바뀌어 연결점을 붙이지 못했습니다.'); process.exit(2); }

  function makeP45Env(HSEBYOK) {
    const dom = makeMiniDom();
    const calls = [];
    const fetchStub = async (url, o) => { calls.push({ url: String(url), body: String((o && o.body) || '') }); return { status: 200, ok: true, headers: { get() { return ''; } }, json: async () => ({ ok: true, result: ANALYZE_TXT, model: 'stub', ms: 5, detailLevel: 'simple' }) }; };
    const window = {
      innerWidth: 1200, location: { search: '', href: 'https://hse.example/jsa.html', hash: '' },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      document: dom.doc, navigator: { userAgent: 'node' }, setTimeout, clearTimeout, setInterval, clearInterval,
      addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
      confirm() { return true; }, console, fetch: fetchStub,
      CustomEvent: class { constructor(t, init) { this.type = t; this.detail = init && init.detail; } },
      JSA: { p45: { applyExternal() {} }, state: { docs: [] }, toast() {} }
    };
    window.window = window;
    if (HSEBYOK) window.HSEBYOK = HSEBYOK;
    const sandbox = { window, document: dom.doc, console, setTimeout, clearTimeout, setInterval, clearInterval, fetch: fetchStub, URLSearchParams,
      navigator: window.navigator, location: window.location, localStorage: window.localStorage, CustomEvent: window.CustomEvent, JSA: window.JSA,
      HSEBYOK: window.HSEBYOK };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(P45_SRC, sandbox, { filename: 'jsa-p45.js' });
    return { T: window.__fix03p45, el: dom.el, calls };
  }
  const real = makeRealByok('user-A');
  real.B.refreshSession();
  real.B.resetAccountView('logout', 'user-A');
  const p1 = makeP45Env(real.facade);
  p1.T.V.frames = [{ b64: 'RkVBAAAA', ts: 1 }];
  p1.el('vTaskName').value = '영상 작업';
  await p1.T.runVideoAnalyze();
  check('BYOK 잠금 중 runVideoAnalyze → fetch 0건 · 명시 차단 안내', p1.calls.length === 0 && String(p1.el('vAnalyzeStatus').innerHTML).indexOf('잠시 막았습니다') >= 0);
  check('BYOK 잠금 중 runVideoAnalyze → analyzing 플래그 미잠금', p1.T.V.analyzing !== true);
}

/* ============================================================ agent.js (HSE AI) */
section('J6. agent.js (HSE AI) — postOnce 도 BYOK 잠금 시 요청하지 않고 차단 오류');
{
  const AG_RAW = readRoot('agent.js');
  const AG_MARK = 'return { toggle, open, close, ask, submit, sendFromInput, jump, setMode, setContext, applySettings, toggleSize };';
  if (AG_RAW.indexOf(AG_MARK) < 0) { console.error('agent.js 반환 구문이 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }
  const AG_SRC = AG_RAW.replace(AG_MARK, 'return { __postOnce: postOnce, __pushError: pushError, toggle, open, close, ask, submit, sendFromInput, jump, setMode, setContext, applySettings, toggleSize };');

  function makeAgentEnv(HSEBYOK, fetchImpl) {
    const dom = makeMiniDom();
    const calls = [];
    const fetchStub = async (url, o) => { calls.push({ url: String(url), body: String((o && o.body) || '') }); return fetchImpl ? fetchImpl(url, o) : { ok: true, status: 200, json: async () => ({ ok: true, answer: '테스트 답변', engine: 'gemini' }) }; };
    const window = {
      innerWidth: 1200, location: { search: '', href: 'https://hse.example/index.html', hash: '', pathname: '/index.html' },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      document: dom.doc, navigator: { userAgent: 'node' }, setTimeout, clearTimeout, setInterval, clearInterval,
      addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
      confirm() { return true; }, console, fetch: fetchStub,
      CustomEvent: class { constructor(t, init) { this.type = t; this.detail = init && init.detail; } },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      history: { replaceState() {} }
    };
    window.window = window;
    if (HSEBYOK) window.HSEBYOK = HSEBYOK;
    const sandbox = { window, document: dom.doc, console, setTimeout, clearTimeout, setInterval, clearInterval, fetch: fetchStub, URLSearchParams,
      navigator: window.navigator, location: window.location, localStorage: window.localStorage, sessionStorage: window.sessionStorage,
      CustomEvent: window.CustomEvent, history: window.history, matchMedia: window.matchMedia, HSEBYOK: window.HSEBYOK };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(AG_SRC, sandbox, { filename: 'agent.js' });
    return { HAI: window.HAI, calls };
  }

  const real = makeRealByok('user-A');
  real.B.refreshSession();
  real.B.resetAccountView('logout', 'user-A');
  const a1 = makeAgentEnv(real.facade);
  let err1 = null;
  try { await a1.HAI.__postOnce('위험성평가 절차 알려줘', []); } catch (e) { err1 = e; }
  check('BYOK 잠금 중 HSE AI postOnce → fetch 0건', a1.calls.length === 0);
  check('BYOK 잠금 중 HSE AI postOnce → 차단 오류(blocked) · 재시도 불가', !!err1 && err1.blocked === true && err1.retryable === false && String(err1.message).indexOf('로그인 정보를 확인하는 중') >= 0, err1 && err1.message);

  real.holder.uid = null; real.B.refreshSession();
  const a2 = makeAgentEnv(real.facade);
  const d2 = await a2.HAI.__postOnce('위험성평가 절차 알려줘', []);
  check('BYOK 확정 후 HSE AI postOnce → 정상 요청 1건 · userKey 없음', a2.calls.length === 1 && d2 && d2.ok === true && !('userKey' in JSON.parse(a2.calls[0].body)));
}

/* ============================================================ 정적 확인 — RISK/EDU 에는 AI 호출 경로 없음 */
section('J7. js/risk.js · js/edu.js 정적 확인 — AI 호출 경로 없음(음성 TTS·정적 파일뿐), BYOK 가드가 JSA 계열에만 적용');
{
  const RISK_RAW = readJs('risk.js');
  const EDU_RAW = readJs('edu.js');
  check('risk.js 에 JSA AI API 호출 없음(/api/jsa-analyze·jsa-upgrade·jsa-standard-analyze)', !/\/api\/jsa-(analyze|upgrade|standard-analyze)/.test(RISK_RAW));
  check('risk.js 에 HSEBYOK 사용 없음(전환 중 AI 호출 경로 자체가 없음)', RISK_RAW.indexOf('HSEBYOK') < 0);
  check('edu.js 에 HSEBYOK·JSA AI API 호출 없음', EDU_RAW.indexOf('HSEBYOK') < 0 && !/\/api\/jsa-(analyze|upgrade|standard-analyze)/.test(EDU_RAW));

  const JSA_RAW = readJs('jsa.js');
  check('jsa.js 모든 AI fetch 앞에 byokBlockInfo 차단 존재(analyze·split·batch·upgrade)',
    (JSA_RAW.match(/if \(byokBlockInfo\(\)\)/g) || []).length >= 4);
  check('jsa-eval.js · jsa-p45.js · agent.js 에도 BYOK 차단 가드 존재',
    readJs('jsa-eval.js').indexOf('hseByokBlockInfo()') >= 0 && readJs('jsa-p45.js').indexOf('hseP45ByokBlockInfo()') >= 0 && readRoot('agent.js').indexOf('hseAgentByokBlocked()') >= 0);
}

console.log('\n============================================================');
console.log(`FIX03 AI 호출 가드 통합 검증 결과: ${out.passed} / ${out.passed + out.failed} PASS, 실패 ${out.failed}  (js-dir: ${JS_DIR})`);
if (out.failed) { console.log('실패 목록:'); out.failures.forEach((f) => console.log(' - ' + f)); }
process.exit(out.failed ? 1 : 0);
