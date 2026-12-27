'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'../js/jsa.js'),'utf8');
const ex=n=>{const r=src.match(new RegExp('  (?:async )?function '+n+'\\([^\\n]*\\) \\{[\\s\\S]*?\\n  \\}'));if(!r)throw Error(n);return r[0]};
let pass=0;
function check(name,value,expect){assert.deepEqual(value,expect,name);console.log('PASS '+name);pass++}
(async()=>{
 const hashFactory=new Function('FileReader','bytesKeyOf','makeUid',ex('fileContentKey')+'\nreturn fileContentKey');
 let id=0;
 class Reader{readAsArrayBuffer(f){if(f.failRead)this.onerror();else {this.result=Uint8Array.from(f.bytes).buffer;this.onload()}}}
 const hash=(a)=>Promise.resolve(Array.from(a).join(','));
 const key=hashFactory(Reader,hash,()=>String(++id));
 const old=(bytes)=>({name:'same.txt',size:bytes.length,bytes});
 const a=await key(old([1,2])),b=await key(old([2,1])),a2=await key({...old([1,2]),name:'other.txt'});
 check('FileReader same name different bytes',a===b,false);
 check('same bytes different names',a===a2,true);
 const f={...old([1,2]),arrayBuffer:async()=>{throw Error('cannot read')}};check('arrayBuffer rejection falls back to FileReader',await key(f),a);
 check('unreadable files cannot be falsely deduped',(await key({name:'same',size:1,failRead:true}))===(await key({name:'same',size:1,failRead:true})),false);
 const makeDecode=new Function('createImageBitmap','imageFromBlob','isHeic','heicToJpegBlob',ex('fileToBitmap')+'\nreturn fileToBitmap');
 const heic={name:'same.HEIC',heic:true},jpg={name:'same.jpg',heic:false};let calls=[];
 const nativeImg=async f=>{calls.push('Image:'+(f.heic?'heic':'jpg'));return {decoded:true}};
 const converter=async f=>{calls.push('convert');return jpg};
 let decode=makeDecode(undefined,nativeImg,f=>f.heic,converter);
 await decode(heic);check('Safari without CIB native HEIC before converter',calls,['Image:heic']);
 calls=[];decode=makeDecode(()=>{throw Error('sync unsupported')},nativeImg,f=>f.heic,converter);
 await decode(heic);check('CIB sync error falls back native Image',calls,['Image:heic']);
 calls=[];decode=makeDecode(async f=>{calls.push('CIB:'+(f.heic?'heic':'jpg'));throw Error('unsupported')},async f=>{calls.push('Image:'+(f.heic?'heic':'jpg'));if(f.heic)throw Error('native HEIC unsupported');return {decoded:true}},f=>f.heic,converter);
 await decode(heic);check('conversion after both native paths fail and converted JPEG fallback',calls,['CIB:heic','Image:heic','convert','CIB:jpg','Image:jpg']);
 calls=[];decode=makeDecode(undefined,async()=>{throw Error('bad JPEG')},f=>f.heic,converter);
 let rejected=false;try{await decode(jpg)}catch(e){rejected=true}check('invalid non-HEIC rejects without CDN conversion',rejected&&calls.length===0,true);
 // Real queue functions: previous-document job waits behind one delayed job and never starts in a new document.
 const queue=new Function('console',`var state={docEpoch:1,attachLog:[],attachQueue:null};var _attachSeq=0;var makeUid=()=>String(_attachSeq); ${['makeAttachJob','attachJobStale','attachLog','runAttach'].map(ex).join('\n')} return {state,runAttach,attachJobStale};`)(console);
 let release;const gate=new Promise(r=>release=r);let oldRan=0,newRan=0;
 const one=queue.runAttach(async job=>{await gate;if(!queue.attachJobStale(job))oldRan++},{purpose:'photo'});
 const two=queue.runAttach(()=>{oldRan++},{purpose:'photo'});
 await Promise.resolve();queue.state.docEpoch++;
 const three=queue.runAttach(()=>{newRan++},{purpose:'photo'});
 release();await Promise.all([one,two,three]);
 check('previous document queued and delayed jobs do not mutate new doc',oldRan,0);
 check('new document job still runs',newRan,1);
 check('stale start log',queue.state.attachLog.some(x=>x.phase==='skip-stale-start'),true);
 console.log('PASS '+pass+'/'+pass);
})().catch(e=>{console.error(e);process.exitCode=1});
