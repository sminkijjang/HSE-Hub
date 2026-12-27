/**
 * HSE-INITIAL-STATE-UX-01 — 릴리 4건 표적 보완(#8116923230) 오프라인 단위 검증 (Node vm)
 *
 *   node tests/initial-state-ux01-targeted.test.mjs
 *
 * 실제 js/auth.js · js/workspace.js · js/edu.js · js/risk.js 소스를 vm 에서 실행하고
 * DOM · localStorage · Supabase 만 합성으로 둔다. 외부 네트워크·실제 DB·실제 계정 0.
 *
 * 표적 갭 7개:
 *  T1. auth 100ms + progress 1500ms (세션은 빨리, 서버 진도는 늦게)
 *  T2. fresh / stale cache 구분 (캐시를 현재 최신처럼 먼저 그리지 않음 · 실패 시 stale/error 구분)
 *  T3. failure / retry (진도·수료·역할 조회 실패 후 재시도 복구)
 *  T4. direct lesson / hash 직접 진입 (대기 중 해시 보존 → 확인 후 해당 교시/슬라이드)
 *  T5. new-device workspace (새 기기·빈 캐시에서 서버 기록 확인 전 '기록 없음' 단정 0)
 *  T6. A→B catalog pending (계정 전환 중 공개 카탈로그 교착 0)
 *  T7. role error (역할 조회 오류·unknown 시 member 승격 0 · 권한 UI fail-closed)
 */
import {
  makeChecker, deferred, tick, flush, makeStorage, makeSession, makeSupabaseEnv, makeEl,
  createContext, runCode, readSrc, injectBridge
} from './isolation-harness.mjs';

const { out, check, section } = makeChecker();

/* ============================================================
   공용 합성 자료
   ============================================================ */
const EDU_CAT = {
  extras: [{ id: 'hire8', title: '채용 시 안전보건교육', cat: 'common', group: 'extras', hours: 8, modules: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ no: n, title: '공통' + n })) }],
  courses: [],
  regular: [{ id: 'reg1', title: '정기안전보건교육(사무직)', cat: 'regular', group: 'regular', hours: 6, file: 'reg1.json',
    tracks: [{ id: 'reg6', label: '6시간', count: 2, hours: 6 }], modules: [{ no: 1, title: '1교시' }, { no: 2, title: '2교시' }] }],
  pro: { courses: [], tracks: [] },
  categories: [], orientation: {}
};
const RISK_CAT = {
  courses: [{ id: 'A', code: 'A', title: 'A 기초·법적 제도', modules: [{ id: 'A-02', title: 'A-02 산업안전보건법 및 위험성평가 법적 의무', minutes: 40, level: ['Basic'], deliverable: 'x', file: 'modules/a-02.json' }] }],
  totals: { modules: 1, hours_label: '40분' }, levels: [{ id: 'Basic', label: '기초' }]
};
const EDU_IDS = ['viewCatalog', 'viewCourse', 'viewCert', 'viewPlayer', 'courseGrid', 'courseHead',
  'moduleList', 'moduleListTitle', 'certHistory', 'certPreview', 'certPreviewBox', 'slideInner', 'printRoot',
  'certName', 'certIssueNote', 'settingsModal', 'storageText', 'storageDot', 'groupTabs', 'catChips',
  'resultCount', 'pinnedWrap', 'pinnedGrid', 'orientBox', 'orientQuizRule', 'courseProgressText',
  'courseProgressBar', 'btnCert', 'certPicker', 'certIssue', 'certCourseBadge'];
const RISK_IDS = ['viewHome', 'viewCourse', 'viewModule', 'viewLegal', 'courseGrid', 'resumeBox', 'homeStats',
  'levelChips', 'shownCount', 'shownModules', 'storageText', 'storageDot', 'courseHead', 'courseModules',
  'moduleHead', 'moduleBody', 'secNavWrap', 'slideInner', 'viewPlayer', 'modBackLabel', 'legalCount', 'legalList'];

function eduEnvJson(uid, store) {
  return JSON.stringify(uid ? { v: 3, ownerId: uid, savedAt: '2026-12-27T00:00:00.000Z', store }
    : { v: 3, guest: true, savedAt: '2026-12-27T00:00:00.000Z', store });
}
function riskEnvJson(uid, store) {
  return JSON.stringify(uid ? { v: 2, ownerId: uid, store } : { v: 2, guest: true, store });
}

/* ============================================================
   edu.js 환경
   ============================================================ */
const EDU_RAW = readSrc('js/edu.js');
const EDU_BRIDGE = `
  window.__eduT = { state: state, route: route, refreshSession: refreshSession, pullServer: pullServer,
    retryProgress: retryProgress, retryCerts: retryCerts, loadStoreForOwner: loadStoreForOwner,
    isDone: isDone, dataPending: dataPending, currentUid: currentUid, memberOwnerReady: memberOwnerReady,
    hasCachedProgress: hasCachedProgress, share: function (uid) { state.accountUid = uid; } };
`;
const EDU_SRC = injectBridge(EDU_RAW, EDU_BRIDGE);

function newEduT(opts = {}) {
  const supaEnv = makeSupabaseEnv({ session: opts.session === undefined ? null : opts.session, tables: opts.tables || {} });
  supaEnv.selectGates = (opts.gates || []).slice();
  if (opts.authGate) supaEnv.getSessionGate = opts.authGate;
  if (opts.selectError) supaEnv.selectError = opts.selectError;
  const env = createContext({
    readyState: 'loading', pathname: '/edu.html', hash: opts.hash || '', ids: EDU_IDS,
    localStorage: makeStorage(opts.seed), supaEnv, fetch: opts.fetch
  });
  runCode(env.context, EDU_SRC, 'js/edu.js');
  const E = env.ctx.__eduT;
  E.state.sb = supaEnv.client;
  if (opts.cat !== false) E.state.cat = opts.cat || EDU_CAT;
  return { ...env, supaEnv, E };
}
async function signInEdu(env, uid, opts = {}) {
  env.supaEnv.session = makeSession(uid);
  env.supaEnv.getSessionGate = null;
  await env.E.refreshSession();
  if (!opts.noFlush) await flush();
}

