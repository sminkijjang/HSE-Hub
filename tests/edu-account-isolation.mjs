/**
 * Issue #34 ISO-EDU-01 — js/edu.js 계정 간 로컬 진도·수료 격리 독립 모의 검증 (Node vm, 오프라인)
 *
 *   node tests/edu-account-isolation.mjs
 *
 * 실제 js/edu.js 소스를 vm 에서 실행하고 DOM·localStorage·Supabase 만 가짜로 둔다.
 * 외부 네트워크·실제 DB·실제 계정·운영 데이터 0.
 */
import {
  ROOT, makeChecker, deferred, tick, flush, makeStorage, makeSession, makeSupabaseEnv,
  createContext, runCode, readSrc, injectBridge, storageEvent, CustomEventShim
} from './isolation-harness.mjs';

const EDU_RAW = readSrc('js/edu.js');
const EDU_BRIDGE = `
  window.__edu = {
    state: state,
    loadStoreForOwner: loadStoreForOwner, saveStore: saveStore, readOwnerStore: readOwnerStore, writeOwnerStore: writeOwnerStore,
    validOwnerEnvelope: validOwnerEnvelope, deepOwnerValues: deepOwnerValues, ownerValuesConsistent: ownerValuesConsistent,
    currentUid: currentUid, storeKeyFor: storeKeyFor, certNameKeyFor: certNameKeyFor,
    beginTransition: beginTransition, endTransition: endTransition, transitionGate: transitionGate, inTransition: inTransition,
    resetAccountState: resetAccountState, resetAccountView: resetAccountView, onAccountChange: onAccountChange,
    refreshSession: refreshSession, pullServer: pullServer, pushModule: pushModule, pushCertificate: pushCertificate,
    markEnrollmentComplete: markEnrollmentComplete, markDone: markDone,
    bindAccountSyncListeners: bindAccountSyncListeners, resumeAccountView: resumeAccountView, route: route,
    issueCert: issueCert, renderCertIssue: renderCertIssue, courseStore: courseStore, isDone: isDone,
    setSession: function (s) { state.session = s; },
    setSb: function (sb) { state.sb = sb; },
    setAccountUid: function (u) { state.accountUid = u; },
    setCat: function (c) { state.cat = c; },
    LS_KEY_LEGACY: LS_KEY_LEGACY, LS_OLD_LEGACY: LS_OLD_LEGACY, LS_PREFIX: LS_PREFIX, LS_GUEST: LS_GUEST,
    NAME_PREFIX: NAME_PREFIX, NAME_GUEST: NAME_GUEST
  };
`;
const EDU_SRC = injectBridge(EDU_RAW, EDU_BRIDGE);

const { out, check, section } = makeChecker();

const IDS = ['storageText', 'storageDot', 'viewCatalog', 'viewCourse', 'viewCert', 'viewPlayer', 'courseGrid',
  'courseHead', 'moduleList', 'certHistory', 'certPreview', 'slideInner', 'printRoot', 'certPreviewBox',
  'certName', 'certIssueNote', 'settingsModal'];

function newEdu(opts = {}) {
  const supaEnv = opts.supaEnv || makeSupabaseEnv(opts.supa || {});
  const env = createContext({
    readyState: 'loading',
    ids: IDS,
    localStorage: opts.localStorage || makeStorage(opts.seed),
    sessionStorage: opts.sessionStorage,
    supaEnv
  });
  runCode(env.context, EDU_SRC, 'js/edu.js');
  return { ...env, supaEnv, E: env.ctx.__edu };
}

function envelope(uid, store, extra) {
  return JSON.stringify(Object.assign(uid
    ? { v: 3, ownerId: uid, savedAt: '2026-12-23T00:00:00.000Z', store }
    : { v: 3, guest: true, savedAt: '2026-12-23T00:00:00.000Z', store }, extra || {}));
}

async function signIn(env, uid) {
  env.supaEnv.session = makeSession(uid);
  env.E.setSession(makeSession(uid));
  await env.E.refreshSession();
  await flush();
}
async function switchTo(env, uid, reason = 'switch') {
  const prev = env.E.currentUid() || null;
  env.supaEnv.session = uid ? makeSession(uid) : null;
  env.E.onAccountChange(reason, { previousUserId: prev, userId: uid || null });
  await flush(5);
}

