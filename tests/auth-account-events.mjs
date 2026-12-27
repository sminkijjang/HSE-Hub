/**
 * Issue #34 auth.js 계정 이벤트 계약·로그아웃 의도 보존·실패 복구 독립 모의 검증 (Node vm, 오프라인)
 *
 *   node tests/auth-account-events.mjs
 *
 * js/auth.js 를 실제 소스 그대로 vm 에서 실행하고, Supabase 클라이언트·DOM 만 가짜로 둔다.
 */
import {
  makeChecker, deferred, flush, tick, makeSession, makeSupabaseEnv,
  createContext, runCode, readSrc, injectBridge, CustomEventShim
} from './isolation-harness.mjs';

const AUTH_RAW = readSrc('js/auth.js');
const AUTH_BRIDGE = `
  window.__auth = {
    state: state,
    applySession: applySession, logout: logout, resetAccountView: resetAccountView, notifyAccountChange: notifyAccountChange,
    client: client, setSb: function (c) { state.sb = c; }, getSb: function () { return state.sb; },
    emitAccountEvent: emitAccountEvent
  };
`;
const AUTH_SRC = injectBridge(AUTH_RAW, AUTH_BRIDGE);
const { out, check, section } = makeChecker();

function toastTexts(env) {
  const body = env.dom.document.body;
  const out = [];
  (body.children || []).forEach((box) => (box.children || []).forEach((el) => out.push(el.textContent)));
  return out;
}

function makeAuth(opts = {}) {
  const supaEnv = makeSupabaseEnv(opts.supa || {});
  const env = createContext({
    readyState: 'loading',
    hostname: opts.hostname || '127.0.0.1',
    supaEnv
  });
  const events = [];
  env.dom.document.addEventListener('hse:account-reset', (e) => events.push({ type: 'reset', detail: e.detail }));
  env.dom.document.addEventListener('hse:account-changed', (e) => events.push({ type: 'changed', detail: e.detail }));
  runCode(env.context, AUTH_SRC, 'js/auth.js');
  return { ...env, supaEnv, A: env.ctx.__auth, events };
}

function installSpyModules(env) {
  const calls = [];
  ['JSA', 'EDU', 'RISK', 'HSEBYOK'].forEach((name) => {
    env.ctx[name] = {
      resetAccountView(reason) { calls.push({ mod: name, fn: 'reset', reason }); },
      onAccountChange(reason, detail) { calls.push({ mod: name, fn: 'change', reason, detail }); }
    };
  });
  return calls;
}

function makeAuthClient(opts = {}) {
  const seq = [];
  let signOutCall = 0;
  const client = {
    rpc() { return Promise.resolve({ data: null, error: null }); },
    auth: {
      getSession() { return Promise.resolve({ data: { session: opts.session || null }, error: null }); },
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
      async signOut(o) {
        signOutCall++;
        seq.push(o || null);
        if (opts.signOut) return opts.signOut(o, signOutCall);
        return { error: null };
      }
    },
    _seq: seq
  };
  return client;
}

/* ============================================================ */
section('1. hse:account-reset / hse:account-changed 이벤트 계약 + EDU·RISK·HSEBYOK·JSA 훅 호출');
{
  const env = makeAuth();
  const calls = installSpyModules(env);
  const A = env.A;

  A.resetAccountView('logout');
  const resetEv = env.events.find((e) => e.type === 'reset');
  check('resetAccountView → hse:account-reset {reason:"logout"} 발행', !!resetEv && resetEv.detail.reason === 'logout');
  check('resetAccountView → JSA·EDU·RISK·HSEBYOK resetAccountView 모두 호출',
    ['JSA', 'EDU', 'RISK', 'HSEBYOK'].every((m) => calls.some((c) => c.mod === m && c.fn === 'reset' && c.reason === 'logout')));

  const detail = { reason: 'switch', previousUserId: 'user-A', userId: 'user-B' };
  A.notifyAccountChange('switch', 'user-A', 'user-B');
  const chEv = env.events.find((e) => e.type === 'changed');
  check('notifyAccountChange → hse:account-changed detail {reason, previousUserId, userId}',
    !!chEv && chEv.detail.reason === 'switch' && chEv.detail.previousUserId === 'user-A' && chEv.detail.userId === 'user-B');
  check('notifyAccountChange → 네 모듈 onAccountChange(reason, detail) 호출',
    ['JSA', 'EDU', 'RISK', 'HSEBYOK'].every((m) => calls.some((c) => c.mod === m && c.fn === 'change' && c.reason === 'switch' && c.detail && c.detail.userId === 'user-B')));
  check('로그아웃 통지 detail 은 userId null (이전 UID 명시)',
    (A.notifyAccountChange('logout', 'user-A', null), env.events.filter((e) => e.type === 'changed').pop().detail.userId === null && env.events.filter((e) => e.type === 'changed').pop().detail.previousUserId === 'user-A'));

  check('auth.js 에 hse:account-reset · hse:account-changed 문자열 존재', AUTH_RAW.indexOf("'hse:account-reset'") >= 0 && AUTH_RAW.indexOf("'hse:account-changed'") >= 0);
  check('auth.js 에 EDU·RISK·HSEBYOK·JSA 훅 호출 존재',
    AUTH_RAW.indexOf("callModuleHook('EDU'") >= 0 && AUTH_RAW.indexOf("callModuleHook('RISK'") >= 0 && AUTH_RAW.indexOf("callModuleHook('HSEBYOK'") >= 0 && AUTH_RAW.indexOf("callModuleHook('JSA'") >= 0);
}

