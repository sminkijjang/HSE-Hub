/**
 * Issue #34 HSE-EDU-RISK-BYOK-ISOLATION-P0-FIX02 — 릴리 2차 보완(7990085818) + 공통 경계(7990187114) 재현·검증
 *
 *   node tests/fix02-boundary-isolation.mjs [js-dir]
 *
 * js-dir 를 주지 않으면 작업트리의 js/ 를 읽는다. 수정 전(ffc1c2c 산출물 js/)을 주면
 * 릴리가 지적한 경계 결함이 그대로 재현(FAIL)되고, 수정 후 js/ 를 주면 전부 PASS 한다.
 * 실행은 Node vm · 가짜 DOM/localStorage/sessionStorage/HSEAuth/Supabase (외부 호출 0).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  makeChecker, flush, tick, makeStorage, makeSession, makeSupabaseEnv,
  createContext, runCode, injectBridge, CustomEventShim, storageEvent
} from './isolation-harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const JS_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(HERE, '..', 'js');
function readJs(name) { return fs.readFileSync(path.join(JS_DIR, name), 'utf8'); }

const { out, check, section } = makeChecker();

/* ============================================================ BYOK ============================================================ */
const BYOK_BRIDGE = `
  window.__byok = {
    read: read, write: write, remove: remove, payload: payload, state: state,
    currentOwner: currentOwner, ownerState: ownerState, gate: gate,
    validOwnerRecord: validOwnerRecord,
    resetAccountView: resetAccountView, onAccountChange: onAccountChange, refreshSession: refreshSession,
    bindAccountEvents: bindAccountEvents,
    STORE_KEY_LEGACY: STORE_KEY_LEGACY, STORE_PREFIX: STORE_PREFIX, GUEST_STORE_KEY: GUEST_STORE_KEY,
    selectedProvider: function () { return selected; },
    accessInfo: function () { return (typeof resolveAccess === 'function') ? resolveAccess() : null; }
  };
`;
const BYOK_SRC = injectBridge(readJs('byok.js'), BYOK_BRIDGE);
const BYOK_IDS = ['byokKeyInput', 'byokEye', 'byokFallback', 'byokDelete', 'byokMsg', 'byokSubline',
  'byokProvGrid', 'byokKeyHint', 'byokOverlay'];

function keyRecord(uid, apiKey, extra) {
  return JSON.stringify(Object.assign(uid
    ? { v: 2, ownerId: uid, savedAt: '2026-12-23T00:00:00.000Z', provider: 'gemini', apiKey: apiKey, fallbackToServer: false }
    : { v: 2, guest: true, savedAt: '2026-12-23T00:00:00.000Z', provider: 'gemini', apiKey: apiKey, fallbackToServer: false }, extra || {}));
}

function newByok(opts = {}) {
  const env = createContext({
    readyState: 'loading',
    pathname: '/edu.html',
    ids: BYOK_IDS,
    localStorage: makeStorage(opts.seedLocal),
    sessionStorage: makeStorage(opts.seedSession),
    supabase: null
  });
  const holder = {
    session: opts.authSession !== undefined ? opts.authSession : null,
    ready: opts.authReady !== undefined ? opts.authReady : true,
    withReady: opts.withSessionReady !== false
  };
  if (opts.withAuth !== false) {
    env.ctx.HSEAuth = {
      session: () => holder.session
    };
    if (holder.withReady) env.ctx.HSEAuth.sessionReady = () => holder.ready;
  }
  env.auth = holder;
  runCode(env.context, BYOK_SRC, 'js/byok.js');
  return { ...env, B: env.ctx.__byok, S: env.ctx.HSEBYOK };
}

const SEED_AB = {
  'hse.userApiKey.v2.user-A': keyRecord('user-A', 'AIzaAAAA-1111'),
  'hse.userApiKey.v2.user-B': keyRecord('user-B', 'AIzaBBBB-2222'),
  'hse.userApiKey.v2.guest': keyRecord('', 'AIzaGUEST-0000')
};

