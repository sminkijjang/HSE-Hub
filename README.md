# HSE Insight Hub

보건·안전·환경(EHS) 법규 브리핑, 공정안전(PSM) 실무 자료, 사고사례 아카이브와 위험물 지정수량 계산기·점검 체크리스트, 법규·조문 검색, 소통 게시판, **화학물질 규제·MSDS 분석**을 한 화면에 모은 포털입니다.

- 배포 주소: **https://hse-hub-mu.vercel.app**
- 구성: 빌드 단계가 없는 정적 사이트 (`index.html` + `data/hseData.json` + 정적 자산)
- 프레임워크: 없음 (Tailwind CDN + 바닐라 JS). Vercel은 `index.html`을 그대로 서빙합니다.

## 폴더 구조

```
.
├── index.html               # 전체 앱 (스타일·렌더링·계산기·체크리스트·페이지네이션)
├── settings.js              # 사이트 설정 로더 (Supabase site_settings + localStorage 캐시)
├── admin.js                 # ⚙️ 관리자 모드 (레이아웃·메뉴·티커·AI 설정·회원 등급)
├── agent.js                 # 🤖 HSE AI 어시스턴트 플로팅 대화창
├── laws.js                  # 법규·조문 통합 검색 & 검토 보고서 모듈
├── chem.js                  # 화학물질 규제·MSDS 분석 모듈 (표·CSV·PDF·이력)
├── jsa.html                 # AI JSA 작성·검토·승인·PDF/인쇄 화면 (Phase 1~5)
├── js/
│   ├── jsa.js               # 편집기·표준 양식·Excel·PDF/인쇄·저장 게이트
│   ├── jsa-pdf.js           # A4 양식 PDF 생성기(캔버스 → JPEG → 최소 PDF, CDN 불필요)
│   ├── jsa-p45.js           # AI 영상 분석·승인 워크플로·이력 대시보드
│   └── doc-extract.js       # 문서 판독(xlsx·docx·txt) — SheetJS·fflate SRI 로드
├── api/
│   ├── law-search.js        # 실시간 법규 검색 (law.go.kr · eCFR)
│   ├── chem-search.js       # 화학물질 규제정보 조회 (정밀 DB + PubChem)
│   ├── kosha-guide.js       # KOSHA GUIDE 검색
│   ├── hse-agent.js         # HSE AI 어시스턴트 엔진 (내장 무료 엔진 + 선택 LLM 다듬기)
│   ├── jsa-analyze.js       # AI JSA 초안(사진 분석) 엔드포인트
│   ├── jsa-upgrade.js       # 기존 JSA 업그레이드(문서 판독 → 진단) 엔드포인트
│   └── _kosha.js            # KOSHA GUIDE 인덱스·실시간 검색 공용 모듈
├── data/
│   ├── hseData.json         # 모든 콘텐츠 데이터 (브리핑·사고사례·D-Day·체크리스트·위험물)
│   ├── lawsData.json        # 국내법 30개 법령·238개 조문 / 해외법·국제기준 43건 / 실무 주제 28개
│   ├── processSafetyTerms.json # 화공안전 전문용어 사전 16개(BLEVE·UVCE·HAZOP·LOPA·MOC·LOTO·QRA·분진폭발 등)
│   └── chemData.json        # 화학물질 65종 정밀 규제 DB (노출기준·사고대비 규정수량 등)
├── assets/
│   └── og-image.png         # OpenGraph 대표 이미지 (1200×630)
├── scripts/
│   ├── add_briefings.py     # 새 브리핑을 JSON에 추가하는 헬퍼 (v3 13필드 파생·검증·중복 제거·id 부여)
│   ├── validate_briefing_v3.py # 브리핑 v3 검증기 (dryrun 전수 검증 / daily 일일 반영 검증)
│   ├── migrate_briefing_v3.py  # v2 → v3 마이그레이션 (1회성·원문 근거 표 기반)
│   └── add_accidents.py     # 새 사고/심화 Lessons를 JSON에 추가하는 헬퍼 (1년 경과 정리 옵션)
├── tests/
│   ├── jsa-pdf.test.mjs     # JSA PDF·인쇄·승인 표시 회귀 테스트 (24묶음 / 192항목)
│   ├── jsa-multi-hazards.test.mjs  # 복수 위험요소·대책 정규화(분석·업그레이드 API) 테스트
│   ├── README.md            # 테스트 준비물·케이스 목록·픽스처 출처
│   └── fixtures/            # 직접 만든 중립 더미(doc-extract.xlsx·.docx) — 실제 문서 아님
├── robots.txt
├── sitemap.xml
└── README.md
```

