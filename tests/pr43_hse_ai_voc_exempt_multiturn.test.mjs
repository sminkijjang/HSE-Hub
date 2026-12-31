/**
 * PR #43 — HSE AI ① 대기오염물질·VOC 3단 법령 축 + 나목 면제물질(아세톤) ② "없음하지만" 비문 방지
 *          ③ 멀티턴 대화 맥락(그것·이거 이어 묻기) ④ 모바일 AI 패널 하단 '← 뒤로' 겹침
 *
 *   node --test tests/pr43_hse_ai_voc_exempt_multiturn.test.mjs
 *
 * 검증 항목 (외부 네트워크 요청 없음 — global.fetch 스텁)
 *   1) AIR_VOC_FACTS.휘발성유기화합물.나목_면제물질 — 예규 제891호 별표 1 원문(4종)과 근거·예외
 *   2) 아세톤 판정: 별표 1·2 없음 · 가목 37종 없음 · 나목 물리 조건 해당 + 면제물질(도료 중 VOC 함유량 산정 제외)
 *   3) 면제물질이 아닌 물질(톨루엔)은 examples 그대로 — 면제 판정을 아세톤에 하드코딩하지 않는다
 *   4) LLM 근거·질문유형 힌트에 면제물질·예외가 전달되고, 판정 라벨 비문 금지를 지시한다
 *   5) 후처리 fixAwkwardParticles — "없음하지만"·“없음”하지만 → 서술형, 정상 문장(포함하지만)은 보존
 *   6) 멀티턴 — history 를 보내면 "그건 VOC 대상이야?"·"이거 지정수량은?" 이 직전 물질(아세톤)로 이어진다
 *   7) history 가 없거나 무관한 새 질문이면 맥락을 끌어오지 않는다(오염 방지)
 *   8) 모바일 AI 패널이 화면을 덮을 때 '← 뒤로' 알약을 숨기는 규칙(js/shell.js)과
 *      인라인 bottom 을 덮어쓰던 CSS !important 제거(css/unified.css)
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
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

/* 어떤 요청도 실제로 나가지 않는다 — LLM 호출만 프롬프트를 붙잡는다(실시간 법령 조회 요청과 섞이지 않게) */
let lastPrompt = '';
let geminiReply = null;
global.fetch = async (url, opts) => {
  const u = String(url);
  const isLLM = /generateContent/.test(u) || /chat\/completions/.test(u);
  if (isLLM && opts && opts.body) {
    try {
      const b = JSON.parse(String(opts.body));
      if (b.contents) lastPrompt = (((b.contents || [])[0] || {}).parts || []).map((p) => p.text || '').join('');
      else if (b.messages) lastPrompt = b.messages.map((m) => String(m.content || '')).join('\n');
    } catch (e) { /* 파싱 실패는 무시 */ }
  }
  if (geminiReply && isLLM) {
    const body = JSON.stringify({
      candidates: [{ content: { parts: [{ text: geminiReply }] }, finishReason: 'STOP' }],
      choices: [{ message: { content: geminiReply }, finish_reason: 'stop' }]
    });
    return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
  }
  const body = JSON.stringify({ error: { message: 'stub — 오프라인 테스트' } });
  return { ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) };
};

setEnv({
  GEMINI_API_KEY: undefined, GOOGLE_API_KEY: undefined, GROQ_API_KEY: undefined, OPENROUTER_API_KEY: undefined,
  HSE_AGENT_BASE: 'http://127.0.0.1:9', HSE_AGENT_DAILY_CAP: '100000',
  /* 이 파일은 익명 서버 AI 답변의 멀티턴 맥락 유지를 검증한다(SEC-05A 기본은 내장 검색만) */
  HSE_AGENT_ANON_AI: 'allow'
});
const handler = require(path.join(ROOT, 'api/hse-agent.js'));

async function ask(question, history) {
  const req = {
    method: 'POST', body: history === undefined ? { question } : { question, history }, headers: { 'content-type': 'application/json' }, query: {},
    socket: { remoteAddress: '203.0.113.9' }
  };
  const res = {
    statusCode: 200, headers: {},
    setHeader() {}, status(c) { this.statusCode = c; return this; },
    json(d) { this.data = d; return this; }, end() {}
  };
  await handler(req, res);
  return res.data;
}

