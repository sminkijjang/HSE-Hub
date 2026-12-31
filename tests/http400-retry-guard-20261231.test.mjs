/**
 * 무료 쿼터 HTTP 400 중복 재시도 개선 — 오류 인식형(error-aware) 최소 재시도 정책
 * (2026-12-31 · 0원 · 오프라인 · 합성 fetch 스텁만 사용)
 *
 *   node tests/http400-retry-guard-20261231.test.mjs
 *
 * 대상 4개 모듈:
 *   api/jsa-analyze.js  callModel      (Gemini 3.6 / 3.5 Flash-Lite, schema 포함)
 *   api/jsa-upgrade.js  callGemini     (Gemini 3.6 / 3.5 Flash-Lite, schema 포함)
 *   api/_byok.js        callProvider   (Gemini BYOK, schema 포함)
 *   api/hse-agent.js    geminiCall     (Gemini 3.6 / 3.5 Flash-Lite, thinking 옵션만)
 *
 * 검증:
 *   - 일반/malformed/상세 없음/모호한 400 → 1회만 전송(재시도 0)
 *   - 명시적 thinking 미지원 400 → thinkingConfig가 실제로 있을 때만 제거 후 1회 재시도
 *   - 명시적 schema 미지원 400 → schema 옵션을 제거 후 1회 재시도, 엄격 파서/검증기·HOLD 유지
 *   - 둘 다 명시 → 최대 2회 변경 재시도, byte-identical 재전송 0
 *   - 429/503 일시 오류 동작 보존(함수 내부 400 정책 재시도 0)
 *   - BYOK 자동 폴백 없음(opt-in 없음)·키/원문 오류 비노출 유지
 */
import assert from 'node:assert';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const API_DIR = path.join(ROOT, 'api');

const SYNTH_KEY = 'http400-test-gemini-key-not-real-0001';
const RAW_MARKER = 'RAW_PROVIDER_ERROR_MARKER_DO_NOT_ECHO';
process.env.GEMINI_API_KEY = SYNTH_KEY;
for (const k of ['JSA_MODEL', 'JSA_GROQ_MODEL', 'JSA_OPENROUTER_MODEL', 'JSA_STD_MODEL', 'GEMINI_MODEL', 'GROQ_MODEL', 'OPENROUTER_MODEL']) delete process.env[k];
process.env.JSA_HEDGE_MS = '0';
process.env.HSE_AI_PERSISTENT_LIMIT = 'offline-test-only';

const HTTP400 = require(path.join(API_DIR, '_gemini-http400-retry.js'));
const ER = require(path.join(API_DIR, '_eval-rules.js'));
const FS_RULES = ER.readEvalRules({
  kind: 'freq_sev', kosha: true, name: 'KOSHA 빈도×강도법 (3×3)', formula: '빈도 × 강도',
  freq: { label: '빈도', items: [{ label: '1' }, { label: '2' }, { label: '3' }] },
  sev: { label: '강도', items: [{ label: '1' }, { label: '2' }, { label: '3' }] },
  grades: [{ label: '낮음', min: '1', max: '3' }, { label: '보통', min: '4', max: '6' }, { label: '높음', min: '7', max: '9' }]
});
const byok = require(path.join(API_DIR, '_byok.js'));
const analyze = require(path.join(API_DIR, 'jsa-analyze.js'));
const upgrade = require(path.join(API_DIR, 'jsa-upgrade.js'));
const agent = require(path.join(API_DIR, 'hse-agent.js'));

const M36 = 'gemini-3.6-flash';
const MLITE = 'gemini-3.5-flash-lite';

