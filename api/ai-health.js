'use strict';
/* ============================================================================
   API — POST /api/ai-health
   무료 AI 3단 백업 체인(Gemini → Groq → OpenRouter)의 설정·응답 상태 점검

   보안 원칙
   · AI_HEALTH_KEY 환경변수가 없으면 이 엔드포인트는 아예 비활성(503)이며,
     설정 여부·모델명 등 어떤 정보도 돌려주지 않는다. 코드에 기본 키를 두지 않는다.
   · 인증은 POST + 요청 헤더(x-ai-health-key 또는 Authorization: Bearer …)로만 받는다.
     쿼리 문자열(?key=…)은 URL·프록시 로그에 남으므로 받지 않는다.
   · 인증에 성공하기 전에는 제공자 설정 여부·모델명·환경 정보를 한 글자도 반환하지 않는다.
   · 호출 횟수 제한(IP 기준)과 인증 실패 로깅(비밀값 제외)을 둔다.

   · body.ping = true : 각 제공자에 아주 짧은 요청을 실제로 보내 응답 여부·지연을 확인한다.
     무료 한도를 조금 쓰므로 관리자 확인용이다.
   ========================================================================== */

const RL = require('./_ratelimit');
const RESPONSE = require('./_safe-ai-response');
const FMG = require('./_free-model-guard');

const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const GEMINI_MODELS = process.env.GEMINI_MODEL
  ? [process.env.GEMINI_MODEL]
  : ['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];
const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || 'nvidia/nemotron-3.5-super-vl:free';
const OPENROUTER_REFERER = process.env.OPENROUTER_REFERER || 'https://hse-hub-mu.vercel.app';
const CHAT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PING_PROMPT = '한국어로 "정상"이라고만 답하라.';

async function pingGemini() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { configured: false, ok: false, reason: 'no_key' };
  const model = SELECTED_GEMINI_MODELS[0];
  const started = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const res = await fetch(GEMINI_ENDPOINT + '/' + model + ':generateContent', {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json','x-goog-api-key':key },
      signal: ctl.signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: PING_PROMPT }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 32 }
      })
    });
    const j = await res.json().catch(() => ({}));
    const text = (((j.candidates || [])[0] || {}).content || {}).parts || [];
    return {
      configured: true, ok: res.ok && text.length > 0, status: res.status, model: model,
      ms: Date.now() - started,
      reason: res.ok ? '' : 'provider_http_error'
    };
  } catch (e) {
    return { configured: true, ok: false, status: 0, model: model, ms: Date.now() - started, reason: ctl.signal.aborted ? 'timeout' : 'provider_transport_error' };
  } finally {
    clearTimeout(timer);
  }
}

async function pingOpenAiCompatible(opts) {
  if (!opts.key) return { configured: false, ok: false, reason: 'no_key' };
  const started = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const res = await fetch(opts.endpoint, {
      method: 'POST', redirect: 'error',
      headers: Object.assign({
        'Content-Type': 'application/json',
        'User-Agent': CHAT_USER_AGENT,
        Authorization: 'Bearer ' + opts.key
      }, opts.headers || {}),
      signal: ctl.signal,
      body: JSON.stringify({
        model: opts.model,
        messages: [{ role: 'user', content: PING_PROMPT }],
        temperature: 0,
        max_tokens: opts.maxTokens || 256
      })
    });
    const j = await res.json().catch(() => ({}));
    const ch = (j.choices || [])[0] || {};
    const text = String((ch.message && ch.message.content) || '').trim();
    return {
      configured: true, ok: res.ok && text.length > 0, status: res.status, model: opts.model,
      ms: Date.now() - started,
      reason: res.ok ? (text ? '' : 'provider_empty') : 'provider_http_error'
    };
  } catch (e) {
    return { configured: true, ok: false, status: 0, model: opts.model, ms: Date.now() - started, reason: ctl.signal.aborted ? 'timeout' : 'provider_transport_error' };
  } finally {
    clearTimeout(timer);
  }
}

/* [FREE-MODEL-GUARD] 공용(서버 키) 경로 무료 모델 허용목록 가드 — fail-closed.
   환경변수 override(GEMINI_MODEL·GROQ_MODEL·OPENROUTER_MODEL)가 승인된 무료 모델이
   아니면 어떤 제공자도 ping 하지 않고 free_model_not_allowed 로 거부한다.
   허용된 override 는 canonical 모델 하나만 선택하고, 미설정이면 기본 목록도
   허용목록 안의 canonical 모델만 사용한다(옛 Gemini 별칭 중복 제거). */
