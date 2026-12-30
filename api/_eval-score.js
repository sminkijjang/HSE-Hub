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

/* AI 응답의 빈도·강도·판정·등급 값에 「척도 표기 + 확인 메모」가 한 문자열로 붙어 온 경우를 분리한다.
   예: "2Check 작업대 주변 통로 상태확인 필요" → { label: "2", memo: "Check 작업대 주변 통로 상태확인 필요" }
   원칙 (2026-12-28 릴리 P1 보완 — 서버·클라이언트 동일)
     · 척도 항목의 라벨(또는 점수 숫자)과 정확히 같은 선행 토큰이 있을 때만 나눈다.
     · 남는 메모는 ① 명시적 구조 구분자(공백·콜론·괄호·구분선 등)로 시작하거나
       ② 검증된 메모 표지 단어(Check·확인·메모·비고·근거 등)로 바로 이어져야 한다.
     · 단위·수식·범위·숫자 이어짐·소수(2h·2 hours·2kV·2bar·2mA·2ppm·2A·2×3 작업·2−3 작업·2×·
       2회·23·2.5·2~3·2-3 등)은 추측하지 않고 null(모호) — 확인 필요로 남긴다.
     · 메모는 단위 토큰만으로 이루어지거나 숫자·기호뿐이면 안 된다.
     · 판정 기호(○·×) 메모가 그 항목의 설명과 다른 기호면 모순(적정(×) 등) → 분리하지 않는다.
     · evalScore 자체는 그대로 엄격하다(사용자가 직접 넣은 "3abc" 등은 계산 보류). 이 함수는
       AI 응답 정규화 단계에서만 쓴다. 브라우저 js/jsa-eval.js 의 splitScaleValue 와 같은 규칙이다. */
var SSV_SEP_RE = /^[\s:：,;·\/|\]\)\}\(\[\-–—]+/;
var SSV_MARKER_RE = /^(?:Check|확인|메모|비고|근거|판정|사유|이유|참고|Note|Remark)(?=$|[\s:：,;·\/|\]\)\}\(\[가-힣])/i;
var SSV_AMBIG_START_RE = /^[\d.,~\-−–—×xX*÷/+±<>≤≥=%^°]/;
/* 단위(검증하지 않은 단위 포함 텍스트 차단) — 한국어 단위는 조사·접미사가 붙은 형태까지, 라틴 단위는 낱말 중간(Check 등)은
   제외하고 단위 뒤가 경계(공백·기호·한글)일 때만 단위로 본다. */
var SSV_KR_UNIT = '시간|회차|퍼센트|미터|킬로그램|그램|리터|와트|볼트|암페어|회|개|명|건|번|차|분|초|일|주|월|년|점|세|층|가지|배|톤|캔|병|포|박스';
var SSV_LAT_UNIT = 'kwh|mwh|wh|kw|mw|kva|va|kv|mv|kpa|mpa|gpa|pa|hpa|mbar|bar|psi|atm|mmhg|torr|khz|mhz|ghz|hz|db|lux|lx|ohm|ω|rpm|m/s|m2|m3|㎡|㎥|kj|mj|kgf|lbf|kgs|kg|mg|ug|µg|km|cm|mm|um|µm|inch|ft|yd|mile|ml|µl|ul|gal|lpm|cfm|scfm|ppm|ppb|ppt|℃|°c|°f|mah|hrs|hr|hours|hour|mins|min|minutes|minute|secs|sec|seconds|second|amp|amps|ma|µa|ua|ea|pcs|set|box|bag|deg|w|v|j|n|nm|g|t|ton|m|l|a|s|h|%|‰|mol|mmol|kmol|umol|µmol|kn|knm|degc|degf|volt|volts|watt|watts|joule|joules|pascal|kelvin|coulomb|ampere|amperes|newton|newtons|oz|lb|lbs|ha|acre|btu|cal|kcal';
var SSV_UNIT_HEAD_RE = new RegExp('^(?:(?:' + SSV_KR_UNIT + ')(?=$|[\\s:：,;·\\/|\\]\\)\\}\\(\\[\\-–—의이은는을를로으와과도만씩쯤째짜리])|(?:' + SSV_LAT_UNIT + ')(?=$|[^A-Za-z]))', 'i');
/* 범위·근사 표현(2 이상·2 이하·2 미만·2 정도 …)은 값이 하나로 확정되지 않는다 */
var SSV_RANGE_WORD_RE = /^(?:이상|이하|미만|초과|내외|정도|가량|쯤|이내|about|approx|approximately|over|under|less|more|or)(?=$|[\s:：,;·\/|\]\)\}\(\[])/i;
/* [2026-12-29 릴리 R3 P1] 긍정 판정·등급(적정·○·상 등)을 메모가 부정·확인 불가로 뒤집는 모순 표현.
   예: 적정(부적합), 적정(부적정), 적정(미확인), 적정(안전조치 미실시) → 정상 값+메모로 통과시키지 않고 HOLD.
   [2026-12-29 릴리 R5 P1] 부정 의미 메모(적정(보호구 착용 안 함), 적정(난간 없음), 적정(설치되지 않음))도 엄격 보류.
   단, 「문제 없음·이상 없음·특이사항 없음·위반 없음·결함 없음·이슈 없음」 같은 명확한 안전·무결성 확인 표현만 예외 허용. */