/* ============================================================ */
section('1. 구 공용 캐시(hsehub.edu.v2/v1) 보존 · 계정별 v3.<uid> 분리');
{
  const legacyV2 = JSON.stringify({ v: 2, courses: { hire8: { modules: { 1: { done: true, score: 100, at: '2026-12-01T00:00:00Z' } } } }, certs: [{ no: 'HSE-EDU-OLD-A', courseId: 'hire8', name: 'A비밀', hours: 8 }], migrated: true });
  const legacyV1 = JSON.stringify({ courses: { hire8: { modules: { 2: { done: true } } } } });
  const env = newEdu({ seed: { 'hsehub.edu.v2': legacyV2, 'hsehub.edu.v1': legacyV1 } });
  const E = env.E;

  E.loadStoreForOwner('');
  check('게스트 초기 store 에 구 공용 v2 진도·수료가 섞이지 않음', !E.state.store.courses.hire8 && E.state.store.certs.length === 0);
  check('구 공용 키는 읽기 후에도 바이트 그대로 보존', env.localStorage.getItem('hsehub.edu.v2') === legacyV2 && env.localStorage.getItem('hsehub.edu.v1') === legacyV1);

  await signIn(env, 'user-A');
  check('로그인 A 확인 후 accountUid=user-A · storeOwner=user-A', E.state.accountUid === 'user-A' && E.state.storeOwner === 'user-A');
  check('A 화면 저장소에 구 공용 v2 데이터가 자동 귀속되지 않음', Object.keys(E.state.store.courses).length === 0 && E.state.store.certs.length === 0);
  check('A 저장소 키는 hsehub.edu.v3.user-A', E.storeKeyFor('user-A') === 'hsehub.edu.v3.user-A' && env.localStorage.getItem('hsehub.edu.v3.user-A') === null);

  const okA = E.markDone('hire8', 1, 100);
  check('A 교시 완료 저장 성공', okA === true);
  const rawA = JSON.parse(env.localStorage.getItem('hsehub.edu.v3.user-A'));
  check('A 저장 봉투는 v3 · ownerId=user-A · inner store 에 done', rawA.v === 3 && rawA.ownerId === 'user-A' && rawA.store.courses.hire8.modules[1].done === true);
  check('A 저장 후에도 구 공용 v2/v1 원문 보존', env.localStorage.getItem('hsehub.edu.v2') === legacyV2 && env.localStorage.getItem('hsehub.edu.v1') === legacyV1);
  check('A 저장이 게스트 키·B 키로 새지 않음', env.localStorage.getItem('hsehub.edu.v3.guest') === null && env.localStorage.getItem('hsehub.edu.v3.user-B') === null);

  await switchTo(env, 'user-B', 'switch');
  check('B 전환 후 storeOwner=user-B', E.state.storeOwner === 'user-B' && E.state.accountUid === 'user-B');
  check('B 화면에 A 완료 모듈이 섞이지 않음', !E.isDone('hire8', 1) && Object.keys(E.state.store.courses).length === 0);
  E.markDone('hire8', 2, 90);
  const rawB = JSON.parse(env.localStorage.getItem('hsehub.edu.v3.user-B'));
  check('B 저장은 hsehub.edu.v3.user-B 에만 기록', rawB.ownerId === 'user-B' && rawB.store.courses.hire8.modules[2].done === true && !rawB.store.courses.hire8.modules[1]);
  const rawA2 = JSON.parse(env.localStorage.getItem('hsehub.edu.v3.user-A'));
  check('B 저장 후 A 저장소는 그대로(모듈1만)', rawA2.ownerId === 'user-A' && rawA2.store.courses.hire8.modules[1].done === true && !rawA2.store.courses.hire8.modules[2]);

  await switchTo(env, 'user-A', 'login');
  check('A 재로그인 시 A 진도만 복원(모듈1 있고 모듈2 없음)', E.isDone('hire8', 1) && !E.isDone('hire8', 2));
  check('구 공용 v2/v1 은 모든 전환 뒤에도 원문 보존', env.localStorage.getItem('hsehub.edu.v2') === legacyV2 && env.localStorage.getItem('hsehub.edu.v1') === legacyV1);
}

