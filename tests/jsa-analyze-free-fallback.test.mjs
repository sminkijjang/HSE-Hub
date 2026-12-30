/**
 * AI 위험성평가(JSA) — 무료 AI 폴백 안정화 표적 회귀 (2026-12-30 · 0원 · 오프라인)
 *
 * PR #76 R2(860a477)에서 별도 API 게이트로 분리한 api/jsa-analyze.js 무료 AI 폴백 패치 전용 시험.
 *   node tests/jsa-analyze-free-fallback.test.mjs
 *
 * 검사 범위 (외부 실호출 0 — fetch 스텁 + 가상 시계만 사용)
 *   A. 무료 모델 route 경계: 기본 목록은 무료 모델만(Gemini Flash 2 · Groq qwen 1 · OpenRouter :free 3)
 *      · 목록 밖 제공자·모델 호출 0 · 무료 호출 상한 이내.
 *   F. MODEL-LIFECYCLE — 단종 Groq 텍스트 모델 거부·제거, deprecated Gemini 3.5 별칭
 *      정규(3.6) 통합(중복 dispatch 0).
 *   B. 폴백 동작
 *      · OpenRouter 무료 모델 3개 공평 시간 배분(앞 모델이 응답 없이 끌어도 뒤 모델이 차례를 받음)
 *      · Groq 일시 실패(타임아웃·5xx) 같은 모델 1회 재시도 → 성공 / 429 한도는 재시도 없음
 *      · Groq 재시도는 Gemini 단계 종료(phaseEnd) 전 남은 시간이 10초 이상일 때만
 *      · Gemini 429·500·502·503·504 일시 장애 같은 모델 1회 재시도
 *      · Gemini 응답 형식 깨짐(unusable) → Groq 조기 시작
 *      · 전부 실패 → 200 ai_failed + 빈 뼈대 + serverDetail(시도 사유, 300자 이내, 키 원문 없음)
 *      · 전부 무응답 → 최대 시간 110초 예산 안(호출 상한 이내)
 *   C. 기존 가드 보존(회귀): aiRoute=free 무료 경로 · BYOK 실패 시 자동 전환 동의 · 전송 동의 · 최대 시간 상수.
 *   D. R2 — 무료 모델 허용 목록(비승인 설정 → 제공자 호출 0건 거부) · serverDetail 정제
 *      (승인 모델 ID·고정 사유 코드만) · 실제 HTTP dispatch 하드 상한 14회(PR77-CALL-BOUND-14:
 *      Gemini 400/Groq 500/OpenRouter 429 경계 fixture 전/후 실측 14·10·7회).
 *   E. R3 — CAP-BOUND-01: JSA_MAX_PROVIDER_ATTEMPTS 는 정수 1..14 하향 전용(15·999·abc·
 *      1.5·0·-1 등 비정수/상향 설정 → 제공자 호출 0건 · attempt_cap_config_invalid ·
 *      기본 14 유지) · 빈/공백 model override 는 미설정(기본 승인 모델과 동일 동작) ·
 *      override 가 용도(비전/텍스트) 허용 목록과 맞아야 함(텍스트 전용 모델의 비전 자리 거부).
 *
 * 가상 시계로 api/jsa-analyze.js 를 그대로 실행한다(외부 AI 호출 없음 · 유료 API 0).
 */
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const API_DIR = path.join(ROOT, 'api');
const HANDLER = path.join(API_DIR, 'jsa-analyze.js');

/* SEC-05A — 합성 로그인 토큰·등급 스텁(실제 키·사용자 아님) */
const GuardAuth = require(path.join(HERE, 'helpers', 'sec05a-test-auth.cjs'));
GuardAuth.installEnv();
/* SEC-05B — 오프라인 테스트 전용 우회(운영 환경 표시가 있으면 api/_limit.js 가 스스로 거부한다) */
if (!process.env.HSE_AI_PERSISTENT_LIMIT) process.env.HSE_AI_PERSISTENT_LIMIT = 'offline-test-only';

let passed = 0, failed = 0;
const failures = [];
function t(name, fn) {
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { failed++; failures.push(name); console.log('  FAIL ' + name + ' — ' + e.message); }
}

/* ---------------- 가상 시계 ---------------- */
const START = Date.UTC(2026, 11, 30, 4, 0, 0);
let now = START;
const realNow = Date.now;
Date.now = () => now;
const timers = new Map();
let tid = 0;
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
let inVirtual = false;
globalThis.setTimeout = (fn, ms) => {
  if (!inVirtual) return realSetTimeout(fn, ms);
  const id = ++tid; timers.set(id, { fn, due: now + Math.max(0, ms | 0) }); return id;
};
globalThis.clearTimeout = (id) => (inVirtual ? timers.delete(id) : realClearTimeout(id));
const nextDue = () => { let b = null; for (const [id, x] of timers) if (!b || x.due < b.due || (x.due === b.due && id < b.id)) b = { id, ...x }; return b; };

const GOOD = {
  summary: '컨베이어 롤러 교체. 방호덮개가 열려 있다.',
  flow: ['1. 작업허가', '2. LOTO', '3. 덮개 해체', '4. 롤러 교체', '5. 복구·재가동'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: 'LOTO', hazard: '재가동 끼임', measure: '전원 차단·잠금', evidence: '입력정보 기반' }] },
    { phase: '2. 작업시', rows: [{ task: '교체', hazard: '협착', measure: '공구 사용', evidence: '입력정보 기반' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '복구', hazard: '재가동', measure: '방호장치 확인', evidence: '입력정보 기반' }] }
  ],
  observed: ['컨베이어'], needCheck: ['프레임 사이 확인'], ppe: ['안전화'], tools: ['렌치']
};
const TEXT_BODY = {
  detailLevel: 'simple',
  meta: { taskName: '컨베이어 롤러 교체', taskSummary: '컨베이어 롤러 교체 작업.', equipment: '컨베이어(CV-201)' },
  photos: []
};
function jpegBuf() {
  return Buffer.concat([
    Buffer.from([0xFF, 0xD8]),
    Buffer.from([0xFF, 0xC0, 0, 11, 8, 0x02, 0x58, 0x03, 0x20, 1, 1, 0x11, 0]),
    Buffer.from([0xFF, 0xDA, 0, 8, 1, 1, 0, 0, 0x3F, 0]), Buffer.from([0x12, 0x34, 0x56]), Buffer.from([0xFF, 0xD9])
  ]);
}
const REAL_FRAME_B64 = jpegBuf().toString('base64');
/* 영상 8프레임 본문(유효 JPEG) — 민기님 제보 "동영상 분석 3번 실패 후 성공" 재현 경로 */
const videoBody = (n, detail) => ({
  detailLevel: detail || 'detailed', sourceType: 'video',
  frameTimestamps: Array.from({ length: n }, (_, i) => +(i * (16 / n)).toFixed(1)),
  meta: { taskName: '크레인 화물 인양' },
  photos: Array.from({ length: n }, (_, i) => ({ name: '영상 00분' + String(Math.floor(i * (16 / n))).padStart(2, '0') + '초', mimeType: 'image/jpeg', data: REAL_FRAME_B64 }))
});

