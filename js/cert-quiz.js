/* ============================================================
   HSE Insight Hub — 내 작업실 · 자격시험 시험장 (js/cert-quiz.js)
   ------------------------------------------------------------
   구조:  내 작업실 > 「자격시험」 탭 > 「산업안전지도사」(화공안전) 시험장
     · 탭은 원하는 사람만 켜서 본다 — 내 작업실 첫 화면 「맞춤 기능」의
       스위치로 켠 사람에게만 보인다(기본 OFF). 켜고 끈 값은 계정별 저장
       (localStorage 1차 + Supabase user_metadata.cert_quiz_on 보조).
     · 자격시험은 EXAMS 목록으로 늘린다. 지금은 산업안전지도사(화공안전) 하나가
       열려 있고, 다른 자격시험은 같은 선택기에 '준비 중'으로 붙는다.
   시험장 흐름(한 화면에서 끊기지 않게):
     ① 회차 선택(D-95·D-96 …) → ② 1차 객관식 보기를 직접 클릭
     → ③ 2차 서술 답안을 직접 입력 → ④ 「채점하기」 한 번
     → ⑤ 점수·정오답·문제별 해설·근거 법령·모범답안 비교·2차 자가 채점·오답 노트
   · 회차 데이터: data/edu/cert_quiz.json (회차별 1차 3 + 2차 1)
       - 회차 추가·검증: scripts/add_cert_quiz.py (add / check / list)
   · 기록은 이 브라우저에 로그인 계정(user id)별로 저장한다
     (hsehub.certquiz.v1 → byUser[uid].rounds[회차id] = {picks, mc, essay, gradedAt}).
     계정이 다르면 기록도 섞이지 않는다. 서버 동기화는 아직 하지 않는다.
   · 비로그인·준회원에게는 이 모듈이 아무것도 그리지 않고 데이터도 받지 않는다.
   ============================================================ */
