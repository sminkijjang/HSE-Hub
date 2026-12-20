/**
 * SEC-05B — 영속 AI 요청 한도(사용자별 역할 한도 + 전역 일일 한도 + 공유 저장소 + 로그 마스킹) 테스트
 *
 *   node tests/ai-limit-sec05b.test.mjs
 *
 * 대상: api/_limit.js · api/_ratelimit.js · api/hse-agent.js · api/jsa-analyze.js ·
 *       api/jsa-upgrade.js · api/jsa-standard-analyze.js
 * 검증:
 *   0) 기본 비활성(기존 SEC-05A 동작 보존) · 공통 마스킹 연결
 *   1) 환경 설정·상한 검증(30/200/3000 은 검증용 설정값)
 *   2) 사용자 해시·KST 날짜/자정 경계 단위
 *   3) 사용자별 역할 한도 · IP/x-hse-session/클라이언트 role 우회 불가 · 429 + Retry-After
 *   4) 익명 정책(기본 비활성 · 익명 스위치 무력화)
 *   5) 저장소 장애/시간 초과/미설정 fail-closed(503 또는 내장 검색 대체, 공급자 호출 0) · 복구
 *   6) 한국 시간 일 전환 · 전역 일일 한도
 *   7) 독립 worker 프로세스 2개 이상 동시 요청(공유 합성 저장소) — 상한 초과 0
 *   8) 재시도/헤지드 중복 카운트 방지 · 거부 요청 미소모
 *   9) 개인정보 최소화(원문 UUID·IP·질문·키 저장/로그 0) · _ratelimit 공통 마스킹
 *
 * 실제 DB·AI API·네트워크를 호출하지 않는다(loopback 합성 저장소 + fetch 스텁 + 합성 JWT).
 * 여기의 비밀값·사용자 ID·주소는 모두 테스트용 가짜 값이다.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fork } from 'node:child_process';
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

/* ------------------------------ 가짜 환경 ------------------------------ */
const GuardAuth = require(path.join(ROOT, 'tests/helpers/sec05a-test-auth.cjs'));
const { startStore } = require(path.join(ROOT, 'tests/helpers/sec05b-store-server.cjs'));

const STORE_KEY = 'sec05b-test-service-key-not-real';
const HASH_SECRET = 'sec05b-test-only-hash-secret-not-real-1234567890';
const store = await startStore({ key: STORE_KEY });
const storeUrl = store.url;

const U_MEMBER = '00000000-0000-4000-8000-000000000011';
const U_ADMIN = '00000000-0000-4000-8000-000000000012';
const U_PENDING = '00000000-0000-4000-8000-000000000013';
const U_SUSPENDED = '00000000-0000-4000-8000-000000000014';
const U_SUPER = '00000000-0000-4000-8000-000000000016';
const U_OTHER = '00000000-0000-4000-8000-000000000017';
const ROLE_BY_SUB = {
  [U_MEMBER]: 'member', [U_ADMIN]: 'admin', [U_PENDING]: 'pending',
  [U_SUSPENDED]: 'suspended', [U_SUPER]: 'super_admin', [U_OTHER]: 'member'
};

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
  GEMINI_API_KEY: 'sec05b-test-gemini-key',
  GROQ_API_KEY: 'sec05b-test-groq-key',
  OPENROUTER_API_KEY: 'sec05b-test-openrouter-key',
  GEMINI_MODEL: 'test-gemini-model',
  GROQ_MODEL: 'test-groq-model',
  OPENROUTER_MODEL: 'test-openrouter-model',
  JSA_MODEL: 'test-gemini-model',
  JSA_GROQ_MODEL: 'test-groq-model',
  JSA_OPENROUTER_MODEL: 'test-openrouter-model',
  JSA_STD_MODEL: 'test-gemini-model',
  JSA_HEDGE_MS: '0',
  AI_GLOBAL_DAILY_CAP: '100000',
  HSE_AGENT_DAILY_CAP: '100000',
  HSE_AGENT_BASE: 'http://127.0.0.1:9'
};
function applyEnv(obj) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
function limiterEnv(overrides = {}) { applyEnv(Object.assign({}, BASE_ENV, overrides)); }
function disableLimiter() { applyEnv({ HSE_AI_PERSISTENT_LIMIT: undefined }); }
const REAL_NOW = Date.now;

/* ------------------------------ 공급자 fetch 스텁 ------------------------------ */
const realFetch = global.fetch;
let fetchLog = [];
let stubMode = 'analyze';
const ANALYZE_GOOD = {
  summary: '테스트 작업개요', flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: '작업장 확인', hazard: '전도', measure: '정리정돈', evidence: '입력정보 기반' }] },
    { phase: '2. 작업시', rows: [{ task: '본작업', hazard: '협착', measure: '방호덮개', evidence: '입력정보 기반' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '정리', hazard: '재가동', measure: '확인 후 재가동', evidence: '입력정보 기반' }] }
  ],
  observed: [], needCheck: ['테스트 확인'], ppe: ['안전모'], tools: ['렌치']
};
const UPGRADE_GOOD = {
  diagnosis: {
    summary: '테스트 진단 요약입니다.', missingSteps: ['LOTO 절차'], weakHazards: ['협착 조건'], weakControls: ['복구 확인'],
    improvements: [{ before: '전원 차단', after: 'LOTO 걸고 무에너지 확인' }]
  },
  upgraded: {
    meta: { docTitle: '테스트 JSA', processName: '테스트 공정', equipment: '설비', ppe: ['안전화'], tools: ['렌치'], jobSummary: '테스트 작업' },
    flowSteps: ['1. 작업허가', '2. LOTO', '3. 작업', '4. 복구'],
    items: [
      { phase: '1. 작업전', work: 'LOTO', hazard: '재가동 끼임', control: '잠금·표지', evidence: '기존 문서' },
      { phase: '2. 작업시', work: '본작업', hazard: '협착', control: '공구 사용', evidence: '기존 문서' }
    ]
  }
};
const STANDARD_GOOD = {
  technique: { key: 'freq_sev', name: '빈도×강도', source: '표 1' },
  freq: { label: '빈도', items: [{ label: '1', desc: '드묾', score: '1' }] },
  sev: { label: '강도', items: [{ label: '1', desc: '경미', score: '1' }] },
  formula: '빈도 × 강도',
  grades: [{ label: '허용', min: '1', max: '2', action: '현행 유지' }],
  cutoff: '', residual: 'yes', columns: ['구분', '작업내용', '빈도', '강도', '위험도'], notes: [], missing: []
};
const AGENT_TEXT = '제공된 법령 근거에서 확인된 내용입니다. 안전모는 작업 중 낙하·비래 재해를 막기 위해 착용해야 하며, 턱끈을 바르게 조정해야 합니다. 관리자는 보호구 지급과 착용 상태를 확인해야 합니다.';
function classifyUrl(u) {
  if (/generativelanguage\.googleapis\.com/.test(u)) return 'gemini';
  if (/api\.groq\.com/.test(u)) return 'groq';
  if (/openrouter\.ai/.test(u)) return 'openrouter';
  if (/api\.openai\.com/.test(u)) return 'openai';
  return 'other';
}
function providerText(kind, cls) {
  let text = '';
  if (kind === 'analyze' || kind === 'gemini-fail') text = JSON.stringify(ANALYZE_GOOD);
  else if (kind === 'upgrade') text = JSON.stringify(UPGRADE_GOOD);
  else if (kind === 'standard') text = JSON.stringify(STANDARD_GOOD);
  else if (kind === 'agent') text = AGENT_TEXT;
  if (cls === 'gemini') return JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] });
  return JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
}
global.fetch = async (url, opts) => {
  const u = String(url);
  if (u.indexOf(storeUrl) === 0) return realFetch(url, opts);
  const cls = classifyUrl(u);
  fetchLog.push({ url: u, cls });
  if (cls === 'other') {
    const b = JSON.stringify({ error: { message: 'stub — 오프라인' } });
    return { ok: false, status: 500, text: async () => b, json: async () => JSON.parse(b) };
  }
  if (stubMode === 'fail' || (stubMode === 'gemini-fail' && cls === 'gemini')) {
    const b = JSON.stringify({ error: { message: 'stub failure' } });
    return { ok: false, status: 500, text: async () => b, json: async () => JSON.parse(b) };
  }
  const body = providerText(stubMode, cls);
  return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
};
const aiCalls = () => fetchLog.filter((x) => ['gemini', 'groq', 'openrouter', 'openai'].indexOf(x.cls) >= 0);

