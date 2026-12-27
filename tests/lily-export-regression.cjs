'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const src = fs.readFileSync(path.join(__dirname,'../js/jsa.js'),'utf8');
const names=['docNoteLines','hazardOutText','evalNoteOf','evidenceLabelOf','evidenceDisplay','rowHazards','keepEval','rowHasText','rowText','writeAnalysisRows','estHeight','excelTextChunks','buildPrintModel','bodyTableHtml'];
const funcs=names.map(n=>{const m=src.match(new RegExp('  function '+n+'\\([^\\n]*\\) \\{[\\s\\S]*?\\n  \\}'));return m?m[0]:'';}).join('\n');
const context=`
const EVAL_KEYS=['freq','sev','score','grade','residual','check','m4'],EVAL_META_KEYS=['reviewRequired','reviewLabel','manualBasis','aiScore','aiGrade','evalPending'];
const trim=v=>String(v??'').trim();const ITEMS=[],itemValues=()=>({taskName:'fixture'}),stampOfDoc=()=>null,normBasis=()=>'';
const state={showEvidence:true,ai:{coverage:{status:'partial',reasons:['다른 문서 오류']},limitations:['다른 문서 미완료']}};
const esc=v=>String(v),nl2br=esc,colgroup=()=>'',styleCell=()=>{},blankRow=()=>({task:'',hazards:[{hazard:'',measure:''}]});
`;
const T=new Function(context+'\n'+funcs+'\nreturn {docNoteLines,writeAnalysisRows,buildPrintModel,bodyTableHtml,state};')();
const mkWs=()=>{const cells={},rows={},merges=[];return {cells,rows,merges,ws:{getCell(k){return cells[k]??={}},getRow(k){return rows[k]??={}},mergeCells(k){merges.push(k)}}};};
let count=0;
function eq(name,x,y){assert.deepEqual(x,y,name);console.log('PASS '+name);count++;}
const hz={hazard:'R001 위험',measure:'CR001 대책',freq:'3',sev:'3',score:'9',grade:'높음',reviewRequired:'1',reviewLabel:'확인 필요'};
const doc={analysisMeta:{coverage:{status:'complete'},limitations:[]},phases:[{phase:'1. 작업전',rows:[{task:'가상 시험',evidence:'긴 근거 '.repeat(100),evidenceStatus:'observed',hazards:[hz]}]}]};
eq('saved complete document isolated from active partial',T.docNoteLines(doc),[]);
eq('legacy saved document does not inherit active partial',T.docNoteLines({phases:[]}),[]);
eq('own partial warnings retained',T.docNoteLines({analysisMeta:{coverage:{status:'partial',reasons:['내 문서 누락']},limitations:['내 문서 한계']}}),['⚠ 부분 결과 · 누락 가능 — 내 문서 누락','내 문서 한계']);
const w=mkWs(); const last=T.writeAnalysisRows(w.ws,doc,false,22,false);
eq('long task/evidence split across physical rows',last>23,true);
eq('all original task and evidence survives',Array.from({length:last-22},(_,i)=>w.cells['D'+(23+i)].value).join(''),'가상 시험\n(근거: [관측] '+doc.phases[0].rows[0].evidence.trim()+')');
eq('every task cell horizontal merge',Array.from({length:last-22},(_,i)=>w.merges.includes('D'+(23+i)+':F'+(23+i))).every(Boolean),true);
eq('row heights bounded',Object.values(w.rows).every(r=>r.height<=350),true);
eq('score and review copied',Object.values(w.cells).some(c=>String(c.value).includes('위험도 9')&&String(c.value).includes('재검토: 확인 필요')),true);
const long={...hz,hazard:'위험 가. '.repeat(130)+'고유끝-R',measure:'대책 나. '.repeat(150)+'고유끝-C'};
const w2=mkWs();const d2={phases:[{phase:'1. 작업전',rows:[{task:'가상',hazards:[long]}]}]};
const last2=T.writeAnalysisRows(w2.ws,d2,false,22,false);
eq('long hazard full exact text',Array.from({length:last2-22},(_,i)=>w2.cells['G'+(23+i)].value).join(''),long.hazard.trim()+'\n[평가] 빈도 3 · 강도 3 · 위험도 9 · 등급 높음 재검토: 확인 필요');
eq('long control full exact text',Array.from({length:last2-22},(_,i)=>w2.cells['K'+(23+i)].value).join(''),long.measure.trim());
eq('long pair height bounded',Object.values(w2.rows).every(r=>r.height<=350),true);
for(const n of [24,48,96]){
 const phases=['1. 작업전','2. 작업시','3. 작업종료 후'].map((p,i)=>({phase:p,rows:Array.from({length:n/3},(_,j)=>({task:'가상 단계',hazards:[{hazard:'R-'+i+'-'+j,measure:'C-'+i+'-'+j}]}))}));
 const q={phases,analysisMeta:{limitations:[]}},w=mkWs(),r=T.writeAnalysisRows(w.ws,q,false,22,false);
 eq(n+' pairs no extra rows for short values',r-22,n);
 eq(n+' Excel unique risk IDs',new Set(Object.entries(w.cells).filter(([k,v])=>/^G\d+$/.test(k)&&String(v.value).startsWith('R-')).map(([k,v])=>v.value)).size,n);
 eq(n+' Excel unique control IDs',new Set(Object.entries(w.cells).filter(([k,v])=>/^K\d+$/.test(k)&&String(v.value).startsWith('C-')).map(([k,v])=>v.value)).size,n);
 eq(n+' PDF model risk pairs',T.buildPrintModel(q,true).phases.flatMap(p=>p.rows.flatMap(r=>r.hazards)).length,n);
 eq(n+' print HTML all IDs',phases.every((p,i)=>p.rows.every((r,j)=>T.bodyTableHtml(q,true,{noRowspan:true}).includes('R-'+i+'-'+j)&&T.bodyTableHtml(q,true,{noRowspan:true}).includes('C-'+i+'-'+j))),true);
}
console.log('PASS '+count+'/'+count);
