/**
 * FREE-MODEL-GUARD — 공용(서버 키) 경로 무료 모델 허용목록 가드 (2026-12-31 · 0원 · 오프라인)
 *
 *   node tests/free-model-allowlist-guard-20261231.test.mjs
 *
 * 대상: api/_free-model-guard.js · api/ai-health.js · api/hse-agent.js ·
 *       api/jsa-upgrade.js · api/jsa-standard-analyze.js
 *
 * 검증 (외부 AI 실호출 0 — fetch 스텁만 사용, DB·배포·환경변수 실값 없음)
 *   A. 단위 — 무료 모델 허용목록 · Gemini 옛 별칭 canonical 정규화 ·
 *      override 없음/승인/거부/공백만 · 기본 목록의 허용목록 필터(옛 별칭 중복·단종 모델 제거)
 *   B. 라우트 4곳 × env override 9개 변수(12개 라우트-변수) 개별 검증
 *      · 거부: 알 수 없음/유료/단종 override → 200 free_model_not_allowed ·
 *        제공자 호출 0건 · 응답에 raw override 값 없음(env 이름만)
 *      · 허용: 승인된 무료 모델 override → 그 모델로 정확히 1개만 dispatch
 *      · Gemini 옛 별칭(gemini-3.5-flash) → canonical gemini-3.6-flash 로만 dispatch
 *   C. BYOK(사용자 본인 키) 계약 보존 — 서버 모델 설정이 잘못돼도 명시적 BYOK 요청은
 *      기존 경로 그대로 성공. BYOK 실패 후 서버 폴백으로 넘어가는 경우에는 제공자 호출 0.
 *   D. 기본값(override 없음) — 옛 Gemini 별칭 직접 호출 0 · jsa-standard-analyze 의
 *      단종 Groq 기본값(llama-3.3-70b-versatile)은 dispatch 되지 않음.
 */
import assert from 'node:assert';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const API_DIR = path.join(ROOT, 'api');
const HANDLER_PATHS = {
  'ai-health': path.join(API_DIR, 'ai-health.js'),
  'hse-agent': path.join(API_DIR, 'hse-agent.js'),
  'jsa-upgrade': path.join(API_DIR, 'jsa-upgrade.js'),
  'jsa-standard-analyze': path.join(API_DIR, 'jsa-standard-analyze.js')
};

/* 합성 로그인 토큰 도우미(실제 키·사용자 아님) */
const GuardAuth = require(path.join(HERE, 'helpers', 'sec05a-test-auth.cjs'));
GuardAuth.installEnv();

const FMG = require(path.join(API_DIR, '_free-model-guard.js'));

