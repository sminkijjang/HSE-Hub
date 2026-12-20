/**
 * SEC-05A — AI API 4종 공통 서버 보안 관문 테스트 (오프라인 전용)
 *
 *   node tests/ai-guard-sec05a.test.mjs
 *
 * 대상: api/hse-agent.js · api/jsa-analyze.js · api/jsa-upgrade.js · api/jsa-standard-analyze.js
 * 검증:
 *   1) Origin/CORS — 허용 목록만 반사 + Vary: Origin, 같은 출처, preflight, 타 출처 403, * 없음
 *   2) 서버 검증 Supabase JWT — 서명·만료·nbf·iss·aud·sub·role, 서버 판정 회원 등급
 *      미인증·위조·만료 토큰 차단(401/403), 헤더로 권한 부여 불가, 검증 실패 시 외부 AI 호출 0회
 *   3) hse-agent 익명 체험 계약 — 기본은 내장 검색만(AI 호출 0), 명시 'allow' 일 때만 예전 동작
 *   4) 입력 검증 — Content-Type·스키마·텍스트/이미지 상한, 실패 시 외부 AI 호출 0회
 *   5) 로그 — 토큰·질문·사진·키 원문이 로그에 남지 않음
 *   6) 기존 응답 계약 회귀 — 인증된 정상 요청의 응답 모양 유지, ai-health 관리자 보호 유지
 *
 * 이 스크립트는 실제 DB·AI API·네트워크를 호출하지 않는다(global.fetch 스텁 + 합성 토큰).
 * 여기의 비밀값·사용자 ID·주소는 모두 테스트용 가짜 값이다.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

let passed = 0;
let failed = 0;
const check = (label, cond, detail = '') => {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
};
const section = (t) => console.log('\n■ ' + t);

/* ------------------------------ 가짜 환경 ------------------------------ */
const GuardAuth = require(path.join(ROOT, 'tests/helpers/sec05a-test-auth.cjs'));
const savedEnv = { ...process.env };
function setEnv(obj) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
restoreBaseEnv();
function restoreBaseEnv() {
  GuardAuth.installEnv();
  delete process.env.HSE_ALLOWED_ORIGINS;
  delete process.env.HSE_AGENT_ANON_AI;
  delete process.env.SUPABASE_JWKS;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.AI_HEALTH_KEY;
  process.env.HSE_AGENT_BASE = 'http://127.0.0.1:9';
  process.env.HSE_AGENT_DAILY_CAP = '100000';
  process.env.JSA_HEDGE_MS = '0';
}

/* ------------------------------ fetch 스텁 ------------------------------ */
let fetchLog = [];
let fetchMode = 'fail';
function classifyUrl(u) {
  if (/generativelanguage\.googleapis\.com/.test(u)) return 'gemini';
  if (/api\.groq\.com/.test(u)) return 'groq';
  if (/openrouter\.ai/.test(u)) return 'openrouter';
  if (/api\.openai\.com/.test(u)) return 'openai';
  if (/\.supabase\.co|sec05a-test\.invalid/.test(u)) return 'supabase';
  return 'other';
}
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
function providerReply(kind, mode) {
  if (mode === 'ok:analyze') {
    const text = JSON.stringify(ANALYZE_GOOD);
    return kind === 'gemini'
      ? JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] })
      : JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
  }
  if (mode === 'ok:upgrade') {
    const text = JSON.stringify(UPGRADE_GOOD);
    return kind === 'gemini'
      ? JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] })
      : JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
  }
  if (mode === 'ok:standard') {
    const text = JSON.stringify(STANDARD_GOOD);
    return kind === 'gemini'
      ? JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] })
      : JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
  }
  if (mode === 'ok:agent') {
    const text = '제공된 법령 근거에서 확인된 내용입니다. 안전모는 작업 중 낙하·비래 재해를 막기 위해 착용해야 하며, 턱끈을 바르게 조정해야 합니다. 관리자는 보호구 지급과 착용 상태를 확인해야 합니다.';
    return kind === 'gemini'
      ? JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] })
      : JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
  }
  return JSON.stringify({ error: { message: 'stub failure' } });
}
global.fetch = async (url, opts) => {
  const u = String(url);
  const cls = classifyUrl(u);
  fetchLog.push({ url: u, cls });
  if (cls === 'other' || cls === 'supabase') {
    const body = JSON.stringify({ error: { message: 'stub — 오프라인' } });
    return { ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) };
  }
  if (fetchMode !== 'fail') {
    const body = providerReply(cls, fetchMode);
    return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
  }
  const body = providerReply(cls, 'fail');
  return { ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) };
};
const aiCalls = () => fetchLog.filter((x) => ['gemini', 'groq', 'openrouter', 'openai'].indexOf(x.cls) >= 0);

/* ------------------------------ 핸들러 ------------------------------ */
const RL = require(path.join(ROOT, 'api/_ratelimit.js'));
const G = require(path.join(ROOT, 'api/_guard.js'));
const health = require(path.join(ROOT, 'api/ai-health.js'));
const hseAgent = require(path.join(ROOT, 'api/hse-agent.js'));
const jsaAnalyze = require(path.join(ROOT, 'api/jsa-analyze.js'));
const jsaUpgrade = require(path.join(ROOT, 'api/jsa-upgrade.js'));
const jsaStd = require(path.join(ROOT, 'api/jsa-standard-analyze.js'));

