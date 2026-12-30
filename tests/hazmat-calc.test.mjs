/**
 * 위험물 지정수량 · 혼재 · 다법규 판정 계산기 — 단위 테스트 (node:test)
 *   실행: node --test tests/hazmat-calc.test.mjs
 *   범위: 별표 1 분류·단위 환산·R값 계산·혼재(별표 19/18)·제조소등 법적 기준·
 *         헤더 매핑·CSV/XLSX 파싱·내보내기·다법규(내장 65 + KReACH 확장 148 + 실시간 변환)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const Core = require(path.join(ROOT, 'js/hazmat-calc-core.js'));
const CAT = require(path.join(ROOT, 'js/hazmat-catalog.js'));
const X = require(path.join(ROOT, 'js/hazmat-xlsx.js'));
const chemData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/chemData.json'), 'utf8'));
const chemExtra = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/hazmatChemExtra.json'), 'utf8'));
const index = Core.buildChemIndex(chemData.substances, chemExtra);

function rowsEval(rows) { return Core.evaluateAll(rows); }
function findFinding(res, pred) { return res.mixing.findings.find(pred); }

test('별표 1 사전 — 구조·규모·정확도 기본 검사', () => {
  assert.ok(CAT.ITEMS.length >= 100, '대표 품목 100종 이상');
  assert.ok(CAT.ITEMS.reduce((a, b) => a + b.aliases.length, 0) >= 500, '별칭 500개 이상');
  const ids = new Set();
  for (const it of CAT.ITEMS) {
    assert.ok(!ids.has(it.id), 'id 중복 ' + it.id); ids.add(it.id);
    assert.ok(it.threshold > 0, it.name + ' 지정수량 > 0');
    assert.ok(it.unit === 'kg' || it.unit === 'L', it.name + ' 단위 kg/L');
    assert.ok(it.cls >= 1 && it.cls <= 6);
    assert.ok(it.aliases.length >= 1);
  }
  for (const n of [1, 2, 3, 4, 5, 6]) assert.ok(CAT.ITEMS.some((i) => i.cls === n && !i.aliasOnly), '제' + n + '류 대표 품목');
  // 제5류 2024.7.31. 시행 지정수량
  const per = CAT.ITEMS.find((i) => i.sub === '유기과산화물' && !i.aliasOnly);
  const nitro = CAT.ITEMS.find((i) => i.sub === '니트로화합물' && !i.aliasOnly);
  const hydrox = CAT.ITEMS.find((i) => i.sub === '히드록실아민' && !i.aliasOnly);
  assert.equal(per.threshold, 10); assert.equal(nitro.threshold, 200); assert.equal(hydrox.threshold, 100);
  // 제조소등 12종 + 암반탱크저장소
  const fkeys = CAT.FACILITIES.map((f) => f.key);
  for (const k of ['제조소', '옥내저장소', '옥외저장소', '옥외탱크저장소', '옥내탱크저장소', '지하탱크저장소', '간이탱크저장소', '이동탱크저장소', '주유취급소', '판매취급소', '이송취급소', '일반취급소', '암반탱크저장소']) assert.ok(fkeys.includes(k), k);
  // 별표 19 부표 2 대칭·값 확인
  const g = CAT.MIX19.grid;
  for (let a = 1; a <= 6; a++) for (let b = a + 1; b <= 6; b++) assert.equal(g[String(a)][String(b)], g[String(b)][String(a)], '대칭 ' + a + '-' + b);
  assert.deepEqual(['1-6', '2-4', '2-5', '3-4', '4-5'].map((p) => { const [a, b] = p.split('-'); return g[a][b]; }), ['O', 'O', 'O', 'O', 'O']);
  assert.deepEqual(['1-2', '1-3', '1-4', '1-5', '2-3', '2-6', '3-5', '3-6', '4-6', '5-6'].map((p) => { const [a, b] = p.split('-'); return g[a][b]; }), ['X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X']);
});

test('품목 자동 분류 — 유별·성상·지정수량', () => {
  const cases = [
    ['가솔린', 4, 200, 'L', '제1석유류(비수용성)'],
    ['휘발유', 4, 200, 'L', '제1석유류(비수용성)'],
    ['아세톤', 4, 400, 'L', '제1석유류(수용성)'],
    ['메탄올', 4, 400, 'L', '알코올류'],
    ['에탄올', 4, 400, 'L', '알코올류'],
    ['이소프로필알코올', 4, 400, 'L', '알코올류'],
    ['IPA', 4, 400, 'L', '알코올류'],
    ['경유', 4, 1000, 'L', '제2석유류(비수용성)'],
    ['경유(디젤)', 4, 1000, 'L', '제2석유류(비수용성)'],
    ['자일렌', 4, 1000, 'L', '제2석유류(비수용성)'],
    ['o-자일렌', 4, 200, 'L', '제1석유류(비수용성)'],
    ['MEK', 4, 200, 'L', '제1석유류(비수용성)'],
    ['톨루엔', 4, 200, 'L', '제1석유류(비수용성)'],
    ['벤젠', 4, 200, 'L', '제1석유류(비수용성)'],
    ['중유', 4, 2000, 'L', '제3석유류(비수용성)'],
    ['에틸렌글리콜', 4, 4000, 'L', '제3석유류(수용성)'],
    ['글리세린', 4, 4000, 'L', '제3석유류(수용성)'],
    ['기어유', 4, 6000, 'L', '제4석유류'],
    ['아마인유', 4, 10000, 'L', '동식물유류'],
    ['이황화탄소', 4, 50, 'L', '특수인화물'],
    ['디에틸에테르', 4, 50, 'L', '특수인화물'],
    ['질산칼륨', 1, 300, 'kg', '질산염류'],
    ['질산은', 1, 300, 'kg', '질산염류'],
    ['과염소산칼륨', 1, 50, 'kg', '과염소산염류'],
    ['과염소산', 6, 300, 'kg', '과염소산'],
    ['과산화나트륨', 1, 50, 'kg', '무기과산화물'],
    ['과산화수소 36%', 6, 300, 'kg', '과산화수소'],
    ['과산화수소(36%)', 6, 300, 'kg', '과산화수소'],
    ['과산화벤조일', 5, 10, 'kg', '유기과산화물'],
    ['니트로셀룰로오스', 5, 10, 'kg', '질산에스테르류'],
    ['TNT', 5, 200, 'kg', '니트로화합물'],
    ['히드록실아민', 5, 100, 'kg', '히드록실아민'],
    ['황린', 3, 20, 'kg', '황린'],
    ['나트륨', 3, 10, 'kg', '나트륨'],
    ['탄화칼슘', 3, 300, 'kg', '칼슘 또는 알루미늄의 탄화물'],
    ['트리클로로실란', 3, 300, 'kg', '염소화규소화합물'],
    ['황', 2, 100, 'kg', '황'],
    ['적린', 2, 100, 'kg', '적린'],
    ['마그네슘', 2, 500, 'kg', '마그네슘'],
    ['고형알코올', 2, 1000, 'kg', '인화성 고체'],
    ['질산', 6, 300, 'kg', '질산'],
    ['질산 65%', null, null, null, null],
    ['과산화수소 30%', null, null, null, null],
    ['수산화칼륨', null, null, null, null],
    ['염화칼륨', null, null, null, null]
  ];
  for (const [name, cls, th, unit, sub] of cases) {
    const r = Core.classifyItem(name);
    if (cls === null) {
      assert.ok(r.nonHazard || !r.cls, name + ' → 위험물 비대상/미분류');
      continue;
    }
    assert.equal(r.nonHazard, false, name + ' 위험물');
    assert.equal(r.cls, cls, name + ' 유별');
    assert.equal(r.threshold, th, name + ' 지정수량');
    assert.equal(r.unit, unit, name + ' 단위');
    assert.equal(r.subclass, sub, name + ' 세부품명');
  }
  // 비위험물·고압가스
  const water = Core.classifyItem('물'); assert.equal(water.nonHazard, true);
  const lpg = Core.classifyItem('LPG'); assert.equal(lpg.nonHazard, true); assert.match(lpg.reason, /고압가스/);
  // 미분류 + 유별 힌트 + 지정수량 직접입력
  const un = Core.classifyItem('알수없는용액'); assert.equal(un.matched, false);
  const hint = Core.classifyItem('알수없는용액', { classHint: '제4류', threshold: 500, thresholdUnit: 'L' });
  assert.equal(hint.cls, 4); assert.equal(hint.threshold, 500); assert.equal(hint.unit, 'L');
  // 농도 확인 경고
  const h2o2 = Core.classifyItem('과산화수소'); assert.equal(h2o2.cls, 6); assert.ok(h2o2.warnings.some((w) => /36/.test(w)));
  const hno3 = Core.classifyItem('질산'); assert.equal(hno3.cls, 6); assert.ok(hno3.warnings.some((w) => /1\.49/.test(w)));
  // 알칼리금속 과산화물 태그
  const alk = Core.evaluateRow({ name: '과산화나트륨', qty: 10, unit: 'kg' }, 0);
  assert.ok(alk.tags.includes('alkaliPeroxide'));
  const nonAlk = Core.evaluateRow({ name: '과산화바륨', qty: 10, unit: 'kg' }, 0);
  assert.ok(!nonAlk.tags.includes('alkaliPeroxide'));
});

test('단위 환산 · 밀도 환산 · 경계값(0·음수·빈값·단위 불일치)', () => {
  assert.equal(Core.toBase(500, 'kg'), 500);
  assert.equal(Core.toBase(500000, 'g'), 500);
  assert.equal(Core.toBase(1.5, 't'), 1500);
  assert.equal(Core.toBase(2, 'kL'), 2000);
  assert.equal(Core.toBase(1, 'm3'), 1000);
  assert.equal(Core.toBase(1, '㎥'), 1000);
  assert.equal(Core.toBase(500, 'mL'), 0.5);
  assert.equal(Core.normalizeUnit('리터'), 'L');
  assert.equal(Core.normalizeUnit('KG'), 'kg');

  // 질량 단위 t → kg 환산
  let r = Core.evaluateRow({ name: '황', qty: 0.5, unit: 't' }, 0);
  assert.equal(r.status, 'ok'); assert.equal(r.qtyBase, 500); assert.ok(Math.abs(r.ratio - 5) < 1e-9);
  // g → kg
  r = Core.evaluateRow({ name: '과산화수소 36%', qty: 500000, unit: 'g' }, 0);
  assert.ok(Math.abs(r.ratio - 500 / 300) < 1e-9);
  // kL · m³ → L
  r = Core.evaluateRow({ name: '톨루엔', qty: 2, unit: 'kL' }, 0); assert.ok(Math.abs(r.ratio - 10) < 1e-9);
  r = Core.evaluateRow({ name: '경유', qty: 0.5, unit: 'm3' }, 0); assert.ok(Math.abs(r.ratio - 0.5) < 1e-9);
  // 단위 불일치 → 밀도 없으면 오류, 있으면 환산
  r = Core.evaluateRow({ name: '톨루엔', qty: 100, unit: 'kg' }, 0);
  assert.equal(r.status, 'unit_mismatch'); assert.equal(r.ratio, null); assert.match(r.messages.join(' '), /단위 불일치/);
  r = Core.evaluateRow({ name: '톨루엔', qty: 100, unit: 'kg', density: 0.87 }, 0);
  assert.equal(r.status, 'ok'); assert.ok(Math.abs(r.ratio - (100 / 0.87) / 200) < 1e-9); assert.equal(r.converted.unit, 'L');
  // 부피 → 질량(지정수량 kg) 환산
  r = Core.evaluateRow({ name: '과산화수소 36%', qty: 100, unit: 'L', density: 1.1 }, 0);
  assert.equal(r.status, 'ok'); assert.ok(Math.abs(r.ratio - 110 / 300) < 1e-9); assert.equal(r.converted.unit, 'kg');
  // 음수 → 유효하지 않은 수량(0으로 잘라 확정하지 않음, R4)
  r = Core.evaluateRow({ name: '톨루엔', qty: -50, unit: 'L' }, 0);
  assert.equal(r.status, 'invalid_qty'); assert.equal(r.ratio, null); assert.equal(r.qty, -50); assert.ok(r.messages.some((m) => /음수/.test(m)));
  // 0 → 유효한 확인된 0, R 0
  r = Core.evaluateRow({ name: '톨루엔', qty: 0, unit: 'L' }, 0); assert.equal(r.status, 'ok'); assert.equal(r.ratio, 0); assert.equal(r.zeroConfirmed, true);
  // 빈 수량
  r = Core.evaluateRow({ name: '톨루엔', qty: '', unit: 'L' }, 0); assert.equal(r.status, 'no_qty');
  // 잘못된 단위
  r = Core.evaluateRow({ name: '톨루엔', qty: 10, unit: '박스' }, 0); assert.equal(r.status, 'invalid_unit');
  // 지정수량 0
  r = Core.evaluateRow({ name: '미지용액', qty: 10, unit: 'L', threshold: 0 }, 0); assert.equal(r.status, 'invalid_threshold');
  // 미분류 + 지정수량 직접입력 → R값은 참고 계산(확정 아님, R4)
  r = Core.evaluateRow({ name: '미지용액', qty: 50, unit: 'L', threshold: 200, thresholdUnit: 'L' }, 0);
  assert.equal(r.status, 'ok'); assert.equal(r.cls, null); assert.ok(Math.abs(r.ratio - 0.25) < 1e-9);
  assert.equal(r.unresolved, true); assert.equal(r.referenceOnly, true);
  // 미분류 + 지정수량 없음 → 계산 불가
  r = Core.evaluateRow({ name: '미지용액', qty: 50, unit: 'L' }, 0); assert.equal(r.status, 'unclassified'); assert.equal(r.ratio, null);
  // 지정수량 직접 수정 → 입력값 우선 + 경고
  r = Core.evaluateRow({ name: '톨루엔', qty: 100, unit: 'L', threshold: 100 }, 0);
  assert.equal(r.status, 'ok'); assert.ok(Math.abs(r.ratio - 1) < 1e-9); assert.equal(r.thresholdOverridden, true);
  // 단위 자동(빈 unit → 분류 품목 단위)
  r = Core.evaluateRow({ name: '아세톤', qty: 400, unit: '' }, 0); assert.equal(r.status, 'ok'); assert.equal(r.unitIn, 'L'); assert.ok(Math.abs(r.ratio - 1) < 1e-9);
  // 비위험물
  r = Core.evaluateRow({ name: '물', qty: 100, unit: 'L' }, 0); assert.equal(r.status, 'nonhazard'); assert.equal(r.ratio, null);
});

test('R값 집계 — 유별·제조소등별 소계와 비중', () => {
  const res = rowsEval([
    { name: '톨루엔', qty: 200, unit: 'L', facility: '옥내저장소' },
    { name: '아세톤', qty: 200, unit: 'L', facility: '옥내저장소' },
    { name: '경유', qty: 1000, unit: 'L', facility: '옥외탱크저장소' },
    { name: '질산칼륨', qty: 100, unit: 'kg', facility: '옥내저장소' },
    { name: '물', qty: 10, unit: 'L', facility: '옥내저장소' }
  ]);
  assert.ok(Math.abs(res.totalR - (1 + 0.5 + 1 + 1 / 3)) < 1e-9);
  assert.equal(res.validCount, 4); assert.equal(res.nonHazardCount, 1); assert.equal(res.issueCount, 0);
  assert.equal(res.classTotals['4'].count, 3);
  assert.ok(Math.abs(res.classTotals['4'].r - 2.5) < 1e-9);
  assert.ok(Math.abs(res.classTotals['1'].r - 1 / 3) < 1e-9);
  assert.ok(Math.abs(res.classTotals['4'].share - 2.5 / (2.5 + 1 / 3) * 100) < 1e-6);
  assert.equal(res.groupList.length, 2);
  const indoor = res.groups['옥내저장소'], outdoor = res.groups['옥외탱크저장소'];
  assert.ok(Math.abs(indoor.totalR - 1.5 - 1 / 3) < 1e-9);
  assert.ok(Math.abs(outdoor.totalR - 1) < 1e-9);
  assert.ok(Math.abs(indoor.share + outdoor.share - 100) < 1e-6);
  // 미지정 그룹
  const res2 = rowsEval([{ name: '톨루엔', qty: 100, unit: 'L' }]);
  assert.ok(res2.groups['__none__']); assert.equal(res2.groupList[res2.groupList.length - 1].key, '__none__');
  // 구간 경계
  assert.equal(Core.bandOf(0).key, 'under02');
  assert.equal(Core.bandOf(0.199).key, 'under02');
  assert.equal(Core.bandOf(0.2).key, 'small');
  assert.equal(Core.bandOf(0.999).key, 'small');
  assert.equal(Core.bandOf(1).key, 'permit');
  assert.equal(Core.bandOf(12).key, 'permit');
});

test('혼재 판정 — 별표 19 부표 2(운반) + 별표 18 Ⅲ.2·3(저장)', () => {
  // 1) 옥내저장소 제1류 + 제4류 → 두 기준 모두 금지
  let res = rowsEval([
    { name: '톨루엔', qty: 300, unit: 'L', facility: '옥내저장소' },
    { name: '질산칼륨', qty: 100, unit: 'kg', facility: '옥내저장소' }
  ]);
  let f19 = findFinding(res, (f) => f.rule === 'mix19' && f.classes[0] === 1 && f.classes[1] === 4);
  let f18 = findFinding(res, (f) => f.rule === 'storage' && f.classes[0] === 1 && f.classes[1] === 4);
  assert.equal(f19.level, 'prohibit'); assert.match(f19.basis, /별표 19/); assert.match(f19.reason, /혼재 불가/); assert.match(f19.reason, /산화성 고체/);
  assert.equal(f18.level, 'prohibit'); assert.match(f18.basis, /별표 18/);
  assert.deepEqual(f19.itemsA.sort(), ['질산칼륨']); assert.deepEqual(f19.itemsB.sort(), ['톨루엔']);
  assert.equal(res.mixing.prohibitCount, 2);

  // 2) 옥내저장소 제1류 + 제6류 → 별표19 ○, 별표18 조건부(나목)
  res = rowsEval([
    { name: '질산칼륨', qty: 100, unit: 'kg', facility: '옥내저장소' },
    { name: '과산화수소 36%', qty: 150, unit: 'kg', facility: '옥내저장소' }
  ]);
  assert.equal(findFinding(res, (f) => f.rule === 'mix19').level, 'ok');
  let st = findFinding(res, (f) => f.rule === 'storage');
  assert.equal(st.level, 'conditional'); assert.match(st.reason, /나목/); assert.match(st.reason, /1m 이상 간격/);
  assert.equal(res.mixing.prohibitCount, 0);

  // 3) 같은 제1류+제6류라도 제조소(옥내·옥외저장소 아님) → 별표18 금지
  res = rowsEval([
    { name: '질산칼륨', qty: 100, unit: 'kg', facility: '제조소' },
    { name: '과산화수소 36%', qty: 150, unit: 'kg', facility: '제조소' }
  ]);
  assert.equal(findFinding(res, (f) => f.rule === 'mix19').level, 'ok');
  st = findFinding(res, (f) => f.rule === 'storage');
  assert.equal(st.level, 'prohibit'); assert.match(st.reason, /옥내저장소 또는 옥외저장소/);

  // 4) 제1류(알칼리금속 과산화물) + 제5류 → 가목 예외 제외 → 저장 금지 / 과산화바륨은 조건부
  res = rowsEval([
    { name: '과산화나트륨', qty: 10, unit: 'kg', facility: '옥내저장소' },
    { name: '과산화벤조일', qty: 2, unit: 'kg', facility: '옥내저장소' }
  ]);
  assert.equal(findFinding(res, (f) => f.rule === 'mix19').level, 'prohibit');
  assert.equal(findFinding(res, (f) => f.rule === 'storage').level, 'prohibit');
  assert.match(findFinding(res, (f) => f.rule === 'storage').reason, /알칼리금속의 과산화물/);
  res = rowsEval([
    { name: '과산화바륨', qty: 10, unit: 'kg', facility: '옥내저장소' },
    { name: '과산화벤조일', qty: 2, unit: 'kg', facility: '옥내저장소' }
  ]);
  assert.equal(findFinding(res, (f) => f.rule === 'storage').level, 'conditional');
  assert.match(findFinding(res, (f) => f.rule === 'storage').reason, /가목/);

  // 5) 제2류 인화성고체 + 제4류 → 별표19 ○ · 별표18 라목 조건부 / 황+제4류는 저장 금지
  res = rowsEval([
    { name: '고형알코올', qty: 200, unit: 'kg', facility: '옥내저장소' },
    { name: '톨루엔', qty: 80, unit: 'L', facility: '옥내저장소' }
  ]);
  assert.equal(findFinding(res, (f) => f.rule === 'mix19').level, 'ok');
  assert.equal(findFinding(res, (f) => f.rule === 'storage').level, 'conditional');
  assert.match(findFinding(res, (f) => f.rule === 'storage').reason, /라목/);
  res = rowsEval([
    { name: '황', qty: 200, unit: 'kg', facility: '옥내저장소' },
    { name: '톨루엔', qty: 80, unit: 'L', facility: '옥내저장소' }
  ]);
  assert.equal(findFinding(res, (f) => f.rule === 'mix19').level, 'ok');
  assert.equal(findFinding(res, (f) => f.rule === 'storage').level, 'prohibit');

  // 6) 제3류 내부: 황린(물속 저장) + 금수성물질(나트륨) → 별표 18 Ⅲ.3 금지
  res = rowsEval([
    { name: '황린', qty: 5, unit: 'kg', facility: '옥내저장소' },
    { name: '나트륨', qty: 5, unit: 'kg', facility: '옥내저장소' }
  ]);
  const f3 = findFinding(res, (f) => f.code === '18-3');
  assert.ok(f3); assert.equal(f3.level, 'prohibit'); assert.match(f3.basis, /별표 18.*제3호/);

  // 7) 별표 19 비고 3: 지정수량 1/10 이하 적용 제외 (별표 18 저장 기준은 별도로 금지)
  res = rowsEval([
    { name: '질산칼륨', qty: 10, unit: 'kg', facility: '옥외저장소' },
    { name: '톨루엔', qty: 80, unit: 'L', facility: '옥외저장소' }
  ]);
  assert.equal(findFinding(res, (f) => f.rule === 'mix19').level, 'exempt');
  assert.match(findFinding(res, (f) => f.rule === 'mix19').reason, /1\/10/);
  assert.equal(findFinding(res, (f) => f.rule === 'storage').level, 'prohibit');

  // 8) 제조소등이 다르면 서로 혼재 검사하지 않는다
  res = rowsEval([
    { name: '질산칼륨', qty: 100, unit: 'kg', facility: '옥내저장소' },
    { name: '톨루엔', qty: 300, unit: 'L', facility: '옥외저장소' }
  ]);
  assert.equal(res.mixing.findings.filter((f) => f.level === 'prohibit').length, 0);

  // 9) 같은 유별끼리(제4류 2종)는 혼재 기준 위반 없음
  res = rowsEval([
    { name: '톨루엔', qty: 300, unit: 'L', facility: '옥내저장소' },
    { name: '경유', qty: 1000, unit: 'L', facility: '옥내저장소' }
  ]);
  assert.equal(res.mixing.findings.length, 0);
});

test('제조소등별 법적 기준 — 예방규정·정기점검·정기검사·자체소방대·안전관리자', () => {
  // 예방규정: 제조소 10배
  let res = rowsEval([{ name: '톨루엔', qty: 2000, unit: 'L', facility: '제조소' }]);   // R = 10
  assert.equal(res.legal['제조소'].prevention.applicable, true);
  assert.match(res.legal['제조소'].prevention.basis, /제15조제1항 제1호/);
  assert.equal(res.legal['제조소'].regularInspect.applicable, true);
  res = rowsEval([{ name: '톨루엔', qty: 1980, unit: 'L', facility: '제조소' }]);       // R = 9.9
  assert.equal(res.legal['제조소'].prevention.applicable, false);
  assert.equal(res.legal['제조소'].regularInspect.applicable, false);
  // 옥내 150 / 옥외 100 / 옥외탱크 200 / 일반취급소 10
  res = rowsEval([{ name: '경유', qty: 150000, unit: 'L', facility: '옥내저장소' }]);   // R = 150
  assert.equal(res.legal['옥내저장소'].prevention.applicable, true);
  res = rowsEval([{ name: '경유', qty: 99000, unit: 'L', facility: '옥내저장소' }]);
  assert.equal(res.legal['옥내저장소'].prevention.applicable, false);
  res = rowsEval([{ name: '경유', qty: 100000, unit: 'L', facility: '옥외저장소' }]);   // R = 100
  assert.equal(res.legal['옥외저장소'].prevention.applicable, true);
  res = rowsEval([{ name: '경유', qty: 200000, unit: 'L', facility: '옥외탱크저장소' }]); // R = 200
  assert.equal(res.legal['옥외탱크저장소'].prevention.applicable, true);
  res = rowsEval([{ name: '경유', qty: 10000, unit: 'L', facility: '일반취급소' }]);     // R = 10
  assert.equal(res.legal['일반취급소'].prevention.applicable, true);
  assert.match(res.legal['일반취급소'].prevention.note, /제외/);
  // 암반탱크저장소·이송취급소 → 무조건 대상
  res = rowsEval([{ name: '톨루엔', qty: 10, unit: 'L', facility: '암반탱크저장소' }]);
  assert.equal(res.legal['암반탱크저장소'].prevention.applicable, true);
  res = rowsEval([{ name: '톨루엔', qty: 10, unit: 'L', facility: '이송취급소' }]);
  assert.equal(res.legal['이송취급소'].prevention.applicable, true);
  // 지하탱크저장소는 예방규정 대상 조항은 없어도 정기점검 대상(제16조 제2호)
  res = rowsEval([{ name: '경유', qty: 5000, unit: 'L', facility: '지하탱크저장소' }]);
  assert.equal(res.legal['지하탱크저장소'].prevention.applicable, null);
  assert.equal(res.legal['지하탱크저장소'].regularInspect.applicable, true);
  assert.match(res.legal['지하탱크저장소'].regularInspect.text, /제16조제2호/);
  // 이동탱크저장소: 정기점검 대상, 안전관리자 제외
  res = rowsEval([{ name: '경유', qty: 5000, unit: 'L', facility: '이동탱크저장소' }]);
  assert.equal(res.legal['이동탱크저장소'].regularInspect.applicable, true);
  assert.equal(res.legal['이동탱크저장소'].manager.applicable, false);
  // 정기검사: 옥외탱크저장소 액체위험물 50만 L 이상
  res = rowsEval([{ name: '톨루엔', qty: 500000, unit: 'L', facility: '옥외탱크저장소' }]);
  assert.equal(res.legal['옥외탱크저장소'].regularTest.applicable, true);
  assert.match(res.legal['옥외탱크저장소'].regularTest.basis, /제17조/);
  res = rowsEval([{ name: '톨루엔', qty: 499999, unit: 'L', facility: '옥외탱크저장소' }]);
  assert.equal(res.legal['옥외탱크저장소'].regularTest.applicable, false);
  // 자체소방대: 제조소 제4류 3000배
  res = rowsEval([{ name: '톨루엔', qty: 600000, unit: 'L', facility: '제조소' }]); // R = 3000
  assert.equal(res.legal['제조소'].fireBrigade.applicable, true);
  res = rowsEval([{ name: '톨루엔', qty: 599800, unit: 'L', facility: '제조소' }]);
  assert.equal(res.legal['제조소'].fireBrigade.applicable, false);
  // 예방규정 이행실태 평가: 3000배 이상
  res = rowsEval([{ name: '톨루엔', qty: 600000, unit: 'L', facility: '제조소' }]);
  assert.equal(res.legal['제조소'].prevention.evaluation, true);
  // 자체소방대: 옥외탱크저장소 제4류 50만배
  res = rowsEval([{ name: '톨루엔', qty: 100000000, unit: 'L', facility: '옥외탱크저장소' }]);
  assert.equal(res.legal['옥외탱크저장소'].fireBrigade.applicable, true);
  // 설치허가 기준 + 안전관리자
  res = rowsEval([{ name: '톨루엔', qty: 100, unit: 'L', facility: '옥내저장소' }]);
  assert.equal(res.legal['옥내저장소'].permit.applicable, false);
  assert.equal(res.legal['옥내저장소'].manager.applicable, false);
  res = rowsEval([{ name: '톨루엔', qty: 200, unit: 'L', facility: '옥내저장소' }]);
  assert.equal(res.legal['옥내저장소'].permit.applicable, true);
  assert.equal(res.legal['옥내저장소'].manager.applicable, true);
});

test('다법규 — 내장 65종 + KReACH 확장 DB + 실시간 결과 변환', () => {
  assert.equal(chemData.substances.length, 65);
  assert.ok(chemExtra.substances.length >= 140, 'KReACH 확장 DB 140종 이상');
  assert.equal(index.entries.length, 65 + chemExtra.substances.length + (chemExtra.identityOnly || []).length);

  // 벤젠: 유독물질·사고대비(2/20톤)·특별관리·관리대상·고유번호
  let m = Core.evaluateMultiLaw('벤젠', { chemIndex: index });
  assert.equal(m.status, 'full'); assert.equal(m.cas, '71-43-2');
  assert.equal(m.hwaryung.toxic, 'y'); assert.equal(m.hwaryung.accident, 'y');
  let txt = m.hwaryung.lines.map((l) => l.label + ' ' + l.text).join(' | ');
  assert.match(txt, /인체등유해성물질/); assert.match(txt, /97-1-99/); assert.match(txt, /사고대비물질/); assert.match(txt, /2톤\/20톤/); assert.match(txt, /화학사고예방관리계획서/);
  let san = m.sanan.lines.map((l) => l.label + ' ' + l.text).join(' | ');
  assert.match(san, /관리대상유해물질/); assert.match(san, /특별관리물질/); assert.match(san, /작업환경측정 6개월 1회/); assert.match(san, /특수건강진단 6개월 1회/); assert.match(san, /PSM/); assert.match(san, /확인 필요/);
  let hp = m.hwapyeong.lines.map((l) => l.label + ' ' + l.text).join(' | ');
  assert.match(hp, /기존화학물질/); assert.match(hp, /등록대상/); assert.match(hp, /중점관리물질/); assert.match(hp, /확인 필요/);

  // 디클로로메탄: 제한물질
  m = Core.evaluateMultiLaw('디클로로메탄', { chemIndex: index });
  assert.match(m.hwaryung.lines.map((l) => l.text).join(' '), /제한물질/);

  // 휘발유: KReACH 확장 DB(내장 65종 아님)
  m = Core.evaluateMultiLaw('휘발유', { chemIndex: index });
  assert.equal(m.status, 'kreach'); assert.equal(m.cas, '8006-61-9');
  // 과황산나트륨: KReACH 확장 DB — 산안법 세부는 '확인 필요'
  m = Core.evaluateMultiLaw('과황산나트륨', { chemIndex: index });
  assert.equal(m.status, 'kreach'); assert.equal(m.cas, '7775-27-1');
  assert.match(m.sanan.lines.map((l) => l.text).join(' '), /확인 필요/);
  // 중크롬산칼륨: 확장 DB에 제한물질·유독
  m = Core.evaluateMultiLaw('중크롬산칼륨', { chemIndex: index });
  assert.equal(m.status, 'kreach');
  assert.match(m.hwaryung.lines.map((l) => l.text).join(' '), /제한물질/);
  // 염산 → 내장 염화수소
  m = Core.evaluateMultiLaw('염산', { chemIndex: index });
  assert.equal(m.matched, true); assert.equal(m.ko, '염화수소');

  // 미확인 물질: 지어내지 않고 '미확인'
  m = Core.evaluateMultiLaw('존재하지않는물질XYZ', { chemIndex: index });
  assert.equal(m.status, 'unknown');
  assert.match(m.hwaryung.lines[0].text, /미확인/); assert.match(m.sanan.lines[0].text, /미확인/); assert.match(m.hwapyeong.lines[0].text, /미확인/);

  // 실시간 KReACH 결과 변환 (api/chem-search 응답 형태)
  const liveRes = {
    input: '테스트물질', status: 'kreach',
    kreach: {
      found: true, nameExact: true, cas: '123-45-6', ko: '테스트물질', en: 'Test substance', ke: 'KE-00000',
      url: 'https://kreach.mcee.go.kr/x', registered: '등록유예기간 없음',
      toxic: true, regNo: '00-1-001', limit: '인체급성유해성 : 10%', limitPct: 10,
      accident: { designated: true, no: 99, limitText: '테스트물질 및 이를 50% 이상 함유한 혼합물', pct: 50 },
      restricted: [{ kind: '제한물질', no: '06-5-99', limit: '테스트물질 및 이를 1% 이상 함유한 혼합물' }]
    },
    notes: ['내부 65종 DB에 없는 물질입니다.']
  };
  let entry = Core.apiResultToEntry(liveRes);
  assert.equal(entry.status, 'live-kreach'); assert.equal(entry.cas, '123-45-6');
  m = Core.evaluateMultiLaw('테스트물질', { entry });
  assert.equal(m.hwaryung.toxic, 'y'); assert.match(m.hwaryung.lines.map((l) => l.text).join(' '), /사고대비물질/);
  assert.match(m.hwaryung.lines.map((l) => l.text).join(' '), /제한물질/);
  assert.match(m.hwaryung.lines.map((l) => l.text).join(' '), /규정수량.*확인 필요/);
  // 유사 이름 경고(nameExact=false)
  entry = Core.apiResultToEntry({ input: 'X', status: 'kreach', kreach: { found: true, nameExact: false, cas: '1-11-1', ko: '유사물질', toxic: false, accident: { designated: false }, restricted: [] } });
  m = Core.evaluateMultiLaw('X', { entry });
  assert.ok(m.notes.some((n) => /유사/.test(n)));
  // PubChem 식별만 → 규제 미확인
  entry = Core.apiResultToEntry({ input: '신물질', status: 'pubchem', pubchem: { cas: '999-99-9', nameEn: 'New stuff', formula: 'C1H4' } });
  assert.equal(entry.status, 'live-pubchem');
  m = Core.evaluateMultiLaw('신물질', { entry });
  assert.match(m.hwaryung.lines[0].text, /미확인/); assert.match(m.hwaryung.lines[0].text, /999-99-9/);
  // unknown → null
  assert.equal(Core.apiResultToEntry({ input: 'zzz', status: 'unknown' }), null);
});

test('헤더 자동 매핑 · 표→행 변환 · 제조소등 정규화 · 템플릿', () => {
  let m = Core.mapHeaders(['물질명', '저장량', '단위', '유별', '지정수량', '제조소등', '보관장소', '비고']).map((x) => x.field);
  assert.deepEqual(m, ['name', 'qty', 'unit', 'clsHint', 'threshold', 'facility', 'location', 'note']);
  let map2 = Core.mapHeaders(['Item', 'Quantity (L)', 'UOM', 'Facility', 'Location']);
  assert.deepEqual(map2.map((x) => x.field), ['name', 'qty', 'unit', 'facility', 'location']);
  assert.equal(map2[1].unitHint, 'L');
  // 템플릿 헤더는 11개 필드로 모두 매핑
  const tm = Core.mapHeaders(Core.TEMPLATE_HEADERS).map((x) => x.field);
  assert.deepEqual(tm, ['name', 'clsHint', 'solubility', 'qty', 'unit', 'threshold', 'thresholdUnit', 'density', 'facility', 'location', 'note']);
  // 헤더 행 자동 감지(제목 행이 먼저 있는 경우)
  const table = [['2026년 위험물 현황'], [], Core.TEMPLATE_HEADERS, ...Core.TEMPLATE_ROWS];
  assert.equal(Core.findHeaderRow(table).idx, 2);
  const rows = Core.rowsFromTable(table, Core.mapHeaders(Core.TEMPLATE_HEADERS).map((x) => x.field), { headerIndex: 2 });
  assert.equal(rows.length, 5);
  assert.equal(rows[0].name, '톨루엔'); assert.equal(rows[0].qty, 200); assert.equal(rows[0].unit, 'L'); assert.equal(rows[0].facility, '옥내저장소');
  assert.equal(rows[3].name, '과산화수소 36%'); assert.equal(rows[3].qty, 150);
  assert.equal(rows[4].qty, 1500);
  // 수량 헤더에 단위가 있으면 단위 열이 비어도 그 단위 사용
  const t2 = [['품명', '수량(kg)', '제조소등'], ['질산칼륨', '1,200', '옥외저장소']];
  const r2 = Core.rowsFromTable(t2, Core.mapHeaders(t2[0]).map((x) => x.field));
  assert.equal(r2[0].qty, 1200); assert.equal(r2[0].unit, 'kg');
  // 제조소등 정규화
  assert.equal(Core.normalizeFacility('주유소').key, '주유취급소'); assert.equal(Core.normalizeFacility('주유소').known, true);
  assert.equal(Core.normalizeFacility('옥내탱크').key, '옥내탱크저장소');
  assert.equal(Core.normalizeFacility('옥외탱크저장소 T-101').key, '옥외탱크저장소');
  assert.equal(Core.normalizeFacility('창고 A').known, false);
  assert.equal(Core.normalizeFacility('').key, '');
  // 템플릿을 그대로 평가하면 5행 모두 유효 + 혼재 경고
  const res = Core.evaluateAll(rows);
  assert.equal(res.issueCount, 0); assert.equal(res.validCount, 5);
  assert.ok(res.mixing.prohibitCount > 0);
});

test('CSV 파싱·인코딩·내보내기', () => {
  let rows = X.parseCsv('품목명,수량,단위\n"톨루엔, 공업용",120.5,L\n"인용 ""테스트""",3,kg\n');
  assert.equal(rows.length, 3);
  assert.equal(rows[1][0], '톨루엔, 공업용'); assert.equal(rows[1][1], '120.5');
  assert.equal(rows[2][0], '인용 "테스트"');
  // 구분자 자동 감지
  assert.equal(X.sniffDelimiter('a;b;c\n1;2;3'), ';');
  assert.equal(X.sniffDelimiter('a\tb\tc\n1\t2\t3'), '\t');
  assert.deepEqual(X.parseCsv('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
  // BOM·EUC-KR·UTF-16 디코딩
  assert.equal(X.decodeCsvBuffer(new Uint8Array([0xEF, 0xBB, 0xBF, 0x41])), 'A');
  assert.equal(X.decodeCsvBuffer(new Uint8Array([0xB0, 0xA1])), '가'); // EUC-KR CP949 '가'
  assert.equal(X.decodeCsvBuffer(new Uint8Array([0xFF, 0xFE, 0x41, 0x00])), 'A'); // UTF-16LE
  assert.equal(X.decodeCsvBuffer(new TextEncoder().encode('품목명,수량\n톨루엔,5')), '품목명,수량\n톨루엔,5');
  // CSV 직렬화 → 재파싱
  const data = [['품목명', '비고'], ['톨루엔', '쉼표, 있음'], ['아세톤', '줄\n바꿈 "인용"']];
  const csv = X.rowsToCsv(data);
  assert.deepEqual(X.parseCsv(csv), data);
  assert.ok(csv.includes('"쉼표, 있음"'));
});

test('XLSX 읽기·쓰기 — 자체 생성(store) · 실제 압축 파일(deflate)', async () => {
  const sheets = [
    { name: '요약 테스트', rows: [['항목', '값'], ['총 R', 2.3333], ['비고', '한글 & <기호> "인용"'], ['빈칸', '', 3]], colWidths: [20, 30] },
    { name: 'Sheet2', rows: [['a', 'b'], [1, 2], [true, 'x']] }
  ];
  const u8 = X.buildXlsx(sheets);
  assert.equal(u8[0], 0x50); assert.equal(u8[1], 0x4B);
  const wb = await X.readXlsx(u8);
  assert.equal(wb.sheets.length, 2);
  assert.equal(wb.sheets[0].name, '요약 테스트');
  const r0 = wb.sheets[0].rows;
  assert.equal(r0[0][0], '항목'); assert.equal(r0[1][1], 2.3333); assert.equal(r0[2][1], '한글 & <기호> "인용"');
  assert.equal(r0[3][2], 3);
  assert.equal(wb.sheets[1].rows[0][0], 'a'); assert.equal(wb.sheets[1].rows[2][0], 'TRUE');

  // 실제 Excel/openpyxl이 만든 deflate 압축 xlsx
  const real = fs.readFileSync(path.join(HERE, 'fixtures/hazmat-sample-real.xlsx'));
  const wbr = await X.readXlsx(real);
  assert.equal(wbr.sheets[0].name, '현장_위험물_목록');
  const rr = wbr.sheets[0].rows;
  assert.equal(rr.length, 6);
  assert.equal(rr[0][0], '품목명'); assert.equal(rr[1][0], '톨루엔'); assert.equal(rr[4][0], '경유(디젤)'); assert.equal(rr[5][0], '황');
  // 이 파일을 매핑해 그대로 평가
  const fields = Core.mapHeaders(rr[0]).map((x) => x.field);
  const mapped = Core.rowsFromTable(rr, fields, { headerIndex: 0 });
  const res = Core.evaluateAll(mapped);
  assert.equal(res.rows[0].cls, 4); assert.equal(res.rows[0].ratio, 1);
  assert.equal(res.rows[1].cls, 4); assert.equal(res.rows[1].threshold, 400); assert.equal(res.rows[1].ratio, 0.25);
  assert.equal(res.rows[3].cls, 4); assert.equal(res.rows[3].subclass, '제2석유류(비수용성)');
  assert.equal(res.rows[4].cls, 2); assert.equal(res.rows[4].ratio, 0.3);
  // 잘못된 파일
  await assert.rejects(() => X.readXlsx(new Uint8Array([1, 2, 3, 4])));
});

test('결과 보고서 — 엑셀 시트·CSV에 유별/제조소등별 집계·혼재·다법규 포함', async () => {
  const rows = [
    { name: '톨루엔', qty: 300, unit: 'L', facility: '옥내저장소', location: 'A동' },
    { name: '벤젠', qty: 100, unit: 'L', facility: '옥내저장소', location: 'A동' },
    { name: '질산칼륨', qty: 100, unit: 'kg', facility: '옥내저장소', location: 'A동' },
    { name: '경유', qty: 800, unit: 'L', facility: '옥외탱크저장소', location: 'T-1' },
    { name: '알수없는물질', qty: 10, unit: 'kg', facility: '제조소', threshold: 20, thresholdUnit: 'kg' }
  ];
  const res = Core.evaluateAll(rows);
  const mlMap = {};
  res.rows.forEach((r) => { mlMap[r.index] = Core.evaluateMultiLaw(r.name, { chemIndex: index }); });
  const sheets = Core.buildReportSheets(res, mlMap, { generatedAt: '2026-12-29 12:00' });
  assert.deepEqual(sheets.map((s) => s.name), ['요약', '품목별', '유별 집계', '제조소등별 집계', '혼재 점검', '다법규 확인']);
  const sumTxt = JSON.stringify(sheets[0].rows);
  assert.match(sumTxt, /전체 R값 합계/); assert.match(sumTxt, /옥내저장소/); assert.match(sumTxt, /옥외탱크저장소/);
  const itemHead = sheets[1].rows[0];
  for (const h of ['제조소등', 'R값(배)', 'CAS', '화관법', '화평법', '산안법']) assert.ok(itemHead.includes(h), '품목별 헤더 ' + h);
  assert.equal(sheets[1].rows.length, 1 + rows.length);
  const bentxt = sheets[5].rows.map((r) => r.join(' ')).join(' | ');
  assert.match(bentxt, /벤젠/); assert.match(bentxt, /91-43-2|71-43-2/); assert.match(bentxt, /사고대비물질/); assert.match(bentxt, /인체등유해성물질/);
  const unk = sheets[5].rows.find((r) => String(r[1]).includes('알수없는물질'));
  assert.ok(unk); assert.match(unk.join(' '), /미확인/);
  const mixTxt = sheets[4].rows.map((r) => r.join(' ')).join(' | ');
  assert.match(mixTxt, /시행규칙 별표 19/); assert.match(mixTxt, /시행규칙 별표 18/); assert.match(mixTxt, /금지/);
  const facTxt = sheets[3].rows.map((r) => r.join(' ')).join(' | ');
  assert.match(facTxt, /옥내저장소/); assert.match(facTxt, /예방규정/);
  // CSV 보고서
  const csv = Core.buildCsvReport(res, mlMap, { generatedAt: '2026-12-29 12:00' });
  assert.ok(csv.startsWith('[요약]'));
  for (const sec of ['[품목별]', '[유별 집계]', '[제조소등별 집계]', '[혼재 점검]', '[다법규 확인]']) assert.ok(csv.includes(sec), sec);
  assert.match(csv, /화관법/);
  // 보고서 시트를 xlsx로 만들고 다시 읽기
  const u8 = X.buildXlsx(sheets);
  const wb = await X.readXlsx(u8);
  assert.equal(wb.sheets.length, 6);
  assert.equal(wb.sheets[0].name, '요약');
  assert.ok(wb.sheets[1].rows.length === rows.length + 1);
});

/* ============================================================
   R3 보완 — 릴리 P0 4건 · 뮤즈 P1 1건
   ============================================================ */