/* ------------------------------ 모듈 ------------------------------ */
const RL = require(path.join(ROOT, 'api/_ratelimit.js'));
const G = require(path.join(ROOT, 'api/_guard.js'));
const L = require(path.join(ROOT, 'api/_limit.js'));
const health = require(path.join(ROOT, 'api/ai-health.js'));
const HANDLERS = {
  'hse-agent': require(path.join(ROOT, 'api/hse-agent.js')),
  'jsa-analyze': require(path.join(ROOT, 'api/jsa-analyze.js')),
  'jsa-upgrade': require(path.join(ROOT, 'api/jsa-upgrade.js')),
  'jsa-standard-analyze': require(path.join(ROOT, 'api/jsa-standard-analyze.js'))
};
const JSA_ROUTES = ['jsa-analyze', 'jsa-upgrade', 'jsa-standard-analyze'];
G._setRoleResolver(async ({ sub }) => ({
  role: Object.prototype.hasOwnProperty.call(ROLE_BY_SUB, sub) ? ROLE_BY_SUB[sub] : ''
}));

const MIN_BODY = {
  'hse-agent': { question: '안전모 착용 의무 알려줘' },
  'jsa-analyze': { detailLevel: 'simple', meta: { taskName: '테스트 작업' }, photos: [] },
  'jsa-upgrade': { detailLevel: 'simple', text: '테스트용 기존 JSA 문서 원문입니다. 작업 전 위험요인과 안전대책을 적은 문서로 길이를 40자 이상으로 채웁니다.', photos: [], docImages: [] },
  'jsa-standard-analyze': { text: '테스트용 위험성평가 표준 문서 본문입니다. 빈도와 강도, 위험도 등급 기준이 표로 적혀 있습니다.', images: [] },
  'jsa-analyze-split': { mode: 'split', sourceText: '1. 펌프 정비\n2. 배관 교체\n3. 시운전' }
};
function bodyFor(route, opts) {
  if (opts && opts.body) return opts.body;
  return JSON.parse(JSON.stringify(MIN_BODY[route] || {}));
}
function mkRes() {
  const r = { statusCode: 200, headers: {}, body: null, ended: false, sent: false };
  r.setHeader = (k, v) => { r.headers[String(k).toLowerCase()] = String(v); };
  r.getHeader = (k) => r.headers[String(k).toLowerCase()];
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (j) => { r.body = j; r.sent = true; return r; };
  r.send = (b) => { r.body = b; r.sent = true; return r; };
  r.end = () => { r.ended = true; return r; };
  return r;
}
function mkReq(route, opts = {}) {
  const method = opts.method || 'POST';
  const ip = opts.ip || '203.0.113.7';
  const headers = Object.assign({ 'x-forwarded-for': ip }, opts.headers || {});
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  if (method === 'POST' && !lower['content-type']) headers['content-type'] = 'application/json';
  const req = { method, url: '/api/' + (opts.apiRoute || route), headers, query: opts.query || {}, socket: { remoteAddress: ip } };
  if (opts.body !== undefined) req.body = opts.body;
  else if (method === 'POST') req.body = bodyFor(route, opts);
  return req;
}
function b64(o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); }
function signJwt(overrides, nowSec) {
  const now = nowSec === undefined ? Math.floor(Date.now() / 1000) : nowSec;
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = Object.assign({
    sub: U_MEMBER, role: 'authenticated', aud: GuardAuth.AUD, iss: GuardAuth.ISS,
    iat: now - 60, exp: now + 3600
  }, overrides || {});
  const input = b64(header) + '.' + b64(payload);
  const sig = crypto.createHmac('sha256', GuardAuth.SECRET).update(input).digest('base64url');
  return input + '.' + sig;
}
function authHeader(sub, extra, nowSec) {
  return { Authorization: 'Bearer ' + signJwt(Object.assign({ sub: sub || U_MEMBER }, extra || {}), nowSec) };
}
let callSeq = 0;
async function call(route, opts = {}) {
  if (opts.keepRl !== true) RL.resetAll();
  fetchLog = [];
  if (opts.stub) stubMode = opts.stub;
  const apiRoute = opts.apiRoute || route;
  const req = opts.req || mkReq(route, opts);
  const res = mkRes();
  try { await HANDLERS[apiRoute](req, res); } catch (e) { res.thrown = String((e && e.stack) || e); }
  return { route, status: res.statusCode, headers: res.headers, body: res.body, ended: res.ended, thrown: res.thrown, ai: aiCalls(), allFetch: fetchLog.slice() };
}
const stats = () => store.stats();
const resetStore = () => { store.reset(); };
const claimsCount = () => stats().claims;
function nextIp() {
  callSeq++;
  const a = 198 + (callSeq % 3) * 2;           /* 198, 200, 202 */
  const b = 51 + Math.floor(callSeq / 3) % 120; /* 51..170 */
  const c = 100 + Math.floor(callSeq / 7) % 150;
  return '198.51.100.' + (1 + (callSeq % 250));
}

