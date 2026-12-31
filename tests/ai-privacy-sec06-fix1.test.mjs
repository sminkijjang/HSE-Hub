/**
 * SEC-06 FIX-01 — 보완 4건 중 서버 개인정보 3건(DEF-SEC06-01~03) 독립 회귀 테스트 (오프라인 전용)
 *
 *   node tests/ai-privacy-sec06-fix1.test.mjs
 *
 * DEF-SEC06-01: 임의 한글 대괄호([홍길동])를 안전 표식으로 인정하던 문제
 *   → 정확한 승인 표식만 허용, 라벨 값 전체·모든 등장 검사.
 * DEF-SEC06-02: eval 원시 입력 재귀가 수집 한도를 소진해 실제 전송 eval 필드가 검사를 건너뛰던 문제
 *   → api/jsa-analyze.js 와 같은 readEvalRules·buildEvalBlock(api/_eval-rules.js) 결과를 검사.
 * DEF-SEC06-03: readEvalRules/trimStr 의 숫자→문자열 변환이 수집(문자열만)과 어긋나던 문제
 *   → 스키마 타입 엄격화 + 정규화 결과 검사, 타입 위반은 fail-closed.
 *
 * 각 차단 케이스에서 HTTP 422 · 스텁 공급자 호출 0(바이트 0) · quota 예약 0 · 응답/로그 원문 0 을 확인한다.
 * 실제 DB·AI API·네트워크를 호출하지 않는다(loopback 합성 저장소 + fetch 스텁 + 합성 JWT).
 * 여기의 값은 모두 테스트용 가짜 값이다.
 */
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

let passed = 0;
let failed = 0;
const failures = [];
const check = (label, cond, detail = '') => {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
};
const section = (t) => console.log('\n■ ' + t);

const GuardAuth = require(path.join(ROOT, 'tests/helpers/sec05a-test-auth.cjs'));
const { startStore } = require(path.join(ROOT, 'tests/helpers/sec05b-store-server.cjs'));

const STORE_KEY = 'sec06-fix1-test-service-key-not-real';
const HASH_SECRET = 'sec06-fix1-test-only-hash-secret-not-real-1234567890';
const store = await startStore({ key: STORE_KEY });
const storeUrl = store.url;

const U_MEMBER = '00000000-0000-4000-8000-000000000021';
const ROLE_BY_SUB = { [U_MEMBER]: 'member' };

const BASE_ENV = {
  HSE_AI_PERSISTENT_LIMIT: 'on',
  HSE_AI_LIMIT_HASH_SECRET: HASH_SECRET,
  HSE_AI_LIMIT_MEMBER_DAILY: '30',
  HSE_AI_LIMIT_ADMIN_DAILY: '200',
  HSE_AI_LIMIT_GLOBAL_DAILY: '3000',
  HSE_AI_LIMIT_TIMEOUT_MS: '1500',
  SUPABASE_URL: storeUrl,
  SUPABASE_SERVICE_ROLE_KEY: STORE_KEY,
  SUPABASE_JWT_SECRET: GuardAuth.SECRET,
  SUPABASE_JWT_ISSUER: GuardAuth.ISS,
  SUPABASE_JWT_AUDIENCE: GuardAuth.AUD,
  SUPABASE_JWT_CLOCK_SKEW_SEC: '0',
  SUPABASE_JWKS: undefined,
  HSE_ALLOWED_ORIGINS: undefined,
  HSE_CANONICAL_ORIGIN: undefined,
  HSE_AGENT_ANON_AI: undefined,
  AI_HEALTH_KEY: undefined,
  GEMINI_API_KEY: 'sec06-fix1-gemini-key-not-real',
  GROQ_API_KEY: 'sec06-fix1-groq-key-not-real',
  OPENROUTER_API_KEY: 'sec06-fix1-openrouter-key-not-real',
  GEMINI_MODEL: 'gemini-3.6-flash',
  GROQ_MODEL: 'openai/gpt-oss-120b',
  OPENROUTER_MODEL: 'nvidia/nemotron-3.5-super-vl:free',
  /* R2 무료 모델 허용 목록 — 승인된 무료 모델 ID 만 설정한다 */
  JSA_MODEL: 'gemini-3.6-flash',
  JSA_GROQ_MODEL: 'qwen/qwen3.8-27b',
  JSA_OPENROUTER_MODEL: 'nvidia/nemotron-3.5-super-vl:free',
  JSA_STD_MODEL: 'gemini-3.6-flash',
  JSA_HEDGE_MS: '0',
  AI_GLOBAL_DAILY_CAP: '100000',
  HSE_AGENT_DAILY_CAP: '100000',
  HSE_AGENT_BASE: 'http://127.0.0.1:9',
  VERCEL: undefined, VERCEL_ENV: undefined, NODE_ENV: undefined,
  CF_PAGES: undefined, NETLIFY: undefined, AWS_LAMBDA_FUNCTION_NAME: undefined
};
function applyEnv(obj) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
function baseEnv(overrides = {}) { applyEnv(Object.assign({}, BASE_ENV, overrides)); }

