'use strict';
/* ============================================================================
   API — POST /api/jsa-upgrade
   기존 JSA 문서(텍스트로 추출된 원문 + 문서 사진·스캔 PDF 페이지 이미지) + 선택 현장 사진
     → ① 진단·개선 리포트 ② 표준 3단계 JSA 초안

   · 브라우저가 문서에서 뽑은 텍스트와 축소한 문서 이미지만 받는다(원본 파일 업로드·저장 없음).
     글자가 없는 스캔 PDF·종이 문서 사진은 docImages 로 와서 AI가 표를 직접 판독한다.
   · 길이·장수는 안전하게 자른다.
   · AI 호출 순서는 api/jsa-analyze.js 와 같다:
       0순위 내 AI 키(BYOK) → 1순위 Gemini(무료 Flash) → 2순위 Groq → 3순위 OpenRouter
     실패·한도 초과 시 userKeyWarning 을 응답에 붙이고 다음 단계로 넘어간다.
   · 원칙: 기존 문서·사진에 없는 설비·수치·법령 조문을 지어내지 않는다.
     문서에서 확인되지 않은 사항은 needCheck=true 로 분리한다.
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
const FMG = require('./_free-model-guard');
const { EVAL_FIELDS, readEvalRules, buildEvalBlock } = require('./_eval-rules');
const Pair = require('./_eval-pair.js');

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
/* 단계 예산 — Gemini 가 전체 시간을 쓰면 백업이 'budget' 으로만 끝나던 문제를 막는다 */
const BUDGET_MS = Math.max(30000, Number(process.env.JSA_BUDGET_MS || 110000));
const GEMINI_PHASE_MS = Math.max(12000, Math.min(BUDGET_MS - 40000, Number(process.env.JSA_GEMINI_PHASE_MS || 48000)));
const GEMINI_CALL_MS = Math.max(8000, Number(process.env.JSA_GEMINI_CALL_MS || 26000));
/* 헤지드 요청 — Gemini 가 HEDGE_MS 안에 답하지 않으면 Groq 을 동시에 띄우고 먼저 성공한 쪽을 쓴다
   · 기본 9초(16초→9초).
   · [2027-01-01 속도 진단 — IMG_0422] 상세 모드만 1.8배(약 16.2초)를 기다렸는데, 같은 상세 프롬프트
     실측에서 Gemini 3.6-flash 는 28.3초(재측정 45초 타임아웃), Groq(qwen3.8-27b)은 글 4.2초·
     720×960 사진 포함 8.7초였다. 상세 요청 23.1초의 대부분이 이 대기였다 — 상세도 9초에 띄운다.
     상세 대기를 되돌리려면 jsa-analyze.js 와 같은 이 배율만 1.8 로 바꾸면 된다. */
const HEDGE_MS = Number(process.env.JSA_HEDGE_MS == null ? 9000 : process.env.JSA_HEDGE_MS);
const HEDGE_DETAILED_FACTOR = 1.0;   /* 상세 모드 헤지 대기 배율(9초 × 1.0 = 9초) — 2027-01-01 실측 근거 */
const hedgeMsFor = (detailLevel) => (HEDGE_MS > 0
  ? (detailLevel === 'detailed' ? Math.round(HEDGE_MS * HEDGE_DETAILED_FACTOR) : HEDGE_MS)
  : 0);
const GROQ_UNTIL_MS = 78000;
const GROQ_CALL_MS = 24000;

const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_REFERER = process.env.OPENROUTER_REFERER || 'https://hse-hub-mu.vercel.app';
const CHAT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MAX_PHOTOS = 3;
const MAX_DOC_IMAGES = 5;            /* 기존 문서 판독용 이미지(사진·스캔 PDF 페이지) */
const MAX_BACKUP_IMAGES = 6;         /* Groq·OpenRouter 백업에 보내는 이미지 상한 */
const MAX_IMAGE_B64 = 2400000;
const MAX_TEXT = 40000;              /* 원문 안전 자르기(약 4만 자) */
const MIN_TEXT = 40;
const PHASES = ['1. 작업전', '2. 작업시', '3. 작업종료 후'];
const DETAIL_LEVELS = ['simple', 'detailed'];

const SYSTEM = [
  '너는 한국 제조업·화학공장의 HSE(안전보건환경) 담당자를 돕는 JSA(작업안전분석) 개선 전문가다.',
  '사용자가 올린 "기존 JSA 문서"의 원문 텍스트와 문서 사진·스캔 PDF 페이지 이미지(필요하면 현장 사진)를 읽고, ① 그 문서의 문제점을 진단하고 ② 표준 3단계(1. 작업전 / 2. 작업시 / 3. 작업종료 후) JSA로 개선한 초안을 만든다.',
  '',
  '[절대 규칙]',
  '1. 기존 문서에 적힌 작업 내용·설비·공정·보호구·공구는 그대로 살린다. 문서에 없는 설비명·설비 번호·수치·화학물질명을 새로 지어내지 않는다.',
  '1-1. 문서 이미지(종이 문서 사진·스캔 PDF 페이지)는 기존 JSA 문서 그 자체다. 표의 칸(구분·작업내용·위험요인·안전대책)과 기본정보(공정·작업명·보호구·공구)를 OCR 수준으로 읽어라. 흐리거나 잘려 읽히지 않는 칸은 지어내지 말고 needCheck=true 로 표시하고 evidence 에 무엇을 확인해야 하는지 적는다.',
  '1-2. 여러 장의 문서 이미지는 같은 문서의 앞뒤 페이지일 수 있다. 작업 단계가 이어지면 순서대로 합쳐라. 현장 사진은 문서 내용을 보완하는 자료로만 쓰고, 문서에 없는 작업을 사진만으로 새로 만들지 않는다.',
  '2. 법령명·조문 번호·법정 기준 수치를 만들어 쓰지 않는다. 법적 의무라고 단정하지 않는다.',
  '3. 문서·사진에서 확인되지 않은 사항은 추측해서 단정하지 말고 items 의 needCheck=true 로 표시하고, 그 항목의 evidence 에 무엇을 확인해야 하는지 적는다.',
  '4. evidence 에는 그 행의 근거를 적는다: 원문에 있던 내용이면 "기존 문서", 사진에서 확인했으면 사진 파일명, 원문을 재구성·보완한 것이면 "기존 문서 + 보완".',
  '5. 안전대책은 제거 → 대체 → 공학적 대책 → 관리적 대책 → 개인보호구 순으로 우선한다. "보호구 착용"만 있는 대책은 다른 대책이 정말 없을 때만 쓴다.',
  '6. 진단은 근거를 들어 구체적으로 쓴다. "위험요인이 부족합니다" 같은 막연한 지적 대신, 어떤 단계에서 무엇이 빠졌는지 쓴다.',
  '7. 기존 문서의 문장을 그대로 베끼지 말고 현장에서 바로 읽히는 짧은 문장으로 다시 쓴다(한 문장 60자 안팎).',
  '8. 문서에 사람 이름·연락처가 있으면 결과에 옮기지 않는다. 개인을 특정하지 않고 "작업자"로 쓴다.',
  '9. 한국어로 쓴다. 출력은 지정된 JSON 스키마만. 설명 문장·마크다운·코드블록을 붙이지 않는다.'
].join('\n');

const SPEC = {
  simple: [
    '[분량 — 간단 버전 · 요약 보기]',
    '- flowSteps: 4~6단계. "1. …" 형태의 번호를 붙인다.',
    '- items: 3단계 합계 6~9행. 단계마다 2~3행.',
    '- 각 칸은 실무 문장 1개로 짧게 쓴다.',
    '- 진단 항목(missingSteps·weakHazards·weakControls)은 각 2~4개, improvements 는 2~4개.'
  ].join('\n'),
  detailed: [
    '[분량 — 상세 버전 · 허가서 첨부·교육용]',
    '- flowSteps: 8~12단계. 동작 단위로 잘게 나눠 실제 순서대로 쓴다.',
    '- items: 3단계 합계 12~26행 상당. 단계마다 4~8행.',
    '- 한 작업(작업 내용)에 위험이 여럿이면 그 items 의 hazards 배열에 각각 담고, 위험 하나에 예방대책이 여러 개면 controls 배열에 별도 문자열로 담는다. 같은 작업 내용을 여러 행으로 쪼개 반복하지 않는다.',
    '- 원문에 있던 위험요인을 쌍으로 나눠 살리고, 빠진 위험은 보완하되 지어내지 않는다.',
    '- 행·쌍 수를 정해진 줄 수나 A4 쪽 수에 맞추려 줄이지 않는다(쪽이 늘어나도 그대로 둔다).',
    '- hazard 는 발생 조건(어떤 상황에서)과 결과(끼임·절단·추락 등)를 함께 쓴다.',
    '- controls 배열은 해당 위험요인의 구체적 예방대책을 모두 담는다(제거→대체→공학적→관리적→보호구). 대책 수만큼 위험요인을 중복하지 않는다.',
    '- 진단 항목은 각 4~8개, improvements 는 4~8개. 기존 문서에서 실제로 빠진 단계·모호한 위험요인·근거 없는 대책을 짚는다.'
  ].join('\n')
};

