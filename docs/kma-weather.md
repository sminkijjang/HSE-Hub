# 실무도구 — 기상청 실시간 기상정보 (화학사고 CA 비상대응) + 과거 장기 이력(ASOS)

HSE-Hub `현장 실무 > 실무 도구 > 기상청 기상정보` 탭. 기상청 API허브(`apihub.kma.go.kr`)의
초단기실황·초단기예보·단기예보를 서버에서 불러와 **지역별 기상 + 화학사고(CA) 비상대응에 필요한
풍향·풍속·풍하방향**을 보여 주고, 조회 결과를 **CSV(UTF-8 BOM) · Excel(.xlsx)** 로 내려받는다.
같은 탭 아래 **「과거 장기 이력 조회」**에서 기상청 종관기상관측(ASOS) 시간자료(`kma_sfctm3.php`)를
**최근 7일 ~ 20년**까지 **1개월(최대 31일) 단위로 자동 분할·연속 호출**해 모아, 장기 통계 요약·표 미리보기·
전체 CSV/Excel로 내려받는다.
지역 선택 바로 아래 **2개 모드 탭**으로 나뉜다 — **「실시간·예보 (오늘~3일)」**(현재 실황·CA 비상대응·예보 기간·항목·다운로드)와
**「과거 장기 이력 (7일~20년)」**(ASOS 과거 조회) — 두 화면이 섞이지 않아 스크롤 없이 지금 날씨인지 과거 이력인지 구분할 수 있다.

- 비용 **0원** — 기상청 API허브 일반회원(자동승인, 하루 20,000건) + Vercel Hobby 무료 함수 1개(`api/kma-weather.js`, 비`_` 함수 11개 그대로 — 새 함수 0).
- 새 외부 라이브러리 없음. Excel 생성은 저장소 안의 가벼운 OOXML/ZIP 작성기(`js/kma-xlsx.js`).
- 공개 화면에 개인정보·회사명·직함·특정 회사 전제 문구 없음. 디자인 이모지 없음(사이트 기존 톤 유지).

## 1. 사용자 흐름

1. 상단 메뉴 `현장 실무 ▾` → `실무 도구` → `기상청 기상정보`(또는 `안전계산기` → 패널 안 하위 탭 `기상청 기상정보`).
2. **도시별 상세지역 — 2단 선택 + 통합 검색**
   - **1차 · 시·도**(19개): `전체` · 서울특별시 · 부산광역시 · 울산광역시 · 인천광역시 · 대구광역시 · 대전광역시 · 광주광역시 · 세종특별자치시 · 경기도 · 강원특별자치도 · 충청북도 · 충청남도 · 전북특별자치도 · 전라남도 · 경상북도 · 경상남도 · 제주특별자치도 · **주요 산업단지**.
   - **2차 · 상세 지역**: 고른 시·도 안의 시·도 대표 + 모든 시·군·구(일반구 포함) + 해당 지역 주요 산업단지. 예: 울산광역시 → 울산 · 울산 중구·남구·동구·북구·울주군 · 울산 미포산단·온산산단. 주요 산업단지 → 전국 산단 18곳(여수국가산단, 대산 석유화학단지, 부산 녹산산단, 부산 신평·장림산단, 울산 온산·미포, 인천 남동, 안산 반월국가산단, 평택 포승, 시화, 동해 북평국가산단, 오창, 군산, 광양국가, 영암 대불국가산단, 포항철강, 구미국가, 창원국가).
   - **지역 검색** — 이름·시도·별칭(예: `대산`, `여수 산단`, `울주군`, `강서구`)으로 전국을 바로 검색해 2차에서 고른다. 입력하면 목록이 바로 걸러지고, 입력칸 오른쪽 **「검색」 버튼** 또는 입력칸에서 **Enter** 를 누르면 검색을 실행한다 — 결과가 1곳이면 바로 선택·조회하고, 여러 곳이면 목록을 보여 주며 2차 선택으로 초점을 옮긴다. 검색 결과를 고르면 검색어가 비워지고 1차 시·도가 그 지역의 시·도로 맞춰진다.
   - 2차에서 지역을 고르면 1차 시·도 선택은 그대로 유지되고, 빠른 칩(14곳: 서울·부산·울산·인천·대구·대전·광주·여수·대산(서산)·구미·포항·창원·평택·청주)을 누르면 1차 시·도·2차 선택이 그 지역에 맞게 함께 바뀐다.
   - 시·도 안에 지역이 1곳뿐이면(예: 세종특별자치시 → 세종) 자동으로 선택·조회한다.
2.5 **조회 모드 탭** — 지역 선택(빠른 지역 칩) 바로 아래에 `실시간·예보 (오늘~3일)` · `과거 장기 이력 (7일~20년)` 탭 2개를 둔다. 기본은 `실시간·예보`이며, 탭을 바꾸면 다른 패널은 숨긴다(실시간 패널=`#kwNowPane`, 과거 이력 패널=`#kwHistory`). 예보 직접 지정의 「과거 장기 이력 탭으로 이동」 버튼은 과거 이력 탭으로 전환하고 그 패널로 스크롤한다.
3. **예보 기간 (최대 3일)**
   - 프리셋: `6시간` · `24시간` · `48시간` · `전체(최대 3일)` · `직접 지정`.
   - 프리셋은 현재 기준시각(초단기실황 발표시각)부터 N시간 이내(이상 ~ 이하)의 예보만 남긴다.
   - `직접 지정`은 **날짜 선택(받아온 예보의 오늘~3일 날짜만, 지난 날짜 없음) + 시각 선택(00:00~23:00)** 4개 셀렉트(시작 날짜·시각, 종료 날짜·시각)와 **「예보 조회」 버튼**이다. 기본값은 지금부터 24시간 범위. 셀렉트를 바꾸면 바로 자동 반영되고, 「예보 조회」를 누르면 같은 범위를 적용하고 버튼 아래에 「적용됨 · 기한 · 예보 N건」(또는 시작>종료 오류) 피드백을 보여 준다. 과거 날짜·시간 기록은 「과거 장기 이력 조회」(7일~20년) 탭에서 조회하라고 안내하고 탭 이동 버튼을 둔다.
   - 선택한 기한은 화면 예보 표, CSV, Excel에 모두 반영된다. 기한 안에 예보가 없으면 안내 문구만 보인다.
   - 안내: **현재 연결된 기상청 예특보 API는 실시간~최대 3일(단기예보) 예보만 제공**한다. 과거 날짜·시간 기록은 「과거 장기 이력 조회」(기상청 ASOS 시간자료) 탭에서 최대 20년까지 조회한다(화면에 상시 표기).
4. **필요 데이터 항목 선택** — 체크박스 칩 8종
   - `기온`, `체감온도`, `상대습도`, `풍속`, `풍향`, `풍하방향`, `강수(형태·강수량·강수확률)`, `하늘상태`.
   - 기본은 **전체 선택**. 빠른 프리셋 `CA 필수만`(기온·상대습도·풍속·풍향·풍하방향·강수 6종)과 `전체` 버튼이 있다. 최소 1개 항목은 남겨야 한다.
   - 해제한 항목은 **핵심 지표 카드**, **화면 예보 표의 열**, **CSV·Excel의 열**에서 모두 빠진다.
   - 항목·기간 선택은 이 브라우저(localStorage: `hsehub.kma.fields`, `hsehub.kma.period`)에 저장된다(직접 지정 기간은 저장하지 않음).
5. 표시 내용
   - **핵심 지표 카드(선택 항목에 따라 최대 7개)** — 기온(°C), 체감온도(°C), 상대습도(%), 풍속(m/s·km/h), 풍향(16방위 한글 + 각도 + 영문), **풍하 방향**(16방위 + 각도, 누출 시 증기 이동 방향), 강수(형태 + 1시간 강수량).
   - **CA 비상대응 참고** — 현재 바람의 불어오는 방향/불어가는 방향, 대기 조건, 체감온도 산출 근거, 기상특보 미제공 안내. 실황이 **3시간 이상 경과(stale)·기준시각 미상(unknown)·미래 시각**이면 「현재 바람은 ~」으로 단정하지 않고 「마지막 관측 시각(경과) 기준 바람은 ~」 + 「관측 경과(또는 시각 확인 불가)로 현재 풍향과 다를 수 있으므로 현장 풍향계·연기 흐름을 직접 확인하세요」 경고를 표시한다.
   - **기준시각·신선도·출처·불확실성 블록(`.kw-fresh`)** — 실황 관측시각과 경과 시간(예: `경과 40분 · 신선도: 최신`), 예보 발표시각(초단기예보·단기예보), 데이터 출처(`기상청 초단기실황(getUltraSrtNcst)` 등), CA 참고 불확실성(`기상청 관측소/격자 기준이며 현장 국지 돌풍·설비 차폐와 다를 수 있으므로 현장 풍향계 확인 필요.`). 경과 분·신선도는 **화면을 그릴 때와 CSV/Excel을 내보낼 때의 현재 시각(`Date.now()`)으로 매번 다시 계산**한다(서버 응답에 캐시된 `ageMin`/`status` 를 그대로 믿지 않는다). **화면을 열어 둔 채 시간이 지나도 1분 간격 타이머(`FRESH_TICK_MS=60000`)가 현재 표시 중인 `.kw-fresh`·예보 발표시각 줄(`#kwFcFresh`)·CA 풍향 가드 문구(`#kwCaWindLine`)를 자동 갱신**하며, `pagehide`·`beforeunload` 에서 타이머를 정리하고 `pageshow` 에서 다시 시작한다. 실황 관측시각(또는 예보 발표시각)이 **3시간(180분) 이상 경과**하면 노란 주의 상태(`is-stale`)와 「신선도 주의」 문구를 표시한다. 관측·발표 시각이 현재보다 **미래(`ageMin < 0`)** 이면 `0분/fresh` 로 분류하지 않고 `status:'unknown'·future:true·stale:true`, 「관측시각 확인 불가(미래 시각)」으로 표시하며, 예보 발표시각 누락·미래도 `forecastWarnings` 에 명시한다. **기준시각(`date`·`time`)이 없는 레거시 캐시 엔트리의 `ageMin` 은 다시 신뢰하지 않고 보수적으로 `status:'unknown'` · 「기준시각 미상」으로 처리**해 오래된 캐시가 계속 `fresh` 로 남지 않게 한다(CA 가드도 적용).
   - **일별 최고·최저 기온** — 단기예보 `TMX·TMN`.
   - **향후 시간별 예보 표** — 기한 내 예보 행(초단기예보 매시간 + 단기예보). 열: 시각 + 선택 항목(기온·체감·습도·풍향·풍속·풍하방향·강수확률·강수·하늘). 표 상단(`.kw-fc-fresh`)에 **예보 발표시각(초단기예보·단기예보)·출처·불확실성**을 표시하고, 발표시각이 3시간 이상 경과했거나 확인할 수 없으면 주의 문구를 붙인다. 모바일 390px에서는 카드형 2열.
