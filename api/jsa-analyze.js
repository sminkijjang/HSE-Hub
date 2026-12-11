'use strict';
/* ============================================================================
   API — POST /api/jsa-analyze
   현장 사진 + 작업정보 → 회사 표준 JSA 초안(작업 Flow · 3단계 위험요인/안전대책)

   · 기존 api/hse-agent.js 와 같은 GEMINI_API_KEY(서버 환경변수)를 재사용한다.
     키는 브라우저로 나가지 않는다. JSA_MODEL 로 모델을 고정할 수 있다.
   · data/*.json (2.65MB) 을 import 하지 않는다 — 이 함수는 독립적으로 동작한다.
   · 원칙: 확인된 사실과 추가 확인 필요 사항을 분리하고, 사진에 없는 위험요인을
     사실처럼 만들지 않는다. 법령·조문 표시는 하지 않는다(임의 법적 근거 금지).
   ========================================================================== */

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
/* 무료 티어에서 실제 응답하는 모델부터. 429/503 이면 같은 모델 1회 재시도 → 다음 모델. */
const MODELS = process.env.JSA_MODEL
  ? [process.env.JSA_MODEL]
  : ['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];
const BUDGET_MS = Math.max(12000, Number(process.env.JSA_BUDGET_MS || 90000));
const MAX_PHOTOS = 5;
const MAX_IMAGE_B64 = 2400000;          // 장당 2.4MB(base64) — 클라이언트가 300KB 안팎으로 줄여 보낸다
const PHASES = ['1. 작업전', '2. 작업시', '3. 작업종료 후'];
const DETAIL_LEVELS = ['simple', 'detailed'];

const SYSTEM = [
  '너는 한국 제조업·화학공장의 HSE(안전보건환경) 담당자를 돕는 JSA(작업안전분석) 초안 작성 보조다.',
  '회사 표준 JSA 양식의 3단계(1. 작업전 / 2. 작업시 / 3. 작업종료 후)에 들어갈 작업 내용·위험 요소·안전 대책을 만든다.',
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
  '9. 출력은 지정된 JSON 스키마만. 설명 문장·마크다운·코드블록을 붙이지 않는다.'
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
    '- phases 의 각 단계 rows: 4~6행 이상. 세 단계 합계 12~18행 이상으로 만든다.',
    '- task: 동작 단위로 구체적으로 쓴다(예: "방호덮개 고정 볼트 4개를 풀어 지정 장소에 보관").',
    '- hazard: 위험이 어떤 원인과 어떤 상황에서 발생하는지 구체적으로 쓴다. 발생 조건과 그 결과(끼임·절단·추락 등)를 함께 적는다.',
    '- measure: 제거 → 대체 → 공학적 대책 → 관리적 대책 → 개인보호구 우선순위에 따라 점검 항목·수치·절차까지 단계적으로 쓴다. 가능한 범위에서 서로 다른 단계의 대책을 2개 이상 조합한다.',
    '- 사진·입력정보에 없는 사실을 만들지 않는 원칙은 그대로 지킨다. 근거가 서지 않으면 단정하지 말고 needCheck 에 적는다.',
    '- 행 수를 채우기 위해 같은 내용을 표현만 바꿔 반복하지 않는다.'
  ].join('\n')
};

function buildSystem(detailLevel) {
  return [SYSTEM, '', SPEC[detailLevel === 'detailed' ? 'detailed' : 'simple'], '', PHASE_GUIDE, '', CONVEYOR_NOTE].join('\n');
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
            items: {
              type: 'object',
              properties: {
                task: { type: 'string', description: '작업 내용' },
                hazard: { type: 'string', description: '위험 요소' },
                measure: { type: 'string', description: '안전 대책(우선순위 반영)' },
                evidence: { type: 'string', description: '사진 파일명 또는 "입력정보 기반"' }
              },
              required: ['task', 'hazard', 'measure', 'evidence']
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

function buildPrompt(meta, photoNames) {
  const lines = [];
  lines.push('<작업정보>');
  META_FIELDS.forEach(function (f) {
    const v = String((meta && meta[f[0]]) || '').trim();
    if (v) lines.push(f[1] + ': ' + v.slice(0, 600));
  });
  lines.push('</작업정보>');
  lines.push('');
  if (photoNames.length) {
    lines.push('<현장사진 목록>');
    photoNames.forEach(function (n) { lines.push('- ' + n); });
    lines.push('</현장사진 목록>');
    lines.push('사진은 위 순서대로 첨부했다. 각 사진 바로 앞의 "[사진 파일명: …]" 표시가 그 사진의 이름이다.');
  } else {
    lines.push('첨부된 사진이 없다. 이 경우 모든 행의 evidence 는 "입력정보 기반"으로 하고, 사진으로 확인했다고 쓰지 않는다.');
  }
  lines.push('');
  lines.push('위 작업정보' + (photoNames.length ? '와 사진' : '') + '을 근거로 JSA 초안을 JSON 으로 만들어라.');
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
      const hazard = cleanText(r && r.hazard, detailed ? 500 : 300);
      const measure = cleanText(r && r.measure, detailed ? 600 : 400);
      if (!task && !hazard && !measure) return;
      out.phases[idx].rows.push({
        task: task,
        hazard: hazard,
        measure: measure,
        evidence: cleanText(r && r.evidence, 160) || '입력정보 기반'
      });
    });
  });
  out.phases.forEach(function (p) { p.rows = p.rows.slice(0, detailed ? 10 : 4); });
  return out;
}

