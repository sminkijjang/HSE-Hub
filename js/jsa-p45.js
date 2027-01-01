/* ============================================================================
   HSE-Hub AI JSA — Phase 4 · 5 (독립 모듈)
     Phase 4 : AI 영상 분석 — 브라우저에서 프레임 5~20장 추출(원본 영상 전송 없음)
     Phase 5 : 승인 워크플로(임시저장 → 검토완료 → 승인완료 / 반려) · 이력·통계 대시보드

   · js/jsa.js(Phase 1·2·3)를 고치지 않고 그 위에 얹는다.
     - 상단 기능 탭 ⑤ · ⑥ 카드를 이 파일이 만들고, 화면(#viewVideo · #viewDash)도 만든다.
     - AI 분석 결과는 기존 편집기(섹션 3)·표준 양식(섹션 4)으로 그대로 넘긴다
       (window.JSA.p45.applyExternal — jsa.js 가 공개한 최소 연결점).
   · 원칙
     - 원본 영상·사진은 서버로 보내지 않는다. 브라우저가 뽑은 JPEG 프레임만 AI 로 간다.
     - 저장은 기존 정책대로 320px 경량 썸네일만(대표 3~5장).
     - 승인 이력은 Supabase jsa_documents.workflow(JSONB) 에 본인 문서로만 기록된다.
   ========================================================================== */