var SSV_CONTRA_NEG_RE = /(?:부적합|부적정|부적절|불합격|불량|불가|불허|불충분|미흡|미비|미확인|미실시|미이행|미준수|미조치|미착용|미확보|미설치|미점검|미비치|위반|위험\s*(?:함|있|노출)|안전\s*미)/;
var SSV_AFFIRM_LABEL_RE = /^(?:적정|적합|양호|합격|우수|좋음|안전|상|높음|이행|준수|시행)$/;
var SSV_SYM_AFFIRM_RE = /^[○●◎✓✔]+$/;
/* 안전·무결성 확인 표현(예외 허용): 문제·이상·특이사항·위반·결함·이슈·누락·파손·고장·불량·누출·손상·균열 등이 「없음」으로 확인된 메모 */
var SSV_INTEGRITY_OK_RE = /(?:문제|이상|특이\s*사항|위반|결함|이슈|누락|파손|고장|불량|미비|부적합|위험|지적|누출|누수|사고|재해|오염|손상|균열|변형)\s*(?:이|가|은|는|도)?\s*없(?:음|다|습니다|으며|고|이)/g;
/* 부정·결여 표현(안 함·없음·되지 않음·안 됨·누락·파손·고장 …) — 긍정 판정 메모에서는 모순 */
var SSV_DEFICIT_NEG_RE = /(?:안\s*함|안함|안\s*됨|안됨|되지\s*않|않음|않다|않습니다|않고|않는|없음|없다|없습니다|누락|파손|고장)/;
function ssvIsAffirmChoice(label, desc) {
  if (SSV_SYM_AFFIRM_RE.test(trim(desc))) return true;
  return SSV_AFFIRM_LABEL_RE.test(trim(label));
}
function ssvMemoContradictsAffirm(memo) {
  var text = String(memo == null ? '' : memo).replace(SSV_INTEGRITY_OK_RE, ' ');
  var re = new RegExp(SSV_CONTRA_NEG_RE.source, 'g');
  var m;
  while ((m = re.exec(text))) {
    var after = text.slice(m.index + m[0].length);
    if (/^\s*(?:없음|없다|없습니다|아님|아니|해당\s*없음|미해당|불요)/.test(after)) continue;
    return true;
  }
  if (SSV_DEFICIT_NEG_RE.test(text)) return true;
  return false;
}
/* 메모 전체가 안전·무결성 확인 표현(문제 없음·이상 없음 등)뿐인가 — 범위 표현(이상…) 오판 방지 */
function ssvIsIntegrityOk(memo) {
  var raw = String(memo == null ? '' : memo);
  if (!raw.trim()) return false;
  return raw.replace(SSV_INTEGRITY_OK_RE, ' ').trim() === '';
}
function ssvEscRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
/* 고른 판정·등급을 메모가 부정하면(예: "적정 아님") 모순으로 본다 */
function ssvNegatesLabel(label, memo) {
  if (!label || label.length < 2) return false;
  return new RegExp(ssvEscRe(label) + '\\s*(?:아님|아니|아닌|불가|않|없음|없다|미흡|부적합)').test(memo);
}
function splitScaleValue(scale, raw) {
  var v = trim(raw);
  if (!v || !scale || !Array.isArray(scale.items) || !scale.items.length) return null;
  var items = scale.items.filter(Boolean);
  for (var i = 0; i < items.length; i++) {
    if (trim(items[i].label) === v) return { label: trim(items[i].label), memo: '', exact: true };
    /* ○·× 처럼 척도 항목 설명이 짧은 기호인 경우 그 기호도 그 항목의 표기로 본다 */
    var ds = trim(items[i].desc);
    if (ds && ds.length <= 2 && ds === v) return { label: trim(items[i].label), memo: '', exact: true };
  }
  /* 척도 항목 설명이 판정 기호(○·× 등)인지 */
  var symbolDesc = '';
  for (var s = 0; s < items.length; s++) {
    var d = trim(items[s].desc);
    if (d && d.length <= 2 && /^[○●◎×✕✗✓✔]+$/.test(d)) { symbolDesc = d; break; }
  }
  var cands = [];
  items.forEach(function (it) {
    var lb = trim(it.label), sc = trim(it.score);
    if (lb) cands.push({ text: lb, label: lb, desc: trim(it.desc) });
    if (sc && /^\d+(?:\.\d+)?$/.test(sc) && sc !== lb) cands.push({ text: sc, label: lb, desc: trim(it.desc) });
  });
  cands.sort(function (a, b) { return b.text.length - a.text.length; });
  for (var c = 0; c < cands.length; c++) {
    var t = cands[c].text;
    if (v.length <= t.length) continue;
    if (v.slice(0, t.length) !== t) continue;
    var rest = v.slice(t.length);
    var mSep = SSV_SEP_RE.exec(rest);
    var body;
    if (mSep) {
      body = rest.slice(mSep[0].length);
      /* 글자 라벨 뒤에는 구분자(공백·괄호·기호)가 와야 한다 — 단어 중간 일치 배제 */
      if (!/^\d/.test(t) && /^[\uAC00-\uD7A3A-Za-z0-9]/.test(rest)) continue;
    } else {
      /* 구조 구분자 없이 바로 이어지는 경우는 검증된 메모 표지 단어만 허용 (예: "2Check …") */
      if (/^\d/.test(t) && /^\d/.test(rest)) continue;
      if (!/^\d/.test(t) && /^[\uAC00-\uD7A3A-Za-z0-9]/.test(rest)) continue;
      if (!SSV_MARKER_RE.test(rest)) continue;
      body = rest;
    }
    var bodyT = body.replace(/^\s+/, '');
    if (!bodyT) continue;
    var memo = body.replace(/^[\s:：,.;·\/|\]\)\}\(\[\-–—]+/, '').replace(/[\s:：,.;·\/|\]\)\}\(]+$/, '').trim();
    if (!memo) continue;
    /* 숫자·수식·단위가 섞인 메모는 검증된 텍스트가 아니다 — 추측하지 않고 계산 보류로 남긴다 */
    if (/\d/.test(memo)) continue;
    var isSym = /^[○●◎×✕✗✓✔]+$/.test(memo);
    if (isSym) {
      /* 판정 기호 메모는 설명이 기호인 척도에서만, 그 항목의 기호와 같을 때만 허용(적정(×) 등 모순 차단) */
      if (!symbolDesc || cands[c].desc !== memo) continue;
      return { label: cands[c].label, memo: memo, exact: false };
    }
    if (memo.length < 2) continue;
    /* 수식·범위·숫자 이어짐·단위·근사 표현 등은 추측하지 않는다 */
    if (SSV_AMBIG_START_RE.test(bodyT)) continue;
    if (SSV_UNIT_HEAD_RE.test(memo)) continue;
    if (SSV_RANGE_WORD_RE.test(memo) && !(ssvIsAffirmChoice(cands[c].label, cands[c].desc) && ssvIsIntegrityOk(memo))) continue;
    if (!/[\uAC00-\uD7A3]/.test(memo) && !/[A-Za-z]{2,}/.test(memo)) continue;
    /* [2026-12-29 릴리 R3 P1] 라틴문자로 시작하는 메모는 검증된 메모 표지(Check·Note·Remark)만 허용한다.
       mol·mmol·kN·degC·Volt 처럼 목록에 없는 물리·화학 단위·약어를 숫자+메모로 통과시키지 않는다. */
    if (/^[A-Za-z]/.test(memo) && !SSV_MARKER_RE.test(memo)) continue;
    /* 모순 체크리스트 라벨 차단 — 다른 항목의 라벨·기호가 메모에 들어 있거나 고른 라벨을 부정하면 거부 */
    var chosen = cands[c].label;
    var contra = false;
    for (var q = 0; q < items.length; q++) {
      if (!items[q]) continue;
      var ol = trim(items[q].label);
      if (!ol || ol === chosen || /^\d+(?:\.\d+)?$/.test(ol)) continue;
      if (ol.length >= 2 && memo.indexOf(ol) >= 0) { contra = true; break; }
      if (ol.length === 1 && memo.indexOf(ol) === 0) { contra = true; break; }
      var od = trim(items[q].desc);
      if (od && od.length <= 2 && /^[○●◎×✕✗✓✔]+$/.test(od) && memo.indexOf(od) >= 0) { contra = true; break; }
    }
    if (contra) continue;
    if (ssvNegatesLabel(chosen, memo)) continue;
    /* [2026-12-29 릴리 R3 P1] 긍정 판정·등급인데 메모가 부정·확인 불가(부적합·부적정·미확인·미실시 등)면 모순 → 거부 */
    if (ssvIsAffirmChoice(chosen, cands[c].desc) && ssvMemoContradictsAffirm(memo)) continue;
    return { label: chosen, memo: memo, exact: false };
  }
  return null;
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
  splitScaleValue: splitScaleValue,
  gradeOf: gradeOf,
  evalScore: evalScore
};
