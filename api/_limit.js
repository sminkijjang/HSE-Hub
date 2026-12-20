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
       저장소 실패/시간 초과/미설정/계약 위반 → fail-closed(ok:false, unavailable:true).
       JSA 3종은 503, hse-agent 는 기존 형식의 내장 검색 대체(공급자 호출 0).

   활성화 스위치 (기본 fail-closed)
     HSE_AI_PERSISTENT_LIMIT=on 일 때만 영속 한도가 동작한다.
     미설정 또는 'on' 이 아닌 값(오타 'onn' 포함)은 외부 AI 를 열지 않는 fail-closed 다.
       → JSA 3종(+split) 503, hse-agent 200 내장 검색 대체, 외부 공급자 호출 0.
       → 공개 내장 검색은 그대로 동작한다.
     명시적 오프라인 테스트 전용 모드 HSE_AI_PERSISTENT_LIMIT=offline-test-only 는
     기존 호환 테스트를 위해서만 쓸 수 있다. VERCEL·VERCEL_ENV·NODE_ENV=production
     등 실제 운영/배포 환경 표시가 하나라도 있으면 이 우회도 거부(fail-closed)된다.
     롤백도 안전한 차단 상태(스위치 제거 = fail-closed)를 기본으로 하며, 과거의
     취약한 무제한 경로로 자동 복귀하지 않는다.

   환경변수 (값은 코드에 두지 않는다)
     HSE_AI_PERSISTENT_LIMIT      'on' 일 때만 영속 한도 강제(그 밖은 fail-closed)
     HSE_AI_LIMIT_HASH_SECRET     사용자 UUID 해시용 서버 비밀(16자 이상, 32자 이상 권장)
     HSE_AI_LIMIT_MEMBER_DAILY    member 일일 한도 (1..1000)
     HSE_AI_LIMIT_ADMIN_DAILY     admin·super_admin 일일 한도 (1..2000)
     HSE_AI_LIMIT_GLOBAL_DAILY    전역 일일 한도 (1..100000)
     HSE_AI_LIMIT_TIMEOUT_MS      (선택) 저장소 호출 제한 시간, 기본 3000 (100..10000)
     SUPABASE_URL                 저장소 주소(https, 테스트는 loopback http 만 허용)
     SUPABASE_SERVICE_ROLE_KEY    RPC 호출 키(서버 밖으로 나가지 않는다)

   저장소 계약: POST {SUPABASE_URL}/rest/v1/rpc/hse_ai_limit_claim
     요청 JSON: { p_user_hash, p_role, p_user_limit, p_global_limit }
       (시각은 보내지 않는다 — 일자·자정까지 남은 초는 DB 서버 시각 now() 가 정본)
     응답: 정확히 1행짜리 JSON 배열 [{ allowed, reason, user_count, user_limit,
            global_count, global_limit, retry_after_sec }] — 필드 7개만, 엄격 정수.
     응답이 배열이 아니거나 행 수가 1이 아니거나 필드·형식·한도 일치·카운터 일관성이
     어긋나면 store_invalid 로 fail-closed(503 / 내장 검색 대체, 공급자 호출 0).
     불변식: 전역 카운터는 같은 날 모든 허용 요청의 합이므로 사용자 카운터보다 작을 수 없다
     (global_count >= user_count). allowed=true 와 user_daily_limit 거부 모두에 적용하며
     어긋나면 store_invalid(fail-closed)다. global_daily_cap 거부는 user_count=null 이라 제외.
     저장소 fetch 는 redirect:'error', 응답 크기 상한(MAX_RESPONSE_BYTES), 원문 로그 금지.
   DDL·최소 권한·복구·TTL 은 docs/sql/sec05b_ai_rate_limit.sql · docs/security-ai-limit-sec05b.md.
   ========================================================================== */

const crypto = require('crypto');

