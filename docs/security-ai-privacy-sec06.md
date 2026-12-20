# SEC-06 — AI 전송 개인정보 서버 재검증 · 원본 우회 차단 (오프라인/개발 패치)

- 이슈: `sminkijjang/HSE-Hub-AI-Collaboration#20` (`task_id: HSE-P2-SEC06-001`)
- 범위: **OFFLINE / DEVELOPMENT PATCH ONLY** — 공개 저장소 push/PR·main·운영 DB/환경변수·배포 0, 실제 AI/BYOK 호출 0, 비용 0원
- 기준 커밋: `bdd230c561c4e9c491ddc6bc1cf24e1dae8342b8` (base `main` `c1e4b7314e14a548ac142279282456b629e2512f`, SEC-05A/05B 포함)
- 작업 브랜치(로컬): `sec/issue-20-sec06-privacy-guard`

---

## 1. 목적과 원칙

브라우저의 가림(`js/jsa-redact.js`)만으로는 외부 AI로 보내는 원본을 막을 수 없다.
클라이언트가 보내는 `redaction.applied` / `maskedCount` / `byCategory` 는 위조·누락·엔진 실패가
가능하므로 **서버가 최종 판정**한다.

- **공통 개인정보 전송 가드 `api/_privacy.js`** 를 4개 AI 엔드포인트
  (`hse-agent`, `jsa-analyze`, `jsa-upgrade`, `jsa-standard-analyze`) 모두에서
  외부 AI/BYOK 및 모든 폴백·헤지드 호출보다 먼저, **SEC-05B `L.reserve()`(quota 예약) 보다 먼저** 실행한다.
  → 개인정보·이미지로 차단된 요청은 quota를 소모하지 않는다.
- **클라이언트 플래그 불신**: `api/_privacy.js` 는 `redaction` 필드를 읽지 않는다.
  실제로 브라우저가 치환한 표식(`[연락처]`·`[사업장]`·`[작업책임자]` 등)으로 원문이 사라진 값만 통과한다.
- **불확실 = 차단(Fail-Closed)**: 검출·검증 중 예외, 미지 라우트, 형식 위반은 모두 422.
- **응답·로그 원문 0**: 422 응답은 `ok/error/code/categories/message` 만 반환한다.
  원문·매칭 문자열·이미지 바이트·BYOK 키는 응답·로그 어디에도 남기지 않는다.
  로그는 `[privacy] ai transmission blocked {route, code, categories, imageCheck}` 만 남긴다.
- SEC-05A(JWT·role·origin·본문 검증)와 SEC-05B(영속 quota)는 그대로 보존한다.
  공개 내장 검색(비-AI)은 유지된다.

---

## 2. 실행 순서

### 공통 AI 4종 (POST)
`G.enter` → `RL.guard` → (본문 크기) → `G.authorize` → 본문 읽기 → `G.validate` →
엔드포인트별 입력 확인(400/413) → **`P.inspect(route, body)`** → (통과 시) `L.reserve()` → 기존 처리.

### hse-agent (GET 포함)
- `P.inspect('hse-agent', body|{question})` 는 **GET·POST, 외부 AI 허용 여부와 무관하게** 질문·history를 먼저 검사한다.
  차단 시 422 · 외부 호출(공급자·BYOK·실시간 조회) 0 · quota 0.
- **GET 외부 AI 제한**: `GET /api/hse-agent?q=…` 의 쿼리 원문은 URL 에 실려 접속·프록시 로그에 남을 수 있다.
  따라서 GET 은 **내장 검색만** 수행하고 외부 AI(및 BYOK)를 호출하지 않는다(`llm.reason = 'ai_requires_post'`).
  AI 상세 답변은 POST 본문으로만 받는다. GET 응답에는 `Cache-Control: no-store` 가 유지된다.
  서버 코드는 질문 원문을 로그에 남기지 않는다(`_guard.logDenied` 는 route/reason/마스킹 IP 만 기록).

---

## 3. 텍스트 — 실제 전송 값 화이트리스트 + 서버 2차 검출

### 3-1. 화이트리스트 (`collectSentTexts`)

실제로 외부 공급자 프롬프트에 들어가는 값만 모은다(본문 전체를 훑지 않으므로 `userKey.apiKey` 는 포함되지 않는다).

