'use strict';
/* ============================================================================
   API — POST /api/jsa-analyze
   현장 사진 + 작업정보 → 표준 JSA 초안(작업 Flow · 3단계 위험요인/안전대책)

   · 기존 api/hse-agent.js 와 같은 GEMINI_API_KEY(서버 환경변수)를 재사용한다.
     키는 브라우저로 나가지 않는다. JSA_MODEL 로 모델을 고정할 수 있다.
   · data/*.json (2.65MB) 을 import 하지 않는다 — 이 함수는 독립적으로 동작한다.
   · 원칙: 확인된 사실과 추가 확인 필요 사항을 분리하고, 사진에 없는 위험요인을
     사실처럼 만들지 않는다. 법령·조문 표시는 하지 않는다(임의 법적 근거 금지).
   ========================================================================== */

const BYOK = require('./_byok');
const HTTP400 = require('./_gemini-http400-retry');
const RESPONSE = require('./_safe-ai-response');
const RL = require('./_ratelimit');
const G = require('./_guard');
const L = require('./_limit');
const P = require('./_privacy');
const ES = require('./_eval-score');
const COV = require('./_jsa-coverage');

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
/* [R3] 환경변수 override 정규화 — 앞뒤 공백을 제거하고, 공백만 있는 값은 '미설정'으로 본다.
   검증(freeModelConfigError)과 모델 선택이 같은 기준을 쓰도록 통일했다(R2 지적: "   " 가
   검증은 통과하는데 모델 이름으로는 그대로 dispatch 되던 불일치). */
function cleanModelEnv(v) { const s = v == null ? '' : String(v).trim(); return s || ''; }
/* [MODEL-LIFECYCLE] Google 은 gemini-3.5-flash 를 deprecated 로 안내하고 자동으로
   gemini-3.6-flash 로 라우팅한다. 두 이름을 독립 모델처럼 목록에 함께 두면 같은 모델에
   중복 호출하므로, 옛 이름은 정규 이름 하나로만 매핑한다(중복 dispatch 0). */
const GEMINI_MODEL_ALIASES = { 'gemini-3.5-flash': 'gemini-3.6-flash' };
function canonicalGeminiModel(v) {
  const s = cleanModelEnv(v);
  return GEMINI_MODEL_ALIASES[s] || s;
}
const JSA_MODEL_OVERRIDE = cleanModelEnv(process.env.JSA_MODEL);
/* 무료 티어에서 실제 응답하는 모델부터. 429/503 이면 같은 모델 1회 재시도 → 다음 모델.
   (gemini-3.5-flash 는 gemini-3.6-flash 의 옛 별칭이므로 독립 항목으로 넣지 않는다.) */
const MODELS = JSA_MODEL_OVERRIDE
  ? [canonicalGeminiModel(JSA_MODEL_OVERRIDE)]
  : ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];
/* ---- 시간 예산: 한 덩어리(전체)가 아니라 공급자별 단계 예산으로 나눈다 ----------------
   기존에는 전체 100초를 Gemini 가 다 쓰면 백업이 남은 시간 20초 미만이라는 이유로
   'budget' 만 남기고 호출조차 되지 않았다(제보: Gemini timeout → Groq budget → OpenRouter budget).
   이제 Gemini 가 오래 걸려도 Groq·OpenRouter 몫을 미리 떼어 둔다. */
const BUDGET_MS = Math.max(30000, Number(process.env.JSA_BUDGET_MS || 110000));
const GEMINI_PHASE_MS = Math.max(12000, Math.min(BUDGET_MS - 40000, Number(process.env.JSA_GEMINI_PHASE_MS || 48000)));
const GEMINI_CALL_MS = Math.max(8000, Number(process.env.JSA_GEMINI_CALL_MS || 26000));
/* ---- 헤지드 요청: Gemini 가 이 시간 안에 답하지 않으면 끊지 않고 Groq 을 동시에 띄운다 ------
   · 먼저 쓸 만한 JSA 를 낸 쪽을 채택하고 나머지는 즉시 중단한다(둘 다 실패하면 OpenRouter).
   · 기본 9초(16초→9초) — 영상 프레임도 5~6장으로 줄여 Gemini 응답이 그보다 빨리 오는 일이 많다.
     JSA_HEDGE_MS=0 이면 예전처럼 Gemini 를 다 기다린 뒤 Groq.
   · [2027-01-01 속도 진단 — IMG_0422] 예전에는 상세 모드만 1.8배(약 16.2초)를 기다렸다.
     그런데 같은 상세 프롬프트로 실측하니 Gemini 3.6-flash 는 28.3초, 다시 부르니 45초 넘게
     걸려(타임아웃) 이 대기 안에 답한 적이 없었고, 그 16.2초 뒤에 띄운 Groq(qwen3.8-27b)이
     글만 4.2초 · 720×960 사진 포함 8.7초에 답했다. 그래서 상세 요청의 23.1초는 대부분
     이 대기 시간이었다(16.2초 대기 + Groq 7~9초). 지금은 상세도 같은 9초에 Groq 을 띄운다 —
     실측 조건에서는 먼저 채택되는 쪽(Groq)이 그대로라 결과 품질의 변화는 없고, 체감 시간만 준다.
     상세 모드의 대기를 되돌리려면 이 배율만 1.8 로 바꾸면 된다. */
const HEDGE_MS = Number(process.env.JSA_HEDGE_MS == null ? 9000 : process.env.JSA_HEDGE_MS);
const HEDGE_DETAILED_FACTOR = 1.0;   /* 상세 모드 헤지 대기 배율(9초 × 1.0 = 9초) — 2027-01-01 실측 근거 */
const hedgeMsFor = (detailLevel) => (HEDGE_MS > 0
  ? (detailLevel === 'detailed' ? Math.round(HEDGE_MS * HEDGE_DETAILED_FACTOR) : HEDGE_MS)
  : 0);
const GROQ_UNTIL_MS = 78000;      /* Groq 몫이 끝나는 시각(전체 시작 기준) */
const GROQ_CALL_MS = 24000;       /* Groq 호출 1회 상한 */
/* -------------------- 무료 AI 3단 백업 체인: Gemini → Groq → OpenRouter --------------------
   · 1순위 Gemini(무료 Flash)가 429·503·타임아웃·키 오류로 실패할 때만 2순위 Groq(무료 티어 비전),
     Groq도 실패할 때만 3순위 OpenRouter 무료 비전 모델(:free)을 호출한다.
     사진은 백업 단계에서 최대 3장으로 줄여 무료 티어 TPM 한도를 넘기지 않는다.
   · 셋 다 실패해도 안전 뼈대(blankSkeleton)로 200 을 돌려준다(500·빈 화면 없음). */
const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const JSA_GROQ_MODEL_OVERRIDE = cleanModelEnv(process.env.JSA_GROQ_MODEL);
const GROQ_VISION_MODELS = JSA_GROQ_MODEL_OVERRIDE
  ? [JSA_GROQ_MODEL_OVERRIDE]
  : ['qwen/qwen3.8-27b'];
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const JSA_OPENROUTER_MODEL_OVERRIDE = cleanModelEnv(process.env.JSA_OPENROUTER_MODEL);
const OPENROUTER_VISION_MODELS = JSA_OPENROUTER_MODEL_OVERRIDE
  ? [JSA_OPENROUTER_MODEL_OVERRIDE]
  : ['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free'];
const OPENROUTER_REFERER = process.env.OPENROUTER_REFERER || 'https://hse-hub-mu.vercel.app';
/* ---- [R2 FREE-ONLY] 명시적 무료 모델 허용 목록 -----------------------------------
   릴리 독립검증(#8216384651) 지적: 환경변수 override(JSA_MODEL·JSA_GROQ_MODEL·
   JSA_OPENROUTER_MODEL·JSA_GROQ_TEXT_MODEL)가 비승인/유료/알 수 없는 모델을 그대로
   받아들였다. 이제 override 값이 아래 승인 목록과 정확히 일치하지 않으면 설정 자체를
   거부한다 — 요청 시 어떤 제공자도 호출하지 않고 명시적 오류(free_model_not_allowed)를
   돌려준다(환경변수 '이름'만 안내하고 raw 값은 응답에 넣지 않는다).
   기본 목록은 위 상수 그대로(승인 목록과 동일한 무료 모델만)다. */
/* 정규 무료 모델 목록 — deprecated gemini-3.5-flash 별칭은 canonicalGeminiModel 로
   gemini-3.6-flash 에 합치므로 여기에는 정규 이름만 둔다(중복 dispatch 0). */
const GEMINI_FREE_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];
/* [R3] 용도(비전/텍스트)별 승인 목록 — override 가 쓰이는 자리의 모달리티와 맞아야 한다.
   · Groq 비전 자리(JSA_GROQ_MODEL)에는 비전 무료 모델(qwen/qwen3.8-27b)만.
   · Groq 텍스트 자리(JSA_GROQ_TEXT_MODEL)도 현재 활성 무료 모델(qwen/qwen3.8-27b)만 허용한다.
     llama-3.3-70b-versatile 은 2026-08-16 무료/개발자 티어에서 단종되어 목록에서 제거했다.
   · OpenRouter 비전 자리(JSA_OPENROUTER_MODEL)에는 비전 :free 3종만 — 텍스트 전용
     meta-llama/llama-3.3-70b-instruct:free 는 비전 override 로 허용하지 않는다. */
const GROQ_VISION_FREE_MODELS = ['qwen/qwen3.8-27b'];
const GROQ_TEXT_FREE_MODELS = ['qwen/qwen3.8-27b'];
const GROQ_FREE_MODELS = ['qwen/qwen3.8-27b'];
const OPENROUTER_VISION_FREE_MODELS = ['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free'];
const OPENROUTER_FREE_MODELS = ['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free', 'meta-llama/llama-3.3-70b-instruct:free'];
function freeModelConfigError() {
  const checks = [
    ['JSA_MODEL', canonicalGeminiModel(process.env.JSA_MODEL), GEMINI_FREE_MODELS],
    ['JSA_GROQ_MODEL', process.env.JSA_GROQ_MODEL, GROQ_VISION_FREE_MODELS],
    ['JSA_OPENROUTER_MODEL', process.env.JSA_OPENROUTER_MODEL, OPENROUTER_VISION_FREE_MODELS],
    ['JSA_GROQ_TEXT_MODEL', process.env.JSA_GROQ_TEXT_MODEL, GROQ_TEXT_FREE_MODELS]
  ];
  const bad = [];
  for (let i = 0; i < checks.length; i++) {
    const v = cleanModelEnv(checks[i][1]);
    if (v !== '' && checks[i][2].indexOf(v) < 0) bad.push(checks[i][0]);
  }
  return bad.length ? bad : null;
}
/* 모듈 적재 시점 판정 — 승인 목록 밖 설정이면 요청 처리 시작과 함께 거부한다 */
const MODEL_CONFIG_ERROR = freeModelConfigError();

/* ---- [R2 CALL-BOUND] 실제 HTTP 공급자 dispatch 카운터 + 하드 상한(PR77-CALL-BOUND-14) ----
   기존 안내의 '최악 11회'는 callModel 이 400(thinkingConfig·responseSchema 거절)을
   되묻는 내부 재시도(호출 1회가 최대 3회 전송)를 세지 않은 값이었다. 합성 경계 fixture
   실측(c09e335): Gemini 400 3모델×3전송=9 + Groq 500 일시재시도 2 + OpenRouter 3 =
   14 회(base 4349f18 은 13 회). 이제 서버 무료 체인의 모든 dispatch 전에 카운터를
   확인해 상한을 넘는 추가 전송은 차단한다(fail-closed, reason 'attempt_cap').
   상한 기본값은 실측 최대 14 — 무료 모델·커버리지 축소 없음. BYOK(본인 키)는 사용자
   계정 경로로 이 상한 밖이며 기존 가드(동의·시간 상한)를 그대로 쓴다. */
/* ---- [R3 CAP-BOUND-01] 상한 설정은 하향 전용 정수 1..14 만 허용 -------------------
   릴리 R2 독립검증(#8218430307 · R2-CAP-BOUND-01): 선언한 상한 14 를 코드가 강제하지 않아
   JSA_MAX_PROVIDER_ATTEMPTS=60 같은 상향 값과 1.5·abc 같은 비정수가 그대로 통과했다.
   이제
   - 미설정·빈 값·공백만 있는 값 → 기본 14 (분석 커버리지 축소 없음)
   - 앞뒤 공백을 제거한 10진 정수 1..14 만 유효한 하향 설정
   - 그 밖의 값(15·999·0·-1·NaN·1.5·abc·기타 표기)은 설정 오류 — 요청을 즉시 거부한다
     (attempt_cap_config_invalid · 제공자 호출 0건 · raw 설정값은 응답에 넣지 않는다)
   상한을 올리는 설정은 승인 없이 받아들이지 않는다. */
const MAX_PROVIDER_ATTEMPTS_CEILING = 14;
const MIN_PROVIDER_ATTEMPTS = 1;
function parseProviderAttemptCap(raw) {
  if (raw == null) return { ok: true, value: MAX_PROVIDER_ATTEMPTS_CEILING };
  const s = String(raw).trim();
  if (s === '') return { ok: true, value: MAX_PROVIDER_ATTEMPTS_CEILING };
  if (!/^\d+$/.test(s)) return { ok: false, value: MAX_PROVIDER_ATTEMPTS_CEILING };
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < MIN_PROVIDER_ATTEMPTS || n > MAX_PROVIDER_ATTEMPTS_CEILING) {
    return { ok: false, value: MAX_PROVIDER_ATTEMPTS_CEILING };
  }
  return { ok: true, value: n };
}
const ATTEMPT_CAP_CONFIG = parseProviderAttemptCap(process.env.JSA_MAX_PROVIDER_ATTEMPTS);
const MAX_PROVIDER_HTTP_ATTEMPTS = ATTEMPT_CAP_CONFIG.value;
const ATTEMPT_CAP_CONFIG_ERROR = ATTEMPT_CAP_CONFIG.ok ? null : 'JSA_MAX_PROVIDER_ATTEMPTS';
/* 요청마다 새로 만든다(모듈 상태를 요청 간 재사용하지 않는다) */
function newAttemptCounter() { return { n: 0, cap: MAX_PROVIDER_HTTP_ATTEMPTS }; }
/* dispatch 전 확인 — 허용이면 카운터를 올리고 true, 상한 도달이면 false */
function attemptGuard(c) {
  if (!c) return true;
  if (c.n >= c.cap) return false;
  c.n++;
  return true;
}

/* ---- [R2] 공개 진단 문자열(serverDetail) 정제 --------------------------------------
   승인된 모델 ID·공급자명·3자리 상태코드·고정 사유 코드만 남기고 나머지 토큰은
   버린다 — raw 설정값(환경변수 문자열)·키·프롬프트·사용자 입력은 구조상 들어올 수
   없고, 필터로도 걸러진다. 300자 제한은 그대로 유지한다. */
const FIXED_TRY_TOKENS = [
  'gemini', 'groq', 'openrouter', 'user',
  'skipped:no_key', 'skipped:budget', 'provider_http_error', 'provider_transport_error',
  'provider_empty', 'provider_response_blocked', 'timeout', 'unusable', 'unparsable',
  'budget', 'empty', 'empty_result', 'auth', 'quota', 'error', 'no_key', 'attempt_cap'
];
function sanitizeServerDetail(s) {
  const ok = {};
  GEMINI_FREE_MODELS.concat(GROQ_FREE_MODELS, OPENROUTER_FREE_MODELS).forEach(function (m) { ok[m] = 1; });
  FIXED_TRY_TOKENS.forEach(function (t) { ok[t] = 1; });
  const entries = String(s || '').split(/ \|\|? /);
  const out = [];
  for (let i = 0; i < entries.length; i++) {
    const toks = entries[i].split(/\s+/).filter(function (t) {
      return t && (ok[t] || /^\d{3}$/.test(t));
    });
    if (toks.length) out.push(toks.join(' '));
  }
  /* 300자를 넘으면 항목 경계에서 자른다 — 토큰을 반쪽으로 남기지 않는다 */
  let acc = '';
  for (let i = 0; i < out.length; i++) {
    const next = acc ? acc + ' | ' + out[i] : out[i];
    if (next.length > 300) break;
    acc = next;
  }
  return acc;
}
const BACKUP_PHOTO_MAX = 3;
/* Groq·OpenRouter 는 기본 런타임 UA 가 Cloudflare 에 막히는 경우가 있어 브라우저 UA 를 쓴다 */
const CHAT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_PHOTOS = 20;
/* Phase 4 — 작업 영상은 브라우저가 뽑은 프레임을 사진 자리에 담아 보낸다(원본 영상 전송 없음).
   시간 순서를 읽어야 하므로 사진(5장)보다 조금 더 받는다. */
