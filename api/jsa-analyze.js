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
const RL = require('./_ratelimit');
const G = require('./_guard');
const L = require('./_limit');
const P = require('./_privacy');

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
/* 무료 티어에서 실제 응답하는 모델부터. 429/503 이면 같은 모델 1회 재시도 → 다음 모델. */
const MODELS = process.env.JSA_MODEL
  ? [process.env.JSA_MODEL]
  : ['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];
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
   · 상세 모드(detailed)는 출력이 8192 토큰까지 길어 Gemini 가 9초를 넘기는 일이 잦다. 그때 Groq
     (프레임 3장)이 먼저 채택되면 정밀도가 떨어지므로 상세 모드만 1.8배(약 16초)를 기다린다.
   · Groq 무료 한도(요청당 이미지 3장·RPD)를 더 쓰는 대신 속도를 얻는 맞바꿈이다. */
const HEDGE_MS = Number(process.env.JSA_HEDGE_MS == null ? 9000 : process.env.JSA_HEDGE_MS);
const HEDGE_DETAILED_FACTOR = 1.8;   /* 상세 모드 헤지 대기 배율(9초 → 약 16초) */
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
const GROQ_VISION_MODELS = process.env.JSA_GROQ_MODEL
  ? [process.env.JSA_GROQ_MODEL]
  : ['qwen/qwen3.8-27b'];
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_VISION_MODELS = process.env.JSA_OPENROUTER_MODEL
  ? [process.env.JSA_OPENROUTER_MODEL]
  : ['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free'];
const OPENROUTER_REFERER = process.env.OPENROUTER_REFERER || 'https://hse-hub-mu.vercel.app';
const BACKUP_PHOTO_MAX = 3;
/* Groq·OpenRouter 는 기본 런타임 UA 가 Cloudflare 에 막히는 경우가 있어 브라우저 UA 를 쓴다 */
const CHAT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_PHOTOS = 5;
/* Phase 4 — 작업 영상은 브라우저가 뽑은 프레임을 사진 자리에 담아 보낸다(원본 영상 전송 없음).
   시간 순서를 읽어야 하므로 사진(5장)보다 조금 더 받는다. */
const MAX_VIDEO_FRAMES = 8;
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
    '[분량 — 간단 버전 · 핵심 요약 · A4 1장용]',
    '- flow: 실제 작업 순서 4~6단계. "1. …" 형태의 번호를 붙인다.',
    '- phases 의 각 단계 rows: 2~3행. 세 단계 합계 6~9행을 넘기지 않는다.',
    '- 각 칸은 현장에서 바로 읽히는 실무 문장 1개(60자 안팎)로 쓴다. 한 칸에 여러 줄을 늘어놓지 않는다.',
    '- 같은 내용을 반복하지 않고, 위험 요소와 안전 대책은 핵심만 남긴다.',
    '- 출력 전체가 12열 A4 1장에 들어가는 분량이어야 한다.',
    '- 행 수를 채우기 위해 근거 없는 항목을 만들지 않는다.'
  ].join('\n'),
  detailed: [
    '[분량 — 상세 버전 · 세부 Flow · 정밀 대책]',
    '- flow: 8~12단계. 공정·동작을 잘게 나눠 실제 순서대로 쓴다. "1. …" 형태의 번호를 붙인다.',
    '- phases 의 각 단계 rows: 4~8행. 한 행은 "작업 내용 하나"이고, 그 작업에 위험이 여럿이면',
    '  그 행의 hazards 배열에 [위험 요소 + 안전 대책] 쌍을 2~4개까지 넣는다.',
    '  같은 작업 내용을 여러 행으로 쪼개 반복하지 말고, 작업 하나에 위험을 쌍으로 나열한다.',
    '- row 수·쌍 수를 정해진 줄 수나 A4 한 쪽에 맞추려 줄이지 않는다. 근거가 서는 만큼 적고,',
    '  쪽이 2~3장으로 늘어나도 그대로 둔다(보통 세 단계 합계 12~26행 상당, 쌍 기준 20~40개).',
    '- task: 동작 단위로 구체적으로 쓴다(예: "방호덮개 고정 볼트 4개를 풀어 지정 장소에 보관"). 60자 안팎.',
    '- hazards[].hazard: 위험이 어떤 원인과 어떤 상황에서 발생하는지 구체적으로 쓴다. 발생 조건과 그 결과(끼임·절단·추락 등)를 함께 적는다. 90자 안팎.',
    '- hazards[].measure: 제거 → 대체 → 공학적 대책 → 관리적 대책 → 개인보호구 우선순위에 따라 점검 항목·수치·절차까지 단계적으로 쓴다. 가능한 범위에서 서로 다른 단계의 대책을 2개 이상 조합한다. 120자 안팎.',
    '- 위험 요소와 안전 대책은 같은 쌍 안에서 1:1로 대응해야 한다(다른 쌍의 대책을 섞지 않는다).',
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
const EVAL_KINDS = ['freq_sev', 'checklist', 'level3', 'fourm', 'custom'];
const EVAL_FIELDS = ['freq', 'sev', 'score', 'grade', 'residual', 'check', 'm4'];

function trimStr(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 120); }

