/**
 * SEC-06 — AI 전송 개인정보 서버 재검증·원본 우회 차단 테스트 (오프라인 전용)
 *
 *   node tests/ai-privacy-sec06.test.mjs
 *
 * 대상: api/_privacy.js · api/hse-agent.js · api/jsa-analyze.js · api/jsa-upgrade.js ·
 *       api/jsa-standard-analyze.js · api/_byok.js
 * 검증:
 *   0) 정규화·검출 단위 — 합성 개인정보 검출 / 정상 HSE 수치·법령 오탐 0 / 이미지 서버 검증
 *   1) hse-agent POST — 질문·history·unicode 우회·위조 redaction 차단(422, 공급자 0)
 *      정상 질문·마스킹 표식 통과, BYOK 정책 우회 불가·키 비노출, GET 외부 AI 제한
 *   2) jsa-analyze split — 문서 원문·meta 검사, 정상 규칙/AI 경로 보존
 *   3) jsa-analyze 일반 — meta 13필드·eval·파일명, 이미지 유지(2026-12-21 결정) + 전송 직전 확인 imageConsent
 *      없음·불일치·위조 redaction → 422(공급자 0). 정상 동의 시 이미지 전달(200)
 *   4) jsa-upgrade — 원문·meta·docImages/photos 이미지 유지 + imageConsent 계약
 *   5) jsa-standard-analyze — 본문·images 이미지 유지 + imageConsent 계약
 *   6) 전 라우트 스텁 공급자 실제 요청 payload 바이트 0 · 응답/로그 원문 0
 *   7) 개인정보 차단은 quota 예약 전 — 차단 시 저장소 예약 0, 정상 텍스트만 1
 *   8) 폴백·헤지드 체인 앞에서 차단 — Gemini/Groq/OpenRouter/BYOK 모두 0회
 *
 * 실제 DB·AI API·네트워크를 호출하지 않는다(loopback 합성 저장소 + fetch 스텁 + 합성 JWT).
 * 여기의 비밀값·사용자 ID·주소·번호는 모두 테스트용 가짜 값이다.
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
const failures = [];
const check = (label, cond, detail = '') => {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
};
const section = (t) => console.log('\n■ ' + t);

/* ------------------------------ 가짜 환경 ------------------------------ */
const GuardAuth = require(path.join(ROOT, 'tests/helpers/sec05a-test-auth.cjs'));
const { startStore } = require(path.join(ROOT, 'tests/helpers/sec05b-store-server.cjs'));

const STORE_KEY = 'sec06-test-service-key-not-real';
const HASH_SECRET = 'sec06-test-only-hash-secret-not-real-1234567890';
const store = await startStore({ key: STORE_KEY });
const storeUrl = store.url;

const U_MEMBER = '00000000-0000-4000-8000-000000000021';
const U_ADMIN = '00000000-0000-4000-8000-000000000022';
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
  GEMINI_API_KEY: 'sec06-test-gemini-key-not-real',
  GROQ_API_KEY: 'sec06-test-groq-key-not-real',
  OPENROUTER_API_KEY: 'sec06-test-openrouter-key-not-real',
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

/* ------------------------------ 공급자 fetch 스텁 ------------------------------ */
const realFetch = global.fetch;
const SYNTH_KEYS = [
  BASE_ENV.GEMINI_API_KEY, BASE_ENV.GROQ_API_KEY, BASE_ENV.OPENROUTER_API_KEY,
  'sec06-byok-gemini-key-NOT-REAL-0001', 'sec06-byok-openai-key-NOT-REAL-0002'
];
let fetchLog = [];
let providerMode = 'ok';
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
const SPLIT_GOOD = {
  tasks: [
    { taskName: '밸브 교체', process: '제1 원료이송', summary: '하부 밸브 교체', permit: '화기작업', keyPoints: ['밸브'] },
    { taskName: '볼트 재조임', process: '제1 원료이송', summary: '플랜지 볼트 재조임', permit: '일반작업', keyPoints: ['배관'] }
  ],
  note: ''
};
const AGENT_TEXT = '제공된 법령 근거에서 확인된 내용입니다. 안전모는 작업 중 낙하·비래 재해를 막기 위해 턱끈을 바르게 조정하여 착용해야 하며, 관리자는 보호구 지급과 착용 상태를 확인해야 합니다.';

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
  let text = AGENT_TEXT;
  if (kind === 'split') text = JSON.stringify(SPLIT_GOOD);
  else if (kind === 'upgrade') text = JSON.stringify(UPGRADE_GOOD);
  else if (kind === 'analyze') text = JSON.stringify(ANALYZE_GOOD);
  else if (kind === 'standard') text = JSON.stringify(STANDARD_GOOD);
  if (cls === 'gemini') return JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] });
  return JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
}
global.fetch = async (url, opts) => {
  const u = String(url);
  if (u.indexOf(storeUrl) === 0) return realFetch(url, opts);
  const cls = classifyUrl(u);
  const bodyText = String((opts && opts.body) || '');
  const headers = Object.assign({}, (opts && opts.headers) || {});
  const rec = { url: u, cls, bodyText, bodyBytes: Buffer.byteLength(bodyText), headers, kind: cls === 'other' ? '' : providerKindFromBody(bodyText) };
  fetchLog.push(rec);
  if (cls === 'other') {
    const b = JSON.stringify({ error: { message: 'stub — 오프라인' } });
    return { ok: false, status: 500, text: async () => b, json: async () => JSON.parse(b) };
  }
  if (providerMode === 'fail') {
    const b = JSON.stringify({ error: { message: 'stub failure' } });
    return { ok: false, status: 500, text: async () => b, json: async () => JSON.parse(b) };
  }
  const body = providerReply(rec.kind, cls);
  return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
};
const aiCalls = () => fetchLog.filter((x) => ['gemini', 'groq', 'openrouter', 'openai'].indexOf(x.cls) >= 0);

/* ------------------------------ 모듈 ------------------------------ */
const RL = require(path.join(ROOT, 'api/_ratelimit.js'));
const G = require(path.join(ROOT, 'api/_guard.js'));
const P = require(path.join(ROOT, 'api/_privacy.js'));
const HANDLERS = {
  'hse-agent': require(path.join(ROOT, 'api/hse-agent.js')),
  'jsa-analyze': require(path.join(ROOT, 'api/jsa-analyze.js')),
  'jsa-upgrade': require(path.join(ROOT, 'api/jsa-upgrade.js')),
  'jsa-standard-analyze': require(path.join(ROOT, 'api/jsa-standard-analyze.js'))
};
G._setRoleResolver(async ({ sub }) => ({ role: ROLE_BY_SUB[sub] || '' }));

