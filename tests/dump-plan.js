/* 나레이션 문장 ↔ 항목 앵커링 진단
   사용: node tests/dump-plan.js data/edu/pro/cert-law1.json 0 1
        node tests/dump-plan.js data/edu/common.json hire8 0 13 */
const fs = require('fs');
const path = require('path');
const R = require('../js/edu-reveal.js');

const ROOT = path.join(__dirname, '..');
const file = process.argv[2] || 'data/edu/pro/cert-law1.json';
const modKey = process.argv[3] || '0';
const slIdx = Number(process.argv[4] || 1);

const db = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
const mod = db.courses ? db.courses[modKey].modules[0] : db.modules[Number(modKey)];
const sl = mod.slides[slIdx];
const b = sl.board || {};

/* js/edu.js 의 slideHtml 이 만드는 textContent 를 흉내낸다 */
function unitsOf(sl) {
  const b = sl.board || {};
  const out = [];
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
  } else {
    (b.bullets || b.points || []).forEach(t => out.push(t));
    (b.items || []).forEach(it => out.push((it.n || '') + ' ' + (it.body || '') + ' 관리 기준 · ' + (it.threshold || '')));
    (b.cards || []).forEach(c => out.push((c.t || c.title || '') + ' ' + (c.b || c.body || '')));
    (b.emerg || []).forEach(t => out.push(t));
    (b.report || []).forEach(t => out.push(t));
  }
  return out;
}

const units = unitsOf(sl);
const p = R.plan(units, sl.narration);
console.log('■', mod.title, '| 슬라이드', slIdx + 1, '|', sl.title, '(' + sl.kind + ')');
console.log('문장 수:', p.sents.length, ' 항목 수:', units.length);
if (process.env.VERBOSE) p.sents.forEach((s, i) => console.log(String(i).padStart(2), '[' + s.off + ']', s.text));
console.log('');
units.forEach((u, i) => {
  console.log('#' + (i + 1), '→ 문장', p.si[i], '(' + p.how[i] + ', score ' + (p.score[i] || 0).toFixed(1) + ', off ' + p.off[i] + ')', '|', u.slice(0, 64));
  console.log('     발화:', p.sents[p.si[i]] ? p.sents[p.si[i]].text.slice(0, 88) : '-');
});
