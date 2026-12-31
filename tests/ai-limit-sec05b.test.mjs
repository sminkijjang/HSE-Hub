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
 *   10) 저장소 응답 계약 엄격 검증(필드·엄격 정수·한도 일치·global_count >= user_count 불변식)
 *   11) 스위치 미설정·오타·오프라인 우회 운영 거부
 *   12) SQL 정적 검증 + TTL 경계 모의 · 13) redirect/크기 상한/원문 로그 금지
 *   14) 테스트 격리 — 합성 저장소 reset() epoch 가드 · pending/drain 배리어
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
  GEMINI_MODEL: 'gemini-3.6-flash',
  GROQ_MODEL: 'openai/gpt-oss-120b',
  OPENROUTER_MODEL: 'nvidia/nemotron-3.5-super-vl:free',
  /* R2 무료 모델 허용 목록 — worker 자식 프로세스도 승인된 무료 모델 ID 로 적재한다 */
  JSA_MODEL: 'gemini-3.6-flash',
  JSA_GROQ_MODEL: 'qwen/qwen3.8-27b',
  JSA_OPENROUTER_MODEL: 'nvidia/nemotron-3.5-super-vl:free',
  JSA_STD_MODEL: 'gemini-3.6-flash',
  JSA_HEDGE_MS: '0',
  AI_GLOBAL_DAILY_CAP: '100000',
  HSE_AGENT_DAILY_CAP: '100000',
  HSE_AGENT_BASE: 'http://127.0.0.1:9',
  VERCEL: undefined,
  VERCEL_ENV: undefined,
  NODE_ENV: undefined,
  CF_PAGES: undefined,
  NETLIFY: undefined,
  AWS_LAMBDA_FUNCTION_NAME: undefined
};
function applyEnv(obj) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
function limiterEnv(overrides = {}) { applyEnv(Object.assign({}, BASE_ENV, overrides)); }
function disableLimiter() { applyEnv({ HSE_AI_PERSISTENT_LIMIT: undefined }); }
function legacyBypassEnv(extra = {}) { limiterEnv(Object.assign({ HSE_AI_PERSISTENT_LIMIT: 'offline-test-only' }, extra)); }
const REAL_NOW = Date.now;

