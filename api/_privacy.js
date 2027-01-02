'use strict';
/* ============================================================================
   SEC-06 — AI 전송 개인정보 서버 재검증 가드 (api/_privacy.js)
   api/hse-agent.js · api/jsa-analyze.js · api/jsa-upgrade.js ·
   api/jsa-standard-analyze.js 가 함께 쓴다(경로가 아니므로 API 라우트 아님).

   이 모듈이 하는 일 (한 곳에서만)
     1) 외부 AI / BYOK 및 모든 폴백·헤지드 호출보다 먼저 실행된다.
        각 핸들러의 SEC-05B 영속 한도 예약(L.reserve) **앞**에서 호출하므로
        개인정보로 차단된 요청은 quota 를 소모하지 않는다.
     2) 텍스트 — 실제로 외부 공급자 프롬프트에 들어가는 값만 화이트리스트로 모아
        (질문, 대화 내역, meta, 작업/파일명, 문서 추출 원문, eval/custom schema,
        분리·일괄, 영상 OCR 프레임 이름, 사용자 입력) 서버에서 2차 검출한다.
        유니코드(NFKC)·공백·하이픈·제로폭 문자를 정규화한 뒤 검사한다.
        · 구조 번호: 주민/외국인등록번호, 사업자등록번호, 법인등록번호, 카드번호,
          계좌번호, 전화번호, 이메일
        · 라벨·형태: 성명·작성자·담당자 등 라벨 이름, 직함이 붙은 이름,
          사업장/회사/부서/서명/주소 라벨, 법인 형태 표기, 작업책임자·사업장·부서 필드
        · 정상 산업안전 수치·법령 번호(예: 산업안전보건법 제36조, TLV-TWA 500 ppm,
          2026-12-20, 220V, 0.05 mg/m3)는 오탐하지 않도록 경계·날짜 형태를 확인한다.
     3) 클라이언트가 보내는 redaction.applied / maskedCount / byCategory 는
        UX 메타데이터일 뿐 신뢰하지 않는다 — 이 모듈은 그 값을 읽지 않으며,
        어떤 플래그가 와도 원문 검출 결과를 바꾸지 않는다.
        클라이언트가 [연락처]·[사업장] 같은 표식으로 실제 치환한 자리만
        표식 그대로(원문이 사라진 값) 통과한다.
     4) 사진·스캔 문서·영상 프레임(제품 결정 2026-12-21: 사진·영상 유지)
        — 사진·영상 JSA 분석 기능을 유지하고, 이미지 가림은 기존 브라우저 로컬 가림/모자이크가 담당한다.
        서버 가드는 실제로 전송되는 텍스트(질문·대화 내역·meta·문서 원문·파일명 등)만
        검사한다. inspectOneImage() 는 이미지 형식 점검용 보조 함수로 남겨 둔다.
     4-b) 이미지 전송 직전 확인(동의·가림 확인) 계약 — SEC-06 FOLLOW-UP (2027-01-02)
        이미지는 브라우저 가림 사본이 외부 AI로 실제 전송된다. 서버는 이미지 픽셀의 가림을
        검증할 수 없으므로, 클라이언트가 전송 직전 확인 창에서 사용자의 동의·가림 확인을
        거쳐 보낸 imageConsent = { v:1, acknowledged:true, maskReviewed:true, images:<수> }
        가 있고 그 수가 실제 전송 이미지 수와 같을 때만 이미지를 공급자에게 보낸다(fail-closed).
        없거나 형식·개수가 다르면 422(image_consent_required / image_consent_mismatch)로 거절하고
        어떤 공급자·BYOK·폴백도 호출하지 않는다(quota 예약 전). 텍스트만 있는 요청은 요구하지 않는다.
        ※ imageConsent 는 클라이언트 신고값이다 — 사용자의 실제 클릭을 서버가 증명하지는 않는다.
          이 계약은 ① 동의 없이 이미지가 나가는 기본 동작을 막고 ② 위조·개수 불일치 요청을
          거절하는 전송 계약이며, 텍스트 개인정보 가드(privacy_blocked)는 그대로 유지된다.
     5) 발견·불확실·검증 실패는 모두 422 + 유형 코드만 반환한다.
        원문·매칭 문자열·이미지 바이트·BYOK 키는 응답·로그·저장 어디에도 남기지 않는다.
        로그에는 경로·코드·유형 코드만 남긴다.

   ※ 임의 자유 텍스트에 대한 정규식 기반 검출은 기업 기밀·개인정보를 완전하게
     검출한다고 주장하지 않는다. 이 모듈은 서버 측 2차 방어선이며, 공급자 정책
     (SEC-13/14)이 검증되지 않은 상태에서는 민감·실사업장 데이터 전송을 차단하는
     보수적 경계다. 무학습·ZDR·비식별 보장을 이 모듈이 선언하지 않는다.

   환경변수 없음 — 우회 스위치·관리자 override 를 두지 않는다(항상 강제).
   ========================================================================== */

const crypto = require('crypto');
/* 평가 기법(eval) 정규화·전송 블록 생성 — api/jsa-analyze.js 와 **같은 함수**를 쓴다.
   실제로 공급자에게 전송되는 eval 블록 문자열이 그대로 검사 대상이 된다. */