const MAX_VIDEO_FRAMES = 20;
const MAX_IMAGE_B64 = 2400000;          // 장당 2.4MB(base64) — 클라이언트가 300KB 안팎으로 줄여 보낸다
const PHASES = ['1. 작업전', '2. 작업시', '3. 작업종료 후'];
const DETAIL_LEVELS = ['simple', 'detailed'];

const SYSTEM = [
  '너는 한국 제조업·화학공장의 HSE(안전보건환경) 담당자를 돕는 JSA(작업안전분석) 초안 작성 보조다.',
  '표준 JSA 양식의 3단계(1. 작업전 / 2. 작업시 / 3. 작업종료 후)에 들어갈 작업 내용·위험 요소·안전 대책을 만든다.',
  '',
  '[절대 규칙]',
  '1. 사진에서 실제로 보이는 것만 "확인된 사실"로 적는다. 보이지 않는 설비 상태·표지·잠금장치(LOTO)·전원 차단 여부를 추측해 사실처럼 쓰지 않는다.',
  '2. 사진에 없는 위험요인을 만들어내지 않는다. 다만 사용자가 입력한 작업명·작업개요·설비·공구에 근거한 위험은 쓸 수 있고, 그때는 evidence 에 "입력정보 기반"이라고 적는다.',
  '3. 각 행의 evidence 에는 근거를 적는다: 사진 파일명(예: IMG_1.jpg) 또는 "입력정보 기반". 두 가지가 섞이면 "IMG_2.jpg · 입력정보 기반"처럼 적는다.',
  '4. 확인이 필요한 사항은 needCheck 에 따로 모은다. 억지로 단정하지 않는다.',
  '5. 위험성 감소대책은 제거 → 대체 → 공학적 대책 → 관리적 대책 → 개인보호구 순으로 우선한다. "보호구 착용"만 있는 대책은 다른 대책이 정말 없을 때만 쓴다.',
  '6. 법령명·조문 번호·법정 기준 수치를 새로 만들어 쓰지 않는다. 법적 의무라고 단정하지 않는다.',
  '7. 사진에 사람의 얼굴이 식별되면 개인을 특정하지 말고 "작업자"로만 쓴다.',
  '8. 한국어로 쓴다. 현장에서 바로 읽을 수 있게 짧고 구체적으로 쓴다. 한 문장은 60자 안팎.',
  '9. 출력은 지정된 JSON 스키마만. 설명 문장·마크다운·코드블록을 붙이지 않는다.',
  '10. 한국어 문장에 한자·중국어·일본어 단어를 섞지 않는다. 공구·설비 이름도 한국어로 쓴다(예: 扳手 → 렌치).'
].join('\n');

/* 세 단계에 공통으로 담아야 하는 내용 */
const PHASE_GUIDE = [
  '[3단계 구성]',
  '- 1. 작업전: 작업 준비·작업장 및 설비 상태 확인·작업허가서·위험에너지 차단(LOTO)·보호구/안전장비 확인',
  '- 2. 작업시: 실제 작업 순서별 세부 작업과 그 단계의 위험요인·대책',
  '- 3. 작업종료 후: 정리·공구/잔여물 제거·방호장치 복구·인원 확인·재가동 전 확인'
].join('\n');

const CONVEYOR_NOTE = [
  '[특히 컨베이어·회전기계 작업]',
  '협착·말림, 위험에너지 격리(LOTO), 무에너지 상태 확인, 방호장치 복구, 재가동 전 확인을 반드시 다룬다.'
].join('\n');

/* 작성 모드별 분량·밀도 지시 */
const SPEC = {
  simple: [
    '[분량 — 간단 버전 · 핵심 요약 · 요약 보기]',
    '- flow: 실제 작업 순서 4~6단계. "1. …" 형태의 번호를 붙인다.',
    '- phases 의 각 단계 rows: 필요한 작업을 요약하되 중요 작업·위험은 생략하지 않는다.',
    '- 한 작업 내용에 중요 위험이 여럿이면 hazards 배열에 위험쌍을 2개 이상 보존한다(두 번째 위험쌍을 버리지 않는다).',
    '- 각 위험요인에 필요한 독립 예방대책은 모두 개별 항목으로 적는다. 요약하더라도 중요한 위험·대책을 생략하지 않는다.',
    '- 같은 내용을 반복하지 않고, 위험 요소와 안전 대책은 핵심만 남긴다.',
    '- 페이지 수를 목표로 실제 위험 또는 예방대책을 줄이지 않는다.',
    '- 행 수를 채우기 위해 근거 없는 항목을 만들지 않는다.'
  ].join('\n'),
  detailed: [
    '[분량 — 상세 버전 · 세부 Flow · 정밀 대책]',
    '- flow: 8~12단계. 공정·동작을 잘게 나눠 실제 순서대로 쓴다. "1. …" 형태의 번호를 붙인다.',
    '- phases 의 각 단계 rows: 4~8행. 한 행은 "작업 내용 하나"이고, 그 작업에 위험이 여럿이면',
    '  그 행의 hazards 배열에 파악 가능한 위험요인을 각각 넣는다. 위험요인별 예방대책은 measures 배열에 여러 개 넣는다.',
    '  같은 작업 내용을 여러 행으로 쪼개 반복하지 말고, 작업 하나에 위험을 쌍으로 나열한다.',
    '- row 수·쌍 수를 정해진 줄 수나 A4 한 쪽에 맞추려 줄이지 않는다. 근거가 서는 만큼 적고,',
    '  쪽이 2~3장으로 늘어나도 그대로 둔다(보통 세 단계 합계 12~26행 상당, 쌍 기준 20~40개).',
    '- 같은 작업의 모든 파악 가능한 위험(작업 전·중·후, 비정상·동시작업·정비 등)을 각 위험에 해당하는 복수 예방대책과 짝지어 빠짐없이 담는다. 같은 말의 중복만 제거한다.',
    '- 짧은 단순 작업이라 근거가 더 없으면 억지로 늘리지 말고 coverage.scope="simple"·complete=true·unverified(현장 미확인 범위)를 적고 needCheck 를 비우지 않는다.',
    '- task: 동작 단위로 구체적으로 쓴다(예: "방호덮개 고정 볼트 4개를 풀어 지정 장소에 보관"). 60자 안팎.',
    '- hazards[].hazard: 위험이 어떤 원인과 어떤 상황에서 발생하는지 구체적으로 쓴다. 발생 조건과 그 결과(끼임·절단·추락 등)를 함께 적는다. 90자 안팎.',
    '- hazards[].measures: 위험 하나에 여러 예방대책이 필요하면 각각 별도 문자열로 기록한다. 제거 → 대체 → 공학적 대책 → 관리적 대책 → 개인보호구 순으로 구체적인 대책을 적고 근거 없는 수치·이미 조치된 사실은 단정하지 않는다.',
    '- 위험 요소 하나에 해당하는 모든 예방대책은 그 위험의 measures 배열에만 담고 다른 위험과 섞지 않는다. 동일 위험을 예방대책 수만큼 반복하지 않는다.',
    '- 사진·입력정보에 없는 사실을 만들지 않는 원칙은 그대로 지킨다. 근거가 서지 않으면 단정하지 말고 needCheck 에 적는다.',
    '- 행 수를 채우기 위해 같은 내용을 표현만 바꿔 반복하지 않는다.'
  ].join('\n')
};

/* ============================================================ 평가 기법(2026-12-17)
   기본은 JSA(점수 없음). 사용자가 양식·회사 표준에 맞춰 다른 기법을 고르면
   그 기법의 칸(freq·sev·score·grade·residual·check·m4)을 함께 채우게 한다.

   · 규칙은 브라우저(JSAEval)가 만든 비식별 규칙 객체를 받는다(원본 문서 아님).
   · 규칙에 없는 척도·등급 이름을 만들지 않는다 — 없는 값은 빈 문자열로 두고
     needCheck 에 「규칙 미확인」을 적게 한다(사용자 지시: 확인된 것만).
   ================================================================ */
/* SEC-06 — 평가 기법(eval) 정규화·프롬프트 블록은 api/_eval-rules.js 한 곳에서 만든다.
   api/_privacy.js 도 같은 함수를 써서 '실제 전송 문자열 = 검증 대상'을 보장한다. */
const { EVAL_FIELDS, readEvalRules, buildEvalBlock } = require('./_eval-rules');
const Pair = require('./_eval-pair.js');

function buildSystem(detailLevel, evalBlock) {
  return [SYSTEM, '', SPEC[detailLevel === 'detailed' ? 'detailed' : 'simple'], '', PHASE_GUIDE, '', CONVEYOR_NOTE]
    .concat(evalBlock ? ['', evalBlock] : []).join('\n');
}

const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: '작업개요 2~4문장. 사진에서 확인된 설비·환경 상태를 포함' },
    flow: { type: 'array', items: { type: 'string' }, description: '시간 순서 작업 단계' },
    phases: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          phase: { type: 'string', enum: PHASES },
          rows: {
            type: 'array',
            description: '작업 내용 한 줄 = 한 행. 한 작업에 위험이 여럿이면 hazards 에 쌍으로 담는다',
            items: {
              type: 'object',
              properties: {
                task: { type: 'string', description: '작업 내용(동작 단위)' },
                hazards: {
                  type: 'array',
                  description: '한 작업의 모든 파악 가능한 위험요인. 각각 독립된 예방대책 배열을 가진다.',
                  items: {
                    type: 'object',
                    properties: {
                      hazard: { type: 'string', description: '위험 요소(발생 조건 + 결과)' },
                      measures: { type: 'array', items: { type: 'string' }, description: '이 위험요인에 해당하는 구체적인 복수 예방대책, 한 항목에 한 대책' },
                      /* 평가 기법을 고른 경우에만 채운다(기본 JSA 는 비운다) */
                      freq: { type: 'string', description: '빈도(가능성) — 고른 기법의 단계 표기 하나만(예: "2"). 설명·메모·괄호를 붙이지 않는다' },
                      sev: { type: 'string', description: '강도(중대성) — 고른 기법의 단계 표기 하나만(예: "3"). 설명·메모·괄호를 붙이지 않는다' },
                      score: { type: 'string', description: '위험도(계산식으로 계산한 숫자)' },
                      grade: { type: 'string', description: '위험도 등급 — 규칙의 등급 이름만 그대로(설명·메모를 붙이지 않는다)' },
                      residual: { type: 'string', description: '감소대책 후 잔여위험도' },
                      check: { type: 'string', description: '체크리스트 판정 — 규칙의 판정 표기 하나만 그대로(예: "적정"·"보완"). 설명·메모를 붙이지 않는다' },
                      m4: { type: 'string', description: '4M 구분(인적·기계적·작업환경·관리적)' }
                    },
                    required: ['hazard', 'measures']
                  }
                },
                /* 예전 모양(단일 쌍)만 내는 모델도 받는다 — normalize 가 첫 쌍으로 읽는다 */
                hazard: { type: 'string', description: '위험 요소(단일 쌍일 때만)' },
                measure: { type: 'string', description: '안전 대책(단일 쌍일 때만)' },
                evidence: { type: 'string', description: '사진 파일명(사진이 전송된 경우) 또는 "입력정보 기반"' }
              },
              required: ['task', 'hazards', 'evidence']
            }
          }
        },
        required: ['phase', 'rows']
      }
    },
    observed: { type: 'array', items: { type: 'string' }, description: '사진이 전송된 경우 사진에서 실제로 확인된 사실(근거 참조 포함), 사진이 없으면 입력정보에서 확인·추론한 항목' },
    needCheck: { type: 'array', items: { type: 'string' }, description: '현장에서 추가 확인이 필요한 사항' },
    coverage: {
      type: 'object',
      description: '상세 버전에서 작업이 단순해 항목이 적은 경우에만 scope=single 로 밝힌다(선택)',
      properties: {
        scope: { type: 'string', description: 'standard 또는 simple(짧은 단순 작업)' },
        complete: { type: 'boolean', description: '근거가 서는 범위의 분석을 마쳤는지' },
        unverified: { type: 'array', items: { type: 'string' }, description: '현장에서 확인해야 할 미확인 범위' }
      }
    },
    ppe: { type: 'array', items: { type: 'string' } },
    tools: { type: 'array', items: { type: 'string' } }
  },
  required: ['summary', 'flow', 'phases', 'observed', 'needCheck']
};

const META_FIELDS = [
  ['site', '사업장'], ['process', '공정'], ['taskName', '작업명'], ['taskSummary', '작업개요'],
  ['date', '작업일자'], ['dept', '작업부서'], ['owner', '작업책임자'], ['crew', '참여인원'],
  ['equipment', '설비·기계장치'], ['permit', '작업허가서'], ['ppe', '보호구·안전장비'],
  ['tools', '작업공구'], ['notes', '특이사항']
];

function buildPrompt(meta, photoNames, video, evalRules) {
  const lines = [];
  lines.push('<작업정보>');
  META_FIELDS.forEach(function (f) {
    const v = String((meta && meta[f[0]]) || '').trim();
    if (v) lines.push(f[1] + ': ' + v.slice(0, 600));
  });
  lines.push('</작업정보>');
  lines.push('');
  if (photoNames.length && video) {
    lines.push('<작업영상 프레임 목록 — 시간 순서>');
    photoNames.forEach(function (n) { lines.push('- ' + n); });
    lines.push('</작업영상 프레임 목록>');
    lines.push('첨부된 이미지는 한 편의 작업 영상에서 일정한 시간 간격으로 뽑은 프레임이다(원본 영상은 전송되지 않았다).');
    lines.push('파일명의 시각(예: "영상 00분03초")이 그 장면의 영상 내 위치이며, 위 목록 순서가 실제 시간 순서다.');
    lines.push('따라서 flow 는 프레임에서 확인되는 장면의 진행 순서(작업전 → 작업시 → 작업종료 후)를 따라 작성한다.');
    lines.push('프레임 사이에 일어났을 것으로 보이는 일은 단정하지 말고, 필요하면 needCheck 에 "프레임 사이 구간 확인 필요(00분03초~00분08초)"처럼 적는다.');
    lines.push('각 행의 evidence 에는 근거가 된 프레임의 파일명(예: "영상 00분03초")을 그대로 적는다.');
    if (evalRules) {
      lines.push('평가 기법이 선택되어 있으므로 각 위험요소의 평가 칸도 영상에서 보고 자연스럽게 판단해 채운다.');
      if (evalRules.kind === 'freq_sev' || evalRules.kind === 'custom' || evalRules.kind === 'fourm') {
        lines.push('영상에서 같은 동작이 반복되거나 장시간 지속되면 빈도를 높게, 드물게 한 번 지나가는 장면이면 낮게 본다. 강도는 그 장면이 실제로 일어났을 때의 결과(부상·설비 손상 범위)로 판단한다.');
        lines.push('프레임 사이 구간 때문에 확신이 낮더라도 근거가 되는 장면을 들어 가장 가까운 빈도·강도 단계를 고르고, 빈도·강도를 빈 문자열로 두지 않는다. 추정인 항목은 needCheck에 "영상 기반 빈도·강도는 현장 확인 필요"처럼 적는다.');
      }
    }
  } else if (photoNames.length) {
    lines.push('<현장사진 목록>');
    photoNames.forEach(function (n) { lines.push('- ' + n); });
    lines.push('</현장사진 목록>');
    lines.push('사진은 위 순서대로 첨부했다. 각 사진 바로 앞의 "[사진 파일명: …]" 표시가 그 사진의 이름이다.');
  } else {
    lines.push('첨부된 사진이 없다. 이 경우 모든 행의 evidence 는 "입력정보 기반"으로 하고, 사진으로 확인했다고 쓰지 않는다.');
    lines.push('observed 에는 "사진에서 확인" 같은 표현을 쓰지 말고 입력정보에서 확인·추론한 항목만 적으며, 추론으로 보는 것은 needCheck 에 현장 확인이 필요하다고 적는다.');
  }
  lines.push('');
  lines.push('위 작업정보' + (photoNames.length ? (video ? '와 작업영상 프레임' : '와 사진') : '') + '을 근거로 JSA 초안을 JSON 으로 만들어라.');
  lines.push('작업명이 비어 있으면 사진에서 확인되는 설비·작업으로 작업명을 정하고, 그 사실을 needCheck 에 "작업명 확인 필요"로 적는다.');
  if (evalRules) {
    lines.push('평가 기법이 선택되어 있으므로 각 hazards 항목의 평가 칸(freq·sev·score·grade 또는 check·grade 등)을 가능한 한 모두 채운다. 근거가 약하면 가장 가까운 단계를 고르고, 추정인 경우 needCheck에 그 사실을 적는다.');
  }
  return lines.join('\n');
}

