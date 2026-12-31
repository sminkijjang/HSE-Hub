/**
 * CLAUDE-QA-01 PR79 후속 — 계정 전환(accountEpoch) 안전 보완 독립 합성 holdout
 * 실제 브라우저(Playwright · Chromium) 격리 합성 시험 (0원 · 외부 네트워크 0 · 실제 계정/DB 0)
 *
 *   PLAYWRIGHT_CORE=... PW_EXE=... node tests/claude-qa01-account-epoch.browser.mjs
 *
 * 작업트리의 실제 jsa.html·js/jsa.js·js/jsa-p45.js·js/auth.js 를 로컬 정적 서버로 서빙하고
 * Supabase(vendor/supabase-js) 요청만 인메모리 가짜 클라이언트로 대체한다(합성 계정 synth-user-A/B/C).
 *
 * 대상 holdout (plan.md 검증 목록):
 *   H1. 열린 반려 모달이 낡은 계정 A의 rec 를 잡은 상태에서 B 전환 → 모달 닫힘 + 변경 0
 *   H2. 지연된 fetch/update await 도중 A→B 전환 → 원격/로컬 mutation 0 · UI 성공 표시 0
 *   H3. 신원 failed/unknown/transition 상태 → mutation 0
 *   H4. guest/로컬 문서 전환 중 낡은 반려 → 로컬 mutation 0 (+ 같은 게스트 긍정 경로)
 *   H5. 동일 계정 A 긍정 워크플로 + 결재자 이름 계정별 분리(actor preference) 보존 · 소유자 필터
 *   H6. loadDash 지연 응답 중 계정 전환 → 낡은 데이터 미렌더
 *
 * sessionStorage 주의: 게스트 이름은 sessionStorage 에만 두지만, 같은 브라우저의 새 탭을
 * window.open 으로 열면 opener 의 sessionStorage 가 복사될 수 있고 브라우저 세션 복원으로
 * 탭이 되살아날 수도 있다(MDN Window.sessionStorage). 여기서는 ctx.newPage() 만으로
 * "새 세션" 을 확인하며 opener 복제·세션 복원까지 "절대 미보관" 이라고 단정하지 않는다.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT_DIR = process.env.QA01E_OUT || path.join(ROOT, 'deliverables', 'claude-qa01-account-epoch');
fs.mkdirSync(OUT_DIR, { recursive: true });

const PW_CANDS = [process.env.PLAYWRIGHT_CORE, '/workspace/tmp/pw/node_modules/playwright-core/index.mjs',
  '/workspace/.local/lib/python3.12/site-packages/playwright/driver/package/index.mjs'].filter(Boolean);
let PW = null;
for (const c of PW_CANDS) { try { if (fs.existsSync(c)) { PW = await import(pathToFileURL(c).href); break; } } catch (e) { /* next */ } }
if (!PW) { try { PW = await import('playwright-core'); } catch (e) { /* ignore */ } }
if (!PW) { console.error('playwright-core 를 찾지 못했습니다 (PLAYWRIGHT_CORE 지정)'); process.exit(2); }
const chromium = PW.chromium || (PW.default && PW.default.chromium);
const PW_EXE = process.env.PW_EXE || ['/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'].find((p) => fs.existsSync(p));
if (!process.env.LD_LIBRARY_PATH || !/syslibs/.test(process.env.LD_LIBRARY_PATH)) {
  process.env.LD_LIBRARY_PATH = '/workspace/tmp/syslibs/usr/lib/x86_64-linux-gnu:/workspace/tmp/syslibs/lib/x86_64-linux-gnu:' + (process.env.LD_LIBRARY_PATH || '');
}

