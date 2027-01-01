/**
 * Issue #34 HSE-JSA-ACCOUNT-ISOLATION-P0 — 계정 간 로컬 캐시·상태 격리 독립 모의 검증 (Node vm, 오프라인)
 *
 *   node tests/jsa-account-isolation-p0.mjs
 *
 * js/jsa.js · js/auth.js 를 실제 소스 그대로 vm 에서 실행하고 DOM·localStorage·Supabase 만 가짜로 둔다.
 * 외부 네트워크·실제 DB·실제 AI·운영 데이터 0.
 *
 * 필수 시나리오: A → 로그아웃 → B, B → A, guest ↔ member, 느린 A 비동기 응답/추가 편집·저장·PDF/Excel 출력,
 * 재로그인/새 탭(공용기기), 구 공용 캐시(hse.jsa.cache.v1) 무귀속·무삭제, 정상/오류·오프라인, pending/suspended.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const JSA_RAW = fs.readFileSync(path.join(ROOT, 'js/jsa.js'), 'utf8');
const AUTH_RAW = fs.readFileSync(path.join(ROOT, 'js/auth.js'), 'utf8');

const BRIDGE = `
  window.__acct = {
    state: state, loadDocs: loadDocs, fetchRemote: fetchRemote, saveDoc: saveDoc, deleteRec: deleteRec,
    doSave: doSave, refreshSession: refreshSession, resetAccountState: resetAccountState,
    onAccountChange: onAccountChange, syncAccountFromAuth: syncAccountFromAuth,
    readOwnerCache: readOwnerCache, writeOwnerCache: writeOwnerCache, readGuestDocs: readGuestDocs, currentUid: currentUid,
    accountToken: accountToken, accountStillValid: accountStillValid, accountChangedError: accountChangedError,
    exportPdf: exportPdf, makeXlsx: makeXlsx, exportRecPdf: exportRecPdf, exportRecXlsx: exportRecXlsx,
    analyze: analyze, fillForm: fillForm, readForm: readForm, currentRecord: currentRecord, renderPhotos: renderPhotos,
    bindAccountSyncListeners: bindAccountSyncListeners,
    inTransition: inTransition, transitionGate: transitionGate, ensureDocsLoaded: ensureDocsLoaded,
    classifySessionResult: classifySessionResult, decideTransition: decideTransition, expectationOf: expectationOf,
    getAuthState: function () { return state.authState; }, getSessionSeq: function () { return sessionSeq; },
    recoverSavedByKey: recoverSavedByKey, openRecord: openRecord, renderHistory: renderHistory, renderSimilar: renderSimilar,
    saveFingerprintOf: saveFingerprintOf, verifySaveAttemptSig: verifySaveAttemptSig, stampSaveAttemptSig: stampSaveAttemptSig,
    setSession: function (s) { session = s; }, getSession: function () { return session; },
    setSb: function (c) { sb = c; }, forceNoClient: function () { sb = null; sbLoading = Promise.resolve(null); },
    getDbError: function () { return dbError; }, clearDbError: function () { dbError = null; },
    LS_DOCS: LS_DOCS, LS_CACHE_LEGACY: LS_CACHE_LEGACY, LS_CACHE_PREFIX: LS_CACHE_PREFIX,
    resetSessionSeq: function () { sessionSeq = 0; }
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

function mkEl(id) {
  const classes = new Set();
  const el = {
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
    focus() {}, blur() {}, select() {}, insertAdjacentHTML() {}, scrollIntoView() {}, click() { this.__clicked = (this.__clicked || 0) + 1; },
    getContext() { return null; }, getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0 }; },
    closest() { return null; }
  };
  return el;
}

function makeLocalStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    _map: map,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
    keys() { return Array.from(map.keys()); },
    snapshot() { return Object.fromEntries(map.entries()); }
  };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function tick(ms = 0) { return new Promise((r) => setTimeout(r, ms)); }

/* ---- 가짜 Supabase: 세션(현재 계정) + jsa_documents 테이블 ---- */
function makeSupabase() {
  const env = {
    serverSession: null,
    rows: [],
    seq: 0,
    selectGates: [],      // 각 select 요청이 await 할 gate (FIFO)
    insertGates: [],
    updateGates: [],
    deleteGates: [],
    forceSelectError: null,
    forceInsertError: null, /* { message, code } — insert 응답 오류 강제(23505 등) */
    craftInsert: null,      /* function(row) → 응답 row 변조(소유자 누락·불일치 응답 모의) */
    craftUpdate: null,      /* function(row) → 응답 row 변조 */
    rlsMode: 'own',       // 'own' = 자기 행만, 'all' = RLS 누수 가정(다른 계정 행도 반환)
    calls: []
  };
  function uidOfServer() { return env.serverSession && env.serverSession.user ? String(env.serverSession.user.id) : ''; }
  function matchContains(row, col, obj) {
    let v = row[col];
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { return false; } }
    const target = obj && obj.save && obj.save.key;
    if (!target) return true;
    return !!(v && v.save && v.save.key === target);
  }
  function project(row, single) {
    const out = Object.assign({}, row);
    return out;
  }
  function makeBuilder(table) {
    const st = { op: 'select', payload: null, id: null, contains: null, single: false };
    const api = {
      select() { return api; },
      order() { return api; },
      limit() { return api; },
      eq(col, val) { if (col === 'id') st.id = val; return api; },
      contains(col, obj) { st.contains = { col, obj }; return api; },
      insert(row) { st.op = 'insert'; st.payload = row; return api; },
      update(row) { st.op = 'update'; st.payload = row; return api; },
      delete() { st.op = 'delete'; return api; },
      single() { st.single = true; return api; },
      then(resolve, reject) { return run(st).then(resolve, reject); }
    };
    return api;
  }
  async function run(st) {
    const op = st.op;
    env.calls.push(op);
    /* 실제 HTTP 요청처럼 요청을 시작한 시점의 세션(토큰 계정)을 그대로 쓴다 — 응답 대기 중 로그인 계정이 바뀌어도 서버는 요청 시점 계정으로 기록 */
    const reqUid = uidOfServer();
    if (op === 'select') {
      const gate = env.selectGates.shift();
      if (gate) await gate;
      if (env.forceSelectError) return { data: null, error: { message: env.forceSelectError } };
      let rows = env.rows.slice();
      if (env.rlsMode === 'own') rows = rows.filter((r) => r.user_id === reqUid);
      if (st.contains) rows = rows.filter((r) => matchContains(r, st.contains.col, st.contains.obj));
      const data = rows.map((r) => project(r));
      return { data, error: null };
    }
    if (op === 'insert') {
      const gate = env.insertGates.shift();
      if (gate) await gate;
      if (env.forceInsertError) return { data: null, error: env.forceInsertError };
      let row = Object.assign({}, st.payload, {
        id: 'srv-' + (++env.seq), user_id: reqUid,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString()
      });
      env.rows.push(row);
      let out = row;
      if (typeof env.craftInsert === 'function') out = env.craftInsert(Object.assign({}, row)) || row;
      return { data: project(out), error: null };
    }
    if (op === 'update') {
      const gate = env.updateGates.shift();
      if (gate) await gate;
      const idx = env.rows.findIndex((r) => r.id === st.id);
      if (idx < 0) return { data: null, error: { message: 'not found', code: 'PGRST116' } };
      env.rows[idx] = Object.assign({}, env.rows[idx], st.payload, { updated_at: new Date().toISOString() });
      let out = env.rows[idx];
      if (typeof env.craftUpdate === 'function') out = env.craftUpdate(Object.assign({}, out)) || out;
      return { data: project(out), error: null };
    }
    if (op === 'delete') {
      const gate = env.deleteGates.shift();
      if (gate) await gate;
      const before = env.rows.length;
      env.rows = env.rows.filter((r) => r.id !== st.id);
      return { data: null, error: before === env.rows.length ? null : null };
    }
    return { data: null, error: { message: 'unknown op' } };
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
  const created = [];
  const document = {
    readyState: 'loading',
    getElementById(id) { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener(n, fn) { (docListeners[n] = docListeners[n] || []).push(fn); },
    removeEventListener() {},
    createElement(tag) { const e = mkEl('_new_' + tag); e.tagName = tag.toUpperCase(); created.push(e); return e; },
    dispatchEvent(ev) { (docListeners[ev.type] || []).forEach((fn) => fn(ev)); return true; },
    body: mkEl('body'), head: mkEl('head'), documentElement: mkEl('html'),
    baseURI: 'https://hse.example/jsa.html'
  };
  const toasts = [];
  /* 내부 toast() 는 #toast.textContent 에 씁니다 — 그 기록을 잡아 확인한다 */
  {
    const te = document.getElementById('toast');
    let tval = '';
    Object.defineProperty(te, 'textContent', {
      get() { return tval; },
      set(v) { tval = String(v == null ? '' : v); if (tval) toasts.push({ msg: tval, kind: '' }); }
    });
  }
  const fetchImpl = options.fetch || (async () => ({ status: 500, ok: false, headers: { get() { return ''; } }, json: async () => ({}), text: async () => '{}' }));
  const window = {
    location: { search: options.search || '?test=1', href: 'https://hse.example/jsa.html', hash: '' },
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
  // toasts are logged by spying on JSA.toast after load
  vm.runInContext(JSA_SRC, sandbox, { filename: 'jsa.js' });
  const JSA = window.JSA;
  const B = window.__acct;
  return { window, document, localStorage, JSA, B, sb: { env: sbEnv, client }, el: (id) => document.getElementById(id), toasts, created, winListeners, sandbox };
}

function sessionObj(uid, email) {
  return uid ? { access_token: 'tok-' + uid, user: { id: uid, email: email || (uid + '@example.test'), user_metadata: {} } } : null;
}
function serverRow(uid, id, docNo, title, extra) {
  return Object.assign({
    id, user_id: uid, doc_no: docNo, revision_no: 0, job_title: title, status: 'draft',
    detail_level: 'simple', flow_steps: ['1. 준비'], items: [{ phase: '1. 작업전', task: title + ' 단계', hazard: '추락', measure: '안전대' }],
    media_refs: [], workflow: {}, created_at: '2026-12-23T00:00:00.000Z', updated_at: '2026-12-23T00:00:00.000Z',
    doc_date: null, site_name: null, process_name: null, job_summary: null, department: null, manager_name: null,
    participants: null, equipment: null, permit_type: null, ppe: null, tools: null, notes: null, source_doc_id: null
  }, extra || {});
}
function cacheRec(uid, id, docNo, title) {
  return {
    id, origin: 'remote', ownerId: uid, meta: { docNo, rev: '0', taskName: title },
    flow: ['1. 준비'], items: [{ phase: '1. 작업전', task: title + ' 단계', hazard: '추락', measure: '안전대' }],
    media: [{ name: uid + '-cache-photo.jpg', thumb: 'data:image/jpeg;base64,' + Buffer.from(uid).toString('base64') }],
    workflow: {}, detailLevel: 'simple', status: 'draft', createdAt: '2026-12-23T00:00:00.000Z', updatedAt: '2026-12-23T00:00:00.000Z'
  };
}
function makeApplyResult(title) {
  return {
    flow: ['1. 준비', '2. 작업'],
    phases: [{ phase: '1. 작업전', rows: [{ task: title, hazard: '추락', measure: '안전대 착용', evidence: '입력정보 기반' }] }],
    observed: [], needCheck: [], limitations: []
  };
}

console.log('\n============================================================');
console.log(' Issue #34 HSE-JSA-ACCOUNT-ISOLATION-P0 — 계정 간 캐시·상태 격리 검증');
console.log('============================================================');

const UID_A = '11111111-1111-4111-8111-111111111111';
const UID_B = '22222222-2222-4222-8222-222222222222';

/* ------------------------------------------------------------------ 1 */
section('1. 구 공용 캐시(hse.jsa.cache.v1) + B 원격 — Lily #36 재현 시나리오');
{
  const legacy = JSON.stringify([cacheRec(UID_A, 'A-doc', 'HSE-JSA-2026-001', 'A 비밀 작업')]);
  const ls = makeLocalStorage({ 'hse.jsa.cache.v1': legacy });
  const sb = makeSupabase();
  sb.env.rows.push(serverRow(UID_B, 'B-doc', 'HSE-JSA-2026-002', 'B 작업'));
  const E = makeEnv({ localStorage: ls, supabase: sb });
  sb.env.serverSession = sessionObj(UID_B);
  await E.B.refreshSession();
  const docs = await E.B.loadDocs();
  check('B 계정 목록에 A 공용 캐시 문서가 섞이지 않는다', docs.map((d) => d.id).join(',') === 'B-doc', docs.map((d) => d.id).join(','));
  check('B 계정 캐시에 A 문서가 귀속되지 않는다', E.B.readOwnerCache(UID_B).length === 0, 'B cache=' + E.B.readOwnerCache(UID_B).length);
  check('구 공용 캐시(hse.jsa.cache.v1)가 삭제·변경되지 않았다', ls.getItem('hse.jsa.cache.v1') === legacy);
  check('신규 계정 캐시는 계정별 키(v2.<uid>)를 쓴다', ls.keys().includes('hse.jsa.cache.v2.' + UID_B) || E.B.readOwnerCache(UID_B).length === 0);
}

/* ------------------------------------------------------------------ 2 */
section('2. A → 로그아웃 → B, B → A (owner 스코프·원격 user_id 방어 필터)');
{
  const ls = makeLocalStorage();
  const sb = makeSupabase();
  sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-010', 'A 원격 작업'));
  sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-011', 'B 원격 작업'));
  const E = makeEnv({ localStorage: ls, supabase: sb });

  // A 로그인 + A의 문서 1건을 저장(캐시에 기록됨)
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.el('fTaskName').value = 'A 저장 문서';
  E.el('fDocNo').value = 'HSE-JSA-2026-012';
  E.el('fRev').value = '0';
  E.el('svDocNo').value = 'HSE-JSA-2026-012';
  E.el('svRev').textContent = '0';
  E.JSA.debugApplyResult(makeApplyResult('A 저장 문서'), { model: 'mock' }, 'simple');
  await E.B.doSave();
  const aCache = E.B.readOwnerCache(UID_A);
  check('A 저장 후 계정별 캐시(v2.A)에 1건', aCache.length === 1 && aCache[0].ownerId === UID_A, 'len=' + aCache.length);
  check('A 저장은 v2.B 캐시를 만들지 않는다', E.B.readOwnerCache(UID_B).length === 0);
  check('A 저장은 구 공용 캐시 v1 을 만들지 않는다', ls.getItem('hse.jsa.cache.v1') === null);

  // A 화면 상태에 문서·사진이 있는 상태에서 로그아웃
  E.B.state.photos = [{ uid: 'pA', name: 'A-비밀사진.jpg', dataUrl: 'data:image/jpeg;base64,AAAA', w: 10, h: 10, sizeKB: 1, regions: [] }];
  E.el('previewInner').innerHTML = '<p>A 비밀 미리보기</p>';
  E.B.renderPhotos();
  check('로그아웃 전 A 사진이 화면에 있다', E.el('photoList').innerHTML.includes('A-비밀사진.jpg'));
  sb.env.serverSession = null;
  E.JSA.resetAccountView('logout');
  check('로그아웃 즉시 A 문서·사진·미리보기가 비워진다',
    E.B.state.doc === null && E.B.state.photos.length === 0 && E.B.state.docs.length === 0 && E.el('previewInner').innerHTML === '');
  check('로그아웃 즉시 A 사진 DOM 이 비워진다', E.el('photoList').innerHTML === '');
  check('로그아웃해도 A의 계정별 캐시(v2.A)는 보존된다(삭제 금지·다른 계정 비노출)', E.B.readOwnerCache(UID_A).length === 1);

  // B 로그인
  sb.env.serverSession = sessionObj(UID_B);
  await E.B.refreshSession();
  const bDocs = await E.B.loadDocs();
  check('B 로그인 후 목록은 B 문서만', bDocs.every((d) => d.id !== 'A-remote' && d.id !== aCache[0].id) && bDocs.some((d) => d.id === 'B-remote'), bDocs.map((d) => d.id).join(','));
  check('B 화면 상태에 A 문서·사진이 없다', E.B.state.current === null && E.B.state.doc === null && E.B.state.photos.length === 0);
  // RLS 누수 가정: 서버가 다른 계정 행까지 반환해도 클라이언트가 user_id 로 걸러낸다
  sb.env.rlsMode = 'all';
  const bLeakDocs = await E.B.loadDocs();
  check('원격 응답에 다른 계정(user_id=A) 행이 섞여도 B 목록에 들어오지 않는다', bLeakDocs.every((d) => d.id !== 'A-remote'), bLeakDocs.map((d) => d.id).join(','));
  sb.env.rlsMode = 'own';

  // B → A 재로그인
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  const aDocs = await E.B.loadDocs();
  check('A 재로그인 시 A 문서만 보이고 B 문서는 없다', aDocs.some((d) => d.id === 'A-remote') && aDocs.some((d) => d.id === aCache[0].id) && aDocs.every((d) => d.id !== 'B-remote'), aDocs.map((d) => d.id).join(','));
  check('A 재로그인 시 A 저장분(캐시)이 그대로 복원된다', E.B.readOwnerCache(UID_A).length === 1 && aDocs.some((d) => d.id === aCache[0].id));
}

/* ------------------------------------------------------------------ 3 */
section('3. guest ↔ member 분리 (게스트 저장소 hse.jsa.docs.v1)');
{
  const ls = makeLocalStorage();
  const guestDoc = { id: 'loc-g1', origin: 'local', meta: { docNo: 'HSE-JSA-2026-090', rev: '0', taskName: '게스트 작업' }, flow: [], items: [], media: [], workflow: {}, status: 'draft', createdAt: '2026-12-23T00:00:00.000Z', updatedAt: '2026-12-23T00:00:00.000Z' };
  ls.setItem('hse.jsa.docs.v1', JSON.stringify([guestDoc]));
  const sb = makeSupabase();
  sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-091', 'A 원격 작업'));
  const E = makeEnv({ localStorage: ls, supabase: sb });
  sb.env.serverSession = null;
  await E.B.refreshSession();
  const gDocs = await E.B.loadDocs();
  check('게스트 목록은 게스트 문서만', gDocs.map((d) => d.id).join(',') === 'loc-g1' && E.B.state.docsSync === 'guest', gDocs.map((d) => d.id).join(',') + '/' + E.B.state.docsSync);
  // 게스트가 원격을 조회하지 않는다
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  const aDocs = await E.B.loadDocs();
  check('A 로그인 후 게스트 문서가 섞이지 않는다', aDocs.every((d) => d.id !== 'loc-g1') && aDocs.some((d) => d.id === 'A-remote'), aDocs.map((d) => d.id).join(','));
  // A 저장분을 v1(게스트 저장소)에 쓰지 않는다
  E.el('fTaskName').value = 'A 로그인 저장';
  E.el('fDocNo').value = 'HSE-JSA-2026-092';
  E.el('fRev').value = '0';
  E.el('svDocNo').value = 'HSE-JSA-2026-092';
  E.JSA.debugApplyResult(makeApplyResult('A 로그인 저장'), { model: 'mock' }, 'simple');
  await E.B.doSave();
  const guestAfter = JSON.parse(ls.getItem('hse.jsa.docs.v1'));
  check('A 계정 저장은 게스트 저장소에 기록되지 않는다', guestAfter.length === 1 && guestAfter[0].id === 'loc-g1');
  // 다시 게스트
  sb.env.serverSession = null;
  await E.B.refreshSession();
  const gDocs2 = await E.B.loadDocs();
  check('로그아웃 후 게스트 목록에 A 문서가 없다', gDocs2.map((d) => d.id).join(',') === 'loc-g1', gDocs2.map((d) => d.id).join(','));
}

/* ------------------------------------------------------------------ 4 */
section('4. 느린 A 비동기 응답 — 목록 조회(late loadDocs)');
{
  const ls = makeLocalStorage();
  const sb = makeSupabase();
  sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-100', 'A 원격'));
  sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-101', 'B 원격'));
  const E = makeEnv({ localStorage: ls, supabase: sb });
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  const gateA = deferred();
  sb.env.selectGates.push(gateA.promise);   // A 의 다음 loadDocs 응답 지연
  const slowA = E.B.loadDocs();             // A 조회 시작(미완료)
  // 그 사이 B 로 전환
  sb.env.serverSession = sessionObj(UID_B);
  await E.B.refreshSession();               // 계정 변경 감지 → reset + epoch 증가
  const bDocs = await E.B.loadDocs();       // B 조회는 즉시 완료
  check('B 전환 직후 목록은 B 문서만', bDocs.map((d) => d.id).join(',') === 'B-remote', bDocs.map((d) => d.id).join(','));
  const epochAfterSwitch = E.B.state.accountEpoch;
  gateA.resolve();                          // A 응답이 뒤늦게 도착
  await slowA;
  check('뒤늦게 도착한 A 목록이 B 화면을 덮어쓰지 않는다', E.B.state.docs.map((d) => d.id).join(',') === 'B-remote' && E.B.state.accountEpoch === epochAfterSwitch, E.B.state.docs.map((d) => d.id).join(','));
}

/* ------------------------------------------------------------------ 5 */
section('5. 느린 A 저장(saveDoc/doSave) + 추가 편집 — 계정 전환 중 교차 저장 차단');
{
  const ls = makeLocalStorage();
  const sb = makeSupabase();
  sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-110', 'B 원격'));
  const E = makeEnv({ localStorage: ls, supabase: sb });
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  // A 화면에서 문서 편집
  E.el('fTaskName').value = 'A 비동기 저장 작업';
  E.el('fDocNo').value = 'HSE-JSA-2026-111';
  E.el('fRev').value = '0';
  E.el('svDocNo').value = 'HSE-JSA-2026-111';
  E.el('svRev').textContent = '0';
  E.el('svThumbs').checked = false;
  E.JSA.debugApplyResult(makeApplyResult('A 비동기 저장 작업'), { model: 'mock' }, 'simple');
  E.B.state.dirty = true; E.B.state.edited = true;
  const gateInsert = deferred();
  sb.env.insertGates.push(gateInsert.promise);
  const saving = E.B.doSave();              // A 저장 요청이 서버 응답을 기다리는 중
  await tick(5);
  // 그 사이 계정 전환 A → B (관리자가 로그아웃/다른 계정 로그인)
  sb.env.serverSession = sessionObj(UID_B);
  await E.B.refreshSession();
  await E.B.loadDocs();
  check('전환 직후 B 화면에는 A 편집 내용이 없다', E.B.state.doc === null && E.B.state.current === null && E.B.state.docs.map((d) => d.id).join(',') === 'B-remote');
  gateInsert.resolve();                    // A 저장 응답이 뒤늦게 성공
  await saving;
  const aRows = sb.env.rows.filter((r) => r.user_id === UID_A);
  check('서버에는 A 계정 행으로만 저장됐다(요청 시점 토큰의 계정)', aRows.length === 1 && aRows[0].job_title === 'A 비동기 저장 작업');
  check('A 저장 응답이 B 화면 state.current/doc 에 붙지 않는다', E.B.state.current === null && E.B.state.doc === null);
  check('B 계정 캐시(v2.B)에 A 문서가 들어가지 않는다', E.B.readOwnerCache(UID_B).every((d) => d.ownerId === UID_B && d.meta.taskName !== 'A 비동기 저장 작업'), 'B cache=' + E.B.readOwnerCache(UID_B).length);
  check('A 저장 응답은 A 캐시에도 늦게 교차 기록되지 않는다(전환 후 차단)', E.B.readOwnerCache(UID_A).length === 0, 'A cache=' + E.B.readOwnerCache(UID_A).length);
  check('B 목록은 여전히 B 문서만', E.B.state.docs.map((d) => d.id).join(',') === 'B-remote');
  check('저장 중단 안내가 표시된다', E.toasts.some((t) => t.msg.includes('저장을 중단')), E.toasts.map((t) => t.msg).join(' | '));
}

/* ------------------------------------------------------------------ 6 */
section('6. 느린 A 분석 응답 + 추가 편집 — 계정 전환 후 늦은 결과 무시');
{
  const ls = makeLocalStorage();
  const sb = makeSupabase();
  sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-120', 'B 원격'));
  const gateFetch = deferred();
  const fetchCalls = [];
  const fetchStub = (url, opts) => {
    fetchCalls.push({ url: String(url), opts });
    return gateFetch.promise;
  };
  const E = makeEnv({ localStorage: ls, supabase: sb, fetch: fetchStub });
  E.window.HSEBYOK = E.sandbox.HSEBYOK = {analysisAllowed:()=>true,state:()=>({blocked:false}),payload:()=>({})}; // explicit synthetic authenticated context for delayed-response test
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.el('fTaskName').value = 'A 느린 분석 작업';
  E.el('fDocNo').value = 'HSE-JSA-2026-121';
  E.el('fRev').value = '0';
  const analyzing = E.B.analyze({ confirmed: true, newNumber: false });
  await tick(5);
  check('분석 요청이 진행 중이다', E.B.state.analyzing === true && fetchCalls.length === 1);
  // 사용자가 응답 전 추가 편집함
  E.JSA.debugApplyResult(makeApplyResult('A 추가 편집'), { model: 'mock' }, 'simple');
  E.B.state.dirty = true; E.B.state.edited = true;
  // 계정 전환 A → B
  sb.env.serverSession = sessionObj(UID_B);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.toasts.length = 0;
  // A 분석 응답이 뒤늦게 도착
  gateFetch.resolve({ status: 200, ok: true, headers: { get() { return ''; } }, json: async () => ({ ok: true, result: makeApplyResult('A 늦은 AI 결과'), model: 'mock', detailLevel: 'simple', ms: 100 }) });
  await analyzing;
  check('늦은 A AI 결과가 B 화면에 붙지 않는다', E.B.state.doc === null && E.B.state.ai === null && !E.el('secResult').innerHTML.includes('A 늦은 AI 결과'));
  check('늦은 A 결과로 완료 토스트·상태가 뜨지 않는다', !E.toasts.some((t) => t.msg.includes('초안이 준비')), E.toasts.map((t) => t.msg).join(' | '));
  check('B 목록은 B 문서만 유지', E.B.state.docs.map((d) => d.id).join(',') === 'B-remote');
}

/* ------------------------------------------------------------------ 7 */
section('7. 느린 A PDF/Excel 출력 — 계정 전환 후 이전 계정 파일을 내보내지 않는다');
{
  const ls = makeLocalStorage();
  const sb = makeSupabase();
  const E = makeEnv({ localStorage: ls, supabase: sb, search: '?test=1' });
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.el('fTaskName').value = 'A 출력 작업';
  E.el('fDocNo').value = 'HSE-JSA-2026-130';
  E.el('fRev').value = '0';
  E.el('svDocNo').value = 'HSE-JSA-2026-130';
  E.JSA.debugApplyResult(makeApplyResult('A 출력 작업'), { model: 'mock' }, 'simple');
  E.el('chkReviewed').checked = true;

  const pdfGate = deferred();
  let pdfStarted = false;
  E.window.JSAPdf = {
    isSupported: () => true,
    pageCount: () => 1,
    buildAsync: () => { pdfStarted = true; return pdfGate.promise; }
  };
  E.sandbox.JSAPdf = E.window.JSAPdf;
  const pdfPromise = E.B.exportPdf(null);       // A 의 현재 문서 PDF 생성 시작(미완료)
  await tick(5);
  check('PDF 빌드가 실제로 시작되어 응답 대기 중이다', pdfStarted === true);
  // 계정 전환 A → B
  sb.env.serverSession = sessionObj(UID_B);
  await E.B.refreshSession();
  E.created.length = 0;
  pdfGate.resolve({ blob: new Blob([Buffer.from('A-PDF-SECRET')], { type: 'application/pdf' }), pages: 1 });
  await pdfPromise;
  check('늦은 A PDF 가 결과 패널에 표시되지 않는다', E.el('outPanel').classList.contains('hidden'));
  check('늦은 A PDF 가 다운로드·클릭되지 않는다', E.created.filter((e) => e.tagName === 'A' && e.__clicked).length === 0);
  check('늦은 A PDF 로 성공 토스트가 뜨지 않는다', !E.toasts.some((t) => t.msg.includes('PDF 준비 완료')), E.toasts.map((t) => t.msg).join(' | '));

  // Excel — 가짜 ExcelJS 로 buildWorkbook 지연
  let xlsxGate = deferred();
  let wbCount = 0;
  function fakeCell() { return {}; }
  function fakeWs() {
    const ws = {
      columns: [], headerFooter: {}, pageSetup: {},
      getRow() { return { height: 0 }; },
      mergeCells() {},
      getCell() { return fakeCell(); }
    };
    return ws;
  }
  E.window.ExcelJS = {
    Workbook: function () {
      wbCount++;
      const wb = {
        addWorksheet() { return fakeWs(); },
        xlsx: { writeBuffer: () => xlsxGate.promise }
      };
      return wb;
    }
  };
  // B 화면에서 새 문서 준비 후 Excel 시작 → 도중에 계정 전환
  sb.env.serverSession = sessionObj(UID_B);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.el('fTaskName').value = 'B 출력 작업';
  E.el('fDocNo').value = 'HSE-JSA-2026-131';
  E.el('fRev').value = '0';
  E.JSA.debugApplyResult(makeApplyResult('B 출력 작업'), { model: 'mock' }, 'simple');
  E.el('chkReviewed').checked = true;
  wbCount = 0;
  const xlsxPromise = E.B.makeXlsx(null, false);   // B 문서 Excel 생성 중
  await tick(10);
  check('Excel 빌드가 실제로 시작되어 버퍼 쓰기 대기 중이다', wbCount === 1, 'wbCount=' + wbCount);
  // 계정 전환 B → guest
  sb.env.serverSession = null;
  await E.B.refreshSession();
  E.created.length = 0;
  xlsxGate.resolve(Buffer.from('B-XLSX-SECRET'));
  await xlsxPromise;
  check('Excel 생성 중 계정 전환 시 결과 패널이 열리지 않는다', E.el('outPanel').classList.contains('hidden'));
  check('Excel 생성 중 계정 전환 시 다운로드되지 않는다', E.created.filter((e) => e.tagName === 'A' && e.__clicked).length === 0);
  check('Excel 성공 토스트가 새 화면에 뜨지 않는다', !E.toasts.some((t) => t.msg.includes('Excel 준비 완료')), E.toasts.map((t) => t.msg).join(' | '));
}

/* ------------------------------------------------------------------ 8 */
section('8. 새 탭(공용기기) — 같은 localStorage, 새 VM · storage 이벤트 재동기화');
{
  const legacy = JSON.stringify([cacheRec(UID_A, 'A-legacy', 'HSE-JSA-2026-140', 'A 옛 공용')]);
  const ls = makeLocalStorage({ 'hse.jsa.cache.v1': legacy });
  // A 가 저장해 둔 계정별 캐시(v2.A)와 B의 계정별 캐시(v2.B)
  const sb1 = makeSupabase();
  sb1.env.serverSession = sessionObj(UID_A);
  const E1 = makeEnv({ localStorage: ls, supabase: sb1 });
  await E1.B.refreshSession();
  await E1.B.loadDocs();
  E1.el('fTaskName').value = 'A 새 탭 문서';
  E1.el('fDocNo').value = 'HSE-JSA-2026-141';
  E1.el('fRev').value = '0';
  E1.el('svDocNo').value = 'HSE-JSA-2026-141';
  E1.JSA.debugApplyResult(makeApplyResult('A 새 탭 문서'), { model: 'mock' }, 'simple');
  await E1.B.doSave();
  // 새 VM: 같은 저장소에서 B 로그인 세션으로 새 탭 열기
  const sb2 = makeSupabase();
  sb2.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-142', 'B 새 탭 작업'));
  sb2.env.serverSession = sessionObj(UID_B);
  const E2 = makeEnv({ localStorage: ls, supabase: sb2 });
  await E2.B.refreshSession();
  const docsB = await E2.B.loadDocs();
  check('새 탭 B 세션에서 A 문서·옛 v1 문서가 보이지 않는다', docsB.every((d) => d.id !== 'A-legacy' && d.meta.taskName !== 'A 새 탭 문서') && docsB.some((d) => d.id === 'B-remote'), docsB.map((d) => d.id).join(','));
  check('새 탭에서도 구 공용 캐시 v1 은 변경되지 않았다', ls.getItem('hse.jsa.cache.v1') === legacy);

  // 한 탭 안에서 storage 이벤트(다른 탭의 계정 전환) 수신
  const E3 = makeEnv({ localStorage: ls, supabase: sb2 });
  sb2.env.serverSession = sessionObj(UID_A);
  await E3.B.refreshSession();
  await E3.B.loadDocs();
  sb2.env.serverSession = sessionObj(UID_B);
  E3.B.bindAccountSyncListeners();
  const storageHandlers = E3.winListeners['storage'] || [];
  storageHandlers.forEach((fn) => fn({ key: 'sb-brvimcswnwizbmipukpe-auth-token', newValue: 'changed' }));
  await tick(30);
  check('다른 탭 계정 전환(storage 이벤트) 시 이 탭도 B 계정으로 바뀐다', E3.B.currentUid() === UID_B && E3.B.state.docs.every((d) => d.id !== 'A 새 탭 문서' && d.id !== 'A-legacy'), E3.B.state.docs.map((d) => d.id).join(','));
}

/* ------------------------------------------------------------------ 9 */
section('9. 정상 API / 오류·오프라인 구분 — 자기 캐시만 유지');
{
  const ls = makeLocalStorage();
  const sb = makeSupabase();
  sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-150', 'A 원격'));
  sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-151', 'B 원격'));
  const E = makeEnv({ localStorage: ls, supabase: sb });
  sb.env.serverSession = sessionObj(UID_B);
  await E.B.refreshSession();
  await E.B.loadDocs();
  // B 저장 → B의 계정별 캐시 확보
  E.el('fTaskName').value = 'B 오프라인 캐시 작업';
  E.el('fDocNo').value = 'HSE-JSA-2026-152';
  E.el('fRev').value = '0';
  E.el('svDocNo').value = 'HSE-JSA-2026-152';
  E.JSA.debugApplyResult(makeApplyResult('B 오프라인 캐시 작업'), { model: 'mock' }, 'simple');
  await E.B.doSave();
  check('정상 API 상태: docsSync=remote', E.B.state.docsSync === 'remote' && E.B.getDbError() === null, E.B.state.docsSync);
  // 오류/오프라인
  sb.env.forceSelectError = '네트워크 오류(모의)';
  const docs = await E.B.loadDocs();
  check('오프라인/오류 시 자기 계정 캐시 문서는 그대로 보인다', docs.length >= 1 && docs.every((d) => d.ownerId === UID_B || !d.ownerId) && docs.some((d) => d.meta.taskName === 'B 오프라인 캐시 작업'), docs.map((d) => d.id).join(','));
  check('오프라인/오류 상태가 구분된다(docsSync=offline, dbError)', E.B.state.docsSync === 'offline' && /모의/.test(E.B.getDbError() || ''), E.B.state.docsSync + '/' + E.B.getDbError());
  check('오프라인 목록에도 A 문서·구 공용 캐시·게스트 문서가 없다', docs.every((d) => d.id !== 'A-remote' && d.id !== 'A-legacy' && d.id !== 'loc-g1'));
  sb.env.forceSelectError = null;
}

/* ------------------------------------------------------------------ 10 */
section('10. 권한(pending/suspended) 변경과 본인 권리행사 예외 구분');
{
  const ls = makeLocalStorage();
  const sb = makeSupabase();
  sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-160', 'A 원격'));
  const E = makeEnv({ localStorage: ls, supabase: sb });
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  let role = 'member';
  E.window.HSEAuth = { role: () => role, roleReady: () => true, authHeaders: () => ({ Authorization: 'Bearer tok-' + UID_A }) };
  // 같은 계정의 역할 변경(member → suspended)은 계정 전환이 아니다 — 목록·편집 상태를 비우지 않는다
  const before = E.B.state.docs.map((d) => d.id).join(',');
  role = 'suspended';
  E.JSA.state.doc = { meta: { taskName: '본인 문서' }, phases: [] };
  E.window.dispatchEvent(new E.window.CustomEvent('hse:role'));
  check('역할 변경(suspended)만으로 계정 문서·편집 상태가 초기화되지 않는다', E.B.state.docs.map((d) => d.id).join(',') === before && E.B.state.doc !== null);
  // 본인 권리행사(열람/삭제) 예외: suspended 여도 자기 문서 목록을 보고 삭제할 수 있다
  check('suspended 라도 본인 문서 목록 열람은 가능하다', E.B.state.docs.some((d) => d.id === 'A-remote'));
  const rec = E.B.state.docs.find((d) => d.id === 'A-remote');
  await E.B.deleteRec(rec);
  check('suspended 라도 본인 문서 삭제(권리행사)는 동작한다', !sb.env.rows.some((r) => r.id === 'A-remote') && !E.B.state.docs.some((d) => d.id === 'A-remote'));
  role = 'pending';
  const stillB = await E.B.loadDocs();
  check('pending 상태에서도 자기 계정 스코프가 유지된다(다른 계정 비노출)', stillB.every((d) => d.id !== 'A-legacy' && d.id !== 'B-remote'));
}

/* ------------------------------------------------------------------ 11 */
section('11. js/auth.js 로그아웃 훅 — 즉시 화면 초기화 + 계정 변경 통지');
{
  function ex(name) {
    const re = new RegExp('  function ' + name + '\\([^\\n]*\\) \\{[\\s\\S]*?\\n  \\}');
    const m = AUTH_RAW.match(re);
    if (!m) throw new Error('auth.js 함수 추출 실패: ' + name);
    return m[0];
  }
  const calls = [];
  const dispatched = [];
  const signOutGate = deferred();
  const logoutSrc = [
    ex('emitAccountEvent'), ex('callModuleHook'), ex('resetAccountView'), ex('notifyAccountChange'), ex('logout')
  ].join('\n');
  const ctx = {
    state: { session: { user: { id: UID_A } }, role: 'member', roleUser: UID_A, roleReady: true, roleSeq: 0, authMutation: 0, authReadSeq: 0, logoutSeq: 0, pendingAuthEvent: 0 },
    window: { JSA: { resetAccountView: (r) => calls.push('reset:' + r), onAccountChange: (r) => calls.push('notify:' + r) } },
    document: { dispatchEvent: (ev) => dispatched.push(ev.type) },
    CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } },
    client: () => ({ auth: { signOut: () => signOutGate.promise } }),
    dispatch: () => calls.push('dispatch:role'),
    paintBadge: () => calls.push('paintBadge'),
    paintAdmin: () => calls.push('paintAdmin'),
    toast: (m) => calls.push('toast:' + m)
  };
  const fn = new Function(...Object.keys(ctx), logoutSrc + '\nreturn { logout: logout };');
  const inst = fn(...Object.values(ctx));
  inst.logout();
  check('로그아웃 클릭 즉시 JSA 화면 초기화(resetAccountView)가 호출된다', calls.includes('reset:logout') && dispatched.includes('hse:account-reset'), calls.join(','));
  check('signOut 응답 전에는 계정 변경 완료 통지는 아직 없다', !calls.some((c) => c === 'notify:logout'), calls.join(','));
  signOutGate.resolve({ error: null });
  await tick(5);
  check('signOut 완료 뒤 계정 변경(logout) 통지와 세션 초기화가 이뤄진다', calls.includes('notify:logout') && ctx.state.session === null && ctx.state.role === null && calls.some((c) => c === 'toast:로그아웃했습니다.'), calls.join(','));
  check('auth.js 로그아웃은 저장소 캐시를 임의로 삭제하지 않는다(hse.jsa.cache.v1 삭제 코드 없음)', !/removeItem\(\s*['"]hse\.jsa\.cache/.test(AUTH_RAW) && !/localStorage\.clear/.test(AUTH_RAW));
}

/* ------------------------------------------------------------------ 12 */
section('12. 구 공용 캐시 읽기 방지(코드 계약)');
{
  check('jsa.js 어디에도 구 공용 캐시를 읽기/쓰기/삭제하는 참조가 없다', !/readLocal\(LS_CACHE_LEGACY\)|getItem\(LS_CACHE_LEGACY\)|setItem\(LS_CACHE_LEGACY\)|removeItem\([^)]*LS_CACHE_LEGACY\)/.test(JSA_RAW));
  check('계정별 캐시 키 접두사는 hse.jsa.cache.v2.<uid> 이다', E_containsKey(JSA_RAW));
  function E_containsKey(src) { return /LS_CACHE_PREFIX\s*=\s*'hse\.jsa\.cache\.v2\.'/.test(src); }
}

/* ------------------------------------------------------------------ 13 */
section('13. 전환 잠금(transition gate) — 로그아웃·전환 직후 재진입 차단 (Lily ① 재현)');
{
  const ls = makeLocalStorage();
  const sb = makeSupabase();
  sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-200', 'A 원격 작업'));
  sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-201', 'B 원격 작업'));
  const E = makeEnv({ localStorage: ls, supabase: sb });
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.el('fTaskName').value = 'A 잠금 문서';
  E.el('fDocNo').value = 'HSE-JSA-2026-202';
  E.el('fRev').value = '0';
  E.el('svDocNo').value = 'HSE-JSA-2026-202';
  E.JSA.debugApplyResult(makeApplyResult('A 잠금 문서'), { model: 'mock' }, 'simple');
  await E.B.doSave();
  await E.B.loadDocs();
  check('전제: A 화면에 A 원격·캐시 문서가 보인다',
    E.B.state.docs.some((d) => d.id === 'A-remote') && E.B.readOwnerCache(UID_A).length >= 1,
    E.B.state.docs.map((d) => d.id).join(','));
  const aCacheCount = E.B.readOwnerCache(UID_A).length;

  /* Lily 재현: resetAccountState('logout') 직후, signOut 응답 대기 중 기존 session A 가 남은 상태에서 loadDocs 재호출 */
  E.B.resetAccountState('logout');
  check('로그아웃 직후 전환 잠금이 걸리고 A 문서·상태가 비워진다',
    E.B.inTransition() === true && E.B.state.docs.length === 0 && E.B.state.doc === null && E.B.state.photos.length === 0);
  const r1 = await E.B.loadDocs();
  const r2 = await E.B.ensureDocsLoaded(true);
  const r3 = await E.B.fetchRemote(UID_A, E.B.state.accountEpoch);
  check('잠금 중 재진입한 loadDocs/ensureDocsLoaded/fetchRemote 는 아무것도 표시하지 않는다(세션 A 잔존 상태)',
    r1.length === 0 && r2.length === 0 && r3 === null && E.B.state.docs.length === 0 && E.B.state.docsSync === '',
    'docs=' + E.B.state.docs.length + ' sync=' + E.B.state.docsSync);
  const r12 = await E.B.loadDocs();
  check('반복 재진입(타이머·storage 콜백 모의)에도 A 문서가 재표시되지 않는다', r12.length === 0 && E.B.state.docs.length === 0);

  // 잠금 중 편집·저장·분석·출력·열기·삭제 차단
  const insertCallsBefore = sb.env.calls.filter((c) => c === 'insert').length;
  const deleteCallsBefore = sb.env.calls.filter((c) => c === 'delete').length;
  E.B.state.doc = { meta: { docNo: 'HSE-JSA-2026-299', rev: '0', taskName: '잠금 중 편집' }, phases: [] };
  await E.B.doSave();
  check('잠금 중 저장(doSave)은 차단된다 — 서버 요청 없음·안내 토스트',
    sb.env.calls.filter((c) => c === 'insert').length === insertCallsBefore && E.toasts.some((t) => t.msg.includes('계정 전환 중에는 저장할 수 없습니다')));
  let pdfBuilt = false;
  E.window.JSAPdf = { isSupported: () => true, pageCount: () => 1, buildAsync: async () => { pdfBuilt = true; return { blob: new Blob([Buffer.from('x')]), pages: 1 }; } };
  E.sandbox.JSAPdf = E.window.JSAPdf;
  E.el('chkReviewed').checked = true;
  E.B.exportPdf(null);
  check('잠금 중 PDF 출력은 차단된다', pdfBuilt === false && E.toasts.some((t) => t.msg.includes('계정 전환 중에는 출력할 수 없습니다')));
  let xlsxStarted = false;
  E.window.ExcelJS = { Workbook: function () { xlsxStarted = true; return { addWorksheet() { return {}; }, xlsx: { writeBuffer: async () => Buffer.from('x') } }; } };
  await E.B.makeXlsx(null, false);
  check('잠금 중 Excel 출력은 차단된다', xlsxStarted === false);
  const opened = E.B.openRecord({ id: 'A-remote', meta: { docNo: 'HSE-JSA-2026-200', rev: '0', taskName: 'A 원격 작업' } }, { skipDirtyGuard: true });
  check('잠금 중 문서 열기(openRecord)는 차단된다', opened === false && E.B.state.current === null);
  await E.B.deleteRec({ id: 'A-remote', origin: 'remote' });
  check('잠금 중 문서 삭제(deleteRec)는 서버 요청·캐시 변경 없이 차단된다',
    sb.env.calls.filter((c) => c === 'delete').length === deleteCallsBefore && E.B.readOwnerCache(UID_A).length === aCacheCount);
  await E.B.analyze({ confirmed: true, newNumber: false });
  check('잠금 중 분석(analyze)은 차단된다 — 안내 토스트·요청 없음', E.toasts.some((t) => t.msg.includes('계정 전환 중에는 분석할 수 없습니다')));

  // signOut 응답 대기 중 같은 A 세션이 확인돼도 잠금 유지 (되돌이 금지)
  const sess = await E.B.refreshSession();
  check('signOut 대기 중 같은 A 세션이 확인돼도 잠금을 풀지 않는다(이전 계정 재표시 금지)',
    E.B.inTransition() === true && sess === null && E.B.currentUid() === '');
  const r4 = await E.B.loadDocs();
  check('그 상태의 loadDocs 도 [] — A 재표시 없음', r4.length === 0 && E.B.state.docs.length === 0);

  // signOut 완료 → 세션 없음이 확인되면 잠금 해제(게스트)
  sb.env.serverSession = null;
  await E.B.refreshSession();
  check('세션이 비워져 확인되면 전환 잠금 해제(게스트)',
    E.B.inTransition() === false && E.B.currentUid() === '' && E.B.state.accountUid === '');
  const gDocs = await E.B.loadDocs();
  check('로그아웃 완료 후 목록은 게스트(빈 목록)·A 캐시는 보존',
    gDocs.length === 0 && E.B.state.docsSync === 'guest' && E.B.readOwnerCache(UID_A).length === aCacheCount);

  // 계정 전환(A → B): 통지 즉시 잠금, 세션 확인 후 B만 표시
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  check('A 재로그인 후 A 문서 표시', E.B.state.docs.some((d) => d.id === 'A-remote'));
  sb.env.serverSession = sessionObj(UID_B);
  E.JSA.onAccountChange('switch');
  check('계정 전환 통지 즉시 전환 잠금·화면 비움', E.B.inTransition() === true && E.B.state.docs.length === 0);
  const rBeforeTimer = await E.B.loadDocs();
  check('세션 재확인 전 재진입 loadDocs 는 []', rBeforeTimer.length === 0 && E.B.state.docs.length === 0);
  await tick(40);
  check('세션 확인 완료 후 전환 잠금 해제·B 문서만 표시',
    E.B.inTransition() === false && E.B.currentUid() === UID_B && E.B.state.docs.map((d) => d.id).join(',') === 'B-remote',
    E.B.currentUid() + ' / ' + E.B.state.docs.map((d) => d.id).join(','));

  // 중복 이벤트(계정 변경 통지 2회 + hse:account-changed 이벤트) → 한 번만 재동기화·같은 결과
  E.JSA.onAccountChange('switch');
  E.JSA.onAccountChange('switch');
  E.document.dispatchEvent(new E.window.CustomEvent('hse:account-changed'));
  await tick(40);
  check('중복 계정 변경 이벤트에도 잠금 해제·B 목록 유지·A 미노출',
    E.B.inTransition() === false && E.B.state.docs.map((d) => d.id).join(',') === 'B-remote' && E.B.state.docs.every((d) => d.id !== 'A-remote'));

  // 다른 탭 계정 변경(storage 이벤트) → 즉시 잠금 후 재확인
  E.B.bindAccountSyncListeners();
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  sb.env.serverSession = sessionObj(UID_B);
  (E.winListeners['storage'] || []).forEach((fn) => fn({ key: 'sb-brvimcswnwizbmipukpe-auth-token', newValue: 'x' }));
  check('다른 탭 계정 변경 storage 이벤트 즉시 잠금·화면 비움', E.B.inTransition() === true && E.B.state.docs.length === 0);
  await tick(40);
  check('storage 세션 확인 완료 후 B 전환·잠금 해제',
    E.B.inTransition() === false && E.B.currentUid() === UID_B && E.B.state.docs.every((d) => d.id !== 'A-remote'));
}

/* ------------------------------------------------------------------ 14 */
section('14. 로그아웃 실패·네트워크 오류 후 안전 복구 (auth.js logout + JSA fail-closed)');
{
  function ex(name) {
    const re = new RegExp('  function ' + name + '\\([^\\n]*\\) \\{[\\s\\S]*?\\n  \\}');
    const m = AUTH_RAW.match(re);
    if (!m) throw new Error('auth.js 함수 추출 실패: ' + name);
    return m[0];
  }
  const logoutSrc = [ex('emitAccountEvent'), ex('callModuleHook'), ex('resetAccountView'), ex('notifyAccountChange'), ex('logout')].join('\n');
  function runLogout(signOutImpl) {
    const calls = [];
    const args = [];
    const ctx = {
      state: { session: { user: { id: UID_A } }, role: 'member', roleUser: UID_A, roleReady: true, roleSeq: 0, authMutation: 0, authReadSeq: 0, logoutSeq: 0, pendingAuthEvent: 0 },
      window: { JSA: { resetAccountView: (r) => calls.push('reset:' + r), onAccountChange: (r) => calls.push('notify:' + r) } },
      document: { dispatchEvent: (ev) => calls.push('event:' + ev.type) },
      CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } },
      client: () => ({ auth: { signOut: (arg) => { args.push(arg); return signOutImpl(arg); } } }),
      dispatch: () => calls.push('dispatch:role'), paintBadge: () => calls.push('paintBadge'), paintAdmin: () => calls.push('paintAdmin'),
      toast: (m) => calls.push('toast:' + m)
    };
    const fn = new Function(...Object.keys(ctx), logoutSrc + '\nreturn { logout: logout };');
    const inst = fn(...Object.values(ctx));
    return { inst, calls, args, ctx };
  }

  // (a) 서버 signOut 실패(네트워크) → 로컬 세션만이라도 signOut({scope:'local'}) 재시도
  {
    let n = 0;
    const L = runLogout(() => { n++; return n === 1 ? Promise.reject(new Error('network down')) : Promise.resolve({ error: null }); });
    L.inst.logout();
    check('로그아웃 클릭 즉시 JSA 전환 잠금(resetAccountView) 호출', L.calls.includes('reset:logout') && L.calls.includes('event:hse:account-reset'), L.calls.join(','));
    check('signOut 응답 전에는 계정 변경 통지가 없다', !L.calls.some((c) => c === 'notify:logout'));
    await tick(10);
    check('서버 signOut 실패 → 로컬 세션 signOut({scope:"local"}) 재시도',
      L.args.length === 2 && L.args[0] === undefined && L.args[1] && L.args[1].scope === 'local', JSON.stringify(L.args));
    check('복구 후 logout 통지·세션 초기화·실패 안내(성공 토스트 없음)',
      L.calls.includes('notify:logout') && L.ctx.state.session === null &&
      L.calls.some((c) => c.startsWith('toast:서버 로그아웃을 확인하지 못했습니다')) && !L.calls.includes('toast:로그아웃했습니다.'), L.calls.join(','));
  }
  // (b) 로컬 재시도도 실패 → 미처리 예외 없이 안전하게 통지·화면 초기화(fail-closed)
  {
    let n = 0;
    const L = runLogout(() => { n++; return Promise.reject(new Error('offline')); });
    L.inst.logout();
    await tick(10);
    check('로컬 재시도까지 실패해도 미처리 예외 없이 1회 통지·세션 초기화',
      L.calls.filter((c) => c === 'notify:logout').length === 1 && L.ctx.state.session === null && n === 2 && L.calls.some((c) => c.startsWith('toast:서버 로그아웃을 확인하지 못했습니다')));
  }
  // (c) 성공 경로: 성공 토스트·경고 없음
  {
    const L = runLogout(() => Promise.resolve({ error: null }));
    L.inst.logout();
    await tick(10);
    check('정상 signOut — 성공 토스트·통지 1회·로컬 재시도 없음',
      L.calls.includes('toast:로그아웃했습니다.') && L.calls.filter((c) => c === 'notify:logout').length === 1 && L.args.length === 1 && L.ctx.state.session === null);
  }
  // (d) JSA: 로그아웃 실패(세션 A 잔존) → 재확인해도 A 그대로면 잠금 유지, 이후 세션 없음 확인 시 게스트로 안전 복구
  {
    const ls = makeLocalStorage();
    const sb = makeSupabase();
    sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-210', 'A 원격'));
    const E = makeEnv({ localStorage: ls, supabase: sb });
    sb.env.serverSession = sessionObj(UID_A);
    await E.B.refreshSession();
    await E.B.loadDocs();
    E.el('fTaskName').value = 'A 실패 복구 문서';
    E.el('fDocNo').value = 'HSE-JSA-2026-212';
    E.el('fRev').value = '0';
    E.el('svDocNo').value = 'HSE-JSA-2026-212';
    E.JSA.debugApplyResult(makeApplyResult('A 실패 복구 문서'), { model: 'mock' }, 'simple');
    await E.B.doSave();
    const aCache = E.B.readOwnerCache(UID_A).length;
    E.JSA.resetAccountView('logout');
    E.JSA.onAccountChange('logout');        // signOut 완료 통지(세션은 아직 A)
    await tick(40);
    check('로그아웃 실패 뒤 세션 재확인이 이전 A 그대로면 잠금 유지·화면 비어 있음',
      E.B.inTransition() === true && E.B.state.docs.length === 0 && E.B.currentUid() === '' && E.B.getSession() === null);
    const r = await E.B.loadDocs();
    check('그동안 재진입한 loadDocs 는 [] — A 문서 재표시 없음', r.length === 0 && E.B.state.docs.length === 0);
    sb.env.serverSession = null;
    await E.B.refreshSession();
    const g = await E.B.loadDocs();
    check('세션 없음이 확인되면 잠금 해제·게스트(문서 없음·A 캐시 보존)·A 미노출',
      E.B.inTransition() === false && g.length === 0 && E.B.state.docsSync === 'guest' && aCache >= 1 && E.B.readOwnerCache(UID_A).length === aCache);
  }
  // (e) 세션 확인(getSession)이 예외를 던지면 세션 없음 '확정'이 아니므로 잠금 유지(fail-closed) — FIX03 강화
  {
    const ls = makeLocalStorage();
    const sb = makeSupabase();
    sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-211', 'A 원격'));
    const E = makeEnv({ localStorage: ls, supabase: sb });
    sb.env.serverSession = sessionObj(UID_A);
    await E.B.refreshSession();
    await E.B.loadDocs();
    E.JSA.resetAccountView('logout');
    const realGet = sb.client.auth.getSession;
    sb.client.auth.getSession = async () => { throw new Error('network error'); };
    await E.B.refreshSession();
    const g = await E.B.loadDocs();
    check('세션 확인 예외 시 이전 계정을 되살리지 않고 로그아웃 잠금을 유지한다(fail-closed)',
      E.B.currentUid() === '' && g.length === 0 && E.B.inTransition() === true && E.B.state.docs.length === 0);
    sb.client.auth.getSession = realGet;
    await E.B.refreshSession();
    check('예외 뒤 세션 A 가 다시 확인돼도 잠금 유지 — 명시적 로그인 의도 전에는 해제하지 않는다',
      E.B.inTransition() === true && E.B.currentUid() === '' && E.B.state.docs.length === 0);
  }
}

