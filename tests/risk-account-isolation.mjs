/**
 * Issue #34 ISO-RISK-01 — js/risk.js 계정 간 로컬 진도 격리 독립 모의 검증 (Node vm, 오프라인)
 *
 *   node tests/risk-account-isolation.mjs
 */
import {
  makeChecker, deferred, flush, makeStorage, makeSession, makeSupabaseEnv,
  createContext, runCode, readSrc, injectBridge, storageEvent, CustomEventShim
} from './isolation-harness.mjs';

const RISK_RAW = readSrc('js/risk.js');
const RISK_BRIDGE = `
  window.__risk = {
    state: state,
    loadStoreForOwner: loadStoreForOwner, saveStore: saveStore, readOwnerStore: readOwnerStore, writeOwnerStore: writeOwnerStore,
    validOwnerEnvelope: validOwnerEnvelope, deepOwnerValues: deepOwnerValues, ownerValuesConsistent: ownerValuesConsistent,
    currentUid: currentUid, storeKeyFor: storeKeyFor,
    beginTransition: beginTransition, endTransition: endTransition, transitionGate: transitionGate, inTransition: inTransition,
    resetAccountState: resetAccountState, resetAccountView: resetAccountView, onAccountChange: onAccountChange,
    refreshSession: refreshSession, pullServer: pullServer, pushLearningState: pushLearningState, pushProgress: pushProgress, pushAttempt: pushAttempt,
    bindAccountSyncListeners: bindAccountSyncListeners, resumeAccountView: resumeAccountView, route: route, render: render, renderSlide: renderSlide, modStore: modStore, modDone: modDone,
    setSession: function (s) { state.session = s; },
    setSb: function (sb) { state.sb = sb; },
    setAccountUid: function (u) { state.accountUid = u; },
    setCat: function (c) { state.cat = c; },
    LS_KEY_LEGACY: LS_KEY_LEGACY, LS_PREFIX: LS_PREFIX, LS_GUEST: LS_GUEST
  };
`;
const RISK_SRC = injectBridge(RISK_RAW, RISK_BRIDGE);

const { out, check, section } = makeChecker();

const IDS = ['storageText', 'storageDot', 'viewHome', 'viewCourse', 'viewModule', 'viewLegal', 'viewPlayer',
  'resumeBox', 'courseGrid', 'courseHead', 'courseModules', 'moduleHead', 'moduleBody', 'secNavWrap', 'slideInner'];

function newRisk(opts = {}) {
  const supaEnv = opts.supaEnv || makeSupabaseEnv(opts.supa || {});
  const env = createContext({
    readyState: 'loading',
    pathname: '/risk.html',
    ids: IDS,
    localStorage: opts.localStorage || makeStorage(opts.seed),
    sessionStorage: opts.sessionStorage,
    supaEnv
  });
  runCode(env.context, RISK_SRC, 'js/risk.js');
  return { ...env, supaEnv, R: env.ctx.__risk };
}

async function signIn(env, uid) {
  env.supaEnv.session = makeSession(uid);
  env.R.setSession(makeSession(uid));
  await env.R.refreshSession();
  await flush();
}
async function switchTo(env, uid, reason = 'switch') {
  const prev = env.R.currentUid() || null;
  env.supaEnv.session = uid ? makeSession(uid) : null;
  env.R.onAccountChange(reason, { previousUserId: prev, userId: uid || null });
  await flush(5);
}
function completeModule(R, id, score = 12) {
  const ms = R.modStore(id);
  ms.done = true; ms.quizScore = score;
  return R.saveStore();
}
function envelope(uid, store, extra) {
  return JSON.stringify(Object.assign(uid
    ? { v: 2, ownerId: uid, savedAt: '2026-12-23T00:00:00.000Z', store }
    : { v: 2, guest: true, savedAt: '2026-12-23T00:00:00.000Z', store }, extra || {}));
}

