/**
 * HSE Hub — 안전교육 교안 음성(TTS) 스트리밍 API
 *
 *   GET  /api/edu-tts?text=<문장>&voice=sunhi   → audio/mpeg (MP3)
 *   POST /api/edu-tts   { "text": "...", "voice": "sunhi" } → audio/mpeg (MP3)
 *
 * 왜 필요한가
 *  - 아이폰 Safari의 window.speechSynthesis는 화면이 꺼지거나 슬라이드가 바뀌면
 *    소리가 끊기거나 아예 무음이 되는 경우가 있다. 그래서 서버에서 MP3를 만들어
 *    <audio> 요소로 재생하는 경로를 기본 엔진으로 둔다(저장 용량 0, 스트리밍).
 *
 * 음성 엔진 (2026-12 기준)
 *  1) edge-neural — Microsoft Edge 낭독(Read Aloud)의 한국어 뉴럴 음성.
 *     기본 ko-KR-HyunsuMultilingualNeural(남성 강사). 실시간 합성이라 저장이 필요 없다.
 *     · 엔드포인트: wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1
 *     · 인증: Ocp-Apim-Subscription-Key(공개 클라이언트 토큰) + Sec-MS-GEC(5분 창 SHA-256)
 *     · 2026-10 이전 호스트(speech.platform.bing.com)는 Sec-MS-GEC v2 토큰을 요구하며
 *       서버리스 환경에서 403이 나므로 새 호스트를 쓴다.
 *  2) google-tts — translate.google.com / translate.googleapis.com (폴백)
 *     뉴럴 음성을 못 받으면 예전과 같은 Google 음성으로 이어서 들려준다.
 *  - 모두 실패하면 503을 돌려주고, 프론트엔드는 기기 음성(speechSynthesis)으로 폴백한다.
 *
 * 발음 정규화
 *  - 화면에 보이는 강사 해설 원문은 그대로 두고, 음성으로 보낼 때만 약어를 한글 발음으로
 *    바꾼다(KOSHA → 코샤, TBM → 티비엠, ppm → 피피엠 …). 목록은 아래 PRONOUNCE.
 *
 * 캐시
 *  - 같은 문장은 CDN 캐시에서 즉시 응답한다(교육 해설 문장은 사용자 간에 반복됨).
 *    뉴럴 음성은 길게, Google 폴백은 짧게 캐시해 두어 뉴럴 음성으로 빨리 되돌아오게 한다.
 */
'use strict';

const crypto = require('crypto');
const tls = require('tls');
const https = require('https');
const RL = require('./_ratelimit');

const MAX_CHARS = 500;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0';

/* Edge 낭독(Read Aloud) 공개 클라이언트 토큰 — 브라우저 확장이 쓰는 값 그대로 */
const EDGE_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const EDGE_WSS = 'wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1';
const EDGE_GEC_VERSION = '1-143.0.3650.75';
const WIN_EPOCH = 11644473600;      // 1601-01-01 ~ 1970-01-01 (초)
const EDGE_TIMEOUT = 6000;

const VOICE_MAP = {
  sunhi: 'ko-KR-SunHiNeural',        // 여성 · 차분한 강사 (기본)
  injoon: 'ko-KR-InJoonNeural',      // 남성
  hyunsu: 'ko-KR-HyunsuMultilingualNeural'
};
const DEFAULT_VOICE = 'hyunsu';

const CACHE_NEURAL = 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800';
const CACHE_FALLBACK = 'public, max-age=300, s-maxage=900';