6. **CSV 다운로드 / Excel(.xlsx) 다운로드** — 실황 1행 + 기한 내 예보 행, 선택 항목 열, 그리고 **데이터출처·예보발표시각(KST)·경과(분)·신선도·불확실성안내** 5열. 파일명 `기상정보_<지역>_<YYYYMMDD>_<HHMM>.csv/.xlsx`.
7. **과거 장기 이력 조회 (ASOS 시간자료 · 최근 7일 ~ 20년)** — 같은 카드 아래 별도 영역
   - **관측소 안내**: "가장 가까운 공식 종관관측소: 부산(159) · 약 9.2km · 관측 시작 1904-04-09 — 이 관측소의 ASOS 시간 관측값 기준"을 항상 표시(지역 대표 좌표와의 직선거리).
   - **기간 프리셋 8종**: `최근 7일` · `최근 30일` · `1년` · `3년` · `5년` · `10년` · `20년` · `직접 지정`(시작일~종료일 date 입력). 프리셋을 누르면 `#kwHistStart`·`#kwHistEnd` 입력값도 그 기간 날짜로 동기화된다.
     - `최근 7일` = 6일 전 00:00 ~ 지금(완료된 마지막 정시) · `최근 30일` = 29일 전 00:00 ~ 지금(≤30일, 1회 호출).
     - `N년` = **최근 12N개월**(N년 전 같은 달 1일 00:00 ~ 지금, 이번 달 포함) → 1년 12개월·3년 36·5년 60·10년 120·20년 240개월(청크).
     - `직접 지정` = 시작일 00:00 ~ 종료일 23:00(종료일이 오늘이면 현재 완료 정시까지), 최대 20년(241개월). 미래 날짜·역전·20년 초과는 안내 문구만 표시하고 조회하지 않는다.
     - 선택한 관측소의 **관측 개시일(`start`) 이전 기간은 요청 계획에서 자동으로 잘라내** 불필요한 빈 호출을 하지 않는다(안내에 `관측 개시일(YYYY-MM-DD) 이후만 요청` 표기).
   - **조회 전 안내**: "조회 기간 2026.01.01 00:00 ~ 2026.12.29 13:00 · 12개월 = 12회 자동 분할 호출 (최대 31일/회)".
   - **「과거 이력 조회」 버튼** → 브라우저가 1개월(달력 월) 청크를 **순서대로** 호출(청크 사이 250ms 간격, 일시 실패 시 최대 2회 재시도 — 한도 오류 `upstream_rate_limit`/`rate_limited` 또는 코드 없는 HTTP 429 는 `Retry-After` HTTP 헤더(초 숫자·HTTP-date)와 `body.retryAfterSec` 중 큰 값을 대기(기본 3초·상한 600초, **600초를 넘는 대기는 600초로 자르지 않고 즉시 중단**해 `rows` 를 `partial`로 보존하고 「서버가 약 N분 뒤 재시도를 요청해 중단했습니다. 나중에 다시 시도해 주세요.」 안내), 502/504·네트워크는 0.8s→1.8s 백오프, 일반 503(한도 코드 없음)은 한도로 단정하지 않고 일반 재시도 경로. `daily_cap_reached`·`daily_limit` 은 즉시 중단하고 **그때까지 모은 `rows` 를 `partial` 상태와 함께 보존**해 화면·CSV/Excel 로 제공).
   - **실시간 진행률**: 진행률 바 + `수집 중… 12 / 120개월 (10%) · 누적 8,702행` + `취소` 버튼(인라인·버튼). `수집 중단` 버튼도 표시.
   - **취소·지역 전환 가드**: 취소를 누르면 즉시 중단(AbortController + 요청 세대 `histSeq`)하고 수집한 부분 데이터는 저장하지 않는다. 다른 지역으로 전환하면 진행 중인 수집을 즉시 중단하고 이전 지역의 이력 결과를 지운다(데이터 섞임 방지).
   - **수집 집계(`computeHistoryCoverage`) — 요청/시도/성공/실패/미시도 분리**: 실패한 구간은 `성공`·커버리지에 절대 넣지 않는다. 화면에는 `수집 구간: 요청 N · 시도 N · 성공 N · 실패 N · 미시도 N (HTTP 요청 N회) · 시간 커버리지 N%` 줄(`#kwHistCoverage`)과 카드(수집 구간·시간 커버리지)로, CSV 아래 `[요약·수집 메타]` 블록과 Excel `요약` 시트에 같은 집계(계획/실제 성공 커버리지/실제 관측 범위·시간·수집 중단 사유)를 반영한다. `meta.range` 는 **성공한 구간의 범위만** 가리키며 실패한 월의 끝 시각을 포함하지 않는다(`meta.plannedRange` 계획 범위 · `meta.observed` 실제 관측 `firstTm~lastTm`·시간 수와 분리).
   - **결과**: 제목 `<지역> 과거 이력 결과` + 관측소 줄 + 계획 기간/실제 관측 기간 + 수집 집계 줄, **요약 카드 12개**, **시간 관측자료 미리보기 표(최신순 · 쪽당 100행 · 처음/이전/다음/마지막 페이지)**, 전체 CSV/Excel 다운로드.
   - **요약 카드 12개**: ①조회 기간(계획 기간·자동 분할 수·계획 시간 수) ②수집 구간(성공/요청 · 요청·시도·성공·실패·미시도·HTTP 요청 횟수) ③시간 커버리지(실제 관측 시간/계획 시간 · 성공 구간 시간) ④총 시간 수(결측 제외 유효 건수·결측 건수) ⑤기온 평균(최고·최저+시각) ⑥상대습도 평균(최소·최대) ⑦최대 풍속(+시각·km/h) ⑧최대 돌풍(+관측 시각·돌풍시각·돌풍향) ⑨최다 풍향(비율·시간/유효 풍향 시간 — 동률이면 `북풍·남풍 (동률)` 로 표시하고 단방향 CA 판단 금지 안내) ⑩최다 풍하방향(비율) ⑪정온(무풍) 비율(시간/풍속 유효 시간·풍향 관측 불가 시간) ⑫강수량(총량·일최대+날짜·강수 시간·유효/결측 건수 — 모든 행 `rn:null` 이면 0mm 가 아니라 「강수 관측 불가」).
   - **일부 기간 실패**: 3개월 연속 실패(수집 0행)면 오류 안내로 중단, 그 외에는 실패 구간을 오류 코드와 함께 안내 배너로 밝히고 계속 진행한다. **401/403·인증 오류·형식 오류(`unexpected_schema`)·4xx 요청/설정 오류(`configured:false`/`not_configured`, `bad_request` 등)와 `daily_cap_reached`·`daily_limit` 한도 도달**은 재시도·후속 청크 호출 없이 즉시 중단하고, 그때까지 모은 `rows`(운영 중 `rows=[]` 로 덮어쓰지 않음)와 정확한 커버리지(성공·실패·미시도)·`partial` 을 보존해 요약·표·CSV/Excel 로 쓸 수 있게 한다. **`rate_limit` 분류(코드 없는 HTTP 429·`rate_limited`·`upstream_rate_limit`)가 연속 2개 청크에서 3회씩 실패하면 장기 수집을 중단**(다음 청크는 미시도)하고 그때까지 모은 `rows` 를 `partial`(사유 해당 오류 코드)로 보존한다. **`Retry-After`(헤더·본문)가 600초를 넘으면 600초로 줄여 재시도하지 않고 즉시 중단**해 그때까지 모은 `rows` 를 `partial`로 보존하고 「서버가 약 N분 뒤 재시도를 요청해 중단했습니다. 나중에 다시 시도해 주세요.」 안내를 화면·CSV/Excel 메타(`수집 중단 사유` 비고)에 기록한다.
   - **다운로드**: `기상이력_<지역>_<시작YYYYMMDD>-<종료YYYYMMDD>.csv/.xlsx`. CSV는 전체 행(UTF-8 BOM, 1,000행 묶음 Blob), Excel은 `요약` 시트 + `시간자료` 시트. **Excel(.xlsx)은 한 파일 최대 30,000행**(초과 시 버튼 비활성 + "CSV로 전체를 내려받으세요" 안내).
   - 기간 프리셋은 localStorage(`hsehub.kma.histPreset`)에 저장한다.

## 2. 서버 API — `api/kma-weather.js`

```
GET /api/kma-weather?region=busan                              (실시간: 초단기실황·초단기예보·단기예보)
GET /api/kma-weather?nx=98&ny=76                               (실시간: 직접 격자)
GET /api/kma-weather?mode=history&region=busan&tm1=202612010000&tm2=202612312300   (과거 ASOS 이력 · 1회 최대 31일)
GET /api/kma-weather?mode=history&stn=159&tm1=...&tm2=...      (과거 ASOS 이력 · 관측소 번호 직접 지정)
```

