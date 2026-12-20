/**
 * AI JSA 업그레이드(기존 문서 보강) — 시간 예산·헤지드 요청 회귀 테스트
 *   외부 네트워크·키 사용 없음 (가상 시계 + fetch 스텁)
 *
 *   node tests/jsa-upgrade-budget.test.mjs
 *   API_DIR=work/.../api node tests/jsa-upgrade-budget.test.mjs
 *
 * SEC-06 FIX-01 — 테스트 분리
 *   A. 이미지 차단 계약: 현장 사진(photos)·문서 이미지(docImages)는 서버 검증 미지원 동안
 *      하드 차단 → HTTP 422 privacy_image_blocked · 공급자 호출 0.
 *   B. 정상 텍스트 요청(원문 40자 이상, 이미지 없음) 기반 회귀: 시간 예산·헤지드·3단 폴백·
 *      BYOK·실패(ai_failed) 계약을 그대로 검사한다.
 *   ※ 이전 테스트의 "Groq 백업은 3장까지만 보낸다(Groq 비전 한도)"는 이미지가 공급자에
 *      도달할 수 없게 되면서 이미지 차단 계약(사진·문서 이미지 모두 422 · 공급자 0)으로
 *      대체했다 — 삭제가 아니라 계약 자체가 바뀐 것을 검증한다.
 */
import assert from 'node:assert';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const API_DIR = process.env.API_DIR ? path.resolve(process.env.API_DIR) : path.resolve(HERE, '..', 'api');
const HANDLER = path.join(API_DIR, 'jsa-upgrade.js');
/* SEC-05A — 합성 로그인 토큰·등급 스텁(실제 키·사용자 아님) */
const GuardAuth = require(path.resolve(HERE, 'helpers/sec05a-test-auth.cjs'));
GuardAuth.installEnv();

let passed = 0, failed = 0;
const t = (name, fn) => { try { fn(); passed++; console.log('  ✔ ' + name); } catch (e) { failed++; console.log('  ✘ ' + name + ' — ' + e.message); } };

const START = Date.UTC(2026, 11, 13, 2, 0, 0);
let now = START;
const realNow = Date.now;
Date.now = () => now;
const timers = new Map();
let tid = 0;
globalThis.setTimeout = (fn, ms) => { const id = ++tid; timers.set(id, { fn, due: now + Math.max(0, ms | 0) }); return id; };
globalThis.clearTimeout = (id) => timers.delete(id);
const nextDue = () => { let b = null; for (const [id, x] of timers) if (!b || x.due < b.due || (x.due === b.due && id < b.id)) b = { id, ...x }; return b; };

const GOOD = {
  diagnosis: {
    summary: '기존 JSA 는 LOTO 확인 절차와 재가동 전 점검이 빠져 있다.',
    missingSteps: ['위험에너지 차단 후 무에너지 확인'],
    weakHazards: ['협착 위험의 발생 조건이 없다'],
    weakControls: ['방호덮개 복구 확인이 없다'],
    improvements: [{ before: '전원 차단', after: 'LOTO 걸고 무에너지 확인 후 작업' }]
  },
  upgraded: {
    meta: { docTitle: '컨베이어 롤러 교체 JSA', processName: '컨베이어', equipment: '롤러', ppe: ['안전화', '장갑'], tools: ['렌치'], jobSummary: '롤러 교체 작업' },
    flowSteps: ['1. 작업허가', '2. LOTO', '3. 덮개 해체', '4. 롤러 교체', '5. 복구·재가동'],
    items: [
      { phase: '1. 작업전', work: 'LOTO 후 무에너지 확인', hazard: '재가동 끼임', control: '잠금·표지 부착', evidence: '기존 문서' },
      { phase: '2. 작업시', work: '롤러 교체', hazard: '협착', control: '공구 사용·손 보호', evidence: '기존 문서' }
    ]
  }
};

