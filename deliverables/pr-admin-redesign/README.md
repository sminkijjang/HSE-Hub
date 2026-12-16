# 관리자 모드 UI 개편 — 딥네이비 · 틸 (Draft PR)

「관리자모드도 현재디자인으로 변경이 필요해」 요청에 따라 `#adminModal`(관리자 모드 모달) 전체를 현재 포털의
딥네이비(`#0d2142`) · 틸(`#0b7a68`) · 흰 카드형 디자인 시스템으로 통일했습니다. 권한(`member_profiles` · `super_admin`) ·
저장(RPC) 로직은 손대지 않았습니다.

## 바뀐 것

| 항목 | 이전 | 이후 |
|---|---|---|
| 머리 | 평면 네이비 + ⚙️ 이모지 | 딥네이비→틸 그라데이션 + 단색 SVG 마크, 보조문 |
| 탭 | 밑줄 탭, `👥 회원·등급 관리` | 알약형 탭(활성=네이비), SVG 아이콘, 이모지 제거 |
| 저장 버튼 | 앰버→오렌지 그라데이션 | 틸 단일 강조색 기본 버튼 + 고스트 「기본값 복원」 |
| 설정 화면 | 유틸리티 클래스 나열, 들쭉날쭉한 여백 | 흰 카드 섹션 · 구분 바 · 일관된 입력/도움말 |
| 회원·등급 관리 | 이모지 범례 텍스트 | 6칸 요약 카드(전체·최고관리자·운영관리자·정회원·승인대기·이용정지) + 역할 배지(딥네이비/블루/틸/앰버/레드) |
| 모바일 | HSE AI 플로팅 버튼(z 70)이 모달(z 60)·저장 버튼을 덮음 | 모달 z 90으로 올려 플로팅 버튼이 가리지 않음, 하단 safe-area 여백 |
| 잠금·운영관리자 안내 | 넓은 카드에 좁은 내용 | 520px 인증 카드, 틸 포커스 입력·아이콘 |
| 접근성 | — | 탭 `role=tab`/`aria-selected`, 세그먼트 `aria-pressed`, 입력 `aria-label`, 포커스 링 |

변경 파일: `css/admin.css`(신규), `admin.js`, `index.html`, `css/components.css`(구 관리자 모달 블록 제거),
`tests/admin_ui_redesign_check.py`(신규), `tests/admin_ui_function_check.py`(신규).

## 실측 결과 (Playwright · Chromium headless shell)

- 화면: PC 1440×900 / 모바일 390×844 × (잠금, 레이아웃, 레이아웃 하단, 메뉴·탭, 콘텐츠·티커, AI 에이전트, 회원·등급 관리, 운영관리자 안내) = 14컷
- 데이터: Supabase 응답은 전부 로컬 mock(가짜 회원 8명, `@example.test`) — 실제 DB 읽기/쓰기 없음. 콘텐츠·티커 탭은 공개 `data/hseData.json` 제목만 표시.
- **이전**: 14/14 화면에서 문제 검출 — 전 화면 HSE AI 플로팅 버튼(z 70)이 관리자 모달(z 60) 위에 떠 있음(모바일 저장 버튼 가림). 참고로 PC 입력 글자는 11.5~14px(개편 후에도 PC는 13.5px 기준, 모바일만 16px).
- **이후**: 14/14 화면 문제 0 — 가로 넘침 0px(문서·모달·카드·본문), 모달 밖으로 나간 요소 0, 플로팅 버튼 겹침 0, 저장 바 화면 안, 탭 잘림 0, 모바일(≤767px) 입력 글자 16px 이상.
- 보조: 320px에서도 가로 넘침 0 (`admin-ui-function.json`).
- 기능 회귀 11/11 PASS — 잘못된 코드 오류·잠금 유지, 최고관리자 잠금 해제, 레이아웃 미리보기(`data-width=wide`), 메뉴 순서 변경, 티커 추가/삭제, 회원 4행·요약 카드, 등급 변경(운영관리자)·배지 갱신, 승인 방식 변경, 닫기 후 body 스크롤 복원, 페이지 오류 0, 320px 넘침 0.
- 기존 회귀: `tests/stage3_responsive.py` FAILS 0 · `tests/portal_ui_check.py` 정상(가로 넘침 0).

스크린샷은 이 폴더의 `before-*.png` / `after-*.png`, 측정값은 `admin-ui-before.json` / `admin-ui-after.json` / `admin-ui-function.json`.

## 재실행

```bash
python3 tests/admin_ui_redesign_check.py --out deliverables/pr-admin-redesign --tag after
python3 tests/admin_ui_function_check.py
python3 tests/stage3_responsive.py
python3 tests/portal_ui_check.py
```
