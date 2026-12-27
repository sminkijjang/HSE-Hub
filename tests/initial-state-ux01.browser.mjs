/**
 * HSE-INITIAL-STATE-UX-01 — 실제 브라우저(Playwright · Chromium) 격리 합성 시험
 *
 *   PLAYWRIGHT_CORE=... PW_EXE=... node tests/initial-state-ux01.browser.mjs
 *
 * · 로컬 정적 서버로 이 작업트리의 실제 HTML/CSS/JS 를 그대로 서빙한다.
 * · Supabase 요청만 인메모리 가짜 클라이언트로 대체한다(합성 계정 synth-user-A / synth-user-B, 합성 행만).
 *   외부 네트워크 · 실제 DB · 실제 계정 · 운영 데이터 · 비용 0.
 * · auth 지연(0/500/1500ms), data 지연, 조회 실패, 로그아웃/재로그인, A/B 계정 전환,
 *   home→workspace→JSA/edu/risk→back 동선을 iPhone(390×844) · Desktop(1440×900)에서 확인하고
 *   스크린샷 타임라인을 deliverables/initial-state-ux01/timeline/ 에 남긴다.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT_DIR = path.join(ROOT, 'deliverables', 'initial-state-ux01');
const TL_DIR = path.join(OUT_DIR, 'timeline');
fs.mkdirSync(TL_DIR, { recursive: true });

/* ---------------- Playwright 로드 ---------------- */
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

/* ---------------- 결과 집계 ---------------- */
let passed = 0, failed = 0; const failures = []; const results = [];
function check(label, cond, detail = '') {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
  results.push({ label, ok: !!cond, detail: String(detail || '') });
}
function section(t) { console.log('\n■ ' + t); }

/* ---------------- 가짜 Supabase (인메모리 · 합성) ---------------- */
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
    var role = cfg().role || 'member';
    if (name === 'sync_my_member_profile') return Promise.resolve({ data: { role: role }, error: null });
    if (name === 'hse_my_role') return Promise.resolve({ data: role, error: null });
    if (name === 'hse_is_admin') return Promise.resolve({ data: role === 'admin' || role === 'super_admin', error: null });
    return Promise.resolve({ data: null, error: null });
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

/* ---------------- 관찰 스크립트(깜박임·잘못된 페인트 기록) ---------------- */
const OBSERVER = String.raw`
(function () {
  var O = window.__hseObs = { badge: [], violations: [], gateStates: [] };
  O.authEvents = [];
  document.addEventListener('hse:auth-state', function (e) { O.authEvents.push({ t: Math.round(performance.now()), phase: e.detail && e.detail.phase, uid: e.detail && e.detail.uid }); });
  document.addEventListener('hse:account-changed', function (e) { O.authEvents.push({ t: Math.round(performance.now()), changed: e.detail && e.detail.reason, uid: e.detail && e.detail.userId }); });
  document.addEventListener('hse:role', function (e) { O.authEvents.push({ t: Math.round(performance.now()), roleEvent: e.detail && e.detail.role, ready: e.detail && e.detail.ready }); });
  var lastBadge = '', lastGate = '';
  function addV(kind, detail) { O.violations.push({ t: Math.round(performance.now()), kind: kind, detail: String(detail || '') }); }
  function sample() {
    var b = document.querySelector('[data-hb-role-badge]');
    if (b) {
      var st = b.getAttribute('data-state') || '';
      var tx = (b.textContent || '').replace(/\s+/g, ' ').trim();
      var key = st + '|' + tx;
      if (key !== lastBadge) { lastBadge = key; O.badge.push({ t: Math.round(performance.now()), state: st, text: tx }); }
    }
    var g = document.getElementById('wsGate');
    if (g) {
      var login = document.getElementById('wsGateLoginBtn');
      var gst = g.getAttribute('data-state') || '';
      var gkey = gst + '|' + (login && login.hidden ? 'h' : 's');
      if (gkey !== lastGate) { lastGate = gkey; O.gateStates.push({ t: Math.round(performance.now()), state: gst, loginVisible: !!(login && !login.hidden) }); }
      if (gst === 'checking' && login && !login.hidden) addV('login_cta_visible_while_checking', gst);
      if (gst === 'checking' && /로그인 필요/.test((document.getElementById('wsGateBadge') || {}).textContent || '')) addV('guest_gate_text_while_checking', '');
      if (gst === 'error' && login && !login.hidden) addV('login_cta_visible_while_error', gst);
    }
    var pend = document.querySelectorAll('[data-data-state="pending"]');
    for (var i = 0; i < pend.length; i++) {
      var tx2 = pend[i].textContent || '';
      if (/없습니다|기록이 없습니다|0건|게스트 모드/.test(tx2)) addV('false_empty_while_pending', tx2.replace(/\s+/g, ' ').trim().slice(0, 140));
    }
  }
  function start() {
    if (!document.documentElement) return setTimeout(start, 0);
    try { new MutationObserver(sample).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true }); } catch (e) {}
    setInterval(sample, 25);
    sample();
  }
  start();
  O.reset = function () { O.badge = []; O.violations = []; O.gateStates = []; O.authEvents = []; lastBadge = ''; lastGate = ''; sample(); };
})();
`;

