/**
 * 보안 핫픽스(1~3번) 로컬 검증 — 실제 배포·운영 DB 없이 Node 만으로 실행
 *
 *   /workspace/work/nodejs/bin/node tests/security_hotfix_test.mjs
 *
 * 검증 항목
 *   1) ai-health: 키 미설정 시 503(설정·모델 비노출), GET 거부, 쿼리 키 거부,
 *      POST 헤더 인증 성공, 인증 실패 로그에 비밀값 없음, 반복 실패 잠금
 *   2) 레이트리밋: 분당 한도 429 + Retry-After, 전역 일일 상한 503, 본문 크기 413
 *   3) BYOK: 기본값 자동 전환 OFF(서버·클라이언트), 내 키 401 시 서버 키 미호출,
 *      fallbackToServer:true 일 때만 서버 체인 호출
 *   + 각 보호 엔드포인트가 공통 가드를 실제로 호출하는지
 *
 * 이 스크립트는 외부 네트워크로 아무 요청도 보내지 않는다(global.fetch 스텁).
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

let failed = 0;
let passed = 0;
const check = (label, cond, detail = '') => {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
};
const section = (t) => console.log('\n■ ' + t);

/* ---------------------------------------------------------------- 도구 */
function mkRes() {
  const r = { statusCode: 200, headers: {}, body: null, ended: false };
  r.setHeader = (k, v) => { r.headers[String(k).toLowerCase()] = String(v); };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (j) => { r.body = j; r.sent = true; return r; };
  r.send = (b) => { r.body = b; r.sent = true; return r; };
  r.end = () => { r.ended = true; return r; };
  return r;
}
function mkReq({ method = 'POST', url = '/api/x', headers = {}, query = {}, body } = {}) {
  return {
    method, url, headers, query, body,
    socket: { remoteAddress: '203.0.113.7' }
  };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const RL = require(path.join(ROOT, 'api/_ratelimit.js'));
const health = require(path.join(ROOT, 'api/ai-health.js'));
const jsaAnalyze = require(path.join(ROOT, 'api/jsa-analyze.js'));
const jsaUpgrade = require(path.join(ROOT, 'api/jsa-upgrade.js'));
const BYOK = require(path.join(ROOT, 'api/_byok.js'));
/* SEC-05A 관문 도입 뒤에도 나머지 보안 동작을 그대로 검증한다 — 합성 로그인 토큰 사용 */
const GuardAuth = require(path.join(ROOT, 'tests/helpers/sec05a-test-auth.cjs'));
GuardAuth.installEnv();
const GUARD = require(path.join(ROOT, 'api/_guard.js'));
GuardAuth.installRoleResolver(GUARD, 'member');

/* 네트워크 대체 — 어떤 요청도 실제로 나가지 않는다 */
let fetchCalls = [];
let fetchMode = 'auth401';
global.fetch = async (url) => {
  fetchCalls.push(String(url));
  if (fetchMode === 'auth401') {
    const body = JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } });
    return { ok: false, status: 401, text: async () => body, json: async () => JSON.parse(body) };
  }
  const body = JSON.stringify({ error: { message: 'stub' } });
  return { ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) };
};

const savedEnv = { ...process.env };
function setEnv(obj) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}
function restoreEnv() {
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  for (const [k, v] of Object.entries(savedEnv)) process.env[k] = v;
}

/* ================================================================ 1. ai-health */
section('1. api/ai-health.js — 기본 키 제거 · 헤더 인증 · 정보 비노출');

const srcHealth = fs.readFileSync(path.join(ROOT, 'api/ai-health.js'), 'utf8');
check('AI_HEALTH_KEY 에 코드 기본값(|| "…")이 없다',
  !/AI_HEALTH_KEY\s*\|\|\s*['"`][^'"`]+['"`]/.test(srcHealth));
check('모듈 어디에도 하드코딩 관리자 키 상수가 없다',
  !/const\s+ADMIN_KEY\s*=\s*['"`]/.test(srcHealth) && !/ADMIN_KEY\s*=\s*process\.env\.AI_HEALTH_KEY\s*\|\|/.test(srcHealth));
check('쿼리 문자열(?key=) 인증 코드가 없다', !/q\.key|query\.key|req\.query[^\n]*key/i.test(srcHealth));