/* ============================================================ */
section('1. 구 공용 캐시(hsehub.risk.v1) 보존 · 계정별 hsehub.risk.v2.<uid> 분리');
{
  const legacyV1 = JSON.stringify({ v: 1, modules: { 'A-02': { last: 5, watched: { 1: true }, done: true, quizScore: 12, practice: { 1: '위반' }, checklist: [true] } }, settings: { voice: 'hyunsu', rate: 1, autoNext: true } });
  const env = newRisk({ seed: { 'hsehub.risk.v1': legacyV1 } });
  const R = env.R;

  R.loadStoreForOwner('');
  check('게스트 초기 store 에 구 공용 v1 진도가 섞이지 않음', !R.state.store.modules['A-02'] && Object.keys(R.state.store.modules).length === 0);
  check('구 공용 v1 은 읽기 후에도 바이트 그대로 보존', env.localStorage.getItem('hsehub.risk.v1') === legacyV1);

  await signIn(env, 'user-A');
  check('로그인 A 확인 후 accountUid=user-A · storeOwner=user-A', R.state.accountUid === 'user-A' && R.state.storeOwner === 'user-A');
  check('A 화면에 구 공용 v1 데이터 자동 귀속 없음', Object.keys(R.state.store.modules).length === 0);
  check('A 저장소 키는 hsehub.risk.v2.user-A', R.storeKeyFor('user-A') === 'hsehub.risk.v2.user-A' && env.localStorage.getItem('hsehub.risk.v2.user-A') === null);

  check('A 모듈 완료 저장', completeModule(R, 'A-02', 11) === true);
  const rawA = JSON.parse(env.localStorage.getItem('hsehub.risk.v2.user-A'));
  check('A 저장 봉투는 v2 · ownerId=user-A · inner store 에 완료', rawA.v === 2 && rawA.ownerId === 'user-A' && rawA.store.modules['A-02'].done === true);
  check('A 저장 후에도 구 공용 v1 원문 보존', env.localStorage.getItem('hsehub.risk.v1') === legacyV1);
  check('A 저장이 게스트 키·B 키로 새지 않음', env.localStorage.getItem('hsehub.risk.v2.guest') === null && env.localStorage.getItem('hsehub.risk.v2.user-B') === null);

  await switchTo(env, 'user-B', 'switch');
  check('B 전환 후 storeOwner=user-B', R.state.storeOwner === 'user-B' && R.state.accountUid === 'user-B');
  check('B 화면에 A 완료 모듈이 섞이지 않음', !R.modDone('A-02') && Object.keys(R.state.store.modules).length === 0);
  completeModule(R, 'A-02', 7);
  const rawB = JSON.parse(env.localStorage.getItem('hsehub.risk.v2.user-B'));
  check('B 저장은 hsehub.risk.v2.user-B 에만 기록(점수 7)', rawB.ownerId === 'user-B' && rawB.store.modules['A-02'].quizScore === 7);
  const rawA2 = JSON.parse(env.localStorage.getItem('hsehub.risk.v2.user-A'));
  check('B 저장 후 A 저장소 그대로(점수 11)', rawA2.ownerId === 'user-A' && rawA2.store.modules['A-02'].quizScore === 11);

  await switchTo(env, 'user-A', 'login');
  check('A 재로그인 시 A 진도만 복원(점수 11)', R.modDone('A-02') && R.state.store.modules['A-02'].quizScore === 11);
  check('구 공용 v1 은 모든 전환 뒤에도 원문 보존', env.localStorage.getItem('hsehub.risk.v1') === legacyV1);
}

