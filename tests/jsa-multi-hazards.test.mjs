/* ============================================================================
   HSE Insight Hub — JSA 복수 위험요소·안전대책 API 회귀 테스트

   무엇을 확인하나 (서버 응답 정규화)
     · 상세 버전이 한 작업 내용(rows[])에 hazards 쌍을 여러 개 담아도
       화면·저장·PDF 가 읽는 모양(hazard/measure 첫 쌍 + hazards 배열)으로 정리되는지
     · 예전 모양(단일 hazard/measure)만 오는 응답도 그대로 한 쌍으로 읽는지
     · 빈 쌍·공백만 있는 쌍은 버리고, 쌍이 없으면 빈 한 쌍으로 채우는지
     · 상세 버전의 행 수 상한이 13줄·1쪽에 맞춰져 있지 않은지(16행까지 통과)
     · 업그레이드 API 도 같은 모양(hazards [{hazard, control}])으로 정리하는지

   실행 방법
     node tests/jsa-multi-hazards.test.mjs

   · 외부 AI 호출은 없다 — global.fetch 를 테스트용 응답으로 바꿔 끼운다.
   · 결과는 PASS/FAIL 목록과 마지막 줄 N/M passed, 하나라도 실패하면 exit code 1.
   ========================================================================== */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
/* SEC-05A — 합성 로그인 토큰·등급 스텁(실제 키·사용자 아님) */
const GuardAuth = require(path.join(__dirname, 'helpers/sec05a-test-auth.cjs'));
GuardAuth.installEnv();

process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'test-key';
process.env.JSA_HEDGE_MS = process.env.JSA_HEDGE_MS || '0';   /* 헤지 비활성 — 한 번만 호출 */

const results = [];
function ok(name, pass, detail) {
  results.push({ name, pass });
  console.log((pass ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  — ' + detail : ''));
}

/* --- 최소 응답 객체 (Express/Vercel 스타일) --- */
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
function fakeReq(body) {
  return {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.1' }, GuardAuth.authHeader()),
    socket: { remoteAddress: '127.0.0.1' },
    body: JSON.stringify(body)
  };
}

/* --- Gemini 응답을 흉내 낸 fetch --- */
function stubFetch(payload) {
  const calls = [];
  global.fetch = async function (url, opts) {
    calls.push({ url: String(url), body: opts && opts.body ? String(opts.body) : '' });
    const text = JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] }, finishReason: 'STOP' }]
    });
    return { ok: true, status: 200, text: async () => text };
  };
  return calls;
}

const ANALYZE = path.join(__dirname, '..', 'api', 'jsa-analyze.js');
const UPGRADE = path.join(__dirname, '..', 'api', 'jsa-upgrade.js');

const analyze = require(ANALYZE);
const upgrade = require(UPGRADE);
GuardAuth.installRoleResolver(require(path.join(__dirname, '..', 'api', '_guard.js')), 'member');

