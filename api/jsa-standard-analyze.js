'use strict';
/* ============================================================================
   API — POST /api/jsa-standard-analyze
   회사 위험성평가 표준·지침 문서 → 「평가 규칙」 JSON 추출

   무엇을 하나
     사용자가 올린 위험성평가 표준/지침 문서에서 **평가 기법과 점수 규칙만** 뽑는다.
       · 기법명 (JSA / 빈도×강도 / 3×3·5×4 / 체크리스트(상·중·하) / 4M …)
       · 빈도(가능성) 척도·점수, 강도(중대성) 척도·점수
       · 위험도 계산식, 등급·허용 기준 컷오프
       · 감소대책 수립 후 잔여위험 재평가 여부
       · 문서에 나온 표의 열 이름(양식 틀)
     원본 파일은 브라우저가 글자만 읽어 텍스트로 보낸다(스캔 PDF는 페이지 이미지).
     서버는 원본을 저장하지 않는다.

   원칙 (사용자 지시: 확인된 것만, 없는 것은 만들지 않는다)
     · 문서에 적혀 있지 않은 척도·점수·기준은 **절대 만들지 않는다**. 그 항목은
       missing[] 에 이름만 남기고 null 로 둔다. 화면은 그 빈칸을 사용자가 직접 채운다.
     · 회사명·사업장명·사람 이름·연락처는 출력하지 않는다(비식별 규칙만 저장).

   무료 AI 3단 백업 체인: 본인 키(BYOK) → Gemini → Groq → OpenRouter
     · 셋 다 실패하면 ok:false + 안내 문구 + 문서에서 뽑은 단서(headings)만 돌려준다.
       화면은 「규칙 직접 입력」으로 이어진다(빈 화면으로 멈추지 않는다).
   ========================================================================== */

