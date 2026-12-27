/**
 * Issue #34 ISO-BYOK-01 — js/byok.js 개인 API 키 계정/세션 격리 독립 모의 검증 (Node vm, 오프라인)
 *
 *   node tests/byok-account-isolation.mjs
 */
import {
  makeChecker, flush, tick, makeStorage, makeSession,
  createContext, runCode, readSrc, injectBridge, storageEvent, CustomEventShim, makeEl
} from './isolation-harness.mjs';

const BYOK_RAW = readSrc('js/byok.js');
const BYOK_BRIDGE = `
  window.__byok = {
    read: read, write: write, remove: remove, payload: payload, state: state,
    currentOwner: currentOwner, ownerState: ownerState, gate: gate,
    validOwnerRecord: validOwnerRecord,
    resetAccountView: resetAccountView, onAccountChange: onAccountChange, refreshSession: refreshSession,
    bindAccountEvents: bindAccountEvents,
    STORE_KEY_LEGACY: STORE_KEY_LEGACY, STORE_PREFIX: STORE_PREFIX, GUEST_STORE_KEY: GUEST_STORE_KEY,
    selectedProvider: function () { return selected; }
  };
`;
const BYOK_SRC = injectBridge(BYOK_RAW, BYOK_BRIDGE);
const { out, check, section } = makeChecker();

const IDS = ['byokKeyInput', 'byokEye', 'byokFallback', 'byokDelete', 'byokMsg', 'byokSubline',
  'byokProvGrid', 'byokKeyHint', 'byokOverlay'];

function newByok(opts = {}) {
  const env = createContext({
    readyState: 'loading',
    pathname: '/edu.html',
    ids: IDS,
    localStorage: opts.localStorage || makeStorage(opts.seedLocal),
    sessionStorage: opts.sessionStorage || makeStorage(opts.seedSession),
    supabase: null
  });
  /* Issue #34 FIX03 — HSEAuth 부재는 fail-closed(절대 confirmed 로 풀지 않음).
     확인이 필요한 시험은 가짜 HSEAuth 를 두고 holder.uid 로 세션을 바꾼다(실제 auth.js session() 계약과 동일). */
  if (opts.withAuth !== false) {
    const holder = { uid: opts.authUid !== undefined ? opts.authUid : null, ready: opts.authReady !== undefined ? opts.authReady : true };
    env.ctx.HSEAuth = { session: () => holder.uid ? makeSession(holder.uid) : null, sessionReady: () => holder.ready };
    env.authHolder = holder;
    env.setAuth = (uid) => { holder.uid = uid; };
  }
  runCode(env.context, BYOK_SRC, 'js/byok.js');
  return { ...env, B: env.ctx.__byok, S: env.ctx.HSEBYOK };
}

function keyRecord(uid, extra) {
  return JSON.stringify(Object.assign(uid
    ? { v: 2, ownerId: uid, savedAt: '2026-12-23T00:00:00.000Z', provider: 'gemini', apiKey: 'AIzaAAAA-1111', fallbackToServer: false }
    : { v: 2, guest: true, savedAt: '2026-12-23T00:00:00.000Z', provider: 'gemini', apiKey: 'AIzaGUEST-0000', fallbackToServer: false }, extra || {}));
}

