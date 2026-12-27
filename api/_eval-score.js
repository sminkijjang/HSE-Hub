'use strict';
/* ============================================================================
   HSE-JSA-QUALITY-FIX-01 (Issue #34, Q34-01/Q34-02/Q34-04)
   평가 기법(eval) 점수·등급의 서버측 단일 계산 계약 (api/_eval-score.js)
   경로가 아니므로 API 라우트 아님.

   원칙
     · 실제 표준(규칙)에 명시된 척도·계산식만 계산한다.
     · 지원하지 않는 계산식(예: 빈도÷강도)이나 척도에 없는/모호한 값(예: 99, 3abc)은
       곱셈으로 추정하지 않고 계산 보류(빈 값 + pending 사유)로 돌려준다.
     · 빈 계산식은 KOSHA 공식 기본 프리셋(kosha=true, kind=freq_sev)만 곱셈으로 허용한다.
       불명확한 사용자 양식의 빈 계산식은 추정하지 않는다.
   브라우저(js/jsa-eval.js)의 computeScore·gradeOf 와 같은 규칙을 쓴다.
   ========================================================================== */

function trim(v) { return String(v == null ? '' : v).replace(/^\s+|\s+$/g, ''); }
function strictNum(v) {
  var s = trim(v);
  if (!/^\d+(?:\.\d+)?$/.test(s)) return NaN;
  return Number(s);
}

/* 계산식 → 'mul' | 'add' | '' (미지원·모호)
   토큰을 지우는 방식이 아니라, 정확히 두 피연산자(빈도·강도 — 역순 허용)와 연산자 하나만 남는지
   구조로 검증한다. '빈도×빈도'·'빈도×강도×강도'·'빈도++강도'·'빈도×'·'×'·'강도+강도' 등은 모두 ''.
   허용: [위험도=] 빈도 × 강도 [/ 강도 × 빈도] [=] (× * x 곱 곱하기 곱셈), 빈도 + 강도 (역순, + 합 합계) */
var F_TOKEN = '(?:빈도|가능성|frequency|likelihood)';
var S_TOKEN = '(?:강도|중대성|severity|consequence)';
var MUL_TOKEN = '(?:×|\\*|x|곱하기|곱셈|곱)';
var ADD_TOKEN = '(?:합계|합|\\+)';
var MUL_RE = new RegExp('^' + F_TOKEN + MUL_TOKEN + S_TOKEN + '$|^' + S_TOKEN + MUL_TOKEN + F_TOKEN + '$', 'i');
var ADD_RE = new RegExp('^' + F_TOKEN + ADD_TOKEN + S_TOKEN + '$|^' + S_TOKEN + ADD_TOKEN + F_TOKEN + '$', 'i');
function formulaOp(rules) {
  var raw = trim(rules && rules.formula);
  if (!raw) {
    /* 빈 식: 지원이 명시된 KOSHA 공식 빈도×강도 기본 프리셋만 허용 */
    return (rules && rules.kosha === true && rules.kind === 'freq_sev') ? 'mul' : '';
  }
  var f = raw.replace(/\s+/g, '');
  f = f.replace(/^위험성?도[=:]?/, '').replace(/[=:]+$/, '');
  if (!f) return '';
  /* 나눗셈·뺄셈·혼합 연산은 지원하지 않는다 */
  if (/[÷\/\-−]/.test(f)) return '';
  if (MUL_RE.test(f)) return 'mul';
  if (ADD_RE.test(f)) return 'add';
  return '';
}

/* 척도 검증 — 중복 이름·중복 점수·비숫자 점수·항목 없음은 모두 보류 사유 */
function scaleProblems(scale) {
  if (!scale || !Array.isArray(scale.items) || !scale.items.length) return '척도 항목 없음';
  var labels = {}, scores = {};
  for (var i = 0; i < scale.items.length; i++) {
    var it = scale.items[i];
    if (!it) return '척도 항목 누락';
    var label = trim(it.label);
    if (!label) return '척도 항목 이름 없음';
    if (labels[label]) return '척도 항목 이름 중복: ' + label;
    labels[label] = 1;
    var raw = trim(it.score) || label;
    if (!/^\d+(?:\.\d+)?$/.test(raw)) return '척도 점수가 숫자가 아님: ' + raw;
    var num = String(Number(raw));
    if (scores[num]) return '척도 점수 중복: ' + raw;
    scores[num] = 1;
  }
  return '';
}