/* ============================================================ */
section('2. guest ↔ member 저장소 분리 · 계정별 설정 분리');
{
  const env = newEdu();
  const E = env.E;
  /* Issue #34 FIX03 — 세션 확인 전(null)에는 guest 저장 금지. 명시적 session:null 확인 후 게스트 확정 */
  await signIn(env, null);
  E.markDone('hire8', 1, 70);
  const rawGuest = JSON.parse(env.localStorage.getItem('hsehub.edu.v3.guest'));
  check('게스트 저장은 hsehub.edu.v3.guest 봉투(guest:true, owner 필드 없음)', rawGuest.guest === true && rawGuest.store.courses.hire8.modules[1].done === true && !('ownerId' in rawGuest));
  check('게스트 저장 시 계정 키 미생성', env.localStorage.keys().filter((k) => k.indexOf('hsehub.edu.v3.') === 0 && k !== 'hsehub.edu.v3.guest').length === 0);

  await signIn(env, 'user-A');
  check('로그인 A 화면에 게스트 진도가 섞이지 않음', !E.isDone('hire8', 1));
  E.state.settings.voice = 'injoon'; E.state.settings.dwell = 600; E.saveStore();
  const rawA = JSON.parse(env.localStorage.getItem('hsehub.edu.v3.user-A'));
  check('A 설정(voice/dwell)이 A 저장소에 기록', rawA.store.settings.voice === 'injoon' && rawA.store.settings.dwell === 600);

  await switchTo(env, 'user-B', 'switch');
  check('B 는 기본 설정(hyunsu/3000) — A 설정 미유출', E.state.settings.voice === 'hyunsu' && E.state.settings.dwell === 3000);
  await switchTo(env, 'user-A', 'login');
  check('A 재로그인 시 A 설정 복원', E.state.settings.voice === 'injoon' && E.state.settings.dwell === 600);

  await switchTo(env, null, 'logout');
  check('로그아웃 후 게스트 저장소(모듈1만) — A 진도 미노출', E.state.accountUid === '' && E.isDone('hire8', 1) && !E.state.store.certs.length);
  check('게스트 키 원문 유지(A 저장에 영향 없음)', JSON.parse(env.localStorage.getItem('hsehub.edu.v3.guest')).store.courses.hire8.modules[1].done === true);
}

/* ============================================================ */
section('3. 전환 잠금(transition gate) · 로그아웃 의도 보존 · 중복 이벤트 · 실패 fail-closed');
{
  const env = newEdu();
  const E = env.E;
  await signIn(env, 'user-A');
  E.markDone('hire8', 1, 100);
  check('준비: A 진도 1건 저장', E.isDone('hire8', 1));

  /* 화면에 A 데이터가 그려져 있다고 가정 */
  env.dom.ensure('certName').value = 'A비밀';
  env.dom.ensure('certPreview').innerHTML = '<b>A 수료증</b>';
  env.dom.ensure('courseHead').innerHTML = 'A 진행 100%';
  E.state.certDraft = { no: 'CERT-A', name: 'A비밀' };
  E.setSession(makeSession('user-A'));

  E.resetAccountView('logout');   // auth.logout() 클릭 즉시 호출되는 경로
  check('로그아웃 클릭 즉시 gate active · reason=logout · fromUid=user-A', E.transitionGate.active === true && E.transitionGate.reason === 'logout' && E.transitionGate.fromUid === 'user-A');
  check('즉시 메모리 store 초기화(storeOwner null)', E.state.storeOwner === null && Object.keys(E.state.store.courses).length === 0 && E.state.certDraft === null);
  check('즉시 화면 비움(수료증·이름·진도 표시 제거, 플레이어 숨김)', env.dom.ensure('certPreview').innerHTML === '' && env.dom.ensure('certName').value === '' && env.dom.ensure('courseHead').innerHTML === '' && env.dom.ensure('viewPlayer').classList.contains('hidden') && !env.dom.ensure('viewCatalog').classList.contains('hidden'));
  check('저장 배지 “로그인 확인 중…”', env.dom.ensure('storageText').textContent.indexOf('로그인 확인') >= 0);

  /* 잠금 중 쓰기·읽기 차단 */
  const beforeCalls = env.supaEnv.calls.length;
  check('잠금 중 markDone 차단(false)', E.markDone('hire8', 3, 100) === false && !E.isDone('hire8', 3));
  check('잠금 중 saveStore 차단(false)', E.saveStore() === false);
  E.pullServer(); E.pushModule('hire8', 3, 100); E.pushCertificate({ courseId: 'hire8', name: 'x', no: 'N', hours: 8 });
  check('잠금 중 pullServer·push* 는 원격 호출 없음', env.supaEnv.calls.length === beforeCalls);
  const rawA = env.localStorage.getItem('hsehub.edu.v3.user-A');
  check('잠금 중 A 저장소 내용 변조 없음', JSON.parse(rawA).store.courses.hire8.modules[1].done === true && !JSON.parse(rawA).store.courses.hire8.modules[3]);

  /* 중복 logout 이벤트 — fromUid/의도 소실 금지 */
  E.onAccountChange('logout', { previousUserId: null, userId: null });
  E.onAccountChange('logout', {});
  env.dom.document.dispatchEvent(new CustomEventShim('hse:account-changed', { detail: { reason: 'logout', previousUserId: null, userId: null } }));
  check('중복 logout 이벤트 후에도 active · reason=logout · fromUid=user-A 유지', E.transitionGate.active === true && E.transitionGate.reason === 'logout' && E.transitionGate.fromUid === 'user-A');

  /* signOut 대기 중(또는 실패) 세션 A 가 그대로 확인됨 → fail-closed 유지 */
  env.supaEnv.session = makeSession('user-A');
  await E.refreshSession();
  await flush(5);
  check('세션 A 그대로 확인 시 게이트 유지(fail-closed)', E.transitionGate.active === true && E.state.session === null && E.state.accountUid === null);
  check('세션 A 재확인 후에도 A 진도·화면 복원 안 됨', E.state.storeOwner === null && Object.keys(E.state.store.courses).length === 0 && E.markDone('hire8', 1, 100) === false);

  /* 로그아웃 완료(세션 없음) → 게스트로 안전 복구 */
  env.supaEnv.session = null;
  await E.refreshSession();
  await flush(5);
  check('세션 없음 확인 시 게이트 해제 · 게스트 복구', E.transitionGate.active === false && E.state.accountUid === '' && E.state.storeOwner === '' && E.state.session === null);
  check('게스트 복구 시 A 진도 미노출(게스트 저장소 비어 있음)', Object.keys(E.state.store.courses).length === 0);
  check('A 계정별 저장소는 보존', JSON.parse(env.localStorage.getItem('hsehub.edu.v3.user-A')).store.courses.hire8.modules[1].done === true);

  /* 후속 명시적 로그인 의도(A 재로그인) → 잠금 허용·A 복원 */
  env.supaEnv.session = makeSession('user-A');
  E.onAccountChange('login', { previousUserId: null, userId: 'user-A' });
  await flush(10);
  check('명시적 로그인 의도 뒤 게이트 해제 · A 복원', E.transitionGate.active === false && E.state.accountUid === 'user-A' && E.isDone('hire8', 1));
}

