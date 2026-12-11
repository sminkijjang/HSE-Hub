'use strict';
/* ============================================================================
   API — GET /api/ai-health
   무료 AI 3단 백업 체인(Gemini → Groq → OpenRouter)의 설정·응답 상태 점검

   · 기본 호출: 어떤 제공자의 키가 서버에 설정돼 있는지만 알려준다(키 값은 절대 반환하지 않는다).
   · ?ping=1 : 각 제공자에 아주 짧은 요청을 실제로 보내 200 응답 여부·지연을 확인한다.
     무료 한도를 조금 쓰므로 관리자 확인용으로만 쓴다(?key= 필요).
   ========================================================================== */

const ADMIN_KEY = process.env.AI_HEALTH_KEY || 'HseAdmin26';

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
  const model = GEMINI_MODELS[0];
  const started = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const res = await fetch(GEMINI_ENDPOINT + '/' + model + ':generateContent?key=' + key, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
      reason: res.ok ? '' : String(((j.error || {}).message) || '').slice(0, 120)
    };
  } catch (e) {
    return { configured: true, ok: false, status: 0, model: model, ms: Date.now() - started, reason: ctl.signal.aborted ? 'timeout' : String((e && e.message) || e).slice(0, 120) };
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
      method: 'POST',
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
      reason: res.ok ? (text ? '' : String(ch.finish_reason || 'empty')) : String((((j.error || {}).message) || '')).slice(0, 120)
    };
  } catch (e) {
    return { configured: true, ok: false, status: 0, model: opts.model, ms: Date.now() - started, reason: ctl.signal.aborted ? 'timeout' : String((e && e.message) || e).slice(0, 120) };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'method_not_allowed', message: 'GET 으로 호출하세요.' });
    return;
  }
  const q = (req.query || {});
  const configured = {
    gemini: !!process.env.GEMINI_API_KEY,
    groq: !!process.env.GROQ_API_KEY,
    openrouter: !!process.env.OPENROUTER_API_KEY
  };
  if (String(q.ping || '') !== '1') {
    res.status(200).json({
      ok: true,
      chain: ['gemini', 'groq', 'openrouter', 'builtin'],
      configured: configured,
      models: { gemini: GEMINI_MODELS, groq: GROQ_MODEL, openrouter: OPENROUTER_MODEL },
      hint: '?ping=1&key=관리자코드 로 실제 응답까지 확인합니다.'
    });
    return;
  }
  if (String(q.key || '') !== ADMIN_KEY) {
    res.status(401).json({ ok: false, error: 'unauthorized', message: '관리자 확인 코드가 필요합니다.' });
    return;
  }
  const [gemini, groq, openrouter] = await Promise.all([
    pingGemini(),
    pingOpenAiCompatible({
      endpoint: GROQ_ENDPOINT, key: process.env.GROQ_API_KEY, model: GROQ_MODEL,
      maxTokens: 256
    }),
    pingOpenAiCompatible({
      endpoint: OPENROUTER_ENDPOINT, key: process.env.OPENROUTER_API_KEY, model: OPENROUTER_MODEL,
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