/* ================================================================ 0. 정적/기본 */
section('0. 정적 확인 · 기본 비활성(기존 SEC-05A 동작 보존) · 공통 마스킹 연결');
{
  const limitSrc = fs.readFileSync(path.join(ROOT, 'api/_limit.js'), 'utf8');
  check('api/_limit.js — 원자 RPC 경로 hse_ai_limit_claim', /hse_ai_limit_claim/.test(limitSrc));
  check('api/_limit.js — UUID HMAC-SHA256 해시(원문 UUID 저장·전송 없음)', /createHmac\('sha256'/.test(limitSrc) && /p_user_hash/.test(limitSrc));
  check('api/_limit.js — 서버 판정 등급만 한도 매핑(member/admin/super_admin)', /r === 'member'/.test(limitSrc) && /r === 'admin' \|\| r === 'super_admin'/.test(limitSrc));
  for (const f of ['hse-agent', 'jsa-analyze', 'jsa-upgrade', 'jsa-standard-analyze']) {
    const s = fs.readFileSync(path.join(ROOT, 'api', f + '.js'), 'utf8');
    check('api/' + f + '.js — L.reserve 연결', /const L = require\('\.\/_limit'\)/.test(s) && /L\.reserve\(/.test(s));
  }
  const rlSrc = fs.readFileSync(path.join(ROOT, 'api/_ratelimit.js'), 'utf8');
  check('api/_ratelimit.js — 공통 _guard 마스킹 사용(구 split 구현 제거)', /require\('\.\/_guard'\)/.test(rlSrc) && /return G\.maskIp\(ip\)/.test(rlSrc) && !/p\.length === 4/.test(rlSrc));
  check('api/_ratelimit.js — admin auth 로그가 공통 maskIp 사용', /\[security\] admin auth failed/.test(rlSrc) && /ip: maskIp\(ip\)/.test(rlSrc));
  const eq = ['203.0.113.7', '2001:db8:85a3::8a2e:370:7334', 'fe80::1%eth0', '::1', '', undefined, null, 'synthetic-secret-marker', '010-1234-5678', '1.2.3.4.5', 'a:b:c'].every((v) => RL.maskIp(v) === G.maskIp(v));
  check('RL.maskIp === G.maskIp (합성 11종)', eq);
  check("RL.maskIp('synthetic-secret:marker') → 'invalid' (원문 0)", RL.maskIp('synthetic-secret:marker') === 'invalid');
  check("RL.maskIp('010-1234-5678') → 'invalid' (원문 0)", RL.maskIp('010-1234-5678') === 'invalid');
  check("RL.maskIp('') → 'unknown'", RL.maskIp('') === 'unknown');
}
limiterEnv(); disableLimiter(); resetStore();
{
  const r = await call('jsa-analyze', { headers: authHeader(U_MEMBER), stub: 'analyze' });
  check('기본 비활성 — 한도 미설정이면 기존처럼 200 허용', r.status === 200 && r.body && r.body.ok === true, 'status=' + r.status);
  check('기본 비활성 — 저장소 호출 0', claimsCount() === 0);
  check('기본 비활성 — 공급자 호출 정상', r.ai.length >= 1, 'ai=' + r.ai.length);
}

/* ================================================================ 1. 설정 검증 */
section('1. 환경 설정·상한 검증 (30/200/3000 은 검증용 설정값)');
limiterEnv({ HSE_AI_PERSISTENT_LIMIT: undefined });
check('스위치 미설정 — configStatus enabled=false', L.configStatus().enabled === false && L.configStatus().ok === true);
limiterEnv();
{
  const cs = L.configStatus();
  check('검증용 설정 30/200/3000 수용', cs.enabled === true && cs.ok === true && cs.limits.member === 30 && cs.limits.admin === 200 && cs.limits.super_admin === 200 && cs.limits.global === 3000, JSON.stringify(cs.limits || {}));
  check('configStatus 에 비밀값·서비스 키 없음', !JSON.stringify(cs).includes(HASH_SECRET) && !JSON.stringify(cs).includes(STORE_KEY) && !('secret' in cs));
}
const badConfigs = [
  ['해시 비밀 없음', { HSE_AI_LIMIT_HASH_SECRET: undefined }, 'missing_secret'],
  ['해시 비밀 16자 미만', { HSE_AI_LIMIT_HASH_SECRET: 'short' }, 'missing_secret'],
  ['저장소 URL 없음', { SUPABASE_URL: undefined }, 'missing_store_url'],
  ['저장소 URL http 비루프백 거부', { SUPABASE_URL: 'http://example.invalid' }, 'missing_store_url'],
  ['저장소 URL file 거부', { SUPABASE_URL: 'file:///etc/passwd' }, 'missing_store_url'],
  ['저장소 키 없음', { SUPABASE_SERVICE_ROLE_KEY: undefined }, 'missing_store_key'],
  ['member 한도 없음', { HSE_AI_LIMIT_MEMBER_DAILY: undefined }, 'member_missing_limit'],
  ['member 한도 0', { HSE_AI_LIMIT_MEMBER_DAILY: '0' }, 'member_limit_out_of_range'],
  ['member 한도 1001', { HSE_AI_LIMIT_MEMBER_DAILY: '1001' }, 'member_limit_out_of_range'],
  ['member 한도 문자열', { HSE_AI_LIMIT_MEMBER_DAILY: 'abc' }, 'member_invalid_limit'],
  ['member 한도 소수', { HSE_AI_LIMIT_MEMBER_DAILY: '2.5' }, 'member_invalid_limit'],
  ['member 한도 음수', { HSE_AI_LIMIT_MEMBER_DAILY: '-1' }, 'member_invalid_limit'],
  ['admin 한도 없음', { HSE_AI_LIMIT_ADMIN_DAILY: undefined }, 'admin_missing_limit'],
  ['admin 한도 2001', { HSE_AI_LIMIT_ADMIN_DAILY: '2001' }, 'admin_limit_out_of_range'],
  ['global 한도 없음', { HSE_AI_LIMIT_GLOBAL_DAILY: undefined }, 'global_missing_limit'],
  ['global 한도 100001', { HSE_AI_LIMIT_GLOBAL_DAILY: '100001' }, 'global_limit_out_of_range'],
  ['timeout 50 거부', { HSE_AI_LIMIT_TIMEOUT_MS: '50' }, 'invalid_timeout'],
  ['timeout 20000 거부', { HSE_AI_LIMIT_TIMEOUT_MS: '20000' }, 'invalid_timeout'],
  ['timeout 문자열 거부', { HSE_AI_LIMIT_TIMEOUT_MS: 'fast' }, 'invalid_timeout']
];
for (const [label, over, reason] of badConfigs) {
  limiterEnv(over);
  const cs = L.configStatus();
  check('설정 검증 — ' + label + ' → ' + reason, cs.enabled === true && cs.ok === false && cs.reason === reason, cs.reason);
  limiterEnv();
}
{
  const cfg = { memberLimit: 30, adminLimit: 200, globalLimit: 3000 };
  check('역할 한도 매핑 — member=30/admin=200/super_admin=200', L.limitForRole('member', cfg) === 30 && L.limitForRole('admin', cfg) === 200 && L.limitForRole('super_admin', cfg) === 200);
  check('역할 한도 매핑 — pending/빈 값/invalid → null', L.limitForRole('pending', cfg) === null && L.limitForRole('', cfg) === null && L.limitForRole('root', cfg) === null);
}

/* ================================================================ 2. 해시·시간대 */
section('2. 사용자 해시 · KST 날짜/자정 경계');
{
  const h1 = L.hashUser(U_MEMBER, HASH_SECRET);
  const h2 = L.hashUser(U_MEMBER, HASH_SECRET);
  const h3 = L.hashUser(U_MEMBER, HASH_SECRET + '-other');
  const h4 = L.hashUser(U_OTHER, HASH_SECRET);
  check('해시 안정적 — 같은 사용자·비밀 → 동일 값', h1 === h2);
  check('해시 형식 — 64 hex', /^[0-9a-f]{64}$/.test(h1));
  check('해시 — 다른 비밀로 다른 값', h1 !== h3);
  check('해시 — 다른 사용자 다른 값', h1 !== h4);
  check('해시에 원문 UUID 없음', !h1.includes(U_MEMBER) && !h1.includes('00000000'));
  check('KST 날짜 — 2026-12-20T14:59:59Z = 2026-12-20', L.kstDay(Date.parse('2026-12-20T14:59:59Z')) === '2026-12-20');
  check('KST 날짜 — 2026-12-20T15:00:00Z = 2026-12-21', L.kstDay(Date.parse('2026-12-20T15:00:00Z')) === '2026-12-21');
  check('KST 자정까지 — 23:59:00 KST → 60초', L.secToKstMidnight(Date.parse('2026-12-20T14:59:00Z')) === 60);
  check('KST 자정까지 — 00:00:00 KST → 86400초', L.secToKstMidnight(Date.parse('2026-12-20T15:00:00Z')) === 86400);
  check('KST 자정까지 — 00:00:05 KST → 86395초', L.secToKstMidnight(Date.parse('2026-12-20T15:00:05Z')) === 86395);
}

/* ================================================================ 3. 사용자·역할 한도 */
section('3. 사용자별 역할 한도 — IP·x-hse-session·클라이언트 role 우회 불가 · 429 + Retry-After');
limiterEnv(); resetStore();
{
  let allowed = 0, denied = 0, rtOk = true;
  let lastAi = 0;
  for (let i = 0; i < 31; i++) {
    const headers = Object.assign({}, authHeader(U_MEMBER), {
      'x-hse-session': 'session-spoof-' + String(i).padStart(4, '0'),
      'x-hse-role': i % 2 ? 'super_admin' : 'admin',
      'x-user-id': i % 3 ? U_OTHER : U_ADMIN
    });
    const r = await call('jsa-analyze', { headers, ip: nextIp(), stub: 'analyze' });
    if (i < 30) {
      if (r.status === 200 && r.body && r.body.ok === true && r.ai.length === 1) allowed++;
      else console.log('    [debug] request', i, r.status, r.body && r.body.error, 'ai=' + r.ai.length);
    } else {
      lastAi = r.ai.length;
      if (r.status === 429 && r.body && r.body.error === 'daily_limit' && Number(r.headers['retry-after']) > 0 && Number(r.headers['retry-after']) === r.body.retryAfterSec) denied++;
      rtOk = /^no-store$/i.test(String(r.headers['cache-control'] || ''));
    }
  }
  check('member 30건(IP·세션·role 헤더 매번 변경) → 30건 모두 허용', allowed === 30, 'allowed=' + allowed);
  check('31번째 → 429 daily_limit + Retry-After·retryAfterSec 일치 + no-store', denied === 1 && rtOk, 'denied=' + denied);
  check('거부 요청 — 외부 AI 0회', lastAi === 0, 'ai=' + lastAi);
  const st = stats();
  check('저장소 — 원자 예약 정확히 30건(초과 0)', st.claimsAllowed === 30 && st.claimsDenied === 1 && st.users.length === 1 && st.users[0].requests === 30, JSON.stringify(st.users));
  check('저장소 사용자 키 — 원문 UUID 아닌 HMAC 해시', st.users[0].user_hash === L.hashUser(U_MEMBER, HASH_SECRET) && st.users[0].user_hash !== U_MEMBER);
  check('저장소 등급 — 서버 판정 member 기준', st.users[0].role === 'member');
  const okBody = await call('jsa-analyze', { headers: authHeader(U_ADMIN), ip: nextIp(), stub: 'analyze' });
  check('다른 사용자(admin) — 별도 버킷으로 허용', okBody.status === 200 && okBody.body.ok === true);
}
resetStore();
{
  let n = 0;
  for (let i = 0; i < 35; i++) {
    const r = await call('jsa-analyze', { headers: authHeader(U_ADMIN), ip: nextIp(), stub: 'analyze' });
    if (r.status === 200 && r.body && r.body.ok === true) n++;
  }
  check('admin — 검증용 한도 200까지 별도 버킷(35건 모두 허용)', n === 35 && stats().users.length === 1 && stats().users[0].requests === 35 && stats().users[0].role === 'admin');
  const rs = await call('jsa-analyze', { headers: authHeader(U_SUPER), ip: nextIp(), stub: 'analyze' });
  check('super_admin — admin 한도 버킷으로 허용', rs.status === 200 && stats().users.length === 2);
}
limiterEnv({ HSE_AI_LIMIT_ADMIN_DAILY: '3' }); resetStore();
{
  let okCount = 0, denied = 0;
  for (let i = 0; i < 4; i++) {
    const r = await call('jsa-analyze', { headers: authHeader(U_ADMIN), ip: nextIp(), stub: 'analyze' });
    if (r.status === 200 && r.body.ok === true) okCount++;
    if (r.status === 429 && r.body.error === 'daily_limit') denied++;
  }
  check('설정값 변경(admin 일일 3) — 3건 허용 후 4번째 429', okCount === 3 && denied === 1);
}
limiterEnv(); resetStore();
{
  /* 4개 엔드포인트 모두 한 곳에서 예약·판정하고 기존 응답 계약 보존 */
  const r1 = await call('hse-agent', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'agent' });
  check('hse-agent — 허용 시 기존 응답 구조(ok/llm) 유지 + 공급자 호출', r1.status === 200 && r1.body.ok === true && r1.body.llm && r1.body.llm.provider === 'gemini' && r1.ai.length >= 1, 'provider=' + (r1.body.llm && r1.body.llm.provider));
  const r2 = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
  check('jsa-analyze — 기존 응답 계약(provider/result/usage) 유지', r2.status === 200 && r2.body.ok === true && r2.body.provider === 'gemini' && r2.body.result && r2.body.usage && r2.ai.length >= 1);
  const r3 = await call('jsa-upgrade', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'upgrade' });
  check('jsa-upgrade — 기존 응답 계약(result/usage) 유지', r3.status === 200 && r3.body.ok === true && r3.body.result && r3.body.usage && r3.ai.length >= 1, 'status=' + r3.status + ' err=' + (r3.body && r3.body.error));
  const r4 = await call('jsa-standard-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'standard' });
  check('jsa-standard-analyze — 기존 응답 계약(rules/headings) 유지', r4.status === 200 && r4.body.ok === true && r4.body.rules && r4.body.headings && r4.ai.length >= 1, 'status=' + r4.status + ' err=' + (r4.body && r4.body.error));
  const r5 = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), body: bodyFor('jsa-analyze-split'), apiRoute: 'jsa-analyze', stub: 'analyze' });
  check('jsa-analyze split — 한도 예약 후 정상 응답', r5.status === 200 && r5.body.ok === true && r5.body.mode === 'split' && r5.ai.length >= 1, 'status=' + r5.status + ' err=' + (r5.body && r5.body.error));
  const st = stats();
  check('4개 엔드포인트가 사용자 일일 버킷 1개를 공유(총 5건)', st.claimsAllowed === 5 && st.users.length === 1 && st.users[0].requests === 5, JSON.stringify(st.users));
  const before = claimsCount();
  const r6 = await call('jsa-analyze', { headers: authHeader(U_PENDING), ip: nextIp(), stub: 'analyze' });
  check('pending 등급 — 403 forbidden_role · 저장소 예약 0 · AI 0', r6.status === 403 && r6.body.error === 'forbidden_role' && claimsCount() === before && r6.ai.length === 0);
  const r7 = await call('hse-agent', { headers: authHeader(U_PENDING), ip: nextIp(), stub: 'agent' });
  check('pending 등급 hse-agent — 내장 검색만(예약 0 · AI 0)', r7.status === 200 && r7.body.llm.provider === 'builtin' && claimsCount() === before && r7.ai.length === 0);
}