## data/hseData.json 스키마 (schemaVersion 3)

브리핑은 schema v3부터 **기존 12필드 + 신규 13필드**를 가집니다. 신규 13필드는 모두 **추가형(additive)** 이라 기존 화면(`index.html`)은 그대로 동작하고, 화면에서 v3 분류(라벨·`(안)` 표시·확정만 보기)를 쓰려면 별도 화면 작업과 `site_settings.briefing.taxonomyV3` 플래그가 필요합니다(현재 미활성).

```jsonc
{
  "meta": {
    "schemaVersion": 3,
    "taxonomyVersion": "2026-12-12.6",       // 분류 기준 버전
    "title": "HSE Insight Hub",
    "description": "…",
    "dataAsOf": "2026-12-09",              // 데이터 기준일 (YYYY-MM-DD)
    "updatedAt": "2026-12-09T05:40:00+09:00", // 최종 갱신 시각 (ISO 8601, KST)
    "recentAccidentsNote": "…",            // 최근 사고 수집 범위·기준
    "disclaimer": "…"
  },
  "briefings": [
    {
      "id": "20261210-1",                  // YYYYMMDD-N (자동 부여)
      "date": "2026-12-10",                // YYYY-MM-DD
      "category": "safety",                // safety | env | psm | fire(소방/위험물) | global
      "status": "마감",                     // 시행/마감/점검 중/자료/의견/사고/판례/입법예고/통계/해외 …
      "title": "…",
      "summary": "한두 문장 핵심 요약",
      "core": "상세 내용(문단)",
      "target": "적용 대상",
      "action": "실무 조치",
      "tags": ["공시", "행정예고"],
      "source": { "label": "고용노동부 행정예고 (2026-11-20)", "url": "https://…" },
      "top": 1,                            // 선택. 1~5면 '핵심' 배지 + 상단 티커

      // ── 스키마 v3 신규 13필드 (고정 순서, 값이 없으면 null·false) ──
      "section": "law",                   // law | accident | news — 한 항목은 한 곳에만
      "docType": "고시개정",               // 법령개정·고시개정·입법예고·행정예고·국회계류·규제개선추진·
                                          // 사고발생·사고후속·해외규제·일반뉴스
      "stage": "시행",                     // 시행·시행예정·입법예고·행정예고·국회·발의·심사·추진·점검·
                                          // 감독·마감·수사·조사·판결·해당없음
      "effectiveFrom": "2027-03-01",      // 원문에 날짜로 명시된 오늘 이후 첫 시행·적용일. 없으면 null (추측 금지)
      "effectiveKind": "시행일",           // 날짜의 종류: 시행일 | 적용일 | 신고·제출 마감일 | 개정안 목표일 | null
      "effectiveCertainty": "confirmed",  // 확정 여부: confirmed | planned | proposed | null
      "effectiveBasis": "법령·고시",       // 그 날짜를 적은 문서: 법령·고시 | 계획·가이드 | 개정안·잠정합의 | null
      "effectivePrecision": "day",        // day | year ("2027년"처럼 연 단위면 year)
      "effectiveStages": [{ "date": "2027-09-01", "note": "취급기준 적용" }],  // 여러 단계면 오름차순, 없으면 null
      "needsReview": false,               // 파생·불일치가 있으면 스크립트가 true 로 강제
      "accidentId": "ra-20261210-1",      // recentAccidents 의 id (사고 보도·후속), 없으면 null
      "accidentGroupId": null,            // recentAccidents 에 없는 사고의 그룹 키 ag-<slug>
      "relatedBriefingIds": []            // 같은 사안의 다른 브리핑 id
    }
  ],
  "lessons": [
    {
      "id": "l1", "year": "2025", "title": "…",
      "accidentSummary": "사고 내용",
      "directCause": "직접 원인",
      "rootCause": "근본 원인",
      "sifPerspective": "SIF 관점 — 치명/중대재해 잠재위험, 에너지원·방호벽 붕괴 분석",
      "prevention": "재발방지대책",
      "sourceName": "연합뉴스 (2026-12-08)",
      "sourceUrl": "https://…",
      "tags": ["화재", "건설"]
    }
  ],
  "recentAccidents": [
    {
      "id": "ra-20261207-1",              // ra-YYYYMMDD-N (자동 부여)
      "date": "2026-12-07",               // 사고 발생일
      "title": "…",
      "industry": "건설",                  // 건설 | 제조 | 화학·에너지 | 기타
      "type": "떨어짐",                    // 재해 유형 (떨어짐/끼임/부딪힘/맞음/깔림·뒤집힘/무너짐·매몰/질식·중독/화재·폭발/감전)
      "location": "전북 김제시",
      "casualties": "1명 사망",
      "summary": "사고 내용 2~3문장",
      "cause": "원인 요약 (공개자료·조사 기준)",
      "isMajor": true,                     // 주요 이슈 배지
      "sourceName": "더팩트 (2026-12-07)",
      "sourceUrl": "https://…",
      "tags": ["해상", "비계"]
    }
  ],
  "ddays": [
    { "id": "d1", "date": "2026-12-10T18:00:00+09:00", "title": "…", "note": "고용노동부 공고 2026-530", "exam": true }
  ],
  "checklists": [
    { "id": "psm", "name": "PSM 공정안전관리", "desc": "…", "items": [{ "text": "…", "hint": "…" }] }
  ],
  "hazardMaterials": [
    { "group": "제4류 인화성 액체", "items": [{ "name": "제1석유류·비수용성(가솔린·톨루엔 등)", "threshold": 200, "unit": "L" }] }
  ]
}
```