const ER = require('./_eval-rules');
const EMBEDDED = require('./_embedded-media');
const RESPONSE = require('./_safe-ai-response');

const ROUTES = ['hse-agent', 'jsa-analyze', 'jsa-upgrade', 'jsa-standard-analyze'];

const MESSAGES = {
  text: '개인정보로 보이는 내용이 포함되어 있어 외부 AI로 전송하지 않았습니다. 해당 내용을 지우거나 가림 설정을 확인한 뒤 다시 시도해 주세요.',
  checkFailed: '개인정보 전송 검사를 완료하지 못해 안전하게 차단했습니다. 잠시 뒤 다시 시도해 주세요.'
};

/* 클라이언트(j/s/jsa-redact.js)가 실제로 치환한 표식 — 이 정확한 토큰만 "이미 가려진 자리"로 본다.
   임의의 한글 대괄호 값(예: [홍길동])은 표식으로 인정하지 않는다. "[이름 가림]" 형태의
   명시적 토큰(고정 어휘 + 선택적 ' 가림')만 추가로 허용한다. */
const PLACEHOLDER_RE = /^\[(?:사업장|담당부서|작업책임자|이름|연락처|이메일|회사명|주민번호|사업자번호|법인번호|카드번호|계좌번호|사번)(?:\s+가림)?\]\s*$/;
/* 라벨 값으로 통과시키는 무해 값 — 없음·해당 없음·미정·N/A·- 정도뿐이다(대괄호 임의 값 불허). */
const BENIGN_LABEL_VALUE_RE = /^(?:없음\.?|해당\s*없음\.?|미정\.?|N\/A|-+)$/i;

/* ------------------------------ 공통 유틸 ------------------------------ */
function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function str(v) { return typeof v === 'string' ? v : ''; }

