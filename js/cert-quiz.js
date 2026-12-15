/* ============================================================
   HSE Insight Hub — 내 작업실 · 지도사 데일리 퀴즈 시험장 (js/cert-quiz.js)
   ------------------------------------------------------------
   · 로그인한 정회원의 내 작업실(#workspaceView) 안 「지도사 퀴즈」 탭에서만 동작한다.
     비로그인·준회원에게는 이 모듈이 아무것도 그리지 않고, 데이터도 받지 않는다.
   · 기본은 꺼짐(OFF) — 내 작업실 첫 화면 「맞춤 기능」의 스위치로 켠 사람에게만
     상단 「지도사 퀴즈」 탭이 나타난다(켜고 끈 값은 계정별 저장: localStorage 1차 +
     Supabase user_metadata.cert_quiz_on 보조 동기화).
   · 회차 데이터는 data/edu/cert_quiz.json (회차별 1차 객관식 3 + 2차 서술 1).
       - 회차 추가·검증: scripts/add_cert_quiz.py (add / check / list)
   · 푼 기록(선택한 보기·정답 여부·2차 작성 답안·모범답안 열람)은 이 브라우저에
     로그인 계정(user id)별로 저장한다(hsehub.certquiz.v1 → byUser[uid]).
     계정이 다르면 기록도 섞이지 않는다. 서버 동기화는 아직 하지 않는다.
   · 시험장 화면은 모두 이 파일이 그린다(index.html 은 빈 껍데기 #wsPanelQuiz 만 둔다).
   ============================================================ */