- `index.html`이 `data/hseData.json`을 런타임에 `fetch` 합니다. JSON만 갱신하면 화면·KPI·D-Day·티커가 모두 자동으로 따라갑니다.
- D-Day는 브라우저에서 한국시간(KST) 기준 오늘 날짜와 비교해 `D-n / D-DAY / D+n`을 계산합니다.
- 계산기 입력과 체크리스트 체크 상태는 브라우저 `localStorage`(`hsehub.calc.v1`, `hsehub.chk.v1`)에만 저장됩니다.

## 새 브리핑 추가 (일일 브리핑 자동화용)

1. 새 항목을 위 `briefings` 형식의 **배열**로 JSON 파일에 저장합니다 (예: `new-items.json`).
2. 헬퍼 실행:

   ```bash
   python3 scripts/add_briefings.py new-items.json          # data/hseData.json 갱신
   python3 scripts/add_briefings.py new-items.json --dry-run # 미리보기
   ```

   - 필수 필드(`date, category, status, title, summary, core, action`)를 검증하고, 잘못된 항목이 하나라도 있으면 아무것도 저장하지 않고 종료코드 1을 반환합니다.
   - 같은 날짜·제목(공백/기호 무시) 또는 같은 `source.url`이 이미 있으면 건너뜁니다.
   - `id`는 `YYYYMMDD-N`으로 자동 부여하고, 최신 날짜·`top` 순으로 정렬합니다.
   - `meta.dataAsOf`(오늘, KST)와 `meta.updatedAt`을 갱신합니다.
   - v3 13필드를 함께 적으면 그대로 저장하고, 비우면 `status`·`effectiveBasis`에서 파생한 뒤 **`needsReview=true`로 표시**합니다(아래 「v3 분류 규칙」).
3. 반영 뒤 검증(실패 시 커밋 금지):

   ```bash
   git show HEAD:data/hseData.json > /tmp/hseData.prev.json
   python3 scripts/validate_briefing_v3.py --mode daily \
     --backup /tmp/hseData.prev.json --candidate data/hseData.json
   ```
4. 커밋·푸시하면 Vercel이 자동 배포합니다.

   ```bash
   git add data/hseData.json
   git commit -m "data: add EHS briefing YYYY-MM-DD"
   git push origin main
   ```

### v3 분류 규칙 (13필드)

- **두 축**: `effectiveKind`는 그 날짜가 **무엇인가**(시행일·적용일·신고·제출 마감일·개정안 목표일), `effectiveCertainty`는 그 날짜가 **확정됐는가**(confirmed·planned·proposed)입니다. `effectiveBasis`는 그 날짜를 적은 문서의 종류로, certainty의 기본값을 정합니다(법령·고시→confirmed, 계획·가이드→planned, 개정안·잠정합의→proposed).
- `effectiveFrom`은 **원문에 날짜로 명시된, 오늘 이후 첫 시행·적용일만** 적고 추측해서 넣지 않습니다(스크립트도 파생하지 않습니다). 날짜가 없으면 `effectiveKind`·`effectiveCertainty`·`effectiveBasis`·`effectivePrecision`도 모두 `null` 입니다.
- `effectiveKind='개정안 목표일'` 은 `effectiveCertainty='proposed'` 만 허용합니다(확정된 목표일은 모순이라 스크립트가 반영을 막습니다).
- **`needsReview`는 파생·불일치가 있으면 끌 수 없습니다.** 아래 중 하나라도 해당하면 입력 JSON에 `needsReview: false`가 있어도 `add_briefings.py`가 **true로 강제**하고 경고를 남깁니다.
  1. `section`·`docType`·`stage` 중 하나라도 `status`/구조에서 자동 파생됨
  2. `effectiveBasis` 없이 `effectiveFrom`만 있음(→ `proposed` fail-safe)
  3. `effectiveCertainty`를 `effectiveBasis`에서 파생함
  4. `effectiveCertainty`가 `effectiveBasis` 파생값과 다름(근거 확인 필요)
  5. `effectiveKind`를 `effectiveCertainty`에서 파생함
