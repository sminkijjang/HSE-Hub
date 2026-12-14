/**
 * PR #17 보완 — ① 공고 2026-362 원문 링크·제목 ② HSE AI 화학물질 시행일 전달
 *
 *   /workspace/tmp/.tools/node-v22.11.0-linux-x64/bin/node tests/pr17_briefing_link_chem_effective.test.mjs
 *
 * 검증 항목 (외부 네트워크 요청 없음 — global.fetch 스텁)
 *   1) data/hseData.json — 고용노동부 공고 2026-362 브리핑의 원문 링크가 게시글 번호가 붙은
 *      noticeView.do 주소이고, 제목에 '산재 공표 기준 확대'가 들어 있는지
 *   2) 같은 파일에 파라미터 없는 고용부 게시글 링크(lawinfo/lawmaking/view.do)가 남아 있지 않은지
 *   3) api/hse-agent.js — '차아염소산나트륨 시행일' 질문에
 *      · 내장엔진 답변에 '2028년 1월 1일' · '고유번호 2026-1-1354' · '화학물질안전원고시 제2026-5호'
 *      · evidence.chem[0].hwaryung.limitNote / limitKinds / note 가 실려 있는지
 *   4) 같은 질문의 LLM 근거(프롬프트)에도 시행일·고유번호·고시 브리핑이 전달되는지
 *   5) 화학물질 질문이 아닌 질문(예: '중대재해란?')의 답변은 달라지지 않는지(회귀)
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

/* ------------------------------------------------------------ 1·2) 데이터 */
section('1) 공고 2026-362 브리핑 — 원문 링크·제목');
const HSE = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/hseData.json'), 'utf8'));
const b362 = (HSE.briefings || []).find((b) => b.id === '20260714-1');
check('브리핑 20260714-1 존재', !!b362);
if (b362) {
  const url = String((b362.source || {}).url || '');
  check('원문 링크가 게시글 번호가 붙은 고용부 공지 주소',
    url === 'https://www.moel.go.kr/news/notice/noticeView.do?bbs_seq=20260700500', url);
  check('원문 링크에 bbs_seq 파라미터 있음', /[?&]bbs_seq=\d+/.test(url), url);
  check('제목에 산재 공표 기준 확대 명시', b362.title.includes('산재 공표 기준 확대'), b362.title);
  check('제목에 PSM 편입 유지', b362.title.includes('PSM 편입'), b362.title);
  check('source 라벨에 공고 번호 표기', /2026-362/.test(String((b362.source || {}).label || '')),
    String((b362.source || {}).label || ''));
}

section('2) 파라미터 없는 고용부 게시글 링크 잔존 여부');
const rawJson = fs.readFileSync(path.join(ROOT, 'data/hseData.json'), 'utf8');
const broken = rawJson.match(/"https?:\/\/[^"]*moel\.go\.kr[^"]*view\.do"/g) || [];
const paramless = broken.filter((u) => !/[?&]bbs_seq=|\?news_seq=|\?lawSeq=/.test(u));
check('파라미터 없는 고용부 view.do 링크 0건', paramless.length === 0, paramless.join(' · '));

/* ------------------------------------------------------------ 3·4) AI 답변 */
/* 어떤 요청도 실제로 나가지 않는다 */
const fetchCalls = [];
let fetchBody = '';
global.fetch = async (url, opts) => {
  fetchCalls.push(String(url));
  if (opts && opts.body) fetchBody += String(opts.body);
  const body = JSON.stringify({ error: { message: 'stub — 오프라인 테스트' } });
  return { ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) };
};