setEnv({ AI_HEALTH_KEY: undefined });
RL.resetAll();
{
  const res = mkRes();
  await health(mkReq({ method: 'POST', headers: { 'x-ai-health-key': 'anything' } }), res);
  check('키 미설정 → 503 비활성', res.statusCode === 503 && res.body && res.body.error === 'disabled', 'status=' + res.statusCode);
  check('키 미설정 응답에 설정·모델 정보 없음',
    res.body && !('configured' in res.body) && !('models' in res.body) && !('chain' in res.body));
}

const KEY = 'test-only-key-' + Date.now();
setEnv({ AI_HEALTH_KEY: KEY });
RL.resetAll();
{
  const res = mkRes();
  await health(mkReq({ method: 'GET', headers: { 'x-ai-health-key': KEY } }), res);
  check('GET 은 405 (POST 전용)', res.statusCode === 405, 'status=' + res.statusCode);
}
{
  RL.resetAll();
  const res = mkRes();
  await health(mkReq({ method: 'POST', headers: {}, query: { key: KEY }, body: {} }), res);
  check('쿼리 ?key= 만으로는 401 (헤더 인증만 허용)', res.statusCode === 401, 'status=' + res.statusCode);
  check('401 응답에 설정·모델 정보 없음', res.body && !('configured' in res.body) && !('models' in res.body));
}
{
  RL.resetAll();
  const res = mkRes();
  await health(mkReq({ method: 'POST', headers: { 'x-ai-health-key': KEY }, body: {} }), res);
  check('POST + x-ai-health-key 헤더 → 200', res.statusCode === 200 && res.body && res.body.ok === true, 'status=' + res.statusCode);
  check('인증 후에만 chain·configured·models 반환', !!(res.body.chain && res.body.configured && res.body.models));
  check('응답에 키 값이 없다', !JSON.stringify(res.body).includes(KEY));
}
{
  RL.resetAll();
  const res = mkRes();
  await health(mkReq({ method: 'POST', headers: { authorization: 'Bearer ' + KEY }, body: {} }), res);
  check('POST + Authorization: Bearer → 200', res.statusCode === 200, 'status=' + res.statusCode);
}

/* 인증 실패 로깅 — 비밀값이 로그에 남지 않아야 한다 */
{
  RL.resetAll();
  const logs = [];
  const origWarn = console.warn;
  console.warn = (...a) => { logs.push(a.join(' ')); };
  const bad = 'wrong-key-should-not-be-logged';
  let last;
  for (let i = 0; i < 5; i++) {
    const res = mkRes();
    await health(mkReq({ method: 'POST', headers: { 'x-ai-health-key': bad }, body: {} }), res);
    last = res;
  }
  console.warn = origWarn;
  check('잘못된 키 5회 → 401', last.statusCode === 401, 'status=' + last.statusCode);
  check('실패 로그 5건 기록', logs.length >= 5, logs.length + '건');
  check('로그에 입력한 키 문자열이 없다', !logs.join('\n').includes(bad));
  check('로그에 IP를 가려서 남긴다', /203\.0\.x\.x/.test(logs.join('\n')));
}
{
  /* 잠금: 같은 IP 9회째 실패부터 429 */
  RL.resetAll();
  const origWarn = console.warn; console.warn = () => {};
  let res;
  for (let i = 0; i < 9; i++) {
    res = mkRes();
    await health(mkReq({ method: 'POST', headers: { 'x-ai-health-key': 'nope-' + i }, body: {} }), res);
  }
  console.warn = origWarn;
  check('반복 인증 실패 → 429 잠금 + Retry-After',
    res.statusCode === 429 && Number(res.headers['retry-after']) > 0,
    'status=' + res.statusCode + ' retry=' + res.headers['retry-after']);
}

/* ================================================================ 2. 레이트리밋 */
section('2. api/_ratelimit.js — 분당·일일·전역 상한 · 본문 크기');