/* ============================================================ */
section('1. 구 공용 키(hse.userApiKey) 보존·무시 · 계정별 hse.userApiKey.v2.<uid> 분리');
{
  const legacy = JSON.stringify({ provider: 'gemini', apiKey: 'AIzaLEGACY-A-1234', fallbackToServer: true });
  const env = newByok({ seedLocal: { 'hse.userApiKey': legacy } });
  const { B, S } = env;

  check('비로그인(게스트)에서 구 공용 키를 읽지 않음 — payload {}', Object.keys(S.payload()).length === 0);
  check('구 공용 키는 그대로 보존', env.localStorage.getItem('hse.userApiKey') === legacy);

  env.setAuth('user-A');
  B.onAccountChange('login', { previousUserId: null, userId: 'user-A' });
  check('로그인 A 직후 구 공용 키가 A 계정으로 자동 귀속되지 않음', Object.keys(S.payload()).length === 0 && S.state().hasKey === false && S.state().provider === '');
  check('A 계정 키(hse.userApiKey.v2.user-A)는 아직 없음', env.localStorage.getItem('hse.userApiKey.v2.user-A') === null);
  check('구 공용 키 원문 유지(A 로그인 후)', env.localStorage.getItem('hse.userApiKey') === legacy);

  check('A 키 저장 성공', B.write({ provider: 'gemini', apiKey: 'AIzaAAAA-1111', fallbackToServer: true }) === true);
  const recA = JSON.parse(env.localStorage.getItem('hse.userApiKey.v2.user-A'));
  check('A 저장 레코드 v2 · ownerId=user-A · 키·공급자 기록', recA.v === 2 && recA.ownerId === 'user-A' && recA.provider === 'gemini' && recA.apiKey === 'AIzaAAAA-1111' && recA.fallbackToServer === true);
  check('A 저장 후 payload 는 A 키', S.payload().userKey.apiKey === 'AIzaAAAA-1111' && S.payload().fallbackToServer === true);
  check('A 저장이 게스트 sessionStorage·B 키로 새지 않음', env.sessionStorage.getItem('hse.userApiKey.v2.guest') === null && env.localStorage.getItem('hse.userApiKey.v2.user-B') === null);
  check('구 공용 키 원문 유지(A 저장 후) · 덮어쓰기 없음', env.localStorage.getItem('hse.userApiKey') === legacy);

  env.setAuth('user-B');
  B.onAccountChange('switch', { previousUserId: 'user-A', userId: 'user-B' });
  check('B 전환 직후 B 화면에 A 키 없음(payload {})', Object.keys(S.payload()).length === 0 && S.state().hasKey === false);
  check('B 전환 후에도 A 키 저장소는 보존', JSON.parse(env.localStorage.getItem('hse.userApiKey.v2.user-A')).apiKey === 'AIzaAAAA-1111');

  B.write({ provider: 'groq', apiKey: 'gsk_BBBB-2222', fallbackToServer: false });
  const recB = JSON.parse(env.localStorage.getItem('hse.userApiKey.v2.user-B'));
  check('B 저장은 hse.userApiKey.v2.user-B 에만 기록', recB.ownerId === 'user-B' && recB.provider === 'groq' && recB.apiKey === 'gsk_BBBB-2222');
  check('B payload 는 B 키(groq)', S.payload().userKey.provider === 'groq' && S.payload().userKey.apiKey === 'gsk_BBBB-2222');
  check('B 저장 후 A 키 원문 그대로', JSON.parse(env.localStorage.getItem('hse.userApiKey.v2.user-A')).apiKey === 'AIzaAAAA-1111');

  env.setAuth('user-A');
  B.onAccountChange('login', { previousUserId: null, userId: 'user-A' });
  check('A 재로그인 시 A 키만 복원', S.payload().userKey.apiKey === 'AIzaAAAA-1111' && S.state().provider === 'gemini');

  env.setAuth(null);
  B.onAccountChange('logout', { previousUserId: 'user-A', userId: null });
  check('로그아웃 후 게스트 — A 키 미노출(payload {})', Object.keys(S.payload()).length === 0 && S.state().hasKey === false);
  check('로그아웃이 A 키 저장소를 삭제하지 않음', JSON.parse(env.localStorage.getItem('hse.userApiKey.v2.user-A')).apiKey === 'AIzaAAAA-1111');
}

