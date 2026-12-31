'use strict';
/* ============================================================================
   Gemini HTTP 400 — 오류 인식형(error-aware) 최소 재시도 정책 (공용)

   R3 — 엄격한 공식 provider 오류 템플릿 화이트리스트만 인정한다.
   (넓은 임의 문자열 매칭/재귀 스캔/부분 일치는 전부 제거, 기본값은 재시도 0)

   R4 — 임의 재귀 탐색을 완전히 제거하고 직접 구조화 경로만 읽는다.
     · 메시지: parsed.error.message (또는 JSON 이 아닌 plain text 응답 원문 자체)만.
       metadata·echo·임의 nested object 값은 절대 읽지 않는다.
     · fieldViolations: parsed.error.details 배열의 직접 원소 중
       '@type' === 'type.googleapis.com/google.rpc.BadRequest' 인 원소(또는
       ErrorInfo/DebugInfo/metadata 가 아니면서 fieldViolations 배열을 가진 원소)의
       fieldViolations[] 직접 원소만. details 안 다른 타입/메타데이터는 전부 무시.
     · splitClauses 는 따옴표 인지(quote-aware): "..." 또는 '...' 안의
       ; . ! ? 줄바꿈에서는 절을 분리하지 않는다.

   · 인정하는 옵션 경로(exactPath) — 정확히 아래 표기만:
       thinkingConfig, thinking_config, thinkingBudget, thinking_budget,
       responseSchema, response_schema, responseJsonSchema, response_json_schema,
       responseMimeType, response_mime_type
     또는 정확히 generationConfig.<위 옵션> / generation_config.<위 옵션>.
     contents[...], parts[...], tools[...], user.*, 임의 prefix, .type 등 하위 경로는 거절.

   · 인정하는 메시지 템플릿 — 절(; . ! ? 줄바꿈) 단위 전체 anchor 일치만:
       Unknown name "<exactPath>"[: at 'generationConfig'|'generation_config']: Cannot find field
       Unknown field "<exactPath>"[: at 'generationConfig'|'generation_config']
       <exactPath> is not supported [by <model>]
       <exactPath> is unsupported
       <exactPath>: unknown field
       <exactPath> is not a valid parameter
       <exactPath>는/은/이/가 지원되지 않습니다 | 미지원입니다
     앞뒤에 인용/메타 래퍼(quoted user message, Invalid request, caption mentioning 등)가 붙으면 거절.

   · fieldViolations[] — 원소 단위 엄격 검사:
       field 가 정확한 exactPath 이고,
       같은 원소의 description 절이 '필드 자체 미지원/알 수 없는 필드' 화이트리스트 문구와
       일치할 때만 인정한다. 값/포맷 오류(unsupported image format, unsupported media type,
       invalid value 등)와 다른 옵션 언급은 거절.

   · 바이트 단위로 같은 payload 는 절대 다시 보내지 않는다(제거할 옵션이 없으면 null).
   · 두 옵션이 모두 명시적으로 거절되어도 변경된 재시도는 최대 2회뿐이다.
   ========================================================================== */

const MAX_ERROR_TEXT = 20000;

/* 정확한 옵션명 → 종류. 대소문자/표기를 그대로 구분한다. */
const OPTION_KIND = Object.create(null);
for (const n of ['thinkingConfig', 'thinking_config', 'thinkingBudget', 'thinking_budget']) OPTION_KIND[n] = 'thinking';
for (const n of ['responseSchema', 'response_schema', 'responseJsonSchema', 'response_json_schema', 'responseMimeType', 'response_mime_type']) OPTION_KIND[n] = 'schema';

const OPTION_SRC = 'thinking(?:Config|_config|Budget|_budget)|response(?:Schema|_schema|JsonSchema|_json_schema|MimeType|_mime_type)';
const PATH_SRC = '(?:(?:generationConfig|generation_config)\\.)?(?:' + OPTION_SRC + ')';
const PATH_TOKEN_SRC = '(?:' + PATH_SRC + '|"' + PATH_SRC + '"|\'' + PATH_SRC + '\')';

/* T3: <exactPath> is not supported / is unsupported / : unknown field / is not a valid parameter */
const RE_PATH_FIRST = new RegExp(
  '^' + PATH_TOKEN_SRC + '\\s*(?::\\s*unknown\\s+field' +
  '|is\\s+not\\s+supported(?:\\s+by\\s+[A-Za-z0-9][A-Za-z0-9._-]*)?' +
  '|is\\s+unsupported' +
  '|is\\s+not\\s+a\\s+valid\\s+(?:parameter|field|option))$', 'i');
/* T4: 한국어 - <exactPath>는 지원되지 않습니다 / 미지원입니다 */
const RE_PATH_KO = new RegExp(
  '^' + PATH_TOKEN_SRC + '\\s*(?:은|는|이|가)?\\s*(?:지원되지\\s*않습니다|지원하지\\s*않습니다|미지원입니다)$', 'i');