const SCHEMA = {
  type: 'object',
  properties: {
    diagnosis: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: '기존 JSA 전체 진단 요약 3~6문장' },
        missingSteps: { type: 'array', items: { type: 'string' }, description: '누락되었거나 보완이 필요한 작업 단계' },
        weakHazards: { type: 'array', items: { type: 'string' }, description: '모호·추상적이거나 빠진 위험요인 지적' },
        weakControls: { type: 'array', items: { type: 'string' }, description: '구체성·우선순위가 부족한 안전대책 지적' },
        improvements: {
          type: 'array',
          description: '핵심 개선 포인트(Before → After)',
          items: {
            type: 'object',
            properties: {
              before: { type: 'string', description: '기존 문서의 문제 문장·상태' },
              after: { type: 'string', description: '개선 후 문장·상태' }
            },
            required: ['before', 'after']
          }
        }
      },
      required: ['summary', 'missingSteps', 'weakHazards', 'weakControls', 'improvements']
    },
    upgraded: {
      type: 'object',
      properties: {
        meta: {
          type: 'object',
          properties: {
            docTitle: { type: 'string', description: '문서 제목·작업명' },
            processName: { type: 'string', description: '공정' },
            equipment: { type: 'string', description: '설비·기계장치' },
            ppe: { type: 'array', items: { type: 'string' } },
            tools: { type: 'array', items: { type: 'string' } },
            jobSummary: { type: 'string', description: '작업개요 2~4문장' }
          },
          required: ['docTitle', 'processName', 'equipment', 'ppe', 'tools', 'jobSummary']
        },
        flowSteps: { type: 'array', items: { type: 'string' }, description: '개선된 작업 Flow' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              phase: { type: 'string', enum: PHASES },
              work: { type: 'string', description: '작업 내용' },
              hazards: {
                type: 'array',
                description: '이 작업의 모든 파악 가능한 위험요인 및 각 위험별 복수 예방대책',
                items: {
                  type: 'object',
                  properties: {
                    hazard: { type: 'string', description: '위험 요소' },
                    sourceId: { type: 'string', description: '원본 항목 식별자(원본 항목에서 나온 쌍이면 그대로 유지, 모르면 비운다)' },
                    controls: { type: 'array', items: { type: 'string' }, description: '이 위험요인에 해당하는 구체적인 복수 예방대책, 한 항목에 한 대책' },
                    /* Q34-03 — 평가 기법을 고른 경우 일반·영상·일괄과 같은 칸을 함께 채운다 */
                    freq: { type: 'string', description: '빈도(가능성) — 고른 기법의 단계 표기 하나만(예: "2"). 설명·메모·괄호를 붙이지 않는다' },
                    sev: { type: 'string', description: '강도(중대성) — 고른 기법의 단계 표기 하나만(예: "3"). 설명·메모·괄호를 붙이지 않는다' },
                    score: { type: 'string', description: '위험도(계산식으로 계산한 숫자)' },
                    grade: { type: 'string', description: '위험도 등급 — 규칙의 등급 이름만 그대로(설명·메모를 붙이지 않는다)' },
                    residual: { type: 'string', description: '감소대책 후 잔여위험도' },
                    check: { type: 'string', description: '체크리스트 판정 — 규칙의 판정 표기 하나만 그대로(예: "적정"·"보완"). 설명·메모를 붙이지 않는다' },
                    m4: { type: 'string', description: '4M 구분(인적·기계적·작업환경·관리적)' }
                  },
                  required: ['hazard', 'controls']
                }
              },
              /* 예전 모양(단일 쌍)만 내는 모델도 받는다 */
              hazard: { type: 'string', description: '위험 요소(단일 쌍일 때만)' },
              control: { type: 'string', description: '안전 대책(단일 쌍일 때만)' },
              evidence: { type: 'string', description: '기존 문서 / 사진 파일명 / 기존 문서 + 보완' },
              needCheck: { type: 'boolean', description: '현장 확인이 필요한 항목' }
            },
            required: ['phase', 'work', 'hazards', 'evidence', 'needCheck']
          }
        }
      },
      required: ['meta', 'flowSteps', 'items']
    }
  },
  required: ['diagnosis', 'upgraded']
};

const BACKUP_JSON_NOTE = [
  '',
  '[출력 형식 — 아래 키를 모두 가진 JSON 객체 하나만 출력하고, 코드블록·설명 문장을 붙이지 않는다]',
  '{"diagnosis":{"summary":"...","missingSteps":["..."],"weakHazards":["..."],"weakControls":["..."],',
  '  "improvements":[{"before":"...","after":"..."}]},',
  ' "upgraded":{"meta":{"docTitle":"","processName":"","equipment":"","ppe":[""],"tools":[""],"jobSummary":""},',
  '  "flowSteps":["1. ...","2. ..."],',
  '  "items":[{"phase":"1. 작업전","work":"","hazards":[{"hazard":"","controls":["예방대책"]}],"evidence":"기존 문서","needCheck":false},',
  '           {"phase":"2. 작업시","work":"","hazards":[...],"evidence":"기존 문서","needCheck":false},',
  '           {"phase":"3. 작업종료 후","work":"","hazards":[...],"evidence":"기존 문서","needCheck":false}]}}',
  '진단 항목과 items 를 비우지 않는다. 세 단계(1작업전·2작업시·3작업종료 후)를 모두 채운다.',
  '한 작업에 위험이 여럿이면 하나의 items 안 hazards 배열에 쌍을 여러 개 넣는다(작업 내용을 반복해 행을 늘리지 않는다).'
].join('\n');

function buildSystem(detailLevel, evalBlock) {
  return [SYSTEM, '', SPEC[detailLevel === 'detailed' ? 'detailed' : 'simple']].concat(evalBlock ? ['', evalBlock] : []).join('\n');
}

