/* ============================================================================
   HSE Insight Hub — JSA 전송 전 민감정보 가림(Redaction)  ·  js/jsa-redact.js
   · AI(/api/jsa-analyze · /api/jsa-upgrade)로 보내기 **전에** 브라우저 안에서만 동작한다.
     - 텍스트 : 연락처·이메일·주민/외국인등록번호·사업자/법인번호·계좌/카드·사번·
                이름·직함 + 사용자가 지정한 회사명·공장명·팀명 → [연락처] 같은 표식으로 치환
     - 사진·영상 프레임 : 사람 얼굴(정면·측면)을 찾아 Canvas 픽셀에 **영구 모자이크**.
                얼굴이 있는 사진은 자동, 놓친 곳은 모자이크 브러시·사각 영역·지우개로 보정.
   · AI 토큰 0 — 감지도 가림도 외부 API 를 부르지 않는다(외부 요청 자체가 없다).
     사람 감지는 ① 브라우저 FaceDetector(있을 때) ② 피부색 성분 분석 + 머리카락(어두운 영역)
     문맥을 쓰는 온디바이스 휴리스틱이다. CDN·모델 파일을 받지 않으므로 오프라인·CSP·
     Playwright 환경에서도 그대로 동작한다.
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
    person: true,                              /* 사람 자동 가리기 (기본 ON) */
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
  R.terms = function () {
    return String(settings.terms || '').split(/[,;\n]/).map(function (t) { return t.trim(); })
      .filter(function (t) { return t.length >= 2; });
  };
  R.setTerms = function (v) { settings.terms = String(v || ''); save(); };
  R.set = function (patch) {
    if (patch && typeof patch.on === 'boolean') settings.on = patch.on;
    if (patch && typeof patch.person === 'boolean') settings.person = patch.person;
    if (patch && Object.prototype.toString.call(patch.off) === '[object Array]') settings.off = patch.off;
    save();
  };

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

  /* 메타(작업명·개요·특이사항 …) 한 벌을 통째로 — 원본은 그대로 두고 사본만 돌려준다 */
  R.maskMeta = function (meta) {
    var hits = {}, total = 0, out = {};
    Object.keys(meta || {}).forEach(function (k) {
      var v = meta[k];
      if (typeof v !== 'string') { out[k] = v; return; }
      var m = R.maskText(v);
      out[k] = m.text;
      total += m.total;
      for (var h in m.hits) hits[h] = (hits[h] || 0) + m.hits[h];
    });
    return { meta: out, hits: hits, total: total };
  };
  R.maskOne = function (s) { return R.maskText(s).text; };

  /* ------------------------------------------- 2) 사람(정면·측면) 영역 감지 */
  /* 240px 안팎으로 줄인 픽셀에서 피부색 성분을 찾고, 성분 모양·머리카락 문맥으로 얼굴을 고른다.
     실패해도 예외를 던지지 않는다(가림이 없을 뿐, 분석은 그대로 간다). */
  var FACE_MAX_SIDE = 256;

  function skinMask(data, W, H) {
    var mask = new Uint8Array(W * H);
    for (var i = 0, p = 0; i < W * H; i++, p += 4) {
      var r = data[p], g = data[p + 1], b = data[p + 2], a = data[p + 3];
      if (a < 40) continue;
      var mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      var mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      var v = mx / 255;
      var s = mx ? (mx - mn) / mx : 0;
      var hh = 0;
      if (mx === mn) hh = 0;
      else if (mx === r) hh = 60 * (((g - b) / (mx - mn)) % 6);
      else if (mx === g) hh = 60 * (((b - r) / (mx - mn)) + 2);
      else hh = 60 * (((r - g) / (mx - mn)) + 4);
      if (hh < 0) hh += 360;
      var cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      var cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      var rgbOK = r > 88 && g > 38 && b > 18 && (mx - mn) > 12 && Math.abs(r - g) > 8 && r > g && r > b;
      var yccOK = cb >= 74 && cb <= 137 && cr >= 128 && cr <= 181;
      var hsvOK = (hh <= 52 || hh >= 333) && s >= 0.13 && s <= 0.78 && v >= 0.26;
      var votes = (rgbOK ? 1 : 0) + (yccOK ? 1 : 0) + (hsvOK ? 1 : 0);
      mask[i] = votes >= 2 ? 1 : 0;
    }
    return mask;
  }

  /* 3×3 열기(erode→dilate) — 점 노이즈를 지우고 성분을 이어 붙인다 */
  function morph(mask, W, H, times) {
    var cur = mask;
    for (var t = 0; t < (times || 1); t++) {
      var e = new Uint8Array(W * H);
      for (var y = 1; y < H - 1; y++) {
        for (var x = 1; x < W - 1; x++) {
          var i = y * W + x, keep = 1;
          for (var dy = -1; dy <= 1 && keep; dy++) {
            for (var dx = -1; dx <= 1; dx++) {
              if (!cur[i + dy * W + dx]) { keep = 0; break; }
            }
          }
          e[i] = keep;
        }
      }
      var d = new Uint8Array(W * H);
      for (var y2 = 1; y2 < H - 1; y2++) {
        for (var x2 = 1; x2 < W - 1; x2++) {
          var j = y2 * W + x2, hit = 0;
          for (var dy2 = -1; dy2 <= 1 && !hit; dy2++) {
            for (var dx2 = -1; dx2 <= 1; dx2++) {
              if (e[j + dy2 * W + dx2]) { hit = 1; break; }
            }
          }
          d[j] = hit;
        }
      }
      cur = d;
    }
    return cur;
  }

  /* 연결 성분 — 8방향 BFS. 성분마다 bbox·면적·채움률·어두운 이웃(머리카락) 비율을 낸다. */
  function components(mask, W, H, data) {
    var seen = new Uint8Array(W * H);
    var qx = new Int32Array(W * H), qy = new Int32Array(W * H);
    var out = [];
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var i = y * W + x;
        if (!mask[i] || seen[i]) continue;
        var head = 0, tail = 0;
        qx[tail] = x; qy[tail] = y; tail++;
        seen[i] = 1;
        var minX = x, maxX = x, minY = y, maxY = y, area = 0, sumR = 0, sumG = 0, sumB = 0;
        while (head < tail) {
          var cx = qx[head], cy = qy[head]; head++;
          var ci = cy * W + cx;
          area++;
          var p = ci * 4;
          sumR += data[p]; sumG += data[p + 1]; sumB += data[p + 2];
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;
          for (var dy = -1; dy <= 1; dy++) {
            for (var dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              var nx = cx + dx, ny = cy + dy;
              if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
              var ni = ny * W + nx;
              if (mask[ni] && !seen[ni]) { seen[ni] = 1; qx[tail] = nx; qy[tail] = ny; tail++; }
            }
          }
        }
        if (area < 12) continue;
        var bw = maxX - minX + 1, bh = maxY - minY + 1;
        /* 머리카락/안전모: 성분 위 테두리의 어두운 픽셀 비율 (측면 얼굴의 핵심 단서) */
        var dark = 0, ring = 0;
        var pad = Math.max(2, Math.round(Math.min(bw, bh) * 0.35));
        for (var ry = Math.max(0, minY - pad); ry < minY; ry++) {
          for (var rx = Math.max(0, minX - pad); rx <= Math.min(W - 1, maxX + pad); rx += 2) {
            var rp = (ry * W + rx) * 4;
            var lum = 0.2126 * data[rp] + 0.7152 * data[rp + 1] + 0.0722 * data[rp + 2];
            ring++; if (lum < 80) dark++;
          }
        }
        /* 눈·눈썹·안경: 얼굴 위·중간 띠(가로 15~85%, 세로 12~45%)의 어두운 픽셀 비율.
           "피부색 사물"과 "얼굴"을 가르는 핵심 단서다(정면·측면 모두 눈이 보인다). */
        var eyeDark = 0, eyeAll = 0;
        var ex1 = minX + bw * 0.15, ex2 = minX + bw * 0.85;
        var ey1 = minY + bh * 0.12, ey2 = minY + bh * 0.45;
        for (var yy = Math.max(0, Math.round(ey1)); yy <= Math.min(H - 1, Math.round(ey2)); yy++) {
          for (var xx = Math.max(0, Math.round(ex1)); xx <= Math.min(W - 1, Math.round(ex2)); xx++) {
            var ep = (yy * W + xx) * 4;
            var el = 0.2126 * data[ep] + 0.7152 * data[ep + 1] + 0.0722 * data[ep + 2];
            eyeAll++; if (el < 78) eyeDark++;
          }
        }
        out.push({
          x: minX, y: minY, w: bw, h: bh, area: area,
          fill: area / (bw * bh),
          ratio: bh / bw,
          darkRing: ring ? dark / ring : 0,
          eyeRatio: eyeAll ? eyeDark / eyeAll : 0,
          rgb: [sumR / area, sumG / area, sumB / area]
        });
      }
    }
    return out;
  }

  function mergeBoxes(list) {
    var out = list.slice();
    var merged = true;
    while (merged) {
      merged = false;
      for (var i = 0; i < out.length && !merged; i++) {
        for (var j = i + 1; j < out.length; j++) {
          var a = out[i], b = out[j];
          var gapX = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
          var gapY = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
          var tol = 0.22 * Math.max(a.w, a.h, b.w, b.h);
          /* 크기가 너무 다른 성분(얼굴 + 배경 면체)은 합치지 않는다 — 큰 가림을 만든다 */
          var big = Math.max(a.w * a.h, b.w * b.h), small = Math.min(a.w * a.h, b.w * b.h);
          if (small * 6 < big) continue;
          if (gapX <= tol && gapY <= tol) {
            var x1 = Math.min(a.x, b.x), y1 = Math.min(a.y, b.y);
            var x2 = Math.max(a.x + a.w, b.x + b.w), y2 = Math.max(a.y + a.h, b.y + b.h);
            out[i] = {
              x: x1, y: y1, w: x2 - x1, h: y2 - y1,
              eyeRatio: Math.max(a.eyeRatio || 0, b.eyeRatio || 0),
              darkRing: Math.max(a.darkRing || 0, b.darkRing || 0)
            };
            out.splice(j, 1);
            merged = true;
            break;
          }
        }
      }
    }
    return out;
  }

  /* 정면(세로/가로 0.7~2.0 · 채움 0.5↑)과 측면(좁고 머리카락이 위에 붙음)을 모두 받되,
     눈·눈썹 흔적 또는 두터운 머리카락·안전모 중 하나는 반드시 있어야 "사람 얼굴"로 본다. */
  function personRegions(data, W, H) {
    var mask = morph(skinMask(data, W, H), W, H, 1);
    var comps = components(mask, W, H, data);
    var total = W * H;
    var keep = [];
    for (var i = 0; i < comps.length; i++) {
      var c = comps[i];
      if (c.area < total * 0.0012) continue;           /* 너무 작은 점 */
      if (c.area > total * 0.22) continue;             /* 벽·바닥 같은 큰 면 */
      if (c.w < 8 || c.h < 8) continue;
      if (c.fill < 0.45) continue;                     /* 흘어진 잡음 */
      if (c.ratio < 0.55 || c.ratio > 2.6) continue;
      if (c.w > W * 0.55) continue;                    /* 가로로 너무 넓다 */
      var eye = c.eyeRatio >= 0.006 && c.eyeRatio <= 0.30;
      var hair = c.darkRing >= 0.42;
      if (!eye && !hair) continue;
      var frontal = c.ratio >= 0.7 && c.ratio <= 2.0 && c.fill >= 0.5;
      var profile = c.ratio >= 1.0 && c.ratio <= 2.4 && c.fill >= 0.42;
      if (!frontal && !profile) continue;
      keep.push({ x: c.x, y: c.y, w: c.w, h: c.h, areas: c.area, eyeRatio: c.eyeRatio, darkRing: c.darkRing });
    }
    if (!keep.length) return [];
    var boxes = mergeBoxes(keep);
    var out = [];
    for (var k = 0; k < boxes.length; k++) {
      var b = boxes[k];
      if (b.w > W * 0.6 || b.h > H * 0.9) continue;
      if (b.w * b.h > total * 0.30) continue;
      /* 사람 영역으로 넓힌다 — 머리카락·안전모(위), 턱·목(아래), 옆 여백 */
      var px = b.w * 0.22, pt = b.h * 0.34, pb = b.h * 0.45;   /* 아래로 넓게 — 가슴 명찰까지 덮는다 */
      var x = Math.max(0, Math.round(b.x - px));
      var y = Math.max(0, Math.round(b.y - pt));
      var x2 = Math.min(W, Math.round(b.x + b.w + px));
      var y2 = Math.min(H, Math.round(b.y + b.h + pb));
      out.push({ x: x, y: y, w: Math.max(2, x2 - x), h: Math.max(2, y2 - y) });
      if (out.length >= 4) break;      /* 휴리스틱은 확신도가 낮다 — 최대 4곳만 */
    }
    return out;
  }
  R.personRegions = personRegions;
  /* 진단용 — 감지 단계별 값을 그대로 볼 수 있게 열어 둔다(화면 기능에는 쓰지 않는다) */
  R.__debug = { skinMask: skinMask, morph: morph, components: components, mergeBoxes: mergeBoxes, heuristicRegions: heuristicRegions };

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

  /* 캔버스 안의 사람 영역을 모두 모자이크 — 가린 곳 수를 돌려준다 (휴리스틱 단독) */
  /* 휴리스틱: 캔버스에서 사람 영역(픽셀 좌표)만 찾는다 */
  function heuristicRegions(canvas) {
    var W = canvas.width, H = canvas.height;
    if (!W || !H) return [];
    var sc = Math.min(1, FACE_MAX_SIDE / Math.max(W, H));
    var sw = Math.max(1, Math.round(W * sc)), sh = Math.max(1, Math.round(H * sc));
    var tmp = document.createElement('canvas');
    tmp.width = sw; tmp.height = sh;
    var tctx = tmp.getContext('2d');
    tctx.drawImage(canvas, 0, 0, sw, sh);
    var img = tctx.getImageData(0, 0, sw, sh);
    return personRegions(img.data, sw, sh).map(function (r) {
      return { x: Math.round(r.x / sc), y: Math.round(r.y / sc), w: Math.round(r.w / sc), h: Math.round(r.h / sc) };
    });
  }

  function mosaicAll(canvas, regions) {
    var ctx = canvas.getContext('2d');
    regions.forEach(function (b) {
      mosaicRect(ctx, b.x, b.y, b.w, b.h, Math.max(6, Math.round(Math.min(b.w, b.h) / 8)));
    });
  }

  /* ---------------------------------------- 3-1) 네이티브 얼굴 감지(있으면) — 비차단
     · 기본 경로는 위의 순수 Canvas/JS 휴리스틱이다(1장당 수십 ms, 내려받는 것 없음).
     · 브라우저에 FaceDetector(Shape Detection)가 **이미** 있으면 그 결과를 덧붙인다.
       새 모델·WASM 을 내려받지 않으므로 사진 업로드·JSA 생성이 느려지지 않는다.
     · 300ms 안에 응답하지 않으면 그냥 건너뛴다(화면·분석 지연 0). */
  var NATIVE_WAIT_MS = 300;
  R.faceEngine = function () { return (typeof window.FaceDetector === 'function') ? 'native+heuristic' : 'heuristic'; };

  /* 네이티브 얼굴 상자 검증 — 상자 안 피부색 비율이 너무 낮으면 기계·배경 오탐으로 본다 */
  function verifyFaceBox(data, W, H, box) {
    var x = Math.max(0, Math.round(box.x)), y = Math.max(0, Math.round(box.y));
    var w = Math.min(W - x, Math.round(box.w)), h = Math.min(H - y, Math.round(box.h));
    if (w < 4 || h < 4) return false;
    var skin = 0, all = 0;
    for (var yy = y; yy < y + h; yy += 2) {
      for (var xx = x; xx < x + w; xx += 2) {
        var p = (yy * W + xx) * 4, r = data[p], g = data[p + 1], b = data[p + 2];
        all++;
        if (r > 80 && r > g && g >= b && (r - Math.min(g, b)) > 12) skin++;
      }
    }
    return all > 0 && skin / all >= 0.06;
  }

  /* 네이티브 FaceDetector 결과(있을 때만) — 실패·미지원·지연이면 빈 배열 */
  async function detectNative(canvas) {
    if (typeof window.FaceDetector !== 'function') return [];
    try {
      var W = canvas.width, H = canvas.height;
      var sc = Math.min(1, FACE_MAX_SIDE / Math.max(W, H));
      var sw = Math.max(1, Math.round(W * sc)), sh = Math.max(1, Math.round(H * sc));
      var tmp = document.createElement('canvas');
      tmp.width = sw; tmp.height = sh;
      var tctx = tmp.getContext('2d');
      tctx.drawImage(canvas, 0, 0, sw, sh);
      var img = tctx.getImageData(0, 0, sw, sh);
      var det = new window.FaceDetector({ maxDetectedFaces: 8, fastMode: true });
      var res = await Promise.race([
        det.detect(tmp),
        new Promise(function (resolve) { setTimeout(function () { resolve(null); }, NATIVE_WAIT_MS); })
      ]);
      if (!res || !res.length) return [];
      var out = [];
      for (var i = 0; i < res.length && out.length < 4; i++) {
        var bb = res[i].boundingBox;
        if (!bb) continue;
        var box = { x: bb.x || 0, y: bb.y || 0, w: bb.width || 0, h: bb.height || 0 };
        if (box.w < 6 || box.h < 6) continue;
        if (box.w * box.h > W * H * 0.30) continue;
        var ex = box.w * 0.18, ey = box.h * 0.20, eb = box.h * 0.16;
        var bx = Math.max(0, box.x - ex), by = Math.max(0, box.y - ey);
        var bw = Math.min(W - bx, box.w + ex * 2), bh = Math.min(H - by, box.h + ey + eb);
        if (!verifyFaceBox(img.data, sw, sh, { x: bx * sc, y: by * sc, w: bw * sc, h: bh * sc })) continue;
        out.push({ x: Math.round(bx), y: Math.round(by), w: Math.round(bw), h: Math.round(bh) });
      }
      return out;
    } catch (e) { return []; }
  }

  /* 최종 — 휴리스틱(기본) + 네이티브 결과(있을 때) */
  R.autoMaskCanvas = async function (canvas, opts) {
    var regions = [];
    var engine = 'heuristic';
    try { regions = heuristicRegions(canvas); } catch (e) { regions = []; }
    try {
      var extra = await detectNative(canvas);
      if (extra.length) {
        extra.forEach(function (b) {
          var dup = regions.some(function (r) {
            var ix = Math.max(0, Math.min(r.x + r.w, b.x + b.w) - Math.max(r.x, b.x));
            var iy = Math.max(0, Math.min(r.y + r.h, b.y + b.h) - Math.max(r.y, b.y));
            return ix * iy > 0.4 * Math.min(r.w * r.h, b.w * b.h);
          });
          if (!dup) regions.push(b);
        });
        engine = 'native+heuristic';
      }
    } catch (e) { /* 네이티브 없음 → 휴리스틱 그대로 */ }
    if (!regions.length) return { count: 0, regions: [], engine: engine };
    mosaicAll(canvas, regions);
    return { count: regions.length, regions: regions, engine: engine };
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
    var out = { dataUrl: dataUrl, b64: String(dataUrl || '').split(',')[1] || '', regions: [], masked: false };
    if (!dataUrl || !settings.person) return out;
    try {
      var img = await loadImage(dataUrl);
      var canvas = document.createElement('canvas');
      canvas.width = opts.w || img.naturalWidth || img.width;
      canvas.height = opts.h || img.naturalHeight || img.height;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      var res = await R.autoMaskCanvas(canvas);
      if (!res.count) return out;
      var enc = canvasToJpeg(canvas, opts.quality == null ? 0.80 : opts.quality);
      return { dataUrl: enc.dataUrl, b64: enc.b64, w: enc.w, h: enc.h, regions: res.regions, masked: true, engine: res.engine };
    } catch (e) {
      return out;
    }
  };

  /* 프레임 썸네일 다시 만들기(가려진 픽셀 기준) */
  R.makeThumb = async function (dataUrl, maxSide, quality) {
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
              '<p class="text-[11px] text-slate-500">문지르거나 네모를 그려 회사 로고·명찰·얼굴·번호판을 <b>픽셀째</b> 덮습니다. 저장하면 전송 사진이 바뀝니다.</p>' +
            '</div>' +
            '<button type="button" data-jred-close="1" class="shrink-0 w-8 h-8 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 text-[15px]" aria-label="닫기">✕</button>' +
          '</div>' +
          '<div id="jredTools" class="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-slate-200 bg-slate-50">' +
            '<button type="button" data-jred-tool="auto" class="jred-tool">🙂 사람 자동 가리기</button>' +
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
      ED.undo.push(d);
      if (ED.undo.length > 8) ED.undo.shift();
    } catch (e) { /* 큰 이미지 메모리 부족 → 되돌리기만 포기 */ }
  }

  function edInfo() {
    var el = document.getElementById('jredInfo');
    if (!el || !ED) return;
    el.innerHTML = '자동으로 가린 곳 <b>' + ED.regions.length + '곳</b> · 손으로 더 가리거나 지우개로 되돌릴 수 있습니다' +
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
          for (var col = 0; col < w * 4; col++) part.data[dst + col] = ED.orig[src + col];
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
        var kind = tool.getAttribute('data-jred-tool');
        if (kind === 'auto') { runAutoMask(); return; }
        ED.tool = kind;
        modal.querySelectorAll('[data-jred-tool]').forEach(function (b) {
          b.classList.toggle('is-on', b.getAttribute('data-jred-tool') === kind);
        });
        return;
      }
      var act = t && t.closest ? t.closest('[data-jred-act]') : null;
      if (act) {
        var a = act.getAttribute('data-jred-act');
        if (a === 'undo') {
          if (ED && ED.undo.length) {
            var prev = ED.undo.pop();
            ED.ctx.putImageData(prev, 0, 0);
            ED.dirty = true;
            edInfo();
          }
        } else if (a === 'reset') {
          if (!ED) return;
          edPush();
          if (ED.autoData) ED.ctx.putImageData(ED.autoData, 0, 0);
          else if (ED.orig) ED.ctx.putImageData(ED.orig, 0, 0);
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
      if (!ED) return;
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

  async function runAutoMask() {
    if (!ED) return;
    edPush();
    /* 원본(가림 전) 픽셀로 되돌린 뒤 감지 — 이미 가린 픽셀에서 다시 찾으면 성분이 사라진다 */
    if (ED.orig) ED.ctx.putImageData(ED.orig, 0, 0);
    var el = document.getElementById('jredInfo');
    if (el) el.textContent = '사람 얼굴을 찾는 중입니다…';
    var res = await R.autoMaskCanvas(ED.canvas, { merge: true });
    ED.regions = res.regions.length ? res.regions : ED.regions;
    ED.dirty = true;
    edInfo();
    if (!res.count) toastSafe('사람 얼굴을 찾지 못했습니다 — 브러시로 직접 가려 주세요.');
  }

  function toastSafe(msg) {
    try { if (window.JSA && window.JSA.toast) { window.JSA.toast(msg, 'warn'); return; } } catch (e) { /* ignore */ }
    var el = document.getElementById('toast');
    if (el) { el.textContent = msg; el.classList.remove('hidden'); setTimeout(function () { el.classList.add('hidden'); }, 2600); }
  }
  R.toast = toastSafe;

  function closeEditor(saveIt) {
    var modal = document.getElementById('jredModal');
    if (!ED) { if (modal) { modal.classList.remove('on'); modal.classList.add('hidden'); } return; }
    var ed = ED;
    if (modal) { modal.classList.remove('on'); modal.classList.add('hidden'); }
    ED = null;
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
  R.openEditor = async function (opts) {
    opts = opts || {};
    ensureEditor();
    var modal = document.getElementById('jredModal');
    var canvas = document.getElementById('jredCanvas');
    var nameEl = document.getElementById('jredName');
    if (!modal || !canvas) return;
    if (nameEl) nameEl.textContent = opts.name || '사진';
    var img;
    try { img = await loadImage(opts.dataUrl); } catch (e) { toastSafe('이미지를 열지 못했습니다.'); return; }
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
    /* 열자마자 자동 감지 — 이미 가려 둔 사진이면 그 상태를 「초기화」 기준으로 삼는다 */
    if (opts.auto !== false && settings.person) {
      var res = await R.autoMaskCanvas(canvas);
      /* 이미 가려 둔 사진이면 감지 결과가 0 — 이전 가림 기록을 지우지 않는다 */
      ED.regions = res.regions.length ? res.regions : (opts.regions || []).slice();
      try { ED.autoData = ctx.getImageData(0, 0, W, H); } catch (e) { ED.autoData = null; }
      edInfo();
    } else {
      edInfo();
      if (opts.regions && opts.regions.length) ED.regions = opts.regions.slice();
    }
    modal.classList.add('on');
    modal.classList.remove('hidden');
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

  function photoStats() {
    var st = null;
    try { st = (window.JSA && JSA.state) || null; } catch (e) { st = null; }
    var s = { photos: 0, photosMasked: 0, regions: 0, frames: 0, framesMasked: 0, frameRegions: 0 };
    if (!st) return s;
    (st.photos || []).forEach(function (p) {
      s.photos++;
      if (p && (p.regions || []).length) { s.photosMasked++; s.regions += p.regions.length; }
      else if (p && p.masked) { s.photosMasked++; }
    });
    (st.videoFrames || []).forEach(function (f) {
      s.frames++;
      if (f && (f.regions || []).length) { s.framesMasked++; s.frameRegions += f.regions.length; }
      else if (f && f.masked) { s.framesMasked++; }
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
      badge.textContent = (settings.on || settings.person) ? bits.join(' · ') : '가림 꺼짐';
      badge.className = 'chip shrink-0 ' + (pv.total || ps.photosMasked || ps.framesMasked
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
        (ps.framesMasked ? ' · 프레임 ' + ps.framesMasked + '장(' + ps.frameRegions + '곳)' : '') + '</p>' +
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
    var terms = document.getElementById('redactTerms');
    if (!document.getElementById('secRedact')) return;
    if (on) on.checked = !!settings.on;
    if (person) person.checked = !!settings.person;
    if (terms) terms.value = settings.terms || '';
    if (on) on.addEventListener('change', function () { settings.on = !!on.checked; save(); R.refresh(); });
    if (person) person.addEventListener('change', function () { settings.person = !!person.checked; save(); R.refresh(); });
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
    ['secInput', 'viewUpgrade', 'secBatch'].forEach(function (id) {
      var root = document.getElementById(id);
      if (!root) return;
      root.addEventListener('input', debounce(function () { R.refresh(); }, 400));
      root.addEventListener('change', debounce(function () { R.refresh(); }, 400));
    });
    /* 설정 패널 연결 — 아래 입력이 바뀔 때마다 배지를 다시 센다 */
    R.refresh();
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