section('B1. BYOK(릴리 재현 1) — logout 대기 중 공개 refreshSession 호출이 A 키를 재노출하지 않는다');
{
  const env = newByok({ authSession: makeSession('user-A'), seedLocal: SEED_AB });
  const { B, S } = env;
  B.refreshSession();
  check('준비: 세션 A 확인 후 A 키 payload', S.payload().userKey && S.payload().userKey.apiKey === 'AIzaAAAA-1111' && B.currentOwner() === 'user-A');

  B.resetAccountView('logout');
  check('logout 직후 gate active · payload {}', B.gate.active === true && Object.keys(S.payload()).length === 0);

  /* signOut 응답 전 HSEAuth.session 은 아직 A — 공개 refreshSession 호출 */
  B.refreshSession();
  check('signOut 대기 중 refreshSession → A 키 재노출 금지(payload {})', Object.keys(S.payload()).length === 0);
  check('signOut 대기 중 refreshSession 후에도 gate 유지 · 소유자 주장 없음', B.gate.active === true && B.currentOwner() === '');
  check('logout 대기 중 write·remove fail-closed', B.write({ provider: 'gemini', apiKey: 'AIzaXXXX-0000' }) === false && B.remove() === false);

  /* 반복 호출해도 동일 */
  B.refreshSession(); B.refreshSession();
  check('반복 refreshSession(A) 도 A 키 미노출 · gate 유지', Object.keys(S.payload()).length === 0 && B.gate.active === true);
  check('A 저장소 원문 보존', JSON.parse(env.localStorage.getItem('hse.userApiKey.v2.user-A')).apiKey === 'AIzaAAAA-1111');

  /* 세션이 명시적으로 사라진 뒤에만 게스트 확정 */
  env.auth.session = null;
  B.refreshSession();
  check('세션 없음 확정 후 게이트 해제 · 게스트로만 전환(계정 키 미노출)', B.gate.active === false && B.currentOwner() === '' && Object.keys(S.payload()).length === 0);
  check('게스트 상태 authState=confirmed-guest · status=none(게스트 키 유무와 무관하게 차단 아님)', S.state().blocked === false && S.state().authState === 'confirmed-guest');
}

section('B2. BYOK(릴리 재현 2) — switch 후 login(B) 통지 시 세션이 아직 A면 B 목표 검증 없이 A 키를 반환하지 않는다');
{
  const env = newByok({ authSession: makeSession('user-A'), seedLocal: SEED_AB });
  const { B, S } = env;
  B.refreshSession();
  check('준비: A 키 사용 중', S.payload().userKey.apiKey === 'AIzaAAAA-1111');

  B.resetAccountView('switch');
  check('switch 리셋 직후 gate active', B.gate.active === true);
  B.onAccountChange('login', { previousUserId: 'A', userId: 'user-B' });
  check('목표 B 인데 세션은 아직 A → A 키 반환 금지(payload {})', Object.keys(S.payload()).length === 0);
  check('목표 B 미확정 → gate 유지 · currentOwner 없음 · write/remove 거부', B.gate.active === true && B.currentOwner() === '' && B.write({ provider: 'groq', apiKey: 'gsk_XXXX-0000' }) === false && B.remove() === false);
  check('목표 B 미확정 상태 표시(blocked, transition)', S.state().blocked === true && S.state().hasKey === false && S.state().status === 'blocked');
  check('A·B 저장소 무변조', JSON.parse(env.localStorage.getItem('hse.userApiKey.v2.user-A')).apiKey === 'AIzaAAAA-1111' && JSON.parse(env.localStorage.getItem('hse.userApiKey.v2.user-B')).apiKey === 'AIzaBBBB-2222');

  /* 세션이 B 로 확인된 뒤에만 B 키 */
  env.auth.session = makeSession('user-B');
  B.refreshSession();
  check('세션 B 확인 후에만 잠금 해제 · B 키 반환', B.gate.active === false && B.currentOwner() === 'user-B' && S.payload().userKey.apiKey === 'AIzaBBBB-2222');
  check('B 상태 authState=confirmed-member · status=active', S.state().blocked === false && S.state().authState === 'confirmed-member' && S.state().status === 'active');
}

