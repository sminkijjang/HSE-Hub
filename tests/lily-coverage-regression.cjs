'use strict';
const assert = require('node:assert/strict');
const COV = require('../api/_jsa-coverage.js');
const phase = ['1. 작업전','2. 작업시','3. 작업종료 후'];
const fixture = (count=3,flow=3) => ({flow:Array.from({length:flow},(_,i)=>'단계 '+(i+1)),phases:phase.map((p,i)=>({phase:p,rows:[{task:'가상 작업',hazards:Array.from({length:count/3},(_,j)=>({hazard:'R-'+i+'-'+j,measure:'C-'+i+'-'+j}))}]}))});
const short = {...fixture(),coverageDeclared:{scope:'simple',complete:true,unverified:['가상 현장 확인']},needCheck:['가상 현장 확인']};
const full = fixture(24,8);
let pass=0;
function check(name,actual,expected) {assert.equal(actual,expected,name);console.log('PASS '+name);pass++;}
function status(r,opts={}){return COV.assessDetailed(r,opts).status;}
check('short simple valid declaration',status(short),'short_simple');
check('truncated short cannot pass',status(short,{truncated:true}),'partial');
check('omitted short cannot pass',status({...short,limitations:['2행 생략']}),'partial');
check('short missing complete flag',status({...short,coverageDeclared:{scope:'simple',unverified:['미확인']}}),'partial');
check('short false complete',status({...short,coverageDeclared:{scope:'simple',complete:false,unverified:['미확인']}}),'partial');
check('short empty unverified',status({...short,coverageDeclared:{scope:'simple',complete:true,unverified:[]}}),'partial');
check('short empty needCheck',status({...short,needCheck:[' ']}),'partial');
check('standard explicit incomplete cannot pass',status({...full,coverageDeclared:{scope:'standard',complete:false}}),'partial');
check('missing phase',status({...full,phases:[{phase:phase[0],rows:full.phases.flatMap(p=>p.rows)}]}),'partial');
check('short missing phase',status({...short,phases:short.phases.slice(0,2)}),'partial');
check('missing control pair',status({...full,phases:full.phases.map((p,i)=>i===0?{...p,rows:[{task:'가상 작업',hazards:[...p.rows[0].hazards,{hazard:'고유 위험, 대책 없음'}]}]}:p)}),'partial');
check('simple truncated',COV.assessSimple(short,{truncated:true}).status,'partial');
check('simple omitted',COV.assessSimple({...short,limitations:['2쌍 생략']},{}).status,'partial');
const simpleOut=fixture();
check('simple clean result',COV.assessSimple(simpleOut,{}).status,'complete');
const partial=COV.attachCoverage(simpleOut,{detailLevel:'simple',truncated:true});
check('simple partial retained',partial.status,'partial');
check('simple partial limitations surfaced',simpleOut.limitations.some(x=>x.includes('부분 결과')),true);
check('simple partial needCheck surfaced',simpleOut.needCheck.some(x=>x.includes('보완 확인')),true);
for(const n of [24,48,96]) {const r=fixture(n,8),c=COV.assessDetailed(r,{});check(n+' detailed complete',c.status,'complete');check(n+' all pairs counted',c.counts.pairs,n);}
const up={upgraded:{flowSteps:full.flow,items:full.phases}};
check('upgrade valid phase groups',status(up),'complete');
check('upgrade explicit incomplete',status({...up,coverageDeclared:{scope:'standard',complete:false}}),'partial');
console.log('PASS '+pass+'/'+pass);
