/**
 * Issue #34 HSE-EDU-RISK-BYOK-ISOLATION-P0-FIX03 — 릴리 3차 보완(7990796718) 재현·검증
 *
 *   node tests/fix03-boundary-isolation.mjs [js-dir]
 *
 * js-dir 를 주지 않으면 작업트리의 js/ 를 읽는다. 수정 전(FIX02 6daf1077 산출물 js/)을 주면
 * 릴리가 지적한 3가지 경계 결함과 EDU/RISK `!sb` 결함이 그대로 재현(FAIL)되고, 수정 후 js/ 는 전부 PASS 한다.
 * 실행은 Node vm · 가짜 DOM/localStorage/sessionStorage/HSEAuth/Supabase (외부 호출 0).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  makeChecker, flush, tick, makeStorage, makeSession, makeSupabaseEnv,
  createContext, runCode, injectBridge, storageEvent
} from './isolation-harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const JS_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(HERE, '..', 'js');
function readJs(name) { return fs.readFileSync(path.join(JS_DIR, name), 'utf8'); }

const { out, check, section } = makeChecker();

/* ============================================================ BYOK ============================================================ */
const BYOK_BRIDGE = `
  window.__byok = {
    read: read, write: write, remove: remove, payload: payload, state: state, blocked: blocked, analysisAllowed: analysisAllowed,
    currentOwner: currentOwner, ownerState: ownerState, gate: gate, accessInfo: function () { return resolveAccess(); },
    resetAccountView: resetAccountView, onAccountChange: onAccountChange, refreshSession: refreshSession,
    authProbe: authProbe, STORE_PREFIX: STORE_PREFIX, GUEST_STORE_KEY: GUEST_STORE_KEY
  };
`;
const BYOK_SRC = injectBridge(readJs('byok.js'), BYOK_BRIDGE);
const BYOK_IDS = ['byokKeyInput', 'byokEye', 'byokFallback', 'byokDelete', 'byokMsg', 'byokSubline',
  'byokProvGrid', 'byokKeyHint', 'byokOverlay'];

function keyRecord(uid, apiKey) {
  return JSON.stringify(uid
    ? { v: 2, ownerId: uid, savedAt: '2026-12-23T00:00:00.000Z', provider: 'gemini', apiKey: apiKey, fallbackToServer: false }
    : { v: 2, guest: true, savedAt: '2026-12-23T00:00:00.000Z', provider: 'gemini', apiKey: apiKey, fallbackToServer: false });
}
const SEED_AB = {
  'hse.userApiKey.v2.user-A': keyRecord('user-A', 'AIzaAAAA-1111'),
  'hse.userApiKey.v2.user-B': keyRecord('user-B', 'AIzaBBBB-2222'),
  'hse.userApiKey.v2.guest': keyRecord('', 'AIzaGUEST-0000')
};

/* authMode: 'session' (기본: holder.uid 로 세션 제어) | 'absent' (HSEAuth 없음) | 'nofn' (session 함수 없음)
             | 'undef' (session() → undefined) | 'bad' (비객체/형식 오류) */
function newByok(opts = {}) {
  const env = createContext({
    readyState: 'loading', pathname: '/edu.html', ids: BYOK_IDS,
    localStorage: makeStorage(opts.seedLocal || SEED_AB),
    sessionStorage: makeStorage(opts.seedSession || { 'hse.userApiKey.v2.guest': SEED_AB['hse.userApiKey.v2.guest'] }),
    supabase: null
  });
  const holder = {
    uid: opts.authUid !== undefined ? opts.authUid : null,
    ready: opts.authReady !== undefined ? opts.authReady : true,
    mode: opts.authMode || 'session'
  };
  if (holder.mode === 'session') {
    env.ctx.HSEAuth = { session: () => (holder.uid ? makeSession(holder.uid) : null), sessionReady: () => holder.ready };
  } else if (holder.mode === 'nofn') {
    env.ctx.HSEAuth = { sessionReady: () => holder.ready };
  } else if (holder.mode === 'undef') {
    env.ctx.HSEAuth = { session: () => undefined, sessionReady: () => holder.ready };
  } else if (holder.mode === 'bad') {
    env.ctx.HSEAuth = { session: () => opts.badValue, sessionReady: () => holder.ready };
  } /* 'absent' → HSEAuth 객체 없음 */
  runCode(env.context, BYOK_SRC, 'js/byok.js');
  return { ...env, B: env.ctx.__byok, S: env.ctx.HSEBYOK, holder };
}

