/* ============================================================================
   HSE Insight Hub — AI JSA Management (Phase 1)
   js/jsa.js
   · 기존 index.html / chem.js / board.js 와 완전히 분리된 독립 모듈 (window.JSA)
   · 데이터 → ① 화면 미리보기 ② A4 인쇄(PDF) ③ Excel(.xlsx) 세 출력이 같은 문서
     객체를 소비한다(단일 소스).
   · 회사 표준 양식(12열 A~L)은 아래 COLS / ITEMS 레이아웃 데이터로 정의한다.
     원본 .xlsx 를 받으면 assets/jsa-template.xlsx 로 넣고 CFG.templateUrl 만 켜면
     서식을 그대로 두고 값만 채운다.
   ========================================================================== */
(function () {
  'use strict';

  var JSA = window.JSA = {};

  /* ------------------------------------------------------------------ 설정 */
  var CFG = JSA.config = {
    templateUrl: null,          /* 예: 'assets/jsa-template.xlsx' — 켜면 서식 유지 모드 */
    api: '/api/jsa-analyze',
    maxPhotos: 5,
    maxPhotoMB: 20,             /* 원본 파일 상한(브라우저에서 축소) */
    maxSidePx: 1280,            /* 전송 전 긴 변 축소 */
    jpegQuality: 0.78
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

  /* ------------------------------------- 회사 표준 양식 레이아웃 (사진 실측) */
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
    { no: '4.', label: '개인보호구 및 안전장비', key: 'ppe', rows: [15, 17], labelCols: 'A:F', valCols: 'G:L' },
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

  /* ------------------------------------------------------------------ 상태 */
  var state = {
    photos: [],
    doc: null,
    ai: null,
    showEvidence: true,
    busy: false,
    detailLevel: 'simple',   /* 지금 고른 모드(다음 분석에 적용) */
    appliedLevel: null,      /* 화면에 들어가 있는 결과의 모드 */
    edited: false            /* 결과를 직접 수정했는지 — 모드 전환 시 덮어쓰기 확인용 */
  };
  JSA.state = state;

  function blankRows(n) {
    var out = [];
    for (var i = 0; i < (n || 1); i++) out.push({ task: '', hazard: '', measure: '', evidence: '' });
    return out;
  }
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
  function autoDocNo() {
    return 'HSE-JSA-' + new Date().getFullYear() + '-001';
  }

  /* =========================================================== 1) 사진 처리 */
  function isHeic(file) {
    return /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name || '');
  }

  function loadHeicLib() {
    return new Promise(function (resolve, reject) {
      if (window.heic2any) return resolve(window.heic2any);
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';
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

  function resizeAndEncode(bmp) {
    var w = bmp.width || bmp.naturalWidth;
    var h = bmp.height || bmp.naturalHeight;
    var scale = Math.min(1, CFG.maxSidePx / Math.max(w, h));
    var cw = Math.max(1, Math.round(w * scale));
    var ch = Math.max(1, Math.round(h * scale));
    var canvas = document.createElement('canvas');
    canvas.width = cw; canvas.height = ch;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(bmp, 0, 0, cw, ch);
    var dataUrl = canvas.toDataURL('image/jpeg', CFG.jpegQuality);
    return { dataUrl: dataUrl, w: cw, h: ch, b64: dataUrl.split(',')[1] || '' };
  }

  async function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    for (var i = 0; i < files.length; i++) {
      if (state.photos.length >= CFG.maxPhotos) {
        toast('사진은 최대 ' + CFG.maxPhotos + '장까지 올릴 수 있습니다.', 'err');
        break;
      }
      var f = files[i];
      if (!/^image\//i.test(f.type) && !isHeic(f)) {
        toast('이미지 파일만 올릴 수 있습니다: ' + f.name, 'err');
        continue;
      }
      if (f.size > CFG.maxPhotoMB * 1024 * 1024) {
        toast(f.name + ' — ' + CFG.maxPhotoMB + 'MB 이하만 올릴 수 있습니다.', 'err');
        continue;
      }
      try {
        var bmp = await fileToBitmap(f);
        var out = resizeAndEncode(bmp);
        if (bmp.close) { try { bmp.close(); } catch (e) { /* ignore */ } }
        state.photos.push({
          id: 'p' + Date.now() + '_' + i,
          name: f.name || ('photo-' + (state.photos.length + 1) + '.jpg'),
          dataUrl: out.dataUrl,
          b64: out.b64,
          mimeType: 'image/jpeg',
          sizeKB: Math.round(out.b64.length * 0.75 / 1024),
          w: out.w, h: out.h
        });
      } catch (err) {
        console.error(err);
        toast('사진을 처리하지 못했습니다: ' + (err && err.message ? err.message : f.name), 'err');
      }
    }
    renderPhotos();
  }

  function renderPhotos() {
    var box = $('photoList');
    if (!box) return;
    if (!state.photos.length) { box.innerHTML = ''; return; }
    box.innerHTML = state.photos.map(function (p, i) {
      return '' +
        '<div class="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-50">' +
          '<img src="' + p.dataUrl + '" alt="' + esc(p.name) + '" class="w-full h-24 sm:h-28 object-cover">' +
          '<div class="px-2 py-1.5">' +
            '<p class="text-[10.5px] font-semibold text-slate-700 truncate" title="' + esc(p.name) + '">' + esc(p.name) + '</p>' +
            '<p class="text-[10px] text-slate-400 mono">' + p.w + '×' + p.h + ' · ' + p.sizeKB + 'KB</p>' +
          '</div>' +
          '<button type="button" data-rm-photo="' + i + '" aria-label="' + esc(p.name) + ' 삭제" ' +
            'class="absolute top-1 right-1 w-6 h-6 rounded-full bg-navy-900/80 hover:bg-rose-600 text-white text-[13px] leading-none flex items-center justify-center">×</button>' +
        '</div>';
    }).join('');
    box.querySelectorAll('[data-rm-photo]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.photos.splice(Number(b.getAttribute('data-rm-photo')), 1);
        renderPhotos();
      });
    });
  }

  /* ============================================================ 2) AI 분석 */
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
    document.querySelectorAll('#modeSelect [data-mode]').forEach(function (b) {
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
    var label = $('btnAnalyzeText');
    if (label && !state.busy) label.textContent = 'AI 분석 실행 (' + MODES[lv].icon + ' ' + MODES[lv].name + ')';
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
    if (state.doc && state.appliedLevel) state.edited = true;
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
    await analyze();
  }

  async function analyze() {
    if (state.busy) return;
    var level = state.detailLevel;
    var meta = readForm();
    if (!meta.taskName && !state.photos.length) {
      toast('작업명을 입력하거나 사진을 1장 이상 올려 주세요.', 'err');
      $('fTaskName').focus();
      return;
    }
    if (!meta.docNo) { $('fDocNo').value = autoDocNo(); meta = readForm(); }

    state.busy = true;
    var btn = $('btnAnalyze');
    var label = $('btnAnalyzeText');
    var regenBtn = $('btnRegen');
    btn.disabled = true;
    if (regenBtn) regenBtn.disabled = true;
    label.textContent = 'AI 분석 중…';
    setStatus('<b>' + MODES[level].icon + ' ' + MODES[level].name + ' 초안을 만들고 있습니다.</b> ' +
      (state.photos.length ? '사진 ' + state.photos.length + '장과 ' : '') + '작업정보를 분석합니다. 보통 5~25초 걸립니다. 화면을 닫지 마세요.');

    try {
      var res = await fetch(CFG.api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          detailLevel: level,
          meta: meta,
          photos: state.photos.map(function (p) {
            return { name: p.name, mimeType: p.mimeType, data: p.b64 };
          })
        })
      });
      var data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      if (!data) throw new Error('서버 응답을 해석하지 못했습니다. (HTTP ' + res.status + ')');

      if (data.ok && data.result) {
        var got = (data.detailLevel === 'detailed' || data.detailLevel === 'simple') ? data.detailLevel : level;
        applyResult(data.result, data, got);
        var rows = (data.result.phases || []).reduce(function (n, p) { return n + ((p.rows || []).length); }, 0);
        setStatus('<b>' + MODES[got].icon + ' ' + MODES[got].name + ' 분석 완료</b> · Flow ' + (data.result.flow || []).length + '단계 · 분석표 ' + rows + '행 · 모델 <span class="mono">' + esc(data.model || '') + '</span> · ' +
          Math.round((data.ms || 0) / 100) / 10 + '초 · 아래에서 검토·수정하세요.', 'ok');
        toast(MODES[got].name + ' 초안이 준비되었습니다. 검토 후 출력하세요.', 'ok');
      } else {
        var fb = data.fallback;
        if (fb) applyResult(fb, { model: 'manual' }, level);
        setStatus('<b>AI 분석을 받지 못했습니다.</b> ' + esc(data.message || '') +
          (data.detail ? '<br><span class="text-[11px] opacity-70">(' + esc(data.detail) + ')</span>' : '') +
          '<br>빈 양식으로 열어 두었습니다. 작업 내용·위험 요소·안전 대책을 직접 입력해 주세요.', 'err');
        toast('AI 분석 실패 — 직접 입력으로 진행합니다.', 'err');
      }
    } catch (err) {
      console.error(err);
      applyResult(null, { model: 'manual' }, level);
      setStatus('<b>AI 분석 요청이 실패했습니다.</b> ' + esc(err && err.message ? err.message : '') +
        '<br>네트워크 상태를 확인한 뒤 다시 시도하거나, 아래에서 직접 입력해 주세요.', 'err');
      toast('AI 분석 실패 — 직접 입력으로 진행합니다.', 'err');
    } finally {
      state.busy = false;
      btn.disabled = false;
      paintMode();
    }
  }

  function applyResult(result, info, level) {
    var meta = readForm();
    var doc = {
      meta: meta,
      flow: (result && result.flow && result.flow.length) ? result.flow.slice() : ['', '', ''],
      phases: PHASES.map(function (p, i) {
        var found = result && result.phases && result.phases.filter(function (x) { return x.phase === p; })[0];
        return { phase: p, rows: (found && found.rows && found.rows.length) ? found.rows.slice() : blankRows(1) };
      })
    };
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
    state.ai = {
      model: (info && info.model) || '',
      ms: (info && info.ms) || 0,
      observed: (result && result.observed) || [],
      needCheck: (result && result.needCheck) || []
    };
    $('secResult').classList.remove('hidden');
    renderNotes();
    renderFlow();
    renderPhases();
    renderPreview();
    paintResultMode();
    $('chkReviewed').checked = false;
    syncOutputButtons();
    var sec = $('secResult');
    if (sec && typeof sec.scrollIntoView === 'function') sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ====================================================== 3) 검토·편집 UI */
  function renderNotes() {
    var box = $('aiNotes');
    var ai = state.ai || {};
    var meta = $('aiMeta');
    if (meta) {
      var lv = MODES[state.appliedLevel || state.detailLevel] || MODES.simple;
      meta.textContent = ai.model
        ? ('AI 초안 · ' + lv.icon + ' ' + lv.name + ' · ' + ai.model + (ai.ms ? ' · ' + (Math.round(ai.ms / 100) / 10) + '초' : ''))
        : ('직접 입력 모드 · ' + lv.icon + ' ' + lv.name);
    }
    var obs = ai.observed || [], need = ai.needCheck || [];
    if (!obs.length && !need.length) { box.innerHTML = ''; return; }
    function list(title, arr, tone, icon) {
      if (!arr.length) return '';
      return '<div class="rounded-xl border ' + tone + ' p-3">' +
        '<p class="text-[11.5px] font-bold mb-1">' + icon + ' ' + title + '</p>' +
        '<ul class="text-[11.5px] leading-relaxed space-y-0.5">' +
        arr.map(function (x) { return '<li>· ' + esc(x) + '</li>'; }).join('') + '</ul></div>';
    }
    box.innerHTML =
      list('사진에서 확인된 사실', obs, 'bg-emerald-50 border-emerald-200 text-emerald-900', '✔') +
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
        return '<div class="rounded-xl border border-slate-200 p-2.5 bg-white">' +
          '<div class="flex items-center justify-between mb-1.5">' +
            '<span class="text-[10.5px] font-bold text-slate-400 mono">행 ' + (ri + 1) + '</span>' +
            '<div class="flex items-center gap-1">' +
              '<button type="button" data-row-up="' + pi + ':' + ri + '" class="w-6 h-6 rounded border border-slate-200 text-slate-500 hover:bg-slate-100 text-[11px]">↑</button>' +
              '<button type="button" data-row-down="' + pi + ':' + ri + '" class="w-6 h-6 rounded border border-slate-200 text-slate-500 hover:bg-slate-100 text-[11px]">↓</button>' +
              '<button type="button" data-row-del="' + pi + ':' + ri + '" class="w-6 h-6 rounded border border-slate-200 text-rose-500 hover:bg-rose-50 text-[12px]">×</button>' +
            '</div>' +
          '</div>' +
          '<div class="grid md:grid-cols-3 gap-2">' +
            '<div><label class="lbl">작업 내용</label><textarea rows="2" data-cell="' + pi + ':' + ri + ':task" class="fld" placeholder="이 단계에서 실제로 하는 일">' + esc(r.task) + '</textarea></div>' +
            '<div><label class="lbl">위험 요소</label><textarea rows="2" data-cell="' + pi + ':' + ri + ':hazard" class="fld" placeholder="이 작업에서 생길 수 있는 위험">' + esc(r.hazard) + '</textarea></div>' +
            '<div><label class="lbl">안전 대책</label><textarea rows="2" data-cell="' + pi + ':' + ri + ':measure" class="fld" placeholder="제거→대체→공학적→관리적→보호구 순">' + esc(r.measure) + '</textarea></div>' +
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
        state.doc.phases[Number(p[0])].rows[Number(p[1])][p[2]] = el.value;
        markEdited();
        schedulePreview();
      });
    });
    box.querySelectorAll('[data-phase-add]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.doc.phases[Number(b.getAttribute('data-phase-add'))].rows.push({ task: '', hazard: '', measure: '', evidence: '' });
        markEdited(); renderPhases(); schedulePreview();
      });
    });
    box.querySelectorAll('[data-row-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-row-del').split(':');
        var ph = state.doc.phases[Number(p[0])];
        ph.rows.splice(Number(p[1]), 1);
        if (!ph.rows.length) ph.rows.push({ task: '', hazard: '', measure: '', evidence: '' });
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
  function currentDoc() {
    var doc = state.doc || blankDoc();
    doc.meta = readForm();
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
      '<td class="meta-label">Date</td><td class="meta-val">' + esc(m.date || '') + '</td></tr>');
    h.push('<tr><td class="meta-label">Doc. No.</td><td class="meta-val">' + esc(m.docNo || '') + '</td></tr>');
    /* 3~4행: 작업명 + Revision / Page */
    h.push('<tr>' +
      '<td class="task-label" colspan="3" rowspan="2">작 업 명</td>' +
      '<td class="task-val" colspan="7" rowspan="2">' + nl2br(v.taskName) + '</td>' +
      '<td class="meta-label">Revision No.</td><td class="meta-val">' + esc(m.rev || '0') + '</td></tr>');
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
        '<td class="item-val" colspan="' + valSpan + '" rowspan="' + span + '">' + (trim(val) ? ': ' + nl2br(val) : '') + '</td>' +
      '</tr>');
      /* rowspan 이 12열 전체를 덮으므로, 이어지는 물리적 행은 빈 <tr> 로 명시한다
         (생략하면 다음 항목이 그 행에 끼어들어 표 레이아웃이 깨진다) */
      for (var k = 1; k < span; k++) h.push('<tr class="filler"></tr>');
    });
    h.push('</table>');
    return h.join('');
  }

  function colIndex(letter) { return 'ABCDEFGHIJKL'.indexOf(letter); }

  /* 하단(22행~): 분석표 — 인쇄 시 페이지마다 머리행 반복 */
  function bodyTableHtml(doc, withEvidence) {
    var h = [];
    h.push('<table class="jsa-sheet">');
    h.push(colgroup());
    h.push('<thead><tr>' +
      '<td class="th" style="border-left:1px solid #000"></td>' +
      '<td class="th" colspan="2">구분</td>' +
      '<td class="th" colspan="3">작 업 내 용</td>' +
      '<td class="th" colspan="4">위험 요소</td>' +
      '<td class="th" colspan="2">안전 대책</td>' +
      '</tr></thead><tbody>');
    doc.phases.forEach(function (ph) {
      var rows = (ph.rows || []).filter(function (r) {
        return trim(r.task) || trim(r.hazard) || trim(r.measure);
      });
      if (!rows.length) rows = [{ task: '', hazard: '', measure: '', evidence: '' }];
      rows.forEach(function (r, i) {
        var t = rowText(r, withEvidence);
        var ev = (withEvidence && t.evidence) ? '<div class="ev">근거: ' + esc(t.evidence) + '</div>' : '';
        h.push('<tr>' + '<td class="spacer"></td>');
        if (i === 0) h.push('<td class="phase" colspan="2" rowspan="' + rows.length + '">' + esc(ph.phase) + '</td>');
        h.push('<td colspan="3">' + nl2br(t.task) + ev + '</td>');
        h.push('<td colspan="4">' + nl2br(t.hazard) + '</td>');
        h.push('<td colspan="2">' + nl2br(t.measure) + '</td>');
        h.push('</tr>');
      });
    });
    h.push('</tbody></table>');
    return h.join('');
  }

  function formHtml(doc, opts) {
    var withEvidence = opts && opts.withEvidence !== undefined ? opts.withEvidence : state.showEvidence;
    return '<div class="jsa-doc">' + headerTableHtml(doc) + bodyTableHtml(doc, withEvidence) + '</div>';
  }
  JSA.formHtml = function (doc, opts) { return formHtml(doc || currentDoc(), opts); };

  var schedulePreview = debounce(function () { renderPreview(); }, 260);
  function renderPreview() {
    var box = $('previewInner');
    if (!box || !state.doc) return;
    var doc = currentDoc();
    box.innerHTML = formHtml(doc);
  }

  /* ==================================================== 5) Excel(.xlsx) */
  function loadScriptOnce(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('스크립트를 불러오지 못했습니다: ' + src)); };
      document.head.appendChild(s);
    });
  }
  function ensureExcelJS() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    return loadScriptOnce('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js')
      .then(function () {
        if (!window.ExcelJS) throw new Error('ExcelJS 초기화 실패');
        return window.ExcelJS;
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
    ws.pageSetup.printArea = 'A1:L' + lastRow;
    return wb;
  }

  /* 분석표 채우기 — 새로 만들기/템플릿 공용. startRow 다음부터 단계 행을 쓴다. */
  function writeAnalysisRows(ws, doc, blank, headerRow, fromTemplate) {
    var startRow = headerRow + 1;
    /* 빈 양식은 회사 원본과 같은 행 구성(작업전 9 · 작업시 7 · 작업종료후 13) */
    var BLANK_ROWS = { '1. 작업전': 9, '2. 작업시': 7, '3. 작업종료 후': 13 };
    var phaseRows = doc.phases.map(function (ph) {
      var rows = (ph.rows || []).filter(function (r) { return trim(r.task) || trim(r.hazard) || trim(r.measure); });
      if (blank) rows = blankRows(BLANK_ROWS[ph.phase] || 5);
      if (!rows.length) rows = [{ task: '', hazard: '', measure: '', evidence: '' }];
      return { phase: ph.phase, rows: rows };
    });
    var r = startRow;
    phaseRows.forEach(function (ph) {
      var first = r;
      ph.rows.forEach(function (row) {
        ws.getRow(r).height = blank ? 22 : Math.max(
          24,
          estHeight(row.task, 36, 24),
          estHeight(row.hazard, 45, 24),
          estHeight(row.measure, 60, 24)
        );
        var t = rowText(row, state.showEvidence);
        ws.getCell('A' + r).value = '';
        ws.getCell('D' + r).value = t.task + ((state.showEvidence && t.evidence) ? '\n(근거: ' + t.evidence + ')' : '');
        ws.getCell('G' + r).value = t.hazard;
        ws.getCell('K' + r).value = t.measure;
        ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'].forEach(function (col) {
          var cell = ws.getCell(col + r);
          try {
            cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
            if (!fromTemplate) styleCell(cell, { align: { vertical: 'top', horizontal: 'left', wrapText: true } });
          } catch (e) { /* 병합 셀 무시 */ }
        });
        r++;
      });
      var last = r - 1;
      ws.mergeCells('B' + first + ':C' + last);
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
    var ExcelJS = await ensureExcelJS();
    var doc = blank ? blankDoc() : currentDoc();
    if (!blank) doc.meta = readForm();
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

  async function exportXlsx(blank) {
    try {
      toast('Excel 파일을 만드는 중입니다…');
      var wb = await buildWorkbook({ blank: !!blank });
      var buf = await wb.xlsx.writeBuffer();
      var blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = blank ? 'HSE-JSA-표준양식(빈양식).xlsx' : fileName(currentDoc(), 'xlsx');
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      toast('Excel 파일을 내려받았습니다.', 'ok');
    } catch (e) {
      console.error(e);
      toast('Excel 생성 실패: ' + (e && e.message ? e.message : e), 'err');
    }
  }

  /* 테스트용: 워크북을 base64 로 돌려준다(UI 노출 없음) */
  JSA.debugXlsxBase64 = async function (opts) {
    var wb = await buildWorkbook(opts || {});
    var buf = await wb.xlsx.writeBuffer();
    var bytes = new Uint8Array(buf);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  };

  /* ==================================================== 6) PDF / 인쇄 */
  function printDoc() {
    if (!gateReview()) return;
    var doc = currentDoc();
    var root = $('printRoot');
    root.innerHTML = formHtml(doc, { withEvidence: state.showEvidence });
    document.body.classList.add('print-jsa');
    var done = function () {
      document.body.classList.remove('print-jsa');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    setTimeout(function () {
      window.print();
      setTimeout(done, 1500);
    }, 120);
  }

  /* ------------------------------------------------------------- 출력 게이트 */
  function gateReview() {
    if (state.doc && $('chkReviewed').checked) return true;
    toast('「검토 완료」에 체크한 뒤 출력할 수 있습니다.', 'err');
    if ($('chkReviewed')) $('chkReviewed').focus();
    return false;
  }
  function syncOutputButtons() {
    var on = !!(state.doc && $('chkReviewed') && $('chkReviewed').checked);
    ['btnXlsx', 'btnPdf'].forEach(function (id) {
      var b = $(id);
      if (b) b.disabled = !on;
    });
  }

  /* ================================================================= 7) 초기화 */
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
    fi.addEventListener('change', function () { addFiles(fi.files); fi.value = ''; });
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('border-amber-500', 'bg-amber-50'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('border-amber-500', 'bg-amber-50'); });
    });
    dz.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
    });

    $('btnAnalyze').addEventListener('click', analyze);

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
    var chkEv = $('chkEvidence');
    if (chkEv) {
      chkEv.checked = state.showEvidence;
      chkEv.addEventListener('change', function () {
        state.showEvidence = chkEv.checked;
        if (state.doc) renderPreview();
      });
    }
    $('btnXlsx').addEventListener('click', function () { if (gateReview()) exportXlsx(false); });
    $('btnPdf').addEventListener('click', printDoc);
    $('btnTemplate').addEventListener('click', function () { exportXlsx(true); });

    /* 폼 입력 → 미리보기 갱신 */
    Object.keys(META_INPUTS).forEach(function (k) {
      var el = $(META_INPUTS[k]);
      if (!el) return;
      el.addEventListener('input', function () {
        if (state.doc) { state.doc.meta = readForm(); schedulePreview(); }
      });
      el.addEventListener('change', function () {
        if (state.doc) { state.doc.meta = readForm(); schedulePreview(); }
      });
    });

    /* 메뉴 카드: phase 1 이외는 안내만 */
    document.querySelectorAll('[data-feature]').forEach(function (b) {
      if (b.getAttribute('data-feature') !== 'new') {
        b.addEventListener('click', function () { toast('이 기능은 다음 단계(Phase 2~)에서 열립니다.'); });
      }
    });

    /* 첫 진입 안내 */
    if (!state.doc) setTimeout(function () { toast('작업명을 입력하고 사진을 올리면 AI 초안이 만들어집니다.'); }, 900);

    paintMode();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
