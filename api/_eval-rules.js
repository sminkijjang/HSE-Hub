'use strict';
/* ============================================================================
   SEC-06 — 평가 기법(eval) 규칙 정규화·프롬프트 블록 생성 단일 구현 (api/_eval-rules.js)
   경로가 아니므로 API 라우트 아님.

   api/jsa-analyze.js (실제로 공급자 프롬프트에 넣는 블록 생성) 와
   api/_privacy.js (전송 전 개인정보 검사) 가 **같은 함수**를 쓴다.
     · 정규화 결과(buildEvalBlock 이 만든 문자열)가 곧 검증 대상이다 — 전송 데이터와
       검사 대상이 어긋나지 않는다.
     · 타입은 엄격하다: 문자열 자리에 문자열만, 불리언 자리에 불리언만 받는다.
       숫자·객체를 trimStr 로 문자열로 바꿔 프롬프트에 넣지 않는다.
     · evalTypeError(raw) 는 스키마 타입 위반을 알려 준다 — 호출부(_privacy.js)는
       위반이 있으면 불확실(=fail-closed)로 차단한다.
   ========================================================================== */
const EVAL_KINDS = ['freq_sev', 'checklist', 'level3', 'fourm', 'custom'];
const EVAL_FIELDS = ['freq', 'sev', 'score', 'grade', 'residual', 'check', 'm4'];
const MAX_EVAL_STRING = 4000;      /* 개별 문자열 상한(스키마 방어 — 초과는 타입 위반으로 본다) */

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function isStrOrAbsent(v) { return v === undefined || v === null || typeof v === 'string'; }
function isBoolOrAbsent(v) { return v === undefined || v === null || typeof v === 'boolean'; }

/* 엄격한 문자열 정리 — 문자열만 다룬다(숫자·불리언·객체 → ''). */
function trimStr(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/\s+/g, ' ').trim().slice(0, max || 120);
}

/* 스키마 타입 엄격 검사 — 문자열/불리언 자리에 다른 타입이 오면 true.
   상한을 넘는 배열·너무 긴 문자열도 스키마 위반으로 본다(fail-closed 근거). */
function evalTypeError(raw) {
  if (!isObj(raw)) return true;
  if (!isStrOrAbsent(raw.kind) || !isStrOrAbsent(raw.name) || !isStrOrAbsent(raw.formula) ||
      !isStrOrAbsent(raw.cutoff) || !isBoolOrAbsent(raw.example) || !isBoolOrAbsent(raw.kosha) ||
      !isBoolOrAbsent(raw.residual)) return true;
  const longStr = function (v) { return typeof v === 'string' && v.length > MAX_EVAL_STRING; };
  if (longStr(raw.kind) || longStr(raw.name) || longStr(raw.formula) || longStr(raw.cutoff)) return true;

  const scales = ['freq', 'sev', 'check'];
  for (let i = 0; i < scales.length; i++) {
    const s = raw[scales[i]];
    if (s === undefined || s === null) continue;
    if (!isObj(s)) return true;
    if (!isStrOrAbsent(s.label) || longStr(s.label)) return true;
    if (s.items === undefined || s.items === null) continue;
    if (!Array.isArray(s.items) || s.items.length > 200) return true;
    for (let j = 0; j < s.items.length; j++) {
      const it = s.items[j];
      if (!isObj(it)) return true;
      if (!isStrOrAbsent(it.label) || !isStrOrAbsent(it.desc) || !isStrOrAbsent(it.score)) return true;
      if (longStr(it.label) || longStr(it.desc) || longStr(it.score)) return true;
    }
  }
  if (raw.grades !== undefined && raw.grades !== null) {
    if (!Array.isArray(raw.grades) || raw.grades.length > 200) return true;
    for (let i = 0; i < raw.grades.length; i++) {
      const g = raw.grades[i];
      if (!isObj(g)) return true;
      if (!isStrOrAbsent(g.label) || !isStrOrAbsent(g.min) || !isStrOrAbsent(g.max) || !isStrOrAbsent(g.action)) return true;
      if (longStr(g.label) || longStr(g.min) || longStr(g.max) || longStr(g.action)) return true;
    }
  }
  if (raw.columns !== undefined && raw.columns !== null) {
    if (!Array.isArray(raw.columns) || raw.columns.length > 200) return true;
    for (let i = 0; i < raw.columns.length; i++) {
      const c = raw.columns[i];
      if (typeof c === 'string') { if (longStr(c)) return true; continue; }
      if (!isObj(c) || !isStrOrAbsent(c.header) || longStr(c.header)) return true;
    }
  }
  return false;
}

