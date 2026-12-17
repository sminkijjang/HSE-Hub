/* ============================================================================
   HSE Insight Hub — JSA 사진 속 「개인정보 글자」만 골라 가리기 · js/jsa-textmask.js
   ============================================================================
   무엇을 하는가
     · 사진에서 글자가 있는 영역을 브라우저 안에서 찾고(①), 그 글자를 로컬 OCR 로
       읽어(②) 개인정보·보안에 해당하는 줄만 가림 후보로 돌려준다(③).
     · 안전표지(화기엄금·위험·출입금지·고압전기·MSDS …)와 설비 명판(P-101, 0.8 MPa)
       처럼 JSA 위험요인 판단에 필요한 글자는 **가리지 않는다**.

   왜 이렇게 하는가
     · 사진 속 모든 글자를 뭉개면 AI 가 위험요인을 못 읽는다 → 글자를 읽어서 고른다.
     · 판독·선별은 전부 기기 안에서 끝낸다. 외부 서버 전송 0회, AI 토큰 0원.
       OCR 은 저장소에 함께 넣은 tesseract.js 5(WebAssembly + Web Worker, Apache-2.0)와
       한국어 학습데이터(tessdata_fast kor, Apache-2.0)로 돌린다 — CDN·외부 다운로드 없음.
       자산 출처·해시는 vendor/tesseract/README.txt 에 있다.

   동작 순서
     ① detect()  : 그레이디언트 → 가로 닫힘 → 연결요소 → 줄 단위 분리 → 「글자 줄 상자」 후보
     ② read()    : 후보를 잘라 확대·대비 정규화 후 PSM 7(한 줄) OCR
     ③ classify(): 전화·이메일·번호판·주민/사번 숫자열·이름+직함·회사명(사용자가 입력한
                   사업장/부서/책임자) → 가림 / 안전·설비 문구 → 보존 / 그 밖 → 보존
   ========================================================================== */