- **`section` ↔ `docType` ↔ `stage` 정합성**: 서로 모순되는 조합은 반영을 막습니다(exit 1). `validate_briefing_v3.py`도 같은 표로 검사합니다.

| `section` | 허용 `docType` |
|---|---|
| `law` | 법령개정 · 고시개정 |
| `accident` | 사고발생 · 사고후속 |
| `news` | 입법예고 · 행정예고 · 국회계류 · 규제개선추진 · 해외규제 · 일반뉴스 · 사고후속 |

| `docType` | 허용 `stage` |
|---|---|
| 법령개정 · 고시개정 | 시행 · 시행예정 |
| 입법예고 · 행정예고 | 입법예고 · 행정예고 · 심사 |
| 국회계류 | 발의 · 심사 · 국회 |
| 규제개선추진 | 추진 · 심사 |
| 해외규제 | 시행 · 시행예정 · 해당없음 |
| 일반뉴스 | 해당없음 · 점검 · 감독 · 마감 · 추진 |
| 사고발생 | 해당없음 · 조사 |
| 사고후속 | 수사 · 조사 · 판결 · 감독 · 해당없음 |

- (`news`의 `사고후속`은 사고 조사·감독 결과를 보도한 뉴스 항목입니다. 기존 114건 전수가 이 표를 통과합니다.)

### `validate_briefing_v3.py` 두 모드

```bash
# 1) 마이그레이션 전수 검증(건수·분포·기존 값 무변경까지 고정 assert) — 57개 검사
python3 scripts/validate_briefing_v3.py --mode dryrun \
  --backup <v2 원본.json> --candidate data/hseData.json

# 2) 일일 반영 뒤 검증 — 기존 항목 무변경 + 새 항목 스키마·참조·정합성 — 22개 검사
python3 scripts/validate_briefing_v3.py --mode daily \
  --backup /tmp/hseData.prev.json --candidate data/hseData.json
```

- 두 모드 모두 **`section ↔ docType ↔ stage` 정합성**과 **파생·불일치 항목의 `needsReview=true`** 를 검사합니다.
- `section`·`docType`·`stage`가 `status`에서 자동 파생됐는지는 저장된 데이터만으로는 알 수 없어, 그 강제는 `add_briefings.py` 입력 단계에서 합니다.
- `--json-out <path>`로 결과 요약을 JSON으로 남길 수 있습니다.
- `migrate_briefing_v3.py`는 v2 → v3 1회성 마이그레이션 도구입니다. 19건 날짜 종류를 원문 근거와 함께 고정 표(`DATE_KIND_BY_ID`)에 두고, 표에 없는 항목은 추측하지 않고 중단합니다.

## 새 사고 추가 (일일 브리핑 자동화용)

1. 새 사고를 위 `recentAccidents` 형식의 **배열**로 저장합니다 (예: `new-accidents.json`). 주요 사고면 `new-lessons.json`도 함께 준비합니다.
2. 헬퍼 실행:

   ```bash
   python3 scripts/add_accidents.py new-accidents.json                 # 사고만 추가
   python3 scripts/add_accidents.py new-accidents.json --lessons new-lessons.json
   python3 scripts/add_accidents.py new-accidents.json --dry-run       # 미리보기
   python3 scripts/add_accidents.py new-accidents.json --prune         # 365일 지난 사고 삭제
   ```

   - 필수 필드(`date, title, industry, type, location, casualties, summary, cause, sourceName, sourceUrl`)와 Lessons 필수 필드를 검증하고, 오류가 있으면 저장하지 않고 종료코드 1을 반환합니다.
   - 같은 날짜·제목(공백/기호 무시) 또는 같은 `sourceUrl`이면 건너뜁니다.
   - `id`는 `ra-YYYYMMDD-N`, Lessons는 `lN`으로 자동 부여하고 최신 날짜 우선으로 정렬합니다.
   - `--prune`을 주지 않으면 1년이 지난 항목도 보존합니다.
   - `meta.dataAsOf`(오늘, KST)와 `meta.updatedAt`을 갱신합니다.
