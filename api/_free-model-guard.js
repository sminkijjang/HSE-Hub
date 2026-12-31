'use strict';
/* ============================================================================
   FREE-MODEL GUARD — 공용(서버 키) 경로 전용 무료 모델 허용목록 (fail-closed)

   목적
     · api/ai-health.js · api/hse-agent.js · api/jsa-upgrade.js ·
       api/jsa-standard-analyze.js 의 공용(서버 환경변수 키) 경로에서만 쓰는
       모델 override 를 무료 승인 목록과 정확히 대조한다.
     · 유효하지 않거나(공백 포함 표기 이상) 오래됐거나(deprecated/단종) 알 수 없는
       override 가 오면 어떤 제공자도 호출하지 않는다(no paid/unverified dispatch).
     · 사용자가 직접 보낸 본인 키(BYOK) 경로는 이 가드의 대상이 아니다 — 기존
       명시적 사용자 키 계약(api/_byok.js)을 그대로 보존한다.
     · 새로운 유료 폴백을 추가하지 않는다. 허용 목록 밖 모델은 빈 배열(호출 0) 또는
       요청 거부로만 처리한다.

   주의
     · 여기 목록은 모델 '이름' 기준이다. 같은 이름이라도 계정의 무료 등급 자격은
       별도로 확인해야 하는 전제 조건이며, 이 목록이 무료 사용을 보증하지 않는다.
     · deprecated Gemini 별칭(gemini-3.5-flash)은 정규 이름(gemini-3.6-flash) 하나로만
       합쳐 dispatch 한다(중복 호출 0, 옛 이름 직접 호출 0).
   ========================================================================== */

/* 앞뒤 공백 제거 — 공백만 있는 값은 '미설정'으로 본다. */
function cleanModelEnv(v) {
  const s = v == null ? '' : String(v).trim();
  return s || '';
}

const GEMINI_MODEL_ALIASES = { 'gemini-3.5-flash': 'gemini-3.6-flash' };
function canonicalGeminiModel(v) {
  const s = cleanModelEnv(v);
  return GEMINI_MODEL_ALIASES[s] || s;
}

/* 정규 무료 모델 목록 — jsa-analyze.js(PR #77/#78)의 R2/R3 허용목록과 같은 기준. */
const GEMINI_FREE_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];
/* Groq 비전 자리에는 비전 무료 모델만. */
const GROQ_VISION_FREE_MODELS = ['qwen/qwen3.8-27b'];
/* Groq 텍스트 자리 — 활성 무료 텍스트 모델만(단종 llama-3.3-70b-versatile 제외). */
const GROQ_TEXT_FREE_MODELS = ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
/* OpenRouter 비전 자리 — 비전 :free 3종만(텍스트 전용 :free 제외). */
const OPENROUTER_VISION_FREE_MODELS = [
  'nvidia/nemotron-3.5-super-vl:free',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free'
];
/* OpenRouter 텍스트 자리 — 비전 :free 3종 + 텍스트 :free 1종. */
const OPENROUTER_TEXT_FREE_MODELS = OPENROUTER_VISION_FREE_MODELS.concat(['meta-llama/llama-3.3-70b-instruct:free']);

const ALLOWLISTS = {
  gemini: GEMINI_FREE_MODELS,
  groqVision: GROQ_VISION_FREE_MODELS,
  groqText: GROQ_TEXT_FREE_MODELS,
  openrouterVision: OPENROUTER_VISION_FREE_MODELS,
  openrouterText: OPENROUTER_TEXT_FREE_MODELS
};

function allowlistFor(purpose) {
  const list = ALLOWLISTS[purpose];
  if (!list) throw new Error('unknown free-model purpose: ' + purpose);
  return list;
}

/* [R2] 불변 정규 기본값 — process.env 와 완전히 분리한 Object.freeze 상수.
   라우트는 override 원값(process.env.X)만 raw 로 넘기고, override 가 없거나 공백만
   있을 때 쓰는 기본값은 항상 이 표의 승인 모델만 쓴다.
   (예전에는 각 라우트가 env 에서 파생한 목록을 defaults 로 넘겨서, '   ' 같은
    공백 전용 override 가 ['   '] → 필터 후 [] 로 비어 버리는 경계 결함이 있었다.) */