/* ---------------- 로컬 정적 서버 ---------------- */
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
  hse_edu_certificates: [],
  hse_posts_public: [
    { id: 'post-a', user_id: 'synth-user-A', title: '합성A 게시글', category: 'qna', created_at: '2026-12-26T00:00:00Z', views: 1, comment_count: 0, is_notice: false, is_mine: true },
    { id: 'post-b', user_id: 'synth-user-B', title: '합성B 게시글', category: 'qna', created_at: '2026-12-27T00:00:00Z', views: 2, comment_count: 0, is_notice: false, is_mine: true }
  ],
  risk_learning_state: []
};
const IPHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' };
const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function snap(page, name) { try { await page.screenshot({ path: path.join(TL_DIR, name + '.png') }); } catch (e) { console.log('    (screenshot skip ' + name + ': ' + e.message + ')'); } }
async function badgeInfo(page) {
  return page.evaluate(() => { const b = document.querySelector('[data-hb-role-badge]'); return b ? { state: b.getAttribute('data-state'), text: (b.textContent || '').replace(/\s+/g, ' ').trim(), busy: b.getAttribute('aria-busy'), disabled: b.getAttribute('aria-disabled') } : null; });
}
async function gateInfo(page) {
  return page.evaluate(() => {
    const g = document.getElementById('wsGate'), ws = document.getElementById('workspaceView');
    const login = document.getElementById('wsGateLoginBtn'), retry = document.getElementById('wsGateRetryBtn');
    return { gateVisible: !!(g && !g.hidden), wsVisible: !!(ws && !ws.hidden), state: g && g.getAttribute('data-state'), badge: (document.getElementById('wsGateBadge') || {}).textContent || '', title: (document.getElementById('wsGateTitle') || {}).textContent || '', loginHidden: login ? login.hidden : null, retryHidden: retry ? retry.hidden : null };
  });
}
async function panel(page, sel) {
  return page.evaluate((s) => { const el = document.querySelector(s); return el ? { state: el.getAttribute('data-data-state'), text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200), html: el.innerHTML.slice(0, 400) } : null; }, sel);
}
async function obs(page) { return page.evaluate(() => ({ badge: window.__hseObs.badge.slice(), violations: window.__hseObs.violations.slice(), gateStates: window.__hseObs.gateStates.slice() })); }
function guestEver(badgeList) { return badgeList.some((b) => b.state === 'guest' || /^로그인$/.test(b.text || '')); }

