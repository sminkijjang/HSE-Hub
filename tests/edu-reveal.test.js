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
      out.push('KOSHA GUIDE ' + b.guides.map(g => g.code || g[0] || '').join(' ') + ' 기술지침은 조문의 요구를 구현하는 방법을 제시합니다. 원문은 KOSHA 홈페이지에서 확인하세요.');
    }
  } else if (sl.kind === 'practice') {
    (b.emerg || []).forEach(t => out.push('① ' + t));
    (b.report || []).forEach(t => out.push('② ' + t));
  } else if (sl.kind === 'diagram') {
    (b.bullets || []).forEach(p => out.push('› ' + p));
    ((b.table && b.table.rows) || []).forEach(r => out.push(r.join(' ')));
  }
  return out;
}
/* js/edu.js 의 collectRevealUnits 처럼 묶음(groups)과 태그(tags)도 함께 넘긴다.
   표 행은 tag 'tr' 이라 나레이션 순서를 따라 뜬다. */
function metaOf(sl) {
  const b = sl.board || {}, tags = [], groups = [];
  const push = (tag, gid, n) => { for (let i = 0; i < n; i++) { tags.push(tag); groups.push(gid); } };
  if (sl.kind === 'orient') {
    push('div', 0, (b.goals || []).length);
    push('div', 1, (b.why || []).length);
    push('div', 2, 1);
  } else if (sl.kind === 'law') {
    push('div', 0, (b.articles || []).length);
    if (b.sanction) push('div', 1, 1);
  } else if (sl.kind === 'tech') {
    push('tr', 0, (b.criteria || []).length);
    if (b.guides && b.guides.length) push('div', 1, 1);
  } else if (sl.kind === 'practice') {
    push('li', 0, (b.emerg || []).length);
    push('li', 1, (b.report || []).length);
  } else if (sl.kind === 'diagram') {
    push('div', 0, (b.bullets || []).length);
    push('tr', 1, ((b.table && b.table.rows) || []).length);
  }
  return { tags, groups };
}
function chunkStarts(narr, chunks) {
  const ns = String(narr).replace(/\s+/g, ' ').trim();
  let pos = 0;
  return chunks.map(c => { let i = ns.indexOf(c, pos); if (i < 0) i = pos; pos = i + c.length; return i; });
}
function planOf(sl) {
  const units = unitsOf(sl), m = metaOf(sl);
  const deadline = sl.__deadline;
  return { units, p: R.plan(units, sl.narration, { groups: m.groups, tags: m.tags, deadline: deadline }) };
}
/* js/edu.js 의 narrationChunks 와 같은 규칙(문장 최대 2개·92자)으로 자막 청크를 만든다 */
function sentParts(s) {
  const out = []; let start = 0;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) {
    const c = str.charAt(i);
    if ((c === '.' || c === '!' || c === '?' || c === '。') && (i + 1 >= str.length || /\s/.test(str.charAt(i + 1)))) {
      out.push(str.slice(start, i + 1).trim()); start = i + 1;
    }
  }
  if (start < str.length) out.push(str.slice(start).trim());
  return out.filter(Boolean);
}
function narrationChunks(txt) {
  const s = String(txt || '').replace(/\s+/g, ' ').trim();
  if (!s) return [];
  const chunks = []; let buf = '', cnt = 0;
  sentParts(s).forEach(p => {
    if (!buf) { buf = p; cnt = 1; return; }
    if ((buf + ' ' + p).length > 92 || cnt >= 2) { chunks.push(buf); buf = p; cnt = 1; }
    else { buf += ' ' + p; cnt++; }
  });
  if (buf) chunks.push(buf);
  return chunks.filter(Boolean);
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
  const want = (law2.board.articles || []).length + (law2.board.sanction ? 1 : 0);
  t('조문 카드(와 위반 쟁점 상자)가 모두 순차 등장 단위다', () => assert.strictEqual(units.length, want));
  t('모든 카드가 앵커를 갖는다', () => p.si.forEach((s, i) => assert.ok(s >= 0, `카드 ${i + 1} 앵커 없음`)));
  t('카드가 나레이션 한 문장에 몰리지 않는다', () => {
    assert.ok(new Set(p.si).size >= Math.min(3, want), `si=${p.si}`);
  });
  t('카드는 화면 순서대로 뜬다(같은 묶음 안에서 뒤 카드가 먼저 뜨지 않음)', () => {
    const m = metaOf(law2);
    for (let i = 1; i < p.off.length; i++) {
      if (m.groups[i] !== m.groups[i - 1]) continue;
      assert.ok(p.off[i] >= p.off[i - 1], `off[${i}] < off[${i - 1}]`);
    }
  });
  t('1번 카드는 재생 시작부터 보인다', () => assert.strictEqual(p.off[0], 0));
}