function buildPrompt(text, docImages, photos, meta, detailLevel) {
  const lines = [];
  const m = meta || {};
  const hints = [
    ['docTitle', '문서 제목·작업명(사용자 입력)'],
    ['process', '공정(사용자 입력)'],
    ['equipment', '설비(사용자 입력)'],
    ['site', '사업장(사용자 입력)']
  ].filter(function (h) { return String(m[h[0]] || '').trim(); });
  if (hints.length) {
    lines.push('<사용자 입력>');
    hints.forEach(function (h) { lines.push(h[1] + ': ' + String(m[h[0]]).trim().slice(0, 200)); });
    lines.push('</사용자 입력>');
    lines.push('');
  }
  if (docImages.length) {
    lines.push('<기존 JSA 문서 이미지 목록>');
    docImages.forEach(function (n, i) { lines.push('- ' + (i + 1) + '번째 이미지: ' + n); });
    lines.push('</기존 JSA 문서 이미지 목록>');
    lines.push('위 이미지들은 사용자가 올린 기존 JSA 문서를 사진으로 찍거나 스캔한 것이다. 이미지에 보이는 표를 OCR 수준으로 읽어 구분(작업전·작업시·작업종료 후)·작업내용·위험요인·안전대책과 기본정보로 정리하라. 이미지에 실제로 적힌 내용만 근거로 쓴다.');
    if (!String(text || '').trim()) {
      lines.push('이 문서는 글자를 추출하지 못한 스캔·사진 문서다. 아래 원문이 비어 있으니 문서 이미지만으로 판독해 진단·개선하라.');
    }
    lines.push('');
  }
  if (photos.length) {
    lines.push('<현장사진 목록>');
    photos.forEach(function (n) { lines.push('- ' + n); });
    lines.push('</현장사진 목록>');
    lines.push('현장 사진은 지금 현장 상태를 보완하는 자료다. 사진은 위 순서대로 첨부했다. 각 사진 바로 앞의 "[현장 사진: …]" 표시가 그 사진의 이름이다.');
    lines.push('');
  }
  lines.push('<기존 JSA 원문>');
  lines.push(String(text || '').trim() || '(원문 텍스트 없음 — 위 기존 JSA 문서 이미지만으로 판독)');
  lines.push('</기존 JSA 원문>');
  lines.push('');
  lines.push('위 원문' + (docImages.length ? '과 기존 JSA 문서 이미지' : '') + (photos.length ? '과 현장 사진' : '') + '을 근거로 기존 JSA를 진단하고 개선 초안을 만들어라.');
  lines.push('작성 모드는 ' + (detailLevel === 'detailed' ? '상세 버전' : '간단 버전') + '이다.');
  lines.push('원문이 표(엑셀·한글 표)에서 뽑힌 텍스트라 칸 순서가 섞여 있을 수 있다. 작업 내용·위험 요소·안전 대책을 문맥으로 판단해 정리하라.');
  lines.push('원문에 작업명이 있으면 meta.docTitle 에 그대로 쓰고, 없으면 원문에서 가장 잘 드러난 작업으로 정한 뒤 그 사실을 진단 summary 에 한 줄로 밝혀라.');
  if (docImages.length) {
    lines.push('meta 의 공정·작업명·보호구·공구는 기존 문서 이미지에 실제로 적힌 값만 옮겨 적는다. 현장에 필요해 보충한 보호구·공구는 items 의 control 에만 쓰고 meta 에는 넣지 않는다.');
    lines.push('문서 이미지에서 읽은 행은 evidence 에 그 이미지의 이름(위 목록에 적힌 파일명)을 쓰고, 원문을 재구성한 행은 "기존 문서 + 보완" 으로 쓴다.');
  } else if (!photos.length) {
    /* SEC-06 FIX-02 — 무이미지(텍스트만) 진단: 사진·프레임에서 확인했다는 근거를 쓰지 않는다 */
    lines.push('첨부된 이미지가 없다. 사진·프레임에서 확인했다는 표현이나 이미지 파일명을 evidence 에 쓰지 말고, 모든 행의 evidence 는 "기존 문서" 또는 "기존 문서 + 보완"으로 적는다.');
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

function parseJsonLoose(text) {
  let t = String(text || '').trim();
  if (!t) return null;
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

function arr(v) { return Array.isArray(v) ? v : []; }

/* 단계 표기를 표준 3단계로 모은다 */
function phaseIndex(name) {
  const n = String(name || '');
  if (/작업\s*전|작업\s*준비|사전/.test(n) && !/종료/.test(n)) return 0;
  if (/작업\s*시|작업\s*중|작업\s*수행/.test(n)) return 1;
  if (/종료|작업\s*후|마무리|정리/.test(n)) return 2;
  return -1;
}

/* AI 응답의 평가 칸(EVAL_FIELDS)을 위험요소 쌍에 복사한다(api/_eval-pair.js 공통).
   freq·sev 에 「척도 표기 + 확인 메모」가 붙어 오면 엄격한 splitScaleValue 로 분리하고
   메모는 scaleMemo 로 보존한다. 모호하면 원문 그대로 두어 아래에서 계산 보류로 남긴다. */
function copyEvalFields(pair, src, evalRules) {
  return Pair.copyEvalFields(pair, src, evalRules);
}

/* Q34-03 · Lily P1(2026-12-28) — 업그레이드 정규화도 일반 분석(api/jsa-analyze.js)과 같은 계약을 쓴다.
   · 빈도×강도: 필드별 기본값 출처(defaultFields) 보존, 두 값 현장 확인 전 확정 위험도 금지,
     치명 위험 미확인 시 점수화 보류.
   · 체크리스트·3단계: 허용값 검증·누락/기준 밖 pending·메모 분리(그전에는 score/grade 만 지우고 반환했음).
   [2026-12-29 릴리 R3 P0] opts.sourcePair — 권위 있는 원본 항목(치명 위험 판정에 사용). */
function applyUpgradeEval(pair, evalRules, opts) {
  return Pair.applyEvalToPair(pair, evalRules, opts);
}

/* 2026-12-29 릴리 R3 P0 — 업그레이드 경로 원본 항목 대조(authoritative original-field reconciliation).
   AI 응답(h)만으로 새 쌍을 만들면 모델 출력의 provenance 생략·억제·confirmedFields 위조가
   원본의 미확인 provenance(defaultFields)를 지워 computed 로 승격시킬 수 있다.
   클라이언트가 보낸 원본 항목(sourceItems — 현재 state.doc 의 위험요소 쌍과 사람 확인 기록)을
   기준으로 대조해, 원본의 미확인 필드는 AI가 뭐라 해도 미확인으로 유지하고,
   사람이 명시 확인한 필드(evalEdited==='1' 등)만 확인으로 인정한다. */
const SOURCE_ITEM_KEYS = ['freq', 'sev', 'check', 'grade', 'defaultFields', 'defaulted', 'defaultReason', 'scoreSource', 'evalEdited', 'evalIssue', 'evalPending', 'reviewRequired', 'reviewLabel', 'manualScore', 'manualGrade', 'manualBasis', 'manualAt', 'scaleMemo', 'scaleMemoValidated', 'phase', 'task', 'phaseName', 'taskName', 'sourceId'];
function sanitizeSourceItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  raw.slice(0, 200).forEach(function (it) {
    if (!it || typeof it !== 'object') return;
    const row = { hazard: cleanText(it.hazard, 800), measure: cleanText(it.measure, 600) };
    if (!row.hazard && !row.measure) return;
    SOURCE_ITEM_KEYS.forEach(function (k) {
      const lim = (k === 'reviewLabel' || k === 'scaleMemo' || k === 'defaultReason' || k === 'evalPending') ? 400 : ((k === 'task' || k === 'taskName') ? 600 : ((k === 'sourceId') ? 40 : 80));
      const v = cleanText(it[k], lim);
      if (v) row[k] = v;
    });
    /* [2026-12-29 릴리 R5 P0] sourceId 는 클라이언트가 만든 안정 ID(p0_t1_r0) — 형식 밖은 버린다 */
    if (row.sourceId && !/^[A-Za-z0-9_\-]{1,40}$/.test(row.sourceId)) delete row.sourceId;
    out.push(row);
  });
  return out;
}
function sourceKey(s) {
  return cleanText(s, 800).toLowerCase()
    .replace(/(^|\n)\s*(?:\d+[.)]|[-•])\s+/g, '$1')
    .replace(/[\s\-–—_.:;,/\\|"'`~!@#$%^&*()+=\[\]{}<>?·•]/g, '');
}
function buildSourceIndex(raw) {
  return sanitizeSourceItems(raw).map(function (it) {
    return {
      item: it,
      sourceId: cleanText(it.sourceId, 40),
      key: sourceKey(it.hazard),
      mkey: sourceKey(it.measure),
      pi: phaseIndex(it.phaseName || it.phase),
      tkey: sourceKey(it.taskName || it.task)
    };
  }).filter(function (x) { return x.key || x.mkey; });
}
/* [2026-12-29 릴리 R5 P0] 원본 후보 좁히기 — 단계·작업 문구가 양쪽에 있으면 같은 것만 남긴다(정보 없는 쪽은 통과). */
function narrowSourceByContext(list, pi, tk) {
  if (!list.length) return list;
  let out = list;
  if (pi >= 0) {
    const byPhase = out.filter(function (e) { return e.pi < 0 || e.pi === pi; });
    if (byPhase.length) out = byPhase;
  }
  if (tk) {
    const byTask = out.filter(function (e) { return !e.tkey || e.tkey === tk; });
    if (byTask.length) out = byTask;
  }
  return out;
}
/* [2026-12-29 릴리 R5 P0] 원본 항목과 AI 산출 쌍의 1:1 대조.
   · sourceId 1차 매칭(원본에 그 ID 가 유일하게 있을 때만)
   · 없으면 (phase, task, hazard, control) 의 유일 후보만 매칭 — 후보가 2건 이상이면 모호(ambiguous → HOLD)
   · 위험 문구가 크게 바뀌었으면 대책 문구가 유일하게 같은 원본 항목만 매칭(기존 계약 유지)
   반환: { status: 'matched'|'ambiguous'|'none', entry, how, reason, count } */
function findSourceMatch(index, hazard, control, ctx) {
  if (!index || !index.length) return { status: 'none', reason: 'empty', count: 0 };
  const sid = cleanText(ctx && ctx.sourceId, 40);
  if (sid) {
    const byId = index.filter(function (e) { return e.sourceId === sid; });
    if (byId.length === 1) return { status: 'matched', entry: byId[0], how: 'sourceId' };
    if (byId.length > 1) return { status: 'ambiguous', reason: 'sourceId', count: byId.length, entries: byId };
  }
  const k = sourceKey(hazard);
  const mk = sourceKey(control);
  const pi = phaseIndex(ctx && ctx.phase);
  const tk = (ctx && ctx.task) ? sourceKey(ctx.task) : '';
  if (k) {
    let exact = index.filter(function (e) { return e.key === k; });
    if (exact.length > 1 && mk) {
      const withCtl = exact.filter(function (e) { return e.mkey === mk; });
      if (withCtl.length) exact = withCtl;
    }
    exact = narrowSourceByContext(exact, pi, tk);
    if (exact.length === 1) return { status: 'matched', entry: exact[0], how: 'hazard' };
    if (exact.length > 1) return { status: 'ambiguous', reason: 'hazard', count: exact.length, entries: exact };
    /* 표기 흔들림(괄호·수식어 추가 등) — 한쪽이 다른 쪽을 포함하면 같은 항목으로 본다(짧은 1~2자 일치는 제외) */
    if (k.length >= 3) {
      let partial = index.filter(function (e) {
        if (!e.key || Math.min(e.key.length, k.length) < 3) return false;
        return e.key.indexOf(k) >= 0 || k.indexOf(e.key) >= 0;
      });
      if (partial.length > 1 && mk) {
        const pCtl = partial.filter(function (e) { return e.mkey === mk; });
        if (pCtl.length) partial = pCtl;
      }
      partial = narrowSourceByContext(partial, pi, tk);
      if (partial.length === 1) return { status: 'matched', entry: partial[0], how: 'hazard-partial' };
      if (partial.length > 1) return { status: 'ambiguous', reason: 'hazard-partial', count: partial.length, entries: partial };
    }
  }
  /* 위험 문구가 크게 바뀐 경우 — 대책 문구가 유일하게 같은 원본 항목이 있으면 그 항목으로 본다 */
  if (mk && mk.length >= 3) {
    let ctl = index.filter(function (e) { return e.mkey === mk; });
    ctl = narrowSourceByContext(ctl, pi, tk);
    if (ctl.length === 1) return { status: 'matched', entry: ctl[0], how: 'control' };
    if (ctl.length > 1) return { status: 'ambiguous', reason: 'control', count: ctl.length, entries: ctl };
  }
  return { status: 'none', reason: 'unmatched', count: 0 };
}
function findSourceEntry(index, hazard, control, ctx) {
  const r = findSourceMatch(index, hazard, control, ctx);
  return r.status === 'matched' ? r.entry.item : null;
}

/* SEC-06 FIX-02 — hasImages(실제 전송 이미지 유무)가 정본.
   이미지가 없으면 사진·프레임 파일명 evidence 를 "기존 문서"로 되돌리고 결과 basis 를 text 로 남긴다. */
/* [2026-12-29 R7] 쌍 ↔ 원본 항목 커버리지 표식 — 결과 JSON·화면에는 보이지 않는 비열거 속성.
   행 수 상한(ROW_CAP) 뒤 최종 반환 행 기준으로 역방향 커버리지를 다시 계산하는 데 쓴다. */
function hideCoverage(pair, entries) {
  try {
    Object.defineProperty(pair, '__srcEntries', { value: entries || [], enumerable: false, configurable: true, writable: true });
  } catch (e) { /* 동결 객체 등 — 커버리지 재계산에서만 빠진다 */ }
}

function normalize(raw, detailLevel, hasImages, opts) {
  const detailed = detailLevel === 'detailed';
  const noImages = hasImages === false;
  const evalRules = (opts && opts.evalRules && typeof opts.evalRules === 'object') ? opts.evalRules : null;
  const sourceIndex = buildSourceIndex(opts && opts.sourceItems);
  const d = (raw && raw.diagnosis) || {};
  const up = (raw && raw.upgraded) || {};
  const tstat = { trunc: 0 };
  /* 상세 모드 상한은 폭주 방지용 안전판 — 쌍은 상세에서 자르지 않는다. 잘린 항목은 limitations 에 명시. */
  const DIAG_CAP = detailed ? 16 : 6;
  const FLOW_CAP = detailed ? 24 : 8;
  const ROW_CAP = detailed ? 60 : 6;
  const PAIR_CAP = 0; // preserve every returned hazard; simplified view must not drop items
  const out = {
    basis: hasImages === true ? 'photo' : (noImages ? 'text' : ''),
    limitations: [],
    coverageDeclared: (raw && raw.coverage && typeof raw.coverage === 'object') ? {
      scope: String(raw.coverage.scope || '').toLowerCase() === 'simple' ? 'simple' : 'standard',
      complete: typeof raw.coverage.complete === 'boolean' ? raw.coverage.complete : null,
      unverified: arr(raw.coverage.unverified).map(function (x) { return cleanText(x, 200); }).filter(Boolean).slice(0, 12)
    } : null,
    diagnosis: {
      summary: cleanText(d.summary, 1600, tstat),
      missingSteps: arr(d.missingSteps).map(function (s) { return cleanText(s, 300, tstat); }).filter(Boolean).slice(0, DIAG_CAP),
      weakHazards: arr(d.weakHazards).map(function (s) { return cleanText(s, 300, tstat); }).filter(Boolean).slice(0, DIAG_CAP),
      weakControls: arr(d.weakControls).map(function (s) { return cleanText(s, 300, tstat); }).filter(Boolean).slice(0, DIAG_CAP),
      improvements: arr(d.improvements).map(function (x) {
        if (typeof x === 'string') return { before: cleanText(x, 300, tstat), after: '' };
        return { before: cleanText(x && x.before, 300, tstat), after: cleanText(x && x.after, 300, tstat) };
      }).filter(function (x) { return x.before || x.after; }).slice(0, DIAG_CAP)
    },
    upgraded: {
      meta: {
        docTitle: cleanText(up.meta && up.meta.docTitle, 200),
        processName: cleanText(up.meta && up.meta.processName, 200),
        equipment: cleanText(up.meta && up.meta.equipment, 200),
        ppe: arr(up.meta && up.meta.ppe).map(function (s) { return cleanText(s, 60); }).filter(Boolean).slice(0, 12),
        tools: arr(up.meta && up.meta.tools).map(function (s) { return cleanText(s, 60); }).filter(Boolean).slice(0, 12),
        jobSummary: cleanText(up.meta && up.meta.jobSummary, 1200, tstat)
      },
      flowSteps: arr(up.flowSteps).map(function (s) { return cleanText(s, 200, tstat); }).filter(Boolean).slice(0, FLOW_CAP),
      items: PHASES.map(function (p) { return { phase: p, rows: [] }; })
    }
  };
  /* items: 단계별로 모으고, 표기가 어긋나면 문맥 순서대로 배분한다.
     [2026-12-29 릴리 R5 P0] 원본 항목(sourceItems) 1:1 대조 — 매칭 실패·모호·중복·원본 누락/잘림은
     절대 computed 로 승격하지 않고 pending + reviewRequired(HOLD)로 남긴다.
     sourceItems 가 배열이 아니면(구 호출부·단위 시험) 기존 동작 그대로. */
  const sourceMode = Array.isArray(opts && opts.sourceItems);
  const sourceTruncated = !!(opts && opts.sourceItemsTruncated);
  const sourceHasUnconfirmedFatal = sourceIndex.some(function (e) {
    if (!Pair.FATAL_RE.test(cleanText(e.item.hazard, 800))) return false;
    if (cleanText(e.item.evalIssue, 40) === 'fatal_unconfirmed') return true;
    return Pair.sourceUnconfirmedFields(e.item, evalRules).length > 0;
  });
  const buckets = [[], [], []];
  let omittedPairs = 0;
  let sourceHeld = 0;
  const plan = [];
  const allDrafts = [];
  arr(up.items).forEach(function (it, idx) {
    if (!it) return;
    let pi = phaseIndex(it.phase);
    if (pi < 0) pi = Math.min(2, Math.floor(idx / Math.max(1, Math.ceil(arr(up.items).length / 3))));
    const work = cleanText(it.work, detailed ? 600 : 300, tstat);
    /* 한 작업의 [위험 요소, 안전 대책] 쌍 — 새 모양(hazards)과 예전 모양(hazard/control) 모두 */
    const drafts = [];
    arr(it.hazards).forEach(function (h) {
      const hz = cleanText(h && (h.hazard || h.risk), detailed ? 800 : 300, tstat);
      const ct = cleanText(COV.controlsText(h), detailed ? 16000 : 6000, tstat);
      if (!hz && !ct) return;
      drafts.push({ pair: { hazard: hz, control: ct }, h: h, hz: hz, ct: ct, phase: it.phase, work: it.work });
    });
    if (!drafts.length) {
      const hz = cleanText(it.hazard, detailed ? 800 : 300, tstat);
      const ct = cleanText(COV.controlsText(it), detailed ? 16000 : 6000, tstat);
      if (hz || ct) drafts.push({ pair: { hazard: hz, control: ct }, h: it, hz: hz, ct: ct, phase: it.phase, work: it.work });
    }
    if (!work && !drafts.length) return;
    plan.push({ it: it, pi: pi, work: work, drafts: drafts });
    drafts.forEach(function (d) { allDrafts.push(d); });
  });
  /* 원본 대조 — 같은 원본 항목에 여러 AI 쌍이 대응(분할·중복)하면 모두 모호로 본다(1:1 만 허용) */
  let reverseCoverage = null;
  let reverseMissing = [];
  let reverseIncomplete = false;
  if (sourceMode) {
    allDrafts.forEach(function (d) {
      d.match = findSourceMatch(sourceIndex, d.hz, d.ct, { sourceId: d.h && d.h.sourceId, phase: d.phase, task: d.work });
    });
    const usedBy = new Map();
    allDrafts.forEach(function (d) {
      if (!d.match || d.match.status !== 'matched') return;
      const e = d.match.entry;
      if (!usedBy.has(e)) usedBy.set(e, []);
      usedBy.get(e).push(d);
    });
    usedBy.forEach(function (list) {
      if (list.length > 1) list.forEach(function (d) {
        d.match = { status: 'ambiguous', reason: 'duplicate', count: list.length, entries: (d.match.entries || (d.match.entry ? [d.match.entry] : [])) };
      });
    });
    /* [2026-12-29 릴리 R6 P0] 역방향 커버리지 대조 — AI 출력이 모든 원본 항목을 덮었는지 확인한다.
       지금까지는 AI 출력 → 원본 대조만 했으므로, 모델이 원본 항목 하나를 통째로 빠뜨리면
       그 항목이 조용히 사라졌다. 어떤 AI 쌍(확정·모호·보류 포함)도 가리키지 않는 원본 항목을
       누락으로 보고 pending/HOLD 행으로 복원한다. */
    const coveredEntries = new Set();
    allDrafts.forEach(function (d) {
      const m = d.match;
      if (!m) return;
      if (m.entry) coveredEntries.add(m.entry);
      if (Array.isArray(m.entries)) m.entries.forEach(function (e) { coveredEntries.add(e); });
    });
    reverseMissing = sourceIndex.filter(function (e) { return !coveredEntries.has(e); });
    reverseIncomplete = reverseMissing.length > 0 || sourceTruncated;
    reverseCoverage = {
      sourceTotal: sourceIndex.length,
      sourceItemsTotal: (opts && typeof opts.sourceItemsTotal === 'number' && isFinite(opts.sourceItemsTotal)) ? opts.sourceItemsTotal : sourceIndex.length,
      covered: sourceIndex.length - reverseMissing.length,
      missing: reverseMissing.length,
      restored: reverseMissing.length,
      missingSourceIds: reverseMissing.map(function (e) { return e.sourceId || ''; }).filter(Boolean).slice(0, 50),
      incomplete: reverseIncomplete,
      truncated: sourceTruncated
    };
  }
  /* 평가 적용 — 원본 대조 결과에 따라 reconcileSource / HOLD */
  allDrafts.forEach(function (d) {
    const pair = d.pair;
    copyEvalFields(pair, d.h, evalRules);
    if (sourceMode) {
      if (!sourceTruncated && d.match && d.match.status === 'matched') {
        const src = d.match.entry.item;
        Pair.reconcileSource(pair, src, evalRules);
        applyUpgradeEval(pair, evalRules, { sourcePair: src });
        if (d.match.entry.sourceId) pair.sourceId = d.match.entry.sourceId;
        hideCoverage(pair, [d.match.entry]);
        /* [2026-12-29 릴리 R7] 원본 누락(HOLD) 처리는 행 상한 적용 뒤 최종 반환 행 기준으로 한다 —
           잘려 나간 행이 있으면 그 원본 항목도 누락으로 잡혀야 하기 때문. */
        return;
      }
      let issue = 'source_unmatched';
      let reason = '원본 항목과 일치하는 항목이 없음(이름 변경·신규 추가·분할·병합 가능) — 현장 확인 필요';
      if (sourceTruncated) {
        issue = 'source_truncated';
        reason = '원본 항목이 200개를 넘어 잘려 대조할 수 없음 — 현장 확인 필요';
      } else if (!sourceIndex.length) {
        issue = 'source_missing';
        reason = '대조할 원본 항목이 없음(원본 목록 누락) — 현장 확인 필요';
      } else if (d.match && d.match.status === 'ambiguous') {
        issue = 'source_ambiguous';
        reason = (d.match.reason === 'duplicate' ? '같은 원본 항목에 여러 AI 항목이 대응함(분할·중복)' : '원본 후보 ' + d.match.count + '건이 있어 1:1 대조 불가') + ' — 현장 확인 필요';
      }
      const fatal = Pair.FATAL_RE.test(cleanText(d.hz, 800)) || sourceHasUnconfirmedFatal;
      applyUpgradeEval(pair, evalRules, null);
      Pair.holdSourceUnmatched(pair, evalRules, { fatal: fatal, issue: issue, reason: reason });
      hideCoverage(pair, (d.match && Array.isArray(d.match.entries)) ? d.match.entries : []);
      sourceHeld++;
      return;
    }
    applyUpgradeEval(pair, evalRules, null);
  });
  plan.forEach(function (pl) {
    const it = pl.it;
    const pairs = pl.drafts.map(function (d) { return d.pair; });
    let ev = cleanText(it.evidence, 200) || '기존 문서';
    if (noImages && /(?:\.(?:jpe?g|png|webp|heic|heif|bmp|gif)\b|사진|프레임)/i.test(ev)) ev = '기존 문서';
    const kept = pairs.length ? (PAIR_CAP ? pairs.slice(0, PAIR_CAP) : pairs.slice()) : [{ hazard: '', control: '' }];
    if (PAIR_CAP && pairs.length > PAIR_CAP) omittedPairs += pairs.length - PAIR_CAP;
    const rowObj = {
      work: pl.work,
      hazard: kept.length ? kept[0].hazard : '',
      control: kept.length ? kept[0].control : '',
      hazards: kept,
      evidence: ev,
      needCheck: !!it.needCheck
    };
    /* 평가 칸·출처(provenance)를 행 별칭에도 비춘다(일반 분석 응답과 같은 모양) */
    if (kept.length) {
      EVAL_FIELDS.forEach(function (k) { if (kept[0][k]) rowObj[k] = kept[0][k]; });
      Pair.EVAL_META_KEYS.forEach(function (k) { if (kept[0][k]) rowObj[k] = kept[0][k]; });
    }
    buckets[pl.pi].push(rowObj);
  });
  /* [2026-12-29 릴리 R6 P0] AI 출력에서 빠진 원본 항목을 pending/HOLD 행으로 복원·보존한다. */
  const entryFatalUnconfirmed = function (item) {
    if (!item) return false;
    if (cleanText(item.evalIssue, 40) === 'fatal_unconfirmed') return true;
    if (!Pair.FATAL_RE.test(cleanText(item.hazard, 800))) return false;
    return Pair.sourceUnconfirmedFields(item, evalRules).length > 0;
  };
  if (sourceMode && reverseMissing.length) {
    reverseMissing.forEach(function (e) {
      const src = e.item || {};
      const pair = {
        hazard: cleanText(src.hazard, detailed ? 800 : 300),
        control: cleanText(src.measure, detailed ? 16000 : 6000)
      };
      copyEvalFields(pair, src, evalRules);
      const fatal = entryFatalUnconfirmed(src);
      Pair.holdReverseOmitted(pair, evalRules, {
        fatal: fatal, issue: 'source_omitted',
        reason: 'AI 출력에서 원본 항목이 누락되어 보류로 복원 — 현장 확인 필요',
        omittedSourceId: e.sourceId || ''
      });
      if (e.sourceId) pair.sourceId = e.sourceId;
      hideCoverage(pair, [e]);
      const rowObj = {
        work: cleanText(src.taskName || src.task, detailed ? 600 : 300) || '원본 항목 복원',
        hazard: pair.hazard,
        control: pair.control,
        hazards: [pair],
        evidence: '기존 문서 · AI 출력 누락 복원(HOLD)',
        needCheck: true
      };
      EVAL_FIELDS.forEach(function (k) { if (pair[k]) rowObj[k] = pair[k]; });
      Pair.EVAL_META_KEYS.forEach(function (k) { if (pair[k]) rowObj[k] = pair[k]; });
      rowObj.__restored = true;
      buckets[e.pi >= 0 ? e.pi : 0].push(rowObj);
    });
  }
  /* 줄 수 상한은 폭주 방지용 안전판 — 13줄·1쪽에 맞추는 값이 아니다.
     복원된 누락 원본 행은 상한으로 잘라 버리지 않는다(누락이 다시 사라지면 안 됨). */
  let omittedRows = 0;
  out.upgraded.items = PHASES.map(function (p, i) {
    let rows = buckets[i];
    if (rows.length > ROW_CAP) {
      const head = rows.slice(0, ROW_CAP);
      const tail = rows.slice(ROW_CAP);
      const keepRestored = tail.filter(function (r) { return r && r.__restored; });
      omittedRows += tail.length - keepRestored.length;
      rows = head.concat(keepRestored);
    }
    rows.forEach(function (r) { if (r && r.__restored) delete r.__restored; });
    return { phase: p, rows: rows };
  });
  /* [2026-12-29 릴리 R7 P0] 행 상한 적용 뒤 최종 반환 행으로 역방향 커버리지를 다시 계산한다.
     상한으로 잘려 나간 행이 있으면 그 원본 항목도 '누락'이다 — 잘린 문서는 불완전(HOLD)이며
     남은 쌍도 자동 확정하지 않는다(문서 자동 확정·최종 출력 차단). */
  let finalMissing = reverseMissing;
  let finalRestored = 0;
  if (sourceMode) {
    const finalCovered = new Set();
    let restoredAlive = 0;
    out.upgraded.items.forEach(function (ph) {
      (ph.rows || []).forEach(function (r) {
        (r.hazards || []).forEach(function (h) {
          if (!h) return;
          if (h.sourceOmitted) { restoredAlive++; return; }   /* 복원 행은 AI 가 덮은 것이 아니다 — 누락으로 센다 */
          const ents = h.__srcEntries || [];
          ents.forEach(function (e) { finalCovered.add(e); });
        });
      });
    });
    finalMissing = sourceIndex.filter(function (e) { return !finalCovered.has(e); });
    finalRestored = restoredAlive;
    reverseIncomplete = finalMissing.length > 0 || sourceTruncated;
    reverseCoverage = {
      sourceTotal: sourceIndex.length,
      sourceItemsTotal: (opts && typeof opts.sourceItemsTotal === 'number' && isFinite(opts.sourceItemsTotal)) ? opts.sourceItemsTotal : sourceIndex.length,
      covered: sourceIndex.length - finalMissing.length,
      missing: finalMissing.length,
      restored: finalRestored,
      missingSourceIds: finalMissing.map(function (e) { return e.sourceId || ''; }).filter(Boolean).slice(0, 50),
      omittedByCap: omittedRows,
      incomplete: reverseIncomplete,
      truncated: sourceTruncated
    };
    if (reverseIncomplete) {
      out.upgraded.items.forEach(function (ph) {
        (ph.rows || []).forEach(function (r) {
          (r.hazards || []).forEach(function (h) {
            if (!h || h.sourceOmitted) return;                 /* 복원 행은 이미 HOLD */
            if (cleanText(h.scoreSource, 20) === 'pending') return; /* 이미 HOLD */
            const fatal = Pair.FATAL_RE.test(cleanText(h.hazard, 800)) || sourceHasUnconfirmedFatal;
            Pair.holdSourceUnmatched(h, evalRules, {
              fatal: fatal, issue: 'source_incomplete',
              reason: '원본 항목 누락이 있어 문서 자동 확정 보류 — 현장 확인 필요'
            });
            sourceHeld++;
          });
        });
      });
    }
  }
  if (!detailed) out.limitations.push('간단 버전 — 핵심만 다듬은 초안이며 현장 확인 전 안전을 확정하지 않습니다.');
  if (omittedRows) out.limitations.push((detailed ? '표시 안전 한도(단계당 ' + ROW_CAP + '행)를 넘어 ' : '표시 한도로 ') + omittedRows + '행 생략' + (detailed ? ' — 일부 행이 빠진 부분 결과입니다.' : '') + ' — 반환 행 기준으로 불완전(HOLD) 처리됩니다.');
  if (omittedPairs) out.limitations.push('위험쌍 한도로 ' + omittedPairs + '쌍 생략 — 상세 모드로 다시 분석하세요.');
  if (sourceHeld) out.limitations.push('원본 항목 대조 보류 ' + sourceHeld + '쌍 — 원본과 1:1 대조되지 않아 자동 확정하지 않음(현장 확인 필요).');
  if (sourceMode && finalRestored) out.limitations.push('원본 항목 누락 복원 ' + finalRestored + '쌍 — AI 출력에서 빠진 원본 항목을 보류(HOLD)로 복원했습니다. 원본 누락이 있는 문서는 자동 확정·최종 출력이 차단됩니다(현장 확인 필요).');
  if (sourceMode && reverseIncomplete && !finalRestored) out.limitations.push(sourceTruncated ? '원본 항목이 200개를 넘어 잘려 역방향 대조가 불완전합니다 — 자동 확정·최종 출력이 차단됩니다.' : '최종 반환 행에서 원본 항목 ' + finalMissing.length + '건이 빠져 역방향 대조가 불완전합니다 — 자동 확정·최종 출력이 차단됩니다.');
  if (reverseCoverage) out.reverseCoverage = reverseCoverage;
  if (tstat.trunc) out.limitations.push('긴 문장 잘림 — 일부 문장이 칸 길이 한도로 줄어들었습니다(' + tstat.trunc + '곳). 원문 확인이 필요합니다.');
  return out;
}

/* 항목 수 = 표에서 실제로 그려지는 줄(작업 내용 × 위험요소 쌍) */
function countItems(result) {
  return (result.upgraded.items || []).reduce(function (n, p) {
    return n + (p.rows || []).reduce(function (m, r) {
      return m + Math.max(1, (r.hazards || []).length);
    }, 0);
  }, 0);
}

function isUseful(result) {
  return countItems(result) > 0 || (result.upgraded.flowSteps || []).length > 0;
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

/* 시간 상한이 붙은 AbortController — 다른 쪽이 먼저 성공하면 stop() 으로 그 요청을 즉시 끊는다. */
function makeAbort(timeoutMs) {
  const ctl = new AbortController();
  const a = { ctl: ctl, done: false, timedOut: false };
  a.timer = setTimeout(function () { if (!a.done) { a.timedOut = true; ctl.abort(); } }, Math.max(1, timeoutMs | 0));
  a.finish = function () { if (!a.done) { a.done = true; clearTimeout(a.timer); } };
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

async function callGemini(model, parts, promptText, uploads, timeoutMs, systemText, maxTokens, opts) {
  const key = process.env.GEMINI_API_KEY;
  const own = !(opts && opts.abort);
  const ab = own ? makeAbort(timeoutMs) : opts.abort;
  const ctl = ab.ctl;
  const baseGen = { temperature: 0.2, topP: 0.9, maxOutputTokens: maxTokens || 6144 };
  let gen = Object.assign({}, baseGen, { responseMimeType: 'application/json', responseSchema: SCHEMA });
  if (!/-lite/.test(model)) gen.thinkingConfig = { thinkingLevel: 'low' };
  const send = async function (g) {
    const res = await fetch(ENDPOINT + '/' + model + ':generateContent', {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json','x-goog-api-key':key },
      signal: ctl.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemText }] },
        contents: [{ role: 'user', parts: parts }],
        generationConfig: g
      })
    });
    const text = await res.text();
    let j = {};
    try { j = JSON.parse(text); } catch (e) { j = {}; }
    return { res: res, j: j, rawText: text };
  };
  try {
    let r = await send(gen);
    /* 오류 인식형 400 정책: 응답이 명시적으로 거절한 옵션만 제거해 최대 2회(매번 payload 변경).
       일반 400·사유 미상 400 → 재시도 0. 두 옵션 모두 거절 시 thinking → schema 순. */
    const sentConfigs = new Set([JSON.stringify(gen)]);
    for (let retryN = 0; r.res.status === 400 && retryN < 2; retryN++) {
      const next = HTTP400.nextGenerationConfigOn400(gen, r.j, r.rawText);
      if (!next) break;
      const nextKey = JSON.stringify(next);
      if (sentConfigs.has(nextKey)) break;
      sentConfigs.add(nextKey);
      gen = next;
      r = await send(gen);
    }
    if (!r.res.ok) {
      const msg = (r.j && r.j.error && r.j.error.message) || '';
      return { ok: false, status: r.res.status, reason: 'provider_http_error' };
    }
    const cand = ((r.j.candidates || [])[0]) || {};
    const outParts = (cand.content && cand.content.parts) || [];
    const out = outParts.map(function (p) { return p.text || ''; }).join('').trim();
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

async function visionChat(opts) {
  const own = !(opts && opts.abort);
  const ab = own ? makeAbort(opts.timeoutMs) : opts.abort;
  const ctl = ab.ctl;
  const content = [{ type: 'text', text: String(opts.promptText || '') }];
  (opts.images || []).forEach(function (im) {
    content.push({ type: 'text', text: '[사진: ' + (im.label || im.name) + ']' });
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
    max_tokens: opts.maxTokens || 6144
  };
  const headers = Object.assign({
    'Content-Type': 'application/json',
    'User-Agent': CHAT_USER_AGENT,
    Authorization: 'Bearer ' + opts.key
  }, opts.headers || {});
  try {
    const res = await fetch(opts.endpoint, { method: 'POST', redirect: 'error', headers: headers, signal: ctl.signal, body: JSON.stringify(body) });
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

/* ---- 1순위 Gemini ∥ 2순위 Groq 헤지드 업그레이드 ----------------------------
   · Gemini 가 HEDGE_MS(2027-01-01 부터 상세 모드도 같은 9초) 안에 답하지 않으면 Groq(사진 3장)을 동시에 띄운다.
   · 먼저 쓸 만한 결과를 낸 쪽을 채택하고 다른 요청은 끊는다. 둘 다 실패하면 OpenRouter.
   반환: { provider, model, result, items, truncated, hedged } 또는 { reason, tries } */
async function hedgedUpgrade(ctx) {
  const started = ctx.started || Date.now();
  const phaseEnd = started + GEMINI_PHASE_MS;
  const tries = [];
  const allImages = ctx.images || [];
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

  function startGroq() {
    if (state.groqStarted || state.settled) return;
    state.groqStarted = true;
    const key = process.env.GROQ_API_KEY;
    if (!key) { tries.push('groq skipped:no_key'); state.groqDone = true; exhausted(); return; }
    const until = Math.min(started + GROQ_UNTIL_MS, started + BUDGET_MS);
    const left = Math.min(GROQ_CALL_MS, until - Date.now());
    if (left < 6000) { tries.push('groq skipped:budget'); state.groqDone = true; exhausted(); return; }
    groqAb = makeAbort(left);
    const model = SELECTED_GROQ_VISION_MODELS[0];
    if (!model) { tries.push('groq skipped:' + FMG.NO_APPROVED_MODEL); state.groqDone = true; exhausted(); return; }
    /* Groq 비전은 요청당 3장 상한 — 4장 이상이면 400 이므로 균등 간격 3장만 */
    const images = pickEven(allImages, Math.min(MAX_BACKUP_IMAGES, 3));
    visionChat({
      endpoint: GROQ_ENDPOINT, key: key, model: model,
      systemText: ctx.systemText + BACKUP_JSON_NOTE, promptText: ctx.promptText, images: images,
      headers: {}, timeoutMs: left, maxTokens: 7000, abort: groqAb
    }).then(function (r) {
      if (state.settled) return;
      if (r.ok) {
        const parsed = parseJsonLoose(r.text);
        const result = parsed ? normalize(parsed, ctx.detailLevel, allImages.length > 0, { evalRules: ctx.evalRules || null, sourceItems: ctx.sourceItems || null, sourceItemsTruncated: !!ctx.sourceItemsTruncated, sourceItemsTotal: (typeof ctx.sourceItemsTotal === 'number' ? ctx.sourceItemsTotal : undefined) }) : null;
        if (result && isUseful(result)) {
          settle('groq', { provider: 'groq', model: model, result: result, items: countItems(result), truncated: !!r.truncated, hedged: state.hedged });
          return;
        }
        tries.push('groq ' + model + ' unusable');
      } else {
        tries.push('groq ' + model + ' ' + (r.status || '') + ' ' + (r.reason || ''));
      }
      state.groqDone = true;
      exhausted();
    }, function (e) {
      tries.push('groq error ' + 'provider_transport_error');
      state.groqDone = true;
      exhausted();
    });
  }

  (async function () {
    const gemModels = Array.isArray(ctx.models) ? ctx.models : [];
    /* [FREE-MODEL-GUARD] 빈 선택 모델은 제공자 호출 0으로 명시 스킵 */
    if (!gemModels.length) tries.push('gemini skipped:' + FMG.NO_APPROVED_MODEL);
    for (let mi = 0; mi < gemModels.length; mi++) {
      if (state.settled) break;
      const model = gemModels[mi];
      let left = Math.min(GEMINI_CALL_MS, phaseEnd - Date.now());
      if (left < 8000) { tries.push('gemini skipped:budget'); break; }
      geminiAb = makeAbort(left);
      let r = await callGemini(model, ctx.parts, ctx.promptText, allImages, left, ctx.systemText, ctx.maxTokens, { abort: geminiAb });
      if (state.settled) break;
      if (!r.ok && (r.status === 429 || r.status === 503) && (phaseEnd - Date.now()) > 10000) {
        await sleep(700);
        if (state.settled) break;
        left = Math.min(GEMINI_CALL_MS, phaseEnd - Date.now());
        if (left > 6000) {
          geminiAb = makeAbort(left);
          r = await callGemini(model, ctx.parts, ctx.promptText, allImages, left, ctx.systemText, ctx.maxTokens, { abort: geminiAb });
          if (state.settled) break;
        }
      }
      if (r.ok) {
        const parsed = parseJsonLoose(r.text);
        const result = parsed ? normalize(parsed, ctx.detailLevel, allImages.length > 0, { evalRules: ctx.evalRules || null, sourceItems: ctx.sourceItems || null, sourceItemsTruncated: !!ctx.sourceItemsTruncated, sourceItemsTotal: (typeof ctx.sourceItemsTotal === 'number' ? ctx.sourceItemsTotal : undefined) }) : null;
        if (result && isUseful(result)) {
          settle('gemini', { provider: 'gemini', model: model, result: result, items: countItems(result), truncated: r.finish === 'MAX_TOKENS', hedged: state.hedged });
          return;
        }
        tries.push(model + ' unusable');
        continue;
      }
      tries.push(model + ' ' + (r.status || '') + ' ' + (r.reason || ''));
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

async function backupUpgrade(ctx) {
  const started = ctx.started || Date.now();
  const tries = [];
  const allImages = ctx.images || [];
  const chains = [
    /* Groq 비전 모델은 요청당 이미지 3장이 상한이다 — 4장 이상 보내면 400 이다. */
    { provider: 'groq', endpoint: GROQ_ENDPOINT, key: process.env.GROQ_API_KEY, models: SELECTED_GROQ_VISION_MODELS, headers: {}, maxTokens: 7000, untilMs: 78000, callMs: 24000, maxImages: Math.min(MAX_BACKUP_IMAGES, 3) },
    { provider: 'openrouter', endpoint: OPENROUTER_ENDPOINT, key: process.env.OPENROUTER_API_KEY, models: SELECTED_OPENROUTER_VISION_MODELS, headers: { 'HTTP-Referer': OPENROUTER_REFERER, 'X-Title': 'HSE-Hub' }, maxTokens: 8000, untilMs: 108000, callMs: 28000, maxImages: MAX_BACKUP_IMAGES }
  ];
  for (let ci = 0; ci < chains.length; ci++) {
    const chain = chains[ci];
    const only = Array.isArray(ctx.only) ? ctx.only : null;
    if (only && only.indexOf(chain.provider) < 0) continue;
    if (!chain.key) { tries.push(chain.provider + ' skipped:no_key'); continue; }
    /* [FREE-MODEL-GUARD] 빈 선택 모델은 제공자 호출 0으로 명시 스킵 */
    if (!chain.models || !chain.models.length) { tries.push(chain.provider + ' skipped:' + FMG.NO_APPROVED_MODEL); continue; }
    const chainDeadline = Math.min(started + chain.untilMs, started + BUDGET_MS);
    const images = pickEven(allImages, chain.maxImages);
    for (let mi = 0; mi < chain.models.length; mi++) {
      const model = chain.models[mi];
      const left = chainDeadline - Date.now();
      if (left < 6000) { tries.push(chain.provider + ' skipped:budget'); break; }
      const r = await visionChat({
        endpoint: chain.endpoint, key: chain.key, model: model,
        systemText: ctx.systemText + BACKUP_JSON_NOTE, promptText: ctx.promptText, images: images,
        headers: chain.headers,
        timeoutMs: Math.min(chain.callMs, left - 1500),
        maxTokens: chain.maxTokens
      });
      if (!r.ok) { tries.push(chain.provider + ' ' + model + ' ' + (r.status || '') + ' ' + (r.reason || '')); continue; }
      const parsed = parseJsonLoose(r.text);
      if (!parsed) { tries.push(chain.provider + ' ' + model + ' unparsable'); continue; }
      const result = normalize(parsed, ctx.detailLevel, allImages.length > 0, { evalRules: ctx.evalRules || null, sourceItems: ctx.sourceItems || null, sourceItemsTruncated: !!ctx.sourceItemsTruncated, sourceItemsTotal: (typeof ctx.sourceItemsTotal === 'number' ? ctx.sourceItemsTotal : undefined) });
      if (!isUseful(result)) { tries.push(chain.provider + ' ' + model + ' empty_result'); continue; }
      return { provider: chain.provider, model: model, result: result, items: countItems(result), truncated: !!r.truncated };
    }
  }
  return { reason: tries.join(' | ').slice(0, 300) };
}

/* 0순위: 사용자가 연결한 본인 AI 키(BYOK) */
async function upgradeWithUserKey(ctx) {
  const models = BYOK.modelsFor(ctx.userKey.provider, 'text');
  const tries = [];
  let lastKind = 'error';
  const isChat = ctx.userKey.provider !== 'gemini';
  const systemText = ctx.systemText + (isChat ? BACKUP_JSON_NOTE : '');
  for (let mi = 0; mi < models.length; mi++) {
    const model = models[mi];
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
      if (r.kind === 'auth') break;
      continue;
    }
    const parsed = parseJsonLoose(r.text);
    if (!parsed) { tries.push(model + ' unparsable'); continue; }
    const result = normalize(parsed, ctx.detailLevel, (ctx.images || []).length > 0, { evalRules: ctx.evalRules || null, sourceItems: ctx.sourceItems || null, sourceItemsTruncated: !!ctx.sourceItemsTruncated, sourceItemsTotal: (typeof ctx.sourceItemsTotal === 'number' ? ctx.sourceItemsTotal : undefined) });
    if (!isUseful(result)) { tries.push(model + ' empty_result'); continue; }
    return { ok: true, provider: ctx.userKey.provider, model: model, result: result, items: countItems(result), truncated: !!r.truncated };
  }
  return { ok: false, kind: lastKind, reason: tries.join(' | ').slice(0, 300) };
}

async function readBody(req) {
  const rb = await RL.readBody(req, 'jsa-upgrade');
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

function safeName(n, i) {
  const s = String(n || ('photo-' + (i + 1))).replace(/[\\/:*?"<>|\r\n]/g, '_').slice(-60);
  return s || ('photo-' + (i + 1));
}

/* [FREE-MODEL-GUARD] 공용(서버 키) 경로 무료 모델 허용목록 가드 — fail-closed.
   환경변수 override(JSA_MODEL·JSA_GROQ_MODEL·JSA_OPENROUTER_MODEL) 원값만 넘기고, 기본값은
   _free-model-guard.js 의 불변 정규 기본값(ROUTE_DEFAULTS)만 쓴다 — 공백만 override 는 미설정.
   승인 목록 밖 override 면 공용 경로 요청을 어떤 제공자도 호출하지 않고 free_model_not_allowed 로
   거부한다. BYOK 요청은 이 가드로 막지 않는다(기존 계약 보존). BYOK 실패 후 서버 폴백 시 다시 본다.
   빈 선택 모델은 hedgedUpgrade·backupUpgrade 가 각각 호출 0으로 명시 스킵한다. */
const FREE_CFG = FMG.resolveRouteModels('jsa-upgrade', {
  gemini: process.env.JSA_MODEL,
  groq: process.env.JSA_GROQ_MODEL,
  openrouter: process.env.JSA_OPENROUTER_MODEL
});
const FREE_MODEL_CONFIG_ERROR = FREE_CFG.errors;
const SELECTED_GEMINI_MODELS = FREE_CFG.models.gemini;
const SELECTED_GROQ_VISION_MODELS = FREE_CFG.models.groq;
const SELECTED_OPENROUTER_VISION_MODELS = FREE_CFG.models.openrouter;

module.exports = async function handler(req, res) {
  const responseGuard=RESPONSE.protect(res);
  /* 공통 보안 관문 — Origin/CORS(허용 목록만 반사, * 제거) → 메서드 → Content-Type */
  const g = G.enter(req, res, { route: 'jsa-upgrade', methods: ['POST'], methodMessage: 'POST 로 호출하세요.' });
  if (!g.ok) return;

  /* IP 기준 레이트리밋 + 전역 일일 상한(공통 가드) + 본문 크기 */
  const gate = RL.guard(req, res, 'jsa-upgrade');
  if (!gate.ok) return;
  if (!RL.guardBody(req, res, 'jsa-upgrade')) return;

  /* 서버 검증 Supabase JWT + 서버 판정 등급(정회원 이상) — 미인증·위조·만료 토큰 차단 */
  const a = await G.authorize(req, res, { route: 'jsa-upgrade', policy: 'required', roles: G.ALLOWED_ROLES });
  if (!a.ok) return;

  const started = Date.now();
  try {
    const body = await readBody(req);
    responseGuard.addKey(body && body.userKey && body.userKey.apiKey);
    /* 스키마·텍스트/이미지 상한 검증 — 실패하면 외부 AI 호출 0회 */
    const v = G.validate('jsa-upgrade', body);
    if (!v.ok) { res.status(v.status || 400).json({ ok: false, error: v.error, message: v.message }); return; }
    const askedLevel = String((body && body.detailLevel) || 'simple').trim().toLowerCase();
    const detailLevel = DETAIL_LEVELS.indexOf(askedLevel) >= 0 ? askedLevel : 'simple';
    /* Q34-03 — 업그레이드 경로도 공통 평가 기준(eval)을 받아 같은 기준으로 채우고 검증한다 */
    const evalRules = readEvalRules(body && body.eval);
    /* 릴리 R3 P0 — 원본 항목 provenance 대조용(sourceItems 는 서버 대조에만 쓰고 AI로 전송하지 않는다) */
    const sourceItems = sanitizeSourceItems(body && body.sourceItems);
    /* [2026-12-29 릴리 R5 P0] 원본 목록이 200개를 넘어 잘렸으면 대조 불가 → 전 쌍 HOLD(클라이언트 신고값) */
    const sourceItemsTruncated = !!(body && body.sourceItemsTruncated === true);
    const sourceItemsTotal = (body && typeof body.sourceItemsTotal === 'number' && isFinite(body.sourceItemsTotal) && body.sourceItemsTotal >= 0) ? body.sourceItemsTotal : sourceItems.length;
    const evalBlock = buildEvalBlock(evalRules);
    const systemText = buildSystem(detailLevel, evalBlock);
    const evalInfo = evalRules
      ? { kind: evalRules.kind, name: evalRules.name, example: evalRules.example, kosha: !!evalRules.kosha, formula: evalRules.formula, cutoff: evalRules.cutoff, residual: evalRules.residual }
      : null;
    const maxTokens = detailLevel === 'detailed' ? 8192 : 6144;

    let text = String((body && body.text) || '').replace(/\r/g, '').trim();

    /* 기존 JSA 문서를 사진·스캔 PDF로 올린 경우(docImages) — 글자가 없어도 통과 */
    const askedDocImages = Array.isArray(body && body.docImages) ? body.docImages : [];
    if (askedDocImages.length > MAX_DOC_IMAGES) {
      res.status(400).json({ ok: false, error: 'too_many_doc_images', message: '기존 문서 이미지는 최대 ' + MAX_DOC_IMAGES + '장까지 분석합니다.' });
      return;
    }
    const docImages = askedDocImages
      .filter(function (p) { return p && p.data && String(p.data).length <= MAX_IMAGE_B64; })
      .map(function (p, i) {
        const mime = String(p.mimeType || 'image/jpeg');
        return { label: '기존 JSA 문서 — ' + safeName(p.name, i), name: safeName(p.name, i), mimeType: mime, data: String(p.data || '') };
      })
      .filter(function (p) { return /^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(p.mimeType); });
    const docImageDropped = askedDocImages.length - docImages.length;

    if (text.length < MIN_TEXT && !docImages.length) {
      res.status(400).json({
        ok: false, error: 'missing_text',
        message: '기존 JSA 문서를 읽을 내용이 없습니다. 문서 파일·사진(JPG·PNG·스캔 PDF)을 ①에 올리거나 원문을 붙여넣어 주세요. (원문 40자 이상 또는 사진 1장)'
      });
      return;
    }
    const textTruncated = text.length > MAX_TEXT;
    if (textTruncated) text = text.slice(0, MAX_TEXT);

    const photos = Array.isArray(body && body.photos) ? body.photos : [];
    if (photos.length > MAX_PHOTOS) {
      res.status(400).json({ ok: false, error: 'too_many_photos', message: '현장 사진은 최대 ' + MAX_PHOTOS + '장까지 분석합니다.' });
      return;
    }
    const usable = photos.filter(function (p) { return p && p.data && String(p.data).length <= MAX_IMAGE_B64; })
      .map(function (p, i) {
        const mime = String(p.mimeType || 'image/jpeg');
        return { label: '현장 사진 — ' + safeName(p.name, i), name: safeName(p.name, i), mimeType: mime, data: String(p.data || '') };
      })
      .filter(function (p) { return /^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(p.mimeType); });

    const meta = (body && body.meta) || {};
    const promptText = buildPrompt(text, docImages.map(function (p) { return p.name; }), usable.map(function (p) { return p.name; }), meta, detailLevel);
    const parts = [{ text: promptText }];
    docImages.forEach(function (p) {
      parts.push({ text: '[기존 JSA 문서 이미지: ' + p.name + ']' });
      parts.push({ inlineData: { mimeType: p.mimeType === 'image/jpg' ? 'image/jpeg' : p.mimeType, data: p.data } });
    });
    usable.forEach(function (p) {
      parts.push({ text: '[현장 사진: ' + p.name + ']' });
      parts.push({ inlineData: { mimeType: p.mimeType === 'image/jpg' ? 'image/jpeg' : p.mimeType, data: p.data } });
    });

    /* AI 호출에 넘길 이미지 — 문서 이미지를 먼저, 현장 사진을 뒤에 */
    const allImages = docImages.concat(usable);

    /* SEC-06 개인정보 전송 가드 — 외부 AI·BYOK·모든 폴백·헤지드 호출 전, quota 예약 전에 최종 판정.
       · 문서 이미지(docImages)·현장 사진(photos)은 존재만으로 차단하지 않는다(2026-12-21 사진·영상 유지 결정).
         대신 전송 직전 확인(동의·가림 확인) imageConsent 가 없거나 개수가 다르면 P.inspect 가 422 로 거절한다.
       · 텍스트는 실제 전송 값(원문 text 최대 4만자·meta 4필드·파일명)만 정규화 후 2차 검출.
       · 클라이언트 redaction 플래그는 신뢰하지 않는다. */
    const pv = P.inspect('jsa-upgrade', body);
    if (!pv.ok) { P.reject(res, pv); return; }

    /* Issue #34 HSE-JSA-EXPLICIT-AI-ROUTE-01 — 명시적 경로 사전 검사(BYOS 대기·BYOK 키 없음) */
    const upRoute = BYOK.routeOf(body);
    if (upRoute === 'byos' || (upRoute === 'byok' && !BYOK.readUserKey(body))) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(upRoute === 'byos'
        ? { ok: false, error: 'byos_pending', message: '개인 구독 로그인(BYOS)은 공식 승인 전까지 사용할 수 없습니다.', failureCategory: 'byos_pending', fallbackOccurred: false }
        : { ok: false, error: 'user_key_missing', message: '개인 API 키(BYOK) 경로가 선택되었지만 유효한 저장 키가 없습니다. 키를 등록하거나 사이트 기본 무료 AI를 선택해 주세요.', failureCategory: 'byok_missing', fallbackOccurred: false, detail: 'provider_failed' });
      return;
    }

    /* [FREE-MODEL-GUARD] 공용(서버 키) 경로만 거부한다 — 명시적 BYOK 요청은 기존 계약대로 통과.
       quota 예약·제공자 호출 전에 판정해 승인 목록 밖 모델로는 dispatch 0건. */
    if (FREE_MODEL_CONFIG_ERROR && !BYOK.readUserKey(body)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(FMG.blockedPayload(FREE_MODEL_CONFIG_ERROR, 'JSA 문서 분석'));
      return;
    }
    const mediaUser=BYOK.readUserKey(body);
    const lim = await L.reserve({ sub: a.auth.sub, role: a.auth.role, route: 'jsa-upgrade' });
    if (!lim.ok) { L.sendUnavailable(res, lim); return; }
    if (lim.allowed === false) { L.sendDenied(res, lim); return; }

    const baseUsage = {
      textChars: text.length,
      textTruncated: textTruncated,
      docImages: docImages.length,
      docImagesDropped: docImageDropped > 0 ? docImageDropped : 0,
      photos: usable.length
    };

    /* ---------------- 0순위: 본인 AI 키(BYOK) ---------------- */
    const userKey = BYOK.readUserKey(body);
    let userKeyWarning = '';
    let userKeyFailKind = '';
    let userKeyFailCategory = '';
    if (userKey) {
      const u = await upgradeWithUserKey({
        deadline: started + BUDGET_MS,
        userKey: userKey,
        systemText: systemText,
        promptText: promptText,
        images: allImages,
        detailLevel: detailLevel,
        maxTokens: maxTokens,
        evalRules: evalRules,
        sourceItems: sourceItems,
        sourceItemsTruncated: sourceItemsTruncated,
        sourceItemsTotal: sourceItemsTotal
      });
      if (u && u.ok) {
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
          basis: allImages.length > 0 ? 'photo' : 'text',
          evaluation: evalInfo,
          coverage: covU,
          result: u.result,
          fallbackOccurred: false,
          resultSource: 'live_ai',
          usage: Object.assign({}, baseUsage, { items: u.items, flowSteps: u.result.upgraded.flowSteps.length, userKey: true })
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
          message: why + ' 사이트 기본 AI로 자동 전환은 꺼져 있습니다. 키를 다시 확인해 주세요.',
          userKeyWarning: why,
          failureCategory: userKeyFailCategory,
          fallbackOccurred: false,
          detail: 'provider_failed'
        });
        return;
      }
      userKeyWarning = why + ' 사이트 기본 AI로 자동 전환했습니다.';
    }

    /* [FREE-MODEL-GUARD] BYOK 실패 후 서버 폴백으로 넘어가는 경우 — 승인 밖 설정이면 호출 0 */
    if (FREE_MODEL_CONFIG_ERROR) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(Object.assign(FMG.blockedPayload(FREE_MODEL_CONFIG_ERROR, 'JSA 문서 분석'), {
        detailLevel: detailLevel,
        userKeyWarning: userKeyWarning || undefined,
        fallbackOccurred: !!userKeyFailCategory
      }));
      return;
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

    /* -------- 1순위 Gemini ∥ 2순위 Groq (헤지드) -------- */
    const primary = await hedgedUpgrade({
      started: started,
      models: SELECTED_GEMINI_MODELS,
      parts: parts,
      promptText: promptText,
      systemText: systemText,
      images: allImages,
      detailLevel: detailLevel,
      maxTokens: maxTokens,
      evalRules: evalRules,
      sourceItems: sourceItems,
      sourceItemsTruncated: sourceItemsTruncated,
      sourceItemsTotal: sourceItemsTotal
    });
    if (primary && primary.result) {
      const sent=primary.provider==='groq'?Math.min(allImages.length,Math.min(MAX_BACKUP_IMAGES,3)):allImages.length;
      if(sent<allImages.length){primary.result.mediaCoverage={requested:allImages.length,analyzed:sent,omitted:allImages.length-sent,partial:true};primary.result.limitations=Array.isArray(primary.result.limitations)?primary.result.limitations:[];primary.result.limitations.push('선택 이미지 '+allImages.length+'장 중 '+sent+'장만 공급자에게 전송 — '+(allImages.length-sent)+'장 생략, 부분 결과 · 누락 가능');}
      const covP = COV.attachCoverage(primary.result, { detailLevel: detailLevel, provider: primary.provider, model: primary.model, truncated: !!primary.truncated });
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        provider: primary.provider,
        model: primary.model,
        detailLevel: detailLevel,
        ms: Date.now() - started,
        truncated: !!primary.truncated,
        hedged: primary.hedged || undefined,
        basis: allImages.length > 0 ? 'photo' : 'text',
        evaluation: evalInfo,
        coverage: covP,
        result: primary.result,
        userKeyWarning: userKeyWarning || undefined,
        failureCategory: userKeyFailCategory || undefined,
        fallbackOccurred: !!userKeyFailCategory,
        resultSource: 'live_ai',
        usage: Object.assign({}, baseUsage, {
          items: primary.items,
          flowSteps: primary.result.upgraded.flowSteps.length,
          backup: primary.provider === 'gemini' ? undefined : true
        })
      });
      return;
    }
    if (primary && primary.reason) lastErr = primary.reason;

    /* -------- 3순위 OpenRouter (Groq 은 위 헤지드에서 이미 시도됨) -------- */
    const backup = await backupUpgrade({
      started: started,
      systemText: systemText,
      promptText: promptText,
      images: allImages,
      detailLevel: detailLevel,
      only: ['openrouter'],
      evalRules: evalRules,
      sourceItems: sourceItems,
      sourceItemsTruncated: sourceItemsTruncated,
      sourceItemsTotal: sourceItemsTotal
    });
    if (backup && backup.result) {
      const sent=Math.min(allImages.length,backup.provider==='groq'?Math.min(MAX_BACKUP_IMAGES,3):MAX_BACKUP_IMAGES);
      if(sent<allImages.length){backup.result.mediaCoverage={requested:allImages.length,analyzed:sent,omitted:allImages.length-sent,partial:true};backup.result.limitations=Array.isArray(backup.result.limitations)?backup.result.limitations:[];backup.result.limitations.push('선택 이미지 '+allImages.length+'장 중 '+sent+'장만 공급자에게 전송 — '+(allImages.length-sent)+'장 생략, 부분 결과 · 누락 가능');}
      const covB = COV.attachCoverage(backup.result, { detailLevel: detailLevel, provider: backup.provider, model: backup.model, truncated: !!backup.truncated });
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        provider: backup.provider,
        model: backup.model,
        detailLevel: detailLevel,
        ms: Date.now() - started,
        truncated: !!backup.truncated,
        basis: allImages.length > 0 ? 'photo' : 'text',
        evaluation: evalInfo,
        coverage: covB,
        result: backup.result,
        userKeyWarning: userKeyWarning || undefined,
        failureCategory: userKeyFailCategory || undefined,
        fallbackOccurred: !!userKeyFailCategory,
        resultSource: 'live_ai',
        usage: Object.assign({}, baseUsage, { items: backup.items, flowSteps: backup.result.upgraded.flowSteps.length, backup: true })
      });
      return;
    }
    if (backup && backup.reason) lastErr = (lastErr ? lastErr + ' | ' : '') + backup.reason;

    res.status(200).json({
      ok: false,
      error: 'ai_failed',
      detailLevel: detailLevel,
      message: 'AI가 지금 응답하지 않습니다. 잠시 뒤 다시 시도해 주세요.',
      userKeyWarning: userKeyWarning || undefined,
      failureCategory: userKeyFailCategory || 'provider_failed',
      serverFailureCategory: 'provider_failed',
      fallbackOccurred: !!userKeyFailCategory,
      detail: 'provider_failed'
    });
  } catch (e) {
    if (e && e.invalidJson) {
      res.status(400).json({ ok: false, error: 'invalid_json', message: '요청 본문이 올바른 JSON 이 아닙니다.' });
      return;
    }
    if (e && e.tooLarge) {
      res.status(413).json({ ok: false, error: 'payload_too_large', message: '요청 본문이 너무 큽니다. 문서·사진 수나 크기를 줄여 다시 시도해 주세요.' });
      return;
    }
    res.status(500).json({ ok: false, error: 'jsa_upgrade_failed', message: 'JSA 문서 분석 중 오류가 발생했습니다.' });
  }
};

module.exports._test = { normalize: normalize, parseJsonLoose: parseJsonLoose, applyEvalToPair: applyUpgradeEval, copyEvalFields: copyEvalFields, splitScaleValue: ES.splitScaleValue, reconcileSource: Pair.reconcileSource, sanitizeSourceItems: sanitizeSourceItems, findSourceEntry: findSourceEntry, findSourceMatch: findSourceMatch, buildSourceIndex: buildSourceIndex, holdSourceUnmatched: Pair.holdSourceUnmatched, callGemini: callGemini, isUseful: isUseful };
module.exports.config = { maxDuration: 120 };