setEnv({ AI_HEALTH_KEY: undefined, AI_GLOBAL_DAILY_CAP: undefined });
RL.resetAll();
{
  let last = null;
  for (let i = 0; i < 20; i++) {
    const res = mkRes();
    const g = RL.guard(mkReq({ method: 'POST', headers: { 'x-forwarded-for': '198.51.100.9' } }), res, 'hse-agent');
    if (!g.ok) last = res;
  }
  check('hse-agent 분당 20회까지 통과', last === null);
  const res = mkRes();
  const g = RL.guard(mkReq({ method: 'POST', headers: { 'x-forwarded-for': '198.51.100.9' } }), res, 'hse-agent');
  check('21번째 → 429', g.ok === false && res.statusCode === 429, 'status=' + res.statusCode);
  check('429 에 Retry-After 헤더', Number(res.headers['retry-after']) > 0, res.headers['retry-after'] + '초');
  check('429 본문에 한국어 안내', !!(res.body && /초 뒤/.test(res.body.message || '')));
}
{
  RL.resetAll();
  const resA = mkRes();
  const a = RL.guard(mkReq({ headers: { 'x-forwarded-for': '198.51.100.10' } }), resA, 'hse-agent');
  const resB = mkRes();
  const b = RL.guard(mkReq({ headers: { 'x-forwarded-for': '198.51.100.11' } }), resB, 'hse-agent');
  check('다른 IP 는 서로 영향 없음', a.ok && b.ok);
}
{
  setEnv({ AI_GLOBAL_DAILY_CAP: '3' });
  RL.resetAll();
  const got = [];
  for (let i = 0; i < 4; i++) {
    const res = mkRes();
    const g = RL.guard(mkReq({ headers: { 'x-forwarded-for': '198.51.100.12' } }), res, 'law-search');
    got.push({ ok: g.ok, status: res.statusCode, body: res.body });
  }
  check('전역 일일 상한 3회 통과', got.slice(0, 3).every((x) => x.ok));
  check('4번째 → 503 서킷 브레이커', got[3].status === 503 && got[3].body.error === 'daily_cap_reached');
  setEnv({ AI_GLOBAL_DAILY_CAP: undefined });
}
{
  RL.resetAll();
  const res = mkRes();
  const g = RL.guard(mkReq({ headers: { 'x-forwarded-for': '198.51.100.13', 'x-hse-session': 'session-abcdef12' } }), res, 'edu-tts');
  check('x-hse-session 세션 키도 인식', g.ok && g.session === true);
}
{
  /* 본문 크기: jsa-analyze 최대 6MB */
  RL.resetAll();
  const big = { meta: { taskName: 'x' }, blob: 'a'.repeat(7 * 1024 * 1024) };
  const res = mkRes();
  const req = mkReq({ method: 'POST', headers: { 'content-type': 'application/json' }, body: big });
  await jsaAnalyze(req, res);
  check('6MB 초과 본문 → 413', res.statusCode === 413, 'status=' + res.statusCode);
  check('413 본문에 payload_too_large', res.body && res.body.error === 'payload_too_large');
  check('413 일 때 AI 호출 0건', fetchCalls.length === 0);
}

/* ================================================================ 3. BYOK */
section('3. BYOK — 자동 전환 기본 OFF');

setEnv({ GEMINI_API_KEY: undefined, GROQ_API_KEY: undefined, OPENROUTER_API_KEY: undefined });
{
  const u1 = BYOK.readUserKey({ userKey: { provider: 'gemini', apiKey: 'dummy-user-key-0001' } });
  check('fallbackToServer 미지정 → false (기본 OFF)', u1 && u1.fallbackToServer === false);
  const u2 = BYOK.readUserKey({ userKey: { provider: 'gemini', apiKey: 'dummy-user-key-0001' }, fallbackToServer: true });
  check('명시적 fallbackToServer:true → true', u2 && u2.fallbackToServer === true);
  const u3 = BYOK.readUserKey({ userKey: { provider: 'groq', apiKey: 'dummy-user-key-0002', fallbackToServer: false } });
  check('userKey 내부 fallbackToServer:false 유지', u3 && u3.fallbackToServer === false);
}