/* ------------------------------ 테스트 도우미 ------------------------------ */
const MIN_BODY = {
  'hse-agent': { question: '안전모 착용 의무 알려줘' },
  'jsa-analyze': { detailLevel: 'simple', meta: { taskName: '컨베이어 롤러 청소' }, photos: [] },
  'jsa-upgrade': { detailLevel: 'simple', text: '컨베이어 롤러 교체 작업. 전원을 차단하고 덮개를 열어 롤러를 교체한 뒤 덮개를 닫고 재가동한다. 작업자는 안전화와 장갑을 착용한다.', photos: [], docImages: [] },
  'jsa-analyze-split': { mode: 'split', sourceText: '1. 펌프 정비\n2. 배관 교체\n3. 시운전' },
  'jsa-standard-analyze': { text: '테스트용 위험성평가 표준 문서 본문입니다. 빈도와 강도, 위험도 등급 기준이 표로 적혀 있습니다.', images: [] }
};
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
function b64(o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); }
function signJwt(overrides) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Object.assign({ sub: U_MEMBER, role: 'authenticated', aud: GuardAuth.AUD, iss: GuardAuth.ISS, iat: now - 60, exp: now + 3600 }, overrides || {});
  const input = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(payload);
  const sig = crypto.createHmac('sha256', GuardAuth.SECRET).update(input).digest('base64url');
  return input + '.' + sig;
}
function authHeader(sub) { return { Authorization: 'Bearer ' + signJwt({ sub: sub || U_MEMBER }) }; }
function mkReq(apiRoute, opts = {}) {
  const method = opts.method || 'POST';
  const headers = Object.assign({ 'x-forwarded-for': opts.ip || '203.0.113.7' }, opts.headers || {});
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  if (method === 'POST' && !lower['content-type']) headers['content-type'] = 'application/json';
  const req = { method, url: '/api/' + apiRoute, headers, query: opts.query || {}, socket: { remoteAddress: opts.ip || '203.0.113.7' } };
  if (opts.body !== undefined) req.body = opts.body;
  else if (method === 'POST') req.body = JSON.parse(JSON.stringify(MIN_BODY[apiRoute] || {}));
  return req;
}
async function call(apiRoute, opts = {}) {
  RL.resetAll();
  fetchLog = [];
  providerMode = opts.providerMode || 'ok';
  const req = mkReq(apiRoute, opts);
  const res = mkRes();
  try { await HANDLERS[apiRoute](req, res); } catch (e) { res.thrown = String((e && e.stack) || e); }
  return {
    status: res.statusCode, headers: res.headers, body: res.body, thrown: res.thrown,
    ai: aiCalls(), all: fetchLog.slice(), bytes: aiCalls().reduce((n, x) => n + x.bodyBytes, 0)
  };
}
const stats = () => store.stats();
const claimsCount = () => stats().claims;
function resetStore() { store.reset(); }