/* ---------------------------------------------------------------- 1) 분석 */
const MODEL_ROWS = {
  summary: '테스트 작업개요',
  flow: ['1. 준비', '2. 작업', '3. 정리'],
  phases: [
    {
      phase: '1. 작업전',
      rows: [
        /* 새 모양: 한 작업 내용에 위험요소 3쌍 */
        {
          task: '작업장소 및 주변 지형 확인',
          hazards: [
            { hazard: '안전난간 미설치로 인한 추락', measure: '안전난간 및 방망 설치' },
            { hazard: '지반 침하로 인한 전도', measure: '받침 철판으로 수평 유지' },
            { hazard: '통행 차량 접촉', measure: '바리케이드 설치' }
          ],
          evidence: '입력정보 기반'
        },
        /* 빈 쌍 섞임 — 버려야 한다 */
        {
          task: '보호구 점검',
          hazards: [{ hazard: '', measure: '' }, { hazard: '보호구 미착용', measure: '안전대 체결 확인' }],
          evidence: '입력정보 기반'
        },
        /* 예전 모양(단일 쌍) — 한 쌍으로 읽어야 한다 */
        { task: '자재 배치', hazard: '자재 전도', measure: '지정 위치 보관', evidence: '입력정보 기반' },
        /* 쌍이 아예 없음 — 빈 한 쌍으로 채운다 */
        { task: '작업 허가서 확인', evidence: '입력정보 기반' }
      ]
    },
    {
      phase: '2. 작업시',
      rows: [
        {
          task: '비계 파이프 인양',
          hazards: [
            { hazard: '중량물 낙하', measure: '2인 1조·인양 로프' },
            { hazard: '흔들림 협착', measure: '유도 로프' }
          ],
          evidence: 'IMG_1.jpg'
        }
      ]
    },
    { phase: '3. 작업종료 후', rows: [{ task: '자재 정리', hazards: [{ hazard: '전도', measure: '보관함 이동' }], evidence: '' }] }
  ],
  observed: ['발판 주변 난간 미설치'],
  needCheck: ['LOTO 적용 확인'],
  ppe: ['안전모'],
  tools: ['클램프']
};