/* ============================================================ */
section('2. guest ↔ member 저장소·설정 분리');
{
  const env = newRisk();
  const R = env.R;
  /* Issue #34 FIX03 — 세션 확인 전(null)에는 guest 저장 금지. 명시적 session:null 확인 후 게스트 확정 */
  await signIn(env, null);
  completeModule(R, 'A-02', 6);
  const rawGuest = JSON.parse(env.localStorage.getItem('hsehub.risk.v2.guest'));
  check('게스트 저장은 hsehub.risk.v2.guest 봉투(guest:true, owner 필드 없음)', rawGuest.guest === true && rawGuest.store.modules['A-02'].done === true && !('ownerId' in rawGuest));

  await signIn(env, 'user-A');
  check('로그인 A 화면에 게스트 진도가 섞이지 않음', !R.modDone('A-02'));
  R.state.tts.voice = 'injoon'; R.state.tts.rate = 1.5; R.state.tts.autoNext = false; R.saveStore();
  const rawA = JSON.parse(env.localStorage.getItem('hsehub.risk.v2.user-A'));
  check('A 설정(voice/rate/autoNext)이 A 저장소에 기록', rawA.store.settings.voice === 'injoon' && rawA.store.settings.rate === 1.5 && rawA.store.settings.autoNext === false);

  await switchTo(env, 'user-B', 'switch');
  check('B 는 기본 설정(hyunsu/1x/autoNext true) — A 설정 미유출', R.state.tts.voice === 'hyunsu' && R.state.tts.rate === 1 && R.state.tts.autoNext === true);
  await switchTo(env, 'user-A', 'login');
  check('A 재로그인 시 A 설정 복원', R.state.tts.voice === 'injoon' && R.state.tts.rate === 1.5 && R.state.tts.autoNext === false);
  await switchTo(env, null, 'logout');
  check('로그아웃 후 게스트 진도만(모듈 완료) — A 점수 미노출', R.state.accountUid === '' && R.state.store.modules['A-02'].done === true && R.state.store.modules['A-02'].quizScore === 6);
}

/* ============================================================ */
section('3. 전환 잠금 · 로그아웃 의도 보존 · 중복 이벤트 · 실패 fail-closed');
{
  const env = newRisk();
  const R = env.R;
  await signIn(env, 'user-A');
  completeModule(R, 'A-02', 12);
  R.state.quiz['A-02'] = { answers: { 0: 1 }, submitted: false };
  R.state.player = { open: true, slides: [{ title: 'A' }], slide: 0, watched: { 0: true } };
  env.dom.ensure('courseHead').innerHTML = 'A 진도 100%';
  env.dom.ensure('slideInner').innerHTML = 'A 슬라이드';

  R.resetAccountView('logout');
  check('로그아웃 클릭 즉시 gate active · reason=logout · fromUid=user-A', R.transitionGate.active === true && R.transitionGate.reason === 'logout' && R.transitionGate.fromUid === 'user-A');
  check('즉시 메모리 store·모듈·퀴즈·플레이어 초기화', R.state.storeOwner === null && Object.keys(R.state.store.modules).length === 0 && Object.keys(R.state.quiz).length === 0 && R.state.player.open === false && R.state.mod === null);
  check('즉시 화면 비움(viewPlayer 숨김·viewHome 표시·진도 영역 비움)', env.dom.ensure('viewPlayer').classList.contains('hidden') && !env.dom.ensure('viewHome').classList.contains('hidden') && env.dom.ensure('courseHead').innerHTML === '' && env.dom.ensure('slideInner').innerHTML === '');
  check('저장 배지 “로그인 확인 중…”', env.dom.ensure('storageText').textContent.indexOf('로그인 확인') >= 0);

  const beforeCalls = env.supaEnv.calls.length;
  const ms = R.modStore('A-02'); ms.done = true;   // 잠금 중 메모리 수정 시도
  check('잠금 중 saveStore 차단(false)', R.saveStore() === false);
  R.pullServer(); R.pushProgress('A-02', 12); R.pushAttempt('A-02', 12, 12, true, {}); R.pushLearningState('A-02', 3);
  check('잠금 중 pullServer·push* 원격 호출 없음', env.supaEnv.calls.length === beforeCalls);
  env.dom.ensure('courseHead').innerHTML = 'before-route'; R.route(); R.render(); R.renderSlide();
  check('잠금 중 route·render·renderSlide 그리지 않음', env.dom.ensure('courseHead').innerHTML === 'before-route');
  const rawA = env.localStorage.getItem('hsehub.risk.v2.user-A');
  check('잠금 중 A 저장소 변조 없음', JSON.parse(rawA).store.modules['A-02'].done === true);

  R.onAccountChange('logout', { previousUserId: null, userId: null });
  R.onAccountChange('logout', {});
  env.dom.document.dispatchEvent(new CustomEventShim('hse:account-changed', { detail: { reason: 'logout', previousUserId: null, userId: null } }));
  check('중복 logout 이벤트 후에도 active · reason=logout · fromUid=user-A 유지', R.transitionGate.active === true && R.transitionGate.reason === 'logout' && R.transitionGate.fromUid === 'user-A');

  env.supaEnv.session = makeSession('user-A');
  await R.refreshSession(); await flush(5);
  check('세션 A 그대로 확인 시 게이트 유지(fail-closed)', R.transitionGate.active === true && R.state.session === null && R.state.accountUid === null);
  check('세션 A 재확인 후에도 A 진도·화면 복원 안 됨', R.state.storeOwner === null && Object.keys(R.state.store.modules).length === 0);

  env.supaEnv.session = null;
  await R.refreshSession(); await flush(5);
  check('세션 없음 확인 시 게이트 해제 · 게스트 복구', R.transitionGate.active === false && R.state.accountUid === '' && R.state.storeOwner === '' && R.state.session === null);
  check('게스트 복구 시 A 진도 미노출', Object.keys(R.state.store.modules).length === 0);
  check('A 계정별 저장소 보존', JSON.parse(env.localStorage.getItem('hsehub.risk.v2.user-A')).store.modules['A-02'].done === true);

  env.supaEnv.session = makeSession('user-A');
  R.onAccountChange('login', { previousUserId: null, userId: 'user-A' });
  await flush(10);
  check('명시적 로그인 의도 뒤 게이트 해제 · A 복원', R.transitionGate.active === false && R.state.accountUid === 'user-A' && R.modDone('A-02'));
}

