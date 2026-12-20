/**
 * PR #18 — HSE AI 할루시네이션(지어내기) 차단 + 화학물질 비대상 정보 보완
 *
 *   node tests/pr18_hse_agent_no_hallucination.test.mjs
 *
 * 검증 항목 (외부 네트워크 요청 없음 — global.fetch 스텁)
 *   1) `api/hse-agent.js` 화학물질 근거에 **비대상(대기·수질·화관법·사고대비)** 정보가 실려 LLM에 전달되는지
 *   2) DB에 이미 있는 정보(고유번호·시행일·함량기준·규정수량·화평법·주요의무)가 빠지지 않고 전달되는지
 *   3) 대기오염물질·VOC 지정 기준(시행규칙 별표 1·2, 휘발성유기화합물 지정 고시)이 근거로 제공되는지
 *   4) `GEMINI_SYSTEM` 이 \"근거에 없는 개정 연도·조문·별표·수치\"를 금지하고 \"확인되지 않음\"으로 끊게 하는지
 *   5) 후처리 검증이 근거에 없는 개정 연도 문장을 지우고, 확인되지 않은 조문·별표·고시 번호를 중화하는지
 *   6) 아세톤 질문의 내장엔진 답변이 \"대기오염물질 목록에 없음 + VOC 나목 해당\"으로 정확한지
 *   7) 화학물질이 아닌 질문(중대재해·황산·PSM 등)의 동작이 달라지지 않는지(회귀)
 *
 * 사용자 제보 재현: \"아세톤은 대기오염물질이 아닌데 왜 대기오염물질과 휘발성유기화학물질이라고 답변을 줬어?\"
 *   → 이전 답변의 \"2010년 개정으로 제외\", \"시행령 제2조 별표 1\", \"시행규칙 제6조 별표 1\" 은 모두 근거 없는 서술이었다.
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
let fetchUrls = [];
global.fetch = async (url, opts) => {
  fetchUrls.push(String(url));
  if (opts && opts.body) fetchBody += String(opts.body);
  const body = JSON.stringify({ error: { message: 'stub — 오프라인 테스트' } });
  return { ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) };
};

setEnv({
  GEMINI_API_KEY: undefined, GOOGLE_API_KEY: undefined, GROQ_API_KEY: undefined, OPENROUTER_API_KEY: undefined,
  HSE_AGENT_BASE: 'http://127.0.0.1:9', HSE_AGENT_DAILY_CAP: '100000',
  /* 이 파일은 익명 서버 AI 답변의 프롬프트·근거 전달을 검증한다(SEC-05A 기본은 내장 검색만) */
  HSE_AGENT_ANON_AI: 'allow'
});
const handler = require(path.join(ROOT, 'api/hse-agent.js'));

async function ask(question) {
  const req = {
    method: 'POST', body: { question }, headers: { 'content-type': 'application/json' }, query: {},
    socket: { remoteAddress: '203.0.113.9' }
  };
  const res = {
    statusCode: 200, body: null,
    setHeader() {}, status(c) { this.statusCode = c; return this; },
    json(j) { this.body = j; return this; }, send(b) { this.body = b; return this; }, end() {}
  };
  await handler(req, res);
  return res.body;
}

/* LLM을 한 번 성공시키고, 프롬프트(<근거>)에 실린 evidence 를 꺼낸다 */
let lastPrompt = '';
let lastSystem = '';
let lastBodyRaw = '';
function stubGemini(text) {
  fetchBody = '';
  fetchUrls = [];
  lastPrompt = '';
  lastSystem = '';
  lastBodyRaw = '';
  setEnv({ GEMINI_API_KEY: 'test-key-not-real' });
  global.fetch = async (url, opts) => {
    fetchUrls.push(String(url));
    if (opts && opts.body) {
      fetchBody = String(opts.body);
      lastBodyRaw = fetchBody;
      try {
        const j = JSON.parse(fetchBody);
        if (j.contents) lastPrompt = j.contents[0].parts[0].text;
        if (j.systemInstruction) lastSystem = j.systemInstruction.parts[0].text;
        if (j.messages) lastSystem = j.messages[0].content;
      } catch (e) { /* 본문 파싱 실패는 검사에서 드러난다 */ }
    }
    const body = JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] });
    return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
  };
}
function evidenceFromPrompt() {
  const m = lastPrompt.match(/<근거>\n([\s\S]*)\n<\/근거>/);
  return m ? JSON.parse(m[1]) : null;
}
const REST = '테스트 응답입니다. 근거에 있는 값만 사용합니다. '.repeat(3);