/* ------------------------------------------------------------ 1) 나목 면제물질 근거 */
section('1) 나목 면제물질 — 예규 제891호 별표 1 원문');
const FACTS = handler.AIR_VOC_FACTS;
const EX = ((FACTS || {}).휘발성유기화합물 || {}).나목_면제물질 || {};
check('나목_면제물질 근거에 예규 제891호', /제891호/.test(String(EX.근거 || '')), String(EX.근거 || ''));
check('별표 1 4종', (EX.별표1 || []).length === 4, JSON.stringify((EX.별표1 || []).map((x) => x.명)));
check('아세톤 CAS 67-64-1 이 면제물질 목록에 있다', (EX.별표1 || []).some((x) => x.cas === '67-64-1' && /아세톤/.test(x.명)));
check('디메틸카보네이트·t-부틸아세테이트·2-아미노-2-메틸-1-프로판올 포함',
  ['616-38-6', '540-88-5', '124-68-5'].every((c) => (EX.별표1 || []).some((x) => x.cas === c)));
check('자동차 보수용 상도-basecoat 예외(고시 제2026-30호 주 4)', /상도-basecoat/.test(String(EX.예외 || '')) && /2026-30/.test(String(EX.예외 || '')));
check('출처에 예규·고시가 함께 실린다',
  (FACTS.출처 || []).some((x) => /제891호/.test(x)) && (FACTS.출처 || []).some((x) => /2026-30/.test(x)));
check('대기오염물질 축 해석주의(탄화수소·시설 기준 분리)', /탄화수소/.test(String((FACTS.대기오염물질 || {}).해석주의 || '')));
check('답변지침에 면제물질·비문 금지 지침', (FACTS.답변지침 || []).some((x) => /면제물질/.test(x)) && (FACTS.답변지침 || []).some((x) => /없음하지만/.test(x)));