const realFetch = global.fetch;
let fetchLog = [];
const ANALYZE_GOOD = {
  summary: '테스트 작업개요', flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: '작업장 확인', hazard: '전도', measure: '정리정돈', evidence: '입력정보 기반' }] },
    { phase: '2. 작업시', rows: [{ task: '본작업', hazard: '협착', measure: '방호덮개', evidence: '입력정보 기반' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '정리', hazard: '재가동', measure: '확인 후 재가동', evidence: '입력정보 기반' }] }
  ],
  observed: [], needCheck: [], ppe: ['안전모'], tools: ['렌치']
};
const UPGRADE_GOOD = {
  diagnosis: { summary: '테스트 진단 요약입니다.', missingSteps: [], weakHazards: [], weakControls: [], improvements: [] },
  upgraded: { meta: { docTitle: '테스트 JSA', processName: '공정', equipment: '설비', ppe: [], tools: [], jobSummary: '작업' }, flowSteps: ['1. 준비'], items: [{ phase: '1. 작업전', work: '확인', hazard: '전도', control: '정리', evidence: '기존 문서' }] }
};
const STANDARD_GOOD = {
  technique: { key: 'freq_sev', name: '빈도×강도', source: '표 1' },
  freq: { label: '빈도', items: [{ label: '1', desc: '드묾', score: '1' }] },
  sev: { label: '강도', items: [{ label: '1', desc: '경미', score: '1' }] },
  formula: '빈도 × 강도',
  grades: [{ label: '허용', min: '1', max: '2', action: '현행 유지' }],
  cutoff: '', residual: 'yes', columns: ['구분'], notes: [], missing: []
};
function classifyUrl(u) {
  if (/generativelanguage\.googleapis\.com/.test(u)) return 'gemini';
  if (/api\.groq\.com/.test(u)) return 'groq';
  if (/openrouter\.ai/.test(u)) return 'openrouter';
  if (/api\.openai\.com/.test(u)) return 'openai';
  return 'other';
}
function providerReply(cls, bodyText) {
  let text = JSON.stringify(ANALYZE_GOOD);
  if (bodyText.indexOf('JSA(작업안전분석) 개선 전문가') >= 0) text = JSON.stringify(UPGRADE_GOOD);
  else if (bodyText.indexOf('위험성평가 지침·표준 문서를 읽고') >= 0) text = JSON.stringify(STANDARD_GOOD);
  if (cls === 'gemini') return JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] });
  return JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
}
global.fetch = async (url, opts) => {
  const u = String(url);
  if (u.indexOf(storeUrl) === 0) return realFetch(url, opts);
  const cls = classifyUrl(u);
  const bodyText = String((opts && opts.body) || '');
  fetchLog.push({ url: u, cls, bodyText, bodyBytes: Buffer.byteLength(bodyText), headers: Object.assign({}, (opts && opts.headers) || {}) });
  if (cls === 'other') {
    const b = JSON.stringify({ error: { message: 'stub — 오프라인' } });
    return { ok: false, status: 500, text: async () => b, json: async () => JSON.parse(b) };
  }
  const body = providerReply(cls, bodyText);
  return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
};
const aiCalls = () => fetchLog.filter((x) => x.cls !== 'other' && /generativelanguage|groq|openrouter|openai/.test(x.url));