section('B3. BYOK — logout 없이 switch 만 온 경우 · 기대 UID 불일치 · storage 세대');
{
  const env = newByok({ authSession: makeSession('user-A'), seedLocal: SEED_AB });
  const { B, S } = env;
  B.refreshSession();
  /* logout 없이 바로 switch 통지, 세션은 아직 A */
  B.onAccountChange('switch', { previousUserId: 'user-A', userId: 'user-B' });
  check('logout 없는 switch(B) + 세션 A → A 키 미노출 · gate 유지', Object.keys(S.payload()).length === 0 && B.gate.active === true && B.currentOwner() === '');
  /* 기대 UID 없는 switch 통지 → fail-closed(세션 A 여도 풀지 않음) */
  B.onAccountChange('switch', { previousUserId: 'user-A' });
  check('기대 UID 없는 switch → fail-closed(세션 A 라도 잠금 유지)', B.gate.active === true && Object.keys(S.payload()).length === 0);
  /* 명시적 목표 B 재통지 후 세션 B */
  B.onAccountChange('login', { previousUserId: 'user-A', userId: 'user-B' });
  env.auth.session = makeSession('user-B');
  B.refreshSession();
  check('목표 B + 세션 B 일치 → B 키만 반환', B.gate.active === false && S.payload().userKey.apiKey === 'AIzaBBBB-2222');

  /* storage 이벤트 세대 — 리셋 직후 새 전환(logout)이 시작되면 낡은 재동기화 타이머는 무시 */
  env.auth.session = makeSession('user-A');
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', 'changed'));
  check('storage 이벤트 즉시 gate 잠금 · payload {}', B.gate.active === true && Object.keys(S.payload()).length === 0);
  B.resetAccountView('logout');                 // 세대 증가 — 낡은 storage 재동기화 무효화
  env.auth.session = makeSession('user-A');     // 세션은 여전히 A
  await tick(60);
  check('낡은 storage 재동기화가 새 logout 잠금을 풀지 않는다', B.gate.active === true && Object.keys(S.payload()).length === 0);
}

section('B4. BYOK — 로그인 준비(sessionReady=false)·인증 오류·형식 오류에서 payload/write/remove fail-closed');
{
  const env = newByok({ authSession: null, authReady: false, seedLocal: SEED_AB, seedSession: { 'hse.userApiKey.v2.guest': SEED_AB['hse.userApiKey.v2.guest'] } });
  const { B, S } = env;
  check('인증 준비 중(sessionReady=false) → payload {} · write/remove 거부', Object.keys(S.payload()).length === 0 && B.write({ provider: 'gemini', apiKey: 'AIzaXXXX-0000' }) === false && B.remove() === false);
  check('인증 준비 중 상태는 blocked(transition) — 키 없음(none)과 구분', S.state().blocked === true && S.state().status === 'blocked' && S.state().authState === 'transition' && S.state().keyAbsent === false);

  /* 준비 완료 + 세션 B */
  env.auth.ready = true; env.auth.session = makeSession('user-B');
  B.refreshSession();
  check('준비 완료·세션 B 확인 → B 키 사용', B.gate.active === false && S.payload().userKey.apiKey === 'AIzaBBBB-2222');

  /* session 형식 오류(user.id 없음) → fail-closed */
  env.auth.session = { user: { email: 'broken@test.local' } };
  B.refreshSession();
  check('세션 user.id 누락(형식 오류) → payload {} · owner 주장 없음', Object.keys(S.payload()).length === 0 && B.currentOwner() === '' && S.state().blocked === true);
  check('형식 오류 상태 authState=failed', S.state().authState === 'failed');

  /* session() 예외 → fail-closed */
  env.auth.session = makeSession('user-B');
  B.refreshSession();
  check('정상 복귀 확인(B)', S.payload().userKey.apiKey === 'AIzaBBBB-2222');
  env.ctx.HSEAuth.session = () => { throw new Error('auth boom'); };
  B.refreshSession();
  check('HSEAuth.session 예외 → payload {} · blocked(failed)', Object.keys(S.payload()).length === 0 && S.state().blocked === true && S.state().authState === 'failed');
}