| 라우트 | 검사 대상(실제 전송 값) |
|---|---|
| `hse-agent` | 질문(최대 300자), history 최근 10턴×700자(normalizeHistory 와 동일 범위) |
| `jsa-analyze` split | 문서 추출 원문 `sourceText/text`(60,000자), splitPrompt 가 쓰는 meta 4필드(`site`·`process`·`dept`·`date`) |
| `jsa-analyze` 일반 | `buildPrompt` 가 쓰는 meta 13필드(각 600자), `eval` 규칙의 모든 문자열 값, 사진 파일명(`safeName`) |
| `jsa-upgrade` | 원문 `text`(40,000자), `buildPrompt` 가 쓰는 meta 4필드(`docTitle`·`process`·`equipment`·`site`), 문서 이미지·현장 사진 파일명 |
| `jsa-standard-analyze` | 문서 본문 `text`(30,000자) |

- 전송되지 않는 meta 확장 필드·`redaction`·`userKey.apiKey`·`frameTimestamps` 원시 값은 검사 대상이 아니며(화이트리스트) 그대로 전송되지도 않는다.
- 파일명은 서버가 공급자에게 붙이는 형태(`safeName` — 60자, 경로문자 치환)로 검사한다.

### 3-2. 정규화

1. 유니코드 NFKC(전각 숫자·기호 → 반각, `㈜`→`(주)` 등)
2. 제로폭·보이지 않는 문자 제거(`U+200B–200F`, `U+202A–202E`, `U+2060–206F`, `U+FEFF`, `U+00AD`, `U+3164` 등)
3. 각종 대시·마이너스(`‐‑‒–—―−`) → `-`, NBSP → 공백, 연속 공백 축소

### 3-3. 검출 규칙 (유형 코드)

| 코드 | 예 |
|---|---|
| `rrn` | 주민/외국인등록번호 `900101-1234567` · `900101 1234567` · `9001011234567` (앞 6자리 생년월일 타당성 확인), 라벨 `주민등록번호:` |
| `biz_no` | 사업자등록번호 `123-45-67890`, 라벨 `사업자번호:` |
| `corp_no` | 법인등록번호 `110111-0001234`(주민번호 형태로 분류되지 않은 6-7), 라벨 `법인번호:` |
| `card_no` | `4111-1111-1111-1111` · `4111 1111 1111 1111` · 16자리 연속, 라벨 `카드번호:` |
| `account_no` | `110-123-456789` 등 3덩이 이상·숫자 10~20자리(날짜·전화·사업자·법인·카드 형태 제외), 라벨 `계좌번호:` |
| `phone` | `010-1234-5678` · `01012345678` · `02-123-4567` · `051-123-4567` · `+82 10-1234-5678` · `(02) 123-4567`, 라벨 `연락처:` |
| `email` | `synthetic@example.invalid`, 라벨 `이메일:` |
| `name` | 라벨 `성명/작성자/검토자/승인자/작업책임자/책임자/담당자/대표자/직위/직급:` 값, 직함이 붙은 3글자 이름(성 1자+이름 2자+`부장/차장/과장/…/책임자/담당자`), `owner`(작업책임자) 필드의 비표식 값 |
| `workplace` | 라벨 `회사/회사명/사업장/사업장명/공장명/법인명:` 값, 법인 형태(`(주)`·`(유)`·`주식회사`·`유한회사`·`Co., Ltd`·`Inc.`·`Corp.`·`LLC`), `site`(사업장) 필드의 비표식 값 |
| `dept` | 라벨 `부서/소속:` 값, `dept` 필드의 비표식 값 |
| `signature` | 라벨 `서명:` 값 |
| `address` | 라벨 `주소:` 값 |
| `emp_no` | 라벨 `사번/사원번호:` 값 |

- 필드 맥락(`site`→`workplace`, `dept`→`dept`, `owner`→`name`): 해당 칸은 프롬프트에서 `사업장:`·`작업부서:`·`작업책임자:` 라벨로 전송되므로, 값이
  클라이언트 마스킹 표식(`[사업장]`·`[담당부서]`·`[작업책임자]`)이 아니면 원래 값이 새는 것으로 본다.
- 라벨 값이 `[이름]` 같은 표식이거나 `없음`·`해당 없음`·`-`·`N/A` 이면 통과(실제로 이미 가려진 자리).

### 3-4. 오탐 방지

정상 산업안전 수치·법령·날짜는 검출하지 않는다(테스트 §0에서 23건 검증):
`산업안전보건법 제36조`, `TLV-TWA 500 ppm`, `2026-12-20`, `2026-12-20 14:30`, `220V`, `0.05 mg/m3`,
`제2026-1-1354호`, `메탄 16%, 산소 18%`, `방유제 용량 110%`, `안전책임자·안전담당자`, `산업안전기사` —
날짜형(`YYYY-MM-DD`, `YYYY-MM-DD-001` 등)은 계좌번호·법인번호 규칙에서 제외한다.