/* ------------------------------------------------------------ 2) 아세톤 판정 */
section('2) 아세톤 — 3단 축(별표 1·2 / 가목 37종 / 나목+면제물질)');
let out = await ask('아세톤 대기오염물질과 VOC 규제 여부 알려줘');
const acetone = (out.chem || [])[0] || {};
const text0 = JSON.stringify({ a: out.answer, chem: out.chem });
check('별표 1 대기오염물질 목록에 없음', /아세톤 없음/.test(text0));
check('가목 37종에 없음', /가목 배출시설 관리대상 37종 — 없음/.test(text0), (out.answer.bullets || [])[2] || '');
check('나목 물리 조건(비등점 56℃)은 해당', /해당\(비등점 약 56℃\)/.test(text0));
check('나목 면제물질로 지정되어 도료 중 VOC 함유량 산정에서 제외', /면제물질/.test(text0) && /제외/.test(text0));
check('예규 제891호 근거를 답에 밝힌다', /제891호/.test(text0));
check('자동차 보수용 상도-basecoat 예외를 답에 밝힌다', /상도-basecoat/.test(text0));
check('비문 "없음하지만" 이 없다', !/없음["'”’]?\s*하지만/.test(text0), text0.slice(0, 120));
check('면제물질 목록에 없는 톨루엔은 예외 문구가 붙지 않는다', !/톨루엔/.test(String(EX.예외 || '')));

/* ------------------------------------------------------------ 3) 면제물질이 아닌 물질 */
section('3) 톨루엔·메탄올 — 면제 판정을 아세톤에 하드코딩하지 않는다');
const bTol = await ask('톨루엔 대기오염물질이야?');
const tTol = JSON.stringify({ a: bTol.answer, chem: bTol.chem });
check('톨루엔: 별표 1 없음', /톨루엔 없음/.test(tTol));
check('톨루엔: 가목 37종 포함(면제물질 아님)', /가목 배출시설 관리대상 37종 — 포함/.test(tTol));
check('톨루엔: 면제물질 목록 근거에 아세톤이 끼어들지 않는다', !/아세톤/.test(tTol));
const bMeoh = await ask('메탄올 VOC야?');
check('메탄올: 가목 37종 포함', /가목 배출시설 관리대상 37종 — 포함/.test(JSON.stringify(bMeoh.answer)));

/* ------------------------------------------------------------ 4) LLM 근거·힌트 */
section('4) LLM에 전달되는 근거·질문유형 힌트');
geminiReply = null;
setEnv({ GEMINI_API_KEY: 'test-key' });
lastPrompt = '';
await ask('아세톤은 휘발성유기화합물 관리대상이야?');
const bodyJson = lastPrompt;
check('근거에 나목_면제물질 별표1 이 실린다', /나목_면제물질/.test(bodyJson) && /67-64-1/.test(bodyJson));
check('근거에 예규 제891호가 실린다', /제891호/.test(bodyJson));
check('질문유형 힌트에 면제물질·예외 지시', /VOC_나목_면제물질/.test(bodyJson) && /상도-basecoat/.test(bodyJson));
check('질문유형 힌트가 비문을 금지한다', /비문 금지/.test(bodyJson));
const SYS = handler.GEMINI_SYSTEM;
check('시스템 프롬프트 14항: 판정 라벨 비문 금지', /없음하지만/.test(SYS) && /서술형/.test(SYS));
check('시스템 프롬프트 15항: 대화맥락 지시어 해석', /<대화맥락>/.test(SYS) && /지시어/.test(SYS));
setEnv({ GEMINI_API_KEY: undefined });

/* ------------------------------------------------------------ 5) 비문 후처리 */
section('5) fixAwkwardParticles — 모델이 쓴 비문을 서술형으로');
const fix = handler.fixAwkwardParticles;
const f1 = fix('아세톤은 별표 1에 없음하지만 나목에 해당합니다.');
check('"없음하지만" → "없지만"', /없지만/.test(f1.text) && !/없음하지만/.test(f1.text), f1.text);
const f2 = fix('가목 37종에 아세톤 “없음”하지만, 나목에 해당합니다.');
check('“없음”하지만 → 여는 인용부호까지 정리', f2.text === '가목 37종에 아세톤 없지만, 나목에 해당합니다.', f2.text);
const f3 = fix('"포함"하지만 나목은 아니다.');
check('라벨 "포함"하지만 → 포함되지만', /포함되지만/.test(f3.text), f3.text);
const f4 = fix('이 목록은 아세톤을 포함하지만 톨루엔은 포함하지 않는다.');
check('동사 활용(포함하다+지만)은 건드리지 않는다', f4.text === '이 목록은 아세톤을 포함하지만 톨루엔은 포함하지 않는다.' && f4.fixed === 0, f4.text);
check('"없음하며" → "없으며"', /없으며/.test(fix('가목에 없음하며 나목에도 없다.').text));
/* 모델 답변에 비문이 섞여 와도 최종 응답이 다듬어지는지(핸들러 전 구간) */
geminiReply = '아세톤은 대기환경보전법 시행규칙 별표 1·별표 2에 포함되지 않아 대기오염물질 목록에는 없음하지만, 1기압 250℃ 이하 비등점 유기화합물이라 휘발성유기화합물(VOC) 관리대상이다.\n\n근거: 대기환경보전법 시행규칙 별표 1';
setEnv({ GEMINI_API_KEY: 'test-key' });
const aBadGrammar = await ask('아세톤 대기오염물질이야?');
const mdBad = String((aBadGrammar.answer || {}).markdown || '');
check('핸들러 응답에서도 "없음하지만" 이 사라진다', mdBad.length > 20 && !/없음["'”’]?\s*하지만/.test(mdBad), mdBad.slice(0, 140));
check('응답에 면제물질 근거 대조표가 붙는다', /VOC 면제물질/.test(mdBad) && /제891호/.test(mdBad), mdBad.slice(-200));
geminiReply = null;
setEnv({ GEMINI_API_KEY: undefined });

/* ------------------------------------------------------------ 6) 멀티턴 */
section('6) 멀티턴 — "그건 VOC 대상이야?" · "이거 지정수량은?" 이 아세톤으로 이어진다');
const H = [
  { role: 'user', text: '아세톤 대기오염물질과 VOC 규제 여부 알려줘' },
  { role: 'assistant', text: '아세톤은 시행규칙 별표 1·별표 2 대기오염물질 목록에 없고, 가목 37종에도 없다.' }
];
const aV = await ask('그건 VOC 대상이야?', H);
check('"그건 VOC 대상이야?" — followUp 표시', aV.followUp === true, String(aV.followUp));
check('"그건 …" — 질문한 물질을 아세톤으로 잇는다', (aV.chem || []).some((c) => c.name === '아세톤'), JSON.stringify((aV.chem || []).map((c) => c.name)));
check('"그건 …" — VOC 판정 근거가 함께 나온다', /가목/.test(JSON.stringify(aV.answer)) && /면제물질|VOC/.test(JSON.stringify(aV.answer)));
const aQ = await ask('이거 지정수량은?', H);
check('"이거 지정수량은?" — followUp 표시', aQ.followUp === true);
check('"이거 …" — 화학물질 근거가 비지 않는다(아세톤)', (aQ.chem || []).some((c) => c.name === '아세톤'), JSON.stringify((aQ.chem || []).map((c) => c.name)));
check('"이거 …" — 지정수량(위험물 제4류) 정보가 근거에 있다', /제4류/.test(JSON.stringify(aQ.chem)) || /지정수량/.test(JSON.stringify(aQ.answer)));
const aM = await ask('그럼 MSDS는?', H);
check('"그럼 MSDS는?" — 아세톤으로 이어진다', (aM.chem || []).some((c) => c.name === '아세톤'), JSON.stringify((aM.chem || []).map((c) => c.name)));

geminiReply = '아세톤 기준으로 답합니다. 대상 물질은 아세톤입니다.\n\n근거: 대기환경보전법 시행규칙 별표 1';
setEnv({ GEMINI_API_KEY: 'test-key' });
lastPrompt = '';
await ask('그건 VOC 대상이야?', H);
const promptWithHist = lastPrompt;
check('프롬프트에 <대화맥락> 블록이 들어간다', /<대화맥락/.test(promptWithHist));
check('프롬프트 대화맥락에 직전 질문이 들어간다', /사용자: 아세톤 대기오염물질과 VOC 규제 여부 알려줘/.test(promptWithHist));
check('프롬프트 <질문>에는 이번 질문만 들어간다', /<질문>\n그건 VOC 대상이야\?\n<\/질문>/.test(promptWithHist), promptWithHist.slice(0, 120));
geminiReply = null;
setEnv({ GEMINI_API_KEY: undefined });

/* ------------------------------------------------------------ 7) 맥락 오염 방지 */
section('7) history 가 없거나 새 주제를 직접 말하면 맥락을 끌어오지 않는다');
const aNoHist = await ask('그건 VOC 대상이야?');
check('history 없으면 followUp=false', aNoHist.followUp === false);
check('history 없으면 물질을 지어내지 않는다', (aNoHist.chem || []).length === 0, JSON.stringify((aNoHist.chem || []).map((c) => c.name)));
const aNew = await ask('벤젠 대기오염물질이야?', H);
check('새 물질을 직접 말하면 followUp=false', aNew.followUp === false, String(aNew.followUp));
check('그때는 이번 질문의 물질(벤젠)로 답한다', (aNew.chem || []).some((c) => c.name === '벤젠'), JSON.stringify((aNew.chem || []).map((c) => c.name)));
const aPsm = await ask('PSM 제출 대상 알려줘', H);
check('무관한 새 질문에는 아세톤을 끌어오지 않는다', !(aPsm.chem || []).some((c) => c.name === '아세톤') && aPsm.followUp === false);
const aLong = await ask('지게차 법적 점검 사항과 주기 알려줘', H);
check('주제를 스스로 말한 긴 질문은 맥락을 붙이지 않는다', aLong.followUp === false);

section('7-2) history 정리 — 개수·길이 제한, 잘못된 항목 무시');
const many = [];
for (let i = 0; i < 20; i++) many.push({ role: i % 2 ? 'assistant' : 'user', text: '아세톤 질문 ' + i });
many.push({ role: 'user', text: '가'.repeat(3000) });
const aMany = await ask('그건 VOC 대상이야?', many);
check('history 를 보내도 응답이 정상(ok)', aMany && aMany.ok === true);
const aWeird = await ask('그건 VOC 대상이야?', 'not-an-array');
check('배열이 아닌 history 는 무시한다', aWeird && aWeird.ok === true && aWeird.followUp === false);
const aEmpty = await ask('그건 VOC 대상이야?', [null, {}, { role: 'user', text: '' }]);
check('빈 항목만 있는 history 는 무시한다', aEmpty.followUp === false);
const aStrings = await ask('그건 VOC 대상이야?', ['아세톤 알려줘']);
check('문자열 history 도 사용자 발화로 받는다', aStrings.followUp === true);

/* ------------------------------------------------------------ 8) 모바일 '← 뒤로' 겹침 */
section('8) 모바일 AI 패널 — "← 뒤로" 알약이 안내 문구를 덮지 않는다');
const shellSrc = fs.readFileSync(path.join(ROOT, 'js/shell.js'), 'utf8');
const unifiedCss = fs.readFileSync(path.join(ROOT, 'css/unified.css'), 'utf8');
/* 정적 regex(BAR_GAP/BAR_ROOM_TOP) 대신 최신 shell.js(syncFloatBack)의 실제 동작을 합성 DOM 으로 검증한다. */
const SHELL_TAIL_RE = /\n\s*if \(document\.readyState === 'loading'\) document\.addEventListener\('DOMContentLoaded', bootShell\);\s*\n\s*else bootShell\(\);\s*\n\}\)\(\);\s*$/;
const SHELL_SRC = shellSrc.replace(SHELL_TAIL_RE, "\n  window.__shellTest = { panelEl: panelEl, avoiderAtButton: avoiderAtButton, modalCoversButton: modalCoversButton, syncFloatBack: syncFloatBack, ensureFloatBack: ensureFloatBack, FB: FB };\n  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootShell);\n})();\n");
if (SHELL_SRC === shellSrc) { console.error('js/shell.js 끝 구조가 바뀌어 테스트 연결점을 붙이지 못했습니다.'); process.exit(2); }

function makeShellEnv() {
  function cls(initial) {
    const s = new Set(String(initial || '').split(/\s+/).filter(Boolean));
    return { add(c) { s.add(c); }, remove(c) { s.delete(c); }, toggle(c, v) { if (v === undefined ? !s.has(c) : v) s.add(c); else s.delete(c); }, contains(c) { return s.has(c); } };
  }
  function el(id, box) {
    return {
      id: id || '', hidden: false, style: {}, className: '', innerHTML: '', textContent: '', type: '',
      _box: box || { left: 0, top: 0, width: 96, height: 44 },
      classList: cls(), children: [], _attrs: {},
      setAttribute(k, v) { this._attrs[k] = String(v); }, getAttribute(k) { return this._attrs[k] === undefined ? null : this._attrs[k]; },
      removeAttribute(k) { delete this._attrs[k]; },
      addEventListener() {}, removeEventListener() {}, appendChild(c) { this.children.push(c); return c; }, removeChild() {},
      getBoundingClientRect() { return Object.assign({}, this._box); },
      querySelector() { return null; }, querySelectorAll() { return []; }
    };
  }
  const panel = el('hseAgentPanel');
  panel.classList.add('hidden');
  const body = el('body');
  const modals = [];
  const st = { scrollY: 400, avoidEls: [], modalStyle: {} };
  const avoidCard = { closest(sel) { return sel === '[data-hb-fab-avoid]' ? avoidCard : null; } };
  const document = {
    readyState: 'loading',
    getElementById(id) { return id === 'hseAgentPanel' ? panel : null; },
    querySelector() { return null; },
    querySelectorAll(sel) { return sel === '.hb-modal' ? modals.slice() : []; },
    addEventListener() {}, removeEventListener() {}, createElement(tag) { return el('_new_' + tag); },
    body, documentElement: el('html'), referrer: '',
    elementsFromPoint() { return st.avoidEls.slice(); }
  };
  const window = {
    document, innerWidth: 390, innerHeight: 844,
    get scrollY() { return st.scrollY; },
    getComputedStyle(m) { return st.modalStyle[m && m.id] || { display: 'flex', visibility: 'visible' }; },
    addEventListener() {}, removeEventListener() {},
    location: { origin: 'https://hse.example', href: 'https://hse.example/edu.html' }, history: { length: 2, back() {} },
    setTimeout, clearTimeout, console
  };
  window.window = window;
  const sandbox = { window, document, console, setTimeout, clearTimeout, URLSearchParams };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SHELL_SRC, sandbox, { filename: 'js/shell.js' });
  return { T: window.__shellTest, window, document, body, panel, modals, st, avoidCard };
}

const se = makeShellEnv();
const ST = se.T, SW = se.window, SB = se.body, SP = se.panel, SM = se.modals, SS = se.st, SAV = se.avoidCard;
SW.HBShell.floatBack.setShown(true);
const fbEl = SW.HBShell.floatBack.el();
SB.setAttribute('data-hb-page', 'edu');
ST.syncFloatBack();
check('shell.js 동작: 기본 상태(하위 페이지·스크롤 후·패널 닫힘·메뉴 닫힘·모달 없음) → 뒤로 알약 표시', fbEl.hidden === false && fbEl.style.top === '' && fbEl.style.bottom === '', JSON.stringify({ hidden: fbEl.hidden, style: fbEl.style }));
SP.classList.remove('hidden'); ST.syncFloatBack();
check('shell.js 동작: AI 패널 열림 → 숨김', fbEl.hidden === true);
SP.classList.add('hidden'); ST.syncFloatBack();
check('shell.js 동작: AI 패널 닫힘 → 다시 표시', fbEl.hidden === false);
SS.scrollY = 100; ST.syncFloatBack();
check('shell.js 동작: 하위 페이지 맨 위(히어로, scrollY<160) → 숨김', fbEl.hidden === true);
SS.scrollY = 400;
SB.classList.add('hb-menu-open'); ST.syncFloatBack();
check('shell.js 동작: 전체 메뉴 드로어 열림 → 숨김', fbEl.hidden === true);
SB.classList.remove('hb-menu-open');
SB.setAttribute('data-portal-view', 'workspace'); ST.syncFloatBack();
check('shell.js 동작: 개인 작업실 모드 → 숨김', fbEl.hidden === true);
SB.removeAttribute('data-portal-view');
let modalLeft = 0;
const modal = {
  id: 'loginModal',
  firstElementChild: { getBoundingClientRect() { return { left: modalLeft, top: 100, width: 360, height: 500 }; } },
  classList: { contains() { return false; } }
};
SM.push(modal); ST.syncFloatBack();
check('shell.js 동작: 모달 카드가 좌측 알약 자리까지 덮으면 숨김', fbEl.hidden === true);
modalLeft = 300; ST.syncFloatBack();
check('shell.js 동작: 모달 왼쪽에 여백이 있으면 표시', fbEl.hidden === false);
SM.length = 0; modalLeft = 0;
SS.avoidEls = [SAV]; ST.syncFloatBack();
check('shell.js 동작: 개인정보 가림 카드(data-hb-fab-avoid)가 알약 자리로 오면 숨김', fbEl.hidden === true);
SS.avoidEls = []; ST.syncFloatBack();
check('shell.js 동작: 가림 카드가 지나가면 다시 표시', fbEl.hidden === false);
SW.HBShell.floatBack.setShown(false);
check('shell.js 동작: 뒤로 버튼 비활성(FB.on=false) → 숨김', fbEl.hidden === true);
SW.HBShell.floatBack.setShown(true);
check('shell.js 동작: 다시 활성 → 표시', fbEl.hidden === false);
check('shell.js 동작: 표시/숨김 어느 경우에도 인라인 top/bottom 을 남기지 않는다(스타일 깨끗)', fbEl.style.top === '' && fbEl.style.bottom === '', JSON.stringify(fbEl.style));
check('css: .hb-floatback bottom 에서 !important 제거', !/\.hb-floatback\s*\{[^}]*!important/.test(unifiedCss));
check('css: 기본 위치 규칙은 남아 있다', /\.hb-floatback\s*\{\s*bottom: calc\(14px \+ var\(--uh-safe-b\)\);\s*\}/.test(unifiedCss));
const agentSrc = fs.readFileSync(path.join(ROOT, 'agent.js'), 'utf8');
check('agent.js: history 를 서버로 보낸다', /history: history \|\| \[\]/.test(agentSrc));
check('agent.js: 이전 턴을 맥락에 남긴다', /pushTurn\('user', question\)/.test(agentSrc) && /pushTurn\('assistant', answerSummary\(data\)\)/.test(agentSrc));

/* ------------------------------------------------------------ 결과 */
console.log('\n---');
console.log('RESULT: ' + (failed ? 'FAIL' : 'PASS') + ' (통과 ' + passed + ' · 실패 ' + failed + ')');
setEnv(savedEnv);
process.exit(failed ? 1 : 0);
