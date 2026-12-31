'use strict';
/* ============================================================================
   BYOK (Bring Your Own Key) — 사용자가 브라우저에서 보내온 본인 AI 키로 1순위 호출
   api/jsa-analyze.js · api/hse-agent.js 공용 모듈 (경로가 아니므로 API 라우트 아님)

   · 키는 이 요청을 처리하는 동안에만 메모리에 있고 어디에도 저장하지 않는다.
   · 키 문자열은 로그·응답·에러 메시지·detail 에 남기지 않는다(redact 로 한 번 더 지운다).
   · 키가 잘못됐거나(401·403) 한도를 넘었으면(429) kind 로 구분해 한국어 안내 문구를 만든다.
   · 서버 기본 키로의 자동 전환은 기본값이 '꺼짐'(false)이다. 사용자가 요청에서
     fallbackToServer:true 를 명시한 경우에만 서버 체인으로 넘어간다.
   ========================================================================== */

const HTTP400 = require('./_gemini-http400-retry');
const RESPONSE = require('./_safe-ai-response');
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const OPENAI_ENDPOINT = 'https://api.openai.com/v1/chat/completions';
const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_REFERER = process.env.OPENROUTER_REFERER || 'https://hse-hub-mu.vercel.app';
const CHAT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const PROVIDERS = ['gemini', 'openai', 'groq', 'openrouter'];
const LABELS = { gemini: 'Google Gemini', openai: 'OpenAI', groq: 'Groq', openrouter: 'OpenRouter' };

/* Issue #34 HSE-JSA-EXPLICIT-AI-ROUTE-01 — 클라이언트가 명시한 AI 경로.
   'free' : 사이트 기본 무료 AI — userKey 가 함께 와도 절대 사용하지 않는다.
   'byok' : 개인 API 키 — 유효한 userKey 가 없으면 호출자가 명시적 오류로 처리한다.
   'byos' : 개인 구독 로그인 — 공식 승인 전까지 사용 불가(키 사용 안 함).
   값이 없으면 구버전 클라이언트(레거시: userKey 가 있으면 BYOK)로 본다. */
function routeOf(body) {
  const r = String((body && body.aiRoute) || '').trim().toLowerCase();
  if (r === 'free' || r === 'byok' || r === 'byos') return r;
  return '';
}
/* 정제된 실패 범주 enum — 비밀값·제공자 원문을 넣지 않는다. */
function userKeyFailureCategory(kind) {
  const k = String(kind || '');
  const safe = ['auth', 'quota', 'timeout', 'error'].indexOf(k) >= 0 ? k : 'error';
  return 'byok_' + safe;
}

/* 용도별 모델 후보 — 앞에서부터 시도하고 실패하면 다음 모델로 넘어간다.
   vision: 사진(멀티모달) + JSON 스키마/JSON 출력, text: 법령 근거 정리(마크다운) */
const MODELS = {
  gemini: {
    vision: ['gemini-3.6-flash', 'gemini-3.5-flash-lite'],
    text: ['gemini-3.6-flash', 'gemini-3.5-flash-lite']
  },
  openai: {
    vision: ['gpt-4o-mini', 'gpt-4o'],
    text: ['gpt-4o-mini', 'gpt-4o']
  },
  groq: {
    vision: ['qwen/qwen3.8-27b'],
    text: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']
  },
  openrouter: {
    vision: ['google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-26b-a4b-it:free'],
    text: ['google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-super-vl:free']
  }
};

function label(provider) { return LABELS[provider] || provider || 'AI'; }

function modelsFor(provider, purpose) {
  const p = MODELS[provider] || MODELS.gemini;
  return (p[purpose === 'vision' ? 'vision' : 'text'] || p.text).slice();
}

/* 요청 본문에서 userKey 를 꺼내 검증한다. 형식이 틀리면 null(서버 기본 AI로 처리). */
function readUserKey(body) {
  const route = routeOf(body);
  if (route === 'free' || route === 'byos') return null;   /* 무료 경로·미승인 BYOS 에서는 저장 키를 쓰지 않는다 */
  const raw = body && body.userKey;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const provider = String(raw.provider || '').trim().toLowerCase();
  if (PROVIDERS.indexOf(provider) < 0) return null;
  const apiKey = String(raw.apiKey || '').trim();
  /* 키 모양은 공급자마다 다르다 — 공백·과도한 길이만 막는다 */
  if (apiKey.length < 8 || apiKey.length > 512 || /\s/.test(apiKey)) return null;
  const asked = (body && body.fallbackToServer !== undefined) ? body.fallbackToServer : raw.fallbackToServer;
  return {
    provider: provider,
    apiKey: apiKey,
    /* 기본값은 '자동 전환 안 함'(false). 사용자가 화면에서 명시적으로 켠 경우에만 서버 키로 넘어간다. */
    fallbackToServer: asked === true && raw.fallbackToServer !== false && body.fallbackToServer !== false
  };
}