const RE_AT_SUFFIX = /\s+at\s+["']([^"']+)["']$/i;
const RE_QUOTED = /^(['"])([^'"]+)\1$/;
const RE_ROOT = /^(?:generationConfig|generation_config)$/;
const RE_CANNOT_FIND = /:\s*Cannot find field$/i;

/* description 절 단위 화이트리스트 — '필드 자체가 미지원/알 수 없는 필드' 문구만. */
const DESC_CLAUSE_RES = [
  /^unknown\s+field$/i,
  /^unsupported\s+field$/i,
  /^cannot\s+find\s+field$/i,
  /^field\s+is\s+(?:unsupported|unknown|not\s+supported)$/i,
  /^(?:field|parameter|option)\s+is\s+(?:unsupported|unknown|not\s+supported)$/i,
  /^is\s+not\s+supported(?:\s+for\s+this\s+model)?$/i,
  /^not\s+supported\s+for\s+this\s+model$/i,
  /^is\s+not\s+a\s+valid\s+(?:field|parameter|option)$/i,
  /^(?:지원되지\s*않는|지원하지\s*않는|미지원(?:인)?)\s*(?:필드|파라미터|옵션)$/,
  /^(?:알\s*수\s*없는)\s*(?:필드|파라미터|옵션)$/,
  /^(?:필드|파라미터|옵션)(?:가|는|이)?\s*(?:지원되지\s*않습니다|지원하지\s*않습니다|미지원입니다)$/
];

const BAD_REQUEST_TYPE = 'type.googleapis.com/google.rpc.BadRequest';

/* exactPath 판별: 정확한 옵션명 또는 generationConfig.<옵션> / generation_config.<옵션> 만. */
function classifyOptionPath(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  if (Object.prototype.hasOwnProperty.call(OPTION_KIND, raw)) return OPTION_KIND[raw];
  const m = /^(?:generationConfig|generation_config)\.([A-Za-z_]+)$/.exec(raw);
  if (m && Object.prototype.hasOwnProperty.call(OPTION_KIND, m[1])) return OPTION_KIND[m[1]];
  return null;
}

/* 직접 경로만 읽는다 — 임의 중첩 객체 순회(재귀 탐색)는 하지 않는다. */
function directErrorMessage(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '';
  const err = parsed.error;
  if (!err || typeof err !== 'object' || Array.isArray(err)) return '';
  return typeof err.message === 'string' ? err.message : '';
}

function isBadRequestDetailsEntry(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  const t = d['@type'];
  if (typeof t === 'string' && t) {
    /* BadRequest 만 인정. ErrorInfo·DebugInfo·기타 metadata 타입은 전부 무시. */
    return t === BAD_REQUEST_TYPE && Array.isArray(d.fieldViolations);
  }
  /* @type 없는 원소는 fieldViolations 배열이 있고 ErrorInfo/DebugInfo 형태가 아닐 때만. */
  if (hasOwn(d, 'metadata') || hasOwn(d, 'reason') || hasOwn(d, 'stackEntries')) return false;
  return Array.isArray(d.fieldViolations);
}

/* parsed.error.details 의 직접 원소 중 BadRequest 원소의 fieldViolations[] 직접 원소만. */
function directFieldViolations(parsed) {
  const out = [];
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
  const err = parsed.error;
  if (!err || typeof err !== 'object' || Array.isArray(err)) return out;
  const details = err.details;
  if (!Array.isArray(details)) return out;
  for (let i = 0; i < details.length && i < 200 && out.length < 200; i++) {
    const d = details[i];
    if (!isBadRequestDetailsEntry(d)) continue;
    const list = d.fieldViolations;
    for (let j = 0; j < list.length && j < 200 && out.length < 200; j++) {
      const el = list[j];
      if (el && typeof el === 'object' && !Array.isArray(el)) out.push(el);
    }
  }
  return out;
}

/* 절 단위 분리 — 마침표는 공백/끝 앞일 때만(식별자 내부 점 generationConfig.responseSchema 보존).
   따옴표 인지(quote-aware): "..." 또는 '...' 안의 ; . ! ? 줄바꿈은 절을 분리하지 않는다. */
function splitClauses(text) {
  const s = String(text || '');
  const out = [];
  let buf = '';
  let quote = null;
  const flush = function () {
    const t = buf.trim();
    if (t) out.push(t);
    buf = '';
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    if (quote) {
      buf += ch;
      if (ch === '\\' && i + 1 < s.length) { buf += s.charAt(i + 1); i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"') { quote = '"'; buf += ch; continue; }
    if (ch === "'") {
      const prev = i > 0 ? s.charAt(i - 1) : '';
      /* it's / don't 같은 단어 내부 아포스트로피는 따옴표 시작이 아니다. */
      if (!prev || !/[A-Za-z0-9]/.test(prev)) { quote = "'"; buf += ch; continue; }
      buf += ch;
      continue;
    }
    if (ch === ';' || ch === '\n' || ch === '\r') { flush(); continue; }
    if ((ch === '.' || ch === '!' || ch === '?') && (i + 1 >= s.length || /\s/.test(s.charAt(i + 1)))) { flush(); continue; }
    buf += ch;
  }
  flush();
  return out;
}

/* 따옴표로 감싼 경로 목록: "thinkingConfig" and "responseSchema" (각 경로는 정확한 exactPath). */
function parseQuotedPathList(text) {
  const list = String(text || '').trim();
  if (!list) return null;
  const tokens = list.split(/\s*,\s*|\s+and\s+/i);
  const kinds = [];
  for (let i = 0; i < tokens.length; i++) {
    const m = RE_QUOTED.exec(tokens[i].trim());
    if (!m) return null;
    const kind = classifyOptionPath(m[2]);
    if (!kind) return null;
    kinds.push(kind);
  }
  return kinds.length ? kinds : null;
}

const RE_PATH_AT_START = new RegExp('^(?:(?:generationConfig|generation_config)\\.)?(?:' + OPTION_SRC + ')');
function firstPathToken(s) {
  if (s.charAt(0) === '"' || s.charAt(0) === "'") {
    const end = s.indexOf(s.charAt(0), 1);
    if (end < 0) return null;
    return s.slice(1, end);
  }
  const m = RE_PATH_AT_START.exec(s);
  return m ? m[0] : null;
}

/* 한 절이 공식 템플릿에 전체 일치하면 해당 옵션 종류 배열을, 아니면 null. */
function matchClause(clause) {
  const s = String(clause || '').trim();
  if (!s) return null;

  if (/^Unknown name\s+/i.test(s)) {
    let rest = s.replace(/^Unknown name\s+/i, '');
    if (!RE_CANNOT_FIND.test(rest)) return null;
    rest = rest.replace(RE_CANNOT_FIND, '');
    const at = RE_AT_SUFFIX.exec(rest);
    if (at) {
      if (!RE_ROOT.test(at[1])) return null;
      rest = rest.slice(0, at.index);
    }
    return parseQuotedPathList(rest);
  }

  if (/^Unknown field\s+/i.test(s)) {
    let rest = s.replace(/^Unknown field\s+/i, '');
    const at = RE_AT_SUFFIX.exec(rest);
    if (at) {
      if (!RE_ROOT.test(at[1])) return null;
      rest = rest.slice(0, at.index);
    }
    return parseQuotedPathList(rest);
  }

  if (RE_PATH_FIRST.test(s) || RE_PATH_KO.test(s)) {
    const kind = classifyOptionPath(firstPathToken(s));
    return kind ? [kind] : null;
  }
  return null;
}

/* 같은 fieldViolation 원소의 description 절이 '필드 자체 미지원/알 수 없는 필드' 문구인지. */
function descriptionIndicatesUnsupported(el, target) {
  if (typeof el.description !== 'string' || !el.description) return false;
  const clauses = splitClauses(el.description.slice(0, MAX_ERROR_TEXT));
  for (let i = 0; i < clauses.length; i++) {
    const clause = clauses[i];
    for (let j = 0; j < DESC_CLAUSE_RES.length; j++) {
      if (DESC_CLAUSE_RES[j].test(clause)) return true;
    }
    const kinds = matchClause(clause);
    if (kinds && kinds.length && kinds.every(function (k) { return k === target; })) return true;
  }
  return false;
}

function isJsonObjectText(text) {
  if (typeof text !== 'string' || !text) return false;
  try {
    const p = JSON.parse(text);
    return !!p && typeof p === 'object';
  } catch (e) { return false; }
}

/* 400 응답 상세에서 공식 템플릿이 명시적으로 가리킨 옵션만 판별한다. */
function classify400Detail(body, rawText) {
  const flags = { thinking: false, schema: false };
  let parsed = body && typeof body === 'object' ? body : null;
  if (!parsed && typeof rawText === 'string' && rawText) {
    try {
      const p = JSON.parse(rawText);
      if (p && typeof p === 'object') parsed = p;
    } catch (e) { /* JSON 아님 → 아래에서 일반 텍스트로 검사 */ }
  }
  /* fieldViolations[] — error.details 의 BadRequest 원소만 직접 읽어 원소 단위로 검사. */
  const violations = directFieldViolations(parsed);
  for (let i = 0; i < violations.length; i++) {
    const el = violations[i];
    const target = classifyOptionPath(el.field);
    if (!target) continue;
    if (descriptionIndicatesUnsupported(el, target)) flags[target] = true;
  }
  /* 메시지는 parsed.error.message 만(또는 JSON 이 아닌 plain text 원문 자체만) 읽는다.
     metadata·echo·임의 nested object 값은 읽지 않는다. */
  const parts = [];
  if (parsed) {
    const msg = directErrorMessage(parsed);
    if (msg) parts.push(msg);
  }
  if (typeof rawText === 'string' && rawText && !isJsonObjectText(rawText)) parts.push(rawText);
  const text = parts.join('\n').slice(0, MAX_ERROR_TEXT);
  if (text) {
    const clauses = splitClauses(text);
    for (let i = 0; i < clauses.length; i++) {
      const kinds = matchClause(clauses[i]);
      if (!kinds) continue;
      for (let j = 0; j < kinds.length; j++) flags[kinds[j]] = true;
    }
  }
  return flags;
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
