/**
 * Issue #34 ISO-EDU-01 · ISO-RISK-01 · ISO-BYOK-01 — 오프라인 모의 검증 공용 하네스 (Node vm)
 *
 * 실제 js/edu.js · js/risk.js · js/byok.js · js/auth.js 소스를 그대로 vm 에서 실행하고,
 * DOM · localStorage/sessionStorage · Supabase 클라이언트만 가짜로 둔다.
 * 외부 네트워크 · 실제 DB · 실제 계정 · 운영 데이터 0.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/* ------------------------------------------------------------ 결과 집계 */
export function makeChecker() {
  const out = { passed: 0, failed: 0, failures: [] };
  function check(label, cond, detail = '') {
    if (cond) { out.passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
    else { out.failed++; out.failures.push(label + (detail ? ' — ' + detail : '')); console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
  }
  function section(t) { console.log('\n■ ' + t); }
  return { out, check, section };
}

export function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
export function tick(ms = 0) { return new Promise((r) => setTimeout(r, ms)); }
export async function flush(ms = 0) { await tick(ms); await tick(ms); }

/* ------------------------------------------------------------ 가짜 저장소 */
export function makeStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    _map: map,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    get length() { return map.size; },
    keys() { return Array.from(map.keys()); },
    snapshot() { return Object.fromEntries(map.entries()); }
  };
}

/* ------------------------------------------------------------ 가짜 DOM */
function makeClassList() {
  const set = new Set();
  return {
    add(...c) { c.forEach((x) => set.add(x)); },
    remove(...c) { c.forEach((x) => set.delete(x)); },
    toggle(c, force) {
      if (force === undefined) { if (set.has(c)) set.delete(c); else set.add(c); }
      else if (force) set.add(c); else set.delete(c);
    },
    contains(c) { return set.has(c); },
    _set: set
  };
}

export function makeEl(id) {
  const el = {
    id: id || '', tagName: 'DIV', value: '', innerHTML: '', textContent: '', className: '', placeholder: '',
    checked: false, disabled: false, hidden: false, type: '', title: '', style: {},
    dataset: {}, attrs: {},
    classList: makeClassList(),
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {},
    appendChild(c) { c.parentNode = this; this.children = this.children || []; this.children.push(c); return c; },
    removeChild(c) { this.children = (this.children || []).filter((x) => x !== c); },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    focus() {}, blur() {}, select() {}, click() { this.__clicked = (this.__clicked || 0) + 1; },
    scrollIntoView() {}, insertAdjacentHTML() {},
    getContext() { return null; },
    getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0, bottom: 0, right: 0 }; },
    offsetHeight: 0
  };
  return el;
}

export function makeDom(opts = {}) {
  const els = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  function ensure(id) {
    if (!els.has(id)) els.set(id, makeEl(id));
    return els.get(id);
  }
  for (const id of (opts.ids || [])) ensure(id);

  const document = {
    readyState: opts.readyState || 'loading',
    getElementById(id) { return els.has(id) ? els.get(id) : null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement(tag) { const el = makeEl(''); el.tagName = String(tag || 'DIV').toUpperCase(); return el; },
    addEventListener(name, fn) { if (!docListeners.has(name)) docListeners.set(name, []); docListeners.get(name).push(fn); },
    removeEventListener(name, fn) { const a = docListeners.get(name) || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); },
    dispatchEvent(ev) {
      const list = docListeners.get(ev && ev.type) || [];
      list.slice().forEach((fn) => { try { fn(ev); } catch (e) { console.error('doc listener error', e); } });
      return true;
    },
    body: makeEl('body'),
    head: makeEl('head'),
    documentElement: { style: {}, getPropertyValue() { return ''; } }
  };

  const location = {
    _hash: opts.hash || '',
    pathname: opts.pathname || '/edu.html',
    search: '',
    origin: 'https://' + (opts.hostname || 'example.test'),
    hostname: opts.hostname || 'example.test',
    get hash() { return this._hash; },
    set hash(v) { this._hash = String(v).startsWith('#') ? String(v) : '#' + v; },
    href: 'https://example.test/edu.html',
    replace() {}
  };
  const history = {
    replaceState(_s, _t, url) {
      try {
        const s = String(url || '');
        const i = s.indexOf('#');
        location._hash = i >= 0 ? s.slice(i) : '';
      } catch (e) {}
    },
    pushState() {}
  };

  const win = {
    _listeners: winListeners,
    addEventListener(name, fn) { if (!winListeners.has(name)) winListeners.set(name, []); winListeners.get(name).push(fn); },
    removeEventListener(name, fn) { const a = winListeners.get(name) || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); },
    dispatchEvent(ev) {
      const list = winListeners.get(ev && ev.type) || [];
      list.slice().forEach((fn) => { try { fn(ev); } catch (e) { console.error('window listener error', e); } });
      return true;
    }
  };

  return { document, location, history, els, ensure, winListeners, docListeners, win };
}

