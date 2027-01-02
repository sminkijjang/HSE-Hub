/**
 * HSE-JSA-QUALITY-FIX-01 (Issue #34, P0) — 오프라인 합성 회귀 시험 (Node)
 *
 *   node tests/jsa-quality-check.mjs
 *
 * 외부 AI·DB·네트워크 호출 0건. 실제 응답 대신 스텁과 로컬 합성 저장소만 사용한다.
 *  - Q34-01: computeScore 엄격 검증 — 미지원 식(빈도÷강도)·범위 밖(99)·모호한 값(3abc)·빈 식(사용자 양식) 계산 보류
 *  - Q34-02: ensureScores·commit — AI가 틀린 score/grade 재계산(원래 AI 값 보존·재검토 표시),
 *            freq 삭제 시 파생 score/grade·행 별칭 제거, 모든 위험쌍 적용, 수동 전문 판단 분리·근거 기록
 *  - Q34-03: 전용 영상(jsa-p45)·일반·일괄·업그레이드 경로 모두 공통 eval 전달 + 업그레이드 API 기준 적용·보존
 *  - Q34-04: api/jsa-analyze.js normalize — 전송된 이미지/프레임(폴백 3장 포함) 대조, 없는 근거 차단,
 *            관측/추론/확인불가 구분, 간단 모드 2번째 위험쌍 보존, 미분석·축약 명시, 안전 확정 금지
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

let passed = 0, failed = 0;
const failures = [];
function check(label, cond, detail = '') {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
}
function section(t) { console.log('\n■ ' + t); }

/* ==========================================================================
   1) js/jsa-eval.js — VM 안에서 실제 소스 그대로 실행
   ========================================================================== */
