/**
 * HSE Hub — 화학물질 규제정보 조회 API
 *   GET  /api/chem-search?q=벤젠,71-43-2,황산
 *   POST /api/chem-search   { "items": ["벤젠", {"name":"톨루엔","pct":30}, {"cas":"7664-93-9"}] }
 *
 * 1) data/chemData.json (65종 정밀 큐레이션 DB: 노출기준·사고대비 규정수량·특별관리물질 등)
 * 2) DB에 없으면 PubChem PUG REST 로 화학물질 식별정보(분자식·분자량·IUPAC명·CAS) 보강
 * 3) 국내 규제 항목은 "확인 필요"로 정직하게 구분 (추측으로 비대상 단정 금지)
 */

const CHEM = require('../data/chemData.json');

const PUBCHEM = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug';
const PUBCHEM_VIEW = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug_view';
const UA = 'Mozilla/5.0 (compatible; HSE-Hub/1.0; +https://hse-hub-mu.vercel.app)';
const CAS_RE = /^\d{2,7}-\d{2}-\d$/;
const cache = new Map(); // key -> {t, data}

/* ---------------- helpers ---------------- */
function norm(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[()\[\]{}]/g, '')
    .replace(/[·ㆍ・]/g, '')
    .replace(/－|–|—/g, '-')
    .trim();
}

function casOf(v) {
  if (!v) return null;
  const m = String(v).match(/\d{2,7}-\d{2}-\d/);
  return m ? m[0] : null;
}

/* 색인 */
const byCas = new Map();
const byName = new Map();
for (const s of CHEM.substances) {
  byCas.set(s.cas, s);
  const keys = [s.ko, s.en, s.cas, ...(s.aliases || [])];
  for (const k of keys) {
    const n = norm(k);
    if (n && !byName.has(n)) byName.set(n, s);
  }
}

function findLocal(q) {
  const raw = String(q || '').trim();
  if (!raw) return null;
  const cas = casOf(raw);
  if (cas) {
    /* CAS 번호가 들어 있으면 해당 CAS의 정확한 일치만 인정 — 이름·부분일치로 다른 물질을 매칭하지 않는다. */
    return byCas.has(cas) ? { compound: byCas.get(cas), how: 'CAS' } : null;
  }
  const n = norm(raw);
  if (byName.has(n)) return { compound: byName.get(n), how: '이름' };
  // 부분 일치 (한글 2자 이상 / 영문 4자 이상)
  if (n.length >= 2) {
    const hit = CHEM.substances.find((s) =>
      [s.ko, s.en, ...(s.aliases || [])].some((k) => {
        const kk = norm(k);
        if (!kk) return false;
        if (/[가-힣]/.test(n)) return kk.includes(n) || n.includes(kk) || kk.replace(/[()]/g, '') === n;
        return n.length >= 4 && (kk.includes(n) || n.includes(kk));
      })
    );
    if (hit) return { compound: hit, how: '부분일치' };
  }
  return null;
}

async function fetchJSON(url, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms || 7000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/* PubChem GHS Classification (PUG View) — 신호어·H코드 수집 */
async function pubchemGhs(cid) {
  if (!cid) return null;
  const key = 'ghs:' + cid;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 1000 * 60 * 60 * 24) return hit.data;
  const d = await fetchJSON(`${PUBCHEM_VIEW}/data/compound/${cid}/JSON?heading=GHS+Classification`, 7000);
  let out = null;
  if (d && d.Record) {
    const texts = [];
    const walk = (sec) => {
      (sec.Section || []).forEach(walk);
      (sec.Information || []).forEach((info) => {
        const v = (info && info.Value) || {};
        (v.StringWithMarkup || []).forEach((x) => { if (x && x.String) texts.push(String(x.String).trim()); });
        if (typeof v.String === 'string') texts.push(v.String.trim());
      });
    };
    walk(d.Record);
    const signal = texts.find((t) => /^(Danger|Warning)$/i.test(t)) || '';
    const h = [];
    const seen = new Set();
    texts.forEach((t) => {
      const clean = t.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
      const m = clean.match(/^(H\d{3}(?:\+H\d{3})*)\s*:?\s*(.*)$/);
      if (!m) return;
      if (seen.has(m[1])) return;
      seen.add(m[1]);
      h.push((m[1] + (m[2] ? ' ' + m[2] : '')).slice(0, 90));
    });
    if (signal || h.length) out = { signal, h: h.slice(0, 8), note: 'PubChem GHS Classification(ECHA C&L 집계)' };
  }
  if (out) cache.set(key, { t: Date.now(), data: out });
  return out;
}

