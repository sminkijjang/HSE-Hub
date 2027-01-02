/**
 * AI 영상 JSA — 시간 예산·폴백 회귀 테스트 (외부 네트워크·키 사용 없음)
 *
 *   node tests/jsa-ai-budget.test.mjs                       # 저장소 api/ 기준
 *   API_DIR=work/jsa-video-diag/repro/api-fixed node ...
 *
 * 2026-12-21 제품 결정(사진·영상 유지) 반영
 *   A. 사진·영상 유지 계약: 영상 프레임(이미지)은 서버 프라이버시 가드가 차단하지 않고
 *      공급자에게 전달된다 → HTTP 200 · 공급자 호출 ≥1 · 요청에 프레임 데이터 포함.
 *   B. 정상 텍스트 요청 기반 회귀: 시간 예산·헤지드·3단 폴백·BYOK·실패 계약을
 *      이미지 없는 정상 텍스트 요청(meta.taskName 등)으로 검사한다.
 *   C. 정적 계약: API 기본 헤지 대기값 9초(상세도 같은 9초) · 프론트 프레임 경량화 상수가 유지된다.
 *
 * 가상 시계 + fetch 스텁으로 api/jsa-analyze.js 를 그대로 실행한다.
 * 2026-12-13 제보(20초 MP4 8프레임 → Gemini timeout · Groq budget · OpenRouter budget) 재현에서 출발.
 */
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const API_DIR = process.env.API_DIR
  ? path.resolve(process.env.API_DIR)
  : path.resolve(HERE, '..', 'api');
const HANDLER = path.join(API_DIR, 'jsa-analyze.js');
/* SEC-05A — 합성 로그인 토큰·등급 스텁(실제 키·사용자 아님) */
const GuardAuth = require(path.resolve(HERE, 'helpers/sec05a-test-auth.cjs'));
GuardAuth.installEnv();

let passed = 0, failed = 0;
const t = (name, fn) => { try { fn(); passed++; console.log('  ✔ ' + name); } catch (e) { failed++; console.log('  ✘ ' + name + ' — ' + e.message); } };

/* ---------------- 가상 시계 ---------------- */
const START = Date.UTC(2026, 11, 13, 2, 0, 0);
let now = START;
const realNow = Date.now;
Date.now = () => now;          /* 모듈 안의 Date.now() 도 가상 시계를 보게 한다 */
const timers = new Map();
let tid = 0;
globalThis.setTimeout = (fn, ms) => { const id = ++tid; timers.set(id, { fn, due: now + Math.max(0, ms | 0) }); return id; };
globalThis.clearTimeout = (id) => timers.delete(id);
const nextDue = () => { let b = null; for (const [id, x] of timers) if (!b || x.due < b.due || (x.due === b.due && id < b.id)) b = { id, ...x }; return b; };

const GOOD = {
  summary: '컨베이어 롤러 교체. 방호덮개가 열려 있다.',
  flow: ['1. 작업허가', '2. LOTO', '3. 덮개 해체', '4. 롤러 교체', '5. 복구·재가동'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: 'LOTO', hazard: '재가동 끼임', measure: '전원 차단·잠금', evidence: '입력정보 기반' }, { task: '덮개', hazard: '말림', measure: '고정 확인', evidence: '입력정보 기반' }] },
    { phase: '2. 작업시', rows: [{ task: '교체', hazard: '협착', measure: '공구 사용', evidence: '입력정보 기반' }, { task: '정렬', hazard: '낙하', measure: '지지대', evidence: '입력정보 기반' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '복구', hazard: '재가동', measure: '방호장치 확인', evidence: '입력정보 기반' }] }
  ],
  observed: ['컨베이어', '덮개 열림'], needCheck: ['프레임 사이 확인'], ppe: ['안전화'], tools: ['렌치']
};

