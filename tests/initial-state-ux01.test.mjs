/**
 * HSE-INITIAL-STATE-UX-01 — 초기 상태·게스트 노출 UX 오프라인 단위 검증 (Node vm)
 *
 *   node tests/initial-state-ux01.test.mjs
 *
 * 실제 js/auth.js · js/workspace.js · js/jsa.js · js/edu.js · js/risk.js 소스를 vm 에서 실행하고
 * DOM · localStorage · Supabase 만 가짜로 둔다. 외부 네트워크·실제 DB·실제 계정·운영 데이터 0.
 *
 * 검증 축:
 *  A. auth.js — auth_pending / guest / member / error 상태, 확인 전 클릭 경계(로그인 CTA 숨김), hse:auth-state 이벤트
 *  B. workspace.js — 소유자 검증 읽기(legacy 공용 캐시 무시), data pending / error / actual empty, epoch(A→B)
 *  C. jsa.js — 저장소 배지·이력 목록의 pending / error / empty 구분과 재시도 경로
 *  D. edu.js · risk.js — 세션 확인 전 게스트 진도 대신 중립 확인 셸(오류 시 다시 확인)
 */
import {
  ROOT, makeChecker, deferred, flush, makeStorage, makeSession, makeSupabaseEnv, makeEl,
  createContext, runCode, readSrc, injectBridge
} from './isolation-harness.mjs';

const { out, check, section } = makeChecker();

/* ============================================================ A. auth.js */
const AUTH_RAW = readSrc('js/auth.js');
const AUTH_BRIDGE = `
  window.__authT = { state: state, authPhase: authPhase, retryAuth: retryAuth, boot: boot, paintBadge: paintBadge };
`;
const AUTH_SRC = injectBridge(AUTH_RAW, AUTH_BRIDGE);

function newAuth(opts = {}) {
  const supa = makeSupabaseEnv(opts.supa || {});
  if (opts.gate) supa.getSessionGate = opts.gate;
  if (opts.authError) supa.getSessionError = opts.authError;
  if (opts.session) supa.session = opts.session;
  if (opts.rpc) {
    supa.client.rpc = (name, args) => {
      const v = opts.rpc(name, args);
      return Promise.resolve({ data: v === undefined ? null : v, error: null });
    };
  }
  const env = createContext({
    readyState: 'loading', pathname: '/index.html', ids: ['hauthModal', 'toastContainer', 'uhAccountMenu'],
    localStorage: makeStorage(opts.seed), supaEnv: supa
  });
  const badge = makeEl('badge'); const text = makeEl('roletext');
  badge.querySelector = (sel) => (sel === '[data-hb-role-text]' ? text : null);
  env.ctx.document.querySelectorAll = (sel) => (sel === '[data-hb-role-badge]' ? [badge] : []);
  env.ctx.document.querySelector = () => null;
  const authEvents = [];
  env.ctx.document.addEventListener('hse:auth-state', (e) => authEvents.push(e.detail && e.detail.phase));
  runCode(env.context, AUTH_SRC, 'js/auth.js');
  env.ctx.document.dispatchEvent({ type: 'DOMContentLoaded' });
  return { ...env, supa, badge, text, authEvents, A: env.ctx.HSEAuth, T: env.ctx.__authT };
}
function clickBadge(env) {
  env.ctx.document.dispatchEvent({
    type: 'click',
    target: { closest: (sel) => (sel === '[data-hb-role-badge]' ? env.badge : null) },
    preventDefault() {}
  });
}
function clickLoginLink(env) {
  env.ctx.document.dispatchEvent({
    type: 'click',
    target: { closest: (sel) => (sel === '[data-hse-login]' ? { getAttribute() { return null; } } : null) },
    preventDefault() {}
  });
}