function cleanText(s, max, stat) {
  var t = String(s == null ? '' : s)
    .replace(/\r/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  var lim = max || 400;
  if (t.length > lim) {
    if (stat && typeof stat === 'object') stat.trunc = (stat.trunc || 0) + 1;
    t = t.slice(0, lim);
  }
  return t;
}

/* 추론·확인불가 표현 — 참조(파일명)가 있다고 내용이 사실로 확인된 것이 아니다.
   파일명이 있어도「추정·입력정보·가림막 뒤·보이지 않음」등은 관측이 아니라 추론/확인불가로 둔다. */
const INFER_TEXT_RE = /추정|추론|입력\s*정보|작업\s*정보|사용자\s*입력|입력\s*값|가림막|가려(?:져|진|서|짐|지)|보이지\s*않|보일\s*수|확인되지\s*않|확인\s*불가|단정할\s*수\s*없|가능성|아마|짐작|예상\s*(?:됨|된다|됩니다)?/;

function parseJsonLoose(text) {
  let t = String(text || '').trim();
  if (!t) return null;
  /* 코드블록·앞뒤 설명이 붙어 오는 경우 방어 */
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  try { return JSON.parse(t); } catch (e) { /* fall through */ }
  const i = t.indexOf('{');
  const j = t.lastIndexOf('}');
  if (i >= 0 && j > i) {
    const cut = t.slice(i, j + 1);
    try { return JSON.parse(cut); } catch (e) { /* fall through */ }
    try { return JSON.parse(cut.replace(/,\s*([}\]])/g, '$1')); } catch (e) { /* fall through */ }
  }
  return null;
}

/* ---- Q34-04 — 전송된 이미지/프레임 근거 대조·평가 점수 보정 ---------------- */
/* 영상 프레임 표기 「영상 MM분SS초」 → 초. 형식이 어긋나면 null */
function parseFrameSeconds(text) {
  const m = String(text == null ? '' : text).match(/영상\s*(?:(\d{1,3})\s*시간\s*)?(\d{1,3})\s*분\s*(\d{1,2})\s*초/);
  if (!m) return null;
  const hh = m[1] ? Number(m[1]) : 0, mm = Number(m[2]), ss = Number(m[3]);
  if (!isFinite(hh) || !isFinite(mm) || !isFinite(ss) || ss >= 60) return null;
  return hh * 3600 + mm * 60 + ss;
}

/* 실제 공급자에게 전송된 이미지/프레임 목록(sentImages)만 정본으로 삼아 근거 참조를 대조한다.
   폴백(Groq·OpenRouter)은 3장만 전송되므로 그 3장 목록을 그대로 받는다. */
