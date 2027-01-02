# SEC-06 — AI 전송 개인정보 서버 재검증 · 원본 우회 차단 (오프라인/개발 패치)

- 이슈: `sminkijjang/HSE-Hub-AI-Collaboration#20` (`task_id: HSE-P2-SEC06-001`)
- 범위: **OFFLINE / DEVELOPMENT PATCH ONLY** — 공개 저장소 push/PR·main·운영 DB/환경변수·배포 0, 실제 AI/BYOK 호출 0, 비용 0원
- 기준 커밋: `bdd230c561c4e9c491ddc6bc1cf24e1dae8342b8` (base `main` `c1e4b7314e14a548ac142279282456b629e2512f`, SEC-05A/05B 포함)
- 작업 브랜치(로컬): `sec/issue-20-sec06-privacy-guard`

> **2026-12-21 운영 반영 — 제품 결정: 사진·영상 유지**
> 대표(사용자)가 "사진·영상 유지"를 결정함에 따라, 운영 코드에서는 **이미지 하드 차단(422)과
> 클라이언트 가림 관문 차단을 제거**하고 **텍스트 개인정보 전송 가드만** 유지한다.
> 사진·영상 JSA 분석은 기존처럼 브라우저 로컬 가림/모자이크(기본 켜짐·엔진 실패 시 기존처럼
> 확인 절차)를 거쳐 외부 AI로 전달된다. 아래 §1~§12는 오프라인 검증 당시(이미지 차단 포함)의
> 기록이며, **운영 동작의 정본은 §13**이다.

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

---

## 11. FIX-01 — 릴리 독립 검증 보완 4건 (2026-12-20, `HSE-P2-SEC06-FIX-01`)

기준 `ddb263d26f27cc3af051d00f623d375f75916ff1` 위의 증분 패치. 범위·비용·금지 사항 동일(OFFLINE / DEVELOPMENT PATCH ONLY).

### DEF-SEC06-01 — 임의 한글 대괄호를 마스킹 표식으로 인정하던 문제
- `BENIGN_LABEL_VALUE_RE` 에서 `\[[가-힣]+\]` 제거 — `[홍길동]` 같은 임의 대괄호 값은 표식이 아니다.
- 승인 표식은 `PLACEHOLDER_RE` 의 정확한 토큰만 허용(`[이름]`·`[사업장]` 등 클라이언트 치환 토큰 + `[이름 가림]` 형태의 고정 어휘 + 선택적 ` 가림`). 무해 값은 `없음·해당 없음·미정·N/A·-` 뿐.
- `PII_LABEL_RES` 를 전역(`g`) 매치로 바꿔 **라벨의 모든 등장**을 검사하고, 라벨 값은 구분자(줄바꿈·`,` `;` `|` `/`) 전까지 **전체**를 잡아 전체가 승인 표식/무해 값일 때만 통과시킨다(예: `성명: [이름] 홍길동` 차단, 문장 끝 마침표 `[이름].` 는 통과).

### DEF-SEC06-02 — eval 원시 입력 재귀가 수집 한도를 소진해 실제 전송 필드를 건너뛰던 문제
- `collectAllStrings` 원시 재귀 삭제. 평가 기법(eval) 정규화·프롬프트 블록 생성(`readEvalRules`·`buildEvalBlock`)을 **`api/_eval-rules.js` 한 곳**으로 분리해 `api/jsa-analyze.js`(실제 전송)와 `api/_privacy.js`(검사)가 **같은 함수**를 쓴다.
- 검증 대상은 실제로 시스템 프롬프트에 들어가는 `buildEvalBlock(readEvalRules(body.eval))` 문자열 그대로 — 미사용 확장 데이터는 수집하지 않으며 전송 데이터와 검증 대상이 어긋나지 않는다.
- 전송 값 수집 상한(`MAX_SENT_ENTRIES=200`) 초과·수집 실패·검사 예외는 `privacy_check_failed`(422) fail-closed.

### DEF-SEC06-03 — 숫자→문자열 변환은 되는데 수집은 문자열만 검사하던 문제
- `api/_eval-rules.js` `trimStr` 는 **문자열만** 다룬다(숫자·불리언·객체를 문자열로 바꾸지 않음). `evalTypeError(raw)` 로 스키마 타입 위반(문자열 자리에 숫자·객체, 불리언 자리에 문자열, 배열·문자열 상한 초과 등)을 판별하고, 위반이면 불확실 = fail-closed 422 `privacy_check_failed`(공급자 0 · quota 0 · 원문 0).
- 정규화 결과(`buildEvalBlock`)를 그대로 검사하므로 문자열 `eval.name` 의 개인정보도 동일하게 차단된다. `columns` 는 실제 프롬프트에 전송되지 않아 차단 사유로 삼지 않는다(화이트리스트 원칙 유지).