/* ------------------------------ 합성 이미지 ------------------------------ */
function jpegBuf(withExif) {
  const parts = [Buffer.from([0xFF, 0xD8])];
  if (withExif) {
    const pay = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from([0x49, 0x49, 0x2A, 0x00, 8, 0, 0, 0, 0, 0])]);
    const seg = Buffer.alloc(4); seg[0] = 0xFF; seg[1] = 0xE1; seg.writeUInt16BE(pay.length + 2, 2);
    parts.push(seg, pay);
  }
  parts.push(Buffer.from([0xFF, 0xC0, 0, 11, 8, 0x02, 0x58, 0x03, 0x20, 1, 1, 0x11, 0]));
  parts.push(Buffer.from([0xFF, 0xDA, 0, 8, 1, 1, 0, 0, 0x3F, 0]), Buffer.from([0x12, 0x34, 0x56]), Buffer.from([0xFF, 0xD9]));
  return Buffer.concat(parts);
}
function pngBuf(withText) {
  const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  function chunk(type, data) {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
    return b;
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(640, 0); ihdr.writeUInt32BE(480, 4); ihdr[8] = 8; ihdr[9] = 2;
  const parts = [sig, chunk('IHDR', ihdr)];
  if (withText) parts.push(chunk('eXIf', Buffer.from('MM\0*', 'latin1')));
  parts.push(chunk('IDAT', Buffer.from([0x78, 0x9C, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])), chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}
function heicBuf() {
  const b = Buffer.alloc(64);
  b.writeUInt32BE(24, 0); b.write('ftypheic', 4, 'latin1');
  b.writeUInt32BE(20, 24); b.write('ispe', 28, 'latin1'); b.writeUInt32BE(0, 32);
  b.writeUInt32BE(1280, 36); b.writeUInt32BE(960, 40);
  b.writeUInt32BE(20, 44); b.write('Exif', 48, 'latin1');
  return b;
}
const B64 = (buf) => buf.toString('base64');
const IMG = (over = {}) => Object.assign({ name: 'photo.jpg', mimeType: 'image/jpeg', data: B64(jpegBuf(false)) }, over);
const PNG_IMG = (over = {}) => Object.assign({ name: 'doc.png', mimeType: 'image/png', data: B64(pngBuf(false)) }, over);
/* SEC-06 FOLLOW-UP — 이미지 전송 직전 확인(동의·가림 확인) 계약 객체 */
const consent = (n) => ({ v: 1, acknowledged: true, maskReviewed: true, images: n });

/* 합성 개인정보 토큰 — 실제 인물·회사 정보 아님 */
const RAW = {
  phone: '010-9876-5432',
  phone2: '02-555-1234',
  rrn: '900101-1234567',
  foreigner: '850315-5123456',
  biz: '123-45-67890',
  corp: '110111-0001234',
  card: '4111-1111-1111-1111',
  acct: '110-123-456789',
  email: 'synthetic.user@example.invalid',
  name: '홍길동 부장',
  site: '○○정밀화학',
  dept: '안전보건팀',
  sign: '서명: 김철수',
  org: '㈜대한안전',
  owner: '박영희',
  zeroWidth: '010-9876-\u200b5432',
  fullwidth: '９００１０１－１２３４５６７',
  spaced: '900101 1234567'
};

console.log('\n============================================================');
console.log(' SEC-06 개인정보 전송 가드 테스트 (오프라인)');
console.log('============================================================');

/* ================================================================ 0. 단위 */
section('0) 정규화·검출 단위 · 이미지 서버 검증');
{
  const norm = P.normalizeForScan('０１０－９８７６－\u200b５４３２');
  check('NFKC·제로폭 제거 후 ASCII 전화번호로 정규화', norm === '010-9876-5432', JSON.stringify(norm));

  const normalTexts = [
    '산업안전보건법 제36조 작업계획서 작성 대상 알려줘',
    'TLV-TWA 500 ppm 노출기준 기준',
    '2026-12-20 기준으로 시행일 확인',
    '220V 감전 위험과 접지 기준',
    '0.05 mg/m3 노출기준 알려줘',
    '안전모 착용 의무 알려줘',
    '아세톤 대기오염물질과 VOC 규제 여부 알려줘',
    '그건 VOC 대상이야?',
    '중대재해란 무엇인가요',
    '메탄 16%, 산소 18% 이상',
    '방유제 용량 110% 이상',
    '제2026-1-1354호 고시 별표 19',
    '2026-12-20 14:30 회의 일정',
    '작업자 3명, 안전모 및 안전화 착용',
    '안전책임자 및 안전담당자는 지정하여야 한다',
    '산업안전기사 자격증 취득 기준',
    '작업허가서: 화기작업',
    '사업장: [사업장]',
    '작성자: [이름]',
    '연락처: [연락처]',
    '[사업장] [담당부서] [작업책임자] [회사명]',
    '위험성평가 산정식 R = C1/T1 + C2/T2 + … + Cn/Tn 이 1 이상이면 대상',
    '컨베이어 롤러 교체 작업. 전원을 차단하고 덮개를 열어 롤러를 교체한 뒤 덮개를 닫고 재가동한다. 작업자는 안전화와 장갑을 착용한다.'
  ];
  const falseHits = normalTexts.filter((s) => P.detectText(s).length > 0);
  check('정상 산업안전 수치·법령·마스킹 표식 오탐 0 (' + normalTexts.length + '건)', falseHits.length === 0, falseHits.join(' | ').slice(0, 200));

  const piiCases = [
    ['전화', '연락 ' + RAW.phone, 'phone'],
    ['유선전화', '문의 ' + RAW.phone2, 'phone'],
    ['주민번호', '주민 ' + RAW.rrn, 'rrn'],
    ['외국인등록번호', '체류 ' + RAW.foreigner, 'rrn'],
    ['주민번호 공백', RAW.spaced, 'rrn'],
    ['사업자등록번호', '사업자 ' + RAW.biz, 'biz_no'],
    ['법인등록번호', '법인 ' + RAW.corp, 'corp_no'],
    ['카드번호', '카드 ' + RAW.card, 'card_no'],
    ['계좌번호', '계좌 ' + RAW.acct, 'account_no'],
    ['이메일', RAW.email, 'email'],
    ['직함 이름', RAW.name + ' 지시', 'name'],
    ['라벨 이름', '작성자: 김철수', 'name'],
    ['사업장 라벨', '사업장: ' + RAW.site, 'workplace'],
    ['부서 라벨', '부서: ' + RAW.dept, 'dept'],
    ['서명 라벨', RAW.sign, 'signature'],
    ['법인 표기', RAW.org + ' 작업', 'org'],
    ['제로폭 전화', RAW.zeroWidth, 'phone'],
    ['전각 주민번호', RAW.fullwidth, 'rrn']
  ];
  let piiOk = 0;
  const piiMiss = [];
  for (const [label, text, cat] of piiCases) {
    const c = P.detectText(text);
    if (c.indexOf(cat) >= 0) piiOk++;
    else piiMiss.push(label + '→' + JSON.stringify(c));
  }
  check('합성 개인정보 유형 검출 ' + piiOk + '/' + piiCases.length, piiOk === piiCases.length, piiMiss.join(', '));

  /* 이미지 서버 검증 */
  const j0 = P.inspectOneImage({ mimeType: 'image/jpeg', data: B64(jpegBuf(false)) });
  const j1 = P.inspectOneImage({ mimeType: 'image/jpeg', data: B64(jpegBuf(true)) });
  check('유효 JPEG 매직바이트·치수 파싱', j0.ok === true && j0.format === 'jpeg' && j0.width === 800 && j0.height === 600, JSON.stringify(j0).slice(0, 160));
  check('JPEG EXIF 검출·제거 후 해시 동일(메타데이터 제거)', j1.ok === true && j1.metadataFound.indexOf('exif') >= 0 && j1.cleanSha256 === j0.cleanSha256, String(j1.metadataFound));
  const p0 = P.inspectOneImage({ mimeType: 'image/png', data: B64(pngBuf(false)) });
  const p1 = P.inspectOneImage({ mimeType: 'image/png', data: B64(pngBuf(true)) });
  check('PNG 치수 파싱·텍스트 메타 제거', p0.ok === true && p0.width === 640 && p0.height === 480 && p1.metadataFound.indexOf('exif') >= 0 && p1.cleanSha256 === p0.cleanSha256);
  const h0 = P.inspectOneImage({ mimeType: 'image/heic', data: B64(heicBuf()) });
  check('HEIC ftyp·ispe 치수 파싱', h0.ok === true && h0.format === 'heif' && h0.width === 1280 && h0.height === 960, JSON.stringify(h0).slice(0, 160));
  check('MIME-매직바이트 불일치 → magic_mismatch', P.inspectOneImage({ mimeType: 'image/jpeg', data: B64(pngBuf(false)) }).reason === 'magic_mismatch');
  check('base64 아님 → base64_invalid', P.inspectOneImage({ mimeType: 'image/jpeg', data: '@@@@' }).reason === 'base64_invalid');
  check('허용 외 MIME(image/gif) → mime_not_allowed', P.inspectOneImage({ mimeType: 'image/gif', data: B64(jpegBuf(false)) }).reason === 'mime_not_allowed');
  check('손상 JPEG(EOI 없음) → decode_failed', P.inspectOneImage({ mimeType: 'image/jpeg', data: B64(jpegBuf(false).subarray(0, jpegBuf(false).length - 2)) }).reason === 'decode_failed');

  /* 픽셀 상한 — 13000×100 가짜 PNG 는 치수 파싱 단계에서 pixel_limit */
  {
    const big = Buffer.from(pngBuf(false));
    big.writeUInt32BE(13000, 16); big.writeUInt32BE(100, 20);
    check('픽셀 상한 초과 → pixel_limit', P.inspectOneImage({ mimeType: 'image/png', data: B64(big) }).reason === 'pixel_limit');
  }

  /* inspect 예외·미지 라우트 = 불확실 = fail-closed */
  check('미지 라우트 → privacy_check_failed', P.inspect('unknown-route', {}).code === 'privacy_check_failed');
  check('본문 null → privacy_check_failed', P.inspect('hse-agent', null).code === 'privacy_check_failed');
  let throwing = { get question() { throw new Error('boom-raw-secret'); } };
  const thr = P.inspect('hse-agent', throwing);
  check('검사 중 예외 → privacy_check_failed(원문 비노출)', thr.ok === false && thr.code === 'privacy_check_failed' && JSON.stringify(thr).indexOf('boom-raw-secret') < 0);

  /* 전송 값 화이트리스트 */
  const uk = { provider: 'gemini', apiKey: 'sec06-byok-gemini-key-NOT-REAL-0001' };
  const hSent = P.collectSentTexts('hse-agent', { question: '질문', history: [{ role: 'user', text: '앞 턴' }], userKey: uk });
  const hStr = JSON.stringify(hSent);
  check('hse-agent 화이트리스트: 질문·history 포함, userKey 미포함', hStr.includes('질문') && hStr.includes('앞 턴') && hStr.indexOf(uk.apiKey) < 0);
  const aSent = P.collectSentTexts('jsa-analyze', { meta: { taskName: '작업', site: '사업장값', notSentField: '전송안됨' }, eval: { kind: 'custom', name: '규칙명', grades: [{ label: '등급' }] }, userKey: uk, photos: [{ name: '그림.jpg', data: 'AAAA', mimeType: 'image/jpeg' }] });
  const aStr = JSON.stringify(aSent);
  check('jsa-analyze 화이트리스트: meta 13필드·eval·파일명 포함, userKey·미전송 meta 제외', aStr.includes('작업') && aStr.includes('사업장값') && aStr.includes('규칙명') && aStr.includes('등급') && aStr.includes('그림.jpg') && aStr.indexOf(uk.apiKey) < 0 && aStr.indexOf('notSentField') < 0 && aStr.indexOf('전송안됨') < 0);
  const uSent = P.collectSentTexts('jsa-upgrade', { text: '원문', meta: { docTitle: '제목', site: '사업장', otherMeta: '미전송' }, docImages: [{ name: '문서1.jpg' }], photos: [{ name: '현장1.jpg' }], userKey: uk });
  const uStr = JSON.stringify(uSent);
  check('jsa-upgrade 화이트리스트: text·meta 4필드·파일명 포함, userKey·미전송 meta 제외', uStr.includes('원문') && uStr.includes('제목') && uStr.includes('문서1.jpg') && uStr.includes('현장1.jpg') && uStr.indexOf(uk.apiKey) < 0 && uStr.indexOf('미전송') < 0);
  const sSent = P.collectSentTexts('jsa-standard-analyze', { text: '본문', userKey: uk, images: [{ data: 'AAAA' }] });
  check('jsa-standard-analyze 화이트리스트: 본문만(userKey·이미지 바이트 미포함)', JSON.stringify(sSent).includes('본문') && JSON.stringify(sSent).indexOf(uk.apiKey) < 0 && JSON.stringify(sSent).indexOf('AAAA') < 0);
}

/* ================================================================ 1. hse-agent */
section('1) hse-agent — 질문·history·BYOK·GET');
baseEnv(); resetStore();
{
  const warnLogs = [];
  const origWarn = console.warn;
  console.warn = (...a) => { warnLogs.push(a.map((x) => String(x)).join(' ')); };
  let blockedQ = null, blockedHist = null, forged = null, byokBlocked = null, clean = null, cleanByok = null;
  try {
    blockedQ = await call('hse-agent', { headers: authHeader(), body: { question: '내 번호 ' + RAW.phone + ' 알려줘' } });
    blockedHist = await call('hse-agent', { headers: authHeader(), body: { question: '그건 어떻게 처리해?', history: [{ role: 'user', text: '담당자 메일 ' + RAW.email }] } });
    forged = await call('hse-agent', { headers: authHeader(), body: { question: '연락은 ' + RAW.phone + ' 입니다', redaction: { applied: true, maskedCount: 99, byCategory: { phone: 99 } } } });
    byokBlocked = await call('hse-agent', { headers: authHeader(), body: { question: '주민번호 ' + RAW.rrn, userKey: { provider: 'gemini', apiKey: 'sec06-byok-gemini-key-NOT-REAL-0001', fallbackToServer: true } } });
    clean = await call('hse-agent', { headers: authHeader(), body: { question: '산업안전보건법 제36조 작업계획서 작성 대상과 TLV-TWA 500 ppm 기준을 알려줘' } });
    cleanByok = await call('hse-agent', { headers: authHeader(), body: { question: '안전모 착용 의무 알려줘', userKey: { provider: 'gemini', apiKey: 'sec06-byok-gemini-key-NOT-REAL-0001' } } });
  } finally { console.warn = origWarn; }

  check('질문에 합성 전화번호 → 422 privacy_blocked (phone)', blockedQ.status === 422 && blockedQ.body.error === 'privacy_blocked' && blockedQ.body.categories.indexOf('phone') >= 0, 'status=' + blockedQ.status);
  check('질문 차단 시 공급자 호출 0 · payload 바이트 0', blockedQ.ai.length === 0 && blockedQ.bytes === 0);
  check('차단 응답에 원문 전화번호 없음', JSON.stringify(blockedQ.body).indexOf(RAW.phone) < 0);
  check('history에 이메일 → 422 (history 포함 검사)', blockedHist.status === 422 && blockedHist.body.categories.indexOf('email') >= 0 && blockedHist.ai.length === 0, blockedHist.status + ' ' + JSON.stringify(blockedHist.body && blockedHist.body.categories));
  check('위조 redaction(applied/maskedCount) 무시 → 422', forged.status === 422 && forged.body.error === 'privacy_blocked' && forged.ai.length === 0);
  check('BYOK+fallbackToServer 여도 정책 우회 불가 → 422 · BYOK 포함 호출 0', byokBlocked.status === 422 && byokBlocked.ai.length === 0 && byokBlocked.all.length === 0);
  check('BYOK 차단 응답/로그에 키·개인정보 원문 0', JSON.stringify(byokBlocked.body).indexOf('sec06-byok') < 0 && JSON.stringify(byokBlocked.body).indexOf(RAW.rrn) < 0 && warnLogs.join('\n').indexOf('sec06-byok') < 0 && warnLogs.join('\n').indexOf(RAW.rrn) < 0 && warnLogs.join('\n').indexOf(RAW.phone) < 0);
  check('정상 HSE 질문(법령·수치) → 200 · 공급자 호출 ≥1', clean.status === 200 && clean.body.ok === true && clean.ai.length >= 1, 'status=' + clean.status + ' ai=' + clean.ai.length);
  check('정상 질문은 원문 그대로 전송(오탐 없음)', (clean.ai[0] || {}).bodyText && clean.ai[0].bodyText.indexOf('산업안전보건법 제36조') >= 0);
  check('BYOK 정상 텍스트 → 200 user:gemini', cleanByok.status === 200 && cleanByok.body.ok === true && String(cleanByok.body.llm && cleanByok.body.llm.provider).indexOf('user:gemini') >= 0, JSON.stringify(cleanByok.body.llm));
  const byokCall = cleanByok.ai.find((x) => x.cls === 'gemini') || {};
  check('BYOK 키는 인증 헤더(x-goog-api-key)로만 — URL·본문에 키 없음', String(byokCall.headers['x-goog-api-key'] || '') === 'sec06-byok-gemini-key-NOT-REAL-0001' && byokCall.url.indexOf('sec06-byok') < 0 && byokCall.bodyText.indexOf('sec06-byok') < 0);
  check('BYOK 정상 응답에 키 없음', JSON.stringify(cleanByok.body).indexOf('sec06-byok') < 0);

  /* 모든 합성 개인정보 유형 — hse-agent 질문 차단 */
  const cats = [
    ['rrn', '내 주민번호는 ' + RAW.rrn + ' 이야'],
    ['biz_no', '사업자 ' + RAW.biz + ' 확인'],
    ['corp_no', '법인 ' + RAW.corp + ' 확인'],
    ['card_no', '카드 ' + RAW.card + ' 결제'],
    ['account_no', '계좌 ' + RAW.acct + ' 입금'],
    ['phone', '유선 ' + RAW.phone2],
    ['email', RAW.email],
    ['name', RAW.name + ' 이 지시했어'],
    ['workplace', '사업장: ' + RAW.site],
    ['dept', '부서: ' + RAW.dept],
    ['signature', RAW.sign],
    ['org', RAW.org + ' 다녀왔어'],
    ['phone', RAW.zeroWidth],
    ['rrn', RAW.fullwidth],
    ['rrn', RAW.spaced]
  ];
  let okCount = 0; const miss = [];
  for (const [cat, q] of cats) {
    const r = await call('hse-agent', { headers: authHeader(), body: { question: q } });
    const b = r.body || {};
    const matched = r.status === 422 && b.error === 'privacy_blocked' && Array.isArray(b.categories) && b.categories.indexOf(cat) >= 0 && r.ai.length === 0 && JSON.stringify(b).indexOf(String(q).slice(0, 6)) < 0;
    if (matched) okCount++; else miss.push(cat + ':' + r.status + ':' + JSON.stringify(b.categories));
  }
  check('합성 개인정보 유형별 질문 차단 ' + okCount + '/' + cats.length, okCount === cats.length, miss.join(', '));
}
/* hse-agent GET — 외부 AI 제한·기록 최소화·정상 내장 검색 */
{
  resetStore();
  const warns = [];
  const origWarn = console.warn;
  console.warn = (...a) => { warns.push(a.map((x) => String(x)).join(' ')); };
  let g1, g2, g3;
  try {
    g1 = await call('hse-agent', { headers: authHeader(), method: 'GET', query: { q: '안전모 착용 의무' } });
    g2 = await call('hse-agent', { method: 'GET', query: { q: '안전모 착용 의무' }, headers: {} });
    g3 = await call('hse-agent', { headers: authHeader(), method: 'GET', query: { q: '연락처 ' + RAW.phone } });
  } finally { console.warn = origWarn; }
  check('인증된 GET → 200 내장 검색 · 외부 AI 0 · reason ai_requires_post', g1.status === 200 && g1.ai.length === 0 && g1.body.llm && g1.body.llm.reason === 'ai_requires_post', JSON.stringify(g1.body.llm));
  check('인증된 GET — quota 예약 0', claimsCount() === 0, 'claims=' + claimsCount());
  check('익명 GET → 기존 계약 유지(ai_requires_login · AI 0)', g2.status === 200 && g2.ai.length === 0 && g2.body.llm && g2.body.llm.reason === 'ai_requires_login');
  check('GET PII 질의 → 422 개인정보 차단(raw 질의를 내장 실시간 조회로도 내보내지 않음)', g3.status === 422 && g3.body.error === 'privacy_blocked' && g3.ai.length === 0 && g3.all.length === 0, 'status=' + g3.status + ' all=' + g3.all.length);
  check('GET 로그에 질의 원문·전화번호 없음', warns.join('\n').indexOf(RAW.phone) < 0 && warns.join('\n').indexOf('안전모 착용 의무') < 0);
}

/* ================================================================ 2. jsa-analyze split */
section('2) jsa-analyze split — 문서 원문·meta 검사');
baseEnv(); resetStore();
{
  const s1 = await call('jsa-analyze', { headers: authHeader(), body: { mode: 'split', sourceText: '1. 펌프 정비 (담당 ' + RAW.phone + ')\n2. 배관 교체' } });
  check('split 원문에 전화번호 → 422 · 공급자 0', s1.status === 422 && s1.body.error === 'privacy_blocked' && s1.body.categories.indexOf('phone') >= 0 && s1.ai.length === 0, 'status=' + s1.status);
  check('split 차단 응답에 원문 없음', JSON.stringify(s1.body).indexOf(RAW.phone) < 0 && JSON.stringify(s1.body).indexOf('펌프 정비') < 0);
  const s2 = await call('jsa-analyze', { headers: authHeader(), body: { mode: 'split', sourceText: '1. 펌프 정비\n2. 배관 교체', meta: { site: RAW.site } } });
  check('split meta.site 원문 → 422 workplace', s2.status === 422 && s2.body.categories.indexOf('workplace') >= 0 && s2.ai.length === 0);
  const s3 = await call('jsa-analyze', { headers: authHeader(), body: { mode: 'split', sourceText: '1. 펌프 정비\n2. 배관 교체', meta: { dept: RAW.dept } } });
  check('split meta.dept 원문 → 422 dept', s3.status === 422 && s3.body.categories.indexOf('dept') >= 0);
  const s4 = await call('jsa-analyze', { headers: authHeader(), body: { mode: 'split', sourceText: '1. 펌프 정비 [연락처]\n2. 배관 교체 [회사명]', meta: { site: '[사업장]', dept: '[담당부서]', process: '제1공정', date: '2026-12-20' } } });
  check('split 마스킹 표식([사업장]·[담당부서]·[연락처])은 통과 → 200', s4.status === 200 && s4.body.ok === true);
  check('split 정상 요청은 공급자 호출 ≥1 · 전송 payload에 원문 개인정보 없음', s4.ai.length >= 1 && s4.ai[0].bodyText.indexOf('[연락처]') >= 0 && s4.ai[0].bodyText.indexOf(RAW.site) < 0);
  const s5 = await call('jsa-analyze', { headers: authHeader(), body: { mode: 'split', sourceText: '1. 펌프 정비 (토출압 0.8 MPa)\n2. 배관 교체 (220V 차단 확인)' } });
  check('split 정상 HSE 수치 문서 → 200', s5.status === 200 && s5.body.ok === true, 'status=' + s5.status);
}

/* ================================================================ 3. jsa-analyze 일반 */
section('3) jsa-analyze 일반 — meta·eval 텍스트 차단 · 사진/영상 유지');
baseEnv(); resetStore();
{
  const cases = [
    ['meta.taskName 전화', { detailLevel: 'simple', meta: { taskName: '점검 ' + RAW.phone }, photos: [] }, 'phone'],
    ['meta.taskSummary 이메일', { detailLevel: 'simple', meta: { taskName: '점검', taskSummary: '문의 ' + RAW.email }, photos: [] }, 'email'],
    ['meta.owner 원문 이름', { detailLevel: 'simple', meta: { taskName: '점검', owner: RAW.owner }, photos: [] }, 'name'],
    ['meta.site 원문', { detailLevel: 'simple', meta: { taskName: '점검', site: RAW.site }, photos: [] }, 'workplace'],
    ['meta.dept 원문', { detailLevel: 'simple', meta: { taskName: '점검', dept: RAW.dept }, photos: [] }, 'dept'],
    ['meta.notes 주민번호', { detailLevel: 'simple', meta: { taskName: '점검', notes: '주민 ' + RAW.rrn }, photos: [] }, 'rrn'],
    ['eval 규칙명 전화', { detailLevel: 'simple', meta: { taskName: '점검' }, photos: [], eval: { kind: 'custom', name: '연락 ' + RAW.phone, grades: [{ label: '허용', min: '1', max: '2' }] } }, 'phone'],
    ['eval 등급 action 이름+직함', { detailLevel: 'simple', meta: { taskName: '점검' }, photos: [], eval: { kind: 'custom', name: '기준', grades: [{ label: '허용', min: '1', max: '2', action: '책임 ' + RAW.name }] } }, 'name']
  ];
  let ok = 0; const miss = [];
  for (const [label, body, cat] of cases) {
    const r = await call('jsa-analyze', { headers: authHeader(), body });
    const good = r.status === 422 && r.body.error === 'privacy_blocked' && r.body.categories.indexOf(cat) >= 0 && r.ai.length === 0;
    if (good) ok++; else miss.push(label + '→' + r.status + ':' + JSON.stringify(r.body && r.body.categories));
  }
  check('jsa-analyze 텍스트 개인정보 차단 ' + ok + '/' + cases.length, ok === cases.length, miss.join(', '));

  const maskedBody = { detailLevel: 'simple', meta: { taskName: '컨베이어 롤러 청소', site: '[사업장]', dept: '[담당부서]', owner: '[작업책임자]', taskSummary: '문의 [연락처] / [이메일]' }, photos: [], redaction: { applied: true, maskedCount: 4 } };
  const m1 = await call('jsa-analyze', { headers: authHeader(), body: maskedBody });
  check('마스킹 표식으로 보낸 정상 텍스트 → 200 · 공급자 호출 ≥1', m1.status === 200 && m1.body.ok === true && m1.ai.length >= 1, 'status=' + m1.status);

  /* 실제 전송 값 화이트리스트 — 전송되지 않는 meta 필드에 개인정보가 있어도 막지 않음(오탐 방지) */
  const extraBody = { detailLevel: 'simple', meta: { taskName: '컨베이어 롤러 청소', notSentField: RAW.phone }, photos: [] };
  const e1 = await call('jsa-analyze', { headers: authHeader(), body: extraBody });
  check('전송되지 않는 meta 확장 필드는 차단하지 않음(화이트리스트)', e1.status === 200 && e1.ai.length >= 1 && e1.ai[0].bodyText.indexOf(RAW.phone) < 0, 'status=' + e1.status);

  /* 사진·영상 — 제품 결정(2026-12-21: 사진·영상 유지) + SEC-06 FOLLOW-UP(2027-01-02):
     이미지는 전송 직전 확인 imageConsent 가 있을 때만 전송한다. 없거나 개수가 다르면 422. */
  const img = IMG();
  const claimsBeforeImg = claimsCount();
  const i1 = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [img], imageConsent: consent(1) } });
  check('유효 JPEG 사진 → 200 · 공급자에게 사진 전달(사진 유지)', i1.status === 200 && i1.body.ok === true && i1.ai.length >= 1 && i1.ai[0].bodyText.indexOf(img.data) >= 0, 'status=' + i1.status + ' ai=' + i1.ai.length);
  check('사진 요청도 quota 예약 1 · 응답에 이미지 바이트 없음', claimsCount() === claimsBeforeImg + 1 && JSON.stringify(i1.body).indexOf(img.data.slice(0, 24)) < 0);

  const i2 = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [img], imageConsent: consent(1), redaction: { applied: true, maskedCount: 12, images: 1 } } });
  check('redaction 플래그가 있어도 사진은 그대로 전송(200)', i2.status === 200 && i2.ai.length >= 1 && i2.ai[0].bodyText.indexOf(img.data) >= 0);
  const i3 = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [Object.assign({}, img, { masked: true, maskedCount: 5, applied: true, maskedRegions: 9 })], imageConsent: consent(1) } });
  check('자작 마스킹 메타가 붙은 사진도 차단하지 않음(200)', i3.status === 200 && i3.ai.length >= 1);
  const i4 = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [{ name: 'doc.jpg', mimeType: 'image/jpeg', data: B64(pngBuf(false)) }], imageConsent: consent(1) } });
  check('사진 MIME 표기 차이도 프라이버시 가드가 막지 않음(200)', i4.status === 200 && i4.ai.length >= 1, 'status=' + i4.status);
  const i5 = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [{ name: 'x.jpg', mimeType: 'image/jpeg', data: 'AAAA' }], imageConsent: consent(1) } });
  check('손상 사진도 프라이버시 가드가 막지 않음(200)', i5.status === 200 && i5.ai.length >= 1, 'status=' + i5.status);
  const i6 = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [PNG_IMG({ name: 'scan.png' })], imageConsent: consent(1) } });
  check('PNG 스캔 문서 사진 → 200 · 공급자 전달', i6.status === 200 && i6.ai.length >= 1 && i6.ai[0].bodyText.indexOf(PNG_IMG().data) >= 0);
  const i6c = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [IMG({ data: B64(jpegBuf(true)) })], imageConsent: consent(1) } });
  check('EXIF 포함 사진도 차단하지 않음(200)', i6c.status === 200 && i6c.ai.length >= 1);
  const i7 = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [IMG({ name: '연락처 ' + RAW.phone + '.jpg' })], imageConsent: consent(1) } });
  check('파일명에 개인정보가 있으면 텍스트 가드가 422로 차단(사진 때문이 아님)', i7.status === 422 && i7.body.error === 'privacy_blocked' && i7.body.categories.indexOf('phone') >= 0 && i7.ai.length === 0, 'status=' + i7.status + ' cats=' + JSON.stringify(i7.body && i7.body.categories));

  /* SEC-06 FOLLOW-UP — 전송 직전 확인(동의·가림 확인) 계약 */
  const i8 = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [img] } });
  check('사진+동의 없음 → 422 image_consent_required · 공급자 0 · 이미지 0', i8.status === 422 && i8.body.code === 'image_consent_required' && i8.ai.length === 0, 'status=' + i8.status + ' code=' + (i8.body && i8.body.code));
  const i9 = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [img], imageConsent: consent(2) } });
  check('사진 1장인데 동의 images=2(위조/불일치) → 422 image_consent_mismatch · 공급자 0', i9.status === 422 && i9.body.code === 'image_consent_mismatch' && i9.ai.length === 0, 'status=' + i9.status + ' code=' + (i9.body && i9.body.code));
  const i10 = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [img], redaction: { applied: true, acknowledged: true, maskReviewed: true, images: 1 } } });
  check('위조 redaction 플래그만으로는 사진 전송 불가(422) · 공급자 0', i10.status === 422 && i10.body.code === 'image_consent_required' && i10.ai.length === 0, 'status=' + i10.status + ' code=' + (i10.body && i10.body.code));

  /* 영상 프레임(시간 축 값 포함) */
  const v1 = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', sourceType: 'video', frameTimestamps: [0, 3.2], meta: { taskName: '컨베이어 청소' }, photos: [IMG({ name: '영상 00분00초' }), IMG({ name: '영상 00분03초' })], imageConsent: consent(2) } });
  check('영상 프레임 2장 → 200 · 공급자에게 프레임 전달(영상 유지)', v1.status === 200 && v1.body.ok === true && v1.ai.length >= 1 && v1.ai[0].bodyText.indexOf(IMG().data) >= 0, 'status=' + v1.status);
  /* 배치(사진 여러 장) */
  const b1 = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [IMG({ name: 'a.jpg' }), IMG({ name: 'b.jpg' }), IMG({ name: 'c.jpg' })], imageConsent: consent(3) } });
  check('배치 사진 3장 → 200 · 공급자 호출', b1.status === 200 && b1.ai.length >= 1, 'status=' + b1.status);
  /* 이미지 + BYOK */
  const byokImg = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [img], imageConsent: consent(1), userKey: { provider: 'gemini', apiKey: 'sec06-byok-gemini-key-NOT-REAL-0001', fallbackToServer: true } } });
  check('이미지 + BYOK → 200 · BYOK 공급자 호출 · 응답에 키 없음', byokImg.status === 200 && byokImg.all.length >= 1 && JSON.stringify(byokImg.body).indexOf('sec06-byok-gemini-key-NOT-REAL-0001') < 0, 'status=' + byokImg.status);
  /* 파일명에 개인정보만 있는 요청(이미지 없음)은 파일명이 전송되지 않으므로 오탐 없음 */
  const nameOnly = await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [] } });
  check('이미지 없는 정상 요청 → 200(비어 있지 않은 가림 건수를 요구하지 않음)', nameOnly.status === 200 && nameOnly.body.ok === true);
}