section('B5. BYOK — "키 없음"과 "인증 전환 중이라 분석 금지"를 별도 상태로 구분(묵시 fallback 방지)');
{
  /* 게스트 확정 + 키 없음 → status none, blocked false (사이트 기본 AI 사용 가능) */
  const envNone = newByok({ authSession: null, seedLocal: {} });
  const stNone = envNone.S.state();
  check('게스트 확정·키 없음 → status none · blocked false · keyAbsent true · analysisBlocked false',
    stNone.status === 'none' && stNone.blocked === false && stNone.keyAbsent === true && stNone.analysisBlocked === false && stNone.hasKey === false);

  /* logout 전환 중 → status blocked, blocked true, analysisBlocked true */
  const envBlock = newByok({ authSession: makeSession('user-A'), seedLocal: SEED_AB });
  envBlock.B.refreshSession();
  envBlock.B.resetAccountView('logout');
  const stBlock = envBlock.S.state();
  check('로그아웃 전환 중 → status blocked · blocked true · analysisBlocked true · keyAbsent false',
    stBlock.status === 'blocked' && stBlock.blocked === true && stBlock.analysisBlocked === true && stBlock.keyAbsent === false && stBlock.hasKey === false);
  check('두 상태는 같은 상태가 아니다(status·blocked·analysisBlocked 구분)', stNone.status !== stBlock.status && stNone.blocked !== stBlock.blocked && stNone.analysisBlocked !== stBlock.analysisBlocked);
  check('전환 잠금 중에는 사이트 기본 AI로 보낼 빈 payload 로 진행할 수 없도록 blocked() 제공',
    typeof envBlock.S.blocked === 'function' && envBlock.S.blocked().blocked === true && envBlock.S.analysisAllowed() === false);
  check('키 없음 확정 상태에서는 blocked() false · analysisAllowed() true',
    typeof envNone.S.blocked === 'function' && envNone.S.blocked().blocked === false && typeof envNone.S.analysisAllowed === 'function' && envNone.S.analysisAllowed() === true);
}

/* ============================================================ EDU / RISK ============================================================ */
const EDU_BRIDGE = `
  window.__edu = {
    state: state, loadStoreForOwner: loadStoreForOwner, saveStore: saveStore, readOwnerStore: readOwnerStore, writeOwnerStore: writeOwnerStore,
    currentUid: currentUid, beginTransition: beginTransition, endTransition: endTransition, transitionGate: transitionGate,
    resetAccountState: resetAccountState, resetAccountView: resetAccountView, onAccountChange: onAccountChange,
    refreshSession: refreshSession, pullServer: pullServer, markDone: markDone, isDone: isDone, bindAccountSyncListeners: bindAccountSyncListeners,
    setSession: function (s) { state.session = s; }, setSb: function (sb) { state.sb = sb; }, setAccountUid: function (u) { state.accountUid = u; }
  };
`;
const RISK_BRIDGE = `
  window.__risk = {
    state: state, loadStoreForOwner: loadStoreForOwner, saveStore: saveStore, modStore: modStore, modDone: modDone, currentUid: currentUid,
    beginTransition: beginTransition, endTransition: endTransition, transitionGate: transitionGate,
    resetAccountState: resetAccountState, resetAccountView: resetAccountView, onAccountChange: onAccountChange,
    refreshSession: refreshSession, pullServer: pullServer, bindAccountSyncListeners: bindAccountSyncListeners,
    setSession: function (s) { state.session = s; }, setSb: function (sb) { state.sb = sb; }, setAccountUid: function (u) { state.accountUid = u; }
  };
`;
const EDU_SRC = injectBridge(readJs('edu.js'), EDU_BRIDGE);
const RISK_SRC = injectBridge(readJs('risk.js'), RISK_BRIDGE);
const EDU_IDS = ['storageText', 'storageDot', 'viewCatalog', 'viewCourse', 'viewCert', 'viewPlayer', 'courseGrid',
  'courseHead', 'moduleList', 'certHistory', 'certPreview', 'slideInner', 'printRoot', 'certPreviewBox',
  'certName', 'certIssueNote', 'settingsModal'];
const RISK_IDS = ['storageText', 'storageDot', 'viewHome', 'viewModule', 'viewLegal', 'resumeBox', 'courseGrid', 'courseHead',
  'courseModules', 'moduleHead', 'moduleBody', 'secNavWrap', 'slideInner', 'toastWrap', 'viewCourse', 'viewPlayer'];

function seedEduA() {
  return JSON.stringify({
    v: 3, ownerId: 'user-A', savedAt: '2026-12-23T00:00:00.000Z',
    store: { v: 3, courses: { hire8: { started: '2026-12-01T00:00:00.000Z', modules: { 1: { done: true, score: 100 } } } }, certs: [], migrated: true }
  });
}
function seedRiskA() {
  return JSON.stringify({
    v: 2, ownerId: 'user-A', savedAt: '2026-12-23T00:00:00.000Z',
    store: { v: 2, modules: { 'A-02': { last: 1, watched: {}, done: false, quizScore: null, practice: {}, checklist: [] } }, settings: { voice: 'hyunsu', rate: 1, autoNext: true } }
  });
}