/* ============================================================ */
section('4. 로그아웃 실패 뒤 반복 sync(A) 잠금 유지 · 다른 계정 B 확인 시 전환');
{
  const env = newRisk();
  const R = env.R;
  await signIn(env, 'user-A');
  completeModule(R, 'A-02', 10);
  R.resetAccountView('logout');
  for (let i = 0; i < 3; i++) { env.supaEnv.session = makeSession('user-A'); await R.refreshSession(); await flush(3); }
  check('반복 refreshSession(A) 후에도 잠금 유지 · A 데이터 없음', R.transitionGate.active === true && R.state.accountUid === null && Object.keys(R.state.store.modules).length === 0);
  await switchTo(env, 'user-B', 'switch');
  check('다른 계정 B 세션 확인 시 잠금 해제 · B 로 전환', R.transitionGate.active === false && R.state.accountUid === 'user-B' && !R.modDone('A-02'));
}

/* ============================================================ */
section('5. 늦은 A pullServer 응답 폐기 · 원격 응답 user_id fail-closed');
{
  const supa = {
    session: makeSession('user-A'),
    rlsMode: 'all',
    tables: {
      hse_edu_progress: [
        { user_id: 'user-A', course_id: 'risk-a', module_id: 'risk-a02', quiz_score: 10, completed_at: '2026-12-01T00:00:00Z' },
        { user_id: 'user-B', course_id: 'risk-b', module_id: 'risk-b03', quiz_score: 9, completed_at: '2026-12-02T00:00:00Z' },
        { user_id: null, course_id: 'risk-c', module_id: 'risk-c01', quiz_score: 8, completed_at: '2026-12-02T00:00:00Z' },
        { course_id: 'risk-d', module_id: 'risk-d01', quiz_score: 7, completed_at: '2026-12-02T00:00:00Z' }
      ],
      risk_learning_state: [
        { user_id: 'user-A', module_id: 'risk-a02', last_lesson_no: 9, content_version: '1.0.0', updated_at: '2026-12-01' },
        { user_id: 'user-B', module_id: 'risk-b03', last_lesson_no: 4, content_version: '1.0.0', updated_at: '2026-12-02' },
        { user_id: null, module_id: 'risk-c01', last_lesson_no: 6, content_version: '1.0.0', updated_at: '2026-12-02' },
        { module_id: 'risk-d01', last_lesson_no: 5, content_version: '1.0.0', updated_at: '2026-12-02' }
      ]
    }
  };
  const env = newRisk({ supa });
  const R = env.R;
  env.supaEnv.session = makeSession('user-A');
  R.setSession(makeSession('user-A'));
  const gateA = deferred(), gateA2 = deferred();
  env.supaEnv.selectGates.push(gateA, gateA2);
  const pA = R.refreshSession();
  await flush(3);
  env.supaEnv.selectGates.length = 0;
  env.supaEnv.session = makeSession('user-B');
  R.onAccountChange('switch', { previousUserId: 'user-A', userId: 'user-B' });
  await flush(10);
  check('B 전환 완료 · B 저장소에 B 행만 반영(B-03 done, last=4)', R.state.accountUid === 'user-B' && R.modDone('B-03') && R.state.store.modules['B-03'].last === 4 && !R.modDone('A-02'));
  gateA.resolve(); gateA2.resolve();
  await pA; await flush(10);
  check('늦은 A pull 응답 폐기 — B 화면·저장소에 A 모듈·last 미반영', !R.modDone('A-02') && !R.state.store.modules['A-02'] && R.state.accountUid === 'user-B');
  const rawB = JSON.parse(env.localStorage.getItem('hsehub.risk.v2.user-B'));
  check('B 저장소 파일에도 A 데이터 없음', !rawB.store.modules['A-02']);
  check('null·누락 user_id 원격 행 제외(B: B-03 만)', R.modDone('B-03') && !R.modDone('C-01') && !R.modDone('D-01'));
  check('risk_learning_state null/누락 user_id 행 제외(B-03 last=4 만)', R.state.store.modules['B-03'].last === 4 && !R.state.store.modules['C-01'] && !R.state.store.modules['D-01']);
  const sel1 = env.supaEnv.calls.find((c) => c.table === 'hse_edu_progress' && c.op === 'select');
  const sel2 = env.supaEnv.calls.find((c) => c.table === 'risk_learning_state' && c.op === 'select');
  check('원격 조회 두 select 모두 user_id 컬럼 포함', sel1 && String(sel1.cols).indexOf('user_id') >= 0 && sel2 && String(sel2.cols).indexOf('user_id') >= 0);
}