(function () {
  'use strict';

  var DATA_URL = 'data/edu/cert_quiz.json';
  var LS = 'hsehub.certquiz.v1';
  var PREF = 'hsehub.certquiz.pref.v1';   /* {v:1, byUser:{uid:{on:bool, at:ts}}} */
  var META_KEY = 'cert_quiz_on';         /* Supabase user_metadata 키 */
  var OPT_NO = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨'];

  var S = {
    data: null,        /* data/edu/cert_quiz.json */
    loading: false,
    err: '',
    roundId: '',       /* 지금 고른 회차 id */
    pending: {},       /* 채점 전에 고른 보기 {문제번호: 보기번호} */
    essayDraft: '',    /* 채점 전 임시 답안(입력 중) */
    confirmReset: false,
    bound: false,
    essayTimer: null
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function nl(s) { return esc(s).replace(/\n/g, '<br>'); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function num(n) { return Number(n || 0).toLocaleString('ko-KR'); }

  function allowed() {
    try { return !!(window.HU && typeof HU.wsAllowed === 'function' && HU.wsAllowed()); } catch (e) { return false; }
  }
  function uid() {
    try {
      var hb = window.HB;
      if (hb && typeof hb.session === 'function') {
        var s = hb.session();
        if (s && s.user && s.user.id) return String(s.user.id);
      }
    } catch (e) {}
    return 'local';
  }

  /* ---------- 기록 저장 (계정별) ---------- */
  function readStore() {
    var v = null;
    try { v = JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) { v = null; }
    if (!v || typeof v !== 'object' || !v.byUser) v = { v: 1, byUser: {} };
    return v;
  }
  function writeStore(v) {
    try { localStorage.setItem(LS, JSON.stringify(v)); return true; } catch (e) { return false; }
  }
  function userRec(v) {
    var k = uid();
    if (!v.byUser[k] || typeof v.byUser[k] !== 'object') v.byUser[k] = { rounds: {} };
    if (!v.byUser[k].rounds) v.byUser[k].rounds = {};
    return v.byUser[k];
  }
  function roundRec(id, create) {
    var v = readStore();
    var u = userRec(v);
    if (!u.rounds[id]) {
      if (!create) return null;
      u.rounds[id] = { mc: {}, essay: null, at: 0 };
      writeStore(v);
    }
    return u.rounds[id];
  }
  function saveMc(id, no, pick, ok) {
    var v = readStore();
    var u = userRec(v);
    if (!u.rounds[id]) u.rounds[id] = { mc: {}, essay: null, at: 0 };
    u.rounds[id].mc[String(no)] = { pick: pick, ok: !!ok, at: Date.now() };
    u.rounds[id].at = Date.now();
    writeStore(v);
    return u.rounds[id];
  }
  /* ---------- 켜기/끄기 (계정별 · 기본 OFF) ---------- */
  function prefAll() {
    var v = null;
    try { v = JSON.parse(localStorage.getItem(PREF) || 'null'); } catch (e) { v = null; }
    if (!v || typeof v !== 'object' || !v.byUser) v = { v: 1, byUser: {} };
    return v;
  }
  function metaFlag() {
    try {
      var hb = window.HB;
      if (!hb || typeof hb.session !== 'function') return null;
      var s = hb.session();
      var md = s && s.user && s.user.user_metadata;
      if (!md || typeof md !== 'object' || typeof md[META_KEY] === 'undefined') return null;
      return md[META_KEY] === true || md[META_KEY] === 'true';
    } catch (e) { return null; }
  }
  function enabled() {
    var v = prefAll();
    var p = v.byUser[uid()];
    if (p && typeof p.on === 'boolean') return p.on;
    return metaFlag() === true;
  }
  function syncMeta(on) {
    /* 실 로그인 세션(access_token)일 때만 — 계정 메타에 보조 저장. 실패는 조용히 넘긴다 */
    try {
      var hb = window.HB;
      if (!hb || typeof hb.client !== 'function' || typeof hb.session !== 'function') return;
      var s = hb.session();
      if (!s || !s.access_token || !s.user) return;
      var c = hb.client();
      if (!c || !c.auth || typeof c.auth.updateUser !== 'function') return;
      var data = {};
      data[META_KEY] = !!on;
      var p = c.auth.updateUser({ data: data });
      if (p && typeof p.then === 'function') p.then(function () {}, function () {});
    } catch (e) {}
  }
  function applyVisibility() {
    var on = enabled();
    var tabs = document.querySelectorAll('.uh-ws-tabs [data-ws-tab="quiz"]');
    Array.prototype.forEach.call(tabs, function (b) { b.hidden = !on; });
    var entries = document.querySelectorAll('[data-cq-entry]');
    Array.prototype.forEach.call(entries, function (e) { e.hidden = !on; });
    var panel = $('wsPanelQuiz');
    if (panel && !on) panel.hidden = true;
  }
  function refreshToggle() {
    var t = $('cqPrefToggle');
    if (!t) return;
    var on = enabled();
    t.checked = on;
    t.setAttribute('aria-checked', on ? 'true' : 'false');
    var note = $('cqPrefState');
    if (note) note.textContent = on ? '켜짐 — 상단에 「지도사 퀴즈」 탭이 있습니다' : '꺼짐 — 탭과 시험장이 숨겨져 있습니다';
  }
  function setEnabled(on) {
    var v = prefAll();
    v.byUser[uid()] = { on: !!on, at: Date.now() };
    try { localStorage.setItem(PREF, JSON.stringify(v)); } catch (e) {}
    syncMeta(on);
    applyVisibility();
    refreshToggle();
    if (on) {
      if (window.HSW && typeof HSW.setTab === 'function') { try { HSW.setTab('quiz'); } catch (e) {} }
    } else if (window.HSW && typeof HSW.tab === 'function' && HSW.tab() === 'quiz') {
      try { HSW.setTab('home'); } catch (e) {}
    }
  }

  function saveEssay(id, patch) {
    var v = readStore();
    var u = userRec(v);
    if (!u.rounds[id]) u.rounds[id] = { mc: {}, essay: null, at: 0 };
    var e = u.rounds[id].essay || { text: '', revealed: false, at: 0 };
    Object.keys(patch || {}).forEach(function (k) { e[k] = patch[k]; });
    e.at = Date.now();
    u.rounds[id].essay = e;
    u.rounds[id].at = Date.now();
    writeStore(v);
    return e;
  }

  /* ---------- 데이터 ---------- */
  function roundOf(id) {
    var rs = (S.data && S.data.rounds) || [];
    for (var i = 0; i < rs.length; i++) if (rs[i].id === id) return rs[i];
    return null;
  }
  function current() {
    var r = roundOf(S.roundId);
    if (r) return r;
    var rs = (S.data && S.data.rounds) || [];
    return rs[0] || null;
  }
  function ddayOf(dateStr) {
    if (!dateStr) return null;
    var d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d.getTime())) return null;
    var now = new Date();
    var t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((d - t0) / 86400000);
  }
  function dateKo(dateStr, wd) {
    if (!dateStr) return '';
    var p = String(dateStr).split('-');
    if (p.length !== 3) return dateStr;
    return p[0] + '.' + p[1] + '.' + p[2] + (wd ? '(' + wd + ')' : '');
  }

  function load(force) {
    if (S.data && !force) return Promise.resolve(S.data);
    if (S.loading) return Promise.resolve(S.data);
    S.loading = true;
    S.err = '';
    return fetch(DATA_URL, { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (j) {
        S.loading = false;
        if (!j || !Array.isArray(j.rounds) || !j.rounds.length) throw new Error('회차 데이터가 비어 있습니다');
        S.data = j;
        return j;
      })
      .catch(function (e) {
        S.loading = false;
        S.err = (e && e.message) || '데이터를 불러오지 못했습니다';
        S.data = null;
        return null;
      });
  }

  /* ---------- 화면 ---------- */
  function examLine() {
    var ex = (S.data && S.data.exam) || {};
    var d1 = ddayOf(ex.round1Date);
    var d2 = ddayOf(ex.round2Date);
    var bits = [];
    if (ex.title) bits.push(ex.title + (ex.major ? '(' + ex.major + ')' : ''));
    if (d1 != null) bits.push('1차 ' + dateKo(ex.round1Date) + ' D-' + d1);
    if (d2 != null) bits.push('2차 ' + dateKo(ex.round2Date) + ' D-' + d2);
    return bits.join(' · ');
  }

  function roundScore(r) {
    if (!r) return { done: 0, correct: 0, total: 0 };
    var rec = roundRec(r.id, false) || { mc: {}, essay: null };
    var total = (r.questions || []).length;
    var done = 0, correct = 0;
    (r.questions || []).forEach(function (q) {
      var a = rec.mc && rec.mc[String(q.no)];
      if (a) { done++; if (a.ok) correct++; }
    });
    return {
      done: done, correct: correct, total: total,
      essay: rec.essay || null,
      record: rec
    };
  }

  function overall() {
    var rs = (S.data && S.data.rounds) || [];
    var recV = readStore();
    var u = recV.byUser[uid()] || { rounds: {} };
    var answered = 0, correct = 0;
    rs.forEach(function (r) {
      (r.questions || []).forEach(function (q) {
        var a = u.rounds[r.id] && u.rounds[r.id].mc && u.rounds[r.id].mc[String(q.no)];
        if (a) { answered++; if (a.ok) correct++; }
      });
    });
    return {
      rounds: rs.length,
      answered: answered,
      correct: correct,
      pct: answered ? Math.round(correct / answered * 100) : 0
    };
  }

  function chipsHtml(cur) {
    var rs = (S.data && S.data.rounds) || [];
    return rs.map(function (r) {
      var on = r.id === cur.id;
      var sc = roundScore(r);
      var mark = sc.done && sc.done === sc.total ? ' ✓' : '';
      return '<button type="button" class="cq-chip' + (on ? ' is-on' : '') + '" data-cq-round="' + esc(r.id) + '"'
        + ' aria-pressed="' + (on ? 'true' : 'false') + '">'
        + '<b>D-' + esc(String(r.dday)) + '</b><span>' + esc(dateKo(r.date, r.weekday).slice(5)) + '</span>'
        + (sc.done ? '<i>' + sc.correct + '/' + sc.total + mark + '</i>' : '')
        + '</button>';
    }).join('');
  }

  function headCard(r) {
    var sc = roundScore(r);
    var all = overall();
    var state = !sc.done && !(sc.essay && sc.essay.text)
      ? '아직 안 풀었습니다'
      : (sc.done === sc.total ? '1차 ' + sc.correct + '/' + sc.total + ' 정답' : '1차 ' + sc.done + '/' + sc.total + ' 응답');
    if (sc.essay && sc.essay.text) state += ' · 2차 작성함';
    var html = '';
    html += '<div class="ws-card cq-head">';
    html += '<div class="ws-card-h"><h3>오늘의 회차</h3><span class="ws-hint">' + esc(examLine()) + '</span></div>';
    html += '<div class="cq-chips" role="group" aria-label="회차 선택">' + chipsHtml(r) + '</div>';
    html += '<p class="cq-roundline"><b>D-' + esc(String(r.dday)) + ' · ' + esc(dateKo(r.date, r.weekday)) + '</b>'
      + '<span class="cq-sub">' + esc(r.title || '') + '</span></p>';
    if (r.intro) html += '<p class="ws-sub">' + nl(r.intro) + '</p>';
    html += '<div class="cq-status">'
      + '<span class="cq-pill' + (sc.done && sc.done === sc.total ? ' ok' : '') + '">' + esc(state) + '</span>'
      + '<span class="cq-pill">최근 정답률 ' + all.pct + '% (' + all.correct + '/' + all.answered + ')</span>'
      + (sc.done || (sc.essay && sc.essay.text)
        ? '<button type="button" class="cq-link" data-cq-reset="' + esc(r.id) + '">이 회차 기록 지우고 다시 풀기</button>'
        : '')
      + '</div>';
    if (S.confirmReset) {
      html += '<div class="cq-confirm" role="alertdialog" aria-label="기록 지우기 확인">'
        + '<p><b>이 회차의 내 답안·채점 기록을 지웁니다.</b> 되돌릴 수 없습니다.</p>'
        + '<span class="cq-confirm-btns"><button type="button" class="cq-btn danger" data-cq-reset-yes="' + esc(r.id) + '">지우고 다시 풀기</button>'
        + '<button type="button" class="cq-btn" data-cq-reset-no>취소</button></span></div>';
    }
    html += '<p class="cq-note">기록은 이 브라우저에 내 계정 기준으로 저장됩니다. 다른 기기와는 아직 동기화되지 않습니다.</p>';
    html += '</div>';
    return html;
  }

  function detailHtml(q, a) {
    var html = '<div class="cq-answer" role="status">';
    html += '<p class="cq-verdict ' + (a.ok ? 'ok' : 'no') + '">'
      + (a.ok ? '정답입니다' : '오답입니다') + ' <span class="cq-verdict-ref">정답 ' + OPT_NO[q.answer - 1] + '</span>'
      + '<span class="cq-verdict-pick">내 답 ' + OPT_NO[a.pick - 1] + '</span></p>';
    if ((q.why || []).length) {
      html += '<div class="cq-sec"><b class="cq-sec-t">해설</b>' + (q.why || []).map(function (p) {
        return '<p class="cq-p">' + nl(p) + '</p>';
      }).join('') + '</div>';
    }
    if ((q.notes || []).length) {
      html += '<div class="cq-sec"><b class="cq-sec-t">지문별 확인</b><ul class="cq-list">' + (q.notes || []).map(function (p) {
        return '<li>' + nl(p) + '</li>';
      }).join('') + '</ul></div>';
    }
    if ((q.basis || []).length) {
      html += '<div class="cq-sec"><b class="cq-sec-t">근거 법령·문헌</b><ul class="cq-list basis">' + (q.basis || []).map(function (p) {
        return '<li>' + nl(p) + '</li>';
      }).join('') + '</ul></div>';
    }
    if ((q.tip || []).length) {
      html += '<div class="cq-sec tip"><b class="cq-sec-t">암기 팁</b><ul class="cq-list">' + (q.tip || []).map(function (p) {
        return '<li>' + nl(p) + '</li>';
      }).join('') + '</ul></div>';
    }
    if (q.trap) {
      html += '<div class="cq-sec trap"><b class="cq-sec-t">함정 포인트</b><p class="cq-p">' + nl(q.trap) + '</p></div>';
    }
    html += '</div>';
    return html;
  }

  function mcCard(q, rec) {
    var a = rec.mc && rec.mc[String(q.no)];
    var pick = a ? a.pick : (S.pending[String(q.no)] || 0);
    var html = '<div class="ws-card cq-q" id="cqQ' + esc(String(q.no)) + '">';
    html += '<div class="ws-card-h"><h3>문제 ' + esc(String(q.no)) + '</h3>'
      + '<span class="cq-tag">' + esc(q.part || '1차 공통') + ' · ' + esc(q.subject || '') + '</span>'
      + (a ? '<span class="cq-mark ' + (a.ok ? 'ok' : 'no') + '">' + (a.ok ? '정답' : '오답') + '</span>' : '')
      + '</div>';
    html += '<p class="cq-stem">' + nl(q.stem) + '</p>';
    if ((q.given || []).length) {
      html += '<ul class="cq-given">' + q.given.map(function (g) { return '<li>' + nl(g) + '</li>'; }).join('') + '</ul>';
    }
    html += '<div class="cq-opts" role="radiogroup" aria-label="문제 ' + esc(String(q.no)) + ' 보기">';
    (q.options || []).forEach(function (o, i) {
      var n = i + 1;
      var on = pick === n;
      var cls = 'cq-opt' + (on ? ' is-pick' : '');
      if (a) {
        if (n === q.answer) cls += ' is-answer';
        else if (n === a.pick) cls += ' is-wrong';
      }
      html += '<label class="' + cls + '">'
        + '<input type="radio" name="cq-q' + esc(String(q.no)) + '" value="' + n + '"'
        + (on ? ' checked' : '') + (a ? ' disabled' : '') + ' data-cq-pick="' + esc(String(q.no)) + '">'
        + '<span class="cq-opt-no" aria-hidden="true">' + OPT_NO[i] + '</span>'
        + '<span class="cq-opt-t">' + nl(o) + '</span></label>';
    });
    html += '</div>';
    if (!a) {
      html += '<div class="cq-actions"><button type="button" class="cq-btn primary" data-cq-submit="' + esc(String(q.no)) + '"'
        + (pick ? '' : ' disabled') + '>채점하기</button>'
        + '<span class="cq-hint">보기를 고른 뒤 채점하면 정답·해설·근거 법령이 열립니다.</span></div>';
    } else {
      html += detailHtml(q, a);
    }
    html += '</div>';
    return html;
  }

  function essayCard(r, rec) {
    var e = r.essay;
    if (!e) return '';
    var saved = rec.essay || { text: '', revealed: false };
    var text = saved.text || S.essayDraft || '';
    var html = '<div class="ws-card cq-q cq-essay" id="cqQ' + esc(String(e.no)) + '">';
    html += '<div class="ws-card-h"><h3>문제 ' + esc(String(e.no)) + '</h3>'
      + '<span class="cq-tag">' + esc(e.part || '2차 전공') + ' · ' + esc(e.subject || '') + ' · ' + esc(String(e.points)) + '점</span>'
      + '<span class="cq-mark' + (saved.text ? ' ok' : '') + '">' + (saved.text ? '작성함' : '미작성') + '</span></div>';
    html += '<p class="cq-stem">' + nl(e.stem) + '</p>';
    if ((e.items || []).length) {
      html += '<ul class="cq-items">' + e.items.map(function (it) {
        return '<li><b>' + esc(it.label) + '</b>'
          + (it.points ? '<span class="cq-pt">[' + esc(String(it.points)) + '점]</span>' : '')
          + '<span>' + nl(it.text) + '</span></li>';
      }).join('') + '</ul>';
    }
    html += '<label class="cq-lbl" for="cqEssayText">내 답안 쓰기</label>'
      + '<textarea id="cqEssayText" class="cq-textarea" rows="10" placeholder="답안을 직접 써 보세요. 입력하는 대로 이 브라우저에 자동 저장됩니다."'
      + ' data-cq-essay="' + esc(r.id) + '">' + esc(text) + '</textarea>'
      + '<p class="cq-count"><span id="cqEssayCount">' + text.length + '</span>자 · 자동 저장</p>';
    html += '<div class="cq-actions">'
      + '<button type="button" class="cq-btn" data-cq-essay-toggle="' + esc(r.id) + '" aria-expanded="' + (saved.revealed ? 'true' : 'false') + '" aria-controls="cqModel">'
      + (saved.revealed ? '모범답안·채점 포인트 접기' : '모범답안·채점 포인트 보기') + '</button>'
      + '<span class="cq-hint">먼저 직접 쓴 뒤 펼쳐서 대조해 보세요.</span></div>';
    html += '<div id="cqModel"' + (saved.revealed ? '' : ' hidden') + '>';
    html += '<div class="cq-sec"><b class="cq-sec-t">모범답안</b>';
    (e.model || []).forEach(function (m) {
      html += '<p class="cq-model-h">' + esc(m.label || '') + '</p><ul class="cq-list model">'
        + (m.lines || []).map(function (l) { return '<li>' + nl(l) + '</li>'; }).join('') + '</ul>';
    });
    html += '</div>';
    if ((e.grading || []).length) {
      html += '<div class="cq-sec tip"><b class="cq-sec-t">채점 포인트</b><ul class="cq-list">'
        + e.grading.map(function (g) { return '<li>' + nl(g) + '</li>'; }).join('') + '</ul></div>';
    }
    if ((e.keywords || []).length) {
      html += '<div class="cq-sec"><b class="cq-sec-t">답안에 담아야 할 키워드</b><div class="cq-kws">'
        + e.keywords.map(function (k) { return '<span class="cq-kw">' + esc(k) + '</span>'; }).join('') + '</div></div>';
    }
    html += '</div>';
    html += '</div>';
    return html;
  }

  function wrongCard() {
    var rs = (S.data && S.data.rounds) || [];
    var v = readStore();
    var u = v.byUser[uid()] || { rounds: {} };
    var rows = [];
    rs.forEach(function (r) {
      (r.questions || []).forEach(function (q) {
        var a = u.rounds[r.id] && u.rounds[r.id].mc && u.rounds[r.id].mc[String(q.no)];
        if (a && !a.ok) rows.push({ r: r, q: q, a: a });
      });
    });
    var html = '<div class="ws-card cq-wrong">';
    html += '<div class="ws-card-h"><h3>오답 노트</h3><span class="ws-hint">' + (rows.length ? rows.length + '문항' : '기록 없음') + '</span></div>';
    if (!rows.length) {
      html += '<p class="ws-sub">아직 틀린 문제가 없습니다. 회차를 풀면 틀린 문제만 여기에 모입니다.</p>';
    } else {
      html += '<div class="ws-rows">' + rows.map(function (x) {
        return '<div class="ws-row">'
          + '<div class="ws-row-main"><span class="ws-row-tag amber">D-' + esc(String(x.r.dday)) + '</span>'
          + '<span class="cq-wrong-t">문제 ' + esc(String(x.q.no)) + ' · ' + esc(x.q.subject || '') + '</span>'
          + '<span class="ws-row-sub">내 답 ' + OPT_NO[x.a.pick - 1] + ' → 정답 ' + OPT_NO[x.q.answer - 1] + '</span></div>'
          + '<span class="ws-row-acts"><button type="button" class="ws-row-act" data-cq-round="' + esc(x.r.id) + '">그 회차 열기</button></span>'
          + '</div>';
      }).join('') + '</div>';
    }
    html += '</div>';
    return html;
  }

  function paint() {
    var root = $('cqRoot');
    if (!root) return;
    if (!allowed() || !enabled()) { root.innerHTML = ''; return; }
    if (S.err) {
      root.innerHTML = '<div class="ws-empty"><p><b>퀴즈를 불러오지 못했습니다</b></p><p>' + esc(S.err) + '</p>'
        + '<button type="button" class="cq-btn" data-cq-reload>다시 시도</button></div>';
      return;
    }
    if (!S.data) {
      root.innerHTML = '<div class="ws-empty"><p>회차를 불러오는 중…</p></div>';
      return;
    }
    var r = current();
    if (!r) {
      root.innerHTML = '<div class="ws-empty"><p><b>아직 등록된 회차가 없습니다</b></p>'
        + '<p>scripts/add_cert_quiz.py 로 회차를 추가하면 이 화면에 나타납니다.</p></div>';
      return;
    }
    var rec = roundRec(r.id, false) || { mc: {}, essay: null };
    var html = headCard(r);
    (r.questions || []).forEach(function (q) { html += mcCard(q, rec); });
    html += essayCard(r, rec);
    html += wrongCard();
    root.innerHTML = html;
  }

  function render() {
    var root = $('cqRoot');
    if (!root) return;
    applyVisibility();
    refreshToggle();
    if (!allowed() || !enabled()) { root.innerHTML = ''; return; }
    bind();
    if (S.data) { paint(); return; }
    if (S.loading) return;
    paint();
    load().then(function () {
      if (!allowed()) return;
      if (S.data && !roundOf(S.roundId)) {
        var first = S.data.rounds[0];
        S.roundId = first ? first.id : '';
      }
      paint();
    });
  }

  /* ---------- 이벤트 ---------- */
  function bind() {
    if (S.bound) return;
    var root = $('cqRoot');
    if (!root) return;
    S.bound = true;

    root.addEventListener('change', function (ev) {
      var inp = ev.target;
      if (!inp || !inp.getAttribute || !inp.getAttribute('data-cq-pick')) return;
      var no = inp.getAttribute('data-cq-pick');
      S.pending[no] = Number(inp.value);
      var btn = root.querySelector('[data-cq-submit="' + no + '"]');
      if (btn) btn.disabled = false;
      var card = $('cqQ' + no);
      if (card) {
        Array.prototype.forEach.call(card.querySelectorAll('.cq-opt'), function (el) {
          el.classList.toggle('is-pick', el.contains(inp) || (el.querySelector('input') === inp));
        });
      }
    });

    root.addEventListener('input', function (ev) {
      var ta = ev.target;
      if (!ta || ta.id !== 'cqEssayText') return;
      var cnt = $('cqEssayCount');
      if (cnt) cnt.textContent = String(ta.value.length);
      var id = ta.getAttribute('data-cq-essay');
      S.essayDraft = ta.value;
      if (S.essayTimer) clearTimeout(S.essayTimer);
      S.essayTimer = setTimeout(function () {
        saveEssay(id, { text: ta.value });
        var mark = document.querySelector('.cq-essay .cq-mark');
        if (mark) {
          mark.textContent = ta.value ? '작성함' : '미작성';
          mark.classList.toggle('ok', !!ta.value);
        }
      }, 600);
    });

    root.addEventListener('click', function (ev) {
      var t = ev.target.closest ? ev.target : null;
      if (!t) return;
      var sub = t.closest('[data-cq-submit]');
      if (sub) {
        ev.preventDefault();
        var no = sub.getAttribute('data-cq-submit');
        var r = current();
        var q = null;
        (r.questions || []).forEach(function (x) { if (String(x.no) === String(no)) q = x; });
        var pick = S.pending[String(no)];
        if (!q || !pick) return;
        saveMc(r.id, q.no, pick, pick === q.answer);
        delete S.pending[String(no)];
        paint();
        var card = $('cqQ' + no);
        if (card) { try { card.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) {} }
        return;
      }
      var tg = t.closest('[data-cq-essay-toggle]');
      if (tg) {
        ev.preventDefault();
        var id = tg.getAttribute('data-cq-essay-toggle');
        var cur = roundRec(id, false) || { essay: null };
        var on = !(cur.essay && cur.essay.revealed);
        var ta = $('cqEssayText');
        if (ta) { saveEssay(id, { text: ta.value }); S.essayDraft = ta.value; }
        saveEssay(id, { revealed: on });
        tg.setAttribute('aria-expanded', on ? 'true' : 'false');
        tg.textContent = on ? '모범답안·채점 포인트 접기' : '모범답안·채점 포인트 보기';
        var box = $('cqModel');
        if (box) box.hidden = !on;
        return;
      }
      var rd = t.closest('[data-cq-round]');
      if (rd) {
        ev.preventDefault();
        var nid = rd.getAttribute('data-cq-round');
        if (nid === S.roundId) return;
        S.roundId = nid;
        S.pending = {};
        S.essayDraft = '';
        S.confirmReset = false;
        paint();
        try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) {}
        return;
      }
      var rs = t.closest('[data-cq-reset]');
      if (rs) { ev.preventDefault(); S.confirmReset = true; paint(); return; }
      var noBtn = t.closest('[data-cq-reset-no]');
      if (noBtn) { ev.preventDefault(); S.confirmReset = false; paint(); return; }
      var yes = t.closest('[data-cq-reset-yes]');
      if (yes) {
        ev.preventDefault();
        var rid = yes.getAttribute('data-cq-reset-yes');
        var v = readStore();
        var u = userRec(v);
        delete u.rounds[rid];
        writeStore(v);
        S.confirmReset = false;
        paint();
        return;
      }
      var rl = t.closest('[data-cq-reload]');
      if (rl) {
        ev.preventDefault();
        S.err = '';
        S.data = null;
        load(true).then(function () { paint(); });
        return;
      }
    });
  }

  /* ---------- 맞춤 기능 스위치 ---------- */
  function bindToggle() {
    var t = $('cqPrefToggle');
    if (!t || t.getAttribute('data-cq-bound') === '1') return;
    t.setAttribute('data-cq-bound', '1');
    t.addEventListener('change', function () { setEnabled(!!t.checked); });
    applyVisibility();
    refreshToggle();
  }
  function boot() {
    bindToggle();
    /* 로그인·등급이 확인되면 그 계정의 설정으로 다시 칠한다 */
    document.addEventListener('hse:role', function () {
      applyVisibility();
      refreshToggle();
      if (S.data && allowed() && enabled()) paint();
    });
  }

  window.HSCQ = {
    render: render,
    enabled: enabled,
    setEnabled: setEnabled,
    applyVisibility: applyVisibility,
    refreshToggle: refreshToggle,
    reload: function () { S.data = null; S.err = ''; render(); },
    round: function () { return S.roundId; },
    info: function () {
      var r = current();
      var sc = roundScore(r);
      return {
        loaded: !!S.data,
        rounds: ((S.data && S.data.rounds) || []).map(function (x) { return x.id; }),
        round: r ? r.id : '',
        done: sc.done, correct: sc.correct, total: sc.total,
        essay: !!(sc.essay && sc.essay.text),
        revealed: !!(sc.essay && sc.essay.revealed)
      };
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