/* ============================================================ */
section('2. 게스트 키는 탭 세션(sessionStorage)에만 · 계정 키와 분리');
{
  const env = newByok();
  const { B, S } = env;
  B.onAccountChange('logout', { previousUserId: null, userId: null });   // 게스트 확정(명시적 세션 없음)
  check('게스트 키 저장 성공(write → sessionStorage)', B.write({ provider: 'openrouter', apiKey: 'sk-or-GUEST-9999', fallbackToServer: false }) === true);
  const grec = JSON.parse(env.sessionStorage.getItem('hse.userApiKey.v2.guest'));
  check('게스트 레코드는 guest:true · owner 필드 없음 · sessionStorage 에만', grec.v === 2 && grec.guest === true && !('ownerId' in grec) && grec.apiKey === 'sk-or-GUEST-9999');
  check('게스트 키는 localStorage 에 기록되지 않음', env.localStorage.keys().filter((k) => k.indexOf('hse.userApiKey') === 0).length === 0);
  check('게스트 payload 반환', S.payload().userKey.apiKey === 'sk-or-GUEST-9999');

  env.setAuth('user-A');
  B.onAccountChange('login', { previousUserId: null, userId: 'user-A' });
  check('A 로그인 시 게스트 sessionStorage 키가 A 화면에 노출되지 않음', Object.keys(S.payload()).length === 0);
  check('A 로그인 후 게스트 키는 sessionStorage 에 보존(탭 세션)', env.sessionStorage.getItem('hse.userApiKey.v2.guest') !== null);

  B.write({ provider: 'gemini', apiKey: 'AIzaAAAA-1111', fallbackToServer: false });
  env.setAuth(null);
  B.onAccountChange('logout', { previousUserId: 'user-A', userId: null });
  check('A 로그아웃 후 게스트로 돌아오면 게스트 키(탭 세션)만 보임', S.payload().userKey.apiKey === 'sk-or-GUEST-9999');
  B.remove();
  check('게스트 키 삭제는 sessionStorage 만 지우고 A 계정 키는 보존', env.sessionStorage.getItem('hse.userApiKey.v2.guest') === null && env.localStorage.getItem('hse.userApiKey.v2.user-A') !== null);
}

/* ============================================================ */
section('3. 로그아웃·전환 즉시 메모리·화면 초기화 + 전환 잠금');
{
  const env = newByok({ seedLocal: {} });
  const { B, S } = env;
  env.setAuth('user-A');
  B.onAccountChange('login', { previousUserId: null, userId: 'user-A' });
  B.write({ provider: 'gemini', apiKey: 'AIzaAAAA-1111', fallbackToServer: true });
  check('준비: A 키 저장·payload 반환', S.payload().userKey.apiKey === 'AIzaAAAA-1111');

  /* 화면 상태 가정 */
  const input = env.dom.ensure('byokKeyInput'); input.value = 'AIzaTYPING-SECRET';
  env.dom.ensure('byokFallback').checked = true;
  env.dom.ensure('byokMsg').textContent = '저장됨'; env.dom.ensure('byokMsg').className = 'byok-msg ok';
  env.dom.ensure('byokOverlay').classList.add('on');
  const list = [];
  S.onChange((st) => list.push(st));

  B.resetAccountView('logout');
  check('로그아웃 클릭 즉시 gate active · reason=logout · fromUid=user-A', B.gate.active === true && B.gate.reason === 'logout' && B.gate.fromUid === 'user-A');
  check('즉시 입력칸·메시지·모달·삭제버튼 초기화', input.value === '' && env.dom.ensure('byokMsg').textContent === '' && !env.dom.ensure('byokOverlay').classList.contains('on') && env.dom.ensure('byokDelete').disabled === true && B.selectedProvider() === 'gemini');
  check('잠금 중 payload {} · state hasKey false (A 키 미노출)', Object.keys(S.payload()).length === 0 && S.state().hasKey === false && B.read() === null);
  check('잠금 중 write·remove 거부', B.write({ provider: 'gemini', apiKey: 'AIzaXXXX-0000' }) === false && B.remove() === false);
  check('잠금 중에도 A 저장소 원문 보존', JSON.parse(env.localStorage.getItem('hse.userApiKey.v2.user-A')).apiKey === 'AIzaAAAA-1111');

  /* 계정 변경 확정 전 중복 reset 이벤트 — fromUid·잠금 유지 */
  B.resetAccountView('logout');
  env.dom.document.dispatchEvent(new CustomEventShim('hse:account-reset', { detail: { reason: 'logout' } }));
  check('확정 전 중복 logout reset 이벤트에도 gate 유지 · fromUid=user-A 보존', B.gate.active === true && B.gate.fromUid === 'user-A' && Object.keys(S.payload()).length === 0);

  env.setAuth(null);
  B.onAccountChange('logout', { previousUserId: null, userId: null });
  check('logout 확정 후 게이트 해제 · 게스트(A 키 미노출)', B.gate.active === false && B.currentOwner() === '' && Object.keys(S.payload()).length === 0);
  /* 확정 뒤 중복 logout 이벤트가 와도 A 키가 되살아나지 않는다 */
  B.onAccountChange('logout', {});
  env.dom.document.dispatchEvent(new CustomEventShim('hse:account-changed', { detail: { reason: 'logout', previousUserId: null, userId: null } }));
  await tick(20);
  check('확정 뒤 중복 logout 이벤트에도 A 키 미노출 · 게이트 종료 유지', B.gate.active === false && Object.keys(S.payload()).length === 0);

  env.setAuth('user-A');
  B.onAccountChange('login', { previousUserId: null, userId: 'user-A' });
  check('명시적 A 재로그인 시 A 키 복원', S.payload().userKey.apiKey === 'AIzaAAAA-1111');
  check('onChange 리스너가 새 상태로 호출됨', list.length > 0 && list[list.length - 1].hasKey === true);
}

