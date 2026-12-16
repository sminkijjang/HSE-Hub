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
    quality: 0.8,
    maxFrames: 6,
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

  function nowMs() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }
  function fmtStamp(t) {
    var s = Math.max(0, Math.round(Number(t) || 0));
    var m = Math.floor(s / 60), r = s % 60;
    return (m < 10 ? '0' : '') + m + '분' + (r < 10 ? '0' : '') + r + '초';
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

  function seekTo(el, t) {
    return new Promise(function (resolve) {
      var target = Math.max(0, Math.min(t, Math.max(0, (el.duration || 0) - 0.05)));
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
      addTimer(function () { fin(Math.abs((el.currentTime || 0) - target) < 0.35); }, CFG.seekMs);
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

  function drawFrame(el) {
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
    var dataUrl;
    try { dataUrl = cv.toDataURL('image/jpeg', CFG.quality); } catch (e) { return { err: 'encode_error' }; }
    return { dataUrl: dataUrl, b64: dataUrl.split(',')[1] || '', w: cw, h: ch };
  }

  /* 장면 수 — 길이에 따라 2~6장(짧은 영상에 과하게 뽑지 않는다) */
  function pickCount(duration, want) {
    if (want) return Math.max(1, Math.min(CFG.maxFrames, want));
    var d = Number(duration) || 0;
    if (d <= 5) return 2;
    if (d <= 15) return 3;
    if (d <= 45) return 4;
    if (d <= 90) return 5;
    return CFG.maxFrames;
  }

  /* 영상 파일 → {frames:[{dataUrl,b64,w,h,ts,t}], duration, w,h, skipped, error} */
  M.snapshot = async function (file, opts) {
    opts = opts || {};
    var out = { frames: [], duration: 0, w: 0, h: 0, skipped: [], error: '', ms: 0 };
    if (!file) { out.error = 'no_file'; return out; }
    var t0 = nowMs();
    dispose();
    var el = document.createElement('video');
    V.el = el;
    try { V.url = URL.createObjectURL(file); } catch (e) { out.error = 'blob'; return out; }
    el.src = V.url;
    mount(el);
    var ready = await waitReady(el, 1, CFG.metaMs);
    if (!ready) {
      var e0 = el.error ? ('code ' + (el.error.code || '?') + ' / ' + (el.error.message || '')) : '';
      dispose();
      out.error = 'meta_failed' + (e0 ? ' (' + e0 + ')' : '');
      out.ms = Math.round(nowMs() - t0);
      return out;
    }
    out.duration = el.duration || 0;
    out.w = el.videoWidth || 0;
    out.h = el.videoHeight || 0;
    var want = pickCount(out.duration, opts.count);
    await waitReady(el, 2, 4000);
    await wake(el);

    var dur = out.duration;
    for (var i = 0; i < want; i++) {
      var target = dur * ((i + 0.5) / want);
      var got = null, why = '';
      for (var at = 0; at < 3; at++) {
        var jitter = at === 0 ? 0 : (at % 2 ? 1 : -1) * Math.min(0.3, (dur / want) * 0.2);
        var t = Math.max(0, Math.min(target + jitter, Math.max(0, dur - 0.05)));
        var ok = await seekTo(el, t);
        if (!ok) { why = 'seek'; continue; }
        var shot = drawFrame(el);
        if (shot.blank) { why = shot.blank; continue; }
        if (shot.err) { why = shot.err; continue; }
        got = shot;
        break;
      }
      if (got) {
        var actual = Math.max(0, Number(el.currentTime) || target);
        out.frames.push({
          dataUrl: got.dataUrl, b64: got.b64, w: got.w, h: got.h,
          t: Math.round(actual * 1000) / 1000,
          ts: fmtStamp(actual)
        });
      } else {
        out.skipped.push({ index: i, at: Math.round(target * 100) / 100, why: why || 'unknown' });
      }
    }
    dispose();
    out.ms = Math.round(nowMs() - t0);
    if (!out.frames.length) out.error = 'no_frames';
    return out;
  };
})();
