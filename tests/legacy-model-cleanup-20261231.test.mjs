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
 *
 * 통합 후보(2026-12-31 · PR #80 + PR #82 R2 · 릴리 #8244100791 요청 · base main d9bb7c1):
 *   6) env override 무료 모델 허용목록 가드(정적) — 4개 라우트(ai-health · hse-agent · jsa-upgrade ·
 *      jsa-standard-analyze)는 api/_free-model-guard.js 의 FMG.resolveRouteModels 로 env override 원값만 넘기고,
 *      불변 정규 기본값은 ROUTE_DEFAULTS 표만 쓴다(env 파생 기본 목록 0). _byok.js 는 env override 자체가 없다.
 *      이로써 PR #80 R2 때의 구 'legacy override dispatch' 특성화 단정은 폐기하고 새 보호 계약으로 갱신했다.
 *   7) env override 보호 계약(런타임 · fetch 스텁) — 비승인/단종 override 는 fail-closed
 *      (free_model_not_allowed · 제공자 호출 0 · 응답에 raw 값 없음), Gemini 옛 별칭(gemini-3.5-flash)은
 *      canonical gemini-3.6-flash 하나로만 dispatch, jsa-standard-analyze Groq 기본은 qwen/qwen3.8-27b.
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
const FMG = require(path.join(API, '_free-model-guard.js'));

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
section('1) 정적 계약 — 5개 파일에 옛 모델명 리터럴 0 · 불변 정규 기본값은 _free-model-guard.js 표');
for (const f of FIVE) {
  const src = fs.readFileSync(path.join(API, f), 'utf8');
  await t(f + ' — \'gemini-3.5-flash\' 리터럴 없음', () => assert.ok(!LEGACY_GEMINI.test(src)));
  await t(f + ' — \'llama-3.3-70b-versatile\' 없음', () => assert.ok(!LEGACY_GROQ.test(src)));
}
{
  const byokSrc = fs.readFileSync(path.join(API, '_byok.js'), 'utf8');
  await t('_byok.js — 활성 모델 gemini-3.6-flash · gemini-3.5-flash-lite 유지', () => {
    assert.ok(byokSrc.includes("'gemini-3.6-flash'"));
    assert.ok(byokSrc.includes("'gemini-3.5-flash-lite'"));
  });
}
{
  const guardSrc = fs.readFileSync(path.join(API, '_free-model-guard.js'), 'utf8');
  await t('_free-model-guard.js — 활성 정규 모델 gemini-3.6-flash · gemini-3.5-flash-lite · qwen/qwen3.8-27b 유지', () => {
    assert.ok(guardSrc.includes("'gemini-3.6-flash'"));
    assert.ok(guardSrc.includes("'gemini-3.5-flash-lite'"));
    assert.ok(guardSrc.includes("'qwen/qwen3.8-27b'"));
    assert.ok(!/['"]llama-3\.3-70b-versatile['"]/.test(guardSrc));
  });
}

/* 4개 라우트의 불변 기본 Gemini 목록은 _free-model-guard.js ROUTE_DEFAULTS 표가 유일한 출처다. */
const ROUTE_OF = {
  'ai-health.js': 'ai-health',
  'hse-agent.js': 'hse-agent',
  'jsa-upgrade.js': 'jsa-upgrade',
  'jsa-standard-analyze.js': 'jsa-standard-analyze'
};
for (const [f, route] of Object.entries(ROUTE_OF)) {
  const src = fs.readFileSync(path.join(API, f), 'utf8');
  await t(f + ' — 기본 Gemini 목록 = ROUTE_DEFAULTS 정규 2종(중복 별칭 0)', () => {
    assert.deepStrictEqual(Array.from(FMG.ROUTE_DEFAULTS[route].gemini), CANON);
    assert.ok(!/const\s+GEMINI_MODELS\s*=\s*process\.env/.test(src));
  });
  await t(f + ' — 불변 가드 표만 사용(FMG.resolveRouteModels) · env 파생 기본값 선언 없음', () => {
    assert.ok(src.includes("FMG.resolveRouteModels('" + route + "'"));
    assert.ok(!/const\s+(GEMINI_MODELS|GROQ_MODELS|OPENROUTER_MODELS|GROQ_VISION_MODELS|OPENROUTER_VISION_MODELS|MODELS|GROQ_MODEL|OPENROUTER_MODEL)\s*=\s*process\.env/.test(src));
  });
}
{
  await t('jsa-standard-analyze — Groq 기본 모델 = ROUTE_DEFAULTS [qwen/qwen3.8-27b]', () => {
    assert.deepStrictEqual(Array.from(FMG.ROUTE_DEFAULTS['jsa-standard-analyze'].groq), ['qwen/qwen3.8-27b']);
    assert.ok(!LEGACY_GROQ.test(fs.readFileSync(path.join(API, 'jsa-standard-analyze.js'), 'utf8')));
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

/* ------------------------------------------------------------ 8) env override 무료 모델 허용목록 가드(정적) */
section('8) env override 무료 모델 허용목록 가드(정적) — 4개 라우트 fail-closed · _byok.js 무관');
{
  const srcOf = (f) => fs.readFileSync(path.join(API, f), 'utf8');
  const ROUTES_8 = {
    'ai-health.js': { route: 'ai-health', envs: ['GEMINI_MODEL', 'GROQ_MODEL', 'OPENROUTER_MODEL'] },
    'hse-agent.js': { route: 'hse-agent', envs: ['GEMINI_MODEL', 'GROQ_MODEL', 'OPENROUTER_MODEL'] },
    'jsa-upgrade.js': { route: 'jsa-upgrade', envs: ['JSA_MODEL', 'JSA_GROQ_MODEL', 'JSA_OPENROUTER_MODEL'] },
    'jsa-standard-analyze.js': { route: 'jsa-standard-analyze', envs: ['JSA_STD_MODEL', 'JSA_STD_GROQ_MODEL', 'JSA_STD_OPENROUTER_MODEL'] }
  };
  await t('api/_byok.js — env 모델 override 없음 (모델 목록은 코드 상수 MODELS · 허용목록 가드 대상 아님)', () => {
    const s = srcOf('_byok.js');
    assert.ok(!/process\.env\.[A-Z0-9_]*MODEL/.test(s));
    assert.ok(!/free_model_not_allowed|resolveRouteModels/.test(s));
  });
  for (const [f, cfg] of Object.entries(ROUTES_8)) {
    await t('api/' + f + ' — 공용 경로 무료 허용목록 가드(resolveRouteModels) · override 원값만 전달', () => {
      const s = srcOf(f);
      assert.ok(/require\('\.\/_free-model-guard'\)/.test(s), 'guard require 없음');
      assert.ok(s.includes("FMG.resolveRouteModels('" + cfg.route + "'"), 'resolveRouteModels 없음');
      for (const envName of cfg.envs) {
        assert.ok(new RegExp('process\\.env\\.' + envName + '(?:\\W|$)').test(s), envName + ' 원값 전달 없음');
      }
      assert.ok(/FMG\.blockedPayload\(/.test(s), 'blockedPayload 없음');
      assert.ok(!/const\s+(GEMINI_MODELS|GROQ_MODELS|OPENROUTER_MODELS|GROQ_VISION_MODELS|OPENROUTER_VISION_MODELS|MODELS|GROQ_MODEL|OPENROUTER_MODEL)\s*=\s*process\.env/.test(s), 'env 파생 기본 목록이 남아 있다');
    });
  }
  await t('api/_free-model-guard.js — 공통 실패 계약 free_model_not_allowed · 불변 ROUTE_DEFAULTS/ROUTE_ENV', () => {
    const s = srcOf('_free-model-guard.js');
    assert.ok(/free_model_not_allowed/.test(s));
    assert.ok(/ROUTE_DEFAULTS/.test(s));
    assert.ok(/ROUTE_ENV/.test(s));
  });
  await t('참조: api/jsa-analyze.js(PR #78)도 자체 무료 허용목록 가드 보유', () => {
    const s = srcOf('jsa-analyze.js');
    assert.ok(/GEMINI_FREE_MODELS/.test(s));
    assert.ok(/function freeModelConfigError/.test(s));
    assert.ok(/free_model_not_allowed/.test(s));
  });
}

/* ------------------------------------------------------------ 9) env override 보호 계약(런타임) */
section('9) env override 보호 계약(런타임 · fetch 스텁) — 비승인/단종 override 는 fail-closed(제공자 호출 0)');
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

/* 9-2 ai-health — 승인 모델 override 는 적용, 비승인/옛 override 는 fail-closed */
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
  process.env.GEMINI_MODEL = 'gemini-3.5-flash';           /* deprecated 별칭 → canonical 허용 */
  process.env.GROQ_MODEL = 'unlisted-paid-groq-x';         /* 비승인 → 차단 */
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push({ url: String(url), model: modelFromBody(opts) }); return stub500(); };
  const handler = fresh('ai-health.js');
  const res = mkRes();
  await handler({ method: 'POST', headers: { 'content-type': 'application/json', 'x-ai-health-key': process.env.AI_HEALTH_KEY }, body: { ping: true }, socket: { remoteAddress: '203.0.113.37' } }, res);
  await t('ai-health.js — [보호 계약] 비승인 GROQ_MODEL → free_model_not_allowed · 제공자 호출 0 · raw 값 미노출', () => {
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.error, 'free_model_not_allowed');
    assert.strictEqual(res.body.failureCategory, 'config_free_only_blocked');
    assert.ok(String(res.body.message).includes('GROQ_MODEL'));
    assert.ok(!JSON.stringify(res.body).includes('unlisted-paid-groq-x'));
    assert.strictEqual(calls.length, 0, JSON.stringify(calls));
  });
  resetModelEnv();
}
{
  resetModelEnv();
  process.env.AI_HEALTH_KEY = 'test-health-key-not-real';
  process.env.GEMINI_API_KEY = 'test-gemini-key-not-real';
  process.env.GEMINI_MODEL = 'gemini-3.5-flash';           /* deprecated 별칭만 */
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    calls.push({ url: u, model: geminiModelOf(u) || modelFromBody(opts) });
    const body = JSON.stringify({ candidates: [{ content: { parts: [{ text: '정상' }] } }] });
    return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
  };
  const handler = fresh('ai-health.js');
  const res = mkRes();
  await handler({ method: 'POST', headers: { 'content-type': 'application/json', 'x-ai-health-key': process.env.AI_HEALTH_KEY }, body: { ping: true }, socket: { remoteAddress: '203.0.113.42' } }, res);
  await t('ai-health.js — [보호 계약] GEMINI_MODEL=gemini-3.5-flash 별칭 → canonical gemini-3.6-flash 하나만 dispatch(옛 이름 호출 0)', () => {
    const gem = calls.filter((c) => c.url.includes('generativelanguage')).map((c) => c.model);
    assert.deepStrictEqual(gem, ['gemini-3.6-flash']);
  });
  resetModelEnv();
}

/* 9-3 hse-agent — 비승인 override 3종 fail-closed(제공자 호출 0) */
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
  await t('hse-agent.js — [보호 계약] 비승인 GEMINI_MODEL·GROQ_MODEL·OPENROUTER_MODEL 3종 → free_model_not_allowed · 제공자 호출 0', () => {
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.error, 'free_model_not_allowed');
    assert.strictEqual(res.body.failureCategory, 'config_free_only_blocked');
    const msg = String(res.body.message);
    for (const n of ['GEMINI_MODEL', 'GROQ_MODEL', 'OPENROUTER_MODEL']) assert.ok(msg.includes(n), n);
    assert.ok(!JSON.stringify(res.body).includes('unlisted-paid'));
    assert.deepStrictEqual(calls, { gemini: [], groq: [], openrouter: [] });
  });
  resetModelEnv();
  delete process.env.HSE_AI_PERSISTENT_LIMIT;
}

