'use strict';
/* ============================================================================
   js/jsa-preview.js — 미리보기 창: 창에 맞춤(fit) · 확대/축소 · 칸 직접 수정
   (2026-12-16 제보 IMG_9866·IMG_9867 대응)

   제보 내용
     · 390px 화면에서 미리보기 표의 왼쪽(구분·보호구·작업 Flow)과 오른쪽(안전대책)이 잘린다
     · 미리보기를 창 너비에 맞춰 한눈에 보여 주고, 확대·축소(축소는 창 크기까지)하고 싶다
     · 미리보기 안에서 항목을 눌러 내용을 직접 고치고 싶다

   왜 이렇게 했나
     · 양식은 A4(12열) 고정 폭 900px 로 그린다(인쇄·PDF·Excel 과 같은 비율).
       화면에서는 #previewStage 안에서 transform:scale 로만 줄이므로, 글자 배치·줄바꿈·
       테이블 열 비율은 인쇄본과 100% 같고 잘리지도 않는다(폭을 줄여 다시 배치하지 않는다).
     · 처음 배율(fit) = (창 안쪽 너비 ÷ 900). 축소 하한은 fit(100%), 확대 상한 400%.
       → "축소는 창 크기까지" 요구를 배율 하한으로 그대로 지킨다.
     · 확대는 stage 의 폭·높이를 배율만큼 키워 스크롤로 이동한다(손가락 두 개로 밀기 지원).
     · 칸 수정: 미리보기 td 에 붙은 data-edit(jsa.js 가 그린다)를 읽어 원본 데이터
       (작업정보 입력칸·state.doc 의 flow/phases)에 바로 쓴다. 그래서 저장·Excel·PDF 가
       같은 값을 쓴다(별도 사본을 만들지 않는다).
   ========================================================================= */
