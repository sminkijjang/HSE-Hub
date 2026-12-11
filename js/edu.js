/* ============================================================
   HSE Insight Hub — 안전보건교육 LMS (js/edu.js)
   · 콘텐츠: js/edu-data.js (window.EDU_DATA)
   · 진도: 로그인 세션이 있으면 Supabase(hse_edu_*), 없으면 localStorage
   · 비로그인 사용자도 학습·수료증 발급까지 가능
   ============================================================ */
(function () {
  'use strict';

  var SUPABASE_URL = 'https://brvimcswnwizbmipukpe.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe';
  var LS_KEY = 'hsehub.edu.v1';
  var DATA = window.EDU_DATA || { courses: [] };

  var state = {
    store: null,
    courseId: null,
    moduleNo: null,
    answers: {},        // { "course:module:qIndex": selectedIndex }
    results: {},        // { "course:module:qIndex": true/false }
    sb: null,
    session: null,
    serverReady: null,  // null 미확인 / true / false
    certDraft: null,
    from: 'catalog',
    warned: false
  };

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate());
  }
  function ymd() {
    var d = new Date();
    return '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
  }

  /* ---------------- 저장소 ---------------- */
  function blankStore() { return { v: 1, courses: {}, certs: [] }; }
  function loadStore() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return blankStore();
      var s = JSON.parse(raw);
      if (!s || typeof s !== 'object') return blankStore();
      if (!s.courses) s.courses = {};
      if (!Array.isArray(s.certs)) s.certs = [];
      return s;
    } catch (e) { return blankStore(); }
  }
  function saveStore() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state.store)); } catch (e) { /* 저장 불가(사생활 모드 등) */ }
  }
  function courseStore(cid) {
    if (!state.store.courses[cid]) state.store.courses[cid] = { started: new Date().toISOString(), modules: {} };
    return state.store.courses[cid];
  }
  function moduleKey(cid, no) { return cid + ':' + no; }
  function isModuleDone(cid, no) {
    var c = state.store.courses[cid];
    return !!(c && c.modules && c.modules[no] && c.modules[no].done);
  }

  /* ---------------- 과정·진도 계산 ---------------- */
  function course(id) {
    for (var i = 0; i < DATA.courses.length; i++) if (DATA.courses[i].id === id) return DATA.courses[i];
    return null;
  }
  function doneCount(c) {
    var n = 0;
    c.modules.forEach(function (m) { if (isModuleDone(c.id, m.no)) n++; });
    return n;
  }
  function ownComplete(c) { return doneCount(c) === c.modules.length; }
  /* 특별교육 16시간을 이수하면 채용 시 교육을 실시한 것으로 본다(산안법 제29조③) */
  function autoHireCredit() {
    var s = course('special16');
    return !!(s && ownComplete(s));
  }
  function isComplete(c) {
    if (ownComplete(c)) return true;
    if (c.id === 'hire8' && autoHireCredit()) return true;
    return false;
  }
  function percent(c) {
    if (isComplete(c) && !ownComplete(c)) return 100;
    return Math.round((doneCount(c) / c.modules.length) * 100);
  }

  /* ---------------- Supabase (있으면 서버 저장, 없으면 로컬) ---------------- */
  function initSupabase() {
    if (!window.supabase || !window.supabase.createClient) { setStorageBadge('local'); return; }
    try {
      state.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
      });
      state.sb.auth.getSession().then(function (r) {
        state.session = (r && r.data && r.data.session) || null;
        if (state.session) {
          setStorageBadge('checking');
          pullServer();
        } else {
          setStorageBadge('local');
        }
      }).catch(function () { setStorageBadge('local'); });
    } catch (e) { state.sb = null; setStorageBadge('local'); }
  }
  function setStorageBadge(mode) {
    var dot = $('storageDot'), txt = $('storageText');
    if (!txt) return;
    if (mode === 'local') {
      txt.textContent = '진도는 이 브라우저에 저장됩니다 (로그인 없이 이용 가능)';
      if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-emerald-400';
    } else if (mode === 'checking') {
      txt.textContent = '로그인 확인 중…';
      if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-amber-400';
    } else if (mode === 'server') {
      txt.textContent = '로그인됨 · 진도를 서버에 저장합니다';
      if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-sky-400';
    } else if (mode === 'noserver') {
      txt.textContent = '로그인됨 · 서버 테이블 준비 전이라 브라우저에 저장합니다';
      if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-amber-400';
    }
  }
  function pullServer() {
    if (!state.sb || !state.session) return;
    state.sb.from('hse_edu_progress').select('course_id,module_id,quiz_score,completed_at')
      .then(function (r) {
        if (r.error) { state.serverReady = false; setStorageBadge('noserver'); return; }
        state.serverReady = true;
        setStorageBadge('server');
        (r.data || []).forEach(function (row) {
          var m = /-m(\d+)$/.exec(row.module_id || '');
          var no = m ? parseInt(m[1], 10) : null;
          if (!no) return;
          var cs = courseStore(row.course_id);
          cs.modules[no] = { done: true, score: row.quiz_score, at: row.completed_at };
        });
        saveStore();
        render();
      }).catch(function () { state.serverReady = false; setStorageBadge('noserver'); });

    state.sb.from('hse_edu_certificates').select('id,course_id,holder_name,cert_no,hours,issued_at,note')
      .then(function (r) {
        if (r.error || !r.data) return;
        r.data.forEach(function (row) {
          var exists = state.store.certs.some(function (c) { return c.no === row.cert_no; });
          if (!exists) {
            state.store.certs.push({
              no: row.cert_no, courseId: row.course_id, name: row.holder_name,
              hours: Number(row.hours), issued: (row.issued_at || '').slice(0, 10).replace(/-/g, '.'),
              note: row.note || '', at: row.issued_at
            });
          }
        });
        saveStore();
      }).catch(function () {});
  }
  function pushModule(cid, no, score) {
    if (!state.sb || !state.session || state.serverReady === false) return;
    var sb = state.sb;
    sb.from('hse_edu_enrollments').upsert({ user_id: state.session.user.id, course_id: cid }, { onConflict: 'user_id,course_id' })
      .then(function () { }).catch(function () { });
    sb.from('hse_edu_progress').upsert({
      user_id: state.session.user.id, course_id: cid, module_id: cid + '-m' + pad(no), quiz_score: score
    }, { onConflict: 'user_id,module_id' }).then(function (r) {
      if (r && r.error) { state.serverReady = false; setStorageBadge('noserver'); }
    }).catch(function () { state.serverReady = false; setStorageBadge('noserver'); });
  }
  function pushCertificate(rec) {
    if (!state.sb || !state.session || state.serverReady === false) return;
    state.sb.from('hse_edu_certificates').insert({
      user_id: state.session.user.id, course_id: rec.courseId, holder_name: rec.name,
      cert_no: rec.no, hours: rec.hours, note: rec.note || ''
    }).then(function (r) {
      if (r && r.error) { console.warn('[edu] 수료증 서버 저장 실패', r.error.message); }
    }).catch(function () { });
  }

  /* ---------------- 화면 전환 ---------------- */
  function show(id) {
    ['viewCatalog', 'viewCourse', 'viewModule', 'viewCert'].forEach(function (v) {
      var el = $(v); if (el) el.classList.toggle('hidden', v !== id);
    });
    window.scrollTo(0, 0);
  }
  function setHash(h) {
    if (location.hash !== h) { try { history.replaceState(null, '', h); } catch (e) { location.hash = h; } }
  }
  function render() {
    if (state.courseId) renderCourse(state.courseId);
    else renderCatalog();
  }

  /* ---------------- 카탈로그 ---------------- */
  function courseTone(t) {
    if (t === 'rose') return { bar: 'rose', chip: 'bg-rose-100 text-rose-700 border border-rose-200' };
    if (t === 'sky') return { bar: 'sky', chip: 'bg-sky-100 text-sky-700 border border-sky-200' };
    return { bar: '', chip: 'bg-amber-100 text-amber-800 border border-amber-200' };
  }
  function renderCatalog() {
    var grid = $('courseGrid');
    if (!grid) return;
    var html = '';
    DATA.courses.forEach(function (c) {
      var p = percent(c), done = doneCount(c), tone = courseTone(c.tone);
      var complete = isComplete(c);
      var auto = (c.id === 'hire8' && autoHireCredit() && !ownComplete(c));
      var btnLabel = complete ? '복습하기' : (done > 0 ? '이어서 학습' : '시작하기');
      html += '<div class="card p-4 sm:p-5 flex flex-col">' +
        '<div class="flex items-start justify-between gap-2">' +
          '<div class="min-w-0">' +
            '<div class="flex flex-wrap items-center gap-1.5 mb-1.5">' +
              '<span class="chip ' + tone.chip + '">' + esc(c.subtitle) + '</span>' +
              '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">' + c.hours + '시간</span>' +
            '</div>' +
            '<h2 class="text-[17px] font-extrabold text-navy-900 leading-tight">' + esc(c.title) + '</h2>' +
            '<p class="text-[11.5px] text-slate-500 mt-1 leading-snug">' + esc(c.audience) + '</p>' +
          '</div>' +
          (complete ? '<span class="chip bg-emerald-100 text-emerald-700 border border-emerald-200 shrink-0">이수 완료</span>' : '') +
        '</div>' +
        '<p class="text-[12.5px] text-slate-600 leading-relaxed mt-2.5 flex-1">' + esc(c.summary) + '</p>' +
        (auto ? '<p class="mt-2 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">특별교육 16시간 이수로 자동 인정 (산안법 제29조③)</p>' : '') +
        '<div class="mt-3">' +
          '<div class="flex items-center justify-between text-[11px] font-bold text-slate-500 mb-1.5">' +
            '<span>' + c.modules.length + '개 모듈</span><span class="mono">' + p + '%</span>' +
          '</div>' +
          '<div class="prog ' + tone.bar + '"><span style="width:' + p + '%"></span></div>' +
        '</div>' +
        '<button onclick="EDU.openCourse(\'' + c.id + '\')" class="mt-3.5 w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl ' +
          (complete ? 'bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700' : 'bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white shadow-lg shadow-orange-600/20') +
          ' font-bold text-xs transition">' + btnLabel +
          '<svg viewBox="0 0 24 24" fill="none" class="w-4 h-4" aria-hidden="true"><path d="M10 6l6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        '</button>' +
        '<p class="mt-2 text-[10.5px] text-slate-400 leading-snug">근거: ' + esc(c.legal_short) + '</p>' +
      '</div>';
    });

    /* 정기교육 — 1차 범위 아님(준비 중) */
    html += '<div class="card p-4 sm:p-5 flex flex-col border-dashed bg-slate-50/70">' +
      '<div class="flex flex-wrap items-center gap-1.5 mb-1.5">' +
        '<span class="chip bg-slate-200 text-slate-600 border border-slate-300">정기교육</span>' +
        '<span class="chip bg-white text-slate-500 border border-slate-300">준비 중</span>' +
      '</div>' +
      '<h2 class="text-[17px] font-extrabold text-slate-500 leading-tight">정기 안전보건교육</h2>' +
      '<p class="text-[11.5px] text-slate-400 mt-1">사무직·판매직 반기 6시간, 그 밖의 근로자 반기 12시간, 관리감독자 연간 16시간</p>' +
      '<p class="text-[12.5px] text-slate-500 leading-relaxed mt-2.5 flex-1">정기교육 과정은 2차 구축에서 추가됩니다. 이번 1차에는 채용 시·특별교육 과정만 제공합니다.</p>' +
      '<button disabled class="mt-3.5 w-full px-3.5 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-400 font-bold text-xs">준비 중</button>' +
      '<p class="mt-2 text-[10.5px] text-slate-400">근거: 시행규칙 별표 4 제1호가목·제1호의2가목</p>' +
    '</div>';

    grid.innerHTML = html;
    show('viewCatalog');
  }

  /* ---------------- 과정 상세 ---------------- */
  function renderCourse(cid) {
    var c = course(cid);
    if (!c) { state.courseId = null; renderCatalog(); return; }
    var tone = courseTone(c.tone);
    var done = doneCount(c), p = percent(c), complete = isComplete(c), auto = (c.id === 'hire8' && autoHireCredit() && !ownComplete(c));

    $('courseHead').innerHTML =
      '<div class="rounded-2xl bg-navy-900 text-white border border-slate-800 shadow-sm overflow-hidden">' +
        '<div class="p-5 sm:p-6">' +
          '<div class="flex flex-wrap items-center gap-2 mb-2">' +
            '<span class="chip ' + tone.chip + '">' + esc(c.subtitle) + '</span>' +
            '<span class="chip bg-slate-700/50 text-slate-200 border border-slate-600">법정 ' + c.hours + '시간</span>' +
            '<span class="chip bg-slate-700/50 text-slate-200 border border-slate-600">' + c.modules.length + '개 모듈</span>' +
          '</div>' +
          '<h1 class="text-xl sm:text-2xl font-bold tracking-tight">' + esc(c.title) + '</h1>' +
          '<p class="mt-1.5 text-[12.5px] text-slate-300">' + esc(c.audience) + '</p>' +
          '<p class="mt-3 text-[12.5px] sm:text-[13px] text-slate-200 leading-relaxed">' + esc(c.summary) + '</p>' +
          '<div class="mt-4 rounded-xl bg-navy-950 border border-slate-800 p-3">' +
            '<p class="text-[11px] font-bold text-amber-300 mb-1">법적 근거</p>' +
            '<p class="text-[11.5px] text-slate-300 leading-relaxed">' + esc(c.legal) + '</p>' +
          '</div>' +
          (c.notice ? '<div class="mt-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3"><p class="text-[11.5px] text-emerald-200 leading-relaxed">' + esc(c.notice) + '</p></div>' : '') +
        '</div>' +
      '</div>';

    var autoBox = $('autoCertBox');
    if (auto) {
      autoBox.className = 'mt-4 rounded-xl bg-emerald-50 border border-emerald-200 p-3.5';
      autoBox.innerHTML = '<p class="text-[12.5px] font-bold text-emerald-800">채용 시 안전보건교육 이수 인정</p>' +
        '<p class="text-[11.5px] text-emerald-700 leading-relaxed mt-1">특별교육 16시간 과정을 이수해 산업안전보건법 제29조③에 따라 채용 시 교육을 실시한 것으로 인정됩니다. 별도로 이 과정을 다시 듣지 않아도 되며, 수료증은 이수 인정으로 발급할 수 있습니다.</p>';
      autoBox.classList.remove('hidden');
    } else { autoBox.classList.add('hidden'); autoBox.innerHTML = ''; }

    $('courseProgressText').textContent = done + ' / ' + c.modules.length + (auto ? ' (자동 인정)' : '');
    var bar = $('courseProgressBar');
    bar.style.width = p + '%';
    var wrap = $('courseProgressBarWrap');
    wrap.className = 'prog mt-3 ' + tone.bar;

    var btnCert = $('btnCert');
    btnCert.disabled = !complete;
    btnCert.className = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl font-bold text-xs transition ' +
      (complete ? 'bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white shadow-lg shadow-orange-600/20'
                : 'bg-slate-100 border border-slate-300 text-slate-400 cursor-not-allowed');

    var list = '';
    c.modules.forEach(function (m) {
      var mk = moduleKey(c.id, m.no);
      var isDone = isModuleDone(c.id, m.no);
      var rec = (state.store.courses[c.id] && state.store.courses[c.id].modules[m.no]) || {};
      var autoRow = auto && !isDone;
      list += '<div class="module-row card p-3 flex items-center gap-3 ' + (isDone ? 'bg-emerald-50/40 border-emerald-200' : '') + '">' +
        '<div class="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 font-extrabold text-[12px] ' +
          (isDone ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500 border border-slate-200') + '">' +
          (isDone ? '✓' : m.no) + '</div>' +
        '<div class="min-w-0 flex-1">' +
          '<div class="flex flex-wrap items-center gap-1.5">' +
            '<p class="text-[13px] font-bold text-navy-900 truncate">' + esc(m.title) + '</p>' +
            '<span class="chip bg-slate-100 text-slate-500 border border-slate-200">' + m.minutes + '분</span>' +
            (isDone ? '<span class="chip bg-emerald-100 text-emerald-700 border border-emerald-200">완료</span>' : '') +
            (rec.score != null && isDone ? '<span class="text-[10.5px] font-bold text-emerald-700">확인문제 ' + rec.score + '/' + m.quiz.length + '</span>' : '') +
          '</div>' +
          '<p class="text-[11.5px] text-slate-500 leading-snug mt-0.5 line-clamp-2">' + esc(m.goal) + '</p>' +
        '</div>' +
        '<button onclick="EDU.openModule(\'' + c.id + '\',' + m.no + ')" class="shrink-0 px-3 py-2 rounded-lg ' +
          (isDone ? 'bg-white hover:bg-slate-50 border border-slate-300 text-slate-600' : 'bg-navy-900 hover:bg-navy-800 text-white') +
          ' font-bold text-[11.5px] transition">' + (isDone ? '복습' : '학습') + '</button>' +
      '</div>';
    });
    $('moduleList').innerHTML = list;
    show('viewCourse');
  }

  /* ---------------- 모듈 학습 ---------------- */
  function openModule(cid, no) {
    var c = course(cid);
    if (!c) return;
    state.courseId = cid; state.moduleNo = no;
    state.answers = {}; state.results = {}; state.warned = false;
    state.from = 'course';
    setHash('#/module/' + cid + '/' + no);
    renderModule();
  }
  function renderModule() {
    var c = course(state.courseId), no = state.moduleNo;
    if (!c) return;
    var m = null;
    c.modules.forEach(function (x) { if (x.no === no) m = x; });
    if (!m) { state.courseId = null; renderCatalog(); return; }

    $('backCourseLabel').textContent = c.title + ' 모듈 목록';
    $('modProgressLabel').textContent = no + ' / ' + c.modules.length + ' 모듈 · ' + m.minutes + '분';

    $('modHead').innerHTML =
      '<div class="rounded-2xl bg-navy-900 text-white border border-slate-800 p-5">' +
        '<div class="flex flex-wrap items-center gap-2 mb-2">' +
          '<span class="chip bg-amber-500/20 text-amber-300 border border-amber-500/30">' + esc(c.title) + '</span>' +
          '<span class="chip bg-slate-700/50 text-slate-200 border border-slate-600">모듈 ' + m.no + '</span>' +
          '<span class="chip bg-slate-700/50 text-slate-200 border border-slate-600">' + m.minutes + '분</span>' +
        '</div>' +
        '<h1 class="text-lg sm:text-xl font-bold leading-snug">' + esc(m.title) + '</h1>' +
        '<p class="mt-2 text-[12.5px] text-slate-300 leading-relaxed"><span class="font-bold text-amber-300">학습 목표</span> ' + esc(m.goal) + '</p>' +
      '</div>';

    var body = '';
    m.sections.forEach(function (s) {
      body += '<div class="card p-4 sm:p-5 sec">' +
        '<h3>' + esc(s.h) + '</h3>' +
        (s.p || []).map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') +
        (s.list && s.list.length ? '<ul class="mt-2 space-y-1.5">' + s.list.map(function (li) {
          return '<li class="flex gap-2"><span class="text-amber-500 font-bold shrink-0">·</span><span>' + esc(li) + '</span></li>';
        }).join('') + '</ul>' : '') +
      '</div>';
    });
    body += '<div class="tip bg-amber-50 border border-amber-200 text-amber-900"><p class="font-bold mb-1">핵심 요약</p><ul class="space-y-1">' +
      m.summary.map(function (s) { return '<li class="flex gap-2"><span class="shrink-0">·</span><span>' + esc(s) + '</span></li>'; }).join('') +
      '</ul></div>';
    if (m.cautions && m.cautions.length) {
      body += '<div class="tip bg-rose-50 border border-rose-200 text-rose-900"><p class="font-bold mb-1">주의사항</p><ul class="space-y-1">' +
        m.cautions.map(function (s) { return '<li class="flex gap-2"><span class="shrink-0">!</span><span>' + esc(s) + '</span></li>'; }).join('') +
        '</ul></div>';
    }
    if (m.field && m.field.length) {
      body += '<div class="tip bg-sky-50 border border-sky-200 text-sky-900"><p class="font-bold mb-1">현장 적용 포인트</p><ul class="space-y-1">' +
        m.field.map(function (s) { return '<li class="flex gap-2"><span class="shrink-0">→</span><span>' + esc(s) + '</span></li>'; }).join('') +
        '</ul></div>';
    }
    $('modBody').innerHTML = body;

    renderQuiz();
    var isDone = isModuleDone(c.id, m.no);
    var btn = $('btnComplete');
    btn.innerHTML = isDone
      ? '<svg viewBox="0 0 24 24" fill="none" class="w-4 h-4" aria-hidden="true"><path d="M6 12.5l4 4 8-8.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg> 학습 완료됨'
      : '<svg viewBox="0 0 24 24" fill="none" class="w-4 h-4" aria-hidden="true"><path d="M6 12.5l4 4 8-8.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg> 학습 완료';
    btn.className = 'inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl font-bold text-xs transition ' +
      (isDone ? 'bg-emerald-500 text-white' : 'bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white shadow-lg shadow-orange-600/20');
    $('btnPrevModule').style.visibility = (m.no === 1) ? 'hidden' : 'visible';
    $('btnNextModule').style.visibility = (m.no === c.modules.length) ? 'hidden' : 'visible';
    show('viewModule');
  }

  function renderQuiz() {
    var c = course(state.courseId), m = null;
    c.modules.forEach(function (x) { if (x.no === state.moduleNo) m = x; });
    var wrap = $('quizWrap');
    var html = '<div class="card p-4 sm:p-5"><div class="flex items-center justify-between gap-2 flex-wrap">' +
      '<h2 class="text-base font-bold text-navy-900">확인 문제</h2>' +
      '<span class="text-[11.5px] text-slate-500">문항을 누르면 정답과 해설이 표시됩니다</span></div>' +
      '<div class="mt-3 space-y-4">';
    m.quiz.forEach(function (q, qi) {
      var key = moduleKey(c.id, m.no) + ':' + qi;
      var sel = state.answers[key];
      var answered = sel != null;
      html += '<div class="rounded-xl border border-slate-200 p-3.5">' +
        '<p class="text-[13px] font-bold text-navy-900 mb-2.5">Q' + (qi + 1) + '. ' + esc(q.q) + '</p>' +
        '<div class="space-y-1.5">';
      q.o.forEach(function (opt, oi) {
        var cls = 'opt';
        if (answered) {
          if (oi === q.a) cls += ' ok';
          else if (oi === sel) cls += ' ng';
        }
        html += '<button type="button" class="' + cls + '" data-q="' + qi + '" data-o="' + oi + '"' +
          (answered ? ' disabled' : '') + ' onclick="EDU.answer(' + qi + ',' + oi + ')">' +
          '<span class="font-bold shrink-0">' + '①②③④'.charAt(oi) + '</span><span>' + esc(opt) + '</span></button>';
      });
      html += '</div>';
      if (answered) {
        var ok = sel === q.a;
        html += '<div class="quiz-explain mt-2.5 pl-2.5 py-1">' +
          '<p class="text-[11.5px] font-bold ' + (ok ? 'text-emerald-700' : 'text-rose-700') + '">' + (ok ? '정답입니다.' : '오답입니다. 정답은 ' + '①②③④'.charAt(q.a) + '입니다.') + '</p>' +
          '<p class="text-[11.5px] text-slate-600 leading-relaxed mt-0.5">' + esc(q.x) + '</p>' +
          '</div>';
      }
      html += '</div>';
    });
    html += '</div></div>';
    wrap.innerHTML = html;
  }

  function answer(qi, oi) {
    var c = course(state.courseId);
    var key = moduleKey(c.id, state.moduleNo) + ':' + qi;
    if (state.answers[key] != null) return;
    state.answers[key] = oi;
    var m = null;
    c.modules.forEach(function (x) { if (x.no === state.moduleNo) m = x; });
    state.results[key] = (oi === m.quiz[qi].a);
    renderQuiz();
  }

  function completeModule() {
    var c = course(state.courseId), no = state.moduleNo;
    var m = null;
    c.modules.forEach(function (x) { if (x.no === no) m = x; });
    if (isModuleDone(c.id, no)) { EDU.nextModule(); return; }
    var answered = 0, correct = 0;
    m.quiz.forEach(function (q, qi) {
      var k = moduleKey(c.id, no) + ':' + qi;
      if (state.answers[k] != null) { answered++; if (state.results[k]) correct++; }
    });
    if (answered < m.quiz.length && !state.warned) {
      state.warned = true;
      toast('확인 문제 ' + m.quiz.length + '문항 중 ' + answered + '문항을 풀었습니다. 남은 문항을 풀고, 그래도 완료하려면 한 번 더 눌러 주세요.', 'warn');
      return;
    }
    if (answered === m.quiz.length && correct < m.quiz.length && !state.warned) {
      state.warned = true;
      toast('확인 문제 ' + m.quiz.length + '문항 중 ' + correct + '문항 정답입니다. 해설을 확인하고 다시 풀 수 있습니다. 그래도 학습 완료로 표시하려면 한 번 더 눌러 주세요.', 'warn');
      return;
    }
    var cs = courseStore(c.id);
    cs.modules[no] = { done: true, score: correct, of: m.quiz.length, at: new Date().toISOString() };
    saveStore();
    pushModule(c.id, no, correct);
    toast('모듈 ' + no + ' 학습을 완료했습니다.', 'ok');
    state.warned = false;
    if (no < c.modules.length) { EDU.nextModule(); }
    else { renderCourse(c.id); }
  }

  function nextModule() {
    var c = course(state.courseId);
    if (state.moduleNo < c.modules.length) openModule(c.id, state.moduleNo + 1);
  }
  function prevModule() {
    var c = course(state.courseId);
    if (state.moduleNo > 1) openModule(c.id, state.moduleNo - 1);
  }
  function backToCourse() {
    state.moduleNo = null;
    setHash('#/course/' + state.courseId);
    renderCourse(state.courseId);
  }

  /* ---------------- 수료증 ---------------- */
  function openCert() {
    var c = course(state.courseId);
    if (!c || !isComplete(c)) { toast('모든 모듈을 이수해야 수료증을 발급할 수 있습니다.', 'warn'); return; }
    setHash('#/cert/' + c.id);
    renderCertIssue(c);
  }
  function renderCertIssue(c) {
    $('certPicker').classList.add('hidden');
    $('certIssue').classList.remove('hidden');
    $('certPreviewBox').classList.add('hidden');
    $('certPreview').innerHTML = '';
    $('certCourseBadge').textContent = c.title + ' · ' + c.subtitle;
    var keeps = state.store.certs.filter(function (x) { return x.courseId === c.id; });
    $('certIssueNote').innerHTML = keeps.length
      ? '이미 발급한 수료증이 ' + keeps.length + '건 있습니다. 이름을 바꿔 새로 발급할 수 있습니다. (최근 발급 ' + esc(keeps[keeps.length - 1].no) + ')'
      : '모든 모듈을 이수했습니다. 이름을 입력하면 수료증이 만들어집니다.';
    var saved = '';
    try { saved = localStorage.getItem('hsehub.edu.name') || ''; } catch (e) { }
    $('certName').value = saved;
    show('viewCert');
  }
  function issueCert() {
    var c = course(state.courseId);
    var nameEl = $('certName');
    var name = (nameEl.value || '').trim();
    if (!name) { toast('수료자 이름을 입력해 주세요.', 'warn'); nameEl.focus(); return; }
    if (name.length > 30) { toast('이름은 30자 이내로 입력해 주세요.', 'warn'); return; }
    try { localStorage.setItem('hsehub.edu.name', name); } catch (e) { }

    var code = { hire8: 'HR8', special16: 'SP16', special2: 'SP2' }[c.id] || 'EDU';
    var rnd = Math.random().toString(36).slice(2, 8).toUpperCase();
    var no = 'HSE-EDU-' + ymd() + '-' + code + '-' + rnd;

    var auto = (c.id === 'hire8' && autoHireCredit() && !ownComplete(c));
    var rec = {
      no: no, courseId: c.id, name: name, hours: c.hours,
      legalHours: c.hours,
      doneHours: auto ? '16시간 (특별교육 이수로 갈음)' : (c.hours + '시간'),
      issued: todayStr(),
      includesHire: (c.id === 'special16'),
      note: auto ? '특별교육 16시간 이수로 채용 시 안전보건교육을 실시한 것으로 인정 (산업안전보건법 제29조③)'
                 : (c.id === 'special16' ? '이 과정은 채용 시 안전보건교육을 포함합니다 (산업안전보건법 제29조③).' : ''),
      at: new Date().toISOString()
    };
    state.certDraft = rec;
    state.store.certs.push({ no: rec.no, courseId: rec.courseId, name: rec.name, hours: rec.hours, doneHours: rec.doneHours, issued: rec.issued, note: rec.note, includesHire: rec.includesHire, at: rec.at });
    saveStore();
    pushCertificate(rec);

    $('certPreview').innerHTML = certHtml(rec, c);
    $('certPreviewBox').classList.remove('hidden');
    $('certIssueNote').textContent = '수료증이 생성되었습니다. 인쇄 또는 PDF 저장으로 보관하세요. 발급번호 ' + rec.no;
    $('certPreviewBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function certHtml(rec, c) {
    var includeLine = rec.includesHire ? '<p class="cert-no" style="margin-top:6px;color:#065F46;font-weight:700">※ 본 과정은 채용 시 안전보건교육을 포함합니다.</p>' : '';
    var noteRow = (!rec.includesHire && rec.note) ? '<tr><td class="k">비고</td><td colspan="3" style="font-size:11px;color:#475569;line-height:1.45">' + esc(rec.note) + '</td></tr>' : '';
    return '<div class="cert-sheet">' +
      '<div class="cert-inner"><div class="cert-inner2">' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-start">' +
          '<div>' +
            '<p class="cert-kicker">HSE INSIGHT HUB · SAFETY EDUCATION</p>' +
            '<p class="cert-sub">산업안전보건법 제29조 · 시행규칙 제26조 및 별표 4·5</p>' +
          '</div>' +
          '<div class="cert-seal">HSE<br>EDU<br>CERT</div>' +
        '</div>' +
        '<div style="text-align:center;margin-top:26px">' +
          '<p class="cert-title">수 료 증</p>' +
          '<p class="cert-sub">CERTIFICATE OF COMPLETION</p>' +
        '</div>' +
        '<div style="text-align:center;margin-top:30px">' +
          '<p class="cert-name">' + esc(rec.name) + '</p>' +
        '</div>' +
        '<p style="text-align:center;font-size:13.5px;color:#334155;margin-top:20px">위 사람은 아래 안전보건교육 과정을 이수하였음을 증명합니다.</p>' +
        '<div style="margin-top:22px;border-top:1px solid #E2E8F0;border-bottom:1px solid #E2E8F0;padding:16px 4px">' +
          '<p style="text-align:center;font-size:12px;color:#B45309;font-weight:700;letter-spacing:.16em;margin-bottom:8px">교육 과정</p>' +
          '<p class="cert-course" style="text-align:center">' + esc(c.title) + ' (' + esc(c.subtitle) + ')</p>' +
          '<table class="cert-meta" style="margin:16px auto 0;border-collapse:collapse">' +
            '<tr><td class="k">법정 교육시간</td><td>' + esc(String(rec.legalHours)) + '시간 이상</td>' +
                '<td class="k" style="padding-left:34px">이수 시간</td><td>' + esc(String(rec.doneHours)) + '</td></tr>' +
            '<tr><td class="k">교육 근거</td><td colspan="3">' + esc(c.legal) + '</td></tr>' +
            (rec.includesHire ? '<tr><td class="k">포함 사항</td><td colspan="3" style="color:#065F46;font-weight:700">채용 시 안전보건교육 포함 (산안법 제29조③)</td></tr>' : '') +
            noteRow +
          '</table>' +
        '</div>' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-end;gap:28px;margin-top:auto;padding-top:16px">' +
          '<div>' +
            '<p class="cert-no">발급일 ' + esc(rec.issued) + '</p>' +
            '<p class="cert-no" style="margin-top:3px">발급번호 ' + esc(rec.no) + '</p>' +
            includeLine +
          '</div>' +
          '<div style="text-align:center">' +
            '<p style="font-size:12.5px;color:#334155;margin-bottom:6px">HSE Insight Hub 안전보건교육 LMS</p>' +
            '<p style="font-size:11px;color:#94A3B8">개인 학습 이수 확인용 · 회사 공식 증빙은 사내 절차로 발급</p>' +
          '</div>' +
        '</div>' +
      '</div></div>' +
    '</div>';
  }
  function printCert() {
    var rec = state.certDraft;
    var c = course(rec && rec.courseId);
    var root = $('printRoot');
    if (!rec || !c || !root) { toast('먼저 수료증을 만들어 주세요.', 'warn'); return; }
    /* iOS Safari: 클릭 제스처 안에서 렌더 → 동기 리플로우 → window.print() */
    root.innerHTML = certHtml(rec, c);
    document.body.classList.add('print-cert');
    void root.offsetHeight;
    var ended = false, timer = null, mq = window.matchMedia ? window.matchMedia('print') : null, mqH = null, focusH = null;
    function finish() {
      if (ended) return;
      ended = true;
      if (timer) { clearTimeout(timer); timer = null; }
      document.body.classList.remove('print-cert');
      window.removeEventListener('afterprint', finish);
      if (mq && mqH) { if (mq.removeEventListener) mq.removeEventListener('change', mqH); else if (mq.removeListener) mq.removeListener(mqH); }
      if (focusH) { window.removeEventListener('focus', focusH); focusH = null; }
    }
    window.addEventListener('afterprint', finish);
    if (mq) { mqH = function (e) { if (!e.matches) finish(); }; if (mq.addEventListener) mq.addEventListener('change', mqH); else if (mq.addListener) mq.addListener(mqH); }
    focusH = function () { setTimeout(function () { if (!mq || !mq.matches) finish(); }, 300); };
    window.addEventListener('focus', focusH);
    timer = setTimeout(finish, 20000);
    try { window.print(); } catch (e) { finish(); toast('인쇄 창을 열지 못했습니다. 브라우저 메뉴의 「인쇄」를 이용해 주세요.', 'err'); }
  }
  function closeCertPreview() {
    $('certPreviewBox').classList.add('hidden');
    $('certPreview').innerHTML = '';
  }
  function showCerts() {
    state.courseId = null; state.moduleNo = null;
    setHash('#/certs');
    var list = state.store.certs.slice().reverse();
    var box = $('certHistory');
    if (!list.length) {
      box.innerHTML = '<div class="card p-5 text-center"><p class="text-[13px] text-slate-500">아직 발급한 수료증이 없습니다.</p>' +
        '<button onclick="EDU.goCatalog()" class="mt-3 px-3.5 py-2 rounded-xl bg-navy-900 text-white font-bold text-xs">과정 둘러보기</button></div>';
    } else {
      box.innerHTML = list.map(function (r) {
        var cc = course(r.courseId);
        return '<div class="card p-3.5 flex items-center gap-3">' +
          '<div class="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">' +
            '<svg viewBox="0 0 24 24" fill="none" class="w-4 h-4"><path d="M7 4h10v6a5 5 0 11-10 0V4z" stroke="currentColor" stroke-width="1.7"/><path d="M9 18.5l-1 2.5 4-1.6 4 1.6-1-2.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
          '</div>' +
          '<div class="min-w-0 flex-1">' +
            '<p class="text-[13px] font-bold text-navy-900 truncate">' + esc(cc ? cc.title : r.courseId) + ' · ' + esc(r.name || '') + '</p>' +
            '<p class="text-[11px] text-slate-500">' + esc(r.issued || '') + ' · ' + esc(r.no) + '</p>' +
          '</div>' +
          '<button onclick="EDU.reprint(\'' + esc(r.no) + '\')" class="shrink-0 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 font-bold text-[11.5px]">다시 보기</button>' +
        '</div>';
      }).join('');
    }
    $('certPicker').classList.remove('hidden');
    $('certIssue').classList.add('hidden');
    show('viewCert');
  }
  function reprint(no) {
    var r = null;
    state.store.certs.forEach(function (x) { if (x.no === no) r = x; });
    if (!r) return;
    var c = course(r.courseId);
    if (!c) return;
    state.certDraft = {
      no: r.no, courseId: r.courseId, name: r.name, hours: r.hours, legalHours: c.hours,
      doneHours: r.doneHours || (c.hours + '시간'), issued: r.issued, includesHire: !!r.includesHire, note: r.note || ''
    };
    state.courseId = r.courseId;
    renderCertIssue(c);
    $('certName').value = r.name;
    $('certPreview').innerHTML = certHtml(state.certDraft, c);
    $('certPreviewBox').classList.remove('hidden');
    $('certIssueNote').textContent = '발급된 수료증을 다시 표시합니다. 발급번호 ' + r.no;
  }
  function backFromCert() {
    if (state.courseId) { setHash('#/course/' + state.courseId); renderCourse(state.courseId); }
    else { goCatalog(); }
  }
  function goCatalog() {
    state.courseId = null; state.moduleNo = null; state.certDraft = null;
    setHash('#/catalog');
    renderCatalog();
  }

  /* ---------------- 토스트 ---------------- */
  var toastTimer = null;
  function toast(msg, kind) {
    var el = $('eduToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'eduToast';
      el.className = 'fixed left-1/2 -translate-x-1/2 bottom-5 z-50 max-w-[92vw] px-4 py-2.5 rounded-xl shadow-xl text-[12.5px] font-semibold text-white transition-opacity duration-200';
      document.body.appendChild(el);
    }
    el.style.background = kind === 'ok' ? '#059669' : (kind === 'warn' ? '#D97706' : '#DC2626');
    el.textContent = msg;
    el.style.opacity = '1';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.style.opacity = '0'; }, 4200);
  }

  /* ---------------- 라우팅 ---------------- */
  function route() {
    var h = (location.hash || '').replace(/^#\/?/, '');
    var parts = h.split('/');
    if (parts[0] === 'course' && course(parts[1])) {
      state.courseId = parts[1]; state.moduleNo = null; renderCourse(parts[1]); return;
    }
    if (parts[0] === 'module' && course(parts[1])) {
      var no = parseInt(parts[2], 10);
      var c = course(parts[1]);
      if (no >= 1 && no <= c.modules.length) { state.courseId = parts[1]; state.moduleNo = no; state.answers = {}; state.results = {}; state.warned = false; renderModule(); return; }
    }
    if (parts[0] === 'cert' && course(parts[1])) {
      state.courseId = parts[1];
      var cc = course(parts[1]);
      if (isComplete(cc)) { renderCertIssue(cc); return; }
    }
    if (parts[0] === 'certs') { showCerts(); return; }
    state.courseId = null; state.moduleNo = null; renderCatalog();
  }

  /* ---------------- 시작 ---------------- */
  function boot() {
    state.store = loadStore();
    initSupabase();
    route();
    window.addEventListener('hashchange', route);
  }

  window.EDU = {
    openCourse: function (id) { state.courseId = id; state.moduleNo = null; setHash('#/course/' + id); renderCourse(id); },
    openModule: openModule,
    backToCourse: backToCourse,
    prevModule: prevModule,
    nextModule: nextModule,
    completeModule: completeModule,
    answer: answer,
    openCert: openCert,
    issueCert: issueCert,
    printCert: printCert,
    closeCertPreview: closeCertPreview,
    showCerts: showCerts,
    reprint: reprint,
    backFromCert: backFromCert,
    goCatalog: goCatalog,
    state: state,
    _debug: function () { return { store: state.store, session: !!state.session, serverReady: state.serverReady }; },
    _reset: function () { state.store = blankStore(); saveStore(); render(); }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
