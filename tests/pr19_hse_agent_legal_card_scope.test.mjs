/**
 * PR #19 — HSE AI 일반 조문 카드 구분·정리 (물질 비대상 법령 의무 조문 제외, 참고 법령 분리)
 *
 *   node tests/pr19_hse_agent_legal_card_scope.test.mjs
 *
 * 검증 항목 (외부 네트워크 요청 없음 — global.fetch 스텁)
 *   1) `api/hse-agent.js` 근거 카드 구분 규칙(scopeSubstanceLegal)의 단위 동작
 *   2) 제보 재현 — 아세톤 질의에 화학물질관리법 유해화학물질 의무 조문이 붙지 않는지
 *   3) 톨루엔(대기) 질의에 물환경보전법 조문이 '근거 법령(의무)'으로 붙지 않는지
 *   4) 물질이 실제로 해당하는 규제(위험물·MSDS·작업환경측정·특수건강진단)는 의무로 남는지
 *   5) 대기오염물질·VOC 목록(별표 1·2)은 '참고 법령'으로 내려가는지
 *   6) KReACH·PubChem 실시간 조회(확인되지 않음)를 '비대상'으로 바꿔 빼지 않는지
 *   7) 일반 법령·제도 질문(방유제·PSM·교육·중대재해 등)은 회귀가 없는지
 *   8) `agent.js` 가 의무/참고를 다른 섹션으로 렌더링하고, 의무가 없으면 의무 섹션을 띄우지 않는지
 *
 * 사용자 제보(2026-12-14, PR #18 실서버 스모크)
 *   "아세톤은 대기오염물질이 아닌데 왜 대기오염물질과 휘발성유기화학물질이라고 답변을 줬어?"
 *     → 본문은 정확했지만 하단에 `⚖️ 근거 법령 (의무) 6건`으로 화학물질관리법 제13조·제23조 등이 열렸다.
 *   "톨루엔은 대기오염물질이야?"
 *     → 대기 질의인데 물환경보전법 제39조(배출허용기준 초과 개선명령)가 의무 근거로 붙었다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

let failed = 0;
let passed = 0;
const check = (label, cond, detail = '') => {
  if (cond) { passed++; console.log('  ✔ ' + label + (detail ? ' — ' + detail : '')); }
  else { failed++; console.log('  ✘ ' + label + (detail ? ' — ' + detail : '')); }
};
const section = (t) => console.log('\n■ ' + t);

const savedEnv = { ...process.env };
const setEnv = (obj) => { for (const [k, v] of Object.entries(obj)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
const restoreEnv = () => {
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  setEnv(savedEnv);
};

/* 어떤 요청도 실제로 나가지 않는다 */
let fetchBody = '';
let lastPrompt = '';
global.fetch = async (url, opts) => {
  if (opts && opts.body) {
    fetchBody = String(opts.body);
    try {
      const j = JSON.parse(fetchBody);
      if (j.contents) lastPrompt = j.contents[0].parts[0].text;
    } catch (e) { /* 파싱 실패는 검사에서 드러난다 */ }
  }
  const body = JSON.stringify({ error: { message: 'stub — 오프라인 테스트' } });
  return { ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) };
};

setEnv({
  GEMINI_API_KEY: undefined, GOOGLE_API_KEY: undefined, GROQ_API_KEY: undefined, OPENROUTER_API_KEY: undefined,
  HSE_AGENT_BASE: 'http://127.0.0.1:9', HSE_AGENT_DAILY_CAP: '100000',
  /* 이 파일은 익명 서버 AI 답변의 근거 카드 규칙을 검증한다(SEC-05A 기본은 내장 검색만) */
  HSE_AGENT_ANON_AI: 'allow'
});
const handler = require(path.join(ROOT, 'api/hse-agent.js'));

let ipn = 0;
async function ask(question) {
  ipn++;
  const req = {
    method: 'POST', body: { question },
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.18.' + Math.floor(ipn / 200) + '.' + (ipn % 200 + 1) },
    query: {}, socket: { remoteAddress: '203.0.113.9' }
  };
  const res = {
    statusCode: 200, body: null,
    setHeader() {}, status(c) { this.statusCode = c; return this; }, json(j) { this.body = j; return this; },
    send(b) { this.body = b; return this; }, end() {}
  };
  await handler(req, res);
  return res.body || {};
}
const cards = (d) => (d.legal || []).map((l) => `${l.basis || '의무'}|${l.law} ${l.article}`);
const duty = (d) => (d.legal || []).filter((l) => (l.basis || '의무') !== '참고');
const refs = (d) => (d.legal || []).filter((l) => l.basis === '참고');
const hasLaw = (list, re) => list.some((x) => re.test(x));