section('A1. auth.js — 확인 전(auth_pending) 중립 확인 셸 · 로그인 CTA 비활성');
{
  const gate = deferred();
  const env = newAuth({ gate, session: null });
  await flush();
  check('초기 authState = auth_pending', env.A.authState() === 'auth_pending', env.A.authState());
  check('배지 data-state=checking', env.badge.getAttribute('data-state') === 'checking', env.badge.getAttribute('data-state'));
  check('배지 문구 = 확인 중 (로그인/게스트 단정 없음)', env.text.textContent === '확인 중', env.text.textContent);
  check('배지 aria-busy=true · aria-disabled=true', env.badge.getAttribute('aria-busy') === 'true' && env.badge.getAttribute('aria-disabled') === 'true');
  clickBadge(env);
  check('확인 전 배지 클릭 → 로그인 모달 열리지 않음', env.A.isOpen() === false);
  clickLoginLink(env);
  check('확인 전 [data-hse-login] 클릭 → 로그인 모달 열리지 않음', env.A.isOpen() === false);
  check('hse:auth-state 이벤트 = [auth_pending]', JSON.stringify(env.authEvents) === JSON.stringify(['auth_pending']), JSON.stringify(env.authEvents));

  gate.resolve();
  await flush();
  check('명시적 null 세션 확인 → authState = guest', env.A.authState() === 'guest', env.A.authState());
  check('guest 확정 후 배지 = 로그인 · data-state=guest', env.text.textContent === '로그인' && env.badge.getAttribute('data-state') === 'guest');
  check('hse:auth-state 이벤트에 guest 추가(중복 없음)', JSON.stringify(env.authEvents) === JSON.stringify(['auth_pending', 'guest']), JSON.stringify(env.authEvents));
  clickBadge(env);
  check('guest 확정 후에만 배지 클릭 → 로그인 모달 열림', env.A.isOpen() === true);
}

section('A2. auth.js — verified member(등급 확인) · 계정 전환 · 로그아웃 중립 셸');
{
  const env = newAuth({
    session: makeSession('user-A'),
    rpc: (name) => (name === 'sync_my_member_profile' ? { role: 'member' } : null)
  });
  await flush();
  check('세션 확인 후 authState = member', env.A.authState() === 'member', env.A.authState());
  check('회원 배지에 등급 표시 · data-state=member', /정회원/.test(env.text.innerHTML) && env.badge.getAttribute('data-state') === 'member', env.text.innerHTML);
  check('회원 세션에서 role=member·roleReady=true', env.A.role() === 'member' && env.A.roleReady() === true);
  check('이벤트 순서 = [auth_pending, member]', JSON.stringify(env.authEvents) === JSON.stringify(['auth_pending', 'member']), JSON.stringify(env.authEvents));
  /* 로그아웃 시작 → 즉시 중립 확인 셸(이전 계정 이름이 남지 않는다) */
  const p = env.A.logout();
  check('로그아웃 시작 즉시 authState=auth_pending · 배지 이름 제거', env.A.authState() === 'auth_pending' && env.text.textContent === '확인 중', env.A.authState() + '/' + env.text.textContent);
  await p; await flush();
  check('로그아웃 완료 → guest · 배지 로그인', env.A.authState() === 'guest' && env.text.textContent === '로그인', env.A.authState() + '/' + env.text.textContent);
}

section('A3. auth.js — error(확인 실패)는 게스트로 단정하지 않고 재시도 경로 제공');
{
  const env = newAuth({ session: makeSession('user-A'), authError: { message: 'network' } });
  await flush();
  check('getSession 오류 → authState = error', env.A.authState() === 'error', env.A.authState());
  check('배지 data-state=error · 문구에 다시 시도', env.badge.getAttribute('data-state') === 'error' && /다시 시도/.test(env.text.textContent), env.text.textContent);
  check('게스트 문구(로그인)로 그리지 않음', env.text.textContent !== '로그인');
  const before = env.supa.getSessionCalls;
  clickBadge(env);
  await flush();
  check('실패 배지 클릭 → 다시 확인(getSession 재호출)', env.supa.getSessionCalls > before, String(env.supa.getSessionCalls) + '>' + before);
  check('재시도 중 로그인 모달을 열지 않음', env.A.isOpen() === false);
  env.supa.getSessionError = null;
  clickBadge(env);
  await flush();
  check('재시도 성공 → member 확정', env.A.authState() === 'member', env.A.authState());
}

