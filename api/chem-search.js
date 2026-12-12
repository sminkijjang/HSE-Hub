/**
 * HSE Hub — 화학물질 규제정보 조회 API
 *   GET  /api/chem-search?q=벤젠,71-43-2,황산          (&live=1 → KReACH 실시간 재조회)
 *   POST /api/chem-search   { "items": ["벤젠", {"name":"톨루엔","pct":30}, {"cas":"7664-93-9"}] }
 *
 * 1) data/chemData.json (65종 정밀 큐레이션 DB — 인체등유해성물질 고유번호·함량기준은
 *    화학물질정보처리시스템(KReACH) 조회값으로 확정)
 * 2) DB에 없으면 화학물질정보처리시스템(KReACH, kreach.mcee.go.kr) 통합검색을 실시간 호출해
 *    인체등유해성물질(구 유독물질)·사고대비물질·제한/금지/허가물질 지정 여부와
 *    고유번호·혼합물 함량기준(%)을 가져온다.
 * 3) 그래도 없으면 PubChem PUG REST 로 식별정보(분자식·분자량·IUPAC·CAS)만 보강한다.
 * 4) 확인되지 않은 국내 규제는 "확인 필요"로 정직하게 구분한다(추측으로 비대상 단정 금지).
 */

const CHEM = require('../data/chemData.json');
const RL = require('./_ratelimit');

const PUBCHEM = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug';
const PUBCHEM_VIEW = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug_view';
const KREACH = 'https://kreach.mcee.go.kr/repwrt/mttr/kr';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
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

function stripTags(s) {
  return String(s == null ? '' : s)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/* 색인 — 화학식(NaOH·H2SO4·NO2/N2O4 …)도 수색 키로 포함한다. */
function formulaParts(f) {
  return String(f || '').split('/').map((x) => x.trim()).filter(Boolean);
}
const byCas = new Map();
const byName = new Map();
for (const s of CHEM.substances) {
  byCas.set(s.cas, s);
  const keys = [s.ko, s.en, s.cas, ...formulaParts(s.formula), ...(s.aliases || [])];
  for (const k of keys) {
    const n = norm(k);
    if (n && !byName.has(n)) byName.set(n, s);
  }
}

/* 이름 비교용 단어 분해 — 'sodium perchlorate' → [sodium, perchlorate]
   (부분일치는 글자 겹침이 아니라 단어 단위로 본다) */
function words(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[()\[\]{}·ㆍ・,;]/g, ' ')
    .replace(/－|–|—/g, ' ')
    .split(/[^a-z0-9-]+/)
    .map((w) => w.replace(/^-+|-+$/g, ''))
    .filter(Boolean);
}

