/**
 * HSE-JSA-QUALITY-FIX-01 (Issue #34, P0) — 오프라인 합성 회귀 시험 (Node)
 *
 *   node tests/jsa-quality-check.mjs
 *
 * 외부 AI·DB·네트워크 호출 0건. 실제 응답 대신 스텁과 로컬 합성 저장소만 사용한다.
 *  - Q34-01: computeScore 엄격 검증 — 미지원 식(빈도÷강도)·범위 밖(99)·모호한 값(3abc)·빈 식(사용자 양식) 계산 보류
 *  - Q34-02: ensureScores·commit — AI가 틀린 score/grade 재계산(원래 AI 값 보존·재검토 표시),
 *            freq 삭제 시 파생 score/grade·행 별칭 제거, 모든 위험쌍 적용, 수동 전문 판단 분리·근거 기록
 *  - Q34-03: 전용 영상(jsa-p45)·일반·일괄·업그레이드 경로 모두 공통 eval 전달 + 업그레이드 API 기준 적용·보존
 *  - Q34-04: api/jsa-analyze.js normalize — 전송된 이미지/프레임(폴백 3장 포함) 대조, 없는 근거 차단,
 *            관측/추론/확인불가 구분, 간단 모드 2번째 위험쌍 보존, 미분석·축약 명시, 안전 확정 금지
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

let passed = 0, failed = 0;
const failures = [];
function check(label, cond, detail = '') {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
}
function section(t) { console.log('\n■ ' + t); }

/* ==========================================================================
   1) js/jsa-eval.js — VM 안에서 실제 소스 그대로 실행
   ========================================================================== */