/* ============================================================ */
section('4. 로그아웃 실패 뒤 같은 계정의 늦은 sync 응답은 복원 금지 · 다른 계정 세션은 전환');
{
  const env = newEdu();
  const E = env.E;
  await signIn(env, 'user-A');
  E.markDone('hire8', 1, 100);
  E.resetAccountView('logout');
  /* getSession 이 계정 전환 도중 계속 A 를 주는 상태(실패) — 여러 번 재조회해도 잠금 유지 */
  for (let i = 0; i < 3; i++) { env.supaEnv.session = makeSession('user-A'); await E.refreshSession(); await flush(3); }
  check('반복 refreshSession(A) 후에도 잠금 유지 · A 데이터 없음', E.transitionGate.active === true && E.state.accountUid === null && Object.keys(E.state.store.courses).length === 0);
  /* 다른 계정 세션 B 가 확인되면 허용 */
  await switchTo(env, 'user-B', 'switch');
  check('다른 계정 B 세션 확인 시 잠금 해제 · B 로 전환', E.transitionGate.active === false && E.state.accountUid === 'user-B' && !E.isDone('hire8', 1));
}

/* ============================================================ */
section('5. 늦은 A pullServer 응답 폐기 · 원격 응답 user_id fail-closed');
{
  const supa = {
    session: makeSession('user-A'),
    rlsMode: 'all',
    tables: {
      hse_edu_progress: [
        { user_id: 'user-A', course_id: 'hire8', module_id: 'hire8-m1', quiz_score: 100, completed_at: '2026-12-01T00:00:00Z' },
        { user_id: 'user-B', course_id: 'hire8', module_id: 'hire8-m2', quiz_score: 90, completed_at: '2026-12-02T00:00:00Z' },
        { user_id: null, course_id: 'hire8', module_id: 'hire8-m3', quiz_score: 80, completed_at: '2026-12-02T00:00:00Z' },
        { course_id: 'hire8', module_id: 'hire8-m4', quiz_score: 70, completed_at: '2026-12-02T00:00:00Z' }
      ],
      hse_edu_certificates: [
        { user_id: 'user-A', id: 1, course_id: 'hire8', holder_name: 'A', cert_no: 'CERT-A', hours: 8, issued_at: '2026-12-01', note: '' },
        { user_id: 'user-B', id: 2, course_id: 'hire8', holder_name: 'B', cert_no: 'CERT-B', hours: 8, issued_at: '2026-12-02', note: '' },
        { user_id: null, id: 3, course_id: 'hire8', holder_name: 'N', cert_no: 'CERT-N', hours: 8, issued_at: '2026-12-02', note: '' }
      ]
    }
  };
  const env = newEdu({ supa });
  const E = env.E;
  env.supaEnv.session = makeSession('user-A');
  E.setSession(makeSession('user-A'));
  /* A pull 지연 */
  const gateA = deferred();
  const gateA2 = deferred();
  env.supaEnv.selectGates.push(gateA, gateA2);   // A 의 progress·certificates 조회를 지연
  const pA = E.refreshSession();
  await flush(3);
  /* A 조회가 끝나기 전에 B 로 전환 */
  env.supaEnv.selectGates.length = 0;
  env.supaEnv.session = makeSession('user-B');
  E.onAccountChange('switch', { previousUserId: 'user-A', userId: 'user-B' });
  await flush(10);
  check('B 전환 완료 · B 저장소에 B 행만 반영', E.state.accountUid === 'user-B' && E.isDone('hire8', 2) && !E.isDone('hire8', 1));
  /* 이제 늦은 A 응답 도착 */
  gateA.resolve(); gateA2.resolve();
  await pA; await flush(10);
  check('늦은 A pull 응답은 폐기 — B 화면·B 저장소에 A 모듈/수료 미반영', !E.isDone('hire8', 1) && E.state.store.certs.every((c) => c.no !== 'CERT-A') && E.state.accountUid === 'user-B');
  const rawB = JSON.parse(env.localStorage.getItem('hsehub.edu.v3.user-B'));
  check('B 저장소 파일에도 A 데이터 없음', !rawB.store.courses.hire8?.modules?.[1]);
  /* user_id fail-closed 확인: B 는 B 행들만 보임(m3/m4 같은 null/누락 행 제외) */
  check('null·누락 user_id 원격 행 제외(B: m2 만)', E.isDone('hire8', 2) && !E.isDone('hire8', 3) && !E.isDone('hire8', 4));
  check('B 수료증은 CERT-B 만(CERT-N/CERT-A 제외)', E.state.store.certs.length === 1 && E.state.store.certs[0].no === 'CERT-B');
  const progressSelect = env.supaEnv.calls.find((c) => c.table === 'hse_edu_progress' && c.op === 'select');
  check('원격 조회 select 에 user_id 컬럼 포함', progressSelect && String(progressSelect.cols).indexOf('user_id') >= 0);
  const certSelect = env.supaEnv.calls.find((c) => c.table === 'hse_edu_certificates' && c.op === 'select');
  check('수료증 조회 select 에 user_id 컬럼 포함', certSelect && String(certSelect.cols).indexOf('user_id') >= 0);
}

