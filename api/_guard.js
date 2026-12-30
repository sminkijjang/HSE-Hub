'use strict';
/* ============================================================================
   AI API 공통 보안 관문 — SEC-05A
   api/hse-agent.js · api/jsa-analyze.js · api/jsa-upgrade.js ·
   api/jsa-standard-analyze.js 가 함께 쓴다(경로가 아니므로 API 라우트 아님).

   이 모듈이 하는 일 (한 곳에서만)
     1) Origin / CORS — 허용 Origin 은 서버 설정의 명시 허용목록(HSE_ALLOWED_ORIGINS)·
        신뢰하는 canonical origin(HSE_CANONICAL_ORIGIN) 또는 요청 Host 와 같은 출처(same-origin)
        만 허용한다. 클라이언트가 임의로 보낼 수 있는 X-Forwarded-Host/Proto 만으로는 허용 범위를
        넓히지 않는다(X-Forwarded-Host 가 Host 와 다르면 같은 출처로 인정하지 않는다).
        허용 Origin 에만 Access-Control-Allow-Origin 을 반사하고 Vary: Origin 을 둔다.
        Origin 이 없다고 인증된 것으로 보지 않는다(Origin 은 인증 수단이 아니다).
     2) 인증 — Supabase JWT(Authorization: Bearer …)를 서버에서 직접 검증한다.
        서명(HS256=SUPABASE_JWT_SECRET, RS256/ES256=SUPABASE_JWKS) · 만료(exp) · nbf · issuer ·
        audience · sub · role claim('authenticated')을 모두 확인한다.
        앱 등급(member/admin/super_admin/pending/suspended)은 서버가 DB(member_profiles)에서
        조회해 판정한다 — 요청 헤더(x-hse-role·x-user-id·x-hse-session 등)의 값은 권한에 쓰지 않는다.
     3) 입력 검증 — Content-Type(application/json), 스키마, 텍스트/이미지 개수 상한.
        검증에 실패하면 핸들러가 외부 AI 를 호출하기 전에 여기서 끝난다.
     4) 로그 — 실패 사유 코드와 가린 IP만 남긴다. 실제 IPv4/IPv6(net.isIP)만 가리고 그 밖의 값은
        'invalid'/'unknown' 고정값으로 남긴다. 토큰·본문·사진·키 문자열은 절대 남기지 않는다.

   환경변수 (값은 코드에 두지 않는다)
     HSE_ALLOWED_ORIGINS          쉼표 구분 허용 Origin (예: https://example.com,https://www.example.com)
     HSE_CANONICAL_ORIGIN         (선택) 서버가 신뢰하는 서비스 대표 Origin(쉼표 구분 가능).
                                  요청 Host 가 프록시 뒤에서 바뀌어도 이 Origin 은 같은 출처로 인정한다.
     SUPABASE_URL                 프로젝트 URL (issuer 유도·등급 조회에 쓴다)
     SUPABASE_JWT_SECRET          Supabase JWT 서명 비밀(HS256). 대칭 서명 프로젝트
     SUPABASE_JWKS                JWKS JSON 문자열(비대칭 서명 RS256/ES256 프로젝트)
     SUPABASE_JWT_ISSUER          (선택) 예: https://<ref>.supabase.co/auth/v1 — 없으면 SUPABASE_URL 로 유도
     SUPABASE_JWT_AUDIENCE        (선택) 기본값 authenticated
     SUPABASE_JWT_CLOCK_SKEW_SEC  (선택) 시계 오차 허용 초, 기본 5
     SUPABASE_SERVICE_ROLE_KEY    등급 조회(member_profiles)용 — 서버 밖으로 나가지 않는다
     HSE_AGENT_ANON_AI            (선택) 'allow' 일 때만 익명 hse-agent AI 허용. 기본은 내장 검색만

   ※ 영속 사용자·전역 일일 한도는 api/_limit.js(SEC-05B, 기본 fail-closed)가 담당한다.
     기존 메모리 레이트리밋(api/_ratelimit.js)은 그대로 둔다.
   ========================================================================== */

const crypto = require('crypto');
const net = require('net');

const ALLOWED_ROLES = ['member', 'admin', 'super_admin'];
const KNOWN_ROLES = ['super_admin', 'admin', 'member', 'pending', 'suspended'];
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const IMAGE_MIME_RE = /^image\/(jpeg|jpg|png|webp|heic|heif)$/i;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_TOKEN_LEN = 8192;

/* 테스트에서 가짜 등급 조회기를 넣기 위한 자리(운영 요청으로는 바꿀 수 없다) */
let roleResolverOverride = null;
function _setRoleResolver(fn) { roleResolverOverride = (typeof fn === 'function') ? fn : null; }
function _resetRoleResolver() { roleResolverOverride = null; }

function envStr(name) {
  const v = process.env[name];
  return v === undefined || v === null ? '' : String(v).trim();
}

function headerOf(req, name) {
  const h = (req && req.headers) || {};
  const want = String(name).toLowerCase();
  let v;
  for (const k of Object.keys(h)) {
    if (String(k).toLowerCase() === want) { v = h[k]; break; }
  }
  if (Array.isArray(v)) return String(v[0] || '');
  return v === undefined || v === null ? '' : String(v);
}

function clientIp(req) {
  const xf = headerOf(req, 'x-forwarded-for').split(',')[0].trim();
  return xf || headerOf(req, 'x-real-ip').trim()
    || String((req && req.socket && req.socket.remoteAddress) || '') || 'unknown';
}

