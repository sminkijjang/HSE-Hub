# HSE Insight Hub

보건·안전·환경(EHS) 법규 브리핑, 공정안전(PSM) 실무 자료, 사고사례 아카이브와 위험물 지정수량 계산기·점검 체크리스트를 한 화면에 모은 정적 포털입니다.

- 배포 주소: **https://hse-hub-mu.vercel.app**
- 구성: 빌드 단계가 없는 정적 사이트 (`index.html` + `data/hseData.json` + 정적 자산)
- 프레임워크: 없음 (Tailwind CDN + 바닐라 JS). Vercel은 `index.html`을 그대로 서빙합니다.

## 폴더 구조

```
.
├── index.html               # 전체 앱 (스타일·렌더링·계산기·체크리스트)
├── data/
│   └── hseData.json         # 모든 콘텐츠 데이터 (브리핑·사고사례·D-Day·체크리스트·위험물)
├── assets/
│   └── og-image.png         # OpenGraph 대표 이미지 (1200×630)
├── scripts/
│   ├── add_briefings.py     # 새 브리핑을 JSON에 추가하는 헬퍼 (검증·중복 제거·id 부여)
│   └── add_accidents.py     # 새 사고/심화 Lessons를 JSON에 추가하는 헬퍼 (1년 경과 정리 옵션)
├── robots.txt
├── sitemap.xml
└── README.md
```

## data/hseData.json 스키마 (schemaVersion 2)

```jsonc
{
  "meta": {
    "schemaVersion": 2,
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
      "category": "safety",                // safety | env | psm | global
      "status": "마감",                     // 시행/마감/점검 중/자료/의견/사고/판례/입법예고/통계/해외 …
      "title": "…",
      "summary": "한두 문장 핵심 요약",
      "core": "상세 내용(문단)",
      "target": "적용 대상",
      "action": "실무 조치",
      "tags": ["공시", "행정예고"],
      "source": { "label": "고용노동부 행정예고 (2026-11-20)", "url": "https://…" },
      "top": 1                             // 선택. 1~5면 '핵심' 배지 + 상단 티커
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
3. 커밋·푸시하면 Vercel이 자동 배포합니다.

   ```bash
   git add data/hseData.json
   git commit -m "data: add EHS briefing YYYY-MM-DD"
   git push origin main
   ```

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

## 로컬 확인

`fetch`를 쓰므로 파일을 직접 열지 말고 정적 서버로 확인합니다.

```bash
python3 -m http.server 8080
# http://localhost:8080
```

## SEO 설정

- `robots.txt`: 전체 허용 + sitemap 위치
- `sitemap.xml`: 루트 URL, `lastmod` 갱신
- `index.html` `<head>`: title / description / keywords / canonical / OpenGraph / Twitter 카드 / JSON-LD(WebSite, WebPage)

## 데이터 출처와 한계

브리핑·사고사례는 공개 출처(고용노동부, 화학물질안전원, OSHA/EPA, 언론 보도 등)를 요약한 것입니다. 법령 해석·적용은 원문과 관할 기관 기준으로 판단해야 하며, 계산기·체크리스트는 실무 보조 도구입니다.