| 항목 | 내용 |
|---|---|
| 인증키 | `process.env.KMA_API_KEY` (서버에서만 사용, 응답·로그·오류에 절대 기록하지 않음) |
| 미설정 환경 | HTTP 200 `{ ok:false, configured:false, error:'not_configured', message }` — 500 크래시 없음, 프론트는 안내만 표시하고 다른 기능 정상 |
| 레이트리밋 | 실시간 `api/_ratelimit.js` `'kma-weather'` 규칙 — IP당 분 60 · 일 1,200 · 전역 일일 상한 공유(`X-RateLimit-Limit: 60`). 과거 이력은 **`'kma-weather-history'` 규칙 — IP당 분 90 · 일 3,000** (실시간 한도와 분리 · 전역 일일 상한 공유) |
| 캐시 | 실시간: `Cache-Control: public, s-maxage=300, stale-while-revalidate=600` / 과거 이력: 오늘 이전 범위 `public, s-maxage=3600, stale-while-revalidate=86400` · 현재 포함 범위 `no-store` (오류·미설정은 `no-store`) |
| 메서드 | `GET` · `OPTIONS`(204) · 그 외 405 |
| CORS | `Access-Control-Allow-Origin: *` (공개 읽기 전용 — `api/live-news.js`·`api/chem-search.js`와 동일) |
| 시간 상한 | `maxDuration: 15` · 실시간: 기상청 호출 1회 6초·한 종류 11초 예산 / 과거 이력: 기상청 호출 1회 **10초** 예산 |

### 과거 ASOS 이력 — `mode=history` (기상청 API허브 `kma_sfctm3.php`)

- 요청: `tm1`·`tm2`(KST `YYYYMMDDHHMM`, 8·10자리도 허용) + `region`(286개 상세지역 id) 또는 `stn`(ASOS 관측소 96곳 중 번호).
- 검증: 형식 오류 `400 invalid_tm1/invalid_tm2` · 역전 `400 invalid_range` · 미래 시작 `400 range_future`(미래 종료는 현재 정시로 보정) · **32일 초과 `400 range_too_long`** · 모르는 지역/관측소 `400 unknown_region/unknown_station` · ASOS 매핑 없는 미등록 격자 `400 station_unavailable`.
- **1회 최대 31일**(`HISTORY_MAX_SPAN_HOURS = 743`시간 차 = 744시간 자료 — 31일 달 1일 00:00 ~ 말일 23:00). 프런트가 달력 월 단위로 나눠 순서대로 호출한다.
- 관측소는 지역 대표 좌표와 **가장 가까운 공식 ASOS 지점**(하버사인 거리, 0.1km 반올림)으로 매핑한다(아래 3-1절).
- 기상청 호출은 `help=0&disp=1`(JSON 배열) — 응답이 JSON 배열이면 성공, `{ result:{ status, message } }` 면 401/403 `upstream_auth`·404·429·기타 오류로 해석한다. **그 밖의 예상 밖 형식(null·문자열·일반 객체)은 0행 ok:true 로 넘기지 않고 `502 unexpected_schema` 로 "관측값 없음"과 구분**한다. HTTP 401/403 `upstream_auth`, 429 `upstream_rate_limit`(**HTTP 429** + `Retry-After: 60`), 5xx `upstream_http`(502), 10초 초과 `upstream_timeout`(504), 연결 실패 `upstream_network`(502), JSON 아님 `upstream_parse`(502). 실시간 조회도 기상청 HTTP 429 를 `upstream_rate_limit` · HTTP 429 로 통일한다(한도 분류: `daily_cap_reached`=503·`daily_limit`=429·`rate_limited`=429).
- 행 정규화(가벼운 키 · 클라이언트가 1년~20년 분량을 들고 있으므로 최소화):
  `{ tm:'YYYYMMDDHHMM', stn:지점번호|null, ta:기온°C, hm:상대습도%, wd:풍향°|null, ws:풍속m/s, gd:돌풍향°|null, gs:돌풍속m/s, gt:돌풍시각'HHMM'|null, rn:강수량mm|null, pa:현지기압hPa }`
  - **WD 36방위 → 도**: `1→10° … 36→360°(북)`, `0`은 정온(무풍)으로 방향 없음(`null`), `-9`·범위 밖은 `null`.
  - **결측 `-9` 가드**: 풍속·습도(0~100)·현지기압(500~1200)·강수량(≥0)·돌풍은 `-9`/음수/범위 밖 → `null`. **기온(TA)·이슬점(TD)의 `-9`는 겨울철 실측값 사례를 확인해 보존**(값 범위 `-60~60`만 검사). 강수량 `RN -9`는 '무강수 또는 결측'으로 `null`.
  - **지점·정시·중복 검증**: `expectedStn`(요청 관측소 번호)이 있으면 다른 지점(`STN_ID`/`STN`) 행은 `otherStation`, **지점 정보(`STN_ID`/`STN`)가 없는 행은 `stationMissing`** 으로 제외하고, **정시(00분)가 아닌 행(예: 08:15)은 `nonHourly` 로 제외**한다. 같은 시각에 값이 같은 중복은 `duplicates`, **값이 다른 충돌은 덮어쓰지 않고 먼저 온 행을 유지한 채 `conflicts` 로 기록**한다. 이 5가지 이상 행 수는 **프런트가 구간별로 합산해 결과 배너(`#kwHistQuality`) · CSV/Excel `자료 품질` 요약 줄에 명시**한다(조용히 버리지 않음).
  - **돌풍 필드 별칭**: 공식 API 명세의 `GST_WD`·`GST_WS`·`GST_TM` 과 이전 표기 `WD_GST`·`WS_GST`·`WS_GST_TM` 을 모두 읽는다(`pickAlias`, 공식 필드 우선).
- 응답: `{ ok:true, configured:true, mode:'history', region:{…, asos:{stn,name,lat,lon,start,distanceKm}}, station:{stn,name,lat,lon,start,distanceKm}, range:{start,end,startLabel,endLabel,hours}, rows:[…], count, meta:{requested, rawCount, dropped, duplicates, nonHourly, otherStation, stationMissing, conflicts, empty, count, firstTm, lastTm, source, fetchedAt, fetchedAtKST, units, note} }`.
- 풍속 0.5 m/s 미만은 **정온(무풍)**, 풍속 결측 또는 풍속 ≥0.5인데 풍향이 `null`이면 **관측 불가** — 방향을 만들지 않는 PR #71 규칙을 표·CSV·요약에 그대로 적용한다.

### 기상청 API허브 3종 (실시간 · 병렬 호출, `VilageFcstInfoService_2.0`)

| 구분 | 엔드포인트 | 활용 항목 |
|---|---|---|
| 초단기실황 | `getUltraSrtNcst` | `T1H` 기온 · `REH` 습도 · `VEC` 풍향(도) · `WSD` 풍속(m/s) · `PTY` 강수형태 · `RN1` 1시간 강수량 · `UUU`/`VVV` |
| 초단기예보 | `getUltraSrtFcst` | 향후 6시간(매시간) `T1H·REH·VEC·WSD·PTY·RN1·SKY·POP·LGT` |
| 단기예보 | `getVilageFcst` | 최대 3일 `TMP·REH·VEC·WSD·PTY·PCP·POP·SKY·UUU·VVV` + 일별 `TMX·TMN` (`numOfRows=1000`) |

기준시각(KST) 계산 — `computeBases()`:
- 초단기실황·초단기예보: 매시간 정시 자료. 정시 0~14분이면 직전 정시, 15분 이후 당시 정시로 요청.
- 단기예보: 02·05·08·11·14·17·20·23시 발표, 제공은 발표 10분 후 → 현재-10분 이하의 최근 슬롯.
- 응답 `resultCode`가 `00`이 아니거나 자료가 없으면 한 슬롯씩(초단기 1시간 · 단기 3시간) 최대 3회까지 되돌려 재시도(시간 예산 안에서). 인증 오류(30·31·32·HTTP 401·403)는 즉시 중단.
- 실제 표시 시각은 **기상청 응답의 `baseDate·baseTime`** 을 그대로 쓴다(요청 시각이 아니라 실제 발표 시각).

### 예보 행 — `forecast`(기존 호환 24행) + `forecastAll`(전체 유효 행)