let passed = 0, failed = 0; const failures = []; const results = [];
function check(label, cond, detail = '') {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
  results.push({ label, ok: !!cond, detail: String(detail || '') });
}
function section(t) { console.log('\n■ ' + t); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 가짜 Supabase (인메모리 · 합성 · 지연/중단/소유자 조건 지원) ---------------- */
const FAKE_SUPABASE = String.raw`
(function () {
  function cfg() { return window.__HSE_TEST_CFG || {}; }
  function sess() { var c = cfg(); return c.session ? JSON.parse(JSON.stringify(c.session)) : null; }
  function delaySignal(ms, signal) {
    return new Promise(function (resolve) {
      if (signal && signal.aborted) return resolve(true);
      var done = false;
      var t = setTimeout(function () { if (done) return; done = true; cleanup(); resolve(false); }, Math.max(0, Number(ms) || 0));
      function onAbort() { if (done) return; done = true; clearTimeout(t); cleanup(); resolve(true); }
      function cleanup() { if (signal) { try { signal.removeEventListener('abort', onAbort); } catch (e) {} } }
      if (signal) { try { signal.addEventListener('abort', onAbort, { once: true }); } catch (e) {} }
    });
  }
  var listeners = [];
  window.__hseTest = {
    log: [], mutations: [],
    signInAs: function (uid, name, email) {
      var c = cfg();
      c.session = { user: { id: uid, email: email || (uid + '@example.invalid'), user_metadata: { name: name || uid } }, access_token: 'tok-' + uid };
      c.authFail = false;
      var s = sess();
      setTimeout(function () { listeners.slice().forEach(function (l) { try { l.cb('SIGNED_IN', s); } catch (e) {} }); }, 0);
      return true;
    },
    fire: function (evt, s) { setTimeout(function () { listeners.slice().forEach(function (l) { try { l.cb(evt, s || null); } catch (e) {} }); }, 0); },
    set: function (p) { Object.assign(cfg(), p || {}); },
    ops: function (name) { return (window.__hseTest.log || []).filter(function (x) { return x.op === name; }).length; },
    resetLog: function () { window.__hseTest.log.length = 0; window.__hseTest.mutations.length = 0; },
    listeners: listeners
  };
  function authGetSession() {
    var c = cfg(); var snap = sess(); var fail = !!c.authFail; var ms = Number(c.authDelayMs) || 0;
    window.__hseTest.log.push({ op: 'getSession', t: Math.round(performance.now()) });
    return delaySignal(ms, null).then(function () {
      if (fail) throw new Error('simulated auth failure');
      return { data: { session: snap }, error: null };
    });
  }
  function rpc(name) {
    var c = cfg();
    var ms = Number(c.roleDelayMs) || 0;
    window.__hseTest.log.push({ op: 'rpc:' + name, t: Math.round(performance.now()) });
    return delaySignal(ms, null).then(function () {
      if (c.roleFail) return { data: null, error: { message: 'simulated role failure' } };
      var role = (typeof c.role === 'string') ? c.role : 'member';
      if (name === 'sync_my_member_profile') return { data: role ? { role: role } : null, error: null };
      if (name === 'hse_my_role') return { data: role || null, error: null };
      if (name === 'hse_is_admin') return { data: role === 'admin' || role === 'super_admin', error: null };
      return { data: null, error: null };
    });
  }
  function makeBuilder(table) {
    var st = { table: table, op: 'select', cols: '*', retCols: null, payload: null, single: false, eqs: [], signal: null };
    var api = {
      select: function (cols) { if (st.op === 'select') st.cols = cols || '*'; else st.retCols = cols || '*'; return api; },
      order: function () { return api; }, limit: function () { return api; },
      eq: function (k, v) { st.eqs.push([k, v]); return api; },
      contains: function () { return api; }, single: function () { st.single = true; return api; },
      maybeSingle: function () { st.single = true; return api; },
      insert: function (p) { st.op = 'insert'; st.payload = p; return api; },
      update: function (p) { st.op = 'update'; st.payload = p; return api; },
      upsert: function (p) { st.op = 'upsert'; st.payload = p; return api; },
      delete: function () { st.op = 'delete'; return api; },
      abortSignal: function (sig) { st.signal = sig; return api; },
      then: function (res, rej) { return run(st).then(res, rej); }
    };
    return api;
  }
  function delayFor(st) {
    var c = cfg();
    if (c.opDelays && c.opDelays[st.table + ':' + st.op] != null) return Number(c.opDelays[st.table + ':' + st.op]) || 0;
    if (c.tableDelays && c.tableDelays[st.table] != null) return Number(c.tableDelays[st.table]) || 0;
    return 0;
  }
  function run(st) {
    var c = cfg(); var reqSess = sess(); var reqUid = reqSess && reqSess.user ? String(reqSess.user.id) : '';
    var ms = delayFor(st); var signal = st.signal || null;
    window.__hseTest.log.push({ op: st.table + ':' + st.op, eqs: JSON.parse(JSON.stringify(st.eqs)), by: reqUid, t: Math.round(performance.now()) });
    return delaySignal(ms, signal).then(function (aborted) {
      if (aborted) return { data: null, error: { message: 'AbortError: The user aborted a request.' } };
      var tables = c.rows || {}; var fails = c.tableFail || {};
      if (st.op === 'select') {
        if (fails[st.table]) return { data: null, error: { message: 'simulated table failure (' + st.table + ')' } };
        var rows = (tables[st.table] || []).map(function (r) { return Object.assign({}, r); });
        rows = rows.filter(function (r) { return r.user_id == null ? true : (!!reqUid && String(r.user_id) === reqUid); });
        st.eqs.forEach(function (e) { rows = rows.filter(function (r) { return r[e[0]] === e[1]; }); });
        if (st.single) return { data: rows[0] || null, error: null };
        return { data: rows, error: null };
      }
      if (st.op === 'update') {
        if (fails[st.table]) return { data: null, error: { message: 'simulated table failure (' + st.table + ')' } };
        var arr = tables[st.table] || [];
        var touched = [];
        for (var i = 0; i < arr.length; i++) {
          var r0 = arr[i]; var ok = true;
          for (var j = 0; j < st.eqs.length; j++) { if (r0[st.eqs[j][0]] !== st.eqs[j][1]) { ok = false; break; } }
          if (!ok) continue;
          Object.assign(r0, st.payload || {});
          touched.push(Object.assign({}, r0));
        }
        if (touched.length) window.__hseTest.mutations.push({ table: st.table, op: 'update', by: reqUid, eqs: JSON.parse(JSON.stringify(st.eqs)), ids: touched.map(function (x) { return x.id; }), payload: JSON.parse(JSON.stringify(st.payload || {})) });
        if (st.single) return { data: touched[0] || null, error: null };
        return { data: touched, error: null };
      }
      if (st.op === 'insert' || st.op === 'upsert') {
        var arr2 = tables[st.table] = tables[st.table] || [];
        var p = st.payload || {}; if (!p.user_id && reqUid) p.user_id = reqUid;
        arr2.push(p);
        window.__hseTest.mutations.push({ table: st.table, op: st.op, by: reqUid, ids: [p.id] });
        return { data: st.single ? p : [p], error: null };
      }
      return { data: null, error: null };
    });
  }
  var client = {
    auth: {
      getSession: authGetSession,
      getUser: function () { var s = sess(); return Promise.resolve({ data: { user: s && s.user }, error: null }); },
      onAuthStateChange: function (cb) { var l = { cb: cb }; listeners.push(l); return { data: { subscription: { unsubscribe: function () { var i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); } } } }; },
      signOut: function () { var c = cfg(); return delaySignal(Number(c.signOutDelayMs) || 0, null).then(function () { c.session = null; window.__hseTest.fire('SIGNED_OUT', null); return { error: null }; }); },
      exchangeCodeForSession: function () { return Promise.resolve({ data: { session: sess() }, error: null }); },
      signInWithPassword: function () { var s = sess(); return Promise.resolve({ data: { session: s }, error: null }); },
      signInWithOtp: function () { return Promise.resolve({ error: null }); },
      signInWithOAuth: function () { return Promise.resolve({ error: null }); },
      signUp: function () { return Promise.resolve({ data: { session: null }, error: null }); }
    },
    rpc: rpc,
    from: makeBuilder,
    storage: { from: function () { return { upload: function () { return Promise.resolve({ data: { path: 'x' }, error: null }); }, getPublicUrl: function () { return { data: { publicUrl: '' } }; } }; } }
  };
  window.supabase = { createClient: function () { return client; } };
})();
`;

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      try {
        let p = decodeURIComponent((req.url || '/').split('?')[0]);
        if (p === '/') p = '/index.html';
        if (/supabase-js|supabase\.js|@supabase\/supabase-js/i.test(p)) {
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(FAKE_SUPABASE); return;
        }
        const file = path.join(ROOT, p);
        if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        fs.createReadStream(file).pipe(res);
      } catch (e) { res.writeHead(500); res.end('error'); }
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

/* ---------------- 합성 데이터 ---------------- */
const SESS_A = { user: { id: 'synth-user-A', email: 'synth.a@example.invalid', user_metadata: { name: '합성A' } }, access_token: 'tok-A' };
const SESS_B = { user: { id: 'synth-user-B', email: 'synth.b@example.invalid', user_metadata: { name: '합성B' } }, access_token: 'tok-B' };
function freshRows() {
  return {
    jsa_documents: [
      { id: 'a-doc-1', user_id: 'synth-user-A', doc_no: 'SYN-A-001', revision_no: 1, job_title: '합성A 배관 작업', status: 'reviewed', workflow: { history: [{ at: '2026-12-26T01:00:00Z', from: 'draft', to: 'reviewed', by: '이검토A', note: '' }] }, items: [], updated_at: '2026-12-26T01:00:00Z', created_at: '2026-12-26T01:00:00Z' },
      { id: 'b-doc-1', user_id: 'synth-user-B', doc_no: 'SYN-B-001', revision_no: 0, job_title: '합성B 전기 작업', status: 'reviewed', workflow: { history: [] }, items: [], updated_at: '2026-12-26T02:00:00Z', created_at: '2026-12-26T02:00:00Z' },
      { id: 'c-doc-1', user_id: 'synth-user-C', doc_no: 'SYN-C-001', revision_no: 0, job_title: '합성C 밀폐공간 작업', status: 'reviewed', workflow: { history: [] }, items: [], updated_at: '2026-12-26T03:00:00Z', created_at: '2026-12-26T03:00:00Z' }
    ]
  };
}
const A_ACTORS = JSON.stringify({ author: '김작성A', reviewer: '이검토A', approver: '박승인A' });
const B_ACTORS = JSON.stringify({ author: '김작성B', reviewer: '이검토B', approver: '박승인B' });
const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };

const { srv, port } = await startServer();
const BASE = 'http://127.0.0.1:' + port + '/';
const browser = await chromium.launch({ executablePath: PW_EXE || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

async function newPage(cfg, seed) {
  const ctx = await browser.newContext(DESKTOP);
  await ctx.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await ctx.route('https://fonts.gstatic.com/**', (r) => r.abort());
  await ctx.addInitScript(({ c, s }) => {
    window.__HSE_TEST_CFG = c;
    try { if (s) Object.keys(s).forEach((k) => localStorage.setItem(k, s[k])); } catch (e) {}
  }, { c: cfg, s: seed || null });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
  return { ctx, page, pageErrors };
}

const stateInfo = (page) => page.evaluate(() => {
  const st = window.JSA && window.JSA.state;
  const T = window.JSAP45 && window.JSAP45.__test;
  return {
    authState: st ? st.authState : null, uid: st ? st.accountUid : null, epoch: st ? (st.accountEpoch || 0) : null,
    snap: T ? T.accountSnapshot() : null,
    dash: T ? JSON.parse(JSON.stringify({ docs: T.dashState().docs, loaded: T.dashState().loaded, busy: T.dashState().busy })) : null,
    modal: !!document.getElementById('p45Modal'),
    activeModal: T ? !!T.activeModal() : null,
    toast: (document.getElementById('toast') || {}).textContent || '',
    toastCls: (document.getElementById('toast') || {}).className || '',
    listTxt: (document.getElementById('dList') || {}).textContent || ''
  };
});
const waitState = (page, authState, uid) => page.waitForFunction(({ authState, uid }) => {
  const st = window.JSA && window.JSA.state;
  if (!st) return false;
  if (st.authState !== authState) return false;
  if (uid !== null && uid !== undefined && String(st.accountUid) !== String(uid)) return false;
  return true;
}, { authState, uid }, { timeout: 15000 });
const waitMemberRole = (page) => page.waitForFunction(() => window.HSEAuth && HSEAuth.roleConfirmed && HSEAuth.roleConfirmed() === true && HSEAuth.role() === 'member', null, { timeout: 15000 });
const openDash = async (page) => {
  await page.evaluate(() => { try { window.JSAP45.openAdmin('dashboard'); } catch (e) {} });
  await page.waitForFunction(() => !!document.querySelector('#dList [data-dact]'), null, { timeout: 12000 });
};
const refreshDash = (page) => page.evaluate(async () => {
  try { if (window.JSAP45 && JSAP45.refreshDashboard) await JSAP45.refreshDashboard(); } catch (e) {}
  await new Promise((r) => setTimeout(r, 40));
});
const rowOf = (page, id) => page.evaluate((id) => {
  const rows = (window.__HSE_TEST_CFG.rows && window.__HSE_TEST_CFG.rows.jsa_documents) || [];
  const r = rows.find((x) => x.id === id);
  return r ? JSON.parse(JSON.stringify(r)) : null;
}, id);
const ops = (page, name) => page.evaluate((name) => window.__hseTest.ops(name), name);
const mutations = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__hseTest.mutations || [])));
const dumpLS = (page) => page.evaluate(() => {
  const o = {};
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } } catch (e) {}
  return o;
});
const hasToastSuccess = (st) => /바꿨습니다|기록했습니다/.test(st.toast || '') && !/hidden/.test(st.toastCls || '');