/* IP 마스킹 — 형식이 실제 IPv4/IPv6 인 값만 일부를 가리고, 그 밖의 문자열은 원문을 전혀 남기지 않는다.
   (x-forwarded-for 등 요청 헤더값이 IP 가 아닌 개인정보·키 유사 문자열이어도 로그에 남기지 않는다.) */
function maskIp(ip) {
  const s = ip === undefined || ip === null ? '' : String(ip);
  if (!s) return 'unknown';
  if (s.length > 64) return 'invalid';
  const kind = net.isIP(s);
  if (kind === 4) {
    const p = s.split('.');
    return p[0] + '.' + p[1] + '.x.x';
  }
  if (kind === 6) {
    /* 구역 ID(fe80::1%eth0)는 주소가 아니므로 떼어 낸다 */
    const zone = s.indexOf('%');
    const addr = zone >= 0 ? s.slice(0, zone) : s;
    if (net.isIP(addr) !== 6) return 'invalid';
    const parts = addr.split(':').filter(function (x) { return /^[0-9a-fA-F]{1,4}$/.test(x); });
    return (parts.slice(0, 2).join(':') || 'x') + ':…';
  }
  return 'invalid';
}

function logDenied(req, route, reason) {
  try {
    console.warn('[security] ai guard denied', JSON.stringify({
      at: new Date().toISOString(),
      route: String(route || ''),
      reason: String(reason || 'denied'),
      ip: maskIp(clientIp(req))
    }));
  } catch (e) { /* 로그 실패가 응답을 막지 않게 */ }
}

function send(res, status, body) {
  try { res.setHeader('Cache-Control', 'no-store'); } catch (e) { /* ignore */ }
  res.status(status).json(body);
  return { ok: false, status: status };
}

/* ------------------------------ 1. Origin / CORS ------------------------------ */
function normalizeOrigin(raw) {
  const s = String(raw || '').trim();
  if (!s || s === 'null' || s.length > 256) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    if (u.username || u.password) return '';
    return u.origin;
  } catch (e) { return ''; }
}

function originListFromEnv(name) {
  const out = [];
  envStr(name).split(',').forEach(function (part) {
    const o = normalizeOrigin(part);
    if (o && out.indexOf(o) < 0) out.push(o);
  });
  return out;
}

function allowedOrigins() { return originListFromEnv('HSE_ALLOWED_ORIGINS'); }
/* 서버 설정이 신뢰하는 대표 Origin — 요청 Host 헤더가 프록시 뒤에서 달라도 이 Origin 은 통과시킨다. */
function canonicalOrigins() { return originListFromEnv('HSE_CANONICAL_ORIGIN'); }

/* 요청과 같은 출처 — 신뢰할 수 있는 Host 헤더만 기준으로 삼는다.
   X-Forwarded-Host 는 클라이언트가 위조해 보낼 수 있으므로 Host 와 같을 때만 인정하고,
   Host 와 다른 값이면 그 값으로 같은 출처를 만들지 않는다(허용 범위 확장 금지). */
function requestSameOrigin(req) {
  const host = headerOf(req, 'host').trim();
  if (!host || host.length > 256 || /[\s/\\]/.test(host)) return '';
  const xfHost = (headerOf(req, 'x-forwarded-host').split(',')[0] || '').trim();
  if (xfHost) {
    const hostKey = normalizeOrigin('https://' + host);
    const xfKey = normalizeOrigin('https://' + xfHost);
    if (!hostKey || !xfKey || hostKey !== xfKey) return '';
  }
  const proto = (headerOf(req, 'x-forwarded-proto').split(',')[0] || 'https').trim().toLowerCase();
  if (proto !== 'https' && proto !== 'http') return '';
  return normalizeOrigin(proto + '://' + host);
}

/* Origin 판정
   - Origin 없음: CORS 요청이 아니다(같은 출처 GET·서버 간 호출). 인증으로 간주하지 않는다.
   - 명시 허용 목록(HSE_ALLOWED_ORIGINS)에 있음: 반사 대상(reflect).
   - 서버 설정 canonical origin(HSE_CANONICAL_ORIGIN)에 있음: 통과(같은 출처, CORS 헤더 불필요).
   - 요청 Host 와 같은 출처(X-Forwarded-Host 위조 불가): 통과.
   - 그 밖: 거부(403). */
function evaluateOrigin(req) {
  const raw = headerOf(req, 'origin').trim();
  if (!raw) return { ok: true, hasOrigin: false, reflect: '', sameOrigin: false };
  const origin = normalizeOrigin(raw);
  if (!origin) return { ok: false, hasOrigin: true, reason: 'invalid_origin' };
  if (allowedOrigins().indexOf(origin) >= 0) {
    return { ok: true, hasOrigin: true, origin: origin, reflect: origin, sameOrigin: false };
  }
  if (canonicalOrigins().indexOf(origin) >= 0) {
    return { ok: true, hasOrigin: true, origin: origin, reflect: '', sameOrigin: true };
  }
  const selfOrigin = requestSameOrigin(req);
  if (selfOrigin && origin === selfOrigin) {
    return { ok: true, hasOrigin: true, origin: origin, reflect: '', sameOrigin: true };
  }
  return { ok: false, hasOrigin: true, origin: origin, reason: 'origin_not_allowed' };
}

function appendVary(res, key) {
  try {
    const cur = (typeof res.getHeader === 'function') ? String(res.getHeader('Vary') || '') : '';
    const parts = cur.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!parts.some(function (p) { return p.toLowerCase() === key.toLowerCase(); })) parts.push(key);
    res.setHeader('Vary', parts.join(', '));
  } catch (e) { /* ignore */ }
}

