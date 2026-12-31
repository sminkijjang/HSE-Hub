'use strict';
/* ============================================================================
   Gemini HTTP 400 — 오류 인식형(error-aware) 최소 재시도 정책 (공용)
   · 일반/잘못된 입력/사유 미상 400 → 재시도 없음(1회 전송만).
   · 400 응답 본문/에러 상세가 특정 옵션(thinkingConfig 또는 responseSchema 계열)을
     명시적으로 미지원이라고 가리킬 때만, 실제로 있던 그 옵션만 제거해 1회 더 보낸다.
   · [R2] 절·필드 단위 귀속(clause-level & field-level binding):
       - 여러 문자열을 합쳐 전역 매칭하지 않는다.
       - error.message 등은 절(; . ! ? · 줄바꿈) 단위로 나눠, 같은 절 안에서 옵션 토큰이
         '미지원/알 수 없는 필드' 표현에 직접 결합된 경우만 인정한다.
       - fieldViolations[] 는 각 원소 단위로 field 정확 경로 + 같은 원소의 description
         표시를 함께 본다(다른 원소의 unsupported 를 섞지 않는다).
       - 인용·메타 언급(caption mentioning ...), 부정/가능(is supported, supported;),
         무관한 값 오류(invalid value for responseSchema)는 거절한다.
   · 바이트 단위로 같은 payload 는 절대 다시 보내지 않는다(제거할 옵션이 없으면 중단).
   · 두 옵션이 모두 명시적으로 거절되어도 변경된 재시도는 최대 2회뿐이다.
   ========================================================================== */

const MAX_ERROR_TEXT = 20000;

/* '알 수 없는/지원하지 않는 필드'를 가리키는 표현만 인정한다(긍정·가능형은 제외). */
const INDICATOR_SRC = [
  'unknown\\s+(?:name|field|parameter|option|property|key)',
  'cannot\\s+find\\s+(?:field|name)',
  'could\\s+not\\s+find\\s+(?:field|name)',
  'unrecognized(?:\\s+(?:name|field|parameter|option))?',
  'unexpected\\s+(?:field|parameter|key)',
  'no\\s+such\\s+(?:field|parameter)',
  'not\\s+supported',
  'unsupported',
  'not\\s+recognized',
  'not\\s+allowed',
  'not\\s+available',
  'not\\s+implemented',
  'not\\s+a\\s+valid\\s+(?:field|parameter|option)',
  'does\\s+not\\s+support',
  "doesn't\\s+support",
  'do\\s+not\\s+support',
  "isn't\\s+supported",
  "aren't\\s+supported",
  'cannot\\s+be\\s+used',
  'extra_forbidden',
  '지원하지\\s*않는',
  '지원되지\\s*않는',
  '미지원',
  '알\\s*수\\s*없는\\s*(?:필드|이름|옵션)'
].join('|');
const INDICATOR_RE = new RegExp('(?:' + INDICATOR_SRC + ')', 'i');
const INDICATOR_GLOBAL_RE = new RegExp('(?:' + INDICATOR_SRC + ')', 'gi');

/* thinkingConfig / thinkingLevel / thinkingBudget 등 thinking 옵션 토큰 */
const THINKING_TOKEN = 'thinking(?:[_\\-]?(?:config|level|budget))?';
/* responseSchema / responseJsonSchema / responseMimeType / jsonSchema / structuredOutputs 계열 */
const SCHEMA_TOKEN = 'response[_\\-]?(?:json[_\\-]?)?(?:schema|mime[_\\-]?type)|json[_\\-]?schema|structured[_\\-]?outputs?';

const THINKING_TOKEN_RE = new RegExp('(?:^|[^A-Za-z0-9_])(' + THINKING_TOKEN + ')(?=$|[^A-Za-z0-9_])', 'gi');
const SCHEMA_TOKEN_RE = new RegExp('(?:^|[^A-Za-z0-9_])(' + SCHEMA_TOKEN + ')(?=$|[^A-Za-z0-9_])', 'gi');
const THINKING_NAME_RE = new RegExp('^' + THINKING_TOKEN + '$', 'i');
const SCHEMA_NAME_RE = new RegExp('^(?:' + SCHEMA_TOKEN + ')$', 'i');
const THINKING_ANY_RE = new RegExp('(?:^|[^A-Za-z0-9_])' + THINKING_TOKEN + '(?=$|[^A-Za-z0-9_])', 'i');
const SCHEMA_ANY_RE = new RegExp('(?:^|[^A-Za-z0-9_])' + SCHEMA_TOKEN + '(?=$|[^A-Za-z0-9_])', 'i');