(function () {
  'use strict';

  var DATA_URL = 'data/edu/cert_quiz.json';
  var LS = 'hsehub.certquiz.v1';
  var PREF = 'hsehub.certquiz.pref.v1';   /* {v:1, byUser:{uid:{on:bool, at:ts}}} */
  var META_KEY = 'cert_quiz_on';         /* Supabase user_metadata 키 */
  var OPT_NO = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨'];

  /* 자격시험 목록 — 새 시험은 여기에 한 줄 추가하고 같은 모양의 JSON 을 둔다. */
  var EXAMS = [
    {
      id: 'isi-chem', title: '산업안전지도사', major: '화공안전', status: 'open',
      sub: '1차 객관식 + 2차 서술형', data: DATA_URL
    }
  ];

  var S = {
    data: null,        /* 지금 고른 자격시험의 회차 데이터 */
    examId: 'isi-chem',
    loading: false,
    err: '',
    roundId: '',       /* 지금 고른 회차 id */
    pending: {},       /* 채점 전에 고른 보기 {문제번호: 보기번호} (기록과 함께 저장) */
    essayTimer: null,
    confirmReset: false,
    notice: '',
    bound: false
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function nl(s) { return esc(s).replace(/\n/g, '<br>'); }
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
  function examOf(id) {
    for (var i = 0; i < EXAMS.length; i++) if (EXAMS[i].id === id) return EXAMS[i];
    return EXAMS[0];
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
  function blankRound() { return { picks: {}, mc: {}, essay: null, gradedAt: 0, at: 0 }; }
  /* 회차 기록 읽기 — 없으면 빈 기록(저장은 하지 않는다) */
  function roundRec(id) {
    var v = readStore();
    var r = (v.byUser[uid()] || {}).rounds ? v.byUser[uid()].rounds[id] : null;
    if (!r) return blankRound();
    if (!r.picks) r.picks = {};
    if (!r.mc) r.mc = {};
    if (typeof r.gradedAt !== 'number') r.gradedAt = 0;
    return r;
  }
  /* 회차 기록 고치기 — fn(record) 로 바꾼 뒤 저장한다 */
  function patchRound(id, fn) {
    var v = readStore();
    var u = userRec(v);
    var r = u.rounds[id] || blankRound();
    if (!r.picks) r.picks = {};
    if (!r.mc) r.mc = {};
    fn(r);
    r.at = Date.now();
    u.rounds[id] = r;
    writeStore(v);
    return r;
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
    var tabs = document.querySelectorAll('.uh-ws-tabs [data-ws-tab="cert"]');
    Array.prototype.forEach.call(tabs, function (b) { b.hidden = !on; });
    var entries = document.querySelectorAll('[data-cq-entry]');
    Array.prototype.forEach.call(entries, function (e) { e.hidden = !on; });
    var panel = $('wsPanelCert');
    if (panel && !on) panel.hidden = true;
  }
  function refreshToggle() {
    var t = $('cqPrefToggle');
    if (!t) return;
    var on = enabled();
    t.checked = on;
    t.setAttribute('aria-checked', on ? 'true' : 'false');
    var note = $('cqPrefState');
    if (note) note.textContent = (window.HSECS && window.HSECS.certBlocked)
      ? '준비 중 — 개편이 끝나면 켤 수 있습니다'
      : (on ? '켜짐 — 상단에 「자격시험」 탭이 있습니다' : '꺼짐 — 탭과 시험장이 숨겨져 있습니다');
  }
  function setEnabled(on) {
    var v = prefAll();
    v.byUser[uid()] = { on: !!on, at: Date.now() };
    try { localStorage.setItem(PREF, JSON.stringify(v)); } catch (e) {}
    syncMeta(on);
    applyVisibility();
    refreshToggle();
    if (on) {
      if (window.HSW && typeof HSW.setTab === 'function') { try { HSW.setTab('cert'); } catch (e) {} }
    } else if (window.HSW && typeof HSW.tab === 'function' && HSW.tab() === 'cert') {
      try { HSW.setTab('home'); } catch (e) {}
    }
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
    var url = examOf(S.examId).data || DATA_URL;
    return fetch(url, { cache: 'no-cache' })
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

  /* ---------- 점수 ---------- */
  function scoreOf(r, rec) {
    var qs = (r && r.questions) || [];
    var mc = rec.mc || {};
    var answered = 0, correct = 0;
    qs.forEach(function (q) {
      var a = mc[String(q.no)];
      if (a) { answered++; if (a.ok) correct++; }
    });
    var picks = 0;
    (qs || []).forEach(function (q) { if (rec.picks && rec.picks[String(q.no)]) picks++; });
    var essay = rec.essay || null;
    var pts = 0, max = 0;
    (((r && r.essay) || {}).items || []).forEach(function (it, i) {
      max += Number(it.points || 0);
      if (essay && essay.checks && essay.checks[String(i)]) pts += Number(it.points || 0);
    });
    return {
      graded: !!rec.gradedAt, answered: answered, correct: correct, total: qs.length,
      picks: picks, pct: qs.length ? Math.round(correct / qs.length * 100) : 0,
      essay: essay, pts: pts, max: max
    };
  }

  function overall() {
    var rs = (S.data && S.data.rounds) || [];
    var v = readStore();
    var u = v.byUser[uid()] || { rounds: {} };
    var answered = 0, correct = 0;
    rs.forEach(function (r) {
      (r.questions || []).forEach(function (q) {
        var a = u.rounds[r.id] && u.rounds[r.id].mc && u.rounds[r.id].mc[String(q.no)];
        if (a) { answered++; if (a.ok) correct++; }
      });
    });
    return {
      rounds: rs.length, answered: answered, correct: correct,
      pct: answered ? Math.round(correct / answered * 100) : 0
    };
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

  /* 시험 선택기 — 자격시험 안에서 산업안전지도사를 고른다(다른 시험은 여기에 추가) */
  function examPickerHtml() {
    var cur = examOf(S.examId);
    var btns = EXAMS.map(function (e) {
      var on = e.id === cur.id;
      return '<button type="button" class="cq-exam' + (on ? ' is-on' : '') + '" role="tab" aria-selected="'
        + (on ? 'true' : 'false') + '" data-cq-exam="' + esc(e.id) + '">'
        + '<b>' + esc(e.title) + '</b>'
        + '<span>' + esc((e.major ? e.major + ' · ' : '') + e.sub) + '</span></button>';
    }).join('');
    return '<div class="ws-card cq-exam-card">'
      + '<div class="ws-card-h"><h3>시험 선택</h3><span class="ws-hint">내 화면에서만 켜 둔 시험장</span></div>'
      + '<div class="cq-exams" role="tablist" aria-label="자격시험 선택">' + btns
      + '<span class="cq-exam soon" aria-disabled="true"><b>다른 자격시험</b><span>준비 중 · 같은 틀에 추가</span></span>'
      + '</div></div>';
  }

  function headCard(r) {
    var sc = scoreOf(r, roundRec(r.id));
    var all = overall();
    var state;
    if (sc.graded) state = '1차 ' + sc.correct + '/' + sc.total + ' 정답' + (sc.essay && sc.essay.text ? ' · 2차 채점함' : '');
    else if (sc.picks) state = '채점 전 — 1차 ' + sc.picks + '/' + sc.total + ' 응답';
    else state = '아직 안 풀었습니다';
    var html = '';
    html += '<div class="ws-card cq-head">';
    html += '<div class="ws-card-h"><h3>오늘의 회차</h3></div>';
    html += '<p class="cq-examline">' + esc(examLine()) + '</p>';
    html += '<div class="cq-chips" role="group" aria-label="회차 선택">' + chipsHtml(r) + '</div>';
    html += '<p class="cq-roundline"><b>D-' + esc(String(r.dday)) + ' · ' + esc(dateKo(r.date, r.weekday)) + '</b>'
      + '<span class="cq-roundtitle">' + esc(r.title || '') + '</span></p>';
    if (r.intro) html += '<p class="ws-sub">' + nl(r.intro) + '</p>';
    html += '<div class="cq-status">'
      + '<span class="cq-pill' + (sc.graded && sc.correct === sc.total ? ' ok' : '') + '">' + esc(state) + '</span>'
      + '<span class="cq-pill">최근 정답률 ' + all.pct + '% (' + all.correct + '/' + all.answered + ')</span>'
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

  function chipsHtml(cur) {
    var rs = (S.data && S.data.rounds) || [];
    return rs.map(function (r) {
      var on = r.id === cur.id;
      var sc = scoreOf(r, roundRec(r.id));
      var mark = sc.graded ? ' ✓' : '';
      return '<button type="button" class="cq-chip' + (on ? ' is-on' : '') + '" data-cq-round="' + esc(r.id) + '"'
        + ' aria-pressed="' + (on ? 'true' : 'false') + '">'
        + '<b>D-' + esc(String(r.dday)) + '</b>'
        + (sc.graded ? '<i>' + sc.correct + '/' + sc.total + mark + '</i>' : '')
        + '</button>';
    }).join('');
  }

  /* 채점 결과 요약 — 점수·정오답·문항 이동·다시 풀기 */
  function resultHtml(r) {
    var rec = roundRec(r.id);
    var sc = scoreOf(r, rec);
    if (!sc.graded) return '';
    var rows = ((r.questions || [])).map(function (q, i) {
      var a = (rec.mc || {})[String(q.no)];
      var cls = a ? (a.ok ? 'ok' : 'no') : 'none';
      var label = a ? (a.ok ? '정답' : '오답') : '미응답';
      var pick = a ? ('내 답 ' + OPT_NO[a.pick - 1]) : '고르지 않음';
      return '<button type="button" class="cq-res-row ' + cls + '" data-cq-jump="cqQ' + esc(String(q.no)) + '">'
        + '<span class="cq-res-no">' + (i + 1) + '</span>'
        + '<span class="cq-res-t">' + esc(q.subject || ('문제 ' + q.no)) + '</span>'
        + '<span class="cq-res-sub">' + esc(pick) + '</span>'
        + '<span class="cq-res-s">' + esc(label) + '</span></button>';
    }).join('');
    var note = (S.data && S.data.exam && S.data.exam.note) || '';
    return '<div class="ws-card cq-result" id="cqResult" tabindex="-1">'
      + '<div class="ws-card-h"><h3>채점 결과</h3><span class="ws-hint">1차 3문항 + 2차 1문항</span></div>'
      + '<div class="cq-score">'
      + '<span class="cq-score-box"><b>' + sc.correct + '<i> / ' + sc.total + '</i></b><span>1차 정답</span></span>'
      + '<span class="cq-score-box"><b>' + sc.pct + '<i>%</i></b><span>1차 정답률</span></span>'
      + (r.essay ? '<span class="cq-score-box"><b>' + sc.pts + '<i> / ' + sc.max + '</i></b><span>2차 자가 채점</span></span>' : '')
      + '</div>'
      + '<div class="cq-res">' + rows + '</div>'
      + '<p class="cq-note">연습 채점입니다' + (note ? ' — 실제 시험 기준(' + esc(note) + ')과 다릅니다' : '') + '. '
      + '틀린 문제는 아래 <b>오답 노트</b>에 모입니다.</p>'
      + '<div class="cq-actions">'
      + '<button type="button" class="cq-btn" data-cq-jump="cqWrong">오답 노트 보기</button>'
      + '<button type="button" class="cq-btn" data-cq-reset="' + esc(r.id) + '">기록 지우고 다시 풀기</button>'
      + '</div></div>';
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
    var a = (rec.mc || {})[String(q.no)];
    var pick = a ? a.pick : ((rec.picks || {})[String(q.no)] || 0);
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
    if (a) html += detailHtml(q, a);
    else html += '<p class="cq-hint">보기를 고른 뒤 아래 「채점하기」를 누르면 정답·해설·근거 법령이 함께 열립니다.</p>';
    html += '</div>';
    return html;
  }

  function modelHtml(e) {
    var html = '';
    (e.model || []).forEach(function (m) {
      html += '<p class="cq-model-h">' + esc(m.label || '') + '</p><ul class="cq-list model">'
        + (m.lines || []).map(function (l) { return '<li>' + nl(l) + '</li>'; }).join('') + '</ul>';
    });
    return html;
  }

  function essayCard(r, rec) {
    var e = r.essay;
    if (!e) return '';
    var saved = rec.essay || { text: '', checks: {} };
    var checks = saved.checks || {};
    var graded = !!rec.gradedAt;
    var html = '<div class="ws-card cq-q cq-essay" id="cqQ' + esc(String(e.no)) + '">';
    html += '<div class="ws-card-h"><h3>문제 ' + esc(String(e.no)) + '</h3>'
      + '<span class="cq-tag">' + esc(e.part || '2차 전공') + ' · ' + esc(e.subject || '') + ' · ' + esc(String(e.points)) + '점</span>'
      + '<span class="cq-mark' + (saved.text ? ' ok' : '') + '">' + (saved.text ? (graded ? '채점함' : '작성함') : '미작성') + '</span></div>';
    html += '<p class="cq-stem">' + nl(e.stem) + '</p>';
    if ((e.items || []).length) {
      html += '<ul class="cq-items">' + e.items.map(function (it) {
        return '<li><b>' + esc(it.label) + '</b>'
          + (it.points ? '<span class="cq-pt">[' + esc(String(it.points)) + '점]</span>' : '')
          + '<span>' + nl(it.text) + '</span></li>';
      }).join('') + '</ul>';
    }
    if (!graded) {
      html += '<label class="cq-lbl" for="cqEssayText">내 답안 쓰기</label>'
        + '<textarea id="cqEssayText" class="cq-textarea" rows="10" placeholder="답안을 직접 써 보세요. 입력하는 대로 이 브라우저에 자동 저장됩니다."'
        + ' data-cq-essay="' + esc(r.id) + '">' + esc(saved.text || '') + '</textarea>'
        + '<p class="cq-count"><span id="cqEssayCount">' + (saved.text || '').length + '</span>자 · 자동 저장</p>'
        + '<p class="cq-hint">채점하기를 누르면 내 답안 옆에 모범답안과 채점 포인트가 함께 열립니다.</p>';
    } else {
      html += '<div class="cq-compare">'
        + '<div class="cq-answer-box"><b class="cq-sec-t">내 답안</b>'
        + (saved.text ? '<p class="cq-answer-t">' + nl(saved.text) + '</p>' : '<p class="cq-answer-t empty">작성한 답안이 없습니다.</p>')
        + '</div>'
        + '<div class="cq-answer-box model"><b class="cq-sec-t">모범답안</b>' + modelHtml(e) + '</div>'
        + '</div>';
      if ((e.items || []).length) {
        html += '<div class="cq-sec"><b class="cq-sec-t">채점 포인트 자가 채점 — 내 답안에 담긴 항목을 체크하세요</b>'
          + '<div class="cq-self">' + e.items.map(function (it, i) {
            return '<label class="cq-self-row">'
              + '<input type="checkbox" data-cq-check="' + i + '" data-cq-check-round="' + esc(r.id) + '"'
              + (checks[String(i)] ? ' checked' : '') + '>'
              + '<span class="cq-self-t"><b>' + esc(it.label) + '</b> ' + nl(it.text) + '</span>'
              + '<i class="cq-self-pt">' + esc(String(it.points || 0)) + '점</i></label>';
          }).join('') + '</div></div>';
      }
      if ((e.grading || []).length) {
        html += '<div class="cq-sec tip"><b class="cq-sec-t">채점 포인트</b><ul class="cq-list">'
          + e.grading.map(function (g) { return '<li>' + nl(g) + '</li>'; }).join('') + '</ul></div>';
      }
      if ((e.keywords || []).length) {
        html += '<div class="cq-sec"><b class="cq-sec-t">답안에 담아야 할 키워드</b><div class="cq-kws">'
          + e.keywords.map(function (k) { return '<span class="cq-kw">' + esc(k) + '</span>'; }).join('') + '</div></div>';
      }
    }
    html += '</div>';
    return html;
  }

  /* 채점하기 한 번 — 1차 보기 + 2차 답안을 한꺼번에 채점한다 */
  function submitBar(r, rec) {
    var qs = r.questions || [];
    var answered = 0;
    qs.forEach(function (q) { if ((rec.picks || {})[String(q.no)]) answered++; });
    var essayLen = ((rec.essay && rec.essay.text) || '').length;
    if (rec.gradedAt) {
      var sc = scoreOf(r, rec);
      return '<div class="cq-submit done" id="cqSubmitBar">'
        + '<span class="cq-submit-state">✓ 채점했습니다 — 1차 ' + sc.correct + '/' + sc.total + ' 정답'
        + (essayLen ? ' · 2차 답안 ' + num(essayLen) + '자' : '') + '</span>'
        + '<span class="cq-submit-btns"><button type="button" class="cq-btn primary" data-cq-jump="cqResult">결과 보기</button>'
        + '<button type="button" class="cq-btn" data-cq-jump="cqWrong">오답 노트</button></span>'
        + '<span class="cq-hint">답안을 고치려면 「기록 지우고 다시 풀기」로 이 회차를 비운 뒤 새로 푸세요.</span></div>';
    }
    return '<div class="cq-submit" id="cqSubmitBar">'
      + '<span class="cq-submit-count">응답 <b>' + answered + '</b>/' + qs.length
      + (r.essay ? ' · 2차 답안 ' + num(essayLen) + '자' : '') + '</span>'
      + '<button type="button" class="cq-btn primary" data-cq-grade="' + esc(r.id) + '">채점하기</button>'
      + (S.notice ? '<span class="cq-notice">' + esc(S.notice) + '</span>' : '')
      + '<span class="cq-hint">1차 보기를 고르고 2차 답안을 쓴 뒤 누르면 점수·정오답·해설·모범답안 비교가 한 번에 열립니다.</span>'
      + '</div>';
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
    var html = '<div class="ws-card cq-wrong" id="cqWrong">';
    html += '<div class="ws-card-h"><h3>오답 노트</h3><span class="ws-hint">' + (rows.length ? rows.length + '문항' : '기록 없음') + '</span></div>';
    if (!rows.length) {
      html += '<p class="ws-sub">아직 틀린 문제가 없습니다. 회차를 풀면 틀린 문제만 여기에 모입니다.</p>';
    } else {
      html += '<div class="ws-rows">' + rows.map(function (x) {
        return '<div class="ws-row">'
          + '<div class="ws-row-main"><span class="ws-row-tag amber">D-' + esc(String(x.r.dday)) + '</span>'
          + '<span class="cq-wrong-t">문제 ' + esc(String(x.q.no)) + ' · ' + esc(x.q.subject || '') + '</span>'
          + '<span class="ws-row-sub">내 답 ' + OPT_NO[x.a.pick - 1] + ' → 정답 ' + OPT_NO[x.q.answer - 1] + '</span></div>'
          + '<span class="ws-row-acts"><button type="button" class="ws-row-act" data-cq-review="' + esc(x.r.id) + ':' + esc(String(x.q.no)) + '">해설 보기</button></span>'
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
      root.innerHTML = '<div class="ws-empty"><p><b>시험장을 불러오지 못했습니다</b></p><p>' + esc(S.err) + '</p>'
        + '<button type="button" class="cq-btn" data-cq-reload>다시 시도</button></div>';
      return;
    }
    if (!S.data) {
      root.innerHTML = examPickerHtml() + '<div class="ws-empty"><p>회차를 불러오는 중…</p></div>';
      return;
    }
    var r = current();
    if (!r) {
      root.innerHTML = examPickerHtml() + '<div class="ws-empty"><p><b>아직 등록된 회차가 없습니다</b></p>'
        + '<p>scripts/add_cert_quiz.py 로 회차를 추가하면 이 화면에 나타납니다.</p></div>';
      return;
    }
    var rec = roundRec(r.id);
    var html = examPickerHtml();
    html += headCard(r);
    html += resultHtml(r);
    (r.questions || []).forEach(function (q) { html += mcCard(q, rec); });
    html += essayCard(r, rec);
    html += submitBar(r, rec);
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

  function jump(id) {
    var el = id ? document.getElementById(id) : null;
    if (!el) return;
    try { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) {}
    if (el.focus) { try { el.focus({ preventScroll: true }); } catch (e) {} }
  }

  /* ---------- 이벤트 ---------- */
  function bind() {
    if (S.bound) return;
    var root = $('cqRoot');
    if (!root) return;
    S.bound = true;

    root.addEventListener('change', function (ev) {
      var inp = ev.target;
      var chk = inp && inp.getAttribute && inp.getAttribute('data-cq-check');
      if (chk != null && chk !== '') {
        var rid0 = inp.getAttribute('data-cq-check-round') || S.roundId;
        var idx = String(chk);
        patchRound(rid0, function (r) {
          if (!r.essay) r.essay = { text: '', checks: {} };
          if (!r.essay.checks) r.essay.checks = {};
          if (inp.checked) r.essay.checks[idx] = true; else delete r.essay.checks[idx];
        });
        paint();
        return;
      }
      var pick = inp && inp.getAttribute && inp.getAttribute('data-cq-pick');
      if (!pick) return;
      var no = String(pick);
      var val = Number(inp.value);
      S.pending[no] = val;
      S.notice = '';
      patchRound(S.roundId, function (r) { r.picks[no] = val; });
      var card = $('cqQ' + no);
      if (card) {
        Array.prototype.forEach.call(card.querySelectorAll('.cq-opt'), function (el) {
          el.classList.toggle('is-pick', el.querySelector('input') === inp);
        });
      }
      var cnt = root.querySelector('.cq-submit-count b');
      if (cnt) {
        var rec = roundRec(S.roundId);
        var answered = 0;
        ((current() || {}).questions || []).forEach(function (q) { if ((rec.picks || {})[String(q.no)]) answered++; });
        cnt.textContent = String(answered);
      }
    });

    root.addEventListener('input', function (ev) {
      var ta = ev.target;
      if (!ta || ta.id !== 'cqEssayText') return;
      var cnt = $('cqEssayCount');
      if (cnt) cnt.textContent = String(ta.value.length);
      var id = ta.getAttribute('data-cq-essay');
      if (S.essayTimer) clearTimeout(S.essayTimer);
      S.essayTimer = setTimeout(function () {
        patchRound(id, function (r) {
          if (!r.essay) r.essay = { text: '', checks: {} };
          r.essay.text = ta.value;
        });
        var bar = root.querySelector('.cq-submit-count');
        if (bar && r0Essay()) bar.innerHTML = '응답 <b>' + answeredCount() + '</b>/' + (((current() || {}).questions) || []).length + ' · 2차 답안 ' + num(ta.value.length) + '자';
      }, 500);
    });

    root.addEventListener('click', function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      var grade = t.closest('[data-cq-grade]');
      if (grade) {
        ev.preventDefault();
        doGrade(grade.getAttribute('data-cq-grade'));
        return;
      }
      var jmp = t.closest('[data-cq-jump]');
      if (jmp) { ev.preventDefault(); jump(jmp.getAttribute('data-cq-jump')); return; }
      var rev = t.closest('[data-cq-review]');
      if (rev) {
        ev.preventDefault();
        var pair = String(rev.getAttribute('data-cq-review')).split(':');
        if (pair[0] !== S.roundId) { S.roundId = pair[0]; S.confirmReset = false; paint(); }
        setTimeout(function () { jump('cqQ' + pair[1]); }, 60);
        return;
      }
      var ex = t.closest('[data-cq-exam]');
      if (ex) {
        ev.preventDefault();
        var eid = ex.getAttribute('data-cq-exam');
        if (eid === S.examId) return;
        S.examId = eid; S.data = null; S.roundId = ''; S.confirmReset = false;
        render();
        return;
      }
      var rd = t.closest('[data-cq-round]');
      if (rd) {
        ev.preventDefault();
        var nid = rd.getAttribute('data-cq-round');
        if (nid === S.roundId) return;
        S.roundId = nid;
        S.pending = {};
        S.confirmReset = false;
        S.notice = '';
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
        S.pending = {};
        S.confirmReset = false;
        S.notice = '';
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

  function answeredCount() {
    var rec = roundRec(S.roundId);
    var n = 0;
    ((current() || {}).questions || []).forEach(function (q) { if ((rec.picks || {})[String(q.no)]) n++; });
    return n;
  }
  function r0Essay() {
    var r = current();
    return !!(r && r.essay);
  }

  /* 채점 — 1차는 고른 보기로 정오답, 2차는 작성한 답안을 그대로 저장하고 자가 채점을 연다 */
  function doGrade(id) {
    var r = roundOf(id) || current();
    if (!r) return;
    var rec = roundRec(id);
    var picks = {};
    Object.keys(rec.picks || {}).forEach(function (k) { picks[k] = rec.picks[k]; });
    Object.keys(S.pending || {}).forEach(function (k) { picks[k] = S.pending[k]; });
    var ta = $('cqEssayText');
    var anyPick = Object.keys(picks).length > 0;
    var essayLen = ta ? ta.value.length : ((rec.essay && rec.essay.text) || '').length;
    if (!anyPick && !essayLen) {
      S.notice = '먼저 1차 보기를 고르거나 2차 답안을 써 주세요.';
      paint();
      return;
    }
    S.notice = '';
    patchRound(id, function (x) {
      x.picks = picks;
      x.mc = {};
      (r.questions || []).forEach(function (q) {
        var pick = picks[String(q.no)];
        if (pick) x.mc[String(q.no)] = { pick: pick, ok: pick === q.answer, at: Date.now() };
      });
      if (!x.essay) x.essay = { text: '', checks: {} };
      if (ta) x.essay.text = ta.value;
      if (!x.essay.checks) x.essay.checks = {};
      x.gradedAt = Date.now();
    });
    S.pending = {};
    paint();
    setTimeout(function () { jump('cqResult'); }, 60);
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
    exam: function () { return S.examId; },
    round: function () { return S.roundId; },
    info: function () {
      var r = current();
      var rec = r ? roundRec(r.id) : blankRound();
      var sc = r ? scoreOf(r, rec) : { graded: false, answered: 0, correct: 0, total: 0, picks: 0, essay: null, pts: 0, max: 0 };
      return {
        exam: S.examId,
        loaded: !!S.data,
        rounds: ((S.data && S.data.rounds) || []).map(function (x) { return x.id; }),
        round: r ? r.id : '',
        graded: sc.graded,
        answered: sc.answered,
        correct: sc.correct,
        total: sc.total,
        picks: sc.picks,
        essay: !!(sc.essay && sc.essay.text),
        essayPts: sc.pts,
        essayMax: sc.max
      };
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