/* ============================================================ B. workspace.js */
const WS_RAW = readSrc('js/workspace.js');
const WS_BRIDGE = `
  window.__ws = {
    S: S, renderHome: renderHome, renderJsa: renderJsa, renderEdu: renderEdu, renderClass: renderClass,
    renderPosts: renderPosts, jsaDocs: jsaDocs, readWorkspaceJsa: readWorkspaceJsa,
    readEduStore: readEduStore, readRiskStore: readRiskStore, lectures: lectures, eduProgress: eduProgress,
    riskProgress: riskProgress, loadJsaRemote: loadJsaRemote, loadCatalog: loadCatalog,
    resetWorkspaceData: resetWorkspaceData, retryData: retryData, currentUid: currentUid
  };
`;
const WS_SRC = injectBridge(WS_RAW, WS_BRIDGE);
const WS_IDS = ['workspaceView', 'wsContinueList', 'wsHomeClass', 'wsHomeClassHint', 'wsClassList', 'wsClassHint',
  'wsClassReco', 'wsJsaList', 'wsEduList', 'wsSavedList', 'wsChemList', 'wsPostList', 'wsHomeClassHint'];

const EDU_CAT = {
  courses: [
    { id: 'c1', title: '과정1', modules: [{ no: 1, title: '1교시' }, { no: 2, title: '2교시' }] },
    { id: 'hire8', title: '채용시 교육', modules: [{ no: 1, title: '공통1' }] }
  ],
  extras: [], regular: [], pro: { courses: [] }
};
function eduEnv(uid, store, extra) {
  return JSON.stringify(Object.assign(uid
    ? { v: 3, ownerId: uid, savedAt: '2026-12-27T00:00:00.000Z', store }
    : { v: 3, guest: true, savedAt: '2026-12-27T00:00:00.000Z', store }, extra || {}));
}
function riskEnv(uid, store) {
  return JSON.stringify(uid ? { v: 2, ownerId: uid, store } : { v: 2, guest: true, store });
}
function jsaEnv(uid, docs) {
  return JSON.stringify({ v: 2, ownerId: uid, savedAt: '2026-12-27T00:00:00.000Z', docs });
}

function newWs(opts = {}) {
  const supa = makeSupabaseEnv(opts.supa || {});
  if (opts.supa && opts.supa.selectGates) supa.selectGates = opts.supa.selectGates;
  if (opts.supa && opts.supa.selectError) supa.selectError = opts.supa.selectError;
  if (opts.supa && opts.supa.session) supa.session = opts.supa.session;
  const uid = opts.uid === undefined ? 'user-A' : opts.uid;
  const fetch = opts.fetch || (() => Promise.resolve({ ok: true, json: () => Promise.resolve(EDU_CAT) }));
  const env = createContext({
    readyState: 'loading', pathname: '/index.html', ids: WS_IDS,
    localStorage: makeStorage(opts.seed), supaEnv: supa, fetch
  });
  env.ctx.HSEAuth = {
    session: () => (uid ? makeSession(uid) : null),
    sessionReady: () => true,
    role: () => 'member',
    roleReady: () => true,
    authState: () => (uid ? 'member' : 'guest'),
    client: () => supa.client
  };
  env.ctx.HB = { session: () => (uid ? makeSession(uid) : null), client: () => supa.client, role: () => 'member', roleText: () => '정회원' };
  env.ctx.HU = { wsAllowed: () => !!uid };
  env.ctx.window.HSW = null;
  env.ctx.document.readyState = 'loading';
  runCode(env.context, WS_SRC, 'js/workspace.js');
  env.ctx.document.dispatchEvent({ type: 'DOMContentLoaded' });   /* boot: workspaceView 존재 → 리스너 등록 */
  const W = env.ctx.__ws;
  W.S.view = 'workspace';
  return { ...env, supa, W, els: env.dom.els };
}