/* 옵션 토큰 뒤에 바로 이어지는 미지원/알 수 없는 필드 표현만 인정(긍정형 'is supported' 는 불일치). */
const FORWARD_RE = /^\s*["'`)\]]?\s*(?:[는은이가]\s*)?(?:(?:field|name|parameter|option|property|key)\s+)?(?:[:=]\s*)?(?:(?:is|are|was|were)\s+)?(?:not\s+(?:supported|recognized|allowed|available|implemented|accepted|a\s+valid\s+(?:field|parameter|option))|unsupported|unrecognized|unknown(?:\s+(?:field|name|parameter|option))?|does\s+not\s+support|doesn't\s+support|do\s+not\s+support|isn't\s+supported|aren't\s+supported|cannot\s+be\s+used|cannot\s+find\s+(?:field|name)|extra_forbidden|지원되지\s*않|지원하지\s*않|미지원)/i;

const FIELD_VIOLATIONS_KEY_RE = /^field_?violations$/i;
const NAME_LEAD_RE = /^\s*(?:(?:named|called|field|name|parameter|option|property|key|argument)\s+)?(?:[:=]\s*)?/i;
const NAME_ATOM_RE = /^(\s*)(["'`\[\(\s]*)((?:[A-Za-z0-9_]+(?:\[\d+\])?\.)*[A-Za-z0-9_]+)(["'`\]\)]*)/;
const NAME_SEP_RE = /^(?:\s*,\s*|\s+(?:and|or)\s+|\s*&\s*)/i;

function addStrings(value, out, depth) {
  if (out._len >= MAX_ERROR_TEXT || value == null || depth > 12) return;
  if (typeof value === 'string') {
    const slice = value.slice(0, Math.max(0, MAX_ERROR_TEXT - out._len));
    if (slice) { out.push(slice); out._len += slice.length + 1; }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length && i < 200 && out._len < MAX_ERROR_TEXT; i++) addStrings(value[i], out, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length && i < 200 && out._len < MAX_ERROR_TEXT; i++) {
      if (FIELD_VIOLATIONS_KEY_RE.test(keys[i])) continue; /* fieldViolations 는 원소 단위로 따로 검사 */
      addStrings(value[keys[i]], out, depth + 1);
    }
  }
}

/* 절 단위 분리 — 마침표는 공백/끝 앞일 때만(식별자 내부 점 generationConfig.responseSchema 보존). */
function splitClauses(text) {
  return String(text || '')
    .split(/[;\n\r]+|(?:[.!?](?=\s|$))/)
    .map(function (s) { return s.trim(); })
    .filter(Boolean);
}

function classifyOptionName(name) {
  const last = String(name || '').split('.').pop().replace(/^[`"'\[]+|[`"'\]]+$/g, '').trim();
  if (!last) return null;
  if (THINKING_NAME_RE.test(last)) return 'thinking';
  if (SCHEMA_NAME_RE.test(last)) return 'schema';
  return null;
}

/* 미지원 표현 뒤에 직접 나열된 필드 이름 목록을 읽는다: Unknown name "a" and "b" at ...
   나열은 따옴표로 인용된 이름이나 옵션 토큰일 때만 잇는다 — 문장 속 일반 명사 나열을 따라가지 않는다. */
function parseGovernedNames(rest) {
  const names = [];
  if (!rest) return names;
  const lead = NAME_LEAD_RE.exec(rest);
  let pos = lead ? lead[0].length : 0;
  let prevQuoted = false;
  let prevIsOption = false;
  for (let i = 0; i < 16; i++) {
    const m = NAME_ATOM_RE.exec(rest.slice(pos));
    if (!m) break;
    const quotedAtom = /["'`]/.test(m[2]) && /["'`]/.test(m[4]);
    names.push(m[3]);
    pos += m[0].length;
    prevQuoted = quotedAtom;
    prevIsOption = !!classifyOptionName(m[3]);
    const sep = NAME_SEP_RE.exec(rest.slice(pos));
    if (!sep) break;
    const afterSep = rest.slice(pos + sep[0].length);
    const nextQuoted = /^\s*["'`]/.test(afterSep);
    if (!(prevQuoted || prevIsOption || nextQuoted)) break;
    pos += sep[0].length;
  }
  return names;
}

/* 따옴표로 감싼 '언급용 문자열' 안의 토큰인지(닫는 따옴표가 바로 뒤가 아니면 인용문 내부로 본다). */
function isMentionedInsideQuote(clause, tokenStart, rest) {
  let quotes = 0;
  for (let i = 0; i < tokenStart; i++) if (clause[i] === '"' || clause[i] === '`') quotes++;
  if (quotes % 2 === 1) return rest.charAt(0) !== '"' && rest.charAt(0) !== '`';
  return false;
}

function scanForward(clause, re, kind, flags) {
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(clause))) {
    const tokenText = m[1];
    const tokenStart = m.index + m[0].length - tokenText.length;
    const rest = clause.slice(tokenStart + tokenText.length);
    if (!isMentionedInsideQuote(clause, tokenStart, rest) && FORWARD_RE.test(rest)) flags[kind] = true;
  }
}

function classifyClause(clause, flags) {
  if (!clause) return;
  /* 1) 미지원/알 수 없는 필드 표현이 그 필드 이름을 직접 지배하는 경우 */
  INDICATOR_GLOBAL_RE.lastIndex = 0;
  let m;
  while ((m = INDICATOR_GLOBAL_RE.exec(clause))) {
    const names = parseGovernedNames(clause.slice(m.index + m[0].length));
    for (let i = 0; i < names.length; i++) {
      const kind = classifyOptionName(names[i]);
      if (kind) flags[kind] = true;
    }
    if (m[0].length === 0) INDICATOR_GLOBAL_RE.lastIndex++;
  }
  /* 2) 옵션 토큰 뒤에 미지원 표현이 바로 붙는 경우 */
  scanForward(clause, THINKING_TOKEN_RE, 'thinking', flags);
  scanForward(clause, SCHEMA_TOKEN_RE, 'schema', flags);
}

function collectFieldViolations(value, out, depth) {
  if (!value || typeof value !== 'object' || depth > 12 || out.length >= 200) return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length && i < 200 && out.length < 200; i++) collectFieldViolations(value[i], out, depth + 1);
    return;
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length && out.length < 200; i++) {
    const k = keys[i];
    if (FIELD_VIOLATIONS_KEY_RE.test(k) && Array.isArray(value[k])) {
      for (let j = 0; j < value[k].length && j < 200 && out.length < 200; j++) {
        const el = value[k][j];
        if (el && typeof el === 'object' && !Array.isArray(el)) out.push(el);
      }
      continue;
    }
    const v = value[k];
    if (v && typeof v === 'object') collectFieldViolations(v, out, depth + 1);
  }
}

/* fieldViolations[].field — 정확한 옵션 경로(generationConfig.thinkingConfig 등)만 인정. */
function fieldPathTarget(field) {
  const norm = String(field == null ? '' : field)
    .trim().replace(/^[`"'\[]+|[`"'\]]+$/g, '').replace(/\s+/g, '')
    .toLowerCase().replace(/[_\-]/g, '');
  if (!norm) return null;
  const parts = norm.split('.').filter(Boolean);
  if (!parts.length) return null;
  const last = parts[parts.length - 1];
  const prefix = parts.slice(0, -1).join('.');
  if (prefix && prefix !== 'generationconfig') return null;
  if (last === 'thinkingconfig') return 'thinking';
  if (last === 'responseschema' || last === 'responsejsonschema' || last === 'responsemimetype') return 'schema';
  return null;
}

/* 같은 fieldViolation 원소 안의 description 계열 문자열만으로 미지원 표시를 확인한다. */
function descriptionIndicatesUnsupported(el, target) {
  const out = [];
  out._len = 0;
  const keys = Object.keys(el);
  for (let i = 0; i < keys.length && out._len < MAX_ERROR_TEXT; i++) {
    if (/^field$/i.test(keys[i])) continue;
    addStrings(el[keys[i]], out, 0);
  }
  if (!out.length) return false;
  const clauses = splitClauses(out.join('\n').slice(0, MAX_ERROR_TEXT));
  for (let i = 0; i < clauses.length; i++) {
    const clause = clauses[i];
    if (!INDICATOR_RE.test(clause)) continue;
    const namesThinking = THINKING_ANY_RE.test(clause);
    const namesSchema = SCHEMA_ANY_RE.test(clause);
    if (!namesThinking && !namesSchema) return true;
    if (target === 'thinking' && namesThinking) return true;
    if (target === 'schema' && namesSchema) return true;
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

/* 400 응답 상세에서 명시적으로 미지원이라 밝힌 옵션만 판별한다. */
function classify400Detail(body, rawText) {
  const flags = { thinking: false, schema: false };
  let parsed = body && typeof body === 'object' ? body : null;
  if (!parsed && typeof rawText === 'string' && rawText) {
    try {
      const p = JSON.parse(rawText);
      if (p && typeof p === 'object') parsed = p;
    } catch (e) { /* JSON 아님 → 아래에서 일반 텍스트로 검사 */ }
  }
  /* fieldViolations[] — 원소 단위로 field 경로와 description 을 함께 본다. */
  const violations = [];
  if (parsed) collectFieldViolations(parsed, violations, 0);
  for (let i = 0; i < violations.length; i++) {
    const el = violations[i];
    const target = fieldPathTarget(el.field);
    if (!target) continue;
    if (descriptionIndicatesUnsupported(el, target)) flags[target] = true;
  }
  /* 일반 메시지는 절 단위로 검사(문자열 전체 합쳐 전역 매칭하지 않는다). */
  const out = [];
  out._len = 0;
  if (parsed) addStrings(parsed, out, 0);
  if (typeof rawText === 'string' && rawText && !isJsonObjectText(rawText)) addStrings(rawText, out, 0);
  const text = out.join('\n').slice(0, MAX_ERROR_TEXT);
  if (text) {
    const clauses = splitClauses(text);
    for (let i = 0; i < clauses.length; i++) classifyClause(clauses[i], flags);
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