const RL = require(path.join(ROOT, 'api/_ratelimit.js'));
const G = require(path.join(ROOT, 'api/_guard.js'));
const P = require(path.join(ROOT, 'api/_privacy.js'));
const ER = require(path.join(ROOT, 'api/_eval-rules.js'));
const HANDLERS = {
  'jsa-analyze': require(path.join(ROOT, 'api/jsa-analyze.js')),
  'jsa-upgrade': require(path.join(ROOT, 'api/jsa-upgrade.js')),
  'jsa-standard-analyze': require(path.join(ROOT, 'api/jsa-standard-analyze.js'))
};
G._setRoleResolver(async () => ({ role: ROLE_BY_SUB[U_MEMBER] || 'member' }));

function mkRes() {
  const r = { statusCode: 200, headers: {}, body: null, sent: false };
  r.setHeader = (k, v) => { r.headers[String(k).toLowerCase()] = String(v); };
  r.getHeader = (k) => r.headers[String(k).toLowerCase()];
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (j) => { r.body = j; r.sent = true; return r; };
  r.send = (b) => { r.body = b; r.sent = true; return r; };
  r.end = () => r;
  return r;
}
function b64(o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); }
function signJwt(overrides) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Object.assign({ sub: U_MEMBER, role: 'authenticated', aud: GuardAuth.AUD, iss: GuardAuth.ISS, iat: now - 60, exp: now + 3600 }, overrides || {});
  const input = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(payload);
  const sig = crypto.createHmac('sha256', GuardAuth.SECRET).update(input).digest('base64url');
  return input + '.' + sig;
}
function authHeader() { return { Authorization: 'Bearer ' + signJwt() }; }
async function call(apiRoute, body, opts = {}) {
  RL.resetAll();
  fetchLog = [];
  const req = {
    method: 'POST',
    url: '/api/' + apiRoute,
    headers: Object.assign({ 'x-forwarded-for': opts.ip || '203.0.113.9', 'content-type': 'application/json' }, authHeader()),
    query: {}, body, socket: { remoteAddress: opts.ip || '203.0.113.9' }
  };
  const res = mkRes();
  try { await HANDLERS[apiRoute](req, res); } catch (e) { res.thrown = String((e && e.stack) || e); }
  return {
    status: res.statusCode, headers: res.headers, body: res.body, thrown: res.thrown,
    ai: aiCalls(), bytes: aiCalls().reduce((n, x) => n + x.bodyBytes, 0)
  };
}
const claimsCount = () => store.stats().claims;
function resetStore() { store.reset(); }

/* 합성 식별 값 — 실제 정보 아님 */
const RAW = {
  bracketName: '강철수',
  name: '홍길동 부장',
  email: 'synthetic.user@example.invalid',
  phone: '010-9876-5432',
  cardNum: 4111111111111111,
  nameNum: 1234567890123456
};
const STD_TEXT = '테스트용 위험성평가 표준 문서 본문입니다. 빈도와 강도, 위험도 등급 기준이 표로 적혀 있습니다. 작업 전 점검 항목과 허용 기준을 정리합니다.';
const UP_TEXT = '컨베이어 롤러 교체 작업. 전원을 차단하고 덮개를 열어 롤러를 교체한 뒤 덮개를 닫고 재가동한다. 작업자는 안전화와 장갑을 착용한다.';

console.log('\n============================================================');
console.log(' SEC-06 FIX-01 — DEF-SEC06-01~03 독립 회귀 (오프라인)');
console.log('============================================================');

