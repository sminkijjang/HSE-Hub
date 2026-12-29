# 실무도구 — 기상청 실시간 기상정보 (화학사고 CA 비상대응)

HSE-Hub `현장 실무 > 실무 도구 > 기상청 기상정보` 탭. 기상청 API허브(`apihub.kma.go.kr`)의
초단기실황·초단기예보·단기예보를 서버에서 불러와 **지역별 기상 + 화학사고(CA) 비상대응에 필요한
풍향·풍속·풍하방향**을 보여 주고, 조회 결과를 **CSV(UTF-8 BOM) · Excel(.xlsx)** 로 내려받는다.

- 비용 **0원** — 기상청 API허브 일반회원(자동승인, 하루 20,000건) + Vercel Hobby 무료 함수 1개 추가(`api/kma-weather.js`, 비`_` 함수 10 → 11개).
- 새 외부 라이브러리 없음. Excel 생성은 저장소 안의 가벼운 OOXML/ZIP 작성기(`js/kma-xlsx.js`).
- 공개 화면에 개인정보·회사명·직함·특정 회사 전제 문구 없음. 디자인 이모지 없음(사이트 기존 톤 유지).

## 1. 사용자 흐름

1. 상단 메뉴 `현장 실무 ▾` → `실무 도구` → `기상청 기상정보`(또는 `안전계산기` → 패널 안 하위 탭 `기상청 기상정보`).
2. 지역 검색·선택(시·도별 시·군·구 + 주요 산업단지 82곳, 격자 `nx·ny` 내장) 또는 주요 지역 빠른 칩 14곳(서울·부산·울산·인천·대구·대전·광주·여수·대산(서산)·구미·포항·창원·평택·청주).
3. 표시 내용
   - **핵심 지표 7개** — 기온(°C), 체감온도(°C), 상대습도(%), 풍속(m/s·km/h), 풍향(16방위 한글 + 각도 + 영문), **풍하 방향**(16방위 + 각도, 누출 시 증기 이동 방향), 강수(형태 + 1시간 강수량).
   - **CA 비상대응 참고** — 현재 바람의 불어오는 방향/불어가는 방향, 대기 조건, 체감온도 산출 근거, 기상특보 미제공 안내.
   - **일별 최고·최저 기온** — 단기예보 `TMX·TMN`.
   - **향후 시간별 예보 표(최대 24행)** — 초단기예보(매시간 6행) + 단기예보(3시간 간격) 병합. 시각·기온·체감·습도·풍향·풍속·풍하방향·강수확률·강수·하늘. 모바일 390px에서는 카드형 2열.
4. **CSV 다운로드 / Excel(.xlsx) 다운로드** — 실황 1행 + 예보 행. 파일명 `기상정보_<지역>_<YYYYMMDD>_<HHMM>.csv/.xlsx`.

## 2. 서버 API — `api/kma-weather.js`

```
GET /api/kma-weather?region=busan
GET /api/kma-weather?nx=98&ny=76            (직접 격자 — 등록 지역과 같은 격자면 그 지역명 사용)
```

| 항목 | 내용 |
|---|---|
| 인증키 | `process.env.KMA_API_KEY` (서버에서만 사용, 응답·로그·오류에 절대 기록하지 않음) |
| 미설정 환경 | HTTP 200 `{ ok:false, configured:false, error:'not_configured', message }` — 500 크래시 없음, 프론트는 안내만 표시하고 다른 기능 정상 |
| 레이트리밋 | `api/_ratelimit.js` `'kma-weather'` 규칙 — IP당 분 60 · 일 1,200 · 전역 일일 상한 공유 (`X-RateLimit-Limit: 60`) |
| 캐시 | `Cache-Control: public, s-maxage=300, stale-while-revalidate=600` (오류·미설정은 `no-store`) |
| 메서드 | `GET` · `OPTIONS`(204) · 그 외 405 |
| CORS | `Access-Control-Allow-Origin: *` (공개 읽기 전용 — `api/live-news.js`·`api/chem-search.js`와 동일) |
| 시간 상한 | `maxDuration: 15` · 기상청 호출 1회 6초 · 한 종류 전체 11초 예산 (응답 지연 시 이전 기준시각으로 재시도) |

