/* 순차 등장 앵커링 단위 테스트
   실행: node tests/edu-reveal.test.js
   실제 교안 데이터(data/edu/**)의 나레이션·항목 텍스트로 검증한다. */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const R = require('../js/edu-reveal.js');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + '\n      ' + e.message); }
}
function load(file) { return JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')); }

/* js/edu.js 의 slideHtml 이 만드는 textContent 를 그대로 흉내낸다 */
function unitsOf(sl) {
  const b = sl.board || {}, out = [];
  if (sl.kind === 'orient') {
    (b.goals || []).forEach(g => out.push(g));
    (b.why || []).forEach(p => out.push('▪ ' + p));
    out.push('이 교시 15단계 로드맵 ' + (b.roadmap || []).map((t, i) => (i + 1) + '. ' + t).join(' '));
  } else if (sl.kind === 'law') {
    (b.articles || []).forEach(a => out.push(a.cite + ' ' + (a.text || '') + ' 현장 적용 · ' + (a.point || '')));
    if (b.sanction) out.push('위반 시 법적 쟁점 ' + b.sanction);
  } else if (sl.kind === 'tech') {
    (b.criteria || []).forEach(c => out.push(c.k + ' ' + c.v + ' ' + c.b));
    if (b.guides && b.guides.length) {
      out.push('KOSHA GUIDE ' + b.guides.map(g => g.code).join(' ') + ' 기술지침은 조문의 요구를 구현하는 방법을 제시합니다. 원문은 KOSHA 홈페이지에서 확인하세요.');
    }
  } else if (sl.kind === 'practice') {
    (b.emerg || []).forEach(t => out.push('① ' + t));
    (b.report || []).forEach(t => out.push('② ' + t));
  }
  return out;
}
function planOf(sl) {
  const units = unitsOf(sl);
  return { units, p: R.plan(units, sl.narration) };
}
function sentOf(p, i) { return p.sents[i].text; }
function findSent(p, needle) {
  for (let i = 0; i < p.sents.length; i++) if (p.sents[i].text.indexOf(needle) >= 0) return i;
  return -1;
}

const lawDoc = load('data/edu/pro/cert-law1.json');
const law2 = lawDoc.modules[0].slides[1];     // 법령·기준 체계와 핵심 조문 (2/15)
const tech3 = lawDoc.modules[0].slides[2];    // 핵심 기술기준과 수치 (3/15)
const common = load('data/edu/common.json').courses.hire8.modules[0].slides;
const orient1 = common[0], practice14 = common[13];

console.log('■ 법령 카드 슬라이드 (2/15)');
{
  const { units, p } = planOf(law2);
  const enumSent = findSent(p, '이 작업에 직접 걸리는 조문은');
  const s15 = findSent(p, '제15조');
  const s16 = findSent(p, '제16조');
  t('4개 조문 카드가 모두 앵커를 갖는다', () => {
    assert.strictEqual(units.length, 4);
    p.si.forEach((s, i) => assert.ok(s >= 0, `카드 ${i + 1} 앵커 없음`));
  });
  t('제15조를 말하는 문장에서 3번 카드가 이미 떠 있다', () => {
    const sentEnd = p.sents[s15].off + p.sents[s15].text.length;
    assert.ok(p.off[2] <= sentEnd, `3번 카드 off=${p.off[2]} > 문장 끝 ${sentEnd} (문장 ${s15}: ${sentOf(p, s15)})`);
    assert.strictEqual(p.si[2], s15, `3번 카드 문장 ${p.si[2]} ≠ ${s15}`);
  });
  t('제15조 문장 시점에 4번 카드는 아직 뜨지 않는다(제16조에서 뜬다)', () => {
    assert.ok(p.off[3] > p.sents[s15].off + p.sents[s15].text.length, '4번 카드가 너무 일찍 떴다');
    assert.ok(p.si[3] >= s16, `4번 카드 문장 ${p.si[3]} < 제16조 문장 ${s16}`);
  });
  t('카드는 화면 순서대로 뜬다(뒤 카드가 앞 카드보다 먼저 뜨지 않음)', () => {
    for (let i = 1; i < p.off.length; i++) assert.ok(p.off[i] >= p.off[i - 1], `off[${i}] < off[${i - 1}]`);
  });
  t('1번 카드는 재생 시작부터 보인다', () => assert.strictEqual(p.off[0], 0));
}

console.log('■ 표 슬라이드 (3/15, 표 5행 + KOSHA GUIDE)');
{
  const { units, p } = planOf(tech3);
  const keys = ['목적', '안전보건관리책임자', '관리감독자', '안전관리자', '안전보건위원회', 'KOSHA'];
  t('표 5행 + KOSHA 박스가 모두 순차 등장 단위다', () => assert.strictEqual(units.length, 6));
  t('행마다 서로 다른 문장에 걸린다(한꺼번에 뜨지 않는다)', () => {
    const rows = p.si.slice(0, 5);
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i] >= rows[i - 1], '행 순서가 뒤집혔다');
    assert.ok(new Set(rows).size >= 4, `행 5개가 ${new Set(rows).size}개 문장에 몰렸다: ${rows}`);
  });
  t('첫 행은 재생 시작부터, 나머지 행은 그 뒤에 뜬다', () => {
    assert.strictEqual(p.off[0], 0);
    for (let i = 1; i < 5; i++) assert.ok(p.off[i] > 0, `${i + 1}행이 처음부터 보인다`);
  });
  t('각 행은 그 항목을 설명하는 문장에서 뜬다', () => {
    [1, 2, 3].forEach(i => {   // 안전보건관리책임자 / 관리감독자 / 안전관리자·보건관리자
      const s = sentOf(p, p.si[i]);
      assert.ok(s.indexOf(keys[i]) >= 0, `행 ${i + 1} → "${s}"`);
    });
  });
  t('KOSHA GUIDE 박스는 "코샤 가이드" 문장에서 뜬다', () => {
    assert.ok(/코샤 가이드/.test(sentOf(p, p.si[5])), `KOSHA → "${sentOf(p, p.si[5])}"`);
  });
  t('행들이 KOSHA 문장보다 먼저 뜬다', () => {
    for (let i = 0; i < 5; i++) assert.ok(p.off[i] <= p.sents[p.si[5]].off, `행 ${i + 1}이 KOSHA 뒤에 뜬다`);
  });
}

