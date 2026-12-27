/**
 * Issue #34 통합 모의 검증 — js/auth.js 계정 이벤트가 js/edu.js · js/risk.js · js/byok.js 전환 잠금·저장소 전환으로 이어지는지
 *
 *   node tests/integration-auth-edu-risk-byok.mjs
 *
 * 실제 4개 소스를 한 vm 컨텍스트에서 실행하고 DOM·storage·Supabase 만 가짜로 둔다(외부 호출 0).
 */
import {
  makeChecker, flush, tick, makeStorage, makeSession, makeSupabaseEnv,
  createContext, runCode, readSrc, injectBridge
} from './isolation-harness.mjs';

const { out, check, section } = makeChecker();

const AUTH_SRC = injectBridge(readSrc('js/auth.js'), `window.__auth = { state: state, applySession: applySession, logout: logout, setSb: function (c) { state.sb = c; } };`);
const EDU_SRC = injectBridge(readSrc('js/edu.js'), `window.__edu = { state: state, bindAccountSyncListeners: bindAccountSyncListeners, markDone: markDone, isDone: isDone };`);
const RISK_SRC = injectBridge(readSrc('js/risk.js'), `window.__risk = { state: state, bindAccountSyncListeners: bindAccountSyncListeners, modStore: modStore, modDone: modDone };`);
const BYOK_SRC = injectBridge(readSrc('js/byok.js'), `window.__byok = { gate: gate, payload: payload, state: state, currentOwner: currentOwner, write: write };`);

const IDS = ['storageText', 'storageDot', 'viewCatalog', 'viewCourse', 'viewCert', 'viewPlayer', 'courseGrid', 'courseHead',
  'moduleList', 'certHistory', 'certPreview', 'slideInner', 'printRoot', 'certPreviewBox', 'certName', 'certIssueNote',
  'settingsModal', 'viewHome', 'viewModule', 'viewLegal', 'resumeBox', 'courseModules', 'moduleHead', 'moduleBody', 'secNavWrap'];

