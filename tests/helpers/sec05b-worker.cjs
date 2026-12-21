'use strict';
/* ============================================================================
   SEC-05B 테스트 전용 — 독립 worker 프로세스 (child_process.fork)

   api 핸들러를 각자 독립된 프로세스(서로 다른 서버리스 인스턴스에 해당)에서 불러
   부모가 보낸 요청 목록을 동시에 실행한다. 외부 공급자 fetch 는 오프라인 스텁으로
   바꾸고, 영속 한도 저장소(합성 서버)로 가는 fetch 만 실제로 보낸다.
   여기의 토큰·키·주소는 모두 테스트용 가짜 값이다.
   ========================================================================== */

const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const STORE_URL = String(process.env.SEC05B_STORE_URL || '');
const REAL_FETCH = global.fetch;
const REAL_NOW = Date.now;

/* -------- 공급자 스텁 응답 (SEC-05A 테스트와 같은 최소 합성 데이터) -------- */
const ANALYZE_GOOD = {
  summary: '테스트 작업개요', flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    { phase: '1. 작업전', rows: [{ task: '작업장 확인', hazard: '전도', measure: '정리정돈', evidence: '입력정보 기반' }] },
    { phase: '2. 작업시', rows: [{ task: '본작업', hazard: '협착', measure: '방호덮개', evidence: '입력정보 기반' }] },
    { phase: '3. 작업종료 후', rows: [{ task: '정리', hazard: '재가동', measure: '확인 후 재가동', evidence: '입력정보 기반' }] }
  ],
  observed: [], needCheck: ['테스트 확인'], ppe: ['안전모'], tools: ['렌치']
};
const UPGRADE_GOOD = {
  diagnosis: {
    summary: '테스트 진단 요약입니다.', missingSteps: ['LOTO 절차'], weakHazards: ['협착 조건'], weakControls: ['복구 확인'],
    improvements: [{ before: '전원 차단', after: 'LOTO 걸고 무에너지 확인' }]
  },
  upgraded: {
    meta: { docTitle: '테스트 JSA', processName: '테스트 공정', equipment: '설비', ppe: ['안전화'], tools: ['렌치'], jobSummary: '테스트 작업' },
    flowSteps: ['1. 작업허가', '2. LOTO', '3. 작업', '4. 복구'],
    items: [
      { phase: '1. 작업전', work: 'LOTO', hazard: '재가동 끼임', control: '잠금·표지', evidence: '기존 문서' },
      { phase: '2. 작업시', work: '본작업', hazard: '협착', control: '공구 사용', evidence: '기존 문서' }
    ]
  }
};
const STANDARD_GOOD = {
  technique: { key: 'freq_sev', name: '빈도×강도', source: '표 1' },
  freq: { label: '빈도', items: [{ label: '1', desc: '드묾', score: '1' }] },
  sev: { label: '강도', items: [{ label: '1', desc: '경미', score: '1' }] },
  formula: '빈도 × 강도',
  grades: [{ label: '허용', min: '1', max: '2', action: '현행 유지' }],
  cutoff: '', residual: 'yes', columns: ['구분', '작업내용', '빈도', '강도', '위험도'], notes: [], missing: []
};
const AGENT_TEXT = '제공된 법령 근거에서 확인된 내용입니다. 안전모는 작업 중 낙하·비래 재해를 막기 위해 착용해야 하며, 턱끈을 바르게 조정해야 합니다. 관리자는 보호구 지급과 착용 상태를 확인해야 합니다.';

let stubKind = 'analyze';
let providerCalls = [];
let warnings = [];
const origWarn = console.warn;
console.warn = function () {
  try { warnings.push(Array.prototype.map.call(arguments, String).join(' ')); } catch (e) { /* ignore */ }
  return origWarn.apply(console, arguments);
};

function classifyUrl(u) {
  if (/generativelanguage\.googleapis\.com/.test(u)) return 'gemini';
  if (/api\.groq\.com/.test(u)) return 'groq';
  if (/openrouter\.ai/.test(u)) return 'openrouter';
  if (/api\.openai\.com/.test(u)) return 'openai';
  return 'other';
}
function textFor(kind, cls) {
  let text;
  if (kind === 'analyze') text = JSON.stringify(ANALYZE_GOOD);
  else if (kind === 'upgrade') text = JSON.stringify(UPGRADE_GOOD);
  else if (kind === 'standard') text = JSON.stringify(STANDARD_GOOD);
  else if (kind === 'agent') text = AGENT_TEXT;
  else text = '';
  if (cls === 'gemini') return JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] });
  return JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
}