function setCorsHeaders(res, origin, methods) {
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', (methods || ['POST']).concat('OPTIONS').join(', '));
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '600');
}

function isJsonContentType(req) {
  const ct = headerOf(req, 'content-type').toLowerCase();
  if (!ct) return false;
  const media = ct.split(';')[0].trim();
  return media === 'application/json';
}

/* 관문 입구: Origin → OPTIONS(preflight) → 메서드 → Content-Type.
   인증·레이트리밋·본문 읽기보다 먼저 실행한다. 응답을 보냈으면 ok:false. */
function enter(req, res, opts) {
  const o = opts || {};
  const route = o.route || 'ai';
  const methods = (o.methods || ['POST']).map(function (m) { return String(m).toUpperCase(); });
  const method = String((req && req.method) || '').toUpperCase();

  const ev = evaluateOrigin(req);
  /* Origin 별로 응답이 달라질 수 있으므로 항상 Vary: Origin 을 둔다 */
  appendVary(res, 'Origin');
  if (!ev.ok) {
    logDenied(req, route, ev.reason);
    return send(res, 403, {
      ok: false, error: 'origin_not_allowed',
      message: '허용되지 않은 출처의 요청입니다.'
    });
  }
  if (ev.reflect) setCorsHeaders(res, ev.reflect, methods);

  if (method === 'OPTIONS') {
    res.status(204).end();
    return { ok: false, preflight: true };
  }
  if (methods.indexOf(method) < 0) {
    try { res.setHeader('Allow', methods.concat('OPTIONS').join(', ')); } catch (e) { /* ignore */ }
    return send(res, 405, {
      ok: false, error: 'method_not_allowed',
      message: o.methodMessage || 'POST 로 호출하세요.'
    });
  }
  if ((method === 'POST' || method === 'PUT' || method === 'PATCH') && !isJsonContentType(req)) {
    logDenied(req, route, 'unsupported_media_type');
    return send(res, 415, {
      ok: false, error: 'unsupported_media_type',
      message: 'Content-Type 은 application/json 이어야 합니다.'
    });
  }
  return { ok: true, origin: ev };
}

/* ------------------------------ 2. Supabase JWT ------------------------------ */
function b64urlDecode(part) {
  if (typeof part !== 'string' || !/^[A-Za-z0-9_-]*$/.test(part)) return null;
  try { return Buffer.from(part, 'base64url'); } catch (e) { return null; }
}

function parseJsonPart(part) {
  const buf = b64urlDecode(part);
  if (!buf || !buf.length) return null;
  try {
    const v = JSON.parse(buf.toString('utf8'));
    return (v && typeof v === 'object' && !Array.isArray(v)) ? v : null;
  } catch (e) { return null; }
}

function jwtConfig() {
  const secret = envStr('SUPABASE_JWT_SECRET');
  const jwksRaw = envStr('SUPABASE_JWKS');
  let jwks = null;
  if (jwksRaw) {
    try {
      const parsed = JSON.parse(jwksRaw);
      const keys = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.keys) ? parsed.keys : null);
      if (keys) jwks = keys.filter(function (k) { return k && typeof k === 'object'; });
    } catch (e) { jwks = null; }
  }
  const url = envStr('SUPABASE_URL').replace(/\/+$/, '');
  const issuer = envStr('SUPABASE_JWT_ISSUER') || (url ? url + '/auth/v1' : '');
  const audience = envStr('SUPABASE_JWT_AUDIENCE') || 'authenticated';
  const skewRaw = Number(envStr('SUPABASE_JWT_CLOCK_SKEW_SEC'));
  const skew = Number.isFinite(skewRaw) && skewRaw >= 0 ? Math.min(300, Math.floor(skewRaw)) : 5;
  return { secret: secret, jwks: jwks, issuer: issuer, audience: audience, skew: skew };
}

function verifySignature(alg, signingInput, signature, cfg, kid) {
  if (alg === 'HS256') {
    if (!cfg.secret) return { ok: false, unavailable: true };
    const expected = crypto.createHmac('sha256', cfg.secret).update(signingInput).digest();
    if (!signature || signature.length !== expected.length) return { ok: false };
    if (!crypto.timingSafeEqual(signature, expected)) return { ok: false };
    return { ok: true };
  }
  if (alg === 'RS256' || alg === 'ES256') {
    if (!cfg.jwks || !cfg.jwks.length) return { ok: false, unavailable: true };
    let candidates = cfg.jwks;
    if (kid) candidates = cfg.jwks.filter(function (k) { return String(k.kid || '') === String(kid); });
    for (let i = 0; i < candidates.length; i++) {
      const jwk = candidates[i];
      const kty = jwk.kty;
      if (alg === 'RS256' && kty !== 'RSA') continue;
      if (alg === 'ES256' && kty !== 'EC') continue;
      try {
        const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
        const opts = alg === 'ES256' ? { key: key, dsaEncoding: 'ieee-p1363' } : key;
        if (crypto.verify('sha256', Buffer.from(signingInput), opts, signature)) return { ok: true };
      } catch (e) { /* 다음 키 시도 */ }
    }
    return { ok: false };
  }
  return { ok: false };
}

/* JWT 하나를 검증한다. 성공하면 { ok:true, claims:{ sub, role, exp, iss, aud } }.
   실패 코드: invalid_token(401) · auth_unavailable(503, 서버 검증 설정 없음) */