### 기상청 API허브 3종 (병렬 호출, `VilageFcstInfoService_2.0`)

| 구분 | 엔드포인트 | 활용 항목 |
|---|---|---|
| 초단기실황 | `getUltraSrtNcst` | `T1H` 기온 · `REH` 습도 · `VEC` 풍향(도) · `WSD` 풍속(m/s) · `PTY` 강수형태 · `RN1` 1시간 강수량 · `UUU`/`VVV` |
| 초단기예보 | `getUltraSrtFcst` | 향후 6시간(매시간) `T1H·REH·VEC·WSD·PTY·RN1·SKY·POP·LGT` |
| 단기예보 | `getVilageFcst` | 3시간 간격(최대 3일) `TMP·REH·VEC·WSD·PTY·PCP·POP·SKY·UUU·VVV` + 일별 `TMX·TMN` (`numOfRows=1000`) |

기준시각(KST) 계산 — `computeBases()`:
- 초단기실황·초단기예보: 매시간 정시 자료. 정시 0~14분이면 직전 정시, 15분 이후 당시 정시로 요청.
- 단기예보: 02·05·08·11·14·17·20·23시 발표, 제공은 발표 10분 후 → 현재-10분 이하의 최근 슬롯.
- 응답 `resultCode`가 `00`이 아니거나 자료가 없으면 한 슬롯씩(초단기 1시간 · 단기 3시간) 최대 3회까지 되돌려 재시도(시간 예산 안에서). 인증 오류(30·31·32·HTTP 401·403)는 즉시 중단.
- 실제 표시 시각은 **기상청 응답의 `baseDate·baseTime`** 을 그대로 쓴다(요청 시각이 아니라 실제 발표 시각).

### 기상특보

현재 API허브 활용신청 상태(403) 때문에 **특보 호출에 의존하지 않는다.** 응답의 `warnings` 는
`{ available:false, reason:'not_integrated', message:'…' }` 로 고정되고, 화면은 "기상특보는 API허브 활용신청 승인 전이라 이 화면에서는 제공하지 않습니다"라고 안내한다.
향후 활용신청이 승인되면 `api/kma-weather.js` 응답의 `warnings` 만 확장하면 된다(프론트 변경 최소).

### 응답(성공) 요약

```jsonc
{
  "ok": true, "configured": true,
  "region": { "id": "busan", "name": "부산", "sido": "부산광역시", "nx": 98, "ny": 76, "lat": 35.1796, "lon": 129.0756 },
  "observedAt": { "date": "20261229", "time": "1100", "label": "2026.12.29 (화) 11:00 KST" },
  "current": {
    "tempC": 4.2, "humidityPct": 40, "windDirDeg": 263, "windSpeedMs": 2.5,
    "windDir16": "서", "windDir16En": "W", "windDirLabel": "서풍",
    "downwindDeg": 83, "downwindDir16": "동", "downwindDir16En": "E", "downwindDirLabel": "동쪽",
    "precipType": "없음", "precipAmount1h": 0, "precipAmount1hText": "0 mm",
    "feelsLikeC": 1.9, "feelsLikeApplied": true, "feelsLikeSeason": "winter", "feelsLikeBasis": "…"
  },
  "forecast": [ { "source": "ultra|village", "timeLabel": "…", "tempC": 5, "feelsLikeC": 3.6, "humidityPct": 45,
                  "windDirDeg": 250, "windDirLabel": "서남서풍", "downwindDeg": 70, "downwindDirLabel": "동북동쪽",
                  "windSpeedMs": 2, "precipProbPct": 10, "precipType": "없음", "precipAmount": "없음", "sky": "맑음", "…": "…" } ],
  "daily": [ { "date": "20261230", "dateLabel": "2026.12.30", "weekday": "수", "tminC": -2, "tmaxC": 9 } ],
  "warnings": { "available": false, "reason": "not_integrated", "message": "…" },
  "partial": [],                 // 일부 예보 실패 시 ['ufcst'] 등
  "fetchedAtKST": "2026-12-29 11:37 KST",
  "source": "기상청 API허브 · VilageFcstInfoService_2.0 (초단기실황·초단기예보·단기예보)"
}
```

