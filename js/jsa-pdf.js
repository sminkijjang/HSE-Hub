/* ============================================================================
   HSE Insight Hub — JSA PDF 생성기 (js/jsa-pdf.js)

   왜 필요한가
   · iPhone Safari / 인앱 브라우저(카카오톡·피클 등 WKWebView)에서 window.print() 는
     아무 일도 하지 않거나 인쇄 시트를 열지 못한다. 버튼이 "무반응"으로 보이던 원인이다.
   · 그래서 브라우저 안에서 A4 양식을 직접 그려(canvas) 진짜 PDF 파일을 만든다.
     네트워크·외부 CDN 없이 동작하고(오프라인·CSP 차단 무관), 한글은 캔버스 글꼴로
     그리므로 글꼴 포함 문제가 없다.

   구성
   1) 레이아웃 — 회사 표준 12열(A~L) 양식을 js/jsa.js 와 같은 열 비율로 그린다.
   2) 쪽 나눔 — 분석표 머리행을 쪽마다 반복하고, 행은 쪽 경계에서 잘리지 않는다.
   3) PDF 쓰기 — JPEG 로 그린 쪽 이미지를 PDF 이미지 객체로 넣어 최소 PDF 를 직접 만든다.

   공개 API
   · JSAPdf.build(model, opts)  → { blob, pages, name?, bytes, scale }
   · JSAPdf.canvases(model, opts) → [canvas…]   (테스트·미리보기용)
   · JSAPdf.isSupported()        → 캔버스·Blob 사용 가능 여부
   ========================================================================== */