const BYOK = require('./_byok');
const RESPONSE = require('./_safe-ai-response');
const RL = require('./_ratelimit');
const G = require('./_guard');
const L = require('./_limit');
const P = require('./_privacy');
const FMG = require('./_free-model-guard');

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const MODELS = process.env.JSA_STD_MODEL
  ? [process.env.JSA_STD_MODEL]
  : ['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];
const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
/* 기존 분석(split)과 같은 텍스트 모델 계열을 쓴다(무료 티어 텍스트 한도) */
const GROQ_MODEL = process.env.JSA_STD_GROQ_MODEL || 'llama-3.3-70b-versatile';
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_MODEL = process.env.JSA_STD_OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';
const OPENROUTER_REFERER = process.env.OPENROUTER_REFERER || 'https://hse-hub-mu.vercel.app';
const CHAT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MAX_TEXT = 30000;          /* 문서 본문(문자) — 무료 티어 토큰 한도 안 */
const MAX_IMAGES = 2;            /* 스캔 PDF 앞쪽 페이지만 */
const MAX_IMAGE_B64 = 1200000;
const BUDGET_MS = Math.max(25000, Number(process.env.JSA_STD_BUDGET_MS || 85000));
const CALL_MS = Math.max(8000, Number(process.env.JSA_STD_CALL_MS || 26000));

const SYSTEM = [
  '너는 한국 사업장의 위험성평가 지침·표준 문서를 읽고, 그 문서가 정한 「평가 기법과 점수 규칙」만 뽑아 구조화하는 도구다.',
  '',
  '[절대 규칙]',
  '1. 문서에 적힌 내용만 옮긴다. 문서에 없는 척도·점수·계산식·등급 기준을 새로 만들지 않는다.',
  '2. 확인하지 못한 항목은 null 로 두고 missing 배열에 그 항목 이름을 적는다. 추측해서 채우지 않는다.',
  '3. 빈도·강도 척도는 문서의 표·문장에 나온 값 그대로 옮긴다(예: 1~4단계, 상·중·하). 점수 범위를 임의로 늘리거나 줄이지 않는다.',
  '4. 계산식은 문서에 적힌 식만 쓴다(예: "빈도 × 강도"). 문서에 없으면 formula 를 null 로 둔다.',
  '5. 등급·허용 기준은 문서의 문장을 그대로 인용한다(예: "8점 이상은 개선이 필요하다"). 요약해 숫자를 바꾸지 않는다.',
  '6. 잔여위험 재평가 여부는 문서에 그 절차가 있을 때만 true, 없을 때만 false, 알 수 없으면 null.',
  '7. columns 는 문서에 실제로 나온 평가표의 열 이름을 위에서 아래 순서대로 적는다(예: 구분, 작업내용, 위험요인, 빈도, 강도, 위험도, 등급, 감소대책, 잔여위험).',
  '8. 회사명·사업장명·부서명·사람 이름·전화번호·이메일은 결과에 쓰지 않는다. 기법·규칙만 남긴다.',
  '9. 문서에 근거 위치가 있으면 source 에 적는다(예: "3.2 평가기법", "표 2"). 없으면 null.',
  '10. 한국어로 쓰고, 출력은 지정된 JSON 객체 하나만. 설명문·마크다운·코드블록을 붙이지 않는다.'
].join('\n');

const SCHEMA = {
  type: 'object',
  properties: {
    technique: {
      type: 'object',
      properties: {
        key: { type: 'string', enum: ['jsa', 'freq_sev', 'checklist', 'level3', 'fourm', 'custom'] },
        name: { type: 'string', description: '문서에 적힌 기법 이름 그대로(예: 빈도×강도, 4M, 체크리스트)' },
        source: { type: 'string', description: '근거 위치(절·표 번호). 없으면 빈 문자열' }
      },
      required: ['key', 'name']
    },
    freq: {
      type: 'object',
      description: '빈도(가능성) 척도 — 문서에 없으면 이 키를 넣지 않는다',
      properties: {
        label: { type: 'string', description: '문서가 부르는 이름(예: 빈도, 가능성)' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', description: '단계 표기(예: 1, 상, A)' },
              desc: { type: 'string', description: '문서의 단계 설명' },
              score: { type: 'string', description: '점수(문서에 있으면)' }
            },
            required: ['label']
          }
        },
        source: { type: 'string' }
      },
      required: ['label', 'items']
    },
    sev: {
      type: 'object',
      description: '강도(중대성) 척도 — 문서에 없으면 이 키를 넣지 않는다',
      properties: {
        label: { type: 'string' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              desc: { type: 'string' },
              score: { type: 'string' }
            },
            required: ['label']
          }
        },
        source: { type: 'string' }
      },
      required: ['label', 'items']
    },
    check: {
      type: 'object',
      description: '체크리스트 판정 척도(예: 적정/보완, O/X) — 문서에 없으면 이 키를 넣지 않는다',
      properties: {
        label: { type: 'string' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              desc: { type: 'string' },
              score: { type: 'string' }
            },
            required: ['label']
          }
        },
        source: { type: 'string' }
      },
      required: ['label', 'items']
    },
    formula: { type: 'string', description: '문서에 적힌 계산식(없으면 빈 문자열)' },
    grades: {
      type: 'array',
      description: '위험도 등급·허용 기준 — 문서 순서대로',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: '등급 이름(예: 허용, 주의, 즉시 개선)' },
          min: { type: 'string', description: '하한(문서에 있으면)' },
          max: { type: 'string', description: '상한(문서에 있으면)' },
          action: { type: 'string', description: '문서가 정한 조치 문장 그대로' },
          source: { type: 'string' }
        },
        required: ['label']
      }
    },
    cutoff: { type: 'string', description: '문서의 허용 기준 문장 그대로(없으면 빈 문자열)' },
    residual: { type: 'string', enum: ['yes', 'no', 'unknown'], description: '감소대책 후 잔여위험 재평가 여부' },
    columns: { type: 'array', items: { type: 'string' }, description: '문서 평가표의 열 이름(순서대로)' },
    notes: { type: 'array', items: { type: 'string' }, description: '규칙을 쓸 때 알아야 할 주의(문서 근거가 있는 것만)' },
    missing: { type: 'array', items: { type: 'string' }, description: '문서에서 확인하지 못한 항목 이름' }
  },
  required: ['technique', 'formula', 'grades', 'columns', 'missing']
};

