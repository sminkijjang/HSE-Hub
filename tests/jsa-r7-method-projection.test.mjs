/* PR #65 R7 표적 확인 — 기법 우선 선택·기법별 출력 투영·원문 미노출·양식 재사용 방지 (오프라인·0원) */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.R7_SHOTS || path.join(ROOT, 'deliverables', 'pr65-r7', 'screens');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
let pass = 0, fail = 0; const seen = new Set();
function ok(cond, id, label, detail) {
  if (seen.has(id)) throw new Error('duplicate id ' + id);
  seen.add(id);
  const tag = id + ' ' + label + (detail !== undefined ? '  — ' + JSON.stringify(detail) : '');
  if (cond) { pass++; console.log('PASS  ' + tag); } else { fail++; console.log('FAIL  ' + tag); }
}
const ANALYZE_FS = { ok: true, provider: 'gemini', model: 'stub', detailLevel: 'simple', ms: 100, sourceType: 'photo', evaluation: { kind: 'freq_sev', name: 'KOSHA 빈도×강도법 (3×3)', formula: '빈도 × 강도', cutoff: '3 이하 허용 / 4~9 감소대책 수립', residual: null, kosha: true },
  result: { summary: 's', flow: ['a'], observed: [], needCheck: [], ppe: [], tools: [], phases: [{ phase: '1. 작업전', rows: [{ task: 'T', evidence: '입력정보', hazards: [{ hazard: '감전', measure: 'LOTO', freq: '2', sev: '3' }] }] }, { phase: '2. 작업시', rows: [{ task: 'T2', evidence: '입력정보', hazards: [{ hazard: '협착', measure: '방호', freq: '1', sev: '2' }] }] }, { phase: '3. 작업종료 후', rows: [{ task: 'T3', evidence: '입력정보', hazards: [{ hazard: '전도', measure: '정리', freq: '2', sev: '2' }] }] }] } };
const ANALYZE_CHK = JSON.parse(JSON.stringify(ANALYZE_FS)); ANALYZE_CHK.evaluation = { kind: 'checklist', name: 'KOSHA 체크리스트법 (적정/보완)', formula: '', cutoff: '보완(×) 시 개선대책 수립', kosha: true };
ANALYZE_CHK.result.phases.forEach((p, i) => p.rows.forEach((r) => r.hazards.forEach((h, j) => { delete h.freq; delete h.sev; h.check = (i + j) % 2 ? '보완' : '적정'; })));
const ANALYZE_JSA = JSON.parse(JSON.stringify(ANALYZE_FS)); ANALYZE_JSA.evaluation = null; ANALYZE_JSA.result.phases.forEach((p) => p.rows.forEach((r) => r.hazards.forEach((h) => { delete h.freq; delete h.sev; })));
const server = http.createServer((req, res) => {
  let rel; try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { rel = '/'; }
  if (rel === '/') rel = '/index.html';
  const fp = path.join(ROOT, rel);
  fs.readFile(fp, (e, data) => { if (e) { res.writeHead(404); res.end('nf'); return; } res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(data); });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.PW_EXE || undefined });
