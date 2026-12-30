/**
 * CLAUDE-QA-01 — JSA 결재자 이름(dAuthor·dReviewer·dApprover) 계정별·게스트별 분리
 * 실제 브라우저(Playwright · Chromium) 격리 합성 회귀 시험 (0원 · 외부 네트워크 0 · 실제 계정/DB 0)
 *
 *   PLAYWRIGHT_CORE=... PW_EXE=... node tests/claude-qa01-actor-isolation.browser.mjs
 *
 * 작업트리의 실제 jsa.html·js/jsa.js·js/jsa-p45.js·js/auth.js 를 로컬 정적 서버로 서빙하고
 * Supabase(vendor/supabase-js) 요청만 인메모리 가짜 클라이언트로 대체한다(합성 계정 synth-user-A/B).
 *
 * 대상(plan.md 요구 4):
 *   ① 회원 A 입력 → 로그아웃 / 회원 B 전환 시 입력칸 초기화 · A 값 비노출
 *   ② 회원 A 재로그인 시 본인 값 복원 (hse.jsa.actors.v2.u.<uid>)
 *   ③ 게스트 입력 → 새 탭/새 세션 · 비로그인 전환 시 노출 0 (게스트는 sessionStorage 에만)
 *   ④ auth 확인 전(unknown) · 전환 중(transition) · 실패(failed) 읽기·쓰기 차단
 *   + 구 공용 키 hse.jsa.actors.v1 은 읽지도·이관하지도·삭제하지도 않고 그대로(원문 불변·미표시)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT_DIR = process.env.QA01_OUT || path.join(ROOT, 'deliverables', 'claude-qa01-actor-isolation');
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

/* ---------------- 가짜 Supabase (인메모리 · 합성 · 지연/실패 지원) ---------------- */
const FAKE_SUPABASE = String.raw`
(function () {
  function cfg() { return window.__HSE_TEST_CFG || {}; }
  function delay(ms) { return new Promise(function (r) { setTimeout(r, Math.max(0, Number(ms) || 0)); }); }
  function sess() { var c = cfg(); return c.session ? JSON.parse(JSON.stringify(c.session)) : null; }
  var listeners = [];
  window.__hseTest = {
    log: [],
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
    listeners: listeners
  };
  function authGetSession() {
    var c = cfg(); var snap = sess(); var fail = !!c.authFail; var ms = Number(c.authDelayMs) || 0;
    window.__hseTest.log.push({ op: 'getSession', t: Math.round(performance.now()) });
    return delay(ms).then(function () {
      if (fail) throw new Error('simulated auth failure');
      return { data: { session: snap }, error: null };
    });
  }
  function rpc(name) {
    var c = cfg();
    var ms = Number(c.roleDelayMs) || 0;
    window.__hseTest.log.push({ op: 'rpc:' + name, t: Math.round(performance.now()) });
    return delay(ms).then(function () {
      if (c.roleFail) return { data: null, error: { message: 'simulated role failure' } };
      var role = (typeof c.role === 'string') ? c.role : 'member';
      if (name === 'sync_my_member_profile') return { data: role ? { role: role } : null, error: null };
      if (name === 'hse_my_role') return { data: role || null, error: null };
      if (name === 'hse_is_admin') return { data: role === 'admin' || role === 'super_admin', error: null };
      return { data: null, error: null };
    });
  }
  function makeBuilder(table) {
    var st = { table: table, op: 'select', cols: '*', payload: null, single: false, eqs: [] };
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
      then: function (res, rej) { return run(st).then(res, rej); }
    };
    return api;
  }
  function run(st) {
    var c = cfg(); var tables = c.rows || {}; var delays = c.tableDelays || {}; var fails = c.tableFail || {};
    var ms = Number(delays[st.table]) || 0;
    window.__hseTest.log.push({ op: st.table + ':' + st.op, t: Math.round(performance.now()) });
    return delay(ms).then(function () {
      if (st.op === 'select') {
        if (fails[st.table]) return { data: null, error: { message: 'simulated table failure (' + st.table + ')' } };
        var rows = (tables[st.table] || []).map(function (r) { return Object.assign({}, r); });
        var s = sess();
        rows = rows.filter(function (r) { return r.user_id == null ? true : (s && s.user && String(r.user_id) === String(s.user.id)); });
        st.eqs.forEach(function (e) {
          if (e[0] === 'is_mine' && e[1] === true) rows = rows.filter(function (r) { return r.is_mine === true; });
          else rows = rows.filter(function (r) { return r[e[0]] === e[1]; });
        });
        if (st.single) return { data: rows[0] || null, error: null };
        return { data: rows, error: null };
      }
      return { data: st.retCols ? (Array.isArray(st.payload) ? st.payload : [st.payload]) : null, error: null };
    });
  }
  var client = {
    auth: {
      getSession: authGetSession,
      getUser: function () { var s = sess(); return Promise.resolve({ data: { user: s && s.user }, error: null }); },
      onAuthStateChange: function (cb) { var l = { cb: cb }; listeners.push(l); return { data: { subscription: { unsubscribe: function () { var i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); } } } }; },
      signOut: function () { var c = cfg(); return delay(Number(c.signOutDelayMs) || 0).then(function () { c.session = null; window.__hseTest.fire('SIGNED_OUT', null); return { error: null }; }); },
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
const ROWS = {
  jsa_documents: [
    { id: 'a-doc-1', user_id: 'synth-user-A', doc_no: 'SYN-A-001', revision_no: 1, job_title: '합성A 배관 작업', status: 'draft', updated_at: '2026-12-26T01:00:00Z', created_at: '2026-12-26T01:00:00Z' },
    { id: 'b-doc-1', user_id: 'synth-user-B', doc_no: 'SYN-B-001', revision_no: 0, job_title: '합성B 전기 작업', status: 'draft', updated_at: '2026-12-26T02:00:00Z', created_at: '2026-12-26T02:00:00Z' }
  ]
};
const V1_LEGACY = JSON.stringify({ author: '구작성', reviewer: '구검토', approver: '구승인' });
const A_STORED = JSON.stringify({ author: '김작성A', reviewer: '이검토A', approver: '박승인A' });
const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };

const { srv, port } = await startServer();
const BASE = 'http://127.0.0.1:' + port + '/';
const browser = await chromium.launch({ executablePath: PW_EXE || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

async function newPage(cfg, seed) {
  const ctx = await browser.newContext(DESKTOP);
  /* 외부 CDN(폰트)만 차단 — 로컬 서버·가짜 supabase 만 사용한다 */
  await ctx.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await ctx.route('https://fonts.gstatic.com/**', (r) => r.abort());
  await ctx.addInitScript(({ c, s }) => {
    window.__HSE_TEST_CFG = c;
    try {
      if (s) Object.keys(s).forEach((k) => localStorage.setItem(k, s[k]));
    } catch (e) {}
  }, { c: cfg, s: seed || null });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
  return { ctx, page, pageErrors };
}

const fields = (page) => page.evaluate(() => ({
  a: (document.getElementById('dAuthor') || {}).value,
  r: (document.getElementById('dReviewer') || {}).value,
  p: (document.getElementById('dApprover') || {}).value
}));
const authInfo = (page) => page.evaluate(() => ({
  authState: window.JSA && window.JSA.state ? window.JSA.state.authState : null,
  uid: window.JSA && window.JSA.state ? window.JSA.state.accountUid : null,
  role: (window.HSEAuth && HSEAuth.role) ? HSEAuth.role() : null,
  roleConfirmed: (window.HSEAuth && HSEAuth.roleConfirmed) ? HSEAuth.roleConfirmed() : null
}));
const dumpStore = (page) => page.evaluate(() => {
  const o = { ls: {}, ss: {} };
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o.ls[k] = localStorage.getItem(k); } } catch (e) {}
  try { for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i); o.ss[k] = sessionStorage.getItem(k); } } catch (e) {}
  return o;
});
const setField = (page, id, val) => page.evaluate(({ id, val }) => {
  const el = document.getElementById(id);
  if (!el) return false;
  el.value = val;
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}, { id, val });
const typeActors = async (page, a, r, p) => {
  await setField(page, 'dAuthor', a);
  await setField(page, 'dReviewer', r);
  await setField(page, 'dApprover', p);
};
const clearFieldsRaw = (page) => page.evaluate(() => {
  ['dAuthor', 'dReviewer', 'dApprover'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
});
const refreshDash = (page) => page.evaluate(async () => {
  try { if (window.JSAP45 && JSAP45.refreshDashboard) await JSAP45.refreshDashboard(); } catch (e) {}
  await new Promise((r) => setTimeout(r, 30));
});
const waitState = (page, authState, uid) => page.waitForFunction(({ authState, uid }) => {
  const st = window.JSA && window.JSA.state;
  if (!st) return false;
  if (st.authState !== authState) return false;
  if (uid !== null && uid !== undefined && String(st.accountUid) !== String(uid)) return false;
  return true;
}, { authState, uid }, { timeout: 12000 });
const waitMemberRole = (page) => page.waitForFunction(() => window.HSEAuth && HSEAuth.roleConfirmed && HSEAuth.roleConfirmed() === true && HSEAuth.role() === 'member', null, { timeout: 12000 });

try {
  /* ======================================================================
     S1. 회원 A — 확인 전에는 읽지도 쓰지도 않는다 → 확인 후 A 값 저장·복원
     ====================================================================== */
  section('S1. auth 확인 전(unknown) 읽기·쓰기 차단 → 회원 A 확인 후 계정 키 저장');
  const seedA = {
    'hse.jsa.actors.v1': V1_LEGACY,
    'hse.jsa.actors.v2.u.synth-user-A': A_STORED
  };
  {
    const cfg = { authDelayMs: 1500, session: SESS_A, role: 'member', rows: ROWS };
    const { ctx, page, pageErrors } = await newPage(cfg, seedA);
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await sleep(250);
    const info0 = await authInfo(page);
    check('로딩 직후(auth 1500ms 지연 중) JSA.state.authState=unknown · 계정 미확정', info0.authState === 'unknown', JSON.stringify(info0));
    await clearFieldsRaw(page);
    await typeActors(page, '미확인작성', '미확인검토', '미확인승인');
    await sleep(60);
    const st0 = await dumpStore(page);
    const anyWritten0 = JSON.stringify(st0).includes('미확인작성') || JSON.stringify(st0).includes('미확인검토');
    check('unknown 상태 입력 변경 → 저장소 어디에도 쓰지 않음(쓰기 차단)', !anyWritten0, 'written=' + anyWritten0);
    /* 확인 전 읽기 차단: A 키·v1 은 이미 있지만 입력칸은 비어 있어야 한다 */
    await refreshDash(page);
    const f0 = await fields(page);
    check('unknown 상태 강제 대시보드 렌더 → A 저장값·v1 값을 읽어 표시하지 않음', f0.a === '' && f0.r === '' && f0.p === '', JSON.stringify(f0));
    /* auth 확인 완료 → 회원 A */
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    const infoA = await authInfo(page);
    check('1500ms 뒤 회원 A 확정(member · accountUid=synth-user-A · 역할 확인됨)', infoA.authState === 'member' && infoA.uid === 'synth-user-A' && infoA.roleConfirmed === true && infoA.role === 'member', JSON.stringify(infoA));
    await clearFieldsRaw(page);
    await refreshDash(page);
    const fA = await fields(page);
    check('회원 A 확인 후 렌더 → 계정 키(hse.jsa.actors.v2.u.synth-user-A)의 본인 값 복원', fA.a === '김작성A' && fA.r === '이검토A' && fA.p === '박승인A', JSON.stringify(fA));
    await page.evaluate(() => { try { window.JSAP45.openAdmin('dashboard'); } catch (e) {} });
    await sleep(80);
    const da = await page.evaluate(() => document.getElementById('viewDash') && !document.getElementById('viewDash').classList.contains('hidden'));
    check('회원 A: 승인·이력 대시보드(#viewDash) 열림(정회원 권한)', da === true);
    check('v1 구 공용 키는 읽지 않음(구작성 미표시)', !/구작성|구검토|구승인/.test(JSON.stringify(fA)));
    await ctx.close();
    check('S1 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     S2~S4. A 입력 → 로그아웃(초기화) → B 전환(초기화) → B 입력 → A 재로그인(복원)
     ====================================================================== */
  section('S2. 회원 A 입력 → 로그아웃 / 회원 B 전환 시 입력칸 초기화 · A 값 비노출');
  const seedLegacy = { 'hse.jsa.actors.v1': V1_LEGACY };
  {
    const cfg = { authDelayMs: 80, session: SESS_A, role: 'member', rows: ROWS };
    const { ctx, page, pageErrors } = await newPage(cfg, seedLegacy);
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await refreshDash(page);
    const fStart = await fields(page);
    check('회원 A 초기: v1(구작성) 미표시 · 입력칸 빈 값', fStart.a === '' && fStart.r === '' && fStart.p === '', JSON.stringify(fStart));

    await typeActors(page, '김작성A', '이검토A', '박승인A');
    await sleep(60);
    const st1 = await dumpStore(page);
    check('A 입력 저장 → localStorage hse.jsa.actors.v2.u.synth-user-A 에 JSON 저장',
      st1.ls['hse.jsa.actors.v2.u.synth-user-A'] === A_STORED, st1.ls['hse.jsa.actors.v2.u.synth-user-A'] || '(없음)');
    check('v1 키는 이관·삭제 없이 원문 그대로', st1.ls['hse.jsa.actors.v1'] === V1_LEGACY, st1.ls['hse.jsa.actors.v1'] || '(없음)');
    check('게스트 키·sessionStorage 에 A 값 없음', !st1.ss['hse.jsa.actors.v2.guest'] && !st1.ls['hse.jsa.actors.v2.guest'], JSON.stringify(st1.ss));

    /* 로그아웃 → 게스트 */
    await page.evaluate(() => window.HSEAuth.logout());
    await waitState(page, 'guest', '');
    const fOut = await fields(page);
    check('① A → 로그아웃 직후 입력칸 3개 모두 초기화', fOut.a === '' && fOut.r === '' && fOut.p === '', JSON.stringify(fOut));
    await refreshDash(page);
    const fGuest = await fields(page);
    const stOut = await dumpStore(page);
    check('로그아웃 뒤 대시보드 렌더에도 A 값 재표시 0(입력칸 빈 값)', fGuest.a === '' && fGuest.r === '' && fGuest.p === '', JSON.stringify(fGuest));
    check('로그아웃 뒤: A 계정 키는 보존(재로그인 복원용) · localStorage 로 변경 없음', stOut.ls['hse.jsa.actors.v2.u.synth-user-A'] === A_STORED);
    check('로그아웃 뒤: 입력칸 A 값은 어디에도 게스트로 기록되지 않음', !JSON.stringify(stOut.ss).includes('김작성A') && !JSON.stringify(stOut.ls).includes('게스트') && stOut.ls['hse.jsa.actors.v2.guest'] === undefined);

    /* 회원 B 전환 */
    await page.evaluate(() => window.__hseTest.signInAs('synth-user-B', '합성B'));
    await waitState(page, 'member', 'synth-user-B');
    await waitMemberRole(page);
    const fB0 = await fields(page);
    check('① A → 회원 B 전환 직후 입력칸 초기화(A 값 비노출)', fB0.a === '' && fB0.r === '' && fB0.p === '', JSON.stringify(fB0));
    await refreshDash(page);
    const fB1 = await fields(page);
    check('B 전환 뒤 대시보드 렌더에도 A 값 비노출(입력칸 빈 값)', fB1.a === '' && fB1.r === '' && fB1.p === '', JSON.stringify(fB1));
    await typeActors(page, '김작성B', '이검토B', '박승인B');
    await sleep(60);
    const stB = await dumpStore(page);
    check('B 입력 저장 → localStorage hse.jsa.actors.v2.u.synth-user-B 에 저장',
      stB.ls['hse.jsa.actors.v2.u.synth-user-B'] === JSON.stringify({ author: '김작성B', reviewer: '이검토B', approver: '박승인B' }),
      stB.ls['hse.jsa.actors.v2.u.synth-user-B'] || '(없음)');
    check('B 저장이 A 키를 덮어쓰지 않음(A 키 불변)', stB.ls['hse.jsa.actors.v2.u.synth-user-A'] === A_STORED);
    check('v1 키 불변(원문 그대로)', stB.ls['hse.jsa.actors.v1'] === V1_LEGACY);

    /* A 재로그인 → 본인 값 복원 */
    section('S3. 회원 A 재로그인 시 본인 값 복원');
    await page.evaluate(() => window.__hseTest.signInAs('synth-user-A', '합성A'));
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    const fRe0 = await fields(page);
    check('A 재로그인 직후 입력칸 초기화(B 값 비노출)', fRe0.a === '' && fRe0.r === '' && fRe0.p === '', JSON.stringify(fRe0));
    await refreshDash(page);
    const fRe = await fields(page);
    check('② A 재로그인 → 대시보드 렌더에서 본인 값 복원', fRe.a === '김작성A' && fRe.r === '이검토A' && fRe.p === '박승인A', JSON.stringify(fRe));
    await ctx.close();
    check('S2~S3 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     S4. 게스트 입력 → 새 탭/세션·비로그인 전환 시 노출 0 (sessionStorage 전용)
     ====================================================================== */
  section('S4. 게스트 입력 → sessionStorage 에만 저장 · 새 탭/새 세션·비로그인 전환 시 노출 0');
  {
    const cfg = { authDelayMs: 80, session: null, role: null, rows: ROWS };
    const { ctx, page, pageErrors } = await newPage(cfg, seedLegacy);
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'guest', '');
    await typeActors(page, '게스트작성', '게스트검토', '게스트승인');
    await sleep(60);
    const stG = await dumpStore(page);
    check('게스트 입력 → sessionStorage hse.jsa.actors.v2.guest 에만 저장',
      stG.ss['hse.jsa.actors.v2.guest'] === JSON.stringify({ author: '게스트작성', reviewer: '게스트검토', approver: '게스트승인' }),
      stG.ss['hse.jsa.actors.v2.guest'] || '(없음)');
    check('게스트 입력 → localStorage 에 게스트 키 없음(공용 기기 영구 잔존 0)',
      stG.ls['hse.jsa.actors.v2.guest'] === undefined && !Object.keys(stG.ls).some((k) => /actors\.v2\.guest/.test(k)),
      Object.keys(stG.ls).filter((k) => /actors/.test(k)).join(','));
    check('v1 키 불변(원문 그대로)', stG.ls['hse.jsa.actors.v1'] === V1_LEGACY);

    /* 같은 탭 새로고침(같은 세션) → 게스트 이름 유지(세션 한정 기억) */
    await clearFieldsRaw(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitState(page, 'guest', '');
    await refreshDash(page);
    const fG2 = await fields(page);
    check('같은 탭 새로고침(같은 세션) → 게스트 본인 입력값 유지(sessionStorage)', fG2.a === '게스트작성' && fG2.r === '게스트검토' && fG2.p === '게스트승인', JSON.stringify(fG2));

    /* 같은 브라우저(localStorage 공유) 새 탭 → sessionStorage 새것 → 게스트 이름 노출 0 */
    const page2 = await ctx.newPage();
    await page2.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page2, 'guest', '');
    await refreshDash(page2);
    const fNewTab = await fields(page2);
    const stNewTab = await dumpStore(page2);
    check('③ 새 탭(같은 브라우저·localStorage 공유) → 게스트 이름 노출 0 · sessionStorage 비어 있음',
      fNewTab.a === '' && fNewTab.r === '' && fNewTab.p === '' && stNewTab.ss['hse.jsa.actors.v2.guest'] === undefined,
      JSON.stringify(fNewTab));
    await page2.close();

    /* 비로그인 전환: 게스트 입력값이 있던 탭에서 A 로그인 → 로그아웃(게스트 복귀) 시 노출 0 */
    await page.bringToFront();
    await page.evaluate(() => window.__hseTest.signInAs('synth-user-A', '합성A'));
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    const fSwitch = await fields(page);
    const stSwitch = await dumpStore(page);
    check('③ 게스트 → 회원 A 전환: 입력칸 초기화(게스트 값 비노출)', fSwitch.a === '' && fSwitch.r === '' && fSwitch.p === '', JSON.stringify(fSwitch));
    check('게스트 → 회원 A 전환: 계정 전환 시 게스트 sessionStorage 키 제거', stSwitch.ss['hse.jsa.actors.v2.guest'] === undefined, JSON.stringify(Object.keys(stSwitch.ss)));
    await refreshDash(page);
    const fAafterG = await fields(page);
    check('회원 A 전환 뒤 렌더 → A 계정값(없음)만 읽음 · 게스트 값 재표시 0', fAafterG.a === '' && fAafterG.r === '' && fAafterG.p === '', JSON.stringify(fAafterG));

    await page.evaluate(() => window.HSEAuth.logout());
    await waitState(page, 'guest', '');
    await refreshDash(page);
    const fBackG = await fields(page);
    check('③ A 로그아웃 → 비로그인(게스트) 전환 시 이전 게스트 이름 재출현 0', fBackG.a === '' && fBackG.r === '' && fBackG.p === '', JSON.stringify(fBackG));
    await ctx.close();
    check('S4 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     S5. 전환 중(transition) · 실패(failed) 읽기·쓰기 차단
     ====================================================================== */
  section('S5. 전환 중(transition) · 실패(failed) 읽기·쓰기 차단');
  {
    const cfg = { authDelayMs: 80, session: SESS_A, role: 'member', rows: ROWS };
    const { ctx, page, pageErrors } = await newPage(cfg, seedLegacy);
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await refreshDash(page);
    await typeActors(page, '김작성A', '이검토A', '박승인A');
    await sleep(60);

    /* 전환 중: 인증 지연을 길게 하고 B 로 전환 → state=transition 동안 쓰기·읽기 차단 */
    await page.evaluate(() => window.__hseTest.set({ authDelayMs: 1200 }));
    await page.evaluate(() => window.__hseTest.signInAs('synth-user-B', '합성B'));
    await waitState(page, 'transition', null);
    const fT0 = await fields(page);
    check('전환 중(transition): 입력칸 이미 초기화(A 값 비노출)', fT0.a === '' && fT0.r === '' && fT0.p === '', JSON.stringify(fT0));
    await typeActors(page, '전환중작성', '전환중검토', '전환중승인');
    await sleep(60);
    const stT = await dumpStore(page);
    const anyT = JSON.stringify(stT).includes('전환중작성') || JSON.stringify(stT).includes('전환중검토');
    check('④ 전환 중 입력 변경 → 저장소 어디에도 쓰지 않음(쓰기 차단)', !anyT);
    /* 전환 중 강제 렌더: 저장된 A 키가 있어도 읽어 표시하지 않는다 */
    await clearFieldsRaw(page);
    await page.evaluate(() => { try { if (window.JSAP45 && JSAP45.refreshDashboard) JSAP45.refreshDashboard(); } catch (e) {} });
    await sleep(120);
    const fT1 = await fields(page);
    check('④ 전환 중 강제 렌더(응답 대기 중) → A 저장값 표시 0', fT1.a === '' && fT1.r === '' && fT1.p === '', JSON.stringify(fT1));
    await waitState(page, 'member', 'synth-user-B');
    await waitMemberRole(page);
    const stB2 = await dumpStore(page);
    check('B 확정 후: 전환 중 쓴 값은 A·B 어느 키에도 저장되지 않음', !JSON.stringify(stB2).includes('전환중작성') && !JSON.stringify(stB2).includes('전환중검토'));
    check('B 확정 후: A 키·v1 키 모두 불변', stB2.ls['hse.jsa.actors.v2.u.synth-user-A'] === A_STORED && stB2.ls['hse.jsa.actors.v1'] === V1_LEGACY);

    /* white-box: authState 를 unknown / failed 로 둔 채 저장된 A 키 + v1 을 읽으려 하면 차단 */
    await page.evaluate(() => window.__hseTest.set({ authDelayMs: 30 }));
    for (const stName of ['unknown', 'failed', 'transition']) {
      /* 메모리에 이전 계정 UID 가 남아 있는 위험한 조합을 그대로 만든다: authState 만 미확정 */
      await page.evaluate((stName) => { window.JSA.state.authState = stName; window.JSA.state.accountUid = 'synth-user-A'; }, stName);
      await clearFieldsRaw(page);
      await refreshDash(page);
      const fs2 = await fields(page);
      const blockRead = fs2.a === '' && fs2.r === '' && fs2.p === '';
      check('④ authState=' + stName + ' 강제 상태(이전 UID 잔존)에서 저장된 A 키·v1 읽기 차단(빈 값 유지)', blockRead, JSON.stringify(fs2));
    }
    await page.evaluate(() => { window.JSA.state.authState = 'member'; window.JSA.state.accountUid = 'synth-user-A'; });
    await clearFieldsRaw(page);
    await refreshDash(page);
    const fBack = await fields(page);
    check('대조군: member 복원 후 렌더 → A 저장값 정상 표시(읽기 경로 자체는 정상)', fBack.a === '김작성A' && fBack.r === '이검토A' && fBack.p === '박승인A', JSON.stringify(fBack));
    await ctx.close();
    check('S5 전환 중 시험 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }
  {
    /* auth 실패(failed) — 세션 조회 실패 시 fail-closed: 읽기·쓰기 0 */
    const cfg = { authDelayMs: 50, authFail: true, session: SESS_A, role: 'member', rows: ROWS };
    const seedAF = { 'hse.jsa.actors.v1': V1_LEGACY, 'hse.jsa.actors.v2.u.synth-user-A': A_STORED };
    const { ctx, page, pageErrors } = await newPage(cfg, seedAF);
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
      const st = window.JSA && window.JSA.state;
      return st && (st.authState === 'failed' || st.authState === 'transition');
    }, null, { timeout: 8000 });
    await sleep(300);
    const infoF = await authInfo(page);
    check('auth 실패: member·guest 로 승격하지 않고 fail-closed 상태(failed/transition) 유지', infoF.authState !== 'member' && infoF.authState !== 'guest', JSON.stringify(infoF));
    await clearFieldsRaw(page);
    await typeActors(page, '실패중작성', '실패중검토', '실패중승인');
    await sleep(80);
    const stF = await dumpStore(page);
    check('④ auth 실패(failed): 쓰기 차단(저장소에 실패중 값 없음)', !JSON.stringify(stF).includes('실패중작성') && !JSON.stringify(stF).includes('실패중검토'));
    await clearFieldsRaw(page);
    await refreshDash(page);
    const fF = await fields(page);
    check('④ auth 실패(failed): 저장된 A 키·v1 읽기 차단(빈 값 유지)', fF.a === '' && fF.r === '' && fF.p === '', JSON.stringify(fF));
    check('auth 실패: v1 키 불변', stF.ls['hse.jsa.actors.v1'] === V1_LEGACY);
    await ctx.close();
    check('auth 실패 시험 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  }

  /* ======================================================================
     S6. 구 v1 키 최종 불변 확인 (모든 시나리오가 끝난 뒤에도 원문 그대로)
     ====================================================================== */
  section('S6. 요약 — v1 구 공용 키는 읽기 0 · 이관 0 · 삭제 0');
  {
    const cfg = { authDelayMs: 50, session: SESS_A, role: 'member', rows: ROWS };
    const seed = { 'hse.jsa.actors.v1': V1_LEGACY };
    const { ctx, page } = await newPage(cfg, seed);
    await page.goto(BASE + 'jsa.html', { waitUntil: 'domcontentloaded' });
    await waitState(page, 'member', 'synth-user-A');
    await waitMemberRole(page);
    await refreshDash(page);
    const st = await dumpStore(page);
    const v2keys = Object.keys(st.ls).filter((k) => /actors\.v2/.test(k));
    check('v1 만 있는 브라우저(A 로그인) → v1 원문 그대로 · v2 로 이관 없음 · 입력칸 빈 값(v1 미사용)',
      st.ls['hse.jsa.actors.v1'] === V1_LEGACY && v2keys.length === 0, 'v2keys=' + JSON.stringify(v2keys));
    const f = await fields(page);
    check('v1 값(구작성) 입력칸 표시 0', f.a === '' && f.r === '' && f.p === '');
    await ctx.close();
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
fs.writeFileSync(path.join(OUT_DIR, 'browser-results.json'), JSON.stringify(summary, null, 2));
console.log('\n============================================================');
console.log(` CLAUDE-QA-01 결재자 이름 분리 브라우저 검증: ${passed} / ${passed + failed} PASS, 실패 ${failed}`);
console.log(' 결과 JSON: ' + path.join(OUT_DIR, 'browser-results.json'));
console.log('============================================================');
if (failures.length) { console.log('\n실패 목록:'); failures.forEach((f) => console.log(' - ' + f)); }
process.exit(failed ? 1 : 0);