/* ============================================================ */
section('6. 저장 봉투·쓰기 소유자 일관성 · push 응답 user_id 검증');
{
  const env = newRisk();
  const R = env.R;

  check('정상 계정 봉투(B) 통과', R.validOwnerEnvelope({ v: 2, ownerId: 'B', store: {} }, 'B') === true);
  check('ownerId=B + user_id=A 동시 값 → 거부', R.validOwnerEnvelope({ v: 2, ownerId: 'B', user_id: 'A', store: {} }, 'B') === false);
  check('ownerId=B + owner_id=B 일관 → 통과', R.validOwnerEnvelope({ v: 2, ownerId: 'B', owner_id: 'B', store: {} }, 'B') === true);
  check('ownerId 누락 계정 봉투 → 거부', R.validOwnerEnvelope({ v: 2, store: {} }, 'B') === false);
  check('내부 store 에 user_id=A 잔류(ownerId=B) → 거부', R.validOwnerEnvelope({ v: 2, ownerId: 'B', store: { modules: { 'A-02': { user_id: 'A' } } } }, 'B') === false);
  check('정상 게스트 봉투 통과', R.validOwnerEnvelope({ v: 2, guest: true, store: {} }, '') === true);
  check('게스트 봉투에 owner_id 잔류 → 거부', R.validOwnerEnvelope({ v: 2, guest: true, owner_id: 'A', store: {} }, '') === false);
  check('게스트 내부 store 에 user_id 잔류 → 거부', R.validOwnerEnvelope({ v: 2, guest: true, store: { modules: { 'A-02': { user_id: 'A' } } } }, '') === false);
  check('게스트 봉투를 계정 키로 읽기 → 거부', R.validOwnerEnvelope({ v: 2, guest: true, store: {} }, 'B') === false);

  env.localStorage.setItem('hsehub.risk.v2.user-B', envelope('user-B', { modules: { 'A-02': { done: true } }, settings: {} }, { user_id: 'user-A' }));
  check('ownerId=B·user_id=A 저장봉투 readOwnerStore(B) → null', R.readOwnerStore('user-B') === null);
  env.localStorage.setItem('hsehub.risk.v2.guest', envelope('', { modules: {}, settings: {}, owner_id: 'user-A' }));
  check('게스트 저장소에 owner_id 잔류 시 readOwnerStore("") → null', R.readOwnerStore('') === null);

  env.localStorage.removeItem('hsehub.risk.v2.user-B');
  const w1 = R.writeOwnerStore('user-B', { modules: { 'A-02': { owner_id: 'user-A' } }, settings: {} });
  check('다른 소유자 필드가 섞인 store 쓰기 거부', w1 === false && env.localStorage.getItem('hsehub.risk.v2.user-B') === null);
  const gBefore = env.localStorage.getItem('hsehub.risk.v2.guest');
  const w2 = R.writeOwnerStore('', { modules: {}, settings: {}, user_id: 'user-A' });
  check('게스트 저장에 계정 소유자 필드 잔류 시 쓰기 거부', w2 === false && env.localStorage.getItem('hsehub.risk.v2.guest') === gBefore);

  env.supaEnv.session = makeSession('user-A');
  R.setSession(makeSession('user-A'));
  await R.refreshSession(); await flush();
  const snapA = env.localStorage.getItem('hsehub.risk.v2.user-A');
  R.state.storeOwner = '';
  check('storeOwner ≠ currentUid 이면 saveStore 거부', R.saveStore() === false && env.localStorage.getItem('hsehub.risk.v2.user-A') === snapA);
  R.state.storeOwner = 'user-A';

  env.supaEnv.craftWrite = (table, op, row) => ({ data: [Object.assign({}, row, { user_id: 'someone-else' })], error: null });
  R.pushProgress('A-02', 12);
  await flush(5);
  check('push 응답 user_id 불일치 시 serverReady=false · 배지 오류', R.state.serverReady === false && env.dom.ensure('storageText').textContent.indexOf('서버 테이블 준비 전') >= 0);
  const w = env.supaEnv.writes.find((x) => x.table === 'hse_edu_progress');
  check('push 요청 payload.user_id = 현재 계정(user-A)', w && w.payload.user_id === 'user-A' && w.payload.course_id === 'risk-a' && w.payload.module_id === 'risk-a02');
  const upCall = env.supaEnv.calls.filter((c) => c.op === 'upsert' && c.table === 'hse_edu_progress').pop();
  check('쓰기 upsert 에 .select("user_id") 를 붙여 응답 소유자를 확인', upCall && String(upCall.retCols || '').indexOf('user_id') >= 0);

  env.supaEnv.craftWrite = null; R.state.serverReady = true;
  R.pushProgress('A-02', 11); await flush(5);
  check('정상 응답(user_id=user-A) → serverReady 유지', R.state.serverReady === true);
  R.state.serverReady = true; env.supaEnv.craftWrite = () => ({ data: [{ score: 11 }], error: null });
  R.pushProgress('A-02', 11); await flush(5);
  check('쓰기 응답 user_id 누락 → fail-closed', R.state.serverReady === false);
  R.state.serverReady = true; env.supaEnv.craftWrite = () => ({ data: null, error: null });
  R.pushProgress('A-02', 11); await flush(5);
  check('쓰기 응답 data null → fail-closed', R.state.serverReady === false);
  env.supaEnv.craftWrite = null;
}

