'use strict';
const fs=require('node:fs'), assert=require('node:assert/strict');
const read=f=>fs.readFileSync(f,'utf8');
const extract=(s,n)=>{let m=s.match(new RegExp('  function '+n+'\\([^\\n]*\\) \\{[\\s\\S]*?\\n  \\}'));assert.ok(m,n);return m[0]};
let passed=0;const check=(n,v)=>{assert.ok(v,n);console.log('PASS '+n);passed++};
const good={analysisAllowed:()=>true,state:()=>({blocked:false}),payload:()=>({}),blocked:()=>({blocked:false})};
for(const [file,name] of [['js/jsa.js','byokBlockInfo'],['js/jsa-eval.js','hseByokBlockInfo'],['js/jsa-p45.js','hseP45ByokBlockInfo'],['agent.js','hseAgentByokBlocked']]){
 const f=new Function('window',extract(read(file),name)+';return '+name+'()');
 for(const [label,mod,expected] of [['absent',undefined,true],['old',{},true],['blocked',{...good,analysisAllowed:()=>false},true],['throws',{...good,analysisAllowed:()=>{throw Error('mock')}},true],['uncertain',{...good,analysisAllowed:()=>undefined},true],['confirmed',good,false]]) check(file+' '+label,Boolean(f({HSEBYOK:mod}))===expected);
}
const auth=read('js/auth.js'), parse=new Function(extract(auth,'normalizeSession')+extract(auth,'readSessionResult')+';return readSessionResult')();
for(const [n,r,want] of [['missing',{data:{}},undefined],['error',{data:{session:null},error:{}},undefined],['undefined',{data:{session:undefined}},undefined],['invalid',{data:{session:{user:{}}}},undefined],['array',{data:{session:[]}},undefined],['null',{data:{session:null}},null],['member',{data:{session:{user:{id:'A'}}}},'A']]){const out=parse(r);check('auth '+n,want==='A'?out?.user?.id==='A':out===want)}
const j=read('js/jsa.js'), classify=new Function(extract(j,'classifySessionResult')+extract(j,'decideTransition')+';return {classifySessionResult,decideTransition}')();
check('stale storage A remains locked',classify.decideTransition(classify.classifySessionResult({data:{session:{user:{id:'A'}}}}),{reason:'storage',fromUid:'A',expectation:'none'})==='keep');
check('cache same account legitimate recheck',classify.decideTransition(classify.classifySessionResult({data:{session:{user:{id:'A'}}}}),{reason:'cache-sync',fromUid:'A',expectation:'none'})==='member');
console.log('PASS '+passed+'/'+passed);
