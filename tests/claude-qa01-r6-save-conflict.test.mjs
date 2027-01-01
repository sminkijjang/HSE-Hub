/**
 * CLAUDE-QA-01 PR79 R6 — 일반 문서 저장 stale-snapshot 충돌 방지 독립 회귀 (Node vm, 오프라인)
 *
 *   node tests/claude-qa01-r6-save-conflict.test.mjs
 *
 * 원본 소스 js/jsa.js 를 그대로 vm 에서 실행하고(DOM·localStorage·Supabase 만 합성 가짜),
 * currentRecord → saveDoc(updateOwnedRow) → doSave 경로를 실제 코드 그대로 검증한다.
 * 외부 네트워크·실제 DB·계정·사진·AI 호출 0.
 *
 * 양성(positive)
 *   R6-0  원본 소스 잠금 조건·지문·캐시 마커 정적 확인
 *   R6-1  currentRecord: 로드된 원본 state.current.updatedAt 정밀 원문 보존
 *   R6-A  동일 버전 일반 저장 성공 (id+user_id+원본 updated_at 원자적 잠금)
 *   R6-B  동일 버전 썸네일(승인 미디어) 추가 저장 성공 (원본 updated_at 기준 CAS)
 *   R6-C  응답 유실 후 상관관계(내 시도 지문) 입증 복구 — 새 문서 1건 유지·재시도 편집 반영
 *   R6-D  응답 유실 후 상관관계 입증 복구 — 일반 UPDATE(동일 재시도 / 추가 편집 재시도)
 *   R6-H  새 개정판·새 사본 저장 그대로 동작(원본 불변)
 * 충돌 음성(negative)
 *   R6-E  stale 일반 저장(v1 열어둔 채 타 탭 v2 승인+참여자/이력 변경) 차단 + DB/캐시 무변경 + 편집본 보존
 *   R6-F  stale 썸네일 추가 저장 차단 + 보호 레코드(최신 승인·사진) 무변경
 *   R6-G  무관한 타 탭 승인 뒤 응답유실 복구 시도 → 덮어쓰기·중복 INSERT 0
 *   R6-I  무관한 타 탭 승인 뒤 UPDATE 응답유실 복구 시도 → 덮어쓰기 0
 *   R6-J  원본 버전 누락(updated_at 없음) → dispatch 0·fail-closed·편집 보존
 *
 * R7(릴리 #8275385050 미디어 전용 복구 결함 보완 — media_refs 를 제외한 내용 지문이 같은 재시도에서
 *    승인 썸네일이 누락된 채 성공하던 좁은 엣지)
 *   R7-0  원본 소스 정적 확인 — 복구 검증·CAS append·media_conflict fail-closed
 *   R7-A  (a) 응답 유실 후 동일 승인 media_refs 재시도 → 중복 없이 1건 유지·추가 쓰기 0
 *   R7-B  (b) 응답 유실 후 동일 텍스트 + 새 썸네일 추가 재시도 → mediaCount 1 실제 저장(구본 c153fb3 실패 재현)
 *   R7-B2 텍스트 추가 편집 + 새 썸네일 재시도(지문 불일치 경로) — 현재 버전 CAS append 유지
 *   R7-C  (c) 충돌하는 중복 ref 재시도 → stale_conflict/media_conflict fail-closed·보호 데이터/캐시 무변경
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const JSA_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');

const BRIDGE = `
  window.__r6 = {
    state: state, saveDoc: saveDoc, doSave: doSave, currentRecord: currentRecord,
    recToRow: recToRow, rowToRec: rowToRec, docFromRec: docFromRec, openRecord: openRecord,
    loadDocs: loadDocs, refreshSession: refreshSession, ensureDocsLoaded: ensureDocsLoaded,
    readOwnerCache: readOwnerCache, writeOwnerCache: writeOwnerCache, currentUid: currentUid,
    transitionGate: transitionGate, recoverSavedByKey: recoverSavedByKey,
    findSavedAttemptByKey: (typeof findSavedAttemptByKey === 'function') ? findSavedAttemptByKey : null, saveFingerprintOf: (typeof saveFingerprintOf === 'function') ? saveFingerprintOf : null,
    verifySaveAttemptSig: (typeof verifySaveAttemptSig === 'function') ? verifySaveAttemptSig : null, stampSaveAttemptSig: (typeof stampSaveAttemptSig === 'function') ? stampSaveAttemptSig : null
  };
`;
function injectBridge(src) {
  const replaced = src.replace(/\}\)\(\);\s*$/, BRIDGE + '\n})();\n');
  if (replaced === src) throw new Error('jsa.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.');
  return replaced;
}
const JSA_SRC = injectBridge(JSA_RAW);

let passed = 0, failed = 0;
const failures = [];
function check(label, cond, detail = '') {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
}
function section(t) { console.log('\n■ ' + t); }
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function mkEl(id) {
  const classes = new Set();
  return {
    id, value: '', innerHTML: '', textContent: '', className: '', placeholder: '', checked: false,
    style: {}, dataset: {}, attrs: {}, hidden: false, disabled: false,
    classList: {
      add(...c) { c.forEach((x) => classes.add(x)); },
      remove(...c) { c.forEach((x) => classes.delete(x)); },
      toggle(c, force) { if (force === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); } else if (force) classes.add(c); else classes.delete(c); },
      contains(c) { return classes.has(c); }
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k] || ''; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    focus() {}, blur() {}, select() {}, insertAdjacentHTML() {}, scrollIntoView() {}, click() {},
    getContext() { return null; }, getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0 }; },
    closest() { return null; }
  };
}
function makeLocalStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    _map: map,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
    keys() { return Array.from(map.keys()); }
  };
}

/* ---- 합성 Supabase: 모든 eq 컬럼 필터 · single 0행 PGRST116 · 응답 유실 모의 · updated_at 트리거 ---- */
function makeSupabase() {
  const env = {
    serverSession: null,
    rows: [],
    seq: 0, idSeq: 0,
    tBase: Date.parse('2027-01-01T00:00:00Z'),
    log: [], mutations: [], calls: [],
    loseNextInsertResponse: false,
    loseNextUpdateResponse: false
  };
  function uidOf() { return env.serverSession && env.serverSession.user ? String(env.serverSession.user.id) : ''; }
  function nextAt() { env.seq++; return new Date(env.tBase + env.seq * 1000).toISOString(); }
  function matchWorkflowSave(row, obj) {
    let wf = row.workflow;
    if (typeof wf === 'string') { try { wf = JSON.parse(wf); } catch (e) { wf = null; } }
    const key = obj && obj.save && obj.save.key;
    return !!(wf && wf.save && wf.save.key === key);
  }
  function makeBuilder(table) {
    const st = { table, op: 'select', retCols: null, payload: null, eqs: [], contains: null, single: false, limitN: null };
    const api = {
      select(cols) { if (st.op === 'select') { /* cols 무시하고 전체 행 반환 */ } else { st.retCols = cols || '*'; } return api; },
      order() { return api; },
      limit(n) { st.limitN = n; return api; },
      eq(k, v) { st.eqs.push([k, v]); return api; },
      contains(col, obj) { st.contains = { col, obj }; return api; },
      single() { st.single = true; return api; },
      maybeSingle() { st.single = true; return api; },
      insert(p) { st.op = 'insert'; st.payload = p; return api; },
      update(p) { st.op = 'update'; st.payload = p; return api; },
      delete() { st.op = 'delete'; return api; },
      then(resolve, reject) { return run(st).then(resolve, reject); }
    };
    return api;
  }
  async function run(st) {
    env.log.push({
      table: st.table, op: st.op, single: st.single,
      eqs: JSON.parse(JSON.stringify(st.eqs)),
      contains: st.contains ? JSON.parse(JSON.stringify(st.contains)) : null
    });
    env.calls.push(st.op);
    const reqUid = uidOf();
    if (st.op === 'select') {
      let rows = env.rows.filter((r) => r.user_id === reqUid);
      st.eqs.forEach(([k, v]) => { rows = rows.filter((r) => r[k] === v); });
      if (st.contains) rows = rows.filter((r) => matchWorkflowSave(r, st.contains.obj));
      const out = rows.map((r) => JSON.parse(JSON.stringify(r)));
      if (st.single) {
        if (!out.length) return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: 'The result contains 0 rows' } };
        return { data: out[0], error: null };
      }
      return { data: out, error: null };
    }
    if (st.op === 'insert') {
      const id = 'srv-r6-' + (++env.idSeq);
      const at = nextAt();
      const row = Object.assign({}, JSON.parse(JSON.stringify(st.payload)), { id, user_id: reqUid, created_at: at, updated_at: at });
      env.rows.push(row);
      env.mutations.push({ table: st.table, op: 'insert', id, by: reqUid });
      if (env.loseNextInsertResponse) {
        env.loseNextInsertResponse = false;
        return { data: null, error: { message: 'simulated network timeout — response lost after insert' } };
      }
      const copy = JSON.parse(JSON.stringify(row));
      return { data: st.single ? copy : [copy], error: null };
    }
    if (st.op === 'update') {
      const touched = [];
      for (const r0 of env.rows) {
        if (r0.user_id !== reqUid) continue;
        let ok = true;
        for (const [k, v] of st.eqs) { if (r0[k] !== v) { ok = false; break; } }
        if (!ok) continue;
        Object.assign(r0, JSON.parse(JSON.stringify(st.payload)));
        r0.updated_at = nextAt();   /* jsa_documents_touch 트리거 모의 */
        touched.push(JSON.parse(JSON.stringify(r0)));
      }
      if (touched.length) env.mutations.push({ table: st.table, op: 'update', ids: touched.map((x) => x.id), eqs: JSON.parse(JSON.stringify(st.eqs)) });
      if (env.loseNextUpdateResponse && touched.length) {
        env.loseNextUpdateResponse = false;
        return { data: null, error: { message: 'simulated network timeout — response lost after update' } };
      }
      if (st.single) return { data: touched[0] || null, error: null };
      return { data: touched, error: null };
    }
    if (st.op === 'delete') return { data: null, error: null };
    return { data: null, error: null };
  }
  const client = {
    auth: {
      getSession: async () => ({ data: { session: env.serverSession } }),
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; }
    },
    from(table) { return makeBuilder(table); },
    rpc: async () => ({ data: null, error: null })
  };
  return { env, client };
}

