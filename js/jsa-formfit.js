'use strict';
/* ============================================================================
   js/jsa-formfit.js — 「내 JSA 양식으로 출력」
   (2026-12-16 요구: 사용자가 자기 JSA 양식을 올리면 그 양식 구조에 맞춰 결과를 채워 준다)

   무엇을 하나
     · XLSX  : ExcelJS 로 원본 통합문서를 그대로 읽어, 라벨 칸·분석표 칸을 찾아 값을 넣고
               같은 통합문서를 다시 내보낸다(셀 서식·병합·열너비가 남는다).
     · XLS   : SheetJS 로 값만 읽어(XLS 는 서식 보존 불가) 읽어 낸 표 구조로 새 양식을 만든다.
     · DOCX·HWPX·PDF·TXT·CSV : 브라우저에서 글자만 추출해(doc-extract) 표 머리행·라벨을 찾아
               같은 항목 구성의 양식으로 출력한다.
     · 사진(JPG·PNG) : 양식 "사진"은 표 구조를 읽지 못한다 → 표준 양식 안내(정직한 한계).

   원칙
     · 값은 언제나 화면에 있는 지금 JSA(state.doc)에서 가져온다 — 미리보기에서 고친 내용,
       검토 체크, 저장본과 같은 값을 쓴다(별도 사본을 만들지 않는다).
     · 원본 파일은 서버로 보내지 않는다. 읽기·쓰기 모두 브라우저 안에서 끝난다.
     · 알아보지 못한 양식은 억지로 채우지 않고, 무엇을 못 읽었는지 알려 준다.
   ========================================================================= */