function buildPrompt(text, hasImages) {
  const lines = [];
  lines.push('<문서 본문>');
  lines.push(text);
  lines.push('</문서 본문>');
  lines.push('');
  if (hasImages) {
    lines.push('첨부한 이미지는 위 문서의 앞쪽 페이지를 그린 것이다(스캔 문서). 글자와 표를 함께 읽어라.');
    lines.push('');
  }
  lines.push('위 문서에서 위험성평가 기법과 점수 규칙만 뽑아 JSON 으로 만들어라.');
  lines.push('- 문서에 없는 값은 만들지 말고 null(또는 빈 문자열)로 두고 missing 에 적는다.');
  lines.push('- 기법 이름은 문서 표기 그대로 쓴다. 문서가 여러 기법을 병기하면 본문에서 실제로 쓰는 기법 하나를 key·name 에 적고, 나머지는 notes 에 적는다.');
  lines.push('- 체크리스트의 판정 표기(적정/보완, O/X 등)가 문서에 있으면 check 에 그대로 적는다.');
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

/* 회사명·연락처로 보이는 값은 규칙에 남기지 않는다(비식별). 규칙 문장은 그대로 두고
   명백한 개인·회사 식별 표기만 지운다. */
function deidentify(s) {
  let t = String(s == null ? '' : s);
  t = t.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, ' ')
    .replace(/\b0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}\b/g, ' ')
    .replace(/㈜|\(주\)|주식회사/g, ' ')
    .replace(/\s{2,}/g, ' ');
  return t.trim();
}

function scale(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const items = (Array.isArray(raw.items) ? raw.items : []).map(function (it) {
    if (!it) return null;
    const label = cleanText(it.label, 24);
    if (!label) return null;
    return { label: label, desc: cleanText(it.desc, 160), score: cleanText(it.score, 12) };
  }).filter(Boolean).slice(0, 12);
  if (!items.length) return null;
  return { label: cleanText(raw.label, 30) || '척도', items: items, source: cleanText(raw.source, 120) };
}

const KEYS = ['jsa', 'freq_sev', 'checklist', 'level3', 'fourm', 'custom'];
const COLUMN_KEYS = [
  [/구\s*분|단\s*계|공\s*정/, 'phase'],
  [/작\s*업\s*내\s*용|세부\s*작업|작업\s*명|공정\s*내용/, 'task'],
  [/빈\s*도|가\s*능\s*성|frequency|likelihood/i, 'freq'],
  [/강\s*도|중\s*대\s*성|severity|consequence/i, 'sev'],
  [/(^|\s)위\s*험\s*도|위험성\s*지수|risk\s*(score|level)|점\s*수/i, 'score'],
  [/등\s*급|수\s*준|평가\s*결과/, 'grade'],
  [/잔여\s*위험|재\s*평\s*가|개선\s*후/, 'residual'],
  [/체크|판정|적합|조치\s*필요/, 'check'],
  [/4M|인적|기계적|작업\s*환경|관리적/, 'm4'],
  [/위험\s*요인|유해\s*위험\s*요인|위험\s*요소|hazard/i, 'hazard'],
  [/감소\s*대책|개선\s*대책|안전\s*대책|대\s*책|measure|control/i, 'measure'],
  [/담\s*당|책\s*임|일\s*정|완료\s*일|비\s*고|기\s*한/, 'memo']
];
function headerKey(header) {
  const h = cleanText(header, 40);
  if (!h) return '';
  for (let i = 0; i < COLUMN_KEYS.length; i++) if (COLUMN_KEYS[i][0].test(h)) return COLUMN_KEYS[i][1];
  return '';
}

/* 모델이 스키마를 어겨도 화면이 깨지지 않게 형태를 강제한다. */
function normalize(raw) {
  const r = (raw && typeof raw === 'object') ? raw : {};
  const t = (r.technique && typeof r.technique === 'object') ? r.technique : {};
  const askedKey = String(t.key || '').trim().toLowerCase();
  const technique = {
    key: KEYS.indexOf(askedKey) >= 0 ? askedKey : 'custom',
    name: deidentify(cleanText(t.name, 40)) || '문서 기준 기법',
    source: deidentify(cleanText(t.source, 120))
  };
  const grades = (Array.isArray(r.grades) ? r.grades : []).map(function (g) {
    if (!g) return null;
    const label = deidentify(cleanText(g.label, 24));
    if (!label) return null;
    return {
      label: label,
      min: cleanText(g.min, 8),
      max: cleanText(g.max, 8),
      action: deidentify(cleanText(g.action, 200)),
      source: deidentify(cleanText(g.source, 120))
    };
  }).filter(Boolean).slice(0, 10);

  const columns = (Array.isArray(r.columns) ? r.columns : [])
    .map(function (c) { return deidentify(cleanText(typeof c === 'string' ? c : (c && c.header), 40)); })
    .filter(Boolean).slice(0, 16);

  const residualRaw = String(r.residual || '').trim().toLowerCase();
  const residual = residualRaw === 'yes' ? true : residualRaw === 'no' ? false : null;

  return {
    technique: technique,
    freq: scale(r.freq),
    sev: scale(r.sev),
    check: scale(r.check),
    formula: deidentify(cleanText(r.formula, 80)),
    grades: grades,
    cutoff: deidentify(cleanText(r.cutoff, 240)),
    residual: residual,
    columns: columns,
    columnKeys: columns.map(function (h) { return { header: h, key: headerKey(h) }; }),
    notes: (Array.isArray(r.notes) ? r.notes : []).map(function (s) { return deidentify(cleanText(s, 200)); }).filter(Boolean).slice(0, 10),
    missing: (Array.isArray(r.missing) ? r.missing : []).map(function (s) { return cleanText(s, 60); }).filter(Boolean).slice(0, 12)
  };
}