### 3-5. 미탐·한계 (과장 금지)

정규식·규칙 기반 검출은 **자유 텍스트의 기업 기밀·개인정보를 완전하게 검출한다고 주장하지 않는다.**
- 직함·라벨이 없는 자유 텍스트의 이름, 사용자가 지정하지 않은 회사명·제품명, 문맥상의 사업장 정보 등은 미탐될 수 있다.
- 공급자 정책(SEC-13/14)이 검증되지 않은 상태이므로, 서버가 탐지하지 못했다고 해서 무학습·ZDR·비식별을 보장하지 않는다.
- 이 모듈은 그런 데이터를 "안전하다"고 판정하는 것이 아니라, **규칙에 걸리는 민감 원문과 모든 이미지의 외부 전송을 보수적으로 차단**하는 2차 방어선이다.

---

## 4. 이미지·스캔 문서·영상 프레임 — Fail-Closed

### 4-1. 판단 근거

현재 Node 서버리스 런타임에는 네트워크 없이 이미지 픽셀의 얼굴·개인정보 글자·서명 가림을 검증할
온디바이스 OCR/얼굴/서명 판별 엔진이 없다. 클라이언트가 보내는 `maskedCount`·`applied`·`masked` 같은
값은 위조할 수 있으므로 전송 승인의 근거가 될 수 없다.
→ **이미지가 하나라도 있으면 외부 AI 전송을 하드 차단한다(422).**

### 4-2. 서버 측 이미지 검증 (`inspectOneImage` / `inspectImages`)

차단 전에 이미지 자체는 서버에서 검증한다(그 결과는 422의 유형 코드에만 반영).

- 허용 MIME: `image/jpeg`·`jpg`·`png`·`webp`·`heic`·`heif` (그 밖은 `invalid_image_data` / `mime_not_allowed`)
- base64 엄격 디코딩(알파벳·길이·재인코딩 일치) — 실패 시 `base64_invalid`
- 매직바이트·컨테이너 파싱: JPEG(SOI/SOF/EOI), PNG(IHDR/IEND), WebP(RIFF/WEBP·VP8/VP8L/VP8X), HEIF(`ftyp` 브랜드·`ispe` 치수)
- 치수·픽셀 상한: 한 변 12,000px, 총 25,000,000px 초과 시 `pixel_limit`
- 메타데이터 검출·제거(JPEG EXIF/XMP/Photoshop/COM, PNG eXIf/tEXt/iTXt/zTXt/tIME, WebP EXIF/XMP) 후
  제거본을 다시 파싱해 메타데이터 잔존·손상이 없으면 통과, 아니면 `metadata_verify_failed`
  (HEIF 는 메타데이터 재작성이 복잡해 제거 미지원 · 외부 전송은 차단)

검증을 통과해도 전송은 승인하지 않는다: `code = image_external_transfer_blocked`,
`imageCheck = server_verification_unavailable`.
검증 실패도 같은 422 로 차단한다: `code = invalid_image_data`(사유 코드만).

### 4-3. 대체 흐름 (기능 보존)

- **이미지 없이 가려진 텍스트만으로 분석**하는 요청은 정상 처리된다.
  - `jsa-analyze`: 작업명·작업개요 등 meta + eval 규칙 텍스트만 (사진 없이) 분석
  - `jsa-upgrade`: 붙여넣은 문서 원문 텍스트만으로 진단·개선
  - `jsa-standard-analyze`: 문서에서 추출한 본문 텍스트만으로 규칙 추출
  - `hse-agent`: 질문·history 텍스트 (이미지 기능 없음)
- UX:
  - `jsa.js` — 422 `privacy_image_blocked` 안내 + **[사진 빼고 텍스트만으로 분석]** 버튼(`JSA.retryTextOnly`).
    `jsa-upgrade` 는 **[이미지 빼고 원문만으로 진단]** 버튼(`JSA.retryUpgradeTextOnly`).
  - `jsa-eval.js` — **[이미지 없이 텍스트만으로 분석]** 버튼(`JSAEval.retryStandardTextOnly`).
  - `jsa-p45.js`(영상) — 프레임 이미지 하드 차단 안내 + 작업정보·텍스트 대체 안내.
  - 텍스트 개인정보 422(`privacy_blocked`)는 감지 유형(코드·한글 라벨)만 표시하고 원문은 표시하지 않는다.
  - `agent.js` — 422 개인정보 차단은 "다시 시도" 버튼을 숨기고(같은 질문은 계속 차단) 유형 코드만 표시.
