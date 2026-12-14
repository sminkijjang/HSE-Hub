# PR — 작업공간 개인 모드(내 작업실) Preview 시안 + 제보 3건

- 브랜치: `feat/workspace-personal-mode` (기준 `main` `ef25650`)
- 백업 브랜치: `backup/pre-workspace-personal-mode` (같은 커밋에서 생성·푸시)
- 성격: **Draft PR · Preview 시안** — `main` 병합·Production 배포 없음(Song 승인 전)

## 1. 개인 모드(내 작업실) 전환

포털 헤더에서 `[작업공간]`을 누르거나 `#workspace`로 들어오면 포털 화면과 분리된 개인 모드가 열린다.

| 영역 | 포털 모드 | 개인 모드 |
|---|---|---|
| 상단 좌측 | 브랜드 + 4대 축 메뉴 | `← 포털로` + `내 작업실` 제목 |
| 중앙 | 4대 축 드롭다운 | `내 작업실 · 내 JSA · 교육·수료증 · 저장함 · 내 글` (모바일은 아래 줄 한 줄 스크롤) |
| 우측 | 검색·화면전환·계정·전체메뉴 | **계정 배지 그대로** |
| 모바일 축 바·통합검색·히어로 | 보임 | 모두 숨김 |

- 구현: `index.html`(마크업) · `css/unified.css`(10장 개인 모드) · `js/workspace.js`(신규)
- 정회원 판정은 기존 `HU.wsAllowed()`(board.js `HB.session/role`)를 그대로 쓴다. **권한 우회 없음.**
- 비로그인·정회원 미만은 기존 `#workspaceGate` 안내가 그대로 뜨고, 게이트에 **「개인 모드 화면 미리보기(샘플)」** 버튼만 추가했다.
  이 미리보기는 실제 기록을 읽지 않는 정적 안내(샘플)이며, 실제 JSA·교육·내 글 데이터는 열지 않는다.

### 탭 5종이 읽는 실제 데이터

| 탭 | 데이터 출처 | 동작 |
|---|---|---|
| ① 내 작업실 | `hse.jsa.docs.v1`·`hse.jsa.cache.v1`, `hse.jsa` 계정 문서, `hsehub.edu.v2`+`data/edu/catalog.json`, `hsehub.risk.v1`+`data/risk/catalog-risk.json`, `hsehub.recentWorks.v1` | 이어서 하기 3장 → `jsa.html?from=workspace&doc=`·`edu.html#/course/`·`risk.html#/module/`, D-Day 일정(HU 실데이터), 바로가기 |
| ② 내 JSA | localStorage 2키 + 내 계정 `jsa_documents` | 열어 수정 / PDF 재출력 / 새 JSA · 이력 없으면 빈 상태 안내 |
| ③ 교육·수료증 | `hsehub.edu.v2` + 카탈로그 + 발급 수료증 | 진행률(교시·%) · 이어 듣기 · 수료증 발급/재인쇄 |
| ④ 저장함 | `hsehub.ws.saved.v1`, `hsehub.ws.chem.v1` | ★ 담기/빼기, 최근 본 화학물질(포털 MSDS 카드 열람 시 자동 기록) |
| ⑤ 내 글 | `hse_posts_public` where `is_mine=true` | 클릭 → 게시판 그 글 |

- ★ 북마크: 브리핑·사고 **상세 모달 하단** `★ 저장함`(모달 머리글은 고정 헤더에 가려질 수 있어 하단에 둠),
  법령 탭 검색창 옆 `★`(그 검색어를 저장), 화학물질은 최근 목록에서 `★ 담기`.
- 하위 페이지 복귀: `jsa/edu/risk.html?from=workspace` 로 들어오면 본문 위에 `← 내 작업실` 줄(`#uhWsEntry`)이 생긴다(`js/shell.js`).
- JSA 딥링크: `jsa.html?from=workspace&doc=<id>[&pdf=1]` — 문서를 바로 열거나 PDF를 다시 만든다(`window.JSAW`).

## 2. 함께 고친 제보 3건

1. **메뉴 축 이동(IMG_9768)** — `안전계산기`·`PSM·화관법 점검`을 `법령·물질` → `현장 실무`로 이동.
   PC 드롭다운·모바일 축 시트·전체 메뉴(≡) 드로어 3곳 모두, index·edu·risk·jsa 4페이지 모두 동일. `js/nav.js`의 축 강조 매핑도 수정.
2. **모바일 전체 메뉴에서 `< 뒤로`가 안내 문구를 가림(IMG_9765)** — `hb-menu-open` 동안 `#hbBackBar` 숨김(`js/shell.js`의 `syncFloatBack`).
   실측: 드로어 열기 전 `hidden=false` → 열림 `hidden=true` → 닫힘 `hidden=false`.
3. **하위 페이지 브랜드명(IMG_9764)** — `edu/risk/jsa` 정적 기본값을 `K-HSE Insight Hub`로 통일하고,
   관리자 설정값(`site_settings.site.title`)이 있으면 그것으로 덮어쓰는 `js/brand.js`를 추가(캐시 → 서버 순).
   첫 화면 기본값 폴백도 `HSE Insight Hub` → `K-HSE Insight Hub`로 맞췄다.

## 3. 검증 (로컬 정적 서버 + Playwright, 실계정 미사용)

- `390×844`·`1440×900`·`320×700`: 가로 넘침 **0px**, JS 콘솔 오류 **0건**(`/api/live-news` 404는 로컬 스텁 미구현으로 기존과 동일).
- 개인 모드에서 포털 요소 노출 여부: nav/축 바/검색/화면전환/전체메뉴/브랜드/히어로 모두 `hidden` 확인.
- 탭 5종 전환 · 패널 표시 · `← 포털로` 복귀(`data-portal-view=portal`) 확인.
- 딥링크: JSA 문서 열기(폼 값 `HSE-JSA-2026-001` 채워짐) · `edu#/course/hyperbaric` · `risk#/module/A-02` 모두 정상, 오류 0.
- ★ 저장: 상세 모달에서 클릭 → `hsehub.ws.saved.v1` 3건, `aria-pressed=true`.
- 회귀 테스트: `tests/jsa-pdf.test.mjs` **170/170 통과**, `jsa-ai-budget`·`jsa-upgrade-budget`·`edu-reveal`·`security_hotfix_test` 통과.
  (`risk_sql_test.mjs`는 `@electric-sql/pglite` 미설치로 실행 불가 — 이 PR은 SQL을 건드리지 않음)

검증 스크립트: `tests/ws_mode_check.py`, `tests/ws_fix_check.py`, `tests/ws_final_shots.py`, `tests/ws_seed.js`

## 4. 대표 스크린샷

- `ws-mobile-390.png` — 모바일 개인 모드 「내 작업실」
- `ws-mobile-tabs-390.png` — 모바일 탭 전환(「저장함」)
- `ws-desktop-1440.png` — PC 개인 모드
- `_raw/` — 위 3건 수정 전후 증빙(축 메뉴·드로어·하위 페이지·게이트 샘플·320px)과 실측 JSON

> 스크린샷의 JSA·교육 기록은 **검증용 샘플**(`tests/ws_seed.js`)이며 실제 계정 데이터가 아니다. 계정 표시도 `테스트`로 대체했다.