section('B1. workspace.js — 소유자 검증 읽기(legacy 공용 캐시·다른 계정 키 무시)');
{
  const seed = {
    /* legacy 공용 캐시 — 읽지 않아야 한다 */
    'hse.jsa.cache.v1': JSON.stringify([{ id: 'A-legacy', ownerId: 'user-A', meta: { taskName: 'Legacy A' }, updatedAt: '2026-12-01T00:00:00Z' }]),
    'hsehub.edu.v2': JSON.stringify({ courses: { c1: { modules: { 1: { done: true } } } }, certs: [{ no: 'LEGACY' }] }),
    'hsehub.risk.v1': JSON.stringify({ modules: { M1: { done: true } } }),
    'hse.jsa.docs.v1': JSON.stringify([{ id: 'g-owned', ownerId: 'user-A', meta: { taskName: '게스트 키에 남은 A' } }, { id: 'g-clean', meta: { taskName: '진짜 게스트' } }]),
    /* A 본인 키 */
    'hse.jsa.cache.v2.user-A': jsaEnv('user-A', [{ id: 'A-doc', ownerId: 'user-A', meta: { taskName: 'A 작업', docNo: 'A-001', rev: '1' }, updatedAt: '2026-12-26T00:00:00Z' }]),
    'hsehub.edu.v3.user-A': eduEnv('user-A', { courses: { c1: { modules: { 1: { done: true } } } }, certs: [] }),
    'hsehub.risk.v2.user-A': riskEnv('user-A', { modules: { M1: { done: true } } }),
    /* B 본인 키 */
    'hse.jsa.cache.v2.user-B': jsaEnv('user-B', [{ id: 'B-doc', ownerId: 'user-B', meta: { taskName: 'B 작업' }, updatedAt: '2026-12-26T00:00:00Z' }]),
    'hsehub.edu.v3.user-B': eduEnv('user-B', { courses: {}, certs: [] }),
    'hsehub.risk.v2.user-B': riskEnv('user-B', { modules: {} }),
    /* 위조 봉투: ownerId 는 B 인데 내부 store 에 A 소유자 필드 */
    'hsehub.edu.v3.user-B2': eduEnv('user-B2', { courses: { c1: { modules: { 1: { done: true } }, ownerId: 'user-A' } }, certs: [] })
  };
  const A = newWs({ uid: 'user-A', seed });
  await A.W.loadCatalog();
  check('A: 로컬 JSA 목록에 legacy 공용 캐시 문서 없음', A.W.readWorkspaceJsa('user-A').map((d) => d.id).join(',') === 'A-doc', A.W.readWorkspaceJsa('user-A').map((d) => d.id).join(','));
  check('A: lecture 진도는 A v3 저장소에서만(legacy v2 무시)', A.W.lectures().length === 1 && A.W.lectures()[0].done === 1, JSON.stringify(A.W.lectures().map((L) => L.id + ':' + L.done)));
  check('A: risk 진도는 A v2 저장소에서만(legacy v1 무시)', A.W.riskProgress().done === 1);
  check('A: 게스트 저장소의 소유자 남은 문서(g-owned)는 게스트로도 안 읽힘', A.W.jsaDocs().every((d) => d.id !== 'g-owned'));

  const B = newWs({ uid: 'user-B', seed });
  await B.W.loadCatalog();
  check('B: B JSA 목록에 A 문서·legacy 없음', B.W.readWorkspaceJsa('user-B').map((d) => d.id).join(',') === 'B-doc');
  check('B: B edu 진도에 A c1 진도 없음', B.W.lectures().length === 0, JSON.stringify(B.W.lectures()));
  check('B: B risk 진도 0(실제 B 저장소 기준)', B.W.riskProgress().done === 0);
  const B2 = newWs({ uid: 'user-B2', seed });
  await B2.W.loadCatalog();
  check('B2: 봉투 내부 소유자 불일치(fail-closed) → edu 진도 0', B2.W.readEduStore('user-B2') === null && B2.W.lectures().length === 0);
  check('소유자 없는 읽기(uid 없음) → JSA 캐시 읽지 않음', A.W.readWorkspaceJsa('').length === 0);
}