/* AI 가 실패해도 화면이 빈 채로 남지 않도록, 문서에서 뽑은 단서(표·척도로 보이는 줄)만 돌려준다.
   이것은 문서 본문을 그대로 잘라 온 것이지, 해석·추정이 아니다. */
function headingsFrom(text) {
  const KEY = /(평가\s*기법|빈\s*도|강\s*도|가\s*능\s*성|중\s*대\s*성|위험\s*도|등\s*급|허용|잔여\s*위험|체크\s*리스트|4M|JSA|위험성\s*평가\s*표|매트릭스)/;
  const out = [];
  String(text || '').replace(/\r/g, '').split('\n').forEach(function (line) {
    const s = line.replace(/\t/g, ' | ').replace(/\s{2,}/g, ' ').trim();
    if (s.length < 4 || s.length > 120) return;
    if (!KEY.test(s)) return;
    if (out.indexOf(s) >= 0) return;
    if (out.length < 16) out.push(s);
  });
  return out;
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

async function callGemini(opts) {
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, opts.timeoutMs);
  const parts = [{ text: opts.prompt }];
  (opts.images || []).forEach(function (im) {
    if (im && im.data) parts.push({ inlineData: { mimeType: im.mimeType || 'image/jpeg', data: im.data } });
  });
  const body = {
    systemInstruction: { parts: [{ text: opts.system }] },
    contents: [{ role: 'user', parts: parts }],
    generationConfig: {
      temperature: 0.1, topP: 0.9, maxOutputTokens: 3000,
      responseMimeType: 'application/json', responseSchema: SCHEMA,
      thinkingConfig: { thinkingLevel: 'low' }
    }
  };
  try {
    const res = await fetch(ENDPOINT + '/' + opts.model + ':generateContent', {
      method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json','x-goog-api-key':opts.apiKey }, signal: ctl.signal, body: JSON.stringify(body)
    });
    const text = await res.text();
    let j = {};
    try { j = JSON.parse(text); } catch (e) { j = {}; }
    if (!res.ok) {
      const msg = (j && j.error && j.error.message) || '';
      return { ok: false, status: res.status, kind: BYOK.classify(res.status, msg), reason: 'provider_http_error' };
    }
    const cand = ((j.candidates || [])[0]) || {};
    const out = ((cand.content && cand.content.parts) || []).map(function (p) { return p.text || ''; }).join('').trim();
    if (!out) return { ok: false, status: 200, kind: 'error', reason: 'provider_empty' };
    if(RESPONSE.hasCredential(out,undefined))return {ok:false,status:200,kind:'error',reason:'provider_response_blocked'};
    return { ok: true, text: out };
  } catch (e) {
    const aborted = ctl.signal.aborted;
    return { ok: false, status: 0, kind: aborted ? 'timeout' : 'error', reason: 'provider_transport_error' };
  } finally {
    clearTimeout(timer);
  }
}

