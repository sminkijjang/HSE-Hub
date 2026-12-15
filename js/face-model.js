/* ============================================================================
   HSE Insight Hub — 온디바이스 얼굴 검출 엔진  ·  js/face-model.js
   · YuNet(초경량 얼굴 검출, MIT © 2020 Shiqi Yu)을 **순수 JS**로 추론한다.
     WASM·CDN·외부 API 를 쓰지 않고, 저장소 안의 모델 파일 하나
     (assets/vendor/face/yunet-2026may.model, 약 210KB)만 받는다.
   · 정면 · 옆모습(측면) · 안경 쓴 얼굴을 모두 잡는다(WIDER Face Hard AP 0.75).
   · 이 파일은 window 와 Worker 양쪽에서 쓸 수 있다(둘 다 self.HSEFace 로 노출).
   · 모델을 못 받으면 isReady() === false 로 남고, 호출한 쪽이 수동 가리기로 안내한다.
   · 모델 파일 형식/build: scripts/build-face-model.py 참고.
   ========================================================================== */
(function (root) {
  'use strict';

  var VERSION = 1;
  var M = null;             /* {layers, heads, w:Float32Array, meta} */
  var loading = null;

  /* ------------------------------------------------------- 모델 파일 읽기 */
  function parse(buf) {
    var u8 = new Uint8Array(buf);
    if (u8.length < 13 || u8[0] !== 0x48 || u8[1] !== 0x53 || u8[2] !== 0x45 || u8[3] !== 0x46) {
      throw new Error('모델 파일 형식이 아닙니다(HSEF).');
    }
    var ver = u8[4];
    if (ver !== VERSION) throw new Error('모델 버전이 다릅니다: ' + ver);
    var jsonLen = u8[5] | (u8[6] << 8) | (u8[7] << 16) | (u8[8] << 24);
    var jsonStart = 9;
    var bytes = u8.subarray(jsonStart, jsonStart + jsonLen);
    var text = '';
    if (typeof TextDecoder === 'function') {
      text = new TextDecoder('utf-8').decode(bytes);
    } else {
      for (var i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
    }
    var meta = JSON.parse(text);
    var wStart = jsonStart + jsonLen;
    if (wStart % 4 !== 0) throw new Error('모델 파일 정렬 오류 — build-face-model.py 로 다시 만드세요.');
    /* 4바이트 정렬된 지점부터 새 버퍼로 복사 — Float32Array 뷰가 항상 안전하게 열린다 */
    var wsrc = new Float32Array(buf.slice(wStart));
    var w = new Float32Array(wsrc.length);
    w.set(wsrc);
    return { layers: meta.layers, heads: meta.heads, w: w, meta: meta };
  }

  function load(url) {
    if (M) return Promise.resolve(M);
    if (loading) return loading;
    if (typeof fetch !== 'function') return Promise.reject(new Error('fetch 없음'));
    loading = fetch(url, { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('모델을 받지 못했습니다: HTTP ' + res.status);
        return res.arrayBuffer();
      })
      .then(function (buf) {
        M = parse(buf);
        M.url = url;
        return M;
      })
      .catch(function (e) {
        loading = null;
        throw e;
      });
    return loading;
  }

  function isReady() { return !!M; }
  function meta() { return M ? M.meta : null; }

  /* ------------------------------------------------------------ 준비(전처리)
     입력 RGBA → **BGR 0~255** 실수 NHWC. 입력 크기는 32의 배수(FPN 업샘플이
     맞물리는 조건)로 올리고 남는 곳은 0(검정)으로 둔다.
     호출한 쪽(jsa-redact.js)이 긴 변 maxSide 로 줄인 ImageData 를 넘기므로
     보통은 1:1 복사만 일어난다. */
  function prepInput(rgba, iw, ih, maxSide) {
    var scale = Math.min(1, (maxSide || 320) / Math.max(iw, ih));
    var rw = Math.max(32, Math.round(iw * scale));
    var rh = Math.max(32, Math.round(ih * scale));
    var sw = Math.ceil(rw / 32) * 32;
    var sh = Math.ceil(rh / 32) * 32;
    var data = new Float32Array(sw * sh * 3);
    var xr = iw / rw, yr = ih / rh;
    for (var y = 0; y < rh; y++) {
      var sy = Math.min(ih - 1, (y * yr) | 0);
      for (var x = 0; x < rw; x++) {
        var sx = Math.min(iw - 1, (x * xr) | 0);
        var sp = (sy * iw + sx) * 4, dp = (y * sw + x) * 3;
        data[dp] = rgba[sp + 2];       /* B */
        data[dp + 1] = rgba[sp + 1];   /* G */
        data[dp + 2] = rgba[sp];       /* R */
      }
    }
    return { data: data, sw: sw, sh: sh, rw: rw, rh: rh };
  }

  /* ------------------------------------------------------------- 순전파 연산 */
  /* 3×3 일반 합성곱(가중치 [KH][KW][OC][IC], bias [OC]) — 픽셀마다 누적 배열 사용 */
  function convGen(srcT, wt, bias, outC, k, s, p, relu) {
    var ih = srcT.h, iw = srcT.w, ic = srcT.c, sd = srcT.d;
    var oh = ((ih + 2 * p - k) / s | 0) + 1;
    var ow = ((iw + 2 * p - k) / s | 0) + 1;
    var out = new Float32Array(oh * ow * outC);
    var acc = new Float32Array(outC);
    var tapStride = outC * ic;
    for (var oy = 0; oy < oh; oy++) {
      for (var ox = 0; ox < ow; ox++) {
        acc.set(bias);
        for (var ky = 0; ky < k; ky++) {
          var iy = oy * s + ky - p;
          if (iy < 0 || iy >= ih) continue;
          for (var kx = 0; kx < k; kx++) {
            var ix = ox * s + kx - p;
            if (ix < 0 || ix >= iw) continue;
            var ib = (iy * iw + ix) * ic;
            var wb = (ky * k + kx) * tapStride;
            for (var oc = 0; oc < outC; oc++) {
              var wrow = wb + oc * ic, sum = 0;
              for (var c = 0; c < ic; c++) sum += wt[wrow + c] * sd[ib + c];
              acc[oc] += sum;
            }
          }
        }
        var ob = (oy * ow + ox) * outC;
        if (relu) for (var o2 = 0; o2 < outC; o2++) { var v = acc[o2]; out[ob + o2] = v > 0 ? v : 0; }
        else for (var o3 = 0; o3 < outC; o3++) out[ob + o3] = acc[o3];
      }
    }
    return { d: out, h: oh, w: ow, c: outC };
  }

  /* 1×1 합성곱(가중치 [OC][IC]) — 출력 채널 4개를 묶어 입력 픽셀을 한 번만 읽는다 */
  function convPoint(srcT, wt, bias, outC, relu) {
    var ih = srcT.h, iw = srcT.w, ic = srcT.c, sd = srcT.d;
    var P = ih * iw;
    var out = new Float32Array(P * outC);
    for (var px = 0; px < P; px++) {
      var ib = px * ic, ob = px * outC;
      var oc = 0, c;
      /* 출력 채널 4개를 묶어 입력 픽셀을 한 번만 읽는다(가중치 재사용) */
      for (; oc + 3 < outC; oc += 4) {
        var wa = oc * ic, wb = wa + ic, wc = wb + ic, wd = wc + ic;
        var a0 = 0, a1 = 0, a2 = 0, a3 = 0;
        var b0 = 0, b1 = 0, b2 = 0, b3 = 0;
        var c0 = 0, c1 = 0, c2 = 0, c3 = 0;
        var d0 = 0, d1 = 0, d2 = 0, d3 = 0;
        for (c = 0; c + 3 < ic; c += 4) {
          var v0 = sd[ib + c], v1 = sd[ib + c + 1], v2 = sd[ib + c + 2], v3 = sd[ib + c + 3];
          a0 += wt[wa + c] * v0; a1 += wt[wa + c + 1] * v1; a2 += wt[wa + c + 2] * v2; a3 += wt[wa + c + 3] * v3;
          b0 += wt[wb + c] * v0; b1 += wt[wb + c + 1] * v1; b2 += wt[wb + c + 2] * v2; b3 += wt[wb + c + 3] * v3;
          c0 += wt[wc + c] * v0; c1 += wt[wc + c + 1] * v1; c2 += wt[wc + c + 2] * v2; c3 += wt[wc + c + 3] * v3;
          d0 += wt[wd + c] * v0; d1 += wt[wd + c + 1] * v1; d2 += wt[wd + c + 2] * v2; d3 += wt[wd + c + 3] * v3;
        }
        for (; c < ic; c++) {
          var vv = sd[ib + c];
          a0 += wt[wa + c] * vv; b0 += wt[wb + c] * vv;
          c0 += wt[wc + c] * vv; d0 += wt[wd + c] * vv;
        }
        var sa = (a0 + a1) + (a2 + a3) + bias[oc];
        var sb = (b0 + b1) + (b2 + b3) + bias[oc + 1];
        var sc = (c0 + c1) + (c2 + c3) + bias[oc + 2];
        var sdd = (d0 + d1) + (d2 + d3) + bias[oc + 3];
        out[ob + oc] = relu ? (sa > 0 ? sa : 0) : sa;
        out[ob + oc + 1] = relu ? (sb > 0 ? sb : 0) : sb;
        out[ob + oc + 2] = relu ? (sc > 0 ? sc : 0) : sc;
        out[ob + oc + 3] = relu ? (sdd > 0 ? sdd : 0) : sdd;
      }
      for (; oc < outC; oc++) {
        var wrow = oc * ic;
        var t0 = 0, t1 = 0, t2 = 0, t3 = 0;
        c = 0;
        for (; c + 3 < ic; c += 4) {
          t0 += wt[wrow + c] * sd[ib + c];
          t1 += wt[wrow + c + 1] * sd[ib + c + 1];
          t2 += wt[wrow + c + 2] * sd[ib + c + 2];
          t3 += wt[wrow + c + 3] * sd[ib + c + 3];
        }
        var sum = (t0 + t1) + (t2 + t3);
        for (; c < ic; c++) sum += wt[wrow + c] * sd[ib + c];
        var v = sum + bias[oc];
        out[ob + oc] = relu ? (v > 0 ? v : 0) : v;
      }
    }
    return { d: out, h: ih, w: iw, c: outC };
  }

  /* depthwise 3×3(가중치 [KH*KW][C]) */
  function convDepth(srcT, wt, bias, C, k, s, p, relu) {
    var ih = srcT.h, iw = srcT.w, sd = srcT.d;
    var oh = ((ih + 2 * p - k) / s | 0) + 1;
    var ow = ((iw + 2 * p - k) / s | 0) + 1;
    var out = new Float32Array(oh * ow * C);
    for (var oy = 0; oy < oh; oy++) {
      for (var ox = 0; ox < ow; ox++) {
        var ob = (oy * ow + ox) * C;
        for (var c0 = 0; c0 < C; c0++) out[ob + c0] = bias[c0];
        for (var ky = 0; ky < k; ky++) {
          var iy = oy * s + ky - p;
          if (iy < 0 || iy >= ih) continue;
          for (var kx = 0; kx < k; kx++) {
            var ix = ox * s + kx - p;
            if (ix < 0 || ix >= iw) continue;
            var ib = (iy * iw + ix) * C;
            var wb = (ky * k + kx) * C;
            var c = 0;
            for (; c + 3 < C; c += 4) {
              out[ob + c] += wt[wb + c] * sd[ib + c];
              out[ob + c + 1] += wt[wb + c + 1] * sd[ib + c + 1];
              out[ob + c + 2] += wt[wb + c + 2] * sd[ib + c + 2];
              out[ob + c + 3] += wt[wb + c + 3] * sd[ib + c + 3];
            }
            for (; c < C; c++) out[ob + c] += wt[wb + c] * sd[ib + c];
          }
        }
        if (relu) for (var c2 = 0; c2 < C; c2++) { if (out[ob + c2] < 0) out[ob + c2] = 0; }
      }
    }
    return { d: out, h: oh, w: ow, c: C };
  }

  function pool2(srcT) {
    var ih = srcT.h, iw = srcT.w, C = srcT.c, sd = srcT.d;
    var oh = (ih / 2) | 0, ow = (iw / 2) | 0;
    var out = new Float32Array(oh * ow * C);
    for (var oy = 0; oy < oh; oy++) {
      for (var ox = 0; ox < ow; ox++) {
        var ob = (oy * ow + ox) * C;
        var i0 = ((oy * 2) * iw + ox * 2) * C;
        var i1 = i0 + C, i2 = i0 + iw * C, i3 = i2 + C;
        for (var c = 0; c < C; c++) {
          var a = sd[i0 + c], b = sd[i1 + c], d = sd[i2 + c], e = sd[i3 + c];
          if (b > a) a = b; if (d > a) a = d; if (e > a) a = e;
          out[ob + c] = a;
        }
      }
    }
    return { d: out, h: oh, w: ow, c: C };
  }

  function up2(srcT) {
    var ih = srcT.h, iw = srcT.w, C = srcT.c, sd = srcT.d;
    var oh = ih * 2, ow = iw * 2;
    var out = new Float32Array(oh * ow * C);
    for (var y = 0; y < ih; y++) {
      var r0 = (y * 2) * ow, r1 = r0 + ow;
      for (var x = 0; x < iw; x++) {
        var ib = (y * iw + x) * C;
        var o0 = (r0 + x * 2) * C, o1 = o0 + C, o2 = (r1 + x * 2) * C, o3 = o2 + C;
        for (var c = 0; c < C; c++) {
          var v = sd[ib + c];
          out[o0 + c] = v; out[o1 + c] = v; out[o2 + c] = v; out[o3 + c] = v;
        }
      }
    }
    return { d: out, h: oh, w: ow, c: C };
  }

  function addT(a, b) {
    var n = a.d.length, out = new Float32Array(n), ad = a.d, bd = b.d;
    for (var i = 0; i < n; i++) out[i] = ad[i] + bd[i];
    return { d: out, h: a.h, w: a.w, c: a.c };
  }

  function reluT(a) {
    var n = a.d.length, out = new Float32Array(n), ad = a.d;
    for (var i = 0; i < n; i++) { var v = ad[i]; out[i] = v > 0 ? v : 0; }
    return { d: out, h: a.h, w: a.w, c: a.c };
  }

  /* ------------------------------------------------------------- 순전파 실행 */
  function forward(prep) {
    var t = {};
    t.input = { d: prep.data, h: prep.sh, w: prep.sw, c: 3 };
    var layers = M.layers, wt = M.w;
    var use = {};                         /* 텐서별 남은 사용 횟수 → 다 쓰면 메모리 해제 */
    var i, L;
    for (i = 0; i < layers.length; i++) {
      L = layers[i];
      use[L.in] = (use[L.in] || 0) + 1;
      if (L.in2) use[L.in2] = (use[L.in2] || 0) + 1;
    }
    for (i = 0; i < layers.length; i++) {
      L = layers[i];
      var src = t[L.in];
      if (!src) throw new Error('텐서 없음: ' + L.in);
      var res;
      if (L.op === 'conv') {
        res = convGen(src, wt.subarray(L.wo, L.wo + L.k * L.k * L.c * L.ic), wt.subarray(L.bo, L.bo + L.c), L.c, L.k, L.s, L.p, L.relu);
      } else if (L.op === 'pw') {
        res = convPoint(src, wt.subarray(L.wo, L.wo + L.c * L.ic), wt.subarray(L.bo, L.bo + L.c), L.c, L.relu);
      } else if (L.op === 'dw') {
        res = convDepth(src, wt.subarray(L.wo, L.wo + L.k * L.k * L.c), wt.subarray(L.bo, L.bo + L.c), L.c, L.k, L.s, L.p, L.relu);
      } else if (L.op === 'pool') {
        res = pool2(src);
      } else if (L.op === 'up') {
        res = up2(src);
      } else if (L.op === 'add') {
        res = addT(src, t[L.in2]);
      } else if (L.op === 'relu') {
        res = reluT(src);
      } else {
        throw new Error('알 수 없는 레이어: ' + L.op);
      }
      t[L.out] = res;
      use[L.in]--; if (use[L.in] === 0) delete t[L.in];
      if (L.in2) { use[L.in2]--; if (use[L.in2] === 0) delete t[L.in2]; }
    }
    return t;
  }

  /* ------------------------------------------------------------- 결과 해석 */
  function sig(x) { return 1 / (1 + Math.exp(-x)); }

  function iou(a, b) {
    var x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
    var x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
    var iw = x2 - x1, ih = y2 - y1;
    if (iw <= 0 || ih <= 0) return 0;
    var inter = iw * ih;
    return inter / (a.w * a.h + b.w * b.h - inter);
  }

  function nms(list, thr) {
    list.sort(function (a, b) { return b.score - a.score; });
    var keep = [];
    for (var i = 0; i < list.length; i++) {
      var drop = false;
      for (var j = 0; j < keep.length; j++) {
        if (iou(list[i], keep[j]) > thr) { drop = true; break; }
      }
      if (!drop) keep.push(list[i]);
    }
    return keep;
  }

  function decode(t, prep, scoreThr) {
    var heads = M.heads, found = [], byName = {};
    for (var i = 0; i < heads.length; i++) byName[heads[i].name] = t[heads[i].src];
    for (var si = 0; si < 3; si++) {
      var stride = [8, 16, 32][si];
      var cls = byName['cls_' + stride], obj = byName['obj_' + stride], bb = byName['bbox_' + stride];
      if (!cls || !obj || !bb) continue;
      var fw = cls.w, fh = cls.h;
      var sx = prep.sw / fw, sy = prep.sh / fh;      /* 모델 격자 → 입력 픽셀 배율 */
      var cd = cls.d, od = obj.d, bd = bb.d;
      for (var y = 0; y < fh; y++) {
        for (var x = 0; x < fw; x++) {
          var pi = y * fw + x;
          var score = Math.sqrt(sig(cd[pi]) * sig(od[pi]));
          if (score < scoreThr) continue;
          var b4 = pi * 4;
          var cx = (x + bd[b4]) * sx, cy = (y + bd[b4 + 1]) * sy;
          var w = Math.exp(bd[b4 + 2]) * sx, h = Math.exp(bd[b4 + 3]) * sy;
          if (w < 6 || h < 6) continue;
          if (w > prep.sw * 0.95 && h > prep.sh * 0.95) continue;   /* 화면 전체를 덮는 오검출 */
          found.push({ x: cx - w / 2, y: cy - h / 2, w: w, h: h, score: score });
        }
      }
    }
    return found;
  }

  /* ------------------------------------------------------------- 공개 API */
  /* detect(rgba, iw, ih, {maxSide, score, nms}) → {faces, ms, sw, sh, rw, rh} */
  function detect(rgba, iw, ih, opts) {
    opts = opts || {};
    if (!M) throw new Error('모델이 준비되지 않았습니다.');
    var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    var prep = prepInput(rgba, iw, ih, opts.maxSide || 320);
    var tensors = forward(prep);
    var raw = decode(tensors, prep, opts.score == null ? 0.6 : opts.score);
    var faces = nms(raw, opts.nms == null ? 0.3 : opts.nms);
    var t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    /* 좌표는 실제 그림(0..rw, 0..rh) 기준으로 잘라 돌려준다 */
    var out = [];
    for (var i = 0; i < faces.length && i < 20; i++) {
      var f = faces[i];
      var x = Math.max(0, f.x), y = Math.max(0, f.y);
      var x2 = Math.min(prep.rw, f.x + f.w), y2 = Math.min(prep.rh, f.y + f.h);
      if (x2 - x < 6 || y2 - y < 6) continue;
      out.push({ x: x, y: y, w: x2 - x, h: y2 - y, score: Math.round(f.score * 1000) / 1000 });
    }
    return { faces: out, ms: t1 - t0, sw: prep.sw, sh: prep.sh, rw: prep.rw, rh: prep.rh, n: faces.length };
  }

  root.HSEFace = {
    load: load,
    isReady: isReady,
    meta: meta,
    detect: detect,
    version: VERSION
  };
})(typeof self !== 'undefined' ? self : this);