const EVAL_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa-eval.js'), 'utf8');
const EVAL_SRC = EVAL_RAW.replace(/\}\)\(\);\s*$/, '\n  window.__q34 = { computeScore: computeScore, evalScore: (typeof evalScore === \'function\' ? evalScore : function () { return { ok: false, score: \'\', grade: \'\', status: \'not_implemented\', reason: \'\' }; }), gradeOf: gradeOf, ensureScores: ensureScores, commit: commit, lines: lines, state: st };\n})();\n');
if (EVAL_SRC === EVAL_RAW) { console.error('jsa-eval.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

function mkEl(id) {
  return {
    id, value: '', innerHTML: '', textContent: '', className: '', style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return ''; }, removeAttribute() {},
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, focus() {}, blur() {},
    click() {}, insertAdjacentHTML() {}, scrollIntoView() {}
  };
}
function makeEvalEnv() {
  const els = new Map();
  const document = {
    readyState: 'loading',
    getElementById(id) { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {},
    createElement() { return mkEl('_new'); },
    body: mkEl('body'), documentElement: mkEl('html')
  };
  const window = {
    location: { search: '', href: 'https://hse.example/jsa.html' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document, navigator: { userAgent: 'node' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    confirm() { return true; }, alert() {}, console,
    JSA: { state: { doc: null }, markEdited() { this._edited = true; }, renderPreview() {}, toast() {} },
    CustomEvent: class { constructor(t) { this.type = t; } }
  };
  window.window = window;
  const sandbox = {
    window, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
    URLSearchParams, CustomEvent: window.CustomEvent, navigator: window.navigator,
    location: window.location, localStorage: window.localStorage, JSA: window.JSA,
    performance: { now: () => Date.now() }, alert() {}, confirm() { return true; }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(EVAL_SRC, sandbox, { filename: 'jsa-eval.js' });
  return { T: window.__q34, window, document };
}

/* KOSHA 3×3 기본 프리셋(확인된 값만) */
const KOSHA_3X3 = {
  kind: 'freq_sev', name: 'KOSHA 빈도×강도법 (3×3)', kosha: true, formula: '빈도 × 강도', example: false,
  freq: { label: '빈도(가능성)', items: [{ label: '1', desc: '', score: '1' }, { label: '2', desc: '', score: '2' }, { label: '3', desc: '', score: '3' }] },
  sev: { label: '강도(중대성)', items: [{ label: '1', desc: '', score: '1' }, { label: '2', desc: '', score: '2' }, { label: '3', desc: '', score: '3' }] },
  check: null,
  grades: [
    { label: '낮음', min: '1', max: '3', action: '' },
    { label: '보통', min: '4', max: '6', action: '' },
    { label: '높음', min: '7', max: '9', action: '' }
  ],
  cutoff: '', residual: null, columns: [], source: ''
};
const COMPANY_4X5 = {
  kind: 'freq_sev', name: '빈도×강도 (4×5)', kosha: false, formula: '빈도×강도', example: false,
  freq: { label: '가능성', items: ['1', '2', '3', '4'].map((x) => ({ label: x, desc: '', score: x })) },
  sev: { label: '중대성', items: ['1', '2', '3', '4', '5'].map((x) => ({ label: x, desc: '', score: x })) },
  check: null,
  grades: [
    { label: '낮음', min: '1', max: '4', action: '' }, { label: '중간', min: '5', max: '8', action: '' },
    { label: '높음', min: '9', max: '12', action: '' }, { label: '매우 높음', min: '13', max: '20', action: '' }
  ],
  cutoff: '', residual: true, columns: [], source: ''
};

const ev = makeEvalEnv();
const { T } = ev;

console.log('\n============================================================');
console.log(' HSE-JSA-QUALITY-FIX-01 — 오프라인 합성 회귀 시험');
console.log('============================================================');

section('Q34-01 computeScore·evalScore 엄격 검증 (미지원 식·범위 밖·모호한 값)');
{
  check('지원 계산식 빈도×강도: 3×3 = 9', T.computeScore('3', '3', KOSHA_3X3) === '9', T.computeScore('3', '3', KOSHA_3X3));
  check('회사 4×5: 2×4 = 8', T.computeScore('2', '4', COMPANY_4X5) === '8', T.computeScore('2', '4', COMPANY_4X5));
  const div = T.evalScore('3', '3', Object.assign({}, KOSHA_3X3, { formula: '빈도÷강도' }));
  check('미지원 식 빈도÷강도 → 계산 보류(빈 값)', T.computeScore('3', '3', Object.assign({}, KOSHA_3X3, { formula: '빈도÷강도' })) === '' && div.status === 'unsupported_formula', JSON.stringify(div));
  check('미지원 식 빈도/강도 → 빈 값', T.computeScore('3', '3', Object.assign({}, KOSHA_3X3, { formula: '빈도/강도' })) === '');
  check('미지원 식 빈도-강도 → 빈 값', T.computeScore('3', '3', Object.assign({}, KOSHA_3X3, { formula: '빈도-강도' })) === '');
  check('혼합 식 빈도×강도+1 → 빈 값(추정 금지)', T.computeScore('3', '3', Object.assign({}, KOSHA_3X3, { formula: '빈도×강도+1' })) === '');
  const o1 = T.evalScore('99', '3', KOSHA_3X3);
  check("1~3 범위 밖 '99' → 계산 보류", o1.ok === false && o1.score === '' && o1.status === 'invalid_freq', JSON.stringify(o1));
  const o2 = T.evalScore('3abc', '2', KOSHA_3X3);
  check("모호한 값 '3abc' → 계산 보류", o2.ok === false && o2.score === '' && o2.status === 'invalid_freq', JSON.stringify(o2));
  const o3 = T.evalScore('3', '7', KOSHA_3X3);
  check("강도 범위 밖 '7' → 계산 보류", o3.ok === false && o3.score === '' && o3.status === 'invalid_sev', JSON.stringify(o3));
  const emptyCustom = Object.assign({}, KOSHA_3X3, { formula: '', kosha: false, kind: 'custom' });
  check('빈 식 — 불명확 사용자 양식은 추정 금지(빈 값)', T.computeScore('3', '3', emptyCustom) === '', T.computeScore('3', '3', emptyCustom));
  const emptyPreset = Object.assign({}, KOSHA_3X3, { formula: '' });
  check('빈 식 — 지원 명시 KOSHA 기본 프리셋만 곱셈 허용(3×3=9)', T.computeScore('3', '3', emptyPreset) === '9', T.computeScore('3', '3', emptyPreset));
  check('빈도·강도 한쪽 빈 값 → 빈 값', T.computeScore('', '3', KOSHA_3X3) === '' && T.computeScore('2', '', KOSHA_3X3) === '');
  check('덧셈 식 빈도+강도: 2+3=5', T.computeScore('2', '3', Object.assign({}, KOSHA_3X3, { formula: '빈도+강도' })) === '5');
  check('등급: 9 → 높음, 6 → 보통, 3 → 낮음', T.gradeOf('9', KOSHA_3X3) === '높음' && T.gradeOf('6', KOSHA_3X3) === '보통' && T.gradeOf('3', KOSHA_3X3) === '낮음');
}

section('Q34-02 ensureScores — AI가 제공한 잘못된 score/grade 재계산·원문 보존·모든 위험쌍');
{
  T.state.kind = 'freq_sev';
  T.state.rules = KOSHA_3X3;
  const doc = {
    phases: [{
      phase: '1. 작업전', rows: [{
        task: '밸브 점검',
        hazards: [
          { hazard: '누출', measure: '점검', freq: '3', sev: '3', score: '1', grade: '낮음' },
          { hazard: '전도', measure: '고정', freq: '2', sev: '2', score: '99', grade: '높음' }
        ]
      }]
    }]
  };
  T.ensureScores(doc);
  const p0 = doc.phases[0].rows[0].hazards[0];
  const p1 = doc.phases[0].rows[0].hazards[1];
  const r0 = doc.phases[0].rows[0];
  check('쌍1: 3×3인데 AI가 준 1/낮음 → 9/높음으로 재계산', p0.score === '9' && p0.grade === '높음', p0.score + '/' + p0.grade);
  check('쌍1: 원래 AI 값은 aiScore/aiGrade 로 보존', p0.aiScore === '1' && p0.aiGrade === '낮음', p0.aiScore + '/' + p0.aiGrade);
  check('쌍1: 재검토 표시(reviewRequired/reviewLabel)', p0.reviewRequired === '1' && /재검토/.test(p0.reviewLabel || ''), p0.reviewLabel);
  check('쌍2도 재계산: 2×2=4/보통 (AI 99/높음 보정)', p1.score === '4' && p1.grade === '보통' && p1.aiScore === '99', p1.score + '/' + p1.grade);
  check('행 별칭도 첫 쌍의 계산값으로 갱신(3/9/높음)', r0.freq === '3' && r0.score === '9' && r0.grade === '높음', [r0.freq, r0.score, r0.grade].join('/'));
  const lns = T.lines(doc);
  check('결과표 줄: 두 위험쌍이 각자의 점수로(쌍2에 쌍1 별칭이 새지 않음)', lns.length === 2 && lns[0].score === '9' && lns[1].score === '4' && lns[1].freq === '2', lns.map((x) => x.freq + ':' + x.score).join(' '));
}

section('Q34-02 ensureScores — 예전 행 단위 저장본 · 계산 불가(미지원 식) 시 파생값 삭제');
{
  T.state.rules = KOSHA_3X3;
  const legacy = { phases: [{ phase: '1. 작업전', rows: [{ task: '예전 행', hazard: '추락', measure: '난간', freq: '2', sev: '3', score: '1', grade: '낮음' }] }] };
  T.ensureScores(legacy);
  const lr = legacy.phases[0].rows[0];
  check('예전 행 단위 저장본: 2×3=6/보통 재계산 + AI 원문 보존', lr.score === '6' && lr.grade === '보통' && lr.aiScore === '1' && lr.aiGrade === '낮음', [lr.score, lr.grade, lr.aiScore].join('/'));

  T.state.rules = Object.assign({}, KOSHA_3X3, { formula: '빈도÷강도' });
  const bad = { phases: [{ phase: '1. 작업전', rows: [{ task: '불량식', hazards: [{ hazard: 'A', measure: 'B', freq: '2', sev: '3', score: '6', grade: '보통' }] }] }] };
  T.ensureScores(bad);
  const bp = bad.phases[0].rows[0].hazards[0];
  check('미지원 식이면 파생 score/grade 를 지우고 계산 보류·재검토 표시', !bp.score && !bp.grade && bp.scoreSource === 'pending' && /지원하지 않는 계산식/.test(bp.evalPending || '') && bp.reviewRequired === '1', JSON.stringify({ s: bp.score, g: bp.grade, p: bp.evalPending }));
  check('계산 보류여도 이전 값은 aiScore/aiGrade 로 보존(원문 덮지 않음)', bp.aiScore === '6' && bp.aiGrade === '보통');
  T.state.rules = KOSHA_3X3;
}

section('Q34-02 commit — freq 수정/삭제 시 파생 score/grade·행 별칭까지 정리, 모든 위험쌍');
{
  T.state.rules = KOSHA_3X3;
  const doc = {
    phases: [{
      phase: '1. 작업전', rows: [{
        task: '청소',
        hazards: [
          { hazard: 'A', measure: 'a', freq: '2', sev: '3' },
          { hazard: 'B', measure: 'b', freq: '1', sev: '2' }
        ]
      }]
    }]
  };
  ev.window.JSA.state.doc = doc;
  T.ensureScores(doc);
  check('초기: 쌍1 2×3=6/보통, 쌍2 1×2=2/낮음', doc.phases[0].rows[0].hazards[0].score === '6' && doc.phases[0].rows[0].hazards[1].score === '2');
  T.commit(0, 0, 0, 'freq', '');
  const row = doc.phases[0].rows[0];
  const h0 = row.hazards[0], h1 = row.hazards[1];
  check('freq 삭제: 쌍1.freq="" · score/grade 제거', h0.freq === '' && !h0.score && !h0.grade, JSON.stringify({ freq: h0.freq, score: h0.score, grade: h0.grade }));
  check('freq 삭제: 계산 보류 사유·재검토 표시', h0.scoreSource === 'pending' && /빈도·강도/.test(h0.evalPending || '') && h0.reviewRequired === '1', h0.evalPending);
  check('freq 삭제: 행 별칭(freq/score/grade)에서도 제거(잔존 없음)', !('freq' in row) && !('score' in row) && !('grade' in row), JSON.stringify({ f: row.freq, s: row.score, g: row.grade }));
  check('두 번째 위험쌍은 영향 없음(1×2=2/낮음)', h1.freq === '1' && h1.score === '2' && h1.grade === '낮음');
  const l0 = T.lines(doc);
  check('결과표: 삭제된 쌍1은 빈 점수, 쌍2는 그대로', !l0[0].score && !l0[0].freq && l0[1].score === '2', JSON.stringify(l0.map((x) => [x.freq, x.score])));
  T.commit(0, 0, 0, 'freq', '3');
  check('freq 3 입력: 3×3=9/높음 재계산·행 별칭 복원', h0.score === '9' && h0.grade === '높음' && row.freq === '3' && row.score === '9', [h0.score, h0.grade].join('/'));
  T.commit(0, 0, 1, 'sev', '3');
  check('쌍2 강도 변경: 1×3=3/낮음만 바뀌고 쌍1은 9/높음 유지', h1.score === '3' && h1.grade === '낮음' && h0.score === '9');
  T.commit(0, 0, 1, 'freq', '99');
  check("범위 밖 '99' 입력: 쌍2 파생값 제거·계산 보류(추정 금지)", !h1.score && !h1.grade && h1.evalPending, h1.evalPending);
}

section('Q34-02 commit — 수동 전문 판단 분리·근거 기록·재검토 표시');
{
  T.state.rules = KOSHA_3X3;
  const doc = { phases: [{ phase: '1. 작업전', rows: [{ task: '수동', hazards: [{ hazard: 'A', measure: 'a', freq: '2', sev: '3' }] }] }] };
  ev.window.JSA.state.doc = doc;
  T.ensureScores(doc);
  const h = doc.phases[0].rows[0].hazards[0];
  check('초기 자동 계산 2×3=6/보통', h.score === '6' && h.grade === '보통' && h.scoreSource === 'computed');
  T.commit(0, 0, 0, 'score', '5');
  check('위험도 직접 입력(5): 수동 판단으로 분리(manualScore=5, calcScore=6·calcGrade=보통 보존)', h.score === '5' && h.manualScore === '5' && h.calcScore === '6' && h.calcGrade === '보통', JSON.stringify({ s: h.score, m: h.manualScore, c: h.calcScore }));
  check('수동 판단 근거 자동 기록·재검토 표시', !!h.manualBasis && h.scoreSource === 'manual' && h.reviewRequired === '1' && /수동 전문 판단/.test(h.reviewLabel || ''), h.manualBasis);
  check('수동 위험도 5 → 규칙 등급 재매김(보통)', h.grade === '보통', h.grade);
  T.commit(0, 0, 0, 'manualBasis', '현장 경험상 노출 시간이 짧음');
  check('판단 근거 수정 기록', h.manualBasis === '현장 경험상 노출 시간이 짧음');
  T.ensureScores(doc);
  check('다시 열어도 수동 판단 유지(자동 계산으로 덮지 않음)', h.score === '5' && h.manualScore === '5' && h.scoreSource === 'manual');
  T.commit(0, 0, 0, 'grade', '높음');
  check('등급 직접 입력도 수동 판단으로 분리(manualGrade=높음)', h.grade === '높음' && h.manualGrade === '높음' && h.score === '5');
  T.commit(0, 0, 0, 'freq', '3');
  check('빈도 변경 시 수동 판단 초기화 후 3×3=9/높음 자동 재계산', h.score === '9' && h.grade === '높음' && !h.manualScore && !h.manualGrade && h.scoreSource === 'computed', JSON.stringify({ s: h.score, g: h.grade, src: h.scoreSource }));
}

/* ==========================================================================
   2) Q34-03 — 클라이언트 경로별 공통 eval 전달(정적 계약 + 업그레이드 API 런타임)
   ========================================================================== */
section('Q34-03 공통 평가 기준(eval) 전달 — 일반·일괄·업그레이드·전용 영상');
{
  const jsaSrc = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
  const p45Src = fs.readFileSync(path.join(ROOT, 'js/jsa-p45.js'), 'utf8');
  const evalLine = "eval: (window.JSAEval && window.JSAEval.payload) ? window.JSAEval.payload() : null";
  const count = (s, sub) => s.split(sub).length - 1;
  check('일반 분석(jsa.js analyze) eval 전달', /detailLevel: level,[\s\S]{0,400}?eval: \(window\.JSAEval/.test(jsaSrc));
  check('일괄 생성(jsa.js batchRequest) eval 전달', /function batchRequest[\s\S]{0,1400}?eval: \(window\.JSAEval/.test(jsaSrc));
  check('업그레이드(jsa.js runUpgrade) eval 전달', /upgradeApi[\s\S]{0,1400}?eval: \(window\.JSAEval/.test(jsaSrc));
  check('전용 영상(jsa-p45.js runVideoAnalyze) eval 전달 — 실제 sourceType 식(textOnly?photo:video)과 eval 블록', /sourceType:\s*textOnly\s*\?\s*'photo'\s*:\s*'video'[\s\S]{0,900}?eval: \(window\.JSAEval/.test(p45Src));
  check('jsa.js 에 eval 전달 지점 3곳', count(jsaSrc, evalLine) === 3, String(count(jsaSrc, evalLine)));
  check('jsa-p45.js 에 eval 전달 1곳', count(p45Src, evalLine) === 1, String(count(p45Src, evalLine)));
  check('기존 UI 삭제 없음 — 전용 영상 패널·평가 방식 선택 HTML/버튼 보존', fs.readFileSync(path.join(ROOT, 'jsa.html'), 'utf8').includes('videoDedicatedBox') && fs.readFileSync(path.join(ROOT, 'jsa.html'), 'utf8').includes('evalMethodSelect') && p45Src.includes("id=\"vAnalyze\""));
}

/* Q34-03 전용 영상 — 정적 regex 대신 실제 runVideoAnalyze 동작(합성 DOM·BYOK·fetch 스텁, 외부 호출 0) */
{
  const P45_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa-p45.js'), 'utf8');
  const P45_TAIL_RE = /\n\s*if \(document\.readyState === 'loading'\) document\.addEventListener\('DOMContentLoaded', init\);\s*\n\s*else init\(\);\s*\n\}\)\(\);\s*$/;
  const P45_SRC = P45_RAW.replace(P45_TAIL_RE, '\n  window.__p45test = { runVideoAnalyze: runVideoAnalyze, V: V };\n})();\n');
  if (P45_SRC === P45_RAW) { console.error('jsa-p45.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

  function mkP45Env(byok) {
    const els = new Map();
    function el(id) {
      if (!els.has(id)) {
        const set = new Set();
        els.set(id, {
          id, value: '', innerHTML: '', textContent: '', disabled: false, className: '', hidden: false,
          style: {}, dataset: {}, files: null,
          classList: { add(c) { set.add(c); }, remove(c) { set.delete(c); }, toggle(c, v) { if (v === undefined ? !set.has(c) : v) set.add(c); else set.delete(c); }, contains(c) { return set.has(c); } },
          setAttribute() {}, getAttribute() { return null; }, removeAttribute() {}, addEventListener() {}, removeEventListener() {},
          appendChild() {}, removeChild() {}, querySelector() { return null; }, querySelectorAll() { return []; }, focus() {}, blur() {}, click() {}, scrollIntoView() {}
        });
      }
      return els.get(id);
    }
    const calls = { fetch: [], applied: [], views: [] };
    const EVAL_PAYLOAD = { kind: 'freq_sev', name: 'KOSHA 빈도×강도법 (3×3)', formula: '빈도 × 강도', freq: KOSHA_3X3.freq, sev: KOSHA_3X3.sev, grades: KOSHA_3X3.grades };
    let analyzingDuringFetch = null;
    const timers = [];
    const document = {
      readyState: 'loading',
      getElementById: el, querySelector() { return null; }, querySelectorAll() { return []; },
      addEventListener() {}, removeEventListener() {}, createElement(tag) { return el('_new_' + tag); },
      body: el('body'), documentElement: el('html')
    };
    const window = {
      document, localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      location: { hash: '', href: 'https://hse.example/jsa.html' }, history: { replaceState() {} },
      innerWidth: 390, innerHeight: 844, addEventListener() {}, removeEventListener() {},
      confirm() { return true; }, alert() {}, scrollTo() {},
      JSAEval: { payload() { return EVAL_PAYLOAD; } },
      HSEBYOK: byok,
      HSEAuth: { authHeaders() { return { Authorization: 'Bearer synthetic-test-jwt' }; } },
      JSARedact: { isOn() { return false; } },
      JSA: null
    };
    const JSA = {
      state: { docEpoch: 1, detailLevel: 'detailed', docs: [], doc: null, edited: false, analyzing: false, busy: false, mediaRefs: null, current: null },
      readForm() { return { taskName: '컨베이어 점검', date: '2026-12-31' }; },
      p45: { applyExternal(result, info, level, extra) { calls.applied.push({ info, level, extra }); } },
      setView(v) { calls.views.push(v); }
    };
    window.JSA = JSA;
    window.window = window;
    const sandbox = {
      window, document, JSA, console,
      setTimeout(fn, ms) { timers.push(ms); return timers.length; },
      clearTimeout() {}, setInterval() { return 0; }, clearInterval() {},
      fetch: async (url, opts) => {
        analyzingDuringFetch = window.__p45test.V.analyzing;
        calls.fetch.push({ url: String(url), method: opts && opts.method, body: JSON.parse(String((opts && opts.body) || '{}')) });
        return { ok: true, status: 200, json: async () => ({ ok: true, model: 'stub-vision', ms: 12, result: { summary: '영상 점검', flow: ['1. 준비', '2. 작업'], phases: [{ phase: '1. 작업전', rows: [] }], needCheck: [] } }) };
      },
      confirm() { return true; }, alert() {}, URLSearchParams
    };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(P45_SRC, sandbox, { filename: 'jsa-p45.js' });
    return { T: window.__p45test, window, document, els, calls, EVAL_PAYLOAD, analyzing: () => analyzingDuringFetch, timers };
  }
  const FRAME = (t) => ({ ts: '00:0' + t, t: t, b64: 'FRAME_B64_' + t, thumb: 'data:image/jpeg;base64,AAAA', tw: 320, th: 180, kb: 12, regions: [] });
  const OK_BYOK = { analysisAllowed: () => true, state: () => ({ blocked: false, hasKey: false, provider: '', fallbackToServer: false }), payload: () => ({}) };

  /* 잠금 — BYOK 상태 확인 전(analysisAllowed=false)이면 어떤 fetch 도 하지 않는다 */
  const locked = mkP45Env({ analysisAllowed: () => false, state: () => ({ blocked: true }), payload: () => ({}) });
  locked.T.V.frames = [FRAME(3)]; locked.T.V.sourceEpoch = 1;
  await locked.T.runVideoAnalyze();
  const lockStatus = locked.els.get('vAnalyzeStatus');
  check('runVideoAnalyze 잠금: BYOK 차단 상태면 fetch 0회 · analyzing=false · 차단 안내',
    locked.calls.fetch.length === 0 && locked.T.V.analyzing === false && lockStatus && /영상 분석을 잠시 막았습니다/.test(String(lockStatus.innerHTML || '')),
    'fetch=' + locked.calls.fetch.length + ' analyzing=' + locked.T.V.analyzing);

  /* video 모드 — fetch 1회 · eval 포함 · sourceType=video · 프레임 1장 · analyzing 리셋 */
  const vid = mkP45Env(OK_BYOK);
  vid.T.V.frames = [FRAME(12)]; vid.T.V.sourceEpoch = 1;
  await vid.T.runVideoAnalyze();
  const vb = vid.calls.fetch[0] && vid.calls.fetch[0].body;
  check('runVideoAnalyze video 모드: fetch 1회 · eval 페이로드 · sourceType=video · 프레임 1장+frameTimestamps [12] · 개인정보 가드(오디오 제외) 유지',
    vid.calls.fetch.length === 1 && vb && vb.eval && vb.eval.kind === 'freq_sev' && vb.eval.formula === '빈도 × 강도' &&
    vb.sourceType === 'video' && Array.isArray(vb.photos) && vb.photos.length === 1 &&
    Array.isArray(vb.frameTimestamps) && vb.frameTimestamps.length === 1 && vb.frameTimestamps[0] === 12 &&
    vb.redaction && vb.redaction.audio === 'excluded' &&
    vid.calls.applied.length === 1 && vid.calls.applied[0].extra && vid.calls.applied[0].extra.textOnly === false && vid.calls.applied[0].extra.photosSent === 1,
    'fetch=' + vid.calls.fetch.length + ' sourceType=' + (vb && vb.sourceType) + ' photos=' + (vb && vb.photos && vb.photos.length));
  const vStatus = vid.els.get('vAnalyzeStatus');
  const vCancel = vid.els.get('vCancelAnalyze');
  const vBtn = vid.els.get('vAnalyze');
  check('runVideoAnalyze analyzing 리셋: 요청 중 analyzing=true · 완료 뒤 false · 버튼 재활성화 · 취소 버튼 숨김',
    vid.analyzing() === true && vid.T.V.analyzing === false && vBtn.disabled === false && vCancel.classList.contains('hidden') === true && /영상 분석 완료/.test(String(vStatus.innerHTML || '')),
    'during=' + vid.analyzing() + ' after=' + vid.T.V.analyzing);

  /* text-only 모드 — 프레임 0장 · sourceType=photo · eval 포함 · 1회 */
  const txt = mkP45Env(OK_BYOK);
  txt.T.V.frames = [FRAME(12)]; txt.T.V.sourceEpoch = 1;
  await txt.window.JSAP45.retryVideoTextOnly();
  const tb = txt.calls.fetch[0] && txt.calls.fetch[0].body;
  check('runVideoAnalyze text-only 모드: fetch 1회 · eval 페이로드 · sourceType=photo · 프레임 0장 · images 가림 0 · textOnly 전달',
    txt.calls.fetch.length === 1 && tb && tb.eval && tb.eval.kind === 'freq_sev' &&
    tb.sourceType === 'photo' && Array.isArray(tb.photos) && tb.photos.length === 0 && !tb.frameTimestamps &&
    tb.redaction && tb.redaction.images === 0 && tb.redaction.audio === 'excluded' &&
    txt.calls.applied.length === 1 && txt.calls.applied[0].extra && txt.calls.applied[0].extra.textOnly === true && txt.calls.applied[0].extra.photosSent === 0 &&
    txt.T.V.analyzing === false && txt.analyzing() === true,
    'fetch=' + txt.calls.fetch.length + ' sourceType=' + (tb && tb.sourceType) + ' photos=' + (tb && tb.photos && tb.photos.length));
}

/* ==========================================================================
   3) Q34-04 · Q34-03 API — 핸들러를 로컬 합성 저장소·fetch 스텁으로 실행
   ========================================================================== */
const GuardAuth = require(path.join(ROOT, 'tests/helpers/sec05a-test-auth.cjs'));
const { startStore } = require(path.join(ROOT, 'tests/helpers/sec05b-store-server.cjs'));
const STORE_KEY = 'q34-test-service-key-not-real';
const HASH_SECRET = 'q34-test-only-hash-secret-not-real-1234567890';
const store = await startStore({ key: STORE_KEY });
const BASE_ENV = {
  HSE_AI_PERSISTENT_LIMIT: 'on',
  HSE_AI_LIMIT_HASH_SECRET: HASH_SECRET,
  HSE_AI_LIMIT_MEMBER_DAILY: '30',
  HSE_AI_LIMIT_ADMIN_DAILY: '200',
  HSE_AI_LIMIT_GLOBAL_DAILY: '3000',
  HSE_AI_LIMIT_TIMEOUT_MS: '1500',
  SUPABASE_URL: store.url,
  SUPABASE_SERVICE_ROLE_KEY: STORE_KEY,
  SUPABASE_JWT_SECRET: GuardAuth.SECRET,
  SUPABASE_JWT_ISSUER: GuardAuth.ISS,
  SUPABASE_JWT_AUDIENCE: GuardAuth.AUD,
  SUPABASE_JWT_CLOCK_SKEW_SEC: '0',
  SUPABASE_JWKS: undefined,
  HSE_ALLOWED_ORIGINS: undefined,
  HSE_CANONICAL_ORIGIN: undefined,
  HSE_AGENT_ANON_AI: undefined,
  AI_HEALTH_KEY: undefined,
  GEMINI_API_KEY: 'q34-gemini-key-not-real',
  GROQ_API_KEY: 'q34-groq-key-not-real',
  OPENROUTER_API_KEY: 'q34-openrouter-key-not-real',
  GEMINI_MODEL: 'gemini-3.6-flash',
  GROQ_MODEL: 'openai/gpt-oss-120b',
  OPENROUTER_MODEL: 'nvidia/nemotron-3.5-super-vl:free',
  /* R2 무료 모델 허용 목록 — 승인된 무료 모델 ID 로 설정해야 한다 */
  JSA_MODEL: 'gemini-3.6-flash',
  JSA_GROQ_MODEL: 'qwen/qwen3.8-27b',
  JSA_OPENROUTER_MODEL: 'nvidia/nemotron-3.5-super-vl:free',
  JSA_STD_MODEL: 'gemini-3.6-flash',
  JSA_HEDGE_MS: '0',
  AI_GLOBAL_DAILY_CAP: '100000',
  HSE_AGENT_DAILY_CAP: '100000',
  HSE_AGENT_BASE: 'http://127.0.0.1:9',
  VERCEL: undefined, VERCEL_ENV: undefined, NODE_ENV: undefined,
  CF_PAGES: undefined, NETLIFY: undefined, AWS_LAMBDA_FUNCTION_NAME: undefined
};
function applyEnv(obj) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
applyEnv(BASE_ENV);

const realFetch = global.fetch;
let fetchLog = [];
let fetchPlan = null;   // (cls, bodyText, idx) => { ok, status, text }
function classifyUrl(u) {
  if (/generativelanguage\.googleapis\.com/.test(u)) return 'gemini';
  if (/api\.groq\.com/.test(u)) return 'groq';
  if (/openrouter\.ai/.test(u)) return 'openrouter';
  if (/api\.openai\.com/.test(u)) return 'openai';
  return 'other';
}
global.fetch = async (url, opts) => {
  const u = String(url);
  if (u.indexOf(store.url) === 0) return realFetch(url, opts);
  const cls = classifyUrl(u);
  const bodyText = String((opts && opts.body) || '');
  fetchLog.push({ url: u, cls, bodyText });
  if (cls === 'other') return { ok: false, status: 500, text: async () => JSON.stringify({ error: { message: 'stub' } }) };
  const r = fetchPlan ? fetchPlan(cls, bodyText, fetchLog.length) : { ok: false, status: 500, text: '{}' };
  return { ok: !!r.ok, status: r.status || (r.ok ? 200 : 500), text: async () => r.text };
};

const RL = require(path.join(ROOT, 'api/_ratelimit.js'));
const G = require(path.join(ROOT, 'api/_guard.js'));
const P = require(path.join(ROOT, 'api/_privacy.js'));
const HANDLERS = {
  'jsa-analyze': require(path.join(ROOT, 'api/jsa-analyze.js')),
  'jsa-upgrade': require(path.join(ROOT, 'api/jsa-upgrade.js'))
};
G._setRoleResolver(async () => ({ role: 'member' }));
const U_MEMBER = '00000000-0000-4000-8000-000000000044';
function b64(o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); }
function signJwt() {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: U_MEMBER, role: 'authenticated', aud: GuardAuth.AUD, iss: GuardAuth.ISS, iat: now - 60, exp: now + 3600 };
  const input = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(payload);
  return input + '.' + crypto.createHmac('sha256', GuardAuth.SECRET).update(input).digest('base64url');
}
function mkRes() {
  const r = { statusCode: 200, headers: {}, body: null, sent: false };
  r.setHeader = (k, v) => { r.headers[String(k).toLowerCase()] = String(v); };
  r.getHeader = (k) => r.headers[String(k).toLowerCase()];
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (j) => { r.body = j; r.sent = true; return r; };
  r.send = (b) => { r.body = b; r.sent = true; return r; };
  r.end = () => r;
  return r;
}
async function call(apiRoute, body) {
  /* SEC-06 FOLLOW-UP — 이미지가 실리는 요청은 클라이언트가 전송 직전 확인 imageConsent 를 함께 보낸다.
     이 파일은 이미지 근거·점수·커버리지 회귀가 목적이므로, 이미지가 있으면 정상 동의를 자동으로 붙인다.
     (동의 없음·불일치·위조 동의 차단은 tests/sec06-followup-image-consent-server.test.mjs 가 검증한다.) */
  if (body && !body.imageConsent) {
    const cnt = (arr) => (Array.isArray(arr) ? arr.filter((p) => p && typeof p.data === 'string' && p.data.length > 0).length : 0);
    const n = apiRoute === 'jsa-analyze' ? (String(body.mode || '').toLowerCase() === 'split' ? 0 : cnt(body.photos))
      : apiRoute === 'jsa-upgrade' ? (cnt(body.docImages) + cnt(body.photos))
      : apiRoute === 'jsa-standard-analyze' ? cnt(body.images) : 0;
    if (n > 0) body = Object.assign({}, body, { imageConsent: { v: 1, acknowledged: true, maskReviewed: true, images: n } });
  }
  RL.resetAll();
  store.reset();
  fetchLog = [];
  const req = {
    method: 'POST', url: '/api/' + apiRoute,
    headers: { 'x-forwarded-for': '203.0.113.44', 'content-type': 'application/json', Authorization: 'Bearer ' + signJwt() },
    query: {}, body, socket: { remoteAddress: '203.0.113.44' }
  };
  const res = mkRes();
  await HANDLERS[apiRoute](req, res);
  return { status: res.statusCode, body: res.body };
}
function geminiReply(obj) {
  return { ok: true, status: 200, text: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] }, finishReason: 'STOP' }] }) };
}
function chatReply(obj) {
  return { ok: true, status: 200, text: JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) }, finish_reason: 'stop' }] }) };
}
const EVAL_BODY = {
  kind: 'freq_sev', name: 'KOSHA 빈도×강도법 (3×3)', kosha: true, formula: '빈도 × 강도', example: false,
  freq: KOSHA_3X3.freq, sev: KOSHA_3X3.sev, grades: KOSHA_3X3.grades, cutoff: '', residual: null, columns: []
};
const IMG = (name) => ({ name, mimeType: 'image/jpeg', data: 'AAAA' });