- `forecastAll`: 초단기예보(매시간) + 단기예보(최대 3일)의 **전체 유효 예보 행**(24행으로 자르지 않음, 안전 상한 200행). 초단기예보와 겹치는 시각의 단기예보 행은 뺀다(중복 제거·오름차순).
- `forecast`: 기존 호환용 — `forecastAll`의 앞 **24행**(초단기 6행 + 단기 18행).
- `meta.forecastAllRows` · `meta.forecastRows` · `meta.forecastRange:{first,last}` 를 함께 내려준다.
- 실제 응답의 단기예보 행 간격은 발표 시각·기상청 응답에 따라 3시간(또는 1시간) 행으로 오며, UI는 행을 그대로 받아 시각 기준으로 기한을 거른다.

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
  "forecast": [ /* forecastAll 앞 24행 (기존 호환) */ ],
  "forecastAll": [
    { "source": "ultra|village", "date": "20261229", "time": "1200", "timeLabel": "2026.12.29 (화) 12:00",
      "tempC": 5, "feelsLikeC": 3.6, "humidityPct": 45,
      "windDirDeg": 250, "windDirLabel": "서남서풍", "downwindDeg": 70, "downwindDirLabel": "동북동쪽",
      "windSpeedMs": 2, "precipProbPct": 10, "precipType": "없음", "precipAmount": "없음", "sky": "맑음", "…": "…" }
  ],
  "daily": [ { "date": "20261230", "dateLabel": "2026.12.30", "weekday": "수", "tminC": -2, "tmaxC": 9 } ],
  "warnings": { "available": false, "reason": "not_integrated", "message": "…" },
  "freshness": {
    "thresholdMin": 180,
    "observed": { "date": "20261229", "time": "1100", "label": "2026.12.29 (화) 11:00 KST", "ageMin": 17, "ageText": "17분", "stale": false, "status": "fresh", "source": "기상청 초단기실황(getUltraSrtNcst)" },
    "ultra":    { "date": "20261229", "time": "1100", "label": "2026.12.29 (화) 11:00 KST", "ageMin": 17, "stale": false, "status": "fresh", "source": "기상청 초단기예보(getUltraSrtFcst)" },
    "village":  { "date": "20261229", "time": "1100", "label": "2026.12.29 (화) 11:00 KST", "ageMin": 17, "stale": false, "status": "fresh", "source": "기상청 단기예보(getVilageFcst)" },
    "stale": false, "status": "fresh", "message": "",
    "forecastStale": false, "forecastWarnings": [],
    "uncertainty": "기상청 관측소/격자 기준이며 현장 국지 돌풍·설비 차폐와 다를 수 있으므로 현장 풍향계 확인 필요."
  },
  "dataSources": { "ncst": "기상청 초단기실황(getUltraSrtNcst)", "ufcst": "기상청 초단기예보(getUltraSrtFcst)", "vfcst": "기상청 단기예보(getVilageFcst)" },
  "uncertainty": "기상청 관측소/격자 기준이며 현장 국지 돌풍·설비 차폐와 다를 수 있으므로 현장 풍향계 확인 필요.",
  "partial": [],                 // 일부 예보 실패 시 ['ufcst'] 등
  "fetchedAtKST": "2026-12-29 11:37 KST",
  "source": "기상청 API허브 · VilageFcstInfoService_2.0 (초단기실황·초단기예보·단기예보)",
  "meta": { "forecastRows": 24, "forecastAllRows": 28, "maxForecastRows": 24, "forecastRange": { "first": "202612291200", "last": "202701010900" }, "freshnessThresholdMin": 180, "uncertainty": "…" }
}
```

### 신선도(freshness) 판정
- `freshness.observed`는 기상청 응답의 `baseDate·baseTime`(실제 실황 발표시각), `ultra`·`village`는 각 예보 응답의 `baseDate·baseTime`을 기준으로 서버 `Date.now()`까지의 경과 분(`ageMin`)을 계산한다.
- `status`: 경과 분이 180 미만이면 `fresh`, **180분(3시간) 이상이면 `stale`**, 기준시각이 없으면 `unknown`(주의). `stale:true`이면 `message`에 「실황 관측시각이 3시간 이상 경과했습니다…」 주의 문구가 채워진다. 예보 발표시각이 3시간 이상 경과하면 `forecastStale:true`와 `forecastWarnings[]`가 채워진다.
- **미래 시각(`ageMin < 0`)**: 관측·발표 시각이 현재보다 미래이면 `0분/fresh` 로 분류하지 않고 `status:'unknown'`, `future:true`, `stale:true`, `ageText:'관측시각 확인 불가(미래 시각)'` 로 처리한다. 실황 `message` 와 예보 `forecastWarnings[]` 에 「관측시각 확인 불가(미래 시각)」을 명시하고, 예보 발표시각이 누락된 경우도 `forecastWarnings[]` 에 「발표시각이 누락되어 확인할 수 없습니다」로 남긴다.
- **프론트는 응답의 `ageMin`·`status`·`message` 를 그대로 쓰지 않는다** — 기준시각(`observedAt`·`baseTimes`)과 렌더링/다운로드 시점의 `Date.now()` 로 `ageMin`·`stale`(180분 이상)·미래 여부를 매번 다시 계산해 화면 배너·CA 참고·CSV/Excel에 반영한다. 서버 `freshness` 의 `date`·`time`·`source`와 없을 때의 `observedAt`/`baseTimes` 대체에만 쓴다.

오류: 모르는 지역 `400 unknown_region` · 격자 범위 밖 `400 invalid_grid`(nx 1~149, ny 1~253) · 지역 없음 `400 missing_region` ·
기상청 인증 실패 `502 upstream_auth` · 시간 초과 `504 upstream_timeout` · 네트워크 `502 upstream_network` ·
실황 실패 `502`(일부만 성공하면 실황+성공 예보로 `200` + `partial`).

## 3. 지역 격자 — `data/kmaRegions.json`

- **286곳**: 17개 시·도 대표(서울·부산·대구·인천·광주·대전·울산·세종) + 전국 **229개 시·군·구**(일반구 32개 포함 — 수원 장안구, 성남 분당구, 안양 동안구, 안산 단원구, 고양 일산동구, 용인 수지구, 창원 마산회원구, 천안 동남구, 전주 완산구, 청주 흥덕구, 포항 남구 등) + 기존 시·군 대표 + **주요 산업단지 18곳**.
- 산업단지(18): 부산 녹산산단 · 부산 신평·장림산단 · 울산 미포산단 · 울산 온산산단 · 인천 남동산단 · 평택 포승산단 · 시화산단 · 안산 반월국가산단 · 동해 북평국가산단 · 오창산단 · 대산 석유화학단지(서산) · 군산산단 · 여수국가산단 · 광양국가산단 · 영암 대불국가산단 · 포항철강산단 · 구미국가산단 · 창원국가산단. 각 항목에 `category:"sandan"` — 1차 `주요 산업단지` 목록이 이 값으로 거른다.
- 좌표(시청·군청·구청 소재지 / 산단 중심, 일반구는 경계 중심)를 기상청 격자 변환식(Lambert 정각원추도법, 격자 5km, `XO=43, YO=136`, 기준 `SLAT1=30° SLAT2=60° OLON=126° OLAT=38°`, 지구반지름 6371.00877km · 격자 5km)으로 변환한 `nx·ny`. **286곳 모두 `lat·lon`에 변환식을 적용한 결과가 저장된 `nx·ny`와 일치**함을 단위 테스트에서 전 지역 대조한다.
- 검증 예: 서울 `60,127`, 부산 `98,76`, 대구 `89,91`, 인천 `55,124`, 광주 `58,74`, 대전 `67,100`, 울산 `102,84`, 수원 `61,120`, 청주 `69,107`, 전주 `63,89`, 포항 `102,94`, 창원 `91,77`, 제주 `53,38`(기상청 안내 격자와 일치). 상세지역 예: 서울 강남구 `61,125`, 부산 강서구 `95,75`, 부산 사하구 `96,74`, 울산 남구 `102,84`, 울산 울주군 `98,84`, 대구 군위군 `90,97`(2023년 대구 편입 반영), 인천 미추홀구 `54,124`, 여수국가산단 `73,67`, 대산 석유화학단지 `49,113`.
- `quick`: `seoul, busan, ulsan, incheon, daegu, daejeon, gwangju, yeosu, daesan, gumi, pohang, changwon, pyeongtaek, cheongju`.
- 검색은 이름·시도·id·aliases(예: `대산`, `여수산단`, `녹산산단`, `울주군`, `강남`, `강서구`)를 공백 단위로 모두 포함하는지로 거른다. 같은 이름이 여러 시·도에 있는 지역은 이름에 시·도를 붙였다(예: `강원 고성군`·`경남 고성군`, `서울 중구`·`부산 중구`, `경기 광주`).
- 지역 목록에는 개인정보·회사 정보가 없다(공개 행정구역·산업단지명만).

### 3-1. ASOS 관측소 매핑 — `data/kmaAsosStations.json` (96곳) ↔ 상세지역 286곳

- 기상청 API허브 지상관측 지점정보(`stn_inf.php`)는 별도 활용신청(현재 403)이 필요해, **기상청 공개 관측 지점 정보**([minwon.kma.go.kr/main/obvStn.do](https://minwon.kma.go.kr/main/obvStn.do), 지상 목록)에서 2026-12-29 조회한 현행 **ASOS 96개 지점**의 번호·명칭·위경도·관측 시작일을 `data/kmaAsosStations.json`에 옭겼다(예: 90 속초, 108 서울 37.57142/126.9658, 159 부산 35.10468/129.03203, 296 북부산).
- 서버의 `nearestAsos(lat, lon)` 이 286개 지역 대표 좌표와의 **하버사인 직선거리**가 가장 가까운 지점을 찾아 `region.asos`·`station`(stn·name·lat·lon·start·distanceKm)으로 내려준다(응답의 live·history 공통, 미등록 격자는 `asos:null`).
- 매핑 예: 서울 108(1.2km) · 부산 159(9.2km) · 부산 강서구 296 북부산(7.0km) · 울산 152(5.3km) · 여수 168(7.5km) · 여수국가산단 168(12.2km) · 대산 석유화학단지 129 서산(21.7km) · 구미 279(2.5km) · 포항 138(3.6km) · 창원 255 북창원(0.8km) · 제주 184(1.6km) · 세종 239(4.0km) · 대구 143(4.7km).
- 286곳 중 90개 지점이 최근접 지점으로 쓰이고, 가장 먼 매핑은 인천 옹진군 → 인천(52.0km, 백령도 지점이 170km 밖) — 단위 테스트에서 **286곳 모두 매핑·거리 0~55km**을 전수 확인하고, 화면에 "가장 가까운 공식 종관관측소: <관측소>(<stn>) · 약 X.Xkm · 관측 시작 <일자> 기준"을 표시해 ASOS가 격자(5km)가 아닌 **지점 관측**임을 투명하게 밝힌다.

## 4. 계산·표기 규칙

### 16방위 · 풍하 방향
- 기상청 풍향(`VEC`)은 바람이 **불어오는** 방향. `360/16 = 22.5°` 구간, `Math.floor((deg+11.25)/22.5) % 16`.
- 표기: 한글 16방위(북·북북동·…·북북서) + 영문(N·NNE·…·NNW) + `~풍`(예: 서풍 263°, W).
- **풍하 방향** = `(풍향 + 180) % 360` (예: 서풍 263° → 동쪽 83°). CA 참고 문구에는 "누출 시 가스·증기는 주로 풍하 방향으로 이동, 대피·접근 통제는 풍하와 풍상(바람을 맞는 쪽)을 구분"을 명시하고, 지형·건물·풍속 변화·물질 특성(증기밀도)에 따라 달라진다고 한계를 밝힌다.
- **정온(무풍)·관측 불가 — 방향을 단정하지 않는다(CA 오판 방지)**:
  - 풍속 `0.5 m/s` 미만(`CALM_SPEED_MS = 0.5`, 0 m/s 포함) → `windState:'calm'`, 풍향·풍하 라벨은 **「정온(무풍)」**, `windDir16/En`·`downwindDir16/En`·`downwindDeg`·`windDirDeg`는 `null`. (기상청이 정온일 때 VEC 0 또는 이상값을 보내도 방향을 만들지 않는다.)
  - 풍속 결측·음수, 풍향 결측·0~360° 범위 밖(예: `-999°` 센티널) → `windState:'unknown'`, 라벨은 **「관측 불가」**, 방향 필드는 `null`. 유효한 풍속은 보존하고, 음수 풍속은 `null`로 정리.
  - `dir16()`·`downwindOf()`도 0~360° 범위 밖을 `null`로 돌려준다(이상치를 방향으로 변환하지 않음).
  - 같은 규칙을 **실황 카드 · 예보 표 · CA 참고 문구 · CSV/Excel**에 일관 적용한다. CSV/Excel의 `풍향(도)`·`풍하방향(도)`·`풍향(영문)`은 공란, `풍향(16방위)`·`풍하방향(16방위)`은 「정온(무풍)」/「관측 불가」로 기록한다.
  - CA 참고 문구: 정온이면 "바람이 사실상 없어 풍향·풍하 방향을 특정할 수 없습니다", 관측 불가이면 "풍향·풍하 방향을 판단할 수 없습니다"로 안내하고 현장 풍향계·연기 흐름으로 직접 확인하도록 명시한다.

### 엄격한 수치 스키마 · 풍속 물리 유효 범위
- 서버(`api/kma-weather.js`)·프론트(`js/kma-weather.js`) 모두 `toStrictFiniteNumber(v)`로만 수치를 해석한다 — `boolean(true/false)`, `null`, `undefined`, 공백 문자열(`""`, `"   "`), 객체·배열, 숫자 아닌 문자열(`"12abc"`, `"NaN"`, `"Infinity"`, `"0x10"`)은 즉시 `NaN`(= 결측)으로 본다. `Number('   ')`·`Number(true)`를 0°/1 m/s로 받아들이지 않는다.
- 풍속 물리 유효 범위는 **`0 <= ws <= 100` m/s** (`MAX_WIND_SPEED_MS = 100`). 벗어나면(예: `9999 m/s`) `windState:'unknown'` 「관측 불가」로 표기하고 `windSpeedMs`·방향·각도 필드를 `null`/공란으로 둔다.
- 풍향은 `0 <= deg <= 360`(360→0)만 허용. 같은 규칙을 실황·예보·CA 참고 문구·CSV/Excel에 공통 적용한다.

### 과거 이력 — 청크 분할(`buildHistoryPlan`) · 진행률 · 통계(`computeHistorySummary`)
- **청크 분할**: 시각 키는 KST 벽시계 `YYYYMMDDHHMM`. 마지막 관측 시각은 현재 정시의 직전 정시(완료된 시간).
  - 7일·30일 프리셋: 6일/29일 전 00:00 ~ 지금(1청크).
  - N년 프리셋: `최근 12N개월`(이번 달 포함) — N년 전 같은 달 1일 00:00 ~ 지금, 달력 월별 청크(첫 달 00:00~말일 23:00, 마지막 달 1일 00:00~지금). 10년이면 정확히 120개월/120청크.
  - 직접 지정: 달력 월별 청크, 종료일=오늘이면 현재 완료 정시까지. 최대 20년(`HISTORY_MAX_MONTHS = 241`개월).
  - **관측 개시일 트리밍**: `stationStart`(관측소 `start`)가 있으면 그 이전 기간은 청크에서 잘라낸다(`trimmedBefore`). 개시일 이후 구간이 없으면 「관측 개시일(…) 이후 기간이 없습니다」 오류.
  - 모든 청크는 1회 최대 744시간(31일) 이하·인접 청크가 1시간 간격으로 이어진다(단위 테스트 전수 검사).
- **수집 루프**: 순차 호출 · 청크 사이 250ms(`HISTORY_CHUNK_GAP_MS`) · 시도 최대 3회(최초 1 + 재시도 2, 0.8s→1.8s 백오프; 한도 오류 `upstream_rate_limit`·`rate_limited`·HTTP 429 는 코드·상태를 함께 분류하고 `fetchHistoryChunk` 가 `Retry-After` HTTP 헤더(초 숫자·HTTP-date)를 파싱해 `body.retryAfterSec` 와 함께 큰 값으로 대기 · 기본 3초 · 상한 600초 · 표시 문구도 실제 대기 초). **일반 503(한도 코드 없음, `http_503`·`upstream_http`)은 `limitErrorKindOf` 가 `''` 로 분류해 일반 재시도**를 타고(힌트가 있으면 그 값만 대기), **`rate_limit` 분류(코드 없는 429·`rate_limited`·`upstream_rate_limit`) 연속 2청크(`HISTORY_RATE_LIMIT_STREAK_MAX=2`)에서 중단한다. **서버가 `HISTORY_RETRY_WAIT_MAX_SEC`(600초)를 넘는 `Retry-After` 를 요구하면 600초로 자르지 않고 즉시 중단**하고 `historyRetryStopMessageOf`(「서버가 약 N분 뒤 재시도를 요청해 중단했습니다. 나중에 다시 시도해 주세요.」) 안내를 `partial.message`·화면 배너·CSV/Excel `수집 중단 사유` 행에 기록한다. 검증/미설정/요청 오류(`configured:false`, `bad_request`, 400/4xx)는 즉시 중단하고, 이미 모은 `rows` 가 있으면 `stopWithPartial` 로 보존. **401/403·`upstream_auth`·`upstream_not_found`·`unexpected_schema` 영구 오류와 `daily_cap_reached`·`daily_limit` 일일 한도 도달도 재시도·후속 청크 없이 즉시 중단하고 수집분·커버리지를 보존**(`S.hist.partial`·`S.hist.collection`). 3청크 연속 실패(수집 0행)면 중단, 그 외 실패 구간은 배너로 밝히고 계속한다.
- **수집 집계(`computeHistoryCoverage`)**: 요청=`plan.chunks.length`, 시도=1회 이상 호출한 구간, 성공=ok 구간, 실패=시도했으나 실패 구간, 미시도=요청하지 않은 구간, `requestCount`=재시도 포함 실제 HTTP 요청 수. `covered`=성공 구간만의 start/end/시간 합, `observed`=실제 행(tm 중복 제거) start/end/시간 수, `coveragePct`=관측 시간/계획 시간(%), `coveredPct`=성공 구간 시간/계획 시간(%). 실패 구간은 `covered`·`observed`에 포함되지 않는다.
- **가드**: `S.histSeq`(요청 세대) + `AbortController` + `S.regionId` 비교를 매 await 뒤에 검사한다. 취소·지역 전환 시 진행 중 요청을 abort하고, 취소는 수집분을 버리며, 지역 전환은 이전 지역 결과를 지운다. 진행 중에는 `과거 이력 조회` 버튼 잠금.
- **자료 품질 명시(CA USE HOLD 보완)**: `runHistory` 가 성공한 구간마다 `body.meta` 의 `rawCount·dropped·stationMissing·nonHourly·otherStation·duplicates·conflicts` 를 합산(`emptyHistoryQuality`·`addHistoryQuality`)해 `S.hist.quality`·`meta.quality` 로 남긴다. 이상 행이 1건이라도 있으면 결과 화면에 `#kwHistQuality` 배너(「자료 품질 — 수집 N구간 원시 M행 중 정시 위반(비정시) 행 X건 제외 · …」)를 띄우고, CSV `[요약·수집 메타]`·Excel `요약` 시트에 `자료 품질 — 원시 행` + `제외 — 비정시(정시 위반) 행`·`제외 — 다른 지점 행`·`제외 — 지점 정보 없는 행`·`제외 — 형식·값 오류 행`·`중복 관측 — 같은 값`·`중복 관측 — 값 충돌` 줄을 기록한다(이상 행이 없으면 줄을 추가하지 않아 기존 요약 행 수 유지).
- **실패와 자료 없음 구분**: 단일 청크 등에서 성공 구간이 하나도 없고 실패 구간만 있으면 (`rows.length === 0 && failed > 0`) 「수집된 관측자료가 없습니다」가 아니라 **오류 안내**("과거 이력을 불러오지 못했습니다 — 요청 N구간 중 성공 0 · 실패 N · … (오류: upstream_http)")를 보여준다. 200 응답 + 빈 배열(관측 전 기간)만 자료 없음 안내다.
- **전량 품질 제외 안내(R2)**: `historyEmptyNoticeHtml`(순수 함수, `renderHistoryResult`가 0행일 때 사용) — 성공했으나 원시 행 자체가 없는 `rawCount === 0` 응답만 「수집된 관측자료가 없습니다」를 보여주고, 원시 행은 받았으나 품질 기준으로 전량 제외된 `rawCount > 0 && rows.length === 0`(예: `rawCount:3, stationMissing:3`)은 「품질 기준으로 전량 제외된 자료입니다 — 원시 행 M건 수집 · 품질 보류(HOLD)」 안내(`#kwHistAllExcluded`)와 `#kwHistQuality` 배너에 원시 건수·제외 사유별 건수·관측소·요청 기간·품질 통과 0행·CA 비최종 주의(「이 결과만으로 CA 풍향·대기확산을 판단하지 마세요」)와 `kw-foot` 공공데이터 참고 한계를 표시한다. 실패 분기(`renderHistError`)는 그대로다.
- **강수·강수형태 결측**: `rainAmount` 는 빈 값·`-9`·물리 범위 밖을 `0 mm`/「강수 없음」이 아니라 결측(`mm:null`, 문구 공란)으로 본다. `PTY` 코드가 누락·빈 값이면 「없음」이 아니라 **「결측」**으로 적는다(실황·초단기·단기 모두). `observedLabel` 은 기준시각이 없으면 빈 문자열(가짜 `" () 00:00 KST"` 없음). 이력 CSV의 풍속·돌풍 칸도 물리 범위 밖 값은 공란 + 「관측 불가」.
- **요약(`computeHistorySummary`)**: 행 1회 순회로 계산 — 총 시간 수(`count`)·결측 제외 유효(`ta|hm|ws` 중 하나라도 있는 행)·기온/습도 최소·최대·평균·시각, 최대 풍속·최대 돌풍(+돌풍시각·돌풍향), 유효 풍향(ws≥0.5·wd 있음)의 16방위 최다 빈도(`topDir`, 동률이면 `tie:true`·`idxs[]`·`북풍·남풍 (동률)`)와 그 반대인 `topDownwind`, 정온(ws<0.5) 비율 = 정온 / 풍속 유효(정온+유효 풍향) 비율. **강수는 `rn` 이 유한 수인 행만 유효(`count`)로 합산하고 `null`(결측)은 `missingCount` 로 따로 센다** — 유효 행이 0건이면 `observed:false`·`totalMm:null` 로 「강수 관측 불가」(0mm 와 구분). 풍향 결측(`ws>=0.5`·`wd null`)은 관측 불가로만 센다.
- **표 미리보기**: 최신순, 쪽당 `HISTORY_PAGE_SIZE = 100`행(8,700행도 DOM 100행만), 처음/이전/다음/마지막 페이지. 20년(17.5만행)도 표 DOM은 100행으로 유지한다.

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
- `PTY` 0 없음 · 1 비 · 2 비/눈 · 3 눈 · 4 소나기 · 5 빗방울 · 6 빗방울·눈날림 · 7 눈날림. 코드 누락·빈 값은 「결측」. `SKY` 1 맑음 · 3 구름많음 · 4 흐림.
- `RN1`·`PCP`의 `강수없음` → `없음`, `0` → `0 mm`, 숫자 → `n mm`, `1mm 미만` 같은 구간 문구는 그대로. 빈 값·`-9`·물리 범위 밖은 **결측(문구 공란, `mm:null`)**으로 「강수 없음」과 구분한다.

