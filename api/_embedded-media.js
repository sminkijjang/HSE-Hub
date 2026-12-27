'use strict';
// Bounded recognizer only, not a claim of arbitrary image obfuscation detection.
// The caller supplies only the text actually forwarded in its prompt.
const MAX_CHARS=120000;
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
function percent(s){return s.replace(/(?:%[0-9a-f]{2})+/gi,m=>Buffer.from(m.replace(/%/g,''),'hex').toString('utf8')).replace(/\\+u([0-9a-f]{4})|\\+x([0-9a-f]{2})/gi,(_,u,x)=>String.fromCharCode(parseInt(u||x,16)));}
function recognizable(b){
 if(b.length>=8&&b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return true;
 if(b.length>=12&&b[0]===255&&b[1]===216&&b[2]===255&&b[3]>=0xc0)return true;
 const a=b.toString('latin1');
 if(a.startsWith('GIF87a')||a.startsWith('GIF89a'))return true;
 if(b.length>=12&&a.startsWith('RIFF')&&a.slice(8,12)==='WEBP')return true;
 if(b.length>=12&&a.slice(4,8)==='ftyp'&&['heic','heix','hevc','hevx','heim','heis','hevm','hevs','mif1','msf1','heif','avif','avis'].includes(a.slice(8,12)))return true;
 if(b.length>=18&&a.startsWith('BM')&&b.readUInt32LE(6)===0&&[12,40,52,56,108,124].includes(b.readUInt32LE(14)))return true;
 if(b.length>=8&&(a.startsWith('II*\x00')||a.startsWith('MM\x00*')))return true;
 return /^\s*(?:<\?xml[^>]{0,100}>\s*)?<svg(?:\s|>)/i.test(a)||/^\s*data\s*:\s*image\s*\//i.test(a);
}
function prefixBytes(s){return Buffer.from(s.replace(/\s/g,'').replace(/-/g,'+').replace(/_/g,'/'),'base64');}
function direct(s){
 // Inline SVG opening tags are image markup, even without base64 or a data URI.
 if (/<(?:[A-Za-z_][A-Za-z0-9_.-]{0,32}:)?svg(?=[\t\n\f\r />])/i.test(s)) return true;
 if(/data\s*:\s*image\s*\/\s*[a-z0-9.+-]+\s*(?:;[^,\r\n]{0,128})?,\s*\S/i.test(s))return true;
 // A contiguous token needs a recognizable binary image header, not just base64 syntax.
 const re=/(?:^|[^A-Za-z0-9+/_=-])([A-Za-z0-9+/_-]{12,}={0,2})/g;
 let m;while((m=re.exec(s))!==null){if(recognizable(prefixBytes(m[1].slice(0,128))))return true;}
 // Permit recognition of commonly line-wrapped image signatures without merging
 // arbitrary prose throughout the input. Cap each examined slice at 128 chars.
 const wrapped=/(?:^|[^A-Za-z0-9+/_=-])(?:i\s*V\s*B\s*O\s*R|\/\s*9\s*j\s*\/|R\s*0\s*l\s*G\s*O\s*D|U\s*k\s*l\s*G\s*R)/g;
 while((m=wrapped.exec(s))!==null){const at=m.index+(/^[A-Za-z0-9+/]/.test(m[0])?0:1);const prefix=s.slice(at,at+128).match(/^[A-Za-z0-9+/_=\-\r\n\t ]+/);if(prefix&&recognizable(prefixBytes(prefix[0])))return true;}
 return false;
}
function contains(value){
 if(typeof value!=='string'||value.length>MAX_CHARS)return true;
 let s=value;
 for(let i=0;i<4;i++){if(direct(s))return true;const next=decodeHtml(percent(s));if(next===s)break;s=next;}
 return false;
}
module.exports={contains};
