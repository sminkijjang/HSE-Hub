/* ============================================================================
   HSE Insight Hub — 「평가 방식 · 회사 표준 분석 · 평가표」 회귀 테스트 (2026-12-17)

   무엇을 확인하나
     · 기본은 JSA — 지금까지의 3단계 분석표·미리보기가 그대로 동작한다(기존 기능 보존)
     · KOSHA 공식 프리셋(3×3 빈도×강도 · 체크리스트 적정/보완 · 3단계 판단법 상·중·하) 기본 탑재와 「KOSHA 공식 기준 (안내서)」 표시
     · 회사 표준 문서 업로드 → 규칙 카드(기법·척도·등급·미확인 항목) → 회사 기준으로 덮어쓰기 · KOSHA 공식 기준으로 초기화
     · 분석 요청 본문에 KOSHA 평가 규칙(eval)이 실려 나가는지
     · 평가표 생성·칸 수정 → 위험도·등급 재계산, PC 표 / 모바일 카드(가로 잘림 0)
     · 점수·판정·위험성 수준 열이 있는 「내 양식」 업로드 → 열 인식 · 채움
     · 저장 — 게스트(브라우저) / 로그인인데 계정 DB 표가 없을 때의 자동 대체

   실행
     PLAYWRIGHT_CORE=… PW_EXE=… node tests/jsa-eval.test.mjs
     (준비물은 tests/README.md 와 같다. 외부 AI 호출은 하지 않고 /api/* 를 가로챈다.)
   ========================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.JSA_EVAL_SHOTS || path.join(ROOT, 'deliverables', 'pr55-kosha', 'screens');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.xlsx': 'application/octet-stream'
};

function startServer() {
  const server = http.createServer((req, res) => {
    let rel;
    try { rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch (e) { rel = '/'; }
    if (rel === '/') rel = '/index.html';
    const fp = path.join(ROOT, rel);
    if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(fp, (err, data) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function loadPlaywright() {
  const cands = [];
  if (process.env.PLAYWRIGHT_CORE) cands.push(process.env.PLAYWRIGHT_CORE);
  cands.push('playwright-core');
  for (const c of cands) { try { return await import(c); } catch (e) { /* next */ } }
  throw new Error('playwright-core 를 찾지 못했습니다 — PLAYWRIGHT_CORE 로 지정하세요.');
}

/* ------------------------------------------------------------------ 모의 응답 */
const STD_TEXT = [
  '위험성평가 지침 (표준)',
  '',
  '3.2 평가기법',
  '당사는 빈도(가능성) 4단계 × 강도(중대성) 5단계의 위험성평가 기법을 적용한다.',
  '위험도 = 빈도 × 강도 로 산정한다.',
  '',
  '표 2. 빈도(가능성) 척도',
  '1  상상 불가',
  '2  가능성 낮음',
  '3  가능',
  '4  충분히 가능',
  '',
  '표 3. 강도(중대성) 척도',
  '1  응급조치',
  '2  휴업',
  '3  중상',
  '4  사망',
  '5  다수 사망',
  '',
  '4.1 등급 기준',
  '1~4점 낮음, 5~8점 중간, 9~12점 높음, 13~20점 매우 높음',
  '12점 초과는 즉시 개선한다.',
  '',
  '5. 잔여위험',
  '감소대책을 수립한 뒤 잔여위험을 다시 평가하여 기록한다.',
  '',
  '평가표 열: 구분 | 작업내용 | 위험요인 | 가능성 | 중대성 | 위험도 | 등급 | 감소대책 | 잔여위험'
].join('\n');

const STD_RESULT = {
  ok: true, provider: 'gemini', model: 'stub-standard',
  rules: {
    technique: { key: 'freq_sev', name: '빈도×강도 (4×5)', source: '3.2 평가기법' },
    freq: { label: '가능성', items: [{ label: '1', desc: '상상 불가' }, { label: '2', desc: '가능성 낮음' }, { label: '3', desc: '가능' }, { label: '4', desc: '충분히 가능' }], source: '표 2' },
    sev: { label: '중대성', items: [{ label: '1', desc: '응급조치' }, { label: '2', desc: '휴업' }, { label: '3', desc: '중상' }, { label: '4', desc: '사망' }, { label: '5', desc: '다수 사망' }], source: '표 3' },
    formula: '빈도×강도',
    grades: [
      { label: '낮음', min: '1', max: '4', action: '현 상태 유지' },
      { label: '중간', min: '5', max: '8', action: '개선 검토' },
      { label: '높음', min: '9', max: '12', action: '개선 계획 수립' },
      { label: '매우 높음', min: '13', max: '20', action: '즉시 작업 중지' }
    ],
    cutoff: '12점 초과는 즉시 개선', residual: true,
    columns: ['구분', '작업내용', '위험요인', '가능성', '중대성', '위험도', '등급', '감소대책', '잔여위험'],
    columnKeys: [
      { header: '구분', key: 'phase' }, { header: '작업내용', key: 'task' }, { header: '위험요인', key: 'hazard' },
      { header: '가능성', key: 'freq' }, { header: '중대성', key: 'sev' }, { header: '위험도', key: 'score' },
      { header: '등급', key: 'grade' }, { header: '감소대책', key: 'measure' }, { header: '잔여위험', key: 'residual' }
    ],
    notes: [], missing: ['감소대책 우선순위 표기']
  },
  headings: []
};

const ANALYSIS_JSA = {
  ok: true, provider: 'gemini', model: 'stub-jsa', detailLevel: 'simple', ms: 900, sourceType: 'photo', evaluation: null,
  result: {
    summary: '컨베이어 롤러 청소 작업', flow: ['1. 작업허가 확인', '2. LOTO', '3. 방호덮개 해체', '4. 청소', '5. 복구'],
    phases: [
      { phase: '1. 작업전', rows: [{ task: '작업허가서 확인 및 LOTO', evidence: '입력정보 기반', hazards: [{ hazard: '전원 차단 미확인 시 협착', measure: 'LOTO 후 무전압 확인' }] }] },
      { phase: '2. 작업시', rows: [{ task: '방호덮개 해체 후 롤러 청소', evidence: 'IMG_1.jpg', hazards: [{ hazard: '회전 롤러에 손이 말려 협착', measure: '정지 확인 후 청소' }, { hazard: '분진 비산', measure: '방진마스크' }] }] },
      { phase: '3. 작업종료 후', rows: [{ task: '방호덮개 복구', evidence: '입력정보 기반', hazards: [{ hazard: '체결 누락 재가동', measure: '볼트 4개 확인' }] }] }
    ],
    observed: [], needCheck: [], ppe: [], tools: []
  }
};

const ANALYSIS_EVAL = JSON.parse(JSON.stringify(ANALYSIS_JSA));
ANALYSIS_EVAL.evaluation = { kind: 'freq_sev', name: '빈도×강도 (4×5)', formula: '빈도×강도', cutoff: '12점 초과는 즉시 개선', residual: true };
ANALYSIS_EVAL.result.phases[0].rows[0].hazards[0].freq = '2';
ANALYSIS_EVAL.result.phases[0].rows[0].hazards[0].sev = '4';
ANALYSIS_EVAL.result.phases[1].rows[0].hazards[0].freq = '3';
ANALYSIS_EVAL.result.phases[1].rows[0].hazards[0].sev = '4';
ANALYSIS_EVAL.result.phases[1].rows[0].hazards[1].freq = '3';
ANALYSIS_EVAL.result.phases[1].rows[0].hazards[1].sev = '2';
ANALYSIS_EVAL.result.phases[2].rows[0].hazards[0].freq = '1';
ANALYSIS_EVAL.result.phases[2].rows[0].hazards[0].sev = '5';

/* KOSHA 빈도×강도법 3×3 — 2×3=6 보통, 3×3=9 높음, 1×2=2 낮음, 2×2=4 보통 */
const ANALYSIS_KOSHA = JSON.parse(JSON.stringify(ANALYSIS_JSA));
ANALYSIS_KOSHA.evaluation = { kind: 'freq_sev', name: 'KOSHA 빈도×강도법 (3×3)', formula: '빈도 × 강도', cutoff: '3 이하 허용 / 4~9 감소대책 수립', residual: null, kosha: true };
ANALYSIS_KOSHA.result.phases[0].rows[0].hazards[0].freq = '2';
ANALYSIS_KOSHA.result.phases[0].rows[0].hazards[0].sev = '3';
ANALYSIS_KOSHA.result.phases[1].rows[0].hazards[0].freq = '3';
ANALYSIS_KOSHA.result.phases[1].rows[0].hazards[0].sev = '3';
ANALYSIS_KOSHA.result.phases[1].rows[0].hazards[1].freq = '1';
ANALYSIS_KOSHA.result.phases[1].rows[0].hazards[1].sev = '2';
ANALYSIS_KOSHA.result.phases[2].rows[0].hazards[0].freq = '2';
ANALYSIS_KOSHA.result.phases[2].rows[0].hazards[0].sev = '2';