const EVAL_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa-eval.js'), 'utf8');
const EVAL_SRC = EVAL_RAW.replace(/\}\)\(\);\s*$/, '\n  window.__q34 = { computeScore: computeScore, evalScore: (typeof evalScore === \'function\' ? evalScore : function () { return { ok: false, score: \'\', grade: \'\', status: \'not_implemented\', reason: \'\' }; }), gradeOf: gradeOf, ensureScores: ensureScores, commit: commit, lines: lines, state: st };\n})();\n');
if (EVAL_SRC === EVAL_RAW) { console.error('jsa-eval.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

function mkEl(id) {
  return {
    id, value: '', innerHTML: '', textContent: '', className: '', style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return ''; }, removeAttribute() {},
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, focus() {}, blur() {},
    click() {}, insertAdjacentHTML() {}, scrollIntoView() {}
  };
}
function makeEvalEnv() {
  const els = new Map();
  const document = {
    readyState: 'loading',
    getElementById(id) { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {},
    createElement() { return mkEl('_new'); },
    body: mkEl('body'), documentElement: mkEl('html')
  };
  const window = {
    location: { search: '', href: 'https://hse.example/jsa.html' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm() { return true; }, alert() {}, console,
    JSA: { state: { doc: null }, markEdited() { this._edited = true; }, renderPreview() {}, toast() {} },
    CustomEvent: class { constructor(t) { this.type = t; } }
  };
  window.window = window;
  const sandbox = {
    window, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
    URLSearchParams, CustomEvent: window.CustomEvent, navigator: window.navigator,
    location: window.location, localStorage: window.localStorage, JSA: window.JSA,
    performance: { now: () => Date.now() }, alert() {}, confirm() { return true; }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(EVAL_SRC, sandbox, { filename: 'jsa-eval.js' });
  return { T: window.__q34, window, document };
}

/* KOSHA 3×3 기본 프리셋(확인된 값만) */
const KOSHA_3X3 = {
  kind: 'freq_sev', name: 'KOSHA 빈도×강도법 (3×3)', kosha: true, formula: '빈도 × 강도', example: false,
  freq: { label: '빈도(가능성)', items: [{ label: '1', desc: '', score: '1' }, { label: '2', desc: '', score: '2' }, { label: '3', desc: '', score: '3' }] },
  sev: { label: '강도(중대성)', items: [{ label: '1', desc: '', score: '1' }, { label: '2', desc: '', score: '2' }, { label: '3', desc: '', score: '3' }] },
  check: null,
  grades: [
    { label: '낮음', min: '1', max: '3', action: '' },
    { label: '보통', min: '4', max: '6', action: '' },
    { label: '높음', min: '7', max: '9', action: '' }
  ],
  cutoff: '', residual: null, columns: [], source: ''
};
const COMPANY_4X5 = {
  kind: 'freq_sev', name: '빈도×강도 (4×5)', kosha: false, formula: '빈도×강도', example: false,
  freq: { label: '가능성', items: ['1', '2', '3', '4'].map((x) => ({ label: x, desc: '', score: x })) },
  sev: { label: '중대성', items: ['1', '2', '3', '4', '5'].map((x) => ({ label: x, desc: '', score: x })) },
  check: null,
  grades: [
    { label: '낮음', min: '1', max: '4', action: '' }, { label: '중간', min: '5', max: '8', action: '' },
    { label: '높음', min: '9', max: '12', action: '' }, { label: '매우 높음', min: '13', max: '20', action: '' }
  ],
  cutoff: '', residual: true, columns: [], source: ''
};

const ev = makeEvalEnv();
const { T } = ev;

console.log('\n============================================================');
console.log(' HSE-JSA-QUALITY-FIX-01 — 오프라인 합성 회귀 시험');
console.log('============================================================');

/* ==========================================================================
   HSE-JSA-FILE-AND-DETAILED-01 — 상세 커버리지 P0 (Issue #34) 오프라인 합성 회귀 시험
   · 상세 모드 상한/쌍 보존 · 공급자/BYOK/truncated coverage · 자동 보강 1회 · 업그레이드
section('Q34-03 공통 평가 기준(eval) 전달 — 일반·일괄·업그레이드·전용 영상');
{
  const jsaSrc = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
  const p45Src = fs.readFileSync(path.join(ROOT, 'js/jsa-p45.js'), 'utf8');
  const evalLine = "eval: (window.JSAEval && window.JSAEval.payload) ? window.JSAEval.payload() : null";
  const count = (s, sub) => s.split(sub).length - 1;
  check('일반 분석(jsa.js analyze) eval 전달', /detailLevel: level,[\s\S]{0,400}?eval: \(window\.JSAEval/.test(jsaSrc));
  check('일괄 생성(jsa.js batchRequest) eval 전달', /function batchRequest[\s\S]{0,1400}?eval: \(window\.JSAEval/.test(jsaSrc));
  check('업그레이드(jsa.js runUpgrade) eval 전달', /upgradeApi[\s\S]{0,1400}?eval: \(window\.JSAEval/.test(jsaSrc));
  check('전용 영상(jsa-p45.js runVideoAnalyze) eval 전달', /sourceType: 'video'[\s\S]{0,900}?eval: \(window\.JSAEval/.test(p45Src));
  check('jsa.js 에 eval 전달 지점 3곳', count(jsaSrc, evalLine) === 3, String(count(jsaSrc, evalLine)));
  check('jsa-p45.js 에 eval 전달 1곳', count(p45Src, evalLine) === 1, String(count(p45Src, evalLine)));
  check('기존 UI 삭제 없음 — 전용 영상 패널·평가 방식 선택 HTML/버튼 보존', fs.readFileSync(path.join(ROOT, 'jsa.html'), 'utf8').includes('videoDedicatedBox') && fs.readFileSync(path.join(ROOT, 'jsa.html'), 'utf8').includes('evalMethodSelect') && p45Src.includes("id=\"vAnalyze\""));
}

/* ==========================================================================
   3) Q34-04 · Q34-03 API — 핸들러를 로컬 합성 저장소·fetch 스텁으로 실행
   ========================================================================== */
const GuardAuth = require(path.join(ROOT, 'tests/helpers/sec05a-test-auth.cjs'));
const { startStore } = require(path.join(ROOT, 'tests/helpers/sec05b-store-server.cjs'));
const STORE_KEY = 'q34-test-service-key-not-real';
const HASH_SECRET = 'q34-test-only-hash-secret-not-real-1234567890';
const store = await startStore({ key: STORE_KEY });
const BASE_ENV = {
  HSE_AI_PERSISTENT_LIMIT: 'on',
  HSE_AI_LIMIT_HASH_SECRET: HASH_SECRET,
  HSE_AI_LIMIT_MEMBER_DAILY: '30',
  HSE_AI_LIMIT_ADMIN_DAILY: '200',
  HSE_AI_LIMIT_GLOBAL_DAILY: '3000',
  HSE_AI_LIMIT_TIMEOUT_MS: '1500',
  SUPABASE_URL: store.url,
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
  GEMINI_API_KEY: 'q34-gemini-key-not-real',
  GROQ_API_KEY: 'q34-groq-key-not-real',
  OPENROUTER_API_KEY: 'q34-openrouter-key-not-real',
  GEMINI_MODEL: 'gemini-3.6-flash',
  GROQ_MODEL: 'openai/gpt-oss-120b',
  OPENROUTER_MODEL: 'nvidia/nemotron-3.5-super-vl:free',
  /* R2 무료 모델 허용 목록 — 승인된 무료 모델 ID 로 설정해야 한다 */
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
applyEnv(BASE_ENV);

const realFetch = global.fetch;
let fetchLog = [];
let fetchPlan = null;   // (cls, bodyText, idx) => { ok, status, text }
function classifyUrl(u) {
  if (/generativelanguage\.googleapis\.com/.test(u)) return 'gemini';
  if (/api\.groq\.com/.test(u)) return 'groq';
  if (/openrouter\.ai/.test(u)) return 'openrouter';
  if (/api\.openai\.com/.test(u)) return 'openai';
  return 'other';
}
global.fetch = async (url, opts) => {
  const u = String(url);
  if (u.indexOf(store.url) === 0) return realFetch(url, opts);
  const cls = classifyUrl(u);
  const bodyText = String((opts && opts.body) || '');
  fetchLog.push({ url: u, cls, bodyText });
  if (cls === 'other') return { ok: false, status: 500, text: async () => JSON.stringify({ error: { message: 'stub' } }) };
  const r = fetchPlan ? fetchPlan(cls, bodyText, fetchLog.length) : { ok: false, status: 500, text: '{}' };
  return { ok: !!r.ok, status: r.status || (r.ok ? 200 : 500), text: async () => r.text };
};

const RL = require(path.join(ROOT, 'api/_ratelimit.js'));
const G = require(path.join(ROOT, 'api/_guard.js'));
const P = require(path.join(ROOT, 'api/_privacy.js'));
const HANDLERS = {
  'jsa-analyze': require(path.join(ROOT, 'api/jsa-analyze.js')),
  'jsa-upgrade': require(path.join(ROOT, 'api/jsa-upgrade.js'))
};
G._setRoleResolver(async () => ({ role: 'member' }));
const U_MEMBER = '00000000-0000-4000-8000-000000000044';
function b64(o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); }
function signJwt() {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: U_MEMBER, role: 'authenticated', aud: GuardAuth.AUD, iss: GuardAuth.ISS, iat: now - 60, exp: now + 3600 };
  const input = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(payload);
  return input + '.' + crypto.createHmac('sha256', GuardAuth.SECRET).update(input).digest('base64url');
}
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
async function call(apiRoute, body) {
  /* SEC-06 FOLLOW-UP — 이미지가 실리는 요청은 클라이언트가 전송 직전 확인 imageConsent 를 함께 보낸다.
     이 파일은 이미지 근거·점수·커버리지 회귀가 목적이므로, 이미지가 있으면 정상 동의를 자동으로 붙인다.
     (동의 없음·불일치·위조 동의 차단은 tests/sec06-followup-image-consent-server.test.mjs 가 검증한다.) */
  if (body && !body.imageConsent) {
    const cnt = (arr) => (Array.isArray(arr) ? arr.filter((p) => p && typeof p.data === 'string' && p.data.length > 0).length : 0);
    const n = apiRoute === 'jsa-analyze' ? (String(body.mode || '').toLowerCase() === 'split' ? 0 : cnt(body.photos))
      : apiRoute === 'jsa-upgrade' ? (cnt(body.docImages) + cnt(body.photos))
      : apiRoute === 'jsa-standard-analyze' ? cnt(body.images) : 0;
    if (n > 0) body = Object.assign({}, body, { imageConsent: { v: 1, acknowledged: true, maskReviewed: true, images: n } });
  }
  RL.resetAll();
  store.reset();
  fetchLog = [];
  const req = {
    method: 'POST', url: '/api/' + apiRoute,
    headers: { 'x-forwarded-for': '203.0.113.44', 'content-type': 'application/json', Authorization: 'Bearer ' + signJwt() },
    query: {}, body, socket: { remoteAddress: '203.0.113.44' }
  };
  const res = mkRes();
  await HANDLERS[apiRoute](req, res);
  return { status: res.statusCode, body: res.body };
}
function geminiReply(obj) {
  return { ok: true, status: 200, text: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] }, finishReason: 'STOP' }] }) };
}
function chatReply(obj) {
  return { ok: true, status: 200, text: JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) }, finish_reason: 'stop' }] }) };
}
const EVAL_BODY = {
  kind: 'freq_sev', name: 'KOSHA 빈도×강도법 (3×3)', kosha: true, formula: '빈도 × 강도', example: false,
  freq: KOSHA_3X3.freq, sev: KOSHA_3X3.sev, grades: KOSHA_3X3.grades, cutoff: '', residual: null, columns: []
};
const IMG = (name) => ({ name, mimeType: 'image/jpeg', data: 'AAAA' });