test('R3 P0-1 — 미확인·미분류 행이 있으면 합계·구간·법적 판정을 HOLD로 두고 비대상을 단정하지 않는다', () => {
  const res = Core.evaluateAll([
    { name: '미지용액', qty: 50, unit: 'L', facility: '옥내저장소' }, // 미분류(지정수량 없음)
    { name: '톨루엔', qty: 20, unit: 'L', facility: '옥내저장소' }
  ]);
  assert.equal(res.incomplete, true);
  assert.equal(res.issueCount, 1);
  assert.equal(res.groupList[0].incomplete, true);
  assert.ok(res.totalR > 0);
  const lg = res.legal['옥내저장소'];
  assert.equal(lg.hold, true);
  assert.equal(lg.permit.applicable, null);
  assert.match(lg.permit.text, /판정 보류\(HOLD\)/);
  assert.equal(lg.prevention.applicable, null);
  assert.equal(lg.prevention.hold, true);
  assert.doesNotMatch(lg.prevention.text, /미만 → 비대상/);
  assert.equal(lg.manager.applicable, null);
  assert.doesNotMatch(lg.manager.text, /선임 의무는 발생하지 않습니다/);
  assert.equal(lg.regularInspect.applicable, null);
  assert.equal(lg.regularTest.applicable, false); // 옥외탱크저장소 아님 — 시설 유형상 해당 없음은 확정

  // 합계 0 + 미분류만 있어도 '지정수량 미만'으로 단정하지 않는다
  const zero = Core.evaluateAll([{ name: '알수없는용액', qty: 50, unit: 'L', facility: '제조소' }]);
  assert.equal(zero.totalR, 0);
  assert.equal(zero.incomplete, true);
  assert.equal(zero.legal['제조소'].permit.applicable, null);
  assert.equal(zero.legal['제조소'].manager.applicable, null);
  assert.equal(zero.legal['제조소'].regularInspect.applicable, null);
  assert.equal(zero.legal['제조소'].fireBrigade.applicable, null);

  // 미확인이 없으면 기존대로 비대상
  const ok = Core.evaluateAll([{ name: '톨루엔', qty: 20, unit: 'L', facility: '옥내저장소' }]);
  assert.equal(ok.incomplete, false);
  assert.equal(ok.legal['옥내저장소'].permit.applicable, false);
  assert.equal(ok.legal['옥내저장소'].manager.applicable, false);
  assert.equal(ok.legal['옥내저장소'].prevention.applicable, false);

  // 보고서 요약에도 HOLD 표시
  const sheets = Core.buildReportSheets(res, {}, { generatedAt: 'test' });
  const sumTxt = JSON.stringify(sheets[0].rows);
  assert.match(sumTxt, /불완전\(HOLD\)|판정 보류\(HOLD\)/);
});