function verifyJwt(token) {
  if (typeof token !== 'string' || !token || token.length > MAX_TOKEN_LEN) return { ok: false, code: 'invalid_token' };
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, code: 'invalid_token' };
  const header = parseJsonPart(parts[0]);
  const claims = parseJsonPart(parts[1]);
  const sigBuf = b64urlDecode(parts[2]);
  if (!header || !claims || !sigBuf || !sigBuf.length) return { ok: false, code: 'invalid_token' };

  const alg = String(header.alg || '');
  if (alg !== 'HS256' && alg !== 'RS256' && alg !== 'ES256') return { ok: false, code: 'invalid_token' };

  const cfg = jwtConfig();
  if (!cfg.secret && !cfg.jwks) return { ok: false, code: 'auth_unavailable' };
  if (!cfg.issuer) return { ok: false, code: 'auth_unavailable' };

  const sig = verifySignature(alg, parts[0] + '.' + parts[1], sigBuf, cfg, header.kid);
  if (!sig.ok) return { ok: false, code: sig.unavailable ? 'auth_unavailable' : 'invalid_token' };

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp)) return { ok: false, code: 'invalid_token' };
  if (nowSec >= claims.exp + cfg.skew) return { ok: false, code: 'invalid_token' };
  if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || !Number.isFinite(claims.nbf) || nowSec + cfg.skew < claims.nbf)) {
    return { ok: false, code: 'invalid_token' };
  }
  if (claims.iat !== undefined && (typeof claims.iat !== 'number' || !Number.isFinite(claims.iat) || claims.iat > nowSec + cfg.skew)) {
    return { ok: false, code: 'invalid_token' };
  }
  if (String(claims.iss || '') !== cfg.issuer) return { ok: false, code: 'invalid_token' };

  const aud = claims.aud;
  const audOk = (typeof aud === 'string' && aud === cfg.audience)
    || (Array.isArray(aud) && aud.indexOf(cfg.audience) >= 0);
  if (!audOk) return { ok: false, code: 'invalid_token' };

  if (typeof claims.sub !== 'string' || !UUID_RE.test(claims.sub)) return { ok: false, code: 'invalid_token' };
  /* Supabase DB 역할 — 토큰이 실제 로그인 사용자(authenticated)인지 확인한다. anon/service_role 토큰 거부 */
  if (String(claims.role || '') !== 'authenticated') return { ok: false, code: 'invalid_token' };

  return {
    ok: true,
    claims: {
      sub: claims.sub,
      role: 'authenticated',
      aud: cfg.audience,
      iss: cfg.issuer,
      exp: claims.exp,
      sessionId: typeof claims.session_id==='string'&&UUID_RE.test(claims.session_id)?claims.session_id:'',
      email: typeof claims.email === 'string' ? claims.email : ''
    }
  };
}

/* 앱 등급 — 서버가 신뢰하는 출처(member_profiles)에서 조회한다.
   반환: { ok:true, role } | { ok:false, unavailable:true }(fail-closed) */
async function resolveRole(claims) {
  if (roleResolverOverride) {
    try {
      const r = await roleResolverOverride({ sub: claims.sub, role: claims.role });
      if (r && typeof r === 'object') {
        if (r.unavailable) return { ok: false, unavailable: true };
        return { ok: true, role: String(r.role || '').trim() };
      }
      return { ok: true, role: String(r || '').trim() };
    } catch (e) {
      return { ok: false, unavailable: true };
    }
  }
  const base = envStr('SUPABASE_URL').replace(/\/+$/, '');
  const serviceKey = envStr('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !serviceKey) return { ok: false, unavailable: true };
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, 4000);
  try {
    const url = base + '/rest/v1/member_profiles?user_id=eq.' + encodeURIComponent(claims.sub) + '&select=role&limit=1';
    const res = await fetch(url, {
      method: 'GET',
      headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, Accept: 'application/json' },
      signal: ctl.signal
    });
    if (!res || !res.ok) return { ok: false, unavailable: true };
    const rows = await res.json().catch(function () { return null; });
    const role = (Array.isArray(rows) && rows[0]) ? String(rows[0].role || '').trim() : '';
    return { ok: true, role: role };
  } catch (e) {
    return { ok: false, unavailable: true };
  } finally {
    clearTimeout(timer);
  }
}

function bearerToken(req) {
  const raw = headerOf(req, 'authorization').trim();
  if (!raw) return { present: false, token: '' };
  /* Authorization 헤더만 받는다 — 쿼리 문자열(?access_token=)은 로그에 남으므로 인정하지 않는다. */
  const m = /^Bearer\s+(\S+)$/i.exec(raw);
  if (!m) return { present: true, token: '', malformed: true };
  return { present: true, token: m[1] };
}

/* 인증/인가 판정. 정책:
     policy:'required' — 유효한 JWT + 허용 등급이 아니면 401/403/503
     policy:'optional' — 토큰이 없으면 익명(authenticated:false)으로 통과.
                         토큰이 있는데 틀리면 401(익명으로 내려가지 않는다). */