/* ================================================================ 4. jsa-upgrade */
section('4) jsa-upgrade — 원문·meta 텍스트 차단 · 문서 이미지/현장 사진 유지');
baseEnv(); resetStore();
{
  const baseText = '컨베이어 롤러 교체 작업. 전원을 차단하고 덮개를 열어 롤러를 교체한 뒤 덮개를 닫고 재가동한다. 작업자는 안전화와 장갑을 착용한다.';
  const u1 = await call('jsa-upgrade', { headers: authHeader(), body: { detailLevel: 'simple', text: baseText + ' 담당 ' + RAW.phone, docImages: [], photos: [] } });
  check('upgrade 원문에 전화번호 → 422 · 공급자 0', u1.status === 422 && u1.body.error === 'privacy_blocked' && u1.ai.length === 0);
  const u2 = await call('jsa-upgrade', { headers: authHeader(), body: { detailLevel: 'simple', text: baseText, meta: { site: RAW.site }, docImages: [], photos: [] } });
  check('upgrade meta.site 원문 → 422 workplace', u2.status === 422 && u2.body.categories.indexOf('workplace') >= 0 && u2.ai.length === 0);
  const u3 = await call('jsa-upgrade', { headers: authHeader(), body: { detailLevel: 'simple', text: baseText, meta: { site: '[사업장]', docTitle: '컨베이어 롤러 교체', process: '제1공정', equipment: '컨베이어' }, docImages: [], photos: [] } });
  check('upgrade 마스킹 표식 정상 텍스트 → 200 · 공급자 호출 ≥1', u3.status === 200 && u3.body.ok === true && u3.ai.length >= 1, 'status=' + u3.status + ' ai=' + u3.ai.length);
  const u4Img = IMG({ name: '기존문서.jpg' });
  const u4 = await call('jsa-upgrade', { headers: authHeader(), body: { detailLevel: 'simple', text: baseText, docImages: [u4Img], photos: [], imageConsent: consent(1) } });
  check('upgrade 문서 이미지(docImages) → 200 · 공급자에게 이미지 전달(사진 유지)', u4.status === 200 && u4.body.ok === true && u4.ai.length >= 1 && u4.ai[0].bodyText.indexOf(u4Img.data) >= 0, 'status=' + u4.status);
  const u5Img = IMG({ name: '현장.jpg' });
  const u5 = await call('jsa-upgrade', { headers: authHeader(), body: { detailLevel: 'simple', text: baseText, docImages: [], photos: [u5Img], imageConsent: consent(1) } });
  check('upgrade 현장 사진(photos) → 200 · 공급자에게 사진 전달', u5.status === 200 && u5.ai.length >= 1 && u5.ai[0].bodyText.indexOf(u5Img.data) >= 0, 'status=' + u5.status);
  const u6 = await call('jsa-upgrade', { headers: authHeader(), body: { detailLevel: 'simple', text: baseText, docImages: [{ name: 'scan.png', mimeType: 'image/png', data: B64(pngBuf(false)) }], photos: [], imageConsent: consent(1), redaction: { applied: true, imagesMasked: 1, maskedCount: 5 } } });
  check('upgrade PNG 문서 이미지 + redaction 플래그 → 200', u6.status === 200 && u6.ai.length >= 1, 'status=' + u6.status);
  const u7 = await call('jsa-upgrade', { headers: authHeader(), body: { detailLevel: 'simple', text: baseText, docImages: [{ name: 'bad.jpg', mimeType: 'image/jpeg', data: B64(pngBuf(false)) }], photos: [], imageConsent: consent(1) } });
  check('upgrade MIME 표기 이미지 → 프라이버시 가드가 막지 않음(200)', u7.status === 200 && u7.ai.length >= 1, 'status=' + u7.status);
  const u7b = await call('jsa-upgrade', { headers: authHeader(), body: { detailLevel: 'simple', text: baseText, docImages: [IMG({ name: '기존문서.jpg' })], photos: [] } });
  check('upgrade 문서 이미지+동의 없음 → 422 image_consent_required · 공급자 0', u7b.status === 422 && u7b.body.code === 'image_consent_required' && u7b.ai.length === 0, 'status=' + u7b.status + ' code=' + (u7b.body && u7b.body.code));
  const u8 = await call('jsa-upgrade', { headers: authHeader(), body: { detailLevel: 'simple', text: baseText + ' ' + RAW.rrn, docImages: [], photos: [], userKey: { provider: 'gemini', apiKey: 'sec06-byok-gemini-key-NOT-REAL-0001' } } });
  check('upgrade BYOK + 개인정보 원문 → 422 · BYOK 포함 호출 0', u8.status === 422 && u8.all.length === 0);
}