/* ================================================================ 0) 단위 — 근거 카드 구분 규칙 */
section('0) scopeSubstanceLegal — 법령군·매체·대상 판정');
const lawKindOf = handler.lawKindOf;
const scope = handler.scopeSubstanceLegal;
check('화학물질관리법 → cca', lawKindOf('화학물질관리법') === 'cca');
check('대기환경보전법 시행규칙 → air', lawKindOf('대기환경보전법 시행규칙') === 'air');
check('물환경보전법 → water', lawKindOf('물환경보전법') === 'water');
check('산업안전보건기준에 관한 규칙 → osh', lawKindOf('산업안전보건기준에 관한 규칙') === 'osh');
check('화학물질의 등록 및 평가 등에 관한 법률 → kreach', lawKindOf('화학물질의 등록 및 평가 등에 관한 법률') === 'kreach');

const mkCard = (law, article, title, basis) => ({ law, article, title: title || '', point: '', basis: basis || '의무', source: 'curation', url: 'https://www.law.go.kr' });
const acetoneChem = {
  name: '아세톤', cas: '67-64-1', source: 'db',
  hwaryung: { toxic: false, accident: false }, sanan: { managed: true, special: false },
  dangerous: { cls: '제4류 제1석유류', qty: '200 L' }, envFlags: { air: 'n', water: 'n', waste: 'y' }
};
const unknownChem = {
  name: '테스트물질', cas: '000-00-0', source: 'pubchem',
  hwaryung: { toxic: false, accident: false, unknown: true }, sanan: { managed: false, unknown: true },
  dangerous: null, envFlags: null
};
const ccaCards = [
  mkCard('화학물질관리법', '제13조', '유해화학물질 취급기준'),
  mkCard('화학물질관리법', '제23조', '화학사고예방관리계획서의 작성·제출')
];
const r0 = scope(ccaCards.map((x) => Object.assign({}, x)), { chems: [acetoneChem], q: '아세톤 규제 알려줘', named: [] });
check('비대상 화관법 의무 조문은 제외', !r0.legal.some((l) => /화학물질관리법/.test(l.law)) && r0.removed === 2, JSON.stringify(r0.legal.map((l) => l.law)));
const r0b = scope(ccaCards.map((x) => Object.assign({}, x)), { chems: [unknownChem], q: '테스트물질 규제 알려줘', named: [] });
check('확인되지 않은 물질(PubChem)은 빼지 않는다', r0b.legal.length === 2 && r0b.removed === 0, JSON.stringify(r0b.removed));
const r0c = scope(ccaCards.map((x) => Object.assign({}, x)), { chems: [acetoneChem], q: '아세톤 화학물질관리법상 취급기준', named: [{ name: '화학물질관리법' }] });
check('법령을 직접 지목하면 제외 대신 참고로 내린다',
  r0c.legal.filter((l) => /화학물질관리법/.test(l.law)).length === 2
  && r0c.legal.filter((l) => /화학물질관리법/.test(l.law)).every((l) => l.basis === '참고'),
  JSON.stringify(r0c.legal.map((l) => l.basis + ':' + l.law)));

/* ================================================================ 1) 제보 재현 — 아세톤 */
section('1) 아세톤 — 화관법 비대상 의무 조문이 사라지고 해당 규제만 남는다');
const a1 = await ask('아세톤은 대기오염물질이 아닌데 왜 대기오염물질과 휘발성유기화학물질이라고 답변을 줬어?');
check('응답 ok', a1.ok === true);
check('화학물질관리법 카드 0건', !hasLaw(cards(a1), /화학물질관리법/), cards(a1).join(' / '));
check('물환경보전법 카드 0건', !hasLaw(cards(a1), /물환경보전법/), cards(a1).join(' / '));
check('대기환경보전법 의무 카드 0건(비대상)', !duty(a1).some((l) => /대기환경보전법/.test(l.law)), cards(a1).join(' / '));
check('위험물안전관리법 저장·취급 제한이 의무로 남는다', duty(a1).some((l) => /위험물안전관리법 제5조/.test(l.law + ' ' + l.article)));
check('산안법 MSDS 작성이 의무로 남는다', duty(a1).some((l) => /산업안전보건법 제110조/.test(l.law + ' ' + l.article)));
check('산안법 작업환경측정·특수건강진단이 의무로 남는다',
  duty(a1).some((l) => /제125조/.test(l.article)) && duty(a1).some((l) => /제130조/.test(l.article)));
