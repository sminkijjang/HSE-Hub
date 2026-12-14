# 4단계 기능 설계안 — 과정별 평가·수료 / 현장 체크리스트 PDF (구현 전)

사용자 승인 후 구현합니다. 지금은 설계만 확정해 두고 콘텐츠 작업을 막지 않습니다.

## 1. 과정별 평가·수료

### 데이터 (기존 JSON 스키마를 깨지 않는 추가 파일)
`data/edu/assess/<courseId>.json`
```json
{
  "courseId": "hire8",
  "version": "2026-12-14",
  "rules": {"count": 20, "perLesson": 2, "passScore": 70, "shuffle": true, "timeLimitMin": 40},
  "bank": [
    {"id": "hire8-L1-01", "lesson": 1, "type": "mcq", "difficulty": "근로자",
     "q": "…", "options": ["…","…","…","…"], "answer": 1,
     "explain": "…", "ref": "산업안전보건법 제29조·시행규칙 별표 4"}
  ]
}
```
- `type`: `mcq`(4지선다) / `ox` / `calc`(전문가·수험) / `short`(2차 서술, 자기채점 루브릭)
- 문항 수: 채용·특별 = 교시당 2문항(8교시 16문항) 이상, 전문화·지도사 = 20문항 이상
- 합격: 근로자 트랙 70점, 수험 트랙 60점(과목 40점 과락 반영은 지도사 모의고사에서 별도)

### 저장 (Supabase, 기존 테이블 재사용 + 1개 추가)
- `hse_edu_progress`: 교시별 점수(이미 존재)
- **신규** `hse_edu_exam_attempts`: `user_id, course_id, bank_version, score, passed, answers jsonb, started_at, finished_at`
- `hse_edu_certificates`: 기존 컬럼(`course_id, holder_name, cert_no, hours, issued_at, note`)에 `score`, `legal_basis`, `lesson_hours` 추가
- RLS: 본인 행만 select/insert, 관리자는 전체 조회

### 화면 (edu.html)
- 과정 상세: `과정 평가` 카드 — 응시 버튼, 최근 점수, 오답 노트 링크
- 응시 화면: 문항 1개씩, 진행률, 답안 임시 저장
- 결과: 점수·합격 여부, **문항별 오답 해설(조문 근거)**, 취약 교시 표시
- 수료증: 성명·과정·교육일시·시간·점수·발급번호, 인쇄/PDF(기존 인쇄 CSS 활용)
- 관리자: 문항 은행 업로드(JSON), 응시 이력 CSV

### 기록 보존
- 교육일지·수료 기록은 **감독 대비 3년치 즉시 제출** 가능하게 보관하고, **과태료 제척기간 5년**을 고려해 **최소 5년 보존**을 권고(산안법 제164조에 교육일지 보존 연수 없음 · 산업안전보건감독관 집무규정 제21조③ 감독 범위 3년 · 질서위반행위규제법 제15조① · 고용노동부 질의회시). 데이터에는 `retention: "5y-recommended"`로 표시.
- 수료증 PDF와 응시 이력을 함께 보관.

## 2. 현장 체크리스트 PDF

- 각 과정 데이터에 `checklist` 블록 추가: `[{phase:"작업 전", item:"…", basis:"…", ok:"…"}]`
- 과정 상세에 `현장 체크리스트 PDF` 버튼 → 기존 `js/jsa-pdf.js` 생성기 재사용(모바일 PDF 생성기, PR #5)
- PDF 구성: 과정명·법적 근거·작성일·작업명·성명·서명란·항목별 O/X·조치란
- 출력은 A4 1~2장, 모바일에서 바로 저장

## 3. 지도사 과정(후순위)
- 기출 유형 태그(`topic`, `year`, `round`)로 오답 노트 자동 생성
- 취약 주제 반복 출제, 계산 문항 풀이 단계 저장
- 2차 서술은 자기채점 루브릭(정의·근거·적용·결론) 체크리스트

## 4. 기존 코드와의 결합
- `catalog.json`에 `assessment: true`, `checklist: true` 플래그만 추가 → 기존 카드/플레이어 로직 무변경
- `edu.js`에 `EDU.openExam(courseId)`, `EDU.printChecklist(courseId)` 두 진입점 추가
- 데이터가 없는 과정은 버튼 자동 숨김(점진 적용)