/* ================================================================ 5. jsa-standard-analyze */
section('5) jsa-standard-analyze — 본문 텍스트 차단 · 스캔 이미지 유지');
baseEnv(); resetStore();
{
  const baseText = '테스트용 위험성평가 표준 문서 본문입니다. 빈도와 강도, 위험도 등급 기준이 표로 적혀 있습니다.';
  const t1 = await call('jsa-standard-analyze', { headers: authHeader(), body: { text: baseText + ' 문의 ' + RAW.email, images: [] } });
  check('standard 본문에 이메일 → 422 · 공급자 0', t1.status === 422 && t1.body.categories.indexOf('email') >= 0 && t1.ai.length === 0);
  const t2 = await call('jsa-standard-analyze', { headers: authHeader(), body: { text: baseText, images: [PNG_IMG()], imageConsent: consent(1) } });
  check('standard 스캔 이미지(images) → 200 · 공급자에게 이미지 전달(사진 유지)', t2.status === 200 && t2.body.ok === true && t2.ai.length >= 1 && t2.ai[0].bodyText.indexOf(PNG_IMG().data) >= 0, 'status=' + t2.status);
  const t3 = await call('jsa-standard-analyze', { headers: authHeader(), body: { text: baseText, images: [{ name: 'x.jpg', mimeType: 'image/jpeg', data: B64(pngBuf(false)) }], imageConsent: consent(1) } });
  check('standard MIME 표기 이미지 → 프라이버시 가드가 막지 않음(200)', t3.status === 200 && t3.ai.length >= 1, 'status=' + t3.status);
  const t3b = await call('jsa-standard-analyze', { headers: authHeader(), body: { text: baseText, images: [PNG_IMG()] } });
  check('standard 스캔 이미지+동의 없음 → 422 image_consent_required · 공급자 0', t3b.status === 422 && t3b.body.code === 'image_consent_required' && t3b.ai.length === 0, 'status=' + t3b.status + ' code=' + (t3b.body && t3b.body.code));
  const t4 = await call('jsa-standard-analyze', { headers: authHeader(), body: { text: baseText, images: [] } });
  check('standard 정상 텍스트 → 200 · 공급자 호출 ≥1', t4.status === 200 && t4.body.ok === true && t4.ai.length >= 1, 'status=' + t4.status + ' ai=' + t4.ai.length);
  const t5 = await call('jsa-standard-analyze', { headers: authHeader(), body: { text: baseText + ' ' + RAW.phone, images: [], userKey: { provider: 'openai', apiKey: 'sec06-byok-openai-key-NOT-REAL-0002' } } });
  check('standard BYOK + 개인정보 → 422 · BYOK 포함 호출 0', t5.status === 422 && t5.all.length === 0);
}