section('B2. workspace.js — 내 JSA 탭: pending → error(재시도) → 성공 후에만 actual empty');
{
  const gate = deferred();
  const env = newWs({ uid: 'user-A', seed: {}, supa: { session: makeSession('user-A'), selectGates: [gate] } });
  env.W.S.tab = 'jsa';
  env.W.renderJsa();
  const box = env.els.get('wsJsaList');
  check('조회 완료 전: data-data-state=pending', box.getAttribute('data-data-state') === 'pending', box.getAttribute('data-data-state'));
  check('조회 완료 전: "불러오는 중"만 표시 · "없습니다"·"0건" 없음', /불러오는 중/.test(box.innerHTML) && !/없습니다|0건/.test(box.innerHTML), box.innerHTML.slice(0, 120));
  gate.resolve();
  await flush(); await flush();
  check('성공 + 실제 0건: data-data-state=ok 후에만 빈 상태', box.getAttribute('data-data-state') === 'ok' && /저장된 JSA가 없습니다/.test(box.innerHTML));
}
{
  const env = newWs({ uid: 'user-A', seed: {}, supa: { session: makeSession('user-A'), selectError: { jsa_documents: { message: '모의 조회 실패' } } } });
  env.W.S.tab = 'jsa';
  env.W.renderJsa();
  await flush(); await flush();
  const box = env.els.get('wsJsaList');
  check('조회 실패: data-data-state=error · 빈 상태 문구 없음', box.getAttribute('data-data-state') === 'error' && !/저장된 JSA가 없습니다/.test(box.innerHTML), box.getAttribute('data-data-state'));
  check('조회 실패: 재시도 버튼(data-ws-retry=jsa)', /data-ws-retry="jsa"/.test(box.innerHTML) && /다시 시도/.test(box.innerHTML));
  env.supa.selectError = null;
  env.W.retryData('jsa');
  await flush(); await flush();
  check('재시도 성공 → 실제 0건 빈 상태 표시', box.getAttribute('data-data-state') === 'ok' && /저장된 JSA가 없습니다/.test(box.innerHTML));
}

section('B3. workspace.js — epoch: A 조회 중 B 로 전환하면 늦은 A 응답을 버린다');
{
  const gate = deferred();
  const seed = { 'hse.jsa.cache.v2.user-B': jsaEnv('user-B', [{ id: 'B-doc', ownerId: 'user-B', meta: { taskName: 'B 작업' }, updatedAt: '2026-12-26T00:00:00Z' }]) };
  const env = newWs({
    uid: 'user-A', seed,
    supa: { session: makeSession('user-A'), tables: { jsa_documents: [{ id: 'A-remote', user_id: 'user-A', doc_no: 'A-1', job_title: 'A 비밀 작업', status: 'draft', updated_at: '2026-12-26T00:00:00Z' }] }, selectGates: [gate] }
  });
  env.W.S.tab = 'jsa';
  env.W.renderJsa();                       /* A 조회 시작(지연) */
  /* B 로 전환 */
  env.ctx.HSEAuth.session = () => makeSession('user-B');
  env.W.resetWorkspaceData();
  env.W.renderJsa();
  /* B 조회는 별도 게이트가 없어 즉시 완료 */
  await flush(); await flush();
  check('B 화면에 A 원격 문서 없음', !/A 비밀 작업/.test(env.els.get('wsJsaList').innerHTML) && !/A-remote/.test(JSON.stringify(env.W.S.jsaRemote || [])));
  gate.resolve();
  await flush(); await flush();
  check('늦게 도착한 A 응답이 B 상태를 덮어쓰지 않음', !(env.W.S.jsaRemote || []).some((r) => r.id === 'A-remote') && !/A 비밀 작업/.test(env.els.get('wsJsaList').innerHTML));
}