section('B1. BYOK FIX03(1) — HSEAuth.session() === undefined 는 게스트가 아니다 (fail-closed)');
{
  /* 새 환경: session() = undefined (초기) → guest 확정 금지 */
  const envU = newByok({ authMode: 'undef' });
  check('session() undefined → payload {} (게스트 키 포함 미노출)', Object.keys(envU.S.payload()).length === 0);
  check('session() undefined → state blocked · authState failed · status blocked', envU.S.state().blocked === true && envU.S.state().authState === 'failed' && envU.S.state().status === 'blocked');
  check('session() undefined → analysisAllowed false · write/remove 거부', envU.S.analysisAllowed() === false && envU.B.write({ provider: 'gemini', apiKey: 'AIzaXXXX-0000' }) === false && envU.B.remove() === false);
  check('session() undefined → authProbe error=true · guest=false', envU.B.authProbe().error === true && envU.B.authProbe().guest === false);

  /* 로그인 A 확인 중 session() 이 undefined 로 바뀌면 즉시 잠금 */
  const env = newByok({ authUid: 'user-A' });
  env.B.refreshSession();
  check('준비: 세션 A 확인 → A 키 사용', env.S.payload().userKey && env.S.payload().userKey.apiKey === 'AIzaAAAA-1111' && env.B.currentOwner() === 'user-A');
  env.ctx.HSEAuth.session = () => undefined;
  env.B.refreshSession();
  check('session() undefined 전환 → A 키 미노출 · 소유자 없음 · blocked', Object.keys(env.S.payload()).length === 0 && env.B.currentOwner() === '' && env.S.state().blocked === true && env.S.analysisAllowed() === false);

  /* logout 전환 잠금 중 session() undefined → 게스트로 해제되지 않는다 */
  const env2 = newByok({ authUid: 'user-A' });
  env2.B.refreshSession();
  env2.B.resetAccountView('logout');
  env2.ctx.HSEAuth.session = () => undefined;
  env2.B.refreshSession();
  check('logout 잠금 중 session() undefined → 게이트 유지 · payload {} · 게스트 확정 아님',
    env2.B.gate.active === true && Object.keys(env2.S.payload()).length === 0 && env2.S.state().authState !== 'confirmed-guest');
  env2.ctx.HSEAuth.session = () => null;      /* 명시적 null 만 게스트 확정 */
  env2.B.refreshSession();
  check('명시적 session:null 일 때만 게스트 확정 · 잠금 해제', env2.B.gate.active === false && env2.S.state().authState === 'confirmed-guest' && env2.B.currentOwner() === '');

  /* 비객체·user.id 누락·user 없음 → 모두 실패(fail-closed) */
  for (const bad of ['str', 42, true, {}, { user: null }, { user: {} }, { user: { id: '' } }]) {
    const e = newByok({ authMode: 'bad', badValue: bad });
    check('session() 형식 오류 ' + JSON.stringify(bad) + ' → blocked(failed) · payload {}',
      e.S.state().blocked === true && e.S.state().authState === 'failed' && Object.keys(e.S.payload()).length === 0 && e.B.currentOwner() === '');
  }
}