/* 브라우저가 보낸 규칙을 필요한 부분만 얇게 정리한다(길이·형식 방어). */
function readEvalRules(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const kind = trimStr(raw.kind, 20).toLowerCase();
  if (EVAL_KINDS.indexOf(kind) < 0) return null;
  const scale = function (s) {
    if (!s || typeof s !== 'object') return null;
    const items = (Array.isArray(s.items) ? s.items : []).slice(0, 12).map(function (it) {
      if (!it) return null;
      const label = trimStr(it.label, 24);
      if (!label) return null;
      return { label: label, desc: trimStr(it.desc, 80), score: trimStr(it.score, 8) };
    }).filter(Boolean);
    return items.length ? { label: trimStr(s.label, 20) || '척도', items: items } : null;
  };
  const grades = (Array.isArray(raw.grades) ? raw.grades : []).slice(0, 10).map(function (g) {
    if (!g) return null;
    const label = trimStr(g.label, 20);
    if (!label) return null;
    return { label: label, min: trimStr(g.min, 8), max: trimStr(g.max, 8), action: trimStr(g.action, 160) };
  }).filter(Boolean);
  const out = {
    kind: kind,
    name: trimStr(raw.name, 40) || kind,
    example: !!raw.example,
    kosha: !!raw.kosha,
    freq: scale(raw.freq),
    sev: scale(raw.sev),
    check: scale(raw.check),
    formula: trimStr(raw.formula, 40),
    grades: grades,
    cutoff: trimStr(raw.cutoff, 200),
    residual: (raw.residual === true || raw.residual === false) ? raw.residual : null,
    columns: (Array.isArray(raw.columns) ? raw.columns : []).slice(0, 12)
      .map(function (c) { return trimStr(c && c.header != null ? c.header : c, 30); }).filter(Boolean)
  };
  /* 너무 큰 규칙은 프롬프트를 밀어낸다 — 정리한 뒤에도 길면 기법 이름만 쓴다 */
  if (JSON.stringify(out).length > 6000) return { kind: out.kind, name: out.name, example: out.example, kosha: out.kosha, formula: '', grades: [], cutoff: '', residual: null, columns: out.columns };
  return out;
}

function scaleLine(title, s) {
  if (!s || !s.items || !s.items.length) return '';
  const items = s.items.map(function (it) {
    const d = it.desc ? '(' + it.desc + ')' : '';
    return it.label + d;
  }).join(' / ');
  const lbl = s.label || '척도';
  const shown = (lbl === title || lbl.indexOf(title) >= 0 || title.indexOf(lbl) >= 0) ? lbl : title + '(' + lbl + ')';
  return '- ' + shown + ' 단계: ' + items;
}