/* ------------------------------ 공급자 fetch 스텁 ------------------------------ */
const realFetch = global.fetch;
let fetchLog = [];
let stubMode = 'analyze';
let storeFetchHook = null;   /* 저장소 응답 계약 시험용 합성 fetch (실제 네트워크 아님) */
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
  if (u.indexOf(storeUrl) === 0) return storeFetchHook ? storeFetchHook(url, opts) : realFetch(url, opts);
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
section('0. 정적 확인 · 기본 fail-closed(미설정=외부 AI 차단) · 오프라인 테스트 우회 · 공통 마스킹 연결');
{
  const limitSrc = fs.readFileSync(path.join(ROOT, 'api/_limit.js'), 'utf8');
  check('api/_limit.js — 원자 RPC 경로 hse_ai_limit_claim', /hse_ai_limit_claim/.test(limitSrc));
  check('api/_limit.js — UUID HMAC-SHA256 해시(원문 UUID 저장·전송 없음)', /createHmac\('sha256'/.test(limitSrc) && /p_user_hash/.test(limitSrc));
  check('api/_limit.js — 서버 판정 등급만 한도 매핑(member/admin/super_admin)', /r === 'member'/.test(limitSrc) && /r === 'admin' \|\| r === 'super_admin'/.test(limitSrc));
  check("api/_limit.js — 저장소 fetch redirect:'error' + 응답 크기 상한", /redirect:\s*'error'/.test(limitSrc) && /MAX_RESPONSE_BYTES/.test(limitSrc) && /store_oversize/.test(limitSrc));
  check('api/_limit.js — 응답 계약 필드 7개·정확히 1행 배열·엄격 정수 검증', /data\.length !== 1/.test(limitSrc) && /Number\.isSafeInteger/.test(limitSrc) && /ROW_KEYS/.test(limitSrc));
  check("api/_limit.js — 오프라인 테스트 전용 모드 상수·운영 환경 거부", /FLAG_OFFLINE_TEST\s*=\s*'offline-test-only'/.test(limitSrc) && /VERCEL/.test(limitSrc) && /VERCEL_ENV/.test(limitSrc) && /NODE_ENV/.test(limitSrc) && /bypass_refused/.test(limitSrc));
  check('api/_limit.js — 시각 인자(p_now) 미전송 계약', !/p_now\s*:/.test(limitSrc) && !/Date\.now\(\)\.toISOString/.test(limitSrc));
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
  check('기본 fail-closed(스위치 미설정) — jsa-analyze 503 ai_limit_unavailable', r.status === 503 && r.body && r.body.error === 'ai_limit_unavailable' && /no-store/i.test(r.headers['cache-control'] || ''), 'status=' + r.status);
  check('기본 fail-closed — 저장소 호출 0 · 공급자 호출 0', claimsCount() === 0 && r.ai.length === 0, 'ai=' + r.ai.length);
  const rHse = await call('hse-agent', { headers: authHeader(U_MEMBER), stub: 'agent' });
  check('기본 fail-closed — hse-agent 200 내장 검색 대체(ai_limit_unavailable) · 공급자 0', rHse.status === 200 && rHse.body.ok === true && rHse.body.llm.provider === 'builtin' && rHse.body.llm.reason === 'ai_limit_unavailable' && rHse.ai.length === 0, 'provider=' + (rHse.body.llm && rHse.body.llm.provider));
  const rAnon = await call('hse-agent', { headers: {}, stub: 'agent' });
  check('기본 fail-closed — 익명 hse-agent 내장 검색 · 공급자 0', rAnon.status === 200 && rAnon.body.llm.provider === 'builtin' && rAnon.ai.length === 0);

  /* 명시적으로 지정된 오프라인 테스트 전용 모드만 기존 동작 호환 */
  legacyBypassEnv(); resetStore();
  const rB = await call('jsa-analyze', { headers: authHeader(U_MEMBER), stub: 'analyze' });
  check('오프라인 테스트 전용 우회(offline-test-only) — 기존처럼 200 허용 · 저장소 호출 0 · 공급자 정상', rB.status === 200 && rB.body && rB.body.ok === true && claimsCount() === 0 && rB.ai.length >= 1, 'status=' + rB.status);
  limiterEnv();
}

/* ================================================================ 1. 설정 검증 */
section('1. 환경 설정·상한 검증 (30/200/3000 은 검증용 설정값)');
limiterEnv({ HSE_AI_PERSISTENT_LIMIT: undefined });
{
  const cs0 = L.configStatus();
  check('스위치 미설정 — configStatus fail-closed(enabled=false, ok=false, reason=flag_not_enabled)', cs0.enabled === false && cs0.ok === false && cs0.failClosed === true && cs0.reason === 'flag_not_enabled', JSON.stringify(cs0));
  for (const bad of ['onn', 'off', 'false', 'ONN', 'yes']) {
    limiterEnv({ HSE_AI_PERSISTENT_LIMIT: bad });
    const csb = L.configStatus();
    check("스위치 오타/비활성 값 '" + bad + "' — fail-closed(flag_invalid_fail_closed)", csb.enabled === false && csb.ok === false && csb.failClosed === true && csb.reason === 'flag_invalid_fail_closed', JSON.stringify(csb));
  }
  limiterEnv({ HSE_AI_PERSISTENT_LIMIT: 'offline-test-only' });
  const csBy = L.configStatus();
  check('오프라인 테스트 전용 모드(비운영) — enabled=false, ok=true, mode=offline_test', csBy.enabled === false && csBy.ok === true && csBy.mode === 'offline_test' && csBy.failClosed === false && csBy.reason === 'offline_test_bypass');
  for (const [label, over] of [['VERCEL=1', { VERCEL: '1' }], ['VERCEL_ENV=preview', { VERCEL_ENV: 'preview' }], ['NODE_ENV=production', { NODE_ENV: 'production' }], ['CF_PAGES=1', { CF_PAGES: '1' }], ['NETLIFY=true', { NETLIFY: 'true' }], ['AWS_LAMBDA_FUNCTION_NAME=fn', { AWS_LAMBDA_FUNCTION_NAME: 'fn' }]]) {
    limiterEnv(Object.assign({ HSE_AI_PERSISTENT_LIMIT: 'offline-test-only' }, over));
    const csx = L.configStatus();
    check('오프라인 우회 거부 — ' + label + ' → bypass_refused_in_runtime(fail-closed)', csx.enabled === false && csx.ok === false && csx.failClosed === true && csx.reason === 'bypass_refused_in_runtime' && L.modeOf() === 'bypass_refused', JSON.stringify(csx));
  }
}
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
section('4. 익명 정책 — 기본 fail-closed · 영속 한도 활성 시 익명 스위치 무력');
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
  limiterEnv({ HSE_AI_PERSISTENT_LIMIT: undefined, HSE_AGENT_ANON_AI: 'allow' }); resetStore();
  const rFailAnon = await call('hse-agent', { headers: {}, ip: nextIp(), stub: 'agent' });
  check('fail-closed(미설정) + HSE_AGENT_ANON_AI=allow → 여전히 익명 AI 0(내장 검색)', rFailAnon.status === 200 && rFailAnon.body.llm.provider === 'builtin' && rFailAnon.ai.length === 0 && claimsCount() === 0);
  legacyBypassEnv({ HSE_AGENT_ANON_AI: 'allow' }); resetStore();
  const rLegacy = await call('hse-agent', { headers: {}, ip: nextIp(), stub: 'agent' });
  check('오프라인 테스트 전용 우회 — 기존 익명 스위치 동작 보존(AI 호출)', rLegacy.status === 200 && rLegacy.body.llm.provider === 'gemini' && rLegacy.ai.length >= 1 && claimsCount() === 0);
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

  /* 시간 초과
     클라이언트(150ms)는 포기하지만 저장소(서버) 핸들러는 600ms 뒤 늦게 처리를 마친다.
     운영에서도 같은 성질이다: 타임아웃 응답(503) 뒤 저장소 예약이 늦게 확정되면 그 요청은 한도를
     보수적으로 1건 소모할 수 있다(환불·취소 없음). 다만 그 늦은 요청이 다음 테스트의 버킷·상태로
     누출되면 안 되므로, 테스트에서는 reset() 의 epoch 가드(이전 epoch 요청 무효화) + drain()
     배리어(pending 핸들러 완료 대기, 임의 sleep 아님)로 완전 격리한다. */
  limiterEnv({ HSE_AI_LIMIT_TIMEOUT_MS: '150' }); await store.control({ mode: 'delay', delayMs: 600 });
  const t0 = Date.now();
  const rSlow = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
  const elapsed = Date.now() - t0;
  check('저장소 시간 초과 — 503 ai_limit_unavailable · AI 0 · 제한 시간 안에 반환', rSlow.status === 503 && rSlow.body.error === 'ai_limit_unavailable' && rSlow.ai.length === 0 && elapsed < 550, 'elapsed=' + elapsed);
  check('시간 초과 직후 — 저장소 지연 핸들러가 아직 진행 중(pending >= 1)', store.stats().pending >= 1, 'pending=' + store.stats().pending);
  limiterEnv(); await store.control({ mode: 'normal', delayMs: 0 });
  resetStore();                     /* epoch +1 — 이전 epoch 의 늦은 요청은 상태를 바꿀 수 없다 */
  await store.drain();              /* 그 핸들러가 실제로 끝날 때까지 기다린다 */
  const stDrained = stats();
  check('reset+epoch 가드 — 지연 요청이 끝난 뒤에도 저장소 상태 오염 0(claims 0 · users 0 · pending 0)', stDrained.claims === 0 && stDrained.claimsAllowed === 0 && stDrained.claimsDenied === 0 && stDrained.users.length === 0 && stDrained.globals.length === 0 && stDrained.pending === 0, JSON.stringify({ claims: stDrained.claims, users: stDrained.users.length, pending: stDrained.pending }));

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
    Date.now = () => at2359;                       /* JWT 유효시간 등 클라이언트 시계 */
    await store.control({ nowMs: at2359 });        /* 테스트 전용 저장소(DB 서버) 시각 주입 — RPC 는 시각 인자를 받지 않는다 */
    const r1 = await call('jsa-analyze', { headers: authHeader(U_MEMBER, {}, Math.floor(at2359 / 1000)), ip: nextIp(), stub: 'analyze' });
    check('23:59 KST 첫 요청 — 200 허용', r1.status === 200 && r1.body.ok === true, 'status=' + r1.status + ' err=' + (r1.body && r1.body.error));
    const r2 = await call('jsa-analyze', { headers: authHeader(U_MEMBER, {}, Math.floor(at2359 / 1000)), ip: nextIp(), stub: 'analyze' });
    check('23:59 KST 두 번째 — 429 daily_limit · Retry-After 60초', r2.status === 429 && r2.body.error === 'daily_limit' && r2.headers['retry-after'] === '60' && r2.body.retryAfterSec === 60, 'rt=' + r2.headers['retry-after']);
    check('23:59 KST 거부 — AI 0', r2.ai.length === 0);
    Date.now = () => at0000;
    await store.control({ nowMs: at0000 });
    const r3 = await call('jsa-analyze', { headers: authHeader(U_MEMBER, {}, Math.floor(at0000 / 1000)), ip: nextIp(), stub: 'analyze' });
    check('00:00:05 KST(다음 날) — 새 구간으로 200 허용', r3.status === 200 && r3.body.ok === true, 'status=' + r3.status + ' err=' + (r3.body && r3.body.error));
    const st = stats();
    const days = st.users.map((u) => u.day).sort();
    check('저장소 — KST 날짜별 행 2개(2026-12-20, 2026-12-21) 각 1건', days.length === 2 && days[0] === '2026-12-20' && days[1] === '2026-12-21' && st.users.every((u) => u.requests === 1), JSON.stringify(days));
    check('전역 카운터도 날짜별로 분리', st.globals.length === 2);
  } finally {
    Date.now = REAL_NOW;
    await store.control({ nowMs: null });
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
  let r1, r2, rClean, r3, r4, r5, r6;
  let r2ReserveDelta = null, rCleanReserveDelta = null;
  try {
    r1 = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: '203.0.113.77', stub: 'analyze' });
    /* 합성 전화번호(PII) 질문 — SEC06 개인정보 검사가 limiter 전에 422로 차단(부정 케이스) */
    const claimsBeforeR2 = claimsCount();
    r2 = await call('hse-agent', { headers: authHeader(U_MEMBER), ip: '203.0.113.78', body: { question: secretQuestion }, stub: 'agent' });
    r2ReserveDelta = claimsCount() - claimsBeforeR2;
    /* 개인정보가 없는 깨끗한 정상 인증 질문 — 200 · 예약 1 (긍정 케이스) */
    const claimsBeforeClean = claimsCount();
    rClean = await call('hse-agent', { headers: authHeader(U_MEMBER), ip: '203.0.113.80', body: { question: '안전모 착용 의무 알려줘' }, stub: 'agent' });
    rCleanReserveDelta = claimsCount() - claimsBeforeClean;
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
  check('정상 허용 2건 — 200', r1.status === 200 && rClean.status === 200);
  check('합성 전화번호(PII) 질문 — 422 privacy_blocked · 공급자 0 · 예약 0', r2.status === 422 && !!r2.body && r2.body.error === 'privacy_blocked' && Array.isArray(r2.body.categories) && r2.body.categories.indexOf('phone') >= 0 && r2.ai.length === 0 && r2ReserveDelta === 0, 'status=' + r2.status + ' reserveDelta=' + r2ReserveDelta + ' ai=' + r2.ai.length);
  check('깨끗한 정상 인증 질문 — 200 · 예약 1', rClean.status === 200 && rCleanReserveDelta === 1, 'status=' + rClean.status + ' reserveDelta=' + rCleanReserveDelta);
  check('Origin 거부 — 403 · AI 0', r3.status === 403 && r3.ai.length === 0);
  check('저장소 장애 — 503 · AI 0', r4.status === 503 && r4.ai.length === 0);
  check('관리자 인증 실패 — 401', r5.status === 401 && r6.status === 401);
  const allWarns = warns.join('\n');
  check('로그에 비정상 헤더 원문·개인정보 모사 문자열 없음', !allWarns.includes('synthetic-secret') && !allWarns.includes('010-1234-5678') && !allWarns.includes('010-9876-5432'));
  check('로그에 원문 IPv4 없음(마스킹 203.0.x.x)', !allWarns.includes('203.0.113.77') && !allWarns.includes('203.0.113.78') && !allWarns.includes('203.0.113.79') && !allWarns.includes('203.0.113.80') && !allWarns.includes('203.0.113.44') && allWarns.includes('203.0.x.x'));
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