3. 커밋·푸시하면 Vercel이 자동 배포합니다.

   ```bash
   git add data/hseData.json
   git commit -m "data: add accidents YYYY-MM-DD"
   git push origin main
   ```

## data/lawsData.json 스키마 (법규·조문 검색)

```jsonc
{
  "meta":  { "dataAsOf": "2026-12-09", "disclaimer": "..." },
  "laws":  [   // 국내법 (scope: "kr")
    { "id": "osh", "name": "산업안전보건법", "short": "산안법", "kind": "법률",
      "authority": "고용노동부", "eff": "2026-12-08",
      "keywords": ["산업안전보건법", "산안법"],
      "summary": "...", "checkpoints": ["..."],
      "url": "https://www.law.go.kr/법령/산업안전보건법",
      "articles": [ { "no": "제36조", "title": "위험성평가의 실시",
                      "point": "핵심 기준·수치·주기", "target": "적용 대상",
                      "period": "주기", "url": "..." } ] }
  ],
  "intl":  [   // 해외법·국제기준 (scope: "intl")
    { "id": "osha-psm", "region": "US", "flag": "🇺🇸", "agency": "OSHA",
      "name": "29 CFR 1910.119", "title": "Process Safety Management ...",
      "keywords": ["PSM", "1910.119"], "summary": "...",
      "url": "https://www.osha.gov/...", "altUrl": "https://www.ecfr.gov/...",
      "clauses": [ { "ref": "(e) Process hazard analysis", "title": "PHA",
                     "point": "핵심 요건", "compare": "국내법 비교 포인트" } ] }
  ],
  "topics": [  // 검색 키워드 → 통합 보고서 (①~④ 본문)
    { "id": "psv", "label": "PSV (안전밸브·파열판)", "keywords": ["PSV", "안전밸브"],
      "headline": "한 줄 결론", "summary": ["① 요약 문단"], "chain": "법령 연계 구조",
      "domestic": [ { "law": "osh_std", "no": "제261조", "note": "이 주제에서의 의미" } ],
      "overseas": [ { "std": "osha-psm", "refs": ["(j) Mechanical integrity"] } ],
      "checkpoints": ["현장 점검 항목"], "related": ["psm", "chem"] }
  ]
}
```

- `domestic[].article`·`overseas[].clause`는 렌더 시 상위 `laws`/`intl`에서 해석합니다. 새 조문을 인용하려면 먼저 해당 법령의 `articles`/`clauses`에 추가해야 합니다.
- 모든 URL은 공식 출처이며, 추가 시 HTTP 200 응답을 확인하세요.
- 보고서는 `laws.js`의 `buildModel()` → ①~⑤ 섹션 렌더러 → `window.print()` / 클립보드 복사로 출력됩니다.

## data/processSafetyTerms.json 스키마 (화공안전 전문용어 사전)

`BLEVE`처럼 지침명·조문에 그 글자가 없어 검색이 0건이 되던 약어를, 정의·발생 메커니즘·방지대책과 함께 한글 법령 용어로 연결합니다. AI 어시스턴트(`api/hse-agent.js`)와 법규·조문 통합 검색(`api/law-search.js`·`api/_kosha.js`·`laws.js`)이 같은 사전을 읽습니다.

```jsonc
{
  "meta": { "name": "화공안전·HSE 전문용어 사전", "version": "2026-12-10", "count": 16 },
  "terms": [
    { "id": "bleve", "label": "BLEVE (비등액체팽창증기폭발)", "emoji": "🔥", "category": "화재·폭발",
      "aliases": ["BLEVE", "비등액체팽창증기폭발", "저장탱크 폭발", "boiling liquid expanding vapor explosion"],
      "definition": "한 문장 정의(답변 머리말)",
      "summary": ["보고서 요약 문단"],
      "mechanism": ["① …"], "prevention": ["대책"], "practice": ["실무 포인트"],
      "cases": [ { "note": "대표 사고 사례", "url": "공식 출처" } ],
      "core": ["안전밸브", "파열판", "저장탱크"],   // 조문·지침 매칭 핵심어
      "extra": ["폭발위험장소"],                      // 보조 확장어
      "laws": ["고압가스 안전관리법"],                // 함께 조회할 영역 법령
      "domestic": [ { "law": "osh_std", "no": "제261조", "note": "…" } ],
      "overseas": [ { "std": "osha-psm", "refs": ["(j) Mechanical integrity"], "note": "…" } ],
      "kosha": ["C-C-90-2026"],                       // 현행 KOSHA GUIDE 코드만
      "liveQuery": "안전밸브", "enQuery": "boiling liquid expanding vapor explosion",
      "osha": ["1910.119", "1910.110"], "links": [ { "label": "…", "url": "…" } ] }
  ]
}
```