section('Q34-04 api/jsa-analyze.js normalize — 상세: 없는 근거 차단·관측/추론/확인불가 구분·AI 점수 보정');
{
  applyEnv(BASE_ENV);
  const frames = [IMG('영상 00분00초'), IMG('영상 00분03초'), IMG('영상 00분06초')];
  const reply = {
    summary: '영상 분석', flow: ['1. 준비', '2. 작업', '3. 정리'],
    phases: [{
      phase: '1. 작업전', rows: [
        { task: '프레임 없는 근거', hazards: [{ hazard: 'A', measure: 'a', freq: '3', sev: '3', score: '1', grade: '낮음' }], evidence: '영상 99분59초' },
        { task: '전송된 프레임', hazards: [{ hazard: 'B', measure: 'b', freq: '2', sev: '2', score: '99', grade: '높음' }], evidence: '영상 00분03초' },
        { task: '입력정보', hazards: [{ hazard: 'C', measure: 'c', freq: '1', sev: '2' }], evidence: '입력정보 기반' }
      ]
    }],
    observed: ['영상 99분59초에 작업자가 안전모를 벗고 있음', '영상 00분03초에 방호덮개가 열려 있음', '추정: 작업대 주변 정리 필요'],
    needCheck: [], ppe: [], tools: []
  };
  fetchPlan = () => geminiReply(reply);
  const r = await call('jsa-analyze', {
    detailLevel: 'detailed', sourceType: 'video', meta: { taskName: '컨베이어 점검' },
    photos: frames, frameTimestamps: [0, 3, 6], eval: EVAL_BODY,
    redaction: { applied: false, text: 0, images: 0 }
  });
  const out = r.body || {};
  const res = out.result || {};
  const rows = (res.phases || []).flatMap((p) => p.rows || []);
  check('상세 분석 200 ok · 공급자 호출 1+', r.status === 200 && out.ok === true && fetchLog.filter((x) => x.cls === 'gemini').length >= 1, 'status=' + r.status);
  const r0 = rows[0], r1 = rows[1], r2 = rows[2];
  check("없는 근거 '영상 99분59초' 차단 → 확인 불가(입력정보 기반으로 둔갑 금지)", r0 && r0.evidenceStatus === 'unverifiable' && r0.evidenceLabel === '확인 불가' && /근거 확인 불가/.test(r0.evidence) && /전송되지 않은 근거/.test(r0.evidence) && r0.evidence !== '입력정보 기반', r0 && r0.evidence);
  check('차단된 원문 근거는 evidenceRaw 에 보존', r0 && r0.evidenceRaw === '영상 99분59초', r0 && r0.evidenceRaw);
  check("전송된 프레임 '영상 00분03초' → 관측", r1 && r1.evidenceStatus === 'observed' && r1.evidenceLabel === '관측' && r1.evidence === '영상 00분03초', r1 && r1.evidence);
  check("'입력정보 기반' → 추론(관측 아님)", r2 && r2.evidenceStatus === 'inferred' && r2.evidenceLabel === '추론' && r2.evidence === '입력정보 기반');
  check('AI 3×3=1/낮음 → 9/높음으로 보정(원래 AI 값 aiScore/aiGrade 보존)', r0 && r0.hazards[0].score === '9' && r0.hazards[0].grade === '높음' && r0.hazards[0].aiScore === '1' && r0.hazards[0].aiGrade === '낮음' && r0.reviewRequired === '1', JSON.stringify(r0 && [r0.hazards[0].score, r0.hazards[0].grade, r0.hazards[0].aiScore]));
  check('다른 쌍도 보정: 2×2=4/보통 (99/높음 → aiScore 보존)', r1 && r1.hazards[0].score === '4' && r1.hazards[0].grade === '보통' && r1.hazards[0].aiScore === '99');
  check('observed 의 전송되지 않은 프레임 인용 → 확인 불가로 표시', res.observedStatus && res.observedStatus[0] === 'unverifiable' && /확인 불가/.test(res.observed[0]) && res.observedStatus[1] === 'observed' && res.observedStatus[2] === 'inferred', JSON.stringify(res.observedStatus));
  check('evidenceSummary: 전송 이미지 3 · observed/inferred/unverifiable 집계', res.evidenceSummary && res.evidenceSummary.sentImages === 3 && res.evidenceSummary.observed === 1 && res.evidenceSummary.inferred === 1 && res.evidenceSummary.unverifiable === 1, JSON.stringify(res.evidenceSummary));
  check('needCheck 에 미검증 근거 안내 추가', Array.isArray(res.needCheck) && res.needCheck.some((x) => /전송되지 않은 근거 참조/.test(x)), JSON.stringify(res.needCheck));
  check('안전 확정 금지 필드(safetyConfirmed=false · requiresSiteCheck=true)', res.safetyConfirmed === false && res.requiresSiteCheck === true);
}

