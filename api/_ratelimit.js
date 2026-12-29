'use strict';
/* ============================================================================
   공통 요청 가드 — 레이트리밋 · 전역 일일 상한 · 본문 크기 · 관리자 인증
   api/*.js 가 require('./_ratelimit') 로 함께 쓴다(경로가 아니므로 API 라우트 아님).

   · IP(그리고 x-hse-session 헤더가 있으면 세션) 기준 분당·일일 한도 → 429 + Retry-After
   · 전역 일일 호출 상한(AI_GLOBAL_DAILY_CAP, 기본 3000) → 503 (서킷 브레이커)
   · 엔드포인트별 최대 본문 바이트(MAX_BODY) → 413
   · 관리자 키(AI_HEALTH_KEY) 헤더 인증 — 값은 로그·응답에 남기지 않는다

   ※ 한계: Vercel 서버리스는 인스턴스마다 메모리가 따로다. 이 카운터는 한 인스턴스가
     살아 있는 동안만 정확하고, 콜드스타트·멀티 인스턴스에서는 인스턴스 수만큼
     한도가 느슨해진다. 1차 방어선이며, 로그인 사용자별 역할 한도·전역 일일 한도의
     공유 영속 카운터는 api/_limit.js(SEC-05B, 기본 fail-closed)가 담당한다.
     여기서 로그에 남기는 IP 는 모두 api/_guard.js 와 같은 엄격 마스킹(maskIp)을 쓴다.
   ========================================================================== */

const crypto = require('crypto');
const G = require('./_guard');

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

/* 엔드포인트별 한도
   perMin/perDay: IP 1개 기준. maxBody: 요청 본문 최대 바이트(0 = 본문 없음) */
const RULES = {
  'hse-agent':   { perMin: 20,  perDay: 300,   maxBody: 64 * 1024 },        /* 질문 300자 + 대화 8턴(history) + userKey */
  'jsa-analyze': { perMin: 8,   perDay: 100,   maxBody: 6 * 1024 * 1024 },  /* 사진 5장(장당 ~300KB) + 여유 */
  'jsa-upgrade': { perMin: 8,   perDay: 100,   maxBody: 9 * 1024 * 1024 },  /* 문서 5장 + 현장 3장 */
  'edu-tts':     { perMin: 120, perDay: 3000,  maxBody: 16 * 1024 },        /* 문장 1개 ≤ 92자 */
  'law-search':  { perMin: 60,  perDay: 1200,  maxBody: 0 },
  'kosha-guide': { perMin: 60,  perDay: 1200,  maxBody: 0 },
  'chem-search': { perMin: 40,  perDay: 800,   maxBody: 256 * 1024 },
  'live-news':   { perMin: 60,  perDay: 1200,  maxBody: 0 },
  'kma-weather': { perMin: 60,  perDay: 1200,  maxBody: 0 },   /* 기상청 API허브 실시간 기상(지역별) — 일일 20,000건 한도 공유 */
  'kma-weather-history': { perMin: 90, perDay: 3000, maxBody: 0 }, /* 기상청 ASOS 과거 이력(1개월 청크 연속 호출) — 실시간 한도와 분리 */
  /* 표준 문서 분석 — 본문(최대 30,000자) + 스캔 페이지 이미지 2장 */
  'jsa-standard-analyze': { perMin: 6, perDay: 60, maxBody: 5 * 1024 * 1024 },
  'ai-health':   { perMin: 10,  perDay: 50,    maxBody: 4 * 1024 }
};

const DEFAULT_RULE = { perMin: 30, perDay: 600, maxBody: 0 };

/* key → { c: 횟수, exp: 만료시각 } */
const buckets = new Map();
let globalDay = '';
let globalCount = 0;
const authFails = new Map();

function ruleOf(name) {
  const r = RULES[name];
  return r ? r : DEFAULT_RULE;
}

function envInt(name, def, min, max) {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw)) return def;
  return Math.max(min, Math.min(max, Math.floor(raw)));
}

function clientIp(req) {
  const h = (req && req.headers) || {};
  const xf = String(h['x-forwarded-for'] || '').split(',')[0].trim();
  const cand = xf || String(h['x-real-ip'] || '').trim() || String((req && req.socket && req.socket.remoteAddress) || '');
  return cand || 'unknown';
}

function sessionId(req) {
  const h = (req && req.headers) || {};
  const raw = String(h['x-hse-session'] || '').trim();
  return /^[A-Za-z0-9_-]{8,64}$/.test(raw) ? raw : '';
}

/* 로그용 IP 가림 — api/_guard.js 와 같은 net.isIP 기반 엄격 마스킹을 쓴다.
   실제 IPv4/IPv6 만 일부를 가리고, IP 가 아닌 문자열(개인정보·키 모사 포함)은
   원문을 전혀 남기지 않고 'invalid' 고정값으로, 빈 값은 'unknown' 으로 남긴다. */