/* ============================================================ */
section('6. 쓰기 소유자 일관성 — 저장 봉투 다중 소유자 필드·게스트 잔류 필드·응답 user_id 검증');
{
  const env = newEdu();
  const E = env.E;

  check('정상 계정 봉투(B) 통과', E.validOwnerEnvelope({ v: 3, ownerId: 'B', store: { courses: {} } }, 'B') === true);
  check('ownerId=B + user_id=A 동시 값 → 거부(다중 소유자 필드 불일치)', E.validOwnerEnvelope({ v: 3, ownerId: 'B', user_id: 'A', store: {} }, 'B') === false);
  check('ownerId=B + owner_id=B 일관 → 통과', E.validOwnerEnvelope({ v: 3, ownerId: 'B', owner_id: 'B', store: {} }, 'B') === true);
  check('ownerId 누락 계정 봉투 → 거부', E.validOwnerEnvelope({ v: 3, store: {} }, 'B') === false);
  check('내부 store 에 user_id=A 잔류(ownerId=B) → 거부', E.validOwnerEnvelope({ v: 3, ownerId: 'B', store: { modules: { m1: { user_id: 'A' } } } }, 'B') === false);
  check('정상 게스트 봉투 통과(소유자 필드 없음)', E.validOwnerEnvelope({ v: 3, guest: true, store: {} }, '') === true);
  check('게스트 봉투에 owner_id 잔류 → 거부', E.validOwnerEnvelope({ v: 3, guest: true, owner_id: 'A', store: {} }, '') === false);
  check('게스트 내부 store 에 user_id 잔류 → 거부', E.validOwnerEnvelope({ v: 3, guest: true, store: { certs: [{ user_id: 'A' }] } }, '') === false);
  check('게스트 봉투를 계정 키로 읽기 → 거부', E.validOwnerEnvelope({ v: 3, guest: true, store: {} }, 'B') === false);

  /* 저장소에 직접 심은 불일치 봉투는 읽기 거부(fail-closed) */
  env.localStorage.setItem('hsehub.edu.v3.user-B', envelope('user-B', { courses: { hire8: { modules: { 1: { done: true } } } }, certs: [] }, { user_id: 'user-A' }));
  check('ownerId=B·user_id=A 저장봉투 readOwnerStore(B) → null', E.readOwnerStore('user-B') === null);
  env.localStorage.setItem('hsehub.edu.v3.guest', envelope('', { courses: {}, certs: [], user_id: 'user-A' }));
  check('게스트 저장소에 user_id 잔류 시 readOwnerStore("") → null', E.readOwnerStore('') === null);

  /* 쓰기 거부 */
  env.localStorage.removeItem('hsehub.edu.v3.user-B');
  const w1 = E.writeOwnerStore('user-B', { courses: { x: { owner_id: 'user-A' } }, certs: [] });
  check('다른 소유자 필드가 섞인 store 쓰기 거부', w1 === false && env.localStorage.getItem('hsehub.edu.v3.user-B') === null);
  const guestRawBefore = env.localStorage.getItem('hsehub.edu.v3.guest');
  const w2 = E.writeOwnerStore('', { courses: {}, certs: [{ user_id: 'user-A' }] });
  check('게스트 저장에 계정 소유자 필드 잔류 시 쓰기 거부(기존 키 덮어쓰지 않음)', w2 === false && env.localStorage.getItem('hsehub.edu.v3.guest') === guestRawBefore);

  /* storeOwner 와 현재 세션 불일치 시 saveStore 거부 */
  env.supaEnv.session = makeSession('user-A');
  E.setSession(makeSession('user-A'));
  await E.refreshSession(); await flush();
  const snapA = env.localStorage.getItem('hsehub.edu.v3.user-A');
  E.state.storeOwner = '';
  check('storeOwner ≠ currentUid 이면 saveStore 거부(다른 계정 키로 쓰지 않음)', E.saveStore() === false && env.localStorage.getItem('hsehub.edu.v3.user-A') === snapA);
  E.state.storeOwner = 'user-A';

  /* push 응답 user_id 불일치 → serverReady=false */
  env.supaEnv.craftWrite = (table, op, row) => ({ data: [Object.assign({}, row, { user_id: 'someone-else' })], error: null });
  E.markDone('hire8', 1, 88);
  E.pushModule('hire8', 1, 88);
  await flush(5);
  check('push 응답 user_id 불일치 시 serverReady=false · 배지 오류 표시', E.state.serverReady === false && env.dom.ensure('storageText').textContent.indexOf('서버 테이블 준비 전') >= 0);
  /* 요청 payload user_id 는 캡처된 현재 계정 */
  const w = env.supaEnv.writes.find((x) => x.table === 'hse_edu_progress');
  check('push 요청 payload.user_id = 현재 계정(user-A)', w && w.payload.user_id === 'user-A');
  const upCall = env.supaEnv.calls.filter((c) => c.op === 'upsert' && c.table === 'hse_edu_progress').pop();
  check('쓰기 upsert 에 .select("user_id") 를 붙여 응답 소유자를 확인', upCall && String(upCall.retCols || '').indexOf('user_id') >= 0);

  /* 정상 응답 / 누락 / 빈 배열 / null 응답 구분 */
  env.supaEnv.craftWrite = null;
  E.state.serverReady = true;
  E.pushModule('hire8', 2, 77);
  await flush(5);
  check('정상 응답(user_id=user-A) → serverReady 유지', E.state.serverReady === true);
  env.supaEnv.craftWrite = (table, op, row) => ({ data: [{ score: 77 }], error: null });
  E.pushModule('hire8', 3, 77); await flush(5);
  check('쓰기 응답에 user_id 누락 → fail-closed(serverReady=false)', E.state.serverReady === false);
  E.state.serverReady = true; env.supaEnv.craftWrite = () => ({ data: [], error: null });
  E.pushModule('hire8', 4, 77); await flush(5);
  check('쓰기 응답 빈 배열(반영 행 없음) → fail-closed', E.state.serverReady === false);
  E.state.serverReady = true; env.supaEnv.craftWrite = () => ({ data: null, error: null });
  E.pushModule('hire8', 5, 77); await flush(5);
  check('쓰기 응답 data null → fail-closed', E.state.serverReady === false);
  env.supaEnv.craftWrite = null;
}