/* ================================================================ 10. 저장소 응답 계약 엄격 검증 */
section('10. 저장소 응답 계약 엄격 검증 — 악성·불완전 응답 fail-closed (4개 라우트 + split)');
limiterEnv(); resetStore();
const CONTRACT_ROUTES = [
  ['jsa-analyze', { stub: 'analyze' }],
  ['jsa-upgrade', { stub: 'upgrade' }],
  ['jsa-standard-analyze', { stub: 'standard' }],
  ['hse-agent', { stub: 'agent' }],
  ['jsa-analyze-split', { stub: 'analyze', split: true }]
];
async function callContractRoute(r) {
  const name = r[0];
  const o = r[1] || {};
  if (o.split) return call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), body: bodyFor('jsa-analyze-split'), apiRoute: 'jsa-analyze', stub: o.stub });
  return call(name, { headers: authHeader(U_MEMBER), ip: nextIp(), stub: o.stub });
}
let hookCalls = [];
function hookStore(makeRes) {
  hookCalls = [];
  storeFetchHook = async (url, fopts) => {
    hookCalls.push({ url: String(url), opts: fopts || {} });
    return makeRes(url, fopts);
  };
}
function mkFetchRes(text, opts = {}) {
  const status = opts.status === undefined ? 200 : opts.status;
  const len = Buffer.byteLength(String(text), 'utf8');
  return {
    ok: status >= 200 && status < 300,
    status: status,
    headers: { get: (k) => String(k).toLowerCase() === 'content-length' ? String(len) : null },
    text: async () => String(text)
  };
}
function mkStreamRes(chunks) {
  const ref = { cancelled: false };
  const res = {
    ok: true, status: 200,
    headers: { get: () => null },
    body: {
      getReader() {
        let i = 0;
        return {
          read: async () => (i < chunks.length ? { done: false, value: new TextEncoder().encode(chunks[i++]) } : { done: true, value: undefined }),
          cancel: async () => { ref.cancelled = true; }
        };
      }
    },
    text: async () => { throw new Error('stream path expected'); }
  };
  return { res, ref };
}
async function contractRoutesBlocked() {
  const detail = [];
  for (const r of CONTRACT_ROUTES) {
    const res = await callContractRoute(r);
    const isHse = r[0] === 'hse-agent';
    const good = isHse
      ? (res.status === 200 && res.body && res.body.llm && res.body.llm.provider === 'builtin' && res.body.llm.reason === 'ai_limit_unavailable' && res.ai.length === 0)
      : (res.status === 503 && res.body && res.body.error === 'ai_limit_unavailable' && /no-store/i.test(res.headers['cache-control'] || '') && res.ai.length === 0);
    if (!good) detail.push(r[0] + ':' + res.status + '/' + (res.body && res.body.error) + '/ai' + res.ai.length);
  }
  return detail;
}