section('B4. workspace.js — 교육 탭: catalog 실패 → error(재시도), 성공 후에만 빈 상태');
{
  let fail = true;
  const fetchStub = () => (fail ? Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve(null) })
    : Promise.resolve({ ok: true, json: () => Promise.resolve(EDU_CAT) }));
  const env = newWs({ uid: 'user-A', seed: {}, fetch: fetchStub });
  env.W.S.tab = 'edu';
  env.W.renderEdu();
  await flush();
  const box = env.els.get('wsEduList');
  check('catalog 실패: data-data-state=error · "수강 기록이 없습니다" 없음', box.getAttribute('data-data-state') === 'error' && !/수강 기록이 없습니다/.test(box.innerHTML));
  check('catalog 실패: 재시도 버튼(data-ws-retry=edu)', /data-ws-retry="edu"/.test(box.innerHTML));
  fail = false;
  env.W.retryData('edu');
  await flush(); await flush();
  check('재시도 성공 + 실제 기록 없음 → 빈 상태 표시', box.getAttribute('data-data-state') === 'ok' && /수강 기록이 없습니다/.test(box.innerHTML));
}

/* ============================================================ C. jsa.js */
const JSA_RAW = readSrc('js/jsa.js');
const JSA_BRIDGE = `
  window.__jsaT = {
    state: state, paintStorage: paintStorage, renderHistory: renderHistory, loadDocs: loadDocs,
    refreshSession: refreshSession, readOwnerCache: readOwnerCache
  };
`;
const JSA_SRC = injectBridge(JSA_RAW, JSA_BRIDGE);
const JSA_IDS = ['storageText', 'storageDot', 'storageLink', 'histAuth', 'histList', 'histCount', 'histQ', 'histStatus', 'histMode', 'simCount'];

function newJsa() {
  const supa = makeSupabaseEnv({});
  const env = createContext({ readyState: 'loading', pathname: '/jsa.html', ids: JSA_IDS, localStorage: makeStorage(), supaEnv: supa });
  runCode(env.context, JSA_SRC, 'js/jsa.js');
  return { ...env, supa, J: env.ctx.__jsaT, els: env.dom.els };
}

section('C1. jsa.js — paintStorage: unknown/failed 를 게스트 모드로 그리지 않는다');
{
  const env = newJsa();
  env.J.state.authState = 'unknown';
  env.J.paintStorage();
  const st = env.els.get('storageText'), ha = env.els.get('histAuth');
  check('unknown: 저장소 확인 중 · 게스트 모드 문구 없음', /저장소 확인 중/.test(st.innerHTML) && !/게스트 모드/.test(st.innerHTML), st.innerHTML);
  check('unknown: histAuth 확인 중', /확인하는 중/.test(ha.innerHTML) && !/게스트 모드/.test(ha.innerHTML), ha.innerHTML);
  env.J.state.authState = 'failed';
  env.J.paintStorage();
  check('failed: 로그인 확인 실패 + 다시 확인 버튼 · 게스트 단정 없음', /로그인 확인 실패/.test(st.innerHTML) && /data-jsa-auth-retry/.test(st.innerHTML) && !/게스트 모드/.test(st.innerHTML));
  env.J.state.authState = 'guest';
  env.J.paintStorage();
  check('guest 확정: 게스트 모드 표시', /게스트 모드/.test(st.innerHTML) && /게스트 모드/.test(ha.innerHTML));
  env.J.state.authState = 'member'; env.J.state.session = makeSession('user-A');
  env.J.paintStorage();
  check('member 확정: 서버 저장 표시', /서버 저장/.test(st.innerHTML) && !/게스트 모드/.test(ha.innerHTML));
}