### DEF-SEC06-04 — JSA 사진별 일괄 분석의 가림 검증 상태 누락 · 조용한 사진 제외
- `js/jsa.js` `batchAnalyzePhotos` 의 `photo` 객체가 `maskGate`·`regions`·`masked`·`keptCount`·영상 메타를 복사한다.
- `batchRequest` 의 `imageGate` 실패 시 사진을 조용히 빼고 텍스트로 보내지 않는다 — 요청 0, 항목은 오류 상태(`image_transfer_blocked`, "사진이 빠진 텍스트 분석으로 자동 전환하지 않았습니다"), 카드에 오류 표시.
- 서버 422 `privacy_image_blocked` → 항목은 완료가 아니라 오류(이미지 제외 안내)로 표시.
- 단건 `analyze`·`runUpgrade`·표준 문서(`jsa-eval.js`)의 클라이언트 가림 관문 실패 시에도 원본을 보내지 않고 명시적으로 차단. 텍스트 대체는 **충분한 입력**(JSA: 작업명, 업그레이드·표준 문서: 원문 40자 이상)이 있을 때만 **버튼(명시적 선택)** 으로 실행한다.
- 텍스트 대체 결과는 `state.ai.textOnly`·`doc.basis='text'` 로 기록하고 각 행의 근거를 「입력정보 기반」으로 유지, 결과 상태·안내 상자·AI 메타·일괄 카드·출력 양식(`formHtml`)·PDF 인쇄 모델/꼬리말(`jsa-pdf.js`)·Excel(`buildFromScratch`)에 "사진·이미지 제외 — 입력정보(텍스트)만으로 분석" 안내를 남긴다. 영상 프레임(`jsa-p45.js`)은 프레임 전용 흐름으로 명시적 차단(텍스트 대체 불가).
- 이미지 없는 정상 일괄·문서·JSA 흐름은 그대로 보존(이미지 없는 정상 분석 200 — FIX-02에서 무이미지 정상 분석도 `basis='text'` 로 일관 기록하도록 보완).

### budget 테스트 분리 회귀 (실패 삭제·기대값 변경 아님)
- `tests/jsa-ai-budget.test.mjs`: A 이미지 차단 계약(프레임 8·6·5장·유효 JPEG·상세 모드 → 422 privacy_image_blocked · 공급자 0 · 0바이트/0초) + B 정상 텍스트 요청 기반 시간예산·헤지드·3단 폴백·BYOK·실패 계약 + C 정적 상수.
- `tests/jsa-upgrade-budget.test.mjs`: A 이미지 차단 계약(사진 3장·유효 JPEG 현장 사진·문서 이미지 → 422 · 공급자 0) + B 정상 텍스트 요청 기반 회귀(BYOK 포함).
- 결과: `jsa-ai-budget` 5/20 → **29/29**, `jsa-upgrade-budget` 0/11 → **18/18**.

### FIX-01 검증 결과 (Node v22.14.0, 오프라인 스텁·loopback 저장소만 · 실 DB/AI 호출 0 · 비용 0원)
- 신규 `tests/ai-privacy-sec06-fix1.test.mjs` **37/37** (DEF-01~03 단위+엔드포인트: 422 · 스텁 공급자 0 · quota 0 · 응답/로그 원문 0).
- 신규 `tests/jsa-sec06-fix1-front.test.mjs` **44/44** (js/jsa.js·js/jsa-eval.js VM: DEF-04 일괄 카드·단건·업그레이드·표준 문서, 텍스트 대체·출력 안내).
- 기존 `tests/ai-privacy-sec06.test.mjs` **82/82** (eval 화이트리스트 기대 2건은 단일 경로·실제 전송 값 기준으로 정정).
- 기존 스위트 전후 동일(SEC-05B 254/255, SEC-05A 247/256, security 63/63, multi 14/14, PR18 96/96, PR19 54/54, PR43 57/59, 기존 `js/shell.js` 2건 분리).
- 브라우저: `jsa-batch.test.mjs` 기준 48/49 → **49/49**(`건마다 사진을 1장씩만 보냄` 복구), `jsa-redaction.test.mjs` 63/66(기존 실패 3건), `jsa_privacy_check.py` 26/27(콘솔 404 1건 기존).
- **사진·영상 JSA 기능 제한은 대표 승인 없이 운영 적용 금지.**

---

## 12. FIX-02 — 릴리 독립 검증 보완 3건 (2026-12-20, `HSE-P2-SEC06-FIX-02`)

기준 `06f6b417475b4f2faee053fde6c97f55c07200bd` 위의 증분 패치. 범위·비용·금지 사항 동일(OFFLINE / DEVELOPMENT PATCH ONLY · 공개 저장소 push/PR 0 · 운영 DB/DDL 0 · 실 AI 호출 0 · 비용 0원).

### DEF-SEC06-05 — JSA 무이미지 경로의 사진 관찰 오표시
- **정본은 실제 전송 이미지 수(`photosSent`)** 이다. `js/jsa.js` `applyResult(result, info, level, opts)` 가 `photosSent`(단건 analyze)·항목 사진 수(일괄)·`imagesSent`(업그레이드)를 받아 `doc.basis` 를 정한다.
  - `'photo'` = 실제 사진·이미지를 1장 이상 전송해 받은 AI 초안
  - `'text'` = 전송 이미지 0장(사진 미첨부 일반 텍스트 분석 · 파일 일괄 · 명시적 `retryTextOnly` · 이미지 없는 업그레이드)
  - `''` = AI 초안 아님(직접 입력·실패 폴백) 또는 출처 미상(레거시)
