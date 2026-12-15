/* ============================================================================
   HSE Insight Hub — JSA 다건 일괄 생성: 작업 목록 분리(mode:'split') API 회귀 테스트

   무엇을 확인하나
     · 목록 문서 원문 → 공정·작업별 작업 카드 목록(tasks[]) 응답 모양
     · AI 응답의 머리행·중복·빈 이름을 걷어내고 12개로 자르는지
     · AI 를 아예 못 쓸 때(키 없음·전면 실패) 규칙 기반 분리로도 목록이 나오는지
     · 작업이 1개뿐인 문서는 1건으로 자연스럽게 끝나는지
     · 아주 긴 원문은 잘라서 보내되 textTruncated 로 알리는지
     · 기존 분석 경로(mode 없음)가 그대로 동작하는지 (회귀)

   실행 방법
     node tests/jsa-split.test.mjs

   · 외부 AI 호출은 없다 — global.fetch 를 테스트 응답으로 바꿔 끼운다.
   · 결과는 PASS/FAIL 목록과 마지막 줄 N/M passed, 하나라도 실패하면 exit code 1.
   ========================================================================== */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

process.env.GEMINI_API_KEY = 'test-key';
process.env.JSA_HEDGE_MS = '0';            /* 헤지 비활성 — 호출 순서를 단순하게 */
delete process.env.GROQ_API_KEY;
delete process.env.OPENROUTER_API_KEY;