/* ============================================================ T1 · edu 진도 대기 */
section('T1. edu.js — auth 100ms + progress 1500ms: 세션 확인 직후 캐시·가짜 0 을 그리지 않고 진도 대기 셸');
{
  const gAuth = deferred(), gProg = deferred(), gCert = deferred();
  const env = newEduT({
    session: makeSession('user-A'), authGate: gAuth, gates: [gProg, gCert],
    tables: { hse_edu_progress: [{ user_id: 'user-A', course_id: 'reg1', module_id: 'reg1-m1', quiz_score: 100, completed_at: '2026-12-26T00:00:00Z' }], hse_edu_certificates: [] }
  });
  const E = env.E;
  const p = E.refreshSession();
  /* auth 100ms */
  setTimeout(() => gAuth.resolve(), 100);
  await tick(140);
  check('100ms 뒤 세션 확인 → accountUid=user-A', E.state.accountUid === 'user-A', String(E.state.accountUid));
  check('진도 서버 응답 전: ready.progress=pending · ready.certs=pending', E.state.ready.progress === 'pending' && E.state.ready.certs === 'pending', JSON.stringify(E.state.ready));
  check('서버 행은 아직 반영 전(가짜 완료 0)', E.isDone('reg1', 1) === false);
  check('dataPending()=true (진도 확인 중)', E.dataPending() === true);
  E.route();
  const g = env.dom.els.get('courseGrid');
  check('진도 대기 셸: data-data-state=pending · 확인 중 문구', g.getAttribute('data-data-state') === 'pending' && /학습 기록을 확인하는 중/.test(g.innerHTML), g.getAttribute('data-data-state') + ' ' + g.innerHTML.slice(0, 80));
  check('진도 대기 중 가짜 0/이수/이어서 학습 없음', !/0 \/|이수|이어서 학습|0%/.test(g.innerHTML), g.innerHTML.slice(0, 120));
  /* 1500ms 까지 아직 대기 */
  await tick(300);
  check('auth 완료 뒤에도 progress 응답 전에는 pending 유지', E.state.ready.progress === 'pending' && E.dataPending() === true);
  gProg.resolve();
  await flush(); await flush();
  check('progress 응답 성공 → ready.progress=ok', E.state.ready.progress === 'ok', E.state.ready.progress);
  check('서버 진도 병합(reg1 1교시 완료)', E.isDone('reg1', 1) === true);
  E.route();
  check('확인 후 카탈로그: data-data-state=ok · 서버 진도(1 / 2교시) 표시', g.getAttribute('data-data-state') === 'ok' && /1 \/ 2교시/.test(g.innerHTML), g.getAttribute('data-data-state'));
  check('수료 기록은 별도 readiness 로 아직 pending 이어도 카탈로그를 막지 않는다', E.state.ready.certs === 'pending');
  gCert.resolve();
  await flush(); await flush();
  check('수료 기록 응답 후 ready.certs=ok', E.state.ready.certs === 'ok');
  await p;
}

/* ============================================================ T2 · fresh / stale cache */
section('T2. edu.js — fresh/stale cache 경계: 캐시를 현재 최신처럼 먼저 그리지 않음 · 실패는 stale/error 구분');
{
  /* stale cache: 이 기기 캐시에는 reg1 2교시 완료가 있다고 되어 있으나 서버 확인 전 */
  const seed = { 'hsehub.edu.v3.user-A': eduEnvJson('user-A', { courses: { reg1: { started: '2026-12-20T00:00:00Z', modules: { 2: { done: true, score: 90, at: '2026-12-20T00:00:00Z' } } } }, certs: [] }) };
  const gProg = deferred(), gCert = deferred();
  const env = newEduT({
    session: makeSession('user-A'), gates: [gProg, gCert], seed,
    tables: { hse_edu_progress: [{ user_id: 'user-A', course_id: 'reg1', module_id: 'reg1-m1', quiz_score: 100, completed_at: '2026-12-26T00:00:00Z' }], hse_edu_certificates: [] }
  });
  const E = env.E;
  await signInEdu(env, 'user-A', { noFlush: true });
  await flush();
  E.route();
  const g = env.dom.els.get('courseGrid');
  check('stale 캐시가 있어도 서버 확인 전: pending 셸 (캐시 진도 미표시)', g.getAttribute('data-data-state') === 'pending' && !/1 \/ 2|2 \/ 2|이수|이어서 학습/.test(g.innerHTML), g.innerHTML.slice(0, 100));
  gProg.resolve(); gCert.resolve();
  await flush(); await flush();
  check('서버 확인 후: 캐시(2교시) + 서버(1교시) 병합 → ok', E.state.ready.progress === 'ok' && E.isDone('reg1', 1) && E.isDone('reg1', 2));

  /* stale cache + progress 조회 실패 → '이 기기에 저장된 이전 기록' 라벨이 붙은 stale (현재 최신 아님) */
  const gP2 = deferred(), gC2 = deferred();
  const env2 = newEduT({
    session: makeSession('user-A'), gates: [gP2, gC2], seed,
    selectError: { hse_edu_progress: { message: '모의 실패' } },
    tables: { hse_edu_progress: [], hse_edu_certificates: [] }
  });
  const E2 = env2.E;
  await signInEdu(env2, 'user-A', { noFlush: true });
  await flush();
  gP2.resolve(); gC2.resolve();
  await flush(); await flush();
  check('캐시 있는 상태 + progress 조회 실패 → ready.progress=error', E2.state.ready.progress === 'error');
  E2.route();
  const g2 = env2.dom.els.get('courseGrid');
  check('stale 캐시 화면: data-data-state=stale · "이 기기에 저장된 이전 기록" 라벨 · 다시 확인 버튼',
    g2.getAttribute('data-data-state') === 'stale' && /이 기기에 저장된 이전 기록/.test(g2.innerHTML) && /EDU\.retryProgress\(\)/.test(g2.innerHTML), g2.getAttribute('data-data-state'));
  check('stale 화면을 현재 최신(ok)으로 표기하지 않음', g2.getAttribute('data-data-state') !== 'ok');

  /* fresh(빈 캐시) + progress 조회 실패 → 오류 셸만, 가짜 0 금지 */
  const gP3 = deferred(), gC3 = deferred();
  const env3 = newEduT({
    session: makeSession('user-A'), gates: [gP3, gC3], seed: {},
    selectError: { hse_edu_progress: { message: '모의 실패' } },
    tables: { hse_edu_progress: [], hse_edu_certificates: [] }
  });
  const E3 = env3.E;
  await signInEdu(env3, 'user-A', { noFlush: true });
  await flush();
  gP3.resolve(); gC3.resolve();
  await flush(); await flush();
  E3.route();
  const g3 = env3.dom.els.get('courseGrid');
  check('빈 캐시 + progress 조회 실패 → data-data-state=error 셸 · 다시 확인 버튼', g3.getAttribute('data-data-state') === 'error' && /EDU\.retryProgress\(\)/.test(g3.innerHTML) && /불러오지 못했습니다/.test(g3.innerHTML), g3.getAttribute('data-data-state'));
  check('빈 캐시 실패 화면에 가짜 0/이수/빈 기록 문구 없음', !/0 \/|이수|기록이 없습니다|수강 기록/.test(g3.innerHTML), g3.innerHTML.slice(0, 120));
}