- `applyBasisToDoc` 이 `basis='text'` 초안의 **모든 행 evidence 를 「입력정보 기반」으로 고정**한다(모델이 사진 파일명을 써도 남지 않음).
- `renderNotes` 는 `basis==='photo'` 일 때만 「사진에서 확인된 사실」을 표시한다. `basis==='text'` 이면 안내 상자(텍스트 기반 분석 · 사진 제외)와 함께 observed 를 **「AI 추론(입력정보 기반) — 현장 확인 필요」** 로 분리 표시하고, observed 문장의 사진 관찰 표현(「사진에서 확인된 …」)은 `입력정보에서 추정한 …` 으로 정제한다. 사용자 입력(작업정보)·AI 추론·현장 확인 필요를 구분한다.
- 일반 무이미지 텍스트 분석과 명시적 `retryTextOnly`(사용자가 사진 제외를 선택)는 `state.ai.textOnly` 로 계속 구분한다(둘 다 `doc.basis='text'` · `photosSent=0`).
- 업그레이드(`runUpgrade`/`applyUpgrade`)도 `imagesSent = docImages.length + photos.length` 를 정본으로 `doc.basis`·`upgrade.basis`·`state.ai.basis` 를 기록하고, 무이미지 진단에서는 사진·프레임 파일명 evidence 를 「기존 문서」로 되돌린다. 진단 리포트 안내 상자·배지·완료 상태에도 텍스트 기반 표시.
- 서버(`api/jsa-analyze.js`·`api/jsa-upgrade.js`)도 같은 원칙을 보강: 무이미지 프롬프트에 사진 관찰 표현·사진 파일명 evidence 금지 지시를 추가하고, `normalize(raw, detailLevel, hasImages)` 가 이미지 0장일 때 행 evidence 를 「입력정보 기반」(analyze) / 사진 파일명 → 「기존 문서」(upgrade)로 정정하며 observed 의 사진 관찰 표현을 제거하고 응답 `basis`·`result.basis` 를 `'text'` 로 싣는다.

### DEF-SEC06-06 — 저장/불러오기/개정·복제/출력 시 `basis` 보존
- `currentRecord()` 에 `basis`·`textOnly`·`photosSent`·`workflow` 를 포함하고, `docFromRec(rec)` 이 `basis`·`textOnly`·`photosSent` 를 복원한다.
- **영속 표현(기존 스키마 호환 · 새 컬럼/DDL 없음)**: `public.jsa_documents` 의 기존 `workflow` jsonb 객체 안에 namespaced 키 `analysis: { v:1, basis, photosSent, textOnly }` 만 기록한다. `recToRow` 는 기존 workflow 의 승인(`approved`·`rejected`·`reviewed`)·`author`·`history` 키를 그대로 둔 채 `analysis` 만 추가·갱신하고, `rowToRec` 이 `workflow.analysis` 를 `rec.basis` 등으로 읽는다. 기존 스키마 컬럼 밖의 키는 보내지 않는다(테스트로 컬럼 집합 확인).
- **레거시(출처 미상) 행**: `workflow.analysis` 가 없는 이전 행은 `basis=''` 로 읽어 **사진 분석으로 간주하지 않는다**(텍스트 경고·사진 관찰 표시 없음, 기존 items·evidence·승인·이력 보존). 레거시 레코드를 다시 저장해도 `analysis` 를 새로 만들지 않는다.
- 게스트(localStorage) 레코드는 최상위 `basis` 로 저장되며, 다시 열기(`openRecord`)의 `docFromRec`→`renderNotes`→`formHtml`(미리보기)까지 경고가 유지된다. 개정판·복제(`doSave` revision/copy)는 새 문서번호·Rev 로 저장하되 `basis` 는 보존하고 이전 문서의 승인 workflow 는 복사하지 않는다. `loadAsNew`(참고본으로 새 JSA)도 `basis` 를 유지한다.
- **출력 경로**: 표준 HTML/인쇄(`formHtml`), 표준 PDF(`buildPrintModel` + `jsa-pdf.js` 꼬리말), 표준 Excel(`buildFromScratch`·`buildFromTemplate` 공용 `appendBasisNoteRow`), 일괄 출력(`batchItemDoc`), 그리고 **사용자 양식 출력**(`js/jsa-formfit.js` — 미리보기·인쇄 `filledHtml` + 템플릿/글자 기반 Excel `appendBasisRowXlsx`)까지 `basis='text'` 이면 텍스트 전용 경고를 남긴다.
- **DB migration 미적용**: 운영·스테이징 DB DDL 은 실행하지 않았다. 위 `workflow.analysis` 표현만으로 기존 스키마에서 동작한다. 전용 컬럼이 필요해질 경우의 초안(운영 미적용):
  ```sql
  -- (초안 · 실행 금지) alter table public.jsa_documents add column if not exists analysis_basis jsonb not null default '{}'::jsonb;
  -- (초안 롤백) alter table public.jsa_documents drop column if exists analysis_basis;
  ```

### DEF-SEC06-07 — 일괄 분석 실패 상태 표시
- `batchGenerateAll` 이 `batchQueueStats(queue, items)` 로 **실제 생성 성공(`it.doc`)·실패(`status='error'`)·진행·대기** 를 계산해 `paintBatchProgress(done,total,it,kind,waitSec,stats)` 에 넘긴다. 실패 건은 처리(processed)에만 포함하고 "완료"로 합산하지 않는다.
- 진행 문구: 진행 중 `진행 P/T 처리 · 생성 성공 S · 실패 F · 남음 R`, 전체 성공만 `T/T 완료 · 생성 성공 T건`(기존 표기 유지), 전체 실패 `생성 0건 — 모두 실패 (0/T 성공 · P/T 처리)`, 혼합 `P/T 처리 · 생성 성공 S건 · 실패 F건`, 한도 `요청 한도로 멈췄습니다 · … · 대기 N건`, 중단 `중지했습니다 · … · 대기 N건`.
- 최종 요약(`batchStatus`)도 같은 건수(이번 생성 성공·기존 생성·실패·대기)를 적어 카드 상태 칩(완료/실패/대기)과 일치시킨다. 기존 생성 건이 섞인 경우도 "기존 생성 N건 유지 · 실패 F건"으로 구분한다.