global.fetch = async function (url, opts) {
  const u = String(url);
  if (STORE_URL && u.indexOf(STORE_URL) === 0) return REAL_FETCH(url, opts);
  const cls = classifyUrl(u);
  providerCalls.push(cls);
  if (cls === 'other') {
    const b = JSON.stringify({ error: { message: 'stub — 오프라인' } });
    return { ok: false, status: 500, text: async () => b, json: async () => JSON.parse(b) };
  }
  const kind = stubKind;
  if (kind === 'fail') {
    const b = JSON.stringify({ error: { message: 'stub failure' } });
    return { ok: false, status: 500, text: async () => b, json: async () => JSON.parse(b) };
  }
  if (kind === 'gemini-fail' && cls === 'gemini') {
    const b = JSON.stringify({ error: { message: 'stub gemini failure' } });
    return { ok: false, status: 500, text: async () => b, json: async () => JSON.parse(b) };
  }
  const body = textFor(kind === 'gemini-fail' ? 'analyze' : kind, cls);
  return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
};

/* -------- 모듈 로드 + 합성 등급 조회기 -------- */
const RL = require(path.join(ROOT, 'api/_ratelimit.js'));
const G = require(path.join(ROOT, 'api/_guard.js'));
const HANDLERS = {
  'hse-agent': require(path.join(ROOT, 'api/hse-agent.js')),
  'jsa-analyze': require(path.join(ROOT, 'api/jsa-analyze.js')),
  'jsa-upgrade': require(path.join(ROOT, 'api/jsa-upgrade.js')),
  'jsa-standard-analyze': require(path.join(ROOT, 'api/jsa-standard-analyze.js'))
};
let roleMap = {};
G._setRoleResolver(async ({ sub }) => ({
  role: Object.prototype.hasOwnProperty.call(roleMap, sub) ? roleMap[sub] : ''
}));

function mkRes() {
  const r = { statusCode: 200, headers: {}, body: null, ended: false, sent: false };
  r.setHeader = (k, v) => { r.headers[String(k).toLowerCase()] = String(v); };
  r.getHeader = (k) => r.headers[String(k).toLowerCase()];
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (j) => { r.body = j; r.sent = true; return r; };
  r.send = (b) => { r.body = b; r.sent = true; return r; };
  r.end = () => { r.ended = true; return r; };
  return r;
}
function mkReq(route, spec) {
  const method = spec.method || 'POST';
  const ip = spec.ip || '203.0.113.7';
  const headers = Object.assign({ 'x-forwarded-for': ip }, spec.headers || {});
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  if (method === 'POST' && !lower['content-type']) headers['content-type'] = 'application/json';
  const req = {
    method, url: '/api/' + route, headers, query: spec.query || {}, socket: { remoteAddress: ip }
  };
  if (spec.body !== undefined) req.body = spec.body;
  return req;
}

process.on('message', async (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'init') {
    roleMap = msg.roleMap || {};
    process.send({ type: 'ready' });
    return;
  }
  if (msg.type !== 'task') return;
  const task = msg;
  try {
    RL.resetAll();
    providerCalls = [];
    warnings = [];
    stubKind = task.stub || 'analyze';
    if (task.nowMs) {
      const fixed = task.nowMs;
      Date.now = () => fixed;
    } else {
      Date.now = REAL_NOW;
    }
    const results = await Promise.all((task.requests || []).map(async (spec) => {
      const route = spec.route;
      const req = mkReq(route, spec);
      const res = mkRes();
      try { await HANDLERS[route](req, res); } catch (e) { res.thrown = String((e && e.message) || e); }
      return { tag: spec.tag || '', route, status: res.statusCode, headers: res.headers, body: res.body, thrown: res.thrown || '' };
    }));
    process.send({ type: 'result', id: task.id, results, providerCalls: providerCalls.slice(), warnings: warnings.slice() });
  } catch (e) {
    process.send({ type: 'result', id: task.id, error: String((e && e.stack) || e), results: [], providerCalls: [], warnings: warnings.slice() });
  }
});

process.send({ type: 'boot' });
