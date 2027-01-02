/* ============================================================================
   HSE Insight Hub — AI 위험성평가 (JSA 등) Management (Phase 1)
   js/jsa.js
   · 기존 index.html / chem.js / board.js 와 완전히 분리된 독립 모듈 (window.JSA)
   · 데이터 → ① 화면 미리보기 ② A4 인쇄(PDF) ③ Excel(.xlsx) 세 출력이 같은 문서
     객체를 소비한다(단일 소스).
   · 표준 양식(12열 A~L)은 아래 COLS / ITEMS 레이아웃 데이터로 정의한다.
     원본 .xlsx 를 받으면 assets/jsa-template.xlsx 로 넣고 CFG.templateUrl 만 켜면
     서식을 그대로 두고 값만 채운다.
   ========================================================================== */
(function () {
  'use strict';

  var JSA = window.JSA = {};

  /* 테스트 연결점 — 주소에 ?test=1 이 있을 때만 붙인다.
     일반 방문자 화면(프로덕션)에는 디버그용 함수가 노출되지 않는다. */
  var TEST_HOOKS = (function () {
    try { return /[?&]test=1(&|$)/.test(window.location.search || ''); } catch (e) { return false; }
  })();

  /* ------------------------------------------------------------------ 설정 */
  var CFG = JSA.config = {
    templateUrl: null,          /* 예: 'assets/jsa-template.xlsx' — 켜면 서식 유지 모드 */
    api: '/api/jsa-analyze',
    upgradeApi: '/api/jsa-upgrade',
    maxPhotos: 20,              /* 사진과 영상 프레임 합계 */
    maxMediaB64: 3200000,       /* 실제 전송 전 이미지 합계 상한(base64) */
    targetPhotoB64: 150000,     /* 장당 약 110KB JPEG 목표, 품질 하한 유지 */
    maxUpgradePhotos: 3,
    maxUpgradeDocImages: 5,     /* 기존 문서 판독용 사진·스캔 PDF 페이지 이미지 */
    maxUpgradeFiles: 3,
    maxUpgradeTextChars: 40000,
    maxPhotoMB: 20,             /* 원본 파일 상한(브라우저에서 축소) */
    maxVideoMB: 200,            /* 동영상 원본 상한(브라우저 안에서만 읽는다) */
    maxDocMB: 30,               /* 업그레이드·일괄 문서 파일 상한 */
    videoFrames: 0,             /* 0 = 길이·분석 모드에 따른 최대 20장 자동 */
    maxSidePx: 1280,            /* 전송 전 긴 변 축소 */
    jpegQuality: 0.78,
    /* --- Phase 2: 저장소 (로그인 = Supabase / 게스트 = localStorage) --- */
    supabaseUrl: 'https://brvimcswnwizbmipukpe.supabase.co',
    supabaseKey: 'sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe',
    docPrefix: 'HSE-JSA',
    thumbPx: 320,               /* 저장하는 경량 썸네일 긴 변 */
    thumbQuality: 0.55,
    maxLocalDocs: 80            /* 게스트 브라우저에 보관하는 최대 건수 */
  };

  var PHASES = ['1. 작업전', '2. 작업시', '3. 작업종료 후'];

  /* ---------------------------------------- 작성 모드(간단/상세) 정의
     결과의 깊이를 정한다. 서버(api/jsa-analyze.js)가 같은 키(detailLevel)로
     프롬프트 분량을 바꿔 생성한다. */
  var MODES = {
    simple: { key: 'simple', icon: '⚡', name: '간단 버전', chip: '⚡ 간단 버전', desc: '핵심 요약 · A4 1장용' },
    detailed: { key: 'detailed', icon: '📋', name: '상세 버전', chip: '📋 상세 버전', desc: '세부 Flow · 정밀 대책' }
  };
  var MODE_STORE_KEY = 'hse.jsa.detailLevel';
  function loadMode() {
    try {
      var v = window.localStorage && window.localStorage.getItem(MODE_STORE_KEY);
      if (v === 'simple' || v === 'detailed') return v;
    } catch (e) { /* 저장소 사용 불가 시 기본값 */ }
    return 'simple';
  }
  function saveMode(level) {
    try { if (window.localStorage) window.localStorage.setItem(MODE_STORE_KEY, level); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------- 표준 양식 레이아웃 (사진 실측) */
  /* A: 좌측 여백열, B:C 구분, D:F 작업 내용, G:J 위험 요소, K:L 안전 대책      */
  var COLS = [
    { k: 'A', px: 12 }, { k: 'B', px: 77 }, { k: 'C', px: 77 },
    { k: 'D', px: 83 }, { k: 'E', px: 83 }, { k: 'F', px: 84 },
    { k: 'G', px: 97 }, { k: 'H', px: 97 }, { k: 'I', px: 97 },
    { k: 'J', px: 44 }, { k: 'K', px: 190 }, { k: 'L', px: 173 }
  ];
  var TOTAL_PX = COLS.reduce(function (n, c) { return n + c.px; }, 0);

  /* 기본정보 6항목: 라벨/값 병합 범위와 행 범위(원본 양식과 같은 순서 고정) */
  var ITEMS = [
    { no: '1.', label: '공정', key: 'process', rows: [6, 8], labelCols: 'A:C', valCols: 'D:L' },
    { no: '2.', label: '작업명', key: 'taskName', rows: [9, 11], labelCols: 'A:C', valCols: 'D:L' },
    { no: '3.', label: '작업개요', key: 'summary', rows: [12, 14], labelCols: 'A:C', valCols: 'D:L' },
    /* 4번도 다른 항목과 같은 라벨 범위(A:C)를 쓴다 — 라벨/값 세로 구분선이
       1~3·5~6번과 한 줄로 맞는다(예전 A:F 는 이 줄만 구분선이 오른쪽으로 밀렸다) */
    { no: '4.', label: '개인보호구 및 안전장비', key: 'ppe', rows: [15, 17], labelCols: 'A:C', valCols: 'D:L' },
    { no: '5.', label: '작업공구', key: 'tools', rows: [18, 19], labelCols: 'A:C', valCols: 'D:L' },
    { no: '6.', label: '작업 Flow', key: 'flow', rows: [20, 21], labelCols: 'A:C', valCols: 'D:L' }
  ];
  var HEADER_ROW = 22;          /* 분석표 머리행 */

  /* ------------------------------------------------------------------ 유틸 */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function nl2br(s) { return esc(s).replace(/\n/g, '<br>'); }
  function todayISO() {
    var d = new Date();
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function trim(s) { return String(s == null ? '' : s).replace(/\s+$/g, '').replace(/^\s+/, ''); }
  /* 같은 HTML이면 다시 그리지 않는다 — 입력칸 blur(change) 때 목록이 재생성되어
     그 위를 누른 클릭이 사라지는 것을 막는다. */
  function setHtml(el, html) {
    if (!el) return;
    if (el.__jsaHtml === html) return;
    el.__jsaHtml = html;
    el.innerHTML = html;
  }
  function debounce(fn, ms) {
    var t;
    return function () {
      var a = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, a); }, ms);
    };
  }
  var toastTimer;
  function toast(msg, kind) {
    var el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'fixed left-1/2 -translate-x-1/2 bottom-5 z-50 px-4 py-2.5 rounded-xl text-white text-[12.5px] font-semibold shadow-xl ' +
      (kind === 'err' ? 'bg-rose-600' : kind === 'ok' ? 'bg-emerald-600' : 'bg-navy-900');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.className = 'fixed left-1/2 -translate-x-1/2 bottom-5 z-50 hidden px-4 py-2.5 rounded-xl bg-navy-900 text-white text-[12.5px] font-semibold shadow-xl';
    }, 3200);
  }

  /* --------------------------------------------- Issue #34 첨부·저장 안정화 도구 */
  var _uidSeq = 0;
  function makeUid(prefix) {
    _uidSeq++;
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + _uidSeq.toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function fnv1a(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(16);
  }
  /* 콘텐츠 키 — 표시 이름이 같아도 다른 사진을 구분한다(이름은 표시용) */
  function contentKeyOf(b64) {
    var s = String(b64 || '');
    try {
      if (window.crypto && window.crypto.subtle && window.TextEncoder) {
        return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(function (buf) {
          var a = new Uint8Array(buf), out = '';
          for (var i = 0; i < a.length; i++) out += ('0' + a[i].toString(16)).slice(-2);
          return out.slice(0, 24);
        }).catch(function () { return 'fnv_' + fnv1a(s) + '_' + s.length; });
      }
    } catch (e) { /* fall through */ }
    return Promise.resolve('fnv_' + fnv1a(s) + '_' + s.length);
  }
  /* 표시 이름은 목록 안에서만 겹치지 않게 번호를 붙인다 — 원본 파일이름은 sourceName 에 남긴다 */
  function uniqueDisplayName(base, list, skipUid) {
    var name = trim(base) || 'photo.jpg';
    var taken = {};
    (list || []).forEach(function (p) { if (p && p.uid !== skipUid) taken[p.name] = 1; });
    if (!taken[name]) return name;
    var dot = name.lastIndexOf('.');
    var stem = dot > 0 ? name.slice(0, dot) : name;
    var ext = dot > 0 ? name.slice(dot) : '';
    var n = 2;
    while (taken[stem + ' (' + n + ')' + ext]) n++;
    return stem + ' (' + n + ')' + ext;
  }
  function findPhotoIndex(list, uid) {
    for (var i = 0; i < (list || []).length; i++) if (list[i] && (list[i].uid === uid || list[i].id === uid)) return i;
    return -1;
  }
  function photoSignature() {
    return (state.photos || []).map(function (p) { return (p.uid || p.id || '') + ':' + (p.contentKey || p.sizeKB || '') + ':' + p.w + 'x' + p.h; }).join('|');
  }
  function isDirty() { return !!(state.dirty || state.edited); }
  function markDirty() { state.dirty = true; }
  function confirmDiscard(message) {
    if (!isDirty()) return true;
    try {
      return !!window.confirm(message || '저장하지 않은 변경 내용이 있습니다. 계속하면 이 내용이 사라집니다.\n계속할까요?');
    } catch (e) { return false; }
  }
  var ATTACH_CODE_LABEL = {
    unsupported_type: '지원하지 않는 형식', too_large: '용량 초과', decode_failed: '사진 열기 실패',
    heic_failed: 'HEIC 변환 실패', video_failed: '영상 장면 추출 실패', max_count: '최대 장수 초과',
    read_failed: '파일 읽기 실패', attach_failed: '첨부 실패',
    type_mismatch: '파일 내용 불일치', unsupported_codec: '지원하지 않는 코덱',
    video_partial: '일부 장면만 추출', hwp_convert: 'HWPX·PDF 변환 필요', partial_read: '일부만 반영'
  };

  /* ------------------------------------------- 파일 형식·내용 검사 정책 (Issue #34 F34-02~04)
     기기·파일 제공자마다 MIME 이 비어 있거나(application/octet-stream) 확장자만 오는 경우가 있다.
     MIME 하나만 믿지 않고 ① 확장자 ② MIME ③ 실제 파일 첫 바이트(시그니처) ④ 디코드 성공을
     함께 본다. 허용 목록·한도는 기능별로 이 한 곳에서만 정의한다. */
  var FILE_POLICY = {
    photo: {
      label: '사진(JPG·PNG·WEBP·GIF·BMP·HEIC)',
      exts: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'heic', 'heif'],
      mimes: ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/heic', 'image/heif'],
      maxMB: 20
    },
    video: {
      label: '동영상(MP4·MOV·M4V·WEBM)',
      exts: ['mp4', 'mov', 'm4v', 'webm'],
      mimes: ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'],
      maxMB: 200
    },
    doc: {
      label: 'PDF·Word(DOCX·DOC)·한글(HWPX)·Excel(XLSX·XLS)·TXT·CSV',
      exts: ['pdf', 'docx', 'doc', 'hwpx', 'xlsx', 'xls', 'txt', 'csv'],
      convertOnly: { hwp: 'HWPX·PDF' },
      maxMB: 30
    }
  };
  function fileExt(name) { var m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/); return m ? m[1] : ''; }
  function fileMime(f) { return String((f && f.type) || '').split(';')[0].trim().toLowerCase(); }
  function readHead(file, n) {
    return Promise.resolve().then(function () {
      if (!file) return new Uint8Array(0);
      if (typeof file.arrayBuffer === 'function' && (!file.size || file.size <= (n || 64))) {
        return file.arrayBuffer().then(function (b) { return new Uint8Array(b).subarray(0, n || 64); });
      }
      if (typeof file.slice === 'function') {
        var blob = file.slice(0, n || 64);
        if (blob && blob.arrayBuffer) return blob.arrayBuffer().then(function (b) { return new Uint8Array(b); });
      }
      if (typeof FileReader !== 'undefined') {
        return new Promise(function (res, rej) {
          var r = new FileReader();
          r.onload = function () { res(new Uint8Array(r.result || []).subarray(0, n || 64)); };
          r.onerror = rej; r.readAsArrayBuffer(file);
        });
      }
      return new Uint8Array(0);
    }).catch(function () { return new Uint8Array(0); });
  }
  function asciiOf(u8, a, b) { var s = ''; for (var i = a; i < b && i < u8.length; i++) s += String.fromCharCode(u8[i]); return s; }
  function sniffSignature(u8) {
    if (!u8 || !u8.length) return 'empty';
    if (u8[0] === 0xFF && u8[1] === 0xD8 && u8[2] === 0xFF) return 'jpeg';
    if (u8.length >= 8 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47) return 'png';
    if (asciiOf(u8, 0, 4) === 'GIF8') return 'gif';
    if (asciiOf(u8, 0, 2) === 'BM') return 'bmp';
    if (asciiOf(u8, 0, 4) === 'RIFF' && asciiOf(u8, 8, 12) === 'WEBP') return 'webp';
    if (asciiOf(u8, 4, 8) === 'ftyp') {
      var brand = asciiOf(u8, 8, 12).toLowerCase();
      if (/^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1|heif|avif)$/.test(brand)) return 'heic';
      if (brand === 'qt  ') return 'mov';
      return 'mp4';
    }
    if (u8.length >= 4 && u8[0] === 0x1A && u8[1] === 0x45 && u8[2] === 0xDF && u8[3] === 0xA3) return 'webm';
    if (asciiOf(u8, 0, 5) === '%PDF-') return 'pdf';
    if (u8[0] === 0x50 && u8[1] === 0x4B && (u8[2] === 0x03 || u8[2] === 0x05 || u8[2] === 0x07)) return 'zip';
    if (u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0) return 'ole';
    if (asciiOf(u8, 0, 5) === '{\\rtf') return 'rtf';
    var head = asciiOf(u8, 0, Math.min(u8.length, 64));
    if (/^\s*<(?:!doctype|html|\?xml|table|p\b)/i.test(head)) return 'html';
    for (var z = 0; z < Math.min(u8.length, 64); z++) if (u8[z] === 0) return 'binary';
    return 'text';
  }
  var PHOTO_SIGS = ['jpeg', 'png', 'webp', 'gif', 'bmp', 'heic'];
  var VIDEO_SIGS = ['mp4', 'mov', 'webm'];
  /* 사진·영상 파일 분류. only:'photo' = 사진만, 'media' = 사진·영상 모두 */
  async function classifyMedia(file, opt) {
    opt = opt || {};
    var only = opt.only || 'media';
    var name = (file && file.name) || '파일';
    var ext = fileExt(name), mime = fileMime(file);
    var u8 = await readHead(file, 64);
    var sig = sniffSignature(u8);
    var pm = FILE_POLICY.photo, vm = FILE_POLICY.video;
    var actualPhoto = PHOTO_SIGS.indexOf(sig) >= 0;
    var actualVideo = VIDEO_SIGS.indexOf(sig) >= 0;
    if (actualPhoto) {
      if (ext && pm.exts.indexOf(ext) < 0) {
        return { ok: false, kind: 'photo', sig: sig, code: 'unsupported_type',
          message: fileLabel(name) + ' — 확장자(.' + ext + ')가 ' + pm.label + ' 형식이 아닙니다. 파일 이름·형식을 확인해 주세요.' };
      }
      return { ok: true, kind: 'photo', sig: sig, ext: ext, mime: mime };
    }
    if (actualVideo) {
      if (only === 'photo') {
        return { ok: false, kind: 'video', sig: sig, code: 'unsupported_type',
          message: fileLabel(name) + ' — 동영상입니다. 사진 교체에는 ' + pm.label + '만 올릴 수 있습니다. 동영상은 「사진·동영상 첨부」로 추가해 주세요.' };
      }
      if (ext && vm.exts.indexOf(ext) < 0) {
        return { ok: false, kind: 'video', sig: sig, code: 'unsupported_type',
          message: fileLabel(name) + ' — 확장자(.' + ext + ')가 ' + vm.label + ' 형식이 아닙니다.' };
      }
      return { ok: true, kind: 'video', sig: sig, ext: ext, mime: mime };
    }
    /* 시그니처가 사진·영상이 아님 — 확장자·MIME 이 사진/영상을 주장하면 위조·손상 */
    var claimsPhoto = pm.exts.indexOf(ext) >= 0 || /^image\//.test(mime);
    var claimsVideo = vm.exts.indexOf(ext) >= 0 || /^video\//.test(mime);
    if (claimsPhoto || claimsVideo) {
      return { ok: false, kind: claimsPhoto ? 'photo' : 'video', sig: sig, code: 'type_mismatch',
        message: fileLabel(name) + ' — 파일 내용이 ' + (claimsPhoto ? '사진' : '동영상') + ' 형식이 아닙니다(확장자만 바뀐 파일이거나 손상된 파일). 원본 파일을 다시 저장·선택해 주세요.' };
    }
    return { ok: false, kind: '', sig: sig, code: 'unsupported_type',
      message: fileLabel(name) + ' — ' + (only === 'photo' ? pm.label : pm.label + ' 또는 ' + vm.label) + '만 올릴 수 있습니다.' };
  }
  function fileLabel(name) { return String(name || '파일'); }
  /* 파일 전체 바이트의 내용 해시 — 이름·길이가 같아도 다른 문서를 구분(F34-03) */
  function bytesKeyOf(u8) {
    var a = u8 || new Uint8Array(0);
    try {
      if (window.crypto && window.crypto.subtle) {
        return window.crypto.subtle.digest('SHA-256', a).then(function (buf) {
          var b = new Uint8Array(buf), out = '';
          for (var i = 0; i < b.length; i++) out += ('0' + b[i].toString(16)).slice(-2);
          return out.slice(0, 24);
        }).catch(function () { return fnvBytes(a); });
      }
    } catch (e) { /* fall through */ }
    return Promise.resolve(fnvBytes(a));
  }
  function fnvBytes(a) {
    var h = 2166136261;
    for (var i = 0; i < a.length; i++) { h ^= a[i]; h = Math.imul(h, 16777619); }
    return 'fnvb_' + (h >>> 0).toString(16) + '_' + a.length;
  }
  async function fileContentKey(file) {
    if (file && typeof file.arrayBuffer === 'function') {
      try { return await bytesKeyOf(new Uint8Array(await file.arrayBuffer())); } catch (e) { /* FileReader fallback */ }
    }
    if (file && typeof FileReader !== 'undefined') {
      try {
        var buf = await new Promise(function (resolve, reject) {
          var reader = new FileReader();
          reader.onload = function () { resolve(reader.result); };
          reader.onerror = reader.onabort = reject;
          reader.readAsArrayBuffer(file);
        });
        return await bytesKeyOf(new Uint8Array(buf));
      } catch (e) { /* dedup cannot be proved */ }
    }
    /* 바이트를 확인할 수 없을 때 이름·크기만으로 서로 다른 파일을 중복으로 삭제하지 않는다. */
    return 'unknown_' + makeUid('file');
  }
  function setAttachStatus(html, kind) {
    var el = $('attachStatus');
    if (!el) return;
    if (!html) { el.className = 'hidden mt-2.5 rounded-xl border p-3 text-[12px]'; el.innerHTML = ''; return; }
    el.className = 'mt-2.5 rounded-xl border p-3 text-[12px] ' +
      (kind === 'err' ? 'is-err' : kind === 'ok' ? 'is-ok' : kind === 'warn' ? 'is-warn' : 'bg-slate-50 border-slate-200 text-slate-700');
    el.innerHTML = html;
  }
  function addAttachFailure(file, code, message, target, epoch) {
    /* F34-01 — 문서가 바뀐 뒤 도착한 이전 문서의 실패는 새 문서 오류 목록에 넣지 않는다 */
    if (epoch != null && epoch !== state.docEpoch) return null;
    var entry = { uid: makeUid('af'), file: file || null, code: code || 'attach_failed', message: message || '첨부하지 못했습니다.', target: target || 'photo', epoch: state.docEpoch, at: Date.now() };
    state.attachFailures.push(entry);
    renderAttachFailures();
    return entry;
  }
  /* 일부만 읽음 등 차단이 아닌 안내 — 오류 목록과 같은 상자에 경고로 보여 준다(F34-04) */
  function addAttachNote(file, code, message, target, epoch) {
    if (epoch != null && epoch !== state.docEpoch) return null;
    if (!state.attachNotes) state.attachNotes = [];
    var entry = { uid: makeUid('an'), file: file || null, code: code || 'partial_read', message: message || '', target: target || 'photo', epoch: state.docEpoch, note: true, at: Date.now() };
    state.attachNotes.push(entry);
    renderAttachFailures();
    return entry;
  }
  function clearAttachFailures(target, code) {
    state.attachFailures = (state.attachFailures || []).filter(function (f) {
      return !((!target || f.target === target) && (!code || f.code === code));
    });
    renderAttachFailures();
  }
  function renderAttachFailures() {
    var box = $('attachStatus');
    if (!box) return;
    var cur = state.docEpoch;
    var list = (state.attachFailures || []).filter(function (f) { return f && (f.epoch == null || f.epoch === cur); });
    var notes = (state.attachNotes || []).filter(function (f) { return f && (f.epoch == null || f.epoch === cur); });
    var photoFails = list.filter(function (f) { return f.target === 'photo'; });
    var photoNotes = notes.filter(function (f) { return f.target === 'photo'; });
    function noteRow(f) {
      return '<div class="jsa-attach-note-row" data-attach-note="' + esc(f.uid) + '"><span class="chip bg-amber-100 text-amber-900 border border-amber-300">' + esc(ATTACH_CODE_LABEL[f.code] || f.code) + '</span>' +
        '<span class="min-w-0 flex-1 break-words">' + esc(f.message) + '</span>' +
        '<button type="button" data-attach-dismiss="' + esc(f.uid) + '" class="px-2 py-1 rounded-lg bg-white border border-slate-300 text-slate-600 font-bold text-[11px]">확인</button></div>';
    }
    var upBox = $('upgAttachStatus');
    if (upBox) {
      var upFails = list.filter(function (f) { return f.target !== 'photo'; });
      var upNotes = notes.filter(function (f) { return f.target !== 'photo'; });
      if (!upFails.length && !upNotes.length) { upBox.className = 'hidden mt-2 rounded-xl border p-3 text-[12px]'; upBox.innerHTML = ''; upBox.style.background = ''; upBox.style.borderColor = ''; upBox.style.color = ''; }
      else if (!upFails.length) {
        upBox.className = 'mt-2 rounded-xl border p-3 text-[12px] is-warn';
        upBox.style.background = '#FFFBEB'; upBox.style.borderColor = '#FDE68A'; upBox.style.color = '#78350F';
        upBox.innerHTML = '<b>첨부 안내</b> — 일부만 반영되거나 확인이 필요한 파일이 있습니다.<div class="jsa-attach-fail-list">' + upNotes.map(noteRow).join('') + '</div>';
      } else {
        upBox.className = 'mt-2 rounded-xl border p-3 text-[12px] is-err';
        upBox.style.background = '#FFF1F2'; upBox.style.borderColor = '#FECDD3'; upBox.style.color = '#9F1239';
        upBox.innerHTML = '<b>첨부 오류</b> — 문서 이미지/사진을 읽지 못한 파일이 있습니다.<div class="jsa-attach-fail-list">' +
          upFails.map(function (f) {
            return '<div class="jsa-attach-fail-row"><span class="chip bg-rose-100 text-rose-800 border border-rose-200">' + esc(ATTACH_CODE_LABEL[f.code] || f.code) + '</span>' +
              '<span class="min-w-0 flex-1 break-words">' + esc((f.file && f.file.name) || '') + ' — ' + esc(f.message) + '</span>' +
              (f.file ? '<button type="button" data-attach-retry="' + esc(f.uid) + '" class="px-2 py-1 rounded-lg bg-white border border-rose-300 text-rose-700 font-bold text-[11px]">다시 시도</button>' : '') +
              '<button type="button" data-attach-dismiss="' + esc(f.uid) + '" class="px-2 py-1 rounded-lg bg-white border border-slate-300 text-slate-600 font-bold text-[11px]">지우기</button></div>';
          }).join('') + upNotes.map(noteRow).join('') + '</div>';
      }
    }
    if (!photoFails.length && !photoNotes.length) { setAttachStatus(''); return; }
    if (!photoFails.length) {
      setAttachStatus('<b>첨부 안내</b> — 일부만 반영되거나 확인이 필요한 파일이 있습니다.<div class="jsa-attach-fail-list">' + photoNotes.map(noteRow).join('') + '</div>', 'warn');
      return;
    }
    var rows = photoFails.map(function (f) {
      return '<div class="jsa-attach-fail-row"><span class="chip bg-rose-100 text-rose-800 border border-rose-200">첨부 오류 · ' + esc(ATTACH_CODE_LABEL[f.code] || f.code) + '</span>' +
        '<span class="min-w-0 flex-1 break-words">' + esc((f.file && f.file.name) || '') + ' — ' + esc(f.message) + '</span>' +
        (f.file ? '<button type="button" data-attach-retry="' + esc(f.uid) + '" class="px-2 py-1 rounded-lg bg-white border border-rose-300 text-rose-700 font-bold text-[11px]">다시 시도</button>' : '') +
        '<button type="button" data-attach-dismiss="' + esc(f.uid) + '" class="px-2 py-1 rounded-lg bg-white border border-slate-300 text-slate-600 font-bold text-[11px]">지우기</button></div>';
    }).join('') + photoNotes.map(noteRow).join('');
    setAttachStatus('<b>첨부하지 못한 파일이 있습니다.</b> <span class="text-[11px]">(첨부 오류 — 저장·문서번호 충돌과 별개입니다. 원인을 고친 뒤 「다시 시도」하거나 다른 파일을 골라 주세요.)</span><div class="jsa-attach-fail-list">' + rows + '</div>', 'err');
  }

  /* 입력의 FileList 를 배열로 복사한 뒤 곧바로 input.value 를 비운다(iOS Safari 같은 사진 재선택 대비) */
  function takeInputFiles(input) {
    var arr = Array.prototype.slice.call((input && input.files) || []);
    try { if (input) input.value = ''; } catch (e) { /* ignore */ }
    return arr;
  }
  /* ---------------------------------------------- 첨부 직렬 큐 (Issue #34 F34-01)
     첨부 처리는 직렬 큐로 — 연속 촬영·선택, 영상 두 개 동시 선택이 섞이지 않게 한다.
     enqueue 순간 대상 문서 세대(docEpoch)·목적·attachmentId 를 캡처하고, 시작 시점과 완료 시점
     양쪽에서 현재 세대와 다시 대조한다. 문서가 전환(새 작성·다른 문서 열기·새 결과)된 뒤에는
     이전 문서의 대기·실행 중 작업이 사진·오류 안내·상태 문구를 새 문서에 남기지 않는다. */
  var _attachSeq = 0;
  function makeAttachJob(purpose, extra) {
    extra = extra || {};
    return {
      id: ++_attachSeq,
      epoch: state.docEpoch,
      purpose: purpose || 'photo',
      attachmentId: extra.attachmentId || makeUid('att'),
      at: Date.now()
    };
  }
  function attachJobStale(job) { return !job || job.epoch !== state.docEpoch; }
  function attachLog(job, phase, detail) {
    if (!state.attachLog) state.attachLog = [];
    state.attachLog.push({ jobId: job && job.id, epoch: job && job.epoch, purpose: job && job.purpose, attachmentId: job && job.attachmentId, phase: phase, detail: detail || '' });
    if (state.attachLog.length > 80) state.attachLog.shift();
  }
  function runAttach(fn, meta) {
    meta = meta || {};
    var job = makeAttachJob(meta.purpose || 'photo', meta);
    attachLog(job, 'enqueued', meta.detail || '');
    if (!state.attachQueue) state.attachQueue = Promise.resolve();
    function run() {
      if (attachJobStale(job)) { attachLog(job, 'skip-stale-start'); return Promise.resolve({ skipped: 'stale' }); }
      attachLog(job, 'started');
      var p;
      try { p = Promise.resolve(fn(job)); } catch (e) { p = Promise.reject(e); }
      return p.then(function (res) {
        if (attachJobStale(job)) { attachLog(job, 'abort-stale-complete'); return { skipped: 'stale' }; }
        attachLog(job, 'completed');
        return res;
      }, function (err) {
        attachLog(job, attachJobStale(job) ? 'abort-stale-error' : 'failed', String((err && err.message) || err).slice(0, 120));
        throw err;
      });
    }
    state.attachQueue = state.attachQueue.then(run, run).catch(function (e) { console.error(e); });
    return state.attachQueue;
  }

  /* ------------------------------------------------------------------ 상태 */
  var state = {
    photos: [],
    doc: null,
    ai: null,
    showEvidence: true,
    busy: false,
    /* Issue #34 — 비동기 경쟁·상태 보존 */
    reqGen: 0,               /* 분석 요청 세대 — 늦게 온 이전 응답을 현재 화면에 붙이지 않는다 */
    upReqGen: 0,             /* 업그레이드 요청 세대 */
    docEpoch: 0,             /* 문서 세대 — 새 문서 열기/새로 작성/새 결과마다 오른다 */
    analyzing: false,
    abortCtl: null,
    upAbortCtl: null,
    existingTab: 'history',
    dirty: false,            /* 저장하지 않은 변경이 있는지 (명시적 확인 없이 버리지 않는다) */
    attachFailures: [],      /* {uid, file, code, message, target, epoch} — 첨부 오류를 따로 모아 보여 준다 */
    attachNotes: [],         /* {uid, file, code, message, target, epoch} — 일부만 읽음 등 경고 안내 */
    attachLog: [],           /* 큐 enqueue/start/complete/stale 기록 (F34-01 증빙) */
    attachQueue: null,       /* 첨부 처리 직렬 큐 (iOS 연속 선택·영상 겹침 방지) */
    saveKey: null,           /* 저장 멱등 키 — 응답 유실 뒤 재시도로 중복 문서를 만들지 않는다 */
    saveAttempt: null,       /* Issue #34 FIX-01(UX34-02) — 같은 논리 저장의 {key, mode, baseId, docNo, rev, sourceDocId} 를 재시도 동안 유지 */
    saveConflict: null,      /* {docNo, rev, message} — 문서 번호·개정 충돌(첨부 오류와 구분) */
    saving: false,
    detailLevel: 'simple',   /* 지금 고른 모드(다음 분석에 적용) */
    appliedLevel: null,      /* 화면에 들어가 있는 결과의 모드 */
    edited: false,           /* 결과를 직접 수정했는지 — 모드 전환 시 덮어쓰기 확인용 */
    /* --- Phase 2 --- */
    view: 'new',             /* new | history | similar | upgrade */
    docs: [],                /* 저장된 JSA 목록(서버 + 로컬 병합) */
    docsLoaded: false,
    /* HSE-INITIAL-STATE-UX-01 — 목록 조회 완료·실패 조건(실패·미완료를 0건으로 표시하지 않는다) */
    docsLoading: false,
    docsError: false,
    /* Issue #34 P0 계정 격리 — 계정 주체가 바뀌면 이전 계정의 화면·비동기 결과를 모두 버린다 */
    accountUid: null,        /* null = 확인 전, '' = 게스트, user.id = 로그인 계정 */
    accountEpoch: 0,         /* 로그인·로그아웃·계정 전환마다 오른다 */
    /* Issue #34 FIX05 — 4모듈 공통 인증 상태 계약: 'unknown' | 'transition' | 'failed' | 'guest' | 'member' */
    authState: 'unknown',
    docsSync: '',            /* '' | 'remote' | 'cache' | 'offline' | 'guest' */
    current: null,           /* 지금 편집 중인 저장 문서(없으면 미저장) */
    reference: null,         /* 참고·복제 원본 정보 {sourceId, docNo, rev} */
    riskDbRef: null,         /* Issue #34 — 사전 구축 참고 DB(현장 검토 전 · 초안)에서 불러온 레코드 정보 {id, title, ksic, batch, revision} */
    mediaRefs: [],           /* 저장된 참고 사진 썸네일 */
    saveMode: null,          /* insert | overwrite | revision | copy */
    /* --- Phase 3: 기존 JSA 업그레이드 --- */
    upFiles: [],             /* {name, ext, text, chars, pages, sheets} */
    upDocImages: [],         /* 기존 문서 판독용 사진·스캔 PDF 페이지 이미지(최대 5장) */
    upDocScanned: false,     /* 스캔 이미지 PDF로 페이지를 그렸는지 */
    upPhotos: [],            /* 업그레이드용 현장 사진(최대 3장) */
    upgrade: null,           /* 마지막 진단 결과 {diagnosis, meta, model, ms, keyProvider, chars, files} */
    busyUpgrade: false,
    /* --- 다건 일괄 생성(2026-12-15) ---
       사진 여러 장을 「한 작업」으로 볼지 「작업별」로 나눌지 고르고, 작업 목록 파일은
       AI가 공정·작업별로 나눈 뒤 고른 항목을 1건씩 순차 생성한다. */
    batch: {
      mode: 'single',        /* single = 한 작업으로 통합, perPhoto = 사진마다 JSA 1건 */
      origin: '',            /* photo | file — 이 목록이 어디서 왔는지 */
      items: [],             /* {id, taskName, process, summary, status, checked, doc, meta, reviewed…} */
      active: -1,            /* 지금 편집기에 열려 있는 건 */
      running: false,
      stop: false,
      files: [],             /* 목록 파일에서 뽑은 원문 [{name, chars, text}] */
      /* R7 P1 — 목록/분할/생성/출력 세대 토큰(계정·문서 세대와 함께 늦은 응답·출력을 차단) */
      gen: 0, runId: 0, splitSeq: 0, splitting: false, splitAbort: null
    }
  };
  JSA.state = state;
  /* Issue #34 P0 계정 격리 — auth.js 가 로그아웃·계정 전환 때 호출한다.
     resetAccountView: 화면·메모리만 즉시 비운다(세션 재조회 없음).
     onAccountChange: 비운 뒤 새 세션을 읽어 그 계정의 목록만 다시 불러온다. */
  JSA.resetAccountView = function (reason, prevUid) { resetAccountState(reason || 'reset', prevUid || ''); };
  JSA.onAccountChange = function (reason, detail) { onAccountChange(reason || 'account-change', detail || null); };
  /* Issue #34 F34-02~04 — 파일 분류·시그니처·해시 검사 연결점(합성 시험용) */
  JSA.files = {
    FILE_POLICY: FILE_POLICY, sniffSignature: sniffSignature, classifyMedia: classifyMedia,
    fileContentKey: fileContentKey, bytesKeyOf: bytesKeyOf, fileToBitmap: fileToBitmap, fileExt: fileExt
  };
  /* 공개 readForm 은 다른 모듈(영상 분석 js/jsa-p45.js · 가림 js/jsa-redact.js)이 폼 값을 읽는 창구다.
     위험성평가 법정 기록(RA_META_KEYS)은 저장·화면·PDF·인쇄·Excel 출력용 내부 readForm() 에만 남기고,
     공개 창구에서는 빼서 영상 분석처럼 maskMetaForSend 를 거치지 않는 전송 경로로도 새지 않게 한다. */
  JSA.readForm = function () { return raFreeMetaForSend(readForm()); };
  JSA.toast = function (msg, kind) { toast(msg, kind); };
  /* SEC-06 — 사진 없이 가려진 작업정보·텍스트만으로 다시 분석(서버의 이미지 전송 차단에 대한 대체 흐름) */
  JSA.retryTextOnly = function () { return analyze({ textOnly: true }); };
  JSA.retryUpgradeTextOnly = function () { return runUpgrade({ skipImages: true }); };

  /* SEC-06 FOLLOW-UP — 이미지(사진·영상 프레임·문서 이미지) 전송 직전 확인 관문.
     2026-12-21 제품 결정(사진·영상 유지) 이후 이미지는 브라우저 가림 사본이 외부 AI로 실제 전송된다.
     사용자가 전송 직전 확인 창에서 가림을 확인하고 동의한 경우에만 이미지와 imageConsent 를 싣는다.
     취소하면 요청을 보내지 않는다(fail-closed). 텍스트만 있는 요청은 이 관문을 거치지 않는다. */
  /* SEC-06 FOLLOW-UP R3 — 가림 결과 한 장의 보수적 상태('ok' = 자동 가림 확인).
     'ok' 는 결과가 있고 · 오류·부분 OFF·unverified·textUnverified 가 없으며 · 얼굴/글자 두 스캔이
     모두 done 이고 · 가림 엔진이 실제로 돈 것이 확인될 때만. 결과 없음(out=null)·엔진 없음·
     스캔 누락(disabled/failed/unknown)·판단 불가는 모두 'unverified'. */
  function maskResultState(m) {
    if (!m || typeof m !== 'object') return 'unverified';
    if (m.error) return 'unverified';
    if (m.unverified !== false || m.textUnverified !== false) return 'unverified';
    if (m.faceScan !== 'done' || m.textScan !== 'done') return 'unverified';
    var eng = String(m.engine == null ? '' : m.engine);
    if (!eng || eng === 'none' || eng === 'off' || eng === 'loading' || eng === 'idle') return 'unverified';
    return 'ok';
  }
  function currentMaskPolicySig() {
    var r = redact();
    try { return (r && typeof r.maskPolicySig === 'function') ? String(r.maskPolicySig() || '') : ''; } catch (e) { return ''; }
  }
  /* 전송 목록의 이미지 한 장 상태 — 명시 maskState 가 있을 때만 믿고, 없으면 mask 결과를 같은 기준으로 판정.
     R3 — 가림 뒤 자동 가림 설정이 바뀌면 그 결과의 정책 서명이 달라지므로 옛 'ok'를 상속하지 않는다.
     R4 — 'ok'(자동 가림 확인)는 양쪽 스캔 완료 결과 + 현재 설정과 일치하는 정책 서명이 있을 때만 인정한다.
     서명이 없는 구버전(legacy) 'ok'·서명 불일치·현재 서명 확인 불가는 'unverified'.
     'manual'(수동 가림 저장)은 자동 가림 확인이 아니며, 서명이 없거나 현재 설정과 다르면 'unverified'. */
  function sendImageStateOf(p) {
    if (!p || typeof p !== 'object') return 'unverified';
    var ps = p.maskState;
    var st = (ps === 'ok' || ps === 'unverified' || ps === 'manual') ? ps : (p.mask ? maskResultState(p.mask) : 'unverified');
    if (st === 'ok' || st === 'manual') {
      if (st === 'ok' && p.mask && maskResultState(p.mask) !== 'ok') return 'unverified';
      var cur = currentMaskPolicySig();
      var sig = (p.maskSig != null && p.maskSig !== '') ? String(p.maskSig) : (p.mask && p.mask.policy != null ? String(p.mask.policy) : '');
      if (!cur || !sig || sig !== cur) return 'unverified';
    }
    return st;
  }
  function imageSendStats(list) {
    var arr = list || [];
    var unverified = 0;
    arr.forEach(function (p) { if (sendImageStateOf(p) !== 'ok') unverified++; });
    return { count: arr.length, unverified: unverified };
  }
  function confirmImageSend(label, list) {
    var arr = list || [];
    if (!arr.length) return true;
    var st = imageSendStats(arr);
    var lines = [
      '[' + (label || 'JSA') + '] 이미지 ' + st.count + '장을 외부 AI로 전송합니다.',
      '· 보내는 것: 브라우저에서 가린 사진·영상 프레임·문서 이미지 사본과 가려진 작업정보 텍스트',
      '· 보내지 않는 것: 원본 영상 파일과 소리 (영상은 브라우저에서 뽑은 프레임 이미지만 전송)',
      '· 전송처: Google Gemini (한도·장애 시 Groq·OpenRouter로 전송될 수 있음, 내 AI 키 연결 시 선택한 공급자)',
      '· 가림 상태: 자동 가림 확인 ' + (st.count - st.unverified) + '장 / 미확인 ' + st.unverified + '장'
    ];
    if (st.unverified > 0) lines.push('⚠️ 자동 가림을 확인하지 못한 이미지가 ' + st.unverified + '장 있습니다. 「가리기」로 직접 확인하지 않았다면 취소를 눌러 주세요.');
    lines.push('자동 가림은 모든 개인정보를 확인한다고 보장하지 않습니다. 화면에서 가림을 확인했고 위 전송에 동의합니까?');
    try { return !!window.confirm(lines.join('\n')); } catch (e) { return false; }
  }
  function imageConsentOf(list) {
    var arr = list || [];
    if (!arr.length) return undefined;
    return { v: 1, acknowledged: true, maskReviewed: true, images: arr.length };
  }
  /* SEC-06 FOLLOW-UP R2 — 동의 시점의 이미지 묶음·내용 해시·가림 상태 스냅샷.
     confirm 직후 await 사이에 같은 장수로 내용이 바뀌거나 가림 상태가 달라지면 승인 범위를 벗어난다. */
  function imgDigestOf(p) {
    var b = p ? ((p.b64 !== undefined && p.b64 !== null) ? p.b64 : p.data) : '';
    var s = String(b == null ? '' : b);
    return s.length + ':' + fnv1a(s);
  }
  function imageSendSnapshot(list) {
    var arr = list || [];
    var sig = arr.map(function (p) {
      return sendImageStateOf(p) + '/' + (((p && p.regions) || []).length) + '/' + imgDigestOf(p);
    }).join('|');
    return Object.freeze({ count: arr.length, sig: sig });
  }
  function imageSendSnapshotSame(snap, list) {
    if (!snap) return false;
    var now = imageSendSnapshot(list);
    return now.count === snap.count && now.sig === snap.sig;
  }
  /* 경로 스냅샷 비교(동의 시점 selectedRouteInfo ↔ 요청 직전 routeSnapshot) — 키 원문 없음 */
  function routeSnapshotSame(a, b) {
    if (!a || !b) return false;
    var af = (a.fallbackOptIn !== undefined) ? a.fallbackOptIn : a.fallbackToServer;
    var bf = (b.fallbackOptIn !== undefined) ? b.fallbackOptIn : b.fallbackToServer;
    return String(a.route || '') === String(b.route || '') &&
      String(a.provider || '') === String(b.provider || '') &&
      !!a.usingKey === !!b.usingKey && !!af === !!bf;
  }
  JSA.confirmImageSend = confirmImageSend;
  JSA.imageConsentOf = imageConsentOf;
  JSA.maskResultState = maskResultState;
  JSA.sendImageStateOf = sendImageStateOf;
  JSA.imageSendSnapshot = imageSendSnapshot;

  /* ------------------------------------- 전송 전 민감정보 가림 (js/jsa-redact.js)
     AI 로 보내는 사본에만 적용한다 — 화면·PDF·저장 문서의 값은 원본 그대로다. */
  function redact() { return window.JSARedact || null; }
  function redactOn() { var r = redact(); return !!(r && r.isOn && r.isOn()); }
  /* 2026-12-21 제품 결정(사진·영상 유지): 브라우저 가림은 기존처럼 동작한다.
     가림 엔진이 없거나 가림 설정이 꺼져 있어도 분석·업로드를 막지 않는다.
     서버 텍스트 가드(SEC-06)가 실제로 전송되는 텍스트에서 민감정보를 2차 검출한다. */
  /* AI 전송용 메타 projection — 위험성평가 법정 기록(RA_META_KEYS) 10키는 저장·화면·PDF·인쇄·Excel 출력에만
     보존하고, 전송 사본에서는 가림 ON/OFF 와 무관하게 항상 완전히 제거한다(최소수집 + _guard meta 값 2,000자
     상한 초과 HTTP 400 invalid_schema 차단 방지). 원본 meta 객체는 바꾸지 않는다. */
  function raFreeMetaForSend(meta) {
    var out = {};
    Object.keys(meta || {}).forEach(function (k) {
      if (RA_META_KEYS.indexOf(k) < 0) out[k] = meta[k];
    });
    return out;
  }
  function maskMetaForSend(meta) {
    var base = raFreeMetaForSend(meta);
    var r = redact();
    if (!r || !r.isOn()) return { meta: base, total: 0, hits: {} };
    try { return r.maskMeta(base); } catch (e) { console.error(e); return { meta: base, total: 0, hits: {} }; }
  }
  function maskTextForSend(text) {
    var r = redact();
    if (!r || !r.isOn()) return { text: text, total: 0, hits: {} };
    try { return r.maskText(text); } catch (e) { console.error(e); return { text: text, total: 0, hits: {} }; }
  }
  function maskNameForSend(name) {
    var m = maskTextForSend(name);
    return m.total ? m.text : name;
  }
  /* 자유 문장(붙여넣은 원문) — 사업장·부서·작업책임자 값까지 표식으로 바꾼다 */
  function maskFreeTextForSend(text, form) {
    var r = redact();
    if (!r || !r.maskFreeText) return { text: text, total: 0, hits: {}, map: {}, error: 'no_engine' };
    try { return r.maskFreeText(text, form); } catch (e) {
      console.error(e);
      return { text: text, total: 0, hits: {}, map: {}, error: 'mask_failed' };
    }
  }
  /* Issue #34 HSE-JSA-FINAL-OCR-FIX-01 — OCR 취소·재시도 전파.
     문서·계정 전환(attachQueue stale)과 사용자의 새 첨부(다시 시도)를 textmask 세대와 맞춘다.
     취소는 진행 중인 OCR 초기화·스캔·대기 작업을 즉시 끝내고(사진은 원본·preview·UID 보존),
     재시도는 직전 초기화 실패의 냉각 메모를 지워 새 시도를 허용한다. */
  function textOcrCancel(reason) {
    try { var r = redact(); if (r && r.cancelText) r.cancelText(reason || 'doc_switch'); } catch (e) { /* ignore */ }
  }
  function textOcrRetry() {
    try { var r = redact(); if (r && r.retryText) r.retryText(); } catch (e) { /* ignore */ }
  }
  window.addEventListener('pagehide', function () {
    textOcrCancel('pagehide');
    /* D01 — 같은 문서가 BFCache 로 되돌아올(pageshow) 때 진행 중이던 첨부·가림·분석의
       늦은 결과가 현재 화면을 갱신하거나 전송으로 이어지지 않도록 문서 세대를 올린다. */
    try { state.docEpoch++; } catch (e) { /* ignore */ }
  });
  /* SEC-06 — 텍스트만으로(사진 제외) 분석한 초안임을 결과·일괄 카드·출력에 남긴다. */
  var TEXT_BASIS_NOTE = '사진·이미지는 전송하지 않음 — 입력정보(텍스트)만으로 AI 분석한 초안입니다.';
  function textBasisNoteHtml() {
    return '<div class="jsa-basis-note" style="margin-top:6px;font-size:10.5px;color:#6b7280">※ ' + esc(TEXT_BASIS_NOTE) + '</div>';
  }
  /* SEC-06 FIX-02 — 분석 근거(basis) 정본.
       'photo' = 실제로 사진·이미지를 1장 이상 전송해 받은 AI 초안
       'text'  = 실제 전송 이미지 0장(사진 없음 또는 명시적 사진 제외)으로 받은 AI 초안
       ''      = AI 분석이 아닌 직접 입력·초안 없음·출처 미상(레거시) — 사진 분석으로 간주하지 않는다 */
  function normBasis(b) { return b === 'photo' ? 'photo' : (b === 'text' ? 'text' : ''); }
  function basisForPhotos(photosSent) { return (typeof photosSent === 'number' && photosSent > 0) ? 'photo' : 'text'; }
  /* 행 근거(evidence)는 사진 파일명 또는 "입력정보 기반" — 무이미지(text) 초안이면 항상 "입력정보 기반"으로 고정 */
  function applyBasisToDoc(doc, basis) {
    if (!doc) return doc;
    var b = normBasis(basis);
    doc.basis = b;
    if (b === 'text') {
      (doc.phases || []).forEach(function (ph) {
        (ph.rows || []).forEach(function (r) { if (r) r.evidence = '입력정보 기반'; });
      });
    }
    return doc;
  }
  /* 관측 항목 분류 키워드 — 서버(api/jsa-analyze.js)와 같은 기준.
     파일명이 있어도 추정·입력정보·가림막 뒤·보이지 않음 등은 관측이 아니라 추론이다. */
  var OBS_INFER_RE = /추정|추론|입력\s*정보|작업\s*정보|사용자\s*입력|입력\s*값|가림막|가려(?:져|진|서|짐|지)|보이지\s*않|보일\s*수|확인되지\s*않|확인\s*불가|단정할\s*수\s*없|가능성|아마|짐작|예상/;
  function fallbackObservedStatus(list, basis) {
    return (list || []).map(function (s) {
      var t = String(s == null ? '' : s);
      if (OBS_INFER_RE.test(t)) return 'inferred';
      return basis === 'text' ? 'inferred' : 'observed';
    });
  }
  function obsStatusLabel(st, provided) {
    if (provided) return provided;
    if (st === 'observed') return '관측';
    if (st === 'inferred') return '추론';
    if (st === 'unverifiable') return '확인 불가';
    return '구분 없음';
  }
  /* 무이미지(text) 초안의 observed 항목에서 사진을 봤다는 식의 표현을 제거한다 — AI 추론임을 드러낸다 */
  function sanitizeObservedForText(list) {
    return (list || []).map(function (s) {
      var t = String(s == null ? '' : s);
      t = t.replace(/사진(?:에서|상에서|상|을\s*통해|으로|에\s*보이는|을\s*보고)\s*/g, '입력정보에서 추정한 ');
      if (t.indexOf('사진') >= 0) t = t.replace(/사진/g, '입력정보');
      return t;
    });
  }
  /* 서버 422 개인정보 차단 메시지 — 유형 코드만 보여 주고 원문은 표시하지 않는다 */
  function privacyCodeLabels(data) {
    var map = { rrn: '주민·외국인등록번호', biz_no: '사업자등록번호', corp_no: '법인등록번호', card_no: '카드번호', account_no: '계좌번호', phone: '전화번호', email: '이메일', name: '이름·직함', workplace: '사업장·회사명', dept: '부서', signature: '서명', org: '법인 표기', emp_no: '사번', address: '주소', image: '이미지' };
    var cats = (data && data.categories) || [];
    return cats.map(function (c) { return map[c] || c; }).join(', ');
  }
  /* 요청에 함께 실어 보내는 가림 요약(서버는 이 값을 읽지 않는다 — 호환용 기록) */
  function redactionNote(texts, images) {
    var t = 0, hits = {};
    (texts || []).forEach(function (m) { t += (m && m.total) || 0; for (var k in ((m && m.hits) || {})) hits[k] = (hits[k] || 0) + m.hits[k]; });
    return { applied: redactOn(), text: t, byCategory: hits, images: images || 0, audio: 'excluded', local: true };
  }
  /* 문서 이미지 가림 요약을 응답 기록에 붙인다 — 서버는 읽지 않는다(전송 추적용) */
  function docImageNote(base, docMask) {
    var out = base || {};
    var d = docMask || {};
    if (d.masked) out.applied = true;
    out.docImages = d.total || 0;
    out.docImagesMasked = d.masked || 0;
    out.docImageRegions = d.regions || 0;
    out.docImageFaces = d.faces || 0;
    out.docImageText = d.text || 0;
    out.docImageEngine = d.engine || '';
    if (d.off) out.docImageOff = true;
    if (d.error) out.docImageError = d.error;
    return out;
  }
  function refreshRedact() { var r = redact(); if (r && r.refresh) { try { r.refresh(); } catch (e) { /* ignore */ } } }
  /* AI 응답의 표식([사업장]·[담당부서]·[작업책임자])을 사용자가 입력한 값으로 되돌린다.
     화면·PDF·Excel·저장 문서는 언제나 원래 이름으로 보여야 한다. */
  function restoreResult(value, map) {
    var r = redact();
    if (!r || !r.restoreDeep || !map) return value;
    try { return r.restoreDeep(value, map); } catch (e) { console.error(e); return value; }
  }
  /* 영상 프레임 시각을 서버에 보내는 초(숫자)로 바꾼다.
     화면·저장용 이름·표시 문자열(p.ts, 예: '00분03.250초')은 그대로 두고, 요청의 frameTimestamps 만
     서버 계약인 숫자 초(0 이상 86400 이하)로 보낸다. 영상에서 뽑은 실제 시각 p.t(초)가 있으면 그것을 우선한다. */
  function stampSeconds(p) {
    if (!p) return null;
    if (typeof p.t === 'number' && isFinite(p.t) && p.t >= 0 && p.t <= 86400) return Math.round(p.t * 1000) / 1000;
    var s = String(p.ts == null ? '' : p.ts);
    var m = /^(\d{2,5})분(\d{2}(?:\.\d{1,3})?)초$/.exec(s);
    if (m) {
      var mn = Number(m[1]), sc = Number(m[2]);
      if (sc >= 60) return null;
      var t1 = mn * 60 + sc;
      return t1 <= 86400 ? t1 : null;
    }
    m = /^(\d{2}):(\d{2}(?:\.\d{1,3})?)$/.exec(s);
    if (m) {
      var mm = Number(m[1]), ss = Number(m[2]);
      if (mm > 59 || ss >= 60) return null;
      return mm * 60 + ss;
    }
    m = /^(\d{1,2}):(\d{2}):(\d{2}(?:\.\d{1,3})?)$/.exec(s);
    if (m) {
      var h = Number(m[1]), mi = Number(m[2]), se = Number(m[3]);
      if (mi > 59 || se >= 60) return null;
      var t2 = h * 3600 + mi * 60 + se;
      return t2 <= 86400 ? t2 : null;
    }
    return null;
  }
  /* 사진 목록이 모두 한 편의 영상에서 나왔으면 서버에 그 사실을 알린다(시간 순서 해석) */
  function videoPayload(list) {
    var arr = list || [];
    if (!arr.length) return {};
    var fromVideo = arr.filter(function (p) { return p && p.fromVideo; });
    if (!fromVideo.length) return {};
    if (fromVideo.length !== arr.length) return {};
    var groups = new Set(fromVideo.map(function(p){return p.videoGroup || p.videoName || ''; }));
    if (groups.size !== 1 || groups.has('')) return {}; // separate videos are not one timeline
    var out = { sourceType: 'video' };
    /* 시각이 하나라도 없으면 frameTimestamps 를 빼고 보낸다 — 영상 분석 자체는 계속 진행 */
    var stamps = arr.map(stampSeconds);
    var allOk = stamps.every(function (x) { return typeof x === 'number' && isFinite(x) && x >= 0 && x <= 86400; });
    if (allOk) out.frameTimestamps = stamps;
    return out;
  }

  /* ---------------------------------------------- 위험요소·안전대책 (복수 지원)
     한 행(작업 내용)은 위험 요소·안전 대책을 여러 쌍 담을 수 있다.
       row.hazards = [{ hazard, measure }, …]
     예전 저장 문서·AI 응답(단일 hazard/measure)은 그 한 쌍으로 읽는다 —
     row.hazard / row.measure 는 언제나 첫 쌍을 그대로 비추어 두므로
     검색·통계·Excel 등 예전 필드를 읽는 코드도 그대로 동작한다. */
  /* 평가 기법(빈도×강도·4M·체크리스트)을 고른 문서의 칸 — 위험요소 쌍에 함께 담긴다 */
  var EVAL_KEYS = ['freq', 'sev', 'score', 'grade', 'residual', 'check', 'm4'];
  /* Q34-02 — 계산 결과와 분리한 수동 전문 판단·재검토 표시 메타 필드(저장·복사·개정에도 보존) */
  var EVAL_META_KEYS = ['scoreSource', 'calcScore', 'calcGrade', 'manualScore', 'manualGrade', 'manualBasis', 'manualAt', 'reviewRequired', 'reviewLabel', 'aiScore', 'aiGrade', 'evalPending', 'defaulted', 'defaultFields', 'defaultReason', 'evalIssue', 'scaleMemo', 'scaleMemoValidated', 'sourceId', 'sourceOmitted'];
  /* [2026-12-29 릴리 R6 P0] 치명 위험 키워드(서버 api/_eval-pair.js FATAL_RE 와 같은 목록) — 누락 복원·게이트 판정용 */
  var COV_FATAL_RE = /(?:사망|치명|사고사|중대재해|절단|질식|감전|추락|떨어짐|익사|폭발|화재|중독|붕괴|매몰|끼임|협착|말림|말려)/;
  function keepEval(target, src) {
    if (!src) return target;
    EVAL_KEYS.concat(EVAL_META_KEYS).forEach(function (k) {
      var v = src[k] == null ? '' : String(src[k]);
      if (trim(v)) target[k] = v;
    });
    return target;
  }
  function rowHazards(r, withSourceIndex) {
    var out = [];
    if (r && Array.isArray(r.hazards)) {
      r.hazards.forEach(function (h, hi) {
        if (!h) return;
        var hz = h.hazard == null ? '' : String(h.hazard);
        var ms = h.measure == null ? '' : String(h.measure);
        if (!trim(hz) && !trim(ms) && !EVAL_KEYS.concat(EVAL_META_KEYS).some(function (k) { return trim(h[k]); })) return;
        var pair = keepEval({ hazard: hz, measure: ms }, h);
        if (withSourceIndex) pair.sourceHi = hi;
        out.push(pair);
      });
    }
    if (!out.length) {
      var fallback = { hazard: (r && r.hazard) || '', measure: (r && r.measure) || '' };
      if (withSourceIndex) fallback.sourceHi = 0;
      out.push(fallback);
    }
    return out;
  }
  /* 편집 가능한 모양으로 만든다(빈 쌍도 보존) + 첫 쌍(값이 있는 첫 쌍)을 예전 필드에 비춘다 */
  function ensureRow(r) {
    if (!r) return r;
    if (!Array.isArray(r.hazards)) r.hazards = rowHazards(r);
    if (!r.hazards.length) r.hazards = [{ hazard: '', measure: '' }];
    var first = r.hazards[0];
    for (var i = 0; i < r.hazards.length; i++) {
      if (trim(r.hazards[i].hazard) || trim(r.hazards[i].measure)) { first = r.hazards[i]; break; }
    }
    r.hazard = first.hazard || '';
    r.measure = first.measure || '';
    return r;
  }
  function rowHasText(r) {
    if (!r) return false;
    if (trim(r.task)) return true;
    return rowHazards(r).some(function (h) { return trim(h.hazard) || trim(h.measure); });
  }
  function blankRows(n) {
    var out = [];
    for (var i = 0; i < (n || 1); i++) out.push({ task: '', hazard: '', measure: '', evidence: '', hazards: [{ hazard: '', measure: '' }] });
    return out;
  }
  function blankRow() { return blankRows(1)[0]; }
  function blankDoc() {
    return {
      meta: readForm(),
      flow: ['', '', ''],
      phases: PHASES.map(function (p) { return { phase: p, rows: blankRows(1) }; })
    };
  }

  /* ------------------------------------------------------------- 폼 <-> 메타 */
  var META_INPUTS = {
    date: 'fDate', docNo: 'fDocNo', rev: 'fRev', site: 'fSite', process: 'fProcess',
    taskName: 'fTaskName', taskSummary: 'fSummary', dept: 'fDept', owner: 'fOwner',
    crew: 'fCrew', permit: 'fPermit', equipment: 'fEquipment', ppe: 'fPpe',
    tools: 'fTools', notes: 'fNotes',
    /* 위험성평가 법정 기록(실시·참여·공유·3년 보존) — 시행규칙 제37조의2~제37조의4 */
    raType: 'fRaType', raDate: 'fRaDate', raOwner: 'fRaOwner', raParticipants: 'fRaParticipants',
    raRep: 'fRaRep', raJoinMethod: 'fRaJoinMethod', raSharePlan: 'fRaSharePlan',
    raShareResult: 'fRaShareResult', raShareTarget: 'fRaShareTarget', raImproveDone: 'fRaImproveDone'
  };
  /* 법정 기록 메타 키 — 저장은 기존 jsa_documents 스키마를 바꾸지 않고 workflow(jsonb).compliance 에만 기록한다 */
  var RA_META_KEYS = ['raType', 'raDate', 'raOwner', 'raParticipants', 'raRep', 'raJoinMethod',
    'raSharePlan', 'raShareResult', 'raShareTarget', 'raImproveDone'];
  /* 실제 달력 날짜 검증 — YYYY-MM-DD(4자리 연·2자리 월·2자리 일) + 월 1~12 + 그 달의 실제 일수(윤년 규칙 포함).
     HTML date 입력은 일반 입력을 막지만 workflow(jsonb)에서 복원·import 된 문자열은 그대로 들어올 수 있으므로
     계산 전에 반드시 이 검증을 거친다. jsa-eval.js 의 대체 함수도 같은 규칙을 쓴다. */
  function raDaysInMonth(y, mo) {
    if (mo === 2) return ((y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0)) ? 29 : 28;
    return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1] || 0;
  }
  function raYmdParts(s) {
    var mm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trim(s || ''));
    if (!mm) return null;
    var y = Number(mm[1]), mo = Number(mm[2]), d = Number(mm[3]);
    if (y < 1 || mo < 1 || mo > 12 || d < 1) return null;
    if (d > raDaysInMonth(y, mo)) return null;
    return { y: y, mo: mo, d: d };
  }
  function raDateValid(s) { return !!raYmdParts(s); }
  /* 보존 기한(개선대책 수립 완료일 + 3년) — 기산은 완료일 다음 날부터(고시 제21조).
     실제 달력에 없는 날짜(2027-02-30 등)는 빈 문자열을 돌려주어 허위 기한을 만들지 않는다. */
  function raRetentionDue(m) {
    var p = raYmdParts(m && m.raImproveDone);
    if (!p) return '';
    var y = p.y + 3, mo = p.mo, d = p.d;
    if (y > 9999) return '';
    var last = raDaysInMonth(y, mo);
    if (d > last) d = last;
    var ys = String(y);
    while (ys.length < 4) ys = '0' + ys;
    return ys + '-' + (mo < 10 ? '0' : '') + mo + '-' + (d < 10 ? '0' : '') + d;
  }
  /* 메타 → 출력용 법정 기록 줄 (값이 하나도 없으면 빈 배열 — 기존 문서 출력은 바뀌지 않는다) */
  function raLines(m) {
    m = m || {};
    var out = [];
    var a = [];
    if (trim(m.raType)) a.push('구분 ' + trim(m.raType));
    if (trim(m.raDate)) a.push('실시일 ' + trim(m.raDate));
    if (trim(m.raOwner)) a.push('담당자 ' + trim(m.raOwner));
    if (a.length) out.push('실시: ' + a.join(' · '));
    var b = [];
    if (trim(m.raParticipants)) b.push('근로자 ' + trim(m.raParticipants).replace(/\s*\n\s*/g, ', '));
    if (trim(m.raRep)) b.push('근로자대표 ' + trim(m.raRep));
    if (trim(m.raJoinMethod)) b.push('방법 ' + trim(m.raJoinMethod));
    if (b.length) out.push('참여: ' + b.join(' · '));
    var c = [];
    if (trim(m.raSharePlan)) c.push('실시 전 ' + trim(m.raSharePlan));
    if (trim(m.raShareResult)) c.push('실시 후 ' + trim(m.raShareResult));
    if (trim(m.raShareTarget)) c.push('대상 ' + trim(m.raShareTarget));
    if (c.length) out.push('공유: ' + c.join(' · '));
    var doneRaw = trim(m.raImproveDone || '');
    var due = raRetentionDue(m);
    if (out.length || due || doneRaw) {
      if (due) out.push('보존: 3년 (개선대책 수립 완료 ' + doneRaw + ', 만료 ' + due + ')');
      else if (doneRaw) out.push('보존: 3년 (개선대책 수립 완료 ' + doneRaw + ' — 확인/수정 필요 (유효하지 않은 날짜): 달력에 없는 날짜라 3년 기한을 계산하지 않습니다)');
      else out.push('보존: 3년 (개선대책 수립 완료일 다음 날부터 기산)');
    }
    return out;
  }
  function raComplianceFromMeta(m) {
    var o = {}, any = false;
    RA_META_KEYS.forEach(function (k) { var v = trim((m && m[k]) || ''); if (v) { o[k] = v; any = true; } });
    return any ? o : null;
  }
  function raMetaFromObj(o) {
    var out = {};
    RA_META_KEYS.forEach(function (k) { out[k] = (o && typeof o[k] === 'string') ? o[k] : ''; });
    return out;
  }
  function raMetaFromWorkflow(wf) {
    var w = workflowObj(wf);
    return raMetaFromObj(w && w.compliance);
  }
  function raMetaForDoc(m, wf) {
    var w = raMetaFromWorkflow(wf), out = {};
    RA_META_KEYS.forEach(function (k) {
      var v = trim((m && typeof m[k] === 'string') ? m[k] : '');
      out[k] = v || w[k] || '';
    });
    return out;
  }
  function updateRaRetentionUI() {
    var el = $('raRetentionDue');
    if (!el) return;
    var done = $('fRaImproveDone') ? trim($('fRaImproveDone').value) : '';
    var due = raRetentionDue({ raImproveDone: done });
    if (due) {
      el.textContent = '보존 만료 예정일: ' + due + ' (개선대책 수립 완료 다음 날부터 3년)';
      el.className = 'mt-0.5 text-[11.5px] font-bold text-emerald-800';
    } else if (done) {
      el.textContent = '확인/수정 필요 (유효하지 않은 날짜): 개선대책 수립 완료일 ' + done + ' — 달력에 없는 날짜입니다. 올바른 날짜를 입력하세요.';
      el.className = 'mt-0.5 text-[11.5px] font-bold text-amber-800';
    } else {
      el.textContent = '개선대책 수립 완료일을 입력하면 3년 보존 만료일을 계산합니다.';
      el.className = 'mt-0.5 text-[11px] text-slate-500';
    }
  }
  function readForm() {
    var m = {};
    Object.keys(META_INPUTS).forEach(function (k) {
      var el = $(META_INPUTS[k]);
      m[k] = el ? trim(el.value) : '';
    });
    return m;
  }
  /* 저장된 문서 중 같은 연도의 가장 큰 번호 +1 (예: HSE-JSA-2026-003) */
  function nextDocNo(docs) {
    var y = new Date().getFullYear();
    var re = new RegExp('^' + CFG.docPrefix + '-' + y + '-(\\d{1,4})$');
    var max = 0;
    (docs || []).forEach(function (d) {
      var no = trim(((d && d.meta) || {}).docNo || '');
      var mm = re.exec(no);
      if (mm) max = Math.max(max, Number(mm[1]));
    });
    var n = String(max + 1);
    while (n.length < 3) n = '0' + n;
    return CFG.docPrefix + '-' + y + '-' + n;
  }
  function autoDocNo() { return nextDocNo(state.docs); }

  /* ---------------------------------------------- 문서번호 새로 발급(2026-12-16)
     제보(IMG_9864): 첫 JSA를 저장한 뒤 새 사진으로 또 만들면 번호가 그대로 남아
     「저장 실패: 같은 Doc No.·Rev 문서가 이미 있습니다」가 떴다.
     → ① 새로 생성할 때마다 미사용 다음 순번을 자동으로 채번하고
        ② 저장 패널의 「새 번호」 버튼으로 언제든 다시 따올 수 있게 한다. */
  function existsDocNo(no, rev) {
    var n = trim(no);
    if (!n) return false;
    var r = String(Number(rev) || 0);
    return (state.docs || []).some(function (d) {
      var m = (d && d.meta) || {};
      return trim(m.docNo) === n && String(Number(m.rev) || 0) === r;
    });
  }
  async function issueDocNo(silent) {
    try { await ensureDocsLoaded(); } catch (e) { /* 목록을 못 읽어도 아래에서 로컬 기준으로 채번한다 */ }
    var no = nextDocNo(state.docs || []);
    if ($('fDocNo')) { $('fDocNo').value = no; $('fDocNo').placeholder = no; }
    if ($('svDocNo')) $('svDocNo').value = no;
    if (!silent) toast('새 번호 ' + no + ' 를 발급했습니다. 이 번호로 저장됩니다.', 'ok');
    return no;
  }
  /* 새 AI 생성 직전 — 이전 문서의 번호를 끌고 가지 않도록 항상 새 번호를 채운다 */
  async function prepareNewDocNo() {
    return issueDocNo(true);
  }

  /* =========================================================== 1) 사진 처리 */
  function isHeic(file) {
    return /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name || '');
  }

  /* CDN 스크립트는 버전을 고정하고 SRI(sha384)를 함께 건다 —
     받은 파일이 조금이라도 다르면 브라우저가 실행하지 않는다(공급망 변조 차단). */
  var CDN_HEIC = {
    url: 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js',
    /* curl 로 받은 파일과 npm 원본 tarball 의 해시가 같은 것을 확인함 */
    integrity: 'sha384-OTofQ0MEeiSgh62havBcemCIK0gqj809wX6UA0uPISNMRnR6NZyCdGzX3SbLrgwL'
  };

  function loadHeicLib() {
    return new Promise(function (resolve, reject) {
      if (window.heic2any) return resolve(window.heic2any);
      var s = document.createElement('script');
      s.src = CDN_HEIC.url;
      s.integrity = CDN_HEIC.integrity;
      s.crossOrigin = 'anonymous';
      var done = false;
      var timer = setTimeout(function () { finish(new Error('HEIC 변환 모듈 응답 시간이 초과되었습니다. 원본을 JPEG로 변환해 다시 시도하세요.')); }, 15000);
      function finish(err) {
        if (done) return;
        done = true; clearTimeout(timer);
        if (err) { try { s.remove(); } catch (e) {} reject(err); }
        else if (typeof window.heic2any === 'function') resolve(window.heic2any);
        else reject(new Error('HEIC 변환 모듈 초기화 실패'));
      }
      s.onload = function () { finish(null); };
      s.onerror = function () { finish(new Error('HEIC 변환 모듈을 불러오지 못했습니다.')); };
      document.head.appendChild(s);
    });
  }

  /* 파일/Blob → 디코드 가능한 이미지. createImageBitmap 이 없는 환경(구형 Safari·테스트 모의)에서도
     Image + objectURL 경로로 정상 도달한다(F34-02). 실패 사유는 호출부가 안내 문구로 보여 준다. */
  function imageFromBlob(blob, name) {
    return new Promise(function (resolve, reject) {
      var url;
      try { url = URL.createObjectURL(blob); } catch (e) { reject(new Error('이미지를 열 수 없습니다: ' + (name || '사진'))); return; }
      var img = new Image();
      var done = false;
      function fin(err) {
        if (done) return; done = true;
        try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
        if (err) reject(err); else resolve(img);
      }
      img.onload = function () { fin(null); };
      img.onerror = function () { fin(new Error('이미지를 열 수 없습니다(손상되었거나 지원하지 않는 형식): ' + (name || '사진'))); };
      img.src = url;
    });
  }
  function heicToJpegBlob(file) {
    return loadHeicLib().then(function (h) {
      return h({ blob: file, toType: 'image/jpeg', quality: 0.9 });
    }).then(function (out) { return Array.isArray(out) ? out[0] : out; });
  }
  function fileToBitmap(file) {
    function nativeDecode(blob) {
      if (typeof createImageBitmap === 'function') {
        return Promise.resolve().then(function () { return createImageBitmap(blob); })
          .catch(function () { return imageFromBlob(blob, file.name); });
      }
      return imageFromBlob(blob, file.name);
    }
    /* iOS native Image 디코드가 되면 CDN 변환을 요청하지 않는다.
       CIB의 동기 throw·거부, 변환 후 CIB 실패도 Image로 폴백한다. */
    return nativeDecode(file).catch(function (err) {
      if (!isHeic(file)) throw err;
      return heicToJpegBlob(file).then(nativeDecode);
    });
  }

  function resizeAndEncode(bmp, maxSide, quality) {
    var w = bmp.width || bmp.naturalWidth;
    var h = bmp.height || bmp.naturalHeight;
    var side = maxSide || CFG.maxSidePx;
    var q = quality || CFG.jpegQuality;
    var scale = Math.min(1, side / Math.max(w, h));
    var cw = Math.max(1, Math.round(w * scale));
    var ch = Math.max(1, Math.round(h * scale));
    var canvas = document.createElement('canvas');
    canvas.width = cw; canvas.height = ch;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(bmp, 0, 0, cw, ch);
    var dataUrl;
    try { dataUrl = canvas.toDataURL('image/jpeg', q); }
    finally { try { canvas.width = 0; canvas.height = 0; } catch (e) { /* canvas release */ } }
    return { dataUrl: dataUrl, w: cw, h: ch, b64: dataUrl.split(',')[1] || '' };
  }

  /* 분석용 사진 압축: 해상도 우선 유지, 끝까지 품질 하한을 지킨다.
     목표 용량에 못 맞추면 더 낮은 해상도를 강제하지 않고 기존 사진을 보존한다. */
  function compressAnalysisImage(bmp) {
    var attempts = [[1280,0.78],[1280,0.68],[1280,0.58],[1120,0.65],[960,0.62]];
    var out = null;
    for (var i = 0; i < attempts.length; i++) {
      var candidate = resizeAndEncode(bmp, attempts[i][0], attempts[i][1]);
      if (!candidate.b64) throw new Error('사진 압축에 실패했습니다.');
      if (!out || candidate.b64.length < out.b64.length) out = candidate;
      if (candidate.b64.length <= CFG.targetPhotoB64) { out = candidate; break; }
    }
    return out;
  }
  function mediaBudget(list) {
    var arr = list || [];
    var count = arr.length, b64 = arr.reduce(function (n,p) { return n + String((p && p.b64) || '').length; },0);
    return {count:count,b64:b64,bytes:Math.ceil(b64*0.75),ok:count<=CFG.maxPhotos && b64<=CFG.maxMediaB64};
  }
  function paintMediaBudget() {
    var el=$('mediaBudgetInfo'); if(!el) return;
    var b=mediaBudget(state.photos);
    el.textContent = '첨부 '+b.count+'/'+CFG.maxPhotos+'장 · 압축 후 약 '+Math.round(b.bytes/1024)+'KB' +
      (b.ok ? ' (선택된 모든 장면을 유지합니다)' : ' — 분석 용량 초과. 선명한 사진을 보존한 채 첨부를 나눠 주세요.');
    el.classList.toggle('text-rose-700', !b.ok);
  }
  JSA.mediaBudget = mediaBudget;
  /* 문서 사진은 글자가 읽혀야 하므로 1280px·0.8 화질로 줄이고,
     그래도 너무 크면 단계적으로 더 줄여 요청 용량을 지킨다. */
  function encodeDocImage(bmp) {
    var out = resizeAndEncode(bmp, CFG.maxSidePx, 0.8);
    if (out.b64.length > 620000) out = resizeAndEncode(bmp, 1200, 0.66);
    if (out.b64.length > 620000) out = resizeAndEncode(bmp, 1000, 0.55);
    return out;
  }

  function loadDataUrlImage(dataUrl) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('이미지를 다시 열지 못했습니다.')); };
      img.src = dataUrl;
    });
  }

  /* 한 파일 → 사진 항목(표시 이름·내부 uid·콘텐츠 키) */
  async function photoEntryFromFile(f, list) {
    var bmp = await fileToBitmap(f);
    var out;
    try { out = compressAnalysisImage(bmp); }
    finally { if (bmp.close) { try { bmp.close(); } catch (e) { /* ignore */ } } }
    var masked = await maskPhotoForSend(out, f.name);
    var key = await contentKeyOf(masked.b64);
    var uid = makeUid('p');
    var sourceName = f.name || ('photo-' + (list.length + 1) + '.jpg');
    return {
      id: uid, uid: uid,
      name: uniqueDisplayName(sourceName, list, null),
      sourceName: sourceName,
      contentKey: key,
      dataUrl: masked.dataUrl,
      b64: masked.b64,
      mimeType: 'image/jpeg',
      sizeKB: Math.round(masked.b64.length * 0.75 / 1024),
      w: masked.w, h: masked.h,
      regions: masked.regions || [],
      masked: !!(masked.regions && masked.regions.length),
      keptCount: masked.keptCount || 0,
      maskGate: masked.maskGate || null,
      maskState: masked.maskState || null,
      maskSig: masked.maskSig || null
    };
  }

  function attachErrorFor(f, code, message, target, job) {
    /* F34-01 — 오래된 작업의 오류 메시지는 새 문서에 보이지 않는다 */
    if (job && attachJobStale(job)) return null;
    toast(message, 'err');
    return addAttachFailure(f, code, message, target || 'photo', job ? job.epoch : undefined);
  }

  async function addFiles(fileList, opts) {
    opts = opts || {};
    textOcrRetry();   /* 새 첨부 = 새 시도 — 직전 OCR 초기화 실패 냉각 해제 */
    var list = opts.list || state.photos;
    var isMain = (list === state.photos);
    var target = opts.target || (isMain ? 'photo' : 'upPhoto');
    var max = opts.max || CFG.maxPhotos;
    var done = opts.done || renderPhotos;
    var job = opts.job || makeAttachJob(opts.purpose || (target === 'photo' ? 'photo' : target));
    var stale = function () { return attachJobStale(job); };
    /* FileList 는 살아 있는 목록이므로 먼저 배열로 복사한다(iOS Safari·input.value 초기화 대비) */
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    if (stale()) { attachLog(job, 'abort-stale-before'); return; }
    setAttachStatus('');
    for (var i = 0; i < files.length; i++) {
      if (stale()) { attachLog(job, 'abort-stale-loop'); return; }
      var f = files[i];
      /* MIME·확장자·실파일 시그니처를 함께 본다 — 빈 MIME(valid.jpg)도 실제 사진이면 허용, 위조·손상은 차단 */
      var cls = await classifyMedia(f, { only: 'media' });
      if (stale()) return;
      if (!cls.ok) {
        attachErrorFor(f, cls.code, cls.message, target, job);
        continue;
      }
      if (list.length >= max) {
        var mx = (target === 'photo' ? '사진·영상 장면' : '첨부') + '은 최대 ' + max + '장까지 올릴 수 있습니다.';
        toast(mx, 'err');
        addAttachFailure(f, 'max_count', mx, target, job.epoch);
        continue;
      }
      /* 동영상 — 브라우저 안에서 장면을 뽑아 사진처럼 넣는다(원본은 전송하지 않는다) */
      if (cls.kind === 'video' && !stale()) {
        var vok = await addVideoFrames(f, opts, list, max, target, job, stale);
        if (stale()) return;
        if (vok && isMain) onMainPhotosChanged();
        continue;
      }
      if (stale()) return;
      if (f.size > CFG.maxPhotoMB * 1024 * 1024) {
        attachErrorFor(f, 'too_large', (f.name || '파일') + ' — ' + CFG.maxPhotoMB + 'MB 이하만 올릴 수 있습니다.', target, job);
        continue;
      }
      try {
        var entry = await photoEntryFromFile(f, list);
        if (stale()) { attachLog(job, 'abort-stale-after-decode', (f.name || '')); return; }
        if (!entry) continue;
        list.push(entry);
        if (target === 'upPhoto') invalidateUpgradeResult('photo_added');
        if (isMain) onMainPhotosChanged();
      } catch (err) {
        if (stale()) { attachLog(job, 'abort-stale-decode-error', (f.name || '')); return; }
        console.error(err);
        var msg = (err && err.message) ? err.message : '사진을 열 수 없습니다.';
        if (isHeic(f)) msg = 'HEIC 사진을 변환하지 못했습니다 — JPG로 저장해 다시 올려 주세요. (' + msg + ')';
        attachErrorFor(f, isHeic(f) ? 'heic_failed' : 'decode_failed', (f.name || '파일') + ' — ' + msg + ' (이미 첨부한 사진은 그대로 유지됩니다)', target, job);
      }
    }
    if (stale()) { attachLog(job, 'abort-stale-complete'); return; }
    done();
    if (isMain) renderAttachFailures();
  }

  /* 메인 사진 목록이 바뀌면: 저장 필요 표시 + 진행 중 분석 결과가 새 화면에 붙지 않게 무효화 */
  function onMainPhotosChanged() {
    markDirty();
    if (state.analyzing || state.abortCtl) {
      invalidateAnalysis('사진이 바뀌어 진행 중이던 분석은 반영하지 않습니다. 새 사진으로 다시 「AI 초안 만들기」를 눌러 주세요.');
    }
  }

  /* 선택한 사진 하나만 교체 — 작업명·편집 내용·다른 사진은 그대로 둔다.
     Issue #34 FIX-01(UX34-01): 비동기 변환(디코드·가림·해시) 전에 잡아 둔 배열 위치는 변환 중
     삭제·추가·문서 전환으로 어긋날 수 있다. 변환이 끝난 시점에 문서 세대(docEpoch)와 대상 uid 의
     현재 위치를 다시 확인해, 문서가 바뀌었거나 대상이 사라졌으면 덮어쓰지 않고 폐기하고,
     위치가 옮겨졌으면 지금 그 uid 가 있는 자리만 교체한다. */
  async function replacePhoto(uid, file, job) {
    if (!file || !state.photos.length) return false;
    if (findPhotoIndex(state.photos, uid) < 0) return false;
    /* F34-01 — enqueue 시점의 job(문서 세대)을 시작·완료 양쪽에서 다시 대조한다 */
    job = job || makeAttachJob('replace');
    textOcrRetry();
    var epoch = job.epoch;
    var stale = function () { return attachJobStale(job); };
    if (stale()) { attachLog(job, 'abort-stale-before'); return false; }
    var f = file;
    var cls = await classifyMedia(f, { only: 'photo' });
    if (stale()) { attachLog(job, 'abort-stale-classify'); return false; }
    if (!cls.ok) {
      if (cls.kind === 'video') {
        attachErrorFor(f, 'unsupported_type', (f.name || '파일') + ' — 동영상입니다. 사진 교체에는 ' + FILE_POLICY.photo.label + '만 올릴 수 있습니다. 동영상은 「사진·동영상 첨부」로 추가해 주세요.', 'photo', job);
      } else {
        attachErrorFor(f, cls.code, cls.message, 'photo', job);
      }
      return false;
    }
    if (f.size > CFG.maxPhotoMB * 1024 * 1024) {
      attachErrorFor(f, 'too_large', (f.name || '파일') + ' — ' + CFG.maxPhotoMB + 'MB 이하만 올릴 수 있습니다.', 'photo', job);
      return false;
    }
    try {
      var bmp = await fileToBitmap(f);
      var out;
      try { out = compressAnalysisImage(bmp); }
      finally { if (bmp.close) { try { bmp.close(); } catch (e) { /* ignore */ } } }
      var masked = await maskPhotoForSend(out, f.name);
      var key = await contentKeyOf(masked.b64);
      /* --- 변환 완료 시점 재확인 (UX34-01 · F34-01) --- */
      if (state.docEpoch !== epoch || stale()) {
        attachLog(job, 'abort-stale-complete');
        return false;         /* 새 문서·새 결과로 넘어갔으면 새 화면의 사진을 덮어쓰지도, 안내를 띄우지도 않는다 */
      }
      var idx = findPhotoIndex(state.photos, uid);   /* 그사이 삭제·추가로 위치가 옮겨졌을 수 있어 다시 찾는다 */
      if (idx < 0) {
        toast('교체하려던 사진이 삭제되어 교체를 반영하지 않았습니다.', 'warn');
        return false;         /* 처리 중 삭제됐으면 부활시키지도, 같은 자리의 다른 사진을 덮어쓰지도 않는다 */
      }
      var cur = state.photos[idx];
      if (!cur) return false;
      var sourceName = f.name || cur.sourceName || cur.name;
      cur.uid = makeUid('p'); cur.id = cur.uid;
      cur.sourceName = sourceName;
      cur.name = uniqueDisplayName(sourceName, state.photos, cur.uid);
      cur.contentKey = key;
      cur.dataUrl = masked.dataUrl; cur.b64 = masked.b64;
      cur.mimeType = 'image/jpeg';
      cur.sizeKB = Math.round(masked.b64.length * 0.75 / 1024);
      cur.w = masked.w; cur.h = masked.h;
      cur.regions = masked.regions || [];
      cur.masked = !!(masked.regions && masked.regions.length);
      cur.keptCount = masked.keptCount || 0;
      cur.maskGate = masked.maskGate || null;
      cur.maskState = masked.maskState || null;
      cur.maskSig = masked.maskSig || null;
      renderPhotos();
      onMainPhotosChanged();
      toast('선택한 사진을 교체했습니다 — 작업명과 편집 내용은 그대로입니다.', 'ok');
      return true;
    } catch (err) {
      if (stale()) { attachLog(job, 'abort-stale-decode-error'); return false; }
      console.error(err);
      var msg = (err && err.message) ? err.message : '사진을 열 수 없습니다.';
      attachErrorFor(f, isHeic(f) ? 'heic_failed' : 'decode_failed', (f.name || '파일') + ' — ' + msg + ' (원래 사진은 그대로 남아 있습니다)', 'photo', job);
      return false;
    }
  }

  /* 사진 한 장 → (얼굴 · 개인정보 글자 자동 가림) → 전송용 JPEG.
     가림은 브라우저 안에서 픽셀을 덮고 다시 인코딩한다 — 원본 바이트는 요청에 실리지 않는다. */
  async function maskPhotoForSend(enc, name) {
    var rr = redact();
    if (!rr || !rr.maskDataUrl) return Object.assign({}, enc, { maskGate: '가림 도구 미확인', maskState: 'unverified' });
    if (!(rr.isPersonOn && rr.isPersonOn()) && !(rr.isTextOn && rr.isTextOn())) return Object.assign({}, enc, { maskGate: '자동 가림 꺼짐', maskState: 'unverified' });
    try {
      var mr = await rr.maskDataUrl(enc.dataUrl, { w: enc.w, h: enc.h });
      /* R3 — 결과 없음·오류·부분 OFF·두 스캔 중 미완료·미확인·엔진 없음은 모두 'unverified'.
         마스킹 시점 정책 서명(maskSig)을 남겨 설정 변경 뒤 옛 'ok' 상속을 막는다. */
      var unv = maskResultState(mr) !== 'ok';
      var mSig = (mr && mr.policy != null) ? mr.policy : ((rr.maskPolicySig) ? rr.maskPolicySig() : null);
      if (mr && mr.masked) {
        return {
          dataUrl: mr.dataUrl, b64: mr.b64, w: mr.w, h: mr.h,
          regions: mr.regions || [], keptCount: mr.keptCount || 0,
          faces: mr.faces || 0, text: mr.text || 0,
          maskGate: unv ? '자동 가림 일부 미확인' : '자동 가림 결과',
          maskState: unv ? 'unverified' : 'ok', maskSig: mSig
        };
      }
      if (mr) return Object.assign({}, enc, { regions: [], keptCount: mr.keptCount || 0,
        maskGate: unv ? '자동 가림 일부 미확인' : '자동 가림 결과',
        maskState: unv ? 'unverified' : 'ok', maskSig: mSig });
    } catch (e) { console.error(e); }
    return Object.assign({}, enc, { maskGate: '자동 가림 실패', maskState: 'unverified' });
  }

  /* 동영상 파일 → 장면 스냅샷 → (자동 가림) → 사진 목록.
     · 뽑는 장면 수는 영상 길이·작성 모드에 따라 최대 20장(CFG.videoFrames 로 고정 가능)
     · 남은 자리보다 많이 뽑히면 자리만큼만 넣고 몇 장을 건너뛰었는지 알려 준다 */
  async function addVideoFrames(file, opts, list, max, target, job, stale) {
    target = target || 'photo';
    job = job || makeAttachJob('video');
    stale = stale || function () { return attachJobStale(job); };
    if (!window.JSAVideo) { attachErrorFor(file, 'video_failed', (file.name || '영상') + ' — 동영상 기능을 불러오지 못했습니다.', target, job); return false; }
    if (file.size > CFG.maxVideoMB * 1024 * 1024) {
      attachErrorFor(file, 'too_large', (file.name || '영상') + ' — 동영상은 ' + CFG.maxVideoMB + 'MB 이하만 올릴 수 있습니다.', target, job);
      return false;
    }
    if (stale()) return false;
    var slots = Math.max(0, max - list.length);
    if (slots < 1) {
      attachErrorFor(file, 'max_count', (file.name || '영상') + ' — 사진·영상 장면은 최대 ' + max + '장까지라 자리가 없습니다.', target, job);
      return false;
    }
    /* 컨테이너·코덱과 이 기기의 디코더 능력을 먼저 확인한다(F34-04).
       확장자(.mov/.mp4/.webm)만으로 성공을 보장하지 않는다. */
    var probe = null;
    try { if (typeof JSAVideo.probe === 'function') probe = await JSAVideo.probe(file); } catch (e) { probe = null; }
    if (stale()) { attachLog(job, 'abort-stale-probe'); return false; }
    var codecName = (probe && JSAVideo.codecLabel) ? JSAVideo.codecLabel(probe.codec) : ((probe && probe.codec) || '');
    if (probe && probe.supported === false) {
      var pmsg = (file.name || '영상') + ' — 이 기기·브라우저에서 ' + (codecName || '이 영상의 코덱') + ' 영상을 읽을 수 없습니다' +
        (probe.container ? ' (' + probe.container + (probe.codec ? ' · ' + probe.codec : '') + ')' : '') +
        '. MP4(H.264)로 변환하거나 사진으로 캡처해 올려 주세요.';
      setStatus('<b>영상 코덱을 읽지 못했습니다.</b> ' + esc((file.name || '영상')) +
        '<br>이 기기·브라우저가 ' + esc(codecName || '이 코덱') + ' 영상을 지원하지 않습니다. MP4(H.264)로 변환하거나 사진으로 캡처해 올려 주세요.', 'err');
      attachErrorFor(file, 'unsupported_codec', pmsg, target, job);
      return false;
    }
    setStatus('<b>🎬 영상에서 장면을 뽑고 있습니다.</b> ' + esc(file.name) +
      ' — 브라우저 안에서만 읽고, 원본 영상은 전송하지 않습니다. 잠시만 기다려 주세요.');
    var snap = null;
    try {
      snap = await JSAVideo.snapshot(file, { count: CFG.videoFrames || 0, mode: state.detailLevel, maxCount: slots });
    } catch (e) { snap = { frames: [], error: (e && e.message) || 'snapshot_failed' }; }
    if (stale()) { attachLog(job, 'abort-stale-snapshot'); return false; }
    if (!snap || !snap.frames || !snap.frames.length) {
      var vmsg = (snap && snap.error) ? (' (' + snap.error + ')') : '';
      var emptySkipped = (snap && Array.isArray(snap.skipped)) ? snap.skipped : [];
      var emptyBlack = emptySkipped.filter(function (f) { return f.why === 'black' || f.why === 'flat'; }).length;
      var noEvidence = ' — 확인 가능한 영상 장면 없음. 안전 여부는 확인할 수 없습니다.';
      if (emptyBlack) noEvidence += ' 검은/단색 장면 ' + emptyBlack + '곳은 화면 정보 부족으로 제외했습니다.';
      var isCodec = /unsupported_codec/i.test(String((snap && snap.error) || '')) || (probe && probe.supported === false);
      var codecLabelNow = (probe && JSAVideo.codecLabel) ? JSAVideo.codecLabel(probe.codec) : '';
      setStatus('<b>영상에서 장면을 뽑지 못했습니다.</b> ' + esc(file.name) + esc(vmsg + noEvidence) +
        '<br>' + (isCodec ? '이 기기에서 ' + esc(codecLabelNow || '해당 코덱') + ' 영상을 읽지 못했습니다. MP4(H.264)로 변환하거나 사진으로 캡처해 올려 주세요.'
          : '휴대폰에서 찍은 MP4·MOV 파일을 그대로 올리거나, 사진으로 캡처해 올려 주세요.') + ' (원본 영상은 전송되지 않았습니다)', 'err');
      attachErrorFor(file, isCodec ? 'unsupported_codec' : 'video_failed',
        (file.name || '영상') + ' — 영상에서 장면을 뽑지 못했습니다' + vmsg + noEvidence +
        (isCodec ? '. ' + (codecLabelNow || '이 코덱') + ' 영상은 이 기기에서 읽을 수 없습니다 — MP4(H.264)로 변환하거나 사진으로 캡처해 주세요.'
          : '. MP4(H.264)·MOV로 다시 올리거나 사진으로 캡처해 주세요.'), target, job);
      return false;
    }
    var take = snap.frames.slice(0, slots);
    var dropped = (snap.frames.length - take.length) + (snap.excludedForSlots || 0);
    var videoGroup = makeUid('videoSource');
    setStatus('<b>🎬 ' + take.length + '장을 뽑았습니다.</b> 얼굴·개인정보 글자 가림을 적용합니다…');
    for (var k = 0; k < take.length; k++) {
      if (stale()) { attachLog(job, 'abort-stale-masking'); return false; }
      var fr = take[k];
      var vname = '현장영상 ' + fr.ts;
      var masked = await maskPhotoForSend({ dataUrl: fr.dataUrl, b64: fr.b64, w: fr.w, h: fr.h }, vname);
      if (stale()) { attachLog(job, 'abort-stale-after-mask'); return false; }
      var vkey = await contentKeyOf(masked.b64);
      if (stale()) { attachLog(job, 'abort-stale-after-key'); return false; }
      var vuid = makeUid('v');
      list.push({
        id: vuid, uid: vuid,
        name: uniqueDisplayName(vname, list, null),
        sourceName: (file.name || '동영상') + ' ' + fr.ts,
        contentKey: vkey,
        dataUrl: masked.dataUrl,
        b64: masked.b64,
        mimeType: 'image/jpeg',
        sizeKB: Math.round(masked.b64.length * 0.75 / 1024),
        w: masked.w, h: masked.h,
        regions: masked.regions || [],
        masked: !!(masked.regions && masked.regions.length),
        keptCount: masked.keptCount || 0,
        maskGate: masked.maskGate || null,
        maskState: masked.maskState || null,
        maskSig: masked.maskSig || null,
        fromVideo: true, ts: fr.ts, t: fr.t, videoName: file.name, videoGroup: videoGroup
      });
    }
    var secs = Math.round((snap.duration || 0) * 10) / 10;
    var skipped = Array.isArray(snap.skipped) ? snap.skipped : [];
    var skippedWhy = { black: '검은 화면', flat: '단색 화면', seek: '구간 이동 실패', draw_error: '그리기 실패', encode_error: '저장 실패', no_size: '화면 크기 없음', off_target: '목표 구간 확인 실패', duplicate: '중복 시각', invalid_duration: '영상 길이 미확인' };
    var skipDetail = skipped.slice(0, 6).map(function (s) {
      var why = skippedWhy[s && s.why] || (s && s.why) || '알 수 없음';
      return (s && typeof s.at === 'number' ? s.at + '초 부근' : '장면') + '(' + why + ')';
    }).join(', ');
    var msg = '<b>🎬 영상 ' + esc(file.name) + '</b> (' + secs + '초' + (codecName ? ' · ' + esc(codecName) : '') + ') 에서 장면 <b>' + take.length + '장</b>을 사진 목록에 넣었습니다.' +
      (dropped > 0 ? ' <span class="text-amber-700">자리(' + slots + '장)가 모자라 ' + dropped + '장은 넣지 못했습니다 — 넣지 못한 장면은 분석에 포함되지 않았습니다.</span>' : '') +
      (skipped.length ? ' <span class="text-amber-700">장면 ' + skipped.length + '곳을 뽑지 못했습니다(' + esc(skipDetail) + (skipped.length > 6 ? ' 외' : '') + ') — 그 구간은 분석에 포함되지 않았으며 안전 여부는 확인할 수 없습니다.</span>' : '') +
      (snap.boundaryCoverage ? ' <span class="text-amber-700">시작/끝 근처 화면 샘플(기기 내 확인 시도 ' + (Number(snap.boundaryCoverage.start)+Number(snap.boundaryCoverage.end)) + '/2)은 AI 분석에 포함되지 않습니다. 원본 영상에서 직접 확인하세요. 안전 여부는 확인할 수 없습니다.</span>' : '') +
      '<br>자동 가림은 모든 개인정보를 확인한다고 보장할 수 없습니다. 썸네일 「가리기」에서 누락을 확인·보완하세요.';
    setStatus(msg, 'ok');
    toast('영상에서 장면 ' + take.length + '장을 넣었습니다.' + ((dropped || skipped.length) ? ' 일부 장면은 제외됨 — 첨부 안내를 확인하세요.' : ''), (dropped || skipped.length) ? 'warn' : 'ok');
    if (dropped > 0 || skipped.length) {
      var parts = [];
      if (dropped > 0) parts.push('자리 부족으로 ' + dropped + '장 제외');
      if (skipped.length) parts.push('장면 ' + skipped.length + '곳 추출 실패(' + skipDetail + (skipped.length > 6 ? ' 외' : '') + ')');
      addAttachNote(file, 'video_partial', (file.name || '영상') + ' — ' + take.length + '장만 반영되어 일부 구간이 분석에서 빠졌습니다: ' + parts.join(' · ') +
        '. 영상을 짧게 나누거나 사진으로 캡처해 올리면 빠진 구간을 보완할 수 있습니다.', target, job.epoch);
    }
    return true;
  }

  function renderPhotos() {
    paintMediaBudget();
    var box = $('photoList');
    if (!box) return;
    if (!state.photos.length) { box.innerHTML = ''; renderBatchPhotoMode(); refreshRedact(); return; }
    box.innerHTML = state.photos.map(function (p) {
      var nReg = (p.regions || []).length;
      var key = p.uid || p.id || '';
      /* 가림 배지 — 얼굴과 개인정보 글자를 나눠 보여 준다(무엇이 가려졌는지 한눈에) */
      var ck = (window.JSARedact && JSARedact.countKinds) ? JSARedact.countKinds(p.regions) : { faces: nReg, text: 0 };
      var badge = [];
      if (ck.faces) badge.push('얼굴 ' + ck.faces);
      if (ck.text) badge.push('글자 ' + ck.text);
      var share = (p.sourceName && p.sourceName !== p.name) ? ' data-source-name="' + esc(p.sourceName) + '"' : '';
      return '' +
        '<div class="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-50" data-photo-uid="' + esc(key) + '"' + share + '>' +
          '<img src="' + p.dataUrl + '" alt="' + esc(p.name) + '" class="w-full h-24 sm:h-28 object-cover">' +
          (badge.length ? '<span data-mask-badge="' + esc(key) + '" class="absolute top-1 left-1 rounded-md bg-emerald-600 text-white text-[9.5px] font-bold px-1.5 py-0.5 leading-none shadow">' + badge.join(' · ') + '</span>' : '') +
          '<div class="px-2 py-1.5">' +
            '<p class="text-[10.5px] font-semibold text-slate-700 truncate" title="' + esc(p.name) + '">' + esc(p.name) + '</p>' +
            '<p class="text-[10px] text-slate-400 mono">' + p.w + '×' + p.h + ' · ' + p.sizeKB + 'KB</p>' +
            (p.maskGate ? (p.maskState === 'ok'
              ? '<p class="text-[10px] text-emerald-700 font-semibold" data-mask-gate="ok">' + esc(p.maskGate) + '</p>'
              : '<p class="text-[10px] text-amber-800 font-bold" data-mask-gate="unverified">' + esc(p.maskGate) + ' — 직접 확인 필요</p>') : '') +
            '<div class="mt-1 grid grid-cols-2 gap-1">' +
              '<button type="button" data-mask-photo="' + esc(key) + '" class="rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold text-[10.5px] py-1">🖌 가리기</button>' +
              '<button type="button" data-replace-photo="' + esc(key) + '" class="rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 font-bold text-[10.5px] py-1" title="이 사진만 다른 사진으로 교체">↔ 교체</button>' +
            '</div>' +
          '</div>' +
          '<button type="button" data-rm-photo="' + esc(key) + '" aria-label="' + esc(p.name) + ' 삭제" ' +
            'class="absolute top-1 right-1 w-6 h-6 rounded-full bg-navy-900/80 hover:bg-rose-600 text-white text-[13px] leading-none flex items-center justify-center">×</button>' +
        '</div>';
    }).join('');
    box.querySelectorAll('[data-rm-photo]').forEach(function (b) {
      b.addEventListener('click', function () {
        var uid = b.getAttribute('data-rm-photo');
        var idx = findPhotoIndex(state.photos, uid);
        if (idx < 0) return;
        state.photos.splice(idx, 1);
        renderPhotos();
        renderBatchPhotoMode();
        refreshRedact();
        onMainPhotosChanged();
      });
    });
    box.querySelectorAll('[data-mask-photo]').forEach(function (b) {
      b.addEventListener('click', function () {
        openPhotoRedactor(b.getAttribute('data-mask-photo'));
      });
    });
    box.querySelectorAll('[data-replace-photo]').forEach(function (b) {
      b.addEventListener('click', function () {
        var uid = b.getAttribute('data-replace-photo');
        var inp = $('photoReplaceInput');
        if (!inp) return;
        inp.setAttribute('data-target-uid', uid);
        inp.click();
      });
    });
    renderBatchPhotoMode();
    refreshRedact();
  }

  /* 썸네일의 「가리기」 — 편집기에서 문지르기·네모·지우개·자동으로 픽셀을 덮고, 저장하면
     전송용 b64 자체를 가려진 이미지로 바꾼다(원본 바이트는 요청에 실리지 않는다). */
  function openPhotoRedactor(uid) {
    var idx = findPhotoIndex(state.photos, uid);
    if (idx < 0 && typeof uid === 'number') idx = uid;
    var p = state.photos[idx];
    var r = redact();
    if (!p || !r || !r.openEditor) { toast('가리기 도구를 불러오지 못했습니다. 페이지를 새로고침해 주세요.', 'err'); return; }
    r.openEditor({
      dataUrl: p.dataUrl, name: p.name, w: p.w, h: p.h, regions: p.regions || [],
      onSave: async function (out) {
        p.dataUrl = out.dataUrl;
        p.b64 = out.b64;
        p.w = out.w; p.h = out.h;
        p.sizeKB = Math.round(out.b64.length * 0.75 / 1024);
        p.regions = out.regions || p.regions || [];
        p.masked = true;
        p.maskGate = '수동 가림 저장';
        /* R4 — 수동 편집 저장은 자동 스캔 완료 증빙(faceScan/textScan done)이 없다. 'ok'(자동 가림 확인)로 승격하지 않고
           'manual'(수동 가림 저장)로 남긴다. 전송 직전 확인 창에서 미확인으로 세어 경고하고, 사용자가 명시 동의하면 보낸다. */
        p.maskState = 'manual';
        p.maskSig = currentMaskPolicySig() || null;
        p.contentKey = await contentKeyOf(p.b64);
        renderPhotos();
        onMainPhotosChanged();
        toast('가림을 저장했습니다 — 전송 전 확인 창에서 동의하면 가려진 사본이 외부 AI로 전송됩니다.', 'ok');
      }
    });
  }
  /* ============================================================ 2) AI 분석 */
  /* 🔑 AI 경로(Issue #34 HSE-JSA-EXPLICIT-AI-ROUTE-01) — HSEBYOK 가 고른 경로를 그대로 따른다.
     · 'free' : 사이트 기본 무료 AI — 저장된 키가 있어도 payload 는 {} (키 미전송·미삭제)
     · 'byok' : 개인 API 키 — 선택한 경우에만 userKey + 명시적 fallbackToServer opt-in 을 싣는다 */
  function checkedKeyPayload(){
    var B=window.HSEBYOK;
    var s=null,p=null;
    try{
      if(!B||B.analysisAllowed()!==true)throw Error('blocked');
      s=B.state();p=B.payload();
    }catch(_){throw Error('내 AI 키 상태를 확인하지 못해 요청을 중단했습니다. 자동 전환하지 않습니다.');}
    if(!s||s.blocked||!p||typeof p!=='object')throw Error('내 AI 키 상태를 확인하지 못해 요청을 중단했습니다. 자동 전환하지 않습니다.');
    var route=String(s.route||(p&&p.aiRoute)||'');
    if(route==='byok'&&s.hasKey!==true)throw Error('개인 API 키(BYOK) 경로가 선택되었지만 저장된 키가 없습니다. 키를 등록하거나 「사이트 기본 무료 AI」를 선택해 주세요.');
    if(route!=='free'&&route!=='byok')throw Error('내 AI 키 상태를 확인하지 못해 요청을 중단했습니다. 자동 전환하지 않습니다.');
    if(p.aiRoute!==undefined&&p.aiRoute!==route)throw Error('내 AI 키 상태를 확인하지 못해 요청을 중단했습니다. 자동 전환하지 않습니다.');
    if(route==='byok'){
      if(!p.userKey||p.userKey.provider!==s.provider||!p.userKey.apiKey||(p.fallbackToServer===true)!==(s.fallbackToServer===true)||(p.userKey.fallbackToServer===true&&s.fallbackToServer!==true))throw Error('내 AI 키 상태를 확인하지 못해 요청을 중단했습니다. 자동 전환하지 않습니다.');
    }else if(p.userKey)throw Error('내 AI 키 상태를 확인하지 못해 요청을 중단했습니다. 자동 전환하지 않습니다.');
    return p;
  }
  function keyPayload(){return checkedKeyPayload();}

  /* Issue #34 FIX03 — BYOK 전환·인증 실패 상태에서 사이트 기본 AI 로 묵시 fallback 하지 않는다.
     HSEBYOK 모듈이 없거나 이전 버전이면 전송을 차단한다.
     있으면 analysisAllowed()===false 또는 state().blocked===true 이면 요청을 보내지 않고 명시적으로 막는다. */
  function byokBlockInfo() {
    var B = window.HSEBYOK;
    if (!B || typeof B.analysisAllowed !== 'function' || typeof B.state !== 'function' || typeof B.payload !== 'function') return { blocked: true, reason: 'auth-unavailable' };
    var ok = true, reason = '';
    try {
      if (typeof B.analysisAllowed === 'function' && B.analysisAllowed() !== true) ok = false;
      if (ok && typeof B.state === 'function') { var st = B.state(); if (st && st.blocked === true) ok = false; }
      if (ok && typeof B.blocked === 'function') { var b = B.blocked(); if (b && b.blocked === true) ok = false; }
      if (!ok) {
        try {
          if (typeof B.blocked === 'function') { var bb = B.blocked(); reason = (bb && bb.reason) || ''; }
          if (!reason && typeof B.state === 'function') { var s2 = B.state(); reason = (s2 && s2.reason) || ''; }
        } catch (e) { reason = ''; }
      }
    } catch (e) {
      return { blocked: true, reason: 'auth-error' };   /* 상태 확인 예외 — fail-closed */
    }
    return ok ? null : { blocked: true, reason: reason || 'auth' };
  }
  function byokBlockNotice() {
    return '로그인 정보를 확인하는 중입니다. 계정 확인이 끝나면 다시 시도해 주세요. 계정 확인 전에는 사이트 기본 AI로 자동 전환하지 않습니다.';
  }
  /* 로그인 토큰 헤더 — 서버 공통 보안 관문(SEC-05A)이 서명·만료·회원 등급을 직접 검증한다.
     로그인 전이면 빈 객체를 돌려주고 JSA API 는 401 로 안내한다. */
  function authHeaders() {
    try { return (window.HSEAuth && window.HSEAuth.authHeaders) ? window.HSEAuth.authHeaders() : {}; } catch (e) { return {}; }
  }
  function keyLabel(provider) {
    var id = String(provider || '').replace(/^user:/, '');
    var list = (window.HSEBYOK && window.HSEBYOK.providers) || [];
    for (var i = 0; i < list.length; i++) { if (list[i].id === id) return '내 ' + list[i].short + ' 키'; }
    return '내 키';
  }

  /* ---------------------------------------- AI 경로 표시 도우미 (선택 경로 vs 실제 제공자)
     Issue #34 HSE-JSA-EXPLICIT-AI-ROUTE-01 — 화면에 「선택 경로」와 「실제 사용된 제공자」를
     구분해 표시하고, 실패 시 정제된 실패 범주·자동 전환(폴백) 발생 여부·userKeyWarning 을 보여 준다.
     키 값·원문 비밀값은 절대 넣지 않는다(서버가 정제한 enum·안내 문구만 사용). */
  function serverProviderLabel(id) {
    var k = String(id || '').replace(/^user:/, '');
    if (k === 'gemini') return 'Gemini';
    if (k === 'groq') return 'Groq';
    if (k === 'openrouter') return 'OpenRouter';
    if (k === 'synthetic' || k === 'mock') return '모의 응답';
    if (k === 'rule') return '규칙 기반(AI 미사용)';
    return k || '알 수 없음';
  }
  function selectedRouteInfo() {
    try {
      var B = window.HSEBYOK;
      if (!B || typeof B.state !== 'function') return { route: '', label: '', provider: '', usingKey: false, fallbackToServer: false };
      var s = B.state();
      if (!s || s.blocked) return { route: '', label: '', provider: '', usingKey: false, fallbackToServer: false };
      if (s.route === 'byok') return {
        route: 'byok', provider: s.provider || '', usingKey: !!(s.hasKey && s.route === 'byok'), fallbackToServer: !!s.fallbackToServer,
        label: '개인 API 키(BYOK' + (s.hasKey ? ' · 내 ' + serverProviderLabel(s.provider) + ' 키' : ' · 키 미등록') + ')'
      };
      return { route: 'free', label: '사이트 기본 무료 AI', provider: '', usingKey: false, fallbackToServer: false };
    } catch (e) { return { route: '', label: '', provider: '', usingKey: false, fallbackToServer: false }; }
  }
  /* Issue #34 ROUTE-01 보완(릴리 8032551568) — 요청 시작 시점의 불변 경로 스냅샷.
     응답·실패·일괄 행의 「선택 경로」는 응답 시점의 현재 UI 선택이 아니라 이 스냅샷만으로 표시한다.
     키 원문은 절대 담지 않는다: 경로·표시 라벨·제공자 식별자·자동 전환 동의 여부뿐. */
  function routeSnapshot(payload) {
    var sel = selectedRouteInfo();
    var p = (payload && typeof payload === 'object') ? payload : {};
    var route = (p.aiRoute === 'byok' || (p.userKey && p.aiRoute !== 'free')) ? 'byok'
      : (p.aiRoute === 'free' ? 'free' : (sel.route === 'byok' ? 'byok' : 'free'));
    var provider = route === 'byok' ? String((p.userKey && p.userKey.provider) || sel.provider || '').replace(/^user:/, '') : '';
    var fallbackOptIn = route === 'byok' && p.fallbackToServer === true;
    var usingKey = route === 'byok' && (!!p.userKey || (sel.route === 'byok' && sel.usingKey === true));
    var routeLabel = route === 'free' ? '사이트 기본 무료 AI'
      : '개인 API 키(BYOK' + (provider ? ' · 내 ' + serverProviderLabel(provider) + ' 키' : ' · 키 미등록') + ')';
    return Object.freeze({
      route: route, routeLabel: routeLabel, label: routeLabel,
      provider: provider, usingKey: usingKey, fallbackOptIn: fallbackOptIn
    });
  }
  function actualProviderInfo(data) {
    data = data || {};
    var mock = (data.resultSource === 'mock') || data.synthetic === true || /^SYNTHETIC|^MOCK/i.test(String(data.model || '')) || /^mock/i.test(String(data.provider || ''));
    var prov = String(data.provider || '');
    var who;
    if (data.usedUserKey) who = '개인 API 키(BYOK · ' + keyLabel(data.provider) + ')' + (data.model ? ' · ' + String(data.model) : '');
    else if (/^user:/.test(prov)) who = '개인 API 키 실패(' + keyLabel(data.provider) + ')';
    else if (prov) who = (mock ? '모의 응답' : '사이트 기본 무료 AI') + '(' + serverProviderLabel(prov) + (data.model ? ' · ' + String(data.model) : '') + ')';
    else if (data.error === 'ai_failed' || data.detail === 'provider_failed') who = '사이트 기본 무료 AI(제공자 응답 없음)';
    else who = '제공자 응답 없음';
    return { mock: mock, actual: who, sourceLabel: mock ? '모의(합성) 결과 · 실제 AI 아님' : '실제 AI 결과' };
  }
  function sanitizedFailureCategory(c) {
    var k = String(c || '').toLowerCase();
    if (!/^[a-z0-9_]{1,40}$/.test(k)) return '';
    var map = {
      byok_auth: '개인 키 인증 실패', byok_quota: '개인 키 한도 초과', byok_timeout: '개인 키 응답 시간 초과', byok_error: '개인 키 요청 실패',
      byok_missing: '개인 키 없음', provider_failed: '사이트 무료 AI 제공자 실패', server_failed: '사이트 무료 AI 제공자 실패',
      byok_auth_and_provider_failed: '개인 키 인증 실패 + 사이트 무료 AI 실패',
      byok_quota_and_provider_failed: '개인 키 한도 초과 + 사이트 무료 AI 실패',
      byok_timeout_and_provider_failed: '개인 키 응답 시간 초과 + 사이트 무료 AI 실패',
      byok_error_and_provider_failed: '개인 키 요청 실패 + 사이트 무료 AI 실패',
      server_no_key: '서버 기본 AI 키 미설정', byos_pending: '개인 구독 로그인(BYOS) 승인 대기'
    };
    return map[k] || k;
  }
  function routeStatusHtml(data, opts) {
    opts = opts || {};
    /* 응답 시점의 현재 선택(selectedRouteInfo)을 다시 읽지 않는다 — 요청 때 캡처한 불변 스냅샷만 사용 */
    var sel = opts.routeInfo || { route: '', routeLabel: '요청 경로 정보 없음', label: '요청 경로 정보 없음', provider: '', fallbackOptIn: false };
    var act = actualProviderInfo(data);
    var fb = !!(data && data.fallbackOccurred === true);
    var cat = data && data.failureCategory ? sanitizedFailureCategory(data.failureCategory) : '';
    var bits = [];
    bits.push('<span data-ai-route-selected="' + esc(sel.route) + '" data-ai-route-provider="' + esc(sel.provider || '') + '" data-ai-route-fallback-optin="' + (sel.fallbackOptIn === true ? 'true' : 'false') + '">선택 경로: <b>' + esc(sel.routeLabel || sel.label || '요청 경로 정보 없음') + '</b></span>');
    if (opts.actual !== false) bits.push('<span data-ai-actual-provider="' + esc(act.actual) + '">실제 사용: <b>' + esc(act.actual) + '</b></span>');
    if (data && (data.ok || opts.withSource)) bits.push('<span data-ai-result-source="' + (act.mock ? 'mock' : 'live') + '">' + esc(act.sourceLabel) + '</span>');
    if (data && typeof data.fallbackOccurred === 'boolean') bits.push('<span data-ai-fallback-occurred="' + (fb ? 'true' : 'false') + '">자동 전환(폴백): <b>' + (fb ? '발생함' : '발생 안 함') + '</b></span>');
    /* 2027-01-01 — 서버 hedged(첫 모델이 늦어 빠른 무료 모델을 병렬로 띄워 먼저 받음)는 위 폴백과 다른 사실이다.
       폴백(내 키→서버 기본 AI)만 보면 '발생 안 함'으로 보여 실제 경로를 오해한다(IMG_0422 23.1초 진단). */
    if (data && data.hedged === true) bits.push('<span data-ai-hedged="true">병렬 대체(헤지): <b>발생함</b></span>');
    if (cat) bits.push('<span data-ai-failure-category="' + esc(String(data.failureCategory)) + '">실패 범주: <b>' + esc(cat) + '</b></span>');
    return '<div data-ai-route-status="1" data-ai-route-snapshot="1" class="mt-1.5 text-[11px] leading-relaxed text-slate-600">' + bits.join(' · ') + '</div>';
  }
  function failureDetailHtml(data, opts) {
    data = data || {};
    opts = opts || {};
    /* 실패 카드도 요청 시점 스냅샷만 사용한다(현재 UI 선택과 무관) */
    var sel = opts.routeInfo || { route: '', routeLabel: '요청 경로 정보 없음', label: '요청 경로 정보 없음', provider: '', fallbackOptIn: false };
    var act = actualProviderInfo(data);
    var fb = data.fallbackOccurred === true;
    var cat = data.failureCategory ? sanitizedFailureCategory(data.failureCategory) : '';
    var serverCat = data.serverFailureCategory ? sanitizedFailureCategory(data.serverFailureCategory) : '';
    var lines = [];
    if (cat) lines.push('실패 범주: <b>' + esc(cat) + '</b>' + (serverCat ? ' → 자동 전환 후 <b>' + esc(serverCat) + '</b>' : ''));
    else if (serverCat) lines.push('실패 범주: <b>' + esc(serverCat) + '</b>');
    lines.push('자동 전환(폴백): <b>' + (fb ? '발생함' : '발생 안 함') + '</b>');
    lines.push('선택 경로: <b>' + esc(sel.routeLabel || sel.label || '요청 경로 정보 없음') + '</b>');
    lines.push('실제 시도/사용: <b>' + esc(act.actual) + '</b>');
    var warn = data.userKeyWarning
      ? '<div data-ai-user-key-warning="1" class="mt-2 rounded-lg bg-amber-100 border border-amber-300 px-2.5 py-2 text-[11.5px] leading-relaxed text-amber-900">⚠️ ' + esc(data.userKeyWarning) + '</div>'
      : '';
    return warn + '<div data-ai-failure-info="1" data-ai-route-snapshot="1" data-ai-route-selected="' + esc(sel.route || '') + '" data-ai-route-provider="' + esc(sel.provider || '') + '" data-ai-route-fallback-optin="' + (sel.fallbackOptIn === true ? 'true' : 'false') + '" class="mt-2 rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2 text-[11px] leading-relaxed text-slate-700" data-ai-fallback="' + (fb ? 'true' : 'false') + '" data-ai-failure-cat="' + esc(String(data.failureCategory || '')) + '">' + lines.join(' · ') + '</div>';
  }

  function setStatus(html, kind) {
    var el = $('analyzeStatus');
    if (!el) return;
    if (!html) { el.className = 'hidden mt-2.5 rounded-xl border p-3 text-[12px]'; el.innerHTML = ''; return; }
    var tone = kind === 'err'
      ? 'bg-rose-50 border-rose-200 text-rose-800'
      : kind === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900'
      : 'bg-slate-50 border-slate-200 text-slate-700';
    el.className = 'mt-2.5 rounded-xl border p-3 text-[12px] ' + tone;
    el.innerHTML = html;
  }

  /* -------------------------------------------------- 작성 모드 UI 렌더 */
  function paintModeButtons() {
    var lv = state.detailLevel;
    document.querySelectorAll('#modeSelect [data-mode], #upgModeSelect [data-mode]').forEach(function (b) {
      var on = b.getAttribute('data-mode') === lv;
      b.classList.toggle('mode-on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
      var hint = $('modeHint');
      if (hint) {
        hint.innerHTML = lv === 'detailed'
          ? '<b>상세 버전</b> — 작업 Flow 8~12단계, 단계별 4~6항목 이상. 위험 발생 원인과 대책 절차까지 담아 허가서 첨부·교육용으로 씁니다.'
          : '<b>간단 버전</b> — 작업 Flow 4~6단계, 단계별 핵심 2~3항목. TBM·일반작업처럼 한 장으로 보는 현장용입니다.';
      }
      paintBatchAnalyzeLabel();
    }

  function paintResultMode() {
    var lv = state.appliedLevel || state.detailLevel;
    var info = MODES[lv] || MODES.simple;
    var bar = $('modeBar');
    if (bar) {
      if (state.doc) { bar.classList.remove('hidden'); bar.classList.add('flex'); }
      else { bar.classList.add('hidden'); bar.classList.remove('flex'); }
    }
    var badge = $('modeBadge');
    if (badge) badge.textContent = info.chip;
    var txt = $('modeBarText');
    if (txt) txt.innerHTML = '지금 화면은 <b>' + info.name + '</b> 결과입니다. 입력한 정보·사진은 그대로 두고 반대 버전으로 다시 만들 수 있습니다.';
    var other = lv === 'simple' ? MODES.detailed : MODES.simple;
    var rb = $('btnRegenText');
    if (rb) rb.textContent = other.icon + ' ' + other.name + '으로 다시 생성';
    var pv = $('previewModeBadge');
    if (pv) {
      pv.textContent = info.chip;
      pv.classList.toggle('hidden', !state.doc);
    }
    var btn = $('btnRegen');
    if (btn) btn.disabled = !!state.busy;
  }

  function paintMode() {
    paintModeButtons();
    paintResultMode();
  }

  function setMode(level) {
    if (level !== 'simple' && level !== 'detailed') return;
    state.detailLevel = level;
    saveMode(level);
    paintMode();
  }

  /* 결과를 직접 고쳤는지 표시 (모드 전환 시 덮어쓰기 확인) */
  function markEdited() {
    state.dirty = true;
    var reviewed = $('chkReviewed');
    if (reviewed && reviewed.checked) { reviewed.checked = false; syncOutputButtons();
      if (state.batch && state.batch.active >= 0) { batchCaptureActive(); renderBatchResults(); } }
    if (!state.doc || !state.appliedLevel) return;
    var was = state.edited;
    state.edited = true;
    /* 저장된 문서를 고쳤다면 그 순간부터 화면 승인 띠·상단 승인 바도 「수정됨」이다 */
    if (!was && state.current && state.current.id) {
      try { window.dispatchEvent(new CustomEvent('jsa:doc-changed')); } catch (e) { /* ignore */ }
    }
  }

  /* 분석 중 버튼·취소 UI */
  function setAnalyzeBusyUI(on) {
    var btn = $('btnAnalyze');
    var label = $('btnAnalyzeText');
    var regenBtn = $('btnRegen');
    var cancelBtn = $('btnCancelAnalyze');
    if (btn) btn.disabled = !!on;
    if (regenBtn) regenBtn.disabled = !!on;
    if (cancelBtn) cancelBtn.classList.toggle('hidden', !on);
    if (on) { if (label) label.textContent = 'AI 초안 만드는 중…'; }
    else { paintBatchAnalyzeLabel(); }
  }

  /* 진행 중인 분석을 무효화 — 늦게 오는 응답은 요청 세대 불일치로 화면에 붙지 않는다 */
  function invalidateAnalysis(reason) {
    state.upReqGen++;   /* 업그레이드 요청도 같은 문서 세대 변경에 무효화한다 */
    if (state.upAbortCtl) { try { state.upAbortCtl.abort(); } catch (e) { /* ignore */ } state.upAbortCtl = null; }
    if (state.busyUpgrade) { state.busyUpgrade = false; try { var ub = $('btnUpgrade'); if (ub) ub.disabled = false; if ($('btnUpgradeText')) $('btnUpgradeText').textContent = '기존 JSA 진단·개선 실행'; } catch (e) { /* ignore */ } }
    if (!state.analyzing && !state.abortCtl && !state.busy) return;
    state.reqGen++;
    var ctl = state.abortCtl;
    state.abortCtl = null;
    state.analyzing = false;
    state.busy = false;
    if (ctl) { try { ctl.abort(); } catch (e) { /* ignore */ } }
    setAnalyzeBusyUI(false);
    if (reason) setStatus('<b>진행 중인 분석을 멈췄습니다.</b> ' + esc(reason), 'warn');
  }

  function cancelAnalyze() {
    if (!state.analyzing && !state.busy) return;
    var had = state.analyzing;
    state.reqGen++;
    var ctl = state.abortCtl; state.abortCtl = null;
    state.analyzing = false; state.busy = false;
    if (ctl) { try { ctl.abort(); } catch (e) { /* ignore */ } }
    setAnalyzeBusyUI(false);
    if (had) {
      setStatus('<b>분석을 취소했습니다.</b> 입력한 작업정보와 사진은 그대로 있습니다. ' +
        '<button type="button" data-analyze-retry="1" class="ml-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11.5px]">다시 시도</button>', 'warn');
      toast('분석을 취소했습니다 — 입력 내용은 그대로 있습니다.', 'warn');
    }
  }

  var lastAnalyzeOpts = null;
  function analyzeFailureHtml(msg, detail) {
    return '<b>AI 분석 요청이 실패했습니다.</b> ' + esc(msg || '') +
      (detail ? '<br><span class="text-[11px] opacity-70">(' + esc(detail) + ')</span>' : '') +
      '<br>편집 중이던 내용은 그대로 두었습니다. 네트워크·로그인 상태를 확인한 뒤 다시 시도해 주세요.' +
      '<div class="mt-2 flex flex-wrap items-center gap-2">' +
      '<button type="button" data-analyze-retry="1" class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11.5px]">다시 시도</button>' +
      '<span class="text-[11px] opacity-80">작업명·사진은 그대로 있습니다.</span></div>';
  }

  /* 반대 버전으로 다시 생성 — 입력정보·사진은 그대로 쓴다 */
  async function regenerate() {
    if (state.busy || !state.doc) return;
    var target = state.appliedLevel === 'simple' ? 'detailed' : 'simple';
    if (state.edited) {
      var go = window.confirm('작업 Flow·분석표에 직접 수정한 내용이 있습니다.\n' +
        MODES[target].name + ' 결과로 새로 만들면 그 수정 내용은 새 결과로 바뀝니다.\n계속할까요?');
      if (!go) return;
    }
    setMode(target);
    state.edited = false;
    await analyze({ newNumber: false, confirmed: true });
  }

  async function analyze(opts) {
    opts = opts || {};
    if (transitionGate.active) { toast('계정 전환 중에는 분석할 수 없습니다. 잠시 후 다시 시도해 주세요.', 'warn'); return; }
    if (state.busy || (window.JSAP45 && window.JSAP45.isVideoBusy && window.JSAP45.isVideoBusy())) return;
    if (byokBlockInfo()) { setStatus('<b>AI 요청을 잠시 막았습니다.</b> ' + esc(byokBlockNotice()), 'warn'); return; }
    var textOnly = !!opts.textOnly;
    /* 사진 2장 이상 + 「작업별 분리」를 골랐으면 사진마다 JSA를 1건씩 만든다 */
    if (!textOnly && state.batch.mode === 'perPhoto' && state.photos.length >= 2) {
      return batchAnalyzePhotos();
    }
    var level = state.detailLevel;
    var meta = readForm();
    var sendPhotos = textOnly ? [] : state.photos;
    var media = mediaBudget(sendPhotos);
    if (!media.ok) {
      setStatus('<b>첨부한 자료의 합계가 분석 한도를 넘습니다.</b> 사진은 그대로 있습니다. 여러 묶음으로 나눠 분석하세요. (자동 생략 없음)', 'err');
      toast('첨부 용량 초과 — 사진은 삭제하지 않았습니다.', 'err'); return;
    }
    if (textOnly && !meta.taskName) {
      /* 텍스트 대체는 충분한 입력(작업명)이 있어야 한다 */
      setStatus('<b>텍스트만으로 분석할 수 없습니다.</b> 사진은 보내지 않았습니다. 작업명을 입력하면 가려진 작업정보만으로 분석할 수 있습니다.', 'err');
      toast('작업명을 입력해야 사진 없이 텍스트만으로 분석할 수 있습니다.', 'err');
      if ($('fTaskName')) $('fTaskName').focus();
      return;
    }
    if (!meta.taskName && !sendPhotos.length) {
      toast('작업명을 입력하거나 사진을 1장 이상 올려 주세요.', 'err');
      $('fTaskName').focus();
      return;
    }
    /* SEC-06 FOLLOW-UP — 이미지 전송 직전 확인. 취소하면 이미지·요청을 보내지 않는다(fail-closed).
       R2 — 확인 창이 보여 준 이미지 묶음·내용 해시·가림 상태·공급자 경로·계정/문서 세대를 그 시점에 고정한다. */
    var imgSnap = sendPhotos.length ? imageSendSnapshot(sendPhotos) : null;
    var imgRoute0 = sendPhotos.length ? selectedRouteInfo() : null;
    var imgAcct0 = accountToken();
    var imgEpoch0 = state.docEpoch;
    if (sendPhotos.length && !confirmImageSend('새 JSA', sendPhotos)) {
      setStatus('<b>이미지 전송을 취소했습니다.</b> 사진·영상 프레임은 전송하지 않았습니다. ' +
        (meta.taskName
          ? '<button type="button" onclick="window.JSA && JSA.retryTextOnly && JSA.retryTextOnly()" class="ml-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11.5px]">사진 빼고 텍스트만으로 분석</button>'
          : '작업명을 입력하면 사진 없이 텍스트만으로 분석할 수 있습니다.'), 'warn');
      toast('이미지 전송을 취소했습니다 — 사진은 전송하지 않았습니다.', 'warn');
      return;
    }
    /* 저장하지 않은 직접 수정 내용을 새 AI 초안이 덮어쓰기 전에 명시적 확인 */
    if (state.doc && state.edited && !opts.confirmed) {
      var okGo = window.confirm('작업 Flow·분석표에 직접 수정한 내용이 있습니다.\n새 AI 초안을 만들면 이 수정 내용은 새 결과로 바뀝니다.\n계속할까요?');
      if (!okGo) return;
    }
    lastAnalyzeOpts = Object.assign({}, opts);

    state.busy = true;
    state.analyzing = true;
    var token = ++state.reqGen;
    var epoch = state.docEpoch;
    var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    state.abortCtl = ctl;
    setAnalyzeBusyUI(true);
    var preserveExisting = !!(state.doc && (state.edited || state.dirty));

    try {
      /* 새 사진·영상으로 만드는 새 JSA 는 항상 새 번호로 시작한다.
         (같은 문서를 다른 깊이로 다시 만드는 「다시 생성」은 opts.newNumber=false 로 번호를 지킨다) */
      if (opts.newNumber !== false) {
        await prepareNewDocNo();
        if (token !== state.reqGen || epoch !== state.docEpoch) return;
        meta = readForm();
      }
      if (!meta.docNo) { $('fDocNo').value = autoDocNo(); meta = readForm(); }

      /* SEC-06 FOLLOW-UP R2 — 동의 직후 await 사이에 계정·문서 세대·사진 내용·가림 상태가 바뀌면
         승인 범위 밖이므로 이미지를 보내지 않는다(같은 장수로 내용만 바뀐 경우 포함). */
      if (!textOnly) {
        if (imgSnap) {
          if (!accountStillValid(imgAcct0) || state.docEpoch !== imgEpoch0) {
            setStatus('<b>전송 동의 후 계정 또는 문서가 바뀌어 이미지 전송을 중단했습니다.</b> 사진은 전송하지 않았습니다. 같은 계정·문서에서 다시 시도해 주세요.', 'warn');
            toast('동의 후 계정·문서가 바뀌어 이미지 전송을 중단했습니다.', 'warn');
            return;
          }
          if (!imageSendSnapshotSame(imgSnap, state.photos)) {
            setStatus('<b>전송 동의 후 사진 내용·가림 상태가 바뀌어 이미지 전송을 중단했습니다.</b> 사진은 전송하지 않았습니다. 바뀐 내용으로 다시 시도해 주세요.', 'warn');
            toast('동의 후 사진이 바뀌어 이미지 전송을 중단했습니다.', 'warn');
            return;
          }
        } else if (state.photos.length) {
          setStatus('<b>전송 동의 없이 사진이 추가되어 전송을 중단했습니다.</b> 사진은 전송하지 않았습니다. 다시 시도해 주세요.', 'warn');
          toast('동의 없이 사진이 추가되어 전송을 중단했습니다.', 'warn');
          return;
        }
        sendPhotos = state.photos;
      }

      setStatus('<b>' + MODES[level].icon + ' ' + MODES[level].name + ' 초안을 만들고 있습니다.</b> ' +
        (textOnly ? '사진 없이 가려진 작업정보·텍스트만으로 ' : (sendPhotos.length ? '사진 ' + sendPhotos.length + '장과 ' : '')) +
        '작업정보를 분석합니다. 보통 ' + (level === 'detailed' ? '10~25' : '5~15') + '초 걸립니다. ' +
        '첫 모델이 늦으면 빠른 무료 모델을 함께 띄워 먼저 온 결과를 씁니다. 화면을 닫지 마세요.');

      /* ---- 전송 전 가림: 작업정보·사진 파일명을 브라우저에서 치환한 사본을 보낸다 ---- */
      var metaSent = maskMetaForSend(meta);
      var photosSent = sendPhotos.map(function (p) {
        return { name: maskNameForSend(p.name), mimeType: p.mimeType, data: p.b64 };
      });
      var maskedImgs = sendPhotos.filter(function (p) { return (p.regions || []).length; }).length;
      var videoOpts = videoPayload(sendPhotos);
      var imgConsent = imageConsentOf(sendPhotos);

      /* 요청 시작 시점: 전송 payload 와 같은 순간의 불변 경로 스냅샷을 캡처한다(응답 표시는 이 스냅샷만 사용) */
      var reqKp = keyPayload();
      var reqRoute = routeSnapshot(reqKp);
      /* R2 — 동의 후 AI 경로(무료↔BYOK·공급자·폴백 동의)가 바뀌었으면 보내지 않는다 */
      if (imgSnap && !routeSnapshotSame(imgRoute0, reqRoute)) {
        setStatus('<b>전송 동의 후 AI 경로가 바뀌어 이미지 전송을 중단했습니다.</b> 사진은 전송하지 않았습니다. 바뀐 경로로 다시 동의해 주세요.', 'warn');
        toast('동의 후 AI 경로가 바뀌어 전송을 중단했습니다.', 'warn');
        return;
      }
      var res = await fetch(CFG.api, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        body: JSON.stringify(Object.assign({
          detailLevel: level,
          meta: metaSent.meta,
          photos: photosSent,
          redaction: redactionNote([metaSent], maskedImgs),
          /* 평가 기법(빈도×강도·4M·체크리스트·표준 기준) — 기본 JSA 면 null */
          eval: (window.JSAEval && window.JSAEval.payload) ? window.JSAEval.payload() : null
        }, imgConsent ? { imageConsent: imgConsent } : {}, videoOpts, reqKp)),
        signal: ctl ? ctl.signal : undefined
      });
      var data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      /* 늦게 도착한 이전 요청(취소·새 문서·사진 교체·새 분석 시작)은 현재 화면에 붙이지 않는다 */
      if (token !== state.reqGen || epoch !== state.docEpoch) return;
      if (!data) throw new Error('서버 응답을 해석하지 못했습니다. (HTTP ' + res.status + ')');

      if (data.ok && data.result) {
        var got = (data.detailLevel === 'detailed' || data.detailLevel === 'simple') ? data.detailLevel : level;
        /* SEC-06 FIX-02 — 실제 전송 이미지 수(photosSent)를 정본으로 넘긴다.
           사진이 0장인 일반 텍스트 분석·파일 일괄도 textOnly(명시적 제외)와 구분 없이 text 근거로 기록한다. */
        var actualSent = data.usage && typeof data.usage.photos === 'number' ? data.usage.photos : photosSent.length;
        applyResult(restoreResult(data.result, metaSent.map), data, got, { textOnly: textOnly, photosSent: actualSent });
        var rows = (data.result.phases || []).reduce(function (n, p) { return n + ((p.rows || []).length); }, 0);
        var doneHtml = '<b>' + (data.usedUserKey ? '🔑 ' + esc(keyLabel(data.provider)) + '로 ' : '') +
          MODES[got].icon + ' ' + MODES[got].name + ' 분석 완료</b> · Flow ' + (data.result.flow || []).length + '단계 · 분석표 ' + rows + '행 · 모델 <span class="mono">' + esc(data.model || '') + '</span> · ' +
          Math.round((data.ms || 0) / 100) / 10 + '초' +
          (actualSent < photosSent.length ? ' · <b>부분 이미지 분석 '+actualSent+'/'+photosSent.length+'장</b>' : '') +
          (photosSent.length === 0 ? ' · <b>텍스트 기반 분석(사진 제외 · 근거: 입력정보 기반)</b>' : '') + ' · 아래에서 검토·수정하세요.';
        if (data.userKeyWarning) {
          doneHtml += '<div data-ai-user-key-warning="1" class="mt-2 rounded-lg bg-amber-100 border border-amber-300 px-2.5 py-2 text-[11.5px] leading-relaxed text-amber-900">⚠️ ' + esc(data.userKeyWarning) + '</div>';
        }
        doneHtml += routeStatusHtml(data, { withSource: true, routeInfo: reqRoute });
        setStatus(doneHtml, 'ok');
        toast(textOnly ? '사진 없이 텍스트만으로 ' + MODES[got].name + ' 초안이 준비되었습니다 — 각 행의 근거는 입력정보 기반입니다.'
          : (photosSent.length === 0 ? MODES[got].name + ' 초안이 준비되었습니다 — 사진 없이 입력정보만으로 만든 초안입니다.'
            : (data.usedUserKey ? keyLabel(data.provider) + '로 ' + MODES[got].name + ' 초안이 준비되었습니다.' : MODES[got].name + ' 초안이 준비되었습니다.')), data.userKeyWarning ? 'warn' : 'ok');
      } else if (data.error === 'privacy_image_blocked') {
        /* SEC-06 — 서버가 이미지 전송을 하드 차단(422). 텍스트 대체는 작업명(충분한 입력)이 있을 때 버튼(명시적 선택)으로만 안내한다. */
        setStatus('<b>사진·이미지는 외부 AI로 보낼 수 없습니다.</b> ' + esc(data.message || '') +
          '<div class="mt-2 flex flex-wrap items-center gap-2">' +
          (meta.taskName
            ? '<button type="button" onclick="window.JSA && JSA.retryTextOnly && JSA.retryTextOnly()" class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11.5px] transition">사진 빼고 가려진 작업정보만으로 분석</button>' +
              '<span class="text-[11px] opacity-80">작업명·작업개요 등 가려진 작업정보만으로 초안을 만듭니다(사진 제외).</span>'
            : '<span class="text-[11px] opacity-80">작업명을 입력하면 사진을 빼고 가려진 작업정보만으로 분석할 수 있습니다.</span>') +
          '</div>', 'warn');
        toast('앱 서버가 외부 AI 이미지 전송을 차단했습니다 — 텍스트만으로 다시 시도할 수 있습니다.', 'warn');
      } else if (data.error === 'privacy_blocked') {
        var plbl = privacyCodeLabels(data);
        setStatus('<b>개인정보가 있어 외부 AI로 보내지 않았습니다.</b> ' + esc(data.message || '') +
          (plbl ? '<div class="mt-1 text-[11px]">감지 유형: ' + esc(plbl) + '</div>' : '') +
          '<br>해당 내용을 지우거나 「전송 전 민감정보 가림」을 켠 뒤 다시 시도해 주세요.', 'err');
        toast('개인정보 감지 — 전송하지 않았습니다.', 'err');
      } else if (data.error === 'user_key_failed') {
        /* 폴백 꺼짐: 내 키가 실패한 사유를 그대로 알리고 키 설정으로 안내한다 */
        if (data.fallback && !preserveExisting) applyResult(data.fallback, { model: 'manual' }, level, { manual: true });
        setStatus('<b>🔑 ' + esc(keyLabel(data.provider)) + '로 분석하지 못했습니다.</b> ' + esc(data.message || '') +
          (data.detail ? '<div class="mt-1 text-[11px] opacity-70">(' + esc(data.detail) + ')</div>' : '') +
          failureDetailHtml(data, { routeInfo: reqRoute }) +
          '<div class="mt-2 flex flex-wrap items-center gap-2">' +
          '<button type="button" onclick="window.HSEBYOK && window.HSEBYOK.open()" class="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-bold text-[11.5px] transition">🔑 내 AI 키 설정 열기</button>' +
          '<button type="button" data-analyze-retry="1" class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11.5px]">다시 시도</button>' +
          '<span class="text-[11px] opacity-80">키를 고쳤거나 「키 삭제(기본 AI로 복귀)」를 누르면 사이트 기본 AI로 동작합니다. 또는 「사이트 기본 무료 AI」 경로를 선택하면 키를 삭제하지 않고도 바로 무료 AI로 분석합니다.</span></div>' +
          (preserveExisting ? '<br>편집 중이던 내용은 그대로 두었습니다.' : '<br>빈 양식으로 열어 두었습니다. 작업 내용·위험 요소·안전 대책을 직접 입력할 수도 있습니다.'), 'err');
        toast('🔑 내 키로 분석하지 못했습니다. 키를 확인해 주세요.', 'err');
      } else {
        if (data.fallback && !preserveExisting) applyResult(data.fallback, { model: 'manual' }, level, { manual: true });
        setStatus('<b>AI 분석 실패 — 초안을 받지 못했습니다.</b> ' + esc(data.message || '') +
          (data.detail ? '<br><span class="text-[11px] opacity-70">(' + esc(data.detail) + ')</span>' : '') +
          failureDetailHtml(data, { routeInfo: reqRoute }) +
          '<div class="mt-2 flex flex-wrap items-center gap-2"><button type="button" data-analyze-retry="1" class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11.5px]">다시 시도</button>' +
          '<span class="text-[11px] opacity-80">작업명·사진은 그대로 있습니다.</span></div>' +
          (preserveExisting ? '<br>편집 중이던 내용은 그대로 두었습니다.' : '<br>빈 양식으로 열어 두었습니다. 작업 내용·위험 요소·안전 대책을 직접 입력해 주세요.'), 'err');
        toast('AI 분석 실패 — 잠시 뒤 다시 시도하거나 직접 입력해 주세요.', 'err');
      }
    } catch (err) {
      /* 취소(AbortError) 또는 무효화된 요청은 오류로 표시하지 않는다 */
      if (err && (err.name === 'AbortError' || token !== state.reqGen || epoch !== state.docEpoch)) return;
      console.error(err);
      if (!state.doc) applyResult(null, { model: 'manual' }, level);
      setStatus(analyzeFailureHtml((err && err.message) ? err.message : ''), 'err');
      toast('AI 분석 실패 — 편집 내용은 보존했습니다. 다시 시도할 수 있습니다.', 'err');
    } finally {
      if (token === state.reqGen) {
        state.busy = false;
        state.analyzing = false;
        state.abortCtl = null;
        setAnalyzeBusyUI(false);
        paintMode();
      }
    }
  }
  /* AI 결과 → 화면·PDF·Excel 이 함께 쓰는 문서 객체.
     다건 일괄 생성(배치)도 같은 함수로 문서를 만들기 때문에 결과 모양이 100% 같다. */
  function docFromResult(meta, result) {
    var doc = {
      meta: meta || {},
      record: null,
      edited: false,
      flow: (result && result.flow && result.flow.length) ? result.flow.slice() : ['', '', ''],
      phases: PHASES.map(function (p) {
        var found = result && result.phases && result.phases.filter(function (x) { return x.phase === p; })[0];
        var rows = (found && found.rows && found.rows.length) ? found.rows.slice() : blankRows(1);
        rows.forEach(ensureRow);   /* AI 응답의 hazards 배열(복수 위험요소)을 편집 모양으로 */
        return { phase: p, rows: rows };
      })
    };
    return doc;
  }

  function applyResult(result, info, level, opts) {
    opts = opts || {};
    var textOnly = !!opts.textOnly;          /* 사용자가 「사진 빼고 텍스트만」을 명시적으로 고른 경우 */
    var manual = !!opts.manual;              /* AI 초안이 아닌 빈 양식(실패 폴백·직접 입력) */
    var hasDraft = !!result && !manual;
    /* 실제 전송 이미지 수가 정본 — 넘어오지 않으면 textOnly=0, 그 밖에는 모름('')으로 둔다(레거시/시험 훅) */
    var photosSent = (typeof opts.photosSent === 'number') ? Math.max(0, opts.photosSent) : (textOnly ? 0 : null);
    var basis = '';
    if (hasDraft) {
      if (typeof opts.basis === 'string') basis = normBasis(opts.basis);
      else if (photosSent != null) basis = basisForPhotos(photosSent);
      else if (textOnly) basis = 'text';
    }
    var meta = readForm();
    /* 새 사진·영상 분석 결과는 「새 문서」다 — 이전에 열어 둔 저장 문서의 id·상태·
       승인자/검토자·일시가 새 문서에 상속되지 않도록 지금 문서의 기록 스냅샷을 모두 비운다. */
    state.current = null;
    state.reference = null;
    state.riskDbRef = null;
    state.saveMode = 'insert';
    state.mediaRefs = [];
    state.saveKey = null;
    state.saveAttempt = null;
    state.saveConflict = null;
    hideSaveConflict();
    textOcrCancel('new_result');
    state.docEpoch++; resetThumbReview(true);          /* 새 결과 = 새 문서 세대 — 이전 세대 비동기 응답을 무효화 */
    state.dirty = true;
    var doc = docFromResult(meta, result);
    /* AI 가 제안한 개요·보호구·공구는 빈 칸만 채운다(사용자가 쓴 값 우선) */
    if (result) {
      if (result.summary && !$('fSummary').value.trim()) { $('fSummary').value = result.summary; doc.meta.taskSummary = result.summary; }
      if (result.ppe && result.ppe.length && !$('fPpe').value.trim()) { $('fPpe').value = result.ppe.join(', '); doc.meta.ppe = result.ppe.join(', '); }
      if (result.tools && result.tools.length && !$('fTools').value.trim()) { $('fTools').value = result.tools.join(', '); doc.meta.tools = result.tools.join(', '); }
      doc.meta = readForm();
    }
    state.doc = doc;
    try { if (window.JSAEval && window.JSAEval.ensure) window.JSAEval.ensure(doc); } catch (e) { /* ignore */ }
    state.appliedLevel = (level === 'detailed' || level === 'simple') ? level : state.detailLevel;
    state.edited = false;
    state.upgrade = null;      /* 새 AI 분석은 기존 JSA 업그레이드 결과를 대신한다 */
    /* SEC-06 — 무이미지(text) 초안이면 출력·결과에 그 사실과 텍스트 근거를 남기고,
       모든 행의 근거를 「입력정보 기반」으로 고정한다(사진 파일명 근거가 남지 않는다). */
    applyBasisToDoc(doc, basis);
    var aiObserved = (result && result.observed) || [];
    if (basis === 'text') aiObserved = sanitizeObservedForText(aiObserved);
    var obsStatus = (result && Array.isArray(result.observedStatus) && result.observedStatus.length === aiObserved.length)
      ? result.observedStatus.slice()
      : fallbackObservedStatus(aiObserved, basis);
    var obsLabels = (result && Array.isArray(result.observedLabels) && result.observedLabels.length === aiObserved.length)
      ? result.observedLabels.slice()
      : obsStatus.map(function (s) { return obsStatusLabel(s, ''); });
    var cov = (result && result.coverage) || (info && info.coverage) || null;
    state.ai = {
      model: (info && info.model) || '',
      ms: (info && info.ms) || 0,
      keyProvider: (info && info.usedUserKey) ? keyLabel(info.provider) : '',
      observed: aiObserved,
      observedStatus: obsStatus,
      observedLabels: obsLabels,
      needCheck: (result && result.needCheck) || [],
      limitations: (result && result.limitations) || [],
      evidenceSummary: (result && result.evidenceSummary) || null,
      coverage: cov,
      textOnly: textOnly,
      basis: basis,
      photosSent: photosSent,
      detailLevelRequested: (level === 'detailed' || level === 'simple') ? level : state.detailLevel,
      detailLevelResponse: (info && info.detailLevel) || level || ''
    };
    /* 저장·재열기·출력까지 같은 라벨·미확인 범위·부분 결과 표시를 이어 간다 */
    doc.analysisMeta = {
      observed: state.ai.observed.slice(), observedStatus: obsStatus.slice(), observedLabels: obsLabels.slice(),
      needCheck: state.ai.needCheck.slice(), limitations: state.ai.limitations.slice(),
      evidenceSummary: state.ai.evidenceSummary, coverage: cov
    };
    $('secResult').classList.remove('hidden');
    renderNotes();
    renderFlow();
    renderPhases();
    renderPreview();
    paintResultMode();
    if (state.photos.length) renderPhotoRefs([]);   /* 새 사진으로 다시 분석하면 저장된 참고 썸네일은 내린다 */
    paintSaveState();
    paintUpgradeBanner();
    paintRiskDbBanner();
    $('chkReviewed').checked = false;
    syncOutputButtons();
    /* 승인 바(jsa-p45)가 이전 문서의 상태를 들고 있지 않도록 즉시 다시 그린다 */
    try { window.dispatchEvent(new CustomEvent('jsa:doc-changed')); } catch (e) { /* ignore */ }
    /* 다건 목록이 열려 있으면 이 결과도 목록의 한 건으로 받아 둔다(다른 건을 덮어쓰지 않게) */
    batchAdoptCurrent();
    var sec = $('secResult');
    if (sec && typeof sec.scrollIntoView === 'function') sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ====================================================== 3) 검토·편집 UI */
  function renderNotes() {
    var box = $('aiNotes');
    var ai = state.ai || {};
    var doc = state.doc;
    /* SEC-06 FIX-02 — 사진 관찰 표시는 실제 사진을 보내 받은 초안(basis='photo')에만.
       HSE-JSA-FILE-AND-DETAILED-01 — observedStatus 가 unverifiable/inferred 인 항목은
       녹색 '사진에서 확인된 사실'로 표시하지 않는다. 라벨·미확인 범위·부분 결과를 함께 보여 준다. */
    var basis = normBasis(ai.basis) || normBasis(doc && doc.basis);
    var photoClaim = basis === 'photo';
    var hasTextBasis = basis === 'text';
    var meta = $('aiMeta');
    if (meta) {
      var lv = MODES[state.appliedLevel || state.detailLevel] || MODES.simple;
      var basisSuffix = hasTextBasis ? ' · 텍스트 기반(사진 제외)' : '';
      meta.textContent = ai.model
        ? ((ai.keyProvider ? '🔑 ' + ai.keyProvider + ' · ' : '') + 'AI 초안 · ' + lv.icon + ' ' + lv.name + ' · ' + ai.model + (ai.ms ? ' · ' + (Math.round(ai.ms / 100) / 10) + '초' : '') + basisSuffix)
        : (state.riskDbRef
            ? ((state.riskDbRef.unapprovedDraft ? '미승인 검토 전용 초안' : '참고자료') + ' · ' + lv.icon + ' ' + lv.name + ' · 현장 확인·승인 필요(HOLD)' + basisSuffix)
            : (state.reference
                ? ('참고본 · ' + lv.icon + ' ' + lv.name + ' · 원본 ' + (state.reference.docNo || '') + ' Rev ' + (state.reference.rev == null ? 0 : state.reference.rev) + basisSuffix)
                : (state.current
                    ? ((state.current.meta.docNo || '') + ' Rev ' + ((state.current.meta.rev) || 0) + ' · ' + lv.icon + ' ' + lv.name + ' 저장본' + basisSuffix)
                    : ('직접 입력 모드 · ' + lv.icon + ' ' + lv.name))));
    }
    var obs = ai.observed || [], need = ai.needCheck || [], lims = ai.limitations || [];
    var statuses = Array.isArray(ai.observedStatus) && ai.observedStatus.length === obs.length ? ai.observedStatus : obs.map(function () { return 'unknown'; });
    var labels = Array.isArray(ai.observedLabels) && ai.observedLabels.length === obs.length ? ai.observedLabels : statuses.map(function (s) { return obsStatusLabel(s, ''); });
    var cov = ai.coverage || (doc && doc.analysisMeta && doc.analysisMeta.coverage) || null;
    var basisBox = hasTextBasis
      ? '<div class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11.5px] leading-relaxed text-slate-700"><b>텍스트 기반 분석(사진 제외)</b> · ' +
        (ai.textOnly ? '사진·이미지는 전송하지 않았고 입력한 작업정보(텍스트)만으로 AI가 초안을 만들었습니다.' : '사진·이미지가 전송되지 않아 입력한 작업정보(텍스트)만으로 AI가 초안을 만들었습니다.') +
        ' 각 행의 근거는 「입력정보 기반」이며, 사용자가 직접 입력한 작업정보와 AI가 추론한 항목(현장 확인 필요)은 구분해 검토해야 합니다.</div>'
      : '';
    var covBox = '';
    if (cov && cov.status === 'partial') {
      covBox = '<div class="jsa-coverage-box rounded-xl border border-amber-300 bg-amber-50 p-3 text-[11.5px] leading-relaxed text-amber-900" data-coverage-status="partial">' +
        '<p class="font-bold">⚠ ' + esc(cov.label || '부분 결과 · 누락 가능') + '</p>' +
        '<ul class="mt-1 space-y-0.5">' + (cov.reasons || []).map(function (r) { return '<li>· ' + esc(r) + '</li>'; }).join('') + '</ul>' +
        '<p class="mt-1">빠진 위험이 있을 수 있습니다 — <b>상세 보완을 다시 요청</b>하거나 현장에서 확인 항목을 점검해 주세요. 자동으로 반복 호출하지 않습니다.</p>' +
        '<button type="button" data-coverage-supplement="1" class="mt-1.5 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px]">상세 버전으로 한 번 더 보완</button></div>';
    } else if (cov && cov.status === 'short_simple') {
      covBox = '<div class="jsa-coverage-box rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11.5px] leading-relaxed text-slate-700" data-coverage-status="short_simple"><b>' + esc(cov.label || '단순 작업 — 근거와 미확인 범위 명시') + '</b> · ' + esc(cov.notice || '') + '</div>';
    }
    var obsObserved = [], obsInferred = [], obsUnver = [], obsUnknown = [];
    obs.forEach(function (t, i) {
      var st = statuses[i] || 'unknown';
      var lb = labels[i] || obsStatusLabel(st, '');
      var item = '<li data-obs-status="' + esc(st) + '"><span class="chip mr-1 ' + (st === 'observed' ? 'bg-emerald-100 text-emerald-800 border-emerald-300' : (st === 'inferred' ? 'bg-amber-100 text-amber-900 border-amber-300' : 'bg-slate-100 text-slate-600 border-slate-300')) + '">' + esc(lb) + '</span>· ' + esc(t) + '</li>';
      if (st === 'observed') obsObserved.push(item);
      else if (st === 'inferred') obsInferred.push(item);
      else if (st === 'unverifiable') obsUnver.push(item);
      else obsUnknown.push(item);
    });
    if (!obs.length && !need.length && !lims.length && !basisBox && !covBox) { box.innerHTML = ''; return; }
    function list(title, items, tone, icon, attr) {
      if (!items.length) return '';
      return '<div class="rounded-xl border ' + tone + ' p-3"' + (attr || '') + '>' +
        '<p class="text-[11.5px] font-bold mb-1">' + icon + ' ' + title + '</p>' +
        '<ul class="text-[11.5px] leading-relaxed space-y-0.5">' + items.join('') + '</ul></div>';
    }
    function plain(items) { return items.map(function (x) { return '<li>· ' + esc(x) + '</li>'; }); }
    box.innerHTML = covBox + basisBox +
      (photoClaim ? list('사진에서 확인된 사실', obsObserved, 'bg-emerald-50 border-emerald-200 text-emerald-900', '✔', ' data-obs-group="observed"') : '') +
      list('AI 추론 — 현장 확인 필요', obsInferred, 'bg-amber-50 border-amber-200 text-amber-900', '?', ' data-obs-group="inferred"') +
      list('확인 불가 항목 (전송된 이미지와 연결되지 않았거나 전송되지 않은 근거)', obsUnver, 'bg-slate-50 border-slate-300 text-slate-700', '×', ' data-obs-group="unverifiable"') +
      list('구분 정보 없는 이전 결과 — 현장 확인 필요', obsUnknown, 'bg-slate-50 border-slate-200 text-slate-600', '–', ' data-obs-group="unknown"') +
      list('현장에서 추가 확인 필요', plain(need), 'bg-amber-50 border-amber-200 text-amber-900', '!', ' data-obs-group="needCheck"') +
      list('분석 한계·미확인 사유', plain(lims), 'bg-slate-50 border-slate-200 text-slate-700', 'i', ' data-obs-group="limitations"');
  }
  /* 부분 결과에서 사용자가 직접 누르는 1회 보완 — 자동 반복 호출 없음 */
  function supplementCoverageFromUi() {
    if (state.busy) { toast('분석이 진행 중입니다. 끝난 뒤 다시 시도해 주세요.', 'warn'); return; }
    if (state.detailLevel !== 'detailed') setMode('detailed');
    analyze({ confirmed: true, newNumber: false });
  }

  function renderFlow() {
    var box = $('flowEditor');
    var doc = state.doc;
    if (!doc) { box.innerHTML = ''; return; }
    if (!doc.flow.length) doc.flow.push('');
    box.innerHTML = doc.flow.map(function (line, i) {
      return '<div class="flex items-center gap-1.5">' +
        '<span class="w-6 text-[11px] font-bold text-slate-400 mono text-right">' + (i + 1) + '</span>' +
        '<input type="text" data-flow="' + i + '" value="' + esc(line) + '" class="fld" placeholder="예: 설비 정지 및 에너지원 차단(LOTO)">' +
        '<button type="button" data-flow-up="' + i + '" class="w-7 h-7 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 text-[12px] shrink-0" aria-label="위로">↑</button>' +
        '<button type="button" data-flow-down="' + i + '" class="w-7 h-7 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 text-[12px] shrink-0" aria-label="아래로">↓</button>' +
        '<button type="button" data-flow-del="' + i + '" class="w-7 h-7 rounded-lg border border-slate-200 text-rose-500 hover:bg-rose-50 text-[13px] shrink-0" aria-label="삭제">×</button>' +
      '</div>';
    }).join('');

    box.querySelectorAll('[data-flow]').forEach(function (inp) {
      inp.addEventListener('input', function () {
        state.doc.flow[Number(inp.getAttribute('data-flow'))] = inp.value;
        markEdited();
        schedulePreview();
      });
    });
    box.querySelectorAll('[data-flow-up]').forEach(function (b) {
      b.addEventListener('click', function () { move(state.doc.flow, Number(b.getAttribute('data-flow-up')), -1); markEdited(); renderFlow(); schedulePreview(); });
    });
    box.querySelectorAll('[data-flow-down]').forEach(function (b) {
      b.addEventListener('click', function () { move(state.doc.flow, Number(b.getAttribute('data-flow-down')), 1); markEdited(); renderFlow(); schedulePreview(); });
    });
    box.querySelectorAll('[data-flow-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var i = Number(b.getAttribute('data-flow-del'));
        state.doc.flow.splice(i, 1);
        if (!state.doc.flow.length) state.doc.flow.push('');
        markEdited(); renderFlow(); schedulePreview();
      });
    });
  }

  function move(arr, i, dir) {
    var j = i + dir;
    if (j < 0 || j >= arr.length) return;
    var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }

  /* 위험 입력이 있는 쌍만 집계한다. 빈 편집 칸과 대책만 입력된 미완성 쌍은
     위험 개수에 포함하지 않고, 대책만 있는 쌍은 별도로 표시한다. */
  function rowHazardStats(row) {
    var pairs = row && Array.isArray(row.hazards) ? row.hazards : (row ? [row] : []);
    return pairs.reduce(function (sum, pair) {
      if (!pair) return sum;
      if (trim(pair.hazard)) sum.hazards++;
      else if (trim(pair.measure)) sum.measureOnly++;
      return sum;
    }, { hazards: 0, measureOnly: 0 });
  }
  function phaseHazardStats(phase) {
    return (phase && phase.rows || []).reduce(function (sum, row) {
      var stats = rowHazardStats(row);
      sum.hazards += stats.hazards;
      sum.measureOnly += stats.measureOnly;
      return sum;
    }, { hazards: 0, measureOnly: 0 });
  }
  function rowHazardLabel(row, ri) {
    var stats = rowHazardStats(row);
    return '행 ' + (ri + 1) + ' · 위험요소 ' + stats.hazards + '개' +
      (stats.measureOnly ? ' · 대책만 ' + stats.measureOnly + '쌍 (위험 미입력)' : '');
  }
  function phaseHazardLabel(phase) {
    var stats = phaseHazardStats(phase);
    return phase.phase + ' · 위험 ' + stats.hazards + '개' +
      (stats.measureOnly ? ' · 대책만 ' + stats.measureOnly + '쌍' : '') + ' ↓';
  }
  /* 입력 중에는 기존 DOM의 표시 문구만 갱신해 textarea·포커스·선택영역을 유지한다. */
  function updateHazardCounts(pi, ri) {
    var phase = state.doc && state.doc.phases[pi];
    if (!phase || !phase.rows[ri]) return;
    var box = $('phaseEditors'), nav = $('phaseNav');
    var rowLabel = box && box.querySelector('[data-hazard-row-count="' + pi + ':' + ri + '"]');
    var phaseLabel = nav && nav.querySelector('[data-hazard-phase-count="' + pi + '"]');
    if (rowLabel) rowLabel.textContent = rowHazardLabel(phase.rows[ri], ri);
    if (phaseLabel) phaseLabel.textContent = phaseHazardLabel(phase);
  }

  /* 편집 카드의 글자 입력칸(textarea)이 내용만큼 늘어나도록 높이를 맞춘다.
     PC 3열에서 위험 요소·예방대책이 고정 rows 높이에 잘려 보이던 문제를 막는다. */
  function autosizeField(el) {
    if (!el || el.tagName !== 'TEXTAREA') return;
    try {
      el.style.height = 'auto';
      el.style.overflowY = 'hidden';
      el.style.height = Math.max(0, el.scrollHeight + 2) + 'px';
    } catch (e) { /* ignore */ }
  }
  function autosizeFields(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('textarea.fld').forEach(autosizeField);
  }

  function renderPhases() {
    var box = $('phaseEditors');
    var doc = state.doc;
    var nav = $('phaseNav');
    if (!doc) { box.innerHTML = ''; if (nav) nav.innerHTML = ''; return; }
    if (nav) nav.innerHTML = doc.phases.map(function(ph, pi){
      return '<a href="#phaseEditor'+pi+'" data-hazard-phase-count="'+pi+'" class="px-2 py-1.5 rounded-lg border border-slate-300 text-[11px] font-bold text-slate-700">'+esc(phaseHazardLabel(ph))+'</a>';
    }).join('');
    box.innerHTML = doc.phases.map(function (ph, pi) {
      var rows = ph.rows.map(function (r, ri) {
        ensureRow(r);
        /* 한 작업 내용 안의 위험 요소·안전 대책 쌍 — 상세 버전은 여러 쌍을 담는다 */
        var pairs = r.hazards.map(function (hz, hi) {
          var canDel = r.hazards.length > 1;
          return '<div class="rounded-lg border border-slate-200 bg-white px-2 py-1.5">' +
            '<div class="flex items-center justify-between mb-1">' +
              '<span class="text-[10px] font-bold text-slate-500 mono">' +
                (r.hazards.length > 1 ? '위험요소·대책 ' + (hi + 1) : '① 위험 요소 · 안전 대책') + '</span>' +
              (canDel
                ? '<button type="button" data-hz-del="' + pi + ':' + ri + ':' + hi + '" title="이 위험요소·대책 쌍 삭제" class="w-5 h-5 rounded border border-slate-200 text-rose-500 hover:bg-rose-50 text-[11px] leading-none">×</button>'
                : '') +
            '</div>' +
            '<div class="grid md:grid-cols-2 gap-1.5">' +
              '<div><label class="lbl">위험 요소</label><textarea rows="2" data-cell="' + pi + ':' + ri + ':hz:' + hi + ':hazard" class="fld" placeholder="이 작업에서 생길 수 있는 위험">' + esc(hz.hazard) + '</textarea></div>' +
              '<div><label class="lbl">예방대책 (복수 가능)</label><textarea rows="4" data-cell="' + pi + ':' + ri + ':hz:' + hi + ':measure" class="fld" placeholder="1. 제거·대체 대책&#10;2. 공학적 대책&#10;3. 관리적 대책·보호구 (해당되는 항목)">' + esc(hz.measure) + '</textarea><button type="button" data-measure-add="' + pi + ':' + ri + ':' + hi + '" class="mt-1 px-2 py-1 rounded-lg border border-slate-300 text-[11px] font-bold text-slate-700">＋ 예방대책 추가</button></div>' +
            '</div>' +
          '</div>';
        }).join('');
        return '<div class="rounded-xl border border-slate-200 p-2.5 bg-white">' +
          '<div class="flex items-center justify-between mb-1.5">' +
            '<span data-hazard-row-count="' + pi + ':' + ri + '" class="text-[10.5px] font-bold text-slate-400 mono">' + esc(rowHazardLabel(r, ri)) + '</span>' +
            '<div class="flex items-center gap-1">' +
              '<button type="button" data-row-up="' + pi + ':' + ri + '" class="w-6 h-6 rounded border border-slate-200 text-slate-500 hover:bg-slate-100 text-[11px]">↑</button>' +
              '<button type="button" data-row-down="' + pi + ':' + ri + '" class="w-6 h-6 rounded border border-slate-200 text-slate-500 hover:bg-slate-100 text-[11px]">↓</button>' +
              '<button type="button" data-row-del="' + pi + ':' + ri + '" title="이 행 삭제" class="w-6 h-6 rounded border border-slate-200 text-rose-500 hover:bg-rose-50 text-[12px]">×</button>' +
            '</div>' +
          '</div>' +
          '<div><label class="lbl">작업 내용</label><textarea rows="2" data-cell="' + pi + ':' + ri + ':task" class="fld" placeholder="이 단계에서 실제로 하는 일">' + esc(r.task) + '</textarea></div>' +
          '<div class="mt-1.5 space-y-1.5">' + pairs + '</div>' +
          '<div class="mt-1.5 flex items-center justify-between gap-2">' +
            '<button type="button" data-hz-add="' + pi + ':' + ri + '" class="px-2 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 text-[10.5px] font-bold hover:bg-amber-100">＋ 위험요소·안전대책 추가</button>' +
            '<span class="text-[10px] text-slate-400">한 작업의 위험을 각각 추가하고, 각 위험에 예방대책을 여러 개 적습니다</span>' +
          '</div>' +
          '<div class="mt-1.5"><label class="lbl">근거 (사진 파일명 · 입력정보 기반)</label>' +
            '<input type="text" data-cell="' + pi + ':' + ri + ':evidence" value="' + esc(r.evidence) + '" class="fld" placeholder="예: IMG_1.jpg"></div>' +
        '</div>';
      }).join('');

      return '<div id="phaseEditor' + pi + '" class="rounded-2xl border border-slate-200 overflow-hidden">' +
        '<div class="px-3 py-2 bg-navy-900 text-white flex items-center justify-between">' +
          '<h4 class="text-[12.5px] font-bold">' + esc(ph.phase) + '</h4>' +
          '<button type="button" data-phase-add="' + pi + '" class="text-[11px] font-bold text-amber-300 hover:text-amber-200">+ 행 추가</button>' +
        '</div>' +
        '<div class="p-2.5 space-y-2 bg-slate-50">' + rows + '</div>' +
      '</div>';
    }).join('');

    autosizeFields(box);

    box.querySelectorAll('[data-cell]').forEach(function (el) {
      el.addEventListener('input', function () {
        autosizeField(el);
        var p = el.getAttribute('data-cell').split(':');
        var row = state.doc.phases[Number(p[0])].rows[Number(p[1])];
        ensureRow(row);
        if (p[2] === 'hz') {
          var pair = row.hazards[Number(p[3])];
          if (pair) pair[p[4]] = el.value;
          ensureRow(row);
          updateHazardCounts(Number(p[0]), Number(p[1]));
        } else {
          row[p[2]] = el.value;
        }
        markEdited();
        schedulePreview();
      });
    });
    box.querySelectorAll('[data-measure-add]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-measure-add').split(':');
        var row = state.doc.phases[Number(p[0])].rows[Number(p[1])];
        ensureRow(row);
        var pair = row.hazards[Number(p[2])];
        if (!pair) return;
        var cell = box.querySelector('[data-cell="' + p[0] + ':' + p[1] + ':hz:' + p[2] + ':measure"]');
        if (!cell) return;
        var value = (cell.value || '').trimEnd();
        var next = value ? value.split(/\r?\n/).filter(function (line) { return !!line.trim(); }).length + 1 : 1;
        cell.value = (value ? value + '\n' : '') + next + '. ';
        pair.measure = cell.value;
        autosizeField(cell);
        ensureRow(row); updateHazardCounts(Number(p[0]), Number(p[1])); markEdited(); schedulePreview();
        if (cell.focus) cell.focus();
        if (cell.setSelectionRange) cell.setSelectionRange(cell.value.length, cell.value.length);
      });
    });
    box.querySelectorAll('[data-hz-add]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-hz-add').split(':');
        var row = state.doc.phases[Number(p[0])].rows[Number(p[1])];
        ensureRow(row);
        row.hazards.push({ hazard: '', measure: '' });
        markEdited(); renderPhases(); schedulePreview();
        /* 새로 생긴 쌍의 위험 요소 칸으로 바로 이동 */
        var want = p[0] + ':' + p[1] + ':hz:' + (row.hazards.length - 1) + ':hazard';
        var next = box.querySelector('[data-cell="' + want + '"]');
        if (next && next.focus) { try { next.focus(); } catch (e) { /* ignore */ } }
      });
    });
    box.querySelectorAll('[data-hz-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-hz-del').split(':');
        var row = state.doc.phases[Number(p[0])].rows[Number(p[1])];
        ensureRow(row);
        if (row.hazards.length < 2) return;
        row.hazards.splice(Number(p[2]), 1);
        ensureRow(row);
        markEdited(); renderPhases(); schedulePreview();
      });
    });
    box.querySelectorAll('[data-phase-add]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.doc.phases[Number(b.getAttribute('data-phase-add'))].rows.push(blankRow());
        markEdited(); renderPhases(); schedulePreview();
      });
    });
    box.querySelectorAll('[data-row-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-row-del').split(':');
        var ph = state.doc.phases[Number(p[0])];
        ph.rows.splice(Number(p[1]), 1);
        if (!ph.rows.length) ph.rows.push(blankRow());
        markEdited(); renderPhases(); schedulePreview();
      });
    });
    box.querySelectorAll('[data-row-up]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-row-up').split(':');
        move(state.doc.phases[Number(p[0])].rows, Number(p[1]), -1);
        markEdited(); renderPhases(); schedulePreview();
      });
    });
    box.querySelectorAll('[data-row-down]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-row-down').split(':');
        move(state.doc.phases[Number(p[0])].rows, Number(p[1]), 1);
        markEdited(); renderPhases(); schedulePreview();
      });
    });
  }

  /* ------------------------------------------------ 문서 수집(단일 소스) */
  /* 저장 레코드 → 승인 띠용 스냅샷. doc.record 에 실어 두면 PDF·인쇄가
     지금 편집 중인 상태가 아니라 그 문서의 상태를 쓴다. */
  function recStamp(rec) {
    if (!rec || !rec.id) return null;
    var wf = (rec.workflow && typeof rec.workflow === 'object' && !Array.isArray(rec.workflow)) ? rec.workflow : {};
    return {
      id: rec.id,
      status: rec.status || 'draft',
      workflow: JSON.parse(JSON.stringify(wf))
    };
  }

  function currentDoc() {
    var doc = state.doc || blankDoc();
    doc.meta = readForm();
    try { doc.evalMethod = evalMethodSnapshot(); } catch (e) { /* ignore */ }
    doc.record = recStamp(state.current);
    /* 저장된 문서를 고친 뒤 아직 저장하지 않았는지 — 승인 띠(화면·PDF·인쇄본)가 참고한다 */
    doc.edited = !!(state.edited && state.current && state.current.id);
    return doc;
  }
  JSA.currentDoc = function () { return JSON.parse(JSON.stringify(currentDoc())); };

  /* 항목별 값 계산 — 화면·인쇄·Excel 이 모두 이 함수를 쓴다 */
  function itemValues(doc) {
    var m = doc.meta || {};
    var v = {};
    var site = trim(m.site), proc = trim(m.process);
    v.process = site && proc ? site + ' · ' + proc : (site || proc);
    v.taskName = trim(m.taskName);
    v.summary = trim(m.taskSummary);
    var extras = [];
    var line1 = [];
    if (m.date) line1.push('작업일자: ' + m.date);
    if (m.dept) line1.push('작업부서: ' + m.dept);
    if (m.owner) line1.push('작업책임자: ' + m.owner);
    if (m.crew) line1.push('참여인원: ' + m.crew);
    if (line1.length) extras.push(line1.join('   '));
    var line2 = [];
    if (m.equipment) line2.push('설비·기계장치: ' + m.equipment);
    if (m.permit) line2.push('작업허가서: ' + m.permit);
    if (line2.length) extras.push(line2.join('   '));
    if (m.notes) extras.push('특이사항: ' + m.notes);
    /* 위험성평가 법정 기록(실시·참여·공유·3년 보존) — 입력된 항목만 줄로 붙인다 */
    raLines(m).forEach(function (l) { extras.push(l); });
    if (extras.length) v.summary = (v.summary ? v.summary + '\n\n' : '') + extras.join('\n');
    v.ppe = trim(m.ppe);
    v.tools = trim(m.tools);
    v.flow = (doc.flow || []).filter(function (s) { return trim(s); }).map(function (s, i) {
      var t = trim(s);
      return /^\(?\d+[.)]/.test(t) ? t : (i + 1) + '. ' + t;
    }).join('\n');
    return v;
  }
  JSA.itemValues = itemValues;

  function rowText(r, withEvidence) {
    return {
      task: trim(r.task),
      hazard: trim(r.hazard),
      measure: trim(r.measure),
      evidence: trim(r.evidence || '')
    };
  }

  /* --------------------------------------- 출력 공통 표기 (리뷰 2·4)
     평가값·재검토 라벨과 근거 상태(관측/추론/확인 불가)를 PDF·인쇄 HTML·Excel
     모두 같은 문구로 적는다. */
  /* [2026-12-29 릴리 R7 · 민기님 P0] 선택한 평가 기법만 출력한다 — 문서에 저장된 기법 스냅샷을 우선 쓰고,
     없으면 지금 고른 기법(기본 JSA)을 쓴다. JSA(기본)에는 점수 메모를 붙이지 않는다. */
  function evalMethodOf(doc) {
    if (doc && doc.evalMethod && doc.evalMethod.kind) return doc.evalMethod;
    if (doc && doc.analysisMeta && doc.analysisMeta.evalMethod && doc.analysisMeta.evalMethod.kind) return doc.analysisMeta.evalMethod;
    try {
      if (window.JSAEval && window.JSAEval.kind) {
        var k = window.JSAEval.kind();
        if (k && k !== 'jsa') {
          var rr = (window.JSAEval.rules && window.JSAEval.rules()) || {};
          return { kind: k, name: rr.name || '' };
        }
      }
    } catch (e) { /* ignore */ }
    return { kind: 'jsa', name: '' };
  }
  function methodKindOf(doc) { return evalMethodOf(doc).kind || 'jsa'; }
  function methodTitleOf(doc) {
    var m = evalMethodOf(doc), k = m.kind || 'jsa';
    if (k === 'freq_sev') return '위험성평가 (빈도×강도법)';
    if (k === 'checklist') return '위험성평가 (체크리스트법)';
    if (k === 'level3') return '위험성평가 (3단계 판단법)';
    if (k === 'fourm') return '위험성평가 (4M 기법)';
    if (k === 'custom') return '위험성평가 (' + (trim(m.name) || '회사 기준') + ')';
    return '위험성평가 (JSA)';
  }
  function evalMethodSnapshot() {
    try {
      if (window.JSAEval && window.JSAEval.kind) {
        var k = window.JSAEval.kind();
        if (k && k !== 'jsa') {
          var r = (window.JSAEval.rules && window.JSAEval.rules()) || null;
          return { kind: k, name: (r && r.name) || '', rules: r, version: '2026-12-29-r7' };
        }
      }
    } catch (e) { /* ignore */ }
    return { kind: 'jsa', name: 'JSA', version: '2026-12-29-r7' };
  }
  /* 저장본을 그 기법 기준으로 그릴 때만 잠깐 규칙을 바꿔 끼운다 — 지금 편집 중인 기법 설정은 되돌린다. */
  function withEvalMethod(doc, fn) {
    var evM = evalMethodOf(doc);
    var st = (window.JSAEval && window.JSAEval.state) || null;
    if (!st || !evM || evM.kind === 'jsa') return fn();
    var prevK = st.kind, prevR = st.rules, swap = false;
    if ((prevK !== evM.kind || !prevR) && evM.rules) { st.kind = evM.kind; st.rules = evM.rules; swap = true; }
    try { return fn(); } finally { if (swap) { st.kind = prevK; st.rules = prevR; } }
  }
  /* 저장본을 열면 그 문서가 만들어진 기법으로 편집 기법 선택을 맞춘다(문서 스키마 고정). */
  function applyDocEvalMethod(doc) {
    var evM = doc && doc.evalMethod;
    if (!evM || !evM.kind) return;
    try {
      if (!window.JSAEval || !window.JSAEval.setKind) return;
      window.JSAEval.setKind(evM.kind === 'jsa' ? 'jsa' : evM.kind, { quiet: true, rules: (evM.kind !== 'jsa' && evM.rules) ? evM.rules : undefined });
    } catch (e) { /* ignore */ }
  }
  /* 평가 항목 중 선택 기법에 속하는 것만 — 기법에 없는 값은 출력하지 않는다(내부 보존만). */
  function evalNoteOf(hz, kind) {
    if (!hz) return '';
    var k = kind || 'jsa';
    if (k === 'jsa') return '';   /* 기본 JSA = 작업·위험·대책만 */
    var parts = [];
    var fs = [];
    if (k === 'checklist') {
      if (trim(hz.check)) parts.push('판정 ' + trim(hz.check));
    } else if (k === 'level3') {
      if (trim(hz.grade)) parts.push('등급 ' + trim(hz.grade));
    } else {
      if (trim(hz.freq)) fs.push('빈도 ' + trim(hz.freq));
      if (trim(hz.sev)) fs.push('강도 ' + trim(hz.sev));
      if (trim(hz.score)) fs.push('위험도 ' + trim(hz.score));
      if (trim(hz.grade)) fs.push('등급 ' + trim(hz.grade));
      if (fs.length) parts.push('[평가] ' + fs.join(' · '));
      if (trim(hz.residual)) parts.push('잔여위험 ' + trim(hz.residual));
    }
    if (trim(hz.reviewRequired)) {
      var aiOrig = [trim(hz.aiScore) ? '위험도 ' + trim(hz.aiScore) : '', trim(hz.aiGrade) ? '등급 ' + trim(hz.aiGrade) : ''].filter(Boolean).join(' · ');
      parts.push('재검토: ' + (trim(hz.reviewLabel) || '재검토 필요') + (aiOrig ? ' (AI 원래값 ' + aiOrig + ')' : '') + (trim(hz.manualBasis) ? ' — 근거: ' + trim(hz.manualBasis) : ''));
    }
    if (trim(hz.evalPending)) parts.push('계산 보류: ' + trim(hz.evalPending));
    if ((trim(hz.manualScore) || trim(hz.manualGrade)) && !trim(hz.reviewRequired)) {
      parts.push('수동 판단 ' + [trim(hz.manualScore), trim(hz.manualGrade)].filter(Boolean).join('/') + (trim(hz.manualBasis) ? ' — 근거: ' + trim(hz.manualBasis) : ''));
    }
    return parts.join(' ');
  }
  function hazardOutText(hz, kind) {
    var base = trim(hz && hz.hazard);
    var note = evalNoteOf(hz, kind);
    return base + (note ? (base ? '\n' : '') + note : '');
  }
  function evidenceLabelOf(r) {
    var st = trim(r && r.evidenceStatus);
    if (st === 'observed') return trim(r && r.evidenceLabel) || '관측';
    if (st === 'inferred') return trim(r && r.evidenceLabel) || '추론';
    if (st === 'unverifiable') return trim(r && r.evidenceLabel) || '확인 불가';
    return '';
  }
  function evidenceDisplay(r) {
    var ev = trim(r && r.evidence);
    var lb = evidenceLabelOf(r);
    var raw = trim(r && r.evidenceRaw);
    if (!ev) return { text: '', label: lb, raw: raw };
    return { text: lb ? ('[' + lb + '] ' + ev) : ev, label: lb, raw: raw };
  }
  function docNoteLines(doc) {
    var out = [];
    /* 내보내기 대상 문서의 분석 상태만 사용 — 다른 문서의 최근 AI 상태를 섞지 않는다. */
    var am = doc && doc.analysisMeta;
    var ai = (!am && doc === state.doc) ? (state.ai || {}) : {};
    am = am || ai;
    var cov = am.coverage || null;
    if (cov && cov.status === 'partial') out.push('⚠ 부분 결과 · 누락 가능 — ' + ((cov.reasons || []).join('; ') || cov.notice || ''));
    else if (cov && cov.status === 'short_simple') out.push(cov.notice || cov.label || '단순 작업 — 근거와 미확인 범위 명시');
    var lims = am.limitations || [];
    (lims || []).forEach(function (x) { if (x) out.push(String(x)); });
    return out.filter(function (x, i) { return out.indexOf(x) === i; });
  }

  /* ================================================= 4) 표준 양식 렌더러 */
  function colgroup() {
    return '<colgroup>' + COLS.map(function (c) {
      return '<col style="width:' + (c.px / TOTAL_PX * 100).toFixed(3) + '%">';
    }).join('') + '</colgroup>';
  }

  /* 상단(1~21행): 제목·메타·작업명·기본정보 6항목 */
  function headerTableHtml(doc, pageText) {
    var v = itemValues(doc);
    var m = doc.meta || {};
    var h = [];
    h.push('<table class="jsa-sheet">' + colgroup());
    /* 1~2행: 제목 + Date / Doc. No. */
    h.push('<tr>' +
      '<td class="title" colspan="10" rowspan="2">' + esc(methodTitleOf(doc)) + '</td>' +
      '<td class="meta-label">Date</td><td class="meta-val" data-edit="meta.date" data-single="1" title="눌러서 수정">' + esc(m.date || '') + '</td></tr>');
    h.push('<tr><td class="meta-label">Doc. No.</td><td class="meta-val" data-edit="meta.docNo" data-single="1" title="눌러서 수정">' + esc(m.docNo || '') + '</td></tr>');
    /* 3~4행: 작업명 + Revision / Page */
    h.push('<tr>' +
      '<td class="task-label" colspan="3" rowspan="2">작 업 명</td>' +
      '<td class="task-val" colspan="7" rowspan="2" data-edit="meta.taskName" title="눌러서 수정">' + nl2br(v.taskName) + '</td>' +
      '<td class="meta-label">Revision No.</td><td class="meta-val" data-edit="meta.rev" data-single="1" title="눌러서 수정">' + esc(m.rev || '0') + '</td></tr>');
    h.push('<tr><td class="meta-label">Page</td><td class="meta-val" data-page-no="1">' + esc(pageText || '1') + '</td></tr>');
    /* 5행: 여백 */
    h.push('<tr class="gap"><td colspan="12" style="height:10px;border-top:0;border-bottom:0"></td></tr>');
    /* 6~21행: 기본정보 (원본 양식처럼 항목당 여러 행 높이를 쓴다) */
    ITEMS.forEach(function (it) {
      var span = it.rows[1] - it.rows[0] + 1;
      var labelSpan = colIndex(it.labelCols.split(':')[1]) - colIndex(it.labelCols.split(':')[0]) + 1;
      var valSpan = colIndex(it.valCols.split(':')[1]) - colIndex(it.valCols.split(':')[0]) + 1;
      var val = v[it.key] || '';
      h.push('<tr>' +
        '<td class="item-label" colspan="' + labelSpan + '" rowspan="' + span + '" style="height:' + (span * 26) + 'px">' + esc(it.no) + ' ' + esc(it.label) + '</td>' +
        '<td class="item-val" colspan="' + valSpan + '" rowspan="' + span + '" data-edit="item" data-item="' + esc(it.key) + '" title="눌러서 수정">' + (trim(val) ? ': ' + nl2br(val) : '') + '</td>' +
      '</tr>');
      /* rowspan 이 12열 전체를 덮으므로, 이어지는 물리적 행은 빈 <tr> 로 명시한다
         (생략하면 다음 항목이 그 행에 끼어들어 표 레이아웃이 깨진다) */
      for (var k = 1; k < span; k++) h.push('<tr class="filler"></tr>');
    });
    h.push('</table>');
    return h.join('');
  }

  function colIndex(letter) { return 'ABCDEFGHIJKL'.indexOf(letter); }

  /* 하단(22행~): 분석표 — 인쇄 시 페이지마다 머리행 반복
     · iOS Safari(WebKit)도 매 페이지에 머리행을 반복하도록 독립 <table> + 실제 <thead>·<th> 로 둔다.
     · 구분 칸(단계)은 그 단계 전체를, 작업 내용 칸은 그 행의 위험요소 쌍 전체를
       rowspan 으로 덮는다 → 칸 안쪽에 가로선이 그어지지 않는다.
       (쪽이 나뉘는 인쇄에서도 브라우저가 필요한 만큼 칸을 이어 그린다) */
  function bodyTableHtml(doc, withEvidence, opts) {
    opts = opts || {};
    var merge = !opts.noRowspan;   /* 인쇄본은 false — 아래 설명 참고 */
    var h = [];
    var groups = (doc.phases || []).map(function (ph, pi) {
      /* 화면의 행은 빈 행을 걸러 그리지만, 미리보기에서 고칠 때는 원래 배열 위치가 필요하다
         → 원래 index(ri)를 함께 들고 다녀 td 의 data-ri 로 붙인다. */
      var rows = (ph.rows || []).map(function (r, ri) { return { r: r, ri: ri }; }).filter(function (x) { return rowHasText(x.r); });
      if (!rows.length) rows = [{ r: blankRow(), ri: -1 }];
      var blocks = rows.map(function (x) {
        return {
          task: trim(x.r.task),
          evidence: withEvidence ? trim(x.r.evidence || '') : '',
          evidenceRaw: withEvidence ? trim(x.r.evidenceRaw || '') : '',
          evidenceLabel: evidenceLabelOf(x.r),
          hazards: rowHazards(x.r, true),
          ri: x.ri
        };
      });
      var span = blocks.reduce(function (n, b) { return n + b.hazards.length; }, 0);
      return { phase: ph.phase, blocks: blocks, span: span, pi: pi };
    });
    var totalRows = groups.reduce(function (n, g) { return n + g.span; }, 0);
    var rowIdx = 0;

    h.push('<table class="jsa-sheet jsa-analysis">');
    h.push(colgroup());
    h.push('<thead><tr>' +
      '<th class="th spacer-head" aria-hidden="true"></th>' +
      '<th class="th" colspan="2">구분</th>' +
      '<th class="th" colspan="3">작 업 내 용</th>' +
      '<th class="th" colspan="4">위험 요소</th>' +
      '<th class="th" colspan="2">안전 대책</th>' +
      '</tr></thead><tbody>');
    groups.forEach(function (g) {
      var firstOfPhase = true;
      g.blocks.forEach(function (b) {
        b.hazards.forEach(function (hz, hi) {
          var lastOfPhase = (rowIdx + g.span - 1 === totalRows - 1);
          h.push('<tr' + (firstOfPhase ? ' class="row-first"' : ' class="row-cont"') + '>');
          h.push('<td class="spacer"></td>');
          if (firstOfPhase) {
            /* 구분 칸 — 단계 첫 줄: 이름 / 이어지는 줄: 빈 칸(윗선 없음) */
            h.push('<td class="phase"' + (merge ? ' colspan="2" rowspan="' + g.span + '"' +
              (lastOfPhase ? ' data-last="1"' : '') : ' colspan="2"') + '>' + esc(g.phase) + '</td>');
            firstOfPhase = false;
          } else if (!merge) {
            h.push('<td class="phase phase-cont" colspan="2"></td>');
          }
          if (hi === 0) {
            var evTxt = b.evidence ? ((b.evidenceLabel ? '[' + b.evidenceLabel + '] ' : '') + b.evidence) : '';
            var evRaw = (b.evidenceRaw && b.evidenceLabel === '확인 불가') ? ' (원문: ' + b.evidenceRaw + ')' : '';
            var ev = evTxt ? '<div class="ev">근거: ' + esc(evTxt + evRaw) + '</div>' : '';
            h.push('<td class="task-cell" data-col="task" colspan="3"' +
              ' data-edit="row" data-pi="' + g.pi + '" data-ri="' + b.ri + '" data-field="task" title="눌러서 수정"' +
              (merge ? ' rowspan="' + b.hazards.length + '"' +
                (rowIdx + b.hazards.length - 1 === totalRows - 1 ? ' data-last="1"' : '') : '') + '>' +
              nl2br(b.task) + ev + '</td>');
          } else if (!merge) {
            h.push('<td class="task-cell task-cont" colspan="3"></td>');
          }
          h.push('<td class="hazard" data-col="hazard" colspan="4" data-edit="row" data-pi="' + g.pi + '" data-ri="' + b.ri + '" data-hi="' + hz.sourceHi + '" data-field="hazard" title="눌러서 수정">' + nl2br(hazardOutText(hz, methodKindOf(doc))) + '</td>');
          h.push('<td class="measure" data-col="measure" colspan="2" data-edit="row" data-pi="' + g.pi + '" data-ri="' + b.ri + '" data-hi="' + hz.sourceHi + '" data-field="measure" title="눌러서 수정">' + nl2br(hz.measure) + '</td>');
          h.push('</tr>');
          rowIdx++;
        });
      });
    });
    h.push('</tbody></table>');
    return h.join('');
  }

  function formHtml(doc, opts) {
    opts = opts || {};
    var withEvidence = opts.withEvidence !== undefined ? opts.withEvidence : state.showEvidence;
    /* 인쇄본은 rowspan 대신 이어지는 칸의 윗선을 지우는 방식으로 그린다.
       브라우저(특히 Chromium)는 rowspan 칸을 쪽 경계에서 자르지 못해
       단계 하나가 통째로 다음 쪽으로 밀리고 앞 쪽 아래가 비어 버린다. */
    var bodyOpts = { noRowspan: !!opts.noRowspan };
    /* 인쇄본의 승인 띠 — 이 문서(doc)의 상태에서 만든 값을 그대로 넣는다.
       (opts.stamp 를 주지 않는 미리보기는 jsa-p45.js 가 자기 띠를 붙인다) */
    var stamp = opts.stamp || null;
    /* 리뷰 4 — 페이지 헤더 '1' 고정 대신 인쇄 쪽 수를 알 수 있으면 '1 / N' 으로 명시 */
    var pageTotal = (typeof opts.pageTotal === 'number' && opts.pageTotal > 0) ? opts.pageTotal : 0;
    if (!pageTotal && (opts.forPrint || opts.noRowspan) && window.JSAPdf && typeof window.JSAPdf.pageCount === 'function') {
      try { pageTotal = window.JSAPdf.pageCount(buildPrintModel(doc, withEvidence)); } catch (e) { pageTotal = 0; }
    }
    var pageText = pageTotal ? ('1 / ' + pageTotal) : '1';
    var notes = docNoteLines(doc);
    var notesHtml = notes.length ? '<div class="jsa-limits" style="margin-top:6px;font-size:9pt;line-height:1.45;border:1px solid #cbd5e1;background:#f8fafc;padding:6px 8px;border-radius:6px"><b>분석 한계·미확인 사유</b><ul style="margin:2px 0 0 14px;padding:0">' + notes.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' : '';
    return '<div class="jsa-doc">' + (stamp ? stampBandHtml(stamp) : '') +
      headerTableHtml(doc, pageText) + bodyTableHtml(doc, withEvidence, bodyOpts) +
      (normBasis(doc && doc.basis) === 'text' ? textBasisNoteHtml() : '') + notesHtml + '</div>';
  }
  JSA.formHtml = function (doc, opts) { return formHtml(doc || currentDoc(), opts); };

  /* 승인 띠 HTML — PDF(jsa-pdf.js)와 같은 순서·같은 글자로 적는다:
     「승인 상태  <상태>   <승인자> · <일시>」 */
  function stampBandHtml(s) {
    var byAt = [trim(s && s.by), trim(s && s.at)].filter(function (x) { return x; }).join(' · ');
    return '<div class="p45-stamp jsa-stamp" data-p45stamp="1" data-stamp-label="' + esc((s && s.label) || '') + '">' +
      '<span class="jsa-stamp-key">승인 상태</span>' +
      '<span class="p45-stamp-badge jsa-stamp-badge">' + esc((s && s.label) || '') + '</span>' +
      (byAt ? '<span class="p45-stamp-sub">' + esc(byAt) + '</span>' : '') +
      '</div>';
  }

  var schedulePreview = debounce(function () { renderPreview(); }, 260);
  /* 섹션 4의 설명 줄 — 평가 방식(JSA / 빈도×강도 / 체크리스트 / 3단계)에 따라 바뀐다 */
  function updatePreviewNotes() {
    var fmt = $('previewFormatNote'), pdfNote = $('pdfButtonNote');
    var evOn = !!(window.JSAEval && window.JSAEval.isActive && window.JSAEval.isActive());
    if (fmt) {
      fmt.textContent = evOn
        ? ('A4 세로 · ' + (JSAEval.rules() || {}).name + ' · 열: ' + ((window.JSAEval.columnHeaders ? window.JSAEval.columnHeaders() : []).join(' · ') || '평가표') + ' · 페이지마다 제목 반복')
        : 'A4 세로 · 표준 양식 · 분석표 4열 고정(점수 열 없음) · 페이지마다 제목 반복';
    }
    if (pdfNote) {
      pdfNote.textContent = evOn
        ? '📱 「PDF / 인쇄」를 누르면 선택한 평가 방식의 표를 인쇄 창(「PDF로 저장」)으로 바로 열어 줍니다.'
        : '📱 「PDF / 인쇄」를 누르면 PDF 파일을 직접 만들어 공유(파일에 저장)·다운로드로 넘겨 줍니다. 인쇄 창이 필요하면 결과 패널의 「인쇄 창 열기」를 누르세요.';
    }
    /* 평가 방식(빈도×강도·체크리스트 등)을 고른 경우: 미리보기는 읽기 전용 출력본이고,
       고치는 곳은 「4. 평가표」(미리보기 위)다. 「근거(사진 파일명) 표시」도 JSA 4열 양식에만 쓰인다. */
    var hint = $('pvEditHint');
    if (hint) {
      hint.innerHTML = evOn
        ? '👆 고치는 곳은 위 <b>「4. 평가표」</b>입니다 — 여기서 고치면 이 미리보기와 Excel·PDF 출력에 바로 반영됩니다.'
        : '👆 <b>칸을 누르면 그 자리에서 고칠 수 있습니다</b> — 고친 내용은 저장·Excel·PDF에 그대로 들어갑니다.';
    }
    var evWrap = $('chkEvidenceWrap');
    if (evWrap) evWrap.classList.toggle('hidden', evOn);
  }
  function renderPreview() {
    var box = $('previewInner');
    if (!box || !state.doc) return;
    var doc = currentDoc();
    /* 평가 방식(빈도×강도·체크리스트·3단계 등)을 골랐으면 미리보기도 JSA 4열이 아니라 그 방식의 열로 그린다 */
    if (window.JSAEval && window.JSAEval.previewHtml && methodKindOf(doc) !== 'jsa') {
      var evHtml = '';
      try { evHtml = withEvalMethod(doc, function () { return window.JSAEval.previewHtml(doc); }) || ''; } catch (e) { evHtml = ''; }
      if (evHtml) { box.innerHTML = evHtml; updatePreviewNotes(); return; }
    }
    box.innerHTML = formHtml(doc);
    updatePreviewNotes();
  }

  /* ==================================================== 5) Excel(.xlsx) */
  /* 외부 스크립트 로더 — opt.integrity 가 있으면 SRI 를 강제한다.
     SRI(crossOrigin='anonymous') 는 CDN 이 CORS 헤더를 주어야 동작한다. */
  function loadScriptOnce(src, timeoutMs, opt) {
    opt = opt || {};
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      var done = false, timer = 0;
      function fin(err) {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        if (err) { try { if (s.parentNode) s.parentNode.removeChild(s); } catch (e) { /* ignore */ } reject(err); }
        else resolve();
      }
      s.src = src;
      s.async = true;
      if (opt.integrity) {
        s.integrity = opt.integrity;
        s.crossOrigin = 'anonymous';   /* SRI 검사에 필요 */
      }
      s.onload = function () { fin(null); };
      s.onerror = function () {
        fin(new Error((opt.integrity ? '무결성 검사(SRI) 또는 ' : '') + '스크립트를 불러오지 못했습니다: ' + src));
      };
      timer = setTimeout(function () { fin(new Error('스크립트 응답 없음(시간 초과): ' + src)); }, timeoutMs || 15000);
      document.head.appendChild(s);
    });
  }

  /* ExcelJS CDN — 버전 고정 + sha384 SRI.
     두 CDN 이 같은 바이트를 준다는 것을 curl 과 npm tarball 해시로 확인했다. */
  var EXCELJS_CDN = [
    {
      url: 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js',
      integrity: 'sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz'
    },
    {
      url: 'https://unpkg.com/exceljs@4.4.0/dist/exceljs.min.js',
      integrity: 'sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz'
    }
  ];

  /* ExcelJS 는 CDN 에서 받는다 — 한 곳이 막히면 다른 CDN 으로 한 번 더 시도한다 */
  function ensureExcelJS() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    var chain = Promise.reject(new Error('start'));
    EXCELJS_CDN.forEach(function (cdn) {
      chain = chain.catch(function () {
        return loadScriptOnce(cdn.url, 15000, { integrity: cdn.integrity }).then(function () {
          if (!window.ExcelJS) throw new Error('ExcelJS 초기화 실패');
          return window.ExcelJS;
        });
      });
    });
    return chain.catch(function () {
      throw new Error('Excel 라이브러리를 불러오지 못했습니다 (네트워크·차단 확인 후 다시 시도)');
    });
  }

  var THIN = { style: 'thin', color: { argb: 'FF000000' } };
  var MED = { style: 'medium', color: { argb: 'FF000000' } };

  function styleCell(cell, o) {
    o = o || {};
    cell.border = o.border || { top: THIN, left: THIN, bottom: THIN, right: THIN };
    cell.alignment = o.align || { vertical: 'middle', horizontal: 'left', wrapText: true };
    var font = { name: '맑은 고딕', size: o.size || 10 };
    if (o.bold) font.bold = true;
    if (o.color) font.color = { argb: o.color };
    cell.font = font;
    if (o.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: o.fill } };
    if (o.numFmt) cell.numFmt = o.numFmt;
  }

  /* 텍스트 길이로 행 높이를 잡는다 (병합 셀은 Excel 이 자동 맞춤하지 않는다) */
  function estHeight(text, widthChars, minPt) {
    var s = String(text || '');
    if (!s) return minPt || 18;
    var perLine = Math.max(6, Math.floor(widthChars / 1.9));   /* 한글은 폭이 약 2배 */
    var lines = 0;
    s.split('\n').forEach(function (seg) {
      lines += Math.max(1, Math.ceil(seg.length / perLine));
    });
    return Math.max(minPt || 18, lines * 13.5 + 6);
  }

  /* Excel 행 높이에는 한계가 있으므로 장문은 원문을 버리지 않고 연속 행에 나눈다.
     Unicode 문자 단위로 나눠 surrogate pair 파손도 피한다. */
  function excelTextChunks(text, widthChars) {
    var chars = Array.from(String(text || ''));
    if (!chars.length) return [''];
    var out = [], at = 0;
    while (at < chars.length) {
      var lo = 1, hi = chars.length - at, best = 1;
      while (lo <= hi) {
        var mid = Math.floor((lo + hi) / 2);
        var part = chars.slice(at, at + mid).join('');
        if (estHeight(part, widthChars, 24) <= 350) { best = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
      if (at + best < chars.length) {
        // 단어·문장 경계가 근처에 있으면 가능하면 그곳에서 나눈다.
        for (var i = best - 1; i > Math.floor(best * 0.8); i--) {
          if (/\s/.test(chars[at + i])) { best = i + 1; break; }
        }
      }
      out.push(chars.slice(at, at + best).join(''));
      at += best;
    }
    return out;
  }

  function xlsxColWidths() {
    return COLS.map(function (c) { return Math.max(2, +(c.px / 7).toFixed(1)); });
  }

  /* 모든 칸에 얇은 테두리 → 병합 영역 가장자리까지 선이 그려진다 */
  function applyBorders(ws, maxRow) {
    for (var r = 1; r <= maxRow; r++) {
      for (var i = 0; i < COLS.length; i++) {
        var cell = ws.getCell(COLS[i].k + r);
        var b = cell.border || {};
        try {
          cell.border = {
            top: b.top || THIN, left: b.left || THIN,
            bottom: b.bottom || THIN, right: b.right || THIN
          };
        } catch (e) { /* 병합 셀 스타일 예외 무시 */ }
      }
    }
    /* 바깥 테두리(굵게) */
    for (var rr = 1; rr <= maxRow; rr++) {
      var a = ws.getCell('A' + rr);
      a.border = Object.assign({}, a.border, { left: MED });
      var l = ws.getCell('L' + rr);
      l.border = Object.assign({}, l.border, { right: MED });
      if (rr === 1) {
        for (var c1 = 0; c1 < COLS.length; c1++) {
          var t = ws.getCell(COLS[c1].k + '1');
          t.border = Object.assign({}, t.border, { top: MED });
        }
      }
      if (rr === maxRow) {
        for (var c2 = 0; c2 < COLS.length; c2++) {
          var bt = ws.getCell(COLS[c2].k + rr);
          bt.border = Object.assign({}, bt.border, { bottom: MED });
        }
      }
    }
    /* 분석표 A열(맨 왼쪽 여백 칸) — 행마다 위·아래 선이 그려져 사다리처럼 쪼개지지 않게
       가로선을 지우고 좌·우 외곽선만 남긴다(마지막 행만 아래 외곽선 유지). */
    if (maxRow > HEADER_ROW) {
      for (var ar = HEADER_ROW + 1; ar <= maxRow; ar++) {
        var aCell = ws.getCell('A' + ar);
        aCell.border = (ar === maxRow)
          ? { left: MED, right: THIN, bottom: MED }
          : { left: MED, right: THIN };
      }
    }
  }

  /* 텍스트 기반 분석(무이미지) 양식에 출력 근거 안내 행을 추가한다 — 템플릿·새로 만들기 Excel 공용 */
  function appendBasisNoteRow(ws, lastRow) {
    var r = lastRow + 1;
    try { ws.mergeCells('A' + r + ':L' + r); } catch (e) { /* 이미 병합된 경우 무시 */ }
    var cell = ws.getCell('A' + r);
    cell.value = '※ ' + TEXT_BASIS_NOTE;
    styleCell(cell, { size: 9, align: { vertical: 'middle', horizontal: 'left', wrapText: true } });
    ws.getRow(r).height = 20;
    return r;
  }

  /* 분석 한계·부분 결과·미확인 사유를 Excel 맨 아래에 남긴다 — PDF·인쇄와 같은 문구 */
  function appendDocNoteRows(ws, lastRow, doc) {
    var notes = docNoteLines(doc);
    if (!notes.length) return lastRow;
    var r = lastRow;
    notes.forEach(function (x) {
      r++;
      try { ws.mergeCells('A' + r + ':L' + r); } catch (e) { /* ignore */ }
      var cell = ws.getCell('A' + r);
      cell.value = '※ ' + x;
      styleCell(cell, { size: 9, align: { vertical: 'middle', horizontal: 'left', wrapText: true } });
      ws.getRow(r).height = Math.max(18, estHeight('※ ' + x, 120, 16));
    });
    return r;
  }

  /* 서식 유지 모드: 템플릿 .xlsx 를 열어 값만 채운다 */
  async function buildFromTemplate(ExcelJS, doc, blank) {
    var res = await fetch(CFG.templateUrl, { cache: 'no-cache' });
    if (!res.ok) throw new Error('템플릿을 불러오지 못했습니다 (' + res.status + ')');
    var buf = await res.arrayBuffer();
    var wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    var ws = wb.getWorksheet('JSA') || wb.worksheets[0];
    /* 분석표 영역의 기존 병합을 모두 풀고 단계 수에 맞춰 다시 병합한다 */
    (ws.model && ws.model.merges || []).slice().forEach(function (mrg) {
      var mt = String(mrg).match(/([A-Z]+)(\d+):([A-Z]+)(\d+)/);
      if (mt && parseInt(mt[2], 10) > HEADER_ROW) {
        try { ws.unMergeCells(mrg); } catch (e) { /* ignore */ }
      }
    });
    var v = blank ? {} : itemValues(doc);
    var m = blank ? {} : (doc.meta || {});
    ws.getCell('L1').value = m.date || '';
    ws.getCell('L2').value = m.docNo || '';
    ws.getCell('L3').value = m.rev || '0';
    ws.getCell('L4').value = '1';
    ws.getCell('D3').value = v.taskName || '';
    ITEMS.forEach(function (it) {
      var c = it.valCols.split(':')[0];
      ws.getCell(c + it.rows[0]).value = v[it.key] || '';
    });
    var lastRow = writeAnalysisRows(ws, doc, blank, HEADER_ROW, true);
    /* 템플릿에 남은 빈 분석 행(값·테두리)을 정리한다 — 인쇄 영역 밖이라 출력에는 영향 없음 */
    var surplus = (ws.rowCount || 0) - lastRow;
    if (surplus > 0) {
      for (var rr = lastRow + 1; rr <= lastRow + surplus; rr++) {
        for (var ci = 0; ci < COLS.length; ci++) {
          var cl = ws.getCell(COLS[ci].k + rr);
          try { cl.value = null; } catch (e) { /* ignore */ }
          cl.border = {};
        }
        var rowObj = ws.getRow(rr);
        rowObj.height = 12;
        rowObj.hidden = true;
      }
    }
    applyBorders(ws, lastRow);
    /* 사용자 템플릿에 fitToHeight=1(한 장에 맞춤) 이 걸려 있어도 상세 행이 잘리지 않게
       전체 쪽으로 나눠 인쇄한다(fitToHeight=0). 분석표 머리행은 쪽마다 반복. */
    ws.pageSetup = ws.pageSetup || {};
    ws.pageSetup.paperSize = ws.pageSetup.paperSize || 9;
    ws.pageSetup.orientation = ws.pageSetup.orientation || 'portrait';
    ws.pageSetup.fitToPage = true;
    ws.pageSetup.fitToWidth = 1;
    ws.pageSetup.fitToHeight = 0;
    ws.pageSetup.printTitlesRow = HEADER_ROW + ':' + HEADER_ROW;
    /* SEC-06 — 텍스트만으로(사진 제외) 분석한 초안이면 출력물에 그 사실을 남긴다 */
    if (!blank && doc && normBasis(doc.basis) === 'text') {
      lastRow = appendBasisNoteRow(ws, lastRow);
    }
    lastRow = appendDocNoteRows(ws, lastRow, doc);
    ws.pageSetup.printArea = 'A1:L' + lastRow;
    try { ws.headerFooter = Object.assign({}, ws.headerFooter || {}, { oddFooter: '&L' + ((doc && doc.meta && doc.meta.docNo) || 'HSE-JSA') + '&RPage &P / &N' }); } catch (e) { /* ignore */ }
    ws.getCell('L4').value = '1 / ' + estimateExcelPages(ws, lastRow);
    return wb;
  }
  /* Excel 인쇄 쪽 수 추정 — 헤더 Page 칸이 '1' 고정으로 보이지 않게 함(실제 쪽 번호는 인쇄 꼬리말의 &P / &N) */
  function estimateExcelPages(ws, lastRow) {
    var pageH = 842 - 0.4 * 72 * 2;      /* A4 세로 - 상하 여백 */
    var used = 0, pages = 1;
    for (var r = 1; r <= lastRow; r++) {
      var h = 18;
      try { h = (ws.getRow(r).height || 18); } catch (e) { /* ignore */ }
      if (r === HEADER_ROW) h = Math.max(h, 26);
      if (used + h > pageH) { pages++; used = 0; }
      used += h;
    }
    return Math.max(1, pages);
  }

  /* 분석표 채우기 — 새로 만들기/템플릿 공용. startRow 다음부터 단계 행을 쓴다.
     한 작업 내용의 위험요소·대책 쌍(상세 버전)은 Excel 에서 쌍마다 한 줄로 적고
     작업 내용(D:F)·구분(B:C)은 병합해 한 칸으로 보이게 한다 — PDF·화면과 같은 모양. */
  function writeAnalysisRows(ws, doc, blank, headerRow, fromTemplate) {
    var startRow = headerRow + 1;
    /* 빈 양식(내용 없이 인쇄)만 회사 원본과 같은 행 구성(작업전 9 · 작업시 7 · 작업종료후 13).
       실제 문서는 행 수 상한이 없다 — 위험요소 쌍이 많으면 그만큼 줄이 늘어난다. */
    var BLANK_ROWS = { '1. 작업전': 9, '2. 작업시': 7, '3. 작업종료 후': 13 };
    var phaseRows = doc.phases.map(function (ph) {
      var rows = (ph.rows || []).filter(rowHasText);
      if (blank) rows = blankRows(BLANK_ROWS[ph.phase] || 5);
      if (!rows.length) rows = [blankRow()];
      return { phase: ph.phase, rows: rows };
    });
    function mergeSafe(range) {
      try { ws.mergeCells(range); } catch (e) { /* 템플릿에 이미 병합된 범위 — 그대로 둔다 */ }
    }
    var r = startRow;
    phaseRows.forEach(function (ph) {
      var first = r;
      ph.rows.forEach(function (row) {
        var t = rowText(row, state.showEvidence);
        var hs = blank ? [{ hazard: '', measure: '' }] : rowHazards(row);
        var ed = evidenceDisplay(row);
        var tOut = t.task + ((state.showEvidence && t.evidence)
          ? '\n(근거: ' + ed.text + ((ed.label === '확인 불가' && ed.raw) ? ' (원문: ' + ed.raw + ')' : '') + ')' : '');
        hs.forEach(function (hz, hi) {
          var hzOut = blank ? '' : hazardOutText(hz, methodKindOf(doc));
          var taskChunks = excelTextChunks(hi === 0 ? tOut : '', 36);
          var hazardChunks = excelTextChunks(hzOut, 45);
          var measureChunks = excelTextChunks(trim(hz.measure), 51);
          var count = Math.max(taskChunks.length, hazardChunks.length, measureChunks.length);
          for (var ci = 0; ci < count; ci++) {
            var tt = taskChunks[ci] || '', hh = hazardChunks[ci] || '', mm = measureChunks[ci] || '';
            ws.getRow(r).height = blank ? 22 : Math.max(
              24, estHeight(tt, 36, 24), estHeight(hh, 45, 24), estHeight(mm, 51, 24)
            );
            ws.getCell('A' + r).value = '';
            ws.getCell('D' + r).value = tt;
            ws.getCell('G' + r).value = hh;
            ws.getCell('K' + r).value = mm;
            /* 각 물리 행에서 실제 병합 폭으로 글을 표시한다. 장문은 뒤쪽 행까지 유지한다. */
            mergeSafe('D' + r + ':F' + r);
            mergeSafe('G' + r + ':J' + r);
            mergeSafe('K' + r + ':L' + r);
            ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'].forEach(function (col) {
              var cell = ws.getCell(col + r);
              try {
                cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
                if (!fromTemplate) styleCell(cell, { align: { vertical: 'top', horizontal: 'left', wrapText: true } });
              } catch (e) { /* 병합 셀 무시 */ }
            });
            r++;
          }
        });
      });
      var last = r - 1;
      mergeSafe('B' + first + ':C' + last);
      ws.getCell('B' + first).value = ph.phase;
      styleCell(ws.getCell('B' + first), { bold: true, size: 10.5, align: { vertical: 'top', horizontal: 'left', wrapText: true } });
    });
    return r - 1;   /* 마지막 행 번호 */
  }

  function buildFromScratch(ExcelJS, doc, blank) {
    var wb = new ExcelJS.Workbook();
    wb.creator = 'K HSE insight HUB — AI 위험성평가';
    wb.created = new Date();
    var ws = wb.addWorksheet('JSA', {
      pageSetup: {
        paperSize: 9,                 /* A4 */
        orientation: 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        horizontalCentered: true,
        printTitlesRow: HEADER_ROW + ':' + HEADER_ROW,
        margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 }
      },
      views: [{ showGridLines: false, zoomScale: 90 }],
      properties: { defaultRowHeight: 18 }
    });
    ws.columns = xlsxColWidths().map(function (w) { return { width: w }; });

    var v = blank ? {} : itemValues(doc);
    var m = blank ? {} : (doc.meta || {});

    /* 1~4행 */
    [1, 2, 3, 4].forEach(function (r) { ws.getRow(r).height = 27; });
    ws.getRow(5).height = 10;

    ws.mergeCells('A1:J2');
    ws.getCell('A1').value = methodTitleOf(doc);
    styleCell(ws.getCell('A1'), { bold: true, size: 20, align: { vertical: 'middle', horizontal: 'center' } });

    ws.getCell('K1').value = 'Date';
    ws.getCell('L1').value = m.date || '';
    ws.getCell('K2').value = 'Doc. No.';
    ws.getCell('L2').value = m.docNo || '';
    ws.getCell('K3').value = 'Revision No.';
    ws.getCell('L3').value = m.rev || '0';
    ws.getCell('K4').value = 'Page';
    ws.getCell('L4').value = '1';
    ['K1', 'K2', 'K3', 'K4'].forEach(function (a) {
      styleCell(ws.getCell(a), { size: 9, align: { vertical: 'middle', horizontal: 'center' } });
    });
    ['L1', 'L2', 'L3', 'L4'].forEach(function (a) {
      styleCell(ws.getCell(a), { size: 9, align: { vertical: 'middle', horizontal: 'center' } });
    });

    ws.mergeCells('A3:C4');
    ws.getCell('A3').value = '작 업 명';
    styleCell(ws.getCell('A3'), { bold: true, size: 12, align: { vertical: 'middle', horizontal: 'center' } });
    ws.mergeCells('D3:J4');
    ws.getCell('D3').value = v.taskName || '';
    styleCell(ws.getCell('D3'), { bold: true, size: 12, align: { vertical: 'middle', horizontal: 'left' } });

    /* 5행 여백 테두리 */
    ['A5', 'L5'].forEach(function (a) { ws.getCell(a).border = { left: THIN, right: THIN }; });

    /* 6~21행 기본정보 */
    var valWidthChars = { 'D:L': 136, 'G:L': 116 };
    ITEMS.forEach(function (it) {
      var r1 = it.rows[0], r2 = it.rows[1];
      var txt = v[it.key] || '';
      var totalH = estHeight(txt, valWidthChars[it.valCols] || 130, (r2 - r1 + 1) * 20);
      var per = Math.max(18, totalH / (r2 - r1 + 1));
      for (var r = r1; r <= r2; r++) ws.getRow(r).height = Math.max(18, per);

      ws.mergeCells(it.labelCols.split(':')[0] + r1 + ':' + it.labelCols.split(':')[1] + r2);
      var lc = ws.getCell(it.labelCols.split(':')[0] + r1);
      lc.value = it.no + ' ' + it.label;
      styleCell(lc, { bold: true, size: 10.5, align: { vertical: 'middle', horizontal: 'left', wrapText: true } });

      ws.mergeCells(it.valCols.split(':')[0] + r1 + ':' + it.valCols.split(':')[1] + r2);
      var vc = ws.getCell(it.valCols.split(':')[0] + r1);
      vc.value = txt ? ': ' + txt : '';
      styleCell(vc, { size: 10.5, align: { vertical: 'middle', horizontal: 'left', wrapText: true } });
    });

    /* 22행 분석표 머리 */
    var hr = ws.getRow(HEADER_ROW);
    hr.height = 26;
    styleCell(ws.getCell('A' + HEADER_ROW), {});
    ws.mergeCells('B' + HEADER_ROW + ':C' + HEADER_ROW);
    ws.mergeCells('D' + HEADER_ROW + ':F' + HEADER_ROW);
    ws.mergeCells('G' + HEADER_ROW + ':J' + HEADER_ROW);
    ws.mergeCells('K' + HEADER_ROW + ':L' + HEADER_ROW);
    ws.getCell('B' + HEADER_ROW).value = '구분';
    ws.getCell('D' + HEADER_ROW).value = '작 업 내 용';
    ws.getCell('G' + HEADER_ROW).value = '위험 요소';
    ws.getCell('K' + HEADER_ROW).value = '안전 대책';
    ['B', 'D', 'G', 'K'].forEach(function (col) {
      styleCell(ws.getCell(col + HEADER_ROW), { bold: true, size: 11, align: { vertical: 'middle', horizontal: 'center' } });
    });
    for (var c = 0; c < COLS.length; c++) {
      var cell = ws.getCell(COLS[c].k + HEADER_ROW);
      cell.border = { top: MED, left: THIN, bottom: MED, right: THIN };
    }

    var lastRow = writeAnalysisRows(ws, doc, blank, HEADER_ROW, false);
    /* SEC-06 FIX-02 — 새로 만들기(기본) Excel 경로에도 텍스트 기반 근거 안내를 남긴다 */
    if (!blank && doc && normBasis(doc.basis) === 'text') {
      lastRow = appendBasisNoteRow(ws, lastRow);
    }
    lastRow = appendDocNoteRows(ws, lastRow, doc);
    ws.getCell('L4').value = '1 / ' + estimateExcelPages(ws, lastRow);
    try { ws.headerFooter = Object.assign({}, ws.headerFooter || {}, { oddFooter: '&L' + ((m && m.docNo) || 'HSE-JSA') + '&RPage &P / &N' }); } catch (e) { /* ignore */ }

    /* 전체 테두리 + 바깥 굵은 테두리 */
    applyBorders(ws, lastRow);
    /* 분석표 머리행 위아래·단계 구분은 중간 굵기로 */
    for (var hc = 0; hc < COLS.length; hc++) {
      var hCell = ws.getCell(COLS[hc].k + HEADER_ROW);
      hCell.border = Object.assign({}, hCell.border, { top: MED, bottom: MED });
    }

    ws.pageSetup.printArea = 'A1:L' + lastRow;
    return wb;
  }

  async function buildWorkbook(opts) {
    var blank = !!(opts && opts.blank);
    var docArg = opts && opts.doc;
    var ExcelJS = await ensureExcelJS();
    var doc = blank ? blankDoc() : (docArg ? JSON.parse(JSON.stringify(docArg)) : currentDoc());
    if (!blank && !docArg) doc.meta = readForm();
    /* 평가 방식(빈도×강도·체크리스트·3단계 등)이 골라진 문서면 「Excel(.xlsx)」도 JSA 4열이 아니라
       그 문서의 기법 스냅샷 기준 열로 내보낸다 — 저장본·일괄·doc 인자 경로도 같은 스키마. */
    if (!blank && window.JSAEval && typeof window.JSAEval.buildXlsxWorkbook === 'function' && methodKindOf(doc) !== 'jsa') {
      var evState = window.JSAEval.state;
      var prevK = evState ? evState.kind : '', prevR = evState ? evState.rules : null, swapped = false;
      var evM = evalMethodOf(doc);
      if (evState && (prevK !== evM.kind || !prevR) && evM.rules) { evState.kind = evM.kind; evState.rules = evM.rules; swapped = true; }
      try {
        var evalWb = await window.JSAEval.buildXlsxWorkbook(doc);
        if (evalWb) return evalWb;
      } finally {
        if (swapped) { evState.kind = prevK; evState.rules = prevR; }
      }
    }
    var wb;
    if (CFG.templateUrl && !blank) {
      try { wb = await buildFromTemplate(ExcelJS, doc, blank); }
      catch (e) {
        console.warn('템플릿 모드 실패 → 새로 만들기로 전환', e);
        wb = buildFromScratch(ExcelJS, doc, blank);
      }
    } else {
      wb = buildFromScratch(ExcelJS, doc, blank);
    }
    return wb;
  }

  function fileName(doc, ext) {
    var m = (doc && doc.meta) || {};
    var base = (m.docNo || autoDocNo()).replace(/[\\/:*?"<>|\s]+/g, '_');
    var task = trim(m.taskName || '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 30);
    var mk = methodKindOf(doc);
    var tag = mk === 'freq_sev' ? '_빈도강도' : mk === 'checklist' ? '_체크리스트' : mk === 'level3' ? '_3단계' : (mk && mk !== 'jsa' ? '_' + methodTitleOf(doc).replace(/^위험성평가 \(|\)$/g, '').replace(/[\\/:*?"<>|\s]+/g, '_') : '');
    return (base + (task ? '_' + task : '') + tag + '.' + ext);
  }

  var XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  /* Excel 한 건 만들기 — 즉시 안내 → 파일 생성 → 공유/다운로드/새 탭 패널 */
  async function makeXlsx(docOrNull, blank, opts) {
    opts = opts || {};
    if (!blank && !docOrNull && riskDbGateBlocked()) return;
    if (!blank && docOrNull) { var evBx = evalOutputBlocked(docOrNull); if (evBx.blocked) { toast(evBx.message, 'err'); return; } }
    if (transitionGate.active) { toast('계정 전환 중에는 출력할 수 없습니다. 잠시 후 다시 시도해 주세요.', 'warn'); return; }
    var acct = accountToken();
    var ticket = !docOrNull && !blank ? reviewTicket() : null;
    var allowed = function(){return accountStillValid(acct) && (opts.reviewGuard ? opts.reviewGuard() : (blank || !!docOrNull || reviewTicketValid(ticket)));};
    /* R8 패널 불변 가드: 계정 + (일괄 항목 guardEpoch·목록 membership / 저장 레코드 membership / 편집기 검토 세대) */
    var panelBase = function(){
      if (!accountStillValid(acct)) { panelBase.why = '계정이 바뀌어 이전 출력은 무효입니다.'; return false; }
      var ok = opts.reviewGuard ? !!opts.reviewGuard() : (blank || !!docOrNull ? true : reviewTicketValid(ticket));
      if (!ok) panelBase.why = (opts.reviewGuard && opts.reviewGuard.why) ? opts.reviewGuard.why : '검토 상태가 바뀌어 이전 출력은 무효입니다.';
      else panelBase.why = '';
      return ok;
    };
    panelBase.why = '';
    if (!allowed()) {
      if (accountStillValid(acct)) toast('검토 완료 후 출력할 수 있습니다.', 'err');
      return;
    }
    if (outBusy) { toast('파일을 만드는 중입니다…'); return; }
    /* 이전에 성공한 결과 패널이 이번 결과와 다를 수 있다 — 먼저 닫는다(PDF 와 같은 규칙) */
    closeOutPanel();
    if (opts.listRec) clearListNotice();
    outBusy = true;
    var name = blank ? 'HSE-JSA-표준양식(빈양식).xlsx' : fileName(docOrNull || currentDoc(), 'xlsx');
    setOutStatus('Excel 파일을 만드는 중…', 'busy');
    toast('Excel 파일을 만드는 중입니다…');
    busyButton('btnXlsx', true);
    try {
      var wb = await buildWorkbook({ blank: !!blank, doc: docOrNull || undefined });
      var buf = await wb.xlsx.writeBuffer();
      /* 파일을 만드는 사이 계정이 바뀌었으면 이전 계정 문서를 새 계정 화면·공유 시트로 내보내지 않는다 */
      if (!accountStillValid(acct)) return null;
      if (!allowed()) { closeOutPanel(); setOutStatus('검토 상태가 바뀌었습니다. 다시 검토한 뒤 출력하세요.', 'err'); return null; }
      var blob = new Blob([buf], { type: XLSX_MIME });
      if (!blob.size) throw new Error('빈 파일이 만들어졌습니다');
      showOutPanel('xlsx', blob, name, 0, null, false, panelBase);
      var panelGuard = currentPanelGuard();
      setOutStatus('✅ Excel 준비 완료 — ' + fmtBytes(blob.size), 'ok');
      toast('Excel 준비 완료 — 「공유 · 파일에 저장」 또는 「다운로드」로 저장하세요.', 'ok');
      /* PDF 와 같은 규칙 — 공유 결과(shared/canceled/unsupported/blocked/failed)를 그대로 해석한다.
         사용자가 공유 시트를 취소(AbortError)하면 자동 다운로드하지 않는다. */
      if (!canShareFile(blob, name)) {
        if (!panelGuard()) return blob;
        if (downloadOut()) toast('Excel 파일을 내려받았습니다. 열리지 않으면 위 버튼을 눌러 주세요.', 'ok');
        return blob;
      }
      return shareOut(panelGuard).then(function (st) {
        if (panelGuard()) handleShareResult(st, 'xlsx', panelGuard);
        return blob;
      }, function (e) {
        console.error(e);
        if (panelGuard()) handleShareResult('failed', 'xlsx', panelGuard);
        return blob;
      });
    } catch (e) {
      if (!accountStillValid(acct)) return null;
      console.error(e);
      var msg = (e && e.message) ? e.message : String(e);
      setOutStatus('⛔ Excel을 만들지 못했습니다: ' + msg +
        ' — 잠시 뒤 다시 시도하거나 「빈 양식」을 내려받아 직접 작성해 주세요.', 'err');
      toast('Excel 생성 실패: ' + msg, 'err');
      if (opts.listRec) listOutputNotice('xlsx', opts.listRec, e);
      return null;
    } finally {
      if (accountStillValid(acct)) {
        outBusy = false;
        busyButton('btnXlsx', false);
      }
    }
  }

  function exportXlsx(blank) { return makeXlsx(null, !!blank); }

  /* R8-FINAL — 저장 레코드 출력 가드: 생성 시점에 캡처한 값(스냅샷)과 지금의 영속 저장소·화면 목록 상태를 비교한다.
     게스트는 localStorage 게스트 저장소, 회원은 계정별 캐시(v2)와 화면 목록(state.docs)을 함께 본다.
     삭제 · 상태/리비전/수정시각 변경 · 계정(소유자) 불일치 · 출력 불가 상태이면 막는다. */
  function recSnapshot(rec) {
    if (!rec || !rec.id) return null;
    var m = rec.meta || {};
    return {
      id: String(rec.id),
      status: String(rec.status || ''),
      rev: String(m.rev == null ? '' : m.rev),
      docNo: String(m.docNo || ''),
      updatedAt: String(rec.updatedAt || rec.updated_at || ''),
      owner: (rec.ownerId != null ? String(rec.ownerId) : (rec.user_id != null ? String(rec.user_id) : (rec.uid != null ? String(rec.uid) : '')))
    };
  }
  function sameRecSnapshot(a, b) {
    return !!(a && b && a.id === b.id && a.status === b.status && a.rev === b.rev && a.docNo === b.docNo && a.updatedAt === b.updatedAt && a.owner === b.owner);
  }
  function persistedRecById(id, uid) {
    var list = uid ? readOwnerCache(uid) : readGuestDocs();
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }
  function freshRecFor(snap) {
    if (!snap || !snap.id) return null;
    return findRec(snap.id) || persistedRecById(snap.id, currentUid()) || null;
  }
  /* 소유자 필터 전 원시 저장소에서 같은 id를 찾는다 — 소유자 필드가 바뀐 레코드도 「계정 불일치」로 잡기 위해서다. */
  function rawPersistedHit(id, uid) {
    try {
      var raw = window.localStorage.getItem(uid ? cacheKeyFor(uid) : LS_DOCS);
      if (!raw) return null;
      var box = JSON.parse(raw);
      var docs = uid ? ((box && !Array.isArray(box) && Array.isArray(box.docs)) ? box.docs : []) : (Array.isArray(box) ? box : []);
      for (var i = 0; i < docs.length; i++) {
        if (docs[i] && docs[i].id === id) {
          var ok = uid ? (ownerFieldsMatch(box, uid) && ownerFieldsMatch(docs[i], uid)) : !hasOwnerField(docs[i]);
          return { rec: docs[i], ok: ok };
        }
      }
    } catch (e) { /* ignore */ }
    return null;
  }
  function recFreshBlock(snap) {
    if (!snap || !snap.id) return '저장된 문서 정보를 확인하지 못했습니다. 문서를 다시 열어 확인하세요.';
    var uid = currentUid();
    var inStore = persistedRecById(snap.id, uid);
    var inDocs = findRec(snap.id);
    var rawHit = rawPersistedHit(snap.id, uid);
    if (!inStore && !inDocs && !rawHit) return '저장된 문서가 삭제되어 출력할 수 없습니다. 목록을 새로 고친 뒤 다시 시도하세요.';
    if (rawHit && !rawHit.ok) {
      return uid ? '다른 계정의 문서는 출력할 수 없습니다.' : '로그인 계정의 문서는 게스트 화면에서 출력할 수 없습니다.';
    }
    if (uid) {
      if ((inStore && !ownerFieldsMatch(inStore, uid)) || (inDocs && !ownerFieldsMatch(inDocs, uid)) || (snap.owner && snap.owner !== uid)) {
        return '다른 계정의 문서는 출력할 수 없습니다.';
      }
    } else if ((inStore && hasOwnerField(inStore)) || (inDocs && hasOwnerField(inDocs)) || snap.owner) {
      return '로그인 계정의 문서는 게스트 화면에서 출력할 수 없습니다.';
    }
    /* 게스트 저장소(localStorage)는 유일한 영속 저장소다 — 거기서 사라졌으면 삭제로 본다.
       회원은 원격 DB 를 읽은 목록(state.docs)이 기준이고 계정 캐시는 보조 거울이다(캐시에 없어도 목록이 최신이면 허용). */
    if (!uid && !inStore && !rawHit) return '저장된 문서가 삭제되어 출력할 수 없습니다. 목록을 새로 고친 뒤 다시 시도하세요.';
    if (inStore && !sameRecSnapshot(recSnapshot(inStore), snap)) return '저장된 문서의 상태나 개정이 바뀌었습니다 — 목록을 새로 고친 뒤 다시 출력하세요.';
    if (inDocs && !sameRecSnapshot(recSnapshot(inDocs), snap)) return '저장된 문서의 상태나 개정이 바뀌었습니다 — 목록을 새로 고친 뒤 다시 출력하세요.';
    if (inStore && !inDocs) return '목록에서 사라진 문서입니다 — 목록을 새로 고친 뒤 다시 시도하세요.';
    var cur = inDocs || inStore;
    if (!cur) return '저장된 문서가 삭제되어 출력할 수 없습니다.';
    var why = recOutputBlock(cur);
    if (why) return why;
    return '';
  }

  /* 저장 목록에서 바로 Excel 출력 (편집 화면을 거치지 않는다) */
  function recPanelGuard(rec) {
    var acct = accountToken();
    var snap = recSnapshot(rec);
    var g = function () {
      if (!accountStillValid(acct)) { g.why = '계정이 바뀌어 이전 출력은 무효입니다.'; return false; }
      var why = recFreshBlock(snap);
      g.why = why || '';
      return !why;
    };
    g.why = '';
    return g;
  }
  function exportRecXlsx(rec) {
    var snap = recSnapshot(rec);
    var why = recFreshBlock(snap);
    if (why) { toast(why, 'err'); return; }
    var cur = freshRecFor(snap) || rec;
    return makeXlsx(docFromRec(cur), false, { listRec: cur, reviewGuard: recPanelGuard(cur) });
  }

  /* 테스트용 연결점(?test=1 일 때만) — AI 응답을 받은 상태를 그대로 재현 */
  if (TEST_HOOKS) {
    JSA.debugApplyResult = function (result, info, level, opts) {
      applyResult(result, info || { model: 'test' }, level || state.detailLevel, opts);
    };
    JSA.debugSplitBatchTasks = function () { return splitBatchTasks(); };
    JSA.debugClearDocScoped = function () { state.docEpoch++; clearDocScopedState(); batchDetach(); };

    /* 기존 JSA 업그레이드 결과를 ③ 편집기에 반영하고 진단 리포트를 그린다 */
    JSA.debugApplyUpgrade = function (result, info, opts) {
      applyUpgrade(result, info || { model: 'test', detailLevel: state.detailLevel }, opts || {});
    };

    /* 지금 화면의 문서를 PDF 생성기 입력(buildPrintModel) 그대로 돌려준다 —
       「화면 미리보기 == PDF」를 테스트가 같은 모델로 비교할 수 있게 한다. */
    JSA.debugPrintModel = function (withEvidence) {
      return buildPrintModel(currentDoc(), withEvidence === undefined ? state.showEvidence : !!withEvidence);
    };
    /* Issue #34 파일·상세 게이트 — 저장·재열기·내보내기 왕복을 그대로 재현하는 연결점 */
    /* 대기 중인 첨부가 있는 상태에서 새 문서 사진을 직접 넣어 보는 합성 시험용(큐 우회) */
    JSA.debugAddFilesNow = function (fileList, opts) {
      var job = makeAttachJob('debug-direct');
      return addFiles(fileList, Object.assign({}, opts || {}, { job: job }));
    };
    JSA.debugStore = {
      currentRecord: currentRecord, recToRow: recToRow, rowToRec: rowToRec,
      docFromRec: docFromRec, openRecord: openRecord, currentDoc: currentDoc,
      docFromResult: docFromResult, buildPrintModel: buildPrintModel,
      formHtml: formHtml, buildWorkbook: buildWorkbook, saveToLocal: function (rec) {
        var after = makeLocalRec(rec);
        state.docs = [after].concat((state.docs || []).filter(function (d) { return d.id !== after.id; }));
        return after;
      }
    };
  }

  /* Phase 4·5 모듈(js/jsa-p45.js)이 쓰는 최소 연결점 — 화면·데이터 흐름은 그대로 둔다.
     · applyMeta : 폼(기본정보) 채우기  · applyExternal : AI 결과를 3·4번 섹션에 반영
     · openById  : 저장 문서 열기      · reload : 목록 다시 읽기      · setView : 탭 전환 */
  JSA.p45 = {
    setView: function (v) { setView(v); },
    openById: function (id) {
      var r = findRec(id);
      if (!r) return false;
      return !!openRecord(r);
    },
    reload: function () {
      return ensureDocsLoaded(true).then(function () {
        renderHistory(); paintReco(); renderSimilar(); paintSaveState();
      });
    },
    applyMeta: function (meta) { fillForm(meta); },
    applyExternal: function (result, info, level, opts) {
      /* 전용 영상 분석 등 외부 모듈의 새 결과 — 이전 흐름의 사진·첨부 오류는 새 문서에 넘기지 않는다 */
      if(!(opts&&opts.textOnly)){state.photos = [];state.attachFailures = [];state.attachNotes = [];renderPhotos();renderAttachFailures();setAttachStatus('');}setStatus('');
      applyResult(result, info || { model: '' }, level || state.detailLevel, opts || {});
    }
  };

  /* 테스트용 연결점(?test=1 일 때만): 워크북을 base64 로 돌려준다 */
  if (TEST_HOOKS) {
    JSA.debugXlsxBase64 = async function (opts) {
      var wb = await buildWorkbook(opts || {});
      var buf = await wb.xlsx.writeBuffer();
      var bytes = new Uint8Array(buf);
      var bin = '';
      for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    };
  }

  /* ==================================================== 6) PDF / 인쇄 / 출력 전달
     아이폰에서 「PDF / 인쇄」가 무반응이던 원인과 해결
     · 원인: window.print() 는 인앱 브라우저(카카오톡·피클 등 WKWebView)에서 아무 일도 하지
       않고, Safari 에서도 인쇄 시트가 뜨지 않으면 사용자에게 아무 안내가 없었다.
     · 해결: 브라우저 안에서 A4 양식을 직접 그려(js/jsa-pdf.js) 진짜 PDF 파일을 만든 뒤
       iPhone 공유 시트(navigator.share — 「파일에 저장」·「프린트」) → 다운로드 → 새 탭 순서로
       전달한다. 인쇄 창은 보조 수단으로 남긴다. 버튼을 누르면 즉시 상태 안내가 뜬다.
     · 사용자가 공유 시트를 스스로 취소(AbortError)한 경우에는 자동 다운로드를 하지 않는다.
       원하면 결과 패널의 「⬇ 다운로드」를 누르면 된다. 미지원·차단(NotAllowedError 등)일 때만 대체한다. */

  /* out.doc — 이 결과 패널을 만든 바로 그 문서(스냅샷). 「인쇄 창 열기」는 편집 중인
     상태가 아니라 이 문서를 인쇄한다(패널 내용과 인쇄물이 어긋나지 않게). */
  /* R8 — 결과 패널 불변 가드: panelId(패널 세대) + 원천별 review/list/membership/guardEpoch 스코프.
     목록 clear · 검토 OFF→ON · 계정 전환 · 문서 세대 변경 뒤에는 이전 패널의 다운로드/공유/인쇄가 실행되지 않는다. */
  var out = { kind: '', blob: null, name: '', url: '', pages: 0, doc: null, withEvidence: false, panelId: 0, guard: null };
  var outPanelSeq = 0;
  var outBusy = false;
  /* 이 페이지에서 만드는 PDF 의 A4 배율 — 모바일 WebKit 피크 메모리를 낮춘다(893×1263px) */
  var PDF_SCALE = 1.5;

  function fmtBytes(n) {
    if (!n) return '0 KB';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }
  function isIOS() {
    return /iP(hone|ad|od)/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  /* 카카오톡·피클·SNS 등 인앱 브라우저 — 인쇄 창이 열리지 않는 환경 */
  function isInApp() {
    var ua = navigator.userAgent || '';
    if (/KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|Line\/|DaumApps|everytimeApp|WhatsApp|Snapchat|Pickle/i.test(ua)) return true;
    return isIOS() && !/Safari\//.test(ua);
  }

  function setOutStatus(msg, kind) {
    var el = $('outStatus');
    if (!el) return;
    if (!msg) { el.className = 'hidden'; el.textContent = ''; return; }
    el.textContent = msg;
    el.className = 'mt-2 rounded-xl border px-3 py-2 text-[11.5px] leading-relaxed ' + (
      kind === 'err' ? 'bg-rose-50 border-rose-200 text-rose-800' :
      kind === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' :
      kind === 'busy' ? 'bg-amber-50 border-amber-200 text-amber-900' :
      'bg-slate-50 border-slate-200 text-slate-700');
  }

  function outPanelValid() {
    if (!out.blob || !out.panelId) return false;
    if (transitionGate.active) return false;
    if (typeof out.guard !== 'function') return false;
    try { return !!out.guard(); } catch (e) { return false; }
  }
  function currentPanelGuard() {
    var id = out.panelId;
    return function () { return id > 0 && out.panelId === id && outPanelValid(); };
  }
  /* 무효가 된 출력 패널·인쇄 티켓을 즉시 닫아 이전 파일/구 인쇄 내용이 남지 않게 한다 */
  function invalidateStaleOutput() {
    if (out.blob && !outPanelValid()) { closeOutPanel(); setOutStatus(''); }
    if (printTicket && !printTicketValid(printTicket)) disarmPrintRoot();
  }

  function closeOutPanel() {
    var p = $('outPanel');
    if (p) p.classList.add('hidden');
    if (out.url) { try { URL.revokeObjectURL(out.url); } catch (e) { /* ignore */ } }
    out.url = ''; out.blob = null; out.kind = ''; out.pages = 0; out.doc = null; out.withEvidence = false;
    out.panelId = 0; out.guard = null;
  }

  /* 페이지를 닫거나 다른 곳으로 갈 때 남은 blob: URL 을 해제한다(누적 누수 방지) */
  function releaseOutUrls() {
    if (out.url) { try { URL.revokeObjectURL(out.url); } catch (e) { /* ignore */ } }
    out.url = '';
    out.blob = null;
    out.doc = null;
    out.panelId = 0; out.guard = null;
  }
  try {
    window.addEventListener('pagehide', releaseOutUrls);
    window.addEventListener('beforeunload', releaseOutUrls);
  } catch (e) { /* ignore */ }

  function canShareFile(blob, name) {
    try {
      if (!navigator.share || !navigator.canShare || typeof File === 'undefined') return false;
      var f = new File([blob], name, { type: blob.type });
      return !!navigator.canShare({ files: [f] });
    } catch (e) { return false; }
  }

  /* 공유 시트로 넘긴다. 결과를 문자열로 알려 준다.
       'shared'      공유(파일에 저장) 완료
       'canceled'    사용자가 스스로 취소(AbortError) — 자동 다운로드 금지
       'unsupported' 공유 API 없음
       'blocked'     활성화 만료·차단(NotAllowedError 등)
       'failed'      그 밖의 오류 */
  function shareOut(guard) {
    if (!out.blob) return Promise.resolve('failed');
    var snapshot = { blob: out.blob, name: out.name, type: out.blob.type };
    var f;
    try { f = new File([snapshot.blob], snapshot.name, { type: snapshot.type }); } catch (e) { return Promise.resolve('failed'); }
    if (!navigator.share) return Promise.resolve('unsupported');
    return navigator.share({ files: [f], title: snapshot.name, text: 'HSE JSA — ' + snapshot.name })
      .then(function () {
        /* 비동기 공유 완료 시점 — 패널이 이미 비워졌거나 검토/목록이 바뀌었으면 stale 성공 알림을 띄우지 않는다 */
        if (!guard || guard()) setOutStatus('공유했습니다 — 「파일에 저장」으로 보관할 수 있습니다.', 'ok');
        return 'shared';
      })
      .catch(function (e) {
        var n = e && e.name;
        /* 사용자가 공유 시트를 닫아 취소한 경우 — 원치 않는 저장을 대신 하지 않는다 */
        if (n === 'AbortError') return 'canceled';
        if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'InvalidStateError') return 'blocked';
        return 'failed';
      });
  }

  /* 공유 결과에 따른 안내·대체 경로 — PDF 와 Excel 이 같은 규칙을 쓴다.
     'canceled'(사용자 취소)는 자동 다운로드 금지, 나머지 실패만 다운로드로 대체한다. */
  function handleShareResult(st, kind, guard) {
    if (guard && !guard()) return;
    var isX = kind === 'xlsx';
    var label = isX ? 'Excel' : 'PDF';
    if (st === 'shared') {
      toast(isX
        ? '공유 시트에서 Excel 앱이나 「파일에 저장」을 고르세요.'
        : '공유 시트에서 「파일에 저장」을 고르면 PDF로 보관됩니다.', 'ok');
      return;
    }
    if (st === 'canceled') {
      setOutStatus('공유를 취소했습니다. 저장하려면 「⬇ 다운로드」를 눌러 주세요.', '');
      return;
    }
    if (st === 'unsupported') {
      if (downloadOut()) toast('이 브라우저는 공유를 지원하지 않아 ' + label + ' 파일을 내려받았습니다.', 'ok');
      return;
    }
    if (st === 'blocked') {
      /* 공유 시트를 열 수 없는 환경(활성화 만료·인앱 브라우저) — 다운로드로 대신한다 */
      if (downloadOut()) toast('공유 시트를 열 수 없어 ' + label + ' 파일을 내려받았습니다. 열리지 않으면 「⬇ 다운로드」를 눌러 주세요.', 'ok');
      return;
    }
    /* 공유를 열지 못해 다운로드로 대신한 경우 — 실제로 내려받기에 성공했을 때만 성공 안내 */
    if (downloadOut()) toast('공유를 열지 못해 ' + label + ' 파일을 내려받았습니다.', 'ok');
  }

  function downloadOut() {
    if (!outPanelValid()) {
      var why1 = outInvalidMessage();
      closeOutPanel();
      setOutStatus(why1, 'err');
      return false;
    }
    try {
      var url = out.url || URL.createObjectURL(out.blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = out.name;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      /* 패널 URL 은 계속 쓰므로, 임시로 만든 URL 만 잠시 뒤 해제한다 */
      if (url !== out.url) setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }, 4000);
      return true;
    } catch (e) {
      console.warn(e);
      setOutStatus('파일을 내려받지 못했습니다. 「공유 · 파일에 저장」을 다시 시도하거나 「⬇ 다운로드」를 눌러 주세요.', 'err');
      return false;
    }
  }

  /* 패널이 무효가 된 이유를 사용자에게 그대로 알린다(저장 레코드 삭제·변경·계정 불일치·검토 변경) */
  function outInvalidMessage() {
    var w = '';
    try { w = (out.guard && out.guard.why) ? String(out.guard.why) : ''; } catch (e) { w = ''; }
    return w || '이전 출력은 검토 상태나 목록이 바뀌어 무효입니다. 다시 검토한 뒤 출력하세요.';
  }

  function openOut() {
    if (!outPanelValid()) { var why2 = outInvalidMessage(); closeOutPanel(); setOutStatus(why2, 'err'); return; }
    if (!out.url) return;
    var w = window.open(out.url, '_blank');
    if (!w) toast('새 탭이 차단되었습니다. 「다운로드」를 눌러 주세요.', 'err');
  }

  /* 출력 결과 패널 — 만든 파일을 공유·다운로드·새 탭·인쇄로 전달한다 */
  function showOutPanel(kind, blob, name, pages, doc, withEvidence, guard) {
    if (out.url) { try { URL.revokeObjectURL(out.url); } catch (e) { /* ignore */ } }
    out.kind = kind; out.blob = blob; out.name = name; out.pages = pages || 0;
    out.doc = kind === 'pdf' && doc ? JSON.parse(JSON.stringify(doc)) : null;
    out.withEvidence = !!withEvidence;
    out.panelId = ++outPanelSeq;
    out.guard = typeof guard === 'function' ? guard : null;
    out.url = URL.createObjectURL(blob);

    var p = $('outPanel');
    if (!p) return;
    p.classList.remove('hidden');
    var t = $('outTitle'), meta = $('outMeta'), hint = $('outHint'), pr = $('outPrint'), sh = $('outShare');
    if (t) t.textContent = kind === 'pdf' ? '📄 PDF 준비 완료' : '📊 Excel 준비 완료';
    if (meta) {
      meta.textContent = name + ' · ' + fmtBytes(blob.size) +
        (kind === 'pdf' && out.pages ? ' · ' + out.pages + '쪽' : '') +
        (kind === 'pdf' ? ' · A4 세로' : '');
    }
    if (pr) pr.classList.toggle('hidden', kind !== 'pdf');
    if (sh) sh.classList.toggle('hidden', !canShareFile(blob, name));
    if (hint) {
      hint.textContent = kind === 'pdf'
        ? (isInApp()
          ? '지금 인앱 브라우저라 인쇄 창이 열리지 않습니다. 「공유 · 파일에 저장」으로 PDF를 저장하거나 「다운로드」를 눌러 주세요.'
          : '인쇄 창이 열리지 않으면 「공유 · 파일에 저장」 또는 「다운로드」로 PDF를 저장하세요. (아이폰은 공유 → 「파일에 저장」)')
        : '파일이 자동으로 열리지 않으면 「공유 · 파일에 저장」으로 Excel 앱에 보내거나 「다운로드」를 눌러 주세요.';
    }
    try { p.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------ 문서 → PDF 모델 (화면·인쇄와 같은 값) */
  /* --------------------------------- 승인 띠 — 출력할 문서(doc)의 상태에서 읽는다
     예전에는 화면의 현재 편집 상태(JSA.state.current)를 썼기 때문에, 저장 목록에서
     만든 PDF 나 결과 패널을 만든 뒤 편집기를 바꿔 버리면 승인 띠가 문서와 어긋났다.
     이제 doc.record = { id, status, workflow }(만든 저장 레코드의 스냅샷)에서 계산해
     PDF·인쇄본·패널이 항상 같은 문서 상태를 가리킨다. */
  var STAMP_LABEL = { draft: '임시저장', reviewed: '검토완료', approved: '승인완료', rejected: '반려' };
  /* 저장된 문서인데 화면 내용이 저장본과 다를 때(수정 후 미저장)의 표기.
     화면 승인 띠·승인 바·PDF·인쇄본이 모두 이 한 글자를 쓴다. */
  var STAMP_EDITED = '수정됨 — 재검토/저장 필요';

  /* jsa-p45.js 의 fmtDate 와 같은 표기(YYYY-MM-DD HH:mm) */
  function fmtStampDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) +
      ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }

  /* 저장 레코드 → 승인 띠 { label, by, at } — 화면(jsa-p45)·PDF·인쇄본이 공유하는 유일한 규칙
     · approved·rejected·reviewed 는 **그 상태를 만든 기록만** 쓴다. 승인 기록이 없는데
       검토자(reviewed)를 승인자 자리에 대신 넣지 않는다(미승인 문서를 승인된 것처럼 보이지 않게).
     · draft(임시저장)는 검토자·승인자 정보를 붙이지 않는다.
     · 저장본과 화면 내용이 다르면(edited) 승인 상태 대신 「수정됨 — 재검토/저장 필요」. */
  function stampOfRec(rec, edited) {
    var st = (rec && STAMP_LABEL[rec.status]) ? rec.status : 'draft';
    var wf = (rec && rec.workflow && typeof rec.workflow === 'object' && !Array.isArray(rec.workflow)) ? rec.workflow : {};
    var when = null;
    if (st === 'approved') when = wf.approved || null;
    else if (st === 'rejected') when = wf.rejected || null;
    else if (st === 'reviewed') when = wf.reviewed || null;
    var saved = !!(rec && rec.id);
    var dirty = !!(saved && edited);
    return {
      label: saved ? (dirty ? STAMP_EDITED : STAMP_LABEL[st]) : (st === 'draft' ? '미승인 초안' : STAMP_LABEL[st]),
      by: (!dirty && when && when.by) ? String(when.by) : '',
      at: (!dirty && when && when.at) ? fmtStampDate(when.at) : ''
    };
  }

  /* 출력 문서(doc) → 승인 띠. doc.record 가 없으면 아직 저장하지 않은 초안이다. */
  function stampOfDoc(doc) { return stampOfRec(doc && doc.record, doc && doc.edited); }

  /* 화면(jsa-p45.js)도 이 함수를 쓴다 — 세 곳의 표시 규칙이 갈라지지 않게 */
  JSA.stampOfRecord = function (rec, edited) { return stampOfRec(rec, edited); };
  JSA.stampEditedLabel = STAMP_EDITED;

  function buildPrintModel(doc, withEvidence) {
    var v = itemValues(doc);
    var m = doc.meta || {};
    return {
      meta: { date: m.date || '', docNo: m.docNo || '', rev: m.rev || '0' },
      taskName: v.taskName || '',
      items: ITEMS.map(function (it) {
        var lc = it.labelCols.split(':'), vc = it.valCols.split(':');
        return {
          no: it.no,
          label: it.label,
          value: v[it.key] || '',
          labelCols: [colIndex(lc[0]), colIndex(lc[1])],
          valCols: [colIndex(vc[0]), colIndex(vc[1])],
          span: it.rows[1] - it.rows[0] + 1
        };
      }),
      phases: (doc.phases || []).map(function (ph) {
        var rows = (ph.rows || []).filter(rowHasText);
        if (!rows.length) rows = [blankRow()];
        return {
          phase: ph.phase,
          rows: rows.map(function (r) {
            var t = rowText(r, withEvidence);
            var hs = rowHazards(r);
            var ed = evidenceDisplay(r);
            var evOut = '';
            if (withEvidence && t.evidence) evOut = ed.text + ((ed.label === '확인 불가' && ed.raw) ? ' (원문: ' + ed.raw + ')' : '');
            return {
              task: t.task,
              /* 첫 쌍은 예전 필드에도 그대로 — hazard/measure 만 읽는 코드와 호환 */
              hazard: hs[0] ? hazardOutText(hs[0], methodKindOf(doc)) : '',
              measure: hs[0].measure,
              hazards: hs.map(function (hz) { return { hazard: hazardOutText(hz, methodKindOf(doc)), measure: trim(hz.measure) }; }),
              evidence: evOut,
              evidenceStatus: trim(r.evidenceStatus || ''),
              evidenceLabel: ed.label
            };
          })
        };
      }),
      stamp: stampOfDoc(doc),
      title: methodTitleOf(doc),
      methodKind: methodKindOf(doc),
      basis: normBasis(doc && doc.basis),
      note: docNoteLines(doc).join('\n')
    };
  }

  function busyButton(id, on) {
    var b = $(id);
    if (!b) return;
    if (on) b.setAttribute('aria-busy', 'true');
    else b.removeAttribute('aria-busy');
  }

  /* ------------------------------------------------ PDF 만들기 (주 출력 경로) */
  /* PDF 생성 실패 안내 — 지금 화면에서 실제로 쓸 수 있는 복구 방법만 알린다.
     결과 패널·「인쇄 창 열기」 버튼은 생성이 실패하면 숨겨져 있으므로 그 버튼을
     가리키지 않는다(숨은 UI를 누르라고 하면 사용자는 무반응을 다시 겪는다). */
  function pdfFailMessage(e) {
    var msg = (e && e.message) ? e.message : String(e);
    var code = e && e.code;
    var parts = ['⛔ PDF를 만들지 못했습니다: ' + msg];
    if (code === 'HEADER_TOO_LONG' || code === 'TOO_MANY_PAGES') {
      parts.push('작업명·기본정보·문서번호·승인 띠 길이를 줄인 뒤 「PDF / 인쇄」를 다시 눌러 주세요.');
    } else {
      parts.push('잠시 뒤 「PDF / 인쇄」 버튼을 다시 눌러 재시도할 수 있습니다.');
      parts.push(isInApp()
        ? '인앱 브라우저에서는 브라우저 인쇄가 열리지 않으니 Safari 에서 열어 다시 시도해 주세요.'
        : '브라우저 메뉴의 「인쇄」로 PDF 저장을 시도할 수도 있습니다.');
    }
    return parts.join(' ');
  }

  /* 저장 목록 화면 안의 출력 안내 — 결과 패널(#outPanel)은 ① 작성 탭에 있어 목록에서는
     보이지 않는다. 목록에서 출력이 실패하면 그 자리에서 이유와 「다시 시도」를 남긴다.
     (이전에 성공해 남은 패널의 공유·다운로드·인쇄 버튼은 새 시도 전에 닫는다) */
  var listRetry = null;

  function clearListNotice() {
    listRetry = null;
    var box = $('histOutNotice');
    if (!box) return;
    box.classList.add('hidden');
    box.innerHTML = '';
  }

  function listOutputNotice(kind, rec, err) {
    var box = $('histOutNotice');
    if (!box) return;
    listRetry = { kind: kind, rec: rec };
    var label = kind === 'xlsx' ? 'Excel' : 'PDF';
    var msg = (err && err.message) ? err.message : String(err || '');
    box.className = 'mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] leading-relaxed text-rose-800';
    box.innerHTML = '<div class="flex flex-wrap items-start gap-2">' +
      '<div class="min-w-0 flex-1"><b>⛔ ' + label + '를 만들지 못했습니다.</b> ' + esc(msg) +
      '<span class="block text-[10.5px] text-rose-700">목록으로 돌아오지 않고 이 자리에서 바로 다시 시도할 수 있습니다.</span></div>' +
      '<button type="button" data-histretry="1" class="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11.5px] font-bold">↻ 다시 시도</button>' +
      '<button type="button" data-histnotice="close" class="px-2.5 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-700 text-[11.5px] font-bold">닫기</button></div>';
    try { box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* ignore */ }
  }

  function retryListOutput() {
    var r = listRetry;
    if (!r || !r.rec) return;
    if (r.kind === 'xlsx') exportRecXlsx(r.rec);
    else exportRecPdf(r.rec);
  }

  function exportPdf(docArg, opts) {
    opts = opts || {};
    if (!docArg && riskDbGateBlocked()) return;
    if (docArg) { var evBp = evalOutputBlocked(docArg); if (evBp.blocked) { toast(evBp.message, 'err'); return; } }
    if (transitionGate.active) { toast('계정 전환 중에는 출력할 수 없습니다. 잠시 후 다시 시도해 주세요.', 'warn'); return; }
    if (!docArg && !gateReview()) return;
    /* 평가 방식(빈도×강도·체크리스트·3단계 등)을 골랐으면 「PDF / 인쇄」도 그 방식의 평가표를 인쇄 창(PDF 저장)으로 연다 */
    if (!docArg && window.JSAEval && window.JSAEval.isActive && window.JSAEval.isActive() && typeof window.JSAEval.printPdf === 'function') {
      window.JSAEval.printPdf();
      return;
    }
    var acct = accountToken();
    var ticket = !docArg ? reviewTicket() : null;
    var allowed = function(){return accountStillValid(acct) && (opts.reviewGuard ? opts.reviewGuard() : (!!docArg || reviewTicketValid(ticket)));};
    var panelBase = function(){
      if (!accountStillValid(acct)) { panelBase.why = '계정이 바뀌어 이전 출력은 무효입니다.'; return false; }
      var ok = opts.reviewGuard ? !!opts.reviewGuard() : (!!docArg ? true : reviewTicketValid(ticket));
      if (!ok) panelBase.why = (opts.reviewGuard && opts.reviewGuard.why) ? opts.reviewGuard.why : '검토 상태가 바뀌어 이전 출력은 무효입니다.';
      else panelBase.why = '';
      return ok;
    };
    panelBase.why = '';
    if (!allowed()) {
      if (accountStillValid(acct)) toast('검토 완료 후 출력할 수 있습니다.', 'err');
      return;
    }
    if (outBusy) { toast('PDF를 만드는 중입니다…'); return; }
    /* 이전에 성공해 남아 있던 결과 패널(공유·다운로드·인쇄)은 이번 시도와 다른 문서일 수 있다.
       새로 만들기 전에 닫아 두어, 실패했을 때 옛 패널을 보고 성공했다고 오해하지 않게 한다. */
    closeOutPanel();
    if (opts.listRec) clearListNotice();
    outBusy = true;
    /* 이 시점의 문서를 그대로 복사해 둔다 — 만든 PDF 와 「인쇄 창 열기」가 같은 문서가 된다 */
    var doc = JSON.parse(JSON.stringify(docArg || currentDoc()));
    var name = fileName(doc, 'pdf');

    /* ① 누르자마자 안내 — 무반응으로 끝나지 않는다 */
    setOutStatus('PDF 저장 준비 중… (A4 양식으로 만드는 중)', 'busy');
    toast('인쇄 / PDF 저장 준비 중…');
    busyButton('btnPdf', true);

    function finishBusy() {
      if (accountStillValid(acct)) { outBusy = false; busyButton('btnPdf', false); }
    }

    var task;
    try {
      if (!window.JSAPdf || (typeof JSAPdf.build !== 'function' && typeof JSAPdf.buildAsync !== 'function')) {
        throw new Error('PDF 생성기(js/jsa-pdf.js)를 불러오지 못했습니다');
      }
      if (!JSAPdf.isSupported()) throw new Error('이 브라우저는 PDF 생성(캔버스)을 지원하지 않습니다');
      var model = buildPrintModel(doc, state.showEvidence);
      if (typeof JSAPdf.buildAsync === 'function') {
        /* 쪽을 그릴 때마다 UI 에 양보하고, 45초 안에 끝나지 않으면 중단한다 */
        task = JSAPdf.buildAsync(model, { scale: PDF_SCALE, fileName: name, timeoutMs: 45000 });
      } else {
        /* 예전 생성기만 있는 경우 — 한 프레임 양보 뒤 동기 생성 */
        task = new Promise(function (resolve, reject) {
          requestAnimationFrame(function () {
            setTimeout(function () {
              try { resolve(JSAPdf.build(model, { scale: PDF_SCALE, fileName: name })); } catch (e) { reject(e); }
            }, 0);
          });
        });
      }
    } catch (e) {
      if (!accountStillValid(acct)) return;
      var m0 = (e && e.message) ? e.message : String(e);
      setOutStatus(pdfFailMessage(e), 'err');
      toast('PDF 생성 실패: ' + m0, 'err');
      if (opts.listRec) listOutputNotice('pdf', opts.listRec, e);
      finishBusy();
      return;
    }

    task.then(function (res) {
      /* PDF를 그리는 사이 계정이 바뀌었으면 이전 계정 문서를 새 계정 화면·공유 시트로 내보내지 않는다 */
      if (!accountStillValid(acct)) return;
      if (!allowed()) { closeOutPanel(); setOutStatus('검토 상태가 바뀌었습니다. 다시 검토한 뒤 출력하세요.', 'err'); return; }
      if (!res || !res.blob || !res.blob.size) throw new Error('PDF 파일이 비어 있습니다');
      if (opts.listRec) clearListNotice();
      showOutPanel('pdf', res.blob, name, res.pages, doc, state.showEvidence, panelBase);
      var panelGuard = currentPanelGuard();
      setOutStatus('✅ PDF 준비 완료 — ' + res.pages + '쪽 · ' + fmtBytes(res.blob.size) +
        (isInApp() ? ' · 인앱 브라우저에서는 「공유 · 파일에 저장」을 눌러 주세요.' : ''), 'ok');
      toast('PDF 준비 완료 — 「공유 · 파일에 저장」 또는 「다운로드」로 저장하세요.', 'ok');
      /* 파일이 나온 시점에 버튼 상태를 풀어 준다(공유 시트를 오래 열어 둬도 진행 표시가 남지 않게) */
      finishBusy();

      /* ② 아이폰: 공유 시트(파일에 저장·프린트) → 공유를 못 쓰거나 막혔을 때만 다운로드.
         사용자가 스스로 취소(AbortError)하면 다운로드하지 않고 패널의 「⬇ 다운로드」를 남긴다. */
      if (!canShareFile(res.blob, name)) {
        if (!panelGuard()) return;
        if (downloadOut() && panelGuard()) toast('PDF 파일을 내려받았습니다. 열리지 않으면 위 버튼을 눌러 주세요.', 'ok');
        return;
      }
      return shareOut(panelGuard).then(function (st) {
        if (panelGuard()) handleShareResult(st, 'pdf', panelGuard);
      }, function (e) {
        console.error(e);
        if (panelGuard()) handleShareResult('failed', 'pdf', panelGuard);
      });
    }).catch(function (e) {
      if (!accountStillValid(acct)) return;
      console.error(e);
      var msg = (e && e.message) ? e.message : String(e);
      setOutStatus(pdfFailMessage(e), 'err');
      toast('PDF 생성 실패: ' + msg, 'err');
      if (opts.listRec) listOutputNotice('pdf', opts.listRec, e);
    }).then(finishBusy, finishBusy);
  }

  /* 저장 목록의 카드에서 바로 PDF 를 만든다 — 실패하면 목록 화면 안에 이유·재시도 */
  function exportRecPdf(rec) {
    var snap = recSnapshot(rec);
    var why = recFreshBlock(snap);
    if (why) { toast(why, 'err'); return; }
    var cur = freshRecFor(snap) || rec;
    return exportPdf(docFromRec(cur), { listRec: cur, reviewGuard: recPanelGuard(cur) });
  }

  /* 결과 패널의 「🖨 인쇄 창 열기」 — 패널을 만든 그 문서(out.doc)를 그대로 인쇄한다.
     편집기에서 그 뒤에 값을 바꿨거나 저장 목록에서 만든 PDF 라도 인쇄물이 패널과 같다. */
  function printPanel() {
    if (!outPanelValid()) { var why3 = outInvalidMessage(); closeOutPanel(); setOutStatus(why3, 'err'); return; }
    if (out.kind !== 'pdf' || !out.doc) {
      toast('인쇄할 문서가 없습니다. 먼저 PDF를 만들어 주세요.', 'err');
      return;
    }
    var fin = printDocFor(out.doc, out.withEvidence, currentPanelGuard());
    var outcome = (fin && typeof fin.outcome === 'function') ? fin.outcome() : 'aborted';
    if (outcome !== 'launched') {
      if (outcome === 'failed') {
        /* window.print() 가 오류를 던진 경우 — 성공 안내를 띄우지 않는다(printHtmlFor 가 오류 토스트) */
        setOutStatus('인쇄 창을 열지 못했습니다. 「공유 · 파일에 저장」이나 「⬇ 다운로드」로 저장하세요.', 'err');
      } else {
        var why4 = outInvalidMessage();
        closeOutPanel();
        setOutStatus(why4, 'err');
      }
      return;
    }
    var sh = $('outShare');
    var shareVisible = !!(sh && !sh.classList.contains('hidden'));
    setOutStatus('인쇄 창을 열었습니다.' +
      (shareVisible
        ? ' 열리지 않으면 위 「공유 · 파일에 저장」 또는 「⬇ 다운로드」를 눌러 저장하세요.'
        : ' 열리지 않으면 위 「⬇ 다운로드」를 눌러 저장하세요.'), '');
  }

  /* 문서 하나를 A4 양식으로 인쇄(브라우저 인쇄 → PDF 저장) — 보조 경로.
     iOS Safari 는 클릭 제스처(User Activation) 안에서 window.print() 를 호출해야
     인쇄 시트를 연다. 양식 렌더 → 동기 리플로우 → window.print() 를 한 호출에서 끝낸다. */
  function printDocFor(doc, withEvidence, guard) {
    /* 이 문서(doc)의 저장 상태로 승인 띠를 만든다 — PDF 와 같은 내용.
       R8 — 저장 목록·일괄 항목에서 만든 패널 문서(out.doc)는 현재 편집기(state.doc)와 비교하지 않고
       패널 불변 가드(panelId·membership·guardEpoch)와 그 문서 서명에만 묶는다. */
    return printHtmlFor(formHtml(doc, { withEvidence: withEvidence, stamp: stampOfDoc(doc), noRowspan: true, forPrint: true }), {
      source: 'out', docSig: printDocSig(doc),
      guard: typeof guard === 'function' ? guard : function () { return !!(state.doc && printDocSig(state.doc) === printDocSig(doc)); }
    });
  }

  /* R7 P1 — 인쇄 티켓: #printRoot 내용을 계정·문서 세대·문서번호/리비전에 결박한다.
     인쇄 종료(afterprint·matchMedia·포커스·타임아웃)·계정 초기화·문서 clear·검토 무효화 시
     즉시 #printRoot 를 비우고 disarm 한다(구 내용이 다음 인쇄에 남지 않게). iOS 동기 window.print() 는 유지. */
  var printTicket = null, printTicketSeq = 0;
  function printDocSig(doc) {
    if (!doc || !doc.meta) return '';
    return String(doc.meta.docNo || '') + '|' + String(doc.meta.rev || '') + '|' + String(doc.meta.taskName || '');
  }
  /* R8 — 인쇄 티켓은 인쇄 원천(source)마다 자체 스코프로 검증한다.
       editor  : 지금 편집기 문서(state.doc)의 서명(문서번호|리비전|작업명) 비교 (+ 필요 시 검토 체크)
       out     : 결과 패널 문서(out.doc) 스냅샷 — 패널 불변 가드(panelId·membership·guardEpoch)로만 검증
       batch   : 일괄 검토 완료 항목 — 목록 배열·항목 위치·문서 참조·항목별 guardEpoch
       saved   : 저장 레코드 — 해당 doc/guard 는 호출자가 넘긴 guard(rec membership + recOutputBlock)
       eval·formfit : 평가표·회사 양식 — guard(reviewTicketValid(ticket) + 계정/문서 세대 키)
     저장·일괄·평가표·양식·패널 인쇄는 무관한 현재 편집기(state.doc)와 비교하지 않는다.
     인쇄 종료(afterprint·matchMedia·포커스·타임아웃)·계정 초기화·문서 clear·검토 무효화 시
     즉시 #printRoot 를 비우고 disarm 한다. iOS 동기 window.print() 는 유지한다. */
  function printTicketLive(t) {
    if (!t || !t.active || t.seq !== printTicketSeq) return false;
    if (transitionGate.active) return false;
    if (t.accountEpoch !== (state.accountEpoch || 0) || t.uid !== currentUid()) return false;
    if (t.docEpoch !== state.docEpoch) return false;
    if (t.batchGen !== ((state.batch && state.batch.gen) || 0)) return false;
    if (t.batchPrint) {
      if (!Array.isArray(t.batchItems) || !t.batchItems.length) return false;
      if (!t.batchItems.every(function (x) { return x && x.ref && state.batch.items.indexOf(x.ref) >= 0 && x.ref.reviewed === true && !!x.ref.doc && (x.ref.guardEpoch || 0) === x.epoch; })) return false;
    } else if (!t.source || t.source === 'editor') {
      if (!state.doc || printDocSig(state.doc) !== t.docSig) return false;
    }
    if (t.source && t.source !== 'editor' && t.source !== 'batch') {
      if (typeof t.guard !== 'function' || !t.guard()) return false;
    }
    if (t.reviewNeed && !($('chkReviewed') && $('chkReviewed').checked)) return false;
    return true;
  }
  function printTicketValid(t) {
    if (!printTicketLive(t)) return false;
    var root = $('printRoot');
    return !!(root && root.innerHTML && root.innerHTML.trim());
  }
  function disarmPrintRoot() {
    printTicketSeq++;
    printTicket = null;
    try { document.body.classList.remove('print-jsa'); } catch (e) { /* ignore */ }
    var root = $('printRoot');
    if (root) { try { root.innerHTML = ''; } catch (e) { root.innerHTML = ''; } }
  }
  JSA.disarmPrintRoot = disarmPrintRoot;
  JSA.printTicketState = function () {
    return { valid: printTicketValid(printTicket), hasRoot: !!($('printRoot') && ($('printRoot').innerHTML || '').trim()), seq: printTicketSeq, active: !!printTicket, source: printTicket ? (printTicket.source || 'editor') : '' };
  };

  /* 인쇄용 HTML 을 한 번에 인쇄한다 — standard(패널·편집기), 일괄, 평가표(eval), 회사 양식(formfit) 모두 이 헬퍼를 쓴다.
     opts: { source, docSig, reviewNeed, batchPrint, batchItems, guard, deferMs }
     · deferMs=0/없음 → 같은 호출 안에서 동기 window.print() (iOS 사용자 제스처 유지)
     · deferMs>0 → 그 시간 뒤 launch (데스크톱 평가표·양식의 60ms 지연, launch 직전 티켓/가드 재확인)
     반환값: 인쇄 세션을 정리하는 finish() 함수 (호출자가 취소할 때 사용) */
  function printHtmlFor(html, opts) {
    opts = opts || {};
    var root = $('printRoot');
    if (!root) return null;
    disarmPrintRoot();   /* 이전 티켓·내용은 즉시 무효화·비움 */
    if (!html || !String(html).trim()) return null;
    var ticket = {
      seq: ++printTicketSeq, active: true,
      accountEpoch: state.accountEpoch || 0, uid: currentUid(),
      docEpoch: state.docEpoch,
      batchGen: (state.batch && state.batch.gen) || 0,
      source: opts.source || 'editor',
      docSig: opts.docSig != null ? opts.docSig : printDocSig(state.doc),
      reviewNeed: !!opts.reviewNeed,
      batchPrint: !!opts.batchPrint,
      batchItems: opts.batchItems || null,
      guard: typeof opts.guard === 'function' ? opts.guard : null
    };
    printTicket = ticket;

    var mq = (window.matchMedia ? window.matchMedia('print') : null);
    var mqHandler = null, focusHandler = null, timer = null, delayed = null, ended = false;
    var outcome = 'pending';   /* pending → launched(실제 window.print 호출 성공) / failed(오류) / aborted(가드 실패) */
    function finish() {
      if (ended) return;
      ended = true;
      if (timer) { clearTimeout(timer); timer = null; }
      if (delayed) { clearTimeout(delayed); delayed = null; }
      window.removeEventListener('afterprint', finish);
      if (mq && mqHandler) {
        if (mq.removeEventListener) mq.removeEventListener('change', mqHandler);
        else if (mq.removeListener) mq.removeListener(mqHandler);
      }
      if (focusHandler) { window.removeEventListener('focus', focusHandler); focusHandler = null; }
      /* 이 티켓이 아직 현재일 때만 비운다 — 새 인쇄가 이미 시작됐으면 그 내용은 지우지 않는다 */
      if (printTicket === ticket) disarmPrintRoot();
    }
    finish.outcome = function () { return outcome; };
    function launch() {
      delayed = null;
      if (!printTicketLive(ticket)) { outcome = 'aborted'; finish(); return; }
      root.innerHTML = html;
      document.body.classList.add('print-jsa');
      void root.offsetHeight;   /* 인쇄용 스타일 적용을 동기로 끝낸다 */
      window.addEventListener('afterprint', finish);
      if (mq) {
        mqHandler = function (e) { if (!e.matches) finish(); };  /* 인쇄 모드가 끝나면 해제 */
        if (mq.addEventListener) mq.addEventListener('change', mqHandler);
        else if (mq.addListener) mq.addListener(mqHandler);
      }
      /* 인쇄 창을 닫고 돌아오면 정리(미리보기 시트가 열린 동안에는 mq.matches 가 true) */
      focusHandler = function () {
        setTimeout(function () { if (!mq || !mq.matches) finish(); }, 300);
      };
      window.addEventListener('focus', focusHandler);
      timer = setTimeout(finish, 20000);
      try {
        window.print();
        outcome = 'launched';
      } catch (err) {
        outcome = 'failed';
        finish();
        toast('인쇄 창을 열지 못했습니다. 「공유 · 파일에 저장」이나 「다운로드」를 이용해 주세요.', 'err');
      }
    }
    if (opts.deferMs > 0) delayed = setTimeout(launch, opts.deferMs);
    else launch();
    return finish;
  }
  JSA.printHtmlFor = printHtmlFor;

  /* ------------------------------------------------------------- 출력 게이트 */
  /* 한 곳의 검토 완료 상자를 화면 가운데로 올리고 잠깐 강조한다 */
  function flashReviewBox() {
    var box = $('reviewGate') || ($('chkReviewed') && $('chkReviewed').closest('label'));
    if (!box) return;
    try { box.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { box.scrollIntoView(); }
    box.classList.add('review-flash');
    setTimeout(function () { box.classList.remove('review-flash'); }, 1900);
    var check = $('chkReviewed');
    if (check) { try { check.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
  }

  function gateReview() {
    if (riskDbGate()) { toast('미승인 검토 전용 초안입니다 — 다운로드·현장적용이 차단됩니다. 검토·열람만 가능합니다.', 'warn'); return false; }
    /* 미확인 기본값·계산 보류가 남으면 검토 완료 체크와 무관하게 최종 출력 차단(검토 티켓이 미확인을 지우지 않는다) */
    var evGate = evalGateActive(state.doc);
    if (evGate && evGate.blocked) { toast(evGate.message, 'err'); flashReviewBox(); return false; }
    if (state.doc && $('chkReviewed') && $('chkReviewed').checked) return true;
    if (!state.doc) {
      toast('먼저 AI 분석을 실행하거나 작업 정보를 입력해 주세요.', 'err');
      var first = $('fTaskName') || $('dropZone');
      if (first) {
        try { first.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
        try { first.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      }
      return false;
    }
    toast('「검토 완료」에 체크한 뒤 출력할 수 있습니다.', 'err');
    flashReviewBox();
    return false;
  }

  /* 저장 목록 카드의 출력 게이트 — 편집기의 「검토 완료」와 같은 뜻을 저장된 상태에서 판단한다.
     검토완료(reviewed)·승인완료(approved)만 출력할 수 있고, 임시저장(draft)은 검토 전,
     반려(rejected)는 보완 전이므로 둘 다 막고 이유를 알린다. */
  function recOutputBlock(rec) {
    var st = rec && rec.status;
    if (st === 'rejected') {
      return '반려된 문서입니다 — 내용을 수정하고 검토를 다시 받은 뒤 출력할 수 있습니다.';
    }
    /* 저장된 레코드에 미확인 기본값·계산 보류·미검증 메모가 남아 있으면 검토완료 표시만으로 출력하지 않는다 */
    if (rec && (st === 'reviewed' || st === 'approved')) {
      try { var evBlk = evalOutputBlocked(docFromRec(rec)); if (evBlk.blocked) return evBlk.message; } catch (e) { /* ignore */ }
      return '';
    }
    return '아직 검토 전(임시저장) 문서입니다 — 문서를 열어 「검토 완료」에 체크한 뒤 출력할 수 있습니다.';
  }

  /* 막힌 카드의 PDF·Excel 을 누르면 안내만 하고 파일은 만들지 않는다(카드로 스크롤 + 잠깐 강조) */
  function blockRecOutput(rec, btn) {
    var why = recFreshBlock(recSnapshot(rec)) || recOutputBlock(rec);
    if (!why) return false;
    toast(why, 'err');
    setOutStatus('🔒 ' + why, 'err');
    var card = (btn && btn.closest) ? btn.closest('.rounded-xl') : null;
    if (card) {
      try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
      card.classList.remove('card-flash');
      void card.offsetWidth;
      card.classList.add('card-flash');
      setTimeout(function () { card.classList.remove('card-flash'); }, 1900);
    }
    return true;
  }

  /* 버튼을 disabled 로 죽이지 않고 aria-disabled + 잠금 스타일로 둔다.
     잠겨 있어도 누를 수는 있으므로 gateReview 가 안내를 띄운다. */
  var reviewEpoch = 0, reviewWasOn = false;
  /* 검토 티켓은 「검토 완료」 체크만이 아니라 미해결 평가 상태(미확인 기본값·계산 보류·미검증 메모)를
     권위 있게 확인한다 — 체크박스가 잠겼거나 게이트가 막혀 있으면 티켓은 없다. */
  function reviewTicket() {
    if (!state.doc || !$('chkReviewed') || !$('chkReviewed').checked) return null;
    if (riskDbGate() || $('chkReviewed').disabled) return null;
    var g = evalGateActive(state.doc);
    if (g && g.blocked) return null;
    return { doc: state.doc, epoch: state.docEpoch, review: reviewEpoch };
  }
  function reviewTicketValid(t) {
    if (!(t && state.doc === t.doc && state.docEpoch === t.epoch && reviewEpoch === t.review && $('chkReviewed') && $('chkReviewed').checked)) return false;
    if (riskDbGate() || $('chkReviewed').disabled) return false;
    var g = evalGateActive(state.doc);
    return !(g && g.blocked);
  }
  JSA.gateReview = gateReview; JSA.reviewTicket = reviewTicket; JSA.reviewTicketValid = reviewTicketValid;
  JSA.syncOutputButtons = syncOutputButtons;

  function syncOutputButtons() {
    var gate = riskDbGate();
    var evGate = evalGateActive(state.doc);
    var evLocked = !!(evGate && evGate.blocked);
    var chkEl = $('chkReviewed');
    /* 미확인 기본값·계산 보류·미검증 메모가 남으면 검토 완료 체크를 비우고 잠근다(체크만으로 우회 불가) */
    if (chkEl) { chkEl.disabled = !!(gate || evLocked); if (gate || evLocked) chkEl.checked = false; }
    var checked = !!($('chkReviewed') && $('chkReviewed').checked);
    /* 미확인 기본값·계산 보류가 남으면 검토 완료 체크와 무관하게 출력 잠금(검토 티켓이 미확인을 지우지 않는다) */
    var on = !!(state.doc && checked && !gate && !evLocked);
    if (reviewWasOn !== on) { reviewEpoch++; reviewWasOn = on; invalidateStaleOutput(); }
    var menu = $('resultExportMenu'), hint = $('reviewOutputHint'), save = $('btnSave'), savedState = $('svReviewState');
    if (menu) menu.classList.toggle('hidden', gate ? true : !on);
    if (hint) {
      hint.classList.toggle('hidden', (gate || evLocked) ? false : on);
      if (gate) hint.textContent = '🔒 미승인 검토 전용 초안 — 다운로드·현장적용·AI 자동전송 차단(검토·열람만)';
      else if (evLocked) hint.textContent = '🔒 ' + evGate.message;
    }
    if (save) { save.textContent = gate ? '🔒 저장 차단(검토 전용)' : (on ? '💾 JSA 저장' : '💾 임시저장'); save.setAttribute('aria-disabled', gate ? 'true' : 'false'); }
    if (savedState) savedState.textContent = gate ? '미승인 검토 전용 초안 — 현장 승인 전에는 저장·출력할 수 없습니다.' : (on ? '검토 완료 문서로 저장' : (evLocked ? '초안 — 미확인 기본값·확인 필요를 해결해야 검토 완료로 저장할 수 있습니다.' : '임시저장 · 검토 완료 여부는 ③에서 확인하세요.'));
    ['formFitXlsx','formFitPdf','ffDownload'].forEach(function(id){var b=$(id);if(b)b.classList.toggle('hidden',!on);});
    if (!on) { closeOutPanel(); setOutStatus(''); if (printTicket) disarmPrintRoot(); }

    var box = $('reviewGate');
    if (box) box.classList.toggle('is-on', checked && !evLocked);
    var badge = $('reviewState');
    if (badge) {
      badge.textContent = gate ? '🔒 검토 전용(차단)' : (evLocked ? '🔒 기본값·확인 필요' : (on ? '✅ 출력 가능' : (checked ? '✅ 체크됨' : '🔒 아직 잠김')));
      badge.className = 'chip ml-1 border ' + (gate
        ? 'bg-rose-100 text-rose-800 border-rose-300'
        : (evLocked ? 'bg-amber-100 text-amber-800 border-amber-300' : (checked ? 'bg-emerald-100 text-emerald-800 border-emerald-300' : 'bg-amber-100 text-amber-800 border-amber-300')));
    }

    ['btnXlsx', 'btnPdf'].forEach(function (id) {
      var b = $(id);
      if (!b) return;
      b.removeAttribute('disabled');
      b.setAttribute('aria-disabled', on ? 'false' : 'true');
      b.classList.toggle('is-locked', !on);
    });
  }

  /* =============================================== 7) 저장소 (Phase 2)
     · 로그인(auth 세션 있음) → Supabase public.jsa_documents
     · 비로그인(게스트)      → 브라우저 localStorage
     화면은 두 저장소를 합친 한 목록(state.docs)을 본다. 로그인 사용자의 문서는
     로컬에도 캐시해 두어 목록·유사 추천이 즉시 뜨게 한다.
  ========================================================================= */
  var LS_DOCS = 'hse.jsa.docs.v1';       /* 게스트 저장 — 로그인 계정과 섞지 않는다 */
  var LS_CACHE_LEGACY = 'hse.jsa.cache.v1'; /* 구 공용 캐시 — 소유자 정보가 없어 읽기·귀속·삭제하지 않는다(보존) */
  var LS_CACHE_PREFIX = 'hse.jsa.cache.v2.'; /* 계정별 캐시 — hse.jsa.cache.v2.<user_id> */
  var sb = null, sbLoading = null, session = null, dbError = null;
  var sessionSeq = 0, authResyncTimer = null;

  function lsGet(key) {
    try { var s = window.localStorage.getItem(key); return s ? JSON.parse(s) : null; } catch (e) { return null; }
  }
  function lsSet(key, val) {
    try { window.localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }
  function readLocal(key) { var v = lsGet(key); return Array.isArray(v) ? v : []; }
  function writeLocal(key, arr) { return lsSet(key, arr); }
  function upsertRec(arr, rec) {
    var out = (arr || []).filter(function (d) { return d && d.id !== rec.id; });
    out.unshift(rec);
    return out;
  }

  /* --------------------------------------------- 계정 주체(owner) 스코프
     · 로그인 문서 캐시는 계정별 키(hse.jsa.cache.v2.<user_id>)에만 쓰고, 읽을 때도 그 계정 것만 읽는다.
     · 구 공용 캐시(hse.jsa.cache.v1)는 소유자 정보가 없다 — 새 계정에 임의로 귀속하거나 동기화하지
       않고, 기존 사용자 데이터를 지우지도 않는다.
     · 게스트 저장(hse.jsa.docs.v1)은 로그인 계정과 완전히 분리한다. */
  function currentUid() {
    return (session && session.user && session.user.id) ? String(session.user.id) : '';
  }
  function cacheKeyFor(uid) { return uid ? (LS_CACHE_PREFIX + uid) : ''; }
  /* --------------------------------------------- 전환 잠금(transition gate)
     · 로그아웃·계정 전환을 누른 순간부터 세션 확인이 끝날 때까지 읽기·편집·저장·분석·출력·렌더를 막는다.
     · signOut 응답을 기다리는 동안 session 에 이전 계정이 남아 있어도 그 계정 데이터를 다시 그리지 않는다.
     · beginTransition 은 sessionSeq 를 올려 진행 중이던 세션 조회 응답도 무효화한다. */
  /* --------------------------------------------- 인증 상태 계약 (FIX05 — JSA·EDU·RISK·HSEBYOK 4모듈 공통)
     인증 상태(state.authState):
       · 'unknown'    — 첫 확인 전
       · 'transition' — 전환 잠금 중(전환 게이트 active, 세션 재확인 대기)
       · 'failed'     — 세션 확인 실패(오류·throw·클라이언트 부재·malformed payload) — 확정이 아니다(fail-closed)
       · 'guest'      — 확정 게스트: getSession 이 'session' 키 있는 명시적 null 을 반환한 경우만
       · 'member'     — 확정 회원: user.id 가 있는 유효한 세션 객체가 확인된 경우
     전환 게이트(transitionGate) — login/switch/logout/storage/reload·일반 전환 모두 같은 계약:
       · generation: sessionSeq(세션 조회 세대) + intentSeq(의도 세대 경계 — 이 이하 seq 응답은 stale·무효)
       · expectedUid: 기대 UID 가 지정된 전환(login/switch detail.userId)만 해제 자격 — 확인된 authoritative UID 가
         기대 UID 와 일치하고 seq > intentSeq 일 때만 잠금 해제. 불일치·stale 응답은 무효화·잠금 유지.
       · 기대 UID 명시 부재(detail 은 있으나 userId null/빈값) → 자동 해제 금지(fail-closed)
       · logout(기대 UID 없음): 확정 게스트(명시적 null) 또는 이전 계정(fromUid)과 다른 확정 회원만 해제
       · switch/storage/일반(기대 UID 없음): 확정 게스트 또는 새로 확인된 확정 회원으로 해제(단, 세대 이후 응답만)
       · failed(malformed 포함)는 어떤 전환에서도 잠금을 해제하지 않는다. */
  /* FIX03 — 로그아웃 의도·최초 fromUid·전환 세대(seq)는 중복 이벤트와 session === null 에 의해 절대 소실되지 않는다.
     FIX04 — loginIntent 에 기대 UID(intentUid)와 세대(intentSeq)를 함께 묶어 stale 응답을 무효화한다.
     FIX05 — logout 분기 전용이던 UID·세대 검증을 모든 전환(login/switch/storage/일반)에 동일 적용하고,
     getSession 응답의 명시적 null 과 누락·malformed shape 를 엄격히 구분한다. */
  var transitionGate = { active: false, reason: '', fromUid: '', seq: 0, loginIntent: false, intentUid: '', expectation: 'none', intentSeq: 0 };
  var transitionSeq = 0;
  function inTransition() { return !!transitionGate.active; }
  function gateUidOf(v) { return (v === null || v === undefined) ? '' : String(v); }
  /* 전환 통지의 기대 UID 방식
     · 'uid'   — 기대 UID 지정(login/switch + detail.userId) → 그 UID 의 확정 회원이고 새 세대일 때만 해제
     · 'empty' — detail 에 userId 키가 있으나 null/빈값 → 어떤 세션으로도 자동 해제 금지(fail-closed)
     · 'none'  — 기대 UID 미지정(logout·storage·일반, detail 없는 레거시 통지) → known identity 규칙 */
  function expectationOf(reason, hasDetail, nextUid) {
    var r = reason || '';
    if (r === 'login' || r === 'switch') {
      if (!hasDetail) return 'none';
      return nextUid ? 'uid' : 'empty';
    }
    return 'none';
  }
  /* 명시적 로그인/전환 의도 기록 — 기대 UID 방식과 새 세대(sessionSeq)를 묶어, 그 전에 시작된 pending getSession 응답을
     모두 stale 로 만든다. 기대 UID 가 비어 있으면 'empty'(fail-closed) 로 두어 임의 세션으로 해제하지 않는다. */
  function recordLoginIntent(expectation, nextUid) {
    var exp = gateUidOf(nextUid);
    var ex = (expectation === 'uid' && exp) ? 'uid' : ((expectation === 'uid' || expectation === 'empty') ? 'empty' : 'none');
    if (ex === 'none' && transitionGate.expectation !== 'none') ex = transitionGate.expectation;
    transitionGate.loginIntent = true;
    transitionGate.expectation = ex;
    transitionGate.intentUid = (ex === 'uid') ? exp : '';
    transitionGate.intentSeq = ++sessionSeq;   /* 이 세대 이전에 시작된 getSession 응답은 모두 무효 */
    return transitionGate;
  }
  function beginTransition(reason, prevUid, nextUid, expectation) {
    var r = reason || 'change';
    var prev = gateUidOf(prevUid);
    var cur = gateUidOf(currentUid());
    var exp = gateUidOf(nextUid);
    var ex = (expectation === 'uid' || expectation === 'empty' || expectation === 'none') ? expectation : expectationOf(r, true, exp);
    if (ex === 'uid' && !exp) ex = 'empty';
    if (transitionGate.active) {
      /* 이미 진행 중인 전환 잠금은 중복 이벤트로 덮지 않는다 — 최초 fromUid·전환 세대(seq)를 보존한다.
         · logout 통지가 오면 로그아웃 의도를 최우선으로 한다(기대 UID 해제).
         · 명시적 login/switch 통지(기대 UID 방식 'uid'/'empty')는 기대 UID 와 새 의도 세대(intentSeq)를 갱신한다.
         · detail 없는 레거시 통지('none')는 이미 있는 기대 UID 를 약화시키지 않는다. */
      if (r === 'logout') {
        transitionGate.reason = 'logout';
        transitionGate.loginIntent = false;
        transitionGate.expectation = 'none';
        transitionGate.intentUid = '';
      } else if ((r === 'login' || r === 'switch') && (ex === 'uid' || ex === 'empty')) {
        recordLoginIntent(ex, exp);
      } else if ((r === 'login' || r === 'switch') && transitionGate.expectation === 'none' && !transitionGate.loginIntent) {
        transitionGate.loginIntent = true;
      }
      if (!transitionGate.fromUid) transitionGate.fromUid = prev || cur || '';
      return transitionGate;
    }
    transitionGate.active = true;
    transitionGate.reason = r;
    transitionGate.fromUid = prev || cur || '';   /* 최초 fromUid — 중복 이벤트의 currentUid()='' 로 덮지 않는다 */
    transitionGate.loginIntent = (r === 'login' || r === 'switch');
    transitionGate.expectation = ex;
    transitionGate.intentUid = (ex === 'uid') ? exp : '';
    transitionGate.seq = ++transitionSeq;         /* 전환 세대 — 중복 이벤트에서는 증가하지 않는다 */
    transitionGate.intentSeq = ++sessionSeq;      /* 모든 전환: 이 세대 이하의 getSession 응답은 stale */
    return transitionGate;
  }
  function endTransition() {
    transitionGate.active = false;
    transitionGate.reason = '';
    transitionGate.fromUid = '';
    transitionGate.loginIntent = false;
    transitionGate.intentUid = '';
    transitionGate.expectation = 'none';
    transitionGate.intentSeq = 0;
  }
  function accountToken() { return { epoch: state.accountEpoch || 0, uid: currentUid() }; }
  JSA.accountToken = accountToken;
  function accountStillValid(tok) {
    return !transitionGate.active && !!tok && tok.epoch === (state.accountEpoch || 0) && tok.uid === currentUid();
  }
  function accountChangedError() {
    var e = new Error('계정이 변경되어 이전 계정의 화면·저장 결과를 현재 화면에 반영하지 않았습니다.');
    e.kind = 'account_changed';
    return e;
  }
  /* FIX03 — 소유자 필드 4종(ownerId/owner_id/user_id/uid). 레코드·envelope 에 존재하는 필드는 전부 같은 계정이어야 한다. */
  var OWNER_FIELDS = ['ownerId', 'owner_id', 'user_id', 'uid'];
  function ownerFieldValues(obj) {
    var out = [];
    if (!obj || typeof obj !== 'object') return out;
    for (var i = 0; i < OWNER_FIELDS.length; i++) {
      var k = OWNER_FIELDS[i];
      if (Object.prototype.hasOwnProperty.call(obj, k)) out.push({ key: k, value: obj[k] });
    }
    return out;
  }
  /* 존재하는 모든 소유자 필드가 기대 uid 와 정확히 같을 때만 허용한다.
     하나라도 다르거나 값이 비면 거부, 소유자 필드가 하나도 없는 레코드/envelope 도 묵시 승계하지 않고 거부(fail-closed). */
  function ownerFieldsMatch(obj, uid) {
    if (!uid || !obj || typeof obj !== 'object') return false;
    var f = ownerFieldValues(obj);
    if (!f.length) return false;
    for (var i = 0; i < f.length; i++) {
      var v = f[i].value;
      if (v === null || v === undefined) return false;
      if (String(v) !== String(uid)) return false;
    }
    return true;
  }
  function hasOwnerField(obj) { return ownerFieldValues(obj).length > 0; }
  function stripOwnerFields(obj) {
    for (var i = 0; i < OWNER_FIELDS.length; i++) { try { delete obj[OWNER_FIELDS[i]]; } catch (e) { /* ignore */ } }
    return obj;
  }
  /* 게스트 저장소(hse.jsa.docs.v1) 방어 — ownerId/owner_id/user_id/uid 가 남아 있는 항목은 게스트 화면에 올리지도,
     게스트 저장으로 다시 쓰지도 않는다(로그인 계정 잔류 항목 차단). */
  function isGuestRec(d) { return !!d && !!d.id && !hasOwnerField(d); }
  function readGuestDocs() { return readLocal(LS_DOCS).filter(isGuestRec); }
  /* 계정별 v2 캐시는 소유자 envelope {v:2, ownerId, docs:[...]} 와 레코드의 모든 소유자 필드가
     현재 계정과 일치할 때만 읽는다. 하나라도 불일치·누락이면 fail-closed 로 제외한다. */
  function readOwnerCache(uid) {
    if (!uid) return [];
    var raw = null;
    try { raw = window.localStorage.getItem(cacheKeyFor(uid)); } catch (e) { return []; }
    if (!raw) return [];
    try {
      var box = JSON.parse(raw);
      if (!box || Array.isArray(box) || typeof box !== 'object') return [];
      if (box.v !== 2) return [];
      if (!ownerFieldsMatch(box, uid)) return [];   /* envelope 의 모든 소유자 필드 일치(불일치·누락 거부) */
      var arr = Array.isArray(box.docs) ? box.docs : [];
      return arr.filter(function (d) {
        if (!d || !d.id) return false;
        return ownerFieldsMatch(d, uid);            /* 레코드의 모든 소유자 필드 일치만 허용 */
      }).map(function (d) { return Object.assign({}, d, { ownerId: uid }); });
    } catch (e) { return []; }
  }
  /* 계정별 캐시 쓰기 — 레코드에 존재하는 모든 소유자 필드가 uid 와 같을 때만 허용한다.
     하나라도 불일치·누락이면 그 레코드를 uid 로 재귀속하지 않고 쓰기 전체를 거부한다(fail-closed).
     ownerId 를 새로 부여하는 곳은 서버 응답 소유자(user_id)를 검증한 신규 저장 경로뿐이다. */
  function writeOwnerCache(uid, arr) {
    if (!uid) return false;
    var list = arr || [];
    var docs = [];
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      if (!d || !d.id) continue;
      if (!ownerFieldsMatch(d, uid)) return false;
      docs.push(Object.assign({}, d, { ownerId: uid }));
    }
    try {
      window.localStorage.setItem(cacheKeyFor(uid), JSON.stringify({ v: 2, ownerId: uid, savedAt: new Date().toISOString(), docs: docs }));
      return true;
    } catch (e) { return false; }
  }
  function removeFromOwnerCache(uid, id) {
    if (!uid) return false;
    return writeOwnerCache(uid, readOwnerCache(uid).filter(function (d) { return d.id !== id; }));
  }

  /* 계정 주체가 바뀔 때(로그인·로그아웃·계정 전환·새 탭 로그인) 메모리 상태·화면·진행 중 요청을
     모두 초기화한다. 저장된 계정별 캐시 자체는 지우지 않는다(그 계정 키에만 남아 다른 계정은 못 본다). */
  function resetAccountState(reason, prevUid, nextUid, expectation) {
    /* 즉시 전환 잠금 — 세션 확인(refreshSession)이 끝날 때까지 이 계정 데이터의 재표시·재편집·출력을 막는다 */
    beginTransition(reason || 'reset', prevUid, nextUid, expectation);
    state.authState = 'transition';
    /* 전환 잠금 중에는 메모리의 이전 세션 객체도 신뢰하지 않는다(session-change 는 새 세션이 이미 들어온 승계라 유지).
       늦은/stale getSession 응답이 무효화돼도 이전 계정 session 이 남아 currentUid() 로 새어 나오지 않게 한다. */
    if ((reason || '') !== 'session-change') session = null;
    state.accountEpoch = (state.accountEpoch || 0) + 1;
    state.reqGen++;
    state.upReqGen++;
    state.docEpoch++;
    textOcrCancel('account_switch');
    try { if (state.abortCtl && state.abortCtl.abort) state.abortCtl.abort(); } catch (e) { /* ignore */ }
    try { if (state.upAbortCtl && state.upAbortCtl.abort) state.upAbortCtl.abort(); } catch (e) { /* ignore */ }
    state.abortCtl = null; state.upAbortCtl = null;
    state.analyzing = false; state.busy = false; state.busyUpgrade = false;
    state.docs = []; state.docsLoaded = false; state.docsSync = '';
    state.current = null; state.reference = null; state.riskDbRef = null; state.mediaRefs = [];
    resetThumbReview(true);
    state.doc = null; state.ai = null; state.photos = [];
    state.saveKey = null; state.saveAttempt = null; state.saveConflict = null; state.saving = false;
    state.saveMode = 'insert'; state.dirty = false; state.edited = false;
    state.appliedLevel = null;
    state.attachFailures = []; state.attachNotes = []; state.attachLog = [];
    state.attachQueue = Promise.resolve();
    try {
      if ($('btnBatchGenerate')) $('btnBatchGenerate').disabled = false;
      if ($('btnBatchStop')) $('btnBatchStop').classList.add('hidden');
      setAnalyzeBusyUI(false);
    } catch (e) { /* ignore */ }
    /* R8 — 대기 중 분할·생성·출력 패널·인쇄를 계정 전환 즉시 무효화한다 */
    try { if (state.batch && state.batch.splitAbort && state.batch.splitAbort.abort) state.batch.splitAbort.abort(); } catch (e) { /* ignore */ }
    try { disarmPrintRoot(); closeOutPanel(); } catch (e) { /* ignore */ }
    var prevSplitSeq = (state.batch && state.batch.splitSeq) || 0;
    batchGenSeq++;
    state.batch = { mode: 'single', origin: '', items: [], active: -1, running: false, stop: true, files: [], gen: batchGenSeq, runId: 0, splitSeq: prevSplitSeq + 1, splitting: false, splitAbort: null };
    state.upFiles = []; state.upDocImages = []; state.upDocScanned = false; state.upPhotos = []; state.upgrade = null;
    try { clearUpgradeReportDom(); } catch (e) { /* ignore */ }
    try { var ust = $('upgStatus'); if (ust) { ust.classList.add('hidden'); ust.innerHTML = ''; } } catch (e2) { /* ignore */ }
    lastAnalyzeOpts = null;
    outBusy = false;
    try { closeOutPanel(); } catch (e) { /* ignore */ }
    try { clearListNotice(); } catch (e) { /* ignore */ }
    try { if (window.JSAP45 && window.JSAP45.resetVideoPanel) window.JSAP45.resetVideoPanel(); } catch (e) { /* ignore */ }
    try { hideSaveConflict(); } catch (e) { /* ignore */ }
    try {
      if ($('chkReviewed')) $('chkReviewed').checked = false;
      if ($('secResult')) $('secResult').classList.add('hidden');
      if ($('savePanel')) $('savePanel').classList.add('hidden');
      if ($('previewInner')) $('previewInner').innerHTML = '';
      if ($('fileInput')) $('fileInput').value = '';
      if ($('upgPaste')) $('upgPaste').value = '';
      if ($('upgStatus')) { $('upgStatus').classList.add('hidden'); $('upgStatus').innerHTML = ''; }
      if ($('batchPaste')) $('batchPaste').value = '';
      if ($('batchStatus')) { $('batchStatus').classList.add('hidden'); $('batchStatus').innerHTML = ''; }
      fillForm({});
      if ($('fDate')) $('fDate').value = todayISO();
      if ($('fRev')) $('fRev').value = '0';
      if ($('fDocNo')) $('fDocNo').value = '';
      renderPhotos(); renderPhotoRefs([]); renderAttachFailures();
      renderBatchFiles(); renderBatchTasks(); renderBatchResults();
      renderNotes(); renderFlow(); renderPhases();
      if (state.view === 'admin') setView('new');
      renderHistory(); renderSimilar(); paintSaveState(); paintRefBanner(); paintUpgradeBanner(); paintRiskDbBanner(); paintMode(); syncOutputButtons(); paintStorage();
    } catch (e) { /* 화면이 아직 준비되지 않은 경우(초기 부팅 등)는 상태 초기화만 한다 */ }
    try { window.dispatchEvent(new CustomEvent('jsa:account-reset', { detail: { reason: reason || '' } })); } catch (e) { /* ignore */ }
  }

  /* getSession 응답 엄격 판정 (FIX05 ②)
     · 응답 없음·r.error 동반·data 없음/비객체 → failed
     · data 에 'session' 키 자체가 없음 · session 이 비객체 · user 없음 · user.id 없음/빈값 → invalid shape → failed
     · data.session === null (키 존재) → guest — 오직 이 경우만 '확정 게스트'
     · user.id 가 있는 세션 객체 → member — '확정 회원'
     failed 는 확정이 아니다 — 전환 중이면 잠금 유지, 평상시엔 이전 확인 상태를 바꾸지 않는다(fail-closed). */
  function classifySessionResult(r) {
    if (!r || typeof r !== 'object' || r.error || !r.data || typeof r.data !== 'object' || Array.isArray(r.data)) {
      return { ok: false, kind: 'failed', session: null, uid: '' };
    }
    if (!Object.prototype.hasOwnProperty.call(r.data, 'session')) {
      return { ok: false, kind: 'failed', session: null, uid: '' };
    }
    var s = r.data.session;
    if (s === null) return { ok: true, kind: 'guest', session: null, uid: '' };
    if (typeof s !== 'object' || Array.isArray(s)) return { ok: false, kind: 'failed', session: null, uid: '' };
    var u = s.user;
    if (!u || typeof u !== 'object' || Array.isArray(u)) return { ok: false, kind: 'failed', session: null, uid: '' };
    var id = u.id;
    if ((typeof id !== 'string' && typeof id !== 'number') || String(id) === '') return { ok: false, kind: 'failed', session: null, uid: '' };
    return { ok: true, kind: 'member', session: s, uid: String(id) };
  }
  /* 전환 잠금 해제 판정 — 모든 전환(login/switch/logout/storage/일반)에 같은 계약을 적용한다(FIX05 ①).
     · failed(invalid shape 포함) → 'keep' (어떤 전환에서도 해제하지 않는다)
     · expectation 'uid' → 확인된 회원 UID === 기대 UID 일 때만 'member' (확정 게스트·불일치·null 모두 'keep')
     · expectation 'empty' → 'keep' (자동 해제 금지)
     · expectation 'none' → 확정 게스트(명시적 null)면 'guest';
       확정 회원이면 logout(의도 없음)은 fromUid 와 다른 계정만 'member'(같은 이전 계정·fromUid 미상은 'keep'),
       switch/storage/일반(재확인)은 새로 확인된 회원 'member'. */
  function decideTransition(res, gate) {
    if (!res || !res.ok) return 'keep';
    if (gate.expectation === 'uid') {
      return (res.kind === 'member' && res.uid === gate.intentUid) ? 'member' : 'keep';
    }
    if (gate.expectation === 'empty') return 'keep';
    if (res.kind === 'guest') return 'guest';
    if (gate.reason === 'storage' && gate.fromUid && res.uid === gate.fromUid) return 'keep';
    if (gate.reason === 'logout') {
      /* 로그아웃 의도: 후속 의도가 없을 때는 fromUid 와 다른 계정만 해제.
         detail 없는 레거시 후속 login/switch(loginIntent=true·expectation='none')는 기대 UID 가 없으므로 해제하지 않는다(fail-closed). */
      if (!gate.loginIntent) return (gate.fromUid && res.uid !== gate.fromUid) ? 'member' : 'keep';
      return 'keep';
    }
    return 'member';
  }

  /* 로그인·로그아웃·계정 전환 뒤 세션을 다시 읽는다. 늦게 도착한 이전 세션 응답은 sessionSeq(세대)로 버리고,
     전환 잠금 중에는 위 인증 상태 계약으로만 잠금을 해제한다. 계정 주체가 바뀌었으면 상태를 먼저 초기화한 뒤
     그 계정의 목록만 다시 불러온다. */
  async function refreshSession() {
    await loadSupabase();
    var seq = ++sessionSeq;
    var res = null;
    if (!sb) {
      /* 서버 클라이언트 부재(로드 실패·오프라인)는 "세션 없음 확정"이 아니므로 fail-closed(failed) */
      res = { ok: false, kind: 'failed', session: null, uid: '' };
    } else {
      try {
        var r = await sb.auth.getSession();
        res = classifySessionResult(r);
      } catch (e) { res = { ok: false, kind: 'failed', session: null, uid: '' }; }
    }
    if (seq !== sessionSeq) return session;   /* 더 새로운 세션 조회(또는 전환 의도 세대)가 있다 — 늦은 응답 무시 */

    if (transitionGate.active) {
      /* 세대 검증 — 이 전환 의도 세대(intentSeq) 이하에 시작된 응답은 stale 로 무효화하고 잠금을 유지한다. */
      if (seq <= transitionGate.intentSeq) {
        state.authState = 'failed';
        session = null;
        state.accountUid = null;
        paintStorage();
        return null;
      }
      var action = decideTransition(res, transitionGate);
      if (action === 'keep') {
        state.authState = (res && res.ok) ? 'transition' : 'failed';
        session = null;
        state.accountUid = null;
        paintStorage();
        return null;
      }
      /* action 'member' | 'guest' — 계약 검증 완료: 잠금 해제 */
      session = (action === 'member') ? res.session : null;
      var uidM = currentUid();
      var prevM = state.accountUid;
      if (prevM !== null && prevM !== uidM) resetAccountState('session-change');
      state.accountUid = uidM;
      state.authState = (action === 'member') ? 'member' : 'guest';
      endTransition();
      paintStorage();
      return session;
    }

    if (!res.ok) {
      /* 전환 밖 확인 실패·malformed — 확정 게스트로 내리지 않는다(fail-closed).
         이전에 확인된 계정 상태(세션·accountUid)는 그대로 두고 authState 만 failed 로 표시한다. */
      resetAccountState('session-error', currentUid());
      state.accountUid = null;
      state.authState = 'failed';
      paintStorage();
      return null;
    }
    session = res.session;
    var uid = currentUid();
    var prev = state.accountUid;
    if (prev !== null && prev !== uid) resetAccountState('session-change');
    state.accountUid = uid;
    state.authState = (res.kind === 'member') ? 'member' : 'guest';
    endTransition();   /* 전환 잠금이 없을 때는 no-op */
    paintStorage();
    return session;
  }

  /* 로그인/로그아웃(다른 탭 포함) 뒤 계정 주체를 다시 맞춘다 — 같은 렌더 안의 중복 호출은 합친다. */
  function syncAccountFromAuth(reason) {
    if (authResyncTimer) return;
    authResyncTimer = setTimeout(function () {
      authResyncTimer = null;
      refreshSession().then(function () { return loadDocs(); }).then(function () {
        renderHistory(); paintReco(); renderSimilar(); paintSaveState(); paintStorage();
      }).catch(function () { /* ignore */ });
    }, 0);
  }
  function onAccountChange(reason, detail) {
    var r = reason || 'account-change';
    var hasDetail = !!(detail && typeof detail === 'object');
    var d = hasDetail ? detail : {};
    var prev = gateUidOf(d.previousUserId || d.prevUid || '');
    var nextUid = gateUidOf(d.userId || d.uid || '');
    /* FIX05 — login/switch/logout/storage·일반 전환 모두 같은 인증 상태 계약으로 기대 UID 방식을 정한다.
       login/switch 에 detail.userId 가 있으면 기대 UID 지정('uid'), 상세는 있으나 비면 'empty'(fail-closed),
       logout·storage·detail 없는 레거시 통지는 'none'(known identity 규칙). */
    var expectation = expectationOf(r, hasDetail, nextUid);
    resetAccountState(r, prev, nextUid, expectation);   /* 내부에서 전환 잠금 시작 — 중복 이벤트여도 기존 의도·fromUid·세대는 보존 */
    syncAccountFromAuth(r);
  }

  /* 다른 탭의 로그인·로그아웃·계정 전환(공용기기)과 auth.js 계정 변경 이벤트를 이 페이지에 연결한다.
     Supabase 세션 키·계정별 캐시 변경에만 반응하고 구 공용 캐시 키는 무시한다. */
  function bindAccountSyncListeners() {
    if (window.__jsaAccountStorageBound) return;
    window.__jsaAccountStorageBound = true;
    window.addEventListener('storage', function (ev) {
      var k = (ev && ev.key) || '';
      if (k === LS_CACHE_LEGACY) return;
      if (k === '' || /-auth-token/.test(k) || k.indexOf('sb-') === 0) {
        /* 다른 탭의 세션 변경 — 계정이 바뀔 수 있으니 즉시 화면을 비우고 전환 잠금을 건다(FIX05: storage 전환도 같은 계약) */
        if (!transitionGate.active) resetAccountState('storage');
        syncAccountFromAuth('storage');
      } else if (k.indexOf(LS_CACHE_PREFIX) === 0) {
        /* 다른 탭의 계정별 캐시 변경 — 세션 확인 전까지 이 탭의 읽기·저장·출력도 잠근다 */
        if (k !== cacheKeyFor(currentUid())) return;
        if (!transitionGate.active) { beginTransition('cache-sync', currentUid()); state.authState = 'transition'; }
        syncAccountFromAuth('storage');
      }
    });
    document.addEventListener('hse:account-changed', function (ev) {
      var d = (ev && ev.detail) || {};
      var reason = d.reason || '';
      var nUid = gateUidOf(d.userId || d.uid || '');
      if (reason === 'login' || reason === 'switch') {
        /* 이벤트 경로도 JSA.onAccountChange 와 같은 인증 상태 계약을 적용한다(FIX05).
           잠금 중이면 기대 UID·새 의도 세대를 갱신하고, 잠금 전이면 통지와 같은 전환을 시작한다. */
        if (transitionGate.active) recordLoginIntent(nUid ? 'uid' : 'empty', nUid);
        else { onAccountChange(reason, d); return; }
      } else if (reason === 'logout' && !transitionGate.active) {
        beginTransition('logout', d.previousUserId || '', '', 'none');
        state.authState = 'transition';
      }
      syncAccountFromAuth('auth-module');
    });
  }

  function loadSupabase() {
    if (sbLoading) return sbLoading;
    sbLoading = new Promise(function (resolve) {
      function make() {
        try {
          sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {
            auth: { persistSession: true, autoRefreshToken: false, detectSessionInUrl: false }
          });
        } catch (e) { sb = null; }
        resolve(sb);
      }
      if (window.supabase && window.supabase.createClient) return make();
      /* 로컬 벤더 사본 → 다중 CDN 순서로 시도하는 공용 로더 (2026-12-13) */
      if (window.HSELibs && window.HSELibs.load) {
        window.HSELibs.load('supabase').then(function (ok) {
          if (ok && window.supabase && window.supabase.createClient) return make();
          sb = null; resolve(null);
        }, function () { sb = null; resolve(null); });
        return;
      }
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js';
      s.onload = make;
      s.onerror = function () { sb = null; resolve(null); };
      document.head.appendChild(s);
    });
    return sbLoading;
  }

  /* 로그인 세션을 그대로 읽는다(첫 화면·교육·위험성평가와 같은 도메인·같은 저장 키) */
  /* (2026-12-23 P0 계정 격리 — 위 refreshSession 이 계정 주체 변경까지 처리한다) */

  function sessionLabel() {
    if (!session || !session.user) return '로그인 사용자';
    var u = session.user;
    var md = u.user_metadata || {};
    return u.email || md.name || md.nickname || md.full_name || '로그인 사용자';
  }

  function paintStorage() {
    var text = $('storageText'), dot = $('storageDot'), link = $('storageLink');
    /* HSE-INITIAL-STATE-UX-01 — 인증 상태 확인 전(unknown·transition)·실패(failed)를 게스트로 그리지 않는다. */
    var ast = state.authState || 'unknown';
    if (text) {
      if (ast === 'member') {
        text.innerHTML = '<b>서버 저장</b> · ' + esc(sessionLabel()) + ' 계정으로 Supabase DB에 저장됩니다. 다른 기기에서도 이어 쓸 수 있습니다.';
        dot.className = 'w-2 h-2 rounded-full bg-emerald-500 shrink-0';
      } else if (ast === 'guest') {
        text.innerHTML = '<b>게스트 모드</b> · 로그인하지 않아 이 브라우저(localStorage)에만 저장됩니다.';
        dot.className = 'w-2 h-2 rounded-full bg-amber-500 shrink-0';
      } else if (ast === 'failed') {
        text.innerHTML = '<b>로그인 확인 실패</b> · 로그인 상태를 확인하지 못했습니다. <button type="button" class="font-bold underline" data-jsa-auth-retry>다시 확인</button>';
        dot.className = 'w-2 h-2 rounded-full bg-rose-500 shrink-0';
      } else {
        text.innerHTML = '<b>저장소 확인 중…</b> · 로그인 상태를 확인하고 있습니다.';
        dot.className = 'w-2 h-2 rounded-full bg-slate-300 shrink-0';
      }
    }
    if (link) link.classList.toggle('hidden', ast !== 'guest');

    var ha = $('histAuth');
    if (ha) {
      if (ast === 'member') {
        ha.className = 'mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11.5px] text-emerald-900';
        ha.innerHTML = '✅ <b>서버 저장</b> — ' + esc(sessionLabel()) + ' 계정의 JSA를 DB에서 불러옵니다.';
      } else if (ast === 'guest') {
        ha.className = 'mt-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] text-amber-900';
        ha.innerHTML = '⚠️ <b>게스트 모드</b> — 이 브라우저에 저장된 JSA만 보입니다. 로그인하면 서버에 저장되어 다른 기기에서도 이어 쓸 수 있습니다. <a class="font-bold underline" href="#login" data-hse-login>로그인 →</a>';
      } else if (ast === 'failed') {
        ha.className = 'mt-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-900';
        ha.innerHTML = '로그인 상태를 확인하지 못했습니다. 게스트로 단정하지 않고 기다립니다. <button type="button" class="font-bold underline" data-jsa-auth-retry>다시 확인</button>';
      } else {
        ha.className = 'mt-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11.5px] text-slate-600';
        ha.innerHTML = '로그인 상태를 확인하는 중입니다…';
      }
      if (dbError && ast === 'member') {
        ha.innerHTML += '<br><span class="text-rose-700">DB 조회 오류: ' + esc(dbError) + ' — 다시 시도하거나 로그아웃 후 다시 로그인해 주세요.</span>';
      }
    }
  }

  /* --------------------------------------------------- 레코드 <-> 행 매핑 */
  function toArr(v) {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string' && v) { try { var p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch (e) { return []; } }
    return [];
  }
  /* SEC-06 FIX-02 — 분석 근거(basis)의 영속 표현.
     기존 스키마(jsa_documents)에 새 컬럼을 만들지 않고, 이미 있는 workflow(jsonb) 객체의
     namespaced 키 `analysis` 에만 기록한다. 승인·반려·이력 등 다른 workflow 키는 절대 건드리지 않는다.
     · 기존 행(workflow.analysis 없음) = 출처 미상(legacy) → basis '' (사진 분석으로 간주하지 않는다)
     · 신규 문서 = workflow.analysis = { v:1, basis:'photo'|'text', photosSent, textOnly } */
  function workflowObj(v) {
    if (typeof v === 'string' && v) { try { v = JSON.parse(v); } catch (e) { v = null; } }
    return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
  }
  function analysisFromObj(o) {
    if (!o) return null;
    if (o.analysis && typeof o.analysis === 'object' && !Array.isArray(o.analysis)) return o.analysis;
    var wf = workflowObj(o.workflow);
    return (wf.analysis && typeof wf.analysis === 'object' && !Array.isArray(wf.analysis)) ? wf.analysis : null;
  }
  function rowToRec(r) {
    var an = analysisFromObj({ workflow: r.workflow });
    return {
      id: r.id,
      origin: 'remote',
      ownerId: r.user_id ? String(r.user_id) : '',
      meta: {
        date: r.doc_date || '', docNo: r.doc_no || '', rev: String(r.revision_no == null ? 0 : r.revision_no),
        site: r.site_name || '', process: r.process_name || '', taskName: r.job_title || '',
        taskSummary: r.job_summary || '', dept: r.department || '', owner: r.manager_name || '',
        crew: r.participants || '', permit: r.permit_type || '', equipment: r.equipment || '',
        ppe: r.ppe || '', tools: r.tools || '', notes: r.notes || '',
        ...raMetaFromWorkflow(r.workflow)
      },
      flow: toArr(r.flow_steps),
      items: toArr(r.items),
      media: toArr(r.media_refs),
      workflow: workflowObj(r.workflow),
      detailLevel: r.detail_level === 'detailed' ? 'detailed' : 'simple',
      status: (r.status === 'reviewed' || r.status === 'approved' || r.status === 'rejected') ? r.status : 'draft',
      sourceDocId: r.source_doc_id || null,
      createdAt: r.created_at || '',
      updatedAt: r.updated_at || '',
      /* 레거시(출처 미상) 행은 basis '' — 사진 분석으로 간주하지 않는다 */
      basis: an ? normBasis(an.basis) : '',
      textOnly: !!(an && an.textOnly),
      photosSent: (an && typeof an.photosSent === 'number') ? an.photosSent : null,
      /* HSE-JSA-FILE-AND-DETAILED-01 — 관측 라벨·미확인 범위·부분 결과를 저장본에서 되살린다 */
      analysisMeta: an ? {
        observed: toArr(an.observed), observedStatus: toArr(an.observedStatus), observedLabels: toArr(an.observedLabels),
        needCheck: toArr(an.needCheck), limitations: toArr(an.limitations),
        evidenceSummary: (an.evidenceSummary && typeof an.evidenceSummary === 'object') ? an.evidenceSummary : null,
        coverage: (an.coverage && typeof an.coverage === 'object') ? an.coverage : null,
        reverseCoverage: (an.reverseCoverage && typeof an.reverseCoverage === 'object') ? an.reverseCoverage : null
      } : null
    };
  }
  function recToRow(rec, opts) {
    opts = opts || {};
    var m = rec.meta || {};
    var wf = workflowObj(JSON.parse(JSON.stringify(rec.workflow || {})));
    var b = normBasis(rec.basis);
    /* Issue #34 — 저장 멱등 키(namespaced workflow.save). 응답 유실 뒤 재시도가 같은 저장을 찾는 데 쓴다. */
    var sk = rec.saveKey || '';
    if (sk) {
      wf.save = Object.assign({}, (wf.save && typeof wf.save === 'object') ? wf.save : {}, { key: sk, at: new Date().toISOString() });
    }
    /* 위험성평가 법정 기록은 새 컬럼 없이 workflow.compliance 에만 기록한다(기존 analysis·승인·이력 키 보존) */
    var comp = raComplianceFromMeta(m);
    if (comp) wf.compliance = comp;
    else if (wf.compliance) delete wf.compliance;
    if (b) {
      /* 승인·이력 등 기존 workflow 키는 그대로 두고 analysis 키만 추가·갱신한다 */
      var am = rec.analysisMeta || (rec.workflow && rec.workflow.analysis && rec.workflow.analysis.analysisMeta) || null;
      wf.analysis = {
        v: 1, basis: b,
        photosSent: (typeof rec.photosSent === 'number') ? rec.photosSent : (b === 'text' ? 0 : null),
        textOnly: !!rec.textOnly
      };
      if (am && typeof am === 'object') {
        wf.analysis.observed = Array.isArray(am.observed) ? am.observed : [];
        wf.analysis.observedStatus = Array.isArray(am.observedStatus) ? am.observedStatus : [];
        wf.analysis.observedLabels = Array.isArray(am.observedLabels) ? am.observedLabels : [];
        wf.analysis.needCheck = Array.isArray(am.needCheck) ? am.needCheck : [];
        wf.analysis.limitations = Array.isArray(am.limitations) ? am.limitations : [];
        if (am.evidenceSummary) wf.analysis.evidenceSummary = am.evidenceSummary;
        if (am.coverage) wf.analysis.coverage = am.coverage;
        if (am.reverseCoverage) wf.analysis.reverseCoverage = am.reverseCoverage;
      }
    }
    return {
      doc_no: trim(m.docNo) || autoDocNo(),
      revision_no: Number(m.rev) || 0,
      doc_date: m.date || null,
      site_name: m.site || null,
      process_name: m.process || null,
      job_title: trim(m.taskName),
      job_summary: m.taskSummary || null,
      department: m.dept || null,
      manager_name: m.owner || null,
      participants: m.crew || null,
      equipment: m.equipment || null,
      permit_type: m.permit || null,
      ppe: m.ppe || null,
      tools: m.tools || null,
      notes: m.notes || null,
      detail_level: rec.detailLevel === 'detailed' ? 'detailed' : 'simple',
      status: rec.status === 'reviewed' ? 'reviewed' : 'draft',
      source_doc_id: rec.sourceDocId || null,
      flow_steps: rec.flow || [],
      items: rec.items || [],
      ...(opts.omitMedia ? {} : { media_refs: rec.media || [] }),
      workflow: wf
    };
  }
  function phasesFromItems(items) {
    var grouped = {};
    PHASES.forEach(function (p) { grouped[p] = []; });
    (items || []).forEach(function (it) {
      if (!it) return;
      var key = it.phase && grouped[it.phase] !== undefined ? it.phase : PHASES[0];
      if (!grouped[key]) grouped[key] = [];
      var row = {
        task: it.task || '', hazard: it.hazard || '', measure: it.measure || '', evidence: it.evidence || ''
      };
      /* 근거 상태·원문 라벨을 저장본에서 그대로 되살린다(이전 문서를 관측으로 자동 판정하지 않는다 → 없으면 미지정) */
      if (it.evidenceStatus) row.evidenceStatus = it.evidenceStatus;
      if (it.evidenceLabel) row.evidenceLabel = it.evidenceLabel;
      if (it.evidenceRaw) row.evidenceRaw = it.evidenceRaw;
      if (it.evidenceMixed) row.evidenceMixed = true;
      if (it.evidenceUnlinked) row.evidenceUnlinked = true;
      /* 저장된 평가 칸을 되살린다(다시 열어도 위험도·등급이 그대로) —
         한 쌍이면 쌍에도 넣어 둔다(평가표·양식 채우기는 쌍에서 읽는다) */
      keepEval(row, it);
      if (!Array.isArray(row.hazards)) row.hazards = [keepEval({ hazard: row.hazard, measure: row.measure }, it)];
      if (Array.isArray(it.hazards) && it.hazards.length) row.hazards = it.hazards.map(function (h) {
        return keepEval({ hazard: (h && h.hazard) || '', measure: (h && h.measure) || '' }, h);
      });
      grouped[key].push(row);
    });
    return PHASES.map(function (p) {
      var rows = grouped[p] && grouped[p].length ? grouped[p] : blankRows(1);
      rows.forEach(ensureRow);
      return { phase: p, rows: rows };
    });
  }
  function docFromRec(rec) {
    var m = rec.meta || {};
    var an = analysisFromObj(rec);
    var b = normBasis(rec.basis);
    if (!b && an) b = normBasis(an.basis);
    var ps = (typeof rec.photosSent === 'number') ? rec.photosSent : (an && typeof an.photosSent === 'number' ? an.photosSent : (b === 'text' ? 0 : null));
    var to = (rec.textOnly != null) ? !!rec.textOnly : !!(an && an.textOnly);
    var am = rec.analysisMeta || (an ? {
      observed: Array.isArray(an.observed) ? an.observed : [], observedStatus: Array.isArray(an.observedStatus) ? an.observedStatus : [],
      observedLabels: Array.isArray(an.observedLabels) ? an.observedLabels : [], needCheck: Array.isArray(an.needCheck) ? an.needCheck : [],
      limitations: Array.isArray(an.limitations) ? an.limitations : [],
      evidenceSummary: (an.evidenceSummary && typeof an.evidenceSummary === 'object') ? an.evidenceSummary : null,
      coverage: (an.coverage && typeof an.coverage === 'object') ? an.coverage : null,
      reverseCoverage: (an.reverseCoverage && typeof an.reverseCoverage === 'object') ? an.reverseCoverage : null
    } : null);
    return {
      meta: {
        date: m.date || '', docNo: m.docNo || '', rev: String(m.rev == null ? 0 : m.rev),
        site: m.site || '', process: m.process || '', taskName: m.taskName || '',
        taskSummary: m.taskSummary || '', dept: m.dept || '', owner: m.owner || '',
        crew: m.crew || '', permit: m.permit || '', equipment: m.equipment || '',
        ppe: m.ppe || '', tools: m.tools || '', notes: m.notes || '',
        ...raMetaForDoc(m, rec.workflow)
      },
      flow: (rec.flow || []).slice(),
      phases: phasesFromItems(rec.items),
      /* SEC-06 FIX-02 — 저장된 분석 근거를 되살린다(레거시·출처 미상은 '' — 사진 분석으로 간주하지 않는다) */
      basis: b,
      textOnly: to,
      photosSent: ps,
      analysisMeta: am,
      evalMethod: (am && am.evalMethod && am.evalMethod.kind) ? am.evalMethod : null,
      /* 승인 띠·출력 게이트가 이 문서의 저장 상태를 쓰도록 스냅샷을 함께 들고 간다 */
      record: recStamp(rec)
    };
  }

  /* --------------------------------------------------- 목록 · 조회 · 저장 */
  async function fetchRemote(uid, epoch) {
    var myUid = uid || currentUid();
    var myEpoch = (typeof epoch === 'number') ? epoch : (state.accountEpoch || 0);
    if (transitionGate.active) return null;               /* 전환 잠금 중에는 원격 목록을 읽지 않는다 */
    if (!myUid || !sb) return null;
    try {
      var res = await sb.from('jsa_documents')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(300);
      /* 조회 중 계정이 바뀌었거나 전환이 시작됐으면 이 응답을 현재 화면에 붙이지 않는다 */
      if (transitionGate.active || myEpoch !== (state.accountEpoch || 0) || myUid !== currentUid()) return null;
      if (res.error) { dbError = res.error.message || 'select 실패'; return null; }
      dbError = null;
      return (res.data || []).filter(function (r) {
        if (!r) return false;
        /* 행의 user_id 가 명시적으로 현재 계정과 일치하는 행만 허용한다.
           user_id 누락(null)·불일치 행은 fail-closed 로 제외(RIS 와 별개의 방어 확인) */
        return !!(r.user_id && String(r.user_id) === myUid);
      }).map(function (r) { var rec = rowToRec(r); rec.ownerId = String(r.user_id); return rec; });
    } catch (e) {
      if (transitionGate.active || myEpoch !== (state.accountEpoch || 0) || myUid !== currentUid()) return null;
      dbError = (e && e.message) || String(e);
      return null;
    }
  }

  async function loadDocs() {
    if (transitionGate.active) return state.docs || [];   /* 전환 잠금 중 — 이전 계정 문서·원격 재표시 금지 */
    /* HSE-INITIAL-STATE-UX-01 — 인증 상태 미확정(unknown·transition)·실패(failed) 상태에서는 목록을 확정하지 않는다.
       실패는 docsError 로 표시해 0건/없음으로 추론하지 못하게 한다. */
    if (state.authState === 'unknown' || state.authState === 'transition' || state.authState === 'failed') {
      state.docsError = (state.authState === 'failed');
      state.docsLoading = false;
      state.docsLoaded = false;
      paintStorage();
      return state.docs || [];
    }
    state.docsLoading = true;
    var epoch = state.accountEpoch || 0;
    var uid = currentUid();
    /* 로그인 계정은 자기 소유 키의 캐시만, 게스트는 게스트 저장소만 읽는다 — 서로 섞지 않는다 */
    var local = uid ? readOwnerCache(uid) : readGuestDocs();
    var remote = uid ? await fetchRemote(uid, epoch) : null;
    /* 목록을 기다리는 사이 계정이 바뀌었거나 전환이 시작됐으면 늦게 온 결과를 버린다 */
    if (transitionGate.active || epoch !== (state.accountEpoch || 0) || uid !== currentUid()) return state.docs || [];
    var map = {};
    local.forEach(function (d) {
      if (!d || !d.id) return;
      /* 로그인 계정은 모든 소유자 필드 일치 레코드만, 게스트는 소유자 필드가 없는 게스트 레코드만 */
      if (uid) { if (ownerFieldsMatch(d, uid)) map[d.id] = d; }
      else if (!hasOwnerField(d)) map[d.id] = d;
    });
    if (remote) remote.forEach(function (d) { if (d && d.id && uid && String(d.ownerId) === uid) { map[d.id] = d; } });
    var all = Object.keys(map).map(function (k) { return map[k]; });
    all.sort(function (a, b) {
      return (Date.parse(b.updatedAt || 0) || 0) - (Date.parse(a.updatedAt || 0) || 0);
    });
    state.docs = all;
    state.docsLoaded = true;
    state.docsLoading = false;
    /* 회원인데 원격 조회가 null(오류) → 목록을 완료로 보지 않는다(로컬 캐시만 있으면 그것만 표시 + 재시도 안내) */
    state.docsError = !!(uid && remote === null);
    try { invalidateStaleOutput(); } catch (e) { /* ignore */ }
    state.docsSync = !uid ? 'guest' : (remote ? 'remote' : (dbError ? 'offline' : 'cache'));
    paintStorage();
    return all;
  }
  async function ensureDocsLoaded(force) {
    if (transitionGate.active) return state.docs || [];   /* 전환 잠금 중에는 재조회하지 않는다 */
    if (force || !state.docsLoaded) await loadDocs();
    return state.docs || [];
  }
  function findRec(id) {
    var hit = null;
    (state.docs || []).forEach(function (d) { if (!hit && d.id === id) hit = d; });
    return hit;
  }

  function makeLocalRec(rec) {
    var out = JSON.parse(JSON.stringify(rec));
    stripOwnerFields(out);   /* 게스트 레코드에는 계정 소유자 필드를 남기지 않는다 */
    out.id = (rec.id && /^loc-/.test(rec.id)) ? rec.id : ('loc-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    out.origin = 'local';
    out.updatedAt = new Date().toISOString();
    out.createdAt = rec.createdAt || out.updatedAt;
    return out;
  }

  /* Issue #34 — 저장 멱등 키: 응답 유실·재시도에도 같은 저장을 찾아 중복 문서를 막는다 */
  function newSaveKey() {
    return 'sv_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  }
  function saveKeyOfRec(rec) {
    if (!rec) return '';
    if (rec.saveKey) return String(rec.saveKey);
    var wf = rec.workflow;
    if (typeof wf === 'string') { try { wf = JSON.parse(wf); } catch (e) { wf = null; } }
    return (wf && typeof wf === 'object' && wf.save && wf.save.key) ? String(wf.save.key) : '';
  }
  async function recoverSavedByKey(recKey, uid, epoch) {
    var myUid = uid || currentUid();
    var myEpoch = (typeof epoch === 'number') ? epoch : (state.accountEpoch || 0);
    if (transitionGate.active) return null;
    if (!recKey || !myUid || !sb) return null;
    try {
      var q = sb.from('jsa_documents').select('*');
      if (q && typeof q.contains === 'function') {
        var r = await q.contains('workflow', { save: { key: recKey } }).limit(5);
        /* 계정이 바뀌었거나 전환이 시작된 뒤 도착한 응답은 버린다 */
        if (transitionGate.active || myEpoch !== (state.accountEpoch || 0) || myUid !== currentUid()) return null;
        if (r && !r.error && r.data && r.data.length) {
          for (var i = 0; i < r.data.length; i++) {
            var row = r.data[i];
            /* user_id 누락·불일치 행은 fail-closed 로 제외 — 소유권 미확인 행을 현재 계정 것으로 취급하지 않는다 */
            if (!row || !row.user_id || String(row.user_id) !== myUid) continue;
            var rec = rowToRec(row);
            rec.ownerId = String(row.user_id);
            if (saveKeyOfRec(rec) === recKey) return rec;
          }
        }
      }
    } catch (e) { /* 조회 실패는 아래에서 새 저장을 시도한다 */ }
    return null;
  }

  function mergeApprovedMedia(old, added) {
    if (!Array.isArray(old) || !Array.isArray(added)) throw new Error('기존 참고 사진 형식을 확인하지 못했습니다. 원본을 변경하지 않았습니다.');
    var out = old.slice();
    function sameRef(a,b) { var ka=Object.keys(a).sort(),kb=Object.keys(b).sort(); return ka.length===kb.length&&ka.every(function(k,i){return k===kb[i]&&a[k]===b[k];}); }
    added.forEach(function (item) {
      if (!item || typeof item.refId !== 'string' || !safeThumbUrl(item.thumb)) throw new Error('승인된 썸네일 형식이 아닙니다.');
      var hits = out.filter(function (v) { return v && v.refId === item.refId; });
      if (hits.length > 1 || (hits.length && !sameRef(hits[0],item))) throw new Error('썸네일 저장 충돌 — 기존 자료를 변경하지 않았습니다.');
      if (!hits.length) out.push(item);
    });
    if (out.length > 20 && out.length > old.length) throw new Error('참고 사진은 최대 20장까지 저장합니다. 기존 사진은 그대로 보존합니다.');
    return out;
  }
  async function saveDoc(rec, mode) {
    /* 저장 직전 권위 확인 — 미해결 평가 상태가 남은 레코드는 reviewed/approved 로 저장하지 않는다 */
    if (rec && (rec.status === 'reviewed' || rec.status === 'approved')) {
      try { if (evalOutputBlocked(docFromRec(rec)).blocked) rec.status = 'draft'; } catch (e) { /* ignore */ }
    }
    var recKey = rec.saveKey || saveKeyOfRec(rec);
    var uid = currentUid();
    var epoch = state.accountEpoch || 0;
    function stillMine() { return !transitionGate.active && !!uid && epoch === (state.accountEpoch || 0) && uid === currentUid(); }
    function ensureStillMine() { if (!stillMine()) throw accountChangedError(); }
    function ownerMismatchError(what) {
      var oe = new Error((what || '저장') + ' 응답의 소유자(user_id)가 현재 계정과 일치하지 않아 반영하지 않았습니다.');
      oe.kind = 'owner_mismatch';
      return oe;
    }
    function isOwnRow(row) { return !!(row && row.user_id && String(row.user_id) === uid); }
    if (transitionGate.active) throw accountChangedError();
    // No default media write on UPDATE, including recovered INSERT. Only current reviewed additions may append.
    var addedMedia = rec.mediaIntent === 'approved' ? rec.approvedMedia : [];
    if (!Array.isArray(addedMedia) || addedMedia.length>20 || new Set(addedMedia.map(function(m){return m&&m.refId;})).size!==addedMedia.length ||
        addedMedia.some(function(m){return !m || typeof m.refId!=='string' || !/^[A-Za-z0-9_:-]{1,160}:thumb:[0-9]+$/.test(m.refId) ||
          !/^참고 사진 [0-9]+$/.test(m.name||'') || !Number.isInteger(m.w) || !Number.isInteger(m.h) || m.w<1 || m.h<1 || m.w>320 || m.h>320 ||
          !safeThumbUrl(m.thumb) || !m.thumb.startsWith('data:image/jpeg;base64,');})) throw new Error('썸네일 승인 정보를 확인하지 못했습니다.');
    function ensureMediaDocument() { if (addedMedia.length && rec.mediaDocEpoch!==state.docEpoch) throw accountChangedError(); }
    ensureMediaDocument();
    async function updateOwnedRow(id, rec2) {
      ensureStillMine(); ensureMediaDocument();
      var row = recToRow(rec2, {omitMedia:true});
      var q;
      if (addedMedia.length) {
        // Separate owner-bound reread + CAS; if unavailable/conflicting, fail without altering old refs.
        var prior = await sb.from('jsa_documents').select('id,user_id,media_refs,updated_at').eq('id',id).eq('user_id',uid).single();
        ensureStillMine();
        if (!prior || prior.error || !isOwnRow(prior.data) || prior.data.id!==id || typeof prior.data.updated_at!=='string' || !prior.data.updated_at) throw new Error('기존 썸네일을 안전하게 확인하지 못했습니다. 저장하지 않았습니다.');
        var merged = mergeApprovedMedia(prior.data.media_refs, addedMedia);
        if (merged.length !== prior.data.media_refs.length) row.media_refs = merged;
        q = sb.from('jsa_documents').update(row).eq('id',id).eq('user_id',uid).eq('updated_at',prior.data.updated_at);
      } else {
        q = sb.from('jsa_documents').update(row).eq('id',id);
      }
      ensureStillMine(); ensureMediaDocument();
      var result = await q.select('*').single();
      if (addedMedia.length && (!result || result.error || !result.data)) throw new Error('참고 사진 저장 중 충돌 또는 확인 실패. 기존 자료를 변경하지 않았는지 확인 후 다시 시도해 주세요.');
      return result;
    }
    /* Issue #34 FIX-02 — 같은 저장 키로 이미 기록된 행(응답 유실 뒤 재시도)을 찾았을 때,
       재시도 사이에 고친 편집을 같은 행에 UPDATE 로 반영한다. 이 UPDATE 가 오류를 반환하거나
       예외를 던지면 「이전 저장본」을 성공처럼 돌려주지 않고 실패를 던진다. 호출자(doSave)는
       이 실패를 받아 dirty·saveKey·saveAttempt(키·문서번호·개정)를 그대로 둔 채
       이전 저장본과 아직 저장되지 않은 편집을 분리해 보여 주고 같은 저장으로 재시도하게 한다.
       (saveDoc 함수 추출 검증을 위해 두 도우미도 saveDoc 안에 둔다.) */
    function recoveredEditError(prev, rec2, cause) {
      var pm = (prev && prev.meta) || {};
      var rm = (rec2 && rec2.meta) || {};
      var base = (cause && cause.message) ? cause.message : '기존 저장본 갱신에 실패했습니다.';
      var err = new Error(base);
      err.kind = 'recover_update_failed';
      err.code = (cause && cause.code) || '';
      err.saved = { docNo: trim(pm.docNo), rev: String(Number(pm.rev) || 0), taskName: trim(pm.taskName) };
      err.unsaved = { docNo: trim(rm.docNo), rev: String(Number(rm.rev) || 0), taskName: trim(rm.taskName) };
      return err;
    }
    async function applyRecoveredEdits(prev, rec2) {
      var pm = (prev && prev.meta) || {};
      var rm = (rec2 && rec2.meta) || {};
      var sameId = !!prev && !!prev.id &&
        trim(pm.docNo) === trim(rm.docNo) &&
        String(Number(pm.rev) || 0) === String(Number(rm.rev) || 0);
      if (!sameId) {
        throw recoveredEditError(prev, rec2, new Error('같은 저장 키의 이전 저장본과 문서 번호·개정이 달라 편집을 반영하지 못했습니다.'));
      }
      var upRes;
      try {
        upRes = await updateOwnedRow(prev.id,rec2);
      } catch (e) {
        throw recoveredEditError(prev, rec2, e);
      }
      if (!stillMine()) throw accountChangedError();
      if (!upRes || upRes.error || !upRes.data) {
        throw recoveredEditError(prev, rec2, (upRes && upRes.error) || new Error('기존 저장본 갱신 응답이 없습니다.'));
      }
      if (!isOwnRow(upRes.data)) throw recoveredEditError(prev, rec2, ownerMismatchError('갱신'));
      var upRec = rowToRec(upRes.data);
      upRec.ownerId = String(upRes.data.user_id);
      var cache0 = upsertRec(readOwnerCache(uid), upRec);
      if (!writeOwnerCache(uid, cache0)) {
        upRec.cacheWriteFailed = true; // server succeeded; old local cache remains unmodified
      }
      return upRec;
    }
    if (uid && sb) {
      /* 같은 저장 키로 이미 저장된 행이 있으면(이전 응답 유실 뒤 재시도) 새로 넣지 않고 그 행을 갱신한다 */
      if (!(mode === 'update' && rec.id)) {
        var prev = await recoverSavedByKey(recKey, uid, epoch);
        ensureStillMine();
        if (prev) {
          /* 내 이전 시도가 이미 기록됐다(응답 유실) — 새 행을 만들지 않고 그 행에
             재시도 사이의 편집을 반영한다. 반영 실패는 성공으로 돌려주지 않는다(FIX-02). */
          return await applyRecoveredEdits(prev, rec);
        }
      }
      ensureMediaDocument(); var row = recToRow(Object.assign({},rec,{media:addedMedia}), {omitMedia:mode==='update'&&!!rec.id});
      ensureStillMine();   /* 요청 직전 재확인 — 계정이 바뀐 뒤 새 계정으로 잘못 저장하지 않는다 */
      var res;
      if (mode === 'update' && rec.id) {
        res = await updateOwnedRow(rec.id,rec);
      } else {
        res = await sb.from('jsa_documents').insert(row).select('*').single();
      }
      ensureStillMine();
      if (res.error) {
        var msg = res.error.message || 'DB 저장 실패';
        if (res.error.details) msg += ' / ' + res.error.details;
        var err = new Error(msg);
        err.code = res.error.code || '';
        if (res.error.code === '23505' || /duplicate key|unique|이미 존재/i.test(msg)) {
          /* 혹시 내 직전 시도가 이미 들어갔는지 저장 키로 한 번 더 확인.
             23505 회복 분기도 같은 계약 — 찾은 기존 행에 편집을 UPDATE 로 반영하고,
             그 UPDATE 가 실패하면 기존 행을 성공처럼 반환하지 않고 실패를 던진다(FIX-02). */
          var mine = await recoverSavedByKey(recKey, uid, epoch);
          ensureStillMine();
          if (mine) return await applyRecoveredEdits(mine, rec);
          err.kind = 'docno_conflict';
        } else {
          err.kind = 'save_failed';
        }
        throw err;
      }
      var saved = rowToRec(res.data);
      /* insert·update 응답의 소유자 검증 — user_id 누락·불일치는 성공으로 돌려주지 않는다(fail-closed) */
      if (!isOwnRow(res.data)) {
        if (!transitionGate.active) throw ownerMismatchError('저장');
        throw accountChangedError();
      }
      saved.ownerId = String(res.data.user_id);
      var cache = upsertRec(readOwnerCache(uid), saved);
      if (!writeOwnerCache(uid, cache)) {
        saved.cacheWriteFailed = true; // server succeeded; old local cache remains unmodified
      }
      return saved;
    }

    /* 세션은 있는데 서버 클라이언트를 못 불러온 경우 — 게스트 저장소로 떨어뜨려 섞지 않는다 */
    if (uid && !sb) {
      var nerr = new Error('서버 연결을 불러오지 못해 저장하지 못했습니다. 새로고침 후 다시 시도해 주세요.');
      nerr.kind = 'save_failed';
      throw nerr;
    }

    /* 게스트 — 브라우저에만 저장 */
    var local = makeLocalRec(rec);
    if (recKey) {
      local.saveKey = recKey;
      local.workflow = Object.assign({}, workflowObj(local.workflow), { save: { key: recKey, at: new Date().toISOString() } });
    }
    /* FIX04 ③ — 게스트 저장소 원본(LS_DOCS)을 그대로 읽고 게스트 문서만 ID 기준으로 merge 한다.
       소유자 필드가 남아 화면에서 차단된 원본 레코드는 삭제·변형·승계하지 않고 LS_DOCS 에 그대로 보존한다. */
    var store0 = readLocal(LS_DOCS);
    var arr0 = store0.filter(isGuestRec);
    var previousLocal = mode==='update' ? arr0.find(function(d){return d.id===local.id;}) : null;
    if (mode==='update' && !previousLocal) throw new Error('기존 로컬 문서를 찾지 못했습니다. 기존 자료는 변경하지 않았습니다.');
    local.media = previousLocal ? (addedMedia.length ? mergeApprovedMedia(previousLocal.media || [],addedMedia) : previousLocal.media || []) : addedMedia.slice();
    delete local.mediaIntent; delete local.approvedMedia; delete local.mediaDocEpoch;
    if (!previousLocal && arr0.length >= CFG.maxLocalDocs) throw new Error('이 브라우저 저장 한도 '+CFG.maxLocalDocs+'건에 도달했습니다. 기존 문서는 삭제하지 않았습니다.');
    /* 같은 저장 키가 이미 있으면(이전 저장 응답 유실 뒤 재시도) 중복 생성 대신 그 기록을 돌려준다 */
    if (recKey) {
      for (var i = 0; i < arr0.length; i++) {
        if (arr0[i] && saveKeyOfRec(arr0[i]) === recKey) return arr0[i];
      }
    }
    var dup = arr0.some(function (d) {
      return d && d.id !== local.id &&
        trim(((d.meta) || {}).docNo) === trim(local.meta.docNo) &&
        String(((d.meta) || {}).rev) === String(local.meta.rev);
    });
    if (dup) {
      var derr = new Error('같은 Doc No.·Rev 문서가 이미 이 브라우저에 있습니다.');
      derr.kind = 'docno_conflict';
      throw derr;
    }
    /* 차단된 원본 레코드(소유자 필드 잔류)는 순서·내용 그대로 뒤에 붙여 보존하고,
       상한(maxLocalDocs)은 게스트 문서에만 적용한다 */
    var blocked0 = store0.filter(function (d) { return !isGuestRec(d); });
    var guests = upsertRec(arr0, local);
    guests.sort(function (a, b) { return (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0); });
    var arr = guests.concat(blocked0);
    if (!writeLocal(LS_DOCS, arr)) {
      throw new Error('브라우저 저장 공간이 부족해 저장하지 못했습니다. 기존 문서와 사진은 그대로 보존했습니다.');
    }
    return local;
  }

  async function deleteRec(rec) {
    if (!rec) return;
    if (transitionGate.active) return;   /* 전환 잠금 중에는 삭제하지 않는다 */
    var uid = currentUid();
    var epoch = state.accountEpoch || 0;
    if (rec.origin === 'remote') {
      if (!uid || !sb) throw new Error('로그인 세션이 없어 서버 문서를 삭제할 수 없습니다.');
      var res = await sb.from('jsa_documents').delete().eq('id', rec.id);
      if (res.error) throw new Error(res.error.message || 'DB 삭제 실패');
      /* 삭제 요청은 그 계정 토큰으로 나갔다 — 응답을 기다리는 사이 계정이 바뀌어도
         삭제한 문서는 그 계정의 캐시에서만 지우고 현재 화면은 건드리지 않는다. */
      removeFromOwnerCache(uid, rec.id);
      if (transitionGate.active || epoch !== (state.accountEpoch || 0) || uid !== currentUid()) return;
    } else if (!uid) {
      /* FIX04 ③ — 게스트 문서만 ID 기준으로 삭제한다. 소유자 필드가 남아 차단된 원본 레코드는
         id 가 같더라도 지우지 않고 LS_DOCS 에 그대로 보존한다(임의 삭제·자동 승계 금지). */
      writeLocal(LS_DOCS, readLocal(LS_DOCS).filter(function (d) {
        return !(d && d.id === rec.id && isGuestRec(d));
      }));
    } else if (transitionGate.active || epoch !== (state.accountEpoch || 0) || uid !== currentUid()) {
      return;
    }
    if (uid) removeFromOwnerCache(uid, rec.id);
    if (transitionGate.active || epoch !== (state.accountEpoch || 0) || uid !== currentUid()) return;
    state.docs = (state.docs || []).filter(function (d) { return d.id !== rec.id; });
    try { invalidateStaleOutput(); } catch (e) { /* ignore */ }
    if (state.current && state.current.id === rec.id) { state.current = null; paintSaveState(); }
  }

  /* ------------------------------------------- 편집 중 문서 → 저장 레코드 */
  function currentRecord(opts) {
    opts = opts || {};
    var doc = currentDoc();
    var items = [];
    (doc.phases || []).forEach(function (ph) {
      (ph.rows || []).forEach(function (r) {
        if (!rowHasText(r)) return;
        var hs = rowHazards(r).map(function (hz) {
          var pair = { hazard: trim(hz.hazard), measure: trim(hz.measure) };
          EVAL_KEYS.concat(EVAL_META_KEYS).forEach(function (k) { if (trim(hz[k])) pair[k] = trim(hz[k]); });
          return pair;
        });
        var item = {
          phase: ph.phase,
          task: trim(r.task), hazard: hs[0].hazard, measure: hs[0].measure,
          /* 한 작업 내용의 여러 위험요소·대책 쌍(상세 버전) — 예전 문서에는 없다 */
          hazards: hs.length > 1 ? hs : undefined,
          evidence: trim(r.evidence)
        };
        /* 관측/추론/확인 불가 라벨과 원문을 저장·재열기·출력까지 보존한다(리뷰 보고서 2) */
        if (r.evidenceStatus) item.evidenceStatus = r.evidenceStatus;
        if (r.evidenceLabel) item.evidenceLabel = r.evidenceLabel;
        if (r.evidenceRaw) item.evidenceRaw = r.evidenceRaw;
        if (r.evidenceMixed) item.evidenceMixed = true;
        if (r.evidenceUnlinked) item.evidenceUnlinked = true;
        /* 평가 기법 칸(빈도·강도·위험도·등급·잔여위험·판정·4M) — 한 쌍이어도 저장한다 */
        EVAL_KEYS.concat(EVAL_META_KEYS).forEach(function (k) { if (trim(hs[0][k])) item[k] = trim(hs[0][k]); });
        items.push(item);
      });
    });
    var aiNow = state.ai || {};
    var docAm = doc.analysisMeta || {};
    var analysisMeta = {
      observed: aiNow.observed || docAm.observed || [],
      observedStatus: aiNow.observedStatus || docAm.observedStatus || [],
      observedLabels: aiNow.observedLabels || docAm.observedLabels || [],
      needCheck: aiNow.needCheck || docAm.needCheck || [],
      limitations: aiNow.limitations || docAm.limitations || [],
      evidenceSummary: aiNow.evidenceSummary || docAm.evidenceSummary || null,
      coverage: aiNow.coverage || docAm.coverage || null,
      reverseCoverage: (aiNow.reverseCoverage && typeof aiNow.reverseCoverage === 'object') ? aiNow.reverseCoverage
        : ((docAm.reverseCoverage && typeof docAm.reverseCoverage === 'object') ? docAm.reverseCoverage : null),
      /* [2026-12-29 R7] 이 문서를 만든 평가 기법 스냅샷 — 저장·재열기·일괄·회사양식 출력이 이 스키마를 따른다 */
      evalMethod: (docAm.evalMethod && docAm.evalMethod.kind) ? docAm.evalMethod : evalMethodSnapshot()
    };
    return {
      id: (state.current && state.current.id) || null,
      origin: (state.current && state.current.origin) || 'local',
      meta: doc.meta,
      flow: (doc.flow || []).filter(function (s) { return trim(s); }).map(function (s) { return trim(s); }),
      items: items,
      media: (state.current && state.current.media) || state.mediaRefs || [],
      detailLevel: state.appliedLevel || state.detailLevel,
      /* 미해결 평가 상태(미확인 기본값·계산 보류·미검증 메모)가 남아 있으면 검토완료 상태를 저장하지 않는다 */
      status: evalOutputBlocked(doc).blocked ? 'draft' : (opts.status || ($('chkReviewed') && $('chkReviewed').checked ? 'reviewed' : 'draft')),
      sourceDocId: (state.reference && state.reference.sourceId) || (state.current && state.current.sourceDocId) || null,
      createdAt: (state.current && state.current.createdAt) || '',
      updatedAt: '',
      /* SEC-06 FIX-02 — 분석 근거(basis)와 텍스트 기반 표시를 저장 레코드에 보존한다 */
      basis: normBasis(doc && doc.basis),
      textOnly: !!(state.ai && (state.ai.textOnly || doc && doc.textOnly)),
      photosSent: (state.ai && typeof state.ai.photosSent === 'number') ? state.ai.photosSent
        : ((doc && typeof doc.photosSent === 'number') ? doc.photosSent : (doc && doc.basis === 'text' ? 0 : null)),
      analysisMeta: analysisMeta,
      /* 기존 승인·이력 workflow 를 보존한 채 analysis 키만 갱신한다 */
      workflow: (state.current && state.current.workflow && typeof state.current.workflow === 'object' && !Array.isArray(state.current.workflow))
        ? JSON.parse(JSON.stringify(state.current.workflow)) : {}
    };
  }

  function safeThumbUrl(s) {
    return typeof s==='string' && s.length<=500000 && /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(s) ? s : '';
  }
  function resetThumbReview(uncheck) {
    state.thumbReview=null;
    if (uncheck && $('svThumbs')) $('svThumbs').checked=false;
    if ($('svThumbApproved')) $('svThumbApproved').checked=false;
    if ($('svThumbList')) $('svThumbList').textContent='';
    if ($('svThumbPreview')) $('svThumbPreview').classList.add('hidden');
  }
  function thumbnailSources(mode) {
    // For per-photo batch, only the selected item's photo, never the shared global array.
    var it=state.batch && state.batch.active>=0 ? batchActiveItem() : null;
    if (it) return it.photo && it.photo.data ? ['data:'+it.photo.mimeType+';base64,'+it.photo.data] : [];
    if (state.photos.length) return state.photos.map(function(p){return p.dataUrl;});
    // Copy/revision/reference can explicitly opt-in to re-reviewed historical thumbnails.
    if (mode==='copy' || mode==='revision' || (!state.current && state.reference)) {
      return ((state.current && state.current.media) || state.mediaRefs || []).map(function(m){return m && m.thumb;});
    }
    if (!state.current && !state.reference) return (state.mediaRefs||[]).filter(function(m){return m && m.kind==='video-frame';}).map(function(m){return m.thumb;});
    return [];
  }
  function sameThumbSources(a,b) {
    return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every(function(v,i){return v===b[i];});
  }
  async function prepareThumbApproval(mode, rec) {
    if (!$('svThumbs') || !$('svThumbs').checked) return [];
    var src=thumbnailSources(mode), epoch=state.docEpoch, account=state.accountEpoch||0, key=rec.saveKey;
    if (!src.length) { toast('추가할 참고 썸네일이 없습니다 — 기존 자료는 그대로 유지합니다.', 'warn'); return []; }
    if (src.length>20 || src.some(function(v){return typeof v!=='string'||v.length>2400100||!/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(v);})) throw new Error('참고 사진 형식·수량을 확인해 주세요. 기존 자료는 변경하지 않았습니다.');
    var prev=state.thumbReview;
    if (prev && prev.epoch===epoch && prev.account===account && prev.mode===mode && prev.key===key && sameThumbSources(prev.src,src) && $('svThumbApproved') && $('svThumbApproved').checked) return prev.refs;
    resetThumbReview(false);
    var refs=[];
    for (var i=0;i<src.length;i++) {
      var t=await makeThumb(src[i],CFG.thumbPx);
      if (!t || !safeThumbUrl(t.dataUrl)) throw new Error('썸네일 미리보기 실패 — 저장하지 않았습니다.');
      refs.push({refId:key+':thumb:'+i,name:'참고 사진 '+(i+1),w:t.w,h:t.h,sizeKB:Math.round(t.dataUrl.length*0.75/1024),thumbKB:Math.round(t.dataUrl.length*0.75/1024),thumb:t.dataUrl});
    }
    if (state.docEpoch!==epoch || (state.accountEpoch||0)!==account || transitionGate.active || !sameThumbSources(src,thumbnailSources(mode)) || !$('svThumbs').checked) throw accountChangedError();
    var box=$('svThumbPreview'), list=$('svThumbList');
    if (!box || !list || !$('svThumbApproved')) throw new Error('미리보기 확인이 필요한 참고 사진입니다.');
    list.textContent='';
    refs.forEach(function(m){var im=document.createElement('img');im.src=m.thumb;im.alt=m.name;im.className='w-24 h-20 object-cover rounded border';list.appendChild(im);});
    box.classList.remove('hidden');
    state.thumbReview={epoch:epoch,account:account,mode:mode,key:key,src:src,refs:refs};
    if ($('svHint')) $('svHint').textContent='미리보기에서 개인정보·회사 정보가 남지 않았는지 확인하고 동의 후 저장을 다시 눌러 주세요. (로그인: 서버 DB / 게스트: 이 브라우저)';
    return null;
  }
  function makeThumb(dataUrl, maxSide) {
    return new Promise(function (resolve) {
      if (!dataUrl) return resolve(null);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round((img.width || 1) * scale));
        c.height = Math.max(1, Math.round((img.height || 1) * scale));
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        try { resolve({ dataUrl: c.toDataURL('image/jpeg', CFG.thumbQuality), w: c.width, h: c.height }); }
        catch (e) { resolve(null); }
      };
      img.onerror = function () { resolve(null); };
      img.src = dataUrl;
    });
  }
  async function collectMedia() {
    var out = [];
    for (var i = 0; i < state.photos.length; i++) {
      var p = state.photos[i];
      var t = await makeThumb(p.dataUrl, CFG.thumbPx);
      out.push({
        name: p.name, w: p.w, h: p.h, sizeKB: p.sizeKB,
        thumbKB: t ? Math.round(t.dataUrl.length * 0.75 / 1024) : 0,
        thumb: t ? t.dataUrl : ''
      });
    }
    return out;
  }
  function renderPhotoRefs(media) {
    state.mediaRefs = media || [];
    var box = $('photoRefs'), list = $('photoRefsList');
    if (!box || !list) return;
    var withThumb = state.mediaRefs.filter(function (m) { return m && safeThumbUrl(m.thumb); });
    if (!withThumb.length) { box.classList.add('hidden'); list.innerHTML = ''; return; }
    box.classList.remove('hidden');
    list.innerHTML = withThumb.map(function (m) {
      return '<div class="rounded-lg overflow-hidden border border-slate-200 bg-white">' +
        '<img src="' + esc(safeThumbUrl(m.thumb)) + '" alt="' + esc(m.name || '참고 사진') + '" class="w-full h-20 object-cover">' +
        '<p class="px-1.5 py-1 text-[10px] text-slate-500 truncate" title="' + esc(m.name || '') + '">' + esc(m.name || '참고 사진') + '</p></div>';
    }).join('');
  }

  /* ------------------------------------------------------------- 폼 채우기 */
  function fillForm(meta) {
    Object.keys(META_INPUTS).forEach(function (k) {
      var el = $(META_INPUTS[k]);
      if (!el) return;
      var v = meta && meta[k] != null ? String(meta[k]) : '';
      if (el.tagName === 'SELECT') {
        el.value = v;
        if (el.value !== v) el.value = '';
      } else {
        el.value = v;
      }
    });
    try { updateRaRetentionUI(); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------- 저장 UI · 실행 */
  function paintSaveState() {
    var el = $('saveState');
    if (!el) return;
    if (state.current) {
      el.classList.remove('hidden');
      var stChip = {
        reviewed: 'bg-emerald-100 text-emerald-700', approved: 'bg-sky-100 text-sky-700',
        rejected: 'bg-rose-100 text-rose-700'
      }[state.current.status] || 'bg-amber-100 text-amber-800';
      var stText = { reviewed: '검토완료 저장됨', approved: '승인완료', rejected: '반려됨' }[state.current.status] || '임시저장됨';
      el.className = 'chip ' + stChip;
      el.textContent = stText +
        ' · ' + ((state.current.meta && state.current.meta.docNo) || '') +
        ' Rev ' + ((state.current.meta && state.current.meta.rev) || 0) +
        ' · ' + (state.current.origin === 'local' ? '이 브라우저' : '서버');
    } else if (state.doc) {
      el.classList.remove('hidden');
      el.className = 'chip bg-slate-100 text-slate-600';
      el.textContent = '아직 저장하지 않았습니다';
    } else {
      el.classList.add('hidden');
    }
  }

  /* 대시보드·승인 바에서 문서 상태가 바뀌면 편집 중인 문서와 미리보기·PDF/인쇄 승인 띠가
     같은 상태를 쓰도록 한 자리에서 맞춘다(편집기를 다시 열지 않아도 즉시 반영). */
  JSA.applyStatusChange = function (id, status, workflow) {
    if (!id) return false;
    var hit = false;
    (state.docs || []).forEach(function (d) {
      if (d && d.id === id) { d.status = status; d.workflow = workflow; hit = true; }
    });
    if (state.current && state.current.id === id) {
      state.current.status = status;
      state.current.workflow = workflow;
      hit = true;
    }
    if (!hit) return false;
    paintSaveState();
    if (state.doc) renderPreview();       /* 미리보기 본문 + 승인 띠(jsa-p45 가 붙인다) */
    try { window.dispatchEvent(new CustomEvent('jsa:doc-changed')); } catch (e) { /* ignore */ }
    return true;
  };

  /* Issue #34 — 참고자료(검토 대기 초안)에서 불러온 문서 게이트: 미승인 초안은 검토·열람만 허용하고
     다운로드·현장적용(저장 완료)·AI 자동전송을 차단한다(8035302729 P0). */
  function riskDbGate() { return !!(state.riskDbRef && state.riskDbRef.unapprovedDraft); }
  /* 2026-12-28 (Lily P0) — 평가표 미해결 상태(미확인 기본값·계산 보류) 게이트.
     · 기본값 출처(defaultFields/defaulted/scoreSource='default')가 남은 항목과 계산 보류(pending)를 문서 전체에서 찾는다.
     · 검토 완료 체크(티켓)만으로는 지워지지 않는다 — 값이 현장 확인되기 전에는 검토 완료 저장·최종 Excel/PDF 불가.
     · 단순 초안 미리보기(jsa-eval docHtml)는 막지 않고 「초안 미리보기」 안내와 「기본값」 배지만 붙인다. */
  /* [2026-12-30 릴리 R7 보완 #8207059262] 복원 행(sourceOmitted)이 아직 행 단위 커버리지 HOLD 인가 —
     scan() 의 coverage 판정과 같은 조건. 이 HOLD 가 풀려야 그 누락 원본이 「확인됨」으로 센다. */
  function covPairHeld(p) {
    if (!p) return false;
    var issue = trim(p.evalIssue);
    if (issue === 'source_omitted' || issue === 'source_incomplete') return true;
    var rl = trim(p.reviewLabel);
    var df = trim(p.defaultFields);
    var prov = p.defaulted === '1' || trim(p.scoreSource) === 'default' || /^기본값\(검토 필요\)/.test(rl) || !!df;
    var pend = !!trim(p.evalPending) || trim(p.scoreSource) === 'pending';
    return !!(trim(p.sourceOmitted) && (pend || prov || trim(p.reviewRequired) === '1'));
  }
  function unresolvedEvalInfo(doc) {
    var info = { defaults: [], pending: [], review: [], coverage: [], total: 0 };
    function scan(p, label) {
      if (!p) return;
      var df = trim(p.defaultFields);
      var rl = trim(p.reviewLabel);
      var prov = p.defaulted === '1' || trim(p.scoreSource) === 'default' || /^기본값\(검토 필요\)/.test(rl) || !!df;
      var pendingMsg = trim(p.evalPending);
      var pend = !!pendingMsg || trim(p.scoreSource) === 'pending';
      var issue = trim(p.evalIssue);
      /* [2026-12-29 릴리 R6 P0] 역방향 커버리지 누락 복원·미완료 문서 HOLD — 자동 확정·최종 출력 차단.
         사용자가 평가표에서 값을 실제로 확인·수정하면 applyPairEval 이 evalIssue/evalPending/reviewRequired 를 지워 해제된다. */
      if (issue === 'source_omitted' || issue === 'source_incomplete' || (trim(p.sourceOmitted) && (pend || prov || trim(p.reviewRequired) === '1'))) {
        info.coverage.push({
          label: label || '', issue: issue || 'source_omitted',
          fatal: issue === 'fatal_unconfirmed' || COV_FATAL_RE.test(trim(p.hazard))
        });
      }
      if (prov) info.defaults.push({ label: label || '', fields: df || 'freq,sev', reviewLabel: rl });
      if (pend) info.pending.push({ label: label || '', pending: pendingMsg || '확인 필요', fatal: issue === 'fatal_unconfirmed' });
      /* [2026-12-28 릴리 R2 P1] 검증되지 않은(구버전·모호) 확인 메모의 reviewRequired 도 게이트에서 막는다.
         현재 엄격 splitScaleValue 로 분리돼 scaleMemoValidated='1' 이 붙은 메모만 통과한다. */
      if (!prov && !pend && trim(p.reviewRequired) === '1' && /^(?:AI 값 정리\(검토 필요\)|확인 필요)/.test(rl) && trim(p.scaleMemoValidated) !== '1') {
        info.review.push({ label: label || '', reviewLabel: rl || '검토 필요 메모(미검증)' });
      }
    }
    (doc && doc.phases || []).forEach(function (ph) {
      (ph.rows || []).forEach(function (r) {
        if (!r) return;
        if (Array.isArray(r.hazards) && r.hazards.length) r.hazards.forEach(function (h) { if (h) scan(h, trim(h.hazard) || trim(r.task)); });
        else scan(r, trim(r.hazard) || trim(r.task));
      });
    });
    /* [2026-12-29 릴리 R7 P0] 문서 수준 역방향 대조 표식 — 원본 잘림(truncated)은 평가 기법·행 편집과 무관하게 차단한다.
       [2026-12-30 릴리 R7 보완 #8207059262] 누락 복원(incomplete)은 저장된 옛 집계(missing·restored)만으로 해제하지 않는다 —
       지금 이 문서에 남아 있는 복원 행(sourceOmitted) 중 행 단위 HOLD 가 모두 풀려 사람이 확인한 것이
       기록된 누락 수(missing)를 모두 채우기 전에는 문서 커버리지 블록을 유지한다(수정·저장·재열기 포함).
       [2026-12-30 릴리 R8 보완 #8208594995] 확인된 복원 행은 행 수가 아니라 「고유한 원본 ID(sourceOmitted)」로 센다 —
       같은 sourceOmitted 를 가진 행이 2개여도 서로 다른 누락 원본 2건을 덮은 것이 아니다(중복 행은 1건으로만).
       저장된 기대 누락 ID 목록(reverseCoverage.missingSourceIds)이 있으면 그 ID 가 모두 확인돼야 해제하고,
       남은 ID 를 증명할 수 없으면 보류를 유지한다 — reconcileReverseCoverage 의 source-ID 1:1 대조와 같은 원칙. */
    var phArr = doc && doc.phases;
    var rcDoc = (doc && doc.analysisMeta && doc.analysisMeta.reverseCoverage) || null;
    var docTrunc = !!((phArr && phArr.__coverageTruncated) || (rcDoc && rcDoc.truncated === true));
    var docIncomplete = !!((phArr && phArr.__coverageIncomplete) || (rcDoc && rcDoc.incomplete === true));
    var docMissing = Number((rcDoc && rcDoc.missing != null) ? rcDoc.missing : (phArr ? phArr.__coverageMissing : undefined));
    if (!isFinite(docMissing) || docMissing < 0) docMissing = 0;
    var covExpectedIds = [];
    if (rcDoc && Array.isArray(rcDoc.missingSourceIds)) {
      rcDoc.missingSourceIds.forEach(function (x) {
        var id = trim(x);
        if (id && covExpectedIds.indexOf(id) < 0) covExpectedIds.push(id);
      });
    }
    var covConfirmedIds = {}, covConfirmedCount = 0, covRestoredHeld = 0;
    (phArr || []).forEach(function (ph) {
      (ph && ph.rows || []).forEach(function (r) {
        if (!r) return;
        var hs = (Array.isArray(r.hazards) && r.hazards.length) ? r.hazards : [r];
        hs.forEach(function (p) {
          if (!p || !trim(p.sourceOmitted)) return;
          /* 비워진 복원 행은 「복원·유지」로 세지 않는다 — 누락 원본이 문서에 남아 있어야 한다 */
          if (!trim(p.hazard) && !trim(p.measure)) { covRestoredHeld++; return; }
          if (covPairHeld(p)) { covRestoredHeld++; return; }
          var oid = trim(p.sourceOmitted);
          if (!covConfirmedIds[oid]) { covConfirmedIds[oid] = true; covConfirmedCount++; }
        });
      });
    });
    var covMissingExpected = 0;
    covExpectedIds.forEach(function (id) { if (!covConfirmedIds[id]) covMissingExpected++; });
    if (docTrunc) {
      info.coverage.push({ label: '원본 항목 잘림(역방향 대조 미완료)', issue: 'source_truncated', fatal: false, docLevel: true });
    } else if (docIncomplete) {
      /* 모든 누락 원본이 지금 문서의 복원 행으로 남아 「서로 다른 ID」로 확인됐을 때만 해제한다 — 하나라도 확인 전이면 행 표식이 이미 막고,
         행 표식이 보이지 않는데 고유 확인 ID 가 모자라거나 저장된 기대 ID 가 남아 있으면(일부 복원·중복 행·기록 불일치) 문서 블록으로 막는다. */
      var covAllRestored = docMissing > 0 && covRestoredHeld === 0 && covConfirmedCount >= docMissing && covMissingExpected === 0;
      if (!covAllRestored && !info.coverage.length) {
        info.coverage.push({ label: '문서 역방향 대조 미완료', issue: 'source_incomplete', fatal: false, docLevel: true,
          confirmedUnique: covConfirmedCount, expectedMissing: covMissingExpected });
      }
    }
    info.total = info.defaults.length + info.pending.length + info.review.length;
    return info;
  }
  function evalOutputBlocked(doc) {
    var d = doc || state.doc;
    if (!d) return { blocked: false, kind: '', info: null, message: '' };
    var info = unresolvedEvalInfo(d);
    if (info.coverage.length) {
      var covFatal = info.coverage.some(function (x) { return x.fatal; });
      return { blocked: true, kind: 'coverage', info: info,
        message: (covFatal ? '치명 위험 누락 복원 ' : '원본 항목 누락(HOLD) ') + info.coverage.length + '건이 남아 있어 자동 확정·최종 출력(Excel/PDF)을 할 수 없습니다 — 누락 복원 행을 확인해 주세요.' };
    }
    if (info.defaults.length) {
      return { blocked: true, kind: 'defaults', info: info,
        message: '현장 미확인 기본값이 ' + info.defaults.length + '건 남아 있어 검토 완료·최종 출력(Excel/PDF)을 할 수 없습니다 — 평가표에서 기본값을 실제 값으로 확인해 주세요.' };
    }
    if (info.pending.length) {
      var fatal = info.pending.some(function (x) { return x.fatal; });
      return { blocked: true, kind: fatal ? 'fatal' : 'pending', info: info,
        message: (fatal ? '치명 위험 미확정 ' : '확인 필요(계산 보류) ') + info.pending.length + '건이 남아 있어 검토 완료·최종 출력(Excel/PDF)을 할 수 없습니다 — 평가표에서 값을 확인·입력해 주세요.' };
    }
    if (info.review.length) {
      return { blocked: true, kind: 'review', info: info,
        message: '검증되지 않은 확인 메모(검토 필요) ' + info.review.length + '건이 남아 있어 검토 완료·최종 출력(Excel/PDF)을 할 수 없습니다 — 평가표에서 값을 다시 확인해 주세요.' };
    }
    return { blocked: false, kind: '', info: info, message: '' };
  }
  function evalModeActive() {
    try { return !!(window.JSAEval && window.JSAEval.isActive && window.JSAEval.isActive()); } catch (e) { return false; }
  }
  function evalGateActive(doc) {
    /* [2026-12-29 릴리 R6 P0] 역방향 커버리지 누락(coverage) 게이트는 평가 기법 선택과 무관하게 차단한다. */
    if (evalModeActive()) return evalOutputBlocked(doc || state.doc);
    var b = evalOutputBlocked(doc || state.doc);
    if (b.blocked && b.kind === 'coverage') return b;
    return { blocked: false, kind: '', info: b.info, message: '' };
  }
  JSA.methodKindOf = methodKindOf;
  JSA.methodTitleOf = methodTitleOf;
  JSA.evalMethodOf = evalMethodOf;
  JSA.unresolvedEvalInfo = unresolvedEvalInfo;
  JSA.evalOutputBlocked = evalOutputBlocked;
  JSA.evalGateActive = evalGateActive;
  function riskDbGateBlocked() {
    if (!riskDbGate()) return false;
    toast('미승인 검토 전용 초안입니다 — 다운로드·현장적용·AI 자동전송이 차단됩니다. 검토·열람만 가능합니다.', 'warn');
    return true;
  }
  JSA.riskDbGate = riskDbGate;
  function riskDbProvenanceHtml(r, pv) {
    var rec = pv.record || {};
    var h = [];
    h.push('<p class="text-[11px] text-amber-900"><b>레코드</b> ' + esc(rec.id || '') + ' · ' + esc(rec.batch || '') + ' · 개정 ' + esc(rec.revision || '') + ' · 기준일 ' + esc(rec.date || '') +
      ' · 상태 ' + esc(rec.status || '') + ' · published=' + String(rec.published === true) + ' · approved=' + String(rec.approved === true) + ' · downloadable=' + String(rec.downloadable === true) +
      ' · siteReviewStatus=' + esc(rec.siteReviewStatus || '') + ' · scoreUse=' + esc(rec.scoreUse || '') + '</p>');
    if (rec.scope) h.push('<p class="text-[11px] text-amber-900"><b>적용 범위</b> ' + esc(rec.scope) + '</p>');
    if (rec.scopeExclusions && rec.scopeExclusions.length) h.push('<p class="text-[11px] text-amber-900"><b>적용 제외</b> ' + esc(rec.scopeExclusions.join(' / ')) + '</p>');
    if (rec.holdConditions && rec.holdConditions.length) h.push('<p class="text-[11px] text-amber-900"><b>HOLD 조건</b></p><ul class="rdb-legal">' + rec.holdConditions.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>');
    h.push('<p class="text-[11px] text-amber-900"><b>상태·근거 요약</b> · ' + esc((pv.batch && pv.batch.dbRevision) || '') + ' · ' + esc((pv.batch && pv.batch.date) || '') + ' · ' + esc((pv.batch && pv.batch.corpusId) || '') + ' · 출처 ' + pv.sources.length + '건</p>');
    (pv.sources || []).forEach(function (s) {
      var label = esc(s.title || s.sourceId || '') + (s.identifier ? ' (' + esc(s.identifier) + ')' : '');
      h.push('<p class="text-[10.5px] text-amber-800">· ' + (s.url ? '<a class="underline" href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>' : label) + '</p>');
    });
    (pv.risks || []).forEach(function (rk) {
      h.push('<p class="text-[10.5px] text-amber-900"><b>' + esc(rk.riskId || '') + '</b> · siteReviewStatus=' + esc(rk.siteReviewStatus || '') + ' · gradeUse=' + esc(rk.gradeUse || '') + ' · likelihoodStatus=' + esc(rk.likelihoodStatus || '') +
        ' · criticalControls ' + (rk.criticalControls || []).length + ' · evidenceRefs ' + (rk.evidenceRefs || []).length + ' · legalRefs ' + (rk.legalRefs || []).length + '</p>');
    });
    h.push('<p class="text-[10.5px] text-amber-900"><b>provenance(한계·출처)</b></p><ul class="rdb-legal">' + (pv.limitations || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>');
    return h.join('');
  }
  function paintRiskDbBanner() {
    var box = $('rdbSourceBanner'), from = $('rdbSourceBannerFrom'), provBox = $('rdbProvenanceBox'), prov = $('rdbProvenanceBody');
    if (!box) return;
    if (!state.riskDbRef) { box.classList.add('hidden'); if (provBox) provBox.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    var r = state.riskDbRef;
    var gate = !!r.unapprovedDraft;
    box.setAttribute('data-rdb-gate', gate ? 'unapproved-review-only' : 'approved-reference');
    var lab = box.querySelector('[data-rdb-gate-label]');
    if (lab) lab.textContent = gate ? '미승인 검토 전용 초안 — 다운로드·현장적용·AI 자동전송 차단' : '검토 완료 참고자료 — 현장 확인·승인 필요(HOLD)';
    if (from) from.textContent = (r.title || '') + (r.ksic ? ' · KSIC ' + r.ksic : '');
    var btn = $('rdbUpgradeSend');
    if (btn) { btn.disabled = gate; btn.setAttribute('aria-disabled', gate ? 'true' : 'false'); }
    if (provBox && prov) {
      var pv = r.provenance || null;
      if (pv && Object.keys(pv).length) { provBox.classList.remove('hidden'); prov.innerHTML = riskDbProvenanceHtml(r, pv); }
      else { provBox.classList.add('hidden'); prov.innerHTML = ''; }
    }
  }

  function paintRefBanner() {
    var box = $('refBanner'), from = $('refBannerFrom');
    if (!box) return;
    if (!state.reference) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    if (from) {
      var r = state.reference;
      from.innerHTML = '원본: <b>' + esc(r.docNo || '') + '</b> Rev ' + esc(String(r.rev == null ? 0 : r.rev)) +
        ' · 복제 시 새 문서번호(Rev 0)로 시작하며, 이 문서에는 원본 참조가 기록됩니다.';
    }
  }

  function renderSaveModes() {
    var box = $('svModes');
    if (!box) return;
    var curRev = state.current ? (Number(state.current.meta.rev) || 0) : 0;
    var modes = state.current
      ? [
          { k: 'overwrite', t: '덮어쓰기', d: 'Rev ' + curRev + ' 유지' },
          { k: 'revision', t: '새 개정판', d: 'Rev ' + (curRev + 1) + '로 저장' },
          { k: 'copy', t: '새 문서로', d: '새 Doc No.' }
        ]
      : [{ k: 'insert', t: '새로 저장', d: '새 문서' }];
    var has = modes.some(function (m) { return m.k === state.saveMode; });
    if (!has) state.saveMode = modes[0].k;
    box.innerHTML = modes.map(function (m) {
      var on = m.k === state.saveMode;
      return '<button type="button" data-savemode="' + m.k + '" class="mode-btn ' + (on ? 'mode-on' : '') + ' px-2 py-1">' +
        '<span class="mode-name text-[11.5px]">' + esc(m.t) + '</span>' +
        '<span class="mode-desc text-[10px]">' + esc(m.d) + '</span></button>';
    }).join('');
    box.querySelectorAll('[data-savemode]').forEach(function (b) {
      b.addEventListener('click', function () {
        var nextMode = b.getAttribute('data-savemode');
        if (nextMode !== state.saveMode) {
          /* 저장 방식을 바꾸면 사용자가 의도적으로 새 논리 저장을 시작한 것 —
             이전 저장의 멱등 키·문서번호·개정 초안(saveAttempt)을 버리고 새로 발급받는다(UX34-02). */
          state.saveAttempt = null;
          state.saveKey = null;
          resetThumbReview(true);
        }
        state.saveMode = nextMode;
        renderSaveModes();
      });
    });
  }

  /* 저장 실패·충돌 표시 — 첨부 오류(#attachStatus)와 다른 상자·문구로 구분한다 */
  function hideSaveConflict() {
    var el = $('saveConflictBox');
    if (el) el.classList.add('hidden');
    state.saveConflict = null;
  }
  function showSaveConflict(info) {
    info = info || {};
    state.saveConflict = info;
    var el = $('saveConflictBox');
    var t = $('saveConflictText');
    if (el) el.classList.remove('hidden');
    if (t) {
      t.innerHTML = '<b class="mono">' + esc(info.docNo || '') + '</b> Rev ' + esc(String(info.rev == null ? 0 : info.rev)) + ' — ' +
        esc(info.message || '같은 Doc No.·Rev 문서가 이미 있습니다.') +
        '<br>편집 내용은 그대로 있습니다. <b>새 번호 발급 후 저장</b> 또는 <b>새 개정판(Rev+1)으로 저장</b>을 고르거나, Doc No.를 직접 고쳐 다시 저장하세요.';
    }
  }
  function resolveConflictNewNo() {
    if (!state.doc) return;
    hideSaveConflict();
    var no = nextDocNo(state.docs || []);
    if ($('svDocNo')) $('svDocNo').value = no;
    if ($('fDocNo')) $('fDocNo').value = no;
    if ($('svHint')) $('svHint').textContent = '새 번호 ' + no + ' 로 저장합니다.';
    state.saveAttempt = null;
    state.saveKey = newSaveKey();
    doSave();
  }
  function resolveConflictNewRev() {
    if (!state.doc) return;
    hideSaveConflict();
    var docNo = trim($('svDocNo') ? $('svDocNo').value : '');
    var maxRev = -1;
    (state.docs || []).forEach(function (d) {
      var m = (d && d.meta) || {};
      if (trim(m.docNo) === docNo) maxRev = Math.max(maxRev, Number(m.rev) || 0);
    });
    var curRev = (state.current && trim((state.current.meta || {}).docNo) === docNo) ? (Number(state.current.meta.rev) || 0) : 0;
    var newRev = String(Math.max(maxRev, curRev) + 1);
    if ($('fRev')) $('fRev').value = newRev;
    if ($('svRev')) $('svRev').textContent = newRev;
    if (state.current && trim((state.current.meta || {}).docNo) === docNo) state.saveMode = 'revision';
    state.saveAttempt = null;
    state.saveKey = newSaveKey();
    renderSaveModes();
    if ($('svHint')) $('svHint').textContent = 'Rev ' + newRev + ' 새 개정판으로 저장합니다.';
    doSave();
  }

  async function openSavePanel(scroll) {
    if (riskDbGateBlocked()) return;
    if (!state.doc) {
      toast('먼저 AI 초안을 만들거나 작업 정보를 입력해 주세요.', 'err');
      return;
    }
    var p = $('savePanel');
    if (!p) return;
    p.classList.remove('hidden');
    resetThumbReview(true);
    hideSaveConflict();
    if (!state.saveKey) state.saveKey = newSaveKey();
    await ensureDocsLoaded();
    var formNo = trim($('fDocNo') ? $('fDocNo').value : '');
    var rev = String(Number(state.current ? ((state.current.meta && state.current.meta.rev) || 0) : ($('fRev') ? ($('fRev').value || 0) : 0)) || 0);
    /* 이미 저장된 다른 문서와 같은 번호·개정이면 저장이 거절된다 → 미리 미사용 번호로 바꿔 준다 */
    var mine = !!(state.current && trim((state.current.meta || {}).docNo) === formNo);
    var noNotice = '';
    if (formNo && !mine && existsDocNo(formNo, rev)) {
      var oldNo = formNo;
      formNo = nextDocNo(state.docs);
      if ($('fDocNo')) $('fDocNo').value = formNo;
      noNotice = oldNo + ' 은(는) 이미 저장된 번호 → ' + formNo + ' 로 새 번호를 채번했습니다';
    }
    if (!formNo) {
      formNo = nextDocNo(state.docs);
      if ($('fDocNo')) $('fDocNo').value = formNo;
    }
    $('svDocNo').value = formNo;
    $('svRev').textContent = rev;
    var savedState = $('svReviewState');
    if (savedState) savedState.textContent = reviewTicket() ? '검토 완료 문서로 저장' : '임시저장 · 검토 완료 여부는 ③에서 확인하세요.';
    renderSaveModes();
    var hint = $('svHint');
    if (hint) {
      hint.textContent = (noNotice ? noNotice + ' · ' : '') + (session
        ? '로그인 계정의 DB에 저장합니다.'
        : '게스트 모드 — 이 브라우저에만 저장됩니다. 로그인하면 서버에 저장됩니다.');
    }
    if (scroll && p.scrollIntoView) p.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function doSave() {
    if (riskDbGateBlocked()) return;
    if (!state.doc || state.saving) return;
    var btn = $('btnSaveGo'), hint = $('svHint');
    if (transitionGate.active) {
      if (hint) hint.textContent = '계정 전환 중에는 저장할 수 없습니다. 잠시 후 다시 시도해 주세요.';
      toast('계정 전환 중에는 저장할 수 없습니다.', 'warn');
      return;
    }
    var rec = null;
    state.saving = true;
    if ($('svThumbs')) $('svThumbs').disabled=true;
    if ($('svThumbApproved')) $('svThumbApproved').disabled=true;
    var saveEpoch = state.accountEpoch || 0;
    if (btn) btn.disabled = true;
    hideSaveConflict();
    try {
      if (hint) hint.textContent = '저장 중…';
      await refreshSession();
      if (saveEpoch !== (state.accountEpoch || 0) || !state.doc) throw accountChangedError();

      var status = reviewTicket() ? 'reviewed' : 'draft';
      rec = currentRecord({ status: status });
      rec.meta.docNo = trim($('svDocNo').value) || autoDocNo();
      rec.meta.rev = String(Number(rec.meta.rev) || 0);
      if (!trim(rec.meta.taskName)) { var ve = new Error('작업명을 입력해 주세요.'); ve.kind = 'validation'; throw ve; }
      if (!rec.items.length) { var ve2 = new Error('3단계 분석표에 최소 1행을 입력해 주세요.'); ve2.kind = 'validation'; throw ve2; }

      await ensureDocsLoaded();
      if (saveEpoch !== (state.accountEpoch || 0)) throw accountChangedError();
      var mode = state.saveMode || (state.current ? 'overwrite' : 'insert');

      /* Issue #34 FIX-01(UX34-02) — 같은 논리 저장의 키·문서번호·개정판 번호를 유지한다.
         copy(새 문서로)·revision(새 개정판)은 시도마다 nextDocNo/Rev+1 을 새로 계산하면
         저장이 이미 반영된 뒤 응답만 유실된 재시도에서 같은 행을 찾지 못해 중복 복사·개정 충돌이 난다.
         → 최초 시도에서 발급한 {key, docNo, rev} 를 saveAttempt 에 저장해 성공할 때까지 재사용하고,
           저장이 끝나거나 사용자가 저장 방식·대상 문서·문서번호를 바꿀 때만 새로 발급한다. */
      if ((mode === 'revision' || mode === 'copy') && state.current) {
        var curId = state.current.id || '';
        var enteredNo = trim(rec.meta.docNo);
        if (state.saveAttempt && (state.saveAttempt.mode !== mode || state.saveAttempt.baseId !== curId)) {
          state.saveAttempt = null;              /* 다른 문서·다른 저장 방식 → 새 논리 저장 */
        }
        if (state.saveAttempt && mode === 'revision' && enteredNo && enteredNo !== state.saveAttempt.docNo) {
          state.saveAttempt = null;              /* 개정할 문서번호를 직접 바꿨다 → 새 논리 저장 */
          state.saveKey = null;                  /* 새 논리 저장 — 이전 응답 유실의 키를 재사용하지 않는다 */
        }
        if (!state.saveAttempt) {
          var curRev = Number(state.current.meta.rev) || 0;
          state.saveKey = state.saveKey || newSaveKey();
          state.saveAttempt = {
            mode: mode,
            baseId: curId,
            key: state.saveKey,
            docNo: mode === 'revision' ? (enteredNo || autoDocNo()) : nextDocNo(state.docs || []),
            rev: mode === 'revision' ? String(Math.max(curRev + 1, Number(rec.meta.rev) || 0)) : '0',
            sourceDocId: curId
          };
        }
        state.saveKey = state.saveAttempt.key;
        rec.saveKey = state.saveKey;
        rec.meta.docNo = state.saveAttempt.docNo;
        rec.meta.rev = state.saveAttempt.rev;
        rec.sourceDocId = state.saveAttempt.sourceDocId;
        rec.id = null;
        /* 새 개정판·복사본은 새 문서이다 — 이전 승인·이력 workflow 를 복사하지 않는다(analysis·save 만 새로 기록) */
        rec.workflow = {};
      } else {
        if (!state.saveKey) state.saveKey = newSaveKey();
        rec.saveKey = state.saveKey;
      }

      /* 저장 직전 한 번 더 확인 — 같은 Doc No.·Rev 가 「다른」 문서에 있으면
         조용히 번호를 바꾸지 않고 문서 번호·개정 충돌 상자에서 선택하게 한다(첨부 오류와 구분). */
      /* 지금 열려 있는 문서 자신과의 비교는 충돌이 아니다(개정판·복사본 저장 포함).
         같은 저장 키를 가진 행은 내 이전 응답 유실 시도가 만든 행이므로 충돌이 아니라 재시도로 연결한다. */
      var selfId = state.current ? state.current.id : null;
      var myKey = saveKeyOfRec(state.current);
      var clash = (state.docs || []).some(function (d) {
        if (!d || d.id === selfId) return false;
        if (state.saveKey && saveKeyOfRec(d) === state.saveKey) return false;
        var m = (d && d.meta) || {};
        return trim(m.docNo) === trim(rec.meta.docNo) &&
          String(Number(m.rev) || 0) === String(Number(rec.meta.rev) || 0);
      });
      if (clash && !(myKey && myKey === state.saveKey)) {
        showSaveConflict({ docNo: rec.meta.docNo, rev: rec.meta.rev, message: '같은 Doc No.·Rev 문서가 이미 있어 저장하지 않았습니다.' });
        if (hint) hint.textContent = '문서 번호·개정 충돌 — 첨부 오류가 아닙니다. 위에서 저장 방법을 골라 주세요. 편집 내용은 그대로 있습니다.';
        toast('문서 번호·개정 충돌 — 새 번호 또는 새 개정판을 골라 주세요.', 'warn');
        return;
      }

      var newThumbs=await prepareThumbApproval(mode,rec);
      if (newThumbs===null) return; // explicit review required, no storage request
      if (saveEpoch !== (state.accountEpoch || 0)) throw accountChangedError();
      rec.mediaIntent=newThumbs.length?'approved':'preserve';
      rec.approvedMedia=newThumbs; rec.mediaDocEpoch=state.docEpoch;
      // New document defaults to no thumbnail; UPDATE without additions omits the DB column.
      rec.media=(mode==='overwrite'&&state.current)?(state.current.media||[]):[];

      var saved = await saveDoc(rec, (mode === 'overwrite' && state.current) ? 'update' : 'insert');
      if (saveEpoch !== (state.accountEpoch || 0)) throw accountChangedError();
      state.current = saved;
      resetThumbReview(true);
      state.edited = false;      /* 지금 화면 내용이 곧 저장본이다 — 승인 띠가 저장 상태로 돌아간다 */
      state.dirty = false;
      state.saveKey = null;
      state.saveAttempt = null;  /* 논리 저장 완료 — 다음 저장은 새 키·번호·개정으로 시작한다 */
      state.saveConflict = null;
      hideSaveConflict();
      $('fDocNo').value = saved.meta.docNo;
      $('fRev').value = String(saved.meta.rev);
      $('svDocNo').value = saved.meta.docNo;
      $('svRev').textContent = String(saved.meta.rev);
      if (saved.status === 'reviewed' && $('chkReviewed')) {
        $('chkReviewed').checked = true;
        syncOutputButtons();
      }
      state.saveMode = 'overwrite';
      renderSaveModes();
      paintSaveState();
      paintRefBanner();
      /* 저장하면 화면 내용 = 저장본 → 승인 띠·승인 바의 「수정됨」 표기를 즉시 지운다 */
      try { window.dispatchEvent(new CustomEvent('jsa:doc-changed')); } catch (e) { /* ignore */ }
      await loadDocs();
      if (saveEpoch !== (state.accountEpoch || 0)) throw accountChangedError();
      renderHistory();
      paintReco();
      renderSimilar();
      if (hint) hint.textContent = saved.cacheWriteFailed ? '서버 저장 완료 · 이 브라우저 캐시 저장 실패. 기존 캐시는 변경하지 않았습니다.' : '';
      batchAfterSave(saved);
      toast((saved.status === 'reviewed' ? '검토완료로 ' : '임시저장으로 ') +
        '저장했습니다 — ' + saved.meta.docNo + ' Rev ' + saved.meta.rev +
        (saved.origin === 'local' ? ' (이 브라우저)' : ' (서버)') + (saved.cacheWriteFailed ? ' — 로컬 캐시 저장 실패, 기존 캐시 보존' : ''), saved.cacheWriteFailed ? 'warn' : 'ok');
    } catch (e) {
      var msg = (e && e.message) ? e.message : String(e);
      var kind = (e && e.kind) || '';
      if (kind === 'account_changed') {
        /* 계정이 바뀌어 이전 계정 화면의 저장은 중단됐다 — 새 계정의 화면·목록은 그대로 둔다 */
        if (hint) hint.textContent = '계정이 변경되어 이전 계정의 저장을 중단했습니다.';
        toast('계정이 변경되어 저장을 중단했습니다.', 'warn');
      } else if (kind === 'recover_update_failed') {
        /* 기존 행 회복 뒤 편집 반영 UPDATE 실패 — 이전 저장본과 아직 저장되지 않은 편집을
           분리해 보여 준다. 편집 내용·dirty·saveKey·saveAttempt(키·문서번호·개정)는 그대로 두어
           「저장」을 다시 누르면 같은 논리 저장으로 재시도한다. */
        var sv = (e && e.saved) || {};
        var un = (e && e.unsaved) || {};
        if (hint) {
          hint.innerHTML =
            '저장 실패: ' + esc(msg) + '<br>' +
            '<b>이전 저장본</b>: ' + esc(sv.docNo || '') + ' Rev ' + esc(String(sv.rev == null ? 0 : sv.rev)) +
            (sv.taskName ? ' · 작업명 「' + esc(sv.taskName) + '」' : '') + '<br>' +
            '<b>아직 저장되지 않은 편집</b>: ' + (un.taskName ? '작업명 「' + esc(un.taskName) + '」 · ' : '') +
            '편집 내용은 보존했습니다. 「저장」을 다시 누르면 같은 저장(같은 키·문서번호·개정)으로 재시도합니다.';
        }
        toast('저장 실패 — 이전 저장본과 아직 저장되지 않은 편집을 구분해 표시했습니다. 편집 보존 · 다시 시도 가능', 'err');
      } else if (kind === 'docno_conflict' || /duplicate key|unique|이미 존재/i.test(msg)) {
        showSaveConflict({ docNo: rec ? rec.meta.docNo : '', rev: rec ? rec.meta.rev : '', message: '같은 Doc No.·Rev 문서가 이미 있습니다.' });
        if (hint) hint.textContent = '문서 번호·개정 충돌 — 첨부 오류와 별개입니다. 편집 내용은 보존했습니다. 위에서 저장 방법을 골라 주세요.';
        toast('문서 번호·개정 충돌 — 편집 내용은 보존했습니다.', 'warn');
      } else if (kind === 'validation') {
        if (hint) hint.textContent = '저장 전 확인: ' + msg + ' (편집 내용은 그대로 있습니다.)';
        toast(msg, 'err');
      } else {
        if (hint) hint.textContent = '저장 실패: ' + msg +
          ' — 편집 내용은 보존했습니다. 「저장」을 다시 누르면 같은 저장을 재시도합니다(중복 문서 방지 키 유지).';
        toast('저장 실패: ' + msg + ' (편집 내용 보존 · 다시 시도 가능)', 'err');
      }
    } finally {
      state.saving = false;
      if ($('svThumbs')) $('svThumbs').disabled=false;
      if ($('svThumbApproved')) $('svThumbApproved').disabled=false;
      if (btn) btn.disabled = false;
    }
  }

  /* 새 문서로 옮길 때 이전 첨부·분석·일괄 목록이 넘어오지 않게 비운다 */
  function clearDocScopedState() {
    resetThumbReview(true);
    state.photos = [];
    state.attachFailures = [];
    state.attachNotes = [];
    state.upFiles = [];
    state.upDocImages = [];
    state.upPhotos = [];
    state.upgrade = null;
    state.upDocScanned = false;
    /* R8 — 문서를 비우면 대기 중 분할·생성·출력 패널·인쇄를 모두 무효화한다 */
    try { disarmPrintRoot(); closeOutPanel(); } catch (e) { /* ignore */ }
    invalidateBatchPending();
    state.batch.items = [];
    state.batch.files = [];
    state.batch.active = -1;
    state.batch.origin = '';
    renderPhotos();
    renderAttachFailures();
    try { if ($('upgPaste')) $('upgPaste').value = ''; if ($('upgStatus')) { $('upgStatus').classList.add('hidden'); $('upgStatus').innerHTML = ''; } } catch (e) { /* ignore */ }
    try { renderBatchFiles(); renderBatchTasks(); renderBatchResults(); } catch (e) { /* ignore */ }
    try { paintUpgrade(); } catch (e) { /* ignore */ }
    try { setStatus(''); } catch (e) { /* ignore */ }
  }

  /* --------------------------------------------------------- 문서 열기·복제 */
  function openRecord(rec, opts) {
    opts = opts || {};
    if (transitionGate.active) { toast('계정 전환 중에는 문서를 열 수 없습니다. 잠시 후 다시 시도해 주세요.', 'warn'); return false; }
    if (!opts.skipDirtyGuard && !confirmDiscard('저장하지 않은 내용이 있습니다. 다른 JSA를 열면 지금 수정한 내용이 사라집니다.\n계속할까요?')) return false;
    invalidateAnalysis('');
    textOcrCancel('open_record');
    state.docEpoch++;
    if (window.JSAP45 && window.JSAP45.resetVideoPanel) window.JSAP45.resetVideoPanel();
    state.saveKey = null;
    state.saveAttempt = null;
    state.saveConflict = null;
    hideSaveConflict();
    clearDocScopedState();
    batchDetach();
    var doc = docFromRec(rec);
    fillForm(doc.meta);
    state.doc = doc;
    applyDocEvalMethod(doc);
    try { if (window.JSAEval && window.JSAEval.ensure) window.JSAEval.ensure(doc); } catch (e) { /* ignore */ }
    state.appliedLevel = rec.detailLevel || 'simple';
    state.detailLevel = rec.detailLevel === 'detailed' ? 'detailed' : 'simple';
    saveMode(rec.detailLevel === 'detailed' ? 'detailed' : 'simple');
    state.edited = false;
    state.dirty = false;
    state.current = rec;
    state.reference = null;
    state.riskDbRef = null;
    state.upgrade = null;
    state.ai = { model: '', ms: 0, observed: (doc.analysisMeta && doc.analysisMeta.observed) || [], observedStatus: (doc.analysisMeta && doc.analysisMeta.observedStatus) || [], observedLabels: (doc.analysisMeta && doc.analysisMeta.observedLabels) || [], needCheck: (doc.analysisMeta && doc.analysisMeta.needCheck) || [], limitations: (doc.analysisMeta && doc.analysisMeta.limitations) || [], evidenceSummary: (doc.analysisMeta && doc.analysisMeta.evidenceSummary) || null, coverage: (doc.analysisMeta && doc.analysisMeta.coverage) || null, basis: doc.basis || '', photosSent: (typeof doc.photosSent === 'number') ? doc.photosSent : null, textOnly: !!doc.textOnly };
    $('secResult').classList.remove('hidden');
    /* 승인완료 문서도 검토를 마친 문서다 — 다만 미해결 평가 상태(미확인 기본값·계산 보류·미검증 메모)가
       남아 있으면 이전 검토완료 표시를 복원하지 않고 초기화한다(저장 레코드 상태도 임시저장으로 내린다). */
    var openEvBlocked = evalOutputBlocked(doc).blocked;
    if (openEvBlocked && (rec.status === 'reviewed' || rec.status === 'approved')) rec.status = 'draft';
    $('chkReviewed').checked = (rec.status === 'reviewed' || rec.status === 'approved') && !openEvBlocked;

    renderPhotoRefs(rec.media || []);
    renderNotes(); renderFlow(); renderPhases(); renderPreview();
    paintMode(); paintSaveState(); paintRefBanner(); paintUpgradeBanner(); paintRiskDbBanner(); syncOutputButtons();
    var p = $('savePanel'); if (p) p.classList.add('hidden');
    setView('new');
    var sec = $('secResult');
    if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(rec.meta.docNo + ' Rev ' + rec.meta.rev + ' 문서를 열었습니다.', 'ok');
    return true;
  }

  function loadAsNew(rec, opts) {
    opts = opts || {};
    if (!opts.skipDirtyGuard && !confirmDiscard('저장하지 않은 내용이 있습니다. 참고본을 새 JSA로 불러오면 지금 수정한 내용이 사라집니다.\n계속할까요?')) return false;
    invalidateAnalysis('');
    textOcrCancel('load_as_new');
    state.docEpoch++;
    state.saveKey = null;
    state.saveAttempt = null;
    state.saveConflict = null;
    hideSaveConflict();
    clearDocScopedState();
    batchDetach();
    var doc = docFromRec(rec);
    doc.meta.docNo = nextDocNo(state.docs || []);
    doc.meta.rev = '0';
    fillForm(doc.meta);
    state.doc = doc;
    applyDocEvalMethod(doc);
    try { if (window.JSAEval && window.JSAEval.ensure) window.JSAEval.ensure(doc); } catch (e) { /* ignore */ }
    state.appliedLevel = rec.detailLevel || 'simple';
    state.current = null;
    state.edited = true;
    state.dirty = true;
    state.upgrade = null;
    state.reference = { sourceId: rec.id, docNo: rec.meta.docNo, rev: rec.meta.rev };
    state.riskDbRef = null;
    state.ai = { model: '', ms: 0, observed: (doc.analysisMeta && doc.analysisMeta.observed) || [], observedStatus: (doc.analysisMeta && doc.analysisMeta.observedStatus) || [], observedLabels: (doc.analysisMeta && doc.analysisMeta.observedLabels) || [], needCheck: (doc.analysisMeta && doc.analysisMeta.needCheck) || [], limitations: (doc.analysisMeta && doc.analysisMeta.limitations) || [], evidenceSummary: (doc.analysisMeta && doc.analysisMeta.evidenceSummary) || null, coverage: (doc.analysisMeta && doc.analysisMeta.coverage) || null, basis: doc.basis || '', photosSent: (typeof doc.photosSent === 'number') ? doc.photosSent : null, textOnly: !!doc.textOnly };
    $('secResult').classList.remove('hidden');
    $('chkReviewed').checked = false;

    renderPhotoRefs(rec.media || []);
    renderNotes(); renderFlow(); renderPhases(); renderPreview();
    paintMode(); paintSaveState(); paintRefBanner(); paintUpgradeBanner(); paintRiskDbBanner(); syncOutputButtons();
    var p = $('savePanel'); if (p) p.classList.add('hidden');
    setView('new');
    var sec = $('secResult');
    if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('참고본을 새 JSA로 불러왔습니다. 현장 조건에 맞게 고친 뒤 저장하세요.', 'ok');
    return true;
  }

  /* ============================================ 8-1) 사전 구축 참고 DB 불러오기 (Issue #34 · Batch 1·2 · 2026-12-24)
     · js/jsa-risk-db.js 가 고른 레코드(위험 8건 · 감소대책 24건 · 법령/출처)를 ③ 검토·편집의 3단계 표로 적재한다.
     · phaseScope(전/중/후) → PHASES(작업전/작업시/작업종료 후) 단계로 묶고, 단계마다 한 행(작업 내용 = workType)에
       그 단계의 위험요인·감소대책 쌍을 담는다. 공식 출처·법령 근거는 행 근거(evidence)·특이사항·분석 한계에 남긴다.
     · 사전 구축 참고 DB (현장 검토 전 · 초안) 표시를 화면 배지·미리보기·PDF·Excel 에 남긴다(자동 허용·확정 표현 없음).
     · 로컬 정적 데이터만 사용한다 — AI·네트워크 요청 없음. */
  function loadRiskDbRecord(rec, info) {
    if (!rec) return false;
    info = info || {};
    if (transitionGate.active) { toast('계정 전환 중에는 문서를 열 수 없습니다. 잠시 후 다시 시도해 주세요.', 'warn'); return false; }
    if (!confirmDiscard('저장하지 않은 내용이 있습니다. 참고자료 문서를 불러오면 지금 수정한 내용이 사라집니다.\n계속할까요?')) return false;
    invalidateAnalysis('');
    textOcrCancel('risk_db');
    state.docEpoch++;
    if (window.JSAP45 && window.JSAP45.resetVideoPanel) window.JSAP45.resetVideoPanel();
    state.saveKey = null;
    state.saveAttempt = null;
    state.saveConflict = null;
    hideSaveConflict();
    clearDocScopedState();
    batchDetach();

    /* P0 미승인 검토 전용 게이트(8035302729) — 승인·게시·다운로드 가능 플래그가 모두 true 일 때만 일반 JSA 로 연다. */
    var approvedOk = rec.approved === true && rec.published === true && rec.downloadable === true && !/UNAPPROVED/i.test(String(rec.status || ''));
    var unapproved = !approvedOk;
    var GATE_LABEL = '미승인 검토 전용 초안 — 다운로드·현장적용·AI 자동전송 차단';
    var STATUS_LINE = unapproved
      ? (GATE_LABEL + ' · 참고용 · 현장 확인·승인 필요(HOLD)')
      : '참고자료 — 참고용 · 현장 확인·승인 필요(HOLD)';
    var NOTICE = info.notice || '사전 구축 참고 DB (현장 검토 전 · 초안)';
    var SCOPE_IDX = { '전': 0, '중': 1, '후': 2 };
    var risksByPhase = [[], [], []];
    (rec.risks || []).forEach(function (rk) {
      if (!rk) return;
      var idx = SCOPE_IDX[trim(rk.phaseScope)];
      if (idx == null) idx = 1;
      risksByPhase[idx].push(rk);
    });
    function instShort(name) {
      var s = String(name || '');
      if (s.indexOf('산업안전보건기준에 관한 규칙') >= 0) return '안전보건기준규칙';
      if (s.indexOf('산업안전보건법 시행규칙') >= 0) return '산안법 시행규칙';
      if (s.indexOf('산업안전보건법') >= 0) return '산안법';
      return s.replace(/\s*\(.*$/, '');
    }
    function legalSummary(list) {
      var order = [], map = {};
      list.forEach(function (rk) {
        (rk.legalRefs || []).forEach(function (lr) {
          if (!lr) return;
          var inst = instShort(lr.instrument);
          var art = trim(lr.article || '');
          if (!map[inst]) { map[inst] = []; order.push(inst); }
          if (art && map[inst].indexOf(art) < 0) map[inst].push(art);
        });
      });
      return order.map(function (inst) { return inst + (map[inst].length ? ' ' + map[inst].join('·') : ''); }).join(' / ');
    }
    function uniqueLegalFull(list) {
      var seen = {}, out = [];
      list.forEach(function (rk) {
        (rk.legalRefs || []).forEach(function (lr) {
          if (!lr) return;
          var key = instShort(lr.instrument) + ' ' + trim(lr.article || '') + ' ' + trim(lr.title || '');
          if (seen[key]) return; seen[key] = 1;
          out.push(instShort(lr.instrument) + ' ' + trim(lr.article || '') + (lr.title ? '(' + trim(lr.title) + ')' : ''));
        });
      });
      return out;
    }
    var k = rec.ksic || {};
    var ksicLine = (k.code || '') + ' ' + (k.name || '');
    var holdLine = (rec.holdConditions || []).join(' / ');
    var sources = info.sources || [];
    var sourceTitles = sources.map(function (s) { return (s.publisher ? s.publisher + ' ' : '') + (s.title || s.sourceId || ''); }).filter(function (s) { return !!s; });

    /* JSA 본문(편집·미리보기·Excel·PDF)은 실제 작업단계/작업내용/위험요소/안전대책 중심으로 간결하게 유지한다.
       긴 DB 설명·배치명·레코드 ID·반복 출처·내부 개발 문구는 본문 evidence 에 넣지 않고 provenance 로만 보존한다. */
    var phaseRows = [0, 1, 2].map(function (idx) {
      var list = risksByPhase[idx];
      var hazards = list.map(function (rk) {
        var hz = trim(rk.hazard || '');
        if (trim(rk.consequence)) hz += (hz ? '\n' : '') + '예상 결과: ' + trim(rk.consequence);
        var lines = (rk.controls || []).map(function (c, ci) { return (ci + 1) + '. ' + trim(c); });
        if (trim(rk.holdCondition)) lines.push('※ HOLD: ' + trim(rk.holdCondition));
        return { hazard: hz, measure: lines.join('\n'), dbLikelihood: rk.likelihood, dbSeverity: rk.severity, dbScore: rk.riskScore, dbGrade: rk.riskGrade };
      });
      if (!hazards.length) hazards = [{ hazard: '', measure: '' }];
      return {
        phase: PHASES[idx],
        rows: [{
          task: rec.workType || rec.title || '',
          hazard: hazards[0].hazard,
          measure: hazards[0].measure,
          evidence: '',
          hazards: hazards
        }]
      };
    });

    /* 내부 데이터(provenance) — 상태·적용성·근거·한계를 생략 없이 보존한다. */
    var provenance = {
      record: {
        id: rec.id || '', batch: rec.batch || '', revision: rec.revision || '', date: rec.date || '',
        status: rec.status || '', published: rec.published === true, approved: rec.approved === true,
        downloadable: rec.downloadable === true, siteReviewStatus: rec.siteReviewStatus || '',
        scoreUse: rec.scoreUse || '', scope: rec.scope || '', scopeExclusions: (rec.scopeExclusions || []).slice(),
        holdConditions: (rec.holdConditions || []).slice(), industryGroup: rec.industryGroup || '', industry: rec.industry || '',
        workType: rec.workType || '', title: rec.title || '', ksic: ksicLine,
        lilyCrossVerification: rec.lilyCrossVerification || null
      },
      batch: { notice: NOTICE, noticeFull: info.noticeFull || '', dbRevision: info.dbRevision || '', date: info.date || rec.date || '', corpusId: info.corpusId || '', sourceNote: info.sourceNote || '' },
      sources: sources.map(function (s) { return { sourceId: s.sourceId || '', title: s.title || '', publisher: s.publisher || '', identifier: s.identifier || '', url: s.url || '' }; }),
      legalFramework: info.legalFramework || [],
      legalSummary: legalSummary(rec.risks || []),
      legalFull: uniqueLegalFull(rec.risks || []),
      risks: (rec.risks || []).map(function (rk) {
        return {
          riskId: rk.riskId || '', hazard: rk.hazard || '', consequence: rk.consequence || '',
          siteReviewStatus: rk.siteReviewStatus || '', gradeUse: rk.gradeUse || '', likelihoodStatus: rk.likelihoodStatus || '',
          severityPotential: rk.severityPotential || '', criticalControls: (rk.criticalControls || []).slice(),
          evidenceRefs: (rk.evidenceRefs || []).map(function (e) { return { sourceId: e.sourceId || '', locator: e.locator || '', page: e.page == null ? null : e.page, applicability: e.applicability || '', verificationStatus: e.verificationStatus || '' }; }),
          legalRefs: (rk.legalRefs || []).map(function (lr) { return { instrument: lr.instrument || '', article: lr.article || '', title: lr.title || '', applicability: lr.applicability || '', verificationStatus: lr.verificationStatus || '', page: lr.page == null ? null : lr.page }; })
        };
      })
    };
    var fullLimitations = [];
    fullLimitations.push(NOTICE + '에서 불러온 문서입니다 — 현장 승인·적법성·안전 인증이 아니며, 사업장의 실제 공정·설비·근로자 참여를 거친 위험성평가를 대체하지 않습니다. 현장 조건 확인 후 책임자 승인으로 확정하세요(HOLD).');
    fullLimitations.push('점수·등급(낮음·보통·높음)은 초안 우선순위용 참고값이며 자동 허용·수용 판정이 아닙니다.');
    if (rec.scope) fullLimitations.push('적용 범위: ' + rec.scope + (rec.scopeExclusions && rec.scopeExclusions.length ? ' · 제외: ' + rec.scopeExclusions.join(' / ') : ''));
    if (holdLine) fullLimitations.push('HOLD 조건: ' + holdLine);
    if (provenance.legalFull.length) fullLimitations.push('법령 근거(요약): ' + provenance.legalFull.slice(0, 12).join(' / ') + (provenance.legalFull.length > 12 ? ' 외 ' + (provenance.legalFull.length - 12) + '건' : ''));
    if (sourceTitles.length) fullLimitations.push('공식 출처: ' + sourceTitles.join(' / '));
    fullLimitations.push('상태: ' + (rec.status || '') + ' · published=' + String(rec.published === true) + ' · approved=' + String(rec.approved === true) + ' · downloadable=' + String(rec.downloadable === true) + ' · siteReviewStatus=' + (rec.siteReviewStatus || ''));
    fullLimitations.push('교차 검증: 릴리(ChatGPT) ' + ((rec.lilyCrossVerification && rec.lilyCrossVerification.status) || 'PENDING') + ((rec.lilyCrossVerification && rec.lilyCrossVerification.issueRef) ? ' · ' + rec.lilyCrossVerification.issueRef : '') + ' — 사전 구축 참고 DB (현장 검토 전 · 초안)이며 자동 적용·운영 배포되지 않습니다.');
    provenance.limitations = fullLimitations.slice();

    var meta = {
      date: todayISO(), docNo: '', rev: '0', site: '', process: '', taskName: rec.title || rec.workType || '',
      taskSummary: trim(rec.summary || ''),
      dept: '', owner: '', crew: '', permit: '', equipment: '', ppe: '', tools: '',
      notes: STATUS_LINE
    };
    var doc = { meta: meta, record: null, edited: false, flow: ['', '', ''], phases: phaseRows, basis: '' };
    fillForm(meta);
    doc.meta = readForm();
    state.doc = doc;
    try { if (window.JSAEval && window.JSAEval.ensure) window.JSAEval.ensure(doc); } catch (e) { /* ignore */ }
    state.appliedLevel = 'detailed';
    state.edited = false;
    state.dirty = true;
    state.current = null;
    state.reference = null;
    state.riskDbRef = {
      id: rec.id || '', title: rec.title || rec.workType || '', ksic: ksicLine, batch: rec.batch || '', revision: rec.revision || '',
      unapprovedDraft: unapproved, approved: approvedOk, published: rec.published === true, downloadable: rec.downloadable === true,
      status: rec.status || '', siteReviewStatus: rec.siteReviewStatus || '', gateLabel: unapproved ? GATE_LABEL : '',
      provenance: provenance
    };
    state.upgrade = null;
    state.saveMode = 'insert';
    state.saveKey = null; state.saveAttempt = null; state.saveConflict = null; hideSaveConflict();
    state.mediaRefs = [];
    state.ai = {
      model: '', ms: 0, observed: [], observedStatus: [], observedLabels: [], needCheck: [],
      limitations: [STATUS_LINE], evidenceSummary: null,
      coverage: { status: unapproved ? 'unapproved_draft' : 'reference_approved', label: unapproved ? GATE_LABEL : '참고자료 — 현장 확인·승인 필요(HOLD)', notice: '참고용 · 현장 확인·승인 필요' },
      textOnly: false, basis: '', photosSent: null,
      riskDb: true, riskDbGate: unapproved ? 'unapproved_review_only' : 'approved_reference'
    };
    doc.analysisMeta = {
      observed: [], observedStatus: [], observedLabels: [], needCheck: [], limitations: [STATUS_LINE],
      evidenceSummary: null, coverage: state.ai.coverage,
      riskDbSource: {
        id: rec.id || '', batch: rec.batch || '', revision: rec.revision || '', date: rec.date || '', status: rec.status || '',
        published: rec.published === true, approved: rec.approved === true, downloadable: rec.downloadable === true,
        siteReviewStatus: rec.siteReviewStatus || '', unapprovedDraft: unapproved
      },
      riskDbProvenance: provenance
    };
    $('secResult').classList.remove('hidden');
    $('chkReviewed').checked = false;
    $('chkReviewed').disabled = unapproved;
    renderPhotoRefs([]);
    renderNotes(); renderFlow(); renderPhases(); renderPreview();
    paintMode(); paintSaveState(); paintRefBanner(); paintUpgradeBanner(); paintRiskDbBanner(); syncOutputButtons();
    var p = $('savePanel'); if (p) p.classList.add('hidden');
    setView('new');
    try { window.dispatchEvent(new CustomEvent('jsa:doc-changed')); } catch (e) { /* ignore */ }
    var sec = $('secResult');
    if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(unapproved ? (GATE_LABEL + ' — ' + (rec.id || '') + '을(를) 검토 전용으로 불러왔습니다. 검토·열람만 가능합니다.') : (NOTICE + ' ' + (rec.id || '') + '을 불러왔습니다 — 현장에 맞게 검토·수정 후 저장하세요.'), 'ok');
    return true;
  }
  JSA.loadRiskDbRecord = function (rec, info) { return loadRiskDbRecord(rec, info); };
  /* ============================================ 8-1) 다건 일괄 생성 (2026-12-15)
     사용자 요구
       · "한번에 여러개 jsa를 생성가능한가? 사진 여러개, 혹은 파일에 여러가지 작업이나 jsa가 있는경우"
       · "선택하는 버튼이나 다른 방법을 만들면 될것같은데 파일은 자동으로 공정별로 나누고"

     이 블록이 하는 일
       ① 사진이 2장 이상이면 「한 작업으로 통합(1건)」/「작업별 분리(사진마다 1건)」을 고르게 한다
          (1장이면 묻지 않고 기존처럼 1건 — 번거롭게 하지 않는다)
       ② 작업 목록 파일(Excel·CSV·TXT·PDF·Word·HWPX)은 원문을 읽어 mode:'split' 으로 보내고,
          AI가 공정·작업별로 나눈 카드(작업명·공정·개요·체크박스)를 먼저 보여 준다.
          사용자가 고른 항목만 1건씩 순차로 생성한다 → 무료 AI 한도·타임아웃을 피하고 1/N 진행률을 보여 준다.
       ③ 만들어진 여러 건은 목록에서 오가며 편집·저장하고, 개별 PDF/Excel 과 일괄 인쇄(한 파일 PDF)를 쓴다.

     지키는 것
       · 생성 요청은 기존 /api/jsa-analyze 를 그대로 쓴다 → 무료 3단 백업·BYOK·월별/분당 한도 구조가 그대로다.
         (새 엔드포인트를 만들지 않고 같은 엔드포인트에 mode:'split' 만 더했다)
       · 문서는 applyResult 와 같은 docFromResult() 로 만든다 → 편집·미리보기·PDF·Excel·PR #29(복수
         위험요소·구분 병합·4번 칸 정렬·다중 페이지) 경로가 단건과 100% 같다.
       · 429(분당 한도)를 만나면 Retry-After 만큼 기다렸다가 다시 시도하고, 그래도 막히면
         남은 항목을 「대기」로 남겨 「이어서 생성」으로 이어 갈 수 있게 한다.
  ========================================================================= */
  var BATCH_MAX_ITEMS = 12;
  var BATCH_MAX_FILES = 3;

  function batchSleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function batchDeep(o) { return o ? JSON.parse(JSON.stringify(o)) : o; }
  function batchUid() { return 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function batchStripExt(name) {
    return String(name || '').replace(/\.[a-z0-9]{1,5}$/i, '').slice(0, 60);
  }
  function batchItems() { return state.batch.items; }
  function batchActiveItem() { return state.batch.items[state.batch.active] || null; }
  function batchMade() { return state.batch.items.filter(function (it) { return it && it.doc; }); }

  /* R7 P1 — 일괄 목록·분할·생성·출력 세대 토큰. 계정·문서·목록·검토가 바뀌면 즉시 올려
     늦은 응답·늦은 출력이 새 화면·새 계정에 붙지 않게 한다. */
  var batchGenSeq = 0, batchRunSeq = 0;
  function newBatchGen() { batchGenSeq++; if (state.batch) state.batch.gen = batchGenSeq; return batchGenSeq; }
  function currentBatchGen() { return (state.batch && state.batch.gen) || 0; }
  function batchItemEpoch(it) { return (it && it.guardEpoch) || 0; }
  function bumpBatchItem(it) { if (it) it.guardEpoch = ((it.guardEpoch || 0) + 1); }
  /* 대기 중 분할·생성을 무효화한다 — 계정 초기화·새 문서·문서 열기·목록 clear 시 호출 */
  function invalidateBatchPending() {
    if (!state.batch) return;
    try { if (state.batch.splitAbort && state.batch.splitAbort.abort) state.batch.splitAbort.abort(); } catch (e) { /* ignore */ }
    state.batch.splitAbort = null;
    state.batch.splitting = false;
    state.batch.splitSeq = (state.batch.splitSeq || 0) + 1;
    state.batch.running = false;
    state.batch.stop = true;
    state.batch.runId = 0;
    newBatchGen();
    try { invalidateStaleOutput(); } catch (e) { /* ignore */ }
  }

  function batchSetStatus(html, kind) {
    var el = $('batchStatus');
    if (!el) return;
    if (!html) { el.className = 'hidden mt-2.5 rounded-xl border p-3 text-[12px]'; el.innerHTML = ''; return; }
    var tone = kind === 'err' ? 'bg-rose-50 border-rose-200 text-rose-800'
      : kind === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900'
        : kind === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
          : 'bg-slate-50 border-slate-200 text-slate-700';
    el.className = 'mt-2.5 rounded-xl border p-3 text-[12px] leading-relaxed ' + tone;
    el.innerHTML = html;
  }

  /* ---------------------------------------------------- ① 사진 여러 장 모드 선택 */
  function setBatchPhotoMode(mode) {
    state.batch.mode = mode === 'perPhoto' ? 'perPhoto' : 'single';
    paintBatchPhotoMode();
    paintBatchAnalyzeLabel();
  }

  /* ---------------------------------------- 기법에 맞는 명칭 (JSA / 위험성평가)
     JSA(기본)가 아닌 기법(빈도×강도·체크리스트·3단계·4M·회사 기준)을 고르면
     생성 방식 선택·내 양식으로 출력 문구의 「JSA」를 「위험성평가」로 바꾼다. */
  function evalChosenKind() {
    try { return (window.JSAEval && window.JSAEval.kind) ? window.JSAEval.kind() : 'jsa'; } catch (e) { return 'jsa'; }
  }
  function evalNoun() { return evalChosenKind() === 'jsa' ? 'JSA' : '위험성평가'; }
  JSA.evalNoun = evalNoun;
  function paintEvalWording() {
    var n = esc(evalNoun());
    var set = function (id, html) { var el = $(id); if (el) el.innerHTML = html; };
    set('batchModeSingleName', '① 한 작업으로 통합 (' + n + ' 1건)');
    set('batchModeSingleDesc', '여러 각도·장면을 한 작업으로 보고 ' + n + ' 1건을 만듭니다(기존 방식)');
    set('batchModePerName', '② 작업별 분리 (사진마다 ' + n + ' 여러 건)');
    set('batchModePerDesc', '사진 한 장 = 작업 하나로 보고 ' + n + '를 여러 건 만듭니다(순차 생성·진행률)');
    set('formFitTitle', '내 ' + n + ' 양식으로 출력');
    set('batchResultsTitle', '📚 생성된 ' + n + ' 목록');
    set('formFitDesc', '회사에서 쓰는 ' + n + ' 양식(Excel·Word·한글·PDF·사진)을 올리면 <b>그 양식의 항목·표에 맞춰</b> 결과를 채웁니다. Excel은 원본 서식을 그대로 두고 값만 채웁니다.');
    /* 안내 문구·분석 버튼 글자도 같은 명칭으로 다시 그린다 */
    paintBatchPhotoMode();
    paintBatchAnalyzeLabel();
  }
  JSA.paintEvalWording = paintEvalWording;

  function renderBatchPhotoMode() {
    var box = $('batchPhotoMode');
    if (!box) return;
    var n = state.photos.length;
    if (n < 2) {
      box.classList.add('hidden');
      if (state.batch.mode !== 'single') state.batch.mode = 'single';
      /* 사진을 1장 이하로 줄이면 버튼 글자도 기존 「AI 분석 실행」으로 돌아간다 */
      paintBatchPhotoMode();
      paintBatchAnalyzeLabel();
      return;
    }
    box.classList.remove('hidden');
    paintBatchPhotoMode();
  }

  function paintBatchPhotoMode() {
    var n = state.photos.length;
    var on = state.batch.mode === 'perPhoto' ? 'perPhoto' : 'single';
    document.querySelectorAll('#batchPhotoModes [data-batch-mode]').forEach(function (b) {
      var sel = b.getAttribute('data-batch-mode') === on;
      b.classList.toggle('mode-on', sel);
      b.setAttribute('aria-checked', sel ? 'true' : 'false');
    });
    var cnt = $('batchPhotoCount');
    if (cnt) cnt.textContent = n ? n + '장' : '';
    var hint = $('batchPhotoHint');
    if (hint) {
      var noun = esc(evalNoun());
      hint.innerHTML = on === 'perPhoto'
        ? '올린 사진 <b>' + n + '장</b>을 각각 다른 작업으로 보고 <b>' + noun + ' ' + n + '건</b>을 만듭니다. 한 건씩 순차로 만들고(진행률 표시), 다 만들면 아래 「생성된 ' + noun + ' 목록」에서 골라 편집·출력합니다.'
        : '사진 <b>' + n + '장</b>을 <b>한 작업</b>의 여러 장면으로 보고 <b>' + noun + ' 1건</b>으로 만듭니다(기존 방식). 서로 다른 작업이 섞여 있으면 오른쪽을 고르세요.';
    }
  }

  /* 분석 버튼 글자 — 사진별 분리를 골랐으면 몇 건이 만들어질지 그대로 보여 준다 */
  function paintBatchAnalyzeLabel() {
    var label = $('btnAnalyzeText');
    if (!label || state.busy) return;
    var lv = MODES[state.detailLevel] || MODES.simple;
    var n = state.photos.length;
    if (state.batch.mode === 'perPhoto' && n >= 2) {
      label.textContent = '작업별 ' + evalNoun() + ' ' + n + '건 만들기';
      return;
    }
    label.textContent = 'AI 초안 만들기 (' + lv.icon + ' ' + lv.name + ')';
  }

  /* ------------------------------------------------- ② 작업 목록 파일 올리기 */
  function renderBatchFiles() {
    var box = $('batchFileList');
    if (!box) return;
    var files = state.batch.files || [];
    if (!files.length) { box.innerHTML = ''; return; }
    box.innerHTML = files.map(function (f, i) {
      return '<div class="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 py-2">' +
        '<span class="text-[13px]" aria-hidden="true">📄</span>' +
        '<span class="min-w-0 flex-1">' +
          '<span class="block text-[11.5px] font-bold text-slate-700 truncate" title="' + esc(f.name) + '">' + esc(f.name) + '</span>' +
          '<span class="block text-[10.5px] text-slate-400 mono">' + Number(f.chars || 0).toLocaleString() + '자 읽음</span>' +
        '</span>' +
        '<button type="button" data-batch-filedel="' + i + '" class="w-7 h-7 rounded-lg border border-slate-200 text-rose-500 hover:bg-rose-50 text-[13px] shrink-0" aria-label="' + esc(f.name) + ' 삭제">×</button>' +
      '</div>';
    }).join('');
    box.querySelectorAll('[data-batch-filedel]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.batch.files.splice(Number(b.getAttribute('data-batch-filedel')), 1);
        renderBatchFiles();
      });
    });
  }

  async function addBatchFiles(fileList, opts) {
    opts = opts || {};
    var job = opts.job || makeAttachJob('batch-file');
    var stale = function () { return attachJobStale(job); };
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    if (!window.HSEDocExtract) {
      toast('문서 읽기 모듈을 불러오지 못했습니다. 페이지를 새로고침해 주세요.', 'err');
      return;
    }
    for (var i = 0; i < files.length; i++) {
      if (stale()) { attachLog(job, 'abort-stale-batch-loop'); return; }
      if (state.batch.files.length >= BATCH_MAX_FILES) {
        toast('목록 파일은 최대 ' + BATCH_MAX_FILES + '개까지 올릴 수 있습니다.', 'err');
        break;
      }
      var f = files[i];
      if (isDocImage(f)) { toast('사진은 위 「현장 사진 업로드」에 올려 주세요: ' + f.name, 'warn'); continue; }
      if (!window.HSEDocExtract.supports(f.name)) {
        var hwpB = fileExt(f.name) === 'hwp';
        toast(f.name + (hwpB ? ' — 구형 .hwp는 브라우저에서 읽지 않습니다. 한글에서 HWPX나 PDF로 저장해 올려 주세요.' : ' — PDF·Excel·Word·HWPX·TXT·CSV 파일을 올려 주세요.'), 'err');
        continue;
      }
      if (f.size > CFG.maxDocMB * 1024 * 1024) { toast(f.name + ' — ' + CFG.maxDocMB + 'MB 이하 파일만 올릴 수 있습니다.', 'err'); continue; }
      batchSetStatus('<b>' + esc(f.name) + '</b> 에서 작업 목록 글자를 읽는 중입니다…');
      try {
        var r = await window.HSEDocExtract.extract(f);
        if (stale()) { attachLog(job, 'abort-stale-batch-extract', f.name || ''); return; }
        /* F34-03 — 이름·글자 수가 아니라 실제 파일 내용 해시로 중복을 판단한다 */
        var ckey = await fileContentKey(f);
        if (stale()) return;
        r.contentKey = ckey;
        var dup = state.batch.files.some(function (x) { return (x.contentKey && x.contentKey === ckey) || (!x.contentKey && x.name === r.name && x.chars === r.chars && x.text === r.text); });
        if (dup) { toast('이미 올린 문서와 같은 내용입니다: ' + r.name, 'warn'); continue; }
        if (!r.chars || r.chars < 20) {
          batchSetStatus('<b>' + esc(r.name) + '</b> 에서 글자를 거의 찾지 못했습니다(스캔 이미지일 수 있습니다). ' +
            '아래 「원문 붙여넣기」에 작업 목록을 붙여 넣어 주세요.', 'warn');
          toast(r.name + ' — 글자를 찾지 못했습니다. 원문을 붙여 넣어 주세요.', 'warn');
          continue;
        }
        state.batch.files.push({ name: r.name || f.name, chars: r.chars, text: r.text || '', contentKey: ckey });
        batchSetStatus('');
        var bExtra = [];
        if (r.pages) bExtra.push('PDF ' + r.pages + '쪽' + (r.truncated ? ' 중 앞 40쪽만 읽음 — 나머지 ' + ((r.pages || 40) - 40) + '쪽은 분석에서 제외' : ''));
        if (r.sheets) bExtra.push('시트 ' + r.sheets + '개');
        toast(r.name + ' — ' + r.chars.toLocaleString() + '자를 읽었습니다.' + (bExtra.length ? ' (' + bExtra.join(' · ') + ')' : ''), r.truncated ? 'warn' : 'ok');
        if ((r.imageCandidatePages || []).length) {
          addAttachNote(f, 'partial_read', (r.name || f.name) + ' — 글자가 적은 PDF ' + r.imageCandidatePages.join(', ') + '쪽은 일괄 작업목록에서 이미지 내용을 읽지 않습니다. 해당 작업을 아래 원문에 직접 넣어 주세요.', 'upDoc', job.epoch);
        }
        if (r.truncated) {
          addAttachNote(f, 'partial_read', (r.name || f.name) + ' — PDF ' + r.pages + '쪽 중 앞 40쪽만 읽어 나머지 ' + ((r.pages || 40) - 40) + '쪽은 작업 목록 분석에서 제외되었습니다. 나머지 쪽은 나눠서 올려 주세요.', 'upDoc', job.epoch);
        }
      } catch (e) {
        if (stale()) return;
        var msg = (e && e.message) ? e.message : String(e);
        var hwpE = !!(e && e.code === 'hwp') || fileExt(f.name) === 'hwp';
        batchSetStatus('<b>' + esc(f.name) + ' — ' + (hwpE ? '구형 한글(.hwp) 파일 안내' : '문서를 읽지 못했습니다.') + '</b> ' + esc(msg) +
          '<div class="mt-1.5 text-[11px]">' + (hwpE ? '한글에서 HWPX·PDF로 저장해 올리거나, ' : '') + '아래 「원문 붙여넣기」를 써 주세요.</div>', 'err');
        toast((hwpE ? '구형 .hwp — HWPX·PDF로 저장해 올려 주세요: ' : '문서를 읽지 못했습니다: ') + msg, 'err');
      }
    }
    if (stale()) return;
    renderBatchFiles();
    paintBatchSplitReady();
  }

  function batchSourceText() {
    var parts = (state.batch.files || []).map(function (f) {
      return (state.batch.files.length > 1 ? '### 파일: ' + f.name + '\n' : '') + f.text;
    });
    var paste = $('batchPaste') ? trim($('batchPaste').value) : '';
    if (paste) parts.push(paste);
    return parts.join('\n\n').trim();
  }

  function paintBatchSplitReady() {
    var btn = $('btnBatchSplit');
    var txt = $('batchSplitHint');
    var text = batchSourceText();
    var splitting = !!state.batch.splitting;
    if (btn) btn.disabled = state.batch.running || splitting || text.length < 4;
    if (txt) {
      txt.textContent = splitting ? '작업 목록을 나누는 중…'
        : text.length >= 4
        ? '문서 ' + text.length.toLocaleString() + '자를 AI가 공정·작업별로 나눕니다(사진은 보내지 않습니다).'
        : '작업 목록이 담긴 파일을 올리거나 원문을 붙여 넣으면 AI가 공정·작업별로 나눠 줍니다.';
    }
  }

  /* ------------------------------------ 작업 목록 → 카드(작업명·공정·개요·체크박스) */
  /* R7 P1 — 계정·문서 세대·목록 세대·분할 실행 토큰·원문 스냅샷을 await 전에 캡처하고 매 단계 검증한다.
     늦은 응답은 mutate·render·자동 생성 어디에도 닿지 않으며, 새 busy 표시·메시지를 지우지 않는다. */
  async function splitBatchTasks() {
    if (byokBlockInfo()) {
      batchSetStatus('<b>작업 목록 나누기를 잠시 막았습니다.</b> ' + esc(byokBlockNotice()), 'warn');
      toast('로그인 정보를 확인하는 중입니다 — 계정 확인 후 다시 시도해 주세요.', 'warn');
      return;
    }
    var text = batchSourceText();
    if (text.length < 4) {
      toast('작업 목록이 담긴 파일을 올리거나 원문을 붙여 넣어 주세요.', 'err');
      return;
    }
    /* 새 분할 요청은 이전 분할을 대체한다 — 이전 요청은 abort + splitSeq 불일치로 늦은 응답이 버려진다 */
    try { if (state.batch.splitAbort && state.batch.splitAbort.abort) state.batch.splitAbort.abort(); } catch (e) { /* ignore */ }
    var btn = $('btnBatchSplit'), label = $('btnBatchSplitText');
    var acct = accountToken();
    var docEpoch = state.docEpoch;
    var batchRef = state.batch;
    var gen = currentBatchGen();
    var prevSeq = state.batch.splitSeq || 0;
    var splitId = prevSeq + 1;
    state.batch.splitSeq = splitId;
    var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    state.batch.splitAbort = ctl;
    state.batch.splitting = true;
    var filesSnap = (state.batch.files || []).map(function (f) { return String(f.name || '') + ':' + String(f.text || '').length; }).join('|');
    if (btn) btn.disabled = true;
    if (label) label.textContent = '목록 나누는 중…';
    paintBatchSplitReady();
    /* 이 분할 실행이 아직 현재인지 — 계정·문서 세대·같은 목록 객체·같은 목록 세대·같은 split 실행·같은 원문 스냅샷 */
    var valid = function () {
      return accountStillValid(acct) && state.docEpoch === docEpoch && state.batch === batchRef && currentBatchGen() === gen &&
        state.batch.splitSeq === splitId && state.batch.splitting === true &&
        batchSourceText() === text &&
        (state.batch.files || []).map(function (f) { return String(f.name || '') + ':' + String(f.text || '').length; }).join('|') === filesSnap;
    };
    batchSetStatus('<b>작업 목록을 나누고 있습니다.</b> 문서 ' + text.length.toLocaleString() + '자를 읽어 공정·작업별로 정리합니다. 보통 3~10초 걸립니다.');
    var splitText = maskTextForSend(text);
    var splitMeta = maskMetaForSend(readForm());
    batchSetStatus('<b>작업 목록을 나누고 있습니다.</b> 문서 ' + text.length.toLocaleString() + '자를 읽어 공정·작업별로 정리합니다. 보통 3~10초 걸립니다.' +
      (splitText.total ? '<div class="mt-1 text-[11px] text-emerald-800">🔒 전송 전 ' + splitText.total + '건을 가렸습니다(연락처·이름·회사명 등).</div>' : ''));
    try {
      /* 분할 요청 시작 시점의 불변 경로 스냅샷(응답 표시는 이 스냅샷만 사용) */
      var splitKp = keyPayload();
      var splitRoute = routeSnapshot(splitKp);
      var res = await fetch(CFG.api, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        signal: ctl ? ctl.signal : undefined,
        body: JSON.stringify(Object.assign({
          mode: 'split',
          sourceText: splitText.text,
          meta: splitMeta.meta,
          redaction: redactionNote([splitText, splitMeta], 0)
        }, splitKp))
      });
      if (!valid()) return;   /* 늦은 응답 — 새 계정·새 문서·새 목록에 반영하지 않는다 */
      var data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      if (!valid()) return;
      if (!data) throw new Error('서버 응답을 해석하지 못했습니다. (HTTP ' + res.status + ')');
      if (!data.ok) {
        var perr = (data.error === 'privacy_blocked' || data.error === 'privacy_image_blocked') ? privacyCodeLabels(data) : '';
        throw new Error((data.message || ('HTTP ' + res.status)) + (perr ? ' (감지 유형: ' + perr + ')' : ''));
      }
      var tasks = restoreResult(data.tasks || [], splitMeta.map).slice(0, BATCH_MAX_ITEMS);
      if (!tasks.length) throw new Error(data.message || '문서에서 작업 목록을 찾지 못했습니다.');
      if (!valid()) return;   /* mutate 직전 마지막 확인 */

      state.batch.origin = 'file';
      state.batch.items = tasks.map(function (t) {
        return {
          id: batchUid(), kind: 'file',
          taskName: t.taskName || '', process: t.process || '', summary: t.summary || '',
          permit: t.permit || '', keyPoints: t.keyPoints || [],
          status: 'ready', checked: true, level: state.detailLevel,
          doc: null, meta: null, current: null, reviewed: false, error: '', ai: null, guardEpoch: 0
        };
      });
      gen = newBatchGen();   /* 새 목록 — 이전 목록 기준의 출력·생성 티켓 무효화(이 분할 토큰도 새 세대로 갱신) */
      state.batch.active = -1;
      renderBatchTasks();
      renderBatchResults();
      paintBatchSelection();
      var how = data.splitBy === 'rule' ? 'AI 없이 문서의 번호·표 줄을 기준으로' : 'AI가';
      var splitRouteHtml = data.splitBy === 'ai'
        ? routeStatusHtml(data, { withSource: true, routeInfo: splitRoute })
        : ((data.failureCategory || data.userKeyWarning) ? failureDetailHtml(data, { routeInfo: splitRoute }) : '');
      batchSetStatus('<b>' + how + ' 작업 ' + state.batch.items.length + '개로 나눴습니다.</b> ' +
        '작업명·공정·개요를 확인하고 만들 항목을 고른 뒤 「생성」을 누르세요.' +
        (data.note ? '<div class="mt-1.5 text-[11px] opacity-80">' + esc(data.note) + '</div>' : '') +
        splitRouteHtml, (data.failureCategory || data.userKeyWarning) ? 'warn' : 'ok');
      toast('작업 ' + state.batch.items.length + '개로 나눴습니다 — 확인 후 생성하세요.', 'ok');

      /* 작업이 1개뿐이면 묻지 않고 바로 1건으로 만든다(기존 방식과 같게) */
      if (state.batch.items.length === 1) {
        if (!valid()) return;   /* 자동 생성 직전에도 세대 확인 */
        batchSetStatus('<b>작업 1개로 인식했습니다.</b> 바로 JSA 초안을 만듭니다…', '');
        await batchGenerateAll([0]);
      } else {
        var wrap = $('batchTaskWrap');
        if (wrap && wrap.scrollIntoView) {
          try { wrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
        }
      }
    } catch (e) {
      if (!valid()) return;   /* 늦은 실패 — 새 상태의 메시지·토스트를 건드리지 않는다 */
      var msg = (e && e.message) ? e.message : String(e);
      batchSetStatus('<b>작업 목록을 나누지 못했습니다.</b> ' + esc(msg) +
        '<div class="mt-1.5 text-[11px]">잠시 뒤 다시 시도하거나, 아래에서 작업명을 직접 적어 한 건씩 만들 수 있습니다.</div>', 'err');
      toast('목록 나누기 실패: ' + msg, 'err');
    } finally {
      /* 이 분할 실행이 아직 현재일 때만 busy 표시를 내린다(늦은 종료가 새 실행·새 상태를 지우지 않게) */
      if (state.batch === batchRef && state.batch.splitSeq === splitId && state.batch.splitAbort === ctl) {
        state.batch.splitAbort = null;
        state.batch.splitting = false;
        if (btn) btn.disabled = state.batch.running || batchSourceText().length < 4;
        if (label) label.textContent = 'AI로 작업 목록 나누기';
        paintBatchSplitReady();
      }
    }
  }

  function batchStatusChip(it) {
    var map = {
      ready: ['대기', 'bg-slate-100 text-slate-600'],
      running: ['만드는 중…', 'bg-amber-100 text-amber-800'],
      done: ['완료', 'bg-emerald-100 text-emerald-700'],
      error: ['실패', 'bg-rose-100 text-rose-700']
    };
    var m = map[it.status] || map.ready;
    return '<span class="chip ' + m[1] + ' shrink-0">' + m[0] + '</span>';
  }

  function renderBatchTasks() {
    var wrap = $('batchTaskWrap'), list = $('batchTaskList');
    if (!wrap || !list) return;
    var items = batchItems();
    if (!items.length) { wrap.classList.add('hidden'); list.innerHTML = ''; return; }
    wrap.classList.remove('hidden');
    list.innerHTML = items.map(function (it, i) {
      var on = it.status === 'running';
      return '<div class="rounded-xl border ' + (it.checked ? 'border-amber-300 bg-amber-50/50' : 'border-slate-200 bg-white') + ' p-2" data-batch-card="' + i + '">' +
        '<div class="flex items-start gap-2">' +
          '<input type="checkbox" data-batch-check="' + i + '" ' + (it.checked ? 'checked' : '') + (on ? ' disabled' : '') +
            ' class="mt-1 w-4 h-4 shrink-0 accent-amber-600" aria-label="' + esc(it.taskName || ('작업 ' + (i + 1))) + ' 선택">' +
          '<div class="min-w-0 flex-1 grid grid-cols-1 sm:grid-cols-[1fr_7.5rem] gap-1.5">' +
            '<input type="text" data-batch-name="' + i + '" value="' + esc(it.taskName || '') + '" ' + (on ? 'disabled' : '') +
              ' class="fld text-[12px] font-bold" placeholder="작업명" aria-label="작업 ' + (i + 1) + ' 작업명">' +
            '<input type="text" data-batch-proc="' + i + '" value="' + esc(it.process || '') + '" ' + (on ? 'disabled' : '') +
              ' class="fld text-[11.5px]" placeholder="공정" aria-label="작업 ' + (i + 1) + ' 공정">' +
            '<input type="text" data-batch-sum="' + i + '" value="' + esc(it.summary || '') + '" ' + (on ? 'disabled' : '') +
              ' class="fld text-[11px] sm:col-span-2" placeholder="개요(선택) — 비워 두면 AI가 문서 내용으로 채웁니다" aria-label="작업 ' + (i + 1) + ' 개요">' +
          '</div>' +
          '<div class="flex flex-col items-end gap-1 shrink-0">' +
            batchStatusChip(it) +
            (it.doc ? '<button type="button" data-batch-reset="' + i + '" class="text-[10.5px] font-bold text-slate-500 hover:text-rose-600">↻ 다시</button>' : '') +
          '</div>' +
        '</div>' +
        (it.error ? '<p class="mt-1 text-[10.5px] text-rose-700 leading-snug">' + esc(it.error) + '</p>' : '') +
        (it.status === 'error' && (it.failureCategory || it.userKeyWarning || it.fallbackOccurred === true || it.fallbackOccurred === false)
          ? '<div class="mt-1 text-[10.5px] text-rose-700 leading-snug" data-batch-failure-info="1" data-batch-failure-cat="' + esc(it.failureCategory || '') + '" data-batch-fallback="' + (it.fallbackOccurred ? 'true' : 'false') + '">' +
            (it.userKeyWarning ? '⚠️ ' + esc(it.userKeyWarning) + ' ' : '') +
            (it.failureCategory ? '실패 범주: ' + esc(sanitizedFailureCategory(it.failureCategory)) : '') +
            (it.serverFailureCategory ? ' → ' + esc(sanitizedFailureCategory(it.serverFailureCategory)) : '') +
            (it.failureCategory || it.serverFailureCategory ? ' · ' : '') + '자동 전환(폴백): ' + (it.fallbackOccurred ? '발생함' : '발생 안 함') + '</div>'
          : '') +
        (it.status === 'error' && (it.routeSelectedLabel || it.routeSelected)
          ? '<p class="mt-1 text-[10.5px] text-rose-700 leading-snug" data-batch-request-route="1" data-batch-route-snapshot="1" data-batch-selected="' + esc(it.routeSelected || '') + '" data-batch-route-provider="' + esc(it.routeProvider || '') + '" data-batch-route-fallback-optin="' + (it.routeFallbackOptIn === true ? 'true' : 'false') + '">선택 경로(요청 시점): ' + esc(it.routeSelectedLabel || '') + '</p>'
          : '') +
        (it.ai && it.ai.actualProvider
          ? '<p class="mt-1 text-[10.5px] text-slate-600 leading-snug" data-batch-route-info="1" data-batch-route-snapshot="1" data-batch-selected="' + esc(it.ai.routeSelected || '') + '" data-batch-route-provider="' + esc(it.ai.routeProvider || '') + '" data-batch-route-fallback-optin="' + (it.ai.routeFallbackOptIn === true ? 'true' : 'false') + '" data-batch-actual="' + esc(it.ai.actualProvider || '') + '" data-batch-source="' + esc(it.ai.resultSource || '') + '">선택 경로: ' + esc(it.ai.routeSelectedLabel || '') + ' · 실제 사용: ' + esc(it.ai.actualProvider || '') + (it.ai.resultSource === 'mock' ? ' · 모의(합성) 결과 · 실제 AI 아님' : ' · 실제 AI 결과') + (it.ai.fallbackOccurred ? ' · 자동 전환(폴백): 발생함' : '') + '</p>'
          : '') +
        (function () {
          var bb = normBasis(it.doc && it.doc.basis) || normBasis(it.ai && it.ai.basis) || (it.ai && it.ai.textOnly ? 'text' : '');
          return bb === 'text' ? '<p class="mt-1 text-[10.5px] text-slate-600 leading-snug">텍스트 기반(사진 제외) · 각 행의 근거: 입력정보 기반</p>' : '';
        })() +
      '</div>';
    }).join('');

    list.querySelectorAll('[data-batch-check]').forEach(function (el) {
      el.addEventListener('change', function () {
        var it = items[Number(el.getAttribute('data-batch-check'))];
        if (it) it.checked = el.checked;
        renderBatchTasks();
      });
    });
    list.querySelectorAll('[data-batch-name]').forEach(function (el) {
      el.addEventListener('input', function () { var it = items[Number(el.getAttribute('data-batch-name'))]; if (it) it.taskName = el.value; });
      el.addEventListener('change', function () { paintBatchSelection(); });
    });
    list.querySelectorAll('[data-batch-proc]').forEach(function (el) {
      el.addEventListener('input', function () { var it = items[Number(el.getAttribute('data-batch-proc'))]; if (it) it.process = el.value; });
    });
    list.querySelectorAll('[data-batch-sum]').forEach(function (el) {
      el.addEventListener('input', function () { var it = items[Number(el.getAttribute('data-batch-sum'))]; if (it) it.summary = el.value; });
    });
    list.querySelectorAll('[data-batch-reset]').forEach(function (b) {
      b.addEventListener('click', function () {
        var i = Number(b.getAttribute('data-batch-reset'));
        var it = items[i];
        if (!it) return;
        it.status = 'ready'; it.doc = null; it.meta = null; it.reviewed = false; it.error = ''; it.checked = true;
        it.failureCategory = ''; it.serverFailureCategory = ''; it.fallbackOccurred = false; it.userKeyWarning = ''; it.actualProvider = '';
        it.routeSelected = ''; it.routeSelectedLabel = ''; it.routeProvider = ''; it.routeFallbackOptIn = false; bumpBatchItem(it);
        if (state.batch.active === i) {
          /* 지금 편집기에 열려 있는 건을 지우면 편집기도 비운다 */
          state.batch.active = -1;
          state.doc = null;
          $('secResult').classList.add('hidden');
          syncOutputButtons();
        }
        renderBatchTasks(); renderBatchResults(); paintBatchSelection();
      });
    });
    paintBatchSelection();
  }

  function paintBatchSelection() {
    var items = batchItems();
    var cnt = $('batchTaskCount');
    if (!items.length) { if (cnt) cnt.textContent = ''; return; }
    var sel = items.filter(function (it) { return it.checked; }).length;
    var pending = items.filter(function (it) { return it.checked && !it.doc; }).length;
    if (cnt) cnt.textContent = items.length + '개 작업 · 선택 ' + sel + '개';
    var btn = $('btnBatchGenerate'), txt = $('btnBatchGenerateText');
    if (btn) btn.disabled = state.batch.running || !pending;
    if (txt) {
      txt.textContent = state.batch.running ? '만드는 중…'
        : pending ? '선택 ' + pending + '건 순차 생성'
          : (sel ? '이미 다 만들었습니다' : '생성할 항목을 고르세요');
    }
  }

  /* ---------------------------------------------- ③ 순차(1건씩) JSA 생성 */
  /* 문서번호 — 저장 전 초안도 서로 다른 번호를 갖게 미리 나눠 준다(인쇄·PDF 파일명·머리말) */
  function batchDocNos(count) {
    var y = new Date().getFullYear();
    var re = new RegExp('^' + CFG.docPrefix + '-' + y + '-(\\d{1,4})$');
    var max = 0;
    (state.docs || []).forEach(function (d) {
      var mm = re.exec(trim(((d && d.meta) || {}).docNo || ''));
      if (mm) max = Math.max(max, Number(mm[1]));
    });
    var out = [];
    for (var i = 1; i <= count; i++) {
      var n = String(max + i);
      while (n.length < 3) n = '0' + n;
      out.push(CFG.docPrefix + '-' + y + '-' + n);
    }
    return out;
  }

  function batchItemMeta(base, it) {
    var meta = {};
    Object.keys(base || {}).forEach(function (k) { meta[k] = base[k]; });
    meta.taskName = trim(it.taskName || base.taskName || '');
    if (it.process) meta.process = it.process;
    if (it.summary) meta.taskSummary = it.summary;
    if (it.permit) meta.permit = it.permit;
    return meta;
  }

  function batchRequest(meta, photos, level) {
    if (byokBlockInfo()) {
      return Promise.resolve({ status: 0, data: { ok: false, error: 'byok_blocked', message: byokBlockNotice() }, error: new Error('byok_blocked'), blocked: true, map: null });
    }
    /* 순차 생성도 같은 가림을 거친다 — 문서(화면·저장)에는 원본 meta 를 그대로 쓴다 */
    var metaSent = maskMetaForSend(meta);
    var sendPhotos = photos || [];
    var kp;try{kp=keyPayload();}catch(_){return Promise.resolve({status:0,data:{ok:false,error:'byok_blocked',message:'내 AI 키 상태를 확인하지 못했습니다. 자동 전환하지 않습니다.'},map:null});}
    /* 항목별 요청 시작 시점의 불변 경로 스냅샷 — 이 값을 그 항목의 결과·실패 행 표시에만 쓴다 */
    var routeSnap = routeSnapshot(kp);
    var photosSent = sendPhotos.map(function (p) {
      return { name: maskNameForSend(p.name), mimeType: p.mimeType, data: p.data };
    });
    var maskedImgs = sendPhotos.filter(function (p) { return (p.regions || []).length; }).length;
    var videoOpts = videoPayload(sendPhotos);
    var imgConsent = imageConsentOf(sendPhotos);
    return fetch(CFG.api, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify(Object.assign({
        detailLevel: level,
        meta: metaSent.meta,
        photos: photosSent,
        redaction: redactionNote([metaSent], maskedImgs),
        /* 여러 건 일괄 생성도 같은 평가 기준을 쓴다 */
        eval: (window.JSAEval && window.JSAEval.payload) ? window.JSAEval.payload() : null
      }, imgConsent ? { imageConsent: imgConsent } : {}, videoOpts, kp))
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        return {
          status: res.status, data: data, map: metaSent.map || null, routeInfo: routeSnap,
          retryAfter: Number(res.headers && res.headers.get ? res.headers.get('Retry-After') : 0) || 0
        };
      });
    }).catch(function (e) {
      return { status: 0, data: null, error: e, map: metaSent.map || null, routeInfo: routeSnap };
    });
  }

  /* SEC-06 FIX-02 — 진행/처리/생성 성공·실패·대기·중단을 구분한다.
     실패 건은 처리(processed)에는 포함되지만 "완료"로 합산하지 않는다.
     stats = batchQueueStats(queue, items) 의 실제 생성 성공(it.doc)·실패(error)·대기(ready) 건수를 쓴다. */
  function paintBatchProgress(done, total, it, kind, waitSec, stats) {
    var box = $('batchProgress'), bar = $('batchProgressBar'), txt = $('batchProgressText');
    if (!box) return;
    if (!total) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    var st = stats || null;
    var success = st ? st.success : null;
    var failed = st ? st.failed : null;
    var rem = st ? (st.pending + st.running) : null;
    var processed = st ? st.processed : done;
    var pct = Math.max(0, Math.min(100, Math.round((processed / total) * 100)));
    if (bar) bar.style.width = Math.max(3, pct) + '%';
    var waitWord = (kind === 'limit' || kind === 'limit-end' || kind === 'stopped') ? '대기 ' : '남음 ';
    var counts = st ? (' · 생성 성공 ' + success + '건' + (failed ? ' · 실패 ' + failed + '건' : '') + (rem ? ' · ' + waitWord + rem + '건' : '')) : '';
    var label;
    if (kind === 'limit') {
      label = '무료 AI 요청 한도에 닿아 ' + waitSec + '초 기다리는 중입니다 · ' + processed + '/' + total + ' 처리' + counts;
    } else if (kind === 'stopped') {
      label = '중지했습니다 · ' + processed + '/' + total + ' 처리' + counts;
    } else if (kind === 'limit-end') {
      label = '요청 한도로 멈췄습니다 · ' + processed + '/' + total + ' 처리' + counts + ' — 잠시 뒤 「이어서 생성」을 눌러 주세요';
    } else if (st && processed >= total) {
      if (failed === 0 && success === total) {
        label = total + '/' + total + ' 완료 · 생성 성공 ' + success + '건';
      } else if (success > 0) {
        label = processed + '/' + total + ' 처리 · 생성 성공 ' + success + '건 · 실패 ' + failed + '건';
      } else {
        label = '생성 0건 — 모두 실패 (0/' + total + ' 성공 · ' + processed + '/' + total + ' 처리)';
      }
    } else if (st) {
      label = '진행 ' + processed + '/' + total + ' 처리' + counts + (it ? ' · 지금: ' + (it.taskName || it.photoName || '이 작업') + ' 만드는 중…' : '');
    } else {
      label = processed + '/' + total + ' 처리' + (it ? ' · 지금: ' + (it.taskName || it.photoName || '이 작업') + ' 만드는 중…' : '');
    }
    if (txt) txt.textContent = label;
    box.setAttribute('aria-valuenow', String(processed));
    box.setAttribute('aria-valuemax', String(total));
  }

  function batchQueueStats(queue, items) {
    var st = { total: (queue || []).length, success: 0, failed: 0, running: 0, pending: 0, processed: 0 };
    (queue || []).forEach(function (i) {
      var it = items && items[i];
      if (!it) return;
      if (it.doc) st.success++;
      else if (it.status === 'error') st.failed++;
      else if (it.status === 'running') st.running++;
      else st.pending++;
    });
    st.processed = st.success + st.failed;
    return st;
  }

  /* 사진 여러 장 → 사진마다 JSA 1건(작업별 분리) */
  async function batchAnalyzePhotos() {
    if (state.batch.running) return;
    if (state.photos.length > 5 && !window.confirm('사진별로 JSA를 '+state.photos.length+'건 만드는 경우 개별 AI 요청이 그만큼 발생할 수 있습니다. 하나의 작업을 평가하려면 통합 분석을 선택하세요. 여러 건으로 진행할까요?')) return;
    var base = readForm();
    if (!base.taskName) {
      toast('작업명을 입력해 주세요. 사진별로 나눌 때 각 건의 이름 기준이 됩니다.', 'err');
      if ($('fTaskName')) $('fTaskName').focus();
      return;
    }
    if (!base.docNo) { $('fDocNo').value = autoDocNo(); base = readForm(); }
    state.batch.origin = 'photo';
    state.batch.items = state.photos.map(function (p, i) {
      var name = trim(base.taskName);
      return {
        id: batchUid(), kind: 'photo',
        taskName: name ? (name + ' (' + (i + 1) + ')') : batchStripExt(p.name),
        process: base.process || '', summary: '', permit: '',
        photoName: p.name,
        /* SEC-06 FIX-02 — 사진 항목의 가림 영역·상태 정보를 그대로 넘긴다(사진·영상 유지: 차단 조건으로 쓰지 않음). */
        photo: {
          name: p.name, mimeType: p.mimeType, data: p.b64,
          maskGate: p.maskGate || null, maskState: p.maskState || null, maskSig: p.maskSig || null, regions: p.regions || [],
          masked: !!p.masked, keptCount: p.keptCount || 0,
          fromVideo: !!p.fromVideo, ts: p.ts, t: p.t
        },
        status: 'ready', checked: true, level: state.detailLevel,
        doc: null, meta: null, current: null, reviewed: false, error: '', ai: null, guardEpoch: 0
      };
    });
    newBatchGen();
    state.batch.active = -1;
    renderBatchTasks();
    await batchGenerateAll(state.batch.items.map(function (_, i) { return i; }));
  }

  var pendingBatchTextOnly=null;
  JSA.retryBatchTextOnly=function(){
    var p=pendingBatchTextOnly,now=batchItems();
    if(!p||!accountStillValid(p.account)||p.items!==now||p.epoch!==state.docEpoch||!p.queue.every(function(i){return now[i]===p.refs[i];})){toast('선택 항목을 다시 확인해 주세요.','warn');return;}
    pendingBatchTextOnly=null;
    return batchGenerateAll(p.queue,{textOnly:true});
  };
  async function batchGenerateAll(indices,opts) {
    var textOnly=!!(opts&&opts.textOnly);
    if (transitionGate.active) { toast('계정 전환 중에는 일괄 생성을 실행할 수 없습니다. 잠시 후 다시 시도해 주세요.', 'warn'); return; }
    if (state.batch.running) return;
    if (byokBlockInfo()) { batchSetStatus('<b>AI 요청을 잠시 막았습니다.</b> ' + esc(byokBlockNotice()), 'warn'); return; }
    var items = batchItems();
    var queue = (indices || []).filter(function (i) { return !!items[i]; });
    if (!queue.length) { toast('생성할 작업을 1개 이상 골라 주세요.', 'err'); return; }
    /* SEC-06 FOLLOW-UP — 사진이 실리는 일괄 요청은 묶어서 전송 직전 확인 1회. 취소하면 요청 0건.
       R2 — 동의 시점의 이미지별 내용 해시·가림 상태·공급자 경로·계정/문서 세대를 고정한다. */
    var acct = accountToken();
    var batchImgItems = textOnly ? [] : queue.map(function (i) { return items[i]; }).filter(function (it) { return it && it.photo && !it.doc; });
    var batchImgSnap = null;
    if (batchImgItems.length) {
      var snapByItem = new Map();
      batchImgItems.forEach(function (it) { snapByItem.set(it, imageSendSnapshot([it.photo])); });
      batchImgSnap = { route: selectedRouteInfo(), acct: acct, epoch: state.docEpoch, items: snapByItem };
      if (!confirmImageSend('사진별 JSA 일괄', batchImgItems.map(function (it) { return it.photo; }))) {
        batchSetStatus('<b>이미지 전송을 취소했습니다.</b> 사진 ' + batchImgItems.length + '장은 전송하지 않았습니다. 사진 없이 텍스트만으로 만들려면 사진을 빼거나 각 항목을 직접 작성해 주세요.', 'warn');
        toast('이미지 전송을 취소했습니다 — 사진은 전송하지 않았습니다.', 'warn');
        return;
      }
      /* 동의 직후(같은 확인 창 안에서) 계정·문서가 바뀌었으면 요청을 보내지 않는다 */
      if (!accountStillValid(batchImgSnap.acct) || state.docEpoch !== batchImgSnap.epoch) {
        batchSetStatus('<b>전송 동의 후 계정 또는 문서가 바뀌어 일괄 이미지 전송을 중단했습니다.</b> 사진은 전송하지 않았습니다. 다시 시도해 주세요.', 'warn');
        toast('동의 후 계정·문서가 바뀌어 전송을 중단했습니다.', 'warn');
        return;
      }
    }
    pendingBatchTextOnly=null;
    state.batch.running = true;
    state.batch.stop = false;
    /* R7 P1 — 계정·문서 세대(docEpoch)·목록 세대(gen)·이 실행(runId)·같은 목록 객체를 캡처한다.
       같은 계정에서 openRecord/clearDocScopedState 로 목록·문서가 비워지면 다음 AI 요청·detached 문서 생성 없이 즉시 중단. */
    var runGen = currentBatchGen();
    var runDocEpoch = state.docEpoch;
    var runBatchRef = state.batch;
    var runItemsRef = items;
    var runId = ++batchRunSeq;
    state.batch.runId = runId;
    var runValid = function () {
      return accountStillValid(acct) && state.batch === runBatchRef && state.batch.gen === runGen && state.batch.runId === runId &&
        state.docEpoch === runDocEpoch && state.batch.items === runItemsRef;
    };
    var btn = $('btnBatchGenerate'), stopBtn = $('btnBatchStop');
    if (btn) btn.disabled = true;
    if (stopBtn) stopBtn.classList.remove('hidden');
    paintBatchSelection();

    var base = readForm();
    var level = state.detailLevel;
    /* 일괄 생성도 단일·재생성·업그레이드와 같은 명시적 AI 경로 규칙을 따른다.
       항목마다 요청 시점 스냅샷을 따로 기록한다(중간에 경로를 바꿔도 각 행은 그 요청의 경로로 표시). */
    var batchRouteSeen = {};
    var batchActual = {};
    var batchFallback = false;
    await ensureDocsLoaded();
    if (!runValid()) return;
    /* R2 — 동의한 사진 묶음·내용·가림 상태·경로·계정/문서 세대가 그대로일 때만 보낸다 */
    var batchImageSendBlock = function (it) {
      if (textOnly || !it || !it.photo) return '';
      if (!batchImgSnap) return '전송 동의 없이 사진이 추가되어 일괄 이미지 전송을 중단했습니다.';
      if (!accountStillValid(batchImgSnap.acct) || state.docEpoch !== batchImgSnap.epoch) return '전송 동의 후 계정 또는 문서가 바뀌어 일괄 이미지 전송을 중단했습니다.';
      if (!imageSendSnapshotSame(batchImgSnap.items.get(it), [it.photo])) return '전송 동의 후 사진 내용·가림 상태가 바뀌어 일괄 이미지 전송을 중단했습니다.';
      if (!routeSnapshotSame(batchImgSnap.route, selectedRouteInfo())) return '전송 동의 후 AI 경로가 바뀌어 일괄 이미지 전송을 중단했습니다.';
      return '';
    };
    var abortBatchImageSend = function (why) {
      state.batch.running = false;
      if (btn) btn.disabled = false;
      if (stopBtn) stopBtn.classList.add('hidden');
      batchSetStatus('<b>' + esc(why) + '</b> 남은 사진은 전송하지 않았습니다. 바뀐 내용으로 다시 시도해 주세요.', 'warn');
      toast('동의 후 이미지·경로가 바뀌어 일괄 전송을 중단했습니다.', 'warn');
      renderBatchTasks();
      paintBatchSelection();
    };
    var nos = batchDocNos(queue.length);
    var done = 0, okCount = 0, failCount = 0, limitEnd = false, stopped = false;
    batchSetStatus('<b>JSA 초안을 1건씩 만들고 있습니다.</b> 무료 AI 한도·시간 초과를 피하려고 순차로 요청합니다. 화면을 닫지 마세요.');

    for (var k = 0; k < queue.length; k++) {
      if (!runValid()) return;   /* 목록·문서·계정 세대가 바뀌면 다음 요청을 보내지 않는다 */
      if (state.batch.stop) { stopped = true; break; }
      var it = items[queue[k]];
      if (!it) continue;
      if (it.doc) { done++; paintBatchProgress(done, queue.length, it, null, 0, batchQueueStats(queue, items)); continue; }

      var batchImgBlock = batchImageSendBlock(it);
      if (batchImgBlock) { abortBatchImageSend(batchImgBlock); return; }

      var meta = batchItemMeta(base, it);
      if (!it.meta || !trim(it.meta.docNo || '')) meta.docNo = nos[k] || meta.docNo;
      else meta.docNo = it.meta.docNo;
      it.status = 'running'; it.error = '';
      paintBatchProgress(done, queue.length, it, null, 0, batchQueueStats(queue, items));
      renderBatchTasks();

      var r = await batchRequest(meta, (!textOnly&&it.photo) ? [it.photo] : [], it.level || level);
      if (!runValid()) return;
      var tries = 0;
      while (r.status === 429 && tries < 2 && !state.batch.stop) {
        var wait = Number((r.data && r.data.retryAfterSec) || r.retryAfter || 20);
        wait = Math.max(5, Math.min(90, wait));
        paintBatchProgress(done, queue.length, it, 'limit', wait, batchQueueStats(queue, items));
        await batchSleep(wait * 1000);
        if (!runValid()) return;
        var batchImgBlock2 = batchImageSendBlock(it);
        if (batchImgBlock2) { abortBatchImageSend(batchImgBlock2); return; }
        r = await batchRequest(meta, (!textOnly&&it.photo) ? [it.photo] : [], it.level || level);
        if (!runValid()) return;
        tries++;
      }
      if (r.status === 429) {
        it.status = 'ready';
        limitEnd = true;
        renderBatchTasks();
        break;
      }

      if (!runValid()) return;
      /* 이 항목의 실제 요청 시점 스냅샷(429 재시도가 있으면 마지막 요청 기준) */
      var itemRoute = r.routeInfo || Object.freeze({ route: '', routeLabel: '요청 경로 정보 없음', label: '요청 경로 정보 없음', provider: '', usingKey: false, fallbackOptIn: false });
      if (itemRoute.route) batchRouteSeen[itemRoute.route] = itemRoute.routeLabel || itemRoute.label || itemRoute.route;
      it.routeSelected = itemRoute.route; it.routeSelectedLabel = itemRoute.routeLabel || itemRoute.label || ''; it.routeProvider = itemRoute.provider || ''; it.routeFallbackOptIn = itemRoute.fallbackOptIn === true;
      if (r.data && r.data.ok && r.data.result) {
        var result = restoreResult(r.data.result, r.map);
        if (!trim(meta.taskSummary || '') && result.summary) meta.taskSummary = result.summary;
        if (!trim(meta.ppe || '') && result.ppe && result.ppe.length) meta.ppe = result.ppe.join(', ');
        if (!trim(meta.tools || '') && result.tools && result.tools.length) meta.tools = result.tools.join(', ');
        /* SEC-06 FIX-02 — 이 항목으로 실제 전송한 이미지 수(0 또는 1장)를 정본으로 근거를 기록한다 */
        var itemPhotos = (!textOnly&&it.photo) ? 1 : 0;
        var itemBasis = basisForPhotos(itemPhotos);
        it.doc = docFromResult(meta, result);
        applyBasisToDoc(it.doc, itemBasis);
        it.basis = itemBasis;
        it.meta = batchDeep(meta);
        it.level = (r.data.detailLevel === 'detailed' || r.data.detailLevel === 'simple') ? r.data.detailLevel : level;
        it.status = 'done';
        it.reviewed = false;
        bumpBatchItem(it);
        it.error = '';
        it.failureCategory = ''; it.serverFailureCategory = ''; it.fallbackOccurred = r.data.fallbackOccurred === true; it.userKeyWarning = r.data.userKeyWarning || '';
        it.model = r.data.model || '';
        var itemObs = itemBasis === 'text' ? sanitizeObservedForText(result.observed || []) : (result.observed || []);
        var itemObsSt = (Array.isArray(result.observedStatus) && result.observedStatus.length === itemObs.length) ? result.observedStatus.slice() : fallbackObservedStatus(itemObs, itemBasis);
        var itemObsLb = (Array.isArray(result.observedLabels) && result.observedLabels.length === itemObs.length) ? result.observedLabels.slice() : itemObsSt.map(function (s) { return obsStatusLabel(s, ''); });
        var batchActInfo = actualProviderInfo(r.data);
        batchActual[batchActInfo.actual] = true;
        if (r.data.fallbackOccurred === true) batchFallback = true;
        it.ai = {
          model: r.data.model || '', ms: r.data.ms || 0,
          keyProvider: r.data.usedUserKey ? keyLabel(r.data.provider) : '',
          routeSelected: itemRoute.route, routeSelectedLabel: itemRoute.routeLabel || itemRoute.label, routeProvider: itemRoute.provider || '', routeFallbackOptIn: itemRoute.fallbackOptIn === true,
          actualProvider: batchActInfo.actual, resultSource: batchActInfo.mock ? 'mock' : 'live', resultSourceLabel: batchActInfo.sourceLabel,
          fallbackOccurred: r.data.fallbackOccurred === true, failureCategory: r.data.failureCategory || '', userKeyWarning: r.data.userKeyWarning || '',
          observed: itemObs,
          observedStatus: itemObsSt,
          observedLabels: itemObsLb,
          needCheck: result.needCheck || [],
          limitations: result.limitations || [],
          evidenceSummary: result.evidenceSummary || null,
          coverage: result.coverage || r.data.coverage || null,
          textOnly: false,
          basis: itemBasis,
          photosSent: itemPhotos
        };
        it.doc.analysisMeta = {
          observed: it.ai.observed.slice(), observedStatus: itemObsSt.slice(), observedLabels: itemObsLb.slice(),
          needCheck: it.ai.needCheck.slice(), limitations: it.ai.limitations.slice(),
          evidenceSummary: it.ai.evidenceSummary, coverage: it.ai.coverage
        };
        /* 작업 카드 제목이 비어 있으면 AI 개요의 첫 문장으로 채워 준다 */
        if (!trim(it.taskName || '')) it.taskName = trim(meta.taskName || '') || batchStripExt(it.photoName || '');
        okCount++;
      } else {
        it.status = 'error';
        var ed = r.data || {};
        var batchActErr = actualProviderInfo(ed);
        batchActual[batchActErr.actual] = true;
        if (ed.fallbackOccurred === true) batchFallback = true;
        it.failureCategory = ed.failureCategory || '';
        it.serverFailureCategory = ed.serverFailureCategory || '';
        it.fallbackOccurred = ed.fallbackOccurred === true;
        it.userKeyWarning = ed.userKeyWarning || '';
        it.actualProvider = batchActErr.actual;
        it.resultSource = batchActErr.mock ? 'mock' : 'live';
        if (ed.error === 'privacy_image_blocked') {
          it.error = (ed.message || '사진·이미지는 외부 AI로 보낼 수 없습니다.') + ' (사진은 전송되지 않았고 JSA를 만들지 않았습니다 — 이미지 제외)';
          it.imageBlocked = true;
        } else if (ed.error === 'image_transfer_blocked') {
          it.error = ed.message || '사진 가림을 확인할 수 없어 사진을 보내지 않았습니다.';
          it.imageBlocked = true;
        } else {
          it.error = ed.message || (ed.error === 'user_key_failed' ? '내 AI 키로 요청하지 못했습니다.' : ed.error) ||
            (r.status ? ('HTTP ' + r.status) : '네트워크 오류');
        }
        it.basis = '';
        failCount++;
      }
      done++;
      paintBatchProgress(done, queue.length, it, null, 0, batchQueueStats(queue, items));
      renderBatchTasks();
      renderBatchResults();
      if (k < queue.length - 1) await batchSleep(600);   /* 서버·무료 한도에 숨 쉴 틈 */
      if (!runValid()) return;
    }
    if (!runValid()) return;

    state.batch.running = false;
    if (btn) btn.disabled = false;
    if (stopBtn) stopBtn.classList.add('hidden');
    paintBatchSelection();
    var finalStats = batchQueueStats(queue, items);
    paintBatchProgress(done, queue.length, null, limitEnd ? 'limit-end' : stopped ? 'stopped' : 'done', 0, finalStats);
    renderBatchTasks();
    renderBatchResults();

    /* SEC-06 FIX-02 — 최종 요약은 실제 생성 성공(기존 생성 포함)·실패·대기 건수를 그대로 적는다.
       전체 실패를 "완료"로 보고하지 않는다. */
    var successTotal = finalStats.success;
    var failTotal = finalStats.failed;
    var pendingTotal = finalStats.pending + finalStats.running;
    var countBits = [];
    if (okCount) countBits.push('이번 생성 성공 ' + okCount + '건');
    if (successTotal - okCount > 0) countBits.push('기존 생성 ' + (successTotal - okCount) + '건');
    if (!successTotal) countBits.push('생성 성공 0건');
    if (failTotal) countBits.push('실패 ' + failTotal + '건');
    if (pendingTotal) countBits.push('대기 ' + pendingTotal + '건');
    var countText = countBits.length ? ' (' + countBits.join(' · ') + ')' : '';
    var actualList = Object.keys(batchActual);
    var routeKeys = Object.keys(batchRouteSeen);
    var routeLabelList = routeKeys.map(function (rk) { return batchRouteSeen[rk]; });
    var routeSummaryHtml = '<div data-ai-route-status="1" data-ai-route-snapshot="1" data-batch-route-summary="1" class="mt-1.5 text-[11px] leading-relaxed">' +
      '<span data-ai-route-selected="' + esc(routeKeys.join(',')) + '">선택 경로: <b>' + esc(routeLabelList.join(' / ') || '요청 경로 정보 없음') + '</b></span> · ' +
      '<span data-ai-actual-provider="' + esc(actualList.join(', ')) + '">실제 사용: <b>' + esc(actualList.join(', ') || '없음') + '</b></span>' +
      (batchFallback ? ' · <span data-ai-fallback-occurred="true">자동 전환(폴백): <b>발생함</b></span>' : '') +
      '</div>';

    if (successTotal > 0) {
      var where = batchMade().length >= 2
        ? ' 위 「생성된 JSA 목록」에서 건별로 골라 검토·수정하고'
        : ' 아래 「AI 분석 결과 — 검토·편집」에서 검토·수정하고';
      var head = okCount > 0
        ? '<b>JSA ' + okCount + '건을 만들었습니다.</b>'
        : '<b>기존 생성 JSA ' + successTotal + '건을 유지했습니다.</b>';
      var tailMsg = '';
      if (limitEnd) tailMsg = ' 요청 한도로 남은 ' + pendingTotal + '건은 대기 상태입니다 — 1~2분 뒤 「선택 N건 순차 생성」으로 이어서 만드세요.';
      else if (stopped) tailMsg = ' 중지로 남은 ' + pendingTotal + '건은 「대기」 상태입니다 — 「선택 N건 순차 생성」으로 이어 갈 수 있습니다.';
      else if (failTotal) tailMsg = ' 실패 ' + failTotal + '건은 카드의 안내를 보고 「↻ 다시」로 재시도하세요.';
      batchSetStatus(head + countText + (textOnly?' · 이미지 제외, 텍스트 기반(선택 사진 로컬 보존)':'') + tailMsg + where + ', 개별 PDF/Excel 또는 일괄 인쇄를 쓰세요.' + routeSummaryHtml, (failTotal || limitEnd || batchFallback) ? 'warn' : 'ok');
      toast(okCount ? 'JSA ' + okCount + '건 완성 — 목록에서 골라 검토하세요.' : '기존 생성 JSA ' + successTotal + '건을 유지했습니다.', 'ok');
      var firstDone = state.batch.items.findIndex(function (x) { return !!(x && x.doc); });
      if (firstDone >= 0 && okCount > 0) batchLoadItem(firstDone);
    } else if (limitEnd) {
      batchSetStatus('<b>무료 AI 요청 한도(분당)에 닿았습니다.</b>' + countText + ' 만든 건은 그대로 남아 있습니다. 1~2분 뒤 「선택 N건 순차 생성」을 다시 누르면 남은 항목부터 이어서 만듭니다.' + routeSummaryHtml, 'warn');
      toast('요청 한도로 멈췄습니다 — 잠시 뒤 이어서 생성하세요.', 'warn');
    } else if (stopped) {
      batchSetStatus('<b>중지했습니다.</b>' + countText + ' 남은 항목은 「대기」입니다. 「선택 N건 순차 생성」으로 이어 갈 수 있습니다.' + routeSummaryHtml, '');
      toast('중지했습니다 — 남은 항목은 대기 상태입니다.', '');
    } else if (failTotal) {
      batchSetStatus('<b>초안을 만들지 못했습니다.</b>' + countText + ' 카드의 안내(한도·키·네트워크)를 확인하고 「↻ 다시」로 재시도해 주세요.' + routeSummaryHtml, 'err');
      toast('JSA 초안을 만들지 못했습니다 — 카드의 안내를 확인해 주세요.', 'err');
    }
  }

  function batchStopRun() {
    if (!state.batch.running) return;
    state.batch.stop = true;
    toast('지금 요청이 끝나면 멈춥니다…', 'warn');
  }

  /* ------------------------------------------ ④ 생성된 JSA 목록(전환·출력) */
  function renderBatchResults() {
    var bar = $('batchResultsBar');
    if (!bar) return;
    var items = batchItems();
    var madeIdx = [];
    items.forEach(function (it, i) { if (it && it.doc) madeIdx.push(i); });
    if (madeIdx.length < 2) {
      if (madeIdx.length === 1 && state.batch.origin === 'file') {
        /* 1건이면 탭 목록 대신 편집기만 쓰면 된다(기존 방식과 같게) */
      }
      bar.classList.add('hidden');
      var emptyBox = $('batchTabs');
      if (emptyBox) emptyBox.innerHTML = '';
      return;
    }
    bar.classList.remove('hidden');
    var cnt = $('batchResultsCount');
    if (cnt) cnt.textContent = madeIdx.length + '건';
    var tabs = $('batchTabs');
    if (tabs) {
      tabs.innerHTML = madeIdx.map(function (i, n) {
        var it = items[i];
        var on = state.batch.active === i;
        return '<div class="shrink-0 rounded-xl border ' + (on ? 'border-amber-400 bg-amber-50' : 'border-slate-200 bg-white') + ' p-1">' +
          '<button type="button" role="tab" data-batch-tab="' + i + '" aria-selected="' + (on ? 'true' : 'false') + '" ' +
            'class="text-left px-1.5 py-1 max-w-[11rem] sm:max-w-[13rem]">' +
            '<span class="block text-[10px] font-bold ' + (on ? 'text-amber-700' : 'text-slate-400') + ' mono">' + (n + 1) + '</span>' +
            '<span class="block text-[11.5px] font-bold text-navy-900 truncate" title="' + esc(it.taskName || '') + '">' + esc(it.taskName || ('JSA ' + (n + 1))) + '</span>' +
            '<span class="block text-[10px] ' + (it.reviewed ? 'text-emerald-700' : 'text-amber-700') + '">' + (it.reviewed ? '✔ 검토 완료' : '· 검토 필요') + '</span>' +
          '</button>' +
          '<div class="flex flex-wrap gap-1 mt-0.5">' +
            '<button type="button" data-batch-review="' + i + '" class="px-1.5 py-0.5 rounded-md border border-slate-300 text-[10px] font-bold text-slate-600 hover:bg-slate-50">' + (it.reviewed ? '검토 해제' : '검토 완료') + '</button>' +
            (it.reviewed ? ('<button type="button" data-batch-pdf="' + i + '" class="px-1.5 py-0.5 rounded-md bg-navy-900 text-white text-[10px] font-bold">PDF</button>' +
            '<button type="button" data-batch-xlsx="' + i + '" class="px-1.5 py-0.5 rounded-md border border-emerald-600 text-emerald-700 text-[10px] font-bold">XLS</button>') : '') +
          '</div>' +
        '</div>';
      }).join('');

      tabs.querySelectorAll('[data-batch-tab]').forEach(function (b) {
        b.addEventListener('click', function () { batchLoadItem(Number(b.getAttribute('data-batch-tab'))); });
      });
      tabs.querySelectorAll('[data-batch-review]').forEach(function (b) {
        b.addEventListener('click', function () { batchToggleReview(Number(b.getAttribute('data-batch-review'))); });
      });
      tabs.querySelectorAll('[data-batch-pdf]').forEach(function (b) {
        b.addEventListener('click', function () { batchExportPdf(Number(b.getAttribute('data-batch-pdf'))); });
      });
      tabs.querySelectorAll('[data-batch-xlsx]').forEach(function (b) {
        b.addEventListener('click', function () { batchExportXlsx(Number(b.getAttribute('data-batch-xlsx'))); });
      });
    }
    var hint = $('batchResultsHint');
    if (hint) {
      var reviewed = madeIdx.filter(function (i) { return items[i].reviewed; }).length;
      hint.textContent = '목록에서 건을 눌러 전환하며 편집·저장할 수 있습니다. 일괄 인쇄는 「검토 완료」한 건만 인쇄합니다(현재 ' + reviewed + '/' + madeIdx.length + '건).';
    }
    var printBtn = $('btnBatchPrintAll');
    if (printBtn) { printBtn.disabled = state.batch.running; printBtn.classList.toggle('hidden', !madeIdx.some(function(i){return items[i].reviewed;})); }
  }

  /* 지금 편집기 내용을 그 건에 되돌려 저장한다(건을 바꾸기 전에 반드시) */
  function batchCaptureActive() {
    var it = batchActiveItem();
    if (!it || !state.doc) return;
    it.doc = batchDeep(state.doc);
    it.meta = readForm();
    it.level = state.appliedLevel || state.detailLevel;
    it.current = state.current || null;
    it.edited = !!state.edited;
    it.reviewed = !!($('chkReviewed') && $('chkReviewed').checked);
    if (!trim(it.taskName || '')) it.taskName = trim(it.meta.taskName || '');
    if (!trim(it.process || '')) it.process = trim(it.meta.process || '');
    bumpBatchItem(it);
    try { invalidateStaleOutput(); } catch (e) { /* ignore */ }
  }

  function batchLoadItem(i, opts) {
    var items = batchItems();
    var it = items[i];
    if (!it || !it.doc) return false;
    if (state.batch.active >= 0 && state.batch.active !== i) batchCaptureActive();
    invalidateAnalysis('');
    textOcrCancel('batch_switch');
    state.docEpoch++;
    state.saveKey = null;
    state.saveAttempt = null;
    state.saveConflict = null;
    hideSaveConflict();
    /* 일괄 생성은 같은 작업 세션 안에서 건을 오가는 것 — 올려 둔 원본 사진 목록은 유지한다 */
    state.batch.active = i;
    resetThumbReview(true);
    it.checked = true;
    fillForm(it.meta || {});
    state.doc = batchDeep(it.doc);
    state.doc.meta = readForm();
    state.appliedLevel = it.level || state.detailLevel;
    state.detailLevel = it.level || state.detailLevel;
    state.current = it.current || null;
    state.edited = !!it.edited;
    state.dirty = !it.current || !!it.edited;
    state.reference = null;
    state.riskDbRef = null;
    state.upgrade = null;
    state.mediaRefs = [];
    state.ai = it.ai || { model: '', ms: 0, observed: [], needCheck: [], basis: normBasis(state.doc.basis), photosSent: (typeof state.doc.photosSent === 'number') ? state.doc.photosSent : null, textOnly: !!state.doc.textOnly };
    $('secResult').classList.remove('hidden');
    $('chkReviewed').checked = !!it.reviewed;

    renderPhotoRefs([]);
    renderNotes(); renderFlow(); renderPhases(); renderPreview();
    paintMode(); paintSaveState(); paintRefBanner(); paintUpgradeBanner(); paintRiskDbBanner(); syncOutputButtons();
    renderBatchResults(); renderBatchTasks();
    try { window.dispatchEvent(new CustomEvent('jsa:doc-changed')); } catch (e) { /* ignore */ }
    if (!opts || opts.scroll !== false) {
      var sec = $('secResult');
      if (sec && sec.scrollIntoView) { try { sec.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* ignore */ } }
    }
    return true;
  }

  /* 편집기를 다건 목록에서 떼어 낸다(저장 문서 열기·새 분석 결과) — 목록의 건을 덮어쓰지 않게 */
  function batchDetach() {
    if (!state.batch.items.length) return;
    if (state.batch.active >= 0) batchCaptureActive();
    state.batch.active = -1;
    renderBatchResults();
  }

  /* 새 AI 결과(단건 분석·업그레이드)를 다건 목록의 한 건으로 받아 둔다 */
  function batchAdoptCurrent() {
    if (!state.batch.items.length || !state.doc) return;
    if (state.batch.active >= 0) batchCaptureActive();
    var meta = readForm();
    state.batch.items.push({
      id: batchUid(), kind: 'single',
      taskName: trim(meta.taskName || '') || 'JSA ' + (state.batch.items.length + 1),
      process: trim(meta.process || ''), summary: '',
      status: 'done', checked: true, level: state.appliedLevel || state.detailLevel,
      doc: batchDeep(state.doc), meta: batchDeep(meta), current: null, reviewed: false, error: '',
      ai: state.ai || null, guardEpoch: 0
    });
    state.batch.active = state.batch.items.length - 1;
    renderBatchResults(); renderBatchTasks();
  }

  function batchAfterSave(saved) {
    var it = batchActiveItem();
    if (!it) return;
    batchCaptureActive();
    it.current = saved;
    it.meta = batchDeep(readForm());
    it.reviewed = saved.status === 'reviewed' || saved.status === 'approved';
    bumpBatchItem(it);
    if (it.meta && it.meta.taskName) it.taskName = it.meta.taskName;
    renderBatchResults(); renderBatchTasks();
  }

  function batchItemDoc(it) {
    var doc = it.doc ? batchDeep(it.doc) : blankDoc();
    doc.meta = it.meta ? batchDeep(it.meta) : doc.meta;
    doc.record = recStamp(it.current || null);
    doc.edited = !!(it.edited && it.current && it.current.id);
    /* SEC-06 FIX-02 — 항목 문서의 분석 근거를 유지한다(텍스트 근거·사진 근거·레거시 '' 구분) */
    var b = normBasis(doc.basis) || normBasis(it.ai && it.ai.basis) || (it.ai && it.ai.textOnly ? 'text' : '');
    doc.basis = b;
    return doc;
  }

  function batchToggleReview(i) {
    var it = batchItems()[i];
    if (!it) return;
    it.reviewed = !it.reviewed;
    bumpBatchItem(it);
    invalidateStaleOutput();
    if (state.batch.active === i) {
      $('chkReviewed').checked = it.reviewed;

      syncOutputButtons();
    }
    renderBatchResults();
    toast(it.reviewed ? '「검토 완료」로 표시했습니다 — 일괄 인쇄에 포함됩니다.' : '검토 완료를 해제했습니다.', it.reviewed ? 'ok' : '');
  }

  /* R7 P1 — 일괄 목록 출력 가드: 계정·목록 세대(gen)·같은 목록 배열·같은 항목(위치 포함)·같은 문서 참조·
     검토 true·항목별 단조 증가 epoch(검토 토글·편집·재생성마다 증가)를 모두 확인한다.
     렌더 대기 중 목록 clear·수정·검토 OFF→ON·계정 초기화가 있으면 stale 패널·다운로드를 만들지 않는다. */
  function batchExportGuard(it, i) {
    var acct = accountToken();
    var gen = currentBatchGen();
    var itemsRef = state.batch.items;
    var docRef = it.doc;
    var revEpoch = batchItemEpoch(it);
    return function () {
      return accountStillValid(acct) && state.batch.items === itemsRef && state.batch.items[i] === it && currentBatchGen() === gen &&
        it.reviewed === true && it.doc === docRef && !!it.doc && batchItemEpoch(it) === revEpoch;
    };
  }

  function batchExportPdf(i) {
    var it = batchItems()[i];
    if (!it || !it.doc) { toast('먼저 이 건을 만들어 주세요.', 'err'); return; }
    if (state.batch.active === i) batchCaptureActive();
    if (!it.reviewed) { toast('이 문서를 검토 완료한 뒤 출력하세요.', 'err'); return; }
    var guard = batchExportGuard(it, i);
    if (!guard()) { toast('검토 상태나 목록이 바뀌어 출력하지 않았습니다. 다시 검토한 뒤 출력하세요.', 'warn'); return; }
    exportPdf(batchItemDoc(it), { listRec: it.current || null, reviewGuard: guard });
  }

  function batchExportXlsx(i) {
    var it = batchItems()[i];
    if (!it || !it.doc) { toast('먼저 이 건을 만들어 주세요.', 'err'); return; }
    if (state.batch.active === i) batchCaptureActive();
    if (!it.reviewed) { toast('이 문서를 검토 완료한 뒤 출력하세요.', 'err'); return; }
    var guard = batchExportGuard(it, i);
    if (!guard()) { toast('검토 상태나 목록이 바뀌어 출력하지 않았습니다. 다시 검토한 뒤 출력하세요.', 'warn'); return; }
    return makeXlsx(batchItemDoc(it), false, { reviewGuard: guard });
  }

  /* 일괄 인쇄 — 검토 완료한 건을 한 번에 인쇄한다. 브라우저 인쇄에서 「PDF로 저장」하면 한 파일이 된다. */
  function batchPrintAll() {
    if (state.batch.running) { toast('아직 만드는 중입니다. 끝난 뒤 인쇄해 주세요.', 'warn'); return; }
    if (state.batch.active >= 0) batchCaptureActive();
    var items = batchItems().filter(function (it) { return !!(it && it.doc); });
    if (!items.length) { toast('인쇄할 JSA가 없습니다.', 'err'); return; }
    var ready = items.filter(function (it) { return it.reviewed; });
    if (!ready.length) {
      toast('먼저 「검토 완료」를 체크한 건이 있어야 인쇄할 수 있습니다. 목록의 「검토 완료」버튼으로 표시하세요.', 'err');
      var box = $('batchResultsBar');
      if (box && box.scrollIntoView) { try { box.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ } }
      return;
    }
    var html = ready.map(function (it) {
      var doc = batchItemDoc(it);
      return '<div class="jsa-doc-batch">' +
        formHtml(doc, { withEvidence: state.showEvidence, stamp: stampOfDoc(doc), noRowspan: true, forPrint: true }) +
        '</div>';
    }).join('');
    var fin = printHtmlFor(html, { source: 'batch', batchPrint: true, batchItems: ready.map(function (it) { return { ref: it, epoch: batchItemEpoch(it) }; }) });
    var launched = !!(fin && typeof fin.outcome === 'function' && fin.outcome() === 'launched');
    if (!launched) {
      toast('인쇄 창을 열지 못했습니다. 목록 상태를 확인한 뒤 다시 시도해 주세요.', 'err');
      return;
    }
    var skipped = items.length - ready.length;
    toast(ready.length + '건을 인쇄합니다' + (skipped ? ' (검토 전 ' + skipped + '건은 제외)' : '') +
      '. 인쇄 창에서 「PDF로 저장」을 고르면 한 파일이 됩니다.', 'ok');
  }

  function batchReviewAll() {
    var items = batchItems().filter(function (it) { return !!(it && it.doc); });
    if (!items.length) { toast('만든 JSA가 없습니다.', 'err'); return; }
    var go = window.confirm('만든 ' + items.length + '건을 모두 「검토 완료」로 표시할까요?\n' +
      '검토 완료는 현장 확인을 마친 문서라는 표시입니다(양식·PDF에 승인 띠로 찍힙니다).');
    if (!go) return;
    items.forEach(function (it) { it.reviewed = true; bumpBatchItem(it); });
    invalidateStaleOutput();
    if (state.batch.active >= 0) {
      $('chkReviewed').checked = true;

      syncOutputButtons();
    }
    renderBatchResults();
    toast(items.length + '건을 검토 완료로 표시했습니다.', 'ok');
  }

  function batchClear() {
    if (state.batch.running) { toast('만드는 중에는 비울 수 없습니다. 「중지」를 먼저 누르세요.', 'warn'); return; }
    if (state.batch.items.length && !window.confirm('생성된 JSA 목록을 비울까요?\n저장하지 않은 초안은 사라집니다(저장한 문서는 「과거 JSA 조회」에 남습니다).')) return;
    /* R7 P1 — 목록 clear: 대기 중 분할·생성·출력·인쇄를 즉시 무효화한다 */
    try { disarmPrintRoot(); } catch (e) { /* ignore */ }
    invalidateBatchPending();
    state.batch.items = [];
    state.batch.files = [];
    state.batch.active = -1;
    state.batch.origin = '';
    if ($('batchPaste')) $('batchPaste').value = '';
    renderBatchFiles(); renderBatchTasks(); renderBatchResults();
    paintBatchProgress(0, 0);
    paintBatchSplitReady();
    batchSetStatus('');
    toast('다건 목록을 비웠습니다.', 'ok');
  }

  /* ---------------------------------------------------- 다건 UI 이벤트 연결 */
  function initBatch() {
    /* 여러 건 일괄 생성은 접었다 펼 수 있다 — PC 는 펼쳐 두고, 모바일은 접어 스크롤을 줄인다 */
    var det = $('batchDetails');
    if (det) {
      if (window.innerWidth >= 1024) det.open = true;
      var paintHint = function () {
        var h = $('batchDetailsHint');
        if (h) h.textContent = det.open ? '접기 ▴' : '펼치기 ▾';
      };
      paintHint();
      det.addEventListener('toggle', paintHint);
    }

    var modes = $('batchPhotoModes');
    if (modes) {
      modes.querySelectorAll('[data-batch-mode]').forEach(function (b) {
        b.addEventListener('click', function () { setBatchPhotoMode(b.getAttribute('data-batch-mode')); });
      });
    }

    var dz = $('batchDropZone'), fi = $('batchFileInput');
    if (dz && fi) {
      dz.addEventListener('click', function () { fi.click(); });
      dz.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
      dz.setAttribute('tabindex', '0');
      dz.setAttribute('role', 'button');
      fi.addEventListener('change', function () {
        var bf = takeInputFiles(fi);
        if (bf.length) runAttach(function (job) { return addBatchFiles(bf, { job: job }); }, { purpose: 'batch-file', detail: bf.map(function (x) { return x.name; }).join(',') });
      });
      ['dragenter', 'dragover'].forEach(function (ev) {
        dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('border-amber-500', 'bg-amber-50'); });
      });
      ['dragleave', 'drop'].forEach(function (ev) {
        dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('border-amber-500', 'bg-amber-50'); });
      });
      dz.addEventListener('drop', function (e) {
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
          var dropFiles = Array.prototype.slice.call(e.dataTransfer.files);
          runAttach(function (job) { return addBatchFiles(dropFiles, { job: job }); }, { purpose: 'batch-file-drop', detail: dropFiles.map(function (x) { return x.name; }).join(',') });
        }
      });
    }

    var split = $('btnBatchSplit');
    if (split) split.addEventListener('click', splitBatchTasks);
    var paste = $('batchPaste');
    if (paste) paste.addEventListener('input', paintBatchSplitReady);
    var gen = $('btnBatchGenerate');
    if (gen) {
      gen.addEventListener('click', function () {
        var sel = [];
        batchItems().forEach(function (it, i) { if (it.checked && !it.doc) sel.push(i); });
        if (!sel.length) { toast('생성할 작업을 1개 이상 고른 뒤 눌러 주세요.', 'err'); return; }
        batchGenerateAll(sel);
      });
    }
    var stop = $('btnBatchStop');
    if (stop) stop.addEventListener('click', batchStopRun);
    var selAll = $('btnBatchSelectAll');
    if (selAll) selAll.addEventListener('click', function () {
      batchItems().forEach(function (it) { it.checked = true; });
      renderBatchTasks();
    });
    var selNone = $('btnBatchSelectNone');
    if (selNone) selNone.addEventListener('click', function () {
      batchItems().forEach(function (it) { it.checked = false; });
      renderBatchTasks();
    });
    var printAll = $('btnBatchPrintAll');
    if (printAll) printAll.addEventListener('click', batchPrintAll);
    var reviewAll = $('btnBatchReviewAll');
    if (reviewAll) reviewAll.addEventListener('click', batchReviewAll);
    var clear = $('btnBatchClear');
    if (clear) clear.addEventListener('click', batchClear);

    renderBatchPhotoMode();
    paintBatchSplitReady();
    paintBatchSelection();
  }

  /* ============================================ 8) 유사도 (키워드 기반)
     형태소 분석기 없이 동작하도록 토큰 부분일치 + 필드 가중치로 계산한다.
     작업명 3 · 공정 2 · 설비 2 (같은 단어가 본문 어디에든 있으면 1 보조)
  ========================================================================= */
  function normText(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[^0-9a-z가-힣]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function tokensOf(s) {
    var words = normText(s).split(' ').filter(function (w) { return w.length >= 2; });
    var seen = {}, out = [];
    words.forEach(function (w) {
      if (!seen[w]) { seen[w] = 1; out.push(w); }
    });
    return out;
  }
  function docSearchText(rec) {
    var m = rec.meta || {};
    var items = (rec.items || []).map(function (it) {
      return [it.task, it.hazard, it.measure].join(' ');
    }).join(' ');
    return [m.taskName, m.process, m.equipment, m.taskSummary, m.site, m.dept, (rec.flow || []).join(' '), items].join(' ');
  }
  function scoreSimilar(q, rec) {
    var qTask = tokensOf(q.task), qProc = tokensOf(q.process), qEq = tokensOf(q.equipment);
    var m = rec.meta || {};
    var all = normText(docSearchText(rec));
    var checks = [
      { list: qTask, text: normText(m.taskName), w: 3 },
      { list: qTask, text: all, w: 1 },
      { list: qProc, text: normText(m.process), w: 2 },
      { list: qEq, text: normText(m.equipment), w: 2 }
    ];
    var got = 0, max = 0;
    checks.forEach(function (c) {
      if (!c.list.length) return;
      max += c.w;
      var n = 0;
      c.list.forEach(function (tok) { if (c.text.indexOf(tok) >= 0) n++; });
      got += c.w * (n / c.list.length);
    });
    if (!max) return 0;
    return Math.round((got / max) * 100);
  }
  function similarList(q, excludeId) {
    return (state.docs || [])
      .filter(function (d) { return d.id !== excludeId; })
      .map(function (d) { return { rec: d, score: scoreSimilar(q, d) }; })
      .filter(function (x) { return x.score >= 15; })
      .sort(function (a, b) { return b.score - a.score; })
      .slice(0, 10);
  }

  /* --------------------------------------------------------- 카드 렌더러 */
  function badgeList(rec) {
    var lv = MODES[rec.detailLevel] || MODES.simple;
    var out = '';
    out += '<span class="chip bg-white border border-slate-300 text-slate-700 mono">' + esc((rec.meta && rec.meta.docNo) || '') + '</span>';
    out += '<span class="chip bg-slate-100 text-slate-600">Rev ' + esc(String((rec.meta && rec.meta.rev) || 0)) + '</span>';
    out += rec.status === 'approved'
      ? '<span class="chip bg-sky-100 text-sky-700">승인완료</span>'
      : rec.status === 'rejected'
        ? '<span class="chip bg-rose-100 text-rose-700">반려</span>'
        : rec.status === 'reviewed'
          ? '<span class="chip bg-emerald-100 text-emerald-700">검토완료</span>'
          : '<span class="chip bg-amber-100 text-amber-800">임시저장</span>';
    out += '<span class="chip bg-amber-50 text-amber-700 border border-amber-200">' + lv.chip + '</span>';
    out += rec.origin === 'local'
      ? '<span class="chip bg-slate-100 text-slate-500">이 브라우저</span>'
      : '<span class="chip bg-sky-50 text-sky-700 border border-sky-200">서버</span>';
    if (rec.sourceDocId) out += '<span class="chip bg-orange-50 text-orange-700 border border-orange-200">참고·개정</span>';
    if ((rec.media || []).length) out += '<span class="chip bg-slate-100 text-slate-500">사진 ' + rec.media.length + '장</span>';
    return out;
  }
  function metaLine(rec) {
    var m = rec.meta || {};
    var parts = [m.date, m.site, m.process, m.equipment].filter(function (x) { return trim(x); });
    var t = parts.join(' · ');
    if (rec.updatedAt) {
      var d = new Date(rec.updatedAt);
      if (!isNaN(d)) t += (t ? ' · ' : '') + '수정 ' + d.toLocaleDateString('ko-KR');
    }
    return t;
  }
  function historyCard(rec) {
    /* 검토 전 문서는 출력 버튼 대신 상태 안내만 보인다 */
    var locked = !!recOutputBlock(rec);
    return '<div class="rounded-xl border border-slate-200 bg-white p-3 flex flex-col sm:flex-row sm:items-start gap-2.5">' +
      '<div class="min-w-0 flex-1">' +
        '<div class="flex flex-wrap items-center gap-1.5 mb-1">' + badgeList(rec) + '</div>' +
        '<p class="text-[13px] font-bold truncate">' + esc((rec.meta && rec.meta.taskName) || '(작업명 없음)') + '</p>' +
        '<p class="text-[11px] text-slate-500 truncate">' + esc(metaLine(rec)) + '</p>' +
      '</div>' +
      '<div class="flex flex-wrap gap-1.5 shrink-0">' +
        '<button type="button" data-act="open" data-id="' + esc(rec.id) + '" class="px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-[11.5px] font-bold">열기</button>' +
        (locked ? '<span class="text-[11px] text-slate-500">검토 완료 후 출력</span>' : ('<button type="button" data-act="xlsx" data-id="' + esc(rec.id) + '" class="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-600 text-emerald-700 hover:bg-emerald-50 text-[11.5px] font-bold">Excel</button>' +
        '<button type="button" data-act="pdf" data-id="' + esc(rec.id) + '" class="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-[11.5px] font-bold">PDF</button>')) +
        '<button type="button" data-act="dup" data-id="' + esc(rec.id) + '" class="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-800 hover:bg-amber-100 text-[11.5px] font-bold">복제</button>' +
        '<button type="button" data-act="del" data-id="' + esc(rec.id) + '" class="px-2.5 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 text-[11.5px] font-bold">삭제</button>' +
      '</div></div>';
  }
  function matchCard(rec, score) {
    return '<div class="min-w-0 rounded-xl border border-slate-200 bg-white p-3">' +
      '<div class="flex items-center justify-between gap-2 mb-1">' +
        '<div class="flex flex-wrap items-center gap-1.5">' + badgeList(rec) + '</div>' +
        '<span class="chip bg-orange-100 text-orange-700 shrink-0">유사도 ' + score + '%</span>' +
      '</div>' +
      '<p class="text-[13px] font-bold truncate">' + esc((rec.meta && rec.meta.taskName) || '(작업명 없음)') + '</p>' +
      '<p class="text-[11px] text-slate-500 truncate">' + esc(metaLine(rec)) + '</p>' +
      '<div class="mt-2 flex flex-wrap gap-1.5">' +
        '<button type="button" data-act="preview" data-id="' + esc(rec.id) + '" class="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-[11.5px] font-bold">미리보기</button>' +
        '<button type="button" data-act="dup" data-id="' + esc(rec.id) + '" class="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11.5px] font-bold">참고용으로 불러오기</button>' +
      '</div></div>';
  }

  /* ------------------------------------------------------- ② 과거 조회 목록 */
  function renderHistory() {
    var box = $('histList');
    if (!box) return;
    var hc0 = $('histCount');
    /* 전환 잠금 중에는 이전 계정 목록을 그리지 않는다(중립 확인 셸만) */
    if (transitionGate.active) {
      box.setAttribute('data-data-state', 'pending'); box.setAttribute('aria-busy', 'true');
      setHtml(box, '<div class="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center" role="status" aria-live="polite"><p class="text-[12.5px] font-bold text-slate-600">목록을 불러오는 중…</p></div>');
      if (hc0) hc0.textContent = '';
      return;
    }
    /* HSE-INITIAL-STATE-UX-01 — 목록 조회 완료 전·인증 미확정은 빈 이력으로 그리지 않는다 */
    var ast = state.authState || 'unknown';
    if (ast === 'unknown' || ast === 'transition' || (ast !== 'failed' && !state.docsLoaded)) {
      box.setAttribute('data-data-state', 'pending'); box.setAttribute('aria-busy', 'true');
      setHtml(box, '<div class="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center" role="status" aria-live="polite"><p class="text-[12.5px] font-bold text-slate-600">목록을 불러오는 중…</p></div>');
      if (hc0) hc0.textContent = '';
      return;
    }
    var docs0 = state.docs || [];
    if ((ast === 'failed' || state.docsError) && !docs0.length) {
      box.setAttribute('data-data-state', 'error'); box.setAttribute('aria-busy', 'false');
      setHtml(box, '<div class="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center" role="alert">' +
        '<p class="text-[12.5px] font-bold text-rose-800">JSA 목록을 불러오지 못했습니다.</p>' +
        '<p class="text-[11.5px] text-rose-700 mt-1">' + esc(dbError || '로그인 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.') + '</p>' +
        '<button type="button" class="mt-2 text-[12px] font-bold underline text-rose-900" data-jsa-retry>다시 시도</button></div>');
      if (hc0) hc0.textContent = '';
      return;
    }
    box.setAttribute('data-data-state', 'ok'); box.setAttribute('aria-busy', 'false');
    var q = normText($('histQ') ? $('histQ').value : '');
    var st = $('histStatus') ? $('histStatus').value : '';
    var lv = $('histMode') ? $('histMode').value : '';
    var docs = state.docs || [];
    var rows = docs.filter(function (d) {
      if (st && d.status !== st) return false;
      if (lv && d.detailLevel !== lv) return false;
      if (!q) return true;
      var hay = normText([
        (d.meta && d.meta.docNo), (d.meta && d.meta.taskName), (d.meta && d.meta.process),
        (d.meta && d.meta.equipment), (d.meta && d.meta.site), (d.meta && d.meta.date),
        (d.meta && d.meta.dept), (d.meta && d.meta.owner), (d.items || []).map(function (it) { return it.task; }).join(' ')
      ].join(' '));
      return hay.indexOf(q) >= 0;
    });
    var cnt = $('histCount');
    if (cnt) {
      cnt.textContent = '전체 ' + docs.length + '건 · 조건에 맞는 문서 ' + rows.length + '건' +
        (session ? '' : ' · 게스트(이 브라우저) 저장') + (q ? ' · 검색어 “' + q + '”' : '') +
        ((ast === 'failed' || state.docsError) ? ' · 서버 목록을 불러오지 못해 이 브라우저 캐시만 표시' : '');
    }
    var errNotice = (ast === 'failed' || state.docsError)
      ? '<div class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-900" role="alert">서버 목록을 불러오지 못해 이 브라우저에 있는 기록만 보여 줍니다. <button type="button" class="font-bold underline" data-jsa-retry>다시 시도</button></div>'
      : '';
    if (!rows.length) {
      setHtml(box, errNotice + '<div class="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">' +
        '<p class="text-[12.5px] font-bold text-slate-600">' + (docs.length ? '조건에 맞는 JSA가 없습니다.' : '아직 저장된 JSA가 없습니다.') + '</p>' +
        '<p class="text-[11.5px] text-slate-500 mt-1">' + (docs.length ? '검색어나 필터를 바꿔 보세요.' : '① 신규 JSA 작성에서 초안을 만들고 「💾 JSA 저장」을 눌러 보세요.') + '</p></div>');
      return;
    }
    setHtml(box, errNotice + rows.map(historyCard).join(''));
  }

  /* --------------------------------------------------------- ③ 유사 참고 목록 */
  function renderSimilar() {
    var box = $('simList');
    if (!box) return;
    /* 전환 잠금 중에는 이전 계정의 유사 문서를 그리지 않는다 */
    if (transitionGate.active) { box.innerHTML = ''; var sc = $('simCount'); if (sc) sc.textContent = ''; return; }
    var q = {
      task: $('simTask') ? $('simTask').value : '',
      process: $('simProcess') ? $('simProcess').value : '',
      equipment: $('simEquip') ? $('simEquip').value : ''
    };
    var hasQ = trim(q.task).length >= 2 || trim(q.process).length >= 2 || trim(q.equipment).length >= 2;
    var cnt = $('simCount');
    if (!hasQ) {
      if (cnt) cnt.textContent = (state.docsLoaded && state.authState !== 'failed')
        ? ('작업명·공정·설비 중 하나를 2자 이상 입력해 주세요. (저장된 문서 ' + (state.docs || []).length + '건)')
        : (state.authState === 'failed' ? '목록을 불러오지 못했습니다.' : '목록을 불러오는 중입니다…');
      box.innerHTML = '';
      return;
    }
    var list = similarList(q, null);
    if (cnt) cnt.textContent = list.length ? '비슷한 JSA ' + list.length + '건 (유사도 15% 이상)' : '비슷한 JSA가 없습니다.';
    setHtml(box, list.length
      ? list.map(function (x) { return matchCard(x.rec, x.score); }).join('')
      : '<div class="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-[12px] text-slate-500">조건에 맞는 과거 JSA가 없습니다. 작업명을 더 짧게(예: “컨베이어 청소”) 입력해 보세요.</div>');
  }

  /* --------------------------------------- 신규 작성 화면의 실시간 추천 패널 */
  var scheduleReco = debounce(function () { paintReco(); }, 450);
  async function paintReco() {
    var panel = $('recoPanel'), box = $('recoList'), cnt = $('recoCount');
    if (!panel || !box) return;
    if (transitionGate.active) { panel.classList.add('hidden'); box.innerHTML = ''; if (cnt) cnt.textContent = ''; return; }
    var q = {
      task: $('fTaskName') ? $('fTaskName').value : '',
      process: $('fProcess') ? $('fProcess').value : '',
      equipment: $('fEquipment') ? $('fEquipment').value : ''
    };
    var hasQ = trim(q.task).length >= 2 || trim(q.process).length >= 2 || trim(q.equipment).length >= 2;
    if (!hasQ) { panel.classList.add('hidden'); box.innerHTML = ''; return; }
    await ensureDocsLoaded();
    var list = similarList(q, (state.current && state.current.id) || null).slice(0, 3);
    panel.classList.remove('hidden');
    if (cnt) cnt.textContent = list.length ? '상위 ' + list.length + '건' : '';
    if (!list.length) {
      setHtml(box, '<p class="sm:col-span-2 lg:col-span-3 text-[11.5px] text-slate-500 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3">' +
        '입력한 조건과 비슷한 과거 JSA가 아직 없습니다. 이 작업을 저장해 두면 다음에 자동으로 추천됩니다.</p>');
      return;
    }
    setHtml(box, list.map(function (x) { return matchCard(x.rec, x.score); }).join(''));
  }

  /* ------------------------------------------------------------- 미리보기 모달 */
  function closeModal() {
    var m = $('jsaModal');
    if (m) m.classList.add('hidden');
  }
  function openPreview(rec) {
    var m = $('jsaModal');
    if (!m) return;
    var doc = docFromRec(rec);
    var meta = rec.meta || {};
    var v = itemValues(doc);
    $('jsaModalTitle').textContent = (meta.docNo || '') + ' Rev ' + (meta.rev || 0) + ' — ' + (meta.taskName || '');
    $('jsaModalSub').textContent = [meta.date, meta.site, meta.process, meta.equipment,
      ({ draft: '임시저장', reviewed: '검토완료', approved: '승인완료', rejected: '반려' }[rec.status] || '임시저장')].filter(function (x) { return trim(x); }).join(' · ');

    var html = '';
    html += '<div class="mb-3"><p class="text-[11.5px] font-bold text-slate-700 mb-1">작업개요</p>' +
      '<p class="text-[12px] leading-relaxed text-slate-700 whitespace-pre-wrap">' + esc(trim(meta.taskSummary) || '—') + '</p></div>';
    html += '<div class="mb-3"><p class="text-[11.5px] font-bold text-slate-700 mb-1">작업 Flow</p>' +
      (v.flow ? '<p class="text-[12px] leading-relaxed text-slate-700 whitespace-pre-wrap">' + nl2br(v.flow) + '</p>' : '<p class="text-[11.5px] text-slate-400">—</p>') + '</div>';

    var rowsHtml = '';
    doc.phases.forEach(function (ph) {
      (ph.rows || []).filter(rowHasText).forEach(function (r) {
        rowHazards(r).forEach(function (hz) {
          var ed = evidenceDisplay(r);
          rowsHtml += '<tr class="border-t border-slate-200 align-top">' +
            '<td class="p-1.5 font-bold text-slate-700 bg-slate-50">' + esc(ph.phase) + '</td>' +
            '<td class="p-1.5">' + nl2br(r.task) + (ed.text ? '<div class="text-[10.5px] text-slate-600">근거: ' + esc(ed.text) + '</div>' : '') + '</td>' +
            '<td class="p-1.5">' + nl2br(hazardOutText(hz, methodKindOf(doc))) + '</td>' +
            '<td class="p-1.5">' + nl2br(hz.measure) + '</td></tr>';
        });
      });
    });
    html += '<div class="mb-3"><p class="text-[11.5px] font-bold text-slate-700 mb-1">3단계 분석표</p>' +
      (rowsHtml
        ? '<div class="overflow-x-auto rounded-lg border border-slate-200"><table class="w-full text-[11.5px] border-collapse">' +
          '<thead><tr class="bg-slate-100 text-slate-600"><th class="p-1.5 text-left font-bold">구분</th><th class="p-1.5 text-left font-bold">작업 내용</th><th class="p-1.5 text-left font-bold">위험 요소</th><th class="p-1.5 text-left font-bold">안전 대책</th></tr></thead><tbody>' +
          rowsHtml + '</tbody></table></div>'
        : '<p class="text-[11.5px] text-slate-400">—</p>') + '</div>';

    var thumbs = (rec.media || []).filter(function (x) { return x && safeThumbUrl(x.thumb); });
    if (thumbs.length) {
      html += '<div><p class="text-[11.5px] font-bold text-slate-700 mb-1">참고 사진(경량 썸네일 ' + thumbs.length + '장)</p><div class="flex flex-wrap gap-1.5">' +
        thumbs.map(function (t) {
          return '<img src="' + esc(safeThumbUrl(t.thumb)) + '" alt="' + esc(t.name || '참고 사진') + '" class="w-24 h-20 object-cover rounded-lg border border-slate-200">';
        }).join('') + '</div></div>';
    }
    $('jsaModalBody').innerHTML = html;

    $('jsaModalFoot').innerHTML =
      '<button type="button" id="mClose" class="px-3 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold text-[12px]">닫기</button>' +
      '<button type="button" id="mDup" class="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-[12px]">참고용으로 불러와 새 JSA 작성</button>';
    $('mClose').addEventListener('click', closeModal);
    $('mDup').addEventListener('click', function () { closeModal(); loadAsNew(rec); });
    m.classList.remove('hidden');
  }

  /* --------------------------------------------------------------- 탭 전환 */
  /* 권한: 승인·이력·관리 도구는 로그인한 정회원·관리자만 연다 */
  function currentRole() {
    try {
      if (!window.HSEAuth) return null;
      if (HSEAuth.roleReady && !HSEAuth.roleReady()) return null;
      return HSEAuth.role ? HSEAuth.role() : null;
    } catch (e) { return null; }
  }
  function canUseAdmin() {
    var r = currentRole();
    return r === 'member' || r === 'admin' || r === 'super_admin';
  }
  function paintAdminEntry() {
    var ok = canUseAdmin();
    var r = currentRole();
    var row = $('adminEntryRow');
    if (row) row.classList.toggle('hidden', !ok);
    var rl = $('resultAdminLink');
    if (rl) rl.classList.toggle('hidden', !ok);
    var badge = $('adminRoleBadge');
    if (badge) badge.textContent = (r === 'admin' || r === 'super_admin') ? '관리자' : (r === 'member' ? '정회원' : '');
    var note = $('adminRoleNote');
    if (note) note.textContent = (r === 'admin' || r === 'super_admin') ? '관리자 권한 — 승인·이력·관리 도구' : '정회원 권한 — 내 문서 승인·이력';
    var np = $('adminNoPerm');
    if (np) np.classList.toggle('hidden', ok);
    if (!ok && state.view === 'admin') setView('new');
    try { window.dispatchEvent(new CustomEvent('jsa:role-changed', { detail: { role: r, canAdmin: ok } })); } catch (e) { /* ignore */ }
  }

  function showExistingSub(v) {
    if (v !== 'history' && v !== 'similar' && v !== 'upgrade') v = 'history';
    state.existingTab = v;
    var map = { history: 'viewHistory', similar: 'viewSimilar', upgrade: 'viewUpgrade' };
    Object.keys(map).forEach(function (k) {
      var el = $(map[k]);
      if (el) el.classList.toggle('hidden', k !== v);
    });
    document.querySelectorAll('#existingSubTabs [data-existing]').forEach(function (b) {
      var on = b.getAttribute('data-existing') === v;
      b.classList.toggle('is-on', on);
      b.classList.toggle('ring-2', on);
      b.classList.toggle('ring-amber-500', on);
      b.classList.toggle('bg-amber-50/40', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (v === 'history') { ensureDocsLoaded(true).then(renderHistory); }
    if (v === 'similar') { ensureDocsLoaded().then(function () { renderSimilar(); }); }
    if (v === 'upgrade') { try { paintUpgrade(); } catch (e) { /* ignore */ } }
    try { if (window.history && history.replaceState) history.replaceState(null, '', '#' + v); } catch (e) { /* ignore */ }
  }

  function setView(v) {
    /* 옛 해시·내부 이름을 새 구조로 맞춘다 */
    if (v === 'history' || v === 'similar' || v === 'upgrade') { state.existingTab = v; v = 'existing'; }
    if (v === 'dashboard' || v === 'admin') {
      if (!canUseAdmin()) {
        toast('승인·이력·관리 도구는 로그인한 정회원·관리자만 사용할 수 있습니다.', 'warn');
        v = 'new';
      } else {
        v = 'admin';
      }
    }
    if (v === 'video') v = 'new';
    if (v !== 'new' && v !== 'existing' && v !== 'admin') v = 'new';
    state.view = v;
    ['viewNew', 'viewExisting', 'viewAdmin'].forEach(function (id) {
      var el = $(id);
      if (el) el.classList.toggle('hidden', (id === 'viewNew' && v !== 'new') || (id === 'viewExisting' && v !== 'existing') || (id === 'viewAdmin' && v !== 'admin'));
    });
    document.querySelectorAll('#tabBar [data-tab]').forEach(function (b) {
      var t = b.getAttribute('data-tab');
      var on = (t === 'new' && v === 'new') || (t === 'existing' && v === 'existing');
      b.classList.toggle('is-on', on);
      b.classList.toggle('ring-2', on);
      b.classList.toggle('ring-amber-500', on);
      b.classList.toggle('bg-amber-50/40', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (v === 'existing') {
      if (!state.existingTab) state.existingTab = 'history';
      showExistingSub(state.existingTab);
    }
    if (v === 'admin' && window.JSAP45 && typeof window.JSAP45.openAdmin === 'function') {
      try { window.JSAP45.openAdmin('dashboard'); } catch (e) { /* ignore */ }
    }
    if (v === 'new' || v === 'admin') {
      try { if (window.history && history.replaceState) history.replaceState(null, '', '#' + v); } catch (e) { /* ignore */ }
    }
    if (v !== 'new' && window.scrollTo) window.scrollTo({ top: 0, behavior: 'smooth' });
    try { window.dispatchEvent(new CustomEvent('jsa:view', { detail: { view: v } })); } catch (e) { /* ignore */ }
  }

  /* --------------------------------------------------- 목록 카드 동작 위임 */
  function bindCardActions(container) {
    if (!container) return;
    container.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-act]') : null;
      if (!btn || !container.contains(btn)) return;
      var rec = findRec(btn.getAttribute('data-id'));
      if (!rec) return;
      var act = btn.getAttribute('data-act');
      if (act === 'open') openRecord(rec);
      else if (act === 'xlsx') { if (!blockRecOutput(rec, btn)) exportRecXlsx(rec); }
      else if (act === 'pdf') { if (!blockRecOutput(rec, btn)) exportRecPdf(rec); }
      else if (act === 'dup') loadAsNew(rec);
      else if (act === 'preview') openPreview(rec);
      else if (act === 'del') {
        var label = (rec.meta && rec.meta.docNo) || '';
        if (!window.confirm(label + ' Rev ' + ((rec.meta && rec.meta.rev) || 0) + ' 문서를 삭제할까요?\n삭제하면 되돌릴 수 없습니다.')) return;
        deleteRec(rec).then(function () {
          renderHistory(); paintReco(); renderSimilar();
          toast('삭제했습니다.', 'ok');
        }).catch(function (e) {
          toast('삭제 실패: ' + ((e && e.message) || e), 'err');
        });
      }
    });
  }

  /* ----------------------------------------------------------------- 초기화 */
  function initPhase2() {
    /* 첫 화면의 두 갈래(새 JSA / 기존 JSA) */
    document.querySelectorAll('#tabBar [data-tab]').forEach(function (b) {
      b.addEventListener('click', function () {
        var t = b.getAttribute('data-tab');
        setView(t === 'existing' ? 'existing' : t);
      });
    });
    /* 기존 JSA 안의 세 가지(열기·유사·기존 파일 개선) */
    document.querySelectorAll('#existingSubTabs [data-tab]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.existingTab = b.getAttribute('data-tab');
        setView('existing');
      });
    });
    /* 승인·이력·관리 별도 영역 */
    ['adminEntryBtn', 'resultAdminLink'].forEach(function (id) {
      var b = $(id);
      if (b) b.addEventListener('click', function () { setView('admin'); });
    });
    if ($('adminBackBtn')) $('adminBackBtn').addEventListener('click', function () { setView('new'); });
    document.addEventListener('hse:role', paintAdminEntry);
    paintAdminEntry();

    /* 저장 */
    ['btnSave', 'btnSave2'].forEach(function (id) {
      var b = $(id);
      if (b) b.addEventListener('click', function () { openSavePanel(true); });
    });
    if ($('btnSaveClose')) $('btnSaveClose').addEventListener('click', function () { $('savePanel').classList.add('hidden'); });
    if ($('svThumbs')) $('svThumbs').addEventListener('change', function(){resetThumbReview(false);});
    if ($('btnSaveGo')) $('btnSaveGo').addEventListener('click', doSave);
    if ($('btnConflictNewNo')) $('btnConflictNewNo').addEventListener('click', resolveConflictNewNo);
    if ($('btnConflictNewRev')) $('btnConflictNewRev').addEventListener('click', resolveConflictNewRev);
    if ($('btnConflictClose')) $('btnConflictClose').addEventListener('click', function () {
      hideSaveConflict();
      if ($('svDocNo')) { try { $('svDocNo').focus(); $('svDocNo').select(); } catch (e) { /* ignore */ } }
    });
    if ($('svDocNo')) {
      $('svDocNo').addEventListener('input', function () {
        if ($('fDocNo')) $('fDocNo').value = $('svDocNo').value;
        if (state.saveConflict) hideSaveConflict();
      });
    }

    /* 과거 조회 */
    bindCardActions($('histList'));
    /* 목록 화면 안의 출력 실패 안내 — 재시도·닫기 */
    var histNotice = $('histOutNotice');
    if (histNotice) {
      histNotice.addEventListener('click', function (ev) {
        var t = ev.target && ev.target.closest ? ev.target.closest('[data-histretry],[data-histnotice]') : null;
        if (!t) return;
        if (t.getAttribute('data-histnotice') === 'close') { clearListNotice(); return; }
        retryListOutput();
      });
    }
    ['histQ', 'histStatus', 'histMode'].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.addEventListener('input', renderHistory);
      el.addEventListener('change', renderHistory);
    });
    if ($('btnHistReload')) {
      $('btnHistReload').addEventListener('click', function () {
        state.docsLoaded = false;
        loadDocs().then(function () { renderHistory(); paintReco(); renderSimilar(); toast('목록을 새로 고쳤습니다.', 'ok'); });
      });
    }

    /* 유사 참고 */
    bindCardActions($('simList'));
    bindCardActions($('recoList'));
    ['simTask', 'simProcess', 'simEquip'].forEach(function (id) {
      var el = $(id);
      if (el) { el.addEventListener('input', debounce(renderSimilar, 350)); el.addEventListener('change', renderSimilar); }
    });
    if ($('btnSimSearch')) $('btnSimSearch').addEventListener('click', function () { ensureDocsLoaded().then(renderSimilar); });
    if ($('btnRecoFind')) $('btnRecoFind').addEventListener('click', function () {
      if ($('simTask')) $('simTask').value = $('fTaskName') ? $('fTaskName').value : '';
      if ($('simProcess')) $('simProcess').value = $('fProcess') ? $('fProcess').value : '';
      if ($('simEquip')) $('simEquip').value = $('fEquipment') ? $('fEquipment').value : '';
      setView('similar');
    });

    /* 신규 작성: 작업명·공정·설비 입력 → 실시간 추천 */
    ['fTaskName', 'fProcess', 'fEquipment'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('input', scheduleReco);
    });

    /* 모달 */
    if ($('jsaModalClose')) $('jsaModalClose').addEventListener('click', closeModal);
    if ($('jsaModal')) {
      $('jsaModal').addEventListener('click', function (ev) { if (ev.target === $('jsaModal')) closeModal(); });
    }
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') closeModal(); });

    /* 주소의 #new / #existing / #history / #similar / #upgrade / #dashboard 로도 화면이 따라간다 (뒤로가기 포함) */
    window.addEventListener('hashchange', function () {
      var h = (location.hash || '').replace('#', '');
      if (h === 'new' || h === 'existing' || h === 'history' || h === 'similar' || h === 'upgrade' || h === 'dashboard' || h === 'admin') setView(h);
    });

    /* 저장소(로그인 상태) 확인 → 목록 로드 */
    refreshSession()
      .then(function () { return loadDocs(); })
      .then(function () {
        if ($('fDocNo') && !trim($('fDocNo').value)) $('fDocNo').placeholder = nextDocNo(state.docs);
        paintAdminEntry();
        paintSaveState();
        renderHistory();
        paintReco();
        renderSimilar();

        /* 로그인/로그아웃·계정 전환하면 이 화면도 따라간다 */
        if (sb && sb.auth && sb.auth.onAuthStateChange) {
          try {
            sb.auth.onAuthStateChange(function () { syncAccountFromAuth('auth-state'); });
          } catch (e) { /* ignore */ }
        }
      })
      .catch(function () {
        /* HSE-INITIAL-STATE-UX-01 — 완료 전 예외로 「0건/없음」을 그리지 않는다 */
        state.docsLoading = false; state.docsError = true;
        renderHistory(); paintStorage();
      });

    /* 다른 탭의 계정 전환·auth.js 이벤트를 이 페이지에 연결한다 */
    bindAccountSyncListeners();

    /* 해시로 바로 열기(#existing / #history / #similar / #upgrade / #dashboard) */
    var hash = (location.hash || '').replace('#', '');
    if (hash === 'existing' || hash === 'history' || hash === 'similar' || hash === 'upgrade' || hash === 'dashboard') setView(hash);
  }

  /* ============================================ 8.5) 기존 JSA AI Upgrade (Phase 3)
     기존 문서(파일 또는 붙여넣기) → ① 진단 리포트 ② 표준 3단계 개선 초안
     → ③ 검토·편집(state.doc) 으로 넘기면 Phase 1·2 의 저장·Excel·PDF 가 그대로 이어진다.
  ========================================================================= */
  var UP_EXT_LABEL = {
    pdf: 'PDF', docx: 'Word', doc: 'Word', hwpx: '한글', xlsx: 'Excel', xls: 'Excel', txt: 'TXT', csv: 'CSV',
    jpg: '사진', jpeg: '사진', png: '사진', webp: '사진', heic: '사진', heif: '사진', bmp: '사진', gif: '사진', tif: '사진', tiff: '사진'
  };

  function upgText() {
    var parts = [];
    (state.upFiles || []).forEach(function (f) {
      var t = trim(f.text || '');
      if (t) parts.push('===== ' + f.name + ' =====\n' + t);
    });
    var paste = $('upgPaste') ? trim($('upgPaste').value) : '';
    if (paste) parts.push('===== 직접 붙여넣은 원문 =====\n' + paste);
    return parts.join('\n\n');
  }

  function setUpgStatus(html, kind) {
    var el = $('upgStatus');
    if (!el) return;
    if (!html) { el.className = 'hidden mt-2.5 rounded-xl border p-3 text-[12px]'; el.innerHTML = ''; return; }
    var tone = kind === 'err'
      ? 'bg-rose-50 border-rose-200 text-rose-800'
      : kind === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900'
      : kind === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
      : 'bg-slate-50 border-slate-200 text-slate-700';
    el.className = 'mt-2.5 rounded-xl border p-3 text-[12px] ' + tone;
    el.innerHTML = html;
  }

  function isDocImage(file) {
    if (!file) return false;
    if (/^image\//i.test(file.type || '')) return true;
    if (window.HSEDocExtract && window.HSEDocExtract.isImage) return window.HSEDocExtract.isImage(file.name);
    return /\.(jpe?g|png|webp|heic|heif|bmp|gif|tiff?)$/i.test(file.name || '');
  }

  function makeDocImage(name, b64, w, h, extra) {
    var id = makeUid('d');
    return Object.assign({
      id: id,
      uid: id,
      name: name || ('문서이미지-' + id + '.jpg'),
      dataUrl: 'data:image/jpeg;base64,' + b64,
      b64: b64,
      mimeType: 'image/jpeg',
      sizeKB: Math.round(b64.length * 0.75 / 1024),
      w: w,
      h: h
    }, extra || {});
  }

  /* ①에 올린 사진 파일 → 문서 이미지(표를 직접 판독).
     이름이 같아도 내용이 다르면 둘 다 남긴다(내용 해시로만 중복을 판단한다). */
  async function addDocImageFiles(fileList, opts) {
    textOcrRetry();
    opts = opts || {};
    var job = opts.job || makeAttachJob('upgrade-doc-image');
    var stale = function () { return attachJobStale(job); };
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    for (var i = 0; i < files.length; i++) {
      if (stale()) { attachLog(job, 'abort-stale-docimg-loop'); return; }
      if (state.upDocImages.length >= CFG.maxUpgradeDocImages) {
        var mx = '문서 사진은 최대 ' + CFG.maxUpgradeDocImages + '장까지 읽습니다.';
        toast(mx, 'err');
        addAttachFailure(files[i], 'max_count', mx, 'upDoc', job.epoch);
        break;
      }
      var f = files[i];
      if (!isDocImage(f)) {
        toast('사진 파일이 아닙니다: ' + f.name, 'err');
        addAttachFailure(f, 'unsupported_type', (f.name || '파일') + ' — ' + FILE_POLICY.photo.label + ' 사진 파일이 아닙니다.', 'upDoc', job.epoch);
        continue;
      }
      var cls = await classifyMedia(f, { only: 'photo' });
      if (stale()) return;
      if (!cls.ok) {
        toast(cls.message, 'err');
        addAttachFailure(f, cls.code, cls.message, 'upDoc', job.epoch);
        continue;
      }
      if (f.size > CFG.maxPhotoMB * 1024 * 1024) {
        var tl = (f.name || '파일') + ' — ' + CFG.maxPhotoMB + 'MB 이하만 올릴 수 있습니다.';
        toast(tl, 'err');
        addAttachFailure(f, 'too_large', tl, 'upDoc', job.epoch);
        continue;
      }
      setUpgStatus('<b>' + esc(f.name) + '</b> 사진을 문서 이미지로 준비하는 중입니다…');
      try {
        var bmp = await fileToBitmap(f);
        var out = encodeDocImage(bmp);
        if (bmp.close) { try { bmp.close(); } catch (e) { /* ignore */ } }
        if (stale()) { attachLog(job, 'abort-stale-docimg-decode', f.name || ''); return; }
        var dkey = await fileContentKey(f);
        var key = await contentKeyOf(out.b64);
        if (stale()) return;
        if (state.upDocImages.some(function (x) { return x && (x.contentKey === key || x.srcKey === dkey); })) {
          toast('이미 올린 것과 같은 내용의 문서 사진입니다: ' + f.name, 'warn');
          setUpgStatus('');
          continue;
        }
        var dname = uniqueDisplayName(f.name || ('문서사진-' + (state.upDocImages.length + 1) + '.jpg'), state.upDocImages, null);
        state.upDocImages.push(makeDocImage(dname, out.b64, out.w, out.h, { source: 'photo', sourceName: f.name || '', contentKey: key, srcKey: dkey }));
        invalidateUpgradeResult('doc_image_added');
        setUpgStatus('');
        toast(f.name + ' — 문서 사진으로 읽습니다 (' + out.w + '×' + out.h + ' · ' + Math.round(out.b64.length * 0.75 / 1024) + 'KB)', 'ok');
      } catch (err) {
        if (stale()) return;
        console.error(err);
        var emsg = (err && err.message) ? err.message : f.name;
        setUpgStatus('<b>사진을 문서로 읽지 못했습니다.</b> ' + esc(f.name) + ' — ' + esc(emsg) +
          '<div class="mt-1.5 text-[11px] leading-relaxed">' + FILE_POLICY.photo.label + '로 다시 저장해 올려 주세요. 아이폰 HEIC 사진은 브라우저에서 자동으로 JPEG 변환을 시도합니다. 이미 올린 문서 사진은 그대로 남아 있습니다.</div>', 'err');
        toast('사진을 처리하지 못했습니다: ' + f.name, 'err');
        addAttachFailure(f, isHeic(f) ? 'heic_failed' : 'decode_failed', (f.name || '파일') + ' — ' + emsg, 'upDoc', job.epoch);
      }
    }
    if (!stale()) paintUpgrade();
  }

  /* 스캔 PDF에서 그린 페이지 이미지를 문서 이미지에 넣는다.
     D11 — 파생 페이지를 부모 문서의 고유 fileId·내용 키(sourceKey)로 연결한다.
     같은 파일명의 다른 문서를 지우거나 그 반대로 지웠을 때 엉뚱한 페이지가 지워지지 않게 하기 위함. */
  function addScannedPages(fileName, images, src) {
    var added = 0;
    src = src || {};
    (images || []).forEach(function (im) {
      if (state.upDocImages.length >= CFG.maxUpgradeDocImages) return;
      if (!im || !im.b64) return;
      state.upDocImages.push(makeDocImage(im.name, im.b64, im.w, im.h, {
        source: 'scan', page: im.page || 0, fileName: fileName, contentKey: null,
        sourceFileId: src.fileId || '', sourceKey: src.sourceKey || ''
      }));
      added++;
    });
    if (added) { state.upDocScanned = true; invalidateUpgradeResult('scan_pages_added'); }
    return added;
  }
  /* 이 문서에서 파생된 스캔 페이지인지 — 고유 fileId 우선, 없으면(구형 항목) 같은 내용 키로만 판단 */
  function derivedScanBelongsTo(img, src) {
    if (!img || img.source !== 'scan' || !src) return false;
    if (img.sourceFileId && src.uid) return String(img.sourceFileId) === String(src.uid);
    if (img.sourceKey && src.contentKey) return String(img.sourceKey) === String(src.contentKey);
    return false;
  }
  /* 부모 스캔 PDF 를 삭제할 때 그 문서에서 파생된 스캔 페이지만 띄어 낸다(독립 첨부 사진·다른 문서 페이지 보존). */
  function removeDerivedScanPagesFor(src) {
    if (!src || !state.upDocImages.length) return 0;
    var before = state.upDocImages.length;
    state.upDocImages = state.upDocImages.filter(function (x) { return !derivedScanBelongsTo(x, src); });
    var removed = before - state.upDocImages.length;
    if (removed) state.upDocScanned = state.upDocImages.some(function (x) { return x && x.source === 'scan'; });
    return removed;
  }
  async function addUpgradeFiles(fileList, opts) {
    opts = opts || {};
    var job = opts.job || makeAttachJob('upgrade-file');
    var stale = function () { return attachJobStale(job); };
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    if (!window.HSEDocExtract) { toast('문서 읽기 모듈을 불러오지 못했습니다. 페이지를 새로고침해 주세요.', 'err'); return; }
    for (var i = 0; i < files.length; i++) {
      if (stale()) { attachLog(job, 'abort-stale-upfile-loop'); return; }
      if (state.upFiles.length >= CFG.maxUpgradeFiles) {
        var uxm = '문서는 최대 ' + CFG.maxUpgradeFiles + '개까지 올릴 수 있습니다.';
        toast(uxm, 'err');
        addAttachFailure(files[i], 'max_count', uxm, 'upDoc', job.epoch);
        break;
      }
      var f = files[i];
      /* 사진 문서(JPG·PNG·WEBP·HEIC)는 글자 추출 대신 이미지로 바로 읽는다 */
      if (isDocImage(f)) { await addDocImageFiles([f], { job: job }); continue; }
      if (f.size > CFG.maxDocMB * 1024 * 1024) {
        var utl = (f.name || '파일') + ' — ' + CFG.maxDocMB + 'MB 이하 파일만 올릴 수 있습니다.';
        toast(utl, 'err');
        addAttachFailure(f, 'too_large', utl, 'upDoc', job.epoch);
        continue;
      }
      setUpgStatus('<b>' + esc(f.name) + '</b> 에서 글자를 추출하는 중입니다…');
      try {
        var r = await window.HSEDocExtract.extract(f);
        if (stale()) { attachLog(job, 'abort-stale-upfile-extract', f.name || ''); return; }
        /* F34-03 — 이름·글자 수가 아니라 실제 파일 내용 해시로 중복을 판단한다 */
        var fkey = await fileContentKey(f);
        if (stale()) return;
        r.contentKey = fkey;
        var dup = state.upFiles.some(function (x) { return (x.contentKey && x.contentKey === fkey) || (!x.contentKey && x.name === r.name && x.chars === r.chars && x.text === r.text); });
        if (dup) { toast('이미 올린 문서와 같은 내용입니다: ' + r.name, 'warn'); setUpgStatus(''); continue; }
        r.uid = r.uid || makeUid('uf');
        state.upFiles.push(r);
        invalidateUpgradeResult('file_added');
        var addedPages = addScannedPages(r.name, r.images || [], { fileId: r.uid, sourceKey: fkey });
        var extra = [];
        if (r.pages) extra.push('PDF ' + r.pages + '쪽' + (r.truncated ? ' 중 앞 40쪽만 읽음' : ''));
        if (r.sheets) extra.push('시트 ' + r.sheets + '개');
        if (r.format) extra.push(r.format);
        if ((r.missingImagePages || []).length) {
          addAttachNote(f, 'partial_read', (r.name || f.name) + ' — PDF ' + r.missingImagePages.join(', ') + '쪽의 이미지 내용을 읽지 못했습니다. 해당 페이지를 나눠 올리거나 원문으로 보완하세요.', 'upDoc', job.epoch);
        }
        if (r.truncated) {
          addAttachNote(f, 'partial_read', (r.name || f.name) + ' — PDF ' + r.pages + '쪽 중 앞 40쪽만 읽었습니다. 41쪽 이후는 나눠 올려 주세요.', 'upDoc', job.epoch);
        }
        if (addedPages) {
          var short = (r.imageCount || addedPages) > addedPages
            ? ' 문서 이미지는 최대 ' + CFG.maxUpgradeDocImages + '장까지라 앞 ' + addedPages + '쪽만 사용하고 나머지 ' + ((r.imageCount || addedPages) - addedPages) + '쪽은 분석에서 제외됩니다.'
            : '';
          toast(r.name + ' — 스캔 PDF로 인식해 ' + addedPages + '쪽 페이지 이미지를 직접 읽습니다', 'ok');
          setUpgStatus('<b>' + esc(r.name) + '</b> — 글자가 거의 없는 <b>스캔 이미지 PDF</b>로 인식해 페이지 이미지 ' + addedPages + '장을 AI가 직접 읽습니다.' +
            (r.chars ? ' (추출된 글자 ' + r.chars.toLocaleString() + '자도 함께 전달)' : '') + short, 'warn');
          if ((r.imageCount || addedPages) > addedPages) {
            addAttachNote(f, 'partial_read', (r.name || f.name) + ' — 스캔 PDF ' + (r.imageCount || addedPages) + '쪽 중 앞 ' + addedPages + '쪽만 문서 이미지로 반영되었습니다(최대 ' + CFG.maxUpgradeDocImages + '장). 나머지 쪽은 분석에서 제외됩니다.', 'upDoc', job.epoch);
          }
        } else {
          toast(r.name + ' — ' + r.chars.toLocaleString() + '자 추출' + (extra.length ? ' (' + extra.join(' · ') + ')' : ''), r.truncated ? 'warn' : 'ok');
          setUpgStatus('');

        }
      } catch (e) {
        if (stale()) return;
        var msg = (e && e.message) ? e.message : String(e);
        var hwp = !!(e && e.code === 'hwp') || fileExt(f.name) === 'hwp';
        setUpgStatus('<b>' + esc(f.name) + ' — ' + (hwp ? '구형 한글(.hwp) 파일 안내' : '문서를 읽지 못했습니다.') + '</b> ' +
          esc(msg) +
          '<div class="mt-1.5 text-[11px] leading-relaxed">→ 한글에서 <b>다른 이름으로 저장 → HWPX</b> 또는 <b>PDF로 저장</b>한 뒤 다시 올리거나, 아래 ② 칸에 문서 내용을 붙여넣어 주세요.</div>', 'err');
        toast(hwp ? '구형 .hwp 파일 — HWPX·PDF로 저장해 올려 주세요.' : '문서를 읽지 못했습니다: ' + msg, 'err');
        addAttachFailure(f, hwp ? 'hwp_convert' : ((e && e.code === 'type_mismatch') ? 'type_mismatch' : 'read_failed'), (f.name || '파일') + ' — ' + msg, 'upDoc', job.epoch);
      }
    }
    if (stale()) return;
    paintUpgrade();
    var pre = $('upgPreview');
    if (pre && pre.classList.contains('hidden') && state.upFiles.length) { pre.classList.remove('hidden'); if ($('upgToggleText')) $('upgToggleText').textContent = '접기'; }
  }

  function renderUpDocImages() {
    var wrap = $('upgDocImgWrap'), box = $('upgDocImgList'), note = $('upgDocNote'), cnt = $('upgDocCount');
    if (cnt) cnt.textContent = state.upDocImages.length ? state.upDocImages.length + '/' + CFG.maxUpgradeDocImages + '장' : '';
    if (!wrap || !box) return;
    if (!state.upDocImages.length) { wrap.classList.add('hidden'); box.innerHTML = ''; return; }
    wrap.classList.remove('hidden');
    if (note) {
      var scans = state.upDocImages.filter(function (x) { return x.source === 'scan'; }).length;
      var maskedImgs = state.upDocImages.filter(function (x) { return x.mask && x.mask.count; }).length;
      var maskedSpots = state.upDocImages.reduce(function (n, x) { return n + ((x.mask && x.mask.count) || 0); }, 0);
      note.innerHTML = (state.upDocScanned
        ? '<b>스캔 PDF로 인식해 페이지 이미지를 직접 읽습니다</b> — 글자가 거의 없어 페이지를 그림으로 바꿔 AI가 표를 판독합니다.'
        : '<b>사진 문서로 인식해 이미지를 직접 읽습니다</b> — AI가 표의 구분·작업내용·위험요인·안전대책을 판독합니다.' +
          (scans ? ' (스캔 PDF ' + scans + '쪽 포함)' : '')) +
        (maskedImgs
          ? '<br><b class="text-emerald-800">전송 전 가림:</b> 회사명·부서·이름·연락처·얼굴 ' + maskedSpots.toLocaleString() + '곳을 가렸습니다(' + maskedImgs + '장). 작업내용·위험요인·수치·안전표지 글자는 그대로 남았습니다.'
          : '<br><b class="text-emerald-800">전송 전 가림:</b> 보내기 전에 브라우저에서 개인정보 글자와 얼굴을 덮습니다(작업내용은 남김).');
    }
    box.innerHTML = state.upDocImages.map(function (p, i) {
      var tag = p.source === 'scan' ? '스캔 ' + (p.page || '') + '쪽' : '문서 사진';
      var maskUnv = !!(p.mask && maskResultState(p.mask) !== 'ok');
      var maskTag = p.mask
        ? (maskUnv
          ? '<span class="chip bg-rose-100 text-rose-800 border border-rose-300 text-[9px] font-bold" data-docmask="unverified">가림 일부 미확인 — 직접 확인 필요</span>'
          : (p.mask.count
            ? '<span class="chip bg-emerald-100 text-emerald-800 border border-emerald-300 text-[9px] font-bold" data-docmask="ok">가림 ' + p.mask.count + '곳' + (p.mask.faces ? ' · 얼굴 ' + p.mask.faces : '') + '</span>'
            : '<span class="chip bg-slate-100 text-slate-600 border border-slate-200 text-[9px] font-bold" data-docmask="ok">가릴 개인정보 없음</span>'))
        : '<span class="chip bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-bold">가림 전 원본</span>';
      return '<div class="relative rounded-xl overflow-hidden border border-slate-200 bg-white">' +
        '<img src="' + p.dataUrl + '" alt="' + esc(p.name) + '" class="w-full h-24 object-cover object-top bg-white">' +
        '<div class="px-1.5 py-1"><p class="text-[10px] font-semibold text-slate-700 truncate" title="' + esc(p.name) + '">' + esc(p.name) + '</p>' +
        '<p class="text-[9.5px] text-slate-400 mono">' + esc(tag) + ' · ' + p.w + '×' + p.h + ' · ' + p.sizeKB + 'KB</p>' +
        '<p class="mt-0.5">' + maskTag + '</p></div>' +
        '<button type="button" data-rm-updocimg="' + i + '" aria-label="' + esc(p.name) + ' 삭제" class="absolute top-1 right-1 w-6 h-6 rounded-full bg-navy-900/80 hover:bg-rose-600 text-white text-[13px] leading-none flex items-center justify-center">×</button>' +
      '</div>';
    }).join('');
    box.querySelectorAll('[data-rm-updocimg]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.upDocImages.splice(Number(b.getAttribute('data-rm-updocimg')), 1);
        if (!state.upDocImages.some(function (x) { return x.source === 'scan'; })) state.upDocScanned = false;
        invalidateUpgradeResult('doc_image_removed');
        paintUpgrade();
      });
    });
  }

  function renderUpPhotos() {
    var box = $('upgPhotoList');
    if (!box) return;
    if (!state.upPhotos.length) { box.innerHTML = ''; return; }
    box.innerHTML = state.upPhotos.map(function (p, i) {
      return '<div class="relative rounded-xl overflow-hidden border border-slate-200 bg-white">' +
        '<img src="' + p.dataUrl + '" alt="' + esc(p.name) + '" class="w-full h-20 object-cover">' +
        '<div class="px-1.5 py-1"><p class="text-[10px] font-semibold text-slate-700 truncate" title="' + esc(p.name) + '">' + esc(p.name) + '</p>' +
        '<p class="text-[9.5px] text-slate-400 mono">' + p.w + '×' + p.h + ' · ' + p.sizeKB + 'KB</p>' +
        (p.maskGate ? (p.maskState === 'ok'
          ? '<p class="text-[10px] text-emerald-700 font-semibold" data-mask-gate="ok">' + esc(p.maskGate) + '</p>'
          : '<p class="text-[10px] text-amber-800 font-bold" data-mask-gate="unverified">' + esc(p.maskGate) + ' — 직접 확인 필요</p>') : '') + '</div>' +
        '<button type="button" data-rm-upphoto="' + i + '" aria-label="' + esc(p.name) + ' 삭제" class="absolute top-1 right-1 w-6 h-6 rounded-full bg-navy-900/80 hover:bg-rose-600 text-white text-[13px] leading-none flex items-center justify-center">×</button>' +
      '</div>';
    }).join('');
    box.querySelectorAll('[data-rm-upphoto]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.upPhotos.splice(Number(b.getAttribute('data-rm-upphoto')), 1);
        invalidateUpgradeResult('photo_removed');
        renderUpPhotos();
        paintUpgrade();
      });
    });
  }

  /* D12 — 현재 진단이 없을 때 이전 리포트 DOM·meta·액션을 확실히 숨기고 비운다 */
  function clearUpgradeReportDom() {
    var sec = $('upgReport'), body = $('upgReportBody'), badge = $('upgMetaBadge');
    if (body) {
      try { body.querySelectorAll('[data-upg-act], button, a').forEach(function (b) { b.disabled = true; b.setAttribute('aria-disabled', 'true'); b.setAttribute('tabindex', '-1'); }); } catch (e) { /* ignore */ }
      body.innerHTML = '';
    }
    if (sec) sec.classList.add('hidden');
    if (badge) { badge.textContent = ''; badge.classList.add('hidden'); }
    var rep = $('btnUpgReport'); if (rep) { rep.disabled = true; rep.setAttribute('aria-disabled', 'true'); }
  }

  /* D11 — Upgrade 입력(문서·붙여넣기 원문·현장 사진·문서 이미지·항목 삭제)이 실제로 바뀌면
     이전 진단·개선 결과·근거·검토를 무효화하고 진행 중 upgrade 요청을 취소/세대 갱신해 늦은 응답을 버린다.
     입력이 바뀌지 않은 picker 취소·중복·실패 경로에서는 호출하지 않아 유효한 상태를 보존한다. */
  function invalidateUpgradeResult(reason) {
    var hadUpgrade = !!state.upgrade;
    var wasBusy = !!state.busyUpgrade || !!state.upAbortCtl;
    var docFromUpgrade = !!(state.doc && state.doc.analysisMeta && state.doc.analysisMeta.upgradeSource);
    if (!hadUpgrade && !wasBusy && !docFromUpgrade) return false;
    if (!hadUpgrade && !wasBusy && docFromUpgrade && state.doc.analysisMeta.upgradeStale) return false;
    /* 진행 중 upgrade 요청 취소 + 세대 갱신 — runUpgrade 의 응답 반영 조건(upToken/upEpoch)이 더 이상 맞지 않는다 */
    state.upReqGen++;
    if (state.upAbortCtl && state.upAbortCtl.abort) { try { state.upAbortCtl.abort(); } catch (e) { /* ignore */ } }
    state.upAbortCtl = null;
    if (state.busyUpgrade) {
      state.busyUpgrade = false;
      var b = $('btnUpgrade'), l = $('btnUpgradeText');
      if (b) b.disabled = false;
      if (l) l.textContent = '기존 JSA 진단·개선 실행';
    }
    state.upgrade = null;
    clearUpgradeReportDom();
    var st = $('upgStatus'); if (st) { st.classList.add('hidden'); st.innerHTML = ''; }
    if (docFromUpgrade) {
      /* 이전 upgrade 결과로 만든 문서 — 내용은 보존하고 근거·검토만 무효화(다시 검토 필요) */
      state.doc.analysisMeta.upgradeStale = true;
      state.doc.analysisMeta.upgradeStaleReason = reason || '';
      try { markEdited(); } catch (e) { /* ignore */ }
    }
    try { paintUpgradeBanner(); } catch (e) { /* ignore */ }
    if (reason && (hadUpgrade || wasBusy)) {
      try { toast(hadUpgrade ? '기존 문서 입력이 바뀌어 이전 진단·개선 결과를 지웠습니다. 다시 진단해 주세요.' : '입력이 바뀌어 진행 중이던 진단을 취소했습니다.', 'warn'); } catch (e) { /* ignore */ }
    }
    return true;
  }

  function paintUpgrade() {
    if (!$('viewUpgrade')) return;
    var fl = $('upgFileList');
    if (fl) {
      fl.innerHTML = state.upFiles.map(function (f, i) {
        var meta = [];
        if (f.pages) meta.push('PDF ' + f.pages + '쪽');
        if (f.sheets) meta.push('시트 ' + f.sheets);
        if (f.scanned && f.imageCount) meta.push('스캔 이미지 ' + f.imageCount + '장');
        if (f.chars) meta.push(f.chars.toLocaleString() + '자');
        if (!meta.length) meta.push('0자');
        return '<div class="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 py-2">' +
          '<span class="chip bg-slate-100 text-slate-600 shrink-0">' + esc(UP_EXT_LABEL[f.ext] || f.ext.toUpperCase()) + '</span>' +
          '<span class="min-w-0 flex-1 text-[11.5px] font-semibold text-slate-700 truncate" title="' + esc(f.name) + '">' + esc(f.name) + '</span>' +
          '<span class="text-[10.5px] text-slate-500 mono shrink-0">' + esc(meta.join(' · ')) + '</span>' +
          '<button type="button" data-rm-upfile="' + i + '" class="w-6 h-6 rounded-lg border border-slate-200 text-rose-500 hover:bg-rose-50 text-[13px] shrink-0" aria-label="' + esc(f.name) + ' 제거">×</button>' +
        '</div>';
      }).join('');
      fl.querySelectorAll('[data-rm-upfile]').forEach(function (b) {
        b.addEventListener('click', function () {
          var idx = Number(b.getAttribute('data-rm-upfile'));
          var removed = state.upFiles[idx];
          state.upFiles.splice(idx, 1);
          /* D11 — 부모 스캔 PDF 를 지우면 그 문서에서 파생된 스캔 페이지만 함께 지운다.
             독립 첨부 사진과 다른 문서의 파생 페이지는 보존하고 upDocScanned 를 다시 계산한다. */
          if (removed) removeDerivedScanPagesFor(removed);
          if (!state.upDocImages.some(function (x) { return x && x.source === 'scan'; })) state.upDocScanned = false;
          invalidateUpgradeResult('file_removed');
          paintUpgrade();
        });
      });
    }

    var text = upgText();
    var wrap = $('upgTextWrap');
    if (wrap) wrap.classList.toggle('hidden', !text);
    var ch = $('upgChars');
    if (ch) ch.textContent = text.length.toLocaleString() + '자';
    var pre = $('upgPreview');
    if (pre) {
      pre.textContent = text.slice(0, 8000) + (text.length > 8000 ? '\n\n… (미리보기는 앞 8,000자까지 — 분석에는 40,000자까지 쓰입니다)' : '');
    }
    var pc = $('upgPasteChars');
    if (pc) pc.textContent = (($('upgPaste') && $('upgPaste').value.length) || 0).toLocaleString() + '자';

    renderUpPhotos();
    renderUpDocImages();
    paintModeButtons();

    var btn = $('btnUpgrade');
    if (btn) btn.disabled = !!state.busyUpgrade;
    var hint = $('upgHint');
    if (hint) {
      var docN = state.upDocImages.length;
      var pN = state.upPhotos.length;
      if (text.length) {
        hint.innerHTML = '원문 <b>' + text.length.toLocaleString() + '자</b>' +
          (docN ? ' · 문서 이미지 ' + docN + '장' : '') +
          (pN ? ' · 현장 사진 ' + pN + '장' : '') +
          ' 기준으로 진단합니다.' + (text.length > CFG.maxUpgradeTextChars ? ' <span class="text-amber-700">앞 40,000자까지만 분석합니다.</span>' : '');
      } else if (docN) {
        hint.innerHTML = '문서 이미지 <b>' + docN + '장</b>' + (pN ? ' · 현장 사진 ' + pN + '장' : '') +
          '을 AI가 직접 읽어 진단합니다' + (state.upDocScanned ? ' <span class="text-amber-700">(스캔 PDF 페이지 이미지)</span>' : ' (사진 문서)') + '.';
      } else {
        hint.textContent = '문서 파일·사진 또는 붙여넣은 원문이 있어야 실행됩니다. 현장 사진(④)만으로는 실행되지 않습니다.';
      }
    }
    /* D12 — state.upgrade 가 null 이어도 항상 호출해 이전 리포트 DOM·meta·액션을 비운다 */
    renderUpgradeReport();
    try { paintUpgradeBanner(); } catch (e) { /* ignore */ }
  }

  function applyExtractedMeta(m) {
    if (!m) return;
    function setIfEmpty(id, v) {
      var el = $(id);
      if (!el) return;
      var s = trim(v);
      if (!trim(el.value) && s) el.value = s;
    }
    setIfEmpty('fTaskName', m.docTitle);
    setIfEmpty('fProcess', m.processName);
    setIfEmpty('fEquipment', m.equipment);
    setIfEmpty('fPpe', (m.ppe || []).join(', '));
    setIfEmpty('fTools', (m.tools || []).join(', '));
    setIfEmpty('fSummary', m.jobSummary);
    if ($('fDocNo') && !trim($('fDocNo').value)) $('fDocNo').value = autoDocNo();
  }

  /* [2026-12-29 릴리 R6 P0] 역방향 커버리지 대조 — 보냈던 원본 항목(sourceItems)을 기준으로
     AI 응답이 모든 원본 항목을 덮었는지(역방향) 확인한다. 빠진 원본 항목은 pending/HOLD 행으로
     복원하고, 누락이 있는 문서는 자동 확정·최종 출력을 막는다(서버 api/jsa-upgrade.js 와 같은 계약). */
  function covKey(s) {
    return trim(String(s == null ? '' : s)).toLowerCase()
      .replace(/(^|\n)\s*(?:\d+[.)]|[-•])\s+/g, '$1')
      .replace(/[\s\-_.:;,/\\|"'`~!@#$%^&*()+=\[\]{}<>?·•–—]/g, '');
  }
  function covSourceFatal(s) {
    if (!s) return false;
    if (trim(s.evalIssue) === 'fatal_unconfirmed') return true;
    if (!COV_FATAL_RE.test(trim(s.hazard))) return false;
    return !!(trim(s.defaultFields) || trim(s.evalIssue) || trim(s.scoreSource) === 'pending' || trim(s.reviewRequired) === '1');
  }
  function covEvalValidFields() {
    var r = null;
    try { r = (window.JSAEval && window.JSAEval.rules) ? window.JSAEval.rules() : null; } catch (e) { r = null; }
    if (!r || !r.kind) return null;
    if (r.kind === 'checklist') return { fields: ['check'], kind: 'checklist' };
    if (r.kind === 'level3') return { fields: ['grade'], kind: 'level3' };
    if (r.freq || r.sev || r.kind === 'freq_sev' || r.kind === 'custom') return { fields: ['freq', 'sev'], kind: 'numeric' };
    return null;
  }
  function covHoldPair(pair, evV, fatal, issue, reason, omittedId) {
    if (!pair) return;
    pair.scoreSource = 'pending';
    pair.evalPending = reason;
    pair.evalIssue = fatal ? 'fatal_unconfirmed' : issue;
    pair.reviewRequired = '1';
    pair.reviewLabel = (fatal ? '치명 위험 미확정 — ' : '확인 필요 — ') + reason;
    delete pair.score;
    if (evV) {
      if (evV.kind === 'checklist') delete pair.check; else delete pair.grade;
      var cur = trim(pair.defaultFields) ? trim(pair.defaultFields).split(',').map(trim).filter(Boolean) : [];
      evV.fields.forEach(function (f) { if (cur.indexOf(f) < 0) cur.push(f); });
      pair.defaulted = '1';
      pair.defaultFields = cur.join(',');
      if (!trim(pair.defaultReason)) pair.defaultReason = '원본 항목 누락 복원(HOLD) — 확인 필요';
    } else {
      delete pair.grade; delete pair.check;
    }
    if (omittedId) pair.sourceOmitted = omittedId;
  }
  function covPhaseIdxOf(pn) {
    var t = trim(pn);
    if (/작업\s*전|준비|사전/.test(t) && !/종료/.test(t)) return 0;
    if (/작업\s*시|작업\s*중|수행/.test(t)) return 1;
    if (/종료|작업\s*후|마무리|정리/.test(t)) return 2;
    return -1;
  }
  /* [2026-12-29 릴리 R7 P0] 문구 대조는 1:1 폴백일 때만 — 작업·단계 문맥이 다르면 다른 항목으로 본다. */
  function covTextMatch(p, s) {
    var hk = covKey(s.hazard), mk = covKey(s.measure);
    var hh = covKey(p.h && p.h.hazard);
    if (!hk || !hh) return false;
    var hEq = hh === hk;
    var hPart = Math.min(hh.length, hk.length) >= 3 && (hh.indexOf(hk) >= 0 || hk.indexOf(hh) >= 0);
    if (!hEq && !hPart) return false;
    var mm = covKey(p.h && p.h.measure);
    if (mk && mm && mm !== mk) return false;
    var st = covKey(s.taskName || s.task || ''), pt = covKey(p.task || '');
    if (st && pt && st !== pt) return false;
    var sp = covPhaseIdxOf(s.phaseName || s.phase || ''), pp = covPhaseIdxOf(p.phase || '');
    if (sp >= 0 && pp >= 0 && sp !== pp) return false;
    return true;
  }
  function reconcileReverseCoverage(phases, sourceItems, opts) {
    opts = opts || {};
    var pairs = [];
    (phases || []).forEach(function (ph) {
      (ph && ph.rows || []).forEach(function (r) {
        var hs = (r && Array.isArray(r.hazards)) ? r.hazards : (r ? [r] : []);
        hs.forEach(function (h) { if (h) pairs.push({ h: h, task: trim(r && r.task), phase: trim(ph && ph.phase) }); });
      });
    });
    /* 1) 명시적 sourceId(·sourceOmitted)는 그 ID만 커버한다 — 서로 다른 ID가 같은 문구여도 1:1 로만 센다.
       이미 ID로 원본에 묶인 쌍은 문구 대조 후보에서 뺀다(다른 ID의 같은 문구를 덮지 않음). */
    var coveredIds = {};
    pairs.forEach(function (p) {
      var sid = trim(p.h.sourceId), om = trim(p.h.sourceOmitted);
      if (sid) { coveredIds[sid] = true; p.noText = true; }
      if (om) { coveredIds[om] = true; p.noText = true; }
    });
    var remaining = [];
    (sourceItems || []).forEach(function (s) {
      if (!s) return;
      var sid = trim(s.sourceId);
      if (sid && coveredIds[sid]) return;
      remaining.push(s);
    });
    /* 2) ID 가 없는 원본만 — 같은 작업·단계 문맥의 ID 없는 쌍과 1:1 문구 대조. 한 쌍은 한 원본만 커버한다. */
    var usedPair = {};
    var missing = [];
    remaining.forEach(function (s) {
      var hit = -1;
      for (var i = 0; i < pairs.length; i++) {
        if (usedPair[i] || pairs[i].noText) continue;
        if (covTextMatch(pairs[i], s)) { hit = i; break; }
      }
      if (hit >= 0) { usedPair[hit] = true; return; }
      missing.push(s);
    });
    var evV = covEvalValidFields();
    var restored = 0;
    missing.forEach(function (s) {
      var pidx = 0;
      var pn = trim(s.phaseName || s.phase || '');
      if (/작업\s*전|준비|사전/.test(pn) && !/종료/.test(pn)) pidx = 0;
      else if (/작업\s*시|작업\s*중|수행/.test(pn)) pidx = 1;
      else if (/종료|작업\s*후|마무리|정리/.test(pn)) pidx = 2;
      var phObj = phases[pidx]; if (!phObj) return;
      var pair = { hazard: trim(s.hazard), measure: trim(s.measure) };
      ['freq', 'sev', 'check', 'grade', 'residual', 'm4', 'scaleMemo', 'scaleMemoValidated', 'manualScore', 'manualGrade', 'manualBasis', 'manualAt'].forEach(function (k) { if (trim(s[k])) pair[k] = trim(s[k]); });
      delete pair.score; delete pair.grade; delete pair.check;
      var fatal = covSourceFatal(s) || COV_FATAL_RE.test(pair.hazard);
      covHoldPair(pair, evV, fatal, 'source_omitted', 'AI 출력에서 원본 항목이 누락되어 보류로 복원 — 현장 확인 필요', trim(s.sourceId) || '1');
      if (trim(s.sourceId)) pair.sourceId = trim(s.sourceId);
      var row = ensureRow({ task: trim(s.taskName || s.task) || '원본 항목 복원', hazard: pair.hazard, measure: pair.measure, hazards: [pair], evidence: '기존 문서 · AI 출력 누락 복원(HOLD)' });
      phObj.rows.push(row);
      restored++;
    });
    var srv = opts.server && typeof opts.server === 'object' ? opts.server : null;
    var srvMiss = (srv && typeof srv.missing === 'number' && srv.missing >= 0) ? srv.missing : 0;
    var srvRestored = (srv && typeof srv.restored === 'number' && srv.restored >= 0) ? srv.restored : 0;
    var incomplete = missing.length > 0 || !!opts.truncated || !!(srv && srv.incomplete === true);
    var truncated = !!(opts.truncated || (srv && srv.truncated === true));
    var missingCount = Math.max(missing.length, srvMiss);
    /* [2026-12-30 릴리 R7 보완 #8207059262] 누락 수(재현 가능한 목표치)만 기록한다 — restored 집계는 이력이고,
       해제 판단은 unresolvedEvalInfo 가 지금 문서의 복원 행(sourceOmitted) 확인 상태로 다시 센다. */
    try {
      phases.__coverageIncomplete = !!incomplete;
      phases.__coverageTruncated = truncated;
      phases.__coverageRestored = Math.max(restored, srvRestored);
      phases.__coverageMissing = missingCount;
    } catch (e) { /* ignore */ }
    return {
      sourceTotal: (sourceItems || []).length,
      covered: (sourceItems || []).length - missing.length,
      missing: missingCount,
      restored: Math.max(restored, srvRestored),
      /* [2026-12-30 릴리 R8 보완 #8208594995] 기대 누락 원본 ID 목록 — 클라이언트가 복원한 누락 항목의 sourceId 뿐 아니라
         서버가 알려준 missingSourceIds 도 함께 남긴다(서버가 이미 복원 행을 보낸 경우 클라이언트 missing 은 비지만
         기대 ID 는 서버 목록에 남아 있어, 문서 해제 판정이 그 ID 를 1:1 로 확인할 수 있다). */
      missingSourceIds: (function () {
        var ids = [];
        missing.forEach(function (s) { var id = trim(s && s.sourceId); if (id && ids.indexOf(id) < 0) ids.push(id); });
        ((srv && Array.isArray(srv.missingSourceIds)) ? srv.missingSourceIds : []).forEach(function (x) {
          var id = trim(x); if (id && ids.indexOf(id) < 0) ids.push(id);
        });
        return ids.slice(0, 50);
      })(),
      incomplete: incomplete,
      truncated: truncated
    };
  }
  /* 원본 누락이 있는 문서 — 평가 모드에서는 어떤 쌍도 자동 확정(computed/checked/judged)하지 않고 HOLD로 둔다. */
  function holdIncompleteDocument(phases, sourceItems) {
    if (!evalModeActive()) return 0;
    var evV = covEvalValidFields();
    if (!evV) return 0;
    var anyFatalSource = (sourceItems || []).some(covSourceFatal);
    var held = 0;
    (phases || []).forEach(function (ph) {
      (ph && ph.rows || []).forEach(function (r) {
        var hs = (r && Array.isArray(r.hazards)) ? r.hazards : [];
        hs.forEach(function (h) {
          if (!h || (!trim(h.hazard) && !trim(h.measure))) return;
          if (trim(h.sourceOmitted)) return;           /* 복원 행은 이미 HOLD */
          if (trim(h.scoreSource) === 'pending') return;
          var fatal = COV_FATAL_RE.test(trim(h.hazard)) || anyFatalSource;
          covHoldPair(h, evV, fatal, 'source_incomplete', '원본 항목 누락이 있어 문서 자동 확정 보류 — 현장 확인 필요', '');
          held++;
        });
      });
    });
    return held;
  }

  function applyUpgrade(result, info, opts) {
    opts = opts || {};
    var textOnly = !!opts.textOnly;
    /* SEC-06 FIX-02 — 업그레이드도 실제 전송한 이미지 수(문서 이미지+현장 사진)를 정본으로 근거를 기록한다.
       imagesSent 가 없으면(시험 훅) 실제 올라와 있는 이미지 수로 추정하되, 무이미지·textOnly 는 항상 text. */
    var imagesSent = (typeof opts.imagesSent === 'number') ? Math.max(0, opts.imagesSent)
      : (textOnly ? 0 : ((state.upDocImages || []).length + (state.upPhotos || []).length));
    var basis = basisForPhotos(imagesSent);
    var up = (result && result.upgraded) || {};
    var meta = up.meta || {};
    var diag = (result && result.diagnosis) || {};
    applyExtractedMeta(meta);

    /* 서버는 items 를 단계별 {phase, rows} 로 묶어 보내지만, 단계 표기가 흔들리거나
       평평한 [{phase, work, …}] 로 올 수도 있어 두 모양을 모두 받아 단계로 묶는다. */
    var flat = [];
    (up.items || []).forEach(function (x) {
      if (!x) return;
      if (Array.isArray(x.rows)) {
        x.rows.forEach(function (r) {
          if (r) flat.push({ phase: x.phase, work: r.work, hazard: r.hazard, control: r.control, hazards: r.hazards, evidence: r.evidence, needCheck: r.needCheck });
        });
      } else {
        flat.push(x);
      }
    });
    function phaseOf(name) {
      var n = String(name || '');
      if (/작업\s*전|준비|사전/.test(n) && !/종료/.test(n)) return PHASES[0];
      if (/작업\s*시|작업\s*중|수행/.test(n)) return PHASES[1];
      if (/종료|작업\s*후|마무리|정리/.test(n)) return PHASES[2];
      return '';
    }

    var needRows = [];
    var phases = PHASES.map(function (p) {
      var rows = flat.filter(function (r) { return phaseOf(r.phase) === p; }).map(function (r) {
        var rawEv = trim(r.evidence || '');
        /* 무이미지(텍스트) 진단에서는 사진·프레임 파일명을 근거로 남기지 않는다 */
        var ev = (basis === 'text' && /(?:\.(?:jpe?g|png|webp|heic|heif|bmp|gif)\b|사진|프레임)/i.test(rawEv)) ? '기존 문서' : rawEv;
        if (r.needCheck) needRows.push('확인 필요 항목 — ' + (trim(r.work) || trim(r.hazard) || p) + (ev ? ' (' + ev + ')' : ''));
        var hs = (Array.isArray(r.hazards) && r.hazards.length)
          ? r.hazards.map(function (h) { return keepEval({ hazard: (h && h.hazard) || '', measure: (h && h.control) || (h && h.measure) || '' }, h); })
          : [keepEval({ hazard: r.hazard || '', measure: r.control || '' }, r)];
        return ensureRow({
          task: r.work || '',
          hazard: r.hazard || '',
          measure: r.control || '',
          hazards: hs,
          evidence: ev + (r.needCheck ? ' · 확인 필요' : '')
        });
      });
      return { phase: p, rows: rows.length ? rows : blankRows(1) };
    });

    /* [2026-12-29 릴리 R6 P0] 역방향 커버리지 대조 — 보냈던 원본 항목이 응답에 모두 들어왔는지 확인. */
    var reverseCov = null;
    if (Array.isArray(opts.sourceItems)) {
      reverseCov = reconcileReverseCoverage(phases, opts.sourceItems, {
        truncated: !!opts.sourceItemsTruncated,
        server: (result && result.reverseCoverage) || null
      });
      if (reverseCov.incomplete) holdIncompleteDocument(phases, opts.sourceItems);
    }

    state.doc = {
      meta: readForm(),
      flow: (up.flowSteps && up.flowSteps.length) ? up.flowSteps.slice() : ['', '', ''],
      phases: phases,
      basis: basis
    };
    try { if (window.JSAEval && window.JSAEval.ensure) window.JSAEval.ensure(state.doc); } catch (e) { /* ignore */ }
    var lv = (info && (info.detailLevel || info.appliedLevel)) === 'detailed' ? 'detailed' : (state.detailLevel === 'detailed' ? 'detailed' : 'simple');
    state.appliedLevel = lv;
    state.detailLevel = lv;
    saveMode(lv);
    state.edited = false;
    state.current = null;
    state.reference = null;
    state.riskDbRef = null;
    state.mediaRefs = [];
    textOcrCancel('upgrade_result');
    state.docEpoch++; resetThumbReview(true);
    state.saveKey = null;
    state.saveAttempt = null;
    state.saveConflict = null;
    hideSaveConflict();
    state.dirty = true;
    state.photos = [];
    state.attachFailures = [];
    state.attachNotes = [];
    renderPhotos(); renderAttachFailures();
    renderPhotoRefs([]);
    state.upgrade = {
      diagnosis: diag,
      meta: meta,
      model: (info && info.model) || '',
      ms: (info && info.ms) || 0,
      keyProvider: (info && info.usedUserKey) ? keyLabel(info.provider) : '',
      chars: (info && info.usage && info.usage.textChars) || 0,
      imageCount: (info && info.usage && info.usage.docImages) || 0,
      files: (state.upFiles || []).map(function (f) { return f.name; }),
      docImageNames: (state.upDocImages || []).map(function (p) { return p.name; }),
      scanned: !!state.upDocScanned,
      truncated: !!(info && info.usage && info.usage.textTruncated),
      textOnly: textOnly,
      basis: basis,
      photosSent: imagesSent
    };
    var covUp = (result && result.coverage) || (info && info.coverage) || null;
    var limUp = ((result && result.limitations) || []).slice();
    if (reverseCov && reverseCov.incomplete && !limUp.some(function (x) { return /원본 항목 누락|역방향 대조/.test(String(x || '')); })) {
      limUp.push('원본 항목 누락(HOLD)이 있어 문서 자동 확정·최종 출력이 차단됩니다 — 누락 복원 행을 확인해 주세요.');
    }
    var needUp = needRows.slice(0, 24);
    state.ai = {
      model: (info && info.model) || '',
      ms: (info && info.ms) || 0,
      keyProvider: (info && info.usedUserKey) ? keyLabel(info.provider) : '',
      observed: [],
      observedStatus: [],
      observedLabels: [],
      needCheck: needUp,
      limitations: limUp,
      evidenceSummary: null,
      coverage: covUp,
      reverseCoverage: reverseCov,
      textOnly: textOnly,
      basis: basis,
      photosSent: imagesSent
    };
    state.doc.analysisMeta = { observed: [], observedStatus: [], observedLabels: [], needCheck: needUp, limitations: limUp, evidenceSummary: null, coverage: covUp, reverseCoverage: reverseCov, upgradeSource: true, evalMethod: evalMethodSnapshot() };
    state.doc.evalMethod = evalMethodSnapshot();

    $('secResult').classList.remove('hidden');
    renderNotes();
    renderFlow();
    renderPhases();
    renderPreview();
    paintMode();
    paintSaveState();
    paintUpgradeBanner();
    paintRiskDbBanner();
    $('chkReviewed').checked = false;
    syncOutputButtons();
    renderUpgradeReport();
    var sec = $('upgReport');
    if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function paintUpgradeBanner() {
    var box = $('upgradeBanner'), from = $('upgradeBannerFrom');
    if (!box) return;
    if (!state.upgrade) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    if (from) {
      var u = state.upgrade;
      var files = (u.files || []).slice();
      var images = (u.docImageNames || []).concat(u.imageCount && !(u.docImageNames || []).length ? ['문서 이미지 ' + u.imageCount + '장'] : []);
      var src = files.concat(images).join(', ') || '직접 붙여넣은 원문';
      from.innerHTML = '원본: <b>' + esc(src) + '</b>' +
        (u.chars ? ' · 원문 ' + (u.chars || 0).toLocaleString() + '자' : '') +
        (u.imageCount ? ' · 문서 이미지 ' + u.imageCount + '장' + (u.scanned ? ' (스캔 PDF)' : '') : '') +
        (u.keyProvider ? ' · 🔑 ' + esc(u.keyProvider) : '') + ' · ④ 기존 JSA AI Upgrade에서 실행' +
        (u.truncated ? ' · 앞 40,000자만 분석' : '');
    }
  }

  function renderUpgradeReport() {
    var sec = $('upgReport'), body = $('upgReportBody');
    if (!sec || !body) return;
    var u = state.upgrade;
    if (!u || !u.diagnosis) { clearUpgradeReportDom(); return; }
    var d = u.diagnosis;
    var m = u.meta || {};
    sec.classList.remove('hidden');
    var badge = $('upgMetaBadge');
    if (badge) {
      badge.classList.remove('hidden');
      badge.textContent = [u.model, u.ms ? (Math.round(u.ms / 100) / 10) + '초' : '', u.keyProvider,
        (u.basis === 'text' || u.textOnly) ? '텍스트 기반(사진 제외)' : ''].filter(Boolean).join(' · ');
    }
    var repBtn = $('btnUpgReport');
    if (repBtn) { repBtn.disabled = false; repBtn.removeAttribute('aria-disabled'); }

    function listBox(title, items, icon, tone) {
      var list = items || [];
      return '<div class="rounded-xl border ' + (tone || 'border-slate-200') + ' p-3">' +
        '<p class="text-[11.5px] font-bold mb-1.5">' + icon + ' ' + esc(title) + ' <span class="text-[10.5px] font-semibold text-slate-400">' + list.length + '건</span></p>' +
        (list.length
          ? '<ul class="text-[11.5px] leading-relaxed space-y-1">' + list.map(function (x) { return '<li>· ' + esc(x) + '</li>'; }).join('') + '</ul>'
          : '<p class="text-[11px] text-slate-400">지적된 항목이 없습니다.</p>') +
        '</div>';
    }

    var html = '';
    if (u.basis === 'text' || u.textOnly) {
      html += '<div class="rounded-xl border border-slate-200 bg-slate-50 p-3 mb-3 text-[11.5px] leading-relaxed text-slate-700"><b>텍스트 기반 진단(사진·문서 이미지 제외)</b> · ' +
        (u.textOnly ? '이미지는 전송하지 않았고 붙여넣거나 읽은 원문 텍스트만으로 진단했습니다.' : '사진·문서 이미지가 전송되지 않아 붙여넣거나 읽은 원문 텍스트만으로 진단했습니다.') + '</div>';
    }
    html += '<div class="rounded-xl border border-sky-100 bg-sky-50 p-3 mb-3">' +
      '<p class="text-[11.5px] font-bold text-sky-900 mb-1">🧭 총평</p>' +
      '<p class="text-[12px] leading-relaxed text-sky-900 whitespace-pre-wrap">' + (trim(d.summary) ? nl2br(d.summary) : '진단 요약이 비어 있습니다.') + '</p>' +
      '</div>';
    html += '<div class="grid grid-cols-1 md:grid-cols-3 gap-2.5 mb-3">' +
      listBox('누락·보완 필요 단계', d.missingSteps, '1️⃣', 'border-amber-200 bg-amber-50/60') +
      listBox('위험요인 보완', d.weakHazards, '2️⃣', 'border-rose-200 bg-rose-50/60') +
      listBox('안전대책 보완', d.weakControls, '3️⃣', 'border-emerald-200 bg-emerald-50/60') +
      '</div>';

    var imps = d.improvements || [];
    html += '<div class="rounded-xl border border-slate-200 p-3 mb-3">' +
      '<p class="text-[11.5px] font-bold mb-1.5">🎯 핵심 개선 포인트 <span class="text-[10.5px] font-semibold text-slate-400">' + imps.length + '건 · Before → After</span></p>' +
      (imps.length
        ? '<ul class="space-y-1.5">' + imps.map(function (x) {
            return '<li class="rounded-lg bg-slate-50 border border-slate-200 p-2">' +
              '<p class="text-[11px] leading-relaxed text-slate-500"><b class="text-rose-600">Before</b> ' + esc(x.before || '—') + '</p>' +
              '<p class="text-[11px] leading-relaxed text-slate-700 mt-0.5"><b class="text-emerald-600">After</b> ' + esc(x.after || '—') + '</p>' +
              '</li>';
          }).join('') + '</ul>'
        : '<p class="text-[11px] text-slate-400">개선 포인트가 비어 있습니다.</p>') +
      '</div>';

    var chips = [];
    function chip(label, val) {
      if (!trim(val)) return;
      chips.push('<span class="chip bg-white border border-emerald-200 text-emerald-800"><b class="text-emerald-600">' + esc(label) + '</b> ' + esc(val) + '</span>');
    }
    chip('문서 제목', m.docTitle);
    chip('공정', m.processName);
    chip('설비', m.equipment);
    chip('보호구', (m.ppe || []).join(', '));
    chip('공구', (m.tools || []).join(', '));
    html += '<div class="rounded-xl border border-emerald-200 bg-emerald-50 p-3 mb-3">' +
      '<p class="text-[11.5px] font-bold text-emerald-900 mb-1.5">📄 기존 문서에서 읽은 정보 — ③ 검토·편집의 작업정보 칸에 넣었습니다</p>' +
      (chips.length ? '<div class="flex flex-wrap gap-1.5">' + chips.join('') + '</div>' : '<p class="text-[11px] text-emerald-800">문서에서 작업명·공정·설비를 따로 읽지 못했습니다. ③에서 직접 입력해 주세요.</p>') +
      (trim(m.jobSummary) ? '<p class="mt-2 text-[11px] leading-relaxed text-emerald-900"><b>작업개요</b> ' + esc(m.jobSummary) + '</p>' : '') +
      '<p class="mt-1.5 text-[10.5px] text-emerald-700">이미 입력해 둔 칸은 그대로 두었습니다. 값이 맞지 않으면 ③에서 고쳐 주세요.</p>' +
      '</div>';

    html += '<div class="flex flex-wrap items-center gap-2">' +
      '<button type="button" data-upg-act="go" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-navy-900 hover:bg-navy-800 text-white font-bold text-[12.5px] transition active:scale-95">③ 검토·편집으로 이동</button>' +
      '<button type="button" data-upg-act="preview" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-[12px] transition">⑤ 표준 양식 미리보기</button>' +
      '<button type="button" data-upg-act="again" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-[12px] transition">다시 진단</button>' +
      '<span class="text-[11px] text-slate-500">검토 완료 체크 후 Excel·PDF가 열립니다.</span>' +
      '</div>';

    body.innerHTML = html;
    body.querySelectorAll('[data-upg-act]').forEach(function (b) {
      b.addEventListener('click', function () {
        var act = b.getAttribute('data-upg-act');
        if (act === 'go') {
          setView('new');
          var sec3 = $('secResult');
          if (sec3) sec3.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else if (act === 'preview') {
          setView('new');
          var pw = $('previewWrap');
          if (pw) pw.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
          var top = $('viewUpgrade');
          if (top) top.scrollIntoView({ behavior: 'smooth', block: 'start' });
          toast('문서·옵션을 바꾼 뒤 다시 실행해 주세요.');
        }
      });
    });
    paintUpgradeBanner();
  }

  /* ============================ 문서 이미지 전송 전 가림 (P0-2 · 2026-12-17)
     스캔 PDF 페이지·기존 JSA 표 사진은 AI 가 표를 직접 읽는다. 그대로 보내면
     회사명·부서·이름·전화·사번·얼굴이 함께 나간다. 보내기 전에 브라우저에서
     개인정보 글자와 얼굴만 덮고, 작업내용·위험요인·수치·안전표지는 남긴다. */
  function docMaskSig() {
    var r = redact();
    if (!r) return '';
    var f = {};
    try { f = readForm() || {}; } catch (e) { f = {}; }
    var terms = [];
    try { terms = (r.terms && r.terms()) || []; } catch (e2) { terms = []; }
    return JSON.stringify([
      !!(r.isPersonOn && r.isPersonOn()), !!(r.isTextOn && r.isTextOn()),
      terms, f.site || '', f.dept || '', f.owner || ''
    ]);
  }

  /* SEC-06 FOLLOW-UP R2 — 한 장 상태를 보수적으로 집계한다.
     ocr_off(글자 가림 OFF)·unverified·textUnverified·오류·결과 없음·엔진 없음은 모두 'unverified' 로 센다. */
  function addMaskInfo(acc, m) {
    if (!m) { acc.unverified = (acc.unverified || 0) + 1; return; }
    if (m.masked || m.count) acc.masked++;
    acc.regions += m.count || 0;
    acc.faces += m.faces || 0;
    acc.text += m.text || 0;
    acc.kept += m.keptCount || 0;
    acc.engine = acc.engine || m.engine || '';
    if (maskResultState(m) === 'ok') acc.verified = (acc.verified || 0) + 1;
    else acc.unverified = (acc.unverified || 0) + 1;
    if (m.error === 'ocr_unavailable') acc.error = 'ocr_unavailable';
    else if (m.error && m.error !== 'ocr_off' && !acc.error) acc.error = m.error;
    else if (m.error === 'ocr_off' && !acc.error) acc.error = 'ocr_off';
  }

  /* 업그레이드 문서 이미지 전장(최대 5장)을 가린다. 결과는 목록 썸네일에 그대로 보인다. */
  async function maskUpDocImages() {
    var list = state.upDocImages || [];
    var info = { total: list.length, masked: 0, regions: 0, faces: 0, text: 0, kept: 0, engine: '', error: '', off: false, changed: false, verified: 0, unverified: 0 };
    if (!list.length) return info;
    var r = redact();
    if (!r || !r.maskDocDataUrl) {
      info.error = 'no_engine'; info.unverified = list.length;
      list.forEach(function (p) { if (p) p.maskState = 'unverified'; });
      return info;
    }
    if (!redactOn() && !r.isPersonOn() && !r.isTextOn()) {
      /* 가림을 모두 끄면 사용자가 고른 대로 원본을 보낸다 — 미리 가려 둔 사본을 원본으로 되돌린다 */
      info.off = true;
      info.unverified = list.length;
      list.forEach(function (p) {
        if (p) p.maskState = 'unverified';
        if (!p || !p.origB64) return;
        p.b64 = p.origB64;
        p.dataUrl = p.origDataUrl;
        p.w = p.origW || p.w;
        p.h = p.origH || p.h;
        p.sizeKB = Math.round(p.origB64.length * 0.75 / 1024);
        p.mask = null;
        info.changed = true;
      });
      if (info.changed) paintUpgrade();
      return info;
    }
    var sig = docMaskSig();
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (!p || !p.b64) { if (p) p.maskState = 'unverified'; info.unverified++; continue; }
      /* 원본은 한 번만 기억해 둔다 — 설정을 바꾸면 원본에서 다시 가린다(모자이크는 되돌릴 수 없다) */
      if (!p.origB64) { p.origB64 = p.b64; p.origDataUrl = p.dataUrl; p.origW = p.w; p.origH = p.h; }
      if (p.mask && p.mask.sig === sig) { p.maskState = maskResultState(p.mask); addMaskInfo(info, p.mask); continue; }
      setUpgStatus('<b>문서 이미지에서 개인정보를 가리는 중입니다…</b> (' + (i + 1) + '/' + list.length + '장) 회사명·부서·이름·전화·얼굴만 덮고 작업내용·위험요인 글자는 남깁니다.', 'busy');
      var out = null;
      try { out = await r.maskDocDataUrl(p.origDataUrl, { w: p.origW, h: p.origH, form: null }); } catch (e) { out = null; }
      if (!out) { p.maskState = 'unverified'; info.error = info.error || 'mask_failed'; addMaskInfo(info, null); continue; }
      out.sig = sig;
      p.mask = out;
      p.maskState = maskResultState(out);
      if (out.masked && out.b64) {
        p.b64 = out.b64; p.dataUrl = out.dataUrl;
        p.w = out.w || p.w; p.h = out.h || p.h;
        p.sizeKB = Math.round(out.b64.length * 0.75 / 1024);
        info.changed = true;
      }
      addMaskInfo(info, out);
    }
    setUpgStatus('');
    if (info.changed) paintUpgrade();
    return info;
  }

  /* 가림이 꺼졌거나 엔진이 실패했으면 그냥 보내지 않는다 — 명시적 확인을 받는다 */
  function confirmDocImageSend(info){return !(info&&info.total);}

  /* 요청 본문이 너무 커지지 않도록(서버리스 4.5MB 제한) 문서 이미지를 단계적으로 줄인다 */
  async function fitDocImageBudget() {
    var BUDGET = 2500000;   /* base64 글자 수 합 */
    var list = state.upDocImages.map(function(p){return Object.assign({},p);});
    function total() { return list.reduce(function (n, x) { return n + (x.b64 || '').length; }, 0); }
    if (total() <= BUDGET) return {ok:true,images:list};
    var ladders = [[1100, 0.6], [950, 0.5]];
    for (var li = 0; li < ladders.length && total() > BUDGET; li++) {
      for (var i = 0; i < list.length && total() > BUDGET; i++) {
        try {
          var img = await loadDataUrlImage(list[i].dataUrl);
          var out = resizeAndEncode(img, ladders[li][0], ladders[li][1]);
          list[i].dataUrl = out.dataUrl;
          list[i].b64 = out.b64;
          list[i].w = out.w;
          list[i].h = out.h;
          list[i].sizeKB = Math.round(out.b64.length * 0.75 / 1024);
        } catch (e) { /* 그 장은 그대로 둔다 */ }
      }
    }
    if (total() > BUDGET) {
      return {ok:false,images:list};
    }
    return {ok:true,images:list};
  }

  /* 2026-12-29 릴리 R3 P0 — 업그레이드 원본 항목 대조용 provenance.
     현재 state.doc 의 위험요소 쌍과 사람이 확인한 기록(evalEdited·defaultFields 등)을 서버로 보낸다.
     (서버가 AI 응답의 provenance 생략·억제·confirmedFields 위조를 원본 defaultFields 와 대조해 막는다. AI로는 전송되지 않는다.)
     [2026-12-29 릴리 R5 P0] 각 항목에 고유 sourceId(p{pi}_t{ti}_r{ri})·phaseName·taskName 을 넣어
     1:1 대조하게 한다. 200개를 넘으면 잘리고 sourceItemsTruncated 로 알린다(서버는 전 쌍 HOLD). */
  var UPGRADE_SOURCE_KEYS = ['freq', 'sev', 'check', 'grade', 'defaultFields', 'defaulted', 'defaultReason', 'scoreSource', 'evalEdited', 'evalIssue', 'evalPending', 'reviewRequired', 'reviewLabel', 'manualScore', 'manualGrade', 'manualBasis', 'manualAt', 'scaleMemo', 'scaleMemoValidated'];
  var upSourceInfo = { total: 0, truncated: false };
  function upgradeSourceItems() {
    var doc = state.doc;
    upSourceInfo = { total: 0, truncated: false };
    if (!doc || !Array.isArray(doc.phases)) return [];
    var out = [];
    doc.phases.forEach(function (ph, pi) {
      var phaseName = trim(String(ph && ph.phase == null ? '' : ph.phase)).slice(0, 80);
      (ph && ph.rows || []).forEach(function (row, ti) {
        if (!row) return;
        var taskName = trim(String(row.task == null ? '' : row.task)).slice(0, 300);
        var pairs = (Array.isArray(row.hazards) && row.hazards.length) ? row.hazards : [row];
        pairs.forEach(function (p, ri) {
          if (!p) return;
          var hz = trim(String(p.hazard == null ? '' : p.hazard));
          var ms = trim(String(p.measure == null ? '' : p.measure));
          if (!hz && !ms) return;
          upSourceInfo.total++;
          if (out.length >= 200) return;
          var it = {
            sourceId: 'p' + pi + '_t' + ti + '_r' + ri,
            hazard: hz.slice(0, 800), measure: ms.slice(0, 600),
            task: taskName.slice(0, 300), phase: phaseName,
            taskName: taskName, phaseName: phaseName
          };
          UPGRADE_SOURCE_KEYS.forEach(function (k) {
            var v = trim(String(p[k] == null ? '' : p[k]));
            if (v) it[k] = v.slice(0, k === 'reviewLabel' || k === 'scaleMemo' || k === 'defaultReason' || k === 'evalPending' ? 400 : 80);
          });
          out.push(it);
        });
      });
    });
    upSourceInfo.truncated = upSourceInfo.total > 200;
    return out;
  }

  async function runUpgrade(opts) {
    if (riskDbGateBlocked()) return;
    if (transitionGate.active) { toast('계정 전환 중에는 업그레이드를 실행할 수 없습니다. 잠시 후 다시 시도해 주세요.', 'warn'); return; }
    if (state.busyUpgrade) return;
    if (byokBlockInfo()) { setUpgStatus('<b>AI 요청을 잠시 막았습니다.</b> ' + esc(byokBlockNotice()), 'warn'); return; }
    var skipImages = !!(opts && opts.skipImages);
    var raw = upgText();
    if (raw.length < 40 && (!state.upDocImages.length || skipImages)) {
      setUpgStatus('<b>분석할 기존 문서가 없습니다.</b> 기존 JSA 문서·사진을 ①에 올리거나 ② 칸에 원문을 붙여넣어 주세요. (원문 40자 이상 또는 문서 사진 1장)', 'err');
      toast('기존 JSA 문서·사진을 올리거나 원문을 붙여넣어 주세요.', 'err');
      return;
    }
    if (state.doc && state.edited && !window.confirm('③ 검토·편집에 직접 수정한 내용이 있습니다.\n기존 JSA 업그레이드를 실행하면 그 내용이 새 초안으로 바뀝니다.\n계속할까요?')) return;

    var level = state.detailLevel;
    var text = raw;
    if (text.length > CFG.maxUpgradeTextChars) text = text.slice(0, CFG.maxUpgradeTextChars);

    state.busyUpgrade = true;
    var upToken = ++state.upReqGen;
    var upEpoch = state.docEpoch;
    var upCtl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    state.upAbortCtl = upCtl;
    var btn = $('btnUpgrade'), label = $('btnUpgradeText');
    if (btn) btn.disabled = true;
    if (label) label.textContent = '가림·준비 중…';
    try {
      var meta = readForm();
      /* 문서 이미지·현장 사진도 보내기 전에 브라우저에서 가린다(P0-2) — 개인정보 글자 + 얼굴 */
      var docMask = skipImages ? { total: 0, masked: 0, regions: 0, faces: 0, error: '', off: false } : await maskUpDocImages();
      if (upToken !== state.upReqGen || upEpoch !== state.docEpoch) return;
      if (label) label.textContent = '진단·개선 중…';
      var docImages = skipImages ? [] : state.upDocImages.map(function (p) {
        return { name: p.name, mimeType: 'image/jpeg', data: p.b64, page: p.page || 0 };
      });
      var photos = skipImages ? [] : state.upPhotos.map(function (p) { return { name: p.name, mimeType: p.mimeType, data: p.b64 }; });

      /* SEC-06 FOLLOW-UP R2 — 문서 이미지·현장 사진도 전송 직전 확인. 이미지별 보수적 상태(maskState)로 집계하고,
         동의 시점의 이미지 묶음·내용 해시·가림 상태·공급자 경로·계정을 고정한다. 취소·변경 시 전송하지 않는다. */
      var upgImgList = [];
      if (!skipImages) {
        /* R4 — 장별 상태는 confirmImageSend 가 원본 사진·문서 이미지에서 직접 판정한다(서명 포함). */
        state.upDocImages.forEach(function (p) { upgImgList.push(p); });
        state.upPhotos.forEach(function (p) { upgImgList.push(p); });
      }
      var upgSnap = upgImgList.length ? imageSendSnapshot(state.upDocImages.concat(state.upPhotos)) : null;
      var upgAcct0 = accountToken();
      var upgRoute0 = selectedRouteInfo();
      if (upgImgList.length && !confirmImageSend('기존 JSA 진단·개선', upgImgList)) {
        setUpgStatus('<b>이미지 전송을 취소했습니다.</b> 문서 이미지·현장 사진은 전송하지 않았습니다. ' +
          (raw.length >= 40
            ? '<button type="button" onclick="window.JSA && JSA.retryUpgradeTextOnly && JSA.retryUpgradeTextOnly()" class="ml-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11.5px]">이미지 빼고 원문만으로 진단</button>'
            : '② 칸에 기존 문서 원문을 붙여넣으면 이미지 없이 텍스트만으로 진단할 수 있습니다.'), 'warn');
        toast('이미지 전송을 취소했습니다 — 이미지는 전송하지 않았습니다.', 'warn');
        return;
      }

      setUpgStatus('<b>' + MODES[level].icon + ' ' + MODES[level].name + '로 기존 문서를 진단하고 개선 초안을 만듭니다.</b> ' +
        (text.length ? '원문 ' + text.length.toLocaleString() + '자' : '원문 없이') +
        (docImages.length ? ' · 문서 이미지 ' + docImages.length + '장' + (docMask.masked ? ' (가림 ' + docMask.regions.toLocaleString() + '곳)' : '') : '') +
        (photos.length ? ' · 현장 사진 ' + photos.length + '장' : '') +
        '을 분석합니다. 보통 10~40초 걸립니다. 화면을 닫지 마세요.');

      /* 기존 문서 원문·파일명도 전송 전에 가린다(사업장·부서·작업책임자 표식 포함) */
      var upText = maskFreeTextForSend(text, meta);
      var upMeta = maskMetaForSend({ docTitle: meta.taskName, process: meta.process, equipment: meta.equipment, site: meta.site });
      var restoreMap = Object.assign({}, upText.map || {}, upMeta.map || {});
      var upPhotos = photos.map(function (p) { return { name: maskNameForSend(p.name), mimeType: p.mimeType, data: p.data }; });
      var upDocs = docImages.map(function (p) { return { name: maskNameForSend(p.name), mimeType: p.mimeType, data: p.data, page: p.page || 0 }; });
      var upMasked = photos.filter(function (p) { return (p.regions || []).length; }).length;
      /* 업그레이드 요청 시작 시점: 전송 payload 와 같은 순간의 불변 경로 스냅샷 */
      var upKp = keyPayload();
      var upRoute = routeSnapshot(upKp);
      /* R2 — 동의 시점과 이미지 내용·가림 상태·경로·계정이 다르면 전송을 중단한다 */
      if (upgSnap) {
        if (!imageSendSnapshotSame(upgSnap, state.upDocImages.concat(state.upPhotos))) {
          setUpgStatus('<b>전송 동의 후 문서 이미지·현장 사진이 바뀌어 전송을 중단했습니다.</b> 이미지는 전송하지 않았습니다. 바뀐 내용으로 다시 실행해 주세요.', 'warn');
          toast('동의 후 이미지가 바뀌어 전송을 중단했습니다.', 'warn');
          return;
        }
        if (!accountStillValid(upgAcct0)) {
          setUpgStatus('<b>전송 동의 후 계정이 바뀌어 전송을 중단했습니다.</b> 이미지는 전송하지 않았습니다. 다시 시도해 주세요.', 'warn');
          toast('동의 후 계정이 바뀌어 전송을 중단했습니다.', 'warn');
          return;
        }
        if (!routeSnapshotSame(upgRoute0, upRoute)) {
          setUpgStatus('<b>전송 동의 후 AI 경로가 바뀌어 전송을 중단했습니다.</b> 이미지는 전송하지 않았습니다. 바뀐 경로로 다시 동의해 주세요.', 'warn');
          toast('동의 후 AI 경로가 바뀌어 전송을 중단했습니다.', 'warn');
          return;
        }
      }
      /* [2026-12-29 릴리 R6 P0] 이번 요청에 보내는 원본 항목 스냅샷 — 응답의 역방향 커버리지 대조 기준 */
      var upSrcSent = upgradeSourceItems();
      var upSrcTotal = upSourceInfo.total;
      var upSrcTrunc = !!upSourceInfo.truncated;
      var upImgConsent = imageConsentOf(docImages.concat(photos).filter(function (p) { return p && p.data; }));
      var res = await fetch(CFG.upgradeApi, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        body: JSON.stringify(Object.assign({
          detailLevel: level,
          text: upText.text,
          docImages: upDocs,
          photos: upPhotos,
          meta: upMeta.meta,
          redaction: docImageNote(redactionNote([upText, upMeta], upMasked), docMask),
          /* Q34-03 — 업그레이드 경로도 일반·영상·일괄과 같은 평가 기준(eval)을 함께 보낸다 */
          eval: (window.JSAEval && window.JSAEval.payload) ? window.JSAEval.payload() : null,
          /* 릴리 R3 P0 — 원본 항목 provenance 대조용(서버 대조 전용, AI 미전송) */
          sourceItems: upSrcSent,
          /* 릴리 R5 P0 — 원본이 200개를 넘어 잘렸는지(서버는 전 쌍 HOLD) */
          sourceItemsTotal: upSrcTotal,
          sourceItemsTruncated: upSrcTrunc ? true : undefined
        }, upImgConsent ? { imageConsent: upImgConsent } : {}, upKp)),
        signal: upCtl ? upCtl.signal : undefined
      });
      var data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      if (upToken !== state.upReqGen || upEpoch !== state.docEpoch) return;
      if (!data) throw new Error('서버 응답을 해석하지 못했습니다. (HTTP ' + res.status + ')');

      if (data.ok && data.result) {
        applyUpgrade(restoreResult(data.result, restoreMap), data, { textOnly: skipImages, imagesSent: docImages.length + photos.length, sourceItems: upSrcSent, sourceItemsTruncated: upSrcTrunc });
        var items = (data.result.upgraded.items || []).reduce(function (n, p) { return n + ((p.rows || []).length); }, 0);
        var got = data.detailLevel === 'detailed' ? MODES.detailed : MODES.simple;
        var doneHtml = '<b>' + (data.usedUserKey ? '🔑 ' + esc(keyLabel(data.provider)) + '로 ' : '') + got.icon + ' ' + got.name + ' 진단·개선 완료</b>' +
          ' · 개선 항목 ' + items + '행 · Flow ' + (data.result.upgraded.flowSteps || []).length + '단계 · 모델 <span class="mono">' + esc(data.model || '') + '</span> · ' +
          (Math.round((data.ms || 0) / 100) / 10) + '초' +
          (skipImages || (docImages.length + photos.length) === 0 ? ' · <b>텍스트 기반 진단(사진·문서 이미지 제외)</b>' : '') +
          (docMask.masked ? ' · <b>문서 이미지 ' + docMask.masked + '장 가림(' + docMask.regions.toLocaleString() + '곳' + (docMask.faces ? ' · 얼굴 ' + docMask.faces : '') + ')</b>' : '') +
          '<br>진단 리포트를 아래에 정리했고, 개선 초안은 <b>③ 검토·편집</b>에 넣었습니다. 원문과 대조해 확인한 뒤 「검토 완료」를 체크하세요.';
        if (data.userKeyWarning) {
          doneHtml += '<div data-ai-user-key-warning="1" class="mt-2 rounded-lg bg-amber-100 border border-amber-300 px-2.5 py-2 text-[11.5px] leading-relaxed text-amber-900">⚠️ ' + esc(data.userKeyWarning) + '</div>';
        }
        doneHtml += routeStatusHtml(data, { withSource: true, routeInfo: upRoute });
        setUpgStatus(doneHtml, 'ok');
        toast(skipImages ? '원문 텍스트만으로 진단·개선했습니다(이미지 제외).' : (data.usedUserKey ? keyLabel(data.provider) + '로 진단·개선했습니다.' : '기존 JSA 진단·개선이 끝났습니다.'), data.userKeyWarning ? 'warn' : 'ok');
      } else if (data.error === 'privacy_image_blocked') {
        /* SEC-06 — 서버가 이미지 전송을 하드 차단(422). 원문 텍스트만으로 다시 실행하는 대체 흐름을 안내한다. */
        setUpgStatus('<b>문서·현장 이미지는 외부 AI로 보낼 수 없습니다.</b> ' + esc(data.message || '') +
          '<div class="mt-2 flex flex-wrap items-center gap-2">' +
          (text.length >= 40 ? '<button type="button" onclick="window.JSA && JSA.retryUpgradeTextOnly && JSA.retryUpgradeTextOnly()" class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11.5px]">이미지 빼고 원문만으로 진단</button>' : '<span class="text-[11px]">② 칸에 기존 문서 원문을 붙여넣으면 텍스트만으로 진단할 수 있습니다.</span>') +
          '</div>', 'warn');
        toast('앱 서버가 외부 AI 이미지 전송을 차단했습니다 — 원문만으로 다시 시도할 수 있습니다.', 'warn');
      } else if (data.error === 'privacy_blocked') {
        var uplbl = privacyCodeLabels(data);
        setUpgStatus('<b>개인정보가 있어 외부 AI로 보내지 않았습니다.</b> ' + esc(data.message || '') +
          (uplbl ? '<div class="mt-1 text-[11px]">감지 유형: ' + esc(uplbl) + '</div>' : '') +
          '<br>해당 내용을 지우거나 「전송 전 민감정보 가림」을 켠 뒤 다시 실행해 주세요.', 'err');
        toast('개인정보 감지 — 전송하지 않았습니다.', 'err');
      } else if (data.error === 'user_key_failed') {
        setUpgStatus('<b>🔑 ' + esc(keyLabel(data.provider)) + '로 분석하지 못했습니다.</b> ' + esc(data.message || '') +
          (data.detail ? '<div class="mt-1 text-[11px] opacity-70">(' + esc(data.detail) + ')</div>' : '') +
          failureDetailHtml(data, { routeInfo: upRoute }) +
          '<div class="mt-2"><button type="button" onclick="window.HSEBYOK && window.HSEBYOK.open()" class="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-bold text-[11.5px]">🔑 내 AI 키 설정 열기</button></div>', 'err');
        toast('🔑 내 키로 분석하지 못했습니다. 키를 확인해 주세요.', 'err');
      } else {
        setUpgStatus('<b>진단·개선을 받지 못했습니다.</b> ' + esc(data.message || '') +
          (data.detail ? '<br><span class="text-[11px] opacity-70">(' + esc(data.detail) + ')</span>' : '') +
          failureDetailHtml(data, { routeInfo: upRoute }) +
          '<br>잠시 뒤 다시 실행하거나, ③ 검토·편집에서 직접 입력해 주세요.', 'err');
        toast('기존 JSA 진단·개선 실패', 'err');
      }
    } catch (err) {
      if (err && (err.name === 'AbortError' || upToken !== state.upReqGen || upEpoch !== state.docEpoch)) return;
      console.error(err);
      setUpgStatus('<b>요청이 실패했습니다.</b> ' + esc(err && err.message ? err.message : '') +
        '<br>편집 중이던 내용은 그대로 두었습니다. 네트워크 상태를 확인한 뒤 다시 실행해 주세요.', 'err');
      toast('요청 실패 — 편집 내용은 보존했습니다. 다시 시도해 주세요.', 'err');
    } finally {
      if (upToken === state.upReqGen) {
        state.busyUpgrade = false;
        state.upAbortCtl = null;
        if (btn) btn.disabled = false;
        if (label) label.textContent = '기존 JSA 진단·개선 실행';
        paintUpgrade();
      }
    }
  }

  function initUpgrade() {
    var fi = $('upgFileInput');
    var dz = $('upgDropZone');
    if (!dz || !fi) return;
    dz.addEventListener('click', function () { fi.click(); });
    dz.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
    dz.setAttribute('tabindex', '0');
    dz.setAttribute('role', 'button');
    fi.addEventListener('change', function () {
      var upFiles = takeInputFiles(fi);
      if (upFiles.length) runAttach(function (job) { return addUpgradeFiles(upFiles, { job: job }); }, { purpose: 'upgrade-file', detail: upFiles.map(function (f) { return f.name; }).join(',') });
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('border-amber-500', 'bg-amber-50'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('border-amber-500', 'bg-amber-50'); });
    });
    dz.addEventListener('drop', function (e) {
      var upFiles = Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || []);
      if (upFiles.length) runAttach(function (job) { return addUpgradeFiles(upFiles, { job: job }); }, { purpose: 'upgrade-file-drop', detail: upFiles.map(function (f) { return f.name; }).join(',') });
    });

    var paste = $('upgPaste');
    if (paste) {
      var afterPaste = debounce(paintUpgrade, 200);
      paste.addEventListener('input', function () { invalidateUpgradeResult('text_changed'); afterPaste(); });
    }

    var toggle = $('upgToggle');
    if (toggle) {
      toggle.addEventListener('click', function () {
        var pre = $('upgPreview');
        var lbl = $('upgToggleText');
        if (!pre) return;
        var opening = pre.classList.contains('hidden');
        pre.classList.toggle('hidden', !opening);
        if (lbl) lbl.textContent = opening ? '접기' : '펼치기';
      });
    }

    /* 사진(선택 · 최대 3장) */
    var pz = $('upgPhotoZone'), pi = $('upgPhotoInput');
    if (pz && pi) {
      pz.addEventListener('click', function () { pi.click(); });
      pz.setAttribute('tabindex', '0');
      pz.setAttribute('role', 'button');
      pi.addEventListener('change', function () {
        var pf = takeInputFiles(pi);
        if (pf.length) runAttach(function (job) { return addFiles(pf, { job: job, list: state.upPhotos, max: CFG.maxUpgradePhotos, done: renderUpPhotos, target: 'upPhoto', purpose: 'upPhoto' }); }, { purpose: 'upPhoto', detail: pf.map(function (f) { return f.name; }).join(',') });
      });
      ['dragenter', 'dragover'].forEach(function (ev) {
        pz.addEventListener(ev, function (e) { e.preventDefault(); pz.classList.add('border-amber-500', 'bg-amber-50'); });
      });
      ['dragleave', 'drop'].forEach(function (ev) {
        pz.addEventListener(ev, function (e) { e.preventDefault(); pz.classList.remove('border-amber-500', 'bg-amber-50'); });
      });
      pz.addEventListener('drop', function (e) {
        var pf = Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || []);
        if (pf.length) runAttach(function (job) { return addFiles(pf, { job: job, list: state.upPhotos, max: CFG.maxUpgradePhotos, done: renderUpPhotos, target: 'upPhoto', purpose: 'upPhoto-drop' }); }, { purpose: 'upPhoto-drop', detail: pf.map(function (f) { return f.name; }).join(',') });
      });
    }

    document.querySelectorAll('#upgModeSelect [data-mode]').forEach(function (b) {
      b.addEventListener('click', function () { setMode(b.getAttribute('data-mode')); });
    });
    var run = $('btnUpgrade');
    if (run) run.addEventListener('click', runUpgrade);
    var rep = $('btnUpgReport');
    if (rep) {
      rep.addEventListener('click', function () {
        setView('upgrade');
        var sec = $('upgReport');
        if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }

    /* 🔑 내 AI 키(BYOK) 바 — 새 화면의 자리에 같은 모듈을 붙인다 */
    if (window.HSEBYOK && window.HSEBYOK.mount) {
      try { window.HSEBYOK.mount($('upgByokBar'), { variant: 'bar' }); } catch (e) { /* ignore */ }
    }
  }

  /* ================================================ 8-9) 새로 작성(완전 초기화)
     제보(2026-12-16): JSA를 하나 만든 뒤 다른 JSA를 새로 쓰려면 새로고침하는 수밖에 없었다.
     → 「새로 작성」 하나로 화면·JS 상태·사진·AI 초안·검토 체크·승인 상태·저장 패널을
       모두 비우고 새 문서번호로 시작한다(저장해 둔 문서는 「과거 JSA 조회」에 그대로 남는다).
     지우는 것: ① 입력칸 ② 사진·영상 프레임(가림 편집 포함) ③ AI 초안·Flow·분석표
       ④ 검토 완료 체크(두 곳)·Excel/PDF 잠금 ⑤ 저장·출력 패널 ⑥ 다건 목록·업그레이드 문서
       ⑦ 미리보기(확대 배율 포함) ⑧ 승인 상태(승인 바·양식 띠)
     남기는 것: 저장한 문서 목록 · 작성 모드 · 가림 설정 · AI 키 · 올려 둔 내 양식 */
  async function beginNewDoc() {
    if (state.batch && state.batch.running) {
      toast('여러 건을 만드는 중입니다. 「중지」를 누른 뒤 새로 작성해 주세요.', 'warn');
      return;
    }
    var hasVideo = !!(window.JSAP45 && window.JSAP45.__state && window.JSAP45.__state.file);
    var hasWork = !!(hasVideo || state.doc || state.current || state.photos.length || (state.batch.items || []).length ||
      isDirty() ||
      trim($('fTaskName') ? $('fTaskName').value : '') || trim($('fSummary') ? $('fSummary').value : ''));
    if (hasWork && !window.confirm('지금 작성 중인 JSA 내용을 모두 비우고 새로 시작할까요?\n\n' +
      '· 작업정보·사진·AI 초안·검토 완료 체크가 모두 비워집니다\n' +
      '· 저장해 둔 문서는 「과거 JSA」에 그대로 남습니다')) return;

    /* 진행 중이던 분석은 취소하고, 이전 세대의 늦은 응답이 새 문서에 붙지 않게 한다 */
    invalidateAnalysis('');
    textOcrCancel('new_doc');
    /* 진행 중 upgrade 요청 취소·세대 갱신 — 늦은 응답이 새 문서에 붙지 않게 */
    state.upReqGen++;
    if (state.upAbortCtl && state.upAbortCtl.abort) { try { state.upAbortCtl.abort(); } catch (e) { /* ignore */ } }
    state.upAbortCtl = null;
    state.busyUpgrade = false;
    state.docEpoch++;
    if (window.JSAP45 && window.JSAP45.resetVideoPanel) window.JSAP45.resetVideoPanel();
    state.saveKey = null;
    state.saveAttempt = null;
    state.saveConflict = null;
    hideSaveConflict();
    state.dirty = false;
    state.attachFailures = [];
    state.attachNotes = [];
    renderAttachFailures();
    setAttachStatus('');
    setStatus('');

    /* ① 사진·가림 */
    state.photos = [];
    renderPhotos();
    renderPhotoRefs([]);
    /* ② 문서·AI 상태 */
    state.doc = null; state.ai = null; state.appliedLevel = null; state.edited = false;
    state.current = null; state.reference = null; state.riskDbRef = null; state.mediaRefs = []; state.saveMode = 'insert';
    /* ③ 다건 목록 · 업그레이드 문서 */
    try { disarmPrintRoot(); } catch (e) { /* ignore */ }
    invalidateBatchPending();
    state.batch.items = []; state.batch.files = []; state.batch.active = -1; state.batch.origin = '';
    if ($('batchPaste')) $('batchPaste').value = '';
    if ($('batchStatus')) { $('batchStatus').classList.add('hidden'); $('batchStatus').innerHTML = ''; }
    renderBatchFiles(); renderBatchTasks(); renderBatchResults();
    state.upFiles = []; state.upDocImages = []; state.upPhotos = []; state.upgrade = null;
    clearUpgradeReportDom();
    if ($('upgPaste')) $('upgPaste').value = '';
    if ($('upgStatus')) { $('upgStatus').classList.add('hidden'); $('upgStatus').innerHTML = ''; }
    try { paintUpgrade(); } catch (e) { /* 업그레이드 화면이 없어도 초기화는 계속한다 */ }
    /* ④ 입력칸 */
    fillForm({});
    if ($('fDate')) $('fDate').value = todayISO();
    if ($('fRev')) $('fRev').value = '0';
    if ($('fDocNo')) $('fDocNo').value = '';
    /* ⑤ 검토·출력 */
    if ($('chkReviewed')) $('chkReviewed').checked = false;

    try { closeOutPanel(); } catch (e) { /* 출력 패널이 없을 때 */ }
    if ($('secResult')) $('secResult').classList.add('hidden');
    if ($('savePanel')) $('savePanel').classList.add('hidden');
    /* ⑥ 편집기·미리보기 */
    renderNotes(); renderFlow(); renderPhases();
    if ($('previewInner')) $('previewInner').innerHTML = '';
    paintSaveState(); paintRefBanner(); paintUpgradeBanner(); paintRiskDbBanner(); paintMode(); syncOutputButtons();
    /* ⑦ 새 문서번호 */
    await issueDocNo(true);
    /* ⑧ 다른 모듈(미리보기 확대 배율·승인 띠·승인 바)에 알린다 */
    try { window.dispatchEvent(new CustomEvent('jsa:new-doc')); } catch (e) { /* ignore */ }
    try { window.dispatchEvent(new CustomEvent('jsa:doc-changed')); } catch (e) { /* ignore */ }
    setView('new');
    var sec = $('quickStart') || $('secPhoto');
    if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if ($('fTaskName')) { try { $('fTaskName').focus(); } catch (e) { /* ignore */ } }
    toast('새 JSA를 시작합니다 — 작업명과 사진·영상을 넣어 주세요.', 'ok');
  }

  /* ================================================================= 9) 초기화 */
  /* 다른 모듈(js/jsa-preview.js · js/jsa-formfit.js)이 쓰는 공개 API */
  JSA.metaInputs = META_INPUTS;
  JSA.raLines = function (meta) { return raLines(meta); };
  JSA.raRetentionDue = raRetentionDue;
  JSA.raDateValid = raDateValid;
  JSA.raMetaKeys = RA_META_KEYS.slice();
  JSA.syncRow = function (row) { return ensureRow(row); };
  JSA.markEdited = function () { return markEdited(); };
  JSA.renderFlow = function () { return renderFlow(); };
  JSA.renderPhases = function () { return renderPhases(); };
  JSA.renderPreview = function () { return renderPreview(); };
  JSA.beginNewDoc = function () { return beginNewDoc(); };
  JSA.issueDocNo = function (silent) { return issueDocNo(silent); };
  JSA.ensureExcelJS = function () { return ensureExcelJS(); };
  /* 평가표(js/jsa-eval.js)의 「이 기준으로 다시 생성」이 같은 분석 경로를 쓴다 */
  JSA.analyze = function (opts) { return analyze(opts); };
  JSA.setView = function (v) { return setView(v); };
  JSA.showExistingSub = function (v) { return showExistingSub(v); };
  JSA.canUseAdmin = canUseAdmin;
  JSA.paintAdminEntry = paintAdminEntry;
  JSA.retryAnalyze = function () { return analyze(Object.assign({}, lastAnalyzeOpts || {}, { confirmed: true })); };
  JSA.cancelAnalyze = cancelAnalyze;
  JSA.replacePhoto = function (uid, file) { return replacePhoto(uid, file); };
  JSA.addFiles = function (files, opts) { return addFiles(files, opts); };

  function init() {
    if (!$('fDate')) return;
    $('fDate').value = todayISO();
    $('fDocNo').placeholder = autoDocNo();
    /* HSE-INITIAL-STATE-UX-01 — 확인 전에는 중립 확인 셸(저장소 확인 중 · 로그인/게스트 문구를 확정하지 않는다) */
    paintStorage();
    document.addEventListener('click', function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest('[data-jsa-retry],[data-jsa-auth-retry]') : null;
      if (!t) return;
      ev.preventDefault();
      if (t.hasAttribute('data-jsa-auth-retry')) {
        try { if (window.HSEAuth && typeof HSEAuth.retry === 'function') HSEAuth.retry(); } catch (e) { /* ignore */ }
        refreshSession().then(function () { return loadDocs(); }).then(function () {
          renderHistory(); paintReco(); renderSimilar(); paintStorage(); paintAdminEntry(); paintSaveState();
        }).catch(function () { renderHistory(); paintStorage(); });
      } else {
        state.docsLoaded = false; state.docsError = false;
        renderHistory();
        loadDocs().then(function () {
          renderHistory(); paintReco(); renderSimilar(); paintStorage(); toast('목록을 새로 고쳤습니다.', 'ok');
        }).catch(function () { state.docsLoading = false; state.docsError = true; renderHistory(); });
      }
    });

    /* 작성 모드(간단/상세) — 지난 선택을 기억한다 */
    state.detailLevel = loadMode();
    document.querySelectorAll('#modeSelect [data-mode]').forEach(function (b) {
      b.addEventListener('click', function () { setMode(b.getAttribute('data-mode')); });
    });
    var regenBtn = $('btnRegen');
    if (regenBtn) regenBtn.addEventListener('click', regenerate);

    /* 사진 업로드 */
    var dz = $('dropZone'), fi = $('fileInput');
    dz.addEventListener('click', function () { fi.click(); });
    dz.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
    dz.setAttribute('tabindex', '0');
    dz.setAttribute('role', 'button');
    fi.addEventListener('change', function () {
      var files = takeInputFiles(fi);
      if (files.length) runAttach(function (job) { return addFiles(files, { job: job, purpose: 'photo' }); }, { purpose: 'photo', detail: files.map(function (f) { return f.name; }).join(',') });
    });
    /* 선택한 사진 하나만 교체 */
    var repInp = $('photoReplaceInput');
    if (repInp) repInp.addEventListener('change', function () {
      var uid = repInp.getAttribute('data-target-uid') || '';
      var files = takeInputFiles(repInp);
      repInp.removeAttribute('data-target-uid');
      if (uid && files[0]) runAttach(function (job) { return replacePhoto(uid, files[0], job); }, { purpose: 'replace', detail: files[0].name || '' });
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('border-amber-500', 'bg-amber-50'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('border-amber-500', 'bg-amber-50'); });
    });
    dz.addEventListener('drop', function (e) {
      var files = Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || []);
      if (files.length) runAttach(function (job) { return addFiles(files, { job: job, purpose: 'photo-drop' }); }, { purpose: 'photo-drop', detail: files.map(function (f) { return f.name; }).join(',') });
    });

    $('btnAnalyze').addEventListener('click', analyze);
    if ($('btnCancelAnalyze')) $('btnCancelAnalyze').addEventListener('click', cancelAnalyze);
    /* 분석 상태의 「다시 시도」 버튼(위임) */
    var stBox = $('analyzeStatus');
    if (stBox) stBox.addEventListener('click', function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-analyze-retry]') : null;
      if (!b) return;
      analyze(Object.assign({}, lastAnalyzeOpts || {}, { confirmed: true }));
    });
    /* 첨부 오류 목록의 「다시 시도」/「지우기」 (위임) */
    document.addEventListener('click', function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest('[data-attach-retry],[data-attach-dismiss]') : null;
      if (!t) return;
      var id = t.getAttribute('data-attach-retry') || t.getAttribute('data-attach-dismiss');
      var idx = -1;
      (state.attachFailures || []).forEach(function (f, n) { if (f.uid === id) idx = n; });
      var noteIdx = -1;
      (state.attachNotes || []).forEach(function (f, n) { if (f.uid === id) noteIdx = n; });
      if (idx < 0 && noteIdx < 0) return;
      if (t.hasAttribute('data-attach-dismiss')) {
        if (idx >= 0) state.attachFailures.splice(idx, 1);
        if (noteIdx >= 0) state.attachNotes.splice(noteIdx, 1);
        renderAttachFailures();
        return;
      }
      var fail = idx >= 0 ? state.attachFailures[idx] : null;
      if (!fail || !fail.file) return;
      if (fail.epoch != null && fail.epoch !== state.docEpoch) { state.attachFailures.splice(idx, 1); renderAttachFailures(); return; }
      state.attachFailures.splice(idx, 1);
      renderAttachFailures();
      var f = fail.file;
      if (fail.target === 'photo') runAttach(function (job) { return addFiles([f], { job: job, purpose: 'retry-photo' }); }, { purpose: 'retry-photo', detail: f.name || '' });
      else if (fail.target === 'upPhoto') runAttach(function (job) { return addFiles([f], { job: job, list: state.upPhotos, max: CFG.maxUpgradePhotos, done: renderUpPhotos, target: 'upPhoto', purpose: 'retry-upPhoto' }); }, { purpose: 'retry-upPhoto', detail: f.name || '' });
      /* F34-03 — 문서 오류(upDoc)의 재시도가 문서를 사진으로 보내지 않게 파일 종류에 맞는 경로로 보낸다 */
      else if (fail.target === 'upDoc') {
        if (isDocImage(f)) runAttach(function (job) { return addDocImageFiles([f], { job: job }); }, { purpose: 'retry-upDocImage', detail: f.name || '' });
        else runAttach(function (job) { return addUpgradeFiles([f], { job: job }); }, { purpose: 'retry-upDoc', detail: f.name || '' });
      }
    });

    /* 부분 결과 안내의 「상세 버전으로 한 번 더 보완」 (위임) */
    document.addEventListener('click', function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-coverage-supplement]') : null;
      if (!b) return;
      supplementCoverageFromUi();
    });

    /* 새로 작성(완전 초기화) — 상단 버튼과 결과 화면 안의 버튼이 같은 일을 한다 */
    ['btnNewDoc', 'btnNewDoc2'].forEach(function (id) {
      var b = $(id);
      if (b) b.addEventListener('click', function () { beginNewDoc(); });
    });
    /* 저장 패널 — 새 번호 발급 */
    var newNoBtn = $('btnNewNo');
    if (newNoBtn) newNoBtn.addEventListener('click', function () {
      newNoBtn.disabled = true;
      issueDocNo(false).then(function () { newNoBtn.disabled = false; }, function () { newNoBtn.disabled = false; });
    });

    $('btnFlowAdd').addEventListener('click', function () {
      if (!state.doc) state.doc = blankDoc();
      state.doc.flow.push('');
      markEdited();
      renderFlow();
    });
    $('btnRowAdd').addEventListener('click', function () {
      if (!state.doc) state.doc = blankDoc();
      var lastIdx = state.doc.phases.length - 1;
      state.doc.phases[lastIdx].rows.push({ task: '', hazard: '', measure: '', evidence: '' });
      markEdited();
      renderPhases(); schedulePreview();
    });

    $('chkReviewed').addEventListener('change', function(){ if (riskDbGate()) { this.checked = false; toast('미승인 검토 전용 초안입니다 — 다운로드·현장적용이 차단됩니다. 검토·열람만 가능합니다.', 'warn'); } else if (this.checked) { var evG = evalGateActive(state.doc); if (evG && evG.blocked) { this.checked = false; toast(evG.message, 'warn'); flashReviewBox(); } } syncOutputButtons(); if(state.batch.active>=0){batchCaptureActive();renderBatchResults();} });
    /* 인쇄 직전에 한 번 더 인쇄 모드를 걸어 둔다(너무 이른 해제로 빈 페이지가 나오지 않도록) */
    /* R7 P1 — 유효한 인쇄 티켓(현재 계정·문서 세대·문서번호/리비전)일 때만 인쇄 모드를 건다.
       구 #printRoot 내용만으로 켜지 않으며(beforeprint) 인쇄가 끝나면 #printRoot 를 비우고 disarm 한다(afterprint). */
    window.addEventListener('jsa:doc-changed', invalidateStaleOutput);
    /* 창 너비가 바뀌면 편집 카드 입력칸 높이를 다시 맞춘다(글자 줄바꿈이 달라져 잘리지 않게) */
    var _autosizeTimer = 0;
    window.addEventListener('resize', function () {
      clearTimeout(_autosizeTimer);
      _autosizeTimer = setTimeout(function () { autosizeFields($('phaseEditors')); }, 120);
    });
    window.addEventListener('beforeprint', function () {
      if (printTicketValid(printTicket)) document.body.classList.add('print-jsa');
      else {
        document.body.classList.remove('print-jsa');
        if ($('printRoot') && $('printRoot').innerHTML) disarmPrintRoot();
      }
    });
    window.addEventListener('afterprint', function () {
      disarmPrintRoot();
    });
    var chkEv = $('chkEvidence');
    if (chkEv) {
      chkEv.checked = state.showEvidence;
      chkEv.addEventListener('change', function () {
        state.showEvidence = chkEv.checked;
        if (state.doc) renderPreview();
      });
    }
    $('btnXlsx').addEventListener('click', function () { if (riskDbGateBlocked()) return; if (gateReview()) exportXlsx(false); });
    /* 「PDF / 인쇄」는 실제 PDF 파일을 만들어 공유·저장한다(인쇄 창은 보조) */
    $('btnPdf').addEventListener('click', function () { if (riskDbGateBlocked()) return; exportPdf(null); });
    $('btnTemplate').addEventListener('click', function () { exportXlsx(true); });

    /* 출력 결과 패널 — 공유 / 다운로드 / 새 탭 / 인쇄 */
    ['outShare', 'outSave', 'outOpen', 'outPrint', 'outClose'].forEach(function (id) {
      var b = $(id);
      if (!b) return;
      b.addEventListener('click', function () {
        if (id === 'outShare') {
          if (!outPanelValid()) { var why5 = outInvalidMessage(); closeOutPanel(); setOutStatus(why5, 'err'); return; }
          if (!canShareFile(out.blob, out.name)) { downloadOut(); return; }
          var pguard = currentPanelGuard(), pkind = out.kind;
          shareOut(pguard).then(function (st) { if (pguard()) handleShareResult(st, pkind, pguard); }, function (e) {
            console.error(e); if (pguard()) handleShareResult('failed', pkind, pguard);
          });
        }
        else if (id === 'outSave') downloadOut();
        else if (id === 'outOpen') openOut();
        else if (id === 'outPrint') printPanel();
        else closeOutPanel();
      });
    });

    /* 폼 입력 → 미리보기 갱신 + 저장하지 않은 변경 표시 */
    Object.keys(META_INPUTS).forEach(function (k) {
      var el = $(META_INPUTS[k]);
      if (!el) return;
      el.addEventListener('input', function () {
        state.dirty = true;
        if (k === 'raImproveDone') { try { updateRaRetentionUI(); } catch (e) { /* ignore */ } }
        if (state.doc) { state.doc.meta = readForm(); markEdited(); schedulePreview(); }
      });
      el.addEventListener('change', function () {
        state.dirty = true;
        if (k === 'raImproveDone') { try { updateRaRetentionUI(); } catch (e) { /* ignore */ } }
        if (state.doc) { state.doc.meta = readForm(); markEdited(); schedulePreview(); }
      });
    });

    /* 저장하지 않은 내용은 페이지를 떠나기 전에도 명시적 확인 */
    window.addEventListener('beforeunload', function (e) {
      if (!isDirty()) return undefined;
      e.preventDefault();
      e.returnValue = '';
      return '';
    });

    /* 공통 작성 흐름에서는 기본 또는 영상 상세 중 하나의 분석 버튼만 노출한다. */
    document.querySelectorAll('#attachModeSwitch [data-attach-mode]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!window.JSAP45) return;
        var mode = b.getAttribute('data-attach-mode');
        if (mode === 'video') window.JSAP45.showVideoPanel();
        else window.JSAP45.collapseVideoPanel();
      });
    });

    /* 평가표 내보내기 버튼은 평가표 카드가 보일 때만 결과 작업 막대에 나타난다 */
    var erc = $('evalResultCard'), etb = $('evalToolsInBar');
    if (erc && etb) {
      var syncEvalTools = function () {
        /* 표준 「Excel(.xlsx)」·「PDF / 인쇄」 버튼이 평가 방식의 표로 바로 출력하므로 중복 버튼은 숨긴다 */
        etb.classList.add('hidden');
        etb.classList.remove('flex');
      };
      try { new MutationObserver(syncEvalTools).observe(erc, { attributes: true, attributeFilter: ['class'] }); } catch (e) { /* ignore */ }
      syncEvalTools();
    }

    /* 기본 화면의 설명이 충분하므로 자동 팝업으로 입력을 가리지 않는다. */

    paintMode();
    initPhase2();
    initUpgrade();
    initBatch();
    try { paintEvalWording(); } catch (e) { /* ignore */ }
    /* 🔒 전송 전 가림 패널(텍스트 미리보기·금지어·사람 자동 가리기 설정) */
    if (window.JSARedact && window.JSARedact.init) { try { window.JSARedact.init(); } catch (e) { console.error(e); } }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  /* ================================================= 개인 모드(내 작업실) 연동 (2026-12-14)
     작업실의 '내 JSA' 에서 jsa.html?from=workspace&doc=<id> 로 들어오면 그 문서를 바로 연다.
     &pdf=1 이면 편집 화면 대신 그 문서의 PDF를 다시 만든다(작업실의 'PDF 재출력').
     포털로 튕기지 않고 작업실 흐름(← 내 작업실)이 이어진다(shell.js 가 복귀 줄을 그린다). */
  function wsParams() {
    var p = { doc: '', pdf: false };
    try {
      var q = new URLSearchParams(location.search);
      p.doc = q.get('doc') || '';
      p.pdf = q.get('pdf') === '1';
    } catch (e) { }
    return p;
  }
  function openFromWorkspace() {
    var p = wsParams();
    if (!p.doc) return;
    ensureDocsLoaded(true).then(function () {
      var rec = findRec(p.doc);
      if (!rec) {
        toast('이 브라우저·계정에서 해당 JSA를 찾지 못했습니다. 이력에서 골라 주세요.', 'err');
        setView('history');
        return;
      }
      if (p.pdf) { exportRecPdf(rec); return; }
      openRecord(rec);
    });
  }
  window.JSAW = {
    open: function (id) { return ensureDocsLoaded(true).then(function () { var r = findRec(id); if (r) openRecord(r); return !!r; }); },
    pdf: function (id) { return ensureDocsLoaded(true).then(function () { var r = findRec(id); if (r) return exportRecPdf(r); return false; }); },
    list: function () {
      return (state.docs || []).map(function (d) {
        var m = d.meta || {};
        return { id: d.id, docNo: m.docNo, rev: m.rev, title: m.taskName, status: d.status, updatedAt: d.updatedAt };
      });
    }
  };
  if (wsParams().doc) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(openFromWorkspace, 450); });
    else setTimeout(openFromWorkspace, 450);
  }
})();