check('별표 1(대기오염물질) 목록이 참고로 붙는다',
  refs(a1).some((l) => /대기환경보전법 시행규칙 제2조/.test(l.law + ' ' + l.article)));
check('별표 2(특정대기유해물질) 목록이 참고로 붙는다',
  refs(a1).some((l) => /대기환경보전법 시행규칙 제4조/.test(l.law + ' ' + l.article)));
check('참고 카드에 목록 대조 결과(아세톤 없음)가 적힌다',
  refs(a1).some((l) => /아세톤 — 없음/.test(String(l.point || ''))), refs(a1).map((l) => l.point).join(' | '));
check('notes 에 제외 내역을 알린다', (a1.notes || []).some((n) => /근거에서 제외/.test(n)), JSON.stringify(a1.notes));

/* ================================================================ 2) 톨루엔 — 대기 질의에 물환경 조문 없음 */
section('2) 톨루엔 — 대기 질의에 물환경 조문·배출시설 일반 규정이 의무로 붙지 않는다');
const a2 = await ask('톨루엔은 대기오염물질이야?');
check('물환경보전법 카드 0건', !hasLaw(cards(a2), /물환경보전법/), cards(a2).join(' / '));
check('대기환경보전법 조문이 의무로 붙지 않는다', !duty(a2).some((l) => /대기환경보전법/.test(l.law)), cards(a2).join(' / '));
check('별표 1·2 목록은 참고로 붙는다', refs(a2).filter((l) => /^제[24]조$/.test(l.article)).length === 2, cards(a2).join(' / '));
check('톨루엔은 가목 37종 포함으로 적힌다(대기오염물질 아님과 별개)',
  /가목/.test(JSON.stringify(a2.answer)) || /가목/.test(JSON.stringify(a2.chem)), JSON.stringify(a2.answer.bullets || []).slice(0, 200));
check('물질 해당 규제(위험물)는 의무로 남는다', duty(a2).some((l) => /위험물안전관리법/.test(l.law)));

/* ================================================================ 3) 벤젠 — 실제 대상 물질은 기존 근거 유지 */
section('3) 벤젠 — 대기오염물질·특정대기유해물질에 해당하면 대기법 의무 조문 유지');
const a3 = await ask('벤젠 대기오염물질이야?');
check('대기환경보전법 의무 조문 유지', duty(a3).some((l) => /대기환경보전법 제16조/.test(l.law + ' ' + l.article)), cards(a3).join(' / '));
check('물환경보전법 카드 0건', !hasLaw(cards(a3), /물환경보전법/));
check('별표 1 참고 카드에 "벤젠 — 포함"', refs(a3).some((l) => /벤젠 — 포함/.test(String(l.point || ''))), refs(a3).map((l) => l.point).join(' | '));

/* ================================================================ 4) 법령을 지목한 경우 */
section('4) "아세톤 화학물질관리법상 취급기준" — 지목한 법령 조문은 참고로 남긴다');
const a4 = await ask('아세톤 화학물질관리법상 취급기준 알려줘');
check('화학물질관리법 조문이 참고로 남는다', refs(a4).some((l) => /화학물질관리법/.test(l.law)), cards(a4).join(' / '));
check('화학물질관리법이 의무 섹션에는 없다', !duty(a4).some((l) => /화학물질관리법/.test(l.law)));

/* ================================================================ 5) 고압가스 — 위험물법 연결 금지 */
section('5) 암모니아 — 고압가스는 위험물안전관리법 조문으로 연결하지 않는다');
const a5 = await ask('암모니아 누출 시 대응 절차 알려줘');
check('위험물안전관리법 카드 없음', !hasLaw(cards(a5), /위험물안전관리법/), cards(a5).join(' / '));