fs.mkdirSync(SHOTS, { recursive: true });
try {
  for (const [vp, tag] of [[{ width: 1440, height: 900 }, 'pc-1440'], [{ width: 390, height: 844 }, 'mobile-390']]) {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    let cur = ANALYZE_FS;
    await page.route('**/api/jsa-analyze', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(cur) }));
    await page.route('**/api/jsa-upgrade', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'stub', message: 'stub' }) }));
    await page.goto('http://127.0.0.1:' + port + '/jsa.html?test=1', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    const ord = await page.evaluate(() => {
      const m = document.getElementById('secMethodFirst'), q = document.getElementById('quickStart'), p = document.getElementById('secPhoto');
      const pos = (el) => el ? el.getBoundingClientRect().top + window.scrollY : -1;
      const vis = (el) => !!el && !!(el.offsetWidth || el.offsetHeight) && !el.closest('[hidden]');
      return { m: pos(m), q: pos(q), p: pos(p), mVis: vis(m), evalInOpen: !!(document.getElementById('evalBox') && document.getElementById('evalBox').closest('details:not([open])')) };
    });
    ok(ord.mVis && ord.m >= 0 && ord.m < ord.q && ord.m < ord.p && !ord.evalInOpen, 'R7-UI-' + tag, '위험성평가 방법 선택이 첫 화면(작업·사진 입력보다 먼저)에 보인다', ord);
    await page.screenshot({ path: path.join(SHOTS, tag + '-r7-method-first.png') });
    /* JSA 기본: 4열·평가 메모 없음·제목 위험성평가 (JSA) */
    cur = ANALYZE_JSA;
    await page.locator('#fTaskName').fill('컨베이어 청소');
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1200);
    const jsa = await page.evaluate(() => ({ html: document.getElementById('previewInner').innerHTML, text: document.getElementById('previewInner').innerText, heads: [...document.querySelectorAll('#previewInner .jsa-analysis thead th')].map((t) => t.textContent.replace(/\s/g, '')) }));
    ok(/위험성평가 \(JSA\)/.test(jsa.html) && !/\[평가\]/.test(jsa.text) && !/재검토|판정 /.test(jsa.text) && jsa.heads.join('|') === '|구분|작업내용|위험요소|안전대책', 'R7-PROJ-' + tag, 'JSA(기본)은 작업·위험·대책 4열만 — 점수·판정 메모 없이 기법 제목', { heads: jsa.heads });
    /* 빈도×강도: 전용 표 + 기법 제목 */
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(300);
    cur = ANALYZE_FS;
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const fs1 = await page.evaluate(() => ({ html: document.getElementById('previewInner').innerHTML, text: document.getElementById('previewInner').innerText }));
    ok(/빈도\(가능성\)|빈도/.test(fs1.text) && /강도/.test(fs1.text) && /등급/.test(fs1.text) && !/판정\s/.test(fs1.text), 'R7-PROJ-FS-' + tag, '빈도×강도 선택 시 빈도·강도·위험도·등급 전용 표만(판정 없음)', fs1.text.slice(0, 120));
    await page.screenshot({ path: path.join(SHOTS, tag + '-r7-freqsev.png') });
    /* 체크리스트: 판정 열만(빈도·강도 없음) */
    await page.locator('#evalMethodSelect [data-eval="checklist"]').click();
    await page.waitForTimeout(300);
    cur = ANALYZE_CHK;
    await page.locator('#btnAnalyze').click();
    await page.waitForTimeout(1400);
    const chk = await page.evaluate(() => ({ text: document.getElementById('previewInner').innerText, html: document.getElementById('previewInner').innerHTML }));
    ok(/적정/.test(chk.text) || /판정/.test(chk.text) ? !/빈도\(가능성\)/.test(chk.text) && !/강도\(중대성\)/.test(chk.text) : false, 'R7-PROJ-CHK-' + tag, '체크리스트 선택 시 판정 열만 — 빈도·강도 열·메모 없음', chk.text.slice(0, 100));
    /* 허용값 밖 원문 비노출 — 빈도×강도 기법에서 확인 */
    await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
    await page.waitForTimeout(250);
    const inv = await page.evaluate(() => {
      const r = window.JSAEval.rules() || {};
      const p = { hazard: '감전', measure: 'LOTO', freq: '2026-03-14-AB12', sev: '2' };
      window.JSAEval.applyPairEval(p, r, 'ensure');
      const sel = document.querySelector('#evalResultWrap .ev-desk select[data-field="freq"]');
      return { freq: p.freq || '', sev: p.sev || '', ss: p.scoreSource, ep: p.evalPending || '', selHtml: sel ? sel.outerHTML : '' };
    });
    ok(!inv.freq && inv.ss === 'pending' && /척도 밖/.test(inv.ep) && !/2026-03-14-AB12/.test(inv.ep) && !/2026-03-14-AB12/.test(inv.selHtml), 'R7-RAW-' + tag, '허용값 밖 원문(날짜·ID 모양)은 값·선택상자·안내 어디에도 남지 않는다', inv);
    await ctx.close();
  }
} catch (e) { fail++; console.log('FAIL  R7-EXC ' + (e && e.stack || e).toString().split('\n').slice(0, 3).join(' | ')); }
finally { await browser.close(); server.close(); }
console.log('\n---\n' + pass + '/' + (pass + fail) + ' passed · uniqueIds=' + seen.size);
process.exit(fail ? 1 : 0);