/* ---------------- 발음 정규화 ---------------- */
/* 화면 표기는 원문 그대로 두고, 음성 합성으로 넘길 문자열에서만 약어를 한글로 바꾼다. */
const PRONOUNCE = [
  [/정기\s*\(?\s*연\s*(\d+)/g, '정기, 년 $1'],
  [/정기,\s*년\s*(\d+[^)]{0,14})\)/g, '정기, 년 $1'],
  [/(^|[\s,(])연\s*(\d+)\s*(회|시간|일|건)/g, '$1년 $2$3'],
  [/\bKOSHA[\s-]*GUIDE\b/gi, '코샤 가이드'],
  [/\bKOSHA[\s-]*MS\b/gi, '코샤 엠에스'],
  [/\bKOSHA\b/gi, '코샤'],
  [/\bKRAS\b/gi, '크라스'],
  [/\bHAZOP\b/gi, '하좁'],
  [/\bLOPA\b/gi, '로파'],
  [/\bBLEVE\b/gi, '블레비'],
  [/\bUVCE\b/gi, '유브이씨이'],
  [/\bLFL\b/gi, '엘에프엘'],
  [/\bUFL\b/gi, '유에프엘'],
  [/\bMIE\b/gi, '엠아이이'],
  [/\bMOC\b/gi, '엠오씨'],
  [/\bPTW\b/gi, '피티더블유'],
  [/\bFTA\b/gi, '에프티에이'],
  [/\bETA\b/gi, '이티에이'],
  [/\bFMEA\b/gi, '에프엠이이에이'],
  [/\bRPN\b/gi, '알피엔'],
  [/\bSIL\b/gi, '에스아이엘'],
  [/\bISO\b/gi, '아이에스오'],
  [/\bERPG\b/gi, '이알피지'],
  [/\bAEGL\b/gi, '에이이지엘'],
  [/\bIDLH\b/gi, '아이디엘에이치'],
  [/\bOSHA\b/gi, '오샤'],
  [/\bLOTO\b/gi, '로토'],
  [/\bTBM\b/gi, '티비엠'],
  [/\bMSDS\b/gi, '엠에스디에스'],
  [/\bSDS\b/gi, '에스디에스'],
  [/\bPSM\b/gi, '피에스엠'],
  [/\bPPE\b/gi, '피피이'],
  [/\bJSA\b/gi, '제이에스에이'],
  [/(?<![A-Za-z])ppm(?![A-Za-z])/gi, '피피엠'],
  [/(?<![A-Za-z])dB(?![A-Za-z])/g, '데시벨'],
  [/%/g, ' 퍼센트']
];

/* 수사·관형사 + 단위 의존명사는 붙여 읽는다.
   화면 글자는 '네 개', '세 가지' 그대로 두고, 합성 입력에서만 '네개', '세가지'로 바꾼다.
   (TTS가 띄어쓰기를 보면 '네'와 '개'를 따로 또박또박 읽어 어색해진다.) */
const NUM_UNIT = [
  [/(한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|몇)\s+(개|가지|번|명|건|곳|군데|단계|줄|칸|장|시간|분|초|미터|퍼센트|배)/g, '$1$2']
];

/* 보조용언·의존명사 연음: '받을까 봐' → '받을까봐', '할 수' → '할수'처럼 붙여 읽는다. */
const AUX_JOIN = [
  [/([가-힣])ㄹ까\s*봐/g, '$1ㄹ까봐'],
  [/([가-힣])까\s*봐/g, '$1까봐'],
  [/\s+수\s+(있|없)/g, '수$1'],
  [/듯\s*(하|싶|보)/g, '듯$1']
];

/* 법령 표기: '법제1조'처럼 붙어 있으면 '법, 제1조'로, '산업안전보건법제1조'는 '법 제1조'로 띄어 읽는다. */
const LAW_ARTICLE = [
  [/([가-힣])법\s*제(\d+)조/g, '$1법 제$2조'],
  [/(^|[^가-힣])법\s*제(\d+)조/g, '$1법, 제$2조']
];

/* 경음화: 화면 표기는 그대로, 발음만 된소리로 바꾼다. */
const TENSE = [
  [/작업중지권/g, '작업중지꿘'],
  [/안전보건권/g, '안전보건꿘'],
  [/([가-힣])권(?=\s|$|[.,!?])/g, function (m, a) { return a + '권'; }]
];