{
  const validAllow = { allowed: true, reason: '', user_count: 1, user_limit: 30, global_count: 1, global_limit: 3000, retry_after_sec: 0 };
  const V = (o) => Object.assign({}, validAllow, o);
  const missingUserCount = V({ allowed: false, reason: 'global_daily_cap', global_count: 3000, retry_after_sec: 60 });
  delete missingUserCount.user_count;
  const badPayloads = [
    ['비배열 단일 객체', validAllow],
    ['빈 배열 []', []],
    ['2행 배열 [valid, valid]', [validAllow, validAllow]],
    ['[{allowed:true}] 필드 누락', [{ allowed: true }]],
    ['[{allowed:true},{allowed:false}] 2행', [{ allowed: true }, { allowed: false }]],
    ['음수·문자열 카운터', [{ allowed: true, user_count: -1, global_count: 'abc' }]],
    ['허용인데 카운터가 한도 초과', [V({ user_count: 31, global_count: 3001 })]],
    ['allowed 문자열 "true"', [V({ allowed: 'true' })]],
    ['allowed:true 인데 reason 비어있지 않음', [V({ reason: 'user_daily_limit' })]],
    ['allowed:true 인데 retry_after_sec 60', [V({ retry_after_sec: 60 })]],
    ['allowed:true user_count 0', [V({ user_count: 0 })]],
    ['allowed:true global_count 0', [V({ global_count: 0 })]],
    ['allowed:true user_count 소수 1.5', [V({ user_count: 1.5 })]],
    ['allowed:true user_count 문자열 "1"', [V({ user_count: '1' })]],
    ['allowed:true user_count NaN', [V({ user_count: NaN })]],
    ['user_limit 불일치(31 vs 요청 30)', [V({ user_limit: 31 })]],
    ['global_limit 불일치(3001 vs 요청 3000)', [V({ global_limit: 3001 })]],
    ['extra 필드 추가', [V({ extra: 1 })]],
    ['row null', [null]],
    ['알 수 없는 reason', [V({ allowed: false, reason: 'nope', user_count: 30, retry_after_sec: 60 })]],
    ['user_daily_limit 인데 user_count 29 < 30', [V({ allowed: false, reason: 'user_daily_limit', user_count: 29, global_count: 100, retry_after_sec: 60 })]],
    ['user_daily_limit 인데 global_count 3000(>=한도)', [V({ allowed: false, reason: 'user_daily_limit', user_count: 30, global_count: 3000, retry_after_sec: 60 })]],
    ['user_daily_limit retry 0', [V({ allowed: false, reason: 'user_daily_limit', user_count: 30, global_count: 100, retry_after_sec: 0 })]],
    ['user_daily_limit retry 90000(>86400)', [V({ allowed: false, reason: 'user_daily_limit', user_count: 30, global_count: 100, retry_after_sec: 90000 })]],
    ['user_daily_limit retry 문자열', [V({ allowed: false, reason: 'user_daily_limit', user_count: 30, global_count: 100, retry_after_sec: '60' })]],
    ['global_daily_cap 인데 user_count 1(널 아님)', [V({ allowed: false, reason: 'global_daily_cap', user_count: 1, global_count: 3000, retry_after_sec: 60 })]],
    ['global_daily_cap 인데 global_count 2999(<한도)', [V({ allowed: false, reason: 'global_daily_cap', user_count: null, global_count: 2999, retry_after_sec: 60 })]],
    ['allowed:true 인데 global_count < user_count (Lily 재현 1 vs 20)', [V({ user_count: 20, global_count: 1 })]],
    ['allowed:true 인데 global_count < user_count (29 vs 30)', [V({ user_count: 30, global_count: 29 })]],
    ['user_daily_limit 인데 global_count < user_count (10 vs 30)', [V({ allowed: false, reason: 'user_daily_limit', user_count: 30, global_count: 10, retry_after_sec: 60 })]],
    ['user_daily_limit 인데 global_count < user_count (한도 하향 34 vs 35)', [V({ allowed: false, reason: 'user_daily_limit', user_count: 35, global_count: 34, retry_after_sec: 60 })]],
    ['global_daily_cap retry 0', [V({ allowed: false, reason: 'global_daily_cap', user_count: null, global_count: 3000, retry_after_sec: 0 })]],
    ['global_daily_cap user_count 누락', [missingUserCount]]
  ];

  /* 정상 계약 응답은 5개 경로 모두 통과해야 한다 */
  hookStore(() => mkFetchRes(JSON.stringify([validAllow])));
  for (const r of CONTRACT_ROUTES) {
    const res = await callContractRoute(r);
    check('정상 계약 응답 통과 — ' + r[0] + ' (200 · 공급자 호출)', res.status === 200 && res.body && res.body.ok === true && res.ai.length >= 1, 'status=' + res.status + ' err=' + (res.body && res.body.error));
  }
  const lastOpts = hookCalls[hookCalls.length - 1];
  const sent = JSON.parse(lastOpts.opts.body);
  check("저장소 fetch — redirect:'error' · POST · 서비스 키 헤더", lastOpts.opts.redirect === 'error' && lastOpts.opts.method === 'POST' && lastOpts.opts.headers && lastOpts.opts.headers.apikey === STORE_KEY);
  check('저장소 요청 본문 — 4필드만(p_user_hash 64hex, p_now 없음)', Object.keys(sent).sort().join(',') === 'p_global_limit,p_role,p_user_hash,p_user_limit' && /^[0-9a-f]{64}$/.test(sent.p_user_hash) && sent.p_user_limit === 30 && sent.p_global_limit === 3000 && !('p_now' in sent));

  /* Lily 독립 재현 4종 포함 29종 계약 위반 → 모든 라우트(+split) fail-closed · 공급자 0 */
  for (const [label, payload] of badPayloads) {
    hookStore(() => mkFetchRes(JSON.stringify(payload)));
    const detail = await contractRoutesBlocked();
    check('계약 위반 fail-closed — ' + label + ' (5개 경로 · 공급자 0)', detail.length === 0, detail.join(' | '));
  }

  /* Lily 재현 행 그대로를 reserve() 직접 호출로도 확인 — store_invalid fail-closed */
  hookStore(() => mkFetchRes(JSON.stringify([{ allowed: true, reason: '', user_count: 20, user_limit: 30, global_count: 1, global_limit: 3000, retry_after_sec: 0 }])));
  {
    const direct = await L.reserve({ route: 'contract-direct', sub: U_MEMBER, role: 'member' });
    check('reserve() 직접 — {allowed:true,user_count:20,global_count:1} 행은 store_invalid fail-closed', direct.ok === false && direct.unavailable === true && direct.status === 503 && direct.reason === 'store_invalid' && direct.allowed === undefined, JSON.stringify({ ok: direct.ok, status: direct.status, reason: direct.reason }));
  }

  /* 정상 거부 응답 — 한도 하향 후 누적 카운터가 신규 한도보다 큰 경우 포함 */
  const denialCases = [
    ['user_daily_limit(정상)', { allowed: false, reason: 'user_daily_limit', user_count: 30, user_limit: 30, global_count: 100, global_limit: 3000, retry_after_sec: 3600 }, 'daily_limit', 3600],
    ['user_daily_limit(한도 하향 후 초과 카운터 35/30)', { allowed: false, reason: 'user_daily_limit', user_count: 35, user_limit: 30, global_count: 100, global_limit: 3000, retry_after_sec: 3600 }, 'daily_limit', 3600],
    ['global_daily_cap(정상, user_count null)', { allowed: false, reason: 'global_daily_cap', user_count: null, user_limit: 30, global_count: 3000, global_limit: 3000, retry_after_sec: 120 }, 'global_daily_cap', 120],
    ['global_daily_cap(한도 하향 후 초과 카운터 3005/3000)', { allowed: false, reason: 'global_daily_cap', user_count: null, user_limit: 30, global_count: 3005, global_limit: 3000, retry_after_sec: 120 }, 'global_daily_cap', 120]
  ];
  for (const [label, row, err, retry] of denialCases) {
    hookStore(() => mkFetchRes(JSON.stringify([row])));
    const rJsa = await callContractRoute(CONTRACT_ROUTES[0]);
    const rHse = await callContractRoute(CONTRACT_ROUTES[3]);
    const okJ = rJsa.status === 429 && rJsa.body && rJsa.body.error === err && rJsa.body.retryAfterSec === retry && rJsa.headers['retry-after'] === String(retry) && rJsa.ai.length === 0;
    const okH = rHse.status === 429 && rHse.body && rHse.body.error === err && rHse.body.retryAfterSec === retry && rHse.headers['retry-after'] === String(retry) && rHse.ai.length === 0;
    check('정상 거부 계약 통과 — ' + label + ' (429 · Retry-After ' + retry + ' · AI 0)', okJ && okH, 'jsa=' + rJsa.status + '/' + (rJsa.body && rJsa.body.error) + ' hse=' + rHse.status + '/' + (rHse.body && rHse.body.error));
  }

  /* 불변식 경계 — global_count == user_count 는 정상 응답이다 */
  const boundaryCases = [
    ['allowed(global_count == user_count 20/20)', { allowed: true, reason: '', user_count: 20, user_limit: 30, global_count: 20, global_limit: 3000, retry_after_sec: 0 }, 200],
    ['user_daily_limit(global_count == user_count 30/30)', { allowed: false, reason: 'user_daily_limit', user_count: 30, user_limit: 30, global_count: 30, global_limit: 3000, retry_after_sec: 3600 }, 429]
  ];
  for (const [label, row, status] of boundaryCases) {
    hookStore(() => mkFetchRes(JSON.stringify([row])));
    const r = await callContractRoute(CONTRACT_ROUTES[0]);
    const ok = status === 200
      ? (r.status === 200 && r.body && r.body.ok === true && r.ai.length >= 1)
      : (r.status === 429 && r.body && r.body.error === 'daily_limit' && r.ai.length === 0);
    check('global_count >= user_count 경계 통과 — ' + label + ' (' + status + ')', ok, 'status=' + r.status + ' err=' + (r.body && r.body.error));
  }

  /* 비JSON·비200 응답도 fail-closed */
  storeFetchHook = null;
  hookStore(() => mkFetchRes('not json {'));
  const dNon = await contractRoutesBlocked();
  check('비JSON 응답 — 5개 경로 fail-closed · 공급자 0', dNon.length === 0, dNon.join(' | '));
  hookStore(() => mkFetchRes(JSON.stringify([validAllow]), { status: 201 }));
  const r201 = await callContractRoute(CONTRACT_ROUTES[0]);
  check('저장소 201(200 아님) — 503 fail-closed · AI 0', r201.status === 503 && r201.body.error === 'ai_limit_unavailable' && r201.ai.length === 0);
  storeFetchHook = null; resetStore(); limiterEnv();
}

