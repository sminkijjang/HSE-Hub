/**
 * 옛 모델명 정리(2026-12-31) — API 5곳 기본 모델 목록 회귀 테스트 (오프라인 · 외부 호출 0)
 *
 *   node tests/legacy-model-cleanup-20261231.test.mjs
 *
 * 대상 (PR #78 이후 남아 있던 옛 모델명 7줄):
 *   api/_byok.js · api/ai-health.js · api/hse-agent.js · api/jsa-upgrade.js · api/jsa-standard-analyze.js
 *
 * 검증:
 *   1) 정적 계약 — 5개 파일에 'gemini-3.5-flash'·'llama-3.3-70b-versatile' 리터럴이 없고,
 *      활성 모델 'gemini-3.5-flash-lite'·'gemini-3.6-flash'·'qwen/qwen3.8-27b'는 남아 있다.
 *   2) 기본 목록 — Gemini 기본 목록은 ['gemini-3.6-flash', 'gemini-3.5-flash-lite'] 정규 2종
 *      (deprecated gemini-3.5-flash 와 gemini-3.6-flash 를 독립 모델처럼 중복 호출하지 않는다).
 *   3) jsa-standard-analyze Groq 기본 모델은 qwen/qwen3.8-27b.
 *   4) 런타임 — fetch 스텁으로 각 핸들러의 실제 모델 요청 순서를 확인(옛 이름 호출 0).
 *
 * R2 후속(2026-12-31 · 릴리 #8242357215 조건부 통과 후속):
 *   5) 화면 안내 문구 — js/byok.js:44 'gemini-3.5-flash' → 'gemini-3.6-flash' (정규 기본 목록과 일치),
 *      js/*.js · *.html 전체에 사용자에게 보이는 옛 gemini-3.5-flash(-lite 제외)·llama-3.3-70b-versatile 안내 0.
 *   6) env override 무료 모델 허용목록 현황(정적) — 5개 파일 중 _byok.js 는 env 모델 override 자체가 없고,
 *      나머지 4개 파일(ai-health · hse-agent · jsa-upgrade · jsa-standard-analyze)은 env override 값을
 *      무료 허용목록으로 거르지 않고 원값 그대로 dispatch 한다(PR #78 jsa-analyze 패턴 미이식).
 *      이유: 기존 회귀 테스트 6종이 GEMINI_MODEL='test-gemini-model' · JSA_STD_MODEL='test-gemini-model' ·
 *      GROQ_MODEL='test-groq-model' · OPENROUTER_MODEL='test-openrouter-model' 같은 테스트용 override 를 쓰고
 *      있어 무료 허용목록을 그대로 이식하면 모듈 적재 시점/요청 시작 시점에 호출이 거부되어 기존 호출 계약이 깨진다.
 *      운영 env 실값은 읽지 않았고(노출 0), 이번 PR 은 API 동작을 바꾸지 않는다 → 현황 표·후속 권고만 남긴다.
 *      후속 PR 권고: 운영 env 실값을 확인하지 않은 상태에서 먼저 env 마이그레이션+허용목록 가드+테스트 픽스처를
 *      한 번에 갱신하고, 운영 반영은 민기님 승인 후 별도 PR 로 분리한다.
 *   7) env override 동작 계약(런타임 · fetch 스텁) — 현재는 비승인/단종 override 도 그대로 dispatch 된다는
 *      현 계약을 명시적으로 고정한다(후속 무료 허용목록 가드 도입 시 9) 테스트를 갱신해야 한다).
 *
 * 실제 DB·AI API·네트워크를 호출하지 않는다(합성 JWT · fetch 스텁 · 한도 오프라인 우회).
 */
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const API = path.join(ROOT, 'api');
const GuardAuth = require(path.join(ROOT, 'tests/helpers/sec05a-test-auth.cjs'));

let passed = 0;
let failed = 0;
const t = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✔ ' + name); }
  catch (e) { failed++; console.log('  ✘ ' + name + ' — ' + (e && e.message ? e.message : e)); }
};
const section = (s) => console.log('\n■ ' + s);