/* ============================================================ */
section('7. 늦은 A 쓰기 오류 응답이 B 상태를 바꾸지 않음');
{
  const env = newEdu();
  const E = env.E;
  await signIn(env, 'user-A');   // tables 비어 있음 → pull 성공 serverReady=true
  check('준비: A serverReady=true', E.state.serverReady === true);
  const gate = deferred();
  env.supaEnv.writeGates.push(gate);   // enrollment upsert 대기
  E.markDone('hire8', 1, 100);
  E.pushModule('hire8', 1, 100);
  await flush(3);
  /* 응답 전에 B 로 전환 */
  await switchTo(env, 'user-B', 'switch');
  check('B 전환 후 serverReady=true', E.state.serverReady === true);
  env.supaEnv.writeError = { hse_edu_progress: { message: 'boom' }, hse_edu_enrollments: { message: 'boom' } };
  gate.resolve();
  await flush(10);
  check('늦은 A 쓰기 오류가 B serverReady·배지에 영향 없음', E.state.serverReady === true && E.state.accountUid === 'user-B');
}

/* ============================================================ */
section('8. 다른 탭 storage 이벤트 · 구 공용 캐시 이벤트 무시 · 계정별 키 변경 재동기화');
{
  const env = newEdu();
  const E = env.E;
  E.bindAccountSyncListeners();
  await signIn(env, 'user-A');
  E.markDone('hire8', 1, 100);
  const rawA = env.localStorage.getItem('hsehub.edu.v3.user-A');

  /* 구 공용 v2 이벤트는 무시 */
  env.ctx.dispatchEvent(storageEvent('hsehub.edu.v2', '{"changed":true}'));
  await flush(3);
  check('구 공용 캐시(hsehub.edu.v2) storage 이벤트 무시 — gate 비활성 유지', E.transitionGate.active === false && E.state.accountUid === 'user-A' && E.isDone('hire8', 1));

  /* 다른 탭이 같은 계정 저장소를 변경 → 재동기화해 최신 반영 */
  const updated = JSON.parse(rawA);
  updated.store.courses.hire8.modules[2] = { done: true, score: 95, at: '2026-12-23T01:00:00Z' };
  env.localStorage.setItem('hsehub.edu.v3.user-A', JSON.stringify(updated));
  env.ctx.dispatchEvent(storageEvent('hsehub.edu.v3.user-A', JSON.stringify(updated)));
  check('계정별 키 변경 이벤트 즉시 gate 잠금', E.transitionGate.active === true);
  await flush(10);
  check('재동기화 후 다른 탭의 A 진도(모듈2)까지 반영 · gate 해제', E.transitionGate.active === false && E.isDone('hire8', 2) && E.state.accountUid === 'user-A');

  /* 다른 탭 로그아웃(세션 키 변경 → 세션 없음) */
  env.supaEnv.session = null;
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', null));
  check('세션 토큰 storage 이벤트 즉시 gate 잠금 · 화면 store 초기화', E.transitionGate.active === true && E.state.storeOwner === null && Object.keys(E.state.store.courses).length === 0);
  await flush(10);
  check('세션 없음 확인 후 게스트로 복구(A 진도 미노출)', E.transitionGate.active === false && E.state.accountUid === '' && Object.keys(E.state.store.courses).length === 0);
  check('A 저장소는 그대로 보존', JSON.parse(env.localStorage.getItem('hsehub.edu.v3.user-A')).store.courses.hire8.modules[1].done === true);
}

