/**
 * SEC-06 FOLLOW-UP — 이미지 전송 안내 정합성 · 명시 동의 관문 서버 격리 모의 테스트 (오프라인)
 *
 *   node tests/sec06-followup-image-consent-server.test.mjs
 *
 * 대상: api/jsa-analyze.js · api/jsa-upgrade.js · api/jsa-standard-analyze.js · api/_privacy.js
 * 목적: 신규/기존/표준 문서 × 사진/영상 프레임/텍스트만 × 게스트(무인증)/회원 ×
 *       동의 없음/취소(클라이언트 몫)/위조 동의/위조 redaction 조합에서
 *       실제 코드가 이미지(inlineData·image_url)를 구성·차단·허용하는지 실측한다.
 *
 * 격리: 외부 네트워크 차단. fetch 스텁은 ①로컬 loopback 합성 쿼터 저장소만 실제로 호출하고
 *       ②공급자 주소는 합성 응답만 돌려주며(실제 요청 0) ③그 밖의 주소는 즉시 예외로 막는다.
 *       입력 데이터는 전부 테스트가 만든 가상 JPEG/PNG(base64)와 가상 문자열뿐이다.
 *       실제 AI·DB·운영 API·실제 고객/회사 이미지 사용 없음.
 *
 * 계약(수정 후 기대값):
 *   이미지가 하나라도 있으면 본문 imageConsent = { v:1, acknowledged:true, maskReviewed:true, images:<전송 이미지 수> }
 *   가 있어야만 외부 AI로 보낸다. 없거나 형식·개수가 다르면 422 image_consent_required(또는 mismatch),
 *   공급자 호출 0 · quota 예약 0 · 응답/로그에 이미지 바이트·원문 없음.
 *   텍스트만 있으면 imageConsent 없이도 기존대로 동작한다(텍스트 개인정보 가드는 그대로).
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
const observations = [];
const check = (label, cond, detail = '') => {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
};
const section = (t) => console.log('\n■ ' + t);

/* ------------------------------ 가짜 환경(loopback 전용) ------------------------------ */
const GuardAuth = require(path.join(ROOT, 'tests/helpers/sec05a-test-auth.cjs'));
const { startStore } = require(path.join(ROOT, 'tests/helpers/sec05b-store-server.cjs'));

const STORE_KEY = 'sec06-followup-test-service-key-not-real';
const HASH_SECRET = 'sec06-followup-test-hash-secret-not-real-1234567890';
const store = await startStore({ key: STORE_KEY });
const storeUrl = store.url;

const U_MEMBER = '00000000-0000-4000-8000-000000000031';
const U_ADMIN = '00000000-0000-4000-8000-000000000032';
const ROLE_BY_SUB = { [U_MEMBER]: 'member', [U_ADMIN]: 'admin' };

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
  GEMINI_API_KEY: 'sec06fu-test-gemini-key-not-real',
  GROQ_API_KEY: 'sec06fu-test-groq-key-not-real',
  OPENROUTER_API_KEY: 'sec06fu-test-openrouter-key-not-real',
  GEMINI_MODEL: 'gemini-3.6-flash',
  GROQ_MODEL: 'openai/gpt-oss-120b',
  OPENROUTER_MODEL: 'nvidia/nemotron-3.5-super-vl:free',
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
function baseEnv(overrides = {}) { applyEnv(Object.assign({}, BASE_ENV, overrides)); }

/* ------------------------------ 공급자 fetch 스텁(네트워크 차단) ------------------------------ */
const realFetch = global.fetch;
const STUB_HOSTS = new Set(['generativelanguage.googleapis.com', 'api.groq.com', 'openrouter.ai', 'api.openai.com']);
let fetchLog = [];
let blockedNetworkAttempts = [];