/* 비정상 JWT/Origin/본문은 예약 전에 차단 */
resetStore();
{
  const rBadOrigin = await call('jsa-analyze', { headers: Object.assign({ origin: 'https://evil.example' }, authHeader(U_MEMBER)), ip: nextIp(), stub: 'analyze' });
  check('비정상 Origin → 403 · 저장소 예약 0 · AI 0', rBadOrigin.status === 403 && claimsCount() === 0 && rBadOrigin.ai.length === 0);
  const rBadJwt = await call('jsa-analyze', { headers: { authorization: 'Bearer ' + signJwt({ sub: U_MEMBER }, Math.floor(Date.now() / 1000) - 4000) }, ip: nextIp(), stub: 'analyze' });
  check('만료/비정상 JWT → 401 · 저장소 예약 0 · AI 0', rBadJwt.status === 401 && claimsCount() === 0 && rBadJwt.ai.length === 0);
  const rBadBody = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), body: { detailLevel: 'simple', meta: { taskName: 'x' }, photos: 'not-array' }, stub: 'analyze' });
  check('비정상 본문 → 400 · 저장소 예약 0 · AI 0', rBadBody.status === 400 && rBadBody.body.error === 'invalid_schema' && claimsCount() === 0 && rBadBody.ai.length === 0);
  const rSpoof = await call('jsa-analyze', { headers: { 'x-hse-role': 'super_admin', 'x-user-id': U_ADMIN, 'x-hse-session': 'spoof-session-1234' }, ip: nextIp(), stub: 'analyze' });
  check('클라이언트 role/user 헤더만 → 401 · 예약 0 · AI 0', rSpoof.status === 401 && claimsCount() === 0 && rSpoof.ai.length === 0);
}