/* ------------------------------------------------------------------ 15 */
section('15. 원격 조회·회수·저장 응답 fail-closed — 명시적 user_id 일치만 허용 (Lily ② 재현)');
{
  const ls = makeLocalStorage();
  const sb = makeSupabase();
  sb.env.rows.push(serverRow(UID_B, 'B-doc', 'HSE-JSA-2026-220', 'B 작업'));
  sb.env.rows.push(serverRow(UID_A, 'foreign', 'HSE-JSA-2026-221', 'A 남의 작업'));
  const noOwner = serverRow(null, 'no-owner', 'HSE-JSA-2026-222', '주인없는 작업'); noOwner.user_id = null; sb.env.rows.push(noOwner);
  const missing = serverRow(null, 'missing-owner', 'HSE-JSA-2026-223', 'user_id 키 없는 작업'); delete missing.user_id; sb.env.rows.push(missing);
  sb.env.rlsMode = 'all';
  const E = makeEnv({ localStorage: ls, supabase: sb });
  sb.env.serverSession = sessionObj(UID_B);
  await E.B.refreshSession();
  const docs = await E.B.loadDocs();
  check('B 목록: B-doc 만 — foreign(A)·no-owner(null)·user_id 누락 행 모두 fail-closed 제외',
    docs.map((d) => d.id).join(',') === 'B-doc', docs.map((d) => d.id).join(','));
  check('제외된 행이 B 계정 캐시에 기록되지 않는다', E.B.readOwnerCache(UID_B).length === 0);

  const key = 'sv_test_key_1';
  const wf = { save: { key } };
  const rowNo = serverRow(null, 'r-no-owner', 'D-1', '무소유', { workflow: wf }); rowNo.user_id = null; sb.env.rows.push(rowNo);
  sb.env.rows.push(serverRow(UID_A, 'r-foreign', 'D-2', '타계정', { workflow: wf }));
  const recNo = await E.B.recoverSavedByKey(key, UID_B, E.B.state.accountEpoch);
  check('recoverSavedByKey: user_id 누락·불일치 행은 회수하지 않는다(fail-closed null)', recNo === null);
  sb.env.rows.push(serverRow(UID_B, 'r-own', 'D-3', '본인', { workflow: wf }));
  const recOwn = await E.B.recoverSavedByKey(key, UID_B, E.B.state.accountEpoch);
  check('recoverSavedByKey: user_id === B 인 행만 회수한다', !!recOwn && recOwn.id === 'r-own' && recOwn.ownerId === UID_B, recOwn && recOwn.id);

  // insert 응답 소유자 검증(불일치·누락·null)
  {
    const sb2 = makeSupabase();
    sb2.env.rows.push(serverRow(UID_B, 'B-doc', 'HSE-JSA-2026-230', 'B 기존'));
    const E2 = makeEnv({ localStorage: makeLocalStorage(), supabase: sb2 });
    sb2.env.serverSession = sessionObj(UID_B);
    await E2.B.refreshSession();
    await E2.B.loadDocs();
    const mkRec = () => ({ meta: { docNo: 'X-1', rev: '0', taskName: 'B 시도' }, flow: [], items: [], media: [], workflow: { analysis: { v: 1, basis: 'text', textOnly: true, photosSent: 0 } }, detailLevel: 'simple', status: 'draft', basis: 'text' });
    const variants = [
      ['다른 계정 user_id(A)', (r) => Object.assign({}, r, { user_id: UID_A })],
      ['user_id 누락', (r) => { const x = Object.assign({}, r); delete x.user_id; return x; }],
      ['user_id null', (r) => Object.assign({}, r, { user_id: null })]
    ];
    for (const [label, craft] of variants) {
      sb2.env.craftInsert = craft;
      let er = null;
      try { await E2.B.saveDoc(mkRec(), 'insert'); } catch (e) { er = e; }
      check('insert 응답 ' + label + ' → owner_mismatch 예외·캐시 미기록',
        !!er && er.kind === 'owner_mismatch' && E2.B.readOwnerCache(UID_B).every((d) => d.meta.taskName !== 'B 시도'), er && (er.kind + ':' + er.message));
    }
    sb2.env.craftInsert = null;
  }
  // 회복 UPDATE 응답 소유자 누락 → 성공으로 돌려주지 않는다
  {
    const sb3 = makeSupabase();
    const k2 = 'sv_update_key';
    const rpre = serverRow(UID_B, 'r-pre', 'D-4', '이전 저장본', { workflow: { save: { key: k2 } } });
    sb3.env.rows.push(rpre);
    const E3 = makeEnv({ localStorage: makeLocalStorage(), supabase: sb3 });
    /* R6 시도 상관관계 지문 — 같은 저장 키의 행이 '내 직전 시도 그대로'임을 입증하는 서명을 채운다 */
    rpre.workflow.save.sig = E3.B.saveFingerprintOf(rpre);
    sb3.env.serverSession = sessionObj(UID_B);
    await E3.B.refreshSession();
    await E3.B.loadDocs();
    sb3.env.craftUpdate = (r) => { const x = Object.assign({}, r); delete x.user_id; return x; };
    let er4 = null;
    try {
      await E3.B.saveDoc({ meta: { docNo: 'D-4', rev: '0', taskName: '이전 저장본' }, flow: [], items: [], media: [], workflow: {}, detailLevel: 'simple', status: 'draft', saveKey: k2 }, 'insert');
    } catch (e) { er4 = e; }
    check('회복 UPDATE 응답 user_id 누락 → 실패(성공 반환·캐시 기록 없음)',
      !!er4 && er4.kind === 'recover_update_failed' && /소유자/.test(er4.message || '') && E3.B.readOwnerCache(UID_B).length === 0,
      er4 && (er4.kind + ':' + er4.message));
  }
  // 23505 회복 조회에서도 user_id 누락 행은 승계하지 않는다
  {
    const sb4 = makeSupabase();
    const k3 = 'sv_dup_key';
    const noOwner2 = serverRow(null, 'r-no-owner2', 'D-5', '무소유', { workflow: { save: { key: k3 } } }); noOwner2.user_id = null; sb4.env.rows.push(noOwner2);
    sb4.env.rlsMode = 'all';
    sb4.env.forceInsertError = { message: 'duplicate key value violates unique constraint', code: '23505' };
    const E4 = makeEnv({ localStorage: makeLocalStorage(), supabase: sb4 });
    sb4.env.serverSession = sessionObj(UID_B);
    await E4.B.refreshSession();
    await E4.B.loadDocs();
    let er5 = null;
    try {
      await E4.B.saveDoc({ meta: { docNo: 'D-5', rev: '0', taskName: '충돌 시도' }, flow: [], items: [], media: [], workflow: {}, detailLevel: 'simple', status: 'draft', saveKey: k3 }, 'insert');
    } catch (e) { er5 = e; }
    check('23505 회복 조회에서도 user_id 누락 행은 승계하지 않고 충돌 오류로 fail-closed',
      !!er5 && er5.kind === 'docno_conflict' && E4.B.readOwnerCache(UID_B).length === 0, er5 && (er5.kind + ':' + er5.message));
  }
}

