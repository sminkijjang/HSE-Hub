'use strict';
/* ============================================================================
   HSE-EVAL-PROVENANCE-FIX-01 (2026-12-28, Lily P0/P1/P3 보완)
   서버측 위험요소 쌍(pair) 평가 적용 공통 구현 — api/jsa-analyze.js · api/jsa-upgrade.js 가
   **같은 함수**를 쓴다(경로가 아니므로 API 라우트 아님).

   원칙
     · 필드별(freq·sev·grade·check) 임시 기본값 출처(defaultFields)를 개별 보존한다.
       두 필수 척도 값이 모두 현장 확인되기 전에는 확정 위험도(scoreSource='computed')로
       바꾸지 않고 reviewRequired 를 유지한다(중간 기본값으로 자동 하향·확정 주장 금지).
     · 치명 위험(사망·절단·질식·감전 등)인데 아직 미확인 기본값이 남아 있으면
       점수·등급을 내지 않고 계산 보류(fatal_unconfirmed)로 남긴다.
     · 체크리스트·3단계 판정/등급은 허용값만 저장하고, 누락·기준 밖은 비운 뒤 확인 필요로 표시한다.
     · splitScaleValue(api/_eval-score.js)의 엄격 규칙(단위·수식·범위·모순 기호 차단)을 그대로 따른다.
     · 브라우저 js/jsa-eval.js 의 applyPairEval·applyChoiceEval 과 같은 규칙을 쓴다.
   ========================================================================== */
const ES = require('./_eval-score.js');
const { EVAL_FIELDS } = require('./_eval-rules.js');

const EVAL_META_KEYS = [
  'scoreSource', 'calcScore', 'calcGrade', 'manualScore', 'manualGrade', 'manualBasis', 'manualAt',
  'reviewRequired', 'reviewLabel', 'aiScore', 'aiGrade', 'evalPending', 'defaulted', 'defaultFields',
  'defaultReason', 'evalIssue', 'scaleMemo', 'scaleMemoValidated', 'sourceId', 'sourceOmitted'
];

/* AI 응답에서 되돌아온(에코된) 출처(provenance) 키 — 서버가 다시 계산해도 사람 확인 없이 확정으로 승격하지 않는다.
   [2026-12-28 릴리 R2 P1] 업그레이드 경로가 이전 미확인 값(defaultFields 등)을 되풀이해도 출처를 보존한다.
   [2026-12-29 릴리 R3 P0] 모델 응답의 confirmedFields(에코된 확인 주장)와 사람 입력 전용 키(manual*)는
   복사하지 않는다 — 확인은 오직 권위 있는 원본 항목의 사람 확인(evalEdited 등)으로만 인정한다. */
const PROVENANCE_COPY = [
  'defaulted', 'defaultFields', 'defaultReason', 'reviewRequired', 'reviewLabel', 'evalPending', 'evalIssue',
  'scaleMemo', 'scaleMemoValidated', 'aiScore', 'aiGrade', 'calcScore', 'calcGrade'
];
const CONFIRMABLE_FIELDS = ['freq', 'sev', 'grade', 'check'];

function fieldListOf(raw) {
  const t = cleanText(raw, 80);
  if (!t) return [];
  const list = t.split(',').map(function (x) { return cleanText(x, 12); }).filter(Boolean);
  return list.filter(function (v, i) { return CONFIRMABLE_FIELDS.indexOf(v) >= 0 && list.indexOf(v) === i; });
}

/* 사람·현장이 명시적으로 확인한 필드 목록(confirmedFields). 숫자가 있다는 이유만으로는 확인으로 보지 않는다. */
function confirmedFieldsOf(pair) {
  return pair ? fieldListOf(pair.confirmedFields) : [];
}

/* 치명 위험 가능 표현 — 미확인 기본값이 남은 상태에서 숫자 점수·등급(자동 하향)을 내지 않는다.
   현장에서 두 값이 확인되면(기본값 해제) 정상 계산한다. */
const FATAL_RE = /(?:사망|치명|사고사|중대재해|절단|질식|감전|추락|떨어짐|익사|폭발|화재|중독|붕괴|매몰|끼임|협착|말림|말려)/;