/* ============================================================ T3 · failure / retry (edu) */
section('T3. edu.js — 진도·수료 조회 실패 → 다시 확인(재시도) → 복구');
{
  const env = newEduT({
    session: makeSession('user-A'), seed: {},
    selectError: { hse_edu_progress: { message: '모의 실패' } },
    tables: { hse_edu_progress: [{ user_id: 'user-A', course_id: 'reg1', module_id: 'reg1-m1', quiz_score: 100, completed_at: '2026-12-26T00:00:00Z' }], hse_edu_certificates: [{ user_id: 'user-A', id: 1, course_id: 'reg1', holder_name: '합성A', cert_no: 'CERT-1', hours: 6, issued_at: '2026-12-26', note: '' }] }
  });
  const E = env.E;
  await signInEdu(env, 'user-A');
  check('진도 실패 상태 확인', E.state.ready.progress === 'error');
  env.supaEnv.selectError = null;
  E.retryProgress();
  await flush(); await flush();
  check('retryProgress() → 재조회 성공 · ready.progress=ok', E.state.ready.progress === 'ok' && E.isDone('reg1', 1) === true, E.state.ready.progress);
  check('수료 기록도 성공적으로 병합', E.state.ready.certs === 'ok' && E.state.store.certs.length === 1);

  /* 수료 기록 조회 실패 → #/certs 오류 셸 → retryCerts → 복구 */
  const envC = newEduT({
    session: makeSession('user-A'), seed: {}, hash: '#/certs',
    selectError: { hse_edu_certificates: { message: '모의 실패' } },
    tables: { hse_edu_progress: [], hse_edu_certificates: [{ user_id: 'user-A', id: 1, course_id: 'reg1', holder_name: '합성A', cert_no: 'CERT-1', hours: 6, issued_at: '2026-12-26', note: '' }] }
  });
  const EC = envC.E;
  await signInEdu(envC, 'user-A');
  EC.route();
  const ch = envC.dom.els.get('certHistory');
  check('수료 기록 조회 실패: #/certs → data-data-state=error · 다시 확인 버튼', ch.getAttribute('data-data-state') === 'error' && /EDU\.retryCerts\(\)/.test(ch.innerHTML) && /수료 기록을 불러오지 못했습니다/.test(ch.innerHTML), ch.getAttribute('data-data-state'));
  check('수료 실패 시 "아직 발급한 수료증이 없습니다" 미표시', !/아직 발급한 수료증이 없습니다/.test(ch.innerHTML));
  envC.supaEnv.selectError = null;
  EC.retryCerts();
  await flush(); await flush();
  EC.route();
  check('retryCerts() 성공 → 내 수료증 목록 표시(CERT-1) · ok', EC.state.ready.certs === 'ok' && ch.getAttribute('data-data-state') === 'ok' && /CERT-1/.test(ch.innerHTML), ch.innerHTML.slice(0, 100));
}

/* ============================================================ T4 · direct lesson / hash */
section('T4. edu.js — direct lesson/hash 직접 진입: 대기 중 hash 보존 → 확인 후 해당 교시 열기');
{
  const modBody = { id: 'reg1', modules: [{ no: 1, title: '1교시', slides: [{ title: 's1' }] }, { no: 2, title: '2교시', slides: [{ title: 's1' }] }] };
  const gBody = deferred();
  const fetchStub = (u) => {
    if (/catalog\.json/.test(String(u))) return Promise.resolve({ ok: true, json: () => Promise.resolve(EDU_CAT) });
    if (/reg1\.json/.test(String(u))) return gBody.promise;   /* 교시 본문 로드 중 상태에서 교시·해시 확인 */
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ courses: {} }) });
  };
  const gProg = deferred(), gCert = deferred();
  const env = newEduT({
    session: makeSession('user-A'), gates: [gProg, gCert], hash: '#/learn/reg1/2', fetch: fetchStub,
    tables: { hse_edu_progress: [{ user_id: 'user-A', course_id: 'reg1', module_id: 'reg1-m1', quiz_score: 100, completed_at: '2026-12-26T00:00:00Z' }], hse_edu_certificates: [] }
  });
  const E = env.E;
  await signInEdu(env, 'user-A', { noFlush: true });
  await flush();
  check('대기 중: 해시 #/learn/reg1/2 보존', env.dom.location.hash === '#/learn/reg1/2', env.dom.location.hash);
  check('대기 중: 플레이어 열리지 않고 pending 셸', env.dom.els.get('viewPlayer').classList.contains('hidden') && env.dom.els.get('courseGrid').getAttribute('data-data-state') === 'pending');
  gProg.resolve(); gCert.resolve();
  await flush(); await flush();
  check('확인 후: 해시 보존 · state.course=reg1 · state.seq=2 (직접 진입 교시)', E.state.course && E.state.course.id === 'reg1' && E.state.seq === 2, (E.state.course && E.state.course.id) + '/' + E.state.seq);
  check('확인 후: 해시가 #/course/reg1 로 강제 변경되지 않음', env.dom.location.hash === '#/learn/reg1/2', env.dom.location.hash);
  gBody.resolve({ ok: true, json: () => Promise.resolve(modBody) });
  await flush();
}

/* ============================================================
   risk.js 환경
   ============================================================ */
const RISK_RAW = readSrc('js/risk.js');
const RISK_BRIDGE = `
  window.__riskT = { state: state, route: route, refreshSession: refreshSession, pullServer: pullServer,
    retryProgress: retryProgress, retryLast: retryLast, isDone: function (id) { return modDone(id); },
    dataPending: dataPending, memberOwnerReady: memberOwnerReady };
`;
const RISK_SRC = injectBridge(RISK_RAW, RISK_BRIDGE);
function newRiskT(opts = {}) {
  const supaEnv = makeSupabaseEnv({ session: opts.session === undefined ? null : opts.session, tables: opts.tables || {} });
  supaEnv.selectGates = (opts.gates || []).slice();
  if (opts.selectError) supaEnv.selectError = opts.selectError;
  const env = createContext({
    readyState: 'loading', pathname: '/risk.html', hash: opts.hash || '', ids: RISK_IDS,
    localStorage: makeStorage(opts.seed), supaEnv, fetch: opts.fetch || (() => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }))
  });
  env.dom.ensure('modBackLabel').parentNode = makeEl('a');
  runCode(env.context, RISK_SRC, 'js/risk.js');
  const R = env.ctx.__riskT;
  R.state.sb = supaEnv.client;
  R.state.cat = opts.cat || RISK_CAT;
  return { ...env, supaEnv, R };
}