/* ---------------- B. 정상 텍스트 요청(이미지 없음) ---------------- */
const TEXT = '컨베이어 롤러 교체 작업. 전원을 차단하고 덮개를 열어 롤러를 교체한 뒤 덮개를 닫고 재가동한다. 작업자는 안전화와 장갑을 착용한다.';
const TEXT_BODY = {
  detailLevel: 'simple',
  text: TEXT,
  meta: { taskName: '컨베이어 롤러 교체' },
  docImages: [],
  photos: []
};
/* ---------------- A. 이미지 차단 계약 입력 ---------------- */
const IMG_DATA = 'Rk' + 0 + 'A'.repeat(4001);   /* base64 형식은 맞지만 JPEG 매직바이트 아님 */
const PHOTO_BODY = Object.assign({}, TEXT_BODY, {
  photos: Array.from({ length: 3 }, (_, i) => ({ name: '현장' + (i + 1) + '.jpg', mimeType: 'image/jpeg', data: 'Rk' + i + 'A'.repeat(4001) }))
});
function jpegBuf() {
  const parts = [Buffer.from([0xFF, 0xD8])];
  parts.push(Buffer.from([0xFF, 0xC0, 0, 11, 8, 0x02, 0x58, 0x03, 0x20, 1, 1, 0x11, 0]));
  parts.push(Buffer.from([0xFF, 0xDA, 0, 8, 1, 1, 0, 0, 0x3F, 0]), Buffer.from([0x12, 0x34, 0x56]), Buffer.from([0xFF, 0xD9]));
  return Buffer.concat(parts);
}
const REAL_IMG_B64 = jpegBuf().toString('base64');
const REAL_PHOTO_BODY = Object.assign({}, TEXT_BODY, {
  photos: [{ name: '현장1.jpg', mimeType: 'image/jpeg', data: REAL_IMG_B64 }]
});
const REAL_DOCIMG_BODY = Object.assign({}, TEXT_BODY, {
  docImages: [{ name: '문서1.jpg', mimeType: 'image/jpeg', data: REAL_IMG_B64, page: 1 }]
});
const BYOK_OPENAI = { provider: 'openai', apiKey: 'sk-sec06-upgrade-synthetic-key-0001' };

async function run(scn) {
  now = START; timers.clear();
  const calls = [];
  const okPayload = (kind) => (kind === 'gemini'
    ? { ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(GOOD) }] }, finishReason: 'STOP' }] }) }
    : { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(GOOD) }, finish_reason: 'stop' }] }) });
  globalThis.fetch = async (url, opts) => {
    const kind = /generativelanguage/.test(url) ? 'gemini' : /api\.groq\.com/.test(url) ? 'groq' : /openrouter\.ai/.test(url) ? 'openrouter' : /api\.openai\.com/.test(url) ? 'openai' : 'other';
    const bodyText = String(opts.body || '');
    const call = { kind, at: now - START, bodyText, bytes: Buffer.byteLength(bodyText), headers: Object.assign({}, (opts && opts.headers) || {}), aborted: false };
    calls.push(call);
    if (opts.signal) opts.signal.addEventListener('abort', () => { call.aborted = true; }, { once: true });
    const b = scn[kind] || { mode: 'hang' };
    if (b.mode === 'hang') {
      return new Promise((_, rej) => {
        const fire = () => rej(new Error('aborted'));
        if (opts.signal && opts.signal.aborted) return fire();
        if (opts.signal) opts.signal.addEventListener('abort', fire, { once: true });
      });
    }
    if (b.mode === 'status') return { ok: false, status: b.status, text: async () => JSON.stringify({ error: { message: 'err ' + b.status } }) };
    if (b.mode === 'later_ok') {
      return new Promise((resolve, reject) => {
        const id = setTimeout(function () { resolve(okPayload(kind)); }, b.ms);
        if (opts.signal) opts.signal.addEventListener('abort', function () { clearTimeout(id); reject(new Error('aborted')); }, { once: true });
      });
    }
    return okPayload(kind);
  };

  for (const k of Object.keys(require.cache)) if (k.startsWith(API_DIR)) delete require.cache[k];
  process.env.GEMINI_API_KEY = 'x'; process.env.GROQ_API_KEY = 'x'; process.env.OPENROUTER_API_KEY = 'x';
  if (scn.hedgeMs == null) delete process.env.JSA_HEDGE_MS;   /* 미지정 → 코드 기본값(9초) */
  else process.env.JSA_HEDGE_MS = String(scn.hedgeMs);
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
  return { status: res.statusCode, out, calls, elapsed: (now - START) / 1000, count: calls.reduce((a, c) => (a[c.kind] = (a[c.kind] || 0) + 1, a), {}), bytes: calls.reduce((n, c) => n + c.bytes, 0) };
}

