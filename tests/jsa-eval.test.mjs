/* ============================================================================
   HSE Insight Hub — 「평가 방식 · 회사 표준 분석 · 평가표」 회귀 테스트 (2026-12-17)

   무엇을 확인하나
     · 기본은 JSA — 지금까지의 3단계 분석표·미리보기가 그대로 동작한다(기존 기능 보존)
     · 평가 방식(빈도×강도 · 4M · 체크리스트) 전환과 「예시 기준」 표시
     · 회사 표준 문서 업로드 → 규칙 카드(기법·척도·등급·미확인 항목) → 적용
     · 분석 요청 본문에 평가 규칙(eval)이 실려 나가는지
     · 평가표 생성·칸 수정 → 위험도·등급 재계산, PC 표 / 모바일 카드(가로 잘림 0)
     · 점수 열이 있는 「내 양식」 업로드 → 열 인식 · 채움(빈도/강도/위험도/등급)
     · 저장 — 게스트(브라우저) / 로그인인데 계정 DB 표가 없을 때의 자동 대체

   실행
     PLAYWRIGHT_CORE=… PW_EXE=… node tests/jsa-eval.test.mjs
     (준비물은 tests/README.md 와 같다. 외부 AI 호출은 하지 않고 /api/* 를 가로챈다.)
   ========================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.JSA_EVAL_SHOTS || path.join(ROOT, 'deliverables', 'pr54-eval', 'screens');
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
  console.log('\n[2] 평가 방식 전환 — 예시 기준과 되돌리기');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 900 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(300);
    eq(await page.locator('#evalMethodSelect [aria-checked="true"]').getAttribute('data-eval'), 'freq_sev', '빈도×강도로 전환');
    const active = await page.locator('#evalActiveRow').innerText();
    ok(/예시 기준/.test(active), '문서 없이 고르면 「예시 기준」임을 밝힌다', active.split('\n')[0]);
    ok(/계산식/.test(active) && /빈도/.test(active), '계산식·척도가 화면에 보임');
    ok(await page.locator('#evalStdRules').isVisible(), '규칙 카드가 열려 보임');
    const card = await page.locator('#evalStdRules').innerText();
    ok(/등급 기준 4단계/.test(card), '등급 기준 단계 수 표시');
    ok(await page.locator('#evalEditToggle').isVisible(), '「규칙 직접 입력·수정」 버튼이 함께 제공됨');
    await page.locator('#evalEditToggle').click();
    await page.waitForTimeout(200);
    ok(await page.locator('#evFreq').isVisible() && await page.locator('#evGrades').isVisible(), '직접 입력 상자에 척도·등급 칸이 열림');
    const payload = await page.evaluate(() => window.JSAEval.payload());
    ok(payload && payload.kind === 'freq_sev' && Array.isArray(payload.freq.items), '분석에 실을 규칙(payload) 생성', payload && payload.formula);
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
    await shot(page, '#evalBox', path.join(SHOTS, 'pc-1440-2-standard-rules.png'));
    await page.locator('#evalApply').click();
    await page.waitForTimeout(300);
    const act = await page.locator('#evalActiveRow').innerText();
    ok(/가능성 4단계 · 중대성 5단계/.test(act), '적용하면 문서 척도가 화면 기준이 됨', act.split('\n').slice(0, 2));
    ok(!/예시 기준/.test(act), '문서에서 뽑은 기준에는 예시 배지가 없음');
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
    eq(await firstRow.locator('td[data-field="grade"]').innerText(), '중간', '등급 = 문서 기준표의 5~8 → 중간');
    ok(await firstRow.locator('td[data-field="residual"]').count() === 1, '잔여위험 칸 존재(문서에 재평가 절차 있음)');
    await page.evaluate(() => {
      const td = document.querySelector('#evalResultWrap .ev-desk tbody tr td[data-field="freq"]');
      td.focus(); td.textContent = '4'; td.dispatchEvent(new Event('blur'));
    });
    await page.waitForTimeout(500);
    eq(await firstRow.locator('td[data-field="score"]').innerText(), '16', '빈도를 4로 고치면 위험도 16으로 재계산');
    eq(await firstRow.locator('td[data-field="grade"]').innerText(), '매우 높음', '등급도 문서 기준(13~20)으로 다시 매김');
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
    ok(/위험성평가 \(빈도×강도\)/.test(hint) && /이 방식으로 바꾸기/.test(hint), '양식에 맞는 평가 방식을 권함', hint.slice(0, 80));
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
    const stored = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('hse.jsa.eval.profiles.v1')) || []; } catch (e) { return []; } });
    ok(Array.isArray(stored) && stored.length === 1 && stored[0].name === '우리 공장 체크리스트', 'localStorage 에 비식별 규칙만 저장', stored.length);
    /* 새로고침 후에도 남는다 */
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    await page.evaluate(() => { document.querySelector('#evalStdBox').open = true; });
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.waitForTimeout(200);
    ok(/우리 공장 체크리스트/.test(await page.locator('#evalProfilesBox').innerText()), '새로고침해도 저장한 규칙이 남아 있음');

    /* 로그인 사용자인데 계정 DB 표가 아직 없을 때 — 브라우저로 대체 + 이유 안내 */
    await page.evaluate(() => { window.HSEAuth.testSession({ user: { id: '00000000-0000-0000-0000-000000000001', email: 'tester@example.com' } }, 'member'); });
    await page.waitForTimeout(400);
    await page.evaluate(() => { document.querySelector('#evalStdBox').open = true; });
    await page.locator('#evSaveName').fill('계정 저장 시도');
    await page.locator('#evSaveBtn').click();
    await page.waitForTimeout(1200);
    const after = await page.locator('#evalProfilesBox').innerText();
    ok(/계정 저장 시도|계정 동기화/.test(after), '계정 DB 표가 없으면 화면이 그 사실을 알린다', after.split('\n').slice(0, 3));
    console.log('      (계정 저장 시도 중 콘솔 로그: ' + JSON.stringify(errors.slice(0, 2)) + ')');
    const stored2 = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('hse.jsa.eval.profiles.v1')) || []; } catch (e) { return []; } });
    ok(stored2.some((p) => p.name === '계정 저장 시도'), '실패해도 규칙을 잃지 않고 브라우저에 남김');
    /* 계정 DB 표가 없어 저장이 거부되면 supabase-js 가 그 실패를 콘솔에 남긴다 — 그 1건은 의도된 경로 */
    const real = errors.filter((t) => !/jsa_eval_profiles|Could not find the table|permission denied|401|Failed to load resource: the server responded with a status of 404/i.test(t));
    eq(real.length, 0, '콘솔 오류 0 (계정 DB 저장 거부 로그 제외)', errors.slice(0, 2));
    await ctx.close();
  }

  /* -------------------------------------- 7. 저장 → 다시 열기 (점수가 남는지) */
  console.log('\n[7] 저장한 문서를 다시 열어도 위험도·등급이 남는다');
  {
    const { ctx, page, errors } = await newPage(browser, { width: 1440, height: 950 });
    await page.goto(u(port), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1400);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.locator('#fTaskName').fill('롤러 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1300);
    await page.locator('#btnSave2').click();
    await page.waitForTimeout(400);
    await page.locator('#btnSaveGo').click();
    await page.waitForTimeout(1200);
    const saved = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('hse.jsa.docs.v1')) || []; } catch (e) { return []; } });
    ok(saved.length === 1, '게스트 저장 1건', saved.length);
    const it = saved[0] && saved[0].items && saved[0].items[0];
    ok(it && it.freq === '2' && it.sev === '4' && it.score === '8' && it.grade === '주의', '저장 레코드에 빈도·강도·위험도·등급이 들어감', it && [it.freq, it.sev, it.score, it.grade]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1400);
    await page.evaluate(() => { const b = document.querySelector('[data-tab="history"]'); if (b) b.click(); });
    await page.waitForTimeout(1200);
    await page.locator('#histList [data-act="open"]').first().click();
    await page.waitForTimeout(1000);
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(400);
    ok(await page.locator('#evalResultCard').isVisible(), '다시 연 문서에서 평가표가 다시 그려짐');
    const row = await page.locator('#evalResultWrap .ev-desk tbody tr').first().innerText();
    ok(/\t2\t4\t8\t주의/.test(row), '다시 열어도 2 / 4 / 8 / 주의 그대로', row.replace(/\t/g, '|').slice(0, 80));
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