const FIVE = ['_byok.js', 'ai-health.js', 'hse-agent.js', 'jsa-upgrade.js', 'jsa-standard-analyze.js'];
const CANON = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];
const LEGACY_GEMINI = /['"]gemini-3\.5-flash['"]/;
const LEGACY_GROQ = /llama-3\.3-70b-versatile/;

/* ------------------------------------------------------------ 1) 정적 계약 */
section('1) 정적 계약 — 5개 파일에 옛 모델명 리터럴 0 · 활성 모델 유지');
for (const f of FIVE) {
  const src = fs.readFileSync(path.join(API, f), 'utf8');
  await t(f + ' — \'gemini-3.5-flash\' 리터럴 없음', () => assert.ok(!LEGACY_GEMINI.test(src)));
  await t(f + ' — \'llama-3.3-70b-versatile\' 없음', () => assert.ok(!LEGACY_GROQ.test(src)));
  await t(f + ' — 활성 모델 gemini-3.6-flash · gemini-3.5-flash-lite 유지', () => {
    assert.ok(src.includes("'gemini-3.6-flash'"));
    assert.ok(src.includes("'gemini-3.5-flash-lite'"));
  });
}

/* 4개 파일의 기본 Gemini 목록 리터럴을 정확히 확인한다(_byok 는 아래 런타임 확인). */
const defaultListCases = [
  ['ai-health.js', /const GEMINI_MODELS = process\.env\.GEMINI_MODEL\s*\n\s*\? \[process\.env\.GEMINI_MODEL\]\s*\n\s*: (\[[^\]]*\]);/],
  ['hse-agent.js', /const GEMINI_MODELS = process\.env\.GEMINI_MODEL\s*\n\s*\? \[process\.env\.GEMINI_MODEL\]\s*\n\s*: (\[[^\]]*\]);/],
  ['jsa-upgrade.js', /const MODELS = process\.env\.JSA_MODEL\s*\n\s*\? \[process\.env\.JSA_MODEL\]\s*\n\s*: (\[[^\]]*\]);/],
  ['jsa-standard-analyze.js', /const MODELS = process\.env\.JSA_STD_MODEL\s*\n\s*\? \[process\.env\.JSA_STD_MODEL\]\s*\n\s*: (\[[^\]]*\]);/]
];
for (const [f, re] of defaultListCases) {
  const src = fs.readFileSync(path.join(API, f), 'utf8');
  const m = src.match(re);
  await t(f + ' — 기본 Gemini 목록 = 정규 2종(중복 별칭 0)', () => {
    assert.ok(m, '기본 목록 선언을 찾지 못했습니다');
    const arr = JSON.parse(m[1].replace(/'/g, '"'));
    assert.deepStrictEqual(arr, CANON);
  });
}
{
  const src = fs.readFileSync(path.join(API, 'jsa-standard-analyze.js'), 'utf8');
  const m = src.match(/const GROQ_MODEL = process\.env\.JSA_STD_GROQ_MODEL \|\| '([^']+)';/);
  await t('jsa-standard-analyze.js — Groq 기본 모델 = qwen/qwen3.8-27b', () => {
    assert.ok(m, 'GROQ_MODEL 기본값을 찾지 못했습니다');
    assert.strictEqual(m[1], 'qwen/qwen3.8-27b');
  });
}

/* ------------------------------------------------------------ 공통 가짜 환경 */
for (const k of ['VERCEL', 'VERCEL_ENV', 'CF_PAGES', 'CF_PAGES_BRANCH', 'NETLIFY', 'AWS_LAMBDA_FUNCTION_NAME', 'AWS_EXECUTION_ENV']) delete process.env[k];
if (String(process.env.NODE_ENV || '').toLowerCase() === 'production') delete process.env.NODE_ENV;
GuardAuth.installEnv();
process.env.HSE_AI_PERSISTENT_LIMIT = 'offline-test-only';
for (const k of ['GEMINI_MODEL', 'GROQ_MODEL', 'OPENROUTER_MODEL', 'JSA_MODEL', 'JSA_GROQ_MODEL', 'JSA_GROQ_TEXT_MODEL',
  'JSA_STD_MODEL', 'JSA_STD_GROQ_MODEL', 'JSA_STD_OPENROUTER_MODEL', 'JSA_HEDGE_MS', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY']) {
  delete process.env[k];
}
const guard = require(path.join(API, '_guard.js'));
GuardAuth.installRoleResolver(guard, 'member');

function fresh(rel) {
  const p = require.resolve(path.join(API, rel));
  delete require.cache[p];
  return require(p);
}
function mkRes() {
  return {
    statusCode: 200, headers: {}, body: null,
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return this.headers[String(k).toLowerCase()]; },
    status(c) { this.statusCode = c; return this; },
    json(o) { this.body = o; return this; },
    send(b) { this.body = b; return this; },
    end() { return this; }
  };
}
function geminiModelOf(url) {
  const m = String(url).match(/\/models\/([^:]+):generateContent/);
  return m ? m[1] : '';
}

/* ------------------------------------------------------------ 2) _byok 런타임 */
section('2) api/_byok.js — BYOK Gemini 후보 목록 (런타임)');
{
  const BYOK = fresh('_byok.js');
  await t('modelsFor(gemini, vision) = 정규 2종', () => assert.deepStrictEqual(BYOK.modelsFor('gemini', 'vision'), CANON));
  await t('modelsFor(gemini, text) = 정규 2종', () => assert.deepStrictEqual(BYOK.modelsFor('gemini', 'text'), CANON));
}

/* ------------------------------------------------------------ 3) ai-health 런타임 */
section('3) api/ai-health.js — 기본 모델 목록·첫 핑 모델 (런타임)');
{
  process.env.AI_HEALTH_KEY = 'test-health-key-not-real';
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const body = JSON.stringify({ candidates: [{ content: { parts: [{ text: '정상' }] } }] });
    return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
  };
  const handler = fresh('ai-health.js');
  const res = mkRes();
  await handler({ method: 'POST', headers: { 'content-type': 'application/json', 'x-ai-health-key': process.env.AI_HEALTH_KEY }, body: {}, socket: { remoteAddress: '203.0.113.31' } }, res);
  await t('POST {} → 200 · models.gemini = 정규 2종', () => {
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.body.models.gemini, CANON);
  });
  /* ping 시 첫 Gemini 호출은 gemini-3.6-flash */
  process.env.GEMINI_API_KEY = 'test-gemini-key-not-real';
  calls.length = 0;
  const handler2 = fresh('ai-health.js');
  const res2 = mkRes();
  await handler2({ method: 'POST', headers: { 'content-type': 'application/json', 'x-ai-health-key': process.env.AI_HEALTH_KEY }, body: { ping: true }, socket: { remoteAddress: '203.0.113.32' } }, res2);
  await t('ping → Gemini 첫 요청 모델 = gemini-3.6-flash (옛 이름 0)', () => {
    const g = calls.filter((u) => u.includes('generativelanguage')).map(geminiModelOf);
    assert.deepStrictEqual(g, ['gemini-3.6-flash']);
  });
  delete process.env.GEMINI_API_KEY;
  delete process.env.AI_HEALTH_KEY;
}