/* ============================================================ */
section('4. ownerId·다중 소유자 필드 일관성 검증 · 불일치 레코드 fail-closed');
{
  const env = newByok();
  const { B, S } = env;

  check('정상 계정 레코드(A) 통과', B.validOwnerRecord({ v: 2, ownerId: 'A', provider: 'gemini', apiKey: 'k' }, 'A') === true);
  check('다른 계정 레코드는 거부(B가 A 레코드 읽기)', B.validOwnerRecord({ v: 2, ownerId: 'A', provider: 'gemini', apiKey: 'k' }, 'B') === false);
  check('ownerId=A + user_id=B 동시 값 → 거부(다중 소유자 필드 불일치)', B.validOwnerRecord({ v: 2, ownerId: 'A', user_id: 'B', provider: 'gemini', apiKey: 'k' }, 'A') === false);
  check('ownerId=A + owner_id=A 일관 → 통과', B.validOwnerRecord({ v: 2, ownerId: 'A', owner_id: 'A', provider: 'gemini', apiKey: 'k' }, 'A') === true);
  check('ownerId 누락 계정 레코드 → 거부', B.validOwnerRecord({ v: 2, provider: 'gemini', apiKey: 'k' }, 'A') === false);
  check('정상 게스트 레코드 통과(소유자 필드 없음)', B.validOwnerRecord({ v: 2, guest: true, provider: 'gemini', apiKey: 'k' }, '') === true);
  check('게스트 레코드에 owner_id 잔류 → 거부', B.validOwnerRecord({ v: 2, guest: true, owner_id: 'A', provider: 'gemini', apiKey: 'k' }, '') === false);
  check('게스트 레코드에 user_id 잔류 → 거부', B.validOwnerRecord({ v: 2, guest: true, user_id: 'A', provider: 'gemini', apiKey: 'k' }, '') === false);
  check('게스트 레코드를 계정 키로 읽기 → 거부', B.validOwnerRecord({ v: 2, guest: true, provider: 'gemini', apiKey: 'k' }, 'A') === false);

  /* 불일치 레코드가 저장소에 있어도 읽지 않는다 */
  env.localStorage.setItem('hse.userApiKey.v2.user-A', keyRecord('user-A', { user_id: 'user-B' }));
  env.setAuth('user-A');
  B.onAccountChange('login', { previousUserId: null, userId: 'user-A' });
  check('ownerId=A·user_id=B 레코드는 payload {} (fail-closed)', Object.keys(S.payload()).length === 0 && S.state().hasKey === false);

  env.localStorage.setItem('hse.userApiKey.v2.user-A', keyRecord('user-A'));
  check('일관된 A 레코드는 정상 반환', S.payload().userKey.apiKey === 'AIzaAAAA-1111');

  env.sessionStorage.setItem('hse.userApiKey.v2.guest', keyRecord('', { user_id: 'user-A' }));
  env.setAuth(null);
  B.onAccountChange('logout', { previousUserId: 'user-A', userId: null });
  check('게스트 레코드에 user_id 잔류 시 payload {} (fail-closed)', Object.keys(S.payload()).length === 0);
  env.sessionStorage.setItem('hse.userApiKey.v2.guest', keyRecord(''));
  check('정상 게스트 레코드 반환', S.payload().userKey.apiKey === 'AIzaGUEST-0000');
}