/* ---------------- A. 이미지 차단 계약 입력 ---------------- */
const frame = (i) => 'Rk' + i + 'A'.repeat(120001);   /* 길이 4의 배수 — base64 형식은 맞지만 JPEG 매직바이트 아님 */
function jpegBuf() {
  const parts = [Buffer.from([0xFF, 0xD8])];
  parts.push(Buffer.from([0xFF, 0xC0, 0, 11, 8, 0x02, 0x58, 0x03, 0x20, 1, 1, 0x11, 0]));
  parts.push(Buffer.from([0xFF, 0xDA, 0, 8, 1, 1, 0, 0, 0x3F, 0]), Buffer.from([0x12, 0x34, 0x56]), Buffer.from([0xFF, 0xD9]));
  return Buffer.concat(parts);
}
const REAL_FRAME_B64 = jpegBuf().toString('base64');
/* 영상 n장 프레임 본문(20초 영상 가정) */
const videoBody = (n, detailLevel, real) => ({
  detailLevel: detailLevel || 'simple', sourceType: 'video',
  frameTimestamps: Array.from({ length: n }, (_, i) => +(i * (20 / n)).toFixed(1)),
  meta: { taskName: '컨베이어 롤러 교체' },
  photos: Array.from({ length: n }, (_, i) => ({ name: '영상 00분' + String(Math.floor(i * (20 / n))).padStart(2, '0') + '초', mimeType: 'image/jpeg', data: real ? REAL_FRAME_B64 : frame(i) })),
  /* SEC-06 FOLLOW-UP — 이미지 전송 직전 확인(동의·가림 확인) 계약 */
  imageConsent: { v: 1, acknowledged: true, maskReviewed: true, images: n }
});

/* ---------------- B. 정상 텍스트 요청(이미지 없음) ---------------- */
const TEXT_BODY = {
  detailLevel: 'simple',
  meta: {
    taskName: '컨베이어 롤러 교체', process: '제1 원료이송',
    taskSummary: '컨베이어 롤러 교체 작업. 전원을 차단하고 덮개를 열어 롤러를 교체한 뒤 덮개를 닫고 재가동한다.',
    equipment: '컨베이어(CV-201)', ppe: '안전화, 장갑', tools: '렌치'
  },
  photos: []
};
const BYOK_OPENAI = { provider: 'openai', apiKey: 'sk-sec06-budget-synthetic-key-0001' };

async function run(scn) {
  now = START; timers.clear();
  const calls = [];
  const payloadFor = (kind) => (kind === 'gemini'
    ? { ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(GOOD) }] }, finishReason: 'STOP' }] }) }
    : { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(GOOD) }, finish_reason: 'stop' }] }) });
  globalThis.fetch = async (url, opts) => {
    const kind = /generativelanguage/.test(url) ? 'gemini' : /api\.groq\.com/.test(url) ? 'groq' : /openrouter\.ai/.test(url) ? 'openrouter' : /api\.openai\.com/.test(url) ? 'openai' : 'other';
    const bodyText = String(opts.body || '');
    const hdrs = Object.assign({}, (opts && opts.headers) || {});
    const call = { kind, at: now - START, bytes: Buffer.byteLength(bodyText), bodyText, headers: hdrs, aborted: false };
    calls.push(call);
    if (opts.signal) opts.signal.addEventListener('abort', () => { call.aborted = true; }, { once: true });
    const b = scn[kind] || { mode: 'hang' };
    if (b.mode === 'hang') {
      return new Promise((_, rej) => {
        const err = new Error('aborted');
        const fire = () => rej(err);
        if (opts.signal && opts.signal.aborted) return fire();
        if (opts.signal) opts.signal.addEventListener('abort', fire, { once: true });
      });
    }
    if (b.mode === 'status') return { ok: false, status: b.status, text: async () => JSON.stringify({ error: { message: 'err ' + b.status } }) };
    if (b.mode === 'later_ok') {
      /* 가상 시계로 b.ms 뒤에 응답 — "Gemini 가 16초 뒤에도 아직 계산 중" 을 재현한다 */
      return new Promise((resolve, reject) => {
        const id = setTimeout(function () { resolve(payloadFor(kind)); }, b.ms);
        if (opts.signal) opts.signal.addEventListener('abort', function () { clearTimeout(id); reject(new Error('aborted')); }, { once: true });
      });
    }
    const payload = b.mode === 'delay_ok' ? (now += b.delayMs || 0, GOOD) : GOOD;
    if (kind === 'gemini') return { ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] }, finishReason: 'STOP' }] }) };
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) }, finish_reason: 'stop' }] }) };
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

console.log('\n■ AI 영상 JSA 시간 예산·폴백 (' + HANDLER + ')');