/* ------------------------------------------------------------ 4) jsa-standard-analyze 런타임 */
section('4) api/jsa-standard-analyze.js — Gemini 2종 → Groq 기본 모델 (런타임)');
{
  const STD_TEXT = '표준 위험성평가 지침 문서입니다. 빈도와 강도는 각각 1부터 4까지이며 위험도는 빈도와 강도의 곱으로 계산합니다. 등급은 8점 이상이면 개선이 필요하다고 정합니다.';
  process.env.GEMINI_API_KEY = 'test-gemini-key-not-real';
  process.env.GROQ_API_KEY = 'test-groq-key-not-real';
  const geminiCalls = [];
  let groqModel = '';
  const STD_JSON = JSON.stringify({
    technique: { key: 'freq_sev', name: '빈도×강도' },
    freq: { label: '빈도', items: [{ label: '1' }] }, sev: { label: '강도', items: [{ label: '1' }] },
    formula: '빈도 × 강도', grades: [], cutoff: '', residual: 'unknown', columns: [], notes: [], missing: []
  });
  globalThis.fetch = async (url, opts) => {
    if (/generativelanguage/.test(String(url))) {
      geminiCalls.push(geminiModelOf(url));
      const body = JSON.stringify({ error: { message: 'stub 500' } });
      return { ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) };
    }
    if (/api\.groq\.com/.test(String(url))) {
      try { groqModel = JSON.parse(String(opts.body)).model; } catch (e) { groqModel = ''; }
      const body = JSON.stringify({ choices: [{ message: { content: STD_JSON }, finish_reason: 'stop' }] });
      return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
    }
    const body = JSON.stringify({ error: { message: 'stub' } });
    return { ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) };
  };
  const handler = fresh('jsa-standard-analyze.js');
  const res = mkRes();
  await handler({ method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, GuardAuth.authHeader()), body: { text: STD_TEXT }, socket: { remoteAddress: '203.0.113.33' } }, res);
  await t('Gemini 실패 → 기본 목록 순서 = [gemini-3.6-flash, gemini-3.5-flash-lite] (옛 이름 0)', () => {
    assert.deepStrictEqual(geminiCalls, CANON);
  });
  await t('Groq 폴백 요청 모델 = qwen/qwen3.8-27b (단종 llama 없음)', () => {
    assert.strictEqual(groqModel, 'qwen/qwen3.8-27b');
    assert.strictEqual(res.body && res.body.provider, 'groq');
  });
  delete process.env.GEMINI_API_KEY;
  delete process.env.GROQ_API_KEY;
}