function maskIp(ip) {
  return G.maskIp(ip);
}

function touch(map) {
  /* 오래된 버킷이 쌓이면 정리한다(메모리 상한) */
  if (map.size < 5000) return;
  const now = Date.now();
  for (const [k, v] of map) if (!v || v.exp <= now) map.delete(k);
}

function bump(key, limit, windowMs, now) {
  touch(buckets);
  const b = buckets.get(key);
  if (!b || b.exp <= now) {
    buckets.set(key, { c: 1, exp: now + windowMs });
    return { ok: true, remaining: limit - 1, resetIn: windowMs };
  }
  if (b.c >= limit) return { ok: false, remaining: 0, resetIn: Math.max(1, b.exp - now) };
  b.c++;
  return { ok: true, remaining: limit - b.c, resetIn: Math.max(1, b.exp - now) };
}

function kstDay(now) {
  /* 한국 시간 기준 날짜 — UTC+9 */
  return new Date(now + 9 * 60 * MIN).toISOString().slice(0, 10);
}

function globalCap() {
  return envInt('AI_GLOBAL_DAILY_CAP', 3000, 1, 1000000);
}

/* 한국 시간 자정까지 남은 ms */
function msToKstMidnight(now) {
  const shifted = new Date(now + 9 * 60 * MIN);
  shifted.setUTCHours(24, 0, 0, 0);
  return Math.max(1000, shifted.getTime() - (now + 9 * 60 * MIN));
}

/* 전역 카운터는 '허용된' 요청만 센다 — 거부된 남용 요청으로 전체가 잠기지 않게. */
function globalAllowed(now) {
  const day = kstDay(now);
  if (day !== globalDay) { globalDay = day; globalCount = 0; }
  return globalCount < globalCap();
}

function globalUse(now) {
  const day = kstDay(now);
  if (day !== globalDay) { globalDay = day; globalCount = 0; }
  globalCount++;
  return Math.max(0, globalCap() - globalCount);
}

function secs(ms) { return String(Math.max(1, Math.ceil(ms / 1000))); }

function deny(res, status, waitMs, error, message) {
  try {
    res.setHeader('Retry-After', secs(waitMs));
    res.setHeader('Cache-Control', 'no-store');
  } catch (e) { /* ignore */ }
  res.status(status).json({ ok: false, error: error, message: message, retryAfterSec: Number(secs(waitMs)) });
  return { ok: false, status: status, retryAfterSec: Number(secs(waitMs)) };
}

/* 엔드포인트 공통 가드. ok:false 면 이미 응답을 보냈으므로 핸들러는 즉시 return. */
function guard(req, res, name) {
  const rule = ruleOf(name);
  const now = Date.now();
  const ip = clientIp(req);
  const sid = sessionId(req);

  const g = globalAllowed(now);
  if (!g) {
    return deny(res, 503, msToKstMidnight(now), 'daily_cap_reached',
      '오늘 사이트 전체 AI·조회 호출이 안전 상한에 도달했습니다. 내일(한국 시간 자정) 이후 다시 이용해 주세요.');
  }

  const m = bump('m|' + name + '|' + ip, rule.perMin, MIN, now);
  if (!m.ok) {
    return deny(res, 429, m.resetIn, 'rate_limited',
      '요청이 너무 많습니다. ' + secs(m.resetIn) + '초 뒤에 다시 시도해 주세요.');
  }
  const d = bump('d|' + name + '|' + ip, rule.perDay, DAY, now);
  if (!d.ok) {
    return deny(res, 429, d.resetIn, 'daily_limit',
      '이 기능의 하루 이용 한도에 도달했습니다. 내일 다시 이용해 주세요.');
  }
  if (sid) {
    const sm = bump('sm|' + name + '|' + sid, rule.perMin, MIN, now);
    if (!sm.ok) {
      return deny(res, 429, sm.resetIn, 'rate_limited',
        '요청이 너무 많습니다. ' + secs(sm.resetIn) + '초 뒤에 다시 시도해 주세요.');
    }
    const sd = bump('sd|' + name + '|' + sid, rule.perDay, DAY, now);
    if (!sd.ok) {
      return deny(res, 429, sd.resetIn, 'daily_limit',
        '이 기능의 하루 이용 한도에 도달했습니다. 내일 다시 이용해 주세요.');
    }
  }
  try {
    res.setHeader('X-RateLimit-Limit', String(rule.perMin));
    res.setHeader('X-RateLimit-Remaining', String(m.remaining));
  } catch (e) { /* ignore */ }
  globalUse(now);
  return { ok: true, remaining: m.remaining, session: !!sid };
}

/* 단일 목적 버스트 제한 (예: live-news refresh 남용 방지) */
function allowBurst(req, key, limit, windowMs) {
  const ip = clientIp(req);
  const r = bump('b|' + key + '|' + ip, limit, windowMs, Date.now());
  return { ok: r.ok, retryAfterSec: Number(secs(r.resetIn)) };
}

