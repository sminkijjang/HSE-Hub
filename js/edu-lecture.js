/* ==========================================================================
   교육교안 플레이어 · PPT 보기 — 2026-12-16 시안 구현
   --------------------------------------------------------------------------
   · #eduLecture 안에서만 동작한다(사이트 다른 화면과 겹치지 않게 범위를 좁힘).
   · 채용 시 교육(8교시)과 특별안전보건교육(별표 5 제1호 라목 39개 작업)을
     트랙으로 분리한다. 채용 시 = 음성 해설 재생 / 특별 = 작업별 교안(자막·대본).
   · 슬라이드 본문에는 제목·남길 한 줄·도해/사진·설명 순서만 둔다.
     해설 전문은 자막 도크의 현재 문장과 「대본」 시트에서만 보인다.
   · PPT 보기 화면과 .pptx 내려받기(강사 대본은 슬라이드 노트)를 함께 제공한다.
   ========================================================================== */
(function () {
  'use strict';

  var ROOT = document.getElementById('eduLecture');
  if (!ROOT) return;

  var LS_DONE = 'hsehub.edu.lecture.done.v1';
  /* 사진 파일이 같은 이름으로 교체될 때 브라우저 캐시가 옛 그림을 보여 주지 않도록
     화면 표시용 URL에만 버전 쿼리를 붙인다(PPT 삽입은 원래 경로를 쓴다). */
  var ASSET_V = '20261216-signs-v1';
  function assetUrl(u) {
    u = String(u == null ? '' : u);
    if (!u || !/^assets\//.test(u)) return u;
    return u + (u.indexOf('?') >= 0 ? '&' : '?') + 'v=' + ASSET_V;
  }

  /* ---------------------------------------------------------------- helpers */
  function $(s, r) { return (r || ROOT).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || ROOT).querySelectorAll(s)); }
  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function loadJSON(url) {
    return fetch(url, { cache: 'force-cache' }).then(function (r) {
      if (!r.ok) throw new Error(url + ' HTTP ' + r.status);
      return r.json();
    });
  }
  function store() {
    try { return JSON.parse(localStorage.getItem(LS_DONE) || '{}'); } catch (e) { return {}; }
  }
  function markDone(kind, key, val) {
    var d = store();
    d[kind] = d[kind] || {};
    d[kind][key] = val;
    try { localStorage.setItem(LS_DONE, JSON.stringify(d)); } catch (e) {}
  }
  function isDone(kind, key) { var d = store(); return !!(d[kind] && d[kind][key]); }
  function safeName(s) {
    return String(s || '').replace(/[\/:*?"<>|]/g, '').replace(/\s+/g, '_').slice(0, 90);
  }

  /* ------------------------------------------------------------------ data */
  var DATA = { index: null, lessons: {}, catalog: null, jobs: {} };

  function getIndex() {
    if (DATA.index) return Promise.resolve(DATA.index);
    return loadJSON('data/edu/hire8/index.json').then(function (d) { DATA.index = d; return d; });
  }
  function getLesson(n) {
    if (DATA.lessons[n]) return Promise.resolve(DATA.lessons[n]);
    return loadJSON('data/edu/hire8/l' + n + '.json').then(function (d) {
      DATA.lessons[n] = d; return d;
    });
  }
  function getCatalog() {
    if (DATA.catalog) return Promise.resolve(DATA.catalog);
    return loadJSON('data/edu/catalog.json').then(function (d) { DATA.catalog = d; return d; });
  }
  function getJob(id) {
    if (DATA.jobs[id]) return Promise.resolve(DATA.jobs[id]);
    return loadJSON('data/edu/jobs/' + id + '.json').then(function (d) {
      DATA.jobs[id] = d; return d;
    });
  }

  /* ------------------------------------------------------------- normalize */
  /* 채용 시 교시 JSON → 플레이어/PPT 공통 슬라이드 */
  function normHire8(doc, lessonNo) {
    return (doc.slides || []).map(function (s) {
      var tl = (s.audio && s.audio.f) || [];
      return {
        no: s.no, kind: s.kind, kick: s.kindLabel || '학습목표',
        title: s.title || '', key: s.key || s.title || '',
        cues: (s.cues || []).map(function (c) { return [c[0], c[1]]; }),
        chunks: s.chunks || [],
        narration: s.narration || '',
        audio: s.audio || null,
        dur: tl.length ? tl[tl.length - 1] : 0,
        photo: s.photo || null,
        visual: s.visual || null,
        ox: s.ox || null,
        quiz: s.quiz || null,
        /* 제1교시 음성은 기존 A안 플레이어(17장)가 쓰는 l1 과 겹치지 않도록 l1-v2 를 쓴다 */
        lesson: lessonNo, voice: 'hire8',
        audioDir: 'assets/audio/hire8/' + (lessonNo === 1 ? 'l1-v2' : ('l' + lessonNo)) + '/'
      };
    });
  }

  /* 특별교육 작업(공정) 교시 JSON → 공통 슬라이드
     — 이 데이터는 문장별 음성 타임라인이 없어 '교안 모드(자막·대본)'로 학습한다. */
  var KIND_LABEL = {
    orient: '학습목표', law: '법령', tech: '기준', scene: '현장', data: '숫자',
    mech1: '위험 원리', mech2: '인적·환경 요인', diagram: '도해', risk: '위험성',
    pre: '작업 전', during: '작업 중', after: '작업 후', ppe: '보호구',
    case1: '사고사례', case2: '사고사례', case: '사고사례', practice: '판단 연습',
    quiz: '확인 퀴즈', summary: '핵심 정리', emergency: '긴급조치'
  };
  /* 문장에서 '설명 순서'에 쓸 짧은 이름을 뽑는다 */
  function shortLabel(txt) {
    var t = String(txt || '').replace(/^[“”"']|[“”"']$/g, '').trim();
    var m = t.match(/^(.{4,22}?)(?:[,.·—]|[ ]|$)/);
    var lab = (m ? m[1] : t.slice(0, 18)).replace(/[.。?!]+$/, '').trim();
    if (lab.length > 22) lab = lab.slice(0, 21) + '…';
    return lab || t.slice(0, 16);
  }
  function sentences(txt) {
    return String(txt || '').replace(/\s+/g, ' ').trim()
      .split(/(?<=[.!?。])\s+/).filter(function (s) { return s.length > 1; });
  }
  var BOARD_ORDER = ['lead', 'goals', 'why', 'roadmap', 'items', 'articles', 'criteria', 'guides',
    'components', 'points', 'chain', 'human', 'env', 'trap', 'rows', 'rules', 'ppe', 'inst', 'fit',
    'restore', 'handover', 'case', 'controls', 'near', 'stop', 'emerg', 'report', 'permit', 'tbm',
    'loto', 'diagram', 'bullets', 'table', 'note'];

  function boardItems(board) {
    var out = [];
    if (!board) return out;
    BOARD_ORDER.forEach(function (k) {
      if (out.length >= 6) return;
      var v = board[k];
      if (v == null || v === '') return;
      if (typeof v === 'string') { out.push({ label: '', desc: v }); return; }
      if (Array.isArray(v)) {
        v.forEach(function (it) {
          if (out.length >= 6) return;
          if (it == null) return;
          if (typeof it === 'string') out.push({ label: '', desc: it });
          else if (typeof it === 'object') {
            out.push({
              label: it.label || it.title || it.t || it.k || it.name || '',
              desc: it.desc || it.d || it.text || it.x || it.v || it.value || ''
            });
          }
        });
        return;
      }
      if (typeof v === 'object') out.push({ label: '', desc: v.text || v.desc || v.caption || '' });
    });
    return out.filter(function (i) { return (i.label || i.desc); });
  }

  function normJob(job, mi) {
    var m = job.modules[mi] || {};
    return (m.slides || []).map(function (s, i) {
      var board = s.board || {};
      var ss = sentences(s.narration);
      var cues = ss.map(function (t) { return [shortLabel(t), t]; });
      var items = boardItems(board).map(function (it, j) {
        return { label: it.label ? String(it.label).slice(0, 22) : shortLabel(it.desc), desc: it.desc || '', cue: j };
      });
      var visual = null;
      if (items.length >= 2) {
        visual = {
          type: s.kind === 'law' ? 'levels' : 'steps',
          title: (s.title || '').replace(/^교시\s*/, ''),
          items: items
        };
      }
      var photo = null;
      if (board.image) {
        photo = { src: board.image, alt: board.caption || s.title || '', caption: board.caption || '', tag: '교육용 이미지' };
      }
      return {
        no: i + 1, kind: s.kind || 'tech', kick: KIND_LABEL[s.kind] || '교안',
        title: s.title || '',
        key: (s.title || '').replace(/^교시\s*/, '') || (m.title || ''),
        sub: (m.title || ''),
        cues: cues, chunks: ss, narration: s.narration || '',
        audio: null, dur: 0, photo: photo, visual: visual,
        table: (board.table && (board.table.head || board.table.rows)) ? board.table : null,
        ox: board.ox || null, quiz: board.quiz || null,
        lesson: mi + 1, voice: 'guide', moduleTitle: m.title || ''
      };
    });
  }

  /* ------------------------------------------------------------ 데크 로딩 */
  function deckFor(track, key) {
    if (track === 'hire8') {
      return getLesson(key).then(function (doc) { return { slides: normHire8(doc, key), track: 'hire8' }; });
    }
    return getJob(key.jobId).then(function (job) {
      return { slides: normJob(job, key.module || 0), track: 'special', job: job };
    });
  }

  /* ---------------------------------------------------------------- state */
  var S = {
    tab: 'catalog', track: 'hire8', lesson: 1, jobId: null, module: 0,
    slides: [], idx: 0, cue: 0, playing: false, voice: 'f', rate: 1, auto: true,
    guide: false, oxPick: {}, quizPick: {}, quizChecked: false,
    pptTrack: 'hire8', pptLesson: 1, pptModule: 0, pptIdx: 0, deck: null, loaded: false,
    specialCat: 'all', q: ''
  };

  /* ============================== 셸 · 탭 ============================== */
  function setTab(name) {
    S.tab = name;
    $$('.el-tab').forEach(function (b) {
      b.setAttribute('aria-selected', String(b.getAttribute('data-el-tab') === name));
    });
    $$('.el-view').forEach(function (v) {
      var on = v.getAttribute('data-el-view') === name;
      if (on) v.removeAttribute('hidden'); else v.setAttribute('hidden', '');
    });
    if (name === 'catalog') renderCatalog();
    if (name === 'special') renderSpecial();
    if (name === 'course') renderCourse();
    if (name === 'ppt') renderPptView();
    try { history.replaceState(null, '', '#lecture' + (name === 'catalog' ? '' : '/' + name)); } catch (e) {}
  }

  function openEL(tab) {
    ROOT.classList.add('on');
    document.body.classList.add('el-open');
    setTab(tab || 'catalog');
  }
  function closeEL() {
    stopAll();
    ROOT.classList.remove('on');
    document.body.classList.remove('el-open', 'el-playing');
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
    setPresent(false);
    try {
      if (location.hash.indexOf('#lecture') === 0) history.replaceState(null, '', location.pathname + location.search);
    } catch (e) {}
  }

  /* ============================== 카탈로그 ============================== */
  function renderCatalog() {
    var wrap = $('#elCat');
    if (!wrap) return;
    Promise.all([getIndex(), getCatalog()]).then(function (res) {
      var idx = res[0], cat = res[1];
      var lessons = idx.lessons || [];
      var doneCount = lessons.filter(function (L) { return isDone('hire8', L.no); }).length;
      var jobs = (cat.courses || []);
      var specDone = jobs.filter(function (j) { var d = store().special || {}; return d[j.id] && d[j.id].filter(Boolean).length >= 8; }).length;

      wrap.innerHTML = '' +
        '<div class="el-hero">' +
          '<div class="el-hero-k">' +
            '<span class="el-chip">산업안전보건법 제29조</span>' +
            '<span class="el-chip">시행규칙 별표 4 · 별표 5</span>' +
            '<span class="el-chip">' + (idx.course.hours || 8) + '시간 · 8교시</span>' +
          '</div>' +
          '<h1>채용 시 안전보건교육 · 교안 플레이어</h1>' +
          '<p>교시마다 <b>남길 한 줄 · 도해 · 법령 기준</b>만 남기고, 해설은 강사 음성과 자막으로 이어집니다. ' +
             '같은 교안을 <b>PPT 보기</b>로 한 장씩 넘기며 발표하고, <b>.pptx</b>로 내려받아 강사 대본(슬라이드 노트)까지 쓸 수 있습니다.</p>' +
          '<div class="el-hero-act">' +
            '<button class="el-btn white" data-el-act="play" data-lesson="1">▶ 학습 시작 · 1교시</button>' +
            '<button class="el-btn" data-el-act="ppt">PPT 보기 · 다운로드</button>' +
            '<button class="el-btn" data-el-act="tab" data-tab="special">특별안전보건교육 39개 작업</button>' +
          '</div>' +
        '</div>' +

        '<div class="el-sec">' +
          '<div class="el-sec-h"><h2>두 개의 트랙</h2><span>채용 시 교육과 특별교육은 법적 근거·이수 순서가 다릅니다</span></div>' +
          '<div class="el-track-split">' +
            '<button class="el-track on" data-el-act="tab" data-tab="course">' +
              '<div class="el-track-top"><span class="el-chip navy">채용 시</span><h3>채용 시 안전보건교육</h3></div>' +
              '<p>별표 5 제1호 <b>다목</b> 11개 항목을 8교시(교시당 약 50분)로 나눠 담았습니다. 신규 채용자가 먼저 이수하는 과정입니다.</p>' +
              '<div class="el-track-meta"><span class="el-chip line">8교시 · 8시간</span><span class="el-chip line">교시당 16~24장</span><span class="el-chip line">여성·남성 음성</span></div>' +
              '<div class="el-bar-mini"><i style="width:' + Math.round(doneCount / Math.max(1, lessons.length) * 100) + '%"></i></div>' +
            '</button>' +
            '<button class="el-track" data-el-act="tab" data-tab="special">' +
              '<div class="el-track-top"><span class="el-chip">특별</span><h3>특별안전보건교육 39개 작업</h3></div>' +
              '<p>별표 5 제1호 <b>라목</b> 39개 작업을 하나도 빼지 않고 따로 구성했습니다. 채용 시 교육 뒤에 해당 작업별로 8교시를 더 듣습니다.</p>' +
              '<div class="el-track-meta"><span class="el-chip line">39개 작업</span><span class="el-chip line">작업별 8교시</span><span class="el-chip line">교안·PPT</span></div>' +
              '<div class="el-bar-mini"><i style="width:' + Math.round(specDone / Math.max(1, jobs.length) * 100) + '%"></i></div>' +
            '</button>' +
          '</div>' +
        '</div>' +

        '<div class="el-sec">' +
          '<div class="el-sec-h"><h2>채용 시 교육 8교시</h2><span>' + doneCount + ' / ' + lessons.length + ' 교시 이수</span></div>' +
          '<div class="el-cards">' +
            lessons.map(function (L) {
              var dn = isDone('hire8', L.no);
              return '<button class="el-card" data-el-act="play" data-lesson="' + L.no + '">' +
                '<div class="el-track-top"><span class="el-card-no">' + L.no + '</span>' +
                  (dn ? '<span class="el-chip" style="background:var(--hb-success-soft);color:var(--hb-success);border-color:rgba(21,128,61,.2)">이수</span>' : '') +
                '</div>' +
                '<h4>' + esc(L.title) + '</h4>' +
                '<span class="el-card-sub">' + esc(L.sub || '') + '</span>' +
                '<div class="el-card-foot"><span class="el-chip line">' + L.slides + '장</span><span class="el-chip line">' + L.minutes + '분</span></div>' +
              '</button>';
            }).join('') +
          '</div>' +
        '</div>' +

        '<div class="el-sec">' +
          '<div class="el-sec-h"><h2>특별안전보건교육</h2><span>별표 5 제1호 라목 39개 작업 — 채용 시 교육과 분리된 트랙</span></div>' +
          '<div class="el-lead">채용 시 교육 8시간을 먼저 이수한 뒤, 해당 작업에 들어가는 분이 작업별로 8교시를 더 듣습니다. ' +
            '작업을 고르면 그 작업의 교안·PPT·다운로드가 작업 기준으로 바뀝니다.</div>' +
          '<div style="margin-top:10px"><button class="el-btn" data-el-act="tab" data-tab="special">39개 작업 전체 보기 →</button></div>' +
        '</div>' +

        '<div class="el-sec" style="margin-bottom:8px">' +
          '<div class="el-lead" style="font-size:11.5px;color:var(--hb-muted)">' +
            '교육 근거 · 산업안전보건법 제29조, 시행규칙 제26조 및 별표 4·5(2025.5.30. 개정). ' +
            '본 과정은 K HSE insight HUB 자체 온라인 안전보건교육이며 법정 교육기관 지정·위탁 과정이 아닙니다. ' +
            '사고 예시는 회사명 없이 업종·작업명으로만 표기했습니다.' +
          '</div>' +
        '</div>';
    }).catch(function (e) {
      wrap.innerHTML = '<div class="el-lead">교안 데이터를 불러오지 못했습니다. (' + esc(e.message) + ')</div>';
    });
  }

  /* ============================ 특별교육 39 ============================ */
  function renderSpecial() {
    var wrap = $('#elSpecial');
    if (!wrap) return;
    getCatalog().then(function (cat) {
      var jobs = cat.courses || [];
      var cats = [{ id: 'all', label: '전체' }].concat((cat.categories || []).map(function (c) { return { id: c.id, label: c.label }; }));
      var q = S.q.trim().toLowerCase();
      var list = jobs.filter(function (j) {
        if (S.specialCat !== 'all' && j.cat !== S.specialCat) return false;
        if (!q) return true;
        return (j.title + ' ' + (j.short || '') + ' ' + (j.keywords || []).join(' ') + ' ' + (j.summary || '')).toLowerCase().indexOf(q) >= 0;
      });
      wrap.innerHTML = '' +
        '<div class="el-sec-h" style="margin-top:2px"><h2>특별안전보건교육</h2><span>시행규칙 별표 5 제1호 라목 · 39개 작업 전체</span></div>' +
        '<p class="el-lead">유해·위험작업 39종입니다. 채용 시 교육(별표 5 제1호 다목, 8시간)은 별도 과정으로 먼저 이수하고, ' +
          '특별교육은 해당 작업의 위험·통제·점검·보호구·비상조치만 8교시로 구성했습니다.</p>' +
        '<div class="el-search"><div class="el-search-ico">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>' +
          '<input id="elSpecialQ" type="search" placeholder="작업명·키워드 검색 (예: 밀폐공간, 크레인, 굴착, 석면)" value="' + esc(S.q) + '" autocomplete="off">' +
        '</div><span class="el-count">' + list.length + ' / ' + jobs.length + '개 작업</span></div>' +
        '<div class="el-cats">' + cats.map(function (c) {
          return '<button class="el-cat" data-el-cat="' + c.id + '" aria-pressed="' + (S.specialCat === c.id) + '">' + esc(c.label) + '</button>';
        }).join('') + '</div>' +
        '<div class="el-cards" style="margin-top:12px">' + list.map(function (j) {
          var d = (store().special || {})[j.id] || [];
          var done = d.filter(Boolean).length;
          return '<button class="el-card" data-el-act="job" data-job="' + esc(j.id) + '">' +
            '<div class="el-track-top"><span class="el-card-no">' + j.no + '</span>' +
              (done >= 8 ? '<span class="el-chip" style="background:var(--hb-success-soft);color:var(--hb-success);border-color:rgba(21,128,61,.2)">이수</span>' : '') +
              (done > 0 && done < 8 ? '<span class="el-chip line">' + done + '/8교시</span>' : '') +
            '</div>' +
            '<h4>' + esc(j.short || j.title) + '</h4>' +
            '<span class="el-card-sub">' + esc(j.title) + '</span>' +
            '<div class="el-card-foot"><span class="el-chip line">' + esc(j.legal_short || '') + '</span><span class="el-chip line">8교시</span></div>' +
          '</button>';
        }).join('') + '</div>' +
        '<p class="el-lead" style="margin-top:14px;font-size:11.5px;color:var(--hb-muted)">' +
          '대상 작업과 교육내용은 산업안전보건법 시행규칙 별표 5 제1호 라목 제1호부터 제39호까지를 따릅니다. ' +
          '작업별 해설 음성은 채용 시 교육 8교시부터 순차 탑재하고 있으며, 지금은 작업 교안을 자막·대본으로 학습합니다.' +
        '</p>';

      var input = $('#elSpecialQ');
      if (input) {
        var t = null;
        input.addEventListener('input', function () {
          S.q = input.value;
          clearTimeout(t);
          t = setTimeout(function () {
            var keep = S.q, node = input;
            renderSpecial();
            var nx = $('#elSpecialQ');
            if (nx) { nx.focus(); nx.value = keep; var l = nx.value.length; nx.setSelectionRange(l, l); }
          }, 160);
        });
      }
      $$('[data-el-cat]').forEach(function (b) {
        b.addEventListener('click', function () { S.specialCat = b.getAttribute('data-el-cat'); renderSpecial(); });
      });
    });
  }

  /* ============================ 과정 안내 ============================ */
  function renderCourse() {
    var wrap = $('#elCourse');
    if (!wrap) return;
    if (S.track === 'hire8') {
      getIndex().then(function (idx) {
        var ls = idx.lessons || [];
        wrap.innerHTML = '' +
          '<button class="el-crumb" data-el-act="tab" data-tab="catalog">‹ 카탈로그</button>' +
          '<div class="el-course-head">' +
            '<div class="el-course-k"><span class="el-chip navy">채용 시</span><span class="el-chip line">별표 5 제1호 다목</span><span class="el-chip line">8교시 · 8시간</span></div>' +
            '<h2>' + esc(idx.course.title) + '</h2>' +
            '<p>' + esc(idx.course.law || '') + ' — 11개 법정 항목을 8교시에 나눠 담았습니다. 교시마다 해설 약 40분과 확인 퀴즈 약 10분입니다.</p>' +
            '<div class="el-course-act">' +
              '<button class="el-btn primary" data-el-act="play" data-lesson="1">▶ 학습 시작</button>' +
              '<button class="el-btn" data-el-act="ppt">PPT 보기 · 다운로드</button>' +
            '</div>' +
          '</div>' +
          '<div class="el-modules">' + ls.map(function (L) {
            var dn = isDone('hire8', L.no);
            return '<button class="el-module' + (dn ? ' done' : '') + '" data-el-act="play" data-lesson="' + L.no + '">' +
              '<span class="el-module-no">' + L.no + '</span>' +
              '<span class="el-module-t"><b>제' + L.no + '교시 · ' + esc(L.title) + '</b><span>' + esc(L.sub || '') + ' · ' + L.slides + '장 · ' + L.minutes + '분</span></span>' +
              '<span class="el-module-go">' + (dn ? '복습' : '학습') + ' →</span></button>';
          }).join('') + '</div>';
      });
      return;
    }
    getJob(S.jobId).then(function (job) {
      wrap.innerHTML = '' +
        '<button class="el-crumb" data-el-act="tab" data-tab="special">‹ 특별교육 39개 작업</button>' +
        '<div class="el-course-head">' +
          '<div class="el-course-k"><span class="el-chip">특별</span><span class="el-chip line">' + esc(job.legal_short || job.legal || '') + '</span><span class="el-chip line">작업별 8교시</span></div>' +
          '<h2>' + esc(job.title) + '</h2>' +
          '<p>' + esc(job.summary || '') + '</p>' +
          '<div class="el-course-act">' +
            '<button class="el-btn primary" data-el-act="playjob" data-job="' + esc(job.id) + '" data-module="0">▶ 학습 시작</button>' +
            '<button class="el-btn" data-el-act="pptjob" data-job="' + esc(job.id) + '" data-module="0">PPT 보기 · 다운로드</button>' +
          '</div>' +
        '</div>' +
        '<div class="el-modules">' + (job.modules || []).map(function (m, i) {
          var d = (store().special || {})[job.id] || [];
          var dn = !!d[i];
          return '<button class="el-module' + (dn ? ' done' : '') + '" data-el-act="playjob" data-job="' + esc(job.id) + '" data-module="' + i + '">' +
            '<span class="el-module-no">' + (i + 1) + '</span>' +
            '<span class="el-module-t"><b>' + esc(m.title || ('제' + (i + 9) + '교시')) + '</b><span>' + (m.slides || []).length + '장 · ' + (m.minutes || 50) + '분</span></span>' +
            '<span class="el-module-go">' + (dn ? '복습' : '학습') + ' →</span></button>';
        }).join('') + '</div>';
    });
  }

  /* ================================= 플레이어 ============================= */
  var A = $('#elAudio'), WIN = $('#elWin');

  function fitScale() {
    if (!WIN) return;
    var pl = $('#elPl'), stage = $('.el-pl-stage', pl);
    var w = stage.clientWidth, h = stage.clientHeight;
    var wide = window.innerWidth >= 900;
    if (!wide) {
      pl.setAttribute('data-fit', 'fill');
      WIN.style.removeProperty('--el-scale');
      return;
    }
    pl.setAttribute('data-fit', 'scale');
    var s = Math.min((w - 40) / 1280, (h - 40) / 720, 1.45);
    WIN.style.setProperty('--el-scale', String(Math.max(0.4, s)));
  }
  /* 도해 카드가 남는 세로 공간을 채우게 한다(슬라이드는 한 장 중심).
     본문 스크롤 영역의 남는 높이를 px로 재서 #elFig 의 min-height 로 준다. */
  function fitFigure() {
    var body = $('.el-body'), main = $('.el-main'), fig = $('#elFig');
    if (!body || !main || !fig) return;
    fig.style.minHeight = '';
    var br = body.getBoundingClientRect(), mr = main.getBoundingClientRect();
    var k = body.clientHeight ? (br.height / body.clientHeight) : 1;
    if (!k) k = 1;
    var av = (br.bottom - mr.top) / k - 14;
    if (av > 140) fig.style.minHeight = Math.round(av) + 'px';
  }
  window.addEventListener('resize', function () { fitScale(); setTimeout(fitFigure, 60); });
  window.addEventListener('orientationchange', function () { setTimeout(fitScale, 220); });

  function openPlayer(track, opt) {
    opt = opt || {};
    S.track = track;
    if (track === 'hire8') { S.lesson = opt.lesson || 1; S.guide = false; }
    else { S.jobId = opt.jobId; S.module = opt.module || 0; S.guide = true; }

    $('#elPl').classList.add('on');
    document.body.classList.add('el-playing');
    $('#elApp').setAttribute('hidden', '');
    fitScale();
    loadDeck().then(function () {
      S.idx = 0;
      applySlide(true);
      if (!S.guide) { setTimeout(function () { play(); }, 420); }
    });
  }
  function closePlayer() {
    stopAll();
    $('#elPl').classList.remove('on');
    document.body.classList.remove('el-playing');
    $('#elApp').removeAttribute('hidden');
    setTab(S.tab === 'course' ? 'course' : 'catalog');
  }

  function loadDeck() {
    var p = S.track === 'hire8'
      ? getLesson(S.lesson).then(function (doc) {
          S.slides = normHire8(doc, S.lesson);
          S.lessonTitle = (DATA.index && (DATA.index.lessons || []).filter(function (l) { return l.no === S.lesson; })[0] || {}).title || '';
          S.lessonSub = (DATA.index && (DATA.index.lessons || []).filter(function (l) { return l.no === S.lesson; })[0] || {}).sub || '';
        })
      : getJob(S.jobId).then(function (job) {
          S.slides = normJob(job, S.module);
          S.lessonTitle = (job.modules[S.module] || {}).title || '';
          S.lessonSub = job.short || '';
          S.job = job;
        });
    return p.then(function () {
      $('#elTopTitle').textContent = S.track === 'hire8' ? '채용 시 안전보건교육' : (S.job ? S.job.short || S.job.title : '특별교육');
      $('#elTopSub').textContent = S.track === 'hire8'
        ? ('제' + S.lesson + '교시 · ' + (S.lessonTitle || ''))
        : (S.lessonTitle || '');
      var seqChip = $('#elSeqChip');
      if (seqChip) seqChip.textContent = S.track === 'hire8'
        ? (S.lesson + ' / 8교시')
        : ((S.module + 1) + ' / 8교시');
      renderDrawer();
      return S.slides;
    });
  }

  function cur() { return S.slides[S.idx] || null; }

  /* --------- 슬라이드 렌더 --------- */
  function applySlide(fresh) {
    var s = cur();
    if (!s) return;
    S.cue = 0; S.playing = false;
    S.oxPick = {}; S.quizPick = {}; S.quizChecked = false;

    $('#elKick').innerHTML = '<span class="el-chip">' + esc(s.kick) + '</span>' +
      '<span class="n mono">' + (S.track === 'hire8' ? '제' + S.lesson + '교시' : '제' + (S.module + 9) + '교시') +
      ' · 슬라이드 ' + (S.idx + 1) + ' / ' + S.slides.length + '</span>' +
      (S.guide ? '' : '<span class="right chip el-chip line hide-sm">미리보기 모드</span>');
    $('#elKey').textContent = s.key || '';
    $('#elSub').textContent = s.sub || s.title || '';

    $('#elFig').innerHTML = renderVisual(s);
    $('#elOrder').innerHTML = renderOrder(s);
    $('#elCapWho').textContent = S.guide ? '📖 교안' : (S.voice === 'f' ? '🎙 여성 강사' : '🎙 남성 강사');
    $('#elCapCount').textContent = (s.cues ? s.cues.length : 0) + '문장';
    setCaption(s.cues.length ? s.cues[0][1] : (s.narration || ''), false);
    $('#elCprog').style.width = Math.round((S.idx + 1) / S.slides.length * 100) + '%';
    $('#elPrev').disabled = S.idx === 0;
    $('#elNext').disabled = false;
    $('#elNext small').textContent = '';
    $('#elPlay').setAttribute('aria-pressed', 'false');
    $('#elPlay').innerHTML = S.guide ? iconNext() : iconPlay();
    $('#elPlay').disabled = false;
    $('#elPlay').setAttribute('aria-label', S.guide ? '다음 문장' : '강사 해설 재생');
    $('#elPlay').title = S.guide ? '이 작업 교안은 자막·대본으로 학습합니다 — 누르면 다음 문장' : '강사 해설 재생';
    $('#elGuide').hidden = !S.guide;
    $('#elVoiceChip').textContent = S.guide ? '자막' : (S.voice === 'f' ? '여성' : '남성');
    $('#elRateChip').textContent = S.rate.toFixed(1) + 'x';

    A.pause();
    A.removeAttribute('src');
    if (!S.guide && s.audio && s.audio[S.voice]) {
      A.src = s.audioDir + S.voice + '-' + pad2(s.no) + '.mp3';
      A.playbackRate = S.rate;
      A.load();
    }
    updateHighlight();
    $('.el-body', ROOT).scrollTop = 0;
    fitFigure();
    if (fresh) { /* 첫 진입 */ }
    markSlideViewed();
  }

  function iconPlay() {
    return '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
  }
  function iconNext() {
    return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
  }
  function iconPause() {
    return '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="7" y="5" width="3.4" height="14" rx="1"/><rect x="13.6" y="5" width="3.4" height="14" rx="1"/></svg>';
  }

  /* 시각물(도해) ------------------------------------------------------ */
  function renderVisual(s) {
    var h = '';
    if (s.quiz) return '<div class="el-fig-in tall">' + renderQuiz(s) + '</div>';
    if (s.ox) return '<div class="el-fig-in tall">' + renderOx(s) + '</div>';
    if (s.photo && !s.visual) {
      return '<div class="el-fig-in"><figure class="el-photo"><img src="' + esc(assetUrl(s.photo.src)) + '" alt="' + esc(s.photo.alt || '') + '" loading="lazy">' +
        (s.photo.caption ? '<figcaption>' + esc(s.photo.caption) + '</figcaption>' : '') + '</figure></div>' +
        figCap(s, s.photo.tag || '사진');
    }
    var v = s.visual;
    if (v && v.items && v.items.length) {
      var t = v.type || 'steps';
      if (t === 'compare' || t === 'cycle') {
        h += '<div class="' + (t === 'cycle' ? 'el-cycle' : 'el-compare') + '">' + v.items.map(function (it, i) {
          return '<div class="el-cmp" data-cue="' + (it.cue != null ? it.cue : i) + '">' +
            '<h5>' + esc(it.label || '') + '</h5><p>' + esc(it.desc || '') + '</p></div>';
        }).join('') + '</div>';
      } else if (t === 'levels') {
        h += '<div class="el-levels">' + v.items.map(function (it, i) {
          return '<div class="el-level" data-cue="' + (it.cue != null ? it.cue : i) + '">' +
            '<b>' + esc(it.label || '') + '</b><span>' + esc(it.desc || '') + '</span></div>';
        }).join('') + '</div>';
      } else {
        h += '<div class="el-steps' + (v.items.length >= 5 ? ' two' : '') + '">' + v.items.map(function (it, i) {
          return '<div class="el-step" data-cue="' + (it.cue != null ? it.cue : i) + '">' +
            '<span class="n">' + (i + 1) + '</span><span><b>' + esc(it.label || '') + '</b>' +
            (it.desc ? '<span>' + esc(it.desc) + '</span>' : '') + '</span></div>';
        }).join('') + '</div>';
      }
      if (v.title) h = '<div class="el-vis-t">' + esc(v.title) + '</div>' + h;
    } else if (s.table) {
      h += renderTable(s.table);
    } else {
      /* 도해 데이터가 없는 장은 '지금 설명 중' 문장 카드로 보여 준다(본문에 해설 전문을 펼치지 않음) */
      h += '<div class="el-say"><b>지금 설명 중</b><p id="elSayTx">' + esc(s.cues.length ? s.cues[0][1] : s.narration || '') + '</p>' +
        '<div class="el-say-bar"><i id="elSayBar"></i></div></div>';
    }
    if (s.photo && s.visual) {
      h = '<div class="el-duo"><div class="el-vis">' + h + '</div>' +
        '<figure class="el-photo"><img src="' + esc(assetUrl(s.photo.src)) + '" alt="' + esc(s.photo.alt || '') + '" loading="lazy">' +
        (s.photo.caption ? '<figcaption>' + esc(s.photo.caption) + '</figcaption>' : '') + '</figure></div>';
    }
    return '<div class="el-fig-in">' + h + '</div>' + figCap(s, s.photo ? '사진 · 도해' : '도해');
  }

  function renderTable(t) {
    var head = t.head || t.header || t.cols || [];
    var rows = t.rows || [];
    if (!rows.length && Array.isArray(t)) rows = t;
    var h = '<table class="el-pp-tbl" style="width:100%;border-collapse:collapse;font-size:12.5px">';
    if (head && head.length) {
      h += '<thead><tr>' + head.map(function (c) { return '<th style="background:var(--hb-navy);color:#fff;text-align:left;padding:5px 7px">' + esc(typeof c === 'object' ? (c.label || c.t || '') : c) + '</th>'; }).join('') + '</tr></thead>';
    }
    h += '<tbody>' + rows.slice(0, 8).map(function (r) {
      var cells = Array.isArray(r) ? r : (r.cells || Object.values(r));
      return '<tr>' + cells.map(function (c) {
        return '<td style="border-bottom:1px solid #E8EEF6;padding:5px 7px">' + esc(typeof c === 'object' ? JSON.stringify(c) : c) + '</td>';
      }).join('') + '</tr>';
    }).join('') + '</tbody></table>';
    return h;
  }

  function figCap(s, kind) {
    var v = s.visual;
    var txt = (s.photo && s.photo.caption) || (v && v.title) || (s.cues.length ? s.cues[0][1] : '');
    return '<div class="el-figcap"><b>' + esc(kind || '도해') + '</b><span>' + esc(txt) + '</span></div>';
  }

  function renderOrder(s) {
    if (!s.cues || !s.cues.length) return '';
    return '<h4>설명 순서</h4><ol>' + s.cues.map(function (c, i) {
      return '<li data-cue="' + i + '"><span class="n">' + (i + 1) + '</span><span>' + esc(c[0]) + '</span></li>';
    }).join('') + '</ol>';
  }

  /* OX */
  function renderOx(s) {
    return '<div class="el-ox' + (s.ox.length >= 3 ? ' two' : '') + '">' + s.ox.map(function (q, i) {
      return '<div class="el-ox-q" data-ox="' + i + '"><p>' + esc(q.q) + '</p>' +
        '<div class="el-ox-btns">' +
          '<button class="el-ox-btn" data-ox-pick="' + i + '" data-v="true" aria-pressed="false">O</button>' +
          '<button class="el-ox-btn" data-ox-pick="' + i + '" data-v="false" aria-pressed="false">X</button>' +
        '</div><p class="el-ox-exp" hidden>' + esc(q.x || '') + '</p></div>';
    }).join('') + '</div>' + figCap(s, '판단 연습');
  }
  /* 퀴즈 */
  function renderQuiz(s) {
    return '<div class="el-quiz' + (s.quiz.length >= 3 ? ' two' : '') + '">' + s.quiz.map(function (q, i) {
      return '<div class="el-qz" data-qz="' + i + '"><p><b style="color:var(--hb-accent);font-family:var(--hb-font-mono)">' + (i + 1) + '.</b> ' + esc(q.q) + '</p>' +
        '<div class="opts">' + (q.o || []).map(function (o, j) {
          return '<button class="opt" data-qz-pick="' + i + '" data-v="' + j + '" aria-pressed="false">' + esc(o) + '</button>';
        }).join('') + '</div><p class="exp" hidden>' + esc(q.x || '') + '</p></div>';
    }).join('') + '</div>' +
      '<div class="el-quiz-foot"><button class="el-btn dark" id="elQuizCheck" disabled>채점하기</button>' +
      '<span class="res" id="elQuizRes"></span></div>' + figCap(s, '확인 퀴즈');
  }

  /* 자막·하이라이트 ------------------------------------------------ */
  function setCaption(text, idle) {
    var tx = $('#elCapTx');
    tx.textContent = text || '';
    tx.classList.toggle('idle', !!idle);
  }
  function toast(msg) {
    var tx = $('#elCapTx');
    if (!tx) return;
    var prev = tx.textContent;
    tx.textContent = msg;
    tx.classList.add('el-cap-toast');
    setTimeout(function () {
      tx.classList.remove('el-cap-toast');
      if (cur()) setCaption(cur().cues[S.cue] ? cur().cues[S.cue][1] : '', false);
      else tx.textContent = prev;
    }, 2600);
  }

  function cueTimes() {
    var s = cur();
    if (!s || !s.audio) return null;
    var a = s.audio[S.voice] || s.audio.f;
    return a ? a.slice(0, Math.max(1, s.cues.length)) : null;
  }

  function setCue(i, silent) {
    var s = cur(); if (!s) return;
    var n = s.cues.length || 1;
    S.cue = Math.max(0, Math.min(n - 1, i));
    updateHighlight();
    if (!S.guide) setCaption(s.cues[S.cue] ? s.cues[S.cue][1] : '', false);
    else setCaption(s.cues[S.cue] ? s.cues[S.cue][1] : '', false);
    if (!silent) syncScript();
  }

  function updateHighlight() {
    var s = cur(); if (!s) return;
    $$('[data-cue]', $('#elFig')).forEach(function (n) {
      n.classList.toggle('on', Number(n.getAttribute('data-cue')) === S.cue);
    });
    $$('[data-cue]', $('#elOrder')).forEach(function (n) {
      var i = Number(n.getAttribute('data-cue'));
      n.classList.toggle('on', i === S.cue);
      n.classList.toggle('done', i < S.cue);
    });
    var say = $('#elSayTx');
    if (say && s.cues[S.cue]) say.textContent = s.cues[S.cue][1];
    $('#elFig').classList.toggle('live', S.playing || S.guide);
  }

  function syncScript() {
    var box = $('#elSheetBody');
    if (!box || !box.querySelector('.el-script-s')) return;
    $$('.el-script-s', box).forEach(function (n) {
      n.classList.toggle('on', Number(n.getAttribute('data-ci')) === S.cue);
    });
  }

  /* 재생 ------------------------------------------------------------ */
  function play() {
    var s = cur(); if (!s) return;
    if (S.guide) { return; }
    if (!s.audio || !A.src) { toast(S.guide ? '교안 모드입니다' : '이 장의 음성 파일이 없습니다'); return; }
    A.playbackRate = S.rate;
    A.play().then(function () {
      S.playing = true;
      $('#elPlay').innerHTML = iconPause();
      $('#elPlay').setAttribute('aria-pressed', 'true');
      updateHighlight();
    }).catch(function () { toast('음성을 재생할 수 없습니다. 대본으로 학습하세요.'); });
  }
  function pause() {
    A.pause();
    S.playing = false;
    $('#elPlay').innerHTML = iconPlay();
    $('#elPlay').setAttribute('aria-pressed', 'false');
    updateHighlight();
  }
  function togglePlay() {
    var s = cur(); if (!s) return;
    if (S.guide) {
      /* 교안 모드: 재생 버튼이 '다음 문장' 역할 */
      if (S.cue < (s.cues.length - 1)) setCue(S.cue + 1);
      else next();
      return;
    }
    if (A.paused) play(); else pause();
  }

  A.addEventListener('timeupdate', function () {
    var s = cur(); if (!s) return;
    var tl = cueTimes(); if (!tl) return;
    var t = A.currentTime, i = 0;
    for (var k = 0; k < tl.length; k++) if (t + 0.04 >= tl[k]) i = k;
    if (i !== S.cue) setCue(i);
    var dur = isFinite(A.duration) && A.duration ? A.duration : (s.dur || 0);
    if (dur) $('#elSeekFill', ROOT).style.width = Math.min(100, t / dur * 100) + '%';
    var bar = $('#elSayBar');
    if (bar && dur) bar.style.width = Math.min(100, t / dur * 100) + '%';
  });
  A.addEventListener('ended', function () {
    S.playing = false;
    $('#elPlay').innerHTML = iconPlay();
    $('#elPlay').setAttribute('aria-pressed', 'false');
    var s = cur();
    if (s && (s.quiz || s.ox)) { updateHighlight(); return; }
    if (S.auto && S.idx < S.slides.length - 1) setTimeout(next, 1100);
    else updateHighlight();
  });
  A.addEventListener('error', function () {
    if (S.guide) return;
    toast('음성 파일을 불러오지 못했습니다 · 대본을 사용하세요');
  });

  function markSlideViewed() {
    var s = cur(); if (!s) return;
    if (S.track === 'hire8') return; /* 이수 처리는 퀴즈 합격에서 */
    var d = (store().special || {})[S.jobId] || [];
    d[S.module] = d[S.module] || false;
  }

  function next() {
    if (S.idx >= S.slides.length - 1) {
      finishLesson();
      return;
    }
    A.pause(); S.idx++; applySlide();
  }
  function prev() {
    if (S.idx === 0) return;
    A.pause(); S.idx--; applySlide();
  }
  function finishLesson() {
    A.pause(); S.playing = false;
    toast('마지막 장입니다 · 확인 퀴즈로 이수 여부를 확인하세요');
  }

  /* 목차 서랍 -------------------------------------------------------- */
  function renderDrawer() {
    var n = S.track === 'hire8' ? 8 : ((S.job && S.job.modules) || []).length || 8;
    var head = $('#elDrawerTitle');
    if (head) head.textContent = S.track === 'hire8' ? ('제' + S.lesson + '교시') : (S.lessonTitle || '작업 교안');
    var lessons = $('#elDrawerLessons');
    if (lessons) {
      var idx = (DATA.index && DATA.index.lessons) || [];
      if (S.track === 'hire8') {
        lessons.innerHTML = idx.map(function (L) {
          return '<button data-dl="' + L.no + '" class="' + (L.no === S.lesson ? 'on' : '') + '"><b>' + L.no + '</b><span>' + esc(L.title) + '</span></button>';
        }).join('');
      } else {
        lessons.innerHTML = ((S.job && S.job.modules) || []).map(function (m, i) {
          return '<button data-dm="' + i + '" class="' + (i === S.module ? 'on' : '') + '"><b>' + (i + 1) + '</b><span>' + esc((m.title || '').replace(/^제\d+교시\s*·\s*/, '')) + '</span></button>';
        }).join('');
      }
    }
    var box = $('#elDrawerSlides');
    if (box) {
      box.innerHTML = S.slides.map(function (s, i) {
        return '<button data-ds="' + i + '" class="' + (i === S.idx ? 'on' : '') + '"><b>' + (i + 1) + '</b><span>' + esc(s.key || s.title) + '</span></button>';
      }).join('');
    }
  }

  /* 시트: 대본·옵션 -------------------------------------------------- */
  function openSheet(kind) {
    var box = $('#elSheetBody'), title = $('#elSheetTitle'), sub = $('#elSheetSub');
    var s = cur(); if (!s) return;
    if (kind === 'script') {
      title.textContent = '강사 해설 대본';
      sub.textContent = (S.track === 'hire8' ? '제' + S.lesson + '교시' : '작업 교안') + ' · ' + (s.title || '');
      box.innerHTML = (s.cues || []).map(function (c, i) {
        return '<div class="el-script-s" data-ci="' + i + '"><span class="n">' + (i + 1) + '</span><p>' + esc(c[1]) + '</p></div>';
      }).join('') || '<p class="el-lead">대본이 없습니다.</p>';
      syncScript();
    } else {
      title.textContent = '재생 옵션';
      sub.textContent = '배속 · 목소리 · 자동 넘김';
      box.innerHTML = '' +
        (S.guide ? '<p class="el-opt-note">이 작업 교안은 자막·대본으로 학습합니다(음성 파일 미탑재).</p>' : '') +
        '<div class="el-opt-row"><b>배속</b><div class="seg">' +
          [0.8, 1, 1.25, 1.5].map(function (r) {
            return '<button data-rate="' + r + '" aria-pressed="' + (Math.abs(S.rate - r) < 0.001) + '">' + r.toFixed(1) + 'x</button>';
          }).join('') + '</div></div>' +
        '<div class="el-opt-row"><b>목소리</b><div class="seg">' +
          '<button data-voice="f" aria-pressed="' + (S.voice === 'f') + '">여성 · 부드러운 중간톤</button>' +
          '<button data-voice="m" aria-pressed="' + (S.voice === 'm') + '">남성 · 부드러운 중간톤</button>' +
        '</div></div>' +
        '<div class="el-opt-row"><b>자동 넘김</b><div class="seg">' +
          '<button data-auto="true" aria-pressed="' + S.auto + '">켜짐</button>' +
          '<button data-auto="false" aria-pressed="' + !S.auto + '">꺼짐</button>' +
        '</div></div>' +
        '<p class="el-opt-note">목소리를 바꿔도 지금 문장의 같은 지점에서 이어집니다. 자막은 음성 파일의 실제 문장 경계로 맞춥니다.</p>';
    }
    $('#elSheetWrap').classList.add('on');
  }
  function closeSheet() { $('#elSheetWrap').classList.remove('on'); }

  function setVoice(v) {
    if (S.voice === v || S.guide) return;
    var s = cur();
    var keepCue = S.cue, frac = 0, wasPlaying = !A.paused;
    var tl = cueTimes();
    if (tl && A.currentTime) {
      var st = tl[S.cue], en = (S.cue + 1 < tl.length) ? tl[S.cue + 1] : (A.duration || s.dur);
      frac = (A.currentTime - st) / Math.max(0.2, en - st);
    }
    S.voice = v;
    $('#elVoiceChip').textContent = v === 'f' ? '여성' : '남성';
    $('#elCapWho').textContent = v === 'f' ? '🎙 여성 강사' : '🎙 남성 강사';
    if (s && s.audio && s.audio[v] && !S.guide) {
      A.src = s.audioDir + v + '-' + pad2(s.no) + '.mp3';
      A.load();
      A.addEventListener('loadedmetadata', function once() {
        A.removeEventListener('loadedmetadata', once);
        var tl2 = (s.audio[v] || []);
        if (tl2[keepCue] != null) {
          var st2 = tl2[keepCue], en2 = tl2[keepCue + 1] != null ? tl2[keepCue + 1] : (tl2[tl2.length - 1] || 0);
          A.currentTime = st2 + Math.max(0, Math.min(1, frac)) * Math.max(0, en2 - st2);
        }
        A.playbackRate = S.rate;
        if (wasPlaying) A.play().catch(function () {});
      }, { once: true });
    }
    closeSheet();
  }
  function setRate(r) {
    S.rate = Number(r);
    A.playbackRate = S.rate;
    $('#elRateChip').textContent = S.rate.toFixed(1) + 'x';
    closeSheet();
  }
  function setAuto(v) { S.auto = (v === 'true' || v === true); closeSheet(); }

  /* 전체화면 -------------------------------------------------------- */
  function toggleFs() {
    var pl = $('#elPl');
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      return;
    }
    var req = pl.requestFullscreen || pl.webkitRequestFullscreen;
    if (req) {
      try { req.call(pl); } catch (e) { toast('이 브라우저는 전체화면이 제한됩니다'); }
    } else toast('이 브라우저는 전체화면이 제한됩니다');
  }

  /* ================================ PPT ================================ */
  function ppPages() {
    var pages = [];
    var isH = S.pptTrack === 'hire8';
    if (!S.deck) return pages;
    var slides = S.deck.slides || [];
    var title = isH ? ('채용 시 안전보건교육 · 제' + S.pptLesson + '교시') : (S.deck.job ? S.deck.job.title : '특별안전보건교육');
    var sub = isH ? ((DATA.index && (DATA.index.lessons || []).filter(function (l) { return l.no === S.pptLesson; })[0] || {}).title || '')
      : ((S.deck.job && S.deck.job.modules[S.pptModule]) || {}).title || '';

    pages.push({
      cover: true, kick: isH ? '채용 시 안전보건교육' : '특별안전보건교육',
      key: title, sub: sub,
      items: [
        { label: '근거', desc: isH ? '산업안전보건법 제29조 · 시행규칙 별표 4·5 제1호 다목' : (S.deck.job && (S.deck.job.legal_short || '')) || '시행규칙 별표 5 제1호 라목' },
        { label: '구성', desc: slides.length + '장 · 해설 약 40분 + 확인 퀴즈 약 10분' },
        { label: '강사 대본', desc: '각 슬라이드 노트에 해설 전문이 들어 있습니다' }
      ],
      notes: title + '\n\n' + (sub || '') + '\n\n' + slides.map(function (s, i) { return (i + 1) + '. ' + (s.sub || s.key || s.title); }).join('\n')
    });

    slides.forEach(function (s) {
      var items = [];
      if (s.visual && s.visual.items) {
        s.visual.items.forEach(function (it) { items.push({ label: it.label || '', desc: it.desc || '' }); });
      } else {
        (s.cues || []).forEach(function (c) { items.push({ label: c[0], desc: c[1] }); });
      }
      if (s.ox) items = s.ox.map(function (q) { return { label: (q.a ? 'O' : 'X'), desc: q.q }; });
      if (s.quiz) items = s.quiz.map(function (q, i) { return { label: String(i + 1), desc: q.q }; });
      pages.push({
        kick: s.kick || '', key: s.key || s.title || '', sub: s.title || '',
        items: items.slice(0, 6), img: (s.photo && s.photo.src) || '',
        notes: (s.title ? '[' + s.title + ']\n\n' : '') + (s.narration || (s.cues || []).map(function (c) { return c[1]; }).join(' '))
      });
    });

    pages.push({
      kick: '출처', key: '법령 · 출처', sub: isH ? '산업안전보건법 · 시행규칙' : '산업안전보건법 시행규칙 별표 5',
      items: [
        { label: '법', desc: '산업안전보건법 제29조, 제6조, 제52조, 제54조, 제164조' },
        { label: '규칙', desc: '시행규칙 제26조 · 별표 4(교육시간) · 별표 5 제1호 다목·라목(교육내용)' },
        { label: '안내', desc: '본 교안은 K HSE insight HUB 자체 교육자료이며 법정 교육기관 지정 과정이 아닙니다.' }
      ],
      notes: '출처 정리 슬라이드입니다.'
    });
    return pages;
  }

  function renderPptPage(p, big) {
    if (p.cover) {
      return '<div class="el-slide16-in" style="background:linear-gradient(150deg,#0B6E8C,#0A5F7A 55%,#0F172A);color:#fff;justify-content:space-between">' +
        '<div class="el-pp-kick" style="color:#BFE3EF"><span class="el-chip" style="background:rgba(255,255,255,.16);color:#fff;border-color:rgba(255,255,255,.24)">' + esc(p.kick) + '</span>HSE-HUB · 안전보건교육</div>' +
        '<div style="display:flex;flex-direction:column;gap:2%;margin:auto 0">' +
        '<div class="el-pp-key" style="color:#fff">' + esc(p.key) + '</div>' +
        '<div class="el-pp-sub" style="color:#CFE7F1">' + esc(p.sub || '') + '</div>' +
        '<div class="el-pp-body" style="margin-top:3%">' + (p.items || []).map(function (it) {
          return '<div class="el-pp-li" style="background:rgba(255,255,255,.12);color:#EAF6FB"><b style="color:#9FE0F2">' + esc(it.label) + '</b><span class="d" style="color:#D6E9F2">' + esc(it.desc) + '</span></div>';
        }).join('') + '</div></div>' +
        '<div class="el-pp-foot" style="border-top-color:rgba(255,255,255,.2);color:#BFE3EF"><span>HSE-HUB · 안전보건교육 교안</span><span class="mono">' + (big || '') + '</span></div></div>';
    }
    var body = '';
    if (p.img) {
      body = '<div class="el-pp-img"><img src="' + esc(p.img) + '" alt=""></div>';
    } else {
      body = (p.items || []).map(function (it, i) {
        return '<div class="el-pp-li"><b>' + (it.label ? esc(it.label) : (i + 1)) + '</b><span class="d">' + esc(it.desc) + '</span></div>';
      }).join('');
    }
    return '<div class="el-slide16-in">' +
      '<div class="el-pp-kick"><span class="el-chip">' + esc(p.kick) + '</span></div>' +
      '<div class="el-pp-key">' + esc(p.key) + '</div>' +
      (p.sub ? '<div class="el-pp-sub">' + esc(p.sub) + '</div>' : '') +
      '<div class="el-pp-body">' + body + '</div>' +
      '<div class="el-pp-foot"><span>HSE-HUB · ' + esc(p.kick) + '</span><span class="mono">' + (big || '') + '</span></div>' +
      '</div>';
  }

  function renderPptView() {
    var wrap = $('#elPpt');
    if (!wrap) return;
    wrap.innerHTML = '<div class="el-lead">PPT를 준비하고 있습니다…</div>';
    var p = (S.pptTrack === 'hire8')
      ? getLesson(S.pptLesson).then(function (doc) {
          S.deck = { slides: normHire8(doc, S.pptLesson), track: 'hire8' };
        })
      : getJob(S.pptJobId).then(function (job) {
          S.deck = { slides: normJob(job, S.pptModule), track: 'special', job: job };
        });

    p.then(function () {
      getIndex().then(function (idx) {
        var pages = ppPages();
        if (S.pptIdx >= pages.length) S.pptIdx = 0;
        var isH = S.pptTrack === 'hire8';
        var chips = isH
          ? (idx.lessons || []).map(function (L) {
              return '<button class="el-lchip" data-ppt-lesson="' + L.no + '" aria-pressed="' + (L.no === S.pptLesson) + '">제' + L.no + '교시</button>';
            }).join('')
          : ((S.deck.job && S.deck.job.modules) || []).map(function (m, i) {
              return '<button class="el-lchip" data-ppt-module="' + i + '" aria-pressed="' + (i === S.pptModule) + '">' + (i + 1) + '교시</button>';
            }).join('');

        wrap.innerHTML = '' +
          '<div class="el-ppt-top">' +
            '<span class="el-chip navy">PPT 보기</span>' +
            '<span class="el-count">' + (isH ? ('채용 시 안전보건교육 · 제' + S.pptLesson + '교시') : esc((S.deck.job && S.deck.job.short) || '특별교육')) + '</span>' +
            '<div class="el-lchips">' + chips + '</div>' +
            '<button class="el-btn" data-el-act="ppttrack" data-track="hire8">채용 시 8교시</button>' +
            '<button class="el-btn" data-el-act="ppttrack" data-track="special">특별교육 39</button>' +
          '</div>' +
          '<p class="el-ppt-note">슬라이드를 PPT 한 장씩 크게 봅니다. 방향키·옆 버튼·밀어서 넘기고, 「발표 시작」을 누르면 전체화면으로 발표합니다. ' +
            '내려받은 .pptx에는 사진·표와 함께 <b>강사 대본이 슬라이드 노트</b>로 들어갑니다.</p>' +
          '<div class="el-ppt-top" style="position:static;margin-bottom:10px">' +
            '<button class="el-btn primary" id="elPptDl">⬇ 이 교시 PPT</button>' +
            '<button class="el-btn" id="elPptDlAll">⬇ ' + (isH ? '전체 8교시 PPT' : '이 작업 8교시 PPT') + '</button>' +
            '<button class="el-btn dark" id="elPptPresent">▶ 발표 시작</button>' +
            '<span class="el-ppt-file" id="elPptFile"></span>' +
          '</div>' +
          '<div id="elPptStage"></div>' +
          '<div class="el-pp-nav">' +
            '<button class="el-btn" id="elPptPrev">‹ 이전</button>' +
            '<span class="n" id="elPptNo">' + (S.pptIdx + 1) + ' / ' + pages.length + '장</span>' +
            '<span class="sp"></span>' +
            '<button class="el-btn" id="elPptNext">다음 ›</button>' +
          '</div>' +
          '<div class="el-pp-list" id="elPptList"></div>';

        paintPpt();
        bindPpt();
      });
    }).catch(function (e) {
      wrap.innerHTML = '<div class="el-lead">PPT 데이터를 불러오지 못했습니다. (' + esc(e.message) + ')</div>';
    });
  }

  function paintPpt() {
    var pages = ppPages();
    var stage = $('#elPptStage');
    if (!stage) return;
    stage.innerHTML = '<div class="el-slide16"><div class="el-slide16-in" style="padding:0">' +
      renderPptPage(pages[S.pptIdx] || {}, (S.pptIdx + 1) + ' / ' + pages.length) + '</div></div>';
    $('#elPptNo').textContent = (S.pptIdx + 1) + ' / ' + pages.length + '장';
    var list = $('#elPptList');
    if (list) {
      list.innerHTML = pages.map(function (p, i) {
        return '<button class="el-pp-item" data-ppt="' + i + '" aria-current="' + (i === S.pptIdx) + '">' +
          '<b>' + (i + 1) + '</b><span>' + esc(p.cover ? ('표지 · ' + p.key) : p.key) + '</span></button>';
      }).join('');
    }
  }

  function bindPpt() {
    $$('[data-ppt-lesson]').forEach(function (b) {
      b.addEventListener('click', function () { S.pptLesson = Number(b.getAttribute('data-ppt-lesson')); S.pptIdx = 0; S.deck = null; renderPptView(); });
    });
    $$('[data-ppt-module]').forEach(function (b) {
      b.addEventListener('click', function () { S.pptModule = Number(b.getAttribute('data-ppt-module')); S.pptIdx = 0; S.deck = null; renderPptView(); });
    });
    $$('[data-ppt]').forEach(function (b) {
      b.addEventListener('click', function () { S.pptIdx = Number(b.getAttribute('data-ppt')); paintPpt(); bindPptListOnly(); });
    });
    $('#elPptPrev').addEventListener('click', function () { S.pptIdx = Math.max(0, S.pptIdx - 1); paintPpt(); bindPptListOnly(); });
    $('#elPptNext').addEventListener('click', function () { S.pptIdx = Math.min(ppPages().length - 1, S.pptIdx + 1); paintPpt(); bindPptListOnly(); });
    $('#elPptPresent').addEventListener('click', function () { startPresent(); });
    $('#elPptDl').addEventListener('click', function () { downloadPptx(false); });
    $('#elPptDlAll').addEventListener('click', function () { downloadPptx(true); });
    bindPptListOnly();
  }
  function bindPptListOnly() {
    $$('[data-ppt]').forEach(function (b) {
      b.addEventListener('click', function () { S.pptIdx = Number(b.getAttribute('data-ppt')); paintPpt(); bindPptListOnly(); });
    });
  }

  /* 발표(전체화면) */
  function startPresent() {
    var p = $('#elPresent');
    p.innerHTML = '<div class="el-present-stage" id="elPresStage"></div>' +
      '<div class="el-present-bar"><span class="n" id="elPresNo"></span><span class="sp" style="flex:1"></span>' +
      '<button class="el-btn" id="elPresPrev">‹</button><button class="el-btn" id="elPresNext">›</button>' +
      '<button class="el-btn" id="elPresX">✕ 종료</button></div>';
    p.classList.add('on');
    paintPresent();
    $('#elPresPrev').addEventListener('click', function () { S.pptIdx = Math.max(0, S.pptIdx - 1); paintPresent(); });
    $('#elPresNext').addEventListener('click', function () { S.pptIdx = Math.min(ppPages().length - 1, S.pptIdx + 1); paintPresent(); });
    $('#elPresX').addEventListener('click', function () { setPresent(false); });
    var req = p.requestFullscreen || p.webkitRequestFullscreen;
    if (req) { try { req.call(p); } catch (e) {} }
    document.addEventListener('keydown', presentKeys);
  }
  function presentKeys(e) {
    if (!$('#elPresent').classList.contains('on')) return;
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { S.pptIdx = Math.min(ppPages().length - 1, S.pptIdx + 1); paintPresent(); e.preventDefault(); }
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') { S.pptIdx = Math.max(0, S.pptIdx - 1); paintPresent(); e.preventDefault(); }
    if (e.key === 'Escape') setPresent(false);
  }
  function paintPresent() {
    var pages = ppPages();
    var st = $('#elPresStage');
    if (!st) return;
    st.innerHTML = '<div class="el-slide16"><div class="el-slide16-in" style="padding:0">' +
      renderPptPage(pages[S.pptIdx] || {}, '') + '</div></div>';
    $('#elPresNo').textContent = (S.pptIdx + 1) + ' / ' + pages.length;
    $('#elPptStage') && paintPpt();
  }
  function setPresent(on) {
    var p = $('#elPresent');
    if (!p) return;
    if (on) { p.classList.add('on'); return; }
    p.classList.remove('on');
    document.removeEventListener('keydown', presentKeys);
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
  }

  /* .pptx 내려받기 (강사 대본 = 슬라이드 노트) */
  function ensurePptx() {
    if (window.PptxGenJS) return Promise.resolve(true);
    if (window.HSELibs && HSELibs.load) {
      return window.HSELibs.load('pptx').then(function (ok) { return !!ok && !!window.PptxGenJS; }, function () { return false; });
    }
    return new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = 'vendor/pptxgenjs/pptxgen.bundle-3.12.0.js';
      s.onload = function () { resolve(!!window.PptxGenJS); };
      s.onerror = function () { resolve(false); };
      document.head.appendChild(s);
    });
  }

  function buildPptx(pages, meta) {
    var pptx = new window.PptxGenJS();
    pptx.layout = 'LAYOUT_16x9';
    pptx.author = 'HSE-Hub';
    pptx.company = 'HSE-Hub';
    pptx.subject = '안전보건교육 교안';
    pptx.title = meta.title;

    pages.forEach(function (p, i) {
      var s = pptx.addSlide();
      if (p.cover) {
        s.background = { color: '0B6E8C' };
        s.addText(p.kick, { x: 0.6, y: 0.45, w: 9, h: 0.3, fontSize: 11, bold: true, color: 'CFE7F1', charSpacing: 1 });
        s.addText(p.key, { x: 0.6, y: 1.5, w: 9, h: 1.4, fontSize: 30, bold: true, color: 'FFFFFF', lineSpacingMultiple: 1.05 });
        if (p.sub) s.addText(p.sub, { x: 0.6, y: 2.95, w: 9, h: 0.5, fontSize: 15, bold: true, color: 'D6E9F2' });
        var y0 = 3.7;
        (p.items || []).forEach(function (it, k) {
          s.addText(it.label + '  ' + it.desc, { x: 0.6, y: y0 + k * 0.52, w: 9, h: 0.46, fontSize: 12, color: 'EAF6FB' });
        });
      } else {
        s.background = { color: 'FFFFFF' };
        s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 10, h: 0.09, fill: { color: '0B6E8C' } });
        s.addText(p.kick || '', { x: 0.55, y: 0.28, w: 3.6, h: 0.3, fontSize: 10.5, bold: true, color: '0B6E8C', charSpacing: 1 });
        s.addText(p.key || '', { x: 0.55, y: 0.62, w: 8.9, h: 1.15, fontSize: 27, bold: true, color: '0F172A', lineSpacingMultiple: 1.02, valign: 'top' });
        if (p.sub) s.addText(p.sub, { x: 0.55, y: 1.8, w: 8.9, h: 0.4, fontSize: 13, bold: true, color: '5B6B82' });
        var top = 2.35;
        if (p.img) {
          try { s.addImage({ path: p.img, x: 0.55, y: top, w: 8.9, h: 2.85, sizing: { type: 'contain', w: 8.9, h: 2.85 } }); } catch (e) {}
        } else {
          (p.items || []).slice(0, 6).forEach(function (it, k) {
            s.addText([
              { text: (it.label ? it.label + '  ' : ''), options: { bold: true, color: '0B6E8C' } },
              { text: it.desc || '', options: { color: '142033' } }
            ], {
              x: 0.55, y: top + k * 0.75, w: 8.9, h: 0.68, fontSize: 12.5,
              fill: { color: 'F3F6FB' }, line: { color: 'E8EEF6', width: 0.6 }, valign: 'middle'
            });
          });
        }
        s.addText('HSE-HUB · ' + (p.kick || '안전보건교육'), { x: 0.55, y: 5.24, w: 5, h: 0.26, fontSize: 9, color: '71809A' });
        s.addText((i + 1) + ' / ' + pages.length, { x: 8.4, y: 5.24, w: 1, h: 0.26, fontSize: 9, color: '71809A', align: 'right' });
      }
      if (p.notes) s.addNotes(p.notes);
    });
    return pptx;
  }

  function downloadPptx(all) {
    var btn = all ? $('#elPptDlAll') : $('#elPptDl');
    var file = $('#elPptFile');
    ensurePptx().then(function (ok) {
      if (!ok) { alert('PPT 생성 도구를 불러오지 못했습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.'); return; }
      if (!all) {
        var pages = ppPages();
        var name = fileName();
        if (btn) btn.disabled = true;
        if (file) file.textContent = 'PPT를 만드는 중…';
        buildPptx(pages, { title: name }).writeFile({ fileName: name + '.pptx' }).then(function () {
          if (btn) btn.disabled = false;
          if (file) file.textContent = name + '.pptx · ' + pages.length + '장 · 강사 대본 노트 포함';
        }).catch(function (e) {
          if (btn) btn.disabled = false;
          if (file) file.textContent = 'PPT 생성 실패: ' + e.message;
        });
        return;
      }
      /* 전체: 교시를 이어 붙인다 */
      var isH = S.pptTrack === 'hire8';
      var jobs = [];
      if (isH) { for (var n = 1; n <= 8; n++) jobs.push(getLesson(n)); }
      else { var mods = (S.deck.job && S.deck.job.modules) || []; for (var m = 0; m < mods.length; m++) jobs.push(Promise.resolve(m)); }

      if (file) file.textContent = '전체 PPT를 만드는 중…';
      if (btn) btn.disabled = true;
      Promise.all(jobs).then(function (res) {
        var pages = [];
        res.forEach(function (doc, i) {
          if (isH) {
            S.deck = { slides: normHire8(doc, i + 1) };
            S.pptLesson = i + 1;
          } else {
            S.deck = { slides: normJob(S.deck.job, i), job: S.deck.job };
            S.pptModule = i;
          }
          pages = pages.concat(ppPages());
        });
        var name = isH ? '채용시_안전보건교육_전체8교시' : ('특별교육_' + safeName((S.deck.job && S.deck.job.short) || '작업') + '_전체8교시');
        return buildPptx(pages, { title: name }).writeFile({ fileName: name + '.pptx' }).then(function () {
          if (btn) btn.disabled = false;
          if (file) file.textContent = name + '.pptx · ' + pages.length + '장 · 강사 대본 노트 포함';
        });
      }).catch(function (e) {
        if (btn) btn.disabled = false;
        if (file) file.textContent = 'PPT 생성 실패: ' + e.message;
      });
    });
  }

  function fileName() {
    if (S.pptTrack === 'hire8') {
      var L = ((DATA.index && DATA.index.lessons) || []).filter(function (l) { return l.no === S.pptLesson; })[0] || {};
      return '채용시_안전보건교육_제' + S.pptLesson + '교시_' + safeName(L.title || '') + '_' + safeName(L.sub || '');
    }
    var job = S.deck.job || {};
    var mod = (job.modules || [])[S.pptModule] || {};
    return '특별교육_' + safeName(job.short || job.title) + '_' + safeName((mod.title || '').replace(/^제\d+교시\s*·\s*/, ''));
  }

  /* ============================== 이벤트 ============================== */
  function stopAll() {
    try { A.pause(); A.removeAttribute('src'); } catch (e) {}
    S.playing = false;
    setPresent(false);
  }

  ROOT.addEventListener('click', function (e) {
    var t = e.target.closest('[data-el-act], [data-el-tab], [data-el-cat], [data-dl], [data-dm], [data-ds], [data-rate], [data-voice], [data-auto], [data-ox-pick], [data-qz-pick], [data-ci]');
    if (!t) return;
    /* 탭 */
    if (t.hasAttribute('data-el-tab')) { setTab(t.getAttribute('data-el-tab')); return; }
    if (t.hasAttribute('data-el-cat')) return; /* 별도 핸들러 */
    if (t.hasAttribute('data-ci')) {
      var ci = Number(t.getAttribute('data-ci'));
      setCue(ci);
      var tl = cueTimes();
      if (tl && S.voice) { try { A.currentTime = tl[ci] + 0.02; } catch (err) {} }
      return;
    }
    if (t.hasAttribute('data-rate')) { setRate(t.getAttribute('data-rate')); return; }
    if (t.hasAttribute('data-voice')) { setVoice(t.getAttribute('data-voice')); return; }
    if (t.hasAttribute('data-auto')) { setAuto(t.getAttribute('data-auto')); return; }
    if (t.hasAttribute('data-ox-pick')) { pickOx(t); return; }
    if (t.hasAttribute('data-qz-pick')) { pickQz(t); return; }
    if (t.hasAttribute('data-dl')) { switchLesson(Number(t.getAttribute('data-dl'))); return; }
    if (t.hasAttribute('data-dm')) { switchModule(Number(t.getAttribute('data-dm'))); return; }
    if (t.hasAttribute('data-ds')) { gotoSlide(Number(t.getAttribute('data-ds'))); return; }

    var act = t.getAttribute('data-el-act');
    if (act === 'tab') { setTab(t.getAttribute('data-tab')); return; }
    if (act === 'play') { openPlayer('hire8', { lesson: Number(t.getAttribute('data-lesson') || 1) }); return; }
    if (act === 'job') { S.jobId = t.getAttribute('data-job'); S.module = 0; S.track = 'special'; setTab('course'); return; }
    if (act === 'playjob') {
      S.jobId = t.getAttribute('data-job');
      openPlayer('special', { jobId: S.jobId, module: Number(t.getAttribute('data-module') || 0) });
      return;
    }
    if (act === 'ppt') { S.pptTrack = 'hire8'; S.pptLesson = 1; S.pptIdx = 0; S.deck = null; setTab('ppt'); return; }
    if (act === 'pptjob') {
      S.pptTrack = 'special'; S.pptJobId = t.getAttribute('data-job'); S.pptModule = Number(t.getAttribute('data-module') || 0); S.pptIdx = 0; S.deck = null; setTab('ppt'); return;
    }
    if (act === 'ppttrack') {
      S.pptTrack = t.getAttribute('data-track'); S.pptIdx = 0; S.deck = null;
      if (S.pptTrack === 'special' && !S.pptJobId) {
        getCatalog().then(function (c) { S.pptJobId = (c.courses[0] || {}).id; S.pptModule = 0; renderPptView(); });
        return;
      }
      renderPptView(); return;
    }
  });

  function pickOx(btn) {
    var s = cur(); if (!s || !s.ox) return;
    var i = Number(btn.getAttribute('data-ox-pick'));
    var v = btn.getAttribute('data-v') === 'true';
    S.oxPick[i] = v;
    var card = $('[data-ox="' + i + '"]', $('#elFig'));
    $$('[data-ox-pick="' + i + '"]', card).forEach(function (b) {
      b.setAttribute('aria-pressed', String(b === btn));
    });
    var correct = (s.ox[i].a === v);
    card.classList.toggle('ok', correct);
    card.classList.toggle('no', !correct);
    var exp = $('.el-ox-exp', card);
    if (exp) exp.hidden = false;
  }
  function pickQz(btn) {
    var s = cur(); if (!s || !s.quiz) return;
    if (S.quizChecked) return;
    var i = Number(btn.getAttribute('data-qz-pick'));
    S.quizPick[i] = Number(btn.getAttribute('data-v'));
    $$('[data-qz-pick="' + i + '"]', $('#elFig')).forEach(function (b) { b.setAttribute('aria-pressed', String(b === btn)); });
    var chk = $('#elQuizCheck');
    if (chk) chk.disabled = Object.keys(S.quizPick).length < s.quiz.length;
    if (chk && !chk.dataset.bound) {
      chk.dataset.bound = '1';
      chk.addEventListener('click', checkQuiz);
    }
  }
  function checkQuiz() {
    var s = cur(); if (!s || !s.quiz) return;
    S.quizChecked = true;
    var right = 0;
    s.quiz.forEach(function (q, i) {
      var card = $('[data-qz="' + i + '"]', $('#elFig'));
      var ok = S.quizPick[i] === q.a;
      if (ok) right++;
      card.classList.toggle('ok', ok);
      card.classList.toggle('no', !ok);
      var exp = $('.exp', card);
      if (exp) exp.hidden = false;
    });
    var res = $('#elQuizRes');
    var pass = right >= 3;
    if (res) res.textContent = right + ' / ' + s.quiz.length + ' 정답 · ' + (pass ? '이수 완료' : '다시 풀어 보세요');
    if (pass) {
      if (S.track === 'hire8') markDone('hire8', S.lesson, true);
      else {
        var d = (store().special || {})[S.jobId] || [];
        d[S.module] = true;
        markDone('special', S.jobId, d);
      }
      toast('이수 완료로 기록했습니다');
    }
  }

  function switchLesson(n) {
    if (S.track === 'hire8') { openPlayer('hire8', { lesson: n }); }
    $('#elDrawer').classList.remove('on'); $('#elScrim').classList.remove('on');
  }
  function switchModule(i) {
    openPlayer('special', { jobId: S.jobId, module: i });
    $('#elDrawer').classList.remove('on'); $('#elScrim').classList.remove('on');
  }
  function gotoSlide(i) {
    if (i === S.idx) { $('#elDrawer').classList.remove('on'); $('#elScrim').classList.remove('on'); return; }
    A.pause(); S.idx = i; applySlide();
    renderDrawer();
    $('#elDrawer').classList.remove('on'); $('#elScrim').classList.remove('on');
  }

  /* 상단·도크 버튼 */
  $('#elClose').addEventListener('click', closeEL);
  $('#elPlClose').addEventListener('click', closePlayer);
  $('#elPlay').addEventListener('click', togglePlay);
  $('#elPrev').addEventListener('click', prev);
  $('#elNext').addEventListener('click', next);
  $('#elScriptBtn').addEventListener('click', function () { openSheet('script'); });
  $('#elRateChip').addEventListener('click', function () { openSheet('opt'); });
  $('#elVoiceChip').addEventListener('click', function () { openSheet('opt'); });
  $('#elOptBtn').addEventListener('click', function () { openSheet('opt'); });
  $('#elSheetX').addEventListener('click', closeSheet);
  $('#elSheetDim').addEventListener('click', closeSheet);
  $('#elToc').addEventListener('click', function () {
    var d = $('#elDrawer'); d.classList.toggle('on');
    $('#elScrim').classList.toggle('on', d.classList.contains('on'));
  });
  $('#elTocX').addEventListener('click', function () { $('#elDrawer').classList.remove('on'); $('#elScrim').classList.remove('on'); });
  $('#elScrim').addEventListener('click', function () { $('#elDrawer').classList.remove('on'); $('#elScrim').classList.remove('on'); });
  $('#elFs').addEventListener('click', toggleFs);
  $('#elAi').addEventListener('click', function () {
    var fab = document.getElementById('hseAgentFab');
    if (fab) fab.click(); else toast('HSE AI를 여는 버튼을 찾지 못했습니다');
  });
  $('#elMore').addEventListener('click', function () { openSheet('opt'); });

  /* 목차 버튼 위임 */
  ROOT.addEventListener('click', function (e) {
    var b = e.target.closest('[data-dl],[data-dm],[data-ds]');
    if (!b) return;
    if (b.hasAttribute('data-dl')) switchLesson(Number(b.getAttribute('data-dl')));
    else if (b.hasAttribute('data-dm')) switchModule(Number(b.getAttribute('data-dm')));
    else gotoSlide(Number(b.getAttribute('data-ds')));
  });

  /* 키보드 */
  document.addEventListener('keydown', function (e) {
    if (!ROOT.classList.contains('on')) return;
    var inPlayer = $('#elPl').classList.contains('on');
    var tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if (S.tab === 'ppt' && !inPlayer) {
      if (e.key === 'ArrowRight') { S.pptIdx = Math.min(ppPages().length - 1, S.pptIdx + 1); paintPpt(); bindPptListOnly(); e.preventDefault(); }
      if (e.key === 'ArrowLeft') { S.pptIdx = Math.max(0, S.pptIdx - 1); paintPpt(); bindPptListOnly(); e.preventDefault(); }
      return;
    }
    if (!inPlayer) return;
    if (e.key === 'ArrowRight') { next(); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { prev(); e.preventDefault(); }
    if (e.key === ' ') { togglePlay(); e.preventDefault(); }
    if (e.key === 'Escape') {
      if ($('#elSheetWrap').classList.contains('on')) { closeSheet(); return; }
      if ($('#elDrawer').classList.contains('on')) { $('#elDrawer').classList.remove('on'); $('#elScrim').classList.remove('on'); return; }
      closePlayer();
    }
  });

  /* 바깥에서 여는 공개 API */
  window.EL = {
    open: openEL,
    close: closeEL,
    playLesson: function (n) { ROOT.classList.add('on'); document.body.classList.add('el-open'); openPlayer('hire8', { lesson: n || 1 }); },
    ppt: function (tab) { ROOT.classList.add('on'); document.body.classList.add('el-open'); setTab(tab || 'ppt'); }
  };

  /* 해시 진입(#lecture, #lecture/ppt, #lecture/special) */
  function fromHash() {
    var h = location.hash || '';
    if (h.indexOf('#lecture') !== 0) return;
    var rest = h.replace('#lecture', '').replace(/^\//, '');
    openEL(rest === 'ppt' ? 'ppt' : (rest === 'special' ? 'special' : (rest === 'course' ? 'course' : 'catalog')));
  }
  window.addEventListener('hashchange', fromHash);
  if (document.readyState !== 'loading') fromHash();
  else document.addEventListener('DOMContentLoaded', fromHash);
})();