/* 에러 문구·detail 에서 키 문자열을 지운다(공급자가 메시지에 키 일부를 되돌려 주는 경우 방어) */
function redact(text, apiKey) {
  let s = String(text == null ? '' : text);
  if (apiKey && apiKey.length >= 8) {
    const esc = apiKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp(esc, 'g'), '••••');
  }
  s = s.replace(/AIza[0-9A-Za-z_\-]{10,}/g, '••••')
    .replace(/sk-or-[A-Za-z0-9_\-]{8,}/g, '••••')
    .replace(/sk-[A-Za-z0-9_\-]{8,}/g, '••••')
    .replace(/gsk_[A-Za-z0-9_\-]{8,}/g, '••••')
    .replace(/([?&]key=)[^&\s]+/gi, '$1••••');
  return s;
}

/* 공급자 응답을 '키 문제(auth) / 한도(quota) / 기타(error)' 로 나눈다 */
function classify(status, msg) {
  const m = String(msg || '');
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'quota';
  if (/API_KEY_INVALID|API key not valid|invalid[_ -]?api[_ -]?key|incorrect api key|unauthorized|authentication/i.test(m)) return 'auth';
  if (/quota|rate limit|exceeded your current quota|billing/i.test(m)) return 'quota';
  return 'error';
}

/* 사용자에게 보여 줄 한국어 안내 — 내 키가 실패하면 항상 이 문구를 쓴다 */
function messageFor(kind, provider) {
  const who = label(provider);
  if (kind === 'auth') {
    return '입력하신 ' + who + ' API 키를 확인해 주세요. 키가 올바르지 않아 요청이 거부되었습니다. (401)';
  }
  if (kind === 'quota') {
    return '입력하신 ' + who + ' API 키의 요청 한도를 초과했습니다. 잠시 뒤 다시 시도하거나 결제·한도 설정을 확인해 주세요. (429)';
  }
  if (kind === 'timeout') {
    return '입력하신 ' + who + ' 키 요청이 시간 안에 끝나지 않았습니다. 잠시 뒤 다시 시도해 주세요.';
  }
  return '입력하신 ' + who + ' API 키로 요청하지 못했습니다. 키와 모델 사용 권한을 확인해 주세요.';
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

/* ------------------------------- Gemini (generateContent) -------------------------------
   images: [{ mimeType, data(base64) }] · schema: responseSchema (JSA JSON 스키마) */
async function callGemini(opts) {
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, opts.timeoutMs);
  const parts = [];
  if (opts.prompt) parts.push({ text: String(opts.prompt) });
  (opts.images || []).forEach(function (im) {
    if (im && im.label) parts.push({ text: '[사진 파일명: ' + im.label + ']' });
    if (im && im.data) parts.push({ inlineData: { mimeType: im.mimeType || 'image/jpeg', data: im.data } });
  });
  const baseGen = { temperature: 0.25, topP: 0.9, maxOutputTokens: opts.maxTokens || 4096 };
  let gen = Object.assign({}, baseGen);
  if (opts.schema) {
    gen.responseMimeType = 'application/json';
    gen.responseSchema = opts.schema;
  }
  if (!/-lite/.test(opts.model)) gen.thinkingConfig = { thinkingLevel: 'low' };
  const send = async function (generationConfig) {
    const res = await fetch(GEMINI_ENDPOINT + '/' + opts.model + ':generateContent', {
      method: 'POST', redirect: 'error',
      /* SEC-06 — BYOK 키는 인증 헤더(x-goog-api-key)로만 보낸다. URL 쿼리에 넣으면 접속 로그에 남는다. */
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
      signal: ctl.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: String(opts.system || '') }] },
        contents: [{ role: 'user', parts: parts }],
        generationConfig: generationConfig
      })
    });
    const text = await res.text();
    let j = {};
    try { j = JSON.parse(text); } catch (e) { j = {}; }
    return { res: res, j: j, rawText: text };
  };
  try {
    let r = await send(gen);
    /* 오류 인식형 400 정책: 명시적으로 거절된 옵션만 제거해 최대 2회(매번 payload 변경).
       일반 400·사유 미상 400 → 재시도 0. 같은 payload 재전송 금지. */
    const sentConfigs = new Set([JSON.stringify(gen)]);
    for (let retryN = 0; r.res.status === 400 && retryN < 2; retryN++) {
      const next = HTTP400.nextGenerationConfigOn400(gen, r.j, r.rawText);
      if (!next) break;
      const nextKey = JSON.stringify(next);
      if (sentConfigs.has(nextKey)) break;
      sentConfigs.add(nextKey);
      gen = next;
      r = await send(gen);
    }
    if (!r.res.ok) {
      const msg = (r.j && r.j.error && r.j.error.message) || '';
      return { ok: false, status: r.res.status, kind: classify(r.res.status, msg), reason: 'provider_http_error', model: opts.model };
    }
    const cand = ((r.j.candidates || [])[0]) || {};
    const outParts = (cand.content && cand.content.parts) || [];
    const out = outParts.map(function (p) { return p.text || ''; }).join('').trim();
    if (!out) {
      const why = (r.j.promptFeedback && r.j.promptFeedback.blockReason) || cand.finishReason || 'empty';
      return { ok: false, status: 200, kind: 'error', reason: 'provider_empty', model: opts.model };
    }
    if(RESPONSE.hasCredential(out,opts.apiKey))return {ok:false,status:200,kind:'error',reason:'provider_response_blocked'};
    return { ok: true, text: out, model: opts.model, truncated: cand.finishReason === 'MAX_TOKENS' };
  } catch (e) {
    const aborted = ctl.signal.aborted;
    return { ok: false, status: 0, kind: aborted ? 'timeout' : 'error', reason: aborted ? 'timeout' : 'provider_transport_error', model: opts.model };
  } finally {
    clearTimeout(timer);
  }
}