/* 브라우저 모듈(js/byok.js) 도 기본 OFF 인지 vm 으로 확인 */
{
  const code = fs.readFileSync(path.join(ROOT, 'js/byok.js'), 'utf8');
  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  const sessionStore = new Map();
  const sessionStorage = {
    getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
    setItem: (k, v) => sessionStore.set(k, String(v)),
    removeItem: (k) => sessionStore.delete(k)
  };
  const fakeEl = () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {}, innerHTML: '', textContent: '', classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, getAttribute() { return null; } });
  const document = {
    readyState: 'complete',
    getElementById: () => null,
    addEventListener() {},
    createElement: fakeEl,
    head: { appendChild() {} },
    body: { appendChild() {}, style: {} }
  };
  const ctx = vm.createContext({ document, localStorage, sessionStorage, console, setTimeout, clearTimeout });
  ctx.window = ctx;
  /* Issue #34 FIX03 — HSEAuth 부재는 fail-closed. 확인된 세션(HSEAuth.session)을 가짜로 둔다. */
  ctx.HSEAuth = { session: () => ({ user: { id: 'test-user' } }), sessionReady: () => true };
  vm.runInContext(code, ctx, { filename: 'js/byok.js' });
  check('js/byok.js 로드 → window.HSEBYOK 노출', !!(ctx.HSEBYOK && ctx.HSEBYOK.payload));

  /* Issue #34 ISO-BYOK-01 — 키는 계정별 레코드(hse.userApiKey.v2.<uid>)에만 읽고 쓴다.
     구 공용 키(hse.userApiKey)는 읽지 않는다. */
  const KEY = 'hse.userApiKey.v2.test-user';
  ctx.HSEBYOK.onAccountChange('login', { previousUserId: null, userId: 'test-user' });
  store.set('hse.userApiKey', JSON.stringify({ provider: 'gemini', apiKey: 'dummy-legacy-key-0001', fallbackToServer: true }));
  check('구 공용 키만 있으면 payload {} (자동 귀속 없음)', Object.keys(ctx.HSEBYOK.payload()).length === 0);

  /* 계정별 저장값(fallbackToServer 없음) → 자동 전환 OFF 로 해석 */
  store.set(KEY, JSON.stringify({ v: 2, ownerId: 'test-user', provider: 'gemini', apiKey: 'dummy-user-key-0001' }));
  const p = ctx.HSEBYOK.payload();
  check('저장값에 플래그가 없으면 payload.fallbackToServer === false', p.fallbackToServer === false);
  check('state() 기본값도 false', ctx.HSEBYOK.state().fallbackToServer === false);

  store.set(KEY, JSON.stringify({ v: 2, ownerId: 'test-user', provider: 'gemini', apiKey: 'dummy-user-key-0001', fallbackToServer: true }));
  check('사용자가 켠 경우만 true', ctx.HSEBYOK.payload().fallbackToServer === true);

  const html = fs.readFileSync(path.join(ROOT, 'js/byok.js'), 'utf8');
  check('모달 자동 전환 체크박스가 기본 미체크', /id="byokFallback">/.test(html) && !/id="byokFallback"\s+checked/.test(html));
}

/* 내 키 401 → 서버 키로 넘어가지 않는다 (jsa-analyze) */
section('3-1. 내 키 실패 시 서버 무료 키 미전환 (jsa-analyze)');