const FLAG = 'HSE_AI_PERSISTENT_LIMIT';
const FLAG_ON = 'on';
const FLAG_OFFLINE_TEST = 'offline-test-only';
const RPC_PATH = '/rest/v1/rpc/hse_ai_limit_claim';
const MIN_SECRET_LEN = 16;
const MAX_RESPONSE_BYTES = 64 * 1024;      /* 저장소 응답 상한 64 KiB */
const INT4_MAX = 2147483647;               /* Postgres integer 상한 */
const MAX_RETRY_SEC = 86400;               /* KST 자정까지 최대 86400초 */
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const ROW_KEYS = ['allowed', 'reason', 'user_count', 'user_limit', 'global_count', 'global_limit', 'retry_after_sec'];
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

/* 실제 배포/운영 환경 표시가 있으면 오프라인 테스트 우회를 허용하지 않는다. */
function runtimeIsDeployed() {
  const e = process.env || {};
  const has = (name) => { const v = e[name]; return v !== undefined && v !== null && String(v).trim() !== ''; };
  if (has('VERCEL')) return true;
  if (has('VERCEL_ENV')) return true;
  if (has('CF_PAGES')) return true;
  if (has('CF_PAGES_BRANCH')) return true;
  if (has('NETLIFY')) return true;
  if (has('AWS_LAMBDA_FUNCTION_NAME')) return true;
  if (has('AWS_EXECUTION_ENV')) return true;
  if (String(e.NODE_ENV || '').trim().toLowerCase() === 'production') return true;
  return false;
}

/* 스위치 상태
   enforced      HSE_AI_PERSISTENT_LIMIT=on — 영속 한도 강제
   offline_test  정확히 'offline-test-only' 이고 운영 환경 표시 없음 — 테스트 호환 우회
   bypass_refused 오프라인 우회 값을 배포/운영 환경에서 지정 → fail-closed
   flag_unset    미설정 → fail-closed
   flag_invalid  그 밖의 값(오타 'onn' 등) → fail-closed */
function modeOf() {
  const raw = envStr(FLAG).toLowerCase();
  if (raw === FLAG_ON) return 'enforced';
  if (raw === FLAG_OFFLINE_TEST) return runtimeIsDeployed() ? 'bypass_refused' : 'offline_test';
  if (!raw) return 'flag_unset';
  return 'flag_invalid';
}

/* 'on' 만 활성. 미설정·오타는 fail-closed 이며 'enabled()=false' 다. */
function enabled() {
  return modeOf() === 'enforced';
}

