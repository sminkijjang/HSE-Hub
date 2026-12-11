/* ============================================================
   HSE Insight Hub — 안전보건교육 LMS v2 (js/edu.js)
   · 이러닝 슬라이드 플레이어: 교시당 6슬라이드 + 강사 해설 + TTS
   · 데이터: data/edu/catalog.json → 과정 클릭 시 data/edu/jobs/*.json 지연 로드
   · 수강 통제: 순차 잠금 + 슬라이드 최소 체류 + 스크롤 확인 + 퀴즈 합격
   ============================================================ */
(function () {
  'use strict';

  var SUPABASE_URL = 'https://brvimcswnwizbmipukpe.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe';
  var LS_KEY = 'hsehub.edu.v2';
  var LS_OLD = 'hsehub.edu.v1';
  var BASE = 'data/edu/';

  var state = {
    store: null,
    settings: { mode: 'strict', dwell: 3000 },
    cat: null,
    course: null,        // 카탈로그 항목
    body: null,          // 과정 본문 {modules:[...]}
    common: null,        // 공통 8교시(지연 로드)
    bodyId: null,        // state.body 가 어느 과정인지
    seq: 0,              // 1..total (과정 교시)
    slide: 0,            // 0..5
    gate: null,
    quiz: null,
    tts: { on: false, rate: 1, utter: null, playId: 0, supported: !!(window.speechSynthesis && window.SpeechSynthesisUtterance) },
    sb: null, session: null, serverReady: null,
    certDraft: null,
    loadingCourse: false
  };

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function todayStr() { var d = new Date(); return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate()); }
  function ymd() { var d = new Date(); return '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()); }
  function mmss(sec) { sec = Math.max(0, Math.ceil(sec)); return Math.floor(sec / 60) + ':' + pad(sec % 60); }
  function get(o, path, dv) { var p = path.split('.'); for (var i = 0; i < p.length; i++) { if (o == null) return dv; o = o[p[i]]; } return o == null ? dv : o; }

  /* ---------------- 저장소 ---------------- */
  function blankStore() { return { v: 2, courses: {}, certs: [], migrated: false }; }
  function loadStore() {
    var s = null;
    try { var raw = localStorage.getItem(LS_KEY); if (raw) s = JSON.parse(raw); } catch (e) { }
    if (!s || typeof s !== 'object') s = blankStore();
    if (!s.courses) s.courses = {};
    if (!Array.isArray(s.certs)) s.certs = [];
    if (s.settings) state.settings = Object.assign(state.settings, s.settings);
    // v3: 기본 체류시간 50분(3,000초). v2 기본값(60초)만 남아 있으면 1회 3,000초로 승계
    try {
      var okDwell = [0, 60, 600, 1200, 1800, 3000];
      if (okDwell.indexOf(Number(state.settings.dwell)) < 0) state.settings.dwell = 3000;
      if (!s.settingsV3) {
        if (Number(state.settings.dwell) === 60) state.settings.dwell = 3000;
        s.settingsV3 = true;
      }
    } catch (e) { }
    try {
      var old = localStorage.getItem(LS_OLD);
      if (old && !s.migrated) {
        var o = JSON.parse(old);
        if (o && o.courses) {
          Object.keys(o.courses).forEach(function (cid) {
            var cs = o.courses[cid];
            if (!cs || !cs.modules) return;
            var target = s.courses[cid] || (s.courses[cid] = { modules: {} });
            Object.keys(cs.modules).forEach(function (no) {
              if (cs.modules[no] && cs.modules[no].done && !(target.modules[no] && target.modules[no].done)) target.modules[no] = cs.modules[no];
            });
          });
        }
        if (Array.isArray(o.certs)) s.certs = s.certs.concat(o.certs);
        s.migrated = true;
      }
    } catch (e) { }
    return s;
  }
  function saveStore() {
    state.store.settings = state.settings; state.store.settingsV3 = true;
    try { localStorage.setItem(LS_KEY, JSON.stringify(state.store)); } catch (e) { }
  }
  function courseStore(cid) {
    if (!state.store.courses[cid]) state.store.courses[cid] = { started: new Date().toISOString(), modules: {} };
    return state.store.courses[cid];
  }
  function isDone(cid, no) {
    var c = state.store.courses[cid];
    return !!(c && c.modules && c.modules[no] && c.modules[no].done);
  }
  function markDone(cid, no, score) {
    var cs = courseStore(cid);
    cs.modules[no] = { done: true, score: score, at: new Date().toISOString() };
    saveStore();
  }

  /* ---------------- 과정 모델 ---------------- */
  function allCourses() {
    if (!state.cat) return [];
    return (state.cat.extras || []).concat(state.cat.courses || []);
  }
  function findCourse(id) {
    var list = allCourses(); for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function isCommonCredited() {
    if (isCourseComplete('hire8')) return true;
    // 기존(v1) 특별교육 16시간을 모두 이수한 기록도 공통 8시간 이수로 인정
    var legacy = state.store.courses['special16'];
    if (legacy && legacy.modules) {
      var n = 0; Object.keys(legacy.modules).forEach(function (k) { if (legacy.modules[k] && legacy.modules[k].done) n++; });
      if (n >= 16) return true;
    }
    return false;
  }
  function jobDoneCount(c) {
    var n = 0; (c.modules || []).forEach(function (m) { if (isDone(c.id, m.no)) n++; }); return n;
  }
  function isCourseComplete(id) {
    var c = (id && typeof id === 'object') ? id : findCourse(id); if (!c) return false;
    id = c.id;
    if (id === 'hire8') { return jobDoneCount(c) >= (c.modules || []).length; }
    if (id === 'special2') { return jobDoneCount(c) >= (c.modules || []).length; }
    return isCommonCredited() && jobDoneCount(c) >= 8;
  }
  function coursePercent(c) {
    if (_isSpecial(c)) {
      var total = 16, done = (isCommonCredited() ? 8 : commonDoneCount()) + jobDoneCount(c);
      return Math.round(done / total * 100);
    }
    var len = (c.modules || []).length;
    return len ? Math.round(jobDoneCount(c) / len * 100) : 0;
  }
  function _isSpecial(c) { return c && c.id !== 'hire8' && c.id !== 'special2' && c.cat !== 'common'; }
  function commonDoneCount() {
    var c = findCourse('hire8'); if (!c) return 0;
    return Math.min(8, jobDoneCount(c));
  }
  function courseDoneCount(c) {
    if (_isSpecial(c)) return (isCommonCredited() ? 8 : commonDoneCount()) + jobDoneCount(c);
    return jobDoneCount(c);
  }
  function courseTotal(c) { return _isSpecial(c) ? 16 : (c.modules || []).length; }

  /* ---------------- Supabase ---------------- */
  function initSupabase() {
    if (!window.supabase || !window.supabase.createClient) { setStorageBadge('local'); return; }
    try {
      state.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
      });
      state.sb.auth.getSession().then(function (r) {
        state.session = (r && r.data && r.data.session) || null;
        if (state.session) { setStorageBadge('checking'); pullServer(); } else setStorageBadge('local');
      }).catch(function () { setStorageBadge('local'); });
    } catch (e) { state.sb = null; setStorageBadge('local'); }
  }
  function setStorageBadge(mode) {
    var txt = $('storageText'), dot = $('storageDot'); if (!txt) return;
    if (mode === 'local') { txt.textContent = '진도는 이 브라우저에 저장됩니다 (로그인 없이 이용 가능)'; if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-emerald-400'; }
    else if (mode === 'checking') { txt.textContent = '로그인 확인 중…'; if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-amber-400'; }
    else if (mode === 'server') { txt.textContent = '로그인됨 · 진도를 서버에 저장합니다'; if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-sky-400'; }
    else { txt.textContent = '로그인됨 · 서버 테이블 준비 전이라 브라우저에 저장합니다'; if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-amber-400'; }
  }
  function pullServer() {
    if (!state.sb || !state.session) return;
    state.sb.from('hse_edu_progress').select('course_id,module_id,quiz_score,completed_at').then(function (r) {
      if (r.error) { state.serverReady = false; setStorageBadge('noserver'); return; }
      state.serverReady = true; setStorageBadge('server');
      (r.data || []).forEach(function (row) {
        var m = /-m(\d+)$/.exec(row.module_id || ''); if (!m) return;
        var no = parseInt(m[1], 10); if (!no) return;
        var cs = courseStore(row.course_id);
        if (!(cs.modules[no] && cs.modules[no].done)) cs.modules[no] = { done: true, score: row.quiz_score, at: row.completed_at };
      });
      saveStore(); render();
    }).catch(function () { state.serverReady = false; setStorageBadge('noserver'); });
    state.sb.from('hse_edu_certificates').select('id,course_id,holder_name,cert_no,hours,issued_at,note').then(function (r) {
      if (r.error || !r.data) return;
      r.data.forEach(function (row) {
        if (!state.store.certs.some(function (c) { return c.no === row.cert_no; })) {
          state.store.certs.push({ no: row.cert_no, courseId: row.course_id, name: row.holder_name, hours: Number(row.hours), issued: (row.issued_at || '').slice(0, 10).replace(/-/g, '.'), note: row.note || '', at: row.issued_at });
        }
      });
      saveStore();
    }).catch(function () { });
  }
  function pushModule(cid, no, score) {
    if (!state.sb || !state.session || state.serverReady === false) return;
    state.sb.from('hse_edu_enrollments').upsert({ user_id: state.session.user.id, course_id: cid }, { onConflict: 'user_id,course_id' }).then(function () { }).catch(function () { });
    state.sb.from('hse_edu_progress').upsert({ user_id: state.session.user.id, course_id: cid, module_id: cid + '-m' + pad(no), quiz_score: score }, { onConflict: 'user_id,module_id' }).then(function (r) {
      if (r && r.error) { state.serverReady = false; setStorageBadge('noserver'); }
    }).catch(function () { state.serverReady = false; setStorageBadge('noserver'); });
  }
  function markEnrollmentComplete(cid) {
    if (!state.sb || !state.session || state.serverReady === false) return;
    state.sb.from('hse_edu_enrollments').upsert({ user_id: state.session.user.id, course_id: cid, completed_at: new Date().toISOString() }, { onConflict: 'user_id,course_id' }).then(function (r) {
      if (r && r.error) console.warn('[edu] 수강 완료 기록 실패', r.error.message);
    }).catch(function () { });
  }
  function pushCertificate(rec) {
    if (!state.sb || !state.session || state.serverReady === false) return;
    state.sb.from('hse_edu_certificates').insert({ user_id: state.session.user.id, course_id: rec.courseId, holder_name: rec.name, cert_no: rec.no, hours: rec.hours, note: rec.note || '' }).then(function (r) {
      if (r && r.error) console.warn('[edu] 수료증 서버 저장 실패', r.error.message);
    }).catch(function () { });
  }

  /* ---------------- 데이터 로드 ---------------- */
  function loadCatalog() {
    return fetch(BASE + 'catalog.json', { cache: 'force-cache' }).then(function (r) { return r.json(); }).then(function (j) {
      state.cat = j;
      if (j.orientation && j.orientation.strict_default) { /* 기본 엄격 */ }
      renderCatalog();
    }).catch(function (e) {
      if ($('courseGrid')) $('courseGrid').innerHTML = '<div class="card p-5 text-[13px] text-rose-600">교육 과정 목록을 불러오지 못했습니다. 새로고침해 주세요.</div>';
    });
  }
  function fetchJson(path) {
    return fetch(path, { cache: 'force-cache' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  function loadCommon() {
    if (state.common) return Promise.resolve(state.common);
    return fetchJson(BASE + 'common.json').then(function (j) { state.common = j.courses; return state.common; });
  }
  function loadCourseBody(c) {
    return fetchJson(c.file).then(function (j) {
      if (c.cat === 'common') return j.courses ? j.courses[c.key] : j;
      return j;
    });
  }

  /* ---------------- 화면 ---------------- */
  function show(id) {
    ['viewCatalog', 'viewCourse', 'viewCert'].forEach(function (v) { var el = $(v); if (el) el.classList.toggle('hidden', v !== id); });
    $('viewPlayer').classList.add('hidden');
    document.body.classList.remove('no-scroll');
    window.scrollTo(0, 0);
  }
  function showPlayer() {
    ['viewCatalog', 'viewCourse', 'viewCert'].forEach(function (v) { var el = $(v); if (el) el.classList.add('hidden'); });
    $('viewPlayer').classList.remove('hidden');
    document.body.classList.add('no-scroll');
  }
  function setHash(h) { if (location.hash !== h) { try { history.replaceState(null, '', h); } catch (e) { location.hash = h; } } }
  function render() {
    if (!$('viewPlayer').classList.contains('hidden')) return;
    if (state.course) renderCourse(state.course.id, true);
    else renderCatalog();
  }

  /* ---------------- 카탈로그 ---------------- */
  var filter = { q: '', cat: 'all' };

  function chipRow() {
    var cats = [{ id: 'all', label: '전체' }].concat((state.cat.categories || []).map(function (c) { return { id: c.id, label: c.label }; }));
    cats.push({ id: 'common', label: '채용·단기간' });
    return cats.map(function (c) {
      var on = filter.cat === c.id;
      var n = c.id === 'all' ? (state.cat.courses || []).length : (c.id === 'common' ? (state.cat.extras || []).length : (state.cat.courses || []).filter(function (x) { return x.cat === c.id; }).length);
      var label = c.label + (c.id === 'all' ? '' : ' ' + n);
      return '<button onclick="EDU.setCat(\'' + c.id + '\')" class="chip ' + (on ? 'bg-navy-900 text-white border border-navy-900' : 'bg-white text-slate-600 border border-slate-300 hover:border-amber-400') + ' px-2.5 py-1.5">' + esc(label) + '</button>';
    }).join('');
  }
  function match(c) {
    if (filter.cat === 'common') { if (c.cat !== 'common') return false; }
    else if (filter.cat !== 'all' && c.cat !== filter.cat) return false;
    if (!filter.q) return true;
    var q = filter.q.toLowerCase().replace(/\s+/g, '');
    var blob = (c.title + ' ' + c.short + ' ' + (c.keywords || []).join(' ') + ' ' + (c.audience || '') + ' ' + (c.summary || '')).toLowerCase().replace(/\s+/g, '');
    return blob.indexOf(q) >= 0;
  }
  function card(c, compact) {
    var pct = coursePercent(c), done = courseDoneCount(c), total = courseTotal(c), complete = isCourseComplete(c);
    var started = done > 0;
    var label = complete ? '복습하기' : (started ? '이어서 학습' : '교육 시작');
    var img = c.image || 'assets/edu/ppe.webp';
    return '<div class="card overflow-hidden flex flex-col">' +
      (compact ? '' : '<div class="img-wrap"><img src="' + esc(img) + '" alt="' + esc(c.short || c.title) + ' 현장 이미지" loading="lazy" decoding="async" width="800" height="450"><span class="img-cap">' + esc(c.cat === 'common' ? (c.hours + '시간 과정') : '특별교육 16시간 과정') + '</span></div>') +
      '<div class="p-3.5 flex flex-col flex-1">' +
        '<div class="flex items-center gap-1.5 flex-wrap mb-1">' +
          '<span class="chip bg-amber-100 text-amber-800 border border-amber-200">' + esc(shortCat(c.cat)) + '</span>' +
          (c.no ? '<span class="chip bg-slate-100 text-slate-500 border border-slate-200">별표 5 제' + c.no + '호</span>' : '<span class="chip bg-slate-100 text-slate-500 border border-slate-200">' + c.hours + '시간</span>') +
          (complete ? '<span class="chip bg-emerald-100 text-emerald-700 border border-emerald-200">이수 완료</span>' : '') +
        '</div>' +
        '<h3 class="text-[14px] font-extrabold text-navy-900 leading-snug">' + esc(c.title) + '</h3>' +
        (compact ? '' : '<p class="text-[11.5px] text-slate-500 mt-1 leading-snug line-clamp-3">' + esc(c.audience || '') + '</p>') +
        '<div class="mt-auto pt-2.5">' +
          '<div class="flex items-center justify-between text-[10.5px] font-bold text-slate-500 mb-1"><span>' + done + ' / ' + total + '교시</span><span class="mono">' + pct + '%</span></div>' +
          '<div class="prog"><span style="width:' + pct + '%"></span></div>' +
          '<button onclick="EDU.openCourse(\'' + c.id + '\')" class="mt-2.5 w-full btn ' + (complete ? 'btn-line' : 'btn-dark') + '">' + label + ' →</button>' +
        '</div>' +
      '</div></div>';
  }
  function shortCat(id) {
    var cats = (state.cat && state.cat.categories) || []; for (var i = 0; i < cats.length; i++) if (cats[i].id === id) return cats[i].label;
    return id === 'common' ? '공통' : id;
  }
  function renderCatalog() {
    if (!state.cat) return;
    var list = (state.cat.courses || []).filter(match);
    var extras = (state.cat.extras || []).filter(match);
    if ($('catChips')) $('catChips').innerHTML = chipRow();
    if ($('resultCount')) $('resultCount').textContent = list.length;
    var pinned = list.filter(function (c) { var d = courseDoneCount(c); return d > 0 && !isCourseComplete(c); });
    var pinWrap = $('pinnedWrap');
    if (pinned.length) { pinWrap.classList.remove('hidden'); $('pinnedGrid').innerHTML = pinned.slice(0, 3).map(function (c) { return card(c, true); }).join(''); }
    else pinWrap.classList.add('hidden');

    var html = '';
    if (extras.length) {
      html += '<div class="sm:col-span-2 lg:col-span-3"><h2 class="text-[13px] font-black text-navy-900 flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>공통 과정</h2></div>';
      html += extras.map(function (c) { return card(c); }).join('');
    }
    if (list.length) {
      html += '<div class="sm:col-span-2 lg:col-span-3 mt-2"><h2 class="text-[13px] font-black text-navy-900 flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full bg-amber-500"></span>특별교육 39개 작업 과정 <span class="text-slate-400 font-bold">(공통 8 + 작업별 8 = 16교시)</span></h2></div>';
      html += list.map(function (c) { return card(c); }).join('');
    }
    if (!list.length && !extras.length) html = '<div class="card p-6 text-center text-[13px] text-slate-500 sm:col-span-2 lg:col-span-3">검색 결과가 없습니다. 다른 키워드로 찾아보세요.</div>';
    $('courseGrid').innerHTML = html;
    show('viewCatalog');
  }

  /* ---------------- 과정 안내 ---------------- */
  function renderCourse(id, keepView) {
    var c = findCourse(id); if (!c) { goCatalog(); return; }
    state.course = c;
    var total = courseTotal(c), done = courseDoneCount(c), pct = coursePercent(c), complete = isCourseComplete(c);
    $('courseHead').innerHTML =
      '<div class="rounded-2xl bg-navy-900 text-white border border-slate-800 overflow-hidden">' +
        '<div class="p-5 sm:p-6">' +
          '<div class="flex flex-wrap gap-2 mb-2">' +
            '<span class="chip bg-amber-500/20 text-amber-300 border border-amber-500/30">' + esc(shortCat(c.cat)) + '</span>' +
            (_isSpecial(c) ? '<span class="chip bg-slate-700/50 text-slate-200 border border-slate-600">별표 5 제1호라목 제' + c.no + '호</span>' : '') +
            '<span class="chip bg-slate-700/50 text-slate-200 border border-slate-600">' + total + '교시 · ' + c.hours + '시간</span>' +
            (complete ? '<span class="chip bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">이수 완료</span>' : '') +
          '</div>' +
          '<h1 class="text-xl sm:text-2xl font-bold tracking-tight">' + esc(c.title) + '</h1>' +
          '<p class="mt-1.5 text-[12.5px] text-slate-300">' + esc(c.audience || '') + '</p>' +
          (_isSpecial(c) ? '<p class="mt-2 text-[12px] text-slate-400">' + esc(c.summary || '') + '</p>' : '') +
          '<div class="mt-4 flex items-center gap-3"><div class="prog flex-1" style="background:#1E293B"><span style="width:' + pct + '%"></span></div><span class="text-[11.5px] font-bold text-slate-300 mono">' + done + '/' + total + '</span></div>' +
          '<div class="mt-3 flex flex-wrap items-center gap-2">' +
            '<button onclick="EDU.pptxAll()" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold text-[11.5px]">📊 전체 교안 PPT (.pptx)</button>' +
            '<span class="text-[10.5px] text-slate-400">교시당 15슬라이드 · 발표자 노트에 강사 해설 포함</span>' +
          '</div>' +
        '</div></div>';

    var ori = (state.cat && state.cat.orientation) || {};
    $('orientBox').innerHTML =
      '<div class="card p-4 sm:p-5">' +
        '<div class="flex items-center gap-2 mb-3"><span class="w-8 h-8 rounded-lg bg-navy-900 text-amber-300 flex items-center justify-center text-[13px] font-black">i</span><h2 class="text-[15px] font-black text-navy-900">교육 오리엔테이션</h2></div>' +
        '<div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">' +
          '<div class="rounded-xl bg-slate-50 border border-slate-200 p-3"><p class="text-[10.5px] font-black text-slate-500">법정 교육시간</p><p class="text-[13px] font-extrabold text-navy-900 mt-0.5">' + c.hours + '시간</p><p class="text-[10.5px] text-slate-500 mt-1">' + esc(c.legal_short || '') + '</p></div>' +
          '<div class="rounded-xl bg-slate-50 border border-slate-200 p-3"><p class="text-[10.5px] font-black text-slate-500">수료 기준</p><p class="text-[12.5px] font-extrabold text-navy-900 mt-0.5">전 교시 이수 + 퀴즈 합격</p><p class="text-[10.5px] text-slate-500 mt-1">교시당 3문항 중 2문항 이상</p></div>' +
          '<div class="rounded-xl bg-slate-50 border border-slate-200 p-3"><p class="text-[10.5px] font-black text-slate-500">평가·이수</p><p class="text-[12.5px] font-extrabold text-navy-900 mt-0.5">슬라이드 학습 후 확인 퀴즈</p><p class="text-[10.5px] text-slate-500 mt-1">진도 자동 저장</p></div>' +
        '</div>' +
        '<p class="mt-3 text-[11.5px] text-slate-500 leading-relaxed">' + esc(ori.notice || 'HSE Insight Hub 자체 온라인 안전보건교육입니다.') + '</p>' +
        (_isSpecial(c) ? '<p class="mt-1.5 text-[11.5px] ' + (isCommonCredited() ? 'text-emerald-700 font-bold' : 'text-slate-600') + '">' + (isCommonCredited() ? '✓ 공통 8교시가 이미 인정되어 제9교시(작업별 전문)부터 학습하면 16시간 수료증이 발급됩니다.' : '공통 8교시(채용 시 교육 내용)를 먼저 이수하면 이후 다른 특별교육에서 공통 8교시가 자동 인정됩니다.') + '</p>' : '') +
      '</div>';

    $('courseProgressText').textContent = done + ' / ' + total + (complete ? ' (이수)' : '');
    $('courseProgressBar').style.width = pct + '%';
    var btn = $('btnCert'); btn.disabled = !complete;
    btn.className = 'btn ' + (complete ? 'btn-amber' : 'btn-line');

    if ($('moduleListTitle')) $('moduleListTitle').textContent = '교육 과정 (' + total + '교시)';
    $('moduleList').innerHTML = curriculumHtml(c);
    if ($('viewPlayer').classList.contains('hidden')) show('viewCourse');
  }

  function curriculumHtml(c) {
    var rows = [];
    if (_isSpecial(c)) {
      var credited = isCommonCredited();
      rows.push('<div class="flex items-center justify-between gap-2 px-1"><p class="text-[11px] font-black text-slate-500">공통 8교시 · 채용 시 교육 내용(별표 5 다목)</p>' + (credited ? '<span class="chip bg-emerald-100 text-emerald-700 border border-emerald-200">자동 인정</span>' : '<span class="chip bg-amber-100 text-amber-800 border border-amber-200">먼저 이수 필요</span>') + '</div>');
      var hire = findCourse('hire8');
      var hmods = (hire && hire.modules) || [];
      for (var i = 0; i < 8; i++) {
        var hm = hmods[i] || { no: i + 1, title: '공통 교시 ' + (i + 1) };
        var hdone = credited || isDone('hire8', i + 1);
        rows.push(rowHtml(1, i + 1, '제' + (i + 1) + '교시', hm.title, hdone, credited ? '인정' : (hdone ? '완료' : '학습'), 'hire8', credited));
      }
      for (var j = 0; j < 8; j++) {
        var jm = (c.modules || [])[j] || { no: j + 1, title: '' };
        rows.push(rowHtml(2, 9 + j, '제' + (9 + j) + '교시', jm.title, isDone(c.id, j + 1), isDone(c.id, j + 1) ? '복습' : '학습', c.id, false));
      }
    } else {
      (c.modules || []).forEach(function (m, idx) {
        rows.push(rowHtml(1, idx + 1, '제' + (idx + 1) + '교시', m.title, isDone(c.id, m.no), isDone(c.id, m.no) ? '복습' : '학습', c.id, false));
      });
    }
    return rows.join('');
  }
  function rowHtml(group, seq, label, title, done, action, cid, credited) {
    var locked = !done && !isSeqUnlocked(state.course, seq - 1);
    var cls = done ? 'bg-emerald-50/40 border-emerald-200' : (locked ? 'opacity-70' : '');
    var icon = done ? '✓' : (locked ? '🔒' : '▶');
    var right = credited ? '<span class="chip bg-emerald-100 text-emerald-700 border border-emerald-200">자동 인정</span>'
      : locked ? '<span class="chip bg-slate-100 text-slate-500 border border-slate-200">🔒 이전 교시 완료 필요</span>'
        : '<button onclick="EDU.openSeq(' + seq + ')" class="shrink-0 px-3 py-2 rounded-lg ' + (done ? 'bg-white border border-slate-300 text-slate-600' : 'bg-navy-900 text-white') + ' font-bold text-[11.5px]">' + action + '</button>';
    return '<div class="module-row card p-3 flex items-center gap-3 ' + cls + '">' +
      '<div class="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 font-extrabold text-[12px] ' + (done ? 'bg-emerald-500 text-white' : (locked ? 'bg-slate-200 text-slate-500' : 'bg-slate-100 text-slate-500 border border-slate-200')) + '">' + icon + '</div>' +
      '<div class="min-w-0 flex-1"><div class="flex items-center gap-1.5 flex-wrap"><span class="text-[10.5px] font-black text-amber-700">' + label + '</span>' + (done ? '<span class="chip bg-emerald-100 text-emerald-700 border border-emerald-200">완료</span>' : '') + '</div>' +
      '<p class="text-[13px] font-bold text-navy-900 truncate">' + esc(String(title).replace(/^제\d+교시 · /, '')) + '</p></div>' + right + '</div>';
  }
  function isSeqUnlocked(c, zeroIndex) {
    // zeroIndex: 0-based sequence position; unlocked if all prior done/credited
    if (!c) return false;
    if (!_isSpecial(c)) return zeroIndex === 0 || isDone(c.id, (c.modules[zeroIndex - 1] || {}).no || zeroIndex);
    if (zeroIndex < 8) {
      if (isCommonCredited()) return true;
      return zeroIndex === 0 || isDone('hire8', zeroIndex);
    }
    var jobIdx = zeroIndex - 8;
    if (jobIdx === 0) return isCommonCredited() || commonDoneCount() >= 8;
    return isDone(c.id, jobIdx);
  }

  /* ---------------- 플레이어 ---------------- */
  function openCourse(id) {
    var c = findCourse(id); if (!c) return;
    state.course = c; state.seq = 0; state.body = null; state.bodyId = null; state.slide = 0;
    setHash('#/course/' + id); renderCourse(id);
  }
  function openSeq(seq) {
    var c = state.course; if (!c) return;
    if (!isSeqUnlocked(c, seq - 1)) { toast('이전 교시를 먼저 완료해야 합니다.', 'warn'); return; }
    state.seq = seq; state.slide = 0;
    loadPlayerData(c).then(function () {
      setupGate(); renderSlide(); showPlayer();
      if (state.gate && state.gate.review) toast('이미 이수한 교시입니다. 복습으로 열어 체류 시간 없이 자유롭게 볼 수 있어요.', 'ok');
      setHash('#/learn/' + c.id + '/' + seq);
    }).catch(function () { toast('과정 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.', 'err'); });
  }
  function loadPlayerData(c) {
    if (c.cat === 'common') {
      if (state.body && state.bodyId === c.id) return Promise.resolve();
      return loadCommon().then(function (cm) {
        state.body = cm[c.key] || (c.key === 'hire8' ? cm.hire8 : cm.special2);
        state.bodyId = c.id;
      });
    }
    if (state.body && state.bodyId === c.id) return Promise.resolve();
    return Promise.all([loadCourseBody(c), loadCommon()]).then(function (r) {
      state.body = r[0]; state.bodyId = c.id;
    });
  }
  function seqModule() {
    var c = state.course, s = state.seq;
    if (!c || !state.body) return null;
    if (c.cat === 'common') return state.body.modules[s - 1];
    if (s <= 8) return (state.common && state.common.hire8 && state.common.hire8.modules[s - 1]) || null;
    return state.body.modules[s - 9];
  }
  function seqCourseId() {
    var c = state.course;
    if (!c) return null;
    if (c.cat === 'common') return c.id;
    return state.seq <= 8 ? 'hire8' : c.id;
  }
  function seqModuleNo() {
    var c = state.course;
    if (c.cat === 'common') return state.seq;
    return state.seq <= 8 ? state.seq : state.seq - 8;
  }
  function seqIsDone() {
    var c = state.course;
    if (!c) return false;
    if (_isSpecial(c) && state.seq <= 8 && isCommonCredited()) return true;
    return isDone(seqCourseId(), seqModuleNo());
  }
  function setupGate() {
    var m = null;
    try { m = seqModule(); } catch (e) { m = null; }
    var n = (m && m.slides && m.slides.length) ? m.slides.length : 15;
    var per = Math.ceil((state.settings.dwell || 0) / n);
    // 이미 이수한 교시를 복습으로 다시 열면 체류 시간·스크롤 잠금을 면제
    var review = false;
    try { review = !!seqIsDone(); } catch (e) { review = false; }
    var arr = function () { var a = []; for (var i = 0; i < n; i++) a.push(false); return a; };
    state.gate = {
      per: per, start: Date.now(), elapsed: 0, review: review, armed: false,
      scrolled: arr(), visited: arr(), passed: arr(),
      quizPassed: false, timer: null
    };
    state.quiz = { answers: {}, results: {}, submitted: false };
  }
  function renderSlide() {
    var m = seqModule(); if (!m) { toast('교시 정보를 찾을 수 없습니다.', 'err'); closePlayer(); return; }
    var sl = m.slides[state.slide];
    var c = state.course;
    $('pCourse').textContent = c.title;
    $('pModule').textContent = m.title;
    $('pSeq').textContent = state.seq + ' / ' + courseTotal(c) + '교시';
    var done = courseDoneCount(c), pct = Math.round(done / courseTotal(c) * 100);
    $('pCourseBar').style.width = pct + '%'; $('pCoursePct').textContent = pct + '%';
    $('pSlideNo').textContent = (state.slide + 1) + ' / ' + m.slides.length;
    $('pSlideBar').style.width = Math.round((state.slide + 1) / m.slides.length * 100) + '%';
    $('pDots').innerHTML = m.slides.map(function (s, i) {
      var cls = 'p-seg' + (i === state.slide ? ' on' : (state.gate.visited[i] ? ' done' : ''));
      return '<button class="' + cls + '" onclick="EDU.goSlide(' + i + ')" aria-label="슬라이드 ' + (i + 1) + ' ' + esc(s.title || '') + '" title="' + (i + 1) + '. ' + esc(s.title || '') + '"></button>';
    }).join('');
    var jump = $('pJump');
    if (jump) {
      jump.innerHTML = m.slides.map(function (s, i) { return '<option value="' + i + '"' + (i === state.slide ? ' selected' : '') + '>' + (i + 1) + '. ' + esc(String(s.title || '').slice(0, 26)) + '</option>'; }).join('');
    }
    $('slideInner').innerHTML = slideHtml(sl, m);
    $('pBody').scrollTop = 0;
    state.gate.start = Date.now();
    state.gate.visited[state.slide] = true;
    state.gate.scrolled[state.slide] = false;
    bindScroll();
    startTimer();
    updateNav();
    stopTts();
  }
  function bindScroll() {
    var body = $('pBody');
    var check = function () {
      var atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 36;
      if (atEnd || body.scrollHeight <= body.clientHeight + 8) { state.gate.scrolled[state.slide] = true; state.gate.armed = true; updateNav(); }
    };
    body.onscroll = check;
    setTimeout(check, 60);
  }
  function startTimer() {
    if (state.gate.timer) clearInterval(state.gate.timer);
    var tick = function () {
      var el = $('pTimer'); if (!el) return;
      var g = state.gate; if (!g) return;
      if (state.settings.mode === 'preview') { el.textContent = '미리보기'; el.className = 'chip bg-sky-50 text-sky-700 border border-sky-200 mono'; }
      else if (g.review) { el.textContent = '복습 중 · 제한 없음'; el.className = 'chip bg-emerald-50 text-emerald-700 border border-emerald-200 mono'; }
      else if (g.passed[state.slide]) { el.textContent = '✓ 통과한 슬라이드'; el.className = 'chip bg-emerald-50 text-emerald-700 border border-emerald-200 mono'; }
      else {
        var left = g.per - (Date.now() - g.start) / 1000;
        if (g.per <= 0) { el.textContent = '시간 제한 없음'; el.className = 'chip bg-slate-100 text-slate-600 border border-slate-200 mono'; }
        else if (left > 0) { el.textContent = '⏱ ' + mmss(left); el.className = 'chip bg-amber-50 text-amber-800 border border-amber-200 mono'; }
        else { el.textContent = '✓ 체류 충족'; el.className = 'chip bg-emerald-50 text-emerald-700 border border-emerald-200 mono'; }
      }
      updateNav();
    };
    tick(); state.gate.timer = setInterval(tick, 500);
  }
  function gateOk() {
    var g = state.gate; if (!g) return false;
    if (state.settings.mode === 'preview' || g.review) return true;
    if (!g.armed) return false;                       // 1번 슬라이드 포함: 진입 직후 즉시 통과 금지
    if (g.passed[state.slide]) return true;          // 한 번 통과한 슬라이드는 다시 기다리지 않음
    var timeOk = g.per <= 0 || (Date.now() - g.start) / 1000 >= g.per;
    var ok = timeOk && g.scrolled[state.slide];
    if (ok) g.passed[state.slide] = true;
    return ok;
  }
  function updateNav() {
    var m = seqModule(); if (!m) return;
    var last = state.slide === m.slides.length - 1;
    var btn = $('btnNextSlide'), label = $('btnNextLabel');
    $('btnPrevSlide').disabled = state.slide === 0;
    if (!last) { btn.disabled = !gateOk(); label.textContent = '다음'; btn.className = 'btn shrink-0 px-3 ' + (gateOk() ? 'btn-amber' : 'btn-line'); }
    else {
      var passed = state.gate.quizPassed || seqIsDone();
      btn.disabled = !passed;
      label.textContent = passed ? '교시 완료' : '퀴즈 합격 필요';
      btn.className = 'btn shrink-0 px-3 ' + (passed ? 'btn-amber' : 'btn-line');
    }
  }
  function nextSlide() {
    var m = seqModule(); if (!m) return;
    if (state.slide < m.slides.length - 1) { state.slide++; renderSlide(); return; }
    finishModule();
  }
  function prevSlide() { if (state.slide > 0) { state.slide--; renderSlide(); } }
  function goSlide(i) {
    var m = seqModule(); if (!m) return;
    if (i > state.slide && !state.settings.mode.startsWith('preview')) {
      // 앞으로 이동은 현재 슬라이드 게이트 충족 필요
      if (!gateOk()) { toast('이 슬라이드를 끝까지 읽고 최소 체류 시간을 채워야 다음으로 이동할 수 있습니다.', 'warn'); return; }
    }
    state.slide = Math.max(0, Math.min(m.slides.length - 1, i));
    renderSlide();
  }
  function finishModule() {
    var m = seqModule(); if (!m) return;
    var c = state.course, cid = seqCourseId(), no = seqModuleNo();
    if (!(state.gate.quizPassed || seqIsDone())) { toast('확인 퀴즈에 합격해야 교시를 마칠 수 있습니다.', 'warn'); return; }
    if (!seqIsDone()) {
      var score = currentScore();
      markDone(cid, no, score);
      pushModule(cid, no, score);
      if (isCourseComplete(c)) markEnrollmentComplete(c.id);
      toast('제' + state.seq + '교시를 이수했습니다.', 'ok');
    }
    stopTts();
    var total = courseTotal(c);
    if (state.seq < total) {
      var next = state.seq + 1;
      if (!isSeqUnlocked(c, next - 1)) { // 공통 미이수 상태에서 작업 교시로 못 넘어감
        closePlayer(); renderCourse(c.id); return;
      }
      state.seq = next; state.slide = 0;
      if (state.seq <= 8 && c.cat !== 'common') { loadCommon().then(function () { setupGate(); renderSlide(); }); }
      else { setupGate(); renderSlide(); }
      setHash('#/learn/' + c.id + '/' + state.seq);
    } else {
      closePlayer();
      renderCourse(c.id);
      toast(isCourseComplete(c) ? '과정을 모두 이수했습니다. 수료증을 발급할 수 있습니다.' : '마지막 교시를 마쳤습니다.', 'ok');
    }
  }
  function quizSlide() {
    var m = seqModule(); if (!m || !m.slides || !m.slides.length) return null;
    return m.slides[m.slides.length - 1];
  }
  function currentScore() {
    var n = 0, ok = 0; var q = quizSlide().board.quiz;
    q.forEach(function (item, i) { if (state.quiz.answers[i] != null) { n++; if (state.quiz.results[i]) ok++; } });
    return ok;
  }
  function closePlayer() {
    stopTts();
    if (state.gate && state.gate.timer) clearInterval(state.gate.timer);
    $('viewPlayer').classList.add('hidden');
    document.body.classList.remove('no-scroll');
    if (state.course) { setHash('#/course/' + state.course.id); renderCourse(state.course.id); }
    else goCatalog();
  }

  /* ---------------- 슬라이드 HTML ---------------- */
  function tbl(head, rows, cls) {
    return '<div class="card overflow-hidden"><table class="check-table ' + (cls || '') + '"><thead><tr>' +
      head.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr>' + r.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }
  function lawBox(a) {
    return '<div class="law-box"><p class="cite">' + esc(a.cite) + '</p>' +
      (a.text ? '<p class="mt-0.5">' + esc(a.text) + '</p>' : '') +
      (a.point ? '<p class="mt-1 text-[11px] text-amber-800"><b>현장 적용</b> · ' + esc(a.point) + '</p>' : '') + '</div>';
  }
  function caseBlock(c, withWhy) {
    var h = '<div class="case-box"><h4>' + esc(c.t || c.title) + '</h4><dl>' +
      '<dt>상황</dt><dd>' + esc(c.o || c.overview || '') + '</dd>' +
      '<dt>직접 원인</dt><dd>' + esc(c.c || c.cause || '') + '</dd>';
    if (withWhy && c.why && c.why.length) {
      h += '<dt>5-Why 추적</dt><dd><ol class="list-decimal pl-4 space-y-0.5">' +
        c.why.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ol></dd>';
    }
    h += '<dt>교훈</dt><dd class="font-bold">' + esc(c.l || c.lesson || '') + '</dd></dl></div>';
    return h;
  }
  function slideHtml(sl, m) {
    var b = sl.board || {};
    var total = m.slides.length;
    var head = '<div class="mb-3"><p class="slide-kicker">' + esc((m.title.split(' · ')[0] || '') + ' · 슬라이드 ' + (state.slide + 1) + '/' + total) + '</p>' +
      '<h2 class="slide-title">' + esc(sl.title) + '</h2></div>';
    var body = '';

    if (sl.kind === 'orient') {
      body += '<div class="flex flex-wrap items-center gap-1.5 mb-2">' +
        '<span class="chip bg-amber-100 text-amber-800 border border-amber-200">' + esc(b.focus || '') + '</span>' +
        '<span class="chip bg-slate-100 text-slate-600 border border-slate-200">15슬라이드 · 약 50분 강의</span></div>';
      body += '<div class="space-y-2">' + (b.goals || []).map(function (g, i) {
        return '<div class="goal"><b>' + (i + 1) + '</b><span class="text-[12.5px] leading-relaxed text-slate-700">' + esc(g) + '</span></div>';
      }).join('') + '</div>';
      if (b.why && b.why.length) {
        body += '<div class="mt-3 space-y-1.5">' + b.why.map(function (p) {
          return '<div class="pt"><span class="text-amber-500 font-black shrink-0">▪</span><span>' + esc(p) + '</span></div>';
        }).join('') + '</div>';
      }
      body += '<div class="mt-3 card p-3"><p class="board-h mb-2">이 교시 15단계 로드맵</p><div class="grid grid-cols-2 sm:grid-cols-3 gap-1.5">' +
        (b.roadmap || []).map(function (t, i) {
          return '<div class="flex items-start gap-1.5 text-[10.5px] leading-snug ' + (i === 0 ? 'text-amber-800 font-bold' : 'text-slate-500') + '"><span class="mono shrink-0">' + (i + 1) + '.</span><span>' + esc(t) + '</span></div>';
        }).join('') + '</div></div>';
    } else if (sl.kind === 'law') {
      if (b.lead) body += '<p class="text-[12px] text-slate-600 leading-relaxed mb-2">' + esc(b.lead) + '</p>';
      body += '<div class="space-y-2">' + (b.articles || []).map(lawBox).join('') + '</div>';
      if (b.sanction) body += '<div class="em-box mt-3"><p class="board-h mb-1">위반 시 법적 쟁점</p><p class="text-[11.5px] text-orange-900 leading-relaxed">' + esc(b.sanction) + '</p></div>';
      if (b.note) body += '<p class="mt-2 text-[10.5px] text-slate-400 leading-relaxed">' + esc(b.note) + '</p>';
    } else if (sl.kind === 'tech') {
      if (b.lead) body += '<p class="text-[12px] text-slate-600 leading-relaxed mb-2">' + esc(b.lead) + '</p>';
      body += tbl(['항목', '기준·수치', '근거'], (b.criteria || []).map(function (c) { return [c.k, c.v, c.b]; }));
      if (b.guides && b.guides.length) {
        body += '<div class="mt-3"><p class="board-h mb-1.5">KOSHA GUIDE</p><div class="flex flex-wrap gap-1.5">' +
          b.guides.map(function (g) { return '<span class="chip bg-sky-50 text-sky-800 border border-sky-200">' + esc(g.code) + '</span>'; }).join('') + '</div>' +
          '<p class="text-[10.5px] text-slate-400 mt-1">기술지침은 조문의 요구를 구현하는 방법을 제시합니다. 원문은 KOSHA 홈페이지에서 확인하세요.</p></div>';
      }
      if (b.note) body += '<p class="mt-2 text-[10.5px] text-slate-400 leading-relaxed">' + esc(b.note) + '</p>';
    } else if (sl.kind === 'scene') {
      body += '<div class="img-wrap"><img src="' + esc(b.image || '') + '" alt="' + esc(b.caption || '') + '" loading="eager" decoding="async" width="800" height="450"><span class="img-cap">' + esc(b.caption || '') + '</span></div>';
      body += '<div class="mt-3 space-y-1.5">' + (b.points || []).map(function (p) {
        return '<div class="pt"><span class="text-amber-500 font-black shrink-0">▪</span><span>' + esc(p) + '</span></div>';
      }).join('') + '</div>';
      if (b.components && b.components.length) body += '<div class="mt-3">' + tbl(['설비·구역', '역할', '주요 위험'], b.components.map(function (c) { return [c.n, c.r, c.k]; })) + '</div>';
    } else if (sl.kind === 'mech1') {
      if (b.lead) body += '<p class="text-[12px] text-slate-600 leading-relaxed mb-2">' + esc(b.lead) + '</p>';
      body += '<div class="space-y-2">' + (b.items || []).map(function (it, i) {
        return '<div class="card p-3"><p class="text-[13px] font-black text-navy-900">' + (i + 1) + '. ' + esc(it.n) + '</p>' +
          '<p class="text-[12px] text-slate-600 leading-relaxed mt-1">' + esc(it.body) + '</p>' +
          '<p class="text-[11px] font-bold text-amber-800 mt-1.5">관리 기준 · ' + esc(it.threshold) + '</p></div>';
      }).join('') + '</div>';
      if (b.chain) body += '<div class="mt-3 flex items-stretch gap-1 overflow-x-auto pb-1">' + b.chain.map(function (c, i) {
        return '<div class="flex items-center gap-1 shrink-0"><div class="rounded-lg bg-slate-100 border border-slate-200 px-2 py-1.5 text-[10.5px] font-bold text-slate-700">' + esc(c) + '</div>' +
          (i < b.chain.length - 1 ? '<span class="text-amber-500 font-black">→</span>' : '') + '</div>';
      }).join('') + '</div>';
    } else if (sl.kind === 'mech2') {
      if (b.lead) body += '<p class="text-[12px] text-slate-600 leading-relaxed mb-2">' + esc(b.lead) + '</p>';
      body += '<p class="board-h mb-1.5">인적 오류 요인</p>' + tbl(['요인', '현장 양상'], (b.human || []).map(function (x) { return [x.f, x.b]; }));
      body += '<p class="board-h mt-3 mb-1.5">작업환경 악화 요인</p>' + tbl(['요인', '영향'], (b.env || []).map(function (x) { return [x.f, x.b]; }));
      if (b.trap) body += '<div class="em-box mt-3"><p class="text-[11.5px] text-orange-900 leading-relaxed"><b>함정</b> · ' + esc(b.trap) + '</p></div>';
    } else if (sl.kind === 'diagram') {
      body += '<div class="svg-wrap">' + (window.EDU_DIAGRAM ? window.EDU_DIAGRAM(b.diagram || '') : '') + '</div>';
      if (b.bullets) body += '<div class="mt-2.5 space-y-1.5">' + b.bullets.map(function (p) {
        return '<div class="pt"><span class="text-sky-600 font-black shrink-0">›</span><span>' + esc(p) + '</span></div>';
      }).join('') + '</div>';
      if (b.table) body += '<div class="mt-3"><p class="board-h mb-1.5">핵심 수치·한계 기준표</p>' + tbl(b.table.head, b.table.rows) + '</div>';
      body += '<p class="mt-1.5 text-[10.5px] text-slate-400 sm:hidden">도해가 잘리면 좌우로 넘겨서 보세요.</p>';
    } else if (sl.kind === 'pre' || sl.kind === 'during' || sl.kind === 'after') {
      if (b.lead) body += '<p class="text-[12px] text-slate-600 leading-relaxed mb-2">' + esc(b.lead) + '</p>';
      if (b.rules) body += '<div class="space-y-1.5 mb-2">' + b.rules.map(function (r) {
        return '<div class="pt"><span class="text-amber-500 font-black shrink-0">▪</span><span>' + esc(r) + '</span></div>';
      }).join('') + '</div>';
      if (b.rows) body += tbl(['단계', '확인 항목', '기준·방법', '불량·이상 시'], b.rows, 'quad');
      if (b.permit) body += '<div class="mt-3 card p-3"><p class="board-h mb-1.5">허가·TBM</p><ul class="space-y-1">' + b.permit.map(function (p) {
        return '<li class="pt"><span class="text-emerald-600 font-black shrink-0">✓</span><span>' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
      if (b.tbm) body += '<div class="mt-2 card p-3"><p class="board-h mb-1.5">오늘 TBM 전달사항</p><ul class="space-y-1">' + b.tbm.map(function (p) {
        return '<li class="pt"><span class="text-sky-600 font-black shrink-0">›</span><span>' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
      if (b.loto) body += '<div class="mt-2 em-box"><p class="board-h mb-1">에너지 격리(LOTO)</p><ol class="list-decimal pl-4 space-y-0.5 text-[11.5px] text-orange-900">' + b.loto.map(function (p) {
        return '<li>' + esc(p) + '</li>';
      }).join('') + '</ol></div>';
      if (b.stop) body += '<div class="mt-2 case-box"><p class="board-h mb-1 text-rose-900">즉시 중지 기준</p><ul class="space-y-1">' + b.stop.map(function (p) {
        return '<li class="pt"><span class="text-rose-600 font-black shrink-0">!</span><span class="text-rose-900">' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
      if (b.restore) body += '<div class="mt-2 card p-3"><p class="board-h mb-1.5">원상복구</p><ul class="space-y-1">' + b.restore.map(function (p) {
        return '<li class="pt"><span class="text-emerald-600 font-black shrink-0">✓</span><span>' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
      if (b.handover) body += '<div class="mt-2 card p-3"><p class="board-h mb-1.5">인계 사항</p><ul class="space-y-1">' + b.handover.map(function (p) {
        return '<li class="pt"><span class="text-sky-600 font-black shrink-0">›</span><span>' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
    } else if (sl.kind === 'ppe') {
      if (b.lead) body += '<p class="text-[12px] text-slate-600 leading-relaxed mb-2">' + esc(b.lead) + '</p>';
      body += tbl(['보호구', '선정 기준', '점검'], (b.ppe || []).map(function (p) { return [p.n, p.s, p.c]; }));
      if (b.inst) body += '<div class="mt-3">' + tbl(['계측기', '용도', '점검'], b.inst.map(function (p) { return [p.n, p.u, p.c]; })) + '</div>';
      if (b.fit) body += '<div class="mt-3 em-box"><p class="board-h mb-1">착용·점검 원칙</p><ul class="space-y-0.5 text-[11.5px] text-orange-900">' + b.fit.map(function (p) { return '<li>· ' + esc(p) + '</li>'; }).join('') + '</ul></div>';
    } else if (sl.kind === 'case1') {
      body += caseBlock(b.case, true);
      if (b.controls) body += '<p class="board-h mt-3 mb-1.5">계층적 통제</p><div class="space-y-1">' + b.controls.map(function (c) {
        return '<div class="flex gap-2 items-start"><span class="chip shrink-0 bg-slate-100 text-slate-700 border border-slate-200">' + esc(c.lv) + '</span><span class="text-[11.5px] text-slate-700 leading-relaxed">' + esc(c.b) + '</span></div>';
      }).join('') + '</div>';
      if (b.note) body += '<p class="mt-2 text-[10.5px] text-slate-400 leading-relaxed">' + esc(b.note) + '</p>';
    } else if (sl.kind === 'case2') {
      body += caseBlock(b.case, true);
      if (b.near) body += '<div class="mt-3 card p-3 border-sky-200"><p class="text-[12px] font-black text-sky-900">아차사고 · ' + esc(b.near.t) + '</p><p class="text-[11.5px] text-slate-600 leading-relaxed mt-1">' + esc(b.near.o) + '</p><p class="text-[11.5px] font-bold text-sky-800 mt-1">' + esc(b.near.l) + '</p></div>';
      if (b.stop) body += '<div class="mt-2 em-box"><p class="text-[12px] font-black text-orange-900">작업중지권 · ' + esc(b.stop.t) + '</p><p class="text-[11.5px] text-orange-900 leading-relaxed mt-1">' + esc(b.stop.o) + '</p><p class="text-[11.5px] font-bold mt-1">' + esc(b.stop.l) + '</p></div>';
    } else if (sl.kind === 'practice') {
      if (b.lead) body += '<p class="text-[12px] text-slate-600 leading-relaxed mb-2">' + esc(b.lead) + '</p>';
      if (b.emerg) body += '<div class="em-box"><p class="board-h mb-1.5">비상조치 순서</p><ol class="list-decimal pl-4 space-y-1 text-[11.5px] text-orange-900">' + b.emerg.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ol></div>';
      if (b.report) body += '<div class="mt-2 card p-3"><p class="board-h mb-1.5">보고체계</p><ul class="space-y-1">' + b.report.map(function (p) {
        return '<li class="pt"><span class="text-sky-600 font-black shrink-0">›</span><span>' + esc(p) + '</span></li>';
      }).join('') + '</ul></div>';
      if (b.ox) body += '<p class="board-h mt-3 mb-1.5">실무 OX 판단</p><div class="space-y-2">' + b.ox.map(function (x, i) {
        return '<details class="card p-3"><summary class="text-[12px] font-bold text-navy-900 cursor-pointer">OX ' + (i + 1) + '. ' + esc(x.q) + '</summary>' +
          '<p class="mt-2 text-[12px] font-black ' + (x.a ? 'text-emerald-700' : 'text-rose-700') + '">정답 ' + (x.a ? 'O' : 'X') + '</p>' +
          '<p class="text-[11.5px] text-slate-600 leading-relaxed mt-0.5">' + esc(x.x) + '</p></details>';
      }).join('') + '</div>';
    } else if (sl.kind === 'quiz') {
      body += quizHtml(b);
    } else if (sl.kind === 'objectives') {
      body += '<div class="space-y-2">' + (b.goals || []).map(function (g, i) {
        return '<div class="goal"><b>' + (i + 1) + '</b><span class="text-[12.5px] leading-relaxed text-slate-700">' + esc(g) + '</span></div>';
      }).join('') + '</div>';
      body += '<div class="mt-3 space-y-2">' + (b.law || []).map(lawBox).join('') + '</div>';
    } else if (sl.kind === 'checklist') {
      body += tbl(['단계', '확인 항목', '불량·이상 시'], b.rows || []);
    }
    var hasNarr = !!(sl.narration && String(sl.narration).trim());
    var narr = '<div class="narr mt-3" id="narrBox"><div class="flex items-center justify-between gap-2"><p class="who">🎙️ 강사 해설</p>' +
      '<button id="narrTtsBtn" onclick="EDU.toggleTts()" class="chip bg-white/10 text-amber-200 border border-white/20">' + (state.tts.on ? '⏸ 음성 정지' : '🔊 음성 듣기') + '</button></div>' +
      (hasNarr ? '<p class="narr-body" id="narrText">' + esc(sl.narration) + '</p>'
        : '<p class="narr-body text-slate-400" id="narrText">이 슬라이드에는 강사 해설 음성이 없습니다. 화면의 확인 퀴즈를 풀어 주세요.</p>') + '</div>';
    return head + body + narr;
  }

  function quizHtml(b) {
    var qs = b.quiz || [];
    var passed = state.gate.quizPassed;
    var html = '<div class="space-y-3" id="quizWrap">';
    qs.forEach(function (q, qi) {
      var sel = state.quiz.answers[qi];
      var answered = sel != null;
      html += '<div class="card p-3.5"><p class="text-[13px] font-bold text-navy-900 mb-2">Q' + (qi + 1) + '. ' + esc(q.q) + '</p><div class="space-y-1.5">';
      (q.o || []).forEach(function (opt, oi) {
        var cls = 'opt';
        if (answered) { if (oi === q.a) cls += ' ok'; else if (oi === sel) cls += ' ng'; }
        html += '<button type="button" class="' + cls + '" ' + (answered || passed ? 'disabled' : '') + ' onclick="EDU.answer(' + qi + ',' + oi + ')"><span class="font-black shrink-0">' + '①②③④'.charAt(oi) + '</span><span>' + esc(opt) + '</span></button>';
      });
      html += '</div>';
      if (answered || passed) html += '<div class="mt-2 pl-2.5 py-1" style="border-left:3px solid #F59E0B"><p class="text-[11.5px] font-bold ' + (state.quiz.results[qi] || passed ? 'text-emerald-700' : 'text-rose-700') + '">' + (state.quiz.results[qi] || passed ? '정답입니다.' : '오답입니다. 정답은 ' + '①②③④'.charAt(q.a) + '입니다.') + '</p><p class="text-[11.5px] text-slate-600 leading-relaxed mt-0.5">' + esc(q.x) + '</p></div>';
      html += '</div>';
    });
    html += '</div>';
    if (!passed) {
      var ansCount = Object.keys(state.quiz.answers).length;
      html += '<div class="mt-3 flex items-center justify-between gap-2 flex-wrap"><span class="text-[11.5px] text-slate-500">' + ansCount + ' / ' + qs.length + '문항 응답 · ' + (b.pass_rule || '3문항 중 2문항 이상 정답') + '</span>' +
        '<button onclick="EDU.submitQuiz()" class="btn btn-dark" ' + (ansCount < qs.length ? 'disabled' : '') + '>채점하기</button></div>';
      html += state.quiz.submitted ? '<p class="mt-2 text-[11.5px] text-slate-500">합격 기준 미달입니다. 해설을 확인하고 다시 응시할 수 있습니다. <button onclick="EDU.retryQuiz()" class="font-bold text-amber-700 underline">다시 풀기</button></p>' : '';
    } else {
      html += '<div class="mt-3 rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-[12px] font-bold text-emerald-800">합격했습니다. 오른쪽 아래 ‘교시 완료’를 눌러 다음 교시로 진행하세요.</div>';
      html += '<button onclick="EDU.retryQuiz()" class="mt-2 text-[11.5px] font-bold text-slate-500 underline">해설 다시 보기</button>';
    }
    return html;
  }
  function answer(qi, oi) {
    if (state.quiz.answers[qi] != null) return;
    var q = quizSlide().board.quiz[qi];
    state.quiz.answers[qi] = oi;
    state.quiz.results[qi] = (oi === q.a);
    $('slideInner').innerHTML = slideHtml(seqModule().slides[state.slide], seqModule());
    bindScroll();
  }
  function submitQuiz() {
    var qs = quizSlide().board.quiz;
    var ok = 0; qs.forEach(function (q, i) { if (state.quiz.results[i]) ok++; });
    state.quiz.submitted = true;
    var need = qs.length <= 3 ? 2 : 3;
    if (ok >= need) {
      state.gate.quizPassed = true;
      $('slideInner').innerHTML = slideHtml(seqModule().slides[state.slide], seqModule());
      updateNav();
      toast('확인 퀴즈 합격 (' + ok + '/' + qs.length + ')', 'ok');
    } else {
      $('slideInner').innerHTML = slideHtml(seqModule().slides[state.slide], seqModule());
      toast('합격 기준 미달입니다. 해설을 확인하고 다시 풀어 주세요.', 'warn');
    }
  }
  function retryQuiz() {
    state.quiz = { answers: {}, results: {}, submitted: false };
    $('slideInner').innerHTML = slideHtml(seqModule().slides[state.slide], seqModule());
    bindScroll();
  }

  /* ---------------- TTS (iOS Safari 대응) ---------------- */
  var VOICES = [];
  function refreshVoices() {
    try { VOICES = window.speechSynthesis.getVoices() || []; } catch (e) { VOICES = []; }
    return VOICES;
  }
  function koVoice() {
    var vs = refreshVoices();
    for (var i = 0; i < vs.length; i++) if (/ko(-|_)?KR/i.test(vs[i].lang)) return vs[i];
    for (var j = 0; j < vs.length; j++) if (/^ko/i.test(vs[j].lang)) return vs[j];
    return null;
  }
  if (state.tts.supported) { try { window.speechSynthesis.onvoiceschanged = function () { refreshVoices(); }; } catch (e) { } }

  // 문장 단위 120자 이내 청크 — iOS Safari는 긴 문장이나 큐 일괄 투입에서 끊김·무음이 잦음
  function narrationChunks(txt) {
    var s = String(txt || '').replace(/\s+/g, ' ').trim();
    if (!s) return [];
    var parts = s.match(/[^.!?。]+[.!?。]?/g) || [s];
    var glued = [], buf = '';
    parts.forEach(function (p) {
      p = p.trim(); if (!p) return;
      if (!buf) { buf = p; return; }
      if ((buf + ' ' + p).length > 120) { glued.push(buf); buf = p; } else { buf += ' ' + p; }
    });
    if (buf) glued.push(buf);
    var out = [];
    glued.forEach(function (c) {
      while (c.length > 120) {
        var cut = c.lastIndexOf(' ', 120); if (cut < 40) cut = 120;
        out.push(c.slice(0, cut).trim()); c = c.slice(cut).trim();
      }
      if (c) out.push(c);
    });
    return out.filter(Boolean);
  }
  function ttsBlockedHint() { return '음성 재생이 차단됐거나 아이폰 무음(매너) 모드가 켜져 있을 수 있어요. 무음 모드를 해제한 뒤 🔊 음성을 다시 눌러 주세요.'; }

  function speakCurrent() {
    if (!state.tts.supported) { toast('이 브라우저는 음성 듣기를 지원하지 않습니다.', 'warn'); return; }
    var synth = window.speechSynthesis;
    var sl = seqModule() && seqModule().slides[state.slide];
    var chunks = narrationChunks((sl && sl.narration) || '');
    var box = $('narrBox');
    if (!chunks.length) {
      state.tts.on = false; updateTtsBtn();
      if (box) box.classList.remove('playing');
      toast('이 슬라이드에는 강사 해설 음성이 없습니다. 다음 슬라이드에서 🔊 음성을 눌러 주세요.', 'warn');
      return;
    }
    var playId = state.tts.playId = (state.tts.playId || 0) + 1;
    var busy = false;
    try { busy = !!(synth.speaking || synth.pending); } catch (e) { busy = false; }
    state.tts.on = true;
    if (box) box.classList.add('playing');
    updateTtsBtn();
    // 정지 상태에서는 cancel()을 부르지 않는다(iOS Safari가 같은 틱의 speak()를 취소함)
    if (busy) { try { synth.cancel(); } catch (e) { } }

    var v = koVoice();
    function finish() {
      if (playId !== state.tts.playId) return;
      state.tts.on = false;
      var b = $('narrBox'); if (b) b.classList.remove('playing');
      updateTtsBtn();
    }
    function speakAt(i) {
      if (playId !== state.tts.playId || !state.tts.on) { finish(); return; }
      if (i >= chunks.length) { finish(); return; }
      var u = new SpeechSynthesisUtterance(chunks[i]);
      u.lang = 'ko-KR'; u.rate = state.tts.rate; u.pitch = 1; u.volume = 1;
      if (v) u.voice = v;
      u.onstart = function () {
        if (playId !== state.tts.playId) return;
        var b = $('narrBox'); if (b) b.classList.add('playing');
      };
      u.onend = function () {
        if (playId !== state.tts.playId) return;
        speakAt(i + 1);                       // 다음 청크를 onend에서 순차 재생
      };
      u.onerror = function (ev) {
        if (playId !== state.tts.playId) return;
        var err = (ev && ev.error) || '';
        finish();
        if (err && err !== 'canceled' && err !== 'interrupted') toast(ttsBlockedHint(), 'warn');
      };
      try { synth.speak(u); } catch (e) { finish(); toast(ttsBlockedHint(), 'warn'); }
    }
    function begin() {
      if (playId !== state.tts.playId) return;
      var paused = false; try { paused = !!synth.paused; } catch (e) { }
      if (paused) { try { synth.resume(); } catch (e) { } }
      speakAt(0);
    }
    // 유휴 상태면 클릭 이벤트 안에서 동기적으로 첫 speak() (iOS 오디오 정책)
    if (busy) setTimeout(begin, 60); else begin();
  }
  function stopTts() {
    if (!state.tts.supported) return;
    state.tts.playId = (state.tts.playId || 0) + 1;   // 진행 중인 재생 체인 무효화
    try { window.speechSynthesis.cancel(); } catch (e) { }
    state.tts.on = false; updateTtsBtn();
    var box = $('narrBox'); if (box) box.classList.remove('playing');
  }
  function toggleTts() {
    if (!state.tts.supported) { toast('이 브라우저는 음성 듣기를 지원하지 않습니다.', 'warn'); return; }
    var speaking = false; try { speaking = !!(window.speechSynthesis.speaking || window.speechSynthesis.pending); } catch (e) { }
    if (state.tts.on || speaking) { stopTts(); return; }
    speakCurrent();
  }
  function cycleRate() {
    var rates = [1, 1.25, 1.5]; var i = rates.indexOf(state.tts.rate);
    state.tts.rate = rates[(i + 1) % rates.length];
    var b = $('btnRate'); if (b) b.textContent = state.tts.rate.toFixed(2).replace(/0$/, '') + 'x';
    if (state.tts.on) speakCurrent();
  }
  function updateTtsBtn() {
    var b = $('btnTts'); if (b) b.innerHTML = state.tts.on ? '⏸ 음성 정지' : '🔊 음성';
    var n = $('narrTtsBtn'); if (n) n.textContent = state.tts.on ? '⏸ 음성 정지' : '🔊 음성 듣기';
  }

  /* ---------------- 수료증 ---------------- */
  function openCert() {
    var c = state.course; if (!c || !isCourseComplete(c)) { toast('모든 교시를 이수해야 수료증을 발급할 수 있습니다.', 'warn'); return; }
    state.course = c; setHash('#/cert/' + c.id); renderCertIssue(c);
  }
  function renderCertIssue(c) {
    $('certPicker').classList.add('hidden'); $('certIssue').classList.remove('hidden');
    $('certPreviewBox').classList.add('hidden'); $('certPreview').innerHTML = '';
    $('certCourseBadge').textContent = c.title + (_isSpecial(c) ? ' · 특별교육 16시간' : ' · ' + c.hours + '시간');
    var keeps = state.store.certs.filter(function (x) { return x.courseId === c.id; });
    $('certIssueNote').innerHTML = keeps.length ? '이미 발급한 수료증이 ' + keeps.length + '건 있습니다. 이름을 바꿔 새로 발급할 수 있습니다. (최근 ' + esc(keeps[keeps.length - 1].no) + ')' : '모든 교시를 이수했습니다. 이름을 입력하면 수료증이 만들어집니다.';
    try { $('certName').value = localStorage.getItem('hsehub.edu.name') || ''; } catch (e) { }
    show('viewCert');
  }
  function issueCert() {
    var c = state.course, name = ($('certName').value || '').trim();
    if (!name) { toast('수료자 이름을 입력해 주세요.', 'warn'); $('certName').focus(); return; }
    if (name.length > 30) { toast('이름은 30자 이내로 입력해 주세요.', 'warn'); return; }
    try { localStorage.setItem('hsehub.edu.name', name); } catch (e) { }
    var code = _isSpecial(c) ? 'SP16' : (c.id === 'hire8' ? 'HR8' : 'SP2');
    var no = 'HSE-EDU-' + ymd() + '-' + code + '-' + Math.random().toString(36).slice(2, 8).toUpperCase();
    var rec = { no: no, courseId: c.id, name: name, hours: c.hours, legalHours: c.hours,
      doneHours: _isSpecial(c) ? '16시간 (공통 8 + 작업별 8)' : (c.hours + '시간'),
      issued: todayStr(), includesHire: _isSpecial(c),
      note: _isSpecial(c) ? '공통 8교시와 작업별 전문 8교시를 이수함. 특별교육 16시간 이수로 채용 시 안전보건교육을 실시한 것으로 인정(산업안전보건법 제29조③).' : '',
      at: new Date().toISOString() };
    state.certDraft = rec;
    state.store.certs.push({ no: rec.no, courseId: rec.courseId, name: rec.name, hours: rec.hours, doneHours: rec.doneHours, issued: rec.issued, note: rec.note, includesHire: rec.includesHire, at: rec.at });
    saveStore(); pushCertificate(rec);
    markEnrollmentComplete(c.id);
    $('certPreview').innerHTML = certHtml(rec, c);
    $('certPreviewBox').classList.remove('hidden');
    $('certIssueNote').textContent = '수료증이 생성되었습니다. 인쇄 또는 PDF 저장으로 보관하세요. 발급번호 ' + rec.no;
    $('certPreviewBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function certHtml(rec, c) {
    var sub = _isSpecial(c) ? '특별교육 · 별표 5 제1호라목 제' + c.no + '호' : (c.id === 'hire8' ? '채용 시 안전보건교육' : '단기간·간헐적 작업 특별교육');
    return '<div class="cert-sheet"><div class="cert-inner"><div class="cert-inner2">' +
      '<div style="display:flex;justify-content:space-between;align-items:flex-start"><div>' +
        '<p class="cert-kicker">HSE INSIGHT HUB · SAFETY EDUCATION</p>' +
        '<p class="cert-sub">산업안전보건법 제29조 · 시행규칙 제26조 및 별표 4·5</p></div>' +
        '<div class="cert-seal">HSE<br>EDU<br>CERT</div></div>' +
      '<div style="text-align:center;margin-top:22px"><p class="cert-title">수 료 증</p><p class="cert-sub">CERTIFICATE OF COMPLETION</p></div>' +
      '<div style="text-align:center;margin-top:24px"><p class="cert-name">' + esc(rec.name) + '</p></div>' +
      '<p style="text-align:center;font-size:13.5px;color:#334155;margin-top:18px">위 사람은 아래 안전보건교육 과정을 이수하였음을 증명합니다.</p>' +
      '<div style="margin-top:18px;border-top:1px solid #E2E8F0;border-bottom:1px solid #E2E8F0;padding:14px 4px">' +
        '<p style="text-align:center;font-size:11.5px;color:#B45309;font-weight:700;letter-spacing:.16em;margin-bottom:7px">교육 과정</p>' +
        '<p class="cert-course" style="text-align:center">' + esc(c.title) + '</p>' +
        '<p style="text-align:center;font-size:11.5px;color:#64748B;margin-top:5px">' + esc(sub) + '</p>' +
        '<table class="cert-meta" style="margin:14px auto 0;border-collapse:collapse">' +
          '<tr><td class="k">법정 교육시간</td><td>' + esc(String(rec.legalHours)) + '시간 이상</td><td class="k" style="padding-left:34px">이수 시간</td><td>' + esc(String(rec.doneHours)) + '</td></tr>' +
          '<tr><td class="k">교육 내용</td><td colspan="3">' + esc(_isSpecial(c) ? '공통 8교시 + 작업별 전문 8교시' : (c.id === 'special2' ? '단기간·간헐적 작업 특별교육 2교시' : '채용 시 안전보건교육 8교시')) + '</td></tr>' +
          (rec.includesHire ? '<tr><td class="k">포함 사항</td><td colspan="3" style="color:#065F46;font-weight:700">채용 시 안전보건교육 포함 (산안법 제29조③)</td></tr>' : '') +
        '</table></div>' +
      '<div style="display:flex;justify-content:space-between;align-items:flex-end;gap:28px;margin-top:auto;padding-top:14px">' +
        '<div><p class="cert-no">발급일 ' + esc(rec.issued) + '</p><p class="cert-no" style="margin-top:3px">발급번호 ' + esc(rec.no) + '</p></div>' +
        '<div style="text-align:center"><p style="font-size:12.5px;color:#334155;margin-bottom:5px">HSE Insight Hub 안전보건교육 LMS</p><p style="font-size:11px;color:#94A3B8">개인 학습 이수 확인용 · 회사 공식 증빙은 사내 절차로 발급</p></div>' +
      '</div></div></div></div>';
  }
  function printCert() {
    var rec = state.certDraft, c = findCourse(rec && rec.courseId), root = $('printRoot');
    if (!rec || !c || !root) { toast('먼저 수료증을 만들어 주세요.', 'warn'); return; }
    root.innerHTML = certHtml(rec, c);
    document.body.classList.add('print-cert');
    void root.offsetHeight;
    var ended = false, timer = null;
    function finish() { if (ended) return; ended = true; if (timer) clearTimeout(timer); document.body.classList.remove('print-cert'); window.removeEventListener('afterprint', finish); window.removeEventListener('focus', focusH); }
    function focusH() { setTimeout(function () { finish(); }, 400); }
    window.addEventListener('afterprint', finish); window.addEventListener('focus', focusH);
    timer = setTimeout(finish, 20000);
    try { window.print(); } catch (e) { finish(); toast('인쇄 창을 열지 못했습니다. 브라우저 메뉴의 인쇄를 이용해 주세요.', 'err'); }
  }
  function closeCertPreview() { $('certPreviewBox').classList.add('hidden'); $('certPreview').innerHTML = ''; }
  function showCerts() {
    state.course = null; setHash('#/certs');
    var list = state.store.certs.slice().reverse();
    $('certHistory').innerHTML = !list.length
      ? '<div class="card p-5 text-center"><p class="text-[13px] text-slate-500">아직 발급한 수료증이 없습니다.</p><button onclick="EDU.goCatalog()" class="mt-3 btn btn-dark">과정 둘러보기</button></div>'
      : list.map(function (r) {
        var cc = findCourse(r.courseId);
        return '<div class="card p-3.5 flex items-center gap-3"><div class="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">🏅</div>' +
          '<div class="min-w-0 flex-1"><p class="text-[13px] font-bold text-navy-900 truncate">' + esc(cc ? cc.short || cc.title : r.courseId) + ' · ' + esc(r.name || '') + '</p><p class="text-[11px] text-slate-500">' + esc(r.issued || '') + ' · ' + esc(r.no) + '</p></div>' +
          '<button onclick="EDU.reprint(\'' + esc(r.no) + '\')" class="btn btn-line shrink-0">다시 보기</button></div>';
      }).join('');
    $('certPicker').classList.remove('hidden'); $('certIssue').classList.add('hidden'); show('viewCert');
  }
  function reprint(no) {
    var r = null; state.store.certs.forEach(function (x) { if (x.no === no) r = x; }); if (!r) return;
    var c = findCourse(r.courseId); if (!c) return;
    state.course = c;
    state.certDraft = { no: r.no, courseId: r.courseId, name: r.name, hours: r.hours, legalHours: c.hours, doneHours: r.doneHours || (c.hours + '시간'), issued: r.issued, includesHire: !!r.includesHire, note: r.note || '' };
    renderCertIssue(c); $('certName').value = r.name;
    $('certPreview').innerHTML = certHtml(state.certDraft, c);
    $('certPreviewBox').classList.remove('hidden');
    $('certIssueNote').textContent = '발급된 수료증을 다시 표시합니다. 발급번호 ' + r.no;
  }
  function backFromCert() { if (state.course) { setHash('#/course/' + state.course.id); renderCourse(state.course.id); } else goCatalog(); }
  function goCatalog() { state.course = null; state.body = null; state.bodyId = null; state.seq = 0; stopTts(); setHash('#/catalog'); renderCatalog(); }

  /* ---------------- 교안 PPT (브라우저에서 .pptx 생성) ---------------- */
  var PPT_FONT = 'Malgun Gothic';
  var pptBusy = false;
  function pptSafe(s) {
    return String(s || 'course').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'course';
  }
  function courseLessonList(c) {
    if (c.cat === 'common') {
      return loadCommon().then(function (cm) {
        var body = cm[c.key] || cm.hire8;
        return {
          label: c.title,
          lessons: body.modules.map(function (m, i) { return { label: (m.title || ('제' + (i + 1) + '교시')), module: m }; })
        };
      });
    }
    return Promise.all([loadCourseBody(c), loadCommon()]).then(function (r) {
      var body = r[0], cm = r[1];
      var list = [];
      (cm.hire8.modules || []).forEach(function (m, i) { list.push({ label: '제' + (i + 1) + '교시 · 공통', module: m }); });
      (body.modules || []).forEach(function (m, i) { list.push({ label: m.title || ('제' + (i + 9) + '교시'), module: m }); });
      return { label: c.title, lessons: list };
    });
  }
  function pptBullets(b, kind) {
    var out = [];
    var push = function (t) { if (t) out.push(String(t)); };
    if (!b) return out;
    if (kind === 'orient') { (b.goals || []).forEach(push); }
    else if (kind === 'law') { out.push(b.lead || ''); (b.articles || []).forEach(function (a) { push(a.cite + ' — ' + (a.point || a.text || '')); }); }
    else if (kind === 'tech') { (b.criteria || []).forEach(function (c) { push(c.k + ': ' + c.v + ' (' + c.b + ')'); }); }
    else if (kind === 'scene') { (b.points || []).forEach(push); (b.components || []).forEach(function (c) { push(c.n + ' — ' + c.k); }); }
    else if (kind === 'mech1') { (b.items || []).forEach(function (x) { push(x.n + ': ' + x.body); push('기준: ' + x.threshold); }); }
    else if (kind === 'mech2') { (b.human || []).forEach(function (x) { push(x.f + ': ' + x.b); }); (b.env || []).forEach(function (x) { push(x.f + ': ' + x.b); }); }
    else if (kind === 'diagram') { (b.table ? b.table.rows : []).forEach(function (r) { push(r[0] + ': ' + r[1] + ' (' + r[2] + ')'); }); }
    else if (kind === 'pre' || kind === 'during' || kind === 'after') {
      (b.rows || []).forEach(function (r) { push(r[1] + ' — ' + r[2] + ' / 불량 시 ' + r[3]); });
      (b.rules || []).forEach(push);
      (b.tbm || []).forEach(function (t) { push('TBM: ' + t); });
    }
    else if (kind === 'ppe') { (b.ppe || []).forEach(function (p) { push(p.n + ': ' + p.s + ' / 점검 ' + p.c); }); (b.inst || []).forEach(function (p) { push('계측기 ' + p.n + ': ' + p.u); }); }
    else if (kind === 'case1' || kind === 'case2') {
      var c = b.case || {};
      out.push('상황: ' + (c.o || ''));
      out.push('직접 원인: ' + (c.c || ''));
      (c.why || []).forEach(function (w, i) { push('Why' + (i + 1) + ': ' + w); });
      out.push('교훈: ' + (c.l || ''));
      if (b.near) out.push('아차사고: ' + b.near.t);
      if (b.stop) out.push('작업중지권: ' + b.stop.t);
      (b.controls || []).forEach(function (x) { push(x.lv + ': ' + x.b); });
    }
    else if (kind === 'practice') { (b.emerg || []).forEach(push); (b.report || []).forEach(function (r) { push('보고: ' + r); }); (b.ox || []).forEach(function (x) { push('OX: ' + x.q + ' (정답 ' + (x.a ? 'O' : 'X') + ')'); }); }
    else if (kind === 'quiz') { (b.quiz || []).forEach(function (q, i) { push('Q' + (i + 1) + '. ' + q.q); }); }
    return out;
  }
  function pptTableFor(b, kind) {
    if (kind === 'diagram' && b.table) return b.table;
    if (kind === 'tech') return { head: ['항목', '기준·수치', '근거'], rows: (b.criteria || []).map(function (c) { return [c.k, c.v, c.b]; }) };
    if (kind === 'pre' || kind === 'during' || kind === 'after') return { head: ['단계', '확인 항목', '기준·방법', '불량·이상 시'], rows: (b.rows || []).slice(0, 5) };
    if (kind === 'ppe') return { head: ['보호구', '선정 기준', '점검'], rows: (b.ppe || []).map(function (p) { return [p.n, p.s, p.c]; }) };
    if (kind === 'scene' && b.components) return { head: ['설비·구역', '역할', '주요 위험'], rows: b.components.slice(0, 5).map(function (c) { return [c.n, c.r, c.k]; }) };
    return null;
  }
  function pptAddBase(slide, title, idx, total) {
    slide.background = { color: 'FFFFFF' };
    slide.addShape('rect', { x: 0, y: 0, w: 10, h: 0.72, fill: { color: '0F172A' }, line: { color: '0F172A' } });
    slide.addText(String(title || ''), { x: 0.35, y: 0.12, w: 8.4, h: 0.5, fontFace: PPT_FONT, fontSize: 17, bold: true, color: 'FFFFFF', valign: 'middle' });
    slide.addText(idx + ' / ' + total, { x: 8.85, y: 0.16, w: 0.9, h: 0.4, fontFace: PPT_FONT, fontSize: 9, color: 'FCD34D', align: 'right', valign: 'middle' });
    slide.addShape('rect', { x: 0, y: 5.42, w: 10, h: 0.2, fill: { color: 'F59E0B' }, line: { color: 'F59E0B' } });
  }
  function pptBuildDeck(info, c, lessonFilter) {
    if (!window.PptxGenJS) return Promise.reject(new Error('no-pptx'));
    var pptx = new window.PptxGenJS();
    pptx.layout = 'LAYOUT_16x9';
    pptx.author = 'HSE Insight Hub';
    pptx.company = 'HSE Insight Hub';
    pptx.subject = '안전보건교육 교안';
    pptx.title = info.label + ' 교안';
    var lessons = lessonFilter ? [lessonFilter] : info.lessons;
    var total = 1 + lessons.length * 16;
    var idx = 0;

    var cover = pptx.addSlide();
    cover.background = { color: '0F172A' };
    cover.addText('HSE INSIGHT HUB · SAFETY EDUCATION', { x: 0.6, y: 0.55, w: 8.8, h: 0.35, fontFace: PPT_FONT, fontSize: 10, color: 'F59E0B', charSpacing: 2 });
    cover.addText(info.label, { x: 0.6, y: 1.15, w: 8.8, h: 1.15, fontFace: PPT_FONT, fontSize: 30, bold: true, color: 'FFFFFF' });
    cover.addText('안전보건교육 교안', { x: 0.6, y: 2.25, w: 8.8, h: 0.45, fontFace: PPT_FONT, fontSize: 16, color: 'E2E8F0' });
    cover.addText('법정 교육시간 ' + (c.hours || 8) + '시간 · 교시당 15슬라이드 · 발표자 노트에 강사 해설 수록', { x: 0.6, y: 2.95, w: 8.8, h: 0.4, fontFace: PPT_FONT, fontSize: 11, color: 'CBD5E1' });
    cover.addText('근거: 산업안전보건법 제29조 · 시행규칙 제26조 및 별표 4·5', { x: 0.6, y: 3.45, w: 8.8, h: 0.35, fontFace: PPT_FONT, fontSize: 10, color: '94A3B8' });
    cover.addText('본 교안은 HSE Insight Hub 자체 온라인 안전보건교육 자료입니다. 법정 교육기관 지정·위탁 과정이 아니며, 회사 공식 이수 증빙은 사내 절차로 발급합니다.', { x: 0.6, y: 4.15, w: 8.8, h: 0.75, fontFace: PPT_FONT, fontSize: 9.5, color: 'CBD5E1', lineSpacingMultiple: 1.15 });
    cover.addText('생성일 ' + new Date().toISOString().slice(0, 10), { x: 0.6, y: 5.02, w: 4, h: 0.3, fontFace: PPT_FONT, fontSize: 9, color: '64748B' });
    cover.addNotes('교안 표지. 과정명·법정 교육시간·근거·자체 교육 고지를 확인한다.');

    lessons.forEach(function (L, li) {
      var m = L.module;
      var sec = pptx.addSlide();
      idx++;
      sec.background = { color: '0F172A' };
      sec.addText(L.label, { x: 0.6, y: 2.05, w: 8.8, h: 0.9, fontFace: PPT_FONT, fontSize: 26, bold: true, color: 'FFFFFF' });
      sec.addText('15슬라이드 · 약 50분', { x: 0.6, y: 3.0, w: 8.8, h: 0.4, fontFace: PPT_FONT, fontSize: 13, color: 'F59E0B' });
      sec.addNotes('교시 구분 슬라이드. 이 교시의 학습 목표와 순서를 안내한다.');
      (m.slides || []).forEach(function (sl, si) {
        idx++;
        var s = pptx.addSlide();
        pptAddBase(s, sl.title, idx, total);
        var bullets = pptBullets(sl.board || {}, sl.kind).slice(0, 9);
        var tb = pptTableFor(sl.board || {}, sl.kind);
        var y = 0.95;
        if (bullets.length) {
          s.addText(bullets.map(function (t) { return { text: t, options: { bullet: { code: '25AA' }, breakLine: true } }; }), {
            x: 0.45, y: y, w: (tb ? 4.7 : 9.1), h: (tb ? 4.2 : 4.1), fontFace: PPT_FONT, fontSize: 11.5,
            color: '334155', lineSpacingMultiple: 1.18, valign: 'top', fit: 'shrink'
          });
        }
        if (tb) {
          var rows = [tb.head.map(function (h) { return { text: h, options: { bold: true, fill: { color: 'F1F5F9' }, color: '0F172A' } }; })];
          tb.rows.slice(0, 6).forEach(function (r) { rows.push(r.map(function (c2) { return { text: String(c2) }; })); });
          s.addTable(rows, {
            x: 5.25, y: y, w: 4.35, fontFace: PPT_FONT, fontSize: 8.5, color: '334155',
            border: { type: 'solid', pt: 0.5, color: 'CBD5E1' }, valign: 'top',
            colW: tb.head.length === 4 ? [0.75, 1.35, 1.15, 1.1] : [1.1, 2.1, 1.15]
          });
        }
        s.addText('🎙️ ' + (sl.narration || ''), { x: 0.45, y: 4.72, w: 9.1, h: 0.6, fontFace: PPT_FONT, fontSize: 8, color: '64748B', italic: true, valign: 'top', fit: 'shrink' });
        s.addNotes((sl.narration || '') + '\n\n[보드 요약]\n' + bullets.join('\n'));
      });
    });
    var name = 'HSE-Hub_' + pptSafe(c.short || c.title) + (lessonFilter ? '_' + pptSafe(lessonFilter.label) : '_전체교안') + '.pptx';
    return pptx.writeFile({ fileName: name }).then(function () { return name; });
  }
  function pptRun(info, c, lessonFilter) {
    if (pptBusy) { toast('교안 PPT를 만드는 중입니다. 잠시만 기다려 주세요.', 'warn'); return; }
    if (!window.PptxGenJS) { toast('PPT 생성 도구를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.', 'err'); return; }
    pptBusy = true;
    toast(lessonFilter ? '현재 교시 교안 PPT를 만드는 중입니다…' : '전체 교안 PPT를 만드는 중입니다… (슬라이드가 많아 잠시 걸립니다)', 'ok');
    pptBuildDeck(info, c, lessonFilter).then(function (name) {
      pptBusy = false; toast('교안 PPT를 내려받았습니다: ' + name, 'ok');
    }).catch(function (e) {
      pptBusy = false;
      console.error('[edu] pptx', e);
      toast('PPT 생성에 실패했습니다. 잠시 후 다시 시도해 주세요.', 'err');
    });
  }
  function pptxAll() {
    var c = state.course; if (!c) return;
    courseLessonList(c).then(function (info) { pptRun(info, c, null); }).catch(function () { toast('과정 데이터를 불러오지 못했습니다.', 'err'); });
  }
  function pptxCurrent() {
    var c = state.course, m = seqModule(); if (!c || !m) return;
    var info = { label: c.title, lessons: [{ label: m.title, module: m }] };
    pptRun(info, c, { label: m.title, module: m });
  }


  /* ---------------- 설정 ---------------- */
  function openSettings() { $('settingsModal').classList.remove('hidden'); syncSettings(); }
  function closeSettings() { $('settingsModal').classList.add('hidden'); }
  function syncSettings() {
    document.querySelectorAll('input[name=mode]').forEach(function (r) { r.checked = (r.value === state.settings.mode); });
    if ($('dwellSelect')) $('dwellSelect').value = String(state.settings.dwell);
    var b = $('modeBadge'); if (b) b.textContent = state.settings.mode === 'strict' ? '엄격 모드' : '테스트/미리보기 모드';
  }
  function setMode(m) {
    state.settings.mode = m === 'preview' ? 'preview' : 'strict'; saveStore(); syncSettings();
    if (!$('viewPlayer').classList.contains('hidden')) { setupGate(); renderSlide(); }
    toast(state.settings.mode === 'strict' ? '엄격 모드로 전환했습니다.' : '테스트/미리보기 모드로 전환했습니다.', 'ok');
  }
  function setDwell(v) {
    state.settings.dwell = parseInt(v, 10) || 0; saveStore();
    if (!$('viewPlayer').classList.contains('hidden')) { setupGate(); renderSlide(); }
    var lab = { 0: '제한 없음', 60: '1분(빠른 확인)', 600: '10분', 1200: '20분', 1800: '30분', 3000: '50분(법정 1교시)' };
    toast('교시당 최소 학습 시간을 ' + (lab[state.settings.dwell] || (state.settings.dwell + '초')) + '(으)로 설정했습니다.', 'ok');
  }
  function resetProgress() {
    if (!confirm('이 브라우저에 저장된 학습 진도를 모두 지웁니다. 계속할까요?')) return;
    state.store = blankStore(); state.store.migrated = true; saveStore();
    closeSettings(); renderCatalog(); toast('진도를 초기화했습니다.', 'ok');
  }

  /* ---------------- 토스트 ---------------- */
  var toastTimer = null;
  function toast(msg, kind) {
    var el = $('eduToast');
    if (!el) { el = document.createElement('div'); el.id = 'eduToast'; el.className = 'fixed left-1/2 -translate-x-1/2 bottom-28 z-[80] max-w-[92vw] px-4 py-2.5 rounded-xl shadow-xl text-[12.5px] font-semibold text-white transition-opacity duration-200'; document.body.appendChild(el); }
    el.style.background = kind === 'ok' ? '#059669' : (kind === 'warn' ? '#D97706' : '#DC2626');
    el.textContent = msg; el.style.opacity = '1';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.style.opacity = '0'; }, 4200);
  }

  /* ---------------- 라우팅 ---------------- */
  function route() {
    var h = (location.hash || '').replace(/^#\/?/, ''); var p = h.split('/');
    if (!state.cat) return;
    if (p[0] === 'course' && findCourse(p[1])) { state.course = findCourse(p[1]); renderCourse(p[1]); return; }
    if (p[0] === 'learn' && findCourse(p[1])) {
      var c = findCourse(p[1]); state.course = c; state.seq = parseInt(p[2], 10) || 1;
      loadPlayerData(c).then(function () { setupGate(); renderSlide(); showPlayer(); }).catch(function () { goCatalog(); });
      return;
    }
    if (p[0] === 'cert' && findCourse(p[1])) { var cc = findCourse(p[1]); state.course = cc; if (isCourseComplete(cc)) { renderCertIssue(cc); return; } }
    if (p[0] === 'certs') { showCerts(); return; }
    renderCatalog();
  }

  /* ---------------- 시작 ---------------- */
  function boot() {
    state.store = loadStore();
    initSupabase();
    var search = $('searchBox');
    if (search) search.addEventListener('input', function () { filter.q = search.value.trim(); renderCatalog(); });
    document.addEventListener('keydown', function (e) {
      if ($('viewPlayer').classList.contains('hidden')) return;
      if (e.key === 'ArrowRight') nextSlide();
      if (e.key === 'ArrowLeft') prevSlide();
      if (e.key === 'Escape') closePlayer();
    });
    loadCatalog().then(function () { route(); syncSettings(); });
    window.addEventListener('hashchange', route);
    window.addEventListener('beforeunload', stopTts);
  }

  window.EDU = {
    openCourse: openCourse,
    openSeq: openSeq,
    goCatalog: goCatalog,
    setCat: function (id) { filter.cat = id; renderCatalog(); },
    nextSlide: nextSlide, prevSlide: prevSlide, goSlide: goSlide,
    answer: answer, submitQuiz: submitQuiz, retryQuiz: retryQuiz,
    toggleTts: toggleTts, cycleRate: cycleRate,
    openCert: openCert, issueCert: issueCert, printCert: printCert, closeCertPreview: closeCertPreview, showCerts: showCerts, reprint: reprint, backFromCert: backFromCert,
    closePlayer: closePlayer,
    openSettings: openSettings, closeSettings: closeSettings, setMode: setMode, setDwell: setDwell, resetProgress: resetProgress,
    jumpSlide: function (i) { goSlide(parseInt(i, 10) || 0); },
    pptxAll: pptxAll, pptxCurrent: pptxCurrent,
    state: state,
    _module: function(){ return seqModule(); },
    _complete: function(id){ var c=findCourse(id); return { id:id, found:!!c, modules:c?c.modules.length:0, job:jobDoneCount(c||{id:id,modules:[]}), credited:isCommonCredited(), complete:isCourseComplete(id), hireDone:isCourseComplete('hire8') }; },
    _debug: function () { return { seq: state.seq, slide: state.slide, gate: state.gate, quiz: state.quiz, store: state.store, settings: state.settings }; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