/* ================================================================ 0. 단위 */
section('0) 단위 — 승인 표식·라벨 값 전체·모든 등장 · eval 단일 경로');
{
  const d = (t) => P.detectText(t);
  const has = (t, c) => d(t).indexOf(c) >= 0;

  check('DEF-01 임의 한글 대괄호 라벨 값([홍길동]) → name 차단', has('작성자: [' + RAW.bracketName + ']', 'name'), JSON.stringify(d('작성자: [' + RAW.bracketName + ']')));
  check('DEF-01 정확한 승인 표식 [이름] → 통과', d('작성자: [이름]').length === 0, JSON.stringify(d('작성자: [이름]')));
  check('DEF-01 명시적 표식 [이름 가림] → 통과', d('작성자: [이름 가림]').length === 0, JSON.stringify(d('작성자: [이름 가림]')));
  check('DEF-01 문장 끝 마침표가 붙은 [이름]. → 통과', d('작성자: [이름].').length === 0);
  check('DEF-01 라벨 값 전체 — "[이름] 강철수" 통과 안 함', has('성명: [이름] ' + RAW.bracketName, 'name'));
  check('DEF-01 모든 등장 — 첫 라벨은 표식, 뒤 라벨은 원문 → 차단', has('성명: [이름]\n작성자: ' + RAW.bracketName, 'name'));
  check('DEF-01 다른 표식 뒤에 붙은 대괄호 임의 값([010-...]) → 차단', has('연락처: [' + RAW.phone + ']', 'phone'));
  check('DEF-01 무해 값 없음·N/A 는 통과', d('성명: 없음').length === 0 && d('성명: N/A').length === 0, JSON.stringify([d('성명: 없음'), d('성명: N/A')]));
  check('DEF-01 승인 표식 [사업장]·[담당부서]·[작업책임자] 유지 → 통과', d('사업장: [사업장], 부서: [담당부서], 책임자: [작업책임자]').length === 0, JSON.stringify(d('사업장: [사업장], 부서: [담당부서], 책임자: [작업책임자]')));

  /* DEF-02/03 단일 경로 — 수집 결과가 readEvalRules/buildEvalBlock 의 전송 문자열 그대로 */
  const evalOk = {
    kind: 'freq_sev', name: '빈도×강도 기준', example: true, kosha: false, formula: '빈도 × 강도', cutoff: '3 이하 허용',
    residual: true, columns: ['구분', '작업내용'],
    freq: { label: '빈도(가능성)', items: [{ label: '1', desc: '드묾', score: '1' }, { label: '2', desc: '가끔', score: '2' }] },
    sev: { label: '강도', items: [{ label: '1', desc: '경미', score: '1' }] },
    grades: [{ label: '낮음', min: '1', max: '3', action: '현행 유지' }]
  };
  const sent = P.collectSentTexts('jsa-analyze', { meta: { taskName: '점검' }, eval: evalOk });
  const block = ER.buildEvalBlock(ER.readEvalRules(evalOk));
  const evalEntry = sent.find((x) => x.field === 'eval');
  check('DEF-02 검사 대상 eval = api/jsa-analyze.js 가 프롬프트에 넣는 buildEvalBlock 문자열과 동일', !!evalEntry && evalEntry.text === block, 'len=' + (evalEntry ? evalEntry.text.length : 0) + '/' + block.length);
  check('DEF-02 eval 미사용 확장 데이터는 수집하지 않음(임의 재귀 없음)',
    P.collectSentTexts('jsa-analyze', { meta: { taskName: '점검' }, eval: Object.assign({}, evalOk, { padding: Array.from({ length: 700 }, () => 'x'), nested: { a: { b: { c: { d: { e: { f: { g: '전송안됨' } } } } } } } }) })
      .every((x) => x.text.indexOf('전송안됨') < 0));
  check('DEF-02 확장 데이터가 많아도 정규화 eval 블록은 그대로 검사', P.collectSentTexts('jsa-analyze', {
    meta: { taskName: '점검' },
    eval: Object.assign({}, evalOk, { padding: Array.from({ length: 700 }, () => 'pad') })
  }).some((x) => x.field === 'eval' && x.text.indexOf('빈도×강도 기준') >= 0));

  check('DEF-03 evalTypeError: 숫자 name → true', ER.evalTypeError({ kind: 'custom', name: RAW.nameNum }) === true);
  check('DEF-03 evalTypeError: 숫자 grades.label → true', ER.evalTypeError({ kind: 'custom', name: 'ok', grades: [{ label: RAW.nameNum }] }) === true);
  check('DEF-03 evalTypeError: 불리언 자리에 문자열 → true', ER.evalTypeError({ kind: 'custom', name: 'ok', kosha: 'yes' }) === true);
  check('DEF-03 evalTypeError: 정상 문자열 스키마 → false', ER.evalTypeError(evalOk) === false);
  check('DEF-03 readEvalRules 엄격 타입: 숫자 name 은 문자열로 변환하지 않는다', ER.readEvalRules({ kind: 'custom', name: RAW.nameNum }).name === 'custom');
  check('DEF-03 숫자 eval.name 을 직접 inspect → fail-closed(privacy_check_failed)', P.inspect('jsa-analyze', { meta: { taskName: '점검' }, eval: { kind: 'custom', name: RAW.nameNum } }).code === 'privacy_check_failed');
  check('DEF-03 정규화 결과 검사: 문자열 eval.name 의 전화번호 → privacy_blocked(phone)', P.inspect('jsa-analyze', { meta: { taskName: '점검' }, eval: { kind: 'custom', name: '연락 ' + RAW.phone } }).code === 'privacy_blocked');
  check('DEF-03 eval 미전송 필드(columns)는 차단 사유로 삼지 않음', P.inspect('jsa-analyze', { meta: { taskName: '점검' }, eval: { kind: 'custom', name: '기준', columns: [{ header: RAW.name }] } }).ok === true);
}