### FIX-02 검증 결과 (Node v22.14.0, 오프라인 · 실 DB/AI 호출 0 · 비용 0원)
- 신규 `tests/jsa-sec06-fix2-front.test.mjs` **89/89** (기준 `06f6b41` 24/89 — 65 실패로 3건 재현)
- 신규 `tests/ai-privacy-sec06-fix2.test.mjs` **12/12** (기준 `06f6b41` 5/12 — 7 실패로 재현)
- 기존 210: `ai-privacy-sec06-fix1` 37/37 · `jsa-sec06-fix1-front` 44/44(FIX-02 계약에 맞게 무이미지 정상 경로 기대 1건 정정) · `ai-privacy-sec06` 82/82 · `jsa-ai-budget` 29/29 · `jsa-upgrade-budget` 18/18.
- 기존 회귀 전후 동일: `ai-limit-sec05b` 254/255 · `ai-guard-sec05a` 247/256 · `security_hotfix_test` 63/63 · `jsa-multi-hazards` 14/14 · `pr18` 96/96 · `pr19` 54/54 · `pr43` 57/59(기존 `js/shell.js` 2건).
- 브라우저(Playwright Chromium, 오프라인): `jsa-batch.test.mjs` **49/49** · `jsa-redaction.test.mjs` 63/66(기존 3건 동일) · `jsa-eval.test.mjs` 145/159(기존 14건 콘솔 404 동일) · `jsa_privacy_check.py` 26/27(기존 1건 동일) · `jsa_textmask_real_photo_check.py` exit 0.
- **사진·영상 JSA 기능 제한은 대표 승인 없이 운영 적용 금지.**

---

## 13. 2026-12-21 운영 반영 — "사진·영상 유지" 결정에 따른 조정

대상: SEC-06 FIX-02 최종 head(`689ef437f264cd4b40badee1b8942f1227773327`)를 최신 `main`(SEC-05B 병합 후)에 적용한 뒤, 대표 결정에 따라 이미지 차단 부분만 최소 조정했다. 텍스트 가드(SEC-06의 핵심)와 FIX-02의 근거 표시·저장·출력·실패 표시 개선은 유지한다.

### 13-1. 서버 (`api/_privacy.js`)
- `inspect()` 은 **이미지 존재만으로 차단하지 않는다**. 사진(`photos`)·문서 이미지(`docImages`)·스캔 이미지(`images`)·영상 프레임이 있어도 실제로 전송되는 텍스트(질문·history·meta·eval·문서 원문·파일명 등)만 검사한다.
- 이미지 하드 차단(`privacy_image_blocked` / `image_external_transfer_blocked` / `invalid_image_data`) 응답 경로 제거. `inspectImages` 제거. `inspectOneImage()` 는 형식 점검용 보조 함수로만 남긴다(전송 차단에 사용하지 않음).
- 텍스트 검출·정규화·화이트리스트 수집·`privacy_blocked` 422·quota 예약 전 차단·로그 최소화는 그대로다. 파일명에 전화번호 등 개인정보가 들어 있으면 텍스트 가드가 차단한다.

### 13-2. 클라이언트 (기존 로컬 가림/모자이크 유지)
- `js/jsa.js`: SEC-06 이 추가한 `imageGate`(가림 미확인 사진 제외)·`redaction_off`/`no_engine` 전송 중단(분석·일괄·작업목록 분리·업그레이드)을 제거하고, `maskMetaForSend`·`maskTextForSend`·`maskNameForSend`·`maskFreeTextForSend`·`maskPhotoForSend` 를 기준 `main` 동작으로 되돌렸다. `confirmDocImageSend` 도 기존 확인 대화상자 방식을 유지한다.
- `js/jsa-eval.js`·`js/jsa-p45.js`·`js/jsa-redact.js`: SEC-06 변경 전 기준(`main`)과 동일하게 되돌렸다(표준 문서·영상 프레임·가림 엔진의 기존 로컬 가림과 확인 절차 유지).
- FIX-02 개선은 유지: `doc.basis`(`photo`/`text`/`''`) 정본·행 evidence 고정·저장/불러오기/개정·복제 `workflow.analysis` 보존·HTML/PDF/Excel/사용자 양식 출력 안내·일괄 진행/실패/대기 구분 표시·`privacy_blocked` 감지 유형 표시.
- 결과적으로 사진·영상이 있는 요청은 사진을 그대로 싣고 외부 AI로 보낸다(텍스트 가드 통과 시 200). 텍스트 개인정보가 있으면 서버가 422 `privacy_blocked` 로 막는다.