오류: 모르는 지역 `400 unknown_region` · 격자 범위 밖 `400 invalid_grid`(nx 1~149, ny 1~253) · 지역 없음 `400 missing_region` ·
기상청 인증 실패 `502 upstream_auth` · 시간 초과 `504 upstream_timeout` · 네트워크 `502 upstream_network` ·
실황 실패 `502`(일부만 성공하면 실황+성공 예보로 `200` + `partial`).

## 3. 지역 격자 — `data/kmaRegions.json`

- 82곳: 17개 시·도 대표 + 주요 시·군·구 + 주요 산업단지(부산 녹산, 인천 남동, 울산 미포·온산, 평택 포승, 시화, 오창, 군산, 여수국가, 광양국가, 포항철강, 구미국가, 창원국가, 대산 석유화학단지).
- 좌표(시청·군청 소재지 / 산단 중심)를 기상청 격자 변환식(Lambert 정각원추도법, 격자 5km, `XO=43, YO=136`, 기준 `SLAT1=30° SLAT2=60° OLON=126° OLAT=38°`)으로 변환한 `nx·ny`.
- 검증 예: 서울 `60,127`, 부산 `98,76`, 대구 `89,91`, 인천 `55,124`, 광주 `58,74`, 대전 `67,100`, 울산 `102,84`, 수원 `61,120`, 청주 `69,107`, 전주 `63,89`, 포항 `102,94`, 창원 `91,77`, 제주 `53,38`(기상청 안내 격자와 일치).
- `quick`: `seoul, busan, ulsan, incheon, daegu, daejeon, gwangju, yeosu, daesan, gumi, pohang, changwon, pyeongtaek, cheongju`.
- 검색은 이름·시도·id·aliases(예: `대산`, `여수산단`, `녹산산단`)를 공백 단위로 모두 포함하는지로 거른다.

## 4. 계산·표기 규칙

### 16방위 · 풍하 방향
- 기상청 풍향(`VEC`)은 바람이 **불어오는** 방향. `360/16 = 22.5°` 구간, `Math.floor((deg+11.25)/22.5) % 16`.
- 표기: 한글 16방위(북·북북동·…·북북서) + 영문(N·NNE·…·NNW) + `~풍`(예: 서풍 263°, W).
- **풍하 방향** = `(풍향 + 180) % 360` (예: 서풍 263° → 동쪽 83°). CA 참고 문구에는 "누출 시 가스·증기는 주로 풍하 방향으로 이동, 대피·접근 통제는 풍하와 풍상(바람을 맞는 쪽)을 구분"을 명시하고, 지형·건물·풍속 변화·물질 특성(증기밀도)에 따라 달라진다고 한계를 밝힌다.

### 체감온도 (`calcFeelsLike`) — 기상청 산출식
- **여름철(5~9월)** — 기온·습도(Stull 습구온도 추정식)
  - `Tw = Ta·atan(0.151977·√(RH+8.313659)) + atan(Ta+RH) − atan(RH−1.676331) + 0.00391838·RH^1.5·atan(0.023101·RH) − 4.686035`
  - `체감온도 = −0.2442 + 0.55399·Tw + 0.45535·Ta − 0.0022·Tw² + 0.00278·Tw·Ta + 3.0`
