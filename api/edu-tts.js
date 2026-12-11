/**
 * HSE Hub — 안전교육 교안 음성(TTS) 스트리밍 API
 *
 *   GET  /api/edu-tts?text=<문장>          → audio/mpeg (MP3)
 *   POST /api/edu-tts   { "text": "..." }  → audio/mpeg (MP3)
 *
 * 왜 필요한가
 *  - 아이폰 Safari의 window.speechSynthesis는 화면이 꺼지거나 슬라이드가 바뀌면
 *    소리가 끊기거나 아예 무음이 되는 경우가 있다. 그래서 서버에서 MP3를 만들어
 *    <audio> 요소로 재생하는 경로를 기본 엔진으로 둔다(저장 용량 0, 스트리밍).
 *
 * 동작
 *  - 문장은 200자 이내로 나눠서 요청한다(프론트에서 120자 내외 청크로 분할).
 *  - 음성 생성은 무료 공개 TTS 엔드포인트를 순서대로 시도한다.
 *      1) translate.google.com/translate_tts (client=tw-ob, 한국어 여성 음성)
 *      2) translate.googleapis.com/translate_tts (client=gtx) — 1) 차단·오류 시
 *  - Microsoft Edge Read Aloud(뉴럴 음성)는 서명 토큰이 거부(HTTP 403)되어
 *    2026-12 기준 사용할 수 없다. 시도하지 않고 위 경로만 쓴다.
 *  - 두 경로가 모두 실패하면 503을 돌려주고, 프론트엔드는 speechSynthesis로 폴백한다.
 *
 * 캐시
 *  - 같은 문장은 CDN 캐시에서 즉시 응답한다(교육 해설 문장은 사용자 간에 반복됨).
 */
'use strict';

const https = require('https');

const MAX_CHARS = 200;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const CACHE_HEADER = 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800';

function normalize(s) {
  return String(s || '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 200자 제한 — 문장 중간에서 잘리면 어색하므로 가까운 구두점에서 자른다. */
function clampText(s) {
  if (s.length <= MAX_CHARS) return s;
  const cut = s.slice(0, MAX_CHARS);
  const at = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '), cut.lastIndexOf(', '));
  return (at > 120 ? cut.slice(0, at + 1) : cut).trim();
}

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
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({ status: res.statusCode, type: String(res.headers['content-type'] || ''), buf });
      });
    });
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

function looksLikeMp3(r) {
  if (!r || r.status !== 200 || !r.buf || r.buf.length < 2000) return false;
  if (!/audio\/(mpeg|mp3)/i.test(r.type)) return false;
  const b = r.buf;
  // ID3 태그 또는 MPEG 프레임 동기(0xFF 0xEx/0xFx)
  if (b.slice(0, 3).toString('ascii') === 'ID3') return true;
  return b[0] === 0xff && (b[1] & 0xe0) === 0xe0;
}

function engines(text) {
  const q = encodeURIComponent(text);
  return [
    { name: 'google-tw-ob', url: 'https://translate.google.com/translate_tts?ie=UTF-8&tl=ko&client=tw-ob&q=' + q, tries: 2 },
    { name: 'google-gtx', url: 'https://translate.googleapis.com/translate_tts?ie=UTF-8&tl=ko&client=gtx&q=' + q, tries: 2 }
  ];
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  let raw = '';
  if (req.method === 'GET') {
    const u = new URL(req.url, 'http://localhost');
    raw = u.searchParams.get('text') || '';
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
  }

  const text = clampText(normalize(raw));
  if (!text) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(400).json({ error: 'text_required', max: MAX_CHARS });
    return;
  }

  let lastErr = null;
  for (const e of engines(text)) {
    for (let i = 0; i < e.tries; i++) {
      try {
        const r = await httpGet(e.url, 9000);
        if (looksLikeMp3(r)) {
          res.setHeader('Content-Type', 'audio/mpeg');
          res.setHeader('Content-Length', String(r.buf.length));
          res.setHeader('Cache-Control', CACHE_HEADER);
          res.setHeader('X-TTS-Engine', e.name);
          res.status(200).send(r.buf);
          return;
        }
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
