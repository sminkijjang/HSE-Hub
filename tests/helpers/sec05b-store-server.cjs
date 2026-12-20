'use strict';
/* ============================================================================
   SEC-05B 테스트 전용 — 공유 합성 저장소(HTTP 서버)

   독립 worker 프로세스 여러 개가 "같은 저장소"에 동시에 붙는 상황을 오프라인으로
   재현하기 위한 합성 Supabase RPC 서버다. 실제 DB·외부 네트워크가 아니다.

   · 경로: POST /rest/v1/rpc/hse_ai_limit_claim
   · 한 번의 요청 처리(판정·예약)는 직렬화된 "트랜잭션" 안에서 이루어진다
     (실제 RPC 의 전역 행 FOR UPDATE 직렬화와 같은 의미). 선택적으로 트랜잭션 지연
     (txDelayMs)을 넣어 동시 요청 경합을 만들어도 상한 초과 0 을 확인한다.
   · 장애 주입: mode = normal | error500 | delay | malformed | nonjson
   · 여기의 서비스 키·사용자 해시는 모두 테스트용 가짜 값이다.
   ========================================================================== */

const http = require('http');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function kstDay(nowMs) {
  return new Date(nowMs + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
function secToKstMidnight(nowMs) {
  const shifted = new Date(nowMs + 9 * 60 * 60 * 1000);
  shifted.setUTCHours(24, 0, 0, 0);
  return Math.max(1, Math.ceil(Math.max(1000, shifted.getTime() - (nowMs + 9 * 60 * 60 * 1000)) / 1000));
}

function startStore(opts) {
  const o = opts || {};
  const state = {
    mode: 'normal',
    delayMs: 0,
    txDelayMs: 0,
    expectedKey: o.key || '',
    claims: 0,
    claimsAllowed: 0,
    claimsDenied: 0,
    badRequests: 0,
    authFailures: 0,
    maxGlobalSeen: 0,
    user: new Map(),    /* `${day}|${hash}` -> { day, user_hash, role, requests } */
    global: new Map(),  /* day -> requests */
    log: []             /* 최근 200건: { day, user_hash, role, allowed, reason } — 원문 UUID·IP 없음 */
  };
  let chain = Promise.resolve();
  function serialize(fn) {
    const run = chain.then(() => fn(), () => fn());
    chain = run.then(() => {}, () => {});
    return run;
  }

  function claimSync(input) {
    const nowMs = Date.parse(input.p_now);
    if (!Number.isFinite(nowMs)) return { error: 'invalid_now' };
    const hash = String(input.p_user_hash || '');
    if (!/^[0-9a-f]{64}$/.test(hash)) return { error: 'invalid_hash' };
    const role = String(input.p_role || '');
    if (['member', 'admin', 'super_admin'].indexOf(role) < 0) return { error: 'invalid_role' };
    const userLimit = Number(input.p_user_limit);
    const globalLimit = Number(input.p_global_limit);
    if (!Number.isInteger(userLimit) || userLimit < 1 || userLimit > 2000) return { error: 'invalid_user_limit' };
    if (!Number.isInteger(globalLimit) || globalLimit < 1 || globalLimit > 100000) return { error: 'invalid_global_limit' };

    const day = kstDay(nowMs);
    const retry = secToKstMidnight(nowMs);

    const g = state.global.get(day) || 0;
    if (g >= globalLimit) {
      const row = { allowed: false, reason: 'global_daily_cap', user_count: null, user_limit: userLimit, global_count: g, global_limit: globalLimit, retry_after_sec: retry };
      state.claims++; state.claimsDenied++;
      state.log.push({ day, user_hash: hash, role, allowed: false, reason: row.reason });
      if (state.log.length > 200) state.log.shift();
      return { row };
    }
    const uk = day + '|' + hash;
    const rec = state.user.get(uk) || { day, user_hash: hash, role, requests: 0 };
    if (rec.requests >= userLimit) {
      const row = { allowed: false, reason: 'user_daily_limit', user_count: rec.requests, user_limit: userLimit, global_count: g, global_limit: globalLimit, retry_after_sec: retry };
      state.claims++; state.claimsDenied++;
      state.log.push({ day, user_hash: hash, role, allowed: false, reason: row.reason });
      if (state.log.length > 200) state.log.shift();
      return { row };
    }
    rec.requests++;
    rec.role = role;
    state.user.set(uk, rec);
    const g2 = g + 1;
    state.global.set(day, g2);
    if (g2 > state.maxGlobalSeen) state.maxGlobalSeen = g2;
    const row = { allowed: true, reason: '', user_count: rec.requests, user_limit: userLimit, global_count: g2, global_limit: globalLimit, retry_after_sec: 0 };
    state.claims++; state.claimsAllowed++;
    state.log.push({ day, user_hash: hash, role, allowed: true, reason: '' });
    if (state.log.length > 200) state.log.shift();
    return { row };
  }

  function send(res, status, body, contentType) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': contentType || 'application/json', 'Content-Length': Buffer.byteLength(text) });
    res.end(text);
  }

  function readBody(req) {
    return new Promise((resolve) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', () => resolve(''));
    });
  }

  const server = http.createServer(async (req, res) => {
    const url = String(req.url || '').split('?')[0];
    if (url === '/__control' && req.method === 'POST') {
      try {
        const raw = await readBody(req);
        const j = raw ? JSON.parse(raw) : {};
        if (typeof j.mode === 'string') state.mode = j.mode;
        if (Number.isFinite(Number(j.delayMs))) state.delayMs = Math.max(0, Number(j.delayMs));
        if (Number.isFinite(Number(j.txDelayMs))) state.txDelayMs = Math.max(0, Number(j.txDelayMs));
        send(res, 200, { ok: true, mode: state.mode, delayMs: state.delayMs, txDelayMs: state.txDelayMs });
      } catch (e) { send(res, 400, { ok: false }); }
      return;
    }
    if (url === '/__stats' && req.method === 'GET') {
      const users = [];
      for (const r of state.user.values()) users.push({ day: r.day, user_hash: r.user_hash, role: r.role, requests: r.requests });
      const globals = [];
      for (const [day, requests] of state.global.entries()) globals.push({ day, requests });
      send(res, 200, {
        claims: state.claims, claimsAllowed: state.claimsAllowed, claimsDenied: state.claimsDenied,
        badRequests: state.badRequests, authFailures: state.authFailures, maxGlobalSeen: state.maxGlobalSeen,
        users, globals, log: state.log
      });
      return;
    }
    if (url === '/__reset' && req.method === 'POST') {
      state.mode = 'normal'; state.delayMs = 0; state.txDelayMs = 0;
      state.claims = 0; state.claimsAllowed = 0; state.claimsDenied = 0;
      state.badRequests = 0; state.authFailures = 0; state.maxGlobalSeen = 0;
      state.user.clear(); state.global.clear(); state.log = [];
      send(res, 200, { ok: true });
      return;
    }
    if (url !== '/rest/v1/rpc/hse_ai_limit_claim' || req.method !== 'POST') {
      send(res, 404, { message: 'not found' });
      return;
    }

    const raw = await readBody(req);
    const key = String(req.headers.apikey || '');
    const auth = String(req.headers.authorization || '');
    if (state.expectedKey && (key !== state.expectedKey || auth !== 'Bearer ' + state.expectedKey)) {
      state.authFailures++;
      send(res, 401, { message: 'invalid api key' });
      return;
    }

    if (state.mode === 'error500') { send(res, 500, { message: 'synthetic store failure' }); return; }
    if (state.mode === 'delay') await sleep(state.delayMs);
    if (state.mode === 'malformed') { send(res, 200, [{ allowed: 'yes' }]); return; }
    if (state.mode === 'nonjson') { send(res, 200, 'not json {', 'text/plain'); return; }

    let input = null;
    try { input = JSON.parse(raw); } catch (e) { state.badRequests++; send(res, 400, { message: 'invalid json' }); return; }

    const out = await serialize(async () => {
      if (state.txDelayMs > 0) await sleep(state.txDelayMs);
      return claimSync(input || {});
    });
    if (out.error) { state.badRequests++; send(res, 400, { message: out.error }); return; }
    send(res, 200, [out.row]);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        url: 'http://127.0.0.1:' + addr.port,
        port: addr.port,
        server: server,
        close: () => new Promise((r) => server.close(() => r())),
        control: (obj) => new Promise((resolve2) => {
          state.mode = obj.mode || state.mode;
          if (obj.delayMs !== undefined) state.delayMs = obj.delayMs;
          if (obj.txDelayMs !== undefined) state.txDelayMs = obj.txDelayMs;
          resolve2({ mode: state.mode, delayMs: state.delayMs, txDelayMs: state.txDelayMs });
        }),
        reset: () => {
          state.mode = 'normal'; state.delayMs = 0; state.txDelayMs = 0;
          state.claims = 0; state.claimsAllowed = 0; state.claimsDenied = 0;
          state.badRequests = 0; state.authFailures = 0; state.maxGlobalSeen = 0;
          state.user.clear(); state.global.clear(); state.log = [];
        },
        stats: () => {
          const users = [];
          for (const r of state.user.values()) users.push({ day: r.day, user_hash: r.user_hash, role: r.role, requests: r.requests });
          const globals = [];
          for (const [day, requests] of state.global.entries()) globals.push({ day, requests });
          return {
            claims: state.claims, claimsAllowed: state.claimsAllowed, claimsDenied: state.claimsDenied,
            badRequests: state.badRequests, authFailures: state.authFailures, maxGlobalSeen: state.maxGlobalSeen,
            users, globals, log: state.log.slice()
          };
        }
      });
    });
  });
}

module.exports = { startStore, kstDay, secToKstMidnight };