/* ============================================================ */
section('9. 수료자 이름 등 PII 로컬 키 분리 · 정적 계약(구 공용 키 읽기/쓰기/삭제 없음)');
{
  const env = newEdu();
  const E = env.E;
  check('수료자 이름 키도 계정별 접두사 사용', E.certNameKeyFor('user-A') === 'hsehub.edu.name.v3.user-A' && E.certNameKeyFor('') === 'hsehub.edu.name.v3.guest');
  check('edu.js 에 구 이름 키(hsehub.edu.name) 직접 접근 없음', EDU_RAW.indexOf("'hsehub.edu.name'") < 0 && EDU_RAW.indexOf('"hsehub.edu.name"') < 0);

  const legacyRefs = (EDU_RAW.match(/hsehub\.edu\.v[12]/g) || []).length;
  check('edu.js 의 구 공용 키 문자열은 상수·주석에만 한정', legacyRefs <= 8, 'count=' + legacyRefs);
  check('edu.js 에 localStorage.removeItem 없음(구 공용 캐시 삭제 금지)', EDU_RAW.indexOf('removeItem') < 0);
  check('edu.js 에 localStorage.getItem(로 구 키 상수 직접 조회 없음',
    !/localStorage\.getItem\(\s*LS_KEY/.test(EDU_RAW) && !/localStorage\.setItem\(\s*LS_KEY/.test(EDU_RAW));
  check('EDU 공개 API 에 refreshSession·resetAccountView·onAccountChange', typeof env.ctx.EDU.refreshSession === 'function' && typeof env.ctx.EDU.resetAccountView === 'function' && typeof env.ctx.EDU.onAccountChange === 'function');
}

/* ============================================================ */
section('10. FIX03 QA 반영 — getSession 오류 fail-closed · 늦은 A 세션 응답 vs 명시적 로그인 B · 손상 원본 보존');
{
  const env = newEdu();
  const E = env.E;
  await signIn(env, 'user-A');
  E.markDone('hire8', 1, 100);

  /* (1) logout 잠금 중 getSession 이 resolved {error} → 게스트 확정 아님, 잠금 유지 */
  E.resetAccountView('logout');
  env.supaEnv.getSessionError = { message: 'mock getSession failure' };
  await E.refreshSession(); await flush(3);
  check('getSession resolved {error} → 잠금 유지 · 게스트 확정 안 함 · A 데이터 없음', E.transitionGate.active === true && E.state.accountUid === null && E.state.storeOwner === null && env.dom.ensure('storageText').textContent.indexOf('로그인 확인') >= 0);
  env.supaEnv.getSessionError = null; env.supaEnv.session = makeSession('user-A');
  await E.refreshSession(); await flush(3);
  check('오류 뒤 정상 A 세션 확인 → 여전히 잠금(fail-closed) · A 데이터 미복원', E.transitionGate.active === true && E.state.accountUid === null && Object.keys(E.state.store.courses).length === 0);

  /* (2) 늦은 getSession A 요청 pending 중 명시적 로그인 B 의도 → 늦은 A 응답은 무효 */
  const gate1 = deferred();
  env.supaEnv.getSessionGates.push(gate1);
  const p1 = E.refreshSession();
  await flush(2);
  env.supaEnv.session = makeSession('user-B');
  const gate2 = deferred();
  env.supaEnv.getSessionGates.push(gate2);
  E.onAccountChange('login', { previousUserId: 'user-A', userId: 'user-B' });
  await flush(5);
  gate1.resolve();
  await p1; await flush(5);
  check('늦은 A 세션 응답 도착 → 로그인 의도 B 잠금 유지 · A 데이터 미복원', E.transitionGate.active === true && E.state.accountUid === null && Object.keys(E.state.store.courses).length === 0);
  gate2.resolve();
  await flush(10);
  check('로그인 의도 B 와 일치하는 B 응답 확인 후에만 잠금 해제 · B 로드', E.transitionGate.active === false && E.state.accountUid === 'user-B' && E.state.storeOwner === 'user-B' && !E.isDone('hire8', 1));

  /* (3) 손상(소유권 불일치) 원본 레코드는 읽기 거부 + 덮어쓰기 거부로 보존 */
  const brokenGuest = envelope('', { courses: { hire8: { modules: { 9: { done: true } } } }, certs: [], user_id: 'user-A' });
  env.localStorage.setItem('hsehub.edu.v3.guest', brokenGuest);
  check('손상 게스트 원본 readOwnerStore("") → null', E.readOwnerStore('') === null);
  check('손상 게스트 원본은 clean store 로 덮어쓰기 거부 · 원문 보존', E.writeOwnerStore('', { courses: {}, certs: [] }) === false && env.localStorage.getItem('hsehub.edu.v3.guest') === brokenGuest);
  const brokenB = envelope('user-B', { courses: {}, certs: [] }, { owner_id: 'user-A' });
  env.localStorage.setItem('hsehub.edu.v3.user-B', brokenB);
  check('손상 계정 원본은 clean store 로 덮어쓰기 거부 · 원문 보존', E.writeOwnerStore('user-B', { courses: {}, certs: [] }) === false && env.localStorage.getItem('hsehub.edu.v3.user-B') === brokenB);
}

console.log('\n============================================================');
console.log(`ISO-EDU-01 결과: ${out.passed} / ${out.passed + out.failed} PASS, 실패 ${out.failed}`);
if (out.failed) { console.log('실패 목록:'); out.failures.forEach((f) => console.log(' - ' + f)); }
process.exit(out.failed ? 1 : 0);