async function authorize(req, res, opts) {
  const o = opts || {};
  const route = o.route || 'ai';
  const policy = o.policy || 'required';
  const roles = Array.isArray(o.roles) ? o.roles : ALLOWED_ROLES;

  const b = bearerToken(req);
  if (!b.present) {
    if (policy === 'required') {
      logDenied(req, route, 'auth_required');
      return send(res, 401, {
        ok: false, error: 'auth_required',
        message: '로그인이 필요합니다. 로그인 후 다시 시도해 주세요.'
      });
    }
    return { ok: true, auth: { authenticated: false, sub: '', role: '', roleAllowed: false } };
  }
  if (b.malformed || !b.token) {
    logDenied(req, route, 'invalid_token');
    return send(res, 401, {
      ok: false, error: 'invalid_token',
      message: '로그인 세션이 올바르지 않습니다. 다시 로그인해 주세요.'
    });
  }

  const v = verifyJwt(b.token);
  if (!v.ok) {
    if (v.code === 'auth_unavailable') {
      logDenied(req, route, 'auth_unavailable');
      return send(res, 503, {
        ok: false, error: 'auth_unavailable',
        message: '로그인 확인 설정이 완료되지 않았습니다. 관리자에게 문의해 주세요.'
      });
    }
    logDenied(req, route, 'invalid_token');
    return send(res, 401, {
      ok: false, error: 'invalid_token',
      message: '로그인이 필요하거나 세션이 만료되었습니다. 다시 로그인해 주세요.'
    });
  }

  const rr = await resolveRole(v.claims);
  if (!rr.ok) {
    logDenied(req, route, 'role_unavailable');
    if (policy === 'required') {
      return send(res, 503, {
        ok: false, error: 'auth_unavailable',
        message: '회원 등급을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'
      });
    }
    /* 선택 정책에서는 통과시키되 AI 권한은 주지 않는다(fail-closed) */
    return { ok: true, auth: { authenticated: true, sub: v.claims.sub, sessionId:v.claims.sessionId, authExpiresAt:v.claims.exp*1000, role: '', roleAllowed: false } };
  }
  const role = rr.role;
  if (KNOWN_ROLES.indexOf(role) < 0) {
    /* 등급 행이 없거나 알 수 없는 값 — 권한 없음 */
    if (policy === 'required') {
      logDenied(req, route, 'forbidden_role');
      return send(res, 403, {
        ok: false, error: 'forbidden_role',
        message: '이 기능을 사용할 수 있는 회원 등급이 아닙니다.'
      });
    }
    return { ok: true, auth: { authenticated: true, sub: v.claims.sub, sessionId:v.claims.sessionId, authExpiresAt:v.claims.exp*1000, role: role, roleAllowed: false } };
  }
  const roleAllowed = roles.indexOf(role) >= 0;
  if (!roleAllowed && policy === 'required') {
    logDenied(req, route, 'forbidden_role');
    return send(res, 403, {
      ok: false, error: 'forbidden_role',
      message: role === 'suspended'
        ? '이용이 정지된 계정입니다.'
        : (role === 'pending' ? '회원 승인을 기다리는 계정입니다.' : '이 기능을 사용할 수 있는 회원 등급이 아닙니다.')
    });
  }
  return { ok: true, auth: { authenticated: true, sub: v.claims.sub, sessionId:v.claims.sessionId, authExpiresAt:v.claims.exp*1000, role: role, roleAllowed: roleAllowed } };
}

/* hse-agent 익명 AI 허용 스위치 — 사용자(책임자) 결정 전 기본은 '내장 검색만'.
   'allow' 를 명시한 경우에만 예전처럼 익명 서버 AI 를 허용한다. */
function anonAiAllowed() {
  return envStr('HSE_AGENT_ANON_AI') === 'allow';
}

/* ------------------------------ 3. 입력 검증 ------------------------------ */
function bad(error, message) { return { ok: false, status: 400, error: error, message: message }; }
function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

function validateUserKey(body) {
  if (body.userKey === undefined || body.userKey === null) return null;
  const uk = body.userKey;
  if (!isPlainObject(uk)) return bad('invalid_user_key', 'userKey 형식이 올바르지 않습니다.');
  const provider = String(uk.provider || '').trim().toLowerCase();
  if (['gemini', 'openai', 'groq', 'openrouter'].indexOf(provider) < 0) {
    return bad('invalid_user_key', 'userKey.provider 는 gemini·openai·groq·openrouter 중 하나여야 합니다.');
  }
  if (typeof uk.apiKey !== 'string' || uk.apiKey.length < 8 || uk.apiKey.length > 512 || /\s/.test(uk.apiKey)) {
    return bad('invalid_user_key', 'userKey.apiKey 형식이 올바르지 않습니다.');
  }
  if (uk.fallbackToServer !== undefined && typeof uk.fallbackToServer !== 'boolean') {
    return bad('invalid_user_key', 'userKey.fallbackToServer 는 true/false 여야 합니다.');
  }
  if (body.fallbackToServer !== undefined && typeof body.fallbackToServer !== 'boolean') {
    return bad('invalid_schema', 'fallbackToServer 는 true/false 여야 합니다.');
  }
  if (body.fallbackToServer !== undefined && uk.fallbackToServer !== undefined && body.fallbackToServer !== uk.fallbackToServer) return bad('conflicting_fallback', 'AI 자동 전환 동의가 일치하지 않습니다.');
  return null;
}

function validateMeta(raw, label) {
  if (raw === undefined || raw === null) return null;
  if (!isPlainObject(raw)) return bad('invalid_schema', label + ' 는 객체여야 합니다.');
  let total = 0;
  const keys = Object.keys(raw);
  if (keys.length > 40) return bad('invalid_schema', label + ' 항목이 너무 많습니다.');
  for (let i = 0; i < keys.length; i++) {
    const v = raw[keys[i]];
    if (typeof v === 'string') {
      if (v.length > 2000) return bad('invalid_schema', label + '.' + keys[i] + ' 값이 너무 깁니다.');
      total += v.length;
    } else if (v === null || typeof v === 'number' || typeof v === 'boolean') {
      /* 허용 */
    } else if (Array.isArray(v) && v.length <= 30 && v.every(function (x) { return typeof x === 'string' && x.length <= 200; })) {
      total += v.join('').length;
    } else {
      return bad('invalid_schema', label + '.' + keys[i] + ' 형식이 올바르지 않습니다.');
    }
  }
  if (total > 8000) return bad('invalid_schema', label + ' 내용이 너무 많습니다.');
  return null;
}