function buildEvalBlock(rules) {
  if (!rules) return '';
  const lines = [];
  lines.push('[평가 기법 — 분석표의 위험요소마다 이 칸도 함께 채운다]');
  lines.push('- 기법: ' + rules.name +
    (rules.kosha ? '  ※ KOSHA 공식 기준(안내서: 안전보건공단 위험성평가 안내서 · 고용노동부고시 제2026-73호)' :
      rules.example ? '  ※ 사이트 기본 예시 기준(회사 문서에서 확인한 값이 아님)' : ''));
  const f = scaleLine('빈도', rules.freq);
  const v = scaleLine('강도', rules.sev);
  if (f) lines.push(f);
  if (v) lines.push(v);
  if (rules.check) {
    const cl = rules.check.label || '판정';
    lines.push('- ' + (cl === '판정' ? '판정' : '판정(' + cl + ')') + ' 단계: ' + rules.check.items.map(function (it) {
      return it.label + (it.desc ? '(' + it.desc + ')' : '');
    }).join(' / '));
  }
  if (rules.formula) lines.push('- 위험도 계산식: ' + rules.formula);
  if (rules.grades.length) {
    lines.push('- 등급 기준: ' + rules.grades.map(function (g) {
      const r = (g.min || g.max) ? (' [' + (g.min || '') + (g.max ? '~' + g.max : ' 이상') + ']') : '';
      return g.label + r + (g.action ? ' → ' + g.action : '');
    }).join(' / '));
  }
  if (rules.cutoff) lines.push('- ' + (rules.kind === 'checklist' ? '조치 기준' : '허용 기준') + ': ' + rules.cutoff);
  if (rules.kind === 'checklist' || rules.kind === 'level3') {
    lines.push('- 잔여위험 재평가: 이 기법에서는 쓰지 않는다 — residual 은 빈 문자열.');
  } else {
    lines.push('- 잔여위험 재평가: ' + (rules.residual === true ? '감소대책 후 남는 위험을 다시 평가해 적는다' : rules.residual === false ? '문서상 재평가 절차 없음 — residual 은 빈 문자열' : '문서에서 확인되지 않음 — residual 은 빈 문자열'));
  }
  lines.push('');
  lines.push('[각 hazards[] 항목에 함께 넣을 키 — 모두 문자열]');
  if (rules.kind === 'freq_sev' || rules.kind === 'custom') {
    const fEx = rules.freq && rules.freq.items.length ? rules.freq.items[rules.freq.items.length - 1].label : '3';
    const sEx = rules.sev && rules.sev.items.length ? rules.sev.items[rules.sev.items.length - 1].label : '4';
    lines.push('- freq: 위 빈도 단계의 표기 그대로(예: "' + fEx + '"). sev: 강도 단계 표기 그대로(예: "' + sEx + '").');
    lines.push('- score: 계산식으로 계산한 위험도 숫자(문자열). 예: ' + (rules.formula || '빈도×강도') + '.');
    lines.push('- grade: 위 등급 기준표에 있는 이름만 그대로. 기준에 없는 값이면 빈 문자열.');
    lines.push('- residual: 감소대책을 반영한 뒤 남는 위험도(재평가가 필요할 때만, 같은 계산식으로).');
  } else if (rules.kind === 'checklist') {
    if (rules.check && rules.check.items && rules.check.items.length) {
      lines.push('- check: 위 판정 단계 표기 중 하나만 그대로(' + rules.check.items.map(function (it) { return it.label; }).join(' · ') + '). 그 밖의 표기를 만들지 않는다.');
    } else {
      lines.push('- check: 위 단계 표기(예: 상·중·하 또는 O·X) 중 하나. 그 밖의 표기를 만들지 않는다.');
    }
    lines.push('- hazard: 질문형 세부 점검 항목으로 쓴다(예: "방호장치가 정상 작동하는가?").');
    lines.push('- measure: 판정이 「보완」일 때 개선대책을 적는다(「적정」이면 현재 조치 유지).');
    lines.push('- score·grade·residual 은 빈 문자열.');
  } else if (rules.kind === 'level3') {
    if (rules.grades.length) {
      lines.push('- grade: 위 등급(위험성 수준) 표기 중 하나만 그대로(' + rules.grades.map(function (g) { return g.label; }).join(' · ') + '). 그 밖의 표기를 만들지 않는다.');
    } else {
      lines.push('- grade: 위험성 수준 표기 중 하나만 그대로. 그 밖의 표기를 만들지 않는다.');
    }
    lines.push('- measure: 등급에 따른 감소대책을 적는다.');
    lines.push('- score·freq·sev·residual·check·m4 는 빈 문자열.');
  } else if (rules.kind === 'fourm') {
    lines.push('- m4: 인적 / 기계적 / 작업환경 / 관리적 중 하나(그 위험의 주된 원인 분류).');
    lines.push('- score·grade: 위 기준표의 값. residual: 재평가가 필요할 때만.');
    lines.push('- freq·sev·check 는 빈 문자열.');
  }
  lines.push('- 위 척도·기준에 없는 등급 이름이나 점수를 새로 만들지 않는다. 계산할 수 없으면 빈 문자열로 두고 needCheck 에 「평가 기준 확인 필요」를 적는다.');
  return lines.join('\n');
}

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
                  description: '이 작업 내용의 [위험 요소, 안전 대책] 쌍 — 간단 버전은 1개, 상세 버전은 1~4개',
                  items: {
                    type: 'object',
                    properties: {
                      hazard: { type: 'string', description: '위험 요소(발생 조건 + 결과)' },
                      measure: { type: 'string', description: '안전 대책(우선순위 반영, 위험 요소와 1:1)' },
                      /* 평가 기법을 고른 경우에만 채운다(기본 JSA 는 비운다) */
                      freq: { type: 'string', description: '빈도(가능성) — 고른 기법의 단계 표기' },
                      sev: { type: 'string', description: '강도(중대성) — 고른 기법의 단계 표기' },
                      score: { type: 'string', description: '위험도(계산식으로 계산한 숫자)' },
                      grade: { type: 'string', description: '위험도 등급 — 규칙의 등급 이름 그대로' },
                      residual: { type: 'string', description: '감소대책 후 잔여위험도' },
                      check: { type: 'string', description: '체크리스트 판정(규칙의 판정 표기 그대로 — 적정/보완, 상·중·하 등)' },
                      m4: { type: 'string', description: '4M 구분(인적·기계적·작업환경·관리적)' }
                    },
                    required: ['hazard', 'measure']
                  }
                },
                /* 예전 모양(단일 쌍)만 내는 모델도 받는다 — normalize 가 첫 쌍으로 읽는다 */
                hazard: { type: 'string', description: '위험 요소(단일 쌍일 때만)' },
                measure: { type: 'string', description: '안전 대책(단일 쌍일 때만)' },
                evidence: { type: 'string', description: '사진 파일명 또는 "입력정보 기반"' }
              },
              required: ['task', 'hazards', 'evidence']
            }
          }
        },
        required: ['phase', 'rows']
      }
    },
    observed: { type: 'array', items: { type: 'string' }, description: '사진에서 확인된 사실' },
    needCheck: { type: 'array', items: { type: 'string' }, description: '현장에서 추가 확인이 필요한 사항' },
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