function makeEvidenceVerifier(sentImages) {
  const list = Array.isArray(sentImages) ? sentImages : [];
  const labels = [];
  const names = {};        /* 고유 이름(소문자) → 표시 문자열 */
  const nameCount = {};    /* 같은 이름이 몇 번 전송됐는지 */
  const idNames = {};      /* 고유 ID → 대조 가능한 이름 */
  const stamps = {};
  list.forEach(function (im) {
    if (!im) return;
    const nm = String(im.name != null ? im.name : (im.label != null ? im.label : '')).trim();
    if (nm) {
      labels.push(nm);
      const k = nm.toLowerCase();
      nameCount[k] = (nameCount[k] || 0) + 1;
      if (nameCount[k] === 1) names[k] = nm;
    }
    if (im && im.id != null && String(im.id).trim() && nm) idNames[String(im.id).trim().toLowerCase()] = nm.toLowerCase();
    let ts = (typeof im.ts === 'number' && isFinite(im.ts) && im.ts >= 0) ? im.ts : null;
    if (ts == null) ts = parseFrameSeconds(nm);
    if (ts != null && isFinite(ts)) stamps[Math.round(ts * 100) / 100] = true;
  });
  /* 반환: 'unique' | 'ambiguous' | 'id' | false
     같은 이름이 여러 장 전송됐으면 이름만으로는 어느 이미지인지 특정할 수 없다(고유 ID 필요). */
  function isKnownName(tok) {
    const raw = String(tok || '').replace(/^[\s\["'(]+|[\s\]"')]+$/g, '').trim();
    if (!raw) return false;
    const t = raw.toLowerCase();
    if (idNames[t]) return 'id';
    if (nameCount[t] === 1) return 'unique';
    if (nameCount[t] > 1) return 'ambiguous';
    for (let i = 0; i < labels.length; i++) {
      if (labels[i].toLowerCase() === t) return 'id';
    }
    return false;
  }
  function inspect(text) {
    const s = String(text == null ? '' : text);
    const valid = [], invalid = [], ambiguous = [], seen = {};
    function push(list, val) {
      if (!val) return;
      const k = String(val).toLowerCase();
      if (seen[k]) return;
      seen[k] = 1;
      list.push(String(val));
    }
    /* ① 영상 프레임 시각 참조 */
    const reF = /영상\s*(?:\d{1,3}\s*시간\s*)?\d{1,3}\s*분\s*\d{1,2}\s*초/g;
    let m;
    while ((m = reF.exec(s))) {
      const raw = m[0].replace(/\s+/g, ' ');
      const sec = parseFrameSeconds(raw);
      const flat = raw.replace(/\s+/g, '');
      const labelMatch = labels.some(function (l) {
        const lf = String(l).replace(/\s+/g, '');
        return lf && lf === flat;
      });
      if ((sec != null && stamps[Math.round(sec * 100) / 100]) || labelMatch) push(valid, raw);
      else push(invalid, raw);
    }
    /* ② 사진 파일명 참조 */
    const reFile = /[^\s"'<>|·,()\[\]]+\.(?:jpe?g|png|webp|heic|heif|bmp|gif)/gi;
    while ((m = reFile.exec(s))) {
      const tok = m[0].replace(/^\.+|\.+$/g, '');
      const base = tok.split(/[\\/]/).pop();
      const nameHit = isKnownName(base);
      if (nameHit === 'unique' || nameHit === 'id') push(valid, base);
      else if (nameHit === 'ambiguous') push(ambiguous, base);
      else push(invalid, base);
    }
    /* ③ 확장자 없는 전송 라벨 직접 언급 — 중복 이름은 고유하게 식별된 경우만 관측으로 인정 */
    labels.forEach(function (l) {
      if (!l) return;
      const k = l.toLowerCase();
      if (nameCount[k] > 1) return;
      if (s.indexOf(l) >= 0 && !valid.some(function (v) { return v.toLowerCase() === k; })) push(valid, l);
    });
    return { valid: valid, invalid: invalid, ambiguous: ambiguous };
  }
  return { labels: labels, sentCount: labels.length, inspect: inspect };
}

/* Q34-01/Q34-02/Q34-04 — 서버 정규화에서도 같은 엄격 계산 계약을 적용한다.
   AI가 3×3인데 score=1/grade=낮음 같은 틀린 점수를 보내면 규칙값으로 보정하고,
   원래 AI 값은 aiScore/aiGrade 로 남겨 재검토 표시를 붙인다(원문 기록 보존).
   2026-12-28 (Lily P0/P1/P3) — 필드별 기본값 출처 보존·치명 위험 미확정 시 점수화 금지·
   엄격 splitScaleValue·체크리스트/3단계 pending 계약을 api/_eval-pair.js 한 곳에서 쓴다
   (jsa-upgrade.js 와 같은 함수·같은 계약). */
function applyServerEvalToPair(pair, evalRules) {
  return Pair.applyEvalToPair(pair, evalRules);
}
function copyEvalFields(pair, src, evalRules) {
  return Pair.copyEvalFields(pair, src, evalRules);
}

/* 모델이 스키마를 어겨도 화면이 깨지지 않도록 형태를 강제한다.
   SEC-06 FIX-02 — hasImages(실제 전송 이미지 유무)가 정본.
   Q34-04 — 실제 전송된 이미지/프레임 목록(sentImages, 폴백 3장 포함)과 근거 참조를 대조해
   없는 근거를 차단하고 관측/추론/확인불가를 구분한다. 없는 근거를 「입력정보 기반」으로
   자동 둔갑시키지 않는다. 간단 모드도 중요 위험쌍(2번째 쌍 포함)을 보존하고 축약/미분석을 명시한다. */
function normalize(raw, detailLevel, hasImages, opts) {
  const detailed = detailLevel === 'detailed';
  const o = (opts && typeof opts === 'object') ? opts : {};
  const noImages = hasImages === false;
  const evalRules = (o.evalRules && typeof o.evalRules === 'object') ? o.evalRules : null;
  const strictRefs = Array.isArray(o.sentImages);
  const verifier = makeEvidenceVerifier(strictRefs ? o.sentImages : []);
  /* HSE-JSA-FILE-AND-DETAILED-01 — 상한은 폭주 방지용 안전판일 뿐, 상세 모드에서 분석된
     위험·대책 쌍을 조용히 잘라 버리지 않는다. 잘린 항목은 반드시 limitations 에 명시한다. */
  const LIST_CAP = detailed ? 24 : 12;
  const FLOW_CAP = detailed ? 24 : 8;
  const ROW_CAP = detailed ? 60 : 4;
  const PAIR_CAP = 0; // preserve every returned hazard; simplified view must not drop items      /* 0 = 상세 모드는 쌍 상한 없음(분석된 쌍 모두 보존) */
  const tstat = { trunc: 0 };
  const arr = function (v) { return Array.isArray(v) ? v : []; };
  const out = {
    summary: cleanText(raw && raw.summary, 1200, tstat),
    flow: [],
    phases: PHASES.map(function (p) { return { phase: p, rows: [] }; }),
    observed: [],
    observedStatus: [],
    observedLabels: [],
    needCheck: [],
    ppe: [],
    tools: [],
    limitations: [],
    safetyConfirmed: false,
    requiresSiteCheck: true,
    basis: hasImages === true ? 'photo' : (noImages ? 'text' : ''),
    coverageDeclared: (raw && raw.coverage && typeof raw.coverage === 'object') ? {
      scope: String(raw.coverage.scope || '').toLowerCase() === 'simple' ? 'simple' : 'standard',
      complete: typeof raw.coverage.complete === 'boolean' ? raw.coverage.complete : null,
      unverified: arr(raw.coverage.unverified).map(function (x) { return cleanText(x, 200); }).filter(Boolean).slice(0, 12)
    } : null
  };
  const allFlow = arr(raw && raw.flow).map(function (s) { return cleanText(s, 200, tstat); }).filter(Boolean);
  out.flow = allFlow.slice(0, FLOW_CAP);
  const omittedFlow = Math.max(0, allFlow.length - out.flow.length);
  const refNotes = [];
  const obsNotes = [];
  let genericUnverifiable = 0;
  let unlinkedObserved = 0;
  arr(raw && raw.observed).forEach(function (s) {
    let t = cleanText(s, 240, tstat);
    if (!t) return;
    if (noImages) {
      t = t.replace(/사진(?:에서|상에서|상|을\s*통해|으로|에\s*보이는|을\s*보고)\s*/g, '입력정보에서 추정한 ');
      if (t.indexOf('사진') >= 0) t = t.replace(/사진/g, '입력정보');
      out.observed.push(t); out.observedStatus.push('inferred'); out.observedLabels.push('추론');
      return;
    }
    /* 추론·확인불가 표현을 먼저 본다 — 파일명 참조가 있다고 내용이 사실로 확인된 것은 아니다 */
    const inferredByText = INFER_TEXT_RE.test(t);
    if (strictRefs) {
      const refs = verifier.inspect(t);
      const badRefs = (refs.invalid || []).concat(refs.ambiguous || []);
      if (badRefs.length) {
        refNotes.push(badRefs.join(', '));
        const amb = (refs.ambiguous || []).length ? ' (같은 이름의 이미지가 여러 장 — 어느 것인지 특정하려면 고유 이름 필요)' : '';
        out.observed.push('확인 불가 — 전송되지 않은 근거 참조(' + badRefs.join(', ') + ')' + amb + ': ' + t);
        out.observedStatus.push('unverifiable'); out.observedLabels.push('확인 불가');
        return;
      }
      if (inferredByText) { out.observed.push(t); out.observedStatus.push('inferred'); out.observedLabels.push('추론'); return; }
      if (refs.valid.length) { out.observed.push(t); out.observedStatus.push('observed'); out.observedLabels.push('관측'); return; }
      /* 참조가 없는 서술 — 전송된 이미지/프레임과 연결되지 않아 관측으로 확정하지 않는다 */
      unlinkedObserved++;
      obsNotes.push(t.slice(0, 40));
      out.observed.push('확인 불가 — 전송된 이미지/프레임과 연결되지 않은 서술: ' + t);
      out.observedStatus.push('unverifiable'); out.observedLabels.push('확인 불가');
      return;
    }
    if (inferredByText) { out.observed.push(t); out.observedStatus.push('inferred'); out.observedLabels.push('추론'); return; }
    out.observed.push(t); out.observedStatus.push('observed'); out.observedLabels.push('관측');
  });
  const obsBeforeCap = out.observed.length;
  out.observed = out.observed.slice(0, LIST_CAP);
  out.observedStatus = out.observedStatus.slice(0, LIST_CAP);
  out.observedLabels = out.observedLabels.slice(0, LIST_CAP);
  const omittedObserved = Math.max(0, obsBeforeCap - LIST_CAP);
  const rawNeed = arr(raw && raw.needCheck).map(function (s) { return cleanText(s, 240, tstat); }).filter(Boolean);
  out.needCheck = rawNeed.slice(0, LIST_CAP);
  const omittedNeed = Math.max(0, rawNeed.length - out.needCheck.length);
  const rawPpe = arr(raw && raw.ppe).map(function (s) { return cleanText(s, 60, tstat); }).filter(Boolean);
  const rawTools = arr(raw && raw.tools).map(function (s) { return cleanText(s, 60, tstat); }).filter(Boolean);
  out.ppe = rawPpe.slice(0, LIST_CAP);
  out.tools = rawTools.slice(0, LIST_CAP);

  const evCounts = { observed: 0, inferred: 0, unverifiable: 0 };
  let omittedRows = 0, omittedPairs = 0;

  function classifyEvidence(rawEv) {
    if (noImages) return { evidence: '입력정보 기반', status: 'inferred', label: '추론' };
    const rawT = cleanText(rawEv, 160, tstat);
    if (!rawT) return { evidence: '입력정보 기반', status: 'inferred', label: '추론' };
    const inputBased = /입력\s*정보|작업\s*정보|사용자\s*입력|입력\s*값/.test(rawT);
    const inferText = INFER_TEXT_RE.test(rawT);
    if (strictRefs) {
      const refs = verifier.inspect(rawT);
      const badRefs = (refs.invalid || []).concat(refs.ambiguous || []);
      if (badRefs.length) {
        return {
          evidence: '근거 확인 불가 — ' + ((refs.ambiguous || []).length ? '중복 파일명/전송되지 않은 근거 참조' : '전송되지 않은 근거 참조') + '(' + badRefs.join(', ') + ')',
          status: 'unverifiable', label: '확인 불가', rawText: rawT, invalid: badRefs
        };
      }
      /* 추론 표현이 있으면 유효한 파일명이 함께 있어도 관측이 아니라 추론 */
      if (inputBased || inferText) {
        return { evidence: rawT, status: 'inferred', label: '추론', mixed: refs.valid.length > 0 };
      }
      if (refs.valid.length) return { evidence: rawT, status: 'observed', label: '관측' };
      return {
        evidence: '근거 확인 불가 — 전송된 이미지/프레임과 연결되지 않은 근거',
        status: 'unverifiable', label: '확인 불가', rawText: rawT, invalid: [], unlinked: true
      };
    }
    if (inputBased || inferText) return { evidence: rawT, status: 'inferred', label: '추론' };
    return { evidence: rawT, status: 'observed', label: '관측' };
  }

  arr(raw && raw.phases).forEach(function (ph) {
    let name = String((ph && ph.phase) || '');
    /* "작업전", "1.작업전", "1단계 작업전" 같은 표기를 표준 3단계로 모은다 */
    let idx = -1;
    if (/작업\s*전/.test(name) && !/종료/.test(name)) idx = 0;
    else if (/작업\s*시|작업\s*중/.test(name)) idx = 1;
    else if (/종료|작업\s*후/.test(name)) idx = 2;
    if (idx < 0) return;
    arr(ph && ph.rows).forEach(function (r) {
      const task = cleanText(r && r.task, detailed ? 600 : 300, tstat);
      /* 한 작업 내용의 [위험 요소, 안전 대책] 쌍 — 새 모양(hazards)과 예전 모양(hazard/measure) 모두 */
      const pairs = [];
      arr(r && r.hazards).forEach(function (h) {
        const hz = cleanText(h && (h.hazard || h.risk), detailed ? 800 : 300, tstat);
        const ms = cleanText(COV.controlsText(h), detailed ? 16000 : 6000, tstat);
        if (!hz && !ms) return;
        const pair = { hazard: hz, measure: ms };
        /* 평가 기법(빈도×강도·4M·체크리스트)을 고른 경우의 칸 — 값이 있을 때만 담는다 */
        copyEvalFields(pair, h, evalRules);
        applyServerEvalToPair(pair, evalRules);
        pairs.push(pair);
      });
      if (!pairs.length) {
        const hz = cleanText(r && r.hazard, detailed ? 800 : 300, tstat);
        const ms = cleanText(COV.controlsText(r), detailed ? 16000 : 6000, tstat);
        if (hz || ms) {
          const pair = { hazard: hz, measure: ms };
          copyEvalFields(pair, r, evalRules);
          applyServerEvalToPair(pair, evalRules);
          pairs.push(pair);
        }
      }
      if (!task && !pairs.length) return;
      /* 간단·상세 모두 분석된 모든 위험요인을 보존한다. */
      const keptPairs = pairs.length ? (PAIR_CAP ? pairs.slice(0, PAIR_CAP) : pairs.slice()) : [{ hazard: '', measure: '' }];
      if (PAIR_CAP && pairs.length > PAIR_CAP) omittedPairs += pairs.length - PAIR_CAP;
      const ce = classifyEvidence(r && r.evidence);
      evCounts[ce.status] = (evCounts[ce.status] || 0) + 1;
      if (ce.status === 'unverifiable') {
        if (ce.invalid && ce.invalid.length) refNotes.push(ce.invalid.join(', '));
        else genericUnverifiable++;
      }
      const row = {
        task: task,
        /* 예전 필드(첫 쌍) + 쌍 배열 — 화면·저장·PDF 가 둘 다 읽는다 */
        hazard: keptPairs.length ? keptPairs[0].hazard : '',
        measure: keptPairs.length ? keptPairs[0].measure : '',
        hazards: keptPairs,
        /* 무이미지(텍스트 기반) 초안은 사진 파일명 근거를 남기지 않는다 */
        evidence: ce.evidence,
        evidenceStatus: ce.status,
        evidenceLabel: ce.label
      };
      if (ce.mixed) row.evidenceMixed = true;
      if (ce.unlinked) row.evidenceUnlinked = true;
      if (ce.status === 'unverifiable' && ce.rawText) row.evidenceRaw = ce.rawText;
      /* 평가 칸은 쌍(hazards[])에만 두고, 첫 쌍 값을 행에도 비춰 둔다(저장·양식 채우기 호환) */
      if (keptPairs.length) {
        EVAL_FIELDS.forEach(function (k) { if (keptPairs[0][k]) row[k] = keptPairs[0][k]; });
        Pair.EVAL_META_KEYS.forEach(function (k) {
          if (keptPairs[0][k]) row[k] = keptPairs[0][k];
        });
      }
      out.phases[idx].rows.push(row);
    });
  });
  /* 줄 수 상한은 「모델이 폭주하지 않게」 두는 안전판일 뿐 — 13줄·1쪽에 맞추는 값이 아니다 */
  out.phases.forEach(function (p) {
    if (p.rows.length > ROW_CAP) omittedRows += p.rows.length - ROW_CAP;
    p.rows = p.rows.slice(0, ROW_CAP);
  });
  /* 축약·미분석·근거 확인 불가는 결과에 명시한다(안전 확정 금지) */
  if (!detailed) out.limitations.push('간단 모드 — 화면·요약만 단순화한 초안이며 현장 확인 전 안전을 확정하지 않습니다.');
  if (noImages) out.limitations.push('전송된 이미지 없음 — 입력정보 기반 추론입니다(사진 관찰 아님).');
  if (omittedRows) {
    out.limitations.push((detailed ? '표시 안전 한도(단계당 ' + ROW_CAP + '행)를 넘어 ' : '표시 한도로 ') + omittedRows + '행 생략' +
      (detailed ? ' — 이 결과는 일부 행이 빠진 부분 결과입니다.' : ' — 상세 모드로 다시 분석하세요.'));
    out.needCheck.push('일부 행이 표시 한도로 생략됨(' + omittedRows + '행) — 현장 확인·상세 재분석 필요');
  }
  if (omittedPairs) {
    out.limitations.push('위험쌍 한도로 ' + omittedPairs + '쌍 생략 — 상세 모드로 다시 분석하세요.');
    out.needCheck.push('일부 위험쌍이 생략됨(' + omittedPairs + '쌍) — 현장 확인 필요');
  }
  if (omittedFlow) {
    out.limitations.push('작업 Flow 한도(' + FLOW_CAP + '단계)를 넘어 ' + omittedFlow + '단계 생략' + (detailed ? ' — 이 결과는 부분 결과입니다.' : ''));
  }
  if (omittedObserved) out.limitations.push('관측 항목 한도(' + LIST_CAP + '개)를 넘어 ' + omittedObserved + '개 생략');
  if (omittedNeed) out.limitations.push('확인 필요 항목 한도(' + LIST_CAP + '개)를 넘어 ' + omittedNeed + '개 생략');
  if (tstat.trunc) out.limitations.push('긴 문장 잘림 — 일부 문장이 칸 길이 한도로 줄어들었습니다(' + tstat.trunc + '곳). 원문 확인이 필요합니다.');
  const refNotesUniq = Array.from(new Set(refNotes)).slice(0, 6);
  if (refNotesUniq.length) {
    out.limitations.push('전송되지 않은 근거 참조 차단: ' + refNotesUniq.join(', '));
    out.needCheck.push('근거 확인 필요 — 전송되지 않은 근거 참조(' + refNotesUniq.join(', ') + ')는 확인 불가로 표시했습니다.');
  }
  if (unlinkedObserved) {
    out.limitations.push('전송된 이미지와 연결되지 않은 관측 서술 ' + unlinkedObserved + '건 — 확인 불가로 표시했습니다.');
    out.needCheck.push('근거 확인 필요 — 전송된 이미지/프레임과 연결되지 않은 서술 ' + unlinkedObserved + '건(' + obsNotes.slice(0, 3).join(' / ') + ')');
  }
  if (genericUnverifiable) {
    out.limitations.push('근거 참조를 확인할 수 없는 행 ' + genericUnverifiable + '건');
    out.needCheck.push('근거 참조 확인 필요 — ' + genericUnverifiable + '건은 전송된 이미지/프레임과 연결되지 않았습니다.');
  }
  out.evidenceSummary = {
    sentImages: verifier.sentCount,
    observed: evCounts.observed,
    inferred: evCounts.inferred,
    unverifiable: evCounts.unverifiable,
    total: evCounts.observed + evCounts.inferred + evCounts.unverifiable
  };
  return out;
}

/* 행 수 = 표에서 실제로 그려지는 줄(작업 내용 × 위험요소 쌍) */
function countRows(result) {
  return (result.phases || []).reduce(function (n, p) {
    return n + (p.rows || []).reduce(function (m, r) {
      return m + Math.max(1, (r.hazards || []).length);
    }, 0);
  }, 0);
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

/* 시간 상한이 붙은 AbortController — 다른 쪽이 먼저 성공하면 stop() 으로 그 요청을 즉시 끊는다. */
function makeAbort(timeoutMs) {
  const ctl = new AbortController();
  const a = { ctl: ctl, done: false, timedOut: false };
  a.timer = setTimeout(function () { if (!a.done) { a.timedOut = true; ctl.abort(); } }, Math.max(1, timeoutMs | 0));
  /* 정상 종료: 타이머만 해제(요청은 이미 끝났다) */
  a.finish = function () { if (!a.done) { a.done = true; clearTimeout(a.timer); } };
  /* 중단: 다른 쪽이 이겼으니 이 요청은 버린다 */
  a.stop = function () {
    if (a.done) return;
    a.done = true;
    a.timedOut = true;
    clearTimeout(a.timer);
    try { ctl.abort(); } catch (e) { /* ignore */ }
  };
  return a;
}

/* 배열에서 n장을 균등 간격으로 고른다(첫·중간·끝). */
function pickEven(arr, n) {
  const a = Array.isArray(arr) ? arr : [];
  if (a.length <= n) return a.slice();
  const out = [];
  for (let i = 0; i < n; i++) out.push(a[Math.round(i * (a.length - 1) / (n - 1))]);
  return out;
}

async function callModel(model, parts, timeoutMs, useSchema, opts) {
  const key = process.env.GEMINI_API_KEY;
  /* 헤지드에서 넘겨받은 abort 가 있으면 그것을 쓴다(다른 쪽 승리 시 즉시 중단). */
  const own = !(opts && opts.abort);
  const ab = own ? makeAbort(timeoutMs) : opts.abort;
  const ctl = ab.ctl;
  const baseGen = { temperature: 0.2, topP: 0.9, maxOutputTokens: (opts && opts.maxTokens) || 4096 };
  const schema = (opts && opts.schema) || SCHEMA;   /* mode:'split' 은 자기 스키마를 넘긴다 */
  let gen = Object.assign({}, baseGen);
  if (useSchema) {
    gen.responseMimeType = 'application/json';
    gen.responseSchema = schema;
  }
  if (!/-lite/.test(model)) gen.thinkingConfig = { thinkingLevel: 'low' };
  const send = async function (g) {
    const res = await fetch(ENDPOINT + '/' + model + ':generateContent', {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      signal: ctl.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: (opts && opts.system) || SYSTEM }] },
        contents: [{ role: 'user', parts: parts }],
        generationConfig: g
      })
    });
    const text = await res.text();
    let j = {};
    try { j = JSON.parse(text); } catch (e) { j = {}; }
    return { res: res, j: j, rawText: text };
  };
  const attempts = opts && opts.attempts;
  try {
    /* [R2 CALL-BOUND] dispatch 마다 상한 확인 */
    if (!attemptGuard(attempts)) return { ok: false, status: 0, reason: 'attempt_cap' };
    let r = await send(gen);
    /* 오류 인식형 400 정책: 명시적으로 거절된 옵션만 빼서, 달라진 payload 로 최대 2회 재시도.
       일반·사유 미상 400 은 재시도하지 않는다(같은 payload 재전송 금지). */
    const sentConfigs = new Set([JSON.stringify(gen)]);
    for (let retryN = 0; r.res.status === 400 && retryN < 2; retryN++) {
      const next = HTTP400.nextGenerationConfigOn400(gen, r.j, r.rawText);
      if (!next) break;
      const nextKey = JSON.stringify(next);
      if (sentConfigs.has(nextKey)) break;
      if (!attemptGuard(attempts)) return { ok: false, status: r.res.status, reason: 'attempt_cap' };
      sentConfigs.add(nextKey);
      gen = next;
      r = await send(gen);
    }
    if (!r.res.ok) {
      const msg = (r.j && r.j.error && r.j.error.message) || '';
      return { ok: false, status: r.res.status, reason: 'provider_http_error' };
    }
    const cand = ((r.j.candidates || [])[0]) || {};
    const partsOut = (cand.content && cand.content.parts) || [];
    const out = partsOut.map(function (p) { return p.text || ''; }).join('').trim();
    if (!out) {
      const why = (r.j.promptFeedback && r.j.promptFeedback.blockReason) || cand.finishReason || 'empty';
      return { ok: false, status: 200, reason: 'provider_empty' };
    }
    if(RESPONSE.hasCredential(out,undefined))return {ok:false,status:200,kind:'error',reason:'provider_response_blocked'};
    return { ok: true, text: out, finish: cand.finishReason || '' };
  } catch (e) {
    return { ok: false, status: 0, reason: ctl.signal.aborted ? 'timeout' : 'provider_transport_error' };
  } finally {
    if (own) ab.finish();
  }
}

/* OpenAI 호환 비전 chat/completions — Groq·OpenRouter 공용 (사진은 data URL 로 보낸다) */
async function visionChat(opts) {
  const own = !(opts && opts.abort);
  const ab = own ? makeAbort(opts.timeoutMs) : opts.abort;
  const ctl = ab.ctl;
  const content = [{ type: 'text', text: String(opts.promptText || '') }];
  (opts.images || []).forEach(function (im) {
    content.push({ type: 'text', text: '[사진 파일명: ' + im.name + ']' });
    content.push({ type: 'image_url', image_url: { url: 'data:' + im.mimeType + ';base64,' + im.data } });
  });
  const body = {
    model: opts.model,
    messages: [
      { role: 'system', content: String(opts.systemText || '') },
      { role: 'user', content: content }
    ],
    temperature: 0.2,
    top_p: 0.9,
    max_tokens: opts.maxTokens || 4096
  };
  const headers = Object.assign({
    'Content-Type': 'application/json',
    'User-Agent': CHAT_USER_AGENT,
    Authorization: 'Bearer ' + opts.key
  }, opts.headers || {});
  try {
    /* [R2 CALL-BOUND] dispatch 마다 상한 확인 */
    if (!attemptGuard(opts && opts.attempts)) return { ok: false, status: 0, reason: 'attempt_cap' };
    const res = await fetch(opts.endpoint, {
      method: 'POST', redirect: 'error', headers: headers, signal: ctl.signal, body: JSON.stringify(body)
    });
    const text = await res.text();
    let j = {};
    try { j = JSON.parse(text); } catch (e) { j = {}; }
    if (!res.ok) {
      const err = (j && j.error) || {};
      const msg = typeof err === 'string' ? err : (err.message || err.code || '');
      return { ok: false, status: res.status, reason: 'provider_http_error' };
    }
    const ch = ((j && j.choices) || [])[0] || {};
    const out = String((ch.message && ch.message.content) || '').trim();
    if (!out) return { ok: false, status: 200, reason: 'provider_empty' };
    if(RESPONSE.hasCredential(out,undefined))return {ok:false,status:200,kind:'error',reason:'provider_response_blocked'};
    return { ok: true, text: out, truncated: ch.finish_reason === 'length' };
  } catch (e) {
    return { ok: false, status: 0, reason: ctl.signal.aborted ? 'timeout' : 'provider_transport_error' };
  } finally {
    if (own) ab.finish();
  }
}