function makeEnv(options = {}) {
  const localStorage = options.localStorage || makeLocalStorage();
  const { env: sbEnv, client } = options.supabase || makeSupabase();
  const els = new Map();
  const winListeners = {};
  const docListeners = {};
  const document = {
    readyState: 'loading',
    getElementById(id) { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener(n, fn) { (docListeners[n] = docListeners[n] || []).push(fn); },
    removeEventListener() {},
    createElement(tag) { return mkEl('_new_' + tag); },
    dispatchEvent(ev) { (docListeners[ev.type] || []).forEach((fn) => fn(ev)); return true; },
    body: mkEl('body'), head: mkEl('head'), documentElement: mkEl('html'),
    baseURI: 'https://hse.example/jsa.html'
  };
  const toasts = [];
  {
    const te = document.getElementById('toast');
    let tval = '';
    Object.defineProperty(te, 'textContent', {
      get() { return tval; },
      set(v) { tval = String(v == null ? '' : v); if (tval) toasts.push(tval); }
    });
  }
  const fetchImpl = async () => ({ status: 500, ok: false, headers: { get() { return ''; } }, json: async () => ({}), text: async () => '{}' });
  const window = {
    location: { search: '?test=1', href: 'https://hse.example/jsa.html', hash: '' },
    localStorage,
    sessionStorage: makeLocalStorage(),
    document,
    navigator: { userAgent: 'node-test', platform: 'Linux', maxTouchPoints: 0 },
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener(n, fn) { (winListeners[n] = winListeners[n] || []).push(fn); },
    removeEventListener() {},
    dispatchEvent(ev) { (winListeners[ev.type] || []).forEach((fn) => fn(ev)); try { (docListeners[ev.type] || []).forEach((fn) => fn(ev)); } catch (e) {} return true; },
    confirm: () => true, alert() {}, console, fetch: fetchImpl,
    CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
    supabase: { createClient: () => client },
    JSARedact: {
      isOn() { return false; }, isPersonOn() { return false; }, isTextOn() { return false; },
      maskMeta(meta) { return { meta: meta, hits: {}, total: 0, map: {} }; },
      maskText(t) { return { text: t, hits: {}, total: 0 }; },
      maskFreeText(t) { return { text: t, hits: {}, total: 0, map: {} }; },
      maskDataUrl: async (d) => ({ dataUrl: d, b64: d, w: 100, h: 100, masked: false, error: '', keptCount: 0 }),
      maskDocDataUrl: async (d) => ({ dataUrl: d, b64: d, w: 100, h: 100, masked: false, error: 'ocr_unavailable', keptCount: 0, textError: 'ocr_unavailable' }),
      restoreDeep(v) { return v; }, refresh() {}, init() {}
    }
  };
  window.window = window;
  const sandbox = {
    window, document, console, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchImpl, URL: window.URL, URLSearchParams, Blob, File: typeof File !== 'undefined' ? File : undefined,
    CustomEvent: window.CustomEvent, navigator: window.navigator, location: window.location,
    localStorage, performance: { now: () => Date.now() }, alert() {}, confirm() { return true; },
    requestAnimationFrame: (fn) => setTimeout(fn, 0)
  };
  sandbox.self = sandbox;
  sandbox.JSARedact = window.JSARedact;
  vm.createContext(sandbox);
  vm.runInContext(JSA_SRC, sandbox, { filename: 'jsa.js' });
  return { window, document, localStorage, JSA: window.JSA, B: window.__r6, sb: { env: sbEnv, client }, el: (id) => document.getElementById(id), toasts };
}

/* ---------------- 합성 데이터 ---------------- */
const UID_A = 'synth-user-A';
const UID_B = 'synth-user-B';
const T0 = '2026-12-26T01:00:00.123456+00:00';   /* 정밀 REST 타임스탬프 원문(소수 6자리 + 오프셋) */
const COMPLIANCE_V1 = {
  raType: '정기', raDate: '2026-12-30', raOwner: '안전관리자 홍길동',
  raParticipants: '생산2팀 홍길동(조작), 김철수(정비)',
  raRep: '근로자대표 이대표', raJoinMethod: '사업장 순회 점검 + 설문조사',
  raSharePlan: '2026-12-29 09:00 설명회·게시', raShareResult: '2027-01-05 10:00 안전보건교육',
  raShareTarget: '전 근로자', raImproveDone: '2027-01-10'
};
function sessionObj(uid) {
  return uid ? { access_token: 'tok-' + uid, user: { id: uid, email: uid + '@example.test', user_metadata: {} } } : null;
}
function baseRow(extra) {
  return Object.assign({
    id: 'a-doc-1', user_id: UID_A, doc_no: 'R6-A-001', revision_no: 1, job_title: 'R6 배관 작업 v1',
    status: 'draft', detail_level: 'simple',
    flow_steps: ['1. 작업전', '2. 작업중'],
    items: [{ phase: '1. 작업전', task: '배관 해체', hazard: '화상', measure: '보호구 착용', evidence: '입력정보 기반' }],
    media_refs: [], doc_date: null, site_name: null, process_name: null, job_summary: null, department: null,
    manager_name: null, participants: null, equipment: null, permit_type: null, ppe: null, tools: null, notes: null,
    source_doc_id: null,
    workflow: {
      compliance: JSON.parse(JSON.stringify(COMPLIANCE_V1)),
      history: [{ at: '2026-12-26T01:00:00Z', from: '', to: 'draft', by: '김작성', note: '' }]
    },
    created_at: T0, updated_at: T0
  }, extra || {});
}
function thumb(refId, b64) {
  return { refId, name: '참고 사진 1', w: 32, h: 32, sizeKB: 1, thumbKB: 1, thumb: 'data:image/jpeg;base64,' + b64 };
}
function makeApplyResult(title) {
  return {
    flow: ['1. 작업전', '2. 작업중'],
    phases: [{ phase: '1. 작업전', rows: [{ task: title, hazard: '전도', measure: '안전모 착용', evidence: '입력정보 기반' }] }],
    observed: [], needCheck: [], limitations: []
  };
}
const hasEq = (entry, k, v) => !!(entry && entry.eqs.some((e) => e[0] === k && e[1] === v));
const logsOf = (env, op) => env.log.filter((x) => x.table === 'jsa_documents' && x.op === op);
const rowById = (env, id) => env.rows.find((r) => r.id === id) || null;
const cacheOf = (E) => E.B.readOwnerCache(UID_A);
const sigOk = (E, row) => !!(E.B.verifySaveAttemptSig && E.B.verifySaveAttemptSig(row));

async function setupOpened(row) {
  const env = makeSupabase();
  env.env.rows.push(JSON.parse(JSON.stringify(row)));
  const E = makeEnv({ supabase: env, localStorage: makeLocalStorage() });
  E.sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  const rec = E.B.rowToRec(JSON.parse(JSON.stringify(row)));
  const opened = E.B.openRecord(rec, { skipDirtyGuard: true });
  E.B.state.saveMode = 'overwrite';
  E.el('fDocNo').value = row.doc_no;
  E.el('svDocNo').value = row.doc_no;
  E.el('fRev').value = String(row.revision_no == null ? 0 : row.revision_no);
  E.el('svRev').textContent = String(row.revision_no == null ? 0 : row.revision_no);
  E.el('fTaskName').value = row.job_title || '';
  E.el('svThumbs').checked = false;
  E.el('svThumbApproved').checked = false;
  return { E, env: Object.assign(env.env, { env: env.env }), rec, opened };
}
function editDoc(E, nextTitle, nextTask) {
  E.B.state.doc.meta.taskName = nextTitle;
  E.el('fTaskName').value = nextTitle;
  E.B.state.doc.phases[0].rows[0].task = nextTask || nextTitle;
  E.B.state.dirty = true;
  E.B.state.edited = true;
}

console.log('\n============================================================');
console.log(' CLAUDE-QA-01 PR79 R6 — 일반 문서 저장 stale-snapshot 충돌 방지 회귀');
console.log('============================================================');

/* ====================================================================== R6-0 */
section('R6-0. 원본 소스 정적 확인 — 버전 잠금·지문·캐시 마커');
{
  check('currentRecord 가 로드된 원본 state.current.updatedAt 을 반환한다(updatedAt 빈 문자열 고정 제거)',
    /updatedAt: \(state\.current && typeof state\.current\.updatedAt === 'string'\) \? state\.current\.updatedAt : ''/.test(JSA_RAW) &&
    !/createdAt: \(state\.current && state\.current\.createdAt\) \|\| '',\s*\n\s*updatedAt: '',/.test(JSA_RAW));
  check('일반 UPDATE 잠금 조건: eq(id)·eq(user_id)·eq(updated_at, 원본) 원자적 적용',
    (JSA_RAW.match(/\.update\(row\)\.eq\('id',id\)\.eq\('user_id',uid\)\.eq\('updated_at',expAt\)/g) || []).length === 2);
  check('썸네일 경로: 최신 행을 다시 읽어 그 버전으로 채택하던 옛 CAS 제거(원본 expAt 으로 읽기·쓰기)',
    !/eq\('updated_at',\s*prior\.data\.updated_at\)/.test(JSA_RAW) &&
    /\.select\('id,user_id,media_refs,updated_at'\)\.eq\('id',id\)\.eq\('user_id',uid\)\.eq\('updated_at',expAt\)\.single\(\)/.test(JSA_RAW));
  check('시도 상관관계 지문(saveFingerprintOf·verifySaveAttemptSig)과 복구 검증(findSavedAttemptByKey) 존재',
    /function saveFingerprintOf\(row\)/.test(JSA_RAW) && /function verifySaveAttemptSig\(row\)/.test(JSA_RAW) && /findSavedAttemptByKey\(recKey, uid, epoch\)/.test(JSA_RAW));
  const html = fs.readFileSync(path.join(ROOT, 'jsa.html'), 'utf8');
  check('jsa.html: js/jsa.js 캐시버스팅 마커 R8 통합(pr79-r8-pr90-sync) + PR #90 riskout-cols·p45 R5·10필드 마커 보존',
    /js\/jsa\.js\?v=20270102-pr79-r8-pr90-sync/.test(html) && /js\/jsa-eval\.js\?v=20270101-riskout-cols/.test(html) &&
    /js\/jsa-p45\.js\?v=20270101-qa01-r5/.test(html) && /id="raComplianceBox"/.test(html) && /id="fRaParticipants"/.test(html));
  check('jsa.html: PR #90 위험성평가 출력표 마커 보존(components.css riskout-mobile·data-hb-fab-avoid 2곳)',
    /css\/components\.css\?v=20270101-riskout-mobile/.test(html) &&
    (html.match(/data-hb-fab-avoid="1"/g) || []).length >= 3);
}

/* ====================================================================== R6-1 */
section('R6-1. currentRecord — 로드된 원본 state.current.updatedAt 정밀 원문 보존');
{
  const { E } = await setupOpened(baseRow());
  const rec0 = E.B.currentRecord({ status: 'draft' });
  check('currentRecord().updatedAt === 로드된 원본 updated_at 정밀 원문(문자열 그대로)',
    rec0.updatedAt === T0, JSON.stringify({ got: rec0.updatedAt, want: T0 }));
  check('원본 레코드 외 다른 계정/문서 혼입 없음(id·docNo 일치)', rec0.id === 'a-doc-1' && rec0.meta.docNo === 'R6-A-001');
}

/* ====================================================================== R6-A */
section('R6-A. (양성 ①) 동일 버전 일반 저장 성공 — 원본 updated_at 원자적 잠금');
{
  const { E, env } = await setupOpened(baseRow());
  editDoc(E, 'R6 일반 저장 성공', 'R6 일반 저장 단계');
  await E.B.doSave();
  const ups = logsOf(env, 'update');
  const row = rowById(env, 'a-doc-1');
  const updMut = env.mutations.filter((m) => m.op === 'update');
  check('일반 저장: UPDATE 1회 · 조건에 id·user_id·원본 updated_at 정확히 포함',
    ups.length === 1 && hasEq(ups[0], 'id', 'a-doc-1') && hasEq(ups[0], 'user_id', UID_A) && hasEq(ups[0], 'updated_at', T0),
    JSON.stringify(ups.map((u) => u.eqs)));
  check('DB 행이 편집 내용으로 갱신되고 트리거가 새 updated_at 발급(원본과 다름)',
    updMut.length === 1 && row.job_title === 'R6 일반 저장 성공' && typeof row.updated_at === 'string' && row.updated_at !== T0,
    JSON.stringify({ title: row.job_title, at: row.updated_at }));
  check('법정 기록 10키·이력 보존(일반 저장이 workflow 를 훼손하지 않음)',
    !!row.workflow.compliance && Object.keys(COMPLIANCE_V1).every((k) => row.workflow.compliance[k] === COMPLIANCE_V1[k]) &&
    Array.isArray(row.workflow.history) && row.workflow.history.length === 1);
  check('성공 후 state.current.updatedAt = 응답의 새 updated_at(연속 저장 가능)',
    !!E.B.state.current && E.B.state.current.updatedAt === row.updated_at, JSON.stringify({ cur: E.B.state.current && E.B.state.current.updatedAt }));
  const cache = cacheOf(E);
  check('계정 캐시에 새 updated_at·편집 내용 반영', cache.some((d) => d.id === 'a-doc-1' && d.updatedAt === row.updated_at && d.meta.taskName === 'R6 일반 저장 성공'));
  check('성공 토스트 · dirty 해제', E.toasts.some((t) => /저장했습니다/.test(t)) && E.B.state.dirty === false, E.toasts.join(' | ').slice(0, 200));
  /* 연속 저장 — 새 updated_at 을 다시 잠금 조건으로 사용 */
  const at1 = row.updated_at;
  editDoc(E, 'R6 일반 저장 성공 2차');
  await E.B.doSave();
  const ups2 = logsOf(env, 'update');
  const row2 = rowById(env, 'a-doc-1');
  check('연속 저장: 두 번째 UPDATE 도 첫 성공의 새 updated_at 을 잠금 조건으로 사용 · 성공',
    ups2.length === 2 && hasEq(ups2[1], 'updated_at', at1) && row2.job_title === 'R6 일반 저장 성공 2차' && row2.updated_at !== at1,
    JSON.stringify(ups2.map((u) => u.eqs)));
}

/* ====================================================================== R6-B */
section('R6-B. (양성 ②) 동일 버전 썸네일(승인 미디어) 추가 저장 성공');
{
  const oldMedia = [{ refId: 'old-ref:thumb:0', name: '참고 사진 1', w: 20, h: 20, thumb: 'data:image/jpeg;base64,AAAA' }];
  const { E, env } = await setupOpened(baseRow({ media_refs: oldMedia }));
  const rec = E.B.currentRecord({ status: 'draft' });
  rec.saveKey = 'sv_r6_media_ok';
  rec.meta.taskName = 'R6 미디어 추가 저장';
  rec.mediaIntent = 'approved';
  rec.approvedMedia = [thumb('sv_r6_media_ok:thumb:0', 'AAAABBBBCCCC')];
  rec.mediaDocEpoch = E.B.state.docEpoch;
  const saved = await E.B.saveDoc(rec, 'update');
  const sel = logsOf(env, 'select');
  const upd = logsOf(env, 'update');
  const row = rowById(env, 'a-doc-1');
  check('썸네일 경로: 기존 사진 확인 SELECT 도 원본 updated_at 잠금 조건 사용',
    sel.length >= 1 && sel.some((s) => hasEq(s, 'id', 'a-doc-1') && hasEq(s, 'user_id', UID_A) && hasEq(s, 'updated_at', T0)),
    JSON.stringify(sel.map((s) => s.eqs)));
  check('썸네일 경로: UPDATE 조건도 원본 updated_at(로드 당시 버전) 사용',
    upd.length === 1 && hasEq(upd[0], 'id', 'a-doc-1') && hasEq(upd[0], 'user_id', UID_A) && hasEq(upd[0], 'updated_at', T0),
    JSON.stringify(upd.map((u) => u.eqs)));
  check('기존 사진 보존 + 승인 썸네일 1장 추가(총 2장) · 편집 내용 반영',
    Array.isArray(row.media_refs) && row.media_refs.length === 2 && row.media_refs.some((m) => m.refId === 'old-ref:thumb:0') &&
    row.media_refs.some((m) => m.refId === 'sv_r6_media_ok:thumb:0') && row.job_title === 'R6 미디어 추가 저장',
    JSON.stringify(row.media_refs.map((m) => m.refId)));
  check('저장 응답 = 새 updated_at · 캐시 반영 · 사진 2장',
    saved.updatedAt === row.updated_at && saved.media.length === 2 &&
    cacheOf(E).some((d) => d.id === 'a-doc-1' && d.updatedAt === row.updated_at && Array.isArray(d.media) && d.media.length === 2));
}

/* ====================================================================== R6-E */
section('R6-E. (음성 ④) stale 일반 저장 — v1 열어둔 채 타 탭 v2 승인+참여자/이력 변경 → 차단·DB/캐시 무변경·편집 보존');
{
  const { E, env } = await setupOpened(baseRow());
  check('전제: 이 탭의 원본 버전 = v1 updated_at', E.B.state.current.updatedAt === T0);
  const NEW_AT = '2026-12-27T05:00:00+00:00';
  const NEW_PART = '생산3팀 박영희(조작), 최민수(정비)';
  const v2 = rowById(env, 'a-doc-1');
  v2.status = 'approved';
  v2.job_title = '타 탭 승인본';
  v2.workflow.compliance.raParticipants = NEW_PART;
  v2.workflow.approved = { at: NEW_AT, by: '박승인', note: '타 탭 승인' };
  v2.workflow.history.push({ at: NEW_AT, from: 'draft', to: 'approved', by: '박승인', note: '타 탭 승인' });
  v2.updated_at = NEW_AT;
  const v2Snapshot = JSON.stringify(v2);
  const cacheBefore = JSON.stringify(cacheOf(E));
  editDoc(E, 'R6 stale 편집 내용', 'R6 stale 편집 단계');
  await E.B.doSave();
  const updLog = logsOf(env, 'update');
  const rowAfter = rowById(env, 'a-doc-1');
  check('stale 일반 저장: 옛 updated_at(T0) 조건으로 1회 전송됐지만 0행 → mutation 0',
    updLog.length === 1 && hasEq(updLog[0], 'updated_at', T0) && hasEq(updLog[0], 'user_id', UID_A) && env.mutations.length === 0,
    JSON.stringify({ eqs: updLog.length && updLog[0].eqs, muts: env.mutations }));
  check('DB 보호 레코드 무변경(v2 approved·최신 참여자·이력·updated_at 그대로)',
    JSON.stringify(rowAfter) === v2Snapshot, JSON.stringify({ status: rowAfter.status, part: rowAfter.workflow.compliance.raParticipants, nHistory: rowAfter.workflow.history.length }));
  check('계정 캐시 무변경(성공 처리·upsert 없음)', JSON.stringify(cacheOf(E)) === cacheBefore && cacheOf(E).length === 0);
  check('편집본 화면 보존: state.doc·입력칸에 편집 내용 유지 · dirty 유지 · state.current 는 원본 v1 그대로',
    E.B.state.doc.meta.taskName === 'R6 stale 편집 내용' && E.el('fTaskName').value === 'R6 stale 편집 내용' &&
    E.B.state.doc.phases[0].rows[0].task === 'R6 stale 편집 단계' && E.B.state.dirty === true &&
    E.B.state.current.updatedAt === T0 && E.B.state.current.status === 'draft');
  const hintHtml = String(E.el('svHint').innerHTML || E.el('svHint').textContent || '');
  check('명확한 새로고침/비교/재시도 안내(hint + warn 토스트) · 성공 표시 0',
    /새로고침/.test(hintHtml) && /편집 내용은 이 화면에 그대로 보존/.test(hintHtml) && /새 문서로/.test(hintHtml) &&
    E.toasts.some((t) => /새로고침 후 최신 내용과 비교한 뒤 다시 시도/.test(t) && /편집 내용 보존/.test(t)) &&
    !E.toasts.some((t) => /저장했습니다/.test(t)) && E.B.state.saving === false,
    'hint=' + hintHtml.slice(0, 120) + ' | toast=' + E.toasts.join(' | ').slice(0, 160));
}

/* ====================================================================== R6-F */
section('R6-F. (음성 ⑤) stale 썸네일 추가 저장 — v1 열어둔 채 타 탭 v2 승인·사진 변경 → 차단·보호 레코드 무변경');
{
  const oldMedia = [{ refId: 'old-ref:thumb:0', name: '참고 사진 1', w: 20, h: 20, thumb: 'data:image/jpeg;base64,AAAA' }];
  const { E, env } = await setupOpened(baseRow({ media_refs: oldMedia }));
  const rec = E.B.currentRecord({ status: 'draft' });
  rec.saveKey = 'sv_r6_media_stale';
  rec.meta.taskName = 'R6 stale 썸네일 저장 시도';
  rec.mediaIntent = 'approved';
  rec.approvedMedia = [thumb('sv_r6_media_stale:thumb:0', 'AAAABBBBCCCC')];
  rec.mediaDocEpoch = E.B.state.docEpoch;
  check('전제: rec.updatedAt 은 로드된 v1 원본 버전', rec.updatedAt === T0);
  const NEW_AT = '2026-12-27T06:00:00+00:00';
  const v2 = rowById(env, 'a-doc-1');
  const v2Media = oldMedia.concat([{ refId: 'v2-other:thumb:0', name: '참고 사진 2', w: 24, h: 24, thumb: 'data:image/jpeg;base64,BBBB' }]);
  v2.status = 'approved';
  v2.job_title = '타 탭 v2 승인본';
  v2.media_refs = v2Media;
  v2.workflow.compliance.raParticipants = '생산3팀 최신 명단';
  v2.workflow.approved = { at: NEW_AT, by: '박승인' };
  v2.updated_at = NEW_AT;
  const v2Snapshot = JSON.stringify(v2);
  env.log.length = 0;
  let err = null;
  try { await E.B.saveDoc(rec, 'update'); } catch (e) { err = e; }
  const updLog = logsOf(env, 'update');
  const rowAfter = rowById(env, 'a-doc-1');
  check('stale 썸네일 저장: stale_conflict 로 중단 · UPDATE dispatch 0 · mutation 0',
    !!err && err.kind === 'stale_conflict' && updLog.length === 0 && env.mutations.length === 0,
    JSON.stringify({ err: err && (err.kind + ':' + err.message), upd: updLog.length, muts: env.mutations.length }));
  check('보호 레코드 무변경: v2 승인·최신 사진 2장·최신 명단·updated_at 그대로(내 썸네일 미기록)',
    JSON.stringify(rowAfter) === v2Snapshot &&
    !rowAfter.media_refs.some((m) => m.refId === 'sv_r6_media_stale:thumb:0'),
    JSON.stringify({ refs: rowAfter.media_refs.map((m) => m.refId), at: rowAfter.updated_at }));
  check('캐시 무변경(성공 처리 없음)', cacheOf(E).length === 0);
  const selLog = logsOf(env, 'select');
  check('썸네일 경로가 최신 행을 다시 읽어 그 버전을 채택하지 않음(원본 updated_at=T0 조건 확인)',
    selLog.some((s) => hasEq(s, 'id', 'a-doc-1') && hasEq(s, 'user_id', UID_A) && hasEq(s, 'updated_at', T0)) &&
    !selLog.some((s) => hasEq(s, 'updated_at', NEW_AT)) &&
    !updLog.some((u) => hasEq(u, 'updated_at', NEW_AT)),
    JSON.stringify(selLog.map((s) => s.eqs)));
}

/* ====================================================================== R6-C */
section('R6-C. (양성 ③) 응답 유실 후 상관관계 입증 복구 — 새 문서 INSERT 1건 유지·재시도 편집 반영');
{
  const env = makeSupabase();
  const E = makeEnv({ supabase: env, localStorage: makeLocalStorage() });
  E.sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.el('fTaskName').value = 'R6 유실 복구 최초 작업';
  E.el('fDocNo').value = 'R6-NEW-001';
  E.el('fRev').value = '0';
  E.el('svDocNo').value = 'R6-NEW-001';
  E.el('svRev').textContent = '0';
  E.el('svThumbs').checked = false;
  E.JSA.debugApplyResult(makeApplyResult('R6 유실 복구 최초 작업'), { model: 'mock' }, 'simple');
  E.B.state.saveMode = 'insert';
  env.env.loseNextInsertResponse = true;
  await E.B.doSave();
  check('1차 시도: 서버 INSERT 는 반영됐지만 응답 유실 → 실패 처리(성공 표시 0)·state.current 없음·행 1건',
    env.env.rows.length === 1 && E.B.state.current === null && !E.toasts.some((t) => /저장했습니다/.test(t)) && !!E.B.state.saveKey,
    JSON.stringify({ rows: env.env.rows.length, saveKey: E.B.state.saveKey, toasts: E.toasts.slice(-2) }));
  const rowAfter1 = env.env.rows[0];
  check('유실된 행에 시도 상관관계 지문(workflow.save.key·sig)이 저장돼 있고 검증 PASS',
    !!(rowAfter1.workflow && rowAfter1.workflow.save && rowAfter1.workflow.save.key === E.B.state.saveKey && rowAfter1.workflow.save.sig) &&
    sigOk(E, rowAfter1));
  const atAfter1 = rowAfter1.updated_at;
  /* 재시도 사이의 편집(폼 편집 — 같은 논리 저장 키 유지) */
  editDoc(E, 'R6 유실 복구 재시도 편집', 'R6 유실 복구 재시도 단계');
  await E.B.doSave();
  const rows2 = env.env.rows;
  const upd = logsOf(env.env, 'update');
  const ins = logsOf(env.env, 'insert');
  check('재시도: 새 INSERT 없이(총 1건 유지) 상관관계 입증된 기존 행에 편집 반영 UPDATE',
    rows2.length === 1 && ins.length === 1 && upd.length === 1 &&
    hasEq(upd[0], 'id', rowAfter1.id) && hasEq(upd[0], 'user_id', UID_A) && hasEq(upd[0], 'updated_at', atAfter1),
    JSON.stringify({ ins: ins.length, upd: upd.map((u) => u.eqs), rows: rows2.length }));
  check('재시도 편집 반영 · 새 updated_at · state.current·캐시 갱신 · 성공 토스트',
    rows2[0].job_title === 'R6 유실 복구 재시도 편집' && rows2[0].updated_at !== atAfter1 &&
    !!E.B.state.current && E.B.state.current.id === rows2[0].id && E.B.state.current.updatedAt === rows2[0].updated_at &&
    cacheOf(E).length === 1 && cacheOf(E)[0].meta.taskName === 'R6 유실 복구 재시도 편집' &&
    E.toasts.some((t) => /저장했습니다/.test(t)));
}

/* ====================================================================== R6-G */
section('R6-G. (음성 ⑥) 응답 유실 후 무관한 타 탭 승인 → 복구 재시도 시 덮어쓰기·중복 INSERT 차단');
{
  const env = makeSupabase();
  const E = makeEnv({ supabase: env, localStorage: makeLocalStorage() });
  E.sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.el('fTaskName').value = 'R6 유실 타탭보호 최초';
  E.el('fDocNo').value = 'R6-NEW-002';
  E.el('fRev').value = '0';
  E.el('svDocNo').value = 'R6-NEW-002';
  E.el('svRev').textContent = '0';
  E.el('svThumbs').checked = false;
  E.JSA.debugApplyResult(makeApplyResult('R6 유실 타탭보호 최초'), { model: 'mock' }, 'simple');
  E.B.state.saveMode = 'insert';
  env.env.loseNextInsertResponse = true;
  await E.B.doSave();
  const lostRow = env.env.rows[0];
  const key = E.B.state.saveKey;
  check('전제: 응답 유실 행 1건 + 상관 지문 유효', env.env.rows.length === 1 && !!lostRow && sigOk(E, lostRow));
  /* 타 탭이 같은 행을 승인 처리(changeStatus: status·workflow.approved·history 변경, workflow.save 는 보존) */
  const NEW_AT = '2026-12-27T07:00:00+00:00';
  lostRow.status = 'approved';
  lostRow.job_title = '타 탭 승인 결과';
  lostRow.workflow.approved = { at: NEW_AT, by: '박승인', note: '타 탭 승인' };
  lostRow.workflow.history = (lostRow.workflow.history || []).concat([{ at: NEW_AT, from: 'draft', to: 'approved', by: '박승인', note: '타 탭 승인' }]);
  lostRow.workflow.compliance = lostRow.workflow.compliance || {};
  lostRow.workflow.compliance.raParticipants = '타 탭 최신 명단';
  lostRow.updated_at = NEW_AT;
  const protectedSnapshot = JSON.stringify(lostRow);
  const mutsBefore = env.env.mutations.length;
  /* 내 탭은 편집을 이어 재시도(같은 논리 저장 키 유지) */
  editDoc(E, 'R6 덮어쓰기 시도 편집', 'R6 덮어쓰기 시도 단계');
  await E.B.doSave();
  const rowAfter = env.env.rows[0];
  const mutsAfter = env.env.mutations.slice(mutsBefore);
  const upsAfter = logsOf(env.env, 'update');
  check('복구 재시도: 상관관계 불일치(내 지문 ≠ 현재 내용) → UPDATE·INSERT mutation 0 · 행 수 1 그대로',
    env.env.rows.length === 1 && mutsAfter.length === 0 && upsAfter.length === 0,
    JSON.stringify({ muts: mutsAfter, ups: upsAfter.length, rows: env.env.rows.length }));
  check('타 탭 승인 결과 보호(approved·이력·최신 명단·updated_at 그대로, 옛 폼 덮어쓰기 0)',
    JSON.stringify(rowAfter) === protectedSnapshot);
  check('성공 처리·캐시 기록 0 · 편집 내용 화면 보존 · 새로고침/비교 안내',
    E.B.state.current === null && cacheOf(E).length === 0 &&
    E.el('fTaskName').value === 'R6 덮어쓰기 시도 편집' &&
    E.toasts.some((t) => /새로고침 후 최신 내용과 비교|새로고침 후 다시 확인/.test(t)) &&
    !E.toasts.some((t) => /저장했습니다/.test(t)),
    'toasts=' + E.toasts.slice(-2).join(' | ').slice(0, 200));
  /* 직접 saveDoc('insert') 도 같은 차단 계약 */
  let err2 = null;
  try {
    await E.B.saveDoc({
      meta: { docNo: 'R6-NEW-002', rev: '0', taskName: '직접 재시도' }, flow: [], items: [{ phase: '1. 작업전', task: 'a', hazard: 'b', measure: 'c' }],
      media: [], workflow: {}, detailLevel: 'simple', status: 'draft', saveKey: key
    }, 'insert');
  } catch (e) { err2 = e; }
  check('직접 saveDoc 재시도도 stale_conflict 로 차단 · 행/이력/캐시 불변',
    !!err2 && err2.kind === 'stale_conflict' && JSON.stringify(env.env.rows[0]) === protectedSnapshot && cacheOf(E).length === 0,
    err2 && (err2.kind + ':' + err2.message));
}

/* ====================================================================== R6-D */
section('R6-D. (양성 ③-b) UPDATE 응답 유실 후 상관관계 입증 복구 — 동일 재시도 / 추가 편집 재시도');
{
  /* (a) 동일 내용 재시도 — 추가 DB 쓰기 없이 성공 복구 */
  {
    const { E, env } = await setupOpened(baseRow());
    editDoc(E, 'R6 UPDATE 유실 동일 재시도', 'R6 UPDATE 유실 단계');
    env.env.loseNextUpdateResponse = true;
    await E.B.doSave();
    const row1 = rowById(env.env, 'a-doc-1');
    check('1차 UPDATE: 서버 반영 뒤 응답 유실 → 실패 처리·state.current 는 옛 버전(T0) 유지·행은 편집 반영',
      E.toasts.some((t) => /저장 실패/.test(t)) && E.B.state.current.updatedAt === T0 &&
      row1.job_title === 'R6 UPDATE 유실 동일 재시도' && row1.updated_at !== T0,
      JSON.stringify({ at: row1.updated_at, cur: E.B.state.current.updatedAt }));
    check('1차 반영 행에 시도 상관 지문 유효(workflow.save.key·sig)', sigOk(E, row1));
    const mutsBefore = env.env.mutations.length;
    await E.B.doSave();   /* 편집 없이 같은 저장 재시도 */
    const row2 = rowById(env.env, 'a-doc-1');
    const mutsAfter = env.env.mutations.slice(mutsBefore);
    check('동일 재시도: 상관관계 입증 → 추가 UPDATE 없이 성공 처리 · 새 updated_at 전파 · 성공 토스트',
      mutsAfter.length === 0 && row2.updated_at === row1.updated_at && E.B.state.current.updatedAt === row1.updated_at &&
      E.B.state.current.meta.taskName === 'R6 UPDATE 유실 동일 재시도' && E.toasts.some((t) => /저장했습니다/.test(t)),
      JSON.stringify({ muts: mutsAfter.length, cur: E.B.state.current.updatedAt }));
  }
  /* (b) 재시도 사이 추가 편집 — 상관 입증된 현재 버전을 잠금 조건으로 안전하게 반영 */
  {
    const { E, env } = await setupOpened(baseRow());
    editDoc(E, 'R6 UPDATE 유실 1차 편집');
    env.env.loseNextUpdateResponse = true;
    await E.B.doSave();
    const row1 = rowById(env.env, 'a-doc-1');
    const at1 = row1.updated_at;
    editDoc(E, 'R6 UPDATE 유실 2차 추가 편집');
    await E.B.doSave();
    const row2 = rowById(env.env, 'a-doc-1');
    const upd = logsOf(env.env, 'update');
    check('추가 편집 재시도: 옛 버전(T0) 시도 0행 뒤 상관 입증된 현재 버전(at1)으로 UPDATE → 2차 편집 반영·성공',
      upd.length === 3 && hasEq(upd[1], 'updated_at', T0) && hasEq(upd[2], 'id', 'a-doc-1') && hasEq(upd[2], 'user_id', UID_A) && hasEq(upd[2], 'updated_at', at1) &&
      row2.job_title === 'R6 UPDATE 유실 2차 추가 편집' && row2.updated_at !== at1 &&
      E.B.state.current.updatedAt === row2.updated_at && E.toasts.some((t) => /저장했습니다/.test(t)),
      JSON.stringify(upd.map((u) => u.eqs)));
  }
}

/* ====================================================================== R6-I */
section('R6-I. (음성 ⑥-b) UPDATE 응답 유실 후 무관한 타 탭 승인 → 복구 재시도 덮어쓰기 0');
{
  const { E, env } = await setupOpened(baseRow());
  editDoc(E, 'R6 UPDATE 유실 후 타탭 승인');
  env.env.loseNextUpdateResponse = true;
  await E.B.doSave();
  const r1 = rowById(env.env, 'a-doc-1');
  const NEW_AT = '2026-12-27T08:00:00+00:00';
  r1.status = 'approved';
  r1.workflow.approved = { at: NEW_AT, by: '박승인' };
  r1.workflow.history.push({ at: NEW_AT, from: 'draft', to: 'approved', by: '박승인' });
  r1.workflow.compliance = r1.workflow.compliance || {};
  r1.workflow.compliance.raParticipants = '타 탭 최신 명단 UPDATE';
  r1.updated_at = NEW_AT;
  const protectedSnapshot = JSON.stringify(r1);
  const mutsBefore = env.env.mutations.length;
  editDoc(E, 'R6 UPDATE 덮어쓰기 시도');
  await E.B.doSave();
  const r2 = rowById(env.env, 'a-doc-1');
  check('UPDATE 유실 뒤 타 탭 승인: 재시도 시 상관 불일치 → mutation 0 · 타 탭 승인본 그대로',
    env.env.mutations.slice(mutsBefore).length === 0 && JSON.stringify(r2) === protectedSnapshot);
  check('편집 내용 화면 보존 · state.current 옛 버전 유지 · 성공 표시 0 · 새로고침 안내',
    E.B.state.doc.meta.taskName === 'R6 UPDATE 덮어쓰기 시도' && E.B.state.current.updatedAt === T0 && E.B.state.current.status === 'draft' &&
    !E.toasts.some((t) => /저장했습니다/.test(t)) && E.toasts.some((t) => /새로고침 후 최신 내용과 비교/.test(t)),
    'toasts=' + E.toasts.slice(-2).join(' | ').slice(0, 180));
}

/* ====================================================================== R6-J */
section('R6-J. (음성 ⑦) 원본 버전 누락(updated_at 없음) → dispatch 0·fail-closed·편집 보존');
{
  const row = baseRow();
  delete row.updated_at;
  const { E, env } = await setupOpened(row);
  check('전제: 행에 updated_at 이 없어 currentRecord().updatedAt 이 빈 값', E.B.currentRecord({ status: 'draft' }).updatedAt === '');
  const beforeSnapshot = JSON.stringify(rowById(env.env, 'a-doc-1'));
  editDoc(E, 'R6 버전누락 편집');
  await E.B.doSave();
  check('버전 누락 일반 저장: jsa_documents UPDATE·INSERT dispatch 0 · mutation 0 · DB 무변경',
    logsOf(env.env, 'update').length === 0 && logsOf(env.env, 'insert').length === 0 && env.env.mutations.length === 0 &&
    JSON.stringify(rowById(env.env, 'a-doc-1')) === beforeSnapshot,
    JSON.stringify({ ops: env.env.log.map((x) => x.op) }));
  const hintHtml = String(E.el('svHint').innerHTML || E.el('svHint').textContent || '');
  check('버전 누락 안내(원본 버전 정보 확인 불가·새로고침) · 편집 내용 보존 · dirty 유지 · 성공 표시 0',
    /원본 버전 정보를 확인하지 못했습니다/.test(hintHtml) && /새로고침/.test(hintHtml) &&
    E.B.state.doc.meta.taskName === 'R6 버전누락 편집' && E.B.state.dirty === true &&
    E.toasts.some((t) => /원본 버전 정보를 확인하지 못해/.test(t)) && !E.toasts.some((t) => /저장했습니다/.test(t)));
  /* 직접 saveDoc 도 fail-closed */
  let err = null;
  const rec = E.B.currentRecord({ status: 'draft' });
  rec.saveKey = 'sv_r6_no_ver';
  try { await E.B.saveDoc(rec, 'update'); } catch (e) { err = e; }
  check('직접 saveDoc(update)도 missing_version stale_conflict · 추가 dispatch 0',
    !!err && err.kind === 'stale_conflict' && err.reason === 'missing_version' &&
    logsOf(env.env, 'update').length === 0 && env.env.mutations.length === 0);
}

/* ====================================================================== R6-H */
section('R6-H. (양성) 새 개정판 · 새 사본 저장 그대로 동작 — 원본 불변 · 새 행 INSERT');
{
  /* 새 개정판(Rev+1) */
  {
    const { E, env } = await setupOpened(baseRow());
    const origSnapshot = JSON.stringify(rowById(env.env, 'a-doc-1'));
    editDoc(E, 'R6 새 개정판 작업');
    E.B.state.saveMode = 'revision';
    E.el('fRev').value = '2';
    E.el('chkReviewed').checked = false;
    await E.B.doSave();
    const ins = logsOf(env.env, 'insert');
    const origAfter = rowById(env.env, 'a-doc-1');
    const created = env.env.rows.find((r) => r.id !== 'a-doc-1');
    check('새 개정판: 새 행 INSERT 1건(Rev 2·원본 참조) · 원본 행 무변경(updated_at·내용)',
      env.env.rows.length === 2 && ins.length === 1 && JSON.stringify(origAfter) === origSnapshot &&
      !!created && created.revision_no === 2 && created.source_doc_id === 'a-doc-1' && created.doc_no === 'R6-A-001' &&
      created.job_title === 'R6 새 개정판 작업',
      created && JSON.stringify({ rev: created.revision_no, src: created.source_doc_id, at: created.updated_at }));
    check('새 개정판 성공: state.current = 새 행 · updatedAt = 새 행의 updated_at · 성공 토스트',
      !!E.B.state.current && E.B.state.current.id === created.id && E.B.state.current.updatedAt === created.updated_at &&
      E.toasts.some((t) => /저장했습니다/.test(t)));
  }
  /* 새 사본(새 문서) */
  {
    const { E, env } = await setupOpened(baseRow());
    const origSnapshot = JSON.stringify(rowById(env.env, 'a-doc-1'));
    editDoc(E, 'R6 새 사본 작업');
    E.B.state.saveMode = 'copy';
    E.el('fRev').value = '0';
    await E.B.doSave();
    const created = env.env.rows.find((r) => r.id !== 'a-doc-1');
    check('새 사본(copy): 새 Doc No.·Rev 0·원본 참조 INSERT 1건 · 원본 행 무변경',
      env.env.rows.length === 2 && JSON.stringify(rowById(env.env, 'a-doc-1')) === origSnapshot &&
      !!created && created.doc_no !== 'R6-A-001' && created.revision_no === 0 && created.source_doc_id === 'a-doc-1' &&
      created.job_title === 'R6 새 사본 작업',
      created && JSON.stringify({ docNo: created.doc_no, rev: created.revision_no }));
    check('새 사본 성공: state.current = 새 행 · 성공 토스트',
      !!E.B.state.current && E.B.state.current.id === created.id && E.toasts.some((t) => /저장했습니다/.test(t)));
  }
}

/* ====================================================================== R7-0 */
section('R7-0. 원본 소스 정적 확인 — 승인 썸네일 복구 검증·CAS append·media_conflict fail-closed');
{
  check('복구 분기: 내용 지문 일치 시 mergeApprovedMedia(curRow.media_refs, addedMedia) 로 승인 ref 정확 일치 검증',
    /if \(saveFingerprintOf\(retryRow\) === saveFingerprintOf\(curRow\)\) \{[\s\S]{0,1400}verifiedMedia = mergeApprovedMedia\(curRow\.media_refs, addedMedia\)/.test(JSA_RAW));
  check('새 승인 ref 가 있으면 상관 입증된 현재 버전 updated_at CAS(updateOwnedRow(rec.id, rec, curAt)) 로 append',
    /verifiedMedia\.length === curMediaLen[\s\S]{0,500}res = await updateOwnedRow\(rec\.id, rec, curAt\)/.test(JSA_RAW));
  check('mergeApprovedMedia 검증 실패는 kind media_conflict 로 태그 · 복구 분기는 stale_conflict/media_conflict 로 중단',
    /e\.kind = 'media_conflict'/.test(JSA_RAW) && /e\.reason = 'media_conflict'/.test(JSA_RAW) && /throw mediaConflictError\(\)/.test(JSA_RAW));
  check('doSave: media_conflict 를 성공/일반 충돌과 구분한 안내 문구 표시',
    /e\.reason === 'media_conflict'/.test(JSA_RAW) && /참고 사진이 이미 저장된 사진과 충돌합니다/.test(JSA_RAW) &&
    /추가하려는 참고 사진이 이미 저장된 사진과 충돌하여 저장하지 않았습니다/.test(JSA_RAW));
}

/* ====================================================================== R7-A */
section('R7-A. (a) 응답 유실 후 동일 승인 media_refs 재시도 — 중복 없이 1건 유지 · 추가 쓰기 0');
{
  const K = 'sv_r7_media_same';
  const { E, env } = await setupOpened(baseRow());
  const rec1 = E.B.currentRecord({ status: 'draft' });
  rec1.saveKey = K;
  rec1.meta.taskName = 'R7 동일 썸네일 재시도';
  rec1.mediaIntent = 'approved';
  rec1.approvedMedia = [thumb(K + ':thumb:0', 'AAAA')];
  rec1.mediaDocEpoch = E.B.state.docEpoch;
  env.env.loseNextUpdateResponse = true;
  let err1 = null;
  try { await E.B.saveDoc(rec1, 'update'); } catch (e) { err1 = e; }
  const row1 = rowById(env.env, 'a-doc-1');
  const at1 = row1.updated_at;
  check('전제: 1차 승인 썸네일 UPDATE 커밋 후 응답 유실 — 행 media 1건·updated_at 변경·상관 지문 유효',
    !!err1 && row1.media_refs.length === 1 && row1.media_refs[0].refId === K + ':thumb:0' && at1 !== T0 && sigOk(E, row1),
    JSON.stringify({ err: err1 && err1.kind, refs: row1.media_refs.map((m) => m.refId), at: at1 }));
  const row1Snapshot = JSON.stringify(row1);
  const mutsBefore = env.env.mutations.length;
  const upsBefore = logsOf(env.env, 'update').length;
  const rec2 = E.B.currentRecord({ status: 'draft' });
  rec2.saveKey = K;
  rec2.meta.taskName = 'R7 동일 썸네일 재시도';
  rec2.mediaIntent = 'approved';
  rec2.approvedMedia = [thumb(K + ':thumb:0', 'AAAA')];
  rec2.mediaDocEpoch = E.B.state.docEpoch;
  let err2 = null, saved2 = null;
  try { saved2 = await E.B.saveDoc(rec2, 'update'); } catch (e) { err2 = e; }
  const row2 = rowById(env.env, 'a-doc-1');
  check('동일 승인 media_refs 재시도: 오류 없이 성공 복구 · 행 사진은 중복 없이 정확히 1건 그대로',
    !err2 && !!saved2 && row2.media_refs.length === 1 && row2.media_refs[0].refId === K + ':thumb:0' &&
    saved2.media.length === 1 && saved2.updatedAt === at1,
    JSON.stringify({ err: err2 && (err2.kind + ':' + err2.message), refs: row2.media_refs.map((m) => m.refId), saved: saved2 && saved2.media.length }));
  check('추가 쓰기 0: 재시도에서 UPDATE·INSERT mutation 0 · 행 스냅샷 무변경',
    env.env.mutations.length === mutsBefore && logsOf(env.env, 'update').length === upsBefore && JSON.stringify(row2) === row1Snapshot,
    JSON.stringify({ muts: env.env.mutations.length - mutsBefore, ups: logsOf(env.env, 'update').length - upsBefore }));
  check('캐시 반영 1건(사진 1장) · 성공 응답의 updatedAt = 현재 행 버전',
    cacheOf(E).some((d) => d.id === 'a-doc-1' && d.updatedAt === at1 && Array.isArray(d.media) && d.media.length === 1) &&
    saved2.updatedAt === row2.updated_at);
}

/* ====================================================================== R7-B */
section('R7-B. (b) 응답 유실 후 동일 텍스트 + 새 썸네일 추가 재시도 — mediaCount 1 실제 저장(CAS append)');
{
  const K = 'sv_r7_media_add';
  const { E, env } = await setupOpened(baseRow());
  editDoc(E, 'R7 텍스트 편집 후 썸네일 추가', 'R7 텍스트 편집 단계');
  const rec1 = E.B.currentRecord({ status: 'draft' });
  rec1.saveKey = K;
  rec1.mediaIntent = 'preserve';
  rec1.approvedMedia = [];
  rec1.mediaDocEpoch = E.B.state.docEpoch;
  env.env.loseNextUpdateResponse = true;
  let err1 = null;
  try { await E.B.saveDoc(rec1, 'update'); } catch (e) { err1 = e; }
  const row1 = rowById(env.env, 'a-doc-1');
  const at1 = row1.updated_at;
  check('전제: 1차 UPDATE(새 사진 없음) 커밋 후 응답 유실 — 행 media 0·updated_at 변경·상관 지문 유효',
    !!err1 && err1.kind === 'save_failed' && row1.media_refs.length === 0 && at1 !== T0 && sigOk(E, row1) && row1.job_title === 'R7 텍스트 편집 후 썸네일 추가',
    JSON.stringify({ err: err1 && err1.kind, media: row1.media_refs.length, at: at1 }));
  const mutsBefore = env.env.mutations.length;
  const rec2 = E.B.currentRecord({ status: 'draft' });
  check('전제: 재시도 레코드의 텍스트는 1차와 동일 · updatedAt 은 아직 옛 버전 T0',
    rec2.meta.taskName === 'R7 텍스트 편집 후 썸네일 추가' && rec2.updatedAt === T0);
  rec2.saveKey = K;
  rec2.mediaIntent = 'approved';
  rec2.approvedMedia = [thumb(K + ':thumb:0', 'BBBB')];
  rec2.mediaDocEpoch = E.B.state.docEpoch;
  let err2 = null, saved2 = null;
  try { saved2 = await E.B.saveDoc(rec2, 'update'); } catch (e) { err2 = e; }
  const row2 = rowById(env.env, 'a-doc-1');
  check('동일 텍스트 + 새 썸네일 재시도: 오류 없이 성공 · mediaCount 1 실제 저장(Draft 구본 c153fb3 에서는 0)',
    !err2 && !!saved2 && saved2.media.length === 1 && saved2.media[0].refId === K + ':thumb:0' &&
    row2.media_refs.length === 1 && row2.media_refs[0].refId === K + ':thumb:0' &&
    row2.media_refs[0].thumb === 'data:image/jpeg;base64,BBBB',
    JSON.stringify({ err: err2 && (err2.kind + ':' + err2.message), savedMedia: saved2 && saved2.media.length, rowMedia: row2.media_refs.map((m) => m.refId) }));
  const upd = logsOf(env.env, 'update');
  check('상관 입증된 현재 버전(at1) updated_at CAS append UPDATE 1회 · 새 updated_at · 텍스트 보존',
    env.env.mutations.length === mutsBefore + 1 && upd.length === 2 && hasEq(upd[1], 'id', 'a-doc-1') && hasEq(upd[1], 'user_id', UID_A) && hasEq(upd[1], 'updated_at', at1) &&
    row2.updated_at !== at1 && saved2.updatedAt === row2.updated_at && row2.job_title === 'R7 텍스트 편집 후 썸네일 추가',
    JSON.stringify(upd.map((u) => u.eqs)));
  check('법정 기록 10키·이력 보존 · 캐시 1건(사진 1장) · 성공 응답',
    !!row2.workflow.compliance && Object.keys(COMPLIANCE_V1).every((k) => row2.workflow.compliance[k] === COMPLIANCE_V1[k]) && Array.isArray(row2.workflow.history) && row2.workflow.history.length === 1 &&
    cacheOf(E).some((d) => d.id === 'a-doc-1' && d.updatedAt === row2.updated_at && Array.isArray(d.media) && d.media.length === 1 && d.media[0].refId === K + ':thumb:0'));
}

/* ====================================================================== R7-B2 */
section('R7-B2. 텍스트 추가 편집 + 새 썸네일 재시도(지문 불일치 경로) — 현재 버전 CAS append 유지');
{
  const K = 'sv_r7_media_add_text';
  const { E, env } = await setupOpened(baseRow());
  editDoc(E, 'R7 1차 텍스트', 'R7 1차 단계');
  const rec1 = E.B.currentRecord({ status: 'draft' });
  rec1.saveKey = K;
  rec1.mediaIntent = 'preserve';
  rec1.approvedMedia = [];
  rec1.mediaDocEpoch = E.B.state.docEpoch;
  env.env.loseNextUpdateResponse = true;
  let err1 = null;
  try { await E.B.saveDoc(rec1, 'update'); } catch (e) { err1 = e; }
  const row1 = rowById(env.env, 'a-doc-1');
  const at1 = row1.updated_at;
  editDoc(E, 'R7 2차 텍스트 + 썸네일', 'R7 2차 단계');
  const rec2 = E.B.currentRecord({ status: 'draft' });
  rec2.saveKey = K;
  rec2.mediaIntent = 'approved';
  rec2.approvedMedia = [thumb(K + ':thumb:0', 'CCCC')];
  rec2.mediaDocEpoch = E.B.state.docEpoch;
  let err2 = null, saved2 = null;
  try { saved2 = await E.B.saveDoc(rec2, 'update'); } catch (e) { err2 = e; }
  const row2 = rowById(env.env, 'a-doc-1');
  const upd = logsOf(env.env, 'update');
  check('1차 유실 후 2차 텍스트+썸네일: 현재 버전(at1) CAS UPDATE 로 텍스트·사진 모두 반영 · mediaCount 1',
    !!err1 && !err2 && !!saved2 && row2.job_title === 'R7 2차 텍스트 + 썸네일' && row2.media_refs.length === 1 && row2.media_refs[0].refId === K + ':thumb:0' &&
    saved2.media.length === 1 &&
    upd.length === 2 && hasEq(upd[1], 'updated_at', at1) && row2.updated_at !== at1,
    JSON.stringify({ err: err2 && (err2.kind + ':' + err2.message), media: row2.media_refs.length, eqs: upd.map((u) => u.eqs) }));
}

/* ====================================================================== R7-C */
section('R7-C. (c) 충돌하는 중복 ref 재시도 — fail-closed(media_conflict) · 보호 데이터/캐시 무변경');
{
  const K = 'sv_r7_media_conflict';
  const { E, env } = await setupOpened(baseRow());
  const rec1 = E.B.currentRecord({ status: 'draft' });
  rec1.saveKey = K;
  rec1.mediaIntent = 'approved';
  rec1.approvedMedia = [thumb(K + ':thumb:0', 'AAAA')];
  rec1.mediaDocEpoch = E.B.state.docEpoch;
  env.env.loseNextUpdateResponse = true;
  let err1 = null;
  try { await E.B.saveDoc(rec1, 'update'); } catch (e) { err1 = e; }
  const row1 = rowById(env.env, 'a-doc-1');
  check('전제: 1차 썸네일(A) 저장 후 응답 유실 — 행 사진 1건(A)·상관 지문 유효',
    !!err1 && row1.media_refs.length === 1 && row1.media_refs[0].thumb === 'data:image/jpeg;base64,AAAA' && sigOk(E, row1));
  const protectedSnap = JSON.stringify(row1);
  const mutsBefore = env.env.mutations.length;
  const cacheBefore = JSON.stringify(cacheOf(E));
  const rec2 = E.B.currentRecord({ status: 'draft' });
  rec2.saveKey = K;
  rec2.mediaIntent = 'approved';
  rec2.approvedMedia = [thumb(K + ':thumb:0', 'ZZZZ')];   /* 같은 refId · 다른 내용 = 충돌 중복 ref */
  rec2.mediaDocEpoch = E.B.state.docEpoch;
  let err2 = null, saved2 = null;
  try { saved2 = await E.B.saveDoc(rec2, 'update'); } catch (e) { err2 = e; }
  check('충돌 중복 ref 재시도: stale_conflict/media_conflict 로 중단 · 성공 반환 0',
    !!err2 && err2.kind === 'stale_conflict' && err2.reason === 'media_conflict' && saved2 === null,
    JSON.stringify({ err: err2 && (err2.kind + ':' + err2.reason + ':' + err2.message), saved: !!saved2 }));
  const rowAfter = rowById(env.env, 'a-doc-1');
  check('보호 데이터 무변경(기존 사진 A 그대로·updated_at·내용) · 추가 mutation 0 · 새 ref 미기록',
    JSON.stringify(rowAfter) === protectedSnap && env.env.mutations.length === mutsBefore &&
    !rowAfter.media_refs.some((m) => m.thumb === 'data:image/jpeg;base64,ZZZZ'),
    JSON.stringify({ muts: env.env.mutations.length - mutsBefore, refs: rowAfter.media_refs.map((m) => m.thumb) }));
  check('캐시 무변경(성공 처리 0)', JSON.stringify(cacheOf(E)) === cacheBefore);
}

console.log('\n============================================================');
console.log(` CLAUDE-QA-01 R6+R7 일반 저장 충돌 방지·썸네일 복구 회귀: ${passed} / ${passed + failed} PASS, 실패 ${failed}`);
console.log('============================================================');
if (failures.length) { console.log('\n실패 목록:'); failures.forEach((f) => console.log(' - ' + f)); }
process.exit(failed ? 1 : 0);