/* 파일명은 서버가 공급자에게 보내는 그대로의 형태(safeName)로 검사한다. */
function safeName(n, i) {
  const s = String(n || ('photo-' + (i + 1))).replace(/[\\/:*?"<>|\r\n]/g, '_').slice(-60);
  return s || ('photo-' + (i + 1));
}

/* ------------------------------ 1. 전송 값 화이트리스트 ------------------------------ */
/* 실제로 외부 공급자 프롬프트에 들어가는 값만 모은다. 본문 전체를 JSON 으로 훑지 않으므로
   userKey.apiKey(인증 헤더로만 쓰는 값)는 여기 들어오지 않는다. */
const META_FIELDS = [
  ['site', '사업장', 'site'], ['process', '공정', 'text'], ['taskName', '작업명', 'text'],
  ['taskSummary', '작업개요', 'text'], ['date', '작업일자', 'text'], ['dept', '작업부서', 'dept'],
  ['owner', '작업책임자', 'owner'], ['crew', '참여인원', 'text'], ['equipment', '설비·기계장치', 'text'],
  ['permit', '작업허가서', 'text'], ['ppe', '보호구·안전장비', 'text'], ['tools', '작업공구', 'text'],
  ['notes', '특이사항', 'text']
];

/* 전송 값 수집 상한 — 이 수를 넘으면 불확실로 보고 fail-closed(422 privacy_check_failed).
   (화이트리스트 수집은 구조상 상한이 정해져 있어 정상 요청은 이 수에 닿지 않는다.) */
const MAX_SENT_ENTRIES = 200;

function collectHseAgent(body) {
  const out = [];
  const q = body.question !== undefined ? body.question : body.q;
  if (typeof q === 'string') out.push({ field: 'question', text: q.trim().slice(0, 300) });
  if (Array.isArray(body.history)) {
    /* hse-agent normalizeHistory 와 같은 범위(최근 10턴, 턴당 700자)만 프롬프트에 들어간다 */
    body.history.slice(-10).forEach(function (h) {
      if (h === null || h === undefined) return;
      if (typeof h === 'string') {
        const t = h.replace(/\s+/g, ' ').trim();
        if (t) out.push({ field: 'history', text: t.slice(0, 700) });
        return;
      }
      if (!isObj(h)) return;
      const raw = h.text !== undefined ? h.text : (h.content !== undefined ? h.content : h.markdown);
      const t = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
      if (t) out.push({ field: 'history', text: t.slice(0, 700) });
    });
  }
  return out;
}

function collectJsaAnalyze(body) {
  const out = [];
  const meta = (body && body.meta) || {};
  const isSplit = String((body && body.mode) || '').trim().toLowerCase() === 'split';
  if (isSplit) {
    const raw = body.sourceText !== undefined ? body.sourceText : body.text;
    if (typeof raw === 'string') out.push({ field: 'sourceText', text: raw.replace(/\r/g, '').trim().slice(0, 60000) });
    /* splitPrompt 가 프롬프트에 쓰는 meta 4개 필드만 */
    [['site', 'site'], ['process', 'text'], ['dept', 'dept'], ['date', 'text']].forEach(function (p) {
      const v = String(meta[p[0]] || '').trim();
      if (v) out.push({ field: 'meta.' + p[0], text: v.slice(0, 120), kind: p[1] });
    });
    return out;
  }
  /* 정상 분석 — buildPrompt 가 쓰는 13개 meta 필드만 */
  META_FIELDS.forEach(function (f) {
    const v = String(meta[f[0]] || '').trim();
    if (v) out.push({ field: 'meta.' + f[0], text: v.slice(0, 600), kind: f[2] });
  });
  /* 평가 기법(eval) — 원시 입력을 임의로 재귀하지 않는다.
     api/jsa-analyze.js 와 **같은 readEvalRules·buildEvalBlock(api/_eval-rules.js)** 으로
     정규화한 뒤 실제로 시스템 프롬프트에 들어가는 블록 문자열(buildEvalBlock)을 그대로 검사한다.
     · 숫자→문자열 변환 같은 정규화가 검사 대상을 벗어나지 않는다(전송 데이터 = 검증 대상).
     · 스키마 타입 위반(문자열 자리에 숫자·객체 등)이나 상한 초과는 불확실 = fail-closed 로 차단한다. */
  if (body.eval !== undefined && body.eval !== null) {
    if (ER.evalTypeError(body.eval)) throw new Error('eval_schema_type_violation');
    const evalBlock = ER.buildEvalBlock(ER.readEvalRules(body.eval));
    if (evalBlock) out.push({ field: 'eval', text: evalBlock });
  }
  /* 사진 파일명 — 공급자 프롬프트에 [사진 파일명: …] 으로 들어간다 */
  const photos = Array.isArray(body.photos) ? body.photos : [];
  photos.forEach(function (p, i) {
    if (p && typeof p.name === 'string' && p.name) out.push({ field: 'photoName', text: safeName(p.name, i) });
  });
  return out;
}

function collectJsaUpgrade(body) {
  const out = [];
  const text = String((body && body.text) || '').replace(/\r/g, '').trim();
  if (text) out.push({ field: 'text', text: text.slice(0, 40000) });
  const meta = (body && body.meta) || {};
  /* buildPrompt 의 hints 4개 필드만 */
  [['docTitle', 'text'], ['process', 'text'], ['equipment', 'text'], ['site', 'site']].forEach(function (p) {
    const v = String(meta[p[0]] || '').trim();
    if (v) out.push({ field: 'meta.' + p[0], text: v.slice(0, 200), kind: p[1] });
  });
  const docImages = Array.isArray(body.docImages) ? body.docImages : [];
  docImages.forEach(function (p, i) {
    if (p && typeof p.name === 'string' && p.name) out.push({ field: 'docImageName', text: safeName(p.name, i) });
  });
  const photos = Array.isArray(body.photos) ? body.photos : [];
  photos.forEach(function (p, i) {
    if (p && typeof p.name === 'string' && p.name) out.push({ field: 'photoName', text: safeName(p.name, i) });
  });
  /* Q34-03 — 업그레이드도 eval 규칙을 시스템 프롬프트에 싣는다(실제 전송 문자열 = 검증 대상) */
  if (body.eval !== undefined && body.eval !== null) {
    if (ER.evalTypeError(body.eval)) throw new Error('eval_schema_type_violation');
    const evalBlock = ER.buildEvalBlock(ER.readEvalRules(body.eval));
    if (evalBlock) out.push({ field: 'eval', text: evalBlock });
  }
  return out;
}

function collectJsaStandard(body) {
  const out = [];
  const text = String((body && body.text) || '');
  if (text.trim()) out.push({ field: 'text', text: text.slice(0, 30000) });
  return out;
}

/* ------------------------------ 이미지 전송 직전 확인(동의·가림 확인) 계약 ------------------------------
   SEC-06 FOLLOW-UP — 이미지가 있으면 imageConsent(동의·가림 확인)가 있어야만 외부 AI로 보낸다.
   허용 라우트: jsa-analyze(photos) · jsa-upgrade(docImages+photos) · jsa-standard-analyze(images).
   hse-agent·split 모드에는 이미지가 없다. */
const IMAGE_CONSENT_VERSION = 1;
function isUsableImageEntry(p) {
  return !!p && typeof p === 'object' && typeof p.data === 'string' && p.data.length > 0;
}
function countSentImages(route, body) {
  if (!isObj(body)) return 0;
  if (route === 'jsa-analyze') {
    if (String(body.mode || '').trim().toLowerCase() === 'split') return 0;
    return Array.isArray(body.photos) ? body.photos.filter(isUsableImageEntry).length : 0;
  }
  if (route === 'jsa-upgrade') {
    const d = Array.isArray(body.docImages) ? body.docImages.filter(isUsableImageEntry).length : 0;
    const p = Array.isArray(body.photos) ? body.photos.filter(isUsableImageEntry).length : 0;
    return d + p;
  }
  if (route === 'jsa-standard-analyze') {
    return Array.isArray(body.images) ? body.images.filter(isUsableImageEntry).length : 0;
  }
  return 0;
}
function inspectImageConsent(route, body) {
  const images = countSentImages(route, body);
  if (!images) return { ok: true };
  const c = body && body.imageConsent;
  if (!isObj(c) || c.v !== IMAGE_CONSENT_VERSION || c.acknowledged !== true || c.maskReviewed !== true) {
    return {
      ok: false, error: 'image_consent_required', code: 'image_consent_required',
      categories: ['image_consent'],
      message: '이미지(사진·영상 프레임·문서 이미지)를 외부 AI로 보내려면 전송 직전 확인(가림 확인·전송 동의)이 필요합니다. 화면에서 가림을 확인하고 동의한 뒤 다시 시도하거나, 이미지 없이 텍스트만으로 분석해 주세요.'
    };
  }
  if (typeof c.images !== 'number' || !isFinite(c.images) || c.images !== images) {
    return {
      ok: false, error: 'image_consent_required', code: 'image_consent_mismatch',
      categories: ['image_consent'],
      message: '전송 동의를 받은 이미지 수와 실제 전송하려는 이미지 수가 다릅니다. 화면에서 다시 확인해 주세요.'
    };
  }
  return { ok: true };
}

/* 실제로 외부 공급자에게 전송되는 텍스트 값 전수(화이트리스트).
   테스트가 라우트별 누락을 확인할 수 있게 export 한다. */
function collectSentTexts(route, body) {
  if (!isObj(body)) return [];
  if (route === 'hse-agent') return collectHseAgent(body);
  if (route === 'jsa-analyze') return collectJsaAnalyze(body);
  if (route === 'jsa-upgrade') return collectJsaUpgrade(body);
  if (route === 'jsa-standard-analyze') return collectJsaStandard(body);
  return [];
}

/* ------------------------------ 2. 정규화 ------------------------------ */
/* NFKC(전각→반각, 호환 문자) → 제로폭·보이지 않는 문자 제거 → 각종 대시류를 '-' 로 통일 */
function normalizeForScan(input) {
  let s = String(input == null ? '' : input);
  try { s = s.normalize('NFKC'); } catch (e) { /* 구형 런타임 — 원문 그대로 검사 */ }
  s = s.replace(/[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF]/g, '');
  s = s.replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, '-');
  s = s.replace(/\u00A0/g, ' ');
  s = s.replace(/[ \t\f\v]+/g, ' ');
  return s;
}

/* ------------------------------ 3. 검출 규칙 ------------------------------ */
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/;

/* 휴대전화(국내·+82) · 유선(지역번호) */
const MOBILE_RE = /(^|[^\d])(?:\+?82[-\s.]?0?1[016789]|01[016789])[-\s.]?\d{3,4}[-\s.]?\d{4}(?!\d)/;
const LANDLINE_RE = /(^|[^\d])(?:\(0\d{1,2}\)|0(?:2|[3-6]\d|[7-9]\d))[-\s.)]?\d{3,4}[-\s.]?\d{4}(?!\d)/;