/* ================================================================ 6. 응답·로그 원문 0 */
section('6) 차단 시 응답·로그에 원문 개인정보·키·이미지 바이트 0');
baseEnv(); resetStore();
{
  const logs = [];
  const origWarn = console.warn, origErr = console.error, origLog = console.log;
  const cap = (...a) => { logs.push(a.map((x) => String(x)).join(' ')); };
  console.warn = cap; console.error = cap; console.log = cap;
  const responses = [];
  try {
    responses.push(await call('hse-agent', { headers: authHeader(), body: { question: '연락처 ' + RAW.phone + ' 주민 ' + RAW.rrn + ' 메일 ' + RAW.email } }));
    responses.push(await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: RAW.name + ' ' + RAW.phone }, photos: [] } }));
    responses.push(await call('jsa-analyze', { headers: authHeader(), body: { detailLevel: 'simple', meta: { taskName: '작업', notes: '사업자 ' + RAW.biz }, photos: [] } }));
    responses.push(await call('jsa-upgrade', { headers: authHeader(), body: { detailLevel: 'simple', text: '기존 JSA 문서 원문입니다. '+RAW.email+' '+RAW.phone+' 내용을 채웁니다 충분한 길이의 본문입니다.', docImages: [], photos: [] } }));
    responses.push(await call('jsa-standard-analyze', { headers: authHeader(), body: { text: '표준 문서 본문입니다. '+RAW.rrn+' '+RAW.phone+' 빈도와 강도 등급 기준이 적혀 있습니다.', images: [] } }));
  } finally { console.warn = origWarn; console.error = origErr; console.log = origLog; }
  const respJson = JSON.stringify(responses.map((r) => r.body));
  const logAll = logs.join('\n');
  const sauce = [RAW.phone, RAW.rrn, RAW.email, RAW.name, RAW.site, RAW.dept, RAW.owner, 'sec06-byok', B64(jpegBuf(false)).slice(0, 24), B64(pngBuf(false)).slice(0, 24)];
  const leakResp = sauce.filter((s) => respJson.indexOf(s) >= 0);
  const leakLog = sauce.filter((s) => logAll.indexOf(s) >= 0);
  check('차단 응답 5건 모두 422', responses.every((r) => r.status === 422));
  check('응답 어디에도 원문 개인정보·이미지 바이트 없음', leakResp.length === 0, leakResp.join(','));
  check('로그 어디에도 원문 개인정보·이미지 바이트·키 없음', leakLog.length === 0, leakLog.join(','));
  const allBlockedKeys = responses.every((r) => { const b = r.body || {}; return b.ok === false && typeof b.code === 'string' && Array.isArray(b.categories) && typeof b.message === 'string' && Object.keys(b).every((k) => ['ok', 'error', 'code', 'categories', 'message'].indexOf(k) >= 0); });
  check('차단 응답은 유형 코드·categories·고정 안내만 (원문 필드 없음)', allBlockedKeys);
}