/* ================================================================ A. 사진·영상 유지 계약 */
console.log('\n[사진·영상 유지 계약 — 프라이버시 가드가 이미지를 차단하지 않음]');
{
  const I8 = await run({ body: videoBody(8), gemini: { mode: 'ok' } });
  t('영상 프레임 8장(비이미지 데이터) → 200 · 공급자에게 전달', () => {
    assert.equal(I8.status, 200);
    assert.equal(I8.out.ok, true);
    assert.ok(I8.calls.length >= 1, '공급자 호출 0');
  });
  t('영상 프레임 데이터가 공급자 요청에 실린다', () => {
    assert.ok(I8.calls.some((c) => c.bodyText.includes(frame(0).slice(0, 16))), '프레임 데이터 없음');
  });
  const I8R = await run({ body: videoBody(8, 'simple', true), gemini: { mode: 'ok' } });
  t('유효 JPEG 영상 프레임 8장 → 200 · 공급자 호출 · 이미지 데이터 포함', () => {
    assert.equal(I8R.status, 200);
    assert.equal(I8R.out.ok, true);
    assert.ok(I8R.calls.length >= 1);
    assert.ok(I8R.calls.some((c) => c.bodyText.includes(REAL_FRAME_B64)), 'JPEG 데이터 없음');
  });
  for (const n of [6, 5]) {
    const Iv = await run({ body: videoBody(n, 'simple', true), gemini: { mode: 'ok' } });
    t('영상 프레임 ' + n + '장 → 200 · 공급자 호출', () => {
      assert.equal(Iv.status, 200);
      assert.equal(Iv.out.ok, true);
      assert.ok(Iv.calls.length >= 1);
    });
  }
  const I8D = await run({ body: videoBody(8, 'detailed', true), gemini: { mode: 'hang' }, groq: { mode: 'ok' } });
  t('상세 모드 영상 프레임도 헤지드·폴백 경로로 200 성공', () => {
    assert.equal(I8D.status, 200);
    assert.equal(I8D.out.ok, true);
    assert.ok(I8D.calls.length >= 1);
  });
}

/* ================================================================ B. 정상 텍스트 요청 회귀 */
console.log('\n[정상 텍스트 요청 — 시간 예산·헤지드·3단 폴백]');
const A = await run({ gemini: { mode: 'hang' }, groq: { mode: 'ok' } });
t('Gemini 무응답이어도 Groq 에 실제 요청이 간다', () => assert.ok((A.count.groq || 0) >= 1, 'groq 호출 0회'));
t('Groq 결과로 200 성공을 돌려준다', () => { assert.equal(A.out.ok, true); assert.equal(A.out.provider, 'groq'); });
t('전체 소요가 예산(110초) 안이다', () => assert.ok(A.elapsed <= 110, A.elapsed + '초'));
t('실패 문구에 맨 "budget" 이 아니라 사유가 남는다', () => assert.ok(!/groq budget/.test(String(A.out.detail || '')), String(A.out.detail || '')));
t('요청 본문이 6MB 가드를 넘지 않는다', () => assert.ok(A.calls.every((c) => c.bytes <= 6 * 1024 * 1024)));

const B = await run({ gemini: { mode: 'status', status: 429 }, groq: { mode: 'ok' } });
t('Gemini 429 즉시 실패 → Groq 성공', () => { assert.equal(B.out.ok, true); assert.equal(B.out.provider, 'groq'); });

const C = await run({ gemini: { mode: 'later_ok', ms: 25000 }, groq: { mode: 'hang' } });
t('Gemini 25초 응답 → (헤지드로 Groq 을 띄웠어도) Gemini 성공', () => {
  assert.equal(C.out.ok, true);
  assert.equal(C.out.provider, 'gemini');
  assert.equal(C.count.groq || 0, 1, '헤지드 Groq 시도 ' + (C.count.groq || 0) + '회');
  assert.ok(C.elapsed >= 25 && C.elapsed <= 26, C.elapsed + '초');
});

const D = await run({ gemini: { mode: 'hang' }, groq: { mode: 'status', status: 429 }, openrouter: { mode: 'ok' } });
t('Gemini·Groq 실패 → OpenRouter 까지 도달해 성공', () => { assert.equal(D.out.ok, true); assert.equal(D.out.provider, 'openrouter'); });

const E = await run({ gemini: { mode: 'hang' }, groq: { mode: 'status', status: 429 }, openrouter: { mode: 'status', status: 429 } });
t('전부 실패해도 200 + 빈 뼈대(fallback) 로 끝난다', () => { assert.equal(E.status ?? 200, 200); assert.equal(E.out.ok, false); assert.ok(E.out.fallback && E.out.fallback.phases.length === 3); });