### 13-3. 테스트 갱신 (기대값을 "사진·영상 유지" 계약으로 정정)
- `tests/ai-privacy-sec06.test.mjs` **81/81**: 텍스트 차단·quota 0·BYOK 우회 불가·응답/로그 원문 0 유지. 이미지 섹션은 "사진·문서 이미지·영상 프레임·배치·BYOK 이미지 → 200 · 공급자 요청에 이미지 데이터 포함", "파일명 개인정보는 텍스트 422" 로 갱신.
- `tests/ai-privacy-sec06-fix1.test.mjs` **37/37** · `tests/ai-privacy-sec06-fix2.test.mjs` **12/12** · `tests/jsa-sec06-fix2-front.test.mjs` **89/89**: 변경 없이 통과.
- `tests/jsa-sec06-fix1-front.test.mjs` **40/40**: 클라이언트 가림 미확인 표시가 있어도 사진을 빼지 않고 전송·완료, 업그레이드·표준 문서는 기존 확인 절차 후 이미지 전송(명시적 텍스트 대체는 유지)으로 갱신.
- `tests/jsa-ai-budget.test.mjs` **28/28** · `tests/jsa-upgrade-budget.test.mjs` **18/18**: 영상 프레임·현장 사진·문서 이미지가 공급자에게 전달되는 계약으로 A 섹션 갱신(시간예산·헤지드·폴백·BYOK 회귀는 유지).
- 회귀(오프라인): `ai-guard-sec05a` 256/256 · `ai-limit-sec05b` 254/255(기존에 알려진 1건) · `security_hotfix_test` 63/63 · `jsa-multi-hazards` 14/14 · `pr18` 96/96 · `pr19` 54/54 · `pr43` 57/59(기존 `js/shell.js` 2건) · `live-news-clean-sources` 43/43 · `edu-reveal` 22/22.
- 미검증: 실제 공급자 계약·실데이터 전송 적합성, 실브라우저 로그인 E2E(오프라인 스텁·VM·합성 이미지만 검증).

---

## 14. SEC-06 FOLLOW-UP — 이미지 전송 안내 정합성 진단 · 명시 동의 관문 (2027-01-02, 오프라인 후보)

- 계기: `sminkijjang/HSE-Hub-AI-Collaboration#34` 댓글 `#8301008470`(릴리 독립 확인, 2027-01-02 15:40 KST), 피클 발견 `#8300889040`.
- 기준: `origin/main` `e6bb321` (데이터 커밋 `7eee623` 외 코드 변경 없음). 확인 blob — `jsa.html 795bbae` · `js/jsa.js 4a8b3f7` · `api/jsa-analyze.js a213373` · `api/jsa-upgrade.js 0bf4631` · `api/_privacy.js 8441b3e`.
- 범위: **OFFLINE CANDIDATE ONLY** — 실제 고객/회사 이미지·외부 AI·운영 DB/API/키·운영 배포·`main` 병합 0, 비용 0원, `RELEASE HOLD` 유지.

### 14-1. 진단 — 현행 안내와 실제 동작의 불일치 (기준 `e6bb321`)

| # | 안내(사용자 기대) | 실제 코드 동작 | 라인 |
|---|---|---|---|
| M1 | "사진·영상 프레임은 브라우저에만 보존, 앱 서버와 외부 AI로 보내지 않음 / AI가 이미지를 분석하지 않음" | 현장 사진·영상 프레임·문서 이미지 base64를 `/api/jsa-analyze`·`/api/jsa-upgrade`·`/api/jsa-standard-analyze`로 POST | `jsa.html:946-948` ↔ `js/jsa.js:1905-1926, 9365-9401, js/jsa-p45.js:1212-1241, js/jsa-eval.js:1200-1240` |
| M2 | "현재 이미지 전송은 차단 / 외부 AI 이미지 전송 차단 중" | 서버 `P.inspect`는 이미지 존재로 차단하지 않고 텍스트만 검사(2026-12-21 사진·영상 유지 결정). Gemini `inlineData`(최대 20장·폴백 3장), Groq/OpenRouter `image_url`, BYOK 공급자로 **가려진 사본 이미지가 실제 전송** | `jsa.html:1454,1458,1482,1521-1523, js/jsa-p45.js:181-182,208,210` ↔ `js/jsa.js:1905-1926, 9365-9401`, `api/jsa-analyze.js:1702-1732`, `api/jsa-upgrade.js:1183-1201`, `api/jsa-standard-analyze.js:316-317`, `api/_privacy.js:558-586` |
| M3 | "가림이 미확인돼도 전송 차단(fail-closed)"·"사진은 AI로 전송되지 않습니다" 토스트 | 가림 미확인(`maskState:'unverified'`)·자동 가림 꺼짐·OCR 실패·얼굴 감지 실패 사진도 **확인 창 없이 그대로 전송**. `confirmDocImageSend` 는 정의만 있고 호출 0(이미지 있으면 false 반환) | `js/jsa.js:1264-1323, 1433-1461, 1523, 9266` · `js/jsa-redact.js:622-636` · `js/jsa-p45.js:944-961` · `docs/security-ai-privacy-sec06.md:13-17, 345` |
| M4 | "원본 영상·소리 미전송" | **대체로 사실** — `<video>`→`<canvas>`로 뽑은 JPEG 프레임만 전송, 오디오 경로 없음(`audio:'excluded'`, 체크박스 checked disabled). 다만 프레임이 외부 AI로 전송된다는 점이 안내에 없음 | `js/jsa-video.js:6`, `js/jsa-p45.js:203-210,1212-1241` |
| M5 | 코드 주석 | `api/jsa-analyze.js:1703`, `api/jsa-upgrade.js:1197`, `api/jsa-standard-analyze.js:448` 주석은 아직 "이미지 있으면 하드 차단(422)"이라고 설명 — 실제 코드는 하드 차단 없음 | 각 파일 해당 줄 |

**실제 흐름 정리(기준 `e6bb321`)**