function cleanText(s, max) {
  const t = String(s == null ? '' : s)
    .replace(/\r/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const lim = max || 400;
  return t.length > lim ? t.slice(0, lim) : t;
}

function fieldName(field, rules) {
  if (field === 'freq') return (rules && rules.freq && rules.freq.label) || '빈도';
  if (field === 'sev') return (rules && rules.sev && rules.sev.label) || '강도';
  if (field === 'check') return (rules && rules.check && rules.check.label) || '판정';
  if (field === 'grade') return (rules && rules.kind === 'level3') ? '등급(위험성 수준)' : '등급';
  return field;
}

/* 저장된 defaultFields(쉼표 구분)를 필드 목록으로 읽는다.
   레거시 저장본(defaultFields 없음)처럼 출처가 불명확한 기본값은 fail-closed — 남은 필드를 기본값으로 본다. */
function defaultFieldsOf(pair, rules) {
  if (!pair) return [];
  const raw = cleanText(pair.defaultFields, 80);
  let list = raw ? raw.split(',').map(function (s) { return cleanText(s, 12); }).filter(Boolean) : [];
  list = list.filter(function (v, i) { return ['freq', 'sev', 'grade', 'check'].indexOf(v) >= 0 && list.indexOf(v) === i; });
  if (!list.length && (pair.defaulted === '1' || cleanText(pair.scoreSource, 20) === 'default' ||
      /^기본값\(검토 필요\)/.test(cleanText(pair.reviewLabel, 200)))) {
    const kind = rules && rules.kind;
    if (kind === 'checklist') return ['check'];
    if (kind === 'level3') return ['grade'];
    return ['freq', 'sev'];
  }
  return list;
}

function setDefaultFields(pair, list) {
  if (!pair) return;
  const uniq = (list || []).filter(function (v, i) { return v && list.indexOf(v) === i; });
  if (!uniq.length) {
    delete pair.defaulted; delete pair.defaultFields; delete pair.defaultReason;
    return;
  }
  pair.defaulted = '1';
  pair.defaultFields = uniq.join(',');
}

function isDefaultField(pair, field, rules) {
  return defaultFieldsOf(pair, rules).indexOf(field) >= 0;
}

/* --- 원본 항목(권위 있는 출처) 대조 (2026-12-29 릴리 R3 P0) --------------------------------
   업그레이드 경로에서 AI 응답은 원본 항목의 미확인 provenance(defaultFields)를 지울 수도,
   스스로 확인(confirmedFields)을 주장할 수도 없다. 모델 출력의 provenance 생략·억제·위조는
   모두 무시하고, 클라이언트가 보낸 원본 항목(sourceItems)의 미확인 provenance를 기준으로 대조한다.
   오직 원본 항목에서 사람이 명시적으로 확인한 필드(evalEdited==='1' 이고 그 필드가 defaultFields에
   없으며, 값이 그대로 유지된 경우)만 확인으로 인정한다. */
function sourceUnconfirmedFields(sourcePair, evalRules) {
  if (!sourcePair) return [];
  const kind = evalRules && evalRules.kind;
  let list = defaultFieldsOf(sourcePair, evalRules);
  const ss = cleanText(sourcePair.scoreSource, 20);
  const issue = cleanText(sourcePair.evalIssue, 40);
  if (ss === 'pending' || issue === 'fatal_unconfirmed' || issue === 'score_pending' || /_(?:missing|invalid)$/.test(issue)) {
    if (kind === 'checklist') list = list.concat(['check']);
    else if (kind === 'level3') list = list.concat(['grade']);
    else list = list.concat(['freq', 'sev']);
  }
  return list.filter(function (v, i) { return v && list.indexOf(v) === i; });
}

/* 원본 항목에서 사람이 명시적으로 확인한 필드인가(사람 편집·기본값 확인 버튼·수동 전문 판단).
   모델이 만든 값·점수(scoreSource computed/default 등)는 사람 확인으로 보지 않는다. */
function sourceConfirmedByHuman(sourcePair, field) {
  if (!sourcePair) return false;
  if (cleanText(sourcePair.evalEdited, 4) === '1') return true;
  if (field === 'freq' || field === 'sev') return !!cleanText(sourcePair.manualScore, 24);
  if (field === 'check' || field === 'grade') {
    return !!(cleanText(sourcePair.manualScore, 24) || cleanText(sourcePair.manualGrade, 24));
  }
  return false;
}

/* 새로 만든 쌍(AI 응답 기반)에 원본 항목의 권위 있는 provenance 를 대조·적용한다.
   · 원본의 미확인 필드는 AI가 확인을 주장(confirmedFields)하거나 출처를 생략·억제해도 미확인으로 유지.
   · 원본에서 사람이 명시 확인한 필드가 AI 출력에서 그 값 그대로 유지된 경우에만 확인으로 인정.
   · 사람이 확인한 값이 AI 출력에서 바뀌거나 사라지면 확인 효력 없음(미확인으로 되돌림). */
function reconcileSource(pair, sourcePair, evalRules) {
  if (!pair || !sourcePair) return;
  const kind = evalRules && evalRules.kind;
  const valid = kind === 'checklist' ? ['check'] : (kind === 'level3' ? ['grade'] : ['freq', 'sev']);
  let merged = defaultFieldsOf(pair, evalRules).slice();
  function add(f) { if (f && valid.indexOf(f) >= 0 && merged.indexOf(f) < 0) merged.push(f); }
  const srcUnc = sourceUnconfirmedFields(sourcePair, evalRules);
  srcUnc.forEach(add);
  valid.forEach(function (f) {
    if (!sourceConfirmedByHuman(sourcePair, f)) return;
    if (srcUnc.indexOf(f) >= 0) return;
    const sv = cleanText(sourcePair[f], 24);
    const pv = cleanText(pair[f], 24);
    if (sv && pv && sv === pv) merged = merged.filter(function (x) { return x !== f; });
    else add(f);
  });
  setDefaultFields(pair, merged);
}

/* [2026-12-29 릴리 R5 P0] 원본 항목 1:1 대조 실패·모호·원본 누락/잘림(truncation) → 무조건 HOLD.
   절대 computed 로 승격하지 않는다: 점수·등급(또는 판정)을 비우고 모든 평가 필드를 미확인 기본값으로 남긴다.
   치명 위험(키워드 또는 원본의 미확인 치명 항목)이면 evalIssue='fatal_unconfirmed' 도 보존한다. */
function holdSourceUnmatched(pair, evalRules, opts) {
  if (!pair || !evalRules) return;
  const kind = evalRules.kind;
  const isChk = kind === 'checklist';
  const isLv = kind === 'level3';
  const numeric = !isChk && !isLv && (evalRules.freq || evalRules.sev);
  let fields;
  if (isChk) fields = ['check'];
  else if (isLv) fields = ['grade'];
  else if (numeric) fields = ['freq', 'sev'];
  else return;
  const reason = cleanText(opts && opts.reason, 220) || '원본 항목과 1:1 대조되지 않음 — 현장 확인 필요';
  const issue = cleanText(opts && opts.issue, 40) || 'source_unmatched';
  const fatal = !!(opts && opts.fatal);
  let merged = defaultFieldsOf(pair, evalRules).slice();
  fields.forEach(function (f) { if (merged.indexOf(f) < 0) merged.push(f); });
  setDefaultFields(pair, merged);
  if (!cleanText(pair.defaultReason, 200)) pair.defaultReason = '원본 항목 대조 실패 — 확인 필요';
  delete pair.score;
  if (isChk) delete pair.check;
  else delete pair.grade;   /* numeric: 계산 등급 삭제 · level3: 판정 등급 삭제 */
  pair.scoreSource = 'pending';
  pair.evalPending = reason;
  pair.evalIssue = fatal ? 'fatal_unconfirmed' : issue;
  pair.reviewRequired = '1';
  pair.reviewLabel = (fatal ? '치명 위험 미확정 — ' : '확인 필요 — ') + reason;
}

/* [2026-12-29 릴리 R6 P0] 역방향 커버리지 대조 — AI 출력에서 빠진 원본 항목을 pending/HOLD 행으로 복원·보존한다.
   · 원본 항목의 평가 값(빈도·강도·판정 등)과 provenance 는 copyEvalFields 로 먼저 옮긴 뒤 호출한다.
   · 평가 규칙이 있으면 holdSourceUnmatched 와 같은 계약(모든 필드 미확인 기본값·점수/등급/판정 비움·pending·reviewRequired).
   · 평가 규칙이 없어도(JSA 기본 4열·eval 없음) sourceOmitted/evalIssue/pending/reviewRequired 표식은 남겨
     클라이언트 게이트가 자동 확정·최종 출력을 막을 수 있게 한다.
   · 치명 위험이면 evalIssue='fatal_unconfirmed', 아니면 opts.issue('source_omitted' 등). */
function holdReverseOmitted(pair, evalRules, opts) {
  if (!pair) return;
  const o = opts || {};
  const fatal = !!o.fatal;
  const issue = cleanText(o.issue, 40) || 'source_omitted';
  const reason = cleanText(o.reason, 220) || 'AI 출력에서 원본 항목이 누락되어 보류로 복원 — 현장 확인 필요';
  if (evalRules && evalRules.kind) {
    holdSourceUnmatched(pair, evalRules, { fatal: fatal, issue: issue, reason: reason });
  } else {
    delete pair.score;
    delete pair.grade;
    delete pair.check;
  }
  delete pair.score;
  if (evalRules && evalRules.kind === 'checklist') delete pair.check;
  else delete pair.grade;
  pair.scoreSource = 'pending';
  pair.evalPending = reason;
  pair.evalIssue = fatal ? 'fatal_unconfirmed' : issue;
  pair.reviewRequired = '1';
  pair.reviewLabel = (fatal ? '치명 위험 미확정 — ' : '확인 필요 — ') + reason;
  if (o.omittedSourceId) pair.sourceOmitted = cleanText(o.omittedSourceId, 40) || '1';
  else if (!cleanText(pair.sourceOmitted, 40)) pair.sourceOmitted = '1';
}

/* 실제로 확인/수정한 필드만 기본값 목록에서 해제한다(나머지 필드는 출처 유지). */
function confirmDefaultField(pair, field, rules) {
  const list = defaultFieldsOf(pair, rules);
  if (list.indexOf(field) < 0) return false;
  setDefaultFields(pair, list.filter(function (f) { return f !== field; }));
  return true;
}

function defaultReviewLabel(pair, list, rules) {
  const reason = cleanText(pair && pair.defaultReason, 200);
  if (!list.length) return '';
  if (list.length === 1 && (list[0] === 'freq' || list[0] === 'sev')) {
    const val = cleanText(pair[list[0]], 24);
    return '기본값(검토 필요) — ' + fieldName(list[0], rules) + ' ' + val + ' 미확인' + (reason ? ' (' + reason + ')' : '');
  }
  if (list.length === 1 && (list[0] === 'check' || list[0] === 'grade')) {
    return '기본값(검토 필요) — ' + (reason || (fieldName(list[0], rules) + ' 기본값 적용'));
  }
  return '기본값(검토 필요) — ' + (reason || '빈도·강도 기본값 적용');
}

function srvMidLabel(scale) {
  if (!scale || !Array.isArray(scale.items) || !scale.items.length) return '';
  return cleanText(scale.items[Math.floor((scale.items.length - 1) / 2)].label, 24);
}

/* AI 응답의 평가 칸(EVAL_FIELDS)을 위험요소 쌍에 복사한다.
   freq·sev 에 「척도 표기 + 확인 메모」가 붙어 오면(예: "2Check 작업대 주변 통로 상태확인 필요")
   엄격한 splitScaleValue 로 분리하고 메모는 scaleMemo 로 보존한다. 모호하면 원문 그대로 두어
   아래 applyEvalToPair 가 계산 보류(확인 필요)로 남긴다. */
function copyEvalFields(pair, src, evalRules) {
  EVAL_FIELDS.forEach(function (k) {
    if (k === 'freq' || k === 'sev') {
      const raw = cleanText(src && src[k], 200);
      if (!raw) return;
      const sc = evalRules && (k === 'freq' ? evalRules.freq : evalRules.sev);
      const sp = sc ? ES.splitScaleValue(sc, raw) : null;
      if (sp && sp.exact) { pair[k] = sp.label; return; }
      if (sp && !sp.exact) {
        pair[k] = sp.label;
        const lbl = sc.label || (k === 'freq' ? '빈도' : '강도');
        const bit = lbl + ' 확인 메모 분리 — "' + sp.memo.slice(0, 120) + '" (숫자 ' + sp.label + '로 계산)';
        pair.scaleMemo = pair.scaleMemo ? pair.scaleMemo + ' / ' + bit : bit;
        pair.scaleMemoValidated = '1';
        return;
      }
      pair[k] = cleanText(raw, 24);
      return;
    }
    const max = (k === 'residual') ? 200 : ((k === 'check' || k === 'grade') ? 200 : 24);
    const v = cleanText(src && src[k], max);
    if (v) pair[k] = v;
  });
  /* 에코된 출처(미확인 기본값·검토 표시·검증된 메모)를 보존한다.
     값이 숫자로 채워져 왔다는 이유만으로 확인된 것으로 승격하지 않는다.
     모델이 에코한 confirmedFields 는 신뢰하지 않는다(복사하지 않는다). */
  if (!src) return;
  PROVENANCE_COPY.forEach(function (k) {
    if (k === 'defaultFields') return;
    const v = cleanText(src[k], k === 'reviewLabel' || k === 'scaleMemo' ? 400 : 200);
    if (v) pair[k] = v;
  });
  const df = fieldListOf(src.defaultFields);
  if (df.length) pair.defaultFields = df.join(',');
}

/* 채워야 할 빈도·강도 기본값. 채울 것이 없거나 규칙으로 계산할 수 없으면 null. */
function srvDefaultPair(pair, rules) {
  const op = ES.formulaOp(rules);
  if (!op || !rules.freq || !rules.sev) return null;
  if (ES.scaleProblems(rules.freq) || ES.scaleProblems(rules.sev) || ES.gradeProblems(rules)) return null;
  const needF = !cleanText(pair.freq, 24), needS = !cleanText(pair.sev, 24);
  if (!needF && !needS) return null;
  const f = srvMidLabel(rules.freq), s = srvMidLabel(rules.sev);
  if (!f || !s) return null;
  const fields = [];
  if (needF) fields.push('freq');
  if (needS) fields.push('sev');
  return {
    freq: needF ? f : cleanText(pair.freq, 24), sev: needS ? s : cleanText(pair.sev, 24), fields: fields,
    note: '빈도·강도 미평가로 중간값(' + f + '·' + s + ') 적용'
  };
}

function applyChoiceEvalToPair(pair, evalRules) {
  const kind = evalRules.kind;
  const hasContent = !!(cleanText(pair.hazard, 10) || cleanText(pair.measure, 10));
  delete pair.score;
  if (kind === 'checklist') delete pair.grade;
  const field = kind === 'checklist' ? 'check' : 'grade';
  const labels = kind === 'checklist'
    ? ((evalRules.check && evalRules.check.items) || []).map(function (i) { return cleanText(i && i.label, 24); }).filter(Boolean)
    : (evalRules.grades || []).map(function (g) { return cleanText(g && g.label, 24); }).filter(Boolean);
  const word = kind === 'checklist' ? '판정' : '등급';
  const cScale = kind === 'checklist'
    ? evalRules.check
    : { items: (evalRules.grades || []).map(function (g) { return { label: cleanText(g && g.label, 24), score: '' }; }).filter(function (x) { return x.label; }) };
  let defList = defaultFieldsOf(pair, evalRules);
  const rawV = cleanText(pair[field], 200);
  let val = cleanText(rawV, 24);
  if (rawV && cScale && cScale.items && cScale.items.length) {
    const sp = ES.splitScaleValue(cScale, rawV);
    if (sp && sp.exact) val = sp.label;
    else if (sp && !sp.exact) {
      val = sp.label;
      const bit = word + ' 확인 메모 분리 — "' + sp.memo.slice(0, 120) + '" (' + sp.label + '로 판정)';
      pair.scaleMemo = pair.scaleMemo ? pair.scaleMemo + ' / ' + bit : bit;
      pair.scaleMemoValidated = '1';
    }
  }
  if (!val) {
    if (!hasContent) return;
    pair.scoreSource = 'pending';
    pair.evalPending = word + ' 미입력' + (labels.length ? ' (' + labels.join('·') + ' 중 선택)' : '');
    pair.evalIssue = field + '_missing';
    pair.reviewRequired = '1';
    pair.reviewLabel = '확인 필요 — ' + pair.evalPending;
    if (defList.indexOf(field) < 0 && defList.length) setDefaultFields(pair, defList);
    return;
  }
  if (labels.length && labels.indexOf(val) < 0) {
    delete pair[field];
    pair.scoreSource = 'pending';
    pair.evalPending = word + ' 값이 기준에 없음: ' + val.slice(0, 20);
    pair.evalIssue = field + '_invalid';
    pair.reviewRequired = '1';
    pair.reviewLabel = '확인 필요 — ' + pair.evalPending;
    return;
  }
  pair[field] = val;
  if (defList.indexOf(field) >= 0) {
    setDefaultFields(pair, defList);
    pair.scoreSource = 'default';
    pair.reviewRequired = '1';
    pair.reviewLabel = defaultReviewLabel(pair, defList, evalRules);
    delete pair.evalPending; delete pair.evalIssue;
    return;
  }
  if (defList.length) setDefaultFields(pair, defList);
  else setDefaultFields(pair, []);
  pair.scoreSource = kind === 'checklist' ? 'checked' : 'judged';
  delete pair.evalPending; delete pair.evalIssue;
  if (cleanText(pair.scaleMemo, 400)) {
    pair.reviewRequired = '1';
    pair.reviewLabel = 'AI 값 정리(검토 필요) — ' + cleanText(pair.scaleMemo, 400);
  } else if (/^기본값\(검토 필요\)/.test(cleanText(pair.reviewLabel, 200))) {
    delete pair.reviewRequired; delete pair.reviewLabel;
  }
}

function applyNumericEvalToPair(pair, evalRules, opts) {
  if (!evalRules.freq && !evalRules.sev) return;
  const hasContent = !!(cleanText(pair.hazard, 10) || cleanText(pair.measure, 10));
  const hadS = cleanText(pair.score, 24);
  const hadG = cleanText(pair.grade, 24);
  const mS = cleanText(pair.manualScore, 24), mG = cleanText(pair.manualGrade, 24);
  let defList = defaultFieldsOf(pair, evalRules);
  let wasDefault = defList.length > 0 || pair.defaulted === '1' || cleanText(pair.scoreSource, 20) === 'default';
  if (!wasDefault && hasContent && !mS && !mG &&
      (!cleanText(pair.freq, 24) || !cleanText(pair.sev, 24))) {
    const def = srvDefaultPair(pair, evalRules);
    if (def) {
      if (def.fields.indexOf('freq') >= 0) pair.freq = def.freq;
      if (def.fields.indexOf('sev') >= 0) pair.sev = def.sev;
      pair.defaulted = '1';
      pair.defaultFields = def.fields.join(',');
      pair.defaultReason = def.note;
      defList = def.fields.slice();
      wasDefault = true;
    }
  }
  const res = ES.evalScore(pair.freq, pair.sev, evalRules);
  if (res.ok) {
    if (hadS && hadS !== res.score && !cleanText(pair.aiScore, 24)) pair.aiScore = hadS;
    if (hadG && hadG !== res.grade && !cleanText(pair.aiGrade, 24)) pair.aiGrade = hadG;
    /* 치명 위험 + 미확인 기본값 남음 → 숫자 점수·등급(자동 하향 주장) 금지
       (원본 항목의 위험 문구가 치명 위험이면 AI가 문구를 바꿔도 치명으로 본다) */
    const srcHazard = (opts && opts.sourcePair && opts.sourcePair.hazard) || '';
    if (defList.length && (FATAL_RE.test(cleanText(pair.hazard, 800)) || FATAL_RE.test(cleanText(srcHazard, 800)))) {
      delete pair.score; delete pair.grade;
      setDefaultFields(pair, defList);
      pair.scoreSource = 'pending';
      pair.evalPending = '현장 확인 전 점수 확정 보류(미확인 기본값 있음)';
      pair.evalIssue = 'fatal_unconfirmed';
      pair.reviewRequired = '1';
      pair.reviewLabel = '치명 위험 미확정 — ' + pair.evalPending;
      return;
    }
    pair.score = res.score;
    if (res.grade) pair.grade = res.grade; else delete pair.grade;
    delete pair.evalPending; delete pair.evalIssue;
    if (defList.length) {
      setDefaultFields(pair, defList);
      pair.scoreSource = 'default';
      pair.reviewRequired = '1';
      pair.reviewLabel = defaultReviewLabel(pair, defList, evalRules);
    } else {
      setDefaultFields(pair, []);
      pair.scoreSource = 'computed';
      if (cleanText(pair.aiScore, 24) || cleanText(pair.aiGrade, 24)) {
        pair.reviewRequired = '1';
        pair.reviewLabel = 'AI 제공 점수 보정됨 — 재검토 필요';
      } else if (cleanText(pair.scaleMemo, 400)) {
        pair.reviewRequired = '1';
        pair.reviewLabel = 'AI 값 정리(검토 필요) — ' + cleanText(pair.scaleMemo, 400);
      } else if (/^기본값\(검토 필요\)/.test(cleanText(pair.reviewLabel, 200))) {
        delete pair.reviewRequired; delete pair.reviewLabel;
      }
    }
  } else {
    const hasInput = !!(cleanText(pair.freq, 24) || cleanText(pair.sev, 24));
    if (!hasContent && !hasInput && !hadS && !hadG && !wasDefault) {
      delete pair.score; delete pair.grade;
      return;
    }
    if (hadS && !cleanText(pair.aiScore, 24)) pair.aiScore = hadS;
    if (hadG && !cleanText(pair.aiGrade, 24)) pair.aiGrade = hadG;
    delete pair.score; delete pair.grade;
    if (defList.length) setDefaultFields(pair, defList);
    else setDefaultFields(pair, []);
    pair.scoreSource = 'pending';
    pair.evalPending = res.reason || '확인 필요';
    pair.evalIssue = 'score_pending';
    pair.reviewRequired = '1';
    pair.reviewLabel = '계산 보류 — ' + pair.evalPending;
  }
}

/* 위험요소 쌍 하나에 평가 규칙을 적용한다(분석·업그레이드 공통 계약).
   opts.sourcePair — 업그레이드 경로의 권위 있는 원본 항목(치명 위험 판정에만 추가 사용). */
function applyEvalToPair(pair, evalRules, opts) {
  if (!pair || !evalRules) return;
  const kind = evalRules.kind;
  if (kind === 'checklist' || kind === 'level3') { applyChoiceEvalToPair(pair, evalRules); return; }
  if (!evalRules.freq && !evalRules.sev) return;
  applyNumericEvalToPair(pair, evalRules, opts);
}

module.exports = {
  EVAL_META_KEYS: EVAL_META_KEYS,
  FATAL_RE: FATAL_RE,
  cleanText: cleanText,
  fieldName: fieldName,
  defaultFieldsOf: defaultFieldsOf,
  setDefaultFields: setDefaultFields,
  isDefaultField: isDefaultField,
  confirmDefaultField: confirmDefaultField,
  defaultReviewLabel: defaultReviewLabel,
  srvMidLabel: srvMidLabel,
  srvDefaultPair: srvDefaultPair,
  copyEvalFields: copyEvalFields,
  applyEvalToPair: applyEvalToPair,
  confirmedFieldsOf: confirmedFieldsOf,
  sourceUnconfirmedFields: sourceUnconfirmedFields,
  sourceConfirmedByHuman: sourceConfirmedByHuman,
  reconcileSource: reconcileSource,
  holdSourceUnmatched: holdSourceUnmatched,
  holdReverseOmitted: holdReverseOmitted
};