/* 외부 AI 를 관문(한도) 아래 두어야 하는 상태인가 — 오프라인 테스트 전용 우회만 예외. */
function enforced() {
  return modeOf() !== 'offline_test';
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

/* KST(UTC+9) 기준 날짜 키 — 저장소 SQL 의 (now() at time zone 'Asia/Seoul')::date 와 같은 규칙 */
function kstDay(nowMs) {
  return new Date(nowMs + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/* 한국 시간 자정까지 남은 초 (표시·단위 검증용 — 판정은 DB 서버 시각이 정본) */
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

function isInt4(v, min, max) {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
}

/* 저장소 응답 계약 엄격 검증 — 조금이라도 애매하거나 불완전하면 거부(fail-closed).
   계약(행 1개짜리 배열, 필드 7개, 엄격 정수):
     allowed=true  reason='' , retry_after_sec=0, 1<=user_count<=user_limit,
                   user_count<=global_count<=global_limit (전역 카운터는 사용자 카운터 이상)
     allowed=false reason='user_daily_limit':
                   retry_after_sec 1..86400, user_count>=user_limit (한도 하향 시 초과값 허용),
                   user_count<=global_count<global_limit
     allowed=false reason='global_daily_cap':
                   retry_after_sec 1..86400, user_count=null, global_count>=global_limit
   user_limit·global_limit 은 요청한 한도와 정확히 일치해야 한다.
   불변식(global_count >= user_count): 전역 카운터는 같은 날 허용된 모든 요청의 합이므로
   한 사용자의 카운터보다 작을 수 없다(같은 day, 한 번의 원자 업데이트). 어긋나면 깨진 응답이다. */
function validateClaimRow(data, expectedUserLimit, expectedGlobalLimit) {
  if (!Array.isArray(data) || data.length !== 1) return { ok: false };
  const row = data[0];
  if (!row || typeof row !== 'object' || Array.isArray(row)) return { ok: false };
  const keys = Object.keys(row);
  if (keys.length !== ROW_KEYS.length) return { ok: false };
  for (const k of ROW_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(row, k)) return { ok: false };
  }
  if (typeof row.allowed !== 'boolean') return { ok: false };
  if (typeof row.reason !== 'string' || row.reason.length > 64) return { ok: false };
  if (!isInt4(row.user_limit, 1, 2000) || row.user_limit !== expectedUserLimit) return { ok: false };
  if (!isInt4(row.global_limit, 1, 100000) || row.global_limit !== expectedGlobalLimit) return { ok: false };
  if (!isInt4(row.retry_after_sec, 0, MAX_RETRY_SEC)) return { ok: false };

  if (row.allowed === true) {
    if (row.reason !== '') return { ok: false };
    if (row.retry_after_sec !== 0) return { ok: false };
    if (!isInt4(row.user_count, 1, row.user_limit)) return { ok: false };
    if (!isInt4(row.global_count, 1, row.global_limit)) return { ok: false };
    /* 불변식: 전역 카운터 >= 사용자 카운터 (작으면 깨진 응답 → fail-closed) */
    if (row.global_count < row.user_count) return { ok: false };
    return { ok: true, row: row };
  }
  if (row.reason === 'user_daily_limit') {
    if (!isInt4(row.retry_after_sec, 1, MAX_RETRY_SEC)) return { ok: false };
    if (!isInt4(row.user_count, row.user_limit, INT4_MAX)) return { ok: false };
    if (!isInt4(row.global_count, 0, row.global_limit - 1)) return { ok: false };
    /* 거부 응답에서도 같은 불변식 적용: 전역 카운터 >= 사용자 카운터 */
    if (row.global_count < row.user_count) return { ok: false };
    return { ok: true, row: row };
  }
  if (row.reason === 'global_daily_cap') {
    if (!isInt4(row.retry_after_sec, 1, MAX_RETRY_SEC)) return { ok: false };
    if (row.user_count !== null) return { ok: false };
    if (!isInt4(row.global_count, row.global_limit, INT4_MAX)) return { ok: false };
    return { ok: true, row: row };
  }
  return { ok: false };
}

/* 저장소 응답 읽기 — 크기 상한을 넘으면 즉시 중단(스트림 cancel)하고 버린다. */
async function readBoundedText(res, maxBytes) {
  if (!res) return { ok: false, reason: 'store_read_error' };
  try {
    const h = res.headers;
    const cl = h && typeof h.get === 'function' ? h.get('content-length') : null;
    if (cl !== null && cl !== undefined) {
      const n = Number(cl);
      if (!Number.isFinite(n) || n < 0 || n > maxBytes) return { ok: false, reason: 'store_oversize' };
    }
  } catch (e) { /* 헤더 판독 실패는 스트림 상한으로 다시 막는다 */ }

  if (res.body && typeof res.body.getReader === 'function') {
    let reader;
    try { reader = res.body.getReader(); } catch (e) { return { ok: false, reason: 'store_read_error' }; }
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const step = await reader.read();
        if (!step || step.done) break;
        const val = step.value;
        const len = val && typeof val.byteLength === 'number' ? val.byteLength : (val && typeof val.length === 'number' ? val.length : 0);
        total += len;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch (e2) { /* ignore */ }
          return { ok: false, reason: 'store_oversize' };
        }
        if (val && val.length) chunks.push(Buffer.from(val));
      }
    } catch (e) {
      try { await reader.cancel(); } catch (e2) { /* ignore */ }
      return { ok: false, reason: 'store_read_error' };
    }
    return { ok: true, text: Buffer.concat(chunks).toString('utf8') };
  }
  if (typeof res.text !== 'function') return { ok: false, reason: 'store_read_error' };
  try {
    const raw = await res.text();
    if (typeof raw !== 'string') return { ok: false, reason: 'store_invalid' };
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) return { ok: false, reason: 'store_oversize' };
    return { ok: true, text: raw };
  } catch (e) {
    return { ok: false, reason: 'store_read_error' };
  }
}