/* ------------------------------------------------------------------ 16 */
section('16. writeOwnerCache 묵시 재귀속 방지·v2 envelope 소유권 fail-closed (Lily ③ 재현)');
{
  const ls = makeLocalStorage();
  const sb = makeSupabase();
  const E = makeEnv({ localStorage: ls, supabase: sb });
  const keyB = 'hse.jsa.cache.v2.' + UID_B;
  const ok1 = E.B.writeOwnerCache(UID_B, [{ id: 'wrong-owner', ownerId: UID_A, meta: { taskName: 'A 것' } }]);
  check('다른 ownerId 레코드는 B 캐시로 재귀속하지 않고 쓰기 거부', ok1 === false && ls.getItem(keyB) === null);
  const ok2 = E.B.writeOwnerCache(UID_B, [{ id: 'wrong-owner2', user_id: UID_A }]);
  check('user_id 가 다른 레코드도 거부', ok2 === false && ls.getItem(keyB) === null);
  const ok3 = E.B.writeOwnerCache(UID_B, [{ id: 'no-owner', meta: {} }]);
  check('소유권 누락 레코드는 묵시 승계하지 않고 거부', ok3 === false && ls.getItem(keyB) === null);
  const valid = Object.assign(cacheRec(UID_B, 'B-ok', 'HSE-JSA-2026-240', 'B 정상'), { ownerId: UID_B });
  const ok4 = E.B.writeOwnerCache(UID_B, [valid, { id: 'wrong-owner', ownerId: UID_A }]);
  check('유효+무효 레코드가 섞이면 쓰기 전체 거부(부분 기록 없음)', ok4 === false && ls.getItem(keyB) === null);
  const ok5 = E.B.writeOwnerCache(UID_B, [valid]);
  check('모두 명시 소유자 B 인 레코드만 쓰기 성공(v2 envelope ownerId=B)',
    ok5 === true && JSON.parse(ls.getItem(keyB)).ownerId === UID_B && JSON.parse(ls.getItem(keyB)).v === 2 && E.B.readOwnerCache(UID_B).length === 1);

  const goodBox = JSON.parse(ls.getItem(keyB));
  ls.setItem(keyB, JSON.stringify(Object.assign({}, goodBox, { ownerId: UID_A })));
  check('envelope ownerId 불일치 → 읽기 거부', E.B.readOwnerCache(UID_B).length === 0);
  const noEnv = Object.assign({}, goodBox); delete noEnv.ownerId;
  ls.setItem(keyB, JSON.stringify(noEnv));
  check('envelope ownerId 누락 → 읽기 거부', E.B.readOwnerCache(UID_B).length === 0);
  ls.setItem(keyB, JSON.stringify(goodBox.docs));
  check('배열 형식(소유권 envelope 없음) → 읽기 거부', E.B.readOwnerCache(UID_B).length === 0);
  const v1Box = Object.assign({}, goodBox, { v: 1 });
  ls.setItem(keyB, JSON.stringify(v1Box));
  check('v2 가 아닌 envelope(v1) → 읽기 거부', E.B.readOwnerCache(UID_B).length === 0);
  const boxMixed = Object.assign({}, goodBox, { docs: [valid, { id: 'm1', ownerId: UID_A }, { id: 'm2' }, { id: 'm3', owner_id: UID_B }] });
  ls.setItem(keyB, JSON.stringify(boxMixed));
  const got = E.B.readOwnerCache(UID_B);
  check('레코드 소유권 불일치·누락은 드롭하고 명시 일치(ownerId/owner_id)만 읽는다',
    got.map((d) => d.id).join(',') === 'B-ok,m3', got.map((d) => d.id).join(','));
}