const ANALYZE_GOOD = {
  summary: '가상 작업 개요', flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: '가상 작업장 확인', hazard: '전도', measure: '정리정돈', evidence: '입력정보 기반' }] },
    { phase: '2. 작업시', rows: [{ task: '가상 본작업', hazard: '협착', measure: '방호덮개', evidence: '입력정보 기반' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '가상 정리', hazard: '재가동', measure: '확인 후 재가동', evidence: '입력정보 기반' }] }
  ],
  observed: [], needCheck: ['가상 확인'], ppe: ['안전모'], tools: ['렌치']
};
const UPGRADE_GOOD = {
  diagnosis: {
    summary: '가상 진단 요약입니다.', missingSteps: ['LOTO 절차'], weakHazards: ['협착 조건'], weakControls: ['복구 확인'],
    improvements: [{ before: '전원 차단', after: 'LOTO 걸고 무에너지 확인' }]
  },
  upgraded: {
    meta: { docTitle: '가상 JSA', processName: '가상 공정', equipment: '가상 설비', ppe: ['안전화'], tools: ['렌치'], jobSummary: '가상 작업' },
    flowSteps: ['1. 작업허가', '2. LOTO', '3. 작업', '4. 복구'],
    items: [
      { phase: '1. 작업전', work: 'LOTO', hazard: '재가동 끼임', control: '잠금·표지', evidence: '기존 문서' },
      { phase: '2. 작업시', work: '가상 본작업', hazard: '협착', control: '공구 사용', evidence: '기존 문서' }
    ]
  }
};
const STANDARD_GOOD = {
  technique: { key: 'freq_sev', name: '빈도×강도', source: '가상 표' },
  freq: { label: '빈도', items: [{ label: '1', desc: '드묾', score: '1' }] },
  sev: { label: '강도', items: [{ label: '1', desc: '경미', score: '1' }] },
  formula: '빈도 × 강도',
  grades: [{ label: '허용', min: '1', max: '2', action: '현행 유지' }],
  cutoff: '', residual: 'yes', columns: ['구분', '작업내용', '빈도', '강도', '위험도'], notes: [], missing: []
};
function classifyUrl(u) {
  if (/generativelanguage\.googleapis\.com/.test(u)) return 'gemini';
  if (/api\.groq\.com/.test(u)) return 'groq';
  if (/openrouter\.ai/.test(u)) return 'openrouter';
  if (/api\.openai\.com/.test(u)) return 'openai';
  return 'other';
}
function providerKindFromBody(bodyText) {
  if (bodyText.indexOf('문서 구조 분석 보조') >= 0) return 'split';
  if (bodyText.indexOf('JSA(작업안전분석) 개선 전문가') >= 0) return 'upgrade';
  if (bodyText.indexOf('JSA(작업안전분석) 초안 작성 보조') >= 0) return 'analyze';
  if (bodyText.indexOf('위험성평가 지침·표준 문서를 읽고') >= 0) return 'standard';
  return 'agent';
}
function providerReply(kind, cls) {
  let text = '가상 응답';
  if (kind === 'split') text = JSON.stringify({ tasks: [], note: '' });
  else if (kind === 'upgrade') text = JSON.stringify(UPGRADE_GOOD);
  else if (kind === 'analyze') text = JSON.stringify(ANALYZE_GOOD);
  else if (kind === 'standard') text = JSON.stringify(STANDARD_GOOD);
  if (cls === 'gemini') return JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] });
  return JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
}
/* 한 요청에 실제로 실린 이미지 바이트(가상 base64) 수를 센다 — Gemini inlineData / OpenAI 호환 image_url */
function countSentImageParts(bodyText) {
  let n = 0;
  try {
    const j = JSON.parse(bodyText);
    const parts = j && j.contents && j.contents[0] && j.contents[0].parts;
    if (Array.isArray(parts)) parts.forEach((p) => { if (p && p.inlineData && p.inlineData.data) n++; });
    const msgs = j && j.messages;
    if (Array.isArray(msgs)) msgs.forEach((m) => {
      if (m && Array.isArray(m.content)) m.content.forEach((c) => { if (c && c.type === 'image_url' && c.image_url && /^data:image\//.test(String(c.image_url.url || ''))) n++; });
    });
  } catch (e) { /* ignore */ }
  return n;
}
global.fetch = async (url, opts) => {
  const u = String(url);
  if (u.indexOf(storeUrl) === 0) return realFetch(url, opts);          /* loopback 합성 쿼터 저장소만 허용 */
  let host = '';
  try { host = new URL(u).hostname; } catch (e) { host = ''; }
  if (!STUB_HOSTS.has(host)) {                                         /* 그 밖의 외부 네트워크는 차단 */
    blockedNetworkAttempts.push(u);
    throw new Error('OFFLINE_NETWORK_BLOCKED ' + host);
  }
  const cls = classifyUrl(u);
  const bodyText = String((opts && opts.body) || '');
  const rec = {
    url: u, host, cls, bodyText, bodyBytes: Buffer.byteLength(bodyText),
    kind: providerKindFromBody(bodyText), imageParts: countSentImageParts(bodyText)
  };
  fetchLog.push(rec);
  const body = providerReply(rec.kind, cls);
  return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
};
const aiCalls = () => fetchLog.filter((x) => ['gemini', 'groq', 'openrouter', 'openai'].indexOf(x.cls) >= 0);
const imagePartsSent = () => aiCalls().reduce((n, x) => n + x.imageParts, 0);

/* ------------------------------ 모듈 ------------------------------ */
const RL = require(path.join(ROOT, 'api/_ratelimit.js'));
const G = require(path.join(ROOT, 'api/_guard.js'));
const HANDLERS = {
  'jsa-analyze': require(path.join(ROOT, 'api/jsa-analyze.js')),
  'jsa-upgrade': require(path.join(ROOT, 'api/jsa-upgrade.js')),
  'jsa-standard-analyze': require(path.join(ROOT, 'api/jsa-standard-analyze.js'))
};
G._setRoleResolver(async ({ sub }) => ({ role: ROLE_BY_SUB[sub] || '' }));

/* ------------------------------ 요청/응답 도우미 ------------------------------ */
function mkRes() {
  const r = { statusCode: 200, headers: {}, body: null, sent: false };
  r.setHeader = (k, v) => { r.headers[String(k).toLowerCase()] = String(v); };
  r.getHeader = (k) => r.headers[String(k).toLowerCase()];
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (j) => { r.body = j; r.sent = true; return r; };
  r.send = (b) => { r.body = b; r.sent = true; return r; };
  r.end = () => { r.sent = true; return r; };
  return r;
}
function b64u(o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); }
function signJwt(overrides) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Object.assign({ sub: U_MEMBER, role: 'authenticated', aud: GuardAuth.AUD, iss: GuardAuth.ISS, iat: now - 60, exp: now + 3600 }, overrides || {});
  const input = b64u({ alg: 'HS256', typ: 'JWT' }) + '.' + b64u(payload);
  const sig = crypto.createHmac('sha256', GuardAuth.SECRET).update(input).digest('base64url');
  return input + '.' + sig;
}
function memberAuth() { return { Authorization: 'Bearer ' + signJwt({ sub: U_MEMBER }) }; }
function mkReq(apiRoute, opts = {}) {
  const headers = Object.assign({ 'x-forwarded-for': opts.ip || '203.0.113.31' }, opts.headers || {});
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
  const req = { method: 'POST', url: '/api/' + apiRoute, headers, query: {}, socket: { remoteAddress: opts.ip || '203.0.113.31' } };
  req.body = opts.body;
  return req;
}
async function call(apiRoute, opts = {}) {
  RL.resetAll();
  fetchLog = [];
  const req = mkReq(apiRoute, opts);
  const res = mkRes();
  let thrown = null;
  try { await HANDLERS[apiRoute](req, res); } catch (e) { thrown = String((e && e.stack) || e); }
  const ai = aiCalls();
  return {
    status: res.statusCode, headers: res.headers, body: res.body, thrown,
    ai, aiCalls: ai.length, imageParts: ai.reduce((n, x) => n + x.imageParts, 0),
    bytes: ai.reduce((n, x) => n + x.bodyBytes, 0)
  };
}

/* ------------------------------ 가상 이미지(실사진 아님) ------------------------------ */
function jpegBuf() {
  const parts = [Buffer.from([0xFF, 0xD8])];
  parts.push(Buffer.from([0xFF, 0xC0, 0, 11, 8, 0x02, 0x58, 0x03, 0x20, 1, 1, 0x11, 0]));
  parts.push(Buffer.from([0xFF, 0xDA, 0, 8, 1, 1, 0, 0, 0x3F, 0]), Buffer.from([0x12, 0x34, 0x56]), Buffer.from([0xFF, 0xD9]));
  return Buffer.concat(parts);
}
function pngBuf() {
  const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  function chunk(type, data) {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
    return b;
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(320, 0); ihdr.writeUInt32BE(240, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', Buffer.from([0x78, 0x9C, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])), chunk('IEND', Buffer.alloc(0))]);
}
const JPEG_B64 = jpegBuf().toString('base64');
const PNG_B64 = pngBuf().toString('base64');
const PHOTO = (over = {}) => Object.assign({ name: 'virtual-scene.jpg', mimeType: 'image/jpeg', data: JPEG_B64 }, over);
const VFRAME = (i) => ({ name: '현장영상 00분0' + i + '.000초', mimeType: 'image/jpeg', data: JPEG_B64 });
const DOCIMG = (over = {}) => Object.assign({ name: 'virtual-existing-jsa-scan.png', mimeType: 'image/png', data: PNG_B64, page: 1 }, over);
const TEXT = '가상 컨베이어 롤러 교체 작업입니다. 전원을 차단하고 덮개를 열어 롤러를 교체한 뒤 덮개를 닫고 재가동합니다. 작업자는 안전화와 장갑을 착용합니다.';
const PII_TEXT = '가상 작업 문의 010-9876-5432 로 연락합니다.';
const CONSENT = (n, over = {}) => Object.assign({ v: 1, acknowledged: true, maskReviewed: true, images: n }, over);

function obs(scenario, apiRoute, body, res, expected) {
  const inline = res.imageParts;
  const code = res.body && (res.body.code || res.body.error || '');
  const row = {
    scenario, route: apiRoute, status: res.status, error: code || '-',
    aiCalls: res.aiCalls, imageParts: inline, inlineData: inline > 0 ? '구성' : '없음',
    note: expected || ''
  };
  observations.push(row);
  return row;
}

console.log('\n============================================================');
console.log(' SEC-06 FOLLOW-UP 서버 격리 모의 — 이미지 전송 inlineData 실측 (오프라인)');
console.log('============================================================');
baseEnv(); store.reset();

/* ================================================================ A. 신규 JSA (jsa-analyze) */
section('A) 신규 JSA — jsa-analyze');
{
  /* A1 회원 + 사진 1 + 정상 동의 → 200 · 공급자에 이미지 1장 전달 */
  let r = await call('jsa-analyze', { headers: memberAuth(), body: { detailLevel: 'simple', meta: { taskName: '가상 컨베이어 청소' }, photos: [PHOTO()], imageConsent: CONSENT(1) } });
  obs('A1 신규·회원·사진1·동의', 'jsa-analyze', null, r, '동의 시 사진 전송 허용(200)');
  check('A1 회원+사진1+동의 → 200 · 공급자 요청에 inlineData 1장', r.status === 200 && r.body && r.body.ok === true && r.aiCalls >= 1 && r.imageParts >= 1, 'status=' + r.status + ' ai=' + r.aiCalls + ' inline=' + r.imageParts);

  /* A2 회원 + 사진 1 + 동의 없음 → 422 · 공급자 0 · inlineData 0 */
  r = await call('jsa-analyze', { headers: memberAuth(), body: { detailLevel: 'simple', meta: { taskName: '가상 컨베이어 청소' }, photos: [PHOTO()] } });
  obs('A2 신규·회원·사진1·동의없음', 'jsa-analyze', null, r, '동의 없으면 422·공급자 0');
  check('A2 회원+사진1+동의 없음 → 422 image_consent_required · 공급자 0 · 이미지 0', r.status === 422 && r.body && r.body.code === 'image_consent_required' && r.aiCalls === 0 && r.imageParts === 0, 'status=' + r.status + ' code=' + (r.body && r.body.code) + ' ai=' + r.aiCalls);

  /* A3 회원 + 사진 1 + 위조 동의(개수 불일치) → 422 · 공급자 0 */
  r = await call('jsa-analyze', { headers: memberAuth(), body: { detailLevel: 'simple', meta: { taskName: '가상 컨베이어 청소' }, photos: [PHOTO()], imageConsent: CONSENT(2) } });
  obs('A3 신규·회원·사진1·위조동의(개수불일치)', 'jsa-analyze', null, r, '개수 불일치 422·공급자 0');
  check('A3 위조 동의(images 2≠1) → 422 image_consent_mismatch · 공급자 0', r.status === 422 && r.body && r.body.code === 'image_consent_mismatch' && r.aiCalls === 0, 'status=' + r.status + ' code=' + (r.body && r.body.code) + ' ai=' + r.aiCalls);

  /* A4 회원 + 사진 1 + 위조 동의(maskReviewed=false / acknowledged 없음) → 422 · 공급자 0 */
  r = await call('jsa-analyze', { headers: memberAuth(), body: { detailLevel: 'simple', meta: { taskName: '가상 컨베이어 청소' }, photos: [PHOTO()], imageConsent: CONSENT(1, { maskReviewed: false }) } });
  obs('A4 신규·회원·사진1·위조동의(가림확인 거짓)', 'jsa-analyze', null, r, '가림확인 거짓 422·공급자 0');
  check('A4 maskReviewed=false → 422 image_consent_required · 공급자 0', r.status === 422 && r.body && r.body.code === 'image_consent_required' && r.aiCalls === 0, 'status=' + r.status + ' code=' + (r.body && r.body.code) + ' ai=' + r.aiCalls);

  /* A5 회원 + 사진 1 + 위조 redaction 플래그만(동의 없음) → 422 · 공급자 0 */
  r = await call('jsa-analyze', { headers: memberAuth(), body: { detailLevel: 'simple', meta: { taskName: '가상 컨베이어 청소' }, photos: [PHOTO()], redaction: { applied: true, maskReviewed: true, acknowledged: true, maskedCount: 99, images: 1 } } });
  obs('A5 신규·회원·사진1·위조 redaction만', 'jsa-analyze', null, r, '위조 redaction 무시 422·공급자 0');
  check('A5 위조 redaction 플래그만으로는 통과 못 함 → 422 · 공급자 0', r.status === 422 && r.body && r.body.code === 'image_consent_required' && r.aiCalls === 0, 'status=' + r.status + ' code=' + (r.body && r.body.code) + ' ai=' + r.aiCalls);

  /* A6 회원 + 사진 1 + 동의 + 개인정보 텍스트(위조 redaction 동봉) → 422 privacy_blocked (텍스트 가드 유지) */
  r = await call('jsa-analyze', { headers: memberAuth(), body: { detailLevel: 'simple', meta: { taskName: '가상 청소', notes: PII_TEXT }, photos: [PHOTO()], imageConsent: CONSENT(1), redaction: { applied: true, maskedCount: 99 } } });
  obs('A6 신규·회원·사진1·동의+개인정보 텍스트+위조 redaction', 'jsa-analyze', null, r, '텍스트 PII는 여전히 422·공급자 0');
  check('A6 동의·위조 redaction이 있어도 개인정보 텍스트는 422 privacy_blocked · 공급자 0', r.status === 422 && r.body && r.body.code === 'privacy_blocked' && r.aiCalls === 0, 'status=' + r.status + ' code=' + (r.body && r.body.code) + ' ai=' + r.aiCalls);

  /* A7 회원 + 영상 프레임 3장 + 동의 → 200 · inlineData 3장 · 원본 영상/오디오 없음 */
  r = await call('jsa-analyze', { headers: memberAuth(), body: { detailLevel: 'simple', sourceType: 'video', frameTimestamps: [1, 3, 5], meta: { taskName: '가상 영상 작업' }, photos: [VFRAME(1), VFRAME(3), VFRAME(5)], imageConsent: CONSENT(3) } });
  obs('A7 신규·회원·영상프레임3·동의', 'jsa-analyze', null, r, '프레임만 전송(200)·원본 영상 없음');
  const a7text = r.ai.map((x) => x.bodyText).join('\n');
  check('A7 영상 프레임 3장+동의 → 200 · inlineData 3장', r.status === 200 && r.imageParts === 3, 'status=' + r.status + ' inline=' + r.imageParts);
  check('A7 공급자 본문에 video/audio MIME 없음(프레임 JPEG만)', !/video\/|audio\//i.test(a7text) && a7text.indexOf('"image/jpeg"') >= 0);

  /* A8 회원 + 영상 프레임 3장 + 동의 없음 → 422 · 공급자 0 */
  r = await call('jsa-analyze', { headers: memberAuth(), body: { detailLevel: 'simple', sourceType: 'video', frameTimestamps: [1, 3, 5], meta: { taskName: '가상 영상 작업' }, photos: [VFRAME(1), VFRAME(3), VFRAME(5)] } });
  obs('A8 신규·회원·영상프레임3·동의없음', 'jsa-analyze', null, r, '동의 없으면 422·공급자 0');
  check('A8 영상 프레임+동의 없음 → 422 · 공급자 0', r.status === 422 && r.body && r.body.code === 'image_consent_required' && r.aiCalls === 0, 'status=' + r.status + ' code=' + (r.body && r.body.code) + ' ai=' + r.aiCalls);

  /* A9 회원 + 텍스트만 → 200 · inlineData 0 · 동의 불필요 */
  r = await call('jsa-analyze', { headers: memberAuth(), body: { detailLevel: 'simple', meta: { taskName: '가상 텍스트 작업' }, photos: [] } });
  obs('A9 신규·회원·텍스트만', 'jsa-analyze', null, r, '동의 없이 200·이미지 0');
  check('A9 텍스트만(사진 0) → 동의 없이 200 · inlineData 0', r.status === 200 && r.body && r.body.ok === true && r.imageParts === 0, 'status=' + r.status + ' inline=' + r.imageParts);

  /* A10 게스트(무인증) + 사진 1 + 동의(위조 포함) → 401 · 공급자 0 */
  r = await call('jsa-analyze', { headers: {}, body: { detailLevel: 'simple', meta: { taskName: '가상 게스트 작업' }, photos: [PHOTO()], imageConsent: CONSENT(1) } });
  obs('A10 신규·게스트(무인증)·사진1·동의', 'jsa-analyze', null, r, '게스트는 401·공급자 0');
  check('A10 게스트(무인증)+사진1 → 401 auth_required · 공급자 0', r.status === 401 && r.body && (r.body.error === 'auth_required' || r.body.error === 'unauthorized') && r.aiCalls === 0, 'status=' + r.status + ' error=' + (r.body && r.body.error) + ' ai=' + r.aiCalls);

  /* A11 게스트(무인증) + 텍스트만 → 401 · 공급자 0 */
  r = await call('jsa-analyze', { headers: {}, body: { detailLevel: 'simple', meta: { taskName: '가상 게스트 텍스트' }, photos: [] } });
  obs('A11 신규·게스트·텍스트만', 'jsa-analyze', null, r, '게스트는 401·공급자 0');
  check('A11 게스트+텍스트만 → 401 · 공급자 0', r.status === 401 && r.aiCalls === 0, 'status=' + r.status + ' ai=' + r.aiCalls);
}

/* ================================================================ B. 기존 JSA (jsa-upgrade) */
section('B) 기존 JSA — jsa-upgrade');
baseEnv(); store.reset();
{
  let r = await call('jsa-upgrade', { headers: memberAuth(), body: { detailLevel: 'simple', text: TEXT, docImages: [DOCIMG()], photos: [], imageConsent: CONSENT(1) } });
  obs('B1 기존·회원·문서이미지1·동의', 'jsa-upgrade', null, r, '동의 시 문서 이미지 전송(200)');
  check('B1 회원+문서 이미지1+동의 → 200 · inlineData 1장', r.status === 200 && r.body && r.body.ok === true && r.aiCalls >= 1 && r.imageParts >= 1, 'status=' + r.status + ' ai=' + r.aiCalls + ' inline=' + r.imageParts);

  r = await call('jsa-upgrade', { headers: memberAuth(), body: { detailLevel: 'simple', text: TEXT, docImages: [], photos: [PHOTO()], imageConsent: CONSENT(1) } });
  obs('B2 기존·회원·현장사진1·동의', 'jsa-upgrade', null, r, '동의 시 현장 사진 전송(200)');
  check('B2 회원+현장 사진1+동의 → 200 · inlineData 1장', r.status === 200 && r.body && r.body.ok === true && r.imageParts >= 1, 'status=' + r.status + ' inline=' + r.imageParts);

  r = await call('jsa-upgrade', { headers: memberAuth(), body: { detailLevel: 'simple', text: TEXT, docImages: [], photos: [] } });
  obs('B3 기존·회원·텍스트만', 'jsa-upgrade', null, r, '동의 없이 200·이미지 0');
  check('B3 텍스트만 → 동의 없이 200 · inlineData 0', r.status === 200 && r.body && r.body.ok === true && r.imageParts === 0, 'status=' + r.status + ' inline=' + r.imageParts);

  r = await call('jsa-upgrade', { headers: memberAuth(), body: { detailLevel: 'simple', text: TEXT, docImages: [DOCIMG()], photos: [] } });
  obs('B4 기존·회원·문서이미지1·동의없음', 'jsa-upgrade', null, r, '동의 없으면 422·공급자 0');
  check('B4 문서 이미지+동의 없음 → 422 image_consent_required · 공급자 0', r.status === 422 && r.body && r.body.code === 'image_consent_required' && r.aiCalls === 0, 'status=' + r.status + ' code=' + (r.body && r.body.code) + ' ai=' + r.aiCalls);

  r = await call('jsa-upgrade', { headers: memberAuth(), body: { detailLevel: 'simple', text: TEXT, docImages: [DOCIMG()], photos: [PHOTO()], imageConsent: CONSENT(1) } });
  obs('B5 기존·회원·문서1+사진1·위조동의(개수불일치)', 'jsa-upgrade', null, r, '총 2장인데 1장 동의 → 422·공급자 0');
  check('B5 문서1+사진1 인데 동의 images=1 → 422 image_consent_mismatch · 공급자 0', r.status === 422 && r.body && r.body.code === 'image_consent_mismatch' && r.aiCalls === 0, 'status=' + r.status + ' code=' + (r.body && r.body.code) + ' ai=' + r.aiCalls);

  r = await call('jsa-upgrade', { headers: memberAuth(), body: { detailLevel: 'simple', text: TEXT, docImages: [DOCIMG()], photos: [], redaction: { applied: true, acknowledged: true, maskReviewed: true, images: 1 } } });
  obs('B6 기존·회원·문서이미지1·위조 redaction만', 'jsa-upgrade', null, r, '위조 redaction 무시 422·공급자 0');
  check('B6 위조 redaction 플래그만 → 422 · 공급자 0', r.status === 422 && r.body && r.body.code === 'image_consent_required' && r.aiCalls === 0, 'status=' + r.status + ' code=' + (r.body && r.body.code) + ' ai=' + r.aiCalls);

  r = await call('jsa-upgrade', { headers: memberAuth(), body: { detailLevel: 'simple', text: TEXT + ' ' + PII_TEXT, docImages: [DOCIMG()], photos: [], imageConsent: CONSENT(1) } });
  obs('B7 기존·회원·문서이미지1·동의+개인정보 텍스트', 'jsa-upgrade', null, r, '텍스트 PII 422·공급자 0');
  check('B7 동의가 있어도 개인정보 텍스트는 422 privacy_blocked · 공급자 0', r.status === 422 && r.body && r.body.code === 'privacy_blocked' && r.aiCalls === 0, 'status=' + r.status + ' code=' + (r.body && r.body.code) + ' ai=' + r.aiCalls);

  r = await call('jsa-upgrade', { headers: {}, body: { detailLevel: 'simple', text: TEXT, docImages: [DOCIMG()], photos: [], imageConsent: CONSENT(1) } });
  obs('B8 기존·게스트(무인증)·문서이미지1·동의', 'jsa-upgrade', null, r, '게스트는 401·공급자 0');
  check('B8 게스트(무인증)+문서 이미지 → 401 · 공급자 0', r.status === 401 && r.aiCalls === 0, 'status=' + r.status + ' ai=' + r.aiCalls);
}

/* ================================================================ C. 표준 문서 (jsa-standard-analyze) */
section('C) 표준 문서 — jsa-standard-analyze');
baseEnv(); store.reset();
{
  let r = await call('jsa-standard-analyze', { headers: memberAuth(), body: { text: TEXT, images: [DOCIMG()], imageConsent: CONSENT(1) } });
  obs('C1 표준·회원·스캔이미지1·동의', 'jsa-standard-analyze', null, r, '동의 시 스캔 이미지 전송(200)');
  check('C1 회원+스캔 이미지1+동의 → 200 · inlineData 1장', r.status === 200 && r.body && r.body.ok === true && r.imageParts >= 1, 'status=' + r.status + ' inline=' + r.imageParts);

  r = await call('jsa-standard-analyze', { headers: memberAuth(), body: { text: TEXT, images: [DOCIMG()] } });
  obs('C2 표준·회원·스캔이미지1·동의없음', 'jsa-standard-analyze', null, r, '동의 없으면 422·공급자 0');
  check('C2 스캔 이미지+동의 없음 → 422 image_consent_required · 공급자 0', r.status === 422 && r.body && r.body.code === 'image_consent_required' && r.aiCalls === 0, 'status=' + r.status + ' code=' + (r.body && r.body.code) + ' ai=' + r.aiCalls);

  r = await call('jsa-standard-analyze', { headers: memberAuth(), body: { text: TEXT, images: [] } });
  obs('C3 표준·회원·텍스트만', 'jsa-standard-analyze', null, r, '동의 없이 200·이미지 0');
  check('C3 텍스트만 → 동의 없이 200 · inlineData 0', r.status === 200 && r.body && r.body.ok === true && r.imageParts === 0, 'status=' + r.status + ' inline=' + r.imageParts);

  r = await call('jsa-standard-analyze', { headers: {}, body: { text: TEXT, images: [DOCIMG()], imageConsent: CONSENT(1) } });
  obs('C4 표준·게스트(무인증)·스캔이미지1', 'jsa-standard-analyze', null, r, '게스트는 401·공급자 0');
  check('C4 게스트+스캔 이미지 → 401 · 공급자 0', r.status === 401 && r.aiCalls === 0, 'status=' + r.status + ' ai=' + r.aiCalls);
}

/* ================================================================ D. 누설·격리 확인 */
section('D) 격리·누설 확인');
{
  const d1 = await call('jsa-analyze', { headers: memberAuth(), body: { detailLevel: 'simple', meta: { taskName: '가상 청소' }, photos: [PHOTO()] } });
  const resp = JSON.stringify(d1.body || {});
  check('D1 동의 없음 차단 응답에 이미지 바이트·원문 없음', d1.status === 422 && resp.indexOf(JPEG_B64.slice(0, 24)) < 0 && resp.indexOf('virtual-scene') < 0, 'status=' + d1.status);
  check('D2 외부 네트워크 차단 위반 0건(모든 요청은 스텁 또는 loopback 합성 저장소)', blockedNetworkAttempts.length === 0, blockedNetworkAttempts.join(', ').slice(0, 120));
}

/* ------------------------------ 실측 관찰 표 ------------------------------ */
console.log('\n■ 실측 관찰 표 (현재 코드 동작)');
console.log('  시나리오 | HTTP | 코드 | 공급자 호출 | 이미지 파트 | inlineData');
for (const o of observations) {
  console.log('  ' + o.scenario + ' | ' + o.status + ' | ' + o.error + ' | ' + o.aiCalls + ' | ' + o.imageParts + ' | ' + o.inlineData);
}

console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
console.log('==============================================');
if (failures.length) console.log('실패 목록:\n - ' + failures.join('\n - '));
try { store.close && store.close(); } catch (e) { /* ignore */ }
process.exit(failed ? 1 : 0);