/* ============================================================ */
section('2. applySession — 계정 주체 변경 시에만 통지 · source(login/sync/logout) 구분');
{
  const env = makeAuth();
  const calls = installSpyModules(env);
  const A = env.A;
  A.setSb(makeAuthClient());

  await A.applySession(makeSession('user-A'), 'login');
  let ch = env.events.filter((e) => e.type === 'changed');
  check('초기 로그인 A → account-changed(login, prev null, userId user-A)', ch.length === 1 && ch[0].detail.reason === 'login' && ch[0].detail.previousUserId === null && ch[0].detail.userId === 'user-A');

  await A.applySession(makeSession('user-A'), 'sync');
  check('같은 계정 sync 재확인 → 추가 통지 없음', env.events.filter((e) => e.type === 'changed').length === 1);

  await A.applySession(makeSession('user-B'), 'sync');
  ch = env.events.filter((e) => e.type === 'changed');
  check('다른 계정 B 가 sync 로 확인 → switch 통지(prev user-A, userId user-B)', ch.length === 2 && ch[1].detail.reason === 'switch' && ch[1].detail.previousUserId === 'user-A' && ch[1].detail.userId === 'user-B');

  await A.applySession(null, 'logout');
  ch = env.events.filter((e) => e.type === 'changed');
  check('세션 null(logout) → logout 통지(prev user-B, userId null)', ch.length === 3 && ch[2].detail.reason === 'logout' && ch[2].detail.previousUserId === 'user-B' && ch[2].detail.userId === null);

  /* testSession(localhost) 도 계정 변경을 통지 */
  env.ctx.HSEAuth.testSession(makeSession('user-A'), 'member');
  ch = env.events.filter((e) => e.type === 'changed');
  check('testSession(A) → login 통지(prev null, userId user-A)', ch.length === 4 && ch[3].detail.reason === 'login' && ch[3].detail.userId === 'user-A');
}