test('R3 P0-2 — 질량→부피(밀도) 환산분이 액체 환산 합계에 포함되고 법적 기준은 허가 저장능력 기준임을 밝힌다', () => {
  // 톨루엔 435,000 kg ÷ 0.87 kg/L = 500,000 L → 옥외탱크저장소 정기검사 대상(≥ 50만L)
  const res = Core.evaluateAll([{ name: '톨루엔', qty: 435000, unit: 'kg', density: 0.87, facility: '옥외탱크저장소' }]);
  assert.equal(res.rows[0].status, 'ok');
  assert.equal(res.rows[0].converted.unit, 'L');
  assert.ok(Math.abs(res.rows[0].converted.value - 500000) < 1e-6);
  const g = res.groups['옥외탱크저장소'];
  assert.ok(Math.abs(g.liquidL - 500000) < 1e-6);
  assert.equal(res.legal['옥외탱크저장소'].regularTest.applicable, true);
  assert.match(res.legal['옥외탱크저장소'].regularTest.text, /허가받은 저장능력|허가 저장능력/);
  assert.match(res.legal['옥외탱크저장소'].stockBasisNote, /현재 재고가 아니라/);

  const res2 = Core.evaluateAll([{ name: '톨루엔', qty: 434999.13, unit: 'kg', density: 0.87, facility: '옥외탱크저장소' }]);
  assert.equal(res2.legal['옥외탱크저장소'].regularTest.applicable, false);
});