try {
  /* ======================================================================
     H1. 열린 반려 모달이 낡은 계정 A의 rec 를 잡은 상태에서 B 전환
     ====================================================================== */
  section('H1. 열린 반려 모달(A rec) → B 계정 전환 → 모달 닫힘 + 변경 0');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: freshRows() };
    const seed = { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS };
    const { ctx, page, pageErrors } = await newPage(cfg, seed);
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    await page.click('#dList [data-dact="rejected"][data-id="a-doc-1"]');
    await page.waitForSelector('#p45Modal #p45Reason', { timeout: 4000 });
    await page.evaluate(() => { window.__staleModalBtn = document.querySelector('#p45Modal [data-p45foot] button:last-child'); window.__staleReason = document.getElementById('p45Reason'); });
    await page.evaluate(() => { if (window.__staleReason) window.__staleReason.value = '낡은 계정 A의 반려 사유'; });
    const before = await stateInfo(page);
    check('전제: A 계정에서 반려 모달(#p45Modal) 열림', before.modal === true, JSON.stringify({ modal: before.modal, activeModal: before.activeModal }));
    await page.evaluate(() => window.__hseTest.resetLog());

    /* B 계정 전환 */
    await page.evaluate(() => window.__hseTest.signInAs('synth-user-B', '합성B'));
    await waitState(page, 'member', 'synth-user-B');
    await waitMemberRole(page);
    await sleep(80);
    const after = await stateInfo(page);
    check('B 전환 후: 열려 있던 p45Modal 이 명시적으로 닫힘', after.modal === false && (after.activeModal === null || after.activeModal === false), JSON.stringify({ modal: after.modal, activeModal: after.activeModal }));
    check('B 전환 후: 대시보드 데이터 초기화(A 문서·목록 비노출)', !/합성A 배관|SYN-A-001/.test(after.listTxt) && (!after.dash || (after.dash.loaded === false && after.dash.docs.length === 0)), JSON.stringify(after.dash));

    /* 전환 전에 잡아 둔 낡은 모달 버튼을 그대로 눌러 봄(closure 잔존 공격) */
    await page.evaluate(() => { try { window.__staleModalBtn.click(); } catch (e) {} });
    await sleep(200);
    const afterClick = await stateInfo(page);
    const muts = await mutations(page);
    const upd = await ops(page, 'jsa_documents:update');
    const rowA = await rowOf(page, 'a-doc-1');
    check('전환 뒤 낡은 모달의 반려 버튼 클릭 → 원격 update 0 · mutation 0', upd === 0 && muts.length === 0, 'update=' + upd + ' muts=' + JSON.stringify(muts));
    check('A 문서 상태·workflow 변경 0(reviewed 유지)', rowA.status === 'reviewed' && !rowA.workflow.rejected, JSON.stringify({ status: rowA.status, rejected: rowA.workflow.rejected }));
    check('낡은 반려 액션 UI 성공 표시 0', !hasToastSuccess(afterClick), JSON.stringify({ toast: afterClick.toast, cls: afterClick.toastCls }));
    await ctx.close();
    check('H1 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H2a. 지연된 세션(fetch) await 도중 A→B 전환 → update 미발생
     ====================================================================== */
  section('H2a. 지연된 getSession await 도중 A→B 전환 → 원격 mutation 0 · 성공 표시 0');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: freshRows() };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    await page.evaluate(() => { window.__hseTest.resetLog(); window.__hseTest.set({ authDelayMs: 900 }); });
    /* 승인 클릭 → changeStatus 가 getSession(true) await 중 */
    await page.click('#dList [data-dact="approved"][data-id="a-doc-1"]');
    await page.waitForFunction(() => window.__hseTest.ops('getSession') >= 1, null, { timeout: 4000 });
    await page.evaluate(() => window.__hseTest.signInAs('synth-user-B', '합성B'));
    await waitState(page, 'transition', null);
    await page.evaluate(() => window.__hseTest.set({ authDelayMs: 60 }));
    await waitState(page, 'member', 'synth-user-B');
    await waitMemberRole(page);
    await sleep(250);
    const upd = await ops(page, 'jsa_documents:update');
    const muts = await mutations(page);
    const rowA = await rowOf(page, 'a-doc-1');
    const stAfter = await stateInfo(page);
    check('지연 fetch 중 전환: 원격 update 호출 0 · mutation 0', upd === 0 && muts.length === 0, 'update=' + upd + ' muts=' + JSON.stringify(muts));
    check('A 문서 상태 reviewed 유지(rejected/approved 아님)', rowA.status === 'reviewed' && rowA.workflow.approved === undefined, JSON.stringify({ status: rowA.status, approved: rowA.workflow.approved }));
    check('지연 fetch 중 전환: UI 성공 표시 0', !hasToastSuccess(stAfter), JSON.stringify({ toast: stAfter.toast }));
    check('B 화면에 A 문서 데이터 없음', !/합성A 배관|SYN-A-001/.test(stAfter.listTxt) && (!stAfter.dash || stAfter.dash.docs.every((d) => d.id !== 'a-doc-1')), JSON.stringify(stAfter.dash && stAfter.dash.docs.map((d) => d.id)));
    await ctx.close();
    check('H2a 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H2b. 지연된 update 응답 await 도중 A→B 전환 → 원격/로컬 mutation 0 · 성공 표시 0
     ====================================================================== */
  section('H2b. 지연된 update 응답 await 도중 A→B 전환 → mutation 0 · 캐시 갱신 0 · 성공 표시 0');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: freshRows(), opDelays: { 'jsa_documents:update': 1500 } };
    const seed = { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS, 'hse.jsa.docs.v1': JSON.stringify([{ id: 'a-doc-1', origin: 'local', status: 'reviewed', workflow: {}, meta: { docNo: 'GUEST-X' } }]) };
    const { ctx, page, pageErrors } = await newPage(cfg, seed);
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    const lsBefore = await dumpLS(page);
    await page.evaluate(() => window.__hseTest.resetLog());
    await page.click('#dList [data-dact="approved"][data-id="a-doc-1"]');
    await page.waitForFunction(() => window.__hseTest.ops('jsa_documents:update') >= 1, null, { timeout: 5000 });
    /* update 요청이 in-flight 인 동안 B 로 전환 */
    await page.evaluate(() => window.__hseTest.signInAs('synth-user-B', '합성B'));
    await waitState(page, 'member', 'synth-user-B');
    await waitMemberRole(page);
    await sleep(1700);   /* 지연된 update 응답(1500ms)이 끝난 뒤까지 관찰한다 */
    const updLog = await page.evaluate(() => window.__hseTest.log.filter((x) => x.op === 'jsa_documents:update'));
    const muts = await mutations(page);
    const rowA = await rowOf(page, 'a-doc-1');
    const stAfter = await stateInfo(page);
    const lsAfter = await dumpLS(page);
    const watchKeys = ['hse.jsa.docs.v1', 'hse.jsa.cache.v1', 'hse.jsa.actors.v2.u.synth-user-A', 'hse.jsa.actors.v1'];
    const lsDiff = watchKeys.filter((k) => lsAfter[k] !== lsBefore[k]);
    check('in-flight update 중 전환: 원격 mutation 0(중단·미반영)', muts.length === 0 && rowA.status === 'reviewed', 'muts=' + JSON.stringify(muts) + ' status=' + rowA.status);
    check('update 요청에 user_id 소유자 조건 포함', updLog.length === 1 && (updLog[0].eqs || []).some((e) => e[0] === 'user_id' && e[1] === 'synth-user-A'), JSON.stringify(updLog[0] && updLog[0].eqs));
    check('로컬 저장소 변화 0(게스트 문서·캐시·결재자 키 갱신 없음)', lsDiff.length === 0, 'changed=' + lsDiff.join(','));
    check('in-flight update 중 전환: UI 성공 표시 0', !hasToastSuccess(stAfter), JSON.stringify({ toast: stAfter.toast }));
    check('B 화면 상태에 A 문서 반영 0', !/합성A 배관|SYN-A-001/.test(stAfter.listTxt) && (!stAfter.dash || stAfter.dash.docs.every((d) => d.id !== 'a-doc-1')));
    await ctx.close();
    check('H2b 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H3. 신원 failed / unknown / transition 상태 → mutation 0
     ====================================================================== */
  section('H3. 신원 unknown/transition/failed 상태 → 변경(mutation) 0');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: freshRows() };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    await page.evaluate(() => window.__hseTest.resetLog());
    let blocked = 0; let total = 0;
    for (const stName of ['unknown', 'failed', 'transition']) {
      await page.evaluate((stName) => {
        window.JSA.state.authState = stName;   /* 이전 UID·epoch 가 남은 위험한 조합 그대로 */
        const T = window.JSAP45 && window.JSAP45.__test;
        window.__snapTry = T ? T.accountSnapshot() : null;
      }, stName);
      /* (a) 현재 스냅샷으로 직접 변경 시도 */
      const r1 = await page.evaluate(async () => {
        const T = window.JSAP45 && window.JSAP45.__test;
        if (!T) return 'NO_HOOK';
        const rec = (T.dashState().docs || []).find((d) => d.id === 'a-doc-1') ||
          { id: 'a-doc-1', origin: 'remote', ownerId: 'synth-user-A', status: 'reviewed', workflow: {} };
        try { return await T.changeStatus(rec, 'approved', {}); } catch (e) { return 'THROW:' + e.message; }
      });
      /* (b) 위조 스냅샷(member A)을 opts 로 넘겨도 현재 상태가 미확정이면 차단해야 함 */
      const r2 = await page.evaluate(async () => {
        const T = window.JSAP45 && window.JSAP45.__test;
        if (!T) return 'NO_HOOK';
        const rec = (T.dashState().docs || []).find((d) => d.id === 'a-doc-1') ||
          { id: 'a-doc-1', origin: 'remote', ownerId: 'synth-user-A', status: 'reviewed', workflow: {} };
        const forged = { ok: true, kind: 'member', uid: 'synth-user-A', epoch: (window.JSA.state.accountEpoch || 0), authState: 'member' };
        try { return await T.changeStatus(rec, 'approved', { accountSnapshot: forged }); } catch (e) { return 'THROW:' + e.message; }
      });
      /* (c) UI(대시보드 승인 버튼) 클릭도 차단 */
      await page.evaluate(() => { const b = document.querySelector('#dList [data-dact="approved"][data-id="a-doc-1"]'); if (b) b.click(); });
      await sleep(80);
      total++;
      if (r1 === false && r2 === false) blocked++;
      check('authState=' + stName + ': 직접·위조 스냅샷 호출 모두 false', r1 === false && r2 === false, JSON.stringify({ r1, r2 }));
    }
    const upd = await ops(page, 'jsa_documents:update');
    const muts = await mutations(page);
    const rowA = await rowOf(page, 'a-doc-1');
    const stAfter = await stateInfo(page);
    check('신원 미확정 3종 전체 차단(update 0 · mutation 0)', upd === 0 && muts.length === 0 && blocked === total, 'update=' + upd + ' muts=' + JSON.stringify(muts));
    check('A 문서 reviewed 유지 · UI 성공 표시 0', rowA.status === 'reviewed' && !hasToastSuccess(stAfter), JSON.stringify({ status: rowA.status, toast: stAfter.toast }));
    /* 대조군: member A 복원 후에는 정상 변경 가능 */
    await page.evaluate(() => { window.JSA.state.authState = 'member'; window.JSA.state.accountUid = 'synth-user-A'; });
    const okRestore = await page.evaluate(async () => {
      const T = window.JSAP45 && window.JSAP45.__test;
      if (!T) return 'NO_HOOK';
      const rec = (T.dashState().docs || []).find((d) => d.id === 'a-doc-1') ||
        { id: 'a-doc-1', origin: 'remote', ownerId: 'synth-user-A', status: 'reviewed', workflow: {} };
      try { return await T.changeStatus(rec, 'approved', {}); } catch (e) { return 'THROW:' + e.message; }
    });
    const rowA2 = await rowOf(page, 'a-doc-1');
    check('대조군: member A 복원 뒤 같은 변경은 정상 반영(true · status approved)', okRestore === true && rowA2.status === 'approved', JSON.stringify({ okRestore, status: rowA2.status }));
    await ctx.close();
    check('H3 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H4. guest/로컬 문서 전환 중 낡은 반려 → 로컬 mutation 0
     ====================================================================== */
  section('H4. guest/로컬 문서 전환 중 낡은 반려 → 로컬 저장소 mutation 0');
  {
    const guests = [{ id: 'loc-g1', origin: 'local', status: 'reviewed', workflow: { history: [] }, meta: { docNo: 'G-001', rev: '0', taskName: '게스트 작업' }, items: [] }];
    const cacheV1 = [{ id: 'loc-g1', ownerId: 'synth-user-A', status: 'reviewed', workflow: {}, meta: { docNo: 'OWNED' } }];
    const seed = { 'hse.jsa.docs.v1': JSON.stringify(guests), 'hse.jsa.cache.v1': JSON.stringify(cacheV1) };
    const cfg = { authDelayMs: 60, session: null, role: null, rows: freshRows() };
    const { ctx, page, pageErrors } = await newPage(cfg, seed);
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'guest', '');
    const hasHook = await page.evaluate(() => !!(window.JSAP45 && window.JSAP45.__test && window.JSAP45.__test.changeStatus));
    check('진단 훅 존재(신본 __test.changeStatus)', hasHook === true);
    if (hasHook) {
      const opened = await page.evaluate(() => {
        const T = window.JSAP45.__test;
        window.__gsnap = T.accountSnapshot();
        window.__locRec = { id: 'loc-g1', origin: 'local', docNo: 'G-001', status: 'reviewed', workflow: { history: [] } };
        const ok = T.promptReject(window.__locRec);
        window.__gBtn = document.querySelector('#p45Modal [data-p45foot] button:last-child');
        const ta = document.getElementById('p45Reason'); if (ta) ta.value = '낡은 게스트 반려';
        return ok;
      });
      check('게스트 로컬 문서 반려 모달 열림', opened === true && (await stateInfo(page)).modal === true);
      await page.evaluate(() => { window.__hseTest.set({ authDelayMs: 1200 }); window.__hseTest.signInAs('synth-user-A', '합성A'); });
      await waitState(page, 'transition', null);
      const stT = await stateInfo(page);
      check('게스트→회원 A 전환 중: 열린 반려 모달 닫힘', stT.modal === false, JSON.stringify({ modal: stT.modal }));
      const rT = await page.evaluate(async () => {
        try { return await window.JSAP45.__test.changeStatus(window.__locRec, 'rejected', { reason: '전환중 낡은 반려', accountSnapshot: window.__gsnap }); }
        catch (e) { return 'THROW:' + e.message; }
      });
      await page.evaluate(() => { try { window.__gBtn.click(); } catch (e) {} });
      await sleep(100);
      const lsT = await dumpLS(page);
      check('전환 중 낡은 게스트 반려 → changeStatus false · 로컬 저장소 변화 0',
        rT === false && lsT['hse.jsa.docs.v1'] === JSON.stringify(guests) && lsT['hse.jsa.cache.v1'] === JSON.stringify(cacheV1),
        JSON.stringify({ rT, docsChanged: lsT['hse.jsa.docs.v1'] !== JSON.stringify(guests) }));
      await page.evaluate(() => window.__hseTest.set({ authDelayMs: 60 }));
      await waitState(page, 'member', 'synth-user-A');
      await waitMemberRole(page);
      await sleep(100);
      const rA = await page.evaluate(async () => {
        try { return await window.JSAP45.__test.changeStatus(window.__locRec, 'rejected', { reason: '전환 뒤 낡은 반려', accountSnapshot: window.__gsnap }); }
        catch (e) { return 'THROW:' + e.message; }
      });
      const lsA = await dumpLS(page);
      check('회원 A 확정 뒤에도 낡은 게스트 스냅샷 반려 차단(false) · 로컬 저장소 불변',
        rA === false && lsA['hse.jsa.docs.v1'] === JSON.stringify(guests) && lsA['hse.jsa.cache.v1'] === JSON.stringify(cacheV1), JSON.stringify({ rA }));
      check('전환 중·후 원격 mutation 0', (await mutations(page)).length === 0);
    }
    await ctx.close();
    check('H4 전환 시험 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }
  {
    /* H4b. 같은 게스트(동일 계정) 로컬 문서 반려는 정상 동작 + 소유자 필드 있는 레코드는 건드리지 않음 */
    const guests = [{ id: 'loc-g1', origin: 'local', status: 'reviewed', workflow: { history: [] }, meta: { docNo: 'G-001', rev: '0', taskName: '게스트 작업' }, items: [] }];
    const cacheV1 = [{ id: 'loc-g1', ownerId: 'synth-user-A', status: 'reviewed', workflow: {}, meta: { docNo: 'OWNED' } }];
    const seed = { 'hse.jsa.docs.v1': JSON.stringify(guests), 'hse.jsa.cache.v1': JSON.stringify(cacheV1) };
    const cfg = { authDelayMs: 60, session: null, role: null, rows: freshRows() };
    const { ctx, page, pageErrors } = await newPage(cfg, seed);
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'guest', '');
    const ok = await page.evaluate(async () => {
      const T = window.JSAP45 && window.JSAP45.__test;
      if (!T) return 'NO_HOOK';
      const rec = { id: 'loc-g1', origin: 'local', docNo: 'G-001', status: 'reviewed', workflow: { history: [] } };
      return await T.changeStatus(rec, 'rejected', { reason: '게스트 정상 반려', accountSnapshot: T.accountSnapshot() });
    });
    const ls = await dumpLS(page);
    let docsAfter = []; try { docsAfter = JSON.parse(ls['hse.jsa.docs.v1'] || '[]'); } catch (e) {}
    const g = docsAfter.find((d) => d.id === 'loc-g1') || {};
    check('같은 게스트 로컬 문서 반려 정상(true) · hse.jsa.docs.v1 만 갱신',
      ok === true && g.status === 'rejected' && g.workflow && g.workflow.rejected && g.workflow.rejected.reason === '게스트 정상 반려',
      JSON.stringify({ ok, status: g.status }));
    check('소유자 필드(ownerId)가 있는 hse.jsa.cache.v1 레코드는 건드리지 않음', ls['hse.jsa.cache.v1'] === JSON.stringify(cacheV1), ls['hse.jsa.cache.v1']);
    check('게스트 로컬 변경은 원격 mutation 0', (await mutations(page)).length === 0);
    await ctx.close();
    check('H4b 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H5. 동일 계정 A 긍정 워크플로 + actor preference 보존 + 소유자 필터
     ====================================================================== */
  section('H5. 동일 계정 A 긍정 워크플로 · actor preference 보존 · 소유자 필터');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: freshRows() };
    const seed = { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS, 'hse.jsa.actors.v2.u.synth-user-B': B_ACTORS };
    const { ctx, page, pageErrors } = await newPage(cfg, seed);
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    await sleep(120);
    const before = await stateInfo(page);
    check('회원 A: 소유자 필터로 A·B·C 중 A 문서만 표시',
      /SYN-A-001/.test(before.listTxt) && !/SYN-B-001|SYN-C-001/.test(before.listTxt) &&
      (!before.dash || (before.dash.docs.some((d) => d.id === 'a-doc-1') && !before.dash.docs.some((d) => d.id === 'b-doc-1' || d.id === 'c-doc-1'))),
      JSON.stringify(before.dash && before.dash.docs.map((d) => d.id)));
    check('대시보드 레코드에 소유자(ownerId) 보존', !!before.dash && (before.dash.docs.find((d) => d.id === 'a-doc-1') || {}).ownerId === 'synth-user-A', JSON.stringify(before.dash && before.dash.docs.find((d) => d.id === 'a-doc-1')));
    const fieldsA = await page.evaluate(() => ({ a: (document.getElementById('dAuthor') || {}).value, r: (document.getElementById('dReviewer') || {}).value, p: (document.getElementById('dApprover') || {}).value }));
    check('A 계정 결재자 이름 A 키 값 표시(actor preference 보존)', fieldsA.a === '김작성A' && fieldsA.r === '이검토A' && fieldsA.p === '박승인A', JSON.stringify(fieldsA));

    await page.click('#dList [data-dact="approved"][data-id="a-doc-1"]');
    await sleep(250);
    const rowA = await rowOf(page, 'a-doc-1');
    const logU = await page.evaluate(() => window.__hseTest.log.filter((x) => x.op === 'jsa_documents:update'));
    const stAfter = await stateInfo(page);
    const lastU = logU[logU.length - 1] || { eqs: [] };
    check('A 긍정 워크플로: 원격 update 1회 · eq(id)·eq(user_id=A) 소유자 조건 포함',
      logU.length === 1 && lastU.eqs.some((e) => e[0] === 'id' && e[1] === 'a-doc-1') && lastU.eqs.some((e) => e[0] === 'user_id' && e[1] === 'synth-user-A'),
      JSON.stringify(lastU.eqs));
    check('A 문서 status=approved · 승인자 이름은 A의 결재자(박승인A)', rowA.status === 'approved' && rowA.workflow.approved && rowA.workflow.approved.by === '박승인A', JSON.stringify({ status: rowA.status, by: rowA.workflow.approved && rowA.workflow.approved.by }));
    check('A 긍정 워크플로: UI 성공 표시 + 대시보드 상태 갱신', hasToastSuccess(stAfter) && (!stAfter.dash || stAfter.dash.docs.find((d) => d.id === 'a-doc-1').status === 'approved'), JSON.stringify({ toast: stAfter.toast }));
    check('긍정 워크플로 원격 mutation 1건(A 계정·a-doc-1)', (await mutations(page)).length === 1 && (await mutations(page))[0].by === 'synth-user-A');

    /* 계정별 분리: B 전환 → A 이름 비노출, B 키 값 표시 · B 문서만 */
    await page.evaluate(() => window.__hseTest.signInAs('synth-user-B', '합성B'));
    await waitState(page, 'member', 'synth-user-B');
    await waitMemberRole(page);
    await refreshDash(page);
    const fieldsB = await page.evaluate(() => ({ a: (document.getElementById('dAuthor') || {}).value, r: (document.getElementById('dReviewer') || {}).value, p: (document.getElementById('dApprover') || {}).value }));
    const stB = await stateInfo(page);
    check('B 전환: 결재자 이름이 B 키 값으로 분리 표시(A 값 비노출)', fieldsB.a === '김작성B' && fieldsB.r === '이검토B' && fieldsB.p === '박승인B', JSON.stringify(fieldsB));
    check('B 화면에는 B 문서만(승인된 A 문서·C 문서 비노출)', /SYN-B-001/.test(stB.listTxt) && !/SYN-A-001|SYN-C-001/.test(stB.listTxt) && (!stB.dash || (stB.dash.docs.length === 1 && stB.dash.docs[0].id === 'b-doc-1')), JSON.stringify(stB.dash && stB.dash.docs.map((d) => d.id)));
    await ctx.close();
    check('H5 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H6. loadDash 지연 응답 중 계정 전환 → 낡은 데이터 미렌더
     ====================================================================== */
  section('H6. loadDash 지연 응답 중 A→B 전환 → 낡은 A 데이터 미렌더');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: freshRows(), opDelays: { 'jsa_documents:select': 1200 } };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    /* A 계정으로 대시보드 조회 시작(지연 1200ms) — await 하지 않음 */
    await page.evaluate(() => { window.__hseTest.resetLog(); window.__ldPromise = window.JSAP45.refreshDashboard().catch(() => {}); });
    await page.waitForFunction(() => window.__hseTest.ops('jsa_documents:select') >= 1, null, { timeout: 4000 });
    /* 조회 응답 전에 B 로 전환 */
    await page.evaluate(() => window.__hseTest.signInAs('synth-user-B', '합성B'));
    await waitState(page, 'member', 'synth-user-B');
    await waitMemberRole(page);
    await page.evaluate(() => window.__ldPromise);
    await page.evaluate(() => window.__hseTest.set({ opDelays: {} }));
    await sleep(150);
    const mid = await stateInfo(page);
    check('전환 뒤 낡은 A 조회 응답: 대시보드에 A 문서(data/캐시/DOM) 없음',
      !/SYN-A-001|합성A 배관/.test(mid.listTxt) && (!mid.dash || (mid.dash.loaded === false && !mid.dash.docs.some((d) => d.id === 'a-doc-1'))),
      JSON.stringify({ loaded: mid.dash && mid.dash.loaded, ids: mid.dash && mid.dash.docs.map((d) => d.id), list: mid.listTxt.slice(0, 80) }));
    /* B 본인 조회는 정상 동작 */
    const r = await refreshDash(page);
    const afterB = await stateInfo(page);
    check('B 계정 새로고침 → B 문서만 정상 표시(A 문서 미혼입)', /SYN-B-001/.test(afterB.listTxt) && !/SYN-A-001/.test(afterB.listTxt) && (!afterB.dash || (afterB.dash.loaded === true && afterB.dash.docs.length === 1 && afterB.dash.docs[0].id === 'b-doc-1')), JSON.stringify(afterB.dash && afterB.dash.docs.map((d) => d.id)));
    check('H6 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }
} catch (e) {
  failed++;
  failures.push('실행 예외: ' + ((e && e.stack) || e));
  console.error('\n실행 예외:', e);
} finally {
  await browser.close();
  srv.close();
}

const summary = { startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), passed, failed, failures, results };
fs.writeFileSync(path.join(OUT_DIR, 'account-epoch-results.json'), JSON.stringify(summary, null, 2));
console.log('\n============================================================');
console.log(` CLAUDE-QA-01 계정 전환(epoch) 안전 holdout: ${passed} / ${passed + failed} PASS, 실패 ${failed}`);
console.log(' 결과 JSON: ' + path.join(OUT_DIR, 'account-epoch-results.json'));
console.log('============================================================');
if (failures.length) { console.log('\n실패 목록:'); failures.forEach((f) => console.log(' - ' + f)); }
process.exit(failed ? 1 : 0);