/* 백업 모델용 JSON 스키마 지시 — OpenAI 호환 모델은 responseSchema 를 모르므로 글로 준다 */
const BACKUP_JSON_NOTE = [
  '',
  '[출력 형식 — 아래 키를 모두 가진 JSON 객체 하나만 출력하고, 코드블록·설명 문장을 붙이지 않는다]',
  '{"summary":"작업개요 2~4문장","flow":["1. ...","2. ..."],',
  ' "phases":[{"phase":"1. 작업전","rows":[{"task":"","hazards":[{"hazard":"","measures":["예방대책"]}],"evidence":""}]},',
  '           {"phase":"2. 작업시","rows":[...]},{"phase":"3. 작업종료 후","rows":[...]}],',
  ' "observed":["사진 또는 입력정보에서 확인된 항목"],"needCheck":["추가 확인 필요 사항"],"coverage":{"scope":"standard","complete":true,"unverified":[]},"ppe":["보호구"],"tools":["공구"]}',
  'summary·observed·needCheck 는 비우지 말고 채운다. 각 hazards 항목의 measures에 실제로 필요한 예방대책을 별개 항목으로 담는다.',
  '한 작업 내용에 위험이 여럿이면 하나의 row 안 hazards 배열에 쌍을 여러 개 넣는다(작업 내용을 반복해 행을 늘리지 않는다).',
  '짧은 단순 작업이면 억지로 늘리지 말고 coverage.scope="simple" 과 unverified·needCheck 로 미확인 범위를 밝힌다.'
].join('\n');

/* 백업 모델(OpenAI 호환)에도 평가 기법(eval)이 있을 때는 그 칸을 JSON 예시·지시에 넣는다.
   2026-12-28 — 전에는 eval 키 없이 보내 모델이 빈도·강도를 자주 빠뜨렸다. */
function backupJsonNote(evalRules) {
  if (!evalRules || !evalRules.kind) return BACKUP_JSON_NOTE;
  const kind = evalRules.kind;
  let fields = '', keys = '';
  if (kind === 'freq_sev' || kind === 'custom' || kind === 'fourm') {
    const fEx = evalRules.freq && evalRules.freq.items && evalRules.freq.items.length ? evalRules.freq.items[evalRules.freq.items.length - 1].label : '3';
    const sEx = evalRules.sev && evalRules.sev.items && evalRules.sev.items.length ? evalRules.sev.items[evalRules.sev.items.length - 1].label : '3';
    fields = ',"freq":"' + fEx + '","sev":"' + sEx + '","score":"1~9 숫자","grade":"등급 이름"';
    keys = 'freq·sev·score·grade';
    if (kind === 'fourm') fields = ',"m4":"인적·기계적·작업환경·관리적 중 하나","score":"1~9 숫자","grade":"등급 이름"';
  } else if (kind === 'checklist') {
    const cl = (evalRules.check && evalRules.check.items && evalRules.check.items.length) ? evalRules.check.items.map(function (i) { return i.label; }).join('|') : '적정|보완';
    fields = ',"check":"' + cl + ' 중 하나"';
    keys = 'check';
  } else if (kind === 'level3') {
    const gl = (evalRules.grades && evalRules.grades.length) ? evalRules.grades.map(function (g) { return g.label; }).join('|') : '하|중|상';
    fields = ',"grade":"' + gl + ' 중 하나"';
    keys = 'grade';
  }
  return BACKUP_JSON_NOTE
    .replace('{"hazard":"","measures":["예방대책"]}', '{"hazard":"","measures":["예방대책"]' + fields + '}')
    .replace('summary·observed·needCheck 는 비우지 말고 채운다.', 'summary·observed·needCheck 는 비우지 말고 채운다. 선택한 평가 기법의 칸(' + keys + ')도 비우지 말고 근거가 약하면 가장 가까운 단계로라도 채우고 needCheck에 검토 필요를 적는다.');
}

/* 응답 문자열 → 채택 가능한 JSA 인지 확인한다(파싱·정규화·행 수). */
function usableResult(r, detailLevel, hasImages, opts) {
  if (!r || !r.ok) return null;
  const parsed = parseJsonLoose(r.text);
  if (!parsed) return null;
  const result = normalize(parsed, detailLevel, hasImages, opts);
  const rows = countRows(result);
  if (!rows && !result.flow.length) return null;
  return { result: result, rows: rows };
}

/* ---- 1순위 Gemini ∥ 2순위 Groq 헤지드 분석 ------------------------------------
   · Gemini 첫 호출을 띄우고 HEDGE_MS(2027-01-01 부터 상세 모드도 같은 9초) 안에 답이 없으면 Groq(프레임 3장)을 동시에 띄운다.
   · 둘 중 먼저 '쓸 만한' 결과를 낸 쪽을 채택하고, 다른 쪽 요청은 AbortController 로 끊는다.
   · Gemini 가 먼저 실패(429·503·키 오류)하면 기다리지 않고 곧바로 Groq 을 띄운다.
   · 둘 다 실패하면 { reason } 으로 끝나 호출한 쪽이 OpenRouter 로 이어 간다.
   반환: { provider, model, result, rows, truncated, hedged } 또는 { reason, tries } */
async function hedgedPrimary(ctx) {
  const started = ctx.started || Date.now();
  const phaseEnd = started + GEMINI_PHASE_MS;
  const tries = [];
  const images = pickEven(ctx.images || [], BACKUP_PHOTO_MAX);
  const groqSentImages = images.map(function (im) { return { name: im && im.name, ts: im && im.ts }; });
  const geminiSentImages = Array.isArray(ctx.geminiSentImages) ? ctx.geminiSentImages : (ctx.images || []).map(function (im) { return { name: im && im.name, ts: im && im.ts }; });
  const hasImages = (ctx.images || []).length > 0;
  const nOpts = { evalRules: ctx.evalRules || null, isVideo: !!ctx.isVideo };
  const state = { settled: false, winner: '', geminiDone: false, groqStarted: false, groqDone: false, hedged: false };
  let geminiAb = null, groqAb = null, hedgeTimer = null, wake = null;
  const outcome = new Promise(function (r) { wake = r; });

  function stopLosers(keep) {
    if (hedgeTimer) { clearTimeout(hedgeTimer); hedgeTimer = null; }
    if (keep !== 'gemini' && geminiAb) geminiAb.stop();
    if (keep !== 'groq' && groqAb) groqAb.stop();
  }
  function settle(win, payload) {
    if (state.settled) return;
    state.settled = true;
    state.winner = win;
    stopLosers(win);
    wake(payload);
  }
  function exhausted() {
    if (state.settled || !state.geminiDone) return;
    if (!state.groqStarted) { startGroq(); return; }
    if (state.groqDone) settle('none', { reason: tries.join(' | ').slice(0, 300), tries: tries });
  }

  /* 2순위 Groq — 헤지 타이머 또는 Gemini 실패 시 한 번 띄운다.
     [2026-12-30] 무료 모델이 여러 개면 차례로 시도하고, 일시 실패(타임아웃·5xx·응답 없음)는
     같은 모델을 1회만 재시도한다(429 한도는 재시도하지 않음). 재시도는 Gemini 단계가 끝나기 전까지의
     남은 시간 안에서만 — 무료 호출을 늘리지 않고 일시 장애만 넘긴다. */
  function startGroq() {
    if (state.groqStarted || state.settled) return;
    state.groqStarted = true;
    const key = process.env.GROQ_API_KEY;
    if (!key) { tries.push('groq skipped:no_key'); state.groqDone = true; exhausted(); return; }
    const until = Math.min(started + GROQ_UNTIL_MS, started + BUDGET_MS);
    const models = GROQ_VISION_MODELS.length ? GROQ_VISION_MODELS : [];
    (async function () {
      for (let gi = 0; gi < models.length; gi++) {
        const model = models[gi];
        for (let attempt = 0; attempt < 2; attempt++) {
          if (state.settled) return;
          const capUntil = attempt === 0 ? until : Math.min(until, phaseEnd);
          const left = Math.min(GROQ_CALL_MS, capUntil - Date.now());
          if (left < 6000) { tries.push('groq skipped:budget'); state.groqDone = true; exhausted(); return; }
          groqAb = makeAbort(left);
          let r;
          try {
            r = await visionChat({
              endpoint: GROQ_ENDPOINT, key: key, model: model,
              systemText: ctx.systemText + backupJsonNote(ctx.evalRules), promptText: ctx.promptText, images: images,
              headers: {}, timeoutMs: left, maxTokens: Math.min(ctx.maxTokens || 4096, 8192), abort: groqAb,
              attempts: ctx.attempts
            });
          } catch (e) { r = { ok: false, status: 0, reason: 'provider_transport_error' }; }
          if (state.settled) return;
          const u = usableResult(r, ctx.detailLevel, hasImages, Object.assign({ sentImages: groqSentImages }, nOpts));
          if (u) {
            settle('groq', { provider: 'groq', model: model, result: u.result, rows: u.rows, truncated: !!r.truncated, hedged: state.hedged });
            return;
          }
          tries.push('groq ' + model + ' ' + (r.status || '') + ' ' + (r.reason || '') + (r.ok ? ' unusable' : ''));
          const transient = !r.ok && (r.reason === 'timeout' || r.reason === 'provider_transport_error' || r.reason === 'provider_empty' || r.status >= 500);
          if (attempt === 0 && transient && (Math.min(until, phaseEnd) - Date.now()) >= 10000) continue;
          break;
        }
      }
      state.groqDone = true;
      exhausted();
    })();
  }

  /* 1순위 Gemini — 모델 순서대로, 429·503 만 짧게 재시도(타임아웃은 재시도하지 않는다) */
  (async function () {
    const models = ctx.models || [];
    for (let mi = 0; mi < models.length; mi++) {
      if (state.settled) break;
      const model = models[mi];
      let left = Math.min(GEMINI_CALL_MS, phaseEnd - Date.now());
      if (left < 8000) { tries.push('gemini skipped:budget'); break; }
      geminiAb = makeAbort(left);
      let r = await callModel(model, ctx.parts, left, true, Object.assign({}, ctx.callOpts, { abort: geminiAb, attempts: ctx.attempts }));
      if (state.settled) break;
      if (!r.ok && (r.status === 429 || r.status === 500 || r.status === 502 || r.status === 503 || r.status === 504) && (phaseEnd - Date.now()) > 10000) {
        await sleep(700);
        if (state.settled) break;
        left = Math.min(GEMINI_CALL_MS, phaseEnd - Date.now());
        if (left > 6000) {
          geminiAb = makeAbort(left);
          r = await callModel(model, ctx.parts, left, true, Object.assign({}, ctx.callOpts, { abort: geminiAb, attempts: ctx.attempts }));
          if (state.settled) break;
        }
      }
      if (r.ok) {
        const u = usableResult(r, ctx.detailLevel, hasImages, Object.assign({ sentImages: geminiSentImages }, nOpts));
        if (u) {
          settle('gemini', { provider: 'gemini', model: model, result: u.result, rows: u.rows, truncated: r.finish === 'MAX_TOKENS', hedged: state.hedged });
          return;
        }
        tries.push(model + ' unusable');
        /* 형식이 깨진 응답이면 다음 모델로 가면서 Groq 도 함께 띄운다(일시 장애와 같은 폴백 경로) */
        if (!state.groqStarted) startGroq();
        continue;
      }
      tries.push(model + ' ' + (r.status || '') + ' ' + (r.reason || ''));
      /* Gemini 가 먼저 실패했으면 Groq 을 기다릴 이유가 없다 — 바로 띄운다 */
      if (!state.groqStarted) startGroq();
    }
    state.geminiDone = true;
    exhausted();
  })();

  const hedgeWait = hedgeMsFor(ctx.detailLevel);
  if (hedgeWait > 0 && process.env.GROQ_API_KEY) {
    hedgeTimer = setTimeout(function () { hedgeTimer = null; if (!state.settled) { state.hedged = true; startGroq(); } }, hedgeWait);
  }

  return outcome;
}

/* Gemini·Groq 실패 시 3순위 OpenRouter 로 같은 JSA 초안을 만든다. */
async function backupAnalyze(ctx) {
  const started = ctx.started || Date.now();
  const tries = [];
  /* 영상은 8장을 받지만 백업은 3장만 보낸다 — 앞 3장만 자르면 전부 '작업전' 구간이 되어
     시간 순서가 사라지므로, 처음·중간·끝을 균등 간격으로 고른다. */
  const images = pickEven(ctx.images || [], BACKUP_PHOTO_MAX);
  const sentImages = images.map(function (im) { return { name: im && im.name, ts: im && im.ts }; });
  const hasImages = (ctx.images || []).length > 0;
  const nOpts = { evalRules: ctx.evalRules || null, isVideo: !!ctx.isVideo, sentImages: sentImages };
  const chains = [
    { provider: 'groq', endpoint: GROQ_ENDPOINT, key: process.env.GROQ_API_KEY, models: GROQ_VISION_MODELS, headers: {}, maxTokens: Math.min(ctx.maxTokens || 4096, 8192), untilMs: 78000, callMs: 24000 },
    { provider: 'openrouter', endpoint: OPENROUTER_ENDPOINT, key: process.env.OPENROUTER_API_KEY, models: OPENROUTER_VISION_MODELS, headers: { 'HTTP-Referer': OPENROUTER_REFERER, 'X-Title': 'HSE-Hub' }, maxTokens: 4096, untilMs: 108000, callMs: 28000 }
  ];
  const only = Array.isArray(ctx.only) ? ctx.only : null;
  for (const chain of chains) {
    if (only && only.indexOf(chain.provider) < 0) continue;
    if (!chain.key) { tries.push(chain.provider + ' skipped:no_key'); continue; }
    /* 공급자마다 자기 마감 시각이 있다 — Gemini 가 늦어도 여기 몫은 남아 있다. */
    const chainDeadline = Math.min(started + chain.untilMs, started + BUDGET_MS);
    for (let mi = 0; mi < chain.models.length; mi++) {
      const model = chain.models[mi];
      const left = chainDeadline - Date.now();
      if (left < 6000) { tries.push(chain.provider + ' skipped:budget'); break; }
      /* [2026-12-30] 남은 시간을 남은 무료 모델 수로 나눠 공평하게 쓴다 —
         앞 모델이 응답 없이 끌어도 뒤 무료 모델이 차례를 받는다(전에는 앞 두 모델이 예산을 다 써
         세 번째 무료 모델은 시도조차 못 했다). */
      const remainingModels = Math.max(1, chain.models.length - mi);
      const fair = Math.floor((left - 1500) / remainingModels);
      const timeoutMs = Math.max(6000, Math.min(chain.callMs, fair > 0 ? fair : left - 1500));
      const r = await visionChat({
        endpoint: chain.endpoint, key: chain.key, model: model,
        systemText: ctx.systemText + backupJsonNote(ctx.evalRules), promptText: ctx.promptText, images: images,
        headers: chain.headers,
        timeoutMs: timeoutMs,
        maxTokens: chain.maxTokens,
        attempts: ctx.attempts
      });
      if (!r.ok) { tries.push(chain.provider + ' ' + model + ' ' + (r.status || '') + ' ' + (r.reason || '')); continue; }
      const u = usableResult(r, ctx.detailLevel, hasImages, nOpts);
      if (!u) { tries.push(chain.provider + ' ' + model + ' unusable'); continue; }
      return { provider: chain.provider, model: model, result: u.result, rows: u.rows, truncated: !!r.truncated };
    }
  }
  return { reason: tries.join(' | ').slice(0, 300), tries: tries };
}