section('C2. jsa.js — 이력 목록: 조회 완료 전 pending · 실패 error+재시도 · 성공 후에만 empty');
{
  const env = newJsa();
  env.J.state.authState = 'member';
  env.J.state.session = makeSession('user-A');
  env.J.state.docsLoaded = false;
  env.J.renderHistory();
  const box = env.els.get('histList'), cnt = env.els.get('histCount');
  check('docsLoaded 전: data-data-state=pending · 목록 불러오는 중', box.getAttribute('data-data-state') === 'pending' && /불러오는 중/.test(box.innerHTML), box.innerHTML.slice(0, 100));
  check('docsLoaded 전: "0건"·"아직 저장된 JSA가 없습니다" 없음', cnt.textContent === '' && !/아직 저장된 JSA가 없습니다/.test(box.innerHTML));

  env.J.state.docsLoaded = true; env.J.state.docsError = true; env.J.state.docs = [];
  env.J.renderHistory();
  check('조회 실패 + 문서 0: data-data-state=error · 재시도 버튼', box.getAttribute('data-data-state') === 'error' && /data-jsa-retry/.test(box.innerHTML) && /불러오지 못했습니다/.test(box.innerHTML));
  check('조회 실패 + 문서 0: 빈 이력 문구 없음', !/아직 저장된 JSA가 없습니다/.test(box.innerHTML));

  env.J.state.docsError = false;
  env.J.renderHistory();
  check('성공 + 실제 0건: data-data-state=ok · 빈 이력 표시', box.getAttribute('data-data-state') === 'ok' && /아직 저장된 JSA가 없습니다/.test(box.innerHTML));
  check('성공 후 전체 0건·조건 0건 표시', /전체 0건/.test(cnt.textContent), cnt.textContent);
}

section('C3. jsa.js — loadDocs 는 인증 미확정·실패 상태에서 목록을 확정하지 않는다');
{
  const env = newJsa();
  env.J.state.authState = 'failed';
  const r = await env.J.loadDocs();
  check('failed 상태 loadDocs → 빈 목록 확정 안 함(docsLoaded=false, docsError=true)', env.J.state.docsLoaded === false && env.J.state.docsError === true && r.length === 0);
  env.J.state.authState = 'unknown';
  await env.J.loadDocs();
  check('unknown 상태 loadDocs → docsLoaded=false 유지', env.J.state.docsLoaded === false);
}

/* ============================================================ D. edu.js · risk.js */
const EDU_RAW = readSrc('js/edu.js');
const EDU_BRIDGE = `
  window.__eduT = { state: state, dataPending: dataPending, renderDataPending: renderDataPending, route: route, loadStoreForOwner: loadStoreForOwner };
`;
const EDU_SRC = injectBridge(EDU_RAW, EDU_BRIDGE);
const RISK_RAW = readSrc('js/risk.js');
const RISK_BRIDGE = `
  window.__riskT = { state: state, dataPending: dataPending, renderDataPending: renderDataPending, route: route, loadStoreForOwner: loadStoreForOwner };
`;
const RISK_SRC = injectBridge(RISK_RAW, RISK_BRIDGE);