### 지역 전환 · 로딩 중 데이터 가드
- 요청 세대(`reqSeq`)와 현재 선택 지역(`S.regionId`)을 함께 검사해 **늦게 도착한 이전 지역 응답은 무시**한다. 응답의 `region.id`가 요청 지역과 다르면 표시하지 않는다.
- 다른 지역으로 전환하면 이전 지역 `S.data`를 즉시 비우고 로딩 표시로 바꾼다(이전 지역 데이터를 새 지역인 것처럼 보여주지 않음). 진행 중인 이전 지역 요청도 무효화한다.
- 로딩 중에는 다운로드 버튼을 비활성화하고 `download()`도 `false`를 돌려줘 **CSV/Excel 내려받기를 차단**한다. 현재 선택 지역과 다른 `S.data`도 내려받지 않는다.
- 같은 지역 새로고침 중에는 기존 데이터를 유지해 보여주되, 완료 전까지 다운로드는 잠근다.

### 기한 필터 (`filterForecast`) · 항목 필터 (`normalizeFields`)
- 예보 시각 키는 `YYYYMMDDHHMM`(KST 벽시계). 프리셋 `6/24/48`은 `기준시각 < 시각 ≤ 기준시각 + N시간`(기준시각은 `observedAt`의 초단기실황 발표시각).
- `custom`은 시작 키 ≤ 시각 ≤ 종료 키(양끝 포함). 시작이 종료보다 늦거나 범위 밖(과거 등)이면 0건으로 안내만 표시.
- 항목 키: `temp`(기온) · `feel`(체감온도 — 내보내기 열 `체감온도(°C)`+`체감온도적용` 2열) · `humidity` · `windSpeed` · `windDir`(도·16방위·영문 3열) · `downwind`(도·16방위 2열) · `precip`(강수형태·강수량·강수확률 3열) · `sky`(하늘상태 1열). 비어 있으면 전체로 해석한다(`normalizeFields`).