/* ================================================================ 1. DEF-01 엔드포인트 */
section('1) DEF-SEC06-01 엔드포인트 — 합성 이름 라벨을 임의 대괄호에 둔 요청');
baseEnv(); resetStore();
{
  const logs = [];
  const origWarn = console.warn, origErr = console.error;
  const cap = (...a) => { logs.push(a.map((x) => String(x)).join(' ')); };
  console.warn = cap; console.error = cap;
  let sBlocked, sMasked, sMulti, uBlocked, splitBlocked;
  const claimsOf = {};
  try {
    resetStore();
    sBlocked = await call('jsa-standard-analyze', { text: STD_TEXT + '\n작성자: [' + RAW.bracketName + ']\n검토자: [이름]', images: [] });
    claimsOf.sBlocked = claimsCount();
    resetStore();
    sMasked = await call('jsa-standard-analyze', { text: STD_TEXT + '\n작성자: [이름]\n검토자: [이름]', images: [] });
    claimsOf.sMasked = claimsCount();
    resetStore();
    sMulti = await call('jsa-standard-analyze', { text: STD_TEXT + '\n성명: [이름]\n담당자: ' + RAW.bracketName, images: [] });
    claimsOf.sMulti = claimsCount();
    resetStore();
    uBlocked = await call('jsa-upgrade', { detailLevel: 'simple', text: UP_TEXT + ' 작성자: [' + RAW.bracketName + ']', docImages: [], photos: [] });
    claimsOf.uBlocked = claimsCount();
    resetStore();
    splitBlocked = await call('jsa-analyze', { mode: 'split', sourceText: '1. 펌프 정비 — 작성자: [' + RAW.bracketName + ']\n2. 배관 교체' });
    claimsOf.splitBlocked = claimsCount();
  } finally { console.warn = origWarn; console.error = origErr; }

  const logAll = logs.join('\n');
  check('standard: 대괄호 합성 이름 라벨 → 422 privacy_blocked(name)', sBlocked.status === 422 && sBlocked.body.error === 'privacy_blocked' && sBlocked.body.categories.indexOf('name') >= 0, 'status=' + sBlocked.status + ' cats=' + JSON.stringify(sBlocked.body && sBlocked.body.categories));
  check('standard 차단 시 스텁 공급자 호출 0 · payload 0바이트 · quota 예약 0', sBlocked.ai.length === 0 && sBlocked.bytes === 0 && claimsOf.sBlocked === 0, 'ai=' + sBlocked.ai.length + ' claims=' + claimsOf.sBlocked);
  check('standard 차단 응답·로그에 합성 이름 원문 0', JSON.stringify(sBlocked.body).indexOf(RAW.bracketName) < 0 && logAll.indexOf(RAW.bracketName) < 0);
  check('standard 정확한 승인 표식([이름])만 있으면 정상 200 · 공급자 호출 ≥1 · 예약 1', sMasked.status === 200 && sMasked.body.ok === true && sMasked.ai.length >= 1 && claimsOf.sMasked === 1, 'status=' + sMasked.status + ' claims=' + claimsOf.sMasked);
  check('standard: 첫 라벨은 표식, 뒤 라벨은 원문 → 422(name) · 공급자 0 · 예약 0', sMulti.status === 422 && sMulti.body.categories.indexOf('name') >= 0 && sMulti.ai.length === 0 && claimsOf.sMulti === 0, 'status=' + sMulti.status);
  check('upgrade: 대괄호 합성 이름 라벨 → 422(name) · 공급자 0 · 예약 0', uBlocked.status === 422 && uBlocked.body.categories.indexOf('name') >= 0 && uBlocked.ai.length === 0 && claimsOf.uBlocked === 0, 'status=' + uBlocked.status);
  check('split: 대괄호 합성 이름 라벨 → 422(name) · 공급자 0 · 예약 0', splitBlocked.status === 422 && splitBlocked.body.categories.indexOf('name') >= 0 && splitBlocked.ai.length === 0 && claimsOf.splitBlocked === 0, 'status=' + splitBlocked.status);
}