async function callChat(opts) {
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, opts.timeoutMs);
  const content = [{ type: 'text', text: opts.prompt }];
  (opts.images || []).forEach(function (im) {
    if (im && im.data) content.push({ type: 'image_url', image_url: { url: 'data:' + (im.mimeType || 'image/jpeg') + ';base64,' + im.data } });
  });
  const body = {
    model: opts.model,
    messages: [
      { role: 'system', content: opts.system },
      { role: 'user', content: content }
    ],
    temperature: 0.1, top_p: 0.9, max_tokens: 3000
  };
  const headers = Object.assign({
    'Content-Type': 'application/json',
    'User-Agent': CHAT_USER_AGENT,
    Authorization: 'Bearer ' + opts.apiKey
  }, opts.headers || {});
  try {
    const res = await fetch(opts.endpoint, { method: 'POST', redirect: 'error', headers: headers, signal: ctl.signal, body: JSON.stringify(body) });
    const text = await res.text();
    let j = {};
    try { j = JSON.parse(text); } catch (e) { j = {}; }
    if (!res.ok) {
      const err = (j && j.error) || {};
      const msg = typeof err === 'string' ? err : (err.message || err.code || '');
      return { ok: false, status: res.status, kind: BYOK.classify(res.status, msg), reason: 'provider_http_error' };
    }
    const ch = ((j && j.choices) || [])[0] || {};
    const out = String((ch.message && ch.message.content) || '').trim();
    if (!out) return { ok: false, status: 200, kind: 'error', reason: 'provider_empty' };
    if(RESPONSE.hasCredential(out,undefined))return {ok:false,status:200,kind:'error',reason:'provider_response_blocked'};
    return { ok: true, text: out };
  } catch (e) {
    const aborted = ctl.signal.aborted;
    return { ok: false, status: 0, kind: aborted ? 'timeout' : 'error', reason: 'provider_transport_error' };
  } finally {
    clearTimeout(timer);
  }
}

/* [FREE-MODEL-GUARD] 공용(서버 키) 경로 무료 모델 허용목록 가드 — fail-closed.
   환경변수 override(JSA_STD_MODEL·JSA_STD_GROQ_MODEL·JSA_STD_OPENROUTER_MODEL)가 승인된
   무료 모델이 아니면 공용 경로 요청을 어떤 제공자도 호출하지 않고 free_model_not_allowed 로
   거부한다. BYOK 요청은 이 가드로 막지 않는다(기존 계약 보존). BYOK 실패 후 서버 폴백 시 다시 본다. */
const FREE_CFG = FMG.resolveSharedModels({
  gemini: { env: 'JSA_STD_MODEL', raw: process.env.JSA_STD_MODEL, purpose: 'gemini', defaults: MODELS },
  groq: { env: 'JSA_STD_GROQ_MODEL', raw: process.env.JSA_STD_GROQ_MODEL, purpose: 'groqText', defaults: [GROQ_MODEL] },
  openrouter: { env: 'JSA_STD_OPENROUTER_MODEL', raw: process.env.JSA_STD_OPENROUTER_MODEL, purpose: 'openrouterText', defaults: [OPENROUTER_MODEL] }
});
const FREE_MODEL_CONFIG_ERROR = FREE_CFG.errors;
const SELECTED_GEMINI_MODELS = FREE_CFG.models.gemini;
const SELECTED_GROQ_MODEL = FREE_CFG.models.groq[0] || '';
const SELECTED_OPENROUTER_MODEL = FREE_CFG.models.openrouter[0] || '';