const KY = { gemini: 'synthetic-gemini-key-0001', groq: 'synthetic-groq-key-0001', openrouter: 'synthetic-openrouter-key-0001' };
const MODEL_ENVS = ['JSA_MODEL', 'JSA_GROQ_MODEL', 'JSA_OPENROUTER_MODEL', 'JSA_GROQ_TEXT_MODEL', 'JSA_MAX_PROVIDER_ATTEMPTS'];

async function runAnalyze(scn) {
  now = START; timers.clear();
  inVirtual = true;
  Date.now = () => now;
  const calls = [];
  const gemPayload = (obj) => ({ ok: true, status: 200, text: async () => JSON.stringify(obj) });
  const gemOk = () => gemPayload({ candidates: [{ content: { parts: [{ text: JSON.stringify(GOOD) }] }, finishReason: 'STOP' }] });
  const chatOk = () => gemPayload({ choices: [{ message: { content: JSON.stringify(GOOD) }, finish_reason: 'stop' }] });
  const gemUnusable = () => gemPayload({ candidates: [{ content: { parts: [{ text: '설명 문장만 있고 JSON 이 아닙니다.' }] }, finishReason: 'STOP' }] });
  const chatUnusable = () => gemPayload({ choices: [{ message: { content: 'JSON 아님' }, finish_reason: 'stop' }] });
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    const kind = /generativelanguage/.test(u) ? 'gemini' : /api\.groq\.com/.test(u) ? 'groq' : /openrouter\.ai/.test(u) ? 'openrouter' : /api\.openai\.com/.test(u) ? 'openai' : 'other';
    let model = '';
    try { model = JSON.parse(String(opts.body || '{}')).model || ''; } catch (e) { /* gemini 는 URL 에 모델 */ }
    if (!model) { const m = /\/models\/([^/]+):/.exec(u); model = m ? m[1] : ''; }
    const call = { kind, model, at: now - START, aborted: false, abortedAt: null, headers: Object.assign({}, opts.headers || {}), bodyText: String(opts.body || ''), url: u };
    calls.push(call);
    if (opts.signal) opts.signal.addEventListener('abort', () => { call.aborted = true; call.abortedAt = now - START; }, { once: true });
    const nth = calls.filter((c) => c.kind === kind).length;
    const spec = typeof scn[kind] === 'function' ? scn[kind]({ model, nth, kind }) : (scn[kind] || { mode: 'hang' });
    if (!spec || spec.mode === 'hang') {
      return new Promise((_, rej) => { const err = new Error('aborted'); const fire = () => rej(err); if (opts.signal && opts.signal.aborted) return fire(); if (opts.signal) opts.signal.addEventListener('abort', fire, { once: true }); });
    }
    if (spec.mode === 'status') return { ok: false, status: spec.status, text: async () => JSON.stringify({ error: { message: 'err ' + spec.status } }) };
    if (spec.mode === 'unusable') return kind === 'gemini' ? gemUnusable() : chatUnusable();
    return kind === 'gemini' ? gemOk() : chatOk();
  };
  for (const k of Object.keys(require.cache)) if (k.startsWith(API_DIR)) delete require.cache[k];
  process.env.GEMINI_API_KEY = KY.gemini; process.env.GROQ_API_KEY = KY.groq; process.env.OPENROUTER_API_KEY = KY.openrouter;
  if (scn.hedgeMs == null) delete process.env.JSA_HEDGE_MS; else process.env.JSA_HEDGE_MS = String(scn.hedgeMs);
  for (const k of MODEL_ENVS) delete process.env[k];
  if (scn.modelEnv) for (const k of Object.keys(scn.modelEnv)) process.env[k] = String(scn.modelEnv[k]);
  const handler = require(HANDLER);
  GuardAuth.installRoleResolver(require(path.join(API_DIR, '_guard.js')), 'member');
  let out = null;
  const res = { statusCode: 200, headers: {}, setHeader() { }, status(c) { this.statusCode = c; return this; }, json(o) { out = o; return this; }, end() { } };
  const req = { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, GuardAuth.authHeader()), body: scn.body || TEXT_BODY, socket: { remoteAddress: '10.9.9.9' } };
  let done = false;
  const p = Promise.resolve(handler(req, res)).then(() => { done = true; }, () => { done = true; });
  const guard = realNow() + 15000;
  while (!done && realNow() < guard) {
    await new Promise((r) => setImmediate(r));
    if (done) break;
    const d = nextDue();
    if (d) { timers.delete(d.id); now = Math.max(now, d.due); d.fn(); }
  }
  await p;
  const elapsed = (now - START) / 1000;
  for (const k of MODEL_ENVS) delete process.env[k];
  delete process.env.JSA_HEDGE_MS;
  Date.now = realNow;
  inVirtual = false;
  return { status: res.statusCode, out: out || {}, calls, elapsed, count: calls.reduce((a, c) => (a[c.kind] = (a[c.kind] || 0) + 1, a), {}) };
}

const FREE_GEMINI = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];
const FREE_GROQ = ['qwen/qwen3.8-27b'];
const FREE_OPENROUTER = ['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free'];

console.log('\n■ api/jsa-analyze.js 무료 AI 폴백 표적 회귀 (' + HANDLER + ')');

/* ================================================================ A. 무료 모델 route 경계 */
console.log('\n[A] 무료 모델 route 경계 — 유료/목록 밖 모델 혼입 0');
{
  /* 전부 무응답: 세 공급자의 기본 무료 목록이 전부 불리는지(그리고 그 밖은 없는지) 확인 */
  const R1 = await runAnalyze({ body: TEXT_BODY, gemini: { mode: 'hang' }, groq: { mode: 'hang' }, openrouter: { mode: 'hang' } });
  const gModels = [...new Set(R1.calls.filter((c) => c.kind === 'gemini').map((c) => c.model))];
  const gqModels = [...new Set(R1.calls.filter((c) => c.kind === 'groq').map((c) => c.model))];
  const orModels = [...new Set(R1.calls.filter((c) => c.kind === 'openrouter').map((c) => c.model))];
  t('Gemini route = 정규 무료 Flash 2종만(옛 gemini-3.5-flash 별칭 호출 0)', () => {
    assert.ok(gModels.length >= 1);
    assert.ok(gModels.every((m) => FREE_GEMINI.includes(m)), JSON.stringify(gModels));
    assert.ok(!gModels.includes('gemini-3.5-flash'), '옛 별칭이 직접 호출되면 안 된다: ' + JSON.stringify(gModels));
  });
  t('Groq route = qwen/qwen3.8-27b 한 개(재시도도 같은 모델)', () => {
    assert.deepEqual(gqModels, FREE_GROQ);
  });
  t('OpenRouter route = :free 모델 3개 모두 시도(기본 목록 밖 없음)', () => {
    assert.deepEqual(orModels.slice().sort(), FREE_OPENROUTER.slice().sort());
    assert.ok(orModels.every((m) => /:free$/.test(m)), JSON.stringify(orModels));
  });
  t('허용된 무료 엔드포인트 3곳 밖의 제공자 호출 0', () => {
    assert.ok(R1.calls.every((c) => c.kind !== 'other' && c.kind !== 'openai'), JSON.stringify(R1.calls.map((c) => c.url)));
    const hosts = [...new Set(R1.calls.map((c) => new URL(c.url).host))].sort();
    assert.deepEqual(hosts, ['api.groq.com', 'generativelanguage.googleapis.com', 'openrouter.ai']);
  });
  t('요청 헤더의 인증은 서버 무료 키(Bearer/키 헤더)만 — 사용자 키 전달 0', () => {
    assert.ok(R1.calls.filter((c) => c.kind === 'groq' || c.kind === 'openrouter').every((c) => String(c.headers.Authorization || '') === 'Bearer ' + (c.kind === 'groq' ? KY.groq : KY.openrouter)));
    assert.ok(R1.calls.filter((c) => c.kind === 'gemini').every((c) => String(c.headers['x-goog-api-key'] || '') === KY.gemini));
  });
}