- `domestic[].law`는 `lawsData.json`의 법령 id, `overseas[].std`는 `intl[].id`, `kosha` 코드는 `koshaGuides.json`의 **현행** 항목과 대응해야 합니다(폐지 코드는 표시하지 않음).
- `core`/`extra`는 조문 본문검색(law.go.kr) 확장어, `laws`는 함께 조회할 법령, `osha`/`enQuery`는 eCFR 조회에 쓰입니다.
- 용어를 추가한 뒤 `api/hse-agent.js`와 `api/law-search.js`는 별도 수정 없이 새 항목을 읽습니다(색인은 모듈 로드 시 생성).

## 페이지네이션 · 관리자 모드 · HSE AI 어시스턴트

### 1) 리스트 페이지네이션
- 적용 탭: 「법규·뉴스 브리핑」·「최근 사고 (1년)」·「사고사례·Lessons」·「소통·게시판」
- 각 탭 상·하단에 **페이지당 개수(10/20/30개, 기본값은 관리자 설정)** 선택과 **이전 / 1 2 3 … / 다음** 바를 제공합니다.
- 필터·검색어를 바꾸면 1페이지로 돌아가고, 페이지를 넘기면 해당 섹션 상단으로 부드럽게 스크롤됩니다.

### 2) ⚙️ 관리자 모드 (`admin.js`)
- 헤더의 **관리자 모드** 버튼 → **최고 관리자(`super_admin`) 계정으로 로그인**한 뒤 열립니다(2026-12-17 P0-3). 로그인 세션이 없으면 코드 입력칸이 잠기고 로그인 안내만 보입니다.
- 관리자 코드(게시판 공지 작성에 쓰는 코드와 동일)는 **로그인 후 두 번째 확인 수단**입니다. 코드만으로는 회원 목록·등급 변경이 되지 않습니다(DB 함수가 `auth.uid()` 기준으로 판정).
- 설정은 Supabase **`public.site_settings`** 1행에 저장됩니다(모든 방문자 SELECT 허용 / 쓰기는 `hse_save_site_settings` RPC로 로그인한 최고 관리자만). localStorage 캐시를 병행해 새로고침·다른 기기에서도 동일하게 적용됩니다.
- 관리 항목: 사이트 제목·부제목, KPI 카드·사이드바 표시, 기본 페이지당 개수, 강조 컬러 테마, 탭 노출/이름/순서, 「오늘의 핵심」 티커 문구, 브리핑·사고사례 숨김/상단 고정, AI 에이전트 이름·인사말.
- DB 설정 SQL: `supabase/site_settings.sql` (테이블·RLS·RPC 2종), `supabase/member_roles.sql` (회원·등급), `supabase/p0-3-admin-rpc-lock.sql` (관리자 RPC 권한 잠금, 2026-12-17).

### 3) 👥 회원제 · 관리자 등급 (`supabase/member_roles.sql`)
- 등급: **👑 최고관리자(super_admin)** · **🛡️ 운영관리자(admin)** · **⭐ 정회원(member)** · **⏳ 승인대기(pending)** · **🚫 이용정지(suspended)**. 비로그인 방문자는 기존처럼 공개 탭과 자유게시판(게스트 닉네임+비번)을 씁니다.
- 회원 프로필은 `public.member_profiles`(user_id, display_name, email, provider, role)에 있고, 로그인·가입 때 `sync_my_member_profile` RPC(및 `auth.users` 트리거)가 자동으로 동기화합니다.
- 가입 승인 방식은 `site_settings.member_approval_mode` = `auto`(가입 시 자동 정회원, **기본값**) / `manual`(관리자 승인 후 정회원). 관리자 모드 「👥 회원·등급 관리」에서 클릭 한 번으로 바꿉니다.
- 로그인 상태 표시(게시판·화학물질 탭)에 닉네임 옆 **등급 배지**가 붙고, 승인대기·이용정지는 글·댓글 작성과 화학물질 이력 저장이 막히며 안내 문구가 표시됩니다.
- 권한: 최고관리자 = 사이트 설정·레이아웃·테마·가입 방식·회원 등급·공지·모든 글 / 운영관리자 = 공지 작성·게시글·댓글 관리(수정·삭제) / 정회원 = Q&A·현장사례 글쓰기·댓글·이력 저장. 운영관리자가 관리자 모드에 들어가면 레이아웃·회원 등급은 잠금 안내가 뜹니다.
- RPC: `hse_list_members` · `hse_update_member_role`(자기 자신 최고관리자 강등 방지) · `hse_set_member_approval_mode` · `hse_admin_access` · `hse_my_role` · `hse_is_super` · `hse_can_post`. 사이트 설정 저장(`hse_save_site_settings`)은 최고관리자 전용입니다.