/* 문장 호흡: 가운뎃점·줄표·따옴표·괄호부호는 읽지 않고 끊어 읽도록 바꾼다. */
const SYMBOLS = [
  [/[·・]/g, ', '],
  [/[—–]/g, ', '],
  [/[‘’“”「」『』]/g, ''],
  [/→/g, ' 에서 '],
  [/~(?=\s*\d)/g, ' 에서 '],
  [/㎠/g, '제곱센티미터'],
  [/㎥/g, '세제곱미터'],
  [/\//g, ' '],
  [/※/g, ' '],
  [/\u00a0/g, ' ']
];

function pronounce(s) {
  let t = String(s || '');
  for (const [re, to] of SYMBOLS) t = t.replace(re, to);
  for (const [re, to] of PRONOUNCE) t = t.replace(re, to);
  for (const [re, to] of NUM_UNIT) t = t.replace(re, to);
  for (const [re, to] of AUX_JOIN) t = t.replace(re, to);
  for (const [re, to] of LAW_ARTICLE) t = t.replace(re, to);
  for (const [re, to] of TENSE) t = t.replace(re, to);
  return t;
}

function normalize(s) {
  return String(s || '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 200자 제한 — 문장 중간에서 잘리면 어색하므로 가까운 구두점에서 자른다. */
function clampText(s) {
  if (s.length <= MAX_CHARS) return s;
  const cut = s.slice(0, MAX_CHARS);
  const at = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '), cut.lastIndexOf(', '));
  return (at > 140 ? cut.slice(0, at + 1) : cut).trim();
}

function xmlEscape(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/* ---------------- Microsoft Edge 낭독 WebSocket (의존성 없이 tls + crypto) ---------------- */

/** Windows FILETIME(5분 단위 내림) + 클라이언트 토큰의 SHA-256 대문자 — Sec-MS-GEC */
function secMsGec() {
  let ticks = Date.now() / 1000 + WIN_EPOCH;
  ticks -= ticks % 300;
  ticks *= 1e7;
  return crypto.createHash('sha256').update(Math.floor(ticks) + EDGE_TOKEN, 'ascii').digest('hex').toUpperCase();
}

const uuidHex = () => crypto.randomUUID().replace(/-/g, '');

function wsOpen(urlStr, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const sock = tls.connect({ host: u.hostname, port: 443, servername: u.hostname }, () => {
      const lines = [
        `GET ${u.pathname}${u.search} HTTP/1.1`,
        `Host: ${u.hostname}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}`,
        'Sec-WebSocket-Version: 13'
      ];
      for (const k of Object.keys(headers)) lines.push(k + ': ' + headers[k]);
      sock.write(lines.join('\r\n') + '\r\n\r\n');
    });
    let buf = Buffer.alloc(0);
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch (e) { }
      reject(err);
    };
    sock.setTimeout(timeoutMs, () => fail(new Error('handshake timeout')));
    sock.on('error', fail);
    sock.on('data', function onHandshake(d) {
      buf = Buffer.concat([buf, d]);
      const idx = buf.indexOf('\r\n\r\n');
      if (idx < 0) return;
      const head = buf.slice(0, idx).toString('latin1');
      const status = head.split('\r\n')[0] || '';
      if (settled) return;
      if (!/ 101\b/.test(status)) { fail(new Error('handshake ' + status.replace(/^HTTP\/1\.1\s*/, ''))); return; }
      settled = true;
      sock.removeListener('data', onHandshake);
      sock.setTimeout(0);
      resolve({ sock, leftover: buf.slice(idx + 4) });
    });
  });
}

/** 클라이언트 → 서버 프레임(마스킹 필수) */
function wsFrame(payload, opcode) {
  const mask = crypto.randomBytes(4);
  const len = payload.length;
  let header;
  if (len < 126) header = Buffer.from([0x80 | opcode, 0x80 | len]);
  else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x80 | opcode; header[1] = 0x80 | 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x80 | opcode; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(len), 2); }
  const body = Buffer.from(payload);
  for (let i = 0; i < len; i++) body[i] ^= mask[i % 4];
  return Buffer.concat([header, mask, body]);
}

/** 서버 프레임 파서 — 오디오(바이너리)·텍스트·핑·조각 프레임 처리 */
function wsReader(sock, initial, onFrame) {
  let buf = initial && initial.length ? Buffer.from(initial) : Buffer.alloc(0);
  let frag = [];
  const feed = () => {
    for (;;) {
      if (buf.length < 2) return;
      const b0 = buf[0], b1 = buf[1];
      const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      let mk = null;
      if (masked) { if (buf.length < off + 4) return; mk = buf.slice(off, off + 4); off += 4; }
      if (buf.length < off + len) return;
      const payload = Buffer.from(buf.slice(off, off + len));
      if (mk) for (let i = 0; i < len; i++) payload[i] ^= mk[i % 4];
      buf = buf.slice(off + len);
      if (op === 0x9) { try { sock.write(wsFrame(payload, 0xa)); } catch (e) { } continue; }
      if (op === 0xa) continue;
      if (op === 0x8) { onFrame(null); return; }
      if (op === 0x0) { frag.push(payload); if (fin) { onFrame(Buffer.concat(frag)); frag = []; } continue; }
      if (op === 0x1 || op === 0x2) {
        if (!fin) { frag = [payload]; continue; }
        onFrame(payload);
      }
    }
  };
  sock.on('data', (d) => { buf = Buffer.concat([buf, d]); feed(); });
  feed();
}