/* ------------------------------------------------------------ 0) 시스템 프롬프트 */
section('0) GEMINI_SYSTEM — 확인된 것만 말하는 규칙');
const SYS = handler.GEMINI_SYSTEM || '';
check('최우선 원칙 섹션이 있다', /\[최우선 원칙/.test(SYS));
check('근거에 없는 개정 연도·이력·사유 금지', /개정·제외·예외의 사유/.test(SYS) && /과거 개정·제정 연도와 개정 이력/.test(SYS));
check('"과거에는 대상이었으나 ○○년 개정으로 제외" 배경 설명 금지', /과거에는 대상이었으나/.test(SYS));
check('근거에 없으면 "제공된 법령·DB 근거에서 확인되지 않음"으로 끊기', /제공된 법령·DB 근거에서 확인되지 않음/.test(SYS));
check('조문·별표 번호를 지어내지 말고 번호 없이 설명', /조문·별표 번호가 확실하지 않으면/.test(SYS));
check('대상·비대상 판정은 근거 값으로만', /대상·비대상\"인지 묻는 질문은/.test(SYS));
check('일반 법령 지식으로 보충하라는 지시가 사라짐', !/네가 확실히 아는/.test(SYS) && !/일반 법령 지식으로 설명/.test(SYS) && !/\(일반 법령 기준/.test(SYS));
check('확인하지 못한 항목은 "근거에서 확인되지 않음"으로 적게', /근거에서 확인되지 않음:/.test(SYS));

/* ------------------------------------------------------------ 1) 아세톤 — 비대상 정보 전달 */
section('1) 아세톤 — 비대상(대기·수질·화관법·사고대비)·위험물 정보가 LLM 근거에 전달');
stubGemini(REST);
const aAcetone = await ask('아세톤 대기오염물질과 VOC 규제 여부 알려줘');
const ev1 = evidenceFromPrompt();
check('Gemini 호출됨(프롬프트 확보)', !!ev1 && fetchUrls.some((u) => u.includes('generativelanguage')));
check('화학물질 근거 존재', ((ev1 && ev1.화학물질) || []).length === 1, JSON.stringify((ev1 && ev1.화학물질 || []).map((c) => c.명칭)));
const ce1 = (ev1 && ev1.화학물질 && ev1.화학물질[0]) || {};
check('환경규제.대기오염물질 = 비대상', ce1.환경규제 && ce1.환경규제.대기오염물질 === '비대상', JSON.stringify(ce1.환경규제));
check('환경규제.수질오염물질 = 비대상', ce1.환경규제 && ce1.환경규제.수질오염물질 === '비대상');
check('환경규제.폐기물 = 해당', ce1.환경규제 && ce1.환경규제.폐기물 === '해당');
check('환경규제 비고(지정폐기물) 전달', /폐유기용제/.test(String((ce1.환경규제 || {}).비고 || '')), String((ce1.환경규제 || {}).비고 || ''));
check('화관법.인체등유해성물질 = 비대상', ce1.화관법 && ce1.화관법.인체등유해성물질 === '비대상');
check('화관법.지정여부 확인출처 = KReACH 고시정보', ce1.화관법 && ce1.화관법.지정여부_확인출처 === 'KReACH 고시정보', String((ce1.화관법 || {}).지정여부_확인출처 || ''));
check('화관법.사고대비물질 = 비대상', ce1.화관법 && ce1.화관법.사고대비물질 === '비대상');
check('산안법.관리대상 = 해당 · 특별관리 = 비대상',
  ce1.산안법 && ce1.산안법.관리대상_유해물질 === '해당' && ce1.산안법.특별관리물질 === '비대상', JSON.stringify(ce1.산안법));
check('산안법 작업환경측정·특수건강진단 주기 전달',
  /6개월/.test(String((ce1.산안법 || {}).작업환경측정 || '')) && /12개월/.test(String((ce1.산안법 || {}).특수건강진단 || '')), JSON.stringify(ce1.산안법));
check('위험물 = 제4류 제1석유류 · 지정수량 200 L', /제4류/.test(String(ce1.위험물 || '')) && /200\s*L/.test(String(ce1.위험물 || '')), String(ce1.위험물 || ''));
check('화평법 등록 정보 전달', !!ce1.화평법 && /등록대상/.test(String(ce1.화평법.등록 || '')), JSON.stringify(ce1.화평법));
check('주요의무(MSDS 등) 전달', (ce1.주요의무 || []).some((d) => /MSDS/.test(d)), JSON.stringify((ce1.주요의무 || []).slice(0, 2)));
check('노출기준 전달', /TWA 500 ppm/.test(String(ce1.노출기준 || '')), String(ce1.노출기준 || ''));
check('내부 필드명(limitNote·limitKinds·toxicConf) 노출 없음',
  !/limitNote|limitKinds|toxicConf/.test(lastBodyRaw));

/* KReACH·PubChem 경로는 '정보 없음'이지 '비대상'이 아니다 */
section('1-2) 실시간 조회(KReACH·PubChem) 경로 — 확인되지 않음을 비대상으로 바꾸지 않는다');
const evUnknown = handler.chemEvidence({
  name: '테스트물질', cas: '000-00-0', formula: '', twa: '', stel: '',
  hwaryung: { toxic: false, accident: false, unknown: true, limit: '', regNo: '' },
  sanan: { managed: false, special: false, unknown: true, measure: '', exam: '' },
  dangerous: null, env: '', envFlags: null, source: 'pubchem'
});
check('인체등유해성물질 = 확인되지 않음', evUnknown.화관법.인체등유해성물질 === '확인되지 않음', JSON.stringify(evUnknown.화관법));
check('사고대비물질 = 확인되지 않음', evUnknown.화관법.사고대비물질 === '확인되지 않음');
check('산안법 관리대상 = 확인되지 않음', evUnknown.산안법.관리대상_유해물질 === '확인되지 않음');
check('위험물 = 확인되지 않음', evUnknown.위험물 === '확인되지 않음', String(evUnknown.위험물));
check('환경규제 = 확인되지 않음', evUnknown.환경규제.대기오염물질 === '확인되지 않음' && evUnknown.환경규제.폐기물 === '확인되지 않음', JSON.stringify(evUnknown.환경규제));

/* ------------------------------------------------------------ 2) 대기오염물질·VOC 확인값 */
section('2) 대기오염물질·VOC 확인값 — 목록·고시 근거가 함께 전달');
const facts = (ev1 && ev1.대기오염물질_VOC_확인값) || null;
check('대기오염물질_VOC_확인값 전달', !!facts);
check('시행규칙 제2조·별표 1(대기오염물질) 근거', /시행규칙 제2조/.test(JSON.stringify(facts || {})) && /별표 1/.test(JSON.stringify(facts || {})));
check('별표 1 항목수 64', facts && facts.대기오염물질 && facts.대기오염물질.별표1_항목수 === 64, String(facts && facts.대기오염물질 && facts.대기오염물질.별표1_항목수));
check('별표 2(특정대기유해물질) 35항목', facts && facts.특정대기유해물질 && facts.특정대기유해물질.별표2_항목수 === 35);
check('VOC 고시 가목 37종 목록 전달(37개)', ((facts || {}).휘발성유기화합물 || {}).가목_37종 && facts.휘발성유기화합물.가목_37종.length === 37, String((((facts || {}).휘발성유기화합물 || {}).가목_37종 || []).length));
check('아세톤은 가목 37종 목록에 없음', !((((facts || {}).휘발성유기화합물 || {}).가목_37종) || []).some((x) => /아세톤/.test(x.명)));
const verdict0 = (((facts || {}).물질별_판정) || [])[0] || {};
check('물질별 판정: 별표1 없음 · 별표2 없음 · 가목 없음 · 나목 해당',
  verdict0.대기오염물질_별표1 === '없음' && verdict0.특정대기유해물질_별표2 === '없음' && verdict0.VOC_가목37종 === '없음' && /해당/.test(String(verdict0.VOC_나목 || '')), JSON.stringify(verdict0));
check('VOC 나목(1기압 250℃ 이하 비등점) 기준 명시', /250/.test(String((facts || {}).휘발성유기화합물 && facts.휘발성유기화합물.나목_배출시설외_관리대상 || '')));
check('고시 번호 제2015-181호 명시', /2015-181/.test(JSON.stringify(facts || {})));
check('"개정 연혁 쓰지 않는다" 지침 포함', ((facts || {}).답변지침 || []).some((x) => /개정 연혁/.test(x)));
check('질문유형 힌트에 대기오염물질·VOC 판정 지시', /대기오염물질·VOC 지정 여부/.test(lastPrompt));

/* 내장엔진 답변(LLM 없이)도 같은 사실을 말하는지 */
setEnv({ GEMINI_API_KEY: undefined });
const bAcetone = await ask('아세톤 대기오염물질과 VOC 규제 여부 알려줘');
const bText = JSON.stringify({ a: bAcetone.answer, chem: bAcetone.chem });
check('내장 답변: 대기오염물질 목록에 없음', /별표 1|64개 항목/.test(String(bAcetone.answer.headline)) && /없어|미포함/.test(bText));
check('내장 답변: VOC 나목 기준 해당 설명', /나목/.test(bText) && /250/.test(bText));
check('내장 답변: 위험물 제4류 표시', /제4류/.test(bText));
check('내장 답변: "2010년 개정" 같은 연혁 없음', !/2010년/.test(bText));
check('내장 답변: 화학물질 env 문자열에 비대상 포함', /대기 비대상/.test(String((bAcetone.chem[0] || {}).env || '')), String((bAcetone.chem[0] || {}).env || ''));
check('내장 답변: envFlags air=n·water=n·waste=y',
  JSON.stringify((bAcetone.chem[0] || {}).envFlags) === JSON.stringify({ air: 'n', water: 'n', waste: 'y' }),
  JSON.stringify((bAcetone.chem[0] || {}).envFlags));

/* ------------------------------------------------------------ 3) 다른 물질 — 기존 정보 누락 없음 */
section('3) 차아염소산나트륨 — 시행일·고유번호·브리핑이 근거에 그대로');
stubGemini(REST);
const aHypo = await ask('차아염소산나트륨 관련 조문 확인해서 시행일 찾아줘');
const ev3 = evidenceFromPrompt();
const ce3 = (ev3 && ev3.화학물질 && ev3.화학물질[0]) || {};
check('차아염소산나트륨 근거 존재', ce3.명칭 === '차아염소산나트륨', String(ce3.명칭 || ''));
check('시행일_유예기간 2028년 1월 1일', /2028년 1월 1일/.test(String((ce3.화관법 || {}).시행일_유예기간 || '')), String((ce3.화관법 || {}).시행일_유예기간 || ''));
check('고유번호 2026-1-1354', (ce3.화관법 || {}).고유번호 === '2026-1-1354', String((ce3.화관법 || {}).고유번호 || ''));
check('함량기준 종류 전달', ((ce3.화관법 || {}).함량기준_종류 || []).length > 0, JSON.stringify((ce3.화관법 || {}).함량기준_종류 || []));
check('인체등유해성물질 = 해당(문자열)', (ce3.화관법 || {}).인체등유해성물질 === '해당', String((ce3.화관법 || {}).인체등유해성물질 || ''));
check('브리핑 근거 전달', ((ev3 && ev3.브리핑) || []).length > 0, JSON.stringify(((ev3 && ev3.브리핑) || []).map((b) => b.제목).slice(0, 2)));
check('대기 facts 는 붙지 않음(무관 질문)', !ev3.대기오염물질_VOC_확인값);

/* --------------------------------------------------------- 3-2) 물질별 목록 대조(아세톤만 맞히면 안 된다) */
section('3-2) 다른 물질의 별표·고시 목록 대조 — 목록에 있는 물질을 없다고 하지 않는다');
setEnv({ GEMINI_API_KEY: undefined });
const bTol = await ask('톨루엔 대기오염물질이야?');
const bBen = await ask('벤젠 대기오염물질이야?');
const bMeoh = await ask('메탄올 VOC야?');
const tTol = JSON.stringify(bTol.answer) + JSON.stringify(bTol.chem);
const tBen = JSON.stringify(bBen.answer) + JSON.stringify(bBen.chem);
const tMeoh = JSON.stringify(bMeoh.answer) + JSON.stringify(bMeoh.chem);
check('톨루엔: 별표 1 목록에 없음', /톨루엔 없음/.test(tTol), (bTol.answer.bullets || [])[0] || '');
check('톨루엔: VOC 가목 37종에 포함', /가목 배출시설 관리대상 37종 — 포함/.test(tTol), (bTol.answer.bullets || [])[2] || '');
check('벤젠: 대기오염물질 목록에 포함(없다고 하지 않음)', /별표 1\(64항목\) — 벤젠 포함/.test(tBen), (bBen.answer.bullets || [])[0] || '');
check('벤젠: 특정대기유해물질 별표 2 에도 포함', /별표 2\(35항목\) — 포함/.test(tBen), (bBen.answer.bullets || [])[1] || '');
check('메탄올: VOC 가목 37종 포함', /가목 배출시설 관리대상 37종 — 포함/.test(tMeoh), (bMeoh.answer.bullets || [])[2] || '');
check('아세톤만 하드코딩한 문구가 아님(톨루엔 답변에 아세톤 없음)', !/아세톤/.test(tTol));

/* ------------------------------------------------------------ 4) 후처리 검증 */
section('4) 후처리 — 근거에 없는 개정 연도·조문·별표·고시 번호 차단');
const sanitize = handler.sanitizeGroundedAnswer;
const evText = JSON.stringify({
  화학물질: [{ 명칭: '아세톤', 환경규제: { 대기오염물질: '비대상' } }],
  대기오염물질_VOC_확인값: {
    출처: [
      '대기환경보전법(시행 2026-12-10) 제2조제1호·제9호·제10호, 제44조',
      '대기환경보전법 시행규칙(시행 2026-12-10) 제2조·별표 1(대기오염물질), 제4조·별표 2(특정대기유해물질)',
      '대기환경보전법 시행령(시행 2026-12-10) 제45조제1항',
      '휘발성유기화합물 지정 고시(환경부고시 제2015-181호, 2015-09-11 시행)'
    ]
  }
});
const badText = [
  '아세톤은 「대기환경보전법 시행령」 제2조 별표 1의 대기오염물질이며 2010년 개정으로 지정에서 제외되었습니다.',
  '- 대기오염물질: 해당',
  '근거: 대기환경보전법 시행령 제2조 별표 1, 대기환경보전법 시행규칙 제6조 별표 1, 화학물질안전원고시 제2011-9호'
].join('\n');
const s1 = sanitize(badText, evText);
check('"2010년 개정" 문장 삭제', !/2010년/.test(s1.text), s1.text);
check('근거에 없는 시행령 제2조 → "해당 조문"', !/시행령[^,\n]{0,6}제2조/.test(s1.text), s1.text);
check('근거에 없는 시행규칙 제6조 → "해당 조문"', !/제6조/.test(s1.text));
check('근거에 없는 고시 번호 → "해당 고시"', !/제2011-9호/.test(s1.text));
check('근거에 있는 별표 1 은 유지', /별표 1/.test(s1.text));
check('변경 건수를 센다', s1.changed.연혁 === 1 && s1.changed.조문 === 2 && s1.changed.고시 === 1, JSON.stringify(s1.changed));

const goodText = [
  '아세톤은 「대기환경보전법 시행규칙」 제2조·별표 1(64항목)에 없어 대기오염물질이 아닙니다.',
  '휘발성유기화합물 지정 고시(환경부고시 제2015-181호) 나목 기준에 해당합니다.',
  '근거: 대기환경보전법 시행규칙 제2조·별표 1, 휘발성유기화합물 지정 고시 제2015-181호'
].join('\n');
const s2 = sanitize(goodText, evText);
check('근거에 있는 인용은 그대로 둔다', s2.text === goodText, s2.text);
check('변경 0건이면 안내 문구도 붙이지 않는다', !/※/.test(s2.text));

const s3 = sanitize('차아염소산나트륨은 2028년 1월 1일 시행입니다(화관법 고시).', JSON.stringify({ 화학물질: [{ 화관법: { 시행일_유예기간: '2028년 1월 1일' } }] }));
check('근거에 있는 연도(2028년)는 남긴다', /2028년 1월 1일/.test(s3.text) && s3.changed.연혁 === 0, s3.text);

/* 핸들러 전 구간(모델이 잘못 답한 경우) */
section('5) 모델이 잘못 답해도 최종 응답에 거짓 내용이 남지 않는다');
stubGemini(badText);
const aBad = await ask('아세톤은 대기오염물질이 아닌데 왜 대기오염물질과 휘발성유기화학물질이라고 답변을 줬어?');
const mdBad = String((aBad.answer || {}).markdown || '');
check('최종 답변에 "2010년" 없음', !/2010년/.test(mdBad));
check('최종 답변에 "시행령」 제2조" 없음', !/시행령[^,\n]{0,6}제2조/.test(mdBad), mdBad.slice(0, 200));
check('최종 답변에 "제6조" 없음', !/제6조/.test(mdBad));
check('대기오염물질을 대상으로 단정한 줄 삭제', !/대기오염물질\s*:\s*해당/.test(mdBad));
check('확인된 사실(근거 대조) 블록이 붙음', /확인된 사실\(근거 대조\)/.test(mdBad));
check('근거 대조: 별표 1(64항목)에 없음', /64항목\) — 아세톤 없음/.test(mdBad));
check('근거 대조: 개정 연혁 확인되지 않음', /지정 연혁\(개정 연도·개정 사유\): 이번 DB·법령 조회에서 확인되지 않음/.test(mdBad));
check('notes 에 정리 내역 안내', (aBad.notes || []).some((n) => /정리했습니다|지웠습니다/.test(n)), JSON.stringify(aBad.notes));

/* ------------------------------------------------------------ 6) 회귀 — 다른 질문 */
section('6) 회귀 — 화학물질·대기 무관 질문');
stubGemini('중대재해는 산업재해 중 사망 등 재해 정도가 심하거나 다수의 재해자가 발생한 경우를 말합니다(산업안전보건법 제2조 제2호). 아래 기준표와 같이 산안법과 중처법의 성립 기준이 서로 다릅니다.');
const aDef = await ask('중대재해란?');
const evDef = evidenceFromPrompt();
check('중대재해 답변 유지', /중대산업재해|중대재해/.test(String(aDef.answer.markdown || '')));
check('중대재해 답변에 화학물질 카드 없음', (aDef.chem || []).length === 0);
check('중대재해 답변에 대기 facts 없음', !evDef.대기오염물질_VOC_확인값);
check('중대재해 답변의 근거 조문(제2조)은 그대로', /제2조/.test(String(aDef.answer.markdown || '')), String(aDef.answer.markdown || ''));
check('확인된 사실 블록은 붙지 않음', !/확인된 사실\(근거 대조\)/.test(String(aDef.answer.markdown || '')));

stubGemini(REST);
const aH2so4 = await ask('황산 노출기준 알려줘');
const evH = evidenceFromPrompt();
check('황산 답변 유지(TWA 0.2)', /TWA 0\.2/.test(String(aH2so4.answer.headline || '')), String(aH2so4.answer.headline || ''));
check('황산 질문에 대기 facts 없음', !evH.대기오염물질_VOC_확인값);

/* 근거에 없는 연도·개정 서술이 일반 질문 답변에 섞이지 않는지(스텁이 그런 문장을 넣어도 걸러짐) */
stubGemini('황산은 1997년 개정으로 특별관리물질에서 제외되었습니다. 노출기준은 TWA 0.2 ㎎/㎥ · STEL 0.6 ㎎/㎥이며, 특별관리물질·사고대비물질로 관리됩니다. 근거: 산업안전보건법 시행규칙 별표 12');
const aH2so4b = await ask('황산 노출기준 알려줘');
check('일반 화학물질 질문에서도 근거 없는 "1997년 개정" 삭제', !/1997년/.test(String(aH2so4b.answer.markdown || '')), String(aH2so4b.answer.markdown || ''));
check('그 답변의 실제 기준(0.2)은 남는다', /0\.2/.test(String(aH2so4b.answer.markdown || '')));

/* PSM 확정 목록·조문 인용은 근거에 있으므로 유지되는지 */
stubGemini('PSM 제출 대상은 시행령 제43조·별표 13의 8개 업종이며, 규정량 이상 취급하면 공정안전보고서를 제출합니다. 대상 여부는 같은 별표의 규정량과 산정식으로 판단합니다. 근거: 산업안전보건법 시행령 제43조, 별표 13');
const aPsm = await ask('PSM 제출 대상 알려줘');
check('PSM 확정 목록이 근거에 전달', !!evidenceFromPrompt().PSM_확정목록);
check('PSM 답변의 시행령 제43조 인용 유지', /제43조/.test(String(aPsm.answer.markdown || '')), String(aPsm.answer.markdown || ''));
check('PSM 답변에 가짜 연도 없음', !/(19|20)\d{2}년[^.]{0,10}개정/.test(String(aPsm.answer.markdown || '')));

/* ------------------------------------------------------------ 7) 일반 질의 묶음 — 근거 없는 연도·조문 0건 */
section('7) 일반·법령·화학물질 질의 묶음 — 근거 밖 연도·개정 서술 없음');
const bundle = ['밀폐공간 작업 기준 알려줘', '위험물 지정수량 알려줘', '안전보건교육 주기 알려줘', '산업안전지도사 시험과목 알려줘'];
for (const q of bundle) {
  stubGemini(REST);
  const a = await ask(q);
  const t = JSON.stringify({ answer: a.answer, legal: a.legal });
  const fabricated = (t.match(/(19|20)\d{2}년[^."\n]{0,12}개정/g) || []);
  check(`"${q}" — 근거 없는 개정 연혁 없음`, fabricated.length === 0, fabricated.join(' / '));
  check(`"${q}" — 응답 ok`, a && a.ok === true);
}

restoreEnv();
console.log('\n---');
console.log(`RESULT: ${failed === 0 ? 'PASS' : 'FAIL'} (통과 ${passed} · 실패 ${failed})`);
if (failed) process.exitCode = 1;
