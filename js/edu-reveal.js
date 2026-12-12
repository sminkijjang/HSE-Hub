/* ============================================================
   edu-reveal.js — 강사 해설 문장 ↔ 슬라이드 항목 1:1 앵커링
   ------------------------------------------------------------
   순차 등장(PPT식 fade-in)의 "언제 띄울지"만 계산하는 순수 모듈.
   DOM을 모르고 텍스트만 받아서 계획(plan)을 돌려준다.

   규칙
   1) 항목 텍스트에서 고유 식별 키워드를 먼저 뽑는다.
      조문(제15조·별표 4·중처법 제4조), 따옴표 용어, 수치(8시간·6개월·50%),
      라틴 약어(MSDS·LOTO), 핵심 명사.
   2) 나레이션 문장마다 식별 키워드 일치를 강하게, 일반 명사 겹임을 약하게
      (문장 빈도 IDF로) 점수화한다. 수치는 표기가 달라도("50%" ↔ "50퍼센트")
      같은 값으로 보고 찾는다.
   3) 여러 항목을 한꺼번에 나열하는 "목록 문장"("…제1조, 제2조, 제15조 그리고
      제16조입니다")은 개별 항목의 앵커로 쓰지 않는다. 그 문장 말고 다른 문장이
      없을 때만 쓴다.
   4) 항목이 묶인 블록(포인트 목록·표·카드) 단위로 순서를 지킨다. 블록이 다르면
      서로의 순서에 묶이지 않는다(포인트가 표보다 늦게 설명되어도 표가 밀리지 않음).
      표 행만은 예외로, 나레이션이 표를 건너뛰며 설명해도 그 행이 말해지는
      시점에 뜨게 둔다(행 순서보다 발화 시점이 우선).
   5) 같은 문장에 여러 항목이 걸리면 문장 안에서 그 키워드가 나오는 글자 위치에
      각각 띄우고, 한 자리에 몰리면 문장 끝까지 순서대로 나눠 한꺼번에 뜨지 않게 한다.
   6) 마지막 자막(마지막 청크)이 시작되는 순간에는 남은 항목이 전부 떠 있어야 한다
      (deadline). 마감선을 넘는 항목은 같은 블록의 앞 항목과 마감선 사이에
      뒤에서부터 채워 가장 늦게, 그러나 늦지 않게 띄운다.
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EDU_REVEAL = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* 일반 명사·서술어 — 있으면 약하게만 센다(가중치 배율) */
  var GENERIC = {
    '산업안전보건법': .22, '산업안전보건기준에관한규칙': .22, '기준': .3, '확인': .3, '조문': .3,
    '사업주': .5, '근로자': .5, '안전보건': .45, '작업': .45, '현장': .5, '위험': .55, '경우': .45,
    '내용': .4, '방법': .4, '설명': .3, '실행': .35, '절차': .4, '항목': .4, '시간': .5,
    '대한': .2, '대해': .2, '때문': .2, '그리고': .15, '그러면': .15, '여러분': .15,
    '있습니다': .1, '합니다': .1, '입니다': .1, '하는': .15, '되는': .15
  };
  /* 조문 표기 정규화용 법령 이름 */
  var LAWS = ['중대재해처벌법', '산업안전보건기준에관한규칙', '산업안전보건규칙', '산업안전보건법',
    '위험물안전관리법', '고용노동부', '안전보건공단'];
  var LAW_ALIAS = {
    '산안법': '산업안전보건법', '중처법': '중대재해처벌법', '산안규칙': '산업안전보건기준에관한규칙',
    '안전보건규칙': '산업안전보건기준에관한규칙', '기준규칙': '산업안전보건기준에관한규칙'
  };
  /* 라틴 약어 ↔ 한글 발음 */
  var LATIN_ALIAS = {
    kosha: '코샤', msds: '엠에스디에스', tbm: '티비엠', loto: '로토', psm: '피에스엠',
    hse: '에이치에스이', sif: '에스아이에프', jsa: '제이에스에이', ppe: '피피이'
  };
  var JOSA = ['이었습니다', '였습니다', '했습니다', '입니다만', '입니다', '입니까', '이에요',
    '됩니다', '합니다', '습니다', '이지요', '이라는', '으로서', '으로써', '에서는', '에게는',
    '이라고', '하며', '해서', '하여', '했다', '한다', '된다', '이다', '이죠', '이고', '이며',
    '에는', '에서', '으로', '에게', '까지', '부터', '보다', '처럼', '만큼', '하고', '한테',
    '이랑', '라고', '예요', '랑', '은', '는', '이', '가', '을', '를', '의', '에', '과', '와',
    '도', '만', '로'].sort(function (a, b) { return b.length - a.length; });

  function ws(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function stem(w) {
    for (var i = 0; i < JOSA.length; i++) {
      var j = JOSA[i];
      if (w.length - j.length >= 2 && w.slice(-j.length) === j) return w.slice(0, -j.length);
    }
    return w;
  }
  /* 문장 분리 — 마침표·물음표·느낌표 뒤에 공백이 올 때만 끊는다("1.5배" 유지) */
  function sentParts(s) {
    var parts = [], start = 0, str = String(s || '');
    for (var i = 0; i < str.length; i++) {
      var c = str.charAt(i);
      if ((c === '.' || c === '!' || c === '?' || c === '。') && (i + 1 >= str.length || /\s/.test(str.charAt(i + 1)))) {
        parts.push(str.slice(start, i + 1).trim());
        start = i + 1;
      }
    }
    if (start < str.length) parts.push(str.slice(start).trim());
    return parts.filter(Boolean);
  }
  /* 아주 짧은 문장("원문은 이렇습니다.")은 앞 문장에 붙여 한 덩어리로 다룬다 */
  function sentences(narration) {
    var s = ws(narration), raw = [], pos = 0;
    sentParts(s).forEach(function (p) {
      var i = s.indexOf(p, pos); if (i < 0) i = pos;
      raw.push({ text: p, off: i });
      pos = i + p.length;
    });
    var out = [];
    raw.forEach(function (u) {
      var last = out[out.length - 1];
      if (last && (last.text.length < 16 || u.text.length < 12) && (last.text.length + u.text.length) <= 64) {
        last.text += ' ' + u.text;
      } else out.push({ text: u.text, off: u.off });
    });
    return out;
  }

  /* 법령 이름 찾기 — 조문 표기 앞쪽 30자 안에서 가장 가까운 것 */
  function lawNear(text, idx) {
    var head = text.slice(Math.max(0, idx - 32), idx), best = null, bestAt = -1, k, at;
    for (var i = 0; i < LAWS.length; i++) {
      at = head.lastIndexOf(LAWS[i]);
      if (at > bestAt) { bestAt = at; best = LAWS[i]; }
    }
    for (k in LAW_ALIAS) {
      at = head.lastIndexOf(k);
      if (at > bestAt) { bestAt = at; best = LAW_ALIAS[k]; }
    }
    return best;
  }
  /* 조문·별표·항·호 표기 추출: {nums:[15], kind:'조', law:'산업안전보건법', at:12} */
  var ART_RE = /(제\s*\d+(?:\s*[·,.\-]\s*\d+)*\s*(?:조|항|호|절)(?:\s*의\s*\d+)?|별표\s*\d+|부칙)/g;
  function articles(text) {
    var s = String(text || ''), out = [], m;
    ART_RE.lastIndex = 0;
    while ((m = ART_RE.exec(s))) {
      var frag = m[0], kind = '조';
      if (/별표/.test(frag)) kind = '별표';
      else if (/부칙/.test(frag)) kind = '부칙';
      else if (/항/.test(frag)) kind = '항';
      else if (/호/.test(frag)) kind = '호';
      else if (/절/.test(frag)) kind = '절';
      var nums = (frag.match(/\d+/g) || []).map(function (n) { return String(Number(n)); });
      var law = lawNear(s, m.index);
      nums.forEach(function (n) { out.push({ n: n, kind: kind, law: law, at: m.index }); });
    }
    return out;
  }
  /* 문장 쪽 색인 — 조문 목록 + 토큰 집합(위치 포함) */
  function indexText(text) {
    var s = ws(text).toLowerCase(), arts = articles(ws(text)).map(function (a) {
      a.law = a.law || null;
      return a;
    });
    var tokens = {}, m, re = /[가-힣]{2,}|[a-z]{2,}|\d+(?:\.\d+)?/g, covered = [];
    arts.forEach(function (a) { covered.push(a.at); });
    while ((m = re.exec(s))) {
      var w = m[0], at = m.index;
      /* 조문 표기 안의 숫자는 일반 수치로 세지 않는다 */
      var inArt = covered.some(function (c) { return at >= c && at < c + 12; });
      if (inArt && /^\d/.test(w)) continue;
      if (LATIN_ALIAS[w]) { w = LATIN_ALIAS[w]; }
      else w = stem(w);
      if (!tokens[w]) tokens[w] = at;
    }
    return { text: s, arts: arts, tokens: tokens };
  }

  /* 항목 텍스트 → 식별 키워드(hard) + 일반 명사(soft) */
  function unitKeys(text) {
    var raw = ws(text), idx = indexText(raw);
    var hard = [], soft = [], seenH = {}, seenS = {};

    idx.arts.forEach(function (a) {
      var k = a.kind + ':' + a.n + ':' + (a.law || '');
      if (seenH[k]) return;
      seenH[k] = 1;
      hard.push({ t: 'art', n: a.n, kind: a.kind, law: a.law, w: a.kind === '조' ? 3.4 : 2.6 });
    });
    /* 따옴표로 묶인 고유 용어 */
    var qm = raw.match(/[「『“"']([^」』”"']{2,40})[」』”"']/g) || [];
    qm.forEach(function (q) {
      var body = q.replace(/^[「『“"']|[」』”"']$/g, '').trim();
      if (body.length < 2 || seenH['q:' + body]) return;
      seenH['q:' + body] = 1;
      hard.push({ t: 'quote', text: body, w: 2.8 });
    });
    /* 수치 — 단위가 붙은 것만 강하게 */
    var nm = raw.match(/\d+(?:\.\d+)?\s*(?:%|℃|도|미터|m|cm|mm|km|분|시간|초|kg|톤|t|ppm|Pa|kPa|MPa|bar|명|개|회|일|년|월)/g) || [];
    nm.forEach(function (n) {
      var v = ws(n);
      if (seenH['n:' + v]) return;
      seenH['n:' + v] = 1;
      hard.push({ t: 'num', text: v, vars: numericVariants(v), w: 2.4 });
    });

    Object.keys(idx.tokens).forEach(function (w) {
      if (w.length < 2) return;
      var g = GENERIC[w];
      var base = Math.min(6, w.length) / 2;
      if (/^[a-z]+$/.test(w) && w.length >= 2 && !LATIN_ALIAS[w]) base = Math.min(4, w.length) / 2 + .5;
      /* 항목 맨 앞(첫 줄)에 오는 말이 그 항목의 이름이다 — 나레이션이 그 이름을
         부르는 문장을 우선한다(표의 첫 칸·카드 제목·조문 표기) */
      var label = idx.tokens[w] < 44;
      if (seenS[w]) return;
      seenS[w] = 1;
      soft.push({ t: 'word', text: w, w: base * (g == null ? 1 : g) * (label ? 1.7 : 1), label: label });
    });
    return { hard: hard, soft: soft };
  }

  /* 수치 표기의 발음·표기 변형 — "50%"는 나레이션에서 "50퍼센트"로 읽힌다.
     같은 값을 다르게 적은 표현을 모두 찾아 준다. */
  function numericVariants(t) {
    var v = ws(t), out = [v];
    var m = v.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
    if (!m) return out;
    var num = m[1], unit = m[2];
    if (unit === '%') out.push(num + '퍼센트', num + ' 퍼센트', num + '프로', num + ' 프로');
    else if (unit === '℃' || unit === '도') out.push(num + '도', num + '℃');
    else if (unit === '시간') out.push(num + '시', num + ' 시간');
    else if (unit === '분') out.push(num + ' 분');
    else if (unit === '미터' || unit === 'm') out.push(num + '미터', num + '미터 ', num + ' m');
    else if (unit === '톤' || unit === 't') out.push(num + '톤');
    return out;
  }
  function kindMatch(a, b) { return a.kind === b.kind && a.n === b.n; }
  function artMatch(u, s) {
    for (var i = 0; i < s.arts.length; i++) {
      var a = s.arts[i];
      if (!kindMatch(u, a)) continue;
      if (u.law && a.law && u.law !== a.law) continue;   /* 법이 다르면 다른 조문 */
      return a;
    }
    return null;
  }
  /* 단위 텍스트에서 그 표현이 문장 어디에 있는지(글자 위치) */
  function findAt(sentenceText, needle) {
    var i = sentenceText.indexOf(needle);
    return i < 0 ? -1 : i;
  }

  /* 문장 × 항목 점수 */
  function scoreUnit(keys, sent, idf) {
    var score = 0, at = -1, hitHard = 0, i;
    for (i = 0; i < keys.hard.length; i++) {
      var h = keys.hard[i], a = null, pos = -1;
      if (h.t === 'art') {
        a = artMatch(h, sent);
        if (a) pos = a.at;
      } else if (h.t === 'quote') {
        pos = findAt(sent.text, h.text.toLowerCase());
      } else if (h.t === 'num') {
        var vs = h.vars || [h.text];
        for (var vi = 0; vi < vs.length && pos < 0; vi++) pos = findAt(sent.text, vs[vi].toLowerCase());
      }
      if (a || pos >= 0) {
        score += h.w * 3;
        hitHard++;
        if (at < 0 || (pos >= 0 && pos < at)) at = pos >= 0 ? pos : at;
      }
    }
    for (i = 0; i < keys.soft.length; i++) {
      var w = keys.soft[i], k = w.text;
      if (!(k in sent.tokens)) continue;
      score += w.w * (idf[k] || 1);
      if (at < 0) at = sent.tokens[k];
    }
    return { score: score, at: at, hard: hitHard };
  }

  /* L1 등차 회귀(PAV) — 비감소 제약 아래 |값 - 원값| 합을 최소로 */
  /* L1 등차 회귀 — 블록의 대표값은 평균이 아니라 중앙값(절댓값 오차 최소) */
  function median(v) {
    var a = v.slice().sort(function (x, y) { return x - y; });
    return a[Math.floor((a.length - 1) / 2)];
  }
  function isotonic(vals) {
    var blocks = [];
    vals.forEach(function (v) {
      blocks.push({ v: v, items: [v] });
      while (blocks.length > 1) {
        var b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
        if (a.v <= b.v) break;
        var items = a.items.concat(b.items);
        blocks.splice(blocks.length - 2, 2, { v: median(items), items: items });
      }
    });
    var out = [];
    blocks.forEach(function (b) {
      for (var i = 0; i < b.items.length; i++) out.push(b.v);
    });
    return out;
  }

  /**
   * plan(unitTexts, narration)
   *  → { sents, si: [문장 번호], off: [나레이션 글자 위치], how: [근거], score: [] }
   */
  function plan(unitTexts, narration, opts) {
    opts = opts || {};
    var sents = sentences(narration).map(function (s) {
      var idx = indexText(s.text);
      idx.off = s.off;
      return idx;
    });
    var n = unitTexts.length, S = sents.length;
    if (!n || S < 2) return { sents: sents, si: [], off: [], how: [], score: [] };

    /* 문장별 토큰 빈도 → IDF */
    var df = {}, k;
    sents.forEach(function (s) { for (k in s.tokens) df[k] = (df[k] || 0) + 1; });
    var idf = {};
    for (k in df) idf[k] = 1 + Math.log(1 + S / (1 + df[k]));

    var keys = unitTexts.map(unitKeys);
    var sc = keys.map(function (kn) { return sents.map(function (s) { return scoreUnit(kn, s, idf); }); });

    /* 이 문장이 여러 항목을 나열하는 "목록 문장"인가 */
    var listy = sents.map(function (s, j) {
      var hit = 0;
      for (var i = 0; i < n; i++) if (sc[i][j].hard > 0) hit++;
      return hit;
    });
    var listLimit = Math.max(3, Math.ceil(n / 2));
    if (n < 3) listLimit = 99;                 /* 항목이 둘뿐이면 나열 문장이어도 앵커로 쓴다 */

    var si = [], how = [], score = [], at = [];
    for (var i = 0; i < n; i++) {
      /* 이 항목의 식별 키워드(조문·수치·따옴표)가 나오는 문장이 하나라도 있으면
         그 문장들만 후보로 삼는다 — 일반 명사가 우연히 겹친 문장에 끌려가지 않게 */
      /* 식별 키워드가 나오는 문장 + 이름(첫 줄)이 강하게 겹치는 문장만 후보 */
      var softMin = keys[i].hard.length ? 9 : 0.9;
      var pick = null, pickList = null;
      /* 이 항목의 이름(첫 줄에 오는 말) — 목록 문장이라도 그 이름을 부르면 그 항목 설명이다 */
      var labels = keys[i].soft.filter(function (x, ix) { return x.label && ix < 2; }).map(function (x) { return x.text; });
      for (var j = 0; j < S; j++) {
        var r = sc[i][j];
        if (r.hard <= 0 && r.score <= softMin) continue;
        var isList = listy[j] >= Math.min(3, listLimit);
        if (isList) {
          for (var lw = 0; lw < labels.length; lw++) {
            if (labels[lw] in sents[j].tokens) { isList = false; break; }
          }
        }
        var cand = { j: j, score: r.score, at: r.at, listy: isList };
        if (isList) {                       /* 목록 문장은 후보에서 따로 보관한다 */
          if (!pickList || cand.score > pickList.score) pickList = cand;
          continue;
        }
        if (!pick || cand.score > pick.score + 0.001) pick = cand;
      }
      /* 목록 문장이 따로 설명 문장보다 훨씬 강하면 그 문장을 쓴다(엉뚱한 약한 문장에
         붙느니 그 문장 안에서 띄우는 편이 실제 발화에 맞다). */
      if (pickList && !pick) pick = pickList;
      var best = pick ? pick.j : -1;
      si.push(best);
      how.push(!pick ? 'none' : (pick.listy ? 'list' : (sc[i][best].hard ? 'key' : 'word')));
      score.push(pick ? pick.score : 0);
      at.push(pick ? pick.at : -1);
    }

    /* 표 행 중 앞 행보다 훨씬 앞 문장에 약하게 걸린 것(그 문장은 다른 내용을 설명 중)은
       매칭 실패로 보고 앞뒤 사이에 끼운다 — 표가 거꾸로 채워지지 않게. */
    var prevRowSi = -1, prevRowTop = 0;
    for (i = 0; i < n; i++) {
      if (!(opts.tags && opts.tags[i] === 'tr')) { prevRowSi = -1; prevRowTop = 0; continue; }
      if (si[i] >= 0 && prevRowSi >= 0 && si[i] < prevRowSi && score[i] < prevRowTop * 0.5) {
        si[i] = -1; how[i] = 'none'; at[i] = -1;
      }
      if (si[i] >= 0) {
        if (prevRowSi < 0) prevRowSi = si[i];
        else prevRowSi = Math.max(prevRowSi, si[i]);
        prevRowTop = Math.max(prevRowTop, score[i]);
      }
    }

    /* 매칭 실패 항목은 앞뒤 사이에 고르게 끼운다 */
    var idx = 0;
    while (idx < n) {
      if (si[idx] >= 0) { idx++; continue; }
      var jj = idx;
      while (jj < n && si[jj] < 0) jj++;
      var a = idx > 0 ? si[idx - 1] : -1;
      var b = jj < n ? si[jj] : -1;
      var cnt = jj - idx;
      for (var g = 0; g < cnt; g++) {
        var t;
        if (a >= 0 && b >= 0) t = a + Math.round((b - a) * (g + 1) / (cnt + 1));
        else if (a >= 0) t = a + g + 1;
        else if (b >= 0) t = b - cnt + g;
        else t = Math.round((idx + g + 1) * S / (n + 1)) - 1;
        si[idx + g] = Math.max(0, Math.min(S - 1, t));
        how[idx + g] = 'fill';
        at[idx + g] = -1;
      }
      idx = jj;
    }

    /* 비감소 제약(뒤 항목이 앞 항목보다 먼저 뜨지 않게) — 같은 묶음(그룹) 안에서만 지킨다.
       포인트 목록과 표는 서로 다른 묶음이라, 표 첫 행이 나중 포인트보다 먼저
       설명되어도 그 포인트 뒤로 밀리지 않는다(이전에는 이 때문에 표 행이 전부
       마지막 문장까지 밀려 화면이 비어 있었다). */
    var gid = [], gi;
    for (i = 0; i < n; i++) {
      gi = (opts.groups && opts.groups.length) ? Number(opts.groups[i]) : 0;
      gid.push(isFinite(gi) ? gi : 0);
    }
    var prevG = {};
    /* 앞뒤 항목이 같은 문장(±1)을 가리키는데 이 항목만 3문장 이상 벌어졌다면
       그 한 항목의 앵커가 잘못 잡힌 것이다 — 이웃에 맞춰 바로잡는다.
       (뒤 항목을 끌고 가지도, 멀쩡한 앞 항목을 당기지도 않는다) */
    var raw2 = si.slice();
    for (i = 0; i < n; i++) {
      if (i === 0 || i === n - 1) continue;
      if (gid[i - 1] !== gid[i] || gid[i + 1] !== gid[i]) continue;
      var l2 = raw2[i - 1], h2 = raw2[i + 1];
      if (Math.abs(l2 - h2) <= 1 && Math.min(Math.abs(raw2[i] - l2), Math.abs(raw2[i] - h2)) >= 3) {
        si[i] = Math.round((l2 + h2) / 2);
      }
    }
    for (i = 0; i < n; i++) {
      var pg = prevG[gid[i]];
      /* 표 행은 나레이션이 표를 건너뛰며 설명할 때가 많다(책임자 → 위원회 → 안전관리자 → 관리감독자).
         행 순서에 묶으면 먼저 설명된 행이 뒤 문장까지 밀려 표가 비어 보이므로,
         표 행만 순서를 풀고 발화 시점을 따른다. */
      if (!(opts.tags && opts.tags[i] === 'tr') && pg != null && si[i] < pg) si[i] = pg;
      prevG[gid[i]] = Math.max(si[i], pg != null ? pg : si[i]);
    }

    /* 문장이 바뀌었으면 그 문장 안에서의 키워드 위치로 다시 잡는다
       (앵커를 당기거나 미룰 때 원래 문장의 글자 위치가 남아 어긋나던 문제) */
    for (i = 0; i < n; i++) {
      if (si[i] >= 0) at[i] = sc[i][si[i]].at;
    }

    /* 글자 위치 — 같은 문장에 걸린 항목은 그 키워드가 나오는 자리에서 띄운다.
       한 문장에 여러 항목이 몰리면(키워드가 같은 자리·목록 문장·순서 보정으로
       밀린 경우) 그 문장 안에서 순서대로 나눠 띄운다 — 한꺼번에 나타나지 않게. */
    var ats = [];
    for (i = 0; i < n; i++) ats.push(at[i] > 0 ? at[i] : 0);
    var rs = 0;
    for (i = 1; i <= n; i++) {
      if (i < n && si[i] === si[i - 1] && gid[i] === gid[i - 1]) continue;
      var cnt = i - rs;
      if (cnt > 1) {
        var sRun = sents[si[rs]], Lrun = Math.max(1, sRun.text.length);
        var lo = ats[rs], xs = [];
        for (var k = rs; k < i; k++) { lo = Math.min(lo, ats[k]); xs.push(ats[k]); }
        xs.sort(function (a, b) { return a - b; });
        var minGap = 1e9;
        for (var kk = 1; kk < xs.length; kk++) minGap = Math.min(minGap, xs[kk] - xs[kk - 1]);
        if (minGap < Math.max(6, Math.round(Lrun / (cnt + 1) / 2))) {  /* 몰렸다 → 문장 끝까지 순서대로 나눈다 */
          for (var k2 = rs; k2 < i; k2++) ats[k2] = lo + Math.round((Lrun - 1 - lo) * (k2 - rs) / (cnt - 1));
        }
      }
      rs = i;
    }

    /* 각 항목의 등장 시각(나레이션 글자 위치) */
    var off = [], prevOffG = {}, prevSiG = {};
    for (i = 0; i < n; i++) {
      var o = 0;
      if (i > 0) {
        var s0 = sents[si[i]];
        o = s0.off + Math.min(ats[i], Math.max(0, s0.text.length - 1));
      }
      /* 같은 문장에 걸린 항목끼리만 같은 순간에 겹치지 않게 최소 간격을 둔다.
         문장이 다른데 위치가 거꾸로 가는 경우(나레이션이 표를 건너뛰며 설명)는
         그대로 둔다 — 순서보다 발화 시점이 맞는 것이 낫다. */
      var po = prevOffG[gid[i]];
      if (po != null && si[i] === prevSiG[gid[i]] && o <= po) {
        var endS = sents[si[i]].off + Math.max(0, sents[si[i]].text.length - 1);
        o = Math.min(po + 2, endS);
      }
      if (o > narration.length) o = narration.length;
      off.push(o);
      prevOffG[gid[i]] = po != null ? Math.max(po, o) : o;
      prevSiG[gid[i]] = si[i];
    }

    /* 마감선 — 마지막 자막(마지막 청크)이 시작되는 순간에는 남은 항목이
       반드시 전부 떠 있어야 한다(표 행이 끝까지 비어 보이던 문제).
       마감선을 넘는 항목은 같은 묶음의 앞 항목과 마감선 사이에 순서대로 나눈다. */
    var deadline = (opts.deadline != null && isFinite(opts.deadline)) ? Number(opts.deadline) : narration.length;
    if (!(deadline > 0)) deadline = narration.length;
    deadline = Math.max(0, Math.min(narration.length, deadline));
    if (deadline < narration.length) {
      var perG = {}, gorder = [];
      for (i = 0; i < n; i++) {
        var g3 = gid[i];
        if (!perG[g3]) { perG[g3] = { lastOk: 0, late: [] }; gorder.push(g3); }
        if (off[i] <= deadline) { if (off[i] > perG[g3].lastOk) perG[g3].lastOk = off[i]; }
        else perG[g3].late.push(i);
      }
      for (var go = 0; go < gorder.length; go++) {
        var st = perG[gorder[go]], lc = st.late.length;
        if (!lc) continue;
        var baseOff = Math.min(st.lastOk, deadline);
        /* 마감선에 최대한 가깝게(늦지 않게) 뒤에서부터 배치한다 */
        var gap = Math.max(2, Math.min(10, Math.round((deadline - baseOff) / (lc + 1))));
        off[st.late[lc - 1]] = deadline;
        for (var li = lc - 2; li >= 0; li--) {
          off[st.late[li]] = Math.max(baseOff, off[st.late[li + 1]] - gap);
        }
      }
    }

    /* 문장별 '지금 설명 중인 항목' — 그 문장에서 확실히 앞서는 항목 하나.
       (여러 항목을 나열하는 문장은 -1 → 직전 강조를 유지한다) */
    var FOCUS_MIN = 8;      /* 이 정도는 넘게 겹쳐야 '그 항목을 설명하는 문장'으로 본다 */
    var focus = [];
    for (var sj = 0; sj < S; sj++) {
      var b1 = 0, b2 = 0, bi2 = -1;
      for (var ui = 0; ui < n; ui++) {
        var v = sc[ui][sj].score;
        if (v > b1) { b2 = b1; b1 = v; bi2 = ui; }
        else if (v > b2) b2 = v;
      }
      focus.push(b1 >= FOCUS_MIN && b1 >= b2 * 1.6 ? bi2 : -1);
    }
    var out = { sents: sents, si: si, off: off, how: how, score: score, focus: focus };
    if (opts.debug) { out.ats = ats; out.gid = gid; out.deadline = deadline; out.raw = raw2; out.listy = listy; out.listLimit = listLimit; out.sc = sc.map(function (r) { return r.map(function (x) { return [x.hard, Math.round(x.score * 10) / 10, x.at]; }); }); }
    return out;
  }

  return { plan: plan, sentences: sentences, unitKeys: unitKeys, articles: articles, isotonic: isotonic };
});