/* ------------------------------------------------------------ 가짜 Supabase */
export function makeSession(uid) {
  if (!uid) return null;
  return { user: { id: String(uid), email: String(uid) + '@test.local' }, access_token: 'tok-' + uid };
}

export function makeSupabaseEnv(opts = {}) {
  const env = {
    session: opts.session || null,
    tables: opts.tables || {},
    calls: [],
    writes: [],
    selectGates: [],       // FIFO deferred: select 실행 전 await
    writeGates: [],        // FIFO deferred: upsert/insert 실행 전 await
    selectError: null,     // { table: {message} }
    writeError: null,      // { table: {message} }
    craftWrite: null,      // function(table, op, row) -> result override
    rlsMode: 'own',        // 'own' = 자기 행만 | 'all' = RLS 누수 가정
    getSessionGate: null,  // deferred
    getSessionGates: [],   // FIFO deferred — 호출 시점의 세션 스냅샷을 지연 응답
    getSessionError: null, // resolved {data:{session:null}, error} 모의
    getSessionCalls: 0,
    persistWrites: false,
    signedOut: false
  };

  function projectRow(row, cols) {
    if (!cols || cols === '*') return Object.assign({}, row);
    const list = String(cols).split(',').map((s) => s.trim());
    const o = {};
    for (const c of list) if (Object.prototype.hasOwnProperty.call(row, c)) o[c] = row[c];
    return o;
  }

  function makeBuilder(table) {
    const st = { table, op: 'select', cols: '*', payload: null, opts: null };
    const api = {
      select(cols) { if (st.op === 'select') st.cols = cols || '*'; else st.retCols = cols || '*'; return api; },
      order() { return api; },
      limit() { return api; },
      eq() { return api; },
      contains() { return api; },
      single() { return api; },
      upsert(payload, o) { st.op = 'upsert'; st.payload = payload; st.opts = o; return api; },
      insert(payload) { st.op = 'insert'; st.payload = payload; return api; },
      update(payload) { st.op = 'update'; st.payload = payload; return api; },
      delete() { st.op = 'delete'; return api; },
      then(resolve, reject) { return run(st).then(resolve, reject); }
    };
    return api;
  }

  async function run(st) {
    env.calls.push({ table: st.table, op: st.op, cols: st.cols, retCols: st.retCols || null, payload: st.payload });
    if (st.op === 'select') {
      const gate = env.selectGates.shift();
      if (gate) await gate.promise;
      if (env.selectError && env.selectError[st.table]) return { data: null, error: env.selectError[st.table] };
      let rows = (env.tables[st.table] || []).map((r) => Object.assign({}, r));
      if (env.rlsMode === 'own' && env.session && env.session.user) {
        rows = rows.filter((r) => r.user_id != null && String(r.user_id) === String(env.session.user.id));
      }
      rows = rows.map((r) => projectRow(r, st.cols));
      return { data: rows, error: null };
    }
    /* write */
    const gate = env.writeGates.shift();
    if (gate) await gate.promise;
    const row = Array.isArray(st.payload) ? st.payload[0] : st.payload;
    env.writes.push({ table: st.table, op: st.op, payload: st.payload });
    /* supabase-js v2 와 같이 .select() 를 붙이지 않으면 쓰기 응답 data 는 null, 붙이면 그 컬럼만 돌려준다 */
    let result = { data: st.retCols ? [projectRow(row, st.retCols)] : null, error: null };
    if (env.writeError && env.writeError[st.table]) result = { data: null, error: env.writeError[st.table] };
    if (env.craftWrite) {
      const c = env.craftWrite(st.table, st.op, row);
      if (c !== undefined) result = c;
    }
    if (env.persistWrites && result && Array.isArray(result.data)) {
      env.tables[st.table] = env.tables[st.table] || [];
      for (const r of result.data) env.tables[st.table].push(Object.assign({}, r));
    }
    return result;
  }

  const client = {
    _env: env,
    auth: {
      getSession: () => {
        env.getSessionCalls++;
        const snap = env.session;                        /* 응답 지연 중 세션이 바뀌어도 호출 시점 스냅샷을 돌려준다 */
        const gate = env.getSessionGates && env.getSessionGates.length ? env.getSessionGates.shift() : null;
        const p0 = gate ? gate.promise : (env.getSessionGate ? env.getSessionGate.promise : Promise.resolve());
        return p0.then(() => {
          if (env.getSessionError) return { data: { session: null }, error: env.getSessionError };
          return { data: { session: snap }, error: null };
        });
      },
      getUser: () => Promise.resolve({ data: { user: env.session && env.session.user }, error: null }),
      signOut: (o) => { env.signedOut = true; env.lastSignOutOpts = o || null; return Promise.resolve({ error: null }); },
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      exchangeCodeForSession: () => Promise.resolve({ data: { session: env.session }, error: null }),
      signInWithPassword: () => Promise.resolve({ data: { session: env.session }, error: null }),
      signInWithOtp: () => Promise.resolve({ error: null }),
      signInWithOAuth: () => Promise.resolve({ error: null }),
      signUp: () => Promise.resolve({ data: { session: null }, error: null })
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
    from(table) { return makeBuilder(table); }
  };
  env.client = client;
  env.supabaseFactory = { createClient: () => client };
  return env;
}

/* ------------------------------------------------------------ vm 컨텍스트 구성 */
export class CustomEventShim {
  constructor(type, init) { this.type = String(type); this.detail = (init && init.detail) || {}; this.defaultPrevented = false; }
  preventDefault() {}
}
export class EventShim {
  constructor(type) { this.type = String(type); }
  preventDefault() {}
}

export function injectBridge(src, bridge) {
  const replaced = src.replace(/\}\)\(\);\s*$/, bridge + '\n})();\n');
  if (replaced === src) throw new Error('IIFE 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.');
  return replaced;
}