(async function run() {
  const calls = stubFetch(MODEL_ROWS);
  const res = fakeRes();
  await analyze(fakeReq({ detailLevel: 'detailed', meta: { taskName: '비계 작업' } }), res);

  const out = res._out;
  const result = out.body && out.body.result;
  ok('분석: 200 응답', out.statusCode === 200 && !!result, 'status=' + out.statusCode);
  const rows = result ? result.phases[0].rows : [];
  ok('분석: 작업 내용별 위험요소 3쌍 유지', rows[0] && rows[0].hazards && rows[0].hazards.length === 3,
    rows[0] ? JSON.stringify(rows[0].hazards.map((h) => h.hazard)) : 'no row');
  ok('분석: 첫 쌍이 예전 필드(hazard/measure)에도 그대로',
    rows[0] && rows[0].hazard === '안전난간 미설치로 인한 추락' && rows[0].measure === '안전난간 및 방망 설치',
    rows[0] ? rows[0].hazard : 'no row');
  ok('분석: 빈 쌍은 버리고 값 있는 쌍만 남김',
    rows[1] && rows[1].hazards.length === 1 && rows[1].hazards[0].hazard === '보호구 미착용',
    rows[1] ? JSON.stringify(rows[1].hazards) : 'no row');
  ok('분석: 예전 모양(단일 hazard/measure)도 한 쌍으로 읽음',
    rows[2] && rows[2].hazards.length === 1 && rows[2].hazards[0].measure === '지정 위치 보관',
    rows[2] ? JSON.stringify(rows[2].hazards) : 'no row');
  ok('분석: 쌍이 없는 행은 빈 한 쌍으로 채움',
    rows[3] && rows[3].hazards.length === 1 && rows[3].hazards[0].hazard === '',
    rows[3] ? JSON.stringify(rows[3].hazards) : 'no row');
  ok('분석: 단계별 위험요소 쌍 수가 그대로', result &&
    result.phases.map((p) => p.rows.reduce((n, r) => n + r.hazards.length, 0)).join(',') === '6,2,1',
    result ? result.phases.map((p) => p.rows.length).join(',') : '-');
  ok('분석: 요청 본문에 사진이 없어도 작업명으로 진행', calls.length >= 1, 'fetch=' + calls.length);
  ok('분석: 프롬프트에 hazards 지시가 들어 있음',
    calls.length >= 1 && /hazards/.test(calls[0].body), calls.length ? calls[0].body.slice(0, 60) : '-');

  /* 2) 행 수 상한 — 13줄에 맞춰 자르지 않는다(상세 16행까지 유지) */
  const many = JSON.parse(JSON.stringify(MODEL_ROWS));
  many.phases[0].rows = Array.from({ length: 20 }, (_, i) => ({
    task: '작업 ' + (i + 1),
    hazards: [{ hazard: '위험 ' + (i + 1), measure: '대책 ' + (i + 1) }],
    evidence: '입력정보 기반'
  }));
  stubFetch(many);
  const res2 = fakeRes();
  await analyze(fakeReq({ detailLevel: 'detailed', meta: { taskName: '행 수 시험' } }), res2);
  const rows2 = res2._out.body && res2._out.body.result ? res2._out.body.result.phases[0].rows : [];
  ok('분석: 상세 버전은 13/16줄에 맞춰 자르지 않음(20행 전부 유지)', rows2.length === 20 && rows2.every((r,i)=>r.hazards.some(h=>h.hazard==='위험 '+(i+1))), 'rows=' + rows2.length);

  /* 3) 업그레이드 API — 같은 모양(hazards [{hazard, control}]) */
  const UP = {
    diagnosis: { summary: '진단', missingSteps: [], weakHazards: [], weakControls: [], improvements: [] },
    upgraded: {
      meta: { docTitle: '기존 문서 작업', processName: '공정', equipment: '설비', ppe: ['안전모'], tools: ['공구'], jobSummary: '개요' },
      flowSteps: ['1. 준비', '2. 작업'],
      items: [
        {
          phase: '1. 작업전',
          work: '작업장 확인',
          hazards: [
            { hazard: '추락 위험', control: '안전난간 설치' },
            { hazard: '전도 위험', control: '받침 철판' }
          ],
          evidence: '기존 문서',
          needCheck: false
        },
        { phase: '2. 작업시', work: '자재 인양', hazard: '낙하', control: '인양 로프', evidence: '기존 문서', needCheck: false }
      ]
    }
  };
  stubFetch(UP);
  const res3 = fakeRes();
  await upgrade(fakeReq({
    detailLevel: 'detailed',
    text: '기존 JSA 문서 본문이다. 1. 작업전 — 작업장 확인 및 주변 정리 상태 점검. 2. 작업시 — 자재 인양 및 거치 작업 수행. 3. 작업종료 후 — 공구 회수와 현장 정돈.',
    meta: { docTitle: '기존 문서 작업' }
  }), res3);
  const upBody = res3._out.body || {};
  /* 응답 모양: { ok, result: { diagnosis, upgraded } } */
  const up = (upBody.result && upBody.result.upgraded) || upBody.upgraded;
  const upRows = up && up.items ? up.items[0].rows : [];
  ok('업그레이드: 200 응답', res3._out.statusCode === 200 && !!up,
    'status=' + res3._out.statusCode + ' keys=' + Object.keys(upBody).join(','));
  ok('업그레이드: 한 작업의 위험요소 2쌍 유지', upRows[0] && upRows[0].hazards && upRows[0].hazards.length === 2,
    upRows[0] ? JSON.stringify(upRows[0].hazards) : 'no row');
  ok('업그레이드: 첫 쌍이 예전 필드(hazard/control)에도 그대로',
    upRows[0] && upRows[0].hazard === '추락 위험' && upRows[0].control === '안전난간 설치',
    upRows[0] ? upRows[0].hazard + '/' + upRows[0].control : 'no row');
  const upRows2 = up && up.items && up.items[1] ? up.items[1].rows : [];
  ok('업그레이드: 예전 모양(단일 hazard/control)도 한 쌍으로 읽음',
    upRows2[0] && upRows2[0].hazards.length === 1 && upRows2[0].hazards[0].control === '인양 로프',
    upRows2[0] ? JSON.stringify(upRows2[0].hazards) : 'no row');

  const failed = results.filter((r) => !r.pass);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
  if (failed.length) {
    console.log('FAILED: ' + failed.map((f) => f.name).join(' | '));
    process.exit(1);
  }
})().catch((e) => {
  console.log('FAIL  예외: ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
