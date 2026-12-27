/* Issue #34 R8-UX — JSA 참고 시나리오 카탈로그 (로컬 우선 · Zero-AI · Zero-네트워크)
 *
 * - 데이터: js/jsa-catalog-data.js (window.JSACatalogData — 검토된 R8 참고 레코드 20종)
 *           js/jsa-ksic-taxonomy.js (window.JSAKSIC — KSIC 제11차 공식 분류표, 탐색용)
 *           둘 다 script 로만 읽는다(fetch/XHR 0).
 * - 검색/필터/출력수준 전환/카드 렌더링은 전부 이 브라우저 안에서만 동작한다(AI·API 호출 0).
 * - Primary(업종·작업유형) 태그와 Ancillary(안전조치(선택) 보조) 태그를 엄격히 분리하고,
 *   시나리오별 큐레이션 복합 허용목록(exactCombos)에 정확히 맞을 때만 "정확 일치"로 본다.
 * - 정확 일치가 없으면 명시적 빈 양식 + 현장 검토 안내(HOLD)로 fallback 하고, 부분 관련 결과는
 *   별도 섹션에 미충족 태그를 명시한다(부분 관련 카드는 내려받기 미제공).
 * - 다운로드는 assets/jsa-catalog/<id>-<level>.{xlsx,pdf> 정적 파일 링크뿐이다(생성은 오프라인 생성기).
 * - 기존 JSA 문서·검토 상태·btnTemplate·reviewGate 는 건드리지 않는다(이 블록 내부 DOM 만 조작).
 *
 * R8 보완(릴리 8020460620 — 기존 R8 안전문구·인쇄·패널 가드는 유지):
 *  1) 초기 닫힘 상태에서는 카드 DOM 을 그리지 않고 첫 펼침(toggle) 때 렌더한다.
 *  2) 태그/모드 컨트롤 DOM 을 다시 만들지 않고 상태만 갱신한다 — 포커스 유지·라디오 키보드·스크롤 점프 없음.
 *  3) aria-live="polite" 는 #catResultStatus 에만 둔다.
 *  4) 상세본 전용 검색 매치 라벨 + 상세본 직접 선택 버튼.
 *  5) 검색어 무일치: #catQueryEmpty 페이지당 1개 + 검색어 지우기.
 *
 * R8-UX (8024226402 · 8024255012 · 8024316991 · 8024382123 · 8024389844 · 8024441187 · 8024487293 · 8024494727 · 8024531122 · 8024567645):
 *  A) 정확한 업종+작업 조합 / 업종 공통 참고 / 부분 관련 구분.
 *     - 선택한 주 작업유형에 맞는 업종 공통 자료는 "업종 공통 참고 · 선택한 업종에 특화되지 않음"으로 우선 표시(“업종과 무관” 문구 없음).
 *       정확 일치가 아니므로 다운로드 링크 미제공(HOLD). 원본 공통 참고양식은 「○○만 단독 선택」 독립 명시 선택으로만 접근.
 *     - 작업 불일치·업종만 일치하는 무관 카드(예: 제조-금형교체)는 기본 숨김(전체 보기 버튼으로 접근). 80 자산 보존.
 *  B) 업종(단일 leaf 선택) — KSIC 제11차 공식 분류표(대분류 A–U 21 · 중분류 77 · 소분류 234 · 세분류 501 · 세세분류 1205) 기반 탐색·검색.
 *     - 모바일 기본 간략화(progressive disclosure): 첫 줄 진입 칩 제조/건설/물류/에너지/환경/기타 → 선택 시 짧은 대표 하부 칩 →
 *       공식 단일 leaf 는 「전체 업종 펼치기·검색」으로 최종 선택. 진입 칩·대표 칩은 화면 그룹이며 공식 KSIC 코드가 아니고 위험 수준을 뜻하지 않음.
 *     - 기존 7개 카탈로그 업종 태그(제조·건설·화학·화학섬유·반도체·조선·토목)는 공식 코드 대응으로만 호환 매핑(mapRules).
 *       매핑 없는 공식 업종을 고르면 "자료 준비 중" — 정확 일치·자동 안전판정 없음(업종 공통 참고만 · HOLD).
 *     - 업종만으로 위험 수준을 확정하지 않음. 업종 변경 시 작업·안전조치 선택은 유지.
 *  C) 작업 유형(복수 선택 · KSIC 와 독립된 실제 수행 행위 분류 — 공식 KSIC 코드 아님).
 *     - 고위험 작업 조건 첫 줄: 고소 / 밀폐공간 / 화기 / 활선 / 설비개방 / 기타(전체 목록 확장).
 *     - 작업 행동 첫 줄: 일반 / 운전 / 정비 / 양중 / 공사 / 전기 / 화학 + 전체 목록 펼치기·검색.
 *     - 그룹(고위험 작업 · 점검·정비·설치·해체 · 운반·하역·양중 · 건설·토목 · 화학물질·도장·세척 · 전기·계장 · 청소·폐기물 · 운전·생산 · 일반·일상작업).
 *       기존 17개 태그 ID 는 손실 없이 그대로 사용. 새 활동(운전·생산, 사무·순찰·일상 점검 등)은 검토 레코드가 없어 "자료 준비 중"(선택 태그 아님).
 *       일반·일상작업 그룹은 하나로 접어 표시하며 "저위험" 자동 분류·안전 확정 금지(상황에 따라 위험 상향 가능 · 현장 위험평가·HOLD).
 *     - 닫힌 그룹의 선택 조건 손실 없음, 선택 개수·요약 항상 노출, 자동 선택 없음.
 *  D) 설비·방호 태그 → "안전조치(선택)". 선택한 작업유형과 검토된 카탈로그 보조 태그 연관으로 관련 안전조치만 기본 표시
 *     (복수 작업 합집합·중복 제거), 이미 선택한 태그는 숨김·자동 해제 없음, 전체 보기 버튼, 누락 가능성·현장 검토 안내, 정확 조합 gate 무영향.
 *  E) 별도 중복 참고예시 3종 접이식 UI 숨김은 jsa.html 에서 처리(자산 6파일 보존).
 *
 * R8-UX-R2 (8025418595 · 8025427424 · 8025437272 — P1 미지원 업종 매핑 보완):
 *  1) 미지원 KSIC 업종(자료 준비 중) 선택 시 명시적인 '업종 공통 · 선택 작업 일치' 참고/HOLD만 반환한다.
 *     - 정확 일치(exact) 금지·타 업종 카드(제조·건설·토목·화학·반도체·화학섬유·조선 복합) 금지·안전조치만 겹치는 카드 금지·내려받기 금지.
 *     - 예: 49(육상 운송)+금형교체 → 카드 0(빈 양식 fallback), 49+화기 → hot-work 업종 공통만(조선 복합 partial 없음).
 *  2) 미지원 업종 공통 참고의 unmet 은 빈 목록이 아니라 미충족 선택 작업·조건 태그를 전부 보존한다(복합 작업 공통 참고 포함).
 *  3) 매핑 업종에서 업종·작업은 무관하고 안전조치(선택) 태그만 겹치는 무관 카드는 'ancillaryOnly'(안전조치만 겹침 · 업종·작업 불일치)
 *     로 구분해 실제 업종 일치('industryOnly' — 업종만 일치)와 라벨을 섞지 않는다. 둘 다 기본 숨김 무관 카드다.
 *  4) C19(석유정제, 19·191·192 및 하위)는 C20 화학과 합치지 않고 제조(C) 대분류 fallback에도 걸지 않는다 — resolveKsicTag + JSAKSIC.mapRules.excludeDivisions.
 *     기존 지원 업종 7태그의 정확 일치 결과는 그대로 보존한다.
 */