const backupCall = A.calls.find((c) => c.kind === 'groq');
t('텍스트 요청 백업(Groq)은 이미지 없이 텍스트 프롬프트만 보낸다', () => {
  assert.ok(backupCall, 'groq 호출 없음');
  assert.equal((backupCall.bodyText.match(/data:image\//g) || []).length, 0, '이미지가 실렸다');
  assert.ok(backupCall.bodyText.includes('컨베이어 롤러 교체'), '작업명이 없다');
  assert.ok(backupCall.bodyText.includes('첨부된 사진이 없다'), '텍스트 전용 안내가 없다');
});

/* ---------------- 헤지드 요청(속도) ---------------- */
const F = await run({ gemini: { mode: 'hang' }, groq: { mode: 'ok' } });
t('헤지드: 기본값 9초에 Groq 을 띄워 바로 끝난다', () => {
  assert.equal(F.out.provider, 'groq');
  assert.equal(F.out.hedged, true);
  assert.ok(F.elapsed >= 8.5 && F.elapsed <= 9.5, F.elapsed + '초 걸림');
});
t('헤지드: 진 쪽(Gemini) 요청은 즉시 중단된다', () => {
  const g = F.calls.filter((c) => c.kind === 'gemini');
  assert.equal(g.length, 1, 'gemini 호출 ' + g.length + '회');
  assert.ok(g[0].aborted, 'Gemini 요청이 끊기지 않았다');
});

const G = await run({ gemini: { mode: 'later_ok', ms: 25000 }, groq: { mode: 'later_ok', ms: 20000 } });
t('헤지드: Groq 이 더 늦으면 Gemini 결과를 쓰고 Groq 은 끊는다', () => {
  assert.equal(G.out.provider, 'gemini', String(G.out.provider));
  assert.equal(G.out.ok, true);
  const gq = G.calls.filter((c) => c.kind === 'groq');
  assert.equal(gq.length, 1, 'groq 호출 ' + gq.length + '회');
  assert.ok(gq[0].aborted, 'Groq 요청이 끊기지 않았다');
  assert.ok(G.elapsed >= 24 && G.elapsed <= 26, G.elapsed + '초');
});

const H = await run({ gemini: { mode: 'later_ok', ms: 24000 }, groq: { mode: 'status', status: 429 } });
t('헤지드: Groq 이 429 면 Gemini 를 기다려 성공한다', () => {
  assert.equal(H.out.ok, true);
  assert.equal(H.out.provider, 'gemini');
  assert.ok(H.elapsed >= 23 && H.elapsed <= 25, H.elapsed + '초');
});

const I = await run({ gemini: { mode: 'hang' }, groq: { mode: 'ok' }, hedgeMs: 0 });
t('헤지드 끄기(JSA_HEDGE_MS=0) → 예전처럼 Gemini 단계가 끝난 뒤 Groq', () => {
  assert.equal(I.out.provider, 'groq');
  assert.ok(I.elapsed >= 25 && I.elapsed <= 29, I.elapsed + '초');
  assert.equal(I.out.hedged, undefined);
});

/* 2027-01-01 속도 진단(IMG_0422) — 상세 모드도 같은 9초에 Groq 을 띄운다(실측: Gemini 3.6-flash 상세 28.3초·45초 타임아웃, Groq 4.2~8.7초) */
const J = await run({ body: Object.assign({}, TEXT_BODY, { detailLevel: 'detailed' }), gemini: { mode: 'hang' }, groq: { mode: 'ok' } });
t('헤지드: 상세 모드도 9초에 Groq 을 띄워 바로 끝난다', () => {
  assert.equal(J.out.provider, 'groq');
  assert.equal(J.out.hedged, true);
  assert.ok(J.elapsed >= 8.5 && J.elapsed <= 9.6, J.elapsed + '초 걸림');
});

/* ================================================================ BYOK·실패 계약 */
console.log('\n[BYOK · 실패 계약 — 정상 텍스트 요청]');
{
  const K = await run({
    body: Object.assign({}, TEXT_BODY, { userKey: BYOK_OPENAI, fallbackToServer: false }),
    openai: { mode: 'status', status: 401 }, gemini: { mode: 'ok' }
  });
  t('BYOK(OpenAI) 401 · fallbackToServer=false → 200 user_key_failed · 서버 체인 0회', () => {
    assert.equal(K.status, 200);
    assert.equal(K.out.ok, false);
    assert.equal(K.out.error, 'user_key_failed');
    assert.equal(K.out.provider, 'user:openai');
    assert.equal(K.count.openai, 1);
    assert.equal((K.count.gemini || 0) + (K.count.groq || 0) + (K.count.openrouter || 0), 0, '서버 체인이 호출됐다');
  });
  t('BYOK 실패 응답에 키 원문이 없다', () => {
    assert.ok(JSON.stringify(K.out).indexOf(BYOK_OPENAI.apiKey) < 0);
    assert.ok(K.calls.find((c) => c.kind === 'openai').bodyText.indexOf(BYOK_OPENAI.apiKey) < 0, '요청 본문에 키가 들어갔다');
  });

  const L2 = await run({
    body: Object.assign({}, TEXT_BODY, { userKey: BYOK_OPENAI, fallbackToServer: true }),
    openai: { mode: 'status', status: 401 }, gemini: { mode: 'ok' }
  });
  t('BYOK 401 · fallbackToServer=true → 서버 체인으로 전환해 Gemini 성공 + userKeyWarning', () => {
    assert.equal(L2.out.ok, true);
    assert.ok(!L2.out.usedUserKey);
    assert.equal(L2.out.provider, 'gemini');
    assert.equal(L2.count.openai, 1);
    assert.ok(String(L2.out.userKeyWarning || '').indexOf('사이트 기본 AI로 자동 전환') >= 0);
  });

  const M = await run({
    body: Object.assign({}, TEXT_BODY, { userKey: { provider: 'gemini', apiKey: 'sec06-byok-gemini-synthetic-0002' } }),
    gemini: { mode: 'ok' }
  });
  t('BYOK(Gemini) 성공 → 200 user:gemini · 키는 헤더(x-goog-api-key)로만', () => {
    assert.equal(M.out.ok, true);
    assert.equal(M.out.usedUserKey, true);
    assert.equal(M.out.provider, 'user:gemini');
    const call = M.calls.find((c) => c.kind === 'gemini');
    assert.equal(String(call.headers['x-goog-api-key'] || ''), 'sec06-byok-gemini-synthetic-0002');
    assert.ok(call.bodyText.indexOf('sec06-byok-gemini-synthetic-0002') < 0, '키가 본문에 들어갔다');
  });
}

/* ================================================================ C. 정적 계약 */
console.log('\n[정적 계약 — 소스 상수]');
t('API 기본 헤지 대기값이 9초로 단축돼 있다', () => {
  const a = fs.readFileSync(HANDLER, 'utf8');
  assert.match(a, /JSA_HEDGE_MS == null \? 9000 :/);
  assert.match(a, /HEDGE_DETAILED_FACTOR\s*=\s*1\.0/);
  assert.match(fs.readFileSync(path.join(API_DIR, 'jsa-upgrade.js'), 'utf8'), /HEDGE_DETAILED_FACTOR\s*=\s*1\.0/);
  const u = fs.readFileSync(path.join(API_DIR, 'jsa-upgrade.js'), 'utf8');
  assert.match(u, /JSA_HEDGE_MS == null \? 9000 :/);
});

t('프론트 프레임 경량화(jsa-video.js — 1280px·품질 0.74·최대 20장)가 적용돼 있다', () => {
  /* Issue #34: 영상 프레임 추출이 js/jsa-video.js 로 분리되고, 장면 수가 길이·모드에 따라 최대 20장으로 조정됐다. */
  const src = fs.readFileSync(path.join(HERE, '..', 'js', 'jsa-video.js'), 'utf8');
  assert.match(src, /maxSide:\s*1280\b/);
  assert.match(src, /quality:\s*0\.74\b/);
  assert.match(src, /maxFrames:\s*20\b/);
  assert.match(src, /minFrames:\s*2\b/);
  assert.match(src, /function pickCount\(duration, want, mode\)/);
  const gen = fs.readFileSync(path.join(HERE, '..', 'js', 'jsa.js'), 'utf8');
  assert.match(gen, /maxSidePx:\s*1280\b/, '일반 사진 경로(1280px)는 그대로여야 한다');
  const html = fs.readFileSync(path.join(HERE, '..', 'jsa.html'), 'utf8');
  assert.match(html, /jsa-video\.js\?v=[0-9]{8}-[a-z0-9-]+/, '스크립트 캐시 버스트');
});

console.log('\n' + (failed ? '✘ 실패 ' + failed + ' / 통과 ' + passed : '✔ 전체 통과 ' + passed));
process.exit(failed ? 1 : 0);
