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
 *   H7. (R3 ROLE) 동일 소유자 UID 인데 canUseAdmin=false → 원격/로컬 변화 0
 *   H8. (R3 ROLE) 첫 getSession await 도중 동일 UID 권한 강등(member→pending) → 변화 0
 *   H9. (R3 ROLE) 권한 미확인(unknown) 차단 · hse:role 권한 상실 시 모달 닫힘·대시보드/진행 작업 무효화
 *   H10. (R3 ROLE) sessCache 리셋 · 지연 getSession 응답의 epoch 미기록 가드
 *   H11. (R3 ROLE) loadDash 쿼리 .eq('user_id', snap.uid) 확인
 *   H12. (R4 ROLE CACHE) 동일 UID 권한 상실→회복 사이 지연 getSession 응답의 sessCache 재오염 금지 + 새 세션 양성 대조군
 *
 * R3 — 운영 코드 js/jsa-p45.js 에서는 P45.__test 훅을 완전히 제거했다. 이 시험 파일의
 * 로컬 HTTP 서버만 /js/jsa-p45.js 를 내줄 때 IIFE 끝에 테스트 전용 계측(TEST_HOOK_INJECTION)을
 * 주입한다(운영 파일·배포 번들 무변경). H0 에서 운영 파일에 __test 가 없음을 grep 으로 확인한다.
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
  var updSeq = 0;   /* R5: jsa_documents_touch 트리거처럼 UPDATE 마다 updated_at 을 새 값으로 올린다 */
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
          if (st.table === 'jsa_documents') { updSeq++; r0.updated_at = new Date(Date.parse('2027-01-01T00:00:00Z') + updSeq * 1000).toISOString(); }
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

/* 테스트 전용 계측 — 운영 js/jsa-p45.js 에는 없다. 테스트 서버가 /js/jsa-p45.js 를 내줄 때만
   IIFE 끝(})();) 앞에 삽입해 내부 함수·상태를 JSAP45.__test 로 노출한다(소스 추출/주입 방식).
   old head(5cbbf5e)에도 같은 삽입이 적용되도록 그 버전에 존재하는 이름만 사용한다. */
const TEST_HOOK_INJECTION = `
  /* === TEST-ONLY instrumentation (never in production js/jsa-p45.js) === */
  P45.__test = {
    accountSnapshot: accountSnapshot,
    snapshotStillCurrent: snapshotStillCurrent,
    recordOwnerCheck: recordOwnerCheck,
    changeStatus: changeStatus,
    promptReject: promptReject,
    loadDash: loadDash,
    dashState: function () { return dash; },
    activeModal: function () { return activeModal; },
    resetP45AccountState: resetP45AccountState,
    sessCache: function () { return { at: sessCache.at, hasSession: !!sessCache.session, sessionUid: (sessCache.session && sessCache.session.user && sessCache.session.user.id) ? String(sessCache.session.user.id) : null, epoch: (typeof sessCache.epoch === 'number') ? sessCache.epoch : null, repoch: (typeof sessCache.repoch === 'number') ? sessCache.repoch : null }; },
    roleEpoch: function () { return (typeof roleEpoch === 'number') ? roleEpoch : null; }
  };
`;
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
        if (p === '/js/jsa-p45.js') {
          /* 테스트 전용 주입: 실제 파일은 그대로 두고 이 서버가 내주는 사본에만 훅을 붙인다 */
          let src = fs.readFileSync(file, 'utf8');
          const cut = src.lastIndexOf('})();');
          if (cut < 0) { res.writeHead(500); res.end('injection point not found'); return; }
          src = src.slice(0, cut) + TEST_HOOK_INJECTION + '\n' + src.slice(cut);
          res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' });
          res.end(src); return;
        }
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
    view: st ? st.view : null,
    role: (window.HSEAuth && HSEAuth.role) ? HSEAuth.role() : null,
    canAdmin: (window.JSAP45 && window.JSAP45.canAdmin) ? window.JSAP45.canAdmin() : null,
    snap: T ? T.accountSnapshot() : null,
    dash: T ? JSON.parse(JSON.stringify({ docs: T.dashState().docs, loaded: T.dashState().loaded, busy: T.dashState().busy })) : null,
    modal: !!document.getElementById('p45Modal'),
    activeModal: T ? !!T.activeModal() : null,
    sessCache: (T && T.sessCache) ? T.sessCache() : null,
    roleEpoch: (T && T.roleEpoch) ? T.roleEpoch() : null,
    toast: (document.getElementById('toast') || {}).textContent || '',
    toastCls: (document.getElementById('toast') || {}).className || '',
    listTxt: (document.getElementById('dList') || {}).textContent || '',
    viewDashHidden: (() => { const el = document.getElementById('viewDash'); return el ? el.classList.contains('hidden') : null; })()
  };
});
/* 동일 UID 역할 변경(합성 HSEAuth.testSession — localhost 전용) — 계정 UID·accountEpoch 는 그대로 */
const setRole = (page, role) => page.evaluate((role) => {
  const c = window.__HSE_TEST_CFG || {};
  try { return window.HSEAuth.testSession(c.session, role); } catch (e) { return 'ERR:' + e.message; }
}, role);
const waitRole = (page, role) => page.waitForFunction((role) => {
  return !!(window.HSEAuth && HSEAuth.roleReady && HSEAuth.roleReady() && HSEAuth.role() === role);
}, role, { timeout: 15000 });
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
const hasToastWarn = (st) => !/hidden/.test(st.toastCls || '') && /bg-amber-600/.test(st.toastCls || '') && /새로고침 후 다시 확인/.test(st.toast || '');
const hasEq = (entry, k, v) => !!(entry && Array.isArray(entry.eqs) && entry.eqs.some((e) => e[0] === k && e[1] === v));
const COMPLIANCE_BASE = {
  raType: '정기', raDate: '2026-12-30', raOwner: '안전관리자 홍길동',
  raParticipants: '생산2팀 홍길동(조작), 김철수(정비)',
  raRep: '근로자대표 이대표', raJoinMethod: '사업장 순회 점검 + 설문조사',
  raSharePlan: '2026-12-29 09:00 설명회·게시', raShareResult: '2027-01-05 10:00 안전보건교육',
  raShareTarget: '전 근로자', raImproveDone: '2027-01-10'
};
const complianceRows = (opts) => {
  opts = opts || {};
  const T0 = opts.updatedAt !== undefined ? opts.updatedAt : '2026-12-26T01:00:00Z';
  const rows = freshRows();
  const wf = {
    compliance: JSON.parse(JSON.stringify(Object.assign({}, COMPLIANCE_BASE, opts.compliance || {}))),
    author: '김작성A',
    history: opts.history || [{ at: '2026-12-26T01:00:00Z', from: 'draft', to: 'reviewed', by: '이검토A', note: '' }]
  };
  if (opts.status === 'draft') wf.history = [{ at: '2026-12-26T01:00:00Z', from: '', to: 'draft', by: '김작성A', note: '' }];
  rows.jsa_documents[0] = {
    id: 'a-doc-1', user_id: 'synth-user-A', doc_no: 'SYN-A-001', revision_no: 1, job_title: '합성A 배관 작업',
    status: opts.status || 'reviewed', workflow: wf, items: [], created_at: T0
  };
  if (!opts.missingVersion) rows.jsa_documents[0].updated_at = T0;
  return rows;
};