(function (g) {
  'use strict';
  var D = g.JSACatalogData;
  var K = g.JSAKSIC || null;
  var doc = g.document || null;
  if (!D || !doc) { return; }

  var MODE_LABEL = { simple: '간단', detailed: '상세' };
  var TAG_KIND = {};
  D.industries.forEach(function (t) { TAG_KIND[t] = 'industry'; });
  D.workTags.forEach(function (t) { TAG_KIND[t] = 'work'; });
  D.ancillaryTags.forEach(function (t) { TAG_KIND[t] = 'ancillary'; });

  /* ---------- 작업 유형 체계(KSIC 와 독립 · 기존 17 태그 손실 없음) ---------- */
  var HIGH_RISK_TAGS = ['고소작업', '밀폐공간', '화기작업', '활선전기', '설비개방'];
  var HIGH_RISK_QUICK = [
    { tag: '고소작업', label: '고소' },
    { tag: '밀폐공간', label: '밀폐공간' },
    { tag: '화기작업', label: '화기' },
    { tag: '활선전기', label: '활선' },
    { tag: '설비개방', label: '설비개방' }
  ];
  var WORK_GROUPS = [
    { id: 'highrisk', name: '고위험 작업 조건', note: '별도 표시 · 복수 선택 · 작업 상황에 따라 위험 상향 가능 · 현장 위험평가·HOLD 유지', entries: ['기타'], tags: HIGH_RISK_TAGS.slice() },
    { id: 'operation', name: '운전·생산', note: '자료 준비 중 — 검토된 참고 레코드 없음(선택 태그 아님)', entries: ['운전'], tags: [], placeholders: ['생산·운전', '설비 조작'] },
    { id: 'maintenance', name: '점검·정비·설치·해체', note: '', entries: ['정비'], tags: ['정비·LOTO', '설비점검', '금형교체'] },
    { id: 'lifting', name: '운반·하역·양중', note: '', entries: ['양중'], tags: ['지게차', '크레인'] },
    { id: 'civil', name: '건설·토목', note: '', entries: ['공사'], tags: ['비계', '굴착', '매설관 교체'] },
    { id: 'chemical', name: '화학물질·도장·세척', note: '', entries: ['화학'], tags: ['화학물질 취급', '도장·코팅'] },
    { id: 'cleaning', name: '청소·폐기물', note: '', entries: ['화학'], tags: ['컨베이어 청소'] },
    { id: 'electrical', name: '전기·계장', note: '', entries: ['전기'], tags: ['전기(무전압)'] },
    { id: 'daily', name: '일반·일상작업', note: '하나로 접어 표시 · 저위험 자동 분류 아님 · 작업 상황에 따라 위험 상향 가능 · 현장 위험평가 및 HOLD 유지', entries: ['일반'], tags: [], placeholders: ['사무', '순찰', '일상 점검'] }
  ];
  var WORK_ENTRIES = [
    { key: '일반', label: '일반' },
    { key: '운전', label: '운전' },
    { key: '정비', label: '정비' },
    { key: '양중', label: '양중' },
    { key: '공사', label: '공사' },
    { key: '전기', label: '전기' },
    { key: '화학', label: '화학' }
  ];
  /* 기존 17 태그가 모두 정확히 한 그룹에 속하는지 확인(손실 0) */
  (function () {
    var seen = {};
    WORK_GROUPS.forEach(function (gr) { gr.tags.forEach(function (t) { seen[t] = (seen[t] || 0) + 1; }); });
    D.workTags.forEach(function (t) { if (!seen[t]) throw new Error('work taxonomy missing tag: ' + t); });
  })();

  /* ---------- 업종 체계(KSIC 제11차 + 기존 7 카탈로그 태그 호환 매핑) ---------- */
  function tagPrimaryCodes() {
    return (K && K.tagPrimaryCodes) || { '제조': 'C', '건설': 'F', '화학': '20', '화학섬유': '205', '반도체': '261', '조선': '311', '토목': '412' };
  }
  var IND_ENTRIES = [
    { key: '제조', label: '제조', sections: ['C'],
      reps: [
        { label: '제조 전체', code: 'C' },
        { label: '화학', code: '20' },
        { label: '석유화학', options: ['20111'] },
        { label: '화학섬유', code: '205' },
        { label: '반도체', code: '261' },
        { label: '조선', code: '311' },
        { label: '자동차', code: '30' },
        { label: '철강·금속', options: ['24', '25'] },
        { label: '기계', code: '29' },
        { label: '식품', code: '10' },
        { label: '고무·플라스틱', code: '22' },
        { label: '의약', code: '21' },
        { label: '기타 제조', code: '33' }
      ] },
    { key: '건설', label: '건설', sections: ['F'],
      reps: [
        { label: '건설 전체', code: 'F' },
        { label: '건축', code: '411' },
        { label: '토목', options: ['41221', '41222', '41223', '41224', '41225', '41229'] },
        { label: '전문공사', options: ['421', '422', '423', '424', '425', '426'] },
        { label: '해체', code: '42110' }
      ] },
    { key: '물류', label: '물류', sections: ['H'],
      reps: [
        { label: '육상 운송', code: '49' },
        { label: '수상 운송', code: '50' },
        { label: '항공 운송', code: '51' },
        { label: '창고·운송지원', code: '52' }
      ] },
    { key: '에너지', label: '에너지', sections: ['D'],
      reps: [
        { label: '전력', options: ['35111', '35112', '35113', '35114', '35115', '35119', '35120', '35130'] },
        { label: '가스', code: '352' },
        { label: '증기·냉온수', code: '353' }
      ] },
    { key: '환경', label: '환경', sections: ['E'],
      reps: [
        { label: '수도', code: '36' },
        { label: '하수·폐수', code: '37' },
        { label: '폐기물', options: ['381', '382', '383'] },
        { label: '정화·복원', code: '39' }
      ] },
    { key: '기타', label: '기타', sections: ['A', 'B', 'G', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U'], reps: [] }
  ];
  var ksicIndex = null;
  function buildKsicIndex() {
    if (ksicIndex || !K) return ksicIndex;
    ksicIndex = {};
    K.sections.forEach(function (sec) {
      var secEntry = { code: sec.code, name: sec.name, level: 1, section: sec.code, sectionName: sec.name };
      ksicIndex[sec.code] = secEntry;
      (sec.divisions || []).forEach(function (dv) {
        var divEntry = { code: dv.code, name: dv.name, level: 2, section: sec.code, sectionName: sec.name, divName: dv.name };
        ksicIndex[dv.code] = divEntry;
        (dv.groups || []).forEach(function (gr) {
          var grEntry = { code: gr.code, name: gr.name, level: 3, section: sec.code, sectionName: sec.name, divName: dv.name, groupName: gr.name };
          ksicIndex[gr.code] = grEntry;
          (gr.classes || []).forEach(function (cl) {
            var clEntry = { code: cl.code, name: cl.name, level: 4, section: sec.code, sectionName: sec.name, divName: dv.name, groupName: gr.name };
            ksicIndex[cl.code] = clEntry;
            (cl.subclasses || []).forEach(function (sc2) {
              ksicIndex[sc2.code] = { code: sc2.code, name: sc2.name, level: 5, section: sec.code, sectionName: sec.name, divName: dv.name, groupName: gr.name, className: cl.name };
            });
          });
        });
      });
    });
    Object.keys(ksicIndex).forEach(function (code) {
      var e = ksicIndex[code];
      e.tag = resolveKsicTag(e);
    });
    return ksicIndex;
  }
  function resolveKsicTag(e) {
    if (!K || !K.mapRules) return null;
    var r = K.mapRules;
    var g3 = e.level >= 3 ? String(e.code).slice(0, 3) : null;
    var d2 = e.level >= 2 ? String(e.code).slice(0, 2) : null;
    /* C19(코크스·석유정제, 19/191/192 및 하위)는 C20 화학과 합치지 않고 제조(C) 대분류 fallback 에도 걸지 않는다 — 별도 '자료 준비 중' */
    if (d2 && (r.excludeDivisions || []).indexOf(d2) >= 0) return null;
    if (g3 && r.group && r.group[g3]) return r.group[g3];
    if (d2 && r.division && r.division[d2]) return r.division[d2];
    if (r.section && r.section[e.section]) return r.section[e.section];
    return null;
  }
  function findKsic(code) {
    var idx = buildKsicIndex();
    return idx ? (idx[String(code)] || null) : null;
  }
  function ksicLabel(e, withCode) {
    if (!e) return '';
    return (withCode === false ? '' : e.code + ' ') + e.name;
  }
  function ksicLevelName(level) {
    return ({ 1: '대분류', 2: '중분류', 3: '소분류', 4: '세분류', 5: '세세분류' })[level] || '분류';
  }

  var state = {
    selected: [], mode: 'simple', query: '',
    showAllAncillary: false, showHiddenIndustryOnly: false,
    ksic: null, indEntry: null, indShowAll: false, indSearch: '',
    workEntry: null, workShowAll: false, workSearch: ''
  };
  var mounted = false;
  var rendered = false;
  var els = {};

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function uniq(arr) { var o = []; arr.forEach(function (x) { if (o.indexOf(x) < 0) o.push(x); }); return o; }
  function has(arr, v) { return arr.indexOf(v) >= 0; }
  function byId(id) { for (var i = 0; i < D.scenarios.length; i++) if (D.scenarios[i].id === id) return D.scenarios[i]; return null; }
  function selectedByKind(kind) { return state.selected.filter(function (t) { return TAG_KIND[t] === kind; }); }

  /* 선택한 주 작업유형과 검토된 카탈로그 보조 태그의 연관(합집합 · 중복 제거 · 자동 선택 없음) */
  function relatedAncillary(workTagsInput) {
    var wt = (workTagsInput || selectedByKind('work')).filter(function (t) { return TAG_KIND[t] === 'work'; });
    var out = [];
    if (!wt.length) return out;
    D.scenarios.forEach(function (sc) {
      var prim = sc.primaryTags || [];
      if (!wt.some(function (t) { return has(prim, t); })) return;
      (sc.ancillaryTags || []).forEach(function (a) { if (!has(out, a)) out.push(a); });
    });
    return out;
  }

  /* ---------- 매칭 로직 (순수 함수) ---------- */
  function comboMatches(sel, combos) {
    return combos.some(function (c) {
      if (c.length !== sel.length) return false;
      return sel.every(function (t) { return has(c, t); });
    });
  }
  function evaluateTags(selected, opts) {
    opts = opts || {};
    var unmappedIndustry = !!opts.unmappedIndustry;
    var sel = uniq((selected || []).slice()).sort();
    if (!sel.length) return { empty: true, selection: [], exact: [], partial: [], all: D.scenarios.map(function (s) { return s.id; }) };
    var selWork = sel.filter(function (t) { return TAG_KIND[t] === 'work'; });
    var exact = [], partial = [];
    D.scenarios.forEach(function (sc) {
      var prim = sc.primaryTags || [], anc = sc.ancillaryTags || [];
      var isCommon = sc.industry === '공통';
      var workMatch = selWork.some(function (t) { return has(prim, t); });
      /* R8-UX-R2 (8025418595·8025427424): 미지원 KSIC 업종(자료 준비 중)에서는 명시적인 '업종 공통 · 선택 작업 일치'
       * 참고/HOLD 만 허용한다. 타 업종 카드·정확 일치(exact)·안전조치만 겹치는 카드·다운로드는 반환하지 않는다. */
      if (unmappedIndustry) {
        if (!isCommon || !workMatch) return;
        var unmMet = sel.filter(function (t) { return !has(prim, t); });
        var unmOverlap = sel.filter(function (t) { return has(prim, t) || has(anc, t); });
        var unmMsgs = [
          '선택한 업종(' + (opts.unmappedLabel || 'KSIC') + ')은 검토된 참고 카탈로그 레코드가 없습니다 — 자료 준비 중',
          sc.workType + ' — 업종 공통 참고만 표시(업종 특화 아님 · 정확 일치 아님 · HOLD)'
        ].concat(unmMet.map(function (t) {
          if (TAG_KIND[t] === 'ancillary') return t + ' — 안전조치(선택) 태그는 작업유형을 구성하지 않음';
          return t + ' — 이 시나리오의 주 작업조건에 없음(선택 조건 미충족)';
        }));
        partial.push({ id: sc.id, unmet: unmMet, overlap: unmOverlap, kind: 'common', messages: unmMsgs });
        return;
      }
      var exactCombo = comboMatches(sel, sc.exactCombos || []);
      if (exactCombo) { exact.push(sc.id); return; }
      var overlap = sel.filter(function (t) { return has(prim, t) || has(anc, t); });
      if (!overlap.length) return;
      var hardUnmet = sel.filter(function (t) { return !has(prim, t); });
      /* 업종·작업 어느 쪽도 일치하지 않고 안전조치(선택) 태그만 겹치는 무관 카드 — '업종만 일치' 와 구분 */
      var workOrIndMatch = sel.some(function (t) { return (TAG_KIND[t] === 'work' || TAG_KIND[t] === 'industry') && has(prim, t); });
      if (!workOrIndMatch) {
        var ancMsgs = hardUnmet.map(function (t) {
          if (TAG_KIND[t] === 'ancillary') return t + ' — 안전조치(선택) 태그만 겹침(작업유형을 구성하지 않음)';
          if (TAG_KIND[t] === 'industry') return t + ' — 이 시나리오의 업종과 무관';
          return t + ' — 이 시나리오의 작업유형(' + sc.workType + ')과 불일치';
        });
        partial.push({ id: sc.id, unmet: hardUnmet, messages: ancMsgs, overlap: overlap, kind: 'ancillaryOnly' });
        return;
      }
      var unmet, messages, kind = 'partial';
      if (isCommon && selWork.length && workMatch) {
        kind = 'common';
        unmet = hardUnmet;
        messages = hardUnmet.map(function (t) {
          if (TAG_KIND[t] === 'industry') return t + ' — 업종 공통 자료(선택한 업종에 특화되지 않음)';
          if (TAG_KIND[t] === 'ancillary') return t + ' — 안전조치(선택) 태그는 작업유형을 구성하지 않음';
          return t + ' — 이 시나리오의 주 작업조건에 없음';
        });
      } else if (!isCommon && has(prim, sc.industry) && selWork.length && !workMatch) {
        kind = 'industryOnly';
        unmet = hardUnmet;
        messages = hardUnmet.map(function (t) {
          if (TAG_KIND[t] === 'work') return t + ' — 이 시나리오의 작업유형(' + sc.workType + ')과 불일치';
          if (TAG_KIND[t] === 'ancillary') return t + ' — 안전조치(선택) 태그는 작업유형을 구성하지 않음';
          if (TAG_KIND[t] === 'industry') return t + ' — 이 시나리오의 업종과 무관';
          return t + ' — 이 시나리오의 주 작업조건에 없음';
        });
      } else if (hardUnmet.length) {
        unmet = hardUnmet;
        messages = hardUnmet.map(function (t) {
          if (TAG_KIND[t] === 'ancillary') return t + ' — 안전조치(선택) 태그는 작업유형을 구성하지 않음';
          if (TAG_KIND[t] === 'industry') return t + ' — 이 시나리오의 업종과 무관';
          return t + ' — 이 시나리오의 주 작업조건에 없음';
        });
      } else {
        var cand = (sc.exactCombos || []).filter(function (c) { return sel.every(function (t) { return has(c, t); }); })
          .sort(function (a, b) { return a.length - b.length; })[0];
        unmet = cand ? cand.filter(function (t) { return !has(sel, t); }) : sel.slice();
        messages = unmet.map(function (t) { return t + ' — 복합 조건 미충족(이 시나리오는 ' + t + ' 포함 조합에서만 정확 일치)'; });
      }
      partial.push({ id: sc.id, unmet: unmet, messages: messages, overlap: overlap, kind: kind });
    });
    var KIND_ORDER = { common: 0, partial: 1, industryOnly: 2, ancillaryOnly: 3 };
    partial.sort(function (a, b) {
      return (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || (a.unmet.length - b.unmet.length) || (a.id < b.id ? -1 : 1);
    });
    return { empty: false, selection: sel, selWork: selWork, exact: exact, partial: partial, all: [] };
  }
  function levelText(sc, level) {
    var parts = [sc.title, sc.summary];
    (sc[level].phases || []).forEach(function (ph) {
      parts.push(ph.name);
      (ph.items || []).forEach(function (it) { parts.push(it.hazard, it.measure, it.condition); });
    });
    return parts.join('\n').toLowerCase();
  }
  function scenarioText(sc) {
    var parts = [sc.id, sc.title, sc.industry, sc.workType, sc.summary, sc.sourceName, sc.primaryTags.join(' '), sc.ancillaryTags.join(' ')];
    ['simple', 'detailed'].forEach(function (lvl) {
      (sc[lvl].phases || []).forEach(function (ph) {
        parts.push(ph.name);
        ph.items.forEach(function (it) { parts.push(it.hazard, it.measure, it.condition); });
      });
    });
    return parts.join('\n').toLowerCase();
  }
  function matchesQuery(sc, q) {
    if (!q) return true;
    return scenarioText(sc).indexOf(String(q).toLowerCase()) >= 0;
  }
  function detailedOnlyInfo(sc, q) {
    var ql = String(q || '').trim().toLowerCase();
    if (!ql) return null;
    if (levelText(sc, 'simple').indexOf(ql) >= 0) return null;
    if (levelText(sc, 'detailed').indexOf(ql) < 0) return null;
    var items = [];
    (sc.detailed.phases || []).forEach(function (ph) {
      (ph.items || []).forEach(function (it) {
        var hay = (it.hazard + '\n' + it.measure + '\n' + (it.condition || '')).toLowerCase();
        if (hay.indexOf(ql) >= 0) items.push({ phase: ph.name, hazard: it.hazard, measure: it.measure, condition: it.condition || '' });
      });
    });
    return { items: items };
  }

  /* ---------- 렌더링: 필터 ---------- */
  function statusMetaText() {
    return '버전 v' + D.meta.version + ' · 개정 ' + D.meta.revision + ' · 기준일 ' + D.meta.date;
  }
  function chipHtml(tag, kind, pressed, extraCls, title, attrs) {
    return '<button type="button" class="cat-chip' + (pressed ? ' is-on' : '') + (extraCls ? ' ' + extraCls : '') + '" data-cat-tag="' + esc(tag) + '" data-cat-kind="' + kind + '"' + (title ? ' title="' + esc(title) + '" aria-label="' + esc(title) + '"' : '') + (attrs || '') + ' aria-pressed="' + (pressed ? 'true' : 'false') + '">' + esc(tag) + '</button>';
  }
  function ksicBtnHtml(e, pressed, attrs) {
    var tagAttr = e.tag ? ' data-cat-tag="' + esc(e.tag) + '" data-cat-kind="industry"' : '';
    var badge = e.tag ? '기존 태그 ’' + e.tag + '‘ 호환' : '자료 준비 중';
    return '<button type="button" class="cat-chip cat-ksic-chip' + (pressed ? ' is-on' : '') + (e.tag ? '' : ' cat-ksic-unmapped') + '" data-ksic-code="' + esc(e.code) + '" data-ksic-level="' + e.level + '"' + tagAttr + (attrs || '') + ' title="' + esc(ksicLevelName(e.level) + ' ' + e.code + ' ' + e.name + ' · ' + badge) + '" aria-pressed="' + (pressed ? 'true' : 'false') + '">' + esc(e.code + ' ' + e.name) + '</button>';
  }
  function buildIndustryGroupHtml() {
    var html = '<div class="cat-group" data-cat-group="industry">';
    html += '<div class="cat-group-title">업종 <span>(하나만 선택 · KSIC 제11차 공식 분류표 탐색 · 진입 칩은 찾기용 그룹)</span></div>';
    html += '<div class="cat-chips" id="catIndEntries" role="group" aria-label="업종 진입 칩">' +
      IND_ENTRIES.map(function (en) { return '<button type="button" class="cat-chip cat-ind-entry" data-cat-ind-entry="' + esc(en.key) + '" aria-pressed="false">' + esc(en.label) + '</button>'; }).join('') + '</div>';
    html += '<div id="catIndPanel" class="cat-indpanel">';
    if (K) {
      IND_ENTRIES.forEach(function (en) {
        html += '<div class="cat-ind-reps" data-cat-ind-panel="' + esc(en.key) + '" hidden>';
        html += '<p class="cat-small">' + esc(en.label) + ' 대표 하부 선택 — 공식 코드 기준. 전체 목록·검색은 아래 「전체 업종 펼치기·검색」.</p>';
        html += '<div class="cat-chips">';
        (en.reps || []).forEach(function (rep, ri) {
          if (rep.code) {
            var e = findKsic(rep.code);
            if (e) html += ksicBtnHtml(e, false, ' data-cat-rep="' + ri + '"');
          } else if (rep.options && rep.options.length) {
            html += '<span class="cat-rep-option" data-cat-rep-option="' + ri + '"><span class="cat-rep-label">' + esc(rep.label) + '</span> ';
            rep.options.forEach(function (code) {
              var e = findKsic(code);
              if (e) html += ksicBtnHtml(e, false, ' data-cat-rep-opt="' + ri + '"');
            });
            html += '</span>';
          }
        });
        html += '</div></div>';
      });
      /* 전체 업종 펼치기(지연 렌더) */
      html += '<div id="catIndFull" hidden data-cat-ind-full="1"></div>';
    } else {
      html += '<p class="cat-small">KSIC 분류표 데이터를 불러오지 못했습니다.</p>';
    }
    html += '</div>';
    html += '<div class="cat-btn-row"><button type="button" id="catIndExpand" class="cat-btn" aria-expanded="false">전체 업종 펼치기·검색</button><button type="button" id="catIndClear" class="cat-btn" hidden>업종 선택 해제</button></div>';
    html += '<p id="catIndSel" class="cat-small" data-cat-ind-sel="1"></p>';
    html += '<label class="cat-query-wrap" for="catIndSearch"><span class="cat-small">업종 검색</span><input id="catIndSearch" type="search" autocomplete="off" placeholder="예: 반도체, 도로, 발전, 사무"></label>';
    html += '<div id="catIndSearchResults" class="cat-list" hidden></div>';
    html += '<p class="cat-small">업종 진입 칩·대표 칩은 찾기용 화면 그룹이며 공식 KSIC 코드가 아니고 위험 수준을 뜻하지 않습니다. 업종만으로 위험을 확정하지 않으며 현장 위험평가·HOLD를 유지합니다. 업종을 바꿔도 선택한 작업·안전조치는 유지됩니다.</p>';
    html += '</div>';
    return html;
  }
  function buildWorkGroupHtml() {
    var html = '<div class="cat-group" data-cat-group="work">';
    html += '<div class="cat-group-title">작업 유형 <span>(복수 선택 · 실제 수행 행위 기준 · KSIC 공식 분류 아님)</span></div>';
    html += '<p id="catWorkSummary" class="cat-sel-line" data-cat-work-summary="1" role="status" aria-live="polite"></p>';
    html += '<div class="cat-subgroup" data-cat-highrisk="1"><div class="cat-subgroup-title">고위험 작업 조건 <span class="cat-small">(별도 표시 · 복수 선택 · 상황에 따라 위험 상향 가능 · HOLD)</span></div>';
    html += '<div class="cat-chips" role="group" aria-label="고위험 작업 조건 첫 줄">' +
      HIGH_RISK_QUICK.map(function (q) { return chipHtml(q.tag, 'work', false, 'cat-chip-risk', q.tag + ' (고위험 작업 조건)', ' data-cat-quick="1"').replace('>' + esc(q.tag) + '<', '>' + esc(q.label) + '<'); }).join('') +
      '<button type="button" id="catWorkOther" class="cat-btn" data-cat-work-entry="기타" aria-expanded="false">기타 · 전체 목록</button></div>';
    html += '</div>';
    html += '<div class="cat-chips" id="catWorkEntries" role="group" aria-label="작업 행동 분류 진입">' +
      WORK_ENTRIES.map(function (en) { return '<button type="button" class="cat-chip cat-work-entry" data-cat-work-entry="' + esc(en.key) + '" aria-pressed="false">' + esc(en.label) + '</button>'; }).join('') + '</div>';
    html += '<div id="catWorkGroups">';
    WORK_GROUPS.forEach(function (gr) {
      var hiddenDefault = gr.id === 'highrisk' ? '' : ' hidden';
      html += '<details class="cat-subgroup cat-work-group" data-cat-work-group="' + esc(gr.id) + '" data-cat-entries="' + esc(gr.entries.join(',')) + '"' + hiddenDefault + (gr.id === 'daily' ? '' : '') + '>';
      html += '<summary><b>' + esc(gr.name) + '</b> <span class="cat-small" data-cat-group-count="' + esc(gr.id) + '"></span>' + (gr.note ? ' <span class="cat-small">— ' + esc(gr.note) + '</span>' : '') + '</summary>';
      html += '<div class="cat-chips">';
      (gr.tags || []).forEach(function (t) { html += chipHtml(t, 'work', false, '', t, ' data-cat-work-leaf="1"'); });
      (gr.placeholders || []).forEach(function (p) {
        html += '<button type="button" class="cat-chip cat-chip-placeholder" disabled aria-disabled="true" data-cat-placeholder="1">' + esc(p) + ' <span class="cat-small">· 자료 준비 중</span></button>';
      });
      if (!(gr.tags || []).length && !(gr.placeholders || []).length) html += '<span class="cat-small">자료 준비 중</span>';
      html += '</div></details>';
    });
    html += '</div>';
    html += '<div class="cat-btn-row"><button type="button" id="catWorkExpandAll" class="cat-btn" aria-expanded="false">전체 작업 목록 펼치기</button></div>';
    html += '<label class="cat-query-wrap" for="catWorkSearch"><span class="cat-small">작업 검색</span><input id="catWorkSearch" type="search" autocomplete="off" placeholder="예: 고소, 정비, 지게차, 사무"></label>';
    html += '<div id="catWorkSearchResults" class="cat-list" hidden></div>';
    html += '<p class="cat-small">그룹은 작업을 찾기 쉽게 묶은 화면 분류이며 KSIC 공식 분류가 아닙니다. 「일반·일상작업」도 저위험으로 확정되지 않습니다 — 작업 상황에 따라 위험이 올라갈 수 있고 현장 위험평가·HOLD가 기준입니다.</p>';
    html += '</div>';
    return html;
  }
  function buildAncillaryGroupHtml() {
    var html = '<div class="cat-group" data-cat-group="ancillary">';
    html += '<div class="cat-group-title">안전조치(선택) <span>(선택한 작업에 관련된 보조 태그 · 작업유형 아님 — 정확 일치를 만들지 않음)</span></div>';
    html += '<p id="catAncHint" class="cat-small" data-cat-anc-hint="1"></p>';
    html += '<div class="cat-chips" id="catAncChips" role="group" aria-label="안전조치(선택) 태그 선택">' + D.ancillaryTags.map(function (t) { return chipHtml(t, 'ancillary', false, 'cat-chip-anc'); }).join('') + '</div>';
    html += '<div class="cat-btn-row"><button type="button" id="catAncToggle" class="cat-btn" aria-expanded="false" aria-controls="catAncChips">전체 안전조치 보기 (' + D.ancillaryTags.length + '개)</button><span id="catAncCount" class="cat-small"></span></div>';
    html += '</div>';
    return html;
  }
  function buildFilters() {
    if (!els.filters || els.filters.getAttribute('data-cat-built') === '1') return;
    var html = buildIndustryGroupHtml() + buildWorkGroupHtml() + buildAncillaryGroupHtml();
    html += '<div class="cat-btn-row"><button type="button" id="catReset" class="cat-btn">선택 초기화</button><span id="catSelectedCount" class="cat-small">선택 0개</span></div>';
    els.filters.innerHTML = html;
    els.filters.setAttribute('data-cat-built', '1');
  }

  /* 전체 업종 펼치기(지연 렌더) — 대분류 → 중분류 → 소분류, 그룹 열면 세분류·세세분류까지 */
  function buildIndFull() {
    var box = doc.getElementById('catIndFull');
    if (!box || box.getAttribute('data-built') === '1' || !K) return;
    var html = '';
    html += '<p class="cat-small">KSIC 제11차 공식 분류표(' + esc(K.meta.effective) + ' 시행 · ' + esc(K.meta.notice) + ') — 대분류 21 · 중분류 77 · 소분류 234 · 세분류 501 · 세세분류 1205. 항목을 누르면 단일 업종으로 선택됩니다(공식 leaf).</p>';
    K.sections.forEach(function (sec) {
      var inFreq = has(K.frequent, sec.code);
      html += '<details class="cat-subgroup cat-ksic-section" data-cat-ksic-section="' + esc(sec.code) + '"' + (inFreq ? '' : '') + '>';
      html += '<summary><b>' + esc(sec.code + ' ' + sec.name) + '</b> <span class="cat-small">(중분류 ' + sec.divisions.length + ')</span> ' + ksicBtnInline(findKsic(sec.code)) + '</summary>';
      sec.divisions.forEach(function (dv) {
        html += '<details class="cat-subgroup cat-ksic-div" data-cat-ksic-div="' + esc(dv.code) + '">';
        html += '<summary>' + esc(dv.code + ' ' + dv.name) + ' ' + ksicBtnInline(findKsic(dv.code)) + ' <span class="cat-small">(' + dv.groups.length + ')</span></summary>';
        html += '<div class="cat-chips">';
        dv.groups.forEach(function (gr) { html += ksicBtnHtml(findKsic(gr.code), false, ''); });
        html += '</div></details>';
      });
      html += '</details>';
    });
    box.innerHTML = html;
    box.setAttribute('data-built', '1');
  }
  function ksicBtnInline(e) {
    if (!e) return '';
    var tagAttr = e.tag ? ' data-cat-tag="' + esc(e.tag) + '" data-cat-kind="industry"' : '';
    return '<button type="button" class="cat-btn cat-ksic-select" data-ksic-code="' + esc(e.code) + '"' + tagAttr + ' aria-pressed="false">선택' + (e.tag ? ' · ’' + esc(e.tag) + '‘ 호환' : ' · 자료 준비 중') + '</button>';
  }

  /* 업종/작업 검색 결과 (지연 렌더) */
  function renderIndSearch() {
    var box = doc.getElementById('catIndSearchResults');
    if (!box) return;
    var q = state.indSearch.trim().toLowerCase();
    if (!q || !K) { box.hidden = true; box.innerHTML = ''; return; }
    var idx = buildKsicIndex();
    var hits = [];
    Object.keys(idx).forEach(function (code) {
      var e = idx[code];
      var own = (e.code + ' ' + e.name).toLowerCase();
      var parent = ((e.sectionName || '') + ' ' + (e.divName || '') + ' ' + (e.groupName || '') + ' ' + (e.className || '')).toLowerCase();
      if (own.indexOf(q) >= 0) { e._score = 0; hits.push(e); }
      else if (parent.indexOf(q) >= 0) { e._score = 1; hits.push(e); }
    });
    hits.sort(function (a, b) { return (a._score - b._score) || (a.level - b.level) || (a.code < b.code ? -1 : 1); });
    if (hits.length > 80) hits = hits.slice(0, 80);
    box.innerHTML = '<p class="cat-small">업종 검색 결과 ' + hits.length + '개' + (hits.length ? '' : ' — 공식 분류표에서 찾지 못했습니다(검색어를 바꿔 보세요)') + (hits.length >= 80 ? '(최대 80개 표시 — 검색어를 좁혀 주세요)' : '') + ' — 공식 KSIC 항목을 누르면 단일 업종으로 선택합니다.</p>' +
      '<div class="cat-chips">' + hits.map(function (e) { return ksicBtnHtml(e, !!(state.ksic && state.ksic.code === e.code), ''); }).join('') + '</div>';
    box.hidden = false;
  }
  function renderWorkSearch() {
    var box = doc.getElementById('catWorkSearchResults');
    if (!box) return;
    var q = state.workSearch.trim().toLowerCase();
    if (!q) { box.hidden = true; box.innerHTML = ''; return; }
    var out = [];
    WORK_GROUPS.forEach(function (gr) {
      (gr.tags || []).forEach(function (t) {
        var hay = (gr.name + ' ' + t + ' 고위험 작업 조건').toLowerCase();
        if (hay.indexOf(q) >= 0) out.push({ kind: 'tag', tag: t, group: gr.name });
      });
      (gr.placeholders || []).forEach(function (p) {
        if ((gr.name + ' ' + p).toLowerCase().indexOf(q) >= 0) out.push({ kind: 'ph', name: p, group: gr.name });
      });
    });
    box.innerHTML = '<p class="cat-small">작업 검색 결과 ' + out.length + '개' + (out.length ? '' : ' — 검토된 태그 없음(자료 준비 중일 수 있음)' + '') + '</p><div class="cat-chips">' +
      out.map(function (o) {
        if (o.kind === 'tag') return '<button type="button" class="cat-chip' + (has(state.selected, o.tag) ? ' is-on' : '') + '" data-cat-work-search-tag="' + esc(o.tag) + '" aria-pressed="' + (has(state.selected, o.tag) ? 'true' : 'false') + '">' + esc(o.tag) + '</button>';
        return '<button type="button" class="cat-chip cat-chip-placeholder" disabled aria-disabled="true">' + esc(o.name) + ' <span class="cat-small">· 자료 준비 중</span></button>';
      }).join('') + '</div>';
    box.hidden = false;
  }

  function updateFilters() {
    if (!els.filters) return;
    var sel = state.selected;
    var chips = els.filters.querySelectorAll('.cat-chip[data-cat-tag]');
    for (var i = 0; i < chips.length; i++) {
      var on = has(sel, chips[i].getAttribute('data-cat-tag'));
      chips[i].classList.toggle('is-on', on);
      chips[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    var cnt = doc.getElementById('catSelectedCount');
    if (cnt) cnt.textContent = '선택 ' + sel.length + '개';

    /* 업종(KSIC) 표시 상태 */
    var selInd = selectedByKind('industry');
    var ksic = state.ksic;
    var indEntryBtns = els.filters.querySelectorAll('#catIndEntries [data-cat-ind-entry]');
    for (var a = 0; a < indEntryBtns.length; a++) {
      var active = state.indEntry === indEntryBtns[a].getAttribute('data-cat-ind-entry');
      indEntryBtns[a].classList.toggle('is-on', active);
      indEntryBtns[a].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    var panels = els.filters.querySelectorAll('#catIndPanel [data-cat-ind-panel]');
    for (var p = 0; p < panels.length; p++) panels[p].hidden = !(state.indEntry && panels[p].getAttribute('data-cat-ind-panel') === state.indEntry);
    var full = doc.getElementById('catIndFull');
    var exp = doc.getElementById('catIndExpand');
    if (exp) { exp.setAttribute('aria-expanded', state.indShowAll ? 'true' : 'false'); exp.textContent = state.indShowAll ? '전체 업종 접기' : '전체 업종 펼치기·검색'; }
    if (state.indShowAll) buildIndFull();
    if (full) full.hidden = !state.indShowAll;
    /* 모든 KSIC 선택 버튼 is-on 동기화 */
    if (els.filters) {
      var kb = els.filters.querySelectorAll('[data-ksic-code]');
      for (var k2 = 0; k2 < kb.length; k2++) {
        var onk = !!(ksic && ksic.code === kb[k2].getAttribute('data-ksic-code'));
        kb[k2].classList.toggle('is-on', onk);
        kb[k2].setAttribute('aria-pressed', onk ? 'true' : 'false');
      }
    }
    var clr = doc.getElementById('catIndClear');
    if (clr) clr.hidden = !ksic;
    var indSel = doc.getElementById('catIndSel');
    if (indSel) {
      if (ksic) {
        indSel.innerHTML = '<b>선택한 업종</b> ' + esc(ksic.code + ' ' + ksic.name) + ' <span class="cat-tag cat-tag-sel">' + esc(ksicLevelName(ksic.level) + ' ' + ksic.code) + '</span> ' +
          (ksic.tag ? '<span class="cat-tag" data-cat-ind-mapped="' + esc(ksic.tag) + '">기존 카탈로그 태그 ’' + esc(ksic.tag) + '‘ 호환</span>' : '<span class="cat-tag cat-tag-unmet" data-cat-ind-unmapped="1">검토된 참고 레코드 없음 · 자료 준비 중(업종 공통 참고만)</span>');
      } else {
        indSel.innerHTML = '<b>선택한 업종</b> 없음 — 전체 시나리오 20종 보기';
      }
    }
    renderIndSearch();

    /* 작업 유형(복수 선택) 표시 상태 */
    var selWork = selectedByKind('work');
    var wsum = doc.getElementById('catWorkSummary');
    if (wsum) {
      if (selWork.length) {
        var highSel = selWork.filter(function (t) { return has(HIGH_RISK_TAGS, t); });
        wsum.innerHTML = '<b>선택한 작업·조건 ' + selWork.length + '개</b> ' + selWork.map(function (t) { return '<span class="cat-tag cat-tag-sel" data-cat-work-selected="' + esc(t) + '">' + esc(t) + '</span>'; }).join(' ') +
          (highSel.length ? ' <span class="cat-tag cat-tag-unmet">고위험 조건 포함 · 현장 위험평가·HOLD</span>' : '');
      } else {
        wsum.textContent = '선택한 작업·조건 없음 — 업종·작업을 고르면 정확 일치와 관련 안전조치를 표시합니다.';
      }
    }
    var weBtns = els.filters.querySelectorAll('#catWorkEntries [data-cat-work-entry]');
    for (var w = 0; w < weBtns.length; w++) {
      var wkey = weBtns[w].getAttribute('data-cat-work-entry'); if (wkey === '기타') continue;
      var wa = state.workEntry === wkey;
      weBtns[w].classList.toggle('is-on', wa);
      weBtns[w].setAttribute('aria-pressed', wa ? 'true' : 'false');
    }
    var wo = doc.getElementById('catWorkOther');
    if (wo) { wo.setAttribute('aria-expanded', state.workShowAll ? 'true' : 'false'); wo.classList.toggle('is-on', state.workShowAll); }
    var wex = doc.getElementById('catWorkExpandAll');
    if (wex) { wex.setAttribute('aria-expanded', state.workShowAll ? 'true' : 'false'); wex.textContent = state.workShowAll ? '전체 작업 목록 접기' : '전체 작업 목록 펼치기'; }
    var grs = els.filters.querySelectorAll('#catWorkGroups details[data-cat-work-group]');
    for (var gi = 0; gi < grs.length; gi++) {
      var gid = grs[gi].getAttribute('data-cat-work-group');
      var gr = null; for (var gg = 0; gg < WORK_GROUPS.length; gg++) if (WORK_GROUPS[gg].id === gid) gr = WORK_GROUPS[gg];
      if (!gr) continue;
      var showGroup = state.workShowAll || (state.workEntry && has(gr.entries, state.workEntry));
      var wasHidden = grs[gi].hidden;
      grs[gi].hidden = !showGroup;
      if (showGroup && wasHidden && !state.workShowAll) grs[gi].open = true;
      var gcount = grs[gi].querySelector('[data-cat-group-count]');
      if (gcount) {
        var nsel = (gr.tags || []).filter(function (t) { return has(sel, t); }).length;
        gcount.textContent = (nsel ? '선택 ' + nsel + '개 · ' : '') + ((gr.tags || []).length + '개 태그' + ((gr.placeholders || []).length ? ' · 자료 준비 중 ' + gr.placeholders.length + '개' : ''));
      }
    }
    renderWorkSearch();

    /* 안전조치(선택): 선택한 작업유형 관련 보조 태그만 기본 표시 + 이미 선택한 태그는 항상 표시(숨김·해제 없음) */
    var related = relatedAncillary(selWork);
    var ancChips = els.filters.querySelectorAll('#catAncChips .cat-chip[data-cat-tag]');
    var visCount = 0;
    for (var j = 0; j < ancChips.length; j++) {
      var tag = ancChips[j].getAttribute('data-cat-tag');
      var isSel = has(sel, tag);
      var show = isSel || state.showAllAncillary || (selWork.length > 0 && has(related, tag));
      ancChips[j].hidden = !show;
      ancChips[j].classList.toggle('hidden', !show);
      if (show) visCount++;
    }
    var tg = doc.getElementById('catAncToggle');
    if (tg) {
      tg.setAttribute('aria-expanded', state.showAllAncillary ? 'true' : 'false');
      tg.textContent = state.showAllAncillary ? '관련 안전조치만 보기' : '전체 안전조치 보기 (' + D.ancillaryTags.length + '개)';
    }
    var hint = doc.getElementById('catAncHint');
    if (hint) {
      if (!selWork.length) {
        hint.textContent = state.showAllAncillary
          ? '전체 안전조치를 표시 중입니다. 작업유형을 선택하면 관련 안전조치만 기본 표시합니다.'
          : '작업유형을 선택하면 그 작업에 관련된 안전조치만 기본 표시합니다. 지금은 선택한 안전조치' + (selectedByKind('ancillary').length ? '만' : '가 없어 접힌 상태') + '입니다.';
      } else {
        hint.textContent = '선택한 작업유형(' + selWork.join(', ') + ') 관련 안전조치를 검토된 카탈로그 연관으로 모아 표시합니다(합집합·중복 제거). 누락 가능성이 있으니 현장에서 빠진 안전조치는 전체 보기로 확인하세요 — UI 추천이며 필수·충분·현장 승인 아님(HOLD).';
      }
    }
    var ac = doc.getElementById('catAncCount');
    if (ac) ac.textContent = '표시 ' + visCount + '/' + D.ancillaryTags.length + '개 · 선택 ' + selectedByKind('ancillary').length + '개';
  }
  function renderFilters() { buildFilters(); updateFilters(); }

  /* r8 — 모드 라디오/검색 입력도 처음 한 번만 만들고 상태만 갱신한다(포커스·입력값 보존) */
  function buildModeRow() {
    if (!els.modeRow || els.modeRow.getAttribute('data-cat-built') === '1') return;
    els.modeRow.innerHTML =
      '<span class="cat-group-title" id="catModeLabel">출력 수준</span>' +
      '<div class="cat-chips" role="radiogroup" aria-labelledby="catModeLabel">' +
      '<button type="button" id="catModeSimple" role="radio" data-cat-mode="simple" aria-checked="' + (state.mode === 'simple') + '" tabindex="' + (state.mode === 'simple' ? '0' : '-1') + '" class="cat-chip' + (state.mode === 'simple' ? ' is-on' : '') + '">간단 — 작업군 대표 위험·대책</button>' +
      '<button type="button" id="catModeDetailed" role="radio" data-cat-mode="detailed" aria-checked="' + (state.mode === 'detailed') + '" tabindex="' + (state.mode === 'detailed' ? '0' : '-1') + '" class="cat-chip' + (state.mode === 'detailed' ? ' is-on' : '') + '">상세 — 전체 위험·대책 + 추가</button>' +
      '</div>' +
      '<label class="cat-query-wrap" for="catQuery"><span class="cat-small">키워드 검색</span>' +
      '<input id="catQuery" type="search" autocomplete="off" placeholder="예: 추락, 밀폐, HOLD" value="' + esc(state.query) + '"></label>';
    els.modeRow.setAttribute('data-cat-built', '1');
  }
  function updateModeRow() {
    if (!els.modeRow) return;
    ['simple', 'detailed'].forEach(function (m) {
      var b = doc.getElementById(m === 'simple' ? 'catModeSimple' : 'catModeDetailed');
      if (!b) return;
      var on = state.mode === m;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.setAttribute('tabindex', on ? '0' : '-1');
    });
    var inp = doc.getElementById('catQuery');
    if (inp && inp.value !== state.query) inp.value = state.query;
  }
  function renderModeRow() { buildModeRow(); updateModeRow(); }

  /* ---------- 렌더링: 결과 카드 ---------- */
  function holdLine(sc) {
    return '<p class="cat-meta">버전 v' + esc(sc.version) + ' · 개정 ' + esc(sc.revision) + ' · 기준일 ' + esc(sc.date) +
      ' · <span class="cat-hold">' + esc(sc.hold) + '</span></p>';
  }
  function tagsLine(sc) {
    return '<p class="cat-tags"><span class="cat-tags-label">주 작업 태그</span> ' +
      sc.primaryTags.map(function (t) { return '<span class="cat-tag" data-cat-primary="' + esc(t) + '">' + esc(t) + '</span>'; }).join('') +
      ' <span class="cat-tags-label">안전조치(선택)</span> ' +
      sc.ancillaryTags.map(function (t) { return '<span class="cat-tag cat-tag-anc" data-cat-ancillary="' + esc(t) + '">' + esc(t) + '</span>'; }).join('') +
      '</p>';
  }
  function sourceLine(sc) {
    var ref = sc.sourceUrl
      ? '<a class="cat-srclink" href="' + esc(sc.sourceUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(sc.sourceName) + '</a>'
      : esc(sc.sourceName);
    return '<p class="cat-src">출처: ' + ref + ' · 원문 참조 ' + esc(sc.sourceRef) + ' · ' + esc(D.meta.corpusId) + ' v' + esc(D.meta.version) + '(' + esc(D.meta.revision) + ', ' + esc(D.meta.date) + ') — 가상 참고용·현장 승인 아님(HOLD)</p>';
  }
  function contentHtml(sc, level) {
    var phases = sc[level].phases || [];
    var out = '<div class="cat-content" data-cat-level="' + level + '">';
    phases.forEach(function (ph, pi) {
      out += '<div class="cat-phase"><div class="cat-phase-name">' + (pi + 1) + '. ' + esc(ph.name) + '</div><ul class="cat-items">';
      ph.items.forEach(function (it) {
        out += '<li class="cat-item" data-cat-hazard="' + esc(it.hazard) + '"><b class="cat-hazard">' + esc(it.hazard) + '</b> → <span class="cat-measure">' + esc(it.measure) + '</span>' +
          (it.condition ? ' <span class="cat-cond">[조건: ' + esc(it.condition) + ']</span>' : '') + '</li>';
      });
      out += '</ul></div>';
    });
    out += '</div>';
    return out;
  }
  function dlHtml(sc, level) {
    var extLabel = MODE_LABEL[level];
    var base = 'assets/jsa-catalog/' + sc.id + '-' + level;
    var fname = 'HSE-JSA-참고카탈로그(' + sc.fileLabel + ')_' + extLabel;
    var xId = 'catDl-' + sc.id + '-' + level + '-xlsx';
    var pId = 'catDl-' + sc.id + '-' + level + '-pdf';
    return '<div class="cat-dl-row">' +
      '<a id="' + esc(xId) + '" class="cat-dl cat-dl-x" data-cat-dl="xlsx" data-cat-id="' + esc(sc.id) + '" data-cat-level="' + level + '" href="' + esc(base) + '.xlsx" download="' + esc(fname) + '.xlsx" aria-label="' + esc(sc.title) + ' 참고 카탈로그 Excel (' + extLabel + ')">Excel (.xlsx)</a>' +
      '<a id="' + esc(pId) + '" class="cat-dl cat-dl-p" data-cat-dl="pdf" data-cat-id="' + esc(sc.id) + '" data-cat-level="' + level + '" href="' + esc(base) + '.pdf" download="' + esc(fname) + '.pdf" aria-label="' + esc(sc.title) + ' 참고 카탈로그 PDF (' + extLabel + ')">PDF</a>' +
      '</div>';
  }
  function detOnlyHtml(sc, detOnly, kind) {
    var partial = kind === 'partial' || kind === 'common' || kind === 'industryOnly' || kind === 'ancillaryOnly';
    var items = (detOnly.items || []).map(function (it) {
      return '<li class="cat-detonly-item"><b class="cat-hazard">' + esc(it.hazard) + '</b> → <span class="cat-measure">' + esc(it.measure) + '</span>' +
        (it.condition ? ' <span class="cat-cond">[조건: ' + esc(it.condition) + ']</span>' : '') + ' <span class="cat-small">(' + esc(it.phase) + ' · 상세본 전용)</span></li>';
    }).join('');
    if (partial) {
      return '<div class="cat-detonly-box" data-cat-detonly="1" data-cat-detonly-partial="1">' +
        '<p class="cat-detonly-title"><b>상세본 전용 매치 — 간단본에는 이 위험·대책이 없습니다.</b></p>' +
        '<ul class="cat-detonly-list">' + items + '</ul>' +
        '<p class="cat-small"><b>부분 관련 결과(정확 일치 아님 · HOLD)</b> — 선택한 조건을 모두 만족하지 않아 상세본으로 바꿔도 내려받기 링크를 제공하지 않습니다. 「상세본 내용 보기」로 내용만 확인하고, 필요한 파일은 현장 검토 후 직접 작성하세요. 자동 승인·병합 없음(HOLD).</p>' +
        '<button type="button" class="cat-btn cat-btn-detailed" data-cat-pick-detailed="' + esc(sc.id) + '">상세본 내용 보기</button>' +
        '</div>';
    }
    return '<div class="cat-detonly-box" data-cat-detonly="1">' +
      '<p class="cat-detonly-title"><b>상세본 전용 매치 — 간단본에는 이 위험·대책이 없습니다.</b></p>' +
      '<ul class="cat-detonly-list">' + items + '</ul>' +
      '<p class="cat-small">검색어와 일치하는 내용은 상세본에만 있습니다. 간단본 파일에는 포함되지 않으므로 다운로드 전에 상세본을 선택하세요. 자동 승인·병합 없음(HOLD).</p>' +
      '<button type="button" class="cat-btn cat-btn-detailed" data-cat-pick-detailed="' + esc(sc.id) + '">상세본 선택해 다운로드</button>' +
      '</div>';
  }
  function cardBadge(kind, exactCombo) {
    if (kind === 'exact') return exactCombo
      ? '<span class="chip cat-badge cat-badge-exact" data-cat-match="exact-combo">정확 일치 · 업종+작업 조합</span>'
      : '<span class="chip cat-badge cat-badge-exact" data-cat-match="exact">정확 일치</span>';
    if (kind === 'common') return '<span class="chip cat-badge cat-badge-common" data-cat-match="common">업종 공통 참고 · 선택한 업종에 특화되지 않음</span>';
    if (kind === 'industryOnly') return '<span class="chip cat-badge cat-badge-partial" data-cat-match="industry-only">업종만 일치 · 작업 불일치(무관)</span>';
    if (kind === 'ancillaryOnly') return '<span class="chip cat-badge cat-badge-partial" data-cat-match="ancillary-only">안전조치만 겹침 · 업종·작업 불일치(무관)</span>';
    if (kind === 'partial') return '<span class="chip cat-badge cat-badge-partial" data-cat-match="partial">부분 관련 · 정확 일치 아님</span>';
    return '<span class="chip cat-badge cat-badge-all" data-cat-match="all">전체 시나리오</span>';
  }
  function cardHtml(sc, kind, partialInfo, detOnly, exactCombo) {
    var level = state.mode;
    var badge = cardBadge(kind, exactCombo);
    if (detOnly) badge += '<span class="chip cat-badge cat-badge-detonly" data-cat-match-level="detailed">상세본 전용 매치 — 간단본에는 없음</span>';
    var html = '<article class="cat-card" data-cat-result="' + kind + '" data-cat-id="' + esc(sc.id) + '" data-cat-mode="' + level + '"' + (detOnly ? ' data-cat-detonly="1" data-cat-match-level="detailed"' : '') + '>';
    html += '<header class="cat-card-head"><h4 class="cat-title">' + esc(sc.title) + '</h4>' + badge +
      '<span class="chip cat-chip-static">업종 ' + esc(sc.industry) + '</span><span class="chip cat-chip-static">작업유형 ' + esc(sc.workType) + '</span></header>';
    html += holdLine(sc);
    html += '<p class="cat-summary">' + esc(sc.summary) + '</p>';
    if (sc.compoundHold) html += '<p class="cat-compound" data-cat-compound="1"><b>복합 작업 HOLD</b> — ' + esc(sc.compoundHold) + '</p>';
    if ((kind === 'partial' || kind === 'common' || kind === 'industryOnly' || kind === 'ancillaryOnly') && partialInfo) {
      html += '<div class="cat-unmet-box" data-cat-unmet="' + esc((partialInfo.unmet || []).join('|')) + '" data-cat-unmet-kind="' + esc(kind) + '">' +
        ((partialInfo.unmet || []).length ? '<b>미충족 태그</b> ' + partialInfo.unmet.map(function (t) { return '<span class="cat-tag cat-tag-unmet">' + esc(t) + '</span>'; }).join('') : '') +
        '<ul class="cat-unmet-msgs">' + partialInfo.messages.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('') + '</ul>' +
        (kind === 'common'
          ? '<p class="cat-small">업종 공통 참고자료입니다 — 선택한 업종에 특화된 정확 일치가 아니므로 내려받기를 제공하지 않습니다(HOLD). 원본 공통 참고양식은 아래 「단독 선택」으로 독립 명시 선택하면 접근할 수 있습니다.</p>'
          : kind === 'industryOnly'
            ? '<p class="cat-small">선택한 작업유형과 맞지 않아 기본 숨김된 무관 카드입니다(업종만 일치). 정확 일치·승인 아님(HOLD).</p>'
            : kind === 'ancillaryOnly'
              ? '<p class="cat-small">업종·작업유형은 일치하지 않고 선택한 안전조치(선택) 태그만 겹치는 무관 카드입니다 — 실제 업종 일치 카드와 구분됩니다. 정확 일치·승인 아님, 내려받기 미제공(HOLD).</p>'
              : '<p class="cat-small">부분 관련 결과는 정확 일치가 아니므로 내려받기를 제공하지 않습니다. 현장 검토 후 사용하세요(HOLD).</p>') +
        '</div>';
    }
    html += tagsLine(sc);
    html += sourceLine(sc);
    html += contentHtml(sc, level);
    html += '<p class="cat-count">위험·대책 ' + sc.counts[level + 'Hazards'] + '쌍 (' + MODE_LABEL[level] + ') — ' + esc(D.meta.notice) + '</p>';
    if (detOnly) html += detOnlyHtml(sc, detOnly, kind);
    if (kind === 'common' && TAG_KIND[sc.workType] === 'work') {
      html += '<div class="cat-dl-row"><button type="button" class="cat-btn cat-btn-common-pick" data-cat-pick-common="' + esc(sc.workType) + '">「' + esc(sc.workType) + '」만 단독 선택해 원본 공통 참고양식 보기</button></div>';
    }
    if ((kind === 'exact' || kind === 'all') && !detOnly) html += dlHtml(sc, level);
    html += '</article>';
    return html;
  }

  function queryEmptyHtml() {
    return '<div id="catQueryEmpty" class="cat-query-empty" data-cat-query-empty="1" role="status">' +
      '<b>검색어와 일치하는 결과가 없습니다.</b> ' +
      '<span id="catQueryEmptyText">검색어: “' + esc(state.query.trim()) + '”</span> ' +
      '<button type="button" id="catQueryReset" class="cat-btn">검색어 지우기</button>' +
      '<span class="cat-small"> 태그 조건에 따른 안내(정확 일치 없음/빈 양식 fallback)는 검색어와 별개로 아래에 표시됩니다.</span>' +
      '</div>';
  }
  function blankFormRow(idp) {
    return '<div class="cat-dl-row">' +
      '<a id="' + idp + 'Xlsx" class="cat-dl cat-dl-x" href="assets/jsa-blank-form.xlsx" download="HSE-JSA-표준양식(빈양식).xlsx" aria-label="빈 양식 Excel">빈 양식 Excel (.xlsx)</a>' +
      '<a id="' + idp + 'Pdf" class="cat-dl cat-dl-p" href="assets/jsa-blank-form.pdf" download="HSE-JSA-표준양식(빈양식).pdf" aria-label="빈 양식 PDF">빈 양식 PDF</a>' +
      '</div>';
  }
  function ksicUnmappedHtml() {
    var k = state.ksic;
    return '<div id="catKsicNotice" class="cat-fallback" data-cat-ksic-unmapped="1">' +
      '<p class="cat-fallback-title"><b>선택한 업종(' + esc(k.code + ' ' + k.name) + ') — 자료 준비 중</b></p>' +
      '<p>이 KSIC 업종에 맞는 검토된 참고 카탈로그 레코드가 아직 없습니다. <b>정확 일치·자동 안전판정으로 처리하지 않습니다.</b> 작업유형을 고르면 <b>업종 공통 참고</b>만 볼 수 있으며, 그 밖에는 아래 <b>미작성 빈 양식</b>으로 현장에서 직접 작성·검토하세요(HOLD).</p>' +
      blankFormRow('catKsicBlank') +
      '<p class="cat-small">업종 선택 해제를 누르면 전체 시나리오 20종 보기로 돌아갑니다. 업종만으로 위험 수준을 확정하지 않습니다.</p></div>';
  }
  function setStatus(text) {
    if (els.status) els.status.textContent = text;
  }
  var KIND_ORDER = { common: 0, partial: 1, industryOnly: 2, ancillaryOnly: 3 };

  function renderResults() {
    if (!els.results) return;
    var unmapped = !!(state.ksic && !state.ksic.tag);
    var unmappedLabel = unmapped ? (state.ksic.code + ' ' + state.ksic.name) : '';
    var res = evaluateTags(state.selected, { unmappedIndustry: unmapped, unmappedLabel: unmappedLabel });
    var q = state.query.trim();
    var html = '';
    if (res.empty) {
      if (unmapped) {
        html = ksicUnmappedHtml();
        els.results.innerHTML = html;
        setStatus('업종 자료 준비 중 — ' + state.ksic.code + ' ' + state.ksic.name + ' · 작업유형을 선택하면 업종 공통 참고를 표시합니다(HOLD)');
        return;
      }
      var allIds = res.all.filter(function (id) { return matchesQuery(byId(id), q); });
      var allDetOnly = {};
      allIds.forEach(function (id) { var d = detailedOnlyInfo(byId(id), q); if (d && state.mode === 'simple') allDetOnly[id] = d; });
      html += '<section id="catAllSection" data-cat-section="all"><div class="cat-sec-head"><b>전체 시나리오 ' + D.scenarios.length + '종</b> <span id="catAllCount" class="cat-small">표시 ' + allIds.length + '개</span></div>';
      html += '<p class="cat-small">업종(하나만 선택)과 작업유형(복수)을 고르면 선택한 조건을 모두 포함하는 <b>정확 일치</b>만 따로 보여 줍니다. 선택 없이도 각 시나리오를 간단/상세로 내려받을 수 있습니다.</p>';
      if (q && !allIds.length) html += queryEmptyHtml();
      html += '<div class="cat-list" id="catAllList">' + allIds.map(function (id) { return cardHtml(byId(id), 'all', null, allDetOnly[id] || null); }).join('') + '</div></section>';
      els.results.innerHTML = html;
      var nDet = Object.keys(allDetOnly).length;
      setStatus('전체 시나리오 ' + allIds.length + '/' + D.scenarios.length + '개 표시' + (q ? ' · 검색어 “' + q + '”' : '') +
        (nDet ? ' · 상세본 전용 매치 ' + nDet + '개' : '') + (q && !allIds.length ? ' — 검색어 일치 없음' : ''));
      return;
    }
    var selLabel = res.selection.map(function (t) { return '<span class="cat-tag cat-tag-sel" data-cat-selected="' + esc(t) + '">' + esc(t) + '</span>'; }).join(' ');
    html += '<div id="catSelectionLine" class="cat-sel-line"><b>선택 조건</b> ' + selLabel + '</div>';
    if (unmapped) html += ksicUnmappedHtml();

    var hasInd = res.selection.some(function (t) { return TAG_KIND[t] === 'industry'; });
    var exactCombo = hasInd && res.selection.some(function (t) { return TAG_KIND[t] === 'work'; });
    var exactIds = res.exact.filter(function (id) { return matchesQuery(byId(id), q); });
    var partialAll = res.partial.map(function (p) { var sc = byId(p.id); return { p: p, sc: sc, ok: matchesQuery(sc, q) }; }).filter(function (x) { return x.ok; });
    var commonShown = partialAll.filter(function (x) { return x.p.kind === 'common'; });
    var partialShown = partialAll.filter(function (x) { return x.p.kind === 'partial'; });
    var hiddenShown = partialAll.filter(function (x) { return x.p.kind === 'industryOnly' || x.p.kind === 'ancillaryOnly'; });
    var nHiddenInd = hiddenShown.filter(function (x) { return x.p.kind === 'industryOnly'; }).length;
    var nHiddenAnc = hiddenShown.filter(function (x) { return x.p.kind === 'ancillaryOnly'; }).length;
    var detOnlyMap = {};
    if (q && state.mode === 'simple') {
      exactIds.forEach(function (id) { var d = detailedOnlyInfo(byId(id), q); if (d) detOnlyMap[id] = d; });
      partialAll.forEach(function (x) { var d = detailedOnlyInfo(x.sc, q); if (d) detOnlyMap[x.sc.id] = d; });
    }
    var totalMatch = exactIds.length + commonShown.length + partialShown.length + hiddenShown.length;
    if (q && totalMatch === 0) html += queryEmptyHtml();

    if (res.exact.length === 0) {
      html += '<div id="catFallback" class="cat-fallback" data-cat-fallback="1">' +
        '<p class="cat-fallback-title"><b>정확 일치(업종+작업 조합) 시나리오가 없습니다 — 현장 검토 필요(HOLD)</b></p>' +
        '<p id="catFallbackText">선택한 조건(' + res.selection.map(esc).join(' · ') + ')을 모두 포함하는 큐레이션 시나리오가 없습니다. 자동으로 위험요인을 합치거나 승인하지 않습니다.' +
        (commonShown.length ? ' 아래 <b>업종 공통 참고</b>는 업종 공통 참고자료이며 정확 일치·승인이 아닙니다(HOLD).' : '') +
        ' 조건을 바꾸거나 아래 <b>미작성 빈 양식</b>으로 현장에서 직접 작성·검토하세요.</p>' +
        blankFormRow('catFallback') +
        '<p class="cat-small">빈 양식은 미작성 표준 양식이며 현장 승인 문서가 아닙니다. 실제 현장 조건에 맞게 작성·검토 후 사용하세요.</p></div>';
    } else {
      html += '<section id="catExactSection" data-cat-section="exact"><div class="cat-sec-head"><b>정확 일치' + (exactCombo ? ' · 업종+작업 조합' : '') + '</b> <span id="catExactCount" class="cat-small">' + exactIds.length + '개</span></div>';
      html += '<div class="cat-list" id="catExactList">' + exactIds.map(function (id) { return cardHtml(byId(id), 'exact', null, detOnlyMap[id] || null, exactCombo); }).join('') + '</div></section>';
    }
    if (commonShown.length) {
      html += '<section id="catCommonSection" data-cat-section="common"><div class="cat-sec-head"><b>업종 공통 참고</b> <span id="catCommonCount" class="cat-small">' + commonShown.length + '개</span></div>';
      html += '<p class="cat-small">선택한 <b>주 작업유형과 일치하는 업종 공통</b> 참고자료입니다. 선택한 업종에 특화되지 않았으므로 <b>업종 공통 · 선택한 업종에 특화되지 않음</b>으로 표시하며, 정확 일치·승인이 아니므로 내려받기를 제공하지 않습니다(HOLD).</p>';
      html += '<div class="cat-list" id="catCommonList">' + commonShown.map(function (x) { return cardHtml(x.sc, 'common', x.p, detOnlyMap[x.sc.id] || null); }).join('') + '</div></section>';
    }
    if (partialShown.length) {
      html += '<section id="catPartialSection" data-cat-section="partial"><div class="cat-sec-head"><b>부분 관련 — 정확 일치 아님</b> <span id="catPartialCount" class="cat-small">' + partialShown.length + '개</span></div>';
      html += '<p class="cat-small">선택한 조건 일부만 관련된 시나리오입니다. <b>미충족 태그</b>를 확인하고 현장 검토 후 사용하세요. 부분 관련 결과는 내려받기를 제공하지 않습니다.</p>';
      html += '<div class="cat-list" id="catPartialList">' + partialShown.map(function (x) { return cardHtml(x.sc, 'partial', x.p, detOnlyMap[x.sc.id] || null); }).join('') + '</div></section>';
    }
    if (hiddenShown.length) {
      html += '<div id="catHiddenBox" data-cat-hidden-box="1"><button type="button" id="catHiddenToggle" class="cat-btn" aria-expanded="' + (state.showHiddenIndustryOnly ? 'true' : 'false') + '" aria-controls="catHiddenSection">' +
        (state.showHiddenIndustryOnly ? '숨긴 무관 카드 접기 (' + hiddenShown.length + '개)' : '숨긴 무관 카드 보기 (' + hiddenShown.length + '개)') + ' — 업종만 일치 ' + nHiddenInd + ' · 안전조치만 겹침 ' + nHiddenAnc + '</button>' +
        '<span class="cat-small"> 선택한 작업유형·업종과 맞지 않아 기본 숨김된 무관 카드입니다(업종만 일치 또는 안전조치 태그만 겹침 · 서로 구분).</span></div>';
      if (state.showHiddenIndustryOnly) {
        html += '<section id="catHiddenSection" data-cat-section="hidden"><div class="cat-sec-head"><b>숨긴 카드 — 업종만 일치·안전조치만 겹침(무관)</b> <span id="catHiddenCount" class="cat-small">' + hiddenShown.length + '개</span></div>';
        html += '<p class="cat-small">업종·작업이 실제로 일치하는 카드(업종만 일치)와 선택한 안전조치(선택) 태그만 겹치는 카드(안전조치만 겹침)를 뱃지로 구분했습니다. 모두 정확 일치·승인 아님, 내려받기 미제공(HOLD).</p>';
        html += '<div class="cat-list" id="catHiddenList">' + hiddenShown.map(function (x) { return cardHtml(x.sc, x.p.kind, x.p, detOnlyMap[x.sc.id] || null); }).join('') + '</div></section>';
      }
    }
    els.results.innerHTML = html;
    var nDet = Object.keys(detOnlyMap).length;
    setStatus('정확 일치 ' + exactIds.length + '/' + res.exact.length + '개 표시 · 업종 공통 참고 ' + commonShown.length + '개 · 부분 관련 ' + partialShown.length + '/' + res.partial.filter(function (p) { return p.kind === 'partial'; }).length + '개' +
      (hiddenShown.length ? ' · 숨긴 무관 카드 ' + hiddenShown.length + '개(업종만 일치 ' + nHiddenInd + '·안전조치만 겹침 ' + nHiddenAnc + ')' + (state.showHiddenIndustryOnly ? '(표시 중)' : '') : '') +
      (q ? ' · 검색어 “' + q + '”' : '') + (nDet ? ' · 상세본 전용 매치 ' + nDet + '개' : '') +
      (q && totalMatch === 0 ? ' — 검색어 일치 없음(태그 조건 안내와 별개)' : ''));
  }

  function ensureRendered() {
    if (rendered) return;
    if (!els.filters || !els.modeRow || !els.results) return;
    rendered = true;
    buildFilters();
    buildModeRow();
    updateFilters();
    updateModeRow();
    renderResults();
  }

  /* ---------- 상태 변경 ---------- */
  function normalizeSelection() {
    state.selected = uniq(state.selected).sort();
  }
  function toggleTag(tag) {
    ensureRendered();
    if (TAG_KIND[tag] === 'industry') {
      /* 업종 단일 선택 — 다른 업종 leaf 선택 시 기존 업종 교체, 같은 업종 재클릭 시 해제. 작업·안전조치 태그는 유지 */
      if (has(state.selected, tag)) { state.selected = state.selected.filter(function (t) { return t !== tag; }); state.ksic = null; }
      else {
        state.selected = state.selected.filter(function (t) { return TAG_KIND[t] !== 'industry'; }).concat([tag]);
        var code = tagPrimaryCodes()[tag];
        var e = code ? findKsic(code) : null;
        if (e) state.ksic = { code: e.code, name: e.name, level: e.level, section: e.section, tag: tag };
      }
    } else if (has(state.selected, tag)) {
      state.selected = state.selected.filter(function (t) { return t !== tag; });
    } else {
      state.selected.push(tag);
    }
    normalizeSelection();
    updateFilters();
    renderResults();
  }
  function selectKsic(code) {
    ensureRendered();
    var e = findKsic(code);
    if (!e) return;
    if (state.ksic && state.ksic.code === e.code) { clearIndustry(); return; }  /* 같은 leaf 재클릭 → 해제 */
    state.selected = state.selected.filter(function (t) { return TAG_KIND[t] !== 'industry'; });
    if (e.tag) state.selected.push(e.tag);
    normalizeSelection();
    state.ksic = { code: e.code, name: e.name, level: e.level, section: e.section, tag: e.tag || null };
    if (!state.indShowAll) state.indEntry = entryForSection(e.section);
    updateFilters();
    renderResults();
  }
  function entryForSection(sec) {
    for (var i = 0; i < IND_ENTRIES.length; i++) if (has(IND_ENTRIES[i].sections, sec)) return IND_ENTRIES[i].key;
    return null;
  }
  function clearIndustry() {
    ensureRendered();
    state.selected = state.selected.filter(function (t) { return TAG_KIND[t] !== 'industry'; });
    state.ksic = null;
    normalizeSelection();
    updateFilters();
    renderResults();
  }
  function clearSelection() {
    ensureRendered();
    state.selected = [];
    state.ksic = null;
    state.indEntry = null; state.indShowAll = false; state.indSearch = '';
    state.workEntry = null; state.workShowAll = false; state.workSearch = '';
    state.showHiddenIndustryOnly = false;
    state.showAllAncillary = false;
    var ei = doc.getElementById('catIndSearch'); if (ei) ei.value = '';
    var wi = doc.getElementById('catWorkSearch'); if (wi) wi.value = '';
    updateFilters();
    renderResults();
  }
  function setShowAllAncillary(on) {
    ensureRendered();
    state.showAllAncillary = !!on;
    updateFilters();
  }
  function setShowHiddenIndustryOnly(on) {
    ensureRendered();
    state.showHiddenIndustryOnly = !!on;
    renderResults();
  }
  function pickCommon(workTag) {
    if (TAG_KIND[workTag] !== 'work') return;
    ensureRendered();
    state.selected = [workTag];
    state.ksic = null;
    normalizeSelection();
    updateFilters();
    renderResults();
    var card = null;
    try { card = doc.querySelector('#catExactList .cat-card[data-cat-id]'); } catch (e) { card = null; }
    if (card && card.querySelector) {
      var a = card.querySelector('.cat-dl');
      if (a) { try { a.focus({ preventScroll: true }); } catch (e) { try { a.focus(); } catch (e2) { /* ignore */ } } }
    }
  }
  function focusModeRadio(mode) {
    var b = doc.getElementById(mode === 'detailed' ? 'catModeDetailed' : 'catModeSimple');
    if (b) { try { b.focus({ preventScroll: true }); } catch (e) { try { b.focus(); } catch (e2) { /* ignore */ } } }
  }
  function setMode(mode) {
    if (mode !== 'simple' && mode !== 'detailed') return;
    ensureRendered();
    if (state.mode === mode) { updateModeRow(); return; }
    state.mode = mode;
    updateModeRow();
    renderResults();
  }
  function setQuery(q) {
    ensureRendered();
    state.query = String(q == null ? '' : q);
    renderResults();
  }
  function resetQuery() {
    ensureRendered();
    state.query = '';
    var inp = doc.getElementById('catQuery');
    if (inp) { inp.value = ''; try { inp.focus({ preventScroll: true }); } catch (e) { try { inp.focus(); } catch (e2) { /* ignore */ } } }
    renderResults();
  }
  function pickDetailed(id) {
    ensureRendered();
    state.mode = 'detailed';
    updateModeRow();
    renderResults();
    var dl = doc.getElementById('catDl-' + id + '-detailed-xlsx') || doc.getElementById('catModeDetailed');
    if (dl) { try { dl.focus({ preventScroll: true }); } catch (e) { try { dl.focus(); } catch (e2) { /* ignore */ } } }
  }

  function mount() {
    if (mounted) return true;
    var box = doc.getElementById('refCatalogBox');
    var body = doc.getElementById('refCatalogBody');
    if (!box || !body) return false;
    els.box = box;
    els.filters = doc.getElementById('catFilters');
    els.modeRow = doc.getElementById('catModeRow');
    els.results = doc.getElementById('catResults');
    els.status = doc.getElementById('catResultStatus');
    if (!els.filters || !els.modeRow || !els.results) return false;
    var mEl = doc.getElementById('catMeta');
    if (mEl) mEl.textContent = statusMetaText();
    var sEl = doc.getElementById('catSourceNote');
    if (sEl) sEl.textContent = D.meta.sourceNote;
    box.addEventListener('toggle', function () { if (box.open) ensureRendered(); });
    doc.addEventListener('click', function (ev) {
      var t = ev.target;
      while (t && t !== doc) {
        if (t.getAttribute && t.getAttribute('data-ksic-code') !== null) { ev.preventDefault(); selectKsic(t.getAttribute('data-ksic-code')); return; }
        if (t.getAttribute && t.getAttribute('data-cat-ind-entry') !== null) { ev.preventDefault();
          var key = t.getAttribute('data-cat-ind-entry');
          state.indEntry = state.indEntry === key ? null : key;
          state.indShowAll = false;
          updateFilters();
          return;
        }
        if (t.getAttribute && t.getAttribute('data-cat-work-entry') !== null) {
          ev.preventDefault();
          var wkey = t.getAttribute('data-cat-work-entry');
          if (wkey === '기타') { state.workShowAll = !state.workShowAll; if (state.workShowAll) state.workEntry = null; updateFilters(); return; }
          state.workEntry = state.workEntry === wkey ? null : wkey;
          state.workShowAll = false;
          updateFilters();
          return;
        }
        if (t.getAttribute && t.getAttribute('data-cat-work-search-tag') !== null) { ev.preventDefault(); toggleTag(t.getAttribute('data-cat-work-search-tag')); return; }
        if (t.getAttribute && t.getAttribute('data-cat-tag') !== null && t.classList && t.classList.contains('cat-chip')) {
          toggleTag(t.getAttribute('data-cat-tag'));
          return;
        }
        if (t.id === 'catReset') { clearSelection(); return; }
        if (t.id === 'catIndClear') { clearIndustry(); return; }
        if (t.id === 'catIndExpand') { state.indShowAll = !state.indShowAll; if (state.indShowAll) state.indEntry = null; updateFilters(); return; }
        if (t.id === 'catWorkExpandAll') { state.workShowAll = !state.workShowAll; if (state.workShowAll) state.workEntry = null; updateFilters(); return; }
        if (t.id === 'catAncToggle') { setShowAllAncillary(!state.showAllAncillary); return; }
        if (t.id === 'catQueryReset') { resetQuery(); return; }
        if (t.id === 'catHiddenToggle') { setShowHiddenIndustryOnly(!state.showHiddenIndustryOnly); return; }
        if (t.getAttribute && t.getAttribute('data-cat-pick-common') !== null) { pickCommon(t.getAttribute('data-cat-pick-common')); return; }
        if (t.getAttribute && t.getAttribute('data-cat-pick-detailed') !== null) { pickDetailed(t.getAttribute('data-cat-pick-detailed')); return; }
        if (t.getAttribute && t.getAttribute('data-cat-mode') !== null && t.getAttribute('role') === 'radio') { setMode(t.getAttribute('data-cat-mode')); return; }
        t = t.parentNode;
      }
    });
    doc.addEventListener('input', function (ev) {
      if (!ev.target) return;
      if (ev.target.id === 'catQuery') { setQuery(ev.target.value); return; }
      if (ev.target.id === 'catIndSearch') { ensureRendered(); state.indSearch = ev.target.value; renderIndSearch(); return; }
      if (ev.target.id === 'catWorkSearch') { ensureRendered(); state.workSearch = ev.target.value; renderWorkSearch(); return; }
    });
    els.modeRow.addEventListener('keydown', function (ev) {
      var t = ev.target;
      if (!t || !t.getAttribute) return;
      var m = t.getAttribute('data-cat-mode');
      if (m === null || t.getAttribute('role') !== 'radio') return;
      var k = ev.key;
      if (k === ' ' || k === 'Spacebar' || k === 'Enter') { ev.preventDefault(); setMode(m); return; }
      if (k === 'Home' || k === 'End') { ev.preventDefault(); var hm = (k === 'Home' ? 'simple' : 'detailed'); setMode(hm); focusModeRadio(hm); return; }
      if (k === 'ArrowRight' || k === 'ArrowDown') { ev.preventDefault(); var rn = (m === 'simple' ? 'detailed' : 'simple'); setMode(rn); focusModeRadio(rn); return; }
      if (k === 'ArrowLeft' || k === 'ArrowUp') { ev.preventDefault(); var ln = (m === 'simple' ? 'detailed' : 'simple'); setMode(ln); focusModeRadio(ln); return; }
    });
    mounted = true;
    if (box.open) ensureRendered();
    return true;
  }

  var API = {
    data: D,
    ksic: K,
    meta: {
      corpusId: D.meta.corpusId, version: D.meta.version, revision: D.meta.revision, date: D.meta.date,
      notice: D.meta.notice, noticeFull: D.meta.noticeFull,
    },
    getState: function () {
      return {
        selected: state.selected.slice(), mode: state.mode, query: state.query, rendered: rendered,
        showAllAncillary: state.showAllAncillary, showHiddenIndustryOnly: state.showHiddenIndustryOnly,
        ksic: state.ksic ? { code: state.ksic.code, name: state.ksic.name, level: state.ksic.level, section: state.ksic.section, tag: state.ksic.tag } : null,
        indEntry: state.indEntry, indShowAll: state.indShowAll, workEntry: state.workEntry, workShowAll: state.workShowAll
      };
    },
    isRendered: function () { return rendered; },
    detailedOnlyInfo: detailedOnlyInfo,
    evaluateTags: evaluateTags,
    evaluate: function () { return evaluateTags(state.selected, { unmappedIndustry: !!(state.ksic && !state.ksic.tag), unmappedLabel: state.ksic && !state.ksic.tag ? (state.ksic.code + ' ' + state.ksic.name) : '' }); },
    relatedAncillary: relatedAncillary,
    workGroups: WORK_GROUPS,
    indEntries: IND_ENTRIES,
    findKsic: findKsic,
    resolveKsicTag: resolveKsicTag,
    matchesQuery: matchesQuery,
    scenarioById: byId,
    toggleTag: toggleTag,
    selectKsic: selectKsic,
    clearIndustry: clearIndustry,
    clearSelection: clearSelection,
    setShowAllAncillary: setShowAllAncillary,
    setShowHiddenIndustryOnly: setShowHiddenIndustryOnly,
    pickCommon: pickCommon,
    setMode: setMode,
    setQuery: setQuery,
    resetQuery: resetQuery,
    pickDetailed: pickDetailed,
    mount: mount,
  };
  g.JSACatalog = API;

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { mount(); });
  else mount();
})(typeof window !== 'undefined' ? window : globalThis);