export function createContext(opts = {}) {
  const dom = makeDom({
    readyState: opts.readyState || 'loading',
    hash: opts.hash || '',
    pathname: opts.pathname || '/edu.html',
    hostname: opts.hostname || '127.0.0.1',
    ids: opts.ids || []
  });
  const localStorage = opts.localStorage || makeStorage();
  const sessionStorage = opts.sessionStorage || makeStorage();
  const supaEnv = opts.supaEnv || makeSupabaseEnv();

  const ctx = {
    console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    Promise,
    CustomEvent: CustomEventShim,
    Event: EventShim,
    document: dom.document,
    location: dom.location,
    history: dom.history,
    localStorage,
    sessionStorage,
    navigator: { userAgent: 'node-vm-test' },
    getComputedStyle: () => ({ getPropertyValue() { return ''; }, webkitTextSecurity: '' }),
    scrollTo() {},
    print() {},
    confirm: () => true,
    fetch: opts.fetch || (() => Promise.reject(new Error('network disabled in offline test'))),
    supabase: opts.supabase === undefined ? supaEnv.supabaseFactory : opts.supabase,
    innerWidth: 1024
  };
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.addEventListener = dom.win.addEventListener;
  ctx.removeEventListener = dom.win.removeEventListener;
  ctx.dispatchEvent = dom.win.dispatchEvent;
  if (opts.before) opts.before(ctx);

  const context = vm.createContext(ctx);
  return { ctx, context, dom, localStorage, sessionStorage, supaEnv };
}

export function runCode(context, code, filename) {
  vm.runInContext(code, context, { filename });
}
export function readSrc(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}
export function storageEvent(key, newValue) {
  return { type: 'storage', key: key == null ? null : String(key), newValue: newValue == null ? null : String(newValue), oldValue: null };
}