- 이미지가 없는 정상 요청에는 비어 있지 않은 가림 건수(`maskedCount>0` 등)를 요구하지 않는다.

### 4-4. 브라우저 가림 Fail-Closed (클라이언트)

- `js/jsa-redact.js`: `maskDataUrl` 결과에 항상 `engine`·`faces`·`text`·`textError`·`error` 를 싣는다.
  얼굴 엔진 `none` → `face_unavailable`, OCR 미가용/스캐너 없음 → `ocr_unavailable`, 예외 → `mask_failed`.
  `detectText`: 텍스트 가림이 꺼져 있을 때만 `text_off`, 스캐너가 없거나 꺼져 있으면 `ocr_unavailable`.
- `js/jsa.js`: 사진 업로드 시 `maskGate` 를 기록한다(가림 결과가 확인된 경우에만 `verified:true`).
  엔진 실패·OCR 미확인·가림 해제 상태의 사진은 `imageGate` 에서 걸러 **요청에 싣지 않는다**.
  `maskMetaForSend`·`maskTextForSend`·`maskFreeTextForSend` 는 엔진 없음(`no_engine`)·예외(`mask_failed`)·
  가림 해제(`redaction_off`) 시 원문을 돌려주지 않고 전송을 중단한다.
  기존 `confirm()` 으로 "그대로 전송"하던 경로(문서 이미지·표준 문서 이미지)를 제거했다.
- `js/jsa-p45.js`: 프레임 가림도 `maskGate` 를 기록하고 미확인 프레임은 전송하지 않는다.
  (이전에는 얼굴 가림이 꺼져 있으면 글자 가림까지 건너뛰던 경로도 함께 정리.)
- `js/jsa-eval.js`: 텍스트 가림 예외를 무시하던 fail-open 경로 제거, 표준 문서 이미지 가림 실패 시
  이미지를 빼고 텍스트만 전송(텍스트 40자 미만이면 중단).

### 4-5. 향후 복원 조건

아래가 실증되기 전까지 이미지 외부 전송 차단을 해제하지 않는다(관리자 override 없음).

1. Node 서버리스(의존성 없는 오프라인)에서 얼굴·개인정보 글자·서명을 실제로 판별하는 검증 모듈이
   실측으로 확인됨(오탐/미탐 기준 포함).
2. 원본 대비 가림 검증(픽셀 차이·탐지 결과)이 테스트로 증명됨.
3. 공급자 계약(SEC-13/14) 검토와 함께 운영 정책이 승인됨.

---

## 5. BYOK · 폴백 · 헤지드

- 가드는 BYOK 분기와 Gemini→Groq→OpenRouter 체인(헤지드 포함)보다 앞에서 실행된다.
  개인정보·이미지로 차단되면 **어떤 공급자·BYOK에도 요청이 0건**이다(스텁으로 payload 바이트 0 확인).
- BYOK 키는 요청 하나의 인증에만 쓰인다. 프롬프트·본문·로그·응답에 넣지 않는다.
  `api/_byok.js` 의 Gemini 호출은 키를 URL 쿼리(`?key=`)에서 제거하고 **`x-goog-api-key` 헤더**로만 보낸다
  (쿼리 키는 접속·프록시 로그에 남을 수 있음). 다른 공급자는 기존처럼 `Authorization: Bearer` 헤더.
- BYOK 여부와 무관하게 정책 우회는 불가하다.

---

## 6. 데이터 경계

- 공급자 정책 SEC-13/14 가 미검증(무료 티어) 상태이므로 민감·실사업장 데이터 전송을 차단하는 경계다.
- 이 모듈은 무학습·ZDR·비식별을 보장한다고 선언하지 않는다.
- 민감 데이터 원문·업로드 바이트·키·토큰·PII 는 로그·저장·응답에 남기지 않는다(오류 사유 코드·유형 코드만).
- 브라우저 원본(작업정보·사진)은 화면·PDF·저장 문서에만 남고 전송 사본에만 가림이 적용된다(기존 기능 유지).

---

## 7. 기능 영향 (계약 변경)