/* ================================================================ 2. DEF-02 엔드포인트 */
section('2) DEF-SEC06-02 엔드포인트 — eval 내부 미사용 확장 데이터가 수집 한도 소진');
baseEnv(); resetStore();
{
  const logs = [];
  const origWarn = console.warn;
  console.warn = (...a) => { logs.push(a.map((x) => String(x)).join(' ')); };
  /* 미사용 확장 데이터를 크게 넣어 이전 collectAllStrings 의 한도(600개·깊이 6)를 소진시킨다 */
  /* G.validate 상한(eval JSON 8,000자) 안에서 이전 collectAllStrings 한도(문자열 600개·깊이 6)를 넘긴다 */
  const padding = Array.from({ length: 620 }, () => 'x');
  let deep = 'y';
  for (let i = 0; i < 8; i++) deep = { n: deep };
  const evalWithJunk = {
    kind: 'custom', name: '기준 메일 ' + RAW.email,
    padding: padding, nested: deep
  };
  check('회귀 입력이 G.validate eval 길이 상한(8,000자) 안에 있음', JSON.stringify(evalWithJunk).length < 8000 && padding.length > 600, 'json=' + JSON.stringify(evalWithJunk).length);
  let blocked, cleanEval;
  try {
    blocked = await call('jsa-analyze', { detailLevel: 'simple', meta: { taskName: '컨베이어 점검' }, photos: [], eval: evalWithJunk });
  } finally { console.warn = origWarn; }
  check('eval 확장 데이터가 있어도 실제 전송 eval.name 의 이메일 → 422(email)', blocked.status === 422 && blocked.body.error === 'privacy_blocked' && blocked.body.categories.indexOf('email') >= 0, 'status=' + blocked.status + ' cats=' + JSON.stringify(blocked.body && blocked.body.categories));
  check('DEF-02 차단 시 스텁 공급자 호출 0 · payload 0바이트 · quota 예약 0', blocked.ai.length === 0 && blocked.bytes === 0 && claimsCount() === 0, 'ai=' + blocked.ai.length + ' claims=' + claimsCount());
  check('DEF-02 차단 응답·로그에 합성 이메일 원문 0', JSON.stringify(blocked.body).indexOf(RAW.email) < 0 && logs.join('\n').indexOf(RAW.email) < 0);

  /* 정상 eval — 프롬프트에 실제로 들어간 eval 블록 = 검증 대상과 같은 문자열 */
  resetStore();
  const okEval = {
    kind: 'freq_sev', name: '사내 빈도×강도 기준', example: false, kosha: true, formula: '빈도 × 강도', cutoff: '3 이하 허용', residual: true,
    freq: { label: '빈도', items: [{ label: '1', desc: '드묾', score: '1' }, { label: '3', desc: '빈번', score: '3' }] },
    sev: { label: '강도', items: [{ label: '1', desc: '경미', score: '1' }] },
    grades: [{ label: '낮음', min: '1', max: '3', action: '현행 유지' }]
  };
  cleanEval = await call('jsa-analyze', { detailLevel: 'simple', meta: { taskName: '컨베이어 롤러 청소' }, photos: [], eval: Object.assign({}, okEval, { padding: padding, nested: deep }) });
  const block = ER.buildEvalBlock(ER.readEvalRules(okEval));
  const escBlock = JSON.stringify(block).slice(1, -1);
  check('정상 eval + 확장 데이터 → 200 · 공급자 호출 ≥1 · 예약 1', cleanEval.status === 200 && cleanEval.body.ok === true && cleanEval.ai.length >= 1 && claimsCount() === 1, 'status=' + cleanEval.status + ' ai=' + cleanEval.ai.length + ' claims=' + claimsCount());
  check('스텁 공급자 실제 요청 본문에 정규화 eval 블록(buildEvalBlock)이 그대로 들어 있음', cleanEval.ai.length >= 1 && cleanEval.ai[0].bodyText.indexOf(escBlock) >= 0, 'block len=' + block.length);
  check('미사용 확장 데이터(padding·nested)는 공급자 요청 본문에 없음', cleanEval.ai.length >= 1 && cleanEval.ai[0].bodyText.indexOf('"padding"') < 0 && cleanEval.ai[0].bodyText.indexOf('"nested"') < 0);
}