const FREE_CFG = FMG.resolveSharedModels({
  gemini: { env: 'GEMINI_MODEL', raw: process.env.GEMINI_MODEL, purpose: 'gemini', defaults: GEMINI_MODELS },
  groq: { env: 'GROQ_MODEL', raw: process.env.GROQ_MODEL, purpose: 'groqText', defaults: [GROQ_MODEL] },
  openrouter: { env: 'OPENROUTER_MODEL', raw: process.env.OPENROUTER_MODEL, purpose: 'openrouterText', defaults: [OPENROUTER_MODEL] }
});
const FREE_MODEL_CONFIG_ERROR = FREE_CFG.errors;
const SELECTED_GEMINI_MODELS = FREE_CFG.models.gemini;
const SELECTED_GROQ_MODEL = FREE_CFG.models.groq[0] || '';
const SELECTED_OPENROUTER_MODEL = FREE_CFG.models.openrouter[0] || '';

module.exports = async function handler(req, res) {
  const responseGuard=RESPONSE.protect(res);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  /* 관리자 전용 — 교차 출처 브라우저 호출을 열어 두지 않는다(Access-Control-Allow-Origin 없음) */

  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    res.status(405).json({ ok: false, error: 'method_not_allowed', message: 'POST 로 호출하세요.' });
    return;
  }

  /* 1) 키 미설정 → 기능 자체를 끈다. 어떤 설정 정보도 노출하지 않는다. */
  if (!RL.adminKey()) {
    res.status(503).json({ ok: false, error: 'disabled', message: 'AI 상태 점검 기능이 설정되지 않았습니다.' });
    return;
  }

  /* 2) 인증 전 레이트리밋 */
  const g = RL.guard(req, res, 'ai-health');
  if (!g.ok) return;

  /* 3) 인증 — 헤더만. 실패는 사유만 남기고 값은 남기지 않는다. */
  if (!RL.adminAuthorized(req)) {
    const why = String((req.headers || {})['x-ai-health-key'] || (req.headers || {}).authorization) ? 'bad_key' : 'missing_key';
    RL.authFailure(req, res, why);
    return;
  }

  /* 4) 인증 성공 이후에만 본문을 읽고 설정·모델·핑 결과를 돌려준다. */
  const rb = await RL.readBody(req, 'ai-health');
  if (!rb.ok) {
    res.status(413).json({ ok: false, error: 'payload_too_large', message: '요청 본문이 너무 큽니다.' });
    return;
  }
  const body = rb.body || {};
    responseGuard.addKey(body && body.userKey && body.userKey.apiKey);
  /* [FREE-MODEL-GUARD] 승인 목록 밖 모델 설정 — 제공자 호출 0으로 즉시 거부 */
  if (FREE_MODEL_CONFIG_ERROR) {
    res.status(200).json(FMG.blockedPayload(FREE_MODEL_CONFIG_ERROR, 'AI 상태 점검'));
    return;
  }
  const configured = {
    gemini: !!process.env.GEMINI_API_KEY,
    groq: !!process.env.GROQ_API_KEY,
    openrouter: !!process.env.OPENROUTER_API_KEY
  };

  if (body.ping !== true && String(body.ping || '') !== '1') {
    res.status(200).json({
      ok: true,
      chain: ['gemini', 'groq', 'openrouter', 'builtin'],
      configured: configured,
      models: { gemini: SELECTED_GEMINI_MODELS, groq: SELECTED_GROQ_MODEL, openrouter: SELECTED_OPENROUTER_MODEL },
      hint: 'POST 본문 {"ping": true} 로 실제 응답까지 확인합니다.'
    });
    return;
  }

  const [gemini, groq, openrouter] = await Promise.all([
    pingGemini(),
    pingOpenAiCompatible({
      endpoint: GROQ_ENDPOINT, key: process.env.GROQ_API_KEY, model: SELECTED_GROQ_MODEL,
      maxTokens: 256
    }),
    pingOpenAiCompatible({
      endpoint: OPENROUTER_ENDPOINT, key: process.env.OPENROUTER_API_KEY, model: SELECTED_OPENROUTER_MODEL,
      maxTokens: 2000,
      headers: { 'HTTP-Referer': OPENROUTER_REFERER, 'X-Title': 'HSE-Hub' }
    })
  ]);
  res.status(200).json({
    ok: !!(gemini.ok || groq.ok || openrouter.ok),
    configured: configured,
    providers: { gemini: gemini, groq: groq, openrouter: openrouter },
    checkedAt: new Date().toISOString()
  });
};

module.exports.config = { maxDuration: 30 };