module.exports = async function handler(req, res) {
  const responseGuard=RESPONSE.protect(res);
  /* 공통 보안 관문 — Origin/CORS(허용 목록만 반사, * 제거) → 메서드 → Content-Type */
  const g = G.enter(req, res, { route: 'jsa-standard-analyze', methods: ['POST'], methodMessage: 'POST 로 호출하세요.' });
  if (!g.ok) return;

  const gate = RL.guard(req, res, 'jsa-standard-analyze');
  if (!gate.ok) return;
  if (!RL.guardBody(req, res, 'jsa-standard-analyze')) return;

  /* 서버 검증 Supabase JWT + 서버 판정 등급(정회원 이상) — 미인증·위조·만료 토큰 차단 */
  const a = await G.authorize(req, res, { route: 'jsa-standard-analyze', policy: 'required', roles: G.ALLOWED_ROLES });
  if (!a.ok) return;

  const started = Date.now();
  let text = '';
  try {
    const rb = await RL.readBody(req, 'jsa-standard-analyze');
    if (!rb.ok) {
      if (rb.invalidJson) { res.status(400).json({ ok: false, error: 'invalid_json', message: '요청 본문이 올바른 JSON 이 아닙니다.' }); return; }
      res.status(413).json({ ok: false, error: 'payload_too_large', message: '문서 본문이 너무 큽니다. 앞부분만 잘라 다시 시도해 주세요.' }); return;
    }
    const body = rb.body || {};
    responseGuard.addKey(body && body.userKey && body.userKey.apiKey);
    /* 스키마·텍스트/이미지 상한 검증 — 실패하면 외부 AI 호출 0회 */
    const v = G.validate('jsa-standard-analyze', body);
    if (!v.ok) { res.status(v.status || 400).json({ ok: false, error: v.error, message: v.message }); return; }
    text = String(body.text || '').slice(0, MAX_TEXT);
    const images = (Array.isArray(body.images) ? body.images : [])
      .slice(0, MAX_IMAGES)
      .map(function (im) { return { mimeType: String(im.mimeType || 'image/jpeg'), data: String(im.data) }; });
    if (text.replace(/\s/g, '').length < 40 && !images.length) {
      res.status(400).json({ ok: false, error: 'missing_text', message: '문서에서 읽은 글자가 너무 적습니다. 다른 형식(PDF·Word·Excel)으로 올리거나 본문을 붙여넣어 주세요.' });
      return;
    }

    /* SEC-06 개인정보 전송 가드 — 외부 AI·BYOK·모든 폴백 호출 전, quota 예약 전에 최종 판정.
       · 문서 이미지(images)가 있으면 하드 차단(422) — 서버 가림 검증 불가.
       · 텍스트는 실제 전송 값(문서 본문 최대 3만자)만 정규화 후 2차 검출.
       · 클라이언트 redaction 플래그는 신뢰하지 않는다. */
    const pv = P.inspect('jsa-standard-analyze', body);
    if (!pv.ok) { P.reject(res, pv); return; }

    /* [FREE-MODEL-GUARD] 공용(서버 키) 경로만 거부한다 — 명시적 BYOK 요청은 기존 계약대로 통과.
       quota 예약·제공자 호출 전에 판정해 승인 목록 밖 모델로는 dispatch 0건. */
    const preUserKey = BYOK.readUserKey(body);
    if (FREE_MODEL_CONFIG_ERROR && !preUserKey) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(FMG.blockedPayload(FREE_MODEL_CONFIG_ERROR, '표준 문서 분석'));
      return;
    }

    const lim = await L.reserve({ sub: a.auth.sub, role: a.auth.role, route: 'jsa-standard-analyze' });
    if (!lim.ok) { L.sendUnavailable(res, lim); return; }
    if (lim.allowed === false) { L.sendDenied(res, lim); return; }

    const prompt = buildPrompt(text || '(본문 글자를 읽지 못했습니다. 첨부한 문서 이미지를 보고 판단하세요.)', images.length > 0);
    const tries = [];

    /* 0순위: 본인 AI 키 */
    const userKey = preUserKey;
    if (userKey) {
      const models = BYOK.modelsFor(userKey.provider, text ? 'text' : 'vision');
      for (const model of models) {
        const left = Math.min(40000, 55000 - (Date.now() - started));
        if (left < 8000) { tries.push('user budget'); break; }
        const r = await BYOK.callProvider({
          provider: userKey.provider, apiKey: userKey.apiKey, model: model,
          system: SYSTEM, prompt: prompt, images: images,
          schema: userKey.provider === 'gemini' ? SCHEMA : null,
          jsonMode: userKey.provider === 'openai',
          maxTokens: 3000, timeoutMs: left
        });
        if (!r.ok) { tries.push('user ' + model + ' ' + (r.status || '') + ' ' + (r.reason || '')); if (r.kind === 'auth') break; continue; }
        const parsed = parseJsonLoose(r.text);
        if (!parsed || !parsed.technique) { tries.push('user ' + model + ' unparsed'); continue; }
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({ ok: true, provider: 'user:' + userKey.provider, usedUserKey: true, model: model, ms: Date.now() - started, rules: normalize(parsed), headings: headingsFrom(text) });
        return;
      }
      if (!userKey.fallbackToServer) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          ok: false, error: 'user_key_failed', provider: 'user:' + userKey.provider, usedUserKey: false,
          message: BYOK.messageFor('error', userKey.provider) + ' 사이트 기본 AI로 자동 전환은 꺼져 있습니다.',
          detail: 'provider_failed', headings: headingsFrom(text)
        });
        return;
      }
    }

    /* [FREE-MODEL-GUARD] BYOK 실패 후 서버 폴백으로 넘어가는 경우 — 승인 밖 설정이면 호출 0 */
    if (FREE_MODEL_CONFIG_ERROR) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(Object.assign(FMG.blockedPayload(FREE_MODEL_CONFIG_ERROR, '표준 문서 분석'), { headings: headingsFrom(text) }));
      return;
    }

    /* 1순위 Gemini */
    if (process.env.GEMINI_API_KEY) {
      for (const model of SELECTED_GEMINI_MODELS) {
        const left = Math.min(CALL_MS, 50000 - (Date.now() - started));
        if (left < 6000) { tries.push('gemini skipped:budget'); break; }
        const r = await callGemini({ model: model, apiKey: process.env.GEMINI_API_KEY, system: SYSTEM, prompt: prompt, images: images, timeoutMs: left });
        if (!r.ok) { tries.push('gemini ' + (r.status || '') + ' ' + (r.reason || '')); continue; }
        const parsed = parseJsonLoose(r.text);
        if (!parsed || !parsed.technique) { tries.push('gemini unparsed'); continue; }
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({ ok: true, provider: 'gemini', model: model, ms: Date.now() - started, rules: normalize(parsed), headings: headingsFrom(text) });
        return;
      }
    } else {
      tries.push('gemini skipped:no_key');
    }

    /* 2·3순위 Groq → OpenRouter (텍스트 전용) */
    const chatNote = [
      '',
      '[출력 형식 — 아래 키를 가진 JSON 객체 하나만 출력하고 코드블록·설명을 붙이지 않는다]',
      '{"technique":{"key":"freq_sev","name":"기법 이름","source":""},"freq":{"label":"빈도","items":[{"label":"1","desc":"","score":"1"}]},"sev":{"label":"강도","items":[{"label":"1","desc":"","score":"1"}]},"formula":"","grades":[{"label":"","min":"","max":"","action":""}],"cutoff":"","residual":"unknown","columns":["구분","작업내용"],"notes":[],"missing":[]}',
      '문서에 없는 항목은 넣지 말고 missing 에 적는다.'
    ].join('\n');
    const chains = [
      { provider: 'groq', endpoint: GROQ_ENDPOINT, key: process.env.GROQ_API_KEY, model: SELECTED_GROQ_MODEL, headers: {}, untilMs: 62000 },
      { provider: 'openrouter', endpoint: OPENROUTER_ENDPOINT, key: process.env.OPENROUTER_API_KEY, model: SELECTED_OPENROUTER_MODEL, headers: { 'HTTP-Referer': OPENROUTER_REFERER, 'X-Title': 'HSE-Hub' }, untilMs: BUDGET_MS }
    ];
    for (const chain of chains) {
      if (!chain.key) { tries.push(chain.provider + ' skipped:no_key'); continue; }
      if (!chain.model) { tries.push(chain.provider + ' skipped:no_model'); continue; }
      const left = Math.min(CALL_MS, chain.untilMs - (Date.now() - started));
      if (left < 6000) { tries.push(chain.provider + ' skipped:budget'); continue; }
      const r = await callChat({
        endpoint: chain.endpoint, apiKey: chain.key, model: chain.model,
        system: SYSTEM + chatNote, prompt: prompt, images: images, headers: chain.headers, timeoutMs: left
      });
      if (!r.ok) { tries.push(chain.provider + ' ' + (r.status || '') + ' ' + (r.reason || '')); continue; }
      const parsed = parseJsonLoose(r.text);
      if (!parsed || !parsed.technique) { tries.push(chain.provider + ' unparsed'); continue; }
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, provider: chain.provider, model: chain.model, ms: Date.now() - started, rules: normalize(parsed), headings: headingsFrom(text) });
      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: false,
      error: 'ai_failed',
      message: 'AI가 지금 응답하지 않아 표준 문서를 분석하지 못했습니다. 잠시 뒤 다시 시도하거나, 아래 「규칙 직접 입력」으로 척도와 기준을 직접 적어 주세요.',
      detail: 'provider_failed',
      headings: headingsFrom(text)
    });
  } catch (e) {
    res.status(500).json({
      ok: false, error: 'standard_failed',
      message: '표준 문서 분석 중 오류가 났습니다.',
      headings: headingsFrom(text)
    });
  }
};

module.exports.config = { maxDuration: 60 };