/* ------------------------------------------------------------ 5) jsa-upgrade 런타임 */
section('5) api/jsa-upgrade.js — Gemini 기본 목록 순서 (런타임)');
{
  const TEXT = '컨베이어 롤러 교체 작업입니다. 작업 전 전원을 차단하고 잠금·표지 조치를 한 뒤 무에너지 상태를 확인합니다. 작업 중 롤러에 손이 끼지 않도록 방호덮개를 해체한 상태에서 주의 깊게 작업합니다.';
  process.env.JSA_HEDGE_MS = '0';
  process.env.GEMINI_API_KEY = 'test-gemini-key-not-real';
  const geminiCalls = [];
  globalThis.fetch = async (url) => {
    if (/generativelanguage/.test(String(url))) geminiCalls.push(geminiModelOf(url));
    const body = JSON.stringify({ error: { message: 'stub 500' } });
    return { ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) };
  };
  const handler = fresh('jsa-upgrade.js');
  const res = mkRes();
  await handler({
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json' }, GuardAuth.authHeader()),
    body: { detailLevel: 'simple', text: TEXT, meta: { taskName: '컨베이어 롤러 교체' }, docImages: [], photos: [] },
    socket: { remoteAddress: '203.0.113.34' }
  }, res);
  await t('Gemini 시도 모델 순서 = [gemini-3.6-flash, gemini-3.5-flash-lite] (옛 이름 0)', () => {
    assert.deepStrictEqual(geminiCalls, CANON);
  });
  delete process.env.GEMINI_API_KEY;
  delete process.env.JSA_HEDGE_MS;
}

/* ------------------------------------------------------------ 6) hse-agent 런타임 */
section('6) api/hse-agent.js — Gemini 기본 목록 순서 (런타임)');
{
  process.env.GEMINI_API_KEY = 'test-gemini-key-not-real';
  process.env.HSE_AGENT_ANON_AI = 'allow';
  process.env.HSE_AGENT_BASE = 'http://127.0.0.1:9';
  process.env.HSE_AGENT_DAILY_CAP = '100000';
  const geminiCalls = [];
  globalThis.fetch = async (url) => {
    if (/generativelanguage/.test(String(url))) geminiCalls.push(geminiModelOf(url));
    const body = JSON.stringify({ error: { message: 'stub 500' } });
    return { ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) };
  };
  const handler = fresh('hse-agent.js');
  const res = mkRes();
  await handler({
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: { question: '아세톤 대기오염물질과 VOC 규제 여부 알려줘' }, query: {}, socket: { remoteAddress: '203.0.113.35' }
  }, res);
  await t('Gemini 시도 모델 순서 = [gemini-3.6-flash, gemini-3.5-flash-lite] (옛 이름 0)', () => {
    assert.deepStrictEqual(geminiCalls, CANON);
    assert.ok(!geminiCalls.includes('gemini-3.5-flash'));
  });
  delete process.env.GEMINI_API_KEY;
  delete process.env.HSE_AGENT_ANON_AI;
  delete process.env.HSE_AGENT_BASE;
  delete process.env.HSE_AGENT_DAILY_CAP;
  delete process.env.HSE_AI_PERSISTENT_LIMIT;
}

/* ------------------------------------------------------------ 7) js/byok.js 안내 문구 정합성 */
section('7) js/byok.js — 화면 안내 문구 정합성 · js/*.js · *.html 옛 모델명 전수 0');
{
  const BYOK_UI = fs.readFileSync(path.join(ROOT, 'js/byok.js'), 'utf8');
  const RETIRED_GEMINI_UI = /gemini-3\.5-flash(?!-lite)/;
  const RETIRED_GROQ_UI = /llama-3\.3-70b-versatile/;
  const EXPECT_HINT = 'gemini-3.6-flash 로 글·사진을 분석합니다. Google AI Studio에서 무료 키를 발급받을 수 있습니다.';
  await t('js/byok.js — Gemini 안내 문구 = 정규 gemini-3.6-flash 기준(옛 3.5-flash 문구 제거)', () => {
    const m = BYOK_UI.match(/hint:\s*'([^']*gemini[^']*)'/);
    assert.ok(m, 'Gemini hint 문구를 찾지 못했습니다');
    assert.strictEqual(m[1], EXPECT_HINT);
  });
  await t('js/byok.js — 옛 gemini-3.5-flash · llama-3.3-70b-versatile 안내 문구 0', () => {
    assert.ok(!RETIRED_GEMINI_UI.test(BYOK_UI));
    assert.ok(!RETIRED_GROQ_UI.test(BYOK_UI));
  });
  await t('js/byok.js 안내 모델 = api/_byok.js Gemini 기본 목록 첫 항목(gemini-3.6-flash)', () => {
    const first = fresh('_byok.js').modelsFor('gemini', 'vision')[0];
    assert.strictEqual(first, 'gemini-3.6-flash');
    assert.ok(EXPECT_HINT.indexOf(first) === 0);
  });
  await t('검사 정규식 — 활성 모델 gemini-3.5-flash-lite 는 옛 이름으로 잡지 않음', () => {
    assert.ok(!RETIRED_GEMINI_UI.test("'gemini-3.5-flash-lite'"));
    assert.ok(RETIRED_GEMINI_UI.test("'gemini-3.5-flash'"));
  });
  const uiFiles = [];
  for (const f of fs.readdirSync(path.join(ROOT, 'js'))) if (f.endsWith('.js')) uiFiles.push(path.join('js', f));
  for (const f of fs.readdirSync(ROOT)) if (f.endsWith('.html')) uiFiles.push(f);
  const uiHits = [];
  for (const rel of uiFiles) {
    const s = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    if (RETIRED_GEMINI_UI.test(s) || RETIRED_GROQ_UI.test(s)) uiHits.push(rel);
  }
  await t('js/*.js · *.html (' + uiFiles.length + '개) — 사용자에게 보이는 옛 모델명 안내 문구 0', () => {
    assert.deepStrictEqual(uiHits, []);
  });
}