| 매체 | 클라이언트 처리 | 서버 전송 여부 | 제공자 | 전송 전 동의/확인(기준) |
|---|---|---|---|---|
| 원본 동영상 파일 | 브라우저 `<video>`→`<canvas>` 장면 추출(최대 20장)만, 파일 자체는 업로드 안 함 | **전송 안 함**(경로 없음) | — | — |
| 원본 음성 | 추출 경로 없음(`audio:'excluded'`) | **전송 안 함** | — | — |
| 영상 추출 프레임(JPEG) | 얼굴·글자 자동 가림 후 base64 | **전송됨** — `/api/jsa-analyze` `sourceType:'video'`+`frameTimestamps` | Gemini(최대 20) → Groq(헤지드·폴백, 최대 3) → OpenRouter(백업, 최대 3) / BYOK | 없음(확인 창 0) |
| 현장 사진(JPEG) | 압축·자동 가림 후 base64 | **전송됨** — `/api/jsa-analyze`, `/api/jsa-upgrade(photos)` | 위와 동일 | 없음 |
| 문서 이미지(사진·스캔 PDF 페이지·표준 문서) | 자동 가림 후 base64 | **전송됨** — `/api/jsa-upgrade(docImages)`, `/api/jsa-standard-analyze(images)` | 위와 동일 | 없음 |
| 텍스트(작업정보 meta 13·원문·파일명·eval) | 자동 가림(기본 켜짐, 끌 수 있음) | **전송됨** | 위와 동일 + hse-agent | 없음(서버 텍스트 2차 검출 `privacy_blocked` 422) |

- 확인 못 한 것: 실제 외부 전송/유출 발생 여부(운영 호출 0), 실제 공급자 계약(SEC-13/14), 실제 iPhone 실기기.

### 14-2. 수정 후보 (최소 변경)

1) **서버 fail-closed 계약 — `api/_privacy.js`**  
   이미지(사진·영상 프레임·문서 이미지)가 실린 요청은 `imageConsent = { v:1, acknowledged:true, maskReviewed:true, images:<전송 이미지 수> }` 가 있어야만 통과한다.
   - 없음·형식 오류·`acknowledged/maskReviewed` 거짓 → `422 image_consent_required`
   - `images` 개수 불일치 → `422 image_consent_mismatch`
   - 텍스트 검사보다 먼저, quota 예약·공급자 호출보다 먼저 실행 — 차단 시 공급자·BYOK·폴백 0, quota 0, 응답/로그에 이미지 바이트·원문 0.
   - 텍스트만 있는 요청은 `imageConsent` 불필요(기존 그대로). 텍스트 개인정보 가드(`privacy_blocked`)는 그대로.
2) **클라이언트 전송 직전 확인 창 — `js/jsa.js`·`js/jsa-p45.js`·`js/jsa-eval.js`**  
   이미지가 실리는 전송(단건 JSA·사진별 일괄·기존 문서 업그레이드·영상 프레임·표준 문서 이미지) 직전에 확인 창 1회:
   이미지 장수 · 보내는 것(가려진 사본+가려진 작업정보) · 보내지 않는 것(원본 영상 파일과 소리) · 전송처(Google Gemini, 한도·장애 시 Groq·OpenRouter, 내 AI 키 연결 시 선택 공급자) · 가림 상태(확인 N장/미확인 M장) · 자동 가림 한계.
   - `취소` → **요청 0건(보류)**. 텍스트만으로 대체하는 기존 버튼/`textOnly` 경로는 확인 창 없이 동작(이미지 미전송).
   - 가림 미확인(`maskState!=='ok'`)이 1장이라도 있으면 별도 경고 문구 + 「직접 확인」 안내.
   - 동의한 요청에만 `imageConsent` 를 싣는다(텍스트만·`textOnly` 요청에는 없음).
3) **안내 문구 정합 — `jsa.html`·`js/jsa-p45.js`·`js/jsa-redact.js`**  
   "브라우저에만 보존·전송 안 함·분석하지 않음·차단 중" 문구를 실제 동작(가림 확인 후 동의한 경우에만 가려진 사본이 앱 서버를 거쳐 위 제공자로 전송, 원본 영상·소리는 미전송·프레임만 전송, 자동 가림 한계, 서버는 이미지 픽셀 가림 미검증)으로 교체. OCR 실패 토스트의 "AI로 전송되지 않습니다" 도 실제(미확인 상태 경고 후 확인 창)에 맞게 수정.
4) **주석 정정** — `api/jsa-analyze.js`·`api/jsa-upgrade.js`·`api/jsa-standard-analyze.js` 의 stale "하드 차단(422)" 주석을 실제 계약(imageConsent)으로 수정.

- 기존 `Draft PR #79 R8`(CLAUDE-QA-01, head `ccd6054`: `js/jsa.js`·`js/jsa-p45.js`·`jsa.html` 결재자 이름 분리)와 같은 파일을 건드리지만 다른 영역(이미지 전송 관문)이다. `git merge-tree --write-tree HEAD origin/pickle/claude-qa01-actor-isolation-20261230` → 충돌 0(clean tree `64e7717685d2`). `Draft PR #88 R6`(head `51aaf9a`, `docs/`·`supabase/candidates/`·`tests/` SQL 후보)와는 파일 겹침 0, merge-tree 충돌 0(clean tree `2f2390eb67b0`).

### 14-3. 격리 오프라인 검증 (네트워크 차단 · 가상 payload만 · 실제 AI/DB/고객 이미지 0)

