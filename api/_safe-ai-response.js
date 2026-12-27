'use strict';
// Bounded response credential detector. No logging, no arbitrary obfuscation guarantees.
const MAX_CHARS=2000000,MAX_TOKEN=65536,MAX_NODES=20000,MAX_DEPTH=32;
const invis=/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

// Bounded token-shape gate, no provider calls or validity checking. Narrow
// recognizable provider prefixes/sizes; do not treat every "sk-" equipment ID
// or generic random serial as a credential. Explicit provider-specific prefixes
// are allowed a moderate range because providers may revise key lengths.
const providerShape=/(?:^|[^A-Za-z0-9_-])(?:sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,256}|sk-ant-(?:api|admin)[0-9]{2}-[A-Za-z0-9_-]{80,140}|sk-or-v1-[a-fA-F0-9]{64}|AIza[A-Za-z0-9_-]{35}|gsk_[A-Za-z0-9]{48,52}|xai-[A-Za-z0-9]{80}|sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20})(?![A-Za-z0-9_-])/;
function providerCredentialLike(s){
 if(providerShape.test(s))return true;
 // Legacy-like opaque tokens without known marker: bounded contiguous payload,
 // with distinct-character check. This deliberately covers the observed synthetic
 // bare sk- canary; unusual long opaque equipment IDs may still be false positives.
 const legacy=/(?:^|[^A-Za-z0-9_-])sk-([A-Za-z0-9]{32,64})(?![A-Za-z0-9_-])/g;
 let m;while((m=legacy.exec(s))!==null){const t=m[1];if(new Set(t).size>=18&&((/[A-Z]/.test(t)&&/[a-z]/.test(t)&&/[0-9]/.test(t))||(/^[A-Z]+$/.test(t)&&t.length>=32)))return true;}
 // Shorter opaque "sk-" strings only when explicitly marked as an API key
 // or Bearer credential, not in ordinary equipment identifiers.
 return /(?:\b(?:api[\s_-]*key|authorization|bearer)\b|API\s*키|인증\s*키)\s*[:=]?\s*["']?(?:Bearer\s+)?sk-[A-Za-z0-9_-]{16,256}(?![A-Za-z0-9_-])/i.test(s);
}
const clean=s=>s.normalize('NFKC').replace(invis,'');
// Limited HTML entity decoding for detector views only. Numeric refs may omit
// semicolon; only bounded digits and valid Unicode scalar values are decoded.
// Named references are limited to syntax-relevant ASCII, with semicolon required.
function decodeHtml(s){
 const named={amp:'&',AMP:'&',lt:'<',LT:'<',gt:'>',GT:'>',quot:'"',QUOT:'"',apos:"'",colon:':',sol:'/',Tab:'\t',NewLine:'\n',lowbar:'_',hyphen:'-'};
 return s.replace(/&(?:#(?:[xX]([0-9a-fA-F]{1,32})(?![0-9a-fA-F])|([0-9]{1,32})(?![0-9]));?|([A-Za-z][A-Za-z0-9]{1,15});)/g,(m,h,d,n)=>{
  if(n)return Object.prototype.hasOwnProperty.call(named,n)?named[n]:m;
  const cp=Number.parseInt(h||d,h?16:10);
  return cp>0&&cp<=0x10ffff&&!(cp>=0xd800&&cp<=0xdfff)?String.fromCodePoint(cp):m;
 });
}
function unescapeBounded(s){
 return decodeHtml(s.replace(/(?:%[0-9a-f]{2})+/gi,m=>Buffer.from(m.replace(/%/g,''),'hex').toString('utf8'))
  .replace(/\\+u([0-9a-f]{4})|\\+x([0-9a-f]{2})/gi,(_,u,x)=>String.fromCharCode(parseInt(u||x,16))));
}
function makeDetector(){
 const exact=new Set(),foldedEncoded=new Set();
 function addKey(key){
  if(typeof key!=='string'||key.length<8||key.length>1024)return;
  const b=Buffer.from(key);
  for(const value of [key,clean(key),encodeURIComponent(key),encodeURIComponent(encodeURIComponent(key)),b.toString('base64'),b.toString('base64url'),b.toString('base64').replace(/=+$/,''),JSON.stringify(key).slice(1,-1)])if(value.length>=8)exact.add(value);
  foldedEncoded.add(b.toString('hex'));foldedEncoded.add([...b].map(x=>'%'+x.toString(16).padStart(2,'0')).join(''));
 }
 for(const name of ['GEMINI_API_KEY','GROQ_API_KEY','OPENROUTER_API_KEY','OPENAI_API_KEY'])addKey(process.env[name]);
 function contains(payload){
  const seen=new Set();let budget=MAX_CHARS,nodes=0;
  function direct(x){
   if(providerCredentialLike(x))return true;for(const s of exact)if(x.includes(s))return true;
   const lower=x.toLowerCase();for(const s of foldedEncoded)if(lower.includes(s))return true;return false;
  }
  function normalized(x){let v=x;for(let i=0;i<4;i++){const n=clean(v);if(direct(n)||direct(v))return true;const next=unescapeBounded(n);if(next===v)break;v=next;}return false;}
  function scan(s){
   budget-=s.length;if(budget<0)return true;if(normalized(s))return true;
   const variants=[s,clean(s),unescapeBounded(clean(s))];
   // Decode canonical contiguous tokens once; surrounding prose inside the decoded
   // token is checked too. Bound work and fail closed on oversized candidates.
   for(const v of new Set(variants)){
    const re=/(?:^|[^A-Za-z0-9+/_=-])([A-Za-z0-9+/_-]{12,}={0,2})/g;let m;
    while((m=re.exec(v))!==null){
     const token=m[1];if(token.length>MAX_TOKEN)return true;
     const std=token.replace(/-/g,'+').replace(/_/g,'/').replace(/=+$/,'');
     if(std.length%4===1)continue;
     const b=Buffer.from(std,'base64');if(b.toString('base64').replace(/=+$/,'')!==std)continue;
     budget-=b.length;if(budget<0)return true;
     const decoded=b.toString('utf8');if(normalized(decoded))return true;
    }
   }
   return false;
  }
  function walk(v,depth=0){
   if(++nodes>MAX_NODES||depth>MAX_DEPTH)return true;
   if(typeof v==='string')return scan(v);if(!v||typeof v!=='object')return false;if(seen.has(v))return true;seen.add(v);
   for(const k of Object.keys(v))if(scan(k)||walk(v[k],depth+1))return true;seen.delete(v);return false;
  }
  try{return walk(payload)||scan(JSON.stringify(payload)||'');}catch(_){return true;}
 }
 return {addKey,contains};
}
function protect(res){
 const {addKey,contains}=makeDetector();const send=res.json;
 res.json=function(payload){
  if(contains(payload)){res.setHeader('Cache-Control','no-store');res.status(502);return send.call(this,{ok:false,error:'provider_response_blocked',message:'AI 응답의 보안을 확인할 수 없어 내용을 표시하지 않습니다.'});}
  return send.call(this,payload);
 };
 return {addKey};
}
function hasCredential(payload,key){const d=makeDetector();d.addKey(key);return d.contains(payload);}
function knownCredentialDetector(key){const d=makeDetector();d.addKey(key);return d.contains;}
module.exports={protect,hasCredential,knownCredentialDetector};
