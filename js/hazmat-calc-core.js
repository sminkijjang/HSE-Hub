/* ============================================================
   HSE-Hub — 위험물 지정수량 계산기 코어 엔진 (순수 로직 · Node/브라우저 공용)
   ------------------------------------------------------------
   · 품목 자동 분류 (시행령 별표 1 품명·별칭·성상·농도 조건)
   · 단위 환산(kg·g·t / L·mL·kL·m³) · 밀도(kg/L) 환산 · R값(Qi/Di) 계산
   · 유별/제조소등별 집계 · 소량위험물·허가 구간 판정
   · 혼재 판정: 시행규칙 별표 19 부표 2(운반) + 별표 18 Ⅲ.2·3(저장소)
   · 제조소등별 법적 기준(예방규정·정기점검·정기검사·자체소방대·안전관리자)
   · 물질별 다법규(화관법·화평법·산안법) — chemData 65종 + KReACH 확장 DB + 실시간 결과
   · 엑셀/CSV 표 → 행 변환(헤더 자동 매핑) · 결과 보고서 시트/CSV 생성
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./hazmat-catalog.js'));
  } else {
    root.HazmatCore = factory(root.HazmatCatalog);
  }
})(typeof self !== 'undefined' ? self : this, function (CAT) {
  'use strict';

  var CLASS_BY_NO = {};
  CAT.CLASSES.forEach(function (c) { CLASS_BY_NO[c.no] = c; });
  var FACILITY_BY_KEY = {};
  CAT.FACILITIES.forEach(function (f) { FACILITY_BY_KEY[f.key] = f; });
  var UNCLASSIFIED_LABEL = '미분류·확인 필요';

  /* ---------------- 텍스트 정규화 ---------------- */
  function normStr(s) {
    return String(s == null ? '' : s)
      .normalize ? String(s == null ? '' : s).normalize('NFKC') : String(s == null ? '' : s);
  }
  function norm(s) {
    return normStr(s).toLowerCase()
      .replace(/[\s\u00A0]+/g, '')
      .replace(/[()\[\]{}]/g, '')
      .replace(/[·ㆍ・•]/g, '')
      .replace(/[－–—−]/g, '-')
      .replace(/[，、]/g, ',')
      .replace(/[％]/g, '%')
      .replace(/[ℓ]/g, 'l')
      .replace(/㎥/g, 'm3')
      .replace(/㎏/g, 'kg')
      .replace(/리터/g, 'l')
      .replace(/밀리리터/g, 'ml')
      .replace(/킬로그램/g, 'kg')
      .replace(/그램/g, 'g')
      .trim();
  }
  function stripBrackets(s) {
    return normStr(s).replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function extractPct(s) {
    var t = normStr(s);
    var m = /(\d+(?:\.\d+)?)\s*(?:wt\.?\s*)?%|농도\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*중량/.exec(t);
    if (!m) return null;
    var v = m[1] != null ? m[1] : (m[2] != null ? m[2] : m[3]);
    var n = parseFloat(v);
    return isFinite(n) ? n : null;
  }
  function parseNum(v) {
    if (v === null || v === undefined) return NaN;
    if (typeof v === 'number') return v;
    var s = normStr(v).replace(/,/g, '').replace(/[^\d.+\-eE]/g, '').trim();
    if (s === '' || s === '-' || s === '+') return NaN;
    var n = Number(s);
    return isFinite(n) ? n : NaN;
  }

  /* ---------------- 단위 ---------------- */
  var UNITS = [
    { key: 'kg', label: 'kg', kind: 'mass', factor: 1 },
    { key: 'g', label: 'g', kind: 'mass', factor: 0.001 },
    { key: 't', label: 't', kind: 'mass', factor: 1000 },
    { key: 'L', label: 'L', kind: 'volume', factor: 1 },
    { key: 'mL', label: 'mL', kind: 'volume', factor: 0.001 },
    { key: 'kL', label: 'kL', kind: 'volume', factor: 1000 },
    { key: 'm3', label: 'm³', kind: 'volume', factor: 1000 }
  ];
  var UNIT_ALIASES = {
    'kg': 'kg', '킬로그램': 'kg', '킬로': 'kg', 'kgs': 'kg',
    'g': 'g', '그램': 'g', 'gr': 'g',
    't': 't', '톤': 't', 'ton': 't', 'tons': 't', 'mt': 't', 'metricton': 't',
    'l': 'L', '리터': 'L', 'liter': 'L', 'litre': 'L', 'ℓ': 'L',
    'ml': 'mL', '밀리리터': 'mL', '밀리리터': 'mL', 'cc': 'mL',
    'kl': 'kL', '킬로리터': 'kL',
    'm3': 'm3', '㎥': 'm3', '세제곱미터': 'm3', '루베': 'm3',
    '': '', '-': ''
  };
  function normalizeUnit(u) {
    if (u == null) return '';
    var raw = normStr(u).trim();
    if (!raw) return '';
    if (raw === 'L') return 'L';
    if (raw === 'mL' || raw === 'ML') return 'mL';
    if (raw === 'kL' || raw === 'KL') return 'kL';
    if (raw === 'kg' || raw === 'KG' || raw === 'Kg') return 'kg';
    var k = norm(raw).replace(/[().]/g, '');
    if (UNIT_ALIASES[k] !== undefined) return UNIT_ALIASES[k];
    return raw;
  }
  function unitInfo(u) {
    var key = normalizeUnit(u);
    for (var i = 0; i < UNITS.length; i++) if (UNITS[i].key === key) return UNITS[i];
    return null;
  }
  function unitKind(u) { var i = unitInfo(u); return i ? i.kind : null; }
  function toBase(value, u) {
    var i = unitInfo(u);
    if (!i) return NaN;
    return value * i.factor;
  }

  /* ---------------- 위험물 분류 ---------------- */
  var ALIAS_INDEX = (function () {
    var list = [];
    CAT.ITEMS.forEach(function (it) {
      it.aliases.forEach(function (al) {
        var n = norm(al);
        if (!n) return;
        list.push({ key: n, item: it, alias: al });
      });
    });
    /* 긴 별칭 우선 */
    list.sort(function (a, b) { return b.key.length - a.key.length; });
    return list;
  })();
  var NON_HAZARD_INDEX = (function () {
    var list = [];
    CAT.NON_HAZARD.forEach(function (g) {
      g.names.forEach(function (nm) { list.push({ key: norm(nm), group: g }); });
    });
    list.sort(function (a, b) { return b.key.length - a.key.length; });
    return list;
  })();

  function parseClassHint(hint) {
    var h = String(hint == null ? '' : hint);
    if (!h.trim()) return null;
    var t = norm(h);
    var m = /제?([1-6])류/.exec(t);
    if (m) return parseInt(m[1], 10);
    if (/산화성고체/.test(t)) return 1;
    if (/가연성고체/.test(t)) return 2;
    if (/자연발화성|금수성/.test(t)) return 3;
    if (/인화성액체/.test(t)) return 4;
    if (/자기반응성/.test(t)) return 5;
    if (/산화성액체/.test(t)) return 6;
    return null;
  }
  function parseWaterHint(hint) {
    var t = String(hint == null ? '' : hint);
    if (/비수용성/.test(t)) return '비수용성';
    if (/수용성/.test(t)) return '수용성';
    return null;
  }
  function findNonHazard(name) {
    var n = norm(name);
    if (!n) return null;
    var core = norm(stripBrackets(name));
    for (var i = 0; i < NON_HAZARD_INDEX.length; i++) {
      var e = NON_HAZARD_INDEX[i];
      if (e.key.length <= 2 ? (n === e.key || core === e.key) : (n === e.key || core === e.key)) return e.group;
    }
    return null;
  }
  function aliasHit(core, key, exact) {
    if (!key || !core) return false;
    if (core === key) return true;
    if (exact) return false;
    if (/[가-힣]/.test(key)) {
      if (key.length <= 2) {
        /* 2글자 이하 한글 별칭은 정확 일치만. 단 '질산 65%'·'황 50%'처럼 이름 뒤에 농도·수량만 붙은 표기는 허용 */
        if (core.indexOf(key) === 0 && /^[0-9.a-z%]+$/.test(core.slice(key.length))) return true;
        return false;
      }
      if (core.indexOf(key) > -1) return true;
      return false;
    }
    /* 영문·숫자 별칭: 단어 경계 일치만 */
    if (key.length < 2) return false;
    var words = core.split(/[^a-z0-9\-]+/).filter(Boolean);
    return words.indexOf(key) > -1;
  }
  function matchAlias(text, clsFilter) {
    var n = norm(text);
    if (!n) return null;
    var core = norm(stripBrackets(text));
    var best = null;
    var seen = {};
    for (var i = 0; i < ALIAS_INDEX.length; i++) {
      var e = ALIAS_INDEX[i];
      if (clsFilter && e.item.cls !== clsFilter) continue;
      if (seen[e.key]) continue;
      seen[e.key] = 1;
      var exactN = (n === e.key || core === e.key);
      if (!exactN && !aliasHit(core, e.key, false)) continue;
      var score = e.key.length + (exactN ? 1000 : 0) + (e.item.aliasOnly ? 0 : 1);
      if (!best || score > best.score) best = { item: e.item, score: score, exact: exactN, alias: e.alias };
    }
    return best;
  }

  function tagRefinements(item, raw, res) {
    /* 무기과산화물 중 알칼리금속의 과산화물(별표 18 Ⅲ.2 가목 예외 제외 대상)을 입력 품목명으로 구분 */
    if (item && item.sub === '무기과산화물' && /과산화(나트륨|칼륨|리튬|루비듐|세슘)/.test(normStr(raw).replace(/\s+/g, ''))) {
      if (res.tags.indexOf('alkaliPeroxide') < 0) res.tags = res.tags.concat(['alkaliPeroxide']);
    }
    return res;
  }
  function classResultFromItem(item, matchKind, extra) {
    var c = CLASS_BY_NO[item.cls];
    return Object.assign({
      matched: true, nonHazard: false, cls: item.cls, clsName: c ? c.name : ('제' + item.cls + '류'),
      property: c ? c.property : '', subclass: item.sub || '', itemId: item.id, itemName: item.name,
      displayName: item.name, chem: item.chem || item.name, threshold: item.threshold, unit: item.unit, water: item.water || null,
      minPct: item.minPct || null, tags: item.tags || [], note: item.note || '',
      basis: '위험물안전관리법 시행령 [별표 1] ' + (c ? c.name : '') + ' — ' + (item.sub || item.name),
      matchKind: matchKind || 'alias', warnings: []
    }, extra || {});
  }

  /* classifyItem(name, hints) → 분류 결과 */
  function classifyItem(name, hints) {
    hints = hints || {};
    var raw = normStr(name).trim();
    if (!raw) return { matched: false, nonHazard: false, cls: null, warnings: [], matchKind: 'none' };
    var pct = extractPct(raw);
    var nh = findNonHazard(raw);
    if (nh) return { matched: true, nonHazard: true, cls: null, clsName: '비위험물', displayName: raw, reason: nh.reason, warnings: [], matchKind: 'nonhazard' };

    var hintCls = hints.cls || parseClassHint(hints.classHint) || parseClassHint(raw);
    var hintWater = hints.water || parseWaterHint(hints.solubility) || parseWaterHint(raw);

    var m = matchAlias(raw, null);
    if (m && hintCls && m.item.cls !== hintCls) {
      /* 유별 힌트가 다르면 힌트 유별 안에서 다시 찾는다 */
      var m2 = matchAlias(raw, hintCls);
      if (m2) m = m2;
    }
    if (!m && hints.classHint) {
      var fromHint = matchAlias(hints.classHint, null);
      if (fromHint) {
        var itemH = fromHint.item;
        var resH = classResultFromItem(itemH, 'hint');
        resH.warnings.push('입력된 유별/세부품명 힌트로 분류했습니다. 품목명을 함께 확인하세요.');
        return applyConditions(resH, raw, pct);
      }
    }
    if (m) {
      var res = classResultFromItem(m.item, m.exact ? 'alias' : 'alias');
      res.matchedName = m.alias;
      if (hintWater && m.item.cls === 4 && m.item.water && hintWater !== m.item.water) {
        res.warnings.push('입력된 성상(' + hintWater + ')과 사전 분류(' + m.item.water + ')가 다릅니다. 품목·성상을 확인하세요.');
      }
      if (pct != null) res.inputPct = pct;
      tagRefinements(m.item, raw, res);
      return applyConditions(res, raw, pct);
    }
    /* 카탈로그에 없음 → 유별 힌트로 클래스만 */
    if (hintCls) {
      var c = CLASS_BY_NO[hintCls];
      var resC = {
        matched: true, nonHazard: false, cls: hintCls, clsName: c.name, property: c.property,
        subclass: hints.classHint || c.name, itemId: null, itemName: raw, displayName: raw,
        threshold: null, unit: null, water: hintWater || null, tags: [], note: '',
        basis: '입력된 유별 힌트(시행령 별표 1 ' + c.name + ' — 세부 품명 사전 미매칭)',
        matchKind: 'hint', warnings: ['품목 사전에 없는 물질입니다. 유별 힌트로 분류했으니 품명·지정수량을 확인하세요.']
      };
      /* 유별+성상으로 대표 지정수량을 알 수 있는 경우(예: 제4류·수용성 제1석유류는 힌트 문구에 세부품명이 있을 때만) */
      if (hints.threshold != null && hints.threshold !== '') { resC.threshold = parseNum(hints.threshold); resC.unit = normalizeUnit(hints.thresholdUnit) || 'kg'; }
      return resC;
    }
    return { matched: false, nonHazard: false, cls: null, clsName: UNCLASSIFIED_LABEL, displayName: raw, warnings: [], matchKind: 'none' };
  }

  function applyConditions(res, raw, pct) {
    /* 질산: 제6류는 비중 1.49 이상(시행령 별표 1 비고 23)만 해당. 농도(%)가 함께 적힌 경우 뚜렷하게 묽은 질산은 제외 */
    if (res.cls === 6 && res.subclass === '질산') {
      if (pct != null && pct < 70) {
        return {
          matched: true, nonHazard: true, cls: null, clsName: '비위험물', displayName: raw, matchKind: 'nonhazard',
          reason: raw + ' — 질산 농도 ' + pct + '%는 비중 1.49 이상(시행령 별표 1 비고 23)에 못 미칠 것으로 보여 제6류 위험물 비대상으로 처리했습니다. 실제 비중을 확인하세요.',
          warnings: []
        };
      }
      res.warnings.push('질산은 비중 1.49 이상(약 발연질산)인 것만 제6류 위험물(300kg)입니다. 제품 비중·농도를 확인하세요.');
    }
    if (res.minPct != null) {
      if (pct != null && pct < res.minPct) {
        return {
          matched: true, nonHazard: true, cls: null, clsName: '비위험물', displayName: raw, matchKind: 'nonhazard',
          reason: raw + ' — 농도 ' + pct + '%로 ' + res.minPct + '중량% 미만이라 제6류 위험물(시행령 별표 1 비고 22)에 해당하지 않습니다. 확인 결과에 따라 달라질 수 있습니다.',
          warnings: []
        };
      }
      if (pct == null) res.warnings.push('농도 ' + res.minPct + '중량% 이상인 것만 제6류 위험물(300kg)입니다. 제품 농도를 확인하세요.');
    }
    return res;
  }

  /* ---------------- 제조소등 정규화 ---------------- */
  var FACILITY_SYNONYMS = {
    '주유소': '주유취급소', '판매소': '판매취급소', '옥외탱크': '옥외탱크저장소', '옥내탱크': '옥내탱크저장소',
    '지하탱크': '지하탱크저장소', '간이탱크': '간이탱크저장소', '이동탱크': '이동탱크저장소', '암반탱크': '암반탱크저장소',
    '옥내저장': '옥내저장소', '옥외저장': '옥외저장소', '일반취급': '일반취급소', '이송취급': '이송취급소', '제조': '제조소',
    '저장소': '', '취급소': ''
  };
  function cleanInstanceTail(s) {
    return normStr(s || '').replace(/^[\s_\-/:·.,]+/, '').replace(/[\s_\-/:·.,]+$/, '').trim();
  }
  /*
   * normalizeFacility(text, identity) — 제조소등 '유형'과 '개별 인스턴스(명칭·허가번호)'를 함께 보존한다.
   *  · '옥내저장소'                → typeKey '옥내저장소', instance '',      groupKey '옥내저장소'
   *  · '옥내저장소 A동'            → typeKey '옥내저장소', instance 'A동',    groupKey '옥내저장소|a동'
   *  · '옥외탱크저장소 T-101'      → typeKey '옥외탱크저장소', instance 'T-101', groupKey '옥외탱크저장소|t-101'
   *  · facility='옥내저장소', identity='제2024-001호(허가)' → instance '제2024-001호(허가)'
   *  · '창고 A' (표준 유형 아님)    → typeKey '', instance '창고 A', groupKey '창고 A'
   * 같은 유형이라도 인스턴스(명칭·허가번호)가 다르면 groupKey가 달라 별도 제조소등으로 집계된다.
   */
  function normalizeFacility(text, identity) {
    var raw = normStr(text).trim();
    var uid = normStr(identity == null ? '' : identity).trim();
    var names = CAT.FACILITIES.map(function (f) { return f.key; }).sort(function (a, b) { return b.length - a.length; });
    var K = null, inst = '';
    if (raw) {
      var k = norm(raw).replace(/[()]/g, '');
      for (var i = 0; i < names.length; i++) {
        if (k === norm(names[i])) { K = names[i]; break; }
      }
      if (!K && FACILITY_SYNONYMS[raw]) K = FACILITY_SYNONYMS[raw];
      if (!K) {
        for (var j = 0; j < names.length; j++) {
          var pos = raw.indexOf(names[j]);
          if (pos > -1) {
            K = names[j];
            inst = cleanInstanceTail(raw.slice(0, pos) + ' ' + raw.slice(pos + names[j].length));
            break;
          }
        }
      }
      if (!K) {
        /* '제조소 1', '옥외탱크저장소 T-1' 같은 표기 → 공백 앞 토큰으로 재시도 */
        var first = raw.split(/[\s_\-/(]/)[0];
        if (first && norm(first) !== k) {
          for (var n = 0; n < names.length; n++) {
            if (norm(first) === norm(names[n])) { K = names[n]; inst = cleanInstanceTail(raw.slice(first.length)); break; }
          }
        }
      }
    }
    if (K) {
      if (uid) inst = inst ? (inst + ' · ' + uid) : uid;
      var groupKey = inst ? (K + '|' + norm(inst)) : K;
      var label = inst ? (K + ' · ' + inst) : K;
      var f = FACILITY_BY_KEY[K];
      return { key: K, type: K, typeKey: K, name: label, label: label, instance: inst, identity: uid, groupKey: groupKey, known: !!f, facility: f || null };
    }
    var rawLabel = raw ? (raw + (uid ? ' · ' + uid : '')) : uid;
    if (!rawLabel) return { key: '', type: '', typeKey: '', name: '', label: '', instance: '', identity: uid, groupKey: '', known: false, facility: null };
    var gk = raw ? (uid ? raw + '|' + norm(uid) : raw) : uid;
    return { key: raw || uid, type: '', typeKey: '', name: rawLabel, label: rawLabel, instance: rawLabel, identity: uid, groupKey: gk, known: false, facility: null };
  }
  function mkFacility(name) {
    var f = FACILITY_BY_KEY[name];
    return { key: name, type: name, typeKey: name, name: name, label: name, instance: '', identity: '', groupKey: name, known: !!f, facility: f || null };
  }

  /* ---------------- 행 평가 ---------------- */
  function evaluateRow(row, idx) {
    row = row || {};
    var name = normStr(row.name || '').trim();
    var clsHint = row.classHint || row.cls || '';
    var thresholdInput = row.threshold;
    if (thresholdInput === '' || thresholdInput == null) thresholdInput = null;
    var thresholdUnitInput = normalizeUnit(row.thresholdUnit);
    var qtyRaw = row.qty;
    var qty = parseNum(qtyRaw);
    var density = parseNum(row.density);
    var fac = normalizeFacility(row.facility || '', row.facilityId || row.permit || '');

    var cr = classifyItem(name, { classHint: clsHint, solubility: row.solubility, water: row.water });
    /* 단위를 비워 두면 분류된 대표 품목의 단위(kg/L)를 따른다 */
    var unit = normalizeUnit(row.unit) || cr.unit || (cr.nonHazard ? 'kg' : 'kg');
    var out = {
      index: idx, input: row, name: name,
      matched: cr.matched, nonHazard: !!cr.nonHazard, matchKind: cr.matchKind || 'none',
      cls: cr.cls || null, clsName: cr.clsName || UNCLASSIFIED_LABEL, property: cr.property || '',
      subclass: cr.subclass || '', itemId: cr.itemId || null, itemName: cr.itemName || name,
      displayName: cr.displayName || name, chem: cr.chem || null,
      water: cr.water || null, tags: cr.tags || [], itemNote: cr.note || '', basis: cr.basis || '',
      threshold: cr.threshold != null ? cr.threshold : null, thresholdUnit: cr.unit || null,
      thresholdAuto: cr.threshold != null,
      qty: qty, unitIn: unit, density: isFinite(density) && density > 0 ? density : null,
      qtyBase: null, qtyBaseUnit: null, ratio: null, status: 'ok', messages: (cr.warnings || []).slice(),
      auto: false, facility: fac.groupKey, facilityType: fac.typeKey || fac.key, facilityName: fac.label || fac.name, facilityKnown: fac.known,
      facilityInstance: fac.instance || '', facilityId: fac.identity || '',
      location: normStr(row.location || '').trim(), note: normStr(row.note || '').trim(),
      thresholdOverridden: false, pct: cr.inputPct != null ? cr.inputPct : extractPct(name)
    };

    if (out.nonHazard) {
      out.status = 'nonhazard'; out.clsName = '비위험물'; out.displayName = cr.displayName || name;
      if (cr.reason) out.messages.push(cr.reason);
      out.threshold = null; out.thresholdUnit = null;
      return out;
    }

    /* 사용자 입력 지정수량이 있으면 우선(직접 입력·수정) */
    var userTh = thresholdInput != null ? parseNum(thresholdInput) : NaN;
    if (isFinite(userTh)) {
      if (out.threshold != null && (Math.abs(userTh - out.threshold) > 1e-9 || (thresholdUnitInput && thresholdUnitInput !== out.thresholdUnit))) {
        out.thresholdOverridden = true;
        out.messages.push('지정수량을 입력값(' + userTh + ' ' + (thresholdUnitInput || out.thresholdUnit || '') + ')으로 사용합니다. 사전 법정값: ' + out.threshold + ' ' + (out.thresholdUnit || ''));
      }
      out.threshold = userTh;
      out.thresholdUnit = thresholdUnitInput || out.thresholdUnit || (unitKind(unit) === 'volume' ? 'L' : 'kg');
      out.thresholdAuto = false;
    }
    if (out.threshold != null && (!out.thresholdUnit)) out.thresholdUnit = unitKind(unit) === 'volume' ? 'L' : 'kg';

    if (out.cls == null) {
      out.clsName = UNCLASSIFIED_LABEL;
    }

    /* 수량 검증 */
    if (qtyRaw === '' || qtyRaw == null || !isFinite(qty)) {
      out.status = 'no_qty'; out.messages.push('수량이 비어 있거나 숫자가 아닙니다.');
      return out;
    }
    if (qty < 0) {
      /* 음수 수량은 0으로 잘라 확정하지 않는다 — 유효한 '확인된 0'과 구분해 판정 보류 */
      out.status = 'invalid_qty';
      out.ratio = null;
      out.qty = qty;
      out.messages.push('음수 수량(' + qty + ')은 유효하지 않습니다 — 0 이상의 수량을 입력하세요. 수량이 확인되기 전에는 R값·합계·법적 판정을 확정하지 않습니다(판정 보류).');
      return out;
    }
    var ui = unitInfo(unit);
    if (!ui) {
      out.status = 'invalid_unit'; out.messages.push('단위를 해석할 수 없습니다: ' + (row.unit || '(없음)') + ' — kg·g·t·L·mL·kL·m³ 중 선택하세요.');
      return out;
    }
    out.qtyBase = toBase(out.qty, ui.key);
    out.qtyBaseUnit = ui.kind === 'mass' ? 'kg' : 'L';

    if (out.threshold == null) {
      out.status = out.cls != null ? 'no_threshold' : 'unclassified';
      if (out.status === 'unclassified') out.messages.push('품목 사전에 없고 지정수량도 입력되지 않아 R값을 계산할 수 없습니다.');
      else out.messages.push('지정수량을 확인할 수 없습니다 — 직접 입력하세요.');
      return out;
    }
    if (!(out.threshold > 0)) {
      out.status = 'invalid_threshold'; out.messages.push('지정수량은 0보다 커야 합니다.');
      return out;
    }
    var ti = unitInfo(out.thresholdUnit);
    if (!ti) {
      out.status = 'invalid_threshold_unit'; out.messages.push('지정수량 단위를 해석할 수 없습니다: ' + out.thresholdUnit);
      return out;
    }
    var thBase = toBase(out.threshold, ti.key);
    /* 유별·품명 미확인(미분류) 행은 지정수량을 직접 입력해도 R값은 참고 계산일 뿐이다 — 확정 합계·합격/부적합 판정 금지(HOLD) */
    if (out.cls == null) {
      out.unresolved = true; out.referenceOnly = true;
      out.messages.push('품목이 사전에 없어 유별·품명이 미확인입니다 — 입력한 지정수량(' + out.threshold + ' ' + out.thresholdUnit + ')으로 R값을 참고 계산했지만, 유별·품명을 확인하기 전에는 합계·구간·법적 판정을 확정하지 않습니다(판정 보류).');
    }
    if (out.qty === 0) { out.ratio = 0; out.status = 'ok'; out.zeroConfirmed = true; return out; }

    if (ui.kind === ti.kind) {
      out.ratio = out.qtyBase / thBase;
      return out;
    }
    /* 단위 불일치(질량 ↔ 부피): 밀도(kg/L)가 있으면 환산 */
    if (out.density) {
      if (ui.kind === 'mass') {
        var volL = out.qtyBase / out.density;     /* kg ÷ (kg/L) = L */
        out.converted = { value: volL, unit: 'L', from: out.qtyBaseUnit, density: out.density };
        out.ratio = volL / thBase;
      } else {
        var massKg = out.qtyBase * out.density;   /* L × (kg/L) = kg */
        out.converted = { value: massKg, unit: 'kg', from: out.qtyBaseUnit, density: out.density };
        out.ratio = massKg / thBase;
      }
      out.messages.push('단위 불일치를 밀도 ' + out.density + ' kg/L로 환산했습니다(' + (ui.kind === 'mass' ? '질량→부피' : '부피→질량') + ').');
      return out;
    }
    out.status = 'unit_mismatch';
    out.messages.push('단위 불일치: 수량은 ' + ui.label + '(' + (ui.kind === 'mass' ? '질량' : '부피') + '), 지정수량은 ' + ti.label + '(' + (ti.kind === 'mass' ? '질량' : '부피') + ')입니다. 밀도(kg/L)를 입력하면 환산됩니다.');
    return out;
  }

  /* 액체(부피 L) 환산량 — 부피 입력뿐 아니라 질량→부피(밀도) 환산분도 포함한다 */
  function rowLiquidL(r) {
    if (!r || r.nonHazard || r.unresolved) return 0;
    if (r.converted && r.converted.unit === 'L' && isFinite(r.converted.value)) return r.converted.value;
    if (r.qtyBase != null && r.qtyBaseUnit === 'L') return r.qtyBase;
    return 0;
  }

  /* evaluateAll(rows) → 통합 결과 */
  function evaluateAll(rows) {
    var list = (rows || []).map(function (r, i) { return evaluateRow(r, i); });
    var groups = {};
    var order = [];
    function ensureGroup(key, label, known, typeKey, facility) {
      if (!groups[key]) {
        groups[key] = {
          key: key, label: label || key, known: !!known, facility: facility || null, typeKey: typeKey || key, typeLabel: typeKey || key,
          rows: [], classR: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0 }, classCount: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0 },
          classItems: { '1': [], '2': [], '3': [], '4': [], '5': [], '6': [] },
          unclassifiedR: 0, totalR: 0, referenceR: 0, referenceCount: 0, liquidL: 0, valid: 0, issues: 0, incomplete: false,
          issueNames: []
        };
        order.push(key);
      }
      return groups[key];
    }
    list.forEach(function (r) {
      var key = r.facility || '__none__';
      var label = r.facility ? r.facilityName : '제조소등 미지정';
      var tk = r.facility ? (r.facilityType || r.facility) : '제조소등 미지정';
      var g = ensureGroup(key, label, r.facility ? r.facilityKnown : false, tk, r.facility ? (FACILITY_BY_KEY[r.facilityType] || null) : null);
      g.rows.push(r);
      if (r.status === 'ok' && r.ratio != null && isFinite(r.ratio) && !r.unresolved) {
        g.valid++;
        g.totalR += r.ratio;
        if (r.cls != null) { g.classR[String(r.cls)] += r.ratio; g.classCount[String(r.cls)]++; g.classItems[String(r.cls)].push(r); }
        else { g.unclassifiedR += r.ratio; g.classCount.u = (g.classCount.u || 0) + 1; }
      } else if (r.status === 'ok' && r.ratio != null && isFinite(r.ratio) && r.unresolved) {
        /* 분류 미확인 참고 계산 — R값은 참고로만 남기고 확정 합계·유효 건수에서 제외, 확인 필요로 집계 */
        g.issues++;
        g.issueNames.push(r.name || '(빈 품목)');
        g.referenceR += r.ratio; g.referenceCount++;
        g.unclassifiedR += r.ratio;
        g.classCount.u = (g.classCount.u || 0) + 1;
      } else if (r.status !== 'nonhazard') {
        g.issues++;
        g.issueNames.push(r.name || '(빈 품목)');
      }
      g.liquidL += rowLiquidL(r);
    });
    var classTotals = {};
    CAT.CLASSES.forEach(function (c) { classTotals[String(c.no)] = { cls: c.no, name: c.name, property: c.property, r: 0, count: 0, items: [] }; });
    var totalR = 0, unclassifiedR = 0, unclassifiedCount = 0, validCount = 0, issueCount = 0, nonHazardCount = 0, referenceR = 0, referenceCount = 0;
    list.forEach(function (r) {
      if (r.nonHazard) { nonHazardCount++; return; }
      if (r.status === 'ok' && r.ratio != null && isFinite(r.ratio)) {
        if (r.unresolved) {
          /* 분류 미확인 참고 계산 — 참고 합계에만 기록하고 확정 합계·유효 건수에서 제외 */
          referenceR += r.ratio; referenceCount++; issueCount++;
          unclassifiedR += r.ratio; unclassifiedCount++;
        } else {
          validCount++; totalR += r.ratio;
          if (r.cls != null) { var t = classTotals[String(r.cls)]; t.r += r.ratio; t.count++; t.items.push(r); }
          else { unclassifiedR += r.ratio; unclassifiedCount++; }
        }
      } else { issueCount++; }
    });
    Object.keys(classTotals).forEach(function (k) {
      var t = classTotals[k];
      t.share = totalR > 0 ? (t.r / totalR * 100) : 0;
    });
    var groupList = order.map(function (k) {
      var g = groups[k];
      g.share = totalR > 0 ? (g.totalR / totalR * 100) : 0;
      g.band = bandOf(g.totalR);
      g.incomplete = g.issues > 0;
      return g;
    }).sort(function (a, b) {
      if (a.key === '__none__') return 1; if (b.key === '__none__') return -1;
      return b.totalR - a.totalR;
    });
    /* 유형별(사업장 참고) 집계 — 개별 제조소등(인스턴스)과 분리한다. 혼재·법적 기준은 인스턴스별 적용 */
    var typeGroups = {}, typeOrder = [];
    groupList.forEach(function (g) {
      var tk = g.key === '__none__' ? '__none__' : (g.typeKey || g.key);
      if (!typeGroups[tk]) {
        typeGroups[tk] = { key: tk, label: g.key === '__none__' ? '제조소등 미지정' : tk, facility: g.facility || null, instances: [], totalR: 0, valid: 0, issues: 0, incomplete: false };
        typeOrder.push(tk);
      }
      var tg = typeGroups[tk];
      tg.instances.push(g); tg.totalR += g.totalR; tg.valid += g.valid; tg.issues += g.issues;
      tg.referenceR = (tg.referenceR || 0) + (g.referenceR || 0); tg.referenceCount = (tg.referenceCount || 0) + (g.referenceCount || 0);
    });
    var typeGroupList = typeOrder.map(function (k) {
      var tg = typeGroups[k];
      tg.incomplete = tg.issues > 0;
      tg.share = totalR > 0 ? (tg.totalR / totalR * 100) : 0;
      tg.instanceCount = tg.instances.length;
      return tg;
    }).sort(function (a, b) { return b.totalR - a.totalR; });
    var siteLiquidL = 0;
    list.forEach(function (r) { siteLiquidL += rowLiquidL(r); });
    var incomplete = issueCount > 0;
    var result = {
      rows: list, groups: groups, groupList: groupList, typeGroups: typeGroups, typeGroupList: typeGroupList,
      classTotals: classTotals, totalR: totalR, unclassifiedR: unclassifiedR, unclassifiedCount: unclassifiedCount,
      referenceR: referenceR, referenceCount: referenceCount,
      validCount: validCount, issueCount: issueCount, nonHazardCount: nonHazardCount, siteLiquidL: siteLiquidL,
      incomplete: incomplete, hold: incomplete, bandIncomplete: incomplete,
      band: bandOf(totalR)
    };
    result.mixing = checkMixing(result);
    result.legal = {};
    groupList.forEach(function (g) { result.legal[g.key] = facilityLegal(g); });
    return result;
  }

  function bandOf(r) {
    r = Number(r) || 0;
    for (var i = 0; i < CAT.BANDS.length; i++) if (r < CAT.BANDS[i].max) return Object.assign({ ratio: r }, CAT.BANDS[i]);
    return Object.assign({ ratio: r }, CAT.BANDS[CAT.BANDS.length - 1]);
  }

  /* ---------------- 혼재 판정 ---------------- */
  function clsName(n) { return CLASS_BY_NO[n] ? CLASS_BY_NO[n].name : ('제' + n + '류'); }
  function clsFull(n) { var c = CLASS_BY_NO[n]; return c ? (c.name + '(' + c.property + ')') : ('제' + n + '류'); }
  function itemTags(rows, tag) { return rows.filter(function (r) { return (r.tags || []).indexOf(tag) > -1; }); }
  function namesOf(rows) { return rows.map(function (r) { return r.name || r.displayName; }); }

  function checkMixing(res) {
    var findings = [];
    var byGroup = {};
    res.groupList.forEach(function (g) {
      var gf = [];
      var classes = [1, 2, 3, 4, 5, 6].filter(function (n) { return g.classCount[String(n)] > 0; });
      for (var i = 0; i < classes.length; i++) {
        for (var j = i; j < classes.length; j++) {
          var a = classes[i], b = classes[j];
          if (a === b) {
            if (a === 3) {
              /* 별표 18 Ⅲ.3 — 황린 등 물속 저장 물품과 금수성물질 */
              var yp = itemTags(g.classItems['3'], 'yellowPhosphorus');
              var wr = itemTags(g.classItems['3'], 'waterReactive');
              if (yp.length && wr.length) {
                gf.push({
                  group: g.key, groupLabel: g.label, rule: 'storage', code: '18-3', classes: [3, 3], label: '제3류 내부',
                  level: 'prohibit', reason: '황린(물속 저장)과 금수성물질은 동일한 저장소에 저장할 수 없습니다.',
                  basis: '위험물안전관리법 시행규칙 [별표 18] Ⅲ. 저장의 기준 제3호',
                  itemsA: namesOf(yp), itemsB: namesOf(wr), automatic: ['18-3']
                });
              }
            }
            continue;
          }
          var itemsA = g.classItems[String(a)], itemsB = g.classItems[String(b)];
          var Ra = g.classR[String(a)], Rb = g.classR[String(b)];
          var pairLabel = clsName(a) + ' × ' + clsName(b);

          /* ---- 별표 19 부표 2 (운반 혼재기준) ---- */
          var v = CAT.MIX19.grid[String(a)][String(b)];
          if (v === 'X') {
            var exempt = Ra <= CAT.MIX19.exemptRatio + 1e-12 || Rb <= CAT.MIX19.exemptRatio + 1e-12;
            if (exempt) {
              gf.push({
                group: g.key, groupLabel: g.label, rule: 'mix19', code: '19', classes: [a, b], label: pairLabel, level: 'exempt',
                reason: '제' + a + '류 ' + fmt2(Ra) + '배 · 제' + b + '류 ' + fmt2(Rb) + '배 — 한쪽이 지정수량의 1/10 이하라 별표 19 부표 2 적용 제외(비고 3).',
                basis: CAT.MIX19.basis + ' — 비고 3',
                itemsA: namesOf(itemsA), itemsB: namesOf(itemsB), automatic: ['19-exempt']
              });
            } else {
              gf.push({
                group: g.key, groupLabel: g.label, rule: 'mix19', code: '19', classes: [a, b], label: pairLabel, level: 'prohibit',
                reason: '유별을 달리하는 위험물 혼재 불가(×): ' + clsFull(a) + ' 위험물과 ' + clsFull(b) + ' 위험물은 함께 적재·혼재할 수 없습니다. (제' + a + '류 ' + fmt2(Ra) + '배 · 제' + b + '류 ' + fmt2(Rb) + '배)',
                basis: CAT.MIX19.basis,
                itemsA: namesOf(itemsA), itemsB: namesOf(itemsB), automatic: ['19']
              });
            }
          } else if (v === 'O') {
            gf.push({
              group: g.key, groupLabel: g.label, rule: 'mix19', code: '19', classes: [a, b], label: pairLabel, level: 'ok',
              reason: '별표 19 부표 2: 제' + a + '류 × 제' + b + '류 = 혼재 가능(○).',
              basis: CAT.MIX19.basis, itemsA: namesOf(itemsA), itemsB: namesOf(itemsB), automatic: ['19-ok']
            });
          }

          /* ---- 별표 18 Ⅲ.2 (저장소 저장 기준) ---- */
          var sf = storageFinding(g, a, b, itemsA, itemsB);
          if (sf) gf.push(sf);
        }
      }
      byGroup[g.key] = gf;
      gf.forEach(function (f) { findings.push(f); });
    });
    var counted = findings.filter(function (f) { return f.level === 'prohibit' && f.rule === 'storage' || f.level === 'prohibit' && f.rule === 'mix19'; });
    return {
      findings: findings, byGroup: byGroup,
      prohibitCount: findings.filter(function (f) { return f.level === 'prohibit'; }).length,
      conditionalCount: findings.filter(function (f) { return f.level === 'conditional' || f.level === 'check'; }).length,
      groupsWithViolation: Object.keys(byGroup).filter(function (k) { return byGroup[k].some(function (f) { return f.level === 'prohibit'; }); })
    };
  }
  function fmt2(n) { return (Math.round((Number(n) || 0) * 100) / 100).toFixed(2); }

  function storageFinding(g, a, b, itemsA, itemsB) {
    var facility = g.facility;
    var facName = g.label;
    var pair = a < b ? [a, b] : [b, a];
    var low = pair[0], high = pair[1];
    var lowItems = g.classItems[String(low)], highItems = g.classItems[String(high)];
    var ex = null;
    for (var i = 0; i < CAT.STORAGE_EXCEPTIONS.length; i++) {
      var e = CAT.STORAGE_EXCEPTIONS[i];
      if (e.pair[0] === low && e.pair[1] === high) { ex = e; break; }
    }
    var base = { group: g.key, groupLabel: facName, rule: 'storage', code: '18-2', classes: [a, b], label: clsName(a) + ' × ' + clsName(b), itemsA: namesOf(itemsA), itemsB: namesOf(itemsB) };
    if (!ex) {
      return Object.assign(base, {
        level: 'prohibit',
        reason: '유별을 달리하는 위험물은 동일 저장소에 저장할 수 없습니다(별표 18 Ⅲ.2 단서 각목 예외에 해당하지 않음).',
        basis: '위험물안전관리법 시행규칙 [별표 18] Ⅲ. 저장의 기준 제2호', automatic: ['18']
      });
    }
    /* 예외 각목 해당 여부 — 품목 태그로 판단 */
    var allowedLow = [], deniedLow = [], allowedHigh = [], checkParts = [];
    function evaluateSide(items, clsNo) {
      return items.map(function (it) {
        var tags = it.tags || [];
        if (ex.rejectTagOnCls1 && clsNo === 1 && tags.indexOf(ex.rejectTagOnCls1) > -1) return { item: it, ok: false, why: '알칼리금속의 과산화물은 가목 예외 제외' };
        if (ex.requireTagOnCls3 && clsNo === 3) return { item: it, ok: tags.indexOf(ex.requireTagOnCls3) > -1, why: '황린만 다목 예외' };
        if (ex.requireTagOnCls2 && clsNo === 2) return { item: it, ok: tags.indexOf(ex.requireTagOnCls2) > -1, why: '제2류 중 인화성고체만 라목 예외' };
        if (ex.requireTagOnCls5 && clsNo === 5) return { item: it, ok: tags.indexOf(ex.requireTagOnCls5) > -1, why: '제5류 중 유기과산화물만 바목 예외' };
        return { item: it, ok: true, why: '' };
      });
    }
    var evalPair = [];
    if (ex.requireTagOnCls3Any) {
      /* 마목: 제3류가 알킬알루미늄등이고 제4류가 알킬알루미늄·알킬리튬을 함유해야 함 → 구성 확인 필요 */
      var alk = lowItems.concat(highItems).filter(function (it) { return (it.tags || []).some(function (t) { return ex.requireTagOnCls3Any.indexOf(t) > -1; }); });
      if (!alk.length) {
        return Object.assign(base, {
          level: 'prohibit',
          reason: '별표 18 Ⅲ.2 마목 예외(알킬알루미늄등과 알킬알루미늄·알킬리튬을 함유한 제4류)에 해당하지 않아 동일 저장소 저장 금지입니다.',
          basis: '위험물안전관리법 시행규칙 [별표 18] Ⅲ. 저장의 기준 제2호', automatic: ['18']
        });
      }
      return Object.assign(base, {
        level: 'check',
        reason: '별표 18 Ⅲ.2 마목: 제3류 알킬알루미늄등 + 제4류(알킬알루미늄·알킬리튬을 함유한 것)에 한해 조건부 허용. 제4류의 함유 여부를 확인하고, 옥내저장소·옥외저장소에서 유별로 정리 저장 + 서로 1m 이상 간격을 두어야 합니다.',
        basis: '위험물안전관리법 시행규칙 [별표 18] Ⅲ. 저장의 기준 제2호 마목', automatic: ['18-check']
      });
    }
    if (ex.noteOnly) {
      /* 바목: 제5류 유기과산화물 + 제4류(유기과산화물 함유) → 확인 필요 */
      var per = highItems.concat(lowItems).filter(function (it) { return (it.tags || []).indexOf('organicPeroxide') > -1; });
      if (!per.length) {
        return Object.assign(base, {
          level: 'prohibit',
          reason: '별표 18 Ⅲ.2 바목 예외(유기과산화물을 함유한 제4류와 제5류 유기과산화물)에 해당하지 않아 동일 저장소 저장 금지입니다.',
          basis: '위험물안전관리법 시행규칙 [별표 18] Ⅲ. 저장의 기준 제2호', automatic: ['18']
        });
      }
      return Object.assign(base, {
        level: 'check',
        reason: '별표 18 Ⅲ.2 바목: 제5류 유기과산화물 + 제4류 중 유기과산화물을 함유한 것에 한해 조건부 허용. 제4류 제품의 함유 여부를 확인하고, 옥내저장소·옥외저장소에서 유별로 정리 저장 + 1m 이상 간격을 두어야 합니다.',
        basis: '위험물안전관리법 시행규칙 [별표 18] Ⅲ. 저장의 기준 제2호 바목', automatic: ['18-check']
      });
    }
    var eLow = evaluateSide(lowItems, low);
    var eHigh = evaluateSide(highItems, high);
    eLow.forEach(function (x) { if (x.ok) allowedLow.push(x.item); else deniedLow.push(x); });
    eHigh.forEach(function (x) { if (x.ok) allowedHigh.push(x.item); });

    var label = ex.key + '목';
    var deniedHigh = eHigh.filter(function (x) { return !x.ok; });
    if (deniedLow.length || deniedHigh.length) {
      var dn = deniedLow.concat(deniedHigh).map(function (x) { return (x.item.displayName || x.item.name) + '(' + x.why + ')'; });
      return Object.assign(base, {
        level: 'prohibit',
        reason: '별표 18 Ⅲ.2 ' + label + ' 예외 대상이 아닌 품목이 있어 동일 저장소 저장 금지입니다 — ' + dn.join(', '),
        basis: '위험물안전관리법 시행규칙 [별표 18] Ⅲ. 저장의 기준 제2호 ' + label, automatic: ['18']
      });
    }
    var okFacility = !!(facility && facility.mixExceptionOk);
    if (!okFacility) {
      return Object.assign(base, {
        level: 'prohibit',
        reason: '별표 18 Ⅲ.2 ' + label + ' 예외는 옥내저장소 또는 옥외저장소에서 위험물을 유별로 정리하여 저장하고 서로 1m 이상 간격을 두는 경우에만 허용됩니다. 현재 제조소등: ' + facName + ' — 동일 저장소 저장 금지.',
        basis: '위험물안전관리법 시행규칙 [별표 18] Ⅲ. 저장의 기준 제2호 ' + label, automatic: ['18']
      });
    }
    return Object.assign(base, {
      level: 'conditional',
      reason: '별표 18 Ⅲ.2 ' + label + ' 조건부 허용: 옥내저장소·옥외저장소에서 위험물을 유별로 정리하여 저장하고 서로 1m 이상 간격을 두면 허용됩니다. (' + ex.text + ')',
      basis: '위험물안전관리법 시행규칙 [별표 18] Ⅲ. 저장의 기준 제2호 ' + label,
      conditionText: ex.text, automatic: ['18-cond']
    });
  }

  /* ---------------- 제조소등별 법적 기준 ---------------- */
  function facilityLegal(g) {
    var f = g.facility;
    var R = g.totalR;
    var inc = !!(g.issues > 0);
    var issueNames = (g.issueNames || []).slice(0, 3).join(', ') + ((g.issues || 0) > 3 ? ' 외' : '');
    var issueNote = inc ? ('미확인 ' + g.issues + '건(' + issueNames + ')으로 합계 불완전') : '';
    function holdText(base) { return base + ' — ' + issueNote + ' → 판정 보류(HOLD). 남은 품목을 확인한 뒤 다시 판정하세요.'; }
    var out = {
      totalR: R, band: bandOf(R), complete: !inc, hold: inc, issueCount: g.issues || 0,
      stockBasisNote: '입력된 현재 재고·취급 수량 기준의 참고 판정입니다. 설치허가·정기검사·자체소방대 등 법정 기준은 현재 재고가 아니라 허가받은 저장능력·시설 조건(탱크 용량 등)과 관할 소방서 확인이 기준입니다.',
      permit: { applicable: R >= 1, text: '지정수량 이상 — 제조소등 설치허가 대상(법 제6조)' + (R >= 1 ? '' : ' 아님'), basis: '위험물안전관리법 제6조', hold: inc && R < 1 }
    };
    if (inc && R < 1) {
      out.permit.applicable = null;
      out.permit.text = holdText('제조소등 설치허가(지정수량 이상) 대상 여부');
    } else if (R >= 1) {
      out.permit.text = '지정수량 이상(' + fmt2(R) + '배) — 제조소등 설치허가 대상(법 제6조)' + (inc ? ' · ' + issueNote + '(확인되면 더 증가)' : '');
    } else {
      out.permit.text = '지정수량 미만(' + fmt2(R) + '배) — 설치허가 대상 아님(시·도 조례 소량위험물 기준 확인)';
    }
    /* 예방규정 (시행령 제15조①) */
    var prev = { applicable: null, threshold: null, current: R, text: '', basis: '위험물안전관리법 시행령 제15조제1항', hold: false };
    if (f) {
      if (!f.prevention) {
        prev.text = '시행령 제15조제1항 각 호에 없는 시설 유형 — 예방규정 대상 조항 없음(관할 확인)';
      } else if (f.prevention.mode === '무조건') {
        prev.applicable = true; prev.text = f.prevention.text + ' — 예방규정 대상';
        prev.basis = '위험물안전관리법 시행령 제15조제1항 ' + (f.key === '암반탱크저장소' ? '제5호' : '제6호');
        if (inc) prev.text += ' · ' + issueNote + '(시설 유형상 대상 여부는 변동 없음)';
      } else {
        prev.threshold = f.prevention.mult;
        prev.applicable = R >= f.prevention.mult;
        var no = f.key === '제조소' ? '제1호' : f.key === '옥외저장소' ? '제2호' : f.key === '옥내저장소' ? '제3호' : f.key === '옥외탱크저장소' ? '제4호' : '제7호';
        prev.basis = '위험물안전관리법 시행령 제15조제1항 ' + no;
        if (inc && prev.applicable === false) {
          prev.applicable = null; prev.hold = true;
          prev.text = f.prevention.text + ' — 확인된 품목 부분합 ' + fmt2(R) + '배 / 기준 ' + f.prevention.mult + '배 · ' + issueNote + ' → 판정 보류(HOLD). 남은 품목을 확인한 뒤 다시 판정하세요.';
        } else {
          prev.text = f.prevention.text + ' — 현재 ' + fmt2(R) + '배 / 기준 ' + f.prevention.mult + '배 ' + (prev.applicable ? '이상 → 대상' : '미만 → 비대상') + (inc ? ' · ' + issueNote + '(확인되면 더 증가)' : '');
        }
        if (f.key === '일반취급소') prev.note = '제4류(특수인화물 제외)만 지정수량 50배 이하이고 제1석유류·알코올류가 10배 이하인 보일러·버너형 또는 용기에 옮겨 담거나 탱크에 주입하는 일반취급소는 제외.';
      }
    } else {
      prev.text = '제조소등(시설 유형)을 지정하면 예방규정·정기점검 기준을 판정합니다.';
    }
    if (prev.applicable && R >= 3000) {
      prev.evaluation = true;
      prev.evaluationText = '최대수량 합계 지정수량 ' + fmt2(R) + '배(3,000배 이상) — 예방규정 이행 실태 평가 대상(시행령 제15조제2항)';
    } else if (prev.applicable === null) {
      prev.evaluation = null;
      prev.evaluationHold = true;
    } else {
      prev.evaluation = false;
    }
    out.prevention = prev;

    /* 정기점검 (시행령 제16조) */
    var ins = { applicable: false, text: '', basis: '위험물안전관리법 시행령 제16조', hold: false };
    var notes = [];
    if (prev.applicable) { ins.applicable = true; notes.push('제16조제1호 — 예방규정 대상 제조소등'); }
    if (f && (f.key === '지하탱크저장소' || f.key === '이동탱크저장소')) { ins.applicable = true; notes.push('제16조' + (f.key === '지하탱크저장소' ? '제2호(지하탱크저장소)' : '제3호(이동탱크저장소)')); }
    if (f && (f.key === '제조소' || f.key === '주유취급소' || f.key === '일반취급소')) notes.push('제16조제4호 — 지하에 매설된 위험물 탱크가 있는 ' + f.key + '은(는) 정기점검 대상');
    if (f && f.key === '이동탱크저장소') notes.push('이동탱크저장소도 제16조 대상');
    if (ins.applicable) {
      ins.text = '정기점검 대상 — ' + notes.join(' · ');
      if (prev.hold) ins.text += ' · ' + issueNote + '(예방규정 대상은 확정, 제1호 외 사유 포함 시 증가 가능)';
    } else if (prev.applicable === null && !prev.hold) {
      ins.text = f ? ('예방규정 대상 아님' + (notes.length ? ' · ' + notes.join(' · ') : ' · 지하 매설탱크가 없으면 제16조 대상 아님')) : '제조소등을 지정하면 판정합니다';
    } else if (prev.hold) {
      ins.applicable = null; ins.hold = true;
      ins.text = holdText('정기점검 대상 여부(예방규정 대상 제16조제1호)');
    } else {
      ins.text = f ? ('예방규정 대상 아님' + (notes.length ? ' · ' + notes.join(' · ') : ' · 지하 매설탱크가 없으면 제16조 대상 아님')) : '제조소등을 지정하면 판정합니다';
    }
    out.regularInspect = ins;

    /* 정기검사 (시행령 제17조) — 허가받은 저장능력·시설 조건 기준, 현재 재고는 참고값 */
    var liq = g.liquidL || 0;
    var rt = { applicable: false, basis: '위험물안전관리법 시행령 제17조', liquidL: liq };
    var liqTxt = Math.round(liq).toLocaleString('ko-KR') + ' L';
    var capNote = '허가받은 저장능력(탱크 총용량)·시설 조건 기준 판정이며, 현재 입력 재고의 부피 환산 합계(' + liqTxt + ', 질량→부피 밀도 환산 포함)는 참고값입니다. 관할 소방서 확인 필요.';
    if (f && f.key === '옥외탱크저장소') {
      rt.applicable = liq >= 500000;
      rt.basisNote = capNote;
      if (inc && rt.applicable === false) {
        rt.applicable = null; rt.hold = true;
        rt.text = '옥외탱크저장소 액체위험물 50만리터 이상(허가 저장능력 기준) — 확인된 품목 부분합 ' + liqTxt + ' · ' + issueNote + ' → 판정 보류(HOLD). ' + capNote;
      } else {
        rt.text = '액체위험물을 저장·취급하는 50만리터 이상 옥외탱크저장소 — 현재 입력 재고의 부피 환산 합계 ' + liqTxt + ' ' + (rt.applicable ? '→ 정기검사 대상' : '(50만L 미만)') + (inc ? ' · ' + issueNote + '(확인되면 더 증가)' : '') + ' · ' + capNote;
      }
    } else {
      rt.text = '옥외탱크저장소(액체위험물 50만리터 이상, 허가 저장능력 기준)만 대상 — 해당 없음';
    }
    out.regularTest = rt;

    /* 자체소방대 (시행령 제18조) */
    var fb = { applicable: false, basis: '위험물안전관리법 시행령 제18조', hold: false };
    var cls4 = g.classR['4'];
    if (f && (f.key === '제조소' || f.key === '일반취급소')) {
      fb.threshold = 3000; fb.current = cls4;
      fb.applicable = cls4 >= 3000;
      if (inc && fb.applicable === false) {
        fb.applicable = null; fb.hold = true;
        fb.text = '제4류 위험물을 취급하는 ' + f.key + ' — 확인된 제4류 부분합 R ' + fmt2(cls4) + '배 / 기준 3,000배 · ' + issueNote + ' → 판정 보류(HOLD). 현재 재고 기준 참고이며 법정 기준은 허가된 취급·저장 조건과 관할 확인입니다.';
      } else {
        fb.text = '제4류 위험물을 취급하는 ' + f.key + ' — 제4류 R ' + fmt2(cls4) + '배 / 기준 3,000배(지정수량 3천배) 이상 ' + (fb.applicable ? '→ 자체소방대 설치 대상' : '미만') + (inc ? ' · ' + issueNote + '(확인되면 더 증가)' : '') + ' · 현재 재고 기준 참고(허가 조건 확인)';
      }
    } else if (f && f.key === '옥외탱크저장소') {
      fb.threshold = 500000; fb.current = cls4;
      fb.applicable = cls4 >= 500000;
      if (inc && fb.applicable === false) {
        fb.applicable = null; fb.hold = true;
        fb.text = '제4류 위험물을 저장하는 옥외탱크저장소 — 확인된 제4류 부분합 R ' + fmt2(cls4) + '배 / 기준 50만배 · ' + issueNote + ' → 판정 보류(HOLD). 현재 재고 기준 참고이며 법정 기준은 허가 저장능력·시설 조건 확인입니다.';
      } else {
        fb.text = '제4류 위험물을 저장하는 옥외탱크저장소 — 제4류 R ' + fmt2(cls4) + '배 / 기준 50만배 이상 ' + (fb.applicable ? '→ 자체소방대 설치 대상' : '미만') + (inc ? ' · ' + issueNote + '(확인되면 더 증가)' : '') + ' · 현재 재고 기준 참고(허가 조건 확인)';
      }
    } else {
      fb.text = '제4류 위험물을 취급하는 제조소·일반취급소(3,000배 이상) 또는 제4류를 저장하는 옥외탱크저장소(50만배 이상)만 대상 — 해당 없음';
    }
    out.fireBrigade = fb;

    /* 안전관리자 (법 제15조) */
    var mg = { basis: '위험물안전관리법 제15조 · 시행령 [별표 6]', hold: false };
    if (f && f.key === '이동탱크저장소') {
      mg.applicable = false; mg.text = '이동탱크저장소는 법 제15조제1항 단서로 안전관리자 선임 대상에서 제외됩니다.';
    } else if (R >= 1) {
      mg.applicable = true; mg.text = '제조소등 — 위험물안전관리자(안전관리자) 1인 이상 선임 의무. 자격은 시설 종류·규모별 시행령 별표 6 확인.' + (inc ? ' · ' + issueNote + '(확인되면 더 증가)' : '');
    } else if (inc) {
      mg.applicable = null; mg.hold = true;
      mg.text = '확인된 품목 부분합 ' + fmt2(R) + '배(지정수량 미만) · ' + issueNote + ' → 안전관리자 선임 의무 판정 보류(HOLD). 남은 품목을 확인한 뒤 다시 판정하세요.';
    } else {
      mg.applicable = false; mg.text = '지정수량 미만(제조소등 아님) — 안전관리자 선임 의무는 발생하지 않습니다. (시설 설치 시 허가 대상 여부 확인)';
    }
    out.manager = mg;
    return out;
  }

  /* ---------------- 다법규(화관법·화평법·산안법) ---------------- */
  function extraAliases(ko) {
    var map = {
      '휘발유': ['가솔린', 'gasoline', '휘발유'],
      '등유': ['kerosene'],
      '경유': ['디젤', 'diesel'],
      '나프타': ['naphtha'],
      '미네랄스피릿': ['mineral spirits', '스피릿'],
      '과산화벤조일': ['bpo', '벤조일퍼옥사이드'],
      '메틸에틸케톤퍼옥사이드': ['mekp'],
      'tert-부틸퍼옥사이드': ['tert-butyl hydroperoxide', 't-부틸퍼옥사이드'],
      'tert-부탄올': ['t-부탄올'],
      '1,4-다이옥산': ['다이옥산', 'dioxane'],
      '테트라하이드로퓨란': ['thf'],
      '메틸터셔리부틸에테르': ['mtbe'],
      '아세토니트릴': ['acetonitrile'],
      '디메틸설폭사이드': ['dmso'],
      'N,N-디메틸아세트아미드': ['dmac', '디메틸아세트아미드'],
      '황산히드록실아민': ['하이드록실아민황산염', 'hydroxylamine sulfate'],
      '염산히드록실아민': ['하이드록실아민염산염', 'hydroxylamine hydrochloride'],
      '아조디이소부티로니트릴': ['aibn'],
      '질산구아니딘': ['guanidine nitrate'],
      '1,1-디메틸히드라진': ['udmh'],
      '사불화규소': ['테트라플루오르화규소', 'silicon tetrafluoride'],
      '삼불화질소': ['nitrogen trifluoride'],
      '삼불화염소': ['chlorine trifluoride'],
      '액화석유가스': ['lpg', '프로판', '부탄'],
      '천연가스': ['lng', '메탄', 'methane'],
      '염화메틸': ['메틸클로라이드', 'methyl chloride'],
      '중크롬산칼륨': ['다이크롬산칼륨', 'potassium dichromate'],
      '중크롬산나트륨': ['다이크롬산나트륨', 'sodium dichromate'],
      '과망간산칼륨': ['과망가니즈산칼륨', 'potassium permanganate'],
      '과황산나트륨': ['sodium persulfate'],
      '과황산칼륨': ['potassium persulfate'],
      '과황산암모늄': ['ammonium persulfate'],
      '과염소산칼륨': ['potassium perchlorate'],
      '과염소산암모늄': ['ammonium perchlorate'],
      '과염소산나트륨': ['sodium perchlorate'],
      '아염소산나트륨': ['sodium chlorite'],
      '아질산나트륨': ['sodium nitrite'],
      '차아염소산나트륨': ['sodium hypochlorite', '락스'],
      '차아염소산칼슘': ['calcium hypochlorite'],
      '과산화수소': ['hydrogen peroxide', 'h2o2'],
      '질산': ['nitric acid'],
      '황산': ['sulfuric acid'],
      '염산': ['염화수소', 'hydrochloric acid'],
      '황산구리': ['copper sulfate'],
      '황산니켈': ['nickel sulfate'],
      '염화제이철': ['삼염화철', 'ferric chloride', 'iron trichloride'],
      '염화철': ['염화제일철', 'ferrous chloride'],
      '중크롬산암모늄': ['ammonium dichromate'],
      '과요오드산칼륨': ['potassium periodate'],
      '수소화붕소나트륨': ['sodium borohydride'],
      '수소화붕소칼륨': ['potassium borohydride'],
      '수소화리튬알루미늄': ['lah', 'lithium aluminum hydride'],
      '수소화나트륨': ['sodium hydride'],
      '수소화칼슘': ['calcium hydride'],
      '탄화칼슘': ['calcium carbide', '칼슘카바이드'],
      '탄화알루미늄': ['aluminum carbide'],
      '인화칼슘': ['calcium phosphide'],
      '트리에틸알루미늄': ['teal', 'triethylaluminum'],
      '부틸리튬': ['n-butyllithium', 'n-부틸리튬'],
      '트리클로로실란': ['trichlorosilane'],
      '테트라클로로실란': ['silicon tetrachloride'],
      '디클로로실란': ['dichlorosilane'],
      '쿠멘하이드로퍼옥사이드': ['cumene hydroperoxide'],
      '다이쿠밀퍼옥사이드': ['dicumyl peroxide'],
      '과산화아세틸': ['diacetyl peroxide'],
      '과산화요소': ['urea peroxide', '과산화우레아'],
      '니트로셀룰로오스': ['nitrocellulose'],
      '히드록실아민': ['하이드록실아민', 'hydroxylamine'],
      '히드록실아민염류': ['hydroxylamine salt'],
      '페닐히드라진': ['phenylhydrazine'],
      '아조디카본아미드': ['azodicarbonamide', '아조디카본아마이드'],
      '브롬화메틸': ['methyl bromide'],
      '산화에틸렌': ['에틸렌옥사이드', 'ethylene oxide'],
      '산화프로필렌': ['프로필렌옥사이드', 'propylene oxide'],
      '이황화탄소': ['cs2', 'carbon disulfide'],
      '디에틸에테르': ['에틸에테르', 'diethyl ether'],
      '클로로벤젠': ['chlorobenzene'],
      '1-프로판올': ['n-프로판올', '프로판올', 'propanol'],
      'n-부탄올': ['부탄올', 'butanol'],
      '이소부탄올': ['isobutanol'],
      '벤질알코올': ['benzyl alcohol'],
      '프로필렌글리콜': ['propylene glycol'],
      '에틸렌글리콜': ['ethylene glycol'],
      '글리세린': ['글리세롤', 'glycerol'],
      '2-메톡시에탄올': ['메틸셀로솔브'],
      '2-에톡시에탄올': ['에틸셀로솔브'],
      '메틸아세테이트': ['아세트산메틸', '초산메틸'],
      '초산프로필': ['아세트산프로필', '프로필아세테이트'],
      '초산이소부틸': ['아세트산이소부틸', '이소부틸아세테이트'],
      '초산아밀': ['아세트산아밀', '아밀아세테이트'],
      '오르소자일렌': ['o-자일렌', 'o-xylene'],
      '메타자일렌': ['m-자일렌', 'm-xylene'],
      '파라자일렌': ['p-자일렌', 'p-xylene'],
      '메틸아크릴레이트': ['methyl acrylate'],
      '에틸아크릴레이트': ['ethyl acrylate'],
      '부틸아크릴레이트': ['butyl acrylate'],
      '메틸메타크릴레이트': ['mma', 'methyl methacrylate'],
      '비닐아세테이트': ['vinyl acetate'],
      '아크릴아미드': ['acrylamide'],
      '에틸아민': ['ethylamine'],
      '부틸아민': ['n-부틸아민', 'butylamine'],
      '디에틸아민': ['diethylamine'],
      '트리에탄올아민': ['triethanolamine'],
      '에틸렌디아민': ['ethylenediamine'],
      '프로피온산': ['propionic acid'],
      '수산화리튬': ['lithium hydroxide'],
      '수산화칼슘': ['calcium hydroxide', '소석회'],
      '암모니아수': ['ammonium hydroxide', '암모니아'],
      '과붕산나트륨': ['sodium perborate'],
      '적린': ['red phosphorus'],
      '황': ['유황', 'sulfur'],
      '마그네슘': ['magnesium'],
      '알루미늄분': ['알미늄분', 'aluminum powder'],
      '철분': ['iron powder'],
      '칼륨': ['포타슘', 'potassium'],
      '나트륨': ['소듐', 'sodium'],
      '리튬': ['lithium'],
      '칼슘': ['calcium'],
      '황린': ['white phosphorus', '백린'],
      '요오드': ['아이오딘', 'iodine'],
      '브롬': ['bromine'],
      '수은': ['mercury'],
      '글리옥살': ['glyoxal'],
      '아세토페논': ['acetophenone'],
      '시클로헥사논': ['사이클로헥사논', 'cyclohexanone'],
      '메틸시클로헥산': ['메틸사이클로헥산'],
      '시클로펜탄': ['cyclopentane'],
      'n-펜탄': ['펜탄', 'pentane'],
      'n-옥탄': ['옥탄', 'octane'],
      '이소옥탄': ['isooctane'],
      '이소프렌': ['isoprene'],
      '부타디엔': ['1,3-부타디엔', 'butadiene'],
      '1,2-디클로로에틸렌': ['1,2-다이클로로에틸렌'],
      '차아염소산리튬': ['lithium hypochlorite'],
      '질산크롬': ['chromium nitrate']
    };
    return map[ko] || [];
  }

  function buildChemIndex(chemSubstances, extraDoc) {
    var entries = [];
    var byKey = {};
    var byCas = {};
    function addKeys(keys, entry) {
      keys.forEach(function (k) {
        var n = norm(k);
        if (!n) return;
        if (!byKey[n]) byKey[n] = entry;
      });
    }
    (chemSubstances || []).forEach(function (s) {
      var e = {
        ko: s.ko, en: s.en, cas: s.cas, formula: s.formula || '', aliases: s.aliases || [],
        status: 'full', source: 'HSE-Hub 내장 화학물질 DB(chemData.json, 65종)',
        ghs: s.ghs || null, twa: s.twa || '', stel: s.stel || '', duties: s.duties || [], note: s.note || '',
        links: s.links || [], kreach: s.kreach || null,
        hwaryung: s.hwaryung || null, sanan: s.sanan || null, hwapyeong: s.hwapyeong || null,
        dangerous: s.dangerous || null, gas: s.gas || null, env: s.env || null
      };
      entries.push(e);
      if (e.cas) byCas[e.cas] = e;
      addKeys([e.ko, e.en, e.cas, e.formula].concat(e.formula ? e.formula.split('/') : []).concat(e.aliases), e);
      /* 한글 표기 변형(메틸클로라이드 ↔ 염화메틸 등) */
      extraAliases(e.ko).forEach(function (a) { addKeys([a], e); });
      /* 아세토니트릴 ↔ 아크릴로니트릴 혼동 방지: 정확 키만 */
      if (e.ko === '염화수소') addKeys(['염산', 'hydrochloric acid'], e);
    });
    var extra = (extraDoc && extraDoc.substances) || [];
    extra.forEach(function (s) {
      var acc = s.accident || { designated: false };
      var e = {
        ko: s.ko, en: s.en, cas: s.cas, formula: (s.pubchem && s.pubchem.formula) || '',
        aliases: extraAliases(s.ko), status: 'kreach',
        source: 'KReACH 실시간 조회 확장 DB(hazmatChemExtra.json, 2026-12-29 조회)',
        ke: s.ke || null, kreachKo: s.kreachKo || '', kreachEn: s.kreachEn || '',
        kreachUrl: s.url || '', registered: s.registered || null, queriedAt: s.queriedAt || '',
        twa: '', stel: '', duties: [], note: '', links: [],
        hwaryung: {
          toxic: s.toxic ? 'y' : 'n', regNo: s.regNo || null, limit: s.limit || null, limitPct: s.limitPct != null ? s.limitPct : null,
          restricted: s.restricted || [], regs: s.regs || [],
          accident: acc.designated ? { designated: true, no: acc.no || null, pct: acc.pct != null ? acc.pct : null, limitText: acc.limitText || '', lower: null, upper: null } : { designated: false }
        },
        sanan: null,
        hwapyeong: { status: null, register: s.registered || null, jungjeom: null },
        dangerous: null, gas: null, env: null
      };
      entries.push(e);
      if (e.cas) byCas[e.cas] = e;
      addKeys([e.ko, e.en, e.cas, e.kreachKo, e.kreachEn, e.formula].concat(e.aliases), e);
    });
    ((extraDoc && extraDoc.identityOnly) || []).forEach(function (s) {
      var e = {
        ko: s.ko, en: s.en, cas: s.cas, formula: s.formula || '', aliases: extraAliases(s.ko), status: 'identity',
        source: 'PubChem 식별정보(PubChem) — 규제 미확인', ke: null, twa: '', stel: '', duties: [], note: '', links: [],
        hwaryung: null, sanan: null, hwapyeong: null, dangerous: null, gas: null, env: null
      };
      entries.push(e);
      if (e.cas) byCas[e.cas] = e;
      addKeys([e.ko, e.en, e.cas, e.formula].concat(e.aliases), e);
    });
    return { entries: entries, byKey: byKey, byCas: byCas };
  }

  function lookupChem(name, index) {
    if (!index) return null;
    var raw = normStr(name).trim();
    if (!raw) return null;
    var casM = /\d{2,7}-\d{2}-\d/.exec(raw);
    if (casM && index.byCas[casM[0]]) return index.byCas[casM[0]];
    var cleaned = normStr(raw).replace(/\([^)]*\d+[^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ').trim();
    var tries = [raw, stripBrackets(raw), cleaned, normStr(raw).replace(/(용액|수용액|공업용|제품|시약|액|분말|가루)$/g, '').trim()];
    for (var t = 0; t < tries.length; t++) {
      var n = norm(tries[t]);
      if (n && index.byKey[n]) return index.byKey[n];
    }
    var core = norm(stripBrackets(raw));
    var best = null;
    Object.keys(index.byKey).forEach(function (key) {
      if (!aliasHit(core, key, false)) return;
      if (!best || key.length > best.len) best = { len: key.length, entry: index.byKey[key] };
    });
    return best ? best.entry : null;
  }

  function apiResultToEntry(res) {
    if (!res) return null;
    if (res.status === 'db' && res.compound) {
      var s = res.compound;
      return {
        ko: s.ko, en: s.en, cas: s.cas, formula: s.formula || '', status: 'full', source: 'HSE-Hub 내장 DB',
        twa: s.twa || '', stel: s.stel || '', duties: s.duties || [], note: s.note || '', links: s.links || [],
        hwaryung: s.hwaryung || null, sanan: s.sanan || null, hwapyeong: s.hwapyeong || null, ghs: s.ghs || null
      };
    }
    if (res.status === 'kreach' && res.kreach) {
      var k = res.kreach, pc = res.pubchem || {};
      var acc = k.accident || {};
      return {
        ko: (k.ko && k.ko !== '-') ? k.ko : res.input, en: pc.nameEn || k.en || '', cas: k.cas || pc.cas || '', formula: pc.formula || '',
        status: 'live-kreach', source: 'KReACH 실시간 조회(api/chem-search)', ke: k.ke || null,
        kreachKo: k.ko && k.ko !== '-' ? k.ko : '', kreachEn: k.en || '', kreachUrl: k.url || '', registered: k.registered || null,
        nameSimilar: k.nameExact === false,
        twa: '', stel: '', duties: [], note: '', links: res.links || [],
        hwaryung: {
          toxic: k.toxic ? 'y' : 'n', regNo: k.regNo || null, limit: k.limit || null, limitPct: k.limitPct != null ? k.limitPct : null,
          restricted: k.restricted || [], regs: k.regs || [],
          accident: acc.designated ? { designated: true, no: acc.no || null, pct: acc.pct != null ? acc.pct : null, limitText: acc.limitText || '', lower: null, upper: null } : { designated: false }
        },
        sanan: null, hwapyeong: { status: null, register: k.registered || null, jungjeom: null },
        dangerous: null, gas: null, env: null
      };
    }
    if (res.status === 'pubchem' && res.pubchem) {
      var p = res.pubchem;
      return {
        ko: res.input, en: p.nameEn || '', cas: p.cas || '', formula: p.formula || '', status: 'live-pubchem',
        source: 'PubChem 식별정보(PubChem) — 규제 미확인', twa: '', stel: '', duties: [], note: '', links: res.links || [],
        hwaryung: null, sanan: null, hwapyeong: null, dangerous: null
      };
    }
    return null;
  }

  function yn(v) { return v === 'y' ? 'y' : v === 'n' ? 'n' : '?'; }

  /* evaluateMultiLaw(name, opts { chemIndex, live }) → 화관법·화평법·산안법 요약 */
  function evaluateMultiLaw(name, opts) {
    opts = opts || {};
    var entry = opts.entry || lookupChem(name, opts.chemIndex);
    if (!entry && opts.live) entry = opts.live;
    var out = {
      query: name, matched: !!entry, entry: entry || null,
      status: entry ? entry.status : 'unknown',
      ko: entry ? entry.ko : name, cas: entry ? entry.cas : '', en: entry ? entry.en : '',
      source: entry ? entry.source : '', notes: [],
      hwaryung: null, hwapyeong: null, sanan: null
    };
    if (!entry) {
      out.status = 'unknown';
      out.hwaryung = { lines: [{ tone: 'unknown', label: '화관법', text: 'CAS/세부 규제 미확인 — 법령·MSDS 원문 확인 필요' }] };
      out.hwapyeong = { lines: [{ tone: 'unknown', label: '화평법', text: 'CAS/세부 규제 미확인 — 법령·MSDS 원문 확인 필요' }] };
      out.sanan = { lines: [{ tone: 'unknown', label: '산안법', text: 'CAS/세부 규제 미확인 — 법령·MSDS 원문 확인 필요' }] };
      return out;
    }
    if (entry.nameSimilar) out.notes.push('KReACH에 이름이 정확히 일치하는 항목이 없어 가장 유사한 항목을 표시합니다. CAS 번호로 다시 확인하세요.');
    if (entry.status === 'identity' || entry.status === 'live-pubchem') {
      var casNote = entry.cas ? ('CAS ' + entry.cas + ' 확인(PubChem) · ') : '';
      out.hwaryung = { lines: [{ tone: 'unknown', label: '화관법', text: casNote + '규제 여부 미확인 — 법령·MSDS 원문 확인 필요' }] };
      out.hwapyeong = { lines: [{ tone: 'unknown', label: '화평법', text: casNote + '규제 여부 미확인 — 법령·MSDS 원문 확인 필요' }] };
      out.sanan = { lines: [{ tone: 'unknown', label: '산안법', text: casNote + '규제 여부 미확인 — 법령·MSDS 원문 확인 필요' }] };
      return out;
    }
    var h = entry.hwaryung || {};
    var acc = h.accident || {};
    var hLines = [];
    if (h.toxic === 'y') {
      var tl = '인체등유해성물질(유독물질 등) 지정' + (h.regNo ? ' · 고유번호 ' + h.regNo : '') + (h.limit ? ' · 함량기준 ' + h.limit : '');
      hLines.push({ tone: 'yes', label: '유해화학물질', text: tl });
    } else if (h.toxic === 'n') {
      hLines.push({ tone: 'no', label: '유해화학물질', text: 'KReACH 고시정보상 인체등유해성물질 지정 없음(비대상)' });
    } else {
      hLines.push({ tone: 'unknown', label: '유해화학물질', text: '확인 필요' });
    }
    if (acc.designated) {
      var at = '사고대비물질' + (acc.no ? '(제' + acc.no + '호)' : '') + ' · ' + (acc.limitText || (acc.pct != null ? '함량기준 ' + acc.pct + '% 이상 함유 혼합물' : '지정'));
      if (acc.lower) at += ' · 하위/상위 규정수량 ' + acc.lower + '톤/' + acc.upper + '톤';
      else at += ' · 규정수량(톤)은 시행규칙 별표 3의2 확인 필요';
      hLines.push({ tone: 'yes', label: '사고대비물질', text: at });
    } else {
      hLines.push({ tone: 'no', label: '사고대비물질', text: 'KReACH 고시정보상 사고대비물질 지정 없음(비대상)' });
    }
    var restricted = h.restricted || [];
    if (restricted.length) {
      restricted.forEach(function (r) {
        hLines.push({ tone: 'yes', label: r.kind || '제한·금지·허가', text: (r.kind || '') + (r.no ? ' ' + r.no : '') + (r.limit ? ' · ' + r.limit : '') });
      });
    } else {
      hLines.push({ tone: 'no', label: '제한·금지·허가', text: 'KReACH 조회 기준 지정 없음' });
    }
    if (acc.designated) {
      hLines.push({ tone: 'info', label: '사고대비 계획서', text: acc.lower ? '하위 규정수량(' + acc.lower + '톤) 이상 취급 시 화학사고예방관리계획서 작성·제출 — 취급량 기준 확인 필요' : '화학사고예방관리계획서·장외영향평가서 대상 여부는 규정수량(시행규칙 별표 3의2)과 취급량으로 확인 필요' });
    }
    if (h.toxic === 'y' || acc.designated) {
      hLines.push({ tone: 'info', label: '영업·시설', text: '유해화학물질 영업허가 또는 영업신고 대상 · 취급시설 설치검사·정기검사 해당 여부 확인' });
    }
    out.hwaryung = { lines: hLines, toxic: yn(h.toxic), accident: acc.designated ? 'y' : 'n', restricted: restricted.length > 0 };

    /* 화평법 */
    var hp = entry.hwapyeong;
    var pLines = [];
    if (hp && (hp.status || hp.register)) {
      if (hp.status) pLines.push({ tone: 'info', label: '물질 구분', text: hp.status });
      if (hp.register) pLines.push({ tone: hp.register.indexOf('등록대상') > -1 ? 'info' : 'no', label: '등록', text: hp.register });
      pLines.push({ tone: hp.jungjeom === 'y' ? 'yes' : 'unknown', label: '중점관리물질', text: hp.jungjeom === 'y' ? '중점관리물질 지정' : (hp.jungjeom === 'n' ? '비대상' : '확인 필요(허가·제한 대상 여부 포함)') });
    } else {
      pLines.push({ tone: 'unknown', label: '화평법', text: '기존/신규화학물질 구분·등록·중점관리물질 여부 확인 필요' });
    }
    out.hwapyeong = { lines: pLines };

    /* 산안법 */
    var sn = entry.sanan;
    var sLines = [];
    if (sn) {
      sLines.push({ tone: sn.managed === 'y' ? 'yes' : sn.managed === 'n' ? 'no' : 'unknown', label: '관리대상', text: sn.managed === 'y' ? '관리대상유해물질' : sn.managed === 'n' ? '비대상(자체 DB)' : '확인 필요' });
      sLines.push({ tone: sn.special === 'y' ? 'yes' : sn.special === 'n' ? 'no' : 'unknown', label: '특별관리', text: sn.special === 'y' ? ('특별관리물질' + (sn.specialPct ? ' (' + sn.specialPct + ')' : '')) : sn.special === 'n' ? '비대상(자체 DB)' : '확인 필요' });
      if (sn.limit) sLines.push({ tone: 'info', label: '함량기준', text: sn.limit + (sn.limitBasis ? ' · ' + sn.limitBasis : '') });
      if (sn.measure || sn.exam) sLines.push({ tone: 'info', label: '측정·건강진단', text: '작업환경측정 ' + (sn.measure || '확인 필요') + ' · 특수건강진단 ' + (sn.exam || '확인 필요') });
      if (entry.twa || entry.stel) sLines.push({ tone: 'info', label: '허용기준', text: 'TWA ' + (entry.twa || '—') + (entry.stel ? ' / STEL ' + entry.stel : '') });
    } else {
      sLines.push({ tone: 'unknown', label: '관리대상·특별관리', text: '확인 필요 — 관리대상유해물질·특별관리물질·허용기준 설정 여부 확인' });
      sLines.push({ tone: 'unknown', label: '측정·건강진단', text: '확인 필요 — 작업환경측정·특수건강진단 주기 확인' });
    }
    sLines.push({ tone: 'unknown', label: 'PSM', text: '공정안전보고서(PSM) 대상 여부: 인화성·독성 물질 규정량 이상 취급 시 대상 — 물질별 규정량·취급량 확인 필요' });
    var duties = entry.duties || [];
    var msds = duties.some(function (d) { return /MSDS/.test(d); });
    sLines.push({ tone: msds ? 'info' : 'info', label: 'MSDS', text: 'MSDS 작성·비치·제공 대상 여부 확인(산업안전보건법 제110조·제114조)' + (msds ? ' — 내장 DB 관리의무에 포함' : '') });
    out.sanan = { lines: sLines };
    return out;
  }

  /* ---------------- 엑셀/CSV 표 → 행 ---------------- */
  var HEADER_SYNONYMS = [
    { field: 'name', labels: ['품목명', '품명', '물질명', '위험물명', '화학물질명', '제품명', '명칭', '품목', '물질', 'substance', 'name', 'item', 'material', 'chemical'] },
    { field: 'qty', labels: ['수량', '저장량', '취급량', '보관량', '보유량', '재고', '재고량', '양', '수량(kg)', '수량(l)', 'quantity', 'qty', 'amount', 'stock'] },
    { field: 'unit', labels: ['단위', '단위(kg/l)', 'unit', 'uom'] },
    { field: 'threshold', labels: ['지정수량', '지정수량(kg)', '지정수량(l)', '기준수량', 'threshold', 'base', 'limit'] },
    { field: 'thresholdUnit', labels: ['지정수량단위', '지정수량 단위', '기준단위', 'thresholdunit'] },
    { field: 'clsHint', labels: ['유별', '위험물유별', '류', '분류', 'class', '위험물구분', '유별(류)'] },
    { field: 'solubility', labels: ['성상·세부품명', '성상', '세부품명', '용해성', '수용성', '수용성여부', '비수용성', '성질', '세부구분', '성상/세부품명'] },
    { field: 'density', labels: ['밀도', '비중', '밀도(kg/l)', 'density', 'specificgravity'] },
    { field: 'facility', labels: ['제조소등', '시설', '시설구분', '제조소등구분', '저장시설', '취급소', '제조소등/시설', 'facility'] },
    { field: 'facilityId', labels: ['제조소등명', '제조소등 명칭', '제조소등명칭', '제조소등 식별', '제조소등식별', '시설명', '설치허가번호', '허가번호', 'facilityid', 'permit'] },
    { field: 'location', labels: ['보관장소', '저장장소', '보관위치', '위치', '장소', '구역', 'location', 'area', 'place'] },
    { field: 'note', labels: ['비고', '메모', '참고', '비고(메모)', 'note', 'remark', 'memo'] }
  ];
  function mapHeaders(headers) {
    return (headers || []).map(function (h) {
      var raw = normStr(h).trim();
      if (!raw) return { field: 'ignore', header: h || '', unitHint: '' };
      var n = norm(raw).replace(/[()\[\]{}]/g, '');
      var n2 = norm(raw);
      var nraw = normStr(raw).toLowerCase().replace(/\s+/g, '');
      var unitHint = '';
      if (/\(kg\)|킬로그램|\(킬로\)/.test(nraw)) unitHint = 'kg';
      else if (/\(l\)|\(리터\)|리터|\(lit(?:er|re)\)/.test(nraw)) unitHint = 'L';
      var best = { field: 'ignore', score: 0, unitHint: unitHint };
      HEADER_SYNONYMS.forEach(function (syn) {
        syn.labels.forEach(function (lb) {
          var ln = norm(lb).replace(/[()\[\]{}]/g, '');
          var ln2 = norm(lb);
          var sc = 0;
          if (n === ln || n2 === ln2) sc = 100;
          else if (n.indexOf(ln) > -1 && ln.length >= 2) sc = 50 + ln.length;
          else if (ln.indexOf(n) > -1 && n.length >= 2) sc = 30 + n.length;
          if (sc > best.score) best = { field: syn.field, score: sc, unitHint: unitHint };
        });
      });
      return { field: best.field, header: raw, unitHint: best.unitHint, score: best.score };
    });
  }
  function findHeaderRow(tableRows) {
    var best = { idx: -1, score: -1 };
    for (var i = 0; i < Math.min(tableRows.length, 8); i++) {
      var r = tableRows[i] || [];
      var m = mapHeaders(r);
      var sc = m.filter(function (x) { return x.field !== 'ignore'; }).length;
      if (m.some(function (x) { return x.field === 'name'; })) sc += 2;
      if (sc > best.score) best = { idx: i, score: sc };
    }
    return best.score >= 1 ? best : { idx: 0, score: 0 };
  }
  function rowsFromTable(tableRows, mapping, opts) {
    opts = opts || {};
    var headerIdx = opts.headerIndex != null ? opts.headerIndex : 0;
    var header = tableRows[headerIdx] || [];
    var fields = mapping || mapHeaders(header).map(function (m) { return m.field; });
    var qtyUnitHint = '';
    fields.forEach(function (f, i) { if (f === 'qty') qtyUnitHint = mapHeaders([header[i] || ''])[0].unitHint || ''; });
    var out = [];
    for (var r = headerIdx + 1; r < tableRows.length; r++) {
      var row = tableRows[r] || [];
      if (!row.some(function (c) { return String(c == null ? '' : c).trim() !== ''; })) continue;
      var obj = { qty: '', unit: '', threshold: '', thresholdUnit: '', classHint: '', solubility: '', density: '', facility: '', facilityId: '', location: '', note: '', name: '' };
      var hasName = false;
      fields.forEach(function (f, i) {
        if (!f || f === 'ignore') return;
        var v = row[i] == null ? '' : String(row[i]).trim();
        if (f === 'name' && v) hasName = true;
        if (f === 'unit') v = normalizeUnit(v);
        obj[f] = v;
      });
      if (!hasName && !obj.qty) continue;
      if (obj.unit === '' && qtyUnitHint) obj.unit = qtyUnitHint;
      if (obj.density !== '') { var d = parseNum(obj.density); obj.density = isFinite(d) ? d : ''; }
      if (obj.qty !== '') { var q = parseNum(obj.qty); obj.qty = isFinite(q) ? q : obj.qty; }
      if (obj.threshold !== '') { var th = parseNum(obj.threshold); obj.threshold = isFinite(th) ? th : obj.threshold; }
      if (obj.thresholdUnit) obj.thresholdUnit = normalizeUnit(obj.thresholdUnit);
      if (!obj.thresholdUnit) obj.thresholdUnit = '';
      out.push(obj);
    }
    return out;
  }

  /* ---------------- 업로드 행 수 제한(잘림) 계산 ---------------- */
  var MAX_ROWS = 300;
  function applyImportLimit(existingCount, incomingCount, maxRows) {
    maxRows = maxRows || MAX_ROWS;
    existingCount = Math.max(0, Number(existingCount) || 0);
    incomingCount = Math.max(0, Number(incomingCount) || 0);
    var room = Math.max(0, maxRows - existingCount);
    var kept = Math.min(incomingCount, room);
    return {
      maxRows: maxRows, existingRows: existingCount, incomingRows: incomingCount,
      keptRows: kept, droppedRows: incomingCount - kept, totalRows: existingCount + kept,
      truncated: incomingCount > kept
    };
  }

  var TEMPLATE_HEADERS = ['품목명', '유별', '성상·세부품명', '수량', '단위', '지정수량', '지정수량단위', '밀도(kg/L)', '제조소등', '보관장소', '비고'];
  var TEMPLATE_ROWS = [
    ['톨루엔', '제4류', '제1석유류(비수용성)', 200, 'L', '', '', '', '옥내저장소', 'A동 유기용제 보관소', ''],
    ['아세톤', '제4류', '제1석유류(수용성)', 150, 'L', '', '', '', '옥내저장소', 'A동 유기용제 보관소', ''],
    ['질산칼륨', '제1류', '질산염류', 100, 'kg', '', '', '', '옥내저장소', 'B동 산화제 보관소', ''],
    ['과산화수소 36%', '제6류', '과산화수소', 150, 'kg', '', '', '', '옥내저장소', 'B동 산화제 보관소', '농도 36중량% 이상'],
    ['경유', '제4류', '제2석유류(비수용성)', 1500, 'L', '', '', '', '옥외탱크저장소', 'T-102', '']
  ];

  /* ---------------- 결과 보고서 (엑셀 시트·CSV) ---------------- */
  function resultRowsForReport(res, multiLawMap) {
    multiLawMap = multiLawMap || {};
    return res.rows.map(function (r, i) {
      var ml = multiLawMap[i] || multiLawMap[r.index] || null;
      var facility = r.facilityName || r.facility || '제조소등 미지정';
      return {
        row: r, ml: ml, index: i + 1, facility: facility,
        mlHwaryung: ml ? summarizeLines(ml.hwaryung) : '미확인 — 법령·MSDS 원문 확인 필요',
        mlHwapyeong: ml ? summarizeLines(ml.hwapyeong) : '미확인 — 법령·MSDS 원문 확인 필요',
        mlSanan: ml ? summarizeLines(ml.sanan) : '미확인 — 법령·MSDS 원문 확인 필요',
        mlCas: ml && ml.cas ? ml.cas : '',
        mlSource: ml ? (ml.status === 'unknown' ? '미확인' : (ml.source || ml.status)) : '미확인'
      };
    });
  }
  function summarizeLines(group) {
    if (!group || !group.lines) return '';
    return group.lines.filter(function (l) { return l.tone !== 'no' || /비대상/.test(l.text); })
      .map(function (l) { return '[' + l.label + '] ' + l.text; }).join(' / ');
  }
  function isIssueRow(r) {
    if (!r) return false;
    if (r.status === 'nonhazard') return false;
    if (r.status === 'ok') return !!r.unresolved;
    return true;
  }
  function statusLabel(r) {
    switch (r.status) {
      case 'ok':
        if (r.unresolved) return '참고 계산(분류 미확인 — 확인 필요, HOLD)';
        if (r.zeroConfirmed) return '확인된 0 (R 0) · ' + (r.cls == null ? '분류 미확인' : (r.thresholdAuto ? '자동 분류' : '지정수량 입력/수정'));
        return r.cls == null ? 'R 계산(분류 미확인)' : (r.thresholdAuto ? '자동 분류' : '지정수량 입력/수정');
      case 'no_qty': return '수량 없음';
      case 'invalid_qty': return '수량 오류(음수) — 확인 필요, HOLD';
      case 'unclassified': return '미분류 — 품목·지정수량 확인 필요';
      case 'no_threshold': return '지정수량 확인 필요';
      case 'unit_mismatch': return '단위 불일치 — 밀도 입력 필요';
      case 'invalid_unit': return '단위 오류';
      case 'invalid_threshold': return '지정수량 오류';
      case 'nonhazard': return '비위험물/별도 법령';
      default: return r.status;
    }
  }
  function roundDisplay(n, d) { if (n == null || !isFinite(n)) return ''; var p = Math.pow(10, d == null ? 2 : d); return Math.round(n * p) / p; }

  function buildReportSheets(res, multiLawMap, meta) {
    meta = meta || {};
    if (meta.truncated) {
      throw new Error('잘린 업로드 데이터(미반영 ' + (meta.droppedRows != null ? meta.droppedRows : '일부') + '행)로는 최종 법적 보고서를 만들 수 없습니다. 파일을 나눠 전체를 반영한 뒤 다시 내보내세요.');
    }
    var now = meta.generatedAt || new Date().toISOString();
    var inc = !!res.incomplete;
    var refN = res.referenceCount || 0;
    var holdTxt = inc ? ('불완전(HOLD) — 확인 필요 ' + res.issueCount + '건' + (refN ? ' (분류 미확인 참고 계산 ' + refN + '건은 확정 합계 제외)' : '') + ' · 아래 합계·구간·법적 판정은 확정이 아님') : '완전';
    var rr = resultRowsForReport(res, multiLawMap);
    /* 1) 요약 */
    var s1 = [['HSE-Hub 위험물 지정수량·혼재·다법규 판정 요약'], ['생성시각', now], ['기준 법령', CAT.META.legalBasis], []];
    s1.push(['판정 완결성', holdTxt]);
    s1.push(['전체 R값 합계(배)', roundDisplay(res.totalR, 3), inc ? '(확인된 품목 부분합 — 미확인 행 있음)' : '']);
    if (refN) s1.push(['참고 계산 R(분류 미확인 — 확정 합계 제외)', roundDisplay(res.referenceR || 0, 3), refN + '건']);
    s1.push(['구간 판정', inc ? ('판정 보류(HOLD) — 확인 필요 ' + res.issueCount + '건 (확인된 품목 부분합 ' + roundDisplay(res.totalR, 3) + '배)') : (res.band.label + ' — ' + res.band.desc)]);
    s1.push(['유효 행 / 문제 행 / 비위험물', res.validCount + ' / ' + res.issueCount + ' / ' + res.nonHazardCount]);
    s1.push(['혼재 금지·저장금지 건', res.mixing.prohibitCount, '조건부/확인 건', res.mixing.conditionalCount]);
    s1.push([]);
    s1.push(['[유별 집계]'], ['유별', '성질', '품목 수', 'R 소계(배)', '비중(%)']);
    CAT.CLASSES.forEach(function (c) {
      var t = res.classTotals[String(c.no)];
      s1.push([c.name, c.property, t.count, roundDisplay(t.r, 3), roundDisplay(t.share, 1)]);
    });
    s1.push(['미분류(지정수량 직접입력 — 참고값, 확정 합계 제외)', '', res.unclassifiedCount, roundDisplay(res.unclassifiedR, 3), refN ? ('참고 ' + roundDisplay(res.referenceR, 3) + '배') : 0]);
    s1.push([]);
    s1.push(['[제조소등별 집계]'], ['제조소등', '품목 수', 'R 소계(배)', '비중(%)', '구간 판정', '혼재 금지 건', '예방규정', '자체소방대']);
    res.groupList.forEach(function (g) {
      var lg = res.legal[g.key] || {};
      var gf = res.mixing.byGroup[g.key] || [];
      var bandTxt = g.incomplete ? ('HOLD(확인 필요 ' + g.issues + '건)') : g.band.label;
      s1.push([g.label, g.rows.length, roundDisplay(g.totalR, 3), roundDisplay(g.share, 1), bandTxt,
        gf.filter(function (f) { return f.level === 'prohibit'; }).length,
        lg.prevention ? (lg.prevention.applicable === true ? '대상' : lg.prevention.applicable === false ? '비대상' : '확인/보류(HOLD)') : '',
        lg.fireBrigade ? (lg.fireBrigade.applicable === true ? '설치 대상' : lg.fireBrigade.applicable === false ? '비대상' : '보류(HOLD)') : '']);
    });
    s1.push([]);
    s1.push(['※ 본 결과는 참고자료입니다 — 확정 판정이 아닙니다. 대표 품목·별칭 사전 기반 자동 분류이므로 실제 제품은 MSDS와 위험물안전관리법 시행령 별표 1·시행규칙 별표 18·19 원문, 화관법·화평법·산안법 원문, 관할 소방서·KReACH으로 확인하세요.']);
    s1.push(['※ 법적 기준(설치허가·정기검사·자체소방대 등)은 현재 재고가 아니라 허가받은 저장능력·시설 조건 기준이며 관할 소방서 확인이 필요합니다.']);

    /* 2) 품목별 */
    var s2 = [['연번', '제조소등', '보관장소', '입력 품목명', '분류 품명', '유별', '세부 품명·성상', '수용성', '수량', '단위', '지정수량', '지정수량단위', '환산 수량', '환산 단위', 'R값(배)', '상태', '비고', '확인사항',
      'CAS', '화관법', '화평법', '산안법', '규제 출처']];
    rr.forEach(function (x) {
      var r = x.row;
      s2.push([
        x.index, x.facility, r.location, r.name, r.displayName || r.name, r.clsName || '', r.subclass || (r.nonHazard ? '' : r.clsName), r.water || '',
        r.qty, r.unitIn || '', r.threshold != null ? r.threshold : '', r.thresholdUnit || '',
        r.converted ? roundDisplay(r.converted.value, 3) : (r.qtyBase != null ? roundDisplay(r.qtyBase, 3) : ''),
        r.converted ? r.converted.unit : (r.qtyBaseUnit || ''),
        r.ratio != null ? roundDisplay(r.ratio, 4) : '', statusLabel(r), r.note, r.messages.join(' | '),
        x.mlCas, x.mlHwaryung, x.mlHwapyeong, x.mlSanan, x.mlSource
      ]);
    });

    /* 3) 유별 집계 */
    var s3 = [['유별', '성질', '품목 수', 'R 소계(배)', '비중(%)']];
    CAT.CLASSES.forEach(function (c) {
      var t = res.classTotals[String(c.no)];
      s3.push([c.name, c.property, t.count, roundDisplay(t.r, 3), roundDisplay(t.share, 1)]);
    });
    s3.push(['미분류(참고값, 확정 합계 제외)', '', res.unclassifiedCount, roundDisplay(res.unclassifiedR, 3), refN ? ('참고 ' + roundDisplay(res.referenceR, 3) + '배') : 0]);

    /* 4) 제조소등별 집계 */
    var s4 = [['제조소등', '품목 수', 'R 소계(배)', '비중(%)', '구간 판정', '제1류 R', '제2류 R', '제3류 R', '제4류 R', '제5류 R', '제6류 R', '혼재 금지 건', '조건부/확인 건', '예방규정', '정기점검', '정기검사', '자체소방대', '안전관리자']];
    res.groupList.forEach(function (g) {
      var lg = res.legal[g.key] || {};
      var gf = res.mixing.byGroup[g.key] || [];
      s4.push([g.label, g.rows.length, roundDisplay(g.totalR, 3), roundDisplay(g.share, 1), g.incomplete ? ('HOLD(확인 필요 ' + g.issues + '건)') : g.band.label,
        roundDisplay(g.classR['1'], 3), roundDisplay(g.classR['2'], 3), roundDisplay(g.classR['3'], 3), roundDisplay(g.classR['4'], 3), roundDisplay(g.classR['5'], 3), roundDisplay(g.classR['6'], 3),
        gf.filter(function (f) { return f.level === 'prohibit'; }).length,
        gf.filter(function (f) { return f.level === 'conditional' || f.level === 'check'; }).length,
        lg.prevention ? (lg.prevention.text || '') : '', lg.regularInspect ? lg.regularInspect.text : '', lg.regularTest ? lg.regularTest.text : '',
        lg.fireBrigade ? lg.fireBrigade.text : '', lg.manager ? lg.manager.text : '']);
    });

    /* 5) 혼재 점검 */
    var s5 = [['제조소등', '유별 조합', '규정', '결과', '사유', '근거 조항', '관련 품목 A', '관련 품목 B']];
    var levelText = { prohibit: '금지', conditional: '조건부 허용', check: '조건부 해당 확인 필요', exempt: '표 적용 제외', ok: '혼재 가능' };
    res.mixing.findings.forEach(function (f) {
      s5.push([f.groupLabel, f.label, f.rule === 'mix19' ? '시행규칙 별표 19 부표 2(운반)' : '시행규칙 별표 18 Ⅲ.2·3(저장)',
        levelText[f.level] || f.level, f.reason, f.basis, (f.itemsA || []).join(', '), (f.itemsB || []).join(', ')]);
    });
    if (!res.mixing.findings.length) s5.push(['—', '—', '—', '—', '혼재 조합 없음(또는 입력 없음)', '', '', '']);

    /* 6) 다법규 확인 */
    var s6 = [['연번', '물질명', '매칭 물질', 'CAS', '조회 상태', '화관법', '화평법', '산안법', '출처']];
    rr.forEach(function (x) {
      s6.push([x.index, x.row.name, x.ml ? x.ml.ko : '', x.mlCas, x.ml ? x.ml.status : 'unknown', x.mlHwaryung, x.mlHwapyeong, x.mlSanan, x.mlSource]);
    });

    return [
      { name: '요약', rows: s1, header: false, colWidths: [26, 18, 14, 14, 16, 12, 14, 16] },
      { name: '품목별', rows: s2, header: true, colWidths: [6, 12, 18, 18, 16, 8, 20, 10, 10, 8, 10, 12, 12, 10, 10, 18, 16, 36, 14, 40, 30, 40, 28] },
      { name: '유별 집계', rows: s3, header: true, colWidths: [12, 26, 10, 12, 10] },
      { name: '제조소등별 집계', rows: s4, header: true, colWidths: [14, 8, 10, 8, 26, 10, 10, 10, 10, 10, 10, 12, 14, 36, 36, 30, 40, 30] },
      { name: '혼재 점검', rows: s5, header: true, colWidths: [14, 16, 22, 16, 60, 40, 24, 24] },
      { name: '다법규 확인', rows: s6, header: true, colWidths: [6, 18, 18, 14, 14, 55, 45, 55, 32] }
    ];
  }

  function buildCsvReport(res, multiLawMap, meta) {
    var sheets = buildReportSheets(res, multiLawMap, meta);
    var parts = [];
    sheets.forEach(function (sh) {
      parts.push('[' + sh.name + ']');
      sh.rows.forEach(function (r) { parts.push(r.map(csvCell).join(',')); });
      parts.push('');
    });
    return parts.join('\r\n');
  }
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  return {
    norm: norm, stripBrackets: stripBrackets, parseNum: parseNum, extractPct: extractPct,
    UNITS: UNITS, normalizeUnit: normalizeUnit, unitInfo: unitInfo, unitKind: unitKind, toBase: toBase,
    classifyItem: classifyItem, parseClassHint: parseClassHint, parseWaterHint: parseWaterHint,
    normalizeFacility: normalizeFacility,
    evaluateRow: evaluateRow, evaluateAll: evaluateAll, bandOf: bandOf, isIssueRow: isIssueRow,
    checkMixing: checkMixing, facilityLegal: facilityLegal,
    buildChemIndex: buildChemIndex, lookupChem: lookupChem, apiResultToEntry: apiResultToEntry,
    evaluateMultiLaw: evaluateMultiLaw,
    HEADER_SYNONYMS: HEADER_SYNONYMS, mapHeaders: mapHeaders, findHeaderRow: findHeaderRow, rowsFromTable: rowsFromTable,
    MAX_ROWS: MAX_ROWS, applyImportLimit: applyImportLimit,
    TEMPLATE_HEADERS: TEMPLATE_HEADERS, TEMPLATE_ROWS: TEMPLATE_ROWS,
    resultRowsForReport: resultRowsForReport, statusLabel: statusLabel, buildReportSheets: buildReportSheets, buildCsvReport: buildCsvReport
  };
});
