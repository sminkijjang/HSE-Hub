/**
 * SEC-06 FIX-02 — DEF-SEC06-05 (서버 응답의 무이미지 사진 근거 오표시 방지) 독립 회귀 테스트 (오프라인 전용)
 *
 *   node tests/ai-privacy-sec06-fix2.test.mjs
 *
 * 실제 전송 이미지가 0장인 정상 텍스트 요청에서 스텁 공급자가 사진 관찰 표현(observed)·사진 파일명(evidence)을
 * 돌려주더라도 서버가 이를 그대로 사실처럼 돌려주지 않는지 확인한다.
 *  - jsa-analyze: 무이미지 요청 → 프롬프트에 무이미지 지시 포함 · 행 evidence='입력정보 기반' 강제 ·
 *      observed 의 사진 관찰 표현 제거 · 응답 basis='text' · result.basis='text'
 *  - jsa-upgrade: 무이미지 텍스트 진단 → 프롬프트에 무이미지 지시 포함 · 사진 파일명 evidence → '기존 문서' ·
 *      응답 basis='text' · result.basis='text'
 * 실제 DB·AI API·네트워크를 호출하지 않는다(loopback 합성 저장소 + fetch 스텁 + 합성 JWT).
 * 여기의 값은 모두 테스트용 가짜 값이다.
 */
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

let passed = 0, failed = 0;
const failures = [];
const check = (label, cond, detail = '') => {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
};
const section = (t) => console.log('\n■ ' + t);

const GuardAuth = require(path.join(ROOT, 'tests/helpers/sec05a-test-auth.cjs'));
const { startStore } = require(path.join(ROOT, 'tests/helpers/sec05b-store-server.cjs'));

const STORE_KEY = 'sec06-fix2-test-service-key-not-real';
const HASH_SECRET = 'sec06-fix2-test-only-hash-secret-not-real-1234567890';
const store = await startStore({ key: STORE_KEY });
const storeUrl = store.url;
const U_MEMBER = '00000000-0000-4000-8000-000000000022';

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
  GEMINI_API_KEY: 'sec06-fix2-gemini-key-not-real',
  GROQ_API_KEY: 'sec06-fix2-groq-key-not-real',
  OPENROUTER_API_KEY: 'sec06-fix2-openrouter-key-not-real',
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

/* 스텁 공급자 응답 — 일부러 사진 관찰 표현(observed)과 사진 파일명(evidence)을 담는다 */
const ANALYZE_MISBEHAVING = {
  summary: '테스트 작업개요', flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: '작업장 확인', hazard: '전도', measure: '정리정돈', evidence: 'STUB_IMG_1.jpg' }] },
    { phase: '2. 작업시', rows: [{ task: '본작업', hazard: '협착', measure: '방호덮개', evidence: 'STUB_IMG_2.jpg' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '정리', hazard: '재가동', measure: '확인 후 재가동', evidence: '' }] }
  ],
  observed: ['사진에서 확인된 작업자가 안전모를 착용하지 않음', '사진 속 작업대 주변 정리가 안 됨'],
  needCheck: ['현장에서 보호구 착용 확인'], ppe: ['안전모'], tools: ['렌치']
};
const UPGRADE_MISBEHAVING = {
  diagnosis: { summary: '테스트 진단 요약입니다.', missingSteps: [], weakHazards: [], weakControls: [], improvements: [] },
  upgraded: {
    meta: { docTitle: '테스트 JSA', processName: '공정', equipment: '설비', ppe: [], tools: [], jobSummary: '작업' },
    flowSteps: ['1. 준비'],
    items: [
      { phase: '1. 작업전', work: '사진 기준 확인', hazard: '전도', control: '정리', evidence: 'IMG_9.jpg', needCheck: false },
      { phase: '2. 작업시', work: '본작업', hazard: '협착', control: '방호', evidence: '기존 문서 + 보완', needCheck: false }
    ]
  }
};

const realFetch = global.fetch;
let fetchLog = [];
function classifyUrl(u) {
  if (/generativelanguage\.googleapis\.com/.test(u)) return 'gemini';
  if (/api\.groq\.com/.test(u)) return 'groq';
  if (/openrouter\.ai/.test(u)) return 'openrouter';
  if (/api\.openai\.com/.test(u)) return 'openai';
  return 'other';
}
function providerReply(cls, bodyText) {
  const text = bodyText.indexOf('JSA(작업안전분석) 개선 전문가') >= 0
    ? JSON.stringify(UPGRADE_MISBEHAVING)
    : JSON.stringify(ANALYZE_MISBEHAVING);
  if (cls === 'gemini') return JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] });
  return JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
}
global.fetch = async (url, opts) => {
  const u = String(url);
  if (u.indexOf(storeUrl) === 0) return realFetch(url, opts);
  const cls = classifyUrl(u);
  const bodyText = String((opts && opts.body) || '');
  fetchLog.push({ url: u, cls, bodyText, bodyBytes: Buffer.byteLength(bodyText) });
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
const HANDLERS = {
  'jsa-analyze': require(path.join(ROOT, 'api/jsa-analyze.js')),
  'jsa-upgrade': require(path.join(ROOT, 'api/jsa-upgrade.js'))
};
G._setRoleResolver(async () => ({ role: 'member' }));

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
function signJwt() {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: U_MEMBER, role: 'authenticated', aud: GuardAuth.AUD, iss: GuardAuth.ISS, iat: now - 60, exp: now + 3600 };
  const input = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(payload);
  return input + '.' + crypto.createHmac('sha256', GuardAuth.SECRET).update(input).digest('base64url');
}
async function call(apiRoute, body) {
  RL.resetAll();
  fetchLog = [];
  const req = {
    method: 'POST', url: '/api/' + apiRoute,
    headers: { 'x-forwarded-for': '203.0.113.19', 'content-type': 'application/json', Authorization: 'Bearer ' + signJwt() },
    query: {}, body, socket: { remoteAddress: '203.0.113.19' }
  };
  const res = mkRes();
  try { await HANDLERS[apiRoute](req, res); } catch (e) { res.thrown = String((e && e.stack) || e); }
  return { status: res.statusCode, body: res.body, thrown: res.thrown, ai: aiCalls() };
}