/* ------------------------------------------------------------------ 17 */
section('17. 로그아웃 의도·최초 fromUid·전환 세대 보존 — 중복 이벤트·session null 뒤에도 잠금 유지 (Lily FIX03 ①)');
{
  const ls = makeLocalStorage();
  const sb = makeSupabase();
  sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-300', 'A 원격 작업'));
  sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-301', 'B 원격 작업'));
  const E = makeEnv({ localStorage: ls, supabase: sb });
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.el('fTaskName').value = 'A 잠금 유지 캐시';
  E.el('fDocNo').value = 'HSE-JSA-2026-302';
  E.el('fRev').value = '0';
  E.el('svDocNo').value = 'HSE-JSA-2026-302';
  E.el('svRev').textContent = '0';
  E.JSA.debugApplyResult(makeApplyResult('A 잠금 유지 캐시'), { model: 'mock' }, 'simple');
  await E.B.doSave();
  await E.B.loadDocs();
  E.B.state.photos = [{ uid: 'pA', name: 'A-비밀사진.jpg', dataUrl: 'data:image/jpeg;base64,AAAA', w: 10, h: 10, sizeKB: 1, regions: [] }];
  E.el('previewInner').innerHTML = '<p>A 비밀 미리보기</p>';
  E.B.renderPhotos();
  const aCache = E.B.readOwnerCache(UID_A);
  const aSavedId = aCache.length ? aCache[0].id : '';
  check('전제: A 화면에 A 원격·캐시 문서와 사진·미리보기가 있다',
    E.B.state.docs.some((d) => d.id === 'A-remote') && E.B.state.docs.some((d) => d.id === aSavedId) && E.el('photoList').innerHTML.includes('A-비밀사진.jpg'),
    E.B.state.docs.map((d) => d.id).join(','));

  // auth.logout 클릭 모의 — resetAccountView('logout', 실제 이전 UID A)
  E.JSA.resetAccountView('logout', UID_A);
  const gate = E.B.transitionGate;
  const seq0 = gate.seq;
  check('로그아웃 잠금: active/reason=logout/fromUid=A/화면 비움',
    E.B.inTransition() === true && gate.reason === 'logout' && gate.fromUid === UID_A && E.B.state.docs.length === 0 && E.B.state.doc === null && E.el('photoList').innerHTML === '',
    'from=' + gate.fromUid + ' seq=' + gate.seq);

  // ① getSession A 응답 (signOut 응답 대기·실패) → 잠금 유지
  const s1 = await E.B.refreshSession();
  check('getSession A 응답: 잠금 유지·session null·fromUid A·세대 불변',
    s1 === null && E.B.inTransition() === true && E.B.getSession() === null && E.B.currentUid() === '' && gate.fromUid === UID_A && gate.seq === seq0,
    'from=' + gate.fromUid + ' seq=' + gate.seq + '/' + seq0);

  // ② 중복 onAccountChange('logout') — auth.logout finish 의 notifyAccountChange 모의
  E.JSA.onAccountChange('logout');
  check("중복 logout 통지(no detail)에도 fromUid=A·세대 불변·잠금 유지 (currentUid()='' 로 덮지 않는다)",
    E.B.inTransition() === true && gate.fromUid === UID_A && gate.seq === seq0 && gate.reason === 'logout',
    'from=' + gate.fromUid + ' seq=' + gate.seq + '/' + seq0);
  await tick(40);
  check('중복 통지 뒤 getSession A 재확인에도 잠금 유지·A 미재표시',
    E.B.inTransition() === true && E.B.getSession() === null && E.B.currentUid() === '' && E.B.state.docs.length === 0 && gate.fromUid === UID_A,
    'from=' + gate.fromUid + ' docs=' + E.B.state.docs.length);
  const rDup = await E.B.loadDocs();
  const eDup = await E.B.ensureDocsLoaded(true);
  check('중복 통지 뒤 재진입 loadDocs/ensureDocsLoaded 는 [] — [A-cache,A-secret] 미표시',
    rDup.length === 0 && eDup.length === 0 && E.B.state.docs.length === 0 && !E.el('photoList').innerHTML.includes('A-비밀사진'), rDup.map((d) => d.id).join(','));

  // ③ hse:account-changed(detail) + onAccountChange(detail) 연속 중복
  E.document.dispatchEvent(new E.window.CustomEvent('hse:account-changed', { detail: { reason: 'logout', previousUserId: UID_A, userId: null } }));
  E.JSA.onAccountChange('logout', { previousUserId: UID_A, userId: null });
  await tick(40);
  check('detail 포함 중복 통지(hse:account-changed + onAccountChange) 뒤에도 fromUid=A·세대 불변·잠금 유지·A 미표시',
    E.B.inTransition() === true && gate.fromUid === UID_A && gate.seq === seq0 && E.B.state.docs.length === 0 && E.B.currentUid() === '',
    'from=' + gate.fromUid + ' seq=' + gate.seq + '/' + seq0);

  // ④ session===null 상태에서의 중복 logout 이벤트 — fromUid 소실 없음
  E.JSA.resetAccountView('logout');
  check('session===null 상태의 중복 logout 이벤트도 fromUid A·세대를 소실시키지 않는다(fail-closed)',
    E.B.inTransition() === true && gate.fromUid === UID_A && gate.seq === seq0);
  await E.B.refreshSession();
  const rLast = await E.B.loadDocs();
  check('그 뒤 getSession A 응답에도 잠금 유지·A 문서·사진 미표시(A 캐시는 보존)',
    E.B.inTransition() === true && rLast.length === 0 && E.B.state.docs.length === 0 && E.B.readOwnerCache(UID_A).length === aCache.length && E.B.readOwnerCache(UID_A)[0].ownerId === UID_A);

  // ⑤ signOut 실패(세션 A 잔존) 확인 후에도 계속 잠금 — 후속 로그인 의도 명시 전 해제 금지
  await tick(20);
  check('signOut 실패 확인 후에도 잠금 유지·화면 비어 있음',
    E.B.inTransition() === true && E.B.currentUid() === '' && E.B.state.docs.length === 0 && gate.fromUid === UID_A);

  // ⑥ 명시적 후속 로그인 의도 — login 통지 후에만 해제·A 재표시
  sb.env.serverSession = sessionObj(UID_A);
  E.JSA.onAccountChange('login', { previousUserId: null, userId: UID_A });
  await tick(40);
  check('명시적 로그인 의도(login 통지) 후에만 잠금 해제·A 목록 복원',
    E.B.inTransition() === false && E.B.currentUid() === UID_A && E.B.state.docs.some((d) => d.id === 'A-remote') && E.B.state.docs.some((d) => d.id === aSavedId),
    E.B.currentUid() + ' / ' + E.B.state.docs.map((d) => d.id).join(','));

  // ⑦ 로그아웃 잠금 중 다른 계정 B 확인 → 그때만 B로 전환·잠금 해제·새 전환 세대
  E.JSA.resetAccountView('logout', UID_A);
  const seqB = gate.seq;
  sb.env.serverSession = sessionObj(UID_B);
  await E.B.refreshSession();
  const bDocs = await E.B.loadDocs();
  check('로그아웃 잠금 중 다른 계정 B 세션 확인 → B만 표시·잠금 해제·새 전환 세대',
    E.B.inTransition() === false && E.B.currentUid() === UID_B && seqB > seq0 && bDocs.some((d) => d.id === 'B-remote') && bDocs.every((d) => d.id !== 'A-remote' && d.id !== aSavedId),
    'seq ' + seq0 + '→' + seqB + ' / ' + bDocs.map((d) => d.id).join(','));

  // ⑧ fromUid 미상(세션 확인 전 logout 잠금) — 어떤 UID 가 확인돼도 로그인 의도 전에는 유지(fail-closed)
  const sb2 = makeSupabase();
  sb2.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-303', 'A 원격2'));
  sb2.env.serverSession = sessionObj(UID_A);
  const E2 = makeEnv({ localStorage: makeLocalStorage(), supabase: sb2 });
  E2.JSA.resetAccountView('logout');   // JSA session 미확인 상태 → fromUid ''
  check('전제: 세션 미확인 로그아웃 잠금의 fromUid 가 비어 있다', E2.B.transitionGate.fromUid === '' && E2.B.inTransition() === true);
  await E2.B.refreshSession();
  const r2 = await E2.B.loadDocs();
  check('fromUid 미상이어도 확인된 세션 A 는 이전 계정으로 간주해 잠금 유지·미표시',
    E2.B.inTransition() === true && E2.B.currentUid() === '' && r2.length === 0 && E2.B.state.docs.length === 0);
  E2.JSA.onAccountChange('login', { previousUserId: null, userId: UID_A });
  await tick(40);
  check('그 뒤 명시적 login 통지에만 잠금 해제·A 표시',
    E2.B.inTransition() === false && E2.B.currentUid() === UID_A && E2.B.state.docs.some((d) => d.id === 'A-remote'));
}