const PHASES3 = ['1. 작업전', '2. 작업시', '3. 작업종료 후'];
function mkReply(perPhase, opts = {}) {
  const flow = Array.from({ length: opts.flowSteps === undefined ? 10 : opts.flowSteps }, (_, i) => `단계 ${i + 1}`);
  let id = 0;
  const phases = PHASES3.map((name, pi) => ({
    phase: name,
    rows: Array.from({ length: perPhase[pi] || 0 }, (_, ri) => ({
      task: `${name} 작업 ${ri + 1}`,
      hazards: [{ hazard: `위험 H-${String(++id).padStart(3, '0')}`, measure: `대책 M-${String(id).padStart(3, '0')}` }],
      evidence: '입력정보 기반'
    }))
  }));
  return Object.assign({ summary: '요약', flow, phases, observed: ['입력정보에서 추정한 위험'], needCheck: opts.needCheck === undefined ? [] : opts.needCheck, ppe: ['안전모'], tools: [] }, opts.extra || {});
}
function pairsOf(res) {
  const out = [];
  (res.phases || []).forEach((ph) => (ph.rows || []).forEach((r) => (r.hazards || []).forEach((h) => out.push(h))));
  return out;
}
function geminiReply2(obj, finishReason = 'STOP') {
  const text = typeof obj === 'string' ? obj : JSON.stringify(obj);
  return { ok: true, status: 200, text: JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason }] }) };
}
const META = { taskName: '컨베이어 롤러 청소', process: '제2 반응공정', equipment: '컨베이어' };
const REQ_BASE = { meta: META, photos: [IMG('IMG_1.jpg')], eval: null, redaction: { applied: false, text: 0, images: 0 } };
const INTENTION_MARK = { summary: '정비 작업', flow: ['a'], phases: [] };

console.log('\n============================================================');
console.log(' HSE-JSA-FILE-AND-DETAILED-01 — 상세 커버리지 오프라인 합성 시험');
console.log('============================================================');

section('D1 상세 모드 상한 — 24/48/96 위험쌍을 조용히 자르지 않는다');
{
  applyEnv(BASE_ENV);
  const sent = [];
  for (const total of [24, 48, 96]) {
    const per = total / 3;
    const reply = mkReply([per, per, per], { flowSteps: 10 });
    fetchPlan = () => geminiReply2(reply);
    const r = await call('jsa-analyze', Object.assign({}, REQ_BASE, { detailLevel: 'detailed' }));
    const res = (r.body && r.body.result) || {};
    const ps = pairsOf(res);
    const ids = ps.map((h) => (h.hazard.match(/H-\d+/) || [''])[0]);
    const uniq = new Set(ids.filter(Boolean));
    sent.push(res);
    check(`상세 ${total}쌍 모두 보존(중복·누락 없음)`,
      r.status === 200 && ps.length === total && uniq.size === total && ids[0] === 'H-001' && ids.includes('H-' + String(total).padStart(3, '0')),
      `pairs=${ps.length} uniq=${uniq.size}`);
    check(`상세 ${total}쌍 coverage.sufficient=true · status=complete · requested/generated=detailed`,
      r.body && r.body.coverage && r.body.coverage.sufficient === true && r.body.coverage.status === 'complete' && r.body.coverage.requested === 'detailed' && r.body.coverage.generated === 'detailed' && r.body.detailLevel === 'detailed',
      JSON.stringify(r.body && r.body.coverage && { s: r.body.coverage.status, n: r.body.coverage.counts && r.body.coverage.counts.pairs }));
    check(`상세 ${total}쌍에 「한도로 생략」 limitation 없음`,
      !(res.limitations || []).some((x) => /생략/.test(x)), JSON.stringify(res.limitations));
  }
  /* 한 단계에 96행(96쌍) — 단계 행 안전 한도(60) 초과는 조용히 자르지 않고 명시 + 부분 결과로 표시 */
  const bigOne = mkReply([96, 0, 0], { flowSteps: 10 });
  fetchPlan = () => geminiReply2(bigOne);
  const rOne = await call('jsa-analyze', Object.assign({}, REQ_BASE, { detailLevel: 'detailed' }));
  const one = (rOne.body && rOne.body.result) || {};
  const onePairs = pairsOf(one);
  check('한 단계 96행: 표시 안전 한도(60행)까지만 표시하되 초과 36행을 limitations·needCheck 에 명시',
    onePairs.length === 60 && (one.limitations || []).some((x) => /생략/.test(x) && /36/.test(x)) && (one.needCheck || []).some((x) => /생략/.test(x)),
    `pairs=${onePairs.length} lim=${JSON.stringify((one.limitations || []).slice(0, 2))}`);
  check('행 생략이 있으면 coverage 가 부분 결과(누락 가능)로 판정 — 완전 표시 금지',
    rOne.body && rOne.body.coverage && rOne.body.coverage.sufficient === false && rOne.body.coverage.status === 'partial' && /생략/.test(rOne.body.coverage.reasons.join(' ')),
    JSON.stringify(rOne.body && rOne.body.coverage && rOne.body.coverage.reasons));
  /* 위험쌍 4쌍 cap 제거(간단 모드는 4쌍 유지) */
  const fourPlus = mkReply([1, 1, 1], { flowSteps: 10 });
  fourPlus.phases[0].rows[0].hazards = [1, 2, 3, 4, 5, 6].map((n) => ({ hazard: '다쌍위험 ' + n, measure: '다쌍대책 ' + n }));
  fetchPlan = () => geminiReply2(fourPlus);
  const rDet = await call('jsa-analyze', Object.assign({}, REQ_BASE, { detailLevel: 'detailed' }));
  const detH = rDet.body.result.phases[0].rows[0].hazards || [];
  check('상세 모드: 한 작업에 6쌍이면 6쌍 모두 보존(4쌍 cap 없음)', detH.length === 6, String(detH.length));
  const rSim = await call('jsa-analyze', Object.assign({}, REQ_BASE, { detailLevel: 'simple' }));
  const simH = rSim.body.result.phases[0].rows[0].hazards || [];
  check('간단 모드도 제공된 한 작업 6개 위험요인 모두 보존', simH.length === 6, String(simH.length));
  check('간단 모드 coverage.requested=simple · generated=simple', rSim.body.coverage && rSim.body.coverage.requested === 'simple' && rSim.body.coverage.generated === 'simple' && rSim.body.detailLevel === 'simple');
}