/* KOSHA 체크리스트법 — 판정 적정(○) / 보완(×) */
const ANALYSIS_CHECK = JSON.parse(JSON.stringify(ANALYSIS_JSA));
ANALYSIS_CHECK.evaluation = { kind: 'checklist', name: 'KOSHA 체크리스트법 (적정/보완)', formula: '', cutoff: '보완(×) 시 개선대책 수립', residual: null, kosha: true };
ANALYSIS_CHECK.result.phases[0].rows[0].hazards[0].check = '적정';
ANALYSIS_CHECK.result.phases[1].rows[0].hazards[0].check = '보완';
ANALYSIS_CHECK.result.phases[1].rows[0].hazards[1].check = '적정';
ANALYSIS_CHECK.result.phases[2].rows[0].hazards[0].check = '보완';

/* KOSHA 위험성 수준 3단계 판단법 — 상·중·하 */
const ANALYSIS_LEVEL3 = JSON.parse(JSON.stringify(ANALYSIS_JSA));
ANALYSIS_LEVEL3.evaluation = { kind: 'level3', name: 'KOSHA 위험성 수준 3단계 판단법 (상·중·하)', formula: '', cutoff: '', residual: null, kosha: true };
ANALYSIS_LEVEL3.result.phases[0].rows[0].hazards[0].grade = '중';
ANALYSIS_LEVEL3.result.phases[1].rows[0].hazards[0].grade = '상';
ANALYSIS_LEVEL3.result.phases[1].rows[0].hazards[1].grade = '하';
ANALYSIS_LEVEL3.result.phases[2].rows[0].hazards[0].grade = '중';

/* ------------------------------------------------------------------ 검사 도구 */
let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, detail) {
  if (cond) { pass++; console.log('PASS  ' + label + (detail !== undefined ? '  — ' + JSON.stringify(detail) : '')); }
  else { fail++; failures.push(label); console.log('FAIL  ' + label + (detail !== undefined ? '  — ' + JSON.stringify(detail) : '')); }
}
function eq(a, b, label) { ok(JSON.stringify(a) === JSON.stringify(b), label, a); }

async function newPage(browser, viewport, routes) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  /* Issue #34: 평가 방식·상세정보·일괄 입력은 첫 화면에서 접혀 있다 — 이 시험은 펼쳐 둔다 */
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      ['secInput', 'batchDetails', 'redactDetails'].forEach((id) => { const d = document.getElementById(id); if (d) d.open = true; });
    });
  });
  const bodies = [];
  await page.route('**/api/jsa-standard-analyze', async (route) => {
    bodies.push({ url: 'standard', body: JSON.parse(route.request().postData() || '{}') });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify((routes && routes.standard) || STD_RESULT) });
  });
  await page.route('**/api/jsa-analyze', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    bodies.push({ url: 'analyze', body: body });
    const stub = (routes && routes.analyze) || (body.eval ? ANALYSIS_EVAL : ANALYSIS_JSA);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stub) });
  });
  return { ctx, page, errors, bodies };
}

const u = (port) => 'http://127.0.0.1:' + port + '/jsa.html?test=1';

/* 화면 캡처 — 고정 머리글·하단 바·토스트·플로팅 버튼은 그림에서 잠시 감춘다
   (긴 요소를 찍으면 그 고정 요소가 사진 가운데에 겹쳐 찍힌다) */
async function shot(page, sel, file) {
  const style = await page.addStyleTag({
    content: '.uh-header,[data-hb-header],#hbBackBar,.hb-floatback,.hb-totop,#scrollTopBtn,#uhAiBtn,#hseAgentFab,.hb-ai-fab,#toast,.uh-drawer{display:none!important}'
  }).catch(() => null);
  await page.locator(sel).screenshot({ path: file }).catch(async () => {
    await page.screenshot({ path: file });
  });
  if (style) await style.evaluate((el) => el.remove()).catch(() => {});
}

/* 평가표 칸 값 읽기·고치기 — PC 표의 빈도·강도·판정·등급은 드롭다운(select)이다 */
async function deskRows(page) {
  return await page.evaluate(() => Array.from(document.querySelectorAll('#evalResultWrap .ev-desk tbody tr')).map((tr) => {
    const o = {};
    tr.querySelectorAll('td[data-field]').forEach((td) => {
      const s = td.querySelector('select');
      o[td.getAttribute('data-field')] = s ? s.value : (td.textContent || '').replace(/\s+/g, ' ').trim();
    });
    return o;
  }));
}
async function pickDesk(page, sel, val, idx) {
  return await page.evaluate(({ q, val, idx }) => {
    const el = document.querySelectorAll(q)[idx || 0];
    const s = el && (el.tagName === 'SELECT' ? el : el.querySelector('select'));
    if (!s) return false;
    s.focus(); s.value = val; s.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, { q: sel, val, idx: idx || 0 });
}

/* ================================================================== 실행 */
const server = await startServer();
const port = server.address().port;
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ executablePath: process.env.PW_EXE || undefined });
fs.mkdirSync(SHOTS, { recursive: true });