function hasWordSeq(hay, needle) {
  if (!Array.isArray(hay) || !Array.isArray(needle)) return false;
  if (!needle.length || needle.length > hay.length) return false;
  for (let i = 0; i + needle.length <= hay.length; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

/* 부분일치 판정
   ★ 짧은 영문 약어·코드(PERC·PCE·AN·TEA·PO)는 입력의 한 단어와 정확히 같을 때만 인정한다.
     글자 겹침만 보면 'sodium perchlorate'의 perc, 'methyl isocyanate'의 an 처럼
     전혀 다른 물질의 규제값(함량기준·지정수량·노출기준)이 표시된다. */
function partialKeyHit(rawInput, nInput, rawKey, nKey) {
  if (!nKey) return false;
  if (/[가-힣]/.test(nInput)) {
    /* 한글은 입력어 안에 수록명이 들어 있으면 인정 — 2글자 이름(염소)이 '과염소산나트륨'에 걸리지 않도록 3자 이상만 */
    if (nKey.includes(nInput) || (nInput.includes(nKey) && nKey.length >= 3)) return true;
    /* '벤젠 30%'처럼 수량·농도가 붙은 입력은 한글 단어가 수록명과 같을 때만 */
    const chunks = String(rawInput || '').toLowerCase().match(/[가-힣]+/g) || [];
    return chunks.some((c) => c === nKey);
  }
  const inWords = words(rawInput);
  const keyWords = words(rawKey);
  if (!inWords.length || !keyWords.length) return false;
  /* 한 단어 키(영문명·약어·화학식)는 단어 경계 일치만 — 'perc' ⊂ 'perchlorate' 같은 글자 겹침은 인정하지 않는다 */
  if (keyWords.length === 1) return keyWords[0].length >= 2 && inWords.indexOf(keyWords[0]) > -1;
  /* 여러 단어 키: 입력 문장 안에 이름이 통째로 들어 있으면 인정('hydrogen peroxide 30%') */
  if (hasWordSeq(inWords, keyWords)) return true;
  /* 입력이 이름의 일부일 때 — 두 단어 이상일 때만(‘oxide’ 한 단어로 엉뚱한 물질을 끌어오지 않게) */
  return inWords.length >= 2 && hasWordSeq(keyWords, inWords);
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
  // 부분 일치 (한글 2자 이상 / 영문은 단어 경계 기준)
  if (n.length >= 2) {
    const hit = CHEM.substances.find((s) =>
      [s.ko, s.en, ...formulaParts(s.formula), ...(s.aliases || [])].some((k) => partialKeyHit(raw, n, k, norm(k)))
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

async function fetchText(url, opts, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms || 8000);
  try {
    const r = await fetch(url, Object.assign({ signal: ctl.signal, headers: { 'User-Agent': UA } }, opts || {}));
    if (!r.ok) return null;
    return await r.text();
  } catch (e) {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/* ---------------- KReACH (화학물질정보처리시스템) ---------------- */
/* 통합검색 목록 HTML → 행 파싱. CAS 검색은 부분일치(67-63-0 → 467-63-0)라 정확 일치만 채택한다. */
function parseKreachRows(html) {
  const out = { total: null, rows: [] };
  if (!html) return out;
  const tm = html.match(/class="total">([\d,]+)</);
  if (tm) out.total = tm[1];
  const trs = html.match(/<tr>[\s\S]*?<\/tr>/g) || [];
  for (const tr of trs) {
    const idm = tr.match(/fn_pop_contentInfo\('(\d+)'\)/);
    const tds = (tr.match(/<td[^>]*>[\s\S]*?<\/td>/g) || []).map(stripTags);
    if (tds.length < 9) continue;
    const cas = tds[0];
    if (!CAS_RE.test(cas)) continue;
    out.rows.push({
      mttrId: idm ? idm[1] : null,
      cas,
      en: (tds[1] || '').split('[이명')[0].trim(),
      ko: (tds[2] || '').split('[이명')[0].trim(),
      ke: tds[3] || null,
      identRaw: tds.slice(4, -2).join(' '),
      registered: tds[tds.length - 2] || null,
    });
  }
  return out;
}

/* '정보보기' 팝업 HTML → 규제대상 함량정보 행 */
function parseKreachPopup(html) {
  const regs = [];
  if (!html) return regs;
  const trs = html.match(/<tr>[\s\S]*?<\/tr>/g) || [];
  for (const tr of trs) {
    const tds = (tr.match(/<td[^>]*>[\s\S]*?<\/td>/g) || []).map(stripTags);
    if (tds.length >= 3 && tds[0]) regs.push({ kind: tds[0], no: tds[1], limit: tds[2], note: tds[3] || '' });
  }
  return regs;
}

function pctOf(text) {
  const nums = String(text || '').match(/(\d+(?:\.\d+)?)\s*%/g);
  if (!nums) return null;
  const vals = nums.map((x) => parseFloat(x));
  return Math.max.apply(null, vals);
}

function kreachSummary(cas, row, regs) {
  const toxic = regs.find((r) => r.kind === '인체등유해성물질') || null;
  const accident = regs.find((r) => r.kind === '사고대비물질') || null;
  const restricted = regs.filter((r) => ['제한물질', '금지물질', '허가물질'].indexOf(r.kind) > -1);
  return {
    source: 'KReACH 화학물질정보처리시스템 실시간 조회',
    url: `${KREACH}/mttrList.do?searchCasnoKeyword=${encodeURIComponent(cas || '')}`,
    cas: cas || (row && row.cas) || null,
    ko: (row && row.ko) || null,
    en: (row && row.en) || null,
    ke: (row && row.ke) || null,
    registered: (row && row.registered) || null,
    regs,
    toxic: !!toxic,
    regNo: toxic ? toxic.no : null,
    limit: toxic ? toxic.limit : null,
    limitPct: toxic ? pctOf(toxic.limit) : null,
    accident: accident
      ? { designated: true, no: accident.no, limitText: accident.limit, pct: pctOf(accident.limit) }
      : { designated: false },
    restricted: restricted.map((r) => ({ kind: r.kind, no: r.no, limit: r.limit, note: r.note })),
  };
}

async function kreachLookup(query) {
  const q = String(query || '').trim();
  const cas = casOf(q);
  const key = 'kreach:' + (cas || norm(q));
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 1000 * 60 * 60 * 12) return hit.data;

  /* 목록 조회: CAS → 국문명 → 영문명 순. CAS 검색은 부분일치이므로 정확 일치 행만 인정.
     이름 검색은 KReACH가 유사어를 섞어 주므로 이름이 정확히 같은 행이 있으면 그 행을 쓰고,
     없으면 첫 행을 쓰되 nameExact=false로 표시해 답변에서 '유사 항목'임을 알린다. */
  const tries = cas
    ? [['searchCasnoKeyword', cas]]
    : [['searchKrKeyword', q], ['searchEnKeyword', q]];
  const nqName = norm(q);
  let row = null;
  let nameExact = !!cas;
  for (const [param, val] of tries) {
    const html = await fetchText(`${KREACH}/mttrList.do?${param}=${encodeURIComponent(val)}`, null, 8000);
    const parsed = parseKreachRows(html);
    if (!parsed.rows.length) continue;
    if (cas) {
      const exact = parsed.rows.filter((r) => r.cas === cas);
      if (exact.length) { row = exact[0]; break; }
      continue;
    }
    const same = parsed.rows.find((r) => norm(r.ko) === nqName || norm(r.en) === nqName);
    if (same) { row = same; nameExact = true; break; }
    if (!row) { row = parsed.rows[0]; nameExact = false; }
  }
  if (!row) {
    const miss = { found: false, cas: cas || null, url: `${KREACH}/mttrList.do?searchCasnoKeyword=${encodeURIComponent(cas || q)}` };
    cache.set(key, { t: Date.now(), data: miss });
    return miss;
  }

  let regs = [];
  if (row.mttrId) {
    const pop = await fetchText(`${KREACH}/popup/searchContentInfoPopup.do`, {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `${KREACH}/mttrList.do`,
      },
      body: 'MTTR_ID=' + encodeURIComponent(row.mttrId),
    }, 8000);
    regs = parseKreachPopup(pop);
  }
  const data = Object.assign({ found: true, mttrId: row.mttrId, nameExact: nameExact }, kreachSummary(row.cas, row, regs));
  cache.set(key, { t: Date.now(), data });
  return data;
}

function kreachToLinks(kr, q, cas) {
  const list = [
    { label: 'KReACH 화학물질정보처리시스템', url: (kr && kr.url) || `${KREACH}/mttrList.do?searchCasnoKeyword=${encodeURIComponent(cas || q)}` },
    { label: 'KOSHA MSDS 검색', url: 'https://msds.kosha.or.kr/MSDSInfo/' },
    { label: 'PubChem', url: cas ? `https://pubchem.ncbi.nlm.nih.gov/#query=${encodeURIComponent(cas)}` : `https://pubchem.ncbi.nlm.nih.gov/#query=${encodeURIComponent(q)}` },
    { label: '화학물질관리법', url: 'https://www.law.go.kr/법령/화학물질관리법' },
    { label: '산업안전보건기준에 관한 규칙', url: 'https://www.law.go.kr/법령/산업안전보건기준에관한규칙' },
  ];
  return list;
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

async function resolveOne(item, wantLive) {
  const input = typeof item === 'string' ? item : (item && (item.cas || item.name || item.query)) || '';
  const pct = typeof item === 'object' && item ? item.pct : undefined;
  const fromFile = typeof item === 'object' && item ? item.file : undefined;
  /* MSDS 파일별 구분용 — 원본 파일명(sourceFile)과 제품명을 결과에 함께 돌려준다 */
  const fromProduct = typeof item === 'object' && item ? item.product : undefined;
  const q = String(input || '').trim();

  if (!q) return { input: q, status: 'empty', message: '빈 입력' };

  const local = findLocal(q);
  if (local) {
    const c = JSON.parse(JSON.stringify(local.compound));
    if (pct != null && pct !== '') c.msdsPct = String(pct);
    let live = null;
    /* DB 값이 비어 있거나 live=1이면 KReACH 실시간 보완 */
    if (wantLive || !c.kreach) live = await kreachLookup(c.cas);
    const linked = Object.assign({}, c, {
      kreach: c.kreach || null,
      kreachLive: live && live.found ? live : null,
    });
    return {
      input: q, status: 'db', how: local.how, compound: linked,
      notes: local.how === '부분일치' ? ['입력어와 정확히 일치하는 물질이 없어 유사 이름으로 매칭했습니다. CAS 번호로 다시 확인하세요.'] : [],
      kreach: live && live.found ? live : (c.kreach || null),
      file: fromFile, product: fromProduct,
    };
  }

  /* DB에 없는 물질 → KReACH 실시간 조회(국내 규제·함량기준) 후 PubChem으로 식별정보 보완 */
  const kr = await kreachLookup(q);
  const pc = await pubchemLookup(kr && kr.cas ? kr.cas : q);

  if (kr && kr.found) {
    const notes = ['내부 65종 DB에 없는 물질입니다. 화학물질정보처리시스템(KReACH) 실시간 조회 결과입니다.'];
    if (kr.nameExact === false) notes.push('KReACH에 이름이 정확히 일치하는 항목이 없어 가장 유사한 항목을 표시합니다. CAS 번호로 다시 확인하세요.');
    if (!kr.toxic && !kr.accident.designated && !(kr.restricted || []).length) {
      notes.push('KReACH 고시정보에 인체등유해성물질·사고대비물질·제한/금지/허가물질 지정이 없습니다(비대상).');
    }
    if (kr.registered) notes.push(`KReACH 등록대상: ${kr.registered}`);
    return {
      input: q, status: 'kreach', kreach: kr, pubchem: pc,
      links: kreachToLinks(kr, q, kr.cas),
      notes,
      file: fromFile, product: fromProduct,
      pct: pct == null || pct === '' ? undefined : pct,
    };
  }

  if (pc) {
    return {
      input: q, status: 'pubchem', pubchem: pc,
      notes: [
        'KReACH 통합검색·내부 큐레이션 DB에 없는 물질입니다. PubChem에서 확인된 식별정보만 표시합니다.',
        '화관법·산안법·위험물안전관리법 해당 여부는 확인되지 않았습니다 — KReACH·KOSHA 원문에서 직접 확인하세요.',
      ],
      links: kreachToLinks(null, q, pc.cas),
      file: fromFile, product: fromProduct,
      pct: pct == null || pct === '' ? undefined : pct,
    };
  }

  return {
    input: q, status: 'unknown',
    notes: ['KReACH·DB·PubChem에서 확인되지 않았습니다. CAS 번호나 국문/영문 물질명으로 다시 조회해 보세요.'],
    links: kreachToLinks(null, q, casOf(q)),
    file: fromFile, product: fromProduct,
    pct: pct == null || pct === '' ? undefined : pct,
  };
}

/* 입력 분리 — 쉼표·세미콜론·줄바꿈으로 나누고, 한 항목에 여러 성분이 붙어 있으면
   ("톨루엔 60% 에틸벤젠 40%") 성분별 { name, pct } 으로 나눈다.
   예전에는 이 문자열을 통째로 첫 성분에만 매칭해 두 번째 성분이 조용히 빠졌다. */
function cleanItemName(s) {
  return String(s || '')
    .replace(/^[\s:：,;/·+&()[\]{}]+/, '')
    .replace(/[\s:：,;/·+&()[\]{}]+$/, '')
    .replace(/\s*(?:wt|vol)\s*%?$/i, '')
    .replace(/(?:함유량|함량|농도|순도)$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parsePctSegment(seg) {
  const s = String(seg || '');
  const out = [];
  const re = /(\d+(?:\.\d+)?)\s*%/g;
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    const name = cleanItemName(s.slice(last, m.index));
    last = m.index + m[0].length;
    const pct = Number(m[1]);
    if (name) out.push({ name, pct });
    else if (out.length && !isNaN(pct)) out[out.length - 1].pct = pct;
  }
  const tail = cleanItemName(s.slice(last));
  if (tail) out.push({ name: tail });
  if (!out.length) {
    const only = cleanItemName(s);
    return only ? [only] : [];
  }
  return out;
}

function splitQuery(s) {
  const raw = String(s || '');
  const segs = [];
  let cur = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === ',') {
      /* '1,2-디클로로에탄'처럼 숫자 사이의 쉼표는 이름의 일부 */
      if (/\d/.test(raw[i - 1] || '') && /\d/.test(raw[i + 1] || '')) { cur += ch; continue; }
      segs.push(cur); cur = ''; continue;
    }
    if (ch === ';' || ch === '\n' || ch === '\r' || ch === '·') { segs.push(cur); cur = ''; continue; }
    cur += ch;
  }
  segs.push(cur);
  const out = [];
  segs.map((x) => x.trim()).filter(Boolean).forEach((seg) => {
    parsePctSegment(seg).forEach((it) => out.push(it));
  });
  return out;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();

  /* IP 기준 레이트리밋 + 전역 일일 상한 */
  const gate = RL.guard(req, res, 'chem-search');
  if (!gate.ok) return;
  if (req.method === 'POST' && !RL.guardBody(req, res, 'chem-search')) return;

  try {
    let items = [];
    let wantLive = false;
    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (e) { body = null; }
      }
      if (body && Array.isArray(body.items)) items = body.items;
      else if (body && typeof body.q === 'string') items = splitQuery(body.q);
      else if (typeof body === 'string') items = splitQuery(body);
      if (body && (body.live === 1 || body.live === true)) wantLive = true;
    } else {
      items = splitQuery(req.query.q || req.query.query || '');
      if (String(req.query.live || '') === '1') wantLive = true;
    }

    // 중복 제거 (입력 순서 유지) — MSDS 파일별 조회에서는 파일이 다르면 따로 남긴다
    const seen = new Set();
    items = items.filter((it) => {
      const base = typeof it === 'string' ? norm(it) : norm((it && (it.cas || it.name)) || '');
      const k = base + (typeof it === 'object' && it && it.file ? '|f:' + it.file : '');
      if (!base || seen.has(k)) return false;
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
      const r = await resolveOne(it, wantLive);
      /* 같은 물질이라도 MSDS 파일이 다르면 각각 표시한다 */
      const key = ((r.compound && r.compound.cas) || (r.kreach && r.kreach.cas) || (r.pubchem && r.pubchem.cas) || norm(r.input))
        + (r.file ? '|f:' + r.file : '');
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
      kreach: results.filter((r) => r.status === 'kreach').length,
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
