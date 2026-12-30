/* PR #65 R9 표적 확인 — 릴리 R8 회신 잔여 1건(#8208594995) 보완 (오프라인·0원)
   문서 커버리지 해제 판정이 복원 행을 「행 수」가 아니라 「고유한 원본 ID(sourceOmitted)」로 세는지 확인
   [1] 합성 문서 — 실제 unresolvedEvalInfo / evalOutputBlocked
       · missing=2, restored=1, 두 확인 행이 같은 sourceOmitted('id-1') → 차단 (JSON 왕복 전후 동일) — 핵심 재현
       · 서로 다른 ID 2개 확인 → 해제 · 저장된 기대 ID(missingSourceIds) 가 남으면 해제 금지
       · 중복 행 + HOLD 행 → 차단 · 같은 ID 의 중복 행이 더 있어도 기대 ID 가 모두 확인되면 해제
   [2] 실제 reconcileReverseCoverage(debugApplyUpgrade) — 클라이언트 복원 → 확인 → 중복 ID → JSON 왕복
   [3] 서버가 이미 복원한 경로 — 서버 missingSourceIds 가 analysisMeta.reverseCoverage 에 보존되고,
       기대 ID 가 확인되지 않으면(다른 ID 로 바뀌면) 유일 확인 1건이어도 차단 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.R9_SHOTS || path.join(ROOT, 'deliverables', 'pr65-r9', 'screens');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' };

let pass = 0, fail = 0; const seen = new Set();
function ok(cond, id, label, detail) {
  if (seen.has(id)) throw new Error('duplicate id ' + id);
  seen.add(id);
  const tag = id + ' ' + label + (detail !== undefined ? '  — ' + JSON.stringify(detail) : '');
  if (cond) { pass++; console.log('PASS  ' + tag); } else { fail++; console.log('FAIL  ' + tag); }
}

const server = http.createServer(function (req, res) {
  let rel; try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { rel = '/'; }
  if (rel === '/') rel = '/index.html';
  const fp = path.join(ROOT, rel);
  fs.readFile(fp, function (e, data) { if (e) { res.writeHead(404); res.end('nf'); return; } res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(data); });
});
await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
const port = server.address().port;
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.PW_EXE || undefined });
fs.mkdirSync(SHOTS, { recursive: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', function (m) { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', function (e) { errors.push('PAGEERROR ' + e.message); });
  await page.route('**/api/jsa-analyze', function (route) { route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'stub', message: 'stub' }) }); });
  await page.route('**/api/jsa-upgrade', function (route) { route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'stub', message: 'stub' }) }); });
  await page.goto('http://127.0.0.1:' + port + '/jsa.html?test=1', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await page.locator('#evalMethodSelect [data-eval="freq_sev"]').click();
  await page.waitForTimeout(400);

  console.log('\n[1] 합성 문서 — 고유 원본 ID 카운트 (실제 unresolvedEvalInfo·evalOutputBlocked, JSON 왕복 포함)');
  const cov = await page.evaluate(function () {
    function pair(extra) { return Object.assign({ hazard: '감전 위험', measure: '전원 차단', freq: '2', sev: '2', score: '4', grade: '보통', scoreSource: 'computed' }, extra || {}); }
    function restored(id, extra) { return pair(Object.assign({ hazard: '질식 위험', measure: '산소농도 측정', sourceOmitted: id, evalEdited: '1' }, extra || {})); }
    var heldExtra = { scoreSource: 'pending', evalIssue: 'source_omitted', evalPending: '확인 필요', reviewRequired: '1', defaulted: '1', defaultFields: 'freq,sev' };
    var base = { task: 'LOTO', hazards: [pair()] };
    function rrow(h) { return { task: '원본 항목 복원', hazards: [h] }; }
    function mk(rc, rows) { return { meta: {}, flow: [], phases: [{ phase: '1. 작업전', rows: rows }], analysisMeta: { reverseCoverage: rc } }; }
    var RC_DUP = { sourceTotal: 4, covered: 2, missing: 2, restored: 1, missingSourceIds: ['id-1', 'id-2'], incomplete: true, truncated: false };
    var RC_DUP_NOEXP = { sourceTotal: 4, covered: 2, missing: 2, restored: 1, missingSourceIds: [], incomplete: true, truncated: false };
    /* ① 릴리 재현: missing=2, restored=1, 두 확인 행이 같은 sourceOmitted 'id-1' */
    var dup = mk(RC_DUP, [base, rrow(restored('id-1')), rrow(restored('id-1'))]);
    /* ② 기대 ID 목록 없이도 같은 중복 행은 고유 1개로만 센다 */
    var dupNoExp = mk(RC_DUP_NOEXP, [base, rrow(restored('id-1')), rrow(restored('id-1'))]);
    /* ③ 서로 다른 ID 2개 확인 + 저장된 기대 ID 일치 → 해제 */
    var distinct = mk(RC_DUP, [base, rrow(restored('id-1')), rrow(restored('id-2'))]);
    /* ④ 행 수는 2개지만 기대 ID('id-2')가 확인되지 않음(다른 ID 'id-3') → 차단 */
    var wrongId = mk(RC_DUP, [base, rrow(restored('id-1')), rrow(restored('id-3'))]);
    /* ⑤ 누락 3건 중 2개 ID만 확인 → 차단 */
    var partial3 = mk({ sourceTotal: 5, covered: 2, missing: 3, restored: 2, missingSourceIds: ['id-1', 'id-2', 'id-3'], incomplete: true, truncated: false },
      [base, rrow(restored('id-1')), rrow(restored('id-2'))]);
    /* ⑥ 중복 확인 행 + 같은 ID 의 HOLD 행 → 행 HOLD 로 차단 */
    var dupHeld = mk(RC_DUP, [base, rrow(restored('id-1')), rrow(restored('id-1')), rrow(restored('id-2', heldExtra))]);
    /* ⑦ 기대 ID 모두 확인 + 같은 ID 의 중복 확인 행이 더 있어도 해제(중복은 1건으로만 셈) */
    var extraDup = mk(RC_DUP, [base, rrow(restored('id-1')), rrow(restored('id-2')), rrow(restored('id-1'))]);
    /* ⑧ 누락 1건 · 같은 ID 확인 행 2개 → 그 1건은 확인됨 → 해제 */
    var oneDup = mk({ sourceTotal: 2, covered: 1, missing: 1, restored: 1, missingSourceIds: ['id-1'], incomplete: true, truncated: false },
      [base, rrow(restored('id-1')), rrow(restored('id-1'))]);
    /* ⑨ 기대 ID 목록 없는 기존 정상 해제(missing=1, 확인 1행) — 그대로 해제 */
    var oneOk = mk({ sourceTotal: 2, covered: 1, missing: 1, restored: 1, incomplete: true, truncated: false }, [base, rrow(restored('id-1'))]);
    /* ⑩ 기대 ID 목록 없는 기존 부분 복원(missing=2, 확인 1행) — 그대로 차단 */
    var onePartial = mk({ sourceTotal: 4, covered: 2, missing: 2, restored: 1, incomplete: true, truncated: false }, [base, rrow(restored('id-1'))]);
    var call = function (d) {
      var b = window.JSA.evalOutputBlocked(d);
      var inf = window.JSA.unresolvedEvalInfo(d);
      var dl = inf.coverage.filter(function (x) { return x.docLevel; })[0] || null;
      return { blocked: b.blocked, kind: b.kind, cov: inf.coverage.length, docLevel: inf.coverage.filter(function (x) { return x.docLevel; }).length,
        confirmedUnique: dl ? dl.confirmedUnique : null, expectedMissing: dl ? dl.expectedMissing : null };
    };
    var rt = function (d) { return JSON.parse(JSON.stringify(d)); };
    return {
      dup: call(dup), dupReopened: call(rt(dup)),
      dupNoExp: call(dupNoExp), dupNoExpReopened: call(rt(dupNoExp)),
      distinct: call(distinct), distinctReopened: call(rt(distinct)),
      wrongId: call(wrongId), wrongIdReopened: call(rt(wrongId)),
      partial3: call(partial3), dupHeld: call(dupHeld),
      extraDup: call(extraDup), oneDup: call(oneDup),
      oneOk: call(oneOk), onePartial: call(onePartial)
    };
  });
  ok(cov.dup.blocked === true && cov.dup.kind === 'coverage' && cov.dup.docLevel === 1, 'R9-DUP-DOC', 'missing=2·restored=1·같은 sourceOmitted(id-1) 확인 행 2개 → 차단(고유 ID 1개)', cov.dup);
  ok(cov.dup.confirmedUnique === 1 && cov.dup.expectedMissing === 1, 'R9-DUP-COUNTS', '차단 사유 — 고유 확인 ID 1 · 남은 기대 ID 1(id-2)', cov.dup);
  ok(cov.dupReopened.blocked === true && cov.dupReopened.docLevel === 1, 'R9-DUP-ROUNDTRIP', 'JSON 직렬화 왕복(저장·재열기) 후에도 같은 차단', cov.dupReopened);
  ok(cov.dupNoExp.blocked === true && cov.dupNoExp.docLevel === 1 && cov.dupNoExp.confirmedUnique === 1, 'R9-DUP-NOEXPECTED', '저장된 기대 ID 목록이 없어도 중복 행은 고유 1개로만 세어 차단(1<2)', cov.dupNoExp);
  ok(cov.dupNoExpReopened.blocked === true && cov.dupNoExpReopened.docLevel === 1, 'R9-DUP-NOEXPECTED-ROUNDTRIP', '기대 ID 목록 없는 중복 행 문서도 JSON 왕복 후 차단 유지', cov.dupNoExpReopened);
  ok(cov.distinct.blocked === false && cov.distinct.cov === 0, 'R9-DISTINCT-OK', '서로 다른 ID 2개 확인 · 기대 ID 2개 모두 충족 → 커버리지 해제', cov.distinct);
  ok(cov.distinctReopened.blocked === false && cov.distinctReopened.cov === 0, 'R9-DISTINCT-ROUNDTRIP', '서로 다른 ID 확인 문서는 JSON 직렬화 왕복 후에도 해제 유지', cov.distinctReopened);
  ok(cov.wrongId.blocked === true && cov.wrongId.docLevel === 1 && cov.wrongId.confirmedUnique === 2 && cov.wrongId.expectedMissing === 1, 'R9-EXPECTED-MISMATCH', '행 2개(서로 다른 ID)지만 기대 ID(id-2) 대신 id-3 → 남은 기대 ID 로 차단', cov.wrongId);
  ok(cov.wrongIdReopened.blocked === true && cov.wrongIdReopened.docLevel === 1, 'R9-EXPECTED-MISMATCH-ROUNDTRIP', '기대 ID 불일치 차단은 JSON 왕복 후에도 유지', cov.wrongIdReopened);
  ok(cov.partial3.blocked === true && cov.partial3.docLevel === 1 && cov.partial3.confirmedUnique === 2 && cov.partial3.expectedMissing === 1, 'R9-PARTIAL3', '누락 3건 중 고유 확인 ID 2개 → 1건 남음 → 차단', cov.partial3);
  ok(cov.dupHeld.blocked === true && cov.dupHeld.cov >= 1, 'R9-DUP-AND-HELD', '중복 확인 행 + 같은 ID 의 HOLD 행 → 행 커버리지로 차단', cov.dupHeld);
  ok(cov.extraDup.blocked === false && cov.extraDup.cov === 0, 'R9-EXTRA-DUP-OK', '기대 ID 2개가 모두 확인되고 같은 ID 중복 확인 행이 더 있어도 해제(중복은 고유 1개)', cov.extraDup);
  ok(cov.oneDup.blocked === false && cov.oneDup.cov === 0, 'R9-ONE-DUP-OK', '누락 1건 · 같은 ID 확인 행 2개 → 그 1건은 확인됨 → 해제', cov.oneDup);
  ok(cov.oneOk.blocked === false && cov.oneOk.cov === 0, 'R9-ONE-OK', '기존 정상 해제(missing=1, 확인 1행, 기대 ID 없음) — 회귀 없음', cov.oneOk);
  ok(cov.onePartial.blocked === true && cov.onePartial.docLevel === 1, 'R9-ONE-PARTIAL', '기존 부분 복원 차단(missing=2, 확인 1행) — 회귀 없음', cov.onePartial);

  console.log('\n[2] 실제 reconcileReverseCoverage 경유 — 클라이언트 복원 → 확인 → 같은 ID 중복 → JSON 왕복');
  const e2e = await page.evaluate(function () {
    var src = [
      { sourceId: 'p0_t0_r0', phaseName: '1. 작업전', taskName: 'LOTO 작업', hazard: '감전 위험', measure: '전원 차단', freq: '2', sev: '2', evalEdited: '1', scoreSource: 'computed' },
      { sourceId: 'p0_t1_r0', phaseName: '1. 작업전', taskName: '환기 작업', hazard: '질식 위험', measure: '환기 및 농도 확인', freq: '2', sev: '2' },
      { sourceId: 'p0_t2_r0', phaseName: '1. 작업전', taskName: '용접 작업', hazard: '화상 위험', measure: '방열복 착용', freq: '2', sev: '2' }
    ];
    var out = { diagnosis: {}, limitations: [], upgraded: { meta: {}, flowSteps: ['1. 확인'], items: [{ phase: '1. 작업전', rows: [
      { work: 'LOTO 작업', hazard: '감전 위험', control: '전원 차단', hazards: [{ hazard: '감전 위험', control: '전원 차단', measure: '전원 차단', freq: '2', sev: '2', score: '4', grade: '보통', scoreSource: 'computed' }], evidence: '기존 문서', needCheck: false }
    ] }] } };
    window.JSA.debugApplyUpgrade(out, { model: 'stub', detailLevel: 'simple' }, { sourceItems: src, sourceItemsTruncated: false });
    var doc = window.JSA.state.doc;
    var rc0 = doc.analysisMeta && doc.analysisMeta.reverseCoverage;
    var restored0 = doc.phases.flatMap(function (ph) { return ph.rows.flatMap(function (r) { return r.hazards || []; }); }).filter(function (h) { return !!h.sourceOmitted; });
    var blk0 = window.JSA.evalOutputBlocked(doc);
    /* 사람이 모든 쌍을 확인(기본값 해제 + 편집) */
    var ev = window.JSAEval; var r = ev.rules();
    doc.phases.flatMap(function (ph) { return ph.rows.flatMap(function (x) { return x.hazards || []; }); }).forEach(function (p) {
      ['freq', 'sev'].forEach(function (f) { ev.confirmDefaultField(p, f, r); });
      p.evalEdited = '1';
      ev.applyPairEval(p, r, 'edit');
    });
    var blk1 = window.JSA.evalOutputBlocked(doc);
    var inf1 = window.JSA.unresolvedEvalInfo(doc);
    /* 같은 ID 중복 — 복원 행 하나를 다른 복원 행과 같은 sourceOmitted/sourceId 로 바꾼다(중복 행) */
    var dupTarget = restored0[1] || restored0[0];
    var keep = restored0[0];
    var origSo = dupTarget.sourceOmitted; var origSid = dupTarget.sourceId || '';
    dupTarget.sourceOmitted = keep.sourceOmitted; dupTarget.sourceId = keep.sourceOmitted;
    var blkDup = window.JSA.evalOutputBlocked(doc);
    var infDup = window.JSA.unresolvedEvalInfo(doc);
    var reopened = JSON.parse(JSON.stringify(doc));
    var blkDupRt = window.JSA.evalOutputBlocked(reopened);
    /* 원래 ID 복원 → 다시 해제 */
    dupTarget.sourceOmitted = origSo; dupTarget.sourceId = origSid;
    var blkBack = window.JSA.evalOutputBlocked(doc);
    var dl = function (inf) { return (inf.coverage.filter(function (x) { return x.docLevel; })[0]) || null; };
    return {
      rc0: rc0 ? { missing: rc0.missing, restored: rc0.restored, incomplete: rc0.incomplete, ids: (rc0.missingSourceIds || []).slice() } : null,
      restoredIds: restored0.map(function (h) { return h.sourceOmitted; }).sort(),
      before: { blocked: blk0.blocked, kind: blk0.kind, cov: (blk0.info && blk0.info.coverage || []).length },
      after: { blocked: blk1.blocked, cov: inf1.coverage.length },
      dup: { blocked: blkDup.blocked, kind: blkDup.kind, cov: infDup.coverage.length, docLevel: infDup.coverage.filter(function (x) { return x.docLevel; }).length, dl: dl(infDup) },
      dupRt: { blocked: blkDupRt.blocked, docLevel: blkDupRt.blocked ? (blkDupRt.info.coverage.filter(function (x) { return x.docLevel; }).length) : 0 },
      back: { blocked: blkBack.blocked }
    };
  });
  ok(e2e.rc0 && e2e.rc0.missing === 2 && e2e.rc0.restored === 2 && e2e.rc0.incomplete === true && e2e.rc0.ids.includes('p0_t1_r0') && e2e.rc0.ids.includes('p0_t2_r0'), 'R9-E2E-RC', '클라이언트 reconcile — 누락 2·복원 2·기대 ID 2개 저장', e2e.rc0);
  ok(JSON.stringify(e2e.restoredIds) === JSON.stringify(['p0_t1_r0', 'p0_t2_r0']), 'R9-E2E-RESTORED', '누락 원본 2건이 각자의 sourceOmitted 로 복원', e2e.restoredIds);
  ok(e2e.before.blocked === true && e2e.before.kind === 'coverage', 'R9-E2E-BEFORE', '확인 전 — 커버리지 차단', e2e.before);
  ok(e2e.after.blocked === false && e2e.after.cov === 0, 'R9-E2E-CONFIRMED', '서로 다른 ID 2개를 사람이 확인 → 해제', e2e.after);
  ok(e2e.dup.blocked === true && e2e.dup.kind === 'coverage' && e2e.dup.docLevel === 1 && e2e.dup.cov >= 1, 'R9-E2E-DUP-ID', '복원 행 하나를 같은 sourceOmitted(p0_t1_r0) 로 중복 → 유일 확인 1개 → 다시 차단(문서 블록)', e2e.dup);
  ok(e2e.dup.dl && e2e.dup.dl.confirmedUnique === 1 && e2e.dup.dl.expectedMissing === 1, 'R9-E2E-DUP-COUNTS', '중복 차단 사유 — 고유 확인 1 · 남은 기대 ID 1(p0_t2_r0)', e2e.dup.dl);
  ok(e2e.dupRt.blocked === true && e2e.dupRt.docLevel === 1, 'R9-E2E-DUP-ROUNDTRIP', '중복 ID 문서는 JSON 직렬화 왕복(저장·재열기) 후에도 차단', e2e.dupRt);
  ok(e2e.back.blocked === false, 'R9-E2E-BACK', '원래 ID 로 되돌리면 다시 해제', e2e.back);

  console.log('\n[3] 서버가 이미 복원한 경로 — 서버 missingSourceIds 보존·기대 ID 1:1 확인');
  const srv = await page.evaluate(function () {
    var src = [
      { sourceId: 'p0_t0_r0', phaseName: '1. 작업전', taskName: 'LOTO 작업', hazard: '감전 위험', measure: '전원 차단', freq: '2', sev: '2', evalEdited: '1', scoreSource: 'computed' },
      { sourceId: 'p0_t1_r0', phaseName: '1. 작업전', taskName: '환기 작업', hazard: '질식 위험', measure: '환기 및 농도 확인', freq: '2', sev: '2' }
    ];
    var out = { diagnosis: {}, limitations: [], upgraded: { meta: {}, flowSteps: ['1. 확인'], items: [{ phase: '1. 작업전', rows: [
      { work: 'LOTO 작업', hazard: '감전 위험', control: '전원 차단', hazards: [{ hazard: '감전 위험', control: '전원 차단', measure: '전원 차단', freq: '2', sev: '2', score: '4', grade: '보통', scoreSource: 'computed', sourceId: 'p0_t0_r0' }], evidence: '기존 문서', needCheck: false },
      { work: '환기 작업', hazard: '질식 위험', control: '환기 및 농도 확인', hazards: [{ hazard: '질식 위험', control: '환기 및 농도 확인', measure: '환기 및 농도 확인', freq: '2', sev: '2', sourceId: 'p0_t1_r0', sourceOmitted: 'p0_t1_r0', scoreSource: 'pending', evalIssue: 'source_omitted', evalPending: '확인 필요', reviewRequired: '1', defaulted: '1', defaultFields: 'freq,sev' }], evidence: '기존 문서 · AI 출력 누락 복원(HOLD)', needCheck: true }
    ] }] }, reverseCoverage: { sourceTotal: 2, covered: 1, missing: 1, restored: 1, missingSourceIds: ['p0_t1_r0'], incomplete: true, truncated: false } };
    window.JSA.debugApplyUpgrade(out, { model: 'stub', detailLevel: 'simple' }, { sourceItems: src, sourceItemsTruncated: false });
    var doc = window.JSA.state.doc;
    var rc = doc.analysisMeta && doc.analysisMeta.reverseCoverage;
    var pairs = doc.phases.flatMap(function (ph) { return ph.rows.flatMap(function (x) { return x.hazards || []; }); });
    var restored = pairs.filter(function (h) { return !!h.sourceOmitted; })[0];
    var blk0 = window.JSA.evalOutputBlocked(doc);
    var ev = window.JSAEval; var r = ev.rules();
    pairs.forEach(function (p) { ['freq', 'sev'].forEach(function (f) { ev.confirmDefaultField(p, f, r); }); p.evalEdited = '1'; ev.applyPairEval(p, r, 'edit'); });
    var blk1 = window.JSA.evalOutputBlocked(doc);
    /* 기대 ID 와 다른 ID 로 바뀐 확인 행 — 고유 확인 1건이라도 기대 ID(p0_t1_r0)가 남아 차단 */
    if (restored) { restored.sourceOmitted = 'zz-unknown'; restored.sourceId = 'zz-unknown'; }
    var blkTamper = window.JSA.evalOutputBlocked(doc);
    var infTamper = window.JSA.unresolvedEvalInfo(doc);
    var dl = infTamper.coverage.filter(function (x) { return x.docLevel; })[0] || null;
    return {
      rc: rc ? { missing: rc.missing, restored: rc.restored, incomplete: rc.incomplete, ids: (rc.missingSourceIds || []).slice() } : null,
      before: { blocked: blk0.blocked, kind: blk0.kind },
      after: { blocked: blk1.blocked },
      tamper: { blocked: blkTamper.blocked, kind: blkTamper.kind, docLevel: infTamper.coverage.filter(function (x) { return x.docLevel; }).length, dl: dl ? { cu: dl.confirmedUnique, em: dl.expectedMissing } : null }
    };
  });
  ok(srv.rc && srv.rc.missing === 1 && srv.rc.restored === 1 && srv.rc.incomplete === true && srv.rc.ids.includes('p0_t1_r0'), 'R9-SERVER-IDS-PERSISTED', '서버가 이미 복원한 경우에도 서버 missingSourceIds(p0_t1_r0)가 analysisMeta.reverseCoverage 에 보존', srv.rc);
  ok(srv.before.blocked === true && srv.before.kind === 'coverage', 'R9-SERVER-BEFORE', '확인 전 — 서버 복원 행 HOLD 로 차단', srv.before);
  ok(srv.after.blocked === false, 'R9-SERVER-CONFIRM', '사람이 복원 행을 확인(기본값 해제+편집) → 해제', srv.after);
  ok(srv.tamper.blocked === true && srv.tamper.kind === 'coverage' && srv.tamper.docLevel === 1 && srv.tamper.dl && srv.tamper.dl.cu === 1 && srv.tamper.dl.em === 1, 'R9-SERVER-EXPECTED-HOLD', '기대 ID(p0_t1_r0) 대신 다른 ID(zz-unknown) 확인 행 1개 → 고유 1건이어도 남은 기대 ID 로 차단', srv.tamper);

  await page.screenshot({ path: path.join(SHOTS, 'r9-jsa-page.png') }).catch(function () {});
  ok(errors.length === 0, 'R9-CONSOLE-0', '콘솔 오류 0', errors.slice(0, 3));
  await ctx.close();
} catch (e) {
  fail++; console.log('FAIL  R9-EXC ' + ((e && e.stack) || e).toString().split('\n').slice(0, 3).join(' | '));
} finally { await browser.close(); server.close(); }
console.log('\n---\n' + pass + '/' + (pass + fail) + ' passed · uniqueIds=' + seen.size);
process.exit(fail ? 1 : 0);