function newEdu(opts = {}) {
  const supaEnv = makeSupabaseEnv({ session: opts.session || null });
  const env = createContext({ readyState: 'loading', ids: EDU_IDS, localStorage: makeStorage(opts.seed), sessionStorage: makeStorage(), supaEnv });
  runCode(env.context, EDU_SRC, 'js/edu.js');
  return { ...env, supaEnv, E: env.ctx.__edu };
}
function newRisk(opts = {}) {
  const supaEnv = makeSupabaseEnv({ session: opts.session || null });
  const env = createContext({ readyState: 'loading', ids: RISK_IDS, localStorage: makeStorage(opts.seed), sessionStorage: makeStorage(), supaEnv });
  runCode(env.context, RISK_SRC, 'js/risk.js');
  return { ...env, supaEnv, R: env.ctx.__risk };
}
function stubGetSession(env, impl) { env.supaEnv.client.auth.getSession = impl; }

section('E1. EDU(릴리 재현) — logout gate active·fromUid="" 상태에서 getSession A → 잠금 유지 · A 저장소 로드 금지');
{
  const env = newEdu({ seed: { 'hsehub.edu.v3.user-A': seedEduA() } });
  const E = env.E;
  stubGetSession(env, async () => ({ data: { session: makeSession('user-A') }, error: null }));
  E.resetAccountView('logout');                 // 이전 UID 미상(fromUid='') 로그아웃 잠금
  check('준비: logout gate active · fromUid=""', E.transitionGate.active === true && E.transitionGate.reason === 'logout' && E.transitionGate.fromUid === '');
  await E.refreshSession(); await flush(5);
  check('이전 UID 미상 logout 잠금 중 getSession A → 잠금 유지(fail-closed)', E.transitionGate.active === true && E.state.accountUid === null && E.state.session === null);
  check('A 저장소를 메모리로 불러오지 않음(storeOwner 미설정 · A 진도 없음)', E.state.storeOwner === null && !E.isDone('hire8', 1));
  check('잠금 중 A 진도 쓰기·저장 거부', E.markDone('hire8', 3, 100) === false && E.saveStore() === false);
  check('저장 배지 “로그인 확인 중…”', env.dom.ensure('storageText').textContent.indexOf('로그인 확인') >= 0);

  /* 명시적 data.session === null 만 게스트 확정 */
  stubGetSession(env, async () => ({ data: { session: null }, error: null }));
  await E.refreshSession(); await flush(5);
  check('명시적 session:null → 게스트 확정 · 잠금 해제', E.transitionGate.active === false && E.state.accountUid === '' && E.state.storeOwner === '' && !E.isDone('hire8', 1));
  check('A 저장소 원문 보존', JSON.parse(env.localStorage.getItem('hsehub.edu.v3.user-A')).store.courses.hire8.modules[1].done === true);
}

section('E2. EDU — {data:{}}(session 프로퍼티 누락)·user.id 누락·{error} 는 형식/인증 오류(fail-closed), 명시적 null 만 확정');
{
  /* (1) {data:{}} */
  const env = newEdu({ seed: { 'hsehub.edu.v3.user-A': seedEduA() } });
  const E = env.E;
  E.setSession(makeSession('user-A')); E.state.accountUid = 'user-A';
  E.resetAccountView('logout');
  let mode = 'empty-data';
  stubGetSession(env, async () => {
    if (mode === 'empty-data') return { data: {}, error: null };
    if (mode === 'no-data') return { data: null, error: null };
    if (mode === 'no-user-id') return { data: { session: { user: {}, access_token: 'x' } }, error: null };
    if (mode === 'user-null') return { data: { session: { user: null } }, error: null };
    if (mode === 'session-undefined') return { data: { session: undefined }, error: null };
    if (mode === 'error') return { data: { session: null }, error: { message: 'boom' } };
    if (mode === 'throw') throw new Error('network');
    return { data: { session: null }, error: null };
  });
  for (const m of ['empty-data', 'no-data', 'no-user-id', 'user-null', 'session-undefined', 'error', 'throw']) {
    mode = m;
    await E.refreshSession(); await flush(3);
    check('logout 잠금 중 getSession ' + m + ' → 형식/인증 오류 · 잠금 유지 · 게스트 확정 안 함',
      E.transitionGate.active === true && E.state.accountUid === null && E.state.session === null && E.state.storeOwner === null && !E.isDone('hire8', 1));
  }
  mode = 'null';
  await E.refreshSession(); await flush(3);
  check('명시적 data.session === null 일 때만 게스트 확정·잠금 해제', E.transitionGate.active === false && E.state.accountUid === '' && E.state.storeOwner === '');

  /* (2) switch 잠금 중에도 {data:{}} 는 잠금 유지 */
  const env2 = newEdu({ seed: { 'hsehub.edu.v3.user-A': seedEduA() } });
  const E2 = env2.E;
  stubGetSession(env2, async () => ({ data: {}, error: null }));
  E2.onAccountChange('switch', { previousUserId: 'user-A', userId: 'user-B' });
  await flush(10); await E2.refreshSession(); await flush(3);
  check('switch 목표 B 잠금 중 {data:{}} → 잠금 유지 · A 데이터 미노출', E2.transitionGate.active === true && E2.state.accountUid === null && !E2.isDone('hire8', 1));
}

