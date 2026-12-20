# AI API 공통 보안 관문 (SEC-05A)

대상: `api/hse-agent.js`, `api/jsa-analyze.js`, `api/jsa-upgrade.js`, `api/jsa-standard-analyze.js`
공통 모듈: `api/_guard.js`

## 1. Origin / CORS

- 허용 Origin 은 `HSE_ALLOWED_ORIGINS`(쉼표 구분)에 명시된 출처와 **요청과 같은 출처(same-origin)** 뿐이다.
- 허용 목록에 있는 Origin 에만 `Access-Control-Allow-Origin` 을 반사하고 `Vary: Origin` 을 둔다. `*` 는 더 이상 쓰지 않는다.
- 그 밖의 Origin(또는 `Origin: null`)은 `403 origin_not_allowed` 로 거부하며, 이때 CORS 헤더를 붙이지 않는다.
- Origin 이 없다고 인증으로 간주하지 않는다. `OPTIONS` preflight 는 인증 없이 204 로 응답하되 Origin 규칙은 똑같이 적용한다.

## 2. 서버 검증 Supabase JWT

- `Authorization: Bearer <access_token>` 헤더만 받는다(쿼리 문자열 토큰은 받지 않는다).
- 서명(HS256=`SUPABASE_JWT_SECRET`, RS256/ES256=`SUPABASE_JWKS`), `exp`, `nbf`, `iat`, `iss`, `aud`, `sub`(UUID), `role` claim(`authenticated`만)을 서버에서 검증한다.
- 앱 회원 등급(`member`·`admin`·`super_admin`·`pending`·`suspended`)은 서버가 `member_profiles` 에서 조회해 판정한다. 요청 헤더(`x-hse-role`·`x-user-id`·`x-hse-session` 등)는 권한에 쓰지 않는다.
- JSA 3종(`jsa-analyze`·`jsa-upgrade`·`jsa-standard-analyze`)은 정회원 이상만 허용한다. 토큰 없음/위조/만료 → `401`, 등급 부족(`pending`·`suspended`·등급 행 없음) → `403`, 서버 검증 설정·등급 조회 불가 → `503`(fail-closed).
- `hse-agent` 는 토큰이 없으면 익명으로 통과하되, 토큰이 있는데 틀리면 `401` 로 거부한다(익명으로 내려가지 않는다).

### hse-agent 익명 체험 계약

- 기본(`HSE_AGENT_ANON_AI` 미설정)은 익명 요청에 **내장 검색 결과만** 돌려주고 외부 AI·BYOK 를 호출하지 않는다(`llm.reason = ai_requires_login`).
- 익명 AI 체험을 유지하기로 결정한 경우에만 `HSE_AGENT_ANON_AI=allow` 를 설정한다.
- 로그인한 정회원 이상은 예전처럼 서버 AI·BYOK 를 쓴다.

## 3. 입력 검증

- `POST` 요청은 `Content-Type: application/json` 이어야 한다(아니면 `415`).
- 본문 크기 상한은 기존 `_ratelimit.js` 한도를 그대로 적용한다(`413`). 깨진 JSON 은 `400 invalid_json`.
- 스키마와 텍스트·이미지 상한을 AI 호출 전에 검증한다(실패 시 외부 AI 호출 0회).

| 엔드포인트 | 텍스트 상한 | 이미지 상한 | 기타 |
|---|---|---|---|
| `hse-agent` | 질문 300자 | — | `history` 배열 항목 최대 50개(마지막 10개만 사용), `userKey` 형식 검증 |
| `jsa-analyze` | 분리 문서 120,000자 | 사진 5장 · 영상 프레임 8장, 장당 base64 2.4MB | `detailLevel`·`sourceType`·`mode` enum, `eval`·`meta` 크기 |
| `jsa-upgrade` | 원문 80,000자(4만 자에서 기존처럼 자름) | 문서 이미지 5장 · 현장 사진 3장, 장당 2.4MB | MIME 허용 목록, base64 형식 |
| `jsa-standard-analyze` | 본문 30,000자 | 스캔 이미지 2장, 장당 1.2MB | MIME 허용 목록, base64 형식 |

## 4. 로그

- 실패 로그는 `[security] ai guard denied` 와 함께 경로·사유 코드·가린 IP만 남긴다.
- 토큰·질문·본문·사진 base64·사용자 API 키는 로그에 남기지 않는다.

## 5. 환경변수 (값은 코드에 두지 않는다)

| 변수 | 필수 | 설명 |
|---|---|---|
| `HSE_ALLOWED_ORIGINS` | 권장 | 쉼표 구분 허용 Origin. 비우면 같은 출처만 허용 |
| `SUPABASE_URL` | 예 | 프로젝트 URL. issuer 유도·등급 조회에 사용 |
| `SUPABASE_JWT_SECRET` | 예* | HS256 서명 비밀 (*비대칭 서명 프로젝트는 `SUPABASE_JWKS`) |
| `SUPABASE_JWKS` | 예* | JWKS JSON 문자열(RS256/ES256) |
| `SUPABASE_JWT_ISSUER` | 선택 | 없으면 `SUPABASE_URL + /auth/v1` |
| `SUPABASE_JWT_AUDIENCE` | 선택 | 기본 `authenticated` |
| `SUPABASE_JWT_CLOCK_SKEW_SEC` | 선택 | 기본 5초 |
| `SUPABASE_SERVICE_ROLE_KEY` | 예 | `member_profiles` 등급 조회 전용(서버 내부) |
| `HSE_AGENT_ANON_AI` | 선택 | `allow` 일 때만 익명 AI 허용 |

## 6. 클라이언트

- `js/auth.js` 의 `HSEAuth.authHeaders()` 가 로그인 세션의 `Authorization: Bearer …` 헤더를 만든다.
- `js/jsa.js`·`js/jsa-p45.js`·`js/jsa-eval.js`·`agent.js` 가 AI API 호출에 이 헤더를 붙인다.

## 7. 테스트

```bash
node tests/ai-guard-sec05a.test.mjs      # SEC-05A 관문 테스트(오프라인 스텁)
node tests/security_hotfix_test.mjs      # 기존 보안 회귀
node tests/jsa-ai-budget.test.mjs
node tests/jsa-upgrade-budget.test.mjs
node tests/jsa-multi-hazards.test.mjs
node tests/pr18_hse_agent_no_hallucination.test.mjs
node tests/pr19_hse_agent_legal_card_scope.test.mjs
```

모든 테스트는 합성 토큰·가짜 등급 조회기·fetch 스텁을 쓰며 실제 DB·AI API 를 호출하지 않는다.

## 8. 범위 밖 (후속 과제)

- 영속 레이트리밋(Upstash Redis 등)과 역할별 한도 — SEC-05B
- 서버 측 가림 재검증·서명 검출 하드 차단 — SEC-06
- 공급자 유료 계약·키 정책 — SEC-14
- 운영 환경변수 설정과 배포 후 실기기 확인은 책임자 승인 뒤 별도로 진행한다.