/* 주민/외국인등록번호 — 6자리 생년월일 + 7자리(첫 자리 1~8). 구분자 유무 모두 검사. */
const RRN_RE = /(^|[^\d])(\d{6})([-\s]?)([1-8]\d{6})(?!\d)/g;
/* 사업자등록번호 — 3-2-5 형태(하이픈/공백 구분자) */
const BIZ_RE = /(^|[^\d])(\d{3})[-\s](\d{2})[-\s](\d{5})(?!\d)/;
/* 법인등록번호 — 6-7 형태(주민번호 형태로 분류되지 않은 것) */
const CORP_RE = /(^|[^\d])(\d{6})[-\s](\d{7})(?!\d)/;
/* 카드번호 — 4-4-4-4(구분자) 또는 16자리 연속 */
const CARD_SEP_RE = /(^|[^\d])(\d{4})[-\s](\d{4})[-\s](\d{4})[-\s](\d{4})(?!\d)/;
const CARD_PLAIN_RE = /(^|[^\d])(\d{16})(?!\d)/;
/* 계좌번호 — 하이픈/공백으로 나뉜 3덩이 이상, 숫자합 10~20자리. 날짜·전화·카드 형태는 제외. */
const ACCT_RE = /(^|[^\d])(\d{2,6})[-\s](\d{2,6})[-\s](\d{2,8})(?:[-\s](\d{1,4}))?(?!\d)/g;

const SURNAME = '김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반라왕금옥육인맹제모탁국어은편';
const TITLES = '부장|차장|과장|계장|대리|사원|주임|팀장|파트장|반장|조장|공장장|소장|실장|본부장|상무|전무|대표이사|감독|책임자|담당자';
/* 성 1자 + 이름 2자(3글자 이름) + 직함 — "안전책임자"·"안전기사" 같은 일반 용어는 걸리지 않는다 */
const NAME_TITLE_RE = new RegExp('(^|[^가-힣])([' + SURNAME + '][가-힣]{2})[ \t]?(' + TITLES + ')(?=$|[^가-힣]|[입은는이가을를님께와과도만])');