- **겨울철(10~4월)** — 기온·풍속(10분 평균 풍속, 관측 풍속 m/s × 3.6 = km/h)
  - `체감온도 = 13.12 + 0.6215·Ta − 11.37·V^0.16 + 0.3965·V^0.16·Ta`
  - 적용 조건: **기온 10°C 이하, 풍속 1.3 m/s 이상**. 조건을 벗어나면 `applied:false`로 기온을 그대로 표시.
- 근거: 기상자료개방포털 「체감온도」 자료설명(2022.6.2. 여름철 식 변경), 기상청 보도자료(2023.5.15. 체감온도 기반 폭염특보), 「기상법 시행령」 별표 10(2025.6.13. 신설) 체감온도 산출식.
- 화면·CSV·Excel에 `feelsLikeApplied`, `feelsLikeBasis`(산출 근거 문구)를 함께 남긴다.

### 강수·하늘 코드
- `PTY` 0 없음 · 1 비 · 2 비/눈 · 3 눈 · 4 소나기 · 5 빗방울 · 6 빗방울·눈날림 · 7 눈날림. `SKY` 1 맑음 · 3 구름많음 · 4 흐림.
- `RN1`·`PCP`의 `강수없음` → `없음`, `0` → `0 mm`, 숫자 → `n mm`, `1mm 미만` 같은 구간 문구는 그대로.

## 5. 다운로드 (브라우저에서 즉시 생성)

- **CSV** — `\uFEFF`(UTF-8 BOM) + CRLF. 쉼표·따옴표·줄바꿈은 `"`로 감싸고 `"`는 `""`.
- **Excel(.xlsx)** — `js/kma-xlsx.js`가 OOXML(ZIP STORE + CRC32, `inlineStr`)로 생성. 외부 CDN·라이브러리 없음.
  - 시트 1 `실황·예보` — CSV와 같은 22열. 머리행 고정(틀 고정)·굵게·네이비 배경·열 너비.
  - 시트 2 `일별 최고최저` — 날짜·요일·최저기온·최고기온 (단기예보 일별 자료가 있을 때).
- 22열(공통): `구분, 지역, 시도, 격자nx, 격자ny, 실황발표시각(KST), 예보시각(KST), 기온(°C), 체감온도(°C), 체감온도적용, 상대습도(%), 풍향(도), 풍향(16방위), 풍향(영문), 풍하방향(도), 풍하방향(16방위), 풍속(m/s), 강수형태, 강수량(mm), 강수확률(%), 하늘상태, 자료종류`.
- 파일명 예: `기상정보_부산_20261229_1100.csv`, `기상정보_대산_석유화학단지(서산)_20261229_1100.xlsx`.
- 실황+예보가 한 파일에 들어간다(행 구분 `실황`/`예보`, 마지막 열 `초단기실황`/`초단기예보`/`단기예보`).

## 6. 운영 반영 시 필요한 것

- **Vercel 프로젝트(hse-hub1) → Settings → Environment Variables 에 `KMA_API_KEY` 등록**(Production·Preview). 값은 기상청 API허브 마이페이지 인증키(금고의 `KMA_API_KEY`).
  등록 전에는 화면에 "기상청 API 키가 아직 등록되지 않았습니다" 안내만 보이고 사이트는 그대로 동작한다.
- 새 서버리스 함수는 `api/kma-weather.js` **1개만** 추가(비`_` 함수 10 → 11, Vercel Hobby 한도 12 안). `api/_ratelimit.js` 규칙 1줄 추가.
- `data/kmaRegions.json`(약 20KB) · `js/kma-weather.js` · `js/kma-xlsx.js` · `css/kma-weather.css` 정적 자산 — `.vercelignore` 제외 대상 아님(런타임 필요).
- 기상청 API호출은 CDN 캐시 5분(`s-maxage=300`)을 타므로 같은 지역·같은 5분 안의 방문은 기상청 호출을 아낀다. 화면의 `새로고침` 은 `&refresh=1`을 붙여 캐시를 건너뛴다.

## 7. 테스트 · 검증