section('T1/T2. risk.js — 이수·이어 학습 위치를 별도 readiness 로 분리: 대기 중 가짜 0·캐시 슬라이드 미표시 · 실패는 stale/error');
{
  const seed = { 'hsehub.risk.v2.user-A': riskEnvJson('user-A', { modules: { 'A-02': { done: true, quizScore: 80, last: 7 } }, settings: {} }) };
  const gProg = deferred(), gLast = deferred();
  const env = newRiskT({
    session: makeSession('user-A'), gates: [gProg, gLast], seed,
    tables: { hse_edu_progress: [{ user_id: 'user-A', course_id: 'risk-a', module_id: 'risk-a02', quiz_score: 100, completed_at: '2026-12-26T00:00:00Z' }], risk_learning_state: [{ user_id: 'user-A', module_id: 'risk-a02', last_lesson_no: 3, content_version: '1', updated_at: '2026-12-26T00:00:00Z' }] }
  });
  const R = env.R;
  env.supaEnv.session = makeSession('user-A');
  await R.refreshSession();
  await flush();
  check('risk: 진도·위치 대기 중 ready.progress=pending · ready.last=pending', R.state.ready.progress === 'pending' && R.state.ready.last === 'pending', JSON.stringify(R.state.ready));
  R.route();
  const g = env.dom.els.get('courseGrid');
  check('risk 대기 셸: pending · 확인 중 문구 · 캐시 위치(슬라이드 7)·0/1 없음', g.getAttribute('data-data-state') === 'pending' && /학습 기록을 확인하는 중/.test(g.innerHTML) && !/0\/1|0 \/ 1|슬라이드 7|이어서 학습/.test(g.innerHTML), g.innerHTML.slice(0, 90));
  gProg.resolve(); gLast.resolve();
  await flush(); await flush();
  check('risk 확인 후: progress=ok · last=ok · 서버 이수(1/1)·서버 위치(3) 반영', R.state.ready.progress === 'ok' && R.state.ready.last === 'ok' && R.isDone('A-02') && R.state.store.modules['A-02'].last === 3, JSON.stringify(R.state.ready));

  /* 이수 조회 실패 + 캐시 있음 → stale 라벨 */
  const g1 = deferred(), g2 = deferred();
  const envS = newRiskT({
    session: makeSession('user-A'), gates: [g1, g2], seed,
    selectError: { hse_edu_progress: { message: '모의 실패' } },
    tables: { hse_edu_progress: [], risk_learning_state: [] }
  });
  const RS = envS.R;
  envS.supaEnv.session = makeSession('user-A');
  await RS.refreshSession(); await flush();
  g1.resolve(); g2.resolve(); await flush(); await flush();
  RS.route();
  const gs = envS.dom.els.get('courseGrid');
  check('risk 캐시 있음 + 이수 조회 실패 → data-data-state=stale · 이전 기록 라벨 · 다시 확인', gs.getAttribute('data-data-state') === 'stale' && /이 기기에 저장된 이전 기록/.test(gs.innerHTML) && /RISK\.retryProgress\(\)/.test(gs.innerHTML), gs.getAttribute('data-data-state'));

  /* 이어 학습 위치 조회 실패 → 캐시된 슬라이드 위치를 현재처럼 표시하지 않음 */
  const g3 = deferred(), g4 = deferred();
  const envL = newRiskT({
    session: makeSession('user-A'), gates: [g3, g4], seed,
    selectError: { risk_learning_state: { message: '모의 실패' } },
    tables: { hse_edu_progress: [], risk_learning_state: [] }
  });
  const RL = envL.R;
  envL.supaEnv.session = makeSession('user-A');
  await RL.refreshSession(); await flush();
  g3.resolve(); g4.resolve(); await flush(); await flush();
  check('risk last 조회 실패 → ready.progress=ok · ready.last=error', RL.state.ready.progress === 'ok' && RL.state.ready.last === 'error');
  RL.route();
  const rb = envL.dom.els.get('resumeBox');
  check('last 실패: 이어서 학습 박스에 캐시 슬라이드 7 대신 stale 안내 + 다시 확인', /이어 학습 위치를 서버에서 확인하지 못했습니다/.test(rb.innerHTML) && /RISK\.retryLast\(\)/.test(rb.innerHTML) && !/슬라이드 7/.test(rb.innerHTML), rb.innerHTML.slice(0, 120));

  /* 빈 캐시 + 이수 조회 실패 → 오류 셸 (가짜 0 금지) */
  const g5 = deferred(), g6 = deferred();
  const envF = newRiskT({
    session: makeSession('user-A'), gates: [g5, g6], seed: {},
    selectError: { hse_edu_progress: { message: '모의 실패' } },
    tables: { hse_edu_progress: [], risk_learning_state: [] }
  });
  const RF = envF.R;
  envF.supaEnv.session = makeSession('user-A');
  await RF.refreshSession(); await flush();
  g5.resolve(); g6.resolve(); await flush(); await flush();
  RF.route();
  const gf = envF.dom.els.get('courseGrid');
  check('risk 빈 캐시 + 이수 실패 → error 셸 · 다시 확인 · 가짜 0 없음', gf.getAttribute('data-data-state') === 'error' && /RISK\.retryProgress\(\)/.test(gf.innerHTML) && !/0\/1|0 \/ 1/.test(gf.innerHTML), gf.getAttribute('data-data-state'));
}

/* ============================================================
   workspace.js 환경
   ============================================================ */
const WS_RAW = readSrc('js/workspace.js');
const WS_BRIDGE = `
  window.__wsT = { S: S, renderHome: renderHome, renderHomeClass: renderHomeClass, renderClass: renderClass,
    renderEdu: renderEdu, renderJsa: renderJsa, loadCatalog: loadCatalog, loadEduRemote: loadEduRemote,
    loadRiskCat: loadRiskCat, resetWorkspaceData: resetWorkspaceData, retryData: retryData,
    viewEduStore: viewEduStore, lectures: lectures, eduProgress: eduProgress };
`;
const WS_SRC = injectBridge(WS_RAW, WS_BRIDGE);
const WS_IDS = ['workspaceView', 'wsContinueList', 'wsHomeClass', 'wsHomeClassHint', 'wsClassList', 'wsClassHint',
  'wsClassReco', 'wsJsaList', 'wsEduList', 'wsPostList'];

function newWsT(opts = {}) {
  const supa = makeSupabaseEnv({ session: opts.session || null, tables: opts.tables || {} });
  const uid = opts.uid === undefined ? 'user-A' : opts.uid;
  const fetch = opts.fetch || (() => Promise.resolve({ ok: true, json: () => Promise.resolve(EDU_CAT) }));
  const env = createContext({
    readyState: 'loading', pathname: '/index.html', ids: WS_IDS,
    localStorage: makeStorage(opts.seed), supaEnv: supa, fetch
  });
  env.ctx.HSEAuth = {
    session: () => (uid ? makeSession(uid) : null),
    sessionReady: () => true, role: () => 'member', roleReady: () => true,
    authState: () => (uid ? 'member' : 'guest'), client: () => supa.client
  };
  env.ctx.HB = { session: () => (uid ? makeSession(uid) : null), client: () => supa.client, role: () => 'member', roleText: () => '정회원' };
  env.ctx.HU = { wsAllowed: () => !!uid };
  env.ctx.window.HSW = null;
  runCode(env.context, WS_SRC, 'js/workspace.js');
  env.ctx.document.dispatchEvent({ type: 'DOMContentLoaded' });
  const W = env.ctx.__wsT;
  W.S.view = 'workspace';
  return { ...env, supa, W, els: env.dom.els };
}

