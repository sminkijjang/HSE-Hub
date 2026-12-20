'use strict';
/* ============================================================================
   SEC-05B — 영속 AI 요청 한도 (로그인 사용자별 역할 한도 + 전역 일일 한도)
   api/hse-agent.js · api/jsa-analyze.js · api/jsa-upgrade.js ·
   api/jsa-standard-analyze.js 가 함께 쓴다(경로가 아니므로 API 라우트 아님).

   이 모듈이 하는 일
     · SEC-05A 관문(G.authorize)으로 검증된 로그인 사용자 UUID(sub)와 서버 판정
       회원 등급(role)만으로 키를 만든다. IP·x-hse-session·클라이언트가 보낸 role
       헤더는 한도 키에 쓰지 않는다(값을 바꿔도 같은 사용자의 한도를 우회할 수 없다).
     · 키는 서버 비밀(HSE_AI_LIMIT_HASH_SECRET)을 쓰는 HMAC-SHA256 해시(64 hex)다.
       원문 UUID·IP·질문·본문·API 키는 저장소로 보내지 않고 로그에도 남기지 않는다.
     · 한 번의 원자적 저장소 연산(RPC)으로 사용자 일일 한도 + 전역 일일 한도를
       판정·예약한다. allowed=true 일 때만 핸들러가 외부 AI 를 호출한다.
     · 한도 초과 → 429 + Retry-After (한국 시간 자정 리셋).
       저장소 실패/시간 초과/미설정 → fail-closed(ok:false, unavailable:true).
       JSA 3종은 503, hse-agent 는 기존 형식의 내장 검색 대체(공급자 호출 0).

   활성화 스위치
     HSE_AI_PERSISTENT_LIMIT=on  일 때만 동작한다. 미설정/그 밖의 값은 기존 SEC-05A
     동작 그대로(이 모듈은 skipped 통과) — 운영 정책 결정 전 기본 활성화하지 않는다.

   환경변수 (값은 코드에 두지 않는다)
     HSE_AI_PERSISTENT_LIMIT      'on' 일 때만 영속 한도 강제
     HSE_AI_LIMIT_HASH_SECRET     사용자 UUID 해시용 서버 비밀(16자 이상, 32자 이상 권장)
     HSE_AI_LIMIT_MEMBER_DAILY    member 일일 한도 (1..1000)
     HSE_AI_LIMIT_ADMIN_DAILY     admin·super_admin 일일 한도 (1..2000)
     HSE_AI_LIMIT_GLOBAL_DAILY    전역 일일 한도 (1..100000)
     HSE_AI_LIMIT_TIMEOUT_MS      (선택) 저장소 호출 제한 시간, 기본 3000 (100..10000)
     SUPABASE_URL                 저장소 주소(https, 테스트는 loopback http 만 허용)
     SUPABASE_SERVICE_ROLE_KEY    RPC 호출 키(서버 밖으로 나가지 않는다)

   저장소 계약: POST {SUPABASE_URL}/rest/v1/rpc/hse_ai_limit_claim
     요청 JSON: { p_user_hash, p_role, p_user_limit, p_global_limit, p_now }
     응답(행 1개): { allowed, reason, user_count, user_limit, global_count,
                    global_limit, retry_after_sec }
   DDL·최소 권한·복구·TTL 은 docs/sql/sec05b_ai_rate_limit.sql · docs/security-ai-limit-sec05b.md.
   ========================================================================== */

const crypto = require('crypto');

const FLAG = 'HSE_AI_PERSISTENT_LIMIT';
const RPC_PATH = '/rest/v1/rpc/hse_ai_limit_claim';
const MIN_SECRET_LEN = 16;
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const BOUNDS = {
  member: { min: 1, max: 1000 },
  admin: { min: 1, max: 2000 },
  global: { min: 1, max: 100000 },
  timeoutMs: { min: 100, max: 10000, def: 3000 }
};

function envStr(name) {
  const v = process.env[name];
  return v === undefined || v === null ? '' : String(v).trim();
}

/* 영속 한도 스위치 — 'on' 만 활성. 미설정이면 기존 동작(SEC-05A) 그대로. */
function enabled() {
  return envStr(FLAG).toLowerCase() === 'on';
}

function strictInt(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!/^\d{1,9}$/.test(s)) return null;
  const n = Number(s);
  return Number.isInteger(n) ? n : null;
}

function parseLimit(name, b) {
  const raw = envStr(name);
  if (!raw) return { ok: false, reason: 'missing_limit' };
  const n = strictInt(raw);
  if (n === null) return { ok: false, reason: 'invalid_limit' };
  if (n < b.min || n > b.max) return { ok: false, reason: 'limit_out_of_range' };
  return { ok: true, value: n };
}