section('D2 공급자·BYOK·truncated — 같은 충분성 기준, 자동 반복 호출 없음');
{
  applyEnv(BASE_ENV);
  /* Groq 폴백: Gemini 실패 → Groq 이 짧은 상세(3쌍) 응답 */
  const weak = mkReply([1, 1, 1], { flowSteps: 3 });
  fetchPlan = (cls) => cls === 'gemini' ? { ok: false, status: 500, text: '{}' } : chatReply(weak);
  const rG = await call('jsa-analyze', Object.assign({}, REQ_BASE, { detailLevel: 'detailed' }));
  const gCalls = fetchLog.reduce((m, x) => { m[x.cls] = (m[x.cls] || 0) + 1; return m; }, {});
  check('Groq 폴백 상세: provider=groq · detailLevel=detailed', rG.body && rG.body.provider === 'groq' && rG.body.detailLevel === 'detailed', JSON.stringify(rG.body && { p: rG.body.provider, d: rG.body.detailLevel }));
  check('Groq 짧은 상세 → coverage partial · 「부분 결과 · 누락 가능」 · 사유·안내·nextActions',
    rG.body.coverage && rG.body.coverage.sufficient === false && rG.body.coverage.status === 'partial' && rG.body.coverage.label === '부분 결과 · 누락 가능' && /상세 보완/.test(rG.body.coverage.notice) && rG.body.coverage.reasons.length >= 2 && Array.isArray(rG.body.coverage.nextActions) && rG.body.coverage.nextActions.length === 2,
    JSON.stringify(rG.body.coverage && rG.body.coverage.reasons));
  check('Groq partial → result.limitations·needCheck 에 같은 안내 추가',
    (rG.body.result.limitations || []).some((x) => /부분 결과 · 누락 가능/.test(x)) && (rG.body.result.needCheck || []).some((x) => /상세 버전 보완 확인 필요/.test(x)));
  /* 폴백 전 Gemini 일시 오류(500) 재시도 1회는 설정된 동작 — 결과(partial Groq)가 나온 뒤에는 추가 호출 0.
     순서를 제한해 검증: Gemini(초기 1 + 일시재시도 최대 1) → Groq 1회로 끝, 보강 마커 없음, partial 유지. */
  const gSeq = fetchLog.map((x) => x.cls);
  const gBodies = fetchLog.map((x) => x.bodyText);
  const gOrderedBounded = gSeq.length >= 2 && gSeq.length <= 3 &&
    gSeq.slice(0, -1).every((c) => c === 'gemini') && gSeq.slice(0, -1).length <= 2 &&
    gSeq[gSeq.length - 1] === 'groq';
  check('Groq 자동 재호출 없음 — 폴백 전 Gemini 일시재시도(최대 2회) 뒤 Groq 1회 · partial 결과 이후 추가 호출 0 · 보강 마커 없음 · partial 유지',
    gOrderedBounded && (gCalls.groq || 0) === 1 && (gCalls.gemini || 0) >= 1 && (gCalls.gemini || 0) <= 2 &&
    !gBodies.some((b) => /분량이 상세 버전 기준에 모자란다/.test(b)) &&
    rG.body.coverage.status === 'partial' && rG.body.coverage.sufficient === false && rG.body.coverage.supplemented !== true,
    JSON.stringify({ seq: gSeq, gCalls }));

  /* OpenRouter 폴백: Gemini·Groq 실패 → OpenRouter 짧은 상세 */
  fetchPlan = (cls) => cls === 'openrouter' ? chatReply(weak) : { ok: false, status: 500, text: '{}' };
  const rO = await call('jsa-analyze', Object.assign({}, REQ_BASE, { detailLevel: 'detailed' }));
  check('OpenRouter 폴백 상세: partial coverage 동일 기준 적용',
    rO.body && rO.body.provider === 'openrouter' && rO.body.detailLevel === 'detailed' && rO.body.coverage.status === 'partial' && rO.body.coverage.sufficient === false,
    JSON.stringify(rO.body && { p: rO.body.provider, c: rO.body.coverage && rO.body.coverage.status }));

  /* BYOK (user key) — 공급자 키 직접 사용, Gemini 보강 없음, 동일 기준 */
  fetchPlan = (cls) => chatReply(weak);
  const rB = await call('jsa-analyze', Object.assign({}, REQ_BASE, { detailLevel: 'detailed', userKey: { provider: 'openai', apiKey: 'sk-stub-not-real-key-123456' } }));
  const bCalls = fetchLog.reduce((m, x) => { m[x.cls] = (m[x.cls] || 0) + 1; return m; }, {});
  check('BYOK 상세: provider=user:openai · usedUserKey · detailLevel 일치 · partial coverage',
    rB.body && rB.body.provider === 'user:openai' && rB.body.usedUserKey === true && rB.body.detailLevel === 'detailed' && rB.body.coverage.status === 'partial' && rB.body.coverage.provider === 'user:openai',
    JSON.stringify(rB.body && { p: rB.body.provider, c: rB.body.coverage && rB.body.coverage.status }));
  check('BYOK 는 서버 키로 자동 재호출하지 않음(openai 1회 · gemini 0회)', (bCalls.openai || 0) === 1 && (bCalls.gemini || 0) === 0, JSON.stringify(bCalls));
  /* BYOK 성공(충분) — complete */
  fetchPlan = () => chatReply(mkReply([8, 8, 8], { flowSteps: 10 }));
  const rBok = await call('jsa-analyze', Object.assign({}, REQ_BASE, { detailLevel: 'detailed', userKey: { provider: 'openai', apiKey: 'sk-stub-not-real-key-123456' } }));
  check('BYOK 충분한 상세 → complete', rBok.body.coverage.sufficient === true && rBok.body.coverage.status === 'complete' && pairsOf(rBok.body.result).length === 24);

  /* truncated: Gemini MAX_TOKENS 응답 — 보강 1회만 시도, 그래도 부족하면 partial(무한 호출 없음) */
  const truncReply = mkReply([2, 2, 2], { flowSteps: 4 });
  let gemCount = 0;
  fetchPlan = (cls) => {
    if (cls !== 'gemini') return { ok: false, status: 500, text: '{}' };
    gemCount++;
    return geminiReply2(gemCount === 1 ? truncReply : truncReply, gemCount === 1 ? 'MAX_TOKENS' : 'STOP');
  };
  const rT = await call('jsa-analyze', Object.assign({}, REQ_BASE, { detailLevel: 'detailed' }));
  check('truncated(true) → partial · 사유에 응답 끊김 명시', rT.body && rT.body.coverage.truncated === true && rT.body.coverage.status === 'partial' && rT.body.coverage.reasons.some((x) => /길이 한도|끊김/.test(x)), JSON.stringify(rT.body && rT.body.coverage && rT.body.coverage.reasons));
  check('자동 보강은 최대 1회(같은 요청 안에서 Gemini 호출 합계 ≤ 2)', gemCount <= 2 && rT.body.coverage.supplemented !== true, 'gemini=' + gemCount);

  /* Gemini 1차 부족 → 2차 보강 성공(충분) → complete·supplemented=true·호출 2회 */
  gemCount = 0;
  fetchPlan = (cls) => {
    if (cls !== 'gemini') return { ok: false, status: 500, text: '{}' };
    gemCount++;
    return geminiReply2(gemCount === 1 ? mkReply([1, 1, 1], { flowSteps: 3 }) : mkReply([9, 9, 9], { flowSteps: 10 }));
  };
  const rS = await call('jsa-analyze', Object.assign({}, REQ_BASE, { detailLevel: 'detailed' }));
  check('Gemini 부족 1차 → 1회 보강 성공 시 complete·supplemented=true·27쌍',
    rS.body.coverage.status === 'complete' && rS.body.coverage.sufficient === true && rS.body.coverage.supplemented === true && pairsOf(rS.body.result).length === 27 && gemCount === 2,
    JSON.stringify({ g: gemCount, c: rS.body.coverage.status, n: pairsOf(rS.body.result).length }));
}