test('R3 P0-3 — 같은 유형이라도 제조소등 인스턴스(명칭·허가번호)가 다르면 분리 집계하고 유형별 합계와 구분한다', () => {
  let res = Core.evaluateAll([
    { name: '질산칼륨', qty: 100, unit: 'kg', facility: '옥내저장소 A동' },
    { name: '톨루엔', qty: 300, unit: 'L', facility: '옥내저장소 B동' }
  ]);
  assert.equal(res.groupList.length, 2);
  assert.ok(res.groups['옥내저장소|a동']);
  assert.ok(res.groups['옥내저장소|b동']);
  // 서로 다른 저장소이므로 혼재 금지가 교차 적용되지 않는다
  assert.equal(res.mixing.prohibitCount, 0);
  // 유형별 참고 집계는 하나의 '옥내저장소'에 2개 인스턴스
  assert.equal(res.typeGroupList.length, 1);
  assert.equal(res.typeGroupList[0].key, '옥내저장소');
  assert.equal(res.typeGroupList[0].instanceCount, 2);
  assert.ok(Math.abs(res.typeGroupList[0].totalR - (1 / 3 + 1.5)) < 1e-9);
  // 법적 기준은 인스턴스별 R로 계산(유형 합산하지 않음)
  assert.equal(res.legal['옥내저장소|a동'].permit.applicable, false);
  assert.equal(res.legal['옥내저장소|b동'].permit.applicable, true);

  // 별도 facilityId(허가번호) 필드로도 구분
  res = Core.evaluateAll([
    { name: '톨루엔', qty: 200, unit: 'L', facility: '옥내저장소', facilityId: '제2024-001호' },
    { name: '아세톤', qty: 200, unit: 'L', facility: '옥내저장소', facilityId: '제2024-002호' }
  ]);
  assert.equal(res.groupList.length, 2);
  assert.ok(res.groups['옥내저장소|제2024-001호']);

  // 정규화 함수
  assert.equal(Core.normalizeFacility('옥내저장소 A동').typeKey, '옥내저장소');
  assert.equal(Core.normalizeFacility('옥내저장소 A동').instance, 'A동');
  assert.equal(Core.normalizeFacility('옥외탱크저장소 T-101').groupKey, '옥외탱크저장소|t-101');
  assert.equal(Core.normalizeFacility('옥외탱크저장소 T-101').key, '옥외탱크저장소');
  // 헤더 매핑 — 제조소등명/허가번호는 facilityId로
  assert.equal(Core.mapHeaders(['품목명', '수량', '제조소등', '제조소등명']).map((x) => x.field).join(','), 'name,qty,facility,facilityId');
});