/* ================================================================ 7. quota 예약 전 차단 */
section('7) 개인정보 차단은 quota 예약(L.reserve) 전 — 차단 시 소모 0');
baseEnv(); resetStore();
{
  const blockedCases = [
    ['hse-agent', { question: '전화 ' + RAW.phone }],
    ['jsa-analyze', { detailLevel: 'simple', meta: { taskName: '점검 ' + RAW.phone }, photos: [] }],
    ['jsa-analyze', { detailLevel: 'simple', meta: { taskName: '점검', notes: '메일 ' + RAW.email }, photos: [] }],
    ['jsa-analyze', { mode: 'split', sourceText: '1. 점검 ' + RAW.phone }],
    ['jsa-upgrade', { detailLevel: 'simple', text: '기존 JSA 문서 원문입니다. 작업 내용과 대책을 적습니다. ' + RAW.phone, docImages: [], photos: [] }],
    ['jsa-standard-analyze', { text: '테스트용 위험성평가 표준 문서 본문입니다. 빈도와 강도, 위험도 등급 기준이 표로 적혀 있습니다. ' + RAW.phone, images: [] }]
  ];
  let blockedOk = 0;
  for (const [route, body] of blockedCases) {
    resetStore();
    const r = await call(route, { headers: authHeader(), body });
    if (r.status === 422 && r.ai.length === 0 && claimsCount() === 0) blockedOk++;
  }
  check('차단 6경로 모두 quota 예약 0 (422 · 공급자 0 · 저장소 claims 0)', blockedOk === blockedCases.length, blockedOk + '/' + blockedCases.length);

  const cleanCases = [
    ['hse-agent', { question: '안전모 착용 의무 알려줘' }],
    ['jsa-analyze', { detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [] }],
    ['jsa-analyze', { mode: 'split', sourceText: '1. 펌프 정비\n2. 배관 교체' }],
    ['jsa-upgrade', { detailLevel: 'simple', text: '컨베이어 롤러 교체 작업. 전원을 차단하고 덮개를 열어 롤러를 교체한 뒤 덮개를 닫고 재가동한다.', docImages: [], photos: [] }],
    ['jsa-standard-analyze', { text: '테스트용 위험성평가 표준 문서 본문입니다. 빈도와 강도, 위험도 등급 기준이 표로 적혀 있습니다.', images: [] }]
  ];
  let cleanOk = 0;
  for (const [route, body] of cleanCases) {
    resetStore();
    const r = await call(route, { headers: authHeader(), body });
    if (r.status === 200 && claimsCount() === 1) cleanOk++;
  }
  check('개인정보 없는 정상 텍스트 5경로 → 200 · 예약 정확히 1', cleanOk === cleanCases.length, cleanOk + '/' + cleanCases.length);
}