/* ============================================================ */
section('7. 늦은 A 쓰기 오류 응답이 B 상태를 바꾸지 않음');
{
  const env = newRisk();
  const R = env.R;
  await signIn(env, 'user-A');
  check('준비: A serverReady=true', R.state.serverReady === true);
  const gate = deferred();
  env.supaEnv.writeGates.push(gate);
  R.pushLearningState('A-02', 3);
  await flush(3);
  await switchTo(env, 'user-B', 'switch');
  check('B 전환 후 serverReady=true', R.state.serverReady === true);
  env.supaEnv.writeError = { risk_learning_state: { message: 'boom' } };
  gate.resolve();
  await flush(10);
  check('늦은 A 쓰기 오류가 B serverReady 에 영향 없음', R.state.serverReady === true && R.state.accountUid === 'user-B');
}

/* ============================================================ */
section('8. storage 이벤트 · 구 공용 v1 무시 · 계정별 키 재동기화');
{
  const env = newRisk();
  const R = env.R;
  R.bindAccountSyncListeners();
  await signIn(env, 'user-A');
  completeModule(R, 'A-02', 12);
  const rawA = env.localStorage.getItem('hsehub.risk.v2.user-A');

  env.ctx.dispatchEvent(storageEvent('hsehub.risk.v1', '{"modules":{}}'));
  await flush(3);
  check('구 공용 v1 storage 이벤트 무시 — gate 비활성 유지', R.transitionGate.active === false && R.state.accountUid === 'user-A' && R.modDone('A-02'));

  const updated = JSON.parse(rawA);
  updated.store.modules['B-03'] = { last: 2, watched: {}, done: true, quizScore: 9, practice: {}, checklist: [] };
  env.localStorage.setItem('hsehub.risk.v2.user-A', JSON.stringify(updated));
  env.ctx.dispatchEvent(storageEvent('hsehub.risk.v2.user-A', JSON.stringify(updated)));
  check('계정별 키 변경 이벤트 즉시 gate 잠금', R.transitionGate.active === true);
  await flush(10);
  check('재동기화 후 다른 탭의 A 진도(모듈 B-03)까지 반영 · gate 해제', R.transitionGate.active === false && R.state.accountUid === 'user-A' && R.modDone('B-03'));

  env.supaEnv.session = null;
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', null));
  check('세션 토큰 storage 이벤트 즉시 gate 잠금 · store 초기화', R.transitionGate.active === true && R.state.storeOwner === null && Object.keys(R.state.store.modules).length === 0);
  await flush(10);
  check('세션 없음 확인 후 게스트 복구(A 진도 미노출)', R.transitionGate.active === false && R.state.accountUid === '' && Object.keys(R.state.store.modules).length === 0);
  check('A 저장소 보존', JSON.parse(env.localStorage.getItem('hsehub.risk.v2.user-A')).store.modules['A-02'].done === true);
}