/* 브라우저가 보낸 규칙을 필요한 부분만 얇게 정리한다(길이·형식 방어).
   타입이 다른 값은 trimStr 가 '' 로 둔다 — 숫자를 문자열로 바꿔 싣지 않는다. */
function readEvalRules(raw) {
  if (!isObj(raw)) return null;
  const kind = trimStr(raw.kind, 20).toLowerCase();
  if (EVAL_KINDS.indexOf(kind) < 0) return null;
  const scale = function (s) {
    if (!isObj(s)) return null;
    const items = (Array.isArray(s.items) ? s.items : []).slice(0, 12).map(function (it) {
      if (!isObj(it)) return null;
      const label = trimStr(it.label, 24);
      if (!label) return null;
      return { label: label, desc: trimStr(it.desc, 80), score: trimStr(it.score, 8) };
    }).filter(Boolean);
    return items.length ? { label: trimStr(s.label, 20) || '척도', items: items } : null;
  };
  const grades = (Array.isArray(raw.grades) ? raw.grades : []).slice(0, 10).map(function (g) {
    if (!isObj(g)) return null;
    const label = trimStr(g.label, 20);
    if (!label) return null;
    return { label: label, min: trimStr(g.min, 8), max: trimStr(g.max, 8), action: trimStr(g.action, 160) };
  }).filter(Boolean);
  const out = {
    kind: kind,
    name: trimStr(raw.name, 40) || kind,
    example: raw.example === true,
    kosha: raw.kosha === true,
    freq: scale(raw.freq),
    sev: scale(raw.sev),
    check: scale(raw.check),
    formula: trimStr(raw.formula, 40),
    grades: grades,
    cutoff: trimStr(raw.cutoff, 200),
    residual: (raw.residual === true || raw.residual === false) ? raw.residual : null,
    columns: (Array.isArray(raw.columns) ? raw.columns : []).slice(0, 12)
      .map(function (c) { return trimStr(isObj(c) && c.header != null ? c.header : c, 30); }).filter(Boolean)
  };
  /* 너무 큰 규칙은 프롬프트를 밀어낸다 — 정리한 뒤에도 길면 기법 이름만 쓴다 */
  if (JSON.stringify(out).length > 6000) return { kind: out.kind, name: out.name, example: out.example, kosha: out.kosha, formula: '', grades: [], cutoff: '', residual: null, columns: out.columns };
  return out;
}

function scaleLine(title, s) {
  if (!s || !s.items || !s.items.length) return '';
  const items = s.items.map(function (it) {
    const d = it.desc ? '(' + it.desc + ')' : '';
    return it.label + d;
  }).join(' / ');
  const lbl = s.label || '척도';
  const shown = (lbl === title || lbl.indexOf(title) >= 0 || title.indexOf(lbl) >= 0) ? lbl : title + '(' + lbl + ')';
  return '- ' + shown + ' 단계: ' + items;
}