const GOOD_ANALYZE = {
  summary: '테스트 작업개요', flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: '작업장 확인', hazard: '전도', measure: '정리정돈', evidence: '입력정보 기반' }] },
    { phase: '2. 작업시', rows: [{ task: '본작업', hazard: '협착', measure: '방호덮개', evidence: '입력정보 기반' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '정리', hazard: '재가동', measure: '확인 후 재가동', evidence: '입력정보 기반' }] }
  ],
  observed: [], needCheck: ['테스트 확인'], ppe: ['안전모'], tools: ['렌치']
};
const GOOD_UPGRADE = {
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
const LONG_MD = '### 안전모 착용 의무\n- 산업안전보건법상 사업주는 근로자에게 안전모를 지급하고 착용하도록 해야 합니다.\n- 현장에서는 턱끈을 조이고 이상이 있으면 즉시 교체합니다.\n근거: 산업안전보건기준에 관한 규칙';

const OK_ANALYZE = () => success(JSON.stringify(GOOD_ANALYZE));
const OK_UPGRADE = () => success(JSON.stringify(GOOD_UPGRADE));
const OK_AGENT = () => success(LONG_MD);

function success(text) {
  return { status: 200, json: { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] } };
}
function err400(message) {
  return { status: 400, json: { error: { code: 400, status: 'INVALID_ARGUMENT', message: message || 'Invalid JSON payload received. Request is malformed.' } } };
}
function err400Detail(field, description) {
  return {
    status: 400,
    json: {
      error: {
        code: 400, status: 'INVALID_ARGUMENT', message: 'Bad Request',
        details: [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: field, description: description }] }]
      }
    }
  };
}
function statusErr(status, message) {
  return { status: status, json: { error: { code: status, status: status === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', message: message || ('stub ' + status + ' ' + RAW_MARKER) } } };
}
const MSG_THINKING = 'Invalid JSON payload received. Unknown name "thinkingConfig" at \'generation_config\': Cannot find field. ' + RAW_MARKER;
const MSG_SCHEMA = 'Invalid JSON payload received. Unknown name "responseSchema" at \'generation_config\': Cannot find field. ' + RAW_MARKER;
const MSG_BOTH = 'Invalid JSON payload received. Unknown name "thinkingConfig" and "responseSchema" at \'generation_config\': Cannot find field. ' + RAW_MARKER;
const MSG_GENERIC = 'Invalid JSON payload received. Request is malformed. ' + RAW_MARKER;
const MSG_AMBIGUOUS = 'Unknown name "unrelatedOption" at \'generation_config\': Cannot find field. ' + RAW_MARKER;

function stubFetch(responses) {
  const calls = [];
  global.fetch = async (url, init) => {
    const bodyText = String((init && init.body) || '');
    let body = null;
    try { body = JSON.parse(bodyText); } catch (e) { /* raw */ }
    const call = {
      url: String(url), bodyText: bodyText, bytes: Buffer.byteLength(bodyText),
      headers: Object.assign({}, (init && init.headers) || {}),
      body: body, cfg: body && body.generationConfig
    };
    calls.push(call);
    const idx = calls.length - 1;
    const spec = typeof responses === 'function' ? responses(idx, call)
      : (Array.isArray(responses) ? responses[Math.min(idx, responses.length - 1)] : responses);
    if (spec && spec.throw) throw spec.throw;
    const st = (spec && spec.status) || 200;
    const text = spec && spec.text !== undefined ? spec.text : JSON.stringify((spec && spec.json) || {});
    return { ok: st >= 200 && st < 300, status: st, text: async () => text };
  };
  return calls;
}

function cfgOf(call) { return call.body && call.body.generationConfig; }
function assertDistinct(calls) {
  const seen = new Set(calls.map((c) => c.bodyText));
  assert.equal(seen.size, calls.length, 'byte-identical dispatch 가 있다: ' + calls.length + '회 중 ' + seen.size + '개만 다름');
}
function assertNoRaw(result) {
  const s = JSON.stringify(result);
  assert.ok(s.indexOf(RAW_MARKER) < 0, 'raw provider error detail 이 결과에 노출되면 안 된다');
  assert.ok(s.indexOf(SYNTH_KEY) < 0, 'synthetic key 가 결과에 노출되면 안 된다');
}
function hasSchema(cfg) {
  return !!(cfg && (Object.prototype.hasOwnProperty.call(cfg, 'responseSchema') || Object.prototype.hasOwnProperty.call(cfg, 'responseJsonSchema') || Object.prototype.hasOwnProperty.call(cfg, 'responseMimeType')));
}
function hasThinking(cfg) { return !!(cfg && Object.prototype.hasOwnProperty.call(cfg, 'thinkingConfig')); }

async function runAnalyze(model, responses, extraOpts) {
  const calls = stubFetch(responses);
  const result = await analyze._test.callModel(model, [{ text: '테스트 프롬프트' }], 5000, true, Object.assign({ system: 'TEST_SYSTEM', maxTokens: 512 }, extraOpts || {}));
  return { calls, result };
}
async function runUpgrade(model, responses) {
  const calls = stubFetch(responses);
  const result = await upgrade._test.callGemini(model, [{ text: '테스트 프롬프트' }], '테스트 프롬프트', [], 5000, 'TEST_SYSTEM', 512, {});
  return { calls, result };
}
async function runByok(model, responses, schema) {
  const calls = stubFetch(responses);
  const result = await byok.callProvider({
    provider: 'gemini', apiKey: SYNTH_KEY, model: model, system: 'TEST_SYSTEM', prompt: '테스트 프롬프트', images: [],
    maxTokens: 512, timeoutMs: 5000, schema: schema === undefined ? { type: 'object', properties: { summary: { type: 'string' } } } : schema
  });
  return { calls, result };
}
async function runAgent(model, responses) {
  const calls = stubFetch(responses);
  const result = await agent._test.geminiCall(model, '테스트 프롬프트', 5000);
  return { calls, result };
}

let passed = 0, failed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { failed++; failures.push(name); console.log('  FAIL ' + name + ' — ' + (e && e.message)); }
}
const section = (s) => console.log('\n■ ' + s);

/* ================================================================ 0. 공용 정책 단위 ================================================================ */
section('0. 공용 정책 단위 — 명시적 필드 거절만 인식 · 달라진 config 만 반환');

await test('일반/malformed/상세 없음 400 → 정책 재시도 null', () => {
  assert.equal(HTTP400.nextGenerationConfigOn400({ thinkingConfig: {}, responseSchema: {} }, err400(MSG_GENERIC).json), null);
  assert.equal(HTTP400.nextGenerationConfigOn400({ thinkingConfig: {}, responseSchema: {} }, { error: { message: 'Bad Request' } }), null);
});
await test('명시적 thinking 미지원 → thinkingConfig 만 제거, schema 유지', () => {
  const cur = { temperature: 0.2, responseMimeType: 'application/json', responseSchema: { type: 'object' }, thinkingConfig: { thinkingLevel: 'low' } };
  const next = HTTP400.nextGenerationConfigOn400(cur, err400(MSG_THINKING).json);
  assert.ok(next && !hasThinking(next) && hasSchema(next), JSON.stringify(next));
  assert.ok(hasThinking(cur), '원본 config 를 변형하면 안 된다');
});
await test('중첩 fieldViolations 의 responseJsonSchema 명시 → schema 계열 전부 제거, thinking 유지', () => {
  const cur = { temperature: 0.2, responseMimeType: 'application/json', responseSchema: { type: 'object' }, thinkingConfig: { thinkingLevel: 'low' } };
  const body = err400Detail('generationConfig.responseJsonSchema', 'Unknown field').json;
  const next = HTTP400.nextGenerationConfigOn400(cur, body);
  assert.ok(next && hasThinking(next) && !hasSchema(next), JSON.stringify(next));
});
await test('미지원 문구 없는 옵션 언급(Invalid value 등)은 모호 400 → 재시도 null', () => {
  const body = { error: { code: 400, message: 'Invalid value at \'generation_config.thinkingConfig\'', status: 'INVALID_ARGUMENT' } };
  assert.equal(HTTP400.nextGenerationConfigOn400({ thinkingConfig: { thinkingLevel: 'low' }, responseSchema: {} }, body), null);
});
await test('둘 다 명시 → thinking 제거 → schema 제거 순, 매 단계 실제로 다름', () => {
  const cur = { temperature: 0.2, responseMimeType: 'application/json', responseSchema: { type: 'object' }, thinkingConfig: { thinkingLevel: 'low' } };
  const body = err400(MSG_BOTH).json;
  const n1 = HTTP400.nextGenerationConfigOn400(cur, body);
  assert.ok(n1 && !hasThinking(n1) && hasSchema(n1));
  const n2 = HTTP400.nextGenerationConfigOn400(n1, body);
  assert.ok(n2 && !hasThinking(n2) && !hasSchema(n2));
  assert.notEqual(JSON.stringify(n1), JSON.stringify(cur));
  assert.notEqual(JSON.stringify(n2), JSON.stringify(n1));
  assert.equal(HTTP400.nextGenerationConfigOn400(n2, body), null, '더 제거할 옵션이 없으면 재전송 금지');
});
await test('Lite 처럼 thinkingConfig 없음 + thinking 미지원 명시 → 재시도 null(동일 payload 금지)', () => {
  const cur = { temperature: 0.2, responseMimeType: 'application/json', responseSchema: { type: 'object' } };
  assert.equal(HTTP400.nextGenerationConfigOn400(cur, err400(MSG_THINKING).json), null);
});

/* ================================================================ 0-B. R2 절·필드 단위 귀속 ================================================================ */
section('0-B. R2 절·필드 귀속 — 릴리 오탐 홀드아웃 4건 차단 · 인용/부정/모호 거절 · 명시 양성 유지');

const FULL_CFG = () => ({ temperature: 0.2, responseMimeType: 'application/json', responseSchema: { type: 'object' }, thinkingConfig: { thinkingLevel: 'low' } });
const HOLD1 = 'Unsupported image MIME type; invalid value for responseSchema';
const HOLD2 = 'Unsupported input: request includes an image caption mentioning thinkingConfig';
const HOLD4 = 'responseSchema supported; unsupported media format';
function err400Violations(violations) {
  return {
    status: 400,
    json: {
      error: {
        code: 400, status: 'INVALID_ARGUMENT', message: 'Bad Request',
        details: [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: violations }]
      }
    }
  };
}
const HOLD3 = err400Violations([
  { field: 'contents[0].parts[0].inlineData.mimeType', description: 'Unsupported MIME type' },
  { field: 'generationConfig.responseSchema', description: 'Invalid value for responseSchema.' }
]);
function flagsOfMessage(msg) {
  const body = { error: { code: 400, status: 'INVALID_ARGUMENT', message: msg } };
  return HTTP400.classify400Detail(body, JSON.stringify(body));
}
function assertNoFlags(msg) {
  const f = flagsOfMessage(msg);
  assert.equal(f.thinking, false, 'thinking 오탐: ' + msg);
  assert.equal(f.schema, false, 'schema 오탐: ' + msg);
  assert.equal(HTTP400.nextGenerationConfigOn400(FULL_CFG(), { error: { message: msg } }, msg), null, '재시도하면 안 된다: ' + msg);
  assert.equal(HTTP400.nextGenerationConfigOn400(FULL_CFG(), null, msg), null, 'rawText 단독에서도 재시도하면 안 된다: ' + msg);
}
function assertFlags(msg, expected) {
  const f = flagsOfMessage(msg);
  assert.deepEqual(f, expected, '분류 불일치: ' + msg);
}

await test('R2-H1 [릴리 홀드아웃 1] "Unsupported image MIME type; invalid value for responseSchema" → schema 오탐 없음·재시도 0', () => {
  assertNoFlags(HOLD1);
});
await test('R2-H2 [릴리 홀드아웃 2] "Unsupported input: request includes an image caption mentioning thinkingConfig" → thinking 오탐 없음', () => {
  assertNoFlags(HOLD2);
  assertNoFlags('Unsupported input, request includes an image caption mentioning thinkingConfig');
  assertNoFlags('Unsupported input: request includes an image caption mentioning thinkingConfig and responseSchema');
});
await test('R2-H3 [릴리 홀드아웃 3] 별도 fieldViolations(unsupported inlineData + invalid responseSchema) → 원소 단위 검사로 schema 오탐 없음', () => {
  const f = HTTP400.classify400Detail(HOLD3.json, JSON.stringify(HOLD3.json));
  assert.deepEqual(f, { thinking: false, schema: false });
  assert.equal(HTTP400.nextGenerationConfigOn400(FULL_CFG(), HOLD3.json, JSON.stringify(HOLD3.json)), null);
  /* 같은 원소 안에서도 'invalid value' 는 미지원 표시가 아니다 */
  const f2 = HTTP400.classify400Detail(err400Violations([{ field: 'generationConfig.responseSchema', description: 'Invalid value' }]).json);
  assert.deepEqual(f2, { thinking: false, schema: false });
});
await test('R2-H4 [릴리 홀드아웃 4] "responseSchema supported; unsupported media format" → schema 오탐 없음', () => {
  assertNoFlags(HOLD4);
});

await test('R2-N1 부정/가능 표현(is supported · supported)은 미지원으로 보지 않는다', () => {
  assertNoFlags('responseSchema is supported');
  assertNoFlags('thinkingConfig is supported');
  assertNoFlags('responseSchema is supported; unsupported media format');
  assertNoFlags('thinkingConfig is supported by gemini-3.5-flash-lite');
});
await test('R2-N2 인용·메타 언급(caption mentioning · 따옴표 안 구문)은 거절한다', () => {
  assertNoFlags('Request includes an image caption mentioning thinkingConfig and responseSchema');
  assertNoFlags('Unsupported input: caption text mentions responseSchema');
  assertNoFlags('Request caption contains "thinkingConfig is not supported"');
  assertNoFlags('The literal text "responseSchema" appears in the input description');
});
await test('R2-N3 무관한 필드/부분 경로·다른 옵션 섞임은 거절한다', () => {
  assertNoFlags('Invalid value for responseSchema; unknown field "unrelatedOption"');
  assertNoFlags('Unknown field "unrelatedOption" at generationConfig: cannot find field; responseSchema passed');
  assertNoFlags('Unknown field "generationConfig.responseSchema.type"');
  assertNoFlags('Unsupported field "contents[0].parts[0].inlineData.mimeType"');
  const f = HTTP400.classify400Detail(err400Violations([
    { field: 'generationConfig.responseSchema', description: 'thinkingConfig is not supported' },
    { field: 'unrelated.field', description: 'Unknown field' },
    { field: 'generationConfig.responseSchema', description: 'responseSchema is supported' }
  ]).json);
  assert.deepEqual(f, { thinking: false, schema: false });
});
await test('R2-P1 명시적 단독/둘 다/경로/후치 표현은 양성으로 유지한다', () => {
  assertFlags(MSG_THINKING, { thinking: true, schema: false });
  assertFlags(MSG_SCHEMA, { thinking: false, schema: true });
  assertFlags(MSG_BOTH, { thinking: true, schema: true });
  assertFlags('Unknown field "generationConfig.thinkingConfig"', { thinking: true, schema: false });
  assertFlags('generationConfig.responseSchema: unknown field', { thinking: false, schema: true });
  assertFlags('thinkingConfig is not supported by gemini-3.5-flash-lite', { thinking: true, schema: false });
  assertFlags('"responseJsonSchema" is not a valid parameter', { thinking: false, schema: true });
  assertFlags('thinkingConfig는 지원되지 않습니다', { thinking: true, schema: false });
  assertFlags('Unknown name "generationConfig.responseSchema" at \'generation_config\': Cannot find field.', { thinking: false, schema: true });
});
await test('R2-P2 scoped fieldViolations(원소별 thinking/schema 명시)는 양성으로 유지한다', () => {
  const f = HTTP400.classify400Detail(err400Violations([
    { field: 'generationConfig.thinkingConfig', description: 'Unknown field' },
    { field: 'generationConfig.responseJsonSchema', description: 'Unknown field. ' + RAW_MARKER }
  ]).json);
  assert.deepEqual(f, { thinking: true, schema: true });
  const f2 = HTTP400.classify400Detail(err400Violations([{ field: 'generationConfig.responseSchema', description: 'Unknown field' }]).json);
  assert.deepEqual(f2, { thinking: false, schema: true });
  const f3 = HTTP400.classify400Detail(err400Violations([{ field: 'generation_config.thinking_config', description: 'Unsupported field' }]).json);
  assert.deepEqual(f3, { thinking: true, schema: false });
});

/* ================================================================ 0-C. R3 엄격 템플릿 화이트리스트 ================================================================ */
section('0-C. R3 엄격 화이트리스트 — 릴리 R2 신규 오탐 5건 차단 · 공식 템플릿 양성 · 경로/문구 엄격');

await test('R3-N1 [릴리 R2-1] Unknown name \'contents[0].parts[0].responseSchema\': Cannot find field. → schema 오탐 없음', () => {
  assertNoFlags('Unknown name \'contents[0].parts[0].responseSchema\': Cannot find field.');
  assertNoFlags('Unknown name "contents[0].parts[0].responseSchema": Cannot find field.');
  assertNoFlags('Unknown name \'contents[0].parts[0].thinkingConfig\': Cannot find field.');
});
await test('R3-N2 [릴리 R2-2] contents[0].parts[0].thinkingConfig is unsupported → thinking 오탐 없음', () => {
  assertNoFlags('contents[0].parts[0].thinkingConfig is unsupported');
  assertNoFlags('contents[0].parts[0].responseSchema is not supported');
  assertNoFlags('user.responseSchema is not supported');
  assertNoFlags('tools[0].thinkingConfig: unknown field');
});
await test('R3-N3 [릴리 R2-3] The quoted user message was \'responseSchema is not supported\' → schema 오탐 없음', () => {
  assertNoFlags('The quoted user message was \'responseSchema is not supported\'');
  assertNoFlags('The quoted user message was "thinkingConfig is not supported"');
});
await test('R3-N4 [릴리 R2-4] Invalid request: \'unsupported responseSchema\' is user input → schema 오탐 없음', () => {
  assertNoFlags('Invalid request: \'unsupported responseSchema\' is user input');
  assertNoFlags('Invalid request: \'responseSchema is not a valid parameter\' is user input');
});
await test('R3-N5 [릴리 R2-5] fieldViolation 정확 field + description \'unsupported image format\' → schema 오탐 없음', () => {
  const body = err400Violations([{ field: 'generationConfig.responseSchema', description: 'unsupported image format' }]).json;
  assert.deepEqual(HTTP400.classify400Detail(body), { thinking: false, schema: false });
  assert.equal(HTTP400.nextGenerationConfigOn400(FULL_CFG(), body), null);
  const body2 = err400Violations([{ field: 'generationConfig.thinkingConfig', description: 'unsupported media type' }]).json;
  assert.deepEqual(HTTP400.classify400Detail(body2), { thinking: false, schema: false });
});
await test('R3-N6 [릴리 9건 전부] R1 4건 + R2 신규 5건 = 9건 모두 차단(false,false)·재시도 0·옵션 유지', () => {
  const msgs = [HOLD1, HOLD2, HOLD4,
    'Unknown name \'contents[0].parts[0].responseSchema\': Cannot find field.',
    'contents[0].parts[0].thinkingConfig is unsupported',
    'The quoted user message was \'responseSchema is not supported\'',
    'Invalid request: \'unsupported responseSchema\' is user input'];
  for (const m of msgs) assertNoFlags(m);
  assert.deepEqual(HTTP400.classify400Detail(HOLD3.json, JSON.stringify(HOLD3.json)), { thinking: false, schema: false });
  assert.deepEqual(HTTP400.classify400Detail(err400Violations([{ field: 'generationConfig.responseSchema', description: 'unsupported image format' }]).json), { thinking: false, schema: false });
});
await test('R3-N7 부분 경로·임의 prefix·.type·at 루트 불일치는 전부 거절', () => {
  assertNoFlags('Unknown name "generationConfig.responseSchema.type": Cannot find field.');
  assertNoFlags('Unknown name "responseSchema" at \'contents\': Cannot find field.');
  assertNoFlags('Unknown field "generationConfig.responseSchema.type"');
  assertNoFlags('generationConfig.responseSchema.type: unknown field');
  assertNoFlags('generationConfig.responseSchema.field is not supported');
  assertNoFlags('Unknown name "unrelatedOption" at \'generation_config\': Cannot find field.');
  assertNoFlags('Invalid JSON payload received. Unknown name "contents[0].parts[0].responseSchema" at \'generation_config\': Cannot find field.');
});
await test('R3-N8 fieldViolation description 은 필드 미지원/알 수 없는 필드 문구만 — 값/포맷 오류·타 옵션·부정형 거절', () => {
  const bad = [
    'unsupported image format', 'unsupported media type', 'unsupported mime type',
    'Unsupported MIME type', 'invalid value', 'Invalid value for responseSchema.',
    'responseSchema is supported', 'thinkingConfig is not supported',
    '지원되지 않는 이미지 형식', 'Unsupported input: responseSchema'
  ];
  for (const d of bad) {
    const body = err400Violations([{ field: 'generationConfig.responseSchema', description: d }]).json;
    assert.deepEqual(HTTP400.classify400Detail(body), { thinking: false, schema: false }, '오탐 description: ' + d);
  }
  const badPaths = [
    { field: 'contents[0].parts[0].responseSchema', description: 'Unknown field' },
    { field: 'generationConfig.responseSchema.type', description: 'Unknown field' },
    { field: 'user.responseSchema', description: 'Unknown field' },
    { field: 'generation_config.response_schema.extra', description: 'Unknown field' },
    { field: 'responseSchema ', description: 'Unknown field' }
  ];
  for (const v of badPaths) {
    const body = err400Violations([v]).json;
    assert.deepEqual(HTTP400.classify400Detail(body), { thinking: false, schema: false }, '오탐 field: ' + JSON.stringify(v.field));
  }
});
await test('R3-P1 공식 스타일 양성 — Unknown name/at, camel·snake, Unknown field, 단독 템플릿 전부 PASS', () => {
  assertFlags('Unknown name "responseSchema" at \'generation_config\': Cannot find field.', { thinking: false, schema: true });
  assertFlags('Unknown name "thinkingConfig" at \'generationConfig\': Cannot find field.', { thinking: true, schema: false });
  assertFlags('Invalid JSON payload received. Unknown name "responseSchema" at \'generation_config\': Cannot find field.', { thinking: false, schema: true });
  assertFlags('Unknown name "thinking_config" at \'generation_config\': Cannot find field.', { thinking: true, schema: false });
  assertFlags('Unknown name "thinking_budget" at \'generation_config\': Cannot find field.', { thinking: true, schema: false });
  assertFlags('Unknown name "response_schema" at \'generation_config\': Cannot find field.', { thinking: false, schema: true });
  assertFlags('Unknown name "response_json_schema" at \'generation_config\': Cannot find field.', { thinking: false, schema: true });
  assertFlags('Unknown name "response_mime_type" at \'generation_config\': Cannot find field.', { thinking: false, schema: true });
  assertFlags('Unknown name "response_schema" and "thinking_config" at \'generation_config\': Cannot find field.', { thinking: true, schema: true });
  assertFlags('Unknown name \'responseSchema\' at \'generationConfig\': Cannot find field.', { thinking: false, schema: true });
  assertFlags('Unknown field "responseSchema"', { thinking: false, schema: true });
  assertFlags('Unknown field "generation_config.thinking_budget"', { thinking: true, schema: false });
  assertFlags('responseSchema is not supported', { thinking: false, schema: true });
  assertFlags('thinkingConfig is unsupported', { thinking: true, schema: false });
  assertFlags('responseJsonSchema: unknown field', { thinking: false, schema: true });
  assertFlags('responseMimeType is not a valid parameter', { thinking: false, schema: true });
  assertFlags('generation_config.response_schema is not supported', { thinking: false, schema: true });
});
await test('R3-P2 fieldViolations — 정확 field + 필드 미지원 문구 화이트리스트는 양성', () => {
  const cases = [
    [{ field: 'generationConfig.responseSchema', description: 'Unknown field' }, { thinking: false, schema: true }],
    [{ field: 'generationConfig.responseSchema', description: 'Cannot find field' }, { thinking: false, schema: true }],
    [{ field: 'generationConfig.thinkingConfig', description: 'not supported for this model' }, { thinking: true, schema: false }],
    [{ field: 'generationConfig.thinkingConfig', description: 'thinkingConfig is not supported' }, { thinking: true, schema: false }],
    [{ field: 'generation_config.thinking_config', description: 'field is unsupported' }, { thinking: true, schema: false }],
    [{ field: 'generation_config.response_schema', description: 'is not a valid parameter' }, { thinking: false, schema: true }],
    [{ field: 'generationConfig.responseJsonSchema', description: '지원되지 않는 필드' }, { thinking: false, schema: true }],
    [{ field: 'generationConfig.responseMimeType', description: 'Unknown field. ' + RAW_MARKER }, { thinking: false, schema: true }]
  ];
  for (const [v, expected] of cases) {
    assert.deepEqual(HTTP400.classify400Detail(err400Violations([v]).json), expected, JSON.stringify(v));
  }
});

/* ================================================================ 0-D. R4 직접 구조화 경로 · 따옴표 인지 절 분리 ================================================================ */
section('0-D. R4 릴리 잔여 2건 — ErrorInfo.metadata·따옴표 내부 구분자 차단 · 공식 템플릿 양성 유지');

const R4_META_MSG = 'responseSchema is unsupported';
const R4_QUOTE_MSG = 'Invalid input data. The supplied text was: "example; thinkingConfig is not supported; example"';
function err400ErrorInfo(metadata, extra) {
  return {
    error: {
      code: 400, status: 'INVALID_ARGUMENT', message: 'Bad Request',
      details: [Object.assign({ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'INVALID_REQUEST', domain: 'googleapis.com', metadata: metadata }, extra || {})]
    }
  };
}

await test('R4-N1 [릴리 잔여 1] ErrorInfo.metadata {input:\'responseSchema is unsupported\'} → schema 오탐 없음·재시도 null', () => {
  const body = err400ErrorInfo({ input: R4_META_MSG });
  assert.deepEqual(HTTP400.classify400Detail(body, JSON.stringify(body)), { thinking: false, schema: false });
  assert.equal(HTTP400.nextGenerationConfigOn400(FULL_CFG(), body, JSON.stringify(body)), null);
  assert.equal(HTTP400.nextGenerationConfigOn400(FULL_CFG(), body), null);
  const body2 = err400ErrorInfo({ input: 'thinkingConfig is not supported', echo: 'Unknown name "responseSchema" at \'generation_config\': Cannot find field.' });
  assert.deepEqual(HTTP400.classify400Detail(body2, JSON.stringify(body2)), { thinking: false, schema: false });
  assert.equal(HTTP400.nextGenerationConfigOn400(FULL_CFG(), body2), null);
});
await test('R4-N1b 임의 중첩 객체(echo·DebugInfo·@type 없는 metadata)는 절대 읽지 않는다', () => {
  const nested = { error: { code: 400, message: 'Bad Request',
    echo: { thinkingConfig: 'is not supported', responseSchema: 'Unknown field' },
    details: [
      { '@type': 'type.googleapis.com/google.rpc.DebugInfo', detail: 'thinkingConfig is unsupported', stackEntries: ['responseSchema is unsupported'] },
      { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', metadata: { 'thinkingConfig': 'responseSchema is unsupported' }, fieldViolations: [{ field: 'generationConfig.responseSchema', description: 'Unknown field' }] },
      { metadata: { input: 'responseSchema is unsupported' }, fieldViolations: [{ field: 'generationConfig.responseSchema', description: 'Unknown field' }] },
      { echo: 'thinkingConfig is not supported' }
    ] } };
  assert.deepEqual(HTTP400.classify400Detail(nested, JSON.stringify(nested)), { thinking: false, schema: false });
  assert.equal(HTTP400.nextGenerationConfigOn400(FULL_CFG(), nested), null);
});
await test('R4-N2 [릴리 잔여 2] 따옴표 안 "; thinkingConfig is not supported;" → thinking 오탐 없음·재시도 null', () => {
  assertNoFlags(R4_QUOTE_MSG);
  assertNoFlags('Invalid input data. The supplied text was: \'example; thinkingConfig is not supported; example\'');
  assertNoFlags('Invalid input data. The supplied text was: "example. responseSchema is unsupported. example"');
  assertNoFlags('The quoted input was: "foo; responseSchema is unsupported; bar"');
});
await test('R4-P1 인용 포함 공식 템플릿·직접 메시지는 양성 유지', () => {
  assertFlags(MSG_THINKING, { thinking: true, schema: false });
  assertFlags(MSG_SCHEMA, { thinking: false, schema: true });
  assertFlags(MSG_BOTH, { thinking: true, schema: true });
  assertFlags(R4_META_MSG, { thinking: false, schema: true }); /* 메시지 자체면 양성 */
  assertFlags('Unknown name "responseSchema" at \'generation_config\': Cannot find field.', { thinking: false, schema: true });
  assertFlags('Invalid JSON payload received. Unknown name "thinkingConfig" at \'generationConfig\': Cannot find field.', { thinking: true, schema: false });
  /* 단어 내부 아포스트로피(don't)는 따옴표로 보지 않아 뒤 절이 계속 인식된다. */
  assertFlags('Bad input; don\'t send. thinkingConfig is not supported', { thinking: true, schema: false });
});
await test('R4-P2 fieldViolations 는 BadRequest 원소의 직접 배열만 — ErrorInfo 등은 무시, 정상 BadRequest 는 유지', () => {
  const mixed = {
    error: {
      code: 400, status: 'INVALID_ARGUMENT', message: 'Bad Request',
      details: [
        { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', metadata: { input: 'responseSchema is unsupported' } },
        { '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'generationConfig.thinkingConfig', description: 'Unknown field' }] }
      ]
    }
  };
  assert.deepEqual(HTTP400.classify400Detail(mixed, JSON.stringify(mixed)), { thinking: true, schema: false });
  const next = HTTP400.nextGenerationConfigOn400(FULL_CFG(), mixed);
  assert.ok(next && !hasThinking(next) && hasSchema(next), JSON.stringify(next));
  /* @type 없는 BadRequest 형태는 계속 인정 */
  const typeless = { error: { code: 400, message: 'Bad Request', details: [{ fieldViolations: [{ field: 'generationConfig.responseSchema', description: 'Unknown field' }] }] } };
  assert.deepEqual(HTTP400.classify400Detail(typeless), { thinking: false, schema: true });
  /* 다른 @type 원소 안 fieldViolations 는 무시 */
  const otherType = { error: { code: 400, message: 'Bad Request', details: [{ '@type': 'type.googleapis.com/google.rpc.DebugInfo', fieldViolations: [{ field: 'generationConfig.responseSchema', description: 'Unknown field' }] }] } };
  assert.deepEqual(HTTP400.classify400Detail(otherType), { thinking: false, schema: false });
});

/* ================================================================ A. jsa-analyze callModel ================================================================ */
section('A. api/jsa-analyze.js callModel — 4개 모듈 중 1 (schema 사용)');

for (const model of [M36, MLITE]) {
  await test('A1 [' + model + '] 일반/malformed 400 → 1회만 전송(재시도 0), raw 오류 비노출', async () => {
    const { calls, result } = await runAnalyze(model, [err400(MSG_GENERIC)]);
    assert.equal(calls.length, 1);
    assert.equal(result.ok, false); assert.equal(result.status, 400); assert.equal(result.reason, 'provider_http_error');
    assertDistinct(calls); assertNoRaw(result);
  });
  await test('A2 [' + model + '] 상세 없는 plain 400 → 1회만 전송', async () => {
    const { calls, result } = await runAnalyze(model, [{ status: 400, text: 'Bad Request' }]);
    assert.equal(calls.length, 1); assert.equal(result.ok, false);
  });
  await test('A3 [' + model + '] 모호한 400(무관한 unknown field) → 1회만 전송', async () => {
    const { calls, result } = await runAnalyze(model, [err400(MSG_AMBIGUOUS)]);
    assert.equal(calls.length, 1); assert.equal(result.ok, false);
  });
  await test('A4 [' + model + '] 명시적 thinking 미지원 400 → 3.6은 제거 후 1회 재시도 성공 / Lite는 동일 재전송 0', async () => {
    if (model === M36) {
      const { calls, result } = await runAnalyze(model, [err400(MSG_THINKING), OK_ANALYZE()]);
      assert.equal(calls.length, 2); assert.equal(result.ok, true);
      assert.ok(hasThinking(cfgOf(calls[0])) && hasSchema(cfgOf(calls[0])));
      assert.ok(!hasThinking(cfgOf(calls[1])) && hasSchema(cfgOf(calls[1])));
      assertDistinct(calls); assertNoRaw(result);
    } else {
      const { calls, result } = await runAnalyze(model, [err400(MSG_THINKING)]);
      assert.equal(calls.length, 1); assert.equal(result.ok, false);
      assert.ok(!hasThinking(cfgOf(calls[0])));
    }
  });
  await test('A5 [' + model + '] 명시적 schema 미지원 400 → schema 제거 후 1회 재시도 성공', async () => {
    const r400 = model === MLITE ? err400Detail('generationConfig.responseSchema', 'Unknown field. ' + RAW_MARKER) : err400(MSG_SCHEMA);
    const { calls, result } = await runAnalyze(model, [r400, OK_ANALYZE()]);
    assert.equal(calls.length, 2); assert.equal(result.ok, true);
    assert.ok(hasSchema(cfgOf(calls[0])));
    assert.ok(!hasSchema(cfgOf(calls[1])), '재시도 config 에 schema 옵션이 남았다: ' + JSON.stringify(cfgOf(calls[1])));
    assert.equal(hasThinking(cfgOf(calls[1])), model === M36);
    assertDistinct(calls); assertNoRaw(result);
  });
  await test('A6 [' + model + '] 둘 다 명시적 미지원 400 → 최대 2회 변경 재시도, 매번 payload 다름', async () => {
    if (model === M36) {
      const { calls, result } = await runAnalyze(model, [err400(MSG_BOTH), err400(MSG_BOTH), OK_ANALYZE()]);
      assert.equal(calls.length, 3); assert.equal(result.ok, true);
      assert.ok(hasThinking(cfgOf(calls[0])) && hasSchema(cfgOf(calls[0])));
      assert.ok(!hasThinking(cfgOf(calls[1])) && hasSchema(cfgOf(calls[1])));
      assert.ok(!hasThinking(cfgOf(calls[2])) && !hasSchema(cfgOf(calls[2])));
      assertDistinct(calls); assertNoRaw(result);
    } else {
      const { calls, result } = await runAnalyze(model, [err400(MSG_BOTH), OK_ANALYZE()]);
      assert.equal(calls.length, 2); assert.equal(result.ok, true);
      assert.ok(hasSchema(cfgOf(calls[0])) && !hasThinking(cfgOf(calls[0])));
      assert.ok(!hasSchema(cfgOf(calls[1])) && !hasThinking(cfgOf(calls[1])));
      assertDistinct(calls);
    }
  });
}
await test('A7 [3.6] schema 미지원 후 두 번째가 일반 400 → 1회 변경 재시도 뒤 중단(2회)', async () => {
  const { calls, result } = await runAnalyze(M36, [err400(MSG_SCHEMA), err400(MSG_GENERIC), OK_ANALYZE()]);
  assert.equal(calls.length, 2); assert.equal(result.ok, false); assert.equal(result.status, 400);
  assert.ok(hasSchema(cfgOf(calls[0])) && !hasSchema(cfgOf(calls[1])) && hasThinking(cfgOf(calls[1])));
  assertDistinct(calls); assertNoRaw(result);
});
await test('A8 [3.6] schema 제거 후 비정상/빈 출력 → 엄격 검증기 usableResult 가 거부(HOLD, 채택 0)', async () => {
  const invalid = await runAnalyze(M36, [err400(MSG_SCHEMA), success('설명만 있고 JSON 이 아닙니다.')]);
  assert.equal(invalid.calls.length, 2); assert.equal(invalid.result.ok, true);
  assert.equal(analyze._test.usableResult(invalid.result, 'simple', false, {}), null, '비정상 JSON 은 채택되면 안 된다');
  const empty = await runAnalyze(M36, [err400(MSG_SCHEMA), success(JSON.stringify({ summary: 'x', flow: [], phases: [] }))]);
  assert.equal(empty.calls.length, 2);
  assert.equal(analyze._test.usableResult(empty.result, 'simple', false, {}), null, '빈/부분 출력은 HOLD(채택 0)여야 한다');
  const good = await runAnalyze(M36, [err400(MSG_SCHEMA), OK_ANALYZE()]);
  assert.ok(analyze._test.usableResult(good.result, 'simple', false, {}));
});
await test('A9 [3.6] 429/503 기존 일시 오류 동작 보존 — 함수 내부 400 정책 재시도 0, 상태 그대로', async () => {
  const r429 = await runAnalyze(M36, [statusErr(429)]);
  assert.equal(r429.calls.length, 1); assert.equal(r429.result.status, 429); assert.equal(r429.result.reason, 'provider_http_error'); assertNoRaw(r429.result);
  const r503 = await runAnalyze(M36, [statusErr(503)]);
  assert.equal(r503.calls.length, 1); assert.equal(r503.result.status, 503); assert.equal(r503.result.reason, 'provider_http_error'); assertNoRaw(r503.result);
});
await test('A10 [3.6] [R2 CALL-BOUND] attempts 상한 유지 — 변경 재시도 중 상한 도달 시 attempt_cap', async () => {
  const attempts = { n: 0, cap: 2 };
  const { calls, result } = await runAnalyze(M36, [err400(MSG_BOTH)], { attempts });
  assert.equal(calls.length, 2); assert.equal(result.ok, false); assert.equal(result.reason, 'attempt_cap');
  assert.equal(attempts.n, 2); assertDistinct(calls);
});

/* ================================================================ B. jsa-upgrade callGemini ================================================================ */
section('B. api/jsa-upgrade.js callGemini — 4개 모듈 중 2 (schema 사용)');

for (const model of [M36, MLITE]) {
  await test('B1 [' + model + '] 일반/malformed 400 → 1회만 전송(재시도 0), raw 오류 비노출', async () => {
    const { calls, result } = await runUpgrade(model, [err400(MSG_GENERIC)]);
    assert.equal(calls.length, 1);
    assert.equal(result.ok, false); assert.equal(result.status, 400); assert.equal(result.reason, 'provider_http_error');
    assertDistinct(calls); assertNoRaw(result);
  });
  await test('B2 [' + model + '] 상세 없는 plain 400 → 1회만 전송', async () => {
    const { calls, result } = await runUpgrade(model, [{ status: 400, text: 'Bad Request' }]);
    assert.equal(calls.length, 1); assert.equal(result.ok, false);
  });
  await test('B3 [' + model + '] 모호한 400(무관한 unknown field) → 1회만 전송', async () => {
    const { calls, result } = await runUpgrade(model, [err400(MSG_AMBIGUOUS)]);
    assert.equal(calls.length, 1); assert.equal(result.ok, false);
  });
  await test('B4 [' + model + '] 명시적 thinking 미지원 400 → 3.6은 제거 후 1회 재시도 성공 / Lite는 동일 재전송 0', async () => {
    if (model === M36) {
      const { calls, result } = await runUpgrade(model, [err400(MSG_THINKING), OK_UPGRADE()]);
      assert.equal(calls.length, 2); assert.equal(result.ok, true);
      assert.ok(hasThinking(cfgOf(calls[0])) && hasSchema(cfgOf(calls[0])));
      assert.ok(!hasThinking(cfgOf(calls[1])) && hasSchema(cfgOf(calls[1])));
      assertDistinct(calls); assertNoRaw(result);
    } else {
      const { calls, result } = await runUpgrade(model, [err400(MSG_THINKING)]);
      assert.equal(calls.length, 1); assert.equal(result.ok, false);
      assert.ok(!hasThinking(cfgOf(calls[0])));
    }
  });
  await test('B5 [' + model + '] 명시적 schema 미지원 400 → schema 제거 후 1회 재시도 성공', async () => {
    const r400 = model === MLITE ? err400Detail('generationConfig.responseJsonSchema', 'Unknown field. ' + RAW_MARKER) : err400(MSG_SCHEMA);
    const { calls, result } = await runUpgrade(model, [r400, OK_UPGRADE()]);
    assert.equal(calls.length, 2); assert.equal(result.ok, true);
    assert.ok(hasSchema(cfgOf(calls[0])));
    assert.ok(!hasSchema(cfgOf(calls[1])));
    assert.equal(hasThinking(cfgOf(calls[1])), model === M36);
    assertDistinct(calls); assertNoRaw(result);
  });
  await test('B6 [' + model + '] 둘 다 명시적 미지원 400 → 최대 2회 변경 재시도, 매번 payload 다름', async () => {
    if (model === M36) {
      const { calls, result } = await runUpgrade(model, [err400(MSG_BOTH), err400(MSG_BOTH), OK_UPGRADE()]);
      assert.equal(calls.length, 3); assert.equal(result.ok, true);
      assert.ok(hasThinking(cfgOf(calls[0])) && hasSchema(cfgOf(calls[0])));
      assert.ok(!hasThinking(cfgOf(calls[1])) && hasSchema(cfgOf(calls[1])));
      assert.ok(!hasThinking(cfgOf(calls[2])) && !hasSchema(cfgOf(calls[2])));
      assertDistinct(calls); assertNoRaw(result);
    } else {
      const { calls, result } = await runUpgrade(model, [err400(MSG_BOTH), OK_UPGRADE()]);
      assert.equal(calls.length, 2); assert.equal(result.ok, true);
      assert.ok(hasSchema(cfgOf(calls[0])) && !hasThinking(cfgOf(calls[0])));
      assert.ok(!hasSchema(cfgOf(calls[1])) && !hasThinking(cfgOf(calls[1])));
      assertDistinct(calls);
    }
  });
}
await test('B7 [3.6] schema 미지원 후 두 번째 일반 400 → 1회 변경 재시도 뒤 중단(2회)', async () => {
  const { calls, result } = await runUpgrade(M36, [err400(MSG_SCHEMA), err400(MSG_GENERIC), OK_UPGRADE()]);
  assert.equal(calls.length, 2); assert.equal(result.ok, false); assert.equal(result.status, 400);
  assert.ok(hasSchema(cfgOf(calls[0])) && !hasSchema(cfgOf(calls[1])) && hasThinking(cfgOf(calls[1])));
  assertDistinct(calls); assertNoRaw(result);
});
await test('B8 [3.6] schema 제거 후 비정상 출력 → 엄격 파서 거부 · 부분 결과 HOLD/차단 유지', async () => {
  const invalid = await runUpgrade(M36, [err400(MSG_SCHEMA), success('설명만 있고 JSON 이 아닙니다.')]);
  assert.equal(invalid.calls.length, 2); assert.equal(invalid.result.ok, true);
  assert.equal(upgrade._test.parseJsonLoose(invalid.result.text), null, '비정상 출력은 파서가 거부해야 한다');
  const good = await runUpgrade(M36, [err400(MSG_SCHEMA), OK_UPGRADE()]);
  assert.equal(good.calls.length, 2); assert.equal(good.result.ok, true);
  const parsed = upgrade._test.parseJsonLoose(good.result.text);
  assert.ok(parsed, '정상 JSON 은 파서 통과');
  const norm = upgrade._test.normalize(parsed, 'simple', false, { sourceItems: [], evalRules: FS_RULES });
  const pair = (((norm.upgraded.items || [])[0] || {}).rows || []).flatMap((r) => r.hazards || [])[0];
  assert.ok(pair, '정규화된 위험 쌍이 있어야 한다');
  assert.equal(pair.reviewRequired, '1', '부분/원본 누락 결과는 HOLD(reviewRequired=1)여야 한다');
  assert.equal(pair.scoreSource, 'pending');
  assert.match(String(pair.evalIssue || ''), /^(?:source_missing|fatal_unconfirmed)$/);
  assert.ok(!pair.score && !pair.grade, 'HOLD 쌍에 점수·등급을 채우면 안 된다');
});
await test('B9 [3.6] 429/503 기존 일시 오류 동작 보존 — 함수 내부 400 정책 재시도 0, 상태 그대로', async () => {
  const r429 = await runUpgrade(M36, [statusErr(429)]);
  assert.equal(r429.calls.length, 1); assert.equal(r429.result.status, 429); assert.equal(r429.result.reason, 'provider_http_error'); assertNoRaw(r429.result);
  const r503 = await runUpgrade(M36, [statusErr(503)]);
  assert.equal(r503.calls.length, 1); assert.equal(r503.result.status, 503); assert.equal(r503.result.reason, 'provider_http_error'); assertNoRaw(r503.result);
});

/* ================================================================ C. _byok callProvider(callGemini) ================================================================ */
section('C. api/_byok.js callProvider(Gemini) — 4개 모듈 중 3 (schema 사용 · BYOK)');

for (const model of [M36, MLITE]) {
  await test('C1 [' + model + '] 일반/malformed 400 → 1회만 전송(재시도 0), raw 오류·키 비노출', async () => {
    const { calls, result } = await runByok(model, [err400(MSG_GENERIC)]);
    assert.equal(calls.length, 1);
    assert.equal(result.ok, false); assert.equal(result.status, 400); assert.equal(result.kind, 'error'); assert.equal(result.reason, 'provider_http_error');
    assertDistinct(calls); assertNoRaw(result);
  });
  await test('C2 [' + model + '] 상세 없는 plain 400 → 1회만 전송', async () => {
    const { calls, result } = await runByok(model, [{ status: 400, text: 'Bad Request' }]);
    assert.equal(calls.length, 1); assert.equal(result.ok, false);
  });
  await test('C3 [' + model + '] 모호한 400(무관한 unknown field) → 1회만 전송', async () => {
    const { calls, result } = await runByok(model, [err400(MSG_AMBIGUOUS)]);
    assert.equal(calls.length, 1); assert.equal(result.ok, false);
  });
  await test('C4 [' + model + '] 명시적 thinking 미지원 400 → 3.6은 제거 후 1회 재시도 성공 / Lite는 동일 재전송 0', async () => {
    if (model === M36) {
      const { calls, result } = await runByok(model, [err400(MSG_THINKING), OK_ANALYZE()]);
      assert.equal(calls.length, 2); assert.equal(result.ok, true);
      assert.ok(hasThinking(cfgOf(calls[0])) && hasSchema(cfgOf(calls[0])));
      assert.ok(!hasThinking(cfgOf(calls[1])) && hasSchema(cfgOf(calls[1])));
      assertDistinct(calls); assertNoRaw(result);
    } else {
      const { calls, result } = await runByok(model, [err400(MSG_THINKING)]);
      assert.equal(calls.length, 1); assert.equal(result.ok, false);
      assert.ok(!hasThinking(cfgOf(calls[0])));
    }
  });
  await test('C5 [' + model + '] 명시적 schema 미지원 400 → schema 제거 후 1회 재시도 성공', async () => {
    const r400 = model === MLITE ? err400Detail('generationConfig.responseSchema', 'Unknown field. ' + RAW_MARKER) : err400(MSG_SCHEMA);
    const { calls, result } = await runByok(model, [r400, OK_ANALYZE()]);
    assert.equal(calls.length, 2); assert.equal(result.ok, true);
    assert.ok(hasSchema(cfgOf(calls[0])) && !hasSchema(cfgOf(calls[1])));
    assert.equal(hasThinking(cfgOf(calls[1])), model === M36);
    assertDistinct(calls); assertNoRaw(result);
  });
  await test('C6 [' + model + '] 둘 다 명시적 미지원 400 → 최대 2회 변경 재시도, 매번 payload 다름', async () => {
    if (model === M36) {
      const { calls, result } = await runByok(model, [err400(MSG_BOTH), err400(MSG_BOTH), OK_ANALYZE()]);
      assert.equal(calls.length, 3); assert.equal(result.ok, true);
      assert.ok(hasThinking(cfgOf(calls[0])) && hasSchema(cfgOf(calls[0])));
      assert.ok(!hasThinking(cfgOf(calls[1])) && hasSchema(cfgOf(calls[1])));
      assert.ok(!hasThinking(cfgOf(calls[2])) && !hasSchema(cfgOf(calls[2])));
      assertDistinct(calls); assertNoRaw(result);
    } else {
      const { calls, result } = await runByok(model, [err400(MSG_BOTH), OK_ANALYZE()]);
      assert.equal(calls.length, 2); assert.equal(result.ok, true);
      assert.ok(hasSchema(cfgOf(calls[0])) && !hasThinking(cfgOf(calls[0])));
      assert.ok(!hasSchema(cfgOf(calls[1])) && !hasThinking(cfgOf(calls[1])));
      assertDistinct(calls);
    }
  });
}
await test('C7 [3.6] schema 미지원 후 두 번째 일반 400 → 1회 변경 재시도 뒤 중단(2회)', async () => {
  const { calls, result } = await runByok(M36, [err400(MSG_SCHEMA), err400(MSG_GENERIC), OK_ANALYZE()]);
  assert.equal(calls.length, 2); assert.equal(result.ok, false); assert.equal(result.status, 400);
  assert.ok(hasSchema(cfgOf(calls[0])) && !hasSchema(cfgOf(calls[1])) && hasThinking(cfgOf(calls[1])));
  assertDistinct(calls); assertNoRaw(result);
});
await test('C8 [3.6] schema 제거 후 비정상 출력 → BYOK 는 원문만 전달, 소비자 엄격 검증기가 거부(HOLD)', async () => {
  const invalid = await runByok(M36, [err400(MSG_SCHEMA), success('설명만 있고 JSON 이 아닙니다.')]);
  assert.equal(invalid.calls.length, 2); assert.equal(invalid.result.ok, true);
  assert.equal(analyze._test.usableResult(invalid.result, 'simple', false, {}), null);
  assert.equal(upgrade._test.parseJsonLoose(invalid.result.text), null);
  assertNoRaw(invalid.result);
});
await test('C9 [3.6] 429/503 기존 일시 오류 동작 보존 — 함수 내부 400 정책 재시도 0, 상태·kind 그대로', async () => {
  const r429 = await runByok(M36, [statusErr(429)]);
  assert.equal(r429.calls.length, 1); assert.equal(r429.result.status, 429); assert.equal(r429.result.kind, 'quota'); assert.equal(r429.result.reason, 'provider_http_error'); assertNoRaw(r429.result);
  const r503 = await runByok(M36, [statusErr(503)]);
  assert.equal(r503.calls.length, 1); assert.equal(r503.result.status, 503); assert.equal(r503.result.kind, 'error'); assert.equal(r503.result.reason, 'provider_http_error'); assertNoRaw(r503.result);
});
await test('C10 BYOK 계약 보존 — 키는 x-goog-api-key 헤더로만, 자동 폴백 기본 꺼짐, 다른 공급자 호출 0', async () => {
  const { calls, result } = await runByok(M36, [err400(MSG_GENERIC), OK_ANALYZE()]);
  assert.equal(calls.length, 1, '일반 400 이후 다른 공급자/서버 키로 자동 전환하면 안 된다');
  assert.ok(calls.every((c) => /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.6-flash:generateContent$/.test(c.url)), '승인된 Gemini 엔드포인트만 호출해야 한다');
  assert.equal(calls[0].headers['x-goog-api-key'], SYNTH_KEY);
  assert.ok(!calls[0].url.includes(SYNTH_KEY) && !calls[0].bodyText.includes(SYNTH_KEY), '키가 URL/본문에 들어가면 안 된다');
  const parsed = byok.readUserKey({ userKey: { provider: 'gemini', apiKey: SYNTH_KEY } });
  assert.equal(parsed.fallbackToServer, false, 'BYOK 자동 폴백 기본값은 꺼짐이어야 한다');
  assert.ok(result && result.ok === false);
  assertNoRaw(result);
});

/* ================================================================ D. hse-agent geminiCall ================================================================ */
section('D. api/hse-agent.js geminiCall — 4개 모듈 중 4 (thinking 옵션만 · schema 없음)');

for (const model of [M36, MLITE]) {
  await test('D1 [' + model + '] 일반/malformed 400 → 1회만 전송(재시도 0), raw 오류 비노출', async () => {
    const { calls, result } = await runAgent(model, [err400(MSG_GENERIC)]);
    assert.equal(calls.length, 1);
    assert.equal(result.ok, false); assert.equal(result.status, 400); assert.equal(result.reason, 'provider_http_error');
    assertDistinct(calls); assertNoRaw(result);
  });
  await test('D2 [' + model + '] 상세 없는 plain 400 → 1회만 전송', async () => {
    const { calls, result } = await runAgent(model, [{ status: 400, text: 'Bad Request' }]);
    assert.equal(calls.length, 1); assert.equal(result.ok, false);
  });
  await test('D3 [' + model + '] 모호한 400(무관한 unknown field) → 1회만 전송', async () => {
    const { calls, result } = await runAgent(model, [err400(MSG_AMBIGUOUS)]);
    assert.equal(calls.length, 1); assert.equal(result.ok, false);
  });
  await test('D4 [' + model + '] 명시적 thinking 미지원 400 → 3.6은 제거 후 1회 재시도 성공 / Lite는 동일 재전송 0', async () => {
    if (model === M36) {
      const { calls, result } = await runAgent(model, [err400(MSG_THINKING), OK_AGENT()]);
      assert.equal(calls.length, 2); assert.equal(result.ok, true);
      assert.ok(hasThinking(cfgOf(calls[0])) && !hasThinking(cfgOf(calls[1])));
      assertDistinct(calls); assertNoRaw(result);
    } else {
      const { calls, result } = await runAgent(model, [err400(MSG_THINKING)]);
      assert.equal(calls.length, 1); assert.equal(result.ok, false);
      assert.ok(!hasThinking(cfgOf(calls[0])));
    }
  });
  await test('D5 [' + model + '] schema 미지원 명시 400(옵션 자체가 없음) → 변경 불가 · 1회만 전송', async () => {
    const { calls, result } = await runAgent(model, [err400(MSG_SCHEMA)]);
    assert.equal(calls.length, 1); assert.equal(result.ok, false);
    assert.ok(!hasSchema(cfgOf(calls[0])));
  });
  await test('D6 [' + model + '] 둘 다 명시 400 → 3.6은 thinking 제거 1회 뒤 성공(2회) / Lite는 변경 옵션 없어 1회', async () => {
    if (model === M36) {
      const { calls, result } = await runAgent(model, [err400(MSG_BOTH), OK_AGENT()]);
      assert.equal(calls.length, 2); assert.equal(result.ok, true);
      assert.ok(hasThinking(cfgOf(calls[0])) && !hasThinking(cfgOf(calls[1])));
      assertDistinct(calls); assertNoRaw(result);
    } else {
      const { calls, result } = await runAgent(model, [err400(MSG_BOTH)]);
      assert.equal(calls.length, 1); assert.equal(result.ok, false);
      assert.ok(!hasThinking(cfgOf(calls[0])) && !hasSchema(cfgOf(calls[0])));
    }
  });
  await test('D7 [' + model + '] 명시적 thinking 후 두 번째 일반 400 → 3.6은 1회 변경 재시도 뒤 중단(2회)', async () => {
    if (model === M36) {
      const { calls, result } = await runAgent(model, [err400(MSG_THINKING), err400(MSG_GENERIC), OK_AGENT()]);
      assert.equal(calls.length, 2); assert.equal(result.ok, false); assert.equal(result.status, 400);
      assert.ok(hasThinking(cfgOf(calls[0])) && !hasThinking(cfgOf(calls[1])));
      assertDistinct(calls); assertNoRaw(result);
    } else {
      const { calls, result } = await runAgent(model, [err400(MSG_THINKING)]);
      assert.equal(calls.length, 1); assert.equal(result.ok, false);
    }
  });
}
await test('D8 [3.6] 중첩 fieldViolations 의 thinkingConfig 명시 → 제거 후 1회 재시도 성공', async () => {
  const r400 = err400Detail('generationConfig.thinkingConfig', 'Unknown field. ' + RAW_MARKER);
  const { calls, result } = await runAgent(M36, [r400, OK_AGENT()]);
  assert.equal(calls.length, 2); assert.equal(result.ok, true);
  assert.ok(hasThinking(cfgOf(calls[0])) && !hasThinking(cfgOf(calls[1])));
  assertDistinct(calls); assertNoRaw(result);
});
await test('D9 [3.6] 429/503 기존 일시 오류 동작 보존 — 함수 내부 400 정책 재시도 0, 상태 그대로', async () => {
  const r429 = await runAgent(M36, [statusErr(429)]);
  assert.equal(r429.calls.length, 1); assert.equal(r429.result.status, 429); assert.equal(r429.result.reason, 'provider_http_error'); assertNoRaw(r429.result);
  const r503 = await runAgent(M36, [statusErr(503)]);
  assert.equal(r503.calls.length, 1); assert.equal(r503.result.status, 503); assert.equal(r503.result.reason, 'provider_http_error'); assertNoRaw(r503.result);
});

/* ================================================================ E. R2 릴리 오탐 홀드아웃 모듈 실검증 ================================================================ */
section('E. R2 릴리 오탐 홀드아웃 4건 — 4개 모듈이 재시도하지 않고 옵션을 유지하는지');

await test('E1 [릴리 홀드아웃 1] MIME 오류 400 → analyze 1회만 전송, schema 유지·strict 파서/HOLD 그대로', async () => {
  const { calls, result } = await runAnalyze(M36, [err400(HOLD1), OK_ANALYZE()]);
  assert.equal(calls.length, 1); assert.equal(result.ok, false); assert.equal(result.status, 400);
  assert.ok(hasSchema(cfgOf(calls[0])) && hasThinking(cfgOf(calls[0])));
  assertDistinct(calls); assertNoRaw(result);
  const up = await runUpgrade(M36, [err400(HOLD1), OK_UPGRADE()]);
  assert.equal(up.calls.length, 1); assert.ok(hasSchema(cfgOf(up.calls[0])));
});
await test('E2 [릴리 홀드아웃 2] caption 언급 400 → analyze·agent 1회만 전송, thinking 유지', async () => {
  const a = await runAnalyze(M36, [err400(HOLD2), OK_ANALYZE()]);
  assert.equal(a.calls.length, 1); assert.equal(a.result.ok, false);
  assert.ok(hasThinking(cfgOf(a.calls[0])) && hasSchema(cfgOf(a.calls[0]))); assertNoRaw(a.result);
  const g = await runAgent(M36, [err400(HOLD2), OK_AGENT()]);
  assert.equal(g.calls.length, 1); assert.equal(g.result.ok, false);
  assert.ok(hasThinking(cfgOf(g.calls[0]))); assertNoRaw(g.result);
});
await test('E3 [릴리 홀드아웃 3] 별도 fieldViolations 400 → analyze·byok 1회만 전송', async () => {
  const a = await runAnalyze(M36, [HOLD3, OK_ANALYZE()]);
  assert.equal(a.calls.length, 1); assert.equal(a.result.ok, false);
  assert.ok(hasSchema(cfgOf(a.calls[0])) && hasThinking(cfgOf(a.calls[0]))); assertNoRaw(a.result);
  const b = await runByok(M36, [HOLD3, OK_ANALYZE()]);
  assert.equal(b.calls.length, 1); assert.equal(b.result.ok, false);
  assert.ok(hasSchema(cfgOf(b.calls[0]))); assertNoRaw(b.result);
});
await test('E4 [릴리 홀드아웃 4] "responseSchema supported; unsupported media format" 400 → analyze 1회만 전송, schema 유지', async () => {
  const a = await runAnalyze(M36, [err400(HOLD4), OK_ANALYZE()]);
  assert.equal(a.calls.length, 1); assert.equal(a.result.ok, false);
  assert.ok(hasSchema(cfgOf(a.calls[0])) && hasThinking(cfgOf(a.calls[0]))); assertDistinct(a.calls); assertNoRaw(a.result);
});

/* ================================================================ F. R3 릴리 신규 오탐 5건 모듈 실검증 ================================================================ */
section('F. R3 릴리 신규 오탐 5건 — 4개 모듈이 재시도하지 않고 옵션을 유지하는지 + 공식 양성 재시도');

const R3_1 = 'Unknown name \'contents[0].parts[0].responseSchema\': Cannot find field.';
const R3_2 = 'contents[0].parts[0].thinkingConfig is unsupported';
const R3_3 = 'The quoted user message was \'responseSchema is not supported\'';
const R3_4 = 'Invalid request: \'unsupported responseSchema\' is user input';
const R3_5 = err400Violations([{ field: 'generationConfig.responseSchema', description: 'unsupported image format' }]);

await test('F1 [R3-1/3] analyze·upgrade — contents 경로·인용 문구 400 → 1회만 전송, schema·thinking 유지', async () => {
  for (const msg of [R3_1, R3_3]) {
    const a = await runAnalyze(M36, [err400(msg), OK_ANALYZE()]);
    assert.equal(a.calls.length, 1); assert.equal(a.result.ok, false);
    assert.ok(hasSchema(cfgOf(a.calls[0])) && hasThinking(cfgOf(a.calls[0]))); assertNoRaw(a.result);
    const u = await runUpgrade(M36, [err400(msg), OK_UPGRADE()]);
    assert.equal(u.calls.length, 1); assert.equal(u.result.ok, false);
    assert.ok(hasSchema(cfgOf(u.calls[0])) && hasThinking(cfgOf(u.calls[0]))); assertNoRaw(u.result);
  }
});
await test('F2 [R3-2/4] agent·byok — unsupported 경로·Invalid request 문구 400 → 1회만 전송, 옵션 유지', async () => {
  const g = await runAgent(M36, [err400(R3_2), OK_AGENT()]);
  assert.equal(g.calls.length, 1); assert.equal(g.result.ok, false);
  assert.ok(hasThinking(cfgOf(g.calls[0]))); assertNoRaw(g.result);
  const b = await runByok(M36, [err400(R3_4), OK_ANALYZE()]);
  assert.equal(b.calls.length, 1); assert.equal(b.result.ok, false);
  assert.ok(hasSchema(cfgOf(b.calls[0])) && hasThinking(cfgOf(b.calls[0]))); assertNoRaw(b.result);
});
await test('F3 [R3-5] fieldViolation description \'unsupported image format\' → analyze·byok·upgrade 1회만 전송', async () => {
  const a = await runAnalyze(M36, [R3_5, OK_ANALYZE()]);
  assert.equal(a.calls.length, 1); assert.equal(a.result.ok, false);
  assert.ok(hasSchema(cfgOf(a.calls[0])) && hasThinking(cfgOf(a.calls[0]))); assertNoRaw(a.result);
  const b = await runByok(M36, [R3_5, OK_ANALYZE()]);
  assert.equal(b.calls.length, 1); assert.equal(b.result.ok, false);
  assert.ok(hasSchema(cfgOf(b.calls[0]))); assertNoRaw(b.result);
  const u = await runUpgrade(M36, [R3_5, OK_UPGRADE()]);
  assert.equal(u.calls.length, 1); assert.equal(u.result.ok, false);
  assert.ok(hasSchema(cfgOf(u.calls[0]))); assertNoRaw(u.result);
});
await test('F4 [R3 양성] 공식 Unknown name(snake) 400 → analyze 1회 재시도 성공 · byte-identical 0', async () => {
  const msg = 'Unknown name "response_schema" at \'generation_config\': Cannot find field. ' + RAW_MARKER;
  const { calls, result } = await runAnalyze(M36, [err400(msg), OK_ANALYZE()]);
  assert.equal(calls.length, 2); assert.equal(result.ok, true);
  assert.ok(hasSchema(cfgOf(calls[0])) && !hasSchema(cfgOf(calls[1])) && hasThinking(cfgOf(calls[1])));
  assertDistinct(calls); assertNoRaw(result);
});

/* ================================================================ G. R4 릴리 잔여 2건 모듈 실검증 ================================================================ */
section('G. R4 릴리 잔여 2건 — ErrorInfo.metadata·따옴표 구분자 400 → 4개 모듈 재시도 0·옵션 유지');

const R4_META_ERR = () => ({ status: 400, json: err400ErrorInfo({ input: R4_META_MSG }) });
const R4_QUOTE_ERR = () => err400(R4_QUOTE_MSG);

await test('G1 [R4-1] ErrorInfo.metadata 오탐 400 → analyze·upgrade·byok·agent 모두 1회만 전송, 옵션 유지', async () => {
  const a = await runAnalyze(M36, [R4_META_ERR(), OK_ANALYZE()]);
  assert.equal(a.calls.length, 1); assert.equal(a.result.ok, false);
  assert.ok(hasSchema(cfgOf(a.calls[0])) && hasThinking(cfgOf(a.calls[0]))); assertNoRaw(a.result);
  const u = await runUpgrade(M36, [R4_META_ERR(), OK_UPGRADE()]);
  assert.equal(u.calls.length, 1); assert.equal(u.result.ok, false);
  assert.ok(hasSchema(cfgOf(u.calls[0])) && hasThinking(cfgOf(u.calls[0]))); assertNoRaw(u.result);
  const b = await runByok(M36, [R4_META_ERR(), OK_ANALYZE()]);
  assert.equal(b.calls.length, 1); assert.equal(b.result.ok, false);
  assert.ok(hasSchema(cfgOf(b.calls[0])) && hasThinking(cfgOf(b.calls[0]))); assertNoRaw(b.result);
  const g = await runAgent(M36, [R4_META_ERR(), OK_AGENT()]);
  assert.equal(g.calls.length, 1); assert.equal(g.result.ok, false);
  assert.ok(hasThinking(cfgOf(g.calls[0]))); assertNoRaw(g.result);
});
await test('G2 [R4-2] 따옴표 안 구분자 400 → analyze·upgrade·byok·agent 모두 1회만 전송, 옵션 유지', async () => {
  const a = await runAnalyze(M36, [R4_QUOTE_ERR(), OK_ANALYZE()]);
  assert.equal(a.calls.length, 1); assert.equal(a.result.ok, false);
  assert.ok(hasSchema(cfgOf(a.calls[0])) && hasThinking(cfgOf(a.calls[0]))); assertNoRaw(a.result);
  const u = await runUpgrade(M36, [R4_QUOTE_ERR(), OK_UPGRADE()]);
  assert.equal(u.calls.length, 1); assert.equal(u.result.ok, false);
  assert.ok(hasSchema(cfgOf(u.calls[0])) && hasThinking(cfgOf(u.calls[0]))); assertNoRaw(u.result);
  const b = await runByok(M36, [R4_QUOTE_ERR(), OK_ANALYZE()]);
  assert.equal(b.calls.length, 1); assert.equal(b.result.ok, false);
  assert.ok(hasSchema(cfgOf(b.calls[0])) && hasThinking(cfgOf(b.calls[0]))); assertNoRaw(b.result);
  const g = await runAgent(M36, [R4_QUOTE_ERR(), OK_AGENT()]);
  assert.equal(g.calls.length, 1); assert.equal(g.result.ok, false);
  assert.ok(hasThinking(cfgOf(g.calls[0]))); assertNoRaw(g.result);
});

console.log('\n' + (failed ? 'FAILED ' + failed + ' / PASSED ' + passed : 'ALL PASSED ' + passed));
if (failed) console.log('실패 목록: ' + failures.join(' | '));
process.exit(failed ? 1 : 0);
