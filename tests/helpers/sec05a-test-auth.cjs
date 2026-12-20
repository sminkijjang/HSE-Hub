'use strict';
/* ============================================================================
   SEC-05A 테스트 전용 합성 인증 도우미
   여기의 비밀값·사용자 ID·프로젝트 주소는 모두 테스트용 가짜 값이다(실제 아님).
   로컬에서만 합성 HS256 JWT 를 만들어 api/_guard.js 의 서버 검증 경로를 통과시킨다.
   ========================================================================== */
const crypto = require('crypto');

const SECRET = 'sec05a-test-only-hmac-secret-not-real';
const URL_BASE = 'https://sec05a-test.invalid';
const ISS = URL_BASE + '/auth/v1';
const AUD = 'authenticated';
const SUB = '00000000-0000-4000-8000-000000000001';

function installEnv() {
  process.env.SUPABASE_URL = URL_BASE;
  process.env.SUPABASE_JWT_SECRET = SECRET;
  process.env.SUPABASE_JWT_ISSUER = ISS;
  process.env.SUPABASE_JWT_AUDIENCE = AUD;
  process.env.SUPABASE_JWT_CLOCK_SKEW_SEC = '0';
}

function b64(o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); }

function signToken(overrides) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = Object.assign({
    sub: SUB, role: 'authenticated', aud: AUD, iss: ISS,
    iat: nowSec - 60, exp: nowSec + 3600
  }, overrides || {});
  const input = b64(header) + '.' + b64(payload);
  const sig = crypto.createHmac('sha256', SECRET).update(input).digest('base64url');
  return input + '.' + sig;
}

/* 관문 등급 조회기 스텁 — DB 를 부르지 않고 회원 등급을 돌려준다 */
function installRoleResolver(guardModule, role) {
  guardModule._setRoleResolver(function () { return role || 'member'; });
}

function authHeader(overrides) {
  return { Authorization: 'Bearer ' + signToken(overrides) };
}

module.exports = {
  SECRET, URL_BASE, ISS, AUD, SUB,
  installEnv, signToken, installRoleResolver, authHeader
};