try {
  /* ---------------------------------------------------------------- 1. 기본 JSA */
  console.log('\n[1] 기본은 JSA — 기존 동작 보존');
  {
    const { ctx, page, errors, bodies } = await newPage(browser, { width: 1440, height: 900 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    eq(await page.locator('#evalMethodSelect [data-eval]').count(), 4, '평가 방식 버튼 4개(JSA·빈도×강도·4M·체크리스트)');
    eq(await page.locator('#evalMethodSelect [aria-checked="true"]').getAttribute('data-eval'), 'jsa', '처음 열면 JSA 가 선택되어 있음');
    ok(await page.locator('#evalResultCard').isHidden(), '평가표 카드는 JSA 에서 보이지 않음');
    ok(await page.locator('#evalStdRules').isHidden(), '회사 표준 카드도 비어 있음(올리기 전)');
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1200);
    ok(bodies.some((b) => b.url === 'analyze' && !b.body.eval), 'JSA 분석 요청에는 eval 규칙이 실리지 않음');
    const head = await page.locator('#previewInner .jsa-analysis thead th').allInnerTexts();
    eq(head.map((s) => s.replace(/\s/g, '')), ['', '구분', '작업내용', '위험요소', '안전대책'], '표준 12열 미리보기 머리행 그대로');
    ok(await page.locator('#evalResultCard').isHidden(), 'JSA 결과에서도 평가표 카드는 숨김');
    eq(errors.length, 0, '콘솔 오류 0');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(overflow <= 0, 'PC 1440px 가로 넘침 없음', overflow);
    await shot(page, '#evalBox', path.join(SHOTS, 'pc-1440-1-default-jsa.png'));
    await ctx.close();
  }

  /* --------------------------------------------------------- 2. 평가 방식 전환 */
  console.log('\n[2] 평가 방식 전환 — KOSHA 공식 프리셋(3×3 · 체크리스트 · 3단계)');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    const labels = await page.locator('#evalMethodSelect .mode-name').allInnerTexts();
    ok(labels.some((t) => /KOSHA 빈도×강도법 \(3×3\)/.test(t)) && labels.some((t) => /KOSHA 체크리스트법/.test(t)) && labels.some((t) => /KOSHA 3단계 판단법/.test(t)),
      '평가 방식 카드에 KOSHA 프리셋 3종이 보임', labels.map((s) => s.replace(/\s+/g, ' ')));
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(300);
    eq(await page.locator('#evalMethodSelect [aria-checked="true"]').getAttribute('data-eval'), 'freq_sev', '빈도×강도로 전환');
    const active = await page.locator('#evalActiveRow').innerText();
    ok(/KOSHA 공식 기준 \(안내서\)/.test(active), '기본 프리셋에 「KOSHA 공식 기준 (안내서)」 배지가 붙는다', active.split('\n').slice(0, 2));
    ok(!/예시 기준/.test(active), '더 이상 「예시 기준」이 아니다');
    ok(/KOSHA 빈도×강도법 \(3×3\)/.test(active) && /계산식 빈도 × 강도/.test(active), '기법 이름·계산식이 KOSHA 기준 그대로', active.split('\n')[0]);
    ok(/안전보건공단\(KOSHA\) 위험성평가 안내서 · 고용노동부고시 제2026-73호/.test(active), '출처 표기(안내서·고시)');
    ok(/빈도\(가능성\) 3단계 · 강도\(중대성\) 3단계/.test(active), '빈도·강도 각 3단계');
    ok(/3 이하 허용 \/ 4~9 감소대책 수립/.test(active), '허용 기준(3 이하 허용 / 4~9 감소대책 수립)');
    ok(await page.locator('#evalStdRules').isVisible(), '규칙 카드가 열려 보임');
    const card = await page.locator('#evalStdRules').innerText();
    ok(/등급 기준 3단계/.test(card), '등급 기준 3단계 표시');
    ok(/\[1~3\] 낮음 → 허용 가능 · 현재 조치 유지/.test(card) && /\[4~6\] 보통 → 감소대책 수립·개선/.test(card) && /\[7~9\] 높음 → 즉시 감소대책 수립·실행/.test(card), '등급 구간·조치가 KOSHA 안내서 그대로', card.match(/등급 기준[\s\S]{0,120}/));
    ok(/3개월에 1회 정도/.test(card) && /1주일에 1회 정도/.test(card) && /1일에 1회 정도/.test(card), '빈도 단계 설명(3개월/1주일/1일)');
    ok(/비치료/.test(card) && /휴업 필요/.test(card) && /사망·장애 발생/.test(card), '강도 단계 설명(소/중/대)');
    await shot(page, '#evalBox', path.join(SHOTS, 'pc-1440-kosha-default-rules.png'));
    ok(await page.locator('#evalEditToggle').isVisible(), '「규칙 직접 입력·수정」 버튼이 함께 제공됨');
    await page.locator('#evalEditToggle').click();
    await page.waitForTimeout(200);
    ok(await page.locator('#evFreq').isVisible() && await page.locator('#evGrades').isVisible(), '직접 입력 상자에 척도·등급 칸이 열림');
    ok((await page.locator('#evFreq').inputValue()).split('\n').length === 3, '빈도 단계 상자가 3줄');
    ok(/보통\|4\|6\|감소대책 수립·개선/.test(await page.locator('#evGrades').inputValue()), '등급 기준 값이 KOSHA 기준과 같다');
    const payload = await page.evaluate(() => window.JSAEval.payload());
    ok(payload && payload.kind === 'freq_sev' && payload.kosha === true && payload.freq.items.length === 3 && payload.sev.items.length === 3 && payload.grades.length === 3,
      '분석에 실을 규칙(payload)에 KOSHA 3×3 기준이 담김', payload && payload.formula);
    eq(payload && payload.freq.items.map((i) => i.label), ['1', '2', '3'], '빈도 단계 표기 1·2·3');
    eq(payload && payload.sev.items.map((i) => i.label), ['1', '2', '3'], '강도 단계 표기 1·2·3');
    eq(payload && payload.grades.map((g) => g.label), ['낮음', '보통', '높음'], '등급 이름 낮음·보통·높음');

    /* KOSHA 체크리스트법 — 적정(○)/보완(×) */
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.waitForTimeout(300);
    const actC = await page.locator('#evalActiveRow').innerText();
    ok(/KOSHA 체크리스트법 \(적정\/보완\)/.test(actC) && /KOSHA 공식 기준 \(안내서\)/.test(actC), '체크리스트법 프리셋 — 이름과 KOSHA 배지', actC.split('\n')[0]);
    ok(/판정 2단계 \(적정 ○ · 보완 ×\)/.test(actC) && /보완\(×\) 시 개선대책 수립/.test(actC), '판정 적정(○)/보완(×), 보완 시 개선대책', actC.split('\n').slice(0, 2));
    const cardC = await page.locator('#evalStdRules').innerText();
    ok(/판정 — 2단계/.test(cardC) && /적정\(○\) · 보완\(×\)/.test(cardC), '규칙 카드에 판정 단계 2개');
    await page.locator('#evalEditToggle').click();
    await page.waitForTimeout(200);
    ok(await page.locator('#evCheck').isVisible() && !(await page.locator('#evFreq').count()), '체크리스트 편집기는 판정 단계만 보여 준다');
    const payC = await page.evaluate(() => window.JSAEval.payload());
    ok(payC && payC.kind === 'checklist' && payC.check && payC.check.items.map((i) => i.label).join('/') === '적정/보완' && payC.freq === null, '체크리스트 payload에 판정 표정 적정/보완');

    /* KOSHA 위험성 수준 3단계 판단법 — 상·중·하 */
    await page.locator('#evalMethodSelect [data-eval="level3"]').click();
    await page.waitForTimeout(300);
    const actL = await page.locator('#evalActiveRow').innerText();
    ok(/KOSHA 위험성 수준 3단계 판단법 \(상·중·하\)/.test(actL) && /KOSHA 공식 기준 \(안내서\)/.test(actL), '3단계 판단법 프리셋 — 이름과 KOSHA 배지', actL.split('\n')[0]);
    const cardL = await page.locator('#evalStdRules').innerText();
    ok(/등급 기준 3단계/.test(cardL) && /하 → 허용 가능/.test(cardL) && /중 → 감소대책 수립/.test(cardL) && /상 → 우선 감소대책 수립·실행/.test(cardL), '등급 하·중·상과 조치가 KOSHA 기준 그대로', cardL.match(/등급 기준[\s\S]{0,120}/));
    const payL = await page.evaluate(() => window.JSAEval.payload());
    ok(payL && payL.kind === 'level3' && payL.grades.map((g) => g.label).join('/') === '하/중/상' && payL.freq === null && payL.kosha === true, '3단계 판단법 payload — 하/중/상 등급');

    await page.locator('#evalMethodSelect [data-eval="jsa"]').click();
    await page.waitForTimeout(200);
    ok(await page.locator('#evalActiveRow').isHidden(), 'JSA 로 되돌리면 적용 기준 표시가 사라짐');
    eq(await page.evaluate(() => window.JSAEval.payload()), null, 'JSA 에서는 규칙을 보내지 않음(null)');
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ------------------------------------------------------- 3. 표준 문서 분석 */
  console.log('\n[3] 회사 표준 문서 → 규칙 추출(모의 AI)');
  {
    const { ctx, page, errors, bodies } = await newPage(browser, { width: 1440, height: 900 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => { document.querySelector('#evalStdBox').open = true; });
    await page.locator('#evalStdInput').setInputFiles({ name: '우리회사_위험성평가_지침.txt', mimeType: 'text/plain', buffer: Buffer.from(STD_TEXT, 'utf8') });
    await page.waitForTimeout(1500);
    const sent = bodies.find((b) => b.url === 'standard');
    ok(!!sent, '표준 문서 분석 요청이 나감');
    ok(sent && /빈도/.test(sent.body.text || ''), '요청에 문서 본문이 실림(브라우저가 읽은 글자)');
    ok(sent && !JSON.stringify(sent.body).includes('우리회사'), '파일 이름(회사명)은 보내지 않음');
    const status = await page.locator('#evalStdStatus').innerText();
    ok(/표준 문서를 분석했습니다/.test(status), '분석 완료 안내');
    ok(/감소대책 우선순위 표기/.test(status), '문서에서 확인 못한 항목을 그대로 알림(지어내지 않음)');
    const rulesCard = await page.locator('#evalStdRules').innerText();
    ok(/빈도×강도 \(4×5\)/.test(rulesCard), '기법 이름이 문서 표기 그대로');
    ok(/가능성 — 4단계/.test(rulesCard) && /중대성 — 5단계/.test(rulesCard), '빈도·강도 척도와 단계 수');
    ok(/12점 초과는 즉시 개선/.test(rulesCard), '허용 기준(문서 문장) 표시');
    ok(/문서에서 추출/.test(rulesCard), '「문서에서 추출」로 표시(예시 아님)');
    ok(!/KOSHA 공식 기준/.test(rulesCard), '회사 문서가 KOSHA 기본 프리셋을 덮어쓴다');
    await shot(page, '#evalBox', path.join(SHOTS, 'pc-1440-2-standard-rules.png'));
    await page.locator('#evalApply').click();
    await page.waitForTimeout(300);
    const act = await page.locator('#evalActiveRow').innerText();
    ok(/가능성 4단계 · 중대성 5단계/.test(act), '적용하면 문서 척도가 화면 기준이 됨', act.split('\n').slice(0, 2));
    ok(!/예시 기준/.test(act), '문서에서 뽑은 기준에는 예시 배지가 없음');
    ok(await page.locator('#evalKoshaReset').isVisible(), '회사 기준에는 「KOSHA 공식 기준으로 초기화」 버튼이 보임');
    await page.locator('#evalKoshaReset').click();
    await page.waitForTimeout(300);
    const actR = await page.locator('#evalActiveRow').innerText();
    ok(/KOSHA 공식 기준 \(안내서\)/.test(actR) && /KOSHA 빈도×강도법 \(3×3\)/.test(actR) && /빈도\(가능성\) 3단계 · 강도\(중대성\) 3단계/.test(actR), '초기화하면 KOSHA 공식 프리셋으로 복귀', actR.split('\n').slice(0, 2));
    ok(!(await page.locator('#evalKoshaReset').count()), 'KOSHA 기준에는 초기화 버튼이 없다');
    const actStored = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('hse.jsa.eval.active.v1')) || {}; } catch (e) { return {}; } });
    ok(!actStored.freq_sev, '초기화하면 저장된 회사 기준(active)도 지워짐', Object.keys(actStored));
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* --------------------------------------------------------- 4. 평가표 생성·수정 */
  console.log('\n[4] 평가표 — 생성 · 칸 수정 · 재계산 (PC/모바일)');
  {
    const { ctx, page, errors, bodies } = await newPage(browser, { width: 1440, height: 900 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => { document.querySelector('#evalStdBox').open = true; });
    await page.locator('#evalStdInput').setInputFiles({ name: 'std.txt', mimeType: 'text/plain', buffer: Buffer.from(STD_TEXT, 'utf8') });
    await page.waitForTimeout(1400);
    await page.locator('#evalApply').click();
    await page.waitForTimeout(200);
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const sentEval = bodies.filter((b) => b.url === 'analyze').pop();
    ok(sentEval && sentEval.body.eval && sentEval.body.eval.kind === 'freq_sev', '분석 요청에 평가 규칙이 실려 나감', sentEval && sentEval.body.eval && sentEval.body.eval.formula);
    ok(sentEval && /가능성/.test(JSON.stringify(sentEval.body.eval)), '문서의 척도 이름(가능성/중대성)이 요청에 포함');
    ok(await page.locator('#evalResultCard').isVisible(), '평가표 카드가 나타남');
    const heads = (await page.locator('#evalResultWrap .ev-desk thead th').allInnerTexts()).map((s) => s.replace(/\s/g, ''));
    eq(heads, ['구분', '작업내용', '위험요인', '가능성', '중대성', '위험도', '등급', '감소대책', '잔여위험'], '평가표 열이 문서 표기·순서와 같음');
    const firstRow = page.locator('#evalResultWrap .ev-desk tbody tr').first();
    eq(await firstRow.locator('td[data-field="score"]').innerText(), '8', '위험도 = 빈도 2 × 강도 4 = 8');
    eq(await firstRow.locator('td[data-field="grade"] select').inputValue(), '중간', '등급 = 문서 기준표의 5~8 → 중간');
    ok(await firstRow.locator('td[data-field="residual"]').count() === 1, '잔여위험 칸 존재(문서에 재평가 절차 있음)');
    await pickDesk(page, '#evalResultWrap .ev-desk tbody tr td[data-field="freq"]', '4');
    await page.waitForTimeout(500);
    eq(await firstRow.locator('td[data-field="score"]').innerText(), '16', '빈도를 4로 고치면 위험도 16으로 재계산');
    eq(await firstRow.locator('td[data-field="grade"] select').inputValue(), '매우 높음', '등급도 문서 기준(13~20)으로 다시 매김');
    ok(await page.evaluate(() => !!window.JSA.state.doc.phases[0].rows[0].hazards[0].score), '고친 점수가 문서(저장·출력 대상)에 반영');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(overflow <= 0, 'PC 1440px 가로 넘침 없음', overflow);
    await shot(page, '#evalResultCard', path.join(SHOTS, 'pc-1440-3-eval-table.png'));
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
  {
    /* 모바일 — 표 대신 카드, 점수는 카드 안에서 고친다 */
    const { ctx, page, errors } = await newPage(browser, { width: 390, height: 844 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => { document.querySelector('#evalStdBox').open = true; });
    await page.locator('#evalStdInput').setInputFiles({ name: 'std.txt', mimeType: 'text/plain', buffer: Buffer.from(STD_TEXT, 'utf8') });
    await page.waitForTimeout(1400);
    await page.locator('#evalApply').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    ok(await page.locator('#evalResultWrap .ev-desk').isHidden(), '모바일(390)에서는 표를 숨김');
    ok(await page.locator('#evalResultWrap .ev-mob').isVisible(), '대신 카드로 나눠 보여 줌');
    eq(await page.locator('#evalResultWrap .ev-mob > div').count(), 4, '위험요소 4건 → 카드 4장');
    ok(await page.locator('#evalResultWrap .ev-mob select[data-field="freq"]').count() === 4, '카드마다 빈도 선택 상자(문서 단계)');
    await page.evaluate(() => {
      const s = document.querySelector('#evalResultWrap .ev-mob select[data-field="sev"]');
      s.value = '2'; s.dispatchEvent(new Event('change'));
    });
    await page.waitForTimeout(400);
    eq(await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0].score), '4', '카드에서 강도를 2로 바꾸면 위험도 재계산(2×2=4)');
    eq(await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0].grade), '낮음', '등급도 문서 기준(1~4)으로 다시 매김');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(overflow <= 0, '모바일 390px 가로 넘침 없음', overflow);
    await shot(page, '#evalResultCard', path.join(SHOTS, 'mobile-390-4-eval-cards.png'));
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ------------------------------------------------------------- 5. 양식 맞춤 */
  console.log('\n[5] 점수 열이 있는 「내 양식」 — 열 인식·채움');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    /* JSA 상태에서 양식을 올리면 「이 방식으로 바꾸기」를 권한다 */
    const made = await page.evaluate(async () => {
      await window.JSA.ensureExcelJS();
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('평가표');
      ws.getCell('A1').value = '위험성평가표';
      const heads = ['구분', '작업 내용', '위험 요인', '빈도', '강도', '위험도', '등급', '감소 대책', '잔여 위험'];
      heads.forEach((h, i) => { ws.getRow(3).getCell(i + 1).value = h; });
      const buf = await wb.xlsx.writeBuffer();
      const file = new File([buf], 'form.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      await window.JSAFormFit.upload(file);
      return { headers: window.JSAFormFit.headers(), table: window.JSAFormFit.state.map.table };
    });
    eq(made.headers, ['구분', '작업 내용', '위험 요인', '빈도', '강도', '위험도', '등급', '감소 대책', '잔여 위험'], '양식의 9개 열을 모두 읽음');
    ok(made.table && made.table.cols.freq === 4 && made.table.cols.sev === 5 && made.table.cols.score === 6 && made.table.cols.grade === 7 && made.table.cols.residual === 9,
      '점수 열(빈도·강도·위험도·등급·잔여위험)의 칸 위치를 찾음', made.table && made.table.cols);
    const hint = await page.locator('#evalFormHint').innerText();
    ok(/KOSHA 빈도×강도법 \(3×3\)/.test(hint) && /이 방식으로 바꾸기/.test(hint), '양식에 맞는 평가 방식을 권함', hint.slice(0, 80));
    await page.locator('#evalFromForm').click();
    await page.waitForTimeout(200);
    eq(await page.locator('#evalMethodSelect [aria-checked="true"]').getAttribute('data-eval'), 'freq_sev', '권한 방식을 누르면 그 방식으로 전환');
    /* 그 상태로 분석하고 양식에 채운다 */
    await page.evaluate(() => { document.querySelector('#evalStdBox').open = true; });
    await page.locator('#evalStdInput').setInputFiles({ name: 'std.txt', mimeType: 'text/plain', buffer: Buffer.from(STD_TEXT, 'utf8') });
    await page.waitForTimeout(1300);
    await page.locator('#evalApply').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1300);
    const filled = await page.evaluate(async () => {
      await window.JSA.ensureExcelJS();
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('평가표');
      const heads = ['구분', '작업 내용', '위험 요인', '빈도', '강도', '위험도', '등급', '감소 대책', '잔여 위험'];
      heads.forEach((h, i) => { ws.getRow(3).getCell(i + 1).value = h; });
      const buf = await wb.xlsx.writeBuffer();
      const file = new File([buf], 'form.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      await window.JSAFormFit.upload(file);
      window.JSAFormFit.preview();
      const inner = document.getElementById('formFitModalInner');
      return inner ? inner.innerText : '';
    });
    const rowsText = filled.replace(/\t/g, '|');
    ok(/2\|4\|8\|중간/.test(rowsText), '양식의 빈도·강도·위험도·등급 칸에 2/4/8/중간이 채워짐', rowsText.split('\n').slice(-3));
    ok(/3\|4\|12\|높음/.test(rowsText), '두 번째 위험요소도 3/4/12/높음으로 채워짐');
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ---------------------------------------------------------------- 6. 저장 */
  console.log('\n[6] 규칙 저장 — 게스트(브라우저) / 계정 DB 표가 없을 때');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.waitForTimeout(200);
    await page.evaluate(() => { document.querySelector('#evalStdBox').open = true; });
    await page.locator('#evSaveName').fill('우리 공장 체크리스트');
    await page.locator('#evSaveBtn').click();
    await page.waitForTimeout(600);
    const list = await page.locator('#evalProfilesBox').innerText();
    ok(/우리 공장 체크리스트/.test(list), '게스트도 이름을 붙여 규칙을 저장(브라우저)');
    ok(/이 브라우저/.test(list), '저장 위치를 화면에 밝힘(게스트 = 이 브라우저)');
    const stored = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('hse.jsa.eval.profiles.v1.guest')) || []; } catch (e) { return []; } });
    ok(Array.isArray(stored) && stored.length === 1 && stored[0].name === '우리 공장 체크리스트', 'localStorage 에 비식별 규칙만 저장', stored.length);
    /* 새로고침 후에도 남는다 */
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    await page.evaluate(() => { document.querySelector('#evalStdBox').open = true; });
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.waitForTimeout(200);
    ok(/우리 공장 체크리스트/.test(await page.locator('#evalProfilesBox').innerText()), '새로고침해도 저장한 규칙이 남아 있음');

    /* 로그인 사용자인데 계정 DB 표가 아직 없을 때 — 브라우저로 대체 + 이유 안내 */
    await page.evaluate(() => {
      const u = { id: '00000000-0000-0000-0000-000000000001', email: 'tester@example.com', aud: 'authenticated' };
      const sess = { access_token: 'stub', refresh_token: 'stub', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: u };
      localStorage.setItem('sb-brvimcswnwizbmipukpe-auth-token', JSON.stringify(sess));
      window.HSEAuth.testSession({ user: u }, 'member');
    });
    await page.waitForTimeout(600);
    /* 계정 전환 시 평가 상태가 그 계정 기준으로 초기화되므로 다시 기준을 고른다 */
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.waitForTimeout(200);
    await page.evaluate(() => { const d = document.querySelector('#evalStdBox'); if (d) d.open = true; });
    await page.locator('#evSaveName').fill('계정 저장 시도');
    await page.locator('#evSaveBtn').click();
    await page.waitForTimeout(1200);
    const after = await page.locator('#evalProfilesBox').innerText();
    ok(/계정 저장 시도|계정 동기화/.test(after), '계정 DB 표가 없으면 화면이 그 사실을 알린다', after.split('\n').slice(0, 3));
    console.log('      (계정 저장 시도 중 콘솔 로그: ' + JSON.stringify(errors.slice(0, 2)) + ')');
    const stored2 = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('hse.jsa.eval.profiles.v1.u.00000000-0000-0000-0000-000000000001')) || []; } catch (e) { return []; } });
    ok(stored2.some((p) => p.name === '계정 저장 시도'), '실패해도 규칙을 잃지 않고 브라우저에 남김', stored2.map((p) => p.name));
    /* 계정 DB 표가 없어 저장이 거부되면 supabase-js 가 그 실패를 콘솔에 남긴다 — 그 1건은 의도된 경로 */
    const real = errors.filter((t) => !/jsa_eval_profiles|Could not find the table|permission denied|401|Failed to load resource: the server responded with a status of 404/i.test(t));
    eq(real.length, 0, '콘솔 오류 0 (계정 DB 저장 거부 로그 제외)', errors.slice(0, 2));
    await ctx.close();
  }

  /* -------------------------------------- 7. 저장 → 다시 열기 (점수가 남는지) */
  console.log('\n[7] 저장한 문서를 다시 열어도 위험도·등급이 남는다');
  {
    const { ctx, page, errors, bodies } = await newPage(browser, { width: 1440, height: 950 }, { analyze: ANALYSIS_KOSHA });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1400);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1300);
    const sent7 = bodies.filter((b) => b.url === 'analyze').pop();
    ok(sent7 && sent7.body.eval && sent7.body.eval.kosha === true && sent7.body.eval.name === 'KOSHA 빈도×강도법 (3×3)', '기본 분석 요청에 KOSHA 3×3 규칙이 실려 나감', sent7 && sent7.body.eval && sent7.body.eval.name);
    await page.locator('#btnSave').click();
    await page.waitForTimeout(400);
    await page.locator('#btnSaveGo').click();
    await page.waitForTimeout(1200);
    const saved = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('hse.jsa.docs.v1')) || []; } catch (e) { return []; } });
    ok(saved.length === 1, '게스트 저장 1건', saved.length);
    const it = saved[0] && saved[0].items && saved[0].items[0];
    ok(it && it.freq === '2' && it.sev === '3' && it.score === '6' && it.grade === '보통', '저장 레코드에 빈도·강도·위험도·등급이 들어감(2×3=6 보통)', it && [it.freq, it.sev, it.score, it.grade]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1400);
    await page.evaluate(() => { const b = document.querySelector('[data-tab="history"]'); if (b) b.click(); });
    await page.waitForTimeout(1200);
    await page.locator('#histList [data-act="open"]').first().click();
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(400);
    ok(await page.locator('#evalResultCard').isVisible(), '다시 연 문서에서 평가표가 다시 그려짐');
    const r7 = (await deskRows(page))[0] || {};
    ok(r7.freq === '2' && r7.sev === '3' && r7.score === '6' && r7.grade === '보통', '다시 열어도 2 / 3 / 6 / 보통 그대로', r7);
    ok(/KOSHA 공식 기준 \(안내서\)/.test(await page.locator('#evalResultRule').innerText()), '결과 카드에도 KOSHA 공식 기준 표시');
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ------------------------------------------------------- 8. 모바일 기본 화면 */
  console.log('\n[8] 모바일 기본 화면(JSA) — 겹침·가로 잘림 없음');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 390, height: 844 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(overflow <= 0, '390px 가로 넘침 없음', overflow);
    const cards = await page.locator('#evalMethodSelect .mode-btn').count();
    eq(cards, 4, '평가 방식 카드 4개가 2×2 로 보임');
    const boxes = await page.locator('#evalMethodSelect .mode-btn').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
    ok(boxes.every((b) => b[0] > 120 && b[1] > 30), '카드 크기가 눌러지기에 충분함', boxes);
    await shot(page, '#evalBox', path.join(SHOTS, 'mobile-390-1-default-jsa.png'));
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ---------------------------------------------- 9. KOSHA 3×3 빈도×강도 평가표 */
  console.log('\n[9] KOSHA 빈도×강도법 (3×3) 기본 평가표 — 생성 · 수정 · 양식 채움 (PC/모바일)');
  {
    const { ctx, page, errors, bodies } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_KOSHA });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(200);
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const ev = bodies.filter((b) => b.url === 'analyze').pop().body.eval;
    ok(ev && ev.kind === 'freq_sev' && ev.kosha === true && ev.name === 'KOSHA 빈도×강도법 (3×3)', '분석 요청에 KOSHA 3×3 규칙이 실려 나감', ev && [ev.kind, ev.name, ev.formula]);
    ok(ev && ev.formula === '빈도 × 강도' && ev.freq.items.length === 3 && ev.sev.items.length === 3 && ev.grades.length === 3 && ev.cutoff === '3 이하 허용 / 4~9 감소대책 수립', '요청 규칙 — 3단계×3단계 · 3등급 · 허용 기준', ev && ev.cutoff);
    ok(await page.locator('#evalResultCard').isVisible(), '평가표 카드가 나타남');
    const kindText = await page.locator('#evalResultKind').innerText();
    ok(/KOSHA 빈도×강도법 \(3×3\)/.test(kindText) && /KOSHA 공식 기준/.test(kindText), '결과 카드 기법 배지', kindText);
    const ruleText = await page.locator('#evalResultRule').innerText();
    ok(/KOSHA 공식 기준 \(안내서\)/.test(ruleText) && /3 이하 허용 \/ 4~9 감소대책 수립/.test(ruleText) && /안전보건공단\(KOSHA\)/.test(ruleText), '결과 카드에 KOSHA 출처·허용 기준 표시');
    const heads = (await page.locator('#evalResultWrap .ev-desk thead th').allInnerTexts()).map((s) => s.replace(/\s/g, ''));
    eq(heads, ['구분', '작업내용', '위험요인', '감소대책', '빈도(가능성)', '강도(중대성)', '위험도', '등급'], '평가표 열 — 빈도(가능성)·강도(중대성)·위험도·등급(잔여위험 없음)');
    const rowsEl = page.locator('#evalResultWrap .ev-desk tbody tr');
    eq(await rowsEl.nth(0).locator('td[data-field="score"]').innerText(), '6', '빈도 2 × 강도 3 = 6');
    eq(await rowsEl.nth(0).locator('td[data-field="grade"] select').inputValue(), '보통', '6점 → 보통');
    const k9 = await deskRows(page);
    const gridText = k9.map((x) => [x.freq, x.sev, x.score, x.grade].join('|')).join(' || ');
    ok(/3\|3\|9\|높음/.test(gridText) && /1\|2\|2\|낮음/.test(gridText) && /2\|2\|4\|보통/.test(gridText), '3×3=9 높음 · 1×2=2 낮음 · 2×2=4 보통', gridText.slice(0, 160));
    const rulesCard = await page.locator('#evalStdRules').innerText();
    ok(/\[4~6\] 보통 → 감소대책 수립·개선/.test(rulesCard) && /\[7~9\] 높음 → 즉시 감소대책 수립·실행/.test(rulesCard), '보통=감소대책 수립·개선, 높음=즉시 감소대책 수립·실행');
    await shot(page, '#evalResultCard', path.join(SHOTS, 'pc-1440-kosha-freqsev-3x3.png'));
    /* 내 양식 채움 — KOSHA 3×3 점수 열 */
    const ff = await page.evaluate(async () => {
      await window.JSA.ensureExcelJS();
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('평가표');
      ws.getCell('A1').value = '위험성평가표 (KOSHA 3×3)';
      const hs = ['구분', '작업 내용', '위험 요인', '빈도', '강도', '위험도', '등급', '감소 대책'];
      hs.forEach((h, i) => { ws.getRow(3).getCell(i + 1).value = h; });
      const buf = await wb.xlsx.writeBuffer();
      const file = new File([buf], 'k3x3.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      await window.JSAFormFit.upload(file);
      window.JSAFormFit.preview();
      const inner = document.getElementById('formFitModalInner');
      const t = window.JSAFormFit.state.map && window.JSAFormFit.state.map.table;
      return { text: inner ? inner.innerText : '', cols: t ? t.cols : null, rec: window.JSAEval.recommendFromHeaders(hs) };
    });
    ok(ff.cols && ff.cols.freq === 4 && ff.cols.sev === 5 && ff.cols.score === 6 && ff.cols.grade === 7, '양식의 빈도·강도·위험도·등급 열을 찾음', ff.cols);
    ok(ff.text.replace(/\t/g, '|').includes('2|3|6|보통'), '양식에 2 / 3 / 6 / 보통이 채워짐', ff.text.replace(/\t/g, '|').split('\n').find((l) => /2\|3\|6/.test(l)));
    ok(ff.rec && ff.rec.kind === 'freq_sev', '양식 머리행 → KOSHA 빈도×강도법을 권함', ff.rec && ff.rec.kind);
    /* 빈도를 1로 고치면 1×3=3 → 낮음, 3으로 고치면 9 → 높음 */
    await pickDesk(page, '#evalResultWrap .ev-desk tbody tr td[data-field="freq"]', '1');
    await page.waitForTimeout(500);
    eq(await rowsEl.nth(0).locator('td[data-field="score"]').innerText(), '3', '빈도를 1로 고치면 1×3=3');
    eq(await rowsEl.nth(0).locator('td[data-field="grade"] select').inputValue(), '낮음', '3점 → 낮음(허용 가능)');
    eq(await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0].score), '3', '고친 점수가 문서(저장·출력 대상)에 반영');
    await pickDesk(page, '#evalResultWrap .ev-desk tbody tr td[data-field="freq"]', '3');
    await page.waitForTimeout(500);
    eq(await rowsEl.nth(0).locator('td[data-field="grade"] select').inputValue(), '높음', '3×3=9 → 높음(즉시 감소대책)');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(overflow <= 0, 'PC 1440px 가로 넘침 없음', overflow);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
  {
    /* 모바일 — KOSHA 3×3 카드, 선택 상자에서 바로 수정 */
    const { ctx, page, errors } = await newPage(browser, { width: 390, height: 844 }, { analyze: ANALYSIS_KOSHA });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    ok(await page.locator('#evalResultWrap .ev-mob').isVisible(), '모바일에서는 카드로 보여 줌');
    eq(await page.locator('#evalResultWrap .ev-mob > div').count(), 4, '위험요소 4건 → 카드 4장');
    const fOpts = await page.locator('#evalResultWrap .ev-mob select[data-field="freq"]').first().locator('option').allInnerTexts();
    ok(fOpts.some((t) => /1 · 거의 없음/.test(t)) && fOpts.some((t) => /3 · 빈번/.test(t)), '빈도 선택 상자에 KOSHA 3단계(거의 없음~빈번)', fOpts);
    eq(await page.locator('#evalResultWrap .ev-mob select[data-field="freq"]').first().inputValue(), '2', '첫 카드 빈도 2');
    eq(await page.locator('#evalResultWrap .ev-mob select[data-field="sev"]').first().inputValue(), '3', '첫 카드 강도 3');
    await page.evaluate(() => {
      const s = document.querySelector('#evalResultWrap .ev-mob select[data-field="sev"]');
      s.value = '1'; s.dispatchEvent(new Event('change'));
    });
    await page.waitForTimeout(400);
    eq(await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0].score), '2', '카드에서 강도를 1로 바꾸면 2×1=2 로 재계산');
    eq(await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0].grade), '낮음', '2점 → 낮음');
    const overflowM = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(overflowM <= 0, '모바일 390px 가로 넘침 없음', overflowM);
    await shot(page, '#evalResultCard', path.join(SHOTS, 'mobile-390-kosha-freqsev-3x3.png'));
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

  /* ------------------------------------- 10. KOSHA 체크리스트법 · 3단계 판단법 */
  console.log('\n[10] KOSHA 체크리스트법(적정/보완) · 3단계 판단법(상·중·하)');
  {
    const { ctx, page, errors, bodies } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_CHECK });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const ev = bodies.filter((b) => b.url === 'analyze').pop().body.eval;
    ok(ev && ev.kind === 'checklist' && ev.kosha === true && ev.name === 'KOSHA 체크리스트법 (적정/보완)' && ev.check && ev.check.items.map((i) => i.label).join('/') === '적정/보완' && !ev.freq, '분석 요청 — 체크리스트 프리셋(적정/보완)');
    const heads = (await page.locator('#evalResultWrap .ev-desk thead th').allInnerTexts()).map((s) => s.replace(/\s/g, ''));
    eq(heads, ['구분', '작업내용', '위험요인', '판정', '감소대책'], '체크리스트 평가표 열');
    const rowT = (await page.locator('#evalResultWrap .ev-desk tbody tr').allInnerTexts()).map((t) => t.replace(/\t/g, '|')).join(' || ');
    ok(/적정/.test(rowT) && /보완/.test(rowT), '판정 적정·보완이 표에 보임', rowT.slice(0, 120));
    eq(await page.locator('#evalResultWrap .ev-desk tbody tr td[data-field="check"] select').first().inputValue(), '적정', '첫 위험요소 판정 = 적정');
    await pickDesk(page, '#evalResultWrap .ev-desk tbody tr td[data-field="check"]', '적정', 1);
    await page.waitForTimeout(400);
    eq(await page.evaluate(() => window.JSA.state.doc.phases[1].rows[0].hazards[0].check), '적정', '판정을 고치면 문서에 반영');
    await shot(page, '#evalResultCard', path.join(SHOTS, 'pc-1440-kosha-checklist.png'));
    const ffC = await page.evaluate(async () => {
      await window.JSA.ensureExcelJS();
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('체크리스트');
      const hs = ['구분', '점검 항목', '판정', '개선 대책'];
      hs.forEach((h, i) => { ws.getRow(2).getCell(i + 1).value = h; });
      const buf = await wb.xlsx.writeBuffer();
      const file = new File([buf], 'check.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      await window.JSAFormFit.upload(file);
      window.JSAFormFit.preview();
      const inner = document.getElementById('formFitModalInner');
      const t = window.JSAFormFit.state.map && window.JSAFormFit.state.map.table;
      return { text: inner ? inner.innerText : '', cols: t ? t.cols : null, rec: window.JSAEval.recommendFromHeaders(hs) };
    });
    ok(ffC.cols && ffC.cols.hazard === 2 && ffC.cols.check === 3 && ffC.cols.measure === 4, '양식의 점검 항목·판정 열을 찾음', ffC.cols);
    ok(ffC.text.includes('적정') && ffC.text.includes('보완'), '양식 판정 칸에 적정/보완이 채워짐');
    ok(ffC.rec && ffC.rec.kind === 'checklist', '양식 머리행 → KOSHA 체크리스트법을 권함', ffC.rec && ffC.rec.kind);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
  {
    /* 모바일 — 체크리스트 판정 선택 상자 */
    const { ctx, page, errors } = await newPage(browser, { width: 390, height: 844 }, { analyze: ANALYSIS_CHECK });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const sel = page.locator('#evalResultWrap .ev-mob select[data-field="check"]').nth(1);
    const opts = await sel.locator('option').allInnerTexts();
    ok(opts.some((t) => /적정/.test(t)) && opts.some((t) => /보완/.test(t)), '체크리스트 모바일 선택 상자에 적정/보완', opts);
    eq(await sel.inputValue(), '보완', '둘째 카드 판정 = 보완');
    await page.evaluate(() => {
      const s = document.querySelectorAll('#evalResultWrap .ev-mob select[data-field="check"]')[1];
      s.value = '적정'; s.dispatchEvent(new Event('change'));
    });
    await page.waitForTimeout(400);
    eq(await page.evaluate(() => window.JSA.state.doc.phases[1].rows[0].hazards[0].check), '적정', '카드에서 판정을 바꾸면 문서에 반영');
    const overflowC = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(overflowC <= 0, '체크리스트 모바일 390px 가로 넘침 없음', overflowC);
    await shot(page, '#evalResultCard', path.join(SHOTS, 'mobile-390-kosha-checklist.png'));
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
  {
    const { ctx, page, errors, bodies } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_LEVEL3 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="level3"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const ev = bodies.filter((b) => b.url === 'analyze').pop().body.eval;
    ok(ev && ev.kind === 'level3' && ev.kosha === true && ev.name === 'KOSHA 위험성 수준 3단계 판단법 (상·중·하)' && ev.grades.map((g) => g.label).join('/') === '하/중/상' && ev.freq === null && ev.check === null, '분석 요청 — 3단계 판단법(하/중/상)');
    const heads = (await page.locator('#evalResultWrap .ev-desk thead th').allInnerTexts()).map((s) => s.replace(/\s/g, ''));
    eq(heads, ['구분', '작업내용', '위험요인', '등급', '감소대책'], '3단계 판단법 평가표 열');
    const rowsEl = page.locator('#evalResultWrap .ev-desk tbody tr');
    eq(await rowsEl.nth(0).locator('td[data-field="grade"] select').inputValue(), '중', '첫 위험요소 등급 = 중');
    const rowT = (await deskRows(page)).map((x) => x.grade).join(' ');
    ok(/상/.test(rowT) && /중/.test(rowT) && /하/.test(rowT), '상·중·하 등급이 표에 보임', rowT);
    await pickDesk(page, '#evalResultWrap .ev-desk tbody tr td[data-field="grade"]', '하');
    await page.waitForTimeout(400);
    eq(await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0].grade), '하', '등급을 고치면 문서에 반영');
    await shot(page, '#evalResultCard', path.join(SHOTS, 'pc-1440-kosha-level3.png'));
    const ffL = await page.evaluate(async () => {
      await window.JSA.ensureExcelJS();
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('3단계');
      const hs = ['구분', '작업 내용', '위험 요인', '위험성 수준', '감소 대책'];
      hs.forEach((h, i) => { ws.getRow(2).getCell(i + 1).value = h; });
      const buf = await wb.xlsx.writeBuffer();
      const file = new File([buf], 'level3.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      await window.JSAFormFit.upload(file);
      window.JSAFormFit.preview();
      const inner = document.getElementById('formFitModalInner');
      const t = window.JSAFormFit.state.map && window.JSAFormFit.state.map.table;
      return { text: inner ? inner.innerText : '', cols: t ? t.cols : null, rec: window.JSAEval.recommendFromHeaders(hs) };
    });
    ok(ffL.cols && ffL.cols.hazard === 3 && ffL.cols.grade === 4, '양식의 위험성 수준 열을 등급(grade)으로 찾음(위험요인과 충돌 없음)', ffL.cols);
    const lineL = ffL.text.split('\n').find((l) => l.includes('방호덮개 해체 후 롤러 청소'));
    ok(lineL && lineL.includes('상'), '양식 위험성 수준 칸에 상/중/하가 채워짐', lineL);
    ok(ffL.rec && ffL.rec.kind === 'level3', '양식 머리행 → KOSHA 3단계 판단법을 권함', ffL.rec && ffL.rec.kind);
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
  {
    /* 모바일 — 3단계 판단법 등급 선택 상자 */
    const { ctx, page, errors } = await newPage(browser, { width: 390, height: 844 }, { analyze: ANALYSIS_LEVEL3 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="level3"]').click();
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const sel = page.locator('#evalResultWrap .ev-mob select[data-field="grade"]').first();
    const opts = await sel.locator('option').allInnerTexts();
    ok(opts.some((t) => /하/.test(t)) && opts.some((t) => /중/.test(t)) && opts.some((t) => /상/.test(t)), '3단계 판단법 모바일 선택 상자에 하·중·상', opts);
    eq(await sel.inputValue(), '중', '첫 카드 등급 = 중');
    await page.evaluate(() => {
      const s = document.querySelector('#evalResultWrap .ev-mob select[data-field="grade"]');
      s.value = '하'; s.dispatchEvent(new Event('change'));
    });
    await page.waitForTimeout(400);
    eq(await page.evaluate(() => window.JSA.state.doc.phases[0].rows[0].hazards[0].grade), '하', '카드에서 등급을 바꾸면 문서에 반영');
    const overflowL = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(overflowL <= 0, '3단계 판단법 모바일 390px 가로 넘침 없음', overflowL);
    await shot(page, '#evalResultCard', path.join(SHOTS, 'mobile-390-kosha-level3.png'));
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }
  /* ------------------------------------------- 9. 2026-12-28 릴리 P0/P1 보완 회귀 */
  console.log('\n[9] 릴리 보완 — 필드별 기본값 출처(provenance)·엄격 숫자 분리·치명 위험 보류');
  {
    const ES = require(path.join(ROOT, 'api', '_eval-score.js'));
    const scale = { label: '강도(중대성)', items: [{ label: '1', desc: '소 (비치료)', score: '1' }, { label: '2', desc: '중 (휴업 필요)', score: '2' }, { label: '3', desc: '대 (사망·장애 발생)', score: '3' }] };
    const FIX = ['2', '2Check 작업대 주변 통로 상태확인 필요', '2 확인 필요', '2: 통로 상태 확인', '2 (보호구 미착용)', '2~3', '2.5', '2회', '23', '2-3 작업', '2h', '2 hours', '2kV', '2bar', '2mA', '2ppm', '2A', '2×3 작업', '2−3 작업', '2×'];
    const EXPECT = ['2', '2', '2', '2', '2', null, null, null, null, null, null, null, null, null, null, null, null, null, null, null];
    eq(FIX.map((v) => { const r = ES.splitScaleValue(scale, v); return r ? r.label : null; }), EXPECT, '서버 splitScaleValue: 양성 5 분리 · 단위/수식/범위/모호 15 거부');
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 }, { analyze: ANALYSIS_KOSHA });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(300);
    await page.locator('#fTaskName').fill('컨베이어 롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const evRes = await page.evaluate(({ fix, sc }) => {
      const ev = window.JSAEval;
      const r = ev.rules();
      const cli = fix.map((v) => { const x = ev.splitScaleValue(sc, v); return x ? x.label : null; });
      /* 한 필드만 수정 시나리오 — 빈 위험요소 쌍에 기본값 적용(2·2 → 4 보통, default 출처) */
      const p1 = { hazard: '분진 비산', measure: '마스크' };
      ev.applyPairEval(p1, r, 'ensure');
      const afterDefault = { freq: p1.freq, sev: p1.sev, score: p1.score, grade: p1.grade, def: p1.defaulted, df: p1.defaultFields, ss: p1.scoreSource };
      /* 사용자가 빈도만 1로 수정(실제 UI commit 과 같은 순서: 확인한 필드만 해제 → edit 재평가) */
      p1.freq = '1'; p1.evalEdited = '1'; ev.confirmDefaultField(p1, 'freq', r); ev.applyPairEval(p1, r, 'edit');
      const afterOne = { freq: p1.freq, sev: p1.sev, score: p1.score, grade: p1.grade, def: p1.defaulted, df: p1.defaultFields, dr: p1.defaultReason, ss: p1.scoreSource, rr: p1.reviewRequired, rl: p1.reviewLabel };
      /* 두 번째 필드도 확인 → 기본값 해제·확정 계산 */
      p1.sev = '3'; ev.confirmDefaultField(p1, 'sev', r); ev.applyPairEval(p1, r, 'edit');
      const afterBoth = { freq: p1.freq, sev: p1.sev, score: p1.score, grade: p1.grade, def: p1.defaulted || '', df: p1.defaultFields || '', ss: p1.scoreSource, rr: p1.reviewRequired || '' };
      /* 한 필드 삭제 */
      const p2 = { hazard: '통로 걸림', measure: '정리' };
      ev.applyPairEval(p2, r, 'ensure');
      p2.freq = ''; p2.evalEdited = '1'; ev.confirmDefaultField(p2, 'freq', r); ev.applyPairEval(p2, r, 'edit');
      const afterDel = { freq: p2.freq, sev: p2.sev, score: p2.score || '', grade: p2.grade || '', df: p2.defaultFields || '', ss: p2.scoreSource, ep: p2.evalPending };
      /* 치명 위험 미확인 기본값 → 점수화 금지 */
      const p3 = { hazard: '전원 차단 미확인 시 감전 사망', measure: 'LOTO' };
      ev.applyPairEval(p3, r, 'ensure');
      const fatal = { freq: p3.freq, sev: p3.sev, score: p3.score || '', grade: p3.grade || '', ss: p3.scoreSource, issue: p3.evalIssue, df: p3.defaultFields };
      /* 엄격 입력은 기본값 채우기 전에도 계산 보류 */
      const p4 = { hazard: '분진 비산', measure: '마스크', freq: '2', sev: '2h' };
      ev.applyPairEval(p4, r, 'ensure');
      const strict = { sev: p4.sev, score: p4.score || '', grade: p4.grade || '', ss: p4.scoreSource, ep: p4.evalPending };
      return { cli, afterDefault, afterOne, afterBoth, afterDel, fatal, strict };
    }, { fix: FIX, sc: scale });
    eq(evRes.cli, EXPECT, '클라이언트 splitScaleValue: 서버와 같은 20종 결과');
    ok(evRes.afterDefault.freq === '2' && evRes.afterDefault.sev === '2' && evRes.afterDefault.score === '4' && evRes.afterDefault.grade === '보통' && evRes.afterDefault.def === '1' && evRes.afterDefault.df === 'freq,sev' && evRes.afterDefault.ss === 'default', 'applyPairEval ensure: 빈 쌍 → 기본값 2·2 → 4 보통(default 출처)', evRes.afterDefault);
    ok(evRes.afterOne.freq === '1' && evRes.afterOne.sev === '2' && evRes.afterOne.def === '1' && evRes.afterOne.df === 'sev' && /빈도·강도 미평가로 중간값/.test(evRes.afterOne.dr || '') && evRes.afterOne.ss === 'default' && evRes.afterOne.rr === '1' && /강도\(중대성\) 2 미확인/.test(evRes.afterOne.rl || ''), '한 필드만 수정: 빈도만 해제 · 강도 출처/사유/검토 표시 유지 · computed 아님', evRes.afterOne);
    ok(evRes.afterOne.ss !== 'computed', '한 필드만 수정한 결과는 확정(computed) 위험도 주장을 하지 않음', evRes.afterOne.ss);
    ok(evRes.afterBoth.freq === '1' && evRes.afterBoth.sev === '3' && evRes.afterBoth.def === '' && evRes.afterBoth.df === '' && evRes.afterBoth.ss === 'computed' && evRes.afterBoth.score === '3' && evRes.afterBoth.grade === '낮음' && evRes.afterBoth.rr === '', '두 필드 모두 명시 확인: 기본값 출처 해제·3 낮음 확정 계산', evRes.afterBoth);
    ok(evRes.afterDel.freq === '' && evRes.afterDel.sev === '2' && evRes.afterDel.df === 'sev' && evRes.afterDel.ss === 'pending' && evRes.afterDel.score === '' && evRes.afterDel.grade === '' && /빈도·강도 미입력/.test(evRes.afterDel.ep || ''), '한 필드 삭제: 남은 강도 기본값 출처 보존·점수 비움·계산 보류', evRes.afterDel);
    ok(evRes.fatal.score === '' && evRes.fatal.grade === '' && evRes.fatal.ss === 'pending' && evRes.fatal.issue === 'fatal_unconfirmed' && evRes.fatal.df === 'freq,sev', '치명 위험 미확인 기본값: 점수·등급 비움(확정 보류)', evRes.fatal);
    ok((evRes.strict.sev || '') === '' && evRes.strict.score === '' && evRes.strict.grade === '' && evRes.strict.ss === 'pending' && /척도 밖/.test(evRes.strict.ep || ''), '엄격 입력(2h)은 값 칸에서 지우고(원문 미보존) 기본값 추정 없이 계산 보류', evRes.strict);
    /* 중앙 gate — 미확인 기본값이 남으면 검토 티켓이 있어도 최종 출력 불가 */
    const gate = await page.evaluate(() => {
      const doc = window.JSA.state.doc;
      doc.phases[0].rows[0].hazards[0] = { hazard: '분진 비산', measure: '마스크' };
      const r = window.JSAEval.rules();
      window.JSAEval.applyPairEval(doc.phases[0].rows[0].hazards[0], r, 'ensure');
      document.getElementById('chkReviewed').checked = true;
      const before = window.JSA.evalOutputBlocked(doc);
      const gateBefore = window.JSA.gateReview();
      window.JSAEval.confirmDefaultField(doc.phases[0].rows[0].hazards[0], 'freq', r);
      window.JSAEval.confirmDefaultField(doc.phases[0].rows[0].hazards[0], 'sev', r);
      window.JSAEval.applyPairEval(doc.phases[0].rows[0].hazards[0], r, 'edit');
      const after = window.JSA.evalOutputBlocked(doc);
      return { beforeBlocked: before.blocked, beforeKind: before.kind, gateBefore, afterBlocked: after.blocked };
    });
    ok(gate.beforeBlocked === true && gate.beforeKind === 'defaults', '중앙 gate: 미확인 기본값 남으면 검토 완료 체크와 무관하게 차단', gate);
    eq(gate.gateBefore, false, 'gateReview: 미확인 기본값 상태에서 검토 티켓만으로 통과하지 않음');
    ok(gate.afterBlocked === false, '두 필드 확인 후에는 gate 해제');
    eq(errors.length, 0, '콘솔 오류 0');
    await ctx.close();
  }

} catch (e) {
  fail++;
  failures.push('예외: ' + (e && e.message));
  console.log('FAIL  예외 — ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e));
} finally {
  await browser.close();
  server.close();
}

console.log('\n---\n' + pass + '/' + (pass + fail) + ' passed');
if (failures.length) console.log('실패: ' + failures.slice(0, 12).join(' / '));
process.exit(fail ? 1 : 0);