/* --------------------- OpenAI 호환 chat/completions (OpenAI·Groq·OpenRouter) --------------------- */
async function callChat(opts) {
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, opts.timeoutMs);
  const content = [{ type: 'text', text: String(opts.prompt || '') }];
  (opts.images || []).forEach(function (im) {
    if (im && im.label) content.push({ type: 'text', text: '[사진 파일명: ' + im.label + ']' });
    if (im && im.data) content.push({ type: 'image_url', image_url: { url: 'data:' + (im.mimeType || 'image/jpeg') + ';base64,' + im.data } });
  });
  const body = {
    model: opts.model,
    messages: [
      { role: 'system', content: String(opts.system || '') },
      { role: 'user', content: content }
    ],
    temperature: 0.25,
    top_p: 0.9,
    max_tokens: opts.maxTokens || 4096
  };
  if (opts.provider === 'openai' && opts.jsonMode) body.response_format = { type: 'json_object' };
  const headers = Object.assign({
    'Content-Type': 'application/json',
    'User-Agent': CHAT_USER_AGENT,
    Authorization: 'Bearer ' + opts.apiKey
  }, opts.headers || {});
  try {
    const res = await fetch(opts.endpoint, {
      method: 'POST', redirect: 'error', headers: headers, signal: ctl.signal, body: JSON.stringify(body)
    });
    const text = await res.text();
    let j = {};
    try { j = JSON.parse(text); } catch (e) { j = {}; }
    if (!res.ok) {
      const err = (j && j.error) || {};
      const msg = typeof err === 'string' ? err : (err.message || err.code || '');
      return { ok: false, status: res.status, kind: classify(res.status, msg), reason: 'provider_http_error', model: opts.model };
    }
    const ch = ((j && j.choices) || [])[0] || {};
    const out = String((ch.message && ch.message.content) || '').trim();
    if (!out) return { ok: false, status: 200, kind: 'error', reason: 'provider_empty', model: opts.model };
    if(RESPONSE.hasCredential(out,opts.apiKey))return {ok:false,status:200,kind:'error',reason:'provider_response_blocked'};
    return { ok: true, text: out, model: opts.model, truncated: ch.finish_reason === 'length' };
  } catch (e) {
    const aborted = ctl.signal.aborted;
    return { ok: false, status: 0, kind: aborted ? 'timeout' : 'error', reason: aborted ? 'timeout' : 'provider_transport_error', model: opts.model };
  } finally {
    clearTimeout(timer);
  }
}

/* 공급자 하나 호출 — provider 에 맞는 엔드포인트·헤더를 고른다 */
function callProvider(opts) {
  const base = {
    apiKey: opts.apiKey,
    model: opts.model,
    system: opts.system,
    prompt: opts.prompt,
    images: opts.images || [],
    maxTokens: opts.maxTokens,
    timeoutMs: opts.timeoutMs
  };
  if (opts.provider === 'gemini') return callGemini(Object.assign(base, { schema: opts.schema }));
  if (opts.provider === 'openai') return callChat(Object.assign(base, { provider: 'openai', endpoint: OPENAI_ENDPOINT, jsonMode: !!opts.jsonMode }));
  if (opts.provider === 'groq') return callChat(Object.assign(base, { provider: 'groq', endpoint: GROQ_ENDPOINT }));
  return callChat(Object.assign(base, {
    provider: 'openrouter',
    endpoint: OPENROUTER_ENDPOINT,
    headers: { 'HTTP-Referer': OPENROUTER_REFERER, 'X-Title': 'HSE-Hub' }
  }));
}

module.exports = {
  PROVIDERS: PROVIDERS,
  label: label,
  modelsFor: modelsFor,
  readUserKey: readUserKey,
  routeOf: routeOf,
  userKeyFailureCategory: userKeyFailureCategory,
  redact: redact,
  classify: classify,
  messageFor: messageFor,
  callProvider: callProvider,
  sleep: sleep
};
