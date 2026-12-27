'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..'), h=fs.readFileSync(path.join(root,'jsa.html'),'utf8'), j=fs.readFileSync(path.join(root,'js/jsa.js'),'utf8'), p=fs.readFileSync(path.join(root,'js/jsa-p45.js'),'utf8');
let passed=0;function check(n,v){assert.ok(v,n);console.log('PASS '+n);passed++;}
new Function(j);new Function(p);
check('script syntax',true);
const ids=[...h.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);check('unique markup IDs',new Set(ids).size===ids.length);
check('one reset button',ids.includes('btnNewDoc')&&!ids.includes('btnNewDoc2'));
check('visible mode before optional settings',h.indexOf('id="modeSelect"')<h.indexOf('id="secInput"'));
check('all export IDs retained', ['btnSave','btnPdf','btnXlsx','btnTemplate','evalXlsx','evalPdf','evalRegen','resultExportMenu'].every(x=>ids.includes(x)));
check('single fast/advanced controls', ['fastMediaInputs','fastMediaResult','videoDedicatedBox','attachModeSwitch'].every(x=>ids.includes(x)));
check('company authorization warning',h.includes('회사 승인 없는 기밀 자료')&&!h.includes('기밀 사진은 유료 티어 전환'));
check('all recommendation entry uses canonical search',j.includes("setView('similar');")&&j.includes("$('simTask').value = $('fTaskName')"));
check('saved preview modal iterates all pairs',/function openPreview[\s\S]*?rowHazards\(r\)\.forEach/.test(j));
check('new/reset and open record clear old video',/async function beginNewDoc[\s\S]*?JSAP45\.resetVideoPanel/.test(j)&&/function openRecord[\s\S]*?JSAP45\.resetVideoPanel/.test(j));
const ex=n=>{const m=p.match(new RegExp('  (?:async )?function '+n+'\\([^\\n]*\\) \\{[\\s\\S]*?\\n  \\}'));if(!m)throw Error(n);return m[0]};
const names=['viewHtmlVideo','readVideoForm','setFastMediaVisible','showVideoPanel','collapseVideoPanel','cancelVideoAnalyze','resetVideoPanel','hseP45ByokBlockInfo','runVideoAnalyze'];
const context=`
var log=[], nodes={},buttons=[],requests=[],V={sourceEpoch:2,frames:[{ts:1,b64:'test',regions:[]}],file:{name:'test.mov'},analyzing:false,busy:false};
function mk(id){let set=new Set(['hidden']);return {id,disabled:false,value:'',textContent:'',classList:{add:x=>set.add(x),remove:x=>set.delete(x),contains:x=>set.has(x),toggle:(x,b)=>b?set.add(x):set.delete(x)},setAttribute(k,v){this[k]=v},getAttribute(k){return this[k]},focus(){},scrollIntoView(){}}};
const $=id=>nodes[id]??=mk(id);buttons=['photo','video'].map(x=>Object.assign(mk(x),{'data-attach-mode':x}));const document={querySelectorAll:()=>buttons};const JSA={state:{docEpoch:2,detailLevel:'detailed',view:'new',busy:false,analyzing:false},readForm:()=>({taskName:'가상 작업',crew:'2',equipment:'가상 설비',notes:'가상 조건'}),p45:{applyExternal(){}}};const JSAEval={payload:()=>({kind:'freq_sev'})};const HSEBYOK={payload:()=>({provider:'mock'})};const window={JSA,JSAEval,HSEBYOK,confirm:()=>true};const CFG={videoMaxMB:200,api:'/api/mock'};const toast=(v)=>log.push(v);const setVStatus=()=>{};const disposeVideo=()=>{};const clearVideoError=()=>{};const renderVideoMeta=()=>{};const renderFrames=()=>{};const fmtStamp=v=>String(v);const authHeaders=()=>({});const frameSeconds=f=>f.ts;const esc=v=>String(v);const fetch=async(url,o)=>{requests.push(JSON.parse(o.body));return{status:400,json:async()=>({ok:false,message:'mock'})}};
`;
const mock=new Function(context+';window.HSEBYOK={analysisAllowed:()=>true,state:()=>({blocked:false}),payload:()=>({})};const HSEP45_BYOK_BLOCK_NOTICE="mock";'+names.map(ex).join('\n')+'\nreturn {JSA,V,log,nodes,buttons,requests,$,showVideoPanel,collapseVideoPanel,resetVideoPanel,readVideoForm,viewHtmlVideo,runVideoAnalyze,cancelVideoAnalyze}')();
(async()=>{
check('single common video metadata form',!mock.viewHtmlVideo().includes('id="vTaskName"')&&!mock.viewHtmlVideo().includes('id="vModeSelect"')&&!mock.viewHtmlVideo().includes('id="vByok"'));
check('shared full form',mock.readVideoForm().crew==='2'&&mock.readVideoForm().notes==='가상 조건');
check('video opens',mock.showVideoPanel());check('quick controls hidden',mock.$('fastMediaInputs').classList.contains('hidden')&&mock.$('fastMediaResult').classList.contains('hidden'));check('video option aria',mock.buttons[1]['aria-pressed']==='true');
mock.V.analyzing=true;check('switch during video refused',mock.collapseVideoPanel()===false);mock.V.analyzing=false;mock.collapseVideoPanel();check('fast controls restored',!mock.$('fastMediaInputs').classList.contains('hidden'));
mock.JSA.state.analyzing=true;check('switch during main analysis refused',mock.showVideoPanel()===false);await mock.runVideoAnalyze();check('no duplicate request',mock.requests.length===0);
mock.JSA.state.analyzing=false;await mock.runVideoAnalyze();check('single request uses shared metadata mode eval',mock.requests.length===1&&mock.requests[0].detailLevel==='detailed'&&mock.requests[0].meta.crew==='2'&&mock.requests[0].eval.kind==='freq_sev');
mock.JSA.state.docEpoch=3;await mock.runVideoAnalyze();check('old frames cannot submit new document',mock.requests.length===1&&mock.V.frames.length===0&&mock.V.file===null);
mock.V.frames=[{ts:2}];mock.V.analyzing=true;const ctl={abort(){this.called=true}};mock.V.anCtl=ctl;mock.cancelVideoAnalyze();check('cancel preserves frames and aborts',ctl.called===true&&mock.V.frames.length===1&&!mock.V.analyzing);
console.log('PASS '+passed+'/'+passed);
})().catch(e=>{console.error(e);process.exitCode=1});