section('Q34-04 간단 모드 — 2번째 위험쌍 보존 · 미분석/축약 명시 · 안전 확정 금지');
{
  applyEnv(BASE_ENV);
  const reply = {
    summary: '간단 분석', flow: ['1. 준비', '2. 작업'],
    phases: [{
      phase: '2. 작업시', rows: [
        { task: '롤러 청소', hazards: [
          { hazard: '말림', measure: '정지 확인', freq: '3', sev: '3', score: '1', grade: '낮음' },
          { hazard: '분진', measure: '방진마스크', freq: '2', sev: '2' }
        ], evidence: '영상 00분03초' }
      ]
    }],
    observed: ['영상 00분03초에 롤러 덮개가 열려 있음'], needCheck: [], ppe: [], tools: []
  };
  fetchPlan = () => geminiReply(reply);
  const r = await call('jsa-analyze', {
    detailLevel: 'simple', sourceType: 'video', meta: { taskName: '롤러 청소' },
    photos: [IMG('영상 00분00초'), IMG('영상 00분03초'), IMG('영상 00분06초')],
    frameTimestamps: [0, 3, 6], eval: EVAL_BODY, redaction: { applied: false, text: 0, images: 0 }
  });
  const res = (r.body && r.body.result) || {};
  const row = ((res.phases || [])[1] && res.phases[1].rows[0]) || null;
  check('간단 모드: 두 위험쌍 모두 보존(2번째 쌍 탈락 없음)', row && Array.isArray(row.hazards) && row.hazards.length === 2 && row.hazards[1].hazard === '분진', row && JSON.stringify(row.hazards && row.hazards.map((h) => h.hazard)));
  check('간단 모드: 두 쌍 모두 점수 계산(3×3=9/높음 · 2×2=4/보통)', row && row.hazards[0].score === '9' && row.hazards[0].grade === '높음' && row.hazards[1].score === '4' && row.hazards[1].grade === '보통', row && row.hazards.map((h) => h.score + '/' + h.grade).join(' '));
  check('간단 모드: limitations 에 축약·안전 확정 금지 명시', Array.isArray(res.limitations) && res.limitations.some((x) => /간단 모드/.test(x)) && res.limitations.some((x) => /안전을 확정하지 않/.test(x)), JSON.stringify(res.limitations));
  check('간단 모드: safetyConfirmed=false', res.safetyConfirmed === false && res.requiresSiteCheck === true);
  check('기존 3단계 구조(phases 3개) 유지', Array.isArray(res.phases) && res.phases.length === 3 && res.phases.map((p) => p.phase).join('|') === '1. 작업전|2. 작업시|3. 작업종료 후', res.phases && res.phases.map((p) => p.phase).join('|'));
}