/* ------------------------------------------------------------------ 18 */
section('18. auth.js logout() 에러/fallback 체인 — resolved {error}·throw·rejected 구분·안전 복구 (Lily FIX03 ②)');
{
  function ex(name) {
    const re = new RegExp('  function ' + name + '\\([^\\n]*\\) \\{[\\s\\S]*?\\n  \\}');
    const m = AUTH_RAW.match(re);
    if (!m) throw new Error('auth.js 함수 추출 실패: ' + name);
    return m[0];
  }
  const logoutSrc = [ex('emitAccountEvent'), ex('callModuleHook'), ex('resetAccountView'), ex('notifyAccountChange'), ex('logout')].join('\n');
  function mkLogout(signOutImpl) {
    const calls = []; const args = []; const events = []; const details = [];
    const ctx = {
      state: { session: { user: { id: UID_A } }, role: 'member', roleUser: UID_A, roleReady: true, roleSeq: 0, authMutation: 0, authReadSeq: 0, logoutSeq: 0, pendingAuthEvent: 0 },
      window: { JSA: {
        resetAccountView: (r, p) => { calls.push('reset:' + r); details.push({ kind: 'reset', reason: r, prev: p }); },
        onAccountChange: (r, d) => { calls.push('notify:' + r); details.push({ kind: 'notify', reason: r, detail: d }); }
      } },
      document: { dispatchEvent: (ev) => { calls.push('event:' + ev.type); events.push(ev); } },
      CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } },
      client: () => ({ auth: { signOut: (arg) => { args.push(arg); return signOutImpl(arg); } } }),
      dispatch: () => calls.push('dispatch:role'), paintBadge: () => calls.push('paintBadge'), paintAdmin: () => calls.push('paintAdmin'),
      toast: (m) => calls.push('toast:' + m)
    };
    const fn = new Function(...Object.keys(ctx), logoutSrc + '\nreturn { logout: logout };');
    const inst = fn(...Object.values(ctx));
    return { inst, calls, args, events, details, ctx };
  }
  const unhandled = [];
  const onUnhandled = (r) => unhandled.push(r);
  process.on('unhandledRejection', onUnhandled);

  const logoutFnSrc = ex('logout');
  check('logout() 소스: then(onFulfilled,onRejected) 내부 throw 대신 async + try/catch 로 처리한다',
    /async function/.test(logoutFnSrc) && /try\s*\{/.test(logoutFnSrc) && /catch\s*\(/.test(logoutFnSrc) && !/if \(res && res\.error\) throw/.test(logoutFnSrc));

  // (a) Lily 재현: signOut 이 Promise.resolve({error: Error('mock signout refused')}) 반환
  {
    let n = 0;
    const L = mkLogout(() => { n++; return n === 1 ? Promise.resolve({ error: new Error('mock signout refused') }) : Promise.resolve({ error: null }); });
    let syncErr = null;
    try { L.inst.logout(); } catch (e) { syncErr = e; }
    check('resolved {error} 경로: logout() 이 동기 예외 없이 반환·즉시 resetAccountView(logout) 호출',
      syncErr === null && L.calls.includes('reset:logout') && L.calls.includes('event:hse:account-reset'), String(syncErr));
    await tick(15);
    check('resolved {error} → 로컬 fallback signOut({scope:"local"}) 1회 실행(global 1회 뒤)',
      L.args.length === 2 && L.args[0] === undefined && L.args[1] && L.args[1].scope === 'local' && n === 2, JSON.stringify(L.args));
    check('resolved {error} → finish 실행: logout 통지 1회·세션/역할 초기화·경고 안내(성공 토스트 없음)',
      L.calls.filter((c) => c === 'notify:logout').length === 1 && L.ctx.state.session === null && L.ctx.state.role === null && L.ctx.state.roleReady === false && L.ctx.state.sessionReady === false &&
      L.calls.some((c) => c.startsWith('toast:서버 로그아웃을 확인하지 못했습니다')) && !L.calls.includes('toast:로그아웃했습니다.'), L.calls.join(','));
    check('resolved {error} → 계정 변경 이벤트·역할 초기화 디스패치까지 전달',
      L.calls.includes('event:hse:account-changed') && L.calls.includes('dispatch:role'));
  }
  // (b) global·local 모두 resolved {error}
  {
    const L = mkLogout(() => Promise.resolve({ error: new Error('mock signout refused') }));
    L.inst.logout();
    await tick(15);
    check('global·local 모두 resolved {error} 여도 통지 1회·세션 초기화·경고 안내(성공 토스트 없음)',
      L.args.length === 2 && L.calls.filter((c) => c === 'notify:logout').length === 1 && L.ctx.state.session === null &&
      L.calls.some((c) => c.startsWith('toast:서버 로그아웃을 확인하지 못했습니다')) && !L.calls.includes('toast:로그아웃했습니다.'), L.calls.join(','));
  }
  // (c) signOut 동기 throw
  {
    let n = 0;
    const L = mkLogout(() => { n++; if (n === 1) throw new Error('sync signOut throw'); return Promise.resolve({ error: null }); });
    let syncErr = null;
    try { L.inst.logout(); } catch (e) { syncErr = e; }
    await tick(15);
    check('signOut 동기 throw → 로컬 fallback·통지·세션 초기화(동기 예외 없음)',
      syncErr === null && L.args.length === 2 && L.args[1] && L.args[1].scope === 'local' && L.calls.filter((c) => c === 'notify:logout').length === 1 && L.ctx.state.session === null, L.calls.join(','));
  }
  // (d) global resolved {error} + local rejected
  {
    let n = 0;
    const L = mkLogout(() => { n++; return n === 1 ? Promise.resolve({ error: new Error('mock signout refused') }) : Promise.reject(new Error('local offline')); });
    L.inst.logout();
    await tick(15);
    check('로컬 fallback rejected 여도 통지 1회·세션 초기화·경고 안내',
      L.ctx.state.session === null && L.calls.filter((c) => c === 'notify:logout').length === 1 && L.calls.some((c) => c.startsWith('toast:서버 로그아웃을 확인하지 못했습니다')));
  }
  // (e) 실제 이전 UID(prevUid) 전달 — resetAccountView('logout', A)·onAccountChange detail.previousUserId=A·이벤트 detail
  {
    const L = mkLogout(() => Promise.resolve({ error: null }));
    L.inst.logout();
    await tick(10);
    const resetArg = L.details.find((d) => d.kind === 'reset');
    const notifyArg = L.details.find((d) => d.kind === 'notify');
    const evReset = L.events.find((e) => e.type === 'hse:account-reset');
    const evChanged = L.events.find((e) => e.type === 'hse:account-changed');
    check('실제 이전 UID(A)가 JSA.resetAccountView(reason, prevUid) 로 전달된다', !!resetArg && resetArg.prev === UID_A, resetArg && String(resetArg.prev));
    check('onAccountChange 통지 detail.previousUserId=A — JSA 가 최초 fromUid 를 잃지 않는다', !!notifyArg && !!notifyArg.detail && notifyArg.detail.previousUserId === UID_A, JSON.stringify(notifyArg && notifyArg.detail));
    check('hse:account-reset·hse:account-changed 이벤트 detail.previousUserId=A', !!evReset && !!evReset.detail && evReset.detail.previousUserId === UID_A && !!evChanged && !!evChanged.detail && evChanged.detail.previousUserId === UID_A);
  }
  await tick(20);
  check('FIX03 auth logout 4경로 전체에서 미처리 Promise 거부 0건', unhandled.length === 0, unhandled.map(String).join(' | '));
  process.off('unhandledRejection', onUnhandled);
}

/* ------------------------------------------------------------------ 19 */
section('19. 다중 소유자 필드 일관성 전수 검증 + 게스트 저장소 잔류 방어 (Lily FIX03 ③)');
{
  const ls = makeLocalStorage();
  const E = makeEnv({ localStorage: ls, supabase: makeSupabase() });
  const keyB = 'hse.jsa.cache.v2.' + UID_B;
  const base = (id) => Object.assign(cacheRec(UID_B, id, 'HSE-JSA-2026-400', 'B 작업'), { ownerId: UID_B });

  // (a) ownerId=B + user_id=A 동시 값 — 쓰기 거부(Lily 재현)
  const conflict1 = Object.assign(base('conflict-1'), { user_id: UID_A });
  check('ownerId=B + user_id=A 동시 레코드 → writeOwnerCache(B) 거부·기록 없음',
    E.B.writeOwnerCache(UID_B, [conflict1]) === false && ls.getItem(keyB) === null);
  const conflict2 = Object.assign(base('conflict-2'), { owner_id: UID_B, user_id: UID_A, uid: UID_B });
  check('ownerId·owner_id·uid=B 이면서 user_id=A 인 레코드도 거부(모든 존재 필드 일치 요구)',
    E.B.writeOwnerCache(UID_B, [conflict2]) === false && ls.getItem(keyB) === null);
  const conflict3 = Object.assign(base('conflict-3'), { uid: UID_A });
  check('ownerId=B + uid=A 레코드도 거부', E.B.writeOwnerCache(UID_B, [conflict3]) === false && ls.getItem(keyB) === null);
  const nullField = Object.assign(base('null-field'), { user_id: null });
  check('소유자 필드 값이 null 인 레코드 거부', E.B.writeOwnerCache(UID_B, [nullField]) === false);
  const emptyField = Object.assign(base('empty-field'), { owner_id: '' });
  check('소유자 필드 값이 빈 문자열인 레코드 거부', E.B.writeOwnerCache(UID_B, [emptyField]) === false);
  const allSame = Object.assign(base('all-same'), { owner_id: UID_B, user_id: UID_B, uid: UID_B });
  check('존재하는 4개 소유자 필드가 모두 B 로 일치하면 쓰기 허용',
    E.B.writeOwnerCache(UID_B, [allSame]) === true && E.B.readOwnerCache(UID_B).map((d) => d.id).join(',') === 'all-same',
    E.B.readOwnerCache(UID_B).map((d) => d.id).join(','));
  const badMixed = Object.assign(base('bad-mixed'), { owner_id: UID_A });
  const beforeMixed = ls.getItem(keyB);
  check('일치 레코드+불일치 레코드 혼합 → 쓰기 전체 거부(부분 기록 없음·기존 캐시 불변)',
    E.B.writeOwnerCache(UID_B, [allSame, badMixed]) === false && ls.getItem(keyB) === beforeMixed && E.B.readOwnerCache(UID_B).map((d) => d.id).join(',') === 'all-same');

  // (b) envelope 다중 소유자 필드
  const goodBox = JSON.parse(JSON.stringify((E.B.writeOwnerCache(UID_B, [allSame]), JSON.parse(ls.getItem(keyB)))));
  ls.setItem(keyB, JSON.stringify(Object.assign({}, goodBox, { user_id: UID_A })));
  check('envelope ownerId=B + user_id=A → 읽기 거부', E.B.readOwnerCache(UID_B).length === 0);
  ls.setItem(keyB, JSON.stringify(Object.assign({}, goodBox, { owner_id: UID_B, uid: UID_A })));
  check('envelope owner_id=B + uid=A → 읽기 거부', E.B.readOwnerCache(UID_B).length === 0);
  ls.setItem(keyB, JSON.stringify(Object.assign({}, goodBox, { owner_id: UID_A })));
  check('envelope owner_id=A → 읽기 거부', E.B.readOwnerCache(UID_B).length === 0);
  ls.setItem(keyB, JSON.stringify(Object.assign({}, goodBox, { owner_id: null })));
  check('envelope owner_id=null → 읽기 거부', E.B.readOwnerCache(UID_B).length === 0);
  ls.setItem(keyB, JSON.stringify(Object.assign({}, goodBox, { owner_id: UID_B, user_id: UID_B, uid: UID_B })));
  check('envelope 의 모든 소유자 필드가 B 로 일치하면 읽기 허용', E.B.readOwnerCache(UID_B).map((d) => d.id).join(',') === 'all-same');

  // (c) 레코드 다중 소유자 필드 — 하나라도 불일치/null/공백/누락이면 드롭
  const boxMixed = Object.assign({}, goodBox, { docs: [
    { id: 'r-ok', ownerId: UID_B },
    { id: 'r-owner_id-ok', owner_id: UID_B },
    { id: 'r-user_id-ok', user_id: UID_B, uid: UID_B },
    { id: 'r-conflict-user', ownerId: UID_B, user_id: UID_A },
    { id: 'r-conflict-multi', ownerId: UID_B, owner_id: UID_B, user_id: UID_A },
    { id: 'r-conflict-uid', ownerId: UID_B, uid: UID_A },
    { id: 'r-null', ownerId: UID_B, user_id: null },
    { id: 'r-empty', ownerId: UID_B, owner_id: '' },
    { id: 'r-none', meta: {} }
  ] });
  ls.setItem(keyB, JSON.stringify(boxMixed));
  const got = E.B.readOwnerCache(UID_B);
  check('레코드 다중 소유자 필드: 하나라도 불일치·null·빈값·누락이면 드롭, 일관 레코드만 읽는다',
    got.map((d) => d.id).join(',') === 'r-ok,r-owner_id-ok,r-user_id-ok', got.map((d) => d.id).join(','));

  // (d) 게스트 저장소(hse.jsa.docs.v1) 잔류 owner_id/user_id 방어
  const ls2 = makeLocalStorage();
  const guestDoc = { id: 'loc-g1', origin: 'local', meta: { docNo: 'G-1', rev: '0', taskName: '게스트 정상' }, flow: [], items: [], media: [], workflow: {}, status: 'draft', createdAt: '2026-12-23T00:00:00.000Z', updatedAt: '2026-12-23T00:00:00.000Z' };
  const resBase = (id, t) => ({ id, origin: 'local', meta: { docNo: id, rev: '0', taskName: t }, flow: [], items: [], media: [], workflow: {}, status: 'draft', createdAt: '2026-12-23T00:00:00.000Z', updatedAt: '2026-12-23T00:00:00.000Z' });
  const residues = [
    Object.assign(resBase('res-owner_id', 'A 잔류 owner_id'), { owner_id: UID_A }),
    Object.assign(resBase('res-user_id', 'A 잔류 user_id'), { user_id: UID_A }),
    Object.assign(resBase('res-ownerId', 'A 잔류 ownerId'), { ownerId: UID_A }),
    Object.assign(resBase('res-uid', 'A 잔류 uid'), { uid: UID_A })
  ];
  ls2.setItem('hse.jsa.docs.v1', JSON.stringify([guestDoc].concat(residues)));
  const sb2 = makeSupabase();
  const E2 = makeEnv({ localStorage: ls2, supabase: sb2 });
  sb2.env.serverSession = null;
  await E2.B.refreshSession();
  const g1 = await E2.B.loadDocs();
  check('게스트 목록: owner_id/user_id/ownerId/uid 잔류 항목은 제외하고 정상 게스트 문서만 표시',
    g1.map((d) => d.id).join(',') === 'loc-g1' && E2.B.state.docsSync === 'guest', g1.map((d) => d.id).join(','));
  E2.el('fTaskName').value = '게스트 새 작업';
  E2.el('fDocNo').value = 'G-2';
  E2.el('fRev').value = '0';
  E2.el('svDocNo').value = 'G-2';
  E2.el('svRev').textContent = '0';
  E2.JSA.debugApplyResult(makeApplyResult('게스트 새 작업'), { model: 'mock' }, 'simple');
  await E2.B.doSave();
  const stored = JSON.parse(ls2.getItem('hse.jsa.docs.v1'));
  const savedLocal = stored.find((d) => d.meta && d.meta.taskName === '게스트 새 작업');
  const savedLocalId = savedLocal ? savedLocal.id : '__missing__';
  const storedResidues = stored.filter((d) => d.id.startsWith('res-'));
  /* FIX04 ③ — 차단된 소유자 잔류 항목은 화면 목록에서만 숨기고 LS_DOCS 원본은 그대로 보존한다(삭제·변형 금지). */
  check('게스트 저장 후에도 차단된 소유자 잔류 항목 4건은 원문 그대로 LS_DOCS에 보존된다(삭제·변형 없음)',
    storedResidues.length === 4 && JSON.stringify(storedResidues) === JSON.stringify(residues),
    storedResidues.map((d) => d.id).join(','));
  check('게스트 저장은 신규 게스트 레코드(무소유자)만 추가하고 기존 게스트 문서·잔류 항목을 보존한다',
    !!savedLocal && !['ownerId', 'owner_id', 'user_id', 'uid'].some((k) => Object.prototype.hasOwnProperty.call(savedLocal, k)) &&
    stored.some((d) => d.id === 'loc-g1') && stored.length === 6,
    stored.map((d) => d.id).join(','));
  const g2 = await E2.B.loadDocs();
  check('게스트 목록은 신규 저장 문서+정상 게스트만 — A 잔류 미표시',
    g2.map((d) => d.id).sort().join(',') === ['loc-g1', savedLocalId].sort().join(','), g2.map((d) => d.id).join(','));
  await E2.B.deleteRec(g2.find((d) => d.id === 'loc-g1'));
  const stored2 = JSON.parse(ls2.getItem('hse.jsa.docs.v1'));
  const stored2Residues = stored2.filter((d) => d.id.startsWith('res-'));
  check('게스트 삭제 뒤에도 차단된 소유자 잔류 항목 4건은 원문 그대로 보존되고 삭제한 게스트 문서만 빠진다',
    stored2Residues.length === 4 && JSON.stringify(stored2Residues) === JSON.stringify(residues) &&
    stored2.every((d) => d.id !== 'loc-g1') && stored2.some((d) => d.id === savedLocalId) && stored2.length === 5,
    stored2.map((d) => d.id).join(','));
  const recWithOwner = { meta: { docNo: 'G-9', rev: '0', taskName: '게스트 직접 저장' }, flow: [], items: [{ phase: '1. 작업전', task: '단계', hazard: '위험', measure: '대책' }], media: [], workflow: {}, detailLevel: 'simple', status: 'draft', basis: 'text', ownerId: UID_A, owner_id: UID_A, user_id: UID_A };
  const savedGuest = await E2.B.saveDoc(recWithOwner, 'insert');
  const stored3 = JSON.parse(ls2.getItem('hse.jsa.docs.v1'));
  const rec3 = stored3.find((d) => d.id === savedGuest.id);
  check('게스트 저장 시 입력 레코드에 남은 ownerId/owner_id/user_id 는 저장 전에 제거된다(게스트 레코드 무소유자)',
    !!rec3 && !['ownerId', 'owner_id', 'user_id', 'uid'].some((k) => Object.prototype.hasOwnProperty.call(rec3, k)) && rec3.meta.taskName === '게스트 직접 저장',
    rec3 && Object.keys(rec3).join(','));
}

/* ------------------------------------------------------------------ 20 */
section('20. 로그아웃 잠금 fail-closed — getSession resolved {error}·no sb 는 세션 없음 확정이 아니다 (Lily FIX04 ①)');
{
  const ls = makeLocalStorage();
  const sb = makeSupabase();
  sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-500', 'A 원격 작업'));
  sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-501', 'B 원격 작업'));
  const E = makeEnv({ localStorage: ls, supabase: sb });
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.el('fTaskName').value = 'A 잠금 캐시';
  E.el('fDocNo').value = 'HSE-JSA-2026-502';
  E.el('fRev').value = '0';
  E.el('svDocNo').value = 'HSE-JSA-2026-502';
  E.el('svRev').textContent = '0';
  E.JSA.debugApplyResult(makeApplyResult('A 잠금 캐시'), { model: 'mock' }, 'simple');
  await E.B.doSave();
  await E.B.loadDocs();
  const aCache = E.B.readOwnerCache(UID_A);
  check('전제: A 캐시·원격 문서가 보인다',
    aCache.length >= 1 && E.B.state.docs.some((d) => d.id === 'A-remote'), E.B.state.docs.map((d) => d.id).join(','));

  const realGet = sb.client.auth.getSession;
  // (a) Lily 재현: logout 잠금 → getSession 이 throw 아닌 resolved {data:{session:null}, error:{message}} 반환
  E.JSA.resetAccountView('logout', UID_A);
  let getErrCalls = 0;
  sb.client.auth.getSession = async () => { getErrCalls++; return { data: { session: null }, error: { message: 'mock getSession failure' } }; };
  await E.B.refreshSession();
  check('resolved {error} 는 세션 없음 확정이 아니다 — 로그아웃 잠금 유지·session null·accountUid null',
    getErrCalls === 1 && E.B.inTransition() === true && E.B.transitionGate.reason === 'logout' &&
    E.B.getSession() === null && E.B.currentUid() === '' && E.B.state.accountUid === null,
    'gate=' + E.B.inTransition() + ' uid=' + E.B.currentUid());
  const rErr = await E.B.loadDocs();
  check('resolved {error} 뒤 재진입 loadDocs 는 [] — A 문서 미표시', rErr.length === 0 && E.B.state.docs.length === 0);
  // 그 뒤 getSession 이 A 를 정상 반환해도 잠금 유지 — Lily 재현 시나리오([A-cache,A-secret] 재표시 차단)
  sb.client.auth.getSession = realGet;
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  const rErr2 = await E.B.loadDocs();
  check('resolved {error} 로 잠금이 풀리지 않아 이후 getSession A 응답에도 [A-cache,A-secret] 미표시',
    E.B.inTransition() === true && E.B.currentUid() === '' && rErr2.length === 0 && E.B.state.docs.length === 0 &&
    E.B.readOwnerCache(UID_A).length === aCache.length, rErr2.map((d) => d.id).join(','));
  // (b) 에러 없는 session:null 만 세션 없음 '확정' — 잠금 해제(게스트)
  sb.env.serverSession = null;
  await E.B.refreshSession();
  check('에러 없는 session:null 은 세션 없음 확정 — 잠금 해제(게스트)·A 캐시 보존',
    E.B.inTransition() === false && E.B.currentUid() === '' && E.B.state.accountUid === '' && E.B.readOwnerCache(UID_A).length === aCache.length);
  // (c) no sb — 로그아웃 잠금 중 서버 클라이언트 부재도 fail-closed
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  check('전제: A 재로그인 후 A 문서 표시', E.B.state.docs.some((d) => d.id === 'A-remote'));
  E.B.setSb(null);
  E.JSA.resetAccountView('logout', UID_A);
  await E.B.refreshSession();
  const rNoSb = await E.B.loadDocs();
  check('no sb(서버 클라이언트 부재)는 세션 없음 확정이 아니다 — 로그아웃 잠금 유지·A 미표시',
    E.B.inTransition() === true && E.B.getSession() === null && E.B.currentUid() === '' && rNoSb.length === 0 && E.B.state.docs.length === 0,
    'gate=' + E.B.inTransition() + ' uid=' + E.B.currentUid());
  E.B.setSb(sb.client);
  sb.env.serverSession = null;
  await E.B.refreshSession();
  check('sb 복구 후 에러 없는 session:null 확인 시에만 잠금 해제(게스트)',
    E.B.inTransition() === false && E.B.currentUid() === '' && E.B.state.accountUid === '');
  // (d) r.error 와 session 이 함께 있어도(부분 응답) 확정으로 보지 않는다
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.JSA.resetAccountView('logout', UID_A);
  const realGet2 = sb.client.auth.getSession;
  sb.client.auth.getSession = async () => ({ data: { session: sessionObj(UID_A) }, error: { message: 'partial failure' } });
  await E.B.refreshSession();
  check('session 과 error 가 함께 온 응답도 확인 실패로 취급 — 잠금 유지·A 미복원',
    E.B.inTransition() === true && E.B.getSession() === null && E.B.currentUid() === '');
  sb.client.auth.getSession = realGet2;
  sb.env.serverSession = null;
  await E.B.refreshSession();
  check('그 뒤 에러 없는 session:null 로만 해제', E.B.inTransition() === false && E.B.currentUid() === '');
}

/* ------------------------------------------------------------------ 21 */
section('21. loginIntent 에 기대 UID·세대(sessionSeq) 바인딩 — 느린 이전 getSession A 응답 무효화 (Lily FIX04 ②)');
{
  const ls = makeLocalStorage();
  const sb = makeSupabase();
  sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-520', 'A 원격 작업'));
  sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-521', 'B 원격 작업'));
  const E = makeEnv({ localStorage: ls, supabase: sb });
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.el('fTaskName').value = 'A 느린 세션 캐시';
  E.el('fDocNo').value = 'HSE-JSA-2026-522';
  E.el('fRev').value = '0';
  E.el('svDocNo').value = 'HSE-JSA-2026-522';
  E.el('svRev').textContent = '0';
  E.JSA.debugApplyResult(makeApplyResult('A 느린 세션 캐시'), { model: 'mock' }, 'simple');
  await E.B.doSave();
  await E.B.loadDocs();
  const aCache = E.B.readOwnerCache(UID_A);
  check('전제: A 원격·캐시 문서 표시',
    E.B.state.docs.some((d) => d.id === 'A-remote') && aCache.length >= 1 && E.B.state.docs.some((d) => d.id === aCache[0].id),
    E.B.state.docs.map((d) => d.id).join(','));

  // (a) Lily 재현: logout 잠금 → 느린 getSession A pending → onAccountChange('login',{previousUserId:'A',userId:'B'})
  E.JSA.resetAccountView('logout', UID_A);
  const gate = deferred();
  const realGet = sb.client.auth.getSession;
  let pendingCalls = 0;
  sb.client.auth.getSession = async () => {
    pendingCalls++;
    const snap = sb.env.serverSession;   /* 요청 시작 시점의 세션(A)을 붙잡는다 */
    if (pendingCalls === 1) { await gate.promise; return { data: { session: snap } }; }
    return { data: { session: sb.env.serverSession } };
  };
  const pending = E.B.refreshSession();   /* A 응답 대기(pending) */
  await tick(0);
  check('전제: 느린 getSession A 응답이 pending 상태다',
    pendingCalls === 1 && E.B.inTransition() === true && E.B.transitionGate.fromUid === UID_A);
  sb.env.serverSession = sessionObj(UID_B);
  E.JSA.onAccountChange('login', { previousUserId: UID_A, userId: UID_B });
  const gateAfterIntent = E.B.transitionGate;
  check('login 의도에 기대 UID(B)·새 의도 세대(intentSeq>0)·loginIntent=true 가 함께 묶인다',
    gateAfterIntent.loginIntent === true && gateAfterIntent.intentUid === UID_B && gateAfterIntent.intentSeq > 0,
    JSON.stringify({ uid: gateAfterIntent.intentUid, seq: gateAfterIntent.intentSeq }));
  gate.resolve();                          /* 이전 pending A 응답이 뒤늦게 도착 */
  const stale = await pending;
  check('stale A 응답은 세대 불일치로 무효화 — 잠금 유지·A 문서 미복원·session null',
    stale === null && E.B.inTransition() === true && E.B.currentUid() === '' && E.B.getSession() === null && E.B.state.docs.length === 0,
    'uid=' + E.B.currentUid() + ' docs=' + E.B.state.docs.length);
  const rStale = await E.B.loadDocs();
  check('stale 응답 직후 loadDocs 도 [] — [A-cache,A-secret] 미표시', rStale.length === 0 && E.B.state.docs.length === 0);
  await tick(40);                          /* syncAccountFromAuth 의 새 세션 조회(B) 완료 */
  const bDocs = await E.B.loadDocs();
  check('새 세대의 세션 조회가 기대 UID(B)와 일치할 때만 잠금 해제·B 문서만 표시',
    E.B.inTransition() === false && E.B.currentUid() === UID_B && E.B.state.docs.map((d) => d.id).join(',') === 'B-remote' &&
    bDocs.every((d) => d.id !== 'A-remote' && d.id !== aCache[0].id),
    E.B.currentUid() + ' / ' + bDocs.map((d) => d.id).join(','));
  sb.client.auth.getSession = realGet;

  // (b) 기대 UID 불일치 — 의도는 B 인데 authoritative 세션이 A
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  check('전제: A 재로그인 후 A 문서 표시', E.B.state.docs.some((d) => d.id === 'A-remote'));
  E.JSA.resetAccountView('logout', UID_A);
  E.JSA.onAccountChange('login', { previousUserId: UID_A, userId: UID_B });   /* 기대 UID B */
  await tick(40);                                                             /* 새 조회가 A 를 반환 */
  const rMis = await E.B.loadDocs();
  check('기대 UID(B)와 확인된 세션(A) 불일치 → 응답 무효화·잠금 유지·A 미복원',
    E.B.inTransition() === true && E.B.currentUid() === '' && E.B.getSession() === null && rMis.length === 0 && E.B.state.docs.length === 0,
    'uid=' + E.B.currentUid() + ' docs=' + rMis.map((d) => d.id).join(','));
  sb.env.serverSession = sessionObj(UID_B);
  await E.B.refreshSession();             /* 의도 세대 이후의 새 조회 — 이제 B 확인 */
  const rMis2 = await E.B.loadDocs();
  check('그 뒤 확인된 세션이 기대 UID(B)와 일치하면 잠금 해제·B 만 표시',
    E.B.inTransition() === false && E.B.currentUid() === UID_B && rMis2.some((d) => d.id === 'B-remote') && rMis2.every((d) => d.id !== 'A-remote'),
    rMis2.map((d) => d.id).join(','));

  // (c) 기대 UID 없는 login 의도(userId null)는 어떤 세션으로도 해제하지 않는다(fail-closed)
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.JSA.resetAccountView('logout', UID_A);
  E.JSA.onAccountChange('login', { previousUserId: UID_A, userId: null });
  await tick(40);
  const rNoExp = await E.B.loadDocs();
  check('기대 UID 없는 login 의도는 logout 잠금을 해제하지 않는다(fail-closed·A 미표시)',
    E.B.inTransition() === true && E.B.currentUid() === '' && E.B.getSession() === null && rNoExp.length === 0 && E.B.state.docs.length === 0);
  sb.env.serverSession = sessionObj(UID_B);
  await E.B.refreshSession();
  const rNoExp2 = await E.B.loadDocs();
  check('기대 UID 없는 의도는 B 세션이 확인돼도 자동 해제하지 않는다(명시적 기대 UID 필요)',
    E.B.inTransition() === true && E.B.currentUid() === '' && rNoExp2.length === 0);

  // (d) hse:account-changed 이벤트 경로도 같은 기대 UID·세대 바인딩을 적용한다
  E.B.bindAccountSyncListeners();
  sb.env.serverSession = sessionObj(UID_A);
  await E.B.refreshSession();
  await E.B.loadDocs();
  E.JSA.resetAccountView('logout', UID_A);
  sb.env.serverSession = sessionObj(UID_B);
  E.document.dispatchEvent(new E.window.CustomEvent('hse:account-changed', { detail: { reason: 'login', previousUserId: UID_A, userId: UID_B } }));
  await tick(40);
  const rEv = await E.B.loadDocs();
  check('hse:account-changed(login·userId B)도 기대 UID·세대를 묶어 B 세션 확인 후에만 해제',
    E.B.inTransition() === false && E.B.currentUid() === UID_B && rEv.some((d) => d.id === 'B-remote') && rEv.every((d) => d.id !== 'A-remote'),
    E.B.currentUid() + ' / ' + rEv.map((d) => d.id).join(','));
  E.JSA.resetAccountView('logout', UID_A);
  sb.env.serverSession = sessionObj(UID_B);
  E.document.dispatchEvent(new E.window.CustomEvent('hse:account-changed', { detail: { reason: 'login', previousUserId: UID_A, userId: UID_A } }));
  await tick(40);
  check('hse:account-changed 기대 UID(A)와 실제 세션(B) 불일치 → 해제하지 않는다',
    E.B.inTransition() === true && E.B.currentUid() === '');
}

/* ------------------------------------------------------------------ 22 */
section('22. FIX04 복합 이벤트 matrix + 상태 머신 invariant — 게이트 × 의도 × 세션 응답 (Lily FIX04 ①② 통합)');
{
  async function runCell(intentUid, mode) {
    const sb = makeSupabase();
    sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-700', 'A 원격'));
    sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-701', 'B 원격'));
    const E = makeEnv({ localStorage: makeLocalStorage(), supabase: sb });
    sb.env.serverSession = sessionObj(UID_A);
    await E.B.refreshSession();
    await E.B.loadDocs();
    E.el('fTaskName').value = 'A 매트릭스 캐시';
    E.el('fDocNo').value = 'HSE-JSA-2026-702';
    E.el('fRev').value = '0';
    E.el('svDocNo').value = 'HSE-JSA-2026-702';
    E.el('svRev').textContent = '0';
    E.el('svThumbs').checked = false;
    E.JSA.debugApplyResult(makeApplyResult('A 매트릭스 캐시'), { model: 'mock' }, 'simple');
    await E.B.doSave();
    await E.B.loadDocs();
    const client = sb.client;
    if (mode === 'session:null-ok') { sb.env.serverSession = null; }
    else if (mode === 'session:A') { sb.env.serverSession = sessionObj(UID_A); }
    else if (mode === 'session:B') { sb.env.serverSession = sessionObj(UID_B); }
    else if (mode === 'resolved-error') {
      client.auth.getSession = async () => ({ data: { session: null }, error: { message: 'mock getSession failure' } });
    } else if (mode === 'throw') {
      client.auth.getSession = async () => { throw new Error('mock getSession throw'); };
    } else if (mode === 'no-sb') {
      E.B.setSb(null);
    }
    E.JSA.resetAccountView('logout', UID_A);   /* logout 잠금 — fromUid A */
    if (intentUid === undefined) {
      await E.B.refreshSession();               /* 의도 없음 — 직접 세션 조회 */
    } else {
      E.JSA.onAccountChange('login', { previousUserId: UID_A, userId: intentUid });   /* 명시적 후속 로그인 의도 */
      await tick(40);                           /* syncAccountFromAuth 재조회 완료 대기 */
    }
    const locked = E.B.inTransition();
    const uid = E.B.currentUid();
    const sess = E.B.getSession();
    const docs = await E.B.loadDocs();
    return { locked, uid, sess, docs, ids: docs.map((d) => d.id).join(','), stateDocs: E.B.state.docs.length };
  }
  function invariant(label, r, expected) {
    /* 상태 머신 invariant
       · keep(잠금 유지): 게이트 active · currentUid '' · session null · loadDocs [] · state.docs 0
       · guest(해제): 게이트 inactive · uid '' · 세션 없음 확정 · 문서 없음
       · uid(해제): 게이트 inactive · uid === 기대 UID · 그 계정 문서만(다른 계정·잔류 문서 교차 없음) */
    const okLocked = r.locked === true && r.uid === '' && r.sess === null && r.docs.length === 0 && r.stateDocs === 0;
    const okGuest = r.locked === false && r.uid === '' && r.docs.every((d) => d.id !== 'A-remote' && d.id !== 'B-remote');
    const okUid = (u) => r.locked === false && r.uid === u &&
      r.docs.every((d) => !(u === UID_A ? d.id === 'B-remote' : d.id === 'A-remote')) &&
      r.docs.some((d) => d.id === (u === UID_A ? 'A-remote' : 'B-remote'));
    const ok = expected === 'keep' ? okLocked : (expected === 'guest' ? okGuest : okUid(expected));
    const expTxt = expected === 'keep' ? '잠금 유지·이전 계정 미복원·[]' : (expected === 'guest' ? '세션 없음 확정·게스트 해제' : '해제·기대 계정(' + expected.slice(-4) + ') 문서만');
    check(label + ' → ' + expTxt, ok, 'locked=' + r.locked + ' uid=' + r.uid + ' docs=' + r.ids);
  }
  // [의도 없음(logout 잠금)] × 6가지 세션 응답
  {
    const rows = [
      ['logout(의도 없음) + 에러 없는 session:null', undefined, 'session:null-ok', 'guest'],
      ['logout(의도 없음) + 이전 계정 A 응답', undefined, 'session:A', 'keep'],
      ['logout(의도 없음) + 다른 계정 B 응답', undefined, 'session:B', UID_B],
      ['logout(의도 없음) + resolved {error}', undefined, 'resolved-error', 'keep'],
      ['logout(의도 없음) + getSession throw', undefined, 'throw', 'keep'],
      ['logout(의도 없음) + no sb', undefined, 'no-sb', 'keep']
    ];
    for (const [label, intent, mode, exp] of rows) {
      const r = await runCell(intent, mode);
      invariant(label, r, exp);
    }
  }
  // [login 의도 기대 UID=B] × 6가지 세션 응답
  {
    const rows = [
      ['login 의도(B) + 확인된 B 응답', UID_B, 'session:B', UID_B],
      ['login 의도(B) + 이전 계정 A 응답(불일치)', UID_B, 'session:A', 'keep'],
      ['login 의도(B) + session:null', UID_B, 'session:null-ok', 'keep'],
      ['login 의도(B) + resolved {error}', UID_B, 'resolved-error', 'keep'],
      ['login 의도(B) + getSession throw', UID_B, 'throw', 'keep'],
      ['login 의도(B) + no sb', UID_B, 'no-sb', 'keep']
    ];
    for (const [label, intent, mode, exp] of rows) {
      const r = await runCell(intent, mode);
      invariant(label, r, exp);
    }
  }
  // [login 의도 기대 UID=A] — 이전 계정으로의 명시적 재로그인은 기대 UID 일치 시에만 해제
  {
    invariant('login 의도(A) + 확인된 A 응답(명시적 재로그인)', await runCell(UID_A, 'session:A'), UID_A);
    invariant('login 의도(A) + 다른 계정 B 응답(불일치)', await runCell(UID_A, 'session:B'), 'keep');
  }
  // [login 의도 기대 UID 없음(userId null)] — 어떤 세션으로도 해제 금지(fail-closed)
  {
    invariant('login 의도(기대 UID 없음) + A 응답', await runCell(null, 'session:A'), 'keep');
    invariant('login 의도(기대 UID 없음) + B 응답', await runCell(null, 'session:B'), 'keep');
  }
}

/* ------------------------------------------------------------------ 23 */
section('23. 게스트 저장소 비삭제 보존 — 차단된 소유자 잔류 문서는 게스트 save/delete 로도 삭제·승계하지 않는다 (Lily FIX04 ③)');
{
  const ls = makeLocalStorage();
  const res = (id, extra) => Object.assign({ id, origin: 'local', meta: { docNo: id, rev: '0', taskName: 'A 잔류 ' + id }, flow: [], items: [], media: [], workflow: {}, status: 'draft', createdAt: '2026-12-23T00:00:00.000Z', updatedAt: '2026-12-23T00:00:00.000Z' }, extra);
  const g1 = { id: 'loc-g1', origin: 'local', meta: { docNo: 'G-1', rev: '0', taskName: '게스트 1' }, flow: [], items: [], media: [], workflow: {}, status: 'draft', createdAt: '2026-12-23T00:00:00.000Z', updatedAt: '2026-12-23T00:00:00.000Z' };
  const residues = [res('res-a', { owner_id: UID_A }), res('res-b', { user_id: UID_A, ownerId: UID_A }), res('res-c', { uid: UID_B }), res('res-d', { ownerId: UID_A })];
  const original = [g1].concat(residues);
  ls.setItem('hse.jsa.docs.v1', JSON.stringify(original));
  const sb = makeSupabase();
  const E = makeEnv({ localStorage: ls, supabase: sb });
  sb.env.serverSession = null;
  await E.B.refreshSession();

  const g = await E.B.loadDocs();
  check('게스트 목록은 소유자 잔류 4건을 숨기고 정상 게스트 문서만 표시(loadDocs 는 읽기만 한다)',
    g.map((d) => d.id).join(',') === 'loc-g1' && JSON.parse(ls.getItem('hse.jsa.docs.v1')).length === 5 &&
    JSON.stringify(JSON.parse(ls.getItem('hse.jsa.docs.v1')).slice(1)) === JSON.stringify(residues),
    g.map((d) => d.id).join(','));
  check('readGuestDocs() 도 잔류 4건을 제외한 게스트 문서만 반환·저장소 원본 불변',
    E.B.readGuestDocs().map((d) => d.id).join(',') === 'loc-g1' && JSON.parse(ls.getItem('hse.jsa.docs.v1')).length === 5);

  // (a) 게스트 저장(doSave) — 잔류 문서 원문 그대로 보존 + 게스트 문서만 ID 기준 merge
  E.el('fTaskName').value = '게스트 신규 저장';
  E.el('fDocNo').value = 'G-2';
  E.el('fRev').value = '0';
  E.el('svDocNo').value = 'G-2';
  E.el('svRev').textContent = '0';
  E.el('svThumbs').checked = false;
  E.JSA.debugApplyResult(makeApplyResult('게스트 신규 저장'), { model: 'mock' }, 'simple');
  await E.B.doSave();
  const afterSave = JSON.parse(ls.getItem('hse.jsa.docs.v1'));
  const afterResidues = afterSave.filter((d) => d.id.startsWith('res-'));
  check('게스트 저장 후 차단된 잔류 4건이 원문 그대로 보존된다(삭제·승계·변형 0)',
    afterResidues.length === 4 && JSON.stringify(afterResidues) === JSON.stringify(residues),
    afterResidues.map((d) => d.id).join(','));
  check('게스트 저장은 게스트 문서만 추가·갱신한다(기존 loc-g1 유지 + 신규 저장분)',
    afterSave.length === 6 && afterSave.some((d) => d.id === 'loc-g1') &&
    afterSave.some((d) => d.meta && d.meta.taskName === '게스트 신규 저장' && !('ownerId' in d) && !('owner_id' in d) && !('user_id' in d) && !('uid' in d)),
    afterSave.map((d) => d.id).join(','));

  // (b) 같은 문서 재저장(갱신) — 같은 ID 로 merge, 잔류 문서와 다른 게스트 문서 보존
  const savedRec = afterSave.find((d) => d.meta && d.meta.taskName === '게스트 신규 저장');
  const savedId = savedRec.id;
  const upd = Object.assign({}, savedRec, { meta: Object.assign({}, savedRec.meta, { taskName: '게스트 갱신' }) });
  await E.B.saveDoc(upd, 'update');
  const afterUpd = JSON.parse(ls.getItem('hse.jsa.docs.v1'));
  check('게스트 재저장은 같은 ID 레코드만 갱신하고 잔류 4건·loc-g1 은 그대로다',
    afterUpd.filter((d) => d.id.startsWith('res-')).length === 4 &&
    JSON.stringify(afterUpd.filter((d) => d.id.startsWith('res-'))) === JSON.stringify(residues) &&
    afterUpd.filter((d) => d.id === savedId).length === 1 && afterUpd.some((d) => d.id === 'loc-g1') && afterUpd.length === 6,
    afterUpd.map((d) => d.id).join(','));

  // (c) 게스트 삭제 — 그 게스트 ID 만 제거, 잔류 문서 보존
  const currentGuest = afterUpd.find((d) => d.id === 'loc-g1');
  await E.B.deleteRec(currentGuest);
  const afterDel = JSON.parse(ls.getItem('hse.jsa.docs.v1'));
  check('게스트 삭제는 그 게스트 ID 만 삭제하고 잔류 4건·다른 게스트 문서는 원문 그대로 보존한다',
    afterDel.every((d) => d.id !== 'loc-g1') && afterDel.some((d) => d.id === savedId) &&
    afterDel.filter((d) => d.id.startsWith('res-')).length === 4 &&
    JSON.stringify(afterDel.filter((d) => d.id.startsWith('res-'))) === JSON.stringify(residues) && afterDel.length === 5,
    afterDel.map((d) => d.id).join(','));

  // (d) 잔류 문서 ID 로 삭제를 시도해도 차단된 원본 레코드는 지우지 않는다
  await E.B.deleteRec({ id: 'res-a', origin: 'local' });
  const afterDelRes = JSON.parse(ls.getItem('hse.jsa.docs.v1'));
  check('차단된 잔류 문서 ID 로 deleteRec 을 호출해도 원본 레코드는 삭제되지 않는다(임의 삭제 금지)',
    afterDelRes.some((d) => d.id === 'res-a') &&
    JSON.stringify(afterDelRes.filter((d) => d.id.startsWith('res-'))) === JSON.stringify(residues) && afterDelRes.length === 5,
    afterDelRes.map((d) => d.id).join(','));

  // (e) 게스트 저장 상한(maxLocalDocs) — 게스트 문서에만 적용, 잔류 문서는 상한과 무관하게 보존
  const ls2 = makeLocalStorage();
  const many = [];
  for (let i = 0; i < 5; i++) many.push({ id: 'loc-m' + i, origin: 'local', meta: { docNo: 'M-' + i, rev: '0', taskName: '게스트 ' + i }, flow: [], items: [], media: [], workflow: {}, status: 'draft', createdAt: '2026-12-23T00:00:0' + i + '.000Z', updatedAt: '2026-12-23T00:00:0' + i + '.000Z' });
  ls2.setItem('hse.jsa.docs.v1', JSON.stringify(many.concat(residues)));
  const E3 = makeEnv({ localStorage: ls2, supabase: makeSupabase() });
  E3.sb.env.serverSession = null;
  await E3.B.refreshSession();
  // CFG.maxLocalDocs(80) 보다 큰 게스트 목록을 만들기 위해 엔진 상한을 직접 낮추지 않고, 상한 초과분만 게스트에서 잘리는지 저장 결과로는 확인하지 않는다
  // 대신 잔류 문서는 게스트 저장 뒤에도 항상 보존됨을 확인한다(상한 로직은 게스트 배열에만 적용되도록 코드 계약으로 분리).
  E3.el('fTaskName').value = '게스트 상한 시험';
  E3.el('fDocNo').value = 'M-99';
  E3.el('fRev').value = '0';
  E3.el('svDocNo').value = 'M-99';
  E3.el('svRev').textContent = '0';
  E3.el('svThumbs').checked = false;
  E3.JSA.debugApplyResult(makeApplyResult('게스트 상한 시험'), { model: 'mock' }, 'simple');
  await E3.B.doSave();
  const afterMany = JSON.parse(ls2.getItem('hse.jsa.docs.v1'));
  check('게스트 저장 뒤에도 잔류 4건은 원문 그대로 보존되고 게스트 문서 5건+신규 1건이 모두 남는다(상한 80 이하)',
    afterMany.filter((d) => d.id.startsWith('res-')).length === 4 &&
    JSON.stringify(afterMany.filter((d) => d.id.startsWith('res-'))) === JSON.stringify(residues) &&
    afterMany.filter((d) => d.id.startsWith('loc-')).length === 6, afterMany.map((d) => d.id).join(','));
}

/* ------------------------------------------------------------------ 24 */
section('24. getSession 응답 엄격 판정 — 명시적 null 만 확정 게스트, 누락·malformed 는 failed (Lily FIX05 ②)');
{
  const E0 = makeEnv({ localStorage: makeLocalStorage(), supabase: makeSupabase() });
  const C = E0.B.classifySessionResult;
  const cls = (r) => { const x = C(r); return x.kind + (x.ok ? ':ok' : ':fail') + (x.uid ? (':' + x.uid) : ''); };
  check('명시적 {session:null, error:null} → guest 확정', cls({ data: { session: null }, error: null }) === 'guest:ok');
  check('세션 객체 + user.id → member 확정', cls({ data: { session: sessionObj(UID_A) }, error: null }) === 'member:ok:' + UID_A);
  const malformedCases = [
    ['{data:{}} — session 키 누락', { data: {}, error: null }],
    ['{data:{session:undefined}}', { data: { session: undefined }, error: null }],
    ['{data:{session:{user:{}}}} — user.id 누락', { data: { session: { user: {} } }, error: null }],
    ['{data:{session:{user:{id:""}}}} — 빈 user.id', { data: { session: { user: { id: '' } } }, error: null }],
    ['{data:{session:{user:{id:null}}}}', { data: { session: { user: { id: null } } }, error: null }],
    ['{data:{session:{user:null}}}', { data: { session: { user: null } }, error: null }],
    ['{data:{session:{}}}', { data: { session: {} }, error: null }],
    ['{data:{session:"x"}} — 비객체 세션', { data: { session: 'x' }, error: null }],
    ['{data:{session:[]}} — 배열 세션', { data: { session: [] }, error: null }],
    ['{data:null}', { data: null, error: null }],
    ['{data:[]}', { data: [], error: null }],
    ['응답 null', null],
    ['응답 undefined', undefined],
    ['error 동반({session:null, error})', { data: { session: null }, error: { message: 'x' } }],
    ['error 동반(session A + error)', { data: { session: sessionObj(UID_A) }, error: { message: 'partial' } }]
  ];
  for (const [label, r] of malformedCases) check('malformed → failed: ' + label, C(r).ok === false && C(r).kind === 'failed' && C(r).uid === '');

  /* 로그아웃 잠금 뒤 malformed 반환 — 확정 게스트로 오인해 잠금이 풀리지 않는다 + 이후 A 응답에도 A 문서 미복원 */
  for (const [label, payload] of [
    ['{data:{}}', { data: {}, error: null }],
    ['{data:{session:{user:{}}}}', { data: { session: { user: {} } }, error: null }],
    ['{data:{session:{user:{id:""}}}}', { data: { session: { user: { id: '' } } }, error: null }],
    ['{data:{session:"x"}}', { data: { session: 'x' }, error: null }],
    ['{data:null}', { data: null, error: null }],
    ['{data:[]}', { data: [], error: null }]
  ]) {
    const sb = makeSupabase();
    sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-800', 'A 원격'));
    const E = makeEnv({ localStorage: makeLocalStorage(), supabase: sb });
    sb.env.serverSession = sessionObj(UID_A);
    await E.B.refreshSession(); await E.B.loadDocs();
    E.el('fTaskName').value = 'A malformed 캐시'; E.el('fDocNo').value = 'HSE-JSA-2026-801'; E.el('fRev').value = '0';
    E.el('svDocNo').value = 'HSE-JSA-2026-801'; E.el('svRev').textContent = '0'; E.el('svThumbs').checked = false;
    E.JSA.debugApplyResult(makeApplyResult('A malformed 캐시'), { model: 'mock' }, 'simple');
    await E.B.doSave(); await E.B.loadDocs();
    const realGet = sb.client.auth.getSession;
    E.JSA.resetAccountView('logout', UID_A);
    sb.client.auth.getSession = async () => payload;
    const s1 = await E.B.refreshSession();
    const r1 = await E.B.loadDocs();
    check('logout 잠금 + getSession ' + label + ' → failed·잠금 유지·A 미표시',
      s1 === null && E.B.inTransition() === true && E.B.getAuthState() === 'failed' && E.B.getSession() === null &&
      E.B.currentUid() === '' && r1.length === 0 && E.B.state.docs.length === 0,
      'state=' + E.B.getAuthState() + ' locked=' + E.B.inTransition());
    sb.client.auth.getSession = realGet;
    sb.env.serverSession = sessionObj(UID_A);
    await E.B.refreshSession();
    const r2 = await E.B.loadDocs();
    check('  그 뒤 A 응답에도 잠금 유지·A 문서 재표시 없음 (' + label + ')',
      E.B.inTransition() === true && r2.length === 0 && E.B.state.docs.length === 0 && E.B.getSession() === null);
    sb.env.serverSession = null;
    await E.B.refreshSession();
    check('  그 뒤 명시적 session:null 이 와야만 잠금 해제(확정 게스트) (' + label + ')',
      E.B.inTransition() === false && E.B.getAuthState() === 'guest' && E.B.currentUid() === '' && E.B.state.accountUid === '');
  }

  /* switch(기대 UID B) 잠금 중 malformed → 잠금 유지, 이후 B 가 확인돼야 해제 */
  {
    const sb = makeSupabase();
    sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-810', 'A 원격'));
    sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-811', 'B 원격'));
    const E = makeEnv({ localStorage: makeLocalStorage(), supabase: sb });
    sb.env.serverSession = sessionObj(UID_A);
    await E.B.refreshSession(); await E.B.loadDocs();
    const realGet = sb.client.auth.getSession;
    sb.client.auth.getSession = async () => ({ data: {}, error: null });
    E.JSA.onAccountChange('switch', { previousUserId: UID_A, userId: UID_B });
    await tick(40);
    const r1 = await E.B.loadDocs();
    check('switch(기대 B) 잠금 + malformed {data:{}} → 잠금 유지·failed·A/B 미표시',
      E.B.inTransition() === true && E.B.getAuthState() === 'failed' && E.B.currentUid() === '' && r1.length === 0 && E.B.state.docs.length === 0);
    sb.client.auth.getSession = realGet;
    sb.env.serverSession = sessionObj(UID_B);
    await E.B.refreshSession();
    const r2 = await E.B.loadDocs();
    check('  그 뒤 확인된 B 응답에만 잠금 해제·B 문서만 표시',
      E.B.inTransition() === false && E.B.getAuthState() === 'member' && E.B.currentUid() === UID_B &&
      r2.map((d) => d.id).join(',') === 'B-remote', r2.map((d) => d.id).join(','));
  }

  /* 전환 밖(평상시 확인) malformed — 확정 게스트로 내리지 않고 이전 확인 계정 상태를 유지 */
  {
    const sb = makeSupabase();
    sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-820', 'A 원격'));
    const E = makeEnv({ localStorage: makeLocalStorage(), supabase: sb });
    sb.env.serverSession = sessionObj(UID_A);
    await E.B.refreshSession();
    check('전제: A 확정 회원 상태', E.B.getAuthState() === 'member' && E.B.currentUid() === UID_A);
    const realGet = sb.client.auth.getSession;
    sb.client.auth.getSession = async () => ({ data: {}, error: null });
    await E.B.refreshSession();
    check('평상시 malformed → authState failed·이전 세션 A 비노출·잠금',
      E.B.getAuthState() === 'failed' && E.B.currentUid() === '' && !E.B.getSession() && E.B.state.accountUid === null && E.B.inTransition(),
      'state=' + E.B.getAuthState() + ' uid=' + E.B.currentUid());
    sb.client.auth.getSession = realGet;
    sb.env.serverSession = null;
    await E.B.refreshSession();
    check('  그 뒤 명시적 session:null → 확정 게스트로 전환', E.B.getAuthState() === 'guest' && E.B.currentUid() === '' && E.B.state.accountUid === '');
  }

  /* 코드 계약 — 명시적 null 만 게스트 확정, `r.data.session || null` 같은 관대한 폴백 없음 */
  check('jsa.js getSession 판정은 hasOwnProperty(r.data,"session") + session === null 만 guest 로 본다',
    /hasOwnProperty\.call\(r\.data,\s*'session'\)/.test(JSA_RAW) && /if \(s === null\) return \{ ok: true, kind: 'guest'/.test(JSA_RAW));
  check('jsa.js 에 `r.data.session || null` 형태의 관대한 폴백이 없다', !/r\.data\.session\s*\|\|\s*null/.test(JSA_RAW));
  check('jsa.js 전환 해제는 모든 reason 공통 decideTransition 으로만 판정한다(logout 전용 분기 제거)',
    /decideTransition\(res, transitionGate\)/.test(JSA_RAW) && !/transitionGate\.reason === 'logout'\)\s*\{/.test(JSA_RAW));
}

/* ------------------------------------------------------------------ 25 */
section('25. switch/login (logout 없이) 기대 UID + 세대 검증 — 이전 A stale 응답 무효화 (Lily FIX05 ①)');
{
  // (a) Lily 재현: logout 없이 switch(A→B) → getSession A(stale) 반환 → 잠금 유지·A 미표시
  {
    const sb = makeSupabase();
    sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-830', 'A 원격'));
    sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-831', 'B 원격'));
    const E = makeEnv({ localStorage: makeLocalStorage(), supabase: sb });
    sb.env.serverSession = sessionObj(UID_A);
    await E.B.refreshSession(); await E.B.loadDocs();
    E.el('fTaskName').value = 'A switch 캐시'; E.el('fDocNo').value = 'HSE-JSA-2026-832'; E.el('fRev').value = '0';
    E.el('svDocNo').value = 'HSE-JSA-2026-832'; E.el('svRev').textContent = '0'; E.el('svThumbs').checked = false;
    E.JSA.debugApplyResult(makeApplyResult('A switch 캐시'), { model: 'mock' }, 'simple');
    await E.B.doSave(); await E.B.loadDocs();
    const aCache = E.B.readOwnerCache(UID_A);
    check('전제: A 원격·캐시 문서 표시', E.B.state.docs.some((d) => d.id === 'A-remote') && E.B.state.docs.some((d) => d.id === aCache[0].id));

    sb.env.serverSession = sessionObj(UID_A);   // 서버(세션 저장소)가 아직 이전 A 를 반환하는 상황
    const gate = E.B.transitionGate;
    E.JSA.onAccountChange('switch', { previousUserId: UID_A, userId: UID_B });
    check('switch 통지 즉시 잠금·reason=switch·기대 UID(B)·fromUid(A)·세대 기록',
      E.B.inTransition() === true && gate.reason === 'switch' && gate.expectation === 'uid' && gate.intentUid === UID_B &&
      gate.fromUid === UID_A && gate.intentSeq > 0 && E.B.state.docs.length === 0,
      JSON.stringify({ reason: gate.reason, ex: gate.expectation, uid: gate.intentUid, from: gate.fromUid }));
    await tick(40);   // syncAccountFromAuth 재조회가 A 를 반환
    const rOld = await E.B.loadDocs();
    check('logout 없이 switch 뒤 getSession A 반환 → 잠금 유지·session null·A 문서 재표시 없음 (Lily 재현)',
      E.B.inTransition() === true && E.B.getSession() === null && E.B.currentUid() === '' && E.B.state.accountUid === null &&
      rOld.length === 0 && E.B.state.docs.length === 0 && E.B.state.authState === 'transition',
      'locked=' + E.B.inTransition() + ' docs=' + rOld.map((d) => d.id).join(','));
    await E.B.refreshSession();
    check('  switch 잠금 중 직접 refreshSession 도 A 응답이면 잠금 유지', E.B.inTransition() === true && E.B.currentUid() === '' && E.B.state.docs.length === 0);
    sb.env.serverSession = sessionObj(UID_B);
    await E.B.refreshSession();
    const rB = await E.B.loadDocs();
    check('  확인된 authoritative UID 가 기대 UID(B)와 일치할 때만 잠금 해제·B 문서만 표시',
      E.B.inTransition() === false && E.B.state.authState === 'member' && E.B.currentUid() === UID_B &&
      rB.map((d) => d.id).join(',') === 'B-remote' && rB.every((d) => d.id !== 'A-remote' && d.id !== aCache[0].id),
      E.B.currentUid() + ' / ' + rB.map((d) => d.id).join(','));
  }

  // (b) switch 잠금 중 느린 pending getSession A 응답(전환 전 시작) → 세대 불일치로 무효화
  {
    const sb = makeSupabase();
    sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-840', 'A 원격'));
    sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-841', 'B 원격'));
    const E = makeEnv({ localStorage: makeLocalStorage(), supabase: sb });
    sb.env.serverSession = sessionObj(UID_A);
    await E.B.refreshSession(); await E.B.loadDocs();
    const dGate = deferred();
    const realGet = sb.client.auth.getSession;
    let calls = 0;
    sb.client.auth.getSession = async () => {
      calls++;
      const snap = sb.env.serverSession;
      if (calls === 1) { await dGate.promise; return { data: { session: snap } }; }
      return { data: { session: sb.env.serverSession } };
    };
    const pending = E.B.refreshSession();   // 전환 전 시작된 A 조회
    await tick(0);
    check('전제: 전환 전 시작된 getSession A 가 pending', calls === 1 && E.B.inTransition() === false);
    sb.env.serverSession = sessionObj(UID_B);
    E.JSA.onAccountChange('switch', { previousUserId: UID_A, userId: UID_B });   // logout 없이 switch
    dGate.resolve();
    const stale = await pending;
    check('전환 전 시작된 stale A 응답은 세대 불일치로 무효화 — 잠금 유지·A 미복원',
      stale === null && E.B.inTransition() === true && E.B.getSession() === null && E.B.currentUid() === '' && E.B.state.docs.length === 0);
    sb.client.auth.getSession = realGet;
    await tick(40);
    const rB2 = await E.B.loadDocs();
    check('  새 세대의 B 조회가 기대 UID 와 일치하면 해제·B 만 표시',
      E.B.inTransition() === false && E.B.currentUid() === UID_B && rB2.map((d) => d.id).join(',') === 'B-remote');
  }

  // (c) login(로그아웃 없이)도 같은 기대 UID·세대 규칙
  {
    const sb = makeSupabase();
    sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-850', 'A 원격'));
    sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-851', 'B 원격'));
    const E = makeEnv({ localStorage: makeLocalStorage(), supabase: sb });
    sb.env.serverSession = sessionObj(UID_A);
    await E.B.refreshSession(); await E.B.loadDocs();
    sb.env.serverSession = sessionObj(UID_A);
    E.JSA.onAccountChange('login', { previousUserId: UID_A, userId: UID_B });
    await tick(40);
    const rLoginOld = await E.B.loadDocs();
    check('logout 없이 login(기대 B) 뒤 A 응답 → 잠금 유지·A 미표시',
      E.B.inTransition() === true && E.B.currentUid() === '' && rLoginOld.length === 0 && E.B.state.docs.length === 0);
    sb.env.serverSession = sessionObj(UID_B);
    await E.B.refreshSession();
    const rLoginB = await E.B.loadDocs();
    check('  login(기대 B) + 확인된 B → 해제·B 문서만', E.B.inTransition() === false && E.B.currentUid() === UID_B && rLoginB.map((d) => d.id).join(',') === 'B-remote');
  }

  // (d) switch 인데 detail.userId 가 null → 기대 UID 없음(fail-closed): 어떤 세션으로도 자동 해제 금지
  {
    const sb = makeSupabase();
    sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-860', 'A 원격'));
    sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-861', 'B 원격'));
    const E = makeEnv({ localStorage: makeLocalStorage(), supabase: sb });
    sb.env.serverSession = sessionObj(UID_A);
    await E.B.refreshSession(); await E.B.loadDocs();
    sb.env.serverSession = sessionObj(UID_B);
    E.JSA.onAccountChange('switch', { previousUserId: UID_A, userId: null });
    await tick(40);
    check('switch(detail.userId null) → expectation empty(fail-closed)·B 가 확인돼도 자동 해제 안 함',
      E.B.inTransition() === true && E.B.currentUid() === '' && E.B.transitionGate.expectation === 'empty' && E.B.state.docs.length === 0);
    E.JSA.resetAccountView('logout', UID_A);
    await E.B.refreshSession();
    check('  그 뒤 명시적 logout 잠금 + 다른 계정 B 확인으로만 해제', E.B.inTransition() === false && E.B.currentUid() === UID_B);
  }

  // (e) logout 잠금 뒤 detail 없는 레거시 login 통지 — 기대 UID 부재 → fail-closed
  {
    const sb = makeSupabase();
    sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-870', 'A 원격'));
    sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-871', 'B 원격'));
    const E = makeEnv({ localStorage: makeLocalStorage(), supabase: sb });
    sb.env.serverSession = sessionObj(UID_A);
    await E.B.refreshSession(); await E.B.loadDocs();
    E.JSA.resetAccountView('logout', UID_A);
    E.JSA.onAccountChange('login');
    await tick(40);
    const r1 = await E.B.loadDocs();
    check('logout 잠금 뒤 detail 없는 레거시 login 통지는 기대 UID 부재로 잠금 유지(fail-closed)',
      E.B.inTransition() === true && E.B.currentUid() === '' && r1.length === 0 && E.B.state.docs.length === 0);
    E.JSA.resetAccountView('logout', UID_A);
    sb.env.serverSession = sessionObj(UID_B);
    await E.B.refreshSession();
    const r2 = await E.B.loadDocs();
    check('  같은 잠금에서도 logout 후 다른 계정 B 확인은 해제(기존 규칙 유지)',
      E.B.inTransition() === false && E.B.currentUid() === UID_B && r2.map((d) => d.id).join(',') === 'B-remote');
  }
}

/* ------------------------------------------------------------------ 26 */
section('26. FIX05 복합 matrix — login/switch/logout/storage/reload × 정상/old/other/null/error/no-client/malformed + 중복·뒤늦은 이벤트 + 게스트 보존·차단');
{
  const MODES = ['other', 'old', 'null', 'error', 'no-client', 'malformed-empty', 'malformed-nouser', 'throw'];

  function applyMode(sb, E, mode, fresh) {
    const realGet = sb.client.auth.getSession;
    if (mode === 'other') sb.env.serverSession = sessionObj(UID_B);
    else if (mode === 'old') sb.env.serverSession = sessionObj(UID_A);
    else if (mode === 'null') sb.env.serverSession = null;
    else if (mode === 'error') sb.client.auth.getSession = async () => ({ data: { session: null }, error: { message: 'mock getSession failure' } });
    else if (mode === 'no-client') { if (fresh) E.B.forceNoClient(); else E.B.setSb(null); }
    else if (mode === 'malformed-empty') sb.client.auth.getSession = async () => ({ data: {}, error: null });
    else if (mode === 'malformed-nouser') sb.client.auth.getSession = async () => ({ data: { session: { user: {} } }, error: null });
    else if (mode === 'throw') sb.client.auth.getSession = async () => { throw new Error('mock getSession throw'); };
    return realGet;
  }

  function seedDocsInto(ls) {
    const g1 = { id: 'loc-g1', origin: 'local', meta: { docNo: 'G-1', rev: '0', taskName: '게스트 문서' }, flow: [], items: [], media: [], workflow: {}, status: 'draft', createdAt: '2026-12-23T00:00:00.000Z', updatedAt: '2026-12-23T00:00:00.000Z' };
    const residue = Object.assign({ id: 'res-x', origin: 'local', meta: { docNo: 'RX', rev: '0', taskName: '차단 잔류' }, flow: [], items: [], media: [], workflow: {}, status: 'draft', createdAt: '2026-12-23T00:00:00.000Z', updatedAt: '2026-12-23T00:00:00.000Z' }, { owner_id: UID_A });
    ls.setItem('hse.jsa.docs.v1', JSON.stringify([g1, residue]));
    return ls.getItem('hse.jsa.docs.v1');
  }
  async function fillAndSave(E, title, docNo) {
    E.el('fTaskName').value = title; E.el('fDocNo').value = docNo; E.el('fRev').value = '0';
    E.el('svDocNo').value = docNo; E.el('svRev').textContent = '0'; E.el('svThumbs').checked = false;
    E.JSA.debugApplyResult(makeApplyResult(title), { model: 'mock' }, 'simple');
    await E.B.doSave();
  }
  async function seedA() {
    const ls = makeLocalStorage();
    const guestOriginal = seedDocsInto(ls);
    const sb = makeSupabase();
    sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-900', 'A 원격'));
    sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-901', 'B 원격'));
    const E = makeEnv({ localStorage: ls, supabase: sb });
    E.B.bindAccountSyncListeners();
    sb.env.serverSession = sessionObj(UID_A);
    await E.B.refreshSession(); await E.B.loadDocs();
    await fillAndSave(E, 'A 매트릭스 캐시', 'HSE-JSA-2026-902');
    await E.B.loadDocs();
    return { ls, sb, E, guestOriginal };
  }
  async function fireTransition(kind, sb, E) {
    if (kind === 'login') E.JSA.onAccountChange('login', { previousUserId: UID_A, userId: UID_B });
    else if (kind === 'switch') E.JSA.onAccountChange('switch', { previousUserId: UID_A, userId: UID_B });
    else if (kind === 'logout') E.JSA.resetAccountView('logout', UID_A);
    else if (kind === 'storage') (E.winListeners['storage'] || []).forEach((fn) => fn({ key: 'sb-brvimcswnwizbmipukpe-auth-token', newValue: 'x' }));
  }
  async function outcome(E) {
    const docs = await E.B.loadDocs();
    return { locked: E.B.inTransition(), uid: E.B.currentUid(), auth: E.B.getAuthState(), sess: E.B.getSession(), docs, ids: docs.map((d) => d.id).join(',') };
  }

  const rows = {
    login: {
      other: ['member', UID_B], old: ['keep'], null: ['keep'], error: ['keep'], 'no-client': ['keep'],
      'malformed-empty': ['keep'], 'malformed-nouser': ['keep'], throw: ['keep']
    },
    switch: {
      other: ['member', UID_B], old: ['keep'], null: ['keep'], error: ['keep'], 'no-client': ['keep'],
      'malformed-empty': ['keep'], 'malformed-nouser': ['keep'], throw: ['keep']
    },
    logout: {
      other: ['member', UID_B], old: ['keep'], null: ['guest'], error: ['keep'], 'no-client': ['keep'],
      'malformed-empty': ['keep'], 'malformed-nouser': ['keep'], throw: ['keep']
    },
    storage: {
      other: ['member', UID_B], old: ['keep'], null: ['guest'], error: ['keep'], 'no-client': ['keep'],
      'malformed-empty': ['keep'], 'malformed-nouser': ['keep'], throw: ['keep']
    }
  };

  for (const kind of ['login', 'switch', 'logout', 'storage']) {
    for (const mode of MODES) {
      const { sb, E, ls, guestOriginal } = await seedA();
      applyMode(sb, E, mode, false);
      await fireTransition(kind, sb, E);
      if (kind === 'logout') await E.B.refreshSession();
      else await tick(40);
      const o = await outcome(E);
      const exp = rows[kind][mode];
      const cacheKept = E.B.readOwnerCache(UID_A).length >= 1;
      const guestKept = ls.getItem('hse.jsa.docs.v1') === guestOriginal;
      let ok, expTxt;
      if (exp[0] === 'keep') {
        const expectAuth = (mode === 'old' || mode === 'null') ? 'transition' : 'failed';
        ok = o.locked === true && o.uid === '' && o.sess === null && o.docs.length === 0 && o.auth === expectAuth && cacheKept && guestKept;
        expTxt = '잠금 유지(' + expectAuth + ')·이전/다른 계정 미표시';
      } else if (exp[0] === 'guest') {
        ok = o.locked === false && o.uid === '' && o.auth === 'guest' && o.ids === 'loc-g1' && cacheKept && guestKept;
        expTxt = '확정 게스트 해제·게스트 문서만·잔류 원문 보존';
      } else {
        const expUid = exp[1], wantRemote = expUid === UID_B ? 'B-remote' : 'A-remote';
        const avoidRemote = expUid === UID_B ? 'A-remote' : 'B-remote';
        ok = o.locked === false && o.uid === expUid && o.auth === 'member' && o.sess !== null &&
          o.docs.some((d) => d.id === wantRemote) && o.docs.every((d) => d.id !== avoidRemote && d.id !== 'loc-g1') && cacheKept && guestKept;
        expTxt = '해제·확정 회원(' + expUid.slice(-4) + ') 문서만';
      }
      check('[' + kind + ' × ' + mode + '] → ' + expTxt, ok,
        'locked=' + o.locked + ' uid=' + o.uid + ' auth=' + o.auth + ' docs=' + o.ids);
    }
  }

  /* reload(새 페이지) × 각 응답 — 게이트 없음, 계정별 캐시·게스트 분리 유지, malformed/error 는 failed(확정 아님) */
  {
    const ls = makeLocalStorage();
    const guestOriginal = seedDocsInto(ls);
    for (const [uid, remoteId] of [[UID_A, 'A-remote'], [UID_B, 'B-remote']]) {
      const sb = makeSupabase();
      sb.env.seq = (uid === UID_A ? 100 : 200);   /* A·B 캐시 문서 ID 가 서로 겹치지 않게 */
      sb.env.rows.push(serverRow(uid, remoteId, 'HSE-JSA-2026-9' + (uid === UID_A ? '50' : '51'), uid.slice(0, 4) + ' 원격'));
      const E = makeEnv({ localStorage: ls, supabase: sb });
      sb.env.serverSession = sessionObj(uid);
      await E.B.refreshSession(); await E.B.loadDocs();
      await fillAndSave(E, uid.slice(0, 4) + ' 캐시', 'C-' + uid.slice(0, 4));
      await E.B.loadDocs();
    }
    const aCacheId = JSON.parse(ls.getItem('hse.jsa.cache.v2.' + UID_A)).docs[0].id;
    const bCacheId = JSON.parse(ls.getItem('hse.jsa.cache.v2.' + UID_B)).docs[0].id;

    for (const mode of MODES) {
      const sb = makeSupabase();
      sb.env.rows.push(serverRow(UID_A, 'A-remote', 'HSE-JSA-2026-950', 'A 원격'));
      sb.env.rows.push(serverRow(UID_B, 'B-remote', 'HSE-JSA-2026-951', 'B 원격'));
      const E = makeEnv({ localStorage: ls, supabase: sb });
      applyMode(sb, E, mode, true);
      await E.B.refreshSession();
      const o = await outcome(E);
      const guestKept = ls.getItem('hse.jsa.docs.v1') === guestOriginal;
      let ok, expTxt;
      if (mode === 'other') {
        ok = o.locked === false && o.uid === UID_B && o.auth === 'member' && o.docs.some((d) => d.id === 'B-remote') && o.docs.some((d) => d.id === bCacheId) &&
          o.docs.every((d) => d.id !== 'A-remote' && d.id !== aCacheId && d.id !== 'loc-g1') && guestKept;
        expTxt = '확정 회원 B·B 원격/캐시만(A·게스트 미표시)';
      } else if (mode === 'old') {
        ok = o.locked === false && o.uid === UID_A && o.auth === 'member' && o.docs.some((d) => d.id === 'A-remote') && o.docs.some((d) => d.id === aCacheId) &&
          o.docs.every((d) => d.id !== 'B-remote' && d.id !== bCacheId && d.id !== 'loc-g1') && guestKept;
        expTxt = '확정 회원 A·A 원격/캐시만(B·게스트 미표시)';
      } else if (mode === 'null') {
        ok = o.locked === false && o.uid === '' && o.auth === 'guest' && o.ids === 'loc-g1' && guestKept;
        expTxt = '확정 게스트·게스트 문서만·잔류 원문 보존';
      } else {
        ok = o.locked === true && o.uid === '' && o.auth === 'failed' && o.sess === null && o.docs.length === 0 && guestKept &&
          !o.docs.some((d) => d.id === 'A-remote' || d.id === 'B-remote' || d.id === aCacheId || d.id === bCacheId);
        expTxt = 'failed(확정 아님)·회원 및 게스트 문서 미표시';
      }
      check('[reload × ' + mode + '] → ' + expTxt, ok, 'locked=' + o.locked + ' uid=' + o.uid + ' auth=' + o.auth + ' docs=' + o.ids);
    }
  }

  /* 중복·뒤늦은 이벤트 복합 — 같은 switch 반복 + 계정 변경 이벤트에도 기대 UID·세대 유지 */
  {
    const { sb, E, ls, guestOriginal } = await seedA();
    sb.env.serverSession = sessionObj(UID_A);   // old 응답 고정
    E.JSA.onAccountChange('switch', { previousUserId: UID_A, userId: UID_B });
    E.JSA.onAccountChange('switch', { previousUserId: UID_A, userId: UID_B });
    E.document.dispatchEvent(new E.window.CustomEvent('hse:account-changed', { detail: { reason: 'switch', previousUserId: UID_A, userId: UID_B } }));
    await tick(40);
    const r1 = await E.B.loadDocs();
    check('중복 switch 통지(훅 2회+이벤트 1회) 뒤에도 A 응답이면 잠금 유지·A 미표시',
      E.B.inTransition() === true && E.B.currentUid() === '' && r1.length === 0 && E.B.state.accountUid === null && E.B.state.authState === 'transition');
    sb.env.serverSession = sessionObj(UID_B);
    await E.B.refreshSession();
    const r2 = await E.B.loadDocs();
    check('같은 세대의 B 확인으로만 해제·B 문서만', E.B.inTransition() === false && E.B.currentUid() === UID_B && r2.map((d) => d.id).join(',') === 'B-remote');
    E.document.dispatchEvent(new E.window.CustomEvent('hse:account-changed', { detail: { reason: 'switch', previousUserId: UID_B, userId: UID_B } }));
    E.JSA.onAccountChange('switch', { previousUserId: UID_A, userId: UID_B });
    await tick(40);
    const r3 = await E.B.loadDocs();
    check('뒤늦은 중복 switch 이벤트도 B 재확인으로 해제·B 만 표시·A 미노출',
      E.B.inTransition() === false && E.B.currentUid() === UID_B && r3.map((d) => d.id).join(',') === 'B-remote' && r3.every((d) => d.id !== 'A-remote'),
      r3.map((d) => d.id).join(','));
    check('중복·뒤늦은 이벤트 시험 뒤에도 게스트 원문·A 캐시 보존',
      ls.getItem('hse.jsa.docs.v1') === guestOriginal && E.B.readOwnerCache(UID_A).length >= 1);
  }

  /* 잠금 유지 상태에서 쓰기·출력·분석·삭제·열기 차단 + 해제 후 정상 복귀 (switch × old) */
  {
    const { sb, E } = await seedA();
    const cacheA = E.B.readOwnerCache(UID_A).length;
    sb.env.serverSession = sessionObj(UID_A);   // old 응답
    E.JSA.onAccountChange('switch', { previousUserId: UID_A, userId: UID_B });
    await tick(40);
    check('전제: switch×old 잠금 유지', E.B.inTransition() === true && E.B.state.docs.length === 0);
    const insBefore = sb.env.calls.filter((c) => c === 'insert').length;
    const delBefore = sb.env.calls.filter((c) => c === 'delete').length;
    E.B.state.doc = { meta: { docNo: 'HSE-JSA-2026-942', rev: '0', taskName: '잠금 중 편집' }, phases: [] };
    await E.B.doSave();
    check('switch×old 잠금 중 저장 차단 — 서버 요청 0·안내 토스트',
      sb.env.calls.filter((c) => c === 'insert').length === insBefore && E.toasts.some((t) => t.msg.includes('계정 전환 중에는 저장할 수 없습니다')));
    let pdfBuilt = false;
    E.window.JSAPdf = { isSupported: () => true, pageCount: () => 1, buildAsync: async () => { pdfBuilt = true; return { blob: new Blob([Buffer.from('x')]), pages: 1 }; } };
    E.sandbox.JSAPdf = E.window.JSAPdf;
    E.el('chkReviewed').checked = true;
    E.B.exportPdf(null);
    check('switch×old 잠금 중 PDF 출력 차단', pdfBuilt === false && E.toasts.some((t) => t.msg.includes('계정 전환 중에는 출력할 수 없습니다')));
    let xlsxStarted = false;
    E.window.ExcelJS = { Workbook: function () { xlsxStarted = true; return { addWorksheet() { return {}; }, xlsx: { writeBuffer: async () => Buffer.from('x') } }; } };
    await E.B.makeXlsx(null, false);
    check('switch×old 잠금 중 Excel 출력 차단', xlsxStarted === false);
    const opened = E.B.openRecord({ id: 'A-remote', meta: { docNo: 'HSE-JSA-2026-900', rev: '0', taskName: 'A 원격' } }, { skipDirtyGuard: true });
    check('switch×old 잠금 중 문서 열기 차단', opened === false && E.B.state.current === null);
    await E.B.deleteRec({ id: 'A-remote', origin: 'remote' });
    check('switch×old 잠금 중 삭제 차단 — 서버 요청 0·A 캐시 불변',
      sb.env.calls.filter((c) => c === 'delete').length === delBefore && E.B.readOwnerCache(UID_A).length === cacheA);
    await E.B.analyze({ confirmed: true, newNumber: false });
    check('switch×old 잠금 중 분석 차단', E.toasts.some((t) => t.msg.includes('계정 전환 중에는 분석할 수 없습니다')));
    sb.env.serverSession = sessionObj(UID_B);
    await E.B.refreshSession();
    const bDocs = await E.B.loadDocs();
    check('B 확인 후 잠금 해제·B 문서만 표시(정상 복귀)',
      E.B.inTransition() === false && E.B.currentUid() === UID_B && bDocs.map((d) => d.id).join(',') === 'B-remote');
  }

  /* 확정 게스트 뒤 쓰기는 게스트 저장소에만 — 소유자 필드 미기록·잔류 원문 보존·서버 insert 0 */
  {
    const { sb, E, ls, guestOriginal } = await seedA();
    sb.env.serverSession = null;
    E.JSA.resetAccountView('logout', UID_A);
    await E.B.refreshSession();
    const gDocs = await E.B.loadDocs();
    check('logout×null → 확정 게스트: 게스트 문서만 표시·잔류 숨김', E.B.getAuthState() === 'guest' && gDocs.map((d) => d.id).join(',') === 'loc-g1');
    const insertsBefore = sb.env.calls.filter((c) => c === 'insert').length;
    await fillAndSave(E, '게스트 쓰기 시험', 'G-2');
    const after = JSON.parse(ls.getItem('hse.jsa.docs.v1'));
    const savedGuest = after.find((d) => d.meta && d.meta.taskName === '게스트 쓰기 시험');
    check('게스트 확정 후 저장은 게스트 저장소에만(소유자 필드 없음)·서버 insert 0·잔류 원문 보존',
      !!savedGuest && !['ownerId', 'owner_id', 'user_id', 'uid'].some((k) => Object.prototype.hasOwnProperty.call(savedGuest, k)) &&
      sb.env.calls.filter((c) => c === 'insert').length === insertsBefore &&
      JSON.stringify(after.find((d) => d.id === 'res-x')) === JSON.stringify(JSON.parse(guestOriginal).find((d) => d.id === 'res-x')),
      after.map((d) => d.id).join(','));
  }
}

/* ------------------------------------------------------------------ 27 */
section('27. 통합 auth.js 계약 — 4모듈 훅·이벤트·logoutPending·applySession source·malformed 정규화 (FIX05 ③)');
{
  function ex(name) {
    const re = new RegExp('  function ' + name + '\\([^\\n]*\\) \\{[\\s\\S]*?\\n  \\}');
    const m = AUTH_RAW.match(re);
    if (!m) throw new Error('auth.js 함수 추출 실패: ' + name);
    return m[0];
  }
  const src = [ex('emitAccountEvent'), ex('callModuleHook'), ex('resetAccountView'), ex('notifyAccountChange'),
    ex('normalizeSession'), ex('failAuthSession'), ex('applySession'), ex('logout')].join('\n');
  function mk(custom) {
    const calls = [], events = [];
    const mods = {};
    ['JSA', 'EDU', 'RISK', 'HSEBYOK'].forEach((m) => {
      mods[m] = {
        resetAccountView: (r, p) => calls.push({ mod: m, fn: 'reset', r, p }),
        onAccountChange: (r, d) => calls.push({ mod: m, fn: 'change', r, d })
      };
    });
    const state = Object.assign({ session: { user: { id: UID_A } }, role: 'member', roleUser: UID_A, roleReady: true, roleSeq: 0, authMutation: 0, authReadSeq: 0, logoutSeq: 0, pendingAuthEvent: 0, logoutPending: false, logoutFromUid: null }, custom && custom.state);
    const ctx = {
      state,
      window: Object.assign({}, mods),
      document: { dispatchEvent: (ev) => events.push(ev) },
      CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
      client: custom && custom.client ? custom.client : () => ({ auth: { signOut: () => Promise.resolve({ error: null }) } }),
      dispatch: () => calls.push({ fn: 'dispatch' }),
      paintBadge: () => calls.push({ fn: 'paintBadge' }),
      paintAdmin: () => calls.push({ fn: 'paintAdmin' }),
      loadRole: () => Promise.resolve('member'),
      toast: (m, t) => calls.push({ fn: 'toast', m, t })
    };
    const inst = new Function(...Object.keys(ctx), src + '\nreturn { resetAccountView, notifyAccountChange, applySession, logout, normalizeSession };')(...Object.values(ctx));
    return { inst, calls, events, state, mods };
  }

  // (a) resetAccountView / notifyAccountChange — 4모듈 훅 + 이벤트 detail(prevUid 포함)
  {
    const T = mk();
    T.inst.resetAccountView('logout', UID_A);
    const ev = T.events.find((e) => e.type === 'hse:account-reset');
    check('resetAccountView → hse:account-reset {reason, previousUserId} + 4모듈 resetAccountView(reason, prevUid)',
      !!ev && ev.detail.reason === 'logout' && ev.detail.previousUserId === UID_A &&
      ['JSA', 'EDU', 'RISK', 'HSEBYOK'].every((m) => T.calls.some((c) => c.mod === m && c.fn === 'reset' && c.r === 'logout' && c.p === UID_A)),
      JSON.stringify(T.calls.filter((c) => c.fn === 'reset')));
    T.inst.notifyAccountChange('switch', UID_A, UID_B);
    const ev2 = T.events.find((e) => e.type === 'hse:account-changed');
    check('notifyAccountChange → hse:account-changed detail + 4모듈 onAccountChange(reason, detail)',
      !!ev2 && ev2.detail.reason === 'switch' && ev2.detail.previousUserId === UID_A && ev2.detail.userId === UID_B &&
      ['JSA', 'EDU', 'RISK', 'HSEBYOK'].every((m) => T.calls.some((c) => c.mod === m && c.fn === 'change' && c.r === 'switch' && c.d && c.d.previousUserId === UID_A && c.d.userId === UID_B)));
  }

  // (b) applySession source 구분 — 같은 계정 sync 재확인은 통지 없음, 계정 변경만 통지, malformed 정규화
  {
    const T = mk({ state: { session: null, role: null, roleUser: null } });
    await T.inst.applySession(sessionObj(UID_A), 'login');
    let ch = T.events.filter((e) => e.type === 'hse:account-changed');
    check('초기 login A → account-changed(login, prev null, userId A)', ch.length === 1 && ch[0].detail.reason === 'login' && ch[0].detail.userId === UID_A && ch[0].detail.previousUserId === null);
    await T.inst.applySession(sessionObj(UID_A), 'sync');
    check('같은 계정 sync 재확인 → 추가 통지 없음', T.events.filter((e) => e.type === 'hse:account-changed').length === 1);
    await T.inst.applySession(sessionObj(UID_B), 'sync');
    ch = T.events.filter((e) => e.type === 'hse:account-changed');
    check('다른 계정 B 가 sync 로 확인 → switch 통지(prev A, userId B)', ch.length === 2 && ch[1].detail.reason === 'switch' && ch[1].detail.previousUserId === UID_A && ch[1].detail.userId === UID_B);
    await T.inst.applySession({ user: {} }, 'sync');   // malformed(user.id 누락) → null 정규화
    ch = T.events.filter((e) => e.type === 'hse:account-changed');
    check('malformed 세션(user.id 누락)은 인증 실패 → 4모듈 reset·게스트 미확정',
      ch.length === 2 && T.state.session === null && T.state.role === null && T.state.sessionReady === false && T.calls.filter(c => c.fn === 'reset' && c.r === 'session-error').length === 4);
    check('normalizeSession: user.id 누락·빈값·비객체는 null', T.inst.normalizeSession({ user: {} }) === null && T.inst.normalizeSession({ user: { id: '' } }) === null &&
      T.inst.normalizeSession({ user: null }) === null && T.inst.normalizeSession('x') === null && T.inst.normalizeSession(sessionObj(UID_A)) !== null);
  }

  // (c) logoutPending 보호 — 로그아웃 실패 뒤 늦은 같은 이전 계정 sync 응답 무시·명시적 login 만 허용
  {
    const T = mk({ state: { session: null, role: null, roleUser: null } });
    await T.inst.applySession(sessionObj(UID_A), 'login');
    T.state.logoutPending = true; T.state.logoutFromUid = UID_A; T.state.session = null;
    const before = T.events.filter((e) => e.type === 'hse:account-changed').length;
    const r1 = await T.inst.applySession(sessionObj(UID_A), 'sync');
    check('logoutPending 중 늦은 sync(A) 는 무시 — 세션 null·통지 없음', r1 === null && T.state.session === null && T.events.filter((e) => e.type === 'hse:account-changed').length === before);
    const r2 = await T.inst.applySession(sessionObj(UID_A), 'login');
    check('명시적 login 의도에서는 A 세션 허용·통지·logoutPending 해제',
      !!r2 && T.state.session && T.state.session.user.id === UID_A && T.state.logoutPending === false && T.state.logoutFromUid === null &&
      T.events.filter((e) => e.type === 'hse:account-changed').length === before + 1);
    T.state.session = null; T.state.logoutPending = true; T.state.logoutFromUid = UID_A;
    await T.inst.applySession(sessionObj(UID_B), 'sync');
    check('logoutPending 중 다른 계정 B 확인 → switch 로 허용·logoutPending 해제', T.state.session && T.state.session.user.id === UID_B && T.state.logoutPending === false);
    T.state.logoutPending = true; T.state.logoutFromUid = 'user-x';
    await T.inst.applySession(null, 'sync');
    check('확정 null(sync) 확인 시 logoutPending 해제', T.state.logoutPending === false && T.state.logoutFromUid === null);
  }

  // (d) logout 경로 — 성공/로컬만 성공/둘 다 실패/동기 throw 모두 성공·경고 토스트 구분, logoutPending 보존, 미처리 거부 0
  {
    const unhandled = [];
    const onUnhandled = (r) => unhandled.push(r);
    process.on('unhandledRejection', onUnhandled);
    {
      const T = mk({ client: () => ({ auth: { signOut: () => Promise.resolve({ error: null }) } }) });
      T.inst.logout();
      await tick(15);
      check('logout 정상 → 즉시 reset 1회·logout 통지 1회·성공 토스트·logoutPending 유지(늦은 A 차단)',
        T.calls.filter((c) => c.fn === 'reset').length === 4 && T.calls.filter((c) => c.fn === 'change' && c.r === 'logout').length === 4 &&
        T.calls.some((c) => c.fn === 'toast' && c.m === '로그아웃했습니다.') && T.state.session === null &&
        T.state.logoutPending === true && T.state.logoutFromUid === UID_A);
    }
    {
      let n = 0;
      const T = mk({ client: () => ({ auth: { signOut: (o) => { n++; return n === 1 ? Promise.resolve({ error: new Error('refused') }) : Promise.resolve({ error: null }); } } }) });
      T.inst.logout();
      await tick(15);
      check('logout 서버 {error} → scope:local 1회 재시도·성공 토스트 아님·경고 토스트·통지 1회',
        n === 2 && T.calls.filter((c) => c.fn === 'change' && c.r === 'logout').length === 4 &&
        !T.calls.some((c) => c.fn === 'toast' && c.m === '로그아웃했습니다.') &&
        T.calls.some((c) => c.fn === 'toast' && c.t === 'warn' && c.m.startsWith('서버 로그아웃을 확인하지 못했습니다')) && T.state.session === null);
    }
    {
      let n = 0;
      const T = mk({ client: () => ({ auth: { signOut: () => { n++; if (n === 1) throw new Error('sync throw'); return Promise.resolve({ error: null }); } } }) });
      let syncErr = null; try { T.inst.logout(); } catch (e) { syncErr = e; }
      await tick(15);
      check('logout 동기 throw → 로컬 fallback·통지 1회·동기 예외 없음', syncErr === null && n === 2 && T.state.session === null && T.calls.some((c) => c.fn === 'toast' && c.t === 'warn'));
    }
    {
      const T = mk({ client: () => ({ auth: { signOut: () => Promise.reject(new Error('offline')) } }) });
      T.inst.logout();
      await tick(15);
      check('logout 둘 다 rejected → 통지 1회·세션 초기화·경고 안내·logoutPending 유지',
        T.state.session === null && T.calls.some((c) => c.fn === 'toast' && c.t === 'warn' && c.m.startsWith('서버 로그아웃을 확인하지 못했습니다')) &&
        T.state.logoutPending === true && T.state.logoutFromUid === UID_A);
    }
    await tick(20);
    check('auth logout 모든 경로 미처리 Promise 거부 0건', unhandled.length === 0, unhandled.map(String).join(' | '));
    process.off('unhandledRejection', onUnhandled);
  }

  // (e) 정적 계약 — 4모듈 훅·단일 logout reset·async try/catch·관대한 then(finish,finish) 없음
  {
    const logoutBlock = AUTH_RAW.slice(AUTH_RAW.indexOf('function logout()'), AUTH_RAW.indexOf('/* ---------------- 로그인 후'));
    check('auth.js 에 JSA·EDU·RISK·HSEBYOK 훅 호출이 모두 있다',
      ['JSA', 'EDU', 'RISK', 'HSEBYOK'].every((m) => AUTH_RAW.indexOf("callModuleHook('" + m + "'") >= 0));
    check('logout 진입에서 resetAccountView(\'logout\', prevUid) 1회 호출(이전 UID 전달)',
      (AUTH_RAW.match(/resetAccountView\('logout',\s*prevUid\)/g) || []).length === 1);
    check('logout 은 async IIFE + try/catch 로 resolved error·reject·throw 구분',
      /\(async function \(\) \{/.test(logoutBlock) && /await c\.auth\.signOut\(\)/.test(logoutBlock) && /res && res\.error/.test(logoutBlock) && /scope: 'local'/.test(logoutBlock));
    check('logout 에 .then(finish, finish) 형태 소실 처리 없음·settled 중복 방지 가드',
      logoutBlock.indexOf('.then(finish, finish)') < 0 && logoutBlock.indexOf('if (settled) return;') >= 0);
    check('applySession 은 source(login/logout/sync) 를 구분하고 호출부가 source 를 넘긴다',
      /function applySession\(session, source\)/.test(AUTH_RAW) && /applySession\(s, 'sync'\)/.test(AUTH_RAW) && /applySession\(ex, 'login'\)/.test(AUTH_RAW) &&
      /evt === 'SIGNED_IN' && !state.logoutPending \? 'login' : \(evt === 'SIGNED_OUT' \? 'logout' : 'sync'\)/.test(AUTH_RAW));
    check('auth.js 는 저장소 캐시를 임의로 삭제하지 않는다', !/removeItem\(\s*['"]hse\./i.test(AUTH_RAW) && !/localStorage\.clear/.test(AUTH_RAW));
  }
}

console.log('\n==============================================');
console.log('통과 ' + passed + ' / 실패 ' + failed);
console.log('==============================================');
if (failures.length) { console.log('실패 목록:\n - ' + failures.join('\n - ')); process.exit(1); }
