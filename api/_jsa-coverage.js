'use strict';
/* ============================================================================
   HSE-JSA-FILE-AND-DETAILED-01 (Issue #34) — 상세 버전 충분성(coverage) 판정 공용 모듈
   - 상세(detailed) 응답이 '상세 버전'으로 볼 수 있는 범위를 실제로 담았는지 공급자와 무관하게
     같은 기준으로 판정한다. 모드 라벨(detailed)과 실제 분석 충분성은 별개다.
   - 부족하면 조용히 완료로 넘기지 않고 '부분 결과 · 누락 가능' 과 사유를 결과·화면·저장·출력에
     남긴다(자동 무한 재호출 없음 — 보완 재요청·현장 확인은 사용자의 선택).
   - 짧은 단순 작업은 모델이 coverage.scope='simple' 로 밝히고 근거·미확인 범위(needCheck)를
     적은 경우에만 '단순 작업'으로 인정한다(근거 없이 억지로 늘리지 않는다).
   ========================================================================== */

const DETAIL_MIN = {
  flowSteps: 6,       /* 상세 지시 8~12단계 — 이보다 적으면 부분 후보 */
  pairs: 8,           /* 위험·대책 쌍 최소 기준(상세 지시 20~40쌍, 보강 기준 8쌍) */
  phaseRows: 1        /* 세 단계 모두 최소 1쌍 이상 */
};

function arr(v) { return Array.isArray(v) ? v : []; }
function trim(v) { return String(v == null ? '' : v).trim(); }

/* 일반 분석(result.phases/result.flow)과 업그레이드(result.upgraded.items/flowSteps) 모두 지원 */
/* Canonical output uses a numbered, multiline measure string so existing storage,
   editing, PDF and Excel remain lossless. Accept structured provider arrays and
   legacy measure/control strings. Remove only exact duplicates. */
function controlsText(h) {
  h = h || {};
  const chunks = [];
  const add = (v) => {
    if (typeof v !== 'string') return;
    const t = trim(v).replace(/^\s*(?:\d+[.)]|[-•])\s+/, '');
    if (t && !chunks.includes(t)) chunks.push(t);
  };
  const arrays = [h.measures, h.controls, Array.isArray(h.measure) ? h.measure : null, Array.isArray(h.control) ? h.control : null].filter(Array.isArray);
  const legacy = [h.measure, h.control].filter(v => typeof v === 'string' && trim(v));
  if (!arrays.length && legacy.length < 2) return legacy[0] || '';
  arrays.forEach(a => a.forEach(add));
  // If a provider also sends legacy text, preserve separate lines not already present.
  legacy.forEach(t => t.split(/\r?\n/).forEach(add));
  return chunks.map((t,i) => (i+1)+'. '+t).join('\n');
}

function extractParts(result) {
  const r = result || {};
  const phases = arr(r.phases).length ? arr(r.phases) : arr(r.upgraded && r.upgraded.items);
  const flow = arr(r.flow).length ? arr(r.flow) : arr(r.upgraded && r.upgraded.flowSteps);
  return { phases: phases, flow: flow };
}

const REQUIRED_PHASES = ['1. 작업전', '2. 작업시', '3. 작업종료 후'];
function phaseKey(value) {
  const s = trim(value).replace(/\s/g, '');
  if (/작업전/.test(s) && !/종료/.test(s)) return REQUIRED_PHASES[0];
  if (/작업시|작업중/.test(s)) return REQUIRED_PHASES[1];
  if (/종료|작업후/.test(s)) return REQUIRED_PHASES[2];
  return '';
}
function counts(result) {
  const p = extractParts(result);
  const byPhase = p.phases.map(function (ph) {
    const rows = arr(ph && ph.rows);
    let pairs = 0, textRows = 0, incompletePairs = 0;
    rows.forEach(function (row) {
      if (!row) return;
      const hs = arr(row.hazards).filter(function (h) { return h && (trim(h.hazard) || trim(h.measure) || trim(h.control)); });
      const candidates = hs.length ? hs : ((trim(row.hazard) || trim(row.measure) || trim(row.control)) ? [row] : []);
      const n = candidates.filter(function (h) { return trim(h.hazard) && (trim(h.measure) || trim(h.control)); }).length;
      incompletePairs += candidates.length - n;
      pairs += n;
      if (trim(row.task) || trim(row.work) || n) textRows++;
    });
    return { phase: ph && ph.phase, rows: textRows, pairs: pairs, incompletePairs: incompletePairs };
  });
  return {
    flowSteps: new Set(p.flow.map(trim).filter(Boolean)).size,
    incompletePairs: byPhase.reduce(function (n, x) { return n + x.incompletePairs; }, 0),
    pairs: byPhase.reduce(function (n, x) { return n + x.pairs; }, 0),
    byPhase: byPhase
  };
}