| 항목 | 변경 전 | 변경 후(SEC-06) |
|---|---|---|
| 이미지 있는 `jsa-analyze`·`jsa-upgrade`·`jsa-standard-analyze` | 외부 AI로 이미지(가림본) 전송 | **422 하드 차단** · 텍스트만으로 재분석 버튼 |
| 텍스트 개인정보가 든 질문·문서(원문 그대로) | 외부 AI로 전송 | **422 차단**(유형 코드만) · quota 0 |
| `hse-agent` GET + 로그인 | 외부 AI 호출 가능 | 내장 검색만(`ai_requires_post`) · POST 로 AI |
| `hse-agent` GET/POST 개인정보 질문 | 내장/AI 처리 | **422 차단** |
| BYOK Gemini | URL `?key=` | 헤더 `x-goog-api-key` |
| 문서·표준 이미지 가림 실패 시 | 확인 대화상자 후 "그대로 전송" 가능 | 전송 차단(이미지 제외 · 텍스트만) |
| 개인정보 없는 정상 텍스트 | 200 + 공급자 호출 | 변동 없음(200 + 공급자 호출) |
| 공개 내장 검색·비-AI 공개 API | 유지 | 유지 |

---

## 8. 검증 (오프라인, Node v22.14.0)

- 신규 `tests/ai-privacy-sec06.test.mjs`: 아래 0~8절 전 항목.
- 기존 회귀:
  - `tests/ai-limit-sec05b.test.mjs`: 254/255 통과 — 실패 1건은 의도된 계약 변경(SEC-05B 테스트가
    합성 전화번호가 든 질문으로 hse-agent 200을 기대하던 '정상 허용 2건' 체크 → 이제 422).
  - `tests/ai-guard-sec05a.test.mjs`: 247/256 — 실패 9건은 프레임 이미지가 든 요청의 200 기대 → 이제 422 이미지 차단.
  - `tests/jsa-ai-budget.test.mjs`: 5/20 — 이미지(영상 프레임)로 AI 체인 시간예산을 검사하던 테스트 → 이제 이미지 차단으로 공급자 호출 0(의도).
  - `tests/jsa-upgrade-budget.test.mjs`: 0/10 — 현장 사진으로 헤지드 시간예산 검사 → 이미지 차단(의도).
  - `tests/security_hotfix_test.mjs` 63/63 · `tests/jsa-multi-hazards.test.mjs` 14/14 ·
    `tests/pr18_…` 96/96 · `tests/pr19_…` 54/54 · `tests/pr43_…` 57/59(기존 `js/shell.js` 2건, 기준과 동일).
  - 브라우저: `tests/jsa-redaction.test.mjs` 63/66(실패 3건 기준 커밋과 동일 — 기존 배지 문구·토스트·영상 meta 기대),
    `tests/jsa_privacy_check.py` 26/27(콘솔 404 1건 기준과 동일), `tests/jsa_textmask_real_photo_check.py` 통과(가림 0곳).

---

## 9. 미검증

- 실제 공급자(Gemini/Groq/OpenRouter/OpenAI) 계약·정책(SEC-13/14)과 실데이터 전송 적합성 — 미검증(오프라인 스텁만).
- 운영 DB·Supabase 실환경·Vercel 배포 환경의 동작 — 미검증(합성 loopback 저장소·합성 JWT만).
- 실제 HEIC/HEIF 기기 파일의 치수 파싱 — 합성 ftyp/ispe 로만 확인.
- 서버 측 온디바이스 이미지 판별(얼굴·글자·서명) — 현 런타임에서 불가능/미확정으로 판단, 차단 유지.
- 브라우저 실공급자 E2E(실제 서버 422 응답 후 UI 대체 흐름 클릭까지) — 오프라인 스텁 테스트로만 확인.

---

## 10. 롤백

- **운영 보안이 약해지는 기본 롤백(= SEC-06 패치 되돌리기)은 금지한다.** 되돌리면 이미지·원문 개인정보가
  다시 외부 공급자·BYOK로 전송된다.
- 안전한 차단 상태로의 운영 롤백: 환경변수 `HSE_AI_PERSISTENT_LIMIT` 을 제거(또는 `on` 이 아닌 값)하면
  SEC-05B fail-closed 로 외부 AI 전체가 차단된다(JSA 3종 503 · hse-agent 내장 검색 대체 · 공급자 호출 0).
  또는 공급자 키(`GEMINI_API_KEY`·`GROQ_API_KEY`·`OPENROUTER_API_KEY`)를 제거한다.
- 긴급 우회 스위치·관리자 override 는 두지 않는다(필요 시 별도 승인·검증 과제).