console.log('■ 학습 목표 슬라이드 (1/15)');
{
  const { p } = planOf(orient1);
  t('목표 1~4가 각각 "하나/둘/셋/넷" 문장에서 뜬다', () => {
    const marks = ['하나, ', '둘, ', '셋, ', '넷, '];
    marks.forEach((m, i) => {
      const idx = findSent(p, m);
      assert.strictEqual(p.si[i], idx, `목표 ${i + 1} → 문장 ${p.si[i]} (기대 ${idx})`);
    });
  });
  t('목표가 한 문장에 몰리지 않는다', () => assert.strictEqual(new Set(p.si.slice(0, 4)).size, 4));
}

console.log('■ 비상조치 슬라이드 (14/15)');
{
  const { p } = planOf(practice14);
  t('비상조치 4단계가 먼저/또/그리고/마지막으로 문장에서 차례로 뜬다', () => {
    ['먼저 ', '또 ', '그리고 ', '마지막으로 '].forEach((m, i) => {
      const idx = findSent(p, m);
      assert.strictEqual(p.si[i], idx, `단계 ${i + 1} → 문장 ${p.si[i]} (기대 ${idx})`);
    });
  });
  t('보고 항목 3개는 "보고할 때는" 문장에서 함께 뜬다', () => {
    const idx = findSent(p, '보고할 때는');
    [4, 5, 6].forEach(i => assert.strictEqual(p.si[i], idx));
  });
  t('보고 항목이 퀴즈 문장까지 밀리지 않는다', () => {
    const quiz = findSent(p, '확인 문제');
    for (let i = 4; i < 7; i++) assert.ok(p.si[i] < quiz, `보고 항목 ${i} → 문장 ${p.si[i]} ≥ 퀴즈 ${quiz}`);
  });
}

console.log('■ 공통 불변식');
{
  const cases = [law2, tech3, orient1, practice14];
  cases.forEach((sl, n) => {
    t(`사례 ${n + 1}: off 는 나레이션 안의 비감소 값이다`, () => {
      const { p } = planOf(sl);
      const len = String(sl.narration).replace(/\s+/g, ' ').trim().length;
      p.off.forEach((o, i) => {
        assert.ok(o >= 0 && o < len, `off[${i}]=${o} 범위 밖(${len})`);
        if (i) assert.ok(o >= p.off[i - 1], `off[${i}] < off[${i - 1}]`);
      });
      assert.strictEqual(p.off[0], 0);
    });
  });
}

console.log('');
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