async function newPage(browser, cfg, device) {
  const ctx = await browser.newContext(device);
  await ctx.addInitScript((c) => { window.__HSE_TEST_CFG = c; }, cfg);
  await ctx.addInitScript(OBSERVER);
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
  /* ============================================================ G1 */
  section('G1. Desktop · 회원 A · auth 1500ms + data 1500ms 지연 — index.html#workspace 타임라인');
  {
    const cfg = { authDelayMs: 1500, session: SESS_A, role: 'member', rows: ROWS, tableDelays: { jsa_documents: 1500 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await sleep(60);
    const b0 = await badgeInfo(page); const g0 = await gateInfo(page);
    await snap(page, 'g1-desktop-workspace-0000ms');
    check('t0 배지 = 확인 중(checking) · 로그인/게스트 단정 없음', b0 && b0.state === 'checking' && b0.text === '확인 중' && b0.busy === 'true', JSON.stringify(b0));
    check('t0 작업공간 게이트 = checking · 로그인 CTA 숨김', g0.state === 'checking' && g0.loginHidden === true && g0.wsVisible === false, JSON.stringify(g0));
    await sleep(440);   /* ≈500ms */
    const b500 = await badgeInfo(page); const g500 = await gateInfo(page);
    await snap(page, 'g1-desktop-workspace-0500ms');
    check('t500(인증 지연 중) 여전히 checking · 로그인 CTA 숨김', b500.state === 'checking' && g500.state === 'checking' && g500.loginHidden === true, b500.state + '/' + g500.state);
    await sleep(1150);  /* ≈1650ms — 인증 완료, 데이터는 아직 지연 중 */
    const b1650 = await badgeInfo(page); const g1650 = await gateInfo(page);
    const homeP = await panel(page, '#wsContinueList');
    await snap(page, 'g1-desktop-workspace-1650ms');
    check('t1650 인증 완료 → member 배지(합성A · 정회원)', b1650.state === 'member' && /합성A/.test(b1650.text) && /정회원/.test(b1650.text), JSON.stringify(b1650));
    check('t1650 작업공간 열림 · 데이터는 pending(빈 목록으로 단정하지 않음)', g1650.wsVisible === true && homeP.state === 'pending' && !/없습니다|0건/.test(homeP.text), JSON.stringify({ g: g1650.wsVisible, p: homeP.state, t: homeP.text.slice(0, 60) }));
    await page.waitForFunction(() => { const el = document.getElementById('wsContinueList'); return el && el.getAttribute('data-data-state') === 'ok'; }, null, { timeout: 8000 });
    const homeFinal = await panel(page, '#wsContinueList');
    await snap(page, 'g1-desktop-workspace-final');
    check('데이터 도착(성공) 후 합성A JSA 카드 표시', homeFinal.state === 'ok' && /합성A 배관 작업/.test(homeFinal.text), homeFinal.text.slice(0, 120));
    const o = await obs(page);
    check('배지 타임라인에 guest 페인트 0건', !guestEver(o.badge), o.badge.map((x) => x.state).join(' → '));
    check('관찰 위반(확인 중 로그인 CTA·가짜 빈 상태) 0건', o.violations.length === 0, JSON.stringify(o.violations.slice(0, 3)));
    check('페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ============================================================ G2 */
  section('G2. iPhone · 회원 A · auth 500ms + data 1500ms — workspace → 내 JSA → A→B 전환 → 로그아웃 → 재로그인');
  {
    const cfg = { authDelayMs: 500, session: SESS_A, role: 'member', rows: ROWS, tableDelays: { jsa_documents: 1500 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, IPHONE);
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await sleep(50);
    await snap(page, 'g2-iphone-workspace-0000ms');
    await sleep(450);
    await snap(page, 'g2-iphone-workspace-0500ms');
    await page.waitForFunction(() => { const ws = document.getElementById('workspaceView'); return ws && !ws.hidden; }, null, { timeout: 5000 });
    await page.click('[data-ws-tab="jsa"]');
    await sleep(80);
    const jp = await panel(page, '#wsJsaList');
    await snap(page, 'g2-iphone-jSA-pending');
    check('내 JSA 탭: 데이터 지연 중 pending · "저장된 JSA가 없습니다" 미표시', jp.state === 'pending' && /불러오는 중/.test(jp.text) && !/없습니다/.test(jp.text), JSON.stringify(jp));
    await page.waitForFunction(() => { const el = document.getElementById('wsJsaList'); return el && el.getAttribute('data-data-state') === 'ok'; }, null, { timeout: 8000 });
    const jf = await panel(page, '#wsJsaList');
    await snap(page, 'g2-iphone-jsa-final-A');
    check('데이터 도착 후 합성A JSA 문서 표시', /합성A 배관 작업/.test(jf.text) && !/합성B/.test(jf.text), jf.text.slice(0, 120));

    /* A → B 계정 전환 */
    await page.evaluate(() => { window.__hseObs.reset(); window.__hseTest.signInAs('synth-user-B', '합성B'); });
    await page.waitForFunction(() => { const b = document.querySelector('[data-hb-role-badge]'); return b && /합성B/.test(b.textContent || ''); }, null, { timeout: 6000 });
    await page.waitForFunction(() => { const el = document.getElementById('wsJsaList'); return el && el.getAttribute('data-data-state') === 'ok' && /합성B 전기 작업/.test(el.textContent || ''); }, null, { timeout: 6000 });
    const jb = await panel(page, '#wsJsaList');
    await snap(page, 'g2-iphone-jsa-after-switch-B');
    check('B 전환 후 내 JSA = 합성B 문서만 · 합성A 문서 미노출', /합성B 전기 작업/.test(jb.text) && !/합성A/.test(jb.text), jb.text.slice(0, 120));
    /* 전환 이후 합성A 텍스트가 다시 그려지는지 연속 관찰 */
    let staleA = 0;
    for (let i = 0; i < 25; i++) {
      const has = await page.evaluate(() => /합성A/.test(document.body.innerText || ''));
      if (has) staleA++;
      await sleep(40);
    }
    check('A→B 전환 뒤 이전 계정(A) 텍스트 교차 0건', staleA === 0, 'hits=' + staleA);
    const oSw = await obs(page);
    check('전환 구간 관찰 위반 0건', oSw.violations.length === 0, JSON.stringify(oSw.violations.slice(0, 3)));

    /* 로그아웃 */
    await page.evaluate(() => { window.__hseObs.reset(); });
    await page.click('[data-hb-role-badge]');
    await page.click('[data-ha="logout"]');
    await page.waitForFunction(() => { const b = document.querySelector('[data-hb-role-badge]'); return b && b.getAttribute('data-state') === 'guest' && /로그인/.test(b.textContent || ''); }, null, { timeout: 6000 });
    const gOut = await gateInfo(page);
    await snap(page, 'g2-iphone-after-logout-guest');
    check('로그아웃 후 guest 배지 · 게이트 로그인 필요 · 로그인 CTA 표시', gOut.state === 'guest' && gOut.loginHidden === false && /로그인 필요/.test(gOut.badge), JSON.stringify(gOut));
    const oOut = await obs(page);
    check('로그아웃 중 guest 잘못 페인트·위반 0건', oOut.violations.length === 0 && oOut.badge.map((b) => b.state).join('→') === 'member→checking→guest', oOut.badge.map((b) => b.state).join('→'));

    /* 재로그인 (A) — 로그인 모달의 이메일 로그인 경로(명시적 login) */
    await page.evaluate((s) => { window.__hseTest.set({ session: s }); }, SESS_A);
    await page.click('#wsGateLoginBtn');
    await page.fill('#hauthEmail', 'synth.a@example.invalid');
    await page.fill('#hauthPass', 'synth-pass-1234');
    await page.click('#hauthSubmit');
    await sleep(1200);
    if (process.env.HSE_UX01_DEBUG) {
      const dbg = await page.evaluate(() => ({ open: window.HSEAuth && HSEAuth.isOpen(), auth: window.HSEAuth && HSEAuth.authState(), hasSess: !!(window.HSEAuth && HSEAuth.session()), role: window.HSEAuth && HSEAuth.role(), roleReady: window.HSEAuth && HSEAuth.roleReady(), portalView: document.body.getAttribute('data-portal-view'), wsAllowed: window.HU && HU.wsAllowed(), msg: (document.getElementById('hauthMsg') || {}).textContent, wsHidden: (document.getElementById('workspaceView') || {}).hidden, gateHidden: (document.getElementById('workspaceGate') || {}).hidden, gateState: (document.getElementById('wsGate') || { getAttribute() { return null; } }).getAttribute('data-state'), jsaState: (document.getElementById('wsJsaList') || { getAttribute() { return null; } }).getAttribute('data-data-state'), jsaText: (document.getElementById('wsJsaList') || {}).textContent, tab: (document.querySelector('[data-ws-tab][aria-selected="true"]') || {}).getAttribute ? document.querySelector('[data-ws-tab][aria-selected="true"]').getAttribute('data-ws-tab') : '', log: (window.__hseTest && window.__hseTest.log || []).slice(-12) }));
      console.log('    [debug relogin]', JSON.stringify(dbg), JSON.stringify(await page.evaluate(() => window.__hseObs.authEvents)));
    }
    await page.waitForFunction(() => { const ws = document.getElementById('workspaceView'); const el = document.getElementById('wsJsaList'); return ws && !ws.hidden && el && el.getAttribute('data-data-state') === 'ok' && /합성A 배관 작업/.test(el.textContent || ''); }, null, { timeout: 8000 });
    await snap(page, 'g2-iphone-relogin-A');
    const jRe = await panel(page, '#wsJsaList');
    check('재로그인 후 A 문서 복귀 · B 문서 없음', /합성A 배관 작업/.test(jRe.text) && !/합성B/.test(jRe.text), jRe.text.slice(0, 100));
    check('페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ============================================================ G3 */
  section('G3. iPhone · 게스트(명시적 null) · auth 1500ms — 확인 중 로그인 CTA 숨김 → guest 확정 후 표시');
  {
    const cfg = { authDelayMs: 1500, session: null, role: 'member', rows: ROWS };
    const { ctx, page } = await newPage(browser, cfg, IPHONE);
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await sleep(60);
    const b0 = await badgeInfo(page); const g0 = await gateInfo(page);
    await snap(page, 'g3-iphone-guest-0000ms');
    check('t0 게스트도 확인 전엔 checking · 로그인 CTA 숨김', b0.state === 'checking' && g0.state === 'checking' && g0.loginHidden === true, JSON.stringify({ b: b0.state, g: g0.state, h: g0.loginHidden }));
    await sleep(440);
    const g500 = await gateInfo(page);
    await snap(page, 'g3-iphone-guest-0500ms');
    check('t500 checking 유지 · CTA 숨김', g500.state === 'checking' && g500.loginHidden === true);
    await sleep(1250);
    const bF = await badgeInfo(page); const gF = await gateInfo(page);
    await snap(page, 'g3-iphone-guest-final');
    check('확정 후 guest 배지 · 게이트 로그인 필요 · 로그인 CTA 표시', bF.state === 'guest' && gF.state === 'guest' && gF.loginHidden === false && /로그인 필요/.test(gF.badge), JSON.stringify({ b: bF.state, g: gF.state, h: gF.loginHidden }));
    const o = await obs(page);
    check('확인 중 로그인 CTA 노출 위반 0건', o.violations.length === 0, JSON.stringify(o.violations.slice(0, 2)));
    await ctx.close();
  }

  /* ============================================================ G4 */
  section('G4. Desktop · 인증 실패(error) → 게스트 단정 금지 · 재시도 경로 → 회원 확정');
  {
    const cfg = { authDelayMs: 200, authFail: true, session: SESS_A, role: 'member', rows: ROWS };
    const { ctx, page } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await sleep(600);
    const bE = await badgeInfo(page); const gE = await gateInfo(page);
    await snap(page, 'g4-desktop-auth-error');
    check('인증 실패 → 배지 error · "확인 실패 · 다시 시도"', bE.state === 'error' && /확인 실패/.test(bE.text), JSON.stringify(bE));
    check('게이트 error · 로그인 CTA 숨김 · 다시 확인 버튼 표시 · "로그인 필요" 아님', gE.state === 'error' && gE.loginHidden === true && gE.retryHidden === false && !/로그인 필요/.test(gE.badge), JSON.stringify(gE));
    await page.evaluate(() => { window.__hseTest.set({ authFail: false }); });
    await page.click('#wsGateRetryBtn');
    await page.waitForFunction(() => { const ws = document.getElementById('workspaceView'); return ws && !ws.hidden; }, null, { timeout: 6000 });
    const bR = await badgeInfo(page);
    await snap(page, 'g4-desktop-auth-retry-member');
    check('다시 확인 성공 → member 확정 · 작업공간 열림', bR.state === 'member' && /합성A/.test(bR.text), JSON.stringify(bR));
    const o = await obs(page);
    check('실패 구간 guest 페인트·위반 0건', !guestEver(o.badge) && o.violations.length === 0, o.badge.map((b) => b.state).join('→'));
    await ctx.close();
  }

  /* ============================================================ G5 */
  section('G5. Desktop · 회원 A · 조회 실패 → error+다시 시도 → 성공(실제 0건) 후에만 빈 상태');
  {
    const cfg = { authDelayMs: 100, session: SESS_A, role: 'member', rows: { ...ROWS, jsa_documents: [] }, tableDelays: { jsa_documents: 120 }, tableFail: { jsa_documents: true } };
    const { ctx, page } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'index.html#workspace', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const ws = document.getElementById('workspaceView'); return ws && !ws.hidden; }, null, { timeout: 6000 });
    await page.click('[data-ws-tab="jsa"]');
    await page.waitForFunction(() => { const el = document.getElementById('wsJsaList'); return el && el.getAttribute('data-data-state') === 'error'; }, null, { timeout: 6000 });
    const pe = await panel(page, '#wsJsaList');
    await snap(page, 'g5-desktop-jsa-data-error');
    check('조회 실패 → error · "저장된 JSA가 없습니다" 미표시 · 다시 시도 버튼', pe.state === 'error' && !/저장된 JSA가 없습니다/.test(pe.text) && /다시 시도/.test(pe.text), pe.text.slice(0, 120));
    await page.evaluate(() => { window.__hseTest.set({ tableFail: {} }); });
    await page.click('[data-ws-retry="jsa"]');
    await page.waitForFunction(() => { const el = document.getElementById('wsJsaList'); return el && el.getAttribute('data-data-state') === 'ok' && /저장된 JSA가 없습니다/.test(el.textContent || ''); }, null, { timeout: 6000 });
    await snap(page, 'g5-desktop-jsa-empty-after-success');
    check('재시도 성공 후 실제 0건일 때만 빈 상태 표시', true);
    const o = await obs(page);
    check('가짜 빈 상태 위반 0건', o.violations.length === 0, JSON.stringify(o.violations.slice(0, 2)));
    await ctx.close();
  }

  /* ============================================================ G6 */
  section('G6. Desktop · jsa.html#history · auth 1500ms + data 1500ms — 저장소·이력 중립 셸 타임라인');
  {
    const cfg = { authDelayMs: 1500, session: SESS_A, role: 'member', rows: ROWS, tableDelays: { jsa_documents: 1500 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'jsa.html#history', { waitUntil: 'domcontentloaded' });
    await sleep(60);
    const t0 = await page.evaluate(() => ({ storage: (document.getElementById('storageText') || {}).textContent || '', histAuth: (document.getElementById('histAuth') || {}).textContent || '', histCount: (document.getElementById('histCount') || {}).textContent || '', histState: (document.getElementById('histList') || { getAttribute() { return null; } }).getAttribute('data-data-state'), histHtml: (document.getElementById('histList') || {}).innerHTML || '' }));
    const b0 = await badgeInfo(page);
    await snap(page, 'g6-desktop-jsa-history-0000ms');
    check('t0 배지 checking · 저장소 확인 중 · 게스트 모드 미표시', b0.state === 'checking' && /저장소 확인 중/.test(t0.storage) && !/게스트 모드/.test(t0.storage), JSON.stringify({ b: b0.state, s: t0.storage.slice(0, 40) }));
    check('t0 histAuth 확인 중 · 목록 pending · "0건"·"아직 저장된 JSA가 없습니다" 없음', /확인하는 중/.test(t0.histAuth) && t0.histState === 'pending' && t0.histCount === '' && !/0건|아직 저장된 JSA가 없습니다/.test(t0.histHtml), JSON.stringify({ a: t0.histAuth.slice(0, 30), st: t0.histState }));
    await sleep(440);
    const b500 = await badgeInfo(page); const s500 = await page.evaluate(() => (document.getElementById('storageText') || {}).textContent || '');
    await snap(page, 'g6-desktop-jsa-history-0500ms');
    check('t500 checking 유지 · 저장소 확인 중 유지', b500.state === 'checking' && /저장소 확인 중/.test(s500));
    await page.waitForFunction(() => { const b = document.querySelector('[data-hb-role-badge]'); const s = document.getElementById('storageText'); const a = document.getElementById('histAuth'); return b && b.getAttribute('data-state') === 'member' && s && /서버 저장/.test(s.textContent || '') && a && /서버 저장/.test(a.textContent || ''); }, null, { timeout: 6000 });
    const b1650 = await badgeInfo(page);
    const t1650 = await page.evaluate(() => ({ storage: (document.getElementById('storageText') || {}).textContent || '', histAuth: (document.getElementById('histAuth') || {}).textContent || '', histCount: (document.getElementById('histCount') || {}).textContent || '', histState: (document.getElementById('histList') || { getAttribute() { return null; } }).getAttribute('data-data-state'), histHtml: (document.getElementById('histList') || {}).innerHTML || '' }));
    await snap(page, 'g6-desktop-jsa-history-1650ms');
    check('인증 member 직후 · 서버 저장 · 데이터 지연 중 목록 pending(빈 이력 아님)', b1650.state === 'member' && /서버 저장/.test(t1650.storage) && /서버 저장/.test(t1650.histAuth) && /synth\.a@example\.invalid/.test(t1650.histAuth) && t1650.histState === 'pending' && !/0건|아직 저장된 JSA가 없습니다/.test(t1650.histHtml), JSON.stringify({ b: b1650.state, st: t1650.histState, c: t1650.histCount, s: t1650.storage.slice(0, 30), a: t1650.histAuth.slice(0, 40) }));
    await page.waitForFunction(() => { const el = document.getElementById('histList'); return el && el.getAttribute('data-data-state') === 'ok' && /합성A 배관 작업/.test(el.textContent || ''); }, null, { timeout: 6000 });
    const tF = await page.evaluate(() => ({ histCount: (document.getElementById('histCount') || {}).textContent || '' }));
    await snap(page, 'g6-desktop-jsa-history-final');
    check('데이터 도착 후 합성A 문서 표시 · 전체 1건', /전체 1건/.test(tF.histCount), tF.histCount);
    const o = await obs(page);
    check('배지 guest 페인트 0건 · 위반 0건', !guestEver(o.badge) && o.violations.length === 0, o.badge.map((b) => b.state).join('→') + ' / ' + JSON.stringify(o.violations.slice(0, 2)));
    check('페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ============================================================ G7 */
  section('G7. iPhone · edu.html · 회원 A auth 1500ms — 게스트 진도 대신 확인 셸 → 인증 후 진도');
  {
    const cfg = { authDelayMs: 1500, session: SESS_A, role: 'member', rows: ROWS };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, IPHONE);
    await page.goto(BASE + 'edu.html', { waitUntil: 'domcontentloaded' });
    await sleep(60);
    const b0 = await badgeInfo(page);
    const e0 = await page.evaluate(() => ({ storage: (document.getElementById('storageText') || {}).textContent || '', grid: (document.getElementById('courseGrid') || { getAttribute() { return null; } }).getAttribute('data-data-state'), gridText: (document.getElementById('courseGrid') || {}).textContent || '', gridHtml: (document.getElementById('courseGrid') || {}).innerHTML || '' }));
    await snap(page, 'g7-iphone-edu-0000ms');
    check('t0 배지 checking · 저장소 로그인 확인 중', b0.state === 'checking' && /로그인 확인 중/.test(e0.storage), JSON.stringify({ b: b0.state, s: e0.storage }));
    check('t0 확인 셸(pending) · 게스트 진도·"이 브라우저에 저장" 없음', e0.grid === 'pending' && /확인하는 중/.test(e0.gridText) && !/이 브라우저에 저장|이수|0\/|1\//.test(e0.gridHtml), JSON.stringify({ g: e0.grid, t: e0.gridText.slice(0, 40) }));
    await sleep(440);
    await snap(page, 'g7-iphone-edu-0500ms');
    const b500 = await badgeInfo(page);
    check('t500 checking 유지', b500.state === 'checking');
    try {
      await page.waitForFunction(() => { const g = document.getElementById('courseGrid'); return g && /hire8|채용/.test(g.textContent || '') && g.getAttribute('data-data-state') !== 'pending'; }, null, { timeout: 6000 });
    } catch (e) {
      console.log('    [G7 debug]', JSON.stringify(await page.evaluate(() => ({ auth: window.HSEAuth && HSEAuth.authState(), role: window.HSEAuth && HSEAuth.role(), gridState: (document.getElementById('courseGrid') || { getAttribute() { return null; } }).getAttribute('data-data-state'), gridText: ((document.getElementById('courseGrid') || {}).textContent || '').slice(0, 120), storage: (document.getElementById('storageText') || {}).textContent, acct: (window.EDU && window.EDU.state) ? window.EDU.state.accountUid : 'no-edu', cat: !!(window.EDU && window.EDU.state && window.EDU.state.cat) }))), JSON.stringify(pageErrors));
      throw e;
    }
    await sleep(150);
    const bF = await badgeInfo(page);
    const eF = await page.evaluate(() => ({ storage: (document.getElementById('storageText') || {}).textContent || '', gridText: (document.getElementById('courseGrid') || {}).textContent || '' }));
    await snap(page, 'g7-iphone-edu-final');
    check('인증 후 member · 서버 저장 · 카탈로그 표시(게스트 진도 아님)', bF.state === 'member' && /로그인됨/.test(eF.storage) && /채용|hire8/.test(eF.gridText), JSON.stringify({ b: bF.state, s: eF.storage.slice(0, 30) }));
    const o = await obs(page);
    check('edu 배지 guest 페인트 0건 · 위반 0건', !guestEver(o.badge) && o.violations.length === 0, o.badge.map((b) => b.state).join('→') + ' / ' + JSON.stringify(o.violations.slice(0, 2)));
    check('페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ============================================================ G8 */
  section('G8. Desktop · edu.html · 인증 실패 → error 셸 + 다시 확인 → 회원 확정');
  {
    const cfg = { authDelayMs: 150, authFail: true, session: SESS_A, role: 'member', rows: ROWS };
    const { ctx, page } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'edu.html', { waitUntil: 'domcontentloaded' });
    try {
      await page.waitForFunction(() => { const g = document.getElementById('courseGrid'); return g && g.getAttribute('data-data-state') === 'error'; }, null, { timeout: 6000 });
    } catch (e) {
      console.log('    [G8 debug]', JSON.stringify(await page.evaluate(() => ({ gridState: (document.getElementById('courseGrid') || { getAttribute() { return null; } }).getAttribute('data-data-state'), gridHtml: ((document.getElementById('courseGrid') || {}).innerHTML || '').slice(0, 200), storage: (document.getElementById('storageText') || {}).textContent, acct: (window.EDU && window.EDU.state) ? window.EDU.state.accountUid : 'no-edu', authErr: (window.EDU && window.EDU.state) ? window.EDU.state.authError : null, cat: !!(window.EDU && window.EDU.state && window.EDU.state.cat) }))));
      throw e;
    }
    const eE = await page.evaluate(() => ({ storage: (document.getElementById('storageText') || {}).textContent || '', gridText: (document.getElementById('courseGrid') || {}).textContent || '' }));
    await snap(page, 'g8-desktop-edu-auth-error');
    check('edu 인증 실패 → error 셸 · "다시 확인" · 로그인 확인 중 문구로 단정 안 함', /로그인 확인 실패/.test(eE.storage) && /다시 확인/.test(eE.gridText), JSON.stringify(eE).slice(0, 140));
    await page.evaluate(() => { window.__hseTest.set({ authFail: false }); });
    await page.click('#courseGrid button');
    await page.waitForFunction(() => { const g = document.getElementById('courseGrid'); return g && /채용|hire8/.test(g.textContent || '') && g.getAttribute('data-data-state') !== 'error'; }, null, { timeout: 6000 });
    await snap(page, 'g8-desktop-edu-retry-final');
    check('다시 확인 성공 → 카탈로그 표시', true);
    await ctx.close();
  }

  /* ============================================================ G9 */
  section('G9. Desktop · risk.html · 회원 A auth 1500ms — 확인 셸 → 인증 후 진도 / 실패 → error 셸');
  {
    const cfg = { authDelayMs: 1500, session: SESS_A, role: 'member', rows: ROWS };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'risk.html', { waitUntil: 'domcontentloaded' });
    await sleep(60);
    const b0 = await badgeInfo(page);
    const r0 = await page.evaluate(() => ({ storage: (document.getElementById('storageText') || {}).textContent || '', grid: (document.getElementById('courseGrid') || { getAttribute() { return null; } }).getAttribute('data-data-state'), gridText: (document.getElementById('courseGrid') || {}).textContent || '', gridHtml: (document.getElementById('courseGrid') || {}).innerHTML || '' }));
    await snap(page, 'g9-desktop-risk-0000ms');
    check('t0 배지 checking · 확인 셸(pending) · 게스트 진도 없음', b0.state === 'checking' && r0.grid === 'pending' && /확인하는 중/.test(r0.gridText) && !/0\/|이어서 학습|이 브라우저에 저장/.test(r0.gridHtml), JSON.stringify({ b: b0.state, g: r0.grid }));
    await sleep(440);
    await snap(page, 'g9-desktop-risk-0500ms');
    await page.waitForFunction(() => { const g = document.getElementById('courseGrid'); return g && g.getAttribute('data-data-state') !== 'pending' && /모듈|과정/.test(g.textContent || ''); }, null, { timeout: 6000 });
    await sleep(150);
    const bF = await badgeInfo(page);
    await snap(page, 'g9-desktop-risk-final');
    check('인증 후 member · risk 카탈로그 표시', bF.state === 'member', JSON.stringify(bF));
    const o = await obs(page);
    check('risk 배지 guest 페인트 0건 · 위반 0건', !guestEver(o.badge) && o.violations.length === 0, o.badge.map((b) => b.state).join('→') + ' / ' + JSON.stringify(o.violations.slice(0, 2)));
    check('페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }
  {
    const cfg = { authDelayMs: 150, authFail: true, session: SESS_A, role: 'member', rows: ROWS };
    const { ctx, page } = await newPage(browser, cfg, IPHONE);
    await page.goto(BASE + 'risk.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const g = document.getElementById('courseGrid'); return g && g.getAttribute('data-data-state') === 'error'; }, null, { timeout: 6000 });
    const rE = await page.evaluate(() => ({ storage: (document.getElementById('storageText') || {}).textContent || '', gridText: (document.getElementById('courseGrid') || {}).textContent || '' }));
    await snap(page, 'g9-iphone-risk-auth-error');
    check('risk 인증 실패 → error 셸 · 다시 확인 버튼', /로그인 확인 실패/.test(rE.storage) && /다시 확인/.test(rE.gridText), JSON.stringify(rE).slice(0, 140));
    await ctx.close();
  }

  /* ============================================================ G11 */
  section('G11. iPhone · jsa.html#history · 회원 A auth 1500ms + data 800ms — 모바일 중립 셸 → 문서 표시');
  {
    const cfg = { authDelayMs: 1500, session: SESS_A, role: 'member', rows: ROWS, tableDelays: { jsa_documents: 800 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, IPHONE);
    await page.goto(BASE + 'jsa.html#history', { waitUntil: 'domcontentloaded' });
    await sleep(60);
    const b0 = await badgeInfo(page);
    const j0 = await page.evaluate(() => ({ storage: (document.getElementById('storageText') || {}).textContent || '', histAuth: (document.getElementById('histAuth') || {}).textContent || '', histState: (document.getElementById('histList') || { getAttribute() { return null; } }).getAttribute('data-data-state'), histHtml: (document.getElementById('histList') || {}).innerHTML || '' }));
    await snap(page, 'g11-iphone-jsa-history-0000ms');
    check('iPhone t0 배지 checking · 저장소 확인 중 · 이력 pending', b0.state === 'checking' && /저장소 확인 중/.test(j0.storage) && /확인하는 중/.test(j0.histAuth) && j0.histState === 'pending' && !/게스트 모드|0건|아직 저장된/.test(j0.storage + j0.histAuth + j0.histHtml), JSON.stringify({ b: b0.state, st: j0.histState }));
    await sleep(440);
    await snap(page, 'g11-iphone-jsa-history-0500ms');
    const b500 = await badgeInfo(page);
    check('iPhone t500 checking 유지', b500.state === 'checking');
    await page.waitForFunction(() => { const el = document.getElementById('histList'); return el && el.getAttribute('data-data-state') === 'ok' && /합성A 배관 작업/.test(el.textContent || ''); }, null, { timeout: 8000 });
    const bF = await badgeInfo(page);
    await snap(page, 'g11-iphone-jsa-history-final');
    check('iPhone 인증·데이터 도착 후 member · 합성A 문서 표시', bF.state === 'member' && /합성A/.test(bF.text), JSON.stringify(bF));
    const o = await obs(page);
    check('iPhone jsa 배지 guest 페인트 0건 · 위반 0건', !guestEver(o.badge) && o.violations.length === 0, o.badge.map((b) => b.state).join('→') + ' / ' + JSON.stringify(o.violations.slice(0, 2)));
    check('페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    await ctx.close();
  }

  /* ============================================================ G10 */
  section('G10. Desktop · home → workspace → JSA history / edu / risk → back 동선 · 라우트 보존');
  {
    const cfg = { authDelayMs: 150, session: SESS_A, role: 'member', rows: ROWS, tableDelays: { jsa_documents: 150 } };
    const { ctx, page, pageErrors } = await newPage(browser, cfg, DESKTOP);
    await page.goto(BASE + 'index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const b = document.querySelector('[data-hb-role-badge]'); return b && b.getAttribute('data-state') === 'member'; }, null, { timeout: 6000 });
    await page.click('[data-uh-view="workspace"]');
    await page.waitForFunction(() => { const ws = document.getElementById('workspaceView'); return ws && !ws.hidden; }, null, { timeout: 6000 });
    check('home → 작업공간 전환 · 회원 화면', true);
    await page.click('[data-ws-tab="jsa"]');
    await page.waitForFunction(() => { const el = document.getElementById('wsJsaList'); return el && el.getAttribute('data-data-state') === 'ok' && /합성A 배관 작업/.test(el.textContent || ''); }, null, { timeout: 6000 });
    await snap(page, 'g10-desktop-workspace-jsa');
    /* 내 JSA 문서 → jsa.html 이동 */
    const href = await page.evaluate(() => { const a = document.querySelector('#wsJsaList a.ws-row-tlink, #wsJsaList a.primary, #wsJsaList a[href*="jsa.html"]'); return a ? a.getAttribute('href') : ''; });
    check('내 JSA 문서 링크 = jsa.html?from=workspace&doc=…', /^jsa\.html\?from=workspace&doc=/.test(href), href);
    await page.goto(BASE + href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const el = document.getElementById('histList'); return el && el.getAttribute('data-data-state') === 'ok'; }, null, { timeout: 6000 });
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await sleep(400);
    const back1 = await page.evaluate(() => ({ url: location.href, ws: !!(document.getElementById('workspaceView') && !document.getElementById('workspaceView').hidden), tab: (document.querySelector('[data-ws-tab][aria-selected="true"]') || {}).getAttribute ? document.querySelector('[data-ws-tab][aria-selected="true"]').getAttribute('data-ws-tab') : '' }));
    const bBack = await badgeInfo(page);
    await snap(page, 'g10-desktop-back-workspace');
    check('뒤로가기 → index#workspace · 내 JSA 탭 보존 · member(guest 깜박임 없음)', /index\.html#workspace$/.test(back1.url) && back1.ws === true && back1.tab === 'jsa' && bBack.state === 'member', JSON.stringify(back1) + ' ' + JSON.stringify(bBack));
    /* edu · risk 페이지 이동 후 back */
    await page.goto(BASE + 'edu.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const g = document.getElementById('courseGrid'); return g && g.getAttribute('data-data-state') !== 'pending' && /hire8|채용/.test(g.textContent || ''); }, null, { timeout: 6000 });
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await sleep(300);
    const back2 = await page.evaluate(() => ({ url: location.href, ws: !!(document.getElementById('workspaceView') && !document.getElementById('workspaceView').hidden) }));
    check('edu → 뒤로가기 → index#workspace 복귀', /index\.html#workspace$/.test(back2.url) && back2.ws === true, JSON.stringify(back2));
    await page.goto(BASE + 'risk.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const g = document.getElementById('courseGrid'); return g && g.getAttribute('data-data-state') !== 'pending' && /모듈|과정/.test(g.textContent || ''); }, null, { timeout: 6000 });
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await sleep(300);
    const back3 = await page.evaluate(() => ({ url: location.href, ws: !!(document.getElementById('workspaceView') && !document.getElementById('workspaceView').hidden) }));
    check('risk → 뒤로가기 → index#workspace 복귀', /index\.html#workspace$/.test(back3.url) && back3.ws === true, JSON.stringify(back3));
    check('동선 중 페이지 JS 오류 0건', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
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
fs.writeFileSync(path.join(OUT_DIR, 'browser-results.json'), JSON.stringify(summary, null, 2));
console.log('\n============================================================');
console.log(` HSE-INITIAL-STATE-UX-01 브라우저(Playwright) 검증: ${passed} / ${passed + failed} PASS, 실패 ${failed}`);
console.log(' 스크린샷 타임라인: ' + path.relative(ROOT, TL_DIR));
console.log(' 결과 JSON: ' + path.relative(ROOT, path.join(OUT_DIR, 'browser-results.json')));
console.log('============================================================');
if (failures.length) { console.log('\n실패 목록:'); failures.forEach((f) => console.log(' - ' + f)); }
process.exit(failed ? 1 : 0);