/* PubChem 조회 — CAS 우선, 없으면 이름 */
async function pubchemLookup(query) {
  const cas = casOf(query);
  const key = 'pc:' + (cas || norm(query));
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 1000 * 60 * 60 * 24) return hit.data;

  const names = [];
  if (cas) names.push(cas);
  else names.push(String(query).trim());

  let data = null;
  for (const nm of names) {
    const base = `${PUBCHEM}/compound/name/${encodeURIComponent(nm)}`;
    const prop = await fetchJSON(`${base}/property/MolecularFormula,MolecularWeight,IUPACName,Title/JSON`, 7000);
    if (prop && prop.PropertyTable && prop.PropertyTable.Properties && prop.PropertyTable.Properties.length) {
      const p = prop.PropertyTable.Properties[0];
      const syn = await fetchJSON(`${base}/synonyms/JSON`, 6000);
      const syns = (syn && syn.InformationList && syn.InformationList.Information) ? (syn.InformationList.Information[0].Synonym || []) : [];
      const casList = syns.filter((x) => /^\d{2,7}-\d{2}-\d$/.test(x)).slice(0, 3);
      const abbr = syns.slice(0, 15).find((x) => /^[A-Z]{2,6}$/.test(x) && ['CAS', 'CID', 'EPA', 'DOT', 'UN', 'NIOSH', 'ECHA'].indexOf(x) === -1) || '';
      /* CAS로 조회했는데 그 CAS를 가진 레코드가 아니면 다른 물질을 답하지 않도록 버린다. */
      if (cas && casList.indexOf(cas) === -1) continue;
      const cid = p.CID;
      const ghs = await pubchemGhs(cid);
      data = {
        cid,
        cas: cas || casList[0] || null,
        casList,
        nameEn: p.Title || null,
        formula: p.MolecularFormula || null,
        molecularWeight: p.MolecularWeight || null,
        iupac: p.IUPACName || null,
        abbr: abbr || '',
        ghs: ghs || null,
        url: cid ? `https://pubchem.ncbi.nlm.nih.gov/compound/${cid}` : null,
      };
      break;
    }
  }
  if (data) cache.set(key, { t: Date.now(), data });
  return data;
}

function linksFor(q, cas) {
  const enc = encodeURIComponent(q);
  return [
    { label: 'NCIS 화학물질정보', url: 'https://ncis.nier.go.kr/' },
    { label: 'KOSHA MSDS 검색', url: 'https://msds.kosha.or.kr/MSDSInfo/' },
    { label: 'PubChem', url: cas ? `https://pubchem.ncbi.nlm.nih.gov/#query=${encodeURIComponent(cas)}` : `https://pubchem.ncbi.nlm.nih.gov/#query=${enc}` },
    { label: '화학물질관리법', url: 'https://www.law.go.kr/법령/화학물질관리법' },
    { label: '산업안전보건기준에 관한 규칙', url: 'https://www.law.go.kr/법령/산업안전보건기준에관한규칙' },
  ];
}

async function resolveOne(item) {
  const input = typeof item === 'string' ? item : (item && (item.cas || item.name || item.query)) || '';
  const pct = typeof item === 'object' && item ? item.pct : undefined;
  const fromFile = typeof item === 'object' && item ? item.file : undefined;
  const q = String(input || '').trim();

  if (!q) return { input: q, status: 'empty', message: '빈 입력' };

  const local = findLocal(q);
  if (local) {
    const c = JSON.parse(JSON.stringify(local.compound));
    if (pct != null && pct !== '') c.msdsPct = String(pct);
    return {
      input: q, status: 'db', how: local.how, compound: c,
      notes: local.how === '부분일치' ? ['입력어와 정확히 일치하는 물질이 없어 유사 이름으로 매칭했습니다. CAS 번호로 다시 확인하세요.'] : [],
      file: fromFile,
    };
  }

  const pc = await pubchemLookup(q);
  if (pc) {
    return {
      input: q, status: 'pubchem', pubchem: pc,
      notes: [
        '국내 큐레이션 DB에 없는 물질입니다. PubChem에서 확인된 식별정보만 표시합니다.',
        '화관법·산안법·위험물안전관리법 해당 여부는 확인되지 않았습니다 — NCIS·KOSHA 원문에서 직접 확인하세요.',
      ],
      links: linksFor(q, pc.cas),
      file: fromFile,
    };
  }

  return {
    input: q, status: 'unknown',
    notes: ['DB·PubChem에서 확인되지 않았습니다. PubChem은 영문명·CAS만 인식하므로 영문명이나 CAS 번호로 다시 조회해 보세요.'],
    links: linksFor(q, casOf(q)),
    file: fromFile,
  };
}

function splitQuery(s) {
  return String(s || '')
    .split(/[,;\n\r]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();

  try {
    let items = [];
    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (e) { body = null; }
      }
      if (body && Array.isArray(body.items)) items = body.items;
      else if (body && typeof body.q === 'string') items = splitQuery(body.q);
      else if (typeof body === 'string') items = splitQuery(body);
    } else {
      items = splitQuery(req.query.q || req.query.query || '');
    }

    // 중복 제거 (입력 순서 유지)
    const seen = new Set();
    items = items.filter((it) => {
      const k = typeof it === 'string' ? norm(it) : norm((it && (it.cas || it.name)) || '');
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });

    if (!items.length) {
      return res.status(400).json({ ok: false, error: '조회할 물질명 또는 CAS 번호를 입력하세요.', meta: CHEM.meta });
    }
    if (items.length > 60) items = items.slice(0, 60);

    const results = [];
    const seenKey = new Map();
    for (const it of items) {
      const r = await resolveOne(it);
      const key = (r.compound && r.compound.cas) || (r.pubchem && r.pubchem.cas) || norm(r.input);
      if (seenKey.has(key)) {
        const first = seenKey.get(key);
        (first.duplicates = first.duplicates || []).push(r.input);
        continue;
      }
      r.duplicates = [];
      seenKey.set(key, r);
      results.push(r);
    }

    const counts = {
      total: results.length,
      db: results.filter((r) => r.status === 'db').length,
      pubchem: results.filter((r) => r.status === 'pubchem').length,
      unknown: results.filter((r) => r.status === 'unknown').length,
    };

    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=1800');
    return res.status(200).json({
      ok: true,
      generatedAt: new Date().toISOString(),
      counts,
      results,
      meta: CHEM.meta,
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: (e && e.message) || '조회 중 오류가 발생했습니다.' });
  }
};

module.exports.config = { maxDuration: 30 };