/* 등급 검증 — 이름 중복·범위 없음·역전·겹침·비숫자 경계는 모두 보류 사유 */
function gradeProblems(rules) {
  var grades = (rules && Array.isArray(rules.grades)) ? rules.grades : [];
  if (!grades.length) return '';
  var labels = {}, ranges = [];
  for (var i = 0; i < grades.length; i++) {
    var g = grades[i];
    if (!g) return '등급 항목 누락';
    var label = trim(g.label);
    if (!label) return '등급 이름 없음';
    if (labels[label]) return '등급 이름 중복: ' + label;
    labels[label] = 1;
    var mn = trim(g.min), mx = trim(g.max);
    if (mn !== '' && !/^\d+(?:\.\d+)?$/.test(mn)) return '등급 하한이 숫자가 아님: ' + label + ' (' + mn + ')';
    if (mx !== '' && !/^\d+(?:\.\d+)?$/.test(mx)) return '등급 상한이 숫자가 아님: ' + label + ' (' + mx + ')';
    if (mn === '' && mx === '') return '등급 범위 없음: ' + label;
    var lo = mn === '' ? -Infinity : Number(mn);
    var hi = mx === '' ? Infinity : Number(mx);
    if (lo > hi) return '등급 범위 역전: ' + label + ' (' + mn + ' > ' + mx + ')';
    ranges.push({ lo: lo, hi: hi, label: label });
  }
  ranges.sort(function (a, b) { return a.lo - b.lo; });
  for (var k = 1; k < ranges.length; k++) {
    if (ranges[k].lo <= ranges[k - 1].hi) return '등급 범위 겹침: ' + ranges[k - 1].label + ' / ' + ranges[k].label;
  }
  return '';
}

/* 척도(단계 표기)에 정확히 있는 값만 숫자로 읽는다. 범위 밖·모호한 값은 NaN. */
function scaleNumber(scale, val) {
  var v = trim(val);
  if (!v || !scale || !Array.isArray(scale.items) || !scale.items.length) return NaN;
  var item = null;
  for (var i = 0; i < scale.items.length; i++) {
    var it = scale.items[i];
    if (it && trim(it.label) === v) { item = it; break; }
  }
  if (!item) return NaN;
  var raw = trim(item.score) || trim(item.label);
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return NaN;
  return Number(raw);
}

function gradeOf(score, rules) {
  var n = strictNum(score);
  if (!isFinite(n) || !rules || !rules.grades || !rules.grades.length) return '';
  if (gradeProblems(rules)) return '';
  var hit = '';
  rules.grades.forEach(function (g) {
    if (hit || !g) return;
    var lo = strictNum(g.min), hi = strictNum(g.max);
    if (isFinite(lo) && isFinite(hi) && n >= lo && n <= hi) hit = trim(g.label);
    else if (isFinite(lo) && !isFinite(hi) && n >= lo) hit = trim(g.label);
    else if (!isFinite(lo) && isFinite(hi) && n <= hi) hit = trim(g.label);
  });
  return hit;
}

/* 반환: { ok, score, grade, status, reason }
   status: 'ok' | 'no_rule' | 'unsupported_formula' | 'missing_scale' | 'missing_value'
           | 'invalid_freq' | 'invalid_sev' */
function evalScore(freq, sev, rules) {
  if (!rules) return { ok: false, score: '', grade: '', status: 'no_rule', reason: '평가 기준 없음' };
  var op = formulaOp(rules);
  if (!op) {
    var rawF = trim(rules.formula);
    return {
      ok: false, score: '', grade: '', status: 'unsupported_formula',
      reason: rawF ? ('지원하지 않는 계산식: ' + rawF) : '계산식 미확인 — 확인 필요'
    };
  }
  if (!rules.freq || !rules.sev) return { ok: false, score: '', grade: '', status: 'missing_scale', reason: '빈도·강도 척도 미확인' };
  var scProbF = scaleProblems(rules.freq), scProbS = scaleProblems(rules.sev);
  if (scProbF || scProbS) return { ok: false, score: '', grade: '', status: 'invalid_scale', reason: '척도 오류 — ' + (scProbF || scProbS) };
  var grProb = gradeProblems(rules);
  if (grProb) return { ok: false, score: '', grade: '', status: 'invalid_grades', reason: '등급 기준 오류 — ' + grProb };
  if (!trim(freq) || !trim(sev)) return { ok: false, score: '', grade: '', status: 'missing_value', reason: '빈도·강도 미입력' };
  var f = scaleNumber(rules.freq, freq);
  if (!isFinite(f)) return { ok: false, score: '', grade: '', status: 'invalid_freq', reason: '빈도 값이 척도에 없음: ' + trim(freq) };
  var s = scaleNumber(rules.sev, sev);
  if (!isFinite(s)) return { ok: false, score: '', grade: '', status: 'invalid_sev', reason: '강도 값이 척도에 없음: ' + trim(sev) };
  var out = op === 'add' ? f + s : f * s;
  out = Math.round(out * 1e6) / 1e6;
  var sc = String(out);
  return { ok: true, score: sc, grade: gradeOf(sc, rules), status: 'ok', reason: '' };
}

module.exports = {
  trim: trim,
  strictNum: strictNum,
  formulaOp: formulaOp,
  scaleProblems: scaleProblems,
  gradeProblems: gradeProblems,
  scaleNumber: scaleNumber,
  gradeOf: gradeOf,
  evalScore: evalScore
};