function looksLikeMp3(buf) {
  if (!buf || buf.length < 1200) return false;
  if (buf.slice(0, 3).toString('latin1') === 'ID3') return true;
  return buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
}

/** 한국어 뉴럴 음성 합성 — 성공하면 MP3 Buffer, 실패하면 throw */
function edgeNeural(text, voiceName, timeoutMs) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + (timeoutMs || EDGE_TIMEOUT);
    let sock = null;
    let done = false;
    const timer = setTimeout(() => finish(new Error('edge timeout')), timeoutMs || EDGE_TIMEOUT);
    function finish(err, buf) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (sock) { try { sock.destroy(); } catch (e) { } }
      if (err) reject(err); else resolve(buf);
    }
    const url = EDGE_WSS
      + '?Ocp-Apim-Subscription-Key=' + EDGE_TOKEN
      + '&ConnectionId=' + uuidHex()
      + '&Sec-MS-GEC=' + secMsGec()
      + '&Sec-MS-GEC-Version=' + EDGE_GEC_VERSION;

    wsOpen(url, {
      'Pragma': 'no-cache',
      'Cache-Control': 'no-cache',
      'Origin': 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
      'Accept-Encoding': 'gzip, deflate, br',
      'Accept-Language': 'ko-KR,ko;q=0.9',
      'User-Agent': UA
    }, Math.max(1500, deadline - Date.now())).then(({ sock: s, leftover }) => {
      sock = s;
      if (done) { try { s.destroy(); } catch (e) { } return; }
      const audio = [];
      wsReader(s, leftover, (payload) => {
        if (!payload) { finish(new Error('edge closed')); return; }
        // 오디오 프레임: [2바이트 헤더 길이][헤더 텍스트][MP3 바이트]
        if (payload.length >= 2 && payload[0] === 0 && /Path:\s*audio/i.test(payload.slice(2, 2 + payload.readUInt16BE(0)).toString('latin1'))) {
          const hlen = payload.readUInt16BE(0);
          audio.push(payload.slice(2 + hlen));
          return;
        }
        const head = payload.slice(0, 400).toString('latin1');
        if (/Path:\s*turn\.end/i.test(head)) {
          const mp3 = Buffer.concat(audio);
          if (looksLikeMp3(mp3)) finish(null, mp3);
          else finish(new Error('edge empty audio'));
        }
      });
      s.on('error', (e) => finish(new Error('edge socket ' + (e && e.message))));

      const rid = uuidHex();
      s.write(wsFrame(Buffer.from(
        'X-Timestamp:' + new Date().toISOString() + '\r\n'
        + 'Content-Type:application/json; charset=utf-8\r\n'
        + 'Path:speech.config\r\n\r\n'
        + JSON.stringify({ context: { synthesis: { audio: { metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' }, outputFormat: 'audio-24khz-48kbitrate-mono-mp3' } } } })
      ), 0x1));

      const ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='ko-KR'>"
        + "<voice name='" + voiceName + "'>"
        + "<prosody pitch='+0Hz' rate='+0%' volume='+0%'>" + xmlEscape(text) + '</prosody>'
        + '</voice></speak>';
      s.write(wsFrame(Buffer.from(
        'X-RequestId:' + rid + '\r\n'
        + 'Content-Type:application/ssml+xml\r\n'
        + 'X-Timestamp:' + new Date().toISOString() + '\r\n'
        + 'Path:ssml\r\n\r\n' + ssml
      ), 0x1));
    }).catch((e) => finish(e));
  });
}

/* ---------------- Google TTS 폴백 ---------------- */

function httpGet(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': UA,
        'Accept': 'audio/mpeg,audio/*;q=0.9,*/*;q=0.8',
        'Accept-Language': 'ko-KR,ko;q=0.9',
        'Referer': 'https://translate.google.com/'
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => resolve({ status: res.statusCode, type: String(res.headers['content-type'] || ''), buf: Buffer.concat(chunks) }));
    });
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