section('E3. EDU(공통 경계) — logout 없이 switch 만 온 경우 · stale getSession A · 기대 UID 없는 switch · 세대 검증');
{
  /* (1) logout 없이 switch(B): 세션 응답이 아직 A */
  const env = newEdu({ seed: { 'hsehub.edu.v3.user-A': seedEduA() } });
  const E = env.E;
  E.setSession(makeSession('user-A')); E.state.accountUid = 'user-A';
  stubGetSession(env, async () => ({ data: { session: makeSession('user-A') }, error: null }));
  E.onAccountChange('switch', { previousUserId: 'user-A', userId: 'user-B' });
  await flush(10); await flush(10);
  check('logout 없는 switch(B) + stale A 응답 → 잠금 유지 · A 데이터 미표시', E.transitionGate.active === true && E.state.accountUid === null && E.state.session === null && !E.isDone('hire8', 1) && E.state.storeOwner === null);
  check('잠금 중에는 A 진도 저장 거부', E.markDone('hire8', 3, 100) === false);

  /* (2) 기대 UID 없는 switch → 세션 A 가 와도 fail-closed */
  const env2 = newEdu({ seed: { 'hsehub.edu.v3.user-A': seedEduA() } });
  const E2 = env2.E;
  E2.setSession(makeSession('user-A')); E2.state.accountUid = 'user-A';
  stubGetSession(env2, async () => ({ data: { session: makeSession('user-A') }, error: null }));
  E2.onAccountChange('switch', { previousUserId: 'user-A' });
  await flush(10); await E2.refreshSession(); await flush(5);
  check('기대 UID 없는 switch → 세션 A 라도 잠금 유지(fail-closed)', E2.transitionGate.active === true && E2.state.accountUid === null && !E2.isDone('hire8', 1));

  /* (3) 세대 검증 — 전환 의도 전에 시작된 pending getSession A 응답은 무효(늦게 도착해도 잠금 유지) */
  const env3 = newEdu({ seed: { 'hsehub.edu.v3.user-A': seedEduA() } });
  const E3 = env3.E;
  let resolveGate;
  const gatePromise = new Promise((res) => { resolveGate = res; });
  let calls = 0;
  stubGetSession(env3, () => {
    calls++;
    if (calls === 1) return gatePromise.then(() => ({ data: { session: makeSession('user-A') }, error: null }));
    return Promise.resolve({ data: { session: makeSession('user-A') }, error: null });
  });
  const pOld = E3.refreshSession();               // 전환 의도 전에 시작된 조회(응답은 A)
  await flush(2);
  E3.onAccountChange('switch', { previousUserId: null, userId: 'user-B' });
  resolveGate();
  await pOld; await flush(10); await flush(10);
  check('전환 의도 전에 시작된 늦은 A 응답 → 세대 불일치로 무시 · 잠금 유지', E3.transitionGate.active === true && E3.state.accountUid === null && E3.state.session === null && !E3.isDone('hire8', 1));

  /* (4) 목표 B 와 일치하는 세션이 확인되면 해제 */
  stubGetSession(env3, async () => ({ data: { session: makeSession('user-B') }, error: null }));
  await E3.refreshSession(); await flush(5);
  check('목표 B 일치 세션 확인 후에만 잠금 해제 · B 수준(빈 저장소)', E3.transitionGate.active === false && E3.state.accountUid === 'user-B' && E3.state.storeOwner === 'user-B' && !E3.isDone('hire8', 1));
}