function validateRedaction(raw) {
  if (raw === undefined || raw === null) return null;
  if (!isPlainObject(raw)) return bad('invalid_schema', 'redaction 은 객체여야 합니다.');
  try {
    if (JSON.stringify(raw).length > 8000) return bad('invalid_schema', 'redaction 내용이 너무 많습니다.');
  } catch (e) { return bad('invalid_schema', 'redaction 형식이 올바르지 않습니다.'); }
  return null;
}

function validateImage(entry, label, maxB64) {
  if (!isPlainObject(entry)) return label + ' 형식이 올바르지 않습니다.';
  if (typeof entry.data !== 'string' || !entry.data.length) return label + ' 데이터가 비어 있습니다.';
  if (entry.data.length > maxB64) return label + ' 크기가 상한을 넘습니다.';
  if (entry.data.length % 4 !== 0 || !BASE64_RE.test(entry.data)) return label + ' 데이터가 base64 형식이 아닙니다.';
  const mime = String(entry.mimeType || 'image/jpeg');
  if (!IMAGE_MIME_RE.test(mime)) return label + ' 파일 형식(image/jpeg·png·webp·heic)만 허용합니다.';
  if (entry.name !== undefined && (typeof entry.name !== 'string' || entry.name.length > 200)) return label + ' 이름이 너무 깁니다.';
  if (entry.page !== undefined && (typeof entry.page !== 'number' || !Number.isFinite(entry.page) || entry.page < 0 || entry.page > 1000)) {
    return label + ' page 값이 올바르지 않습니다.';
  }
  return '';
}

function validateHseAgent(body) {
  if (!isPlainObject(body)) return bad('invalid_body', '요청 본문은 JSON 객체여야 합니다.');
  const rawQ = body.question !== undefined ? body.question : body.q;
  if (typeof rawQ !== 'string') return bad('invalid_schema', '질문(question)은 문자열이어야 합니다.');
  const q = rawQ.trim();
  if (!q) return bad('missing_question', '질문(question)을 입력해 주세요.');
  if (q.length > 300) return bad('question_too_long', '질문은 300자 이내로 입력해 주세요.');
  if (body.history !== undefined && body.history !== null && Array.isArray(body.history)) {
    /* 배열이 아닌 history 는 기존 계약대로 normalizeHistory 가 무시한다 */
    if (body.history.length > 50) return bad('too_many_history', '대화 기록(history)은 최대 50개까지 보낼 수 있습니다.');
    for (let i = 0; i < body.history.length; i++) {
      const h = body.history[i];
      if (h === null || h === undefined) continue;
      if (typeof h === 'string') {
        if (h.length > 20000) return bad('invalid_schema', 'history 항목이 너무 깁니다.');
        continue;
      }
      if (!isPlainObject(h)) return bad('invalid_schema', 'history 항목 형식이 올바르지 않습니다.');
      const t = h.text !== undefined ? h.text : (h.content !== undefined ? h.content : h.markdown);
      if (t !== undefined && typeof t !== 'string') return bad('invalid_schema', 'history 항목 형식이 올바르지 않습니다.');
      if (typeof t === 'string' && t.length > 20000) return bad('invalid_schema', 'history 항목이 너무 깁니다.');
      if (h.role !== undefined && typeof h.role !== 'string') return bad('invalid_schema', 'history.role 은 문자열이어야 합니다.');
    }
  }
  return validateUserKey(body) || { ok: true };
}

const MAX_FRAME_TIMESTAMPS = 20;
const MAX_ANALYZE_MEDIA_B64 = 3200000;
/* 영상 프레임 시각(초) — 계약은 '숫자 초'(0 이상 86400 이하).
   기존 화면 표시·저장용 문자열('00분03초' · '00:03' · '1:02:03')은 아래 명시 형식만 초로 정규화해 받는다.
   그 밖의 문자열·범위 밖 값은 null(거부). */
function frameTimestampSeconds(v) {
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 0 || v > 86400) return null;
    return Math.round(v * 1000) / 1000;
  }
  if (typeof v !== 'string' || !v || v.length > 24) return null;
  let m = /^(\d{2,5})분(\d{2})초$/.exec(v);
  if (m) {
    const min = Number(m[1]), sec = Number(m[2]);
    if (!Number.isFinite(min) || sec > 59) return null;
    const t = min * 60 + sec;
    return t <= 86400 ? t : null;
  }
  m = /^(\d{2}):(\d{2})$/.exec(v);
  if (m) {
    const min = Number(m[1]), sec = Number(m[2]);
    if (min > 59 || sec > 59) return null;
    return min * 60 + sec;
  }
  m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(v);
  if (m) {
    const h = Number(m[1]), min = Number(m[2]), sec = Number(m[3]);
    if (min > 59 || sec > 59) return null;
    const t = h * 3600 + min * 60 + sec;
    return t <= 86400 ? t : null;
  }
  return null;
}