function buildPrompt(meta, photoNames, video) {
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
  } else if (photoNames.length) {
    lines.push('<현장사진 목록>');
    photoNames.forEach(function (n) { lines.push('- ' + n); });
    lines.push('</현장사진 목록>');
    lines.push('사진은 위 순서대로 첨부했다. 각 사진 바로 앞의 "[사진 파일명: …]" 표시가 그 사진의 이름이다.');
  } else {
    lines.push('첨부된 사진이 없다. 이 경우 모든 행의 evidence 는 "입력정보 기반"으로 하고, 사진으로 확인했다고 쓰지 않는다.');
  }
  lines.push('');
  lines.push('위 작업정보' + (photoNames.length ? (video ? '와 작업영상 프레임' : '와 사진') : '') + '을 근거로 JSA 초안을 JSON 으로 만들어라.');
  lines.push('작업명이 비어 있으면 사진에서 확인되는 설비·작업으로 작업명을 정하고, 그 사실을 needCheck 에 "작업명 확인 필요"로 적는다.');
  return lines.join('\n');
}

function cleanText(s, max) {
  return String(s == null ? '' : s)
    .replace(/\r/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max || 400);
}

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

/* 모델이 스키마를 어겨도 화면이 깨지지 않도록 형태를 강제한다. */
function normalize(raw, detailLevel) {
  const detailed = detailLevel === 'detailed';
  const out = {
    summary: cleanText(raw && raw.summary, 1200),
    flow: [],
    phases: PHASES.map(function (p) { return { phase: p, rows: [] }; }),
    observed: [],
    needCheck: [],
    ppe: [],
    tools: []
  };
  const arr = function (v) { return Array.isArray(v) ? v : []; };
  out.flow = arr(raw && raw.flow).map(function (s) { return cleanText(s, 200); }).filter(Boolean).slice(0, detailed ? 12 : 8);
  out.observed = arr(raw && raw.observed).map(function (s) { return cleanText(s, 240); }).filter(Boolean).slice(0, 12);
  out.needCheck = arr(raw && raw.needCheck).map(function (s) { return cleanText(s, 240); }).filter(Boolean).slice(0, 12);
  out.ppe = arr(raw && raw.ppe).map(function (s) { return cleanText(s, 60); }).filter(Boolean).slice(0, 12);
  out.tools = arr(raw && raw.tools).map(function (s) { return cleanText(s, 60); }).filter(Boolean).slice(0, 12);

  arr(raw && raw.phases).forEach(function (ph) {
    let name = String((ph && ph.phase) || '');
    /* "작업전", "1.작업전", "1단계 작업전" 같은 표기를 표준 3단계로 모은다 */
    let idx = -1;
    if (/작업\s*전/.test(name) && !/종료/.test(name)) idx = 0;
    else if (/작업\s*시|작업\s*중/.test(name)) idx = 1;
    else if (/종료|작업\s*후/.test(name)) idx = 2;
    if (idx < 0) return;
    arr(ph && ph.rows).forEach(function (r) {
      const task = cleanText(r && r.task, detailed ? 400 : 300);
      /* 한 작업 내용의 [위험 요소, 안전 대책] 쌍 — 새 모양(hazards)과 예전 모양(hazard/measure) 모두 */
      const pairs = [];
      arr(r && r.hazards).forEach(function (h) {
        const hz = cleanText(h && (h.hazard || h.risk), detailed ? 500 : 300);
        const ms = cleanText(h && (h.measure || h.control), detailed ? 600 : 400);
        if (!hz && !ms) return;
        const pair = { hazard: hz, measure: ms };
        /* 평가 기법(빈도×강도·4M·체크리스트)을 고른 경우의 칸 — 값이 있을 때만 담는다 */
        EVAL_FIELDS.forEach(function (k) {
          const v = cleanText(h && h[k], k === 'residual' ? 200 : 24);
          if (v) pair[k] = v;
        });
        pairs.push(pair);
      });
      if (!pairs.length) {
        const hz = cleanText(r && r.hazard, detailed ? 500 : 300);
        const ms = cleanText(r && r.measure, detailed ? 600 : 400);
        if (hz || ms) pairs.push({ hazard: hz, measure: ms });
      }
      if (!task && !pairs.length) return;
      const row = {
        task: task,
        /* 예전 필드(첫 쌍) + 쌍 배열 — 화면·저장·PDF 가 둘 다 읽는다 */
        hazard: pairs.length ? pairs[0].hazard : '',
        measure: pairs.length ? pairs[0].measure : '',
        hazards: pairs.length ? pairs.slice(0, detailed ? 4 : 1) : [{ hazard: '', measure: '' }],
        evidence: cleanText(r && r.evidence, 160) || '입력정보 기반'
      };
      /* 평가 칸은 쌍(hazards[])에만 두고, 첫 쌍 값을 행에도 비춰 둔다(저장·양식 채우기 호환) */
      if (pairs.length) {
        EVAL_FIELDS.forEach(function (k) { if (pairs[0][k]) row[k] = pairs[0][k]; });
      }
      out.phases[idx].rows.push(row);
    });
  });
  /* 줄 수 상한은 「모델이 폭주하지 않게」 두는 안전판일 뿐 — 13줄·1쪽에 맞추는 값이 아니다 */
  out.phases.forEach(function (p) { p.rows = p.rows.slice(0, detailed ? 16 : 4); });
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
  const gen = Object.assign({}, baseGen);
  if (useSchema) {
    gen.responseMimeType = 'application/json';
    gen.responseSchema = schema;
  }
  if (!/-lite/.test(model)) gen.thinkingConfig = { thinkingLevel: 'low' };
  const send = async function (g) {
    const res = await fetch(ENDPOINT + '/' + model + ':generateContent?key=' + key, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
    return { res: res, j: j };
  };
  try {
    let r = await send(gen);
    /* thinkingConfig / responseSchema 를 거절하는 모델이면 설정을 빼고 한 번 더 */
    if (r.res.status === 400 && (gen.thinkingConfig || gen.responseSchema)) {
      const retry = Object.assign({}, baseGen);
      if (useSchema) { retry.responseMimeType = 'application/json'; retry.responseSchema = schema; }
      r = await send(retry);
      if (r.res.status === 400) r = await send(baseGen);
    }
    if (!r.res.ok) {
      const msg = (r.j && r.j.error && r.j.error.message) || '';
      return { ok: false, status: r.res.status, reason: String(msg).slice(0, 160) };
    }
    const cand = ((r.j.candidates || [])[0]) || {};
    const partsOut = (cand.content && cand.content.parts) || [];
    const out = partsOut.map(function (p) { return p.text || ''; }).join('').trim();
    if (!out) {
      const why = (r.j.promptFeedback && r.j.promptFeedback.blockReason) || cand.finishReason || 'empty';
      return { ok: false, status: 200, reason: String(why) };
    }
    return { ok: true, text: out, finish: cand.finishReason || '' };
  } catch (e) {
    return { ok: false, status: 0, reason: ctl.signal.aborted ? 'timeout' : String((e && e.message) || e).slice(0, 120) };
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
    const res = await fetch(opts.endpoint, {
      method: 'POST', headers: headers, signal: ctl.signal, body: JSON.stringify(body)
    });
    const text = await res.text();
    let j = {};
    try { j = JSON.parse(text); } catch (e) { j = {}; }
    if (!res.ok) {
      const err = (j && j.error) || {};
      const msg = typeof err === 'string' ? err : (err.message || err.code || '');
      return { ok: false, status: res.status, reason: String(msg || text.slice(0, 120)).slice(0, 160) };
    }
    const ch = ((j && j.choices) || [])[0] || {};
    const out = String((ch.message && ch.message.content) || '').trim();
    if (!out) return { ok: false, status: 200, reason: String(ch.finish_reason || 'empty') };
    return { ok: true, text: out, truncated: ch.finish_reason === 'length' };
  } catch (e) {
    return { ok: false, status: 0, reason: ctl.signal.aborted ? 'timeout' : String((e && e.message) || e).slice(0, 120) };
  } finally {
    if (own) ab.finish();
  }
}

/* 백업 모델용 JSON 스키마 지시 — OpenAI 호환 모델은 responseSchema 를 모르므로 글로 준다 */
const BACKUP_JSON_NOTE = [
  '',
  '[출력 형식 — 아래 키를 모두 가진 JSON 객체 하나만 출력하고, 코드블록·설명 문장을 붙이지 않는다]',
  '{"summary":"작업개요 2~4문장","flow":["1. ...","2. ..."],',
  ' "phases":[{"phase":"1. 작업전","rows":[{"task":"","hazards":[{"hazard":"","measure":""}],"evidence":""}]},',
  '           {"phase":"2. 작업시","rows":[...]},{"phase":"3. 작업종료 후","rows":[...]}],',
  ' "observed":["사진에서 확인된 사실"],"needCheck":["추가 확인 필요 사항"],"ppe":["보호구"],"tools":["공구"]}',
  'summary·observed·needCheck 는 비우지 말고 채운다. 각 hazards 항목의 measure 도 비우지 않는다.',
  '한 작업 내용에 위험이 여럿이면 하나의 row 안 hazards 배열에 쌍을 여러 개 넣는다(작업 내용을 반복해 행을 늘리지 않는다).'
].join('\n');

/* 응답 문자열 → 채택 가능한 JSA 인지 확인한다(파싱·정규화·행 수). */
function usableResult(r, detailLevel) {
  if (!r || !r.ok) return null;
  const parsed = parseJsonLoose(r.text);
  if (!parsed) return null;
  const result = normalize(parsed, detailLevel);
  const rows = countRows(result);
  if (!rows && !result.flow.length) return null;
  return { result: result, rows: rows };
}

/* ---- 1순위 Gemini ∥ 2순위 Groq 헤지드 분석 ------------------------------------
   · Gemini 첫 호출을 띄우고 HEDGE_MS(상세 모드는 1.8배) 안에 답이 없으면 Groq(프레임 3장)을 동시에 띄운다.
   · 둘 중 먼저 '쓸 만한' 결과를 낸 쪽을 채택하고, 다른 쪽 요청은 AbortController 로 끊는다.
   · Gemini 가 먼저 실패(429·503·키 오류)하면 기다리지 않고 곧바로 Groq 을 띄운다.
   · 둘 다 실패하면 { reason } 으로 끝나 호출한 쪽이 OpenRouter 로 이어 간다.
   반환: { provider, model, result, rows, truncated, hedged } 또는 { reason, tries } */
async function hedgedPrimary(ctx) {
  const started = ctx.started || Date.now();
  const phaseEnd = started + GEMINI_PHASE_MS;
  const tries = [];
  const images = pickEven(ctx.images || [], BACKUP_PHOTO_MAX);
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

  /* 2순위 Groq — 헤지 타이머 또는 Gemini 실패 시 한 번만 띄운다 */
  function startGroq() {
    if (state.groqStarted || state.settled) return;
    state.groqStarted = true;
    const key = process.env.GROQ_API_KEY;
    if (!key) { tries.push('groq skipped:no_key'); state.groqDone = true; exhausted(); return; }
    const until = Math.min(started + GROQ_UNTIL_MS, started + BUDGET_MS);
    const left = Math.min(GROQ_CALL_MS, until - Date.now());
    if (left < 6000) { tries.push('groq skipped:budget'); state.groqDone = true; exhausted(); return; }
    groqAb = makeAbort(left);
    const model = GROQ_VISION_MODELS[0];
    visionChat({
      endpoint: GROQ_ENDPOINT, key: key, model: model,
      systemText: ctx.systemText + BACKUP_JSON_NOTE, promptText: ctx.promptText, images: images,
      headers: {}, timeoutMs: left, maxTokens: Math.min(ctx.maxTokens || 4096, 8192), abort: groqAb
    }).then(function (r) {
      if (state.settled) return;
      const u = usableResult(r, ctx.detailLevel);
      if (u) {
        settle('groq', { provider: 'groq', model: model, result: u.result, rows: u.rows, truncated: !!r.truncated, hedged: state.hedged });
        return;
      }
      tries.push('groq ' + model + ' ' + (r.status || '') + ' ' + (r.reason || '') + (r.ok ? ' unusable' : ''));
      state.groqDone = true;
      exhausted();
    }, function (e) {
      tries.push('groq error ' + String((e && e.message) || e).slice(0, 80));
      state.groqDone = true;
      exhausted();
    });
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
      let r = await callModel(model, ctx.parts, left, true, Object.assign({}, ctx.callOpts, { abort: geminiAb }));
      if (state.settled) break;
      if (!r.ok && (r.status === 429 || r.status === 503) && (phaseEnd - Date.now()) > 10000) {
        await sleep(700);
        if (state.settled) break;
        left = Math.min(GEMINI_CALL_MS, phaseEnd - Date.now());
        if (left > 6000) {
          geminiAb = makeAbort(left);
          r = await callModel(model, ctx.parts, left, true, Object.assign({}, ctx.callOpts, { abort: geminiAb }));
          if (state.settled) break;
        }
      }
      if (r.ok) {
        const u = usableResult(r, ctx.detailLevel);
        if (u) {
          settle('gemini', { provider: 'gemini', model: model, result: u.result, rows: u.rows, truncated: r.finish === 'MAX_TOKENS', hedged: state.hedged });
          return;
        }
        tries.push(model + ' unusable');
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
    for (const model of chain.models) {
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
      const u = usableResult(r, ctx.detailLevel);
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
  const systemText = ctx.systemText + (isChat ? BACKUP_JSON_NOTE : '');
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
    const result = normalize(parsed, ctx.detailLevel);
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

/* mode:'split' 처리 — AI 3단 → 규칙 기반 순서. 언제나 200 + 목록을 돌려준다. */
async function handleSplit(res, body, started) {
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

  /* 0순위: 본인 AI 키(BYOK) — 텍스트만 보낸다 */
  const userKey = BYOK.readUserKey(body);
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
      if (!r.ok) { tries.push('user ' + model + ' ' + (r.status || '') + ' ' + (r.reason || '')); if (r.kind === 'auth') break; continue; }
      const parsed = parseJsonLoose(r.text);
      const norm = normalizeSplit(parsed);
      if (!norm.tasks.length) { tries.push('user ' + model + ' empty'); continue; }
      finish({ tasks: norm.tasks, note: norm.note, provider: 'user:' + userKey.provider, usedUserKey: true, model: model, splitBy: 'ai' });
      return;
    }
  }

  /* 1순위 Gemini (텍스트 전용) */
  if (process.env.GEMINI_API_KEY) {
    for (const model of MODELS) {
      const left = Math.min(GEMINI_CALL_MS, 45000 - (Date.now() - started));
      if (left < 6000) { tries.push('gemini skipped:budget'); break; }
      const r = await callModel(model, [{ text: promptText }], left, true, { system: SPLIT_SYSTEM, maxTokens: 3000, schema: SPLIT_SCHEMA });
      if (!r.ok) { tries.push('gemini ' + model + ' ' + (r.status || '') + ' ' + (r.reason || '')); continue; }
      const norm = normalizeSplit(parseJsonLoose(r.text));
      if (!norm.tasks.length) { tries.push('gemini ' + model + ' empty'); continue; }
      finish({ tasks: norm.tasks, note: norm.note, provider: 'gemini', model: model, splitBy: 'ai' });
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
    { provider: 'groq', endpoint: GROQ_ENDPOINT, key: process.env.GROQ_API_KEY, model: (process.env.JSA_GROQ_TEXT_MODEL || 'llama-3.3-70b-versatile'), headers: {}, untilMs: 60000, callMs: 24000 },
    { provider: 'openrouter', endpoint: OPENROUTER_ENDPOINT, key: process.env.OPENROUTER_API_KEY, model: 'meta-llama/llama-3.3-70b-instruct:free', headers: { 'HTTP-Referer': OPENROUTER_REFERER, 'X-Title': 'HSE-Hub' }, untilMs: 78000, callMs: 26000 }
  ];
  for (const chain of chains) {
    if (!chain.key) { tries.push(chain.provider + ' skipped:no_key'); continue; }
    const left = Math.min(chain.callMs, chain.untilMs - (Date.now() - started));
    if (left < 6000) { tries.push(chain.provider + ' skipped:budget'); continue; }
    const r = await visionChat({
      endpoint: chain.endpoint, key: chain.key, model: chain.model,
      systemText: SPLIT_SYSTEM + chatNote, promptText: promptText, images: [],
      headers: chain.headers, timeoutMs: left, maxTokens: 3000
    });
    if (!r.ok) { tries.push(chain.provider + ' ' + (r.status || '') + ' ' + (r.reason || '')); continue; }
    const norm = normalizeSplit(parseJsonLoose(r.text));
    if (!norm.tasks.length) { tries.push(chain.provider + ' empty'); continue; }
    finish({ tasks: norm.tasks, note: norm.note, provider: chain.provider, model: chain.model, splitBy: 'ai' });
    return;
  }

  /* 마지막: 규칙 기반 분리 — AI 없이도 목록을 돌려준다 */
  const rule = ruleSplit(src, meta);
  finish({
    tasks: rule.tasks, note: rule.note, splitBy: 'rule', provider: 'rule',
    aiTried: tries.join(' | ').slice(0, 240),
    message: rule.tasks.length
      ? 'AI 없이 문서의 번호·표 줄을 기준으로 나눴습니다. 화면에서 작업명을 확인·수정해 주세요.'
      : '문서에서 작업 목록을 찾지 못했습니다. 화면에서 직접 작업명을 적어 주세요.'
  });
}

module.exports = async function handler(req, res) {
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
  try {
    const body = await readBody(req);
    /* 스키마·텍스트/이미지 상한 검증 — 실패하면 외부 AI 호출 0회 */
    const v = G.validate('jsa-analyze', body);
    if (!v.ok) { res.status(v.status || 400).json({ ok: false, error: v.error, message: v.message }); return; }
    /* mode:'split' — 작업 목록 문서를 공정·작업별 카드로 나누기만 한다(사진·JSA 생성 없음).
       기존 분석 경로(detailLevel·photos)는 그대로 둔다 — 이 분기만 먼저 빠져나간다. */
    if (String((body && body.mode) || '').trim().toLowerCase() === 'split') {
      /* SEC-06 개인정보 전송 가드 — 외부 AI·BYOK·모든 폴백 호출 전, quota 예약 전에 최종 판정.
         문서 추출 원문(sourceText)과 화면 입력 meta 4개 필드만 검사한다. 차단 시 422(유형 코드만). */
      const pv = P.inspect('jsa-analyze', body);
      if (!pv.ok) { P.reject(res, pv); return; }
      /* SEC-05B 영속 AI 한도 — 외부 공급자 호출 전 예약·판정 */
      const lim = await L.reserve({ sub: a.auth.sub, role: a.auth.role, route: 'jsa-analyze' });
      if (!lim.ok) { L.sendUnavailable(res, lim); return; }
      if (lim.allowed === false) { L.sendDenied(res, lim); return; }
      await handleSplit(res, body, started);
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
    const usable = photos.filter(function (p) { return p && p.data; });
    if (!taskName && !usable.length) {
      res.status(400).json({
        ok: false, error: 'missing_input',
        message: '작업명을 입력하거나 현장 사진을 1장 이상 올려 주세요.'
      });
      return;
    }

    /* SEC-06 개인정보 전송 가드 — 외부 AI·BYOK·모든 폴백·헤지드 호출 전, quota 예약 전에 최종 판정.
       · 이미지(사진·영상 프레임)가 하나라도 있으면 서버가 가림을 검증할 수 없으므로 하드 차단(422).
       · 텍스트는 실제 전송 값 화이트리스트(meta 13필드·eval 규칙·파일명)만 정규화 후 2차 검출.
       · 클라이언트 redaction.applied/maskedCount 는 신뢰하지 않는다. */
    const pv = P.inspect('jsa-analyze', body);
    if (!pv.ok) { P.reject(res, pv); return; }

    /* SEC-05B 영속 AI 한도 — 검증된 로그인 사용자 UUID·서버 판정 등급으로 외부 AI 호출 전에 예약·판정.
       미설정·오타는 fail-closed, 저장소 실패·시간 초과·계약 위반은 503 fail-closed(공급자 호출 0).
       명시적 오프라인 테스트 전용 모드(offline-test-only)만 테스트 호환 통과. */
    const lim = await L.reserve({ sub: a.auth.sub, role: a.auth.role, route: 'jsa-analyze' });
    if (!lim.ok) { L.sendUnavailable(res, lim); return; }
    if (lim.allowed === false) { L.sendDenied(res, lim); return; }

    const parts = [{ text: buildPrompt(meta, usable.map(function (p, i) { return safeName(p.name, i); }), isVideo) }];
    const promptText = parts[0].text;
    usable.forEach(function (p, i) {
      const data = String(p.data || '');
      if (!data) return;
      if (data.length > MAX_IMAGE_B64) return;      /* 너무 큰 장은 건너뛴다(전체 실패 방지) */
      const mime = String(p.mimeType || 'image/jpeg');
      if (!/^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(mime)) return;
      parts.push({ text: '[사진 파일명: ' + safeName(p.name, i) + ']' });
      parts.push({ inlineData: { mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime, data: data } });
    });

    /* ---------------- 0순위: 본인 AI 키(BYOK) ---------------- */
    const userKey = BYOK.readUserKey(body);
    let userKeyWarning = '';
    if (userKey) {
      const u = await analyzeWithUserKey({
        started: started,
        /* 본인 키도 혼자 전체 예산을 쓰지 않게 상한을 둔다 — 실패하면 서버 체인이 남도록 */
        deadline: started + Math.min(BUDGET_MS, 60000),
        userKey: userKey,
        systemText: systemText,
        promptText: promptText,
        images: usable.map(function (p, i) { return { label: safeName(p.name, i), mimeType: String(p.mimeType || 'image/jpeg'), data: String(p.data || '') }; })
          .filter(function (im) { return im.data && im.data.length <= MAX_IMAGE_B64; }),
        detailLevel: detailLevel,
        maxTokens: maxTokens
      });
      if (u && u.ok) {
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
          evaluation: evalInfo,
          result: u.result,
          usage: { photos: usable.length, rows: u.rows, flowSteps: u.result.flow.length, userKey: true }
        });
        return;
      }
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
          detail: u.reason || '',
          fallback: blankSkeleton()
        });
        return;
      }
      userKeyWarning = why + ' 사이트 기본 AI로 자동 전환했습니다.';
    }

    if (!process.env.GEMINI_API_KEY && !process.env.GROQ_API_KEY && !process.env.OPENROUTER_API_KEY) {
      res.status(200).json({
        ok: false, error: 'no_key',
        message: '서버에 AI API 키(GEMINI_API_KEY·GROQ_API_KEY·OPENROUTER_API_KEY)가 하나도 설정되어 있지 않습니다. 관리자에게 문의해 주세요.'
      });
      return;
    }

    let lastErr = '';
    let upgraded = false;
    const geminiDeadline = started + GEMINI_PHASE_MS;
    const backupImages = usable.map(function (p, i) { return { name: safeName(p.name, i), mimeType: String(p.mimeType || 'image/jpeg'), data: String(p.data || '') }; })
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
      maxTokens: maxTokens
    });

    if (primary && primary.result) {
      let result = primary.result;
      let rowCount = primary.rows;
      /* 상세 버전인데 행이 너무 적으면 같은 Gemini 모델에 한 번만 보강 요구(시간이 남을 때만) */
      if (primary.provider === 'gemini' && detailed && !upgraded && rowCount < 8 && (geminiDeadline - Date.now()) > 20000) {
        upgraded = true;
        const moreParts = parts.concat([{ text: '분량이 상세 버전 기준에 모자란다. 각 단계 4~8행, 한 작업에 위험이 여럿이면 hazards 에 2~4쌍, 합계 12~26행 상당(쌍 기준 20~40개), flow 8~12단계로 근거가 서는 범위에서 다시 작성하라. 줄 수나 한 쪽에 맞추려 줄이지 말고, 같은 내용을 반복하지 말고 동작·원인·대책 절차를 더 나누어라.' }]);
        const left3 = Math.min(GEMINI_CALL_MS, geminiDeadline - Date.now());
        const r2 = await callModel(primary.model, moreParts, left3, true, { maxTokens: maxTokens, system: systemText });
        if (r2.ok) {
          const p2 = parseJsonLoose(r2.text);
          if (p2) {
            const n2 = normalize(p2, detailLevel);
            if (countRows(n2) > rowCount) { result = n2; rowCount = countRows(n2); }
          }
        }
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        provider: primary.provider,
        model: primary.model,
        detailLevel: detailLevel,
        ms: Date.now() - started,
        truncated: !!primary.truncated,
        hedged: primary.hedged || undefined,
        sourceType: isVideo ? 'video' : 'photo',
        evaluation: evalInfo,
        result: result,
        userKeyWarning: userKeyWarning || undefined,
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
      only: ['openrouter']
    });
    if (backup && backup.result) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        provider: backup.provider,
        model: backup.model,
        detailLevel: detailLevel,
        ms: Date.now() - started,
        truncated: !!backup.truncated,
        evaluation: evalInfo,
        result: backup.result,
        userKeyWarning: userKeyWarning || undefined,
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
      detail: lastErr.slice(0, 200),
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
    res.status(500).json({ ok: false, error: 'jsa_failed', message: String((e && e.message) || e) });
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