/* -------------------- 0순위: 사용자가 연결한 본인 AI 키(BYOK) --------------------
   · 키가 있으면 서버 무료 체인보다 먼저 이 키로 분석한다. 성공하면 provider 'user:<공급자>'.
   · 실패하면 키 문제(auth)·한도(quota)로 나눠 안내 문구를 만들고, fallbackToServer=true 인 경우에만
     서버 체인으로 넘어가며 userKeyWarning 을 응답에 붙인다. 기본값은 false 이며, 그때는
     서버 체인을 타지 않고 명확한 한국어 안내를 돌려준다. 어느 경우에도 키 문자열은 응답·로그에 남기지 않는다. */
async function analyzeWithUserKey(ctx) {
  const started = ctx.started || Date.now();
  const models = BYOK.modelsFor(ctx.userKey.provider, 'vision');
  const tries = [];
  let lastKind = 'error';
  const isChat = ctx.userKey.provider !== 'gemini';
  const systemText = ctx.systemText + (isChat ? backupJsonNote(ctx.evalRules) : '');
  const hasImages = (ctx.images || []).length > 0;
  const byokSentImages = (ctx.images || []).map(function (im) { return { name: im && im.name, ts: im && im.ts }; });
  const nOpts = { evalRules: ctx.evalRules || null, isVideo: !!ctx.isVideo, sentImages: byokSentImages };
  for (const model of models) {
    const left = ctx.deadline - Date.now();
    if (left < 15000) { tries.push(model + ' budget'); break; }
    const r = await BYOK.callProvider({
      provider: ctx.userKey.provider,
      apiKey: ctx.userKey.apiKey,
      model: model,
      system: systemText,
      prompt: ctx.promptText,
      images: ctx.images,
      schema: isChat ? null : SCHEMA,
      jsonMode: ctx.userKey.provider === 'openai',
      maxTokens: ctx.maxTokens,
      timeoutMs: Math.min(45000, left - 5000)
    });
    if (!r.ok) {
      lastKind = r.kind || 'error';
      tries.push(model + ' ' + (r.status || '') + ' ' + (r.reason || ''));
      /* 키 자체가 잘못됐으면 모델을 바꿔도 같다 — 바로 멈춘다 */
      if (r.kind === 'auth') break;
      continue;
    }
    const parsed = parseJsonLoose(r.text);
    if (!parsed) { tries.push(model + ' unparsable'); continue; }
    const result = normalize(parsed, ctx.detailLevel, hasImages, nOpts);
    const rows = countRows(result);
    if (!rows && !result.flow.length) { tries.push(model + ' empty_result'); continue; }
    return { ok: true, provider: ctx.userKey.provider, model: model, result: result, rows: rows, truncated: !!r.truncated };
  }
  return { ok: false, kind: lastKind, reason: tries.join(' | ').slice(0, 300) };
}

async function readBody(req) {
  const rb = await RL.readBody(req, 'jsa-analyze');
  if (!rb.ok) {
    if (rb.invalidJson) {
      const e = new Error('invalid_json');
      e.invalidJson = true;
      throw e;
    }
    const e = new Error('payload_too_large');
    e.tooLarge = true;
    throw e;
  }
  return rb.body;
}

/* ============================================================================
   mode:'split' — 작업 목록 문서 → 공정·작업별 작업 카드 목록
   · 입력은 브라우저가 이미 읽어 낸 「원문 텍스트」뿐이다(사진·파일 본문 없음).
     → 토큰·시간이 JSA 분석보다 훨씬 작고, 무료 티어 한도에 부담을 주지 않는다.
   · AI(Gemini → Groq → OpenRouter)가 모두 실패해도 규칙 기반 분리(ruleSplit)로
     항상 목록을 돌려준다 — 화면이 빈 채로 멈추지 않는다.
   · 만든 목록은 화면에서 사용자가 고치고 고른 뒤, 한 건씩 기존 /api/jsa-analyze 로
     JSA 초안을 만든다(이 엔드포인트는 목록만 만든다).
   ========================================================================== */
const SPLIT_MAX_TASKS = 12;
const SPLIT_MAX_TEXT = 60000;
const SPLIT_SCHEMA = {
  type: 'object',
  properties: {
    tasks: {
      type: 'array',
      description: '문서에 적힌 작업 하나당 항목 하나(최대 12개)',
      items: {
        type: 'object',
        properties: {
          taskName: { type: 'string', description: '작업명 — 동작 중심으로 40자 안팎' },
          process: { type: 'string', description: '그 작업이 속한 공정·설비 구역 이름(문서에 없으면 빈 문자열)' },
          summary: { type: 'string', description: '문서에 적힌 내용만으로 쓴 작업개요 1~2문장' },
          permit: { type: 'string', description: '문서에 작업허가서 종류가 적혀 있으면 그 값' },
          keyPoints: { type: 'array', items: { type: 'string' }, description: '문서에 적힌 핵심 설비·물질·조건 키워드(최대 5개)' }
        },
        required: ['taskName', 'process', 'summary']
      }
    },
    note: { type: 'string', description: '분리하면서 애매했던 점(없으면 빈 문자열)' }
  },
  required: ['tasks']
};
const SPLIT_SYSTEM = [
  '너는 한국 사업장의 안전보건 담당자를 돕는 문서 구조 분석 보조다.',
  '사용자가 올린 「작업 목록 문서」의 원문 텍스트를 읽고, 그 안의 작업을 JSA(작업안전분석) 단위로 나눈다.',
  '',
  '[절대 규칙]',
  '1. 문서에 실제로 적힌 작업만 만든다. 문서에 없는 작업을 지어내지 않는다.',
  '2. 표·목록의 머리행(작업명·공정·No·구분 같은 제목), 페이지 번호, 회사명·서명·개정 이력·결재란은 작업이 아니다. 빼고 센다.',
  '3. 공정(또는 설비 구역)이 문서에 나뉘어 있으면 그 이름을 process 에 그대로 적는다. 없으면 빈 문자열로 둔다.',
  '4. taskName 은 동작이 드러나게 쓴다(예: "컨베이어 롤러 청소"). 40자 안팎. 문서의 표현을 우선한다.',
  '5. summary 는 문서에 적힌 내용만으로 1~2문장. 문서에 없는 위험요인·대책을 여기에 쓰지 않는다.',
  '6. 같은 작업이 여러 번 적혀 있으면(여러 쪽에 반복 등) 하나로 합친다.',
  '7. 작업이 12개를 넘으면 문서 순서대로 앞의 12개만 남기고 note 에 "작업이 12개를 넘어 앞 12개만 담았다"고 적는다.',
  '8. 문서 전체가 작업 하나를 설명하면 tasks 에 1개만 담는다(억지로 나누지 않는다).',
  '9. 한국어로 쓴다. 한자·중국어·일본어 단어를 섞지 않는다(공구·설비 이름도 한국어로).',
  '10. 출력은 지정된 JSON 스키마만 — 설명 문장·마크다운·코드블록을 붙이지 않는다.'
].join('\n');

function splitPrompt(text, meta) {
  const m = meta || {};
  const head = [];
  ['site:사업장', 'process:공정', 'dept:작업부서', 'date:작업일자'].forEach(function (pair) {
    const k = pair.split(':')[0];
    const v = String(m[k] || '').trim();
    if (v) head.push(pair.split(':')[1] + ': ' + v.slice(0, 120));
  });
  return [
    head.length ? '<화면에서 입력한 정보>' : '',
    head.join('\n'),
    head.length ? '</화면에서 입력한 정보>' : '',
    '<문서 원문>',
    text,
    '</문서 원문>',
    '',
    '위 문서의 작업을 JSA 단위로 나누어 JSON 으로만 답하라.',
    '문서에 공정 구분이 있으면 공정별로, 없으면 작업별로 나눈다. 작업이 하나뿐이면 1개만 담는다.'
  ].filter(function (s) { return s !== ''; }).join('\n');
}

/* 모델 응답 → 화면이 쓸 수 있는 작업 목록(형태 강제·중복 제거·상한) */
function normalizeSplit(raw) {
  const arr = Array.isArray(raw && raw.tasks) ? raw.tasks : Array.isArray(raw) ? raw : [];
  const out = [];
  const seen = Object.create(null);
  arr.forEach(function (t) {
    if (!t) return;
    const name = cleanText(typeof t === 'string' ? t : (t.taskName || t.name || t.task), 120).replace(/\s+/g, ' ').trim();
    if (!name) return;
    const key = name.replace(/[\s·\-_.]/g, '').toLowerCase();
    if (seen[key]) return;
    seen[key] = 1;
    const kp = Array.isArray(t.keyPoints) ? t.keyPoints : (Array.isArray(t.keywords) ? t.keywords : []);
    out.push({
      taskName: name.slice(0, 80),
      process: cleanText(t.process || t.section || '', 80),
      summary: cleanText(t.summary || t.detail || '', 600),
      permit: cleanText(t.permit || '', 40),
      keyPoints: kp.map(function (x) { return cleanText(x, 40); }).filter(Boolean).slice(0, 5)
    });
  });
  const note = cleanText(raw && raw.note, 240);
  return { tasks: out.slice(0, SPLIT_MAX_TASKS), note: note };
}

/* AI 를 못 쓸 때(키 없음·한도·장애) 문서 원문에서 규칙으로 작업을 뽑는다.
   완벽하지 않지만 「빈 화면」보다 낫고, 화면에서 사용자가 이름을 고쳐 쓸 수 있다.
   · 표를 글자로 뽑은 문서(Excel·CSV·Word 표)는 머리행의 열 이름(작업명·공정·개요)을
     먼저 읽어 그 열을 그대로 쓴다 — 첫 칸이 번호·공정명이어도 작업명을 헷갈리지 않는다.
   · 번호·기호가 붙은 줄은 작업, 「제1공정」 같은 줄은 공정 제목으로 본다. */
function ruleSplit(text, meta) {
  const rawLines = String(text || '').replace(/\r/g, '').split('\n');
  const tasks = [];
  const seen = Object.create(null);
  let process = '';
  let cols = null;                 /* 머리행에서 읽은 열 위치 { name, process, summary } */
  const SYM = /^[\s\-–—•·*▪◦■□◆◇▶◀①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳【】\[\]<>]+/;
  const HEADER_WORD = /^(no\.?|번호|순번|구분|단계|작업명|작업\s*내용|공정|설비|위험\s*요소|안전\s*대책|개요|비고|작성자|검토자|승인자|rev\.?|개정|page)$/i;
  function tidy(s) {
    return String(s == null ? '' : s)
      .replace(SYM, '')
      .replace(/[\s\-–—【】\[\]<>]+$/, '')
      .replace(/^\(?\d+[.)]?\)?\s*/, '')
      .replace(/\s+/g, ' ').trim();
  }
  function isProcessLike(s) {
    const t = tidy(s);
    if (!t || t.length > 30) return false;
    if (/제?\s*\d+\s*공정/.test(t)) return true;
    if (/^공정\s*[:：]/.test(t)) return true;
    if (/(공정|구역|계통|설비군|라인)\s*(점검|작업|구역)?$/.test(t) && t.length <= 20) return true;
    return false;
  }
  function cellsOf(line) {
    if (!/[\t|;]/.test(line)) return null;
    return line.split(/[\t|;]+/).map(function (c) { return c.trim(); }).filter(Boolean);
  }
  function isHeaderRow(cells) {
    if (!cells || cells.length < 2) return false;
    const named = cells.filter(function (c) { return HEADER_WORD.test(c.replace(/\s+/g, ' ').trim()); });
    return named.length >= 2;
  }
  function headerMap(cells) {
    const map = { name: -1, process: -1, summary: -1 };
    cells.forEach(function (c, i) {
      const t = c.replace(/\s+/g, ' ').trim();
      if (map.name < 0 && /^(작업\s*명|작업\s*내용|작업|점검\s*항목|항목|공정\s*명|설비\s*명|내용)$/.test(t)) map.name = i;
      if (map.process < 0 && /^(공정|구역|계통|설비|라인|설비\s*구역)$/.test(t)) map.process = i;
      if (map.summary < 0 && /^(개요|비고|설명|작업\s*개요|상세)$/.test(t)) map.summary = i;
    });
    return map;
  }
  function push(name, proc, summary) {
    const n = tidy(name);
    if (!n || n.length < 2) return;
    if (HEADER_WORD.test(n)) return;
    if (/^[\d\s.,-]+$/.test(n)) return;
    if (/(목록|현황|대장|일람표)$/.test(n) && n.length <= 20) return;      /* 문서 제목줄 */
    const key = n.replace(/[\s·\-_.]/g, '').toLowerCase();
    if (seen[key]) return;
    seen[key] = 1;
    tasks.push({
      taskName: n.slice(0, 80),
      process: cleanText(proc || '', 80),
      summary: cleanText(summary || '', 600),
      permit: '', keyPoints: []
    });
  }

  rawLines.forEach(function (raw) {
    const line = String(raw || '').replace(/\s+$/g, '');
    if (!line.trim()) return;
    const cells = cellsOf(line);

    /* 머리행 → 열 위치를 기억하고 작업으로 세지 않는다 */
    if (cells && isHeaderRow(cells)) { cols = headerMap(cells); return; }

    /* 표 줄 — 머리행의 열 이름을 우선 쓰고, 없으면 공정명·번호를 피해 고른다 */
    if (cells && cells.length >= 2) {
      let name = '', proc = '', summary = '';
      if (cols && cols.name >= 0 && cells[cols.name]) name = cells[cols.name];
      if (cols && cols.process >= 0 && cells[cols.process]) proc = cells[cols.process];
      if (cols && cols.summary >= 0 && cells[cols.summary]) summary = cells[cols.summary];
      if (!name) {
        const cand = cells.filter(function (c) {
          return c.length >= 3 && !/^[\d.\s%()\-]+$/.test(c) && !isProcessLike(c) && !HEADER_WORD.test(c.trim());
        });
        /* 작업명은 보통 개요보다 짧다 — 후보 중 가장 짧은 것(3자 이상)을 고른다 */
        cand.sort(function (a, b) { return a.length - b.length; });
        name = cand[0] || '';
        if (!summary) {
          const rest = cells.filter(function (c) { return c !== name && c.length > 2 && !/^[\d.\s%()\-]+$/.test(c); });
          summary = rest.slice(0, 2).join(' · ');
        }
        if (!proc) {
          const pcell = cells.filter(isProcessLike)[0];
          if (pcell) proc = pcell;
        }
      }
      push(name, proc || process, summary);
      return;
    }

    /* 공정 제목줄 */
    if (isProcessLike(line)) { process = tidy(line); return; }

    /* 번호·기호가 붙은 줄 — 작업 */
    if (/^\s*([-–—•·*▪◦■□◆◇▶①-⑳]|\d+[.)]|\(\d+\))/.test(line)) { push(line, process, ''); return; }

    /* 짧은 제목형 줄 — 작업 */
    if (line.length <= 60 && !/[.。]$/.test(line) && !HEADER_WORD.test(line.trim())) push(line, process, '');
  });

  if (!tasks.length) {
    const first = String((meta && meta.taskName) || '').trim() ||
      (rawLines.map(function (l) { return l.trim(); }).filter(function (l) { return l.length >= 2; })[0] || '').slice(0, 60);
    if (first) push(first, process, '');
  }
  return {
    tasks: tasks.slice(0, SPLIT_MAX_TASKS),
    note: tasks.length >= SPLIT_MAX_TASKS ? '작업이 12개를 넘어 앞 12개만 담았다. 화면에서 확인해 주세요.' : ''
  };
}