section('Q34-04 폴백(Groq) 3장 전송 — 전송되지 않은 프레임/사진 근거 차단');
{
  applyEnv(BASE_ENV);
  const frames = Array.from({ length: 8 }, (_, i) => IMG('영상 00분0' + i + '초'));
  const reply = {
    summary: '폴백 영상', flow: ['1. 준비', '2. 작업', '3. 정리'],
    phases: [{
      phase: '2. 작업시', rows: [
        { task: '전송 안 된 프레임 인용', hazards: [{ hazard: 'A', measure: 'a', freq: '3', sev: '3' }], evidence: '영상 00분03초' },
        { task: '전송된 프레임 인용', hazards: [{ hazard: 'B', measure: 'b', freq: '2', sev: '3' }], evidence: '영상 00분04초' },
        { task: '끝 프레임 인용', hazards: [{ hazard: 'C', measure: 'c', freq: '1', sev: '1' }], evidence: '영상 00분07초' }
      ]
    }],
    observed: [], needCheck: [], ppe: [], tools: []
  };
  fetchPlan = (cls) => (cls === 'gemini' ? { ok: false, status: 503, text: '{"error":{"message":"stub"}}' } : chatReply(reply));
  const r = await call('jsa-analyze', {
    detailLevel: 'detailed', sourceType: 'video', meta: { taskName: '영상 폴백' },
    photos: frames, frameTimestamps: [0, 1, 2, 3, 4, 5, 6, 7], eval: EVAL_BODY,
    redaction: { applied: false, text: 0, images: 0 }
  });
  const out = r.body || {};
  const res = out.result || {};
  const rows = (res.phases || []).flatMap((p) => p.rows || []);
  check('Gemini 실패 → Groq 폴백 채택', r.status === 200 && out.provider === 'groq', 'provider=' + out.provider);
  check('폴백은 3장만 전송 → 근거 요약 sentImages=3', res.evidenceSummary && res.evidenceSummary.sentImages === 3, JSON.stringify(res.evidenceSummary));
  check("전송 안 된 '영상 00분03초'(중간 인덱스 3) → 확인 불가 차단", rows[0] && rows[0].evidenceStatus === 'unverifiable' && rows[0].evidence !== '입력정보 기반', rows[0] && rows[0].evidence);
  check("실제 전송된 균등 간격 프레임 4초·7초 → 관측", rows[1] && rows[1].evidenceStatus === 'observed' && rows[2] && rows[2].evidenceStatus === 'observed', rows.map((x) => x.evidenceStatus).join(','));
  check('폴백에서도 점수 재계산(3×3=9/높음)', rows[0] && rows[0].hazards[0].score === '9' && rows[0].hazards[0].grade === '높음');
}