test('R3 P0-4 — 300행 초과 업로드는 잘림을 계산·표시하고 잘린 데이터로는 보고서 내보내기를 막는다', () => {
  let lim = Core.applyImportLimit(0, 420, 300);
  assert.equal(lim.keptRows, 300); assert.equal(lim.droppedRows, 120); assert.equal(lim.truncated, true);
  lim = Core.applyImportLimit(250, 80, 300);
  assert.equal(lim.keptRows, 50); assert.equal(lim.droppedRows, 30); assert.equal(lim.totalRows, 300);
  lim = Core.applyImportLimit(0, 300, 300);
  assert.equal(lim.truncated, false); assert.equal(lim.droppedRows, 0);
  assert.equal(Core.MAX_ROWS, 300);

  const res = Core.evaluateAll([{ name: '톨루엔', qty: 100, unit: 'L', facility: '옥내저장소' }]);
  assert.throws(() => Core.buildReportSheets(res, {}, { truncated: true, droppedRows: 120 }), /잘린 업로드 데이터/);
  assert.throws(() => Core.buildCsvReport(res, {}, { truncated: true, droppedRows: 120 }), /잘린 업로드 데이터/);
  assert.equal(Core.buildReportSheets(res, {}, {}).length, 6);
});

test('R3 뮤즈 P1 — 보고서 요약에 사전 기반 한계·확정 판정 아님 안내를 포함', () => {
  const res = Core.evaluateAll([{ name: '톨루엔', qty: 100, unit: 'L', facility: '옥내저장소' }]);
  const sumTxt = JSON.stringify(Core.buildReportSheets(res, {}, {})[0].rows);
  assert.match(sumTxt, /확정 판정이 아닙니다/);
  assert.match(sumTxt, /대표 품목·별칭 사전/);
  assert.match(sumTxt, /MSDS/);
});