function validateJsaAnalyze(body) {
  if (!isPlainObject(body)) return bad('invalid_body', '요청 본문은 JSON 객체여야 합니다.');
  const mode = (body.mode === undefined || body.mode === null) ? '' : body.mode;
  if (mode !== '' && mode !== 'split') return bad('invalid_mode', 'mode 는 split 만 허용합니다.');

  if (body.detailLevel !== undefined && body.detailLevel !== 'simple' && body.detailLevel !== 'detailed') {
    return bad('invalid_detail_level', 'detailLevel 은 simple 또는 detailed 여야 합니다.');
  }
  if (body.sourceType !== undefined && body.sourceType !== null && body.sourceType !== '' && body.sourceType !== 'photo' && body.sourceType !== 'video') {
    return bad('invalid_source_type', 'sourceType 은 photo 또는 video 여야 합니다.');
  }
  const metaErr = validateMeta(body.meta, 'meta');
  if (metaErr) return metaErr;
  const redErr = validateRedaction(body.redaction);
  if (redErr) return redErr;

  if (mode === 'split') {
    const rawText = body.sourceText !== undefined ? body.sourceText : body.text;
    if (typeof rawText !== 'string') return bad('invalid_schema', 'sourceText 는 문자열이어야 합니다.');
    const t = rawText.replace(/\r/g, '').trim();
    if (!t) return bad('missing_source', '작업 목록이 담긴 문서 내용이 비어 있습니다.');
    if (t.length > 120000) return bad('text_too_long', '작업 목록 문서는 120,000자 이내로 보내 주세요.');
    if (body.photos !== undefined && (!Array.isArray(body.photos) || body.photos.length > 0)) {
      return bad('invalid_schema', 'split 요청에는 photos 를 보낼 수 없습니다.');
    }
    return validateUserKey(body) || { ok: true };
  }

  const isVideo = String(body.sourceType || '').trim().toLowerCase() === 'video';
  const maxPhotos = 20;
  if (body.photos !== undefined && !Array.isArray(body.photos)) return bad('invalid_schema', 'photos 는 배열이어야 합니다.');
  const photos = Array.isArray(body.photos) ? body.photos : [];
  if (photos.length > maxPhotos) {
    return bad('too_many_photos', (isVideo ? '영상 프레임은 최대 ' + maxPhotos + '장' : '사진은 최대 ' + maxPhotos + '장') + '까지 분석합니다.');
  }
  /* frameTimestamps — 영상(sourceType:'video') 요청에만, 프레임 수와 같은 개수(최대 8)로.
     시각이 하나라도 없는 프레임이 있으면 클라이언트가 이 필드를 생략한다(영상 분석은 계속 가능). */
  if (body.frameTimestamps !== undefined) {
    if (!isVideo) return bad('invalid_schema', 'frameTimestamps 는 sourceType=video 요청에만 보낼 수 있습니다.');
    const ts = body.frameTimestamps;
    if (!Array.isArray(ts)) return bad('invalid_schema', 'frameTimestamps 형식이 올바르지 않습니다.');
    if (ts.length > MAX_FRAME_TIMESTAMPS) return bad('invalid_schema', 'frameTimestamps 는 최대 20개까지 보낼 수 있습니다.');
    if (ts.length !== photos.length) return bad('invalid_schema', 'frameTimestamps 개수가 영상 프레임 수와 다릅니다.');
    for (let i = 0; i < ts.length; i++) {
      if (frameTimestampSeconds(ts[i]) === null) return bad('invalid_schema', 'frameTimestamps 형식이 올바르지 않습니다.');
    }
  }
  if (photos.length) {
    const aggregate = photos.reduce((n,p) => n + (p && typeof p.data === 'string' ? p.data.length : 0),0);
    if (aggregate > MAX_ANALYZE_MEDIA_B64) return bad('media_too_large','사진·프레임 합계가 분석 한도를 넘습니다. 자료를 나눠 주세요(자동 생략 없음).');
    for (let i = 0; i < photos.length; i++) {
      const e = validateImage(photos[i], 'photos[' + i + ']', 2400000);
      if (e) return bad('invalid_image', e);
    }
  }
  if (body.eval !== undefined && body.eval !== null) {
    if (!isPlainObject(body.eval)) return bad('invalid_schema', 'eval 은 객체여야 합니다.');
    try {
      if (JSON.stringify(body.eval).length > 8000) return bad('invalid_schema', 'eval 내용이 너무 많습니다.');
    } catch (err) { return bad('invalid_schema', 'eval 형식이 올바르지 않습니다.'); }
  }
  return validateUserKey(body) || { ok: true };
}