## 5. 다운로드 (브라우저에서 즉시 생성)

- **CSV** — `\uFEFF`(UTF-8 BOM) + CRLF. 쉼표·따옴표·줄바꿈은 `"`로 감싸고 `"`는 `""`. 기한 내 예보 행만, 선택 항목 열만 기록한다.
- **Excel(.xlsx)** — `js/kma-xlsx.js`가 OOXML(ZIP STORE + CRC32, `inlineStr`)로 생성. 외부 CDN·라이브러리 없음.
  - 시트 1 `실황·예보` — CSV와 같은 열 구성(고정 8열 + 선택 항목 열). 머리행 고정(틀 고정)·굵게·네이비 배경·열 너비(선택 열 수에 맞춰 조정).
  - 시트 2 `일별 최고최저` — 날짜·요일·최저기온·최고기온 (단기예보 일별 자료가 있을 때).
- 고정 8열: `구분, 지역, 시도, 격자nx, 격자ny, 실황발표시각(KST), 예보시각(KST)` + 선택 항목 14열(전체 선택 시) + `자료종류` + **신선도·출처 5열 `데이터출처, 예보발표시각(KST), 경과(분), 신선도, 불확실성안내`**. 전체 선택 시 27열:
  `구분, 지역, 시도, 격자nx, 격자ny, 실황발표시각(KST), 예보시각(KST), 기온(°C), 체감온도(°C), 체감온도적용, 상대습도(%), 풍향(도), 풍향(16방위), 풍향(영문), 풍하방향(도), 풍하방향(16방위), 풍속(m/s), 강수형태, 강수량(mm), 강수확률(%), 하늘상태, 자료종류, 데이터출처, 예보발표시각(KST), 경과(분), 신선도, 불확실성안내`.
- 뒤 5열: 실황 행은 `기상청 초단기실황(getUltraSrtNcst)` · 경과 분(실황 관측 경과) · 신선도(`최신`/`주의(3시간 이상 경과)`/`기준시각 미상`) · 불확실성 문구. 예보 행은 `기상청 초단기예보(getUltraSrtFcst)`/`기상청 단기예보(getVilageFcst)` · 예보 발표시각 · 발표 경과 분 · 신선도 · 불확실성 문구를 기록한다.
- 예: `CA 필수만`(기온·상대습도·풍속·풍향·풍하방향·강수) → 24열(체감 2열·하늘 1열 제외 + 5열), `기온·하늘상태만` → 15열.
- 파일명 예: `기상정보_부산_20261229_1100.csv`, `기상정보_대산_석유화학단지(서산)_20261229_1100.xlsx`.
- 실황+기한 내 예보가 한 파일에 들어간다(행 구분 `실황`/`예보`, 마지막 열 `초단기실황`/`초단기예보`/`단기예보`).

### 과거 장기 이력(ASOS) 내보내기
- **CSV** — `\uFEFF`(BOM) + CRLF, 전체 수집 행. 메모리를 줄이려 1,000행 묶음 문자열 조각(`historyCsvParts`)을 Blob에 바로 넘긴다(20년 17.5만행도 문자열 1개로 복제하지 않음). 15열:
  `관측시각(KST), 관측소, 기온(°C), 상대습도(%), 풍향(도), 풍향(16방위), 풍속(m/s), 풍하방향(도), 풍하방향(16방위), 돌풍 풍속(m/s), 돌풍 풍향(16방위), 돌풍 시각(KST), 강수량(mm), 현지기압(hPa), 풍향 상태`
  - 정온(무풍)·관측 불가 행은 `풍향(도)`·`풍하방향(도)` 공란, `풍향(16방위)`·`풍하방향(16방위)`·`풍향 상태`는 「정온(무풍)」/「관측 불가」(실시간과 동일 가드). 돌풍 방향은 돌풍속 ≥0.5 m/s이고 돌풍향이 유효할 때만 표기.
- **Excel(.xlsx)** — 시트 2개: `요약`(항목·값·비고 16항목+머리 1행) + `시간자료`(CSV와 같은 15열 전체 행). **한 파일 최대 30,000행**(`HISTORY_EXCEL_MAX_ROWS`, 약 3.4년분) — 초과 시 Excel 버튼을 비활성화하고 "CSV로 전체를 내려받으세요" 안내, `downloadHistory('xlsx')`도 `false` 차단. 브라우저에서 `js/kma-xlsx.js`로 즉시 생성.
- 파일명: `기상이력_<지역>_<시작YYYYMMDD>-<종료YYYYMMDD>.csv/.xlsx` (예: `기상이력_서울_20260101-20261229.csv`).

## 6. 운영 반영 시 필요한 것

- **Vercel 프로젝트(hse-hub1) → Settings → Environment Variables 에 `KMA_API_KEY` 등록**(Production·Preview). 값은 기상청 API허브 마이페이지 인증키(금고의 `KMA_API_KEY`).
  등록 전에는 화면에 "기상청 API 키가 아직 등록되지 않았습니다" 안내만 보이고 사이트는 그대로 동작한다.