function googleMp3(r) {
  return r && r.status === 200 && /audio\/(mpeg|mp3)/i.test(r.type) && looksLikeMp3(r.buf) ? r.buf : null;
}

function googleEngines(text) {
  const q = encodeURIComponent(text);
  return [
    { name: 'google-tw-ob', url: 'https://translate.google.com/translate_tts?ie=UTF-8&tl=ko&client=tw-ob&q=' + q },
    { name: 'google-gtx', url: 'https://translate.googleapis.com/translate_tts?ie=UTF-8&tl=ko&client=gtx&q=' + q }
  ];
}

/* ---------------- 핸들러 ---------------- */

function sendMp3(res, buf, engine, extra) {
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Content-Length', String(buf.length));
  res.setHeader('Cache-Control', engine === 'edge-neural' ? CACHE_NEURAL : CACHE_FALLBACK);
  res.setHeader('X-TTS-Engine', engine);
  if (extra) for (const k of Object.keys(extra)) res.setHeader(k, extra[k]);
  res.status(200).send(buf);
}

async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'X-TTS-Engine, X-TTS-Voice');

  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  /* IP 기준 레이트리밋 — 강의 1교시(문장 15~25개)·여러 교시 연속 청취·되감기가
     막히지 않을 만큼 넉넉하다(분당 120 · 일 3,000). 스크립트 남용은 이 선에서 막힌다. */
  const gate = RL.guard(req, res, 'edu-tts');
  if (!gate.ok) return;
  if (req.method === 'POST' && !RL.guardBody(req, res, 'edu-tts')) return;

  let raw = '';
  let voiceKey = DEFAULT_VOICE;
  if (req.method === 'GET') {
    const u = new URL(req.url, 'http://localhost');
    raw = u.searchParams.get('text') || '';
    voiceKey = (u.searchParams.get('voice') || DEFAULT_VOICE).toLowerCase();
  } else {
    let body = req.body;
    if (body == null) {
      const chunks = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      body = Buffer.concat(chunks).toString('utf8');
    }
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (e) { body = { text: body }; }
    }
    raw = (body && (body.text || body.q)) || '';
    voiceKey = String((body && body.voice) || DEFAULT_VOICE).toLowerCase();
  }

  const voiceName = VOICE_MAP[voiceKey] || VOICE_MAP[DEFAULT_VOICE];
  const text = clampText(normalize(pronounce(raw)));
  if (!text) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(400).json({ error: 'text_required', max: MAX_CHARS });
    return;
  }

  let lastErr = null;

  // 1) Edge 낭독 뉴럴 음성 (자연스러운 한국어 강사 음성)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const mp3 = await edgeNeural(text, voiceName, attempt === 0 ? EDGE_TIMEOUT : EDGE_TIMEOUT + 1500);
      sendMp3(res, mp3, 'edge-neural', { 'X-TTS-Voice': voiceName });
      return;
    } catch (e) {
      lastErr = 'edge-neural:' + (e && e.message);
      if (attempt === 0) await new Promise((ok) => setTimeout(ok, 180));
    }
  }

  // 2) Google TTS 폴백
  for (const e of googleEngines(text)) {
    for (let i = 0; i < 2; i++) {
      try {
        const r = await httpGet(e.url, 7000);
        const mp3 = googleMp3(r);
        if (mp3) { sendMp3(res, mp3, 'google-tts', { 'X-TTS-Voice': 'google-ko' }); return; }
        lastErr = e.name + ':' + r.status + ':' + r.type;
      } catch (err) {
        lastErr = e.name + ':' + (err && err.message);
      }
      await new Promise((ok) => setTimeout(ok, 250));
    }
  }

  console.warn('[edu-tts] all engines failed', lastErr, 'text=' + text.slice(0, 40));
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Retry-After', '5');
  res.status(503).json({ error: 'tts_unavailable', detail: lastErr || null });
};

/* 발음 사전 단위 검증용(서버 동작에는 영향 없음) */
module.exports = handler;
module.exports.pronounce = pronounce;
module.exports.normalize = normalize;