/* ================================================================ 11. 스위치 fail-closed */
section('11. 스위치 미설정·오타·오프라인 테스트 우회 운영 거부 — 모든 라우트 fail-closed');
{
  const flagCases = [
    ['미설정', undefined], ['빈 문자열', ''], ['오타 onn', 'onn'], ['off', 'off'], ['ONN', 'ONN']
  ];
  for (const [label, val] of flagCases) {
    limiterEnv({ HSE_AI_PERSISTENT_LIMIT: val }); resetStore();
    const detail = await contractRoutesBlocked();
    check('스위치 ' + label + ' — 5개 경로 fail-closed · 저장소 0 · 공급자 0', detail.length === 0 && claimsCount() === 0, detail.join(' | ') + ' claims=' + claimsCount());
  }
  {
    const warns = [];
    const origWarn = console.warn;
    console.warn = (...a) => { warns.push(a.map((x) => String(x)).join(' ')); };
    limiterEnv({ HSE_AI_PERSISTENT_LIMIT: 'onn' }); resetStore();
    const r = await call('jsa-analyze', { headers: authHeader(U_MEMBER), stub: 'analyze' });
    console.warn = origWarn;
    const w = warns.join('\n');
    check('오타 로그 — reason=flag_invalid_fail_closed 코드만(비밀·원문 없음)', r.status === 503 && w.includes('flag_invalid_fail_closed') && !w.includes(STORE_KEY) && !w.includes(HASH_SECRET));
  }
  {
    limiterEnv({ HSE_AI_PERSISTENT_LIMIT: undefined }); resetStore();
    check('enforced() — 미설정·오타·on 은 true, 오프라인 우회(비운영)는 false', L.enforced() === true);
    legacyBypassEnv(); resetStore();
    check('enforced() — offline-test-only(비운영)은 false', L.enforced() === false && L.enabled() === false);
    limiterEnv({ HSE_AI_PERSISTENT_LIMIT: 'offline-test-only', VERCEL: '1' });
    check('enforced() — offline-test-only + VERCEL=1 은 true(우회 거부)', L.enforced() === true && L.modeOf() === 'bypass_refused');
    limiterEnv();
  }
  /* 비운영 오프라인 테스트 전용 모드 — 5개 경로 기존 동작 호환 */
  legacyBypassEnv(); resetStore();
  {
    let ok = 0; const detail = [];
    for (const r of CONTRACT_ROUTES) {
      const res = await callContractRoute(r);
      if (res.status === 200 && res.body && res.body.ok === true && res.ai.length >= 1) ok++;
      else detail.push(r[0] + ':' + res.status + '/ai' + res.ai.length);
    }
    check('오프라인 테스트 전용 모드(비운영) — 5개 경로 모두 200 허용 · 저장소 호출 0', ok === 5 && claimsCount() === 0, detail.join(' | '));
  }
  /* 실제 운영/배포 표시가 하나라도 있으면 오프라인 우회도 거부 */
  const prodMarks = [
    ['VERCEL=1', { VERCEL: '1' }],
    ['VERCEL_ENV=production', { VERCEL_ENV: 'production' }],
    ['VERCEL_ENV=preview', { VERCEL_ENV: 'preview' }],
    ['NODE_ENV=production', { NODE_ENV: 'production' }],
    ['CF_PAGES=1', { CF_PAGES: '1' }],
    ['NETLIFY=true', { NETLIFY: 'true' }],
    ['AWS_LAMBDA_FUNCTION_NAME=fn', { AWS_LAMBDA_FUNCTION_NAME: 'fn' }]
  ];
  for (const [label, over] of prodMarks) {
    limiterEnv(Object.assign({ HSE_AI_PERSISTENT_LIMIT: 'offline-test-only' }, over)); resetStore();
    const detail = await contractRoutesBlocked();
    check('운영 표시 ' + label + ' — 오프라인 우회 거부(fail-closed) · 5개 경로 차단 · 저장소 0', detail.length === 0 && claimsCount() === 0, detail.join(' | '));
  }
  {
    const warns = [];
    const origWarn = console.warn;
    console.warn = (...a) => { warns.push(a.map((x) => String(x)).join(' ')); };
    limiterEnv({ HSE_AI_PERSISTENT_LIMIT: 'offline-test-only', VERCEL: '1' }); resetStore();
    const r = await call('jsa-analyze', { headers: authHeader(U_MEMBER), stub: 'analyze' });
    console.warn = origWarn;
    check('운영 우회 거부 — 503 · reason=bypass_refused_in_runtime', r.status === 503 && r.ai.length === 0 && warns.join('\n').includes('bypass_refused_in_runtime'));
  }
  limiterEnv(); resetStore();
}