### 4) 🤖 HSE AI 어시스턴트 (`agent.js` + `api/hse-agent.js`)
- 우측 하단 플로팅 버튼으로 어디서든 열고 닫는 대화형 창. 빠른 질문 칩 7개(법규·전문용어(BLEVE·HAZOP·분진폭발)·화학물질·사고사례) 제공.
- `POST /api/hse-agent` `{ "question": "…" }` → 의도를 분류하고 `data/hseData.json`(브리핑·최근사고·Lessons), `data/lawsData.json` + `/api/law-search` 실시간 법령, `data/koshaGuides.json`, `data/chemData.json` + `/api/chem-search`를 조회·결합합니다. `data/processSafetyTerms.json`에 있는 용어를 물으면 **정의·발생 메커니즘·방지대책**을 먼저 제시하고, 사전에 연결된 국내 조문·해외 기준·현행 KOSHA GUIDE를 근거로 붙입니다.
- 응답은 **① 핵심 답변 → ② 근거 법령(의무) / KOSHA GUIDE(권고) → ③ 원문 링크·해당 탭 바로가기** 구조입니다. 유료 API 키 없이 내장 엔진으로 동작하며, Vercel 환경변수에 `GEMINI_API_KEY` 또는 `OPENAI_API_KEY`가 있으면 핵심 답변 문장만 자연어로 다듬습니다. 근거 조문은 `basis`(`의무`/`참고`)로 구분해 내려가며, 화면에서는 `⚖️ 근거 법령 (의무)`와 `📖 참고 법령 (일반·정의 조항)` 두 섹션으로 나뉩니다. 특정 화학물질 질문에서는 그 물질이 **비대상인 법령**의 의무 조문을 근거에서 빼고, 배출허용기준·자가측정 같은 시설 일반 규정과 대기오염물질·VOC 목록 조항은 `참고`로 내리며, 물질이 실제로 해당하는 규제(위험물·MSDS·작업환경측정·특수건강진단)를 의무 근거로 세웁니다.

### 5) 📡 실시간 법규·뉴스·사고 (`api/live-news.js`)
- `GET /api/live-news` → 오늘 기준 최근 14일 기사 중 아카이브에 없는 것만 `{ ok, fetchedAt, briefings[], accidents[], sources[] }`로 반환합니다.
- 피드는 공개 RSS만 씁니다: Google 뉴스 검색 RSS(산업안전·중대재해 / 화관법·화평법 / PSM·공정안전 / 소방·위험물안전관리법 / OSHA·EPA) + 연합뉴스·뉴시스 사회 RSS. `Promise.allSettled` 병렬 조회, 피드별 4초 타임아웃이라 하나가 실패해도 200으로 응답합니다.
- 응답은 `Cache-Control: public, s-maxage=900, stale-while-revalidate=300`로 Vercel CDN에 15분 캐시되고, `?refresh=1`은 `no-store`로 즉시 재조회합니다. 화면의 「실시간 새로고침」 버튼이 이 경로를 씁니다.
- `data/hseData.json`과 제목·URL이 겹치면 제외하고, 같은 사건을 다룬 다른 매체 기사(제목 유사도)도 걸러 냅니다. 사고 탭은 사업장·산업 맥락이 있는 실제 사건만 통과시킵니다. 가짜 기사는 만들지 않으며, 피드가 모두 실패하면 빈 배열로 응답합니다.
- 화면은 아카이브(`data/hseData.json`)를 먼저 그린 뒤 실시간 결과를 위에 합쳐 `🔴 실시간` 배지로 표시합니다(`index.html`의 `LIVE` 상태).