section('T5. workspace.js — new-device(빈 캐시): 카탈로그 완료만으로 기록 없음 단정 0 · 계정 서버 기록(진도·수료) 확인 후 표시');
{
  const tables = {
    hse_edu_progress: [{ user_id: 'user-A', course_id: 'reg1', module_id: 'reg1-m1', quiz_score: 100, completed_at: '2026-12-26T00:00:00Z' }],
    hse_edu_certificates: [{ user_id: 'user-A', id: 1, course_id: 'reg1', holder_name: '합성A', cert_no: 'CERT-1', hours: 6, issued_at: '2026-12-26', note: '' }],
    jsa_documents: []
  };
  const gEdu = deferred();
  const env = newWsT({ uid: 'user-A', session: makeSession('user-A'), tables });
  /* eduRemote 조회를 지연시킨다: hse_edu_progress select gate */
  env.supa.selectGates = [gEdu];
  const W = env.W;
  W.S.tab = 'class';
  W.renderClass();
  await flush(); await flush();      /* catalog ok */
  const box = env.els.get('wsClassList');
  check('카탈로그 완료 후 서버 학습 기록 대기 중: pending · "듣고 있는 강의 없음" 미표시', box.getAttribute('data-data-state') === 'pending' && /학습 기록을 불러오는 중/.test(box.innerHTML) && !/듣고 있는 강의가 없습니다|기록이 없습니다/.test(box.innerHTML), box.getAttribute('data-data-state') + ' ' + box.innerHTML.slice(0, 80));
  gEdu.resolve();
  await flush(); await flush();
  check('서버 기록 도착 후: ok · 서버 진도(reg1 1교시)로 강의실 표시', box.getAttribute('data-data-state') === 'ok' && /정기안전보건교육/.test(box.innerHTML) && /1\/2교시/.test(box.innerHTML), box.innerHTML.slice(0, 140));
  check('새 기기에서도 "듣고 있는 강의가 없습니다" 빈 상태 아님', !/듣고 있는 강의가 없습니다/.test(box.innerHTML));

  /* 교육·학습 기록 탭: 서버 진도·수료 기록 표시 */
  W.S.tab = 'edu';
  W.renderEdu();
  await flush();
  const eb = env.els.get('wsEduList');
  check('교육·학습 기록 탭: ok · 서버 수강 기록(reg1) · 이수 기록(CERT-1) 표시', eb.getAttribute('data-data-state') === 'ok' && /정기안전보건교육/.test(eb.innerHTML) && /CERT-1/.test(eb.innerHTML), eb.innerHTML.slice(0, 140));
  check('새 기기에서도 "수강 기록이 없습니다" 오표시 0', !/수강 기록이 없습니다/.test(eb.innerHTML));

  /* 홈 "현재 강의실" 요약도 서버 기록으로 */
  W.S.tab = 'home';
  W.renderHomeClass();
  await flush();
  const hc = env.els.get('wsHomeClass');
  check('홈 현재 강의실: ok · 서버 진도 강의 표시', hc.getAttribute('data-data-state') === 'ok' && /정기안전보건교육/.test(hc.innerHTML), hc.innerHTML.slice(0, 120));

  /* 서버 기록 조회 실패 → error+재시도 (빈 상태 아님) */
  const envF = newWsT({ uid: 'user-A', session: makeSession('user-A'), tables: {} });
  envF.supa.selectError = { hse_edu_progress: { message: '모의 실패' } };
  const WF = envF.W;
  WF.S.tab = 'edu';
  WF.renderEdu();
  await flush(); await flush(); await flush();
  const fb = envF.els.get('wsEduList');
  check('빈 캐시 + 서버 기록 실패 → error+다시 시도 · 빈 상태 문구 없음', fb.getAttribute('data-data-state') === 'error' && /data-ws-retry="edu"/.test(fb.innerHTML) && !/수강 기록이 없습니다/.test(fb.innerHTML), fb.getAttribute('data-data-state'));
  envF.supa.selectError = null;
  WF.retryData('edu');
  await flush(); await flush(); await flush();
  check('재시도 성공(실제 서버 기록 0건 확인 후) → ok · 빈 상태 표시', fb.getAttribute('data-data-state') === 'ok' && /수강 기록이 없습니다/.test(fb.innerHTML), fb.getAttribute('data-data-state'));
}

section('T6. workspace.js — A→B 계정 전환 중 카탈로그 pending 교착 0 (공개 카탈로그는 epoch 와 분리·전환 시 재시작)');
{
  const gCatA = deferred();
  let call = 0;
  const fetchStub = () => {
    call++;
    if (call === 1) return gCatA.promise;
    return Promise.resolve({ ok: true, json: () => Promise.resolve(EDU_CAT) });
  };
  const env = newWsT({ uid: 'user-A', session: makeSession('user-A'), seed: {}, fetch: fetchStub });
  const W = env.W;
  W.S.tab = 'class';
  W.renderClass();                          /* A: 카탈로그 1차 조회 시작(보류) */
  await flush();
  check('A 조회 중: catalog=pending · 강의실 pending 셸', W.S.status.catalog === 'pending' && env.els.get('wsClassList').getAttribute('data-data-state') === 'pending');
  /* A→B 전환 */
  env.ctx.HSEAuth.session = () => makeSession('user-B');
  env.ctx.HB.session = () => makeSession('user-B');
  W.resetWorkspaceData();                   /* epoch 증가 + pending 공개 조회 원자적 리셋 */
  check('resetWorkspaceData 뒤 eduRemote=idle · eduRemoteUid 빈 값(이전 계정 서버 기록 무효화)', W.S.status.eduRemote === 'idle' && W.S.eduRemoteUid === '');
  W.renderClass();                          /* B: 새 조회 시작 */
  await flush(); await flush(); await flush();
  const box = env.els.get('wsClassList');
  check('B 전환 뒤 카탈로그 교착 없음: status=catalog=ok · 강의실 ok(빈 상태 또는 목록)', W.S.status.catalog === 'ok' && box.getAttribute('data-data-state') === 'ok' && !/불러오는 중/.test(box.innerHTML), W.S.status.catalog + ' ' + box.getAttribute('data-data-state'));
  check('B 상태의 catalog 는 B 계정 기준(2차 조회)', call >= 2, 'calls=' + call);
  /* 뒤늦게 도착한 A 의 첫 조회 응답이 상태를 덮지 않는다 */
  gCatA.resolve({ ok: true, json: () => Promise.resolve(EDU_CAT) });
  await flush(); await flush();
  check('늦은 A 응답 뒤에도 B UI ok 유지', W.S.status.catalog === 'ok' && env.els.get('wsClassList').getAttribute('data-data-state') === 'ok');
}