console.log('\n============================================================');
console.log(' SEC-06 FIX-02 — DEF-SEC06-05 무이미지 사진 근거 오표시 방지 (서버, 오프라인)');
console.log('============================================================');

section('1) jsa-analyze — 이미지 0장 텍스트 요청에 스텁이 사진 관찰·사진 파일명 근거를 반환');
applyEnv(BASE_ENV); store.reset();
{
  const r = await call('jsa-analyze', { detailLevel: 'simple', meta: { taskName: '컨베이어 롤러 청소', taskSummary: '작업 개요' }, photos: [] });
  const res = r.body || {};
  const rows = ((res.result && res.result.phases) || []).reduce((a, p) => a.concat(p.rows || []), []);
  check('무이미지 정상 텍스트 요청 → 200 ok · 공급자 호출 ≥1', r.status === 200 && res.ok === true && r.ai.length >= 1, 'status=' + r.status + ' ai=' + r.ai.length);
  check('공급자 실제 요청 본문에 무이미지 지시(첨부된 사진이 없다·observed 표현 금지) 포함', r.ai.length >= 1 && r.ai[0].bodyText.indexOf('첨부된 사진이 없다') >= 0 && r.ai[0].bodyText.indexOf('observed 에는') >= 0);
  check('응답 basis="text" · result.basis="text"', res.basis === 'text' && res.result && res.result.basis === 'text', JSON.stringify({ b: res.basis, rb: res.result && res.result.basis }));
  check('모든 행 evidence 가 "입력정보 기반" 으로 정정(스텁 STUB_IMG_1.jpg/STUB_IMG_2.jpg 제거)', rows.length === 3 && rows.every((x) => x.evidence === '입력정보 기반'), JSON.stringify(rows.map((x) => x.evidence)));
  check('observed 의 사진 관찰 표현 제거(사진→입력정보 · 추정 표현)', res.result && res.result.observed.length === 2 && res.result.observed.every((s) => s.indexOf('사진') < 0) && res.result.observed.some((s) => s.indexOf('입력정보에서 추정한') >= 0), JSON.stringify(res.result && res.result.observed));
  check('공급자 요청 본문에 전송하지 않은 이미지 파일명(STUB_IMG_1.jpg) 없음', r.ai.length >= 1 && r.ai[0].bodyText.indexOf('STUB_IMG_1.jpg') < 0);
}

section('2) jsa-upgrade — 이미지 0장 텍스트 진단에 스텁이 사진 파일명 evidence 를 반환');
applyEnv(BASE_ENV); store.reset();
{
  const UP_TEXT = '컨베이어 롤러 교체 작업. 전원을 차단하고 덮개를 열어 롤러를 교체한 뒤 덮개를 닫고 재가동한다. 작업자는 안전화와 장갑을 착용한다.';
  const r = await call('jsa-upgrade', { detailLevel: 'simple', text: UP_TEXT, docImages: [], photos: [] });
  const res = r.body || {};
  const items = ((res.result && res.result.upgraded && res.result.upgraded.items) || []).reduce((a, p) => a.concat(p.rows || []), []);
  check('무이미지 텍스트 업그레이드 → 200 ok · 공급자 호출 ≥1', r.status === 200 && res.ok === true && r.ai.length >= 1, 'status=' + r.status + ' ai=' + r.ai.length);
  check('공급자 실제 요청 본문에 무이미지 지시(첨부된 이미지가 없다·사진 파일명 금지) 포함', r.ai.length >= 1 && r.ai[0].bodyText.indexOf('첨부된 이미지가 없다') >= 0 && r.ai[0].bodyText.indexOf('evidence 는') >= 0);
  check('응답 basis="text" · result.basis="text"', res.basis === 'text' && res.result && res.result.basis === 'text', JSON.stringify({ b: res.basis, rb: res.result && res.result.basis }));
  check('사진 파일명 evidence(IMG_9.jpg) → "기존 문서" 로 정정', items.length === 2 && items[0].evidence === '기존 문서', JSON.stringify(items.map((x) => x.evidence)));
  check('정상 텍스트 근거("기존 문서 + 보완")는 그대로 보존', items.length === 2 && items[1].evidence === '기존 문서 + 보완');
  check('공급자 요청 본문에 전송하지 않은 이미지 파일명(IMG_9.jpg) 없음', r.ai.length >= 1 && r.ai[0].bodyText.indexOf('IMG_9.jpg') < 0);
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