console.log('\n■ AI JSA 업그레이드 시간 예산·헤지드 (' + HANDLER + ')');

/* ================================================================ A. 이미지 차단 계약 */
console.log('\n[이미지 차단 계약 — SEC-06]');
{
  const P1 = await run({ body: PHOTO_BODY });
  t('현장 사진 3장(비이미지 데이터) → 422 privacy_image_blocked(invalid_image_data)', () => {
    assert.equal(P1.status, 422);
    assert.equal(P1.out.error, 'privacy_image_blocked');
    assert.equal(P1.out.code, 'invalid_image_data');
  });
  t('사진 차단 시 공급자 호출 0 · payload 0바이트 · 소요 0초', () => {
    assert.equal(P1.calls.length, 0);
    assert.equal(P1.bytes, 0);
    assert.equal(P1.elapsed, 0);
  });
  const P2 = await run({ body: REAL_PHOTO_BODY, gemini: { mode: 'hang' }, groq: { mode: 'ok' } });
  t('유효 JPEG 현장 사진 → 422 image_external_transfer_blocked · 헤지드보다 먼저 차단(공급자 0)', () => {
    assert.equal(P2.status, 422);
    assert.equal(P2.out.code, 'image_external_transfer_blocked');
    assert.deepEqual(P2.out.categories, ['image']);
    assert.equal(P2.calls.length, 0);
    assert.equal(P2.elapsed, 0);
  });
  const P3 = await run({ body: REAL_DOCIMG_BODY, gemini: { mode: 'hang' }, groq: { mode: 'ok' } });
  t('유효 JPEG 문서 이미지(docImages) → 422 image_external_transfer_blocked · 공급자 0', () => {
    assert.equal(P3.status, 422);
    assert.equal(P3.out.code, 'image_external_transfer_blocked');
    assert.equal(P3.calls.length, 0);
  });
  const P4 = await run({ body: REAL_PHOTO_BODY, gemini: { mode: 'ok' } });
  t('이미지가 있으면 정상 Gemini 라도 요청 전 차단(200 아님)', () => {
    assert.equal(P4.status, 422);
    assert.equal(P4.calls.length, 0);
  });
}