(function () {
  var BASE_W = 900;          /* A4 양식의 기준 폭(px) — jsa.html 의 .jsa-preview-inner 와 같다 */
  var MIN_ZOOM = 1;          /* 1 = 창에 맞춤(더 줄이지 않는다) */
  var MAX_ZOOM = 4;          /* 400% */
  var STEP = 1.25;

  var pv = { zoom: 1, scale: 1, fit: 1 };

  function $(id) { return document.getElementById(id); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function num(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }

  function padX(el) {
    var cs = window.getComputedStyle(el);
    return num(cs.paddingLeft) + num(cs.paddingRight);
  }
  function fitScale(wrap) {
    var avail = wrap.clientWidth - padX(wrap);
    if (avail <= 0) return 1;
    return Math.min(1, avail / BASE_W);
  }

  /* ------------------------------------------------------------------
     공용 맞춤/확대 엔진 — 표준 미리보기와 「내 양식」 미리보기 모달이 같이 쓴다.
     opts: { wrap, stage, inner, label, baseW }
     ------------------------------------------------------------------ */
  function FitBox(opts) {
    var self = { zoom: 1, scale: 1 };
    function apply() {
      var wrap = opts.wrap, stage = opts.stage, inner = opts.inner;
      if (!wrap || !stage || !inner) return;
      var base = opts.baseW || BASE_W;
      var cs = window.getComputedStyle(wrap);
      var avail = wrap.clientWidth - padX(wrap);
      /* 안쪽에 실제로 그려진 폭이 기준보다 넓으면(양식이 넓은 경우) 그 폭을 기준으로 삼는다 */
      var natural = Math.max(base, inner.scrollWidth || base, inner.offsetWidth || base);
      var fit = avail > 0 ? Math.min(1, avail / natural) : 1;
      self.fit = fit;
      self.scale = fit * self.zoom;
      inner.style.transformOrigin = 'top left';
      inner.style.transform = 'scale(' + self.scale + ')';
      stage.style.width = Math.round(natural * self.scale) + 'px';
      stage.style.height = Math.round((inner.offsetHeight || 0) * self.scale) + 'px';
      stage.style.overflow = 'hidden';
      /* 창보다 좁으면(축소 배율) 가운데로 — 인쇄 미리보기처럼 보이게 */
      stage.style.marginLeft = 'auto';
      stage.style.marginRight = 'auto';
      /* 표준 미리보기는 폭이 900 이므로 기준 폭을 다시 잡아 준다(내 양식은 스스로 넓이를 잰다) */
      if (opts.baseW) inner.style.width = opts.baseW + 'px';
      if (opts.label) {
        opts.label.textContent = Math.round(self.zoom * 100) + '%';
        opts.label.title = '창에 맞춤 = 100% · 실제 배율 ' + Math.round(self.scale * 100) + '%';
      }
      return self;
    }
    self.apply = apply;
    self.setZoom = function (z) { self.zoom = clamp(z, MIN_ZOOM, MAX_ZOOM); return apply(); };
    self.zoomIn = function () { return self.setZoom(self.zoom * STEP); };
    self.zoomOut = function () { return self.setZoom(self.zoom / STEP); };
    self.fitToWidth = function () { return self.setZoom(1); };
    self.reflow = function () { return apply(); };
    return self;
  }

  function dist2(t) {
    var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /* 손가락 두 개로 벌려 확대(모바일) · ctrl+휠(데스크톱 트랙패드 핀치) */
  function bindGestures(box, el) {
    if (!el) return;
    var startDist = 0, startZoom = 1, active = false;
    el.addEventListener('touchstart', function (e) {
      if (e.touches && e.touches.length === 2) {
        active = true; startDist = dist2(e.touches); startZoom = box.zoom;
      }
    }, { passive: true });
    el.addEventListener('touchmove', function (e) {
      if (!active || !e.touches || e.touches.length !== 2) return;
      var d = dist2(e.touches);
      if (!startDist || !d) return;
      if (e.cancelable) e.preventDefault();      /* 페이지 확대 대신 미리보기 확대 */
      box.setZoom(startZoom * (d / startDist));
    }, { passive: false });
    el.addEventListener('touchend', function (e) {
      if (!e.touches || e.touches.length < 2) active = false;
    }, { passive: true });
    el.addEventListener('wheel', function (e) {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      box.setZoom(box.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    }, { passive: false });
  }

  /* ======================================================================
     1) 표준 양식 미리보기 — 창에 맞춤 · 확대/축소
     ====================================================================== */
  var std = null;

  function stdBox() {
    var wrap = $('previewWrap'), stage = $('previewStage'), inner = $('previewInner');
    if (!wrap || !stage || !inner) return null;
    if (!std) {
      std = FitBox({ wrap: wrap, stage: stage, inner: inner, label: $('pvZoomLabel'), baseW: BASE_W });
      bindGestures(std, wrap);
    }
    return std;
  }

  function refreshStd() {
    var box = stdBox();
    if (box) box.reflow();
  }

  function initZoomUI() {
    var box = stdBox();
    if (!box) return;
    var zi = $('pvZoomIn'), zo = $('pvZoomOut'), zf = $('pvFit');
    if (zi) zi.addEventListener('click', function () { box.zoomIn(); });
    if (zo) zo.addEventListener('click', function () { box.zoomOut(); });
    if (zf) zf.addEventListener('click', function () {
      box.fitToWidth();
      if ($('previewWrap')) $('previewWrap').scrollLeft = 0;
    });
    /* 미리보기 내용이 다시 그려지면(분석·저장·수정) 배율을 유지한 채 높이만 다시 잰다 */
    var inner = $('previewInner');
    if (inner && window.MutationObserver) {
      new MutationObserver(function () { refreshStd(); }).observe(inner, { childList: true, subtree: false });
    }
    var wrap = $('previewWrap');
    if (wrap && window.ResizeObserver) {
      try { new ResizeObserver(function () { refreshStd(); }).observe(wrap); } catch (e) { /* ignore */ }
    }
    window.addEventListener('resize', refreshStd);
    window.addEventListener('orientationchange', function () { setTimeout(refreshStd, 250); });
    window.addEventListener('jsa:new-doc', function () { box.fitToWidth(); });
    setTimeout(refreshStd, 300);
  }

  /* ======================================================================
     2) 미리보기 안에서 직접 수정
     ====================================================================== */
  var editing = null;      /* {td, original, cancelled} */
  var committing = false;

  function state() { return (window.JSA && JSA.state) || null; }
  function doc() { var s = state(); return s ? s.doc : null; }

  function plainText(td) {
    /* 근거 줄(.ev)은 수정 대상이 아니다 — 화면에서만 잠시 숨긴다 */
    var clone = td.cloneNode(true);
    var evs = clone.querySelectorAll('.ev');
    for (var i = 0; i < evs.length; i++) evs[i].parentNode.removeChild(evs[i]);
    return String(clone.innerText || clone.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+$/, '');
  }

  function placeCaretEnd(el) {
    try {
      var r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    } catch (e) { /* ignore */ }
  }

  function setMetaInput(field, value) {
    var map = (window.JSA && JSA.metaInputs) || {};
    var id = map[field];
    var el = id ? $(id) : null;
    if (!el) return false;
    el.value = value;
    try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { /* ignore */ }
    return true;
  }

  function writeCell(td, value) {
    var kind = td.getAttribute('data-edit');
    var d = doc();
    if (!d) return false;
    var changed = false;

    if (kind === 'row') {
      var pi = Number(td.getAttribute('data-pi'));
      var ri = Number(td.getAttribute('data-ri'));
      var hi = Number(td.getAttribute('data-hi') || 0);
      var field = td.getAttribute('data-field');
      var phase = d.phases && d.phases[pi];
      if (!phase) return false;
      if (!(ri >= 0)) {
        /* 빈 단계(행이 하나도 없던 곳)를 눌렀다 — 그 자리에 새 행을 만든다 */
        phase.rows = phase.rows || [];
        phase.rows.push({ task: '', hazard: '', measure: '', evidence: '', hazards: [{ hazard: '', measure: '' }] });
        ri = phase.rows.length - 1;
      }
      var row = phase.rows[ri];
      if (!row) return false;
      if (!Array.isArray(row.hazards) || !row.hazards.length) row.hazards = [{ hazard: row.hazard || '', measure: row.measure || '' }];
      if (field === 'task') {
        changed = String(row.task || '') !== value;
        row.task = value;
      } else {
        var pair = row.hazards[hi] || (row.hazards[hi] = { hazard: '', measure: '' });
        changed = String(pair[field] || '') !== value;
        pair[field] = value;
      }
      if (window.JSA && JSA.syncRow) JSA.syncRow(row);
      if (window.JSA && JSA.renderPhases) JSA.renderPhases();
      return changed;
    }

    if (kind && kind.indexOf('meta.') === 0) {
      /* 헤더의 Date · Doc. No. · Revision · 작업명 — data-edit="meta.날짜필드" */
      var key = kind.slice(5);
      if (!key) return false;
      return setMetaInput(key, value);
    }

    if (kind === 'item') {
      var item = td.getAttribute('data-item');
      if (item === 'flow') {
        var lines = String(value).split('\n').map(function (s) { return s.replace(/^\s*\d+[.)]\s*/, '').trim(); })
          .filter(function (s) { return s.length; });
        if (!lines.length) lines = [''];
        d.flow = lines;
        if (window.JSA && JSA.renderFlow) JSA.renderFlow();
        return true;
      }
      if (item === 'process') {
        /* 화면에는 「사업장 · 공정」으로 합쳐 보인다 → 나눠서 각 입력칸에 되돌린다 */
        var parts = String(value).split('·').map(function (s) { return s.trim(); }).filter(function (s) { return s.length; });
        if (parts.length >= 2) {
          setMetaInput('site', parts[0]);
          setMetaInput('process', parts.slice(1).join(' · '));
        } else {
          setMetaInput('process', parts[0] || '');
        }
        return true;
      }
      if (item === 'summary') {
        /* 작업개요 칸은 일자·부서·설비 같은 줄을 덧붙여 보여 준다 → 첫 덩어리를 개요로 쓴다 */
        var first = String(value).split(/\n\s*\n/)[0] || '';
        return setMetaInput('taskSummary', first.trim());
      }
      if (item === 'taskName') return setMetaInput('taskName', value);
      if (item === 'ppe') return setMetaInput('ppe', value);
      if (item === 'tools') return setMetaInput('tools', value);
      return false;
    }
    return false;
  }

  function finishEdit(commit) {
    var ed = editing;
    if (!ed) return;
    editing = null;
    var td = ed.td;
    var value = commit ? plainText(td) : ed.original;
    td.removeAttribute('contenteditable');
    td.removeAttribute('data-editing');
    var changed = false;
    if (commit) {
      changed = writeCell(td, value);
      if (changed && window.JSA && JSA.markEdited) JSA.markEdited();
    }
    /* 원래 모습으로 다시 그린다(근거 줄·번호 매기기·승인 띠까지 한 번에 정리) */
    committing = true;
    try {
      if (window.JSA && JSA.renderPreview) JSA.renderPreview();
      try { window.dispatchEvent(new CustomEvent('jsa:doc-changed')); } catch (e) { /* ignore */ }
    } finally {
      committing = false;
    }
    setTimeout(refreshStd, 0);
    if (changed && window.JSA && JSA.toast) JSA.toast('미리보기에서 고친 내용을 반영했습니다.', 'ok');
  }

  function beginEdit(td) {
    if (editing || committing) return;
    if (!doc()) return;
    var value = plainText(td);
    editing = { td: td, original: value };
    td.textContent = value;                       /* 근거 줄·꾸밈을 잠시 걷어 내고 글자만 */
    td.setAttribute('contenteditable', 'true');
    td.setAttribute('data-editing', '1');
    try { td.focus({ preventScroll: true }); } catch (e) { td.focus(); }
    placeCaretEnd(td);
  }

  /* ======================================================================
     2-1) 터치 기기용 칸 수정 시트 — iOS Safari 는 작은 글자 칸(contenteditable·input)에
     포커스하면 화면을 확대해 버린다. 그래서 손가락 기기에서는 누른 칸의 내용을
     하단 시트(16px 글자)로 받아 적용한다. 결과는 인라인 수정과 같은 경로를 쓴다.
     ====================================================================== */
  var sheet = { td: null };
  function isTouch() {
    try {
      if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
      if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) return false;
    } catch (e) { /* ignore */ }
    return 'ontouchstart' in window && navigator.maxTouchPoints > 0;
  }
  function cellTitle(td) {
    var kind = td.getAttribute('data-edit') || '';
    if (kind === 'row') {
      var field = td.getAttribute('data-field');
      var pi = Number(td.getAttribute('data-pi'));
      var names = { task: '작업 내용', hazard: '위험 요소', measure: '안전 대책' };
      var ph = ['1. 작업전', '2. 작업시', '3. 작업종료 후'][pi] || ('단계 ' + (pi + 1));
      return ph + ' · ' + (names[field] || '항목');
    }
    if (kind === 'item') {
      var row = td.parentNode;
      var lbl = row && row.querySelector ? row.querySelector('.item-label') : null;
      return (lbl && lbl.textContent ? lbl.textContent.trim() : '기본정보') + ' 수정';
    }
    if (kind.indexOf('meta.') === 0) {
      var map = { 'meta.date': '작업일자', 'meta.docNo': 'Doc. No.', 'meta.rev': 'Revision No.', 'meta.taskName': '작업명' };
      return (map[kind] || '문서 정보') + ' 수정';
    }
    return '칸 수정';
  }
  function openSheet(td) {
    if (!$('pvEditSheet')) { beginEdit(td); return; }
    sheet.td = td;
    var t = $('pvEditTitle'); if (t) t.textContent = cellTitle(td);
    var ta = $('pvEditText'); if (ta) ta.value = plainText(td);
    $('pvEditSheet').classList.remove('hidden');
    setTimeout(function () { if (ta) { try { ta.focus({ preventScroll: true }); } catch (e) { ta.focus(); } } }, 60);
  }
  function closeSheet() {
    if ($('pvEditSheet')) $('pvEditSheet').classList.add('hidden');
    sheet.td = null;
  }
  function applySheet() {
    var td = sheet.td;
    if (!td) { closeSheet(); return; }
    var ta = $('pvEditText');
    var value = ta ? String(ta.value).replace(/\s+$/, '') : '';
    var changed = false;
    try { changed = writeCell(td, value); } catch (e) { console.error(e); }
    closeSheet();
    if (changed && window.JSA && JSA.markEdited) JSA.markEdited();
    try {
      if (window.JSA && JSA.renderPreview) JSA.renderPreview();
      window.dispatchEvent(new CustomEvent('jsa:doc-changed'));
    } catch (e) { /* ignore */ }
    setTimeout(refreshStd, 0);
    if (changed && window.JSA && JSA.toast) JSA.toast('미리보기에서 고친 내용을 반영했습니다.', 'ok');
  }
  function bindSheet() {
    var s = $('pvEditSheet');
    if (!s) return;
    var save = $('pvEditSave'), cancel = $('pvEditCancel'), close = $('pvEditClose'), ta = $('pvEditText');
    if (save) save.addEventListener('click', applySheet);
    if (cancel) cancel.addEventListener('click', closeSheet);
    if (close) close.addEventListener('click', closeSheet);
    if (ta) ta.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); applySheet(); }
      if (e.key === 'Escape') { e.preventDefault(); closeSheet(); }
    });
  }

  function bindInlineEdit() {
    var inner = $('previewInner');
    if (!inner) return;
    inner.addEventListener('click', function (e) {
      var td = e.target && e.target.closest ? e.target.closest('td[data-edit]') : null;
      if (!td || !inner.contains(td)) return;
      if (td.getAttribute('contenteditable') === 'true') return;
      if (isTouch()) { openSheet(td); return; }   /* iPhone: iOS 가 화면을 확대해 버리지 않도록 시트로 */
      beginEdit(td);
    });
    inner.addEventListener('keydown', function (e) {
      var td = e.target && e.target.closest ? e.target.closest('td[data-edit][contenteditable="true"]') : null;
      if (!td) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        finishEdit(false);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && td.getAttribute('data-single') === '1') {
        e.preventDefault();
        finishEdit(true);
        return;
      }
      /* 여러 줄 칸(작업명·위험요소·안전대책·Flow)은 Enter 로 줄을 바꾸고,
         Ctrl/Cmd+Enter 로 확정한다 */
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        finishEdit(true);
      }
    });
    inner.addEventListener('focusout', function (e) {
      var td = e.target && e.target.closest ? e.target.closest('td[data-edit][contenteditable="true"]') : null;
      if (!td || !editing) return;
      finishEdit(true);
    });
  }

  /* ====================================================================== */
  function init() {
    if (!$('previewWrap')) return;
    initZoomUI();
    bindSheet();
    bindInlineEdit();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  /* 다른 모듈(내 양식 미리보기 모달)이 같은 맞춤 엔진을 쓴다 */
  window.JSAPreview = {
    FitBox: FitBox,
    bindGestures: bindGestures,
    baseWidth: BASE_W,
    refresh: refreshStd
  };
})();