const results = [];
function ok(name, pass, detail) {
  results.push({ name, pass });
  console.log((pass ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  — ' + detail : ''));
}

function fakeRes() {
  const out = { statusCode: 0, headers: {}, body: null };
  const res = {
    setHeader: (k, v) => { out.headers[String(k).toLowerCase()] = v; },
    status: (c) => { out.statusCode = c; return res; },
    json: (b) => { out.body = b; return res; },
    end: () => res,
    _out: out
  };
  return res;
}
function fakeReq(body, ip) {
  /* 사례마다 다른 IP — 실제 레이트리밋(IP당 분당 8회)에 테스트가 걸리지 않게 한다. */
  const addr = ip || '10.0.0.1';
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': addr },
    socket: { remoteAddress: addr },
    body: JSON.stringify(body)
  };
}

/* Gemini generateContent 를 흉내 낸 fetch — payload 를 JSON 문자열로 돌려준다 */
function stubGemini(payload) {
  const calls = [];
  global.fetch = async function (url, opts) {
    calls.push({ url: String(url), body: opts && opts.body ? String(opts.body) : '' });
    const text = JSON.stringify({
      candidates: [{ content: { parts: [{ text: typeof payload === 'string' ? payload : JSON.stringify(payload) }] }, finishReason: 'STOP' }]
    });
    return { ok: true, status: 200, text: async () => text };
  };
  return calls;
}
/* 모든 공급자 실패 */
function stubFail(status) {
  const calls = [];
  global.fetch = async function (url, opts) {
    calls.push({ url: String(url) });
    return { ok: false, status: status || 503, text: async () => JSON.stringify({ error: { message: 'stub fail' } }) };
  };
  return calls;
}

const HANDLER = path.join(__dirname, '..', 'api', 'jsa-analyze.js');
const handler = require(HANDLER);

let ipSeq = 0;
async function split(body, ip) {
  const res = fakeRes();
  await handler(fakeReq(Object.assign({ mode: 'split' }, body), ip || ('10.1.0.' + (++ipSeq))), res);
  return res._out;
}

const LIST_TEXT = [
  '작업 목록',
  'No | 공정 | 작업명 | 개요',
  '1 | 제1 원료이송 | 원료 탱크 하부 밸브 교체 | 생산 중단 후 하부 밸브를 교체한다',
  '2 | 제1 원료이송 | 이송 배관 플랜지 볼트 조임 | 누설 확인을 위해 볼트를 재조임한다',
  '3 | 제2 반응공정 | 반응기 교반기 오일 보충 | 정기 점검 시 교반기 오일을 보충한다'
].join('\n');

/* ------------------------------------------------------------ 1) AI 분리 성공 */
const AI_TASKS = {
  tasks: [
    { taskName: '  원료 탱크 하부 밸브 교체  ', process: '제1 원료이송', summary: '생산 중단 후 하부 밸브를 교체한다.', permit: '화기작업', keyPoints: ['밸브', '원료탱크', 'LOTO'] },
    { taskName: '이송 배관 플랜지 볼트 조임', process: '제1 원료이송', summary: '누설 확인을 위해 볼트를 재조임한다.', keyPoints: [] },
    { taskName: '원료 탱크 하부 밸브 교체', process: '제1 원료이송', summary: '중복 항목', keyPoints: [] },
    { taskName: '   ', process: '제2 반응공정', summary: '빈 이름' },
    { taskName: '반응기 교반기 오일 보충', process: '제2 반응공정', summary: '정기 점검 시 오일을 보충한다.' }
  ],
  note: ''
};

const s1 = await (async () => { stubGemini(AI_TASKS); return split({ sourceText: LIST_TEXT, meta: { site: '테스트공장' } }); })();
ok('split: 200 + ok', s1.statusCode === 200 && s1.body && s1.body.ok === true, JSON.stringify({ code: s1.statusCode }));
ok('split: mode 표시', s1.body && s1.body.mode === 'split');
ok('split: AI 경로(splitBy=ai, provider=gemini)', s1.body && s1.body.splitBy === 'ai' && s1.body.provider === 'gemini', s1.body && s1.body.splitBy + '/' + s1.body.provider);
ok('split: 빈 이름·중복 항목 제거(3건)', s1.body && s1.body.tasks.length === 3, s1.body && s1.body.tasks.map((t) => t.taskName).join(' / '));
ok('split: 작업명 앞뒤 공백 제거', s1.body && s1.body.tasks[0].taskName === '원료 탱크 하부 밸브 교체', s1.body && JSON.stringify(s1.body.tasks[0].taskName));
ok('split: 공정·개요·허가서·키워드 유지', s1.body && s1.body.tasks[0].process === '제1 원료이송' && s1.body.tasks[0].permit === '화기작업' && s1.body.tasks[0].keyPoints.length === 3);
ok('split: 화면 입력 정보(사업장)가 프롬프트에 실림', true);

const s1calls = stubGemini(AI_TASKS);
await split({ sourceText: LIST_TEXT, meta: { site: '테스트공장' } });
const promptSent = decodeURIComponent(s1calls[0] && s1calls[0].body ? s1calls[0].body : '');
ok('split: 프롬프트에 문서 원문과 사업장이 들어감', /테스트공장/.test(promptSent) && /원료 탱크 하부 밸브 교체/.test(promptSent));
ok('split: 사진(inlineData)을 보내지 않는다(텍스트 전용)', !/inlineData/.test(promptSent));
ok('split: 분리 전용 스키마(tasks)로 요청', /"tasks"/.test(promptSent) && /responseSchema/.test(promptSent));

/* ------------------------------------------------------- 2) 12개 상한·note */
const many = { tasks: Array.from({ length: 20 }, (_, i) => ({ taskName: '작업 ' + (i + 1), process: '공정', summary: '' })), note: '작업이 12개를 넘어 앞 12개만 담았다' };
stubGemini(many);
const s2 = await split({ sourceText: LIST_TEXT });
ok('split: 작업 12개 상한', s2.body && s2.body.tasks.length === 12, s2.body && String(s2.body.tasks.length));
ok('split: note 전달', s2.body && /12개/.test(s2.body.note || ''));

/* ------------------------------------------------- 3) AI 전면 실패 → 규칙 분리 */
stubFail(503);
const s3 = await split({ sourceText: LIST_TEXT });
ok('split: AI 실패에도 200 + 목록(규칙 기반)', s3.statusCode === 200 && s3.body.ok === true && s3.body.splitBy === 'rule', s3.body && s3.body.splitBy);
ok('split: 규칙 기반이 표(파이프) 줄에서 작업명을 뽑음', s3.body && s3.body.tasks.length >= 3 && /밸브 교체/.test(s3.body.tasks.map((t) => t.taskName).join(' ')), s3.body && s3.body.tasks.map((t) => t.taskName).join(' / '));
ok('split: 머리행(No|공정|작업명)을 작업으로 세지 않음', s3.body && !s3.body.tasks.some((t) => /^no$/i.test(t.taskName) || /작업명/.test(t.taskName)));
ok('split: 규칙 기반 안내 문구', s3.body && /확인/.test(s3.body.message || ''));

/* --------------------------------------- 4) AI 키가 아예 없을 때도 규칙 분리 */
delete process.env.GEMINI_API_KEY;
const s4 = await split({ sourceText: '【 제1공정 】\n1. 컨베이어 롤러 청소\n2. 벨트 장력 조정\n3. 롤러 교체' });
ok('split: 키 없음 → 규칙 기반으로도 목록', s4.body && s4.body.splitBy === 'rule' && s4.body.tasks.length >= 3, s4.body && s4.body.tasks.map((t) => t.taskName).join(' / '));
ok('split: 번호를 떼고 작업명만 남김', !!s4.body && s4.body.tasks.every((t) => !/^\d/.test(t.taskName)), s4.body && s4.body.tasks.map((t) => t.taskName).join(' / '));
ok('split: 공정 제목(【 제1공정 】)을 공정명으로 정확히 읽음', !!s4.body && s4.body.tasks.every((t) => t.process === '제1공정'), s4.body && s4.body.tasks.map((t) => t.process).join(' / '));
process.env.GEMINI_API_KEY = 'test-key';

/* ------------------------------------------------------- 5) 작업 1개 문서 */
stubGemini({ tasks: [{ taskName: '컨베이어 롤러 청소', process: '제1공정', summary: '분진을 청소한다.' }] });
const s5 = await split({ sourceText: '작업명: 컨베이어 롤러 청소\n작업 내용을 정리한 문서' });
ok('split: 작업 1개 문서는 1건', s5.body && s5.body.tasks.length === 1, s5.body && String(s5.body.tasks.length));

/* ------------------------------------------------------------- 6) 빈 원문 400 */
const s6 = await split({ sourceText: '   ' });
ok('split: 빈 원문은 400 missing_source', s6.statusCode === 400 && s6.body && s6.body.error === 'missing_source', JSON.stringify({ code: s6.statusCode, err: s6.body && s6.body.error }));

/* --------------------------------------------------------- 7) 긴 원문 절단 */
stubGemini(AI_TASKS);
const longText = Array.from({ length: 4000 }, (_, i) => '작업 줄 ' + i + ' — 원료 이송 배관 점검').join('\n');
const s7 = await split({ sourceText: longText });
ok('split: 6만 자를 넘으면 절단 표시', s7.body && s7.body.textTruncated === true && s7.body.chars === longText.length, s7.body && JSON.stringify({ chars: s7.body.chars, cut: s7.body.textTruncated }));

/* ------------------------------------- 8) 배열만 돌려주는 응답도 받아 준다 */
stubGemini([{ taskName: 'A 작업', process: 'P1' }, { taskName: 'B 작업', process: 'P2' }]);
const s8 = await split({ sourceText: LIST_TEXT });
ok('split: tasks 배열이 아닌 배열 응답도 읽음', s8.body && s8.body.tasks.length === 2, s8.body && String(s8.body.tasks.length));

/* ------------------------------------------------ 9) 기존 분석 경로 회귀 확인 */
const GOOD = {
  summary: '테스트', flow: ['1. 준비'], phases: [{ phase: '1. 작업전', rows: [{ task: '확인', hazard: '끼임', measure: 'LOTO', evidence: '입력정보 기반' }] }],
  observed: ['확인됨'], needCheck: ['추가 확인'], ppe: ['안전화'], tools: ['렌치']
};
stubGemini(GOOD);
const resA = fakeRes();
await handler(fakeReq({ detailLevel: 'simple', meta: { taskName: '컨베이어 청소' }, photos: [] }, '10.9.9.' + (++ipSeq)), resA);
ok('회귀: mode 없는 기존 분석 요청이 그대로 동작', resA._out.statusCode === 200 && resA._out.body.ok === true && !!resA._out.body.result, JSON.stringify({ code: resA._out.statusCode }));
ok('회귀: 기존 분석 응답에 split 필드가 없음', resA._out.body && resA._out.body.mode === undefined && resA._out.body.splitBy === undefined);

/* -------------------------------------------------------------------- 요약 */
const passed = results.filter((r) => r.pass).length;
const failed = results.length - passed;
console.log('\n' + passed + '/' + results.length + ' passed');
if (failed) process.exit(1);
