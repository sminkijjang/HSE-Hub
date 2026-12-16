# 관리자 모드 아이폰 드래그·스크롤 잠김 수정 — 실측 결과

Draft PR: `fix/admin-modal-ios-scroll` (기준 `main` `32ebe1c`, PR #50 관리자 모드 개편 뒤)

## 증상
- 아이폰 실서버에서 `#adminModal` 「레이아웃」 탭을 위/아래로 드래그하면 `.adm-body` 가 거의 스크롤되지 않고 턱 막히며, 배경 화면이 손가락을 따라 들썩임(iOS Safari 배경 스크롤 충돌·rubber-band). (제보 영상 `attachments/2026-12-16/ScreenRecording_12-16-2026 15-55-43_1-32d0c39218d34ee5af31978f523ff8d4.mp4`)

## 수정
- **`admin.js`**
  - 모달을 열 때 현재 `window.scrollY` 를 저장하고 `document.body` 를 `position: fixed; top: -{scrollY}px; left: 0; right: 0; width: 100%; overflow: hidden` 으로 고정(iOS Safari 는 `overflow:hidden` 만으로 배경 터치 스크롤이 막히지 않음). 닫을 때 인라인 스타일을 지우고 `html { scroll-behavior: smooth }` 를 잠시 `auto` 로 두어 원래 `scrollY` 로 즉시 복원.
  - 모달 `touchmove` 가드: 스크롤 영역(`.adm-body`, `.adm-locked`, `.adm-restricted`) 안에서 시작한 터치는 그대로 통과, 머리·탭·저장 바·바깥 배경에서 시작한 드래그는 `preventDefault()`.
- **`css/admin.css`**
  - `.adm-body`: `flex: 1 1 0%; min-height: 0; max-height: none; touch-action: pan-y; -webkit-overflow-scrolling: touch; overscroll-behavior: contain;` — `max-height: min(64vh, 640px)`(모바일은 none) 및 1024px 이상 `max-height: min(64vh, 620px)` 제한 제거로 남는 높이를 끝까지 씀.
  - `.adm-card` 모바일(≤639px) 편집기 화면: `height: calc(100dvh - 16px)` 풀높이 시트(잠금·운영관리자 안내는 내용 높이 유지).
  - `.adm-head`, `.adm-tabs`, `.adm-foot` 에 `touch-action: none`(드래그해도 배경이 잡아당겨지지 않음, 탭 클릭은 터치 탭으로 정상 동작 확인), `#adminModal` 에 `overscroll-behavior: contain`.
  - `.adm-locked`, `.adm-restricted`: `flex: 1 1 auto; min-height: 0; touch-action: pan-y; -webkit-overflow-scrolling: touch; overscroll-behavior: contain;`.
- **`index.html`**: `css/admin.css`·`admin.js` 캐시 버전 `20261216-ha1` → `20261216-ha2`.

## 실측 (Playwright · Chromium headless shell, Supabase 로컬 mock)
### 1) `tests/admin_scroll_fix_check.py` (신규) — **26/26 PASS**
- 모바일 390×844 (`is_mobile`, `has_touch`, CDP `Input.dispatchTouchEvent` 실제 터치 드래그):
  - 배경을 `scrollY=520` 으로 내린 뒤 모달 열기 → `body` `position: fixed`, `top: -520px`, `left: 0px`, `width: 100%`, `overflow: hidden`, `window.scrollY=0`, `.adm-body` `touch-action: pan-y`.
  - `레이아웃` 탭: 손가락 위로 드래그 3회로 `scrollTop` 0 → 350 → 787 → 875(맨 아래), 아래로 드래그 3회로 875 → 535 → 189 → 0(맨 위) 왕복. `.adm-body` scrollHeight 1436 / clientHeight 561.
  - 머리·탭·저장 바·바깥 배경 드래그: `.adm-body` scrollTop 변화 0, `window.scrollY` 0 유지.
  - 탭 버튼 터치 탭으로 `메뉴·탭` 전환 → `레이아웃` 복귀 정상(`touch-action: none` 상태에서도 탭 클릭 동작).
  - `회원·등급 관리` 탭: 터치 드래그로 `scrollTop` 0 → 335 → 682 → 1027 → 1334(맨 아래), 다시 0(맨 위).
  - 닫기: `window.scrollY` 520 복원(오차 0), body 인라인 스타일 전부 초기화, 페이지 오류 0.
- 데스크톱 1440×900: 휠 스크롤 맨 위 ↔ 맨 아래 왕복, `.adm-body` 가용 높이 사용(≥ 55% 뷰포트, 실측 668px / 카드 868px), 저장 바 화면 안, 닫기 후 `scrollY` 복원.
### 2) `tests/admin_ui_redesign_check.py` — **14화면 / 문제 0**
- PC 1440×900·모바일 390×844 × 잠금·레이아웃·레이아웃 하단·메뉴·콘텐츠·AI 에이전트·회원·운영관리자 안내. 가로 넘침 0, 모달 밖 요소 0, 플로팅 버튼 겹침 0, 저장 바 화면 안, 입력 16px 이상.
### 3) `tests/admin_ui_function_check.py` — **11/11 PASS**
- 잘못된 코드 오류·잠금 유지, 최고관리자 해제, 레이아웃 미리보기, 메뉴 순서 변경, 티커 추가/삭제, 회원 목록·요약·등급 변경·승인 방식(mock), 닫기 후 `body.style.overflow === ''` 복원, 페이지 오류 0, 320px 넘침 0.

## 파일
- `admin-scroll-fix.json` — 터치/휠 스크롤 실측 원본 수치
- `after-m-01-layout-top.png` ~ `after-m-06-closed-restored.png` — 모바일 390×844 (레이아웃 위/아래/복귀, 회원 위/스크롤, 닫기 후 복원)
- `after-pc-01-layout-top.png`, `after-pc-02-layout-bottom.png` — PC 1440×900
- `admin-ui-after.json`, `after-m-*.png`, `after-pc-*.png` — 관리자 UI 개편 회귀(14화면)
- `admin-ui-function.json` — 기능 회귀
- 재실행:
  ```
  python3 tests/admin_scroll_fix_check.py --out deliverables/pr-admin-scroll-fix --tag after
  python3 tests/admin_ui_redesign_check.py --out deliverables/pr-admin-scroll-fix --tag after
  python3 tests/admin_ui_function_check.py
  ```

## 검증 한계
- iOS Safari 실기기 rubber-band 는 headless Chromium 으로 재현할 수 없어, iOS 에서 문제를 일으키던 배경 스크롤(`body` position:fixed 잠금)·비스크롤 영역 `touch-action`/`touchmove` 가드·모바일 풀높이 시트·`max-height` 제한 제거를 터치 이벤트 실측으로 확인했다. Preview 실기기(아이폰 Safari)에서 최종 확인이 필요하다.