/* 라벨형 개인정보 — "작성자: 홍길동", "사업장: ○○화학", "서명: …" 등 */
const PII_LABELS = [
  ['성명|성함|이름|작성자|검토자|승인자|작업\s*책임자|책임자|담당자|대표자|직위|직급', 'name'],
  ['연락처|전화\s*번호|전화|휴대\s*전화|휴대폰|팩스', 'phone'],
  ['이메일|e-?mail', 'email'],
  ['사번|사원\s*번호', 'emp_no'],
  ['주민\s*(?:등록)?\s*번호|외국인\s*등록\s*번호', 'rrn'],
  ['사업자\s*(?:등록)?\s*번호', 'biz_no'],
  ['법인\s*(?:등록)?\s*번호', 'corp_no'],
  ['카드\s*번호', 'card_no'],
  ['계좌\s*번호', 'account_no'],
  ['회사\s*명|회사|사업장\s*명|사업장|공장\s*명|법인\s*명', 'workplace'],
  ['부서|소속', 'dept'],
  ['서명', 'signature'],
  ['주소', 'address']
];
/* 라벨 값은 라벨 뒤부터 구분자(줄바꿈·, ; | /) 전까지 **전체**를 잡아 검사한다.
   첫 토큰만 보고 "[이름] 홍길동" 을 통과시키지 않는다. 모든 등장을 순회한다(전역 매치). */
const PII_LABEL_RES = PII_LABELS.map(function (p) {
  return {
    cat: p[1],
    re: new RegExp('(?:' + p[0] + ')\\s*:\\s*((?:[Nn]\\s*\\/\\s*[Aa]|[^\\r\\n,;|/]){1,120})', 'g')
  };
});

/* 법인 형태 표기 */
const ORG_FORM_RE = /(?:\(주\)|\(유\)|주식회사|유한회사|\bCo\.,?\s*Ltd\.?|\bInc\.|\bCorp\.|\bLLC\b)/i;

function dateValid6(d6) {
  const mm = Number(d6.slice(2, 4));
  const dd = Number(d6.slice(4, 6));
  return mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31;
}

function isDateLikeGroups(g1, g2, g3) {
  if (!(g1.length === 4 && /^(19|20)\d{2}$/.test(g1))) return false;
  const m = Number(g2), d = Number(g3);
  return m >= 1 && m <= 12 && d >= 1 && d <= 31;
}

function detectText(raw) {
  const cats = {};
  const n = normalizeForScan(raw);
  if (!n) return [];
  const add = (c) => { cats[c] = 1; };

  if (EMAIL_RE.test(n)) add('email');
  if (MOBILE_RE.test(n) || LANDLINE_RE.test(n)) add('phone');

  /* 주민/외국인등록번호 */
  RRN_RE.lastIndex = 0;
  let m;
  while ((m = RRN_RE.exec(n)) !== null) {
    if (dateValid6(m[2])) { add('rrn'); break; }
  }
  if (BIZ_RE.test(n)) add('biz_no');
  if (!cats.rrn && CORP_RE.test(n)) add('corp_no');
  if (CARD_SEP_RE.test(n) || CARD_PLAIN_RE.test(n)) add('card_no');

  /* 계좌번호 — 날짜·전화·사업자·법인·카드 형태 제외 */
  ACCT_RE.lastIndex = 0;
  while ((m = ACCT_RE.exec(n)) !== null) {
    const g1 = m[2], g2 = m[3], g3 = m[4], g4 = m[5] || '';
    const total = g1.length + g2.length + g3.length + g4.length;
    if (total < 10 || total > 20) continue;
    if (isDateLikeGroups(g1, g2, g3)) continue;
    /* 전화·사업자·법인·카드 형태는 각 규칙에서 이미 잡는다 — 중복 분류 방지 */
    if (g1.length === 4 && g2.length === 4 && g3.length === 4 && g4.length === 4) continue;
    if (g1.length === 3 && g2.length === 2 && g3.length === 5 && !g4) continue;     /* 사업자등록번호 3-2-5 */
    if (m[1] === '+' && g1 === '82') continue;                                       /* +82 국제전화 표기 */
    if (/\+?82\s*$/.test(n.slice(Math.max(0, m.index + 1 - 5), m.index + 1))) continue;   /* +82 국제전화 나머지 꼬리 */
    if (/^0\d{1,2}$/.test(g1) && g2.length >= 3 && g2.length <= 4 && g3.length === 4) continue;
    add('account_no');
    break;
  }

  /* 라벨형 개인정보 — 라벨의 **모든 등장**을 검사하고, 라벨 값 **전체**가
     승인된 정확한 마스킹 표식(또는 무해 값)일 때만 통과시킨다. */
  for (let i = 0; i < PII_LABEL_RES.length; i++) {
    const r = PII_LABEL_RES[i];
    r.re.lastIndex = 0;
    let mm;
    while ((mm = r.re.exec(n)) !== null) {
      const val = String(mm[1] || '').trim();
      if (!val) continue;
      /* 문장 끝 마침표는 값이 아니라 구두점으로 본다(예: "작성자: [이름].") */
      const core = val.replace(/[.。]+$/, '').trim();
      if (BENIGN_LABEL_VALUE_RE.test(val) || BENIGN_LABEL_VALUE_RE.test(core) || PLACEHOLDER_RE.test(core)) continue;
      /* 라벨이 "전화번호" 같은 단어인데 값이 숫자 기호뿐이면(예: "전화: ☎") 통과 */
      if (!/[가-힣A-Za-z0-9]/.test(val)) continue;
      add(r.cat);
      break;
    }
  }

  /* 직함이 붙은 이름 */
  if (NAME_TITLE_RE.test(n)) add('name');
  /* 법인 형태 */
  if (ORG_FORM_RE.test(n)) add('org');

  return Object.keys(cats).sort();
}