/* ------------------------------------------------------------ 8) env override 현황(정적) */
section('8) env override 무료 모델 허용목록 현황(정적) — 5개 파일 가드 유무');
{
  const srcOf = (f) => fs.readFileSync(path.join(API, f), 'utf8');
  const ALLOWLIST_RE = /freeModelConfigError|GEMINI_FREE_MODELS|GROQ_VISION_FREE_MODELS|GROQ_TEXT_FREE_MODELS|OPENROUTER_FREE_MODELS|free_model_not_allowed/;
  await t('api/_byok.js — env 모델 override 없음 (모델 목록은 코드 상수 MODELS · 허용목록 가드 불필요)', () => {
    const s = srcOf('_byok.js');
    assert.ok(!/process\.env\.[A-Z0-9_]*MODEL/.test(s));
    assert.ok(!ALLOWLIST_RE.test(s));
  });
  await t('api/ai-health.js — GEMINI_MODEL·GROQ_MODEL·OPENROUTER_MODEL 원값 override · 무료 허용목록 가드 없음', () => {
    const s = srcOf('ai-health.js');
    assert.ok(/const GEMINI_MODELS = process\.env\.GEMINI_MODEL\s*\n\s*\? \[process\.env\.GEMINI_MODEL\]\s*\n\s*: \['gemini-3\.6-flash', 'gemini-3\.5-flash-lite'\];/.test(s));
    assert.ok(/const GROQ_MODEL = process\.env\.GROQ_MODEL \|\| 'openai\/gpt-oss-120b';/.test(s));
    assert.ok(/const OPENROUTER_MODEL = process\.env\.OPENROUTER_MODEL \|\| 'nvidia\/nemotron-3\.5-super-vl:free';/.test(s));
    assert.ok(!ALLOWLIST_RE.test(s));
  });
  await t('api/hse-agent.js — GEMINI_MODEL·GROQ_MODEL·OPENROUTER_MODEL 원값 override · 무료 허용목록 가드 없음', () => {
    const s = srcOf('hse-agent.js');
    assert.ok(/const GEMINI_MODELS = process\.env\.GEMINI_MODEL\s*\n\s*\? \[process\.env\.GEMINI_MODEL\]\s*\n\s*: \['gemini-3\.6-flash', 'gemini-3\.5-flash-lite'\];/.test(s));
    assert.ok(/const GROQ_MODELS = process\.env\.GROQ_MODEL\s*\n\s*\? \[process\.env\.GROQ_MODEL\]\s*\n\s*: \[/.test(s));
    assert.ok(/const OPENROUTER_MODELS = process\.env\.OPENROUTER_MODEL\s*\n\s*\? \[process\.env\.OPENROUTER_MODEL\]\s*\n\s*: \[/.test(s));
    assert.ok(!ALLOWLIST_RE.test(s));
  });
  await t('api/jsa-upgrade.js — JSA_MODEL·JSA_GROQ_MODEL·JSA_OPENROUTER_MODEL 원값 override · 무료 허용목록 가드 없음', () => {
    const s = srcOf('jsa-upgrade.js');
    assert.ok(/const MODELS = process\.env\.JSA_MODEL\s*\n\s*\? \[process\.env\.JSA_MODEL\]\s*\n\s*: \['gemini-3\.6-flash', 'gemini-3\.5-flash-lite'\];/.test(s));
    assert.ok(/const GROQ_VISION_MODELS = process\.env\.JSA_GROQ_MODEL \? \[process\.env\.JSA_GROQ_MODEL\] : \['qwen\/qwen3\.8-27b'\];/.test(s));
    assert.ok(/const OPENROUTER_VISION_MODELS = process\.env\.JSA_OPENROUTER_MODEL\s*\n\s*\? \[process\.env\.JSA_OPENROUTER_MODEL\]\s*\n\s*: \[/.test(s));
    assert.ok(!ALLOWLIST_RE.test(s));
  });
  await t('api/jsa-standard-analyze.js — JSA_STD_MODEL·JSA_STD_GROQ_MODEL·JSA_STD_OPENROUTER_MODEL 원값 override · 무료 허용목록 가드 없음', () => {
    const s = srcOf('jsa-standard-analyze.js');
    assert.ok(/const MODELS = process\.env\.JSA_STD_MODEL\s*\n\s*\? \[process\.env\.JSA_STD_MODEL\]\s*\n\s*: \['gemini-3\.6-flash', 'gemini-3\.5-flash-lite'\];/.test(s));
    assert.ok(/const GROQ_MODEL = process\.env\.JSA_STD_GROQ_MODEL \|\| 'qwen\/qwen3\.8-27b';/.test(s));
    assert.ok(/const OPENROUTER_MODEL = process\.env\.JSA_STD_OPENROUTER_MODEL \|\| 'meta-llama\/llama-3\.3-70b-instruct:free';/.test(s));
    assert.ok(!ALLOWLIST_RE.test(s));
  });
  await t('참조: api/jsa-analyze.js(PR #78)만 무료 허용목록 가드 보유 — 이번 PR 에서는 호환성 때문에 이식하지 않음', () => {
    const s = srcOf('jsa-analyze.js');
    assert.ok(/GEMINI_FREE_MODELS/.test(s));
    assert.ok(/function freeModelConfigError/.test(s));
    assert.ok(/free_model_not_allowed/.test(s));
  });
}

/* ------------------------------------------------------------ 9) env override 동작 계약(런타임) */
section('9) env override 동작 계약(런타임 · fetch 스텁) — 현재는 허용목록 검사 없이 원값 dispatch');
function resetModelEnv() {
  for (const k of ['GEMINI_MODEL', 'GROQ_MODEL', 'OPENROUTER_MODEL', 'JSA_MODEL', 'JSA_GROQ_MODEL', 'JSA_OPENROUTER_MODEL',
    'JSA_STD_MODEL', 'JSA_STD_GROQ_MODEL', 'JSA_STD_OPENROUTER_MODEL', 'AI_HEALTH_KEY', 'JSA_HEDGE_MS',
    'GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'HSE_AGENT_ANON_AI', 'HSE_AGENT_BASE', 'HSE_AGENT_DAILY_CAP']) {
    delete process.env[k];
  }
}
function modelFromBody(opts) {
  try { return JSON.parse(String(opts && opts.body)).model || ''; } catch (e) { return ''; }
}
function stub500() {
  const body = JSON.stringify({ error: { message: 'stub 500' } });
  return { ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) };
}

/* 9-1 _byok — env override 없음 */
{
  resetModelEnv();
  process.env.GEMINI_MODEL = 'gemini-3.5-flash';
  process.env.JSA_MODEL = 'llama-3.3-70b-versatile';
  process.env.GROQ_MODEL = 'unlisted-paid-groq-x';
  const BYOK = fresh('_byok.js');
  await t('_byok.js — env 를 옛/비승인 값으로 둬도 modelsFor = 정규 목록 그대로(env override 없음)', () => {
    assert.deepStrictEqual(BYOK.modelsFor('gemini', 'vision'), CANON);
    assert.deepStrictEqual(BYOK.modelsFor('gemini', 'text'), CANON);
    assert.deepStrictEqual(BYOK.modelsFor('groq', 'vision'), ['qwen/qwen3.8-27b']);
    assert.deepStrictEqual(BYOK.modelsFor('groq', 'text'), ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
  });
  resetModelEnv();
}

/* 9-2 ai-health — 승인 모델 override 는 적용, 비승인/옛 override 는 그대로 dispatch(현재 계약) */
{
  resetModelEnv();
  process.env.AI_HEALTH_KEY = 'test-health-key-not-real';
  process.env.GEMINI_API_KEY = 'test-gemini-key-not-real';
  process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
  const handler = fresh('ai-health.js');
  const res = mkRes();
  await handler({ method: 'POST', headers: { 'content-type': 'application/json', 'x-ai-health-key': process.env.AI_HEALTH_KEY }, body: {}, socket: { remoteAddress: '203.0.113.36' } }, res);
  await t('ai-health.js — 승인 모델 GEMINI_MODEL override → models.gemini = [override] (기본 목록으로 대체되지 않음)', () => {
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.body.models.gemini, ['gemini-3.5-flash-lite']);
  });
  resetModelEnv();
}
{
  resetModelEnv();
  process.env.AI_HEALTH_KEY = 'test-health-key-not-real';
  process.env.GEMINI_API_KEY = 'test-gemini-key-not-real';
  process.env.GROQ_API_KEY = 'test-groq-key-not-real';
  process.env.GEMINI_MODEL = 'gemini-3.5-flash';
  process.env.GROQ_MODEL = 'unlisted-paid-groq-x';
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), model: modelFromBody(opts) });
    const body = /groq/.test(String(url))
      ? JSON.stringify({ choices: [{ message: { content: '정상' } }] })
      : JSON.stringify({ candidates: [{ content: { parts: [{ text: '정상' }] } }] });
    return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
  };
  const handler = fresh('ai-health.js');
  const res = mkRes();
  await handler({ method: 'POST', headers: { 'content-type': 'application/json', 'x-ai-health-key': process.env.AI_HEALTH_KEY }, body: { ping: true }, socket: { remoteAddress: '203.0.113.37' } }, res);
  await t('ai-health.js — [현재 계약 · 무료 허용목록 가드 없음] 옛/비승인 GEMINI_MODEL·GROQ_MODEL 도 거부 없이 원값 dispatch', () => {
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.providers.gemini.model, 'gemini-3.5-flash');
    assert.strictEqual(res.body.providers.groq.model, 'unlisted-paid-groq-x');
    assert.ok(calls.some((c) => c.url.includes('/models/gemini-3.5-flash:generateContent')));
    assert.ok(calls.some((c) => c.model === 'unlisted-paid-groq-x'));
  });
  resetModelEnv();
}