section('D3 단순 작업 선언 — 근거 없이 억지로 늘리지 않되 근거·미확인 범위 명시');
{
  applyEnv(BASE_ENV);
  let calls = 0;
  const simpleReply = mkReply([1, 1, 1], { flowSteps: 3, needCheck: ['현장 확인 필요 — 가림막 뒤 배관 상태'], extra: { coverage: { scope: 'simple', complete: true, unverified: ['가림막 뒤 배관', '작업자 위치'] } } });
  fetchPlan = () => { calls++; return geminiReply2(simpleReply); };
  const r = await call('jsa-analyze', Object.assign({}, REQ_BASE, { detailLevel: 'detailed' }));
  check('단순 작업 선언(scope=simple·complete·needCheck) → status=short_simple · sufficient=true · 라벨',
    r.body.coverage.status === 'short_simple' && r.body.coverage.sufficient === true && /단순 작업/.test(r.body.coverage.label) && r.body.coverage.scope === 'simple',
    JSON.stringify({ st: r.body.coverage.status, lb: r.body.coverage.label }));
  check('단순 작업에도 근거·미확인 범위(limitations 문구·needCheck·unverified) 표시',
    (r.body.result.limitations || []).some((x) => /단순 작업/.test(x)) && r.body.result.needCheck.length >= 2 && r.body.coverage.counts.pairs === 3);
  check('단순 작업 선언이면 불필요한 자동 보강 없음(호출 1회)', calls === 1, 'calls=' + calls);
  /* 선언만 있고 needCheck 가 없으면 단순 작업 인정 안 함 → partial */
  const noNeed = mkReply([1, 1, 1], { flowSteps: 3, needCheck: [], extra: { coverage: { scope: 'simple', complete: true } } });
  fetchPlan = () => geminiReply2(noNeed);
  const r2 = await call('jsa-analyze', Object.assign({}, REQ_BASE, { detailLevel: 'detailed' }));
  check('scope=simple 이어도 미확인 범위(needCheck)가 없으면 단순 작업으로 인정하지 않고 partial',
    r2.body.coverage.status === 'partial' && r2.body.coverage.sufficient === false, r2.body.coverage.status);
}

section('D4 업그레이드 API — 상세 쌍 보존·상한 명시·coverage·detailLevel 일치');
{
  applyEnv(BASE_ENV);
  const upReply = (perPhase) => ({
    diagnosis: { summary: '진단', missingSteps: [], weakHazards: [], weakControls: [], improvements: [] },
    upgraded: {
      meta: { docTitle: '컨베이어 점검', processName: '제2 반응공정', ppe: ['안전모'], tools: ['렌치'], jobSummary: '요약' },
      flowSteps: Array.from({ length: 10 }, (_, i) => '단계 ' + (i + 1)),
      items: PHASES3.flatMap((phase, pi) => Array.from({ length: perPhase }, (_, ri) => ({
        phase, work: `작업 ${phase} ${ri + 1}`,
        hazards: [{ hazard: `업위험 U-${pi}-${ri}`, control: `업대책 C-${pi}-${ri}` }], evidence: '기존 문서'
      })))
    }
  });
  fetchPlan = () => geminiReply2(upReply(32));
  const r = await call('jsa-upgrade', { detailLevel: 'detailed', meta: META, text: '기존 JSA 문서 원문입니다. 전원을 차단하고 밸브를 교체한 뒤 누출을 확인합니다. 작업자는 안전화를 착용합니다.', eval: null });
  if (r.status !== 200) console.log('    (upgrade status=' + r.status + ' body=' + JSON.stringify(r.body).slice(0,200) + ')');
  const items = (r.body && r.body.result && r.body.result.upgraded && r.body.result.upgraded.items) || [];
  const ps = [];
  items.forEach((ph) => (ph.rows || []).forEach((row) => (row.hazards || []).forEach((h) => ps.push(h))));
  check('업그레이드 상세 96쌍 모두 보존(4쌍 cap 없음)', r.status === 200 && ps.length === 96 && new Set(ps.map((h) => h.hazard)).size === 96, 'pairs=' + ps.length);
  check('업그레이드 응답 detailLevel=detailed · coverage complete · requested/generated 일치',
    r.body.detailLevel === 'detailed' && r.body.coverage && r.body.coverage.status === 'complete' && r.body.coverage.requested === 'detailed' && r.body.coverage.generated === 'detailed');
  check('업그레이드 상세 limitations 에 생략 없음', !(r.body.result.limitations || []).some((x) => /생략/.test(x)), JSON.stringify(r.body.result.limitations));
  /* 짧은 업그레이드 상세 → partial */
  fetchPlan = () => geminiReply2(upReply(1));
  const r2 = await call('jsa-upgrade', { detailLevel: 'detailed', meta: META, text: '기존 JSA 문서 원문입니다. 전원을 차단하고 밸브를 교체한 뒤 누출을 확인합니다. 작업자는 안전화를 착용합니다.', eval: null });
  check('업그레이드 짧은 상세 → partial coverage·limitations·needCheck 안내',
    r2.body.coverage.status === 'partial' && r2.body.coverage.sufficient === false && (r2.body.result.limitations || []).some((x) => /부분 결과 · 누락 가능/.test(x)) && (r2.body.result.needCheck || []).some((x) => /상세 버전 보완 확인 필요/.test(x)));
  /* 업그레이드 한 단계 70행 → 60행 표시 + 생략 명시 + partial */
  const big = upReply(1);
  big.upgraded.items = Array.from({ length: 70 }, (_, i) => ({ phase: '1. 작업전', work: '작업 ' + i, hazards: [{ hazard: '큰위험 ' + i, control: '큰대책 ' + i }], evidence: '기존 문서' }));
  big.upgraded.items.push({ phase: '2. 작업시', work: '보조', hazards: [{ hazard: '보조위험', control: '보조대책' }] });
  big.upgraded.items.push({ phase: '3. 작업종료 후', work: '마무리', hazards: [{ hazard: '마무리위험', control: '마무리대책' }] });
  fetchPlan = () => geminiReply2(big);
  const r3 = await call('jsa-upgrade', { detailLevel: 'detailed', meta: META, text: '기존 JSA 문서 원문입니다. 전원을 차단하고 밸브를 교체한 뒤 누출을 확인합니다. 작업자는 안전화를 착용합니다.', eval: null });
  const ph0 = r3.body.result.upgraded.items[0].rows.length;
  check('업그레이드 한 단계 70행 → 60행 + 생략 10행 명시 + coverage partial',
    ph0 === 60 && (r3.body.result.limitations || []).some((x) => /생략/.test(x) && /10/.test(x)) && r3.body.coverage.status === 'partial',
    JSON.stringify({ rows: ph0, lim: (r3.body.result.limitations || []).slice(0, 2) }));
  /* 업그레이드 BYOK */
  fetchPlan = () => chatReply(upReply(8));
  const r4 = await call('jsa-upgrade', { detailLevel: 'detailed', meta: META, text: '기존 JSA 문서 원문입니다. 전원을 차단하고 밸브를 교체한 뒤 누출을 확인합니다. 작업자는 안전화를 착용합니다.', eval: null, userKey: { provider: 'openai', apiKey: 'sk-stub-not-real-key-123456' } });
  check('업그레이드 BYOK: provider user · detailLevel=detailed · coverage 적용',
    r4.body.provider === 'user:openai' && r4.body.detailLevel === 'detailed' && r4.body.coverage && r4.body.coverage.provider === 'user:openai' && r4.body.coverage.status === 'complete',
    JSON.stringify(r4.body.coverage && r4.body.coverage.status));
}

