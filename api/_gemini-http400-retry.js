'use strict';
/* ============================================================================
   Gemini HTTP 400 — 오류 인식형(error-aware) 최소 재시도 정책 (공용)
   · 일반/잘못된 입력/사유 미상 400 → 재시도 없음(1회 전송만).
   · 400 응답 본문/에러 상세가 특정 옵션(thinkingConfig 또는 responseSchema 계열)을
     명시적으로 미지원이라고 가리킬 때만, 실제로 있던 그 옵션만 제거해 1회 더 보낸다.
   · 바이트 단위로 같은 payload 는 절대 다시 보내지 않는다(제거할 옵션이 없으면 중단).
   · 두 옵션이 모두 명시적으로 거절되어도 변경된 재시도는 최대 2회뿐이다.
   ========================================================================== */

const MAX_ERROR_TEXT = 20000;

/* 공급자 400 이 '필드를 알 수 없음/지원하지 않음'이라고 명시한 표현만 인정한다. */
const UNSUPPORTED_RE = /(?:unknown\s+(?:name|field|parameter|option)|cannot\s+find\s+(?:field|name)|could\s+not\s+find\s+(?:field|name)|unrecognized\s+(?:name|field|parameter)|unexpected\s+(?:field|parameter|key)|not\s+(?:recognized|supported|available|allowed|implemented)|unsupported|does\s+not\s+support|doesn't\s+support|do\s+not\s+support|isn't\s+supported|aren't\s+supported|cannot\s+be\s+used|no\s+such\s+(?:field|parameter)|extra_forbidden|지원하지\s*않|지원되지\s*않|미지원|알\s*수\s*없는\s*(?:필드|이름|옵션))/i;

/* thinkingConfig / thinkingLevel / thinkingBudget 등 thinking 옵션 토큰 */
const THINKING_FIELD_RE = /(?:^|[^a-z0-9])thinking(?:[_\-\s]?(?:config|level|budget))?(?=$|[^a-z0-9])/i;

/* responseSchema / responseJsonSchema / responseMimeType / schema 계열 옵션 토큰 */
const SCHEMA_FIELD_RE = /(?:^|[^a-z0-9])(?:response[_\-\s]?(?:json[_\-\s]?)?(?:schema|mime[_\-\s]?type)|json[_\-\s]?schema|schema|structured[_\-\s]?outputs?)(?=$|[^a-z0-9])/i;

function addStrings(value, out, depth) {
  if (out._len >= MAX_ERROR_TEXT || value == null || depth > 12) return;
  if (typeof value === 'string') {
    const slice = value.slice(0, Math.max(0, MAX_ERROR_TEXT - out._len));
    if (slice) { out.push(slice); out._len += slice.length + 1; }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length && i < 200; i++) addStrings(value[i], out, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length && i < 200; i++) addStrings(value[keys[i]], out, depth + 1);
  }
}

function errorText(body, rawText) {
  const out = [];
  out._len = 0;
  if (typeof rawText === 'string' && rawText) addStrings(rawText, out, 0);
  if (body && typeof body === 'string') addStrings(body, out, 0);
  else if (body && typeof body === 'object') addStrings(body, out, 0);
  return out.join('\n').slice(0, MAX_ERROR_TEXT);
}

/* 400 응답 상세에서 명시적으로 미지원이라 밝힌 옵션만 판별한다. */
function classify400Detail(body, rawText) {
  const text = errorText(body, rawText);
  if (!text) return { thinking: false, schema: false };
  const unsupported = UNSUPPORTED_RE.test(text);
  if (!unsupported) return { thinking: false, schema: false };
  return {
    thinking: THINKING_FIELD_RE.test(text),
    schema: SCHEMA_FIELD_RE.test(text)
  };
}

function hasOwn(obj, key) {
  return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
}
function hasThinkingOption(config) {
  return hasOwn(config, 'thinkingConfig');
}
function hasSchemaOption(config) {
  return hasOwn(config, 'responseSchema') || hasOwn(config, 'responseJsonSchema') || hasOwn(config, 'responseMimeType');
}

/* 현재 generationConfig 와 400 응답을 받아, 다음에 보낼 '달라진' config 를 돌려준다.
   재시도 근거가 없거나 제거할 옵션이 없으면 null(같은 payload 재전송 금지). */
function nextGenerationConfigOn400(currentConfig, body, rawText) {
  if (!currentConfig || typeof currentConfig !== 'object') return null;
  const flags = classify400Detail(body, rawText);
  if (!flags.thinking && !flags.schema) return null;
  const before = JSON.stringify(currentConfig);
  let next = null;
  if (flags.thinking && hasThinkingOption(currentConfig)) {
    next = Object.assign({}, currentConfig);
    delete next.thinkingConfig;
  } else if (flags.schema && hasSchemaOption(currentConfig)) {
    next = Object.assign({}, currentConfig);
    delete next.responseSchema;
    delete next.responseJsonSchema;
    delete next.responseMimeType;
  }
  if (!next) return null;
  if (JSON.stringify(next) === before) return null;
  return next;
}

module.exports = {
  classify400Detail: classify400Detail,
  nextGenerationConfigOn400: nextGenerationConfigOn400
};