/* 9-3 hse-agent — 비승인 override 3종 그대로 dispatch(현재 계약) */
{
  resetModelEnv();
  process.env.HSE_AI_PERSISTENT_LIMIT = 'offline-test-only';
  process.env.GEMINI_API_KEY = 'test-gemini-key-not-real';
  process.env.GROQ_API_KEY = 'test-groq-key-not-real';
  process.env.OPENROUTER_API_KEY = 'test-openrouter-key-not-real';
  process.env.HSE_AGENT_ANON_AI = 'allow';
  process.env.HSE_AGENT_BASE = 'http://127.0.0.1:9';
  process.env.HSE_AGENT_DAILY_CAP = '100000';
  process.env.GEMINI_MODEL = 'unlisted-paid-gemini-x';
  process.env.GROQ_MODEL = 'unlisted-paid-groq-x';
  process.env.OPENROUTER_MODEL = 'unlisted-paid-or-x';
  const calls = { gemini: [], groq: [], openrouter: [] };
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (/generativelanguage/.test(u)) calls.gemini.push(geminiModelOf(u));
    else if (/api\.groq\.com/.test(u)) calls.groq.push(modelFromBody(opts));
    else if (/openrouter\.ai/.test(u)) calls.openrouter.push(modelFromBody(opts));
    return stub500();
  };
  const handler = fresh('hse-agent.js');
  const res = mkRes();
  await handler({ method: 'POST', headers: { 'content-type': 'application/json' }, body: { question: '아세톤 대기오염물질과 VOC 규제 여부 알려줘' }, query: {}, socket: { remoteAddress: '203.0.113.38' } }, res);
  await t('hse-agent.js — [현재 계약 · 무료 허용목록 가드 없음] GEMINI_MODEL·GROQ_MODEL·OPENROUTER_MODEL 원값 3종을 그대로 dispatch', () => {
    assert.deepStrictEqual([...new Set(calls.gemini)], ['unlisted-paid-gemini-x']);
    assert.deepStrictEqual([...new Set(calls.groq)], ['unlisted-paid-groq-x']);
    assert.deepStrictEqual([...new Set(calls.openrouter)], ['unlisted-paid-or-x']);
  });
  resetModelEnv();
  delete process.env.HSE_AI_PERSISTENT_LIMIT;
}