/* ================================================================ 4. 익명 정책 */
section('4. 익명 정책 — 기본 비활성 유지 · 영속 한도 활성 시 익명 스위치 무력');
limiterEnv(); resetStore();
{
  const rPost = await call('hse-agent', { headers: {}, ip: nextIp(), stub: 'agent' });
  check('익명 POST — 200 내장 검색(ai_requires_login) · 예약 0 · AI 0', rPost.status === 200 && rPost.body.ok === true && rPost.body.llm.provider === 'builtin' && rPost.body.llm.reason === 'ai_requires_login' && claimsCount() === 0 && rPost.ai.length === 0);
  const rGet = await call('hse-agent', { headers: {}, method: 'GET', query: { q: '안전모 의무' }, ip: nextIp(), stub: 'agent' });
  check('익명 GET — 200 내장 검색 · 예약 0 · AI 0', rGet.status === 200 && rGet.body.llm.reason === 'ai_requires_login' && claimsCount() === 0 && rGet.ai.length === 0);
  for (const route of JSA_ROUTES) {
    const r = await call(route, { headers: {}, ip: nextIp(), stub: 'analyze' });
    check('익명 ' + route + ' — 401 auth_required · 예약 0 · AI 0', r.status === 401 && r.body.error === 'auth_required' && claimsCount() === 0 && r.ai.length === 0);
  }
  limiterEnv({ HSE_AGENT_ANON_AI: 'allow' }); resetStore();
  const rAnonAllow = await call('hse-agent', { headers: {}, ip: nextIp(), stub: 'agent' });
  check('영속 한도 활성 + HSE_AGENT_ANON_AI=allow → 여전히 익명 AI 불가(내장 검색 · 예약 0 · AI 0)', rAnonAllow.status === 200 && rAnonAllow.body.llm.provider === 'builtin' && rAnonAllow.body.llm.reason === 'ai_requires_login' && claimsCount() === 0 && rAnonAllow.ai.length === 0);
  disableLimiter(); resetStore();
  const rLegacy = await call('hse-agent', { headers: {}, ip: nextIp(), stub: 'agent' });
  check('영속 한도 비활성(기본) — 기존 익명 스위치 동작 보존(AI 호출)', rLegacy.status === 200 && rLegacy.body.llm.provider === 'gemini' && rLegacy.ai.length >= 1 && claimsCount() === 0);
}