/* Issue #34 HSE-JSA-EXPLICIT-AI-ROUTE-01 — 명시적 AI 경로 사전 검사.
   · aiRoute='byos' : 공식 승인 전 사용 불가(로그인 시뮬레이션 없음)
   · aiRoute='byok' 인데 유효한 저장 키가 없으면 : 무음 무료 전환 없이 명시적 오류
   · aiRoute='free' : readUserKey 가 null 을 돌려주므로 userKey 가 함께 와도 무시된다. */
function routePrecheck(body, res) {
  const route = BYOK.routeOf(body);
  res.setHeader('Cache-Control', 'no-store');
  if (route === 'byos') {
    res.status(200).json({ ok: false, error: 'byos_pending', message: '개인 구독 로그인(BYOS)은 공식 승인 전까지 사용할 수 없습니다.', failureCategory: 'byos_pending', fallbackOccurred: false });
    return { blocked: true };
  }
  if (route === 'byok' && !BYOK.readUserKey(body)) {
    res.status(200).json({ ok: false, error: 'user_key_missing', message: '개인 API 키(BYOK) 경로가 선택되었지만 유효한 저장 키가 없습니다. 키를 등록하거나 사이트 기본 무료 AI를 선택해 주세요.', failureCategory: 'byok_missing', fallbackOccurred: false, detail: 'provider_failed' });
    return { blocked: true };
  }
  return { blocked: false };
}

/* mode:'split' 처리 — AI 3단 → 규칙 기반 순서. 언제나 200 + 목록을 돌려준다. */
async function handleSplit(res, body, started, ctxAttempts) {
  const rawText = String((body && (body.sourceText || body.text)) || '').replace(/\r/g, '').trim();
  if (!rawText) {
    res.status(400).json({ ok: false, error: 'missing_source', message: '작업 목록이 담긴 문서 내용이 비어 있습니다.' });
    return;
  }
  const src = rawText.slice(0, SPLIT_MAX_TEXT);
  const textTruncated = rawText.length > SPLIT_MAX_TEXT;
  const meta = (body && body.meta) || {};
  const promptText = splitPrompt(src, meta);
  const tries = [];
  const finish = function (payload) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(Object.assign({
      ok: true, mode: 'split', ms: Date.now() - started,
      chars: rawText.length, textTruncated: textTruncated || undefined
    }, payload));
  };

  /* 0순위: 본인 AI 키(BYOK) — 텍스트만 보낸다. aiRoute='free' 면 readUserKey 가 null */
  const userKey = BYOK.readUserKey(body);
  let splitUserKeyFailKind = '';
  if (userKey) {
    const models = BYOK.modelsFor(userKey.provider, 'text');
    for (const model of models) {
      const left = Math.min(45000, 60000 - (Date.now() - started));
      if (left < 8000) { tries.push('user ' + model + ' budget'); break; }
      const r = await BYOK.callProvider({
        provider: userKey.provider, apiKey: userKey.apiKey, model: model,
        system: SPLIT_SYSTEM, prompt: promptText, images: [],
        schema: userKey.provider === 'gemini' ? SPLIT_SCHEMA : null,
        jsonMode: userKey.provider === 'openai',
        maxTokens: 3000, timeoutMs: left
      });
      if (!r.ok) { splitUserKeyFailKind = r.kind || 'error'; tries.push('user ' + model + ' ' + (r.status || '') + ' ' + (r.reason || '')); if (r.kind === 'auth') break; continue; }
      const parsed = parseJsonLoose(r.text);
      const norm = normalizeSplit(parsed);
      if (!norm.tasks.length) { tries.push('user ' + model + ' empty'); continue; }
      finish({ tasks: norm.tasks, note: norm.note, provider: 'user:' + userKey.provider, usedUserKey: true, model: model, splitBy: 'ai', fallbackOccurred: false, resultSource: 'live_ai' });
      return;
    }
  }

  const splitByokWhy = (userKey && splitUserKeyFailKind) ? BYOK.messageFor(splitUserKeyFailKind, userKey.provider) : '';
  const splitUserKeyCategory = splitUserKeyFailKind ? BYOK.userKeyFailureCategory(splitUserKeyFailKind) : '';
  if (userKey && !userKey.fallbackToServer) {
    const rule=ruleSplit(src,meta);
    finish({tasks:rule.tasks,note:rule.note,splitBy:'rule',provider:'rule',
      message:'본인 AI 자동 전환이 꺼져 있어 규칙 기반으로 나눴습니다.',
      userKeyWarning: splitByokWhy ? splitByokWhy + ' 사이트 기본 AI로 자동 전환은 꺼져 있어 규칙 기반으로 나눴습니다.' : undefined,
      failureCategory: splitUserKeyCategory || undefined, fallbackOccurred: false});
    return;
  }
  const splitFellBack = !!(userKey && splitUserKeyFailKind);
  const splitFallbackWarning = splitFellBack ? splitByokWhy + ' 사이트 기본 AI로 자동 전환했습니다.' : undefined;
  const splitFallbackFields = function (extra) {
    return Object.assign({
      userKeyWarning: splitFallbackWarning,
      failureCategory: splitFellBack ? splitUserKeyCategory : undefined,
      fallbackOccurred: splitFellBack
    }, extra || {});
  };
  /* 1순위 Gemini (텍스트 전용) */
  if (process.env.GEMINI_API_KEY) {
    for (const model of MODELS) {
      const left = Math.min(GEMINI_CALL_MS, 45000 - (Date.now() - started));
      if (left < 6000) { tries.push('gemini skipped:budget'); break; }
      const r = await callModel(model, [{ text: promptText }], left, true, { system: SPLIT_SYSTEM, maxTokens: 3000, schema: SPLIT_SCHEMA, attempts: ctxAttempts });
      if (!r.ok) { tries.push('gemini ' + model + ' ' + (r.status || '') + ' ' + (r.reason || '')); continue; }
      const norm = normalizeSplit(parseJsonLoose(r.text));
      if (!norm.tasks.length) { tries.push('gemini ' + model + ' empty'); continue; }
      finish(splitFallbackFields({ tasks: norm.tasks, note: norm.note, provider: 'gemini', model: model, splitBy: 'ai', resultSource: 'live_ai' }));
      return;
    }
  } else {
    tries.push('gemini skipped:no_key');
  }

  /* 2·3순위 Groq → OpenRouter (텍스트 전용 — 사진 없음) */
  const chatNote = [
    '',
    '[출력 형식 — 아래 키를 가진 JSON 객체 하나만 출력하고 코드블록·설명을 붙이지 않는다]',
    '{"tasks":[{"taskName":"작업명","process":"공정","summary":"문서에 적힌 내용만으로 쓴 개요","permit":"","keyPoints":["키워드"]}],"note":""}'
  ].join('\n');
  const chains = [
    { provider: 'groq', endpoint: GROQ_ENDPOINT, key: process.env.GROQ_API_KEY, model: (cleanModelEnv(process.env.JSA_GROQ_TEXT_MODEL) || 'qwen/qwen3.8-27b'), headers: {}, untilMs: 60000, callMs: 24000 },
    { provider: 'openrouter', endpoint: OPENROUTER_ENDPOINT, key: process.env.OPENROUTER_API_KEY, model: 'meta-llama/llama-3.3-70b-instruct:free', headers: { 'HTTP-Referer': OPENROUTER_REFERER, 'X-Title': 'HSE-Hub' }, untilMs: 78000, callMs: 26000 }
  ];
  for (const chain of chains) {
    if (!chain.key) { tries.push(chain.provider + ' skipped:no_key'); continue; }
    const left = Math.min(chain.callMs, chain.untilMs - (Date.now() - started));
    if (left < 6000) { tries.push(chain.provider + ' skipped:budget'); continue; }
    const r = await visionChat({
      endpoint: chain.endpoint, key: chain.key, model: chain.model,
      systemText: SPLIT_SYSTEM + chatNote, promptText: promptText, images: [],
      headers: chain.headers, timeoutMs: left, maxTokens: 3000, attempts: ctxAttempts
    });
    if (!r.ok) { tries.push(chain.provider + ' ' + (r.status || '') + ' ' + (r.reason || '')); continue; }
    const norm = normalizeSplit(parseJsonLoose(r.text));
    if (!norm.tasks.length) { tries.push(chain.provider + ' empty'); continue; }
    finish(splitFallbackFields({ tasks: norm.tasks, note: norm.note, provider: chain.provider, model: chain.model, splitBy: 'ai', resultSource: 'live_ai' }));
    return;
  }

  /* 마지막: 규칙 기반 분리 — AI 없이도 목록을 돌려준다 */
  const rule = ruleSplit(src, meta);
  finish(splitFallbackFields({
    tasks: rule.tasks, note: rule.note, splitBy: 'rule', provider: 'rule',
    aiTried: 'provider_failed',
    failureCategory: splitFellBack ? splitUserKeyCategory : 'provider_failed',
    serverFailureCategory: 'provider_failed',
    message: rule.tasks.length
      ? 'AI 없이 문서의 번호·표 줄을 기준으로 나눴습니다. 화면에서 작업명을 확인·수정해 주세요.'
      : '문서에서 작업 목록을 찾지 못했습니다. 화면에서 직접 작업명을 적어 주세요.'
  }));
}