/* ================================================================ 8. 폴백·헤지드 앞 차단 */
section('8) 폴백·헤지드 체인(Gemini→Groq→OpenRouter) 및 BYOK 앞에서 차단');
baseEnv(); resetStore();
{
  const cases = [
    ['hse-agent', { question: '내 번호 ' + RAW.phone }],
    ['jsa-analyze', { mode: 'split', sourceText: '1. 점검 ' + RAW.phone }],
    ['jsa-analyze', { detailLevel: 'simple', meta: { taskName: '점검', notes: '메일 ' + RAW.email }, photos: [] }],
    ['jsa-upgrade', { detailLevel: 'simple', text: '기존 JSA 문서 원문입니다. 작업 내용을 충분한 길이로 적습니다. ' + RAW.email, docImages: [], photos: [] }],
    ['jsa-standard-analyze', { text: '위험성평가 표준 문서 본문입니다. 빈도 강도 등급 기준이 적혀 있습니다. ' + RAW.rrn, images: [] }]
  ];
  let ok = 0;
  for (const [route, body] of cases) {
    const r = await call(route, { headers: authHeader(), body });
    if (r.status === 422 && r.all.length === 0 && r.ai.length === 0 && r.bytes === 0) ok++;
  }
  check('Gemini·Groq·OpenRouter·BYOK 모두 호출 0 (5경로)', ok === cases.length, ok + '/' + cases.length);
  check('차단 시 스텁 공급자로 전송된 요청 payload 바이트 총합 0', fetchLog.filter((x) => ['gemini', 'groq', 'openrouter', 'openai'].indexOf(x.cls) >= 0).length === 0);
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