/* ============================================================ */
section('5. 다른 탭 storage 이벤트 · HSEAuth 세션 동기 · onChange/마운트 갱신');
{
  const env = newByok({ authUid: 'user-A' });
  const { B, S } = env;
  B.refreshSession();
  check('HSEAuth 세션(A)에서 소유자 확인', B.currentOwner() === 'user-A');
  B.write({ provider: 'gemini', apiKey: 'AIzaAAAA-1111', fallbackToServer: false });

  /* 마운트 렌더 확인 */
  const mountEl = makeEl('byokBar');
  S.mount(mountEl, { variant: 'bar' });
  check('마운트 표시에 A 키 사용 중 문구', String(mountEl.innerHTML).indexOf('Gemini') >= 0);

  /* 구 공용 키 이벤트 무시 */
  env.ctx.dispatchEvent(storageEvent('hse.userApiKey', '{"provider":"openai","apiKey":"sk-LEGACY-XXXX"}'));
  await tick(20);
  check('구 공용 키 storage 이벤트 무시 — 잠금 없음·A 키 유지', B.gate.active === false && S.payload().userKey.apiKey === 'AIzaAAAA-1111');

  /* 같은 계정 키 변경 이벤트 → 마운트 갱신 */
  env.localStorage.setItem('hse.userApiKey.v2.user-A', JSON.stringify({ v: 2, ownerId: 'user-A', provider: 'groq', apiKey: 'gsk_NEW-1234', fallbackToServer: false }));
  env.ctx.dispatchEvent(storageEvent('hse.userApiKey.v2.user-A', 'x'));
  await tick(5);
  check('다른 탭의 같은 계정 키 변경 시 마운트가 새 공급자(Groq)로 갱신', String(mountEl.innerHTML).indexOf('Groq') >= 0 && S.payload().userKey.apiKey === 'gsk_NEW-1234');

  /* 다른 탭 로그아웃(세션 토큰 변경) → 즉시 잠금 후 새 세션 기준 */
  env.authHolder.uid = null;
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', null));
  check('세션 토큰 storage 이벤트 즉시 gate 잠금 · payload {}', B.gate.active === true && Object.keys(S.payload()).length === 0);
  await tick(60);
  check('유예 뒤 새 세션(로그아웃=게스트)으로 맞춰 잠금 해제 · A 키 미노출', B.gate.active === false && B.currentOwner() === '' && Object.keys(S.payload()).length === 0);

  /* 다른 탭 로그인(B) → 새 소유자 */
  env.authHolder.uid = 'user-B';
  env.ctx.dispatchEvent(storageEvent('sb-test-auth-token', 'new'));
  await tick(60);
  check('다른 탭 로그인(B) 후 소유자 B · A 키 미노출', B.currentOwner() === 'user-B' && Object.keys(S.payload()).length === 0);
  B.write({ provider: 'openai', apiKey: 'sk-BBBB-3333', fallbackToServer: false });
  check('B 키 저장', S.payload().userKey.apiKey === 'sk-BBBB-3333');
}