/* ============================================================
   R4 보완 — 릴리 R3 경계값 HOLD 2건 (미분류+지정수량 직접입력 / 음수 수량)
   ============================================================ */
test('R4 경계값 A — 미분류 행에 지정수량을 직접 입력해도 참고 계산일 뿐 HOLD(확정 판정 금지)', () => {
  // 행 단위: R값은 참고로 계산(0.25)되지만 unresolved/referenceOnly
  let r = Core.evaluateRow({ name: '알수없는혼합액', qty: 50, unit: 'L', threshold: 200, thresholdUnit: 'L' }, 0);
  assert.equal(r.status, 'ok'); assert.equal(r.cls, null);
  assert.equal(r.unresolved, true); assert.equal(r.referenceOnly, true);
  assert.ok(Math.abs(r.ratio - 0.25) < 1e-9);
  assert.ok(r.messages.some((m) => /참고 계산/.test(m) && /판정 보류/.test(m)));
  assert.equal(Core.isIssueRow(r), true);

  // 단독 미분류+지정수량 → incomplete/HOLD, 비대상 단정 금지, 확정 합계 0 + 참고 R 유지
  let res = Core.evaluateAll([{ name: '알수없는혼합액', qty: 50, unit: 'L', threshold: 200, thresholdUnit: 'L', facility: '옥내저장소' }]);
  assert.equal(res.incomplete, true); assert.equal(res.hold, true); assert.equal(res.bandIncomplete, true);
  assert.equal(res.issueCount, 1); assert.equal(res.validCount, 0);
  assert.equal(res.totalR, 0);
  assert.ok(Math.abs(res.referenceR - 0.25) < 1e-9); assert.equal(res.referenceCount, 1);
  assert.equal(res.groupList[0].incomplete, true);
  assert.equal(res.legal['옥내저장소'].hold, true);
  assert.equal(res.legal['옥내저장소'].permit.applicable, null);
  assert.match(res.legal['옥내저장소'].permit.text, /판정 보류\(HOLD\)/);
  assert.doesNotMatch(res.legal['옥내저장소'].permit.text, /대상 아님/);
  assert.equal(res.legal['옥내저장소'].prevention.applicable, null);
  assert.equal(res.legal['옥내저장소'].manager.applicable, null);
  assert.equal(res.legal['옥내저장소'].regularInspect.applicable, null);
  assert.equal(res.legal['옥내저장소'].fireBrigade.applicable, false); // 옥내저장소는 시설 유형상 자체소방대 대상 유형 아님(확정)
  // 참고 액체 부피도 정기검사·자체소방대 판정에 사용하지 않는다(옥외탱크저장소여도 HOLD)
  let tank = Core.evaluateAll([{ name: '알수없는오일', qty: 600000, unit: 'L', threshold: 1000, thresholdUnit: 'L', facility: '옥외탱크저장소' }]);
  assert.equal(tank.groups['옥외탱크저장소'].liquidL, 0);
  assert.equal(tank.legal['옥외탱크저장소'].regularTest.applicable, null);
  assert.equal(tank.legal['옥외탱크저장소'].fireBrigade.applicable, null);

  // 미분류 참고 행 + 확인된 품목 혼재 — 확인된 품목 부분합만 확정 합계, 판정은 HOLD
  res = Core.evaluateAll([
    { name: '알수없는혼합액', qty: 50, unit: 'L', threshold: 200, thresholdUnit: 'L', facility: '옥내저장소' },
    { name: '톨루엔', qty: 40, unit: 'L', facility: '옥내저장소' }
  ]);
  assert.equal(res.incomplete, true); assert.equal(res.issueCount, 1); assert.equal(res.validCount, 1);
  assert.ok(Math.abs(res.totalR - 0.2) < 1e-9);
  assert.ok(Math.abs(res.referenceR - 0.25) < 1e-9);
  assert.equal(res.legal['옥내저장소'].permit.applicable, null);
  assert.equal(res.legal['옥내저장소'].prevention.applicable, null);

  // 확인된 품목만으로 이미 기준 초과면 대상 유지 + 확인되면 더 증가
  res = Core.evaluateAll([
    { name: '알수없는혼합액', qty: 50, unit: 'L', threshold: 200, thresholdUnit: 'L', facility: '옥내저장소' },
    { name: '톨루엔', qty: 300, unit: 'L', facility: '옥내저장소' }
  ]);
  assert.equal(res.incomplete, true);
  assert.equal(res.legal['옥내저장소'].permit.applicable, true);
  assert.match(res.legal['옥내저장소'].permit.text, /확인되면 더 증가/);

  // 보고서 — 판정 완결성 HOLD·참고 계산 분리·상태 라벨
  const sheets = Core.buildReportSheets(res, {}, { generatedAt: 'test' });
  const sumTxt = JSON.stringify(sheets[0].rows);
  assert.match(sumTxt, /불완전\(HOLD\)/);
  const refRow = sheets[0].rows.find((x) => String(x[0]).includes('참고 계산 R'));
  assert.ok(refRow); assert.equal(refRow[1], 0.25);
  const itemTxt = JSON.stringify(sheets[1].rows);
  assert.match(itemTxt, /참고 계산\(분류 미확인 — 확인 필요, HOLD\)/);
});