section('E4. EDU — reload(잠금 없음)에서 인증 오류·형식 오류는 계정 데이터를 보여주지 않는다');
{
  const env = newEdu({ seed: { 'hsehub.edu.v3.user-A': seedEduA() } });
  const E = env.E;
  E.state.accountUid = 'user-A'; E.setSession(makeSession('user-A'));
  stubGetSession(env, async () => ({ data: {}, error: null }));
  await E.refreshSession(); await flush(5);
  check('reload 중 형식 오류 → 이전 계정 데이터 비움 · 배지 확인 중(fail-closed)', E.state.accountUid === null && E.state.session === null && E.state.storeOwner === null && !E.isDone('hire8', 1) && env.dom.ensure('storageText').textContent.indexOf('로그인 확인') >= 0);
}

section('R1. RISK — 동일 경계(logout fromUid="" + getSession A · {data:{}} · user.id 누락 · switch stale A)');
{
  /* (1) logout fromUid='' + A */
  const env = newRisk({ seed: { 'hsehub.risk.v2.user-A': seedRiskA() } });
  const R = env.R;
  stubGetSession(env, async () => ({ data: { session: makeSession('user-A') }, error: null }));
  R.resetAccountView('logout');
  check('준비: RISK logout gate active · fromUid=""', R.transitionGate.active === true && R.transitionGate.fromUid === '');
  await R.refreshSession(); await flush(5);
  check('이전 UID 미상 logout 잠금 중 getSession A → 잠금 유지 · A 저장소 미로드', R.transitionGate.active === true && R.state.accountUid === null && R.state.storeOwner === null && !R.modDone('A-02'));

  /* (2) {data:{}} → 잠금 유지, 명시적 null 만 해제 */
  stubGetSession(env, async () => ({ data: {}, error: null }));
  await R.refreshSession(); await flush(3);
  check('logout 잠금 중 {data:{}} → 형식 오류로 잠금 유지 · 게스트 확정 안 함', R.transitionGate.active === true && R.state.accountUid === null && R.state.storeOwner === null);
  stubGetSession(env, async () => ({ data: { session: { user: {} } }, error: null }));
  await R.refreshSession(); await flush(3);
  check('logout 잠금 중 user.id 누락 → 형식 오류로 잠금 유지', R.transitionGate.active === true && R.state.accountUid === null);
  stubGetSession(env, async () => ({ data: { session: null }, error: null }));
  await R.refreshSession(); await flush(3);
  check('명시적 session:null → 게스트 확정 · 잠금 해제', R.transitionGate.active === false && R.state.accountUid === '' && R.state.storeOwner === '');

  /* (3) logout 없는 switch(B) + stale A */
  const env2 = newRisk({ seed: { 'hsehub.risk.v2.user-A': seedRiskA() } });
  const R2 = env2.R;
  R2.setSession(makeSession('user-A')); R2.state.accountUid = 'user-A';
  stubGetSession(env2, async () => ({ data: { session: makeSession('user-A') }, error: null }));
  R2.onAccountChange('switch', { previousUserId: 'user-A', userId: 'user-B' });
  await flush(10); await flush(10);
  check('logout 없는 switch(B) + stale A 응답 → 잠금 유지 · A 진도 미표시', R2.transitionGate.active === true && R2.state.accountUid === null && R2.state.session === null && !R2.modDone('A-02') && R2.state.storeOwner === null);
  stubGetSession(env2, async () => ({ data: { session: makeSession('user-B') }, error: null }));
  await R2.refreshSession(); await flush(5);
  check('목표 B 일치 세션 확인 후에만 해제', R2.transitionGate.active === false && R2.state.accountUid === 'user-B' && R2.state.storeOwner === 'user-B');
}

console.log('\n============================================================');
console.log(`FIX02 경계 검증 결과: ${out.passed} / ${out.passed + out.failed} PASS, 실패 ${out.failed}  (js-dir: ${JS_DIR})`);
if (out.failed) { console.log('실패 목록:'); out.failures.forEach((f) => console.log(' - ' + f)); }
process.exit(out.failed ? 1 : 0);