const ROUTE_DEFAULTS = Object.freeze({
  'ai-health': Object.freeze({
    gemini: Object.freeze(['gemini-3.6-flash', 'gemini-3.5-flash-lite']),
    groq: Object.freeze(['openai/gpt-oss-120b']),
    openrouter: Object.freeze(['nvidia/nemotron-3.5-super-vl:free'])
  }),
  'hse-agent': Object.freeze({
    gemini: Object.freeze(['gemini-3.6-flash', 'gemini-3.5-flash-lite']),
    groq: Object.freeze(['openai/gpt-oss-120b', 'openai/gpt-oss-20b']),
    openrouter: Object.freeze(['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free'])
  }),
  'jsa-upgrade': Object.freeze({
    gemini: Object.freeze(['gemini-3.6-flash', 'gemini-3.5-flash-lite']),
    groq: Object.freeze(['qwen/qwen3.8-27b']),
    openrouter: Object.freeze(['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free'])
  }),
  'jsa-standard-analyze': Object.freeze({
    gemini: Object.freeze(['gemini-3.6-flash', 'gemini-3.5-flash-lite']),
    /* main 기본값 llama-3.3-70b-versatile 은 단종(승인 목록 밖)이라 승인 기본값이 없다 → Groq 건너뜀.
       PR #80 이 병합돼 기본값이 qwen/qwen3.8-27b 로 바뀌면 이 자리도 ['qwen/qwen3.8-27b'] 로 갱신한다. */
    groq: Object.freeze([]),
    openrouter: Object.freeze(['meta-llama/llama-3.3-70b-instruct:free'])
  })
});

const ROUTE_ENV = Object.freeze({
  'ai-health': Object.freeze({ gemini: 'GEMINI_MODEL', groq: 'GROQ_MODEL', openrouter: 'OPENROUTER_MODEL' }),
  'hse-agent': Object.freeze({ gemini: 'GEMINI_MODEL', groq: 'GROQ_MODEL', openrouter: 'OPENROUTER_MODEL' }),
  'jsa-upgrade': Object.freeze({ gemini: 'JSA_MODEL', groq: 'JSA_GROQ_MODEL', openrouter: 'JSA_OPENROUTER_MODEL' }),
  'jsa-standard-analyze': Object.freeze({ gemini: 'JSA_STD_MODEL', groq: 'JSA_STD_GROQ_MODEL', openrouter: 'JSA_STD_OPENROUTER_MODEL' })
});

const ROUTE_PURPOSES = Object.freeze({
  'ai-health': Object.freeze({ gemini: 'gemini', groq: 'groqText', openrouter: 'openrouterText' }),
  'hse-agent': Object.freeze({ gemini: 'gemini', groq: 'groqText', openrouter: 'openrouterText' }),
  'jsa-upgrade': Object.freeze({ gemini: 'gemini', groq: 'groqVision', openrouter: 'openrouterVision' }),
  'jsa-standard-analyze': Object.freeze({ gemini: 'gemini', groq: 'groqText', openrouter: 'openrouterText' })
});

/* 빈 선택 모델을 dispatch 진입점이 명시적으로 건너뛸 때 쓰는 사유 토큰. */
const NO_APPROVED_MODEL = 'no_approved_model';

/* override 원값 → canonical 값(문자열). 빈 값은 ''(미설정). Gemini 만 별칭 정규화. */
function canonicalFor(purpose, raw) {
  const v = cleanModelEnv(raw);
  if (!v) return '';
  return purpose === 'gemini' ? canonicalGeminiModel(v) : v;
}

/* 기본 목록도 허용목록 안의 canonical 모델만 남긴다(중복 제거).
   목록 밖 기본값은 dispatch 되지 않는다(fail-closed). */
function filterDefaultModels(purpose, defaults) {
  const allow = allowlistFor(purpose);
  const out = [];
  (Array.isArray(defaults) ? defaults : []).forEach(function (d) {
    const v = canonicalFor(purpose, d);
    if (v && allow.indexOf(v) >= 0 && out.indexOf(v) < 0) out.push(v);
  });
  return out;
}

/* 라우트 하나의 공용 모델 설정을 판정한다.
   spec = {
     gemini:     { env, raw, purpose: 'gemini',             defaults: [...] },
     groq:       { env, raw, purpose: 'groqVision'|'groqText', defaults: [...] },
     openrouter: { env, raw, purpose: 'openrouterVision'|'openrouterText', defaults: [...] }
   }
   반환 { errors: null | ['ENV_NAME', ...], models: { gemini: [...], groq: [...], openrouter: [...] } }
   - override 가 있으면: 승인 목록과 정확히 일치할 때만 그 canonical 모델 1개.
     목록 밖이면 errors 에 env '이름'만 남기고 models 는 빈 배열.
   - override 가 없으면: 기본 목록을 canonical + 허용목록 필터로만 남긴다. */
