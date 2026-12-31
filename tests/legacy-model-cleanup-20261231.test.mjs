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

console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
if (failed) { console.log('실패 목록: ' + failed + '건'); process.exit(1); }
process.exit(0);