/* ================================================================ 3. DEF-03 엔드포인트 */
section('3) DEF-SEC06-03 엔드포인트 — 숫자 eval 필드(스키마 타입 위반)');
baseEnv(); resetStore();
{
  const logs = [];
  const origWarn = console.warn;
  console.warn = (...a) => { logs.push(a.map((x) => String(x)).join(' ')); };
  const cases = [
    ['eval.name 16자리 숫자', { kind: 'custom', name: RAW.nameNum }],
    ['eval.name 13자리 숫자(전화형)', { kind: 'custom', name: 10987654321 }],
    ['grades[].label 숫자', { kind: 'custom', name: '기준', grades: [{ label: RAW.nameNum, min: '1', max: '2' }] }],
    ['freq.items[].label 숫자', { kind: 'freq_sev', name: '기준', freq: { label: '빈도', items: [{ label: RAW.nameNum, desc: '드묾', score: '1' }] } }],
    ['name 객체', { kind: 'custom', name: { raw: RAW.email } }],
    ['kosha 문자열', { kind: 'custom', name: '기준', kosha: 'true' }]
  ];
  const results = [];
  try {
    for (const [label, ev] of cases) {
      resetStore();
      const r = await call('jsa-analyze', { detailLevel: 'simple', meta: { taskName: '컨베이어 점검' }, photos: [], eval: ev });
      results.push({ label, r, claims: claimsCount() });
    }
  } finally { console.warn = origWarn; }
  const logAll = logs.join('\n');
  let ok = 0; const miss = [];
  for (const x of results) {
    const r = x.r;
    const good = r.status === 422 && r.body && r.body.ok === false && r.body.code === 'privacy_check_failed' && r.ai.length === 0 && r.bytes === 0 && x.claims === 0;
    if (good) ok++; else miss.push(x.label + '→' + r.status + ':' + JSON.stringify(r.body && (r.body.code || r.body.error)));
  }
  check('스키마 타입 위반 eval ' + ok + '/' + cases.length + ' → 422 privacy_check_failed · 공급자 0 · 예약 0', ok === cases.length, miss.join(', '));
  const respAll = JSON.stringify(results.map((x) => x.r.body));
  check('차단 응답·로그에 숫자 원문·객체 원문 0', respAll.indexOf(String(RAW.nameNum)) < 0 && respAll.indexOf(RAW.email) < 0 && logAll.indexOf(String(RAW.nameNum)) < 0 && logAll.indexOf(RAW.email) < 0);

  /* 정상 문자열 eval 은 통과(오탐 없음) */
  resetStore();
  const clean = await call('jsa-analyze', { detailLevel: 'simple', meta: { taskName: '컨베이어 점검' }, photos: [], eval: { kind: 'checklist', name: '점검표 기준', check: { label: '판정', items: [{ label: '적정', desc: '○', score: '' }, { label: '보완', desc: '×', score: '' }] }, columns: ['구분', '작업내용'] } });
  check('정상 문자열 eval → 200 · 공급자 호출 ≥1', clean.status === 200 && clean.body.ok === true && clean.ai.length >= 1, 'status=' + clean.status);
}

/* ------------------------------ 정리 ------------------------------ */
applyEnv(Object.fromEntries(Object.keys(BASE_ENV).map((k) => [k, undefined])));
GuardAuth.installEnv();
G._resetRoleResolver();
store.reset();
console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
console.log('==============================================');
if (failures.length) console.log('실패 목록:\n - ' + failures.join('\n - '));
process.exit(failed ? 1 : 0);