console.log('■ 표 슬라이드 (3/15)');
{
  const { units, p } = planOf(tech3);
  const rows = (tech3.board.criteria || []).length;
  const want = rows + ((tech3.board.guides && tech3.board.guides.length) ? 1 : 0);
  t('표 행 + KOSHA 박스가 모두 순차 등장 단위다', () => assert.strictEqual(units.length, want));
  t('행마다 서로 다른 문장에 걸린다(한꺼번에 뜨지 않는다)', () => {
    const si = p.si.slice(0, rows);
    assert.ok(new Set(si).size >= Math.min(3, rows), `행 ${rows}개가 ${new Set(si).size}개 문장에 몰렸다: ${si}`);
  });
  t('첫 행은 재생 시작부터, 나머지 행은 그 뒤에 뜬다', () => {
    assert.strictEqual(p.off[0], 0);
    for (let i = 1; i < rows; i++) assert.ok(p.off[i] > 0, `${i + 1}행이 처음부터 보인다`);
  });
  t('행은 나레이션 안에서 뜬다', () => {
    const len = String(tech3.narration).replace(/\s+/g, ' ').trim().length;
    for (let i = 0; i < rows; i++) assert.ok(p.off[i] >= 0 && p.off[i] <= len, `행 ${i + 1} off=${p.off[i]}`);
  });
}

console.log('■ 제보 화면(제2교시 7/15) — 마감선');
{
  const sl = lawDoc.modules[1].slides[6];
  const units = unitsOf(sl), m = metaOf(sl);
  const bullets = (sl.board.bullets || []).length, rows = (sl.board.table.rows || []).length;
  const narr = String(sl.narration).replace(/\s+/g, ' ').trim();
  const chunks = narrationChunks(narr);
  const starts = [];
  { let pos = 0; chunks.forEach(c => { let i = narr.indexOf(c, pos); if (i < 0) i = pos; starts.push(i); pos = i + c.length; }); }
  const deadline = starts[starts.length - 1];
  const p = R.plan(units, narr, { groups: m.groups, tags: m.tags, deadline: deadline });
  t('포인트와 표 행이 모두 순차 등장 단위에 들어 있다', () => assert.strictEqual(units.length, bullets + rows));
  t('마지막 자막이 시작되는 순간 모든 항목이 떠 있다', () => {
    p.off.forEach((o, i) => assert.ok(o <= deadline, `#${i + 1} off=${o} > 마감선 ${deadline}`));
  });
  t('표 행은 마지막 자막 전에 이미 절반 넘게 떠 있다(예전에는 끝까지 비어 있었다)', () => {
    const rowOff = p.off.slice(bullets);
    const early = rowOff.filter(o => o <= deadline).length;
    assert.strictEqual(early, rows);
    assert.ok(rowOff[0] <= starts[Math.max(0, starts.length - 3)], `첫 행 off=${rowOff[0]}`);
  });
  t('표 행은 한꺼번에 뜨지 않는다', () => {
    const rowOff = p.off.slice(bullets);
    assert.ok(new Set(rowOff).size >= 3, `표 행 off=${rowOff}`);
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
    t(`사례 ${n + 1}: off 는 나레이션 안의 값이고 같은 묶음에서 순서를 지킨다`, () => {
      const { p } = planOf(sl);
      const m = metaOf(sl);
      const len = String(sl.narration).replace(/\s+/g, ' ').trim().length;
      p.off.forEach((o, i) => {
        assert.ok(o >= 0 && o <= len, `off[${i}]=${o} 범위 밖(${len})`);
        if (i && m.groups[i] === m.groups[i - 1] && m.tags[i] !== 'tr' && m.tags[i - 1] !== 'tr') {
          assert.ok(o >= p.off[i - 1], `off[${i}] < off[${i - 1}]`);
        }
      });
      assert.strictEqual(p.off[0], 0);
    });
  });
}

console.log('');
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