try {
  /* ======================================================================
     H0. 운영 코드에 P45.__test 훅이 없음 (테스트 전용 주입만 사용)
     ====================================================================== */
  section('H0. 운영 js/jsa-p45.js — P45.__test 훅 미노출 확인');
  {
    const rawP45 = fs.readFileSync(path.join(ROOT, 'js', 'jsa-p45.js'), 'utf8');
    const hits = (rawP45.match(/__test/g) || []).length;
    check('운영 js/jsa-p45.js 에 __test 훅 없음', hits === 0 && !/TEST-ONLY instrumentation/.test(rawP45), 'matches=' + hits);
    check('계측 주입은 테스트 파일에만 존재(TEST_HOOK_INJECTION)', /TEST-ONLY instrumentation/.test(TEST_HOOK_INJECTION));
  }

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
    check('테스트 전용 주입 훅 존재(__test.changeStatus)', hasHook === true);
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
    await ctx.close();
  }

  /* ======================================================================
     H7. (R3 ROLE) 동일 소유자 UID · canUseAdmin=false → 원격/로컬 mutation 0
     ====================================================================== */
  section('H7. (ROLE) 동일 소유자 UID · canUseAdmin=false → 원격/로컬 mutation 0');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'pending', rows: freshRows() };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitRole(page, 'pending');
    await sleep(80);
    const pre = await stateInfo(page);
    check('전제: 동일 UID 회원 A 확정이지만 역할 pending → canAdmin=false', pre.authState === 'member' && pre.uid === 'synth-user-A' && pre.role === 'pending' && pre.canAdmin === false, JSON.stringify({ role: pre.role, canAdmin: pre.canAdmin }));
    check('스냅샷: member A 이지만 admin=false(권한 미통과)', pre.snap && pre.snap.ok === true && pre.snap.kind === 'member' && pre.snap.admin === false, JSON.stringify(pre.snap));
    await page.evaluate(() => window.__hseTest.resetLog());
    const recBase = { id: 'a-doc-1', origin: 'remote', ownerId: 'synth-user-A', docNo: 'SYN-A-001', status: 'reviewed', workflow: { history: [] }, title: '합성A 배관 작업' };
    /* (a) 직접 changeStatus */
    const r1 = await page.evaluate(async (recBase) => {
      const T = window.JSAP45 && window.JSAP45.__test;
      if (!T) return 'NO_HOOK';
      const rec = JSON.parse(JSON.stringify(recBase));
      const r = await T.changeStatus(rec, 'approved', {});
      return { r, status: rec.status };
    }, recBase);
    check('changeStatus 직접 호출 → false · rec 로컬 상태 변경 0', r1 && r1.r === false && r1.status === 'reviewed', JSON.stringify(r1));
    /* (b) promptReject */
    const r2 = await page.evaluate((recBase) => {
      const T = window.JSAP45 && window.JSAP45.__test;
      if (!T) return 'NO_HOOK';
      return T.promptReject(JSON.parse(JSON.stringify(recBase)));
    }, recBase);
    const st2 = await stateInfo(page);
    check('promptReject → false · 모달 열림 0', r2 === false && st2.modal === false && !st2.activeModal, JSON.stringify({ r2, modal: st2.modal }));
    /* (c) loadDash */
    await page.evaluate(async () => { try { await window.JSAP45.refreshDashboard(); } catch (e) {} });
    await sleep(120);
    const st3 = await stateInfo(page);
    const sel = await ops(page, 'jsa_documents:select');
    check('loadDash(refreshDashboard) → 원격 select 0 · 대시보드 데이터 0', sel === 0 && st3.dash && st3.dash.loaded === false && st3.dash.docs.length === 0, JSON.stringify({ sel, dash: st3.dash }));
    /* (d) bindDash 위임 클릭: dash.docs 에 rec 를 두고 승인 버튼 클릭 */
    await page.evaluate((recBase) => {
      const T = window.JSAP45.__test;
      const rec = JSON.parse(JSON.stringify(recBase));
      T.dashState().docs.push(rec);
      const list = document.getElementById('dList');
      if (list) list.innerHTML = '<button type="button" data-dact="approved" data-id="a-doc-1">승인</button>';
      const b = document.querySelector('#dList [data-dact="approved"][data-id="a-doc-1"]');
      if (b) b.click();
    }, recBase);
    await sleep(200);
    const upd = await ops(page, 'jsa_documents:update');
    const muts = await mutations(page);
    const rowA = await rowOf(page, 'a-doc-1');
    const st4 = await stateInfo(page);
    check('bindDash 승인 버튼 클릭도 조용히 차단(update 0 · mutation 0)', upd === 0 && muts.length === 0, 'update=' + upd + ' muts=' + JSON.stringify(muts));
    check('A 문서 상태 reviewed 유지 · 성공 토스트 0', rowA.status === 'reviewed' && !hasToastSuccess(st4), JSON.stringify({ status: rowA.status, toast: st4.toast }));
    await ctx.close();
    check('H7 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H8. (R3 ROLE) 첫 getSession await 도중 동일 UID 권한 강등 → 변화 0
     ====================================================================== */
  section('H8. (ROLE) 첫 getSession await 도중 동일 UID 권한 강등 → 원격/로컬 mutation 0');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: freshRows() };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    const snapBefore = await page.evaluate(() => { window.__snapBefore = window.JSAP45.__test.accountSnapshot(); return window.__snapBefore; });
    const roleEpochBefore = await page.evaluate(() => { const T = window.JSAP45.__test; return T.roleEpoch ? T.roleEpoch() : null; });
    await page.evaluate(() => { window.__hseTest.resetLog(); window.__hseTest.set({ authDelayMs: 900 }); });
    await page.click('#dList [data-dact="approved"][data-id="a-doc-1"]');
    await page.waitForFunction(() => window.__hseTest.ops('getSession') >= 1, null, { timeout: 4000 });
    const epochBefore = (await stateInfo(page)).epoch;
    /* 같은 UID 그대로, 역할만 member → pending 강등 */
    const sr = await setRole(page, 'pending');
    await waitRole(page, 'pending');
    await sleep(80);
    const mid = await stateInfo(page);
    check('await 중 강등: 같은 UID·같은 accountEpoch 유지, 역할 pending · canAdmin=false',
      sr === true && mid.uid === 'synth-user-A' && mid.epoch === epochBefore && mid.role === 'pending' && mid.canAdmin === false,
      JSON.stringify({ sr, uid: mid.uid, epoch: mid.epoch, epochBefore, role: mid.role, canAdmin: mid.canAdmin }));
    check('강등 즉시: 열린 p45Modal 없음 · 대시보드 데이터 초기화 · 관리자 뷰 숨김',
      mid.modal === false && mid.dash && mid.dash.loaded === false && mid.dash.docs.length === 0 && mid.view !== 'admin',
      JSON.stringify({ modal: mid.modal, dash: mid.dash, view: mid.view }));
    await page.evaluate(() => window.__hseTest.set({ authDelayMs: 60 }));
    await sleep(1100);   /* 지연된 getSession(900ms) 응답이 도착한 뒤까지 관찰 */
    const upd = await ops(page, 'jsa_documents:update');
    const muts = await mutations(page);
    const rowA = await rowOf(page, 'a-doc-1');
    const after = await stateInfo(page);
    const snapStill = await page.evaluate(() => window.JSAP45.__test.snapshotStillCurrent(window.__snapBefore));
    check('지연 응답 뒤에도 원격 update 0 · mutation 0', upd === 0 && muts.length === 0, 'update=' + upd + ' muts=' + JSON.stringify(muts));
    check('A 문서 reviewed 유지 · UI 성공 표시 0', rowA.status === 'reviewed' && rowA.workflow.approved === undefined && !hasToastSuccess(after), JSON.stringify({ status: rowA.status, toast: after.toast }));
    check('강등 전 스냅샷 무효(snapshotStillCurrent=false)', snapStill === false, JSON.stringify({ snapStill, snapBefore }));
    check('roleEpoch 증가(강등 전 세대 무효화)', roleEpochBefore !== null && after.roleEpoch !== null && after.roleEpoch > roleEpochBefore, JSON.stringify({ roleEpochBefore, after: after.roleEpoch }));
    await ctx.close();
    check('H8 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H9a. (R3 ROLE) 역할 미확인(unknown/pending) → 조회·변경 차단, 확인 뒤 정상
     ====================================================================== */
  section('H9a. (ROLE) 역할 미확인(unknown/pending) → 조회·변경 차단 · 확인 뒤 정상');
  {
    const cfg = { authDelayMs: 60, roleDelayMs: 1500, session: SESS_A, role: 'member', rows: freshRows() };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await sleep(100);
    const pre = await stateInfo(page);
    check('전제: 세션 A 확정이지만 역할 확인 전 → canAdmin=false · 스냅샷 admin=false',
      pre.authState === 'member' && pre.canAdmin === false && pre.snap && pre.snap.ok === true && pre.snap.admin === false,
      JSON.stringify({ role: pre.role, canAdmin: pre.canAdmin, snap: pre.snap }));
    await page.evaluate(() => window.__hseTest.resetLog());
    const recBase = { id: 'a-doc-1', origin: 'remote', ownerId: 'synth-user-A', docNo: 'SYN-A-001', status: 'reviewed', workflow: { history: [] }, title: '합성A 배관 작업' };
    const r1 = await page.evaluate(async (recBase) => {
      const T = window.JSAP45 && window.JSAP45.__test;
      if (!T) return 'NO_HOOK';
      const rec = JSON.parse(JSON.stringify(recBase));
      const r = await T.changeStatus(rec, 'approved', {});
      const p = T.promptReject(JSON.parse(JSON.stringify(recBase)));
      return { r, p, status: rec.status };
    }, recBase);
    await page.evaluate(async () => { try { await window.JSAP45.refreshDashboard(); } catch (e) {} });
    await sleep(120);
    const st = await stateInfo(page);
    const sel0 = await ops(page, 'jsa_documents:select');
    const upd0 = await ops(page, 'jsa_documents:update');
    check('역할 미확인: changeStatus/promptReject 모두 false · 로컬 상태 0 · 모달 0',
      r1 && r1.r === false && r1.p === false && r1.status === 'reviewed' && st.modal === false, JSON.stringify(r1));
    check('역할 미확인: loadDash 원격 select 0 · update 0 · 대시보드 빈 상태',
      sel0 === 0 && upd0 === 0 && st.dash && st.dash.loaded === false && st.dash.docs.length === 0,
      JSON.stringify({ sel0, upd0, dash: st.dash }));
    /* 역할 확인 완료(1.5s) 후에는 정상 */
    await waitMemberRole(page);
    await openDash(page);
    const okSt = await stateInfo(page);
    check('대조군: 역할 member 확인 뒤 대시보드 정상 로드(A 문서 표시)', /SYN-A-001/.test(okSt.listTxt) && okSt.dash && okSt.dash.docs.length === 1, JSON.stringify(okSt.dash && okSt.dash.docs.map((d) => d.id)));
    await ctx.close();
    check('H9a 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H9b. (R3 ROLE) hse:role 권한 상실 → 모달 닫힘·대시보드/진행 작업 무효화
     ====================================================================== */
  section('H9b. (ROLE) hse:role 권한 상실 → 모달 닫힘 · 대시보드/진행 작업 무효화 · 스냅샷 무효');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: freshRows() };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    /* 반려 모달 열기 */
    await page.click('#dList [data-dact="rejected"][data-id="a-doc-1"]');
    await page.waitForSelector('#p45Modal #p45Reason', { timeout: 4000 });
    /* 진행 중 loadDash 시작(지연 1500ms) */
    await page.evaluate(() => { window.__snapBefore = window.JSAP45.__test.accountSnapshot(); window.__hseTest.resetLog(); window.__hseTest.set({ opDelays: { 'jsa_documents:select': 1500 } }); window.__ldP = window.JSAP45.refreshDashboard().catch(() => {}); });
    await page.waitForFunction(() => window.__hseTest.ops('jsa_documents:select') >= 1, null, { timeout: 4000 });
    const reBefore = await page.evaluate(() => { const T = window.JSAP45.__test; return T.roleEpoch ? T.roleEpoch() : null; });
    await setRole(page, 'pending');
    await waitRole(page, 'pending');
    await sleep(80);
    const mid = await stateInfo(page);
    check('권한 상실 즉시: 열린 p45Modal 닫힘', mid.modal === false && (mid.activeModal === null || mid.activeModal === false), JSON.stringify({ modal: mid.modal, activeModal: mid.activeModal }));
    check('권한 상실 즉시: 대시보드 데이터·목록 초기화 · 관리자 뷰 숨김', mid.dash && mid.dash.loaded === false && mid.dash.docs.length === 0 && !/SYN-A-001|합성A 배관/.test(mid.listTxt) && mid.view !== 'admin', JSON.stringify({ dash: mid.dash, view: mid.view }));
    check('권한 상실: roleEpoch 증가', reBefore !== null && mid.roleEpoch !== null && mid.roleEpoch > reBefore, JSON.stringify({ reBefore, after: mid.roleEpoch }));
    const snapStillMid = await page.evaluate(() => window.JSAP45.__test.snapshotStillCurrent(window.__snapBefore));
    check('권한 상실: 상실 전 스냅샷 무효(false)', snapStillMid === false, JSON.stringify({ snapStillMid }));
    await page.evaluate(() => window.__hseTest.set({ opDelays: {} }));
    await page.evaluate(() => window.__ldP);
    await sleep(300);
    const after = await stateInfo(page);
    check('진행 중 loadDash 응답이 끝난 뒤에도 낡은 A 데이터 미렌더', after.dash && after.dash.docs.length === 0 && !/SYN-A-001|합성A 배관/.test(after.listTxt), JSON.stringify({ ids: after.dash && after.dash.docs.map((d) => d.id), list: after.listTxt.slice(0, 60) }));
    /* 같은 UID 역할 회복(member) — 낡은 스냅샷은 여전히 무효, 새 조회는 정상 */
    await setRole(page, 'member');
    await waitRole(page, 'member');
    await sleep(100);
    const snapStillAfterRegain = await page.evaluate(() => window.JSAP45.__test.snapshotStillCurrent(window.__snapBefore));
    const regSt = await stateInfo(page);
    check('권한 회복 뒤에도 상실 전 스냅샷은 무효(false) · 재조회 없이는 데이터 없음', snapStillAfterRegain === false && regSt.dash && regSt.dash.docs.length === 0, JSON.stringify({ snapStillAfterRegain, docs: regSt.dash && regSt.dash.docs.length }));
    await openDash(page);
    const okSt = await stateInfo(page);
    check('대조군: 권한 회복 뒤 새 조회는 정상(A 문서 표시)', /SYN-A-001/.test(okSt.listTxt) && okSt.dash && okSt.dash.docs.length === 1, JSON.stringify(okSt.dash && okSt.dash.docs.map((d) => d.id)));
    await ctx.close();
    check('H9b 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H10. (R3 ROLE) sessCache 리셋 · 지연 getSession 응답 epoch 미기록 가드
     ====================================================================== */
  section('H10. (ROLE) sessCache 리셋 · 지연 getSession 응답 epoch 미기록 가드');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: freshRows() };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    await sleep(80);
    const cache0 = await page.evaluate(() => window.JSAP45.__test.sessCache());
    check('전제: loadDash 후 sessCache 에 A 세션 캐시 존재', !!cache0 && cache0.hasSession === true && cache0.sessionUid === 'synth-user-A' && cache0.at > 0, JSON.stringify(cache0));
    /* (a) resetP45AccountState → sessCache 명시 초기화 */
    const cache1 = await page.evaluate(() => { window.JSAP45.__test.resetP45AccountState(); return window.JSAP45.__test.sessCache(); });
    check('resetP45AccountState 후 sessCache 초기화(at=0 · 세션 없음)', !!cache1 && cache1.at === 0 && cache1.hasSession === false && cache1.sessionUid === null, JSON.stringify(cache1));

    /* (b) 지연 getSession 응답 도중 계정 전환(epoch 변경) → sessCache 에 쓰지 않음 */
    await page.evaluate(() => { window.__hseTest.resetLog(); window.__hseTest.set({ authDelayMs: 900 }); window.__ldS = window.JSAP45.refreshDashboard().catch(() => {}); });
    await page.waitForFunction(() => window.__hseTest.ops('getSession') >= 1, null, { timeout: 4000 });
    await page.evaluate(() => window.__hseTest.signInAs('synth-user-B', '합성B'));
    await waitState(page, 'member', 'synth-user-B');
    await page.evaluate(() => window.__hseTest.set({ authDelayMs: 60 }));
    await waitMemberRole(page);
    await page.evaluate(() => window.__ldS);
    await sleep(1100);   /* 지연된 getSession(900ms) 응답 도착 후 */
    const cache2 = await page.evaluate(() => window.JSAP45.__test.sessCache());
    check('지연 getSession 응답(A)은 epoch 변경 뒤 sessCache 에 기록되지 않음', !!cache2 && cache2.at === 0 && cache2.hasSession === false && cache2.sessionUid === null, JSON.stringify(cache2));
    /* B 새 조회는 B 세션을 정상 캐시 */
    await refreshDash(page);
    await sleep(80);
    const cache3 = await page.evaluate(() => window.JSAP45.__test.sessCache());
    const stB = await stateInfo(page);
    check('대조군: B 계정 새 조회 → B 문서 로드 · sessCache 에 B 세션 기록', !!cache3 && cache3.hasSession === true && cache3.sessionUid === 'synth-user-B' && /SYN-B-001/.test(stB.listTxt), JSON.stringify({ cache3, list: stB.listTxt.slice(0, 60) }));
    await ctx.close();
    check('H10 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H11. (R3 ROLE) loadDash 쿼리 .eq('user_id', snap.uid) 확인
     ====================================================================== */
  section('H11. (ROLE) loadDash select 쿼리에 .eq("user_id", snap.uid) 적용');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: freshRows() };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await page.evaluate(() => window.__hseTest.resetLog());
    await openDash(page);
    const selLog = await page.evaluate(() => window.__hseTest.log.filter((x) => x.op === 'jsa_documents:select'));
    const lastEq = (selLog.length && selLog[selLog.length - 1].eqs) || [];
    check('loadDash select 쿼리에 user_id=현재 계정 조건 포함', selLog.length >= 1 && lastEq.some((e) => e[0] === 'user_id' && e[1] === 'synth-user-A'), JSON.stringify(lastEq));
    await ctx.close();
    check('H11 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H12. (R4 ROLE CACHE) 동일 UID 권한 상실→회복 사이 지연 getSession 응답 회귀 + 새 세션 양성 대조군
     ====================================================================== */
  section('H12. (R4) 동일 UID 권한 상실→회복 사이 지연 getSession 응답 — sessCache 재오염 금지 + 새 조회 정상 캐시');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: freshRows() };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    await sleep(60);
    const pre = await stateInfo(page);
    check('전제: A 세션 캐시 존재 · 저장된 캐시 태그(accountEpoch, roleEpoch)가 현재 세대와 일치',
      !!pre.sessCache && pre.sessCache.hasSession === true && pre.sessCache.sessionUid === 'synth-user-A' && pre.sessCache.at > 0 &&
      pre.sessCache.epoch === pre.epoch && pre.sessCache.repoch === pre.roleEpoch,
      JSON.stringify({ cache: pre.sessCache, epoch: pre.epoch, roleEpoch: pre.roleEpoch }));

    /* 캐시를 비운 뒤 지연 getSession(약 1200ms) 출발 — 그 사이 같은 UID 로 권한 상실→회복 */
    await page.evaluate(() => {
      window.JSAP45.__test.resetP45AccountState();
      window.__hseTest.resetLog();
      window.__hseTest.set({ authDelayMs: 1200 });
      window.__ldLate = window.JSAP45.refreshDashboard().catch(() => {});
    });
    await page.waitForFunction(() => window.__hseTest.ops('getSession') >= 1, null, { timeout: 4000 });
    const roleBeforeLoss = await page.evaluate(() => window.JSAP45.__test.roleEpoch());
    await setRole(page, 'pending');       /* 같은 UID — 권한 상실 */
    await waitRole(page, 'pending');
    await sleep(60);
    const lossSt = await stateInfo(page);
    check('권한 상실 시: roleEpoch 증가 · sessCache 비움',
      lossSt.roleEpoch !== null && roleBeforeLoss !== null && lossSt.roleEpoch > roleBeforeLoss && !!lossSt.sessCache && lossSt.sessCache.at === 0 && lossSt.sessCache.hasSession === false,
      JSON.stringify({ roleBeforeLoss, roleEpoch: lossSt.roleEpoch, cache: lossSt.sessCache }));
    /* 회복 시 해시(#dashboard)로 인한 자동 재조회가 끼어들지 않게 주소 해시를 비운다 */
    await page.evaluate(() => { try { history.replaceState(null, '', location.pathname); } catch (e) {} });
    await setRole(page, 'member');        /* 같은 UID — 권한 회복(지연 응답 도착 전) */
    await waitRole(page, 'member');
    await sleep(60);
    const regainSt = await stateInfo(page);
    check('권한 회복 시: UID·accountEpoch 그대로 · roleEpoch 는 상실 전보다 큼(회복이 세대를 되돌리지 않음)',
      regainSt.uid === 'synth-user-A' && regainSt.epoch === pre.epoch && regainSt.roleEpoch > roleBeforeLoss,
      JSON.stringify({ uid: regainSt.uid, epoch: regainSt.epoch, roleEpoch: regainSt.roleEpoch, roleBeforeLoss }));

    /* 지연 getSession 응답 도착 — accountEpoch 는 같지만 roleEpoch 가 바뀌었으므로 sessCache 에 쓰면 안 된다 */
    await page.evaluate(() => window.__ldLate);
    await sleep(150);
    const afterLate = await stateInfo(page);
    check('회귀: 권한 상실→회복 사이 출발한 지연 getSession 응답은 sessCache 에 기록되지 않음(재오염 0)',
      !!afterLate.sessCache && afterLate.sessCache.at === 0 && afterLate.sessCache.hasSession === false && afterLate.sessCache.sessionUid === null,
      JSON.stringify(afterLate.sessCache));
    check('회귀: 지연 응답 경유 loadDash 는 낡은 세션으로 대시보드를 채우지 않음(문서 0)',
      !!afterLate.dash && afterLate.dash.docs.length === 0 && !/SYN-A-001|합성A 배관/.test(afterLate.listTxt),
      JSON.stringify({ ids: afterLate.dash && afterLate.dash.docs.map((d) => d.id), list: afterLate.listTxt.slice(0, 60) }));

    /* 양성 대조군: 회복 뒤 새 조회는 낡은 캐시를 재사용하지 않고 새 getSession 으로 현재 세대 태그를 캐시한다 */
    await page.evaluate(() => { window.__hseTest.set({ authDelayMs: 60 }); window.__hseTest.resetLog(); });
    await openDash(page);
    await sleep(80);
    const post = await stateInfo(page);
    const gsOps = await ops(page, 'getSession');
    check('대조군: 회복 뒤 새 조회는 새 getSession 호출 후 A 문서 정상 로드',
      gsOps >= 1 && /SYN-A-001/.test(post.listTxt) && !!post.dash && post.dash.docs.length === 1,
      JSON.stringify({ gsOps, ids: post.dash && post.dash.docs.map((d) => d.id), list: post.listTxt.slice(0, 60) }));
    check('대조군: 새 sessCache 는 A 세션이며 현재 (accountEpoch, roleEpoch) 태그와 일치',
      !!post.sessCache && post.sessCache.hasSession === true && post.sessCache.sessionUid === 'synth-user-A' && post.sessCache.at > 0 &&
      post.sessCache.epoch === post.epoch && post.sessCache.repoch === post.roleEpoch && post.roleEpoch > roleBeforeLoss,
      JSON.stringify({ cache: post.sessCache, epoch: post.epoch, roleEpoch: post.roleEpoch }));
    await ctx.close();
    check('H12 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H13. (R5) 최신 읽기 → 승인 성공: 법정 기록 10키·이력 보존 + 새 updated_at + 연속 전환
     ====================================================================== */
  section('H13. (R5) 최신 읽기 → 승인 성공 — 법정 기록 10키·이력 보존 + 새 updated_at 갱신 + 연속 전환');
  {
    const T0 = '2026-12-26T01:00:00Z';
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: complianceRows({}) };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    await sleep(120);
    await page.evaluate(() => window.__hseTest.resetLog());
    await page.click('#dList [data-dact="approved"][data-id="a-doc-1"]');
    await sleep(350);
    const logU1 = await page.evaluate(() => window.__hseTest.log.filter((x) => x.op === 'jsa_documents:update'));
    const row1 = await rowOf(page, 'a-doc-1');
    const st1 = await stateInfo(page);
    const doc1 = st1.dash && st1.dash.docs.find((d) => d.id === 'a-doc-1');
    check('승인 UPDATE 에 낙관적 잠금 조건 updated_at=읽은 버전 포함(id·user_id·updated_at)',
      logU1.length === 1 && hasEq(logU1[0], 'id', 'a-doc-1') && hasEq(logU1[0], 'user_id', 'synth-user-A') && hasEq(logU1[0], 'updated_at', T0),
      JSON.stringify(logU1[0] && logU1[0].eqs));
    check('최신 읽기 → 승인 성공: status=approved · 법정 기록 10키 전부 보존',
      row1.status === 'approved' && JSON.stringify(row1.workflow.compliance) === JSON.stringify(COMPLIANCE_BASE) && Object.keys(row1.workflow.compliance || {}).length === 10,
      JSON.stringify({ status: row1.status, keys: Object.keys(row1.workflow.compliance || {}) }));
    check('승인 성공: 기존 이력 보존 + 새 승인 이력 추가(2건)',
      Array.isArray(row1.workflow.history) && row1.workflow.history.length === 2 && row1.workflow.history[0].to === 'reviewed' && row1.workflow.history[1].to === 'approved',
      JSON.stringify(row1.workflow.history));
    check('승인 성공: DB 새 updated_at 이 읽은 버전과 다르고 대시보드 레코드에 반영',
      typeof row1.updated_at === 'string' && !!row1.updated_at && row1.updated_at !== T0 && !!doc1 && doc1.updatedAt === row1.updated_at && doc1.status === 'approved',
      JSON.stringify({ newAt: row1.updated_at, dashAt: doc1 && doc1.updatedAt, dashStatus: doc1 && doc1.status }));
    check('승인 성공: UI 성공 표시', hasToastSuccess(st1), JSON.stringify({ toast: st1.toast }));
    /* 연속 전환(승인 → 검토완료 되돌리기)도 새 버전으로 안전하게 성공해야 한다 */
    await page.waitForSelector('#dList [data-dact="reviewed"][data-id="a-doc-1"]', { timeout: 4000 });
    await page.click('#dList [data-dact="reviewed"][data-id="a-doc-1"]');
    await sleep(350);
    const logU2 = await page.evaluate(() => window.__hseTest.log.filter((x) => x.op === 'jsa_documents:update'));
    const row2 = await rowOf(page, 'a-doc-1');
    check('연속 전환: 두 번째 UPDATE 도 새 updated_at 을 잠금 조건으로 사용 · 성공',
      logU2.length === 2 && hasEq(logU2[1], 'updated_at', row1.updated_at) && row2.status === 'reviewed' && row2.updated_at !== row1.updated_at,
      JSON.stringify({ eqs2: logU2[1] && logU2[1].eqs, status: row2.status, at2: row2.updated_at }));
    check('연속 전환 뒤에도 법정 기록 10키·이력 3건 보존',
      JSON.stringify(row2.workflow.compliance) === JSON.stringify(COMPLIANCE_BASE) && row2.workflow.history.length === 3,
      JSON.stringify({ keys: Object.keys(row2.workflow.compliance || {}).length, history: row2.workflow.history.length }));
    await ctx.close();
    check('H13 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H14. (R5) 동일 소유자 stale compliance — 최신 참여 명단 저장 뒤 옛 버전 승인 → 차단·덮어쓰기 0
     ====================================================================== */
  section('H14. (R5) 동일 소유자 stale compliance — 더 최신 참여자 명단 저장 뒤 옛 버전 승인 → 차단·UI/캐시 미변경');
  {
    const T0 = '2026-12-26T01:00:00Z';
    const NEW_PART = '생산2팀 홍길동(조작), 김철수(정비), 박신규(입회) — 2027-01-01 수정';
    const NEW_AT = '2026-12-31T09:00:00Z';
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: complianceRows({}) };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    await sleep(120);
    const lsBefore = await dumpLS(page);
    await page.evaluate(() => window.__hseTest.resetLog());
    /* 더 최신의 참여 근로자 명단 수정이 DB 에 저장됨 — 화면의 대시보드 레코드는 옛 스냅샷(T0·옛 명단) 그대로 */
    await page.evaluate(({ NEW_PART, NEW_AT }) => {
      const r = window.__HSE_TEST_CFG.rows.jsa_documents.find((x) => x.id === 'a-doc-1');
      r.workflow.compliance.raParticipants = NEW_PART;
      r.updated_at = NEW_AT;
    }, { NEW_PART, NEW_AT });
    await page.click('#dList [data-dact="approved"][data-id="a-doc-1"]');
    await sleep(350);
    const logU = await page.evaluate(() => window.__hseTest.log.filter((x) => x.op === 'jsa_documents:update'));
    const muts = await mutations(page);
    const rowAfter = await rowOf(page, 'a-doc-1');
    const stAfter = await stateInfo(page);
    const docAfter = stAfter.dash && stAfter.dash.docs.find((d) => d.id === 'a-doc-1');
    const lsAfter = await dumpLS(page);
    check('stale 승인 시도: 옛 updated_at 조건으로 1회 전송됐지만 0행 업데이트 → mutation 0',
      logU.length === 1 && hasEq(logU[0], 'updated_at', T0) && muts.length === 0,
      JSON.stringify({ eqs: logU[0] && logU[0].eqs, muts }));
    check('최신 참여 명단·updated_at·상태 보존(옛 값 덮어쓰기 0)',
      rowAfter.status === 'reviewed' && rowAfter.updated_at === NEW_AT && rowAfter.workflow.compliance.raParticipants === NEW_PART && !rowAfter.workflow.approved,
      JSON.stringify({ status: rowAfter.status, at: rowAfter.updated_at, part: rowAfter.workflow.compliance.raParticipants }));
    check('법정 기록 10키·기존 이력 1건 그대로',
      Object.keys(rowAfter.workflow.compliance || {}).length === 10 && Object.keys(rowAfter.workflow.compliance).every((k) => COMPLIANCE_BASE[k] === rowAfter.workflow.compliance[k] || k === 'raParticipants') && rowAfter.workflow.history.length === 1,
      JSON.stringify({ keys: Object.keys(rowAfter.workflow.compliance || {}), history: rowAfter.workflow.history.length }));
    check('UI/캐시 미변경: 대시보드 레코드 status=reviewed·updatedAt=T0 그대로',
      !!docAfter && docAfter.status === 'reviewed' && docAfter.updatedAt === T0 && !rowAfter.workflow.approved,
      JSON.stringify({ dashStatus: docAfter && docAfter.status, dashAt: docAfter && docAfter.updatedAt }));
    check('성공 표시 0 · "최신 내용으로 새로고침 후 다시 확인" 경고 안내',
      !hasToastSuccess(stAfter) && hasToastWarn(stAfter), JSON.stringify({ toast: stAfter.toast, cls: stAfter.toastCls }));
    check('로컬 저장소 변화 0', JSON.stringify(lsAfter) === JSON.stringify(lsBefore), 'changed=' + Object.keys(lsAfter).filter((k) => lsAfter[k] !== lsBefore[k]).join(','));
    await ctx.close();
    check('H14 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H15. (R5) 동일 소유자 stale history — 최신 reviewed/반려 이력 추가 뒤 옛 버전 승인 → 차단·이력 보존
     ====================================================================== */
  section('H15. (R5) 동일 소유자 stale history — 더 최신 검토 이력 저장 뒤 옛 버전 승인 → 차단·이력 보존');
  {
    const T0 = '2026-12-26T01:00:00Z';
    const NEW_AT = '2026-12-31T10:00:00Z';
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: complianceRows({}) };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    await sleep(120);
    await page.evaluate(() => window.__hseTest.resetLog());
    /* 더 최신의 반려(검토 이력) 저장 — 화면 레코드는 옛 reviewed 스냅샷 그대로 */
    await page.evaluate(({ NEW_AT }) => {
      const r = window.__HSE_TEST_CFG.rows.jsa_documents.find((x) => x.id === 'a-doc-1');
      r.status = 'rejected';
      r.workflow.history.push({ at: NEW_AT, from: 'reviewed', to: 'rejected', by: '박승인A', note: '보완 후 재상신' });
      r.workflow.rejected = { by: '박승인A', at: NEW_AT, reason: '보완 후 재상신' };
      r.updated_at = NEW_AT;
    }, { NEW_AT });
    await page.click('#dList [data-dact="approved"][data-id="a-doc-1"]');
    await sleep(350);
    const logU = await page.evaluate(() => window.__hseTest.log.filter((x) => x.op === 'jsa_documents:update'));
    const muts = await mutations(page);
    const rowAfter = await rowOf(page, 'a-doc-1');
    const stAfter = await stateInfo(page);
    const docAfter = stAfter.dash && stAfter.dash.docs.find((d) => d.id === 'a-doc-1');
    check('stale 승인 시도: 1회 전송 · 0행 업데이트 → mutation 0', logU.length === 1 && hasEq(logU[0], 'updated_at', T0) && muts.length === 0, JSON.stringify({ muts }));
    check('최신 이력 2건·반려 기록·상태 rejected 보존(이력 삭제 0)',
      rowAfter.status === 'rejected' && rowAfter.workflow.history.length === 2 && rowAfter.workflow.history[1].to === 'rejected' && rowAfter.workflow.history[1].note === '보완 후 재상신' && rowAfter.workflow.rejected && rowAfter.workflow.rejected.reason === '보완 후 재상신',
      JSON.stringify({ status: rowAfter.status, history: rowAfter.workflow.history, rejected: rowAfter.workflow.rejected }));
    check('updated_at 이 최신 값 유지 · approved 기록 없음', rowAfter.updated_at === NEW_AT && !rowAfter.workflow.approved, JSON.stringify({ at: rowAfter.updated_at, approved: rowAfter.workflow.approved }));
    check('UI/캐시 미변경: 대시보드 레코드 옛 reviewed·T0 그대로 · 성공 표시 0 · 경고 안내',
      !!docAfter && docAfter.status === 'reviewed' && docAfter.updatedAt === T0 && !hasToastSuccess(stAfter) && hasToastWarn(stAfter),
      JSON.stringify({ dashStatus: docAfter && docAfter.status, dashAt: docAfter && docAfter.updatedAt, toast: stAfter.toast }));
    await ctx.close();
    check('H15 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H16. (R5) 버전 누락(updated_at 없음) 승인 시도 → fail-closed 차단 · update 0
     ====================================================================== */
  section('H16. (R5) 버전 누락(missing updated_at) 승인 시도 → fail-closed 차단 · 요청 0 · UI/캐시 미변경');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: complianceRows({ missingVersion: true }) };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    await sleep(120);
    const stPre = await stateInfo(page);
    const docPre = stPre.dash && stPre.dash.docs.find((d) => d.id === 'a-doc-1');
    check('전제: 행에 updated_at 이 없어 대시보드 레코드 updatedAt 이 빈 값', !!docPre && docPre.updatedAt === '', JSON.stringify({ updatedAt: docPre && docPre.updatedAt }));
    await page.evaluate(() => window.__hseTest.resetLog());
    await page.click('#dList [data-dact="approved"][data-id="a-doc-1"]');
    await sleep(300);
    const upd = await ops(page, 'jsa_documents:update');
    const rowAfter = await rowOf(page, 'a-doc-1');
    const stAfter = await stateInfo(page);
    const docAfter = stAfter.dash && stAfter.dash.docs.find((d) => d.id === 'a-doc-1');
    check('버전 누락: 원격 update 요청 0 · mutation 0 (dispatch 전 fail-closed)', upd === 0 && (await mutations(page)).length === 0, 'updateOps=' + upd);
    check('버전 누락: DB 행·대시보드 레코드 status reviewed 그대로 · approved 0',
      rowAfter.status === 'reviewed' && !rowAfter.workflow.approved && !!docAfter && docAfter.status === 'reviewed' && docAfter.updatedAt === '',
      JSON.stringify({ dbStatus: rowAfter.status, dashStatus: docAfter && docAfter.status }));
    check('버전 누락: 성공 표시 0 · "새로고침 후 다시 확인" 경고 안내', !hasToastSuccess(stAfter) && hasToastWarn(stAfter), JSON.stringify({ toast: stAfter.toast, cls: stAfter.toastCls }));
    /* 직접 호출도 동일하게 fail-closed */
    const direct = await page.evaluate(async () => {
      const T = window.JSAP45.__test; window.__hseTest.resetLog();
      const rec = { id: 'a-doc-1', origin: 'remote', ownerId: 'synth-user-A', status: 'reviewed', workflow: { history: [] } };
      const r = await T.changeStatus(rec, 'approved', { accountSnapshot: T.accountSnapshot() });
      return { r, status: rec.status, upd: window.__hseTest.ops('jsa_documents:update') };
    });
    check('버전 누락 직접 호출 → false · update 요청 0 · rec 상태 미변경', direct && direct.r === false && direct.upd === 0 && direct.status === 'reviewed', JSON.stringify(direct));
    await ctx.close();
    check('H16 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H17. (R5) 타 소유자 / 역할 강등 차단 유지 (낙관적 잠금 추가 뒤에도)
     ====================================================================== */
  section('H17. (R5) 타 소유자 · 역할 강등 차단 유지');
  {
    const cfg = { authDelayMs: 60, session: SESS_A, role: 'member', rows: complianceRows({}) };
    const { ctx, page, pageErrors } = await newPage(cfg, { 'hse.jsa.actors.v2.u.synth-user-A': A_ACTORS });
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await openDash(page);
    await sleep(120);
    /* 타 소유자(B 문서) rec 를 A 세션으로 승인 시도 */
    const other = await page.evaluate(async () => {
      const T = window.JSAP45.__test; window.__hseTest.resetLog();
      const rec = { id: 'b-doc-1', origin: 'remote', ownerId: 'synth-user-B', status: 'reviewed', workflow: { history: [] }, updatedAt: '2026-12-26T02:00:00Z' };
      const r = await T.changeStatus(rec, 'approved', { accountSnapshot: T.accountSnapshot() });
      return { r, status: rec.status, upd: window.__hseTest.ops('jsa_documents:update') };
    });
    const rowB = await rowOf(page, 'b-doc-1');
    check('타 소유자(B) 문서 승인 시도 → false · update 0 · B 행 불변', other && other.r === false && other.upd === 0 && other.status === 'reviewed' && rowB.status === 'reviewed' && !rowB.workflow.approved, JSON.stringify({ other, rowB: rowB.status }));
    /* 같은 UID 라도 역할 강등(member→pending) → 승인 차단 */
    await page.evaluate(() => { const T = window.JSAP45.__test; window.__r5rec = T.dashState().docs.find((d) => d.id === 'a-doc-1'); window.__hseTest.resetLog(); });
    await setRole(page, 'pending');
    await waitRole(page, 'pending');
    await sleep(80);
    await page.evaluate(() => window.__hseTest.resetLog());
    const down = await page.evaluate(async () => {
      const T = window.JSAP45.__test;
      const rec = window.__r5rec;
      const r = await T.changeStatus(rec, 'approved', {});
      return { r, status: rec.status, upd: window.__hseTest.ops('jsa_documents:update'), canAdmin: T.accountSnapshot().admin };
    });
    const rowA = await rowOf(page, 'a-doc-1');
    check('역할 강등(member→pending) 뒤 승인 시도 → false · update 0 · A 행 reviewed 그대로',
      down && down.r === false && down.upd === 0 && down.status === 'reviewed' && down.canAdmin === false && rowA.status === 'reviewed' && !rowA.workflow.approved,
      JSON.stringify({ down, rowA: rowA.status }));
    await ctx.close();
    check('H17 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     H18. (R5 통합) jsa.html 에 PR89 법정 기록·racompliance-r2 마커 + PR79 p45 R5 캐시버스팅 공존
     ====================================================================== */
  section('H18. (R8 통합) PR #89 법정 기록 10필드·PR #90 riskout-cols·PR #79 통합 마커 + jsa-p45 R5 캐시버스팅 공존');
  {
    const html = fs.readFileSync(path.join(ROOT, 'jsa.html'), 'utf8');
    const raIds = ['fRaType', 'fRaDate', 'fRaOwner', 'fRaParticipants', 'fRaRep', 'fRaJoinMethod', 'fRaSharePlan', 'fRaShareResult', 'fRaShareTarget', 'fRaImproveDone'];
    const miss = raIds.filter((id) => !new RegExp('id="' + id + '"').test(html));
    check('PR #89 법정 기록 입력칸 10개 + raComplianceBox 유지', /id="raComplianceBox"/.test(html) && miss.length === 0, 'missing=' + JSON.stringify(miss));
    check('PR #89 법정 기록 유지 + R8 통합 스크립트 마커(jsa.js pr79-r8-pr90-sync·jsa-eval.js riskout-cols) 유지',
      /js\/jsa\.js\?v=20270102-pr79-r8-pr90-sync/.test(html) && /js\/jsa-eval\.js\?v=20270101-riskout-cols/.test(html) &&
      /css\/components\.css\?v=20270101-riskout-mobile/.test(html));
    check('PR #79 jsa-p45.js 캐시버스팅 R5 마커 유지(중복 1개)', (html.match(/js\/jsa-p45\.js\?v=20270101-qa01-r5/g) || []).length === 1);
    check('jsa.html 에 병합 충돌 마커 없음', !/^(<<<<<<< |=======$|>>>>>>> )/m.test(html));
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
