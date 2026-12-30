/* ============================================================
   HSE-Hub — HSE 법규등록부 및 법규준수평가 (Legal Register & Compliance Evaluation)
   ------------------------------------------------------------
   · index.html #panel-checklist 하위 탭 1 「법규등록부·준수평가」.
     (하위 탭 2 는 기존 PSM·화관법 점검 40항목 — 그대로 보존)
   · 연도 · 반기(상반기 H1 / 하반기 H2) 단위로 법규등록부와 준수평가를 관리한다.
     법적 근거: 중대재해처벌법 시행령 제5조 제2항 제1호·제2호(법 제4조 제1항 제4호)
       — 안전·보건 관계 법령에 따른 의무를 반기 1회 이상 점검, 미이행 시 개선조치.
     ISO 45001 · ISO 14001 법규준수평가 대응.
   · 권한
     - 비회원(일반): 예시(읽기 전용 체험 뷰)만 표시. 편집·저장·내보내기 잠금.
     - 정회원(로그인): 편집·연도/반기별 저장(Supabase hse_legal_registers · RLS 본인 행만)
       · Excel(.xlsx)/CSV/PDF(인쇄)/JSON. 계정 DB 표가 없으면 이 기기의 계정 전용
       보관함(localStorage)에 저장하고 안내한다.
   · 법령 후보·의무 내용은 data/lawsData.json 만 사용한다(없는 법령 지어내기 없음).
   · 브라우저에서는 window.HLR, Node 에서는 module.exports. (순수 함수는 단위 테스트용)
   ============================================================ */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HLR = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------ 상수 ------------------------------ */
  var SB_TABLE = 'hse_legal_registers';
  var SCHEMA = 'hse-legal-register-v1';
  var LS_LOCAL_PREFIX = 'hsehub.legalreg.local.';
  /* 법적 근거 — 국가법령정보센터 현행 조문(중대재해처벌법 시행령, 시행 2025.10.1.) 확인
     · 제5조 제2항 제1호: 안전·보건 관계 법령에 따른 의무를 이행했는지를 반기 1회 이상 점검
     · 제5조 제2항 제2호: 이행되지 않은 사실이 확인되면 인력 배치·예산 추가 편성 등 필요한 조치
     (시행령 제4조 제8호는 중대산업재해 대응 매뉴얼의 반기 1회 점검 조항으로 별개) */
  var LEGAL_BASIS_SHORT = '중대재해처벌법 시행령 제5조 제2항 제1호·제2호(법 제4조 제1항 제4호)';
  var LEGAL_BASIS = '중대재해처벌법 시행령 제5조 제2항 제1호·제2호(법 제4조 제1항 제4호) — 안전·보건 관계 법령에 따른 의무를 이행했는지 반기 1회 이상 점검하고, 이행되지 않은 사실이 확인되면 인력 배치·예산 추가 편성 등 필요한 조치를 해야 합니다.';
  var ISO_LINE = 'ISO 45001 · ISO 14001 법규준수평가 대응';
  /* 준수율 분모 — 평가 완료(준수+일부미흡+미준수)만. 비해당·미평가(미확인)는 분모에서 빠지므로
     화면·Excel·PDF 어디에서나 분모와 평가 범위(평가 완료/해당)를 함께 밝히고 법적 인증이 아님을 적는다. */
  var RATE_DENOM_NOTE = '준수율 = 준수 ÷ 평가 완료(준수+일부미흡+미준수) × 100. 비해당·미평가(미확인) 항목은 분모에서 제외한 잠정치이며 법적 인증이 아닙니다.';

  var STATUS_LABEL = { compliant: '준수', partial: '일부미흡', noncompliant: '미준수', unassessed: '미평가' };
  var STATUS_ORDER = ['compliant', 'partial', 'noncompliant', 'unassessed'];
  var APP_LABEL = { applicable: '해당', na: '비해당' };

  var EMP_OPTIONS = [
    { val: '', label: '선택 안 함' },
    { val: '1-4', label: '1~4명' },
    { val: '5-49', label: '5~49명' },
    { val: '50-299', label: '50~299명' },
    { val: '300+', label: '300명 이상' }
  ];
  var PROFILE_TOGGLES = [
    { key: 'psm', label: 'PSM 대상 공정·설비' },
    { key: 'chemicals', label: '유해화학물질 취급' },
    { key: 'hazmat', label: '위험물 지정수량 이상' },
    { key: 'envAir', label: '대기오염물질 배출시설' },
    { key: 'envWater', label: '폐수배출시설' },
    { key: 'waste', label: '사업장폐기물 배출' },
    { key: 'hpgas', label: '고압가스 취급' },
    { key: 'gasCityLpg', label: '도시가스·LPG 사용' },
    { key: 'electric', label: '자가용 전기설비' },
    { key: 'boiler', label: '보일러·압력용기' },
    { key: 'construction', label: '건설공사·건설기계' },
    { key: 'lab', label: '연구실 운영' },
    { key: 'ghg', label: '온실가스 다배출' },
    { key: 'soil', label: '지중 저장시설' },
    { key: 'fire', label: '소방시설 설치 대상' }
  ];
  var PROFILE_KEYS = PROFILE_TOGGLES.map(function (t) { return t.key; });

  /* ------------------------------ 기본 도우미 ------------------------------ */
  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function toInt(v, d) { var n = parseInt(v, 10); return isFinite(n) ? n : d; }
  function trim(v) { return String(v === null || v === undefined ? '' : v).replace(/^\s+|\s+$/g, ''); }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function todayStr(d) { var x = d || new Date(); return x.getFullYear() + '-' + pad2(x.getMonth() + 1) + '-' + pad2(x.getDate()); }
  function nowText(d) {
    var x = d || new Date();
    return x.getFullYear() + '-' + pad2(x.getMonth() + 1) + '-' + pad2(x.getDate()) + ' ' + pad2(x.getHours()) + ':' + pad2(x.getMinutes());
  }
  function stamp(d) { var x = d || new Date(); return '' + x.getFullYear() + pad2(x.getMonth() + 1) + pad2(x.getDate()); }
  function normYear(y) { var n = toInt(y, new Date().getFullYear()); if (n < 2000) n = 2000; if (n > 2100) n = 2100; return n; }
  function normalizeHalf(h) { return h === 'H1' ? 'H1' : 'H2'; }
  function periodKey(y, h) { return normYear(y) + ':' + normalizeHalf(h); }
  function periodLabel(y, h) { return normYear(y) + '년 ' + (normalizeHalf(h) === 'H1' ? '상반기(H1)' : '하반기(H2)'); }
  function halfLabel(h) { return normalizeHalf(h) === 'H1' ? '상반기(H1)' : '하반기(H2)'; }
  function prevPeriodKey(y, h) {
    y = normYear(y); h = normalizeHalf(h);
    if (h === 'H2') return periodKey(y, 'H1');
    return periodKey(y - 1, 'H2');
  }

  /* ------------------------------ 법령 데이터 → 카탈로그 ------------------------------ */
  function buildCatalog(lawsData) {
    var laws = (lawsData && Array.isArray(lawsData.laws)) ? lawsData.laws : [];
    return laws.filter(function (L) { return L && L.id && L.name; }).map(function (L) {
      var url = '';
      (L.articles || []).some(function (a) { if (a && a.url) { url = String(a.url); return true; } return false; });
      var cps = (L.checkpoints || []).filter(function (c) { return typeof c === 'string' && trim(c); });
      var arts = (L.articles || []).map(function (a, i) {
        return {
          idx: i, no: String(a && a.no || ''), title: String(a && a.title || ''),
          point: String(a && a.point || ''), target: String(a && a.target || ''),
          period: String(a && a.period || ''), url: String((a && a.url) || url || '')
        };
      });
      return {
        id: String(L.id), name: String(L.name), short: String(L.short || L.name),
        kind: String(L.kind || ''), authority: String(L.authority || ''), eff: String(L.eff || ''),
        summary: String(L.summary || ''), url: url, checkpoints: cps, articles: arts,
        keywords: Array.isArray(L.keywords) ? L.keywords : []
      };
    });
  }
  function indexById(list) { var m = {}; (list || []).forEach(function (x) { if (x && x.id) m[x.id] = x; }); return m; }

  /* ------------------------------ 사업장 프로파일 → 추천 법령 ------------------------------ */
  /* lawsData.laws 에 실제로 있는 lawId 만 사용한다(없는 법령은 만들어 내지 않는다). */
  function recommendLaws(profile, lawsData) {
    var cat = buildCatalog(lawsData);
    var byId = indexById(cat);
    var p = profile || {};
    var reasons = {};
    function add(id, why) {
      if (!byId[id]) return;                       /* 데이터에 없는 법령은 추천하지 않는다 */
      if (!reasons[id]) reasons[id] = [];
      if (reasons[id].indexOf(why) === -1) reasons[id].push(why);
    }
    var emp = String(p.employees || '');

    /* 공통 기본 */
    add('osh', '모든 사업장 기본 법령(산업안전보건)');
    add('osh_std', '모든 사업장 기본 법령(안전·보건 작업 기준)');
    add('osh_r', '위험성평가·안전보건교육 — 모든 사업주');

    if (emp === '5-49' || emp === '50-299' || emp === '300+') {
      add('sapa', '상시근로자 5명 이상 — 중대재해처벌법 검토 대상');
      add('sapa_d', '상시근로자 5명 이상 — 안전보건관리체계·반기 점검');
    }
    if (emp === '50-299' || emp === '300+') {
      add('osh_d', '상시근로자 50명 이상 — 안전보건관리조직·관리감독자 기준');
    }
    if (p.psm) {
      add('osh', 'PSM 대상 공정 — 공정안전보고서(제44조)');
      add('osh_d', 'PSM 대상 — 시행령 제43조 대상 사업장 판단');
      add('osh_r', 'PSM — 공정안전보고서 제출 시기(착공 30일 전)');
      add('osh_std', 'PSM 설비 — 안전밸브·폭발위험장소 기준');
    }
    if (p.chemicals) {
      add('cca', '유해화학물질 취급 — 취급시설·화학사고예방관리계획서');
      add('kreach', '화학물질 제조·수입 — 등록·유해성심사');
      add('osh_std', '화학물질 취급 작업 — 국소배기·밀폐공간 기준');
    }
    if (p.hazmat) {
      add('hazmat', '위험물 지정수량 이상 취급 — 제조소등 허가·안전관리자');
      add('hazmat_r', '위험물 시설 — 보유공지·안전거리');
      add('fire', '위험물 취급 시설 — 소방시설 관리');
    }
    if (p.envAir) {
      add('air', '대기오염물질 배출시설 — 허가·자가측정');
      add('odor', '악취 발생 시설 — 악취방지법 검토');
    }
    if (p.envWater) add('water', '폐수배출시설 — 허가·방지시설·수질 측정');
    if (p.waste) add('waste', '사업장폐기물 배출 — 처리기준·인계인수');
    if (p.envAir && p.envWater) add('integ', '대기·수질 배출시설을 함께 운영 — 통합환경허가 대상 여부 확인');
    if (p.hpgas) add('hpgas', '고압가스 취급 — 제조허가·안전관리자·용기검사');
    if (p.gasCityLpg) {
      add('gas_city', '도시가스 사용 — 정기검사·안전관리자');
      add('gas_lpg', 'LPG 사용 — 시설·용기 안전유지');
    }
    if (p.electric) add('elec', '자가용 전기설비 — 정기검사·전기안전관리자');
    if (p.boiler) add('energy', '보일러·압력용기 등 검사대상기기 — 검사 유효기간');
    if (p.construction) {
      add('constr', '건설공사 — 안전관리계획·안전관리조직');
      add('cma', '건설기계 보유·사용 — 등록·정기검사·조종사면허');
      add('cma_r', '건설기계 — 정기검사 유효기간·정기적성검사');
    }
    if (p.lab) add('lab', '연구실 운영 — 안전점검·정밀안전진단');
    if (p.ghg) {
      add('ets', '온실가스 배출권거래 대상 — 배출량 보고·인증');
      add('carbon', '온실가스 목표관리 대상 — 명세서 제출');
    }
    if (p.soil) add('soil', '지중 저장시설 — 토양오염검사');
    if (p.fire) {
      add('fire', '소방시설 설치·관리 대상 — 자체점검');
      add('fire_prev', '화재예방 안전관리 — 화재안전조사·훈련');
      add('fire_basic', '자체소방대 설치 대상 여부 확인');
    }

    var out = [];
    cat.forEach(function (law) {
      if (!reasons[law.id]) return;
      out.push({
        lawId: law.id, name: law.name, short: law.short, kind: law.kind, authority: law.authority,
        checkpointCount: law.checkpoints.length, articleCount: law.articles.length,
        reasons: reasons[law.id]
      });
    });
    return out;
  }

  /* ------------------------------ 기간(연도·반기) 객체 ------------------------------ */
  function emptyPeriod(year, half) {
    var profile = {};
    PROFILE_KEYS.forEach(function (k) { profile[k] = false; });
    profile.employees = '';
    return {
      year: normYear(year), half: normalizeHalf(half),
      info: { siteName: '', evaluator: '', dept: '' },
      profile: profile,
      items: [], updatedAt: ''
    };
  }
  function normalizeItem(raw) {
    var r = (raw && typeof raw === 'object') ? raw : {};
    var app = r.applicability === 'na' ? 'na' : 'applicable';
    var st = STATUS_LABEL[r.status] ? r.status : 'unassessed';
    if (app === 'na') st = 'unassessed';
    return {
      id: String(r.id || ('item:' + Math.random().toString(36).slice(2))),
      lawId: String(r.lawId || ''),
      lawName: String(r.lawName || ''),
      lawShort: String(r.lawShort || r.lawName || ''),
      source: (r.source === 'article' || r.source === 'custom') ? r.source : 'checkpoint',
      ref: String(r.ref || ''), title: String(r.title || ''), requirement: String(r.requirement || ''),
      target: String(r.target || ''), period: String(r.period || ''), url: String(r.url || ''),
      applicability: app, status: st,
      evalDate: String(r.evalDate || ''), owner: String(r.owner || ''), evidence: String(r.evidence || ''),
      actionPlan: String(r.actionPlan || ''), dueDate: String(r.dueDate || '')
    };
  }
  function normalizePeriod(raw, year, half) {
    var r = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
    var p = emptyPeriod(year != null ? year : r.year, half != null ? half : r.half);
    var info = (r.info && typeof r.info === 'object') ? r.info : {};
    p.info.siteName = String(info.siteName || '');
    p.info.evaluator = String(info.evaluator || '');
    p.info.dept = String(info.dept || '');
    var prof = (r.profile && typeof r.profile === 'object') ? r.profile : {};
    PROFILE_KEYS.forEach(function (k) { p.profile[k] = !!prof[k]; });
    p.profile.employees = EMP_OPTIONS.some(function (o) { return o.val === prof.employees; }) ? prof.employees : '';
    p.items = (Array.isArray(r.items) ? r.items : []).map(normalizeItem);
    p.updatedAt = String(r.updatedAt || '');
    return p;
  }
  function serializePeriod(period) {
    var p = normalizePeriod(period, period && period.year, period && period.half);
    p.updatedAt = String((period && period.updatedAt) || '');
    return p;
  }

  /* ------------------------------ 등록 항목 추가/수정 ------------------------------ */
  function mkCheckpointItem(law, idx) {
    return {
      id: law.id + ':cp:' + (idx + 1), lawId: law.id, lawName: law.name, lawShort: law.short,
      source: 'checkpoint', ref: '핵심의무 ' + (idx + 1), title: '', requirement: law.checkpoints[idx],
      target: '', period: '', url: law.url || '',
      applicability: 'applicable', status: 'unassessed',
      evalDate: '', owner: '', evidence: '', actionPlan: '', dueDate: ''
    };
  }
  function mkArticleItem(law, art) {
    return {
      id: law.id + ':art:' + art.idx, lawId: law.id, lawName: law.name, lawShort: law.short,
      source: 'article', ref: art.no || '', title: art.title || '',
      requirement: art.point || art.title || '',
      target: art.target || '', period: art.period || '', url: art.url || law.url || '',
      applicability: 'applicable', status: 'unassessed',
      evalDate: '', owner: '', evidence: '', actionPlan: '', dueDate: ''
    };
  }
  function addLawCheckpoints(period, lawsData, lawId) {
    var law = indexById(buildCatalog(lawsData))[lawId];
    if (!law) return { ok: false, error: 'unknown_law', added: 0, skipped: 0, total: 0 };
    if (!law.checkpoints.length) return { ok: false, error: 'no_checkpoints', added: 0, skipped: 0, total: 0 };
    period.items = Array.isArray(period.items) ? period.items : [];
    var have = {};
    period.items.forEach(function (it) { if (it && it.id) have[it.id] = 1; });
    var added = 0, skipped = 0;
    law.checkpoints.forEach(function (cp, i) {
      var it = mkCheckpointItem(law, i);
      if (have[it.id]) { skipped++; return; }
      period.items.push(it); have[it.id] = 1; added++;
    });
    return { ok: true, added: added, skipped: skipped, total: law.checkpoints.length };
  }
  function addArticle(period, lawsData, lawId, artIdx) {
    var law = indexById(buildCatalog(lawsData))[lawId];
    if (!law) return { ok: false, error: 'unknown_law', added: 0 };
    var art = law.articles[toInt(artIdx, -1)];
    if (!art) return { ok: false, error: 'unknown_article', added: 0 };
    period.items = Array.isArray(period.items) ? period.items : [];
    var it = mkArticleItem(law, art);
    if (period.items.some(function (x) { return x && x.id === it.id; })) return { ok: false, error: 'duplicate', added: 0, item: it };
    period.items.push(it);
    return { ok: true, added: 1, item: it };
  }
  function addCustomItem(period, input, opts) {
    var x = input || {};
    var lawName = trim(x.lawName), requirement = trim(x.requirement);
    if (!lawName || !requirement) return { ok: false, error: 'required' };
    period.items = Array.isArray(period.items) ? period.items : [];
    var id = (opts && opts.id) || ('custom:' + Date.now().toString(36) + ':' + Math.floor(Math.random() * 1e6).toString(36));
    var item = normalizeItem({
      id: id, lawId: 'custom:' + lawName, lawName: lawName, lawShort: trim(x.lawShort) || lawName,
      source: 'custom', ref: trim(x.ref), title: trim(x.title), requirement: requirement,
      target: trim(x.target), period: trim(x.period), url: '',
      applicability: 'applicable', status: 'unassessed'
    });
    period.items.push(item);
    return { ok: true, item: item, added: 1 };
  }
  function updateItem(period, id, patch) {
    if (!period || !Array.isArray(period.items)) return null;
    var item = null;
    period.items.forEach(function (it) { if (it && it.id === id) item = it; });
    if (!item) return null;
    var p = Object.assign({}, patch || {});
    delete p.id;
    if (p.applicability && p.applicability !== 'na' && p.applicability !== 'applicable') delete p.applicability;
    if (p.status && !STATUS_LABEL[p.status]) delete p.status;
    Object.assign(item, p);
    if (item.applicability === 'na') item.status = 'unassessed';
    return item;
  }
  function removeItem(period, id) {
    if (!period || !Array.isArray(period.items)) return false;
    var before = period.items.length;
    period.items = period.items.filter(function (it) { return !it || it.id !== id; });
    return period.items.length !== before;
  }

  /* ------------------------------ 집계 · 필터 · 추이 ------------------------------ */
  function rateOf(compliant, evaluated) { return evaluated > 0 ? Math.round((compliant / evaluated) * 100) : null; }
  function coverageOf(evaluated, applicable) { return applicable > 0 ? Math.round((evaluated / applicable) * 100) : null; }
  function computeSummary(items) {
    var s = {
      total: 0, applicable: 0, na: 0, compliant: 0, partial: 0, noncompliant: 0, unassessed: 0,
      evaluated: 0, rate: null, coverage: null, byLaw: []
    };
    var map = {}, order = [];
    (items || []).forEach(function (it) {
      if (!it) return;
      s.total++;
      var key = it.lawId || ('custom:' + (it.lawName || ''));
      var g = map[key];
      if (!g) {
        g = map[key] = { lawId: key, lawName: it.lawName || '', lawShort: it.lawShort || it.lawName || '', total: 0, applicable: 0, na: 0, compliant: 0, partial: 0, noncompliant: 0, unassessed: 0, evaluated: 0, rate: null, coverage: null };
        order.push(key);
      }
      g.total++;
      if (it.applicability === 'na') { s.na++; g.na++; return; }
      s.applicable++; g.applicable++;
      var st = STATUS_LABEL[it.status] ? it.status : 'unassessed';
      if (st === 'compliant') { s.compliant++; g.compliant++; }
      else if (st === 'partial') { s.partial++; g.partial++; }
      else if (st === 'noncompliant') { s.noncompliant++; g.noncompliant++; }
      else { s.unassessed++; g.unassessed++; }
    });
    s.evaluated = s.compliant + s.partial + s.noncompliant;
    s.rate = rateOf(s.compliant, s.evaluated);
    s.coverage = coverageOf(s.evaluated, s.applicable);
    order.forEach(function (k) {
      var g = map[k];
      g.evaluated = g.compliant + g.partial + g.noncompliant;
      g.rate = rateOf(g.compliant, g.evaluated);
      g.coverage = coverageOf(g.evaluated, g.applicable);
      s.byLaw.push(g);
    });
    return s;
  }
  function filterItems(items, filter) {
    var f = filter || {};
    var q = trim(f.q || '').toLowerCase();
    return (items || []).filter(function (it) {
      if (!it) return false;
      if (f.law && f.law !== 'all' && String(it.lawId || '') !== f.law) return false;
      var st = f.status || 'all';
      if (st === 'issues') {
        if (it.applicability === 'na' || !(it.status === 'partial' || it.status === 'noncompliant')) return false;
      } else if (st === 'unassessed') {
        if (it.applicability === 'na' || (STATUS_LABEL[it.status] ? it.status : 'unassessed') !== 'unassessed') return false;
      } else if (st === 'na') {
        if (it.applicability !== 'na') return false;
      }
      if (q) {
        var hay = [it.lawName, it.lawShort, it.ref, it.title, it.requirement, it.target, it.period, it.owner, it.evidence, it.actionPlan]
          .join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }
  function buildTrend(periods) {
    var list = (periods || []).filter(function (p) { return p && Array.isArray(p.items) && p.items.length > 0; });
    list.sort(function (a, b) {
      return (normYear(a.year) - normYear(b.year)) || (normalizeHalf(a.half) < normalizeHalf(b.half) ? -1 : normalizeHalf(a.half) > normalizeHalf(b.half) ? 1 : 0);
    });
    var out = [], prev = null;
    list.forEach(function (p) {
      var s = computeSummary(p.items);
      var delta = (prev && prev.rate != null && s.rate != null) ? (s.rate - prev.rate) : null;
      out.push({
        key: periodKey(p.year, p.half), year: normYear(p.year), half: normalizeHalf(p.half),
        label: periodLabel(p.year, p.half), summary: s, rate: s.rate, delta: delta
      });
      prev = s;
    });
    return out;
  }
  function copyPreviousInto(periods, year, half) {
    var key = periodKey(year, half), pk = prevPeriodKey(year, half);
    var cur = periods && periods[key];
    if (!cur) return { ok: false, error: 'no_current_period' };
    if (Array.isArray(cur.items) && cur.items.length) return { ok: false, error: 'current_not_empty' };
    var prev = periods[pk];
    if (!prev || !Array.isArray(prev.items) || !prev.items.length) return { ok: false, error: 'no_previous' };
    cur.items = prev.items.map(function (it) {
      return normalizeItem(Object.assign({}, it, {
        status: 'unassessed', evalDate: '', evidence: '', actionPlan: '', dueDate: ''
      }));
    });
    if (prev.profile) cur.profile = normalizePeriod({ profile: prev.profile }, cur.year, cur.half).profile;
    if (prev.info) {
      if (!cur.info.siteName && prev.info.siteName) cur.info.siteName = prev.info.siteName;
      if (!cur.info.evaluator && prev.info.evaluator) cur.info.evaluator = prev.info.evaluator;
      if (!cur.info.dept && prev.info.dept) cur.info.dept = prev.info.dept;
    }
    return { ok: true, copied: cur.items.length, from: pk };
  }

  /* ------------------------------ 로컬/원격 불러오기 병합 ------------------------------ */
  /* 계정 DB(원격)와 이 기기 보관함(localStorage)에 같은 기간이 있을 때,
     이 기기의 미동기화 편집(meta.unsynced)이거나 로컬 updatedAt 이 원격보다 최신이면
     원격으로 덮어쓰지 않고 로컬을 보존하며 재전송 대상(pushKeys)으로 돌려준다. */
  function periodTimeMs(p) {
    var t = (p && p.updatedAt) ? Date.parse(String(p.updatedAt)) : NaN;
    return isFinite(t) ? t : NaN;
  }
  function mergeRemotePeriods(localPeriods, localMeta, remotePeriods) {
    var lp = localPeriods || {}, lm = localMeta || {}, rp = remotePeriods || {};
    var out = { periods: {}, pushKeys: [], keptLocalKeys: [], pulledRemoteKeys: [] };
    Object.keys(lp).forEach(function (k) { if (lp[k]) out.periods[k] = lp[k]; });
    Object.keys(rp).forEach(function (k) {
      var remoteP = rp[k];
      if (!remoteP) return;
      var localP = out.periods[k];
      var meta = lm[k] || {};
      var keepLocal = false;
      if (localP) {
        if (meta.unsynced === true) keepLocal = true;
        else {
          var tLocal = periodTimeMs(localP), tRemote = periodTimeMs(remoteP);
          if (isFinite(tLocal) && (!isFinite(tRemote) || tLocal > tRemote)) keepLocal = true;
        }
      }
      if (keepLocal) {
        out.keptLocalKeys.push(k);
        if (out.pushKeys.indexOf(k) === -1) out.pushKeys.push(k);
      } else {
        out.periods[k] = remoteP;
        out.pulledRemoteKeys.push(k);
      }
    });
    Object.keys(lp).forEach(function (k) {
      if (!lp[k] || rp[k]) return;
      if (out.pushKeys.indexOf(k) === -1) out.pushKeys.push(k);   /* 원격에 없는 이 기기 기간 — 보존하고 올린다 */
    });
    return out;
  }

  /* ------------------------------ 보고서용 행·CSV·Excel ------------------------------ */
  function refLabel(it) {
    if (it.source === 'article') return (trim(it.ref) + ' ' + trim(it.title)).trim() || it.ref || it.title || '';
    if (it.source === 'custom') return it.ref || it.title || '직접 등록';
    return it.ref || it.title || '';
  }
  var DETAIL_HEADER = ['연번', '법령명', '약칭', '조항·핵심의무', '의무 내용', '대상', '주기', '적용 여부', '준수 판정', '평가일', '담당자/부서', '증빙자료/근거', '개선조치 계획', '완료기한'];
  function buildDetailRows(period) {
    var items = (period && period.items) || [];
    return items.map(function (it, i) {
      return [
        i + 1, it.lawName, it.lawShort, refLabel(it), it.requirement, it.target, it.period,
        APP_LABEL[it.applicability] || '해당', STATUS_LABEL[it.status] || '미평가',
        it.evalDate, it.owner, it.evidence, it.actionPlan, it.dueDate
      ];
    });
  }
  function csvCell(v) {
    var s = (v === null || v === undefined) ? '' : String(v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function buildCsv(period) {
    var rows = [DETAIL_HEADER].concat(buildDetailRows(period));
    var text = rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n';
    return '\uFEFF' + text;                     /* UTF-8 BOM — Excel 한글 깨짐 방지 */
  }
  function buildXlsxSheets(period, trend, meta) {
    var p = normalizePeriod(period, period && period.year, period && period.half);
    var s = computeSummary(p.items);
    var m = meta || {};
    var label = periodLabel(p.year, p.half);
    var generatedAt = m.generatedAt || nowText();
    var info = p.info || {};
    var who = (info.evaluator || '-') + (info.dept ? ' / ' + info.dept : '');

    /* 1) 준수평가 요약 */
    var s1 = [];
    s1.push(['HSE 법규등록부 및 법규준수평가 요약', '', '', '', '', '', '', '', '']);
    s1.push(['평가 기간', label, '', '사업장명', info.siteName || '-', '', '평가 담당자/부서', who, '']);
    s1.push(['출력일시', generatedAt, '', '법적 근거', LEGAL_BASIS_SHORT, '', ISO_LINE, '', '']);
    s1.push([]);
    s1.push(['구분', '건수']);
    s1.push(['총 등록 항목', s.total]);
    s1.push(['해당', s.applicable]);
    s1.push(['비해당', s.na]);
    s1.push(['준수', s.compliant]);
    s1.push(['일부미흡', s.partial]);
    s1.push(['미준수', s.noncompliant]);
    s1.push(['미평가', s.unassessed]);
    s1.push(['평가 완료', s.evaluated]);
    s1.push(['평가 범위(평가 완료/해당)', s.evaluated + '/' + s.applicable + (s.coverage == null ? '' : ' (' + s.coverage + '%)')]);
    s1.push(['준수율(%)', s.rate == null ? '-' : s.rate]);
    s1.push(['준수율 분모', RATE_DENOM_NOTE]);
    s1.push([]);
    s1.push(['법령별 준수율(평가 완료 기준)', '총 등록', '해당', '준수', '일부미흡', '미준수', '미평가', '비해당', '준수율(%)']);
    s.byLaw.forEach(function (g) {
      s1.push([g.lawName + (g.lawShort && g.lawShort !== g.lawName ? ' (' + g.lawShort + ')' : ''), g.total, g.applicable, g.compliant, g.partial, g.noncompliant, g.unassessed, g.na, g.rate == null ? '-' : g.rate]);
    });
    var tr = Array.isArray(trend) ? trend : [];
    if (tr.length) {
      s1.push([]);
      s1.push(['반기 추이 비교', '', '', '', '', '', '', '', '']);
      s1.push(['기간', '전체 준수율(%)', '전기 대비(pp)', '총 등록', '해당', '준수', '일부미흡', '미준수', '미평가']);
      tr.forEach(function (e) {
        s1.push([e.label, e.rate == null ? '-' : e.rate, e.delta == null ? '-' : e.delta, e.summary.total, e.summary.applicable, e.summary.compliant, e.summary.partial, e.summary.noncompliant, e.summary.unassessed]);
      });
    }

    /* 2) 법규등록부·준수평가 상세 */
    var s2 = [DETAIL_HEADER.slice()].concat(buildDetailRows(p));

    /* 3) 개선조치(미준수·일부미흡) 목록 */
    var s3 = [['연번', '법령', '조항·핵심의무', '의무 내용', '판정', '담당자/부서', '개선조치 계획', '완료기한', '평가일', '증빙자료/근거']];
    var issues = p.items.filter(function (it) { return it.applicability !== 'na' && (it.status === 'noncompliant' || it.status === 'partial'); });
    issues.forEach(function (it, i) {
      s3.push([i + 1, it.lawName, refLabel(it), it.requirement, STATUS_LABEL[it.status], it.owner, it.actionPlan, it.dueDate, it.evalDate, it.evidence]);
    });
    if (!issues.length) s3.push(['해당 없음', '', '', '', '', '', '', '', '', '']);

    return [
      { name: '준수평가 요약', rows: s1, cols: [26, 16, 12, 18, 22, 12, 14, 16, 12] },
      { name: '법규등록부·준수평가 상세', rows: s2, cols: [6, 22, 12, 20, 48, 18, 16, 10, 10, 12, 16, 24, 30, 12] },
      { name: '개선조치(미준수) 목록', rows: s3, cols: [6, 22, 20, 44, 10, 16, 30, 12, 12, 24] }
    ];
  }

  /* ------------------------------ PDF(인쇄) HTML ------------------------------ */
  function buildPrintHtml(period, opts) {
    var o = opts || {};
    var p = normalizePeriod(period, period && period.year, period && period.half);
    var s = computeSummary(p.items);
    var label = periodLabel(p.year, p.half);
    var generatedAt = o.generatedAt || nowText();
    var tr = Array.isArray(o.trend) ? o.trend : [];
    var rateText = s.rate == null ? '-' : s.rate + '%';
    var info = p.info || {};

    function deltaTxt(e) {
      if (e.delta == null) return '-';
      return (e.delta > 0 ? '+' : '') + e.delta + 'pp';
    }

    var h = '';
    h += '<div class="lr-print-page">';
    h += '<div class="lr-print-head">';
    h += '<p class="lr-print-kicker">HSE-Hub · 현장 실무 · 법규준수평가 보고서</p>';
    h += '<h1>HSE 법규등록부 및 법규준수평가 보고서</h1>';
    h += '<p class="lr-print-sub">' + esc(label) + ' · 출력 ' + esc(generatedAt) + '</p>';
    h += '</div>';
    h += '<div class="lr-print-basis"><b>법적 근거</b> ' + esc(LEGAL_BASIS) + ' <b>' + esc(ISO_LINE) + '</b></div>';

    h += '<h2>1. 평가 개요</h2>';
    h += '<table class="lr-print-info"><tbody>';
    h += '<tr><th>사업장명</th><td>' + esc(info.siteName || '-') + '</td><th>평가 기간</th><td>' + esc(label) + '</td></tr>';
    h += '<tr><th>평가 담당자/부서</th><td>' + esc((info.evaluator || '-') + (info.dept ? ' / ' + info.dept : '')) + '</td><th>출력일시</th><td>' + esc(generatedAt) + '</td></tr>';
    h += '</tbody></table>';

    h += '<div class="lr-print-sum">';
    h += '<div class="lr-print-kpi"><b>총 등록</b><span>' + s.total + '</span></div>';
    h += '<div class="lr-print-kpi"><b>해당</b><span>' + s.applicable + '</span></div>';
    h += '<div class="lr-print-kpi is-rate"><b>준수율 (평가 완료 ' + s.evaluated + '/' + s.applicable + '건 기준)</b><span>' + esc(rateText) + '</span></div>';
    h += '<div class="lr-print-kpi is-issue"><b>미준수 · 일부미흡</b><span>' + (s.noncompliant + s.partial) + '</span></div>';
    h += '<div class="lr-print-kpi"><b>준수</b><span>' + s.compliant + '</span></div>';
    h += '<div class="lr-print-kpi"><b>일부미흡</b><span>' + s.partial + '</span></div>';
    h += '<div class="lr-print-kpi"><b>미준수</b><span>' + s.noncompliant + '</span></div>';
    h += '<div class="lr-print-kpi"><b>미평가 · 비해당</b><span>' + s.unassessed + ' · ' + s.na + '</span></div>';
    h += '</div>';
    h += '<p class="lr-print-note">평가 범위: 해당 ' + s.applicable + '건 중 평가 완료 ' + s.evaluated + '건(' + (s.coverage == null ? '-' : s.coverage + '%') + '), 미평가 ' + s.unassessed + '건은 준수율 분모에서 제외. ' + esc(RATE_DENOM_NOTE) + '</p>';

    h += '<h2>2. 법령별 준수율</h2>';
    h += '<table><colgroup><col style="width:22%"><col style="width:8%"><col style="width:7%"><col style="width:7%"><col style="width:7%"><col style="width:7%"><col style="width:7%"><col style="width:7%"><col style="width:7%"><col style="width:10%"></colgroup>';
    h += '<thead><tr><th>법령</th><th>약칭</th><th>등록</th><th>해당</th><th>준수</th><th>일부미흡</th><th>미준수</th><th>미평가</th><th>비해당</th><th>준수율</th></tr></thead><tbody>';
    if (s.byLaw.length) {
      s.byLaw.forEach(function (g) {
        h += '<tr><td>' + esc(g.lawName) + '</td><td>' + esc(g.lawShort) + '</td><td class="lr-print-center">' + g.total + '</td><td class="lr-print-center">' + g.applicable + '</td><td class="lr-print-center">' + g.compliant + '</td><td class="lr-print-center">' + g.partial + '</td><td class="lr-print-center">' + g.noncompliant + '</td><td class="lr-print-center">' + g.unassessed + '</td><td class="lr-print-center">' + g.na + '</td><td class="lr-print-center lr-print-pct">' + (g.rate == null ? '-' : g.rate + '%') + '</td></tr>';
      });
    } else {
      h += '<tr><td colspan="10" class="lr-print-none">등록된 법규가 없습니다.</td></tr>';
    }
    h += '</tbody></table>';

    if (tr.length) {
      h += '<h2>3. 반기 추이 비교</h2>';
      h += '<table><thead><tr><th>기간</th><th>전체 준수율</th><th>전기 대비</th><th>등록</th><th>해당</th><th>준수</th><th>일부미흡</th><th>미준수</th><th>미평가</th></tr></thead><tbody>';
      tr.forEach(function (e) {
        var sm = e.summary;
        h += '<tr><td>' + esc(e.label) + '</td><td class="lr-print-center">' + (e.rate == null ? '-' : e.rate + '%') + '</td><td class="lr-print-center">' + esc(deltaTxt(e)) + '</td><td class="lr-print-center">' + sm.total + '</td><td class="lr-print-center">' + sm.applicable + '</td><td class="lr-print-center">' + sm.compliant + '</td><td class="lr-print-center">' + sm.partial + '</td><td class="lr-print-center">' + sm.noncompliant + '</td><td class="lr-print-center">' + sm.unassessed + '</td></tr>';
      });
      h += '</tbody></table>';
    }

    h += '<h2>4. 법규등록부 · 준수평가 상세</h2>';
    h += '<table><colgroup><col class="lr-print-num"><col style="width:11%"><col style="width:10%"><col style="width:26%"><col style="width:4.5%"><col style="width:5.5%"><col style="width:7%"><col style="width:8%"><col style="width:10%"><col style="width:13%"></colgroup>';
    h += '<thead><tr><th class="lr-print-num">연번</th><th>법령</th><th>조항·핵심의무</th><th>의무 내용</th><th>적용</th><th>판정</th><th>평가일</th><th>담당자/부서</th><th>증빙자료·근거</th><th>개선조치 계획 · 완료기한</th></tr></thead><tbody>';
    if (p.items.length) {
      p.items.forEach(function (it, i) {
        h += '<tr><td class="lr-print-num">' + (i + 1) + '</td>'
          + '<td>' + esc(it.lawShort || it.lawName) + '</td>'
          + '<td>' + esc(refLabel(it)) + '</td>'
          + '<td>' + esc(it.requirement) + '</td>'
          + '<td>' + esc(APP_LABEL[it.applicability] || '해당') + '</td>'
          + '<td>' + esc(STATUS_LABEL[it.status] || '미평가') + '</td>'
          + '<td>' + esc(it.evalDate || '-') + '</td>'
          + '<td>' + esc(it.owner || '-') + '</td>'
          + '<td>' + esc(it.evidence || '-') + '</td>'
          + '<td>' + esc((it.actionPlan || '-') + (it.dueDate ? ' / 기한 ' + it.dueDate : '')) + '</td></tr>';
      });
    } else {
      h += '<tr><td colspan="10" class="lr-print-none">등록된 법규가 없습니다.</td></tr>';
    }
    h += '</tbody></table>';

    h += '<h2>5. 개선조치 목록 (미준수 · 일부미흡)</h2>';
    h += '<table><colgroup><col class="lr-print-num"><col style="width:12%"><col style="width:30%"><col style="width:7%"><col style="width:10%"><col style="width:25%"><col style="width:8%"><col style="width:8%"></colgroup>';
    h += '<thead><tr><th class="lr-print-num">연번</th><th>법령</th><th>의무 내용</th><th>판정</th><th>담당자/부서</th><th>개선조치 계획</th><th>완료기한</th><th>평가일</th></tr></thead><tbody>';
    var issues = p.items.filter(function (it) { return it.applicability !== 'na' && (it.status === 'noncompliant' || it.status === 'partial'); });
    if (issues.length) {
      issues.forEach(function (it, i) {
        h += '<tr><td class="lr-print-num">' + (i + 1) + '</td><td>' + esc(it.lawShort || it.lawName) + '</td><td>' + esc(it.requirement) + '</td><td>' + esc(STATUS_LABEL[it.status]) + '</td><td>' + esc(it.owner || '-') + '</td><td>' + esc(it.actionPlan || '-') + '</td><td>' + esc(it.dueDate || '-') + '</td><td>' + esc(it.evalDate || '-') + '</td></tr>';
      });
    } else {
      h += '<tr><td colspan="8" class="lr-print-none">미준수·일부미흡 항목이 없습니다.</td></tr>';
    }
    h += '</tbody></table>';

    h += '<div class="lr-print-sign"><div>작성자 (평가 담당)<br>' + esc(info.evaluator || '') + '</div><div>검토자 (안전보건관리책임자)</div><div>승인자 (경영책임자)</div></div>';
    h += '<div class="lr-print-foot">이 보고서는 자기평가 보조용이며 법적 판단의 근거로 사용할 때는 각 법령 원문과 관할 기관의 해석을 확인해야 합니다. 법령 데이터 기준일 ' + esc(o.dataAsOf || '-') + '. ' + esc(ISO_LINE) + ' · ' + esc(LEGAL_BASIS_SHORT) + '.</div>';
    h += '</div>';
    return h;
  }

  /* ------------------------------ JSON 백업/불러오기 ------------------------------ */
  function buildExportPayload(period, d) {
    return {
      schema: SCHEMA,
      exportedAt: (d || new Date()).toISOString(),
      legalBasis: LEGAL_BASIS_SHORT,
      iso: ISO_LINE,
      period: serializePeriod(period)
    };
  }
  function parseImport(text) {
    var obj;
    try { obj = JSON.parse(String(text || '')); } catch (e) { return { ok: false, error: 'invalid_json' }; }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'invalid_shape' };
    var raw = (obj.schema === SCHEMA || obj.period) ? obj.period : obj;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.items)) return { ok: false, error: 'invalid_period' };
    return { ok: true, period: normalizePeriod(raw, raw.year, raw.half) };
  }

  /* ------------------------------ 예시(비회원 체험 뷰) ------------------------------ */
  function buildSamplePeriods(lawsData) {
    var cat = buildCatalog(lawsData);
    var byId = indexById(cat);
    var specs = [
      { kind: 'cp', law: 'osh', i: 0, owner: '안전환경팀' },
      { kind: 'cp', law: 'osh', i: 1, owner: '안전환경팀' },
      { kind: 'cp', law: 'osh', i: 4, owner: '안전환경팀' },
      { kind: 'art', law: 'osh', no: '제36조', owner: '안전환경팀' },
      { kind: 'cp', law: 'sapa_d', i: 3, owner: '안전환경팀' },
      { kind: 'cp', law: 'sapa', i: 0, owner: '경영지원팀' },
      { kind: 'cp', law: 'cca', i: 2, owner: '화학물질관리팀' },
      { kind: 'cp', law: 'cca', i: 3, owner: '화학물질관리팀' },
      { kind: 'cp', law: 'cca', i: 1, owner: '설비팀' },
      { kind: 'cp', law: 'hazmat', i: 0, owner: '소방안전팀' },
      { kind: 'cp', law: 'hazmat_r', i: 1, owner: '소방안전팀' },
      { kind: 'cp', law: 'kreach', i: 0, owner: '환경팀', na: true },
      { kind: 'cp', law: 'air', i: 2, owner: '환경팀' },
      { kind: 'cp', law: 'waste', i: 1, owner: '환경팀' },
      { kind: 'cp', law: 'osh_std', i: 0, owner: '설비팀' },
      { kind: 'cp', law: 'fire', i: 1, owner: '소방안전팀' }
    ];

    /* 기간별 판정 — H1(상반기) → H2(하반기) 개선 흐름을 예시로 보여 준다. */
    var H1 = {
      0: { status: 'compliant', evalDate: '2026-06-20', evidence: '선임 공문·조직도(예시)' },
      1: { status: 'compliant', evalDate: '2026-06-20', evidence: '상반기 위험성평가 결과 보고서(예시)' },
      2: { status: 'partial', evalDate: '2026-06-20', evidence: '상반기 정기교육 이수 기록(예시)', actionPlan: '하반기 정기교육 미이수 인원 보충교육 실시(예시)', dueDate: '2026-09-30' },
      3: { status: 'compliant', evalDate: '2026-06-20', evidence: '상반기 위험성평가 실시 기록(예시)' },
      4: { status: 'partial', evalDate: '2026-06-20', evidence: '도급업체 안전보건 협의체 회의록(예시)', actionPlan: '도급업체 평가기준·절차 문서화 후 반기 점검(예시)', dueDate: '2026-09-30' },
      5: { status: 'compliant', evalDate: '2026-06-20', evidence: '안전보건 예산 편성·집행 내역(예시)' },
      6: { status: 'compliant', evalDate: '2026-06-21', evidence: '주간 자체점검표 26주분(예시)' },
      7: { status: 'noncompliant', evalDate: '2026-06-21', evidence: '관리자 선임·교육 기록 없음(예시)', actionPlan: '유해화학물질관리자 선임 및 안전교육 이수(예시)', dueDate: '2026-10-31' },
      8: { status: 'compliant', evalDate: '2026-06-21', evidence: '정기검사 결과서(예시)' },
      9: { status: 'compliant', evalDate: '2026-06-22', evidence: '위험물 지정수량 산정표(예시)' },
      10: { status: 'compliant', evalDate: '2026-06-22', evidence: '보유공지 현황 측량도(예시)' },
      11: { na: true, evidence: '제조·수입 화학물질 없음(예시)' },
      12: { status: 'partial', evalDate: '2026-06-23', evidence: '1분기 자가측정 기록(예시)', actionPlan: '자가측정 주기 점검표 도입·2분기 측정(예시)', dueDate: '2026-09-30' },
      13: { status: 'compliant', evalDate: '2026-06-23', evidence: '폐기물 위탁처리 계약·인계서(예시)' },
      14: { status: 'unassessed' },
      15: { status: 'compliant', evalDate: '2026-06-24', evidence: '소방시설 자체점검 결과 보고서(예시)' }
    };
    var H2 = {
      0: { status: 'compliant', evalDate: '2026-12-15', evidence: '선임 공문·조직도(예시)' },
      1: { status: 'compliant', evalDate: '2026-12-15', evidence: '하반기 위험성평가 결과 보고서(예시)' },
      2: { status: 'partial', evalDate: '2026-12-15', evidence: '하반기 정기교육 이수 기록(예시)', actionPlan: '12월 보충교육으로 연간 시간 충족 예정(예시)', dueDate: '2026-12-31' },
      3: { status: 'compliant', evalDate: '2026-12-15', evidence: '하반기 위험성평가 실시 기록(예시)' },
      4: { status: 'compliant', evalDate: '2026-12-15', evidence: '도급업체 반기 점검 결과(예시)' },
      5: { status: 'compliant', evalDate: '2026-12-15', evidence: '안전보건 예산 편성·집행 내역(예시)' },
      6: { status: 'compliant', evalDate: '2026-12-16', evidence: '주간 자체점검표 26주분(예시)' },
      7: { status: 'compliant', evalDate: '2026-12-16', evidence: '유해화학물질관리자 선임·교육 이수증(예시)' },
      8: { status: 'compliant', evalDate: '2026-12-16', evidence: '정기검사 결과서(예시)' },
      9: { status: 'compliant', evalDate: '2026-12-16', evidence: '위험물 지정수량 산정표(예시)' },
      10: { status: 'compliant', evalDate: '2026-12-16', evidence: '보유공지 현황 측량도(예시)' },
      11: { na: true, evidence: '제조·수입 화학물질 없음(예시)' },
      12: { status: 'compliant', evalDate: '2026-12-17', evidence: '4분기 자가측정 기록(예시)' },
      13: { status: 'compliant', evalDate: '2026-12-17', evidence: '폐기물 위탁처리 계약·인계서(예시)' },
      14: { status: 'compliant', evalDate: '2026-12-17', evidence: '안전밸브 검사·납봉인 대장(예시)' },
      15: { status: 'compliant', evalDate: '2026-12-17', evidence: '소방시설 자체점검 결과 보고서(예시)' }
    };

    function build(judge, updatedAt) {
      var p = emptyPeriod(2026, judge === H1 ? 'H1' : 'H2');
      p.info = { siteName: '예시 사업장(법규준수평가 예시)', evaluator: 'HSE 담당자(예시)', dept: '안전환경팀' };
      p.profile = { employees: '50-299', psm: false, chemicals: true, hazmat: true, envAir: true, envWater: false, waste: true, hpgas: false, gasCityLpg: true, electric: true, boiler: true, construction: false, lab: false, ghg: false, soil: false, fire: true };
      p.items = [];
      specs.forEach(function (sp, idx) {
        var law = byId[sp.law];
        if (!law) return;                              /* 데이터에 없는 법령은 예시에도 넣지 않는다 */
        var it = null;
        if (sp.kind === 'cp') { if (!law.checkpoints[sp.i]) return; it = mkCheckpointItem(law, sp.i); }
        else {
          var ai = -1;
          law.articles.forEach(function (a, i) { if (ai < 0 && a.no === sp.no) ai = i; });
          if (ai < 0) return;
          it = mkArticleItem(law, law.articles[ai]);
        }
        var j = judge[idx] || {};
        it.owner = sp.owner || '';
        if (sp.na || j.na) { it.applicability = 'na'; it.status = 'unassessed'; }
        else {
          it.applicability = 'applicable';
          it.status = STATUS_LABEL[j.status] ? j.status : 'unassessed';
        }
        if (j.evalDate) it.evalDate = j.evalDate;
        if (j.evidence) it.evidence = j.evidence;
        if (j.actionPlan) it.actionPlan = j.actionPlan;
        if (j.dueDate) it.dueDate = j.dueDate;
        p.items.push(it);
      });
      p.updatedAt = updatedAt;
      return p;
    }
    var out = {};
    out[periodKey(2026, 'H1')] = build(H1, '2026-06-24T09:00:00.000Z');
    out[periodKey(2026, 'H2')] = build(H2, '2026-12-17T09:00:00.000Z');
    return out;
  }

  /* 저장 대기 목록 전체를 순회해 현재 계정의 대기 여부(dirty)와 소유자·epoch 구분 없는
     메모리 전용 대기 수(memoryOnly)를 함께 집계한다 — 앞 레코드에서 계산을 멈추지 않는다. */
  function summarizePending(pending, uid) {
    var keys = Object.keys(pending || {});
    var dirty = false, memoryOnly = 0;
    for (var i = 0; i < keys.length; i++) {
      var r = pending[keys[i]];
      if (!r) continue;
      if (r.memoryOnly === true) memoryOnly++;
      if (r.uid === uid) dirty = true;
    }
    return { dirty: dirty, memoryOnly: memoryOnly };
  }

  /* ============================================================ 공개 API (순수) ============================================================ */
  var api = {
    SB_TABLE: SB_TABLE, SCHEMA: SCHEMA,
    LEGAL_BASIS: LEGAL_BASIS, LEGAL_BASIS_SHORT: LEGAL_BASIS_SHORT, ISO_LINE: ISO_LINE,
    STATUS_LABEL: STATUS_LABEL, APP_LABEL: APP_LABEL, EMP_OPTIONS: EMP_OPTIONS, PROFILE_TOGGLES: PROFILE_TOGGLES,
    DETAIL_HEADER: DETAIL_HEADER,
    esc: esc, todayStr: todayStr, nowText: nowText, stamp: stamp, trim: trim,
    periodKey: periodKey, periodLabel: periodLabel, prevPeriodKey: prevPeriodKey, normalizeHalf: normalizeHalf, normYear: normYear,
    buildCatalog: buildCatalog, recommendLaws: recommendLaws, mergeRemotePeriods: mergeRemotePeriods, RATE_DENOM_NOTE: RATE_DENOM_NOTE,
    emptyPeriod: emptyPeriod, normalizePeriod: normalizePeriod, normalizeItem: normalizeItem, serializePeriod: serializePeriod,
    addLawCheckpoints: addLawCheckpoints, addArticle: addArticle, addCustomItem: addCustomItem, updateItem: updateItem, removeItem: removeItem,
    computeSummary: computeSummary, filterItems: filterItems, buildTrend: buildTrend, copyPreviousInto: copyPreviousInto,
    refLabel: refLabel, buildDetailRows: buildDetailRows, buildCsv: buildCsv, buildXlsxSheets: buildXlsxSheets,
    buildPrintHtml: buildPrintHtml, buildExportPayload: buildExportPayload, parseImport: parseImport, summarizePending: summarizePending,
    buildSamplePeriods: buildSamplePeriods
  };

  /* ============================================================ 브라우저 UI ============================================================ */
  var doc = (typeof document !== 'undefined') ? document : null;
  if (!doc) return api;
  var win = (typeof window !== 'undefined') ? window : null;   /* UI 구간에서 쓰는 전역(window) */
  var root = win;                                               /* 아래 UI 코드의 root.* 별칭 */

  var S = {
    booted: false, subtabBound: false, eventsBound: false,
    lawsData: null, catalog: [], byId: {}, dataAsOf: '',
    auth: { mode: 'pending', uid: '' }, epoch: 0,
    dbState: 'none', year: 0, half: 'H2', periods: {},
    filter: { law: 'all', status: 'all', q: '' },
    ui: { catalogQ: '', expanded: {}, armedReset: false, resetTimer: null, toastTimer: null },
    saving: false, dirty: false, saveTimer: null,
    pending: {}, pendingSeq: 0, inflight: {}, flushing: false, flushAgain: false, manualToast: false,
    lastSaveFailed: false, lastSaveError: '', restoredUnsynced: 0, memoryOnlyPending: 0,
    localUnsyncedPending: 0, localUnsyncedAt: '',
    lastSavedAt: '', lastSavedTo: '', sub: 'legal'
  };

  function $(id) { return doc.getElementById(id); }
  function rootDoc() { return win; }
  function lsGet(k) { try { return root.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { root.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function sessGet(k) { try { return root.sessionStorage.getItem(k); } catch (e) { return null; } }
  function sessSet(k, v) { try { root.sessionStorage.setItem(k, v); } catch (e) { /* ignore */ } }

  function isEditable() { return S.auth.mode === 'member'; }
  function curKey() { return periodKey(S.year, S.half); }
  function cur() {
    var k = curKey();
    if (!S.periods[k]) {
      if (S.auth.mode !== 'member') return null;
      var p = emptyPeriod(S.year, S.half);
      var prev = S.periods[prevPeriodKey(S.year, S.half)];
      if (prev) { p.profile = normalizePeriod({ profile: prev.profile }, p.year, p.half).profile; p.info = Object.assign({}, prev.info); }
      S.periods[k] = p;
    }
    return S.periods[k];
  }
  function periodObjects() {
    return Object.keys(S.periods).map(function (k) { return S.periods[k]; });
  }

  /* ------------------------------ 토스트 ------------------------------ */
  function toast(msg, tone) {
    var el = $('lrToast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'lr-toast is-show' + (tone === 'warn' ? ' is-warn' : tone === 'ok' ? ' is-ok' : '');
    clearTimeout(S.ui.toastTimer);
    S.ui.toastTimer = setTimeout(function () { el.className = 'lr-toast'; }, 4200);
  }

  /* ------------------------------ 인증 상태 ------------------------------ */
  function readAuth() {
    var H = root.HSEAuth;
    if (!H || typeof H.authState !== 'function') return { mode: 'guest', uid: '' };
    var ph = 'guest';
    try { ph = H.authState(); } catch (e) { ph = 'guest'; }
    if (ph === 'auth_pending') return { mode: 'pending', uid: '' };
    if (ph === 'member') {
      var ok = false;
      try { ok = !!(H.isMember && H.isMember()); } catch (e) { ok = false; }
      if (ok) {
        var sess = null;
        try { sess = H.session ? H.session() : null; } catch (e) { sess = null; }
        var uid = (sess && sess.user && sess.user.id != null) ? String(sess.user.id) : '';
        if (uid) return { mode: 'member', uid: uid };
      }
      var ready = true, err = false;
      try { ready = H.roleReady ? !!H.roleReady() : true; err = H.roleError ? !!H.roleError() : false; } catch (e) { /* ignore */ }
      if (err) return { mode: 'guest', uid: '', note: 'role-error' };
      if (!ready) return { mode: 'pending', uid: '' };
      return { mode: 'guest', uid: '', note: 'not-member' };
    }
    return { mode: 'guest', uid: '' };
  }
  function authEvents() {
    ['hse:auth-state', 'hse:role', 'hse:account-changed', 'hse:account-reset'].forEach(function (ev) {
      doc.addEventListener(ev, function () { onAuthEvent(); });
    });
  }
  function onAuthEvent() {
    if (!S.lawsData) return;
    var snap = readAuth();
    if (snap.mode === S.auth.mode && snap.uid === S.auth.uid) return;
    applyAuth(snap);
  }
  function applyAuth(snap) {
    /* 계정·세션이 바뀌기 전에 아직 저장되지 않은 편집을 이전 계정의 기기 보관함에 '미동기화'로 확정 저장한다
       — 초기화보다 먼저 보존하므로 계정 전환 중 편집이 유실되지 않는다. */
    preservePendingForSwitch();
    S.auth = snap;
    S.epoch++;
    var preserveFailed = S.lastSaveFailed;   /* 보존 실패는 아래 초기화에서 지우지 않고 유지한다 */
    clearTimeout(S.saveTimer); S.saveTimer = null;
    S.saving = !!S.flushing;
    S.lastSavedAt = ''; S.lastSavedTo = ''; S.lastSaveFailed = false; S.lastSaveError = ''; S.restoredUnsynced = 0;
    if (preserveFailed) { S.lastSaveFailed = true; S.lastSaveError = 'local_storage_failed'; S.lastSavedTo = 'fail'; }
    S.filter = { law: 'all', status: 'all', q: '' };
    S.ui.armedReset = false;
    if (snap.mode === 'pending') { S.periods = {}; refreshDirtyFlag(); mountAll(); return; }
    if (snap.mode === 'member') { S.dbState = 'pending'; refreshDirtyFlag(); loadMemberData(snap.uid, S.epoch); return; }
    S.periods = buildSamplePeriods(S.lawsData);
    S.dbState = 'guest';
    setDefaultPeriod(true);
    refreshDirtyFlag();
    mountAll();
  }

  function setDefaultPeriod(preferLatest) {
    var keys = Object.keys(S.periods).filter(function (k) { return S.periods[k] && S.periods[k].items && S.periods[k].items.length; });
    if (preferLatest && keys.length) {
      keys.sort(function (a, b) {
        var pa = S.periods[a], pb = S.periods[b];
        return (pa.year - pb.year) || (pa.half < pb.half ? -1 : pa.half > pb.half ? 1 : 0);
      });
      var last = S.periods[keys[keys.length - 1]];
      S.year = last.year; S.half = last.half;
      return;
    }
    var now = new Date();
    S.year = now.getFullYear();
    S.half = now.getMonth() >= 6 ? 'H2' : 'H1';
  }

  /* ------------------------------ 계정 저장소(Supabase) ------------------------------ */
  function sbClient() {
    try { return (root.HSEAuth && typeof root.HSEAuth.client === 'function') ? root.HSEAuth.client() : null; } catch (e) { return null; }
  }
  function errText(e) {
    if (!e) return '';
    var s = e.message || e.details || e.hint || e.code || String(e);
    return String(s).slice(0, 100);
  }
  async function dbLoad(uid) {
    var c = sbClient();
    if (!c) return { status: 'missing', periods: {}, error: 'no_client' };
    try {
      var res = await c.from(SB_TABLE).select('period_year,period_half,data,updated_at').order('updated_at', { ascending: false }).limit(80);
      if (res && res.error) return { status: 'missing', periods: {}, error: res.error };
      var out = {};
      (res && res.data || []).forEach(function (r) {
        if (!r) return;
        var y = normYear(r.period_year), h = normalizeHalf(r.period_half);
        var p = normalizePeriod(r.data, y, h);
        if (r.updated_at) p.updatedAt = String(r.updated_at);
        out[periodKey(y, h)] = p;
      });
      return { status: 'ok', periods: out };
    } catch (e) {
      return { status: 'missing', periods: {}, error: e };
    }
  }
  async function dbSave(uid, period) {
    var c = sbClient();
    if (!c) return { ok: false, error: 'no_client' };
    try {
      var row = { user_id: uid, period_year: period.year, period_half: period.half, data: serializePeriod(period) };
      var res = await c.from(SB_TABLE).upsert(row, { onConflict: 'user_id,period_year,period_half' }).select('updated_at').single();
      if (res && res.error) return { ok: false, error: res.error };
      return { ok: true, updatedAt: (res && res.data && res.data.updated_at) || new Date().toISOString() };
    } catch (e) { return { ok: false, error: e }; }
  }
  function localKey(uid) { return LS_LOCAL_PREFIX + 'u.' + encodeURIComponent(String(uid)).slice(0, 80) + '.v1'; }
  function loadLocalStore(uid) {
    var raw = lsGet(localKey(uid));
    if (!raw) return { periods: {}, meta: {} };
    try {
      var obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return { periods: {}, meta: {} };
      return {
        periods: (obj.periods && typeof obj.periods === 'object') ? obj.periods : {},
        meta: (obj.meta && typeof obj.meta === 'object') ? obj.meta : {}
      };
    } catch (e) { return { periods: {}, meta: {} }; }
  }
  function loadLocal(uid) { return loadLocalStore(uid).periods; }
  /* 이 기기 보관함에 저장하고 성공 여부(true/false)를 그대로 돌려준다 — 저장 실패를 숨기지 않는다.
     meta[key].unsynced = 계정 DB로 아직 못 올린 편집(원격 로드가 덮어쓰지 않는다). */
  function saveLocalPeriod(uid, period, opts) {
    var o = opts || {};
    if (!uid || !period) return false;
    var store = loadLocalStore(uid);
    var k = periodKey(period.year, period.half);
    var prev = store.meta[k] || {};
    /* 이전 스냅샷(더 낮은 seq)의 저장은 동기화 저장이라도 이미 더 새로운 미동기화 보관본을 덮지 않는다 */
    if (typeof o.seq === 'number' && typeof prev.seq === 'number' && prev.unsynced === true && prev.seq > o.seq) return true;
    store.periods[k] = serializePeriod(period);
    store.meta[k] = { unsynced: !o.synced, savedAt: new Date().toISOString() };
    if (typeof o.seq === 'number') store.meta[k].seq = o.seq;
    return lsSet(localKey(uid), JSON.stringify({ v: 2, periods: store.periods, meta: store.meta }));
  }
  /* 이 계정의 기기 보관함에 남은 '미동기화'(unsynced) 스냅샷 요약 — 로컬 내구성과 계정 DB 동기화를 구분한다.
     기기 보관함에만 있고 아직 계정 DB에 못 올린 스냅샷의 건수·최신 시각·seq 를 돌려준다. */
  function localUnsyncedSummary(uid) {
    var out = { count: 0, latestAt: '', latestSeq: 0, keys: {} };
    if (!uid) return out;
    var store = loadLocalStore(uid);
    Object.keys(store.meta).forEach(function (k) {
      var m = store.meta[k];
      if (!m || m.unsynced !== true) return;
      if (!store.periods[k] || typeof store.periods[k] !== 'object') return;
      out.count++;
      var sq = Number(m.seq) || 0;
      var at = String(m.savedAt || '');
      out.keys[k] = { seq: sq, savedAt: at };
      if (sq > out.latestSeq) out.latestSeq = sq;
      if (at > out.latestAt) out.latestAt = at;
    });
    return out;
  }

  async function loadMemberData(uid, epoch) {
    S.periods = {};
    var now = new Date();
    S.year = now.getFullYear(); S.half = now.getMonth() >= 6 ? 'H2' : 'H1';
    mountAll();
    var remote = await dbLoad(uid);
    if (epoch !== S.epoch || S.auth.mode !== 'member' || S.auth.uid !== uid) return;
    var store = loadLocalStore(uid);
    /* 기기 보관함에 남은 seq 보다 새 저장 대기 레코드가 항상 더 높은 seq 를 갖도록 이어 붙인다 */
    Object.keys(store.meta).forEach(function (mk) {
      var sq = store.meta[mk] && Number(store.meta[mk].seq);
      if (isFinite(sq) && sq > S.pendingSeq) S.pendingSeq = sq;
    });
    var localPeriods = {};
    Object.keys(store.periods).forEach(function (k) {
      var r = store.periods[k];
      if (r && typeof r === 'object') localPeriods[k] = normalizePeriod(r, r.year, r.half);
    });
    var periods = {};
    var restoredCount = 0;
    var pendingKeys = {};
    if (remote.status === 'ok') {
      S.dbState = 'ok';
      var merged = mergeRemotePeriods(localPeriods, store.meta, remote.periods);
      periods = merged.periods;
      merged.pulledRemoteKeys.forEach(function (k) { saveLocalPeriod(uid, remote.periods[k], { synced: true }); });
      /* 원격 로드 중에(또는 이전 세션에서) 남은 이 계정의 미저장 레코드가 있으면 그것을 우선 보존한다 */
      Object.keys(S.pending).forEach(function (pk) {
        var rec = S.pending[pk];
        if (!rec || rec.uid !== uid) return;
        periods[rec.key] = normalizePeriod(rec.snapshot, rec.snapshot.year, rec.snapshot.half);
        pendingKeys[rec.key] = true;
        if (merged.pushKeys.indexOf(rec.key) === -1) merged.pushKeys.push(rec.key);
      });
      if (merged.pushKeys.length) {
        merged.pushKeys.forEach(function (k) {
          var p = periods[k]; if (!p) return;
          pendingKeys[k] = true;
        });
        restoredCount = merged.pushKeys.length;
        S.restoredUnsynced = merged.pushKeys.length;
      }
    } else {
      S.dbState = 'local';
      periods = localPeriods;
      Object.keys(S.pending).forEach(function (pk) {
        var rec = S.pending[pk];
        if (!rec || rec.uid !== uid) return;
        periods[rec.key] = normalizePeriod(rec.snapshot, rec.snapshot.year, rec.snapshot.half);
        pendingKeys[rec.key] = true;
      });
    }
    /* 같은 계정이 새 epoch(재로그인)로 돌아왔으면 남아 있던 이전 epoch 레코드를 현재 epoch 로 재바인딩하고
       최신 스냅샷으로 다시 대기시킨다 — flush 가 자기 레코드를 stale 로 오판해 DB 저장 없이 지우지 않게 한다.
       이미 현재 epoch 로 대기 중인 레코드는 그대로 둔다(다른 계정 레코드는 건드리지 않는다). */
    Object.keys(pendingKeys).forEach(function (k) {
      var p = periods[k]; if (!p) return;
      var live = S.pending[pendingKey(uid, k)];
      if (live && live.uid === uid && live.epoch === epoch) return;
      queuePending(uid, p, k, epoch);
    });
    var repush = Object.keys(pendingKeys).length > 0;
    S.periods = periods;
    setDefaultPeriod(true);
    mountAll();
    if (repush) scheduleSave();
    /* mountAll 이 토스트 요소를 새로 그리므로 안내는 그 뒤에 띄운다 — 현재 epoch 로 재대기된 레코드만 계정 DB 재저장 안내 */
    if (restoredCount) toast('이 기기에 보존된 미동기화 편집 ' + restoredCount + '건을 계정 DB로 다시 저장합니다.', 'warn');
  }

  function renderSaveState() {
    var el = $('lrSaveState'); if (!el) return;
    el.classList.remove('is-warn');
    /* 다른 계정·이전 세션에서 저장하지 못해 메모리에만 남은 편집 — 내용·소유자는 노출하지 않는다.
       '저장 중…'·일반 저장 실패(lastSaveFailed)보다 우선해, 실제 메모리 전용 데이터가 남아 있으면
       저장 중이어도 탭 닫기 전 조치 경고가 가려지지 않게 한다(비차단 경고). */
    if (S.memoryOnlyPending) { el.textContent = '저장 실패 — 저장하지 못한 편집 ' + S.memoryOnlyPending + '건이 이 기기에만 남아 있습니다 — 새로고침·탭을 닫으면 사라집니다'; el.classList.add('is-warn'); return; }
    if (S.saving) { el.textContent = '저장 중…'; return; }
    if (S.lastSaveFailed) { el.textContent = '저장 실패 — 계정 DB에도 이 기기 보관함에도 저장하지 못했습니다'; el.classList.add('is-warn'); return; }
    if (S.dirty) { el.textContent = S.dbState === 'local' ? '이 기기 보관함에 저장 대기 중…' : '저장 대기 중…'; return; }
    /* 로컬 보관 상태와 계정 DB 동기화 완료 상태를 구분한다 — 기기 보관함에만 남은 미동기화 스냅샷이 있는데
       이전 계정 DB 저장 시각을 '계정 DB에 저장됨'으로 잘못 표시하지 않는다(이탈 pagehide 보관·동기화 실패 포함). */
    var loc = (S.auth.mode === 'member' && S.auth.uid) ? localUnsyncedSummary(S.auth.uid) : { count: 0, latestAt: '' };
    if (loc.count > 0) {
      var lhm = loc.latestAt.length >= 16 ? loc.latestAt.slice(11, 16) : '';
      el.textContent = '이 기기 보관함에 저장됨 — 계정 DB 미동기화' + (lhm ? ' · ' + lhm : '');
      el.classList.add('is-warn');
      return;
    }
    if (S.lastSavedAt) {
      var t = String(S.lastSavedAt);
      var hm = t.length >= 16 ? t.slice(11, 16) : '';
      if (S.lastSavedTo === 'db') { el.textContent = '계정 DB에 저장됨' + (hm ? ' · ' + hm : ''); return; }
      el.textContent = '계정 DB 표 없음 — 이 기기 보관함에 저장됨' + (hm ? ' · ' + hm : '');
      el.classList.add('is-warn');
      return;
    }
    if (S.dbState === 'local') { el.textContent = '계정 DB 표 없음 — 이 기기 보관함에 저장됩니다'; el.classList.add('is-warn'); }
    else if (S.dbState === 'ok') el.textContent = '변경하면 계정 DB에 자동 저장됩니다';
    else el.textContent = '불러오는 중…';
  }

  function pendingKey(uid, key) { return String(uid) + '|' + key; }
  function refreshDirtyFlag() {
    /* 전체 대기 레코드를 끝까지 순회해 집계한다 — 앞 레코드에서 단축 평가로 멈춰 뒤 레코드의 memoryOnly 가 빠지지 않게 */
    var sum = summarizePending(S.pending, S.auth.uid);
    var memOnly = sum.memoryOnly;
    S.dirty = sum.dirty;
    /* 소유자·epoch 구분 없이 어디에도 내구 저장되지 않은(메모리에만 있는) 대기 레코드 수 */
    S.memoryOnlyPending = memOnly;
    /* 현재 계정 기기 보관함에 남은 미동기화 스냅샷 — 로컬 보관 상태와 계정 DB 동기화 완료 상태를 구분한다 */
    var loc = (S.auth.mode === 'member' && S.auth.uid) ? localUnsyncedSummary(S.auth.uid) : { count: 0, latestAt: '' };
    S.localUnsyncedPending = loc.count;
    S.localUnsyncedAt = loc.latestAt;
  }
  /* 스냅샷 내용 지문 — updatedAt 같은 저장 시각을 빼고 정확한 스냅샷 바이트(내용)가 같은지 비교한다.
     내구성(durable)·경고(memoryOnly)는 키가 아니라 이 스냅샷 내용에 속한다. */
  function snapshotSig(period) {
    var s = serializePeriod(period);
    return JSON.stringify([s.year, s.half, s.info, s.profile, s.items]);
  }
  /* 편집 시점의 계정·기간 키·스냅샷을 그대로 붙잡은 저장 대기 레코드(계정+기간 단위) */
  function queuePending(uid, period, key, epoch) {
    if (!uid || !period) return null;
    var rec = {
      uid: String(uid), key: key || periodKey(period.year, period.half),
      year: normYear(period.year), half: normalizeHalf(period.half),
      snapshot: serializePeriod(period), epoch: (epoch != null ? epoch : S.epoch),
      seq: ++S.pendingSeq, queuedAt: Date.now(), failed: false, memoryOnly: false, durable: false
    };
    var prev = S.pending[pendingKey(rec.uid, rec.key)];
    if (prev && prev.uid === rec.uid) {
      /* 같은 계정·기간의 기존 대기 레코드라도 정확한 스냅샷 내용이 같을 때(재바인딩·같은 내용 수동 저장)에만
         memoryOnly·failed·durable 상태를 이어받는다. 내용이 바뀐 새 스냅샷은 이전 스냅샷의 durable=true 를
         절대 물려받지 않는다 — 새 스냅샷은 실제로 기기 보관함·계정 DB에 저장 확인되기 전까지 보호(durable=false) 상태다. */
      if (snapshotSig(prev.snapshot) === snapshotSig(rec.snapshot)) {
        rec.memoryOnly = prev.memoryOnly === true;
        rec.failed = prev.failed === true;
        if (prev.failedAt) rec.failedAt = prev.failedAt;
        if (prev.durable === true) rec.durable = true;
      }
      /* 이전 스냅샷이 아직 전송 중이면 superseded 로 표시 — 응답이 와도 되살아나 최신 스냅샷·보관본을 덮지 않게 한다 */
      if ((prev.seq || 0) > 0) prev.supersededBy = rec.seq;
    }
    S.pending[pendingKey(rec.uid, rec.key)] = rec;
    refreshDirtyFlag();
    return rec;
  }
  /* 같은 계정·기간의 저장 대기 레코드 중 rec 보다 더 새로운 편집(높은 seq)이 있으면 그것을 돌려준다 */
  function pendingNewerThan(uid, key, rec) {
    var live = S.pending[pendingKey(uid, key)];
    if (!live || live === rec) return null;
    return ((live.seq || 0) > (rec.seq || 0)) ? live : null;
  }
  /* 계정 전환 전 — 저장 대기를 이전 계정의 기기 보관함에 '미동기화'로 확정한다.
     기기 보관함에 실제로 저장된 항목만 대기 목록에서 지우고, 실패한 항목은 그대로 남겨
     재시도 기회를 유지하며 마지막 저장 실패 상태(lastSaveFailed)를 세운다(무음 유실 차단). */
  function preservePendingForSwitch() {
    var keys = Object.keys(S.pending);
    var failed = 0;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var rec = S.pending[k];
      if (!rec) { delete S.pending[k]; continue; }
      var saved = (rec.uid) ? saveLocalPeriod(rec.uid, rec.snapshot, { synced: false, seq: rec.seq }) : false;
      if (saved) delete S.pending[k];
      else {
        /* 기기 보관함에도 못 쓴 레코드는 메모리에만 있음(소유자·epoch)을 표시 — 무음 유실·공유 상태 소거 방지 */
        rec.memoryOnly = true; rec.failed = true; rec.failedAt = Date.now();
        failed++;
      }
    }
    if (failed) { S.lastSaveFailed = true; S.lastSaveError = 'local_storage_failed'; S.lastSavedTo = 'fail'; }
    else { S.lastSaveFailed = false; S.lastSaveError = ''; S.lastSavedTo = ''; }
    refreshDirtyFlag();
    return failed === 0;
  }

  function markDirty() {
    if (!isEditable()) return;
    var p = cur(); if (!p) return;
    queuePending(S.auth.uid, p, curKey());
    var failedLeft = Object.keys(S.pending).some(function (k) { var r = S.pending[k]; return !!r && (r.failed === true || r.memoryOnly === true); });
    if (!failedLeft) { S.lastSaveFailed = false; S.lastSaveError = ''; }
    renderSaveState();
    scheduleSave();
  }
  function scheduleSave() {
    if (!isEditable()) return;
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(function () { S.saveTimer = null; flushPending(false); }, 900);
  }
  function stillSameAccount(rec) {
    return S.auth.mode === 'member' && S.auth.uid === rec.uid && S.epoch === rec.epoch;
  }
  async function commitPending(rec, manual) {
    var uid = rec.uid;
    var snap = serializePeriod(rec.snapshot, rec.year, rec.half);
    snap.updatedAt = new Date().toISOString();
    var same = stillSameAccount(rec);
    var dbErr = null, savedTo = 'local', serverUpdatedAt = '';
    if (same && S.dbState !== 'local' && S.dbState !== 'pending') {
      var r = await dbSave(uid, snap);
      if (!stillSameAccount(rec)) {
        /* 기다리는 사이 계정·세션이 바뀌었다 — 응답을 현재 계정 화면에 반영하지 않고
           편집을 이전 계정의 기기 보관함에 '미동기화'로 남긴다.
           더 새로운 편집이 있으면 그쪽을 남기고, 기기 보관함 저장 실패도 숨기지 않는다. */
        var staleNewer = pendingNewerThan(uid, rec.key, rec);
        var okStale = staleNewer
          ? saveLocalPeriod(uid, staleNewer.snapshot, { synced: false, seq: staleNewer.seq })
          : saveLocalPeriod(uid, snap, { synced: false, seq: rec.seq });
        return { ok: false, stale: true, savedTo: okStale ? 'local' : 'none' };
      }
      if (r && r.ok) {
        S.dbState = 'ok';
        savedTo = 'db';
        serverUpdatedAt = String(r.updatedAt || snap.updatedAt);
      } else {
        S.dbState = 'local';
        dbErr = (r && r.error) || 'db_error';
      }
    }
    if (savedTo === 'db') {
      snap.updatedAt = serverUpdatedAt;
      /* 전송 중에는 rec 가 S.pending 에 고정되어 있으므로, 슬롯이 비었거나 이 rec 뿐이고
         더 새로운 편집으로 대체되지 않았을 때만 동기화 보관본을 쓴다(낮은 seq 가 최신 미동기화 보관본을 덮지 않음) */
      var slotDb = S.pending[pendingKey(uid, rec.key)];
      if ((!slotDb || slotDb === rec) && !(rec.supersededBy && rec.supersededBy > (rec.seq || 0))) saveLocalPeriod(uid, snap, { synced: true, seq: rec.seq });
      if (S.periods[rec.key] && serverUpdatedAt > String(S.periods[rec.key].updatedAt || '')) S.periods[rec.key].updatedAt = serverUpdatedAt;
      rec.failed = false; rec.memoryOnly = false; rec.durable = true;
      /* 이 레코드 하나의 성공 — 같은 계정·세션의 다른 실패 레코드나 메모리에만 남은 레코드가 있으면 실패 상태를 유지 */
      var otherFailed = Object.keys(S.pending).some(function (k) {
        var x = S.pending[k]; if (!x || x === rec) return false;
        return x.memoryOnly === true || (x.failed === true && x.uid === rec.uid && x.epoch === rec.epoch);
      });
      if (!otherFailed) { S.lastSaveFailed = false; S.lastSaveError = ''; }
      S.lastSavedAt = serverUpdatedAt; S.lastSavedTo = 'db';
      return { ok: true, savedTo: 'db' };
    }
    /* 기다리는 사이 같은 기간에 더 새로운 편집이 대기 중이면 이전 스냅샷으로 기기 보관함을 덮지 않고
       다음 차례에 그 최신 레코드를 저장하도록 넘긴다 */
    var newerLocal = pendingNewerThan(uid, rec.key, rec);
    if (newerLocal) return { ok: true, savedTo: 'superseded' };
    /* 더 새로운 스냅샷으로 대체된 레코드는 슬롯이 비었더라도(pagehide 저장으로 정리됨) 최신 보관본을 덮지 않는다 */
    if (rec.supersededBy && rec.supersededBy > (rec.seq || 0)) return { ok: true, savedTo: 'superseded' };
    /* 계정 DB로 저장하지 못했거나(표 없음·오류·연결 전) — 이 기기 계정 보관함에 '미동기화'로 저장 */
    var okLocal = saveLocalPeriod(uid, snap, { synced: false, seq: rec.seq });
    if (!same) return { ok: false, stale: true, savedTo: okLocal ? 'local' : 'none' };
    if (!okLocal) {
      /* 기기 보관함에도 못 쓴 레코드 — 메모리에만 남았음을 레코드에 표시(소유자·epoch 별 내구성 구분) */
      rec.memoryOnly = true; rec.failed = true; rec.failedAt = Date.now();
      S.lastSaveFailed = true; S.lastSaveError = 'local_storage_failed'; S.lastSavedTo = 'fail';
      if (manual) toast('저장하지 못했습니다 — 이 기기 저장소(localStorage)에 쓸 수 없습니다. 브라우저 저장 공간·시크릿 모드를 확인하세요.', 'warn');
      return { ok: false, savedTo: 'none', error: 'local_storage_failed' };
    }
    rec.failed = false; rec.memoryOnly = false; rec.durable = true;
    /* 이 레코드 하나의 성공 — 다른 실패·메모리 전용 레코드가 남아 있으면 실패 상태를 지우지 않는다 */
    var otherFailedLocal = Object.keys(S.pending).some(function (k) {
      var x = S.pending[k]; if (!x || x === rec) return false;
      return x.memoryOnly === true || (x.failed === true && x.uid === rec.uid && x.epoch === rec.epoch);
    });
    if (!otherFailedLocal) { S.lastSaveFailed = false; S.lastSaveError = ''; }
    S.lastSavedAt = snap.updatedAt; S.lastSavedTo = savedTo;
    if (S.periods[rec.key] && !S.pending[pendingKey(uid, rec.key)] && S.periods[rec.key].updatedAt !== snap.updatedAt) {
      S.periods[rec.key].updatedAt = snap.updatedAt;
    }
    if (manual && dbErr) toast('계정 DB에 저장하지 못해 이 기기의 계정 보관함에 저장했습니다. (' + errText(dbErr) + ')', 'warn');
    return { ok: true, savedTo: savedTo };
  }
  /* 저장 대기 레코드를 순서대로 소비한다 — 레코드가 자기 기간 키·스냅샷을 들고 있어
     실행 시점의 현재 기간(cur())을 저장하지 않는다. */
  async function flushPending(manual) {
    if (!isEditable()) return;
    if (manual) S.manualToast = true;
    if (S.flushing) { S.flushAgain = true; return; }
    S.flushing = true; S.saving = true; renderSaveState();
    try {
      var skip = {};   /* 이번 실행에서 실패해 다시 시도하지 않을 레코드(자동 반복 없음) */
      while (true) {
        var keys = Object.keys(S.pending).filter(function (pk) { return !skip[pk] && !S.inflight[pk]; });
        if (!keys.length) break;
        var halt = false;
        for (var i = 0; i < keys.length; i++) {
          var pk = keys[i];
          var rec = S.pending[pk];
          if (!rec) continue;
          if (S.inflight[pk] === rec) continue;
          /* 전송 중(in-flight)에도 레코드를 S.pending 에 고정해 둔다 — await 동안 소유자·epoch·seq 가 묶인
             레코드가 이탈 보호(beforeunload)·pagehide 재저장·memoryOnly 카운트에서 사라지지 않게 한다.
             같은 레코드는 S.inflight 로 표시해 중복 전송하지 않는다. */
          S.inflight[pk] = rec;
          var res;
          try {
            res = await commitPending(rec, !!S.manualToast);
          } finally {
            if (S.inflight[pk] === rec) delete S.inflight[pk];
          }
          S.manualToast = false;
          if (res && res.ok) {
            /* 전송 성공 — 그 사이 같은 기간에 더 새 편집(높은 seq)이 들어와 슬롯을 차지했으면 그 레코드를
               남기고 다음 반복에서 저장한다. 슬롯이 이번 rec 뿐이면(또는 다른 경로로 이미 정리됐으면) 해제한다 */
            if (S.pending[pk] === rec) delete S.pending[pk];
            continue;
          }
          if (res && res.stale) {
            /* 이전 계정 레코드 — 기기 보관함에도 못 남겼으면 유실되지 않게 대기 목록에 되돌린다(반복 시도 없음) */
            if (res.savedTo === 'none') {
              var staleNow = S.pending[pk];
              var staleSuperseded = !!(rec.supersededBy && rec.supersededBy > (rec.seq || 0));
              if (!staleSuperseded && (!staleNow || staleNow === rec || (staleNow.seq || 0) <= (rec.seq || 0))) { rec.failedAt = Date.now(); rec.failed = true; rec.memoryOnly = true; S.pending[pk] = rec; }
              skip[pk] = true;
            } else if (S.pending[pk] === rec) {
              delete S.pending[pk];
            }
            continue;
          }
          if (rec.uid === S.auth.uid) {
            /* await 동안 사용자가 같은 기간을 더 새로 편집했으면(높은 seq) 새 레코드를 보존하고
               이전 rec 로 덮어쓰지 않는다 — 다음 반복에서 최신 레코드를 저장 시도한다.
               더 새로운 스냅샷으로 대체된(superseded) rec 은 슬롯이 비었더라도(pagehide 저장으로 정리됨) 되살리지 않는다. */
            if (rec.supersededBy && rec.supersededBy > (rec.seq || 0)) continue;
            var newerRec = S.pending[pk];
            if (newerRec && newerRec !== rec && (newerRec.seq || 0) > (rec.seq || 0)) continue;
            rec.failedAt = Date.now();
            S.pending[pk] = rec;   /* 다음 편집·수동 저장 때 다시 시도(자동 반복 없음) */
            skip[pk] = true;
            halt = true; break;
          }
        }
        if (halt) break;
        if (S.flushAgain) S.flushAgain = false;
      }
    } finally {
      S.flushing = false; S.saving = false;
      refreshDirtyFlag();
      /* 실패·메모리 전용으로 남은 대기 레코드가 하나도 없을 때만 실패 상태 해제(레코드 단위로 관리) */
      var anyLeft = Object.keys(S.pending).some(function (k) { var r = S.pending[k]; return !!r && (r.failed === true || r.memoryOnly === true); });
      if (!anyLeft && S.lastSaveFailed) { S.lastSaveFailed = false; S.lastSaveError = ''; }
      renderSaveState();
    }
  }
  /* BFCache 복귀(pageshow — 같은 문서로 되돌아온 경우) 시 현재 계정의 기기 보관함에 남은 미동기화 스냅샷을
     다시 계정 DB 동기화 대기(requeue)로 올린다. 이미 대기·전송 중인 레코드나 더 새로운 편집은 덮지 않고
     중복 저장을 만들지 않는다. 내용이 정확히 같은 스냅샷이면 로컬 내구성만 다시 확인한다. */
  function resumeUnsyncedPending() {
    if (!S.booted || !S.lawsData) return 0;
    if (S.auth.mode !== 'member' || !S.auth.uid) return 0;
    if (S.dbState === 'pending') return 0;   /* 인증 전환·초기 불러오기 중에는 loadMemberData 가 복원한다 */
    var uid = S.auth.uid;
    var store = loadLocalStore(uid);
    var requeued = 0, rehydrated = 0;
    Object.keys(store.meta).forEach(function (k) {
      var m = store.meta[k];
      if (!m || m.unsynced !== true) return;
      var snap = store.periods[k];
      if (!snap || typeof snap !== 'object') return;
      var pk = pendingKey(uid, k);
      var live = S.pending[pk] || null;
      var inflight = !!S.inflight[pk];
      if (live) {
        /* 내용이 정확히 같은 스냅샷이면 재큐·중복 전송 없이 로컬 내구성 메타데이터만 복구 */
        if (snapshotSig(live.snapshot) === snapshotSig(snap)) {
          if (live.durable !== true || live.memoryOnly === true || live.failed === true) {
            live.durable = true; live.memoryOnly = false; live.failed = false;
            rehydrated++;
          }
          return;
        }
        /* 전송 중이거나 더 새로운 편집(높은 seq)이 이미 대기 중이면 보관본으로 덮지 않는다 */
        if (inflight) return;
        if ((live.seq || 0) >= (Number(m.seq) || 0)) return;
      }
      if (inflight) return;
      var p = normalizePeriod(snap, snap.year, snap.half);
      var rec = queuePending(uid, p, k, S.epoch);
      if (!rec) return;
      rec.durable = true;   /* 기기 보관함에 실제로 저장된 스냅샷 — 로컬 내구성 확인(계정 DB 동기화는 대기) */
      requeued++;
    });
    if (requeued || rehydrated) { refreshDirtyFlag(); renderSaveState(); }
    if (requeued) scheduleSave();
    return requeued;
  }
  /* 내구 저장이 확인되지 않은 저장 대기 스냅샷을 페이지 이탈 전에 알리고(beforeunload),
     떠날 때 기기 보관함 저장을 한 번 더 시도한다(pagehide) — 메모리 전용·전송 중·방금 편집한 새 스냅샷 포함 */
  function persistMemoryOnlyPending() {
    var keys = Object.keys(S.pending);
    var failedNow = false;
    for (var i = 0; i < keys.length; i++) {
      var pk = keys[i];
      var rec = S.pending[pk];
      if (!rec || !rec.uid) continue;
      /* 정확한 이 스냅샷이 이미 기기 보관함·계정 DB에 내구 저장된 경우에만 건너뛴다.
         durable 은 스냅샷에 속하므로, 내용이 바뀐 새 스냅샷(durable=false)은 pagehide 때 저장을 시도한다. */
      if (rec.durable === true && rec.memoryOnly !== true) continue;
      if (saveLocalPeriod(rec.uid, rec.snapshot, { synced: false, seq: rec.seq })) {
        rec.memoryOnly = false; rec.failed = false; rec.durable = true;
        /* 전송 중(in-flight) 레코드는 응답이 올 때까지 대기 목록에 고정한 채 내구성만 표시한다 */
        if (S.inflight[pk] === rec) { rec.memoryOnly = false; rec.failed = false; rec.durable = true; }
        else delete S.pending[pk];
      } else {
        /* 기기 보관함에도 못 쓴 스냅샷 — 메모리에만 남았음을 표시하고 경고·이탈 보호를 유지한다 */
        rec.memoryOnly = true; rec.failed = true;
        if (!rec.failedAt) rec.failedAt = Date.now();
        failedNow = true;
      }
    }
    if (failedNow) { S.lastSaveFailed = true; S.lastSaveError = 'local_storage_failed'; S.lastSavedTo = 'fail'; }
    refreshDirtyFlag();
    var anyLeft = Object.keys(S.pending).some(function (k) { var r = S.pending[k]; return !!r && (r.failed === true || r.memoryOnly === true); });
    if (!anyLeft && S.lastSaveFailed) { S.lastSaveFailed = false; S.lastSaveError = ''; }
    /* pagehide 로 기기 보관함에만 저장(미동기화)된 상태를 화면 라벨에도 바로 반영한다 */
    renderSaveState();
  }
  function bindUnloadGuard() {
    if (!root || typeof root.addEventListener !== 'function') return;
    root.addEventListener('beforeunload', function (e) {
      /* 이탈하면 사라질 수 있는 스냅샷 — durable=true 로 확인된 레코드만 보호 대상에서 제외한다 */
      var anyUnstored = Object.keys(S.pending).some(function (k) { var r = S.pending[k]; return !!r && r.durable !== true; });
      if (!anyUnstored) return;
      e.preventDefault();
      e.returnValue = '';
      return '';
    });
    root.addEventListener('pagehide', function () { persistMemoryOnlyPending(); });
    root.addEventListener('pageshow', function () { resumeUnsyncedPending(); });
  }
  async function saveNow(manual) {
    if (!isEditable()) return;
    var p = cur(); if (!p) return;
    queuePending(S.auth.uid, p, curKey());
    await flushPending(!!manual);
  }

  /* ------------------------------ 화면 머리(셸) ------------------------------ */
  function yearOptions() {
    var set = {};
    if (isEditable()) {
      var now = new Date().getFullYear();
      for (var y = now - 3; y <= now + 2; y++) set[y] = 1;
    }
    Object.keys(S.periods).forEach(function (k) { var p = S.periods[k]; if (p) set[p.year] = 1; });
    set[S.year] = 1;
    var list = Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
    if (!isEditable()) list = list.filter(function (y) { return Object.keys(S.periods).some(function (k) { return S.periods[k] && S.periods[k].year === y; }); });
    return list.length ? list : [S.year];
  }

  function shellHtml(editable) {
    var modeBar = editable
      ? '<div class="lr-modebar" id="lrModeBar"><span><span class="lr-mode-badge">정회원 저장 모드</span> · 법규등록부 편집·연도/반기별 저장·Excel/PDF 출력이 가능합니다.</span><span class="lr-save-state" id="lrSaveState">—</span></div>'
      : '<div class="lr-guest-banner" id="lrGuestBanner"><p><span class="lr-sample-badge">법규등록부·준수평가 예시</span> 지금은 대표 샘플을 보여 주는 <b>읽기 전용 체험 뷰</b>입니다. 수정·저장·Excel/PDF 내보내기는 <b>정회원 로그인</b> 후 연도·반기별로 사용할 수 있습니다.</p><button type="button" class="lr-btn lr-btn-primary" data-lr-act="login">정회원 로그인</button></div>';
    return '<div class="lr-card">'
      + '<div class="lr-head">'
      + '<div class="lr-head-txt">'
      + '<p class="lr-kicker">현장 실무 · 법규등록부 · 준수평가</p>'
      + '<h2 class="lr-title">HSE 법규등록부 및 법규준수평가</h2>'
      + '<p class="lr-sub">사업장에 적용되는 안전·보건·환경 법규를 등록하고, 연도·반기(상반기/하반기) 단위로 적용 여부·준수 판정·증빙·개선조치를 기록합니다. 법령 후보는 저장소의 법령 데이터(lawsData.json)에서 가져오며, 입력 내용은 정회원 계정에만 저장됩니다.</p>'
      + '</div>'
      + '<span class="lr-badge">ISO 45001 · ISO 14001 법규준수평가 대응</span>'
      + '</div>'
      + '<p class="lr-basis"><b>법적 근거</b> ' + esc(LEGAL_BASIS) + ' <span class="lr-basis-iso">' + esc(ISO_LINE) + '</span></p>'
      + modeBar
      + '<div id="lrPeriodBar" class="lr-periodbar"></div>'
      + '<div id="lrToolbar" class="lr-toolbar"></div>'
      + '<section class="lr-sec" aria-label="평가 기본정보">'
      + '<p class="lr-sec-t">평가 기본정보 <span class="lr-hint">보고서 머리글에 표시됩니다. 사업장명·담당자·부서에는 개인정보·회사 기밀을 적지 말고, 입력값은 계정 저장 데이터에만 포함됩니다.</span></p>'
      + '<div id="lrInfoGrid" class="lr-info-grid"></div>'
      + '</section>'
      + '<section class="lr-sec" aria-label="사업장 프로파일 빠른 필터">'
      + '<p class="lr-sec-t">사업장 프로파일 빠른 필터</p>'
      + '<p class="lr-sec-sub">해당하는 조건만 고르면 법령 데이터에서 추천 법령을 보여 줍니다. 추천은 후보 제시일 뿐이며 최종 적용 여부는 법령 원문과 관할 기관 확인으로 판단하세요.</p>'
      + '<div id="lrProfileBox"></div>'
      + '<div id="lrRecBox" class="lr-rec" style="margin-top:10px"></div>'
      + '</section>'
      + '<details class="lr-details" id="lrCatalog">'
      + '<summary>법규 후보에서 직접 등록 <small>lawsData.json 국내 법령 · 핵심 의무 체크포인트 · 개별 조항 등록</small></summary>'
      + '<div class="lr-details-body">'
      + '<div class="lr-cat-search-row"><input id="lrCatalogQ" class="lr-input" type="text" placeholder="법령명·약칭·키워드 검색 (예: 화관법, 위험물, 대기)" aria-label="법규 후보 검색" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-form-type="other"></div>'
      + '<div id="lrCatalogList"></div>'
      + '<div class="lr-custom" id="lrCustomForm">'
      + '<p class="lr-sec-t">직접 항목 추가 <span class="lr-hint">법령 데이터에 없는 사내 기준·고시·자치법규 등을 직접 등록할 때</span></p>'
      + '<div class="lr-custom-grid">'
      + '<label class="lr-field"><span>법령·규정명 *</span><input class="lr-input" id="lrCustomLaw" data-lr-custom="lawName" type="text" placeholder="예: 사업장 안전보건규정"></label>'
      + '<label class="lr-field"><span>약칭</span><input class="lr-input" id="lrCustomShort" data-lr-custom="lawShort" type="text" placeholder="예: 사내규정"></label>'
      + '<label class="lr-field"><span>조항·근거</span><input class="lr-input" id="lrCustomRef" data-lr-custom="ref" type="text" placeholder="예: 제12조 / 고시 제3호"></label>'
      + '<label class="lr-field"><span>대상</span><input class="lr-input" id="lrCustomTarget" data-lr-custom="target" type="text" placeholder="예: 생산부서 전원"></label>'
      + '<label class="lr-field"><span>주기</span><input class="lr-input" id="lrCustomPeriod" data-lr-custom="period" type="text" placeholder="예: 매월 1회"></label>'
      + '</div>'
      + '<label class="lr-field"><span>의무 내용 *</span><textarea class="lr-textarea" id="lrCustomReq" data-lr-custom="requirement" placeholder="이행해야 할 의무를 적어 주세요."></textarea></label>'
      + '<div style="margin-top:6px"><button type="button" class="lr-btn lr-btn-teal" data-lr-act="add-custom">직접 항목 추가</button></div>'
      + '</div>'
      + '</div>'
      + '</details>'
      + '<section class="lr-sec" aria-label="준수평가 요약">'
      + '<p class="lr-sec-t">준수평가 요약</p>'
      + '<div id="lrSummary"></div>'
      + '</section>'
      + '<div id="lrFilters" class="lr-filters"></div>'
      + '<p id="lrCount" class="lr-count"></p>'
      + '<ul id="lrList" class="lr-list"></ul>'
      + '<p class="lr-foot-note">법규등록부·준수평가는 자기평가 보조 도구입니다. 법적 판단의 근거로 사용할 때에는 반드시 각 법령·규정 원문과 관할 기관의 해석을 확인하세요. 법령 데이터 기준일: <span id="lrDataAsOf">' + esc(S.dataAsOf || '-') + '</span>.</p>'
      + '<div id="lrToast" class="lr-toast" role="status" aria-live="polite"></div>'
      + '</div>';
  }

  function mountAll() {
    var app = $('legalRegApp'); if (!app) return;
    var a = S.auth;
    if (a.mode === 'pending' || (!S.lawsData)) {
      app.setAttribute('data-lr-mode', 'pending');
      app.innerHTML = '<div class="lr-card"><div class="lr-loading">회원 상태를 확인하는 중…</div></div>';
      return;
    }
    var editable = isEditable();
    app.setAttribute('data-lr-mode', editable ? 'member' : 'guest');
    app.innerHTML = shellHtml(editable);
    /* 비회원(읽기 전용)은 직접 추가 폼도 잠근다 — 법규 검색·조항 보기는 탐색용으로 열어 둔다 */
    if (!editable) {
      app.querySelectorAll('#lrCustomForm input, #lrCustomForm textarea, #lrCustomForm button').forEach(function (el) { el.disabled = true; });
    }
    renderPeriodBar(); renderToolbar(); renderInfo(); renderProfile(); renderRec(); renderCatalogList();
    renderSummary(); renderFilters(); renderList(); renderSaveState();
  }

  function renderPeriodBar() {
    var el = $('lrPeriodBar'); if (!el) return;
    var years = yearOptions();
    var html = '<span class="lr-periodbar-l">평가 기간</span>'
      + '<select id="lrYear" class="lr-year-sel" aria-label="평가 연도">'
      + years.map(function (y) { return '<option value="' + y + '"' + (y === S.year ? ' selected' : '') + '>' + y + '년</option>'; }).join('')
      + '</select>'
      + '<div class="lr-half-seg" role="group" aria-label="평가 반기">'
      + ['H1', 'H2'].map(function (h) {
        var on = S.half === h;
        return '<button type="button" class="lr-half-btn' + (on ? ' is-on' : '') + '" data-lr-act="half" data-lr-val="' + h + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + (h === 'H1' ? '상반기 H1' : '하반기 H2') + '</button>';
      }).join('')
      + '</div>'
      + '<button type="button" class="lr-btn lr-btn-sm" data-lr-act="copy-prev"' + (isEditable() ? '' : ' disabled title="회원 로그인 후 사용 가능"') + '>' + '직전 반기 등록 항목 복사해 새 반기 시작</button>'
      + '<span class="lr-period-label" id="lrPeriodLabel">' + esc(periodLabel(S.year, S.half)) + '<small>준수평가</small></span>';
    el.innerHTML = html;
  }

  function renderToolbar() {
    var el = $('lrToolbar'); if (!el) return;
    var editable = isEditable();
    var dis = editable ? '' : ' disabled title="정회원 로그인 후 사용 가능"';
    var html = '';
    if (editable) html += '<button type="button" class="lr-btn lr-btn-primary" data-lr-act="save" id="lrSaveBtn">계정에 저장</button>';
    html += '<button type="button" class="lr-btn lr-btn-green" data-lr-act="xlsx" id="lrXlsxBtn"' + dis + '>Excel(.xlsx)</button>';
    html += '<button type="button" class="lr-btn lr-btn-teal" data-lr-act="csv" id="lrCsvBtn"' + dis + '>CSV</button>';
    html += '<button type="button" class="lr-btn" data-lr-act="print" id="lrPrintBtn"' + dis + '>PDF 인쇄</button>';
    html += '<span class="lr-spacer"></span>';
    html += '<button type="button" class="lr-btn lr-btn-ghost" data-lr-act="json-export" id="lrJsonExportBtn"' + dis + '>JSON 백업</button>';
    html += '<button type="button" class="lr-btn lr-btn-ghost" data-lr-act="json-import" id="lrJsonImportBtn"' + dis + '>JSON 불러오기</button>';
    html += '<input type="file" id="lrJsonImport" accept="application/json,.json" hidden' + (editable ? '' : ' disabled') + '>';
    html += '<button type="button" class="lr-btn lr-btn-red" data-lr-act="reset" id="lrResetBtn"' + dis + '>이 반기 초기화</button>';
    el.innerHTML = html;
  }

  function renderInfo() {
    var el = $('lrInfoGrid'); if (!el) return;
    var p = cur(); var info = p ? p.info : {};
    var editable = isEditable();
    function f(id, key, label, ph) {
      return '<label class="lr-field" for="' + id + '"><span>' + label + '</span><input class="lr-input" id="' + id + '" data-lr-info="' + key + '" type="text" value="' + esc(info[key] || '') + '" placeholder="' + ph + '"' + (editable ? '' : ' disabled') + ' autocomplete="off" data-lpignore="true" data-1p-ignore="true"></label>';
    }
    el.innerHTML = f('lrInfoSiteName', 'siteName', '사업장명', '예: 제1공장 (선택 입력)')
      + f('lrInfoEvaluator', 'evaluator', '평가 담당자', '예: HSE 담당')
      + f('lrInfoDept', 'dept', '담당 부서', '예: 안전환경팀')
      + '<div class="lr-field"><span>평가 기간</span><div class="lr-input" style="background:#f8fafc;display:flex;align-items:center">' + esc(periodLabel(S.year, S.half)) + '</div></div>';
  }

  function renderProfile() {
    var el = $('lrProfileBox'); if (!el) return;
    var p = cur(); var pf = p ? p.profile : {};
    var editable = isEditable();
    var html = '<div class="lr-prof-top"><label class="lr-field" for="lrEmployees" style="flex:0 1 190px"><span>상시근로자 수</span><select id="lrEmployees" class="lr-select"' + (editable ? '' : ' disabled') + '>'
      + EMP_OPTIONS.map(function (o) { return '<option value="' + o.val + '"' + ((pf.employees || '') === o.val ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('')
      + '</select></label></div>'
      + '<div class="lr-prof-grid">'
      + PROFILE_TOGGLES.map(function (t) {
        var on = !!pf[t.key];
        return '<button type="button" class="lr-prof-toggle' + (on ? ' is-on' : '') + '" data-lr-act="prof" data-lr-key="' + t.key + '" aria-pressed="' + (on ? 'true' : 'false') + '"' + (editable ? '' : ' disabled') + '>' + esc(t.label) + '</button>';
      }).join('')
      + '</div>';
    el.innerHTML = html;
  }

  function registeredCount(lawId) {
    var p = cur(); if (!p) return 0;
    return p.items.filter(function (it) { return it && it.lawId === lawId; }).length;
  }

  function renderRec() {
    var el = $('lrRecBox'); if (!el) return;
    var p = cur(); if (!p) { el.innerHTML = ''; return; }
    var recs = recommendLaws(p.profile, S.lawsData);
    var editable = isEditable();
    var html = '<div class="lr-sec-sub" style="margin-bottom:6px"><b style="color:#0f172a">추천 법령</b> · ' + recs.length + '건 (조건에 맞는 후보, 법령 데이터 기준)</div>';
    if (!recs.length) { el.innerHTML = html + '<p class="lr-hint">추천할 법령이 없습니다. 아래 「법규 후보에서 직접 등록」을 이용하세요.</p>'; return; }
    html += '<div style="margin-bottom:6px"><button type="button" class="lr-btn lr-btn-sm lr-btn-teal" data-lr-act="add-all-rec"' + (editable ? '' : ' disabled') + '>추천 법령 핵심의무 전체 등록</button></div>';
    html += '<ul class="lr-rec-list">' + recs.map(function (r) {
      var n = registeredCount(r.lawId);
      var allDone = r.checkpointCount > 0 && n >= r.checkpointCount;
      return '<li class="lr-rec-row" data-lr-rec="' + esc(r.lawId) + '">'
        + '<div class="lr-rec-main"><span class="lr-rec-name">' + esc(r.name) + '</span><span class="lr-rec-short">' + esc(r.short) + '</span>'
        + '<span class="lr-rec-reason">' + esc(r.reasons.join(' · ')) + (n ? ' · 등록 ' + n + '건' : '') + '</span></div>'
        + '<button type="button" class="lr-btn lr-btn-xs" data-lr-act="add-law" data-lr-id="' + esc(r.lawId) + '"' + ((!editable || allDone) ? ' disabled' : '') + '>' + (allDone ? '등록됨' : '핵심의무 ' + r.checkpointCount + '건 등록') + '</button>'
        + '</li>';
    }).join('') + '</ul>';
    el.innerHTML = html;
  }

  function renderCatalogList() {
    var el = $('lrCatalogList'); if (!el) return;
    var q = trim(S.ui.catalogQ || '').toLowerCase();
    var editable = isEditable();
    var list = S.catalog.filter(function (law) {
      if (!q) return true;
      var hay = [law.id, law.name, law.short, law.kind, law.authority, law.summary].concat(law.keywords || []).join(' ').toLowerCase();
      return hay.indexOf(q) > -1;
    });
    if (!list.length) { el.innerHTML = '<p class="lr-hint" style="padding:6px 2px">검색 결과가 없습니다. 다른 검색어를 입력해 보세요.</p>'; return; }
    el.innerHTML = list.map(function (law) {
      var open = !!S.ui.expanded[law.id];
      var n = registeredCount(law.id);
      var artsHtml = '';
      if (open) {
        artsHtml = '<div class="lr-arts" id="lrArts-' + esc(law.id) + '">' + (law.articles.length ? law.articles.map(function (a) {
          return '<div class="lr-art"><div class="lr-art-main"><span class="lr-art-no">' + esc(a.no) + '</span><span class="lr-art-title">' + esc(a.title) + '</span>'
            + '<span class="lr-art-meta">대상: ' + esc(a.target || '-') + ' · 주기: ' + esc(a.period || '-') + '</span></div>'
            + '<button type="button" class="lr-btn lr-btn-xs" data-lr-act="add-art" data-lr-id="' + esc(law.id) + '" data-lr-idx="' + a.idx + '"' + (editable ? '' : ' disabled') + '>+ 등록</button></div>';
        }).join('') : '<p class="lr-hint" style="padding:8px 10px">등록된 조항 데이터가 없습니다.</p>') + '</div>';
      }
      return '<div class="lr-cat" data-lr-cat="' + esc(law.id) + '">'
        + '<div class="lr-cat-head">'
        + '<div class="lr-cat-name"><b>' + esc(law.name) + '</b>'
        + (law.short && law.short !== law.name ? ' <span class="lr-rec-short">' + esc(law.short) + '</span>' : '')
        + '<span class="lr-cat-meta">' + esc([law.kind, law.authority, law.eff ? '시행 ' + law.eff : ''].filter(Boolean).join(' · ')) + (n ? ' · 등록 ' + n + '건' : '') + '</span></div>'
        + '<div class="lr-cat-btns">'
        + '<button type="button" class="lr-btn lr-btn-xs" data-lr-act="add-law" data-lr-id="' + esc(law.id) + '"' + (editable ? '' : ' disabled') + '>핵심의무 ' + law.checkpoints.length + '건 등록</button>'
        + '<button type="button" class="lr-btn lr-btn-xs lr-btn-ghost" data-lr-act="arts" data-lr-id="' + esc(law.id) + '" aria-expanded="' + (open ? 'true' : 'false') + '">조항 ' + law.articles.length + '개 ' + (open ? '접기' : '보기') + '</button>'
        + '</div>'
        + '</div>'
        + artsHtml
        + '</div>';
    }).join('');
  }

  function rateText(r) { return r == null ? '—' : r + '%'; }

  function renderSummary() {
    var el = $('lrSummary'); if (!el) return;
    var p = cur();
    if (!p) { el.innerHTML = '<p class="lr-hint">이 반기의 자료가 없습니다.</p>'; return; }
    var s = computeSummary(p.items);
    var issues = s.noncompliant + s.partial;
    var html = '<div class="lr-kpis">'
      + '<div class="lr-kpi"><p class="lr-kpi-label">총 등록 법규</p><p class="lr-kpi-val" id="lrKpiTotal">' + s.total + '<small>건</small></p><p class="lr-kpi-sub">연도·반기 등록 항목</p></div>'
      + '<div class="lr-kpi"><p class="lr-kpi-label">해당 법규</p><p class="lr-kpi-val" id="lrKpiApplicable">' + s.applicable + '<small>건</small></p><p class="lr-kpi-sub">비해당 ' + s.na + '건 제외</p></div>'
      + '<div class="lr-kpi lr-kpi-rate"><p class="lr-kpi-label">준수율 (평가 완료 기준)</p><p class="lr-kpi-val" id="lrKpiRate">' + rateText(s.rate).replace('%', '<small>%</small>') + '</p><p class="lr-kpi-sub" id="lrKpiRateSub">평가 완료 ' + s.evaluated + '/' + s.applicable + '건 기준 (준수 ÷ 평가 완료)' + (s.unassessed ? ' · 미평가 ' + s.unassessed + '건 제외' : '') + '</p></div>'
      + '<div class="lr-kpi lr-kpi-issue"><p class="lr-kpi-label">미준수 · 일부미흡</p><p class="lr-kpi-val" id="lrKpiIssues">' + issues + '<small>건</small></p><p class="lr-kpi-sub">미준수 ' + s.noncompliant + ' · 일부미흡 ' + s.partial + '</p></div>'
      + '</div>';
    html += '<div class="lr-status-chips">'
      + '<span class="lr-chip lr-chip-ok" data-lr-chip="compliant">준수 <b>' + s.compliant + '</b></span>'
      + '<span class="lr-chip lr-chip-partial" data-lr-chip="partial">일부미흡 <b>' + s.partial + '</b></span>'
      + '<span class="lr-chip lr-chip-non" data-lr-chip="noncompliant">미준수 <b>' + s.noncompliant + '</b></span>'
      + '<span class="lr-chip lr-chip-un" data-lr-chip="unassessed">미평가 <b>' + s.unassessed + '</b></span>'
      + '<span class="lr-chip lr-chip-na" data-lr-chip="na">비해당 <b>' + s.na + '</b></span>'
      + '</div>'
      + '<p class="lr-hint lr-rate-note" id="lrRateNote">' + esc(RATE_DENOM_NOTE) + ' 평가 범위: 평가 완료 ' + s.evaluated + '/' + s.applicable + '건' + (s.coverage == null ? '' : ' (' + s.coverage + '%)') + '.</p>';

    if (s.byLaw.length) {
      html += '<div class="lr-bylaw" id="lrByLaw">' + s.byLaw.map(function (g) {
        var w = g.rate == null ? 0 : Math.max(0, Math.min(100, g.rate));
        return '<div class="lr-bylaw-row" data-lr-bylaw="' + esc(g.lawId) + '">'
          + '<span class="lr-bylaw-name" title="' + esc(g.lawName) + '">' + esc(g.lawShort || g.lawName) + '</span>'
          + '<div class="lr-bar' + (g.rate != null && g.rate < 70 ? ' is-low' : '') + '"><i style="width:' + w + '%"></i></div>'
          + '<span class="lr-bylaw-pct">' + rateText(g.rate) + '</span>'
          + '<span class="lr-bylaw-meta">해당 ' + g.applicable + ' · 준수 ' + g.compliant + ' · 일부미흡 ' + g.partial + ' · 미준수 ' + g.noncompliant + ' · 미평가 ' + g.unassessed + (g.na ? ' · 비해당 ' + g.na : '') + '</span>'
          + '</div>';
      }).join('') + '</div>';
    }

    var tr = buildTrend(periodObjects());
    if (tr.length) {
      var ck = curKey();
      html += '<div class="lr-trend" id="lrTrend"><p class="lr-trend-t">반기 추이 비교 (연도 · 상반기/하반기)</p>'
        + '<div class="lr-trend-row lr-trend-head"><span>기간</span><span>전체 준수율</span><span>전기 대비</span><span>법령별 준수율</span></div>'
        + tr.map(function (e) {
          var dcls = e.delta == null ? 'is-flat' : e.delta > 0 ? 'is-up' : e.delta < 0 ? 'is-down' : 'is-flat';
          var dtxt = e.delta == null ? '—' : (e.delta > 0 ? '+' : '') + e.delta + 'pp';
          var laws = e.summary.byLaw.filter(function (g) { return g.rate != null; }).sort(function (a, b) { return b.applicable - a.applicable; }).slice(0, 3)
            .map(function (g) { return (g.lawShort || g.lawName) + ' ' + g.rate + '%'; }).join(' · ') || '—';
          return '<div class="lr-trend-row' + (e.key === ck ? ' is-current' : '') + '" data-lr-trend="' + esc(e.key) + '">'
            + '<span>' + esc(e.label) + '</span>'
            + '<span class="lr-trend-rate">' + rateText(e.rate) + '</span>'
            + '<span class="lr-trend-delta ' + dcls + '">' + esc(dtxt) + '</span>'
            + '<span class="lr-trend-laws">' + esc(laws) + '</span>'
            + '</div>';
        }).join('') + '</div>';
    }
    el.innerHTML = html;
  }

  function renderFilters() {
    var el = $('lrFilters'); if (!el) return;
    var p = cur();
    if (!p) { el.innerHTML = ''; return; }
    var s = computeSummary(p.items);
    var laws = s.byLaw.map(function (g) { return { id: g.lawId, label: g.lawShort || g.lawName }; });
    if (S.filter.law !== 'all' && !laws.some(function (l) { return l.id === S.filter.law; })) S.filter.law = 'all';
    var chips = [['all', '전체'], ['issues', '미준수·일부미흡'], ['unassessed', '미평가'], ['na', '비해당']];
    el.innerHTML = '<div class="lr-filter-chips" role="group" aria-label="판정 필터">'
      + chips.map(function (c) {
        return '<button type="button" class="lr-fchip' + (S.filter.status === c[0] ? ' is-on' : '') + '" data-lr-act="filter-status" data-lr-val="' + c[0] + '" aria-pressed="' + (S.filter.status === c[0] ? 'true' : 'false') + '">' + c[1] + '</button>';
      }).join('')
      + '</div>'
      + '<select id="lrLawFilter" class="lr-select" aria-label="법령별 필터"><option value="all"' + (S.filter.law === 'all' ? ' selected' : '') + '>전체 법령</option>'
      + laws.map(function (l) { return '<option value="' + esc(l.id) + '"' + (S.filter.law === l.id ? ' selected' : '') + '>' + esc(l.label) + '</option>'; }).join('')
      + '</select>'
      + '<input id="lrSearch" class="lr-input" type="text" placeholder="법령·의무 내용·담당자·증빙·개선조치 검색" aria-label="등록 항목 검색" value="' + esc(S.filter.q) + '" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-form-type="other">';
  }

  function itemHtml(it) {
    var editable = isEditable();
    var isNa = it.applicability === 'na';
    var isIssue = !isNa && (it.status === 'partial' || it.status === 'noncompliant');
    var dis = editable ? '' : ' disabled';
    var idAttr = esc(it.id);
    var stDis = (!editable || isNa) ? ' disabled' : '';
    var srcLabel = it.source === 'article' ? '조항' : it.source === 'custom' ? '직접 등록' : '핵심의무';
    var appBtns = ['applicable', 'na'].map(function (v) {
      var on = it.applicability === v;
      return '<button type="button" class="lr-seg-btn' + (on ? ' is-on' : '') + '" data-lr-act="app" data-lr-id="' + idAttr + '" data-lr-val="' + v + '" aria-pressed="' + (on ? 'true' : 'false') + '"' + dis + '>' + APP_LABEL[v] + '</button>';
    }).join('');
    var stBtns = STATUS_ORDER.map(function (v) {
      var on = (it.status || 'unassessed') === v;
      return '<button type="button" class="lr-seg-btn' + (on ? ' is-on' : '') + '" data-lr-act="status" data-lr-id="' + idAttr + '" data-lr-val="' + v + '" aria-pressed="' + (on ? 'true' : 'false') + '"' + stDis + '>' + STATUS_LABEL[v] + '</button>';
    }).join('');
    function inp(field, label, type, wide) {
      if (field === 'actionPlan') {
        return '<label class="lr-field lr-f-wide"><span>' + label + '</span><textarea class="lr-textarea" data-lr-field="' + field + '" data-lr-id="' + idAttr + '" rows="2" placeholder="부적합 내용·개선계획" ' + dis + '>' + esc(it[field] || '') + '</textarea></label>';
      }
      return '<label class="lr-field' + (wide ? ' lr-f-wide' : '') + '"><span>' + label + '</span><input class="lr-input" type="' + type + '" data-lr-field="' + field + '" data-lr-id="' + idAttr + '" value="' + esc(it[field] || '') + '"' + (type === 'text' ? ' placeholder="선택 입력"' : '') + ' ' + dis + '></label>';
    }
    return '<li class="lr-item' + (isNa ? ' is-na' : isIssue ? ' is-issue' : '') + '" data-lr-item="' + idAttr + '" data-lr-status="' + esc(it.status || 'unassessed') + '" data-lr-app="' + esc(it.applicability) + '">'
      + '<div class="lr-item-head">'
      + '<div class="lr-item-law"><span class="lr-law-badge">' + esc(it.lawShort || it.lawName) + '</span>'
      + ((it.lawShort && it.lawName && it.lawShort !== it.lawName) ? '<span class="lr-item-lawname">' + esc(it.lawName) + '</span>' : '')
      + '<span class="lr-item-ref">' + esc(refLabel(it)) + '</span>'
      + (it.source === 'article' && it.title ? '' : '')
      + '<span class="lr-item-src">' + srcLabel + '</span></div>'
      + '<button type="button" class="lr-btn lr-btn-xs lr-btn-red" data-lr-act="remove" data-lr-id="' + idAttr + '" aria-label="항목 삭제"' + dis + '>삭제</button>'
      + '</div>'
      + '<p class="lr-item-req">' + esc(it.requirement) + '</p>'
      + ((it.target || it.period) ? '<p class="lr-item-meta">' + (it.target ? '대상: ' + esc(it.target) : '') + (it.target && it.period ? ' · ' : '') + (it.period ? '주기: ' + esc(it.period) : '') + '</p>' : '')
      + '<div class="lr-item-controls">'
      + '<div class="lr-seg lr-seg-app" role="group" aria-label="적용 여부"><span class="lr-seg-label">적용</span>' + appBtns + '</div>'
      + '<div class="lr-seg lr-seg-status" role="group" aria-label="준수 판정"><span class="lr-seg-label">판정</span>' + stBtns + '</div>'
      + '</div>'
      + '<div class="lr-fields">'
      + inp('evalDate', '평가일', 'date')
      + inp('owner', '담당자/부서', 'text')
      + inp('evidence', '증빙자료/근거', 'text')
      + inp('actionPlan', '개선조치 계획', 'textarea')
      + inp('dueDate', '완료기한', 'date')
      + '</div>'
      + '</li>';
  }

  function renderList() {
    var list = $('lrList'), count = $('lrCount');
    if (!list) return;
    var p = cur();
    if (!p) {
      list.innerHTML = '<li class="lr-empty">이 반기의 등록부가 없습니다.</li>';
      if (count) count.textContent = '';
      return;
    }
    var filtered = filterItems(p.items, S.filter);
    if (count) count.textContent = '표시 ' + filtered.length + '건 / 전체 ' + p.items.length + '건';
    if (!p.items.length) {
      list.innerHTML = '<li class="lr-empty"><b>등록된 법규가 없습니다.</b><br>' + (isEditable() ? '위의 「사업장 프로파일 빠른 필터」 추천 법령이나 「법규 후보에서 직접 등록」에서 법령을 등록해 보세요.' : '정회원으로 로그인하면 우리 사업장 법규를 등록할 수 있습니다.') + '</li>';
      return;
    }
    if (!filtered.length) {
      list.innerHTML = '<li class="lr-empty">필터 조건에 맞는 항목이 없습니다. 검색어나 필터를 바꿔 보세요.</li>';
      return;
    }
    list.innerHTML = filtered.map(itemHtml).join('');
  }

  function refreshAfterChange(opts) {
    var o = opts || {};
    if (o.summary !== false) renderSummary();
    if (o.filters !== false) renderFilters();
    if (o.list !== false) renderList();
    if (o.rec) renderRec();
    if (o.catalog) renderCatalogList();
    if (o.period) renderPeriodBar();
  }

  /* ------------------------------ 조작(핸들러) ------------------------------ */
  function guardEdit() {
    if (isEditable()) return true;
    toast('정회원 로그인 후 사용할 수 있습니다.', 'warn');
    return false;
  }

  function switchPeriod(year, half) {
    /* 기간을 바꾸기 전에 지금 기간의 미저장 편집을 확정 스냅샷으로 저장 요청한다.
       저장 레코드는 기간 키·스냅샷을 붙잡으므로 타이머가 나중에 현재 기간(cur())을 저장하지 않는다. */
    if (isEditable() && Object.keys(S.pending).length) {
      clearTimeout(S.saveTimer); S.saveTimer = null;
      flushPending(false);
    }
    S.year = normYear(year); S.half = normalizeHalf(half);
    S.filter = { law: 'all', status: 'all', q: '' };
    S.ui.armedReset = false;
    cur();
    renderPeriodBar(); renderInfo(); renderProfile(); renderRec(); renderCatalogList();
    renderSummary(); renderFilters(); renderList(); renderSaveState();
  }

  function doAddLaw(lawId) {
    if (!guardEdit()) return;
    var p = cur(); var law = S.byId[lawId];
    var r = addLawCheckpoints(p, S.lawsData, lawId);
    if (!r.ok) { toast('이 법령의 핵심 의무를 등록할 수 없습니다.', 'warn'); return; }
    markDirty();
    refreshAfterChange({ rec: true, catalog: true, filters: true });
    if (r.added) toast((law ? law.short : lawId) + ' 핵심의무 ' + r.added + '건을 등록했습니다.' + (r.skipped ? ' (이미 등록 ' + r.skipped + '건 제외)' : ''), 'ok');
    else toast('이미 등록된 법령입니다.', 'warn');
  }
  function doAddArticle(lawId, idx) {
    if (!guardEdit()) return;
    var p = cur();
    var r = addArticle(p, S.lawsData, lawId, idx);
    if (!r.ok) { toast(r.error === 'duplicate' ? '이미 등록된 조항입니다.' : '조항을 등록할 수 없습니다.', 'warn'); return; }
    markDirty();
    refreshAfterChange({ rec: true, catalog: true, filters: true });
    var law = S.byId[lawId];
    toast((law ? law.short : lawId) + ' ' + (r.item.ref || '') + ' 조항을 등록했습니다.', 'ok');
  }
  function doAddAllRec() {
    if (!guardEdit()) return;
    var p = cur();
    var recs = recommendLaws(p.profile, S.lawsData);
    var added = 0, laws = 0;
    recs.forEach(function (r) {
      var res = addLawCheckpoints(p, S.lawsData, r.lawId);
      if (res.ok) { added += res.added; if (res.added) laws++; }
    });
    if (added) { markDirty(); refreshAfterChange({ rec: true, catalog: true, filters: true }); toast('추천 법령 ' + laws + '개 법령의 핵심의무 ' + added + '건을 등록했습니다.', 'ok'); }
    else toast('추천 법령의 핵심의무가 이미 모두 등록되어 있습니다.', 'warn');
  }
  function doAddCustom() {
    if (!guardEdit()) return;
    var input = {};
    doc.querySelectorAll('#lrCustomForm [data-lr-custom]').forEach(function (el) { input[el.getAttribute('data-lr-custom')] = el.value; });
    var r = addCustomItem(cur(), input);
    if (!r.ok) { toast('법령·규정명과 의무 내용을 입력해 주세요.', 'warn'); return; }
    doc.querySelectorAll('#lrCustomForm [data-lr-custom]').forEach(function (el) { if (el.getAttribute('data-lr-custom') !== 'lawShort') el.value = ''; });
    markDirty();
    refreshAfterChange({ rec: false, catalog: true, filters: true });
    toast('직접 항목을 추가했습니다.', 'ok');
  }
  function doSetApp(id, val) {
    if (!guardEdit()) return;
    var p = cur();
    var it = updateItem(p, id, { applicability: val === 'na' ? 'na' : 'applicable' });
    if (!it) return;
    markDirty();
    refreshAfterChange({ rec: false, catalog: false, filters: true });
  }
  function doSetStatus(id, val) {
    if (!guardEdit()) return;
    var p = cur();
    var item = null;
    (p.items || []).forEach(function (x) { if (x.id === id) item = x; });
    if (!item) return;
    var patch = { status: val };
    if (val !== 'unassessed' && !item.evalDate) patch.evalDate = todayStr();
    if (val === 'unassessed') patch.evalDate = '';
    updateItem(p, id, patch);
    markDirty();
    refreshAfterChange({ rec: false, catalog: false, filters: true });
  }
  function doRemove(id) {
    if (!guardEdit()) return;
    if (!removeItem(cur(), id)) return;
    markDirty();
    refreshAfterChange({ rec: true, catalog: true, filters: true });
    toast('항목을 삭제했습니다.', 'ok');
  }
  function doToggleProf(key) {
    if (!guardEdit()) return;
    var p = cur();
    if (PROFILE_KEYS.indexOf(key) === -1) return;
    p.profile[key] = !p.profile[key];
    markDirty();
    renderProfile(); renderRec();
  }
  function doCopyPrev() {
    if (!guardEdit()) return;
    var r = copyPreviousInto(S.periods, S.year, S.half);
    if (!r.ok) {
      var pk = prevPeriodKey(S.year, S.half).split(':');
      if (r.error === 'current_not_empty') toast('현재 반기에 이미 등록 항목이 있습니다. 새 반기(연도·반기)로 이동한 뒤 복사해 주세요.', 'warn');
      else if (r.error === 'no_previous') toast('직전 반기(' + periodLabel(Number(pk[0]), pk[1]) + ')에 등록된 항목이 없습니다.', 'warn');
      else toast('복사할 수 없습니다.', 'warn');
      return;
    }
    markDirty();
    refreshAfterChange({ rec: true, catalog: true, period: true, filters: true });
    renderInfo(); renderProfile();
    toast('직전 반기 등록 항목 ' + r.copied + '건을 복사했습니다. 준수 판정·증빙·개선조치는 미평가로 비웠습니다.', 'ok');
  }
  function doReset(btn) {
    if (!guardEdit()) return;
    if (!S.ui.armedReset) {
      S.ui.armedReset = true;
      if (btn) { btn.textContent = '한 번 더 누르면 초기화'; btn.classList.add('is-armed'); }
      clearTimeout(S.ui.resetTimer);
      S.ui.resetTimer = setTimeout(function () {
        S.ui.armedReset = false;
        var b = $('lrResetBtn'); if (b) { b.textContent = '이 반기 초기화'; b.classList.remove('is-armed'); }
      }, 3500);
      return;
    }
    clearTimeout(S.ui.resetTimer);
    S.ui.armedReset = false;
    var p = cur();
    p.items = [];
    p.info = { siteName: '', evaluator: '', dept: '' };
    markDirty();
    renderInfo(); renderRec(); renderCatalogList(); renderSummary(); renderFilters(); renderList();
    var b = $('lrResetBtn'); if (b) { b.textContent = '이 반기 초기화'; b.classList.remove('is-armed'); }
    toast('이 반기의 등록 항목과 기본정보를 초기화했습니다.', 'warn');
  }

  /* ------------------------------ 내보내기 ------------------------------ */
  function downloadBlob(name, blob) {
    var url = URL.createObjectURL(blob);
    var a = doc.createElement('a');
    a.href = url; a.download = name; a.style.display = 'none';
    doc.body.appendChild(a); a.click();
    setTimeout(function () { try { a.remove(); } catch (e) { /* ignore */ } URL.revokeObjectURL(url); }, 1500);
  }
  function xlsxLib() { return root.HKMAXlsx || null; }
  function fileBase() { return 'HSE_법규등록부_'; }
  function doCsv() {
    if (!guardEdit()) return;
    var p = cur();
    var csv = buildCsv(p);
    downloadBlob(fileBase() + S.year + '_' + normalizeHalf(S.half) + '_' + stamp() + '.csv', new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    toast('CSV 보고서를 내려받았습니다.', 'ok');
  }
  function doXlsx() {
    if (!guardEdit()) return;
    var lib = xlsxLib();
    if (!lib || typeof lib.buildWorkbook !== 'function') { toast('Excel 생성 모듈을 불러오지 못했습니다.', 'warn'); return; }
    var p = cur();
    var trend = buildTrend(periodObjects());
    var sheets = buildXlsxSheets(p, trend, { generatedAt: nowText() });
    var bytes = lib.buildWorkbook(sheets);
    downloadBlob(fileBase() + S.year + '_' + normalizeHalf(S.half) + '_' + stamp() + '.xlsx', new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    toast('Excel(.xlsx) 보고서를 내려받았습니다 — 요약·상세·개선조치 3개 시트.', 'ok');
  }
  function doJsonExport() {
    if (!guardEdit()) return;
    var payload = buildExportPayload(cur());
    downloadBlob('HSE_법규등록부_백업_' + S.year + '_' + normalizeHalf(S.half) + '_' + stamp() + '.json', new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    toast('JSON 백업 파일을 내려받았습니다.', 'ok');
  }
  function onImportFile(file) {
    if (!guardEdit() || !file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var r = parseImport(reader.result);
      if (!r.ok) { toast('JSON 파일을 읽을 수 없습니다. 이 도구의 JSON 백업 파일인지 확인하세요.', 'warn'); return; }
      var p = cur();
      var im = normalizePeriod(r.period, p.year, p.half);
      p.info = im.info; p.profile = im.profile; p.items = im.items;
      markDirty();
      renderInfo(); renderProfile(); renderRec(); renderCatalogList(); renderSummary(); renderFilters(); renderList();
      toast('JSON 백업에서 이 반기(' + periodLabel(p.year, p.half) + ')에 불러왔습니다 — 항목 ' + p.items.length + '건.', 'ok');
    };
    reader.onerror = function () { toast('파일을 읽지 못했습니다.', 'warn'); };
    reader.readAsText(file);
  }

  function ensurePrintRoot() {
    var el = $('lrPrintRoot');
    if (!el) {
      el = doc.createElement('div');
      el.id = 'lrPrintRoot';
      el.setAttribute('aria-hidden', 'true');
      doc.body.appendChild(el);
    }
    return el;
  }
  function preparePrint() {
    if (!isEditable()) return;
    var p = cur(); if (!p) return;
    var el = ensurePrintRoot();
    el.innerHTML = buildPrintHtml(p, { trend: buildTrend(periodObjects()), generatedAt: nowText(), dataAsOf: S.dataAsOf });
    doc.body.classList.add('lr-printing');
  }
  function doPrint() {
    if (!guardEdit()) return;
    preparePrint();
    try { root.print(); } catch (e) { /* ignore */ }
  }

  /* ------------------------------ 이벤트 위임 ------------------------------ */
  function onAppClick(e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-lr-act]') : null;
    if (!t) return;
    var app = $('legalRegApp');
    if (app && !app.contains(t)) return;
    var act = t.getAttribute('data-lr-act');
    if (act === 'login') { if (root.HSEAuth && root.HSEAuth.open) { try { root.HSEAuth.open('login'); } catch (err) { /* ignore */ } } return; }
    if (act === 'half') { switchPeriod(S.year, t.getAttribute('data-lr-val')); return; }
    if (act === 'add-law') { doAddLaw(t.getAttribute('data-lr-id')); return; }
    if (act === 'add-art') { doAddArticle(t.getAttribute('data-lr-id'), t.getAttribute('data-lr-idx')); return; }
    if (act === 'add-all-rec') { doAddAllRec(); return; }
    if (act === 'add-custom') { doAddCustom(); return; }
    if (act === 'arts') {
      var lid = t.getAttribute('data-lr-id');
      if (S.ui.expanded[lid]) delete S.ui.expanded[lid]; else S.ui.expanded[lid] = true;
      renderCatalogList();
      return;
    }
    if (act === 'prof') { doToggleProf(t.getAttribute('data-lr-key')); return; }
    if (act === 'app') { doSetApp(t.getAttribute('data-lr-id'), t.getAttribute('data-lr-val')); return; }
    if (act === 'status') { doSetStatus(t.getAttribute('data-lr-id'), t.getAttribute('data-lr-val')); return; }
    if (act === 'remove') { doRemove(t.getAttribute('data-lr-id')); return; }
    if (act === 'filter-status') { S.filter.status = t.getAttribute('data-lr-val') || 'all'; renderFilters(); renderList(); return; }
    if (act === 'copy-prev') { doCopyPrev(); return; }
    if (act === 'save') { saveNow(true); return; }
    if (act === 'reset') { doReset(t); return; }
    if (act === 'xlsx') { doXlsx(); return; }
    if (act === 'csv') { doCsv(); return; }
    if (act === 'print') { doPrint(); return; }
    if (act === 'json-export') { doJsonExport(); return; }
    if (act === 'json-import') { if (!guardEdit()) return; var fi = $('lrJsonImport'); if (fi) fi.click(); return; }
  }

  function onAppChange(e) {
    var t = e.target;
    if (!t || !t.id) {
      /* data-lr-field / info 는 change 시에도 값 동기화 */
      if (t && t.getAttribute && (t.getAttribute('data-lr-field') || t.getAttribute('data-lr-info'))) onFieldEdit(t);
      return;
    }
    if (t.id === 'lrYear') { switchPeriod(Number(t.value), S.half); return; }
    if (t.id === 'lrEmployees') {
      if (!guardEdit()) { renderProfile(); return; }
      cur().profile.employees = t.value || '';
      markDirty(); renderRec();
      return;
    }
    if (t.id === 'lrLawFilter') { S.filter.law = t.value || 'all'; renderList(); return; }
    if (t.id === 'lrJsonImport') { var f = t.files && t.files[0]; onImportFile(f); t.value = ''; return; }
  }

  function onFieldEdit(t) {
    if (!isEditable()) return;
    var p = cur(); if (!p) return;
    var infoKey = t.getAttribute('data-lr-info');
    if (infoKey) { p.info[infoKey] = t.value; markDirty(); return; }
    var field = t.getAttribute('data-lr-field');
    var id = t.getAttribute('data-lr-id');
    if (!field || !id) return;
    var patch = {}; patch[field] = t.value;
    updateItem(p, id, patch);
    markDirty();
  }

  function onAppInput(e) {
    var t = e.target; if (!t || !t.id && !t.getAttribute) return;
    if (t.id === 'lrSearch') { S.filter.q = t.value; renderList(); return; }
    if (t.id === 'lrCatalogQ') { S.ui.catalogQ = t.value; renderCatalogList(); return; }
    if (t.getAttribute && (t.getAttribute('data-lr-field') || t.getAttribute('data-lr-info'))) onFieldEdit(t);
  }

  function bindAppEvents() {
    if (S.eventsBound) return;
    var app = $('legalRegApp'); if (!app) return;
    S.eventsBound = true;
    app.addEventListener('click', onAppClick);
    app.addEventListener('change', onAppChange);
    app.addEventListener('input', onAppInput);
    root.addEventListener('beforeprint', function () { preparePrint(); });
  }

  /* ------------------------------ 패널 하위 탭 ------------------------------ */
  function showSub(sub, silent) {
    sub = sub === 'check' ? 'check' : 'legal';
    S.sub = sub;
    var lg = $('chkSubLegal'), ck = $('chkSubCheck');
    if (lg) lg.classList.toggle('hidden', sub !== 'legal');
    if (ck) ck.classList.toggle('hidden', sub !== 'check');
    var btns = doc.querySelectorAll('.cl-subtab');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-chk-sub') === sub;
      btns[i].classList.toggle('is-on', on);
      btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    if (!silent) sessSet('hsehub.checklist.subtab', sub);
  }
  function bindSubtabs() {
    if (S.subtabBound) return;
    S.subtabBound = true;
    var btns = doc.querySelectorAll('.cl-subtab');
    for (var i = 0; i < btns.length; i++) {
      (function (b) {
        b.addEventListener('click', function () { showSub(b.getAttribute('data-chk-sub')); });
      })(btns[i]);
    }
    var saved = sessGet('hsehub.checklist.subtab');
    showSub(saved === 'check' ? 'check' : 'legal', true);
  }

  /* ------------------------------ 부트 ------------------------------ */
  function boot() {
    bindSubtabs();
    bindAppEvents();
    if (S.booted) { if (S.lawsData) onAuthEvent(); return; }
    S.booted = true;
    authEvents();
    bindUnloadGuard();
    var app = $('legalRegApp');
    if (app) app.innerHTML = '<div class="lr-card"><div class="lr-loading">법규등록부를 준비하는 중…</div></div>';
    fetch('data/lawsData.json', { cache: 'no-cache' })
      .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
      .then(function (json) {
        S.lawsData = json;
        S.catalog = buildCatalog(json);
        S.byId = indexById(S.catalog);
        S.dataAsOf = (json.meta && json.meta.dataAsOf) ? String(json.meta.dataAsOf) : '';
        applyAuth(readAuth());
      })
      .catch(function (err) {
        var a = $('legalRegApp');
        if (a) a.innerHTML = '<div class="lr-card"><div class="lr-empty"><b>법령 데이터를 불러오지 못했습니다.</b><br>잠시 후 새로고침하거나 다시 시도해 주세요. (' + esc(String(err && err.message || err)) + ')</div></div>';
      });
  }

  api.boot = boot;
  api.showSub = showSub;
  api._state = function () { return S; };
  api._saveNow = saveNow;
  return api;
});