section('B2. BYOK FIX03(2) — HSEAuth 객체 부재 시 switch B / logout 이벤트만으로 게이트를 열지 않는다');
{
  const env = newByok({ authMode: 'absent' });
  const { B, S } = env;
  check('HSEAuth 부재 초기 → blocked(auth-unavailable) · analysisAllowed false · payload {}',
    S.state().blocked === true && S.state().authState === 'failed' && S.analysisAllowed() === false && Object.keys(S.payload()).length === 0);
  check('HSEAuth 부재 authProbe.available=false', B.authProbe().available === false);

  B.onAccountChange('switch', { previousUserId: 'user-A', userId: 'user-B' });
  check('HSEAuth 부재 + switch B 이벤트 → 게이트 유지 · B 접근 금지(payload {})', B.gate.active === true && Object.keys(S.payload()).length === 0 && B.currentOwner() === '');
  check('HSEAuth 부재 switch B 후 write(B 키) · remove 거부', B.write({ provider: 'groq', apiKey: 'gsk_BBBB-2222' }) === false && B.remove() === false);
  B.refreshSession(); B.refreshSession();
  check('HSEAuth 부재 switch B 후 반복 refreshSession → 여전히 잠금 · B 키 미노출', B.gate.active === true && Object.keys(S.payload()).length === 0 && B.currentOwner() === '');

  B.onAccountChange('logout', { previousUserId: 'user-B', userId: null });
  check('HSEAuth 부재 + logout 이벤트 → 게이트 유지 · 게스트 확정 안 함', B.gate.active === true && S.state().authState !== 'confirmed-guest' && Object.keys(S.payload()).length === 0);
  B.refreshSession();
  check('HSEAuth 부재 logout 후 refreshSession → 여전히 잠금(게스트 키 미노출)', B.gate.active === true && Object.keys(S.payload()).length === 0 && S.blocked().blocked === true);

  /* session 함수가 없는 HSEAuth 객체도 동일 */
  const env2 = newByok({ authMode: 'nofn' });
  env2.B.onAccountChange('switch', { previousUserId: 'user-A', userId: 'user-B' });
  check('HSEAuth.session 함수 부재 + switch B → 잠금 유지 · B 키 미노출', env2.B.gate.active === true && Object.keys(env2.S.payload()).length === 0 && env2.S.analysisAllowed() === false);
  env2.B.onAccountChange('logout', { previousUserId: 'user-B', userId: null });
  check('HSEAuth.session 함수 부재 + logout → 잠금 유지 · 게스트 확정 아님', env2.B.gate.active === true && env2.S.state().authState !== 'confirmed-guest');
}

