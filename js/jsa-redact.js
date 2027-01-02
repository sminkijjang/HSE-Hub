/* ============================================================================
   HSE Insight Hub — JSA 전송 전 민감정보 가림(Redaction)  ·  js/jsa-redact.js
   · AI(/api/jsa-analyze · /api/jsa-upgrade)로 보내기 **전에** 브라우저 안에서만 동작한다.
     - 텍스트 : 연락처·이메일·주민/외국인등록번호·사업자/법인번호·계좌/카드·사번·
                이름·직함 + 사용자가 지정한 회사명·공장명·팀명 → [연락처] 같은 표식으로 치환
     - 사업장·부서·작업책임자 칸 : AI 로 보낼 때 [사업장]·[담당부서]·[작업책임자] 로 바꾸고,
                응답을 화면·PDF·문서로 되돌릴 때 원래 값으로 복원한다(값은 이 브라우저에만 있음).
     - 사진·영상 프레임 : 사람 얼굴(정면·측면)과 **개인정보 글자(전화·번호판·회사명·이름)**
                를 찾아 Canvas 픽셀에 **영구 모자이크**. 안전표지·설비 명판 글자는 남긴다.
                놓친 곳은 모자이크 브러시·사각 영역·지우개로 보정.
   · AI 토큰 0 — 감지도 가림도 외부 API 를 부르지 않는다(외부 요청 자체가 없다).
     사람 감지는 저장소 안의 초경량 얼굴 검출 모델(YuNet, MIT © 2020 Shiqi Yu,
     assets/vendor/face/yunet-2026may.model 약 210KB)을 Web Worker 에서 순수 JS 로 돌린다.
     정면·옆모습·안경 쓴 얼굴을 잡고, CDN·WASM·외부 다운로드가 없어 오프라인에서도 동작한다.
     (예전의 피부색 휴리스틱은 벽·선반을 얼굴로 잘못 잡아 없앴다.)
   · 원본은 서버로 가지 않는다 — state.photos · 영상 프레임의 b64 자체를 가려진 픽셀로
     다시 인코딩하므로, 요청 본문에는 가려진 바이트만 실린다.
   · 화면·PDF·저장 문서의 값은 건드리지 않는다(치환은 전송용 사본에만 적용).
   ========================================================================== */