function resolveSharedModels(spec) {
  const errors = [];
  const models = { gemini: [], groq: [], openrouter: [] };
  ['gemini', 'groq', 'openrouter'].forEach(function (slot) {
    const f = spec && spec[slot];
    if (!f) return;
    const allow = allowlistFor(f.purpose);
    const raw = cleanModelEnv(f.raw);
    if (raw !== '') {
      const v = canonicalFor(f.purpose, raw);
      if (allow.indexOf(v) < 0) {
        errors.push(String(f.env || slot));
        models[slot] = [];
      } else {
        models[slot] = [v];
      }
    } else {
      models[slot] = filterDefaultModels(f.purpose, f.defaults);
    }
  });
  ['gemini', 'groq', 'openrouter'].forEach(function (slot) { Object.freeze(models[slot]); });
  return { errors: errors.length ? errors : null, models: models };
}

/* 라우트 하나의 공용 모델 설정을 판정한다(kind별 env 이름·용도·불변 기본값은 이 파일의 표).
   overrides = { gemini: process.env.X, groq: ..., openrouter: ... } — override 원값만 받는다.
   공백만 있는 override('   ')는 cleanModelEnv 로 '' 이 되어 '미설정'과 똑같이 불변 기본값을 쓴다. */
function resolveRouteModels(route, overrides) {
  const defaults = ROUTE_DEFAULTS[route];
  const envNames = ROUTE_ENV[route];
  const purposes = ROUTE_PURPOSES[route];
  if (!defaults || !envNames || !purposes) throw new Error('unknown free-model route: ' + route);
  const raw = overrides || {};
  const spec = {};
  ['gemini', 'groq', 'openrouter'].forEach(function (slot) {
    spec[slot] = { env: envNames[slot], raw: raw[slot], purpose: purposes[slot], defaults: defaults[slot] };
  });
  return resolveSharedModels(spec);
}

/* 모든 라우트가 같은 실패 응답 계약을 쓰도록 한 곳에 둔다.
   응답에는 환경변수 '이름'만 넣고 raw 설정값·키는 넣지 않는다. */
function blockedPayload(errors, action) {
  const names = Array.isArray(errors) ? errors.join(', ') : String(errors || '');
  return {
    ok: false,
    error: 'free_model_not_allowed',
    message: '서버 AI 모델 설정(' + names + ')이 무료 승인 목록을 벗어났습니다. 관리자가 승인된 무료 모델로 설정해야 ' + (action || 'AI 호출') + '을 실행합니다.',
    failureCategory: 'config_free_only_blocked',
    serverFailureCategory: 'config_free_only_blocked',
    fallbackOccurred: false
  };
}

module.exports = {
  cleanModelEnv: cleanModelEnv,
  GEMINI_MODEL_ALIASES: GEMINI_MODEL_ALIASES,
  canonicalGeminiModel: canonicalGeminiModel,
  GEMINI_FREE_MODELS: GEMINI_FREE_MODELS,
  GROQ_VISION_FREE_MODELS: GROQ_VISION_FREE_MODELS,
  GROQ_TEXT_FREE_MODELS: GROQ_TEXT_FREE_MODELS,
  OPENROUTER_VISION_FREE_MODELS: OPENROUTER_VISION_FREE_MODELS,
  OPENROUTER_TEXT_FREE_MODELS: OPENROUTER_TEXT_FREE_MODELS,
  GROQ_FREE_MODELS: GROQ_TEXT_FREE_MODELS,
  OPENROUTER_FREE_MODELS: OPENROUTER_TEXT_FREE_MODELS,
  resolveSharedModels: resolveSharedModels,
  filterDefaultModels: filterDefaultModels,
  blockedPayload: blockedPayload,
  ROUTE_DEFAULTS: ROUTE_DEFAULTS,
  ROUTE_ENV: ROUTE_ENV,
  ROUTE_PURPOSES: ROUTE_PURPOSES,
  NO_APPROVED_MODEL: NO_APPROVED_MODEL,
  resolveRouteModels: resolveRouteModels
};