section('B3. BYOK FIX03(3) — storage 전환 시 이전 계정 A 가 남아 있으면 게이트를 해제하지 않는다 (세대·기대 UID)');
{
  const env = newByok({ authUid: 'user-A' });
  const { B, S } = env;
  B.refreshSession();
  check('준비: 세션 A → A 키 사용', S.payload().userKey && S.payload().userKey.apiKey === 'AIzaAAAA-1111');

  /* 다른 탭 토큰 변경(판독 불가 값) — 이 탭 세션은 아직 A */
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', 'changed'));
  check('storage 이벤트 직후 게이트 잠금 · payload {}', B.gate.active === true && Object.keys(S.payload()).length === 0);
  await tick(70);
  check('70ms 뒤에도 세션 A 그대로 → 게이트 유지 · A 키 미노출 · 소유자 없음', B.gate.active === true && Object.keys(S.payload()).length === 0 && B.currentOwner() === '');
  check('storage 전환 잠금 상태 표시(blocked · transition · analysisAllowed false)', S.state().blocked === true && S.state().authState === 'transition' && S.analysisAllowed() === false);
  B.write({ provider: 'gemini', apiKey: 'AIzaXXXX-0000' });
  check('storage 잠금 중 write 거부 · A 저장소 원문 보존', JSON.parse(env.localStorage.getItem('hse.userApiKey.v2.user-A')).apiKey === 'AIzaAAAA-1111' && B.gate.active === true);

  /* 새 값이 A 세션 JSON 이어도 "A가 아닌 확정 상태"가 아니므로 유지 */
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', JSON.stringify(makeSession('user-A'))));
  await tick(70);
  check('storage newValue 가 A 세션 JSON 이어도 → 이전 소유자 A 그대로이므로 잠금 유지', B.gate.active === true && Object.keys(S.payload()).length === 0);

  /* 새 값이 B 인데 이 탭 세션은 아직 A → 기대 UID 불일치로 유지 */
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', JSON.stringify(makeSession('user-B'))));
  await tick(70);
  check('storage newValue=B 인데 세션은 아직 A → 기대 UID 불일치로 잠금 유지 · B/A 키 미노출', B.gate.active === true && Object.keys(S.payload()).length === 0 && B.currentOwner() === '');
  env.holder.uid = 'user-B';
  B.refreshSession();
  check('세션이 B 로 확인된 뒤에만 해제 · B 키만 반환', B.gate.active === false && B.currentOwner() === 'user-B' && S.payload().userKey.apiKey === 'AIzaBBBB-2222');

  /* 다른 탭 로그아웃(명시적 null) → 게스트로만 해제 */
  env.holder.uid = null;
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', null));
  await tick(70);
  check('storage newValue null + 세션 null → 게스트로 해제 · 계정 키 미노출(게스트 키만)', B.gate.active === false && B.currentOwner() === '' && S.state().authState === 'confirmed-guest' && S.payload().userKey && S.payload().userKey.apiKey === 'AIzaGUEST-0000');

  /* 세대 검증 — storage 재동기화 대기 중 새 전환(logout)이 시작되면 낡은 storage 확인은 무시 */
  const env2 = newByok({ authUid: 'user-A' });
  env2.B.refreshSession();
  env2.ctx.dispatchEvent(storageEvent('sb-test-auth-token', 'changed'));
  env2.B.resetAccountView('logout', 'user-A');
  env2.holder.uid = null;
  await tick(70);
  check('낡은 storage 재동기화(세대 불일치)가 새 logout 잠금을 풀지 않는다', env2.B.gate.active === true && Object.keys(env2.S.payload()).length === 0);
  await env2.B.refreshSession();
  check('logout 잠금은 명시적 세션 null 확인 시에만 해제', env2.B.gate.active === false && env2.S.state().authState === 'confirmed-guest');
}

