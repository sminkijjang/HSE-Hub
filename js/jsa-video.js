/* ============================================================================
   HSE Insight Hub — JSA 사진 칸에서 「동영상」을 받아 장면 스냅샷 뽑기 · js/jsa-video.js
   ============================================================================
   · 현장에서 영상(MP4·MOV·M4V·WEBM)을 찍어 오는 경우가 많아, 사진 칸에 영상을 그대로
     끌어다 놓으면 브라우저 안에서만 균일 간격의 핵심 장면(최대 6장)을 뽑는다.
   · 원본 영상은 서버로 보내지 않는다 — <video> 로 읽어 <canvas> 에 그린 뒤 JPEG 로 만든다.
     뽑은 장면은 일반 사진과 똑같이 얼굴·개인정보 글자 자동 가림과 가림 편집을 거친다.
   · iOS Safari 는 화면에 붙지 않은 <video> 로는 디코딩·구간 이동을 거의 하지 않는다.
     그래서 화면 밖(2px·투명)에 붙여 디코더가 실제로 움직이게 한다(display:none 금지).
   · 정리 — 임시 요소·blob URL·타이머·이벤트는 dispose() 한 곳에서 지운다.
   ========================================================================== */
(function () {
  'use strict';

  var V = { el: null, url: null, timers: [], listeners: [] };
  var CFG = {
    maxSide: 1280,        /* 프레임 긴 변(전송 사진과 같은 기준) */
    quality: 0.74,
    maxFrames: 20,
    minFrames: 2,
    metaMs: 8000,         /* 메타데이터 대기 */
    seekMs: 9000,         /* 구간 이동 대기 */
    frameMs: 500,         /* seek 후 다음 프레임 그리기 대기 */
    blackMaxLum: 26,      /* 완전 검은 화면 판별 */
    flatSd: 3.2           /* 단색(빈) 화면 판별 */
  };
  var M = window.JSAVideo = {};

  function isVideo(file) {
    if (!file) return false;
    var t = String(file.type || '');
    if (/^video\//i.test(t)) return true;
    return /\.(mp4|mov|m4v|webm|ogv|avi|3gp)$/i.test(String(file.name || ''));
  }
  M.isVideo = isVideo;
  M.config = CFG;

  /* ---------------------------------------------- 컨테이너·코덱·디코더 능력 (F34-04)
     확장자만으로 성공을 보장하지 않는다. 파일 앞부분의 ftyp/EBML 과 코덱 fourcc 를 읽어
     이 기기·브라우저의 video.canPlayType 결과와 대조한다. 예: iPhone MOV H.264/HEVC,
     Android MP4 H.264/HEVC, WebM VP8/VP9, 일부 AV1. */
  var CODEC_LABEL = { h264: 'H.264(avc1)', hevc: 'HEVC(H.265)', vp9: 'VP9', vp8: 'VP8', av1: 'AV1', unknown: '알 수 없는 코덱' };
  M.codecLabel = function (c) { return CODEC_LABEL[c] || c || ''; };
  function latin1(u8) {
    var s = '', chunk = 8192;
    for (var i = 0; i < u8.length; i += chunk) {
      s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + chunk)));
    }
    return s;
  }
  function sniffContainer(u8) {
    if (!u8 || !u8.length) return '';
    function asc(a, b) { var s = ''; for (var i = a; i < b && i < u8.length; i++) s += String.fromCharCode(u8[i]); return s; }
    if (asc(4, 8) === 'ftyp') {
      var brand = asc(8, 12).toLowerCase();
      if (brand === 'qt  ') return 'mov';
      return 'mp4';
    }
    if (u8[0] === 0x1A && u8[1] === 0x45 && u8[2] === 0xDF && u8[3] === 0xA3) return 'webm';
    return '';
  }
  function detectCodec(u8, container) {
    if (!u8 || !u8.length) return 'unknown';
    var s = latin1(u8.subarray(0, Math.min(u8.length, 600000)));
    if (/V_VP9/.test(s)) return 'vp9';
    if (/V_VP8/.test(s)) return 'vp8';
    if (/V_AV1/.test(s)) return 'av1';
    if (/V_MPEG4\/ISO\/AVC/.test(s)) return 'h264';
    if (/hvc1|hev1/.test(s)) return 'hevc';
    if (/avc1|avc3/.test(s)) return 'h264';
    if (/vp09/.test(s)) return 'vp9';
    if (/vp08/.test(s)) return 'vp8';
    if (/av01/.test(s)) return 'av1';
    return 'unknown';
  }
  function mimeFor(container, codec) {
    var c = container || 'mp4';
    if (codec === 'vp9') return 'video/webm; codecs="vp9"';
    if (codec === 'vp8') return 'video/webm; codecs="vp8"';
    if (codec === 'h264') return 'video/mp4; codecs="avc1.42E01E"';
    if (codec === 'hevc') return 'video/mp4; codecs="hvc1.1.6.L93.B0"';
    if (codec === 'av1') return 'video/mp4; codecs="av01.0.05M.08"';
    if (c === 'webm') return 'video/webm';
    if (c === 'mov') return 'video/quicktime';
    return 'video/mp4';
  }
  M.probe = async function (file) {
    var out = { isVideo: isVideo(file), container: '', codec: '', codecLabel: '', supported: null, reason: '', canPlay: '' };
    var u8 = new Uint8Array(0);
    try {
      if (file && typeof file.slice === 'function') {
        var b = file.slice(0, 600000);
        if (b && b.arrayBuffer) u8 = new Uint8Array(await b.arrayBuffer());
      } else if (file && typeof file.arrayBuffer === 'function') {
        u8 = new Uint8Array(await file.arrayBuffer()).subarray(0, 600000);
      }
    } catch (e) { u8 = new Uint8Array(0); }
    out.container = sniffContainer(u8);
    out.codec = detectCodec(u8, out.container);
    out.codecLabel = CODEC_LABEL[out.codec] || CODEC_LABEL.unknown;
    var mime = mimeFor(out.container, out.codec);
    out.mime = mime;
    try {
      var el = document.createElement('video');
      if (el && typeof el.canPlayType === 'function') {
        var r = el.canPlayType(mime) || '';
        out.canPlay = r;
        if (r === '') {
          out.supported = false;
          out.reason = 'unsupported_codec:' + out.codec;
        } else {
          out.supported = true;
        }
      }
    } catch (e) { out.supported = null; }
    return out;
  };

  function nowMs() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }
  function fmtStamp(t) {
    var ms = Math.max(0, Math.round((Number(t) || 0) * 1000));
    var m = Math.floor(ms / 60000), r = Math.floor(ms / 1000) % 60;
    var fraction = ('00' + (ms % 1000)).slice(-3);
    return (m < 10 ? '0' : '') + m + '분' + (r < 10 ? '0' : '') + r + '.' + fraction + '초';
  }
  M.fmtStamp = fmtStamp;

  function addTimer(fn, ms) {
    var id = setTimeout(function () { fn(); }, ms);
    V.timers.push(id);
    return id;
  }
  function on(el, name, fn, opts) {
    el.addEventListener(name, fn, opts);
    V.listeners.push([el, name, fn, opts]);
  }
  function off(el, name, fn, opts) {
    try { el.removeEventListener(name, fn, opts); } catch (e) { /* ignore */ }
  }

  function dispose() {
    V.timers.forEach(function (id) { clearTimeout(id); });
    V.timers = [];
    V.listeners.forEach(function (r) {
      try { r[0].removeEventListener(r[1], r[2], r[3]); } catch (e) { /* ignore */ }
    });
    V.listeners = [];
    var el = V.el;
    if (el) {
      try { el.pause(); } catch (e) { /* ignore */ }
      try { el.removeAttribute('src'); } catch (e) { /* ignore */ }
      try { el.load(); } catch (e) { /* ignore */ }
      try { if (el.parentNode) el.parentNode.removeChild(el); } catch (e) { /* ignore */ }
    }
    if (V.url) { try { URL.revokeObjectURL(V.url); } catch (e) { /* ignore */ } }
    V.el = null; V.url = null;
  }
  M.dispose = dispose;

  function mount(el) {
    try {
      el.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;';
      el.setAttribute('aria-hidden', 'true');
      el.setAttribute('tabindex', '-1');
      el.muted = true;
      el.playsInline = true;
      el.setAttribute('playsinline', '');
      el.preload = 'auto';
      document.body.appendChild(el);
    } catch (e) { /* ignore */ }
  }

  function waitReady(el, minState, ms) {
    return new Promise(function (resolve) {
      if (el.readyState >= minState) return resolve(true);
      var done = false;
      var fin = function (ok) {
        if (done) return;
        done = true;
        off(el, 'loadedmetadata', tick); off(el, 'loadeddata', tick);
        off(el, 'canplay', tick); off(el, 'error', onErr);
        resolve(ok);
      };
      var tick = function () { if (el.readyState >= minState) fin(true); };
      var onErr = function () { fin(false); };
      on(el, 'loadedmetadata', tick);
      on(el, 'loadeddata', tick);
      on(el, 'canplay', tick);
      on(el, 'error', onErr);
      addTimer(function () { fin(el.readyState >= minState); }, ms || CFG.metaMs);
    });
  }

  /* iOS 디코더 깨우기 — 아주 잠깐 재생했다 멈춘다 */
  function wake(el) {
    return new Promise(function (resolve) {
      var done = false;
      var fin = function () {
        if (done) return;
        done = true;
        try { el.pause(); } catch (e) { /* ignore */ }
        resolve();
      };
      addTimer(fin, 700);
      try {
        var p = el.play();
        if (p && p.then) p.then(function () { addTimer(fin, 120); }, fin);
        else addTimer(fin, 200);
      } catch (e) { fin(); }
    });
  }

  function seekTo(el, t, timeoutMs) {
    return new Promise(function (resolve) {
      var target = Math.max(0, Math.min(t, Math.max(0, (el.duration || 0) - Math.min(0.001, (el.duration || 0) / 2))));
      if (Math.abs((el.currentTime || 0) - target) < 0.03 && el.readyState >= 2) return resolve(true);
      var done = false;
      var fin = function (ok) {
        if (done) return;
        done = true;
        off(el, 'seeked', onSeeked);
        off(el, 'error', onErr);
        resolve(ok);
      };
      var onSeeked = function () { addTimer(function () { fin(true); }, 60); };
      var onErr = function () { fin(false); };
      on(el, 'seeked', onSeeked);
      on(el, 'error', onErr);
      addTimer(function () { fin(Math.abs((el.currentTime || 0) - target) < 0.35); }, timeoutMs || CFG.seekMs);
      try { el.currentTime = target; } catch (e) { fin(false); }
    });
  }

  /* 프레임 통계 — 완전 검은/단색 화면 거르기 */
  function frameStats(ctx) {
    var n = 24;
    var sc = document.createElement('canvas');
    sc.width = n; sc.height = n;
    var sx = sc.getContext('2d');
    var data;
    try {
      sx.drawImage(ctx.canvas, 0, 0, n, n);
      data = sx.getImageData(0, 0, n, n).data;
    } catch (e) { return null; }
    var count = 0, sum = 0, sum2 = 0, max = 0;
    for (var i = 0; i < data.length; i += 4) {
      var l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      sum += l; sum2 += l * l;
      if (l > max) max = l;
      count++;
    }
    var mean = count ? sum / count : 0;
    var sd = count ? Math.sqrt(Math.max(0, sum2 / count - mean * mean)) : 0;
    return { mean: mean, max: max, sd: sd };
  }

  function drawFrame(el, localOnly) {
    var sw = el.videoWidth, sh = el.videoHeight;
    if (!sw || !sh) return { err: 'no_size' };
    var scale = Math.min(1, CFG.maxSide / Math.max(sw, sh));
    var cw = Math.max(1, Math.round(sw * scale)), ch = Math.max(1, Math.round(sh * scale));
    var cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    var ctx = cv.getContext('2d');
    try { ctx.drawImage(el, 0, 0, cw, ch); } catch (e) { return { err: 'draw_error' }; }
    var st = frameStats(ctx);
    if (st && st.max <= CFG.blackMaxLum) return { blank: 'black' };
    if (st && st.sd < CFG.flatSd) return { blank: 'flat' };
    if (localOnly) return st ? {observed:true} : {err:'stats_unavailable'}; // no JPEG or image retention
    var dataUrl;
    try {
      dataUrl = cv.toDataURL('image/jpeg', CFG.quality);
      if ((dataUrl.split(',')[1] || '').length > 150000) {
        var candidate = cv.toDataURL('image/jpeg', 0.62);
        if (candidate.length < dataUrl.length) dataUrl = candidate;
      }
    } catch (e) { return { err: 'encode_error' }; }
    return { dataUrl: dataUrl, b64: dataUrl.split(',')[1] || '', w: cw, h: ch };
  }

  /* 장면 수 — 길이에 따라 2~6장(짧은 영상에 과하게 뽑지 않는다) */
  function pickCount(duration, want, mode) {
    if (want) return Math.max(1, Math.min(CFG.maxFrames, Math.floor(Number(want)) || 1));
    var d = Math.max(0, Number(duration) || 0);
    if (mode === 'detailed') {
      if (d <= 5) return 3;
      if (d <= 15) return 5;
      if (d <= 45) return 8;
      if (d <= 90) return 12;
      if (d <= 180) return 16;
      return CFG.maxFrames;
    }
    if (d <= 5) return 2;
    if (d <= 15) return 3;
    if (d <= 45) return 4;
    if (d <= 90) return 5;
    return 6;
  }
  M.pickCount = pickCount;

  /* 영상 파일 → {frames:[{dataUrl,b64,w,h,ts,t}], duration, w,h, skipped, error} */
  M.snapshot = async function (file, opts) {
    opts = opts || {};
    var out = { frames: [], duration: 0, w: 0, h: 0, skipped: [], error: '', ms: 0, container: '', codec: '', codecLabel: '' };
    if (!file) { out.error = 'no_file'; return out; }
    var t0 = nowMs();
    /* 코덱·디코더 능력 먼저 확인 — 지원하지 않는 코덱은 오류/멈춤 대신 명확한 안내 */
    try {
      var pr = await M.probe(file);
      out.container = pr.container; out.codec = pr.codec; out.codecLabel = pr.codecLabel;
      if (pr.supported === false) {
        out.error = 'unsupported_codec' + (pr.codec && pr.codec !== 'unknown' ? (':' + pr.codec) : '');
        out.ms = Math.round(nowMs() - t0);
        return out;
      }
    } catch (e) { /* probe 실패 → 평소처럼 디코드 시도 */ }
    dispose();
    var el = document.createElement('video');
    V.el = el;
    try { V.url = URL.createObjectURL(file); } catch (e) { out.error = 'blob'; return out; }
    el.src = V.url;
    mount(el);
    var ready = await waitReady(el, 1, CFG.metaMs);
    if (!ready) {
      var e0 = el.error ? ('code ' + (el.error.code || '?') + ' / ' + (el.error.message || '')) : '';
      var errCode = (el.error && (el.error.code === 4 || el.error.code === 3)) ? 'unsupported_codec' : 'meta_failed';
      dispose();
      out.error = errCode + (e0 ? ' (' + e0 + ')' : '');
      out.ms = Math.round(nowMs() - t0);
      return out;
    }
    out.duration = el.duration || 0;
    out.w = el.videoWidth || 0;
    out.h = el.videoHeight || 0;
    var requested = pickCount(out.duration, opts.count, opts.mode);
    var maxCount = typeof opts.maxCount === 'number' ? Math.max(0, Math.floor(opts.maxCount)) : requested;
    var want = Math.min(requested, maxCount);
    out.requestedCount = requested; out.excludedForSlots = requested-want;
    await waitReady(el, 2, 4000);
    await wake(el);

    var dur = out.duration;
    out.boundaryCoverage = {start:false,end:false,localOnly:true,observations:[]};
    if (!Number.isFinite(dur) || dur <= 0) { dispose(); out.error = 'invalid_duration'; out.ms = Math.round(nowMs() - t0); return out; }
    // Seek-position evidence only: near-end is not proof of the final decoded frame.
    var last = Math.max(0, dur - Math.min(0.001, dur / 2));
    var step = want ? dur / want : 0;
    var seen = new Set(), previous = -1;
    for (var i = 0; i < want; i++) {
      var target = dur * ((i + 0.5) / want); // retain historical interior coverage
      var tolerance = Math.min(0.08, step / 2);
      var got = null, why = '';
      for (var at = 0; at < 3; at++) {
        var jitter = at === 0 ? 0 : (at % 2 ? 1 : -1) * Math.min(0.3, step * 0.2);
        var t = Math.max(0, Math.min(target + jitter, last));
        var ok = await seekTo(el, t);
        if (!ok) { why = 'seek'; continue; }
        var actual = Number(el.currentTime);
        if (!Number.isFinite(actual) || Math.abs(actual - t) > tolerance || el.readyState < 2 || el.seeking) { why = 'off_target'; continue; }
        var stamp = Math.round(actual * 1000);
        if (seen.has(stamp) || stamp <= previous) { why = 'duplicate'; continue; }
        var shot = drawFrame(el);
        if (shot.blank) { why = shot.blank; continue; }
        if (shot.err) { why = shot.err; continue; }
        got = shot;
        break;
      }
      if (got) {
        seen.add(stamp); previous = stamp;
        out.frames.push({
          dataUrl: got.dataUrl, b64: got.b64, w: got.w, h: got.h,
          t: Math.round(actual * 1000) / 1000,
          ts: fmtStamp(actual)
        });
      } else {
        out.skipped.push({ index: i, at: Math.round(target * 1000) / 1000, why: why || 'unknown' });
      }
    }
    // At most two extra local pixel-quality probes. Never attach, persist or forward their pixels.
    // Skip probes if not ready; 1.2s budget each, no jitter/retry. Position is not decoded-frame PTS.
    if (el.readyState >= 2 && want > 0) {
      var limits = [{role:'start',target:0},{role:'end',target:last}], localStamps = new Set();
      for (var z=0; z<limits.length; z++) {
        var item=limits[z], reason='seek', localActual=null;
        try {
          if (await seekTo(el,item.target,1200)) {
            localActual=Number(el.currentTime);
            if (!Number.isFinite(localActual) || Math.abs(localActual-item.target)>Math.min(0.08,last/2) || el.readyState<2 || el.seeking) reason='off_target';
            else if (localStamps.has(Math.round(localActual*1000))) reason='duplicate';
            else {
              var local=drawFrame(el,true);
              reason=local.observed?'sampled':(local.blank||local.err||'unknown');
              localStamps.add(Math.round(localActual*1000));
            }
          }
        } catch(e) { reason='unknown'; }
        out.boundaryCoverage[item.role]=reason==='sampled';
        out.boundaryCoverage.observations.push({role:item.role,target:item.target,actual:Number.isFinite(localActual)?localActual:null,reason:reason});
      }
    }
    dispose();
    out.ms = Math.round(nowMs() - t0);
    if (!out.frames.length) out.error = 'no_frames';
    return out;
  };
})();