const HANDLERS = {
  'hse-agent': hseAgent,
  'jsa-analyze': jsaAnalyze,
  'jsa-upgrade': jsaUpgrade,
  'jsa-standard-analyze': jsaStd
};
const JSA_ROUTES = ['jsa-analyze', 'jsa-upgrade', 'jsa-standard-analyze'];

/* 합성 사용자 — 실제 회원 정보 아님 */
const U_MEMBER = '00000000-0000-4000-8000-000000000011';
const U_ADMIN = '00000000-0000-4000-8000-000000000012';
const U_PENDING = '00000000-0000-4000-8000-000000000013';
const U_SUSPENDED = '00000000-0000-4000-8000-000000000014';
const U_NOROW = '00000000-0000-4000-8000-000000000015';
const ROLE_BY_SUB = {
  [U_MEMBER]: 'member', [U_ADMIN]: 'admin', [U_PENDING]: 'pending', [U_SUSPENDED]: 'suspended', [U_NOROW]: ''
};
function defaultRoleResolver() {
  G._setRoleResolver(async ({ sub }) => ({ role: Object.prototype.hasOwnProperty.call(ROLE_BY_SUB, sub) ? ROLE_BY_SUB[sub] : '' }));
}
defaultRoleResolver();

const MIN_BODY = {
  'hse-agent': { question: '안전모 착용 의무 알려줘' },
  'jsa-analyze': { detailLevel: 'simple', meta: { taskName: '테스트 작업' }, photos: [] },
  'jsa-upgrade': { detailLevel: 'simple', text: '테스트용 기존 JSA 문서 원문입니다. 작업 전 위험요인과 안전대책을 적은 문서로 길이를 40자 이상으로 채웁니다.', photos: [], docImages: [] },
  'jsa-standard-analyze': { text: '테스트용 위험성평가 표준 문서 본문입니다. 빈도와 강도, 위험도 등급 기준이 표로 적혀 있습니다.', images: [] }
};
const IMG = (extra = {}) => Object.assign({ name: 'photo.jpg', mimeType: 'image/jpeg', data: 'AAAA' }, extra);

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
  const headers = Object.assign({ 'x-forwarded-for': opts.ip || '203.0.113.7' }, opts.headers || {});
  if (method === 'POST' && !('content-type' in Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])))) {
    headers['content-type'] = 'application/json';
  }
  const req = { method, url: '/api/' + route, headers, query: opts.query || {}, socket: { remoteAddress: '203.0.113.7' } };
  if ('body' in opts) req.body = opts.body;
  else if (method === 'POST') req.body = JSON.parse(JSON.stringify(MIN_BODY[route]));
  return req;
}
function memberAuth(sub, extra) { return GuardAuth.authHeader(Object.assign({ sub: sub || U_MEMBER }, extra || {})); }

async function call(route, opts = {}) {
  RL.resetAll();
  fetchLog = [];
  fetchMode = opts.fetchMode || 'fail';
  const req = opts.req || mkReq(route, opts);
  const res = mkRes();
  try { await HANDLERS[route](req, res); } catch (e) { res.thrown = String(e && e.stack || e); }
  return { route, status: res.statusCode, headers: res.headers, body: res.body, ended: res.ended, thrown: res.thrown, ai: aiCalls(), allFetch: fetchLog.slice() };
}

function signRaw(payload, opts = {}) {
  const header = Object.assign({ alg: 'HS256', typ: 'JWT' }, opts.header || {});
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const input = b64(header) + '.' + b64(payload);
  if (opts.alg === 'none') return input + '.';
  const secret = opts.secret || GuardAuth.SECRET;
  return input + '.' + crypto.createHmac('sha256', secret).update(input).digest('base64url');
}
function claims(over = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  return Object.assign({
    sub: U_MEMBER, role: 'authenticated', aud: GuardAuth.AUD, iss: GuardAuth.ISS,
    iat: nowSec - 60, exp: nowSec + 3600
  }, over);
}