const savedEnv = { ...process.env };
const setEnv = (obj) => { for (const [k, v] of Object.entries(obj)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
const restoreEnv = () => {
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  setEnv(savedEnv);
};

setEnv({
  GEMINI_API_KEY: undefined, GOOGLE_API_KEY: undefined, GROQ_API_KEY: undefined, OPENROUTER_API_KEY: undefined,
  HSE_AGENT_BASE: 'http://127.0.0.1:9', HSE_AGENT_DAILY_CAP: '100000'
});
const handler = require(path.join(ROOT, 'api/hse-agent.js'));

async function ask(question) {
  const req = {
    method: 'POST', body: { question }, headers: {}, query: {},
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

section('3) 차아염소산나트륨 시행일 — 내장엔진 답변');
const a1 = await ask('차아염소산나트륨 관련 조문 확인해서 시행일 찾아줘');
const text1 = JSON.stringify({ answer: a1.answer, chem: a1.chem, briefings: a1.briefings });
check('응답 ok', a1 && a1.ok === true);
check('화학물질 근거에 차아염소산나트륨', (a1.chem || []).some((c) => c.name === '차아염소산나트륨'), (a1.chem || []).map((c) => c.name).join(','));
const c1 = (a1.chem || [])[0] || {};
check('hwaryung.limitNote 전달', String((c1.hwaryung || {}).limitNote || '').includes('2028년 1월 1일'), String((c1.hwaryung || {}).limitNote || ''));
check('hwaryung.limitKinds 전달', ((c1.hwaryung || {}).limitKinds || []).length > 0, JSON.stringify((c1.hwaryung || {}).limitKinds || []));
check('hwaryung.note 전달', String((c1.hwaryung || {}).note || '').includes('2026-1-1354'), String((c1.hwaryung || {}).note || ''));
check('hwaryung.regNo = 2026-1-1354', (c1.hwaryung || {}).regNo === '2026-1-1354', String((c1.hwaryung || {}).regNo || ''));
check('답변에 시행일 2028년 1월 1일', text1.includes('2028년 1월 1일'));
check('답변에 고유번호 2026-1-1354', text1.includes('2026-1-1354'));
check('답변에 화학물질안전원고시 제2026-5호', text1.includes('화학물질안전원고시 제2026-5호'));
check('evidence.briefings 에 고시 브리핑(20260327-1)',
  (a1.briefings || []).some((b) => b.id === '20260327-1'), (a1.briefings || []).map((b) => b.id).join(','));
check('브리핑 링크가 원문(chemnavi) 주소',
  (a1.briefings || []).some((b) => /chemnavi|kreach|mcee|moel|law\.go\.kr/.test(String(b.url || ''))),
  (a1.briefings || []).map((b) => b.url).join(' · '));
check('시행일/유예 문구가 근거 줄에 표시',
  (a1.answer.bullets || []).some((x) => /시행일\/유예:\s*2028년 1월 1일/.test(x)),
  (a1.answer.bullets || []).find((x) => x.includes('시행일')) || '');

section('4) 화학물질 질문이 아닌 질문 — 회귀 없음');
const a2 = await ask('중대재해란?');
check('중대재해 정의 답변 유지', String(a2.answer.headline).includes('중대산업재해'));
check('중대재해 답변에 화학물질 카드 없음', (a2.chem || []).length === 0);
const a3 = await ask('황산 노출기준 알려줘');
const chemBriefs3 = (a3.briefings || []).filter((b) => /20260327|20261207|20261014|20260204/.test(b.id));
check('다른 물질(황산)에 차아염소산나트륨 고시 브리핑을 붙이지 않음', chemBriefs3.length === 0,
  chemBriefs3.map((b) => b.id).join(','));
check('황산 노출기준 답변 유지', String(a3.answer.headline).includes('TWA 0.2'));

section('5) LLM 근거(프롬프트)에 시행일·고유번호·브리핑 전달');
/* Gemini 호출을 가로채 프롬프트를 확인한다 — 실제 호출은 없다 */
fetchCalls.length = 0;
fetchBody = '';
setEnv({ GEMINI_API_KEY: 'test-key-not-real' });
global.fetch = async (url, opts) => {
  fetchCalls.push(String(url));
  if (opts && opts.body) fetchBody += String(opts.body);
  const body = JSON.stringify({ candidates: [{ content: { parts: [{ text: '테스트 응답입니다. 근거에 있는 값만 사용합니다. '.repeat(4) }] } }] });
  return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
};
const a4 = await ask('차아염소산나트륨 시행일 알려줘');
check('Gemini 호출 1회 이상', fetchCalls.some((u) => u.includes('generativelanguage')), String(fetchCalls.length));
check('프롬프트에 시행일 2028년 1월 1일', fetchBody.includes('2028년 1월 1일'));
check('프롬프트에 고유번호 2026-1-1354', fetchBody.includes('2026-1-1354'));
check('프롬프트에 고시 출처(제2026-5호)', fetchBody.includes('제2026-5호'));
check('프롬프트에 브리핑 근거 키', fetchBody.includes('브리핑'));
check('프롬프트에 내부 필드명(limitNote) 노출 없음', !fetchBody.includes('limitNote'));
check('프롬프트 화학물질 근거가 한국어 키(시행일_유예기간)', fetchBody.includes('시행일_유예기간'));
check('LLM 응답이 answer.markdown 으로 반영', String(a4.answer.markdown || '').includes('테스트 응답'));

restoreEnv();
console.log('\n---');
console.log(`RESULT: ${failed === 0 ? 'PASS' : 'FAIL'} (통과 ${passed} · 실패 ${failed})`);
if (failed) process.exitCode = 1;