function buildEvalBlock(rules) {
  if (!rules) return '';
  const lines = [];
  lines.push('[평가 기법 — 분석표의 위험요소마다 이 칸도 함께 채운다]');
  lines.push('- 기법: ' + rules.name +
    (rules.kosha ? '  ※ KOSHA 공식 기준(안내서: 안전보건공단 위험성평가 안내서 · 고용노동부고시 제2026-73호)' :
      rules.example ? '  ※ 사이트 기본 예시 기준(회사 문서에서 확인한 값이 아님)' : ''));
  const f = scaleLine('빈도', rules.freq);
  const v = scaleLine('강도', rules.sev);
  if (f) lines.push(f);
  if (v) lines.push(v);
  if (rules.check) {
    const cl = rules.check.label || '판정';
    lines.push('- ' + (cl === '판정' ? '판정' : '판정(' + cl + ')') + ' 단계: ' + rules.check.items.map(function (it) {
      return it.label + (it.desc ? '(' + it.desc + ')' : '');
    }).join(' / '));
  }
  if (rules.formula) lines.push('- 위험도 계산식: ' + rules.formula);
  if (rules.grades.length) {
    lines.push('- 등급 기준: ' + rules.grades.map(function (g) {
      const r = (g.min || g.max) ? (' [' + (g.min || '') + (g.max ? '~' + g.max : ' 이상') + ']') : '';
      return g.label + r + (g.action ? ' → ' + g.action : '');
    }).join(' / '));
  }
  if (rules.cutoff) lines.push('- ' + (rules.kind === 'checklist' ? '조치 기준' : '허용 기준') + ': ' + rules.cutoff);
  if (rules.kind === 'checklist' || rules.kind === 'level3') {
    lines.push('- 잔여위험 재평가: 이 기법에서는 쓰지 않는다 — residual 은 빈 문자열.');
  } else {
    lines.push('- 잔여위험 재평가: ' + (rules.residual === true ? '감소대책 후 남는 위험을 다시 평가해 적는다' : rules.residual === false ? '문서상 재평가 절차 없음 — residual 은 빈 문자열' : '문서에서 확인되지 않음 — residual 은 빈 문자열'));
  }
  lines.push('');
  lines.push('[각 hazards[] 항목에 함께 넣을 키 — 모두 문자열]');
  if (rules.kind === 'freq_sev' || rules.kind === 'custom') {
    const fEx = rules.freq && rules.freq.items.length ? rules.freq.items[rules.freq.items.length - 1].label : '3';
    const sEx = rules.sev && rules.sev.items.length ? rules.sev.items[rules.sev.items.length - 1].label : '4';
    lines.push('- freq: 위 빈도 단계의 표기 그대로(예: "' + fEx + '"). sev: 강도 단계 표기 그대로(예: "' + sEx + '").');
    lines.push('- freq·sev 값에는 단계 표기 하나만 적는다(예: freq "2", sev "3"). 설명·괄호·확인 메모·"Check" 같은 문구를 숫자 뒤에 붙이지 않는다 — 확인할 내용은 needCheck 에 적는다.');
    lines.push('- score: 계산식으로 계산한 위험도 숫자(문자열). 예: ' + (rules.formula || '빈도×강도') + '.');
    lines.push('- grade: 위 등급 기준표에 있는 이름만 그대로. 기준에 없는 값이면 빈 문자열.');
    lines.push('- residual: 감소대책을 반영한 뒤 남는 위험도(재평가가 필요할 때만, 같은 계산식으로).');
  } else if (rules.kind === 'checklist') {
    const cLabels = (rules.check && rules.check.items) ? rules.check.items.map(function (it) { return it.label; }) : [];
    const okL = cLabels[0] || '적정';
    const ngL = cLabels[1] || '보완';
    if (rules.check && rules.check.items && rules.check.items.length) {
      lines.push('- check: 위 판정 단계 표기 중 하나만 그대로(' + cLabels.join(' · ') + '). 설명·괄호·메모를 붙이지 않는다. 그 밖의 표기를 만들지 않는다.');
    } else {
      lines.push('- check: 위 단계 표기(예: 상·중·하 또는 O·X) 중 하나만 그대로. 그 밖의 표기를 만들지 않는다.');
    }
    lines.push('- hazard: 안전 조치가 되어 있는지·지켜지고 있는지를 묻는 긍정형 질문으로 쓴다(예: "방호장치가 정상 작동하는가?", "작업대 주변이 정리되어 있는가?"). 위험이 존재하는지를 묻는 부정형(예: "장애물이 배치되어 있는가?")으로 쓰지 않는다.');
    lines.push('- check 판정 기준: 질문의 조건이 사진·입력정보에서 확인되거나 조치가 이행되고 있으면 「' + okL + '」, 미흡·누락이 보이거나 확인되지 않으면 「' + ngL + '」. 근거가 잘 보이지 않는다는 이유만으로 모든 항목을 「' + ngL + '」으로 기울이지 말고, 확인되는 항목은 「' + okL + '」으로 판정한다. 추정으로 판정한 항목은 needCheck 에 적는다.');
    lines.push('- measure: 판정이 「' + ngL + '」일 때 개선대책을 적는다(「' + okL + '」이면 현재 조치 유지).');
    lines.push('- score·grade·residual 은 빈 문자열.');
  } else if (rules.kind === 'level3') {
    if (rules.grades.length) {
      lines.push('- grade: 위 등급(위험성 수준) 표기 중 하나만 그대로(' + rules.grades.map(function (g) { return g.label; }).join(' · ') + '). 설명·괄호·메모를 붙이지 않는다. 그 밖의 표기를 만들지 않는다.');
    } else {
      lines.push('- grade: 위험성 수준 표기 중 하나만 그대로. 그 밖의 표기를 만들지 않는다.');
    }
    lines.push('- grade 판정 기준: 위 등급별 조치 설명을 기준으로 위험성 수준을 가장 가까운 단계 하나로 정한다. 설명을 등급 칸에 함께 적지 않는다.');
    lines.push('- measure: 등급에 따른 감소대책을 적는다.');
    lines.push('- score·freq·sev·residual·check·m4 는 빈 문자열.');
  } else if (rules.kind === 'fourm') {
    lines.push('- m4: 인적 / 기계적 / 작업환경 / 관리적 중 하나(그 위험의 주된 원인 분류).');
    lines.push('- score·grade: 위 기준표의 값. residual: 재평가가 필요할 때만.');
    lines.push('- freq·sev·check 는 빈 문자열.');
  }
  lines.push('- 위 척도·기준에 없는 등급 이름이나 점수를 새로 만들지 않는다. 척도·기준 자체가 없을 때만 빈 문자열로 두고 needCheck 에 「평가 기준 확인 필요」를 적는다.');
  if (rules.kind === 'freq_sev' || rules.kind === 'custom') {
    lines.push('- 빈도(freq)·강도(sev)는 모든 위험요소에 반드시 채운다 — 비워 두지 않는다. 사진·영상 프레임처럼 근거가 약하거나 장면이 짧으면, 보이는 노출 빈도·동작 반복·결과의 중대성으로 주어진 단계 중 가장 가까운 값을 고르고 추정임을 needCheck 에 적는다.');
  } else if (rules.kind === 'checklist') {
    lines.push('- 판정(check)은 모든 위험요소에 반드시 채운다 — 비워 두지 않는다. 근거가 약하면 주어진 판정 중 가장 가까운 값을 고르고 needCheck 에 검토 필요를 적는다.');
  } else if (rules.kind === 'level3') {
    lines.push('- 등급(grade)은 모든 위험요소에 반드시 채운다 — 비워 두지 않는다. 근거가 약하면 주어진 등급 중 가장 가까운 값을 고르고 needCheck 에 검토 필요를 적는다.');
  }
  return lines.join('\n');
}

module.exports = {
  EVAL_KINDS: EVAL_KINDS,
  EVAL_FIELDS: EVAL_FIELDS,
  trimStr: trimStr,
  evalTypeError: evalTypeError,
  readEvalRules: readEvalRules,
  buildEvalBlock: buildEvalBlock
};