- 신규 `tests/sec06-followup-image-consent-server.test.mjs` — 신규/기존/표준 문서 × 사진/영상 프레임/텍스트만 × 게스트(무인증)/회원 × 동의 없음/위조 동의(개수 불일치·maskReviewed 거짓)/위조 redaction.
  - 기준 `e6bb321`: **16/26** (동의 없음·위조 동의도 200·inlineData 구성). 수정 후보: **26/26 PASS**.
- 신규 `tests/sec06-followup-image-consent-client.test.mjs` — js/jsa.js analyze·사진별 일괄·runUpgrade, js/jsa-p45.js 영상 프레임, js/jsa-eval.js 표준 문서 VM.
  - 기준 `e6bb321`: **7/32** (확인 창 0, 취소 불가, imageConsent 없음). 수정 후보: **32/32 PASS**.
- 계약 변경에 맞춰 이미지 발송 픽스처를 `imageConsent` 포함으로 갱신: `tests/ai-privacy-sec06.test.mjs` **86/86**(+동의 없음·불일치·위조 5건 추가), `tests/jsa-quality-check.mjs` 91/91, `tests/jsa-detailed-coverage-check.mjs` 82/82, `tests/jsa-ai-budget.test.mjs`·`tests/jsa-upgrade-budget.test.mjs`(기존 환경 실패 유지: 5/28·0/18, `HSE_AI_PERSISTENT_LIMIT` 미설정 503), `tests/ai-guard-sec05a.test.mjs`(기존 실패 36건과 동일 목록).
- 회귀 유지: `ai-privacy-sec06-fix1` 37/37 · `ai-privacy-sec06-fix2` 12/12 · `ai-limit-sec05b` 257/257 · `jsa-sec06-fix1-front` 40/40 · `jsa-sec06-fix2-front` 88/88 · `jsa-ra-compliance-20270101` 118/118 · `initial-state-ux01` 68/68 · `fix03-ai-call-guard` 36/36 · `jsa-account-isolation-p0` 334/335(기존 실패 1건 동일) · `jsa-quality-store-check` 14/14.

### 14-4. 한계·남은 것 (과장 금지)

- `imageConsent` 는 클라이언트가 보내는 신고값이다 — 서버가 "사람이 실제로 확인 창을 눌렀다"를 증명하지는 못한다. 이 계약은 ① 동의 없이 이미지가 나가는 기본 동작 차단 ② 위조·개수 불일치 요청 거절 ③ 서버 text 가드 유지가 범위이며, 서버 측 이미지 픽셀 가림 검증(얼굴·글자·서명)은 여전히 없다.
- 자동 가림(얼굴·글자 OCR)은 누락 가능 — 확인 창이 미확인 장수를 알리고 사용자가 「가리기」로 직접 확인하는 것을 전제로 한다.
- 배포 시 서버와 정적 JS 를 함께 반영해야 한다 — 구버전 캐시 클라이언트의 이미지 요청은 `422 image_consent_required` 로 fail-closed 된다(이미지 미전송, 텍스트만 분석은 가능).
- 공급자 정책(SEC-13/14)·실제 외부 전송/유출 여부·실브라우저 로그인 E2E 는 미검증. 운영 DB/키/배포/`main` 병합 0, `RELEASE HOLD` 유지.

---

## 15. SEC-06 FOLLOW-UP R2 — 이미지별 보수적 가림 표기 · 동의 직후 불변 스냅샷 (2027-01-02, 오프라인 후보)

- 계기: `sminkijjang/HSE-Hub-AI-Collaboration#34` 댓글 `#8301602339`(릴리 독립 표적 검증, `a65a88a` HOLD) — 결함 2건 재현 보고.
- 기준: `a65a88a011d2414263d87ac815f9a02c4c39a3e7` (브랜치 `pickle/sec06-followup-image-consent-alignment-20270102`). 최소 변경 R2 커밋.
- 범위: **OFFLINE CANDIDATE ONLY** — 실제 사진/영상·외부 AI·운영 DB/키·운영 배포·`main` 병합 0, `RELEASE HOLD` 유지. A안 정책(미확인도 명시 경고 뒤 사용자 동의 시 전송, 취소·텍스트 대체 유지) 그대로.

### 15-1. R2-1 — 가림 결과 한 장의 상태는 보수적으로만 'ok'

- `js/jsa.js` `maskResultState(m)` · `sendImageStateOf(p)` · `js/jsa-eval.js` `evalMaskStateOf(m)` · `js/jsa-p45.js` `p45MaskStateOf(m)` —
  한 장이 **'ok'(자동 가림 확인)** 가 되려면 ① 결과 객체가 있고 ② `error` 없음(부분 OFF `ocr_off`·`text_off`·`ocr_unavailable` 포함) ③ `unverified === false` ④ `textUnverified === false` ⑤ `engine` 이 비어 있지 않고 `none/off/loading/idle` 이 아닐 때뿐. `out=null`·예외·필드 누락(가림 꺼짐 조기 반환 모양)·판단 불가는 모두 **'unverified'**.