section('Q34-04 폴백 사진 5장 → 3장 전송 — 전송되지 않은 사진 파일명 근거 차단');
{
  applyEnv(BASE_ENV);
  const photos = ['IMG_1.jpg', 'IMG_2.jpg', 'IMG_3.jpg', 'IMG_4.jpg', 'IMG_5.jpg'].map(IMG);
  const reply = {
    summary: '폴백 사진', flow: ['1. 준비', '2. 작업', '3. 정리'],
    phases: [{
      phase: '2. 작업시', rows: [
        { task: '전송 안 된 사진', hazards: [{ hazard: 'A', measure: 'a' }], evidence: 'IMG_2.jpg' },
        { task: '전송된 사진', hazards: [{ hazard: 'B', measure: 'b' }], evidence: 'IMG_3.jpg' }
      ]
    }],
    observed: [], needCheck: [], ppe: [], tools: []
  };
  fetchPlan = (cls) => (cls === 'gemini' ? { ok: false, status: 503, text: '{"error":{"message":"stub"}}' } : chatReply(reply));
  const r = await call('jsa-analyze', {
    detailLevel: 'detailed', meta: { taskName: '사진 폴백' }, photos,
    redaction: { applied: false, text: 0, images: 0 }
  });
  const res = (r.body && r.body.result) || {};
  const rows = (res.phases || []).flatMap((p) => p.rows || []);
  check('사진 폴백: 5장 중 3장(1·3·5)만 전송 sentImages=3', res.evidenceSummary && res.evidenceSummary.sentImages === 3, JSON.stringify(res.evidenceSummary));
  check('전송 안 된 IMG_2.jpg 인용 → 확인 불가 차단', rows[0] && rows[0].evidenceStatus === 'unverifiable' && /IMG_2\.jpg/.test(rows[0].evidence) && rows[0].evidence !== '입력정보 기반', rows[0] && rows[0].evidence);
  check('전송된 IMG_3.jpg 인용 → 관측', rows[1] && rows[1].evidenceStatus === 'observed' && rows[1].evidence === 'IMG_3.jpg', rows[1] && rows[1].evidence);
}

