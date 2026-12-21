# SEC-05B — 영속 AI 요청 한도 설계·운영 메모

- 이슈: `sminkijjang/HSE-Hub-AI-Collaboration#19` (`task_id: HSE-P2-SEC05B-001`, 보완 `HSE-P2-SEC05B-FIX-01`·`HSE-P2-SEC05B-FIX-02`)
- 대상: `sminkijjang/HSE-Hub` 공개 저장소 코드(로컬 개발 브랜치 `sec/issue-19-sec05b-persistent-limit`, **미푸시·미배포**)
- 기준 base(1차): `26bf9e2192345106cfdc15e0e6a664a3ea9538cc` (`main` 당시)
- 재정렬 기준(새 `main`, FIX-02 부터): `c1e4b7314e14a548ac142279282456b629e2512f` (2026-12-20 PR #60 병합 — 트리 `bc11268900ae05e645c33e0977c41c340d102e5c` = `2e225978d57f5617e3ae4e342ac976a14df26577` 트리와 동일, `compare` ahead 1·behind 0·files 0)
- 이전 SEC-05A head: `2e225978d57f5617e3ae4e342ac976a14df26577` (`sec/issue-17-sec05a-ai-guard`, 미배포)
- 1차 SEC-05B head: `2ebb9c18868b3d274aa5d3fb738367f0402ff94e` (독립 검증 `CHANGES_REQUIRED`, 보완 3건)
- 범위: **OFFLINE / DEVELOPMENT PATCH ONLY** · 운영 DB·Auth·Vercel/Cloudflare 환경·키·권한·리소스·결제·배포·`main` 변경 **0건** · 추가 비용 **0원**
- 상태: **기본 fail-closed.** `HSE_AI_PERSISTENT_LIMIT=on` 이 아니면(미설정·오타 포함) 외부 AI 를 열지 않는다.
  공개 내장 검색은 그대로 동작한다. 명시적 오프라인 테스트 전용 모드(`offline-test-only`)만 테스트 호환을 위해
  우회하며, 실제 운영/배포 환경 표시(`VERCEL`·`VERCEL_ENV`·`NODE_ENV=production` 등)가 하나라도 있으면 이 우회도 거부된다.

---

## 1. 구현 요약

신규 공통 모듈 `api/_limit.js` 하나가 AI 4개 엔드포인트(`hse-agent`, `jsa-analyze`,
`jsa-upgrade`, `jsa-standard-analyze`)의 **외부 공급자 호출 전에** 검증된 로그인 사용자
UUID(`sub`)와 서버 판정 회원 등급(`role`)으로 만든 키로 **사용자 일일 한도 + 전역 일일
한도**를 한 번에 판정·예약한다.

요청 처리 순서(4개 공통):

```
G.enter()        Origin/CORS · 메서드 · Content-Type            (SEC-05A)
RL.guard()       기존 메모리 레이트리밋(IP·분당)·전역 메모리 상한  (기존 유지)
RL.guardBody()   본문 크기 413                                  (기존)
G.authorize()    Supabase JWT 서버 검증 + member_profiles 등급    (SEC-05A)
readBody()       본문 읽기·JSON 파싱
G.validate()     스키마·텍스트/이미지 상한 400  ← 실패 시 한도 예약 안 함
(엔드포인트별 최소 입력 확인 — 예: jsa-analyze missing_input, jsa-upgrade missing_text)
L.reserve()      ★ 원자적 판정·예약 (이 모듈)
   ├─ allowed=true  → 기존 핸들러 본문(BYOK → Gemini → Groq → OpenRouter) 그대로
   ├─ allowed=false → 429 + Retry-After 종료 (공급자 호출 0)
   └─ ok=false(스위치 미설정/오타·설정 누락·저장소 실패·시간 초과·계약 위반)
        → JSA 3종(+split) 503 종료 · hse-agent 내장 검색 대체 (공급자 호출 0)
```

- `hse-agent`: `G.authorize(policy:'optional')`. 서버 판정 등급이 정회원 이상이고 인증된
  사용자일 때만 `L.reserve()` 를 호출한다. 익명·`pending`·`suspended` 는 기존처럼 내장 검색만
  (예약 0, 외부 AI 0). **영속 한도 활성/차단 상태에서는 익명 AI 스위치 `HSE_AGENT_ANON_AI=allow` 도
  효력이 없다**(익명 유료/무료 체험·토큰 발급 없음).
- 모든 응답 계약·기존 공개 정보 API·내장 검색·`ai-health` 관리자 보호(`RL.adminAuthorized`)는
  변경하지 않았다. `ai-health` 는 `api/_limit` 를 호출하지 않는다.

### 1-1. 사용자 키와 개인정보 최소화

- 한도 키는 **JWT 서버 검증을 통과한 `sub`(UUID)** 와 **서버가 `member_profiles` 에서 판정한
  `role`** 에서만 만든다. `x-hse-session`, `x-hse-role`, `x-user-id`, IP, `x-forwarded-for`
  등 클라이언트·전달 헤더는 사용자 한도 키에 쓰지 않는다 → 값을 매번 바꿔도 같은 사용자
  버킷에 누적된다(테스트 §3·§7).
- 저장소·로그에는 원문 UUID 대신 `HMAC-SHA256(HSE_AI_LIMIT_HASH_SECRET, "hse-ai-limit:v1:" || sub)`
  64자리 hex 만 쓴다. IP·질문·본문·사용자 API 키·서버 키는 저장소로 보내지 않고 로그에도
  남기지 않는다. 저장소 실패 로그도 `route`·`reason` 코드만 남기며 **저장소 응답 원문은
  로그·응답 어디에도 남기지 않는다**.
- `api/_ratelimit.js` 의 `maskIp` 와 관리자 인증 실패 로그도 `api/_guard.js` 의 `maskIp`
  (`node:net` `net.isIP` 엄격 검증)을 그대로 쓰도록 정리했다. 실제 IPv4/IPv6 만 일부를 가리고
  비정상 헤더·개인정보 모사 문자열은 `"invalid"`, 빈 값은 `"unknown"` 고정값이 된다.

---

## 2. 선택한 백엔드: Supabase Postgres 원자적 RPC

**선택: 기존 Supabase 프로젝트의 Postgres 테이블 2개 + `SECURITY DEFINER` RPC 1개**
(`POST {SUPABASE_URL}/rest/v1/rpc/hse_ai_limit_claim`).

선택 근거:

1. **이미 쓰는 인프라·키**: 서버는 이미 `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY` 로
   `member_profiles` 등급을 조회한다. 새 외부 계정·새 비밀·결제·업그레이드 없이 추가 비용 0원.
2. **한 번의 호출 = 한 트랜잭션**: 전역 일일 행을 먼저 `FOR UPDATE` 로 잠가 모든 동시 요청을
   직렬화한 뒤 전역 한도 → 사용자 한도를 확인하고 허용 시에만 두 카운터를 함께 +1 한다.
   잠금 순서는 `claim`·`cleanup` 모두 `global → user` 로 일관되다. 동시 요청에서도 상한 초과 0.
3. **최소 권한**: 테이블은 RLS 켜고 정책 없음 + `public/anon/authenticated/service_role` 권한
   회수. 노출 RPC `EXECUTE` 는 `service_role` 에만 부여하고 함수는 소유자(`postgres`) 권한으로
   실행된다. 내부 시각 주입 함수 `hse_ai_limit_claim_at` 은 API 역할 4종 전부에서 `EXECUTE` 를
   회수했다(소유자만 호출; 노출 RPC 가 `now()` 를 넘겨 호출). 서버 밖으로 키가 나가지 않는다.
4. **운영 단순성**: 별도 서버·연결 풀·장애 도메인 추가 없음. 일일 상한 3,000건 규모(분당 수 건)는
   전역 행 직렬화 비용이 무시할 수준이다.

대안 — **Redis 호환 원자 연산(Upstash REST EVAL + Lua)**: 새 계정·토큰이 필요하고(승인 대상)
TTL 이 기본 제공되며 지연이 낮지만, 외부 의존·비밀·요금제 확인이 추가된다. 이행이 필요할 때
같은 `reserve()` 인터페이스의 저장소 구현만 바꿀 수 있게 `api/_limit.js` 는 RPC 계약 하나만
의존한다. Lua 스케치(미구현·미검증):

```lua
-- KEYS[1]=user key, KEYS[2]=global key ; ARGV={userLimit,globalLimit,ttlSec,retryAfter}
local u = tonumber(redis.call('GET', KEYS[1]) or '0')
local g = tonumber(redis.call('GET', KEYS[2]) or '0')
if g >= tonumber(ARGV[2]) then return {0,'global_daily_cap',u,g,tonumber(ARGV[4])} end
if u >= tonumber(ARGV[1]) then return {0,'user_daily_limit',u,g,tonumber(ARGV[4])} end
u = redis.call('INCR', KEYS[1]); g = redis.call('INCR', KEYS[2])
redis.call('EXPIRE', KEYS[1], ARGV[3]); redis.call('EXPIRE', KEYS[2], ARGV[3])
return {1,'',u,g,0}
```

### 2-1. 스키마·복구·전제 (실행하지 않음)

- DDL 초안: [`docs/sql/sec05b_ai_rate_limit.sql`](sql/sec05b_ai_rate_limit.sql)
- 되돌리기 SQL: [`docs/sql/sec05b_ai_rate_limit_rollback.sql`](sql/sec05b_ai_rate_limit_rollback.sql)
- 운영 DB 마이그레이션·실행은 **0건**. 위 SQL 은 초안이며 **실제 Postgres 에서 실행 검증하지
  않았다**(이 검증 환경에는 PostgreSQL 서버 바이너리가 없어 `psql` 클라이언트만 있고 엔진을
  띄울 수 없다 — 정적 검증 + JS 모의 경계만 수행, §7·§8).
- **활성화 전제(책임자 승인 필요)**:
  1. 최종 운영 한도 정책(역할별 숫자·전역 상한·요금/정책 승인) 결정
  2. Supabase SQL 편집기에서 DDL 초안 적용 후 `anon/authenticated` 의 RPC 실행 권한이 없는지,
     `hse_ai_limit_claim_at` 은 `service_role` 에도 EXECUTE 가 없는지 확인
  3. Vercel 환경에 `HSE_AI_PERSISTENT_LIMIT=on`, `HSE_AI_LIMIT_HASH_SECRET`(32자 이상 무작위),
     `HSE_AI_LIMIT_MEMBER_DAILY`, `HSE_AI_LIMIT_ADMIN_DAILY`, `HSE_AI_LIMIT_GLOBAL_DAILY` 설정
  4. `hse_ai_limit_claim` 권한 확인(`service_role` 만 EXECUTE), `hse_ai_limit_cleanup` 하루 1회
     실행(pg_cron 또는 외부 스케줄러)
  5. 소량 트래픽에서 429·Retry-After·로그 확인 후 확대
- **복구(롤백) 순서**: ① `HSE_AI_PERSISTENT_LIMIT` 제거 → 기본이 **fail-closed**(외부 AI 차단·
  공개 내장 검색 유지)이므로 과거의 무제한 경로로 자동 복귀하지 않는다. ② 코드 revert
  ③ rollback SQL 실행 ④ `HSE_AI_LIMIT_HASH_SECRET` 폐기·회전. 안전한 차단 상태를 기본으로 한다.

---

## 3. 원자 판정·예약 계약

- **노출 RPC 입력**: `p_user_hash`(64 hex HMAC) · `p_role` · `p_user_limit` · `p_global_limit`
  (**시각 인자 없음 — DB 서버 시각 `now()` 가 정본**). 원문 UUID·IP 없음.
  - 호출자 시각(`p_now`)을 받지 않으므로 clock skew·자정 경합·지연 요청으로 날짜가 바뀌거나
    TTL 삭제 뒤 오래된 날짜 버킷이 재생성되는 문제가 없다.
  - 시각 주입은 소유자 전용 내부 함수 `hse_ai_limit_claim_at(p_now, p_user_hash, p_role,
    p_user_limit, p_global_limit)` 로만 가능하며 API 역할은 EXECUTE 가 없다. 노출 RPC
    `hse_ai_limit_claim` 은 `hse_ai_limit_claim_at(now(), …)` 를 호출한다.
- **응답 행(정확히 1행짜리 JSON 배열, 필드 7개만)**:
  `allowed`, `reason`, `user_count`, `user_limit`, `global_count`, `global_limit`,
  `retry_after_sec` — Node 쪽 `validateClaimRow()` 가 아래를 **엄격 검증**한다(어긋나면
  `store_invalid` fail-closed):
  - 최상위는 배열이고 길이가 정확히 1, 행은 객체, 키가 정확히 7개(누락·추가 필드 불가).
  - `allowed` 는 boolean, `reason` 은 문자열(≤64자), 카운터·한도·재시도는 `Number.isSafeInteger`
    인 **엄격 정수**(문자열·소수·음수·NaN 불가, Postgres integer 상한 2147483647 이하).
  - `user_limit`·`global_limit` 은 요청한 한도와 정확히 일치해야 한다.
  - `allowed=true`: `reason=''`, `retry_after_sec=0`, `1 ≤ user_count ≤ user_limit`,
    `user_count ≤ global_count ≤ global_limit`(불변식 `global_count >= user_count`).
  - `allowed=false, reason='user_daily_limit'`: `1 ≤ retry_after_sec ≤ 86400`,
    `user_count ≥ user_limit`(한도 하향 후 누적 카운터가 신규 한도보다 큰 정상 거부 포함),
    `user_count ≤ global_count < global_limit`(같은 불변식 `global_count >= user_count`).
  - `allowed=false, reason='global_daily_cap'`: `1 ≤ retry_after_sec ≤ 86400`,
    `user_count = null`(SQL 실제 계약), `global_count ≥ global_limit`(한도 하향 후 초과 포함).
  - **불변식 `global_count >= user_count`**: 전역 카운터는 같은 날 허용된 모든 요청의 합이므로 한 사용자의
    카운터보다 작을 수 없다(같은 `day`, 한 번의 원자 업데이트). `allowed=true` 와 `user_daily_limit` 거부
    모두에 적용하며, 어긋나면(`예: {allowed:true, user_count:20, global_count:1}`) `store_invalid` 로
    fail-closed(503 / 내장 검색 대체, 공급자 호출 0)다. `global_daily_cap` 은 `user_count=null` 이라 제외한다.
- **저장소 호출 방어**: `fetch(..., { redirect: 'error' })`, 응답 크기 상한 **64 KiB**
  (`Content-Length` 조기 거부 + 스트림 청크 상한 초과 시 `reader.cancel()`), 비200/비JSON/크기
  초과/읽기 오류 모두 `ok:false` fail-closed, 원문 본문 로그·보관 금지(사유 코드만).
- 처리 순서(SQL 1트랜잭션):
  1. 입력 검증(해시 형식·역할 enum·한도 범위 1..2000/100000) 실패 시 예외 → 클라이언트는 503 fail-closed
  2. `v_day := (p_now at time zone 'Asia/Seoul')::date`, `v_retry := KST 자정까지 초(최소 1)`
     — 노출 RPC 에서 `p_now` 는 `now()`
  3. 전역 행 `insert ... on conflict do nothing` → `select ... for update` (모든 동시 요청 직렬화, 잠금 순서 1)
  4. `v_global >= p_global_limit` → `allowed=false, reason='global_daily_cap', user_count=null`, 카운터 증가 없음
  5. 사용자 행 `insert ... on conflict do nothing` → `select ... for update` (잠금 순서 2, global→user)
  6. `v_user >= p_user_limit` → `allowed=false, reason='user_daily_limit'`, 카운터 증가 없음
  7. 허용: 사용자 +1(등급 갱신), 전역 +1 → `allowed=true, retry_after_sec=0`
- **리셋·시간대**: 일일 창은 한국 시간(`Asia/Seoul`, UTC+9) 자정 00:00 에 바뀐다. 날짜 키는
  DB 서버 시각에서 SQL 이 직접 유도한다. `Retry-After`·`retryAfterSec` 는 SQL 이 계산한 다음 KST
  자정까지 남은 초(최솟값 1, 최대 86400). Node 쪽 `kstDay`/`secToKstMidnight` 는 단위 테스트·표시용이다.
- **TTL/보관**: 카운터 행은 그날 하루만 의미가 있다. `hse_ai_limit_cleanup(p_keep_days=1)` 이
  KST 오늘 기준 `day <= 오늘-p_keep_days` 이고 `day < 오늘` 인 행만 삭제한다.
  - `p_keep_days` 는 **1 이상 30 이하만 허용**(0 을 넘기면 `invalid_keep_days` 예외) — 오늘
    카운터까지 지워 상한을 초기화하는 경로를 차단한다.
  - 현재 KST 일자(`day < v_today`)는 어떤 경우에도 삭제하지 않는다(명시 조건). `v_today` 는 DB `now()`.
  - 삭제 순서는 **global 먼저, 그 다음 user**(claim 과 같은 `global → user` 잠금 순서로 교차 경합 방지).
  - 반환값은 삭제한 총 행 수(global + user). 예: 12-21 실행, keep_days=1 → 12-20 이전 삭제, 12-21 유지.
  - 정리 전까지 행은 `활성 사용자 수 × 일수` 만큼만 늘어난다. Redis 대안에서는 키 TTL 48시간.
- **분당 버스트/메모리 상한과의 차이**: 영속 계층은 **일일** 사용자·전역 한도만 다룬다.
  분당 버스트·요청 크기 제한은 기존 `RL.guard`(인스턴스 메모리, 공유 안 됨)가 그대로 담당한다.
  기존 메모리 전역 상한은 `503 daily_cap_reached`, 새 영속 전역 한도는 `429 global_daily_cap` 으로
  상태 코드·의미가 다르며 둘 다 활성 시 메모리 상한이 먼저 걸릴 수 있다.
- 응답:
  - 한도 초과: `429`, 헤더 `Retry-After: <초>`, `Cache-Control: no-store`,
    본문 `{ ok:false, error:'daily_limit'|'global_daily_cap', message, retryAfterSec }`
  - 저장소 실패/시간 초과/미설정/오타/계약 위반: JSA 3종(+split) `503`
    `{ ok:false, error:'ai_limit_unavailable', message }` `Cache-Control: no-store`;
    `hse-agent` 는 `200` 기존 형식 내장 검색 결과(`llm.provider='builtin'`, `llm.fallback=true`,
    `llm.reason='ai_limit_unavailable'`), 공급자 호출 0.

---

## 4. 환경변수와 설정 검증

| 변수 | 필수 | 검증 |
|---|---|---|
| `HSE_AI_PERSISTENT_LIMIT` | 스위치 | 정확히 `on` 일 때만 영속 한도 활성. **미설정·빈 값·오타(`onn` 등)·그 밖의 값은 fail-closed(외부 AI 차단, 공개 내장 검색 유지)**. 정확히 `offline-test-only` 이고 운영 환경 표시가 없을 때만 오프라인 테스트 호환 우회 |
| `HSE_AI_LIMIT_HASH_SECRET` | 활성 시 필수 | 16자 이상(32자 이상 권장). 짧거나 없으면 `missing_secret` |
| `HSE_AI_LIMIT_MEMBER_DAILY` | 활성 시 필수 | 정수 1..1000 (검증용 예: 30) |
| `HSE_AI_LIMIT_ADMIN_DAILY` | 활성 시 필수 | 정수 1..2000 (`admin`·`super_admin` 공통, 검증용 예: 200) |
| `HSE_AI_LIMIT_GLOBAL_DAILY` | 활성 시 필수 | 정수 1..100000 (검증용 예: 3000) |
| `HSE_AI_LIMIT_TIMEOUT_MS` | 선택 | 정수 100..10000, 기본 3000 |
| `SUPABASE_URL` | 활성 시 필수 | `https://` 만. 예외적으로 테스트용 loopback(`127.0.0.1`/`localhost`/`::1`) `http://` 만 허용 |
| `SUPABASE_SERVICE_ROLE_KEY` | 활성 시 필수 | 비어 있으면 `missing_store_key` |

- **오프라인 테스트 전용 우회(정확히 `offline-test-only`)**:
  - 비운영 실행에서만 기존 8개 회귀 테스트 호환을 위해 `reserve()` 가 저장소 호출 없이 통과한다.
  - 다음 중 하나라도 비어 있지 않으면 이 우회는 **거부**(`bypass_refused_in_runtime`, fail-closed):
    `VERCEL`, `VERCEL_ENV`, `NODE_ENV=production`, `CF_PAGES`, `CF_PAGES_BRANCH`, `NETLIFY`,
    `AWS_LAMBDA_FUNCTION_NAME`, `AWS_EXECUTION_ENV`.
  - 실제 운영 환경변수 설정을 바꾸거나 정책 수치를 고정·활성화하지 않는다.
- **30/200/3000 은 검증용 설정값**이며 코드에 기본값으로 넣지 않았다. 운영 정책 결정 전에는
  스위치를 켜지 않는다. 스위치가 꺼져 있거나 값이 없거나 범위 밖·비정수가 하나라도 있으면
  요청을 통과시키지 않고 fail-closed(503 / hse-agent 내장 검색 대체)한다.
- `HSE_AI_LIMIT_HASH_SECRET` 을 바꾸면 해시가 달라져 그날의 기존 사용자 버킷이 새 버킷으로
  시작한다(회전 시 주의). `configStatus()` 는 비밀값·키를 노출하지 않는다.

---

## 5. 요청 단위와 실제 공급자 호출(헤지드·재시도) 사용량 차이

- 영속 한도는 **HTTP AI 요청 1건 = 1회** 로 센다(사용자·엔드포인트 공통 일일 버킷 1개).
- 핸들러는 요청 1건에서 공급자를 여러 번 부를 수 있다:
  - `jsa-analyze`·`jsa-upgrade`: Gemini 호출 후 실패·지연 시 Groq 헤지드(동시 호출), 이어
    OpenRouter 백업(최대 3단), Gemini 429/503 짧은 재시도, 상세 버전 보강 재호출.
  - `jsa-standard-analyze`: Gemini 모델 순회 → Groq → OpenRouter.
  - `hse-agent`: BYOK → Gemini → Groq → OpenRouter 체인.
- 따라서 이 한도는 **"요청 수" 상한이며 공급자 호출 수·토큰·비용 상한이 아니다.**
  실제 공급자 호출은 요청당 최대 수 회(헤지드 포함)까지 날 수 있다.
- **중복 카운트 방지 범위**: `L.reserve()` 는 핸들러 본문에서 **공급자 단계 진입 전에 한 번만**
  호출한다. 한 요청 안의 공급자 재시도·헤지드·백업 전환은 다시 예약하지 않는다(테스트 §8:
  공급자 호출 2회 이상에 저장소 카운터 +1).
- **예약 후 실패**: 예약 뒤 공급자가 모두 실패해도 카운터는 소모된 채 남는다(보수적 예약, 환불 없음).
- **응답 타임아웃 뒤 늦은 예약(보수적 소모)**: 클라이언트가 `HSE_AI_LIMIT_TIMEOUT_MS`(기본 3000ms)에 포기해
  503 을 돌려줘도 저장소 RPC 는 이미 실행 중일 수 있다. 이때 늦게 확정된 예약은 한도를 1건 소모한다(환불·취소 없음).
  응답 실패와 별개로 카운터가 소모될 수 있는 보수적 동작이다. 테스트용 합성 저장소에서는 이 늦은 요청이 다음
  테스트의 버킷·상태로 누출되지 않도록 `reset()` 이 `epoch` 를 올려 이전 epoch 요청을 무효화하고, `drain()` 이
  처리 중 핸들러 완료를 기다린다(`§7`·테스트 §14).
- **거부된 요청**: 한도를 소모하지 않는다(전역·사용자 카운터 증가 0). 재시도해도 같은 한도
  상태라 다시 429 다.
- **클라이언트 재시도/중복 전송**: 별도 멱등성 키(idempotency key)가 없으므로 같은 논리 요청을
  다시 보내면 새 요청으로 1회 더 센다. 성공 후 재전송도 다시 센다. 이 범위는 의도적으로
  구현하지 않았고 여기에 명시한다.

---

## 6. fail-closed 동작 매트릭스

| 상황 | JSA 3종 + jsa-analyze split | hse-agent(인증 정회원) | 공급자 호출 |
|---|---|---|---|
| `HSE_AI_PERSISTENT_LIMIT` 미설정·빈 값·오타(`onn`)·그 밖의 값 | `503 ai_limit_unavailable` | `200` 내장 검색(`ai_limit_unavailable`) | **0** |
| `HSE_AI_PERSISTENT_LIMIT=offline-test-only` (비운영) | 오프라인 테스트 전용 우회(기존 동작) | 오프라인 테스트 전용 우회 | 정상 |
| `offline-test-only` + 운영 환경 표시(`VERCEL` 등) | `503` | `200` 내장 검색(`ai_limit_unavailable`) | **0** |
| 한도 초과(사용자/전역) | `429` + `Retry-After` | `429` + `Retry-After` | **0** |
| 저장소 HTTP 5xx/4xx(키 불일치 포함)·307 redirect | `503` | `200` 내장 검색 | **0** |
| 저장소 시간 초과(Abort) | `503` | `200` 내장 검색 | **0** |
| 저장소 응답 깨짐(비JSON·비배열·행 수 ≠ 1·필드 누락/추가·엄격 정수 위반) | `503` | `200` 내장 검색 | **0** |
| 저장소 응답 계약 불일치(한도 불일치·`allowed`/`reason`/카운터/`retry_after_sec` 모순) | `503` | `200` 내장 검색 | **0** |
| 저장소 응답 64 KiB 초과·읽기 오류 | `503` | `200` 내장 검색 | **0** |
| 저장소 연결 불가·네트워크 오류 | `503` | `200` 내장 검색 | **0** |
| 설정 누락/범위 오류(비밀·URL·키·한도·timeout) | `503` | `200` 내장 검색 | **0** |
| 복구 후 정상 저장소 | `200` 기존 응답 | `200` 기존 AI 응답 | 정상 |
| 익명(스위치 무관) | `401`(JSA) | `200` 내장 검색(`ai_requires_login`) · 예약 0 | **0** |

---

## 7. 테스트 결과 (오프라인, Node v22.14.0)

명령:

```bash
node tests/ai-limit-sec05b.test.mjs          # SEC-05B 신규(보완 포함)
# 기존 8개 회귀 — 기본이 fail-closed 이므로 명시적 오프라인 테스트 전용 모드로 실행
HSE_AI_PERSISTENT_LIMIT=offline-test-only node tests/ai-guard-sec05a.test.mjs
HSE_AI_PERSISTENT_LIMIT=offline-test-only node tests/security_hotfix_test.mjs
HSE_AI_PERSISTENT_LIMIT=offline-test-only node tests/jsa-ai-budget.test.mjs
HSE_AI_PERSISTENT_LIMIT=offline-test-only node tests/jsa-upgrade-budget.test.mjs
HSE_AI_PERSISTENT_LIMIT=offline-test-only node tests/jsa-multi-hazards.test.mjs
HSE_AI_PERSISTENT_LIMIT=offline-test-only node tests/pr18_hse_agent_no_hallucination.test.mjs
HSE_AI_PERSISTENT_LIMIT=offline-test-only node tests/pr19_hse_agent_legal_card_scope.test.mjs
HSE_AI_PERSISTENT_LIMIT=offline-test-only node tests/pr43_hse_ai_voc_exempt_multiturn.test.mjs
```

- 신규 `ai-limit-sec05b.test.mjs`: **255 통과 / 0 실패**, **3회 연속 반복 모두 255/0**
  (FIX-01 240 체크 유지 + FIX-02 순증 15 체크: §5 격리 2·§10 불변식/경계 7·§14 격리 6)
  - §10 저장소 응답 계약 엄격 검증: 정상 계약 5개 경로 통과, Lily 재현 4종 포함 계약 위반
    **33종 × 5개 경로(4개 라우트 + split)** 모두 fail-closed·공급자 0, `redirect:'error'`,
    요청 4필드(p_now 없음), 정상 거부 4종(한도 하향 후 초과 카운터 포함) 429.
    FIX-02 추가: `global_count < user_count` 위반 4종(허용 `20/1`·`30/29`, `user_daily_limit` `30/10`·`35/34`)
    차단, `global_count == user_count` 경계 2종(`allowed` 20/20 → 200, `user_daily_limit` 30/30 → 429) 통과,
    `reserve()` 직접 호출로 Lily 재현 `{allowed:true,user_count:20,global_count:1}` → `store_invalid` 확인.
  - §11 스위치 미설정·빈 값·오타(`onn`)·`off`·`ONN` 5개 경로 차단, 오프라인 테스트 우회는
    비운영에서만 5개 경로 허용·저장소 0, 운영 표시 7종(`VERCEL`, `VERCEL_ENV`, `NODE_ENV=production`,
    `CF_PAGES`, `NETLIFY`, `AWS_LAMBDA_FUNCTION_NAME` 등)에서 우회 거부·차단.
  - §12 SQL 정적: 노출 RPC 시그니처에 `p_now` 없음, `now()` 정본, 내부 함수 EXECUTE 4역할 회수,
    cleanup `p_keep_days < 1` 거부·`day < v_today` 조건 2곳·DB `now()` 기준·global→user 삭제 순서,
    claim global→user `FOR UPDATE` 순서, 롤백 SQL 새 시그니처 drop. TTL 경계는 **모의(합성)**
    — 실제 PostgreSQL 실행이 아니다.
  - §13 추가 방어: 실제 loopback 저장소 307 redirect 미추적(`otherPathHits=0`), 70 KiB 응답
    `Content-Length` 조기 차단, Content-Length 없는 스트림 상한 초과 시 `cancel()`·`store_oversize`,
    정상 2조각 스트림 통과, 저장소 응답 원문 마커가 로그·응답에 0.
  - §14 테스트 격리(FIX-02): 지연 요청 타임아웃 직후 `pending >= 1` → `reset()` 시 `epoch` +1 →
    `drain()` 뒤 이전 epoch 요청의 예약·카운터·로그 0, reset 후 새 버킷 첫 요청 카운터 1·두 번째 429,
    `txDelayMs` 직렬화 대기 중 reset 된 이전 epoch 요청은 상태 미변경(응답 503 fail-closed·AI 0),
    새 epoch 정상 요청은 200·예약 1. `§5` 타임아웃 블록도 같은 reset+epoch+drain 으로 격리.
    구 헬퍼(`31af3f2`) vs 신 헬퍼 대조 재현은 `results/repro_isolation.json`(구: reset 뒤 늦은 예약이
    버킷을 1로 오염 → 새 요청 카운터 2, 신: 오염 0 → 새 요청 카운터 1).
  - 합성 저장소: `tests/helpers/sec05b-store-server.cjs` — loopback HTTP 서버(실제 Supabase 아님).
    요청 처리를 직렬화한 "트랜잭션"(선택적 `txDelayMs`)으로 RPC 의 전역 행 `FOR UPDATE` 를 모사하고,
    요청 본문은 정확히 4필드만 허용(시각 인자 거부), 장애 모드(500·지연·깨진 응답·비JSON·redirect·
    oversize·임의 raw 응답)를 주입한다. 테스트 시간 주입은 이 합성 저장소의 `control({ nowMs })` 로만 한다.
  - 독립 worker: `tests/helpers/sec05b-worker.cjs` — `child_process.fork` 로 띄운 **별도 프로세스 2개**
    (부모와 다른 PID)가 같은 합성 저장소에 동시 요청. worker 2개 × 20건(총 40건, 트랜잭션 지연 5ms)에서
    member 한도 30 → 허용 30·429 10·공급자 호출 30·저장소 전역 최댓값 30. 전역 한도 10 동시성(서로 다른
    사용자 8+8) → 허용 10·`global_daily_cap` 6·공급자 호출 10.
  - 이는 **실제 분산 영속 저장소 실증이 아니다** — 실제 Supabase RPC·SQL 은 실행하지 않았다.
- 기존 8개 회귀(`HSE_AI_PERSISTENT_LIMIT=offline-test-only`): **570 통과 / 2 실패(기존 무관 2건)** — 실패 2건은
  `pr43_hse_ai_voc_exempt_multiturn.test.mjs` 의 `js/shell.js` `BAR_ROOM_TOP`·`BAR_GAP` 정적 단언으로,
  기준 커밋 `26bf9e2` 과 이전 SEC-05A head `2e22597` 에서도 동일하게 실패하던 기존 항목이다.
  이번 변경으로 생긴 새 실패는 0건이다. 합계 825 통과 / 2 실패.
- 합성 테스트 값만 사용(`*.test`, `sec05b-test-*`, UUID `00000000-0000-4000-8000-…`). 실제 회원 정보·키 없음.
- 민감정보 스캔 결과는 협업 저장소 `results/sensitive_scan.json` 참고.

---

## 8. 미검증·한계·남은 승인

- **실DB 미실행·SQL `now()` 미검증 유지**: SQL 초안(`docs/sql/sec05b_ai_rate_limit.sql`)은 실제 Postgres·PostgREST 에서 실행해
  보지 않았다. 이 환경에는 PostgreSQL 서버 바이너리(`postgres`/`initdb`)가 없고 `psql` 클라이언트만
  있어 로컬 격리 PG 도 띄울 수 없었다. 따라서 DDL 은 **정적 검사 + JS 모의 TTL 경계**까지만 검증했고,
  자정 경합·잠금 순서 동작·`p_now` 주입 경계의 실제 엔진 동작은 **미검증**이다.
  - 특히 **`now()` 는 문장이 아니라 트랜잭션 시작 시각 기준**이다. `hse_ai_limit_claim` 이 `now()` 를 호출하는
    트랜잭션이 자정을 넘겨 길게 끌리면 그 트랜잭션 안의 일자·`retry_after_sec` 계산이 전날 시각으로 남는
    자정 경합은 **실PG 미검증으로 유지**한다. 실제 PG 가 없는 상태에서 상한·정리·잠금이 완전 종결됐다고 선언하지 않는다.
  - **후속 격리 PG 테스트 항목(미실행)**: ① 긴 트랜잭션이 자정(KST 00:00)을 넘기는 자정 지연 경합(`claim_at` 시각 주입으로
    경계 재현 포함) ② TTL `cleanup` 과 동시 `claim` 의 잠금 경합(global→user 순서·현재일 삭제 불가·`p_keep_days` 경계)
    ③ 동시 다중 세션에서 상한 초과 0·행 잠금 순서 ④ `anon/authenticated/service_role` EXECUTE 권한 전수.
    이 항목들은 실제 격리 PostgreSQL 에서만 검증하며, 완료 전까지 SEC-05B SQL 은 오프라인 초안 상태다.
- **SEC-05A+05B 오프라인 합격은 실제 분산 저장소·실DB·운영 규정·SEC-06/SEC-13/14 검증이
  아니므로 SEC-05/G-02/출시 승인 선언이 아니다.**
- **실분산 실증 아님**: 테스트의 합성 저장소는 단일 프로세스 직렬화 서버다. 실제 Supabase 행 잠금·RPC
  지연·PostgREST 오류 형식·동시 부하는 미검증이다.
- **프록시 신뢰 경계·canonical origin 배포 설정**은 SEC-05A 와 같이 미검증으로 유지한다.
- **분당 버스트 한도**는 기존 `RL.guard` 의 인스턴스 메모리 한도(공유 안 됨)가 그대로다.
  기존 메모리 전역 상한은 `503 daily_cap_reached`, 새 영속 전역 한도는 `429 global_daily_cap` 으로
  상태 코드가 다르게 공존한다(둘 다 활성 시 메모리 상한이 먼저 걸릴 수 있음 — 운영 설정 주의).
  영속 한도는 **일일 요청 수 상한**이며 공급자 호출 수·토큰·비용 상한이 아니다(§5).
- **일일 버킷은 4개 AI 엔드포인트 공통 1개**다(엔드포인트별 분리 한도 없음). BYOK 요청도 한도를 소모한다.
- **service_role 키**를 RPC 호출에 쓴다. 테이블 권한은 회수했지만 키 자체는 광범위한 권한을 가진
  서버 전용 비밀이다(환경에만 보관, 유출 시 회전). 전용 최소권한 키는 후속 개선.
- **정리 스케줄 미설정**: `hse_ai_limit_cleanup` 을 pg_cron 등에 등록하기 전까지 TTL 정리는 수동이다.
- **비용·승인**: 추가 비용 0원(기존 Supabase 무료·기존 Vercel). 실제 활성화·DDL 적용·운영 한도 수치는
  책임자 승인 사항이며 이번 작업에서 변경하지 않았다.
- 함께 손대지 않은 것: 운영 DB/Auth/Vercel/Cloudflare 환경·권한·리소스·결제·키·배포·`main`, 공개 저장소 push/PR.

---

## 9. 변경 파일 (1차 SEC-05B 대비 보완 포함)

신규(1차):
- `api/_limit.js` — 영속 한도 모듈(설정 검증·HMAC 해시·RPC 호출·fail-closed 응답)
- `tests/ai-limit-sec05b.test.mjs` — SEC-05B 테스트(1차 138 → FIX-01 240 → FIX-02 255 체크)
- `tests/helpers/sec05b-store-server.cjs` — 공유 합성 저장소(HTTP·원자 직렬화·장애/계약 주입)
- `tests/helpers/sec05b-worker.cjs` — 독립 worker 프로세스(공급자 스텁·동시 실행)
- `docs/security-ai-limit-sec05b.md` — 이 문서
- `docs/sql/sec05b_ai_rate_limit.sql` — DDL 초안(테이블·노출 RPC·소유자 전용 시각 주입 내부 함수·정리 함수·최소 권한)
- `docs/sql/sec05b_ai_rate_limit_rollback.sql` — 되돌리기 SQL

수정(1차):
- `api/hse-agent.js` — question 검증 뒤·공급자 호출 전 `L.reserve()`, 익명 스위치 무력화, 내장 검색 대체
- `api/jsa-analyze.js` — split·일반 분석 각각 입력 확인 뒤 `L.reserve()`, 503/429 종료
- `api/jsa-upgrade.js` — 입력 확인 뒤·BYOK/공급자 전 `L.reserve()`
- `api/jsa-standard-analyze.js` — 입력 확인 뒤·BYOK/공급자 전 `L.reserve()`
- `api/_ratelimit.js` — `maskIp` 를 `_guard.js` 공통 `net.isIP` 마스킹으로 통일(관리자 인증 로그 포함)
- `api/_guard.js` — 머리말 주석의 SEC-05B 안내 갱신(동작 변경 없음)

보완(FIX-01, 위 파일 내 수정):
- `api/_limit.js` — 저장소 응답 계약 엄격 검증(1행 배열·7필드·엄격 정수·한도 일치·일관성), 기본
  fail-closed 스위치·오프라인 테스트 전용 우회/운영 거부, `p_now` 제거, `redirect:'error'`·64 KiB 응답 상한·
  스트림 cancel·원문 로그 금지
- `api/hse-agent.js` — `L.enforced()` 로 익명/외부 AI 차단 기준 변경(주석 포함)
- `docs/sql/sec05b_ai_rate_limit.sql` — 노출 RPC 시각 인자 제거(`now()` 정본)·소유자 전용 내부
  함수 `hse_ai_limit_claim_at`, cleanup `p_keep_days >= 1`·`day < v_today`·global→user 잠금 순서
- `docs/sql/sec05b_ai_rate_limit_rollback.sql` — 새 함수 시그니처 drop·fail-closed 기본 명시
- `tests/ai-limit-sec05b.test.mjs`, `tests/helpers/sec05b-store-server.cjs` — 보완 회귀·계약·경계 테스트

보완(FIX-02, 위 파일 내 수정):
- `api/_limit.js` — `validateClaimRow()` 에 불변식 `global_count >= user_count` 추가(허용·`user_daily_limit`
  거부 모두, 어긋나면 `store_invalid` fail-closed)
- `tests/helpers/sec05b-store-server.cjs` — `reset()` 마다 `epoch` 증가 + 요청별 epoch 캡처로 이전 epoch
  지연 요청의 상태 변경 차단(409 `stale_epoch`), `pending` 카운터와 `drain()` 배리어(임의 sleep 없음)
- `tests/ai-limit-sec05b.test.mjs` — §5 타임아웃 블록을 reset+epoch+drain 으로 격리, §10 불변식 위반 4종·경계 2종
  추가, §14 테스트 격리 회귀(지연 요청 타임아웃·txDelay 대기 중 reset·drain)
- `docs/sql/sec05b_ai_rate_limit.sql` — 머리말에 `now()` 트랜잭션 시작 시각 한계·실DB 미검증 명시(동작 변경 없음)
- `docs/security-ai-limit-sec05b.md` — 불변식·타임아웃 뒤 늦은 예약·테스트 격리·SQL `now()` 미검증·후속 격리 PG 테스트 항목