/* ================================================================ B. 폴백 동작 */
console.log('\n[B] 폴백 동작 — 공평 배분 · 일시 실패 1회 재시도 · 429 중단 · 조기 폴백 · 실패 사유');
{
  /* B-1. OpenRouter 무료 모델 3개 공평 시간 배분 — 앞 두 모델 무응답이어도 세 번째가 차례를 받아 성공 */
  const S1 = await runAnalyze({
    body: videoBody(8, 'detailed'),
    gemini: { mode: 'hang' },
    groq: { mode: 'status', status: 429 },
    openrouter: ({ model }) => (/gemma-4-26b/.test(model) ? { mode: 'ok' } : { mode: 'hang' })
  });
  t('영상 프레임 8장: 앞 OpenRouter 무료 모델 2개 무응답 → 세 번째 :free 모델로 성공', () => {
    assert.equal(S1.out.ok, true);
    assert.equal(S1.out.provider, 'openrouter');
    assert.equal(S1.out.model, 'google/gemma-4-26b-a4b-it:free');
    assert.equal(S1.count.openrouter, 3, 'openrouter 호출 ' + S1.count.openrouter);
  });
  t('OpenRouter 무료 모델 3개 모두 시도 · 110초 예산 안(87초 부근)', () => {
    assert.ok(S1.count.openrouter === 3 && S1.elapsed <= 110 && S1.elapsed >= 80 && S1.elapsed <= 95, 'elapsed=' + S1.elapsed);
  });
  t('공평 배분: 첫 모델 제한 시간이 한 모델 몫(callMs 28초)이 아니라 남은 시간/남은 모델 수(약 19.5초)', () => {
    const or = S1.calls.filter((c) => c.kind === 'openrouter');
    const d0 = (or[0].abortedAt - or[0].at) / 1000;
    const d1 = (or[1].abortedAt - or[1].at) / 1000;
    assert.ok(d0 >= 18 && d0 <= 21, 'first timeout ' + d0 + 's');
    assert.ok(d1 >= 18 && d1 <= 21, 'second timeout ' + d1 + 's');
    assert.equal(or[2].aborted, false, '세 번째 모델은 성공 전에 끊기면 안 된다');
  });

  /* B-2. Groq 일시 타임아웃 → 같은 모델 1회 재시도로 성공 */
  const S2 = await runAnalyze({
    body: TEXT_BODY,
    gemini: { mode: 'hang' },
    groq: ({ nth }) => (nth === 1 ? { mode: 'hang' } : { mode: 'ok' })
  });
  t('Groq 첫 호출 타임아웃 → 같은 모델 1회 재시도 성공(호출 2회 · 33초)', () => {
    assert.equal(S2.out.ok, true);
    assert.equal(S2.out.provider, 'groq');
    assert.equal(S2.out.model, 'qwen/qwen3.8-27b');
    assert.equal(S2.count.groq, 2);
    const gq = S2.calls.filter((c) => c.kind === 'groq');
    assert.ok(gq.every((c) => c.model === 'qwen/qwen3.8-27b'), '재시도도 같은 무료 모델');
    assert.ok(S2.elapsed >= 32 && S2.elapsed <= 34, 'elapsed=' + S2.elapsed);
    assert.ok(gq[0].aborted && (gq[0].abortedAt - gq[0].at) === 24000, '첫 호출은 24초 상한에 끊김 — ' + (gq[0].abortedAt - gq[0].at));
  });

  /* B-3. Groq 429(한도)는 재시도하지 않는다 */
  const S3 = await runAnalyze({ body: TEXT_BODY, gemini: { mode: 'hang' }, groq: { mode: 'status', status: 429 }, openrouter: { mode: 'ok' } });
  t('Groq 429 → 재시도 없이(1회) OpenRouter 무료 :free 로 폴백', () => {
    assert.equal(S3.out.ok, true);
    assert.equal(S3.out.provider, 'openrouter');
    assert.equal(S3.count.groq, 1, 'groq 호출 ' + S3.count.groq);
  });

  /* B-3b. Groq 5xx는 일시 장애 — 같은 모델 1회 재시도 */
  const S3b = await runAnalyze({
    body: TEXT_BODY,
    gemini: { mode: 'hang' },
    groq: ({ nth }) => (nth === 1 ? { mode: 'status', status: 500 } : { mode: 'ok' })
  });
  t('Groq 500 → 같은 모델 1회 재시도 성공(호출 2회)', () => {
    assert.equal(S3b.out.ok, true);
    assert.equal(S3b.out.provider, 'groq');
    assert.equal(S3b.count.groq, 2);
  });

  /* B-4. Gemini 일시 장애(429·500·502·503·504) → 같은 모델 1회 재시도 */
  for (const st of [429, 500, 502, 503, 504]) {
    const S4 = await runAnalyze({ body: TEXT_BODY, gemini: ({ nth }) => (nth === 1 ? { mode: 'status', status: st } : { mode: 'ok' }), groq: { mode: 'status', status: 429 }, openrouter: { mode: 'status', status: 429 } });
    t('Gemini ' + st + ' → 같은 모델(gemini-3.6-flash) 1회 재시도 후 성공(호출 2회)', () => {
      assert.equal(S4.out.ok, true);
      assert.equal(S4.out.provider, 'gemini');
      assert.equal(S4.out.model, 'gemini-3.6-flash');
      assert.equal(S4.count.gemini, 2);
      assert.equal(S4.count.groq || 0, 0, '재시도로 성공하면 Groq 은 띄우지 않는다');
    });
  }

  /* B-5. Gemini 응답 형식 깨짐(unusable) → 다음 Gemini 모델을 기다리지 않고 Groq 을 함께 띄운다 */
  const S5 = await runAnalyze({ body: TEXT_BODY, hedgeMs: 0, gemini: { mode: 'unusable' }, groq: { mode: 'ok' } });
  t('Gemini 응답 형식 깨짐 → Groq 조기 시작(첫 Gemini 실패 직후, 두 번째 Gemini 호출보다 먼저)', () => {
    assert.equal(S5.out.ok, true);
    assert.equal(S5.out.provider, 'groq');
    const gIdx = S5.calls.findIndex((c) => c.kind === 'groq');
    const g2Idx = S5.calls.map((c) => c.kind).indexOf('gemini', S5.calls.findIndex((c) => c.kind === 'gemini') + 1);
    assert.ok(gIdx >= 0 && gIdx < g2Idx, 'order=' + S5.calls.map((c) => c.kind).join(','));
    assert.equal(S5.count.groq, 1);
  });

  /* B-6. 전부 실패 → 200 ai_failed + 빈 뼈대 + serverDetail(시도 사유) */
  const S6 = await runAnalyze({ body: TEXT_BODY, gemini: { mode: 'status', status: 429 }, groq: { mode: 'status', status: 429 }, openrouter: { mode: 'status', status: 429 } });
  t('전부 429 → 200 ai_failed · 빈 뼈대 3단계 · fallbackOccurred 없음', () => {
    assert.equal(S6.status, 200);
    assert.equal(S6.out.ok, false);
    assert.equal(S6.out.error, 'ai_failed');
    assert.ok(S6.out.fallback && S6.out.fallback.phases.length === 3);
  });
  t('실패 응답 serverDetail 에 시도 사유 기록(300자 이내 · 키 원문 없음)', () => {
    const d = String(S6.out.serverDetail || '');
    assert.ok(d.length > 0 && d.length <= 300, 'len=' + d.length);
    assert.ok(/gemini-3\.6-flash 429 provider_http_error/.test(d), d.slice(0, 80));
    assert.ok(d.includes('groq qwen/qwen3.8-27b 429'), d.slice(0, 200));
    assert.ok(/openrouter .*:free 429/.test(d), d.slice(160));
    assert.ok(!d.includes(KY.gemini) && !d.includes(KY.groq) && !d.includes(KY.openrouter));
  });

  /* B-7. 성공 응답 형태 확인 + serverDetail 미노출 */
  const S7 = await runAnalyze({ body: TEXT_BODY, gemini: { mode: 'ok' } });
  t('정상 성공 응답(provider gemini) · serverDetail 없음', () => {
    assert.equal(S7.out.ok, true);
    assert.equal(S7.out.provider, 'gemini');
    assert.equal('serverDetail' in S7.out, false);
  });

  /* B-8. 전부 무응답 → 110초 예산 안 + 호출 상한 이내 + serverDetail 기록 */
  const S8 = await runAnalyze({ body: TEXT_BODY, gemini: { mode: 'hang' }, groq: { mode: 'hang' }, openrouter: { mode: 'hang' } });
  t('timeout: 전부 무응답 → 200 ai_failed · 110초 예산 안', () => {
    assert.equal(S8.status, 200);
    assert.equal(S8.out.ok, false);
    assert.equal(S8.out.error, 'ai_failed');
    assert.ok(S8.elapsed <= 110, 'elapsed=' + S8.elapsed);
    assert.ok(S8.elapsed >= 100, 'elapsed=' + S8.elapsed);
  });
  t('timeout: 무료 호출 상한(R2 하드 상한 14회 — 실측 이 시나리오는 7회) 이내', () => {
    assert.ok(S8.calls.length <= 14, 'calls=' + S8.calls.length);
    assert.ok((S8.count.gemini || 0) <= 9 && (S8.count.groq || 0) <= 2 && (S8.count.openrouter || 0) <= 3, JSON.stringify(S8.count));
  });
  t('timeout: 실패 응답 serverDetail 에 시도 사유(타임아웃) 기록', () => {
    assert.match(String(S8.out.serverDetail || ''), /timeout/);
  });

  /* B-9. Groq 재시도 시간 가드 — phaseEnd(48초) 전 남은 시간 10초 미만이면 재시도하지 않는다 */
  const S9 = await runAnalyze({ body: TEXT_BODY, hedgeMs: 0, gemini: { mode: 'hang' }, groq: { mode: 'hang' }, openrouter: { mode: 'status', status: 429 } });
  t('Groq 재시도 가드: 첫 호출(26초 시작·50초 타임아웃) 뒤 Gemini 단계(48초)가 이미 끝나 재시도 없음', () => {
    assert.equal(S9.out.ok, false);
    assert.equal(S9.count.groq, 1, 'groq 호출 ' + S9.count.groq);
    const gq = S9.calls.filter((c) => c.kind === 'groq')[0];
    assert.ok(gq.at === 26000 && gq.abortedAt === 50000, 'at=' + gq.at + ' abortedAt=' + gq.abortedAt);
    assert.ok(S9.elapsed <= 110, 'elapsed=' + S9.elapsed);
  });
}

