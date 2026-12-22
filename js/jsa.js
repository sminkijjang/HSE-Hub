/* ============================================================================
   HSE Insight Hub — AI JSA Management (Phase 1)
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
    maxPhotos: 5,
    maxUpgradePhotos: 3,
    maxUpgradeDocImages: 5,     /* 기존 문서 판독용 사진·스캔 PDF 페이지 이미지 */
    maxUpgradeFiles: 3,
    maxUpgradeTextChars: 40000,
    maxPhotoMB: 20,             /* 원본 파일 상한(브라우저에서 축소) */
    maxVideoMB: 200,            /* 동영상 원본 상한(브라우저 안에서만 읽는다) */
    videoFrames: 0,             /* 0 = 영상 길이에 따라 2~6장 자동 */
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
    read_failed: '파일 읽기 실패', attach_failed: '첨부 실패'
  };
  function setAttachStatus(html, kind) {
    var el = $('attachStatus');
    if (!el) return;
    if (!html) { el.className = 'hidden mt-2.5 rounded-xl border p-3 text-[12px]'; el.innerHTML = ''; return; }
    el.className = 'mt-2.5 rounded-xl border p-3 text-[12px] ' +
      (kind === 'err' ? 'is-err' : kind === 'ok' ? 'is-ok' : kind === 'warn' ? 'is-warn' : 'bg-slate-50 border-slate-200 text-slate-700');
    el.innerHTML = html;
  }
  function addAttachFailure(file, code, message, target) {
    var entry = { uid: makeUid('af'), file: file || null, code: code || 'attach_failed', message: message || '첨부하지 못했습니다.', target: target || 'photo' };
    state.attachFailures.push(entry);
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
    var list = state.attachFailures || [];
    var photoFails = list.filter(function (f) { return f.target === 'photo'; });
    var upBox = $('upgAttachStatus');
    if (upBox) {
      var upFails = list.filter(function (f) { return f.target !== 'photo'; });
      if (!upFails.length) { upBox.className = 'hidden mt-2 rounded-xl border p-3 text-[12px]'; upBox.innerHTML = ''; }
      else {
        upBox.className = 'mt-2 rounded-xl border p-3 text-[12px] is-err';
        upBox.style.background = '#FFF1F2'; upBox.style.borderColor = '#FECDD3'; upBox.style.color = '#9F1239';
        upBox.innerHTML = '<b>첨부 오류</b> — 문서 이미지/사진을 읽지 못한 파일이 있습니다.<div class="jsa-attach-fail-list">' +
          upFails.map(function (f) {
            return '<div class="jsa-attach-fail-row"><span class="chip bg-rose-100 text-rose-800 border border-rose-200">' + esc(ATTACH_CODE_LABEL[f.code] || f.code) + '</span>' +
              '<span class="min-w-0 flex-1 break-words">' + esc((f.file && f.file.name) || '') + ' — ' + esc(f.message) + '</span>' +
              (f.file ? '<button type="button" data-attach-retry="' + esc(f.uid) + '" class="px-2 py-1 rounded-lg bg-white border border-rose-300 text-rose-700 font-bold text-[11px]">다시 시도</button>' : '') +
              '<button type="button" data-attach-dismiss="' + esc(f.uid) + '" class="px-2 py-1 rounded-lg bg-white border border-slate-300 text-slate-600 font-bold text-[11px]">지우기</button></div>';
          }).join('') + '</div>';
      }
    }
    if (!photoFails.length) { setAttachStatus(''); return; }
    var rows = photoFails.map(function (f) {
      return '<div class="jsa-attach-fail-row"><span class="chip bg-rose-100 text-rose-800 border border-rose-200">첨부 오류 · ' + esc(ATTACH_CODE_LABEL[f.code] || f.code) + '</span>' +
        '<span class="min-w-0 flex-1 break-words">' + esc((f.file && f.file.name) || '') + ' — ' + esc(f.message) + '</span>' +
        (f.file ? '<button type="button" data-attach-retry="' + esc(f.uid) + '" class="px-2 py-1 rounded-lg bg-white border border-rose-300 text-rose-700 font-bold text-[11px]">다시 시도</button>' : '') +
        '<button type="button" data-attach-dismiss="' + esc(f.uid) + '" class="px-2 py-1 rounded-lg bg-white border border-slate-300 text-slate-600 font-bold text-[11px]">지우기</button></div>';
    }).join('');
    setAttachStatus('<b>첨부하지 못한 파일이 있습니다.</b> <span class="text-[11px]">(첨부 오류 — 저장·문서번호 충돌과 별개입니다. 원인을 고친 뒤 「다시 시도」하거나 다른 파일을 골라 주세요.)</span><div class="jsa-attach-fail-list">' + rows + '</div>', 'err');
  }

  /* 입력의 FileList 를 배열로 복사한 뒤 곧바로 input.value 를 비운다(iOS Safari 같은 사진 재선택 대비) */
  function takeInputFiles(input) {
    var arr = Array.prototype.slice.call((input && input.files) || []);
    try { if (input) input.value = ''; } catch (e) { /* ignore */ }
    return arr;
  }
  /* 첨부 처리는 직렬 큐로 — 연속 촬영·선택, 영상 두 개 동시 선택이 섞이지 않게 한다 */
  function runAttach(fn) {
    if (!state.attachQueue) state.attachQueue = Promise.resolve();
    state.attachQueue = state.attachQueue.then(fn, fn);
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
    attachFailures: [],      /* {uid, file, code, message, target} — 첨부 오류를 따로 모아 보여 준다 */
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
    current: null,           /* 지금 편집 중인 저장 문서(없으면 미저장) */
    reference: null,         /* 참고·복제 원본 정보 {sourceId, docNo, rev} */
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
      files: []              /* 목록 파일에서 뽑은 원문 [{name, chars, text}] */
    }
  };
  JSA.state = state;
  JSA.readForm = function () { return readForm(); };
  JSA.toast = function (msg, kind) { toast(msg, kind); };
  /* SEC-06 — 사진 없이 가려진 작업정보·텍스트만으로 다시 분석(서버의 이미지 전송 차단에 대한 대체 흐름) */
  JSA.retryTextOnly = function () { return analyze({ textOnly: true }); };
  JSA.retryUpgradeTextOnly = function () { return runUpgrade({ skipImages: true }); };

  /* ------------------------------------- 전송 전 민감정보 가림 (js/jsa-redact.js)
     AI 로 보내는 사본에만 적용한다 — 화면·PDF·저장 문서의 값은 원본 그대로다. */
  function redact() { return window.JSARedact || null; }
  function redactOn() { var r = redact(); return !!(r && r.isOn && r.isOn()); }
  /* 2026-12-21 제품 결정(사진·영상 유지): 브라우저 가림은 기존처럼 동작한다.
     가림 엔진이 없거나 가림 설정이 꺼져 있어도 분석·업로드를 막지 않는다.
     서버 텍스트 가드(SEC-06)가 실제로 전송되는 텍스트에서 민감정보를 2차 검출한다. */
  function maskMetaForSend(meta) {
    var r = redact();
    if (!r || !r.isOn()) return { meta: meta, total: 0, hits: {} };
    try { return r.maskMeta(meta); } catch (e) { console.error(e); return { meta: meta, total: 0, hits: {} }; }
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
     화면·저장용 이름·표시 문자열(p.ts, 예: '00분03초')은 그대로 두고, 요청의 frameTimestamps 만
     서버 계약인 숫자 초(0 이상 86400 이하)로 보낸다. 영상에서 뽑은 실제 시각 p.t(초)가 있으면 그것을 우선한다. */
  function stampSeconds(p) {
    if (!p) return null;
    if (typeof p.t === 'number' && isFinite(p.t) && p.t >= 0 && p.t <= 86400) return Math.round(p.t * 1000) / 1000;
    var s = String(p.ts == null ? '' : p.ts);
    var m = /^(\d{2,5})분(\d{2})초$/.exec(s);
    if (m) {
      var mn = Number(m[1]), sc = Number(m[2]);
      if (sc > 59) return null;
      var t1 = mn * 60 + sc;
      return t1 <= 86400 ? t1 : null;
    }
    m = /^(\d{2}):(\d{2})$/.exec(s);
    if (m) {
      var mm = Number(m[1]), ss = Number(m[2]);
      if (mm > 59 || ss > 59) return null;
      return mm * 60 + ss;
    }
    m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(s);
    if (m) {
      var h = Number(m[1]), mi = Number(m[2]), se = Number(m[3]);
      if (mi > 59 || se > 59) return null;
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
  function keepEval(target, src) {
    if (!src) return target;
    EVAL_KEYS.forEach(function (k) {
      var v = src[k] == null ? '' : String(src[k]);
      if (trim(v)) target[k] = v;
    });
    return target;
  }
  function rowHazards(r) {
    var out = [];
    if (r && Array.isArray(r.hazards)) {
      r.hazards.forEach(function (h) {
        if (!h) return;
        var hz = h.hazard == null ? '' : String(h.hazard);
        var ms = h.measure == null ? '' : String(h.measure);
        if (!trim(hz) && !trim(ms) && !EVAL_KEYS.some(function (k) { return trim(h[k]); })) return;
        out.push(keepEval({ hazard: hz, measure: ms }, h));
      });
    }
    if (!out.length) out.push({ hazard: (r && r.hazard) || '', measure: (r && r.measure) || '' });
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
    tools: 'fTools', notes: 'fNotes'
  };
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
      s.onload = function () { resolve(window.heic2any); };
      s.onerror = function () { reject(new Error('HEIC 변환 모듈을 불러오지 못했습니다.')); };
      document.head.appendChild(s);
    });
  }

  function fileToBitmap(file) {
    if (isHeic(file) && typeof createImageBitmap === 'function') {
      return createImageBitmap(file).catch(function () {
        /* Chrome·Edge·Firefox 는 HEIC 미지원 → heic2any 로 JPEG 변환 후 재시도 */
        return loadHeicLib().then(function (h) {
          return h({ blob: file, toType: 'image/jpeg', quality: 0.9 });
        }).then(function (out) {
          var blob = Array.isArray(out) ? out[0] : out;
          return createImageBitmap(blob);
        });
      });
    }
    return createImageBitmap(file).catch(function () {
      return new Promise(function (resolve, reject) {
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () { resolve(img); URL.revokeObjectURL(url); };
        img.onerror = function () { reject(new Error('이미지를 열 수 없습니다: ' + file.name)); URL.revokeObjectURL(url); };
        img.src = url;
      });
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
    var dataUrl = canvas.toDataURL('image/jpeg', q);
    return { dataUrl: dataUrl, w: cw, h: ch, b64: dataUrl.split(',')[1] || '' };
  }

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
    var out = resizeAndEncode(bmp);
    if (bmp.close) { try { bmp.close(); } catch (e) { /* ignore */ } }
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
      maskGate: masked.maskGate || null
    };
  }

  function attachErrorFor(f, code, message, target) {
    toast(message, 'err');
    addAttachFailure(f, code, message, target || 'photo');
  }

  async function addFiles(fileList, opts) {
    opts = opts || {};
    var list = opts.list || state.photos;
    var isMain = (list === state.photos);
    var target = opts.target || (isMain ? 'photo' : 'upPhoto');
    var max = opts.max || CFG.maxPhotos;
    var done = opts.done || renderPhotos;
    /* FileList 는 살아 있는 목록이므로 먼저 배열로 복사한다(iOS Safari·input.value 초기화 대비) */
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    setAttachStatus('');
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (list.length >= max) {
        var mx = (target === 'photo' ? '사진·영상 장면' : '첨부') + '은 최대 ' + max + '장까지 올릴 수 있습니다.';
        toast(mx, 'err');
        addAttachFailure(f, 'max_count', mx, target);
        continue;
      }
      /* 동영상 — 브라우저 안에서 장면을 뽑아 사진처럼 넣는다(원본은 전송하지 않는다) */
      if (window.JSAVideo && JSAVideo.isVideo(f)) {
        var vok = await addVideoFrames(f, opts, list, max, target);
        if (vok && isMain) onMainPhotosChanged();
        continue;
      }
      if (!/^image\//i.test(f.type || '') && !isHeic(f)) {
        attachErrorFor(f, 'unsupported_type', (f.name || '파일') + ' — 사진(JPG·PNG·WEBP·HEIC) 또는 동영상(MP4·MOV·WEBM)만 올릴 수 있습니다.', target);
        continue;
      }
      if (f.size > CFG.maxPhotoMB * 1024 * 1024) {
        attachErrorFor(f, 'too_large', (f.name || '파일') + ' — ' + CFG.maxPhotoMB + 'MB 이하만 올릴 수 있습니다.', target);
        continue;
      }
      try {
        var entry = await photoEntryFromFile(f, list);
        list.push(entry);
        if (isMain) onMainPhotosChanged();
      } catch (err) {
        console.error(err);
        var msg = (err && err.message) ? err.message : '사진을 열 수 없습니다.';
        if (isHeic(f)) msg = 'HEIC 사진을 변환하지 못했습니다 — JPG로 저장해 다시 올려 주세요. (' + msg + ')';
        attachErrorFor(f, isHeic(f) ? 'heic_failed' : 'decode_failed', (f.name || '파일') + ' — ' + msg, target);
      }
    }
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
  async function replacePhoto(uid, file) {
    if (!file || !state.photos.length) return false;
    if (findPhotoIndex(state.photos, uid) < 0) return false;
    var epoch = state.docEpoch;          /* 변환 중 새 문서·새 결과로 바뀌면 폐기하기 위한 세대 */
    var f = file;
    if (window.JSAVideo && JSAVideo.isVideo(f)) {
      attachErrorFor(f, 'unsupported_type', '사진 교체에는 사진 파일(JPG·PNG·WEBP·HEIC)을 올려 주세요. 동영상은 「사진·동영상 첨부」로 추가할 수 있습니다.', 'photo');
      return false;
    }
    if (!/^image\//i.test(f.type || '') && !isHeic(f)) {
      attachErrorFor(f, 'unsupported_type', (f.name || '파일') + ' — 사진(JPG·PNG·WEBP·HEIC)만 교체할 수 있습니다.', 'photo');
      return false;
    }
    if (f.size > CFG.maxPhotoMB * 1024 * 1024) {
      attachErrorFor(f, 'too_large', (f.name || '파일') + ' — ' + CFG.maxPhotoMB + 'MB 이하만 올릴 수 있습니다.', 'photo');
      return false;
    }
    try {
      var bmp = await fileToBitmap(f);
      var out = resizeAndEncode(bmp);
      if (bmp.close) { try { bmp.close(); } catch (e) { /* ignore */ } }
      var masked = await maskPhotoForSend(out, f.name);
      var key = await contentKeyOf(masked.b64);
      /* --- 변환 완료 시점 재확인 (UX34-01) --- */
      if (state.docEpoch !== epoch) {
        toast('문서가 바뀌어 선택한 사진 교체를 반영하지 않았습니다.', 'warn');
        return false;         /* 새 문서·새 결과로 넘어갔으면 새 화면의 사진을 덮어쓰지 않는다 */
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
      renderPhotos();
      onMainPhotosChanged();
      toast('선택한 사진을 교체했습니다 — 작업명과 편집 내용은 그대로입니다.', 'ok');
      return true;
    } catch (err) {
      console.error(err);
      var msg = (err && err.message) ? err.message : '사진을 열 수 없습니다.';
      attachErrorFor(f, isHeic(f) ? 'heic_failed' : 'decode_failed', (f.name || '파일') + ' — ' + msg + ' (원래 사진은 그대로 남아 있습니다)', 'photo');
      return false;
    }
  }

  /* 사진 한 장 → (얼굴 · 개인정보 글자 자동 가림) → 전송용 JPEG.
     가림은 브라우저 안에서 픽셀을 덮고 다시 인코딩한다 — 원본 바이트는 요청에 실리지 않는다. */
  async function maskPhotoForSend(enc, name) {
    var rr = redact();
    if (!rr || !rr.maskDataUrl) return enc;
    if (!(rr.isPersonOn && rr.isPersonOn()) && !(rr.isTextOn && rr.isTextOn())) return enc;
    try {
      var mr = await rr.maskDataUrl(enc.dataUrl, { w: enc.w, h: enc.h });
      if (mr && mr.masked) {
        return {
          dataUrl: mr.dataUrl, b64: mr.b64, w: mr.w, h: mr.h,
          regions: mr.regions || [], keptCount: mr.keptCount || 0,
          faces: mr.faces || 0, text: mr.text || 0
        };
      }
      if (mr && mr.keptCount) return Object.assign({}, enc, { regions: [], keptCount: mr.keptCount });
    } catch (e) { console.error(e); }
    return enc;
  }

  /* 동영상 파일 → 장면 스냅샷 → (자동 가림) → 사진 목록.
     · 뽑는 장면 수는 영상 길이에 따라 2~6장(CFG.videoFrames 로 고정 가능)
     · 남은 자리보다 많이 뽑히면 자리만큼만 넣고 몇 장을 건너뛰었는지 알려 준다 */
  async function addVideoFrames(file, opts, list, max, target) {
    target = target || 'photo';
    if (!window.JSAVideo) { attachErrorFor(file, 'video_failed', (file.name || '영상') + ' — 동영상 기능을 불러오지 못했습니다.', target); return false; }
    if (file.size > CFG.maxVideoMB * 1024 * 1024) {
      attachErrorFor(file, 'too_large', (file.name || '영상') + ' — 동영상은 ' + CFG.maxVideoMB + 'MB 이하만 올릴 수 있습니다.', target);
      return false;
    }
    var slots = Math.max(0, max - list.length);
    if (slots < 1) return false;
    setStatus('<b>🎬 영상에서 장면을 뽑고 있습니다.</b> ' + esc(file.name) +
      ' — 브라우저 안에서만 읽고, 원본 영상은 전송하지 않습니다. 잠시만 기다려 주세요.');
    var snap = null;
    try {
      snap = await JSAVideo.snapshot(file, { count: CFG.videoFrames || 0 });
    } catch (e) { snap = { frames: [], error: (e && e.message) || 'snapshot_failed' }; }
    if (!snap || !snap.frames || !snap.frames.length) {
      var vmsg = (snap && snap.error) ? (' (' + snap.error + ')') : '';
      setStatus('<b>영상에서 장면을 뽑지 못했습니다.</b> ' + esc(file.name) + esc(vmsg) +
        '<br>휴대폰에서 찍은 MP4·MOV 파일을 그대로 올리거나, 사진으로 캡처해 올려 주세요.', 'err');
      attachErrorFor(file, 'video_failed', (file.name || '영상') + ' — 영상에서 장면을 뽑지 못했습니다' + vmsg + '. MP4(H.264)·MOV로 다시 올리거나 사진으로 캡처해 주세요.', target);
      return false;
    }
    var take = snap.frames.slice(0, slots);
    var dropped = snap.frames.length - take.length;
    setStatus('<b>🎬 ' + take.length + '장을 뽑았습니다.</b> 얼굴·개인정보 글자 가림을 적용합니다…');
    for (var k = 0; k < take.length; k++) {
      var fr = take[k];
      var vname = '현장영상 ' + fr.ts;
      var masked = await maskPhotoForSend({ dataUrl: fr.dataUrl, b64: fr.b64, w: fr.w, h: fr.h }, vname);
      var vkey = await contentKeyOf(masked.b64);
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
        fromVideo: true, ts: fr.ts, t: fr.t, videoName: file.name
      });
    }
    var secs = Math.round((snap.duration || 0) * 10) / 10;
    var msg = '<b>🎬 영상 ' + esc(file.name) + '</b> (' + secs + '초) 에서 장면 <b>' + take.length + '장</b>을 사진 목록에 넣었습니다.' +
      (dropped > 0 ? ' <span class="text-amber-700">자리(' + slots + '장)가 모자라 ' + dropped + '장은 넣지 못했습니다.</span>' : '') +
      (snap.skipped && snap.skipped.length ? ' <span class="opacity-70">(빈 화면 등 ' + snap.skipped.length + '장은 건너뜀)</span>' : '') +
      '<br>각 장면은 사진과 똑같이 얼굴·개인정보 글자 가림을 거쳤고, 썸네일 「가리기」에서 더 다듬을 수 있습니다.';
    setStatus(msg, 'ok');
    toast('영상에서 장면 ' + take.length + '장을 넣었습니다.', 'ok');
    return true;
  }

  function renderPhotos() {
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
        p.contentKey = await contentKeyOf(p.b64);
        renderPhotos();
        onMainPhotosChanged();
        toast('가림을 저장했습니다 — 이 사진은 가려진 픽셀만 AI로 전송됩니다.', 'ok');
      }
    });
  }
  /* ============================================================ 2) AI 분석 */
  /* 🔑 내 AI 키(BYOK) — 저장된 키가 있을 때만 요청에 실어 보낸다(없으면 {}).
     js/byok.js 가 없거나 저장소를 못 쓰면 서버 기본 AI로 그대로 동작한다. */
  function keyPayload() {
    try { return (window.HSEBYOK && window.HSEBYOK.payload) ? window.HSEBYOK.payload() : {}; } catch (e) { return {}; }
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
    if (state.busy) return;
    var textOnly = !!opts.textOnly;
    /* 사진 2장 이상 + 「작업별 분리」를 골랐으면 사진마다 JSA를 1건씩 만든다 */
    if (!textOnly && state.batch.mode === 'perPhoto' && state.photos.length >= 2) {
      return batchAnalyzePhotos();
    }
    var level = state.detailLevel;
    var meta = readForm();
    var sendPhotos = textOnly ? [] : state.photos;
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

      setStatus('<b>' + MODES[level].icon + ' ' + MODES[level].name + ' 초안을 만들고 있습니다.</b> ' +
        (textOnly ? '사진 없이 가려진 작업정보·텍스트만으로 ' : (sendPhotos.length ? '사진 ' + sendPhotos.length + '장과 ' : '')) +
        '작업정보를 분석합니다. 보통 5~25초 걸립니다. 화면을 닫지 마세요.');

      /* ---- 전송 전 가림: 작업정보·사진 파일명을 브라우저에서 치환한 사본을 보낸다 ---- */
      var metaSent = maskMetaForSend(meta);
      var photosSent = sendPhotos.map(function (p) {
        return { name: maskNameForSend(p.name), mimeType: p.mimeType, data: p.b64 };
      });
      var maskedImgs = sendPhotos.filter(function (p) { return (p.regions || []).length; }).length;
      var videoOpts = videoPayload(sendPhotos);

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
        }, videoOpts, keyPayload())),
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
        applyResult(restoreResult(data.result, metaSent.map), data, got, { textOnly: textOnly, photosSent: photosSent.length });
        var rows = (data.result.phases || []).reduce(function (n, p) { return n + ((p.rows || []).length); }, 0);
        var doneHtml = '<b>' + (data.usedUserKey ? '🔑 ' + esc(keyLabel(data.provider)) + '로 ' : '') +
          MODES[got].icon + ' ' + MODES[got].name + ' 분석 완료</b> · Flow ' + (data.result.flow || []).length + '단계 · 분석표 ' + rows + '행 · 모델 <span class="mono">' + esc(data.model || '') + '</span> · ' +
          Math.round((data.ms || 0) / 100) / 10 + '초' +
          (photosSent.length === 0 ? ' · <b>텍스트 기반 분석(사진 제외 · 근거: 입력정보 기반)</b>' : '') + ' · 아래에서 검토·수정하세요.';
        if (data.userKeyWarning) {
          doneHtml += '<div class="mt-2 rounded-lg bg-amber-100 border border-amber-300 px-2.5 py-2 text-[11.5px] leading-relaxed text-amber-900">⚠️ ' + esc(data.userKeyWarning) + '</div>';
        }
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
        toast('사진은 전송되지 않았습니다 — 텍스트만으로 다시 시도할 수 있습니다.', 'warn');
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
          '<div class="mt-2 flex flex-wrap items-center gap-2">' +
          '<button type="button" onclick="window.HSEBYOK && window.HSEBYOK.open()" class="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-bold text-[11.5px] transition">🔑 내 AI 키 설정 열기</button>' +
          '<button type="button" data-analyze-retry="1" class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11.5px]">다시 시도</button>' +
          '<span class="text-[11px] opacity-80">키를 고쳤거나 「키 삭제(기본 AI로 복귀)」를 누르면 사이트 기본 AI로 동작합니다.</span></div>' +
          (preserveExisting ? '<br>편집 중이던 내용은 그대로 두었습니다.' : '<br>빈 양식으로 열어 두었습니다. 작업 내용·위험 요소·안전 대책을 직접 입력할 수도 있습니다.'), 'err');
        toast('🔑 내 키로 분석하지 못했습니다. 키를 확인해 주세요.', 'err');
      } else {
        if (data.fallback && !preserveExisting) applyResult(data.fallback, { model: 'manual' }, level, { manual: true });
        setStatus('<b>AI 분석 실패 — 초안을 받지 못했습니다.</b> ' + esc(data.message || '') +
          (data.detail ? '<br><span class="text-[11px] opacity-70">(' + esc(data.detail) + ')</span>' : '') +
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
    state.saveMode = 'insert';
    state.mediaRefs = [];
    state.saveKey = null;
    state.saveAttempt = null;
    state.saveConflict = null;
    hideSaveConflict();
    state.docEpoch++;          /* 새 결과 = 새 문서 세대 — 이전 세대 비동기 응답을 무효화 */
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
    state.appliedLevel = (level === 'detailed' || level === 'simple') ? level : state.detailLevel;
    state.edited = false;
    state.upgrade = null;      /* 새 AI 분석은 기존 JSA 업그레이드 결과를 대신한다 */
    /* SEC-06 — 무이미지(text) 초안이면 출력·결과에 그 사실과 텍스트 근거를 남기고,
       모든 행의 근거를 「입력정보 기반」으로 고정한다(사진 파일명 근거가 남지 않는다). */
    applyBasisToDoc(doc, basis);
    var aiObserved = (result && result.observed) || [];
    state.ai = {
      model: (info && info.model) || '',
      ms: (info && info.ms) || 0,
      keyProvider: (info && info.usedUserKey) ? keyLabel(info.provider) : '',
      observed: basis === 'text' ? sanitizeObservedForText(aiObserved) : aiObserved,
      needCheck: (result && result.needCheck) || [],
      textOnly: textOnly,
      basis: basis,
      photosSent: photosSent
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
    /* SEC-06 FIX-02 — 사진 관찰 표시("사진에서 확인된 사실")는 실제 사진을 보내 받은 초안(basis='photo')에만.
       무이미지(text) 초안의 observed 는 사진 사실이 아니라 AI 추론(현장 확인 필요)으로 표시한다. */
    var basis = normBasis(ai.basis) || normBasis(doc && doc.basis);
    var photoClaim = basis === 'photo';
    var hasTextBasis = basis === 'text';
    var meta = $('aiMeta');
    if (meta) {
      var lv = MODES[state.appliedLevel || state.detailLevel] || MODES.simple;
      var basisSuffix = hasTextBasis ? ' · 텍스트 기반(사진 제외)' : '';
      meta.textContent = ai.model
        ? ((ai.keyProvider ? '🔑 ' + ai.keyProvider + ' · ' : '') + 'AI 초안 · ' + lv.icon + ' ' + lv.name + ' · ' + ai.model + (ai.ms ? ' · ' + (Math.round(ai.ms / 100) / 10) + '초' : '') + basisSuffix)
        : (state.reference
            ? ('참고본 · ' + lv.icon + ' ' + lv.name + ' · 원본 ' + (state.reference.docNo || '') + ' Rev ' + (state.reference.rev == null ? 0 : state.reference.rev) + basisSuffix)
            : (state.current
                ? ((state.current.meta.docNo || '') + ' Rev ' + ((state.current.meta.rev) || 0) + ' · ' + lv.icon + ' ' + lv.name + ' 저장본' + basisSuffix)
                : ('직접 입력 모드 · ' + lv.icon + ' ' + lv.name)));
    }
    var obs = ai.observed || [], need = ai.needCheck || [];
    var basisBox = hasTextBasis
      ? '<div class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11.5px] leading-relaxed text-slate-700"><b>텍스트 기반 분석(사진 제외)</b> · ' +
        (ai.textOnly ? '사진·이미지는 전송하지 않았고 입력한 작업정보(텍스트)만으로 AI가 초안을 만들었습니다.' : '사진·이미지가 전송되지 않아 입력한 작업정보(텍스트)만으로 AI가 초안을 만들었습니다.') +
        ' 각 행의 근거는 「입력정보 기반」이며, 사용자가 직접 입력한 작업정보와 AI가 추론한 항목(현장 확인 필요)은 구분해 검토해야 합니다.</div>'
      : '';
    if (!obs.length && !need.length && !basisBox) { box.innerHTML = ''; return; }
    function list(title, arr, tone, icon) {
      if (!arr.length) return '';
      return '<div class="rounded-xl border ' + tone + ' p-3">' +
        '<p class="text-[11.5px] font-bold mb-1">' + icon + ' ' + title + '</p>' +
        '<ul class="text-[11.5px] leading-relaxed space-y-0.5">' +
        arr.map(function (x) { return '<li>· ' + esc(x) + '</li>'; }).join('') + '</ul></div>';
    }
    box.innerHTML = basisBox +
      list(photoClaim ? '사진에서 확인된 사실' : 'AI 추론(입력정보 기반) — 현장 확인 필요', obs,
        photoClaim ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900', photoClaim ? '✔' : '?') +
      list('현장에서 추가 확인 필요', need, 'bg-amber-50 border-amber-200 text-amber-900', '!');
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

  function renderPhases() {
    var box = $('phaseEditors');
    var doc = state.doc;
    if (!doc) { box.innerHTML = ''; return; }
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
              '<div><label class="lbl">안전 대책</label><textarea rows="2" data-cell="' + pi + ':' + ri + ':hz:' + hi + ':measure" class="fld" placeholder="제거→대체→공학적→관리적→보호구 순">' + esc(hz.measure) + '</textarea></div>' +
            '</div>' +
          '</div>';
        }).join('');
        return '<div class="rounded-xl border border-slate-200 p-2.5 bg-white">' +
          '<div class="flex items-center justify-between mb-1.5">' +
            '<span class="text-[10.5px] font-bold text-slate-400 mono">행 ' + (ri + 1) +
              (r.hazards.length > 1 ? ' · 위험요소 ' + r.hazards.length + '개' : '') + '</span>' +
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
            '<span class="text-[10px] text-slate-400">한 작업에 위험이 여럿이면 쌍으로 나눠 적습니다</span>' +
          '</div>' +
          '<div class="mt-1.5"><label class="lbl">근거 (사진 파일명 · 입력정보 기반)</label>' +
            '<input type="text" data-cell="' + pi + ':' + ri + ':evidence" value="' + esc(r.evidence) + '" class="fld" placeholder="예: IMG_1.jpg"></div>' +
        '</div>';
      }).join('');

      return '<div class="rounded-2xl border border-slate-200 overflow-hidden">' +
        '<div class="px-3 py-2 bg-navy-900 text-white flex items-center justify-between">' +
          '<h4 class="text-[12.5px] font-bold">' + esc(ph.phase) + '</h4>' +
          '<button type="button" data-phase-add="' + pi + '" class="text-[11px] font-bold text-amber-300 hover:text-amber-200">+ 행 추가</button>' +
        '</div>' +
        '<div class="p-2.5 space-y-2 bg-slate-50">' + rows + '</div>' +
      '</div>';
    }).join('');

    box.querySelectorAll('[data-cell]').forEach(function (el) {
      el.addEventListener('input', function () {
        var p = el.getAttribute('data-cell').split(':');
        var row = state.doc.phases[Number(p[0])].rows[Number(p[1])];
        ensureRow(row);
        if (p[2] === 'hz') {
          var pair = row.hazards[Number(p[3])];
          if (pair) pair[p[4]] = el.value;
          ensureRow(row);
        } else {
          row[p[2]] = el.value;
        }
        markEdited();
        schedulePreview();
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

  /* ================================================= 4) 표준 양식 렌더러 */
  function colgroup() {
    return '<colgroup>' + COLS.map(function (c) {
      return '<col style="width:' + (c.px / TOTAL_PX * 100).toFixed(3) + '%">';
    }).join('') + '</colgroup>';
  }

  /* 상단(1~21행): 제목·메타·작업명·기본정보 6항목 */
  function headerTableHtml(doc) {
    var v = itemValues(doc);
    var m = doc.meta || {};
    var h = [];
    h.push('<table class="jsa-sheet">' + colgroup());
    /* 1~2행: 제목 + Date / Doc. No. */
    h.push('<tr>' +
      '<td class="title" colspan="10" rowspan="2">Job Safety Analysis</td>' +
      '<td class="meta-label">Date</td><td class="meta-val" data-edit="meta.date" data-single="1" title="눌러서 수정">' + esc(m.date || '') + '</td></tr>');
    h.push('<tr><td class="meta-label">Doc. No.</td><td class="meta-val" data-edit="meta.docNo" data-single="1" title="눌러서 수정">' + esc(m.docNo || '') + '</td></tr>');
    /* 3~4행: 작업명 + Revision / Page */
    h.push('<tr>' +
      '<td class="task-label" colspan="3" rowspan="2">작 업 명</td>' +
      '<td class="task-val" colspan="7" rowspan="2" data-edit="meta.taskName" title="눌러서 수정">' + nl2br(v.taskName) + '</td>' +
      '<td class="meta-label">Revision No.</td><td class="meta-val" data-edit="meta.rev" data-single="1" title="눌러서 수정">' + esc(m.rev || '0') + '</td></tr>');
    h.push('<tr><td class="meta-label">Page</td><td class="meta-val">1</td></tr>');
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
          hazards: rowHazards(x.r),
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
            var ev = b.evidence ? '<div class="ev">근거: ' + esc(b.evidence) + '</div>' : '';
            h.push('<td class="task-cell" data-col="task" colspan="3"' +
              ' data-edit="row" data-pi="' + g.pi + '" data-ri="' + b.ri + '" data-field="task" title="눌러서 수정"' +
              (merge ? ' rowspan="' + b.hazards.length + '"' +
                (rowIdx + b.hazards.length - 1 === totalRows - 1 ? ' data-last="1"' : '') : '') + '>' +
              nl2br(b.task) + ev + '</td>');
          } else if (!merge) {
            h.push('<td class="task-cell task-cont" colspan="3"></td>');
          }
          h.push('<td class="hazard" data-col="hazard" colspan="4" data-edit="row" data-pi="' + g.pi + '" data-ri="' + b.ri + '" data-hi="' + hi + '" data-field="hazard" title="눌러서 수정">' + nl2br(hz.hazard) + '</td>');
          h.push('<td class="measure" data-col="measure" colspan="2" data-edit="row" data-pi="' + g.pi + '" data-ri="' + b.ri + '" data-hi="' + hi + '" data-field="measure" title="눌러서 수정">' + nl2br(hz.measure) + '</td>');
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
    return '<div class="jsa-doc">' + (stamp ? stampBandHtml(stamp) : '') +
      headerTableHtml(doc) + bodyTableHtml(doc, withEvidence, bodyOpts) +
      (normBasis(doc && doc.basis) === 'text' ? textBasisNoteHtml() : '') + '</div>';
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
  function renderPreview() {
    var box = $('previewInner');
    if (!box || !state.doc) return;
    var doc = currentDoc();
    box.innerHTML = formHtml(doc);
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
    ws.pageSetup = ws.pageSetup || {};
    ws.pageSetup.printTitlesRow = HEADER_ROW + ':' + HEADER_ROW;
    /* SEC-06 — 텍스트만으로(사진 제외) 분석한 초안이면 출력물에 그 사실을 남긴다 */
    if (!blank && doc && normBasis(doc.basis) === 'text') {
      lastRow = appendBasisNoteRow(ws, lastRow);
    }
    ws.pageSetup.printArea = 'A1:L' + lastRow;
    return wb;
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
        var blockFirst = r;
        hs.forEach(function (hz, hi) {
          ws.getRow(r).height = blank ? 22 : Math.max(
            24,
            estHeight(hi === 0 ? t.task : '', 36, 24),
            estHeight(hz.hazard, 45, 24),
            estHeight(hz.measure, 60, 24)
          );
          ws.getCell('A' + r).value = '';
          ws.getCell('D' + r).value = hi === 0
            ? t.task + ((state.showEvidence && t.evidence) ? '\n(근거: ' + t.evidence + ')' : '')
            : '';
          ws.getCell('G' + r).value = trim(hz.hazard);
          ws.getCell('K' + r).value = trim(hz.measure);
          ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'].forEach(function (col) {
            var cell = ws.getCell(col + r);
            try {
              cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
              if (!fromTemplate) styleCell(cell, { align: { vertical: 'top', horizontal: 'left', wrapText: true } });
            } catch (e) { /* 병합 셀 무시 */ }
          });
          r++;
        });
        if (hs.length > 1) mergeSafe('D' + blockFirst + ':F' + (r - 1));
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
    wb.creator = 'HSE Insight Hub — AI JSA';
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
    ws.getCell('A1').value = 'Job Safety Analysis';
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
    return (base + (task ? '_' + task : '') + '.' + ext);
  }

  var XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  /* Excel 한 건 만들기 — 즉시 안내 → 파일 생성 → 공유/다운로드/새 탭 패널 */
  async function makeXlsx(docOrNull, blank, opts) {
    opts = opts || {};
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
      var blob = new Blob([buf], { type: XLSX_MIME });
      if (!blob.size) throw new Error('빈 파일이 만들어졌습니다');
      showOutPanel('xlsx', blob, name, 0, null, false);
      setOutStatus('✅ Excel 준비 완료 — ' + fmtBytes(blob.size), 'ok');
      toast('Excel 준비 완료 — 「공유 · 파일에 저장」 또는 「다운로드」로 저장하세요.', 'ok');
      /* PDF 와 같은 규칙 — 공유 결과(shared/canceled/unsupported/blocked/failed)를 그대로 해석한다.
         사용자가 공유 시트를 취소(AbortError)하면 자동 다운로드하지 않는다. */
      if (!canShareFile(blob, name)) {
        downloadOut();
        toast('Excel 파일을 내려받았습니다. 열리지 않으면 위 버튼을 눌러 주세요.', 'ok');
        return blob;
      }
      return shareOut().then(function (st) {
        handleShareResult(st, 'xlsx');
        return blob;
      }, function (e) {
        console.error(e);
        handleShareResult('failed', 'xlsx');
        return blob;
      });
    } catch (e) {
      console.error(e);
      var msg = (e && e.message) ? e.message : String(e);
      setOutStatus('⛔ Excel을 만들지 못했습니다: ' + msg +
        ' — 잠시 뒤 다시 시도하거나 「빈 양식」을 내려받아 직접 작성해 주세요.', 'err');
      toast('Excel 생성 실패: ' + msg, 'err');
      if (opts.listRec) listOutputNotice('xlsx', opts.listRec, e);
      return null;
    } finally {
      outBusy = false;
      busyButton('btnXlsx', false);
    }
  }

  function exportXlsx(blank) { return makeXlsx(null, !!blank); }

  /* 저장 목록에서 바로 Excel 출력 (편집 화면을 거치지 않는다) */
  function exportRecXlsx(rec) { return makeXlsx(docFromRec(rec), false, { listRec: rec }); }

  /* 테스트용 연결점(?test=1 일 때만) — AI 응답을 받은 상태를 그대로 재현 */
  if (TEST_HOOKS) {
    JSA.debugApplyResult = function (result, info, level, opts) {
      applyResult(result, info || { model: 'test' }, level || state.detailLevel, opts);
    };

    /* 기존 JSA 업그레이드 결과를 ③ 편집기에 반영하고 진단 리포트를 그린다 */
    JSA.debugApplyUpgrade = function (result, info) {
      applyUpgrade(result, info || { model: 'test', detailLevel: state.detailLevel });
    };

    /* 지금 화면의 문서를 PDF 생성기 입력(buildPrintModel) 그대로 돌려준다 —
       「화면 미리보기 == PDF」를 테스트가 같은 모델로 비교할 수 있게 한다. */
    JSA.debugPrintModel = function (withEvidence) {
      return buildPrintModel(currentDoc(), withEvidence === undefined ? state.showEvidence : !!withEvidence);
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
      state.photos = [];
      state.attachFailures = [];
      renderPhotos(); renderAttachFailures(); setAttachStatus(''); setStatus('');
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
  var out = { kind: '', blob: null, name: '', url: '', pages: 0, doc: null, withEvidence: false };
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

  function closeOutPanel() {
    var p = $('outPanel');
    if (p) p.classList.add('hidden');
    if (out.url) { try { URL.revokeObjectURL(out.url); } catch (e) { /* ignore */ } }
    out.url = ''; out.blob = null; out.kind = ''; out.pages = 0; out.doc = null; out.withEvidence = false;
  }

  /* 페이지를 닫거나 다른 곳으로 갈 때 남은 blob: URL 을 해제한다(누적 누수 방지) */
  function releaseOutUrls() {
    if (out.url) { try { URL.revokeObjectURL(out.url); } catch (e) { /* ignore */ } }
    out.url = '';
    out.blob = null;
    out.doc = null;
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
  function shareOut() {
    if (!out.blob) return Promise.resolve('failed');
    var f;
    try { f = new File([out.blob], out.name, { type: out.blob.type }); } catch (e) { return Promise.resolve('failed'); }
    if (!navigator.share) return Promise.resolve('unsupported');
    return navigator.share({ files: [f], title: out.name, text: 'HSE JSA — ' + out.name })
      .then(function () {
        setOutStatus('공유했습니다 — 「파일에 저장」으로 보관할 수 있습니다.', 'ok');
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
  function handleShareResult(st, kind) {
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
      downloadOut();
      toast('이 브라우저는 공유를 지원하지 않아 ' + label + ' 파일을 내려받았습니다.', 'ok');
      return;
    }
    if (st === 'blocked') {
      /* 공유 시트를 열 수 없는 환경(활성화 만료·인앱 브라우저) — 다운로드로 대신한다 */
      downloadOut();
      toast('공유 시트를 열 수 없어 ' + label + ' 파일을 내려받았습니다. 열리지 않으면 「⬇ 다운로드」를 눌러 주세요.', 'ok');
      return;
    }
    downloadOut();
    toast('공유를 열지 못해 ' + label + ' 파일을 내려받았습니다.', 'ok');
  }

  function downloadOut() {
    if (!out.blob) return;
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
  }

  function openOut() {
    if (!out.url) return;
    var w = window.open(out.url, '_blank');
    if (!w) toast('새 탭이 차단되었습니다. 「다운로드」를 눌러 주세요.', 'err');
  }

  /* 출력 결과 패널 — 만든 파일을 공유·다운로드·새 탭·인쇄로 전달한다 */
  function showOutPanel(kind, blob, name, pages, doc, withEvidence) {
    if (out.url) { try { URL.revokeObjectURL(out.url); } catch (e) { /* ignore */ } }
    out.kind = kind; out.blob = blob; out.name = name; out.pages = pages || 0;
    out.doc = kind === 'pdf' && doc ? JSON.parse(JSON.stringify(doc)) : null;
    out.withEvidence = !!withEvidence;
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
            return {
              task: t.task,
              /* 첫 쌍은 예전 필드에도 그대로 — hazard/measure 만 읽는 코드와 호환 */
              hazard: hs[0].hazard,
              measure: hs[0].measure,
              hazards: hs.map(function (hz) { return { hazard: trim(hz.hazard), measure: trim(hz.measure) }; }),
              evidence: withEvidence ? t.evidence : ''
            };
          })
        };
      }),
      stamp: stampOfDoc(doc),
      basis: normBasis(doc && doc.basis)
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
    if (!docArg && !gateReview()) return;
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

    function finishBusy() { outBusy = false; busyButton('btnPdf', false); }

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
      var m0 = (e && e.message) ? e.message : String(e);
      setOutStatus(pdfFailMessage(e), 'err');
      toast('PDF 생성 실패: ' + m0, 'err');
      if (opts.listRec) listOutputNotice('pdf', opts.listRec, e);
      finishBusy();
      return;
    }

    task.then(function (res) {
      if (!res || !res.blob || !res.blob.size) throw new Error('PDF 파일이 비어 있습니다');
      if (opts.listRec) clearListNotice();
      showOutPanel('pdf', res.blob, name, res.pages, doc, state.showEvidence);
      setOutStatus('✅ PDF 준비 완료 — ' + res.pages + '쪽 · ' + fmtBytes(res.blob.size) +
        (isInApp() ? ' · 인앱 브라우저에서는 「공유 · 파일에 저장」을 눌러 주세요.' : ''), 'ok');
      toast('PDF 준비 완료 — 「공유 · 파일에 저장」 또는 「다운로드」로 저장하세요.', 'ok');
      /* 파일이 나온 시점에 버튼 상태를 풀어 준다(공유 시트를 오래 열어 둬도 진행 표시가 남지 않게) */
      finishBusy();

      /* ② 아이폰: 공유 시트(파일에 저장·프린트) → 공유를 못 쓰거나 막혔을 때만 다운로드.
         사용자가 스스로 취소(AbortError)하면 다운로드하지 않고 패널의 「⬇ 다운로드」를 남긴다. */
      if (!canShareFile(res.blob, name)) {
        downloadOut();
        toast('PDF 파일을 내려받았습니다. 열리지 않으면 위 버튼을 눌러 주세요.', 'ok');
        return;
      }
      return shareOut().then(function (st) { handleShareResult(st, 'pdf'); }, function (e) {
        console.error(e);
        handleShareResult('failed', 'pdf');
      });
    }).catch(function (e) {
      console.error(e);
      var msg = (e && e.message) ? e.message : String(e);
      setOutStatus(pdfFailMessage(e), 'err');
      toast('PDF 생성 실패: ' + msg, 'err');
      if (opts.listRec) listOutputNotice('pdf', opts.listRec, e);
    }).then(finishBusy, finishBusy);
  }

  /* 저장 목록의 카드에서 바로 PDF 를 만든다 — 실패하면 목록 화면 안에 이유·재시도 */
  function exportRecPdf(rec) { return exportPdf(docFromRec(rec), { listRec: rec }); }

  /* 결과 패널의 「🖨 인쇄 창 열기」 — 패널을 만든 그 문서(out.doc)를 그대로 인쇄한다.
     편집기에서 그 뒤에 값을 바꿨거나 저장 목록에서 만든 PDF 라도 인쇄물이 패널과 같다. */
  function printPanel() {
    if (out.kind !== 'pdf' || !out.doc) {
      toast('인쇄할 문서가 없습니다. 먼저 PDF를 만들어 주세요.', 'err');
      return;
    }
    printDocFor(out.doc, out.withEvidence);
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
  function printDocFor(doc, withEvidence) {
    /* 이 문서(doc)의 저장 상태로 승인 띠를 만든다 — PDF 와 같은 내용 */
    printHtmlFor(formHtml(doc, { withEvidence: withEvidence, stamp: stampOfDoc(doc), noRowspan: true }));
  }

  /* 인쇄용 HTML 여러 쪽(또는 여러 건)을 한 번에 인쇄한다 — 일괄 인쇄가 쓴다.
     iOS Safari 는 클릭 제스처(User Activation) 안에서 window.print() 를 호출해야
     인쇄 시트를 연다. 양식 렌더 → 동기 리플로우 → window.print() 를 한 호출에서 끝낸다. */
  function printHtmlFor(html) {
    var root = $('printRoot');
    if (!root) return;
    root.innerHTML = html || '';
    document.body.classList.add('print-jsa');
    void root.offsetHeight;   /* 인쇄용 스타일 적용을 동기로 끝낸다 */

    var mq = (window.matchMedia ? window.matchMedia('print') : null);
    var mqHandler = null, focusHandler = null, timer = null, ended = false;
    function finish() {
      if (ended) return;
      ended = true;
      if (timer) { clearTimeout(timer); timer = null; }
      document.body.classList.remove('print-jsa');
      window.removeEventListener('afterprint', finish);
      if (mq && mqHandler) {
        if (mq.removeEventListener) mq.removeEventListener('change', mqHandler);
        else if (mq.removeListener) mq.removeListener(mqHandler);
      }
      if (focusHandler) { window.removeEventListener('focus', focusHandler); focusHandler = null; }
    }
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
    } catch (err) {
      finish();
      toast('인쇄 창을 열지 못했습니다. 「공유 · 파일에 저장」이나 「다운로드」를 이용해 주세요.', 'err');
    }
  }

  /* ------------------------------------------------------------- 출력 게이트 */
  /* 섹션 4 의 검토 완료 상자를 화면 가운데로 올리고 잠깐 강조한다 */
  function flashReviewBox() {
    var box = $('reviewBox4') || ($('chkReviewed') && $('chkReviewed').closest('label'));
    if (!box) return;
    try { box.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { box.scrollIntoView(); }
    box.classList.add('review-flash');
    setTimeout(function () { box.classList.remove('review-flash'); }, 1900);
    var mirror = $('chkReviewed2');
    if (mirror) { try { mirror.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
  }

  function gateReview() {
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
    if (st === 'reviewed' || st === 'approved') return '';
    if (st === 'rejected') {
      return '반려된 문서입니다 — 내용을 수정하고 검토를 다시 받은 뒤 출력할 수 있습니다.';
    }
    return '아직 검토 전(임시저장) 문서입니다 — 문서를 열어 「검토 완료」에 체크한 뒤 출력할 수 있습니다.';
  }

  /* 막힌 카드의 PDF·Excel 을 누르면 안내만 하고 파일은 만들지 않는다(카드로 스크롤 + 잠깐 강조) */
  function blockRecOutput(rec, btn) {
    var why = recOutputBlock(rec);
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
  function syncOutputButtons() {
    var checked = !!($('chkReviewed') && $('chkReviewed').checked);
    var on = !!(state.doc && checked);

    var mirror = $('chkReviewed2');
    if (mirror) mirror.checked = checked;
    var box = $('reviewBox4');
    if (box) box.classList.toggle('is-on', checked);
    var badge = $('reviewState4');
    if (badge) {
      badge.textContent = on ? '✅ 출력 가능' : (checked ? '✅ 체크됨' : '🔒 아직 잠김');
      badge.className = 'chip ml-1 border ' + (checked
        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
        : 'bg-amber-100 text-amber-800 border-amber-300');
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
  var LS_DOCS = 'hse.jsa.docs.v1';       /* 게스트 저장 */
  var LS_CACHE = 'hse.jsa.cache.v1';     /* 로그인 사용자 로컬 캐시 */
  var sb = null, sbLoading = null, session = null, dbError = null;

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
  async function refreshSession() {
    await loadSupabase();
    session = null;
    if (sb) {
      try {
        var r = await sb.auth.getSession();
        session = (r && r.data && r.data.session) || null;
      } catch (e) { session = null; }
    }
    paintStorage();
    return session;
  }

  function sessionLabel() {
    if (!session || !session.user) return '로그인 사용자';
    var u = session.user;
    var md = u.user_metadata || {};
    return u.email || md.name || md.nickname || md.full_name || '로그인 사용자';
  }

  function paintStorage() {
    var text = $('storageText'), dot = $('storageDot'), link = $('storageLink');
    if (text) {
      if (session) {
        text.innerHTML = '<b>서버 저장</b> · ' + esc(sessionLabel()) + ' 계정으로 Supabase DB에 저장됩니다. 다른 기기에서도 이어 쓸 수 있습니다.';
        dot.className = 'w-2 h-2 rounded-full bg-emerald-500 shrink-0';
      } else {
        text.innerHTML = '<b>게스트 모드</b> · 로그인하지 않아 이 브라우저(localStorage)에만 저장됩니다.';
        dot.className = 'w-2 h-2 rounded-full bg-amber-500 shrink-0';
      }
    }
    if (link) link.classList.toggle('hidden', !!session);

    var ha = $('histAuth');
    if (ha) {
      if (session) {
        ha.className = 'mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11.5px] text-emerald-900';
        ha.innerHTML = '✅ <b>서버 저장</b> — ' + esc(sessionLabel()) + ' 계정의 JSA를 DB에서 불러옵니다.';
      } else {
        ha.className = 'mt-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] text-amber-900';
        ha.innerHTML = '⚠️ <b>게스트 모드</b> — 이 브라우저에 저장된 JSA만 보입니다. 로그인하면 서버에 저장되어 다른 기기에서도 이어 쓸 수 있습니다. <a class="font-bold underline" href="#login" data-hse-login>로그인 →</a>';
      }
      if (dbError && session) {
        ha.innerHTML += '<br><span class="text-rose-700">DB 조회 오류: ' + esc(dbError) + ' — 로그아웃 후 다시 로그인한 뒤 새로고침해 주세요.</span>';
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
      meta: {
        date: r.doc_date || '', docNo: r.doc_no || '', rev: String(r.revision_no == null ? 0 : r.revision_no),
        site: r.site_name || '', process: r.process_name || '', taskName: r.job_title || '',
        taskSummary: r.job_summary || '', dept: r.department || '', owner: r.manager_name || '',
        crew: r.participants || '', permit: r.permit_type || '', equipment: r.equipment || '',
        ppe: r.ppe || '', tools: r.tools || '', notes: r.notes || ''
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
      photosSent: (an && typeof an.photosSent === 'number') ? an.photosSent : null
    };
  }
  function recToRow(rec) {
    var m = rec.meta || {};
    var wf = workflowObj(JSON.parse(JSON.stringify(rec.workflow || {})));
    var b = normBasis(rec.basis);
    /* Issue #34 — 저장 멱등 키(namespaced workflow.save). 응답 유실 뒤 재시도가 같은 저장을 찾는 데 쓴다. */
    var sk = rec.saveKey || '';
    if (sk) {
      wf.save = Object.assign({}, (wf.save && typeof wf.save === 'object') ? wf.save : {}, { key: sk, at: new Date().toISOString() });
    }
    if (b) {
      /* 승인·이력 등 기존 workflow 키는 그대로 두고 analysis 키만 추가·갱신한다 */
      wf.analysis = {
        v: 1, basis: b,
        photosSent: (typeof rec.photosSent === 'number') ? rec.photosSent : (b === 'text' ? 0 : null),
        textOnly: !!rec.textOnly
      };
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
      media_refs: rec.media || [],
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
    return {
      meta: {
        date: m.date || '', docNo: m.docNo || '', rev: String(m.rev == null ? 0 : m.rev),
        site: m.site || '', process: m.process || '', taskName: m.taskName || '',
        taskSummary: m.taskSummary || '', dept: m.dept || '', owner: m.owner || '',
        crew: m.crew || '', permit: m.permit || '', equipment: m.equipment || '',
        ppe: m.ppe || '', tools: m.tools || '', notes: m.notes || ''
      },
      flow: (rec.flow || []).slice(),
      phases: phasesFromItems(rec.items),
      /* SEC-06 FIX-02 — 저장된 분석 근거를 되살린다(레거시·출처 미상은 '' — 사진 분석으로 간주하지 않는다) */
      basis: b,
      textOnly: to,
      photosSent: ps,
      /* 승인 띠·출력 게이트가 이 문서의 저장 상태를 쓰도록 스냅샷을 함께 들고 간다 */
      record: recStamp(rec)
    };
  }

  /* --------------------------------------------------- 목록 · 조회 · 저장 */
  async function fetchRemote() {
    if (!session || !sb) return null;
    try {
      var res = await sb.from('jsa_documents')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(300);
      if (res.error) { dbError = res.error.message || 'select 실패'; return null; }
      dbError = null;
      return (res.data || []).map(rowToRec);
    } catch (e) {
      dbError = (e && e.message) || String(e);
      return null;
    }
  }

  async function loadDocs() {
    var local = readLocal(session ? LS_CACHE : LS_DOCS);
    var remote = session ? await fetchRemote() : null;
    var map = {};
    local.forEach(function (d) { if (d && d.id) map[d.id] = d; });
    if (remote) remote.forEach(function (d) { map[d.id] = d; });
    var all = Object.keys(map).map(function (k) { return map[k]; });
    all.sort(function (a, b) {
      return (Date.parse(b.updatedAt || 0) || 0) - (Date.parse(a.updatedAt || 0) || 0);
    });
    state.docs = all;
    state.docsLoaded = true;
    paintStorage();
    return all;
  }
  async function ensureDocsLoaded(force) {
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
  async function recoverSavedByKey(recKey) {
    if (!recKey || !(session && sb)) return null;
    try {
      var q = sb.from('jsa_documents').select('*');
      if (q && typeof q.contains === 'function') {
        var r = await q.contains('workflow', { save: { key: recKey } }).limit(5);
        if (r && !r.error && r.data && r.data.length) {
          for (var i = 0; i < r.data.length; i++) {
            var rec = rowToRec(r.data[i]);
            if (saveKeyOfRec(rec) === recKey) return rec;
          }
        }
      }
    } catch (e) { /* 조회 실패는 아래에서 새 저장을 시도한다 */ }
    return null;
  }

  async function saveDoc(rec, mode) {
    var recKey = rec.saveKey || saveKeyOfRec(rec);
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
        upRes = await sb.from('jsa_documents').update(recToRow(rec2)).eq('id', prev.id).select('*').single();
      } catch (e) {
        throw recoveredEditError(prev, rec2, e);
      }
      if (!upRes || upRes.error || !upRes.data) {
        throw recoveredEditError(prev, rec2, (upRes && upRes.error) || new Error('기존 저장본 갱신 응답이 없습니다.'));
      }
      var upRec = rowToRec(upRes.data);
      var cache0 = upsertRec(readLocal(LS_CACHE), upRec);
      if (!writeLocal(LS_CACHE, cache0)) {
        writeLocal(LS_CACHE, cache0.map(function (d) { return Object.assign({}, d, { media: [] }); }));
      }
      return upRec;
    }
    if (session && sb) {
      /* 같은 저장 키로 이미 저장된 행이 있으면(이전 응답 유실 뒤 재시도) 새로 넣지 않고 그 행을 갱신한다 */
      if (!(mode === 'update' && rec.id)) {
        var prev = await recoverSavedByKey(recKey);
        if (prev) {
          /* 내 이전 시도가 이미 기록됐다(응답 유실) — 새 행을 만들지 않고 그 행에
             재시도 사이의 편집을 반영한다. 반영 실패는 성공으로 돌려주지 않는다(FIX-02). */
          return await applyRecoveredEdits(prev, rec);
        }
      }
      var row = recToRow(rec);
      var res;
      if (mode === 'update' && rec.id) {
        res = await sb.from('jsa_documents').update(row).eq('id', rec.id).select('*').single();
      } else {
        res = await sb.from('jsa_documents').insert(row).select('*').single();
      }
      if (res.error) {
        var msg = res.error.message || 'DB 저장 실패';
        if (res.error.details) msg += ' / ' + res.error.details;
        var err = new Error(msg);
        err.code = res.error.code || '';
        if (res.error.code === '23505' || /duplicate key|unique|이미 존재/i.test(msg)) {
          /* 혹시 내 직전 시도가 이미 들어갔는지 저장 키로 한 번 더 확인.
             23505 회복 분기도 같은 계약 — 찾은 기존 행에 편집을 UPDATE 로 반영하고,
             그 UPDATE 가 실패하면 기존 행을 성공처럼 반환하지 않고 실패를 던진다(FIX-02). */
          var mine = await recoverSavedByKey(recKey);
          if (mine) return await applyRecoveredEdits(mine, rec);
          err.kind = 'docno_conflict';
        } else {
          err.kind = 'save_failed';
        }
        throw err;
      }
      var saved = rowToRec(res.data);
      var cache = upsertRec(readLocal(LS_CACHE), saved);
      if (!writeLocal(LS_CACHE, cache)) {
        writeLocal(LS_CACHE, cache.map(function (d) { return Object.assign({}, d, { media: [] }); }));
      }
      return saved;
    }

    /* 게스트 — 브라우저에만 저장 */
    var local = makeLocalRec(rec);
    if (recKey) {
      local.saveKey = recKey;
      local.workflow = Object.assign({}, workflowObj(local.workflow), { save: { key: recKey, at: new Date().toISOString() } });
    }
    var arr0 = readLocal(LS_DOCS);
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
    var arr = upsertRec(readLocal(LS_DOCS), local);
    arr.sort(function (a, b) { return (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0); });
    if (arr.length > CFG.maxLocalDocs) arr = arr.slice(0, CFG.maxLocalDocs);
    if (!writeLocal(LS_DOCS, arr)) {
      arr = arr.map(function (d) { return Object.assign({}, d, { media: [] }); });
      writeLocal(LS_DOCS, arr);
      toast('브라우저 저장 공간이 부족해 사진 썸네일은 저장하지 못했습니다.', 'err');
    }
    return local;
  }

  async function deleteRec(rec) {
    if (!rec) return;
    if (rec.origin === 'remote' && session && sb) {
      var res = await sb.from('jsa_documents').delete().eq('id', rec.id);
      if (res.error) throw new Error(res.error.message || 'DB 삭제 실패');
    }
    writeLocal(LS_DOCS, readLocal(LS_DOCS).filter(function (d) { return d.id !== rec.id; }));
    writeLocal(LS_CACHE, readLocal(LS_CACHE).filter(function (d) { return d.id !== rec.id; }));
    state.docs = (state.docs || []).filter(function (d) { return d.id !== rec.id; });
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
          EVAL_KEYS.forEach(function (k) { if (trim(hz[k])) pair[k] = trim(hz[k]); });
          return pair;
        });
        var item = {
          phase: ph.phase,
          task: trim(r.task), hazard: hs[0].hazard, measure: hs[0].measure,
          /* 한 작업 내용의 여러 위험요소·대책 쌍(상세 버전) — 예전 문서에는 없다 */
          hazards: hs.length > 1 ? hs : undefined,
          evidence: trim(r.evidence)
        };
        /* 평가 기법 칸(빈도·강도·위험도·등급·잔여위험·판정·4M) — 한 쌍이어도 저장한다 */
        EVAL_KEYS.forEach(function (k) { if (trim(hs[0][k])) item[k] = trim(hs[0][k]); });
        items.push(item);
      });
    });
    return {
      id: (state.current && state.current.id) || null,
      origin: (state.current && state.current.origin) || 'local',
      meta: doc.meta,
      flow: (doc.flow || []).filter(function (s) { return trim(s); }).map(function (s) { return trim(s); }),
      items: items,
      media: (state.current && state.current.media) || state.mediaRefs || [],
      detailLevel: state.appliedLevel || state.detailLevel,
      status: opts.status || ($('chkReviewed') && $('chkReviewed').checked ? 'reviewed' : 'draft'),
      sourceDocId: (state.reference && state.reference.sourceId) || (state.current && state.current.sourceDocId) || null,
      createdAt: (state.current && state.current.createdAt) || '',
      updatedAt: '',
      /* SEC-06 FIX-02 — 분석 근거(basis)와 텍스트 기반 표시를 저장 레코드에 보존한다 */
      basis: normBasis(doc && doc.basis),
      textOnly: !!(state.ai && (state.ai.textOnly || doc && doc.textOnly)),
      photosSent: (state.ai && typeof state.ai.photosSent === 'number') ? state.ai.photosSent
        : ((doc && typeof doc.photosSent === 'number') ? doc.photosSent : (doc && doc.basis === 'text' ? 0 : null)),
      /* 기존 승인·이력 workflow 를 보존한 채 analysis 키만 갱신한다 */
      workflow: (state.current && state.current.workflow && typeof state.current.workflow === 'object' && !Array.isArray(state.current.workflow))
        ? JSON.parse(JSON.stringify(state.current.workflow)) : {}
    };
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
    var withThumb = state.mediaRefs.filter(function (m) { return m && m.thumb; });
    if (!withThumb.length) { box.classList.add('hidden'); list.innerHTML = ''; return; }
    box.classList.remove('hidden');
    list.innerHTML = withThumb.map(function (m) {
      return '<div class="rounded-lg overflow-hidden border border-slate-200 bg-white">' +
        '<img src="' + m.thumb + '" alt="' + esc(m.name || '참고 사진') + '" class="w-full h-20 object-cover">' +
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
    if (!state.doc) {
      toast('먼저 AI 초안을 만들거나 작업 정보를 입력해 주세요.', 'err');
      return;
    }
    var p = $('savePanel');
    if (!p) return;
    p.classList.remove('hidden');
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
    $('svReviewed').checked = !!($('chkReviewed') && $('chkReviewed').checked);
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
    if (!state.doc || state.saving) return;
    var btn = $('btnSaveGo'), hint = $('svHint');
    var rec = null;
    state.saving = true;
    if (btn) btn.disabled = true;
    hideSaveConflict();
    try {
      if (hint) hint.textContent = '저장 중…';
      await refreshSession();

      var status = $('svReviewed').checked ? 'reviewed' : 'draft';
      rec = currentRecord({ status: status });
      rec.meta.docNo = trim($('svDocNo').value) || autoDocNo();
      rec.meta.rev = String(Number(rec.meta.rev) || 0);
      if (!trim(rec.meta.taskName)) { var ve = new Error('작업명을 입력해 주세요.'); ve.kind = 'validation'; throw ve; }
      if (!rec.items.length) { var ve2 = new Error('3단계 분석표에 최소 1행을 입력해 주세요.'); ve2.kind = 'validation'; throw ve2; }

      await ensureDocsLoaded();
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

      if (state.photos.length && $('svThumbs').checked) {
        rec.media = await collectMedia();          /* 이번에 올린 사진을 경량 썸네일로 */
      } else if ($('svThumbs').checked) {
        rec.media = (state.mediaRefs && state.mediaRefs.length) ? state.mediaRefs
          : ((state.current && state.current.media) || []);   /* 불러온 문서·참고본의 썸네일 유지 */
      } else {
        rec.media = [];                            /* 썸네일 저장을 끄면 비운다 */
      }

      var saved = await saveDoc(rec, (mode === 'overwrite' && state.current) ? 'update' : 'insert');
      state.current = saved;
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
      renderHistory();
      paintReco();
      renderSimilar();
      if (hint) hint.textContent = '';
      batchAfterSave(saved);
      toast((saved.status === 'reviewed' ? '검토완료로 ' : '임시저장으로 ') +
        '저장했습니다 — ' + saved.meta.docNo + ' Rev ' + saved.meta.rev +
        (saved.origin === 'local' ? ' (이 브라우저)' : ' (서버)'), 'ok');
    } catch (e) {
      var msg = (e && e.message) ? e.message : String(e);
      var kind = (e && e.kind) || '';
      if (kind === 'recover_update_failed') {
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
      if (btn) btn.disabled = false;
    }
  }

  /* 새 문서로 옮길 때 이전 첨부·분석·일괄 목록이 넘어오지 않게 비운다 */
  function clearDocScopedState() {
    state.photos = [];
    state.attachFailures = [];
    state.upFiles = [];
    state.upDocImages = [];
    state.upPhotos = [];
    state.upgrade = null;
    state.upDocScanned = false;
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
    if (!opts.skipDirtyGuard && !confirmDiscard('저장하지 않은 내용이 있습니다. 다른 JSA를 열면 지금 수정한 내용이 사라집니다.\n계속할까요?')) return false;
    invalidateAnalysis('');
    state.docEpoch++;
    state.saveKey = null;
    state.saveAttempt = null;
    state.saveConflict = null;
    hideSaveConflict();
    clearDocScopedState();
    batchDetach();
    var doc = docFromRec(rec);
    fillForm(doc.meta);
    state.doc = doc;
    state.appliedLevel = rec.detailLevel || 'simple';
    state.detailLevel = rec.detailLevel === 'detailed' ? 'detailed' : 'simple';
    saveMode(rec.detailLevel === 'detailed' ? 'detailed' : 'simple');
    state.edited = false;
    state.dirty = false;
    state.current = rec;
    state.reference = null;
    state.upgrade = null;
    state.ai = { model: '', ms: 0, observed: [], needCheck: [], basis: doc.basis || '', photosSent: (typeof doc.photosSent === 'number') ? doc.photosSent : null, textOnly: !!doc.textOnly };
    $('secResult').classList.remove('hidden');
    /* 승인완료 문서도 검토를 마친 문서다 — 열 때 Excel/PDF 잠금을 풀어 둔다 */
    $('chkReviewed').checked = rec.status === 'reviewed' || rec.status === 'approved';
    if ($('chkReviewed2')) $('chkReviewed2').checked = $('chkReviewed').checked;
    renderPhotoRefs(rec.media || []);
    renderNotes(); renderFlow(); renderPhases(); renderPreview();
    paintMode(); paintSaveState(); paintRefBanner(); paintUpgradeBanner(); syncOutputButtons();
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
    state.appliedLevel = rec.detailLevel || 'simple';
    state.current = null;
    state.edited = true;
    state.dirty = true;
    state.upgrade = null;
    state.reference = { sourceId: rec.id, docNo: rec.meta.docNo, rev: rec.meta.rev };
    state.ai = { model: '', ms: 0, observed: [], needCheck: [], basis: doc.basis || '', photosSent: (typeof doc.photosSent === 'number') ? doc.photosSent : null, textOnly: !!doc.textOnly };
    $('secResult').classList.remove('hidden');
    $('chkReviewed').checked = false;
    if ($('chkReviewed2')) $('chkReviewed2').checked = false;
    renderPhotoRefs(rec.media || []);
    renderNotes(); renderFlow(); renderPhases(); renderPreview();
    paintMode(); paintSaveState(); paintRefBanner(); paintUpgradeBanner(); syncOutputButtons();
    var p = $('savePanel'); if (p) p.classList.add('hidden');
    setView('new');
    var sec = $('secResult');
    if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('참고본을 새 JSA로 불러왔습니다. 현장 조건에 맞게 고친 뒤 저장하세요.', 'ok');
    return true;
  }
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
      hint.innerHTML = on === 'perPhoto'
        ? '올린 사진 <b>' + n + '장</b>을 각각 다른 작업으로 보고 <b>JSA ' + n + '건</b>을 만듭니다. 한 건씩 순차로 만들고(진행률 표시), 다 만들면 아래 「생성된 JSA 목록」에서 골라 편집·출력합니다.'
        : '사진 <b>' + n + '장</b>을 <b>한 작업</b>의 여러 장면으로 보고 <b>JSA 1건</b>으로 만듭니다(기존 방식). 서로 다른 작업이 섞여 있으면 오른쪽을 고르세요.';
    }
  }

  /* 분석 버튼 글자 — 사진별 분리를 골랐으면 몇 건이 만들어질지 그대로 보여 준다 */
  function paintBatchAnalyzeLabel() {
    var label = $('btnAnalyzeText');
    if (!label || state.busy) return;
    var lv = MODES[state.detailLevel] || MODES.simple;
    var n = state.photos.length;
    if (state.batch.mode === 'perPhoto' && n >= 2) {
      label.textContent = '작업별 JSA ' + n + '건 만들기';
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

  async function addBatchFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    if (!window.HSEDocExtract) {
      toast('문서 읽기 모듈을 불러오지 못했습니다. 페이지를 새로고침해 주세요.', 'err');
      return;
    }
    for (var i = 0; i < files.length; i++) {
      if (state.batch.files.length >= BATCH_MAX_FILES) {
        toast('목록 파일은 최대 ' + BATCH_MAX_FILES + '개까지 올릴 수 있습니다.', 'err');
        break;
      }
      var f = files[i];
      if (isDocImage(f)) { toast('사진은 위 「현장 사진 업로드」에 올려 주세요: ' + f.name, 'warn'); continue; }
      if (!window.HSEDocExtract.supports(f.name)) {
        toast(f.name + ' — PDF·Excel·Word·HWPX·TXT·CSV 파일을 올려 주세요.', 'err');
        continue;
      }
      if (f.size > 30 * 1024 * 1024) { toast(f.name + ' — 30MB 이하 파일만 올릴 수 있습니다.', 'err'); continue; }
      batchSetStatus('<b>' + esc(f.name) + '</b> 에서 작업 목록 글자를 읽는 중입니다…');
      try {
        var r = await window.HSEDocExtract.extract(f);
        var dup = state.batch.files.some(function (x) { return x.name === r.name && x.chars === r.chars; });
        if (dup) { toast('이미 올린 문서입니다: ' + r.name, 'warn'); continue; }
        if (!r.chars || r.chars < 20) {
          batchSetStatus('<b>' + esc(r.name) + '</b> 에서 글자를 거의 찾지 못했습니다(스캔 이미지일 수 있습니다). ' +
            '아래 「원문 붙여넣기」에 작업 목록을 붙여 넣어 주세요.', 'warn');
          toast(r.name + ' — 글자를 찾지 못했습니다. 원문을 붙여 넣어 주세요.', 'warn');
          continue;
        }
        state.batch.files.push({ name: r.name || f.name, chars: r.chars, text: r.text || '' });
        batchSetStatus('');
        toast(r.name + ' — ' + r.chars.toLocaleString() + '자를 읽었습니다.', 'ok');
      } catch (e) {
        var msg = (e && e.message) ? e.message : String(e);
        batchSetStatus('<b>문서를 읽지 못했습니다.</b> ' + esc(msg) +
          '<div class="mt-1.5 text-[11px]">한글(.hwp)은 HWPX·PDF로 저장해 올리거나, 아래 「원문 붙여넣기」를 써 주세요.</div>', 'err');
        toast('문서를 읽지 못했습니다: ' + msg, 'err');
      }
    }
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
    if (btn) btn.disabled = state.batch.running || text.length < 4;
    if (txt) {
      txt.textContent = text.length >= 4
        ? '문서 ' + text.length.toLocaleString() + '자를 AI가 공정·작업별로 나눕니다(사진은 보내지 않습니다).'
        : '작업 목록이 담긴 파일을 올리거나 원문을 붙여 넣으면 AI가 공정·작업별로 나눠 줍니다.';
    }
  }

  /* ------------------------------------ 작업 목록 → 카드(작업명·공정·개요·체크박스) */
  async function splitBatchTasks() {
    var text = batchSourceText();
    if (text.length < 4) {
      toast('작업 목록이 담긴 파일을 올리거나 원문을 붙여 넣어 주세요.', 'err');
      return;
    }
    var btn = $('btnBatchSplit'), label = $('btnBatchSplitText');
    if (btn) btn.disabled = true;
    if (label) label.textContent = '목록 나누는 중…';
    batchSetStatus('<b>작업 목록을 나누고 있습니다.</b> 문서 ' + text.length.toLocaleString() + '자를 읽어 공정·작업별로 정리합니다. 보통 3~10초 걸립니다.');
    var splitText = maskTextForSend(text);
    var splitMeta = maskMetaForSend(readForm());
    batchSetStatus('<b>작업 목록을 나누고 있습니다.</b> 문서 ' + text.length.toLocaleString() + '자를 읽어 공정·작업별로 정리합니다. 보통 3~10초 걸립니다.' +
      (splitText.total ? '<div class="mt-1 text-[11px] text-emerald-800">🔒 전송 전 ' + splitText.total + '건을 가렸습니다(연락처·이름·회사명 등).</div>' : ''));
    try {
      var res = await fetch(CFG.api, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        body: JSON.stringify(Object.assign({
          mode: 'split',
          sourceText: splitText.text,
          meta: splitMeta.meta,
          redaction: redactionNote([splitText, splitMeta], 0)
        }, keyPayload()))
      });
      var data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      if (!data) throw new Error('서버 응답을 해석하지 못했습니다. (HTTP ' + res.status + ')');
      if (!data.ok) {
        var perr = (data.error === 'privacy_blocked' || data.error === 'privacy_image_blocked') ? privacyCodeLabels(data) : '';
        throw new Error((data.message || ('HTTP ' + res.status)) + (perr ? ' (감지 유형: ' + perr + ')' : ''));
      }
      var tasks = restoreResult(data.tasks || [], splitMeta.map).slice(0, BATCH_MAX_ITEMS);
      if (!tasks.length) throw new Error(data.message || '문서에서 작업 목록을 찾지 못했습니다.');

      state.batch.origin = 'file';
      state.batch.items = tasks.map(function (t) {
        return {
          id: batchUid(), kind: 'file',
          taskName: t.taskName || '', process: t.process || '', summary: t.summary || '',
          permit: t.permit || '', keyPoints: t.keyPoints || [],
          status: 'ready', checked: true, level: state.detailLevel,
          doc: null, meta: null, current: null, reviewed: false, error: '', ai: null
        };
      });
      state.batch.active = -1;
      renderBatchTasks();
      renderBatchResults();
      paintBatchSelection();
      var how = data.splitBy === 'rule' ? 'AI 없이 문서의 번호·표 줄을 기준으로' : 'AI가';
      batchSetStatus('<b>' + how + ' 작업 ' + state.batch.items.length + '개로 나눴습니다.</b> ' +
        '작업명·공정·개요를 확인하고 만들 항목을 고른 뒤 「생성」을 누르세요.' +
        (data.note ? '<div class="mt-1.5 text-[11px] opacity-80">' + esc(data.note) + '</div>' : ''), 'ok');
      toast('작업 ' + state.batch.items.length + '개로 나눴습니다 — 확인 후 생성하세요.', 'ok');

      /* 작업이 1개뿐이면 묻지 않고 바로 1건으로 만든다(기존 방식과 같게) */
      if (state.batch.items.length === 1) {
        batchSetStatus('<b>작업 1개로 인식했습니다.</b> 바로 JSA 초안을 만듭니다…', '');
        await batchGenerateAll([0]);
      } else {
        var wrap = $('batchTaskWrap');
        if (wrap && wrap.scrollIntoView) {
          try { wrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
        }
      }
    } catch (e) {
      var msg = (e && e.message) ? e.message : String(e);
      batchSetStatus('<b>작업 목록을 나누지 못했습니다.</b> ' + esc(msg) +
        '<div class="mt-1.5 text-[11px]">잠시 뒤 다시 시도하거나, 아래에서 작업명을 직접 적어 한 건씩 만들 수 있습니다.</div>', 'err');
      toast('목록 나누기 실패: ' + msg, 'err');
    } finally {
      if (btn) btn.disabled = false;
      if (label) label.textContent = 'AI로 작업 목록 나누기';
      paintBatchSplitReady();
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
    /* 순차 생성도 같은 가림을 거친다 — 문서(화면·저장)에는 원본 meta 를 그대로 쓴다 */
    var metaSent = maskMetaForSend(meta);
    var sendPhotos = photos || [];
    var photosSent = sendPhotos.map(function (p) {
      return { name: maskNameForSend(p.name), mimeType: p.mimeType, data: p.data };
    });
    var maskedImgs = sendPhotos.filter(function (p) { return (p.regions || []).length; }).length;
    var videoOpts = videoPayload(sendPhotos);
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
      }, videoOpts, keyPayload()))
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        return {
          status: res.status, data: data, map: metaSent.map || null,
          retryAfter: Number(res.headers && res.headers.get ? res.headers.get('Retry-After') : 0) || 0
        };
      });
    }).catch(function (e) {
      return { status: 0, data: null, error: e, map: metaSent.map || null };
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
          maskGate: p.maskGate || null, regions: p.regions || [],
          masked: !!p.masked, keptCount: p.keptCount || 0,
          fromVideo: !!p.fromVideo, ts: p.ts, t: p.t
        },
        status: 'ready', checked: true, level: state.detailLevel,
        doc: null, meta: null, current: null, reviewed: false, error: '', ai: null
      };
    });
    state.batch.active = -1;
    renderBatchTasks();
    await batchGenerateAll(state.batch.items.map(function (_, i) { return i; }));
  }

  async function batchGenerateAll(indices) {
    if (state.batch.running) return;
    var items = batchItems();
    var queue = (indices || []).filter(function (i) { return !!items[i]; });
    if (!queue.length) { toast('생성할 작업을 1개 이상 골라 주세요.', 'err'); return; }
    state.batch.running = true;
    state.batch.stop = false;
    var btn = $('btnBatchGenerate'), stopBtn = $('btnBatchStop');
    if (btn) btn.disabled = true;
    if (stopBtn) stopBtn.classList.remove('hidden');
    paintBatchSelection();

    var base = readForm();
    var level = state.detailLevel;
    await ensureDocsLoaded();
    var nos = batchDocNos(queue.length);
    var done = 0, okCount = 0, failCount = 0, limitEnd = false, stopped = false;
    batchSetStatus('<b>JSA 초안을 1건씩 만들고 있습니다.</b> 무료 AI 한도·시간 초과를 피하려고 순차로 요청합니다. 화면을 닫지 마세요.');

    for (var k = 0; k < queue.length; k++) {
      if (state.batch.stop) { stopped = true; break; }
      var it = items[queue[k]];
      if (!it) continue;
      if (it.doc) { done++; paintBatchProgress(done, queue.length, it, null, 0, batchQueueStats(queue, items)); continue; }

      var meta = batchItemMeta(base, it);
      if (!it.meta || !trim(it.meta.docNo || '')) meta.docNo = nos[k] || meta.docNo;
      else meta.docNo = it.meta.docNo;
      it.status = 'running'; it.error = '';
      paintBatchProgress(done, queue.length, it, null, 0, batchQueueStats(queue, items));
      renderBatchTasks();

      var r = await batchRequest(meta, it.photo ? [it.photo] : [], it.level || level);
      var tries = 0;
      while (r.status === 429 && tries < 2 && !state.batch.stop) {
        var wait = Number((r.data && r.data.retryAfterSec) || r.retryAfter || 20);
        wait = Math.max(5, Math.min(90, wait));
        paintBatchProgress(done, queue.length, it, 'limit', wait, batchQueueStats(queue, items));
        await batchSleep(wait * 1000);
        r = await batchRequest(meta, it.photo ? [it.photo] : [], it.level || level);
        tries++;
      }
      if (r.status === 429) {
        it.status = 'ready';
        limitEnd = true;
        renderBatchTasks();
        break;
      }

      if (r.data && r.data.ok && r.data.result) {
        var result = restoreResult(r.data.result, r.map);
        if (!trim(meta.taskSummary || '') && result.summary) meta.taskSummary = result.summary;
        if (!trim(meta.ppe || '') && result.ppe && result.ppe.length) meta.ppe = result.ppe.join(', ');
        if (!trim(meta.tools || '') && result.tools && result.tools.length) meta.tools = result.tools.join(', ');
        /* SEC-06 FIX-02 — 이 항목으로 실제 전송한 이미지 수(0 또는 1장)를 정본으로 근거를 기록한다 */
        var itemPhotos = it.photo ? 1 : 0;
        var itemBasis = basisForPhotos(itemPhotos);
        it.doc = docFromResult(meta, result);
        applyBasisToDoc(it.doc, itemBasis);
        it.basis = itemBasis;
        it.meta = batchDeep(meta);
        it.level = (r.data.detailLevel === 'detailed' || r.data.detailLevel === 'simple') ? r.data.detailLevel : level;
        it.status = 'done';
        it.reviewed = false;
        it.error = '';
        it.model = r.data.model || '';
        it.ai = {
          model: r.data.model || '', ms: r.data.ms || 0,
          keyProvider: r.data.usedUserKey ? keyLabel(r.data.provider) : '',
          observed: itemBasis === 'text' ? sanitizeObservedForText(result.observed || []) : (result.observed || []),
          needCheck: result.needCheck || [],
          textOnly: false,
          basis: itemBasis,
          photosSent: itemPhotos
        };
        /* 작업 카드 제목이 비어 있으면 AI 개요의 첫 문장으로 채워 준다 */
        if (!trim(it.taskName || '')) it.taskName = trim(meta.taskName || '') || batchStripExt(it.photoName || '');
        okCount++;
      } else {
        it.status = 'error';
        var ed = r.data || {};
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
    }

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
      batchSetStatus(head + countText + tailMsg + where + ', 개별 PDF/Excel 또는 일괄 인쇄를 쓰세요.', (failTotal || limitEnd) ? 'warn' : 'ok');
      toast(okCount ? 'JSA ' + okCount + '건 완성 — 목록에서 골라 검토하세요.' : '기존 생성 JSA ' + successTotal + '건을 유지했습니다.', 'ok');
      var firstDone = state.batch.items.findIndex(function (x) { return !!(x && x.doc); });
      if (firstDone >= 0 && okCount > 0) batchLoadItem(firstDone);
    } else if (limitEnd) {
      batchSetStatus('<b>무료 AI 요청 한도(분당)에 닿았습니다.</b>' + countText + ' 만든 건은 그대로 남아 있습니다. 1~2분 뒤 「선택 N건 순차 생성」을 다시 누르면 남은 항목부터 이어서 만듭니다.', 'warn');
      toast('요청 한도로 멈췄습니다 — 잠시 뒤 이어서 생성하세요.', 'warn');
    } else if (stopped) {
      batchSetStatus('<b>중지했습니다.</b>' + countText + ' 남은 항목은 「대기」입니다. 「선택 N건 순차 생성」으로 이어 갈 수 있습니다.', '');
      toast('중지했습니다 — 남은 항목은 대기 상태입니다.', '');
    } else if (failTotal) {
      batchSetStatus('<b>초안을 만들지 못했습니다.</b>' + countText + ' 카드의 안내(한도·키·네트워크)를 확인하고 「↻ 다시」로 재시도해 주세요.', 'err');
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
            '<button type="button" data-batch-pdf="' + i + '" class="px-1.5 py-0.5 rounded-md bg-navy-900 text-white text-[10px] font-bold">PDF</button>' +
            '<button type="button" data-batch-xlsx="' + i + '" class="px-1.5 py-0.5 rounded-md border border-emerald-600 text-emerald-700 text-[10px] font-bold">XLS</button>' +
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
    if (printBtn) printBtn.disabled = state.batch.running;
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
  }

  function batchLoadItem(i, opts) {
    var items = batchItems();
    var it = items[i];
    if (!it || !it.doc) return false;
    if (state.batch.active >= 0 && state.batch.active !== i) batchCaptureActive();
    invalidateAnalysis('');
    state.docEpoch++;
    state.saveKey = null;
    state.saveAttempt = null;
    state.saveConflict = null;
    hideSaveConflict();
    /* 일괄 생성은 같은 작업 세션 안에서 건을 오가는 것 — 올려 둔 원본 사진 목록은 유지한다 */
    state.batch.active = i;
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
    state.upgrade = null;
    state.mediaRefs = [];
    state.ai = it.ai || { model: '', ms: 0, observed: [], needCheck: [], basis: normBasis(state.doc.basis), photosSent: (typeof state.doc.photosSent === 'number') ? state.doc.photosSent : null, textOnly: !!state.doc.textOnly };
    $('secResult').classList.remove('hidden');
    $('chkReviewed').checked = !!it.reviewed;
    if ($('chkReviewed2')) $('chkReviewed2').checked = !!it.reviewed;
    renderPhotoRefs([]);
    renderNotes(); renderFlow(); renderPhases(); renderPreview();
    paintMode(); paintSaveState(); paintRefBanner(); paintUpgradeBanner(); syncOutputButtons();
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
      ai: state.ai || null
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
    if (state.batch.active === i) {
      $('chkReviewed').checked = it.reviewed;
      if ($('chkReviewed2')) $('chkReviewed2').checked = it.reviewed;
      syncOutputButtons();
    }
    renderBatchResults();
    toast(it.reviewed ? '「검토 완료」로 표시했습니다 — 일괄 인쇄에 포함됩니다.' : '검토 완료를 해제했습니다.', it.reviewed ? 'ok' : '');
  }

  function batchExportPdf(i) {
    var it = batchItems()[i];
    if (!it || !it.doc) { toast('먼저 이 건을 만들어 주세요.', 'err'); return; }
    if (state.batch.active === i) batchCaptureActive();
    exportPdf(batchItemDoc(it), { listRec: it.current || null });
  }

  function batchExportXlsx(i) {
    var it = batchItems()[i];
    if (!it || !it.doc) { toast('먼저 이 건을 만들어 주세요.', 'err'); return; }
    if (state.batch.active === i) batchCaptureActive();
    return makeXlsx(batchItemDoc(it), false, {});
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
        formHtml(doc, { withEvidence: state.showEvidence, stamp: stampOfDoc(doc), noRowspan: true }) +
        '</div>';
    }).join('');
    printHtmlFor(html);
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
    items.forEach(function (it) { it.reviewed = true; });
    if (state.batch.active >= 0) {
      $('chkReviewed').checked = true;
      if ($('chkReviewed2')) $('chkReviewed2').checked = true;
      syncOutputButtons();
    }
    renderBatchResults();
    toast(items.length + '건을 검토 완료로 표시했습니다.', 'ok');
  }

  function batchClear() {
    if (state.batch.running) { toast('만드는 중에는 비울 수 없습니다. 「중지」를 먼저 누르세요.', 'warn'); return; }
    if (state.batch.items.length && !window.confirm('생성된 JSA 목록을 비울까요?\n저장하지 않은 초안은 사라집니다(저장한 문서는 「과거 JSA 조회」에 남습니다).')) return;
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
      fi.addEventListener('change', function () { addBatchFiles(fi.files); fi.value = ''; });
      ['dragenter', 'dragover'].forEach(function (ev) {
        dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('border-amber-500', 'bg-amber-50'); });
      });
      ['dragleave', 'drop'].forEach(function (ev) {
        dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('border-amber-500', 'bg-amber-50'); });
      });
      dz.addEventListener('drop', function (e) {
        if (e.dataTransfer && e.dataTransfer.files) addBatchFiles(e.dataTransfer.files);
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
    /* 검토 전 문서는 목록에서도 출력 버튼이 잠긴 모습(🔒)으로 보이고, 눌러도 안내만 뜬다 */
    var locked = !!recOutputBlock(rec);
    var lockCls = locked ? ' is-locked' : '';
    var lockAttr = locked ? ' aria-disabled="true" title="검토완료 후 출력할 수 있습니다"' : '';
    return '<div class="rounded-xl border border-slate-200 bg-white p-3 flex flex-col sm:flex-row sm:items-start gap-2.5">' +
      '<div class="min-w-0 flex-1">' +
        '<div class="flex flex-wrap items-center gap-1.5 mb-1">' + badgeList(rec) + '</div>' +
        '<p class="text-[13px] font-bold truncate">' + esc((rec.meta && rec.meta.taskName) || '(작업명 없음)') + '</p>' +
        '<p class="text-[11px] text-slate-500 truncate">' + esc(metaLine(rec)) + '</p>' +
      '</div>' +
      '<div class="flex flex-wrap gap-1.5 shrink-0">' +
        '<button type="button" data-act="open" data-id="' + esc(rec.id) + '" class="px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-[11.5px] font-bold">열기</button>' +
        '<button type="button" data-act="xlsx" data-id="' + esc(rec.id) + '" class="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-600 text-emerald-700 hover:bg-emerald-50 text-[11.5px] font-bold' + lockCls + '"' + lockAttr + '>' + (locked ? '🔒 ' : '') + 'Excel</button>' +
        '<button type="button" data-act="pdf" data-id="' + esc(rec.id) + '" class="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-[11.5px] font-bold' + lockCls + '"' + lockAttr + '>' + (locked ? '🔒 ' : '') + 'PDF</button>' +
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
        (session ? '' : ' · 게스트(이 브라우저) 저장') + (q ? ' · 검색어 “' + q + '”' : '');
    }
    if (!rows.length) {
      setHtml(box, '<div class="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">' +
        '<p class="text-[12.5px] font-bold text-slate-600">' + (docs.length ? '조건에 맞는 JSA가 없습니다.' : '아직 저장된 JSA가 없습니다.') + '</p>' +
        '<p class="text-[11.5px] text-slate-500 mt-1">' + (docs.length ? '검색어나 필터를 바꿔 보세요.' : '① 신규 JSA 작성에서 초안을 만들고 「💾 JSA 저장」을 눌러 보세요.') + '</p></div>');
      return;
    }
    setHtml(box, rows.map(historyCard).join(''));
  }

  /* --------------------------------------------------------- ③ 유사 참고 목록 */
  function renderSimilar() {
    var box = $('simList');
    if (!box) return;
    var q = {
      task: $('simTask') ? $('simTask').value : '',
      process: $('simProcess') ? $('simProcess').value : '',
      equipment: $('simEquip') ? $('simEquip').value : ''
    };
    var hasQ = trim(q.task).length >= 2 || trim(q.process).length >= 2 || trim(q.equipment).length >= 2;
    var cnt = $('simCount');
    if (!hasQ) {
      if (cnt) cnt.textContent = '작업명·공정·설비 중 하나를 2자 이상 입력해 주세요. (저장된 문서 ' + (state.docs || []).length + '건)';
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
      var rows = (ph.rows || []).filter(function (r) { return trim(r.task) || trim(r.hazard) || trim(r.measure); });
      rows.forEach(function (r, i) {
        rowsHtml += '<tr class="border-t border-slate-200 align-top">' +
          (i === 0 ? '<td class="p-1.5 font-bold text-slate-700 whitespace-nowrap bg-slate-50" rowspan="' + rows.length + '">' + esc(ph.phase) + '</td>' : '') +
          '<td class="p-1.5">' + nl2br(r.task) + '</td>' +
          '<td class="p-1.5">' + nl2br(r.hazard) + '</td>' +
          '<td class="p-1.5">' + nl2br(r.measure) + '</td></tr>';
      });
    });
    html += '<div class="mb-3"><p class="text-[11.5px] font-bold text-slate-700 mb-1">3단계 분석표</p>' +
      (rowsHtml
        ? '<div class="overflow-x-auto rounded-lg border border-slate-200"><table class="w-full text-[11.5px] border-collapse">' +
          '<thead><tr class="bg-slate-100 text-slate-600"><th class="p-1.5 text-left font-bold">구분</th><th class="p-1.5 text-left font-bold">작업 내용</th><th class="p-1.5 text-left font-bold">위험 요소</th><th class="p-1.5 text-left font-bold">안전 대책</th></tr></thead><tbody>' +
          rowsHtml + '</tbody></table></div>'
        : '<p class="text-[11.5px] text-slate-400">—</p>') + '</div>';

    var thumbs = (rec.media || []).filter(function (x) { return x && x.thumb; });
    if (thumbs.length) {
      html += '<div><p class="text-[11.5px] font-bold text-slate-700 mb-1">참고 사진(경량 썸네일 ' + thumbs.length + '장)</p><div class="flex flex-wrap gap-1.5">' +
        thumbs.map(function (t) {
          return '<img src="' + t.thumb + '" alt="' + esc(t.name || '참고 사진') + '" class="w-24 h-20 object-cover rounded-lg border border-slate-200">';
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
    if ($('btnRecoFind')) $('btnRecoFind').addEventListener('click', function () { ensureDocsLoaded(true).then(paintReco); });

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

        /* 로그인/로그아웃하면 이 화면도 따라간다 */
        if (sb && sb.auth && sb.auth.onAuthStateChange) {
          try {
            sb.auth.onAuthStateChange(function () {
              setTimeout(function () {
                refreshSession().then(loadDocs).then(function () {
                  renderHistory(); paintReco(); renderSimilar(); paintSaveState();
                });
              }, 0);
            });
          } catch (e) { /* ignore */ }
        }
      });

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
  async function addDocImageFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    for (var i = 0; i < files.length; i++) {
      if (state.upDocImages.length >= CFG.maxUpgradeDocImages) {
        var mx = '문서 사진은 최대 ' + CFG.maxUpgradeDocImages + '장까지 읽습니다.';
        toast(mx, 'err');
        addAttachFailure(files[i], 'max_count', mx, 'upDoc');
        break;
      }
      var f = files[i];
      if (!isDocImage(f)) {
        toast('사진 파일이 아닙니다: ' + f.name, 'err');
        addAttachFailure(f, 'unsupported_type', (f.name || '파일') + ' — 사진 파일(JPG·PNG·WEBP·HEIC)이 아닙니다.', 'upDoc');
        continue;
      }
      if (f.size > CFG.maxPhotoMB * 1024 * 1024) {
        var tl = (f.name || '파일') + ' — ' + CFG.maxPhotoMB + 'MB 이하만 올릴 수 있습니다.';
        toast(tl, 'err');
        addAttachFailure(f, 'too_large', tl, 'upDoc');
        continue;
      }
      setUpgStatus('<b>' + esc(f.name) + '</b> 사진을 문서 이미지로 준비하는 중입니다…');
      try {
        var bmp = await fileToBitmap(f);
        var out = encodeDocImage(bmp);
        if (bmp.close) { try { bmp.close(); } catch (e) { /* ignore */ } }
        var key = await contentKeyOf(out.b64);
        if (state.upDocImages.some(function (x) { return x && x.contentKey === key; })) {
          toast('이미 올린 것과 같은 내용의 문서 사진입니다: ' + f.name, 'warn');
          setUpgStatus('');
          continue;
        }
        var dname = uniqueDisplayName(f.name || ('문서사진-' + (state.upDocImages.length + 1) + '.jpg'), state.upDocImages, null);
        state.upDocImages.push(makeDocImage(dname, out.b64, out.w, out.h, { source: 'photo', sourceName: f.name || '', contentKey: key }));
        setUpgStatus('');
        toast(f.name + ' — 문서 사진으로 읽습니다 (' + out.w + '×' + out.h + ' · ' + Math.round(out.b64.length * 0.75 / 1024) + 'KB)', 'ok');
      } catch (err) {
        console.error(err);
        var emsg = (err && err.message) ? err.message : f.name;
        setUpgStatus('<b>사진을 문서로 읽지 못했습니다.</b> ' + esc(emsg) +
          '<div class="mt-1.5 text-[11px] leading-relaxed">JPG·PNG로 저장해 다시 올려 주세요. 아이폰 HEIC 사진은 브라우저에서 자동으로 JPEG 변환을 시도합니다.</div>', 'err');
        toast('사진을 처리하지 못했습니다: ' + f.name, 'err');
        addAttachFailure(f, isHeic(f) ? 'heic_failed' : 'decode_failed', (f.name || '파일') + ' — ' + emsg, 'upDoc');
      }
    }
    paintUpgrade();
  }

  /* 스캔 PDF에서 그린 페이지 이미지를 문서 이미지에 넣는다 */
  function addScannedPages(fileName, images) {
    var added = 0;
    (images || []).forEach(function (im) {
      if (state.upDocImages.length >= CFG.maxUpgradeDocImages) return;
      if (!im || !im.b64) return;
      state.upDocImages.push(makeDocImage(im.name, im.b64, im.w, im.h, { source: 'scan', page: im.page || 0, fileName: fileName, contentKey: null }));
      added++;
    });
    if (added) state.upDocScanned = true;
    return added;
  }
  async function addUpgradeFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    if (!window.HSEDocExtract) { toast('문서 읽기 모듈을 불러오지 못했습니다. 페이지를 새로고침해 주세요.', 'err'); return; }
    for (var i = 0; i < files.length; i++) {
      if (state.upFiles.length >= CFG.maxUpgradeFiles) {
        var uxm = '문서는 최대 ' + CFG.maxUpgradeFiles + '개까지 올릴 수 있습니다.';
        toast(uxm, 'err');
        addAttachFailure(files[i], 'max_count', uxm, 'upDoc');
        break;
      }
      var f = files[i];
      /* 사진 문서(JPG·PNG·WEBP·HEIC)는 글자 추출 대신 이미지로 바로 읽는다 */
      if (isDocImage(f)) { await addDocImageFiles([f]); continue; }
      if (f.size > 30 * 1024 * 1024) {
        var utl = (f.name || '파일') + ' — 30MB 이하 파일만 올릴 수 있습니다.';
        toast(utl, 'err');
        addAttachFailure(f, 'too_large', utl, 'upDoc');
        continue;
      }
      setUpgStatus('<b>' + esc(f.name) + '</b> 에서 글자를 추출하는 중입니다…');
      try {
        var r = await window.HSEDocExtract.extract(f);
        var dup = state.upFiles.some(function (x) { return x.name === r.name && x.chars === r.chars; });
        if (dup) { toast('이미 올린 문서입니다: ' + r.name, 'warn'); continue; }
        state.upFiles.push(r);
        var addedPages = addScannedPages(r.name, r.images || []);
        var extra = [];
        if (r.pages) extra.push('PDF ' + r.pages + '쪽' + (r.truncated ? ' 중 40쪽' : ''));
        if (r.sheets) extra.push('시트 ' + r.sheets + '개');
        if (r.format) extra.push(r.format);
        if (addedPages) {
          var short = (r.imageCount || addedPages) > addedPages
            ? ' 문서 이미지는 최대 ' + CFG.maxUpgradeDocImages + '장까지라 앞 ' + addedPages + '쪽만 사용합니다.'
            : '';
          toast(r.name + ' — 스캔 PDF로 인식해 ' + addedPages + '쪽 페이지 이미지를 직접 읽습니다', 'ok');
          setUpgStatus('<b>' + esc(r.name) + '</b> — 글자가 거의 없는 <b>스캔 이미지 PDF</b>로 인식해 페이지 이미지 ' + addedPages + '장을 AI가 직접 읽습니다.' +
            (r.chars ? ' (추출된 글자 ' + r.chars.toLocaleString() + '자도 함께 전달)' : '') + short, 'warn');
        } else {
          toast(r.name + ' — ' + r.chars.toLocaleString() + '자 추출' + (extra.length ? ' (' + extra.join(' · ') + ')' : ''), 'ok');
          setUpgStatus('');
        }
      } catch (e) {
        var msg = (e && e.message) ? e.message : String(e);
        var hwp = !!(e && e.code === 'hwp') || /\.hwp$/i.test(f.name || '');
        setUpgStatus('<b>' + (hwp ? '구형 한글(.hwp) 파일 안내' : '문서를 읽지 못했습니다.') + '</b> ' +
          esc(msg) +
          '<div class="mt-1.5 text-[11px] leading-relaxed">→ 한글에서 <b>다른 이름으로 저장 → HWPX</b> 또는 <b>PDF로 저장</b>한 뒤 다시 올리거나, 아래 ② 칸에 문서 내용을 붙여넣어 주세요.</div>', 'err');
        toast(hwp ? '구형 .hwp 파일 — HWPX·PDF로 저장해 올려 주세요.' : '문서를 읽지 못했습니다: ' + msg, 'err');
        addAttachFailure(f, hwp ? 'unsupported_type' : 'read_failed', (f.name || '파일') + ' — ' + msg, 'upDoc');
      }
    }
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
      var maskTag = p.mask
        ? (p.mask.count
          ? '<span class="chip bg-emerald-100 text-emerald-800 border border-emerald-300 text-[9px] font-bold">가림 ' + p.mask.count + '곳' + (p.mask.faces ? ' · 얼굴 ' + p.mask.faces : '') + '</span>'
          : '<span class="chip bg-slate-100 text-slate-600 border border-slate-200 text-[9px] font-bold">가릴 개인정보 없음</span>')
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
        '<p class="text-[9.5px] text-slate-400 mono">' + p.w + '×' + p.h + ' · ' + p.sizeKB + 'KB</p></div>' +
        '<button type="button" data-rm-upphoto="' + i + '" aria-label="' + esc(p.name) + ' 삭제" class="absolute top-1 right-1 w-6 h-6 rounded-full bg-navy-900/80 hover:bg-rose-600 text-white text-[13px] leading-none flex items-center justify-center">×</button>' +
      '</div>';
    }).join('');
    box.querySelectorAll('[data-rm-upphoto]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.upPhotos.splice(Number(b.getAttribute('data-rm-upphoto')), 1);
        renderUpPhotos();
      });
    });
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
          state.upFiles.splice(Number(b.getAttribute('data-rm-upfile')), 1);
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
    if (state.upgrade) renderUpgradeReport();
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
          ? r.hazards.map(function (h) { return { hazard: (h && h.hazard) || '', measure: (h && h.control) || (h && h.measure) || '' }; })
          : [{ hazard: r.hazard || '', measure: r.control || '' }];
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

    state.doc = {
      meta: readForm(),
      flow: (up.flowSteps && up.flowSteps.length) ? up.flowSteps.slice() : ['', '', ''],
      phases: phases,
      basis: basis
    };
    var lv = (info && (info.detailLevel || info.appliedLevel)) === 'detailed' ? 'detailed' : (state.detailLevel === 'detailed' ? 'detailed' : 'simple');
    state.appliedLevel = lv;
    state.detailLevel = lv;
    saveMode(lv);
    state.edited = false;
    state.current = null;
    state.reference = null;
    state.mediaRefs = [];
    state.docEpoch++;
    state.saveKey = null;
    state.saveAttempt = null;
    state.saveConflict = null;
    hideSaveConflict();
    state.dirty = true;
    state.photos = [];
    state.attachFailures = [];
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
    state.ai = {
      model: (info && info.model) || '',
      ms: (info && info.ms) || 0,
      keyProvider: (info && info.usedUserKey) ? keyLabel(info.provider) : '',
      observed: [],
      needCheck: needRows.slice(0, 12),
      textOnly: textOnly,
      basis: basis,
      photosSent: imagesSent
    };

    $('secResult').classList.remove('hidden');
    renderNotes();
    renderFlow();
    renderPhases();
    renderPreview();
    paintMode();
    paintSaveState();
    paintUpgradeBanner();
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
    if (!u || !u.diagnosis) { sec.classList.add('hidden'); body.innerHTML = ''; return; }
    var d = u.diagnosis;
    var m = u.meta || {};
    sec.classList.remove('hidden');
    var badge = $('upgMetaBadge');
    if (badge) {
      badge.textContent = [u.model, u.ms ? (Math.round(u.ms / 100) / 10) + '초' : '', u.keyProvider,
        (u.basis === 'text' || u.textOnly) ? '텍스트 기반(사진 제외)' : ''].filter(Boolean).join(' · ');
    }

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
      '<button type="button" data-upg-act="preview" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-[12px] transition">④ 표준 양식 미리보기</button>' +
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

  function addMaskInfo(acc, m) {
    if (!m) return;
    if (m.masked || m.count) acc.masked++;
    acc.regions += m.count || 0;
    acc.faces += m.faces || 0;
    acc.text += m.text || 0;
    acc.kept += m.keptCount || 0;
    acc.engine = acc.engine || m.engine || '';
    if (m.error === 'ocr_unavailable') acc.error = 'ocr_unavailable';
    else if (m.error && m.error !== 'ocr_off' && !acc.error) acc.error = m.error;
  }

  /* 업그레이드 문서 이미지 전장(최대 5장)을 가린다. 결과는 목록 썸네일에 그대로 보인다. */
  async function maskUpDocImages() {
    var list = state.upDocImages || [];
    var info = { total: list.length, masked: 0, regions: 0, faces: 0, text: 0, kept: 0, engine: '', error: '', off: false, changed: false };
    if (!list.length) return info;
    var r = redact();
    if (!r || !r.maskDocDataUrl) { info.error = 'no_engine'; return info; }
    if (!redactOn() && !r.isPersonOn() && !r.isTextOn()) {
      /* 가림을 모두 끄면 사용자가 고른 대로 원본을 보낸다 — 미리 가려 둔 사본을 원본으로 되돌린다 */
      info.off = true;
      list.forEach(function (p) {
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
      if (!p || !p.b64) continue;
      /* 원본은 한 번만 기억해 둔다 — 설정을 바꾸면 원본에서 다시 가린다(모자이크는 되돌릴 수 없다) */
      if (!p.origB64) { p.origB64 = p.b64; p.origDataUrl = p.dataUrl; p.origW = p.w; p.origH = p.h; }
      if (p.mask && p.mask.sig === sig) { addMaskInfo(info, p.mask); continue; }
      setUpgStatus('<b>문서 이미지에서 개인정보를 가리는 중입니다…</b> (' + (i + 1) + '/' + list.length + '장) 회사명·부서·이름·전화·얼굴만 덮고 작업내용·위험요인 글자는 남깁니다.', 'busy');
      var out = null;
      try { out = await r.maskDocDataUrl(p.origDataUrl, { w: p.origW, h: p.origH, form: null }); } catch (e) { out = null; }
      if (!out) { info.error = info.error || 'mask_failed'; continue; }
      out.sig = sig;
      p.mask = out;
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
  function confirmDocImageSend(info) {
    if (!info || !info.total) return true;
    var msg = '';
    if (info.off) {
      msg = '전송 전 가림이 꺼져 있습니다.\n문서 이미지 ' + info.total + '장이 회사명·부서·이름·연락처·얼굴 그대로 AI로 전송됩니다.\n그대로 전송할까요?';
    } else if (info.error === 'text_off') {
      msg = '글자 가리기가 꺼져 있습니다(얼굴만 가림).\n문서 이미지 ' + info.total + '장이 회사명·이름·연락처 그대로 AI로 전송됩니다.\n그대로 전송할까요?';
    } else if (info.error === 'ocr_unavailable') {
      msg = '문서 이미지에서 글자를 판독할 수 없어 개인정보 글자를 가리지 못했습니다(얼굴 가림만 적용).\n문서 이미지 ' + info.total + '장에 회사명·이름·연락처가 남아 있을 수 있습니다.\n그대로 전송할까요?';
    } else if (info.error) {
      msg = '문서 이미지 가림 중 문제가 있었습니다(' + info.error + ').\n일부 개인정보가 남아 있을 수 있습니다. 그대로 전송할까요?';
    } else {
      return true;
    }
    return window.confirm(msg);
  }

  /* 요청 본문이 너무 커지지 않도록(서버리스 4.5MB 제한) 문서 이미지를 단계적으로 줄인다 */
  async function fitDocImageBudget() {
    var BUDGET = 2500000;   /* base64 글자 수 합 */
    var list = state.upDocImages;
    function total() { return list.reduce(function (n, x) { return n + (x.b64 || '').length; }, 0); }
    if (total() <= BUDGET) return;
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
      while (list.length > 1 && total() > BUDGET) list.pop();
      toast('전송 용량 때문에 문서 이미지를 앞쪽 ' + list.length + '장만 분석합니다.', 'warn');
    }
    paintUpgrade();
  }

  async function runUpgrade(opts) {
    if (state.busyUpgrade) return;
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
      if (!skipImages && !confirmDocImageSend(docMask)) {
        setUpgStatus('<b>전송을 멈췄습니다.</b> 「전송 전 민감정보 가림」을 켜거나, 문서 이미지를 빼고 다시 실행해 주세요.', 'warn');
        return;
      }
      if (!skipImages) await fitDocImageBudget();
      if (label) label.textContent = '진단·개선 중…';
      var docImages = skipImages ? [] : state.upDocImages.map(function (p) {
        return { name: p.name, mimeType: 'image/jpeg', data: p.b64, page: p.page || 0 };
      });
      var photos = skipImages ? [] : state.upPhotos.map(function (p) { return { name: p.name, mimeType: p.mimeType, data: p.b64 }; });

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
      var res = await fetch(CFG.upgradeApi, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        body: JSON.stringify(Object.assign({
          detailLevel: level,
          text: upText.text,
          docImages: upDocs,
          photos: upPhotos,
          meta: upMeta.meta,
          redaction: docImageNote(redactionNote([upText, upMeta], upMasked), docMask)
        }, keyPayload())),
        signal: upCtl ? upCtl.signal : undefined
      });
      var data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      if (upToken !== state.upReqGen || upEpoch !== state.docEpoch) return;
      if (!data) throw new Error('서버 응답을 해석하지 못했습니다. (HTTP ' + res.status + ')');

      if (data.ok && data.result) {
        applyUpgrade(restoreResult(data.result, restoreMap), data, { textOnly: skipImages, imagesSent: docImages.length + photos.length });
        var items = (data.result.upgraded.items || []).reduce(function (n, p) { return n + ((p.rows || []).length); }, 0);
        var got = data.detailLevel === 'detailed' ? MODES.detailed : MODES.simple;
        var doneHtml = '<b>' + (data.usedUserKey ? '🔑 ' + esc(keyLabel(data.provider)) + '로 ' : '') + got.icon + ' ' + got.name + ' 진단·개선 완료</b>' +
          ' · 개선 항목 ' + items + '행 · Flow ' + (data.result.upgraded.flowSteps || []).length + '단계 · 모델 <span class="mono">' + esc(data.model || '') + '</span> · ' +
          (Math.round((data.ms || 0) / 100) / 10) + '초' +
          (skipImages || (docImages.length + photos.length) === 0 ? ' · <b>텍스트 기반 진단(사진·문서 이미지 제외)</b>' : '') +
          (docMask.masked ? ' · <b>문서 이미지 ' + docMask.masked + '장 가림(' + docMask.regions.toLocaleString() + '곳' + (docMask.faces ? ' · 얼굴 ' + docMask.faces : '') + ')</b>' : '') +
          '<br>진단 리포트를 아래에 정리했고, 개선 초안은 <b>③ 검토·편집</b>에 넣었습니다. 원문과 대조해 확인한 뒤 「검토 완료」를 체크하세요.';
        if (data.userKeyWarning) {
          doneHtml += '<div class="mt-2 rounded-lg bg-amber-100 border border-amber-300 px-2.5 py-2 text-[11.5px] leading-relaxed text-amber-900">⚠️ ' + esc(data.userKeyWarning) + '</div>';
        }
        setUpgStatus(doneHtml, 'ok');
        toast(skipImages ? '원문 텍스트만으로 진단·개선했습니다(이미지 제외).' : (data.usedUserKey ? keyLabel(data.provider) + '로 진단·개선했습니다.' : '기존 JSA 진단·개선이 끝났습니다.'), data.userKeyWarning ? 'warn' : 'ok');
      } else if (data.error === 'privacy_image_blocked') {
        /* SEC-06 — 서버가 이미지 전송을 하드 차단(422). 원문 텍스트만으로 다시 실행하는 대체 흐름을 안내한다. */
        setUpgStatus('<b>문서·현장 이미지는 외부 AI로 보낼 수 없습니다.</b> ' + esc(data.message || '') +
          '<div class="mt-2 flex flex-wrap items-center gap-2">' +
          (text.length >= 40 ? '<button type="button" onclick="window.JSA && JSA.retryUpgradeTextOnly && JSA.retryUpgradeTextOnly()" class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11.5px]">이미지 빼고 원문만으로 진단</button>' : '<span class="text-[11px]">② 칸에 기존 문서 원문을 붙여넣으면 텍스트만으로 진단할 수 있습니다.</span>') +
          '</div>', 'warn');
        toast('이미지는 전송되지 않았습니다 — 원문만으로 다시 시도할 수 있습니다.', 'warn');
      } else if (data.error === 'privacy_blocked') {
        var uplbl = privacyCodeLabels(data);
        setUpgStatus('<b>개인정보가 있어 외부 AI로 보내지 않았습니다.</b> ' + esc(data.message || '') +
          (uplbl ? '<div class="mt-1 text-[11px]">감지 유형: ' + esc(uplbl) + '</div>' : '') +
          '<br>해당 내용을 지우거나 「전송 전 민감정보 가림」을 켠 뒤 다시 실행해 주세요.', 'err');
        toast('개인정보 감지 — 전송하지 않았습니다.', 'err');
      } else if (data.error === 'user_key_failed') {
        setUpgStatus('<b>🔑 ' + esc(keyLabel(data.provider)) + '로 분석하지 못했습니다.</b> ' + esc(data.message || '') +
          (data.detail ? '<div class="mt-1 text-[11px] opacity-70">(' + esc(data.detail) + ')</div>' : '') +
          '<div class="mt-2"><button type="button" onclick="window.HSEBYOK && window.HSEBYOK.open()" class="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-bold text-[11.5px]">🔑 내 AI 키 설정 열기</button></div>', 'err');
        toast('🔑 내 키로 분석하지 못했습니다. 키를 확인해 주세요.', 'err');
      } else {
        setUpgStatus('<b>진단·개선을 받지 못했습니다.</b> ' + esc(data.message || '') +
          (data.detail ? '<br><span class="text-[11px] opacity-70">(' + esc(data.detail) + ')</span>' : '') +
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
      if (upFiles.length) runAttach(function () { return addUpgradeFiles(upFiles); });
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('border-amber-500', 'bg-amber-50'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('border-amber-500', 'bg-amber-50'); });
    });
    dz.addEventListener('drop', function (e) {
      var upFiles = Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || []);
      if (upFiles.length) runAttach(function () { return addUpgradeFiles(upFiles); });
    });

    var paste = $('upgPaste');
    if (paste) paste.addEventListener('input', debounce(paintUpgrade, 200));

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
        if (pf.length) runAttach(function () { return addFiles(pf, { list: state.upPhotos, max: CFG.maxUpgradePhotos, done: renderUpPhotos, target: 'upPhoto' }); });
      });
      ['dragenter', 'dragover'].forEach(function (ev) {
        pz.addEventListener(ev, function (e) { e.preventDefault(); pz.classList.add('border-amber-500', 'bg-amber-50'); });
      });
      ['dragleave', 'drop'].forEach(function (ev) {
        pz.addEventListener(ev, function (e) { e.preventDefault(); pz.classList.remove('border-amber-500', 'bg-amber-50'); });
      });
      pz.addEventListener('drop', function (e) {
        var pf = Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || []);
        if (pf.length) runAttach(function () { return addFiles(pf, { list: state.upPhotos, max: CFG.maxUpgradePhotos, done: renderUpPhotos, target: 'upPhoto' }); });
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
    var hasWork = !!(state.doc || state.current || state.photos.length || (state.batch.items || []).length ||
      isDirty() ||
      trim($('fTaskName') ? $('fTaskName').value : '') || trim($('fSummary') ? $('fSummary').value : ''));
    if (hasWork && !window.confirm('지금 작성 중인 JSA 내용을 모두 비우고 새로 시작할까요?\n\n' +
      '· 작업정보·사진·AI 초안·검토 완료 체크가 모두 비워집니다\n' +
      '· 저장해 둔 문서는 「과거 JSA」에 그대로 남습니다')) return;

    /* 진행 중이던 분석은 취소하고, 이전 세대의 늦은 응답이 새 문서에 붙지 않게 한다 */
    invalidateAnalysis('');
    state.docEpoch++;
    state.saveKey = null;
    state.saveAttempt = null;
    state.saveConflict = null;
    hideSaveConflict();
    state.dirty = false;
    state.attachFailures = [];
    renderAttachFailures();
    setAttachStatus('');
    setStatus('');

    /* ① 사진·가림 */
    state.photos = [];
    renderPhotos();
    renderPhotoRefs([]);
    /* ② 문서·AI 상태 */
    state.doc = null; state.ai = null; state.appliedLevel = null; state.edited = false;
    state.current = null; state.reference = null; state.mediaRefs = []; state.saveMode = 'insert';
    /* ③ 다건 목록 · 업그레이드 문서 */
    state.batch.items = []; state.batch.files = []; state.batch.active = -1; state.batch.origin = '';
    if ($('batchPaste')) $('batchPaste').value = '';
    if ($('batchStatus')) { $('batchStatus').classList.add('hidden'); $('batchStatus').innerHTML = ''; }
    renderBatchFiles(); renderBatchTasks(); renderBatchResults();
    state.upFiles = []; state.upDocImages = []; state.upPhotos = []; state.upgrade = null;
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
    if ($('chkReviewed2')) $('chkReviewed2').checked = false;
    try { closeOutPanel(); } catch (e) { /* 출력 패널이 없을 때 */ }
    if ($('secResult')) $('secResult').classList.add('hidden');
    if ($('savePanel')) $('savePanel').classList.add('hidden');
    /* ⑥ 편집기·미리보기 */
    renderNotes(); renderFlow(); renderPhases();
    if ($('previewInner')) $('previewInner').innerHTML = '';
    paintSaveState(); paintRefBanner(); paintUpgradeBanner(); paintMode(); syncOutputButtons();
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
      if (files.length) runAttach(function () { return addFiles(files); });
    });
    /* 선택한 사진 하나만 교체 */
    var repInp = $('photoReplaceInput');
    if (repInp) repInp.addEventListener('change', function () {
      var uid = repInp.getAttribute('data-target-uid') || '';
      var files = takeInputFiles(repInp);
      repInp.removeAttribute('data-target-uid');
      if (uid && files[0]) runAttach(function () { return replacePhoto(uid, files[0]); });
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('border-amber-500', 'bg-amber-50'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('border-amber-500', 'bg-amber-50'); });
    });
    dz.addEventListener('drop', function (e) {
      var files = Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || []);
      if (files.length) runAttach(function () { return addFiles(files); });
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
      if (idx < 0) return;
      if (t.hasAttribute('data-attach-dismiss')) {
        state.attachFailures.splice(idx, 1);
        renderAttachFailures();
        return;
      }
      var fail = state.attachFailures[idx];
      if (!fail || !fail.file) return;
      state.attachFailures.splice(idx, 1);
      renderAttachFailures();
      var f = fail.file;
      if (fail.target === 'photo') runAttach(function () { return addFiles([f]); });
      else if (fail.target === 'upPhoto') runAttach(function () { return addFiles([f], { list: state.upPhotos, max: CFG.maxUpgradePhotos, done: renderUpPhotos, target: 'upPhoto' }); });
      else if (fail.target === 'upDoc') runAttach(function () { return addDocImageFiles([f]); });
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

    $('chkReviewed').addEventListener('change', syncOutputButtons);
    /* 섹션 4 의 검토 완료 체크박스(미러) — 3번 섹션과 양방향 동기화 */
    var chkReviewed2 = $('chkReviewed2');
    if (chkReviewed2) {
      chkReviewed2.addEventListener('change', function () {
        $('chkReviewed').checked = chkReviewed2.checked;
        syncOutputButtons();
        if (chkReviewed2.checked) toast('검토 완료로 표시했습니다 — Excel · PDF 출력이 열렸습니다.', 'ok');
      });
    }
    /* 인쇄 직전에 한 번 더 인쇄 모드를 걸어 둔다(너무 이른 해제로 빈 페이지가 나오지 않도록) */
    window.addEventListener('beforeprint', function () {
      var pr = $('printRoot');
      if (pr && pr.innerHTML && pr.innerHTML.trim()) document.body.classList.add('print-jsa');
    });
    window.addEventListener('afterprint', function () {
      document.body.classList.remove('print-jsa');
    });
    var chkEv = $('chkEvidence');
    if (chkEv) {
      chkEv.checked = state.showEvidence;
      chkEv.addEventListener('change', function () {
        state.showEvidence = chkEv.checked;
        if (state.doc) renderPreview();
      });
    }
    $('btnXlsx').addEventListener('click', function () { if (gateReview()) exportXlsx(false); });
    /* 「PDF / 인쇄」는 실제 PDF 파일을 만들어 공유·저장한다(인쇄 창은 보조) */
    $('btnPdf').addEventListener('click', function () { exportPdf(null); });
    $('btnTemplate').addEventListener('click', function () { exportXlsx(true); });

    /* 출력 결과 패널 — 공유 / 다운로드 / 새 탭 / 인쇄 */
    ['outShare', 'outSave', 'outOpen', 'outPrint', 'outClose'].forEach(function (id) {
      var b = $(id);
      if (!b) return;
      b.addEventListener('click', function () {
        if (id === 'outShare') {
          if (!canShareFile(out.blob, out.name)) { downloadOut(); return; }
          shareOut().then(function (st) { handleShareResult(st, out.kind); }, function (e) {
            console.error(e); handleShareResult('failed', out.kind);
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
        if (state.doc) { state.doc.meta = readForm(); markEdited(); schedulePreview(); }
      });
      el.addEventListener('change', function () {
        state.dirty = true;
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

    /* 첨부 방식 선택 — 사진·동영상 빠른 첨부 vs 전용 영상 분석(같은 흐름 안의 선택) */
    document.querySelectorAll('#attachModeSwitch [data-attach-mode]').forEach(function (b) {
      b.addEventListener('click', function () {
        var mode = b.getAttribute('data-attach-mode');
        document.querySelectorAll('#attachModeSwitch [data-attach-mode]').forEach(function (x) {
          var on = x === b;
          x.classList.toggle('mode-on', on);
          x.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        var box = $('videoDedicatedBox');
        if (box) box.classList.toggle('hidden', mode !== 'video');
        if (mode === 'video' && window.JSAP45 && typeof window.JSAP45.showVideoPanel === 'function') {
          try { window.JSAP45.showVideoPanel(); } catch (e) { /* ignore */ }
        }
      });
    });

    /* 평가표 내보내기 버튼은 평가표 카드가 보일 때만 결과 작업 막대에 나타난다 */
    var erc = $('evalResultCard'), etb = $('evalToolsInBar');
    if (erc && etb) {
      var syncEvalTools = function () {
        var show = !erc.classList.contains('hidden');
        etb.classList.toggle('hidden', !show);
        etb.classList.toggle('flex', show);
      };
      try { new MutationObserver(syncEvalTools).observe(erc, { attributes: true, attributeFilter: ['class'] }); } catch (e) { /* ignore */ }
      syncEvalTools();
    }

    /* 첫 진입 안내 */
    if (!state.doc) setTimeout(function () { toast('작업명을 입력하고 사진을 올리면 AI 초안이 만들어집니다.'); }, 900);

    paintMode();
    initPhase2();
    initUpgrade();
    initBatch();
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