/* 저장소 주소 — https 만, 예외적으로 테스트용 loopback http 만 허용한다(파일·내부망 접근 금지). */
function validBaseUrl(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s || s.length > 512) return '';
  try {
    const u = new URL(s);
    if (u.username || u.password || u.search || u.hash) return '';
    if (u.protocol === 'https:') return s;
    if (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '::1', '[::1]'].indexOf(u.hostname) >= 0) return s;
    return '';
  } catch (e) { return ''; }
}

function loadConfig() {
  const secret = envStr('HSE_AI_LIMIT_HASH_SECRET');
  if (secret.length < MIN_SECRET_LEN) return { ok: false, reason: 'missing_secret' };
  const baseUrl = validBaseUrl(envStr('SUPABASE_URL'));
  if (!baseUrl) return { ok: false, reason: 'missing_store_url' };
  const serviceKey = envStr('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceKey) return { ok: false, reason: 'missing_store_key' };
  const member = parseLimit('HSE_AI_LIMIT_MEMBER_DAILY', BOUNDS.member);
  if (!member.ok) return { ok: false, reason: 'member_' + member.reason };
  const admin = parseLimit('HSE_AI_LIMIT_ADMIN_DAILY', BOUNDS.admin);
  if (!admin.ok) return { ok: false, reason: 'admin_' + admin.reason };
  const global = parseLimit('HSE_AI_LIMIT_GLOBAL_DAILY', BOUNDS.global);
  if (!global.ok) return { ok: false, reason: 'global_' + global.reason };
  let timeoutMs = BOUNDS.timeoutMs.def;
  const tRaw = envStr('HSE_AI_LIMIT_TIMEOUT_MS');
  if (tRaw) {
    const t = strictInt(tRaw);
    if (t === null || t < BOUNDS.timeoutMs.min || t > BOUNDS.timeoutMs.max) {
      return { ok: false, reason: 'invalid_timeout' };
    }
    timeoutMs = t;
  }
  return {
    ok: true,
    secret: secret,
    baseUrl: baseUrl,
    serviceKey: serviceKey,
    memberLimit: member.value,
    adminLimit: admin.value,
    globalLimit: global.value,
    timeoutMs: timeoutMs
  };
}

/* 서버 판정 등급 → 일일 한도. 회원 등급 3종 외에는 null */
function limitForRole(role, cfg) {
  const r = String(role || '');
  if (r === 'member') return cfg.memberLimit;
  if (r === 'admin' || r === 'super_admin') return cfg.adminLimit;
  return null;
}

/* 원문 UUID 대신 저장소·로그에 쓰는 안정적 해시(서버 비밀 HMAC, 64 hex) */
function hashUser(sub, secret) {
  return crypto.createHmac('sha256', String(secret)).update('hse-ai-limit:v1:' + String(sub)).digest('hex');
}

/* KST(UTC+9) 기준 날짜 키 — 저장소 SQL 의 (p_now at time zone 'Asia/Seoul')::date 와 같은 규칙 */
function kstDay(nowMs) {
  return new Date(nowMs + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/* 한국 시간 자정까지 남은 초 */
function secToKstMidnight(nowMs) {
  const shifted = new Date(nowMs + 9 * 60 * 60 * 1000);
  shifted.setUTCHours(24, 0, 0, 0);
  const ms = Math.max(1000, shifted.getTime() - (nowMs + 9 * 60 * 60 * 1000));
  return Math.max(1, Math.ceil(ms / 1000));
}

function unavailable(route, reason) {
  try {
    console.warn('[security] ai limit unavailable', JSON.stringify({
      at: new Date().toISOString(),
      route: String(route || 'ai'),
      reason: String(reason || 'store_error')
    }));
  } catch (e) { /* 로그 실패가 응답을 막지 않게 */ }
  return {
    enabled: true, ok: false, unavailable: true, status: 503,
    error: 'ai_limit_unavailable', reason: String(reason || 'store_error')
  };
}

function toInt(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.floor(n) : 0;
}

/* 한도 판정·예약 (한 번의 원자적 저장소 연산)
   반환:
     비활성  { enabled:false, ok:true, allowed:true, skipped:true }
     허용    { enabled:true, ok:true, allowed:true, skipped:false, userCount, userLimit, globalCount, globalLimit }
     초과    { enabled:true, ok:true, allowed:false, status:429, error:'daily_limit'|'global_daily_cap', reason, retryAfterSec, message }
     불가    { enabled:true, ok:false, unavailable:true, status:503, error:'ai_limit_unavailable', reason } */
async function reserve(opts) {
  if (!enabled()) return { enabled: false, ok: true, allowed: true, skipped: true };
  const o = opts || {};
  const route = String(o.route || 'ai');
  const sub = String(o.sub || '');
  const role = String(o.role || '');
  if (!UUID_RE.test(sub)) return unavailable(route, 'invalid_subject');

  const cfg = loadConfig();
  if (!cfg.ok) return unavailable(route, cfg.reason);
  const userLimit = limitForRole(role, cfg);
  if (!userLimit) return unavailable(route, 'invalid_role');

  const nowMs = Number.isFinite(o.now) ? o.now : Date.now();
  const payload = {
    p_user_hash: hashUser(sub, cfg.secret),
    p_role: role,
    p_user_limit: userLimit,
    p_global_limit: cfg.globalLimit,
    p_now: new Date(nowMs).toISOString()
  };

  const ctl = new AbortController();
  const timer = setTimeout(function () { try { ctl.abort(); } catch (e) { /* ignore */ } }, cfg.timeoutMs);
  try {
    const res = await fetch(cfg.baseUrl + RPC_PATH, {
      method: 'POST',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: 'Bearer ' + cfg.serviceKey,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload),
      signal: ctl.signal
    });
    if (!res || !res.ok) {
      try { if (res && typeof res.text === 'function') await res.text(); } catch (e) { /* ignore */ }
      return unavailable(route, 'store_status');
    }
    const raw = await res.text();
    let data = null;
    try { data = JSON.parse(raw); } catch (e) { return unavailable(route, 'store_invalid'); }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row !== 'object' || typeof row.allowed !== 'boolean') {
      return unavailable(route, 'store_invalid');
    }
    if (row.allowed) {
      return {
        enabled: true, ok: true, allowed: true, skipped: false,
        userCount: toInt(row.user_count), userLimit: toInt(row.user_limit) || userLimit,
        globalCount: toInt(row.global_count), globalLimit: toInt(row.global_limit) || cfg.globalLimit
      };
    }
    const reason = String(row.reason || '');
    if (reason !== 'user_daily_limit' && reason !== 'global_daily_cap') {
      return unavailable(route, 'store_invalid');
    }
    let retry = toInt(row.retry_after_sec);
    if (retry < 1) retry = secToKstMidnight(nowMs);
    if (reason === 'user_daily_limit') {
      return {
        enabled: true, ok: true, allowed: false, status: 429,
        error: 'daily_limit', reason: reason, retryAfterSec: retry,
        message: '오늘 AI 이용 한도에 도달했습니다. 한국 시간 자정(00:00) 이후 다시 이용해 주세요.'
      };
    }
    return {
      enabled: true, ok: true, allowed: false, status: 429,
      error: 'global_daily_cap', reason: reason, retryAfterSec: retry,
      message: '오늘 사이트 전체 AI 호출이 안전 상한에 도달했습니다. 한국 시간 자정(00:00) 이후 다시 이용해 주세요.'
    };
  } catch (e) {
    const name = e && e.name;
    return unavailable(route, (name === 'AbortError' || name === 'TimeoutError') ? 'store_timeout' : 'store_error');
  } finally {
    clearTimeout(timer);
  }
}

/* 한도 초과 응답 — 429 + Retry-After */
function sendDenied(res, r) {
  try {
    res.setHeader('Retry-After', String(r.retryAfterSec));
    res.setHeader('Cache-Control', 'no-store');
  } catch (e) { /* ignore */ }
  res.status(429).json({
    ok: false, error: r.error, message: r.message, retryAfterSec: r.retryAfterSec
  });
  return r;
}

/* 저장소 실패·시간 초과·미설정 응답 — JSA 3종 fail-closed 503 */
function sendUnavailable(res, r) {
  try { res.setHeader('Cache-Control', 'no-store'); } catch (e) { /* ignore */ }
  res.status(503).json({
    ok: false, error: 'ai_limit_unavailable',
    message: 'AI 요청 한도 저장소를 지금 확인할 수 없어 AI 기능을 잠시 멈췄습니다. 잠시 뒤 다시 시도해 주세요.'
  });
  return r;
}

/* 환경 점검용(비밀값·키는 돌려주지 않는다) */
function configStatus() {
  if (!enabled()) return { enabled: false, ok: true, reason: '' };
  const cfg = loadConfig();
  if (!cfg.ok) return { enabled: true, ok: false, reason: cfg.reason };
  return {
    enabled: true, ok: true, reason: '',
    store: 'supabase-rpc',
    limits: {
      member: cfg.memberLimit,
      admin: cfg.adminLimit,
      super_admin: cfg.adminLimit,
      global: cfg.globalLimit
    },
    timeoutMs: cfg.timeoutMs
  };
}

module.exports = {
  enabled: enabled,
  reserve: reserve,
  sendDenied: sendDenied,
  sendUnavailable: sendUnavailable,
  configStatus: configStatus,
  hashUser: hashUser,
  kstDay: kstDay,
  secToKstMidnight: secToKstMidnight,
  limitForRole: limitForRole,
  BOUNDS: BOUNDS
};