/* ============================================================
   F-01. workspace.js — 빈 계정 홈 「이어서 하기」
   카탈로그 최종 성공(진짜 빈 상태) · 실패(실행 가능한 재시도) · 지연 순서 교차 · 소유자 전환 stale 콜백
   ============================================================ */
section('F-01. workspace.js — 빈 계정 홈 「이어서 하기」: 카탈로그 최종 성공·실패 재시도·지연 순서·소유자 전환');
{
  /* F-01a: 빈 계정 C · JSA remote 빠름 + 카탈로그 지연 → 카탈로그 완료 뒤 진짜 빈 상태(ok), pending 잔류 0 */
  const gCat = deferred();
  let catCalls = 0;
  const fetchStub = () => { catCalls++; return gCat.promise; };
  const env = newWsT({ uid: 'user-C', session: makeSession('user-C'), tables: { jsa_documents: [], hse_edu_progress: [], hse_edu_certificates: [] }, fetch: fetchStub });
  const W = env.W; W.S.tab = 'home';
  W.renderHome();
  await flush(); await flush();
  const box = env.els.get('wsContinueList');
  check('F-01a 빈 계정 C: JSA remote 완료·카탈로그 대기 중 pending (가짜 빈 상태 아님)',
    W.S.status.jsaRemote === 'ok' && W.S.status.catalog === 'pending' && box.getAttribute('data-data-state') === 'pending' && !/없습니다/.test(box.innerHTML),
    W.S.status.jsaRemote + '/' + W.S.status.catalog + ' ' + box.getAttribute('data-data-state'));
  check('F-01a 카탈로그 대기 중 renderHome 재렌더 예약 토큰 있음', !!W.S.homeCatalogWait);
  gCat.resolve({ ok: true, json: () => Promise.resolve(EDU_CAT) });
  await flush(); await flush(); await flush(); await flush();
  check('F-01a 카탈로그 완료 후 빈 계정 최종 상태: ok · "아직 이어서 할 작업이 없습니다" · pending 잔류 0',
    box.getAttribute('data-data-state') === 'ok' && /아직 이어서 할 작업이 없습니다/.test(box.innerHTML) && !/준비하는 중|불러오는 중|data-data-state="pending"/.test(box.innerHTML),
    box.getAttribute('data-data-state') + ' ' + box.innerHTML.slice(0, 70));
  check('F-01a 홈 현재 강의실도 ok · 빈 상태(서버 기록 0건 확인 후)',
    env.els.get('wsHomeClass').getAttribute('data-data-state') === 'ok' && /듣고 있는 강의가 없습니다/.test(env.els.get('wsHomeClass').innerHTML),
    env.els.get('wsHomeClass').getAttribute('data-data-state'));
  check('F-01a 카탈로그 조회 1회만(중복 로드 0) · 예약 토큰 소거', catCalls === 1 && W.S.homeCatalogWait === null, 'calls=' + catCalls);
}
{
  /* F-01b: 카탈로그 로드 실패 → 무한 pending 대신 error + 실행 가능한 재시도 → 재시도 성공 → 빈 상태 */
  let fail = true, calls = 0;
  const fetchStub = () => { calls++; return fail
    ? Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({}) })
    : Promise.resolve({ ok: true, json: () => Promise.resolve(EDU_CAT) }); };
  const env = newWsT({ uid: 'user-C', session: makeSession('user-C'), tables: { jsa_documents: [], hse_edu_progress: [], hse_edu_certificates: [] }, fetch: fetchStub });
  const W = env.W; W.S.tab = 'home';
  W.renderHome();
  await flush(); await flush(); await flush(); await flush();
  const box = env.els.get('wsContinueList');
  check('F-01b 카탈로그 실패: pending 아님 · error 상태', box.getAttribute('data-data-state') === 'error' && !/준비하는 중|불러오는 중/.test(box.innerHTML), box.getAttribute('data-data-state') + ' ' + box.innerHTML.slice(0, 70));
  check('F-01b 실행 가능한 재시도 버튼(data-ws-retry="home-class")·"다시 시도" 표시', /data-ws-retry="home-class"/.test(box.innerHTML) && /다시 시도/.test(box.innerHTML));
  check('F-01b 홈 현재 강의실 error + 다시 시도(class)', env.els.get('wsHomeClass').getAttribute('data-data-state') === 'error' && /data-ws-retry="class"/.test(env.els.get('wsHomeClass').innerHTML));
  check('F-01b 실패 뒤 자동 재조회 반복 없음(조회 1회)', calls === 1, 'calls=' + calls);
  fail = false;
  W.retryData('home-class');
  await flush(); await flush(); await flush(); await flush();
  check('F-01b 재시도 → 카탈로그 성공 → 빈 계정 최종 빈 상태(ok) · 조회 2회',
    box.getAttribute('data-data-state') === 'ok' && /아직 이어서 할 작업이 없습니다/.test(box.innerHTML) && calls === 2,
    'calls=' + calls + ' ' + box.getAttribute('data-data-state'));
}
{
  /* F-01c: 지연 순서 교차 — 카탈로그 먼저 완료 + JSA remote 늦게 → 최종 빈 상태 */
  const gJsa = deferred();
  const env = newWsT({ uid: 'user-C', session: makeSession('user-C'), tables: { jsa_documents: [], hse_edu_progress: [], hse_edu_certificates: [] } });
  env.supa.selectGates = [gJsa];
  const W = env.W; W.S.tab = 'home';
  W.renderHome();
  await flush(); await flush(); await flush();
  const box = env.els.get('wsContinueList');
  check('F-01c 카탈로그 먼저 완료·JSA remote 대기: pending · 빈 상태 단정 0',
    W.S.status.catalog === 'ok' && W.S.status.jsaRemote === 'pending' && box.getAttribute('data-data-state') === 'pending' && !/없습니다/.test(box.innerHTML),
    W.S.status.catalog + '/' + W.S.status.jsaRemote + ' ' + box.getAttribute('data-data-state'));
  gJsa.resolve();
  await flush(); await flush(); await flush(); await flush();
  check('F-01c JSA remote 도착 후: 최종 빈 상태 ok · pending 잔류 0',
    box.getAttribute('data-data-state') === 'ok' && /아직 이어서 할 작업이 없습니다/.test(box.innerHTML) && !/불러오는 중|준비하는 중/.test(box.innerHTML),
    box.getAttribute('data-data-state') + ' ' + box.innerHTML.slice(0, 60));
}
{
  /* F-01d: view/tab 일치 가드 — 카탈로그 응답 전에 다른 탭으로 가면 홈 재렌더를 건너뛴다 */
  const gCat = deferred();
  let calls = 0;
  const fetchStub = () => { calls++; return gCat.promise; };
  const env = newWsT({ uid: 'user-C', session: makeSession('user-C'), tables: { jsa_documents: [], hse_edu_progress: [], hse_edu_certificates: [] }, fetch: fetchStub });
  const W = env.W; W.S.tab = 'home';
  W.renderHome();
  await flush(); await flush();
  const box = env.els.get('wsContinueList');
  check('F-01d 준비: 홈 pending · 콜백 예약', box.getAttribute('data-data-state') === 'pending' && !!W.S.homeCatalogWait);
  W.S.tab = 'class'; W.renderClass();      /* 카탈로그 응답 전에 다른 탭으로 이동 */
  gCat.resolve({ ok: true, json: () => Promise.resolve(EDU_CAT) });
  await flush(); await flush(); await flush();
  check('F-01d 탭(class)이 바뀐 뒤 도착한 카탈로그로 홈을 다시 그리지 않는다(홈은 pending 그대로)',
    box.getAttribute('data-data-state') === 'pending' && W.S.homeCatalogWait === null, box.getAttribute('data-data-state'));
  W.S.tab = 'home'; W.renderHome();
  await flush(); await flush(); await flush();
  check('F-01d 홈으로 돌아오면 같은 카탈로그(ok)로 추가 조회 없이 진짜 빈 상태 렌더',
    box.getAttribute('data-data-state') === 'ok' && /아직 이어서 할 작업이 없습니다/.test(box.innerHTML) && calls === 1, 'calls=' + calls);
}
{
  /* F-01e: 소유자 전환 — 빈 계정 C(카탈로그 보류) → 이력 있는 회원 A · 늦은 C 응답/stale 콜백 무시 */
  const gCatOld = deferred();
  let calls = 0;
  const fetchStub = () => { calls++; if (calls === 1) return gCatOld.promise; return Promise.resolve({ ok: true, json: () => Promise.resolve(EDU_CAT) }); };
  const tables = {
    jsa_documents: [{ id: 'a-doc-1', user_id: 'user-A', doc_no: 'SYN-A-001', revision_no: 1, job_title: '합성A 배관 작업', status: 'draft', updated_at: '2026-12-26T01:00:00Z', created_at: '2026-12-26T01:00:00Z' }],
    hse_edu_progress: [], hse_edu_certificates: []
  };
  const env = newWsT({ uid: 'user-C', session: makeSession('user-C'), tables, fetch: fetchStub });
  const W = env.W; W.S.tab = 'home';
  W.renderHome();
  await flush(); await flush();
  const box = env.els.get('wsContinueList');
  check('F-01e 전환 전 빈 C: 카탈로그 보류 중 pending · 예약 토큰 있음', W.S.status.catalog === 'pending' && box.getAttribute('data-data-state') === 'pending' && !!W.S.homeCatalogWait);
  env.ctx.HSEAuth.session = () => makeSession('user-A');
  env.ctx.HB.session = () => makeSession('user-A');
  env.supa.session = makeSession('user-A');
  W.resetWorkspaceData();
  check('F-01e resetWorkspaceData: 예약 콜백 토큰 무효화 · 이전 계정 remote 무효화', W.S.homeCatalogWait === null && W.S.status.jsaRemote === 'idle' && W.S.jsaRemoteUid === '');
  W.renderHome();
  await flush(); await flush(); await flush(); await flush();
  check('F-01e A 전환 뒤: 새 조회(2차)로 합성A JSA 카드 표시(ok) · 카탈로그 호출 2회',
    box.getAttribute('data-data-state') === 'ok' && /SYN-A-001/.test(box.innerHTML) && calls === 2, 'calls=' + calls + ' ' + box.innerHTML.slice(0, 80));
  gCatOld.resolve({ ok: true, json: () => Promise.resolve(EDU_CAT) });
  await flush(); await flush(); await flush();
  check('F-01e 늦은 C 시점 응답 뒤에도 A 카드 유지 · 빈 상태/pending 복귀 0 · 추가 조회 0',
    box.getAttribute('data-data-state') === 'ok' && /SYN-A-001/.test(box.innerHTML) && !/아직 이어서 할 작업이 없습니다|준비하는 중/.test(box.innerHTML) && calls === 2,
    'calls=' + calls + ' ' + box.getAttribute('data-data-state'));
}