- `js/jsa-eval.js` `maskStandardImages`: 집계 `error/off` 만 보던 것을 **장별 `states[]`**(확인되기 전 모두 'unverified', 위 기준으로만 'ok') + `verified/unverified` 수로 바꿈. 확인 창 목록은 이 `states[]` 를 그대로 쓴다.
- `js/jsa.js` `maskPhotoForSend`: `mr.error||unverified||textUnverified` → `maskResultState(mr)`. 결과 없음·가림 꺼짐·엔진 없음도 'unverified'.
- `js/jsa.js` 문서 업그레이드: `addMaskInfo` 가 `ocr_off`·`unverified`·`textUnverified`·결과 없음·엔진 없음을 `unverified` 로 집계(`verified/unverified`), `maskUpDocImages` 가 장마다 `p.maskState` 를 남김(가림 꺼짐·엔진 없음·out=null 포함), 확인 창은 이 장별 `maskState` 를 쓴다. `renderUpDocImages` 배지도 같은 기준.
- `js/jsa-p45.js` `maskFramePeople`: `mr=null`·부분 OFF·`unverified`·`textUnverified`·엔진 없음 → 'unverified' (이전 'ok' 잔존 금지). 사람 자동 가림이 꺼져 있으면 'unverified'.

### 15-2. R2-2 — 동의 직후 payload·경로 불변 스냅샷 + 변경 시 전송 중단

- `imageSendSnapshot` — confirm 직전에 이미지 **장수·장별 내용 해시(fnv1a+길이)·가림 상태·가림 영역 수**를 서명으로 고정. `routeSnapshotSame` — 동의 시점 `selectedRouteInfo()` 와 요청 직전 `routeSnapshot(kp)`(무료↔BYOK·공급자·키 사용·폴백 동의) 비교. 계정 `accountToken()`·`state.docEpoch` 도 동의 시점 기준으로 비교.
- `js/jsa.js` analyze: confirm 직전 스냅샷 → `await prepareNewDocNo()` 뒤 계정/문서 세대·사진 묶음(같은 장수 내용 변경 포함) 검증 → `keyPayload()` 뒤 경로 검증. 하나라도 다르면 상태 안내 후 **fetch 0**. 사진 0장으로 동의 없이 진행된 뒤 사진이 추가돼도 중단.
- `js/jsa.js` 사진별 일괄 `batchGenerateAll`: 동의 시 항목별 스냅샷·경로·계정/문서 세대 고정. `await ensureDocsLoaded()` 뒤와 항목마다(429 대기 뒤 재시도 포함) 검증 — 바뀐 항목부터 남은 요청을 보내지 않고 실행 상태 해제.
- `js/jsa.js` runUpgrade: 동의 시점 스냅샷·경로·계정을 fetch 직전에 검증.
- `js/jsa-eval.js` analyzeStandard: 장별 상태·이미지 내용 해시·`stdRouteSnapshot` 비교를 fetch 직전에 검증.
- `js/jsa-p45.js` runVideoAnalyze: 프레임 묶음·내용 해시·가림 상태·`docEpoch` 를 confirm 직전에 고정해 fetch 직전에 검증(확인↔전송 사이 await 없음. kp 는 confirm 전에 캡처한 값을 그대로 실음).

### 15-3. 검증 (오프라인 VM · 가상 base64만 · Node v22.14.0)

- 신규 `tests/sec06-followup-r2-boundary.test.mjs` **65/65 PASS** — 혼합 2장, 얼굴 ON/OCR OFF(부분 OFF), `textUnverified:true`, `unverified:true`, `engine` null, `out=null`/예외, 가림 꺼짐, 같은 장수·같은 길이 내용 변경(same-count), 다른 사진으로 교체, 경로 변경(무료→BYOK), 계정 epoch 무효화, 취소, 사진 0장 뒤 추가. 기준 `a65a88a`: 42/65 실패로 결함 재현.
- 회귀: `sec06-followup-image-consent-client` 32/32 · `sec06-followup-image-consent-server` 26/26 · `ai-privacy-sec06` 86/86 · `ai-privacy-sec06-fix1` 37/37 · `ai-privacy-sec06-fix2` 12/12 · `jsa-quality-check` 91/91 · `jsa-detailed-coverage-check` 82/82 · `jsa-sec06-fix1-front` 40/40 · `jsa-sec06-fix2-front` 88/88 · `jsa-ra-compliance-20270101` 118/118 · `jsa-quality-store-check` 14/14 · `jsa-account-isolation-p0` 334/335(기준과 동일한 기존 실패 1건).
- 기존 환경 실패 유지(코드 변경 무관, 기준과 동일 목록): `jsa-ai-budget` 5/28 · `jsa-upgrade-budget` 0/18 (`HSE_AI_PERSISTENT_LIMIT` 미설정 503). 브라우저 회귀(`jsa-redaction` 등)는 Playwright 미설치로 미실행.

### 15-4. 한계 (과장 금지)

- 스냅샷·확인 창은 **클라이언트 측 장치**다. `imageConsent` 는 여전히 클라이언트 신고값이며, 서버는 "사람이 실제로 클릭했다"거나 "동의한 그 바이트가 올라왔다"를 암호학적으로 증명하지 못한다(서버는 개수·형식만 검사).
- 같은 장수 내용 변경·경로 변경은 **동의와 전송 사이**(await 구간)의 변조를 막는 것이 목적이며, 동일 출처 스크립트·개발자도구를 쥔 사용자 스스로를 상대로 한 보증이 아니다.
- 실제 세션·요청에 묶이는 서버 측 동의 기록·감사 로그 설계는 별도 검토(운영 DB 변경 없음). 자동 가림 누락 가능성·공급자 정책(SEC-13/14) 미검증은 14-4 와 동일.