/* 한도 판정·예약 (한 번의 원자적 저장소 연산)
   반환:
     오프라인 테스트 전용 우회 { enabled:false, ok:true, allowed:true, skipped:true, offlineTestBypass:true }
     허용    { enabled:true, ok:true, allowed:true, skipped:false, userCount, userLimit, globalCount, globalLimit }
     초과    { enabled:true, ok:true, allowed:false, status:429, error:'daily_limit'|'global_daily_cap', reason, retryAfterSec, message }
     불가    { enabled:true, ok:false, unavailable:true, status:503, error:'ai_limit_unavailable', reason } */
async function reserve(opts) {
  const o = opts || {};
  const route = String(o.route || 'ai');
  const mode = modeOf();
  if (mode === 'offline_test') {
    return { enabled: false, ok: true, allowed: true, skipped: true, offlineTestBypass: true };
  }
  if (mode !== 'enforced') {
    const why = mode === 'flag_unset' ? 'flag_unset_fail_closed'
      : mode === 'bypass_refused' ? 'bypass_refused_in_runtime'
        : 'flag_invalid_fail_closed';
    return unavailable(route, why);
  }

  const sub = String(o.sub || '');
  const role = String(o.role || '');
  if (!UUID_RE.test(sub)) return unavailable(route, 'invalid_subject');

  const cfg = loadConfig();
  if (!cfg.ok) return unavailable(route, cfg.reason);
  const userLimit = limitForRole(role, cfg);
  if (!userLimit) return unavailable(route, 'invalid_role');

  const payload = {
    p_user_hash: hashUser(sub, cfg.secret),
    p_role: role,
    p_user_limit: userLimit,
    p_global_limit: cfg.globalLimit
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
      redirect: 'error',
      signal: ctl.signal
    });
    if (!res || res.ok !== true || res.status !== 200) {
      try { await readBoundedText(res, 1024); } catch (e) { /* 응답 본문은 로그·보관하지 않는다 */ }
      return unavailable(route, 'store_status');
    }
    const bodyRead = await readBoundedText(res, MAX_RESPONSE_BYTES);
    if (!bodyRead.ok) return unavailable(route, bodyRead.reason);
    let data = null;
    try { data = JSON.parse(bodyRead.text); } catch (e) { return unavailable(route, 'store_invalid'); }
    const checked = validateClaimRow(data, userLimit, cfg.globalLimit);
    if (!checked.ok) return unavailable(route, 'store_invalid');
    const row = checked.row;
    if (row.allowed === true) {
      return {
        enabled: true, ok: true, allowed: true, skipped: false,
        userCount: row.user_count, userLimit: row.user_limit,
        globalCount: row.global_count, globalLimit: row.global_limit
      };
    }
    const reason = row.reason;
    const retry = row.retry_after_sec;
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

/* 저장소 실패·시간 초과·미설정·계약 위반 응답 — JSA 3종 fail-closed 503 */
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
  const mode = modeOf();
  if (mode === 'offline_test') {
    return { enabled: false, mode: mode, ok: true, reason: 'offline_test_bypass', failClosed: false };
  }
  if (mode !== 'enforced') {
    const reason = mode === 'flag_unset' ? 'flag_not_enabled'
      : mode === 'bypass_refused' ? 'bypass_refused_in_runtime'
        : 'flag_invalid_fail_closed';
    return { enabled: false, mode: mode, ok: false, reason: reason, failClosed: true };
  }
  const cfg = loadConfig();
  if (!cfg.ok) return { enabled: true, mode: mode, ok: false, reason: cfg.reason, failClosed: true };
  return {
    enabled: true, mode: mode, ok: true, reason: '', failClosed: false,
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
  enforced: enforced,
  modeOf: modeOf,
  reserve: reserve,
  sendDenied: sendDenied,
  sendUnavailable: sendUnavailable,
  configStatus: configStatus,
  hashUser: hashUser,
  kstDay: kstDay,
  secToKstMidnight: secToKstMidnight,
  limitForRole: limitForRole,
  BOUNDS: BOUNDS,
  MAX_RESPONSE_BYTES: MAX_RESPONSE_BYTES
};