function declaredScope(result) {
  const r = result || {};
  let c = r.coverageDeclared || r.declaredCoverage || null;
  if (!c && r.upgraded && r.upgraded.coverageDeclared) c = r.upgraded.coverageDeclared;
  if (!c && r.coverage && typeof r.coverage === 'object' && r.coverage.declared) c = r.coverage.declared;
  if (typeof c === 'string') return { scope: c };
  return (c && typeof c === 'object') ? c : null;
}

/* Hard blockers are not waived by a model's claim that the work is simple. */
function noteMediaCoverage(result, requested) {
  if (!result || !Number.isFinite(requested) || requested <= 0) return;
  const actual = result.evidenceSummary && result.evidenceSummary.sentImages;
  if (!Number.isFinite(actual) || actual >= requested) return;
  result.mediaCoverage = { requested: requested, analyzed: actual, omitted: requested-actual, partial: true };
  if (!Array.isArray(result.limitations)) result.limitations = [];
  if (!Array.isArray(result.needCheck)) result.needCheck = [];
  const msg = '선택 이미지 '+requested+'장 중 '+actual+'장만 공급자에게 전송 — '+(requested-actual)+'장 생략, 부분 결과 · 누락 가능';
  if (!result.limitations.includes(msg)) result.limitations.push(msg);
  if (!result.needCheck.includes(msg)) result.needCheck.push(msg);
}
function hardReasons(result, opts, c) {
  const causes = [];
  if (opts.truncated) causes.push('응답 길이 한도(토큰)로 중간에 끊김 — 뒤쪽 단계·위험이 빠졌을 수 있음');
  const omitted = arr(result && result.limitations).filter(function (x) { return /생략|잘림|잘렸|누락 가능/.test(String(x || '')); });
  if (omitted.length) causes.push('표시 한도로 일부 항목 생략 또는 누락 가능 — ' + omitted[0]);
  if ((declaredScope(result) || {}).complete === false) causes.push('AI가 분석 범위 미완료를 명시함');
  if (c.incompletePairs) causes.push('위험 또는 대책이 빠진 쌍 ' + c.incompletePairs + '건');
  if (!c.pairs) causes.push('완전한 위험·대책 쌍이 없음');
  return causes;
}
function assessDetailed(result, opts) {
  opts = opts || {};
  const c = counts(result);
  const declared = declaredScope(result) || {};
  const scope = String(declared.scope || '').toLowerCase() === 'simple' ? 'simple' : 'standard';
  const hard = hardReasons(result, opts, c);
  const missingPhases = REQUIRED_PHASES.filter(function (p) {
    return !c.byPhase.some(function (x) { return phaseKey(x.phase) === p && x.pairs >= DETAIL_MIN.phaseRows; });
  });
  if (missingPhases.length) hard.push('위험이 비어 있는 단계: ' + missingPhases.join(', '));
  const reasons = hard.slice();
  if (c.flowSteps < DETAIL_MIN.flowSteps) reasons.push('작업 Flow ' + c.flowSteps + '단계(상세 기준 8~12단계)');
  if (c.pairs < DETAIL_MIN.pairs) reasons.push('위험·대책 ' + c.pairs + '쌍(상세 기준 20~40쌍, 최소 ' + DETAIL_MIN.pairs + '쌍)');
  const needCheck = arr(result && result.needCheck);
  const declaredSimple = scope === 'simple' && declared.complete === true &&
    needCheck.some(function (x) { return !!trim(x); }) &&
    arr(declared.unverified).some(function (x) { return !!trim(x); });
  let status, sufficient, label, notice = '';
  if (!reasons.length) {
    status = 'complete'; sufficient = true; label = '상세 버전 — 기준 충족';
  } else if (!hard.length && declaredSimple) {
    /* 짧은 단순 작업: 모델이 단순 작업으로 밝히고 근거·미확인 범위를 적은 경우 — 억지로 늘리지 않는다 */
    status = 'short_simple'; sufficient = true; label = '단순 작업 — 근거와 미확인 범위 명시';
    notice = '단순 작업으로 판단되어 적은 항목만 담았습니다 — 근거와 미확인 범위(현장 확인 필요)를 함께 표시합니다.';
  } else {
    status = 'partial'; sufficient = false; label = '부분 결과 · 누락 가능';
    notice = '부분 결과 · 누락 가능 — ' + reasons.join('; ') + '. 상세 보완을 다시 요청하거나 현장에서 빠진 위험을 확인해 주세요.';
  }
  return {
    requested: 'detailed',
    generated: 'detailed',
    sufficient: sufficient,
    status: status,
    label: label,
    scope: scope,
    counts: c,
    reasons: reasons,
    notice: notice,
    provider: opts.provider || '',
    model: opts.model || '',
    truncated: !!opts.truncated,
    supplemented: !!opts.supplemented,
    unverified: scope === 'simple' ? arr(declared.unverified) : [],
    nextActions: sufficient ? [] : ['상세 보완 재요청(사용자 선택)', '현장 확인 항목 확인']
  };
}

