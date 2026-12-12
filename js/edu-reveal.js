/* ============================================================
   edu-reveal.js — 강사 해설 문장 ↔ 슬라이드 항목 1:1 앵커링
   ------------------------------------------------------------
   순차 등장(PPT식 fade-in)의 "언제 띄울지"만 계산하는 순수 모듈.
   DOM을 모르고 텍스트만 받아서 계획(plan)을 돌려준다.

   규칙
   1) 항목 텍스트에서 고유 식별 키워드를 먼저 뽑는다.
      조문(제15조·별표 4·중처법 제4조), 따옴표 용어, 수치(8시간·6개월),
      라틴 약어(MSDS·LOTO), 핵심 명사.
   2) 나레이션 문장마다 식별 키워드 일치를 강하게, 일반 명사 겹임을 약하게
      (문장 빈도 IDF로) 점수화한다.
   3) 여러 항목을 한꺼번에 나열하는 "목록 문장"("…제1조, 제2조, 제15조 그리고
      제16조입니다")은 개별 항목의 앵커로 쓰지 않는다. 그 문장 말고 다른 문장이
      없을 때만 쓴다.
   4) 항목 순서는 뒤로 밀리지 않게(비감소) 유지하되, 앞당길 수 있으면 앞당긴다
      (L1 등차 회귀). 그래야 "제15조"를 말할 때 3번 카드가 이미 떠 있다.
   5) 같은 문장에 여러 항목이 걸리면 문장 안에서 그 키워드가 나오는 글자 위치에
      각각 띄운다(자막·오디오 진행률이 글자 위치로 계산되므로 실제 발화와 맞는다).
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
      hard.push({ t: 'num', text: v, w: 2.4 });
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
        pos = findAt(sent.text, h.text.toLowerCase());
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
  function plan(unitTexts, narration) {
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
    var listLimit = Math.max(2, Math.ceil(n / 2));
    if (n < 3) listLimit = 99;                 /* 항목이 둘뿐이면 나열 문장이어도 앵커로 쓴다 */

    var si = [], how = [], score = [], at = [];
    for (var i = 0; i < n; i++) {
      /* 이 항목의 식별 키워드(조문·수치·따옴표)가 나오는 문장이 하나라도 있으면
         그 문장들만 후보로 삼는다 — 일반 명사가 우연히 겹친 문장에 끌려가지 않게 */
      /* 식별 키워드가 나오는 문장 + 이름(첫 줄)이 강하게 겹치는 문장만 후보 */
      var softMin = keys[i].hard.length ? 9 : 0.9;
      var pick = null;
      for (var j = 0; j < S; j++) {
        var r = sc[i][j];
        if (r.hard <= 0 && r.score <= softMin) continue;
        var isList = listy[j] >= Math.min(3, listLimit);
        var cand = { j: j, score: r.score, at: r.at, listy: isList };
        if (!pick) { pick = cand; continue; }
        /* 목록 문장은 개별 항목의 앵커로 쓰지 않는다 — 다른 문장이 있으면 그쪽 */
        if (pick.listy && !isList) { pick = cand; continue; }
        if (pick.listy === isList && r.score > pick.score + 0.001) pick = cand;
      }
      var best = pick ? pick.j : -1;
      si.push(best);
      how.push(!pick ? 'none' : (pick.listy ? 'list' : (sc[i][best].hard ? 'key' : 'word')));
      score.push(pick ? pick.score : 0);
      at.push(pick ? pick.at : -1);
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

    /* 비감소 제약(뒤 항목이 앞 항목보다 먼저 뜨지 않게) — 뒤로 밀지 않고 앞으로 당긴다.
       다만 "목록 문장"(조문·항목을 한 문장에서 줄줄이 부르는 곳)에서 이름이 불린 항목은
       그 문장에서 함께 뜨게 두 문장 이내에서 앞당긴다. */
    var isListSent = sents.map(function (s, j) { return listy[j] >= Math.min(3, listLimit); });
    var raw = si.slice();
    /* 첫 항목은 재생 시작과 함께 보이므로 순서 기준을 0번 문장에서 시작한다.
       (도해처럼 큰 덩어리 항목이 뒤 문장에 걸려 뒤 항목을 전부 끌고 가는 것을 막는다) */
    var prev = 0;
    for (i = 1; i < n; i++) {
      var r = raw[i];
      if (r >= prev) { si[i] = r; prev = r; continue; }
      if (isListSent[r] && prev - r <= 2) {              /* 목록 문장에서 이름이 불린 항목은 함께 */
        for (var q2 = i - 1; q2 >= 0 && si[q2] > r; q2--) si[q2] = r;
        si[i] = r; prev = r;
      } else { si[i] = prev; }
    }

    /* 글자 위치 — 같은 문장에 걸린 항목은 그 키워드가 나오는 자리에서 띄운다 */
    var off = [], prevOff = 0;
    for (i = 0; i < n; i++) {
      if (i === 0) { off.push(0); continue; }     /* 첫 항목은 재생 시작부터 보이게 */
      var s = sents[si[i]];
      var o = s.off;
      if (at[i] > 0) o = Math.min(s.off + at[i], s.off + Math.max(0, s.text.length - 1));
      if (o < prevOff) o = prevOff;
      off.push(o);
      prevOff = o;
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
    return { sents: sents, si: si, off: off, how: how, score: score, focus: focus };
  }

  return { plan: plan, sentences: sentences, unitKeys: unitKeys, articles: articles, isotonic: isotonic };
});