/* ============================================================ */
section('9. 정적 계약 — 구 공용 키 직접 접근·삭제 없음 · 공개 API');
{
  const env = newRisk();
  const legacyRefs = (RISK_RAW.match(/hsehub\.risk\.v1/g) || []).length;
  check('risk.js 의 구 공용 키 문자열은 상수·주석·이벤트 무시 비교에만 한정', legacyRefs <= 6, 'count=' + legacyRefs);
  check('risk.js 에 localStorage.removeItem 없음(구 공용 캐시 삭제 금지)', RISK_RAW.indexOf('removeItem') < 0);
  check('risk.js 에 localStorage.getItem/setItem(로 구 키 상수 직접 접근 없음', !/localStorage\.getItem\(\s*LS_KEY/.test(RISK_RAW) && !/localStorage\.setItem\(\s*LS_KEY/.test(RISK_RAW));
  check('RISK 공개 API 에 refreshSession·resetAccountView·onAccountChange', typeof env.ctx.RISK.refreshSession === 'function' && typeof env.ctx.RISK.resetAccountView === 'function' && typeof env.ctx.RISK.onAccountChange === 'function');
}

/* ============================================================ */
section('10. FIX03 QA 반영 — getSession 오류 fail-closed · 늦은 A 세션 응답 vs 명시적 로그인 B · 손상 원본 보존');
{
  const env = newRisk();
  const R = env.R;
  await signIn(env, 'user-A');
  completeModule(R, 'A-02', 12);

  R.resetAccountView('logout');
  env.supaEnv.getSessionError = { message: 'mock getSession failure' };
  await R.refreshSession(); await flush(3);
  check('getSession resolved {error} → 잠금 유지 · 게스트 확정 안 함 · A 데이터 없음', R.transitionGate.active === true && R.state.accountUid === null && R.state.storeOwner === null && env.dom.ensure('storageText').textContent.indexOf('로그인 확인') >= 0);
  env.supaEnv.getSessionError = null; env.supaEnv.session = makeSession('user-A');
  await R.refreshSession(); await flush(3);
  check('오류 뒤 정상 A 세션 확인 → 여전히 잠금(fail-closed) · A 데이터 미복원', R.transitionGate.active === true && R.state.accountUid === null && Object.keys(R.state.store.modules).length === 0);

  const gate1 = deferred();
  env.supaEnv.getSessionGates.push(gate1);
  const p1 = R.refreshSession();
  await flush(2);
  env.supaEnv.session = makeSession('user-B');
  const gate2 = deferred();
  env.supaEnv.getSessionGates.push(gate2);
  R.onAccountChange('login', { previousUserId: 'user-A', userId: 'user-B' });
  await flush(5);
  gate1.resolve();
  await p1; await flush(5);
  check('늦은 A 세션 응답 도착 → 로그인 의도 B 잠금 유지 · A 데이터 미복원', R.transitionGate.active === true && R.state.accountUid === null && Object.keys(R.state.store.modules).length === 0);
  gate2.resolve();
  await flush(10);
  check('로그인 의도 B 와 일치하는 B 응답 확인 후에만 잠금 해제 · B 로드', R.transitionGate.active === false && R.state.accountUid === 'user-B' && R.state.storeOwner === 'user-B' && !R.modDone('A-02'));

  const brokenGuest = envelope('', { modules: { 'A-02': { done: true } }, settings: {}, user_id: 'user-A' });
  env.localStorage.setItem('hsehub.risk.v2.guest', brokenGuest);
  check('손상 게스트 원본 readOwnerStore("") → null', R.readOwnerStore('') === null);
  check('손상 게스트 원본은 clean store 로 덮어쓰기 거부 · 원문 보존', R.writeOwnerStore('', { modules: {}, settings: {} }) === false && env.localStorage.getItem('hsehub.risk.v2.guest') === brokenGuest);
  const brokenB = envelope('user-B', { modules: {}, settings: {} }, { owner_id: 'user-A' });
  env.localStorage.setItem('hsehub.risk.v2.user-B', brokenB);
  check('손상 계정 원본은 clean store 로 덮어쓰기 거부 · 원문 보존', R.writeOwnerStore('user-B', { modules: {}, settings: {} }) === false && env.localStorage.getItem('hsehub.risk.v2.user-B') === brokenB);
}

console.log('\n============================================================');
console.log(`ISO-RISK-01 결과: ${out.passed} / ${out.passed + out.failed} PASS, 실패 ${out.failed}`);
if (out.failed) { console.log('실패 목록:'); out.failures.forEach((f) => console.log(' - ' + f)); }
process.exit(out.failed ? 1 : 0);