(function () {
  'use strict';

  var R = window.JSARedact = {};
  var STORE = 'hse.jsa.redact.v1';

  /* ------------------------------------------------------------------ 설정 */
  var DEFAULTS = {
    on: true,                                  /* 텍스트 자동 가림 (기본 ON) */
    person: true,                              /* 사람 얼굴 자동 가리기 (기본 ON) */
    text: true,                                /* 사진 속 글자·번호판(개인정보만) 자동 가리기 (기본 ON) */
    terms: '',                                 /* 사용자 지정 금지어(쉼표 구분) */
    off: []                                    /* 끈 규칙 id 목록 */
  };
  var settings = load();

  function load() {
    var s = {};
    for (var k in DEFAULTS) s[k] = DEFAULTS[k];
    try {
      var raw = window.localStorage && window.localStorage.getItem(STORE);
      if (raw) {
        var j = JSON.parse(raw) || {};
        if (typeof j.on === 'boolean') s.on = j.on;
        if (typeof j.person === 'boolean') s.person = j.person;
        if (typeof j.text === 'boolean') s.text = j.text;
        if (typeof j.terms === 'string') s.terms = j.terms;
        if (Object.prototype.toString.call(j.off) === '[object Array]') s.off = j.off;
      }
    } catch (e) { /* 저장소를 못 쓰면 기본값 */ }
    return s;
  }
  function save() {
    try { if (window.localStorage) window.localStorage.setItem(STORE, JSON.stringify(settings)); } catch (e) { /* ignore */ }
  }
  R.settings = function () { return settings; };
  R.isOn = function () { return !!settings.on; };
  R.isPersonOn = function () { return !!settings.person; };
  R.isTextOn = function () { return !!settings.text; };
  R.terms = function () {
    return String(settings.terms || '').split(/[,;\n]/).map(function (t) { return t.trim(); })
      .filter(function (t) { return t.length >= 2; });
  };
  R.setTerms = function (v) { settings.terms = String(v || ''); save(); };
  R.set = function (patch) {
    if (patch && typeof patch.on === 'boolean') settings.on = patch.on;
    if (patch && typeof patch.person === 'boolean') settings.person = patch.person;
    if (patch && typeof patch.text === 'boolean') settings.text = patch.text;
    if (patch && Object.prototype.toString.call(patch.off) === '[object Array]') settings.off = patch.off;
    save();
  };

  /* 현재 가림 정책 서명 — 얼굴/글자 자동 가림 토글 상태.
     캐시·수동 편집 가림 결과가 설정 변경 뒤 옛 'ok'를 상속하지 않도록 소비자가 마스킹 시점 서명과 비교한다. */
  function maskPolicySig() { return (settings.person ? 'f' : '-') + (settings.text ? 't' : '-'); }
  R.maskPolicySig = maskPolicySig;
  function engineUsable(e) {
    e = String(e == null ? '' : e);
    return !!e && e !== 'none' && e !== 'off' && e !== 'loading' && e !== 'idle';
  }

  /* -------------------------------------------------------- 1) 텍스트 가림 */
  /* 치환 표식 — 서버 프롬프트에 그대로 들어가도 문장이 읽히도록 한국어 표식만 쓴다. */
  var CATS = [
    { id: 'phone', name: '전화·휴대전화', label: '[연락처]', on: true },
    { id: 'email', name: '이메일', label: '[이메일]', on: true },
    { id: 'rrn', name: '주민·외국인등록번호', label: '[주민번호]', on: true },
    { id: 'biz', name: '사업자등록번호', label: '[사업자번호]', on: true },
    { id: 'corp', name: '법인등록번호', label: '[법인번호]', on: true },
    { id: 'card', name: '카드번호', label: '[카드번호]', on: true },
    { id: 'acct', name: '계좌번호', label: '[계좌번호]', on: true },
    { id: 'emp', name: '사번·사원번호', label: '[사번]', on: true },
    { id: 'name', name: '이름·직함', label: '[이름]', on: true },
    { id: 'term', name: '내가 지정한 회사명·팀명', label: '[회사명]', on: true }
  ];
  R.categories = function () { return CATS.slice(); };
  R.isCatOn = function (id) { return (settings.off || []).indexOf(id) < 0; };
  R.setCat = function (id, on) {
    var off = (settings.off || []).filter(function (x) { return x !== id; });
    if (!on) off.push(id);
    settings.off = off; save();
  };

  /* 이름·직함 — 성씨 + 이름(1~2자) + 직함. "안전관리자" 처럼 직함만 있는 말은 건드리지 않는다. */
  var SURNAME = '김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반라왕금옥육인맹제모탁국어은편';
  var TITLES = '부장|차장|과장|계장|대리|사원|주임|팀장|파트장|반장|조장|공장장|소장|실장|본부장|이사|상무|전무|대표|감독|기사|책임자|담당자';
  /* 이름만 가리고 직함은 남긴다 — "홍길동 부장이" → "[이름] 부장이" (문장이 읽히게) */
  var NAME_RE = new RegExp('(^|[^가-힣])([' + SURNAME + '][가-힣]{1,2})(?=\\s?(?:' + TITLES + ')(?:[^가-힣]|$|이|은|는|가|을|를|님|께|와|과|도|만))', 'g');
  var NAME_LABEL_RE = /(성명|이름|작성자|검토자|승인자|책임자|담당자)\s*[:：]?\s*([가-힣]{2,4})(?=\s|$|[.,)\]])/g;

  /* 전화번호 — 010-1234-5678 · 010 1234 5678 · 01012345678 · 02-123-4567 · +82 10-1234-5678 */
  var PHONE_RE = /(^|[^\d])((?:\+?82[-\s.]?0?\d{1,2}|0\d{1,2})[-\s.]?\d{3,4}[-\s.]?\d{4})(?!\d)/g;
  var EMAIL_RE = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g;
  var RRN_RE = /(^|[^\d])(\d{6})\s?[-\u2013\u2014]?\s?([1-8]\d{6})(?!\d)/g;
  var BIZ_RE = /(^|[^\d])(\d{3}-\d{2}-\d{5})(?!\d)/g;
  var CORP_RE = /(^|[^\d])(\d{6}-\d{7})(?!\d)/g;
  var CARD_RE = /(^|[^\d])((?:\d{4}[-\s]){3}\d{4})(?!\d)/g;
  /* 계좌번호 — 하이픈 3덩이 이상 + 숫자 10자리 이상. 날짜(2026-12-15)·전화(0으로 시작)는 제외. */
  var ACCT_RE = /(^|[^\d])([1-9]\d{1,5}-\d{2,6}-\d{2,8}(?:-\d{1,4})?)(?!\d)/g;
  var EMP_RE = /(사번|사원\s*번호|사원\s*ID|EMP(?:LOYEE)?\s*(?:NO|ID|NUMBER|#))\s*[:：#]?\s*([A-Za-z]{0,4}-?\d{3,10})/gi;

  function digits(s) { return String(s || '').replace(/\D/g, ''); }

  /* 앞에 붙은 구분자(공백·괄호 등)는 살리고 값만 표식으로 바꾼다 */
  function applyRule(out, re, label, id, hits, keepPrefix) {
    var n = 0;
    out = out.replace(re, function (m, g1, g2) {
      n++;
      if (keepPrefix) return (typeof g1 === 'string' ? g1 : '') + label;
      return label;
    });
    if (n) hits[id] = (hits[id] || 0) + n;
    return out;
  }

  R.maskText = function (text) {
    var src = String(text == null ? '' : text);
    var hits = {};
    if (!src || !settings.on) return { text: src, hits: hits, total: 0 };
    var out = src;

    /* 1) 사용자 지정 금지어(회사명·공장명·팀명) — 대소문자 무시, 정규식 특수문자 이스케이프 */
    if (R.isCatOn('term')) {
      R.terms().forEach(function (t) {
        var esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        var re;
        try { re = new RegExp(esc, 'gi'); } catch (e) { return; }
        out = applyRule(out, re, '[회사명]', 'term', hits);
      });
    }

    /* 2) 주민번호 → 법인 → 사업자 → 카드 → 전화 → 계좌 → 이메일 → 사번 → 이름 (겹침 방지 순서) */
    if (R.isCatOn('rrn')) {
      /* 주민·외국인등록번호는 앞 6자리가 생년월일이어야 한다 — 법인등록번호(110111-…)와 구분된다 */
      out = out.replace(RRN_RE, function (m, pre, b1, b2) {
        var mm = Number(b1.slice(2, 4)), dd = Number(b1.slice(4, 6));
        if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return m;
        hits.rrn = (hits.rrn || 0) + 1;
        return (pre || '') + '[주민번호]';
      });
    }
    if (R.isCatOn('biz')) out = applyRule(out, BIZ_RE, '[사업자번호]', 'biz', hits, true);
    if (R.isCatOn('corp')) out = applyRule(out, CORP_RE, '[법인번호]', 'corp', hits, true);
    if (R.isCatOn('card')) out = applyRule(out, CARD_RE, '[카드번호]', 'card', hits, true);
    if (R.isCatOn('phone')) out = applyRule(out, PHONE_RE, '[연락처]', 'phone', hits, true);
    if (R.isCatOn('acct')) {
      /* 계좌번호는 숫자 10자리 이상만 — 날짜·짧은 코드는 건드리지 않는다 */
      out = out.replace(ACCT_RE, function (m, pre, body) {
        if (digits(body).length < 10) return m;
        hits.acct = (hits.acct || 0) + 1;
        return (pre || '') + '[계좌번호]';
      });
    }
    if (R.isCatOn('email')) out = applyRule(out, EMAIL_RE, '[이메일]', 'email', hits);
    if (R.isCatOn('emp')) out = applyRule(out, EMP_RE, '[사번]', 'emp', hits);
    if (R.isCatOn('name')) {
      out = applyRule(out, NAME_RE, '[이름]', 'name', hits, true);
      out = out.replace(NAME_LABEL_RE, function (m, label, name) {
        if (!name) return m;
        hits.name = (hits.name || 0) + 1;
        return m.slice(0, m.length - name.length) + '[이름]';
      });
    }
    var total = 0;
    for (var k in hits) total += hits[k];
    return { text: out, hits: hits, total: total };
  };

  /* ------------------------------- 1-b) 사업장·부서·작업책임자 → 일반 표식 + 복원
     AI 프롬프트에는 「[사업장]」「[담당부서]」「[작업책임자]」만 들어간다. 원래 값은 이 브라우저의
     요청에만 담아 두었다가, AI 응답을 화면·PDF·문서로 되돌릴 때 그대로 복원한다.
     (값이 서버·모델 학습 쪽으로 넘어가지 않으면서도, 사용자가 보는 문서는 원래 이름 그대로다.) */
  var SLOTS = [
    { key: 'site', label: '[사업장]', name: '사업장' },
    { key: 'dept', label: '[담당부서]', name: '부서' },
    { key: 'owner', label: '[작업책임자]', name: '작업책임자' }
  ];

  /* 정규식 없이 글자 그대로 찾는다(이스케이프 실수 방지) — 대소문자만 무시 */
  function swapValue(text, value, label) {
    var v = String(value || '').trim();
    if (v.length < 2) return { text: text, n: 0 };
    var src = String(text);
    var lowSrc = src.toLowerCase(), lowV = v.toLowerCase();
    var out = '', i = 0, n = 0;
    while (true) {
      var hit = lowSrc.indexOf(lowV, i);
      if (hit < 0) { out += src.slice(i); break; }
      out += src.slice(i, hit) + label;
      i = hit + v.length;
      n++;
    }
    return { text: out, n: n };
  }

  /* 메타 한 벌 → { meta(전송용 사본), map(표식→원래 값), total, hits } */
  R.maskMeta = function (meta) {
    var hits = {}, total = 0, out = {}, map = {};
    var src = meta || {};
    if (settings.on) {
      /* 1) 사업장·부서·작업책임자 값 → [사업장]·[담당부서]·[작업책임자]
            (다른 칸의 자유 문장에 그 값이 들어 있어도 함께 바꾼다) */
      Object.keys(src).forEach(function (k) { out[k] = src[k]; });
      SLOTS.forEach(function (slot) {
        var val = typeof src[slot.key] === 'string' ? src[slot.key] : '';
        if (!val || !R.isCatOn('term')) { if (val) map[slot.label] = val; return; }
        map[slot.label] = val;
        var nAll = 0;
        Object.keys(out).forEach(function (k) {
          if (typeof out[k] !== 'string') return;
          var sw = swapValue(out[k], val, slot.label);
          if (sw.n) { out[k] = sw.text; nAll += sw.n; }
        });
        if (nAll) {
          hits.term = (hits.term || 0) + nAll;
          total += nAll;
        }
      });
    }
    /* 2) 나머지 규칙(연락처·이름·이메일 …)은 그대로 한 번 더 */
    Object.keys(src).forEach(function (k) {
      var v = out[k];
      if (typeof v !== 'string') { out[k] = v; return; }
      var m = R.maskText(v);
      out[k] = m.text;
      total += m.total;
      for (var h in m.hits) hits[h] = (hits[h] || 0) + m.hits[h];
    });
    return { meta: out, hits: hits, total: total, map: map };
  };

  /* ------------------------------- 1-d) 자유 문장 — 사업장·부서·작업책임자까지
     사업장·부서·작업책임자 칸의 값이 자유 문장(붙여넣은 원문) 안에 들어 있어도
     같은 표식([사업장]·[담당부서]·[작업책임자])으로 바꾼 뒤 일반 규칙을 적용한다.
     돌려주는 map 은 maskMeta 와 같은 모양이라 응답 복원에 같이 쓸 수 있다. */
  R.maskFreeText = function (text, form) {
    var src = String(text == null ? '' : text);
    var hits = {}, total = 0, map = {};
    var f = form || {};
    if (!src || !settings.on) return { text: src, hits: hits, total: 0, map: map };
    var out = src;
    SLOTS.forEach(function (slot) {
      var val = String(f[slot.key] || '').trim();
      if (val) map[slot.label] = val;
      if (!val || !R.isCatOn('term')) return;
      var sw = swapValue(out, val, slot.label);
      if (sw.n) { out = sw.text; hits.term = (hits.term || 0) + sw.n; total += sw.n; }
    });
    var m = R.maskText(out);
    for (var k in m.hits) hits[k] = (hits[k] || 0) + m.hits[k];
    total += m.total;
    return { text: m.text, hits: hits, total: total, map: map };
  };

  /* ------------------------------------------- 1-c) AI 응답 → 원래 값으로 복원 */
  /* 응답 안의 [사업장]·[담당부서]·[작업책임자] 를 사용자가 입력한 값으로 되돌린다.
     (이름·연락처 같은 다른 표식은 그대로 둔다 — 복원할 원본을 남기지 않는 편이 안전하다.) */
  R.restoreText = function (text, map) {
    var out = String(text == null ? '' : text);
    if (!out || !map) return out;
    Object.keys(map).forEach(function (label) {
      var val = map[label];
      if (!val) return;
      var parts = out.split(label);
      if (parts.length > 1) out = parts.join(val);
    });
    return out;
  };

  /* 객체·배열 어디에 있든 문자열만 골라 복원한 새 값을 돌려준다(원본은 건드리지 않는다) */
  R.restoreDeep = function (value, map) {
    if (!map || !Object.keys(map).length) return value;
    if (typeof value === 'string') return R.restoreText(value, map);
    if (Object.prototype.toString.call(value) === '[object Array]') {
      return value.map(function (v) { return R.restoreDeep(v, map); });
    }
    if (value && typeof value === 'object') {
      var out = {};
      Object.keys(value).forEach(function (k) { out[k] = R.restoreDeep(value[k], map); });
      return out;
    }
    return value;
  };
  R.maskOne = function (s) { return R.maskText(s).text; };

  /* ------------------------------------ 2) 사람 얼굴 자동 감지 (온디바이스 YuNet)
     · 저장소 안의 초경량 얼굴 검출 모델(assets/vendor/face/yunet-2026may.model, 약 210KB)로
       **정면 · 옆모습 · 안경 쓴 얼굴**을 찾는다. AI 호출 0회, 외부 CDN 0회.
     · 추론은 Web Worker(js/face-worker.js)에서 돌아 업로드·AI 생성 화면이 멈추지 않는다.
       Worker 를 못 만드는 환경에서는 같은 엔진을 화면 스레드에서 그대로 쓴다.
     · 모델을 못 받으면(오프라인 첫 방문 등) 자동 가림을 하지 않고 브러시로 안내한다.
       예전의 피부색 휴리스틱은 벽·선반을 얼굴로 잘못 잡아(오탐 4곳) 없앴다 — 오탐 0 우선. */
  var FACE_MODEL = 'assets/vendor/face/yunet-2026may.model';
  var FACE_WORKER = 'js/face-worker.js?v=20261215-face1';
  var FACE_SIDE = 320;        /* 감지 입력 긴 변(px) — 320이면 1280px 사진의 80px 얼굴까지 잡는다 */
  var FACE_SCORE = 0.6;       /* 검출 문턱 — 실사진 정면 0.86·옆모습 0.84, 잔점은 0.55 아래 */
  var FACE_MAX = 8;           /* 한 장에서 가릴 최대 사람 수 */
  var FACE_WAIT_MS = 20000;   /* 모델 로드·추론이 이보다 오래 걸리면 이번 사진은 건너뛴다 */

  var FD = {
    mode: 'idle',            /* idle | loading | worker | main | none */
    err: '', worker: null, seq: 0, wait: {}, loading: null,
    loadMs: 0, detectMs: 0, warned: false
  };

  function nowMs() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }
  function modelUrl() {
    try { return new URL(FACE_MODEL, document.baseURI).href; } catch (e) { return FACE_MODEL; }
  }

  /* 감지 입력 만들기 — 긴 변 side 로 줄인 ImageData (축소는 캔버스가 고품질로 처리) */
  function prepForFace(canvas, side) {
    var W = canvas.width, H = canvas.height;
    var sc = Math.min(1, side / Math.max(W, H));
    var w = Math.max(32, Math.round(W * sc)), h = Math.max(32, Math.round(H * sc));
    var tmp = document.createElement('canvas');
    tmp.width = w; tmp.height = h;
    var ctx = tmp.getContext('2d');
    try { ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; } catch (e) { /* ignore */ }
    ctx.drawImage(canvas, 0, 0, w, h);
    return { img: ctx.getImageData(0, 0, w, h), w: w, h: h };
  }

  /* Worker 응답 대기표 */
  function faceSettle(d) {
    var slot = FD.wait[d.id];
    if (!slot) return;
    delete FD.wait[d.id];
    if (d.t === 'result') {
      if (typeof d.ms === 'number') FD.detectMs = d.ms;
      slot.resolve({ faces: d.faces || [], rw: d.rw, rh: d.rh, ms: d.ms || 0 });
    } else {
      slot.reject(new Error(d.error || '얼굴 감지 실패'));
    }
  }

  /* 화면 스레드 대체 경로 — js/face-model.js 가 이미 <script> 로 실려 있다 */
  function faceMainLoad(url) {
    if (!window.HSEFace) return Promise.reject(new Error('얼굴 엔진을 불러오지 못했습니다.'));
    return window.HSEFace.load(url).then(function () { FD.mode = 'main'; return 'main'; });
  }

  /* 모델 준비 — Worker 우선, 안 되면 화면 스레드. 여러 번 불러도 한 번만 실행한다. */
  R.faceLoad = function () {
    if (FD.mode === 'worker' || FD.mode === 'main') return Promise.resolve(FD.mode);
    if (FD.loading) return FD.loading;
    var t0 = nowMs();
    var url = modelUrl();
    FD.mode = 'loading';
    FD.loading = new Promise(function (resolve, reject) {
      var w = null;
      try { w = new Worker(FACE_WORKER); } catch (e) { w = null; }
      if (!w) { faceMainLoad(url).then(resolve, reject); return; }
      FD.worker = w;
      var settled = false;
      var initTimer = setTimeout(function () { fallback('worker init timeout'); }, 5000);
      var fallback = function (why) {
        if (settled) return;
        settled = true;
        clearTimeout(initTimer);
        try { w.terminate(); } catch (e) { /* ignore */ }
        FD.worker = null;
        FD.err = why || '';
        faceMainLoad(url).then(resolve, reject);
      };
      w.onmessage = function (ev) {
        var d = ev.data || {};
        if (d.t === 'ready') {
          if (settled) return;
          settled = true;
          clearTimeout(initTimer);
          FD.mode = 'worker';
          FD.loadMs = nowMs() - t0;
          resolve('worker');
          return;
        }
        if (d.t === 'fail' && !d.id) { fallback(d.error || ''); return; }
        if (d.t === 'result' || (d.t === 'fail' && d.id)) faceSettle(d);
      };
      w.onerror = function () { fallback('worker error'); };
      try { w.postMessage({ t: 'init', model: url }); } catch (e) { fallback(String(e && e.message || e)); }
    }).then(function (mode) {
      FD.loadMs = FD.loadMs || (nowMs() - t0);
      return mode;
    }, function (e) {
      FD.mode = 'none';
      FD.err = String((e && e.message) || e);
      FD.loading = null;
      throw e;
    });
    return FD.loading;
  };

  /* 백그라운드 프리로드 — 화면이 한가할 때 모델을 미리 받아 둔다(첫 업로드 지연 0) */
  /* force=true — 화면 설정과 무관하게 모델을 미리 받는다(게시판 사진 첨부는 항상 자동 가림) */
  R.preloadFace = function (force) {
    if (!settings.person && !force) return;
    var go = function () { R.faceLoad().catch(function () { /* 없으면 수동 가림 안내 */ }); };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 4000 });
    else setTimeout(go, 1200);
  };

  R.faceEngine = function () {
    if (!settings.person) return 'off';
    if (FD.mode === 'worker') return 'yunet-worker';
    if (FD.mode === 'main') return 'yunet-main';
    if (FD.mode === 'loading') return 'yunet-loading';
    return FD.mode === 'none' ? 'none' : 'idle';
  };
  R.faceStatus = function () {
    return { mode: FD.mode, err: FD.err, loadMs: Math.round(FD.loadMs), detectMs: Math.round(FD.detectMs) };
  };

  /* 캔버스 한 장에서 얼굴 상자(px)를 받아 온다 */
  function faceRequest(canvas, side) {
    return R.faceLoad().then(function (mode) {
      var prep = prepForFace(canvas, side);
      if (mode === 'main') {
        return new Promise(function (resolve, reject) {
          try {
            var r = window.HSEFace.detect(new Uint8ClampedArray(prep.img.data), prep.w, prep.h,
              { maxSide: side, score: FACE_SCORE });
            FD.detectMs = r.ms;
            resolve({ faces: r.faces || [], rw: r.rw, rh: r.rh, ms: r.ms || 0 });
          } catch (e) { reject(e); }
        });
      }
      var id = ++FD.seq;
      return new Promise(function (resolve, reject) {
        FD.wait[id] = { resolve: resolve, reject: reject };
        var timer = setTimeout(function () {
          if (!FD.wait[id]) return;
          delete FD.wait[id];
          reject(new Error('얼굴 감지 시간 초과'));
        }, FACE_WAIT_MS);
        var done = FD.wait[id];
        FD.wait[id] = {
          resolve: function (v) { clearTimeout(timer); done.resolve(v); },
          reject: function (e) { clearTimeout(timer); done.reject(e); }
        };
        try {
          FD.worker.postMessage({
            t: 'detect', id: id, buf: prep.img.data.buffer, w: prep.w, h: prep.h,
            maxSide: side, score: FACE_SCORE
          }, [prep.img.data.buffer]);
        } catch (e) {
          clearTimeout(timer);
          delete FD.wait[id];
          reject(e);
        }
      });
    });
  }

  /* 얼굴 상자를 사람 영역으로 넓힌다 — 머리카락(위)·턱·목(아래)·옆 여백.
     YuNet 상자는 얼굴에 딱 맞게 나오므로 가슴 명찰까지 덮도록 아래를 더 넓힌다. */
  function growFace(b, W, H) {
    var px = b.w * 0.18, pt = b.h * 0.22, pb = b.h * 0.34;
    var x = Math.max(0, Math.round(b.x - px));
    var y = Math.max(0, Math.round(b.y - pt));
    var x2 = Math.min(W, Math.round(b.x + b.w + px));
    var y2 = Math.min(H, Math.round(b.y + b.h + pb));
    return { x: x, y: y, w: Math.max(2, x2 - x), h: Math.max(2, y2 - y) };
  }

  /* 얼굴 감지 → 캔버스 좌표의 사람 영역 목록. 실패해도 예외를 던지지 않는다.
     한 번만 돈다(320px) — 두 번 돌리면 사진당 시간이 4배로 늘어 업로드가 무거워진다.
     아주 먼 곳의 작은 얼굴은 놓칠 수 있으니, 그때는 편집기의 「사람 자동 가리기」·브러시로 보정한다. */
  R.detectFaces = async function (canvas, opts) {
    opts = opts || {};
    var out = { regions: [], engine: R.faceEngine(), ms: 0, faces: 0 };
    if (!canvas || !canvas.width || !canvas.height) return out;
    /* force=true — 화면 설정(「사람 자동 가리기」)과 무관하게 항상 찾는다(게시판 첨부 경로) */
    if (!settings.person && !opts.force) { out.engine = 'off'; return out; }
    var W = canvas.width, H = canvas.height;
    var t0 = nowMs();
    var res = null;
    try {
      res = await faceRequest(canvas, FACE_SIDE);
    } catch (e) {
      res = null;
      out.error = String((e && e.message) || 'face_detection_failed');
    }
    out.engine = R.faceEngine();
    if (res) {
      var sx = W / (res.rw || W), sy = H / (res.rh || H);
      for (var k = 0; k < res.faces.length && out.regions.length < FACE_MAX; k++) {
        var f = res.faces[k];
        var box = { x: f.x * sx, y: f.y * sy, w: f.w * sx, h: f.h * sy, score: f.score };
        if (box.w < 10 || box.h < 10) continue;          /* 너무 작은 얼굴은 잔점 오탐 위험 */
        if (box.w * box.h > W * H * 0.55) continue;      /* 화면을 다 덮는 상자는 버린다 */
        out.regions.push(growFace(box, W, H));
        out.faces++;
      }
    }
    out.ms = Math.round(nowMs() - t0);
    if (!out.regions.length && out.engine === 'none') {
      out.error = out.error || FD.err || 'face_unavailable';
      if (!FD.warned) {
        FD.warned = true;
        toastSafe('자동 얼굴 가리기를 쓸 수 없습니다(모델 로드 실패) — 썸네일의 「가리기」로 직접 가려 주세요.');
      }
    }
    return out;
  };

  /* ------------------------------------------- 3) Canvas 모자이크(영구 덮기) */
  function blockSize(w, h) {
    return Math.max(6, Math.round(Math.min(w, h) / 7));
  }

  /* 사각 영역을 모자이크 — 같은 캔버스에서 축소→확대(픽셀 블록)로 그린다. 되돌리려면 스냅샷으로 복원. */
  function mosaicRect(ctx, x, y, w, h, block) {
    var bx = Math.max(0, Math.round(x)), by = Math.max(0, Math.round(y));
    var bw = Math.max(2, Math.round(w)), bh = Math.max(2, Math.round(h));
    var cv = ctx.canvas;
    if (bx >= cv.width) return;
    if (by >= cv.height) return;
    bw = Math.min(bw, cv.width - bx);
    bh = Math.min(bh, cv.height - by);
    if (bw < 2 || bh < 2) return;
    var bs = block || blockSize(bw, bh);
    var small = document.createElement('canvas');
    var sw = Math.max(1, Math.round(bw / bs)), sh = Math.max(1, Math.round(bh / bs));
    small.width = sw; small.height = sh;
    var sctx = small.getContext('2d');
    sctx.imageSmoothingEnabled = true;
    sctx.drawImage(cv, bx, by, bw, bh, 0, 0, sw, sh);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, sw, sh, bx, by, bw, bh);
    ctx.restore();
  }
  R.mosaicRect = mosaicRect;

  /* 종류별 모자이크 굵기 — 개인정보 글자는 글자 획이 남지 않도록 넉넉히(1/3) 뭉개고,
     얼굴은 기존 굵기(1/8)를 쓴다. 굵게 덮을수록 OCR·눈으로 되살리기 어렵다. */
  function mosaicBlock(kind, w, h) {
    var side = Math.min(w, h);
    if (kind === 'face') return Math.max(6, Math.round(side / 8));
    return Math.max(9, Math.round(side / 3));
  }
  /* solidText === true 이면 글자 영역은 모자이크 대신 **단색 바로 덮는다**(문서용).
     문서는 글자 높이가 작아(20~30px) 모자이크 블록이 9px 이면 숫자 윤곽이 남는다 —
     「판독 불가」가 목적이므로 문서 모드에서는 확실히 덮는다. 얼굴은 늘 모자이크. */
  function mosaicAll(canvas, regions, solidText) {
    var ctx = canvas.getContext('2d');
    regions.forEach(function (b) {
      if (solidText && b.kind !== 'face') {
        var x = Math.max(0, Math.round(b.x)), y = Math.max(0, Math.round(b.y));
        var w = Math.max(2, Math.round(b.w)), h = Math.max(2, Math.round(b.h));
        ctx.save();
        ctx.fillStyle = '#6b727b';
        ctx.fillRect(x, y, w, h);
        ctx.restore();
        return;
      }
      mosaicRect(ctx, b.x, b.y, b.w, b.h, mosaicBlock(b.kind, b.w, b.h));
    });
  }

  /* ------------------------------- 3-b) 사진 속 글자·번호판(개인정보만) 가리기
     js/jsa-textmask.js 가 「글자 영역 찾기 → 로컬 OCR → 개인정보 판정」을 맡는다.
     여기서는 그 결과(가림 후보 상자)를 얼굴과 함께 모자이크하고, 남긴 글자(안전표지·명판)를
     화면에 알려 주는 역할만 한다. */
  function textScanner() { return window.JSAText || null; }
  R.isTextOn = R.isTextOn || function () { return !!settings.text; };

  /* 폼에 입력한 사업장·부서·책임자·금지어를 「가릴 글자」 목록으로 넘긴다 */
  R.syncTextTerms = function (form) {
    var tx = textScanner();
    if (!tx || !tx.setTerms) return;
    var f = form || {};
    try {
      if (!form && window.JSA && window.JSA.readForm) f = window.JSA.readForm() || {};
    } catch (e) { f = {}; }
    tx.setTerms({
      site: f.site || '', dept: f.dept || '', owner: f.owner || '',
      extra: R.terms()
    });
  };

  /* 캔버스에서 글자를 찾아 판정 — {regions, kept, engine, ms, error}
     opts.doc === true 이면 문서 모드(표·스캔): 페이지를 OCR 한 번에 읽어 줄마다 판정한다.
     opts.form 으로 사업장·부서·책임자 값을 직접 넘길 수 있다(없으면 화면 입력값). */
  var TEXT_WARNED = '';
  /* OCR 진행 중 작업 취소 — 문서·계정 전환, 페이지 숨김에서 호출한다(jsa.js). */
  R.cancelText = function (reason) {
    var tx = textScanner();
    if (tx && tx.cancel) { try { tx.cancel(reason || 'ocr_cancelled'); } catch (e) { /* ignore */ } }
  };
  R.retryText = function () {
    var tx = textScanner();
    if (tx && tx.retryOcr) { try { tx.retryOcr(); } catch (e) { /* ignore */ } }
  };
  R.detectText = async function (canvas, opts) {
    opts = opts || {};
    var tx = textScanner();
    var out = { regions: [], kept: [], engine: 'none', ms: 0, error: '' };
    if (!tx || !settings.text || !tx.isOn || !tx.isOn()) { out.error = 'text_off'; return out; }
    try {
      R.syncTextTerms(opts.form);
      out = opts.doc && tx.scanDoc
        ? await tx.scanDoc(canvas, opts)
        : await tx.scan(canvas, opts);
    } catch (e) {
      out.error = (e && e.code) ? e.code : String((e && e.message) || e);
    }
    /* 판독 실패는 한 종류마다 한 번만 알린다 — 조용히 넘어가면 사용자는 「글자도 가려졌다」고
       오해할 수 있다. 실패해도 사진 원본·미리보기는 보존되며, 자동 가림이 미확인 상태가 된다
       — 전송 전 확인 창에서 직접 확인하고 동의한 경우에만 외부 AI로 전송된다(SEC-06 FOLLOW-UP).
       취소(ocr_cancelled)는 사용자가 문서를 바꾼 정상 흐름이므로 알리지 않는다. */
    if (!out.error && out.ocr) TEXT_WARNED = '';
    if (out.error && out.error !== 'ocr_off' && out.error !== 'ocr_cancelled' && TEXT_WARNED !== out.error) {
      TEXT_WARNED = out.error;
      if (out.error === 'ocr_unsupported_device') {
        toastSafe('이 기기·브라우저에서는 로컬 글자 판독을 실행할 수 없습니다(WebAssembly/SIMD 미지원 또는 코어 로드 실패) — 사진은 보존되지만 자동 가림이 미확인입니다. 얼굴 가림은 그대로 동작하며, 전송 전 확인 창에서 직접 확인해야 외부 AI로 전송됩니다. 필요한 글자는 「가리기」로 직접 가려 주세요.');
      } else if (out.error === 'ocr_unavailable' || out.error === 'ocr_init_timeout' || out.error === 'ocr_script_timeout') {
        toastSafe('글자 판독을 쓸 수 없습니다(OCR 자산 로드 실패 또는 응답 시간 초과) — 사진은 보존되지만 자동 가림이 미확인입니다. 얼굴 가림은 그대로 동작하며, 전송 전 확인 창에서 직접 확인해야 외부 AI로 전송됩니다. 필요한 글자는 「가리기」로 직접 가려 주세요.');
      } else if (out.error === 'ocr_task_timeout' || out.error === 'ocr_scan_timeout') {
        toastSafe('글자 판독 응답 시간이 초과되어 자동 가림을 마치지 못했습니다 — 사진은 보존되지만 자동 가림이 미확인입니다. 전송 전 확인 창에서 「가리기」로 직접 확인해 주세요.');
      } else if (out.error === 'ocr_busy') {
        toastSafe('사진이 많아 글자 판독이 밀리고 있습니다 — 잠시 뒤 다시 시도하거나 「가리기」로 직접 확인해 주세요.');
      } else if (out.error.indexOf('ocr_') !== 0) {
        toastSafe('글자 판독 중 문제가 있었습니다(' + String(out.error).slice(0, 60) + ') — 사진은 보존되지만 자동 가림이 미확인입니다. 전송 전 확인 창에서 「가리기」로 직접 확인해 주세요.');
      }
    }
    return out;
  };

  /* 최종 — 캔버스에서 사람(얼굴)과 개인정보 글자를 찾아 모자이크하고 가린 곳 수를 돌려준다.
     opts.face === false 이면 얼굴만, opts.text === false 이면 글자만 건너뛴다. */
  R.autoMaskCanvas = async function (canvas, opts) {
    opts = opts || {};
    var res = {
      count: 0, regions: [], engine: '', ms: 0, error: '',
      faces: 0, text: 0, kept: [], keptCount: 0, textEngine: '', textError: '',
      unverified: true, textUnverified: false,
      faceScan: 'disabled', textScan: 'disabled', policy: maskPolicySig()
    };
    var regions = [];
    /* opts.force(게시판 첨부) — 화면 설정과 무관하게 얼굴을 찾는다. opts.face === false 이면 건너뛴다.
       faceScan / textScan: done(실제 실행·0검출 성공 포함) · disabled(끔/건너뜀) · failed(오류) · unknown(확인 불가).
       두 스캔이 모두 done 일 때만 'ok'(자동 가림 확인) 후보가 된다. */
    if ((settings.person || opts.force) && opts.face !== false) {
      var found = await R.detectFaces(canvas, opts);
      res.engine = found.engine;
      res.error = found.error || '';
      res.ms += found.ms || 0;
      found.regions.forEach(function (r) {
        regions.push({ x: r.x, y: r.y, w: r.w, h: r.h, kind: 'face' });
      });
      res.faces = found.regions.length;
      res.faceScan = found.error ? 'failed' : (engineUsable(found.engine) ? 'done' : 'unknown');
    }
    if (settings.text && opts.text !== false) {
      var tres = await R.detectText(canvas, opts);
      res.textEngine = tres.engine;
      res.textError = tres.error || '';
      res.ms += tres.ms || 0;
      res.kept = tres.kept || [];
      res.keptCount = (tres.kept || []).length;
      (tres.regions || []).forEach(function (r) {
        regions.push({ x: r.x, y: r.y, w: r.w, h: r.h, kind: r.kind || 'text', text: r.text || '' });
      });
      res.text = (tres.regions || []).length;
      if (!res.engine && tres.engine) res.engine = tres.engine;
      if (res.textError) res.textScan = 'failed';
      else if (tres.unverified) res.textScan = 'unknown';
      else if (!engineUsable(tres.engine)) res.textScan = 'unknown';
      else res.textScan = 'done';
      res.textUnverified = !!tres.unverified || res.textScan !== 'done';
    }
    res.unverified = !(res.faceScan === 'done' && res.textScan === 'done') || !!res.textUnverified;
    if (!regions.length) {
      res.count = 0;
      res.regions = [];
      return res;
    }
    mosaicAll(canvas, regions, opts.solid);
    res.regions = regions;
    res.count = regions.length;
    return res;
  };

  /* ------------------------------------------ 4) 이미지 dataURL 한 장 가리기 */
  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('이미지를 열지 못했습니다.')); };
      img.src = src;
    });
  }

  function canvasToJpeg(canvas, q) {
    var dataUrl = canvas.toDataURL('image/jpeg', q == null ? 0.78 : q);
    return { dataUrl: dataUrl, b64: dataUrl.split(',')[1] || '', w: canvas.width, h: canvas.height };
  }

  /* dataURL → (자동 사람 가리기) → 새 dataURL. 사람이 없으면 원본 그대로 돌려준다. */
  R.maskDataUrl = async function (dataUrl, opts) {
    opts = opts || {};
    var out = {
      dataUrl: dataUrl, b64: String(dataUrl || '').split(',')[1] || '', regions: [], masked: false,
      faceScan: 'unknown', textScan: 'unknown', policy: maskPolicySig(), unverified: true, textUnverified: false
    };
    if (!dataUrl) return out;
    if (!settings.person && !settings.text) { out.faceScan = 'disabled'; out.textScan = 'disabled'; return out; }
    try {
      var img = await loadImage(dataUrl);
      var canvas = document.createElement('canvas');
      canvas.width = opts.w || img.naturalWidth || img.width;
      canvas.height = opts.h || img.naturalHeight || img.height;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      var res = await R.autoMaskCanvas(canvas, { face: opts.face, text: opts.text });
      out.error = res.textError || res.error || '';
      out.engine = res.engine || '';
      out.textError = res.textError || '';
      out.keptCount = res.keptCount || 0;
      out.textUnverified = !!res.textUnverified;
      out.faceScan = res.faceScan || 'unknown';
      out.textScan = res.textScan || 'unknown';
      out.policy = res.policy || maskPolicySig();
      out.unverified = !!(res.unverified || out.textUnverified || out.error || out.faceScan !== 'done' || out.textScan !== 'done');
      if (!res.count) return out;
      var enc = canvasToJpeg(canvas, opts.quality == null ? 0.80 : opts.quality);
      return {
        dataUrl: enc.dataUrl, b64: enc.b64, w: enc.w, h: enc.h,
        regions: res.regions, masked: true, engine: res.engine,
        faces: res.faces, text: res.text, kept: res.kept, keptCount: res.keptCount,
        textEngine: res.textEngine, textError: res.textError, error: out.error,
        faceScan: out.faceScan, textScan: out.textScan, policy: out.policy,
        unverified: out.unverified, textUnverified: out.textUnverified
      };
    } catch (e) {
      out.error = String((e && e.message) || 'mask_failed');
      out.faceScan = 'unknown'; out.textScan = 'unknown'; out.unverified = true;
      return out;
    }
  };

  /* ------------------------- 4-b) 문서 이미지(스캔 PDF 페이지·표 사진) 한 장 가리기
     사진과 목적이 다르다 — 문서는 **글자가 읽혀야** AI 가 작업내용·위험요인·수치를 뽑는다.
     그래서 모든 글자를 덮지 않고, **개인정보 글자만**(회사명·사업장·부서·이름·전화·사번·이메일)
     덮는다. 문서에 붙은 사람 얼굴도 함께 가린다.
     보존(문서 모드 규칙): 작업 내용·설비·위험요인·안전대책·수치·안전표지(화기엄금·출입금지…).
     opts = { w, h, quality, form }  ← form 을 주면 그 값 기준으로 가릴 회사·부서·이름을 정한다. */
  R.maskDocDataUrl = async function (dataUrl, opts) {
    opts = opts || {};
    var t0 = nowMs();
    var out = {
      dataUrl: dataUrl, b64: String(dataUrl || '').split(',')[1] || '', regions: [], masked: false,
      count: 0, faces: 0, text: 0, keptCount: 0, engine: '', textEngine: '', error: '', ms: 0, mode: 'doc',
      unverified: true, textUnverified: false,
      faceScan: 'unknown', textScan: 'unknown', policy: maskPolicySig()
    };
    if (!dataUrl) { out.error = 'empty'; return out; }
    if (!settings.person && !settings.text) {
      out.error = 'off'; out.faceScan = 'disabled'; out.textScan = 'disabled';
      out.ms = Math.round(nowMs() - t0); return out;
    }
    try {
      var img = await loadImage(dataUrl);
      var W = opts.w || img.naturalWidth || img.width;
      var H = opts.h || img.naturalHeight || img.height;
      var canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, W, H);
      ctx.drawImage(img, 0, 0, W, H);
      var res = await R.autoMaskCanvas(canvas, {
        doc: true, side: opts.side || 1600, maxLines: opts.maxLines || 80,
        form: opts.form, face: opts.face, text: opts.text, force: opts.force, solid: opts.solid !== false
      });
      out.count = res.count;
      out.regions = res.regions;
      out.faces = res.faces;
      out.text = res.text;
      out.keptCount = res.keptCount || 0;
      out.engine = res.engine;
      out.textEngine = res.textEngine || '';
      out.error = res.textError || res.error || '';
      out.textUnverified = !!res.textUnverified;
      out.faceScan = res.faceScan || 'unknown';
      out.textScan = res.textScan || 'unknown';
      out.policy = res.policy || maskPolicySig();
      out.unverified = !!(res.unverified || out.textUnverified || out.error || out.faceScan !== 'done' || out.textScan !== 'done');
      if (!res.count) { out.ms = Math.round(nowMs() - t0); return out; }
      var enc = canvasToJpeg(canvas, opts.quality == null ? 0.82 : opts.quality);
      out.dataUrl = enc.dataUrl;
      out.b64 = enc.b64;
      out.w = enc.w;
      out.h = enc.h;
      out.masked = true;
      out.ms = Math.round(nowMs() - t0);
      return out;
    } catch (e) {
      out.error = String((e && e.message) || e);
      out.faceScan = 'unknown'; out.textScan = 'unknown';
      out.unverified = true;
      out.ms = Math.round(nowMs() - t0);
      return out;
    }
  };

  /* 프레임 썸네일 다시 만들기(가려진 픽셀 기준) */  R.makeThumb = async function (dataUrl, maxSide, quality) {
    var img = await loadImage(dataUrl);
    var side = maxSide || 320;
    var sc = Math.min(1, side / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    var tw = Math.max(1, Math.round((img.naturalWidth || img.width) * sc));
    var th = Math.max(1, Math.round((img.naturalHeight || img.height) * sc));
    var c = document.createElement('canvas');
    c.width = tw; c.height = th;
    c.getContext('2d').drawImage(img, 0, 0, tw, th);
    return { thumb: c.toDataURL('image/jpeg', quality == null ? 0.55 : quality), tw: tw, th: th };
  };

  /* ============================================ 5) 가리기 편집기(모달) */
  var ED = null;      /* { canvas, ctx, orig, auto, undo, regions, onSave, name, dirty } */

  function edHtml() {
    return '' +
      '<div id="jredModal" class="hidden fixed inset-0" role="dialog" aria-modal="true" aria-label="사진 가리기">' +
        '<div class="absolute inset-0 bg-navy-950/70" data-jred-close="1"></div>' +
        '<div id="jredPanel" class="bg-white flex flex-col">' +
          '<div class="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-200">' +
            '<div class="min-w-0">' +
              '<p class="text-[13px] font-bold text-slate-800 truncate">🖼 가리기 — <span id="jredName"></span></p>' +
              '<p class="text-[11px] text-slate-500">문지르거나 네모를 그려 회사 로고·명찰·얼굴·번호판을 <b>픽셀째</b> 덮습니다. 자동으로 잡힌 곳도 지우개로 되돌릴 수 있고, 안전표지·설비 명판 글자는 남겨 둡니다.</p>' +
            '</div>' +
            '<button type="button" data-jred-close="1" class="shrink-0 w-8 h-8 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 text-[15px]" aria-label="닫기">✕</button>' +
          '</div>' +
          '<div id="jredTools" class="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-slate-200 bg-slate-50">' +
            '<button type="button" data-jred-tool="auto" class="jred-tool">🙂 사람 자동 가리기</button>' +
            '<button type="button" data-jred-tool="textauto" class="jred-tool">🔤 글자·번호판 자동 가리기</button>' +
            '<button type="button" data-jred-tool="brush" class="jred-tool is-on">🖌 문지르기</button>' +
            '<button type="button" data-jred-tool="rect" class="jred-tool">▭ 네모 영역</button>' +
            '<button type="button" data-jred-tool="erase" class="jred-tool">🧽 지우개</button>' +
            '<span class="w-px h-5 bg-slate-200 mx-0.5"></span>' +
            '<button type="button" data-jred-act="undo" class="jred-tool">↶ 되돌리기</button>' +
            '<button type="button" data-jred-act="reset" class="jred-tool">⟲ 초기화</button>' +
            '<label class="flex items-center gap-1 text-[11px] text-slate-600 ml-1">굵기' +
              '<input id="jredSize" type="range" min="10" max="120" value="42" class="w-20 accent-amber-600"></label>' +
          '</div>' +
          '<div id="jredBody">' +
            '<canvas id="jredCanvas"></canvas>' +
          '</div>' +
          '<div id="jredFoot" class="px-3 py-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">' +
            '<p id="jredInfo" class="text-[11px] text-slate-500">자동으로 가린 곳 0곳</p>' +
            '<div class="flex items-center gap-1.5">' +
              '<button type="button" data-jred-close="1" class="px-3 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold text-[12px]">취소</button>' +
              '<button type="button" id="jredSave" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[12px]">이 가림으로 저장</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function ensureEditor() {
    if (document.getElementById('jredModal')) return;
    var wrap = document.createElement('div');
    wrap.innerHTML = edHtml();
    document.body.appendChild(wrap.firstChild);
    bindEditor();
  }

  function edPush() {
    if (!ED) return;
    try {
      var d = ED.ctx.getImageData(0, 0, ED.canvas.width, ED.canvas.height);
      ED.undo.push({ pixels: d, regions: (ED.regions || []).slice(), kept: (ED.kept || []).slice() });
      if (ED.undo.length > 8) ED.undo.shift();
    } catch (e) { /* 큰 이미지 메모리 부족 → 되돌리기만 포기 */ }
  }

  function kindSummary(regions) {
    var face = 0, text = 0, kinds = {};
    (regions || []).forEach(function (r) {
      if (r && r.kind === 'face') face++;
      else {
        text++;
        var k = (r && r.kind) || 'text';
        kinds[k] = (kinds[k] || 0) + 1;
      }
    });
    var bits = [];
    if (face) bits.push('사람 얼굴 ' + face + '곳');
    if (text) {
      var names = [];
      Object.keys(kinds).forEach(function (k) {
        names.push((window.JSAText && JSAText.kindLabel ? JSAText.kindLabel(k) : k) + ' ' + kinds[k]);
      });
      bits.push('개인정보 글자 ' + text + '곳(' + names.join(' · ') + ')');
    }
    return bits.join(' + ');
  }
  function edInfo() {
    var el = document.getElementById('jredInfo');
    if (!el || !ED) return;
    var sum = kindSummary(ED.regions);
    el.innerHTML = '자동으로 가린 곳 <b>' + (ED.regions || []).length + '곳</b>' + (sum ? ' — ' + sum : '') +
      (ED.kept && ED.kept.length ? ' · 안전·설비 글자 ' + ED.kept.length + '곳은 남겨 둠' : '') +
      ' · 손으로 더 가리거나 지우개로 되돌릴 수 있습니다' +
      (ED.autoBusy ? ' · 자동 가림 처리 중' : '') +
      (ED.dirty ? ' · <span class="text-amber-700 font-bold">저장 전</span>' : '');
  }

  function pointerPos(ev) {
    var c = ED.canvas;
    var r = c.getBoundingClientRect();
    var x = (ev.clientX - r.left) * (c.width / Math.max(1, r.width));
    var y = (ev.clientY - r.top) * (c.height / Math.max(1, r.height));
    return { x: x, y: y };
  }

  function strokeAt(x, y) {
    if (!ED) return;
    var size = Number((document.getElementById('jredSize') || {}).value || 42);
    if (ED.tool === 'erase') {
      /* 지우개 — 손대기 전(자동 가림 전 원본) 픽셀로 되돌린다 */
      var w = size, h = size;
      var sx = Math.max(0, Math.round(x - w / 2)), sy = Math.max(0, Math.round(y - h / 2));
      w = Math.min(w, ED.canvas.width - sx); h = Math.min(h, ED.canvas.height - sy);
      if (w <= 0 || h <= 0) return;
      var part = ED.origData
        ? ED.ctx.createImageData(w, h)
        : null;
      if (part && ED.orig) {
        for (var row = 0; row < h; row++) {
          var src = ((sy + row) * ED.canvas.width + sx) * 4;
          var dst = row * w * 4;
          for (var col = 0; col < w * 4; col++) part.data[dst + col] = ED.orig.data[src + col];
        }
        ED.ctx.putImageData(part, sx, sy);
      }
      return;
    }
    mosaicRect(ED.ctx, x - size / 2, y - size / 2, size, size, Math.max(6, Math.round(size / 7)));
  }

  function bindEditor() {
    var modal = document.getElementById('jredModal');
    if (!modal) return;
    modal.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t && t.closest && t.closest('[data-jred-close]')) { closeEditor(false); return; }
      var tool = t && t.closest ? t.closest('[data-jred-tool]') : null;
      if (tool) {
        if (!ED || ED.autoBusy) return;
        var kind = tool.getAttribute('data-jred-tool');
        if (kind === 'auto') { runAutoMask({ face: true, text: false }); return; }
        if (kind === 'textauto') { runAutoMask({ face: false, text: true }); return; }
        ED.tool = kind;
        modal.querySelectorAll('[data-jred-tool]').forEach(function (b) {
          b.classList.toggle('is-on', b.getAttribute('data-jred-tool') === kind);
        });
        return;
      }
      var act = t && t.closest ? t.closest('[data-jred-act]') : null;
      if (act) {
        if (!ED || ED.autoBusy) return;
        var a = act.getAttribute('data-jred-act');
        if (a === 'undo') {
          if (ED && ED.undo.length) {
            var prev = ED.undo.pop();
            ED.ctx.putImageData(prev.pixels, 0, 0);
            ED.regions = prev.regions; ED.kept = prev.kept;
            ED.dirty = true;
            edInfo();
          }
        } else if (a === 'reset') {
          if (!ED) return;
          edPush();
          if (ED.autoData) { ED.ctx.putImageData(ED.autoData, 0, 0); ED.regions = (ED.autoRegions || []).slice(); ED.kept = (ED.autoKept || []).slice(); }
          else if (ED.orig) { ED.ctx.putImageData(ED.orig, 0, 0); ED.regions = (ED.originalRegions || []).slice(); ED.kept = []; }
          ED.dirty = true;
          edInfo();
        }
        return;
      }
      if (t && t.id === 'jredSave') { closeEditor(true); }
    });

    var canvas = document.getElementById('jredCanvas');
    if (!canvas) return;
    var drawing = false, rectStart = null, last = null;
    canvas.addEventListener('pointerdown', function (ev) {
      if (!ED || ED.autoBusy) return;
      ev.preventDefault();
      canvas.setPointerCapture && canvas.setPointerCapture(ev.pointerId);
      edPush();
      drawing = true;
      var p = pointerPos(ev);
      last = p;
      if (ED.tool === 'rect') { rectStart = p; }
      else { strokeAt(p.x, p.y); }
      ED.dirty = true; edInfo();
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (!drawing || !ED) return;
      ev.preventDefault();
      var p = pointerPos(ev);
      if (ED.tool === 'rect') {
        /* 네모는 미리보기를 그리지 않고, 떼는 순간 그 영역을 모자이크한다 */
        last = p;
        return;
      }
      /* 빠르게 움직여도 끊기지 않게 이전 점 → 현재 점을 이어서 찍는다 */
      var steps = Math.max(1, Math.ceil(Math.hypot(p.x - last.x, p.y - last.y) / 8));
      for (var i = 1; i <= steps; i++) {
        strokeAt(last.x + (p.x - last.x) * i / steps, last.y + (p.y - last.y) * i / steps);
      }
      last = p;
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (evName) {
      canvas.addEventListener(evName, function () {
        if (!drawing || !ED) return;
        drawing = false;
        if (ED.tool === 'rect' && rectStart && last) {
          var x = Math.min(rectStart.x, last.x), y = Math.min(rectStart.y, last.y);
          var w = Math.abs(last.x - rectStart.x), h = Math.abs(last.y - rectStart.y);
          if (w > 3 && h > 3) mosaicRect(ED.ctx, x, y, w, h, Math.max(6, Math.round(Math.min(w, h) / 8)));
        }
        rectStart = null; last = null;
        edInfo();
      });
    });
  }

  async function runAutoMask(opts) {
    if (!ED || ED.autoBusy) return;
    opts = opts || {};
    var ed = ED;
    var onlyText = opts.text === true && opts.face === false;
    ed.autoBusy = true;
    var el = document.getElementById('jredInfo');
    if (el) el.textContent = '자동 가림 처리 중입니다… 기존 수동 가림은 유지됩니다.';
    try {
      /* Detect on a separate copy, never restore original pixels into the user's edited canvas. */
      var source = document.createElement('canvas');
      source.width = ed.canvas.width; source.height = ed.canvas.height;
      var sourceCtx = source.getContext('2d');
      if (ed.orig) sourceCtx.putImageData(ed.orig, 0, 0);
      else sourceCtx.drawImage(ed.canvas, 0, 0);
      var res = await R.autoMaskCanvas(source, { face: opts.face, text: opts.text });
      if (ED !== ed) return;
      edPush();
      mosaicAll(ed.canvas, res.regions || []);
      var known = new Set((ed.regions || []).map(function (r) { return [r.kind,r.x,r.y,r.w,r.h].join(':'); }));
      (res.regions || []).forEach(function (r) {
        var key = [r.kind,r.x,r.y,r.w,r.h].join(':');
        if (!known.has(key)) { known.add(key); ed.regions.push(r); }
      });
      ed.kept = res.kept || ed.kept || [];
      ed.dirty = true;
      if (res.error || res.textError) toastSafe('자동 가림 일부를 완료하지 못했습니다 — 사진에서 개인정보를 직접 확인해 주세요.');
      else if (!res.count) toastSafe('추가 가림 대상을 찾지 못했습니다 — 기존 가림은 유지됩니다.');
      else if (onlyText) toastSafe('개인정보 글자 ' + res.text + '곳을 가렸습니다. 기존 가림은 유지됩니다.');
    } catch (e) {
      if (ED === ed) toastSafe('자동 가림에 실패했습니다 — 기존 가림은 유지됩니다.');
    } finally {
      ed.autoBusy = false;
      if (ED === ed) edInfo();
    }
  }

  function toastSafe(msg) {
    try { if (window.JSA && window.JSA.toast) { window.JSA.toast(msg, 'warn'); return; } } catch (e) { /* ignore */ }
    var el = document.getElementById('toast');
    if (el) { el.textContent = msg; el.classList.remove('hidden'); setTimeout(function () { el.classList.add('hidden'); }, 2600); }
  }
  R.toast = toastSafe;

  function closeEditor(saveIt) {
    var modal = document.getElementById('jredModal');
    if (!ED) { ++editorRequest; if (modal) { modal.classList.remove('on'); modal.classList.add('hidden'); } return; }
    var ed = ED;
    if (saveIt && ed.autoBusy) { toastSafe('자동 가림을 완료한 뒤 저장해 주세요.'); return; }
    if (modal) { modal.classList.remove('on'); modal.classList.add('hidden'); }
    ED = null;
    ++editorRequest;
    if (!saveIt) return;
    try {
      var dataUrl = ed.canvas.toDataURL('image/jpeg', 0.8);
      var b64 = dataUrl.split(',')[1] || '';
      if (typeof ed.onSave === 'function') {
        ed.onSave({ dataUrl: dataUrl, b64: b64, w: ed.canvas.width, h: ed.canvas.height, regions: ed.regions, masked: true });
      }
    } catch (e) {
      toastSafe('가림 이미지를 저장하지 못했습니다(메모리 부족). 사진을 줄여 다시 시도해 주세요.');
    }
  }

  /* 사진·프레임 한 장 편집기 열기. onSave({dataUrl,b64,w,h,regions}) */
  var editorRequest = 0;
  R.openEditor = async function (opts) {
    var request = ++editorRequest;
    opts = opts || {};
    ensureEditor();
    var modal = document.getElementById('jredModal');
    var canvas = document.getElementById('jredCanvas');
    var nameEl = document.getElementById('jredName');
    if (!modal || !canvas) return;
    if (nameEl) nameEl.textContent = opts.name || '사진';
    var img;
    try { img = await loadImage(opts.dataUrl); } catch (e) { toastSafe('이미지를 열지 못했습니다.'); return; }
    if (request !== editorRequest) return;
    var W = opts.w || img.naturalWidth || img.width;
    var H = opts.h || img.naturalHeight || img.height;
    canvas.width = W; canvas.height = H;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(img, 0, 0, W, H);
    var orig = null;
    try { orig = ctx.getImageData(0, 0, W, H); } catch (e) { orig = null; }
    ED = {
      canvas: canvas, ctx: ctx, orig: orig, origData: true,
      autoData: null, undo: [], regions: [], tool: 'brush',
      onSave: opts.onSave, dirty: false
    };
    var ed = ED;
    if (opts.regions && opts.regions.length) ed.regions = opts.regions.slice();
    ed.originalRegions = ed.regions.slice();
    modal.classList.add('on');
    modal.classList.remove('hidden');
    edInfo();
    if (opts.auto !== false && (settings.person || settings.text)) {
      await runAutoMask({});
      if (ED !== ed) return;
      try { ed.autoData = ctx.getImageData(0, 0, W, H); ed.autoRegions = ed.regions.slice(); ed.autoKept = (ed.kept || []).slice(); } catch (e) { ed.autoData = null; }
    }

  };
  R.closeEditor = function () { closeEditor(false); };

  /* ============================================ 6) 화면 패널 + 가림 내역 */
  var PANEL = null;

  function fmtHits(hits) {
    var rows = [];
    CATS.forEach(function (c) {
      var n = hits[c.id] || 0;
      if (n) rows.push('<span class="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-1.5 py-0.5 mr-1 mb-1 text-[11px] text-slate-700"><b class="mono text-navy-900">' + n + '</b> ' + c.name + ' → <span class="mono">' + c.label + '</span></span>');
    });
    return rows.join('');
  }

  /* 지금 화면에 입력된 글자(작업정보·일괄 목록·기존 문서 업그레이드)를 모아 전송본을 미리 만든다 */
  function gatherTexts() {
    var out = [];
    var add = function (label, text) { if (text && String(text).trim()) out.push({ label: label, text: String(text) }); };
    var m = {};
    try { if (window.JSA && JSA.state) m = (window.JSA.readForm ? window.JSA.readForm() : null) || {}; } catch (e) { m = {}; }
    if (!Object.keys(m).length) {
      ['fDate', 'fDocNo', 'fSite', 'fProcess', 'fTaskName', 'fSummary', 'fDept', 'fOwner', 'fCrew', 'fEquipment', 'fPpe', 'fTools', 'fNotes'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el && el.value) m[id] = el.value;
      });
    }
    var form = [];
    Object.keys(m).forEach(function (k) { if (typeof m[k] === 'string' && m[k].trim()) form.push(m[k]); });
    add('작업정보', form.join(' · '));
    var st = null;
    try { st = (window.JSA && JSA.state) || null; } catch (e) { st = null; }
    if (st && st.batch && st.batch.files && st.batch.files.length) {
      add('일괄 목록 파일', st.batch.files.map(function (f) { return f.text || ''; }).join('\n'));
    }
    var bp = document.getElementById('batchPaste');
    if (bp && bp.value.trim()) add('일괄 목록 붙여넣기', bp.value);
    if (st && st.upFiles && st.upFiles.length) {
      add('기존 문서', st.upFiles.map(function (f) { return f.text || ''; }).join('\n'));
    }
    var up = document.getElementById('upgPaste');
    if (up && up.value.trim()) add('기존 문서 붙여넣기', up.value);
    return out;
  }
  R.preview = function () {
    var sources = gatherTexts();
    var all = { text: '', hits: {}, total: 0 };
    var maskedParts = [];
    sources.forEach(function (s) {
      var m = R.maskText(s.text);
      all.total += m.total;
      for (var k in m.hits) all.hits[k] = (all.hits[k] || 0) + m.hits[k];
      maskedParts.push('[' + s.label + ']\n' + m.text);
    });
    all.masked = maskedParts.join('\n\n');
    return all;
  };

  /* 사진·프레임에 실제로 덮인 가림을 종류별로 센다(얼굴 / 개인정보 글자) */
  function countKinds(regions) {
    var c = { faces: 0, text: 0, byKind: {} };
    (regions || []).forEach(function (r) {
      if (!r) return;
      if (r.kind === 'face') c.faces++;
      else {
        c.text++;
        var k = r.kind || 'text';
        c.byKind[k] = (c.byKind[k] || 0) + 1;
      }
    });
    return c;
  }
  R.countKinds = countKinds;

  function photoStats() {
    var st = null;
    try { st = (window.JSA && JSA.state) || null; } catch (e) { st = null; }
    var s = {
      photos: 0, photosMasked: 0, regions: 0, frames: 0, framesMasked: 0, frameRegions: 0,
      faces: 0, text: 0, byKind: {}, kept: 0
    };
    if (!st) return s;
    var add = function (regions) {
      var c = countKinds(regions);
      s.faces += c.faces; s.text += c.text;
      Object.keys(c.byKind).forEach(function (k) { s.byKind[k] = (s.byKind[k] || 0) + c.byKind[k]; });
    };
    (st.photos || []).forEach(function (p) {
      s.photos++;
      if (p && (p.regions || []).length) { s.photosMasked++; s.regions += p.regions.length; add(p.regions); }
      else if (p && p.masked) { s.photosMasked++; }
      if (p && p.keptCount) s.kept += p.keptCount;
    });
    (st.videoFrames || []).forEach(function (f) {
      s.frames++;
      if (f && (f.regions || []).length) { s.framesMasked++; s.frameRegions += f.regions.length; add(f.regions); }
      else if (f && f.masked) { s.framesMasked++; }
      if (f && f.keptCount) s.kept += f.keptCount;
    });
    return s;
  }
  R.photoStats = photoStats;

  R.refresh = function () {
    if (!document.getElementById('secRedact')) return;
    var pv = R.preview();
    var ps = photoStats();
    var badge = document.getElementById('redactBadge');
    if (badge) {
      var bits = [];
      bits.push('텍스트 ' + pv.total + '건');
      if (ps.photos) bits.push('사진 ' + ps.photosMasked + '/' + ps.photos + '장');
      if (ps.frames) bits.push('프레임 ' + ps.framesMasked + '/' + ps.frames + '장');
      if (ps.faces) bits.push('얼굴 ' + ps.faces);
      if (ps.text) bits.push('글자 ' + ps.text);
      badge.textContent = (settings.on || settings.person || settings.text) ? bits.join(' · ') : '가림 꺼짐';
      badge.className = 'chip shrink-0 ' + (pv.total || ps.photosMasked || ps.framesMasked || ps.faces || ps.text
        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
        : 'bg-slate-100 text-slate-500 border border-slate-200');
    }
    var box = document.getElementById('redactPreview');
    if (box && !box.classList.contains('hidden')) paintPreview(box, pv, ps);
  };

  function paintPreview(box, pv, ps) {
    var cats = CATS.map(function (c) {
      var on = R.isCatOn(c.id);
      return '<label class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-[11px] text-slate-700 cursor-pointer">' +
        '<input type="checkbox" data-jred-cat="' + c.id + '" ' + (on ? 'checked' : '') + ' class="w-3.5 h-3.5 accent-emerald-600">' +
        c.name + '</label>';
    }).join('');
    var html = '' +
      '<div class="flex flex-wrap items-center justify-between gap-2">' +
        '<p class="text-[12px] font-bold text-slate-800">가림 내역 — 총 <span class="text-emerald-700 mono">' + pv.total + '</span>건' +
        (ps.photosMasked ? ' · 사진 ' + ps.photosMasked + '장(' + ps.regions + '곳)' : '') +
        (ps.framesMasked ? ' · 프레임 ' + ps.framesMasked + '장(' + ps.frameRegions + '곳)' : '') +
        (ps.faces ? ' · 얼굴 <span class="mono">' + ps.faces + '</span>곳' : '') +
        (ps.text ? ' · 개인정보 글자 <span class="mono">' + ps.text + '</span>곳' : '') +
        (ps.kept ? ' · <span class="text-slate-500">안전·설비 글자 ' + ps.kept + '곳은 남겨 둠</span>' : '') + '</p>' +
        '<span class="text-[10.5px] text-slate-400">아래 표식이 실제 전송문에 들어갑니다</span>' +
      '</div>' +
      '<div class="mt-1.5">' + (pv.total ? fmtHits(pv.hits) : '<span class="text-[11.5px] text-slate-500">지금 입력된 내용에 가릴 항목이 없습니다.</span>') + '</div>' +
      '<details class="mt-2">' +
        '<summary class="cursor-pointer text-[11.5px] font-bold text-slate-600">전송될 문장 미리보기 (가림 적용본) ▾</summary>' +
        '<pre id="jredPreviewPre" class="mt-1.5 rounded-lg bg-slate-50 border border-slate-200 p-2 text-[11px] leading-relaxed whitespace-pre-wrap break-words">' +
          (pv.masked ? escapeHtml(pv.masked.slice(0, 4000)) : '입력된 내용이 없습니다.') + '</pre>' +
      '</details>' +
      '<div class="mt-2 rounded-xl bg-slate-50 border border-slate-200 p-2">' +
        '<p class="text-[11px] font-bold text-slate-600 mb-1">가릴 항목 고르기 <span class="font-medium text-slate-400">(끄면 그 항목은 그대로 전송됩니다)</span></p>' +
        '<div id="redactCats" class="flex flex-wrap gap-1">' + cats + '</div>' +
      '</div>';
    box.innerHTML = html;
    box.querySelectorAll('[data-jred-cat]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        R.setCat(cb.getAttribute('data-jred-cat'), cb.checked);
        R.refresh();
      });
    });
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /* 패널 초기화 — jsa.html #secRedact 의 입력과 연결한다 */
  R.init = function () {
    var on = document.getElementById('redactOn');
    var person = document.getElementById('redactPerson');
    var textOn = document.getElementById('redactText');
    var terms = document.getElementById('redactTerms');
    if (!document.getElementById('secRedact')) return;
    if (on) on.checked = !!settings.on;
    if (person) person.checked = !!settings.person;
    if (textOn) textOn.checked = !!settings.text;
    if (terms) terms.value = settings.terms || '';
    if (on) on.addEventListener('change', function () { settings.on = !!on.checked; save(); R.refresh(); });
    if (person) person.addEventListener('change', function () { settings.person = !!person.checked; save(); R.refresh(); });
    if (textOn) textOn.addEventListener('change', function () {
      settings.text = !!textOn.checked; save(); R.refresh();
      var tx = textScanner();
      if (settings.text && tx && tx.preload) tx.preload();
    });
    if (terms) {
      terms.addEventListener('input', debounce(function () { R.setTerms(terms.value); R.refresh(); }, 300));
    }
    var btn = document.getElementById('btnRedactPreview');
    var box = document.getElementById('redactPreview');
    if (btn && box) {
      btn.addEventListener('click', function () {
        var show = box.classList.contains('hidden');
        box.classList.toggle('hidden', !show);
        if (show) { R.refresh(); paintPreview(box, R.preview(), photoStats()); }
        btn.setAttribute('aria-expanded', show ? 'true' : 'false');
      });
    }
    /* 작업정보·붙여넣기 입력이 바뀌면 배지의 건수를 따라 갱신한다 */
    ['quickStart', 'secInput', 'viewUpgrade', 'secBatch'].forEach(function (id) {
      var root = document.getElementById(id);
      if (!root) return;
      root.addEventListener('input', debounce(function () { R.refresh(); }, 400));
      root.addEventListener('change', debounce(function () { R.refresh(); }, 400));
    });
    /* 설정 패널 연결 — 아래 입력이 바뀔 때마다 배지를 다시 센다 */
    R.syncTextTerms();
    R.refresh();
    /* 얼굴 모델·글자 판독 엔진은 화면이 한가할 때 미리 받아 둔다 — 첫 사진이 기다리지 않게 */
    R.preloadFace();
    var tx = textScanner();
    if (settings.text && tx && tx.preload) tx.preload();
  }

  function debounce(fn, ms) {
    var t;
    return function () { clearTimeout(t); t = setTimeout(fn, ms); };
  }

  /* ------------------------------------------- 편집기 레이아웃·도구 버튼 CSS
     정적 빌드된 tailwind-built.css 는 새 임의값(z-[90]·92vh 등)을 모른다 —
     편집기 레이아웃은 여기서 직접 정의해 어떤 화면에서도 확실히 위에 뜨게 한다. */
  (function injectStyle() {
    if (document.getElementById('jredStyle')) return;
    var s = document.createElement('style');
    s.id = 'jredStyle';
    s.textContent = [
      '#jredModal{position:fixed;inset:0;z-index:110;display:none}',  /* 사이트 토스트(100)보다 위 */
      '#jredModal.on{display:block}',
      '#jredPanel{position:absolute;left:0;right:0;bottom:0;height:92vh;max-height:96vh;display:flex;flex-direction:column;background:#fff;box-shadow:0 -12px 40px rgba(8,13,24,.45);border-radius:16px 16px 0 0}',
      '#jredBody{flex:1 1 auto;min-height:0;overflow:auto;background:rgba(15,23,42,.95);padding:10px;display:flex;align-items:center;justify-content:center}',
      '#jredCanvas{max-width:100%;max-height:100%;touch-action:none;user-select:none;-webkit-user-select:none;border-radius:10px;box-shadow:0 2px 12px rgba(0,0,0,.35);cursor:crosshair}',
      '@media(min-width:640px){#jredPanel{inset:0;margin:auto;max-width:56rem;height:92vh;border-radius:16px}}',
      '.jred-tool{font-size:11.5px;font-weight:700;color:#475569;background:#fff;border:1px solid #e2e8f0;border-radius:9px;padding:5px 8px;line-height:1.1}',
      '.jred-tool:hover{background:#f8fafc}',
      '.jred-tool.is-on{background:#0f172a;color:#fff;border-color:#0f172a}',
      '#jredPreviewPre{max-height:14rem;overflow:auto}',
      '#jredFoot{padding-bottom:calc(8px + env(safe-area-inset-bottom, 0px))}'
    ].join('');
    document.head.appendChild(s);
  })();
})();
