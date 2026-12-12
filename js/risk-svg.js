/* 위험성평가 아카데미 전용 인라인 SVG 도해 (3단계 신규 등록)
   - 기존 LMS 도해 저장소(window.EDU_DIAGRAMS)에 키만 추가한다.
   - edu.html / js/edu.js 는 건드리지 않는다. */
(function () {
  window.EDU_DIAGRAMS = window.EDU_DIAGRAMS || {};
  window.EDU_SVG_META = window.EDU_SVG_META || {};

  window.EDU_DIAGRAMS['risk-contractor-flow'] =
    '<svg viewBox="0 0 800 400" width="100%" role="img" aria-label="도급인·수급인 각각 실시와 공동 실시 판단 흐름" xmlns="http://www.w3.org/2000/svg" font-family="Noto Sans KR,system-ui,sans-serif">' +
    '<rect width="800" height="400" fill="#F8FAFC"/>' +
    '<text x="24" y="30" font-size="17" font-weight="700" fill="#0F172A">도급 작업 — 각각 실시인가, 공동 실시인가</text>' +
    '<text x="24" y="52" font-size="11.5" fill="#475569">판단이 먼저입니다. 선택에 따라 참여자와 도급인의 검토 의무가 달라집니다.</text>' +
    /* 1 도급 작업 확인 */
    '<rect x="24" y="70" width="180" height="66" rx="10" fill="#FFFFFF" stroke="#CBD5E1"/>' +
    '<text x="40" y="96" font-size="12.5" font-weight="700" fill="#0F172A">① 도급 작업 확인</text>' +
    '<text x="40" y="116" font-size="10.8" fill="#475569">같은 장소에서 도급인·수급인</text>' +
    '<text x="40" y="130" font-size="10.8" fill="#475569">작업이 겹치는가</text>' +
    '<line x1="204" y1="103" x2="228" y2="103" stroke="#F59E0B" stroke-width="2.4"/>' +
    '<polygon points="236,103 228,98.5 228,107.5" fill="#F59E0B"/>' +
    /* 2 판단 */
    '<rect x="240" y="70" width="170" height="66" rx="10" fill="#0F172A"/>' +
    '<text x="256" y="96" font-size="12.5" font-weight="700" fill="#FFFFFF">② 실시 방식 결정</text>' +
    '<text x="256" y="116" font-size="10.8" fill="#CBD5E1">고시 제5조 제2~4항</text>' +
    '<text x="256" y="130" font-size="10.8" fill="#CBD5E1">문서로 남긴다</text>' +
    /* 분기선 */
    '<line x1="410" y1="103" x2="432" y2="103" stroke="#94A3B8" stroke-width="2"/>' +
    '<line x1="432" y1="103" x2="432" y2="168" stroke="#94A3B8" stroke-width="2"/>' +
    '<line x1="432" y1="168" x2="452" y2="168" stroke="#94A3B8" stroke-width="2"/>' +
    '<line x1="432" y1="103" x2="432" y2="300" stroke="#94A3B8" stroke-width="2"/>' +
    '<line x1="432" y1="300" x2="452" y2="300" stroke="#94A3B8" stroke-width="2"/>' +
    /* 3-A 각각 실시 */
    '<rect x="456" y="70" width="320" height="198" rx="12" fill="#FFFFFF" stroke="#93C5FD"/>' +
    '<rect x="456" y="70" width="320" height="30" rx="12" fill="#EFF6FF"/>' +
    '<text x="470" y="90" font-size="12.5" font-weight="700" fill="#1D4ED8">각각 실시 — 도급인·수급인이 따로</text>' +
    '<text x="470" y="120" font-size="11" fill="#334155">• 도급인: 자기 작업의 위험성평가 실시</text>' +
    '<text x="470" y="139" font-size="11" fill="#334155">• 수급인: 도급받은 작업 평가 후 결과 제공</text>' +
    '<text x="470" y="158" font-size="11" fill="#334155">• 도급인: 수급인 결과를 검토해 개선할 사항 개선</text>' +
    '<text x="470" y="177" font-size="11" fill="#334155">• 수급인: 검토 결과를 작업에 반영</text>' +
    '<rect x="470" y="190" width="292" height="58" rx="8" fill="#FFF7ED" stroke="#FDBA74"/>' +
    '<text x="482" y="210" font-size="11" font-weight="700" fill="#9A3412">검토만 하고 개선하지 않으면 위반</text>' +
    '<text x="482" y="228" font-size="10.6" fill="#7C2D12">고시 제5조 제3항 · 서류 보관으로 끝나지 않는다</text>' +
    '<text x="482" y="242" font-size="10.6" fill="#7C2D12">검토 결과를 절차서·작업허가서에 반영</text>' +
    /* 3-B 공동 실시 */
    '<rect x="456" y="286" width="320" height="94" rx="12" fill="#FFFFFF" stroke="#6EE7B7"/>' +
    '<rect x="456" y="286" width="320" height="30" rx="12" fill="#ECFDF5"/>' +
    '<text x="470" y="306" font-size="12.5" font-weight="700" fill="#047857">공동 실시 — 함께 한다</text>' +
    '<text x="470" y="334" font-size="11" fill="#334155">• 도급인·수급인과 각 소속 근로자가 참여</text>' +
    '<text x="470" y="353" font-size="11" fill="#334155">• 실제 작업 근로자의 순회점검(규칙 제37조의2)</text>' +
    '<text x="470" y="372" font-size="11" fill="#334155">• 회의 참석만으로는 부족 — 현장 확인</text>' +
    /* 4 공유·기록 */
    '<rect x="240" y="150" width="186" height="60" rx="10" fill="#F1F5F9" stroke="#CBD5E1"/>' +
    '<text x="254" y="174" font-size="11.8" font-weight="700" fill="#0F172A">③ 공유·기록</text>' +
    '<text x="254" y="192" font-size="10.6" fill="#475569">실시 전 일정, 실시 후 결과</text>' +
    '<text x="254" y="205" font-size="10.6" fill="#475569">3년 보존(개선대책 완료 다음 날부터)</text>' +
    '<line x1="333" y1="210" x2="333" y2="240" stroke="#94A3B8" stroke-width="2"/>' +
    '<line x1="333" y1="240" x2="452" y2="240" stroke="#94A3B8" stroke-width="2"/>' +
    '<polygon points="452,240 444,235.5 444,244.5" fill="#94A3B8"/>' +
    '<text x="24" y="392" font-size="10.6" fill="#64748B">근거: 고용노동부고시 제2026-73호 제5조 · 산업안전보건법 제36조·제63조 · 시행규칙 제37조의2~제37조의4</text>' +
    '</svg>';

  window.EDU_SVG_META['risk-contractor-flow'] = {
    label: '도급인·수급인 각각 실시와 공동 실시 판단 흐름',
    hints: ['판단 먼저 — 각각/공동을 문서로', '각각 실시는 도급인의 검토·개선까지', '공동 실시는 양측 근로자 참여']
  };

  window.RISK_DIAGRAM = function (key) {
    return (window.EDU_DIAGRAMS && window.EDU_DIAGRAMS[key]) || '';
  };
  window.RISK_DIAGRAM_INFO = function (key) {
    return (window.EDU_SVG_META && window.EDU_SVG_META[key]) || null;
  };
})();