'use strict';
(function () {
  var P45 = window.JSAP45 = {};
  /* 로그인 토큰 헤더 — 서버 공통 보안 관문(SEC-05A)이 서명·만료·회원 등급을 검증한다 */
  function authHeaders() {
    try { return (window.HSEAuth && window.HSEAuth.authHeaders) ? window.HSEAuth.authHeaders() : {}; } catch (e) { return {}; }
  }

  /* Issue #34 FIX03 — BYOK 전환·인증 실패 상태에서 사이트 기본 AI 로 묵시 fallback 금지(명시 차단) */
  function hseP45ByokBlockInfo() {
    var B = window.HSEBYOK;
    if (!B || typeof B.analysisAllowed !== 'function' || typeof B.state !== 'function' || typeof B.payload !== 'function') return { blocked: true, reason: 'auth-unavailable' };
    var ok = true;
    try {
      if (typeof B.analysisAllowed === 'function' && B.analysisAllowed() !== true) ok = false;
      if (ok && typeof B.state === 'function') { var st = B.state(); if (st && st.blocked === true) ok = false; }
      if (ok && typeof B.blocked === 'function') { var b = B.blocked(); if (b && b.blocked === true) ok = false; }
    } catch (e) { return { blocked: true, reason: 'auth-error' }; }
    return ok ? null : { blocked: true, reason: 'auth' };
  }
  var HSEP45_BYOK_BLOCK_NOTICE = '로그인 정보를 확인하는 중입니다. 계정 확인이 끝나면 다시 시도해 주세요. 계정 확인 전에는 사이트 기본 AI로 자동 전환하지 않습니다.';

  /* ------------------------------------------------------------------ 설정 */
  var CFG = P45.config = {
    api: '/api/jsa-analyze',
    supabaseUrl: 'https://brvimcswnwizbmipukpe.supabase.co',
    supabaseKey: 'sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe',
    videoMaxMB: 200,          /* 원본 파일 상한(브라우저 안에서만 읽는다) */
    frameMaxSide: 960,        /* 상세 선택에서도 작은 구조를 확인할 수 있도록 과도한 축소 방지 */
    frameQuality: 0.65,       /* 0.72→0.65: 현장 판독에 필요한 경계·표지는 유지, 전송량은 줄인다 */
    thumbPx: 320,             /* 저장하는 경량 썸네일 긴 변 */
    thumbQuality: 0.55,
    defaultFrames: 6,         /* 8→6: 3단계(작업전·작업시·종료 후)마다 2장씩 남기며 전송량·분석 시간을 줄인다 */
    minFrames: 5,             /* 5장까지 고를 수 있다 — 빠른 확인용 */
    maxFrames: 20,
    frameAttempts: 3,         /* 프레임 1장당 시도 횟수(재시도 포함) */
    seekTolMin: 1.5,          /* 목표 시각 허용 오차의 최소값(초) */
    seekTolRatio: 0.6,        /* 허용 오차 = 프레임 간격 × 이 비율 (최소값보다 작으면 최소값) */
    blackMaxLum: 16,          /* 모든 샘플 픽셀 휘도가 이 값 이하 → 검은 프레임 */
    flatSd: 1.2,              /* 샘플 휘도 표준편차가 이 값 미만 → 단색(빈) 프레임 */
    samplePx: 24,             /* 빈 프레임 판별용 샘플 격자(24×24) */
    saveThumbs: 4,            /* 문서에 남기는 대표 프레임 수 */
    statusKey: 'hse.jsa.p45.status.v1'
  };

  var PHASES = ['1. 작업전', '2. 작업시', '3. 작업종료 후'];
  var STATUS = {
    draft: { key: 'draft', label: '임시저장', chip: 'bg-amber-100 text-amber-800 border border-amber-200', color: '#F59E0B' },
    reviewed: { key: 'reviewed', label: '검토완료', chip: 'bg-emerald-100 text-emerald-700 border border-emerald-200', color: '#10B981' },
    approved: { key: 'approved', label: '승인완료', chip: 'bg-sky-100 text-sky-700 border border-sky-200', color: '#0284C7' },
    rejected: { key: 'rejected', label: '반려', chip: 'bg-rose-100 text-rose-700 border border-rose-200', color: '#E11D48' }
  };
  var VIDEO_RE = /\.(mp4|mov|m4v|webm|ogv|ogg)$/i;

  /* ------------------------------------------------------------------ 도구 */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function trim(s) { return String(s == null ? '' : s).replace(/^\s+|\s+$/g, ''); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(sec) {
    sec = Math.max(0, Number(sec) || 0);
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
    return (h ? h + ':' + pad2(m) : pad2(m)) + ':' + pad2(s);
  }
  function fmtFrameTime(sec) {
    var ms = Math.max(0, Math.round((Number(sec) || 0) * 1000));
    return fmtTime(Math.floor(ms / 1000)) + '.' + ('00' + (ms % 1000)).slice(-3);
  }
  /* AI·문서에 적는 시각 표기 — 파일명에 쓸 수 없는 ':' 대신 한글 단위를 쓴다 */
  function fmtStamp(ts) {
    var p = String(ts || '0:00').split(':');
    var h = p.length > 2 ? Number(p[0]) : 0;
    var m = Number(p.length > 2 ? p[1] : p[0]) || 0;
    var seconds = String(p.length > 2 ? p[2] : p[1] || '0').split('.');
    var s = Number(seconds[0]) || 0;
    var fraction = seconds.length > 1 ? '.' + (seconds[1] + '000').slice(0, 3) : '';
    return (h ? h + '시간' : '') + pad2(m) + '분' + pad2(s) + fraction + '초';
  }
  /* 프레임 시각을 서버 frameTimestamps 계약인 초(숫자)로 바꾼다.
     화면·저장용 f.ts(fmtTime 문자열, 예: '00:03')는 그대로 두고 요청에만 숫자 초를 보낸다. */
  function frameSeconds(f) {
    if (!f) return null;
    if (typeof f.t === 'number' && isFinite(f.t) && f.t >= 0 && f.t <= 86400) return Math.round(f.t * 1000) / 1000;
    var ts = String(f.ts == null ? '' : f.ts);
    var m = /^(\d{2}):(\d{2}(?:\.\d{1,3})?)$/.exec(ts);
    if (m) {
      var mm = Number(m[1]), ss = Number(m[2]);
      if (mm > 59 || ss >= 60) return null;
      return mm * 60 + ss;
    }
    m = /^(\d{1,2}):(\d{2}):(\d{2}(?:\.\d{1,3})?)$/.exec(ts);
    if (m) {
      var hh = Number(m[1]), mi = Number(m[2]), se = Number(m[3]);
      if (mi > 59 || se >= 60) return null;
      var t = hh * 3600 + mi * 60 + se;
      return t <= 86400 ? t : null;
    }
    return null;
  }
  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n > 1048576) return (Math.round(n / 104857) / 10) + 'MB';
    if (n > 1024) return Math.round(n / 1024) + 'KB';
    return n + 'B';
  }
  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function lsGet(key, fallback) {
    try { var s = window.localStorage.getItem(key); return s ? JSON.parse(s) : fallback; } catch (e) { return fallback; }
  }
  function lsSet(key, val) {
    try { window.localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }

  var toastTimer = null;
  function toast(msg, kind) {
    var el = $('toast');
    if (!el) { return; }
    el.textContent = msg;
    el.className = 'fixed left-1/2 -translate-x-1/2 bottom-5 z-50 px-4 py-2.5 rounded-xl text-white text-[12.5px] font-semibold shadow-xl ' +
      (kind === 'err' ? 'bg-rose-600' : kind === 'warn' ? 'bg-amber-600' : 'bg-navy-900');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.className = 'fixed left-1/2 -translate-x-1/2 bottom-5 z-50 hidden px-4 py-2.5 rounded-xl bg-navy-900 text-white text-[12.5px] font-semibold shadow-xl';
    }, 3200);
  }

  /* ======================================================================
     1) 상단 탭 ⑤ · ⑥ + 화면 골격
     ====================================================================== */
  function tabCard(n, key, title, desc, chipTone) {
    return '<button type="button" data-tab="' + key + '" class="tab-btn text-left card p-3 sm:p-3.5">' +
      '<div class="flex items-center gap-2 mb-1">' +
      '<span class="w-6 h-6 rounded-lg bg-navy-900 text-white text-[11px] font-black flex items-center justify-center">' + n + '</span>' +
      '<span class="text-[12.5px] font-bold t-title">' + title + '</span></div>' +
      '<p class="hidden sm:block text-[11px] text-slate-500 leading-snug">' + desc + '</p>' +
      '<span class="chip mt-1.5 ' + chipTone + '">NEW</span></button>';
  }

  /* Issue #34 — 첫 화면은 「새 JSA 작성 · 기존 JSA」 두 갈래만 둔다.
     AI 영상은 새 작성 흐름 안의 선택(첨부 방식)으로, 승인·이력은 권한 있는 별도 영역으로 옮겼다.
     탭 카드를 새로 만들지 않는다. */
  function buildTabs() { /* no-op: 중복 진입점 제거 */ }

  function viewHtmlVideo() {
    return '<div id="viewVideo" class="hidden">' +
      /* --- 1. 영상 선택 ------------------------------------------------- */
      '<section class="card p-4 sm:p-5 mb-5">' +
      '<div class="flex flex-wrap items-start justify-between gap-2">' +
      '<div class="min-w-0">' +
      '<h2 class="text-base font-bold flex items-center gap-2">' +
      '<span class="w-6 h-6 rounded-lg bg-navy-900 text-white text-[11px] font-black flex items-center justify-center">2</span>' +
      '영상 상세 설정 — 프레임 선택</h2>' +
      '<p class="text-[11.5px] text-slate-500 mt-0.5">작업 영상을 올리면 <b>브라우저에서 장면 5~20장을 뽑아</b> 확인할 수 있습니다. 현재 외부 AI 이미지 전송은 보안 정책으로 차단됩니다. ' +
      '<b>원본 영상은 서버로 전송·저장하지 않아</b> 저장 비용이 들지 않습니다.</p></div>' +
      '<span class="chip bg-sky-50 text-sky-700 border border-sky-200 shrink-0">MP4 · MOV · WEBM</span></div>' +
      '<div id="vDropZone" role="button" tabindex="0" class="mt-3 rounded-xl border-2 border-dashed border-slate-300 hover:border-amber-400 bg-slate-50 hover:bg-amber-50/40 transition p-5 text-center cursor-pointer">' +
      '<svg viewBox="0 0 24 24" fill="none" class="w-7 h-7 mx-auto text-slate-400" aria-hidden="true"><path d="M4 6.5A2.5 2.5 0 016.5 4h7A2.5 2.5 0 0116 6.5v11A2.5 2.5 0 0113.5 20h-7A2.5 2.5 0 014 17.5v-11z" stroke="currentColor" stroke-width="1.7"/><path d="M16 10l4.2-2.4v8.8L16 14" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>' +
      '<p class="mt-1 text-[12.5px] font-semibold text-slate-700">작업 영상을 끌어다 놓거나 눌러서 선택</p>' +
      '<p class="text-[11px] text-slate-500 mt-0.5">휴대폰 촬영 영상(MP4·MOV) 권장 · ' + CFG.videoMaxMB + 'MB 이하 · 프레임은 브라우저 안에서만 만들어집니다</p>' +
      '<input id="vFileInput" type="file" accept="video/mp4,video/quicktime,video/webm,video/x-m4v,.mp4,.mov,.m4v,.webm" class="hidden"></div>' +
      '<div id="vErr" class="hidden mt-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-[12px] leading-relaxed text-rose-800"></div>' +
      '<div id="vMeta" class="hidden mt-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11.5px] text-slate-700"></div>' +
      '</section>' +
      /* --- 2. 추출된 프레임 -------------------------------------------- */
      '<section id="vFramesSec" class="card p-4 sm:p-5 mb-5 hidden">' +
      '<div class="flex flex-wrap items-center justify-between gap-2">' +
      '<h2 class="text-[14px] font-bold flex items-center gap-2">추출된 프레임 <span id="vFrameCountTxt" class="text-[11px] font-semibold text-slate-400"></span></h2>' +
      '<div class="flex flex-wrap items-center gap-1.5">' +
      '<button id="vMaskAll" type="button" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11.5px]">🙂 사람 전체 자동 가리기</button>' +
      '<label class="text-[11px] text-slate-500" for="vCount">프레임 수</label>' +
      '<select id="vCount" class="fld mono" style="width:auto;padding:.25rem .4rem;font-size:11.5px">' +
      '<option value="5">5장</option><option value="6" selected>6장</option><option value="10">10장</option><option value="14">14장</option><option value="20">20장</option></select>' +
      '<button id="vReextract" type="button" class="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-[11.5px]">🔄 다시 추출</button>' +
      '</div></div>' +
      /* 오디오 제외 — 프레임 이미지만 보낸다(원본 영상·소리는 전송 경로 자체가 없다). */
      '<div class="mt-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 flex items-start gap-2">' +
      '<input id="vAudioExclude" type="checkbox" checked disabled class="mt-0.5 w-4 h-4 accent-emerald-600" aria-label="오디오 제외 전송">' +
      '<span class="text-[11px] leading-relaxed text-emerald-900"><b>🔇 오디오(음성·사내 방송) 제외 — 항상 켜짐.</b> ' +
      '이 브라우저는 <b>프레임 이미지만</b> 만들고, 원본 영상과 소리는 서버로 전송되지 않습니다. ' +
      '가림 도구가 지원되는 경우 얼굴 등 민감정보를 가릴 수 있습니다. 자동 가림의 성공 여부를 확인하세요. 이미지 전송은 현재 차단됩니다.</span></div>' +
      '<div id="vFrameGrid" class="mt-2.5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2"></div>' +
      '<p class="mt-1.5 text-[10.5px] text-slate-400">시간 순서대로 장면을 확인할 수 있습니다. 현재 AI 이미지 전송은 차단됩니다. 필요 없는 장면은 ✕ 로 빼세요. 영상 자체는 저장되지 않고, 저장 시에는 대표 3~5장만 경량 썸네일로 남습니다.</p>' +
      '</section>' +
      /* 공통 작업정보·모드·AI 키는 새 JSA 작성의 단일 입력을 사용한다. */
      '<section class="card p-3 mb-3">' +
      '<p class="text-[12px] text-slate-600">위에서 입력한 작업명·상세정보·작성 모드·AI 키가 그대로 사용됩니다. <a class="font-bold underline" href="#quickStart">작업정보 확인</a></p>' +
            '<div class="mt-3.5 flex flex-col sm:flex-row sm:items-center gap-2.5">' +
      '<button id="vAnalyze" type="button" class="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white font-bold text-[13px] shadow-lg shadow-orange-600/20 transition active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed">' +
      '<svg viewBox="0 0 24 24" fill="none" class="w-4 h-4" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>' +
      '<span id="vAnalyzeText">영상 AI 분석 실행</span></button>' +
      '<button id="vCancelAnalyze" type="button" class="hidden px-3 py-2 rounded-xl border border-rose-300 bg-white text-rose-700 font-bold text-[12px]">분석 취소</button>' +
      '<p id="vHint" class="text-[11px] text-slate-500">프레임을 한 장 이상 선택하고 위쪽 공통 작업명을 입력하세요.</p></div>' +
      '<div id="vAnalyzeStatus" class="hidden mt-2.5 rounded-xl border p-3 text-[12px]"></div>' +
      '</section></div>';
  }

  function viewHtmlDash() {
    return '<div id="viewDash" class="hidden">' +
      '<section class="card p-4 sm:p-5 mb-5">' +
      '<div class="flex flex-wrap items-start justify-between gap-2">' +
      '<div class="min-w-0"><h2 class="text-base font-bold flex items-center gap-2">' +
      '<span class="w-6 h-6 rounded-lg bg-navy-900 text-white text-[11px] font-black flex items-center justify-center">6</span>' +
      '승인 · 이력 대시보드</h2>' +
      '<p class="text-[11.5px] text-slate-500 mt-0.5">JSA 상태(임시저장 → 검토완료 → 승인완료 / 반려)를 한 화면에서 관리하고, 통계·이력으로 현황을 봅니다.</p></div>' +
      '<button id="dRefresh" type="button" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-[12px]">🔄 새로고침</button></div>' +
      '<div id="dAuth" class="mt-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11.5px] text-slate-600">저장소 확인 중…</div>' +
      '<div class="mt-3 rounded-xl border border-slate-200 bg-white p-2.5">' +
      '<p class="text-[11.5px] font-bold text-slate-700 mb-1.5">결재자 이름 <span class="text-[10.5px] font-medium text-slate-400">— 이 브라우저에만 기억합니다(문서에 표시명으로 기록)</span></p>' +
      '<div class="grid grid-cols-1 sm:grid-cols-3 gap-2">' +
      '<div><label class="lbl" for="dAuthor">작성자</label><input id="dAuthor" class="fld" type="text" placeholder="예: 김작성"></div>' +
      '<div><label class="lbl" for="dReviewer">검토자</label><input id="dReviewer" class="fld" type="text" placeholder="예: 이검토"></div>' +
      '<div><label class="lbl" for="dApprover">승인자</label><input id="dApprover" class="fld" type="text" placeholder="예: 박승인"></div>' +
      '</div></div>' +
      '</section>' +
      '<section class="mb-5"><div id="dKpi" class="grid grid-cols-2 sm:grid-cols-5 gap-2"></div></section>' +
      '<section class="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-5">' +
      '<div class="card p-4 sm:p-5"><h3 class="text-[13px] font-bold mb-2">작성 모드 비율</h3><div id="dMode"></div></div>' +
      '<div class="card p-4 sm:p-5"><h3 class="text-[13px] font-bold mb-2">빈출 위험요인 TOP 5</h3><div id="dHazard"></div></div>' +
      '<div class="card p-4 sm:p-5"><h3 class="text-[13px] font-bold mb-2">공정별 JSA 분포</h3><div id="dProcess"></div></div>' +
      '<div class="card p-4 sm:p-5"><h3 class="text-[13px] font-bold mb-2">설비별 JSA 분포</h3><div id="dEquip"></div></div>' +
      '</section>' +
      '<section class="card p-4 sm:p-5 mb-5"><h3 class="text-[13px] font-bold mb-2">최근 변경 이력</h3><div id="dTimeline"></div></section>' +
      '<section class="card p-4 sm:p-5 mb-5">' +
      '<div class="flex flex-wrap items-center justify-between gap-2 mb-2">' +
      '<h3 class="text-[13px] font-bold">문서 목록 <span id="dCount" class="text-[11px] font-semibold text-slate-400"></span></h3>' +
      '<div id="dFilters" class="flex flex-wrap gap-1.5"></div></div>' +
      '<div id="dList" class="space-y-2"></div></section>' +
      '</div>';
  }

  function buildViews() {
    if ($('viewVideo')) return;
    /* 전용 영상 분석은 새 JSA 작성 흐름 안(#videoDedicatedBox)의 선택으로 보존 */
    var vhost = $('videoDedicatedBox') || document.querySelector('main');
    if (vhost) vhost.insertAdjacentHTML('beforeend', viewHtmlVideo());
    /* 승인·이력 대시보드는 권한 있는 별도 영역(#viewAdmin) 안에 둔다 */
    var dhost = $('adminDashHost') || document.querySelector('main');
    if (dhost) dhost.insertAdjacentHTML('beforeend', viewHtmlDash());
  }

  /* ------------------------------------------------------------ 화면 전환 */
  function setFastMediaVisible(visible) {
    ['fastMediaInputs', 'fastMediaResult'].forEach(function (id) {
      var el = $(id); if (el) el.classList.toggle('hidden', !visible);
    });
    document.querySelectorAll('#attachModeSwitch [data-attach-mode]').forEach(function (b) {
      var on = b.getAttribute('data-attach-mode') === (visible ? 'photo' : 'video');
      b.classList.toggle('mode-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function hideP45Views() {
    setFastMediaVisible(true);
    ['viewVideo', 'viewDash'].forEach(function (id) { var el = $(id); if (el) el.classList.add('hidden'); });
    var box = $('videoDedicatedBox');
    if (box) box.classList.add('hidden');
  }
  /* 같은 흐름 안의 전용 영상 분석 선택을 연다 */
  function showVideoPanel() {
    if (window.JSA && JSA.state && (JSA.state.analyzing || JSA.state.busy)) {
      toast('현재 JSA 분석이 끝난 뒤 영상 상세 설정을 열어 주세요.', 'warn'); return false;
    }
    if (V.file && V.sourceEpoch !== (window.JSA && JSA.state ? JSA.state.docEpoch : 0)) resetVideoPanel();
    var v = $('viewVideo');
    if (!v) return false;
    if (window.JSA && JSA.setView && (!JSA.state || JSA.state.view !== 'new')) JSA.setView('new');
    var box = $('videoDedicatedBox');
    if (box) box.classList.remove('hidden');
    v.classList.remove('hidden');
    setFastMediaVisible(false);
    document.querySelectorAll('#attachModeSwitch [data-attach-mode]').forEach(function (b) {
      var on = b.getAttribute('data-attach-mode') === 'video';
      b.classList.toggle('mode-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    try { if (window.history && history.replaceState) history.replaceState(null, '', '#new'); } catch (e) { /* ignore */ }
    setTimeout(function () { if (v.scrollIntoView) { try { v.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* ignore */ } } }, 60);
    return true;
  }
  function collapseVideoPanel() {
    if (V.analyzing) { toast('영상 분석을 먼저 마쳐 주세요.', 'warn'); return false; }
    setFastMediaVisible(true);
    var v = $('viewVideo');
    if (v) v.classList.add('hidden');
    var box = $('videoDedicatedBox');
    if (box) box.classList.add('hidden');
    document.querySelectorAll('#attachModeSwitch [data-attach-mode]').forEach(function (b) {
      var on = b.getAttribute('data-attach-mode') === 'photo';
      b.classList.toggle('mode-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function cancelVideoAnalyze() {
    if (!V.analyzing) return;
    V.anToken = (V.anToken || 0) + 1;
    if (V.anCtl) { try { V.anCtl.abort(); } catch (e) {} }
    V.anCtl = null; V.analyzing = false;
    var btn = $('vAnalyze'), label = $('vAnalyzeText'), cancel = $('vCancelAnalyze');
    if (btn) btn.disabled = false;
    if (label) label.textContent = '영상 AI 분석 실행';
    if (cancel) cancel.classList.add('hidden');
    setVStatus('영상 분석을 취소했습니다. 선택한 프레임은 유지됩니다.', 'warn');
  }
  function resetVideoPanel() {
    V.anToken = (V.anToken || 0) + 1;
    if (V.anCtl) { try { V.anCtl.abort(); } catch (e) {} }
    V.anCtl = null; V.analyzing = false;
    disposeVideo(); V.file = null; V.frames = []; V.sourceEpoch = null;
    V.duration = 0; V.w = 0; V.h = 0;
    var btn = $('vAnalyze'), label = $('vAnalyzeText');
    if (btn) btn.disabled = false;
    if (label) label.textContent = '영상 AI 분석 실행';
    var cancel = $('vCancelAnalyze'); if (cancel) cancel.classList.add('hidden');
    clearVideoError(); renderVideoMeta(); renderFrames(); setVStatus('');
    collapseVideoPanel();
  }
  /* 승인·이력·관리 별도 영역 — 권한 있는 계정(정회원·관리자)만 연다 */
  function canAdmin() {
    try { return !!(window.JSA && typeof JSA.canUseAdmin === 'function' && JSA.canUseAdmin()); } catch (e) { return false; }
  }
  var _openingAdmin = false;
  function openAdmin(key) {
    if (!canAdmin()) {
      toast('승인·이력·관리 도구는 로그인한 정회원·관리자만 사용할 수 있습니다.', 'warn');
      return false;
    }
    var v = $('viewVideo'), d = $('viewDash');
    if (!d) return false;
    setFastMediaVisible(true);
    if (v) v.classList.add('hidden');
    var box = $('videoDedicatedBox'); if (box) box.classList.add('hidden');
    d.classList.remove('hidden');
    if (!_openingAdmin && window.JSA && JSA.setView && (!JSA.state || JSA.state.view !== 'admin')) {
      _openingAdmin = true;
      try { JSA.setView('admin'); } finally { _openingAdmin = false; }
    }
    ['viewNew', 'viewExisting'].forEach(function (id) { var el = $(id); if (el) el.classList.add('hidden'); });
    var admin = $('viewAdmin'); if (admin) admin.classList.remove('hidden');
    try { if (window.history && history.replaceState) history.replaceState(null, '', '#dashboard'); } catch (e) { /* ignore */ }
    if (window.scrollTo) window.scrollTo({ top: 0, behavior: 'smooth' });
    if (!_openingAdmin) { loadDash(false); syncApprovalBar(true); }
    return true;
  }
  function showP45(key) {
    if (key === 'video') return showVideoPanel();
    if (key === 'dashboard' || key === 'admin') return openAdmin('dashboard');
    return false;
  }

  function bindTabs() {
    /* 탭 클릭은 jsa.js 의 setView 가 맡는다(이 모듈은 탭을 만들거나 가로채지 않는다) */
    var h = (location.hash || '').replace('#', '');
    if (h === 'video') showVideoPanel();
    if (h === 'dashboard') openAdmin('dashboard');
  }

  /* ======================================================================
     2) 영상 → 프레임 추출 (브라우저 안에서만, 원본 전송 없음)

     · 세대(generation) — 새 파일 선택·「다시 추출」·프레임 수 변경이 생기면 V.gen 이 오르고,
       이전 세대의 비동기 루프·타이머·이벤트 대기는 즉시 중단된다(이전 작업이 새 결과를 덮지 않는다).
     · 정리 — 임시 <video>·blob URL·리스너·타이머는 disposeVideo() 한 곳에서 100% 정리한다.
     · 품질 — 목표 시각에서 크게 벗어난 프레임과 완전 검은/단색 빈 프레임은 성공으로 넣지 않고
       재시도한 뒤, 그래도 안 되면 '건너뜀(부분 실패)'으로 표시한다.
     · 기록 — 프레임 시각(t·ts)은 목표 시각이 아니라 추출 순간의 실제 video.currentTime 이다.
     ====================================================================== */
  var V = {
    file: null, url: null, el: null, duration: 0, w: 0, h: 0,
    frames: [], busy: false, count: CFG.defaultFrames, level: 'simple', analyzing: false,
    gen: 0,                 /* 세대 카운터 */
    timers: {},             /* 살아 있는 타이머 id → 1(timeout) · 2(interval) */
    listeners: [],          /* 등록한 이벤트 리스너 [el, name, fn, opts] */
    pending: [],            /* 진행 중인 비동기 대기 {gen, fn} — 세대가 바뀌면 fn 으로 즉시 중단 */
    lastExtract: null       /* 마지막 추출 결과 요약(안내·검증용) */
  };

  /* ----------------------------------------------------------------- 정리 도구 */
  function setT(fn, ms) {
    var id = setTimeout(function () { delete V.timers[id]; fn(); }, ms);
    V.timers[id] = 1;
    return id;
  }
  function setIv(fn, ms) {
    var id = setInterval(fn, ms);
    V.timers[id] = 2;
    return id;
  }
  function clearT(id) {
    if (!id) return;
    if (V.timers[id] === 2) clearInterval(id); else clearTimeout(id);
    delete V.timers[id];
  }
  function clearTimers() {
    var ids = Object.keys(V.timers);
    for (var i = 0; i < ids.length; i++) clearT(Number(ids[i]));
    V.timers = {};
  }
  function onEv(el, name, fn) {
    el.addEventListener(name, fn);
    V.listeners.push([el, name, fn]);
  }
  function offEv(el, name, fn) {
    try { el.removeEventListener(name, fn); } catch (e) { /* ignore */ }
    for (var i = V.listeners.length - 1; i >= 0; i--) {
      var r = V.listeners[i];
      if (r[0] === el && r[1] === name && r[2] === fn) V.listeners.splice(i, 1);
    }
  }
  function offAllEv() {
    for (var i = V.listeners.length - 1; i >= 0; i--) {
      var r = V.listeners[i];
      try { r[0].removeEventListener(r[1], r[2], r[3]); } catch (e) { /* ignore */ }
    }
    V.listeners = [];
  }
  function isStale(e) { return String((e && e.message) || e || '') === 'stale'; }

  /* 비동기 대기를 세대에 묶는다 — 세대가 바뀌면 fn() 이 불려 즉시 중단(stale)된다. */
  function trackAbort(gen, fn) {
    var rec = { gen: gen, fn: fn };
    V.pending.push(rec);
    return function () {
      var i = V.pending.indexOf(rec);
      if (i >= 0) V.pending.splice(i, 1);
    };
  }
  function abortPending(upToGen) {
    var keep = [], hit = [];
    V.pending.forEach(function (r) { (r.gen <= upToGen ? hit : keep).push(r); });
    V.pending = keep;
    hit.forEach(function (r) { try { r.fn(); } catch (e) { /* ignore */ } });
  }
  /* 새 세대를 연다. 이전 세대의 대기는 모두 즉시 중단된다. */
  function newGen() {
    var prev = V.gen;
    V.gen = prev + 1;
    abortPending(prev);
    return V.gen;
  }

  /* 어느 경로로 끝나든(메타데이터 실패·0장 실패·타임아웃·예외) 이 함수 하나로 흔적을 지운다. */
  function disposeVideo() {
    newGen();               /* 진행 중인 추출 루프·이벤트 대기 즉시 중단 */
    clearTimers();
    offAllEv();
    var el = V.el;
    if (el) {
      try { el.pause(); } catch (e) { /* ignore */ }
      try { el.removeAttribute('src'); } catch (e) { /* ignore */ }
      try { el.load(); } catch (e) { /* ignore */ }
      try { if (el.parentNode) el.parentNode.removeChild(el); } catch (e) { /* ignore */ }
    }
    if (V.url) { try { URL.revokeObjectURL(V.url); } catch (e) { /* ignore */ } }
    V.el = null; V.url = null; V.busy = false;
  }

  function setVStatus(html, kind) {
    var el = $('vAnalyzeStatus');
    if (!el) return;
    if (!html) { el.className = 'hidden mt-2.5 rounded-xl border p-3 text-[12px]'; el.innerHTML = ''; return; }
    el.className = 'mt-2.5 rounded-xl border p-3 text-[12px] ' + (kind === 'err'
      ? 'bg-rose-50 border-rose-200 text-rose-800'
      : kind === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
      : 'bg-slate-50 border-slate-200 text-slate-700');
    el.innerHTML = html;
  }

  function showVideoError(msg, hint) {
    var box = $('vErr');
    if (!box) return;
    box.className = 'mt-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-[12px] leading-relaxed text-rose-800';
    box.innerHTML = '<b>영상을 열지 못했습니다.</b><br>' + esc(msg) +
      (hint ? '<div class="mt-1.5 text-[11.5px]">' + hint + '</div>' : '') +
      '<div class="mt-1.5 text-[11px] text-rose-700/80">해결 방법: 휴대폰에서 찍은 영상을 그대로 올리거나, MP4(H.264) · WEBM 으로 변환해 다시 시도해 주세요. 사진만으로 분석하려면 ① 신규 JSA 작성 탭을 쓰시면 됩니다.</div>';
    var sec = $('vFramesSec'); if (sec) sec.classList.add('hidden');
  }
  function clearVideoError() {
    var box = $('vErr');
    if (box) { box.className = 'hidden mt-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-[12px]'; box.innerHTML = ''; }
  }

  function renderVideoMeta(extra) {
    var box = $('vMeta');
    if (!box) return;
    if (!V.file) { box.className = 'hidden mt-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11.5px] text-slate-700'; return; }
    box.className = 'mt-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11.5px] text-slate-700';
    box.innerHTML = '<div class="flex flex-wrap items-center gap-x-3 gap-y-1">' +
      '<span class="font-bold text-slate-800 truncate max-w-[16rem]">🎬 ' + esc(V.file.name) + '</span>' +
      '<span>길이 <b class="mono">' + (V.duration ? fmtTime(V.duration) : '—') + '</b></span>' +
      '<span>해상도 <b class="mono">' + (V.w ? V.w + '×' + V.h : '—') + '</b></span>' +
      '<span>크기 <b class="mono">' + fmtBytes(V.file.size) + '</b></span>' +
      '<span class="text-slate-400">원본은 전송·저장하지 않습니다</span></div>' +
      (extra ? '<p class="mt-1 text-[11px] text-slate-500">' + extra + '</p>' : '');
  }

  /* iOS Safari(WebKit)는 DOM 에 붙지 않은 <video> 로는 디코딩·구간 이동을 거의 하지 않는다.
     화면에는 보이지 않게(2px·투명) body 에 붙여 디코더가 실제로 움직이게 한다.
     display:none 은 디코딩을 멈추므로 쓰지 않는다. */
  function mountVideo(el) {
    try {
      el.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;';
      el.setAttribute('aria-hidden', 'true');
      el.setAttribute('tabindex', '-1');
      document.body.appendChild(el);
    } catch (e) { /* ignore */ }
  }

  function errCode(e) {
    var m = String((e && e.message) || e || '');
    if (/seek_timeout/.test(m)) return 'seek_timeout';
    if (/seek_error/.test(m)) return 'seek_error';
    if (/off_target/.test(m)) return 'off_target';
    if (/black/.test(m)) return 'black';
    if (/flat/.test(m)) return 'flat';
    if (/not_ready/.test(m)) return 'not_ready';
    if (/video_error/.test(m)) return 'video_error';
    if (/no_video/.test(m)) return 'no_video';
    if (/no_size/.test(m)) return 'no_size';
    if (/timeout/.test(m)) return 'timeout';
    return m ? m.slice(0, 40) : '';
  }

  function waitEvent(el, name, ms, gen) {
    return new Promise(function (resolve, reject) {
      var done = false, timer = 0, untrack = null;
      function fin(err) {
        if (done) return;
        done = true;
        clearT(timer);
        offEv(el, name, onOk);
        offEv(el, 'error', onErr);
        if (untrack) untrack();
        if (err) reject(err); else resolve();
      }
      function onOk() { fin(null); }
      function onErr() { fin(new Error('video_error')); }
      onEv(el, name, onOk);
      onEv(el, 'error', onErr);
      timer = setT(function () { fin(new Error('timeout')); }, ms || 15000);
      untrack = trackAbort(gen, function () { fin(new Error('stale')); });
    });
  }

  /* readyState 가 minState 이상이 될 때까지 짧게 기다린다(이벤트 + 폴링). */
  function waitReady(video, minState, ms, gen) {
    return new Promise(function (resolve, reject) {
      var done = false, iv = 0, timer = 0, untrack = null;
      var evs = ['loadeddata', 'canplay', 'canplaythrough', 'progress', 'timeupdate', 'error'];
      function fin(ok, err) {
        if (done) return;
        done = true;
        clearT(timer); clearT(iv);
        evs.forEach(function (n) { offEv(video, n, tick); });
        if (untrack) untrack();
        if (err) reject(err); else resolve(!!ok);
      }
      function tick() { if (video.readyState >= minState) fin(true); }
      evs.forEach(function (n) { onEv(video, n, tick); });
      iv = setIv(tick, 120);
      timer = setT(function () { fin(video.readyState >= minState); }, ms || 6000);
      untrack = trackAbort(gen, function () { fin(false, new Error('stale')); });
      tick();
    });
  }

  /* iOS 하드웨어 디코더를 한 번 깨운다 — 이걸 하지 않으면 seek 는 끝나도 빈 프레임이 나온다. */
  function wakeDecoder(video, gen) {
    return new Promise(function (resolve, reject) {
      var done = false, timer = 0, untrack = null;
      function fin(err) {
        if (done) return;
        done = true;
        clearT(timer);
        if (untrack) untrack();
        if (err) reject(err); else resolve();
      }
      try {
        var p = video.play();
        if (p && typeof p.then === 'function') {
          p.then(function () { try { video.pause(); } catch (e) { /* ignore */ } fin(); }, function () { fin(); });
        } else {
          try { video.pause(); } catch (e) { /* ignore */ }
          fin();
        }
      } catch (e) { fin(); }
      timer = setT(function () { fin(); }, 1500);
      untrack = trackAbort(gen, function () {
        try { video.pause(); } catch (e) { /* ignore */ }
        fin(new Error('stale'));
      });
    });
  }

  /* 새 프레임이 실제로 올라온 시점(Safari 15.4+). 없으면 짧게만 기다린다. */
  function nextVideoFrame(video, ms, gen) {
    return new Promise(function (resolve, reject) {
      if (!video || typeof video.requestVideoFrameCallback !== 'function') return resolve();
      var done = false, timer = 0, untrack = null;
      function fin(err) {
        if (done) return;
        done = true;
        clearT(timer);
        if (untrack) untrack();
        if (err) reject(err); else resolve();
      }
      timer = setT(function () { fin(); }, ms || 500);
      try { video.requestVideoFrameCallback(function () { fin(); }); } catch (e) { fin(); }
      untrack = trackAbort(gen, function () { fin(new Error('stale')); });
    });
  }

  /* 한 번의 구간 이동. seeked 가 오지 않는 기기(iOS)를 위해 위치·readyState 폴링도 함께 본다. */
  function seekOnce(video, target, ms, gen) {
    return new Promise(function (resolve, reject) {
      var done = false, iv = 0, timer = 0, untrack = null;
      function finish(err) {
        if (done) return;
        done = true;
        clearT(iv); clearT(timer);
        offEv(video, 'seeked', onSeeked);
        offEv(video, 'error', onVideoErr);
        if (untrack) untrack();
        if (err) reject(err); else resolve();
      }
      function onSeeked() { finish(null); }
      function onVideoErr() { finish(new Error('video_error')); }
      function poll() {
        if (done) return;
        if (!video.seeking && video.readyState >= 2 && Math.abs((video.currentTime || 0) - target) < 0.08) finish(null);
      }
      onEv(video, 'seeked', onSeeked);
      onEv(video, 'error', onVideoErr);
      iv = setIv(poll, 150);
      timer = setT(function () { finish(new Error('seek_timeout')); }, ms || 9000);
      untrack = trackAbort(gen, function () { finish(new Error('stale')); });
      try { video.currentTime = target; } catch (e) { finish(new Error('seek_error')); }
    });
  }

  async function seekTo(video, t, gen) {
    if (!video) throw new Error('no_video');
    var dur = video.duration || V.duration || 0;
    var target = Math.max(0, Math.min(t, Math.max(0, dur - Math.min(0.001, dur / 2))));
    if (video.readyState < 1) await waitReady(video, 1, 4000, gen);
    if (gen !== V.gen) throw new Error('stale');
    /* 이미 그 자리에 있으면 이벤트를 기다리지 않고 바로 (다음 프레임만 기다려) 끝낸다 */
    if (video.readyState >= 2 && Math.abs((video.currentTime || 0) - target) < 0.01) {
      await nextVideoFrame(video, 300, gen);
      return;
    }
    try {
      await seekOnce(video, target, 9000, gen);
    } catch (e1) {
      if (e1.message !== 'seek_timeout') throw e1;
      /* 1회 재시도: 디코더를 깨우고 같은 위치로 다시 */
      await wakeDecoder(video, gen);
      await seekOnce(video, target, 4000, gen);
    }
    await nextVideoFrame(video, 400, gen);
  }

  /* 캔버스에서 24×24 로 줄여 픽셀을 훑는다 — 완전 검은 화면·단색(빈) 화면 판별용. */
  function sampleFrame(ctx) {
    var n = CFG.samplePx || 24;
    var sc = document.createElement('canvas');
    sc.width = n; sc.height = n;
    var sx = sc.getContext('2d');
    var data;
    try {
      sx.drawImage(ctx.canvas, 0, 0, n, n);
      data = sx.getImageData(0, 0, n, n).data;
    } catch (e) { return null; }
    var count = 0, sum = 0, sum2 = 0, max = 0, dark = 0;
    for (var i = 0; i < data.length; i += 4) {
      var l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      sum += l; sum2 += l * l;
      if (l > max) max = l;
      if (l <= CFG.blackMaxLum) dark++;
      count++;
    }
    var mean = count ? sum / count : 0;
    var sd = count ? Math.sqrt(Math.max(0, sum2 / count - mean * mean)) : 0;
    return {
      mean: Math.round(mean * 10) / 10,
      max: Math.round(max * 10) / 10,
      sd: Math.round(sd * 100) / 100,
      darkRatio: count ? Math.round(dark / count * 100) / 100 : 0
    };
  }

  /* 한 장 그리기. {frame} | {blank:'black'|'flat'} | {err:'…'} */
  function drawFrame(video, actualT, localOnly) {
    var sw = video.videoWidth, sh = video.videoHeight;
    if (!sw || !sh) return { err: 'no_size' };
    var scale = Math.min(1, CFG.frameMaxSide / Math.max(sw, sh));
    var cw = Math.max(1, Math.round(sw * scale)), ch = Math.max(1, Math.round(sh * scale));
    var cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    var ctx = cv.getContext('2d');
    try {
      ctx.drawImage(video, 0, 0, cw, ch);
    } catch (e) { return { err: 'draw_error' }; }

    /* 빈·검은 프레임 거부 — 성공으로 넣지 않고 호출한 쪽이 재시도/건너뜀을 정한다 */
    var st = sampleFrame(ctx);
    if (st && st.max <= CFG.blackMaxLum) return { blank: 'black', stats: st };
    if (st && st.sd < CFG.flatSd) return { blank: 'flat', stats: st };
    if (localOnly) return st ? {observed:true} : {err:'stats_unavailable'}; // no JPEG/thumbnail

    var data;
    try {
      data = cv.toDataURL('image/jpeg', CFG.frameQuality);   /* iOS: 캔버스 메모리 상한 초과 시 예외 */
    } catch (e) { return { err: 'encode_error' }; }

    var ts2 = Math.min(1, CFG.thumbPx / Math.max(sw, sh));
    var tw = Math.max(1, Math.round(sw * ts2)), th = Math.max(1, Math.round(sh * ts2));
    var tc = document.createElement('canvas');
    tc.width = tw; tc.height = th;
    tc.getContext('2d').drawImage(video, 0, 0, tw, th);
    var thumb = tc.toDataURL('image/jpeg', CFG.thumbQuality);

    /* t · ts 는 목표 시각이 아니라 추출 순간의 실제 재생 위치 */
    var t = Math.round(Math.max(0, Number(actualT) || 0) * 1000) / 1000;
    return {
      frame: {
        id: 'f' + Math.random().toString(36).slice(2, 8),
        t: t, ts: fmtFrameTime(t),
        b64: data.slice(data.indexOf(',') + 1),
        thumb: thumb,
        w: cw, h: ch, tw: tw, th: th,
        kb: Math.round(data.length * 0.75 / 1024)
      },
      stats: st
    };
  }

  function extractFrames(n) {
    if (!V.el || !Number.isFinite(V.duration) || V.duration <= 0) { showVideoError('영상 길이를 확인할 수 없습니다.', '안전 여부는 확인할 수 없습니다. 원본을 확인해 주세요.'); return Promise.resolve(null); }
    var gen = newGen();          /* 이전 추출(다시 추출·프레임 수 변경·새 파일)은 여기서 즉시 중단된다 */
    var el = V.el, dur = V.duration;
    var want = Math.max(CFG.minFrames, Math.min(CFG.maxFrames, Number(n) || CFG.defaultFrames));
    var grid = $('vFrameGrid');
    var out = [], skipped = [], lastErr = null, hardFails = 0;
    V.busy = true;

    function progress(done, note) {
      if (gen !== V.gen || !grid) return;
      grid.innerHTML = '<p class="col-span-full text-[11.5px] text-slate-500">' +
        (note || ('프레임을 추출하는 중… (' + done + '/' + want + ')')) + '</p>';
    }
    progress(0);

    // Seek-position evidence, not proof of the final decoded frame.
    var last = Math.max(0, dur - Math.min(0.001, dur / 2));
    var step = dur / want, tol = Math.min(0.08, step / 2);
    var seen = new Set(), previous = -1, boundaryCoverage = {start:false,end:false,localOnly:true,observations:[]};

    return (async function () {
      try {
        var ready = await waitReady(el, 2, 6000, gen);   /* loadeddata(첫 프레임 디코딩)까지 */
        if (gen !== V.gen) return null;
        if (!ready) throw new Error('not_ready');
        await wakeDecoder(el, gen);                      /* iOS 디코더 깨우기 */
        if (gen !== V.gen) return null;

        for (var i = 0; i < want; i++) {
          if (gen !== V.gen) return null;
          var target = dur * ((i + 0.5) / want); // preserve old provider interior coverage
          var got = null, why = '';
          for (var at = 0; at < CFG.frameAttempts; at++) {
            if (gen !== V.gen) return null;
            /* 재시도는 조금 다른 지점으로 — 같은 자리에서 계속 빈 화면이 나오는 경우를 피한다 */
            var jitter = at === 0 ? 0 : (at % 2 ? 1 : -1) * Math.min(0.35, step * 0.2);
            var t = Math.max(0, Math.min(target + jitter, last));
            try {
              await seekTo(el, t, gen);
            } catch (e) {
              if (isStale(e) || gen !== V.gen) return null;
              lastErr = e; why = errCode(e);
              if (e.message === 'video_error' || e.message === 'no_video') break;   /* 더 시도해도 같다 */
              continue;
            }
            if (gen !== V.gen) return null;
            var actual = Number(el.currentTime);
            if (!Number.isFinite(actual) || Math.abs(actual - t) > tol || el.readyState < 2 || el.seeking) {
              lastErr = new Error('off_target'); why = 'off_target';
              continue;                       /* 목표 시각에서 크게 벗어남 — 성공으로 넣지 않는다 */
            }
            var stamp = Math.round(actual * 1000);
            if (seen.has(stamp) || stamp <= previous) { why = 'duplicate'; continue; }
            var shot = drawFrame(el, actual);
            if (shot.blank) { lastErr = new Error(shot.blank); why = shot.blank; continue; }
            if (shot.err) { lastErr = new Error(shot.err); why = shot.err; continue; }
            got = shot.frame;
            break;
          }
          if (got) {
            await maskFramePeople(got); if (gen !== V.gen) return null;
            seen.add(stamp); previous = stamp;
            out.push(got);
          }
          else {
            /* 장치·코덱 수준의 실패만 조기 중단 대상 — 빈 화면·목표 시각 이탈은 끝까지 시도한다 */
            if (why === 'seek_timeout' || why === 'video_error' || why === 'no_video' || why === 'not_ready') hardFails++;
            skipped.push({ index: i, target: Math.round(target * 1000) / 1000, reason: why || 'unknown' });
            if (!out.length && hardFails >= 2) {
              for (var j = i + 1; j < want; j++) skipped.push({index:j,target:Math.round(step*(j+0.5)*1000)/1000,reason:'not_attempted'});
              break;
            }   /* 기기·코덱 문제로 보고 일찍 멈춘다 */
          }
          progress(i + 1);
        }
        // One bounded local-only probe at each endpoint; no retries or encoding; no outbound frame.
        if (el.readyState >= 2 && hardFails < 2) {
          var limits=[{role:'start',target:0},{role:'end',target:last}], localStamps=new Set();
          for (var z=0;z<limits.length;z++) {
            if (gen!==V.gen) return null;
            var item=limits[z], reason='seek', localActual=null;
            try {
              if (Math.abs(Number(el.currentTime)-item.target)>0.001 || el.seeking) await seekOnce(el,item.target,1200,gen);
              await nextVideoFrame(el,300,gen);
              if (gen!==V.gen) return null;
              localActual=Number(el.currentTime);
              if (!Number.isFinite(localActual)||Math.abs(localActual-item.target)>Math.min(0.08,last/2)||el.readyState<2||el.seeking) reason='off_target';
              else if (localStamps.has(Math.round(localActual*1000))) reason='duplicate';
              else {
                var local=drawFrame(el,localActual,true);
                reason=local.observed?'sampled':(local.blank||local.err||'unknown');
                localStamps.add(Math.round(localActual*1000));
              }
            } catch(e) { if (gen!==V.gen) return null; reason=errCode(e)||'unknown'; }
            boundaryCoverage[item.role]=reason==='sampled';
            boundaryCoverage.observations.push({role:item.role,target:item.target,actual:Number.isFinite(localActual)?localActual:null,reason:reason});
          }
        }
      } catch (e) {
        if (isStale(e) || gen !== V.gen) return null;
        lastErr = lastErr || e;
      }
      if (gen !== V.gen) return null;     /* 그 사이 새 작업이 시작됐다 — DOM 을 건드리지 않는다 */
      V.busy = false;
      V.lastExtract = {
        gen: gen, wanted: want, got: out.length,
        skipped: skipped, boundaryCoverage: boundaryCoverage, lastErr: errCode(lastErr), at: Date.now()
      };

      if (!out.length) {
        V.frames = [];
        disposeVideo();                   /* 0장 실패도 흔적(요소·blob·타이머)을 남기지 않는다 */
        var blankCount = skipped.filter(function (s) { return s.reason === 'black' || s.reason === 'flat'; }).length;
        showVideoError('확인 가능한 영상 장면이 없습니다. 안전 여부는 확인할 수 없습니다.' + (blankCount ? ' 검은/단색 장면 ' + blankCount + '곳은 화면 정보 부족으로 제외했습니다.' : '') +
          (errCode(lastErr) ? ' (' + errCode(lastErr) + ')' : ''),
          '「🔄 다시 추출」로 같은 파일을 한 번 더 시도하거나, 프레임 수를 줄여 보세요.');
        renderVideoMeta();
        renderFrames();                   /* 프레임 0장이면 섹션을 숨긴다 — 재시도 버튼만은 남긴다 */
        var sec0 = $('vFramesSec');
        if (sec0) sec0.classList.remove('hidden');
        if (grid) grid.innerHTML = '<p class="col-span-full text-[11.5px] text-slate-500">프레임을 뽑지 못했습니다. 안전 여부는 확인할 수 없습니다. 「🔄 다시 추출」로 한 번 더 시도해 보세요.</p>';
        return null;
      }

      V.frames = out;
      clearVideoError();
      renderFrames();
      var msg = '프레임 <b>' + out.length + '장</b>을 뽑았습니다.';
      if (skipped.length) {
        var blank = 0, off = 0;
        skipped.forEach(function (s) { if (s.reason === 'black' || s.reason === 'flat') blank++; else if (s.reason === 'off_target') off++; });
        var rest = skipped.length - blank - off, bits = [];
        if (blank) bits.push(blank + '장은 빈/검은 화면');
        if (off) bits.push(off + '장은 목표 시각을 벗어남');
        if (rest) bits.push(rest + '장은 읽지 못함');
        msg += ' <span class="text-amber-700">(' + bits.join(' · ') + ' — 해당 구간은 미분석이며 안전 여부는 확인할 수 없습니다)</span>';
      }
      msg += ' <span class="text-amber-700">시작/끝 근처 화면 샘플(기기 내 확인 시도 ' + (Number(boundaryCoverage.start)+Number(boundaryCoverage.end)) + '/2)은 AI 분석에 포함되지 않습니다. 원본 영상에서 직접 확인하세요. 안전 여부는 확인할 수 없습니다.</span>';
      renderVideoMeta(msg + ' 필요 없는 장면은 ✕ 로 빼고 「영상 AI 분석 실행」을 누르세요.');
      return out;
    })();
  }

  function renderFrames() {
    var sec = $('vFramesSec'), grid = $('vFrameGrid'), cnt = $('vFrameCountTxt');
    if (!sec || !grid) return;
    if (!V.frames.length) {
      sec.classList.add('hidden');
      grid.innerHTML = '';
      if (cnt) cnt.textContent = '';
      syncFramesToState();
      return;
    }
    sec.classList.remove('hidden');
    if (cnt) cnt.textContent = '— ' + V.frames.length + '장 · ' + ((V.frames[0] || {}).ts || '') + '~' + ((V.frames[V.frames.length - 1] || {}).ts || '');
    grid.innerHTML = V.frames.map(function (f, i) {
      var nReg = (f.regions || []).length;
      return '<figure class="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-100 group">' +
        '<img src="' + f.thumb + '" alt="영상 ' + esc(f.ts) + ' 프레임" class="w-full h-[74px] object-cover">' +
        (nReg ? '<span class="absolute top-1 left-1 rounded-md bg-emerald-600/90 text-white text-[9px] font-bold px-1 py-0.5 leading-none">🙂 ' + nReg + '</span>' : '') +
        '<figcaption class="flex items-center justify-between gap-1 px-1.5 py-1 bg-white text-[10.5px]">' +
        '<span class="font-bold mono text-slate-700">' + esc(f.ts) + '</span>' +
        '<span class="text-slate-400">' + f.kb + 'KB</span></figcaption>' +
        '<button type="button" data-fmask="' + i + '" aria-label="' + esc(f.ts) + ' 프레임 가리기" ' +
        'class="absolute bottom-7 left-1 rounded-md bg-amber-500/95 hover:bg-amber-600 text-white text-[9.5px] font-bold px-1.5 py-0.5 leading-none">가리기</button>' +
        '<button type="button" data-fdel="' + i + '" aria-label="' + esc(f.ts) + ' 프레임 빼기" ' +
        'class="absolute top-1 right-1 w-5 h-5 rounded-full bg-navy-900/85 text-white text-[11px] leading-none flex items-center justify-center">✕</button>' +
        '</figure>';
    }).join('');
    syncFramesToState();
  }

  /* 프레임 배열을 JSA.state 에도 비춘다 — 가림 패널의 사진/프레임 요약이 같은 값을 센다 */
  function syncFramesToState() {
    try { if (window.JSA && JSA.state) JSA.state.videoFrames = V.frames; } catch (e) { /* ignore */ }
    try { if (window.JSARedact && JSARedact.refresh) JSARedact.refresh(); } catch (e) { /* ignore */ }
  }

  /* 프레임 한 장 — 브라우저 안에서 사람(정면·측면)을 찾아 픽셀을 모자이크한다(AI 호출 없음) */
  async function maskFramePeople(f) {
    var r = window.JSARedact;
    if (!f || !f.b64 || !r || !r.isPersonOn || !r.isPersonOn()) return f;
    try {
      var mr = await r.maskDataUrl('data:image/jpeg;base64,' + f.b64, { w: f.w, h: f.h, quality: CFG.frameQuality });
      if (mr && mr.masked) {
        f.b64 = mr.b64;
        f.regions = mr.regions || [];
        f.masked = true;
        f.kb = Math.round(f.b64.length * 0.75 / 1024);
        try {
          var th = await r.makeThumb(mr.dataUrl, CFG.thumbPx, CFG.thumbQuality);
          f.thumb = th.thumb; f.tw = th.tw; f.th = th.th;
        } catch (e) { /* 썸네일은 원본 유지 */ }
      }
    } catch (e) { /* 감지 실패 → 가림 없이 전송 */ }
    return f;
  }
  P45.maskFramePeople = maskFramePeople;

  function openFrameRedactor(idx) {
    var f = V.frames[idx];
    var r = window.JSARedact;
    if (!f || !r || !r.openEditor) { toast('가리기 도구를 불러오지 못했습니다. 페이지를 새로고침해 주세요.', 'err'); return; }
    r.openEditor({
      dataUrl: 'data:image/jpeg;base64,' + f.b64, name: '영상 ' + f.ts, w: f.w, h: f.h, regions: f.regions || [],
      onSave: function (out) {
        f.b64 = out.b64;
        f.w = out.w; f.h = out.h;
        f.regions = out.regions || f.regions || [];
        f.masked = true;
        f.kb = Math.round(out.b64.length * 0.75 / 1024);
        r.makeThumb(out.dataUrl, CFG.thumbPx, CFG.thumbQuality).then(function (th) {
          f.thumb = th.thumb; f.tw = th.tw; f.th = th.th;
          renderFrames();
        }, function () { renderFrames(); });
        toast('프레임 가림을 저장했습니다 — 현재 외부 AI 이미지 전송은 차단됩니다.', 'ok');
      }
    });
  }

  function onVideoPicked(file) {
    if (!file) return;
    if (V.analyzing) { toast('AI 분석 중에는 영상을 바꿀 수 없습니다. 분석이 끝난 뒤 다시 시도해 주세요.', 'warn'); return; }
    clearVideoError();
    disposeVideo();                 /* 이전 파일·요소·blob·타이머·리스너 정리(세대 증가로 진행 중 추출도 중단) */
    V.frames = []; V.duration = 0; V.w = 0; V.h = 0;
    renderFrames();

    var isVideo = /^video\//i.test(file.type || '') || VIDEO_RE.test(file.name || '');
    if (!isVideo) {
      V.file = null;
      showVideoError('동영상 파일이 아닙니다. MP4 · MOV · WEBM 파일을 올려 주세요.');
      renderVideoMeta(); renderFrames();
      return;
    }
    if (file.size > CFG.videoMaxMB * 1024 * 1024) {
      V.file = null;
      showVideoError('파일이 ' + CFG.videoMaxMB + 'MB 를 넘습니다(' + fmtBytes(file.size) + ').');
      renderVideoMeta(); renderFrames();
      return;
    }

    V.file = file;
    V.sourceEpoch = window.JSA && JSA.state ? JSA.state.docEpoch : 0;
    if (window.JSA && JSA.state) JSA.state.dirty = true;
    var gen = V.gen;                /* 이 파일 준비 작업의 세대 */
    renderVideoMeta('영상 정보를 읽는 중…');

    var el = document.createElement('video');
    el.preload = 'auto';
    el.muted = true;
    el.defaultMuted = true;
    el.playsInline = true;
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    el.setAttribute('muted', '');
    V.el = el;
    try {
      V.url = URL.createObjectURL(file);
    } catch (e) {
      disposeVideo(); V.file = null;
      showVideoError('파일을 읽지 못했습니다(브라우저 메모리 부족일 수 있습니다).');
      renderVideoMeta();
      return;
    }
    mountVideo(el);                 /* iOS: DOM 에 붙여야 디코딩·seek 가 된다 */
    el.src = V.url;
    try { el.load(); } catch (e) { /* ignore */ }

    /* 모든 실패 경로의 공통 출구 — 요소·blob·리스너·타이머를 남기지 않는다 */
    function fail(msg) {
      if (gen !== V.gen) return;    /* 이미 새 작업이 시작됐다 */
      V.frames = [];
      disposeVideo();
      renderFrames();
      showVideoError(msg);
      renderVideoMeta();
    }

    waitEvent(el, 'loadedmetadata', 15000, gen).then(async function () {
      if (gen !== V.gen) return;
      V.duration = el.duration;
      if (!isFinite(V.duration) || V.duration <= 0) {
        /* 일부 WEBM 은 duration 이 Infinity 로 온다 — 끝으로 점프해 길이를 얻는 표준 우회 */
        try {
          el.currentTime = 1e101;
          await waitEvent(el, 'timeupdate', 4000, gen);
          if (gen !== V.gen) return;
          V.duration = el.duration;
          el.currentTime = 0;
        } catch (e) { if (isStale(e) || gen !== V.gen) return; /* ignore */ }
      }
      if (gen !== V.gen) return;
      if (!isFinite(V.duration) || V.duration <= 0.2) {
        fail('영상 길이를 읽지 못했습니다(손상되었거나 지원하지 않는 형식).');
        return;
      }
      V.w = el.videoWidth; V.h = el.videoHeight;
      renderVideoMeta('프레임을 준비하는 중…');
      /* iOS 는 loadedmetadata 시점에 videoWidth 가 0 일 수 있다 — 첫 프레임이 디코딩될 때까지 짧게 기다린다 */
      await waitReady(el, 2, 8000, gen);
      if (gen !== V.gen) return;
      if (!V.w || !V.h) { V.w = el.videoWidth; V.h = el.videoHeight; }
      renderVideoMeta('프레임을 준비하는 중…');
      if (!V.count || V.count < CFG.minFrames) V.count = CFG.defaultFrames;
      var n = Math.max(CFG.minFrames, Math.min(CFG.maxFrames, V.count));
      var sel = $('vCount'); if (sel) sel.value = String(n);
      await extractFrames(n);
    }).catch(function (err) {
      if (isStale(err) || gen !== V.gen) return;
      var code = el.error && el.error.code;
      var msg = '영상을 열지 못했습니다';
      if (code === 4 || String(err && err.message).indexOf('video_error') >= 0) {
        msg = '이 브라우저가 이 영상의 코덱을 지원하지 않습니다(파일을 열 수 없음).';
      } else if (String(err && err.message) === 'timeout') {
        msg = '영상 정보를 15초 안에 읽지 못했습니다(파일이 크거나 손상되었을 수 있습니다).';
      }
      fail(msg);
    });
  }

  /* ======================================================================
     3) 영상 분석 → 기존 편집기(섹션 3·4)로 연결
     ====================================================================== */
  function readVideoForm() {
    return (window.JSA && typeof JSA.readForm === 'function') ? Object.assign({}, JSA.readForm()) : {};
  }

  function nextDocNo() {
    var yr = new Date().getFullYear();
    var used = {};
    ((window.JSA && JSA.state && JSA.state.docs) || []).forEach(function (d) {
      var m = /^HSE-JSA-(\d{4})-(\d+)/.exec(((d.meta || {}).docNo) || '');
      if (m && Number(m[1]) === yr) used[Number(m[2])] = 1;
    });
    var n = 1;
    while (used[n]) n++;
    return 'HSE-JSA-' + yr + '-' + (n < 100 ? ('00' + n).slice(-3) : String(n));
  }

  function fillJsaForm(meta) {
    function set(id, v) {
      var el = $(id);
      if (!el) return;
      if (el.tagName === 'SELECT') { el.value = v || ''; if (el.value !== (v || '')) el.value = ''; }
      else el.value = v == null ? '' : String(v);
    }
    set('fDate', meta.date);
    set('fDocNo', meta.docNo);
    set('fRev', '0');
    set('fSite', meta.site);
    set('fProcess', meta.process);
    set('fTaskName', meta.taskName);
    set('fSummary', meta.taskSummary);
    set('fDept', meta.dept);
    set('fOwner', meta.owner);
    set('fCrew', meta.crew);
    set('fPermit', meta.permit);
    set('fEquipment', meta.equipment);
    set('fPpe', meta.ppe);
    set('fTools', meta.tools);
    set('fNotes', meta.notes);
  }

  function pickThumbs(frames, max) {
    if (!frames.length) return [];
    var out = [];
    var n = Math.min(max, frames.length);
    for (var i = 0; i < n; i++) {
      var idx = n === 1 ? 0 : Math.round(i * (frames.length - 1) / (n - 1));
      out.push(frames[idx]);
    }
    return out.filter(function (f, i, a) { return a.indexOf(f) === i; });
  }

  function paintFrameRefs(media) {
    var box = $('photoRefs'), list = $('photoRefsList');
    if (!box || !list) return;
    var thumbs = (media || []).filter(function (m) { return m && typeof m.thumb==='string' && m.thumb.length<=500000 && /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(m.thumb); });
    if (!thumbs.length) { box.classList.add('hidden'); list.innerHTML = ''; return; }
    box.classList.remove('hidden');
    list.innerHTML = thumbs.map(function (m) {
      return '<figure class="rounded-lg overflow-hidden border border-slate-200 bg-white">' +
        '<img src="' + esc(m.thumb) + '" alt="' + esc(m.name || '영상 프레임') + '" class="w-full h-16 object-cover">' +
        '<figcaption class="px-1 py-0.5 text-[9.5px] text-slate-500 truncate">' + esc(m.name || '') + '</figcaption></figure>';
    }).join('');
  }

  function switchToNewTab() {
    collapseVideoPanel();
    if (window.JSA && JSA.setView) JSA.setView('new');
    else {
      ['viewNew', 'viewHistory', 'viewSimilar', 'viewUpgrade', 'viewExisting', 'viewAdmin'].forEach(function (id) { var el = $(id); if (el) el.classList.toggle('hidden', id !== 'viewNew'); });
    }
    try { if (window.history && history.replaceState) history.replaceState(null, '', '#new'); } catch (e) { /* ignore */ }
    var sec = $('secResult');
    if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function checkedKeyPayload(){
    var B=window.HSEBYOK;
    try{
      if(!B||B.analysisAllowed()!==true)throw Error();
      var s=B.state(),p=B.payload();
      if(!s||s.blocked||!p||typeof p!=='object'||(s.hasKey===true&&(!p.userKey||p.userKey.provider!==s.provider||!p.userKey.apiKey))||((s.hasKey!==true)&&p.userKey)||(p.userKey&&((p.fallbackToServer===true)!==(s.fallbackToServer===true)||(p.userKey.fallbackToServer===true&&s.fallbackToServer!==true))))throw Error();
      return p;
    }catch(_){throw Error('내 AI 키 상태를 확인하지 못해 요청을 중단했습니다. 자동 전환하지 않습니다.');}
  }
  P45.retryVideoTextOnly=function(){return runVideoAnalyze({textOnly:true});};
  async function runVideoAnalyze(opts) {
    var textOnly=!!(opts&&opts.textOnly);
    if (V.analyzing || V.busy) return;
    if (hseP45ByokBlockInfo()) {
      setVStatus('<b>영상 분석을 잠시 막았습니다.</b> ' + esc(HSEP45_BYOK_BLOCK_NOTICE), 'warn');
      toast('로그인 정보를 확인하는 중입니다 — 계정 확인 후 다시 시도해 주세요.', 'warn');
      return;
    }
    if (!window.JSA || !JSA.state || JSA.state.analyzing || JSA.state.busy) { toast('현재 분석이 끝난 뒤 다시 시도해 주세요.', 'warn'); return; }
    if (V.sourceEpoch !== JSA.state.docEpoch) { resetVideoPanel(); toast('다른 문서의 영상은 새 JSA에 사용하지 않습니다. 영상을 다시 선택하세요.', 'warn'); return; }
    V.level = JSA.state.detailLevel === 'detailed' ? 'detailed' : 'simple';
    var meta = readVideoForm();
    if (!V.frames.length) { toast('먼저 작업 영상을 올려 프레임을 뽑아 주세요.', 'err'); return; }
    if (!textOnly && JSA.mediaBudget && !JSA.mediaBudget(V.frames).ok) {
      setVStatus('<b>선택한 프레임의 합계가 분석 용량을 넘습니다.</b> 프레임은 보존했습니다. 장면 수를 줄이거나 영상 구간을 나누어 주세요.', 'err');
      return;
    }
    if (!meta.taskName) { toast('작업명을 입력해 주세요.', 'err'); if ($('fTaskName')) $('fTaskName').focus(); return; }
    if (JSA.state.doc && JSA.state.edited && !window.confirm('직접 수정한 JSA가 있습니다. 새 텍스트 분석으로 바꿀까요?')) return;
    if (!window.JSA || typeof window.JSA.p45 === 'undefined' || typeof JSA.p45.applyExternal !== 'function') {
      setVStatus('<b>편집기를 찾지 못했습니다.</b> 페이지를 새로고침한 뒤 다시 시도해 주세요.', 'err');
      return;
    }

    var kp;try{kp=checkedKeyPayload();}catch(_){setVStatus('내 AI 키 상태를 확인하지 못했습니다. 자동 전환하지 않습니다.','warn');return;}
    var btn = $('vAnalyze'), label = $('vAnalyzeText');
    V.analyzing = true;
    var anToken = (V.anToken = (V.anToken || 0) + 1);
    var anEpoch = (window.JSA && JSA.state) ? JSA.state.docEpoch : 0;
    var anCtl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    V.anCtl = anCtl;
    if (btn) btn.disabled = true;
    var cancel = $('vCancelAnalyze'); if (cancel) cancel.classList.remove('hidden');
    if (label) label.textContent = '영상 분석 중…';
    setVStatus('<b>' + (V.level === 'detailed' ? '📋 상세' : '⚡ 간단') + ' 초안을 만들고 있습니다.</b> 프레임 ' +
      V.frames.length + '장을 시간 순서로 분석합니다. 보통 10~25초 걸립니다. 화면을 닫지 마세요.');

    var metaForApi = Object.assign({}, meta);
    /* 🔒 전송 전 가림 — 작업정보·프레임 파일명을 치환한 사본을 보낸다(프레임 픽셀은 추출 때 이미 가려진 b64).
       오디오는 전송 경로 자체가 없다: 프레임 JPEG 만 실린다. */
    var red = window.JSARedact || null;
    var metaSent = (red && red.isOn && red.isOn()) ? red.maskMeta(metaForApi) : { meta: metaForApi, total: 0, hits: {} };
    var framesSent = (textOnly?[]:V.frames).map(function (f) {
      var nm = '영상 ' + fmtStamp(f.ts);
      if (red && red.isOn && red.isOn()) nm = red.maskText(nm).text;
      return { name: nm, mimeType: 'image/jpeg', data: f.b64 };
    });
    var body = Object.assign({
      detailLevel: V.level,
      sourceType: textOnly?'photo':'video',
      meta: metaSent.meta,
      eval: (window.JSAEval && window.JSAEval.payload) ? window.JSAEval.payload() : null,
      photos: framesSent,
      redaction: {
        applied: !!(red && red.isOn && red.isOn()), text: metaSent.total || 0, byCategory: metaSent.hits || {},
        images: textOnly?0:V.frames.filter(function (f) { return (f.regions || []).length; }).length,
        audio: 'excluded', local: true
      }
    },kp);
    /* frameTimestamps 는 숫자 초 계약 — 시각이 하나라도 없으면 빼고 보낸다 */
    var frameStamps = (textOnly?[]:V.frames).map(frameSeconds);
    var stampsOk = frameStamps.length > 0 && frameStamps.every(function (x) {
      return typeof x === 'number' && isFinite(x) && x >= 0 && x <= 86400;
    });
    if (stampsOk) body.frameTimestamps = frameStamps;

    try {
      var res = await fetch(CFG.api, {
        method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()), body: JSON.stringify(body),
        signal: anCtl ? anCtl.signal : undefined
      });
      var data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      /* 취소·다른 문서로 이동·새 분석 시작 뒤에 온 응답은 현재 화면에 붙이지 않는다 */
      if (anToken !== V.anToken || anEpoch !== ((window.JSA && JSA.state) ? JSA.state.docEpoch : 0)) return;
      if (!data) throw new Error('서버 응답을 해석하지 못했습니다. (HTTP ' + res.status + ')');

      if (data.ok && data.result) {
        var level = (data.detailLevel === 'detailed' || data.detailLevel === 'simple') ? data.detailLevel : V.level;
        meta.docNo = nextDocNo();
        fillJsaForm(meta);

        /* 저장용 대표 프레임 3~5장(경량 썸네일) */
        var picked = textOnly?[]:pickThumbs(V.frames, CFG.saveThumbs);
        var media = picked.map(function (f) {
          var kb = Math.round(f.thumb.length * 0.75 / 1024);
          return {
            name: '영상 ' + fmtStamp(f.ts), w: f.tw, h: f.th, sizeKB: f.kb, thumbKB: kb, thumb: f.thumb,
            ts: f.ts, kind: 'video-frame'
          };
        });

        /* 새 분석 → 새 문서(기존에 열어 둔 문서를 덮어쓰지 않는다) */
        if (JSA.state) JSA.state.current = null;
        if (JSA.state) JSA.state.mediaRefs = media;

        JSA.p45.applyExternal(data.result, {
          model: data.model, ms: data.ms, usedUserKey: data.usedUserKey, provider: data.provider
        }, level,{textOnly:textOnly,photosSent:framesSent.length});

        if(textOnly&&JSA.state)V.sourceEpoch=JSA.state.docEpoch;
        if (JSA.state) JSA.state.mediaRefs = media;
        paintFrameRefs(media);

        var rows = (data.result.phases || []).reduce(function (n, p) { return n + ((p.rows || []).length); }, 0);
        var who = data.usedUserKey ? '🔑 내 키로 ' : '';
        setVStatus('<b>' + who + (level === 'detailed' ? '📋 상세' : '⚡ 간단') + (textOnly?' 텍스트 기반 분석 완료</b> · 영상 프레임 '+V.frames.length+'장 제외(로컬 보존) · Flow ':' 영상 분석 완료</b> · 프레임 '+V.frames.length+'장 · Flow ') + (data.result.flow || []).length + '단계 · 분석표 ' + rows + '행 · 모델 <span class="mono">' +
          esc(data.model || '') + '</span> · ' + (Math.round((data.ms || 0) / 100) / 10) + '초' +
          '<div class="mt-1">결과를 <b>③ 검토·편집</b>과 <b>④ 표준 양식</b>으로 넘겼습니다. ' +
          (textOnly ? '영상 프레임은 AI 분석과 문서 썸네일에 포함되지 않습니다. 원본 화면에서 직접 확인하세요.' : ('대표 프레임 ' + media.length + '장은 미리 볼 수 있습니다. 썸네일 저장은 별도 미리보기 확인 및 선택 동의가 있어야 합니다.')) + '</div>', 'ok');
        toast(textOnly?'영상 프레임을 제외한 텍스트 분석 완료 — 프레임은 로컬에 유지합니다.':'영상 분석 완료 — 검토·편집 화면으로 이동합니다.','ok');
        setTimeout(switchToNewTab, 550);
      } else if (data.error === 'privacy_image_blocked') {
        setVStatus('<b>영상 프레임은 외부 AI로 전송되지 않았습니다.</b> ' + esc(data.message || '') +
          '<div class="mt-1.5">선택한 프레임은 그대로 보존됩니다. 작업명과 현장 조건을 직접 입력한 뒤 영상 프레임 없이 텍스트 분석을 선택하세요.</div>', 'warn');
        toast('외부 이미지 전송 차단 — 프레임은 그대로 있습니다.', 'warn');
      } else if (data.error === 'user_key_failed') {
        setVStatus('<b>🔑 내 AI 키로 분석하지 못했습니다.</b> ' + esc(data.message || '') +
          '<div class="mt-1.5"><button type="button" onclick="window.HSEBYOK && window.HSEBYOK.open()" class="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-bold text-[11.5px]">🔑 내 AI 키 설정 열기</button></div>', 'err');
        toast('내 키로 분석하지 못했습니다. 키를 확인해 주세요.', 'err');
      } else {
        setVStatus('<b>AI 분석을 받지 못했습니다.</b> ' + esc(data.message || '') +
          (data.detail ? '<br><span class="text-[11px] opacity-70">(' + esc(data.detail) + ')</span>' : '') +
          '<br>원인을 확인한 뒤 다시 시도하거나 작업정보 기반 분석을 이용해 주세요.', 'err');
        toast('영상 분석 실패', 'err');
      }
    } catch (err) {
      if (err && (err.name === 'AbortError' || anToken !== V.anToken)) return;
      console.error(err);
      setVStatus('<b>AI 분석 요청이 실패했습니다.</b> ' + esc((err && err.message) || '') +
        '<br>입력한 내용과 프레임은 그대로 있습니다. 네트워크 상태를 확인한 뒤 다시 시도해 주세요.', 'err');
      toast('영상 분석 요청 실패 — 프레임은 그대로 있습니다.', 'err');
    } finally {
      if (anToken === V.anToken) {
        V.analyzing = false;
        V.anCtl = null;
        if (btn) btn.disabled = false;
        if (label) label.textContent = '영상 AI 분석 실행';
        if (cancel) cancel.classList.add('hidden');
      }
    }
  }

  function bindVideo() {
    var dz = $('vDropZone'), fi = $('vFileInput');
    if (!dz || !fi) return;
    dz.addEventListener('click', function () { fi.click(); });
    dz.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fi.click(); } });
    fi.addEventListener('change', function () { var f = fi.files && fi.files[0]; fi.value = ''; onVideoPicked(f); });
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('border-amber-500', 'bg-amber-50'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('border-amber-500', 'bg-amber-50'); });
    });
    dz.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) onVideoPicked(e.dataTransfer.files[0]);
    });

    var grid = $('vFrameGrid');
    if (grid) {
      grid.addEventListener('click', function (ev) {
        var mk = ev.target && ev.target.closest ? ev.target.closest('[data-fmask]') : null;
        if (mk) { openFrameRedactor(Number(mk.getAttribute('data-fmask'))); return; }
        var b = ev.target && ev.target.closest ? ev.target.closest('[data-fdel]') : null;
        if (!b) return;
        var i = Number(b.getAttribute('data-fdel'));
        V.frames.splice(i, 1);
        renderFrames();
        renderVideoMeta(V.frames.length ? '프레임 <b>' + V.frames.length + '장</b>이 남았습니다.' : '남은 프레임이 없습니다. 「다시 추출」을 눌러 주세요.');
      });
    }
    var maskAll = $('vMaskAll');
    if (maskAll) maskAll.addEventListener('click', async function () {
      if (!V.frames.length) { toast('먼저 작업 영상을 올려 프레임을 뽑아 주세요.', 'warn'); return; }
      if (!window.JSARedact || !JSARedact.openEditor) { toast('가리기 도구를 불러오지 못했습니다.', 'err'); return; }
      var was = maskAll.textContent;
      maskAll.disabled = true; maskAll.textContent = '가리는 중…';
      var total = 0;
      for (var i = 0; i < V.frames.length; i++) {
        var before = (V.frames[i].regions || []).length;
        await maskFramePeople(V.frames[i]);
        total += Math.max(0, (V.frames[i].regions || []).length - before);
      }
      renderFrames();
      maskAll.disabled = false; maskAll.textContent = was;
      toast(total ? '프레임에서 사람 ' + total + '곳을 가렸습니다.' : '새로 찾은 사람이 없습니다 — 필요하면 프레임의 「가리기」로 직접 덧칠하세요.', total ? 'ok' : 'warn');
    });
    var sel = $('vCount');
    if (sel) sel.addEventListener('change', function () {
      V.count = Number(sel.value) || CFG.defaultFrames;
      /* 추출 중이면 세대가 바뀌어 이전 루프는 즉시 중단된다 */
      if (V.el && V.duration) extractFrames(V.count);
      else if (V.file) onVideoPicked(V.file);       /* 실패로 정리된 상태면 같은 파일로 다시 준비 */
    });
    var re = $('vReextract');
    if (re) re.addEventListener('click', function () {
      if (V.analyzing) { toast('AI 분석 중입니다. 분석이 끝난 뒤 다시 추출해 주세요.', 'warn'); return; }
      if (V.el && V.duration) { extractFrames(V.count); return; }
      if (V.file) { onVideoPicked(V.file); return; }
      toast('먼저 작업 영상을 올려 주세요.', 'warn');
    });
    var an = $('vAnalyze');
    if (an) an.addEventListener('click', runVideoAnalyze);
    var cancel = $('vCancelAnalyze');
    if (cancel) cancel.addEventListener('click', cancelVideoAnalyze);
    /* 단일 공통 모드·BYOK 설정은 jsa.js에서 관리한다. */
  }

  /* ======================================================================
     4) 승인 워크플로 (Supabase jsa_documents.workflow)
     ====================================================================== */
  var sbClient = null, sbLoading = null;
  /* 세션 캐시 — session 과 함께 캐시를 만든 세대 (accountEpoch, roleEpoch) 를 태그로 남긴다. */
  var sessCache = { at: 0, session: null, epoch: -1, repoch: -1 };
  /* 권한 상실·계정 리셋마다 증가하는 세대 — 그 전에 만든 스냅샷·진행 작업·세션 캐시를 영구 무효화한다.
     같은 UID 라도 권한이 잠깐 상실됐다 회복된 경우에 낡은 작업이 되살아나지 않게 한다. */
  var roleEpoch = 0;
  /* 세션 캐시 명시 초기화 — 계정 리셋·권한 상실 때 이전 계정·권한 상태의 세션을 남기지 않는다 */
  function clearSessCache() { sessCache = { at: 0, session: null, epoch: -1, repoch: -1 }; }
  function currentAccountEpoch() { return (window.JSA && JSA.state && typeof JSA.state.accountEpoch === 'number') ? JSA.state.accountEpoch : 0; }
  function currentRoleEpoch() { return (typeof roleEpoch === 'number') ? roleEpoch : 0; }

  function getClient() {
    if (sbClient) return Promise.resolve(sbClient);
    if (sbLoading) return sbLoading;
    sbLoading = new Promise(function (resolve) {
      function make() {
        try {
          sbClient = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {
            auth: { persistSession: true, autoRefreshToken: false, detectSessionInUrl: false }
          });
        } catch (e) { sbClient = null; }
        resolve(sbClient);
      }
      if (window.supabase && window.supabase.createClient) return make();
      /* 로컬 벤더 사본 → 다중 CDN 순서로 시도하는 공용 로더 (2026-12-13) */
      if (window.HSELibs && window.HSELibs.load) {
        window.HSELibs.load('supabase').then(function (ok) {
          if (ok && window.supabase && window.supabase.createClient) return make();
          sbClient = null; resolve(null);
        }, function () { sbClient = null; resolve(null); });
        return;
      }
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js';
      s.onload = make;
      s.onerror = function () { sbClient = null; resolve(null); };
      document.head.appendChild(s);
    });
    return sbLoading;
  }

  async function getSession(force) {
    var now = Date.now();
    /* 시작 시점의 계정 세대(accountEpoch)와 권한 세대(roleEpoch)를 함께 캡처한다. */
    var epoch0 = currentAccountEpoch(), repoch0 = currentRoleEpoch();
    /* 캐시 조회: 저장된 (accountEpoch, roleEpoch) 태그가 현재와 모두 일치할 때만 반환한다.
       같은 UID 라도 권한 상실·회복이 있었으면 이전 세대 캐시를 재사용하지 않는다. */
    if (!force && sessCache.session !== undefined && sessCache.epoch === epoch0 && sessCache.repoch === repoch0 && (now - sessCache.at) < 5000) return sessCache.session;
    var sb = await getClient();
    var sess = null;
    if (sb) {
      try { var r = await sb.auth.getSession(); sess = (r && r.data && r.data.session) || null; } catch (e) { sess = null; }
    }
    /* 비동기 응답이 늦게 도착해도 계정 세대 또는 권한 세대가 하나라도 바뀌었으면
       sessCache 에 쓰지 않고 null 반환 — 낡은 세션이 캐시를 다시 오염시키지 않는다. */
    if (currentAccountEpoch() !== epoch0 || currentRoleEpoch() !== repoch0) return null;
    sessCache = { at: Date.now(), session: sess, epoch: epoch0, repoch: repoch0 };
    return sess;
  }

  function actorName(sess) {
    if (!sess || !sess.user) return '';
    var md = sess.user.user_metadata || {};
    return trim(md.name || md.nickname || md.full_name || '');
  }

  /* 결재자 이름은 계정별·게스트별 키에 분리한다. 계정 확인 전·전환 중에는 읽지도 쓰지도 않는다.
     소유자를 알 수 없는 구 공용 키(v1)는 읽지 않고 그대로 둔다. */
  function actorScopeKey() {
    var st = window.JSA && JSA.state;
    if (!st) return '';
    if (st.authState === 'member' && st.accountUid) return 'hse.jsa.actors.v2.u.' + encodeURIComponent(st.accountUid);
    if (st.authState === 'guest') return 'hse.jsa.actors.v2.guest';
    return '';
  }
  /* 게스트 이름은 탭을 닫으면 사라지는 sessionStorage 에 둔다. 다만 같은 브라우저에서
     window.open·탭 복제(opener 가 sessionStorage 를 복사)하거나 브라우저 세션 복원으로
     탭이 되살아나면 남을 수 있으므로 "절대 남지 않는다"고 단정하지 않는다.
     회원은 계정별 localStorage 키에 남긴다(개인 PC 선택 기억 유지 · 다른 키 일괄 삭제 없음). */
  function actorStore() {
    var st = window.JSA && JSA.state;
    return (st && st.authState === 'guest') ? window.sessionStorage : window.localStorage;
  }
  function actorGet(key) {
    try { var s = actorStore().getItem(key); return s ? JSON.parse(s) : null; } catch (e) { return null; }
  }
  function actorSet(key, val) {
    try { actorStore().setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }

  /* 확정된 원격 권한 — HSEAuth 가 서버에서 확인한 역할(member/admin/super_admin)일 때만 true.
     미확인(pending)·조회 실패·강등 등급은 모두 false (fail-closed). */
  function roleConfirmedAdmin() {
    try { return canAdmin() === true; } catch (e) { return false; }
  }
  /* 계정 세대(epoch) — 액션·모달을 만든 시점의 확정 소유자(회원 UID 또는 게스트)와
     단조 증가 accountEpoch·roleEpoch, 확정 원격 권한(admin)을 캡처하고, await 전후·계정 리셋마다
     현재 상태와 대조한다. unknown·transition·failed·권한 미확인에서는 ok/authorized 가 차단된다. */
  function accountSnapshot() {
    var st = window.JSA && JSA.state;
    if (!st) return { ok: false, kind: '', uid: '', epoch: -1, repoch: roleEpoch, admin: false, authState: 'unknown' };
    var ast = st.authState || 'unknown';
    var uid = (st.accountUid == null) ? null : String(st.accountUid);
    var epoch = (st.accountEpoch || 0);
    if (ast === 'member' && uid) return { ok: true, kind: 'member', uid: uid, epoch: epoch, repoch: roleEpoch, admin: roleConfirmedAdmin(), authState: ast };
    if (ast === 'guest' && uid === '') return { ok: true, kind: 'guest', uid: '', epoch: epoch, repoch: roleEpoch, admin: false, authState: ast };
    return { ok: false, kind: '', uid: uid == null ? '' : uid, epoch: epoch, repoch: roleEpoch, admin: false, authState: ast };
  }
  function snapshotStillCurrent(snap) {
    if (!snap || !snap.ok) return false;
    var cur = accountSnapshot();
    if (!(cur.ok && cur.kind === snap.kind && cur.uid === snap.uid && cur.epoch === snap.epoch)) return false;
    if (cur.repoch !== snap.repoch) return false;             /* 권한 상실·리셋이 있었으면 그 전 스냅샷은 무효 */
    /* 회원 경로(원격 요청 가능)는 캡처 시점과 현재 모두 확정 원격 권한(canAdmin)이 true 여야 한다.
       게스트 로컬 전용(원격 요청 없음)은 권한 요구 대상이 아니므로 그대로 허용한다. */
    if (snap.kind === 'member') {
      if (snap.admin !== true || cur.admin !== true || !roleConfirmedAdmin()) return false;
    }
    return true;
  }
  /* 계정 세대 + 확정 원격 권한을 함께 확인한다(회원 경로는 canAdmin 까지 요구, 게스트 로컬은 세대만). */
  function stillAuthorized(snap) {
    if (!snap || !snap.ok) return false;
    if (snap.kind === 'member' && !roleConfirmedAdmin()) return false;
    return snapshotStillCurrent(snap);
  }
  var OWNER_KEYS = ['ownerId', 'owner_id', 'user_id', 'uid'];
  function isGuestOwnedDoc(d) {
    if (!d || !d.id) return false;
    for (var i = 0; i < OWNER_KEYS.length; i++) {
      if (Object.prototype.hasOwnProperty.call(d, OWNER_KEYS[i])) return false;
    }
    return true;
  }
  /* 레코드 소유자 확인 — 원격 레코드는 확정 회원의 UID 와 존재하는 모든 소유자 필드가
     일치해야 하고(누락·불일치 fail-closed), 로컬 레코드는 확정 게스트의 소유자 필드 없는
     게스트 문서만 허용한다. 클라이언트 ID 일치만으로 접근을 가정하지 않는다. */
  function recordOwnerCheck(rec, snap) {
    if (!rec || !snap || !snap.ok) return false;
    if (rec.origin === 'remote') {
      if (snap.kind !== 'member' || !snap.uid) return false;
      var seen = 0;
      for (var i = 0; i < OWNER_KEYS.length; i++) {
        var k = OWNER_KEYS[i];
        if (!Object.prototype.hasOwnProperty.call(rec, k)) continue;
        if (rec[k] == null || String(rec[k]) === '' || String(rec[k]) !== snap.uid) return false;
        seen++;
      }
      return seen > 0;
    }
    if (snap.kind !== 'guest') return false;
    return isGuestOwnedDoc(rec);
  }

  /* 계정 리셋으로 무효화할 진행 중 비동기 작업(원격 변경·대시보드 조회) */
  var pendingAccountOps = [];
  function trackAccountOp(ctl) { if (ctl) pendingAccountOps.push(ctl); return ctl; }
  function untrackAccountOp(ctl) { var i = pendingAccountOps.indexOf(ctl); if (i >= 0) pendingAccountOps.splice(i, 1); }

  window.addEventListener('jsa:account-reset', function () {
    ['dAuthor', 'dReviewer', 'dApprover'].forEach(function (id) { if ($(id)) $(id).value = ''; });
    try { window.sessionStorage.removeItem('hse.jsa.actors.v2.guest'); } catch (e) { /* ignore */ }
    resetP45AccountState();
  });

  function readActors() {
    var key = actorScopeKey();
    var a = key ? actorGet(key) : null;
    if (!a || typeof a !== 'object') a = {};
    ['author', 'reviewer', 'approver'].forEach(function (k) { a[k] = trim(a[k] || ''); });
    return a;
  }
  function saveActors() {
    var a = {
      author: trim(($('dAuthor') || {}).value || ''),
      reviewer: trim(($('dReviewer') || {}).value || ''),
      approver: trim(($('dApprover') || {}).value || '')
    };
    var key = actorScopeKey();
    if (key) actorSet(key, a);
    return a;
  }
  function paintActors() {
    var a = readActors();
    if ($('dAuthor') && !$('dAuthor').value) $('dAuthor').value = a.author || '';
    if ($('dReviewer') && !$('dReviewer').value) $('dReviewer').value = a.reviewer || '';
    if ($('dApprover') && !$('dApprover').value) $('dApprover').value = a.approver || '';
  }

  function wfOf(rec) {
    var w = rec && rec.workflow;
    return (w && typeof w === 'object' && !Array.isArray(w)) ? w : {};
  }
  function statusOf(rec) {
    var s = (rec && rec.status) || 'draft';
    return STATUS[s] ? s : 'draft';
  }
  function statusChip(st, extraCls) {
    var s = STATUS[st] || STATUS.draft;
    return '<span class="chip ' + s.chip + (extraCls ? ' ' + extraCls : '') + '">' + s.label + '</span>';
  }

  function addHistory(wf, from, to, by, note) {
    if (!Array.isArray(wf.history)) wf.history = [];
    wf.history.push({ at: new Date().toISOString(), from: from || '', to: to || '', by: by || '', note: note || '' });
    if (wf.history.length > 60) wf.history = wf.history.slice(-60);
    return wf;
  }

  function patchStorageRecord(id, patch, snap) {
    /* 로컬 저장소(게스트 문서)는 확정 게스트일 때만, 소유자 필드가 없는 게스트 문서만 고친다.
       다른 계정·소유자 필드가 남은 레코드는 건드리지 않는다(fail-closed). */
    if (!snap || snap.kind !== 'guest') return false;
    var changed = false;
    ['hse.jsa.docs.v1', 'hse.jsa.cache.v1'].forEach(function (key) {
      try {
        var arr = JSON.parse(window.localStorage.getItem(key) || '[]');
        if (!Array.isArray(arr)) return;
        var hit = false;
        arr = arr.map(function (d) {
          if (d && d.id === id && isGuestOwnedDoc(d)) { hit = true; return Object.assign({}, d, patch); }
          return d;
        });
        if (hit) { window.localStorage.setItem(key, JSON.stringify(arr)); changed = true; }
      } catch (e) { /* ignore */ }
    });
    return changed;
  }

  var STATUS_NEXT = { reviewed: 1, approved: 1, rejected: 1, draft: 1 };

  /* 낙관적 잠금(버전 조건) 불일치·버전 누락 — 성공으로 처리하지 않고 재조회를 안내한다.
     UI·캐시·저장소는 어떤 것도 바꾸지 않는다. */
  function staleVersionNotice() {
    toast('문서가 그 사이 변경되었습니다. 최신 내용으로 새로고침 후 다시 확인해 주세요.', 'warn');
  }

  /* 상태 변경 — 액션을 만든 시점의 (owner, accountEpoch) 스냅샷을 받아 await 전후와
     원격 쓰기 직전·직후에 현재 상태·권위 세션·레코드 소유자를 대조한다.
     하나라도 불일치·미확인·전환 중이면 조용히 false 를 돌려주고 어떤 변경·성공 표시·
     캐시 갱신도 하지 않는다.
     원격 문서는 읽을 때 확보한 버전(rec.updatedAt ← DB updated_at)을 UPDATE 조건
     (id + user_id + updated_at)에 넣는 원자적 낙관적 잠금으로 최신 명단·이력의
     lost-update 를 막는다. 버전 누락·0행(충돌)은 fail-closed 로 차단하고, 성공 시
     반환된 새 updated_at 을 문서·캐시에 반영해 연속 전환도 안전하게 한다. */
  async function changeStatus(rec, next, opts) {
    opts = opts || {};
    if (!rec || !STATUS_NEXT[next]) return false;
    /* 진입 시점: 확정 원격 권한(회원 경로)과 계정 세대·소유자를 모두 확인한다 */
    if (rec.origin === 'remote' && !roleConfirmedAdmin()) return false;
    var snap = opts.accountSnapshot || accountSnapshot();
    if (!snap || !snap.ok) return false;                       /* 미확인·전환 중·실패 */
    if (!stillAuthorized(snap)) return false;                  /* 세대·권한 상실·미확인 */
    if (!recordOwnerCheck(rec, snap)) return false;            /* 소유자·권한 불일치 */
    if (rec.origin === 'remote' && (snap.kind !== 'member' || snap.admin !== true)) return false;
    if (rec.origin !== 'remote' && snap.kind !== 'guest') return false;
    /* 원격 문서는 버전(updated_at)이 확인되지 않으면 어떤 요청도 보내지 않는다(fail-closed) */
    var expectedUpdatedAt = '';
    if (rec.origin === 'remote') {
      expectedUpdatedAt = (typeof rec.updatedAt === 'string') ? rec.updatedAt : '';
      if (!expectedUpdatedAt) { staleVersionNotice(); return false; }
    }
    var cur = statusOf(rec);
    if (cur === next) { toast('이미 ' + STATUS[next].label + ' 상태입니다.', 'warn'); return false; }
    var actors = readActors();
    var wf = JSON.parse(JSON.stringify(wfOf(rec)));
    var now = new Date().toISOString();
    var by = '';
    var sess = null;
    if (snap.kind === 'member') {
      sess = await getSession(true);                            /* 권위 세션 확인 */
      if (!stillAuthorized(snap)) return false;                 /* await 후: 세대·확정 권한 재확인 */
      if (!sess || !sess.user || String(sess.user.id) !== snap.uid) return false;
    }
    var authName = actorName(sess);
    if (next === 'reviewed') { by = actors.reviewer || authName || actors.author || '검토자'; wf.reviewed = { by: by, at: now }; delete wf.rejected; }
    else if (next === 'approved') { by = actors.approver || authName || '승인자'; wf.approved = { by: by, at: now }; }
    else if (next === 'rejected') {
      by = actors.approver || authName || '승인자';
      wf.rejected = { by: by, at: now, reason: trim(opts.reason || '') };
      delete wf.approved;
    } else if (next === 'draft') { by = actors.author || ''; }
    if (!wf.author) wf.author = actors.author || authName || '';
    addHistory(wf, cur, next, by, opts.reason || '');

    var newUpdatedAt = '';
    if (rec.origin === 'remote') {
      var sb = await getClient();
      if (!stillAuthorized(snap)) return false;                 /* await 후: 세대·확정 권한 재확인 */
      sess = await getSession(true);
      if (!stillAuthorized(snap)) return false;                 /* await 후: 세대·확정 권한 재확인 */
      if (!sb || !sess || !sess.user || String(sess.user.id) !== snap.uid) return false;
      if (!recordOwnerCheck(rec, snap)) return false;
      /* 원격 dispatch 직전: 확정 원격 권한·세대를 다시 확인한다. 불통과면 아무 요청도 보내지 않는다. */
      if (!roleConfirmedAdmin() || !stillAuthorized(snap)) return false;
      /* AbortController.abort 는 늦은 응답을 클라이언트 결과로 반영하지 않게 할 뿐,
         이미 서버에 전달된 요청의 서버 쪽 반영(롤백)을 보장하지 않는다. 최종 차단은 서버 RLS·정책 몫이다. */
      var ctl = trackAccountOp((typeof AbortController !== 'undefined') ? new AbortController() : null);
      try {
        /* 원자적 낙관적 잠금: 읽은 시점의 버전(updated_at)까지 WHERE 조건에 걸어,
           그 사이 다른 저장·검토로 행이 바뀌었으면 0행(충돌)이 되어 덮어쓰지 않는다.
           (jsa_documents_touch 트리거가 UPDATE 시 updated_at 을 now() 로 갱신) */
        var q = sb.from('jsa_documents').update({ status: next, workflow: wf })
          .eq('id', rec.id).eq('user_id', snap.uid).eq('updated_at', expectedUpdatedAt)
          .select('id,status,workflow,user_id,updated_at');
        if (ctl && typeof q.abortSignal === 'function') q.abortSignal(ctl.signal);
        var r = await q;
        /* 응답 직후: 중단·세대 변경·권한 상실이면 어떤 로컬 상태·캐시·표시도 반영하지 않는다 */
        if ((ctl && ctl.signal.aborted) || !stillAuthorized(snap)) return false;
        if (r && r.error) throw new Error(r.error.message || 'DB 저장 실패');
        var rowsUpd = (r && r.data) ? (Array.isArray(r.data) ? r.data : [r.data]) : [];
        /* 0행 = 버전 불일치(더 최신 저장·검토 있음) 또는 RLS 차단 → fail-closed, UI/캐시 미변경 */
        if (!rowsUpd.length) { staleVersionNotice(); return false; }
        var rowUpd = rowsUpd[0];
        if (!rowUpd || !rowUpd.user_id || String(rowUpd.user_id) !== snap.uid) return false;
        /* 새 버전이 응답에 없으면 다음 전환의 잠금을 보장할 수 없으므로 성공으로 처리하지 않는다 */
        newUpdatedAt = (typeof rowUpd.updated_at === 'string') ? rowUpd.updated_at : '';
        if (!newUpdatedAt) { staleVersionNotice(); return false; }
        if (rowUpd.workflow && typeof rowUpd.workflow === 'object') wf = rowUpd.workflow;
      } catch (eUpd) {
        if ((ctl && ctl.signal.aborted) || !stillAuthorized(snap)) return false;
        throw eUpd;
      } finally {
        untrackAccountOp(ctl);
      }
    } else {
      if (!stillAuthorized(snap) || !recordOwnerCheck(rec, snap) || snap.kind !== 'guest') return false;
      if (!pointStorage(rec.id, next, wf, snap)) return false;
    }
    if (!stillAuthorized(snap)) return false;
    rec.status = next;
    rec.workflow = wf;
    if (newUpdatedAt) rec.updatedAt = newUpdatedAt;             /* 성공 시 새 버전을 문서에 반영 */
    if (window.JSA && JSA.state && Array.isArray(JSA.state.docs)) {
      JSA.state.docs.forEach(function (d) { if (d.id === rec.id) { d.status = next; d.workflow = wf; if (newUpdatedAt) d.updatedAt = newUpdatedAt; } });
      if (newUpdatedAt && JSA.state.current && JSA.state.current.id === rec.id) JSA.state.current.updatedAt = newUpdatedAt;
      /* 편집기에 같은 문서가 열려 있으면 그 문서도 같은 상태를 쓴다(편집기를 다시 열 필요 없음) */
      if (typeof JSA.applyStatusChange === 'function') JSA.applyStatusChange(rec.id, next, wf);
    }
    if (rec.origin === 'remote') patchStorageRecord(rec.id, { status: next, workflow: wf, updatedAt: newUpdatedAt }, snap);
    var i;
    for (i = 0; i < dash.docs.length; i++) {
      if (dash.docs[i].id === rec.id) { dash.docs[i].status = next; dash.docs[i].workflow = wf; if (newUpdatedAt) dash.docs[i].updatedAt = newUpdatedAt; }
    }
    syncApprovalBar(true);
    stampSig = '';
    refreshPreviewStamp(true);
    if (!$('viewDash').classList.contains('hidden')) renderDashAll();
    return true;
  }

  /* 게스트 문서(localStorage)를 직접 고친다 */
  function pointStorage(id, next, wf, snap) {
    return patchStorageRecord(id, { status: next, workflow: wf }, snap);
  }

  /* ------------------------------------------------- 반려 사유 · 이력 모달 */
  var activeModal = null;
  /* 열려 있는 p45 모달을 명시적으로 닫고 closure 상태(closed)를 정리한다.
     계정 리셋 때 남은 이전 계정의 반려 모달·액션이 계속 동작하지 않게 한다. */
  function closeP45Modal() {
    var m = activeModal;
    activeModal = null;
    if (m) { m.closed = true; if (m.el && m.el.parentNode) m.el.parentNode.removeChild(m.el); }
    var el = $('p45Modal');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }
  function showModal(opts) {
    closeP45Modal();
    var wrap = document.createElement('div');
    wrap.id = 'p45Modal';
    wrap.className = 'fixed inset-0 z-[60] bg-navy-950/60 px-3 py-6 overflow-y-auto';
    wrap.innerHTML = '<div class="mx-auto max-w-lg bg-white rounded-2xl shadow-2xl overflow-hidden">' +
      '<div class="flex items-start justify-between gap-3 px-4 py-3 border-b border-slate-200 bg-slate-50">' +
      '<h3 class="text-[13.5px] font-bold">' + esc(opts.title || '') + '</h3>' +
      '<button type="button" data-p45close class="w-8 h-8 rounded-lg border border-slate-300 text-slate-500 hover:bg-slate-100 text-[15px] leading-none" aria-label="닫기">×</button></div>' +
      '<div class="p-4 text-[12.5px] text-slate-700 max-h-[62vh] overflow-y-auto">' + (opts.body || '') + '</div>' +
      '<div class="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap justify-end gap-2" data-p45foot></div></div>';
    document.body.appendChild(wrap);
    var modal = { el: wrap, closed: false, snapshot: opts.accountSnapshot || null };
    activeModal = modal;
    function dismiss() {
      if (modal.closed) return;
      modal.closed = true;
      if (activeModal === modal) activeModal = null;
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
    }
    modal.dismiss = dismiss;
    var foot = wrap.querySelector('[data-p45foot]');
    (opts.actions || []).forEach(function (a) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = a.cls || 'px-3.5 py-2 rounded-xl bg-navy-900 hover:bg-navy-800 text-white font-bold text-[12px]';
      b.textContent = a.label;
      b.addEventListener('click', function () {
        if (modal.closed) return;
        if (a.onClick && a.onClick(wrap, modal) === false) return;
        if (!a.keepOpen) dismiss();
      });
      foot.appendChild(b);
    });
    wrap.addEventListener('click', function (ev) { if (ev.target === wrap) dismiss(); });
    wrap.querySelectorAll('[data-p45close]').forEach(function (b) {
      b.addEventListener('click', function () { dismiss(); });
    });
    return wrap;
  }

  function promptReject(rec, done) {
    /* 진입 시점: 회원 경로는 확정 원격 권한(canAdmin)까지 확인한다. 불통과·미확인·강등은 조용히 차단 */
    if (rec && rec.origin === 'remote' && !roleConfirmedAdmin()) return false;
    var snap = accountSnapshot();
    if (!snap.ok || !stillAuthorized(snap) || !recordOwnerCheck(rec, snap)) return false;
    if (rec.origin === 'remote' && (snap.kind !== 'member' || snap.admin !== true)) return false;
    if (rec.origin !== 'remote' && snap.kind !== 'guest') return false;
    var modalRef = null;
    showModal({
      title: '반려 사유 입력 — ' + (rec.docNo || (rec.meta && rec.meta.docNo) || ''),
      accountSnapshot: snap,
      body: '<p class="mb-2 text-[11.5px] text-slate-500">반려 사유는 문서 이력에 남습니다. (예: LOTO 절차 보완 후 재상신)</p>' +
        '<textarea id="p45Reason" rows="3" class="fld" placeholder="반려 사유를 적어 주세요"></textarea>',
      actions: [
        { label: '취소', cls: 'px-3 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold text-[12px]' },
        {
          label: '반려하기', cls: 'px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-[12px]',
          onClick: function (wrap) {
            if (modalRef && modalRef.closed) return false;
            /* 모달을 연 뒤 계정이 바뀌었거나 신원·권한이 미확정·상실이면 로컬·원격 변경 없이 닫는다 */
            if (!stillAuthorized(snap) || !recordOwnerCheck(rec, snap)) { closeP45Modal(); return false; }
            var v = trim((wrap.querySelector('#p45Reason') || {}).value || '');
            if (v.length < 2) { toast('반려 사유를 2자 이상 적어 주세요.', 'err'); return false; }
            changeStatus(rec, 'rejected', { reason: v, accountSnapshot: snap }).then(function (ok) {
              if (ok) {
                if (stillAuthorized(snap)) toast('반려로 기록했습니다.', 'ok');
                if (done) done();
              }
            }).catch(function (e) {
              if (!stillAuthorized(snap)) return;
              toast('반려 처리 실패: ' + e.message, 'err');
            });
          }
        }
      ]
    });
    modalRef = activeModal;
    return true;
  }

  function historyModal(rec) {
    var wf = wfOf(rec);
    var rows = (wf.history || []).slice().reverse();
    var labels = { draft: '임시저장', reviewed: '검토완료', approved: '승인완료', rejected: '반려' };
    var html = '<div class="space-y-2">' + (rows.length ? rows.map(function (h) {
      return '<div class="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">' +
        '<div class="flex flex-wrap items-center gap-1.5 text-[11.5px]">' +
        '<span class="font-bold">' + esc(labels[h.to] || h.to || '') + '</span>' +
        (h.from ? '<span class="text-slate-400">' + esc(labels[h.from] || h.from) + ' →</span>' : '') +
        '<span class="text-slate-500">' + esc(fmtDate(h.at)) + '</span>' +
        (h.by ? '<span class="chip bg-white border border-slate-200 text-slate-600">' + esc(h.by) + '</span>' : '') +
        '</div>' + (h.note ? '<p class="mt-1 text-[11.5px] text-rose-700">' + esc(h.note) + '</p>' : '') + '</div>';
    }).join('') : '<p class="text-[12px] text-slate-500">아직 결재 이력이 없습니다.</p>') + '</div>';
    if (wf.author) html += '<p class="mt-2 text-[11.5px] text-slate-500">작성자 <b>' + esc(wf.author) + '</b></p>';
    var ok = wf.approved ? '<p class="mt-1 text-[11.5px] text-sky-700">승인 <b>' + esc(wf.approved.by || '') + '</b> · ' + esc(fmtDate(wf.approved.at)) + '</p>' : '';
    var no = wf.rejected ? '<p class="mt-1 text-[11.5px] text-rose-700">반려 <b>' + esc(wf.rejected.by || '') + '</b> · ' + esc(fmtDate(wf.rejected.at)) + (wf.rejected.reason ? ' — ' + esc(wf.rejected.reason) : '') + '</p>' : '';
    showModal({
      title: '결재 이력 — ' + ((rec.meta && rec.meta.docNo) || rec.docNo || ''),
      accountSnapshot: accountSnapshot(),
      body: html + ok + no,
      actions: [{ label: '닫기', cls: 'px-3 py-2 rounded-xl bg-navy-900 text-white font-bold text-[12px]' }]
    });
  }

  /* ------------------------------------------------------ 편집 화면 승인 바 */
  function approvalButtons(rec, st) {
    var b = [];
    if (st === 'draft') b.push('<button type="button" data-p45act="reviewed" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11.5px] font-bold">검토완료로 올리기</button>');
    if (st === 'reviewed') {
      b.push('<button type="button" data-p45act="approved" class="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11.5px] font-bold">승인</button>');
      b.push('<button type="button" data-p45act="rejected" class="px-2.5 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-[11.5px] font-bold">반려</button>');
    }
    if (st === 'approved') {
      b.push('<button type="button" data-p45act="reviewed" class="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-[11.5px] font-bold">검토완료로 되돌리기</button>');
      b.push('<button type="button" data-p45act="rejected" class="px-2.5 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-[11.5px] font-bold">반려</button>');
    }
    if (st === 'rejected') {
      b.push('<button type="button" data-p45act="reviewed" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11.5px] font-bold">재상신(검토완료)</button>');
      b.push('<button type="button" data-p45act="approved" class="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11.5px] font-bold">승인</button>');
    }
    b.push('<button type="button" data-p45act="history" class="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-600 hover:bg-slate-50 text-[11.5px] font-bold">결재 이력</button>');
    return b.join(' ');
  }

  var lastBarSig = '';
  function syncApprovalBar(force) {
    var bar = $('p45Approval');
    if (!bar) return;
    syncHeaderPhase();
    /* 승인 도구는 권한 있는 별도 영역(#viewAdmin) 안에서만 보인다.
       내용은 권한과 관계없이 현재 문서 기준으로 갱신해 둔다(상태 띄·PDF 가 같은 값을 쓴다). */
    var adminView = $('viewAdmin');
    var canSee = canAdmin() && adminView && !adminView.classList.contains('hidden');
    bar.classList.toggle('hidden', !canSee);
    var cur = (window.JSA && JSA.state) ? JSA.state.current : null;
    var info = currentStatusInfo();
    var sig = (cur && cur.id
      ? cur.id + '|' + statusOf(cur) + '|' + (info.edited ? 'E' : '-') + '|' + JSON.stringify(wfOf(cur).history || []).length
      : 'none');
    if (!force && sig === lastBarSig) return;
    lastBarSig = sig;

    if (!cur || !cur.id) {
      bar.innerHTML = '<div class="flex flex-wrap items-center gap-2">' +
        '<span class="text-[11.5px] font-bold text-slate-600">승인 워크플로</span>' +
        '<span class="chip bg-slate-100 text-slate-500">저장 전</span>' +
        '<span class="text-[11px] text-slate-500">저장하면 검토완료 → 승인완료/반려로 넘길 수 있고, 결재 이력이 문서에 남습니다.</span></div>';
      return;
    }
    var st = statusOf(cur);
    var wf = wfOf(cur);
    var last = (wf.history || []).slice(-1)[0];
    var prefix = st === 'approved' ? '승인 ' : st === 'rejected' ? '반려 ' : st === 'reviewed' ? '검토 ' : '';
    var line = '';
    /* 승인 띠(화면·PDF·인쇄본)와 같은 규칙 — 상태를 만든 기록만 깨끗하게 붙는다.
       임시저장(draft)에는 검토자·승인자 정보를 붙이지 않고, 승인 기록이 없는데
       검토자를 승인자처럼 보여 주지도 않는다. */
    if (info.edited) line = '저장본과 내용이 다릅니다 — 저장한 뒤 다시 검토·승인을 받아 주세요.';
    else if (info.by || info.at) line = prefix + esc(info.by || '') + (info.at ? ' · ' + esc(info.at) : '');
    else if (st !== 'draft' && last) line = esc(STATUS[last.to] ? STATUS[last.to].label : last.to) + ' · ' + esc(fmtDate(last.at));
    bar.innerHTML = '<div class="flex flex-wrap items-center gap-2">' +
      '<span class="text-[11.5px] font-bold text-slate-600">승인 워크플로</span>' +
      (info.edited ? editedChip() : statusChip(st)) +
      '<span class="text-[11px] text-slate-500 min-w-0">' + (cur.origin === 'local' ? '이 브라우저 문서 · ' : '') + line + '</span>' +
      '<span class="ml-auto flex flex-wrap gap-1.5">' + approvalButtons(cur, st) + '</span></div>' +
      (cur.origin === 'local' ? '<p class="mt-1 text-[10.5px] text-amber-700">게스트 문서입니다 — 결재 이력은 이 브라우저에만 남습니다. 로그인 후 저장하면 서버에 기록됩니다.</p>' : '');
  }

  function mountApprovalBar() {
    if ($('p45Approval')) return;
    var host = $('adminCurrentHost');
    if (!host) return;
    var bar = document.createElement('div');
    bar.id = 'p45Approval';
    bar.className = 'hidden rounded-xl border border-slate-200 bg-slate-50 p-3';
    host.appendChild(bar);
    bar.addEventListener('click', function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-p45act]') : null;
      if (!b) return;
      if (!canAdmin()) { toast('승인·이력 도구는 로그인한 정회원·관리자만 사용할 수 있습니다.', 'warn'); return; }
      var act = b.getAttribute('data-p45act');
      var cur = (window.JSA && JSA.state) ? JSA.state.current : null;
      if (!cur || !cur.id) return;
      var snap = accountSnapshot();
      if (!snap.ok || !stillAuthorized(snap) || !recordOwnerCheck(cur, snap)) return;   /* 미확인·전환 중·권한 상실·소유자 불일치 → 조용히 차단 */
      if (act === 'history') return historyModal(cur);
      if (act === 'rejected') return promptReject(cur, function () { syncApprovalBar(true); });
      changeStatus(cur, act, { accountSnapshot: snap }).then(function (ok) {
        if (ok) {
          if (stillAuthorized(snap)) toast(STATUS[act].label + '로 바꿨습니다.', 'ok');
        }
      }).catch(function (e) {
        if (!stillAuthorized(snap)) return;
        toast('상태 변경 실패: ' + e.message, 'err');
      });
    });
  }

  /* ======================================================================
     5) 이력 · 통계 대시보드
     ====================================================================== */
  var dash = { docs: [], loaded: false, err: '', filter: '', busy: false };
  var dashSeq = 0;   /* 진행 중인 대시보드 조회 세대 — 계정 리셋·새 조회가 이전 응답을 무효화한다 */
  var dashBusyToken = null;

  /* 계정 리셋·권한 상실 시 p45 대시보드 데이터·캐시·모달·진행 중 작업을 모두 정리한다.
     jsa.js 가 accountEpoch 를 올린 뒤 jsa:account-reset 을 보내므로 캜처한 epoch 와
     달라진 비동기 완료 결과는 이후 stillAuthorized / dashSeq 검사에서 버려진다.
     abort 는 클라이언트가 늦은 응답을 결과로 반영하지 않게 할 뿐 서버 롤백을 보장하지 않는다. */
  function resetP45AccountState() {
    dashSeq++;
    roleEpoch++;                       /* 이전 권한·스냅샷으로 만든 작업을 영구 무효화 */
    clearSessCache();                  /* 이전 계정·권한 상태의 세션 캐시 초기화 */
    pendingAccountOps.slice().forEach(function (c) { try { c.abort(); } catch (e) { /* ignore */ } });
    pendingAccountOps.length = 0;
    dash.docs = []; dash.loaded = false; dash.err = ''; dash.filter = ''; dash.busy = false;
    dashBusyToken = null;
    closeP45Modal();
    ['dKpi', 'dMode', 'dHazard', 'dProcess', 'dEquip', 'dTimeline', 'dFilters', 'dList'].forEach(function (id) {
      var el = $(id); if (el) el.innerHTML = '';
    });
    var cnt = $('dCount'); if (cnt) cnt.textContent = '';
    var auth = $('dAuth');
    if (auth) {
      auth.className = 'mt-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11.5px] text-slate-600';
      auth.textContent = '저장소 확인 중…';
    }
    lastBarSig = ''; stampSig = '';
  }

  function mapRow(r) {
    return {
      id: r.id, origin: 'remote', ownerId: r.user_id ? String(r.user_id) : '', docNo: r.doc_no, rev: r.revision_no,
      title: r.job_title, process: r.process_name, equipment: r.equipment,
      level: r.detail_level === 'detailed' ? 'detailed' : 'simple',
      status: STATUS[r.status] ? r.status : 'draft',
      workflow: (r.workflow && typeof r.workflow === 'object') ? r.workflow : {},
      items: Array.isArray(r.items) ? r.items : [],
      media: Array.isArray(r.media_refs) ? r.media_refs : [],
      date: r.doc_date || '', updatedAt: r.updated_at || '', createdAt: r.created_at || ''
    };
  }
  function mapRec(d) {
    var m = d.meta || {};
    return {
      id: d.id, origin: 'local', docNo: m.docNo, rev: m.rev,
      title: m.taskName, process: m.process, equipment: m.equipment,
      level: d.detailLevel === 'detailed' ? 'detailed' : 'simple',
      status: STATUS[d.status] ? d.status : 'draft',
      workflow: wfOf(d), items: d.items || [], media: d.media || [],
      date: m.date || '', updatedAt: d.updatedAt || '', createdAt: d.createdAt || ''
    };
  }

  function waitForAccountSettlement(ms) {
    return new Promise(function (resolve) {
      var done = false, timer = null, iv = null;
      function finish() {
        if (done) return; done = true;
        if (timer) clearTimeout(timer);
        if (iv) clearInterval(iv);
        window.removeEventListener('jsa:account-reset', finish);
        window.removeEventListener('jsa:account-changed', finish);
        resolve();
      }
      timer = setTimeout(finish, ms || 1800);
      window.addEventListener('jsa:account-reset', finish);
      window.addEventListener('jsa:account-changed', finish);
      iv = setInterval(function () { if (accountSnapshot().ok) finish(); }, 40);
    });
  }

  async function loadDash(force) {
    var snap = accountSnapshot();
    if (!snap.ok) {
      /* 미확인(unknown)·전환 중(transition)에는 조회·렌더하지 않는다. 다만 첫 확인이 곧 끝나는
         경우에는 계정 확인·리셋이 끝날 때까지만 기다렸다가 다시 판정한다(여전히 미확인이면 종료).
         failed 는 기다리지 않고 바로 차단한다. */
      var ast0 = snap.authState;
      if (ast0 === 'unknown' || ast0 === 'transition') await waitForAccountSettlement(1800);
      snap = accountSnapshot();
      if (!snap.ok) return;
    }
    /* 진입 시점: 회원 경로는 확정 원격 권한(canAdmin)이 있어야 조회·렌더한다.
       불통과·미확인·강등이면 요청도 렌더도 없이 조용히 차단(게스트 로컬 전용은 그대로 허용). */
    if (snap.kind === 'member' && !roleConfirmedAdmin()) return;
    if (!stillAuthorized(snap)) return;
    /* 같은 계정·같은 세대의 조회가 이미 진행 중일 때만 중복 호출을 합친다.
       계정·세대가 바뀐 이전 조회가 남아 있으면 그 결과는 버리고 새 조회로 대체한다. */
    if (dash.busy && dashBusyToken && dashBusyToken.kind === snap.kind &&
        dashBusyToken.uid === snap.uid && dashBusyToken.epoch === snap.epoch) return;
    var seq = ++dashSeq;
    dash.busy = true;
    dashBusyToken = snap;
    var sb = null, sess = null, docs = [], errMsg = '';
    /* abort 는 늦은 응답을 클라이언트 결과로 반영하지 않게 할 뿐 서버 쪽 처리·롤백을 보장하지 않는다 */
    var ctl = trackAccountOp((typeof AbortController !== 'undefined') ? new AbortController() : null);
    function stale() { return seq !== dashSeq || !stillAuthorized(snap); }
    try {
      sb = await getClient();
      if (stale()) return;
      if (sb) {
        sess = await getSession(force);
        if (stale()) return;
      }
      var sessionOk = true;
      if (snap.kind === 'member') {
        /* 회원: 확정 원격 권한(canAdmin)과 권위 세션 UID 가 캜처한 소유자와 같을 때만 원격 조회 */
        if (!roleConfirmedAdmin() || !stillAuthorized(snap)) return;   /* await 후: 권한·세대 재확인 */
        if (!sess || !sess.user || String(sess.user.id) !== snap.uid) sessionOk = false;
      } else {
        sess = null;                         /* 게스트: 서버 행을 섞지 않는다 */
      }
      if (!sessionOk) errMsg = '로그인 계정을 다시 확인하지 못해 서버 목록을 불러오지 않았습니다.';
      if (sb && sess && sessionOk) {
        try {
          /* 원격 dispatch 직전: 확정 원격 권한·세대 재확인 */
          if (snap.kind === 'member' && (!roleConfirmedAdmin() || !stillAuthorized(snap))) return;
          var q = sb.from('jsa_documents')
            .select('id,user_id,doc_no,revision_no,job_title,process_name,equipment,detail_level,status,workflow,items,media_refs,doc_date,updated_at,created_at')
            .eq('user_id', snap.uid)
            .order('updated_at', { ascending: false }).limit(500);
          if (ctl && typeof q.abortSignal === 'function') q.abortSignal(ctl.signal);
          var r = await q;
          if (stale()) return;               /* 응답 직후: 세대·권한 재확인(상실·강등이면 미반영) */
          if (r.error) errMsg = r.error.message || 'DB 조회 오류';
          else docs = (r.data || []).filter(function (row) {
            /* 소유자(user_id)가 현재 캜처한 계정과 일치하는 행만 — 누락·불일치 fail-closed */
            return !!(row && row.user_id && String(row.user_id) === snap.uid);
          }).map(mapRow);
        } catch (e) { if (stale()) return; errMsg = (e && e.message) || String(e); }
      }
      if (stale()) return;
      if (snap.kind === 'guest') {
        var local = (window.JSA && JSA.state && JSA.state.docs) || [];
        local.forEach(function (d) {
          if (!d || !d.id) return;
          if (d.origin !== 'local') return;
          if (!isGuestOwnedDoc(d)) return;   /* 소유자 필드가 남은 문서는 게스트 화면에 올리지 않는다 */
          if (docs.some(function (x) { return x.id === d.id; })) return;
          docs.push(mapRec(d));
        });
      }
      if (stale()) return;
      dash.docs = docs;
      dash.loaded = true;
      dash.err = errMsg;

      var auth = $('dAuth');
      if (auth) {
        if (sessionOk && sess) {
          var nm = actorName(sess) || '로그인 사용자';
          auth.className = 'mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11.5px] text-emerald-900';
          auth.innerHTML = '✅ <b>서버 저장</b> — ' + esc(nm) + ' 계정의 JSA ' + docs.length + '건을 DB에서 불러왔습니다. 승인 상태·이력이 서버에 기록됩니다.';
        } else if (snap.kind === 'member') {
          auth.className = 'mt-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] text-amber-900';
          auth.innerHTML = '⚠️ <b>로그인 확인 필요</b> — ' + esc(errMsg || '계정 정보를 다시 확인하지 못해 서버 목록을 불러오지 않았습니다.');
        } else {
          auth.className = 'mt-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] text-amber-900';
          auth.innerHTML = '⚠️ <b>게스트 모드</b> — 이 브라우저에 저장된 JSA ' + docs.length + '건만 보입니다. ' +
            '승인 상태를 서버에 기록하려면 <a class="font-bold underline" href="#login" data-hse-login>로그인 →</a>' +
            ' 후 다시 열어 주세요. (게스트 문서도 이 브라우저 안에서는 결재 상태를 바꿀 수 있습니다)';
        }
        if (snap.kind === 'guest' && dash.err) auth.innerHTML += '<br><span class="text-rose-700">DB 조회 오류: ' + esc(dash.err) + '</span>';
      }
      renderDashAll();
    } finally {
      untrackAccountOp(ctl);
      if (seq === dashSeq) { dash.busy = false; dashBusyToken = null; }
    }
  }

  function bar(label, value, max, tone) {
    var pct = max > 0 ? Math.round(value / max * 100) : 0;
    return '<div class="mb-1.5">' +
      '<div class="flex items-baseline justify-between gap-2 text-[11.5px]">' +
      '<span class="truncate font-semibold text-slate-700">' + esc(label) + '</span>' +
      '<span class="mono text-slate-500 shrink-0">' + value + '건</span></div>' +
      '<div class="mt-0.5 h-2 rounded-full bg-slate-100 overflow-hidden">' +
      '<div class="h-full rounded-full ' + (tone || 'bg-amber-500') + '" style="width:' + Math.max(pct, value ? 4 : 0) + '%"></div></div></div>';
  }

  function kpiCard(st, n, total) {
    var s = STATUS[st];
    var pct = total ? Math.round(n / total * 100) : 0;
    var on = dash.filter === st;
    return '<button type="button" data-dfilter="' + st + '" class="text-left rounded-xl border p-3 transition ' +
      (on ? 'border-amber-400 bg-amber-50/60 ring-2 ring-amber-300' : 'border-slate-200 bg-white hover:border-amber-300') + '">' +
      '<div class="flex items-center gap-1.5"><span class="w-2 h-2 rounded-full" style="background:' + s.color + '"></span>' +
      '<span class="text-[11.5px] font-bold text-slate-600">' + s.label + '</span></div>' +
      '<p class="mt-1 text-[22px] font-black leading-none mono text-navy-900">' + n + '</p>' +
      '<p class="text-[10.5px] text-slate-400 mt-0.5">' + pct + '%</p></button>';
  }

  var HAZ_STOP = {};
  ('위험 위험요인 작업 작업자 경우 발생 가능 및 등 것 수 있다 있음 없음 상태 설비 장비 현장 주변 부근 때문 의해 대한 관련 미실시 미확인 확인 필요 작업중 작업전 작업후 중 인원 상황 시 소지 주의 관리 감독 안전 대책 조치 내용 단계 진행 사용 설치 해체 이동 운반 ' +
    '인한 위한 따른 통한 의한 하여 되어 되도록 않도록 않고 않는 같이 직접 각각 전체 일부 최소 최대 이상 이하 정상 적절 반드시 또한 그리고 그러나 또는 위해 통해 대해 따라 점검 실시 여부 미흡 미비 미조치 부적절 불량 파손 위험성 수준 지점 부위 곳 등등 때문입니다 입니다 습니다 합니다 됩니다').split(' ').forEach(function (w) { if (w) HAZ_STOP[w] = 1; });

  function hazardTop(docs, topN) {
    var cnt = {}, seen = {};
    docs.forEach(function (d) {
      var set = {};
      (d.items || []).forEach(function (it) {
        /* 한 작업에 위험 요소가 여러 쌍이면(상세 버전) 그 위험을 모두 센다 */
        var texts = (it && Array.isArray(it.hazards) && it.hazards.length)
          ? it.hazards.map(function (h) { return String((h && h.hazard) || ''); })
          : [String((it && it.hazard) || '')];
        texts.forEach(function (h) {
          h.replace(/[^0-9A-Za-z가-힣]+/g, ' ').split(' ').forEach(function (w) {
            if (w.length < 2 || HAZ_STOP[w]) return;
            if (set[w]) return;
            set[w] = 1;
            cnt[w] = (cnt[w] || 0) + 1;
          });
        });
      });
    });
    return Object.keys(cnt).map(function (k) { return { k: k, n: cnt[k] }; })
      .sort(function (a, b) { return b.n - a.n || (a.k < b.k ? -1 : 1); })
      .slice(0, topN || 5);
  }

  function groupTop(docs, pick, topN) {
    var cnt = {};
    docs.forEach(function (d) {
      var v = trim(pick(d) || '') || '(미입력)';
      cnt[v] = (cnt[v] || 0) + 1;
    });
    return Object.keys(cnt).map(function (k) { return { k: k, n: cnt[k] }; })
      .sort(function (a, b) { return b.n - a.n; }).slice(0, topN || 6);
  }

  function renderDashAll() {
    if (!$('dKpi')) return;
    paintActors();
    var docs = dash.docs || [];
    var total = docs.length;
    var st = { draft: 0, reviewed: 0, approved: 0, rejected: 0 };
    var lv = { simple: 0, detailed: 0 };
    docs.forEach(function (d) { st[statusOf(d)]++; lv[d.level === 'detailed' ? 'detailed' : 'simple']++; });

    /* KPI */
    $('dKpi').innerHTML = '<button type="button" data-dfilter="" class="text-left rounded-xl border p-3 ' +
      (dash.filter === '' ? 'border-amber-400 bg-amber-50/60 ring-2 ring-amber-300' : 'border-slate-200 bg-white hover:border-amber-300') + '">' +
      '<div class="text-[11.5px] font-bold text-slate-600">전체 JSA</div>' +
      '<p class="mt-1 text-[22px] font-black leading-none mono text-navy-900">' + total + '</p>' +
      '<p class="text-[10.5px] text-slate-400 mt-0.5">승인완료 ' + (total ? Math.round(st.approved / total * 100) : 0) + '%</p></button>' +
      kpiCard('draft', st.draft, total) + kpiCard('reviewed', st.reviewed, total) +
      kpiCard('approved', st.approved, total) + kpiCard('rejected', st.rejected, total);

    /* 작성 모드 비율 */
    var mt = lv.simple + lv.detailed;
    $('dMode').innerHTML = mt ? (
      '<div class="flex h-3 rounded-full overflow-hidden border border-slate-200">' +
      '<div class="bg-amber-500" style="width:' + Math.round(lv.simple / mt * 100) + '%"></div>' +
      '<div class="bg-navy-900" style="width:' + Math.round(lv.detailed / mt * 100) + '%"></div></div>' +
      '<div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px]">' +
      '<span><span class="inline-block w-2 h-2 rounded-full bg-amber-500 mr-1"></span>⚡ 간단 <b class="mono">' + lv.simple + '</b>건 (' + Math.round(lv.simple / mt * 100) + '%)</span>' +
      '<span><span class="inline-block w-2 h-2 rounded-full bg-navy-900 mr-1"></span>📋 상세 <b class="mono">' + lv.detailed + '</b>건 (' + Math.round(lv.detailed / mt * 100) + '%)</span></div>'
    ) : '<p class="text-[11.5px] text-slate-500">저장된 JSA가 없습니다.</p>';

    /* 위험요인 TOP5 */
    var hz = hazardTop(docs, 5);
    $('dHazard').innerHTML = hz.length ? hz.map(function (x, i) {
      return bar((i + 1) + '. ' + x.k, x.n, hz[0].n, i === 0 ? 'bg-rose-500' : i === 1 ? 'bg-orange-500' : 'bg-amber-400');
    }).join('') : '<p class="text-[11.5px] text-slate-500">분석표에 위험요인이 쌓이면 빈출 키워드를 보여 줍니다.</p>';

    /* 공정·설비 */
    var pr = groupTop(docs, function (d) { return d.process; }, 6);
    $('dProcess').innerHTML = pr.length ? pr.map(function (x) { return bar(x.k, x.n, pr[0].n, 'bg-sky-500'); }).join('') : '<p class="text-[11.5px] text-slate-500">공정 정보가 없습니다.</p>';
    var eq = groupTop(docs, function (d) { return d.equipment; }, 6);
    $('dEquip').innerHTML = eq.length ? eq.map(function (x) { return bar(x.k, x.n, eq[0].n, 'bg-emerald-500'); }).join('') : '<p class="text-[11.5px] text-slate-500">설비 정보가 없습니다.</p>';

    /* 타임라인 */
    var events = [];
    docs.forEach(function (d) {
      var wf = wfOf(d);
      (wf.history || []).forEach(function (h) {
        events.push({ at: h.at, docNo: d.docNo, title: d.title, to: h.to, by: h.by, note: h.note });
      });
    });
    events.sort(function (a, b) { return (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0); });
    var tl = events.slice(0, 12);
    $('dTimeline').innerHTML = tl.length ? tl.map(function (e) {
      var s = STATUS[e.to] || STATUS.draft;
      return '<div class="flex items-start gap-2 py-1.5 border-b border-slate-100 last:border-0">' +
        '<span class="mt-1 w-2 h-2 rounded-full shrink-0" style="background:' + s.color + '"></span>' +
        '<div class="min-w-0 flex-1"><p class="text-[11.5px] font-semibold text-slate-800 truncate">' +
        esc(e.docNo || '') + ' · ' + esc(e.title || '') + ' <span class="chip ' + s.chip + '">' + s.label + '</span></p>' +
        '<p class="text-[10.5px] text-slate-500">' + esc(fmtDate(e.at)) + (e.by ? ' · ' + esc(e.by) : '') + (e.note ? ' · ' + esc(e.note) : '') + '</p></div></div>';
    }).join('') : '<p class="text-[11.5px] text-slate-500">아직 결재 이력이 없습니다. 문서를 검토완료·승인으로 넘기면 여기에 쌓입니다.</p>';

    /* 필터 */
    var filters = [{ k: '', label: '전체' }].concat(Object.keys(STATUS).map(function (k) { return { k: k, label: STATUS[k].label }; }));
    $('dFilters').innerHTML = filters.map(function (f) {
      var on = dash.filter === f.k;
      return '<button type="button" data-dfilter="' + f.k + '" class="px-2 py-1 rounded-lg text-[11px] font-bold border ' +
        (on ? 'bg-navy-900 text-white border-navy-900' : 'bg-white text-slate-600 border-slate-300 hover:border-amber-400') + '">' + f.label + '</button>';
    }).join('');

    /* 목록 */
    var rows = dash.filter ? docs.filter(function (d) { return statusOf(d) === dash.filter; }) : docs;
    if ($('dCount')) $('dCount').textContent = '— ' + rows.length + '건' + (dash.filter ? ' (' + STATUS[dash.filter].label + ')' : '');
    $('dList').innerHTML = rows.length ? rows.map(docRow).join('') : '<div class="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">' +
      '<p class="text-[12.5px] font-bold text-slate-600">' + (total ? '이 상태의 문서가 없습니다.' : '아직 저장된 JSA가 없습니다.') + '</p>' +
      '<p class="text-[11.5px] text-slate-500 mt-1">새 JSA 작성(또는 첨부 방식의 전용 영상 분석)에서 초안을 만들고 저장해 보세요.</p></div>';
  }

  function docRow(d) {
    var st = statusOf(d);
    var wf = wfOf(d);
    var last = (wf.history || []).slice(-1)[0] || {};
    var acts = '<button type="button" data-dact="open" data-id="' + esc(d.id) + '" class="px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-[11.5px] font-bold">열기</button>';
    if (st === 'draft') acts += ' <button type="button" data-dact="reviewed" data-id="' + esc(d.id) + '" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11.5px] font-bold">검토완료</button>';
    if (st === 'reviewed') {
      acts += ' <button type="button" data-dact="approved" data-id="' + esc(d.id) + '" class="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11.5px] font-bold">승인</button>';
      acts += ' <button type="button" data-dact="rejected" data-id="' + esc(d.id) + '" class="px-2.5 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-[11.5px] font-bold">반려</button>';
    }
    if (st === 'approved') {
      acts += ' <button type="button" data-dact="reviewed" data-id="' + esc(d.id) + '" class="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-600 hover:bg-slate-50 text-[11.5px] font-bold">검토로 되돌리기</button>';
      acts += ' <button type="button" data-dact="rejected" data-id="' + esc(d.id) + '" class="px-2.5 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-[11.5px] font-bold">반려</button>';
    }
    if (st === 'rejected') {
      acts += ' <button type="button" data-dact="reviewed" data-id="' + esc(d.id) + '" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11.5px] font-bold">재상신</button>';
      acts += ' <button type="button" data-dact="approved" data-id="' + esc(d.id) + '" class="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11.5px] font-bold">승인</button>';
    }
    acts += ' <button type="button" data-dact="history" data-id="' + esc(d.id) + '" class="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-600 hover:bg-slate-50 text-[11.5px] font-bold">이력</button>';

    return '<div class="rounded-xl border border-slate-200 bg-white p-3">' +
      '<div class="flex flex-col sm:flex-row sm:items-start gap-2.5 sm:gap-3">' +
      '<div class="min-w-0 flex-1">' +
      '<div class="flex flex-wrap items-center gap-1.5 mb-1">' +
      '<span class="chip bg-white border border-slate-300 text-slate-700 mono">' + esc(d.docNo || '') + '</span>' +
      '<span class="chip bg-slate-100 text-slate-600">Rev ' + esc(String(d.rev == null ? 0 : d.rev)) + '</span>' +
      '<span class="chip ' + (STATUS[st] || STATUS.draft).chip + '">' + (STATUS[st] || STATUS.draft).label + '</span>' +
      '<span class="chip bg-amber-50 text-amber-700 border border-amber-200">' + (d.level === 'detailed' ? '📋 상세' : '⚡ 간단') + '</span>' +
      '<span class="chip ' + (d.origin === 'local' ? 'bg-slate-100 text-slate-500' : 'bg-sky-50 text-sky-700 border border-sky-200') + '">' +
      (d.origin === 'local' ? '이 브라우저' : '서버') + '</span>' +
      ((d.media || []).length ? '<span class="chip bg-slate-100 text-slate-500">참고 ' + d.media.length + '장</span>' : '') +
      '</div>' +
      '<p class="text-[13px] font-bold truncate">' + esc(d.title || '(작업명 없음)') + '</p>' +
      '<p class="text-[11px] text-slate-500 truncate">' +
      esc([d.date, d.process, d.equipment].filter(function (x) { return trim(x); }).join(' · ') || '—') +
      (d.updatedAt ? ' · 수정 ' + esc(fmtDate(d.updatedAt)) : '') + '</p>' +
      (last.at ? '<p class="mt-0.5 text-[10.5px] text-slate-400">최근 결재: ' + esc((STATUS[last.to] || {}).label || last.to || '') + ' · ' + esc(fmtDate(last.at)) + (last.by ? ' · ' + esc(last.by) : '') + '</p>' : '') +
      '</div>' +
      '<div class="flex flex-wrap gap-1.5 shrink-0">' + acts + '</div></div></div>';
  }

  function bindDash() {
    var view = $('viewDash');
    if (!view) return;
    view.addEventListener('click', function (ev) {
      var f = ev.target && ev.target.closest ? ev.target.closest('[data-dfilter]') : null;
      if (f) { dash.filter = f.getAttribute('data-dfilter') || ''; renderDashAll(); return; }
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-dact]') : null;
      if (!b) return;
      var id = b.getAttribute('data-id');
      var act = b.getAttribute('data-dact');
      var rec = null;
      (dash.docs || []).forEach(function (d) { if (d.id === id) rec = d; });
      if (!rec) return;
      var snap = accountSnapshot();
      if (!snap.ok || !stillAuthorized(snap) || !recordOwnerCheck(rec, snap)) return;   /* 미확인·전환 중·권한 상실·소유자 불일치 → 조용히 차단 */
      if (act === 'history') return historyModal(rec);
      if (act === 'open') return openDoc(id);
      if (act === 'rejected') {
        return promptReject(rec, function () { loadDash(true); });
      }
      changeStatus(rec, act, { accountSnapshot: snap }).then(function (ok) {
        if (ok) {
          if (stillAuthorized(snap)) {
            toast((STATUS[act] || {}).label + '(으)로 바꿨습니다.', 'ok');
            loadDash(true);
          }
        }
      }).catch(function (e) {
        if (!stillAuthorized(snap)) return;
        toast('상태 변경 실패: ' + e.message, 'err');
      });
    });
    var rf = $('dRefresh');
    if (rf) rf.addEventListener('click', function () { if (!stillAuthorized(accountSnapshot())) return; loadDash(true); toast('새로고침했습니다.'); });
    ['dAuthor', 'dReviewer', 'dApprover'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('change', function () { saveActors(); });
    });
  }

  function openDoc(id) {
    if (window.JSA && JSA.p45 && typeof JSA.p45.openById === 'function') {
      var ok = JSA.p45.openById(id);
      if (ok) { hideP45Views(); return; }
    }
    /* 폴백: 과거 조회 탭에서 문서번호로 찾아 연다 */
    var doc = null;
    (dash.docs || []).forEach(function (d) { if (d.id === id) doc = d; });
    if (!doc) return;
    showP45View('history');
    setTimeout(function () {
      var q = $('histQ');
      if (q) { q.value = doc.docNo || ''; q.dispatchEvent(new Event('input', { bubbles: true })); }
      setTimeout(function () {
        var btn = document.querySelector('#histList [data-act="open"][data-id="' + id + '"]');
        if (btn) btn.click();
      }, 550);
    }, 60);
  }
  function showP45View(key) {
    if (key === 'history' || key === 'similar' || key === 'new') {
      hideP45Views();
      var map = { new: 'viewNew', history: 'viewHistory', similar: 'viewSimilar' };
      ['viewNew', 'viewHistory', 'viewSimilar', 'viewUpgrade'].forEach(function (id) {
        var el = $(id); if (el) el.classList.toggle('hidden', id !== map[key]);
      });
      document.querySelectorAll('#tabBar [data-tab]').forEach(function (b) {
        var on = b.getAttribute('data-tab') === key;
        b.classList.toggle('is-on', on);
        b.classList.toggle('ring-2', on);
        b.classList.toggle('ring-amber-500', on);
        b.classList.toggle('bg-amber-50/40', on);
      });
      try { if (window.history && history.replaceState) history.replaceState(null, '', '#' + key); } catch (e) { /* ignore */ }
      if (key === 'history' && window.JSA && JSA.p45 && JSA.p45.reload) JSA.p45.reload();
    }
  }

  /* ======================================================================
     6) 표준 양식 승인 상태 배지 (표 구조는 그대로)
     ====================================================================== */
  /* 승인 띠 정보 — 화면·PDF·인쇄본이 같은 글자를 쓰도록 jsa.js 의 규칙(JSA.stampOfRecord)을
     그대로 빌려 쓴다. 여기서 따로 판단하지 않는다(세 곳의 표시 규칙이 100% 같아지는 이유). */
  function currentStatusInfo() {
    var cur = (window.JSA && JSA.state) ? JSA.state.current : null;
    var st = cur ? statusOf(cur) : 'draft';
    var saved = !!(cur && cur.id);
    var edited = !!(saved && window.JSA && JSA.state && JSA.state.edited);
    var s = (window.JSA && typeof JSA.stampOfRecord === 'function')
      ? JSA.stampOfRecord(cur, edited)
      : { label: (STATUS[st] || STATUS.draft).label, by: '', at: '' };
    return { status: st, saved: saved, edited: edited, label: s.label, by: s.by, at: s.at };
  }

  /* 인쇄·PDF(js/jsa-pdf.js)가 승인 상태 띠를 넣을 수 있도록 공개한다 */
  P45.stampInfo = function () {
    var info = currentStatusInfo();
    return { label: info.label, by: info.by || '', at: info.at || '' };
  };

  function editedChip() {
    return '<span class="chip bg-amber-100 text-amber-800 border border-amber-300">' +
      esc((window.JSA && JSA.stampEditedLabel) || '수정됨 — 재검토/저장 필요') + '</span>';
  }

  function stampHtml() {
    var info = currentStatusInfo();
    var s = STATUS[info.status] || STATUS.draft;
    var color = info.edited ? '#B45309' : s.color;
    return '<div class="p45-stamp" data-p45stamp="1" data-stamp-label="' + esc(info.label) + '"><span>승인 상태</span>' +
      '<span class="p45-stamp-badge" style="border-color:' + color + ';color:' + color + '">' + esc(info.label) + '</span>' +
      (info.by ? '<span class="p45-stamp-sub">' + esc(info.by) + (info.at ? ' · ' + esc(info.at) : '') + '</span>' : '') +
      '</div>';
  }

  var stampSig = '';
  function refreshPreviewStamp(force) {
    var box = $('previewInner');
    if (!box) return;
    var sheet = box.querySelector('.jsa-sheet');
    if (!sheet) return;
    var info = currentStatusInfo();
    var sig = String(sheet.innerHTML.length) + '|' + info.label + '|' + info.by + '|' + info.at;
    /* 본문이 다시 그려져 띠가 사라졌으면(sig 가 같아도) 반드시 다시 붙인다 */
    var old = box.querySelector('[data-p45stamp]');
    if (!force && old && sig === stampSig) return;
    stampSig = sig;
    if (old) old.parentNode.removeChild(old);
    box.insertAdjacentHTML('afterbegin', stampHtml());
  }

  function bindStamp() {
    var box = $('previewInner');
    if (!box) return;
    var mo = new MutationObserver(function () { setTimeout(function () { refreshPreviewStamp(false); }, 60); });
    mo.observe(box, { childList: true, subtree: false });
    window.addEventListener('beforeprint', function () {
      var root = $('printRoot');
      if (!root || !root.querySelector('.jsa-sheet')) return;
      if (root.querySelector('[data-p45stamp]')) return;
      root.insertAdjacentHTML('afterbegin', stampHtml());
    });
    /* 편집기가 문서를 바꾸거나(새 분석·저장·상태 변경·수정) → 승인 띠·승인 바를 즉시 다시 그린다 */
    window.addEventListener('jsa:doc-changed', function () {
      stampSig = '';
      lastBarSig = '';
      refreshPreviewStamp(true);
      syncApprovalBar(true);
    });
    setTimeout(function () { refreshPreviewStamp(false); }, 400);
  }

  /* ======================================================================
     7) 초기화
     ====================================================================== */
  function injectStyle() {
    if ($('p45Style')) return;
    var css = [
      '.p45-stamp{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-family:"Noto Sans KR",system-ui,sans-serif;',
      'font-size:10px;font-weight:700;color:#334155;padding:3px 6px;margin-bottom:5px;border:1px solid #E2E8F0;border-radius:6px;background:#F8FAFC}',
      '.p45-stamp-badge{border:1px solid #0284C7;border-radius:999px;padding:1px 7px;font-size:10px;font-weight:900;letter-spacing:.02em}',
      '.p45-stamp-sub{font-weight:500;color:#64748B}',
      '@media print{.p45-stamp{border:0;background:none;padding:0 0 2mm 0;margin:0 0 2mm 0;font-size:8.5pt;color:#000}',
      '.p45-stamp-badge{border:1px solid #000;color:#000;font-size:8.5pt}.p45-stamp-sub{color:#000}}',
      '#vFrameGrid figure img{background:#E2E8F0}',
      '#p45Modal textarea.fld{min-height:4.5rem}'
    ].join('');
    var st = document.createElement('style');
    st.id = 'p45Style';
    st.textContent = css;
    document.head.appendChild(st);
  }

  function fixFooter() {
    var f = document.querySelector('footer');
    if (f) {
      /* (Phase 3 — …) 처럼 이전 단계 문구가 남아 있으면 현재 단계로 맞춘다 */
      f.innerHTML = f.innerHTML.replace(/\(Phase\s*\d[^)]*\)/, '(Phase 5 — AI 영상 분석 · 승인 워크플로 · 이력 대시보드)');
    }
    syncHeaderPhase();
  }

  /* 헤더 부제의 단계 표기만 현재 단계로 맞춘다(다른 단계 작업과 부딪히지 않게 문자열 치환만) */
  function syncHeaderPhase() {
    var subs = document.querySelectorAll('header p');
    Array.prototype.forEach.call(subs, function (p) {
      if (/Phase\s*[1-4]\b/.test(p.textContent || '')) {
        p.textContent = String(p.textContent).replace(/Phase\s*[1-4]\b/, 'Phase 5');
      }
    });
  }

  function init() {
    if (!$('tabBar') || !window.JSA) return;
    injectStyle();
    buildTabs();
    buildViews();
    bindTabs();
    bindVideo();
    bindDash();
    mountApprovalBar();
    bindStamp();
    fixFooter();
    syncApprovalBar(true);
    setInterval(function () { syncApprovalBar(false); }, 1000);
    var sec = $('secResult');
    if (sec) {
      new MutationObserver(function () { syncApprovalBar(false); })
        .observe(sec, { attributes: true, attributeFilter: ['class'] });
    }
    var admin = $('viewAdmin');
    if (admin) {
      new MutationObserver(function () { syncApprovalBar(false); })
        .observe(admin, { attributes: true, attributeFilter: ['class'] });
    }
    /* 권한(정회원·관리자)이 확인되면 승인 도구를 그때 갱신한다.
       권한이 상실·미확인으로 바뀌면(같은 UID 라도 등급 강등) 관리자 뷰만 숨기지 않고
       열린 권한 민감 모달(p45Modal)·대시보드 데이터·진행 중 작업을 즉시 닫고 무효화한다
       (모달 닫기 · 진행 중 조회/변경 abort · roleEpoch/dashSeq 증가 · sessCache 초기화). */
    document.addEventListener('hse:role', function () {
      syncApprovalBar(true);
      if (!canAdmin()) {
        if (accountSnapshot().kind === 'member') resetP45AccountState();
        if (window.JSA && JSA.state && JSA.state.view === 'admin') JSA.setView('new');
        return;
      }
      var h = (location.hash || '').replace('#', '');
      if (h === 'dashboard' && window.JSA && JSA.state && JSA.state.view !== 'admin') openAdmin('dashboard');
    });
    if (!$('viewDash').classList.contains('hidden')) loadDash(false);
    /* 해시로 바로 열기(#video / #dashboard) */
    var h = (location.hash || '').replace('#', '');
    if (h === 'video') showVideoPanel();
    if (h === 'dashboard') openAdmin('dashboard');
  }

  P45.init = init;
  P45.refreshDashboard = function () { return loadDash(true); };
  P45.hazardTop = hazardTop;
  P45.__state = V;
  P45.renderFrames = renderFrames;   /* 테스트·진단에서 프레임 배열을 다시 그릴 때 */
  P45.showVideoPanel = showVideoPanel;
  P45.collapseVideoPanel = collapseVideoPanel;
  P45.resetVideoPanel = resetVideoPanel;
  P45.isVideoBusy = function () { return !!V.analyzing; };
  P45.openAdmin = openAdmin;
  P45.canAdmin = canAdmin;
  P45.showP45 = showP45;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