/* ============================================================
   auth.js 환경 — T3·T7
   ============================================================ */
const AUTH_RAW = readSrc('js/auth.js');
const AUTH_BRIDGE = `
  window.__authT = { state: state, authPhase: authPhase, rolePhase: rolePhase, retryAuth: retryAuth, paintBadge: paintBadge, loadRole: loadRole };
`;
const AUTH_SRC = injectBridge(AUTH_RAW, AUTH_BRIDGE);

function newAuthT(opts = {}) {
  const supa = makeSupabaseEnv({ session: opts.session || null });
  if (opts.gate) supa.getSessionGate = opts.gate;
  if (opts.authError) supa.getSessionError = opts.authError;
  supa.client.rpc = (name, args) => {
    if (opts.rpc) return Promise.resolve(opts.rpc(name, args) || { data: null, error: null });
    return Promise.resolve({ data: null, error: null });
  };
  const env = createContext({
    readyState: 'loading', pathname: '/index.html', ids: ['hauthModal', 'toastContainer', 'uhAccountMenu'],
    localStorage: makeStorage(opts.seed), supaEnv: supa
  });
  const badge = makeEl('badge'); const text = makeEl('roletext');
  const adminBtn = makeEl('adminBtn'); adminBtn.hidden = false;
  badge.querySelector = (sel) => (sel === '[data-hb-role-text]' ? text : null);
  env.ctx.document.querySelectorAll = (sel) => {
    if (sel === '[data-hb-role-badge]') return [badge];
    if (sel === '[data-hb-admin]') return [adminBtn];
    return [];
  };
  env.ctx.document.querySelector = () => null;
  const roleEvents = [];
  env.ctx.document.addEventListener('hse:role', (e) => roleEvents.push(e.detail || {}));
  runCode(env.context, AUTH_SRC, 'js/auth.js');
  env.ctx.document.dispatchEvent({ type: 'DOMContentLoaded' });
  return { ...env, supa, badge, text, adminBtn, roleEvents, A: env.ctx.HSEAuth, T: env.ctx.__authT };
}