/* 9-4 jsa-upgrade — JSA_MODEL(옛 별칭)·JSA_GROQ_MODEL·JSA_OPENROUTER_MODEL 그대로 dispatch(현재 계약) */
{
  resetModelEnv();
  process.env.HSE_AI_PERSISTENT_LIMIT = 'offline-test-only';
  process.env.JSA_HEDGE_MS = '0';
  process.env.GEMINI_API_KEY = 'test-gemini-key-not-real';
  process.env.GROQ_API_KEY = 'test-groq-key-not-real';
  process.env.OPENROUTER_API_KEY = 'test-openrouter-key-not-real';
  process.env.JSA_MODEL = 'gemini-3.5-flash';
  process.env.JSA_GROQ_MODEL = 'unlisted-paid-groq-x';
  process.env.JSA_OPENROUTER_MODEL = 'unlisted-paid-or-x';
  const calls = { gemini: [], groq: [], openrouter: [] };
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (/generativelanguage/.test(u)) calls.gemini.push(geminiModelOf(u));
    else if (/api\.groq\.com/.test(u)) calls.groq.push(modelFromBody(opts));
    else if (/openrouter\.ai/.test(u)) calls.openrouter.push(modelFromBody(opts));
    return stub500();
  };
  const TEXT = '컨베이어 롤러 교체 작업입니다. 작업 전 전원을 차단하고 잠금·표지 조치를 한 뒤 무에너지 상태를 확인합니다. 작업 중 롤러에 손이 끼지 않도록 방호덮개를 해체한 상태에서 주의 깊게 작업합니다.';
  const handler = fresh('jsa-upgrade.js');
  const res = mkRes();
  await handler({
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json' }, GuardAuth.authHeader()),
    body: { detailLevel: 'simple', text: TEXT, meta: { taskName: '컨베이어 롤러 교체' }, docImages: [], photos: [] },
    socket: { remoteAddress: '203.0.113.39' }
  }, res);
  await t('jsa-upgrade.js — [현재 계약 · 무료 허용목록 가드/별칭 정규화 없음] 옛 JSA_MODEL=gemini-3.5-flash 와 비승인 Groq·OpenRouter 원값을 그대로 dispatch', () => {
    assert.deepStrictEqual([...new Set(calls.gemini)], ['gemini-3.5-flash']);
    assert.deepStrictEqual([...new Set(calls.groq)], ['unlisted-paid-groq-x']);
    assert.deepStrictEqual([...new Set(calls.openrouter)], ['unlisted-paid-or-x']);
  });
  resetModelEnv();
  delete process.env.HSE_AI_PERSISTENT_LIMIT;
}