/* ================================================================ 5. 저장소 장애·미설정 */
section('5. 저장소 실패·시간 초과·미설정 → fail-closed(공급자 호출 0) · 복구 후 정상');
limiterEnv(); resetStore();
{
  store.control({ mode: 'error500' });
  for (const route of JSA_ROUTES) {
    const r = await call(route, { headers: authHeader(U_MEMBER), ip: nextIp(), stub: route === 'jsa-analyze' ? 'analyze' : route === 'jsa-upgrade' ? 'upgrade' : 'standard' });
    check('저장소 500 — ' + route + ' → 503 ai_limit_unavailable · AI 0', r.status === 503 && r.body.error === 'ai_limit_unavailable' && r.ai.length === 0 && /no-store/i.test(r.headers['cache-control'] || ''), 'status=' + r.status);
  }
  const rSplit = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), body: bodyFor('jsa-analyze-split'), apiRoute: 'jsa-analyze', stub: 'analyze' });
  check('저장소 500 — jsa-analyze split → 503 · AI 0', rSplit.status === 503 && rSplit.body.error === 'ai_limit_unavailable' && rSplit.ai.length === 0);
  const rHse = await call('hse-agent', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'agent' });
  check('저장소 500 — hse-agent → 200 기존 형식 내장 검색 대체 · AI 0', rHse.status === 200 && rHse.body.ok === true && rHse.body.llm.provider === 'builtin' && rHse.body.llm.fallback === true && rHse.body.llm.reason === 'ai_limit_unavailable' && rHse.ai.length === 0, 'provider=' + (rHse.body.llm && rHse.body.llm.provider));
  check('저장소 500 — 예약 0건(저장소 상태 변화 없음)', stats().claims === 0);

  for (const mode of ['malformed', 'nonjson']) {
    store.control({ mode });
    const r = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
    check('저장소 응답 오류(' + mode + ') — 503 · AI 0', r.status === 503 && r.body.error === 'ai_limit_unavailable' && r.ai.length === 0);
  }
  store.control({ mode: 'normal' });

  /* 시간 초과 */
  limiterEnv({ HSE_AI_LIMIT_TIMEOUT_MS: '150' }); store.control({ mode: 'delay', delayMs: 600 });
  const t0 = Date.now();
  const rSlow = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
  const elapsed = Date.now() - t0;
  check('저장소 시간 초과 — 503 ai_limit_unavailable · AI 0 · 제한 시간 안에 반환', rSlow.status === 503 && rSlow.body.error === 'ai_limit_unavailable' && rSlow.ai.length === 0 && elapsed < 550, 'elapsed=' + elapsed);
  limiterEnv(); store.control({ mode: 'normal', delayMs: 0 });

  /* 잘못된 서비스 키 → 저장소 401 → 503 */
  limiterEnv({ SUPABASE_SERVICE_ROLE_KEY: 'sec05b-wrong-service-key' });
  const rKey = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
  check('저장소 인증 실패(키 불일치) — 503 · AI 0', rKey.status === 503 && rKey.body.error === 'ai_limit_unavailable' && rKey.ai.length === 0);

  /* 미설정(스위치 on + 설정 누락) */
  limiterEnv({ HSE_AI_LIMIT_HASH_SECRET: undefined });
  const rUnset = await call('jsa-upgrade', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'upgrade' });
  check('미설정(비밀 없음) — jsa-upgrade → 503 · AI 0', rUnset.status === 503 && rUnset.body.error === 'ai_limit_unavailable' && rUnset.ai.length === 0);
  const rUnsetHse = await call('hse-agent', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'agent' });
  check('미설정(비밀 없음) — hse-agent → 200 내장 검색 대체 · AI 0', rUnsetHse.status === 200 && rUnsetHse.body.llm.provider === 'builtin' && rUnsetHse.body.llm.reason === 'ai_limit_unavailable' && rUnsetHse.ai.length === 0);
  limiterEnv({ HSE_AI_LIMIT_MEMBER_DAILY: '0' });
  const rBadLimit = await call('jsa-standard-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'standard' });
  check('미설정(잘못된 한도 설정 0) — jsa-standard → 503 · AI 0', rBadLimit.status === 503 && rBadLimit.body.error === 'ai_limit_unavailable' && rBadLimit.ai.length === 0);

  /* 복구 후 정상 */
  limiterEnv();
  const rOk = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
  check('복구 후 — jsa-analyze 200 ok · AI 호출 · 예약 1', rOk.status === 200 && rOk.body.ok === true && rOk.ai.length >= 1 && stats().claimsAllowed === 1);
  const rOkHse = await call('hse-agent', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'agent' });
  check('복구 후 — hse-agent 200 AI 응답(gemini) · 예약 누적 2', rOkHse.status === 200 && rOkHse.body.llm.provider === 'gemini' && rOkHse.ai.length >= 1 && stats().users[0].requests === 2);
}

/* ================================================================ 6. 일 전환·전역 한도 */
section('6. 한국 시간 일 전환 리셋 · Retry-After · 전역 일일 한도');
limiterEnv({ HSE_AI_LIMIT_MEMBER_DAILY: '1' }); resetStore();
{
  const at2359 = Date.parse('2026-12-20T14:59:00Z'); /* 2026-12-20 23:59:00 KST */
  const at0000 = Date.parse('2026-12-20T15:00:05Z'); /* 2026-12-21 00:00:05 KST */
  try {
    Date.now = () => at2359;
    const tok1 = signJwt({ sub: U_MEMBER }, Math.floor(at2359 / 1000));
    const r1 = await call('jsa-analyze', { headers: authHeader(U_MEMBER, {}, Math.floor(at2359 / 1000)), ip: nextIp(), stub: 'analyze' });
    check('23:59 KST 첫 요청 — 200 허용', r1.status === 200 && r1.body.ok === true, 'status=' + r1.status + ' err=' + (r1.body && r1.body.error));
    const r2 = await call('jsa-analyze', { headers: authHeader(U_MEMBER, {}, Math.floor(at2359 / 1000)), ip: nextIp(), stub: 'analyze' });
    check('23:59 KST 두 번째 — 429 daily_limit · Retry-After 60초', r2.status === 429 && r2.body.error === 'daily_limit' && r2.headers['retry-after'] === '60' && r2.body.retryAfterSec === 60, 'rt=' + r2.headers['retry-after']);
    check('23:59 KST 거부 — AI 0', r2.ai.length === 0);
    Date.now = () => at0000;
    const r3 = await call('jsa-analyze', { headers: authHeader(U_MEMBER, {}, Math.floor(at0000 / 1000)), ip: nextIp(), stub: 'analyze' });
    check('00:00:05 KST(다음 날) — 새 구간으로 200 허용', r3.status === 200 && r3.body.ok === true, 'status=' + r3.status + ' err=' + (r3.body && r3.body.error));
    const st = stats();
    const days = st.users.map((u) => u.day).sort();
    check('저장소 — KST 날짜별 행 2개(2026-12-20, 2026-12-21) 각 1건', days.length === 2 && days[0] === '2026-12-20' && days[1] === '2026-12-21' && st.users.every((u) => u.requests === 1), JSON.stringify(days));
    check('전역 카운터도 날짜별로 분리', st.globals.length === 2);
  } finally {
    Date.now = REAL_NOW;
  }
}
limiterEnv({ HSE_AI_LIMIT_MEMBER_DAILY: '30', HSE_AI_LIMIT_ADMIN_DAILY: '200', HSE_AI_LIMIT_GLOBAL_DAILY: '35' }); resetStore();
{
  let okA = 0, okB = 0, deniedGlobal = 0, overAi = 0, rtOk = false;
  for (let i = 0; i < 30; i++) {
    const r = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
    if (r.status === 200 && r.body.ok === true) okA++;
  }
  for (let i = 0; i < 6; i++) {
    const r = await call('jsa-analyze', { headers: authHeader(U_ADMIN), ip: nextIp(), stub: 'analyze' });
    if (r.status === 200 && r.body.ok === true) okB++;
    else if (r.status === 429 && r.body.error === 'global_daily_cap') {
      deniedGlobal++; overAi += r.ai.length;
      rtOk = Number(r.headers['retry-after']) > 0 && Number(r.headers['retry-after']) === r.body.retryAfterSec;
    }
  }
  const rMemberOver = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
  const st = stats();
  check('전역 한도 35 — member 30건 + admin 5건만 허용(초과 0)', okA === 30 && okB === 5 && st.claimsAllowed === 35 && st.maxGlobalSeen === 35, 'okA=' + okA + ' okB=' + okB + ' max=' + st.maxGlobalSeen);
  check('전역 초과 admin 6번째 → 429 global_daily_cap + Retry-After · AI 0', deniedGlobal === 1 && rtOk && overAi === 0);
  check('전역 초과 후 member → 429 global_daily_cap · AI 0', rMemberOver.status === 429 && rMemberOver.body.error === 'global_daily_cap' && rMemberOver.ai.length === 0);
  check('전역 카운터 저장소 값 35 고정', st.globals[0].requests === 35);
}