section('Q34-04 무이미지 텍스트 — 입력정보 기반 추론 표시·사진 관찰 표현 제거·2번째 위험쌍 보존');
{
  applyEnv(BASE_ENV);
  const reply = {
    summary: '텍스트 분석', flow: ['1. 준비', '2. 작업', '3. 정리'],
    phases: [{
      phase: '1. 작업전', rows: [
        { task: '사전 확인', hazards: [
          { hazard: '전도', measure: '정리', freq: '2', sev: '3', score: '1', grade: '낮음' },
          { hazard: '협착', measure: '고정', freq: '1', sev: '3' }
        ], evidence: 'STUB_IMG_1.jpg' }
      ]
    }],
    observed: ['사진에서 확인된 안전모 미착용', '사진 속 작업대 정리 안 됨'], needCheck: [], ppe: [], tools: []
  };
  fetchPlan = () => geminiReply(reply);
  const r = await call('jsa-analyze', {
    detailLevel: 'simple', meta: { taskName: '컨베이어 점검' }, photos: [], eval: EVAL_BODY,
    redaction: { applied: false, text: 0, images: 0 }
  });
  const res = (r.body && r.body.result) || {};
  const row = res.phases && res.phases[0] && res.phases[0].rows && res.phases[0].rows[0];
  check('무이미지: evidence 는 "입력정보 기반" 고정(기존 규칙 유지)', row && row.evidence === '입력정보 기반' && row.evidenceStatus === 'inferred' && row.evidenceLabel === '추론', row && row.evidence);
  check('무이미지: simple 모드에서도 2번째 위험쌍 보존', row && row.hazards.length === 2 && row.hazards[1].hazard === '협착', row && row.hazards.length);
  check('무이미지: AI 점수 보정(2×3=6/보통)', row && row.hazards[0].score === '6' && row.hazards[0].grade === '보통' && row.hazards[0].aiScore === '1');
  check('무이미지: observed 사진 관찰 표현 제거(기존 SEC-06 유지)', Array.isArray(res.observed) && res.observed.length === 2 && res.observed.every((x) => x.indexOf('사진') < 0) && res.observed.some((x) => x.indexOf('입력정보에서 추정한') >= 0), JSON.stringify(res.observed));
  check('무이미지: observedStatus 전부 추론 · limitations 명시', res.observedStatus && res.observedStatus.every((s) => s === 'inferred') && res.limitations.some((x) => /전송된 이미지 없음/.test(x)), JSON.stringify(res.observedStatus));
}

