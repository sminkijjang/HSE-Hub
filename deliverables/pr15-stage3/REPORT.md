# 3단계 전체 통합 개편 — 검증 보고 (PR #15)

- 기준: `main c4a3925` · 작업 브랜치 `feat/design-stage3-unified`
- 백업: `backup/pre-design-stage3-c4a3925`, `backup/design-s3-step1-auth-ia`, `backup/design-s3-step2-unified-ui`
- 병합·Production 배포: **하지 않음**(Song 승인 전)

## 1. 무엇을 바꿨나

### 1단계 — 로그인 분리 + 4대 축 IA + 작업공간 클릭
| 항목 | 내용 |
|---|---|
| 공통 로그인 | `js/auth.js` 신설. index·edu·risk·jsa 어디서 [로그인]을 눌러도 그 자리에서 모달. 로그인 후 게시판으로 튕기지 않고 보던 페이지·탭 유지. 카카오·매직링크는 떠나기 전 주소로 복귀 |
| 계정 메뉴 | 이름·등급 배지(정회원/관리자/승인대기/이용정지) + 내 작업공간·API 키 설정·내 글·게시판·관리자·로그아웃 |
| 게시판 호환 | `board.js`는 글·댓글·권한만 유지, 인증은 위임. Supabase 클라이언트 페이지당 1개 공유 |
| 4대 축 | 오늘의 HSE / 법령·물질 / 현장 실무 / 커뮤니티·관리. PC 드롭다운, 모바일 4칸 축 바+시트, 햄버거 전체 메뉴 |
| 작업공간 | 시행 예정 행 → 일정 상세 모달, 숫자 카드 4개 → 실제 이동, 내 글 버튼, 플로팅 '뒤로' 숨김 |
| 숫자 기준 | 히어로 4칸 위 '최근 7일 기준 · 전체 114건 중 32건' 라벨, 7일/30일/전체 전환, 칸마다 '전체 N건' 병기 |

### 2단계 — 전 페이지·전 탭 디자인 통일
- `css/unified.css` 한 벌: 헤더·4대 축·히어로·카드·표·배지·버튼·입력·여백·색(딥틸 `#0B7A68` / 슬레이트 `#0F172A`).
- `index.html`은 기존 mx 디자인을 유지하면서 헤더만 공통 컴포넌트로 교체(티커·3열 아이콘 바 제거).
- `edu.html`·`risk.html`·`jsa.html`: 같은 헤더 + 같은 히어로(딥틸 그라데이션·칩·리드·스탯) + 같은 본문 여백.
- 모바일 입력창 16px(iOS 자동 확대 방지), 하단 `env(safe-area-inset-bottom)` 반영, 하위 페이지 '뒤로'는 스크롤 후에만 표시.

## 2. 실측 결과 (로컬 Playwright · chrome-headless-shell)

| 테스트 | 범위 | 결과 |
|---|---|---|
| `tests/stage3_smoke.py` | 로그인 4페이지·4대 축·작업공간·계정 메뉴 | **35/35 통과** |
| `tests/stage3_responsive.py` | 10폭(320·360·375·390·412·430·768·1024·1280·1440) × 4페이지, 로그인 상태 포함 | **실패 0** (가로 넘침 0px, 헤더 요소 화면 밖/겹침 0) |
| `tests/stage3_tabs.py` | 첫 화면 9개 화면(8탭+작업공간) × 4폭 + 하위 3페이지 × 4폭 | **이슈 0** (넘침·잘림·JS 오류 0) |
| `tests/ws_click_audit.py` | 작업공간 클릭 요소 전수 | **15/15 반응** (수정 전 6건 무반응) |
| `tests/jsa-pdf.test.mjs` | JSA PDF·인쇄·Excel 회귀 | **170/170 통과** |
| `tests/jsa-ai-budget.test.mjs` | JSA AI 예산·프레임 | **20/20 통과** |
| `tests/jsa-upgrade-budget.test.mjs` | Upgrade AI 폴백 | **10/10 통과** |
| `tests/edu-reveal.test.js` | 교육 자막·순차 등장 | **22/22 통과** |
| `tests/portal_ui_check.py` | 포털 320~1440 넘침·콘솔 | 넘침 0 |

증거 파일: `stage3-smoke.json`, `responsive.json`, `tabs.json`, `shots/`(탭·페이지·헤더·시트·계정 메뉴 스크린샷).

## 3. 남은 일 / 유의
- `tests/pr14_step8_check.py`·`pr14_step9_check.py`는 제거된 3열 아이콘 바(`#mxIconBar`)를 대상으로 한 2단계 단계별 스크립트라 지금은 돌지 않는다(3단계 `stage3_*`가 대체).
- 데스크톱의 표 필터·문서 헤더 입력은 정보 밀도 때문에 13~14px 유지(모바일은 16px).
- Vercel Preview 확인·Draft PR 갱신 후 Song 최종 승인 대기.
