/**
 * HSE-INITIAL-STATE-UX-01 — 릴리 4건 표적 보완(#8116923230) 실제 브라우저(Playwright · Chromium) 격리 합성 시험
 *
 *   PLAYWRIGHT_CORE=... PW_EXE=... node tests/initial-state-ux01-targeted.browser.mjs
 *
 * · 작업트리의 실제 HTML/CSS/JS 를 로컬 정적 서버로 서빙하고 Supabase 요청만 인메모리 가짜 클라이언트로 대체한다.
 *   합성 계정 synth-user-A / synth-user-B, 합성 행만 — 외부 네트워크·실제 DB·실제 계정·운영 데이터·비용 0.
 * · 표적 갭 7개:
 *   T1 auth 100ms + progress 1500ms
 *   T2 fresh / stale cache
 *   T3 failure / retry
 *   T4 direct lesson / hash 직접 진입
 *   T5 new-device workspace (새 기기·빈 캐시)
 *   T6 A→B catalog pending (계정 전환 중 카탈로그 교착)
 *   T7 role error (역할 조회 오류 fail-closed · 인증/역할 구분)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT_DIR = path.join(ROOT, 'deliverables', 'initial-state-ux01-targeted');
const TL_DIR = path.join(OUT_DIR, 'timeline');
fs.mkdirSync(TL_DIR, { recursive: true });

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

/* ---------------- 가짜 Supabase (인메모리 · 합성 · 역할 오류/지연 지원) ---------------- */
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
      signInWithPassword: function () { var s = sess(); return Promise.resolve({ data: { session: s }, error: null }).then(function (r) { if (s) setTimeout(function () { listeners.slice().forEach(function (l) { try { l.cb('SIGNED_IN', s); } catch (e) {} }); }, 0); return r; }); },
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

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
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
const SESS_C = { user: { id: 'synth-user-C', email: 'synth.c@example.invalid', user_metadata: { name: '합성C' } }, access_token: 'tok-C' };
const ROWS = {
  jsa_documents: [
    { id: 'a-doc-1', user_id: 'synth-user-A', doc_no: 'SYN-A-001', revision_no: 1, job_title: '합성A 배관 작업', status: 'draft', updated_at: '2026-12-26T01:00:00Z', created_at: '2026-12-26T01:00:00Z' },
    { id: 'b-doc-1', user_id: 'synth-user-B', doc_no: 'SYN-B-001', revision_no: 0, job_title: '합성B 전기 작업', status: 'draft', updated_at: '2026-12-26T02:00:00Z', created_at: '2026-12-26T02:00:00Z' }
  ],
  hse_edu_progress: [
    { user_id: 'synth-user-A', course_id: 'hire8', module_id: 'hire8-m1', quiz_score: 100, completed_at: '2026-12-26T00:00:00Z' },
    { user_id: 'synth-user-A', course_id: 'risk-a', module_id: 'risk-a01', quiz_score: 100, completed_at: '2026-12-26T00:00:00Z' },
    { user_id: 'synth-user-B', course_id: 'hire8', module_id: 'hire8-m2', quiz_score: 100, completed_at: '2026-12-26T00:00:00Z' }
  ],
  hse_edu_certificates: [
    { user_id: 'synth-user-A', id: 1, course_id: 'hire8', holder_name: '합성A', cert_no: 'SYN-CERT-A1', hours: 8, issued_at: '2026-12-26', note: '' }
  ],
  hse_posts_public: [],
  risk_learning_state: [
    { user_id: 'synth-user-A', module_id: 'risk-a02', last_lesson_no: 3, content_version: '1.0.0', updated_at: '2026-12-26T00:00:00Z' }
  ]
};
const IPHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' };
const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function snap(page, name) { try { await page.screenshot({ path: path.join(TL_DIR, name + '.png') }); } catch (e) { console.log('    (screenshot skip ' + name + ': ' + e.message + ')'); } }
async function badgeInfo(page) {
  return page.evaluate(() => { const b = document.querySelector('[data-hb-role-badge]'); return b ? { state: b.getAttribute('data-state'), text: (b.textContent || '').replace(/\s+/g, ' ').trim() } : null; });
}
async function panel(page, sel) {
  return page.evaluate((s) => { const el = document.querySelector(s); return el ? { state: el.getAttribute('data-data-state'), text: (el.textContent || '').replace(/\s+/g, ' ').trim(), html: (el.innerHTML || '').slice(0, 600) } : null; }, sel);
}
async function gateInfo(page) {
  return page.evaluate(() => {
    const g = document.getElementById('wsGate'), ws = document.getElementById('workspaceView');
    const login = document.getElementById('wsGateLoginBtn'), retry = document.getElementById('wsGateRetryBtn');
    return { gateVisible: !!(g && !g.hidden), wsVisible: !!(ws && !ws.hidden), state: g && g.getAttribute('data-state'), badge: (document.getElementById('wsGateBadge') || {}).textContent || '', title: (document.getElementById('wsGateTitle') || {}).textContent || '', msg: (document.getElementById('wsGateMsg') || {}).textContent || '', loginHidden: login ? login.hidden : null, retryHidden: retry ? retry.hidden : null };
  });
}