/* 9-5 jsa-standard-analyze — 비승인 override 3종 그대로 dispatch(현재 계약) */
{
  resetModelEnv();
  process.env.HSE_AI_PERSISTENT_LIMIT = 'offline-test-only';
  process.env.GEMINI_API_KEY = 'test-gemini-key-not-real';
  process.env.GROQ_API_KEY = 'test-groq-key-not-real';
  process.env.OPENROUTER_API_KEY = 'test-openrouter-key-not-real';
  process.env.JSA_STD_MODEL = 'unlisted-paid-gemini-x';
  process.env.JSA_STD_GROQ_MODEL = 'unlisted-paid-groq-x';
  process.env.JSA_STD_OPENROUTER_MODEL = 'unlisted-paid-or-x';
  const calls = { gemini: [], groq: [], openrouter: [] };
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (/generativelanguage/.test(u)) calls.gemini.push(geminiModelOf(u));
    else if (/api\.groq\.com/.test(u)) calls.groq.push(modelFromBody(opts));
    else if (/openrouter\.ai/.test(u)) calls.openrouter.push(modelFromBody(opts));
    return stub500();
  };
  const STD_TEXT = '표준 위험성평가 지침 문서입니다. 빈도와 강도는 각각 1부터 4까지이며 위험도는 빈도와 강도의 곱으로 계산합니다. 등급은 8점 이상이면 개선이 필요하다고 정합니다.';
  const handler = fresh('jsa-standard-analyze.js');
  const res = mkRes();
  await handler({
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json' }, GuardAuth.authHeader()),
    body: { text: STD_TEXT },
    socket: { remoteAddress: '203.0.113.40' }
  }, res);
  await t('jsa-standard-analyze.js — [현재 계약 · 무료 허용목록 가드 없음] JSA_STD_MODEL·JSA_STD_GROQ_MODEL·JSA_STD_OPENROUTER_MODEL 원값 3종을 그대로 dispatch', () => {
    assert.strictEqual(res.body && res.body.error, 'ai_failed');
    assert.deepStrictEqual([...new Set(calls.gemini)], ['unlisted-paid-gemini-x']);
    assert.deepStrictEqual([...new Set(calls.groq)], ['unlisted-paid-groq-x']);
    assert.deepStrictEqual([...new Set(calls.openrouter)], ['unlisted-paid-or-x']);
  });
  resetModelEnv();
  delete process.env.HSE_AI_PERSISTENT_LIMIT;
}

console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
if (failed) { console.log('실패 목록: ' + failed + '건'); process.exit(1); }
process.exit(0);