```bash
# 단위·핸들러 오프라인 테스트 (150항목, 외부 호출 0)
node tests/kma-weather.test.mjs        # 150/150 통과

# 실제 브라우저(Chromium) · 합성 응답 (60항목, 데스크톱 1440 · 모바일 390)
node tests/kma-weather.browser.mjs     # 60/60 통과

# 실제 브라우저 · 로컬 서버 → api/kma-weather.js → 실제 기상청 API (KMA_API_KEY 필요)
KMA_LIVE=1 node tests/kma-weather.browser.mjs   # 55/55 통과 (HTTP 200 · 실제 응답)
```

`tests/kma-weather.test.mjs` 검증 범위: 16방위·풍하방향, 체감온도(겨울·여름·경계·미적용), KST 발표시각, 3종 응답 파싱, 병합 예보(중복 제거·24행 제한), 지역 82곳·격자 변환, 미설정/모르는 지역/405/OPTIONS/성공/이전 기준시각 재시도/인증 오류 30/HTTP 403/네트워크 오류/부분 실패/nx·ny 직접 조회, 키 비노출, CSV BOM·이스케이프·행 수, XLSX 시트·ZIP/CRC32·OOXML, 지역 검색.
`tests/kma-weather.browser.mjs` 검증 범위: 하위 탭 전환(기존 계산기 유지), 지표 7종·CA 참고·일별·예보 24행, 드롭다운·빠른 칩·검색·지역 변경 시 값 갱신, CSV/Excel 다운로드(BOM·헤더·행 수·openpyxl 로 열림), 미설정/오류/재시도 안내, 상단 메뉴 `현장 실무 > 실무 도구 > 기상청 기상정보` 경로, 모바일 390px 가로 넘침 0·카드형 표·다운로드, JS 오류 0.
스크린샷·다운로드 표본: `deliverables/kma-weather/`.

## 8. 변경 파일

| 파일 | 내용 |
|---|---|
| `api/kma-weather.js` (신규) | 기상청 3종 병렬 조회·파싱·체감온도·16방위·풍하·캐시·오류 처리 핸들러 |
| `api/_ratelimit.js` | `'kma-weather'` 규칙(분 60 · 일 1,200) 추가 |
| `data/kmaRegions.json` (신규) | 지역 82곳 격자(nx·ny)·별칭·빠른 선택 14곳 |
| `js/kma-weather.js` (신규) | 지역 검색·선택, 기상 카드·CA 참고·예보 표, CSV 생성, 다운로드 UI |
| `js/kma-xlsx.js` (신규) | 의존성 없는 .xlsx(OOXML/ZIP STORE/CRC32) 생성기 |
| `css/kma-weather.css` (신규) | 실무도구 하위 탭·기상정보 카드 반응형 스타일 |
| `index.html` | 패널 하위 탭·기상 컨테이너, 헤더 메뉴/모바일 시트/푸터 링크, CSS·JS 로드, `HU.go('calc')` 훅 |
| `tests/kma-weather.test.mjs` · `tests/kma-weather.browser.mjs` (신규) | 단위·핸들러·브라우저 검증 |
| `docs/kma-weather.md` (신규) | 이 문서 |

## 9. 한계

- 기상청 공공데이터 **참고용**이다. 실제 대피·방재 판단은 관할 기상청 특보·지자체 지시와 현장 확인을 기준으로 한다(화면·문서에 명시).
- 기상특보(폭염·한파·화학사고 특보 등)는 현재 API허브 활용신청 승인 전이라 제공하지 않는다.
- 격자 1칸은 약 5km — 산단 경계·계곡·해안 인접 지역의 국지풍은 대표 격자 값과 다를 수 있다.
- 기상청 API허브 응답이 간헐적으로 느릴 때가 있어(수 초~10초) 6초 타임아웃·이전 기준시각 재시도·부분 응답으로 버틴다.
- 체감온도는 기상청 산출식을 적용한 계산값이며, 기상청이 발표하는 공식 체감온도 예보(생활기상지수)와 소수점 단위에서 다를 수 있다.