/* ================================================================ B. 정상 텍스트 요청 회귀 */
console.log('\n[정상 텍스트 요청 — 시간 예산·헤지드·3단 폴백]');
const A = await run({ gemini: { mode: 'hang' }, groq: { mode: 'ok' } });
t('Gemini 무응답 → Groq 결과로 200 성공', () => { assert.equal(A.out.ok, true); assert.equal(A.out.provider, 'groq'); });
t('헤지드: 기본값 9초에 Groq 을 띄워 바로 끝난다', () => {
  assert.equal(A.out.hedged, true);
  assert.ok(A.elapsed >= 8.5 && A.elapsed <= 9.5, A.elapsed + '초');
});
t('헤지드: 진 쪽(Gemini) 요청은 중단된다', () => {
  const g = A.calls.filter((c) => c.kind === 'gemini');
  assert.equal(g.length, 1, 'gemini 호출 ' + g.length + '회');
  assert.ok(g[0].aborted, 'Gemini 요청이 끊기지 않았다');
});
t('텍스트 요청은 이미지 없이 원문 텍스트만 보낸다(백업 Groq 포함)', () => {
  const gq = A.calls.find((c) => c.kind === 'groq');
  assert.ok(gq, 'groq 호출 없음');
  assert.equal((gq.bodyText.match(/data:image\//g) || []).length, 0, '이미지가 실렸다');
  assert.ok(gq.bodyText.includes('컨베이어 롤러 교체'), '원문이 없다');
});

const B = await run({ gemini: { mode: 'status', status: 429 }, groq: { mode: 'ok' } });
t('Gemini 429 즉시 실패 → Groq 성공', () => { assert.equal(B.out.ok, true); assert.equal(B.out.provider, 'groq'); });

const C = await run({ gemini: { mode: 'later_ok', ms: 24000 }, groq: { mode: 'hang' } });
t('Gemini 24초 응답 → Groq 을 띄웠어도 Gemini 결과 채택', () => {
  assert.equal(C.out.provider, 'gemini');
  assert.equal(C.count.groq || 0, 1, 'Groq 시도 ' + (C.count.groq || 0) + '회');
});

const D = await run({ gemini: { mode: 'hang' }, groq: { mode: 'status', status: 429 }, openrouter: { mode: 'ok' } });
t('Gemini·Groq 실패 → OpenRouter 도달 성공', () => { assert.equal(D.out.ok, true); assert.equal(D.out.provider, 'openrouter'); });

const E = await run({ gemini: { mode: 'hang' }, groq: { mode: 'status', status: 429 }, openrouter: { mode: 'status', status: 429 } });
t('전부 실패해도 200 + ai_failed(화면 안 깨짐)', () => { assert.equal(E.out.ok, false); assert.equal(E.out.error, 'ai_failed'); });

const F = await run({ gemini: { mode: 'hang' }, groq: { mode: 'ok' }, hedgeMs: 0 });
t('헤지드 끄기(JSA_HEDGE_MS=0) → Gemini 단계 뒤에 Groq', () => {
  assert.equal(F.out.provider, 'groq');
  assert.equal(F.out.hedged, undefined);
  assert.ok(F.elapsed >= 25, F.elapsed + '초');
});

/* 상세 모드는 출력이 길어 Gemini 정밀 결과를 1.8배(≈16.2초)까지 기다린다 */
const G = await run({ body: Object.assign({}, TEXT_BODY, { detailLevel: 'detailed' }), gemini: { mode: 'hang' }, groq: { mode: 'ok' } });
t('헤지드: 상세 모드는 1.8배(약 16초) 기다린 뒤 Groq', () => {
  assert.equal(G.out.provider, 'groq');
  assert.equal(G.out.hedged, true);
  assert.ok(G.elapsed >= 15.5 && G.elapsed <= 17, G.elapsed + '초');
});

/* ================================================================ BYOK·실패 계약 */
console.log('\n[BYOK · 실패 계약 — 정상 텍스트 요청]');
{
  const K = await run({ body: Object.assign({}, TEXT_BODY, { userKey: BYOK_OPENAI, fallbackToServer: false }), openai: { mode: 'status', status: 401 }, gemini: { mode: 'ok' } });
  t('BYOK(OpenAI) 401 · fallbackToServer=false → user_key_failed · 서버 체인 0회', () => {
    assert.equal(K.out.ok, false);
    assert.equal(K.out.error, 'user_key_failed');
    assert.equal(K.out.provider, 'user:openai');
    assert.equal(K.count.openai, 1);
    assert.equal((K.count.gemini || 0) + (K.count.groq || 0) + (K.count.openrouter || 0), 0, '서버 체인이 호출됐다');
    assert.ok(JSON.stringify(K.out).indexOf(BYOK_OPENAI.apiKey) < 0, '응답에 키가 있다');
  });

  const L2 = await run({ body: Object.assign({}, TEXT_BODY, { userKey: BYOK_OPENAI, fallbackToServer: true }), openai: { mode: 'status', status: 401 }, gemini: { mode: 'ok' } });
  t('BYOK 401 · fallbackToServer=true → 서버 Gemini 로 전환 성공 + userKeyWarning', () => {
    assert.equal(L2.out.ok, true);
    assert.ok(!L2.out.usedUserKey);
    assert.equal(L2.out.provider, 'gemini');
    assert.equal(L2.count.openai, 1);
    assert.ok(String(L2.out.userKeyWarning || '').indexOf('사이트 기본 AI로 자동 전환') >= 0);
  });

  const M = await run({ body: Object.assign({}, TEXT_BODY, { userKey: { provider: 'gemini', apiKey: 'sec06-byok-upgrade-synthetic-0002' } }), gemini: { mode: 'ok' } });
  t('BYOK(Gemini) 성공 → usedUserKey=true · 키는 헤더(x-goog-api-key)로만', () => {
    assert.equal(M.out.ok, true);
    assert.equal(M.out.usedUserKey, true);
    const call = M.calls.find((c) => c.kind === 'gemini');
    assert.equal(String(call.headers['x-goog-api-key'] || ''), 'sec06-byok-upgrade-synthetic-0002');
    assert.ok(call.bodyText.indexOf('sec06-byok-upgrade-synthetic-0002') < 0, '키가 본문에 들어갔다');
  });
}

console.log('\n' + (failed ? '✘ 실패 ' + failed + ' / 통과 ' + passed : '✔ 전체 통과 ' + passed));
process.exit(failed ? 1 : 0);