### 6) 🎓 안전교육 LMS (`edu.html` + `js/edu.js` + `api/edu-tts.js`)
- `edu.html#/catalog` → 39개 특별교육·채용 시·단기간 과정. 교시당 15슬라이드(오리엔테이션·법령·기술기준·현장사진·위험메커니즘 2종·공학도해·작업 전/중/후·보호구·사고사례 2종·비상조치·퀴즈)와 `🎙️ 강사 해설`, 교시 확인 퀴즈 4문항(3문항 이상 합격)으로 구성됩니다.
- 교안 PPT(`📊 전체 교안 PPT` / `📊 PPT`)는 브라우저에서 PptxGenJS로 만들며 서버에 저장하지 않습니다. 표지(과정 현장 이미지)·교시 구분·본문 15장이 유형별 레이아웃(사진+포인트 카드, 도해+수치 카드, 표, 사고사례 2단, 퀴즈 카드)으로 생성되고, 강사 해설 전문은 발표자 노트에 들어갑니다. 현장 사진은 `assets/edu/*.webp`를 브라우저에서 JPEG로, 도해는 `js/edu-svg.js`의 SVG를 2배 해상도 PNG로 변환해 넣습니다.
- 음성 듣기(`🔊 음성`)는 `GET /api/edu-tts?text=…`(200자 이내)로 받은 MP3를 `<audio>`로 재생합니다(아이폰 Safari의 `speechSynthesis` 무음·끊김 회피). 문장 120자 청크를 순차 재생하고 다음 청크를 미리 받아 두며, 배속(1.0x/1.25x/1.5x)은 `playbackRate`로 즉시 반영됩니다. API가 503이면 기기 음성으로 자동 폴백합니다.
- `api/edu-tts.js`: 무료 공개 TTS 경로(Google translate_tts `tw-ob` → `gtx`)만 사용하고, 결과가 MP3가 아니면 503을 돌려줍니다. Edge 뉴럴 음성은 서명 토큰이 403으로 거부되어(2026-12 확인) 쓰지 않습니다. 같은 문장은 CDN 캐시(7일)로 재합성하지 않습니다.

## 로컬 확인
`fetch`를 쓰므로 파일을 직접 열지 말고 정적 서버로 확인합니다.

```bash
python3 -m http.server 8080
# http://localhost:8080
```

## 테스트 (AI JSA PDF·인쇄)
`jsa.html` 의 PDF·인쇄·Excel 출력과 승인 표시 경로는 브라우저 회귀 테스트로 확인합니다(정적 서버를 스스로 띄웁니다).

```bash
node tests/jsa-pdf.test.mjs      # 결과: N/N passed (24묶음·192항목), 실패 시 exit 1
JSA_PDF_TEST_ONLY=18,19 node tests/jsa-pdf.test.mjs   # 일부 묶음만 실행
node tests/jsa-multi-hazards.test.mjs                 # API 정규화 14항목(외부 호출 없음)
```

**준비물** — Node.js 18+, `playwright-core`(저장소에 넣지 않음), Chromium 실행 파일 경로(`PW_EXE`),
그리고 Excel·문서 판독 케이스용 **인터넷 연결**(jsDelivr CDN). 자세한 예시·`LD_LIBRARY_PATH` 주의사항과
케이스 24묶음 목록은 **[`tests/README.md`](tests/README.md)** 에 있습니다.

**픽스처 출처** — `tests/fixtures/doc-extract.xlsx`·`.docx` 는 테스트용으로 **직접 만든 중립 더미 파일**입니다
(손으로 작성한 최소 OOXML, 실제 회사·개인 정보 없음, 외부에서 받은 파일 아님). 표식 문자열은 각각
`HSE-JSA-2026-001`(xlsx 판독)·`DOCX MARKER`(docx 판독)이며, 자세한 내용은 `tests/README.md` 표에 있습니다.

**CI** — **아직 자동 실행되지 않습니다.** 원격 저장소에 GitHub Actions 워크플로우가 등록되어 있지 않아(`GET /repos/sminkijjang/HSE-Hub/actions/workflows` → 0건, 2026-12-12 확인) 푸시·PR 로 위 테스트가 돌지 않습니다. 위 명령으로 **로컬에서 직접 실행**해 확인하며(로컬 `192/192`·API `14/14` 통과), 자동화를 켜는 방법은 [`tests/README.md`](tests/README.md) 의 「CI」 절에 적어 두었습니다.

## SEO 설정

- `robots.txt`: 전체 허용 + sitemap 위치
- `sitemap.xml`: 루트 URL, `lastmod` 갱신
- `index.html` `<head>`: title / description / keywords / canonical / OpenGraph / Twitter 카드 / JSON-LD(WebSite, WebPage)

## 데이터 출처와 한계

브리핑·사고사례는 공개 출처(고용노동부, 화학물질안전원, OSHA/EPA, 언론 보도 등)를 요약한 것입니다. 법령 해석·적용은 원문과 관할 기관 기준으로 판단해야 하며, 계산기·체크리스트는 실무 보조 도구입니다.