section('D1. edu.js — 세션 확인 전에는 게스트 진도·카탈로그 진행률을 그리지 않고 중립 확인 셸');
{
  const supa = makeSupabaseEnv({});
  const env = createContext({
    readyState: 'loading', pathname: '/edu.html',
    ids: ['viewCatalog', 'viewCourse', 'viewPlayer', 'viewCert', 'courseGrid', 'storageText', 'storageDot', 'courseHead', 'moduleList', 'certHistory', 'certPreview', 'slideInner', 'printRoot', 'certPreviewBox', 'certName', 'certIssueNote', 'settingsModal'],
    localStorage: makeStorage({ 'hsehub.edu.v3.guest': eduEnv('', { courses: { c1: { modules: { 1: { done: true } } } }, certs: [] }) }), supaEnv: supa
  });
  runCode(env.context, EDU_SRC, 'js/edu.js');
  const E = env.ctx.__eduT;
  E.state.cat = EDU_CAT;
  E.state.accountUid = null;
  E.state.authError = false;
  check('accountUid=null → dataPending()=true', E.dataPending() === true);
  E.route();
  const g = env.dom.els.get('courseGrid');
  check('확인 전 라우트: courseGrid data-data-state=pending · 확인 중 문구', g.getAttribute('data-data-state') === 'pending' && /확인하는 중/.test(g.innerHTML), g.innerHTML.slice(0, 100));
  check('확인 전: 게스트 진도(1/2 등)를 그리지 않음', !/1\/2|이수|진도율/.test(g.innerHTML));
  E.state.authError = true;
  E.route();
  check('확인 실패: data-data-state=error · 다시 확인 버튼', g.getAttribute('data-data-state') === 'error' && /EDU\.retryAuth\(\)/.test(g.innerHTML) && /다시 확인/.test(g.innerHTML));
  E.state.accountUid = '';
  check('게스트 확정 후 dataPending()=false', E.dataPending() === false);
  const bootSrc = EDU_RAW.slice(EDU_RAW.indexOf('function boot()'));
  check('edu.js boot 는 세션 확인 전 게스트 저장소를 읽지 않는다', !/loadStoreForOwner\(''\)/.test(bootSrc));
}

section('D2. risk.js — 세션 확인 전에는 게스트 진도를 그리지 않고 중립 확인 셸');
{
  const supa = makeSupabaseEnv({});
  const env = createContext({
    readyState: 'loading', pathname: '/risk.html',
    ids: ['viewHome', 'viewCourse', 'viewModule', 'viewLegal', 'courseGrid', 'resumeBox', 'homeStats', 'levelChips', 'storageText', 'storageDot', 'courseHead', 'courseModules', 'moduleHead', 'moduleBody', 'secNavWrap', 'slideInner'],
    localStorage: makeStorage({ 'hsehub.risk.v2.guest': riskEnv('', { modules: { M1: { done: true } } }) }), supaEnv: supa
  });
  runCode(env.context, RISK_SRC, 'js/risk.js');
  const R = env.ctx.__riskT;
  R.state.cat = { courses: [{ id: 'c1', title: '과정', modules: [{ id: 'M1', title: '모듈1' }] }], levels: [], totals: {} };
  R.state.accountUid = null;
  R.state.authError = false;
  check('accountUid=null → dataPending()=true', R.dataPending() === true);
  R.route();
  const g = env.dom.els.get('courseGrid');
  check('확인 전 라우트: courseGrid data-data-state=pending · 확인 중 문구', g.getAttribute('data-data-state') === 'pending' && /확인하는 중/.test(g.innerHTML), g.innerHTML.slice(0, 100));
  check('확인 전: 0/1·이어서 학습 같은 게스트 진도 표시 없음', !/0\/1|이어서 학습/.test(g.innerHTML));
  R.state.authError = true;
  R.route();
  check('확인 실패: data-data-state=error · 다시 확인 버튼', g.getAttribute('data-data-state') === 'error' && /RISK\.retryAuth\(\)/.test(g.innerHTML) && /다시 확인/.test(g.innerHTML));
  R.state.accountUid = '';
  check('게스트 확정 후 dataPending()=false', R.dataPending() === false);
  const bootSrc = RISK_RAW.slice(RISK_RAW.indexOf('function boot()'));
  check('risk.js boot 는 세션 확인 전 게스트 저장소를 읽지 않는다', !/loadStoreForOwner\(''\)/.test(bootSrc));
}

console.log('\n============================================================');
console.log(` HSE-INITIAL-STATE-UX-01 오프라인 단위 검증: ${out.passed} / ${out.passed + out.failed} PASS, 실패 ${out.failed}`);
console.log('============================================================');
if (out.failed) { console.log('\n실패 목록:'); out.failures.forEach((f) => console.log(' - ' + f)); }
process.exit(out.failed ? 1 : 0);