/* ============================================================ */
section('3. logout — resolved {error}·rejected·동기 throw·로컬 폴백 오류 모두 구분 처리');
{
  const env = makeAuth();
  const calls = installSpyModules(env);
  const A = env.A;

  function countReset() { return calls.filter((c) => c.fn === 'reset' && c.mod === 'EDU').length; }
  function countChange() { return calls.filter((c) => c.fn === 'change' && c.mod === 'EDU').length; }
  function resetCounters() { calls.length = 0; env.events.length = 0; }

  /* (a) signOut 이 resolved {error} 반환 → 반드시 로컬 폴백(scope:'local') 호출 후 finish */
  {
    resetCounters();
    env.A.state.session = makeSession('user-A');
    const client = makeAuthClient({
      signOut: (o, n) => n === 1 ? { error: new Error('mock signout refused') } : { error: null }
    });
    A.setSb(client);
    A.logout();
    check('(a) logout 진입 즉시 resetAccountView 1회', countReset() === 1);
    await flush(10);
    check('(a) resolved {error} → scope:local 폴백 호출됨(global 1회 + local 1회)', client._seq.length === 2 && client._seq[0] === null && client._seq[1].scope === 'local');
    check('(a) finish 후 state.session=null · logout 통지 1회', A.state.session === null && countChange() === 1 && calls.some((c) => c.fn === 'change' && c.reason === 'logout'));
    check('(a) 서버 로그아웃 미확인 경고 및 인증 재확인 대기', toastTexts(env).some(t=>t.startsWith('서버 로그아웃을 확인하지 못했습니다')) && !toastTexts(env).includes('로그아웃했습니다.') && A.state.sessionReady === false);
  }

  /* (b) signOut rejected → 로컬 폴백 */
  {
    resetCounters();
    A.state.session = makeSession('user-A'); A.state.logoutPending = false; A.state.logoutFromUid = null;
    const client = makeAuthClient({
      signOut: (o, n) => n === 1 ? Promise.reject(new Error('network down')) : Promise.resolve({ error: null })
    });
    A.setSb(client);
    A.logout();
    await flush(10);
    check('(b) rejected → scope:local 폴백 호출 · finish', client._seq.length === 2 && client._seq[1].scope === 'local' && A.state.session === null && countChange() === 1);
  }

  /* (c) signOut 동기 throw → 로컬 폴백 */
  {
    resetCounters();
    A.state.session = makeSession('user-A'); A.state.logoutPending = false; A.state.logoutFromUid = null;
    const client = makeAuthClient({
      signOut: (o, n) => { if (n === 1) throw new Error('sync throw'); return { error: null }; }
    });
    A.setSb(client);
    A.logout();
    await flush(10);
    check('(c) 동기 throw → scope:local 폴백 · finish', client._seq.length === 2 && client._seq[1].scope === 'local' && A.state.session === null && countChange() === 1);
  }

  /* (d) 로컬 폴백도 reject → 실패 안내·통지·미처리 예외 없음 */
  {
    resetCounters();
    A.state.session = makeSession('user-A'); A.state.logoutPending = false; A.state.logoutFromUid = null;
    const client = makeAuthClient({
      signOut: (o, n) => n === 1 ? { error: new Error('refused') } : Promise.reject(new Error('local down'))
    });
    A.setSb(client);
    let unhandled = null;
    const onUnhandled = (e) => { unhandled = e; };
    process.on('unhandledRejection', onUnhandled);
    A.logout();
    await flush(15);
    process.removeListener('unhandledRejection', onUnhandled);
    check('(d) 로컬 폴백 reject → 실패 처리·통지 1회·state.session null·경고 토스트', unhandled === null && countChange() === 1 && A.state.session === null && toastTexts(env).some((t) => t.indexOf('서버 로그아웃을 확인하지 못했습니다') >= 0));
    check('(d) 실패 시 로그아웃 의도 보존(logoutPending true · logoutFromUid user-A)', A.state.logoutPending === true && A.state.logoutFromUid === 'user-A');
  }

  /* (e) 로컬 폴백도 resolved {error} → 실패 처리 */
  {
    resetCounters();
    A.state.session = makeSession('user-A'); A.state.logoutPending = false; A.state.logoutFromUid = null;
    const client = makeAuthClient({
      signOut: (o, n) => ({ error: new Error('still refused') })
    });
    A.setSb(client);
    A.logout();
    await flush(15);
    check('(e) 로컬 폴백 resolved {error} → 실패 처리·통지·경고 토스트', countChange() === 1 && A.state.session === null && toastTexts(env).some((t) => t.indexOf('서버 로그아웃을 확인하지 못했습니다') >= 0));
  }

  /* (f) 정상 signOut → 폴백 없음 */
  {
    resetCounters();
    A.state.session = makeSession('user-A'); A.state.logoutPending = false; A.state.logoutFromUid = null;
    const client = makeAuthClient();
    A.setSb(client);
    A.logout();
    await flush(10);
    check('(f) 정상 signOut → global 1회만 · 폴백 없음 · 통지 1회', client._seq.length === 1 && client._seq[0] === null && countChange() === 1 && A.state.session === null);
  }
}