/* 9-4 jsa-upgrade — 비승인 Groq·OpenRouter + JSA_MODEL 별칭 → fail-closed · 별칭 단독이면 canonical dispatch */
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
  await t('jsa-upgrade.js — [보호 계약] 비승인 JSA_GROQ_MODEL·JSA_OPENROUTER_MODEL → free_model_not_allowed · 제공자 호출 0 · raw 값 미노출', () => {
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.error, 'free_model_not_allowed');
    const msg = String(res.body.message);
    assert.ok(msg.includes('JSA_GROQ_MODEL'));
    assert.ok(msg.includes('JSA_OPENROUTER_MODEL'));
    assert.ok(!JSON.stringify(res.body).includes('unlisted-paid'));
    assert.deepStrictEqual(calls, { gemini: [], groq: [], openrouter: [] });
  });
  resetModelEnv();
}
{
  resetModelEnv();
  process.env.HSE_AI_PERSISTENT_LIMIT = 'offline-test-only';
  process.env.JSA_HEDGE_MS = '0';
  process.env.GEMINI_API_KEY = 'test-gemini-key-not-real';
  process.env.JSA_MODEL = 'gemini-3.5-flash';              /* deprecated 별칭 단독 */
  const geminiCalls = [];
  globalThis.fetch = async (url) => {
    if (/generativelanguage/.test(String(url))) geminiCalls.push(geminiModelOf(url));
    return stub500();
  };
  const TEXT = '컨베이어 롤러 교체 작업입니다. 작업 전 전원을 차단하고 잠금·표지 조치를 한 뒤 무에너지 상태를 확인합니다. 작업 중 롤러에 손이 끼지 않도록 방호덮개를 해체한 상태에서 주의 깊게 작업합니다.';
  const handler = fresh('jsa-upgrade.js');
  const res = mkRes();
  await handler({
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json' }, GuardAuth.authHeader()),
    body: { detailLevel: 'simple', text: TEXT, meta: { taskName: '컨베이어 롤러 교체' }, docImages: [], photos: [] },
    socket: { remoteAddress: '203.0.113.43' }
  }, res);
  await t('jsa-upgrade.js — [보호 계약] JSA_MODEL=gemini-3.5-flash 별칭 → canonical gemini-3.6-flash 만 시도(옛 이름 호출 0)', () => {
    assert.ok(geminiCalls.length >= 1);
    assert.deepStrictEqual([...new Set(geminiCalls)], ['gemini-3.6-flash']);
    assert.ok(!geminiCalls.includes('gemini-3.5-flash'));
  });
  resetModelEnv();
  delete process.env.HSE_AI_PERSISTENT_LIMIT;
}

/* 9-5 jsa-standard-analyze — 비승인 override 3종 fail-closed(제공자 호출 0) */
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
  await t('jsa-standard-analyze.js — [보호 계약] 비승인 JSA_STD_MODEL·JSA_STD_GROQ_MODEL·JSA_STD_OPENROUTER_MODEL 3종 → free_model_not_allowed · 제공자 호출 0', () => {
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.error, 'free_model_not_allowed');
    const msg = String(res.body.message);
    for (const n of ['JSA_STD_MODEL', 'JSA_STD_GROQ_MODEL', 'JSA_STD_OPENROUTER_MODEL']) assert.ok(msg.includes(n), n);
    assert.ok(!JSON.stringify(res.body).includes('unlisted-paid'));
    assert.deepStrictEqual(calls, { gemini: [], groq: [], openrouter: [] });
  });
  resetModelEnv();
  delete process.env.HSE_AI_PERSISTENT_LIMIT;
}

console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
if (failed) { console.log('실패 목록: ' + failed + '건'); process.exit(1); }
process.exit(0);