/* ================================================================ 6) 회귀 — 일반 법령·제도 질문 */
section('6) 회귀 — 일반 법령·제도 질문은 모두 의무, 참고 카드 없음');
const regress = [
  ['방유제 기준 알려줘', /산업안전보건기준에 관한 규칙 제272조/],
  ['PSM 제출 대상 알려줘', /산업안전보건법 시행령 제43조/],
  ['위험물 지정수량 알려줘', /위험물안전관리법/],
  ['안전보건교육 주기 알려줘', /산업안전보건법/],
  ['보건관리자 선임 기준 알려줘', /보건관리자/],
  ['중대재해란?', /중대재해 처벌 등에 관한 법률 제2조/],
  ['위험성평가 절차 알려줘', /위험성평가/]
];
for (const [q, re] of regress) {
  const d = await ask(q);
  const t = (d.legal || []).map((l) => `${l.law} ${l.article} ${l.title || ''}`).join(' | ');
  check(`"${q}" — 의무 카드에 ${re.source.replace(/[\\^$]/g, '')} 포함`, re.test(t), t.slice(0, 200));
  check(`"${q}" — 참고 카드 0건`, refs(d).length === 0, JSON.stringify(cards(d)));
}

/* ================================================================ 7) LLM 근거에도 구분이 전달된다 */
section('7) LLM 근거 — 법령조문에 구분(의무/참고)이 실린다');
setEnv({ GEMINI_API_KEY: 'test-key-not-real' });
let prompt = '';
global.fetch = async (url, opts) => {
  if (opts && opts.body) {
    try {
      const j = JSON.parse(String(opts.body));
      if (j.contents) prompt = j.contents[0].parts[0].text;
    } catch (e) { /* 무시 */ }
  }
  const body = JSON.stringify({ candidates: [{ content: { parts: [{ text: '테스트 응답입니다. 근거에 있는 값만 사용합니다. '.repeat(3) }] }, finishReason: 'STOP' }] });
  return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
};
const a7 = await ask('톨루엔은 대기오염물질이야?');
const m = prompt.match(/<근거>\n([\s\S]*)\n<\/근거>/);
let ev = null;
try { ev = m ? JSON.parse(m[1]) : null; } catch (e) { ev = null; }
check('Gemini 프롬프트 확보', !!ev);
check('법령조문에 구분 필드가 있다', !!ev && (ev.법령조문 || []).every((l) => l.구분 === '의무' || l.구분 === '참고'),
  JSON.stringify((ev && ev.법령조문 || []).map((l) => l.구분)));
check('참고 조문(별표 목록)이 LLM 근거에도 참고로 전달', !!ev && (ev.법령조문 || []).some((l) => l.구분 === '참고'),
  JSON.stringify((ev && ev.법령조문 || []).map((l) => `${l.구분}:${l.조문}`)));
check('물환경보전법은 LLM 근거에 없다', !ev || !(ev.법령조문 || []).some((l) => /물환경보전법/.test(l.law)));
setEnv({ GEMINI_API_KEY: undefined });
global.fetch = async (url, opts) => {
  const body = JSON.stringify({ error: { message: 'stub — 오프라인 테스트' } });
  return { ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) };
};
check('응답 생성 유지', a7.ok === true);

/* ================================================================ 8) agent.js 렌더링 */
section('8) agent.js — 의무/참고 섹션 분리·기본 접힘');
const agentSrc = fs.readFileSync(path.join(ROOT, 'agent.js'), 'utf8');
check('참고 법령 섹션이 별도로 있다', /📖 참고 법령 \(일반·정의 조항\)/.test(agentSrc));
check('basis 로 나눈다', /l\.basis === '참고'/.test(agentSrc) && /l\.basis !== '참고'/.test(agentSrc));
check('의무 조문이 있을 때만 의무 섹션을 띄운다', /if \(dutyLegal\.length\) \{\s*html \+= section\('⚖️ 근거 법령 \(의무\)'/.test(agentSrc));
check('참고 섹션은 기본 접힘(openDefault=false)',
  /section\('📖 참고 법령 \(일반·정의 조항\)',[^;]*, false\);/.test(agentSrc));
check('응답 payload 에서 basis 를 하드코딩하지 않는다', !/basis: '의무', source: l\.source \|\| 'curation'/.test(fs.readFileSync(path.join(ROOT, 'api/hse-agent.js'), 'utf8')));

restoreEnv();
console.log('\n---');
console.log(`RESULT: ${failed === 0 ? 'PASS' : 'FAIL'} (통과 ${passed} · 실패 ${failed})`);
if (failed) process.exitCode = 1;