let passed = 0, failed = 0;
const failures = [];
function t(name, fn) {
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { failed++; failures.push(name); console.log('  FAIL ' + name + ' — ' + e.message); }
}
async function ta(name, fn) {
  try { await fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { failed++; failures.push(name); console.log('  FAIL ' + name + ' — ' + e.message); }
}
const section = (s) => console.log('\n■ ' + s);

/* ------------------------------ 합성 응답 ------------------------------ */
const UPGRADE_GOOD = {
  diagnosis: {
    summary: '테스트 진단 요약입니다.', missingSteps: ['LOTO 절차'], weakHazards: ['협착 조건'],
    weakControls: ['복구 확인'], improvements: [{ before: '전원 차단', after: 'LOTO 걸고 무에너지 확인' }]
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
/* hse-agent 는 80자 이상 markdown 만 채택한다 */
const LONG_MD = '### 안전모 착용 의무\n- 산업안전보건법상 사업주는 근로자에게 안전모를 지급하고 착용하도록 해야 합니다.\n- 현장에서는 턱끈을 조이고 이상이 있으면 즉시 교체합니다.\n근거: 산업안전보건기준에 관한 규칙';

function routeText(route) {
  if (route === 'ai-health') return '정상';
  if (route === 'hse-agent') return LONG_MD;
  if (route === 'jsa-upgrade') return JSON.stringify(UPGRADE_GOOD);
  return JSON.stringify(STANDARD_GOOD);
}
function replyText(route, text) {
  return {
    ok: true, status: 200,
    text: async () => text,
    json: async () => JSON.parse(text)
  };
}
function geminiOk(route) {
  const text = route === 'ai-health' ? '정상' : routeText(route);
  const payload = route === 'ai-health'
    ? { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }
    : { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] };
  return { ok: true, status: 200, text: async () => JSON.stringify(payload), json: async () => payload };
}
function chatOk(route) {
  const text = route === 'ai-health' ? '정상' : routeText(route);
  const payload = { choices: [{ message: { content: text }, finish_reason: 'stop' }] };
  return { ok: true, status: 200, text: async () => JSON.stringify(payload), json: async () => payload };
}
function failReply(status) {
  const payload = { error: { message: 'stub failure ' + status } };
  return { ok: false, status: status || 400, text: async () => JSON.stringify(payload), json: async () => payload };
}

/* ------------------------------ 환경 · 요청 도우미 ------------------------------ */
const ALL_MODEL_ENVS = [
  'GEMINI_MODEL', 'GROQ_MODEL', 'OPENROUTER_MODEL',
  'JSA_MODEL', 'JSA_GROQ_MODEL', 'JSA_OPENROUTER_MODEL',
  'JSA_STD_MODEL', 'JSA_STD_GROQ_MODEL', 'JSA_STD_OPENROUTER_MODEL'
];
const BASE_ENV = {
  HSE_AI_PERSISTENT_LIMIT: 'offline-test-only',
  HSE_AGENT_BASE: 'http://127.0.0.1:9',
  AI_GLOBAL_DAILY_CAP: '100000',
  HSE_AGENT_DAILY_CAP: '100000',
  AI_HEALTH_KEY: 'guard-test-admin-key-not-real',
  GEMINI_API_KEY: 'guard-test-gemini-key-not-real',
  GROQ_API_KEY: 'guard-test-groq-key-not-real',
  OPENROUTER_API_KEY: 'guard-test-openrouter-key-not-real',
  OPENAI_API_KEY: undefined,
  JSA_HEDGE_MS: '0',
  HSE_ALLOWED_ORIGINS: undefined,
  HSE_CANONICAL_ORIGIN: undefined,
  HSE_AGENT_ANON_AI: undefined,
  VERCEL: undefined, VERCEL_ENV: undefined, NODE_ENV: undefined,
  CF_PAGES: undefined, NETLIFY: undefined, AWS_LAMBDA_FUNCTION_NAME: undefined
};
function applyEnv(obj) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
function baseEnv(extra) {
  applyEnv(Object.assign({}, BASE_ENV, extra || {}));
  for (const k of ALL_MODEL_ENVS) delete process.env[k];
  if (extra) for (const k of ALL_MODEL_ENVS) {
    if (extra[k] !== undefined) process.env[k] = String(extra[k]);
  }
}
const UPGRADE_TEXT = '컨베이어 롤러 교체 작업. 전원을 차단하고 덮개를 열어 롤러를 교체한 뒤 덮개를 닫고 재가동한다. 작업자는 안전화와 장갑을 착용한다.';
const STD_TEXT = '테스트용 위험성평가 표준 문서 본문입니다. 빈도와 강도, 위험도 등급 기준이 표로 적혀 있습니다.';
const BYOK_KEY = 'guard-test-byok-openai-key-not-real';
const BYOK = { provider: 'openai', apiKey: BYOK_KEY };

function b64(o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); }
function signJwt() {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: GuardAuth.SUB, role: 'authenticated', aud: GuardAuth.AUD, iss: GuardAuth.ISS, iat: now - 60, exp: now + 3600 };
  const input = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(payload);
  const sig = crypto.createHmac('sha256', GuardAuth.SECRET).update(input).digest('base64url');
  return input + '.' + sig;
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
function classify(u) {
  if (/generativelanguage\.googleapis\.com/.test(u)) return 'gemini';
  if (/api\.groq\.com/.test(u)) return 'groq';
  if (/openrouter\.ai/.test(u)) return 'openrouter';
  if (/api\.openai\.com/.test(u)) return 'openai';
  return 'other';
}
function extractModel(cls, url, bodyText) {
  if (cls === 'gemini') {
    const m = /\/models\/([^/:?]+):/.exec(url);
    return m ? decodeURIComponent(m[1]) : '';
  }
  try { return String(JSON.parse(bodyText || '{}').model || ''); } catch (e) { return ''; }
}
let ipSeq = 0;
function nextIp() { ipSeq++; return '10.77.' + Math.floor(ipSeq / 250) + '.' + (ipSeq % 250 + 1); }

function freshHandler(route) {
  const p = HANDLER_PATHS[route];
  delete require.cache[require.resolve(p)];
  const mod = require(p);
  if (route !== 'ai-health') GuardAuth.installRoleResolver(require(path.join(API_DIR, '_guard.js')), 'member');
  return mod;
}

function buildBody(route, opts) {
  const o = opts || {};
  if (route === 'ai-health') return { ping: true };
  if (route === 'hse-agent') {
    const b = { question: '안전모 착용 의무 알려줘' };
    if (o.byok) { b.aiRoute = 'byok'; b.userKey = Object.assign({}, BYOK, o.fallbackToServer ? { fallbackToServer: true } : {}); if (o.fallbackToServer) b.fallbackToServer = true; }
    return b;
  }
  if (route === 'jsa-upgrade') {
    const b = { detailLevel: 'simple', text: UPGRADE_TEXT, docImages: [], photos: [] };
    if (o.byok) { b.aiRoute = 'byok'; b.userKey = Object.assign({}, BYOK, o.fallbackToServer ? { fallbackToServer: true } : {}); if (o.fallbackToServer) b.fallbackToServer = true; }
    return b;
  }
  const b = { text: STD_TEXT, images: [] };
  if (o.byok) { b.aiRoute = 'byok'; b.userKey = Object.assign({}, BYOK, o.fallbackToServer ? { fallbackToServer: true } : {}); if (o.fallbackToServer) b.fallbackToServer = true; }
  return b;
}

/* opts: { env, plan(cls, model) -> reply | 'fail', byok, fallbackToServer } */
async function invoke(route, opts) {
  const o = opts || {};
  baseEnv(o.env || {});
  const handler = freshHandler(route);
  const calls = [];
  const plan = o.plan || function (cls) {
    if (cls === 'other') return failReply(500);
    return cls === 'gemini' ? geminiOk(route) : chatOk(route);
  };
  global.fetch = async (url, init) => {
    const u = String(url);
    const cls = classify(u);
    const bodyText = String((init && init.body) || '');
    const model = extractModel(cls, u, bodyText);
    calls.push({ cls: cls, model: model, url: u });
    const r = plan(cls, model);
    if (r === 'fail') return failReply(400);
    return r;
  };
  const ip = nextIp();
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': ip };
  if (route === 'ai-health') headers['x-ai-health-key'] = BASE_ENV.AI_HEALTH_KEY;
  else headers.Authorization = 'Bearer ' + signJwt();
  const req = { method: 'POST', url: '/api/' + route, headers: headers, query: {}, body: buildBody(route, o), socket: { remoteAddress: ip } };
  const res = mkRes();
  await handler(req, res);
  const providerCalls = calls.filter((c) => c.cls !== 'other');
  return { status: res.statusCode, body: res.body || {}, calls: calls, providerCalls: providerCalls };
}
const providerCallsOf = (r, cls) => r.providerCalls.filter((c) => c.cls === cls);
const serverCallsOf = (r) => r.providerCalls.filter((c) => c.cls !== 'openai');

/* ================================================================ A. 단위 ================================================================ */
section('A. 허용목록 단위 — 정확한 무료 목록 · canonical 별칭 · fail-closed 판정');
t('Gemini 무료 목록 = 정규 2종(옛 별칭은 목록에 없음)', () => {
  assert.deepEqual(FMG.GEMINI_FREE_MODELS, ['gemini-3.6-flash', 'gemini-3.5-flash-lite']);
  assert.equal(FMG.GEMINI_MODEL_ALIASES['gemini-3.5-flash'], 'gemini-3.6-flash');
  assert.equal(FMG.canonicalGeminiModel('  gemini-3.5-flash  '), 'gemini-3.6-flash');
});
t('Groq 비전 1종 · 텍스트 3종(단종 llama-3.3-70b-versatile 없음)', () => {
  assert.deepEqual(FMG.GROQ_VISION_FREE_MODELS, ['qwen/qwen3.8-27b']);
  assert.deepEqual(FMG.GROQ_TEXT_FREE_MODELS, ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
  assert.ok(!FMG.GROQ_TEXT_FREE_MODELS.includes('llama-3.3-70b-versatile'));
});
t('OpenRouter 비전 :free 3종 · 텍스트 :free 4종(텍스트 전용은 비전 목록에 없음)', () => {
  assert.deepEqual(FMG.OPENROUTER_VISION_FREE_MODELS, ['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free']);
  assert.deepEqual(FMG.OPENROUTER_TEXT_FREE_MODELS.slice(), FMG.OPENROUTER_VISION_FREE_MODELS.concat(['meta-llama/llama-3.3-70b-instruct:free']));
});
t('resolveSharedModels — 승인 override(canonical 별칭 포함)는 canonical 1개만 선택', () => {
  const r = FMG.resolveSharedModels({
    gemini: { env: 'GEMINI_MODEL', raw: '  gemini-3.5-flash ', purpose: 'gemini', defaults: ['gemini-3.6-flash', 'gemini-3.5-flash-lite'] },
    groq: { env: 'GROQ_MODEL', raw: 'openai/gpt-oss-20b', purpose: 'groqText', defaults: ['openai/gpt-oss-120b'] },
    openrouter: { env: 'OPENROUTER_MODEL', raw: 'google/gemma-4-31b-it:free', purpose: 'openrouterText', defaults: [] }
  });
  assert.equal(r.errors, null);
  assert.deepEqual(r.models, { gemini: ['gemini-3.6-flash'], groq: ['openai/gpt-oss-20b'], openrouter: ['google/gemma-4-31b-it:free'] });
});
t('resolveSharedModels — 알 수 없음/유료/단종 override 는 env 이름만 오류 · 모델 0', () => {
  const r = FMG.resolveSharedModels({
    gemini: { env: 'GEMINI_MODEL', raw: 'gemini-2.5-pro', purpose: 'gemini', defaults: ['gemini-3.6-flash'] },
    groq: { env: 'GROQ_MODEL', raw: 'llama-3.3-70b-versatile', purpose: 'groqText', defaults: ['openai/gpt-oss-120b'] },
    openrouter: { env: 'OPENROUTER_MODEL', raw: 'google/gemma-4-31b-it', purpose: 'openrouterText', defaults: ['nvidia/nemotron-3.5-super-vl:free'] }
  });
  assert.deepEqual(r.errors, ['GEMINI_MODEL', 'GROQ_MODEL', 'OPENROUTER_MODEL']);
  assert.deepEqual(r.models, { gemini: [], groq: [], openrouter: [] });
});
t('override 미설정/공백만 → 기본 목록을 canonical + 허용목록으로 필터(옛 별칭 중복·단종 0)', () => {
  const r = FMG.resolveSharedModels({
    gemini: { env: 'GEMINI_MODEL', raw: '   ', purpose: 'gemini', defaults: ['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'] },
    groq: { env: 'GROQ_MODEL', raw: '', purpose: 'groqText', defaults: ['llama-3.3-70b-versatile'] },
    openrouter: { env: 'OPENROUTER_MODEL', raw: null, purpose: 'openrouterText', defaults: ['nvidia/nemotron-3.5-super-vl:free', 'meta-llama/llama-3.3-70b-instruct:free'] }
  });
  assert.equal(r.errors, null);
  assert.deepEqual(r.models.gemini, ['gemini-3.6-flash', 'gemini-3.5-flash-lite']);
  assert.deepEqual(r.models.groq, []);
  assert.deepEqual(r.models.openrouter, ['nvidia/nemotron-3.5-super-vl:free', 'meta-llama/llama-3.3-70b-instruct:free']);
});
t('blockedPayload — 공통 실패 계약 · env 이름만(원값 없음)', () => {
  const p = FMG.blockedPayload(['GROQ_MODEL'], '테스트');
  assert.equal(p.ok, false);
  assert.equal(p.error, 'free_model_not_allowed');
  assert.equal(p.failureCategory, 'config_free_only_blocked');
  assert.equal(p.serverFailureCategory, 'config_free_only_blocked');
  assert.equal(p.fallbackOccurred, false);
  assert.match(p.message, /GROQ_MODEL/);
  assert.match(p.message, /테스트을 실행합니다/);
});

/* ================================================================ B. 라우트별 허용/거부 ================================================================ */
const ROUTES = {
  'ai-health': {
    vars: { gemini: 'GEMINI_MODEL', groq: 'GROQ_MODEL', openrouter: 'OPENROUTER_MODEL' },
    approved: { gemini: 'gemini-3.5-flash-lite', groq: 'openai/gpt-oss-20b', openrouter: 'meta-llama/llama-3.3-70b-instruct:free' },
    rejected: { gemini: 'gemini-2.5-pro', groq: 'llama-3.3-70b-versatile', openrouter: 'google/gemma-4-31b-it' }
  },
  'hse-agent': {
    vars: { gemini: 'GEMINI_MODEL', groq: 'GROQ_MODEL', openrouter: 'OPENROUTER_MODEL' },
    approved: { gemini: 'gemini-3.5-flash-lite', groq: 'openai/gpt-oss-20b', openrouter: 'google/gemma-4-26b-a4b-it:free' },
    rejected: { gemini: 'gemini-2.5-pro', groq: 'llama-3.3-70b-versatile', openrouter: 'google/gemma-4-31b-it' }
  },
  'jsa-upgrade': {
    vars: { gemini: 'JSA_MODEL', groq: 'JSA_GROQ_MODEL', openrouter: 'JSA_OPENROUTER_MODEL' },
    approved: { gemini: 'gemini-3.5-flash-lite', groq: 'qwen/qwen3.8-27b', openrouter: 'google/gemma-4-26b-a4b-it:free' },
    /* 텍스트 전용 :free 모델은 비전 자리인 JSA_OPENROUTER_MODEL 에서 거부 */
    rejected: { gemini: 'gemini-2.5-pro', groq: 'llama-3.3-70b-versatile', openrouter: 'meta-llama/llama-3.3-70b-instruct:free' }
  },
  'jsa-standard-analyze': {
    vars: { gemini: 'JSA_STD_MODEL', groq: 'JSA_STD_GROQ_MODEL', openrouter: 'JSA_STD_OPENROUTER_MODEL' },
    approved: { gemini: 'gemini-3.5-flash-lite', groq: 'openai/gpt-oss-20b', openrouter: 'meta-llama/llama-3.3-70b-instruct:free' },
    rejected: { gemini: 'gemini-2.5-pro', groq: 'llama-3.3-70b-versatile', openrouter: 'google/gemma-4-31b-it' }
  }
};
const SLOTS = ['gemini', 'groq', 'openrouter'];

function planForUsedSlot(route, usedSlot) {
  return function (cls) {
    if (cls === 'other') return failReply(500);
    if (cls === 'openai') return chatOk(route);
    if (usedSlot === 'gemini') return cls === 'gemini' ? geminiOk(route) : chatOk(route);
    if (usedSlot === 'groq') return cls === 'groq' ? chatOk(route) : (cls === 'gemini' ? failReply(400) : chatOk(route));
    /* openrouter 사용: gemini·groq 는 실패 */
    if (cls === 'openrouter') return chatOk(route);
    return failReply(400);
  };
}

for (const route of Object.keys(ROUTES)) {
  const cfg = ROUTES[route];
  for (const slot of SLOTS) {
    const envName = cfg.vars[slot];
    const bad = cfg.rejected[slot];
    const good = cfg.approved[slot];

    await ta(route + ' · ' + envName + ' 비승인(' + bad + ') → free_model_not_allowed · 제공자 호출 0 · raw 값 미노출', async () => {
      const r = await invoke(route, { env: { [envName]: bad } });
      assert.equal(r.status, 200);
      assert.equal(r.body.ok, false, JSON.stringify(r.body).slice(0, 200));
      assert.equal(r.body.error, 'free_model_not_allowed');
      assert.equal(r.body.failureCategory, 'config_free_only_blocked');
      assert.equal(r.body.serverFailureCategory, 'config_free_only_blocked');
      assert.equal(r.body.fallbackOccurred, false);
      assert.ok(String(r.body.message).includes(envName), r.body.message);
      assert.equal(r.providerCalls.length, 0, 'provider calls=' + JSON.stringify(r.providerCalls));
      assert.equal(r.calls.length, 0, 'all calls=' + JSON.stringify(r.calls));
      assert.ok(!JSON.stringify(r.body).includes(bad), 'raw 값이 응답에 나오면 안 된다');
    });

    await ta(route + ' · ' + envName + ' 승인(' + good + ') → 그 모델 하나만 dispatch', async () => {
      const r = await invoke(route, { env: { [envName]: good }, plan: planForUsedSlot(route, slot) });
      assert.equal(r.status, 200);
      assert.notEqual(r.body.error, 'free_model_not_allowed', JSON.stringify(r.body).slice(0, 200));
      const calls = providerCallsOf(r, slot);
      assert.ok(calls.length >= 1, slot + ' 호출 0 — ' + JSON.stringify(r.providerCalls.map((c) => c.cls + ':' + c.model)));
      assert.ok(calls.every((c) => c.model === good), JSON.stringify(calls.map((c) => c.model)));
      if (route === 'ai-health') {
        assert.equal(r.body.ok, true, JSON.stringify(r.body).slice(0, 200));
        assert.equal(r.body.providers[slot].model, good);
      } else if (route === 'hse-agent') {
        assert.equal(r.body.ok, true, JSON.stringify(r.body).slice(0, 200));
        assert.equal(r.body.engine, slot);
        assert.equal(r.body.llm && r.body.llm.model, good);
      } else {
        assert.equal(r.body.ok, true, JSON.stringify(r.body).slice(0, 200));
        assert.equal(r.body.provider, slot);
        assert.equal(r.body.model, good);
      }
    });
  }

  /* Gemini 변수: deprecated 별칭 override → canonical 3.6 하나로만 dispatch */
  const gEnv = cfg.vars.gemini;
  await ta(route + ' · ' + gEnv + '=gemini-3.5-flash(deprecated) → canonical gemini-3.6-flash 하나만 dispatch', async () => {
    const r = await invoke(route, { env: { [gEnv]: '  gemini-3.5-flash  ' }, plan: planForUsedSlot(route, 'gemini') });
    assert.equal(r.status, 200);
    assert.notEqual(r.body.error, 'free_model_not_allowed');
    const gem = providerCallsOf(r, 'gemini');
    assert.ok(gem.length >= 1);
    assert.ok(gem.every((c) => c.model === 'gemini-3.6-flash'), JSON.stringify(gem.map((c) => c.model)));
    assert.ok(!gem.some((c) => c.model === 'gemini-3.5-flash'));
  });
}

/* ================================================================ C. BYOK 계약 보존 ================================================================ */
section('C. BYOK(명시적 사용자 키) 계약 보존 — 서버 설정 오류와 무관하게 사용자 키 경로 유지 · 폴백 서버 호출 0');
for (const route of ['hse-agent', 'jsa-upgrade', 'jsa-standard-analyze']) {
  const cfg = ROUTES[route];
  const badEnv = { [cfg.vars.gemini]: 'gemini-2.5-pro', [cfg.vars.groq]: 'llama-3.3-70b-versatile', [cfg.vars.openrouter]: 'google/gemma-4-31b-it' };

  await ta(route + ' · 서버 모델 설정 전부 비승인 + 명시적 BYOK 요청 → 사용자 키(openai)로 성공 · 서버 제공자 0', async () => {
    const r = await invoke(route, { env: badEnv, byok: true, plan: (cls) => (cls === 'openai' ? chatOk(route) : failReply(400)) });
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true, JSON.stringify(r.body).slice(0, 300));
    assert.equal(r.body.usedUserKey, true);
    if (route === 'hse-agent') assert.equal(r.body.engine, 'user:openai');
    else assert.equal(r.body.provider, 'user:openai');
    assert.ok(r.calls.filter((c) => c.cls === 'openai').length >= 1);
    assert.equal(serverCallsOf(r).length, 0, JSON.stringify(serverCallsOf(r)));
  });

  await ta(route + ' · 서버 모델 설정 비승인 + BYOK 실패·서버 폴백 허용 → 서버 제공자 호출 0', async () => {
    const r = await invoke(route, { env: badEnv, byok: true, fallbackToServer: true, plan: (cls) => (cls === 'openai' ? failReply(400) : chatOk(route)) });
    assert.equal(r.status, 200);
    assert.equal(serverCallsOf(r).length, 0, JSON.stringify(serverCallsOf(r)));
    assert.ok(r.calls.filter((c) => c.cls === 'openai').length >= 1);
    if (route === 'hse-agent') {
      assert.equal(r.body.ok, true);
      assert.equal(r.body.engine, 'builtin');
      assert.equal(r.body.llm && r.body.llm.reason, 'config_free_only_blocked');
      assert.ok((r.body.notes || []).some((n) => /무료 승인 목록/.test(n)));
    } else {
      assert.equal(r.body.ok, false);
      assert.equal(r.body.error, 'free_model_not_allowed');
    }
  });
}

/* ================================================================ D. 기본값(override 없음) ================================================================ */
section('D. 기본값(override 없음) — 옛 Gemini 별칭 직접 호출 0 · 단종 Groq 기본값 dispatch 0');
for (const route of Object.keys(ROUTES)) {
  await ta(route + ' · override 없음 → Gemini 기본은 canonical gemini-3.6-flash(옛 별칭 호출 0)', async () => {
    const r = await invoke(route, { env: {}, plan: planForUsedSlot(route, 'gemini') });
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true, JSON.stringify(r.body).slice(0, 200));
    const gem = providerCallsOf(r, 'gemini');
    assert.ok(gem.length >= 1);
    assert.ok(gem.every((c) => c.model === 'gemini-3.6-flash'), JSON.stringify(gem.map((c) => c.model)));
    assert.ok(!r.calls.some((c) => /gemini-3\.5-flash(?!-lite)/.test(c.model)));
  });
}
await ta('jsa-standard-analyze · override 없음 + Gemini 실패 → 단종 기본 Groq(llama-3.3-70b-versatile) 호출 0 · OpenRouter :free 로 폴백', async () => {
  const r = await invoke('jsa-standard-analyze', {
    env: {},
    plan: (cls) => (cls === 'gemini' || cls === 'groq' ? failReply(400) : (cls === 'openrouter' ? chatOk('jsa-standard-analyze') : failReply(500)))
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true, JSON.stringify(r.body).slice(0, 200));
  assert.equal(r.body.provider, 'openrouter');
  assert.equal(r.body.model, 'meta-llama/llama-3.3-70b-instruct:free');
  assert.equal(providerCallsOf(r, 'groq').length, 0);
  assert.ok(!r.calls.some((c) => c.model === 'llama-3.3-70b-versatile'));
});

/* ================================================================ 결과 ================================================================ */
console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
if (failed) console.log('실패 목록:\n - ' + failures.join('\n - '));
console.log('==============================================');
process.exit(failed ? 1 : 0);