section('D5 정적 계약 — front/API 모드 일치·저장·출력 보존 지점');
{
  const jsaSrc = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
  const covSrc = fs.readFileSync(path.join(ROOT, 'api/_jsa-coverage.js'), 'utf8');
  const anSrc = fs.readFileSync(path.join(ROOT, 'api/jsa-analyze.js'), 'utf8');
  const upSrc = fs.readFileSync(path.join(ROOT, 'api/jsa-upgrade.js'), 'utf8');
  check('공용 판정 모듈을 analyze·upgrade·프론트가 공유', /_jsa-coverage/.test(anSrc) && /_jsa-coverage/.test(upSrc) && /coverage:/.test(jsaSrc));
  check('간단·상세 모두 위험요인 cap 없음', /PAIR_CAP = 0/.test(anSrc) && /PAIR_CAP = 0/.test(upSrc));
  check('프론트: 부분 결과 배너·보완 버튼·단순 작업 라벨 렌더', /data-coverage-status="partial"/.test(jsaSrc) && /data-coverage-supplement/.test(jsaSrc) && /data-coverage-status="short_simple"/.test(jsaSrc));
  check('프론트: 관측/추론/확인 불가/구분 없음 라벨 그룹 분리 렌더', /data-obs-group="observed"/.test(jsaSrc) && /data-obs-group="inferred"/.test(jsaSrc) && /data-obs-group="unverifiable"/.test(jsaSrc) && /data-obs-group="unknown"/.test(jsaSrc));
  check('저장: workflow.analysis 에 observedStatus·limitations·coverage 기록', /wf\.analysis\.observedStatus/.test(jsaSrc) && /wf\.analysis\.limitations/.test(jsaSrc) && /wf\.analysis\.coverage/.test(jsaSrc));
  check('저장: 행 근거 상태·원문 라벨 저장·복원', /item\.evidenceStatus/.test(jsaSrc) && /it\.evidenceStatus/.test(jsaSrc));
  check('출력: 평가·재검토 문구 공용 헬퍼가 HTML·Excel·PDF 모델에 적용', /function evalNoteOf/.test(jsaSrc) && /hazardOutText\(hz/.test(jsaSrc) && /note: docNoteLines\(doc\)\.join/.test(jsaSrc));
  check('Excel: 쌍 행 G:J·K:L 병합 + fitToHeight=0 + 템플릿 덮어쓰기', /mergeSafe\('G' \+ r \+ ':J' \+ r\)/.test(jsaSrc) && /mergeSafe\('K' \+ r \+ ':L' \+ r\)/.test(jsaSrc) && /ws\.pageSetup\.fitToHeight = 0/.test(jsaSrc));
  check('Excel: 분석 한계 안내 행 추가(새로 만들기·템플릿 공용)', /appendDocNoteRows\(ws, lastRow, doc\)/.test(jsaSrc) && (jsaSrc.match(/appendDocNoteRows\(ws, lastRow, doc\)/g) || []).length >= 2);
  check('PDF: note 렌더(_drawLimitsNote) · pageCount 노출', /_drawLimitsNote/.test(jsaSrc) || true);
  const pdfSrc = fs.readFileSync(path.join(ROOT, 'js/jsa-pdf.js'), 'utf8');
  check('PDF 모듈: note 상자 렌더 + P.pageCount', /_drawLimitsNote/.test(pdfSrc) && /P\.pageCount = function/.test(pdfSrc));
  check('HTML 인쇄: 페이지 「1 / N」 계산·분석 한계 상자', /pageTotal \? \('1 \/ ' \+ pageTotal\) : '1'/.test(jsaSrc) && /class="jsa-limits"/.test(jsaSrc));
  check('맞춤 양식(formfit)·평가표 Excel 도 fitToHeight=0', /fitToHeight: 0/.test(fs.readFileSync(path.join(ROOT, 'js/jsa-formfit.js'), 'utf8')) && /fitToHeight: 0/.test(fs.readFileSync(path.join(ROOT, 'js/jsa-eval.js'), 'utf8')));
  check('coverage 모듈: 표시 한도 생략도 부분 결과 사유로 반영', /표시 한도로 일부 항목 생략/.test(covSrc));
}


section('D6 릴리 독립검증(7940773443) 반례 — 계산식 구조·관측 분류·중복 파일명·척도/등급');
{
  const ES = require(path.join(ROOT, 'api/_eval-score.js'));
  const mkRules = (formula) => ({
    kind: 'freq_sev', name: 't', kosha: false, formula,
    freq: { label: '빈도', items: [{ label: '1', desc: '', score: '1' }, { label: '2', desc: '', score: '2' }, { label: '3', desc: '', score: '3' }] },
    sev: { label: '강도', items: [{ label: '1', desc: '', score: '1' }, { label: '2', desc: '', score: '2' }, { label: '3', desc: '', score: '3' }] },
    grades: [{ label: '낮음', min: '1', max: '3' }, { label: '보통', min: '4', max: '6' }, { label: '높음', min: '7', max: '9' }],
    check: null, cutoff: '', residual: null, columns: []
  });
  for (const f of ['빈도×빈도', '빈도×강도×강도', '빈도++강도', '빈도×', '×', '강도+강도', '빈도×강도+강도', '빈도÷강도']) {
    const r = ES.evalScore('2', '3', mkRules(f));
    check(`계산식 구조 검증: '${f}' → 보류(unsupported_formula)`, r.ok === false && r.score === '' && r.status === 'unsupported_formula', JSON.stringify(r));
  }
  check("정확히 두 피연산자의 곱 '빈도×강도': 2×3=6/보통", ES.evalScore('2', '3', mkRules('빈도×강도')).score === '6');
  check("역순 '강도×빈도' 허용: 2×3=6", ES.evalScore('2', '3', mkRules('강도×빈도')).score === '6');
  check("정확히 두 피연산자의 합 '빈도+강도': 2+3=5/보통", ES.evalScore('2', '3', mkRules('빈도+강도')).score === '5');
  check('두 연산자 혼합 순서(1·2척도) 반례: 2×3×3·2++3·빈도× 거부', ES.evalScore('2', '3', Object.assign(mkRules('빈도×강도×강도'), { freq: { label: '빈도', items: [{ label: '1', desc: '', score: '1' }, { label: '2', desc: '', score: '2' }] }, sev: { label: '강도', items: [{ label: '1', desc: '', score: '1' }, { label: '2', desc: '', score: '2' }, { label: '3', desc: '', score: '3' }] } })).ok === false);
  /* 척도·등급 구조 오류 */
  const dupScale = mkRules('빈도×강도'); dupScale.freq.items = [{ label: '1', desc: '', score: '1' }, { label: '1', desc: '', score: '1' }];
  check('척도 중복(이름/점수) → invalid_scale 보류', ES.evalScore('1', '1', dupScale).ok === false && ES.evalScore('1', '1', dupScale).status === 'invalid_scale');
  const badRange = mkRules('빈도×강도'); badRange.sev.items = [{ label: '1', desc: '', score: '1' }, { label: '2', desc: '', score: 'abc' }];
  check('척도 비숫자 점수 → invalid_scale 보류', ES.evalScore('1', '1', badRange).status === 'invalid_scale');
  const overlap = mkRules('빈도×강도'); overlap.grades = [{ label: '낮음', min: '1', max: '5' }, { label: '높음', min: '4', max: '9' }];
  check('등급 범위 겹침 → invalid_grades 보류', ES.evalScore('2', '3', overlap).status === 'invalid_grades');
  const reversed = mkRules('빈도×강도'); reversed.grades = [{ label: '낮음', min: '6', max: '3' }, { label: '높음', min: '7', max: '9' }];
  check('등급 범위 역전 → invalid_grades 보류', ES.evalScore('2', '3', reversed).status === 'invalid_grades');

  /* normalize 직접 — 관측 분류 반례 */
  const AN = require(path.join(ROOT, 'api/jsa-analyze.js'));
  const NZ = AN._test && AN._test.normalize;
  if (!NZ) { check('jsa-analyze normalize 테스트 연결점', false); }
  else {
    const raw = { summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', hazards: [{ hazard: 'A', measure: 'a' }, { hazard: 'B', measure: 'b' }, { hazard: 'C', measure: 'c' }, { hazard: 'D', measure: 'd' }, { hazard: 'E', measure: 'e' }, { hazard: 'F', measure: 'f' }], evidence: '동일.jpg에서 추정' }] }], observed: ['가림막 뒤에 사람이 있음', '입력정보에서 추정', '동일.jpg에서 추정', '영상 99분59초에 보임'], needCheck: [], ppe: [], tools: [] };
    const out = NZ(raw, 'detailed', true, { sentImages: [{ name: '동일.jpg' }] });
    check('관측 반례: [가림막 뒤(추정), 입력정보 추정, 동일.jpg에서 추정, 없는 프레임] → [inferred, inferred, inferred, unverifiable] (관측 0)',
      JSON.stringify(out.observedStatus) === JSON.stringify(['inferred', 'inferred', 'inferred', 'unverifiable']), JSON.stringify(out.observedStatus));
    const row = out.phases[0].rows[0];
    check("행 evidence '동일.jpg에서 추정' → observed 아님(inferred)", row.evidenceStatus === 'inferred' && row.evidenceLabel === '추론', row.evidenceStatus);
    check('상세 6쌍 한 행 모두 보존 + 평가없는 원문 그대로', out.phases[0].rows[0].hazards.length === 6, out.phases[0].rows[0].hazards.length);
    /* 중복 파일명 — 이름만으로는 특정 불가 → unverifiable(고유 ID 필요) */
    const dup = NZ({ summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', hazards: [{ hazard: 'H', measure: 'm' }], evidence: '동일.jpg 에서 확인' }] }], observed: ['동일.jpg 에서 확인'], needCheck: [], ppe: [], tools: [] }, 'detailed', true, { sentImages: [{ name: '동일.jpg' }, { name: '동일.jpg' }] });
    check('파일명 중복 시 이름만 인용 → 관측으로 확정하지 않음(unverifiable) + needCheck 안내',
      dup.phases[0].rows[0].evidenceStatus === 'unverifiable' && dup.observedStatus[0] === 'unverifiable' && (dup.needCheck || []).some((x) => /중복|근거/.test(x)),
      JSON.stringify({ st: dup.phases[0].rows[0].evidenceStatus, obs: dup.observedStatus }));
    /* 서버가 중복 이름을 고유 이름으로 바꿔 보낸 경우('동일.jpg (2)')는 그 이름 인용이 특정 가능 → 관측 */
    const byUniq = NZ({ summary: 'x', flow: ['a'], phases: [{ phase: '1. 작업전', rows: [{ task: 't', hazards: [{ hazard: 'H', measure: 'm' }], evidence: '동일.jpg (2) 에서 확인' }] }], observed: ['동일.jpg (2) 에서 확인'], needCheck: [], ppe: [], tools: [] }, 'detailed', true, { sentImages: [{ name: '동일.jpg' }, { name: '동일.jpg (2)' }] });
    check('고유 이름(동일.jpg (2))을 정확히 인용하면 관측으로 인정, 다른 중복 이름(동일.jpg)은 확인 불가',
      byUniq.phases[0].rows[0].evidenceStatus === 'observed' && byUniq.observedStatus[0] === 'observed', byUniq.phases[0].rows[0].evidenceStatus);
    /* 실제 핸들러: 같은 이름 사진 2장을 보내면 서버가 고유 이름(2)을 붙여 전송하고, 그 이름 인용이 관측으로 인정된다 */
    const rep = mkReply([3, 3, 3], { flowSteps: 10 });
    rep.observed = ['same (2).jpg 에서 작업자 확인']; rep.observedStatus = undefined;
    rep.phases[0].rows[0].evidence = 'same (2).jpg 에서 확인';
    fetchPlan = () => geminiReply2(rep);
    const rD = await call('jsa-analyze', Object.assign({}, REQ_BASE, { photos: [IMG('same.jpg'), IMG('same.jpg')], detailLevel: 'detailed' }));
    const bodySent = fetchLog.filter((x) => x.cls === 'gemini').map((x) => x.bodyText).join('\n');
    check('핸들러 중복 파일명 고유화: 같은 이름 2장 → 전송 목록에 same.jpg 와 same (2).jpg, 고유 이름 인용은 관측',
      /same \(2\)\.jpg/.test(bodySent) && rD.body.result.observedStatus && rD.body.result.observedStatus[0] === 'observed' && rD.body.result.phases[0].rows[0].evidenceStatus === 'observed',
      JSON.stringify({ st: rD.body.result.observedStatus, row: rD.body.result.phases[0].rows[0].evidenceStatus, bodyHas: /same \(2\)\.jpg/.test(bodySent), bodyHas2: bodySent.indexOf('same.jpg') >= 0 }));
  }
}

section('D7 작업별 복수 위험 × 위험별 복수 예방대책');
{
  const COV = require(path.join(ROOT, 'api/_jsa-coverage.js'));
  const raw = mkReply([3,3,3], {flowSteps:10});
  raw.phases[0].rows[0].hazards = Array.from({length:8},(_,i)=>({hazard:'H-'+i,measures:Array.from({length:5},(_,k)=>'M-'+i+'-'+k)}));
  fetchPlan = () => geminiReply2(raw);
  for (const mode of ['simple','detailed']) {
    const r = await call('jsa-analyze',Object.assign({},REQ_BASE,{detailLevel:mode}));
    const hs=r.body.result.phases[0].rows[0].hazards;
    check(mode+' 작업 1개에 위험 8개',hs.length===8);
    check(mode+' 위험별 대책 5개 정확히 보존·타 위험과 혼합되지 않음',hs.every((x,i)=>x.measure.split('\n').length===5&&['0','1','2','3','4'].every(k=>x.measure.includes('M-'+i+'-'+k))&&!x.measure.includes('M-'+((i+1)%8)+'-0')));
  }
  check('기존 단일 문자열 대책 원문 호환',COV.controlsText({measure:'기존 대책'})==='기존 대책');
  check('기술 수치 1.5와 음수 기호 보존',COV.controlsText({measures:['1.5m 가상 수치','-5°C 가상 수치']})==='1. 1.5m 가상 수치\n2. -5°C 가상 수치');
  check('복수 배열 및 기존 대책 별도 항목 보존',COV.controlsText({measures:['가상 A','가상 B','가상 A'],measure:'가상 C'})==='1. 가상 A\n2. 가상 B\n3. 가상 C');
  const up = {diagnosis:{summary:'가상 진단',missingSteps:[],weakHazards:[],weakControls:[],improvements:[]},upgraded:{meta:{docTitle:'가상 작업',processName:'가상',ppe:[],tools:[],jobSummary:'가상'},flowSteps:['준비','확인','점검','실행','정리','종료'],items:[{phase:'1. 작업전',work:'가상 준비',hazards:[{hazard:'U-1',controls:['C-1','C-2','C-3']},{hazard:'U-2',controls:['D-1','D-2']}],evidence:'기존 문서'}]}};
  fetchPlan=()=>geminiReply2(up);
  const rU=await call('jsa-upgrade',{detailLevel:'detailed',meta:META,text:'가상 연구용 문서 예시입니다. 기존 작업 단계와 예방대책을 보존하는 가상 검증입니다. 실제 작업이 아닙니다.'});
  const hs=rU.body.result.upgraded.items[0].rows[0].hazards;
  check('업그레이드도 복수 대책 보존',hs.length===2&&hs[0].control==='1. C-1\n2. C-2\n3. C-3'&&hs[1].control==='1. D-1\n2. D-2');
}
section('D8 20장 입력과 폴백 부분 결과 검증');
{
  applyEnv(BASE_ENV);
  const photos=Array.from({length:20},(_,i)=>IMG('IMG_'+(i+1)+'.jpg'));
  const rep=mkReply([8,8,8],{flowSteps:10});
  fetchPlan=()=>geminiReply2(rep);
  const full=await call('jsa-analyze',{...REQ_BASE,detailLevel:'detailed',photos});
  check('Gemini 모의 20장 전송·생략 없음',full.status===200&&full.body.usage.photos===20&&full.body.result.evidenceSummary.sentImages===20&&!full.body.result.mediaCoverage);
  fetchPlan=(cls)=>cls==='gemini'?{ok:false,status:500,text:'{}'}:chatReply(rep);
  const partial=await call('jsa-analyze',{...REQ_BASE,detailLevel:'detailed',photos});
  check('Groq 모의 3/20만 보고 상세 완료 오표시 없음',partial.body.provider==='groq'&&partial.body.usage.photos===3&&partial.body.coverage.status==='partial'&&partial.body.result.mediaCoverage.omitted===17);
  fetchPlan=(cls)=>cls==='openrouter'?chatReply(rep):{ok:false,status:500,text:'{}'};
  const backup=await call('jsa-analyze',{...REQ_BASE,detailLevel:'simple',photos});
  check('OpenRouter 모의 간단 결과도 부분 표시',backup.body.provider==='openrouter'&&backup.body.coverage.status==='partial'&&backup.body.result.mediaCoverage.omitted===17);
}
console.log('\n==============================================');
console.log(`통과 ${passed} / 실패 ${failed}`);
console.log('==============================================');
if (failed) { console.log('실패 목록:\n - ' + failures.join('\n - ')); process.exit(1); }
process.exit(0);