/* ============================================================ */
section('6. 정적 계약 — 구 공용 키 직접 접근·삭제 없음 · 공개 API·기본 동작');
{
  const env = newByok();
  const { S } = env;
  const legacyUses = (BYOK_RAW.match(/STORE_KEY_LEGACY/g) || []).length;
  check('STORE_KEY_LEGACY 는 상수 선언과 storage 이벤트 무시 비교에만 사용', legacyUses === 2, 'count=' + legacyUses);
  check('byok.js 에 localStorage.getItem/setItem/removeItem(STORE_KEY_LEGACY) 직접 접근 없음',
    !/(getItem|setItem|removeItem)\(\s*STORE_KEY_LEGACY/.test(BYOK_RAW));
  check('byok.js 에 구 키 문자열 hse.userApiKey 단독 상수/리터럴 직접 조회 없음',
    !/localStorage\.(getItem|setItem|removeItem)\(\s*['"]hse\.userApiKey['"]/.test(BYOK_RAW));
  check('계정별 접두사(hse.userApiKey.v2.)·게스트 세션 키 사용', BYOK_RAW.indexOf("STORE_PREFIX = 'hse.userApiKey.v2.'") >= 0 && BYOK_RAW.indexOf("GUEST_STORE_KEY = 'hse.userApiKey.v2.guest'") >= 0 && BYOK_RAW.indexOf('sessionStorage') >= 0);
  check('공개 API 유지(payload/state/onChange/mount/open/close/toast/providers) + 계정 훅 추가',
    typeof S.payload === 'function' && typeof S.state === 'function' && typeof S.onChange === 'function' && typeof S.mount === 'function' && typeof S.open === 'function' && typeof S.close === 'function' &&
    typeof S.refreshSession === 'function' && typeof S.resetAccountView === 'function' && typeof S.onAccountChange === 'function');
  check('기본 fallbackToServer 미지정 → false (기존 계약 유지)',
    (B_writeBack(env), env.ctx.HSEBYOK.payload().fallbackToServer === false));
}
function B_writeBack(env) {
  env.setAuth('user-A');
  env.B.onAccountChange('login', { previousUserId: null, userId: 'user-A' });
  env.B.write({ provider: 'gemini', apiKey: 'AIzaAAAA-1111' });
}

/* ============================================================ */
section('7. FIX03 QA 반영 — 소유권 불일치 원본은 읽기·쓰기·삭제 모두 거부하고 원래대로 보존');
{
  const env = newByok();
  const { B, S } = env;
  const broken = JSON.stringify({ v: 2, ownerId: 'user-A', user_id: 'user-B', provider: 'gemini', apiKey: 'AIzaBROKEN-1111', fallbackToServer: false });
  env.localStorage.setItem('hse.userApiKey.v2.user-A', broken);
  env.setAuth('user-A');
  B.onAccountChange('login', { previousUserId: null, userId: 'user-A' });
  check('ownerId=A·user_id=B 불일치 원본 → payload {} (읽기 거부)', Object.keys(S.payload()).length === 0);
  check('불일치 원본은 clean 키 저장으로 덮어쓰기 거부 · 원문 보존', B.write({ provider: 'groq', apiKey: 'gsk_CLEAN-2222' }) === false && env.localStorage.getItem('hse.userApiKey.v2.user-A') === broken);
  check('불일치 원본은 삭제 거부 · 원문 보존', B.remove() === false && env.localStorage.getItem('hse.userApiKey.v2.user-A') === broken);

  const gbroken = JSON.stringify({ v: 2, guest: true, user_id: 'user-A', provider: 'gemini', apiKey: 'AIzaGUESTBROKEN', fallbackToServer: false });
  env.sessionStorage.setItem('hse.userApiKey.v2.guest', gbroken);
  env.setAuth(null);
  B.onAccountChange('logout', { previousUserId: 'user-A', userId: null });
  check('게스트 불일치 원본 → payload {} · 쓰기/삭제 거부 · 원문 보존', Object.keys(S.payload()).length === 0 && B.write({ provider: 'gemini', apiKey: 'AIzaCLEAN-3333' }) === false && B.remove() === false && env.sessionStorage.getItem('hse.userApiKey.v2.guest') === gbroken);
}

console.log('\n============================================================');
console.log(`ISO-BYOK-01 결과: ${out.passed} / ${out.passed + out.failed} PASS, 실패 ${out.failed}`);
if (out.failed) { console.log('실패 목록:'); out.failures.forEach((f) => console.log(' - ' + f)); }
process.exit(out.failed ? 1 : 0);