(function () {
  'use strict';

  var P = window.JSAPdf = {};

  /* A4 세로 (pt) */
  var PW = 595.28, PH = 841.89;
  /* 인쇄 여백 — jsa.html @page 와 같게: 위·좌·우 8mm, 아래 10mm */
  var MARGIN = { top: 22.68, right: 22.68, bottom: 28.35, left: 22.68 };

  /* 12열 비율(js/jsa.js COLS 와 동일) */
  var COL_PX = [12, 77, 77, 83, 83, 84, 97, 97, 97, 44, 190, 173];
  var COL_TOTAL = COL_PX.reduce(function (a, b) { return a + b; }, 0);

  var FONT = '"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR","맑은 고딕",system-ui,sans-serif';
  var LINE = 1.34;              /* 줄 높이 배율 */

  /* 글자 크기(pt) — 인쇄 CSS 와 같은 값 */
  var FS = { title: 15, task: 10, item: 8.6, th: 9, td: 8.4, ev: 7, stamp: 8.5, foot: 7 };

  /* ---------------------------------------------------------------- 기본 도구 */
  function isNum(n) { return typeof n === 'number' && isFinite(n); }
  function str(s) { return String(s == null ? '' : s); }
  function trim(s) { return str(s).replace(/^\s+|\s+$/g, ''); }

  P.isSupported = function () {
    try {
      var c = document.createElement('canvas');
      return !!(c.getContext && c.getContext('2d') && window.Blob && (window.URL && URL.createObjectURL));
    } catch (e) { return false; }
  };

  function colWidths() {
    var cw = PW - MARGIN.left - MARGIN.right;
    return COL_PX.map(function (px) { return px / COL_TOTAL * cw; });
  }
  function boundaries(widths) {
    var xs = [MARGIN.left];
    for (var i = 0; i < widths.length; i++) xs.push(xs[i] + widths[i]);
    return xs;
  }

  function newCanvas(wPt, hPt, scale) {
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(wPt * scale));
    c.height = Math.max(1, Math.round(hPt * scale));
    var ctx = c.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, wPt, hPt);
    ctx.fillStyle = '#000000';
    ctx.strokeStyle = '#000000';
    ctx.textBaseline = 'alphabetic';
    return { canvas: c, ctx: ctx };
  }

  /* 글꼴 지정 — 굵기·크기를 pt 로 받는다 */
  function setFont(ctx, size, weight) {
    ctx.font = (weight || 400) + ' ' + size + 'px ' + FONT;
  }

  /* 측정용(변형 없는) 컨텍스트 */
  var measureCtx = null;
  function meas() {
    if (!measureCtx) {
      var c = document.createElement('canvas');
      c.width = 8; c.height = 8;
      measureCtx = c.getContext('2d');
    }
    return measureCtx;
  }
  function measure(text, size, weight) {
    var ctx = meas();
    setFont(ctx, size, weight);
    return ctx.measureText(text).width;
  }

  /* ------------------------------------------------------------- 줄바꿈 처리 */
  /* 한글은 글자 단위, 라틴 문자·숫자는 단어 단위로 끊는다. */
  var WORDCHAR = /[A-Za-z0-9_@#&+\-./%:;'’"()[\]{}<>~^|=∗*]/;

  function segments(s) {
    var out = [], buf = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (WORDCHAR.test(ch)) { buf += ch; continue; }
      if (buf) { out.push(buf); buf = ''; }
      out.push(ch);
    }
    if (buf) out.push(buf);
    return out;
  }

  function wrapText(text, maxW, size, weight) {
    var out = [];
    var paras = str(text).split('\n');
    for (var pi = 0; pi < paras.length; pi++) {
      var para = paras[pi];
      if (!para) { out.push(''); continue; }
      var segs = segments(para);
      var line = '';
      for (var si = 0; si < segs.length; si++) {
        var seg = segs[si];
        if (measure(line + seg, size, weight) <= maxW) { line += seg; continue; }
        if (line) { out.push(trimEnd(line)); line = ''; }
        if (seg === ' ') continue;
        if (measure(seg, size, weight) <= maxW) { line = seg; continue; }
        /* 한 덩어리가 폭보다 길면 글자 단위로 쪼갠다 */
        var chars = seg.split('');
        for (var ci = 0; ci < chars.length; ci++) {
          if (line && measure(line + chars[ci], size, weight) > maxW) {
            out.push(line); line = '';
          }
          line += chars[ci];
        }
      }
      out.push(trimEnd(line));
    }
    return out.length ? out : [''];
  }
  function trimEnd(s) { return s.replace(/\s+$/g, ''); }

  /* ------------------------------------------------------------------ 칸 그리기 */
  var LW_THIN = 0.55, LW_MED = 1.1;

  function cellBox(ctx, x, y, w, h, lw, edges) {
    ctx.save();
    ctx.lineWidth = lw || LW_THIN;
    ctx.strokeStyle = '#000000';
    ctx.beginPath();
    var e = edges || { t: 1, r: 1, b: 1, l: 1 };
    if (e.t) { ctx.moveTo(x, y); ctx.lineTo(x + w, y); }
    if (e.r) { ctx.moveTo(x + w, y); ctx.lineTo(x + w, y + h); }
    if (e.b) { ctx.moveTo(x + w, y + h); ctx.lineTo(x, y + h); }
    if (e.l) { ctx.moveTo(x, y + h); ctx.lineTo(x, y); }
    ctx.stroke();
    ctx.restore();
  }

  /* 글자 줄 묶음을 칸 안에 그린다. align: left|center|right, valign: top|middle */
  function drawLines(ctx, lines, x, y, w, h, o) {
    o = o || {};
    var size = o.size || FS.td;
    var lh = size * LINE;
    var padX = o.padX == null ? 3 : o.padX;
    var padY = o.padY == null ? 1.5 : o.padY;
    var total = lines.length * lh;
    var top = (o.top != null) ? o.top
      : (o.valign === 'middle') ? y + Math.max(padY, (h - total) / 2) : y + padY;
    setFont(ctx, size, o.weight || 400);
    ctx.fillStyle = o.color || '#000000';
    ctx.textAlign = o.align || 'left';
    var tx = (o.align === 'center') ? x + w / 2 : (o.align === 'right') ? x + w - padX : x + padX;
    for (var i = 0; i < lines.length; i++) {
      var baseY = top + i * lh + size * 0.82;   /* 글자 기준선 */
      if (baseY > y + h - 0.5) break;           /* 칸을 넘는 줄은 그리지 않는다 */
      ctx.fillText(lines[i], tx, baseY);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#000000';
  }

  /* ------------------------------------------------------------------ 문서 모델 */
  /* model = {
       meta: { date, docNo, rev },
       taskName,
       items: [{ no, label, value }],
       phases: [{ phase, rows: [{ task, hazard, measure, evidence }] }],
       stamp: { label, by, at } | null,
       note: ''
     } */
  function normalize(model) {
    var m = model || {};
    return {
      meta: m.meta || {},
      taskName: trim(m.taskName),
      items: Array.isArray(m.items) ? m.items : [],
      phases: Array.isArray(m.phases) ? m.phases : [],
      stamp: m.stamp || null,
      note: trim(m.note)
    };
  }

  /* -------------------------------------------------------------- 페이지 그리기 */
  function Layout(model, opts) {
    this.m = normalize(model);
    this.opts = opts || {};
    this.scale = Math.max(1, Math.min(3, this.opts.scale || 2));
    this.widths = colWidths();
    this.xs = boundaries(this.widths);
    this.pages = [];
    this.cur = null;
    this._start();
  }

  Layout.prototype._bodyTop = function () { return MARGIN.top; };
  Layout.prototype._bodyBottom = function () { return PH - MARGIN.bottom; };

  Layout.prototype._start = function () {
    var made = newCanvas(PW, PH, this.scale);
    this.cur = { canvas: made.canvas, ctx: made.ctx, y: MARGIN.top, index: this.pages.length };
    this.pages.push(this.cur);
  };

  Layout.prototype._space = function () { return this._bodyBottom() - this.cur.y; };

  Layout.prototype._newPage = function (repeatHead) {
    this._start();
    if (repeatHead) this._analysisHead();
  };

  /* --- 상단 블록: 제목·메타·작업명·기본정보 6항목 (1쪽에만) --- */
  Layout.prototype._header = function () {
    var ctx = this.cur.ctx, xs = this.xs;
    var y = this.cur.y;
    var w = xs[12] - xs[0];
    var r1 = 14, r2 = 13, r3 = 15, r4 = 15;
    var kx = xs[10], kw = xs[11] - xs[10];
    var lx = xs[11], lw = xs[12] - xs[11];
    var m = this.m.meta || {};

    /* 승인 상태 띠 (있을 때만) */
    if (this.m.stamp) {
      var sh = 14;
      cellBox(ctx, xs[0], y, w, sh, LW_MED);
      var s = this.m.stamp;
      var txt = '승인 상태  ' + str(s.label || '') + (s.by ? '   ' + str(s.by) : '') + (s.at ? ' · ' + str(s.at) : '');
      drawLines(ctx, [txt], xs[0], y, w, sh, { size: FS.stamp, weight: 700, valign: 'middle', padX: 6 });
      y += sh + 3;
    }

    /* 1~2행: 제목 + Date / Doc. No. */
    var titleW = xs[10] - xs[0];
    cellBox(ctx, xs[0], y, titleW, r1 + r2, LW_MED);
    drawLines(ctx, ['Job Safety Analysis'], xs[0], y, titleW, r1 + r2,
      { size: FS.title, weight: 900, align: 'center', valign: 'middle' });

    cellBox(ctx, kx, y, kw, r1, LW_THIN);
    drawLines(ctx, ['Date'], kx, y, kw, r1, { size: FS.td, align: 'center', valign: 'middle' });
    cellBox(ctx, lx, y, lw, r1, LW_THIN);
    drawLines(ctx, wrapText(str(m.date), lw - 6, FS.td), lx, y, lw, r1, { size: FS.td, valign: 'middle' });

    cellBox(ctx, kx, y + r1, kw, r2, LW_THIN);
    drawLines(ctx, ['Doc. No.'], kx, y + r1, kw, r2, { size: FS.td, align: 'center', valign: 'middle' });
    cellBox(ctx, lx, y + r1, lw, r2, LW_THIN);
    drawLines(ctx, wrapText(str(m.docNo), lw - 6, FS.td), lx, y + r1, lw, r2, { size: FS.td, valign: 'middle' });

    /* 3~4행: 작업명 + Revision / Page */
    y += r1 + r2;
    var taskLabelW = xs[3] - xs[0];
    var taskValW = xs[10] - xs[3];
    cellBox(ctx, xs[0], y, taskLabelW, r3 + r4, LW_THIN);
    drawLines(ctx, ['작 업 명'], xs[0], y, taskLabelW, r3 + r4,
      { size: FS.task, weight: 700, align: 'center', valign: 'middle' });
    cellBox(ctx, xs[3], y, taskValW, r3 + r4, LW_THIN);
    drawLines(ctx, wrapText(this.m.taskName, taskValW - 8, FS.task, 700), xs[3], y, taskValW, r3 + r4,
      { size: FS.task, weight: 700, valign: 'middle' });

    cellBox(ctx, kx, y, kw, r3, LW_THIN);
    drawLines(ctx, ['Revision No.'], kx, y, kw, r3, { size: FS.td, align: 'center', valign: 'middle' });
    cellBox(ctx, lx, y, lw, r3, LW_THIN);
    drawLines(ctx, wrapText(str(m.rev || '0'), lw - 6, FS.td), lx, y, lw, r3, { size: FS.td, valign: 'middle' });

    cellBox(ctx, kx, y + r3, kw, r4, LW_THIN);
    drawLines(ctx, ['Page'], kx, y + r3, kw, r4, { size: FS.td, align: 'center', valign: 'middle' });
    cellBox(ctx, lx, y + r3, lw, r4, LW_THIN);
    drawLines(ctx, ['1'], lx, y + r3, lw, r4, { size: FS.td, valign: 'middle' });

    /* 5행: 여백 (테두리 없음) */
    y += r3 + r4 + 5;

    /* 6~21행: 기본정보 6항목 */
    var items = this.m.items;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var labelCols = it.labelCols || [0, 2];   /* 0-based 열 인덱스 */
      var valCols = it.valCols || [3, 11];
      var x1 = xs[labelCols[0]], wl = xs[labelCols[1] + 1] - x1;
      var x2 = xs[valCols[0]], wv = xs[valCols[1] + 1] - x2;
      var label = trim(str(it.no) + ' ' + str(it.label));
      var labelLines = wrapText(label, wl - 8, FS.item, 700);
      var val = trim(it.value);
      var valLines = val ? wrapText(': ' + val, wv - 8, FS.item) : [];
      var spanRows = it.span || 2;
      var h = Math.max(spanRows * 11, Math.max(labelLines.length * FS.item * LINE, valLines.length * FS.item * LINE) + 5);

      cellBox(ctx, x1, y, wl, h, LW_THIN);
      drawLines(ctx, labelLines, x1, y, wl, h, { size: FS.item, weight: 700, valign: 'middle', padX: 5 });
      cellBox(ctx, x2, y, wv, h, LW_THIN);
      if (valLines.length) drawLines(ctx, valLines, x2, y, wv, h, { size: FS.item, valign: 'middle' });
      y += h;
    }

    this.cur.y = y + 6;
  };

  /* --- 분석표 머리행 (쪽마다 반복) --- */
  Layout.prototype._analysisHead = function () {
    var ctx = this.cur.ctx, xs = this.xs, y = this.cur.y;
    var h = 15;
    var groups = [
      { a: 0, b: 0, text: '' },                     /* A: 여백 열 */
      { a: 1, b: 2, text: '구분' },
      { a: 3, b: 5, text: '작 업 내 용' },
      { a: 6, b: 9, text: '위험 요소' },
      { a: 10, b: 11, text: '안전 대책' }
    ];
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      var x = xs[g.a], w = xs[g.b + 1] - x;
      cellBox(ctx, x, y, w, h, LW_THIN);
      if (g.text) drawLines(ctx, [g.text], x, y, w, h, { size: FS.th, weight: 700, align: 'center', valign: 'middle' });
    }
    this.cur.y = y + h;
  };

  /* --- 분석표 한 행 --- */
  Layout.prototype._row = function (row, phaseText, cols, size) {
    var ctx = this.cur.ctx, xs = this.xs;
    var s = size || FS.td;
    var padY = 2.2;
    var taskLines = wrapText(row.task, xs[6] - xs[3] - 6, s);
    var evLines = row.evidence ? wrapText('근거: ' + row.evidence, xs[6] - xs[3] - 6, FS.ev) : [];
    var hazLines = wrapText(row.hazard, xs[10] - xs[6] - 6, s);
    var meaLines = wrapText(row.measure, xs[12] - xs[10] - 6, s);
    var phaseLines = phaseText ? wrapText(phaseText, xs[3] - xs[1] - 6, s, 700) : [''];

    var lh = s * LINE;
    var taskH = taskLines.length * lh + evLines.length * FS.ev * LINE + padY * 2 + (evLines.length ? 1.5 : 0);
    var hazH = hazLines.length * lh + padY * 2;
    var meaH = meaLines.length * lh + padY * 2;
    var phH = phaseLines.length * lh + padY * 2;
    var h = Math.max(15, taskH, hazH, meaH, phH);

    var y = this.cur.y;

    /* A: 여백 열 — 행마다 가로선을 긋지 않는다(사다리 방지) */
    cellBox(ctx, xs[0], y, xs[1] - xs[0], h, LW_THIN, { t: 0, b: 0, l: 1, r: 1 });

    /* B:C 구분 — 이어지는 행은 윗선을 지운다 */
    cellBox(ctx, xs[1], y, xs[3] - xs[1], h, LW_THIN, { t: phaseText ? 1 : 0, b: 1, l: 0, r: 0 });
    if (phaseLines[0] && phaseText) {
      drawLines(ctx, phaseLines, xs[1], y, xs[3] - xs[1], h, { size: s, weight: 700, padX: 3 });
    }

    /* D:F 작업 내용 (+ 근거) */
    cellBox(ctx, xs[3], y, xs[6] - xs[3], h, LW_THIN);
    var taskTop = y + padY;
    drawLines(ctx, taskLines, xs[3], y, xs[6] - xs[3], h, { size: s, top: taskTop });
    if (evLines.length) {
      drawLines(ctx, evLines, xs[3], y, xs[6] - xs[3], h,
        { size: FS.ev, color: '#4B5563', padX: 3, top: taskTop + taskLines.length * lh + 1.5 });
    }

    /* G:J 위험 요소 */
    cellBox(ctx, xs[6], y, xs[10] - xs[6], h, LW_THIN);
    drawLines(ctx, hazLines, xs[6], y, xs[10] - xs[6], h, { size: s, padY: padY });

    /* K:L 안전 대책 */
    cellBox(ctx, xs[10], y, xs[12] - xs[10], h, LW_THIN);
    drawLines(ctx, meaLines, xs[10], y, xs[12] - xs[10], h, { size: s, padY: padY });

    this.cur.y = y + h;
    return h;
  };

  /* 행 높이만 미리 계산(쪽 넘김 판단용) */
  Layout.prototype._rowHeight = function (row, phaseText, size) {
    var xs = this.xs, s = size || FS.td, lh = s * LINE;
    var taskLines = wrapText(row.task, xs[6] - xs[3] - 6, s);
    var evLines = row.evidence ? wrapText('근거: ' + row.evidence, xs[6] - xs[3] - 6, FS.ev) : [];
    var hazLines = wrapText(row.hazard, xs[10] - xs[6] - 6, s);
    var meaLines = wrapText(row.measure, xs[12] - xs[10] - 6, s);
    var phaseLines = phaseText ? wrapText(phaseText, xs[3] - xs[1] - 6, s, 700) : [''];
    return Math.max(15,
      taskLines.length * lh + evLines.length * FS.ev * LINE + 4.4 + (evLines.length ? 1.5 : 0),
      hazLines.length * lh + 4.4,
      meaLines.length * lh + 4.4,
      phaseLines.length * lh + 4.4);
  };

  /* --- 전체 조립 --- */
  Layout.prototype.run = function () {
    this._header();

    var bodyH = this._bodyBottom() - this._bodyTop();
    this._analysisHead();

    var rows = [];
    var phases = this.m.phases;
    for (var pi = 0; pi < phases.length; pi++) {
      var ph = phases[pi] || {};
      var rs = (Array.isArray(ph.rows) ? ph.rows : []).filter(function (r) {
        return trim(r && r.task) || trim(r && r.hazard) || trim(r && r.measure);
      });
      if (!rs.length) rs = [{ task: '', hazard: '', measure: '', evidence: '' }];
      for (var ri = 0; ri < rs.length; ri++) {
        rows.push({
          row: {
            task: trim(rs[ri].task),
            hazard: trim(rs[ri].hazard),
            measure: trim(rs[ri].measure),
            evidence: trim(rs[ri].evidence)
          },
          phase: ri === 0 ? str(ph.phase) : ''
        });
      }
    }
    if (!rows.length) rows.push({ row: { task: '', hazard: '', measure: '', evidence: '' }, phase: '' });

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var size = FS.td;
      var h = this._rowHeight(r.row, r.phase, size);
      /* 한 쪽에 들어가지 않는 아주 긴 행은 글자를 줄여 쪽 안에 넣는다(내용 손실 없음) */
      var guard = 0;
      while (h > bodyH - 20 && size > 6 && guard++ < 6) {
        size -= 0.6;
        h = this._rowHeight(r.row, r.phase, size);
      }
      if (this.cur.y + h > this._bodyBottom() - 1) {
        this._newPage(true);
      }
      this._row(r.row, r.phase, null, size);
    }

    /* 쪽번호·꼬리말 */
    var total = this.pages.length;
    for (var p = 0; p < total; p++) {
      var pg = this.pages[p];
      var ctx = pg.ctx;
      setFont(ctx, FS.foot, 400);
      ctx.fillStyle = '#6B7280';
      ctx.textAlign = 'left';
      var left = 'HSE-JSA' + (this.m.meta && this.m.meta.docNo ? ' · ' + str(this.m.meta.docNo) : '') +
        (this.m.meta && this.m.meta.rev ? ' · Rev ' + str(this.m.meta.rev) : '');
      ctx.fillText(left, MARGIN.left, PH - 14);
      ctx.textAlign = 'right';
      ctx.fillText('Page ' + (p + 1) + ' / ' + total, PW - MARGIN.right, PH - 14);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#000000';
    }
    return this.pages;
  };

  P.canvases = function (model, opts) {
    var layout = new Layout(model, opts);
    var pages = layout.run();
    return pages.map(function (p) { return p.canvas; });
  };

  /* ====================================================================
     최소 PDF 작성기 — 쪽마다 JPEG 하나를 이미지 객체로 넣는다.
     (외부 라이브러리·CDN 없이 Blob 을 만든다)
     ==================================================================== */
  function strBytes(s) {
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xFF;
    return out;
  }
  function b64Bytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function toBase64(dataUrl) {
    var i = dataUrl.indexOf(',');
    return i >= 0 ? dataUrl.slice(i + 1) : dataUrl;
  }

  /* 이미지 여러 장 → PDF 바이트 */
  function buildPdf(pages) {
    var chunks = [];
    var total = 0;
    var offsets = [];          /* 1-based object number → byte offset */
    var objNo = 0;


    function push(data) {
      var b = (typeof data === 'string') ? strBytes(data) : data;
      chunks.push(b);
      total += b.length;
    }
    /* 객체 하나 쓰기 — parts 는 문자열/Uint8Array 조각들 */
    function objParts(parts) {
      objNo++;
      offsets[objNo] = total;
      push(objNo + ' 0 obj\n');
      for (var i = 0; i < parts.length; i++) push(parts[i]);
      push('\nendobj\n');
      return objNo;
    }
    function obj(body) { return objParts([body]); }

    /* 객체 번호 배정: 1=Catalog, 2=Pages, 이후 쪽마다 [Page, Image, Content] */
    var pageIds = [], imageIds = [], contentIds = [];
    var n = pages.length;
    for (var i = 0; i < n; i++) {
      pageIds.push(3 + i * 3);
      imageIds.push(4 + i * 3);
      contentIds.push(5 + i * 3);
    }

    push('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');

    obj('<< /Type /Catalog /Pages 2 0 R >>');

    var kids = pageIds.map(function (id) { return id + ' 0 R'; }).join(' ');
    obj('<< /Type /Pages /Count ' + n + ' /Kids [' + kids + '] >>');

    for (var k = 0; k < n; k++) {
      var pg = pages[k];
      /* Page */
      obj('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PW.toFixed(2) + ' ' + PH.toFixed(2) + '] ' +
        '/Resources << /XObject << /Im0 ' + imageIds[k] + ' 0 R >> /ProcSet [/PDF /ImageC] >> ' +
        '/Contents ' + contentIds[k] + ' 0 R >>');
      /* Image XObject (JPEG) */
      var jpeg = pg.jpeg;
      objParts([
        '<< /Type /XObject /Subtype /Image /Width ' + pg.w + ' /Height ' + pg.h +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpeg.length + ' >>\nstream\n',
        jpeg,
        '\nendstream'
      ]);
      /* Content stream — 이미지를 쪽 전체에 그린다 */
      var content = 'q\n' + PW.toFixed(2) + ' 0 0 ' + PH.toFixed(2) + ' 0 0 cm\n/Im0 Do\nQ\n';
      objParts(['<< /Length ' + content.length + ' >>\nstream\n', content, '\nendstream']);
    }

    /* xref */
    var xrefOffset = total;
    var pad = function (num, len) {
      var s = String(num);
      while (s.length < len) s = '0' + s;
      return s;
    };
    var xref = 'xref\n0 ' + (objNo + 1) + '\n0000000000 65535 f \n';
    for (var o = 1; o <= objNo; o++) xref += pad(offsets[o], 10) + ' 00000 n \n';
    push(xref);
    push('trailer\n<< /Size ' + (objNo + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF\n');

    /* 청크 합치기 */
    var out = new Uint8Array(total);
    var at = 0;
    for (var c = 0; c < chunks.length; c++) {
      out.set(chunks[c], at);
      at += chunks[c].length;
    }
    return out;
  }

  /* ====================================================================
     공개: PDF 만들기
     opts = { scale: 1|2|3, quality: 0..1, jpeg: true, fileName }
     ==================================================================== */
  P.build = function (model, opts) {
    opts = opts || {};
    if (!P.isSupported()) throw new Error('이 브라우저에서는 PDF를 만들 수 없습니다');
    var scale = Math.max(1, Math.min(3, opts.scale || 2));
    var quality = isNum(opts.quality) ? opts.quality : 0.88;

    var layout = new Layout(model, { scale: scale });
    var pages = layout.run();

    var packed = pages.map(function (p) {
      var url = p.canvas.toDataURL('image/jpeg', quality);
      var bytes = b64Bytes(toBase64(url));
      return { jpeg: bytes, w: p.canvas.width, h: p.canvas.height };
    });

    var bytes = buildPdf(packed);
    var blob = new Blob([bytes], { type: 'application/pdf' });
    return {
      blob: blob,
      bytes: bytes,
      pages: pages.length,
      canvases: pages.map(function (p) { return p.canvas; }),
      width: PW,
      height: PH,
      scale: scale,
      name: opts.fileName || 'HSE-JSA.pdf'
    };
  };

  /* 테스트용: PDF 를 base64 로 (UI 노출 없음) */
  P.debugBase64 = function (model, opts) {
    var out = P.build(model, opts);
    var bin = '';
    var b = out.bytes;
    for (var i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
    return { base64: btoa(bin), pages: out.pages, size: b.length };
  };
})();