section('Q34-03 업그레이드 API — 공통 eval 전달·보존·엄격 계산 · 개인정보 검사 대상 포함');
{
  applyEnv(BASE_ENV);
  const UP_TEXT = '기존 JSA 문서 원문입니다. 전원을 차단하고 밸브를 교체한 뒤 누출을 확인합니다. 작업자는 안전화를 착용합니다.';
  const upReply = (hazards) => ({
    diagnosis: { summary: '진단', missingSteps: [], weakHazards: [], weakControls: [], improvements: [] },
    upgraded: {
      meta: { docTitle: '밸브 교체', processName: '공정', equipment: '설비', ppe: [], tools: [], jobSummary: '개요' },
      flowSteps: ['1. 준비', '2. 작업'],
      items: [{ phase: '2. 작업시', work: '밸브 교체', evidence: '기존 문서', needCheck: false, hazards }]
    }
  });
  const firstRow = (resp) => resp && resp.result && resp.result.upgraded && resp.result.upgraded.items && resp.result.upgraded.items.reduce((a, p) => a.concat(p.rows || []), [])[0];
  const AI_PAIRS = [
    { hazard: '누출', control: '확인', freq: '3', sev: '3', score: '1', grade: '낮음' },
    { hazard: '협착', control: '고정', freq: '2', sev: '2' }
  ];
  /* 긍정 fixture — 원본 항목(sourceItems)을 동일 hazard/control/task/phase·사람 확인(evalEdited=1)으로 명시 */
  const CONFIRMED_SOURCES = [
    { hazard: '누출', measure: '확인', phase: '2. 작업시', task: '밸브 교체', freq: '3', sev: '3', evalEdited: '1' },
    { hazard: '협착', measure: '고정', phase: '2. 작업시', task: '밸브 교체', freq: '2', sev: '2', evalEdited: '1' }
  ];
  fetchPlan = () => geminiReply(upReply(AI_PAIRS));
  const r = await call('jsa-upgrade', {
    detailLevel: 'simple', text: UP_TEXT, docImages: [], photos: [], eval: EVAL_BODY, meta: { docTitle: '밸브 교체' },
    sourceItems: CONFIRMED_SOURCES, sourceItemsTotal: CONFIRMED_SOURCES.length, sourceItemsTruncated: false
  });
  const out = r.body || {};
  const res = out.result || {};
  const item = firstRow(out);
  const sent = fetchLog.find((x) => x.cls === 'gemini');
  check('업그레이드 200 ok · 공급자 요청에 평가 기법 블록 포함', r.status === 200 && out.ok === true && sent && /\[평가 기법/.test(sent.bodyText) && /빈도×강도/.test(sent.bodyText), 'status=' + r.status);
  check('응답에 evaluation 규칙 정보 포함', out.evaluation && out.evaluation.kind === 'freq_sev' && out.evaluation.formula === '빈도 × 강도', JSON.stringify(out.evaluation));
  check('업그레이드 간단 모드도 2번째 위험쌍 보존', item && item.hazards && item.hazards.length === 2 && item.hazards[1].hazard === '협착', item && JSON.stringify(item.hazards && item.hazards.map((h) => h.hazard)));
  check('업그레이드 점수 보정: 확정 원본 대조 3×3=9/높음 · AI 원문(1/낮음) 보존', item && item.hazards[0].score === '9' && item.hazards[0].grade === '높음' && item.hazards[0].aiScore === '1' && item.hazards[0].aiGrade === '낮음', item && JSON.stringify([item.hazards[0].score, item.hazards[0].grade, item.hazards[0].aiScore]));
  check('업그레이드 두 번째 쌍도 계산(2×2=4/보통)', item && item.hazards && item.hazards[1] && item.hazards[1].score === '4' && item.hazards[1].grade === '보통', item && item.hazards[1] && (item.hazards[1].score + '/' + item.hazards[1].grade));
  check('확정 원본 대조 통과: 두 쌍 모두 scoreSource=computed · 미확인 defaultFields 없음 · sourceItems 는 AI로 전송되지 않음',
    item && item.hazards[0].scoreSource === 'computed' && item.hazards[1].scoreSource === 'computed' && !item.hazards[0].defaultFields && !item.hazards[1].defaultFields && sent && !/evalEdited/.test(sent.bodyText),
    item && JSON.stringify([item.hazards[0].scoreSource, item.hazards[0].defaultFields, item.hazards[1].scoreSource]));

  /* 부정 1 — 원본 항목 누락: 점수 미산출 보류(HOLD), AI 원문은 보존 */
  fetchPlan = () => geminiReply(upReply(AI_PAIRS));
  const rMiss = await call('jsa-upgrade', { detailLevel: 'simple', text: UP_TEXT, docImages: [], photos: [], eval: EVAL_BODY, meta: { docTitle: '밸브 교체' } });
  const missRow = firstRow(rMiss.body || {});
  const mh0 = missRow && missRow.hazards[0], mh1 = missRow && missRow.hazards[1];
  check('원본 sourceItems 누락 → 점수·등급 미산출(pending HOLD)·reviewRequired·AI 원문 1/낮음 보존',
    mh0 && !mh0.score && !mh0.grade && mh0.scoreSource === 'pending' && mh0.reviewRequired === '1' && mh0.evalIssue === 'source_missing' && mh0.aiScore === '1' && mh0.aiGrade === '낮음' &&
    mh1 && !mh1.score && !mh1.grade && mh1.scoreSource === 'pending' && mh1.reviewRequired === '1',
    JSON.stringify(mh0 && [mh0.score, mh0.grade, mh0.scoreSource, mh0.evalIssue, mh0.aiScore]));

  /* 부정 2 — 원본은 있으나 사람 확인 전(미확인 기본값): 비치명은 default/재검토 표시만, computed 승격 없음 */
  fetchPlan = () => geminiReply(upReply([{ hazard: '누출', control: '확인', freq: '3', sev: '3', score: '1', grade: '낮음' }]));
  const rDef = await call('jsa-upgrade', {
    detailLevel: 'simple', text: UP_TEXT, docImages: [], photos: [], eval: EVAL_BODY, meta: { docTitle: '밸브 교체' },
    sourceItems: [{ hazard: '누출', measure: '확인', phase: '2. 작업시', task: '밸브 교체', freq: '3', sev: '3', defaultFields: 'freq,sev', defaulted: '1' }]
  });
  const defRow = firstRow(rDef.body || {});
  const dh0 = defRow && defRow.hazards[0];
  check('미확인 원본(비치명): computed 로 승격되지 않고 default·reviewRequired 유지',
    dh0 && dh0.scoreSource === 'default' && dh0.reviewRequired === '1' && /freq/.test(String(dh0.defaultFields || '')) && /sev/.test(String(dh0.defaultFields || '')) && dh0.scoreSource !== 'computed' && dh0.aiScore === '1',
    JSON.stringify(dh0 && [dh0.score, dh0.grade, dh0.scoreSource, dh0.defaultFields, dh0.reviewRequired]));

  /* 부정 3 — 미확인 원본 + 끼임(치명): 점수·등급 미산출, fatal_unconfirmed */
  fetchPlan = () => geminiReply(upReply([{ hazard: '끼임', control: '방호덮개', freq: '3', sev: '3', score: '1', grade: '낮음' }]));
  const rFatal = await call('jsa-upgrade', {
    detailLevel: 'simple', text: UP_TEXT, docImages: [], photos: [], eval: EVAL_BODY, meta: { docTitle: '밸브 교체' },
    sourceItems: [{ hazard: '끼임', measure: '방호덮개', phase: '2. 작업시', task: '밸브 교체', freq: '3', sev: '3', defaultFields: 'freq,sev', defaulted: '1' }]
  });
  const fatRow = firstRow(rFatal.body || {});
  const fh0 = fatRow && fatRow.hazards[0];
  check('미확인 원본 + 끼임(치명): 점수·등급 삭제 · fatal_unconfirmed · reviewRequired · 치명 위험 미확정 라벨',
    fh0 && !fh0.score && !fh0.grade && fh0.scoreSource === 'pending' && fh0.evalIssue === 'fatal_unconfirmed' && fh0.reviewRequired === '1' && /치명 위험 미확정/.test(String(fh0.reviewLabel || '')) && fh0.aiScore === '1',
    JSON.stringify(fh0 && [fh0.score, fh0.grade, fh0.scoreSource, fh0.evalIssue, fh0.reviewLabel]));

  const evalWithPhone = Object.assign({}, EVAL_BODY, { name: '연락 010-1234-5678 기준' });
  const sentTexts = P.collectSentTexts('jsa-upgrade', { text: '원문', eval: evalWithPhone });
  check('업그레이드 개인정보 검사 대상에 eval 블록 포함', sentTexts.some((x) => x.field === 'eval' && /010-1234-5678/.test(x.text)));
  const inspect = P.inspect('jsa-upgrade', { detailLevel: 'simple', text: '기존 JSA 문서 원문입니다. 충분한 길이의 본문을 적습니다. 작업 내용과 대책을 정리합니다.', docImages: [], photos: [], eval: evalWithPhone });
  check('업그레이드 eval 에 개인정보가 있으면 전송 전 차단(inspect 실패)', inspect && inspect.ok === false, inspect && inspect.code);
}

/* ==========================================================================
   정리
   ========================================================================== */
await store.close();
applyEnv(Object.fromEntries(Object.keys(BASE_ENV).map((k) => [k, undefined])));
GuardAuth.installEnv();
G._resetRoleResolver();
console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
console.log('==============================================');
if (failures.length) {
  console.log('실패 목록:\n - ' + failures.join('\n - '));
  process.exit(1);
}
/* 남아 있는 타이머(저장소·레이트리밋 정리) 때문에 프로세스가 매달리지 않게 명시 종료 */
process.exit(0);