- 새 서버리스 함수는 `api/kma-weather.js` **1개만** 추가(PR #71에서 비`_` 함수 10 → 11, Vercel Hobby 한도 12 안) — **이 PR은 새 `api/*.js` 파일 0** · `api/_ratelimit.js`에 `'kma-weather-history'` 규칙 1줄 추가.
- `data/kmaRegions.json`(약 72KB, 286곳) · `data/kmaAsosStations.json`(약 13KB, ASOS 96곳) · `js/kma-weather.js` · `js/kma-xlsx.js` · `css/kma-weather.css` 정적 자산 — `.vercelignore` 제외 대상 아님(런타임 필요).
- **기상청 API허브 활용신청**: 실시간 3종(`VilageFcstInfoService_2.0`) + 과거 이력 `지상관측 > 종관기상관측(ASOS) > 1.2 시간자료(기간 조회)`(`kma_sfctm3.php`) 사용 완료(0원) — `KMA_API_KEY` 하나로 모두 호출한다. 지점정보 `stn_inf.php`는 미신청(403)이라 관측소 목록은 현행 ASOS 96곳 정적 JSON을 쓴다.
- 기상청 API호출은 CDN 캐시 5분(`s-maxage=300`)을 타므로 같은 지역·같은 5분 안의 방문은 기상청 호출을 아낀다. 화면의 `새로고침` 은 `&refresh=1`을 붙여 캐시를 건너뛴다. 과거 이력은 끝난 과거 달만 `s-maxage=3600` 캐시하고, 오늘이 포함되면 `no-store`.
- `index.html`의 자산 버전 쿼리(`css/kma-weather.css?v=20261230-kw6`, `js/kma-weather.js?v=20261230-kw10`)를 올려 캐시를 갱신한다.

## 7. 테스트 · 검증

```bash
# 단위·핸들러 오프라인 테스트 (523항목, 외부 호출 0)
node tests/kma-weather.test.mjs        # 523/523 통과

# 실제 브라우저(Chromium) · 합성 응답 (322항목, 데스크톱 1440 · 모바일 390)
node tests/kma-weather.browser.mjs     # 322/322 통과

# 실제 브라우저 · 로컬 서버 → api/kma-weather.js → 실제 기상청 API (KMA_API_KEY 필요)
KMA_LIVE=1 node tests/kma-weather.browser.mjs   # 149/149 통과 (HTTP 200 · 실제 응답)
```

`tests/kma-weather.test.mjs` 검증 범위(20261229-2 보완 포함): **미래 관측·발표시각(ageMin<0 → unknown·future·stale·「관측시각 확인 불가(미래 시각)」)·now 재계산(캐시 17분/fresh 무시 → 14:30 기준 210분 stale)·CA stale/미래/unknown 가드("현재 바람은" 금지·마지막 관측 시각·현장 확인 경고)·예보 기간 날짜/시각 셀렉트 순수 함수(rangeDateOptions·rangeHourOptions·rangeKeyOf·splitRangeKey)·과거 이력 프리셋 날짜 동기화(histPresetRange)·ASOS 스키마 검증(unexpected_schema)·지점/정시/충돌 가드(otherStation·nonHourly·conflicts)·강수 null vs 0mm(강수 관측 불가)·최다 풍향 동률(북풍·남풍 (동률))·관측 개시일 트리밍(stationStart)**, 16방위·풍하방향, **정온(0 m/s)·풍속 결측/음수·풍향 -999° 이상치 → 「정온(무풍)」/「관측 불가」(카드·표·CA·CSV·XLSX)**, **엄격 수치 스키마(공백·boolean·null·undefined·객체·배열 → NaN/관측 불가) · 풍속 0~100 m/s 물리 범위(9999 m/s 차단) · 핸들러까지**, **신선도(freshness) 180분 경계·unsupported/unknown·출처·불확실성·내보내기 5열(stale 포함)**, 체감온도(겨울·여름·경계·미적용), KST 발표시각, 3종 응답 파싱, 병합 예보(중복 제거·24행 제한), **forecastAll 28행·24행 호환·정렬/중복·meta**, 지역 **286곳**·전 지역 격자 변환식 대조(요구 상세 거점 23곳 포함)·검색, 미설정/모르는 지역/405/OPTIONS/성공/이전 기준시각 재시도/인증 오류 30/HTTP 403/네트워크 오류/부분 실패/nx·ny 직접 조회, 정온·이상치·공백·boolean·9999 m/s 실황/예보 핸들러 응답, 신선도 핸들러 응답, 키 비노출, CSV BOM·이스케이프·행 수, XLSX 시트·ZIP/CRC32·OOXML, **기한 필터(6·24·48·전체·직접 지정·과거·역전·빈 범위)**, **항목 필터(8종·CA 필수만·normalizeFields)**, **필터 CSV·XLSX 열/행(27·24·18·15열)**.
`tests/kma-weather.browser.mjs` 검증 범위(20261229-2 보완 포함): **모드 탭 2개(실시간·예보 ↔ 과거 장기 이력) 전환·예보 기간 「최대 3일」 라벨·직접 지정 날짜/시각 셀렉트 4개(오늘~3일 날짜만·24시각)·변경 자동 반영·「예보 조회」 버튼+피드백/is-ok/is-err·과거 이력 탭 이동 버튼·지역 검색 「검색」 버튼·Enter·페이지 시계 고정(11:40)으로 경과 40분 fresh·stale 08:00→220분·now 재계산(15:10→250분·4시간 10분·CSV 경과 250)·미래 시각(13:00) 「관측시각 확인 불가(미래 시각)」·CA stale/미래 가드(데스크톱·모바일)·프리셋 날짜 입력 동기화(1년·30일·5년·7일)·관측 개시일 트리밍(가상 2026-12-25 → tm1=202612250000)·upstream_auth 즉시 중단(요청 3회: 성공 2+인증 1) 부분 결과 2개월 보존·중단 배너**, 하위 탭 전환(기존 계산기 유지), 지표 7종·CA 참고·일별·예보 28행, **실황 카드·예보 표 상단의 관측시각·경과 시간·출처·불확실성·stale 게이트(3시간 이상 경과 주의)**, **1차 시·도 19개 → 2차 구·군·산단 2단 선택(울산 남구 102,84 · 여수국가산단 73,67 · 산단 18곳 · 전체 286곳) · 검색 동기화 · 빠른 칩 · 세종 자동 선택**, **기한 프리셋(6·24·48·전체)·직접 지정(5행)·과거/역전 안내·CSV/XLSX 반영(27열)**, **항목 해제(체감·하늘)→표 8열·카드 6개·CSV/XLSX 24열 · CA 필수만 · 최소 1개 보호**, CSV/Excel 다운로드(BOM·헤더·행 수·신선도 5열·openpyxl 열림), 미설정/오류/재시도 안내, **정온·-999° 이상치·9999 m/s 화면/CA/표/CSV/XLSX 방향 오표시 금지**, **빠른 지역 전환(이전 지역 잔류 금지·늦은 응답 무시·로딩 중 다운로드 차단·같은 지역 새로고침 잠금)**, 상단 메뉴 `현장 실무 > 실무 도구 > 기상청 기상정보` 경로, 모바일 390px 가로 넘침 0·카드형 표·2단 선택·필터·다운로드, JS 오류 0.
스크린샷·다운로드 표본: `deliverables/kma-weather/` — `desktop-1440-kma-forecast-range.png`(직접 지정 날짜·시각 셀렉트+「예보 조회」+피드백), `sample-export-late-recomputed.csv`(15:10 재계산 경과 250), `sample-export-future-obs.csv`(미래 시각 가드), `desktop-1440-weather(.png/-panel.png/-filtered.png/-custom.png)`, `mobile-390-weather(.png/-panel.png/-custom.png)`, `sample-export.csv/.xlsx`, `sample-export-custom-5rows.csv/.xlsx`, `sample-export-fields-6.csv/.xlsx`, `sample-export-mobile-ulsan-ca.csv`, `sample-export-calm.csv/.xlsx`, `sample-export-bad-dir.csv`, `sample-export-stale.csv/.xlsx`, `sample-export-speed-9999.csv`.

# 과거 이력 실제 기상청 API 실측 (KMA_API_KEY 필요 · 0원) — 3개월 연속 청크
node tests/kma-weather-history.live.mjs        # 17/17 통과 (744+720+686=2,150행 · 1.7~2.9초/청크)
```

`tests/kma-weather.test.mjs` 추가 검증(과거 이력): **ASOS 관측소 96곳·286개 지역 최근접 매핑(거리·대표 매핑)**, **36방위 WD 변환·-9 결측 가드(기온 -9 보존)·정렬·중복 제거**, **mode=history 핸들러(성공·범위 필터·미래 보정·stn 직접·빈 결과·검증 오류 7종·미설정·403/result403/500/네트워크/파싱/타임아웃)·캐시·레이트리밋 규칙**, **이력 수집 계획(7일·30일·1·3·5·10·20년·직접 지정·청크 ≤744h·연결성·검증 오류)**, **이력 풍향 가드·요약 통계(기온·습도·최대풍속·돌풍·최다 풍향/풍하·정온 비율·강수 총량/일최대)·이력 CSV 15열/BOM/정온·관측 불가 가드/1,000행 묶음·이력 XLSX 2시트/30,000행 상한/파일명**.
`tests/kma-weather.browser.mjs` 추가 검증(과거 이력): **관측소 안내(서울 108·1.2km) · 1년(12개월) 12회 청크 순서·진행률 바/텍스트(`수집 중… N / 12개월 (N%)`)/취소 버튼 · 완료 후 요약 카드 10개 · 표 최신순 100행·페이지 이동 · CSV(8,703행·BOM·15열) · Excel(요약·시간자료 시트·openpyxl 8,703행×15열) · 지역 전환 시 결과 지움/수집 중단 · 취소 시 중단·부분 폐기 · 502 2회 후 재시도 성공 · 직접 지정 date(기본 1년전~오늘·역전 오류·2청크) · 5년 60청크 43,766행(Excel 비활성·30,000행 안내·CSV 가능) · 7일 1청크**, 모바일 390px **과거 이력 7일(요약 2열·표 카드형·CSV 다운로드)**.
스크린샷·표본 추가: `desktop-1440-history.png`, `desktop-1440-history-progress.png`, `mobile-390-history.png`, `sample-history-1y.csv/.xlsx`, `sample-history-mobile-7d.csv`.

## 8. 변경 파일

| 파일 | 내용 |
|---|---|
| `api/kma-weather.js` | `forecastAll`(전체 유효 예보, 24행 제한 없음) · `forecast` 앞 24행 호환 · `meta.forecastAllRows/forecastRange` · **정온/결측/이상치 풍향·풍속 → `windState`(ok·calm·unknown)·「정온(무풍)」/「관측 불가」·방향 null** · **`toStrictFiniteNumber` 엄격 수치 스키마 · 풍속 0~100 m/s 물리 범위 · `freshness`(180분 stale)·`dataSources`·`uncertainty` 응답** · **`mode=history` 추가(ASOS `kma_sfctm3.php` · 1회 최대 31일 검증·정규화·36방위 WD→도·-9 결측 가드·기온 -9 보존·`nearestAsos` 매핑·과거 범위 CDN 캐시 3600·10초 타임아웃·`upstream_*` 오류)** · `resolveRegion` 응답에 `asos` 추가 |
| `api/_ratelimit.js` | `'kma-weather-history'` 규칙 추가(분 90 · 일 3,000 · 실시간과 분리) |
| `data/kmaAsosStations.json` | **신규(이 PR)** — 기상청 관측 지점 정보(2026-12-29 조회) 현행 ASOS 96곳(번호·명칭·위경도·관측 시작일) |
| `data/kmaRegions.json` | 82곳 → **286곳**(전국 시·군·구·일반구 + 산업단지 18곳 · `category:"sandan"` · 별칭 보강 · 격자 변환식 대조) |
| `js/kma-weather.js` | 2단 상세지역 선택(시·도 → 구·군·산단)+검색, 기한 프리셋·직접 지정, 필요 데이터 항목 선택(지표 카드·표·CSV·Excel 연동), 설정 저장 · **정온/관측 불가 카드·표·CA·CSV·Excel 일관 표기 · 지역 전환 시 이전 데이터 제거·요청 세대 가드·로딩 중 다운로드 차단** · **`toStrictFiniteNumber`·풍속 0~100 m/s 차단 · 실황 카드/예보 표 상단 신선도·출처·불확실성 블록 · CSV/Excel 5열 추가** · **과거 장기 이력 UI·순수 함수(`buildHistoryPlan`·`computeHistorySummary`·`historyRowValues`·`historyCsvParts`·`buildHistoryXlsxSheets`·`historyFilenameOf`) · 1개월 청크 순차 수집·재시도·진행률·취소·지역 전환 중단·요약 카드 10개·100행 페이지 표·CSV/Excel(30,000행 상한)** · 과거 이력 안내 문구 갱신 |
| `css/kma-weather.css` | 4열 지역 선택 그리드, 기한·항목 필터 UI(세그먼트·날짜/시각 셀렉트·「예보 조회」 버튼·피드백·체크박스 칩·검색 버튼·모드 탭), 가변 열 그리드(`--kw-fc-cols`), 신선도 블록(`.kw-fresh`·`.kw-fc-fresh`), **과거 이력 영역(프리셋·date·진행률 바·요약 카드·100행 표·페이지네이션·모바일 카드형)**, 모바일 대응 |
| `index.html` | 자산 버전 쿼리 `css/kma-weather.css?v=20261230-kw6` · `js/kma-weather.js?v=20261230-kw10` |
| `tests/kma-weather.test.mjs` | 245 → **321(PR #71) + 과거 이력 89 = 461항목** → PR #74 보완 후 **491항목** → PR #74 R3 보완 후 **497항목** → **CA HOLD 잔여 보완 후 518항목 → R2 전량 제외 안내 보완 후 523항목**: 엄격 수치 스키마·풍속 물리 범위·신선도 180분·내보내기 5열 + ASOS 96곳·286곳 매핑, WD 36방위·결측/기온 -9 보존, mode=history 핸들러·오류·캐시·한도, 수집 계획·요약·CSV·XLSX·파일명 + 미래 시각/now 재계산/CA 가드·날짜시각 셀렉트·프리셋 동기화·ASOS 스키마/지점/정시/충돌 가드·강수 null·풍향 동률·개시일 트리밍 + **Retry-After 헤더(초 숫자·HTTP-date) 파싱·대기 초(헤더 60·상한 600·기본 3)·일반 503 구분·중간 not_configured/bad_request rows 보존 커버리지/CSV + 모두 rate_limit 결과 연속 한도 중단 분류·historyRetryRawSecOf(1200 비클램프)·600초 초과 중단 안내 문구·CSV/Excel 중단 사유 메타 + **GST_* 돌풍 공식 필드·stationMissing 지점 출처 누락·강수/PTY 결측 구분·observedLabel 빈 값·자료 품질 집계/텍스트/CSV·Excel 요약 줄·**전량 품질 제외 안내(rawCount 3·stationMissing 3) vs 빈 응답(rawCount 0) 구분** |
| `tests/kma-weather.browser.mjs` | 141 → **158(PR #71) + 과거 이력 54 = 254항목** → PR #74 보완 후 **299항목** → PR #74 R3 보완 후 **313항목** → **CA HOLD 잔여 보완 후 320항목 → R2 전량 제외 안내 보완 후 322항목**: 신선도 stale 게이트·9999 m/s 차단·27열 내보내기 + 1년 12청크 진행률·요약·표·CSV/Excel, 취소·지역 전환 중단·재시도·직접 지정·5년 Excel 상한·모바일 이력 + 모드 탭·날짜/시각 셀렉트·「예보 조회」·「검색」 버튼·now 재계산·미래 시각·CA stale 가드·프리셋 날짜 동기화·개시일 트리밍·upstream_auth 즉시 중단 + **Retry-After:60 헤더 표시·반복 upstream_rate_limit 2청크 중단(rows 보존·미시도)·일반 503 계속 조회·중간 configured:false/bad_request 8월 rows 보존+partial/CSV/Excel + rate_limited·코드 없는 429 연속 2청크 중단·rows 보존/CSV · Retry-After:1200 즉시 중단(600초 조기 재시도 없음)·partial/CSV/Excel 안내 + **자료 품질 배너·상태·CSV/Excel 요약 7줄 · 단일 청크 전패(502×3) 오류 안내 vs 200 빈 배열 자료 없음 안내 구분 · **전량 품질 제외(rawCount 3·stationMissing 3·rows 0) 안내(스텁 322/322)** |
| `tests/kma-weather-history.live.mjs` | **신규(이 PR)** — 실제 KMA_API_KEY로 3개월(744+720+686행) 연속 청크 실측 17항목 |
| `docs/kma-weather.md` | 이 문서 |
| `deliverables/kma-weather/*` | 스크린샷(`desktop-1440-history`·`-progress`·`mobile-390-history`)·이력 표본(`sample-history-1y.csv/.xlsx`, `sample-history-mobile-7d.csv`) 추가 |

## 9. 한계

- 기상청 공공데이터 **참고용**이다. 실제 대피·방재 판단은 관할 기상청 특보·지자체 지시와 현장 확인을 기준으로 한다(화면·문서에 명시).
- **실시간 예특보 API(초단기실황·초단기예보·단기예보)는 실시간~최대 3일 예보만** 제공한다. 과거 관측 이력은 아래 `과거 장기 이력 조회`(ASOS `kma_sfctm3.php`)로 조회한다.
- **과거 이력은 공식 종관관측소(ASOS) 지점 관측값**이다 — 5km 격자 평균이 아니고, 지역 대표 좌표와 **가장 가까운 관측소** 기준(인천 옹진군→인천 52km처럼 떨어진 경우 있음)이며, 산단·계곡·해안 국지풍과 다를 수 있다.
- **기상청 ASOS 기간 조회 API는 1회 최대 31일**이라 1년은 12회, 20년은 240회의 순차 호출이 필요하다. 청크 사이 250ms 간격 때문에 20년 전체는 KMA 응답 속도에 따라 수 분~수십 분이 걸린다(진행률 바·취소로 확인·중단 가능).
- 기상청 ASOS 응답이 간헐적으로 느리거나(간혹 10초 이상 지연·504) 실패할 수 있어 서버 10초 타임아웃 + 프런트 2회 재시도로 버틴다. 계속 실패하는 달은 결과 배너에 밝히고 나머지로 요약한다.
- **Excel(.xlsx)은 한 파일 30,000행 상한**(약 3.4년) — 그 이상은 CSV로 전체를 내려받는다. CSV·요약·표는 20년(약 17.5만행)까지 지원한다. 브라우저 메모리에 행 객체를 들고 있어 아주 오래된 기기에서 20년 조회는 느릴 수 있다.
- 전역 일일 호출 상한(`AI_GLOBAL_DAILY_CAP`, 기본 3,000)을 실시간·AI 호출과 함께 쓴다(20년 1회 = 240회).
- 기상특보(폭염·한파·화학사고 특보 등)는 현재 API허브 활용신청 승인 전이라 제공하지 않는다.
- 격자 1칸은 약 5km — 산단 경계·계곡·해안 인접 지역의 국지풍은 대표 격자 값과 다를 수 있다. 구·군·일반구 대표 격자는 청사 소재지·경계 중심 기준이다.
- 기상청 API허브 응답이 간헐적으로 느릴 때가 있어(수 초~10초) 6초 타임아웃·이전 기준시각 재시도·부분 응답으로 버틴다.
- 체감온도는 기상청 산출식을 적용한 계산값이며, 기상청이 발표하는 공식 체감온도 예보(생활기상지수)와 소수점 단위에서 다를 수 있다.