test('R4 경계값 B — 음수 수량은 0으로 잘라 확정하지 않고 HOLD, 유효한 확인된 0은 확정 유지', () => {
  // 음수 수량 → invalid_qty, R 없음, 판정 보류
  let r = Core.evaluateRow({ name: '톨루엔', qty: -50, unit: 'L' }, 0);
  assert.equal(r.status, 'invalid_qty'); assert.equal(r.ratio, null);
  assert.equal(r.qty, -50); assert.equal(Core.isIssueRow(r), true);
  assert.ok(r.messages.some((m) => /음수/.test(m) && /유효하지 않/.test(m)));
  assert.equal(Core.statusLabel(r), '수량 오류(음수) — 확인 필요, HOLD');

  let res = Core.evaluateAll([{ name: '톨루엔', qty: -50, unit: 'L', facility: '옥내저장소' }]);
  assert.equal(res.incomplete, true); assert.equal(res.issueCount, 1); assert.equal(res.validCount, 0);
  assert.equal(res.totalR, 0);
  assert.equal(res.groups['옥내저장소'].issues, 1);
  assert.equal(res.legal['옥내저장소'].permit.applicable, null);
  assert.doesNotMatch(res.legal['옥내저장소'].permit.text, /대상 아님/);
  assert.equal(res.legal['옥내저장소'].manager.applicable, null);
  assert.equal(res.legal['옥내저장소'].prevention.applicable, null);

  // 음수 행과 정상 행이 섞이면 정상 부분합만, 법적 판정은 HOLD
  res = Core.evaluateAll([
    { name: '톨루엔', qty: -50, unit: 'L', facility: '옥내저장소' },
    { name: '아세톤', qty: 200, unit: 'L', facility: '옥내저장소' }
  ]);
  assert.equal(res.incomplete, true); assert.equal(res.validCount, 1);
  assert.ok(Math.abs(res.totalR - 0.5) < 1e-9);
  assert.equal(res.legal['옥내저장소'].permit.applicable, null);

  // 유효한 '확인된 0' — 확정 R 0, 비대상 확정 가능(음수와 구분)
  r = Core.evaluateRow({ name: '톨루엔', qty: 0, unit: 'L' }, 0);
  assert.equal(r.status, 'ok'); assert.equal(r.ratio, 0); assert.equal(r.zeroConfirmed, true);
  assert.equal(r.unresolved, undefined); assert.equal(Core.isIssueRow(r), false);
  res = Core.evaluateAll([{ name: '톨루엔', qty: 0, unit: 'L', facility: '옥내저장소' }]);
  assert.equal(res.incomplete, false); assert.equal(res.issueCount, 0); assert.equal(res.validCount, 1);
  assert.equal(res.totalR, 0);
  assert.equal(res.legal['옥내저장소'].permit.applicable, false);
  assert.match(res.legal['옥내저장소'].permit.text, /설치허가 대상 아님/);
  assert.equal(res.legal['옥내저장소'].manager.applicable, false);
  assert.equal(res.legal['옥내저장소'].prevention.applicable, false);
  const sheets = Core.buildReportSheets(res, {}, { generatedAt: 'test' });
  assert.match(JSON.stringify(sheets[0].rows), /판정 완결성","완전/);
  assert.match(JSON.stringify(sheets[1].rows), /확인된 0 \(R 0\)/);
  // 보고서 상태 라벨도 음수는 오류로 구분
  const negSheets = Core.buildReportSheets(Core.evaluateAll([{ name: '톨루엔', qty: -50, unit: 'L', facility: '옥내저장소' }]), {}, { generatedAt: 'test' });
  assert.match(JSON.stringify(negSheets[0].rows), /불완전\(HOLD\)/);
  assert.match(JSON.stringify(negSheets[1].rows), /수량 오류\(음수\) — 확인 필요, HOLD/);
});
