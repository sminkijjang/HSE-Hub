# 검증 증거 — 채용 시 교육 제1교시 시범 교안 (rev.7, 2026-12-13)

이 폴더의 파일은 모두 2026-12-13 rev.7 시점의 실제 렌더·측정 결과입니다. rev.7은 4·7·12장을 사실적 사진 3장(AI 생성 WebP, 16:9)으로 바꾸고, 캡션 표기를 `(교육용 이미지 · AI 생성)`으로 되돌리며, 회전체 주변 "맨손" 표현을 없앴습니다. 손 든 자세·초록 표시등·니트 장갑 문구를 고친 뒤 웹·PPTX 렌더와 전수 감사를 다시 뽑았습니다. 파일 수·크기·SHA-256은 `MANIFEST.json`에 있습니다(`MANIFEST.json` 자신은 목록에서 제외).
기준 커밋: rev.7 커밋(최신 `main` `19a4234` 위로 rebase한 `feat/edu-onboarding-pilot`). 코드·데이터 커밋 해시는 보고서 §5.2에 있습니다.

## web/
Playwright(1440×900 `pc_*`, 390×844 `mobile_*`)로 15슬라이드 전부를 렌더한 화면.
`*_15_quiz_passed.png`는 정답 [1,1,1,3,2] 제출 후 합격 화면. `summary.json`은 슬라이드별 JS 오류·가로/세로 넘침·캡션 잘림·메타 박스 측정값.

## meta/
- `pc_01_meta.png`, `mobile_01_meta.png` — 1장 하단 메타정보(작성자·검토자·버전·개정일·법령 시행일·출처·이미지)
- `pc_15_meta.png`, `mobile_15_meta.png` — 15장 하단 메타정보

## pptx/
`HSE-Hub_채용시교육_제1교시.pptx` — 사이트의 PPT 버튼이 만든 실제 파일(17장, 발표자 노트 17).
`pptx_probe.json` — 슬라이드·노트 수, 말줄임표, 경계 이탈, 텍스트 상자 필요 높이, 삽입 이미지의 픽셀 크기·종횡비.

## pptx_render/
LibreOffice 26.2 + Noto Sans CJK KR 매핑으로 PDF 변환 후 110dpi로 뽑은 `p01`~`p17`. 17장 전부 육안 검수에 사용한 원본 이미지(rev.7 재생성).

## regression/
공용 렌더러 변경이 다른 과정에 회귀를 만들지 않는지 확인한 결과.
- `{course}_p{lesson}_s{장}_{종류}.png` — 웹 슬라이드 캡처(rev.3 캡처 유지, 웹 CSS는 rev.5에서 바뀌지 않음)
- `pptx_*_p01/p02/p14/p17.png`(crane9은 p13 포함) — rev.5에서 다시 만든 PPTX의 해당 페이지 렌더
- `pptx-probe-rev5.json` — 5개 교시 PPTX 구조·이미지 비율 검사(rev.5 신규)
- `overflow_raw.json` — 6과정×15장×2뷰포트 180행. 가로 넘침·세로 넘침·글자 잘림·요소 겹침 원자료
- `summary-a.json`(regular-worker 8·cert-law1 4), `summary-b.json`(crane 1·pro-risk 1), `summary-c.json`(crane 9) — rev.3 측정 기록

## audit/
감사 스크립트와 결과. 모두 저장소 루트에서 그대로 재실행할 수 있습니다.
- `semantic_diff.py` → `common_json_semantic_diff.json` — `origin/main` 대비 `HEAD`의 의미 단위 diff. 변경 모듈 1개, 슬라이드별 `changed_fields`.
- `audit_grep.py` → `grep-audit.json`·`.md` — 검사 범위·제외 범위 명시, 옛 표현·허용 밖 조문·자리표시자·캡션 표기.
- `layout_probe.py` → `regression/overflow_raw.json` — 가로/세로/글자 잘림/겹침 실측.
- `web_shots.py` → `web/`·`meta/`·`caption/diagram_*` — 웹 캡처와 캡션 측정.
- `pptx_probe.py` → `pptx/` — 시범 교안 PPTX 생성·검사.
- `regression_pptx_probe.py` → `regression/pptx-probe-rev5.json` — 5개 교시 PPTX 재생성·검사·렌더.
- `make_manifest.py` → `MANIFEST.json`.

## caption/
- `diagram_label_{pc|mobile}_s{04|07|12}.png` — 사진이 들어간 4·7·12장의 이미지 영역 캡처(rev.7 갱신)
- `diagram_caption_measure.json` — 그 장들의 캡션 문구·높이·잘림 측정값(rev.7 갱신)
- `se320_before_clamp.png` / `se320_after.png` — 320px 폭 자막 2줄 클램프 결함과 수정 후 화면
- `mobile_long_before_clamp.png` / `mobile_long_after.png` — 4줄 문장 강제 시험(수정 전 39px/79px 잘림, 수정 후 전체 표시)
- `caption_measure.json` — 390px·1440px 슬라이드별 자막 높이·잘림 120회 측정 원자료
- rev.6에서 교체 전(AI 사진) 화면 캡처 6장(`before_ai_*`)을 제거했습니다 — AI 이미지가 저장소 병합 대상에 남지 않게 하기 위함입니다.

## photo-candidates/
국내 공공사진 후보 12건의 기계 판독 목록(`photo_candidates.json`). rev.5에서 해상도(실측/표기/미측정)와 장면·부적합 사유를 실측 기준으로 정정했습니다. 후보는 사용하지 않았습니다.
rev.6에서 미리보기 3장(`ebs_*.jpg`, `hanmi_factory_*.jpg`)을 제거했습니다 — 미채택 제3자 사진이 저장소 병합 대상에 남지 않게 하기 위함이며, 목록의 `preview_removed`에 옛 파일명을 기록했습니다.