(function () {
  'use strict';

  var T = window.JSAText = {};
  /* OCR 자산 위치 — 이 스크립트 옆 js/ 의 한 단계 위 vendor/tesseract/. 페이지가 어느
     경로에 있든(예: /jsa.html, 하위 폴더 미리보기) 올바로 찾도록 스크립트 주소 기준. */
  var BASE = (function () {
    try {
      var s = document.currentScript;
      if (s && s.src) return new URL('../vendor/tesseract/', s.src).href;
    } catch (e) { /* ignore */ }
    return 'vendor/tesseract/';
  })();

  /* ------------------------------------------------------------------ 설정 */
  var STORE = 'hse.jsa.textmask.v1';
  var settings = load();

  function load() {
    var s = { on: true, ocr: true };
    try {
      var raw = window.localStorage && window.localStorage.getItem(STORE);
      if (raw) {
        var j = JSON.parse(raw) || {};
        if (typeof j.on === 'boolean') s.on = j.on;
        if (typeof j.ocr === 'boolean') s.ocr = j.ocr;
      }
    } catch (e) { /* 저장소를 못 쓰면 기본값 */ }
    return s;
  }
  function save() {
    try { if (window.localStorage) window.localStorage.setItem(STORE, JSON.stringify(settings)); } catch (e) { /* ignore */ }
  }
  T.isOn = function () { return !!settings.on; };
  T.isOcrOn = function () { return !!settings.ocr; };
  T.set = function (patch) {
    if (patch && typeof patch.on === 'boolean') settings.on = patch.on;
    if (patch && typeof patch.ocr === 'boolean') settings.ocr = patch.ocr;
    save();
  };

  /* ---- 가림 후보로 삼을 「내 사업장·부서·책임자」 문자열 (jsa.js 가 폼 값을 넘긴다) */
  var TERMS = { site: '', dept: '', owner: '', extra: [] };
  T.setTerms = function (t) {
    var n = t || {};
    TERMS.site = String(n.site || '').trim();
    TERMS.dept = String(n.dept || '').trim();
    TERMS.owner = String(n.owner || '').trim();
    TERMS.extra = Object.prototype.toString.call(n.extra) === '[object Array]' ? n.extra.slice() : [];
  };
  T.terms = function () { return TERMS; };
  function termTokens() {
    var out = [];
    var push = function (v, kind) {
      String(v || '').split(/[\s,;/()\[\]·ㆍ\-]+/).forEach(function (tok) {
        var t = String(tok || '').replace(/\s+/g, '').trim();
        if (t.length >= 2) out.push({ t: t, kind: kind });
      });
      var whole = String(v || '').replace(/\s+/g, '');
      if (whole.length >= 3) out.push({ t: whole, kind: kind });
    };
    push(TERMS.site, 'company');
    push(TERMS.dept, 'dept');
    push(TERMS.owner, 'name');
    (TERMS.extra || []).forEach(function (x) { push(x, 'company'); });
    return out;
  }

  /* ======================================================= ① 글자 영역 찾기 */
  /* 사진을 줄여(긴 변 720px) 그레이디언트 → 가로 닫힘 → 연결요소(덩어리) →
     덩어리 안에서 「줄」로 다시 나눈다. OCR 이 없어도 동작하고 사진 한 장에 30~80ms. */
  var DETECT_SIDE = 720;

  function toDetectCanvas(canvas, side) {
    var W = canvas.width, H = canvas.height;
    var sc = Math.min(1, (side || DETECT_SIDE) / Math.max(W, H));
    var w = Math.max(32, Math.round(W * sc)), h = Math.max(32, Math.round(H * sc));
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    try { ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; } catch (e) { /* ignore */ }
    ctx.drawImage(canvas, 0, 0, w, h);
    return { canvas: c, w: w, h: h, scale: sc };
  }

  function lumaArray(cv) {
    var ctx = cv.getContext('2d');
    var d = null;
    try { d = ctx.getImageData(0, 0, cv.width, cv.height).data; } catch (e) { return null; }
    var n = cv.width * cv.height;
    var g = new Uint8ClampedArray(n);
    for (var i = 0, p = 0; i < n; i++, p += 4) {
      g[i] = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8;
    }
    return g;
  }

  /* |gx|+|gy| 근사 그레이디언트 */
  function gradient(g, w, h) {
    var out = new Uint16Array(w * h);
    for (var y = 1; y < h - 1; y++) {
      var r0 = (y - 1) * w, r1 = y * w, r2 = (y + 1) * w;
      for (var x = 1; x < w - 1; x++) {
        var a = g[r0 + x - 1], b = g[r0 + x], c = g[r0 + x + 1];
        var d = g[r1 + x - 1], f = g[r1 + x + 1];
        var i2 = g[r2 + x - 1], j2 = g[r2 + x], k2 = g[r2 + x + 1];
        var gx = (c - a) + 2 * (f - d) + (k2 - i2);
        var gy = (i2 - a) + 2 * (j2 - b) + (k2 - c);
        out[r1 + x] = Math.abs(gx) + Math.abs(gy);
      }
    }
    return out;
  }

  /* 문턱값 — 상위 8% 지점(최소 30) */
  function edgeThreshold(mag) {
    var hist = new Uint32Array(1024);
    var n = mag.length, i, v;
    for (i = 0; i < n; i++) { v = mag[i]; if (v > 1023) v = 1023; hist[v]++; }
    var want = n * 0.08, acc = 0, t = 30;
    for (i = 1023; i >= 0; i--) {
      acc += hist[i];
      if (acc >= want) { t = i; break; }
    }
    return Math.max(30, Math.min(t, 220));
  }

  /* 이진 마스크 + 가로 닫힘(글자 사이를 이어 한 줄로) */
  function buildMask(mag, w, h, t, rx, ry) {
    var raw = new Uint8Array(w * h);
    var i;
    for (i = 0; i < mag.length; i++) if (mag[i] > t) raw[i] = 1;
    var tmp = new Uint8Array(w * h);
    for (var y = 0; y < h; y++) {
      var row = y * w;
      for (var x = 0; x < w; x++) {
        if (!raw[row + x]) continue;
        var x0 = Math.max(0, x - rx), x1 = Math.min(w - 1, x + rx);
        for (var k = x0; k <= x1; k++) tmp[row + k] = 1;
      }
    }
    var mask = new Uint8Array(w * h);
    for (var y2 = 0; y2 < h; y2++) {
      var row2 = y2 * w;
      for (var x2 = 0; x2 < w; x2++) {
        if (!tmp[row2 + x2]) continue;
        var y0 = Math.max(0, y2 - ry), y1 = Math.min(h - 1, y2 + ry);
        for (var k2 = y0; k2 <= y1; k2++) mask[k2 * w + x2] = 1;
      }
    }
    return { mask: mask, raw: raw };
  }

  /* 연결요소 — 스택 기반 8연결 (재귀 없음) */
  function components(mask, w, h) {
    var seen = new Uint8Array(w * h);
    var out = [];
    var stack = new Int32Array(w * h);
    for (var i = 0; i < mask.length; i++) {
      if (!mask[i] || seen[i]) continue;
      var sp = 0;
      stack[sp++] = i;
      seen[i] = 1;
      var x0 = w, y0 = h, x1 = 0, y1 = 0, area = 0;
      while (sp) {
        var p = stack[--sp];
        var px = p % w, py = (p - px) / w;
        area++;
        if (px < x0) x0 = px; if (px > x1) x1 = px;
        if (py < y0) y0 = py; if (py > y1) y1 = py;
        for (var dy = -1; dy <= 1; dy++) {
          var ny = py + dy; if (ny < 0 || ny >= h) continue;
          for (var dx = -1; dx <= 1; dx++) {
            var nx = px + dx; if (nx < 0 || nx >= w) continue;
            var q = ny * w + nx;
            if (mask[q] && !seen[q]) { seen[q] = 1; stack[sp++] = q; }
          }
        }
      }
      out.push({ x0: x0, y0: y0, x1: x1, y1: y1, area: area });
    }
    return out;
  }

  /* 덩어리 안을 「줄」로 나눈다 — 행 투영에서 획이 거의 없는 줄을 경계로 본다 */
  function splitBands(raw, w, box) {
    var bh = box.y1 - box.y0 + 1, bw = box.x1 - box.x0 + 1;
    var rows = new Uint16Array(bh);
    var y, x, row;
    for (y = box.y0; y <= box.y1; y++) {
      row = y * w;
      var n = 0;
      for (x = box.x0; x <= box.x1; x++) if (raw[row + x]) n++;
      rows[y - box.y0] = n;
    }
    /* 가로로 꽉 찬 줄(표지 테두리·카드 테두리)은 「내용」으로 세지 않는다 */
    var maxAllowed = Math.max(6, Math.round(bw * 0.9));
    var content = 0;
    for (y = 0; y < bh; y++) {
      if (rows[y] && rows[y] < maxAllowed) content++;
    }
    if (!content) return [];
    var thresh = Math.max(2, Math.round(content / bh * bw * 0.10));
    var bands = [];
    var start = -1;
    for (y = 0; y < bh; y++) {
      var on = rows[y] >= thresh && rows[y] < maxAllowed;
      if (on && start < 0) start = y;
      if ((!on || y === bh - 1) && start >= 0) {
        var end = on ? y : y - 1;
        if (end - start + 1 >= 4) bands.push({ y0: box.y0 + start, y1: box.y0 + end });
        start = -1;
      }
    }
    return bands;
  }

  /* 한 줄 상자의 가로 범위를 정하고 획 통계를 낸다.
     상자 테두리(세로선)는 양 끝에서 떨어져 있으면 잘라낸다. */
  function lineStats(raw, w, band) {
    var bh = band.y1 - band.y0 + 1;
    var x0 = band.x0, x1 = band.x1;
    var bw = x1 - x0 + 1;
    if (bw <= 0 || bh <= 0) return null;
    var cols = new Uint16Array(bw);
    var y, x, row;
    for (y = band.y0; y <= band.y1; y++) {
      row = y * w;
      for (x = x0; x <= x1; x++) if (raw[row + x]) cols[x - x0]++;
    }
    var full = Math.max(2, Math.round(bh * 0.8));
    /* 왼쪽 끝: 꽉 찬 세로선 + 3칸 이상 빈틈이면 테두리로 보고 버린다 */
    var i = 0;
    while (i < bw) {
      if (!cols[i]) { i++; continue; }
      if (cols[i] >= full) {
        var j = i + 1, gap = 0, next = -1;
        while (j < bw && gap < 4) { if (cols[j]) { next = j; break; } gap++; j++; }
        if (gap >= 3 && next > 0) { for (var q = i; q < i + gap; q++) cols[q] = 0; i = next; continue; }
      }
      break;
    }
    /* 오른쪽 끝도 같은 방식 */
    var k = bw - 1;
    while (k >= 0) {
      if (!cols[k]) { k--; continue; }
      if (cols[k] >= full) {
        var j2 = k - 1, gap2 = 0, prev = -1;
        while (j2 >= 0 && gap2 < 4) { if (cols[j2]) { prev = j2; break; } gap2++; j2--; }
        if (gap2 >= 3 && prev >= 0) { for (var q2 = prev + 1; q2 <= k; q2++) cols[q2] = 0; k = prev; continue; }
      }
      break;
    }
    /* 남은 내용의 실제 가로 범위 */
    var left = -1, right = -1, filled = 0;
    for (i = 0; i < bw; i++) { if (cols[i]) { if (left < 0) left = i; right = i; filled++; } }
    if (left < 0) return null;
    var runs = 0, inRun = false, maxRun = 0, curRun = 0;
    for (i = left; i <= right; i++) {
      if (cols[i]) {
        if (!inRun) { inRun = true; runs++; curRun = 1; } else curRun++;
        if (curRun > maxRun) maxRun = curRun;
      } else { inRun = false; }
    }
    var ww = right - left + 1;
    var edges = 0;
    for (y = band.y0; y <= band.y1; y++) {
      row = y * w;
      for (x = x0 + left; x <= x0 + right; x++) if (raw[row + x]) edges++;
    }
    return {
      x0: x0 + left, x1: x0 + right, y0: band.y0, y1: band.y1,
      width: ww, height: bh,
      density: edges / Math.max(1, ww * bh),
      runs: runs, maxRun: maxRun,
      colFrac: filled / Math.max(1, ww)
    };
  }

  /* 겹치거나 한 줄에 나란한 상자를 합친다 */
  function mergeBoxes(boxes) {
    var list = boxes.slice();
    var merged = true;
    while (merged) {
      merged = false;
      for (var i = 0; i < list.length && !merged; i++) {
        for (var j = i + 1; j < list.length && !merged; j++) {
          var a = list[i], b = list[j];
          var hAvg = (a.h + b.h) / 2;
          var ov = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
          var gapX = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
          if (ov > hAvg * 0.55 && gapX < hAvg * 1.2) {
            var x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y);
            var x1 = Math.max(a.x + a.w, b.x + b.w), y1 = Math.max(a.y + a.h, b.y + b.h);
            list.splice(j, 1);
            list.splice(i, 1);
            list.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
            merged = true;
          }
        }
      }
    }
    return list;
  }

  /* 멀리 떨어진 글자 묶음을 갈라 놓는다 — 표지와 옆 명판이 한 상자로 붙는 것을 막는다 */
  function splitByGaps(boxes, raw, w) {
    var out = [];
    boxes.forEach(function (b) {
      var bh = b.h, x0 = b.x, x1 = b.x + b.w - 1, y0 = b.y, y1 = b.y + b.h - 1;
      var cols = new Uint16Array(b.w);
      for (var y = y0; y <= y1; y++) {
        var row = y * w;
        for (var x = x0; x <= x1; x++) if (raw[row + x]) cols[x - x0]++;
      }
      var minGap = Math.max(7, Math.round(bh * 2.2));
      var pieces = [], start = -1, gap = 0;
      for (var i = 0; i < b.w; i++) {
        if (cols[i]) {
          if (start < 0) start = i;
          gap = 0;
        } else if (start >= 0) {
          gap++;
          if (gap >= minGap && i + 1 < b.w) {
            pieces.push([start, i - gap]);
            start = -1; gap = 0;
          }
        }
      }
      if (start >= 0) pieces.push([start, b.w - 1]);
      pieces.forEach(function (p) {
        var px0 = p[0], px1 = p[1];
        if (px1 - px0 + 1 < bh * 0.6) return;
        out.push({ x: x0 + px0, y: y0, w: px1 - px0 + 1, h: bh });
      });
    });
    return out;
  }

  function iou(a, b) {
    var x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y);
    var x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
    var ov = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
    var un = a.w * a.h + b.w * b.h - ov;
    return un > 0 ? ov / un : 0;
  }

  function dedupe(boxes) {
    var out = [];
    boxes.forEach(function (b) {
      for (var i = 0; i < out.length; i++) if (iou(b, out[i]) > 0.82) return;
      out.push(b);
    });
    return out;
  }

  /* 후보 상자 찾기 — canvas 전체 좌표로 돌려준다 */
  T.detect = function (canvas, opts) { return detectPass(canvas, false, opts); };
  /* 검증용 — 후보마다 「왜 버렸는지」를 함께 돌려준다 */
  T.debug = function (canvas, opts) { return detectPass(canvas, true, opts); };

  function detectPass(canvas, withReasons, opts) {
    var t0 = nowMs();
    var res = { regions: [], ms: 0, scale: 1, error: '' };
    var reasons = [];
    if (!canvas || !canvas.width || !canvas.height) return res;
    var det = toDetectCanvas(canvas, opts && opts.side);
    var g = lumaArray(det.canvas);
    if (!g) { res.error = 'getImageData'; return res; }
    var w = det.w, h = det.h;
    var mag = gradient(g, w, h);
    var t = edgeThreshold(mag);
    var rx = Math.max(2, Math.round(w * 0.008));
    var built = buildMask(mag, w, h, t, rx, 1);
    var comps = components(built.mask, w, h);

    var minH = Math.max(7, Math.round(h * 0.016));
    var maxH = Math.round(h * 0.35);
    var cands = [];
    comps.forEach(function (c) {
      var bh = c.y1 - c.y0 + 1;
      if (bh < 5) return;
      if (bh > h * 0.85) return;
      var bands = splitBands(built.raw, w, c);
      bands.forEach(function (band) {
        band.x0 = c.x0; band.x1 = c.x1;
        var st = lineStats(built.raw, w, band);
        if (!st) return;
        var why = '';
        if (st.height < minH) why = 'small';
        else if (st.height > maxH) why = 'tall';
        else if (st.width < st.height * 0.85) why = 'narrow';
        else if (st.width < 10) why = 'short';
        else if (st.density < 0.04 || st.density > 0.62) why = 'density';
        else if (st.runs < 2) why = 'runs';
        else if (st.maxRun > st.width * 0.7) why = 'line';
        else if (st.colFrac < 0.15) why = 'sparse';
        if (why) {
          if (withReasons) reasons.push({ why: why, x: st.x0, y: st.y0, w: st.width, h: st.height, st: st });
          return;
        }
        cands.push({ x: st.x0, y: st.y0, w: st.width, h: st.height });
      });
    });

    var boxes = dedupe(splitByGaps(mergeBoxes(cands), built.raw, w));
    var sx = canvas.width / w, sy = canvas.height / h;
    boxes.forEach(function (b) {
      var padX = b.h * 0.10, padY = b.h * 0.16;
      var x = Math.max(0, Math.round((b.x - padX) * sx));
      var y = Math.max(0, Math.round((b.y - padY) * sy));
      var x2 = Math.min(canvas.width, Math.round((b.x + b.w + padX) * sx));
      var y2 = Math.min(canvas.height, Math.round((b.y + b.h + padY) * sy));
      var ww = x2 - x, hh = y2 - y;
      if (ww < 8 || hh < 8) return;
      if (ww * hh > canvas.width * canvas.height * 0.6) return;
      res.regions.push({ x: x, y: y, w: ww, h: hh });
    });
    res.ms = Math.round(nowMs() - t0);
    res.scale = det.scale;
    res.debug = { reasons: reasons, threshold: t, comps: comps.length, scale: det.scale };
    return res;
  }

  function nowMs() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }

  /* ============================================================ ② 글자 읽기 */
  /* tesseract.js 5 — 저장소에 함께 넣은 worker·wasm·한국어 학습데이터로만 돌린다.
     CDN·외부 다운로드가 없어 사내망·오프라인에서도 동작한다(첫 1회 4MB 내외, 이후 캐시).
     한 줄 상자를 잘라 넣고 PSM 7(한 줄)로 읽는다 — 사진 전체를 한 번에 읽는 것보다
     정확하고, 줄마다 「무엇을 읽었는지」를 그 자리에서 판정할 수 있다. */
  var OCR = { mode: 'idle', worker: null, loading: null, err: '', loadMs: 0, lastMs: 0, crops: 0 };

  function baseUrl(p) {
    try { return new URL(BASE + p, document.baseURI).href; } catch (e) { return BASE + p; }
  }

  T.ocrEngine = function () { return OCR.mode; };
  T.ocrStatus = function () {
    return { mode: OCR.mode, err: OCR.err, loadMs: Math.round(OCR.loadMs), ms: Math.round(OCR.lastMs), crops: OCR.crops };
  };

  /* tesseract.min.js 를 그때 한 번만 불러온다(스크립트 태그 주입 — 첫 사진에서만 지연) */
  function loadTesseractScript() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = baseUrl('tesseract.min.js');
      s.async = true;
      s.onload = function () {
        if (window.Tesseract) resolve(window.Tesseract);
        else reject(new Error('OCR 스크립트를 읽지 못했습니다.'));
      };
      s.onerror = function () { reject(new Error('OCR 스크립트를 불러오지 못했습니다.')); };
      document.head.appendChild(s);
    });
  }

  function ensureOcr() {
    if (OCR.worker) return Promise.resolve(OCR.worker);
    if (OCR.loading) return OCR.loading;
    var t0 = nowMs();
    OCR.mode = 'loading';
    OCR.loading = loadTesseractScript().then(function (Tess) {
      /* workerBlobURL:false — Worker 를 vendor 경로에서 직접 띄워야 그 안에서 상대 경로
         (tesseract-core-simd-lstm.wasm)가 vendor 폴더 기준으로 풀린다. */
      return Tess.createWorker('kor', 1, {
        workerPath: baseUrl('worker.min.js'),
        corePath: baseUrl('tesseract-core-simd-lstm.js'),
        langPath: baseUrl(''),                       /* 폴더 — 그 안의 kor.traineddata.gz */
        workerBlobURL: false,
        gzip: true,
        logger: function () { /* 진행률은 화면에서 따로 표시한다 */ }
      });
    }).then(function (worker) {
      OCR.worker = worker;
      OCR.mode = 'ready';
      OCR.loadMs = nowMs() - t0;
      return worker.setParameters({ tessedit_pageseg_mode: '7', preserve_interword_spaces: '1' })
        .then(function () { return worker; }, function () { return worker; });
    }).catch(function (e) {
      OCR.mode = 'none';
      OCR.err = String((e && e.message) || e);
      OCR.loading = null;
      throw e;
    });
    return OCR.loading;
  }

  /* 화면이 한가할 때 미리 받아 둔다 — 첫 사진에서 기다리지 않게 */
  T.preload = function () {
    if (!settings.ocr) return;
    var go = function () { ensureOcr().catch(function () { /* 없으면 글자 가림만 건너뛴다 */ }); };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 5000 });
    else setTimeout(go, 1500);
  };

  /* 한 줄 상자를 잘라 회색조·대비 정규화 이미지로 만든다(작은 글자는 2배로 키운다) */
  function cropFor(canvas, r) {
    var pad = Math.max(3, Math.round(r.h * 0.16));
    var x = Math.max(0, r.x - pad), y = Math.max(0, r.y - pad);
    var x2 = Math.min(canvas.width, r.x + r.w + pad), y2 = Math.min(canvas.height, r.y + r.h + pad);
    var cw = Math.max(4, x2 - x), ch = Math.max(4, y2 - y);
    var scale = r.h < 42 ? 2 : 1;
    var w = Math.round(cw * scale), h = Math.round(ch * scale);
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    try { ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; } catch (e) { /* ignore */ }
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(canvas, x, y, cw, ch, 0, 0, w, h);
    var img;
    try { img = ctx.getImageData(0, 0, w, h); } catch (e) { return null; }
    var d = img.data, n = w * h;
    var hist = new Uint32Array(256), i, p;
    for (i = 0, p = 0; i < n; i++, p += 4) {
      var lum = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8;
      d[p] = d[p + 1] = d[p + 2] = lum;
      hist[lum]++;
    }
    var lo = 0, hi = 255, acc = 0, cut = n * 0.02;
    for (i = 0; i < 256; i++) { acc += hist[i]; if (acc >= cut) { lo = i; break; } }
    acc = 0;
    for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= cut) { hi = i; break; } }
    if (hi - lo > 24) {
      var k = 255 / (hi - lo);
      for (i = 0, p = 0; i < n; i++, p += 4) {
        var v = (d[p] - lo) * k;
        d[p] = d[p + 1] = d[p + 2] = v < 0 ? 0 : (v > 255 ? 255 : v);
      }
    }
    /* 다시 캔버스에 되그려 PNG 로 넘긴다(worker 로 넘길 수 있는 형태) */
    try { ctx.putImageData(img, 0, 0); } catch (e) { /* ignore */ }
    return { canvas: c, dataUrl: c.toDataURL('image/png'), scale: scale, x: x, y: y };
  }

  var SINGLE_HANGUL = /^[가-힣]$/;

  /* 단어 상자 정리 — 한국어 OCR 은 글자를 낱개로 내놓는다(테·스·트·화·학).
     붙어 있는 한 글자 단어를 이어 「테스트화학」 같은 낱말로 되돌린다. */
  function groupWords(words) {
    var out = [];
    var cur = null;
    words.forEach(function (w) {
      var t = String(w.text || '').trim();
      if (!t) return;
      var single = SINGLE_HANGUL.test(t);
      if (cur && single && SINGLE_HANGUL.test(cur.text.slice(-1))) {
        var gap = w.x - (cur.x + cur.w);
        if (gap <= Math.max(3, cur.h * 0.55)) {
          cur.text += t;
          cur.conf = Math.min(cur.conf, w.conf);
          var x1 = Math.max(cur.x + cur.w, w.x + w.w);
          var y0 = Math.min(cur.y, w.y), y1 = Math.max(cur.y + cur.h, w.y + w.h);
          cur.x = Math.min(cur.x, w.x); cur.y = y0;
          cur.w = x1 - cur.x; cur.h = y1 - cur.y;
          return;
        }
      }
      cur = { text: t, conf: w.conf, x: w.x, y: w.y, w: w.w, h: w.h };
      out.push(cur);
    });
    return out;
  }

  /* 상자 하나 → 단어 상자·글자 (실패하면 null) */
  async function readRegion(worker, canvas, r, psm) {
    var crop = cropFor(canvas, r);
    if (!crop) return null;
    if (psm) {
      try { await worker.setParameters({ tessedit_pageseg_mode: String(psm) }); } catch (e) { /* ignore */ }
    }
    var res = null;
    try { res = await worker.recognize(crop.dataUrl); } catch (e) { return null; }
    var data = (res && res.data) || {};
    var words = [];
    (data.words || []).forEach(function (b) {
      var txt = String((b && b.text) || '').replace(/\s+/g, ' ').trim();
      if (!txt) return;
      var bb = b.bbox || {};
      words.push({
        text: txt,
        conf: typeof b.confidence === 'number' ? b.confidence / 100 : 0,
        x: crop.x + (bb.x0 || 0) / crop.scale,
        y: crop.y + (bb.y0 || 0) / crop.scale,
        w: ((bb.x1 || 0) - (bb.x0 || 0)) / crop.scale,
        h: ((bb.y1 || 0) - (bb.y0 || 0)) / crop.scale
      });
    });
    words.sort(function (a, b) { return a.x - b.x; });
    var text = String(data.text || '').replace(/\s+/g, ' ').trim();
    return { words: groupWords(words), raw: words, text: text || words.map(function (w) { return w.text; }).join(' ') };
  }

  /* ============================================== ③ 개인정보인지 판정(선별) */
  /* 안전·설비 문구 — 이 말이 들어간 글자는 가리지 않는다(현장 표지·명판 보존). */
  var SAFE_WORDS = [
    '화기엄금', '화기', '위험', '경고', '주의', '금지', '출입금지', '출입', '고압', '전기',
    '안전', '안전제일', '보호구', '안전모', '안전대', '비상', '대피', '소화기', '소화전',
    '감전', '폭발', '화재', '누출', '독성', '부식', '질식', '충돌', '추락', '협착',
    '착용', '금연', '정지', '중지', '점검', '표지', '안내', '구명', '방폭', '잠금',
    '작업구역', '위험물', 'MSDS', 'SDS', 'PPE', 'LOTO', 'STOP', 'DANGER', 'WARNING',
    'CAUTION', 'EXIT', 'FIRE', 'LOCKOUT', 'VOLTAGE'
  ];
  var SAFE_RE = new RegExp('(' + SAFE_WORDS.join('|') + ')', 'i');
  T.SAFE_WORDS = SAFE_WORDS.slice();

  /* 번호판 — 12가3456 · 123가4567 · 서울12가3456 (한글 자리 한·두 글자) */
  var PLATE_RE = /(\d{2,3})\s*([가-힣]{1,2})\s*(\d{4})/;
  /* 전화 — 010-1234-5678 · 01012345678 · 02-123-4567 · 031 123 4567 */
  var PHONE_RE = /(\+?82[\s.-]?)?(0\d{1,2})[\s.-]?(\d{3,4})[\s.-]?(\d{4})/;
  var EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
  var BIZ_RE = /\d{3}-\d{2}-\d{5}/;
  var CORP_RE = /\d{6}-\d{7}/;
  var RRN_RE = /\d{6}-?\d{7}/;
  var TITLES = '부장|차장|과장|계장|대리|사원|주임|팀장|파트장|반장|조장|공장장|소장|실장|본부장|이사|상무|전무|대표|감독|기사|책임자|담당자|수석|선임|원장|센터장';
  var NAME_TITLE_RE = new RegExp('([가-힣]{2,4})\\s*(?:' + TITLES + ')');
  var NAME_LABEL_RE = new RegExp('(성명|이름|작업자|작업책임자|책임자|담당자|작성자|검토자|승인자)\\s*[:：]?\\s*([가-힣]{2,4})');
  var TITLE_RE = new RegExp('^(?:' + TITLES + ')$');
  var ORG_RE = /(주식회사|\(주\)|㈜)/;

  function digitsOf(s) { return String(s || '').replace(/\D/g, ''); }
  function squeeze(s) { return String(s || '').replace(/\s+/g, ''); }

  /* 성씨 — 「홍길동 과장」은 이름이지만 「작업 책임자」의 「작업」은 이름이 아니다.
     문서에는 「작업책임자」처럼 직함이 붙은 라벨이 흔해, 성씨로 시작할 때만 이름으로 본다. */
  var SURNAMES = '김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반라왕금옥육인맹제모탁국어은편';
  function nameLike(t) { return !!(t && t.length >= 2 && SURNAMES.indexOf(t.charAt(0)) >= 0); }
  /* 그 줄에 「성씨로 시작하는 이름 + 직함/라벨」이 있는지 */
  function hasName(probe) {
    var found = false;
    [[NAME_TITLE_RE, 1], [NAME_LABEL_RE, 2]].forEach(function (p) {
      var r = new RegExp(p[0].source, 'g');
      var m;
      while ((m = r.exec(probe)) !== null) {
        if (nameLike(m[p[1]] || '')) found = true;
        if (m.index === r.lastIndex) r.lastIndex++;
      }
    });
    return found;
  }

  /* 사번 라벨 — 「사번: A1234」처럼 라벨이 붙은 값만 가린다(문서 모드 공통) */
  var EMP_LABEL_RE = /(사번|사원\s*번호|사원\s*ID|종사자\s*번호|EMP(?:LOYEE)?\s*(?:NO|ID|NUMBER|#))\s*[:：#]?\s*([A-Za-z]{0,4}-?\d{3,10})/i;
  /* 문서 모드에서 회사 표기 — 「㈜대한테크」처럼 법인 표기 + 상호만 덮는다(줄 전체를 덮지 않는다) */
  var DOC_ORG_RE = /(㈜|\(주\)|주식회사)\s*[가-힣A-Za-z0-9]{1,12}/;

  /* 「가려야 하는 글자」인지 — 맞으면 {blur:true, kind, why}
     opts.mode === 'doc' : 표·문서 사진용.  6자리 이상 「숫자만 있는 줄」 규칙을 쓰지 않는다 —
     문서의 수치(수량·치수·압력·시간)는 JSA 판단에 필요하기 때문이다. 사번은 라벨이 있을 때만 가린다.
     문서 OCR 은 한국어를 「사 번 : 4 1 2 3 4」처럼 띄여 내놓는다 — 그래서 공백을 빼고도 검사한다. */
  T.classifyLine = function (lineText, opts) {
    var mode = (opts && opts.mode) || 'photo';
    var line = String(lineText || '');
    var sq = squeeze(line);
    if (!sq) return { blur: false, kind: '', why: 'empty' };
    var probe = mode === 'doc' ? sq : line;
    var toks = termTokens();
    for (var i = 0; i < toks.length; i++) {
      if (sq.indexOf(toks[i].t) >= 0) return { blur: true, kind: toks[i].kind, why: 'term:' + toks[i].kind };
    }
    if (EMAIL_RE.test(probe)) return { blur: true, kind: 'email', why: 'email' };
    var dm = PHONE_RE.exec(probe);
    if (dm && digitsOf(dm[0]).length >= 9 && digitsOf(dm[0]).length <= 13) return { blur: true, kind: 'phone', why: 'phone' };
    if (BIZ_RE.test(probe)) return { blur: true, kind: 'biz', why: 'biz' };
    if (CORP_RE.test(probe) || RRN_RE.test(probe)) return { blur: true, kind: 'id', why: 'id' };
    if (PLATE_RE.test(sq)) return { blur: true, kind: 'plate', why: 'plate' };
    if (EMP_LABEL_RE.test(probe)) return { blur: true, kind: 'emp', why: 'emp' };
    if (mode === 'doc') {
      if (hasName(probe)) return { blur: true, kind: 'name', why: 'name' };
    } else if (NAME_TITLE_RE.test(probe) || NAME_LABEL_RE.test(probe)) {
      return { blur: true, kind: 'name', why: 'name' };
    }
    if (ORG_RE.test(line)) return { blur: true, kind: 'company', why: 'org' };
    if (mode !== 'doc') {
      var d = digitsOf(sq);
      if (d.length >= 6 && d.length === sq.length) return { blur: true, kind: 'number', why: 'digits' };
    }
    return { blur: false, kind: '', why: 'keep' };
  };

  /* 한 단어만 보고 판정 — 줄 판정이 「가림」일 때 어느 단어를 덮을지 고른다 */
  /* ---- 한 줄 안에서 「어디부터 어디까지」를 덮을지 정한다.
     OCR 은 한국어를 글자 단위로 내놓기도 하고(테·스·트) 낱말로 내놓기도 한다.
     그래서 낱말 상자의 글자를 고르게 나눠 「글자 하나 = 위치 하나」로 펼친 뒤,
     개인정보 패턴이 걸린 글자만 골라 그 구간만 덮는다(안전 문구는 그대로 남는다). */
  function charsOfLine(words) {
    var out = [];
    (words || []).forEach(function (w) {
      var chars = String(w.text || '').split('');
      var vis = chars.filter(function (c) { return !/\s/.test(c); });
      var n = chars.length;
      var step = w.w / Math.max(1, n);
      chars.forEach(function (ch, k) {
        if (/\s/.test(ch)) return;
        out.push({ ch: ch, x0: w.x + step * k, x1: w.x + step * (k + 1), y0: w.y, y1: w.y + w.h });
      });
      if (!vis.length) return;
    });
    out.sort(function (a, b) { return a.x0 - b.x0; });
    return out;
  }

  /* 글자 배열 → {compact, idx} (공백은 빼고, compact 의 i번째 글자가 chars 의 몇 번째인지) */
  function compactOf(chars) {
    var map = [], buf = [];
    chars.forEach(function (c, i) {
      if (/\s/.test(c.ch)) return;
      buf.push(c.ch);
      map.push(i);
    });
    return { compact: buf.join(''), map: map };
  }

  /* 정규식·문자열이 걸린 구간의 글자 상자를 하나로 합친 상자 목록 */
  function spansToBoxes(chars, spans) {
    var boxes = [];
    spans.forEach(function (sp) {
      if (!sp || sp.e < sp.s) return;
      var part = chars.slice(sp.s, sp.e + 1);
      if (!part.length) return;
      var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      part.forEach(function (c) {
        if (c.x0 < x0) x0 = c.x0;
        if (c.x1 > x1) x1 = c.x1;
        if (c.y0 < y0) y0 = c.y0;
        if (c.y1 > y1) y1 = c.y1;
      });
      boxes.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    });
    return boxes;
  }

  function findSpans(compact, map, re, groupIdx, filter) {
    var spans = [];
    var r = new RegExp(re.source, re.flags.indexOf('g') < 0 ? re.flags + 'g' : re.flags);
    var m;
    while ((m = r.exec(compact)) !== null) {
      var gi = groupIdx || 0;
      var txt = m[gi];
      if (txt == null) { if (m.index === r.lastIndex) r.lastIndex++; continue; }
      if (filter && !filter(txt)) { if (m.index === r.lastIndex) r.lastIndex++; continue; }
      /* 앞 그룹들의 길이만큼 건너뛰고, 이 그룹이 시작하는 자리를 전체 일치 안에서 찾는다.
         (전에는 gi=0 일 때 off 를 0 으로 두어 전화번호·이메일 상자가 늘 줄 맨 앞에 찍혔다) */
      var startAt = 0;
      if (gi > 0) for (var k = 1; k < gi; k++) startAt += (m[k] || '').length;
      var at = m[0].indexOf(txt, startAt);
      if (at < 0) at = 0;
      var off = m.index + at;
      var s = map[off], e = map[off + txt.length - 1];
      if (s != null && e != null) spans.push({ s: s, e: e });
      if (m.index === r.lastIndex) r.lastIndex++;
    }
    return spans;
  }

  /* 줄 판정(verdict)에 따라 덮을 글자 구간을 돌려준다. 비어 있으면 줄 전체를 덮는다.
     「내가 지정한 회사명·팀·부서·책임자」(term)는 안전 문구 필터를 거치지 않는다 —
     「산업안전팀」처럼 「안전」이 들어간 부서명도 가려야 하기 때문이다. */
  function blurSpansFor(words, verdict, lineText) {
    var chars = charsOfLine(words);
    if (!chars.length) return [];
    var cm = compactOf(chars);
    var compact = cm.compact, map = cm.map;
    var spans = [];
    var termSpans = [];

    if (verdict.why && verdict.why.indexOf('term:') === 0) {
      var toks = termTokens();
      toks.forEach(function (tk) {
        var i = compact.indexOf(tk.t);
        while (i >= 0) {
          termSpans.push({ s: map[i], e: map[i + tk.t.length - 1] });
          i = compact.indexOf(tk.t, i + 1);
        }
      });
    } else if (verdict.kind === 'phone') {
      spans = findSpans(compact, map, PHONE_RE, 0);
    } else if (verdict.kind === 'email') {
      spans = findSpans(compact, map, EMAIL_RE, 0);
    } else if (verdict.kind === 'biz') {
      spans = findSpans(compact, map, BIZ_RE, 0);
    } else if (verdict.kind === 'id') {
      spans = findSpans(compact, map, RRN_RE, 0);
      if (!spans.length) spans = findSpans(compact, map, CORP_RE, 0);
    } else if (verdict.kind === 'plate') {
      spans = findSpans(compact, map, /(\d{2,3})[가-힣]{1,2}(\d{4})/, 0);
    } else if (verdict.kind === 'name') {
      spans = findSpans(compact, map, NAME_TITLE_RE, 1);
      if (!spans.length) spans = findSpans(compact, map, NAME_LABEL_RE, 2);
    } else if (verdict.kind === 'emp') {
      spans = findSpans(compact, map, EMP_LABEL_RE, 2);
    } else if (verdict.kind === 'company' && verdict.why === 'org') {
      /* 문서: 「㈜대한테크」처럼 법인 표기 + 상호만 덮는다(그 줄의 작업 내용은 남긴다) */
      spans = findSpans(compact, map, DOC_ORG_RE, 0);
      if (!spans.length) {
        var i3 = compact.indexOf(squeeze(lineText));
        if (i3 >= 0) spans.push({ s: map[i3], e: map[i3 + squeeze(lineText).length - 1] });
      }
    } else if (verdict.kind === 'company' || verdict.kind === 'dept') {
      var i2 = compact.indexOf(squeeze(lineText));
      if (i2 >= 0) spans.push({ s: map[i2], e: map[i2 + squeeze(lineText).length - 1] });
    } else if (verdict.kind === 'number') {
      spans = findSpans(compact, map, /\d{6,}/, 0);
    }

    /* 안전 문구가 섞인 구간은 통째로 덮지 않는다 — 남길 글자는 남긴다
       (단, 내가 지정한 회사명·부서·책임자 term 은 예외 — 사용자가 가리라고 한 값이다) */
    spans = spans.filter(function (sp) {
      var t = chars.slice(sp.s, sp.e + 1).map(function (c) { return c.ch; }).join('');
      return !SAFE_RE.test(t);
    });
    return spansToBoxes(chars, spans.concat(termSpans));
  }

  /* 문서 모드 — 한 줄에서 「가릴 패턴을 전부」 찾는다.
     사진 판정(blurSpansFor)은 줄을 하나의 종류로만 보지만, 문서는 「작업책임자: 홍길동 과장  연락처: 010-…」처럼
     한 줄에 이름과 전화가 같이 온다. 종류를 하나만 골라 가리면 다른 쪽이 그대로 남는다. */
  var DOC_PATTERNS = [
    { re: EMAIL_RE, gi: 0 },
    { re: PHONE_RE, gi: 0 },
    { re: BIZ_RE, gi: 0 },
    { re: RRN_RE, gi: 0 },
    { re: CORP_RE, gi: 0 },
    { re: /(\d{2,3})[가-힣]{1,2}(\d{4})/, gi: 0 },   /* 번호판 */
    { re: EMP_LABEL_RE, gi: 2 },
    { re: NAME_TITLE_RE, gi: 1, name: true },
    { re: NAME_LABEL_RE, gi: 2, name: true },
    { re: DOC_ORG_RE, gi: 0 }
  ];
  function spansForDoc(words, lineText) {
    var chars = charsOfLine(words);
    if (!chars.length) return [];
    var cm = compactOf(chars);
    var compact = cm.compact, map = cm.map;
    var spans = [], termSpans = [];
    termTokens().forEach(function (tk) {
      var i = compact.indexOf(tk.t);
      while (i >= 0) {
        termSpans.push({ s: map[i], e: map[i + tk.t.length - 1] });
        i = compact.indexOf(tk.t, i + 1);
      }
    });
    DOC_PATTERNS.forEach(function (pt) {
      try {
        findSpans(compact, map, pt.re, pt.gi, pt.name ? nameLike : null).forEach(function (sp) { spans.push(sp); });
      } catch (e) { /* 패턴 하나가 실패해도 나머지는 그대로 */ }
    });
    spans = spans.filter(function (sp) {
      var t = chars.slice(sp.s, sp.e + 1).map(function (c) { return c.ch; }).join('');
      return !SAFE_RE.test(t);
    });
    var boxes = spansToBoxes(chars, spans.concat(termSpans));
    /* 같은 글자를 두 규칙이 잡으면 상자가 겹친다 — 눈에 잘게 보이지 않게 합친다 */
    return mergeOverlap(boxes);
  }

  function mergeOverlap(boxes) {
    var out = [];
    boxes.forEach(function (b) {
      for (var i = 0; i < out.length; i++) {
        var a = out[i];
        var x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y);
        var x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
        var ov = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
        var un = a.w * a.h + b.w * b.h - ov;
        if (un > 0 && ov / un > 0.28) {
          var nx0 = Math.min(a.x, b.x), ny0 = Math.min(a.y, b.y);
          var nx1 = Math.max(a.x + a.w, b.x + b.w), ny1 = Math.max(a.y + a.h, b.y + b.h);
          out[i] = { x: nx0, y: ny0, w: nx1 - nx0, h: ny1 - ny0 };
          return;
        }
      }
      out.push(b);
    });
    return out;
  }

  /* ================================================== 사진 한 장 스캔(①②③) */
  var MAX_REGIONS = 26;
  T.MAX_REGIONS = MAX_REGIONS;

  /* canvas → {regions:[{x,y,w,h,kind,text,conf}], kept:[{x,y,w,h,text,why}], engine, ms} */
  T.scan = async function (canvas, opts) {
    opts = opts || {};
    var t0 = nowMs();
    var out = { regions: [], kept: [], engine: 'detect', ms: 0, loadMs: 0, error: '', candidates: 0, ocr: false, detectMs: 0 };
    if (!canvas || !canvas.width) return out;
    var det = T.detect(canvas, opts);
    out.candidates = det.regions.length;
    out.detectMs = det.ms;
    if (!det.regions.length) { out.ms = Math.round(nowMs() - t0); return out; }
    if (!settings.ocr) { out.error = 'ocr_off'; out.ms = Math.round(nowMs() - t0); return out; }

    /* 큰 상자부터 — 글자가 큰 표지·명찰을 먼저 읽는다(같은 줄이 겹쳐 잡힌 것은 하나만) */
    var uniq = [];
    det.regions.forEach(function (b) {
      for (var q = 0; q < uniq.length; q++) if (iou(b, uniq[q]) > 0.55) return;
      uniq.push(b);
    });
    var list = uniq.sort(function (a, b) { return (b.w * b.h) - (a.w * a.h); }).slice(0, opts.maxRegions || MAX_REGIONS);
    var worker;
    try {
      worker = await ensureOcr();
    } catch (e) {
      out.error = 'ocr_unavailable';
      out.ms = Math.round(nowMs() - t0);
      return out;
    }
    out.ocr = true;
    out.engine = 'tesseract.js-ko';
    OCR.crops = 0;
    var blur = [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      var read = null;
      try { read = await readRegion(worker, canvas, r, 7); } catch (e) { read = null; }
      OCR.crops++;
      if (!read || !read.words.length) {
        /* 한 줄 모드로 못 읽으면 단일 블록 모드로 한 번 더 — 색 배경·기울어진 글자 보정 */
        try { read = await readRegion(worker, canvas, r, 6); } catch (e) { read = null; }
        OCR.crops++;
      }
      if (!read || !read.words.length) {
        out.kept.push({ x: r.x, y: r.y, w: r.w, h: r.h, text: '', why: 'noread' });
        continue;
      }
      var line = read.words.map(function (w) { return w.text; }).join(' ');
      var verdict = T.classifyLine(line, { mode: opts.mode || 'photo' });
      if (!verdict.blur) {
        out.kept.push({ x: r.x, y: r.y, w: r.w, h: r.h, text: line, why: verdict.why });
        continue;
      }
      var parts = blurSpansFor(read.words, verdict, line);
      if (!parts.length) {
        /* 줄은 개인정보인데 구간을 못 골랐으면 줄 전체를 덮는다(놓침 방지) */
        blur.push({ x: r.x, y: r.y, w: r.w, h: r.h, kind: verdict.kind, text: line, conf: read.words[0].conf });
        continue;
      }
      parts.forEach(function (b) {
        /* 상자 밖으로 튀는 글자 상자는 OCR 잡음 — 읽어 낸 그 줄(r) 안으로 잘라 낸다 */
        var padX = Math.max(2, b.h * 0.22), padY = Math.max(1, b.h * 0.16);
        var bx = Math.max(r.x, b.x - padX), by = Math.max(r.y, b.y - padY);
        var bx2 = Math.min(r.x + r.w, b.x + b.w + padX);
        var by2 = Math.min(r.y + r.h, b.y + b.h + padY);
        if (bx2 - bx < 4 || by2 - by < 4) {
          bx = r.x; by = r.y; bx2 = r.x + r.w; by2 = r.y + r.h;
        }
        blur.push({ x: bx, y: by, w: bx2 - bx, h: by2 - by, kind: verdict.kind, text: line, conf: read.words[0].conf });
      });
    }
    /* 한 줄 모드(7)로 돌렸으면 다음 사진을 위해 기본값으로 되돌린다 */
    try { await worker.setParameters({ tessedit_pageseg_mode: '7' }); } catch (e) { /* ignore */ }
    out.regions = mergeLineBoxes(dedupe(blur));
    out.ms = Math.round(nowMs() - t0);
    OCR.lastMs = out.ms;
    out.loadMs = Math.round(OCR.loadMs);
    return out;
  };

  /* ======================================= ①-b 문서(표·스캔) 줄 찾기 — OCR 한 번
     사진용 detect() 는 「표 테두리에 연결된 한 덩어리」를 글자 줄로 나누기 어렵다.
     문서는 배경이 흰 종이라 OCR 에 페이지 전체를 한 번에 넘기고(PSM 6 = 균일 블록),
     돌려받은 단어의 위치로 줄을 구성한 뒤 줄마다 「가릴지/남길지」를 판정한다.
     줄 수가 20~40줄이라 줄마다 따로 자르는 것보다 빠르고, 표의 칸 경계도 그대로 나온다. */
  function toDocCanvas(canvas, side) {
    var W = canvas.width, H = canvas.height;
    var sc = Math.min(1, (side || 1600) / Math.max(W, H));
    var w = Math.max(32, Math.round(W * sc)), h = Math.max(32, Math.round(H * sc));
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    try { ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; } catch (e) { /* ignore */ }
    ctx.drawImage(canvas, 0, 0, w, h);
    return { canvas: c, dataUrl: c.toDataURL('image/png'), w: w, h: h, scale: sc };
  }

  /* 단어 상자 → 줄 묶음 (표의 행 단위). OCR 은 읽은 순서가 들쭉날쭉해서 좌표로 다시 묶는다. */
  function groupLines(words) {
    var ws = (words || []).map(function (b) {
      var bb = (b && b.bbox) || {};
      return {
        text: String((b && b.text) || '').replace(/\s+/g, ' ').trim(),
        conf: typeof b.confidence === 'number' ? b.confidence / 100 : 0,
        x: bb.x0 || 0, y: bb.y0 || 0,
        w: Math.max(1, (bb.x1 || 0) - (bb.x0 || 0)),
        h: Math.max(1, (bb.y1 || 0) - (bb.y0 || 0))
      };
    }).filter(function (w) { return w.text && w.h >= 4; });
    ws.sort(function (a, b) { return (a.y + a.h / 2) - (b.y + b.h / 2); });
    var lines = [];
    ws.forEach(function (w) {
      var cy = w.y + w.h / 2;
      var cur = lines.length ? lines[lines.length - 1] : null;
      if (cur) {
        var lineCy = cur.cy;
        var tol = Math.max(w.h, cur.h) * 0.55;
        if (Math.abs(cy - lineCy) <= tol) {
          cur.words.push(w);
          cur.cy = (cur.cy * (cur.words.length - 1) + cy) / cur.words.length;
          cur.h = Math.max(cur.h, w.h);
          return;
        }
      }
      lines.push({ cy: cy, h: w.h, words: [w] });
    });
    lines.forEach(function (l) { l.words.sort(function (a, b) { return a.x - b.x; }); });
    lines.sort(function (a, b) { return a.cy - b.cy; });
    return lines;
  }

  /* 가림 상자를 「걸친 단어 전체」로 넓힌다.
     OCR 이 내놓는 단어 상자는 글자 폭과 조금씩 어긋나서, 글자 위치만 믿으면
     이름의 첫 글자나 전화번호 끝자리가 남는다. 개인정보는 대개 한 낱말로 찍히므로
     상자에 조금이라도 걸친 단어는 통째로 덮는 편이 안전하다. */
  function expandToWords(b, words) {
    var x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
    (words || []).forEach(function (w) {
      var ix = Math.min(x1, w.x + w.w) - Math.max(x0, w.x);
      var iy = Math.min(y1, w.y + w.h) - Math.max(y0, w.y);
      if (ix <= 0 || iy <= 0) return;
      var ov = ix * iy, wa = Math.max(1, w.w * w.h);
      if (ov / wa >= 0.18) {
        x0 = Math.min(x0, w.x); y0 = Math.min(y0, w.y);
        x1 = Math.max(x1, w.x + w.w); y1 = Math.max(y1, w.y + w.h);
      }
    });
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /* 문서 한 장 → {regions(가릴 곳), kept(남긴 줄), lines, ms, error} */
  T.scanDoc = async function (canvas, opts) {
    opts = opts || {};
    var t0 = nowMs();
    var out = { regions: [], kept: [], engine: 'tesseract.js-ko', ms: 0, error: '', lines: 0, ocr: false, chars: 0, mode: 'doc' };
    if (!canvas || !canvas.width) return out;
    if (!settings.ocr) { out.error = 'ocr_off'; return out; }
    var prep = toDocCanvas(canvas, opts.side || 1600);
    var worker;
    try {
      worker = await ensureOcr();
    } catch (e) {
      out.error = 'ocr_unavailable';
      out.ms = Math.round(nowMs() - t0);
      return out;
    }
    out.ocr = true;
    try { await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' }); } catch (e) { /* ignore */ }
    var res = null;
    try { res = await worker.recognize(prep.dataUrl); } catch (e) { out.error = 'ocr_failed'; out.ms = Math.round(nowMs() - t0); return out; }
    try { await worker.setParameters({ tessedit_pageseg_mode: '7' }); } catch (e) { /* ignore */ }
    OCR.crops++;
    var data = (res && res.data) || {};
    var words = data.words || [];
    if (!words.length && data.lines && data.lines.length) {
      data.lines.forEach(function (l) { (l.words || []).forEach(function (w) { w.bbox = w.bbox || l.bbox; words.push(w); }); });
    }
    var lines = groupLines(words);
    out.lines = lines.length;
    var sx = canvas.width / prep.w, sy = canvas.height / prep.h;
    var maxLines = opts.maxLines || 80;
    if (opts.detail) out.detail = [];
    lines.slice(0, maxLines).forEach(function (ln) {
      var text = ln.words.map(function (w) { return w.text; }).join(' ');
      out.chars += text.replace(/\s/g, '').length;
      var verdict = T.classifyLine(text, { mode: 'doc' });
      var dbg = opts.detail ? { text: text, y: Math.round(ln.cy * sy), verdict: verdict, words: ln.words.map(function (w) { return [w.text, Math.round(w.x), Math.round(w.w)]; }) } : null;
      if (opts.detail) out.detail.push(dbg);
      if (!verdict.blur) {
        out.kept.push({ text: text, why: verdict.why, y: Math.round(ln.cy * sy) });
        return;
      }
      /* 단어 좌표를 원본 캔버스 좌표로 옮긴 뒤 글자 구간만 덮을 상자를 만든다 */
      var words2 = ln.words.map(function (w) {
        return { text: w.text, x: w.x * sx, y: w.y * sy, w: w.w * sx, h: w.h * sy, conf: w.conf };
      });
      var parts = spansForDoc(words2, text).map(function (b) { return expandToWords(b, words2); });
      if (dbg) dbg.parts = parts.map(function (b) { return [Math.round(b.x), Math.round(b.y), Math.round(b.w), Math.round(b.h)]; });
      if (!parts.length) {
        /* 줄은 개인정보인데 구간을 못 골랐으면 그 줄 전체(단어 상자 범위)를 덮는다 */
        var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        words2.forEach(function (w) {
          if (w.x < x0) x0 = w.x;
          if (w.y < y0) y0 = w.y;
          if (w.x + w.w > x1) x1 = w.x + w.w;
          if (w.y + w.h > y1) y1 = w.y + w.h;
        });
        parts = [{ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }];
      }
      parts.forEach(function (b) {
        /* 글자 상자는 OCR 이 잡은 글자 폭에서 조금씩 어긋난다 — 앞뒤로 반 글자씩 넓혀
           이름의 첫 글자나 전화번호 끝자리가 남지 않게 한다(문서는 라벨이 조금 가려도 무관). */
        var padX = Math.max(6, b.h * 0.5), padY = Math.max(2, b.h * 0.15);
        var bx = Math.max(0, b.x - padX), by = Math.max(0, b.y - padY);
        var bx2 = Math.min(canvas.width, b.x + b.w + padX), by2 = Math.min(canvas.height, b.y + b.h + padY);
        if (bx2 - bx < 6 || by2 - by < 6) return;
        out.regions.push({
          x: bx, y: by, w: bx2 - bx, h: by2 - by,
          kind: verdict.kind, text: text, conf: ln.words[0] ? ln.words[0].conf : 0
        });
      });
    });
    out.regions = dedupe(out.regions);
    out.ms = Math.round(nowMs() - t0);
    OCR.lastMs = out.ms;
    return out;
  };

  /* 같은 줄의 단어 상자를 하나로 — 가린 곳이 잘게 흩어져 보이지 않게 */
  function mergeLineBoxes(list) {
    var out = [];
    list.forEach(function (b) {
      var merged = false;
      for (var i = 0; i < out.length; i++) {
        var a = out[i];
        var hAvg = (a.h + b.h) / 2;
        var ov = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        var gap = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
        if (ov > hAvg * 0.6 && gap < hAvg * 0.9 && a.kind === b.kind) {
          var x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y);
          var x1 = Math.max(a.x + a.w, b.x + b.w), y1 = Math.max(a.y + a.h, b.y + b.h);
          out[i] = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, kind: a.kind, text: (a.text + ' ' + b.text).trim(), conf: Math.min(a.conf || 1, b.conf || 1) };
          merged = true;
          break;
        }
      }
      if (!merged) out.push(b);
    });
    /* 모자이크가 잘 보이게 최소 크기를 준다 */
    out.forEach(function (b) {
      var minH = 10;
      if (b.h < minH) { var add = (minH - b.h) / 2; b.y = Math.max(0, b.y - add); b.h = minH; }
    });
    return out;
  }

  /* 가림 종류 이름 — 화면 표시용 */
  T.kindLabel = function (kind) {
    var map = {
      phone: '전화번호', plate: '번호판', email: '이메일', id: '주민·사업자번호',
      number: '숫자열(사번·계약번호)', name: '이름', company: '회사·사업장명', dept: '부서명', emp: '사번'
    };
    return map[kind] || '개인정보';
  };
})();