async function runAnalyze(extra) {
  RL.resetAll();
  fetchCalls = [];
  const res = mkRes();
  const body = Object.assign({
    meta: { taskName: '배관 용접 작업' },
    detailLevel: 'simple',
    photos: [],
    userKey: { provider: 'gemini', apiKey: 'dummy-user-key-0001' }
  }, extra);
  await jsaAnalyze(mkReq({ method: 'POST', headers: Object.assign({ 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.50' }, GuardAuth.authHeader()), body }), res);
  return { res, calls: fetchCalls.slice() };
}
{
  setEnv({ GEMINI_API_KEY: 'server-key-should-not-be-used', GROQ_API_KEY: undefined, OPENROUTER_API_KEY: undefined });
  const { res, calls } = await runAnalyze({});
  check('내 키 401 → user_key_failed 응답', res.body && res.body.error === 'user_key_failed', 'error=' + (res.body && res.body.error));
  check('내 키 401 → AI 호출 1건뿐 (서버 체인 미호출)', calls.length === 1, calls.length + '건');
  check('안내 문구에 "입력하신 … 키를 확인" 포함', /입력하신 .*키를 확인해 주세요/.test(res.body.message || ''));
  check('자동 전환 꺼짐을 명시', /자동 전환은 꺼져/.test(res.body.message || ''));
  check('빈 양식(fallback) 반환', !!(res.body.fallback && res.body.fallback.phases));
  check('응답 어디에도 사용자 키 값이 없다', !JSON.stringify(res.body).includes('dummy-user-key-0001'));
}
{
  setEnv({ GEMINI_API_KEY: 'server-key-test', GROQ_API_KEY: undefined, OPENROUTER_API_KEY: undefined });
  const { res, calls } = await runAnalyze({ fallbackToServer: true });
  check('fallbackToServer:true → 서버 체인 호출(2건 이상)', calls.length >= 2, calls.length + '건');
  check('서버 체인도 실패하면 ai_failed', res.body && res.body.error === 'ai_failed', 'error=' + (res.body && res.body.error));
  check('userKeyWarning 으로 자동 전환을 알린다', /자동 전환했습니다/.test(res.body.userKeyWarning || ''));
}

/* 내 키 401 → jsa-upgrade 도 서버 키 미호출 */
section('3-2. 내 키 실패 시 서버 키 미전환 (jsa-upgrade)');
{
  setEnv({ GEMINI_API_KEY: 'server-key-should-not-be-used', GROQ_API_KEY: undefined, OPENROUTER_API_KEY: undefined });
  RL.resetAll();
  fetchCalls = [];
  const res = mkRes();
  const body = {
    text: '기존 JSA 문서 원문입니다. 배관 용접 작업의 위험요인과 대책을 정리한 문서입니다. 충분한 길이의 본문을 넣습니다.',
    detailLevel: 'simple',
    photos: [],
    docImages: [],
    userKey: { provider: 'gemini', apiKey: 'dummy-user-key-0001' }
  };
  await jsaUpgrade(mkReq({ method: 'POST', headers: Object.assign({ 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.51' }, GuardAuth.authHeader()), body }), res);
  check('jsa-upgrade: user_key_failed', res.body && res.body.error === 'user_key_failed', 'error=' + (res.body && res.body.error));
  check('jsa-upgrade: AI 호출 1건뿐 (서버 체인 미호출)', fetchCalls.length === 1, fetchCalls.length + '건');
}

/* 내 키 401 → hse-agent 도 서버 키로 답하지 않는다 */
section('3-3. 내 키 실패 시 서버 키 미전환 (hse-agent)');
{
  setEnv({ GEMINI_API_KEY: 'server-key-should-not-be-used', GROQ_API_KEY: undefined, OPENROUTER_API_KEY: undefined });
  RL.resetAll();
  fetchCalls = [];
  const prevBase = process.env.HSE_AGENT_BASE;
  process.env.HSE_AGENT_BASE = 'http://127.0.0.1:9';
  const agent = require(path.join(ROOT, 'api/hse-agent.js'));
  const res = mkRes();
  await agent(mkReq({
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.52' }, GuardAuth.authHeader()),
    query: {},
    body: { question: '안전모 착용 의무 알려줘', userKey: { provider: 'gemini', apiKey: 'dummy-user-key-0001' } }
  }), res);
  if (prevBase === undefined) delete process.env.HSE_AGENT_BASE; else process.env.HSE_AGENT_BASE = prevBase;
  check('hse-agent: user_key_failed 응답', res.body && res.body.error === 'user_key_failed', 'error=' + (res.body && res.body.error));
  check('hse-agent: 응답 제공자 user:gemini (서버 체인 아님)', res.body && res.body.provider === 'user:gemini');
  check('hse-agent: 사용자 키 값 미노출', !JSON.stringify(res.body).includes('dummy-user-key-0001'));
}

/* ================================================================ 4. 가드 적용 확인 */
section('4. 보호 엔드포인트가 공통 가드를 실제로 호출하는지');
const guarded = [
  ['hse-agent', 'hse-agent'], ['jsa-analyze', 'jsa-analyze'], ['jsa-upgrade', 'jsa-upgrade'],
  ['edu-tts', 'edu-tts'], ['law-search', 'law-search'], ['kosha-guide', 'kosha-guide'],
  ['chem-search', 'chem-search'], ['live-news', 'live-news'], ['ai-health', 'ai-health']
];
for (const [file, name] of guarded) {
  const s = fs.readFileSync(path.join(ROOT, 'api/' + file + '.js'), 'utf8');
  const ok = new RegExp("RL\\.guard\\(req, res, '" + name + "'\\)").test(s);
  check('api/' + file + '.js → RL.guard(…, \'' + name + '\')', ok);
}
{
  const s = fs.readFileSync(path.join(ROOT, 'api/live-news.js'), 'utf8');
  check('live-news debug=1 은 관리자 인증 전용', /wantsDebug && !RL\.adminAuthorized\(req\)/.test(s));
  check('live-news refresh 남용 방지(10분 3회)', /allowBurst\(req, 'live-news-refresh', 3/.test(s));
}
{
  const s = fs.readFileSync(path.join(ROOT, 'api/edu-tts.js'), 'utf8');
  check('edu-tts 본문 한도 검사 존재', /RL\.guardBody\(req, res, 'edu-tts'\)/.test(s));
  check('edu-tts 분당 한도 120 (강의 청취 여유)', RL.RULES['edu-tts'].perMin === 120 && RL.RULES['edu-tts'].perDay === 3000);
}

/* ================================================================ 정리 */
restoreEnv();
console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
console.log('==============================================');
process.exit(failed ? 1 : 0);