function countRows(result) {
  return (result.phases || []).reduce(function (n, p) { return n + ((p.rows || []).length); }, 0);
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

async function callModel(model, parts, timeoutMs, useSchema, opts) {
  const key = process.env.GEMINI_API_KEY;
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, timeoutMs);
  const baseGen = { temperature: 0.2, topP: 0.9, maxOutputTokens: (opts && opts.maxTokens) || 4096 };
  const gen = Object.assign({}, baseGen);
  if (useSchema) {
    gen.responseMimeType = 'application/json';
    gen.responseSchema = SCHEMA;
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
      if (useSchema) { retry.responseMimeType = 'application/json'; retry.responseSchema = SCHEMA; }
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
    clearTimeout(timer);
  }
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch (e) { return {}; }
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(raw); } catch (e) { return {}; }
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'method_not_allowed', message: 'POST 로 호출하세요.' });
    return;
  }

  const started = Date.now();
  try {
    const body = await readBody(req);
    const meta = (body && body.meta) || {};
    const askedLevel = String((body && body.detailLevel) || 'simple').trim().toLowerCase();
    const detailLevel = DETAIL_LEVELS.indexOf(askedLevel) >= 0 ? askedLevel : 'simple';
    const detailed = detailLevel === 'detailed';
    const systemText = buildSystem(detailLevel);
    const maxTokens = detailed ? 8192 : 4096;
    const photos = Array.isArray(body && body.photos) ? body.photos.slice(0, MAX_PHOTOS + 1) : [];
    if (photos.length > MAX_PHOTOS) {
      res.status(400).json({ ok: false, error: 'too_many_photos', message: '사진은 최대 ' + MAX_PHOTOS + '장까지 분석합니다.' });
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

    const parts = [{ text: buildPrompt(meta, usable.map(function (p, i) { return safeName(p.name, i); })) }];
    usable.forEach(function (p, i) {
      const data = String(p.data || '');
      if (!data) return;
      if (data.length > MAX_IMAGE_B64) return;      /* 너무 큰 장은 건너뛴다(전체 실패 방지) */
      const mime = String(p.mimeType || 'image/jpeg');
      if (!/^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(mime)) return;
      parts.push({ text: '[사진 파일명: ' + safeName(p.name, i) + ']' });
      parts.push({ inlineData: { mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime, data: data } });
    });

    if (!process.env.GEMINI_API_KEY) {
      res.status(200).json({
        ok: false, error: 'no_key',
        message: '서버에 GEMINI_API_KEY 가 설정되어 있지 않습니다. 관리자에게 문의해 주세요.'
      });
      return;
    }

    let lastErr = '';
    let upgraded = false;
    for (let mi = 0; mi < MODELS.length; mi++) {
      const model = MODELS[mi];
      const left = BUDGET_MS - (Date.now() - started);
      if (left < 6000) { lastErr = lastErr || 'budget'; break; }
      const callOpts = { maxTokens: maxTokens, system: systemText };
      let r = await callModel(model, parts, Math.min(70000, left), true, callOpts);
      if (!r.ok && (r.status === 429 || r.status === 503 || r.status === 0) && (BUDGET_MS - (Date.now() - started)) > 12000) {
        await sleep(700);
        const left2 = BUDGET_MS - (Date.now() - started);
        if (left2 > 8000) r = await callModel(model, parts, Math.min(70000, left2), true, callOpts);
      }
      if (r.ok) {
        const parsed = parseJsonLoose(r.text);
        if (parsed) {
          let result = normalize(parsed, detailLevel);
          let rowCount = countRows(result);
          if (!rowCount && !result.flow.length) {
            lastErr = model + ' empty_result';
            continue;
          }
          /* 상세 버전인데 행이 너무 적으면 같은 모델에 한 번만 보강 요구 */
          if (detailed && !upgraded && rowCount < 8 && (BUDGET_MS - (Date.now() - started)) > 45000) {
            upgraded = true;
            const moreParts = parts.concat([{ text: '행 수가 상세 버전 기준에 모자란다. 각 단계 4~6행 이상, 합계 12~18행 이상, flow 8~12단계로 근거가 서는 범위에서 다시 작성하라. 같은 내용을 반복하지 말고 동작·원인·대책 절차를 더 나누어라.' }]);
            const left3 = BUDGET_MS - (Date.now() - started);
            const r2 = await callModel(model, moreParts, Math.min(70000, left3), true, callOpts);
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
            model: model,
            detailLevel: detailLevel,
            ms: Date.now() - started,
            truncated: r.finish === 'MAX_TOKENS',
            result: result,
            usage: { photos: usable.length, rows: rowCount, flowSteps: result.flow.length }
          });
          return;
        }
        lastErr = model + ' unparsable';
        continue;
      }
      lastErr = model + ' ' + (r.status || '') + ' ' + (r.reason || '');
    }

    res.status(200).json({
      ok: false,
      error: 'ai_failed',
      detailLevel: detailLevel,
      message: 'AI 분석이 지금 응답하지 않습니다. 잠시 뒤 다시 시도하거나, 아래에서 직접 입력해 주세요.',
      detail: lastErr.slice(0, 200),
      fallback: blankSkeleton()
    });
  } catch (e) {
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
    phases: PHASES.map(function (p) { return { phase: p, rows: [{ task: '', hazard: '', measure: '', evidence: '' }] }; }),
    observed: [],
    needCheck: ['AI 분석을 받지 못했습니다. 사진과 작업정보를 보며 직접 확인해 주세요.'],
    ppe: [],
    tools: []
  };
}

module.exports.config = { maxDuration: 120 };
