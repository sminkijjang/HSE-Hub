/* ============================================================================
   HSE Insight Hub — JSA PDF 생성기 (js/jsa-pdf.js)

   왜 필요한가
   · iPhone Safari / 인앱 브라우저(카카오톡·피클 등 WKWebView)에서 window.print() 는
     아무 일도 하지 않거나 인쇄 시트를 열지 못한다. 버튼이 "무반응"으로 보이던 원인이다.
   · 그래서 브라우저 안에서 A4 양식을 직접 그려(canvas) 진짜 PDF 파일을 만든다.
     네트워크·외부 CDN 없이 동작하고(오프라인·CSP 차단 무관), 한글은 캔버스 글꼴로
     그리므로 글꼴 포함 문제가 없다.

   구성
   1) 레이아웃 — 표준 12열(A~L) 양식을 js/jsa.js 와 같은 열 비율로 그린다.
   2) 쪽 나눔 — 분석표 머리행을 쪽마다 반복하고, 행은 쪽 경계에서 잘리지 않는다.
      한 쪽에 들어가지 않는 초장문 행은 글꼴을 조금 줄여 본 뒤, 그래도 넘치면
      열별 줄을 쪽 높이에 맞춰 나누어 다음 쪽으로 이어 그린다(내용 손실 없음).
   3) 쪽 번호 — 머리행 Page 칸과 꼬리말에 「Page n / N」을 실제 쪽 수로 적는다.
   4) PDF 쓰기 — JPEG 로 그린 쪽 이미지를 PDF 이미지 객체로 넣어 최소 PDF 를 직접 만든다.
   5) 진행 양보 — buildAsync() 는 쪽을 그릴 때마다 UI 스레드에 양보하고,
      시간 제한(기본 45초) 안에 끝나지 않으면 중단한다.
   6) 메모리 — A4 쪽 배율은 기본 1.5배(893×1263px). 쪽 수는 먼저 「그리지 않는 계산
      패스」(dry)로 세고(캔버스 0장), 본 패스에서는 A4 캔버스를 쪽마다 하나만 만들어
      그 쪽을 다 그린 뒤 곧바로 JPEG 로 인코딩하고 width/height=0 으로 비워 참조를
      놓는다. 다음 쪽 캔버스는 그 뒤에 만든다 → 어느 시점에도 동시에 살아 있는 A4 쪽
      캔버스는 1장 이하다. 2배(1190×1684)보다 픽셀 수가 56%라 모바일 WebKit 피크
      메모리가 크게 낮다.

   공개 API
   · JSAPdf.build(model, opts)        → { blob, pages, name?, bytes, scale }  (동기)
   · JSAPdf.buildAsync(model, opts)   → Promise<같은 결과>  (UI 양보·시간 제한)
   · JSAPdf.canvases(model, opts)     → [canvas…]   (테스트·미리보기용)
   · JSAPdf.isSupported()             → 캔버스·Blob 사용 가능 여부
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
  /* 초장문 행에서 줄일 수 있는 가장 작은 본문 크기 */
  var FS_MIN = 6.6;
  /* 한 문서의 최대 쪽 수 — 넘으면 잘못된 모델로 보고 중단한다(무한 루프 방지) */
  var MAX_PAGES = 200;
  /* 분석표 머리행 높이(pt) */
  var HEAD_H = 15;
  /* A4 쪽 렌더 배율 — 1.5 면 893×1263px. 2배(1190×1684)에 비해 캔버스 픽셀 수가 56%로 줄어
     모바일 WebKit 에서 피크 메모리가 크게 낮아지고, 인쇄·화면 가독성은 그대로다(JPEG 0.88). */
  var DEFAULT_SCALE = 1.5;

  /* ---------------------------------------------------------------- 기본 도구 */
  function isNum(n) { return typeof n === 'number' && isFinite(n); }
  function str(s) { return String(s == null ? '' : s); }
  function trim(s) { return str(s).replace(/^\s+|\s+$/g, ''); }
  function trimEnd(s) { return s.replace(/\s+$/g, ''); }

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

  /* 다 쓴 캔버스를 즉시 비운다 — 큰 쪽(2~3배 해상도)을 여러 장 들고 있지 않게 한다 */
  function releaseCanvas(c) {
    if (!c) return;
    try {
      c.width = 0;
      c.height = 0;
    } catch (e) { /* ignore */ }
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
      note: trim(m.note),
      basis: (m.basis === 'text' || m.basis === 'photo') ? m.basis : ''
    };
  }

  /* -------------------------------------------------------------- 페이지 그리기 */
  /* 쪽 수를 세는 「계산 패스」에서 쓰는 빈 컨텍스트 — 실제로 그리지 않는다.
     쪽 나눔 계산은 글자 폭 측정(measure())만 쓰므로 픽셀을 만들 필요가 없다. */
  function noopCtx() {
    var ctx = {
      canvas: null, font: '', fillStyle: '', strokeStyle: '',
      textAlign: 'left', textBaseline: 'alphabetic', lineWidth: 1
    };
    ['save', 'restore', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'stroke', 'fill',
      'fillRect', 'strokeRect', 'clearRect', 'rect', 'clip', 'translate', 'scale',
      'rotate', 'setTransform', 'fillText', 'strokeText'].forEach(function (k) {
      ctx[k] = function () { /* 계산 패스 — 그리지 않는다 */ };
    });
    ctx.measureText = function () { return { width: 0 }; };
    return ctx;
  }

  /* 사용자에게 그대로 보여 줄 수 있는 오류 — code 로 호출부가 안내 문구를 고른다 */
  function layoutError(code, msg) {
    var e = new Error(msg);
    e.code = code;
    return e;
  }

  function Layout(model, opts) {
    this.m = normalize(model);
    this.opts = opts || {};
    this.scale = Math.max(1, Math.min(3, this.opts.scale || DEFAULT_SCALE));
    this.quality = isNum(this.opts.quality) ? this.opts.quality : 0.88;
    this.dry = !!this.opts.dry;         /* 쪽 수만 센다 — A4 캔버스를 만들지 않는다 */
    this.keep = !!this.opts.keep;       /* 캔버스를 그대로 넘긴다(canvases() — 테스트·미리보기) */
    this.total = this.opts.total || 0;  /* 미리 센 쪽 수 — 머리행·꼬리말의 「n / N」용 */
    this.widths = colWidths();
    this.xs = boundaries(this.widths);
    this.pdf = this.opts.pdf !== false; /* false 면 PDF 용 JPEG 인코딩을 하지 않는다(canvases()) */
    this.cancelled = false;  /* 취소·시간 초과로 중단 — finally 에서 캔버스를 즉시 해제한다 */
    this.pages = [];
    this.packed = [];   /* 인코딩해 둔 쪽(JPEG) — 캔버스는 이미 비웠다 */
    this.cur = null;
    this.pageCellRect = null;   /* 머리행 Page 칸 — 쪽 수를 나중에 채운다 */
    this._start();
  }

  Layout.prototype._bodyTop = function () { return MARGIN.top; };
  Layout.prototype._bodyBottom = function () { return PH - MARGIN.bottom; };
  /* 머리행(분석표 제목)까지 그리고 남는 높이 — 「새 쪽에 이 행이 들어가는가」 판단용 */
  Layout.prototype._freshCapacity = function () {
    return this._bodyBottom() - this._bodyTop() - HEAD_H;
  };

  Layout.prototype._start = function () {
    if (this.dry) {
      this.cur = {
        canvas: null, ctx: noopCtx(), y: MARGIN.top, index: this.pages.length,
        jpeg: null, w: 0, h: 0, done: false
      };
    } else {
      var made = newCanvas(PW, PH, this.scale);
      this.cur = {
        canvas: made.canvas, ctx: made.ctx, y: MARGIN.top, index: this.pages.length,
        jpeg: null, w: 0, h: 0, done: false
      };
    }
    this.pages.push(this.cur);
  };

  Layout.prototype._space = function () { return this._bodyBottom() - this.cur.y; };

  /* 쪽 하나를 마무리한다 — 「Page n / N」을 적고 JPEG 로 인코딩한 뒤 캔버스를 즉시 비운다.
     다음 쪽 캔버스는 이 함수가 끝난 뒤(_newPage)에 만들므로, 동시에 살아 있는
     A4 쪽 캔버스는 언제나 1장 이하다. */
  Layout.prototype._finishPage = function () {
    var pg = this.cur;
    if (!pg || pg.done) return;
    pg.done = true;
    if (this.dry) return;                       /* 계산 패스 — 그린 것이 없다 */
    var c = pg.canvas;
    if (!c) return;
    this._flushMerged();          /* 이 쪽의 구분·작업 내용 병합 칸을 먼저 그린다 */
    this._decoratePage(pg, this.total || this.pages.length);
    pg.w = c.width;
    pg.h = c.height;
    /* 인코딩이 실패해도 이 쪽 캔버스는 여기서 반드시 비운다(누수 없음).
       keepCanvases 면 호출부가 캔버스를 넘겨받으므로 살려 둔다. */
    try {
      if (this.pdf) {
        var url = c.toDataURL('image/jpeg', this.quality);
        pg.jpeg = b64Bytes(toBase64(url));
        this.packed.push(pg);
      }
    } finally {
      if (!this.keep) {
        releaseCanvas(c);
        pg.canvas = null;
        pg.ctx = null;
      }
    }
  };

  Layout.prototype._newPage = function (repeatHead) {
    if (this.pages.length >= MAX_PAGES) {
      throw layoutError('TOO_MANY_PAGES',
        'PDF 쪽 수가 너무 많습니다(최대 ' + MAX_PAGES + '쪽) — 문서가 너무 깁니다');
    }
    this._finishPage();      /* 이 쪽을 인코딩·해제한 뒤에 다음 쪽 캔버스를 만든다 */
    this._start();
    if (repeatHead) this._analysisHead();
  };

  /* --- 상단 블록: 제목·메타·작업명·기본정보 6항목 (1쪽에만) ---
     칸 높이를 고정값으로 두지 않고, 먼저 글줄(줄바꿈 결과)을 계산한 뒤 그 줄 수에서
     칸 높이를 정한다. 값이 길어 줄이 늘면 칸도 함께 늘어나므로
     ① 제목·Date·Doc. No.·Revision·Page, ② 작업명, ③ 기본정보 라벨/값,
     ④ 승인 상태 띠의 글자가 칸 밖으로 잘리지 않는다.
     계산(①~④)과 그리기를 나누어, 한 쪽 높이를 넘는 극단적인 길이는 조용히 자르지 않고
     code='HEADER_TOO_LONG' 오류로 알린다(호출부가 사용자 안내로 바꾼다). */
  Layout.prototype._header = function () {
    var ctx = this.cur.ctx, xs = this.xs;
    var w = xs[12] - xs[0];
    var kx = xs[10], kw = xs[11] - xs[10];
    var lx = xs[11], lw = xs[12] - xs[11];
    var titleW = xs[10] - xs[0];
    var taskLabelW = xs[3] - xs[0];
    var taskValW = xs[10] - xs[3];
    var m = this.m.meta || {};
    var PADV = 2.8;                       /* 칸 위·아래 여백(pt) */
    var MIN_ROW = 13;                     /* 메타 칸 최소 높이 */
    var GAP = 5;                          /* 메타 블록 아래 여백 */
    var FOOT_GAP = 6;                     /* 기본정보 아래 여백 */

    /* 글줄 수 → 칸 높이 */
    function cellH(nLines, size, minH) {
      return Math.max(minH || MIN_ROW, Math.max(1, nLines) * size * LINE + PADV * 2);
    }
    /* 라벨 + 값(둘 중 긴 쪽)으로 메타 한 줄 높이 */
    function metaRow(label, value, valSize) {
      var lab = wrapText(label, kw - 8, FS.td);
      var val = value ? wrapText(value, lw - 10, valSize || FS.td) : [];
      return { lab: lab, val: val, h: cellH(Math.max(lab.length, val.length), valSize || FS.td) };
    }

    /* ---------- ① 승인 상태 띠 (있을 때만) — 길면 줄을 바꾸고 띠 높이를 늘린다 */
    var stampLines = [];
    if (this.m.stamp) {
      var s = this.m.stamp;
      var stxt = '승인 상태  ' + str(s.label || '') + (s.by ? '   ' + str(s.by) : '') + (s.at ? ' · ' + str(s.at) : '');
      stampLines = wrapText(stxt, w - 12, FS.stamp, 700);
    }
    var stampH = stampLines.length ? Math.max(14, stampLines.length * FS.stamp * LINE + PADV * 2 + 1) : 0;

    /* ---------- ② 제목 + Date / Doc. No. — 오른쪽 두 칸 높이의 합에 제목 칸을 맞춘다 */
    var rDate = metaRow('Date', str(m.date));
    var rDoc = metaRow('Doc. No.', str(m.docNo));
    var titleLines = wrapText(str(this.m.title || '위험성평가 (JSA)'), titleW - 12, FS.title, 900);
    var titleNeed = titleLines.length * FS.title * LINE + PADV * 2 + 2;
    var pairH = Math.max(titleNeed, rDate.h + rDoc.h);
    var extra1 = pairH - (rDate.h + rDoc.h);      /* 제목이 더 크면 두 칸에 나눠 늘린다 */
    if (extra1 > 0) { rDate.h += extra1 / 2; rDoc.h += extra1 / 2; }

    /* ---------- ③ 작업명 + Revision No. / Page — 작업명이 길면 왼쪽 칸이 늘고 오른쪽도 같이 늘어난다 */
    var rRev = metaRow('Revision No.', str(m.rev || '0'));
    var rPage = metaRow('Page', '');
    var taskLabelLines = wrapText('작 업 명', taskLabelW - 10, FS.task, 700);
    var taskLines = wrapText(this.m.taskName, taskValW - 12, FS.task, 700);
    var taskNeed = Math.max(taskLines.length, taskLabelLines.length) * FS.task * LINE + PADV * 2 + 2;
    var pair2H = Math.max(taskNeed, rRev.h + rPage.h);
    var extra2 = pair2H - (rRev.h + rPage.h);
    if (extra2 > 0) { rRev.h += extra2 / 2; rPage.h += extra2 / 2; }

    /* ---------- ④ 기본정보 6항목 — 라벨·값 모두 줄바꿈하고 칸 높이를 줄 수에 맞춘다.
       아주 긴 문서(작업개요 등)로 머리글이 넘칠 것 같으면 항목 글자를 단계적으로 줄여 본다. */
    var items = Array.isArray(this.m.items) ? this.m.items : [];
    var bodyLimit = this._bodyBottom() - HEAD_H - 42;   /* 분석표 머리행 + 최소 1행은 남긴다 */
    /* 기본정보 앞까지의 높이(제목·메타·작업명·승인 띠) */
    var headH = MARGIN.top + (stampH ? stampH + 3 : 0) + pairH + pair2H + GAP + FOOT_GAP;
    var itemSize = FS.item, layout = [], itemsH = 0, pass = 0;

    for (pass = 0; pass < 9; pass++) {
      layout = [];
      itemsH = 0;
      for (var i = 0; i < items.length; i++) {
        var it = items[i] || {};
        var labelCols = it.labelCols || [0, 2];   /* 0-based 열 인덱스 */
        var valCols = it.valCols || [3, 11];
        var x1 = xs[labelCols[0]], wl = xs[labelCols[1] + 1] - x1;
        var x2 = xs[valCols[0]], wv = xs[valCols[1] + 1] - x2;
        var label = trim(str(it.no) + ' ' + str(it.label));
        var labelSize = itemSize;
        var labelLines = wrapText(label, wl - 12, labelSize, 700);
        /* 라벨이 두 줄로 넘어가면 조금만 줄여 한 줄에 넣는다(예: 「4. 개인보호구 및 안전장비」)
           — 라벨 칸 너비가 다른 항목과 같아도 이름이 잘리거나 어색하게 접히지 않는다 */
        if (labelLines.length > 1) {
          var minLabel = Math.max(7.2, Math.round(itemSize * 0.8 * 10) / 10);
          for (var ls = Math.round((itemSize - 0.2) * 10) / 10; ls >= minLabel; ls = Math.round((ls - 0.2) * 10) / 10) {
            var tryLines = wrapText(label, wl - 12, ls, 700);
            if (tryLines.length === 1) { labelLines = tryLines; labelSize = ls; break; }
          }
        }
        var val = trim(it.value);
        var valLines = val ? wrapText(': ' + val, wv - 12, itemSize) : [];
        var spanRows = it.span || 2;
        var h = Math.max(spanRows * 11,
          Math.max(labelLines.length, valLines.length) * itemSize * LINE + PADV * 2 + 1);
        layout.push({ x1: x1, wl: wl, x2: x2, wv: wv, h: h, labelLines: labelLines, labelSize: labelSize, valLines: valLines });
        itemsH += h;
      }
      if (headH + itemsH <= bodyLimit) break;
      if (itemSize <= FS_MIN) break;
      itemSize = Math.max(FS_MIN, Math.round((itemSize - 0.5) * 10) / 10);
    }

    /* ---------- 검증 — 한 쪽에 담을 수 없으면 무음 잘림·겹침 대신 명시적 오류 */
    if (headH + itemsH > bodyLimit) {
      throw layoutError('HEADER_TOO_LONG',
        '머리글·작업명·문서번호·승인 띠가 너무 길어 A4 한 쪽에 담을 수 없습니다(필요 ' +
        Math.round(headH - MARGIN.top + itemsH) + 'pt > 여유 ' + Math.round(bodyLimit - MARGIN.top) + 'pt). ' +
        '작업명·기본정보·문서번호 길이를 줄여 주세요.');
    }

    /* ---------- 그리기 — 위에서 계산한 값 그대로(넘치는 줄이 없다) */
    var y = this.cur.y;
    if (stampLines.length) {
      cellBox(ctx, xs[0], y, w, stampH, LW_MED);
      drawLines(ctx, stampLines, xs[0], y, w, stampH, { size: FS.stamp, weight: 700, valign: 'middle', padX: 6 });
      y += stampH + 3;
    }

    /* ① 왼쪽 제목 + 오른쪽 Date / Doc. No. */
    var top = y;
    cellBox(ctx, xs[0], top, titleW, pairH, LW_MED);
    drawLines(ctx, titleLines, xs[0], top, titleW, pairH,
      { size: FS.title, weight: 900, align: 'center', valign: 'middle' });

    var yy = top;
    cellBox(ctx, kx, yy, kw, rDate.h, LW_THIN);
    drawLines(ctx, rDate.lab, kx, yy, kw, rDate.h, { size: FS.td, align: 'center', valign: 'middle' });
    cellBox(ctx, lx, yy, lw, rDate.h, LW_THIN);
    if (rDate.val.length) drawLines(ctx, rDate.val, lx, yy, lw, rDate.h, { size: FS.td, valign: 'middle' });

    yy += rDate.h;
    cellBox(ctx, kx, yy, kw, rDoc.h, LW_THIN);
    drawLines(ctx, rDoc.lab, kx, yy, kw, rDoc.h, { size: FS.td, align: 'center', valign: 'middle' });
    cellBox(ctx, lx, yy, lw, rDoc.h, LW_THIN);
    if (rDoc.val.length) drawLines(ctx, rDoc.val, lx, yy, lw, rDoc.h, { size: FS.td, valign: 'middle' });

    /* ② 작업명 + Revision No. / Page */
    y = top + pairH;
    cellBox(ctx, xs[0], y, taskLabelW, pair2H, LW_THIN);
    drawLines(ctx, taskLabelLines, xs[0], y, taskLabelW, pair2H,
      { size: FS.task, weight: 700, align: 'center', valign: 'middle' });
    cellBox(ctx, xs[3], y, taskValW, pair2H, LW_THIN);
    if (taskLines.length) drawLines(ctx, taskLines, xs[3], y, taskValW, pair2H,
      { size: FS.task, weight: 700, valign: 'middle' });

    cellBox(ctx, kx, y, kw, rRev.h, LW_THIN);
    drawLines(ctx, rRev.lab, kx, y, kw, rRev.h, { size: FS.td, align: 'center', valign: 'middle' });
    cellBox(ctx, lx, y, lw, rRev.h, LW_THIN);
    if (rRev.val.length) drawLines(ctx, rRev.val, lx, y, lw, rRev.h, { size: FS.td, valign: 'middle' });

    cellBox(ctx, kx, y + rRev.h, kw, rPage.h, LW_THIN);
    drawLines(ctx, rPage.lab, kx, y + rRev.h, kw, rPage.h, { size: FS.td, align: 'center', valign: 'middle' });
    cellBox(ctx, lx, y + rRev.h, lw, rPage.h, LW_THIN);
    /* 값은 쪽 수를 다 센 뒤 _decoratePage() 에서 「1 / N」으로 채운다 */
    this.pageCellRect = { x: lx, y: y + rRev.h, w: lw, h: rPage.h };

    /* ③ 여백 (테두리 없음) */
    y += pair2H + GAP;

    /* ④ 기본정보 6항목 */
    for (var k = 0; k < layout.length; k++) {
      var L = layout[k];
      cellBox(ctx, L.x1, y, L.wl, L.h, LW_THIN);
      drawLines(ctx, L.labelLines, L.x1, y, L.wl, L.h, { size: L.labelSize || itemSize, weight: 700, valign: 'middle', padX: 5 });
      cellBox(ctx, L.x2, y, L.wv, L.h, LW_THIN);
      if (L.valLines.length) drawLines(ctx, L.valLines, L.x2, y, L.wv, L.h, { size: itemSize, valign: 'middle', padX: 5 });
      y += L.h;
    }

    this.cur.y = y + FOOT_GAP;
  };

  /* --- 분석표 머리행 (쪽마다 반복) --- */
  Layout.prototype._analysisHead = function () {
    var ctx = this.cur.ctx, xs = this.xs, y = this.cur.y;
    var h = HEAD_H;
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

  /* ---------------------------------------- 행: 위험요소 쌍 · 병합 칸 계산 */
  /* 한 행(작업 내용)이 위험 요소·안전 대책을 여러 쌍 담는다. 예전 문서처럼
     hazard/measure 한 쌍만 있는 행도 그대로 한 쌍으로 읽는다. */
  function modelHazards(r) {
    var out = [];
    if (r && Array.isArray(r.hazards)) {
      for (var i = 0; i < r.hazards.length; i++) {
        var h = r.hazards[i];
        if (!h) continue;
        var hz = trim(h.hazard), ms = trim(h.measure);
        if (!hz && !ms) continue;
        out.push({ hazard: hz, measure: ms });
      }
    }
    if (!out.length) out.push({ hazard: trim(r && r.hazard), measure: trim(r && r.measure) });
    return out;
  }

  /* 문서 → 그리기 단위: [{ phase, blocks: [{ task, evidence, hazards:[{hazard,measure}] }] }] */
  Layout.prototype._groups = function () {
    var phases = this.m.phases || [], out = [];
    for (var pi = 0; pi < phases.length; pi++) {
      var ph = phases[pi] || {};
      var rs = (Array.isArray(ph.rows) ? ph.rows : []).filter(function (r) {
        if (!r) return false;
        if (trim(r.task) || trim(r.evidence)) return true;
        return modelHazards(r).some(function (h) { return h.hazard || h.measure; });
      });
      if (!rs.length) rs = [{ task: '', hazard: '', measure: '', evidence: '' }];
      var blocks = rs.map(function (r) {
        return { task: trim(r.task), evidence: trim(r.evidence), hazards: modelHazards(r) };
      });
      out.push({ phase: str(ph.phase), blocks: blocks });
    }
    return out;
  };

  /* 작업 행 하나의 줄 묶음 — 위험요소 쌍마다 한 줄 묶음.
     작업 내용 칸은 쌍들을 합친 높이를 쓰고, 글자가 더 길면 마지막 쌍에 높이를 더한다. */
  Layout.prototype._blockLines = function (b, size) {
    var xs = this.xs, s = size || FS.td, lh = s * LINE, padY = 2.2;
    var taskW = xs[6] - xs[3] - 6, hazW = xs[10] - xs[6] - 6, meaW = xs[12] - xs[10] - 6;
    var task = wrapText(b.task, taskW, s);
    var ev = trim(b.evidence) ? wrapText('근거: ' + b.evidence, taskW, FS.ev) : [];
    var taskH = task.length * lh + ev.length * FS.ev * LINE + padY * 2 + (ev.length ? 1.5 : 0);
    var pairs = (b.hazards && b.hazards.length ? b.hazards : [{ hazard: '', measure: '' }]).map(function (h) {
      var hl = wrapText(h.hazard, hazW, s);
      var ml = wrapText(h.measure, meaW, s);
      var hh = Math.max(1, hl.length) * lh + padY * 2;
      var mh = Math.max(1, ml.length) * lh + padY * 2;
      return { haz: hl, mea: ml, h: Math.max(hh, mh) };
    });
    var sum = pairs.reduce(function (n, p) { return n + p.h; }, 0);
    if (taskH > sum) pairs[pairs.length - 1].h += taskH - sum;
    return { task: task, ev: ev, pairs: pairs, h: Math.max(taskH, sum) };
  };

  /* 위험 요소·안전 대책 한 쌍(=한 줄) 그리기 */
  Layout.prototype._drawPair = function (haz, mea, y, h, size) {
    var ctx = this.cur.ctx, xs = this.xs, s = size || FS.td, padY = 2.2;
    /* A: 왼쪽 여백 열 — 가로선 없이 세로선만 이어 그린다(사다리 칸 방지) */
    cellBox(ctx, xs[0], y, xs[1] - xs[0], h, LW_THIN, { t: 0, b: 0, l: 1, r: 1 });
    cellBox(ctx, xs[6], y, xs[10] - xs[6], h, LW_THIN);
    drawLines(ctx, haz && haz.length ? haz : [''], xs[6], y, xs[10] - xs[6], h, { size: s, padY: padY });
    cellBox(ctx, xs[10], y, xs[12] - xs[10], h, LW_THIN);
    drawLines(ctx, mea && mea.length ? mea : [''], xs[10], y, xs[12] - xs[10], h, { size: s, padY: padY });
  };

  /* 한 쌍의 남은 줄을 쪽에 남은 높이에 맞춰 자른다 — 내용 손실 없이 다음 쪽으로 넘긴다 */
  function splitPair(haz, mea, cap, size) {
    var s = size || FS.td, lh = s * LINE, padY = 2.2;
    var n = Math.floor((cap - padY * 2) / lh);
    if (n < 1) return null;
    var nh = Math.min(haz.length, n);
    var nm = Math.min(mea.length, n);
    var hazRest = haz.slice(nh), meaRest = mea.slice(nm);
    return {
      haz: haz.slice(0, nh), mea: mea.slice(0, nm),
      hazRest: hazRest, meaRest: meaRest,
      h: Math.min(cap, Math.max(nh || 1, nm || 1) * lh + padY * 2),
      /* 남은 줄의 높이 — 다음 조각의 높이 계산에 쓴다 */
      restH: Math.max(1, hazRest.length || 0, meaRest.length || 0) * lh + padY * 2
    };
  }

  /* --- 병합 칸(구분 · 작업 내용) ---
     구분 칸은 단계 전체를, 작업 내용 칸은 그 행의 위험요소 쌍 전체를 한 칸으로 덮는다.
     쪽이 나뉘면 쪽마다 조각을 그려, 안쪽 가로선이 생기지 않게 한다. */
  Layout.prototype._pageMerged = function () {
    if (!this.cur.merged) this.cur.merged = { phases: [], tasks: [] };
    var m = this.cur.merged;
    if (!Array.isArray(m.phases)) m.phases = m.phase ? [m.phase] : [];   /* 이전 모양과 호환 */
    if (!Array.isArray(m.tasks)) m.tasks = [];
    return m;
  };

  /* 지금 그리고 있는 단계 칸 — 쪽이 나뉘면 쪽마다 새로 연다 */
  Layout.prototype._openPhase = function (text) {
    this.openPhase = true;
    var m = this._pageMerged();
    this.curPhase = { y0: this.cur.y, y1: this.cur.y, text: text || '', needH: 0 };
    if (text) {
      /* 단계 이름이 길면 그만큼 첫 행을 키워 글자가 잘리지 않게 한다 */
      var lines = wrapText(text, this.xs[3] - this.xs[1] - 6, FS.td, 700);
      this.curPhase.needH = Math.max(1, lines.length) * FS.td * LINE + 6;
    }
    m.phases.push(this.curPhase);
  };

  Layout.prototype._closePhase = function () {
    if (this.curPhase) this.curPhase.y1 = this.cur.y;
    this.curPhase = null;
    this.openPhase = false;
  };

  /* 이 쪽을 마무리하기 직전에 병합 칸을 그린다(칸 안쪽에 다른 가로선이 없다) */
  Layout.prototype._flushMerged = function () {
    var ctx = this.cur.ctx, xs = this.xs, m = this.cur.merged;
    if (!ctx || !m) return;
    var phases = m.phases || (m.phase ? [m.phase] : []);
    /* 이 쪽에서 아직 열려 있는 단계 칸은 이 쪽 끝까지만 덮는다 */
    if (this.openPhase && this.curPhase && this.curPhase.y1 < this.cur.y) this.curPhase.y1 = this.cur.y;
    for (var p = 0; p < phases.length; p++) {
      var pg = phases[p];
      var h = pg.y1 - pg.y0;
      if (h <= 0.4) continue;
      cellBox(ctx, xs[1], pg.y0, xs[3] - xs[1], h, LW_THIN);
      if (pg.text) {
        drawLines(ctx, wrapText(pg.text, xs[3] - xs[1] - 6, FS.td, 700),
          xs[1], pg.y0, xs[3] - xs[1], h, { size: FS.td, weight: 700, padX: 3, padY: 3 });
      } else {
        /* 앞 쪽에서 이어지는 단계 — 단계 이름은 첫 쪽에만 있고, 여기엔 작은 표시만 */
        drawLines(ctx, ['↳ 계속'], xs[1], pg.y0, xs[3] - xs[1], h,
          { size: FS.ev, weight: 700, color: '#6B7280', padX: 3, padY: 2.5 });
      }
    }
    for (var i = 0; i < m.tasks.length; i++) {
      var t = m.tasks[i];
      var th = (t.y1 || t.y0) - t.y0;
      if (th <= 0.4) continue;
      cellBox(ctx, xs[3], t.y0, xs[6] - xs[3], th, LW_THIN);
      if (t.lines && t.lines.length) {
        drawLines(ctx, t.lines, xs[3], t.y0, xs[6] - xs[3], th, { size: t.size || FS.td, top: t.y0 + 2.2 });
      }
      if (t.ev && t.ev.length) {
        drawLines(ctx, t.ev, xs[3], t.y0, xs[6] - xs[3], th,
          { size: FS.ev, color: '#4B5563', padX: 3, top: t.y0 + 2.2 + (t.lines ? t.lines.length * (t.size || FS.td) * LINE : 0) + 1.5 });
      }
    }
    this.cur.merged = { phases: [], tasks: [] };
  };

  /* 새 쪽을 열고, 단계 칸이 이어지고 있으면 이어지는 칸을 연다 */
  Layout.prototype._newPagePhase = function () {
    /* The phase may have been opened immediately before a page break without
       any rows yet. Repeat its real label on every page; never replace a new
       phase with a generic '계속' marker. */
    var phaseLabel = this.openPhase && this.curPhase ? this.curPhase.text : '';
    var wasOpen = this.openPhase;
    this._newPage(true);
    if (wasOpen) this._openPhase(phaseLabel);
  };

  /* ------------------------------------------------------- 쪽 번호·꼬리말 채우기 */
  /* 쪽 하나에만 쪽 번호·꼬리말을 적는다 — 쪽을 마무리(인코딩)하기 직전에 호출된다.
     극단적으로 긴 문서번호도 꼬리말에서 겹치지 않도록, 남은 폭을 넘으면
     픽셀을 넘기지 않고 fillText 의 maxWidth 로 가로만 압축해 전부 보이게 한다. */
  Layout.prototype._decoratePage = function (pg, total) {
    var ctx = pg.ctx;
    if (!ctx) return;

    /* 1쪽 머리행의 Page 칸 — 실제 쪽 수로 다시 적는다(Page 1 고정 방지) */
    if (pg.index === 0 && this.pageCellRect) {
      var r = this.pageCellRect;
      ctx.save();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(r.x + 0.8, r.y + 0.8, r.w - 1.6, r.h - 1.6);
      ctx.restore();
      drawLines(ctx, ['1 / ' + total], r.x, r.y, r.w, r.h, { size: FS.td, valign: 'middle' });
    }

    /* 꼬리말 — 쪽마다 「Page n / N」 */
    var pageLabel = 'Page ' + (pg.index + 1) + ' / ' + total;
    setFont(ctx, FS.foot, 400);
    var pageW = ctx.measureText ? ctx.measureText(pageLabel).width : 0;
    var lineW = PW - MARGIN.left - MARGIN.right;
    var leftMax = Math.max(20, lineW - pageW - 10);
    ctx.fillStyle = '#6B7280';
    ctx.textAlign = 'left';
    var left = 'HSE-JSA' + (this.m.meta && this.m.meta.docNo ? ' · ' + str(this.m.meta.docNo) : '') +
      (this.m.meta && this.m.meta.rev ? ' · Rev ' + str(this.m.meta.rev) : '') +
      (this.m.basis === 'text' ? ' · 사진 제외(텍스트 기반)' : '');
    ctx.fillText(left, MARGIN.left, PH - 14, leftMax);   /* 넘치면 가로만 압축 — 글자 손실 없음 */
    ctx.textAlign = 'right';
    ctx.fillText(pageLabel, PW - MARGIN.right, PH - 14);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#000000';
  };

  /* --- 전체 조립 (제너레이터) ---
     쪽을 그리는 도중 yield 로 UI 스레드에 양보할 수 있게 제너레이터로 만든다.
     run() 은 끝까지 한 번에, runAsync() 는 몇 행마다 한 프레임씩 쉬어 간다. */
  Layout.prototype.rowGen = function* () {
    /* 취소(gen.return)로 중단되면 그 자리에서 그리던 쪽 캔버스를 즉시 해제한다 —
       시간 초과·새 요청 직후에도 이전 생성 루프의 캔버스가 남지 않는다. */
    try {
      yield* this._rows();
    } finally {
      if (this.cancelled) releaseLayout(this);
    }
  };

  /* 쪽을 그리는 본체(제너레이터) — 취소·해제는 rowGen 의 try/finally 가 맡는다 */
  Layout.prototype._rows = function* () {
    this._header();
    this._analysisHead();
    this.cur.merged = { phases: [], tasks: [] };
    this.curPhase = null;
    this.openPhase = false;

    var groups = this._groups();
    var freshCap = this._freshCapacity();
    var step = 0;

    for (var gi = 0; gi < groups.length; gi++) {
      var grp = groups[gi];
      /* 페이지 위쪽에 몇 줄짜리 공간만 남았으면 단계 제목부터 새 쪽에서 시작한다 */
      if (this._bodyBottom() - this.cur.y < Math.min(freshCap, HEAD_H * 2)) this._newPagePhase();
      this._openPhase(grp.phase);

      for (var bi = 0; bi < grp.blocks.length; bi++) {
        var block = grp.blocks[bi];
        var size = FS.td;
        var L = this._blockLines(block, size);

        /* 새 쪽에도 안 들어가는 행은 글꼴을 조금 줄여 본다(최소 6.6pt).
           그래도 넘치면 아래에서 쪽 높이에 맞춰 나눠 그린다. */
        var shrink = 0;
        while (L.h > freshCap && L.h <= freshCap * 1.5 && size > FS_MIN && shrink++ < 6) {
          size = Math.round((size - 0.6) * 10) / 10;
          if (size < FS_MIN) size = FS_MIN;
          L = this._blockLines(block, size);
        }

        var lh = size * LINE, padY = 2.2;
        /* 단계 첫 행이면 단계 이름 높이를 확보한다(구분 칸에서 글자가 잘리지 않게) */
        if (bi === 0 && this.curPhase && this.curPhase.needH > L.h && L.pairs.length) {
          L.pairs[L.pairs.length - 1].h += this.curPhase.needH - L.h;
          L.h = this.curPhase.needH;
        }
        /* 새 쪽에 들어가는 행은 쪽 경계에서 자르지 않고 통째로 새 쪽에서 시작한다(행 끊김 방지).
           새 쪽에도 안 들어가는 초장문 행만 아래에서 나눠 그린다. */
        if (L.h <= freshCap && this.cur.y + L.h > this._bodyBottom() - 1) this._newPagePhase();
        var taskQ = L.task.slice(), evQ = L.ev.slice();
        var pairs = L.pairs;
        var pi = 0;
        var hazRest = pairs[0].haz.slice(), meaRest = pairs[0].mea.slice();
        var fullPair = true;   /* 지금 쌍이 아직 잘리지 않았는지 — 잘리면 남은 줄로 높이를 잰다 */

        /* 이 행에서 아직 그리지 않은 높이 — 남은 쌍들의 높이 합과 남은 작업 내용 줄 중 큰 쪽 */
        function remainingH() {
          var h = 0;
          if (pi < pairs.length) {
            h = fullPair ? pairs[pi].h : Math.max(1, hazRest.length, meaRest.length) * lh + padY * 2;
            for (var k = pi + 1; k < pairs.length; k++) h += pairs[k].h;
          }
          /* 작업 줄이 이미 소진되고 근거만 남은 continuation 에서는 Math.max(1,…) 로 유령 작업 줄을
             더하지 않는다 — 그 1줄만큼 tunnel 이 실제 내용보다 커져 merged 작업 칸 테두리가
             커서(cur.y) 아래로 내려가 한계 note 첫 글자를 가로지르게 되었다(D10 잔여). */
          var taskNeed = (taskQ.length || evQ.length)
            ? taskQ.length * lh + evQ.length * FS.ev * LINE + padY * 2 + (evQ.length ? 1.5 : 0)
            : 0;
          return Math.max(h, taskNeed);
        }

        /* 이 행이 끝날 때까지 — 쪽이 모자라면 나눠 그린다 */
        while (pi < pairs.length || taskQ.length || evQ.length) {
          if (++step > MAX_PAGES * 400) throw new Error('행 나눔이 끝나지 않습니다(내용 확인 필요)');

          var avail = this._bodyBottom() - this.cur.y;
          /* 쪽 아래에 한 줄도 못 넣으면 새 쪽에서 시작한다 */
          if (avail < lh + padY * 2 + 0.5) {
            this._newPagePhase();
            avail = this._bodyBottom() - this.cur.y;
            if (avail < lh + padY * 2 + 0.5) throw layoutError('TOO_MANY_PAGES', '한 쪽에 한 줄도 들어가지 않습니다');
          }

          var remH = remainingH();

          var segY0 = this.cur.y;
          var tunnel = Math.min(remH, avail);
          var room = Math.max(0, tunnel - padY * 2);
          var nTask = Math.min(taskQ.length, Math.floor(room / lh));
          var nEv = Math.min(evQ.length, Math.floor((room - nTask * lh) / (FS.ev * LINE)));

          /* 작업 내용 칸 — 이 조각에 들어가는 만큼만 줄을 그린다(남은 줄은 다음 쪽으로) */
          var segTask = {
            y0: segY0, y1: segY0 + tunnel, size: size,
            lines: taskQ.splice(0, nTask), ev: evQ.splice(0, nEv)
          };
          this._pageMerged().tasks.push(segTask);

          /* 위험 요소·안전 대책 쌍 — 이 조각에 들어가는 만큼 */
          var y = segY0, end = segY0 + tunnel;
          while (pi < pairs.length && end - y > 0.2) {
            var room2 = end - y;
            var pairH = fullPair && pairs[pi]
              ? pairs[pi].h
              : Math.max(1, hazRest.length, meaRest.length) * lh + padY * 2;
            if (pairH <= room2 + 0.05) {
              this._drawPair(hazRest, meaRest, y, pairH, size);
              y += pairH; pi++;
              fullPair = true;
              if (pi < pairs.length) { hazRest = pairs[pi].haz.slice(); meaRest = pairs[pi].mea.slice(); }
              continue;
            }
            /* 이 쪽에 남은 만큼만 줄을 나눠 그리고 나머지는 다음 쪽으로 */
            var fit = splitPair(hazRest, meaRest, room2, size);
            if (!fit) break;
            this._drawPair(fit.haz, fit.mea, y, fit.h, size);
            y += fit.h;
            if (!fit.hazRest.length && !fit.meaRest.length) {
              pi++;
              fullPair = true;
              if (pi < pairs.length) { hazRest = pairs[pi].haz.slice(); meaRest = pairs[pi].mea.slice(); }
            } else {
              hazRest = fit.hazRest; meaRest = fit.meaRest; fullPair = false;
            }
            break;
          }
          /* 작업·근거만 남은 조각(위험·대책 쌍이 이미 소진된 continuation)은 y 가 segY0 그대로라
             cur.y 가 늘지 않는다 → 실제로 그린 작업·근거 줄 높이만큼 커서를 내려,
             마지막 경계선과 한계/주의 note 가 내용 위에 겹치지 않게 한다. */
          var taskLinesH = (nTask > 0 || nEv > 0)
            ? (nTask * lh + nEv * FS.ev * LINE + padY * 2 + (nEv ? 1.5 : 0))
            : 0;
          var usedBottom = Math.max(y, segY0 + Math.min(tunnel, taskLinesH));
          /* 불변식: 병합 작업 칸의 아래 테두리(segTask.y1)와 커서(cur.y)가 같은 실제 세그먼트
             끝을 가리킨다. 나중에 _flushMerged 가 이 y1 로 선을 그리므로, 여기서 맞추지 않으면
             이 쪽 아래에 이어 그리는 한계 note 상자·첫 글자가 표 하단 테두리와 겹친다. */
          segTask.y1 = usedBottom;
          this.cur.y = usedBottom;
          yield step;

          if (pi >= pairs.length && !taskQ.length && !evQ.length) break;
          /* 아직 남았으면 이 쪽은 가득 찼다 — 다음 쪽에서 이어 그린다 */
          this._newPagePhase();
        }
      }
      this._closePhase();
    }

    /* 분석 한계·미확인 사유 상자 — 행 아래에 그린다 */
    this._drawLimitsNote();
    var ctx = this.cur.ctx, xs = this.xs;
    if (ctx) {
      ctx.save();
      ctx.lineWidth = LW_THIN;
      ctx.strokeStyle = '#000000';
      ctx.beginPath();
      ctx.moveTo(xs[0], this.cur.y);
      ctx.lineTo(xs[1], this.cur.y);
      ctx.stroke();
      ctx.restore();
    }
    this._finishPage();
  };

  /* 분석 한계·부분 결과·미확인 사유 (리뷰 2·4) — 표 아래에 같은 문구를 적는다 */
  Layout.prototype._drawLimitsNote = function () {
    var note = trim(this.m.note);
    if (!note) return;
    var xs = this.xs;
    var w = xs[12] - xs[0];
    var all = wrapText('※ ' + note, w - 10, FS.ev, 400);
    var lh = FS.ev * LINE;
    var PAD_BOX = 8;
    var i = 0;
    /* 장문 한계 note — 쪽에 들어가는 만큼씩 상자로 나눠 그린다(글자 축소·생략 없음).
       각 조각은 모든 표 내용이 끝난 커서 아래에서 시작하고, 쪽을 넘치면 새 쪽(머리행 반복)에서 이어 그린다. */
    while (i < all.length) {
      var room = this._bodyBottom() - this.cur.y - 6 - PAD_BOX;
      var cap = Math.floor(room / lh);
      if (cap < 1) {
        if (this.cur.y > MARGIN.top + 1) { this._newPage(true); continue; }
        cap = 1;   /* 빈 쪽에서도 한 줄은 그린다 */
      }
      var seg = all.slice(i, i + cap);
      var boxH = seg.length * lh + PAD_BOX;
      var y = this.cur.y + 5;
      if (y + boxH > this._bodyBottom() + 0.5 && this.cur.y > MARGIN.top + 1) { this._newPage(true); continue; }
      cellBox(this.cur.ctx, xs[0], y, w, boxH, LW_THIN);
      drawLines(this.cur.ctx, seg, xs[0], y, w, boxH, { size: FS.ev, padX: 4, top: y + 2.5 });
      this.cur.y = y + boxH;
      i += seg.length;
      if (i < all.length) this._newPage(true);
    }
  };

  /* 동기 실행 */
  Layout.prototype.run = function () {
    var gen = this.rowGen();
    while (!gen.next().done) { /* 끝까지 */ }
    return this.pages;
  };

  /* ----------------------------------------------------------- UI 양보·시간 제한 */
  function yieldUI() {
    return new Promise(function (resolve) {
      var done = false;
      function fin() { if (done) return; done = true; resolve(); }
      try {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fin);
      } catch (e) { /* ignore */ }
      setTimeout(fin, 16);   /* 백그라운드 탭에서 rAF 가 멈춰도 진행되게 */
    });
  }

  /* 제너레이터를 every 번마다 한 프레임 쉬면서 끝까지 진행한다(무한 대기는 없음).
     isDone 이 true 면(취소·시간 초과) 더 그리지 않고 제너레이터를 끝낸다. */
  function drainAsync(gen, every, isDone) {
    return new Promise(function (resolve, reject) {
      var n = 0;
      function pump() {
        if (isDone && isDone()) {
          try { gen.return(undefined); } catch (e) { /* 이미 끝남 */ }
          resolve();
          return;
        }
        try {
          while (true) {
            var step = gen.next();
            if (step.done) { resolve(); return; }
            if (++n >= every) { n = 0; break; }
          }
        } catch (e) { reject(e); return; }
        yieldUI().then(pump, reject);
      }
      pump();
    });
  }

  /* 쪽 수 먼저 세기 — 그리지 않는 계산 패스(캔버스 0장). 쪽 나눔은 글자 폭 측정만
     쓰므로 본 패스와 똑같은 쪽 수가 나온다. 이 값으로 「n / N」을 그린다. */
  function countPages(model) {
    var dry = new Layout(model, { dry: true });
    dry.run();
    return dry.pages.length;
  }

  /* 캔버스를 그대로 돌려준다(테스트·미리보기용). 쪽마다 A4 캔버스가 살아 있으므로
     PDF 생성 경로(build/buildAsync)와 달리 메모리를 많이 쓴다. */
  /* 페이지 수만 계산(그리지 않는 dry 패스) — 인쇄 HTML 헤더의 「1 / N」 표시용 */
  P.pageCount = function (model) {
    try { return countPages(model); } catch (e) { return 0; }
  };
  /* 표 열 경계(pt) — 레이아웃 검증(작업 칸 테두리·한계 note 겹침 단언)용 읽기 전용 */
  P.columnXs = function () { return boundaries(colWidths()).slice(); };

  P.canvases = function (model, opts) {
    opts = opts || {};
    var layout = new Layout(model, {
      scale: optScale(opts), quality: optQuality(opts),
      total: countPages(model), keep: true, pdf: false
    });
    try {
      layout.run();
    } catch (e) {
      releaseLayout(layout);   /* 오류 경로 — 그리던 캔버스를 남기지 않는다 */
      throw e;
    }
    return layout.pages.map(function (p) { return p.canvas; });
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

  /* 결과 묶음 — PDF 바이트·Blob·쪽 수. 쪽 캔버스는 keepCanvases 일 때만 함께 넘긴다.
     keepCanvases 라도 PDF 는 정상적으로 만든다(예전에는 빈 0쪽 PDF 가 나왔다). */
  function finalize(layout, opts, scale) {
    var pages = layout.pages;
    if (!pages.length || !layout.packed.length) throw new Error('PDF 쪽을 만들지 못했습니다');
    var bytes = buildPdf(layout.packed);
    var blob = new Blob([bytes], { type: 'application/pdf' });
    if (!blob || !blob.size) throw new Error('PDF 파일이 비어 있습니다');
    return {
      blob: blob,
      bytes: bytes,
      pages: pages.length,
      canvases: opts.keepCanvases ? pages.map(function (p) { return p.canvas; }) : [],
      width: PW,
      height: PH,
      scale: scale,
      name: opts.fileName || 'HSE-JSA.pdf'
    };
  }

  function optScale(opts) { return Math.max(1, Math.min(3, (opts && opts.scale) || DEFAULT_SCALE)); }
  function optQuality(opts) { return isNum(opts && opts.quality) ? opts.quality : 0.88; }

  /* ====================================================================
     공개: PDF 만들기 (동기)
     opts = { scale: 1|2|3, quality: 0..1, fileName, keepCanvases }
     · ① countPages() — 그리지 않고 쪽 수만 센다(캔버스 0장)
     · ② 본 패스 — 쪽마다 A4 캔버스 1장을 만들어 그리고, 그 쪽이 끝나면 그 자리에서
       JPEG 로 인코딩하고 width/height=0 으로 비운 뒤 다음 쪽을 만든다.
     ==================================================================== */
  P.build = function (model, opts) {
    opts = opts || {};
    if (!P.isSupported()) throw new Error('이 브라우저에서는 PDF를 만들 수 없습니다');
    var scale = optScale(opts), quality = optQuality(opts);

    var total = countPages(model);
    if (!total) throw new Error('PDF 쪽을 만들지 못했습니다');

    var layout = new Layout(model, {
      scale: scale, quality: quality, total: total, keep: !!opts.keepCanvases
    });
    var done = false;
    try {
      layout.run();
      var res = finalize(layout, opts, scale);
      done = true;
      return res;
    } finally {
      /* 렌더·인코딩·PDF 조립 어느 단계에서 예외가 나도 생성 중이던 캔버스를 확실히 비운다 */
      if (!done) releaseLayout(layout);
    }
  };

  /* ====================================================================
     진행 중 작업 취소 — 시간 초과·새 요청·P.cancel() 이면 생성 루프를 실제로 끝낸다.
      ① 제너레이터 return → rowGen 의 finally 가 그 자리에서 현재 쪽 캔버스를 해제
      ② 남아 있던 쪽 캔버스·인코딩 버퍼 해제
      ③ 기다리던 Promise 는 reject (조용히 멈추지 않는다)
     두 생성 루프가 겹치면 옛 루프가 새 루프와 같은 캔버스를 건드리므로, 새 요청은
     반드시 이전 작업을 먼저 취소한 뒤 시작한다(살아 있는 작업은 언제나 1개) —
     jobSeq 가 세대 ID 이고 activeJob 이 활성 작업이다.
     ==================================================================== */
  var activeJob = null, jobSeq = 0;

  /* 레이아웃이 들고 있던 캔버스·인코딩 결과를 모두 놓는다(여러 번 불러도 안전) */
  function releaseLayout(layout) {
    if (!layout) return;
    layout.cancelled = true;
    var pages = layout.pages || [];
    for (var i = 0; i < pages.length; i++) {
      if (!pages[i]) continue;
      releaseCanvas(pages[i].canvas);
      pages[i].canvas = null;
      pages[i].ctx = null;
      pages[i].jpeg = null;
    }
    pages.length = 0;
    if (layout.packed) layout.packed.length = 0;
    layout.cur = null;
  }

  function abortJob(job) {
    if (!job) return;
    if (job.layout) job.layout.cancelled = true;
    /* 진행 중인 제너레이터를 실제로 끝낸다 — finally 가 현재 캔버스를 해제한다 */
    if (job.gen) {
      try { job.gen.return(undefined); } catch (e) { /* 이미 끝난 제너레이터 */ }
      job.gen = null;
    }
    releaseLayout(job.layout);
    job.layout = null;
  }

  /* 밖에서 취소(새 PDF 생성 전·사용자 취소) */
  P.cancel = function (reason) {
    var job = activeJob;
    if (!job || job.done) return false;
    var err = new Error(reason || 'PDF 생성을 취소했습니다');
    if (job.fail) { job.fail(err); return true; }   /* end() 가 마감·해제·reject 를 한다 */
    job.done = true;
    activeJob = null;
    if (job.timer) { clearTimeout(job.timer); job.timer = 0; }
    abortJob(job);
    return true;
  };

  /* 지금 도는 작업(세대 ID) — 테스트·진단용 */
  P.jobState = function () {
    return { active: !!(activeJob && !activeJob.done), id: activeJob ? activeJob.id : 0, seq: jobSeq };
  };

  /* ====================================================================
     공개: PDF 만들기 (비동기 — 쪽마다 UI 양보, 시간 제한, 취소 가능)
     opts = { scale, quality, fileName, keepCanvases, timeoutMs }
     ==================================================================== */
  P.buildAsync = function (model, opts) {
    opts = opts || {};
    if (!P.isSupported()) return Promise.reject(new Error('이 브라우저에서는 PDF를 만들 수 없습니다'));
    var scale = optScale(opts), quality = optQuality(opts);
    var timeoutMs = isNum(opts.timeoutMs) ? opts.timeoutMs : 45000;

    /* 새 요청은 이전 작업을 먼저 끝낸다 — 두 생성 루프가 절대 겹치지 않는다 */
    P.cancel('새 PDF 요청으로 이전 생성을 취소했습니다');

    var job = { id: ++jobSeq, done: false, timer: 0, gen: null, layout: null, fail: null };
    activeJob = job;

    return new Promise(function (resolve, reject) {
      function end(err, val) {
        if (job.done) return;
        job.done = true;
        if (job.timer) { clearTimeout(job.timer); job.timer = 0; }
        if (activeJob === job) activeJob = null;
        if (err) { abortJob(job); reject(err); }
        else resolve(val);
      }
      /* P.cancel() 의 실패 통지 — 취소도 조용히 끝나지 않고 알려 준다 */
      job.fail = function (err) { end(err); };

      /* 무한 대기 가드 — 이 시간이 지나면 생성 루프를 실제로 취소하고 알린다 */
      job.timer = setTimeout(function () {
        end(new Error('PDF 생성이 ' + Math.round(timeoutMs / 1000) + '초 안에 끝나지 않았습니다'));
      }, timeoutMs);

      try {
        /* ① 쪽 수만 먼저 센다(캔버스 0장) — 「n / N」을 그리려면 총 쪽 수가 필요하다 */
        var total = countPages(model);
        if (!total) throw new Error('PDF 쪽을 만들지 못했습니다');
        job.layout = new Layout(model, {
          scale: scale, quality: quality, total: total, keep: !!opts.keepCanvases
        });
        job.gen = job.layout.rowGen();
      } catch (e) { end(e); return; }

      /* ② 쪽을 그리는 즉시 그 쪽을 인코딩하고 캔버스를 비운다 — 살아 있는 쪽 캔버스 1장 이하 */
      drainAsync(job.gen, 6, function () { return job.done; }).then(function () {
        if (job.done) return;                 /* 취소·시간 초과로 이미 끝났다 */
        try {
          var res = finalize(job.layout, opts, scale);
          job.gen = null;
          job.layout = null;                 /* 성공 — 쪽 캔버스는 이미 비워졌다 */
          end(null, res);
        } catch (e) { end(e); }
      }, function (e) { end(e); });
    });
  };
})();
