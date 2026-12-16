# 실시간 뉴스 매체 기준 (api/live-news.js)

「뉴스 가지고 올 때 광고 적은 걸로 가져와 달라」는 요청에 따라, 실시간 뉴스·사고 조회가
**공식 기관 보도자료와 광고가 적은 주요 언론사를 먼저** 보여 주고 **블로그·카페·포털 재배포는 빼도록** 정한 기준입니다.
화면(브리핑 카드·최근 사고 카드)은 이 API 응답을 그대로 쓰고, 같은 날짜 안에서는 `sourceScore` 순으로 놓습니다.

## 1. 매체 등급 (`SOURCE_TIERS`)

| 등급 | 점수 | 매체 |
|---|---|---|
| `official` 공식 자료 | 100 | 정책브리핑(korea.kr) · 고용노동부 · 환경부 · 한국산업안전보건공단 · 법제처 · 소방청 · 국토교통부 · 산업통상자원부 · 질병관리청 · OSHA · EPA |
| `major` 주요 언론사 | 70 | 연합뉴스 · KBS · MBC · SBS · YTN · 한겨레 · 경향신문 · 한국경제 · 매일경제 · 서울경제 · 조선일보 · 중앙일보 · 동아일보 · 한국일보 · 세계일보 · 국민일보 · 뉴시스 · 뉴스1 · 오마이뉴스 · 프레시안 · 국제신문 · 부산일보 |
| `specialist` 전문지 | 55 | 안전저널 · 매일노동뉴스 · 녹색경제신문 |
| `other` 기타 매체 | 25 | 등급표에 없는 매체(버리지 않고 공식·주요 매체 아래에 둠) |

- 매체는 **기사 링크의 도메인**으로 판별합니다. Google 뉴스 RSS 는 `<source url="https://www.yna.co.kr">연합뉴스</source>` 의
  `url` 을 실제 발행처로 씁니다(링크 자체는 `news.google.com` 이기 때문).
- 하위 도메인은 상위 매체로 봅니다(`biz.chosun.com` → 조선일보, `imnews.imbc.com` → MBC, `mobile.newsis.com` → 뉴시스).
- 표시 이름은 등급표의 이름을 우선 씁니다(같은 기사라도 `Google 뉴스`·URL 대신 `연합뉴스` 로 보이게).

## 2. 제외 매체 (`BLOCKED_DOMAINS`)

기사 원문이 아니거나 광고·팝업 위주로 재배포되는 곳은 **결과에서 아예 뺍니다.**

- 블로그·카페: `blog.naver.com`, `blog.daum.net`, `tistory.com`, `brunch.co.kr`, `velog.io`, `medium.com`, `cafe.naver.com`, `cafe.daum.net`
- 포털 재배포: `news.naver.com`, `news.daum.net`, `v.daum.net`, `news.nate.com`, `news.zum.com`, `msn.com`, `news.google.com`
- 동영상·해외 재배포: `youtube.com`, `youtu.be`, `vietnam.vn`
- 제목에 광고성 문구(무료 상담·최저가·분양 문의 등)가 있으면 매체와 무관하게 뺍니다(`AD_TITLE`).
- 정부 누리집의 메뉴·기관 소개·채용 공고 페이지는 보도자료가 아니므로 뺍니다(`SITE_PAGE_TITLE`).
  예: `고용노동부 부산지방고용노동청`, `Untitled`, `문서뷰어`

## 3. 정렬

1. 날짜(한국 시간) 최신순 — 화면의 기존 기준을 유지합니다.
2. 같은 날짜 안에서는 `sourceScore` 높은 순(공식 → 주요 → 전문지 → 기타).
3. 같은 점수면 발행 시각 최신순.

응답에는 이 판단 근거를 `sourceTier`(등급) · `sourceScore`(점수) · `sourceDomain`(도메인)으로 함께 싣습니다.
기존 필드(`id`·`date`·`title`·`summary`·`source.label`·`source.url`·`url`·`sourceName`·`sourceUrl`·`feed`·`isLive`)는 그대로입니다.

## 4. 같은 사건 병합

- 제목이 사실상 같은 기사(단어 겹침 45% 이상 또는 바이그램 유사도 45% 이상)는 **한 건으로 합칩니다.**
- 대표 원문은 **등급이 가장 높은 매체**의 링크입니다. 주요 언론사 기사가 3일 전, 알 수 없는 매체 기사가 1일 전이어도
  대표는 주요 언론사 기사입니다(광고 적은 원문으로 보내기 위해).
- 합쳐진 다른 매체는 `alsoReportedBy`(최대 5곳)에 이름만 남기고, 화면 출처 옆에 `· 외 N곳` 으로 표시합니다.

## 5. 피드

| id | 종류 | 내용 |
|---|---|---|
| `kr-official` | 브리핑 | `site:moel.go.kr OR site:me.go.kr OR site:kosha.or.kr OR site:nfa.go.kr` Google 뉴스 (제목에 HSE 주제어가 있어야 인정) |
| `kr-safety-law` · `kr-env-law` · `kr-psm` · `kr-fire-hazmat` | 브리핑 | Google 뉴스 검색 |
| `global-osha-epa` | 브리핑 | Google 뉴스(영문) |
| `kr-accident-news` | 사고 | Google 뉴스(7일) |
| `yna-society` · `newsis-society` | 사고 | 연합뉴스·뉴시스 사회 RSS |

- Google 뉴스는 같은 IP에서 한꺼번에 여러 번 부르면 429를 주므로, 시작 시점을 조금씩 어긋나게 하고 429면 0.5초 뒤 한 번 재시도합니다.
- 한 피드가 목록을 독차지하지 않도록 **채택 기사 기준 피드당 12건** 상한을 둡니다(중복으로 걸러진 후보는 세지 않음).
- 피드를 추가할 때: `FEEDS` 에 넣고, 공식·주요 매체면 `SOURCE_TIERS` 에 도메인과 표시 이름을 함께 넣습니다.
  `debug=1`(관리자 키 필요)로 `sources[].sample` 을 보면 실제 발행처 도메인이 어떻게 잡히는지 확인할 수 있습니다.

## 6. 테스트

```bash
node tests/live-news-clean-sources.test.mjs     # 43항목
```

`tests/fixtures/live-news/` 에 실제로 받아 둔 RSS 표본(구글 뉴스·연합뉴스·고용노동부 site: 검색)과
중복·저품질 매체 시험용 표본을 두고, 네트워크 없이 핸들러를 돌립니다. 표본의 날짜는 실행 시각 기준으로 함께 밀어
언제 돌려도 14일 창 안에 들어오게 했습니다. 확인 항목: 응답 스키마 유지 · 같은 날짜 안 공식/주요 매체 우선 ·
블로그·카페·재배포 제외 · 정부 누리집 안내 페이지 제외 · 같은 사건 병합 시 대표 원문이 주요 언론사 ·
`alsoReportedBy` 기록 · 표본에 없는 기사 0건(환각 방지).