/* 필드 맥락 검사 — 사업장·부서·작업책임자 칸은 표식([사업장] 등)이 아니면 원래 값이 전송되는 것이다. */
function detectFieldValue(entry) {
  const kind = entry.kind;
  if (kind !== 'site' && kind !== 'dept' && kind !== 'owner') return [];
  const v = String(entry.text || '').trim();
  if (!v) return [];
  if (PLACEHOLDER_RE.test(v)) return [];
  if (kind === 'site') return ['workplace'];
  if (kind === 'dept') return ['dept'];
  return ['name'];
}

/* ------------------------------ 4. 이미지 형식 점검 보조(inspectOneImage) ------------------------------
   운영 2026-12-21: 사진·영상 유지 결정으로 이미지 전송 차단에는 쓰지 않는다. */
const MAX_IMAGE_DIM = 12000;
const MAX_IMAGE_PIXELS = 25000000;

function decodeBase64Strict(b64) {
  if (typeof b64 !== 'string' || !b64.length || b64.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  let buf;
  try { buf = Buffer.from(b64, 'base64'); } catch (e) { return null; }
  if (!buf || !buf.length) return null;
  if (buf.toString('base64').replace(/=+$/, '') !== b64.replace(/=+$/, '')) return null;
  return buf;
}

function parseJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8 || buf[2] !== 0xFF) return { ok: false, reason: 'magic_mismatch' };
  let off = 2, width = 0, height = 0;
  const keep = [buf.subarray(0, 2)];
  const meta = [];
  while (off + 2 <= buf.length) {
    if (buf[off] !== 0xFF) return { ok: false, reason: 'decode_failed' };
    let p = off;
    while (p < buf.length && buf[p] === 0xFF) p++;
    if (p >= buf.length) break;
    const marker = buf[p];
    if (marker === 0xD9) { keep.push(buf.subarray(off)); off = buf.length; break; }
    if (marker === 0xDA) { keep.push(buf.subarray(off)); off = buf.length; break; }   /* 이후는 스캔 데이터 */
    if (p + 2 >= buf.length) return { ok: false, reason: 'decode_failed' };
    const len = buf.readUInt16BE(p + 1);
    if (len < 2 || p + 1 + len > buf.length) return { ok: false, reason: 'decode_failed' };
    const segEnd = p + 1 + len;
    if ((marker >= 0xC0 && marker <= 0xC3) || (marker >= 0xC5 && marker <= 0xC7) || (marker >= 0xC9 && marker <= 0xCB) || (marker >= 0xCD && marker <= 0xCF)) {
      if (len >= 7) { height = buf.readUInt16BE(p + 4); width = buf.readUInt16BE(p + 6); }
    }
    let drop = false;
    if (marker === 0xE1) {
      const pay = buf.subarray(p + 3, segEnd);
      if (pay.toString('latin1', 0, 6) === 'Exif\0\0') { drop = true; meta.push('exif'); }
      else if (pay.toString('latin1').indexOf('http://ns.adobe.com/xap/1.0/') >= 0) { drop = true; meta.push('xmp'); }
    } else if (marker === 0xED) { drop = true; meta.push('photoshop'); }
    else if (marker === 0xFE) { drop = true; meta.push('comment'); }
    if (!drop) keep.push(buf.subarray(off, segEnd));
    off = segEnd;
  }
  if (!width || !height) return { ok: false, reason: 'decode_failed' };
  const endsWithEoi = buf.length >= 2 && buf[buf.length - 2] === 0xFF && buf[buf.length - 1] === 0xD9;
  if (!endsWithEoi) return { ok: false, reason: 'decode_failed' };
  return { ok: true, format: 'jpeg', width: width, height: height, metadata: Array.from(new Set(meta)), clean: Buffer.concat(keep) };
}

function parsePng(buf) {
  const sig = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
  if (buf.length < 33) return { ok: false, reason: 'magic_mismatch' };
  for (let i = 0; i < 8; i++) if (buf[i] !== sig[i]) return { ok: false, reason: 'magic_mismatch' };
  let off = 8, width = 0, height = 0, iend = false;
  const keep = [buf.subarray(0, 8)];
  const meta = [];
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    const end = off + 12 + len;
    if (end > buf.length) return { ok: false, reason: 'decode_failed' };
    if (type === 'IHDR' && len >= 8) { width = buf.readUInt32BE(off + 8); height = buf.readUInt32BE(off + 12); }
    if (type === 'IEND') iend = true;
    const strip = (type === 'eXIf' || type === 'tEXt' || type === 'iTXt' || type === 'zTXt' || type === 'tIME');
    if (strip) meta.push(type === 'eXIf' ? 'exif' : 'text');
    else keep.push(buf.subarray(off, end));
    off = end;
    if (iend) break;
  }
  if (!width || !height || !iend) return { ok: false, reason: 'decode_failed' };
  return { ok: true, format: 'png', width: width, height: height, metadata: Array.from(new Set(meta)), clean: Buffer.concat(keep) };
}