module.exports = async function handler(req, res) {
  const responseGuard=RESPONSE.protect(res);
  /* 공통 보안 관문 — Origin/CORS(허용 목록만 반사, * 제거) → 메서드 → Content-Type */
  const g = G.enter(req, res, { route: 'jsa-analyze', methods: ['POST'], methodMessage: 'POST 로 호출하세요.' });
  if (!g.ok) return;

  /* IP 기준 레이트리밋 + 전역 일일 상한(공통 가드) + 본문 크기 */
  const gate = RL.guard(req, res, 'jsa-analyze');
  if (!gate.ok) return;
  if (!RL.guardBody(req, res, 'jsa-analyze')) return;

  /* 서버 검증 Supabase JWT + 서버 판정 등급(정회원 이상) — 미인증·위조·만료 토큰 차단 */
  const a = await G.authorize(req, res, { route: 'jsa-analyze', policy: 'required', roles: G.ALLOWED_ROLES });
  if (!a.ok) return;

  const started = Date.now();
  /* [R2 CALL-BOUND] 이 요청의 서버 무료 체인 dispatch 카운터 */
  const providerAttempts = newAttemptCounter();
  try {
    const body = await readBody(req);
    responseGuard.addKey(body && body.userKey && body.userKey.apiKey);
    /* 스키마·텍스트/이미지 상한 검증 — 실패하면 외부 AI 호출 0회 */
    const v = G.validate('jsa-analyze', body);
    if (!v.ok) { res.status(v.status || 400).json({ ok: false, error: v.error, message: v.message }); return; }
    /* [R2 FREE-ONLY] 승인 목록 밖 모델 설정 — 어떤 제공자도 호출하지 않고 즉시 거부한다.
       응답에는 환경변수 '이름'만 넣고 raw 설정값은 넣지 않는다. */
    if (MODEL_CONFIG_ERROR) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: false,
        error: 'free_model_not_allowed',
        message: '서버 AI 모델 설정(' + MODEL_CONFIG_ERROR.join(', ') + ')이 무료 승인 목록을 벗어났습니다. 관리자가 승인된 무료 모델로 설정해야 분석을 실행합니다.',
        failureCategory: 'config_free_only_blocked',
        serverFailureCategory: 'config_free_only_blocked',
        fallbackOccurred: false
      });
      return;
    }
    /* [R3 CAP-BOUND-01] 상한 설정이 정수 1..14 밖이면 어떤 제공자도 호출하지 않고 즉시 거부.
       응답에는 환경변수 '이름'만 넣고 raw 설정값은 넣지 않는다. */
    if (ATTEMPT_CAP_CONFIG_ERROR) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: false,
        error: 'attempt_cap_config_invalid',
        message: '서버 AI 호출 상한 설정(' + ATTEMPT_CAP_CONFIG_ERROR + ')이 허용 범위(정수 1..14, 하향만)를 벗어났습니다. 관리자가 승인된 정수로 설정해야 분석을 실행합니다.',
        failureCategory: 'config_attempt_cap_blocked',
        serverFailureCategory: 'config_attempt_cap_blocked',
        fallbackOccurred: false
      });
      return;
    }
    /* mode:'split' — 작업 목록 문서를 공정·작업별 카드로 나누기만 한다(사진·JSA 생성 없음).
       기존 분석 경로(detailLevel·photos)는 그대로 둔다 — 이 분기만 먼저 빠져나간다. */
    if (String((body && body.mode) || '').trim().toLowerCase() === 'split') {
      /* SEC-06 개인정보 전송 가드 — 외부 AI·BYOK·모든 폴백 호출 전, quota 예약 전에 최종 판정.
         문서 추출 원문(sourceText)과 화면 입력 meta 4개 필드만 검사한다. 차단 시 422(유형 코드만). */
      const pv = P.inspect('jsa-analyze', body);
      if (!pv.ok) { P.reject(res, pv); return; }
      /* 명시적 AI 경로 사전 검사 — 무료 선택 시 키 미사용, BYOK 미등록 시 무음 무료 전환 없음 */
      if (routePrecheck(body, res).blocked) return;
      /* SEC-05B 영속 AI 한도 — 외부 공급자 호출 전 예약·판정 */
      const lim = await L.reserve({ sub: a.auth.sub, role: a.auth.role, route: 'jsa-analyze' });
      if (!lim.ok) { L.sendUnavailable(res, lim); return; }
      if (lim.allowed === false) { L.sendDenied(res, lim); return; }
      await handleSplit(res, body, started, providerAttempts);
      return;
    }
    const meta = (body && body.meta) || {};
    const askedLevel = String((body && body.detailLevel) || 'simple').trim().toLowerCase();
    const detailLevel = DETAIL_LEVELS.indexOf(askedLevel) >= 0 ? askedLevel : 'simple';
    const detailed = detailLevel === 'detailed';
    /* 평가 기법 — 없거나 jsa 면 기존 그대로(점수 칸 없음) */
    const evalRules = readEvalRules(body && body.eval);
    const evalBlock = buildEvalBlock(evalRules);
    const systemText = buildSystem(detailLevel, evalBlock);
    /* 화면이 「어떤 기준으로 만들었는지」를 그대로 보여 줄 수 있게 함께 돌려준다 */
    const evalInfo = evalRules
      ? { kind: evalRules.kind, name: evalRules.name, example: evalRules.example, kosha: !!evalRules.kosha, formula: evalRules.formula, cutoff: evalRules.cutoff, residual: evalRules.residual }
      : null;
    const maxTokens = detailed ? 8192 : 4096;
    const isVideo = String((body && body.sourceType) || '').trim().toLowerCase() === 'video';
    const maxPhotos = isVideo ? MAX_VIDEO_FRAMES : MAX_PHOTOS;
    const photos = Array.isArray(body && body.photos) ? body.photos.slice(0, maxPhotos + 1) : [];
    if (photos.length > maxPhotos) {
      res.status(400).json({
        ok: false, error: 'too_many_photos',
        message: (isVideo ? '영상 프레임은 최대 ' + MAX_VIDEO_FRAMES + '장' : '사진은 최대 ' + MAX_PHOTOS + '장') + '까지 분석합니다.'
      });
      return;
    }
    const taskName = String(meta.taskName || '').trim();
    const frameStampsRaw = Array.isArray(body && body.frameTimestamps) ? body.frameTimestamps : null;
    const usable = [];
    const usedNames = {};
    function uniqueSentName(nm) {
      const base = String(nm || 'photo');
      const k0 = base.toLowerCase();
      if (!usedNames[k0]) { usedNames[k0] = 1; return base; }
      const dot = base.lastIndexOf('.');
      const stem = dot > 0 ? base.slice(0, dot) : base;
      const ext = dot > 0 ? base.slice(dot) : '';
      let n = 2;
      while (usedNames[(stem + ' (' + n + ')' + ext).toLowerCase()]) n++;
      const outName = stem + ' (' + n + ')' + ext;
      usedNames[outName.toLowerCase()] = 1;
      return outName;
    }
    photos.forEach(function (p, idx) {
      if (!p || !p.data) return;
      const nm = uniqueSentName(safeName(p.name, idx));
      let ts = null;
      if (frameStampsRaw && typeof frameStampsRaw[idx] === 'number' && isFinite(frameStampsRaw[idx]) && frameStampsRaw[idx] >= 0) ts = frameStampsRaw[idx];
      if (ts == null) ts = parseFrameSeconds(nm);
      usable.push({ name: nm, mimeType: String(p.mimeType || 'image/jpeg'), data: String(p.data || ''), ts: ts, id: 'img' + (usable.length + 1) });
    });
    if (!taskName && !usable.length) {
      res.status(400).json({
        ok: false, error: 'missing_input',
        message: '작업명을 입력하거나 현장 사진을 1장 이상 올려 주세요.'
      });
      return;
    }

    /* SEC-06 개인정보 전송 가드 — 외부 AI·BYOK·모든 폴백·헤지드 호출 전, quota 예약 전에 최종 판정.
       · 이미지(사진·영상 프레임)는 존재만으로 차단하지 않는다(2026-12-21 사진·영상 유지 결정).
         대신 전송 직전 확인(동의·가림 확인) imageConsent 가 없거나 개수가 다르면 P.inspect 가 422 로 거절한다.
       · 텍스트는 실제 전송 값 화이트리스트(meta 13필드·eval 규칙·파일명)만 정규화 후 2차 검출.
       · 클라이언트 redaction.applied/maskedCount 는 신뢰하지 않는다. */
    const pv = P.inspect('jsa-analyze', body);
    if (!pv.ok) { P.reject(res, pv); return; }

    /* Issue #34 HSE-JSA-EXPLICIT-AI-ROUTE-01 — 명시적 경로 사전 검사(BYOS 대기·BYOK 키 없음)
       무료 경로(aiRoute='free')는 readUserKey 가 null 이라 키가 절대 사용되지 않는다. */
    if (routePrecheck(body, res).blocked) return;

    /* SEC-05B 영속 AI 한도 — 검증된 로그인 사용자 UUID·서버 판정 등급으로 외부 AI 호출 전에 예약·판정.
       미설정·오타는 fail-closed, 저장소 실패·시간 초과·계약 위반은 503 fail-closed(공급자 호출 0).
       명시적 오프라인 테스트 전용 모드(offline-test-only)만 테스트 호환 통과. */
    const lim = await L.reserve({ sub: a.auth.sub, role: a.auth.role, route: 'jsa-analyze' });
    if (!lim.ok) { L.sendUnavailable(res, lim); return; }
    if (lim.allowed === false) { L.sendDenied(res, lim); return; }

    const parts = [{ text: buildPrompt(meta, usable.map(function (p) { return p.name; }), isVideo, evalRules) }];
    const promptText = parts[0].text;
    const geminiSentImages = [];
    usable.forEach(function (p) {
      const data = String(p.data || '');
      if (!data) return;
      if (data.length > MAX_IMAGE_B64) return;      /* 너무 큰 장은 건너뛴다(전체 실패 방지) */
      const mime = String(p.mimeType || 'image/jpeg');
      if (!/^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(mime)) return;
      /* 실제로 공급자에게 전송된 이미지/프레임 목록 — Q34-04 근거 대조의 정본 */
      geminiSentImages.push({ name: p.name, ts: p.ts, id: p.id });
      parts.push({ text: '[사진 파일명: ' + p.name + ']' });
      parts.push({ inlineData: { mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime, data: data } });
    });

    /* ---------------- 0순위: 본인 AI 키(BYOK) ---------------- */
    const userKey = BYOK.readUserKey(body);
    let userKeyWarning = '';
    let userKeyFailKind = '';
    let userKeyFailCategory = '';
    if (userKey) {
      const u = await analyzeWithUserKey({
        started: started,
        /* 본인 키도 혼자 전체 예산을 쓰지 않게 상한을 둔다 — 실패하면 서버 체인이 남도록 */
        deadline: started + Math.min(BUDGET_MS, 60000),
        userKey: userKey,
        systemText: systemText,
        promptText: promptText,
        images: usable.map(function (p) { return { name: p.name, mimeType: String(p.mimeType || 'image/jpeg'), data: String(p.data || ''), ts: p.ts }; })
          .filter(function (im) { return im.data && im.data.length <= MAX_IMAGE_B64; }),
        detailLevel: detailLevel,
        maxTokens: maxTokens,
        evalRules: evalRules,
        isVideo: isVideo
      });
      if (u && u.ok) {
        COV.noteMediaCoverage(u.result, usable.length);
        const covU = COV.attachCoverage(u.result, { detailLevel: detailLevel, provider: 'user:' + u.provider, model: u.model, truncated: !!u.truncated });
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          ok: true,
          provider: 'user:' + u.provider,
          usedUserKey: true,
          model: u.model,
          detailLevel: detailLevel,
          ms: Date.now() - started,
          truncated: !!u.truncated,
          sourceType: isVideo ? 'video' : 'photo',
          basis: usable.length > 0 ? 'photo' : 'text',
          evaluation: evalInfo,
          coverage: covU,
          result: u.result,
          fallbackOccurred: false,
          resultSource: 'live_ai',
          usage: { photos: u.result.evidenceSummary && typeof u.result.evidenceSummary.sentImages === 'number' ? u.result.evidenceSummary.sentImages : usable.length, rows: u.rows, flowSteps: u.result.flow.length, userKey: true }
        });
        return;
      }
      userKeyFailKind = (u && u.kind) || 'error';
      userKeyFailCategory = BYOK.userKeyFailureCategory(userKeyFailKind);
      const why = BYOK.messageFor(u.kind, userKey.provider);
      if (!userKey.fallbackToServer) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          ok: false,
          error: 'user_key_failed',
          usedUserKey: false,
          provider: 'user:' + userKey.provider,
          userKeyKind: u.kind || 'error',
          detailLevel: detailLevel,
          message: why + ' 사이트 기본 AI로 자동 전환은 꺼져 있습니다. 키를 다시 확인하거나 아래에서 직접 입력해 주세요.',
          userKeyWarning: why,
          failureCategory: userKeyFailCategory,
          fallbackOccurred: false,
          detail: 'provider_failed',
          fallback: blankSkeleton()
        });
        return;
      }
      userKeyWarning = why + ' 사이트 기본 AI로 자동 전환했습니다.';
    }

    if (!process.env.GEMINI_API_KEY && !process.env.GROQ_API_KEY && !process.env.OPENROUTER_API_KEY) {
      res.status(200).json({
        ok: false, error: 'no_key',
        message: '서버에 AI API 키(GEMINI_API_KEY·GROQ_API_KEY·OPENROUTER_API_KEY)가 하나도 설정되어 있지 않습니다. 관리자에게 문의해 주세요.',
        userKeyWarning: userKeyWarning || undefined,
        failureCategory: userKeyFailCategory || 'server_no_key',
        serverFailureCategory: 'no_key',
        fallbackOccurred: !!userKeyFailCategory
      });
      return;
    }

    let lastErr = '';
    let upgraded = false;
    const geminiDeadline = started + GEMINI_PHASE_MS;
    const backupImages = usable.map(function (p) { return { name: p.name, mimeType: String(p.mimeType || 'image/jpeg'), data: String(p.data || ''), ts: p.ts }; })
      .filter(function (im) { return im.data && im.data.length <= MAX_IMAGE_B64; });

    /* -------- 1순위 Gemini ∥ 2순위 Groq (헤지드) --------
       Gemini 가 HEDGE_MS 안에 답하지 않으면 Groq 을 동시에 띄워 먼저 성공한 쪽을 쓴다. */
    const primary = await hedgedPrimary({
      started: started,
      models: MODELS,
      parts: parts,
      callOpts: { maxTokens: maxTokens, system: systemText },
      systemText: systemText,
      promptText: parts[0].text,
      images: backupImages,
      detailLevel: detailLevel,
      maxTokens: maxTokens,
      evalRules: evalRules,
      isVideo: isVideo,
      geminiSentImages: geminiSentImages,
      attempts: providerAttempts
    });

    if (primary && primary.result) {
      let result = primary.result;
      let rowCount = primary.rows;
      let finalTruncated = !!primary.truncated;
      let supplemented = false;
      /* 상세 버전 충분성은 공급자·BYOK 와 무관하게 같은 기준으로 판정한다.
         Gemini 만 시간이 남을 때 같은 모델에 1회만 보강 요구(무한 재호출·비용 증가 금지).
         Groq·OpenRouter·BYOK 는 자동 재호출 없이 부족하면 '부분 결과 · 누락 가능'을 명시한다. */
      const cov0 = detailed ? COV.assessDetailed(result, { truncated: finalTruncated }) : null;
      if (primary.provider === 'gemini' && detailed && !upgraded && cov0 && !cov0.sufficient && (geminiDeadline - Date.now()) > 20000) {
        upgraded = true;
        const moreParts = parts.concat([{ text: '분량이 상세 버전 기준에 모자란다. 각 단계 4~8행, 한 작업의 파악 가능한 모든 위험을 hazards에, 각각의 모든 예방대책을 measures 배열에 기록하고 flow는 근거가 서는 범위에서 다시 작성하라. 줄 수나 한 쪽에 맞추려 줄이지 말고, 같은 내용을 반복하지 말고 동작·원인·대책 절차를 더 나누어라. 단순한 작업이어 근거가 더없으면 억지로 늘리지 말고 coverage.scope="simple" 과 needCheck 로 미확인 범위를 밝혀라.' }]);
        const left3 = Math.min(GEMINI_CALL_MS, geminiDeadline - Date.now());
        const r2 = await callModel(primary.model, moreParts, left3, true, { maxTokens: maxTokens, system: systemText, attempts: providerAttempts });
        if (r2.ok) {
          const p2 = parseJsonLoose(r2.text);
          if (p2) {
            const n2 = normalize(p2, detailLevel, backupImages.length > 0, { sentImages: geminiSentImages, evalRules: evalRules, isVideo: isVideo });
            if (countRows(n2) > rowCount) { result = n2; rowCount = countRows(n2); supplemented = true; finalTruncated = false; }
          }
        }
      }
      COV.noteMediaCoverage(result, usable.length);
      const cov = COV.attachCoverage(result, { detailLevel: detailLevel, provider: primary.provider, model: primary.model, truncated: finalTruncated, supplemented: supplemented });
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        provider: primary.provider,
        model: primary.model,
        detailLevel: detailLevel,
        ms: Date.now() - started,
        truncated: finalTruncated,
        hedged: primary.hedged || undefined,
        sourceType: isVideo ? 'video' : 'photo',
        basis: usable.length > 0 ? 'photo' : 'text',
        evaluation: evalInfo,
        coverage: cov,
        result: result,
        userKeyWarning: userKeyWarning || undefined,
        failureCategory: userKeyFailCategory || undefined,
        fallbackOccurred: !!userKeyFailCategory,
        resultSource: 'live_ai',
        usage: {
          photos: primary.provider === 'gemini' ? usable.length : Math.min(usable.length, BACKUP_PHOTO_MAX),
          rows: rowCount,
          flowSteps: result.flow.length,
          backup: primary.provider === 'gemini' ? undefined : true
        }
      });
      return;
    }
    if (primary && primary.reason) lastErr = primary.reason;

    /* -------- 3순위 OpenRouter (Groq 은 위 헤지드에서 이미 시도됨) -------- */
    const backup = await backupAnalyze({
      started: started,
      systemText: systemText,
      promptText: parts[0].text,
      images: backupImages,
      detailLevel: detailLevel,
      maxTokens: maxTokens,
      only: ['openrouter'],
      evalRules: evalRules,
      isVideo: isVideo,
      attempts: providerAttempts
    });
    if (backup && backup.result) {
      COV.noteMediaCoverage(backup.result, usable.length);
      const covB = COV.attachCoverage(backup.result, { detailLevel: detailLevel, provider: backup.provider, model: backup.model, truncated: !!backup.truncated });
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        provider: backup.provider,
        model: backup.model,
        detailLevel: detailLevel,
        ms: Date.now() - started,
        truncated: !!backup.truncated,
        basis: usable.length > 0 ? 'photo' : 'text',
        evaluation: evalInfo,
        coverage: covB,
        result: backup.result,
        userKeyWarning: userKeyWarning || undefined,
        failureCategory: userKeyFailCategory || undefined,
        fallbackOccurred: !!userKeyFailCategory,
        resultSource: 'live_ai',
        usage: { photos: Math.min(usable.length, BACKUP_PHOTO_MAX), rows: backup.rows, flowSteps: backup.result.flow.length, backup: true }
      });
      return;
    }
    if (backup && backup.reason) lastErr = (lastErr ? lastErr + ' | ' : '') + backup.reason;
    if (backup && backup.tries) lastErr = lastErr + ' || ' + backup.tries.join(' | ');

    res.status(200).json({
      ok: false,
      error: 'ai_failed',
      detailLevel: detailLevel,
      message: 'AI 분석이 지금 응답하지 않습니다. 잠시 뒤 다시 시도하거나, 아래에서 직접 입력해 주세요.',
      userKeyWarning: userKeyWarning || undefined,
      failureCategory: userKeyFailCategory || 'provider_failed',
      serverFailureCategory: 'provider_failed',
      fallbackOccurred: !!userKeyFailCategory,
      detail: 'provider_failed',
      serverDetail: sanitizeServerDetail(lastErr) || undefined,
      fallback: blankSkeleton()
    });
  } catch (e) {
    if (e && e.invalidJson) {
      res.status(400).json({ ok: false, error: 'invalid_json', message: '요청 본문이 올바른 JSON 이 아닙니다.' });
      return;
    }
    if (e && e.tooLarge) {
      res.status(413).json({ ok: false, error: 'payload_too_large', message: '요청 본문이 너무 큽니다. 사진 수나 크기를 줄여 다시 시도해 주세요.' });
      return;
    }
    res.status(500).json({ ok: false, error: 'jsa_failed', message: 'JSA 분석 중 오류가 발생했습니다.' });
  }
};

function safeName(n, i) {
  const s = String(n || ('photo-' + (i + 1))).replace(/[\\/:*?"<>|\r\n]/g, '_').slice(-60);
  return s || ('photo-' + (i + 1));
}

/* AI 가 완전히 실패해도 화면이 빈 채로 남지 않도록 단계 뼈대만 돌려준다.
   위험요인·대책 문장은 절대 지어내지 않는다(빈 칸 + 확인 안내만). */
function blankSkeleton() {
  return {
    summary: '',
    flow: [],
    phases: PHASES.map(function (p) { return { phase: p, rows: [{ task: '', hazard: '', measure: '', hazards: [{ hazard: '', measure: '' }], evidence: '' }] }; }),
    observed: [],
    needCheck: ['AI 분석을 받지 못했습니다. 사진과 작업정보를 보며 직접 확인해 주세요.'],
    ppe: [],
    tools: []
  };
}

module.exports.config = { maxDuration: 120 };   /* BUDGET_MS(110초) + 응답·오버헤드 여유 */
/* 오프라인 회귀 시험용 내부 함수 참조(요청 처리에는 쓰이지 않는다) */
module.exports._test = { normalize: normalize, makeEvidenceVerifier: makeEvidenceVerifier, buildPrompt: buildPrompt, backupJsonNote: backupJsonNote, applyServerEvalToPair: applyServerEvalToPair, callModel: callModel, usableResult: usableResult };
