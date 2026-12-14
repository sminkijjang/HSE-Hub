/* 개인 모드 검증용 브라우저 저장소 샘플 — 실제 기록이 아닌 검증용 값 */
(() => {
  const now = Date.now();
  const iso = (d) => new Date(now - d * 3600 * 1000).toISOString();
  // 내 JSA (게스트 저장 · 로그인 캐시 모양)
  const docs = [
    { id: 'loc-test1', origin: 'local', meta: { docNo: 'HSE-JSA-2026-001', rev: '0', taskName: '화학설비 배관 교체', taskSummary: '설비 정지 후 배관 교체' },
      flow: [], items: [], media: [], detailLevel: 'simple', status: 'reviewed', createdAt: iso(50), updatedAt: iso(3) },
    { id: 'loc-test2', origin: 'local', meta: { docNo: 'HSE-JSA-2026-002', rev: '1', taskName: '고소작업 발판 설치', taskSummary: '' },
      flow: [], items: [], media: [], detailLevel: 'simple', status: 'draft', createdAt: iso(90), updatedAt: iso(30) }
  ];
  localStorage.setItem('hse.jsa.docs.v1', JSON.stringify(docs));
  // 교육 진도 (hire8 2교시, hyperbaric 3교시)
  const edu = { v: 2, certs: [{ no: 'HSE-EDU-20261201-REG8-ABC123', courseId: 'hire8', name: '홍길동', hours: 8, doneHours: '8교시 · 8시간', issued: '2026.12.01', note: '', at: iso(300) }],
    courses: { hire8: { modules: { 1: { done: true }, 2: { done: true } } }, hyperbaric: { modules: { 1: { done: true }, 2: { done: true }, 3: { done: true } } } } };
  localStorage.setItem('hsehub.edu.v2', JSON.stringify(edu));
  // 위험성평가 진도
  localStorage.setItem('hsehub.risk.v1', JSON.stringify({ v: 1, modules: { 'A-02': { done: true, last: 1, watched: {} }, 'A-03': { done: false, last: 2, watched: {} } }, settings: { voice: 'hyunsu', rate: 1, autoNext: true } }));
  // 저장함 · 최근 화학물질
  localStorage.setItem('hsehub.ws.saved.v1', JSON.stringify([
    { type: 'portal', id: 'b-test-1', title: '(검증) 산업안전보건법 시행규칙 개정 브리핑', sub: '브리핑·사고 상세', ts: now - 86400000 },
    { type: 'law', id: 'q:지게차', title: '법령 검색 — 지게차', sub: '법규·조문 통합 검토 보고서', query: '지게차', ts: now - 3 * 86400000 }
  ]));
  localStorage.setItem('hsehub.ws.chem.v1', JSON.stringify([{ name: '아세톤', idx: '0', ts: now - 7200000 }]));
  localStorage.setItem('hsehub.recentWorks.v1', JSON.stringify([{ kind: 'AI JSA', title: 'AI JSA', href: 'jsa.html', ts: now - 3600000 }]));
})();
