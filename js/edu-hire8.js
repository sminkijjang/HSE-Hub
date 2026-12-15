/* ============================================================
   HSE Insight Hub — 채용 시 안전보건교육 1~8교시 플레이어 v2
   ------------------------------------------------------------
   · 데이터: data/edu/hire8/index.json + l1..l8.json (강의 원고는 content/hire8/*.txt)
   · 음성: assets/audio/hire8/l{N}/{f|m}-{nn}.mp3 — 슬라이드 전체를 한 호흡으로 합성한 실제 파일.
     문장 시작 시각은 합성 단어 경계(WordBoundary)를 잰 값이다(글자 수 추정 없음).
   · 화면과 음성은 1:1 — 큐(data-cue)는 나레이션 문장과 같은 순서·같은 내용만 갖는다.
   · PC: 시네마 창(작게/보통/크게 + 모서리 드래그) · 전체화면 · 목차 서랍(기본 접힘)
   · 모바일: PC와 레이아웃 분리(세로 16.5px, 가로는 목차 없이 전체 폭)
   ============================================================ */
(function () {
  'use strict';
  var DATA = 'data/edu/hire8/';
  var ASSET_V = '20261216-h8v2';
  var IDX = null, LESSON = null, SLIDES = [];
  var SIZES = { sm: [1120, 700], md: [1360, 820], lg: [1680, 1000] };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function vurl(u) { return u + (u.indexOf('?') < 0 ? '?' : '&') + 'v=' + ASSET_V; }

  var state = {
    open: false, lessonNo: 1, idx: 0, playing: false, paused: false, rate: 1, voice: 0,
    auto: true, chunks: [], chunk: 0, completed: {}, finished: false, quizSel: {}, quizDone: false,
    quizPass: false, quizPassed: false, quizScore: 0, heard: false, raf: null, lastPct: -1, autoTimer: null, toastTimer: null,
    heardMax: 0, lessonDone: false
  };
  var RATES = [1, 1.25, 1.5, 1.75];

  /* ---------------- 데이터 ---------------- */
  function loadIndex() {
    if (IDX) return Promise.resolve(IDX);
    return fetch(DATA + 'index.json', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('hire8 index ' + r.status);
      return r.json();
    }).then(function (j) { IDX = j; return j; });
  }
  function loadLesson(no) {
    if (LESSON && LESSON.lesson.no === no) return Promise.resolve(LESSON);
    return fetch(DATA + 'l' + no + '.json?' + ASSET_V, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('hire8 lesson ' + r.status);
      return r.json();
    }).then(function (j) { LESSON = j; return j; });
  }

  /* ---------------- 무대 크기 · 비율 스케일링 ----------------
     --u 하나로 글자·여백·도해·표·버튼이 함께 커지고 작아진다.
     내용이 틀보다 길면 .h8-in 을 통째로 줄여( --fit ) 잘림을 만들지 않는다. */
  function stageBox() {
    var st = $('h8Stage');
    return { w: st.clientWidth, h: st.clientHeight };
  }
  function isPortraitPhone() {
    return window.matchMedia('(max-width:640px) and (orientation:portrait)').matches;
  }
  var fitTimer = null;
  function fitSoon() {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(applyScale, 60);
  }
  function watchContent(slide) {
    if (window.ResizeObserver) {
      if (state.ro) state.ro.disconnect();
      var target = slide.querySelector('.h8-in');
      if (target) {
        state.ro = new ResizeObserver(function () { fitSoon(); });
        state.ro.observe(target);
      }
    }
    slide.querySelectorAll('img').forEach(function (img) {
      if (!img.complete) img.addEventListener('load', fitSoon, { once: true });
      img.addEventListener('error', fitSoon, { once: true });
    });
  }
  function overflows(slide) {
    var cs = getComputedStyle(slide);
    var box = slide.getBoundingClientRect();
    var limit = box.bottom - (parseFloat(cs.paddingBottom) || 0) + 0.5;
    if (slide.scrollHeight > slide.clientHeight + 1) return true;
    var worst = 0;
    var nodes = slide.querySelectorAll('*');
    for (var i = 0; i < nodes.length; i++) {
      var b = nodes[i].getBoundingClientRect().bottom;
      if (b > worst) worst = b;
    }
    return worst > limit;
  }
  function applyScale() {
    var st = $('h8Stage'); if (!st) return;
    var b = stageBox();
    var base = Math.min(b.w / 1280, b.h / 720);
    base = Math.max(0.72, Math.min(2.2, base));
    var slide = $('h8Slide');
    var sl0 = SLIDES[state.idx] || {};
    var scrollKinds = ['quiz', 'practice'];
    var forceScroll = scrollKinds.indexOf(sl0.kind) >= 0 || isPortraitPhone() || window.matchMedia('(max-width:1020px)').matches;
    st.classList.toggle('scrolly', forceScroll);
    slide.style.height = forceScroll ? 'auto' : '';
    slide.style.position = forceScroll ? 'relative' : '';
    var inner = slide.querySelector('.h8-in');
    if (inner) { inner.style.transform = 'none'; inner.style.width = '100%'; }
    /* PPT처럼 한 틀에 맞춘다: 내용이 넘치면 --u 를 낮춰 글자·도해·표·버튼을 같은 비율로 함께 줄인다. */
    var u = base;
    st.style.setProperty('--u', u.toFixed(4));
    if (!forceScroll && slide.clientHeight > 0) {
      var guard = 0;
      while (overflows(slide) && u > 0.58 && guard++ < 40) {
        u = Math.max(0.58, u - 0.02);
        st.style.setProperty('--u', u.toFixed(4));
      }
    }
    slide.setAttribute('data-fit', (u / base).toFixed(2));
  }

  /* ---------------- 슬라이드 렌더 ---------------- */
  function cueCardsInner(sl) {
    return (sl.cues || []).map(function (c, i) {
      return '<div class="h8-cue" data-cue="' + i + '"><span class="n">' + (i + 1) + '</span>'
        + '<div><b>' + esc(c[0]) + '</b><p>' + esc(c[1]) + '</p></div></div>';
    }).join('');
  }
  function cueCards(sl) {
    if (!sl.cues || !sl.cues.length) return '';
    var w = sl.cues.length > 4 ? ' wide' : '';
    return '<div class="h8-cues' + w + '">' + sl.cues.map(function (c, i) {
      return '<div class="h8-cue" data-cue="' + i + '"><span class="n">' + (i + 1) + '</span>'
        + '<div><b>' + esc(c[0]) + '</b><p>' + esc(c[1]) + '</p></div></div>';
    }).join('') + '</div>';
  }
  function visualHtml(v) {
    if (!v) return '';
    var type = v.type || 'steps';
    var items = (v.items || []).map(function (it, i) {
      return '<div class="item' + (it.cue != null ? '" data-focus="' + it.cue + '"' : '') + '">'
        + '<i>' + (it.n || i + 1) + '</i><div><b>' + esc(it.label) + '</b>'
        + (it.desc ? '<span>' + esc(it.desc) + '</span>' : '')
        + '<span class="now">지금 설명 중</span></div></div>';
    }).join('');
    return '<div class="h8-vis" data-type="' + esc(type) + '">'
      + (v.title ? '<h4>' + esc(v.title) + '</h4>' : '')
      + '<div class="items">' + items + '</div>'
      + (v.note ? '<p class="note">' + esc(v.note) + '</p>' : '')
      + '</div>';
  }
  function tableHtml(t) {
    if (!t) return '';
    var h = '<table class="h8-table"><thead><tr>' + t.head.map(function (x) { return '<th>' + esc(x) + '</th>'; }).join('') + '</tr></thead><tbody>';
    h += t.rows.map(function (r) {
      return '<tr' + (r.cue != null ? ' data-cue="' + r.cue + '"' : '') + '>'
        + r.cells.map(function (c, i) { return '<td class="' + (i === 0 ? 'k' : '') + '">' + esc(c) + '</td>'; }).join('')
        + '</tr>';
    }).join('');
    return h + '</tbody></table>';
  }
  function photoHtml(p) {
    if (!p) return '';
    return '<figure class="h8-photo"><img src="' + vurl(p.src) + '" alt="' + esc(p.alt) + '" loading="lazy">'
      + '<figcaption><span class="tag">' + esc(p.tag || '교육용 이미지') + '</span><span>' + esc(p.caption) + '</span></figcaption></figure>';
  }
  function oxHtml(sl) {
    if (!sl.ox || !sl.ox.length) return '';
    return '<div class="h8-ox">' + sl.ox.map(function (o, i) {
      return '<div class="ox" data-ox="' + i + '"><p class="q">Q' + (i + 1) + '. ' + esc(o.q) + '</p>'
        + '<div class="btns"><button data-ox-btn="true" aria-label="맞다">O</button>'
        + '<button data-ox-btn="false" aria-label="틀리다">X</button></div>'
        + '<p class="x"><b>' + (o.a ? '정답 O' : '정답 X') + '</b> · ' + esc(o.x) + '</p></div>';
    }).join('') + '</div>';
  }
  function quizHtml(sl) {
    if (!sl.quiz || !sl.quiz.length) return '';
    var h = '<div class="h8-quiz">' + sl.quiz.map(function (q, qi) {
      return '<div class="h8-q" data-q="' + qi + '"><div class="qh"><span class="qn">' + (qi + 1) + '</span>'
        + '<p class="qt">' + esc(q.q) + '</p></div><div class="h8-opts">'
        + q.o.map(function (o, oi) {
          return '<button data-q="' + qi + '" data-o="' + oi + '"><span class="mk">' + (oi + 1) + '</span><span>' + esc(o) + '</span></button>';
        }).join('') + '</div><p class="h8-qx" id="h8qx' + qi + '"><b>해설</b> · ' + esc(q.x) + '</p></div>';
    }).join('') + '</div>';
    h += '<div class="h8-quiz-foot"><button class="h8-btn" id="h8QuizSubmit" disabled>채점하기</button>'
      + '<span class="h8-result" id="h8QuizResult"></span>'
      + '<button class="h8-btn ghost" id="h8QuizRetry" style="display:none">다시 풀기</button></div>';
    return h;
  }

  function mediaHtml(sl) {
    var parts = '';
    if (sl.visual) parts += visualHtml(sl.visual);
    if (sl.table) parts += '<div class="h8-tblwrap">' + tableHtml(sl.table) + '</div>';
    if (sl.photo) parts += photoHtml(sl.photo);
    return parts ? '<div class="h8-media">' + parts + '</div>' : '';
  }
  function slideHtml(sl) {
    var L = LESSON.lesson;
    var kindCls = (sl.kind === 'case' || sl.kind === 'risk') ? ' warn' : (sl.kind === 'law' ? ' law' : '');
    var main;
    if (sl.quiz) {
      main = '<div class="h8-body scrollable">' + quizHtml(sl) + '</div>';
    } else if (sl.ox) {
      main = '<div class="h8-body scrollable"><div class="h8-cues wide">' + cueCardsInner(sl) + '</div>'
        + '<div class="h8-side">' + oxHtml(sl) + '</div></div>';
    } else {
      main = '<div class="h8-body">' + cueCards(sl) + mediaHtml(sl) + '</div>';
    }
    return '<div class="h8-in">'
      + '<div class="h8-kicker"><span class="h8-kind' + kindCls + '">' + esc(sl.kindLabel || sl.kind) + '</span>'
      + '<span class="h8-no">제' + L.no + '교시 · ' + (state.idx + 1) + ' / ' + SLIDES.length + '장</span>'
      + '<span class="h8-chapter">' + esc(L.title) + '</span></div>'
      + '<p class="h8-key-lab">남길 한 줄</p>'
      + '<h2 class="h8-key">' + esc(sl.key || sl.title) + '</h2>'
      + (sl.key ? '<h3 class="h8-title">' + esc(sl.title) + '</h3>' : '')
      + main + '</div>';
  }

  function renderSlide() {
    var sl = SLIDES[state.idx]; if (!sl) return;
    stopAudio(false);
    state.chunks = sl.chunks || (sl.narration || '').split(/(?<=[.!?…])\s+/).filter(Boolean);
    state.chunk = 0; state.finished = false; state.quizSel = {}; state.quizDone = false; state.quizPass = false;
    state.heard = !!state.completed[state.idx];
    var el = $('h8Slide');
    el.innerHTML = slideHtml(sl);
    el.scrollTop = 0;
    watchContent(el);
    applyScale();
    updateBar();
    setCaptionIdle();
    bindSlide();
    buildDrawerSlides();
    syncPlayIcon();
  }

  function updateBar() {
    $('h8CapWho').textContent = (LESSON && LESSON.audio.voices[state.voice].label) + ' 강사';
    $('h8Prev').disabled = state.idx === 0;
    $('h8Rate').textContent = state.rate + 'x';
    $('h8Voice').textContent = LESSON.audio.voices[state.voice].label;
    $('h8TopTitle').textContent = LESSON.course.title;
    $('h8TopSub').textContent = '제' + LESSON.lesson.no + '교시 · ' + LESSON.lesson.title + ' · ' + SLIDES.length + '장';
  }

  /* ---------------- 음성 ---------------- */
  var audio = null;
  function audioEl() { if (!audio) audio = $('h8Audio'); return audio; }
  function times() {
    var sl = SLIDES[state.idx] || {};
    var t = (sl.audio || {})[state.voice === 0 ? 'f' : 'm'];
    return (t && t.length) ? t : [0, 1];
  }
  function audioSrc() {
    var sl = SLIDES[state.idx];
    return LESSON.audio.dir + '/' + (state.voice === 0 ? 'f' : 'm') + '-' + pad2(sl.no) + '.mp3?' + ASSET_V;
  }
  function chunkAt(sec) {
    var t = times(), i = 0;
    for (var j = 0; j < state.chunks.length; j++) { if (sec >= (t[j] || 0) - 0.06) i = j; }
    return i;
  }
  function ensureAudio() {
    var a = audioEl();
    var key = state.lessonNo + '-' + state.voice + '-' + SLIDES[state.idx].no;
    if (a.getAttribute('data-key') !== key) {
      a.setAttribute('data-key', key);
      a.src = audioSrc();
      a.load();
    }
    a.playbackRate = state.rate;
  }
  function setCaptionIdle() {
    var who = LESSON ? LESSON.audio.voices[state.voice].label : '여성';
    $('h8CapTx').innerHTML = '<span class="dim">' + who + ' 강사 해설 · 재생을 누르면 시작합니다.</span>';
    $('h8SeekFill').style.width = '0%';
  }
  function showChunk(i) {
    state.chunk = i;
    var tx = state.chunks[i] || '';
    $('h8CapTx').innerHTML = '<span class="hl">' + esc(tx) + '</span>';
    $('h8Cap').setAttribute('title', tx);
    var t = times(), total = t[t.length - 1] || 1;
    var pct = Math.round((t[i] || 0) / total * 100);
    state.lastPct = pct;
    $('h8SeekFill').style.width = pct + '%';
    highlight(i);
    var sheet = document.querySelectorAll('#h8SheetText .cs');
    sheet.forEach(function (el, j) { el.classList.toggle('on', j === i); });
  }
  function highlight(i) {
    var nodes = document.querySelectorAll('#h8Slide [data-cue]');
    nodes.forEach(function (el) {
      var list = el.getAttribute('data-cue').split(',').map(Number);
      var on = list.indexOf(i) >= 0;
      el.classList.toggle('cur', on);
      if (!on && el.classList.contains('h8-cue')) {
        var first = list[0];
        el.classList.toggle('past', first < i);
      }
    });
    document.querySelectorAll('#h8Slide [data-focus]').forEach(function (el) {
      var want = +el.getAttribute('data-focus');
      var on = want === i;
      el.classList.toggle('on', on);
      el.classList.toggle('dim', !on && want !== -1);
    });
    scrollNeeded(i);
  }
  function scrollNeeded(i) {
    if (!isPortraitPhone()) return;
    var st = $('h8Stage');
    var el = document.querySelector('#h8Slide .h8-cue.cur') || document.querySelector('#h8Slide [data-focus].on');
    if (!el || !state.playing || state.paused) return;
    var top = el.offsetTop, h = el.offsetHeight, view = st.clientHeight, y = st.scrollTop;
    if (top < y + 24) st.scrollTo({ top: Math.max(0, top - 24), behavior: 'smooth' });
    else if (top + h > y + view - 16) st.scrollTo({ top: top + h - view + 24, behavior: 'smooth' });
  }
  function syncFromAudio() {
    if (!state.playing || state.paused) return;
    var a = audioEl();
    var now = a.currentTime || 0;
    var i = chunkAt(now);
    if (i !== state.chunk) showChunk(i);
    var t = times(), total = t[t.length - 1] || a.duration || 1;
    var pct = Math.round(now / total * 100);
    if (pct !== state.lastPct) { state.lastPct = pct; $('h8SeekFill').style.width = pct + '%'; }
  }
  function startLoop() {
    if (state.raf) return;
    var tick = function () {
      state.raf = null;
      if (!state.playing || state.paused) return;
      syncFromAudio();
      state.raf = requestAnimationFrame(tick);
    };
    state.raf = requestAnimationFrame(tick);
  }
  function stopLoop() { if (state.raf) cancelAnimationFrame(state.raf); state.raf = null; }
  function play() {
    var a = audioEl();
    a.playbackRate = state.rate;
    state.playing = true; state.paused = false;
    startLoop(); syncPlayIcon();
    var pr = a.play();
    if (pr && pr.catch) pr.catch(function () { state.playing = false; syncPlayIcon(); toast('음성이 막혔습니다. 재생 버튼을 다시 눌러 주세요.'); });
  }
  function seek(sec) {
    var a = audioEl();
    var go = function () { try { a.currentTime = Math.max(0, sec); } catch (e) { } };
    if (a.readyState >= 1) go(); else a.addEventListener('loadedmetadata', go, { once: true });
  }
  function speakFrom(i) {
    if (i >= state.chunks.length) { finish(); return; }
    showChunk(i); ensureAudio();
    seek((times()[i] || 0) + 0.02);
    play();
  }
  function stopAudio(reset) {
    clearTimeout(state.autoTimer); state.autoTimer = null;
    state.playing = false; state.paused = false;
    stopLoop();
    if (audio) { try { audio.pause(); } catch (e) { } }
    syncPlayIcon();
    if (reset) setCaptionIdle();
  }
  function syncPlayIcon() {
    var b = $('h8Play'); if (!b) return;
    b.innerHTML = (state.playing && !state.paused)
      ? '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>';
    b.setAttribute('aria-label', (state.playing && !state.paused) ? '해설 일시정지' : '해설 재생');
  }
  function finish() {
    stopAudio(false);
    state.finished = true;
    state.completed[state.idx] = true;
    reportSlide();
    $('h8SeekFill').style.width = '100%';
    var sl = SLIDES[state.idx];
    if (sl.kind === 'quiz') {
      $('h8CapTx').innerHTML = '<span class="hl">해설 완료</span> <span class="dim">· 퀴즈를 풀고 채점하세요. 자동넘김은 멈춥니다.</span>';
      return;
    }
    if (sl.kind === 'practice') {
      $('h8CapTx').innerHTML = '<span class="hl">해설 완료</span> <span class="dim">· OX 판단을 마친 뒤 다음으로 넘어가세요.</span>';
      return;
    }
    if (state.idx >= SLIDES.length - 1) {
      $('h8CapTx').innerHTML = '<span class="hl">마지막 장</span> <span class="dim">· 완료 버튼으로 교시를 마칩니다.</span>';
      return;
    }
    if (state.auto) {
      $('h8CapTx').innerHTML = '<span class="hl">해설 완료</span> <span class="dim">· 잠시 뒤 다음 장으로 넘어갑니다.</span>';
      clearTimeout(state.autoTimer);
      var from = state.idx;
      state.autoTimer = setTimeout(function () {
        if (state.idx === from && !state.playing) go(from + 1, true);
      }, 900);
    }
  }

  /* ---------------- 이동 ---------------- */
  function go(i, autoplay) {
    if (i < 0 || i >= SLIDES.length) return;
    var wasPlaying = state.playing && !state.paused;
    clearTimeout(state.autoTimer);
    state.idx = i;
    renderSlide();
    if (autoplay || wasPlaying) speakFrom(0);
  }
  function completeLesson() {
    if (!state.quizPassed) { toast('확인 퀴즈 3문항 이상 정답이면 교시가 완료됩니다.'); return; }
    if (state.lessonDone) { API.close(); return; }
    state.lessonDone = true;
    if (window.EDU && window.EDU._planaComplete) window.EDU._planaComplete('hire8', LESSON.lesson.no, state.quizScore || 0);
    toast('제' + LESSON.lesson.no + '교시를 완료했습니다.');
    setTimeout(function () { API.close(); }, 900);
  }

  /* ---------------- 퀴즈 · OX ---------------- */
  function bindSlide() {
    document.querySelectorAll('#h8Slide [data-ox]').forEach(function (card) {
      var qi = +card.getAttribute('data-ox');
      card.querySelectorAll('[data-ox-btn]').forEach(function (btn) {
        btn.onclick = function () {
          var o = SLIDES[state.idx].ox[qi];
          var mine = btn.getAttribute('data-ox-btn') === 'true';
          card.querySelectorAll('[data-ox-btn]').forEach(function (x) { x.className = ''; });
          btn.className = (mine === o.a) ? 'ok' : 'ng';
          card.classList.add('answered');
          toast(mine === o.a ? '맞았습니다. 해설을 확인하세요.' : '틀렸습니다. 해설을 읽어 보세요.');
        };
      });
    });
    document.querySelectorAll('#h8Slide .h8-opts button').forEach(function (b) {
      b.onclick = function () {
        if (state.quizDone) return;
        var q = +b.getAttribute('data-q'), o = +b.getAttribute('data-o');
        state.quizSel[q] = o;
        document.querySelectorAll('#h8Slide .h8-opts button[data-q="' + q + '"]').forEach(function (x) {
          x.classList.toggle('sel', +x.getAttribute('data-o') === o);
        });
        var need = SLIDES[state.idx].quiz.length;
        $('h8QuizSubmit').disabled = Object.keys(state.quizSel).length < need;
      };
    });
    var sub = $('h8QuizSubmit');
    if (sub) sub.onclick = submitQuiz;
    var ret = $('h8QuizRetry');
    if (ret) ret.onclick = function () { state.quizSel = {}; state.quizDone = false; state.quizPass = false; renderSlide(); };
  }
  function submitQuiz() {
    var quiz = SLIDES[state.idx].quiz, score = 0;
    quiz.forEach(function (q, qi) {
      var mine = state.quizSel[qi];
      if (mine === q.a) score++;
      document.querySelectorAll('#h8Slide .h8-opts button[data-q="' + qi + '"]').forEach(function (x) {
        var o = +x.getAttribute('data-o');
        x.classList.remove('sel');
        if (o === q.a) x.classList.add('ok');
        else if (o === mine) x.classList.add('ng');
      });
      var qx = $('h8qx' + qi); if (qx) qx.classList.add('show');
    });
    state.quizDone = true; state.quizPass = score >= 3; state.quizPassed = state.quizPass; state.quizScore = score;
    var r = $('h8QuizResult');
    r.textContent = score + ' / ' + quiz.length + ' 정답 — ' + (state.quizPass ? '합격, 교시 완료' : '3문항 이상이면 이수');
    r.className = 'h8-result ' + (state.quizPass ? 'pass' : 'fail');
    $('h8QuizSubmit').style.display = 'none';
    $('h8QuizRetry').style.display = '';
    if (window.EDU && window.EDU._planaQuiz) window.EDU._planaQuiz('hire8', LESSON.lesson.no, score, state.quizPass);
    state.completed[state.idx] = true;
    toast(state.quizPass ? '합격했습니다. 완료 버튼으로 교시를 마치세요.' : '해설을 읽고 다시 풀어 보세요.');
    if (state.quizPass) $('h8Next').focus();
  }

  /* ---------------- 목차 · 대본 ---------------- */
  function buildDrawerSlides() {
    var box = $('h8DrawerSlides'); if (!box) return;
    box.innerHTML = SLIDES.map(function (s, i) {
      return '<button data-slide="' + i + '" class="' + (i === state.idx ? 'cur' : '') + '">'
        + '<span class="sn">' + (i + 1) + '</span><span>' + esc(s.title) + '</span><span class="sk">' + esc(s.kindLabel || '') + '</span></button>';
    }).join('');
    box.querySelectorAll('[data-slide]').forEach(function (b) {
      b.onclick = function () { closeToc(); go(+b.getAttribute('data-slide'), true); };
    });
  }
  function buildDrawer() {
    var box = $('h8DrawerLessons'); if (!box || !IDX) return;
    box.innerHTML = IDX.lessons.map(function (l) {
      return '<button class="lesson' + (l.no === state.lessonNo ? ' cur' : '') + '" data-lesson="' + l.no + '">'
        + '<span class="ln">' + l.no + '</span><span><b>' + esc(l.title) + '</b><span>' + esc(l.sub) + ' · ' + l.slides + '장</span></span></button>';
    }).join('');
    box.querySelectorAll('[data-lesson]').forEach(function (b) {
      b.onclick = function () { openLesson(+b.getAttribute('data-lesson')); };
    });
    $('h8SlideCount').textContent = SLIDES.length + '장';
    $('h8DrawerTitle').textContent = '제' + LESSON.lesson.no + '교시 · ' + LESSON.lesson.title;
  }
  function openToc() {
    $('h8Drawer').classList.add('open');
    $('h8Scrim').classList.add('on');
    $('h8TocBtn').setAttribute('aria-expanded', 'true');
  }
  function closeToc() {
    $('h8Drawer').classList.remove('open');
    $('h8Scrim').classList.remove('on');
    $('h8TocBtn').setAttribute('aria-expanded', 'false');
  }
  function tocOpen() { return $('h8Drawer').classList.contains('open'); }
  function openScript() {
    var sl = SLIDES[state.idx];
    $('h8SheetTitle').textContent = '강사 해설 대본 — ' + (state.idx + 1) + '장';
    $('h8SheetSub').textContent = sl.title;
    $('h8SheetText').innerHTML = state.chunks.map(function (c, i) {
      return '<span class="cs' + (i === state.chunk && state.playing ? ' on' : '') + '">' + esc(c) + '</span> ';
    }).join(' ');
    $('h8Sheet').classList.add('open');
  }
  function closeSheet() { $('h8Sheet').classList.remove('open'); $('h8Script').setAttribute('aria-pressed', 'false'); }
  function toast(msg) {
    var tx = $('h8CapTx'), prev = tx.innerHTML;
    tx.innerHTML = '<span class="hl">안내</span> <span class="dim">· ' + esc(msg) + '</span>';
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      if (state.playing && !state.paused) showChunk(state.chunk); else tx.innerHTML = prev;
    }, 2600);
  }

  /* ---------------- 창 크기 · 전체화면 ---------------- */
  function sizeTo(name) {
    var vw = window.innerWidth, vh = window.innerHeight;
    var w, h;
    if (name === 'lg') { w = 1680; h = 1000; }
    else if (name === 'sm') { w = 1120; h = 700; }
    else { w = 1360; h = 820; }
    w = Math.min(w, Math.round(vw * 0.97)); h = Math.min(h, Math.round(vh * 0.94));
    $('h8Win').style.setProperty('--win-w', w + 'px');
    $('h8Win').style.setProperty('--win-h', h + 'px');
    document.querySelectorAll('.h8-sizes button').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-size') === name));
    });
    try { localStorage.setItem('h8-size', name); } catch (e) { }
    setTimeout(applyScale, 30);
  }
  function bindResize() {
    var h = $('h8Resize'), win = $('h8Win');
    if (!h) return;
    var sx = 0, sy = 0, sw = 0, sh = 0, on = false;
    h.addEventListener('pointerdown', function (e) {
      if (win.getAttribute('data-mode') === 'full') return;
      on = true; sx = e.clientX; sy = e.clientY;
      sw = win.getBoundingClientRect().width; sh = win.getBoundingClientRect().height;
      win.classList.add('resizing');
      h.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    h.addEventListener('pointermove', function (e) {
      if (!on) return;
      var w = Math.max(900, Math.min(window.innerWidth * 0.98, sw + (e.clientX - sx)));
      var hh = Math.max(560, Math.min(window.innerHeight * 0.96, sh + (e.clientY - sy)));
      win.style.setProperty('--win-w', Math.round(w) + 'px');
      win.style.setProperty('--win-h', Math.round(hh) + 'px');
      applyScale();
    });
    h.addEventListener('pointerup', function () {
      on = false; win.classList.remove('resizing');
    });
  }
  function toggleFs() {
    var win = $('h8Win');
    var full = win.getAttribute('data-mode') === 'full';
    if (full) {
      win.setAttribute('data-mode', 'win');
      if (document.fullscreenElement) document.exitFullscreen().catch(function () { });
      $('h8FsTx').textContent = '전체화면';
    } else {
      win.setAttribute('data-mode', 'full');
      var el = $('viewHire8');
      var rq = el.requestFullscreen || el.webkitRequestFullscreen;
      if (rq) { try { var p = rq.call(el, { navigationUI: 'hide' }); if (p && p.catch) p.catch(function () { }); } catch (e) { } }
      $('h8FsTx').textContent = '창으로';
    }
    setTimeout(applyScale, 80);
  }
  function onFsChange() {
    var win = $('h8Win');
    if (!document.fullscreenElement && !document.webkitFullscreenElement && win.getAttribute('data-mode') === 'full') {
      win.setAttribute('data-mode', 'win');
      $('h8FsTx').textContent = '전체화면';
      setTimeout(applyScale, 60);
    }
  }

  /* ---------------- 보고 ---------------- */
  function reportSlide() {
    if (!window.EDU || !window.EDU._planaSlideDone) return;
    window.EDU._planaSlideDone('hire8', LESSON.lesson.no, state.idx + 1, SLIDES.length);
  }

  /* ---------------- 공개 API ---------------- */
  function openLesson(no) {
    if (!IDX) return loadIndex().then(function () { return openLesson(no); });
    return loadLesson(no).then(function (data) {
      LESSON = data; SLIDES = data.slides || [];
      state.lessonNo = no; state.idx = 0; state.lessonDone = false; state.completed = {};
      state.quizPassed = false; state.quizScore = 0;
      state.voice = state.voice || 0;
      state.rate = RATES.indexOf(state.rate) >= 0 ? state.rate : 1;
      renderSlide(); buildDrawer(); closeToc();
      if (state.open) speakFrom(0);
    });
  }
  var API = {
    isOpen: function () { return state.open; },
    open: function (opts) {
      opts = opts || {};
      var no = opts.lesson || 1;
      var run = function () {
        document.getElementById('viewHire8').classList.add('open');
        document.body.classList.add('h8-open');
        state.open = true;
        var sz = 'md';
        try { sz = localStorage.getItem('h8-size') || 'md'; } catch (e) { }
        sizeTo(sz);
        window.scrollTo(0, 0);
        openLesson(no).then(function () {
          applyScale();
          if (opts.autoplay !== false) speakFrom(0);
          closeToc();
        });
      };
      if (IDX) { run(); return; }
      loadIndex().then(run).catch(function () {
        if (window.EDU && window.EDU.toast) window.EDU.toast('채용 시 교육 교안을 불러오지 못했습니다.', 'err');
      });
    },
    close: function () {
      stopAudio(false);
      state.open = false;
      document.getElementById('viewHire8').classList.remove('open');
      document.body.classList.remove('h8-open');
      closeToc(); closeSheet();
      if (document.fullscreenElement) { try { document.exitFullscreen(); } catch (e) { } }
      if (window.EDU && window.EDU._planaClosed) window.EDU._planaClosed('hire8', LESSON ? LESSON.lesson.no : 1);
    },
    state: state,
    data: function () { return LESSON; }
  };

  /* ---------------- 이벤트 연결 ---------------- */
  function bind() {
    $('h8Close').onclick = API.close;
    $('h8TocBtn').onclick = function () { tocOpen() ? closeToc() : openToc(); };
    $('h8TocClose').onclick = closeToc;
    $('h8Scrim').onclick = closeToc;
    document.querySelectorAll('.h8-sizes button').forEach(function (b) {
      b.onclick = function () { sizeTo(b.getAttribute('data-size')); };
    });
    $('h8Fs').onclick = toggleFs;
    $('h8Prev').onclick = function () { go(state.idx - 1, false); };
    $('h8Next').onclick = function () {
      if (state.idx === SLIDES.length - 1) { completeLesson(); return; }
      go(state.idx + 1, state.auto);
    };
    $('h8Play').onclick = function () {
      if (!state.playing) { speakFrom(state.finished ? 0 : state.chunk); return; }
      if (state.paused) { state.paused = false; syncPlayIcon(); ensureAudio(); play(); }
      else { state.paused = true; syncPlayIcon(); stopLoop(); audioEl().pause(); }
    };
    $('h8Rate').onclick = function () {
      state.rate = RATES[(RATES.indexOf(state.rate) + 1) % RATES.length];
      $('h8Rate').textContent = state.rate + 'x';
      if (audio) audio.playbackRate = state.rate;
      toast('배속 ' + state.rate + 'x');
    };
    $('h8Voice').onclick = function () { switchVoice(state.voice === 0 ? 1 : 0); };
    $('h8Script').onclick = function () {
      if ($('h8Sheet').classList.contains('open')) closeSheet();
      else { $('h8Script').setAttribute('aria-pressed', 'true'); openScript(); }
    };
    $('h8SheetClose').onclick = closeSheet;
    $('h8Seek').onclick = function (e) {
      var r = this.getBoundingClientRect();
      var ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      var t = times(), sec = ratio * (t[t.length - 1] || 0);
      ensureAudio(); seek(sec); showChunk(chunkAt(sec));
      if (state.playing) play(); else toast('그 지점부터 재생할 수 있습니다.');
    };
    document.addEventListener('keydown', function (e) {
      if (!state.open) return;
      if (e.key === 'Escape') {
        if ($('h8Sheet').classList.contains('open')) { closeSheet(); return; }
        if (tocOpen()) { closeToc(); return; }
        if ($('h8Win').getAttribute('data-mode') === 'full') { toggleFs(); return; }
        return;
      }
      if ($('h8Sheet').classList.contains('open')) return;
      if (e.key === 'ArrowRight') { $('h8Next').click(); e.preventDefault(); }
      if (e.key === 'ArrowLeft') { $('h8Prev').click(); e.preventDefault(); }
      if (e.key === ' ') { $('h8Play').click(); e.preventDefault(); }
    });
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    window.addEventListener('resize', function () { setTimeout(applyScale, 40); });
    window.addEventListener('orientationchange', function () { setTimeout(applyScale, 220); });
    var a = audioEl();
    a.addEventListener('timeupdate', syncFromAudio);
    a.addEventListener('seeked', syncFromAudio);
    a.addEventListener('ended', function () { if (state.playing) finish(); });
    a.addEventListener('error', function () {
      if (!a.getAttribute('data-key')) return;
      state.playing = false; syncPlayIcon();
      toast('음성 파일을 불러오지 못했습니다.');
    });
    bindResize();
  }
  function switchVoice(next) {
    if (next === state.voice) return;
    var wasPlaying = state.playing && !state.paused;
    var old = times(), ci = state.chunk, ratio = 0;
    if (audio && audio.getAttribute('data-key') && old[ci + 1] > old[ci])
      ratio = Math.min(1, Math.max(0, (audio.currentTime - old[ci]) / (old[ci + 1] - old[ci])));
    state.voice = next;
    $('h8Voice').textContent = LESSON.audio.voices[next].label;
    $('h8CapWho').textContent = LESSON.audio.voices[next].label + ' 강사';
    ensureAudio();
    var t = times();
    seek((t[ci] || 0) + ratio * ((t[ci + 1] || t[ci]) - (t[ci] || 0)));
    showChunk(ci);
    if (wasPlaying) play(); else syncPlayIcon();
    toast(LESSON.audio.voices[next].label + ' 목소리로 바꿨습니다. 같은 문장에서 이어집니다.');
  }

  window.EDU_HIRE8 = API;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
