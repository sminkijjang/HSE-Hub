/* ============================================================
   HSE-Hub 외부 라이브러리 로더
   ------------------------------------------------------------
   왜 있는가
     · 2026-12-13 iPhone(iOS Safari·인앱 브라우저)에서 cdn.jsdelivr.net 이
       닿지 않는 순간 게시판이 "인증 라이브러리를 불러오지 못했습니다",
       교안 PPT 가 "PPT 생성 도구를 불러오지 못했습니다" 로 멈췄다.
     · 그래서 두 라이브러리를 단일 CDN에 기대지 않고
         ① 같은 출처의 로컬 벤더 사본(vendor/) → ② CDN 여러 곳 순차 재시도
       순서로 불러온다. 외부 CDN이 전부 막혀도 ①로 즉시 동작한다.

   쓰는 법
     HSELibs.load('supabase').then(function (ok) { ... });   // ok: true/false
     HSELibs.ensureSupabase()                                // load('supabase') 와 같은 Promise
     HSELibs.preload(['supabase', 'pptx']);                  // 미리 시작만
     HSELibs.ready('pptx')                                   // 이미 준비됐나
     HSELibs.status()                                        // 시도 기록(검증용)

   후보 URL 순서 (로컬이 첫 번째)
     supabase : vendor/supabase-js/supabase-2.120.0.min.js
                cdn.jsdelivr.net → fastly.jsdelivr.net → unpkg.com → gcore.jsdelivr.net
     pptx     : vendor/pptxgenjs/pptxgen.bundle-3.12.0.js
                cdn.jsdelivr.net → unpkg.com → fastly.jsdelivr.net → gcore.jsdelivr.net
   ============================================================ */
(function (w, d) {
  'use strict';

  var V = '20261213-lib2';
  var LOCAL = {
    supabase: 'vendor/supabase-js/supabase-2.120.0.min.js?v=' + V,
    pptx: 'vendor/pptxgenjs/pptxgen.bundle-3.12.0.js?v=' + V
  };

  var DEFS = {
    supabase: {
      ready: function () { return !!(w.supabase && w.supabase.createClient); },
      timeout: 8000,
      urls: [
        LOCAL.supabase,
        'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.min.js',
        'https://fastly.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.min.js',
        'https://unpkg.com/@supabase/supabase-js@2.120.0/dist/umd/supabase.js',
        'https://gcore.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.min.js'
      ]
    },
    pptx: {
      ready: function () { return !!w.PptxGenJS; },
      timeout: 12000,
      urls: [
        LOCAL.pptx,
        'https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js',
        'https://unpkg.com/pptxgenjs@3.12.0/dist/pptxgen.bundle.js',
        'https://fastly.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js',
        'https://gcore.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js'
      ]
    }
  };

  var state = {};   // name -> { promise, attempts[], ok, source, ms, started }

  function loadUrl(url, timeout) {
    return new Promise(function (resolve, reject) {
      var s = d.createElement('script');
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        s.onload = s.onerror = null;
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error('timeout'));
      }, timeout);
      s.src = url;
      s.async = true;
      s.onload = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(url);
      };
      s.onerror = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error('error'));
      };
      (d.head || d.documentElement).appendChild(s);
    });
  }

  /* name 을 불러온다. 이미 준비돼 있으면 즉시 true. 동시 호출은 한 번만 시도한다. */
  function load(name) {
    var def = DEFS[name];
    if (!def) return Promise.reject(new Error('unknown lib: ' + name));
    if (def.ready()) return Promise.resolve(true);

    var rec = state[name];
    if (rec && rec.promise) return rec.promise;

    rec = state[name] = { promise: null, attempts: [], ok: false, source: '', ms: 0, started: Date.now() };

    var p = new Promise(function (resolve) {
      var i = 0;
      var round = 1;
      var MAX_ROUND = 2;

      function finish(source) {
        rec.ok = def.ready();
        rec.source = rec.ok ? (source || '') : '';
        rec.ms = Date.now() - rec.started;
        if (!rec.ok) rec.promise = null;      // 다음 호출에서 다시 시도할 수 있게
        resolve(rec.ok);
      }

      function next() {
        if (def.ready()) return finish(rec.attempts.length ? rec.attempts[rec.attempts.length - 1].url : '');
        if (i >= def.urls.length) {
          i = 0;
          round++;
          if (round > MAX_ROUND) return finish(null);
          return setTimeout(next, 300);        // 잠깐 쉬고 한 바퀴 더
        }
        var url = def.urls[i++];
        var t0 = Date.now();
        loadUrl(url, def.timeout).then(function () {
          var ok = def.ready();
          rec.attempts.push({ url: url, ok: ok, ms: Date.now() - t0 });
          if (ok) return finish(url);
          next();                              // 내려받았지만 전역이 없음 → 다음 후보
        }, function (e) {
          rec.attempts.push({ url: url, ok: false, ms: Date.now() - t0, err: e.message });
          next();
        });
      }

      next();
    });

    rec.promise = p;
    return p;
  }

  w.HSELibs = {
    version: V,
    local: LOCAL,
    load: load,
    /* load() 와 같은 Promise 를 돌려주는 이름 — "끝까지 기다린다"는 뜻을 드러낸다 */
    ensure: function (name) { return load(name); },
    ensureSupabase: function () { return load('supabase'); },
    ready: function (name) { return !!(DEFS[name] && DEFS[name].ready()); },
    preload: function (list) { (list || []).forEach(function (n) { load(n); }); },
    status: function () {
      var out = {};
      Object.keys(state).forEach(function (k) {
        var r = state[k];
        out[k] = { ok: r.ok, source: r.source, ms: r.ms, attempts: r.attempts };
      });
      return out;
    }
  };
})(window, document);
