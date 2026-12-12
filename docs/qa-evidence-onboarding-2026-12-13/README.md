# 검증 증거 — 채용 시 교육 제1교시 시범 교안 (rev.4, 2026-12-13)

모든 파일은 2026-12-13 rev.4 시점의 실제 렌더·측정 결과입니다. 파일 목록·해시는 `MANIFEST.json`(168개).
기준 커밋: 최신 `main`(`19a4234`, PR #7) 위로 rebase한 `feat/edu-onboarding-pilot`.

## web/
Playwright(1440×900 `pc_*`, 390×844 `mobile_*`)로 15슬라이드 전부를 렌더한 화면.
`*_15_quiz_passed.png`는 정답 [1,1,1,3,2] 제출 후 합격 화면. `summary.json`은 슬라이드별 JS 오류·넘침·자막 잘림 측정값.

## meta/
- `pc_01_meta.png`, `mobile_01_meta.png` — 1장 하단 메타정보(작성자·검토자·버전·개정일·법령 시행일·출처)
- `pc_15_meta.png`, `mobile_15_meta.png` — 15장 하단 메타정보

## pptx/
`HSE-Hub_채용시교육_제1교시.pptx` — 사이트의 PPT 버튼이 만든 실제 파일(17장, 발표자 노트 17).

## pptx_render/
LibreOffice 26.2 + Noto Sans CJK KR 매핑으로 PDF 변환 후 140dpi로 뽑은 `p01`~`p17`.
17장 전부 육안 검수에 사용한 원본 이미지.

## regression/  (rev.3 신규)
공용 렌더러 변경이 다른 과정에 회귀를 만들지 않는지 확인한 결과.
- `{regular-worker_p8|cert-law1_p4|crane_p1|crane9_p9|pro-risk_p1}_s{장}_{종류}.png` — 웹 슬라이드 캡처
- `pptx_{과정}_p02/p14/p17.png` — 교시 구분(학습목표 4개)·사례·퀴즈 PPTX 렌더
- `summary-a.json`(regular-worker 8·cert-law1 4), `summary-b.json`(crane 1·pro-risk 1), `summary-c.json`(crane 9)
- 결과: JS 오류 0 · 가로 넘침 0 · PPTX 17장 · 말줄임표 0 · 경계 이탈 0 · 노트 누락 0

## audit/  (rev.3 신규)
`grep-audit.json` · `grep-audit.md` — 제1교시 JSON·SVG·PPTX·보고서 전수 grep.
옛 순서 표현 0건, 허용 밖 조문 인용 0건, 시행일·사고사례 출처 표기 수치.

## caption/
- `se320_before_clamp.png` — 320px 폭에서 이전 2줄 클램프 규칙을 재현한 화면(문장 끝이 잘림)
- `se320_after.png` — 같은 문장, 수정 후(3줄 전체 표시, 컨트롤과 겹치지 않음)
- `mobile_long_before_clamp.png` / `mobile_long_after.png` — 4줄 길이 문장을 넣은 강제 시험(수정 전 39px/79px 잘림, 수정 후 79px 전체 표시)
- `caption_measure.json` — 390px·1440px에서 슬라이드별 자막 높이·잘림 여부를 120회 측정한 원자료

## rev.4 추가분

- `audit/common_json_semantic_diff.json` — `origin/main` 대비 의미 단위 diff. 모듈 10개 중 9개 동일, 변경은 `courses.hire8.modules[0]` 1개.
- `regression/overflow_raw.json` — 6과정×15장×2뷰포트 = 180행의 `scrollWidth`/`clientWidth`/`innerWidth`/`overflowPx`. 넘침 0px.
- `caption/ai_label_{1440,390}_s{04,07,12}.png`, `caption/ai_caption_measure.json` — 실제 화면 캡션의 `(교육용 이미지 · AI 생성)` 표기·잘림 측정.
- `photo-candidates/` — 국내 공공사진 후보 12건 목록(`photo_candidates.json`)과 미리보기 3장. 원본 SHA-256은 JSON에 기록.
- `MANIFEST.json` — 위 폴더 전체 168개 파일의 크기·SHA-256.
- `audit/audit_grep.py`, `audit/semantic_diff.py` — 감사 스크립트. 저장소 루트 기준 상대경로로 동작하므로 그대로 재실행할 수 있습니다.