/* ================================================================ 7. 독립 worker 동시성 */
section('7. 독립 worker 프로세스 2개 이상 동시 요청(공유 합성 저장소) — 상한 초과 0');
const WORKER_PATH = path.join(ROOT, 'tests/helpers/sec05b-worker.cjs');
function spawnWorker(envOverrides) {
  return new Promise((resolve, reject) => {
    const child = fork(WORKER_PATH, [], {
      env: Object.assign({}, process.env, BASE_ENV, envOverrides, { SEC05B_STORE_URL: storeUrl }),
      stdio: ['ignore', 'ignore', 'ignore', 'ipc']
    });
    let ready = false;
    let seq = 0;
    const pending = new Map();
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) { /* ignore */ } reject(new Error('worker boot timeout')); }, 15000);
    child.on('message', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'boot') {
        child.send({ type: 'init', roleMap: ROLE_BY_SUB });
      } else if (msg.type === 'ready' && !ready) {
        ready = true;
        clearTimeout(timer);
        resolve({
          pid: child.pid,
          run: (task) => new Promise((res, rej) => {
            const id = ++seq;
            const t = setTimeout(() => { pending.delete(id); rej(new Error('worker task timeout')); }, 30000);
            pending.set(id, { res, rej, t });
            child.send(Object.assign({ type: 'task', id }, task));
          }),
          close: () => new Promise((r) => { child.once('exit', () => r()); try { child.kill('SIGTERM'); } catch (e) { r(); } })
        });
      } else if (msg.type === 'result') {
        const p = pending.get(msg.id);
        if (p) { clearTimeout(p.t); pending.delete(msg.id); p.res(msg); }
      }
    });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
  });
}
function workerRequests(count, sub, startIdx) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const n = startIdx + i;
    out.push({
      tag: 'r' + n,
      route: 'jsa-analyze',
      ip: '198.51.' + (100 + (n % 50)) + '.' + (1 + (n % 200)),
      headers: Object.assign({}, authHeader(sub), {
        'x-hse-session': 'w-session-' + String(n).padStart(4, '0'),
        'x-hse-role': n % 2 ? 'super_admin' : 'admin',
        'x-user-id': n % 3 ? U_OTHER : U_ADMIN
      }),
      body: JSON.parse(JSON.stringify(MIN_BODY['jsa-analyze']))
    });
  }
  return out;
}
limiterEnv(); resetStore();
let w1, w2;
try {
  w1 = await spawnWorker({});
  w2 = await spawnWorker({});
  check('독립 worker 2개 생성 — 서로 다른 PID(부모와도 다름)', w1.pid !== w2.pid && w1.pid !== process.pid && w2.pid !== process.pid, 'pids=' + w1.pid + ',' + w2.pid);
  await store.control({ mode: 'normal', txDelayMs: 5 });
  const reqA = workerRequests(20, U_MEMBER, 0);
  const reqB = workerRequests(20, U_MEMBER, 20);
  const [resA, resB] = await Promise.all([
    w1.run({ stub: 'analyze', requests: reqA }),
    w2.run({ stub: 'analyze', requests: reqB })
  ]);
  const all = resA.results.concat(resB.results);
  const okN = all.filter((x) => x.status === 200 && x.body && x.body.ok === true).length;
  const denied = all.filter((x) => x.status === 429 && x.body && x.body.error === 'daily_limit');
  const rtAll = denied.every((x) => Number(x.headers['retry-after']) > 0 && Number(x.headers['retry-after']) === x.body.retryAfterSec);
  const providerN = resA.providerCalls.length + resB.providerCalls.length;
  const st = stats();
  check('동시 40요청(worker 2개×20) member 한도 30 — 허용 정확히 30', okN === 30, 'ok=' + okN);
  check('초과 10건 → 429 daily_limit + Retry-After', denied.length === 10 && rtAll, 'denied=' + denied.length);
  check('공급자 호출 정확히 30(차단 시 0 포함)', providerN === 30, 'provider=' + providerN);
  check('저장소 — 예약 30·거부 10·사용자 버킷 1개(IP·세션·role 헤더 변경에도 동일 키)', st.claimsAllowed === 30 && st.claimsDenied === 10 && st.users.length === 1 && st.users[0].requests === 30 && st.users[0].user_hash === L.hashUser(U_MEMBER, HASH_SECRET), JSON.stringify(st.users));
  check('저장소 트랜잭션 직렬화 — 전역 카운터 최댓값 30(상한 초과 0)', st.maxGlobalSeen === 30);
  check('작업 중 오류 없음', all.every((x) => !x.thrown));

  /* 전역 한도 동시성: 독립 worker 2개, 서로 다른 사용자 8+8, 전역 한도 10 */
  await w1.close(); await w2.close(); w1 = null; w2 = null;
  limiterEnv({ HSE_AI_LIMIT_GLOBAL_DAILY: '10', HSE_AI_LIMIT_MEMBER_DAILY: '30', HSE_AI_LIMIT_ADMIN_DAILY: '200' }); resetStore();
  const w3 = await spawnWorker({ HSE_AI_LIMIT_GLOBAL_DAILY: '10' });
  const w4 = await spawnWorker({ HSE_AI_LIMIT_GLOBAL_DAILY: '10' });
  try {
    await store.control({ mode: 'normal', txDelayMs: 5 });
    const a = workerRequests(8, U_MEMBER, 100);
    const b = workerRequests(8, U_ADMIN, 200);
    const [ra, rb] = await Promise.all([
      w3.run({ stub: 'analyze', requests: a }),
      w4.run({ stub: 'analyze', requests: b })
    ]);
    const all2 = ra.results.concat(rb.results);
    const ok2 = all2.filter((x) => x.status === 200 && x.body.ok === true).length;
    const gl2 = all2.filter((x) => x.status === 429 && x.body && x.body.error === 'global_daily_cap').length;
    const prov2 = ra.providerCalls.length + rb.providerCalls.length;
    const st2 = stats();
    check('전역 한도 10 동시 요청(worker 2개·서로 다른 사용자) — 허용 정확히 10 · 초과 6 → global_daily_cap', ok2 === 10 && gl2 === 6, 'ok=' + ok2 + ' denied=' + gl2);
    check('전역 초과 동시성 — 공급자 호출 정확히 10 · 저장소 전역 최댓값 10', prov2 === 10 && st2.maxGlobalSeen === 10 && st2.globals[0].requests === 10, 'provider=' + prov2 + ' max=' + st2.maxGlobalSeen);
    check('전역 거부 응답 — Retry-After 포함', all2.filter((x) => x.status === 429).every((x) => Number(x.headers['retry-after']) > 0));
  } finally {
    await w3.close(); await w4.close();
  }
} finally {
  if (w1) await w1.close();
  if (w2) await w2.close();
}