(function () {
  var ff = {
    file: null, name: '', kind: '',   /* xlsx | xls | text | image */
    wb: null, ws: null, map: null,    /* xlsx 전용 */
    schema: null,                     /* 그 밖의 형식 — 라벨/열 구성 */
    busy: false,
    gen: 0,                           /* import 세대 — 취소·새 문서·계정 전환 시 올려 지연 결과를 폐기 */
    pv: null
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function trim(s) { return String(s == null ? '' : s).replace(/^\s+|\s+$/g, ''); }
  function nl2br(s) { return esc(s).replace(/\n/g, '<br>'); }
  function extOf(name) {
    var m = String(name || '').match(/\.([a-z0-9]+)$/i);
    return m ? m[1].toLowerCase() : '';
  }
  function toast(msg, kind) {
    if (window.JSA && JSA.toast) JSA.toast(msg, kind);
  }

  /* ---------------------------------------------------------------- 라벨 사전
     회사마다 부르는 말이 달라서, 한 항목에 여러 이름을 둔다(짧은 라벨 칸만 본다). */
  var LABELS = [
    { field: 'taskName', re: /(작\s*업\s*명|작업\s*명칭|job\s*(name|title)?|제\s*목|작업\s*내\s*용\s*명)/i },
    { field: 'process', re: /(공\s*정\s*명?|process)/i },
    { field: 'date', re: /(작성\s*일|작업\s*일\s*자?|일\s*자|date|시\s*행\s*일)/i },
    { field: 'docNo', re: /(문서\s*번\s*호|doc\.?\s*no|document\s*no)/i },
    { field: 'rev', re: /(rev\.?|개\s*정\s*(번호|no)?|revision)/i },
    { field: 'site', re: /(사\s*업\s*장|공\s*장|현\s*장\s*명?)/i },
    { field: 'dept', re: /(부\s*서|담당\s*부서|소\s*속)/i },
    { field: 'owner', re: /(작성\s*자|작업\s*책임자|책\s*임\s*자|승인\s*자|검토\s*자)/i },
    { field: 'crew', re: /(참여\s*인원|인\s*원|작업\s*인원)/i },
    { field: 'equipment', re: /(설\s*비|기계\s*장치|장\s*비|equipment)/i },
    { field: 'ppe', re: /(보\s*호\s*구|안전\s*장비|ppe|개인\s*보호\s*구)/i },
    { field: 'tools', re: /(공\s*구|도\s*구|공기구|tool)/i },
    { field: 'flow', re: /(작업\s*(flow|순서|절차)|공정\s*흐름|작업\s*과정)/i },
    { field: 'notes', re: /(특이\s*사항|비\s*고|note)/i }
  ];
  /* 양식의 열 이름 → 문서 필드. 회사 위험성평가 양식의 점수 열(빈도·강도·위험도·등급·
     잔여위험·판정·4M·위험성 수준)까지 알아본다(2026-12-17 · 2026-12-28 보강).
     앞의 규칙이 먼저 잡는다 — '위험성 수준'은 grade, '위험성' 단독은 grade(등급),
     '점검항목'은 hazard, '보완대책·조치사항'은 measure, '적정'/'보완' 두 열은 판정 2열로 따로 본다. */
  var TABLE_COLS = [
    { key: 'phase', re: /(구\s*분|단\s*계|공\s*정|phase)/i },
    { key: 'task', re: /(작업\s*내용|작업내용|세부\s*작업|작업\s*명|공정\s*내용|task)/i },
    { key: 'freq', re: /(빈\s*도|가\s*능\s*성|frequency|likelihood)/i },
    { key: 'sev', re: /(강\s*도|중\s*대\s*성|severity|consequence)/i },
    { key: 'score', re: /(위험\s*도|위험성\s*지수|risk\s*(score|level)|점\s*수)/i },
    { key: 'residual', re: /(잔여\s*위험|재\s*평\s*가|개선\s*후)/i },
    { key: 'm4', re: /(4M|인적|기계적|작업\s*환경|관리적)/i },
    { key: 'measure', re: /(안전\s*대책|개선\s*대책|감소\s*대책|안전\s*조치|조치\s*사항|대\s*책|measure|control)/i },
    { key: 'checkOk', re: /^(적\s*정|양\s*호|○|O|적합)$/i },
    { key: 'checkNg', re: /^(보\s*완|개\s*선|불\s*량|×|X|미\s*흡|조치\s*필요)$/i },
    { key: 'check', re: /(체크|판정|적합|적\s*정|보\s*완|조치\s*필요)/ },
    { key: 'hazard', re: /(위험\s*요소|유해\s*위험\s*요인|위험\s*요인|점검\s*항목|확인\s*항목|질문|hazard)/i },
    { key: 'grade', re: /(등\s*급|수\s*준|평가\s*결과|^위험\s*성$|위험\s*성\s*(수준|등급))/ }
  ];
  /* 점수 열 — 값이 없는 양식이면 비워 둔다(지어내지 않는다) */
  var EVAL_COLS = ['freq', 'sev', 'score', 'grade', 'residual', 'check', 'm4'];
  /* [2026-12-30 릴리 R7 보완 #8207336939] 평가 기법(evalMethod)별로 출력하는 점수 열.
     선택 기법에 속하지 않는 옛 점수·등급·판정은 문서에 남겨 두고 출력(미리보기·Excel·인쇄)에는 싣지 않는다.
     (기준 열 구성은 js/jsa-eval.js COLSETS 와 같다) */
  var EVAL_COLS_BY_METHOD = {
    jsa: [],
    checklist: ['check'],
    level3: ['grade'],
    freq_sev: ['freq', 'sev', 'score', 'grade', 'residual'],
    fourm: ['m4', 'score', 'grade'],
    custom: ['freq', 'sev', 'score', 'grade', 'residual']
  };
  function evalColsFor(doc) {
    var J = window.JSA;
    if (J && typeof J.methodKindOf === 'function') {
      /* 실제 앱 경로 — 문서 evalMethod 스냅샷(없으면 지금 고른 기법, 기본 JSA) 기준 */
      var mk = 'jsa';
      try { mk = J.methodKindOf(doc) || 'jsa'; } catch (e) { mk = 'jsa'; }
      var list = EVAL_COLS_BY_METHOD[mk];
      return list ? list.slice() : [];
    }
    /* methodKindOf 없는 격리 실행(하네스) — 문서 스냅샷이 있으면 그것 기준, 없으면 기존처럼 인식된 점수 칸 전체 */
    var evM = (doc && doc.evalMethod && doc.evalMethod.kind) || (doc && doc.analysisMeta && doc.analysisMeta.evalMethod && doc.analysisMeta.evalMethod.kind) || '';
    if (evM) {
      var l2 = EVAL_COLS_BY_METHOD[evM];
      return l2 ? l2.slice() : [];
    }
    return EVAL_COLS.slice();
  }
  function headerKeys(headers) {
    return (headers || []).map(function (h) {
      var t = trim(h);
      if (!t) return '';
      for (var i = 0; i < TABLE_COLS.length; i++) if (TABLE_COLS[i].re.test(t)) return TABLE_COLS[i].key;
      return '';
    });
  }

  function labelField(text) {
    var t = trim(text).replace(/\s+/g, ' ');
    if (!t || t.length > 24) return '';
    for (var i = 0; i < LABELS.length; i++) if (LABELS[i].re.test(t)) return LABELS[i].field;
    return '';
  }

  /* ------------------------------------------------------------------ 공통 값 */
  function docValue(doc, field) {
    var m = (doc && doc.meta) || {};
    var v = (window.JSA && JSA.itemValues) ? JSA.itemValues(doc) : {};
    switch (field) {
      case 'taskName': return trim(m.taskName);
      case 'process': return trim(m.process);
      case 'date': return trim(m.date);
      case 'docNo': return trim(m.docNo);
      case 'rev': return trim(m.rev == null ? '0' : m.rev);
      case 'site': return trim(m.site);
      case 'dept': return trim(m.dept);
      case 'owner': return trim(m.owner);
      case 'crew': return trim(m.crew);
      case 'equipment': return trim(m.equipment);
      case 'ppe': return trim(m.ppe);
      case 'tools': return trim(m.tools);
      case 'flow': return trim(v.flow || '');
      case 'notes': return trim(m.notes);
      default: return '';
    }
  }
  function methodTitle(doc) {
    try { if (window.JSA && window.JSA.methodTitleOf) return window.JSA.methodTitleOf(doc); } catch (e) { /* ignore */ }
    return '위험성평가 (JSA)';
  }
  /* 분석표에 넣을 줄 — 【구분 / 작업내용 / 위험요소 / 안전대책】 순서 */
  function tableLines(doc) {
    var out = [];
    var phases = (doc && doc.phases) || [];
    /* [2026-12-30 릴리 R7 보완 #8207336939] 선택 기법(evalMethod) 기준을 이 함수 하나에서 정한다(표 값·메모 모두). */
    var mk = 'jsa';
    try { mk = (window.JSA && window.JSA.methodKindOf) ? window.JSA.methodKindOf(doc) : 'jsa'; } catch (e) { mk = 'jsa'; }
    var allowCols = evalColsFor(doc);
    phases.forEach(function (ph) {
      var rows = (ph.rows || []).filter(function (r) {
        if (!r) return false;
        if (trim(r.task)) return true;
        if (Array.isArray(r.hazards)) return r.hazards.some(function (h) { return h && (trim(h.hazard) || trim(h.measure)); });
        return trim(r.hazard) || trim(r.measure);
      });
      rows.forEach(function (r) {
        var pairs = (Array.isArray(r.hazards) && r.hazards.length) ? r.hazards : [{ hazard: r.hazard, measure: r.measure }];
        pairs.forEach(function (h) {
          if (!trim(h.hazard) && !trim(h.measure)) return;
          var line = { phase: ph.phase, task: trim(r.task), hazard: trim(h.hazard), measure: trim(h.measure) };
          /* 평가 기법을 골랐으면 그 기법의 점수 칸만 — 쌍에 없으면 행 값을 쓴다.
             [2026-12-30 릴리 R7 보완] 다른 기법의 옛 점수·등급·판정이 남아 있어도 출력 줄에는 싣지 않는다(원본 문서는 보존). */
          allowCols.forEach(function (k) {
            var v = trim(h[k]) || trim(r[k]);
            if (v) line[k] = v;
          });
          /* 평가값·재검토 라벨은 양식에 점수 열이 없어도 유지되도록 별도 문구로 둔다(리뷰 4).
             [2026-12-29 R7] 선택한 기법에 속하는 값만 적는다 — 기본 JSA 에는 점수 메모를 붙이지 않는다. */
          var noteBits = [];
          var fsv = [];
          if (mk === 'checklist') {
            if (trim(h.check)) noteBits.push('판정 ' + trim(h.check));
          } else if (mk === 'level3') {
            if (trim(h.grade)) noteBits.push('등급 ' + trim(h.grade));
          } else if (mk !== 'jsa') {
            if (trim(h.freq) && allowCols.indexOf('freq') >= 0) fsv.push('빈도 ' + trim(h.freq));
            if (trim(h.sev) && allowCols.indexOf('sev') >= 0) fsv.push('강도 ' + trim(h.sev));
            if (trim(h.score) && allowCols.indexOf('score') >= 0) fsv.push('위험도 ' + trim(h.score));
            if (trim(h.grade) && allowCols.indexOf('grade') >= 0) fsv.push('등급 ' + trim(h.grade));
            if (fsv.length) noteBits.push('[평가] ' + fsv.join(' · '));
            if (trim(h.residual) && allowCols.indexOf('residual') >= 0) noteBits.push('잔여위험 ' + trim(h.residual));
          }
          if (trim(h.reviewRequired)) noteBits.push('재검토: ' + (trim(h.reviewLabel) || '재검토 필요') + (trim(h.manualBasis) ? ' — 근거: ' + trim(h.manualBasis) : ''));
          if (trim(h.evalPending)) noteBits.push('계산 보류: ' + trim(h.evalPending));
          if (noteBits.length) line.evalNote = noteBits.join(' ');
          out.push(line);
        });
      });
    });
    return out;
  }

  /* =================================================================== XLSX */
  function cellKey(r, c) { return r + ':' + c; }

  function buildMergeMap(ws) {
    var map = {};       /* slave → master */
    var master = {};    /* master → {rows, cols} */
    var merges = (ws.model && ws.model.merges) || [];
    merges.forEach(function (m) {
      var mm = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(String(m));
      if (!mm) return;
      var c1 = colNum(mm[1]), r1 = Number(mm[2]), c2 = colNum(mm[3]), r2 = Number(mm[4]);
      master[cellKey(r1, c1)] = { rows: r2 - r1 + 1, cols: c2 - c1 + 1 };
      for (var r = r1; r <= r2; r++) {
        for (var c = c1; c <= c2; c++) {
          if (r === r1 && c === c1) continue;
          map[cellKey(r, c)] = cellKey(r1, c1);
        }
      }
    });
    return { slave: map, master: master };
  }
  function colNum(letters) {
    var n = 0;
    for (var i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
    return n;
  }
  function colName(n) {
    var s = '';
    while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  function cellText(cell) {
    if (!cell || cell.value == null) return '';
    var v = cell.value;
    if (typeof v === 'object') {
      if (v.richText) return v.richText.map(function (t) { return t.text; }).join('');
      if (v.text != null) return String(v.text);
      if (v.result != null) return String(v.result);
      if (v.formula) return '';
      if (v instanceof Date) return v.toISOString().slice(0, 10);
    }
    return String(v);
  }

  function detectXlsx(ws) {
    var maxRow = Math.max(1, ws.rowCount || ws.actualRowCount || 1);
    var maxCol = Math.max(1, ws.columnCount || 1);
    var merges = buildMergeMap(ws);
    var labels = [];
    var used = {};

    /* ① 라벨 → 값 칸: 같은 행에서 라벨 오른쪽의 빈 칸(또는 병합 시작 칸) */
    for (var r = 1; r <= maxRow; r++) {
      for (var c = 1; c <= maxCol; c++) {
        if (merges.slave[cellKey(r, c)]) continue;
        var text = cellText(ws.getCell(colName(c) + r));
        var field = labelField(text);
        if (!field) continue;
        /* 값 칸 찾기: 병합된 라벨이면 그 병합의 오른쪽 칸부터 */
        var spanCols = (merges.master[cellKey(r, c)] || {}).cols || 1;
        var vr = r, vc = c + spanCols, hop = 0;
        while (hop < 6 && vc <= maxCol) {
          var key = cellKey(vr, vc);
          var isLabel = labelField(cellText(ws.getCell(colName(vc) + vr)));
          if (!isLabel) break;
          vc++; hop++;
        }
        if (vc > maxCol) continue;
        var mkey = merges.slave[cellKey(vr, vc)] || cellKey(vr, vc);
        if (used[mkey]) continue;
        used[mkey] = true;
        var parts = mkey.split(':');
        labels.push({ field: field, label: trim(text), row: Number(parts[0]), col: Number(parts[1]) });
      }
    }

    /* ② 분석표 머리행 — 한 행 또는 두 행(그룹 머리글 + 하위 머리글)을 합쳐 열을 읽는다.
       예: 「위험성」(4~6열 병합) 아래 「빈도 | 강도 | 위험도」 → 빈도·강도·위험도 열로 인식 */
    function mergedTextAt(r, c) {
      var key = merges.slave[cellKey(r, c)] || cellKey(r, c);
      var p = key.split(':');
      var mr = Number(p[0]), mc = Number(p[1]);
      return { text: trim(cellText(ws.getCell(colName(mc) + mr))), row: mr, col: mc };
    }
    function readHeaderBlock(hr) {
      var cols = {}, labelsByKey = {}, colSet = {}, usedSub = false;
      for (var c = 1; c <= maxCol; c++) {
        var a = mergedTextAt(hr, c);
        var top = a.text;
        if (top.length > 30) continue;   /* 긴 문장은 머리글이 아니다 */
        var span = (merges.master[cellKey(a.row, a.col)] || {}).cols || 1;
        var topKey = top ? (headerKeys([top])[0] || '') : '';
        var bottom = '', botKey = '';
        /* 2행 머리글: 위 칸이 가로 병합(그룹)이거나 열 이름이 아닐 때 아래 행의 하위 머리글을 본다 */
        if ((span > 1 || !topKey) && hr + 1 <= maxRow) {
          var b = mergedTextAt(hr + 1, c);
          if (b.text && b.text.length <= 30 && !(b.row === a.row && b.col === a.col)) {
            bottom = b.text;
            botKey = headerKeys([bottom])[0] || '';
          }
        }
        var key = topKey, label = top;
        if (bottom && botKey && (span > 1 || !topKey || topKey === 'grade')) {
          /* 하위 머리글이 열 이름이면 그것을 우선한다(그룹 이름 「감소대책」+하위 「등급」→ 등급 열) */
          key = botKey || headerKeys([top + ' ' + bottom])[0] || '';
          label = (top + ' ' + bottom).trim();
          usedSub = true;
        }
        if (!key) continue;
        if (key === 'checkOk' || key === 'checkNg') {
          if (!cols[key]) { cols[key] = c; labelsByKey[key] = label; colSet[c] = 1; }
          if (!cols.check) { cols.check = c; labelsByKey.check = labelsByKey.check || label; colSet[c] = 1; }
          continue;
        }
        if (cols[key] != null) continue;   /* 같은 이름의 열은 첫 열만 */
        cols[key] = c; labelsByKey[key] = label; colSet[c] = 1;
      }
      return { cols: cols, labels: labelsByKey, colCount: Object.keys(colSet).length, usedSub: usedSub };
    }
    var best = null;
    for (var hr = 1; hr <= maxRow; hr++) {
      var hb = readHeaderBlock(hr);
      if (hb.colCount >= 3 && (!best || hb.colCount > best.count)) best = { headerRow: hr, cols: hb.cols, labels: hb.labels, count: hb.colCount, usedSub: hb.usedSub };
    }
    var table = null;
    /* 표로 보는 조건 — 위험요인·등급·판정 열 중 하나가 있고, 작업 내용·대책·구분 중 하나라도 있으면 분석표로 본다
       (회사 위험성평가 양식은 「위험요인 | 빈도 | 강도 | 위험도 | 감소대책」, 「확인 항목 | 체크 | 조치사항」,
        「작업내용 | 위험성 | 감소대책」처럼 열 구성이 다르다) */
    if (best && (best.cols.hazard || best.cols.grade || best.cols.check) && (best.cols.task || best.cols.measure || best.cols.phase)) {
      /* 데이터 행 범위: 머리행(2행 머리글이면 그 아래)부터 표가 끝나는 곳까지(테두리·값 기준) */
      var start = best.headerRow + (best.usedSub ? 2 : 1);
      var end = start;
      var endCol = best.cols.task || best.cols.hazard || best.cols.measure || best.cols.phase || 1;
      for (var dr = start; dr <= Math.min(maxRow, start + 200); dr++) {
        var any = false;
        Object.keys(best.cols).forEach(function (key) {
          if (trim(cellText(ws.getCell(colName(best.cols[key]) + dr)))) any = true;
        });
        /* 테두리가 있으면 빈 줄도 표의 일부로 본다 */
        var bordered = false;
        try {
          var c0 = ws.getCell(colName(endCol) + dr);
          bordered = !!(c0.border && c0.border.top && c0.border.top.style);
        } catch (e) { /* ignore */ }
        if (any || bordered) end = dr;
      }
      table = { headerRow: best.headerRow, cols: best.cols, labels: best.labels, start: start, end: Math.max(start, end), usedSub: !!best.usedSub };
    }
    var headers = [];
    if (best) {
      Object.keys(best.cols).sort(function (a, b) { return best.cols[a] - best.cols[b]; }).forEach(function (k) {
        var t = best.labels[k] || trim(cellText(ws.getCell(colName(best.cols[k]) + best.headerRow)));
        if (t && headers.indexOf(t) < 0) headers.push(t);
      });
    }
    return { labels: labels, table: table, headers: headers, maxRow: maxRow, maxCol: maxCol, merges: merges, sheet: ws.name };
  }

  function writeXlsx(ws, map, doc) {
    var merges = map.merges;
    function target(row, col) {
      var key = merges.slave[cellKey(row, col)] || cellKey(row, col);
      var p = key.split(':');
      return { row: Number(p[0]), col: Number(p[1]) };
    }
    function masterCell(row, col) {
      var t = target(row, col);
      return ws.getCell(colName(t.col) + t.row);
    }
    /* 수식 칸인가 — 수식은 지우지 않는다 */
    function isFormulaCell(cell) {
      var v = cell && cell.value;
      return !!(v && typeof v === 'object' && (v.formula || v.sharedFormula));
    }
    var filled = 0, cleared = 0;
    /* 라벨 값 */
    map.labels.forEach(function (l) {
      var v = docValue(doc, l.field);
      var t = target(l.row, l.col);
      var cell = ws.getCell(colName(t.col) + t.row);
      /* [2026-12-30 릴리 R7 보완 #8207336939] 현재 문서에 값이 없는 매핑 변수 칸은 템플릿의 옛 예시 값을 지운다
         — 라벨(정적 제목)과 수식 칸은 그대로 둔다. */
      if (!v) {
        if (!isFormulaCell(cell) && cell.value != null && cell.value !== '') { cell.value = null; cleared++; }
        return;
      }
      cell.value = v;
      filled++;
    });
    /* 분석표 */
    var lineCount = 0;
    if (map.table) {
      var tb = map.table;
      var lines = tableLines(doc);
      var start = tb.start;
      var end = tb.end;
      var rowsAvail = end - start + 1;
      /* 양식 행이 모자라면 마지막 데이터 행의 서식을 복사해 아래에 덧붙인다(로컬 end — 공유 map 은 바꾸지 않는다) */
      if (lines.length > rowsAvail) {
        var extra = lines.length - rowsAvail;
        var lastRowIdx = end;
        for (var e = 0; e < extra; e++) {
          var nr = lastRowIdx + e + 1;
          for (var c = 1; c <= map.maxCol; c++) {
            var src = ws.getCell(colName(c) + lastRowIdx);
            var dst = ws.getCell(colName(c) + nr);
            try {
              if (src.style) dst.style = JSON.parse(JSON.stringify(src.style));
              if (src.border) dst.border = JSON.parse(JSON.stringify(src.border));
              if (src.alignment) dst.alignment = JSON.parse(JSON.stringify(src.alignment));
              if (src.font) dst.font = JSON.parse(JSON.stringify(src.font));
            } catch (err) { /* 서식 복사 실패는 값 기입을 막지 않는다 */ }
            dst.value = null;
          }
        }
        end = lastRowIdx + extra;
      }
      /* [2026-12-29 릴리 R7 P0] 데이터 영역을 먼저 비운다 — 이전 문서·미리보기의 옛 행·옛 판정(○)·옛 점수가
         남지 않도록. 매핑된 열만, 데이터 행 범위에서만 지운다(머리글·정적 열·서식·수식은 유지). */
      var clearCols = [];
      Object.keys(tb.cols || {}).forEach(function (k) {
        var cc = tb.cols[k];
        if (cc && clearCols.indexOf(cc) < 0) clearCols.push(cc);
      });
      for (var rr = start; rr <= end; rr++) {
        for (var ci = 0; ci < clearCols.length; ci++) masterCell(rr, clearCols[ci]).value = null;
      }
      /* [2026-12-30 릴리 R7 보완 #8207336939] 선택 기법(evalMethod)에 속하는 점수 열만 — 표 쓰기·메모 분기 모두 이 목록 기준 */
      var allowCols = evalColsFor(doc);
      var hasScoreCols = allowCols.some(function (k) { return !!tb.cols[k]; });
      lines.forEach(function (ln, i) {
        var row = start + i;
        if (row > end) return;
        if (tb.cols.phase) masterCell(row, tb.cols.phase).value = ln.phase;
        if (tb.cols.task) masterCell(row, tb.cols.task).value = ln.task;
        var noteInHazard = false;
        if (tb.cols.hazard) {
          masterCell(row, tb.cols.hazard).value = ln.hazard + ((ln.evalNote && !hasScoreCols) ? ('\n' + ln.evalNote) : '');
          noteInHazard = !!(ln.evalNote && !hasScoreCols);
        }
        if (tb.cols.measure) {
          /* 위험요인 열이 없는 양식(작업내용 | 위험성 | 감소대책)은 대책 앞에 위험요인을 붙여 남긴다 */
          var mText = (!tb.cols.hazard && ln.hazard) ? (ln.hazard + (ln.measure ? (' → ' + ln.measure) : '')) : ln.measure;
          if (ln.evalNote && !hasScoreCols && !noteInHazard) mText += '\n' + ln.evalNote;
          masterCell(row, tb.cols.measure).value = mText;
          if (ln.evalNote && hasScoreCols && /재검토/.test(ln.evalNote)) {
            var curM = masterCell(row, tb.cols.measure).value;
            var rm = ln.evalNote.match(/재검토:[^\[]*/);
            masterCell(row, tb.cols.measure).value = String(curM || '') + (rm && rm[0] ? '\n' + rm[0].trim() : '');
          }
        }
        /* 점수 열(빈도·강도·위험도·등급·잔여위험·판정·4M) — 양식에 그 열이 있고 선택 기법에 속할 때만 쓴다.
           [2026-12-30 릴리 R7 보완] 기법 필터를 여기 쓰기 직전에도 적용한다(레거시 문서의 옛 점수·등급·판정 차단) */
        var colOk = tb.cols.checkOk, colNg = tb.cols.checkNg;
        var checkPair = !!(colOk || colNg);
        allowCols.forEach(function (k) {
          if (k === 'check' && checkPair) return;   /* 적정/보완 두 열 양식은 아래에서 해당 열에 ○ 표시 */
          if (!tb.cols[k]) return;
          var v = trim(ln[k]);
          if (!v) return;
          masterCell(row, tb.cols[k]).value = v;
        });
        /* 「적정 | 보완」처럼 판정이 두 열로 나뉜 양식 — clear 뒤 해당하는 열에만 ○ 를 찍는다(반대 열은 비움) */
        if (checkPair && allowCols.indexOf('check') >= 0) {
          var cv = trim(ln.check);
          if (cv) {
            var ngV = /보\s*완|불\s*량|미\s*흡|개\s*선|×|X|조치\s*필요/i.test(cv);
            var useCol = ngV ? (colNg || colOk) : (colOk || colNg);
            if (useCol) masterCell(row, useCol).value = '○';
          }
        }
        lineCount++;
      });
    }
    return { labels: filled, cleared: cleared, lines: lineCount };
  }

  /* --------------------------------------------------- XLSX → 화면 표(미리보기) */
  function sheetHtml(ws, maxRow, maxCol, merges, headerRow) {
    var covered = {};
    var h = ['<table class="ff-sheet">'];
    /* 열 너비 */
    h.push('<colgroup>');
    for (var c = 1; c <= maxCol; c++) {
      var w = 90;
      try { var col = ws.getColumn(c); if (col && col.width) w = Math.max(36, Math.round(col.width * 7.4)); } catch (e) { /* ignore */ }
      h.push('<col style="width:' + w + 'px">');
    }
    h.push('</colgroup><tbody>');
    for (var r = 1; r <= maxRow; r++) {
      h.push('<tr>');
      for (var cc = 1; cc <= maxCol; cc++) {
        if (covered[cellKey(r, cc)]) continue;
        var span = merges.master[cellKey(r, cc)] || { rows: 1, cols: 1 };
        for (var rr = r; rr < r + span.rows; rr++) {
          for (var c2 = cc; c2 < cc + span.cols; c2++) {
            if (rr === r && c2 === cc) continue;
            covered[cellKey(rr, c2)] = true;
          }
        }
        var txt = trim(cellText(ws.getCell(colName(cc) + r)));
        var isHead = headerRow && r === headerRow;
        h.push('<td' + (span.cols > 1 ? ' colspan="' + span.cols + '"' : '') +
          (span.rows > 1 ? ' rowspan="' + span.rows + '"' : '') +
          ' class="' + (isHead ? 'ff-head' : '') + '">' + nl2br(txt) + '</td>');
      }
      h.push('</tr>');
    }
    h.push('</tbody></table>');
    return h.join('');
  }

  /* ===================================================== XLS·문서(글자 기반) */
  function scanText(text) {
    var lines = String(text || '').replace(/\r/g, '').split('\n').map(function (s) { return s.replace(/\t/g, ' | '); });
    var labels = [];
    var table = null;
    /* 라벨: 「작업명 : xxx」 처럼 한 줄에 라벨과 값이 같이 있는 경우 */
    lines.forEach(function (ln) {
      var m = /^\s*([^:|]{1,20}?)\s*[:：]\s*(.+)$/.exec(ln);
      if (!m) return;
      var field = labelField(m[1]);
      if (!field) return;
      if (labels.some(function (l) { return l.field === field; })) return;
      labels.push({ field: field, label: trim(m[1]), value: trim(m[2]) });
    });
    /* 표 머리행: 구분/작업내용/위험요소/안전대책 중 3개 이상 */
    for (var i = 0; i < lines.length; i++) {
      var cells = lines[i].split('|').map(function (s) { return trim(s); }).filter(function (s) { return s.length; });
      if (cells.length < 3) continue;
      var cols = {};
      cells.forEach(function (cell, idx) {
        var hk = headerKeys([cell])[0];
        if (hk && cols[hk] == null) cols[hk] = idx;
      });
      if (Object.keys(cols).length >= 3 && cols.hazard != null && (cols.task != null || cols.measure != null)) {
        table = { headerRow: i, headers: cells, cols: cols };
        break;
      }
    }
    return { labels: labels, table: table, lines: lines };
  }

  function schemaHtml(schema, doc) {
    var cols = schema.table ? schema.table.headers.length : 4;
    var head = schema.table ? schema.table.headers : ['구분', '작업 내용', '위험 요소', '안전 대책'];
    var rows = tableLines(doc);
    var h = ['<table class="ff-sheet">'];
    h.push('<colgroup><col style="width:180px">');
    for (var c = 1; c < cols; c++) h.push('<col style="width:' + (cols <= 4 ? 180 : 110) + 'px">');
    h.push('</colgroup><tbody>');
    h.push('<tr><td colspan="' + cols + '" style="text-align:center;font-size:15px;font-weight:900;padding:6px">' + esc(methodTitle(doc)) + '</td></tr>');
    /* 라벨·값 두 줄씩 */
    var pairs = schema.labels.filter(function (l) { return docValue(doc, l.field); });
    for (var i = 0; i < pairs.length; i += 2) {
      var a = pairs[i], b = pairs[i + 1];
      h.push('<tr><td class="ff-head">' + esc(a.label) + '</td><td colspan="' + (cols > 3 ? 2 : 1) + '">' + nl2br(docValue(doc, a.field)) + '</td>' +
        (b ? '<td class="ff-head">' + esc(b.label) + '</td><td>' + nl2br(docValue(doc, b.field)) + '</td>'
           : '<td class="ff-head">문서번호</td><td>' + esc(docValue(doc, 'docNo')) + '</td>') + '</tr>');
    }
    h.push('<tr>' + head.map(function (t) { return '<td class="ff-head">' + esc(t) + '</td>'; }).join('') + '</tr>');
    /* 머리행의 열 이름을 문서 필드로 옮겨 그 칸에 맞는 값을 넣는다(점수 열 포함) */
    var keys = schema.table ? headerKeys(schema.table.headers) : ['phase', 'task', 'hazard', 'measure'];
    var prev = '';
    rows.forEach(function (ln) {
      var cells = keys.map(function (k) {
        if (!k) return '';
        if (k === 'phase') return ln.phase !== prev ? ln.phase : '';
        if (k === 'task') return ln.task;
        if (k === 'checkOk') return /적\s*정|양\s*호|○|O|적\s*합/i.test(ln.check || '') ? '○' : '';
        if (k === 'checkNg') return /보\s*완|개\s*선|불\s*량|×|X|미\s*흡|조치\s*필요/i.test(ln.check || '') ? '○' : '';
        var v = ln[k];
        return v == null ? '' : String(v);
      });
      prev = ln.phase;
      while (cells.length < cols) cells.push('');
      h.push('<tr>' + cells.slice(0, cols).map(function (t) { return '<td>' + nl2br(t) + '</td>'; }).join('') + '</tr>');
    });
    h.push('</tbody></table>');
    return h.join('');
  }

  /* ==================================================================== 출력 */
  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
  }

  async function ensureExcelJS() {
    if (window.JSA && JSA.ensureExcelJS) return JSA.ensureExcelJS();
    if (window.ExcelJS) return window.ExcelJS;
    throw new Error('Excel 라이브러리를 불러오지 못했습니다.');
  }

  async function loadXlsx(file) {
    await ensureExcelJS();
    var buf = await file.arrayBuffer();
    var wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    var ws = wb.worksheets[0];
    var bestCount = -1;
    wb.worksheets.forEach(function (s) {
      var n = (s.rowCount || 0) * (s.columnCount || 0);
      if (n > bestCount) { bestCount = n; ws = s; }
    });
    return { wb: wb, ws: ws };
  }

  /* [2026-12-29 릴리 R7 P0] 원본 통합문서는 한 번도 바꾸지 않는다 — 미리보기·Excel·인쇄마다
     원본 모델의 깊은 사본으로 새 Workbook 을 만들어 채운다(반복 미리보기→출력 누적 방지).
     ExcelJS worksheet model 은 merges 를 mergeCells 로 다시 읽으므로 이름을 맞춰 준다. */
  function cloneWorkbook(origWb) {
    if (!origWb) return null;
    var mm = JSON.parse(JSON.stringify(origWb.model));
    ['created', 'modified', 'lastPrinted'].forEach(function (k) { if (typeof mm[k] === 'string') mm[k] = new Date(mm[k]); });
    (mm.worksheets || []).forEach(function (w) {
      w.mergeCells = w.merges || [];
      (w.rows || []).forEach(function (row) {
        (row.cells || []).forEach(function (c) {
          if (c && c.type === 4 && typeof c.value === 'string') c.value = new Date(c.value);
        });
      });
    });
    var ExcelJS = window.ExcelJS;
    if (!ExcelJS) return null;
    var wb2 = new ExcelJS.Workbook();
    wb2.model = mm;
    return wb2;
  }
  function freshSheet() {
    var wb2 = cloneWorkbook(ff.wb);
    if (!wb2) return null;
    var ws2 = (ff.map && ff.map.sheet) ? wb2.getWorksheet(ff.map.sheet) : null;
    if (!ws2) ws2 = wb2.worksheets[0];
    return ws2 ? { wb: wb2, ws: ws2 } : null;
  }

  /* ------------------------------------------------------------- UI 렌더 */
  function setStatus(html, kind) {
    var el = $('formFitStatus');
    if (!el) return;
    el.classList.remove('hidden');
    el.className = 'mt-2 rounded-xl border p-2.5 text-[11.5px] ' + (
      kind === 'err' ? 'border-rose-300 bg-rose-50 text-rose-900'
        : kind === 'ok' ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
          : 'border-slate-200 bg-white text-slate-700');
    el.innerHTML = html;
  }
  function setMapSummary(html) {
    var el = $('formFitMap');
    if (!el) return;
    if (!html) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    el.classList.remove('hidden');
    el.innerHTML = html;
  }
  function showActions(on) {
    var el = $('formFitActions');
    if (!el) return;
    el.classList.toggle('hidden', !on);
  }

  function mapSummary() {
    var bits = [];
    if (ff.kind === 'xlsx' && ff.map) {
      bits.push('<b>읽은 양식</b> · ' + esc(ff.name) + ' · 시트 <b>' + esc(ff.map.sheet) + '</b>');
      bits.push('라벨 칸 <b>' + ff.map.labels.length + '개</b>' +
        (ff.map.labels.length ? ' (' + ff.map.labels.map(function (l) { return esc(l.label); }).slice(0, 8).join(', ') + (ff.map.labels.length > 8 ? ' …' : '') + ')' : ''));
      bits.push(ff.map.table
        ? '분석표 <b>인식</b> — 머리행 ' + ff.map.table.headerRow + '행, 값 칸 ' + (ff.map.table.end - ff.map.table.start + 1) + '줄' +
          ((ff.map.headers && ff.map.headers.length) ? ' · 열: ' + esc(ff.map.headers.join(' / ')) : '')
        : '<b>분석표를 찾지 못했습니다</b> — 라벨 칸만 채웁니다');
    } else if (ff.schema) {
      bits.push('<b>읽은 양식</b> · ' + esc(ff.name) + ' (글자 기반)');
      bits.push('라벨 <b>' + ff.schema.labels.length + '개</b> · 표 머리행 ' + (ff.schema.table ? '<b>인식</b> (' + esc(ff.schema.table.headers.join(' / ')) + ')' : '<b>없음</b>(기본 4열로 만듦)'));
    }
    return '<p class="text-[11px] leading-relaxed text-slate-600">' + bits.join('<br>') + '</p>' +
      '<p class="mt-1 text-[10.5px] leading-relaxed text-slate-500">값은 지금 화면의 JSA에서 가져옵니다. 미리보기에서 고치면 여기에도 바로 반영됩니다 — 「양식 미리보기」를 다시 눌러 주세요.</p>';
  }

  /* ------------------------------------------------------------- 동작 */
  /* 진행 중인 양식 import 를 무효화한다 — 새 문서·취소·계정 전환·새 업로드에서 호출.
     세대를 올려 지연된 파서 결과가 schema/preview/status 를 다시 표시하지 못하게 하고, 로컬 원본·구조·미리보기를 비운다. */
  /* 양식 매핑이 바뀌면(새 양식 업로드·양식 지우기) 검토 완료를 무효화한다 — 출력 양식이 검토 때와 달라지기 때문 */
  function reviewAfterFormChange() {
    try {
      if (!window.JSA || !JSA.markEdited || !window.JSA.state || !window.JSA.state.doc) return;
      var cb = $('chkReviewed');
      if (cb && cb.checked) JSA.markEdited();
    } catch (e) { /* ignore */ }
  }
  /* D02 — 유효한 양식 매핑인지(출력 양식이 실제로 바뀌는지) 판정·스냅샷.
     이전에 검토 완료된 양식을 새 파일로 교체하다 파서가 깨지면 매핑이 비워지는데,
     그대로 두면 출력이 「표준 양식」으로 바뀌었는데도 검토 체크가 유지된다.
     실패 시 이전의 유효 매핑을 되돌리고, 유효 매핑이 실제로 바뀌면 즉시 검토를 무효화한다. */
  function snapshotForm() {
    return { file: ff.file, name: ff.name, kind: ff.kind, wb: ff.wb, ws: ff.ws, map: ff.map, schema: ff.schema, _basisRow: ff._basisRow };
  }
  function restoreForm(s) {
    if (!s) return;
    ff.file = s.file; ff.name = s.name; ff.kind = s.kind; ff.wb = s.wb; ff.ws = s.ws;
    ff.map = s.map; ff.schema = s.schema; ff._basisRow = s._basisRow;
  }
  function mappingValid(s) {
    if (!s) return false;
    if (s.kind === 'xlsx' && s.map) return !!((s.map.labels && s.map.labels.length) || s.map.table);
    if (s.kind === 'text' && s.schema) return !!((s.schema.labels && s.schema.labels.length) || s.schema.table);
    return false;
  }
  function mappingSignature(s) {
    try {
      if (!s || !mappingValid(s)) return '';
      if (s.kind === 'xlsx') return JSON.stringify({ k: 'xlsx', sheet: s.map.sheet, labels: (s.map.labels || []).map(function (l) { return [l.label, l.field, l.row, l.col]; }), headers: (s.map.headers || []), hr: s.map.table ? s.map.table.headerRow : 0 });
      return JSON.stringify({ k: 'text', labels: (s.schema.labels || []).map(function (l) { return [l.label, l.field]; }), headers: (s.schema.table ? s.schema.table.headers : []) });
    } catch (e) { return ''; }
  }
  function invalidateImport(reason) {
    var hadForm = !!(ff.kind || ff.schema || ff.map || ff.wb);
    ff.gen++;
    ff.busy = false;
    ff.file = null; ff.name = ''; ff.kind = ''; ff.wb = null; ff.ws = null; ff.map = null; ff.schema = null; ff._basisRow = 0;
    try {
      setStatus('', 'idle');
      var st = $('formFitStatus'); if (st) st.classList.add('hidden');
      setMapSummary(''); showActions(false);
      var inp = $('formFitInput'); if (inp) inp.value = '';
      var inner = $('formFitModalInner'); if (inner) inner.innerHTML = '';
      var modal = $('formFitModal'); if (modal) modal.classList.add('hidden');
    } catch (e) { /* 초기 부팅 전 */ }
    if (hadForm && reason === 'user_reset') reviewAfterFormChange();
  }
  async function upload(file) {
    if (!file) return;
    /* D02 — committed state(ff) 와 staged parsing 을 분리한다.
       업로드 시작 시 이전 유효 매핑을 비우지 않으므로, 겹친 두 업로드가 모두 실패하거나
       취소돼도 마지막으로 커밋된 유효 양식이 그대로 남는다. 파서 결과는 최신 세대의
       유효 결과만 한 번에 원자적으로 커밋한다. */
    var committed = snapshotForm();
    var committedValid = mappingValid(committed);
    var committedSig = mappingSignature(committed);
    var myGen = ++ff.gen;
    ff.busy = true;
    var ext = extOf(file.name);
    setStatus('<b>' + esc(file.name) + '</b> 양식을 읽는 중…', 'busy');
    /* 진행 중에도 committed 양식이 있으면 그 미리보기·출력 동작을 그대로 유지한다. */
    if (committedValid) { setMapSummary(mapSummary()); showActions(true); }
    else { setMapSummary(''); showActions(false); }
    var stale = function () { return myGen !== ff.gen; };
    /* 새 파일을 읽지 못했을 때 — committed state 는 건드리지 않는다. 이전에 읽어 둔 유효 양식이
       있으면 그 매핑·미리보기·동작을 그대로 두고(검토 완료·출력 양식 유지) 실패 안내만 덧붙인다. */
    var failWithPrev = function (msgHtml, kind) {
      if (committedValid) {
        setStatus(msgHtml + '<br>기존에 읽어 둔 양식(<b>' + esc(committed.name || '') + '</b>)은 그대로 유지합니다.', kind || 'err');
        setMapSummary(mapSummary());
        showActions(true);
      } else {
        setStatus(msgHtml, kind || 'err');
        setMapSummary('');
        showActions(false);
      }
    };
    /* 최신 세대가 유효 매핑을 얻었을 때만 ff 에 원자적으로 커밋한다.
       출력 양식이 실제로 달라졌을 때만 검토를 무효화한다(같은 매핑 재업로드는 유지). */
    var commit = function (staged) {
      var nextSig = mappingSignature(staged);
      ff.file = staged.file; ff.name = staged.name; ff.kind = staged.kind;
      ff.wb = staged.wb; ff.ws = staged.ws; ff.map = staged.map; ff.schema = staged.schema;
      ff._basisRow = staged._basisRow;
      if (!committedValid || committedSig !== nextSig) reviewAfterFormChange();
    };
    try {
      if (ext === 'xlsx') {
        var got = await loadXlsx(file);
        if (stale()) return;
        var stagedX = { file: file, name: file.name, kind: 'xlsx', wb: got.wb, ws: got.ws, map: null, schema: null, _basisRow: 0 };
        stagedX.map = detectXlsx(got.ws);
        if (!stagedX.map.labels.length && !stagedX.map.table) {
          failWithPrev('<b>양식 구조를 알아보지 못했습니다.</b> 라벨(작업명·공정·보호구 …)이나 분석표 머리행(구분·작업내용·위험요소·안전대책)이 있는 시트인지 확인해 주세요. 그대로 두면 「표준 양식」으로 출력합니다.', 'err');
        } else {
          commit(stagedX);
          setStatus('<b>양식을 읽었습니다.</b> 아래 「양식 미리보기」로 채운 모습을 확인하고 Excel로 내려받으세요.', 'ok');
          setMapSummary(mapSummary());
          showActions(true);
          notifyReady(ff.map.headers, 'xlsx');
        }
      } else if (ext === 'xls' || ext === 'docx' || ext === 'doc' || ext === 'hwpx' || ext === 'hwp' || ext === 'pdf' || ext === 'txt' || ext === 'csv') {
        if (!window.HSEDocExtract) throw new Error('문서 읽기 모듈을 불러오지 못했습니다. 페이지를 새로고침해 주세요.');
        var res = await window.HSEDocExtract.extract(file);
        if (stale()) return;
        var text = (res && res.text) || '';
        if (trim(text).length < 20) throw new Error('문서에서 글자를 거의 읽지 못했습니다(스캔 PDF·사진 양식은 구조를 알 수 없습니다).');
        var stagedT = { file: file, name: file.name, kind: 'text', wb: null, ws: null, map: null, schema: null, _basisRow: 0 };
        stagedT.schema = scanText(text);
        if (!stagedT.schema.labels.length && !stagedT.schema.table) {
          failWithPrev('<b>양식의 항목·표를 알아보지 못했습니다.</b> 표 머리행(구분·작업내용·위험요소·안전대책)이나 「작업명 : …」 같은 라벨이 있는 문서인지 확인해 주세요.', 'err');
        } else {
          commit(stagedT);
          setStatus('<b>양식을 읽었습니다(글자 기반).</b> 이 형식은 원본 서식을 그대로 유지할 수 없어, 읽어 낸 항목·열 구성으로 새 양식을 만들어 채웁니다.', 'ok');
          setMapSummary(mapSummary());
          showActions(true);
          notifyReady(stagedT.schema.table ? stagedT.schema.table.headers : [], 'text');
        }
      } else if (/^(jpe?g|png|webp|heic|heif)$/i.test(ext)) {
        failWithPrev('<b>사진 양식은 표 구조를 읽지 못합니다.</b> JSA 양식이 사진이라면 ① Excel 파일을 올리거나 ② 「④ 기존 JSA AI Upgrade」로 사진을 읽혀 초안을 만든 뒤 표준 양식으로 출력해 주세요.', 'err');
      } else {
        failWithPrev('지원하지 않는 형식입니다: <b>' + esc(ext || '알 수 없음') + '</b> — XLSX · XLS · DOCX · HWPX · PDF · TXT · CSV 를 올려 주세요.', 'err');
      }
    } catch (e) {
      if (stale()) return;
      /* 읽지 못한 파일은 사용자 안내로 처리한다(콘솔 오류를 남기지 않는다) — 예상 밖 오류만 기록 */
      if (!(e && e.message)) console.error(e);
      failWithPrev('<b>양식을 읽지 못했습니다.</b> ' + esc((e && e.message) || e), 'err');
    } finally {
      if (myGen === ff.gen) ff.busy = false;
    }
  }

  /* 채운 모습을 HTML 로 — 미리보기·인쇄가 같은 함수를 쓴다 */
  /* SEC-06 FIX-02 — 텍스트 기반(무이미지) 초안이면 사용자 양식 출력에도 근거 안내를 남긴다 */
  var TEXT_BASIS_NOTE = '사진·이미지는 전송하지 않음 — 입력정보(텍스트)만으로 AI 분석한 초안입니다.';
  function isTextBasis(doc) { return !!(doc && doc.basis === 'text'); }
  function basisNoteHtml(doc) {
    if (!isTextBasis(doc)) return '';
    return '<div class="jsa-basis-note" style="margin-top:6px;font-size:10.5px;color:#6b7280;text-align:left">※ ' + esc(TEXT_BASIS_NOTE) + '</div>';
  }
  function appendBasisRowXlsx(ws, row, maxCol, doc) {
    if (!isTextBasis(doc)) return row;
    try { ws.mergeCells(row, 1, row, Math.max(1, maxCol || 1)); } catch (e) { /* 무시 */ }
    var cell = ws.getCell(row, 1);
    cell.value = '※ ' + TEXT_BASIS_NOTE;
    cell.font = { name: '맑은 고딕', size: 9, color: { argb: 'FF6B7280' } };
    cell.alignment = { wrapText: true, vertical: 'middle', horizontal: 'left' };
    return row + 1;
  }
  function filledHtml() {
    var doc = window.JSA && JSA.currentDoc ? JSA.currentDoc() : null;
    if (!doc) return '';
    if (ff.kind === 'xlsx' && ff.wb) {
      var freshP = freshSheet();
      if (!freshP) return '';
      var pws = freshP.ws;
      var written = writeXlsx(pws, ff.map, doc);
      /* 값이 양식 행보다 많으면 writeXlsx 가 아래에 행을 덧붙인다 —
         미리보기도 그 늘어난 행까지 그려야 채운 내용이 잘리지 않는다 */
      var mr = Math.max(ff.map.maxRow, pws.rowCount || 0);
      var mc = Math.max(ff.map.maxCol, pws.columnCount || 0);
      return sheetHtml(pws, mr, mc, ff.map.merges,
        ff.map.table ? ff.map.table.headerRow : 0) + basisNoteHtml(doc) +
        '<!-- ff:labels=' + written.labels + ' lines=' + written.lines + ' -->';
    }
    if (ff.schema) return schemaHtml(ff.schema, doc) + basisNoteHtml(doc);
    return '';
  }

  function openPreview() {
    var html = filledHtml();
    if (!html) { toast('먼저 양식을 올려 주세요.', 'err'); return; }
    var modal = $('formFitModal');
    var inner = $('formFitModalInner');
    if (!modal || !inner) return;
    inner.innerHTML = html;
    modal.classList.remove('hidden');
    var sub = $('formFitModalSub');
    if (sub) sub.textContent = ff.name + ' — 지금 JSA 값을 이 양식에 채운 모습입니다.';
    if (!ff.pv && window.JSAPreview) {
      ff.pv = window.JSAPreview.FitBox({
        wrap: $('formFitModalWrap'), stage: $('formFitModalStage'), inner: inner,
        label: $('ffZoomLabel'), baseW: 0
      });
      window.JSAPreview.bindGestures(ff.pv, $('formFitModalWrap'));
      var zi = $('ffZoomIn'), zo = $('ffZoomOut'), zf = $('ffFit');
      if (zi) zi.addEventListener('click', function () { ff.pv.zoomIn(); });
      if (zo) zo.addEventListener('click', function () { ff.pv.zoomOut(); });
      if (zf) zf.addEventListener('click', function () { ff.pv.fitToWidth(); });
    }
    setTimeout(function () { if (ff.pv) ff.pv.reflow(); }, 30);
  }

  async function downloadXlsx() {
    if (!window.JSA || !JSA.gateReview || !JSA.gateReview()) return;
    var ticket = JSA.reviewTicket();
    try {
      var doc = window.JSA && JSA.currentDoc ? JSA.currentDoc() : null;
      if (!doc) { toast('먼저 JSA 초안을 만들어 주세요.', 'err'); return; }
      if (ff.kind === 'xlsx' && ff.wb) {
        /* [2026-12-29 릴리 R7 P0] 원본 통합문서 사본에 채운다 — 미리보기·반복 출력이 원본을 오염시키지 않는다 */
        var freshD = freshSheet();
        if (!freshD) { toast('양식 원본을 준비하지 못했습니다. 양식을 다시 올려 주세요.', 'err'); return; }
        var dwb = freshD.wb, dws = freshD.ws;
        var written = writeXlsx(dws, ff.map, doc);
        /* 텍스트 기반 초안이면 사용자 양식 Excel 맨 아래에도 근거 안내 행을 남긴다 */
        var noteCol = Math.max(ff.map.maxCol, dws.columnCount || 0, 1);
        /* 실제로 채운 마지막 데이터 행 아래에 쓴다 — map.table.end 는 안 늘리므로 기록된 줄 수로 계산 */
        var lastDataRow = ff.map.table ? (ff.map.table.start + Math.max(0, (written.lines || 0) - 1)) : 0;
        var noteRow = Math.max(ff.map.maxRow, ff.map.table ? ff.map.table.end : 0, lastDataRow) + 2;
        if (isTextBasis(doc)) appendBasisRowXlsx(dws, noteRow, noteCol, doc);
        /* 사용자 양식도 행이 잘리지 않게 전체 쪽으로 나눠 인쇄한다 */
        try {
          dws.pageSetup = Object.assign({}, dws.pageSetup || {}, { fitToPage: true, fitToWidth: 1, fitToHeight: 0 });
          if (ff.map && ff.map.table && ff.map.table.headerRow) dws.pageSetup.printTitlesRow = ff.map.table.headerRow + ':' + ff.map.table.headerRow;
        } catch (e) { /* ignore */ }
        var buf = await dwb.xlsx.writeBuffer();
        var base = (ff.name || 'JSA').replace(/\.[a-z0-9]+$/i, '');
        if (!JSA.reviewTicketValid(ticket)) { toast('검토 상태가 바뀌었습니다. 다시 검토한 뒤 출력하세요.', 'err'); return; }
        download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
          base + '_' + ((doc.meta && doc.meta.docNo) || 'JSA') + '.xlsx');
        toast('내 양식 Excel을 만들었습니다 (라벨 ' + written.labels + '칸 · 표 ' + written.lines + '줄).', 'ok');
        return;
      }
      /* 글자 기반 양식 → 같은 항목 구성으로 새 통합문서를 만든다 */
      await ensureExcelJS();
      var wb = new ExcelJS.Workbook();
      var ws = wb.addWorksheet('JSA');
      var lines = tableLines(doc);
      var cols = ff.schema && ff.schema.table ? ff.schema.table.headers : ['구분', '작업 내용', '위험 요소', '안전 대책'];
      var keysX = ff.schema && ff.schema.table ? headerKeys(cols) : ['phase', 'task', 'hazard', 'measure'];
      var thin = { style: 'thin', color: { argb: 'FF000000' } };
      var r = 1;
      ws.mergeCells(r, 1, r, Math.max(4, cols.length));
      var title = ws.getCell(r, 1);
      title.value = methodTitle(doc);
      title.font = { name: '맑은 고딕', size: 14, bold: true };
      title.alignment = { horizontal: 'center', vertical: 'middle' };
      r += 2;
      (ff.schema ? ff.schema.labels : []).forEach(function (l) {
        var v = docValue(doc, l.field);
        if (!v) return;
        ws.getCell(r, 1).value = l.label;
        ws.getCell(r, 1).font = { name: '맑은 고딕', size: 10, bold: true };
        ws.mergeCells(r, 2, r, Math.max(4, cols.length));
        ws.getCell(r, 2).value = v;
        ws.getCell(r, 2).alignment = { wrapText: true, vertical: 'top' };
        r++;
      });
      var headRow = ws.getRow(r);
      cols.forEach(function (t, i) {
        var cell = headRow.getCell(i + 1);
        cell.value = t;
        cell.font = { name: '맑은 고딕', size: 10, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        cell.border = { top: thin, left: thin, bottom: thin, right: thin };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      });
      r++;
      lines.forEach(function (ln) {
        var vals = keysX.map(function (k) {
          if (!k) return '';
          return ln[k] == null ? '' : String(ln[k]);
        });
        for (var i = 0; i < Math.max(4, cols.length); i++) {
          var cell = ws.getCell(r, i + 1);
          cell.value = vals[i] == null ? '' : vals[i];
          cell.alignment = { wrapText: true, vertical: 'top' };
          cell.font = { name: '맑은 고딕', size: 9 };
          cell.border = { top: thin, left: thin, bottom: thin, right: thin };
        }
        r++;
      });
      if (isTextBasis(doc)) {
        try { ws.mergeCells(r, 1, r, Math.max(4, cols.length)); } catch (e3) { /* 무시 */ }
        var bcell = ws.getCell(r, 1);
        bcell.value = '※ ' + TEXT_BASIS_NOTE;
        bcell.font = { name: '맑은 고딕', size: 9, color: { argb: 'FF6B7280' } };
        bcell.alignment = { wrapText: true, vertical: 'middle', horizontal: 'left' };
        r++;
      }
      ws.getColumn(1).width = 14;
      for (var ci = 2; ci <= Math.max(4, cols.length); ci++) ws.getColumn(ci).width = 32;
      ws.pageSetup = { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
      var buf2 = await wb.xlsx.writeBuffer();
      if (!JSA.reviewTicketValid(ticket)) { toast('검토 상태가 바뀌었습니다. 다시 검토한 뒤 출력하세요.', 'err'); return; }
      download(new Blob([buf2], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        ((ff.name || 'JSA').replace(/\.[a-z0-9]+$/i, '')) + '_' + ((doc.meta && doc.meta.docNo) || 'JSA') + '.xlsx');
      toast('양식 구성으로 Excel을 만들었습니다.', 'ok');
    } catch (e) {
      console.error(e);
      toast('Excel을 만들지 못했습니다: ' + ((e && e.message) || e), 'err');
    }
  }

  /* PDF — 브라우저 인쇄(인쇄 창에서 PDF 저장). 원본을 그대로 쓰는 표준 PDF 생성기와 달리
     사용자 양식은 모양이 제각각이라 화면에 채운 그대로를 인쇄한다. */
  /* 지연 인쇄 방어 — 60ms 뒤 window.print() 실행 직전에 검토 티켓·계정·문서를 다시 확인한다.
     검토 해제·계정/문서 전환·페이지 이탈 시 예약된 타이머와 인쇄용 DOM 을 정리한다.
     iOS·Safari 는 타이머 뒤 user activation 이 끊겨 window.print() 가 막히므로 즉시 호출한다. */
  var printTimer = null, printCleanup = null;
  function cancelPendingPrint() {
    if (printTimer) { clearTimeout(printTimer); printTimer = null; }
    if (printCleanup) { var c = printCleanup; printCleanup = null; try { c(); } catch (e) { /* ignore */ } }
  }
  function ffPrintAcctKey() {
    try {
      var H = window.HSEAuth, S = window.JSA && window.JSA.state;
      if (!H || !H.sessionReady || !H.sessionReady() || !S) return '';
      var sess = H.session ? H.session() : null;
      var sid = (sess && sess.user && sess.user.id != null) ? String(sess.user.id) : '';
      if (S.authState === 'member' && sid && String(S.accountUid || '') === sid) return 'm:' + sid + '|' + (S.accountEpoch || 0) + '|' + (S.docEpoch || 0);
      if (S.authState === 'guest' && !sid) return 'g|' + (S.accountEpoch || 0) + '|' + (S.docEpoch || 0);
    } catch (e) { /* ignore */ }
    return '';
  }
  function ffPrintNeedsSyncGesture() {
    try {
      var ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
      if (/iPad|iPhone|iPod/.test(ua)) return true;
      if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return true;
      if (/Safari/.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Android/.test(ua)) return true;
    } catch (e) { /* ignore */ }
    return false;
  }
  function printPdf() {
    if (!window.JSA || !JSA.gateReview || !JSA.gateReview()) return;
    cancelPendingPrint();
    var ticket = JSA.reviewTicket ? JSA.reviewTicket() : null;
    if (!ticket) return;
    var acctKey = ffPrintAcctKey();
    var filled = filledHtml();
    if (!filled) { toast('먼저 양식을 올려 주세요.', 'err'); return; }
    /* R8 — 중앙 인쇄 헬퍼(JSA.printHtmlFor)로 통일: beforeprint 게이트가 요구하는 인쇄 티켓을 발급받는다.
       검토 티켓(reviewTicketValid)·계정/문서 세대 키를 가드로 묶고, iOS 는 클릭 안 동기 window.print() 유지. */
    if (!JSA.printHtmlFor || !acctKey) { toast('인쇄 준비를 하지 못했습니다.', 'err'); return; }
    printCleanup = JSA.printHtmlFor('<div class="jsa-doc">' + filled + '</div>', {
      source: 'formfit',
      deferMs: ffPrintNeedsSyncGesture() ? 0 : 60,
      guard: function () {
        return !!(JSA.reviewTicketValid && JSA.reviewTicketValid(ticket) && ffPrintAcctKey() === acctKey);
      }
    });
  }

  /*양식을 읽었음을 화면의 다른 모듈(평가 방식 추천 · js/jsa-eval.js)에 알린다 */
  function notifyReady(headers, kind) {
    try {
      window.dispatchEvent(new CustomEvent('jsa:formfit-ready', { detail: { headers: headers || [], kind: kind } }));
    } catch (e) { /* ignore */ }
  }

  function reset() {
    invalidateImport('user_reset');
    toast('올린 양식을 지웠습니다. 표준 양식으로 출력합니다.', 'ok');
  }

  /* 현재 JSA 가 바뀌면 양식 미리보기를 새로 그린다(열려 있을 때만) */
  function refreshIfOpen() {
    var modal = $('formFitModal');
    if (!modal || modal.classList.contains('hidden')) return;
    var inner = $('formFitModalInner');
    if (!inner) return;
    var html = filledHtml();
    if (html) inner.innerHTML = html;
    if (ff.pv) setTimeout(function () { ff.pv.reflow(); }, 20);
  }

  function init() {
    var drop = $('formFitDrop'), input = $('formFitInput');
    if (!drop || !input) return;
    drop.addEventListener('click', function () { input.click(); });
    drop.setAttribute('role', 'button');
    drop.setAttribute('tabindex', '0');
    drop.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    input.addEventListener('change', function () { var f = input.files && input.files[0]; input.value = ''; upload(f); });
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('border-sky-500', 'bg-sky-50'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('border-sky-500', 'bg-sky-50'); });
    });
    drop.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) upload(e.dataTransfer.files[0]);
    });

    var bPrev = $('formFitPreview'), bXlsx = $('formFitXlsx'), bPdf = $('formFitPdf'), bReset = $('formFitReset');
    if (bPrev) bPrev.addEventListener('click', openPreview);
    if (bXlsx) bXlsx.addEventListener('click', downloadXlsx);
    if (bPdf) bPdf.addEventListener('click', printPdf);
    if (bReset) bReset.addEventListener('click', reset);

    var close = $('formFitModalClose');
    if (close) close.addEventListener('click', function () { $('formFitModal').classList.add('hidden'); });
    var modal = $('formFitModal');
    if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) modal.classList.add('hidden'); });
    var dl = $('ffDownload');
    if (dl) dl.addEventListener('click', downloadXlsx);

    /* 미리보기에서 값을 고치면 열려 있는 양식 미리보기도 따라간다 */
    window.addEventListener('jsa:doc-changed', function () { setTimeout(refreshIfOpen, 120); });
    window.addEventListener('jsa:new-doc', function () {
      if (ff.pv) ff.pv.fitToWidth();
      /* 새 문서 = 이전 문서용으로 읽던 양식(지연 파서 포함)을 폐기 */
      invalidateImport('new_doc');
    });
    /* 지연 인쇄 취소·정리 — 계정·문서 전환, 검토 해제, 페이지 이탈 */
    ['jsa:account-reset', 'jsa:new-doc', 'jsa:doc-changed'].forEach(function (ev) { window.addEventListener(ev, cancelPendingPrint); });
    ['hse:account-reset', 'hse:account-changed'].forEach(function (ev) { document.addEventListener(ev, cancelPendingPrint); });
    /* 계정 전환 = 이전 계정/문서의 양식 원본·구조·미리보기·진행 중 파서 결과를 즉시 폐기 */
    ['hse:account-reset', 'hse:account-changed'].forEach(function (ev) { document.addEventListener(ev, function () { invalidateImport('account_switch'); }); });
    window.addEventListener('jsa:account-reset', function () { invalidateImport('account_switch'); });
    window.addEventListener('pagehide', cancelPendingPrint);
    var chkBox = $('chkReviewed');
    if (chkBox) chkBox.addEventListener('change', cancelPendingPrint);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.JSAFormFit = {
    headers: function () {
      if (ff.kind === 'xlsx' && ff.map) return (ff.map.headers || []).slice();
      if (ff.schema && ff.schema.table) return (ff.schema.table.headers || []).slice();
      return [];
    },
    upload: upload,
    reset: reset,
    preview: openPreview,
    downloadXlsx: downloadXlsx,
    printPdf: printPdf,
    cancelPendingPrint: cancelPendingPrint,
    invalidateImport: invalidateImport,
    filledHtml: filledHtml,
    state: ff
  };
})();