function assessSimple(result, opts) {
  opts = opts || {};
  const c = counts(result);
  const reasons = hardReasons(result, opts, c);
  const sufficient = reasons.length === 0;
  return {
    requested: 'simple',
    generated: 'simple',
    sufficient: sufficient,
    status: sufficient ? 'complete' : 'partial',
    label: sufficient ? '간단 버전' : '부분 결과 · 누락 가능',
    scope: 'simple',
    counts: c,
    reasons: reasons,
    notice: sufficient ? '' : '부분 결과 · 누락 가능 — ' + reasons.join('; ') + '. 상세 보완을 요청하거나 현장에서 확인해 주세요.',
    provider: opts.provider || '',
    model: opts.model || '',
    truncated: !!opts.truncated,
    nextActions: sufficient ? [] : ['상세 보완 재요청(사용자 선택)', '현장 확인 항목 확인']
  };
}

/* 결과에 coverage 를 붙이고, 부족하면 limitations·needCheck 에 같은 사유를 남긴다. */
function attachCoverage(result, opts) {
  opts = opts || {};
  if (!result || typeof result !== 'object') return null;
  const detailed = opts.detailLevel === 'detailed';
  const cov = detailed ? assessDetailed(result, opts) : assessSimple(result, opts);
  result.coverage = cov;
  if (!cov.sufficient) {
    if (!Array.isArray(result.limitations)) result.limitations = [];
    if (!Array.isArray(result.needCheck)) result.needCheck = [];
    if (result.limitations.indexOf(cov.notice) < 0) result.limitations.push(cov.notice);
    const nc = (detailed ? '상세 버전 보완 확인 필요 — ' : '간단 버전 보완 확인 필요 — ') + (cov.reasons[0] || '일부 위험 누락 가능') + '. 현장 확인하거나 상세 보완을 다시 요청하세요.';
    if (result.needCheck.indexOf(nc) < 0) result.needCheck.push(nc);
  } else if (detailed && cov.status === 'short_simple') {
    if (!Array.isArray(result.limitations)) result.limitations = [];
    if (!Array.isArray(result.needCheck)) result.needCheck = [];
    const note = '단순 작업으로 선언됨 — 근거와 미확인 범위(현장 확인 필요)를 명시했으며 위험을 억지로 늘리지 않았습니다.';
    if (result.limitations.indexOf(note) < 0) result.limitations.push(note);
    /* 모델이 밝힌 미확인 범위(coverage.unverified)를 현장 확인 항목으로 옮겨 화면·출력에 남긴다 */
    const unv = Array.isArray(cov.unverified) ? cov.unverified : [];
    unv.forEach(function (u) {
      const line = '현장 확인(단순 작업 선언) — ' + u;
      if (u && result.needCheck.indexOf(line) < 0) result.needCheck.push(line);
    });
  }
  return cov;
}

module.exports = {
  DETAIL_MIN: DETAIL_MIN,
  counts: counts,
  controlsText: controlsText,
  noteMediaCoverage: noteMediaCoverage,
  assessDetailed: assessDetailed,
  assessSimple: assessSimple,
  attachCoverage: attachCoverage
};