const ROLE_OK = (name) => {
  if (name === 'sync_my_member_profile') return { data: { role: 'member' }, error: null };
  if (name === 'hse_my_role') return { data: 'member', error: null };
  if (name === 'hse_is_admin') return { data: false, error: null };
  return { data: null, error: null };
};
const ROLE_FAIL = () => ({ data: null, error: { message: 'simulated role failure' } });

section('T7. auth.js — 역할 조회 오류·unknown 시 member 폴백 금지 · 인증(authenticated)과 확인된 역할(confirmed role) 구분 · 권한 UI fail-closed');
{
  const env = newAuthT({ session: makeSession('user-A'), rpc: ROLE_FAIL });
  await flush(); await flush();
  const A = env.A;
  check('세션 확인(authState=member)과 별개로 역할은 확인되지 않음', A.authState() === 'member' && A.roleConfirmed() === false && A.rolePhase() === 'error', A.authState() + '/' + A.rolePhase());
  check('역할 조회 실패 → role()=null · member 로 승격되지 않는다', A.role() === null);
  check('isAdmin()=false · isMember()=false (fail-closed)', A.isAdmin() === false && A.isMember() === false);
  check('배지 data-state=error · "등급 확인 필요" · 정회원/회원 표시 없음', env.badge.getAttribute('data-state') === 'error' && /등급 확인 필요/.test(env.text.innerHTML) && !/정회원|관리자/.test(env.text.innerHTML), env.text.innerHTML);
  check('관리자 전용 UI([data-hb-admin]) 숨김', env.adminBtn.hidden === true);
  const menu = env.ctx.document.getElementById('uhAccountMenu');
  check('계정 메뉴: 작업공간·관리자·API 키 CTA 숨김 · 회원 등급 다시 확인 버튼만', !/data-ha="workspace"/.test(menu.innerHTML) && !/data-ha="admin"/.test(menu.innerHTML) && !/data-ha="byok"/.test(menu.innerHTML) && /data-ha="retry-role"/.test(menu.innerHTML), (menu.innerHTML || '').slice(0, 120));
  check('hse:role 이벤트에 confirmed=false · error=true · role=null', env.roleEvents.some((d) => d.ready === true && d.role === null && d.confirmed === false && d.error === true), JSON.stringify(env.roleEvents.slice(-1)));

  /* 예전 board.js 경로가 member 로 폴백해 알려 와도 승격되지 않는다 */
  env.ctx.document.dispatchEvent(new env.ctx.CustomEvent('hse:role', { detail: { role: 'member', ready: true } }));
  check('legacy hse:role(member) 이벤트로 role=member 승격 0', A.role() === null && A.roleConfirmed() === false, String(A.role()));

  /* 재시도 → 역할 확인 성공 */
  env.supa.client.rpc = (name) => Promise.resolve(ROLE_OK(name));
  await A.retry();
  await flush();
  check('재시도(role 조회) 성공 → confirmed member · roleReady=true', A.role() === 'member' && A.roleConfirmed() === true && A.roleReady() === true && A.rolePhase() === 'confirmed');
  check('성공 후 배지 data-state=member · 정회원 표시', env.badge.getAttribute('data-state') === 'member' && /정회원/.test(env.text.innerHTML), env.text.innerHTML);
  check('관리자 아닌 member → 관리자 UI 숨김 유지', env.adminBtn.hidden === true);
  const menu2 = env.ctx.document.getElementById('uhAccountMenu');
  check('확인된 member → 계정 메뉴에 작업공간 CTA 표시(등급 확인 후)', /data-ha="workspace"/.test(menu2.innerHTML));
}

section('T7-b. auth.js — unknown 역할 값·hse_is_admin false 만으로는 member 로 폴백하지 않는다 · 역할 대기(pending)는 인증 완료와 구분');
{
  /* sync_my_member_profile → 이상한 값, hse_my_role → 빈 값, hse_is_admin → false */
  const env = newAuthT({
    session: makeSession('user-B'),
    rpc: (name) => (name === 'sync_my_member_profile' ? { data: { role: 'weird_role' }, error: null }
      : name === 'hse_my_role' ? { data: '', error: null } : { data: false, error: null })
  });
  await flush(); await flush();
  check('unknown 값 + hse_is_admin=false → member 폴백 없음(confirmed=false, role=null)', env.A.roleConfirmed() === false && env.A.role() === null && env.A.rolePhase() === 'error');

  /* hse_is_admin=true → admin 확인(권한은 확인된 값만 채택) */
  const envAdm = newAuthT({
    session: makeSession('user-A'),
    rpc: (name) => (name === 'sync_my_member_profile' ? { data: null, error: { message: 'fail' } } : name === 'hse_my_role' ? { data: null, error: null } : { data: true, error: null })
  });
  await flush(); await flush();
  check('sync/my_role 실패에도 hse_is_admin=true → 확인된 admin', envAdm.A.role() === 'admin' && envAdm.A.roleConfirmed() === true && envAdm.A.isAdmin() === true);
  check('확인된 admin → 관리자 UI 표시', envAdm.adminBtn.hidden === false);

  /* 역할 조회 지연: 세션(인증)은 확인됐지만 역할은 아직 확인 전(pending) — 별개 상태 */
  const gAuth2 = deferred();
  const envP2 = newAuthT({ session: makeSession('user-A'), gate: gAuth2 });
  let resolveRole; const roleGate = new Promise((r) => { resolveRole = r; });
  envP2.supa.client.rpc = (name) => roleGate.then(() => ROLE_OK(name));
  gAuth2.resolve();
  await flush(); await flush();
  check('인증 완료 직후: authState=member 이지만 rolePhase=pending · roleConfirmed=false', envP2.A.authState() === 'member' && envP2.A.rolePhase() === 'pending' && envP2.A.roleConfirmed() === false && envP2.A.role() === null, envP2.A.authState() + '/' + envP2.A.rolePhase());
  check('역할 대기 배지: 이름 + 등급 확인 중 (정회원 단정 없음)', /등급 확인 중/.test(envP2.text.innerHTML) && !/정회원/.test(envP2.text.innerHTML), envP2.text.innerHTML);
  resolveRole();
  await flush(); await flush();
  check('역할 응답 후: confirmed member', envP2.A.rolePhase() === 'confirmed' && envP2.A.role() === 'member');
}

console.log('\n============================================================');
console.log(` HSE-INITIAL-STATE-UX-01 표적 보완 단위 검증: ${out.passed} / ${out.passed + out.failed} PASS, 실패 ${out.failed}`);
console.log('============================================================');
if (out.failed) { console.log('\n실패 목록:'); out.failures.forEach((f) => console.log(' - ' + f)); }
process.exit(out.failed ? 1 : 0);