function parseWebp(buf) {
  if (buf.length < 30 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return { ok: false, reason: 'magic_mismatch' };
  let off = 12, width = 0, height = 0, hasData = false;
  const keep = [buf.subarray(0, 12)];
  const meta = [];
  while (off + 8 <= buf.length) {
    const fourcc = buf.toString('latin1', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const end = off + 8 + size + (size % 2);
    if (end > buf.length) return { ok: false, reason: 'decode_failed' };
    const ds = off + 8;
    if (fourcc === 'VP8X' && size >= 10) {
      width = 1 + (buf[ds + 4] | (buf[ds + 5] << 8) | (buf[ds + 6] << 16));
      height = 1 + (buf[ds + 7] | (buf[ds + 8] << 8) | (buf[ds + 9] << 16));
      hasData = true; keep.push(buf.subarray(off, end));
    } else if (fourcc === 'VP8 ' && size >= 10) {
      if (buf[ds + 3] === 0x9D && buf[ds + 4] === 0x01 && buf[ds + 5] === 0x2A) {
        width = buf.readUInt16LE(ds + 6) & 0x3FFF;
        height = buf.readUInt16LE(ds + 8) & 0x3FFF;
      }
      hasData = true; keep.push(buf.subarray(off, end));
    } else if (fourcc === 'VP8L' && size >= 5) {
      const bits = buf.readUInt32LE(ds + 1);
      width = (bits & 0x3FFF) + 1;
      height = ((bits >>> 14) & 0x3FFF) + 1;
      hasData = true; keep.push(buf.subarray(off, end));
    } else if (fourcc === 'EXIF' || fourcc === 'XMP ') {
      meta.push(fourcc === 'EXIF' ? 'exif' : 'xmp');
    } else {
      if (fourcc === 'ANIM' || fourcc === 'ANMF') hasData = true;
      keep.push(buf.subarray(off, end));
    }
    off = end;
  }
  if (!width || !height || !hasData) return { ok: false, reason: 'decode_failed' };
  const clean = Buffer.concat(keep);
  if (clean.length >= 8) clean.writeUInt32LE(clean.length - 8, 4);
  return { ok: true, format: 'webp', width: width, height: height, metadata: Array.from(new Set(meta)), clean: clean };
}

function parseHeif(buf) {
  if (buf.length < 24 || buf.toString('latin1', 4, 8) !== 'ftyp') return { ok: false, reason: 'magic_mismatch' };
  const brand = buf.toString('latin1', 8, 12);
  if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1', 'heif'].indexOf(brand) < 0) return { ok: false, reason: 'magic_mismatch' };
  /* ISO BMFF 컨테이너 상위 box 구조 확인 */
  let off = 0, boxes = 0;
  while (off + 8 <= buf.length) {
    const size = buf.readUInt32BE(off);
    if (size === 0) break;
    if (size < 8 || off + size > buf.length) return { ok: false, reason: 'decode_failed' };
    off += size; boxes++;
    if (boxes > 4096) return { ok: false, reason: 'decode_failed' };
  }
  /* ispe box(치수) 탐색: [size=20][ispe][ver/flags][width][height] */
  let width = 0, height = 0;
  const needle = Buffer.from('ispe');
  let at = buf.indexOf(needle);
  while (at > 0 && width === 0) {
    if (at + 12 <= buf.length && buf.readUInt32BE(at - 4) === 20) {
      width = buf.readUInt32BE(at + 8);
      height = buf.readUInt32BE(at + 12);
    }
    at = buf.indexOf(needle, at + 4);
  }
  if (!width || !height) return { ok: false, reason: 'decode_failed' };
  const hasExif = buf.indexOf(Buffer.from('Exif')) > -1;
  /* HEIF 는 메타데이터 제거 재작성이 복잡해 원본 유지를 표시한다(어차피 외부 전송은 차단) */
  return { ok: true, format: 'heif', width: width, height: height, metadata: hasExif ? ['exif'] : [], clean: buf, stripSupported: false };
}

/* 이미지 한 건 형식 점검: MIME·base64·매직바이트·치수/픽셀·메타데이터 제거 및 재검증.
   운영(inspect)에서는 이미지를 차단하지 않는다 — 형식 점검 보조/테스트용으로만 남긴다. */
function inspectOneImage(entry) {
  if (!isObj(entry)) return { ok: false, reason: 'invalid_entry' };
  const mime = String(entry.mimeType || 'image/jpeg').trim().toLowerCase();
  let parser = null;
  if (mime === 'image/jpeg' || mime === 'image/jpg') parser = parseJpeg;
  else if (mime === 'image/png') parser = parsePng;
  else if (mime === 'image/webp') parser = parseWebp;
  else if (mime === 'image/heic' || mime === 'image/heif') parser = parseHeif;
  if (!parser) return { ok: false, reason: 'mime_not_allowed' };
  const buf = decodeBase64Strict(entry.data);
  if (!buf) return { ok: false, reason: 'base64_invalid' };
  const r = parser(buf);
  if (!r.ok) return { ok: false, reason: r.reason };
  if (!r.width || !r.height) return { ok: false, reason: 'decode_failed' };
  if (r.width > MAX_IMAGE_DIM || r.height > MAX_IMAGE_DIM || r.width * r.height > MAX_IMAGE_PIXELS) {
    return { ok: false, reason: 'pixel_limit' };
  }
  /* 메타데이터 제거 결과 재검증(제거 후에도 남으면 불확실 = 차단) */
  let clean = r.clean;
  if (r.format !== 'heif' && clean) {
    const again = parser(clean);
    if (!again.ok || (again.metadata && again.metadata.length)) return { ok: false, reason: 'metadata_verify_failed' };
  }
  const cleanHash = clean ? crypto.createHash('sha256').update(clean).digest('hex') : '';
  return {
    ok: true,
    format: r.format,
    width: r.width,
    height: r.height,
    pixels: r.width * r.height,
    metadataFound: r.metadata || [],
    metadataStripped: r.stripSupported === false ? false : true,
    cleanBase64Length: clean ? clean.length : 0,
    cleanSha256: cleanHash
  };
}

/* ------------------------------ 5. 최종 판정 ------------------------------ */
function blockedText(categories) {
  return {
    ok: false, error: 'privacy_blocked', code: 'privacy_blocked',
    categories: categories, message: MESSAGES.text
  };
}

function checkFailed() {
  return {
    ok: false, error: 'privacy_blocked', code: 'privacy_check_failed',
    categories: ['check_failed'], message: MESSAGES.checkFailed
  };
}

function logBlocked(route, res) {
  try {
    console.warn('[privacy] ai transmission blocked ' + JSON.stringify({
      at: new Date().toISOString(),
      route: String(route || ''),
      code: String(res.code || 'privacy_blocked'),
      categories: Array.isArray(res.categories) ? res.categories.slice(0, 12) : [],
      imageCheck: res.imageCheck ? String(res.imageCheck) : undefined
    }));
  } catch (e) { /* 로그 실패가 차단을 막지 않게 */ }
}

/* 라우트별 개인정보 전송 가드 최종 판정.
   성공: { ok:true }
   차단: { ok:false, error, code, categories, message }  ← 유형 코드만, 원문 없음 */
function inspect(route, body) {
  try {
    if (ROUTES.indexOf(route) < 0) return checkFailed();
    if (!isObj(body)) return checkFailed();

    /* 1) 이미지 — 존재만으로 차단하지 않지만(제품 결정 2026-12-21: 사진·영상 유지),
       전송 직전 확인(동의·가림 확인) imageConsent 가 없거나 개수가 다르면 fail-closed 로 거절한다. */
    const consent = inspectImageConsent(route, body);
    if (!consent.ok) { logBlocked(route, consent); return consent; }

    /* 2) 텍스트 — 실제 전송 값 화이트리스트만 검사 */
    const values = collectSentTexts(route, body);
    if (!Array.isArray(values) || values.length > MAX_SENT_ENTRIES) return checkFailed();   /* 수집 상한 초과 = fail-closed */
    const cats = {}; let scanChars=0;
    const knownCredential = RESPONSE.knownCredentialDetector(body.userKey && body.userKey.apiKey);
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (typeof v.text !== 'string') return checkFailed();
      scanChars+=v.text.length; if(scanChars>400000) return checkFailed();
      if (EMBEDDED.contains(normalizeForScan(v.text))) {const out={ok:false,error:'privacy_blocked',code:'embedded_media_blocked',categories:['embedded_media'],message:'문장에 포함된 이미지 데이터는 외부 AI로 보내지 않습니다. 해당 데이터를 지우고 사진·문서 검토 기능을 이용해 주세요.'};logBlocked(route,out);return out;}
      if (knownCredential(v.text)) {const out={ok:false,error:'privacy_blocked',code:'embedded_credential_blocked',categories:['embedded_credential'],message:'문장에 AI 인증 정보가 포함되어 외부 AI로 보내지 않습니다. 인증 정보를 지우고 다시 시도해 주세요.'};logBlocked(route,out);return out;}
      detectText(v.text).forEach(function (c) { cats[c] = 1; });
      detectFieldValue(v).forEach(function (c) { cats[c] = 1; });
    }
    const list = Object.keys(cats).sort();
    if (list.length) {
      const out = blockedText(list);
      logBlocked(route, out);
      return out;
    }
    return { ok: true };
  } catch (e) {
    /* 검증 중 예외 = 불확실 = 차단(원문·예외 메시지 비노출) */
    const out = checkFailed();
    logBlocked(route, out);
    return out;
  }
}

/* 422 응답 전송 — 원문·검출 문자열 없이 유형 코드만 */
function reject(res, result) {
  const out = result || checkFailed();
  try { res.setHeader('Cache-Control', 'no-store'); } catch (e) { /* ignore */ }
  res.status(422).json({
    ok: false,
    error: out.error || 'privacy_blocked',
    code: out.code || 'privacy_check_failed',
    categories: Array.isArray(out.categories) ? out.categories : ['check_failed'],
    message: out.message || MESSAGES.checkFailed
  });
  return { ok: false, status: 422 };
}

module.exports = {
  inspect: inspect,
  reject: reject,
  collectSentTexts: collectSentTexts,
  countSentImages: countSentImages,
  inspectImageConsent: inspectImageConsent,
  IMAGE_CONSENT_VERSION: IMAGE_CONSENT_VERSION,
  detectText: detectText,
  normalizeForScan: normalizeForScan,
  inspectOneImage: inspectOneImage,
  MESSAGES: MESSAGES,
  ROUTES: ROUTES
};