function bodyBytes(body) {
  if (body === undefined || body === null) return 0;
  if (Buffer.isBuffer(body)) return body.length;
  if (typeof body === 'string') return Buffer.byteLength(body, 'utf8');
  try { return Buffer.byteLength(JSON.stringify(body), 'utf8'); } catch (e) { return 0; }
}

function tooLarge(res, max) {
  res.status(413).json({
    ok: false,
    error: 'payload_too_large',
    message: '요청 본문이 너무 큽니다. 사진·문서 수나 크기를 줄여 다시 시도해 주세요.',
    maxBytes: max
  });
  return false;
}

/* 본문 크기 검사 — Content-Length 와 (이미 파싱된) req.body 바이트를 함께 본다. */
function guardBody(req, res, name, body) {
  const max = ruleOf(name).maxBody;
  if (!max) return true;
  const h = (req && req.headers) || {};
  const declared = Number(h['content-length']);
  if (Number.isFinite(declared) && declared > max) return tooLarge(res, max);
  const b = body === undefined ? (req && req.body) : body;
  if (bodyBytes(b) > max) return tooLarge(res, max);
  return true;
}

/* 본문 읽기 — Content-Length 뿐 아니라 실제 스트림 바이트도 제한한다. */
async function readBody(req, name) {
  const max = ruleOf(name).maxBody || 1024 * 1024;
  const h = (req && req.headers) || {};
  const declared = Number(h['content-length']);
  if (Number.isFinite(declared) && declared > max) return { ok: false, tooLarge: true };

  if (req && req.body !== undefined && req.body !== null) {
    if (bodyBytes(req.body) > max) return { ok: false, tooLarge: true };
    if (typeof req.body === 'string') {
      if (!req.body.trim()) return { ok: true, body: {} };
      try { return { ok: true, body: JSON.parse(req.body) }; } catch (e) { return { ok: false, invalidJson: true }; }
    }
    return { ok: true, body: req.body };
  }

  const chunks = [];
  let size = 0;
  try {
    for await (const c of req) {
      const b = Buffer.isBuffer(c) ? c : Buffer.from(c);
      size += b.length;
      if (size > max) return { ok: false, tooLarge: true };
      chunks.push(b);
    }
  } catch (e) {
    return { ok: true, body: {} };
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return { ok: true, body: {} };
  try { return { ok: true, body: JSON.parse(raw) }; } catch (e) {
    return { ok: false, invalidJson: true };
  }
}

/* ------------------------------ 관리자 인증 ------------------------------ */
function adminKey() {
  return String(process.env.AI_HEALTH_KEY || '').trim();
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function requestKey(req) {
  const h = (req && req.headers) || {};
  const direct = String(h['x-ai-health-key'] || '').trim();
  if (direct) return direct;
  const auth = String(h.authorization || '');
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  return m ? m[1].trim() : '';
}

/* 관리자 키가 설정돼 있고, 요청 헤더의 키가 일치할 때만 true.
   쿼리 문자열(?key=)은 받지 않는다 — URL·프록시 로그에 남기 때문. */
function adminAuthorized(req) {
  const key = adminKey();
  if (!key) return false;
  const given = requestKey(req);
  if (!given) return false;
  return safeEqual(given, key);
}

/* 인증 실패 잠금 — 같은 IP가 10분에 8회 넘게 틀리면 429 로 잠근다. */
function authFailure(req, res, reason) {
  const ip = clientIp(req);
  const now = Date.now();
  touch(authFails);
  const b = authFails.get(ip);
  const cur = (!b || b.exp <= now) ? { c: 0, exp: now + 10 * MIN } : b;
  cur.c++;
  authFails.set(ip, cur);
  try {
    console.warn('[security] admin auth failed', JSON.stringify({
      at: new Date(now).toISOString(),
      route: String((req && req.url) || '').split('?')[0],
      ip: maskIp(ip),
      reason: String(reason || 'denied'),
      fails: cur.c
    }));
  } catch (e) { /* ignore */ }
  if (cur.c > 8) {
    return deny(res, 429, cur.exp - now, 'too_many_auth_failures',
      '인증 실패가 반복되었습니다. 잠시 뒤 다시 시도해 주세요.');
  }
  res.setHeader('Cache-Control', 'no-store');
  res.status(401).json({ ok: false, error: 'unauthorized', message: '관리자 인증이 필요합니다.' });
  return { ok: false, status: 401 };
}

function resetAll() {
  buckets.clear();
  authFails.clear();
  globalDay = '';
  globalCount = 0;
}

module.exports = {
  RULES: RULES,
  guard: guard,
  guardBody: guardBody,
  readBody: readBody,
  allowBurst: allowBurst,
  adminKey: adminKey,
  adminAuthorized: adminAuthorized,
  authFailure: authFailure,
  clientIp: clientIp,
  maskIp: maskIp,
  globalCap: globalCap,
  resetAll: resetAll
};