/* ============================================================ EDU / RISK ============================================================ */
const EDU_BRIDGE = `
  window.__edu = {
    state: state, transitionGate: transitionGate, currentUid: currentUid,
    refreshSession: refreshSession, markDone: markDone, isDone: isDone, saveStore: saveStore, loadStoreForOwner: loadStoreForOwner,
    bindAccountSyncListeners: bindAccountSyncListeners, resetAccountView: resetAccountView, onAccountChange: onAccountChange,
    setSession: function (s) { state.session = s; }, setSb: function (sb) { state.sb = sb; }
  };
`;
const RISK_BRIDGE = `
  window.__risk = {
    state: state, transitionGate: transitionGate, currentUid: currentUid,
    refreshSession: refreshSession, modDone: modDone, modStore: modStore, saveStore: saveStore, loadStoreForOwner: loadStoreForOwner,
    bindAccountSyncListeners: bindAccountSyncListeners, resetAccountView: resetAccountView, onAccountChange: onAccountChange,
    setSession: function (s) { state.session = s; }, setSb: function (sb) { state.sb = sb; }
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
  return JSON.stringify({ v: 3, ownerId: 'user-A', savedAt: '2026-12-23T00:00:00.000Z', store: { v: 3, courses: { hire8: { started: '2026-12-01T00:00:00.000Z', modules: { 1: { done: true, score: 100 } } } }, certs: [], migrated: true } });
}
function seedEduGuest() {
  return JSON.stringify({ v: 3, guest: true, savedAt: '2026-12-23T00:00:00.000Z', store: { v: 3, courses: { hire8: { started: '2026-12-01T00:00:00.000Z', modules: { 5: { done: true, score: 100 } } } }, certs: [], migrated: true } });
}
function seedRiskA() {
  return JSON.stringify({ v: 2, ownerId: 'user-A', savedAt: '2026-12-23T00:00:00.000Z', store: { v: 2, modules: { 'A-02': { last: 1, watched: {}, done: false, quizScore: null, practice: {}, checklist: [] } }, settings: { voice: 'hyunsu', rate: 1, autoNext: true } } });
}
function seedRiskGuest() {
  return JSON.stringify({ v: 2, guest: true, savedAt: '2026-12-23T00:00:00.000Z', store: { v: 2, modules: { 'G-01': { last: 1, watched: {}, done: true, quizScore: 9, practice: {}, checklist: [] } }, settings: { voice: 'hyunsu', rate: 1, autoNext: true } } });
}

function newEdu(opts = {}) {
  const supaEnv = opts.noSb ? null : makeSupabaseEnv({ session: opts.session || null });
  const env = createContext({
    readyState: 'loading', ids: EDU_IDS,
    localStorage: makeStorage(opts.seed), sessionStorage: makeStorage(),
    supaEnv: supaEnv || undefined, supabase: opts.noSb ? null : undefined
  });
  runCode(env.context, EDU_SRC, 'js/edu.js');
  return { ...env, supaEnv, E: env.ctx.__edu };
}
function newRisk(opts = {}) {
  const supaEnv = opts.noSb ? null : makeSupabaseEnv({ session: opts.session || null });
  const env = createContext({
    readyState: 'loading', ids: RISK_IDS,
    localStorage: makeStorage(opts.seed), sessionStorage: makeStorage(),
    supaEnv: supaEnv || undefined, supabase: opts.noSb ? null : undefined
  });
  runCode(env.context, RISK_SRC, 'js/risk.js');
  return { ...env, supaEnv, R: env.ctx.__risk };
}

section('E1. EDU FIX03(2) — 무잠금 상태의 refreshSession 에서 !sb 도 세션 확인 실패(fail-closed) · guest 확정 금지');
{
  const env = newEdu({ noSb: true, seed: { 'hsehub.edu.v3.guest': seedEduGuest() } });
  const E = env.E;
  E.bindAccountSyncListeners();
  await E.refreshSession(); await flush(5);
  check('!sb (Supabase 클라이언트 없음) → 게스트 확정 안 함 · accountUid null · storeOwner null', E.state.accountUid === null && E.state.storeOwner === null && E.transitionGate.active === false);
  check('!sb → 게스트 저장소를 메모리로 불러오지 않음(guest 진도 미로드)', E.state.storeOwner === null && (!E.state.store || Object.keys(E.state.store.courses).length === 0));
  check('!sb → 저장 배지 “로그인 확인 중…”', String(env.dom.ensure('storageText').textContent).indexOf('로그인 확인') >= 0);
  check('!sb → 게스트 진도 쓰기·저장 거부', E.markDone('hire8', 3, 100) === false && E.saveStore() === false);
  /* 초기 화면처럼 게스트 저장소를 읽어 두었더라도 세션 확인 전(null)에는 쓰기 거부(fail-closed) */
  E.loadStoreForOwner('');
  check('세션 확인 전 게스트 저장소 표시만 되고 쓰기·저장은 거부', E.markDone('hire8', 3, 100) === false && E.saveStore() === false);
  check('!sb → 게스트 저장소 원문 보존', JSON.parse(env.localStorage.getItem('hsehub.edu.v3.guest')).store.courses.hire8.modules[5].done === true);

  /* 로그인 A 확인 뒤 Supabase 클라이언트가 사라진 경우에도 A 를 계속 보여 주지 않는다 */
  const env2 = newEdu({ seed: { 'hsehub.edu.v3.user-A': seedEduA() } });
  const E2 = env2.E;
  env2.supaEnv.session = makeSession('user-A');
  await E2.refreshSession(); await flush(5);
  check('준비: 로그인 A 확인 → A 진도 로드', E2.state.accountUid === 'user-A' && E2.isDone('hire8', 1));
  E2.setSb(null); env2.ctx.supabase = null;   /* Supabase 클라이언트 소실 */
  await E2.refreshSession(); await flush(5);
  check('세션 확인 중 !sb → A 데이터 비움(fail-closed) · accountUid null · storeOwner null', E2.state.accountUid === null && E2.state.storeOwner === null && !E2.isDone('hire8', 1));
  check('!sb 실패 후 배지 “로그인 확인 중…”', String(env2.dom.ensure('storageText').textContent).indexOf('로그인 확인') >= 0);
}

section('R1. RISK FIX03(2) — 무잠금 상태의 refreshSession 에서 !sb 도 fail-closed · guest 확정 금지');
{
  const env = newRisk({ noSb: true, seed: { 'hsehub.risk.v2.guest': seedRiskGuest() } });
  const R = env.R;
  R.bindAccountSyncListeners();
  await R.refreshSession(); await flush(5);
  check('!sb → 게스트 확정 안 함 · accountUid null · storeOwner null', R.state.accountUid === null && R.state.storeOwner === null);
  check('!sb → 게스트 저장소 미로드(G-01 미표시)', R.state.storeOwner === null && (!R.state.store || Object.keys(R.state.store.modules).length === 0));
  check('!sb → 배지 “로그인 확인 중…”', String(env.dom.ensure('storageText').textContent).indexOf('로그인 확인') >= 0);
  check('!sb → 게스트 진도 저장 거부', R.saveStore() === false);
  R.loadStoreForOwner('');
  check('세션 확인 전 게스트 저장소 표시만 되고 저장은 거부', R.saveStore() === false);

  const env2 = newRisk({ seed: { 'hsehub.risk.v2.user-A': seedRiskA() } });
  const R2 = env2.R;
  env2.supaEnv.session = makeSession('user-A');
  await R2.refreshSession(); await flush(5);
  check('준비: 로그인 A 확인 → A 모듈 로드', R2.state.accountUid === 'user-A' && R2.state.storeOwner === 'user-A', 'owner=' + R2.state.storeOwner);
  R2.setSb(null); env2.ctx.supabase = null;   /* Supabase 클라이언트 소실 */
  await R2.refreshSession(); await flush(5);
  check('세션 확인 중 !sb → A 데이터 비움(fail-closed)', R2.state.accountUid === null && R2.state.storeOwner === null && Object.keys(R2.state.store.modules).length === 0);
}

section('E2. EDU — storage 전환에서 이전 계정 A 가 남아 있으면 게이트를 해제하지 않는다 (세대·기대 UID)');
{
  const env = newEdu({ seed: { 'hsehub.edu.v3.user-A': seedEduA() } });
  const E = env.E;
  E.bindAccountSyncListeners();
  env.supaEnv.session = makeSession('user-A');
  await E.refreshSession(); await flush(5);
  E.markDone('hire8', 2, 100);
  check('준비: A 로그인 · A 진도', E.state.accountUid === 'user-A' && E.isDone('hire8', 1) && E.isDone('hire8', 2));

  /* 다른 탭 토큰 변경 — 이 탭 getSession 은 아직 A */
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', 'changed'));
  check('auth 토큰 storage 이벤트 즉시 게이트 잠금 · 화면 store 초기화', E.transitionGate.active === true && E.state.storeOwner === null && Object.keys(E.state.store.courses).length === 0);
  await flush(15);
  check('세션이 아직 A → 게이트 유지 · A 진도 미복원', E.transitionGate.active === true && E.state.accountUid === null && !E.isDone('hire8', 1) && E.state.storeOwner === null);
  check('잠금 중 A 진도 쓰기·저장 거부', E.markDone('hire8', 3, 100) === false && E.saveStore() === false);
  check('A 저장소는 원문 보존', JSON.parse(env.localStorage.getItem('hsehub.edu.v3.user-A')).store.courses.hire8.modules[1].done === true);

  /* 새 값이 A 세션 JSON 이어도 이전 소유자 A 그대로이므로 잠금 유지 */
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', JSON.stringify(makeSession('user-A'))));
  await flush(15);
  check('storage newValue 가 A 세션이어도 → 이전 소유자와 같으므로 잠금 유지', E.transitionGate.active === true && E.state.accountUid === null && !E.isDone('hire8', 1));

  /* 새 값이 B 인데 이 탭 세션은 아직 A → 기대 UID 불일치로 잠금 유지 */
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', JSON.stringify(makeSession('user-B'))));
  await flush(15);
  check('storage newValue=B + 세션 A → 기대 UID 불일치로 잠금 유지 · A/B 데이터 미표시', E.transitionGate.active === true && E.state.accountUid === null && !E.isDone('hire8', 1));

  /* 세션이 B 로 확인되면 B 로만 전환 */
  env.supaEnv.session = makeSession('user-B');
  await E.refreshSession(); await flush(5);
  check('세션 B 확인 후에만 해제 · A 진도 없음(B 저장소)', E.transitionGate.active === false && E.state.accountUid === 'user-B' && E.state.storeOwner === 'user-B' && !E.isDone('hire8', 1));
  check('A 저장소 보존', JSON.parse(env.localStorage.getItem('hsehub.edu.v3.user-A')).store.courses.hire8.modules[2].done === true);

  /* 다른 탭 로그아웃(명시적 null) → 게스트로 복구 */
  env.supaEnv.session = null;
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', null));
  await flush(15);
  check('storage newValue null + 세션 null → 게스트로 복구 · A 진도 미노출', E.transitionGate.active === false && E.state.accountUid === '' && E.state.storeOwner === '' && !E.isDone('hire8', 1));

  /* 게스트(이전 소유자 '')에서 다른 탭이 A 로 로그인(storage newValue=A) → 기대 UID A·세션 A 일치로만 A 복구 */
  env.supaEnv.session = makeSession('user-A');
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', JSON.stringify(makeSession('user-A'))));
  await flush(15);
  check('게스트에서 storage newValue=A + 세션 A → 기대 UID A 일치 시에만 A 복구', E.transitionGate.active === false && E.state.accountUid === 'user-A' && E.isDone('hire8', 1) && E.isDone('hire8', 2));
}

section('R2. RISK — storage 전환에서 이전 계정 A 가 남아 있으면 게이트를 해제하지 않는다');
{
  const env = newRisk({ seed: { 'hsehub.risk.v2.user-A': seedRiskA() } });
  const R = env.R;
  R.bindAccountSyncListeners();
  env.supaEnv.session = makeSession('user-A');
  await R.refreshSession(); await flush(5);
  check('준비: A 로그인', R.state.accountUid === 'user-A');

  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', 'changed'));
  check('auth 토큰 storage 이벤트 즉시 게이트 잠금', R.transitionGate.active === true && R.state.storeOwner === null);
  await flush(15);
  check('세션 A 그대로 → 게이트 유지 · A 저장소 미로드', R.transitionGate.active === true && R.state.accountUid === null && R.state.storeOwner === null && Object.keys(R.state.store.modules).length === 0);

  env.supaEnv.session = null;
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', null));
  await flush(15);
  check('명시적 null storage → 게스트 복구 · A 데이터 미노출', R.transitionGate.active === false && R.state.accountUid === '' && R.state.storeOwner === '');
}

console.log('\n============================================================');
console.log(`FIX03 경계 검증 결과: ${out.passed} / ${out.passed + out.failed} PASS, 실패 ${out.failed}  (js-dir: ${JS_DIR})`);
if (out.failed) { console.log('실패 목록:'); out.failures.forEach((f) => console.log(' - ' + f)); }
process.exit(out.failed ? 1 : 0);