async function newPage(browser, cfg, device) {
  const ctx = await browser.newContext(device);
  await ctx.addInitScript((c) => {
    window.__HSE_TEST_CFG = c;
    try { if (c && c.seed) Object.keys(c.seed).forEach((k) => localStorage.setItem(k, c.seed[k])); } catch (e) {}
  }, cfg);
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));
  return { ctx, page, pageErrors };
}

const { srv, port } = await startServer();
const BASE = 'http://127.0.0.1:' + port + '/';
const browser = await chromium.launch({ executablePath: PW_EXE || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const startedAt = new Date().toISOString();

try {
  /* ============================================================ T1 */
  section('T1. auth 100ms + progress 1500ms — edu.html: 세션 확인 직후(빠름) 캐시·가짜 0 없이 학습 기록 대기 → 서버 진도 표시');
  {
    const cfg = { authDelayMs: 100, session: SESS_A, role: 'member', rows: ROWS, tableDelays: { hse_edu_progress: 1500, hse_edu_certificates: 100 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'edu.html', { waitUntil: 'domcontentloaded' });
    await sleep(500);   /* 100ms 인증 + 역할 완료, 진도 응답(1500ms)은 아직 */
    const b = await badgeInfo(page);
    const p0 = await panel(page, '#courseGrid');
    const st0 = await page.evaluate(() => ({ storage: (document.getElementById('storageText') || {}).textContent || '', edu: window.EDU && window.EDU.state ? { acct: window.EDU.state.accountUid, ready: window.EDU.state.ready } : null }));
    await snap(page, 't1-edu-auth100-progress1500-pending');
    check('t500 인증은 빨리 완료 → member 배지(합성A · 정회원)', b && b.state === 'member' && /합성A/.test(b.text) && /정회원/.test(b.text), JSON.stringify(b));
    check('진도 서버 응답 전: edu ready.progress=pending · accountUid 확인됨', st0.edu && st0.edu.acct === 'synth-user-A' && st0.edu.ready.progress === 'pending', JSON.stringify(st0.edu));
    check('진도 대기 셸: courseGrid data-data-state=pending · "학습 기록을 확인하는 중"', p0 && p0.state === 'pending' && /학습 기록을 확인하는 중/.test(p0.text), JSON.stringify({ s: p0 && p0.state, t: p0 && p0.text.slice(0, 60) }));
    check('대기 중 가짜 0·캐시 진도·이수 표시 없음', p0 && !/0 \/ 8|1 \/ 8|이수 완료|이어서 학습|0%/.test(p0.html), p0 && p0.html.slice(0, 100));
    await page.waitForFunction(() => { const g = document.getElementById('courseGrid'); return g && g.getAttribute('data-data-state') === 'ok'; }, null, { timeout: 8000 });
    const p1 = await panel(page, '#courseGrid');
    const st1 = await page.evaluate(() => (document.getElementById('storageText') || {}).textContent || '');
    await snap(page, 't1-edu-final-ok');
    check('1500ms 뒤 서버 진도 도착 → ok · 서버 행(hire8 1교시) 반영 1 / 8교시', p1.state === 'ok' && /1 \/ 8교시/.test(p1.text), p1.text.slice(0, 90));
    check('저장 배지: 로그인됨 · 서버 저장', /로그인됨/.test(st1), st1.slice(0, 40));
    check('페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }
  {
    const cfg = { authDelayMs: 100, session: SESS_A, role: 'member', rows: ROWS, tableDelays: { hse_edu_progress: 1500, risk_learning_state: 1500 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, IPHONE);
    await page.goto(BASE + 'risk.html', { waitUntil: 'domcontentloaded' });
    await sleep(500);
    const p0 = await panel(page, '#courseGrid');
    await snap(page, 't1-risk-auth100-progress1500-pending');
    check('risk t500 진도·이어학습 위치 대기 셸(pending) · 0/6·이어서 학습 없음', p0 && p0.state === 'pending' && /학습 기록을 확인하는 중/.test(p0.text) && !/0\/6|1\/6|이어서 학습/.test(p0.html), JSON.stringify({ s: p0 && p0.state, t: p0 && p0.text.slice(0, 50) }));
    await page.waitForFunction(() => { const g = document.getElementById('courseGrid'); return g && g.getAttribute('data-data-state') === 'ok'; }, null, { timeout: 8000 });
    const p1 = await panel(page, '#courseGrid');
    await snap(page, 't1-risk-final-ok');
    check('risk 1500ms 뒤 서버 이수 반영 → ok · 1/6 이수', p1.state === 'ok' && /1\/6/.test(p1.text), p1.text.slice(0, 90));
    check('risk 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ============================================================ T2 */
  section('T2. fresh / stale cache — 이 기기 캐시를 현재 최신처럼 먼저 그리지 않음 · 실패 시 stale(이전 기록)/error 구분');
  {
    const seed = { 'hsehub.edu.v3.synth-user-A': JSON.stringify({ v: 3, ownerId: 'synth-user-A', savedAt: '2026-12-20T00:00:00.000Z', store: { courses: { hire8: { started: '2026-12-20T00:00:00.000Z', modules: { 5: { done: true, score: 90, at: '2026-12-20T00:00:00.000Z' } } } }, certs: [] } }) };
    const cfg = { authDelayMs: 100, session: SESS_A, role: 'member', rows: ROWS, seed, tableDelays: { hse_edu_progress: 1500, hse_edu_certificates: 100 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'edu.html', { waitUntil: 'domcontentloaded' });
    await sleep(500);
    const p0 = await panel(page, '#courseGrid');
    await snap(page, 't2-stale-cache-pending');
    check('stale 캐시가 있어도 서버 확인 전: pending · 캐시 5교시(이수) 미표시', p0.state === 'pending' && !/5 \/ 8|이수 완료|이수 완료|복습하기/.test(p0.html), p0.html.slice(0, 100));
    await page.waitForFunction(() => { const g = document.getElementById('courseGrid'); return g && g.getAttribute('data-data-state') === 'ok'; }, null, { timeout: 8000 });
    const p1 = await panel(page, '#courseGrid');
    await snap(page, 't2-stale-cache-merged-ok');
    check('서버 확인 후 캐시(5교시)+서버(1교시) 병합 → 2 / 8교시 · ok', p1.state === 'ok' && /2 \/ 8교시/.test(p1.text), p1.text.slice(0, 90));
    check('stale 캐시 테스트 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }
  {
    const seed = { 'hsehub.edu.v3.synth-user-A': JSON.stringify({ v: 3, ownerId: 'synth-user-A', savedAt: '2026-12-20T00:00:00.000Z', store: { courses: { hire8: { started: '2026-12-20T00:00:00.000Z', modules: { 5: { done: true, score: 90, at: '2026-12-20T00:00:00.000Z' } } } }, certs: [] } }) };
    const cfg = { authDelayMs: 100, session: SESS_A, role: 'member', rows: ROWS, seed, tableDelays: { hse_edu_progress: 200, hse_edu_certificates: 100 }, tableFail: { hse_edu_progress: true } };
    const { ctx, page } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'edu.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const g = document.getElementById('courseGrid'); return g && g.getAttribute('data-data-state') === 'stale'; }, null, { timeout: 6000 });
    const pe = await panel(page, '#courseGrid');
    await snap(page, 't2-stale-cache-error-label');
    check('캐시 있음 + 진도 조회 실패 → data-data-state=stale · "이 기기에 저장된 이전 기록" 라벨 · 다시 확인 버튼', pe.state === 'stale' && /이 기기에 저장된 이전 기록/.test(pe.text) && /다시 확인/.test(pe.text), pe.text.slice(0, 100));
    check('stale 화면을 현재 최신(ok)으로 표기하지 않음', pe.state !== 'ok');
    await page.evaluate(() => window.__hseTest.set({ tableFail: {} }));
    await page.click('#courseGrid [data-stale-cache] button');
    await page.waitForFunction(() => { const g = document.getElementById('courseGrid'); return g && g.getAttribute('data-data-state') === 'ok' && /2 \/ 8교시/.test(g.textContent || ''); }, null, { timeout: 6000 });
    await snap(page, 't2-stale-cache-retry-ok');
    check('다시 확인 → 서버 확인 성공 · 병합 2 / 8교시 ok', true);
    await ctx.close();
  }
  {
    const cfg = { authDelayMs: 100, session: SESS_A, role: 'member', rows: ROWS, tableDelays: { hse_edu_progress: 200 }, tableFail: { hse_edu_progress: true } };
    const { ctx, page } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'edu.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const g = document.getElementById('courseGrid'); return g && g.getAttribute('data-data-state') === 'error'; }, null, { timeout: 6000 });
    const pe = await panel(page, '#courseGrid');
    await snap(page, 't2-fresh-cache-error');
    check('빈 캐시(fresh) + 진도 조회 실패 → error 셸 · "0 / 8"·"이수 완료" 가짜 0 없음', pe.state === 'error' && /학습 기록을 불러오지 못했습니다/.test(pe.text) && !/0 \/ 8|이수 완료/.test(pe.html), pe.text.slice(0, 80));
    check('빈 캐시 실패에 stale 라벨 없음', !/이 기기에 저장된 이전 기록/.test(pe.html));
    await ctx.close();
  }

  /* ============================================================ T3 */
  section('T3. failure / retry — 수료 기록(#/certs) 조회 실패 → error → 다시 확인 → 복구');
  {
    const cfg = { authDelayMs: 100, session: SESS_A, role: 'member', rows: ROWS, tableDelays: { hse_edu_certificates: 200 }, tableFail: { hse_edu_certificates: true } };
    const { ctx, page } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'edu.html#/certs', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const c = document.getElementById('certHistory'); return c && c.getAttribute('data-data-state') === 'error'; }, null, { timeout: 6000 });
    const ce = await panel(page, '#certHistory');
    await snap(page, 't3-certs-error');
    check('수료 기록 조회 실패 → certHistory error · "아직 발급한 수료증이 없습니다" 미표시 · 다시 확인', ce.state === 'error' && /수료 기록을 불러오지 못했습니다/.test(ce.text) && !/아직 발급한 수료증이 없습니다/.test(ce.text), ce.text.slice(0, 80));
    await page.evaluate(() => window.__hseTest.set({ tableFail: {} }));
    await page.click('#certHistory button');
    await page.waitForFunction(() => { const c = document.getElementById('certHistory'); return c && c.getAttribute('data-data-state') === 'ok' && /SYN-CERT-A1/.test(c.textContent || ''); }, null, { timeout: 6000 });
    await snap(page, 't3-certs-retry-ok');
    check('다시 확인 성공 → 수료 기록(SYN-CERT-A1) 표시 · ok', true);
    await ctx.close();
  }

  /* ============================================================ T4 */
  section('T4. direct lesson / hash — edu.html#/learn/hire8/2 · risk.html#/learn/A-02/3 직접 진입: 대기 중 해시 보존 → 확인 후 해당 교시/슬라이드');
  {
    const cfg = { authDelayMs: 100, session: SESS_A, role: 'member', rows: ROWS, tableDelays: { hse_edu_progress: 800, hse_edu_certificates: 100 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, IPHONE);
    await page.goto(BASE + 'edu.html#/learn/hire8/2', { waitUntil: 'domcontentloaded' });
    await sleep(400);
    const s0 = await page.evaluate(() => ({ hash: location.hash, playerHidden: document.getElementById('viewPlayer').classList.contains('hidden'), gridState: document.getElementById('courseGrid').getAttribute('data-data-state'), seq: window.EDU && window.EDU.state ? window.EDU.state.seq : null }));
    await snap(page, 't4-edu-learn-pending-hash');
    check('edu 대기 중: 해시 #/learn/hire8/2 보존 · 플레이어 미표시 · pending 셸', s0.hash === '#/learn/hire8/2' && s0.playerHidden === true && s0.gridState === 'pending', JSON.stringify(s0));
    await page.waitForFunction(() => { const v = document.getElementById('viewPlayer'); const e = window.EDU && window.EDU.state; return v && !v.classList.contains('hidden') && e && e.seq === 2; }, null, { timeout: 8000 });
    const s1 = await page.evaluate(() => ({ hash: location.hash, seq: window.EDU.state.seq, bodyId: window.EDU.state.bodyId, pSlide: (document.getElementById('pSlideNo') || {}).textContent || '' }));
    await snap(page, 't4-edu-learn-opened');
    check('edu 확인 후: 해시 보존 · 교시 2 · hire8 플레이어 열림', s1.hash === '#/learn/hire8/2' && s1.seq === 2 && s1.bodyId === 'hire8', JSON.stringify(s1));
    check('edu direct lesson JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }
  {
    const cfg = { authDelayMs: 100, session: SESS_A, role: 'member', rows: ROWS, tableDelays: { hse_edu_progress: 800, risk_learning_state: 800 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'risk.html#/learn/A-02/3', { waitUntil: 'domcontentloaded' });
    await sleep(400);
    const s0 = await page.evaluate(() => ({ hash: location.hash, playerHidden: document.getElementById('viewPlayer').classList.contains('hidden'), gridState: document.getElementById('courseGrid').getAttribute('data-data-state') }));
    await snap(page, 't4-risk-learn-pending-hash');
    check('risk 대기 중: 해시 #/learn/A-02/3 보존 · 플레이어 미표시 · pending 셸', s0.hash === '#/learn/A-02/3' && s0.playerHidden === true && s0.gridState === 'pending', JSON.stringify(s0));
    await page.waitForFunction(() => { const p = window.RISK && window.RISK.state && window.RISK.state.player; return p && p.open === true; }, null, { timeout: 8000 });
    const s1 = await page.evaluate(() => ({ hash: location.hash, slide: window.RISK.state.player.slide, slideNo: (document.getElementById('pSlideNo') || {}).textContent || '' }));
    await snap(page, 't4-risk-learn-opened');
    check('risk 확인 후: 해시 보존 · A-02 슬라이드 3(0-based 2) 열림', s1.hash === '#/learn/A-02/3' && s1.slide === 2 && /^3 \//.test(s1.slideNo), JSON.stringify(s1));
    check('risk direct lesson JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ============================================================ T5 */
  section('T5. new-device workspace — 새 기기·빈 캐시: 카탈로그 완료만으로 기록 없음 단정 0 · 계정 서버 기록 확인 후 표시');
  {
    const cfg = { authDelayMs: 100, session: SESS_A, role: 'member', rows: ROWS, tableDelays: { hse_edu_progress: 1200, hse_edu_certificates: 100, jsa_documents: 100 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, IPHONE);
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const ws = document.getElementById('workspaceView'); return ws && !ws.hidden; }, null, { timeout: 6000 });
    await sleep(180);   /* 워크스페이스 열림(카탈로그 ok) · 서버 학습 기록은 아직 대기 */
    const h0 = await panel(page, '#wsHomeClass');
    const body0 = await page.evaluate(() => (document.body.innerText || ''));
    await snap(page, 't5-newdevice-home-class-pending');
    check('새 기기 홈: 현재 강의실 pending · "듣고 있는 강의가 없습니다" 미표시', h0 && h0.state === 'pending' && /학습 기록을 불러오는 중|강의실을 불러오는 중/.test(h0.text) && !/듣고 있는 강의가 없습니다/.test(body0), JSON.stringify({ s: h0 && h0.state, t: h0 && h0.text.slice(0, 50) }));
    await page.waitForFunction(() => { const el = document.getElementById('wsHomeClass'); return el && el.getAttribute('data-data-state') === 'ok' && /채용 시 안전보건교육/.test(el.textContent || ''); }, null, { timeout: 8000 });
    const h1 = await panel(page, '#wsHomeClass');
    await snap(page, 't5-newdevice-home-class-ok');
    check('서버 기록 도착 후 홈 현재 강의실: ok · hire8 1/8교시 표시', h1.state === 'ok' && /1\/8교시/.test(h1.text) && /채용 시 안전보건교육/.test(h1.text), h1.text.slice(0, 100));

    await page.click('[data-ws-tab="class"]');
    await page.waitForFunction(() => { const el = document.getElementById('wsClassList'); return el && el.getAttribute('data-data-state') === 'ok' && /채용 시 안전보건교육/.test(el.textContent || ''); }, null, { timeout: 6000 });
    const c1 = await panel(page, '#wsClassList');
    await snap(page, 't5-newdevice-class-tab-ok');
    check('내 강의실 탭: 새 기기에서도 서버 진도(hire8 1/8교시) 표시 · 빈 상태 아님', /1\/8교시/.test(c1.text) && !/듣고 있는 강의가 없습니다/.test(c1.text));

    await page.click('[data-ws-tab="edu"]');
    await page.waitForFunction(() => { const el = document.getElementById('wsEduList'); return el && el.getAttribute('data-data-state') === 'ok'; }, null, { timeout: 6000 });
    const e1 = await panel(page, '#wsEduList');
    await snap(page, 't5-newdevice-edu-tab-ok');
    check('교육·학습 기록 탭: 서버 진도(hire8 1/8교시)·수료 기록(SYN-CERT-A1) 표시 · "수강 기록이 없습니다" 아님', /채용 시 안전보건교육/.test(e1.text) && /1\/8교시/.test(e1.text) && /SYN-CERT-A1/.test(e1.text) && !/수강 기록이 없습니다/.test(e1.text), e1.text.slice(0, 120));
    check('new-device workspace JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ============================================================ T6 */
  section('T6. A→B catalog pending — 계정 전환으로 epoch 가 바뀌어도 공개 카탈로그 조회가 pending 에 갈리지 않는다');
  {
    const cfg = { authDelayMs: 100, session: SESS_A, role: 'member', rows: ROWS, tableDelays: { jsa_documents: 100 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, DESKTOP);
    let catCalls = 0; let heldRoute = null; let releaseHeld = null;
    const held = new Promise((r) => { releaseHeld = r; });
    await page.route('**/data/edu/catalog.json', async (route) => {
      catCalls++;
      if (catCalls === 1) {
        heldRoute = route;
        await held;
        try { await route.continue(); } catch (e) {}
        return;
      }
      try { await route.continue(); } catch (e) {}
    });
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const ws = document.getElementById('workspaceView'); return ws && !ws.hidden; }, null, { timeout: 6000 });
    await sleep(200);
    const hA = await panel(page, '#wsHomeClass');
    await snap(page, 't6-A-catalog-held-pending');
    check('A: 카탈로그 1차 요청 보류 중 → 현재 강의실 pending 셸', catCalls === 1 && hA && hA.state === 'pending', 'calls=' + catCalls + ' state=' + (hA && hA.state));
    /* A → B 계정 전환 */
    await page.evaluate(() => { window.__hseTest.signInAs('synth-user-B', '합성B'); });
    await page.waitForFunction(() => { const b = document.querySelector('[data-hb-role-badge]'); return b && /합성B/.test(b.textContent || ''); }, null, { timeout: 6000 });
    await page.waitForFunction(() => { const el = document.getElementById('wsHomeClass'); return el && el.getAttribute('data-data-state') === 'ok' && /채용 시 안전보건교육/.test(el.textContent || ''); }, null, { timeout: 8000 });
    const hB = await panel(page, '#wsHomeClass');
    await snap(page, 't6-B-after-switch-ok');
    check('B 전환 뒤 카탈로그 교착 없음: 현재 강의실 ok · 새 조회(2차)로 카탈로그 로드', hB.state === 'ok' && catCalls >= 2 && /채용 시 안전보건교육/.test(hB.text), 'calls=' + catCalls + ' ' + hB.text.slice(0, 80));
    check('B 서버 진도(hire8 2교시 → 1/8교시) 표시 · A/B 혼선 없음', /1\/8교시/.test(hB.text));
    /* 보류해 둔 A 시점 첫 요청을 뒤늦게 풀어도 B 화면이 흔들리지 않는다 */
    releaseHeld();
    await sleep(400);
    const hB2 = await panel(page, '#wsHomeClass');
    await snap(page, 't6-B-after-late-A-response');
    check('늦게 도착한 A 시점 카탈로그 응답 뒤에도 B 화면 ok 유지(교착·pending 복귀 0)', hB2.state === 'ok' && /채용 시 안전보건교육/.test(hB2.text), hB2.state);
    check('A→B catalog 전환 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ============================================================ T7 */
  section('T7. role error — 역할 조회 오류 시 fail-closed(작업공간 닫힘 · member 승격 0 · 관리자·등급 CTA 숨김) → 다시 확인 → 복구');
  {
    const cfg = { authDelayMs: 100, session: SESS_A, role: 'member', rows: ROWS, roleFail: true };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const b = document.querySelector('[data-hb-role-badge]'); return b && b.getAttribute('data-state') === 'error'; }, null, { timeout: 6000 });
    const bE = await badgeInfo(page);
    const gE = await gateInfo(page);
    const aE = await page.evaluate(() => ({ auth: HSEAuth.authState(), phase: HSEAuth.rolePhase(), role: HSEAuth.role(), confirmed: HSEAuth.roleConfirmed(), isAdmin: HSEAuth.isAdmin(), isMember: HSEAuth.isMember() }));
    await snap(page, 't7-role-error-gate-unknown');
    check('세션은 확인됐지만(authState=member) 역할은 확인되지 않음(phase=error)', aE.auth === 'member' && aE.phase === 'error' && aE.role === null && aE.confirmed === false, JSON.stringify(aE));
    check('member 오승격 0 · 관리자 권한 false', aE.role === null && aE.isAdmin === false && aE.isMember === false);
    check('배지: "등급 확인 필요" · 정회원 표시 없음', /등급 확인 필요/.test(bE.text) && !/정회원|관리자/.test(bE.text), bE.text);
    check('작업공간 게이트 fail-closed: unknown · workspaceView 숨김 · 로그인 CTA 숨김 · 다시 확인 버튼 표시', gE.state === 'unknown' && gE.wsVisible === false && gE.loginHidden === true && gE.retryHidden === false && /등급을 확인하지 못했습니다/.test(gE.title), JSON.stringify(gE));
    /* 배지 메뉴에도 작업공간·관리자 CTA 없음 */
    await page.click('[data-hb-role-badge]');
    const menu = await page.evaluate(() => { const m = document.getElementById('uhAccountMenu'); return m ? { hidden: m.hidden, html: m.innerHTML } : null; });
    await snap(page, 't7-role-error-account-menu');
    check('계정 메뉴: 작업공간·관리자 CTA 숨김 · 회원 등급 다시 확인만', menu && menu.hidden === false && !/data-ha="workspace"/.test(menu.html) && !/data-ha="admin"/.test(menu.html) && /data-ha="retry-role"/.test(menu.html), (menu && menu.html || '').slice(0, 100));
    /* 다시 확인 → 역할 조회 성공 → 작업공간 열림 */
    await page.evaluate(() => window.__hseTest.set({ roleFail: false }));
    await page.click('#wsGateRetryBtn');
    await page.waitForFunction(() => { const ws = document.getElementById('workspaceView'); const b = document.querySelector('[data-hb-role-badge]'); return ws && !ws.hidden && b && b.getAttribute('data-state') === 'member'; }, null, { timeout: 6000 });
    const bR = await badgeInfo(page);
    const aR = await page.evaluate(() => ({ role: HSEAuth.role(), confirmed: HSEAuth.roleConfirmed(), phase: HSEAuth.rolePhase() }));
    await snap(page, 't7-role-error-retry-member-ok');
    check('다시 확인 성공 → confirmed member · 작업공간 열림', aR.role === 'member' && aR.confirmed === true && aR.phase === 'confirmed' && /정회원/.test(bR.text), JSON.stringify(aR));
    check('role error 테스트 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }
  {
    /* 인증 완료와 역할 확인의 구분: auth 100ms 완료·역할 1200ms 지연 → 인증은 됐지만 권한 UI 는 아직 닫힘 */
    const cfg = { authDelayMs: 100, roleDelayMs: 1200, session: SESS_A, role: 'member', rows: ROWS };
    const { ctx, page } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await sleep(500);
    const mid = await page.evaluate(() => ({ auth: HSEAuth.authState(), phase: HSEAuth.rolePhase(), confirmed: HSEAuth.roleConfirmed(), gate: (document.getElementById('wsGate') || { getAttribute() { return null; } }).getAttribute('data-state'), ws: !!(document.getElementById('workspaceView') && !document.getElementById('workspaceView').hidden) }));
    const bM = await badgeInfo(page);
    await snap(page, 't7-role-pending-auth-ok');
    check('역할 대기 중: authState=member 이나 rolePhase=pending · 게이트 checking · 작업공간 닫힘', mid.auth === 'member' && mid.phase === 'pending' && mid.confirmed === false && mid.gate === 'checking' && mid.ws === false, JSON.stringify(mid));
    check('역할 대기 배지: 합성A · 등급 확인 중 (정회원 단정 없음)', /합성A/.test(bM.text) && /등급 확인 중/.test(bM.text) && !/정회원/.test(bM.text), bM.text);
    await page.waitForFunction(() => { const ws = document.getElementById('workspaceView'); return ws && !ws.hidden; }, null, { timeout: 6000 });
    await snap(page, 't7-role-delayed-confirmed-ok');
    check('역할 확인 완료 후 → 작업공간 열림', true);
    await ctx.close();
  }

  /* ============================================================ F-01 */
  section('F-01. 빈 계정 홈 「이어서 하기」 — 카탈로그 최종 성공(진짜 빈 상태) · 실패(재시도) · 지연 순서 · 소유자 전환');
  {
    /* F-01a: 빈 계정 C · auth 100ms(빠름) + catalog 400ms(늦음) → 카탈로그 완료 뒤 진짜 빈 상태(ok) · pending 잔류 0 */
    const cfg = { authDelayMs: 100, session: SESS_C, role: 'member', rows: ROWS, tableDelays: { jsa_documents: 60 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, IPHONE);
    let catCalls = 0;
    await page.route('**/data/edu/catalog.json', async (route) => {
      catCalls++;
      await sleep(400);
      try { await route.continue(); } catch (e) {}
    });
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const ws = document.getElementById('workspaceView'); return ws && !ws.hidden; }, null, { timeout: 6000 });
    await sleep(120);   /* 인증·역할 완료 · 카탈로그(400ms) 지연 중 */
    const p0 = await panel(page, '#wsContinueList');
    await snap(page, 'f01a-empty-catalog-pending');
    check('F-01a 카탈로그 지연 중: 빈 계정 wsContinueList pending (가짜 빈 상태 아님)',
      p0 && p0.state === 'pending' && !/없습니다/.test(p0.text), JSON.stringify({ s: p0 && p0.state, t: p0 && p0.text.slice(0, 40) }));
    await page.waitForFunction(() => { const el = document.getElementById('wsContinueList'); return el && el.getAttribute('data-data-state') === 'ok'; }, null, { timeout: 8000 });
    await page.waitForFunction(() => { const el = document.getElementById('wsHomeClass'); return el && el.getAttribute('data-data-state') === 'ok'; }, null, { timeout: 8000 });
    const p1 = await panel(page, '#wsContinueList');
    const h1 = await panel(page, '#wsHomeClass');
    await snap(page, 'f01a-empty-final-ok');
    check('F-01a 카탈로그 완료 후 진짜 빈 상태: ok · "아직 이어서 할 작업이 없습니다" · pending 문구 0',
      p1.state === 'ok' && /아직 이어서 할 작업이 없습니다/.test(p1.text) && !/준비하는 중|불러오는 중/.test(p1.text), JSON.stringify({ s: p1.state, t: p1.text.slice(0, 60) }));
    check('F-01a 홈 현재 강의실: ok · "듣고 있는 강의가 없습니다"', h1.state === 'ok' && /듣고 있는 강의가 없습니다/.test(h1.text), h1.text.slice(0, 60));
    check('F-01a 카탈로그 조회 1회 · JS 오류 0건', catCalls === 1 && pageErrors.length === 0, 'calls=' + catCalls + ' errs=' + pageErrors.length);
    await ctx.close();
  }
  {
    /* F-01b: 빈 계정 C · 카탈로그 로드 실패(HTTP 503) → 무한 pending 대신 실행 가능한 재시도 → 클릭 → 복구 */
    const cfg = { authDelayMs: 100, session: SESS_C, role: 'member', rows: ROWS };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, DESKTOP);
    let catCalls = 0; let failCat = true;
    await page.route('**/data/edu/catalog.json', async (route) => {
      catCalls++;
      if (failCat) { try { await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"simulated"}' }); } catch (e) {} return; }
      try { await route.continue(); } catch (e) {}
    });
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const el = document.getElementById('wsContinueList'); return el && el.getAttribute('data-data-state') === 'error'; }, null, { timeout: 8000 });
    const pE = await panel(page, '#wsContinueList');
    const hE = await panel(page, '#wsHomeClass');
    await snap(page, 'f01b-catalog-error-retry');
    check('F-01b 카탈로그 실패: 무한 pending 아님 · error 상태',
      pE.state === 'error' && !/준비하는 중|불러오는 중/.test(pE.text), JSON.stringify({ s: pE.state, t: pE.text.slice(0, 60) }));
    check('F-01b 재시도 버튼 표시(실행 가능): data-ws-retry="home-class" · "다시 시도"',
      /data-ws-retry="home-class"/.test(pE.html) && /다시 시도/.test(pE.text), pE.html.slice(0, 120));
    check('F-01b 홈 현재 강의실도 error + 다시 시도(class)', hE.state === 'error' && /data-ws-retry="class"/.test(hE.html), hE.state);
    check('F-01b 실패 뒤 자동 재조회 반복 없음(조회 1회)', catCalls === 1, 'calls=' + catCalls);
    failCat = false;
    await page.click('#wsContinueList [data-ws-retry="home-class"]');
    await page.waitForFunction(() => { const el = document.getElementById('wsContinueList'); return el && el.getAttribute('data-data-state') === 'ok' && /아직 이어서 할 작업이 없습니다/.test(el.textContent || ''); }, null, { timeout: 8000 });
    const pR = await panel(page, '#wsContinueList');
    await snap(page, 'f01b-retry-recovered-empty');
    check('F-01b 재시도 클릭 → 카탈로그 성공 → 빈 계정 최종 빈 상태(ok)',
      pR.state === 'ok' && /아직 이어서 할 작업이 없습니다/.test(pR.text) && catCalls === 2, 'calls=' + catCalls + ' ' + pR.text.slice(0, 50));
    check('F-01b JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }
  {
    /* F-01c: 지연 순서 반대(인증 1500ms · 카탈로그 빠름 100ms) → 늦게 인증이 끝나도 최종 빈 상태 */
    const cfg = { authDelayMs: 1500, session: SESS_C, role: 'member', rows: ROWS };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, DESKTOP);
    await page.route('**/data/edu/catalog.json', async (route) => { await sleep(100); try { await route.continue(); } catch (e) {} });
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await sleep(500);   /* 인증은 아직 대기 */
    await page.waitForFunction(() => { const ws = document.getElementById('workspaceView'); return ws && !ws.hidden; }, null, { timeout: 8000 });
    await page.waitForFunction(() => { const el = document.getElementById('wsContinueList'); return el && el.getAttribute('data-data-state') === 'ok' && /아직 이어서 할 작업이 없습니다/.test(el.textContent || ''); }, null, { timeout: 6000 });
    const p1 = await panel(page, '#wsContinueList');
    await snap(page, 'f01c-catalog-first-auth-late-empty-ok');
    check('F-01c 카탈로그 빠름·인증 늦음 순서: 최종 빈 상태 ok · pending 잔류 0',
      p1.state === 'ok' && /아직 이어서 할 작업이 없습니다/.test(p1.text) && !/준비하는 중|불러오는 중/.test(p1.text), p1.text.slice(0, 60));
    check('F-01c JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }
  {
    /* F-01d: 이력 있는 정상 계정 A · fast auth + 지연 카탈로그 → 기존 카드 표시(회귀 없음) */
    const cfg = { authDelayMs: 100, session: SESS_A, role: 'member', rows: ROWS };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, IPHONE);
    await page.route('**/data/edu/catalog.json', async (route) => { await sleep(500); try { await route.continue(); } catch (e) {} });
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const el = document.getElementById('wsContinueList'); return el && el.getAttribute('data-data-state') === 'ok' && /SYN-A-001/.test(el.textContent || ''); }, null, { timeout: 8000 });
    const pA = await panel(page, '#wsContinueList');
    await snap(page, 'f01d-memberA-card-ok');
    check('F-01d 이력 있는 계정 A: 카탈로그 지연과 무관하게 내 JSA 카드 표시(ok) · 회귀 없음',
      pA.state === 'ok' && /SYN-A-001/.test(pA.text) && !/아직 이어서 할 작업이 없습니다/.test(pA.text), pA.text.slice(0, 80));
    check('F-01d JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }
  {
    /* F-01e: 소유자 전환 빈 계정 C(카탈로그 보류) → 이력 있는 회원 A · 늦은 C 응답은 stale 로 무시 */
    const cfg = { authDelayMs: 100, session: SESS_C, role: 'member', rows: ROWS, tableDelays: { jsa_documents: 80 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, DESKTOP);
    let catCalls = 0; let heldRoute = null; let releaseHeld = null;
    const held = new Promise((r) => { releaseHeld = r; });
    await page.route('**/data/edu/catalog.json', async (route) => {
      catCalls++;
      if (catCalls === 1) { heldRoute = route; try { await held; } catch (e) {} try { await route.continue(); } catch (e) {} return; }
      try { await route.continue(); } catch (e) {}
    });
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const ws = document.getElementById('workspaceView'); return ws && !ws.hidden; }, null, { timeout: 6000 });
    await sleep(250);   /* C: JSA remote 빈 목록 확정 · 카탈로그 1차 요청 보류(pending) */
    const pC = await panel(page, '#wsContinueList');
    await snap(page, 'f01e-before-owner-transition-C-pending');
    check('F-01e 전환 전 빈 계정 C: 카탈로그 보류 중 pending', pC && pC.state === 'pending' && catCalls === 1, 'calls=' + catCalls + ' state=' + (pC && pC.state));
    await page.evaluate(() => { window.__hseTest.signInAs('synth-user-A', '합성A'); });
    await page.waitForFunction(() => { const el = document.getElementById('wsContinueList'); return el && el.getAttribute('data-data-state') === 'ok' && /SYN-A-001/.test(el.textContent || ''); }, null, { timeout: 8000 });
    const pA = await panel(page, '#wsContinueList');
    await snap(page, 'f01e-after-switch-A-card-ok');
    check('F-01e 빈 C → 회원 A 전환: 새 조회로 A 카드 표시(ok) · C 의 빈 상태·pending 잔류 0',
      pA.state === 'ok' && /SYN-A-001/.test(pA.text) && catCalls >= 2, 'calls=' + catCalls + ' ' + pA.text.slice(0, 60));
    releaseHeld();
    await sleep(500);
    const pA2 = await panel(page, '#wsContinueList');
    await snap(page, 'f01e-after-late-C-response');
    check('F-01e 늦은 C 시점 응답 뒤에도 A 카드 유지(빈 상태·pending 복귀 0 · 추가 조회 0)',
      pA2.state === 'ok' && /SYN-A-001/.test(pA2.text) && !/아직 이어서 할 작업이 없습니다|준비하는 중/.test(pA2.text) && catCalls === 2,
      'calls=' + catCalls + ' ' + pA2.text.slice(0, 60));
    check('F-01e JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }
} catch (e) {
  failed++;
  failures.push('실행 예외: ' + (e && e.stack || e));
  console.error('\n실행 예외:', e);
} finally {
  await browser.close();
  srv.close();
}

const summary = { startedAt, finishedAt: new Date().toISOString(), passed, failed, failures, results };
fs.writeFileSync(path.join(OUT_DIR, 'browser-targeted-results.json'), JSON.stringify(summary, null, 2));
console.log('\n============================================================');
console.log(` HSE-INITIAL-STATE-UX-01 표적 보완 브라우저 검증: ${passed} / ${passed + failed} PASS, 실패 ${failed}`);
console.log(' 스크린샷 타임라인: ' + path.relative(ROOT, TL_DIR));
console.log(' 결과 JSON: ' + path.relative(ROOT, path.join(OUT_DIR, 'browser-targeted-results.json')));
console.log('============================================================');
if (failures.length) { console.log('\n실패 목록:'); failures.forEach((f) => console.log(' - ' + f)); }
process.exit(failed ? 1 : 0);