/* ================================================================ 12. SQL 정적 + TTL/잠금 경계 (모의) */
section('12. SQL 정적 검증(시각 정본·p_keep_days>=1·현재일 삭제 불가·잠금 순서 global→user) + TTL 경계 모의');
{
  const sqlSrc = fs.readFileSync(path.join(ROOT, 'docs/sql/sec05b_ai_rate_limit.sql'), 'utf8');
  const rbSrc = fs.readFileSync(path.join(ROOT, 'docs/sql/sec05b_ai_rate_limit_rollback.sql'), 'utf8');
  const claimPub = /create or replace function public\.hse_ai_limit_claim\(([\s\S]*?)\)\s*returns/.exec(sqlSrc);
  const claimAt = /create or replace function public\.hse_ai_limit_claim_at\(([\s\S]*?)\)\s*returns/.exec(sqlSrc);
  const cleanupBlk = /create or replace function public\.hse_ai_limit_cleanup[\s\S]*?\$\$;/.exec(sqlSrc);
  const claimAtBlk = /create or replace function public\.hse_ai_limit_claim_at[\s\S]*?\$\$;/.exec(sqlSrc);

  check('SQL — 노출 RPC hse_ai_limit_claim 시그니처에 p_now 없음(4인자)', !!claimPub && !/p_now/.test(claimPub[1]) && /p_user_hash/.test(claimPub[1]) && /p_role/.test(claimPub[1]) && /p_user_limit/.test(claimPub[1]) && /p_global_limit/.test(claimPub[1]));
  check('SQL — 노출 RPC 는 now() 를 넘겨 내부 함수 hse_ai_limit_claim_at 호출(DB 서버 시각 정본)', /hse_ai_limit_claim_at\(now\(\),/.test(sqlSrc));
  check('SQL — 내부 함수 hse_ai_limit_claim_at 은 p_now timestamptz + null 거부(invalid_now)', !!claimAt && /p_now\s+timestamptz/.test(claimAt[1]) && /if p_now is null then/.test(sqlSrc) && /invalid_now/.test(sqlSrc));
  check('SQL — 내부 함수 EXECUTE 4개 API 역할 전부 회수(public/anon/authenticated/service_role)', /revoke all on function public\.hse_ai_limit_claim_at\(timestamptz, text, text, integer, integer\)\s*from public, anon, authenticated, service_role;/.test(sqlSrc));
  check('SQL — 노출 RPC EXECUTE 는 service_role 만(public/anon/authenticated 회수)', /revoke all on function public\.hse_ai_limit_claim\(text, text, integer, integer\) from public, anon, authenticated;/.test(sqlSrc) && /grant execute on function public\.hse_ai_limit_claim\(text, text, integer, integer\) to service_role;/.test(sqlSrc));
  check('SQL — claim 일자 계산은 (p_now at time zone Asia/Seoul)::date, p_now 는 now() 에서만', /v_day := \(p_now at time zone 'Asia\/Seoul'\)::date;/.test(sqlSrc) && !/hse_ai_limit_claim\([^)]*p_now/.test(sqlSrc));
  check('SQL — cleanup p_keep_days >= 1 강제(0·음수 거부, p_keep_days < 0 아님)', !!cleanupBlk && /p_keep_days < 1/.test(cleanupBlk[0]) && !/p_keep_days < 0/.test(sqlSrc) && /invalid_keep_days/.test(cleanupBlk[0]));
  check('SQL — cleanup 현재 KST 일자(day < v_today) 삭제 불가 조건 명시 + 오늘은 DB now() 기준', !!cleanupBlk && (cleanupBlk[0].match(/day < v_today/g) || []).length >= 2 && /v_today := \(now\(\) at time zone 'Asia\/Seoul'\)::date;/.test(cleanupBlk[0]) && /v_cutoff := v_today - p_keep_days;/.test(cleanupBlk[0]));
  check('SQL — cleanup 잠금 순서 global → user (global delete 가 먼저)', !!cleanupBlk && cleanupBlk[0].indexOf('delete from public.hse_ai_rate_limit_global') >= 0 && cleanupBlk[0].indexOf('delete from public.hse_ai_rate_limit_global') < cleanupBlk[0].indexOf('delete from public.hse_ai_rate_limit_user'));
  check('SQL — claim 잠금 순서 global → user (global FOR UPDATE 가 먼저)', !!claimAtBlk && claimAtBlk[0].indexOf('from public.hse_ai_rate_limit_global g') >= 0 && claimAtBlk[0].indexOf('from public.hse_ai_rate_limit_global g') < claimAtBlk[0].indexOf('from public.hse_ai_rate_limit_user u') && /for update;/.test(claimAtBlk[0]));
  check('SQL — 테이블 RLS + 권한 회수(최소 권한) 유지', /enable row level security/.test(sqlSrc) && /revoke all on table public\.hse_ai_rate_limit_user from public, anon, authenticated, service_role;/.test(sqlSrc));
  check('롤백 SQL — 새 함수 시그니처(claim 4인자·claim_at 5인자·cleanup) 모두 drop', /drop function if exists public\.hse_ai_limit_claim_at\(timestamptz, text, text, integer, integer\);/.test(rbSrc) && /drop function if exists public\.hse_ai_limit_claim\(text, text, integer, integer\);/.test(rbSrc) && /drop function if exists public\.hse_ai_limit_cleanup\(integer\);/.test(rbSrc));
  check('롤백 SQL — 기본이 fail-closed(스위치 제거로 취약 경로 자동 복귀 아님) 명시', /fail-closed/.test(rbSrc) && /자동 복귀하지 않는다/.test(rbSrc));

  /* 모의(synthetic) TTL 경계 — 위 SQL 조건을 JS 로 옮긴 확인. 실제 PostgreSQL 실행이 아니다(엔진 부재). */
  const addDays = (dayStr, delta) => { const d = new Date(dayStr + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + delta); return d.toISOString().slice(0, 10); };
  const cleanupBoundary = (today, keepDays, days) => {
    if (keepDays === null || !Number.isInteger(keepDays) || keepDays < 1 || keepDays > 30) return { error: 'invalid_keep_days' };
    const cutoff = addDays(today, -keepDays);
    return { cutoff, deleted: days.filter((d) => d <= cutoff && d < today), kept: days.filter((d) => !(d <= cutoff && d < today)) };
  };
  const badKeep = [0, -1, 31, null, 1.5].every((k) => cleanupBoundary('2026-12-21', k, ['2026-12-21']).error === 'invalid_keep_days');
  check('TTL 모의(실제 PG 아님) — p_keep_days 0·-1·31·null·소수 거부(상한 초기화 차단)', badKeep);
  const c1 = cleanupBoundary('2026-12-21', 1, ['2026-12-19', '2026-12-20', '2026-12-21']);
  check('TTL 모의(실제 PG 아님) — keep_days=1 이면 어제(12-20)까지 삭제, 오늘(12-21) 유지', c1.cutoff === '2026-12-20' && c1.deleted.join(',') === '2026-12-19,2026-12-20' && c1.kept.join(',') === '2026-12-21');
  const c30 = cleanupBoundary('2026-12-31', 30, ['2026-11-30', '2026-12-01', '2026-12-31']);
  check('TTL 모의(실제 PG 아님) — keep_days=30 경계: cutoff(12-01) 삭제·오늘(12-31) 유지', c30.cutoff === '2026-12-01' && c30.deleted.join(',') === '2026-11-30,2026-12-01' && c30.kept.join(',') === '2026-12-31');
  let todaySafe = true;
  for (let k = 1; k <= 30; k++) {
    const r = cleanupBoundary('2026-12-21', k, ['2026-12-21']);
    if (r.error || r.deleted.length !== 0 || r.cutoff > '2026-12-20') todaySafe = false;
  }
  check('TTL 모의(실제 PG 아님) — keep_days 1..30 전부에서 오늘 행 삭제 0·cutoff <= 어제', todaySafe);
}

/* ================================================================ 13. 추가 방어 — redirect·크기 상한·원문 로그 금지 */
section("13. 추가 방어 — 저장소 fetch redirect:'error' · 응답 크기 상한 · 로그 원문 금지");
limiterEnv(); resetStore();
{
  /* 실제 loopback 저장소의 307 redirect 를 redirect:'error' 가 따라가지 않고 실패하는지 */
  resetStore();
  await store.control({ mode: 'redirect' });
  const rRed = await call('jsa-analyze', { headers: authHeader(U_MEMBER), stub: 'analyze' });
  const stRed = stats();
  check("저장소 307 redirect — redirect:'error' 로 차단(리다이렉트 대상 요청 0) · 503 · AI 0", rRed.status === 503 && rRed.body.error === 'ai_limit_unavailable' && rRed.ai.length === 0 && stRed.otherPathHits === 0, 'status=' + rRed.status + ' otherPathHits=' + stRed.otherPathHits);
  await store.control({ mode: 'normal' });

  /* 실제 loopback 저장소의 70KiB 응답(Content-Length) → 상한 초과 차단 */
  resetStore();
  await store.control({ mode: 'oversize' });
  const warnsBig = [];
  const origWarn0 = console.warn;
  console.warn = (...a) => { warnsBig.push(a.map((x) => String(x)).join(' ')); };
  const rBig = await call('jsa-analyze', { headers: authHeader(U_MEMBER), stub: 'analyze' });
  console.warn = origWarn0;
  check('저장소 응답 70KiB(>64KiB) — store_oversize 로 차단(503) · AI 0', rBig.status === 503 && rBig.body.error === 'ai_limit_unavailable' && rBig.ai.length === 0 && warnsBig.join('\n').includes('store_oversize'), 'status=' + rBig.status);
  await store.control({ mode: 'normal' });

  check('응답 크기 상한 상수 = 64 KiB', L.MAX_RESPONSE_BYTES === 65536);

  /* Content-Length 없는 스트림이 상한 초과 → 스트림 cancel + fail-closed */
  {
    const bigChunks = ['[', ' '.repeat(40 * 1024), ' '.repeat(40 * 1024), ']'];
    const mk = mkStreamRes(bigChunks);
    hookStore(() => mk.res);
    const rStreamBig = await call('jsa-analyze', { headers: authHeader(U_MEMBER), stub: 'analyze' });
    check('스트림 응답 상한 초과(Content-Length 없음) — cancel 호출 · 503 store_oversize · AI 0', rStreamBig.status === 503 && rStreamBig.body.error === 'ai_limit_unavailable' && rStreamBig.ai.length === 0 && mk.ref.cancelled === true, 'status=' + rStreamBig.status + ' cancelled=' + mk.ref.cancelled);
  }
  /* Content-Length 없는 정상 스트림(2조각)은 통과 */
  {
    const goodJson = JSON.stringify([{ allowed: true, reason: '', user_count: 1, user_limit: 30, global_count: 1, global_limit: 3000, retry_after_sec: 0 }]);
    const mid = Math.floor(goodJson.length / 2);
    const mk = mkStreamRes([goodJson.slice(0, mid), goodJson.slice(mid)]);
    hookStore(() => mk.res);
    const rStreamOk = await call('jsa-analyze', { headers: authHeader(U_MEMBER), stub: 'analyze' });
    check('스트림 응답 정상(2조각) — 상한 이내면 정상 200 · 공급자 호출', rStreamOk.status === 200 && rStreamOk.body.ok === true && rStreamOk.ai.length >= 1 && mk.ref.cancelled === false, 'status=' + rStreamOk.status);
  }

  /* 저장소 원문 본문이 로그·응답에 남지 않는다 */
  {
    const marker = 'synthetic-store-body-marker-9911';
    const warns = [];
    const origWarn = console.warn;
    console.warn = (...a) => { warns.push(a.map((x) => String(x)).join(' ')); };
    hookStore(() => mkFetchRes(JSON.stringify([{ allowed: true, reason: marker, user_count: marker, user_limit: 30, global_count: 1, global_limit: 3000, retry_after_sec: 0 }])));
    const rBad = await call('jsa-analyze', { headers: authHeader(U_MEMBER), stub: 'analyze' });
    hookStore(() => mkFetchRes(marker + ' error body', { status: 500 }));
    const r500 = await call('jsa-analyze', { headers: authHeader(U_MEMBER), stub: 'analyze' });
    console.warn = origWarn;
    const w = warns.join('\n');
    check('저장소 응답 원문 로그 금지 — reason 코드(store_invalid/store_status)만, 마커 원문 0', rBad.status === 503 && r500.status === 503 && w.includes('store_invalid') && w.includes('store_status') && !w.includes(marker) && !JSON.stringify(rBad.body).includes(marker) && !JSON.stringify(r500.body).includes(marker));
  }
  storeFetchHook = null; resetStore(); limiterEnv();
}

/* ================================================================ 14. 테스트 격리 */
section('14. 테스트 격리 — reset() epoch 가드 · pending/drain 배리어 (지연 요청 누출 0)');
limiterEnv(); resetStore();
{
  async function waitUntil(fn, timeoutMs = 2000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (fn()) return true;
      await new Promise((r) => setTimeout(r, 2));
    }
    return fn();
  }

  /* (1) 클라이언트 타임아웃 뒤 저장소에 남은 지연 요청 — reset 의 epoch 가드가 상태 변경을 막는다 */
  const e0 = store.stats().epoch;
  limiterEnv({ HSE_AI_LIMIT_MEMBER_DAILY: '30', HSE_AI_LIMIT_TIMEOUT_MS: '120' });
  await store.control({ mode: 'delay', delayMs: 400 });
  const rLate = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
  const pendingAtTimeout = store.stats().pending;
  check('지연 요청 타임아웃 — 503 · AI 0 · 서버 핸들러는 아직 진행 중(pending >= 1)', rLate.status === 503 && rLate.body.error === 'ai_limit_unavailable' && rLate.ai.length === 0 && pendingAtTimeout >= 1, 'pending=' + pendingAtTimeout);
  await store.control({ mode: 'normal', delayMs: 0 });
  resetStore();
  const e1 = store.stats().epoch;
  check('reset() — epoch 증가(이전 epoch 요청 무효화)', e1 === e0 + 1, e0 + '→' + e1);
  await store.drain();
  const st1 = stats();
  check('drain() 뒤 — 이전 epoch 지연 요청의 예약·카운터·로그·공급자 0', st1.pending === 0 && st1.claims === 0 && st1.claimsAllowed === 0 && st1.claimsDenied === 0 && st1.users.length === 0 && st1.globals.length === 0 && st1.log.length === 0 && st1.maxGlobalSeen === 0, JSON.stringify({ pending: st1.pending, claims: st1.claims, users: st1.users.length, globals: st1.globals.length }));

  /* (2) reset 이후 새 epoch 버킷은 1부터 시작 — 이전 지연 요청이 한도를 먹지 않는다 */
  limiterEnv({ HSE_AI_LIMIT_MEMBER_DAILY: '1' });
  const r1 = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
  const r2 = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
  const st2 = stats();
  check('reset 이후 새 버킷 — 첫 요청 허용(카운터 1) · 두 번째 429 · 이전 epoch 누출 0', r1.status === 200 && r2.status === 429 && r2.body.error === 'daily_limit' && st2.users.length === 1 && st2.users[0].requests === 1 && st2.claimsAllowed === 1 && st2.claimsDenied === 1, JSON.stringify({ allowed: st2.claimsAllowed, denied: st2.claimsDenied }));

  /* (3) 트랜잭션 지연(txDelayMs) 직렬화 대기 중 reset — 이전 epoch 요청은 카운터를 바꾸지 못한다 */
  resetStore(); limiterEnv();
  await store.control({ mode: 'normal', txDelayMs: 250 });
  const p3 = call('jsa-analyze', { headers: authHeader(U_OTHER), ip: nextIp(), stub: 'analyze' });
  const reached = await waitUntil(() => store.stats().pending >= 1, 1000);
  resetStore();
  const r3 = await p3;
  await store.drain();
  const st3 = stats();
  check('txDelay 대기 중 reset — 이전 epoch 요청은 상태 미변경(응답은 503 fail-closed · AI 0)', reached === true && r3.status === 503 && r3.body.error === 'ai_limit_unavailable' && r3.ai.length === 0 && st3.pending === 0 && st3.claims === 0 && st3.users.length === 0 && st3.globals.length === 0, 'reached=' + reached + ' status=' + r3.status + ' claims=' + st3.claims);

  /* (4) 같은 epoch 안에서 정상 요청은 기존처럼 예약·응답 */
  await store.control({ mode: 'normal', txDelayMs: 0 });
  limiterEnv(); resetStore();
  const r4 = await call('jsa-analyze', { headers: authHeader(U_MEMBER), ip: nextIp(), stub: 'analyze' });
  const st4 = stats();
  check('새 epoch 정상 요청 — 200 허용 · 예약 1(epoch 가드가 정상 요청을 막지 않음)', r4.status === 200 && r4.body.ok === true && r4.ai.length >= 1 && st4.claimsAllowed === 1 && st4.users.length === 1 && st4.users[0].requests === 1, 'status=' + r4.status);
  resetStore(); limiterEnv();
}

/* ------------------------------ 정리 ------------------------------ */
applyEnv({ AI_HEALTH_KEY: undefined });
await store.close();

console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
if (failed) console.log('실패 목록:\n - ' + failures.join('\n - '));
console.log('==============================================');
process.exit(failed ? 1 : 0);