/* ================================================================ 8. 재시도·중복 카운트 */
section('8. 재시도·헤지드 사용량 차이 · 중복 카운트 방지 범위');
limiterEnv({ HSE_AI_LIMIT_MEMBER_DAILY: '5' }); resetStore();
{
  const r = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'gemini-fail' });
  const st = stats();
  check('요청 1건에서 공급자 재시도(Gemini 실패→Groq 성공) — 공급자 호출 2회 이상', r.status === 200 && r.body.ok === true && r.ai.length >= 2, 'ai=' + r.ai.map((x) => x.cls).join(','));
  check('요청 단위 예약 — 저장소 사용자 카운터는 정확히 1(중복 카운트 없음)', st.claims === 1 && st.users.length === 1 && st.users[0].requests === 1, JSON.stringify(st.users));
  const rFail = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'fail' });
  check('공급자 모두 실패해도 예약 1건만 소모(환불 없음 — 보수적 예약)', rFail.status === 200 && rFail.body.ok === false && stats().users[0].requests === 2);
  limiterEnv(); resetStore();
  const rSel = await call('hse-agent', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'agent' });
  check('hse-agent 정상 1건 — 예약 1', rSel.status === 200 && claimsCount() === 1);
}
limiterEnv({ HSE_AI_LIMIT_MEMBER_DAILY: '1' }); resetStore();
{
  const r1 = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
  const r2 = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
  const r3 = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
  const st = stats();
  check('한도 1 — 첫 요청 허용 후 재시도 2회 모두 429', r1.status === 200 && r2.status === 429 && r3.status === 429);
  check('거부된 재시도는 한도를 추가 소모하지 않음(사용자 카운터 1 유지 · 허용 1건)', st.users[0].requests === 1 && st.claimsAllowed === 1 && st.claimsDenied === 2);
  check('거부 재시도 — 공급자 호출 0', r2.ai.length === 0 && r3.ai.length === 0);
}

/* ================================================================ 9. 개인정보 최소화·로그 */
section('9. 개인정보 최소화 — 원문 UUID·IP·질문·키 저장/로그 0 · _ratelimit 공통 마스킹');
limiterEnv(); resetStore();
{
  const secretQuestion = '합성질문-민감문구-마커 010-9876-5432';
  const warns = [];
  const origWarn = console.warn;
  console.warn = (...a) => { warns.push(a.map((x) => String(x)).join(' ')); };
  let r1, r2, r3, r4, r5, r6;
  try {
    r1 = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: '203.0.113.77', stub: 'analyze' });
    r2 = await call('hse-agent', { headers: authHeader(U_MEMBER), ip: '203.0.113.78', body: { question: secretQuestion }, stub: 'agent' });
    /* Origin 거부 로그 + 비정상 전달 헤더(개인정보 모사) */
    r3 = await call('jsa-analyze', {
      headers: Object.assign({ origin: 'https://evil.example', 'x-forwarded-for': 'synthetic-secret:marker:010-1234-5678' }, authHeader(U_MEMBER)),
      ip: 'synthetic-secret:marker:010-1234-5678', stub: 'analyze'
    });
    /* 저장소 장애 로그 */
    store.control({ mode: 'error500' });
    r4 = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: '203.0.113.79', stub: 'analyze' });
    store.control({ mode: 'normal' });
    /* 관리자 인증 실패 로그 — _ratelimit.authFailure (공통 마스킹) */
    limiterEnv({ AI_HEALTH_KEY: 'sec05b-test-admin-key' });
    const reqAdmin = mkReq('ai-health', {
      apiRoute: 'ai-health', method: 'POST',
      ip: 'synthetic-secret:marker:010-1234-5678',
      headers: { 'x-forwarded-for': 'synthetic-secret:marker:010-1234-5678', 'x-ai-health-key': 'wrong-admin-key-not-real' },
      body: {}
    });
    const resAdmin = mkRes();
    await health(reqAdmin, resAdmin);
    r5 = { status: resAdmin.statusCode, headers: resAdmin.headers, body: resAdmin.body };
    /* 관리자 인증 실패 로그 — 정상 IPv4는 앞 2옥텟만 */
    const reqAdmin2 = mkReq('ai-health', {
      apiRoute: 'ai-health', method: 'POST', ip: '203.0.113.44',
      headers: { 'x-forwarded-for': '203.0.113.44', 'x-ai-health-key': 'wrong-admin-key-not-real' },
      body: {}
    });
    const resAdmin2 = mkRes();
    await health(reqAdmin2, resAdmin2);
    r6 = { status: resAdmin2.statusCode };
  } finally {
    console.warn = origWarn;
  }
  check('정상 허용 2건 — 200', r1.status === 200 && r2.status === 200);
  check('Origin 거부 — 403 · AI 0', r3.status === 403 && r3.ai.length === 0);
  check('저장소 장애 — 503 · AI 0', r4.status === 503 && r4.ai.length === 0);
  check('관리자 인증 실패 — 401', r5.status === 401 && r6.status === 401);
  const allWarns = warns.join('\n');
  check('로그에 비정상 헤더 원문·개인정보 모사 문자열 없음', !allWarns.includes('synthetic-secret') && !allWarns.includes('010-1234-5678') && !allWarns.includes('010-9876-5432'));
  check('로그에 원문 IPv4 없음(마스킹 203.0.x.x)', !allWarns.includes('203.0.113.77') && !allWarns.includes('203.0.113.78') && !allWarns.includes('203.0.113.79') && !allWarns.includes('203.0.113.44') && allWarns.includes('203.0.x.x'));
  check('로그에 비정상 헤더 → ip:"invalid" 고정', allWarns.includes('"ip":"invalid"'));
  check('로그에 원문 UUID 없음', !allWarns.includes(U_MEMBER) && !allWarns.includes(U_ADMIN));
  check('로그에 질문 원문 없음', !allWarns.includes('합성질문-민감문구'));
  check('로그에 토큰·서비스 키·관리자 키 없음', !allWarns.includes(GuardAuth.SECRET) && !allWarns.includes(STORE_KEY) && !allWarns.includes('wrong-admin-key-not-real') && !allWarns.includes('Bearer '));
  check('로그에 한도 저장소 실패 사유 코드 기록(route/reason만)', allWarns.includes('[security] ai limit unavailable') && allWarns.includes('store_status'));
  check('관리자 인증 실패 로그가 공통 마스킹 사용', allWarns.includes('[security] admin auth failed') && /"ip":"203\.0\.x\.x"/.test(allWarns));
  const stJson = JSON.stringify(stats());
  check('저장소 기록 — 원문 UUID 없음', !stJson.includes(U_MEMBER) && !stJson.includes(U_ADMIN) && !stJson.includes(U_OTHER));
  check('저장소 기록 — IP·전달 헤더·질문·키 원문 없음', !stJson.includes('203.0.113') && !stJson.includes('x-forwarded-for') && !stJson.includes('합성질문') && !stJson.includes('sec05b-test-gemini-key') && !stJson.includes('sec05b-test-groq-key') && !stJson.includes('sec05b-test-openrouter-key') && !stJson.includes('Bearer'));
  check('저장소 사용자 키 형식 — 64 hex HMAC만', stats().users.every((u) => /^[0-9a-f]{64}$/.test(u.user_hash)));
  check('저장소 로그 항목 키 — day/user_hash/role/allowed/reason만', stats().log.every((x) => Object.keys(x).sort().join(',') === 'allowed,day,reason,role,user_hash'));
  check('저장소 응답·로그에 서비스 키 없음', !JSON.stringify(stats()).includes(STORE_KEY));
}

/* ------------------------------ 정리 ------------------------------ */
applyEnv({ AI_HEALTH_KEY: undefined });
await store.close();

console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
if (failed) console.log('실패 목록:\n - ' + failures.join('\n - '));
console.log('==============================================');
process.exit(failed ? 1 : 0);