/* ================================================================ 0. 정적 */
section('0. 정적 확인 — CORS * 제거 · 공통 관문 연결');
for (const f of ['hse-agent', 'jsa-analyze', 'jsa-upgrade', 'jsa-standard-analyze']) {
  const s = fs.readFileSync(path.join(ROOT, 'api', f + '.js'), 'utf8');
  check('api/' + f + '.js — Access-Control-Allow-Origin * 없음', !/Access-Control-Allow-Origin['"]\s*,\s*['"]\*['"]/.test(s));
  check('api/' + f + '.js — G.enter · G.authorize · G.validate 연결',
    /G\.enter\(req, res/.test(s) && /G\.authorize\(req, res/.test(s) && /G\.validate\(/.test(s));
}
{
  const s = fs.readFileSync(path.join(ROOT, 'api/ai-health.js'), 'utf8');
  check('api/ai-health.js — 기존 관리자 보호(adminAuthorized) 유지', /RL\.adminAuthorized\(req\)/.test(s));
  check('api/ai-health.js — ACAO 헤더를 설정하지 않음', !/setHeader\(\s*['"]Access-Control-Allow-Origin['"]/.test(s));
}

/* ================================================================ 1. Origin/CORS */
section('1. Origin / CORS');
setEnv({ HSE_ALLOWED_ORIGINS: 'https://app.example.test, https://ops.example.test' });
{
  const r = await call('jsa-analyze', { method: 'OPTIONS', headers: { origin: 'https://app.example.test' } });
  check('허용 Origin preflight → 204', r.status === 204 && r.ended, 'status=' + r.status);
  check('허용 Origin preflight — ACAO 반사', r.headers['access-control-allow-origin'] === 'https://app.example.test', r.headers['access-control-allow-origin']);
  check('허용 Origin preflight — Vary: Origin', /Origin/i.test(r.headers['vary'] || ''), r.headers['vary']);
  check('허용 Origin preflight — Authorization 허용 헤더 안내', /Authorization/i.test(r.headers['access-control-allow-headers'] || ''));
  check('preflight 는 인증 없이 통과(외부 AI 0)', r.ai.length === 0);
}
{
  const r = await call('jsa-analyze', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
  check('허용되지 않은 Origin preflight → 403', r.status === 403 && r.body && r.body.error === 'origin_not_allowed', 'status=' + r.status);
  check('거부 응답에 ACAO 없음', !r.headers['access-control-allow-origin']);
}
{
  const r = await call('jsa-analyze', { headers: Object.assign({ origin: 'https://evil.example' }, memberAuth()) });
  check('허용되지 않은 Origin POST → 403 (유효 토큰이어도)', r.status === 403 && r.body.error === 'origin_not_allowed', 'status=' + r.status);
  check('타 출처 403 — ACAO 없음', !r.headers['access-control-allow-origin']);
  check('타 출처 403 — 외부 AI 0회', r.ai.length === 0);
}
{
  const r = await call('jsa-analyze', { headers: Object.assign({ origin: 'https://app.example.test' }, memberAuth()) });
  check('허용 Origin + 정회원 토큰 → 관문 통과', r.status === 200, 'status=' + r.status + ' error=' + (r.body && r.body.error));
  check('허용 Origin 응답 — ACAO 반사', r.headers['access-control-allow-origin'] === 'https://app.example.test');
  check('허용 Origin 응답 — Vary: Origin', /Origin/i.test(r.headers['vary'] || ''));
  check('어느 응답에도 ACAO * 없음', JSON.stringify(r.headers) .indexOf('"*"') < 0 && r.headers['access-control-allow-origin'] !== '*');
}
{
  const r = await call('jsa-analyze', { headers: Object.assign({ origin: 'https://hse.example.test', host: 'hse.example.test', 'x-forwarded-proto': 'https' }, memberAuth()) });
  check('같은 출처(same-origin) 요청 → 통과', r.status === 200, 'status=' + r.status);
  check('같은 출처에는 ACAO 를 붙이지 않는다', !r.headers['access-control-allow-origin']);
  check('같은 출처 응답도 Vary: Origin', /Origin/i.test(r.headers['vary'] || ''));
}
{
  setEnv({ HSE_ALLOWED_ORIGINS: undefined });
  const r = await call('jsa-analyze', { headers: Object.assign({ origin: 'https://evil.example' }, memberAuth()) });
  check('허용 목록 미설정 → 타 출처 403 (fail-closed)', r.status === 403);
  const r2 = await call('jsa-analyze', { headers: Object.assign({ origin: 'https://hse.example.test', host: 'hse.example.test', 'x-forwarded-proto': 'https' }, memberAuth()) });
  check('허용 목록 미설정이어도 같은 출처는 통과', r2.status === 200, 'status=' + r2.status);
  setEnv({ HSE_ALLOWED_ORIGINS: 'https://app.example.test, https://ops.example.test' });
}
{
  const r = await call('jsa-analyze', { headers: { origin: 'null' } });
  check("Origin: null → 403", r.status === 403 && !r.headers['access-control-allow-origin']);
}
{
  const r = await call('jsa-analyze', { headers: { origin: 'https://app.example.test' } });
  check('허용 Origin + 토큰 없음 → 401 (Origin 은 인증이 아니다)', r.status === 401 && r.body.error === 'auth_required', 'status=' + r.status);
  check('401 응답에도 허용 Origin ACAO 반사', r.headers['access-control-allow-origin'] === 'https://app.example.test');
  check('토큰 없음 → 외부 AI 0회', r.ai.length === 0);
}
{
  const r = await call('hse-agent', { headers: { origin: 'https://app.example.test' }, body: { question: '안전모 의무' } });
  check('hse-agent 허용 Origin — 익명 내장 검색 허용', r.status === 200 && r.body && r.body.ok === true, 'status=' + r.status);
  check('hse-agent 허용 Origin ACAO 반사', r.headers['access-control-allow-origin'] === 'https://app.example.test');
  check('hse-agent 익명 — AI 호출 0회', r.ai.length === 0);
}

/* ================================================================ 2. JWT */
section('2. 서버 검증 Supabase JWT — 미인증/위조/만료 차단');
for (const route of JSA_ROUTES) {
  const r = await call(route, {});
  check(route + ' — 토큰 없음 → 401 auth_required', r.status === 401 && r.body && r.body.error === 'auth_required', 'status=' + r.status);
  check(route + ' — 토큰 없음 AI 호출 0회', r.ai.length === 0);
}
{
  const tok = GuardAuth.signToken({ sub: U_MEMBER });
  const r = await call('jsa-analyze', { query: { access_token: tok } });
  check('쿼리 ?access_token= 만으로는 401 (헤더 인증만)', r.status === 401 && r.ai.length === 0);
}
const badTokens = [
  ['위조 서명', signRaw(claims(), { secret: 'wrong-secret-not-real' })],
  ['alg none', signRaw(claims(), { alg: 'none' })],
  ['만료 토큰', signRaw(claims({ exp: Math.floor(Date.now() / 1000) - 10 }))],
  ['nbf 미래', signRaw(claims({ nbf: Math.floor(Date.now() / 1000) + 600 }))],
  ['issuer 불일치', signRaw(claims({ iss: 'https://other.invalid/auth/v1' }))],
  ['audience 불일치', signRaw(claims({ aud: 'anon' }))],
  ['role claim anon', signRaw(claims({ role: 'anon' }))],
  ['role claim service_role', signRaw(claims({ role: 'service_role' }))],
  ['sub 비UUID', signRaw(claims({ sub: 'not-a-uuid' }))],
  ['exp 없음', signRaw((() => { const c = claims(); delete c.exp; return c; })())],
  ['서명 조각 비움', signRaw(claims()).split('.').slice(0, 2).join('.') + '.'],
  ['헤더 깨짐', 'not-json.' + signRaw(claims()).split('.')[1] + '.AAAA']
];
for (const [label, tok] of badTokens) {
  const r = await call('jsa-analyze', { headers: { authorization: 'Bearer ' + tok } });
  check('JSA — ' + label + ' → 401 invalid_token', r.status === 401 && r.body && r.body.error === 'invalid_token', 'status=' + r.status);
  if (label === '위조 서명') check('위조 토큰 — 외부 AI 0회', r.ai.length === 0);
}
{
  const r = await call('jsa-analyze', { headers: { authorization: 'Basic abc' } });
  check('Bearer 아닌 Authorization → 401', r.status === 401, 'status=' + r.status);
  const r2 = await call('jsa-analyze', { headers: { authorization: 'Bearer' } });
  check('Bearer 빈 토큰 → 401', r2.status === 401, 'status=' + r2.status);
}
{
  const r = await call('jsa-analyze', { headers: { authorization: 'Bearer ' + signRaw(claims(), { secret: 'wrong' }) }, body: { detailLevel: 'simple', meta: { taskName: 'x' }, photos: [] } });
  check('위조 토큰 + 정상 본문 → 401 이고 AI 0회', r.status === 401 && r.ai.length === 0);
}
/* 서버 판정 역할 */
for (const route of JSA_ROUTES) {
  const rPending = await call(route, { headers: memberAuth(U_PENDING) });
  check(route + ' — pending 등급 → 403 forbidden_role', rPending.status === 403 && rPending.body.error === 'forbidden_role', 'status=' + rPending.status);
  check(route + ' — pending AI 0회', rPending.ai.length === 0);
  const rSusp = await call(route, { headers: memberAuth(U_SUSPENDED) });
  check(route + ' — suspended 등급 → 403', rSusp.status === 403 && rSusp.body.error === 'forbidden_role');
  const rNoRow = await call(route, { headers: memberAuth(U_NOROW) });
  check(route + ' — 등급 행 없음 → 403 (fail-closed)', rNoRow.status === 403);
  const rMember = await call(route, { headers: memberAuth(U_MEMBER) });
  check(route + ' — member 등급 → 관문 통과(200)', rMember.status === 200 && rMember.ai.length === 0, 'status=' + rMember.status + ' error=' + (rMember.body && rMember.body.error));
  const rAdmin = await call(route, { headers: memberAuth(U_ADMIN) });
  check(route + ' — admin 등급 → 관문 통과(200)', rAdmin.status === 200, 'status=' + rAdmin.status);
}
{
  G._setRoleResolver(() => ({ unavailable: true }));
  const r = await call('jsa-analyze', { headers: memberAuth() });
  check('등급 조회 불가 → 503 auth_unavailable (fail-closed)', r.status === 503 && r.body.error === 'auth_unavailable' && r.ai.length === 0, 'status=' + r.status);
  defaultRoleResolver();
}
{
  setEnv({ SUPABASE_JWT_SECRET: undefined, SUPABASE_JWKS: undefined });
  const r = await call('jsa-analyze', { headers: memberAuth() });
  check('서버에 JWT 검증 설정 없음 → 503 auth_unavailable', r.status === 503 && r.body.error === 'auth_unavailable' && r.ai.length === 0, 'status=' + r.status);
  restoreBaseEnv();
  defaultRoleResolver();
}
/* 클라이언트 임의 헤더로 권한 부여 금지 */
{
  const spoof = { 'x-hse-role': 'super_admin', 'x-user-id': U_ADMIN, 'x-supabase-role': 'super_admin', 'x-hse-session': 'abcdefgh12345678', 'x-role': 'admin' };
  const rNo = await call('jsa-analyze', { headers: spoof });
  check('권한 헤더만 보내도 JSA 401', rNo.status === 401 && rNo.ai.length === 0);
  const rP = await call('jsa-analyze', { headers: Object.assign({}, spoof, memberAuth(U_PENDING)) });
  check('pending 토큰 + x-hse-role: super_admin → 여전히 403', rP.status === 403 && rP.body.error === 'forbidden_role');
  const rAnon = await call('hse-agent', { headers: spoof, body: { question: '안전모 의무' } });
  check('hse-agent 헤더만으로는 AI 허용 안 됨(내장 검색만)', rAnon.status === 200 && rAnon.body.llm.provider === 'builtin' && rAnon.ai.length === 0);
}

/* 비대칭 서명(JWKS) 검증 — RS256·ES256 */
section('2-1. 비대칭 서명(JWKS) — RS256·ES256');
{
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = claims({ iat: nowSec - 60, exp: nowSec + 3600 });
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwkR = rsa.publicKey.export({ format: 'jwk' });
  jwkR.kid = 'test-kid-rsa'; jwkR.alg = 'RS256'; jwkR.use = 'sig';
  setEnv({ SUPABASE_JWKS: JSON.stringify({ keys: [jwkR] }), SUPABASE_JWT_SECRET: undefined });
  const hR = { alg: 'RS256', typ: 'JWT', kid: 'test-kid-rsa' };
  const iR = enc(hR) + '.' + enc(payload);
  const sR = crypto.sign('sha256', Buffer.from(iR), rsa.privateKey).toString('base64url');
  const vR = G.verifyJwt(iR + '.' + sR);
  check('RS256 JWKS 서명 검증 통과', vR.ok === true && vR.claims.sub === U_MEMBER);
  const hWrong = { alg: 'RS256', typ: 'JWT', kid: 'other-kid' };
  const iW = enc(hWrong) + '.' + enc(payload);
  const sW = crypto.sign('sha256', Buffer.from(iW), rsa.privateKey).toString('base64url');
  check('알 수 없는 kid → 거부', G.verifyJwt(iW + '.' + sW).ok === false);
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwkE = ec.publicKey.export({ format: 'jwk' });
  jwkE.kid = 'test-kid-ec'; jwkE.alg = 'ES256'; jwkE.use = 'sig';
  setEnv({ SUPABASE_JWKS: JSON.stringify({ keys: [jwkE] }) });
  const hE = { alg: 'ES256', typ: 'JWT', kid: 'test-kid-ec' };
  const iE = enc(hE) + '.' + enc(payload);
  const sE = crypto.sign('sha256', Buffer.from(iE), { key: ec.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  check('ES256 JWKS 서명 검증 통과', G.verifyJwt(iE + '.' + sE).ok === true);
  restoreBaseEnv();
  defaultRoleResolver();
}

/* ================================================================ 3. hse-agent 계약 */
section('3. hse-agent — 익명 HSE 검색 체험 계약');
{
  const r = await call('hse-agent', { body: { question: '안전모 착용 의무 알려줘' } });
  check('익명(기본 정책) — 200 내장 검색 응답', r.status === 200 && r.body && r.body.ok === true && r.body.engine === 'builtin', 'status=' + r.status);
  check('익명 기본 정책 — AI 호출 0회', r.ai.length === 0);
  check('익명 기본 정책 — llm.reason=ai_requires_login', r.body.llm && r.body.llm.reason === 'ai_requires_login', r.body.llm && r.body.llm.reason);
  check('익명 기본 정책 — 기존 응답 구조(ok·answer·legal·tabs) 유지', !!(r.body.answer && Array.isArray(r.body.answer.bullets) && Array.isArray(r.body.legal) && r.body.tabs));
  check('로그인 안내 note 포함', (r.body.notes || []).some((n) => /로그인 후/.test(n)));
}
{
  setEnv({ HSE_AGENT_ANON_AI: 'allow', GEMINI_API_KEY: 'test-fake-key-not-real' });
  const r = await call('hse-agent', { body: { question: '안전모 착용 의무 알려줘' }, fetchMode: 'ok:agent' });
  check("HSE_AGENT_ANON_AI='allow' → 익명 AI 허용(명시 결정 시)", r.status === 200 && r.body.llm && r.body.llm.provider === 'gemini', 'provider=' + (r.body.llm && r.body.llm.provider));
  check("'allow' — 공급자 호출 발생", r.ai.length >= 1);
  restoreBaseEnv();
  defaultRoleResolver();
}
{
  const r = await call('hse-agent', { headers: { authorization: 'Bearer ' + signRaw(claims(), { secret: 'wrong' }) }, body: { question: '안전모 의무' } });
  check('hse-agent 위조 토큰 → 401 (익명으로 내려가지 않음)', r.status === 401 && r.body.error === 'invalid_token' && r.ai.length === 0);
  setEnv({ GEMINI_API_KEY: 'test-fake-key-not-real' });
  const r2 = await call('hse-agent', { headers: memberAuth(U_MEMBER), body: { question: '안전모 의무' }, fetchMode: 'ok:agent' });
  check('hse-agent 정회원 토큰 → AI 경로 허용', r2.status === 200 && r2.body.llm.provider === 'gemini' && r2.ai.length >= 1, 'provider=' + (r2.body.llm && r2.body.llm.provider));
  const r3 = await call('hse-agent', { headers: memberAuth(U_PENDING), body: { question: '안전모 의무' } });
  check('hse-agent pending 토큰 → AI 불가(내장 검색만)', r3.status === 200 && r3.body.llm.provider === 'builtin' && r3.ai.length === 0);
  setEnv({ GEMINI_API_KEY: 'test-fake-key-not-real' });
  const r4 = await call('hse-agent', { method: 'GET', query: { q: '안전모 착용 의무' }, headers: {} });
  check('hse-agent GET 익명 → 200 내장 검색(AI 0)', r4.status === 200 && r4.body.llm.reason === 'ai_requires_login' && r4.ai.length === 0);
  const r5 = await call('hse-agent', { method: 'GET', query: { q: '안전모 착용 의무' }, headers: { authorization: 'Bearer ' + signRaw(claims(), { secret: 'wrong' }) } });
  check('hse-agent GET 위조 토큰 → 401', r5.status === 401);
  restoreBaseEnv();
  defaultRoleResolver();
}

/* ================================================================ 4. 입력 검증 */
section('4. Content-Type · 스키마 · 텍스트/이미지 상한');
for (const route of Object.keys(HANDLERS)) {
  const r = await call(route, { headers: Object.assign({ 'content-type': 'text/plain' }, memberAuth()) });
  check(route + ' — Content-Type text/plain → 415', r.status === 415 && r.body.error === 'unsupported_media_type' && r.ai.length === 0, 'status=' + r.status);
  const r2 = await call(route, { headers: Object.assign({ 'content-type': '' }, memberAuth()) });
  check(route + ' — Content-Type 없음 → 415', r2.status === 415 && r2.ai.length === 0);
}
{
  const r = await call('jsa-analyze', { headers: Object.assign({ 'content-type': 'application/json; charset=utf-8' }, memberAuth()) });
  check('application/json; charset=utf-8 → 통과(200)', r.status === 200 && r.body.error === 'no_key', 'status=' + r.status + ' error=' + (r.body && r.body.error));
}
{
  const r = await call('jsa-analyze', { headers: memberAuth(), body: '{"detailLevel":' });
  check('jsa-analyze 깨진 JSON → 400 invalid_json', r.status === 400 && r.body.error === 'invalid_json' && r.ai.length === 0, 'status=' + r.status);
  const r2 = await call('hse-agent', { headers: memberAuth(), body: '{"question":' });
  check('hse-agent 깨진 JSON → 400 invalid_json', r2.status === 400 && r2.body.error === 'invalid_json' && r2.ai.length === 0);
}
/* hse-agent */
{
  const cases = [
    ['질문 301자', { question: '가'.repeat(301) }, 'question_too_long'],
    ['질문 빈 값', { question: '   ' }, 'missing_question'],
    ['질문 타입 오류', { question: 123 }, 'invalid_schema'],
    ['history 51개', { question: '안전모', history: Array.from({ length: 51 }, () => 'x') }, 'too_many_history'],
    ['history 항목 타입 오류', { question: '안전모', history: [{ role: 'user', text: 123 }] }, 'invalid_schema'],
    ['userKey provider 오류', { question: '안전모', userKey: { provider: 'evil', apiKey: '12345678' } }, 'invalid_user_key'],
    ['userKey apiKey 공백', { question: '안전모', userKey: { provider: 'gemini', apiKey: 'abc def gh' } }, 'invalid_user_key'],
    ['본문 배열', [], 'invalid_body']
  ];
  for (const [label, body, err] of cases) {
    const r = await call('hse-agent', { headers: memberAuth(), body });
    check('hse-agent 스키마 — ' + label + ' → 400 ' + err, r.status === 400 && r.body.error === err && r.ai.length === 0, 'status=' + r.status + ' err=' + (r.body && r.body.error));
  }
  /* 기존 계약 — 배열이 아닌 history 는 오류가 아니라 무시한다 */
  const rWeird = await call('hse-agent', { headers: memberAuth(), body: { question: '안전모 착용 의무', history: 'not-an-array' } });
  check('hse-agent history 비배열 → 기존 계약대로 무시(200)', rWeird.status === 200 && rWeird.body.ok === true && rWeird.ai.length === 0, 'status=' + rWeird.status);
}
/* jsa-analyze */
{
  const manyPhotos = { detailLevel: 'simple', meta: { taskName: '작업' }, photos: Array.from({ length: 6 }, () => IMG()) };
  const r = await call('jsa-analyze', { headers: memberAuth(), body: manyPhotos });
  check('jsa-analyze 사진 6장 → 400 too_many_photos, AI 0', r.status === 400 && r.body.error === 'too_many_photos' && r.ai.length === 0);
  const video9 = { detailLevel: 'simple', meta: { taskName: '작업' }, sourceType: 'video', photos: Array.from({ length: 9 }, () => IMG()) };
  const r2 = await call('jsa-analyze', { headers: memberAuth(), body: video9 });
  check('jsa-analyze 영상 프레임 9장 → 400, AI 0', r2.status === 400 && r2.ai.length === 0);
  const imgCases = [
    ['mime 거부', IMG({ mimeType: 'text/plain' }), 'invalid_image'],
    ['base64 아님', IMG({ data: '@@@@' }), 'invalid_image'],
    ['빈 데이터', IMG({ data: '' }), 'invalid_image'],
    ['상한 초과', IMG({ data: 'A'.repeat(2400004) }), 'invalid_image'],
    ['이름 초과', IMG({ name: 'x'.repeat(201) }), 'invalid_image']
  ];
  for (const [label, im, err] of imgCases) {
    const r3 = await call('jsa-analyze', { headers: memberAuth(), body: { detailLevel: 'simple', meta: { taskName: '작업' }, photos: [im] } });
    check('jsa-analyze 이미지 — ' + label + ' → 400 ' + err + ', AI 0', r3.status === 400 && r3.body.error === err && r3.ai.length === 0, 'status=' + r3.status + ' err=' + (r3.body && r3.body.error));
  }
  const schemaCases = [
    ['detailLevel 오류', { detailLevel: 'ultra', meta: { taskName: '작업' }, photos: [] }, 'invalid_detail_level'],
    ['sourceType 오류', { sourceType: 'audio', meta: { taskName: '작업' }, photos: [] }, 'invalid_source_type'],
    ['mode 오류', { mode: 'batch', meta: { taskName: '작업' }, photos: [] }, 'invalid_mode'],
    ['eval 배열', { detailLevel: 'simple', meta: { taskName: '작업' }, photos: [], eval: [] }, 'invalid_schema'],
    ['meta 문자열 아님', { detailLevel: 'simple', meta: { taskName: { a: 1 } }, photos: [] }, 'invalid_schema'],
    ['사진 없이 작업명 없음', { detailLevel: 'simple', meta: {}, photos: [] }, 'missing_input'],
    ['분리 문서 120,001자', { mode: 'split', sourceText: '가'.repeat(120001) }, 'text_too_long'],
    ['분리 문서 photos 포함', { mode: 'split', sourceText: '작업 목록', photos: [IMG()] }, 'invalid_schema']
  ];
  for (const [label, body, err] of schemaCases) {
    const r4 = await call('jsa-analyze', { headers: memberAuth(), body });
    check('jsa-analyze 스키마 — ' + label + ' → 400 ' + err + ', AI 0', r4.status === 400 && r4.body.error === err && r4.ai.length === 0, 'status=' + r4.status + ' err=' + (r4.body && r4.body.error));
  }
  const rSplit = await call('jsa-analyze', { headers: memberAuth(), body: { mode: 'split', sourceText: '1. 펌프 점검\n2. 배관 용접\n3. 밸브 교체' } });
  check('jsa-analyze 분리(정회원, 키 없음) → 규칙 기반 200', rSplit.status === 200 && rSplit.body.ok === true && rSplit.body.splitBy === 'rule' && rSplit.ai.length === 0, 'status=' + rSplit.status + ' splitBy=' + (rSplit.body && rSplit.body.splitBy));
}
/* jsa-upgrade */
{
  const cases = [
    ['문서 이미지 6장', { text: '가'.repeat(50), docImages: Array.from({ length: 6 }, () => IMG()) }, 'too_many_doc_images'],
    ['현장 사진 4장', { text: '가'.repeat(50), photos: Array.from({ length: 4 }, () => IMG()) }, 'too_many_photos'],
    ['원문 없음', { text: '짧음', docImages: [] }, 'missing_text'],
    ['원문 80,001자', { text: '가'.repeat(80001) }, 'text_too_long'],
    ['문서 이미지 형식 오류', { text: '가'.repeat(50), docImages: [IMG({ mimeType: 'application/pdf' })] }, 'invalid_image'],
    ['detailLevel 오류', { text: '가'.repeat(50), detailLevel: 'max' }, 'invalid_detail_level']
  ];
  for (const [label, body, err] of cases) {
    const r = await call('jsa-upgrade', { headers: memberAuth(), body });
    check('jsa-upgrade 스키마 — ' + label + ' → 400 ' + err + ', AI 0', r.status === 400 && r.body.error === err && r.ai.length === 0, 'status=' + r.status + ' err=' + (r.body && r.body.error));
  }
}
/* jsa-standard-analyze */
{
  const cases = [
    ['이미지 3장', { text: '가'.repeat(100), images: Array.from({ length: 3 }, () => IMG()) }, 'too_many_images'],
    ['본문 30,001자', { text: '가'.repeat(30001), images: [] }, 'text_too_long'],
    ['이미지 base64 오류', { text: '', images: [IMG({ data: '###' })] }, 'invalid_image'],
    ['본문·이미지 없음', { text: '짧음', images: [] }, 'missing_text'],
    ['images 배열 아님', { text: '가'.repeat(100), images: 'x' }, 'invalid_schema']
  ];
  for (const [label, body, err] of cases) {
    const r = await call('jsa-standard-analyze', { headers: memberAuth(), body });
    check('jsa-standard-analyze 스키마 — ' + label + ' → 400 ' + err + ', AI 0', r.status === 400 && r.body.error === err && r.ai.length === 0, 'status=' + r.status + ' err=' + (r.body && r.body.error));
  }
}
/* 본문 크기 413 */
{
  const big = { meta: { taskName: 'x' }, blob: 'a'.repeat(7 * 1024 * 1024) };
  const r = await call('jsa-analyze', { req: mkReq('jsa-analyze', { headers: { 'content-type': 'application/json' }, body: big }) });
  check('jsa-analyze 6MB 초과 → 413, AI 0', r.status === 413 && r.body.error === 'payload_too_large' && r.ai.length === 0, 'status=' + r.status);
}

/* ================================================================ 5. 로그 */
section('5. 로그 — 토큰·질문·사진·키 원문 금지');
{
  const logs = [];
  const origWarn = console.warn, origLog = console.log, origErr = console.error;
  console.warn = (...a) => logs.push(a.join(' '));
  console.log = (...a) => logs.push(a.join(' '));
  console.error = (...a) => logs.push(a.join(' '));
  const fakeToken = signRaw(claims(), { secret: 'wrong-secret-value-never-log' });
  const secretQuestion = '로그검사비밀질문텍스트999';
  const secretPhoto = 'QkJCQkJCQkJCQkJCQkJCQkJC';
  const fakeUserKey = 'user-fake-api-key-should-not-appear';
  await call('jsa-analyze', { headers: Object.assign({ origin: 'https://evil.example' }, memberAuth()) });
  await call('jsa-analyze', { headers: { authorization: 'Bearer ' + fakeToken }, body: { detailLevel: 'simple', meta: { taskName: secretQuestion }, photos: [IMG({ data: secretPhoto })] } });
  await call('hse-agent', { headers: memberAuth(), body: { question: secretQuestion, userKey: { provider: 'gemini', apiKey: fakeUserKey } }, fetchMode: 'fail' });
  await call('jsa-analyze', { headers: memberAuth(), body: { detailLevel: 'simple', meta: { taskName: secretQuestion }, photos: [] }, fetchMode: 'fail' });
  console.warn = origWarn; console.log = origLog; console.error = origErr;
  const all = logs.join('\n');
  check('로그에 토큰 문자열이 없다', !all.includes(fakeToken) && !all.includes('wrong-secret-value-never-log'));
  check('로그에 질문·본문 원문이 없다', !all.includes(secretQuestion));
  check('로그에 사진 base64 가 없다', !all.includes(secretPhoto));
  check('로그에 사용자 API 키가 없다', !all.includes(fakeUserKey));
  check('실패 로그는 사유 코드·가린 IP 만 남긴다', /\[security\] ai guard denied/.test(all) && /203\.0\.x\.x/.test(all));
}

/* ================================================================ 6. 회귀 — 정상 인증 응답 계약 */
section('6. 회귀 — 인증된 정상 요청 응답 계약 · ai-health 관리자 보호');
{
  setEnv({ GEMINI_API_KEY: 'test-fake-key-not-real', GROQ_API_KEY: undefined, OPENROUTER_API_KEY: undefined });
  const r = await call('jsa-analyze', { headers: memberAuth(), fetchMode: 'ok:analyze' });
  check('jsa-analyze 정회원+정상요청 → 200 ok:true provider:gemini', r.status === 200 && r.body.ok === true && r.body.provider === 'gemini', 'status=' + r.status + ' provider=' + (r.body && r.body.provider));
  check('jsa-analyze 응답 계약(result·detailLevel·usage) 유지',
    !!(r.body.result && Array.isArray(r.body.result.phases) && r.body.detailLevel === 'simple' && r.body.usage && r.body.usage.photos === 0));
  check('jsa-analyze — 공급자 1회 이상 호출', r.ai.length >= 1);

  fetchMode = 'ok:upgrade';
  const u = await call('jsa-upgrade', { headers: memberAuth(), fetchMode: 'ok:upgrade' });
  check('jsa-upgrade 정회원+정상요청 → 200 ok:true provider:gemini', u.status === 200 && u.body.ok === true && u.body.provider === 'gemini', 'status=' + u.status + ' provider=' + (u.body && u.body.provider));
  check('jsa-upgrade 응답 계약(result.upgraded·usage) 유지', !!(u.body.result && u.body.result.upgraded && u.body.usage && Array.isArray(u.body.result.upgraded.flowSteps)));

  const s = await call('jsa-standard-analyze', { headers: memberAuth(), fetchMode: 'ok:standard' });
  check('jsa-standard-analyze 정회원+정상요청 → 200 ok:true rules', s.status === 200 && s.body.ok === true && !!s.body.rules && s.body.rules.technique.name === '빈도×강도', 'status=' + s.status + ' error=' + (s.body && s.body.error));
  check('jsa-standard-analyze 응답 계약(rules·headings) 유지', !!(s.body.rules && Array.isArray(s.body.headings) && s.body.provider === 'gemini'));

  const a = await call('hse-agent', { headers: memberAuth(), body: { question: '안전모 착용 의무 알려줘' }, fetchMode: 'ok:agent' });
  check('hse-agent 정회원+정상요청 → 200 provider:gemini', a.status === 200 && a.body.ok === true && a.body.llm && a.body.llm.provider === 'gemini', 'provider=' + (a.body.llm && a.body.llm.provider));
  check('hse-agent 응답 계약(answer.markdown·legal·tabs) 유지', !!(a.body.answer && typeof a.body.answer.markdown === 'string' && Array.isArray(a.body.legal) && a.body.tabs));
  restoreBaseEnv();
  defaultRoleResolver();
}
{
  /* ai-health 관리자 보호 회귀 */
  setEnv({ AI_HEALTH_KEY: 'test-health-key-not-real' });
  RL.resetAll();
  const res = mkRes();
  await health(Object.assign({ url: '/api/ai-health', socket: { remoteAddress: '203.0.113.9' } }, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ai-health-key': 'wrong' }, body: {} }), res);
  check('ai-health 잘못된 관리자 키 → 401', res.statusCode === 401, 'status=' + res.statusCode);
  RL.resetAll();
  const res2 = mkRes();
  await health({ method: 'POST', headers: { 'content-type': 'application/json', 'x-ai-health-key': 'test-health-key-not-real' }, body: {}, socket: { remoteAddress: '203.0.113.10' } }, res2);
  check('ai-health 올바른 관리자 키 → 200', res2.statusCode === 200 && res2.body.ok === true, 'status=' + res2.statusCode);
  restoreBaseEnv();
}
{
  /* 비-AI 공개 정보 검색 API 는 이번 변경에서 건드리지 않았다 */
  for (const f of ['law-search.js', 'kosha-guide.js', 'chem-search.js', 'live-news.js', 'edu-tts.js']) {
    const s = fs.readFileSync(path.join(ROOT, 'api', f), 'utf8');
    check('api/' + f + ' — 보안 관문 강제 없음(공개 조회 유지)', !/require\('\.\/_guard'\)/.test(s));
  }
}
{
  /* 정적 클라이언트 연결 — 로그인 토큰 헤더가 AI 호출 4곳에 실린다 */
  const authJs = fs.readFileSync(path.join(ROOT, 'js/auth.js'), 'utf8');
  check('js/auth.js — HSEAuth.authHeaders 노출', /authHeaders:\s*function/.test(authJs) && /Authorization: 'Bearer ' \+ t/.test(authJs));
  for (const rel of ['js/jsa.js', 'js/jsa-p45.js', 'js/jsa-eval.js', 'agent.js']) {
    const s = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    check(rel + ' — authHeaders() 로 Authorization 첨부', /authHeaders\(\)/.test(s) && /HSEAuth\.authHeaders/.test(s));
  }
}

/* ------------------------------ 정리 ------------------------------ */
for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
for (const [k, v] of Object.entries(savedEnv)) process.env[k] = v;
G._resetRoleResolver();
console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
console.log('==============================================');
process.exit(failed ? 1 : 0);
