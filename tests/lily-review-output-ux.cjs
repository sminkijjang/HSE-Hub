'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..'),H=fs.readFileSync(path.join(root,'jsa.html'),'utf8'),J=fs.readFileSync(path.join(root,'js/jsa.js'),'utf8'),E=fs.readFileSync(path.join(root,'js/jsa-eval.js'),'utf8'),F=fs.readFileSync(path.join(root,'js/jsa-formfit.js'),'utf8');
let n=0;function check(name,ok){assert.ok(ok,name);console.log('PASS '+name);n++}
function ex(s,n){let m=s.match(new RegExp('  (?:async )?function '+n+'\\([^\\n]*\\) \\{[\\s\\S]*?\\n  \\}'));if(m)return m[0];let m1=s.match(new RegExp('  function '+n+'\\([^\\n]*\\) \\{[^\\n]*\\}'));if(!m1)throw Error(n);return m1[0]}
const ids=[...H.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
check('unique HTML IDs',new Set(ids).size===ids.length);
check('save and output below single review',H.indexOf('id="chkReviewed"')<H.indexOf('id="resultActionBar"')&&H.indexOf('id="resultActionBar"')<H.indexOf('id="resultExportMenu"'));
check('output group starts hidden',/id="resultExportMenu" class="hidden/.test(H));
check('blank form and regeneration retained outside reviewed output',["btnTemplate","evalRegen","evalXlsx","evalPdf","btnSave","btnPdf","btnXlsx","formFitPreview","formFitXlsx","formFitPdf","secBatch","existingSubTabs","viewUpgrade","viewSimilar"].every(id=>ids.includes(id))&&H.indexOf('id="btnTemplate"')>H.indexOf('id="resultExportMenu"')&&H.indexOf('id="evalRegen"')>H.indexOf('id="resultActionBar"'));
check('optional bulk after single results',H.indexOf('id="secResult"')<H.indexOf('id="secBatch"')&&H.includes('href="#secBatch"'));
check('three phases navigable without hiding content',H.includes('id="phaseNav"')&&J.includes('href="#phaseEditor')&&J.includes("ph.rows.map"));
check('save dialog cannot independently mark reviewed',!H.includes('id="svReviewed"')&&!J.includes('svReviewed')&&J.includes("var status = reviewTicket() ? 'reviewed' : 'draft'"));
const ctx=`var nodes={},state={doc:{},docEpoch:1,appliedLevel:'detailed',batch:{active:-1}},reviewEpoch=0,reviewWasOn=false,closed=0,log=[];function mk(id){let classes=new Set();return{id,checked:false,attrs:{},classList:{toggle(k,on){on?classes.add(k):classes.delete(k)},add(k){classes.add(k)},remove(k){classes.delete(k)},contains(k){return classes.has(k)}},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]},scrollIntoView(){},focus(){}}};const $=id=>nodes[id]??=mk(id);const toast=x=>log.push(x),closeOutPanel=()=>closed++,setOutStatus=()=>{},setTimeout=()=>{};`;
const names=['gateReview','flashReviewBox','reviewTicket','reviewTicketValid','syncOutputButtons','markEdited'];
// One-line methods are deliberately extracted independently to avoid capturing adjacent functions.
const methods=names.map(n=>['reviewTicket','reviewTicketValid'].includes(n)?J.split('\n').find(l=>l.trim().startsWith('function '+n+'(')):ex(J,n));
const g=new Function(ctx+methods.join('\n')+'\nreturn {state,$,gateReview,reviewTicket,reviewTicketValid,syncOutputButtons,markEdited,closed:()=>closed}')();
g.syncOutputButtons();
check('before review all document outputs hidden',g.$('resultExportMenu').classList.contains('hidden')&&g.$('formFitPdf').classList.contains('hidden')&&g.$('ffDownload').classList.contains('hidden')&&!g.gateReview());
check('draft save still available',g.$('btnSave').textContent.includes('임시저장')&&!g.$('btnSave').classList.contains('hidden'));
g.$('chkReviewed').checked=true;g.syncOutputButtons();let ticket=g.reviewTicket();
check('review reveals direct output group',!g.$('resultExportMenu').classList.contains('hidden')&&!g.$('formFitPdf').classList.contains('hidden')&&g.reviewTicketValid(ticket));
g.markEdited();
check('editing revokes review and closes prior output',!g.$('chkReviewed').checked&&g.$('resultExportMenu').classList.contains('hidden')&&!g.reviewTicketValid(ticket)&&g.closed()>0);
g.$('chkReviewed').checked=true;g.syncOutputButtons();
check('rechecking does not revive stale file ticket',!g.reviewTicketValid(ticket)&&g.reviewTicketValid(g.reviewTicket()));
let current=g.reviewTicket();g.state.docEpoch++;
check('new document cannot receive prior asynchronous output',!g.reviewTicketValid(current));
check('main Excel/PDF async check after generation',J.includes("if (!allowed()) { closeOutPanel(); setOutStatus('검토 상태가 바뀌었습니다."));
check('rec and batch direct export guards retained',J.includes('reviewGuard:function(){return !recOutputBlock(rec);}')&&J.includes('if (!it.reviewed) { toast('));
check('batch and history hide unchecked export controls',J.includes('(it.reviewed ? (\'<button type="button" data-batch-pdf')&&J.includes("(locked ? '<span"));
check('eval and template export gate runtime',E.includes('JSA.gateReview()')&&E.includes('JSA.reviewTicketValid(ticket)')&&F.includes('JSA.gateReview()')&&F.includes('JSA.reviewTicketValid(ticket)'));
console.log('PASS '+n+'/'+n);