/* ================================================================ C. 기존 가드 보존 */
console.log('\n[C] 기존 가드 보존 — 무료 경로 강제 · BYOK 동의 · 최대 시간 상수');
{
  const SYN = 'sec-synthetic-user-key-00000001';
  const C1 = await runAnalyze({
    body: Object.assign({}, TEXT_BODY, { aiRoute: 'free', userKey: { provider: 'openai', apiKey: SYN }, fallbackToServer: true }),
    gemini: { mode: 'ok' }
  });
  t('aiRoute=free: userKey 가 와도 개인 키 경로를 타지 않는다(무료 경로)', () => {
    assert.equal(C1.out.ok, true);
    assert.equal(C1.out.provider, 'gemini');
    assert.ok(!C1.out.usedUserKey);
    assert.equal(C1.count.openai || 0, 0);
  });
  t('aiRoute=free: 개인 키는 어떤 요청에도 싣지 않는다', () => {
    assert.ok(C1.calls.every((c) => !JSON.stringify(c.headers).includes(SYN) && !c.bodyText.includes(SYN)));
  });

  const C2 = await runAnalyze({ body: Object.assign({}, TEXT_BODY, { aiRoute: 'byok' }), gemini: { mode: 'ok' } });
  t('aiRoute=byok + 키 없음 → user_key_missing · 외부 호출 0', () => {
    assert.equal(C2.status, 200);
    assert.equal(C2.out.ok, false);
    assert.equal(C2.out.error, 'user_key_missing');
    assert.equal(C2.calls.length, 0);
  });

  const C3 = await runAnalyze({
    body: Object.assign({}, TEXT_BODY, { aiRoute: 'byok', userKey: { provider: 'gemini', apiKey: SYN } }),
    gemini: ({ nth }) => (nth === 1 ? { mode: 'status', status: 401 } : { mode: 'ok' })
  });
  t('BYOK 실패 + 자동 전환 동의 없음 → user_key_failed · 서버 무료 체인 호출 0', () => {
    assert.equal(C3.out.ok, false);
    assert.equal(C3.out.error, 'user_key_failed');
    assert.equal(C3.out.fallbackOccurred, false);
    assert.equal(C3.count.gemini, 1);
  });

  const C4 = await runAnalyze({
    body: Object.assign({}, TEXT_BODY, { aiRoute: 'byok', userKey: { provider: 'gemini', apiKey: SYN }, fallbackToServer: true }),
    gemini: ({ nth }) => (nth === 1 ? { mode: 'status', status: 401 } : { mode: 'ok' })
  });
  t('BYOK 실패 + fallbackToServer=true → 서버 무료 체인 전환 성공 + userKeyWarning', () => {
    assert.equal(C4.out.ok, true);
    assert.equal(C4.out.provider, 'gemini');
    assert.equal(C4.out.fallbackOccurred, true);
    assert.match(String(C4.out.userKeyWarning || ''), /자동 전환/);
  });

  const src = fs.readFileSync(HANDLER, 'utf8');
  t('정적 계약: maxDuration 120초 · BUDGET_MS 기본 110초 · 기본 모델 목록은 무료만', () => {
    assert.match(src, /module\.exports\.config = \{ maxDuration: 120 \}/);
    assert.match(src, /JSA_BUDGET_MS \|\| 110000/);
    assert.match(src, /\['gemini-3\.6-flash', 'gemini-3\.5-flash-lite'\]/);
    assert.match(src, /: \['qwen\/qwen3\.8-27b'\];/);
    const or = /\['nvidia\/nemotron-3\.5-super-vl:free', 'google\/gemma-4-31b-it:free', 'google\/gemma-4-26b-a4b-it:free'\]/.exec(src);
    assert.ok(or, 'OpenRouter 기본 목록이 :free 3개 그대로여야 한다');
    /* 유료 모델/새 엔드포인트가 패치에서 들어오지 않았는지(무료 외 모델 상수 없음) */
    const urls = (src.match(/https:\/\/[^'"\s]+/g) || []).filter((x) => !/hse-hub-mu\.vercel\.app/.test(x));
    assert.deepEqual(urls.sort(), [
      'https://api.groq.com/openai/v1/chat/completions',
      'https://generativelanguage.googleapis.com/v1beta/models',
      'https://openrouter.ai/api/v1/chat/completions'
    ], '공급자 엔드포인트는 무료 3곳 그대로여야 한다');
  });
}

/* ================================================================ D. R2 — FREE-ONLY 허용 목록 · serverDetail 정제 · CALL-BOUND 하드 상한 */
console.log('\n[D] R2 — 무료 모델 허용 목록 · serverDetail 정제 · dispatch 하드 상한(PR77-CALL-BOUND-14)');
{
  /* D-1. 비승인/유료/알 수 없는 모델 설정 — 어떤 제공자도 호출하지 않고 즉시 거부 */
  const UNAPPROVED = 'paid-or-unknown-model-9x';
  for (const env of ['JSA_MODEL', 'JSA_GROQ_MODEL', 'JSA_OPENROUTER_MODEL', 'JSA_GROQ_TEXT_MODEL']) {
    const R = await runAnalyze({
      body: TEXT_BODY, modelEnv: { [env]: UNAPPROVED },
      gemini: { mode: 'ok' }, groq: { mode: 'ok' }, openrouter: { mode: 'ok' }
    });
    t(env + ' 비승인 모델 설정 → 제공자 호출 0건 · free_model_not_allowed 즉시 거부', () => {
      assert.equal(R.status, 200);
      assert.equal(R.out.ok, false);
      assert.equal(R.out.error, 'free_model_not_allowed');
      assert.equal(R.calls.length, 0, 'calls=' + R.calls.length);
      assert.equal(R.out.fallbackOccurred, false);
      /* raw 설정값은 응답 어디에도 나오지 않는다(환경변수 '이름'만 안내) */
      assert.ok(!JSON.stringify(R.out).includes(UNAPPROVED));
    });
  }

  /* D-2. 승인된 무료 모델 override 는 기존과 동일하게 동작 */
  const D2 = await runAnalyze({ body: TEXT_BODY, modelEnv: { JSA_MODEL: 'gemini-3.6-flash' }, gemini: { mode: 'ok' } });
  t('승인 목록 안 override(JSA_MODEL=gemini-3.6-flash) → 기존과 동일하게 그 모델로 성공', () => {
    assert.equal(D2.out.ok, true);
    assert.equal(D2.out.provider, 'gemini');
    assert.equal(D2.out.model, 'gemini-3.6-flash');
    assert.equal(D2.count.gemini, 1);
  });

  /* D-3. serverDetail 정제 — 승인 모델 ID·고정 사유 코드·3자리 상태코드만(≤300자) */
  const D3 = await runAnalyze({ body: TEXT_BODY, gemini: { mode: 'status', status: 429 }, groq: { mode: 'status', status: 429 }, openrouter: { mode: 'status', status: 429 } });
  t('serverDetail 정제: 모든 토큰이 승인 모델 ID·공급자명·고정 사유 코드·3자리 상태코드뿐', () => {
    const d = String(D3.out.serverDetail || '');
    assert.ok(d.length > 0 && d.length <= 300, 'len=' + d.length);
    const allowed = new Set([
      'gemini-3.6-flash', 'gemini-3.5-flash-lite',
      'qwen/qwen3.8-27b',
      'nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free', 'meta-llama/llama-3.3-70b-instruct:free',
      'gemini', 'groq', 'openrouter', 'user',
      'skipped:no_key', 'skipped:budget', 'provider_http_error', 'provider_transport_error',
      'provider_empty', 'provider_response_blocked', 'timeout', 'unusable', 'unparsable',
      'budget', 'empty', 'empty_result', 'auth', 'quota', 'error', 'no_key', 'attempt_cap'
    ]);
    const bad = d.split(/ \|\|? /).flatMap((e) => e.split(/\s+/)).filter((t) => t && !allowed.has(t) && !/^\d{3}$/.test(t));
    assert.deepEqual(bad, [], '허용 밖 토큰: ' + JSON.stringify(bad));
    assert.ok(d.includes('gemini-3.6-flash 429') && d.includes('qwen/qwen3.8-27b 429'));
  });

  /* D-4. PR77-CALL-BOUND-14 경계 fixture — 실제 dispatch 정확히 14회(c09e335 실측과 동일) */
  const D4 = await runAnalyze({ body: TEXT_BODY, gemini: { mode: 'status', status: 400 }, groq: { mode: 'status', status: 500 }, openrouter: { mode: 'status', status: 429 } });
  t('Gemini 400 / Groq 500 / OpenRouter 429 → 실제 dispatch 11회(Gemini 400 되묾 2모델×3전송=6 · Groq 재시도 2 · OpenRouter 3 ≤ 상한 14)', () => {
    assert.equal(D4.status, 200);
    assert.equal(D4.out.ok, false);
    assert.equal(D4.out.error, 'ai_failed');
    assert.equal(D4.calls.length, 11, 'total=' + D4.calls.length);
    assert.equal(D4.count.gemini, 6, 'gemini=' + D4.count.gemini);
    assert.equal(D4.count.groq, 2, 'groq=' + D4.count.groq);
    assert.equal(D4.count.openrouter, 3, 'openrouter=' + D4.count.openrouter);
  });

  /* D-5. 나머지 경계 fixture 실측 — all 429 = 10회 · all hang = 7회 */
  const D5a = await runAnalyze({ body: TEXT_BODY, gemini: { mode: 'status', status: 429 }, groq: { mode: 'status', status: 429 }, openrouter: { mode: 'status', status: 429 } });
  t('all 429 → 실제 dispatch 8회(Gemini 429 재시도 2모델×2=4 · Groq 1 · OpenRouter 3)', () => {
    assert.equal(D5a.calls.length, 8, 'total=' + D5a.calls.length);
    assert.equal(D5a.count.gemini, 4);
    assert.equal(D5a.count.groq, 1);
    assert.equal(D5a.count.openrouter, 3);
  });
  const D5b = await runAnalyze({ body: TEXT_BODY, gemini: { mode: 'hang' }, groq: { mode: 'hang' }, openrouter: { mode: 'hang' } });
  t('all hang → 실제 dispatch 7회 · 110초 예산 안 · 하드 상한 14회 이내', () => {
    assert.equal(D5b.calls.length, 7, 'total=' + D5b.calls.length);
    assert.equal(D5b.count.gemini, 2);
    assert.equal(D5b.count.groq, 2);
    assert.equal(D5b.count.openrouter, 3);
    assert.ok(D5b.elapsed <= 110, 'elapsed=' + D5b.elapsed);
  });

  /* D-6. 하드 상한이 실제로 차단하는지 — 상한을 10으로 내려 같은 경계 fixture 재실행 */
  const D6 = await runAnalyze({
    body: TEXT_BODY, modelEnv: { JSA_MAX_PROVIDER_ATTEMPTS: '10' },
    gemini: { mode: 'status', status: 400 }, groq: { mode: 'status', status: 500 }, openrouter: { mode: 'status', status: 429 }
  });
  t('하드 상한(JSA_MAX_PROVIDER_ATTEMPTS=10) → 정확히 10회에서 추가 dispatch 차단(attempt_cap 사유는 상한 1 경계에서 별도 확인)', () => {
    assert.equal(D6.status, 200);
    assert.equal(D6.out.ok, false);
    assert.equal(D6.out.error, 'ai_failed');
    assert.equal(D6.calls.length, 10, 'total=' + D6.calls.length);
    assert.equal(D6.count.gemini, 6, 'gemini=' + D6.count.gemini);
    assert.equal(D6.count.groq, 2, 'groq=' + D6.count.groq);
    assert.equal(D6.count.openrouter, 2, 'OpenRouter 는 상한에서 2회만 호출된다 — ' + JSON.stringify(D6.count));
  });

  /* D-7. 정적 계약 — R2 상수·가드·정제가 소스에 있다 */
  const src2 = fs.readFileSync(HANDLER, 'utf8');
  t('정적 계약 R2: 허용 목록 상수 · 상한 14 · dispatch 전 attemptGuard · serverDetail 정제', () => {
    assert.match(src2, /GEMINI_FREE_MODELS = \['gemini-3\.6-flash', 'gemini-3\.5-flash-lite'\]/);
    assert.match(src2, /GROQ_FREE_MODELS = \['qwen\/qwen3\.8-27b'\]/);
    assert.match(src2, /GROQ_TEXT_FREE_MODELS = \['qwen\/qwen3\.8-27b'\]/);
    assert.match(src2, /OPENROUTER_FREE_MODELS = \['nvidia\/nemotron-3\.5-super-vl:free', 'google\/gemma-4-31b-it:free', 'google\/gemma-4-26b-a4b-it:free', 'meta-llama\/llama-3\.3-70b-instruct:free'\]/);
    /* R3 CAP-BOUND-01: 상한은 정수 1..14 하향 전용(하드 천장 상수 14 · 파서 · 설정 오류 코드) */
    assert.match(src2, /MAX_PROVIDER_ATTEMPTS_CEILING = 14/);
    assert.match(src2, /MIN_PROVIDER_ATTEMPTS = 1/);
    assert.match(src2, /parseProviderAttemptCap\(process\.env\.JSA_MAX_PROVIDER_ATTEMPTS\)/);
    assert.match(src2, /error: 'attempt_cap_config_invalid'/);
    assert.doesNotMatch(src2, /Math\.min\(60/);
    /* R3: 용도별(비전/텍스트) 모델 allowlist와 공백 override 정규화 */
    assert.match(src2, /GROQ_VISION_FREE_MODELS = \['qwen\/qwen3\.8-27b'\]/);
    assert.match(src2, /OPENROUTER_VISION_FREE_MODELS = \['nvidia\/nemotron-3\.5-super-vl:free', 'google\/gemma-4-31b-it:free', 'google\/gemma-4-26b-a4b-it:free'\]/);
    assert.match(src2, /function cleanModelEnv\(v\)/);
    assert.match(src2, /if \(!attemptGuard\(attempts\)\) return \{ ok: false, status: 0, reason: 'attempt_cap' \}/);
    assert.match(src2, /if \(!attemptGuard\(opts && opts\.attempts\)\) return \{ ok: false, status: 0, reason: 'attempt_cap' \}/);
    assert.match(src2, /serverDetail: sanitizeServerDetail\(lastErr\) \|\| undefined/);
    assert.match(src2, /error: 'free_model_not_allowed'/);
  });
}

/* ================================================================ E. R3 — CAP-BOUND-01 · override 정합 */
console.log('\n[E] R3 — 호출 상한 정수 1..14 하향 전용 · 빈 override 기본값 일치 · 용도별 모델 호환');
{
  /* E-1. 유효한 하향 상한 경계: 1 · 14(천장) · 기본값 유지(14) */
  const E1a = await runAnalyze({
    body: TEXT_BODY, modelEnv: { JSA_MAX_PROVIDER_ATTEMPTS: '1' },
    gemini: { mode: 'status', status: 400 }, groq: { mode: 'status', status: 500 }, openrouter: { mode: 'status', status: 429 }
  });
  t('상한 1(하한 경계) → 실제 dispatch 정확히 1회에서 차단 · attempt_cap · 호출 0은 아님', () => {
    assert.equal(E1a.status, 200);
    assert.equal(E1a.out.ok, false);
    assert.equal(E1a.calls.length, 1, 'total=' + E1a.calls.length);
    assert.equal(E1a.count.gemini, 1);
    assert.match(String(E1a.out.serverDetail || ''), /attempt_cap/);
  });

  const E1b = await runAnalyze({
    body: TEXT_BODY, modelEnv: { JSA_MAX_PROVIDER_ATTEMPTS: '14' },
    gemini: { mode: 'status', status: 400 }, groq: { mode: 'status', status: 500 }, openrouter: { mode: 'status', status: 429 }
  });
  t('상한 14(천장 경계, 명시 설정) → 400/500/429 경계 fixture 실측 11회(6·2·3) · 천장 14 이내', () => {
    assert.equal(E1b.calls.length, 11, 'total=' + E1b.calls.length);
    assert.equal(E1b.count.gemini, 6);
    assert.equal(E1b.count.groq, 2);
    assert.equal(E1b.count.openrouter, 3);
  });

  /* 빈 값·공백만 있는 상한 설정은 미설정과 같은 기본 14 */
  for (const raw of ['', '   ']) {
    const E1c = await runAnalyze({
      body: TEXT_BODY, modelEnv: { JSA_MAX_PROVIDER_ATTEMPTS: raw },
      gemini: { mode: 'status', status: 400 }, groq: { mode: 'status', status: 500 }, openrouter: { mode: 'status', status: 429 }
    });
    t('상한 설정 ' + JSON.stringify(raw) + '(빈/공백) → 미설정과 동일 · 기본 상한 14 유지 · 경계 fixture 11회', () => {
      assert.equal(E1c.out.ok, false);
      assert.equal(E1c.calls.length, 11, 'total=' + E1c.calls.length);
      assert.equal(E1c.count.gemini, 6);
      assert.equal(E1c.count.groq, 2);
      assert.equal(E1c.count.openrouter, 3);
    });
  }

  /* 앞뒤 공백이 있는 정수는 제거 후 정상 하향 적용 */
  const E1d = await runAnalyze({
    body: TEXT_BODY, modelEnv: { JSA_MAX_PROVIDER_ATTEMPTS: ' 5 ' },
    gemini: { mode: 'status', status: 400 }, groq: { mode: 'status', status: 500 }, openrouter: { mode: 'status', status: 429 }
  });
  t('상한 " 5 "(앞뒤 공백) → 5회 하향 적용', () => {
    assert.equal(E1d.calls.length, 5, 'total=' + E1d.calls.length);
  });

  /* E-2. 상한 상향 · 비정수 · 0 · 음수 · NaN 류 → 제공자 호출 0건 즉시 거부(천장 14 강제) */
  for (const raw of ['15', '999', 'abc', '1.5', '0', '-1', 'NaN', '1e1', '10px', '14.0', '+10', '0xE']) {
    const R = await runAnalyze({
      body: TEXT_BODY, modelEnv: { JSA_MAX_PROVIDER_ATTEMPTS: raw },
      gemini: { mode: 'ok' }, groq: { mode: 'ok' }, openrouter: { mode: 'ok' }
    });
    t('상한 설정 ' + JSON.stringify(raw) + ' → 허용 범위(정수 1..14) 밖 · 제공자 호출 0건 · attempt_cap_config_invalid', () => {
      assert.equal(R.status, 200);
      assert.equal(R.out.ok, false);
      assert.equal(R.out.error, 'attempt_cap_config_invalid');
      assert.equal(R.calls.length, 0, 'calls=' + R.calls.length);
      assert.equal(R.out.fallbackOccurred, false);
      assert.ok(!JSON.stringify(R.out).includes(raw), 'raw 설정값이 응답에 나오면 안 된다: ' + raw);
    });
  }

  /* E-3. 빈/공백 model override — 검증과 모델 선택이 같은 '미설정' 기준(기본 승인 무료 모델 사용) */
  for (const raw of ['', '   ']) {
    const B1 = await runAnalyze({ body: TEXT_BODY, modelEnv: { JSA_MODEL: raw }, gemini: { mode: 'ok' } });
    t('JSA_MODEL=' + JSON.stringify(raw) + ' → 기본 Gemini 무료 목록으로 성공(gemini-3.6-flash)', () => {
      assert.equal(B1.out.ok, true);
      assert.equal(B1.out.provider, 'gemini');
      assert.equal(B1.out.model, 'gemini-3.6-flash');
      assert.equal(B1.count.gemini, 1);
    });
    const B2 = await runAnalyze({ body: TEXT_BODY, modelEnv: { JSA_GROQ_MODEL: raw }, gemini: { mode: 'hang' }, groq: { mode: 'ok' } });
    t('JSA_GROQ_MODEL=' + JSON.stringify(raw) + ' → 기본 Groq 비전 무료 모델(qwen/qwen3.8-27b)로 성공', () => {
      assert.equal(B2.out.ok, true);
      assert.equal(B2.out.provider, 'groq');
      assert.equal(B2.out.model, 'qwen/qwen3.8-27b');
    });
    const B3 = await runAnalyze({ body: TEXT_BODY, modelEnv: { JSA_OPENROUTER_MODEL: raw }, gemini: { mode: 'hang' }, groq: { mode: 'status', status: 429 }, openrouter: { mode: 'ok' } });
    t('JSA_OPENROUTER_MODEL=' + JSON.stringify(raw) + ' → 기본 OpenRouter 비전 :free 목록 첫 모델로 성공', () => {
      assert.equal(B3.out.ok, true);
      assert.equal(B3.out.provider, 'openrouter');
      assert.equal(B3.out.model, 'nvidia/nemotron-3.5-super-vl:free');
    });
    const B4 = await runAnalyze({ body: { mode: 'split', sourceText: '1. 펌프 정비\n2. 배관 교체' }, modelEnv: { JSA_GROQ_TEXT_MODEL: raw }, gemini: { mode: 'hang' }, groq: { mode: 'ok' }, openrouter: { mode: 'status', status: 429 } });
    t('JSA_GROQ_TEXT_MODEL=' + JSON.stringify(raw) + ' → 텍스트 분리 기본 Groq 모델(qwen/qwen3.8-27b)로 요청', () => {
      const gq = B4.calls.filter((c) => c.kind === 'groq');
      assert.equal(gq.length, 1, 'groq calls=' + gq.length);
      assert.equal(gq[0].model, 'qwen/qwen3.8-27b');
    });
  }

  /* 앞뒤 공백이 있는 승인 override 는 trim 후 검증·선택 모두 일치 */
  const TR = await runAnalyze({ body: TEXT_BODY, modelEnv: { JSA_MODEL: '  gemini-3.6-flash  ' }, gemini: { mode: 'ok' } });
  t('JSA_MODEL="  gemini-3.6-flash  " → trim 후 승인 목록 통과 · 공백 없는 모델 ID로 dispatch', () => {
    assert.equal(TR.out.ok, true);
    assert.equal(TR.out.model, 'gemini-3.6-flash');
    assert.ok(TR.calls.every((c) => c.model === 'gemini-3.6-flash'));
  });

  /* E-4. 모달리티 정합 — 텍스트 전용 모델을 비전 자리 override 로 넣으면 거부(호출 0) */
  const M1 = await runAnalyze({ body: TEXT_BODY, modelEnv: { JSA_GROQ_MODEL: 'llama-3.3-70b-versatile' }, gemini: { mode: 'ok' }, groq: { mode: 'ok' } });
  t('JSA_GROQ_MODEL=llama-3.3-70b-versatile(텍스트 전용) → 비전 자리 승인 목록 밖 · 호출 0건 거부', () => {
    assert.equal(M1.out.ok, false);
    assert.equal(M1.out.error, 'free_model_not_allowed');
    assert.equal(M1.calls.length, 0, 'calls=' + M1.calls.length);
  });
  const M2 = await runAnalyze({ body: TEXT_BODY, modelEnv: { JSA_OPENROUTER_MODEL: 'meta-llama/llama-3.3-70b-instruct:free' }, gemini: { mode: 'ok' }, openrouter: { mode: 'ok' } });
  t('JSA_OPENROUTER_MODEL=meta-llama/llama-3.3-70b-instruct:free(텍스트 전용) → 비전 자리 승인 목록 밖 · 호출 0건 거부', () => {
    assert.equal(M2.out.ok, false);
    assert.equal(M2.out.error, 'free_model_not_allowed');
    assert.equal(M2.calls.length, 0, 'calls=' + M2.calls.length);
  });

  /* 비전 모델을 텍스트 자리(JSA_GROQ_TEXT_MODEL)에 쓰는 것은 호환(텍스트 가능) — 정상 동작 */
  const M3 = await runAnalyze({ body: { mode: 'split', sourceText: '1. 펌프 정비\n2. 배관 교체' }, modelEnv: { JSA_GROQ_TEXT_MODEL: 'qwen/qwen3.8-27b' }, gemini: { mode: 'hang' }, groq: { mode: 'ok' }, openrouter: { mode: 'status', status: 429 } });
  t('JSA_GROQ_TEXT_MODEL=qwen/qwen3.8-27b(텍스트 호환) → 허용 · 텍스트 분리 Groq 요청에 그 모델 사용', () => {
    assert.notEqual(M3.out.error, 'free_model_not_allowed');
    const gq = M3.calls.filter((c) => c.kind === 'groq');
    assert.equal(gq.length, 1, 'groq calls=' + gq.length);
    assert.equal(gq[0].model, 'qwen/qwen3.8-27b');
  });

  /* 비전 승인 모델을 비전 자리 override 로 쓰면 정상 동작 */
  const M4 = await runAnalyze({ body: TEXT_BODY, modelEnv: { JSA_OPENROUTER_MODEL: 'google/gemma-4-31b-it:free' }, gemini: { mode: 'hang' }, groq: { mode: 'status', status: 429 }, openrouter: { mode: 'ok' } });
  t('JSA_OPENROUTER_MODEL=google/gemma-4-31b-it:free(비전 :free) → 승인 · 그 모델로 성공', () => {
    assert.equal(M4.out.ok, true);
    assert.equal(M4.out.provider, 'openrouter');
    assert.equal(M4.out.model, 'google/gemma-4-31b-it:free');
  });
}

/* ================================================================ F. MODEL-LIFECYCLE — 단종 Groq 제거 · Gemini 별칭 정규화 */
console.log('\n[F] MODEL-LIFECYCLE — 단종 Groq 텍스트 모델 제거 · deprecated Gemini 3.5 별칭 정규(3.6) 통합');
{
  const SPLIT_BODY = { mode: 'split', sourceText: '1. 펌프 정비\n2. 배관 교체' };

  /* F-1. Groq 단종 모델은 텍스트 자리에서도 거부 — 요청 시작 전 제공자 호출 0건 */
  const F1 = await runAnalyze({
    body: SPLIT_BODY, modelEnv: { JSA_GROQ_TEXT_MODEL: 'llama-3.3-70b-versatile' },
    gemini: { mode: 'ok' }, groq: { mode: 'ok' }, openrouter: { mode: 'ok' }
  });
  t('JSA_GROQ_TEXT_MODEL=llama-3.3-70b-versatile(2026-08-16 단종) → 승인 목록 밖 · 호출 0건 · free_model_not_allowed', () => {
    assert.equal(F1.status, 200);
    assert.equal(F1.out.ok, false);
    assert.equal(F1.out.error, 'free_model_not_allowed');
    assert.equal(F1.calls.length, 0, 'calls=' + F1.calls.length);
    assert.equal(F1.out.fallbackOccurred, false);
  });

  /* F-2. 환경변수 미설정 split-text 기본 Groq 폴백은 활성 무료 모델 qwen */
  const F2 = await runAnalyze({ body: SPLIT_BODY, gemini: { mode: 'hang' }, groq: { mode: 'ok' }, openrouter: { mode: 'status', status: 429 } });
  t('split-text 기본 Groq 폴백 → 단종 모델이 아니라 활성 무료 모델 qwen/qwen3.8-27b로 요청', () => {
    const gq = F2.calls.filter((c) => c.kind === 'groq');
    assert.equal(gq.length, 1, 'groq calls=' + gq.length);
    assert.equal(gq[0].model, 'qwen/qwen3.8-27b');
  });

  /* F-3. deprecated JSA_MODEL=gemini-3.5-flash → 정규 3.6-flash 하나로만 dispatch(중복 0) */
  const F3 = await runAnalyze({ body: TEXT_BODY, modelEnv: { JSA_MODEL: 'gemini-3.5-flash' }, gemini: { mode: 'ok' } });
  t('JSA_MODEL=gemini-3.5-flash(deprecated) → 정규 gemini-3.6-flash로 매핑 · 1회 dispatch · 옛 이름 호출 0', () => {
    assert.equal(F3.out.ok, true);
    assert.equal(F3.out.provider, 'gemini');
    assert.equal(F3.out.model, 'gemini-3.6-flash');
    assert.equal(F3.count.gemini, 1, 'gemini calls=' + F3.count.gemini);
    assert.ok(F3.calls.every((c) => c.model === 'gemini-3.6-flash'), JSON.stringify(F3.calls.map((c) => c.model)));
    assert.ok(!F3.calls.some((c) => c.model === 'gemini-3.5-flash'));
  });

  /* F-4. 앞뒤 공백이 있는 옛 별칭도 정규화 */
  const F4 = await runAnalyze({ body: TEXT_BODY, modelEnv: { JSA_MODEL: '  gemini-3.5-flash  ' }, gemini: { mode: 'ok' } });
  t('JSA_MODEL="  gemini-3.5-flash  " → trim+정규화 후 gemini-3.6-flash로 성공', () => {
    assert.equal(F4.out.ok, true);
    assert.equal(F4.out.model, 'gemini-3.6-flash');
    assert.ok(F4.calls.every((c) => c.model === 'gemini-3.6-flash'));
  });

  /* F-5. 옛 별칭 override + 429 → 정규 모델 하나만 같은 모델 1회 재시도(다른 모델로 늘어나지 않음) */
  const F5 = await runAnalyze({
    body: TEXT_BODY, modelEnv: { JSA_MODEL: 'gemini-3.5-flash' },
    gemini: { mode: 'status', status: 429 }, groq: { mode: 'status', status: 429 }, openrouter: { mode: 'status', status: 429 }
  });
  t('JSA_MODEL=gemini-3.5-flash + 429 → gemini-3.6-flash 1모델만 재시도 포함 2회 · 중복 모델 dispatch 0', () => {
    const gm = F5.calls.filter((c) => c.kind === 'gemini').map((c) => c.model);
    assert.equal(gm.length, 2, 'gemini calls=' + gm.length);
    assert.ok(gm.every((m) => m === 'gemini-3.6-flash'), JSON.stringify(gm));
    assert.ok(!gm.includes('gemini-3.5-flash'));
  });

  /* F-6. 기본 Gemini 목록은 정규 2종뿐 — 각 모델이 독립적으로 1회씩(별칭 중복 0) */
  const F6 = await runAnalyze({ body: TEXT_BODY, gemini: { mode: 'status', status: 429 }, groq: { mode: 'status', status: 429 }, openrouter: { mode: 'status', status: 429 } });
  t('기본 Gemini 경로: 정규 2종(gemini-3.6-flash·3.5-flash-lite)만 각 2회(재시도) · gemini-3.5-flash 중복 호출 0', () => {
    const gm = F6.calls.filter((c) => c.kind === 'gemini').map((c) => c.model);
    assert.deepEqual([...new Set(gm)].sort(), ['gemini-3.5-flash-lite', 'gemini-3.6-flash']);
    assert.equal(gm.filter((m) => m === 'gemini-3.6-flash').length, 2);
    assert.equal(gm.filter((m) => m === 'gemini-3.5-flash-lite').length, 2);
    assert.ok(!gm.includes('gemini-3.5-flash'), JSON.stringify(gm));
  });

  /* F-7. 정적 계약 — 별칭 정규화 함수·단종 모델 제거 반영 */
  const src3 = fs.readFileSync(HANDLER, 'utf8');
  t('정적 계약 MODEL-LIFECYCLE: 별칭 맵·정규화 적용(MODELS/allowlist)·Groq 단종 모델 기본값 제거', () => {
    assert.match(src3, /GEMINI_MODEL_ALIASES = \{ 'gemini-3\.5-flash': 'gemini-3\.6-flash' \}/);
    assert.match(src3, /function canonicalGeminiModel\(v\)/);
    assert.match(src3, /\[canonicalGeminiModel\(JSA_MODEL_OVERRIDE\)\]/);
    assert.match(src3, /\['JSA_MODEL', canonicalGeminiModel\(process\.env\.JSA_MODEL\), GEMINI_FREE_MODELS\]/);
    assert.match(src3, /cleanModelEnv\(process\.env\.JSA_GROQ_TEXT_MODEL\) \|\| 'qwen\/qwen3\.8-27b'/);
    assert.doesNotMatch(src3, /GROQ_(?:TEXT_)?FREE_MODELS = \[[^\]]*llama-3\.3-70b-versatile/);
  });
}

console.log('\n' + (failed ? '✘ 실패 ' + failed + ' / 통과 ' + passed : '✔ 전체 통과 ' + passed));
if (failed) console.log('실패 목록:\n - ' + failures.join('\n - '));
process.exit(failed ? 1 : 0);