section('auth.js ↔ EDU·RISK·BYOK 통합 — 로그인 A → 로그아웃(실패 후 로컬 폴백) → 로그인 B');
{
  const supaEnv = makeSupabaseEnv({
    session: null,
    rlsMode: 'own',
    tables: {
      hse_edu_progress: [
        { user_id: 'user-A', course_id: 'hire8', module_id: 'hire8-m1', quiz_score: 100, completed_at: '2026-12-01' },
        { user_id: 'user-B', course_id: 'hire8', module_id: 'hire8-m2', quiz_score: 90, completed_at: '2026-12-02' }
      ],
      hse_edu_certificates: [],
      risk_learning_state: [{ user_id: 'user-A', module_id: 'risk-a02', last_lesson_no: 7, content_version: '1.0.0', updated_at: '2026-12-01' }],
      risk_attempts: []
    }
  });
  const env = createContext({ readyState: 'loading', ids: IDS, localStorage: makeStorage(), supaEnv });
  const ctx = env.context;
  runCode(ctx, AUTH_SRC, 'js/auth.js');
  runCode(ctx, EDU_SRC, 'js/edu.js');
  runCode(ctx, RISK_SRC, 'js/risk.js');
  runCode(ctx, BYOK_SRC, 'js/byok.js');
  const A = env.ctx.__auth, E = env.ctx.__edu, R = env.ctx.__risk;
  A.setSb(env.supaEnv.client);
  env.ctx.__edu.bindAccountSyncListeners();
  env.ctx.__risk.bindAccountSyncListeners();

  /* 1) 로그인 A (auth.applySession source=login — SIGNED_IN 경로) */
  env.supaEnv.session = makeSession('user-A');
  await A.applySession(makeSession('user-A'), 'login');
  await flush(20);
  check('로그인 A → EDU 계정 전환·계정별 저장소 로드', E.state.accountUid === 'user-A' && E.state.storeOwner === 'user-A');
  check('로그인 A → EDU 원격 A 진도 반영(user_id 일치만)', E.isDone('hire8', 1) === true);
  check('로그인 A → RISK 계정 전환·A last_lesson_no 반영', R.state.accountUid === 'user-A' && R.state.store.modules['A-02'] && R.state.store.modules['A-02'].last === 7);
  check('로그인 A → BYOK 소유자 A (키 없음 → payload {})', env.ctx.__byok.currentOwner() === 'user-A' && Object.keys(env.ctx.__byok.payload()).length === 0);
  env.ctx.__byok.write({ provider: 'gemini', apiKey: 'AIzaAAAA-1111', fallbackToServer: false });
  check('A 키 저장 → hse.userApiKey.v2.user-A', JSON.parse(env.localStorage.getItem('hse.userApiKey.v2.user-A')).apiKey === 'AIzaAAAA-1111');

  /* 2) 로그아웃 클릭 — signOut global 은 resolved {error}, 로컬 폴백은 성공하며 세션을 비운다 */
  const signOutCalls = [];
  env.supaEnv.client.auth.signOut = async (o) => {
    signOutCalls.push(o || null);
    if (!o) return { error: new Error('mock signout refused') };
    env.supaEnv.session = null;     // 로컬 세션 제거 성공 모의
    return { error: null };
  };
  A.logout();
  check('로그아웃 클릭 즉시 EDU·RISK store 초기화 · BYOK gate active', E.state.storeOwner === null && R.state.storeOwner === null && env.ctx.__byok.gate.active === true);
  check('로그아웃 클릭 즉시 BYOK gate fromUid=user-A', env.ctx.__byok.gate.fromUid === 'user-A');
  check('로그아웃 클릭 즉시 BYOK payload {} (A 키 미노출)', Object.keys(env.ctx.__byok.payload()).length === 0);
  check('로그아웃 클릭 즉시 EDU·RISK 메모리 진도 비움', !E.isDone('hire8', 1) && !R.modDone('A-02'));
  await flush(30);
  check('resolved {error} → 로컬 폴백 호출(scope local)', signOutCalls.length === 2 && signOutCalls[1] && signOutCalls[1].scope === 'local');
  check('로그아웃 완료 후 EDU·RISK 게스트 복구 · A 진도 미노출', E.state.accountUid === '' && R.state.accountUid === '' && !E.isDone('hire8', 1) && !R.modDone('A-02'));
  check('로그아웃 완료 후 BYOK 게스트(A 키 미노출·저장소 보존)', env.ctx.__byok.currentOwner() === '' && Object.keys(env.ctx.__byok.payload()).length === 0 && env.localStorage.getItem('hse.userApiKey.v2.user-A') !== null);

  /* 3) 다른 계정 B 로그인 */
  env.supaEnv.session = makeSession('user-B');
  await A.applySession(makeSession('user-B'), 'login');
  await flush(20);
  check('로그인 B → EDU·RISK·BYOK 모두 계정 B 로 전환', E.state.accountUid === 'user-B' && R.state.accountUid === 'user-B' && env.ctx.__byok.currentOwner() === 'user-B');
  check('B 화면에 A 진도 없음 · B 진도만(EDU m2, RISK 없음)', E.isDone('hire8', 2) && !E.isDone('hire8', 1) && !R.modDone('A-02'));
  check('B 화면에 A 키 없음(payload {})', Object.keys(env.ctx.__byok.payload()).length === 0);

  /* 4) A 재로그인 → A 복원 */
  env.supaEnv.session = makeSession('user-A');
  await A.applySession(makeSession('user-A'), 'login');
  await flush(20);
  check('A 재로그인 → EDU A 진도·RISK A last=7·BYOK A 키 복원', E.isDone('hire8', 1) && !E.isDone('hire8', 2) && R.state.store.modules['A-02'].last === 7 && env.ctx.__byok.payload().userKey.apiKey === 'AIzaAAAA-1111');
}

console.log('\n============================================================');
console.log(`통합 검증 결과: ${out.passed} / ${out.passed + out.failed} PASS, 실패 ${out.failed}`);
if (out.failed) { console.log('실패 목록:'); out.failures.forEach((f) => console.log(' - ' + f)); }
process.exit(out.failed ? 1 : 0);