/* ============================================================ */
section('4. 로그아웃 실패 뒤 늦은 sync(A) 복원 금지 · 명시적 로그인 의도(login) 시 허용');
{
  const env = makeAuth();
  const calls = installSpyModules(env);
  const A = env.A;
  A.setSb(makeAuthClient());   // getSession 은 null
  await A.applySession(makeSession('user-A'), 'login');
  /* 로그아웃 실패(둘 다 reject) → logoutPending 유지 */
  const client = makeAuthClient({ signOut: () => Promise.reject(new Error('offline')) });
  A.setSb(client);
  A.state.session = makeSession('user-A');
  A.logout();
  await flush(15);
  check('준비: 실패 로그아웃 · logoutPending=true · logoutFromUid=user-A', A.state.logoutPending === true && A.state.logoutFromUid === 'user-A' && A.state.session === null);
  const changesBefore = calls.filter((c) => c.fn === 'change' && c.mod === 'EDU').length;

  /* 늦게 도착한 같은 이전 계정 A 의 sync 응답 — 무시 */
  await A.applySession(makeSession('user-A'), 'sync');
  check('sync 로 늦게 확인된 A 세션은 무시(로그아웃 의도 보존)', A.state.session === null && calls.filter((c) => c.fn === 'change' && c.mod === 'EDU').length === changesBefore);
  await A.applySession(makeSession('user-A'), 'sync');
  check('반복 sync(A) 도 계속 무시', A.state.session === null && calls.filter((c) => c.fn === 'change' && c.mod === 'EDU').length === changesBefore);

  /* 명시적 로그인(login) 으로 A 세션 확인 → 허용 */
  await A.applySession(makeSession('user-A'), 'login');
  check('명시적 login 의도 뒤 A 세션 허용 · 통지', A.state.session && A.state.session.user.id === 'user-A' && A.state.logoutPending === false && calls.filter((c) => c.fn === 'change' && c.mod === 'EDU').length === changesBefore + 1);
  const lastChange = calls.filter((c) => c.fn === 'change').pop();
  check('login 통지 detail userId=user-A', lastChange.reason === 'login' && lastChange.detail.userId === 'user-A');

  /* 로그아웃 성공 후 세션 null 확인(sync) → logoutPending 해제 */
  A.state.logoutPending = true; A.state.logoutFromUid = 'user-A';
  await A.applySession(null, 'sync');
  check('세션 null 동기 확인 시 logoutPending 해제', A.state.logoutPending === false && A.state.logoutFromUid === null);

  /* 로그아웃 대기 중 다른 계정 B 세션이 확인되면 전환으로 처리 */
  A.state.session = makeSession('user-A'); A.state.logoutPending = true; A.state.logoutFromUid = 'user-A';
  const beforeB = calls.filter((c) => c.fn === 'change' && c.mod === 'EDU').length;
  await A.applySession(makeSession('user-B'), 'sync');
  check('로그아웃 대기 중 다른 계정 B 확인 → 전환 통지(switch)', A.state.session && A.state.session.user.id === 'user-B' && A.state.logoutPending === false && calls.filter((c) => c.fn === 'change' && c.mod === 'EDU').length === beforeB + 1 && calls.filter((c) => c.fn === 'change' && c.mod === 'EDU').pop().reason === 'switch');
}

/* ============================================================ */
section('5. auth.js 정적 계약 — then(onFulfilled, onRejected) 대신 async try/catch · reset 1회');
{
  const logoutBlock = AUTH_RAW.slice(AUTH_RAW.indexOf('function logout()'), AUTH_RAW.indexOf('/* ---------------- 로그인 후'));
  check('logout 은 async IIFE + try/catch 로 resolved error·reject·throw 를 구분', /\(async function \(\) \{/.test(logoutBlock) && /await c\.auth\.signOut\(\)/.test(logoutBlock) && /res && res\.error/.test(logoutBlock) && /scope: 'local'/.test(logoutBlock));
  check('logout 에 .then(finish, finish) 형태 소실 처리 없음', logoutBlock.indexOf('.then(finish, finish)') < 0);
  check('logout 에 settled 중복 방지 가드', logoutBlock.indexOf('if (settled) return;') >= 0);
  check('resetAccountView 는 logout 진입에서만 1회 호출(코드상 1곳, JSA P0 계약 prevUid 인자 포함)', (AUTH_RAW.match(/resetAccountView\('logout', prevUid\)/g) || []).length === 1);
  check('resetAccountView(reason, prevUid) 시그니처 · hse:account-reset previousUserId · 모듈 훅 두 번째 인자', /function resetAccountView\(reason, prevUid\)/.test(AUTH_RAW) && AUTH_RAW.indexOf('previousUserId: prevUid || null') >= 0 && AUTH_RAW.indexOf('[r, prev]') >= 0);
}

console.log('\n============================================================');
console.log(`auth 계정 이벤트·로그아웃 결과: ${out.passed} / ${out.passed + out.failed} PASS, 실패 ${out.failed}`);
if (out.failed) { console.log('실패 목록:'); out.failures.forEach((f) => console.log(' - ' + f)); }
process.exit(out.failed ? 1 : 0);