function validateJsaUpgrade(body) {
  if (!isPlainObject(body)) return bad('invalid_body', '요청 본문은 JSON 객체여야 합니다.');
  if (body.detailLevel !== undefined && body.detailLevel !== 'simple' && body.detailLevel !== 'detailed') {
    return bad('invalid_detail_level', 'detailLevel 은 simple 또는 detailed 여야 합니다.');
  }
  if (body.text !== undefined && typeof body.text !== 'string') return bad('invalid_schema', 'text 는 문자열이어야 합니다.');
  const text = String(body.text || '').replace(/\r/g, '').trim();
  if (text.length > 80000) return bad('text_too_long', '기존 JSA 문서 원문은 80,000자 이내로 보내 주세요.');

  if (body.docImages !== undefined && !Array.isArray(body.docImages)) return bad('invalid_schema', 'docImages 는 배열이어야 합니다.');
  const docImages = Array.isArray(body.docImages) ? body.docImages : [];
  if (docImages.length > 5) return bad('too_many_doc_images', '기존 문서 이미지는 최대 5장까지 분석합니다.');
  for (let i = 0; i < docImages.length; i++) {
    const e = validateImage(docImages[i], 'docImages[' + i + ']', 2400000);
    if (e) return bad('invalid_image', e);
  }
  if (body.photos !== undefined && !Array.isArray(body.photos)) return bad('invalid_schema', 'photos 는 배열이어야 합니다.');
  const photos = Array.isArray(body.photos) ? body.photos : [];
  if (photos.length > 3) return bad('too_many_photos', '현장 사진은 최대 3장까지 분석합니다.');
  for (let i = 0; i < photos.length; i++) {
    const e = validateImage(photos[i], 'photos[' + i + ']', 2400000);
    if (e) return bad('invalid_image', e);
  }
  const metaErr = validateMeta(body.meta, 'meta');
  if (metaErr) return metaErr;
  const redErr = validateRedaction(body.redaction);
  if (redErr) return redErr;

  if (text.length < 40 && !docImages.length) {
    return bad('missing_text', '기존 JSA 문서를 읽을 내용이 없습니다. 문서 파일·사진(JPG·PNG·스캔 PDF)을 ①에 올리거나 원문을 붙여넣어 주세요. (원문 40자 이상 또는 사진 1장)');
  }
  /* Q34-03 — 업그레이드 경로도 평가 기준(eval)을 받는다 */
  if (body.eval !== undefined && body.eval !== null) {
    if (!isPlainObject(body.eval)) return bad('invalid_schema', 'eval 은 객체여야 합니다.');
    try {
      if (JSON.stringify(body.eval).length > 8000) return bad('invalid_schema', 'eval 내용이 너무 많습니다.');
    } catch (err) { return bad('invalid_schema', 'eval 형식이 올바르지 않습니다.'); }
  }
  /* 2026-12-29 릴리 R3 P0 — 원본 항목 provenance 대조용 sourceItems(서버 대조 전용·AI 미전송) */
  if (body.sourceItems !== undefined && body.sourceItems !== null) {
    if (!Array.isArray(body.sourceItems)) return bad('invalid_schema', 'sourceItems 는 배열이어야 합니다.');
    if (body.sourceItems.length > 200) return bad('too_many_source_items', '원본 항목은 최대 200개까지 대조합니다.');
    try {
      if (JSON.stringify(body.sourceItems).length > 60000) return bad('invalid_schema', 'sourceItems 내용이 너무 많습니다.');
    } catch (err) { return bad('invalid_schema', 'sourceItems 형식이 올바르지 않습니다.'); }
    for (let i = 0; i < body.sourceItems.length; i++) {
      if (!isPlainObject(body.sourceItems[i])) return bad('invalid_schema', 'sourceItems[' + i + '] 형식이 올바르지 않습니다.');
    }
  }
  /* [2026-12-29 릴리 R5 P0] 업그레이드 원본 목록이 200개를 넘어 잘렸다는 클라이언트 신고값(불리언만) */
  if (body.sourceItemsTruncated !== undefined && body.sourceItemsTruncated !== null && typeof body.sourceItemsTruncated !== 'boolean') {
    return bad('invalid_schema', 'sourceItemsTruncated 는 불리언이어야 합니다.');
  }
  if (body.sourceItemsTotal !== undefined && body.sourceItemsTotal !== null &&
      (typeof body.sourceItemsTotal !== 'number' || !isFinite(body.sourceItemsTotal) || body.sourceItemsTotal < 0 || body.sourceItemsTotal > 100000)) {
    return bad('invalid_schema', 'sourceItemsTotal 형식이 올바르지 않습니다.');
  }
  return validateUserKey(body) || { ok: true };
}

function validateJsaStandard(body) {
  if (!isPlainObject(body)) return bad('invalid_body', '요청 본문은 JSON 객체여야 합니다.');
  if (body.text !== undefined && typeof body.text !== 'string') return bad('invalid_schema', 'text 는 문자열이어야 합니다.');
  const text = String(body.text || '');
  if (text.length > 30000) return bad('text_too_long', '문서 본문은 30,000자 이내로 보내 주세요.');
  if (body.images !== undefined && !Array.isArray(body.images)) return bad('invalid_schema', 'images 는 배열이어야 합니다.');
  const images = Array.isArray(body.images) ? body.images : [];
  if (images.length > 2) return bad('too_many_images', '스캔 문서 이미지는 최대 2장까지 분석합니다.');
  for (let i = 0; i < images.length; i++) {
    const e = validateImage(images[i], 'images[' + i + ']', 1200000);
    if (e) return bad('invalid_image', e);
  }
  if (text.replace(/\s/g, '').length < 40 && !images.length) {
    return bad('missing_text', '문서에서 읽은 글자가 너무 적습니다. 다른 형식(PDF·Word·Excel)으로 올리거나 본문을 붙여넣어 주세요.');
  }
  return validateUserKey(body) || { ok: true };
}

const VALIDATORS = {
  'hse-agent': validateHseAgent,
  'jsa-analyze': validateJsaAnalyze,
  'jsa-upgrade': validateJsaUpgrade,
  'jsa-standard-analyze': validateJsaStandard
};

function validate(route, body) {
  const fn = VALIDATORS[route];
  if (!fn) return { ok: true };
  return fn(body);
}

module.exports = {
  /* 관문 */
  enter: enter,
  authorize: authorize,
  validate: validate,
  anonAiAllowed: anonAiAllowed,
  evaluateOrigin: evaluateOrigin,
  normalizeOrigin: normalizeOrigin,
  allowedOrigins: allowedOrigins,
  canonicalOrigins: canonicalOrigins,
  maskIp: maskIp,
  frameTimestampSeconds: frameTimestampSeconds,
  verifyJwt: verifyJwt,
  isJsonContentType: isJsonContentType,
  /* 테스트 전용 훅 */
  _setRoleResolver: _setRoleResolver,
  _resetRoleResolver: _resetRoleResolver,
  /* 상수 */
  ALLOWED_ROLES: ALLOWED_ROLES,
  KNOWN_ROLES: KNOWN_ROLES
};
