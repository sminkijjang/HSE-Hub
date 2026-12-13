# 검증 증거 — 채용 시 교육 제1교시 시범 교안 (rev.9, 2026-12-13)

이 폴더의 파일은 2026-12-13 rev.9 시점의 렌더·측정 결과입니다. rev.9는 **4장 TBM 사진 속 안전보건표지 그림을 시행규칙 별표 6 도안으로 교정**했습니다(사용자 지적: `출입금지` 표지가 법정 도안과 다름).
- **101 출입금지**: 안쪽 그림이 걷는 사람(102 보행금지 도안)이었음 → 별표 6 101 도안의 **위로 향하는 검은 화살표**로 교체
- **305 안전모 착용**: 도안에 없는 **턱끈 밴드**가 있었음 → 별표 6 305 도안(파란 원·흰 안전모·턱끈 없는 머리 윤곽)으로 교체
- 4장 문구·나레이션을 그 내용으로 고치고, 표지 감사에 **그림 모양 검사 2종**(101 화살표 비율, 305 도안 IoU)을 신설했습니다(`audit/sign-audit.json`, `signs/statutory_*.png`).
- 이전 rev.8 항목(작성자 개인정보 제거 — `audit/author-grep.json`, 적중 0건)은 그대로 유효합니다.
파일 수·크기·SHA-256은 `MANIFEST.json`에 있습니다(`MANIFEST.json` 자신은 목록에서 제외).

**측정 수단의 한계(먼저 읽으세요)**
- 웹 캡처·레이아웃·자막 측정은 **Playwright Chromium 헤드리스**이고 뷰포트는 1440×900·390×844·320×568 **에뮬레이션**입니다. 실제 아이폰(Safari/WebKit)·실기기 렌더는 확인하지 않았습니다.
- PPTX는 사이트의 PptxGenJS가 만든 파일을 **LibreOffice 26.2**로 PDF 변환해 렌더했습니다. Microsoft PowerPoint·Keynote로 열어 본 결과가 아닙니다.
- 감사 스크립트에는 이 작업 환경의 절대 경로(정적 서버, Chromium, LibreOffice)가 들어 있어 **저장소만 받아서는 그대로 재실행되지 않습니다**(보고서 §12, 미디어 기록 §7).

## web/
Playwright Chromium(1440×900 `pc_*`, 390×844 `mobile_*`)로 15슬라이드를 모두 렌더한 화면(rev.9 재캡처).
`*_15_quiz_passed.png`는 정답 [1,1,1,3,2] 제출 후 합격 화면. `summary.json`은 슬라이드별 JS·콘솔 오류, 가로·세로 넘침, 사진 캡션 잘림, 메타 박스 존재와 `meta_clip`(요소 크기·내부 스크롤) 측정값입니다.

## meta/
1장·15장 하단 메타정보를 **요소 영역만 잘라** 담은 캡처입니다(여백 6px 포함, 8행 전체). `pc_01_meta.png`·`mobile_01_meta.png`·`pc_15_meta.png`·`mobile_15_meta.png`.
작성자 `HSE-Hub 교육팀`, 검토자 `미지정`, 버전 `v0.9 시범 rev.8`, 이미지 `AI 생성 3장 — 피클 약관 §6 사용 가능 · 상업 재배포는 별도 확인`이 보입니다. `web/summary.json`의 `meta_clip`에 요소·내부 스크롤 크기가 같습니다(내부 넘침 0).

## signs/  (rev.8 신규 · rev.9 갱신)
표지 대조용 확대 캡처, 별표 6 도안, 수정 전후 화면입니다. 좌표·배율·해시는 `sign_crops.json`에 있고, 같은 폴더의 `audit/sign_crops.py`로 다시 만들 수 있습니다.
- **`statutory_page1.png`·`statutory_101.png`·`statutory_305.png`** (rev.9 신규) — 국가법령정보센터 「별표·서식」에서 받은 시행규칙 **별표 6 첨부 PDF**(시행 2026.12.8, 고용노동부령 제490호, `flSeq=172344541`)를 150dpi(전체)·288dpi(칸)로 렌더한 도안. 101=위 화살표, 305=안전모 쓴 머리, 턱끈 없음.
- `photo_signs_pair.png`·`photo_sign_instruct.png`·`photo_sign_prohibit.png` — `onb-briefing.webp`의 두 표지(파란 원 지시표지 / 흰 바탕·빨간 원 금지표지) 확대(rev.9 재생성)
- `photo_sign_estop_plate.png` — `onb-estop.webp`의 `비상정지` 명판(설비 표시, 별표 6 표지 아님)
- `before_pc_04_scene.png`·`after_pc_04_scene.png`·`before_mobile_04_scene.png`·`after_mobile_04_scene.png` — 4장 수정 전(rev.8 렌더)과 후(rev.9 렌더, 표지 그림 교체·문구 수정)
- `before_pc_01_meta.png`·`after_pc_01_meta.png`·`before_pc_15_meta.png`·`after_pc_15_meta.png` — 작성자 표기·버전 수정 전(rev.7.1)과 후(`HSE-Hub 교육팀`, rev.9). **수정 전 캡처의 작성자 값은 개인정보라 회색으로 가렸습니다.**

## pptx/
`HSE-Hub_채용시교육_제1교시.pptx` — 사이트의 PPT 버튼이 만든 실제 파일(17장, 발표자 노트 17, 1,912,894 bytes, rev.9 재생성).
`pptx_probe.json` — 슬라이드·노트 수, 말줄임표, 경계 이탈, 삽입 이미지의 픽셀 크기·종횡비, `text_boxes_tight`(글자 수·폰트 크기로 필요 높이를 추정한 **휴리스틱**, 실제 렌더 아님).

## pptx_render/
LibreOffice 26.2 + Noto Sans CJK KR 매핑으로 PDF 변환 후 110dpi로 뽑은 `p01`~`p17`(1100×619). rev.9에서 17장을 다시 렌더했고, 메타가 보이는 p01·p17과 사진이 들어간 p06·p09·p14를 육안 확인했습니다.

## regression/
공용 렌더러 변경이 다른 과정에 회귀를 만들지 않는지 확인한 결과.
- `{course}_p{lesson}_s{장}_{종류}.png` 67장 — rev.3에 캡처한 웹 슬라이드입니다. rev.4~8에서 다시 뽑지 않았습니다. 같은 교시들을 **현재 코드**로 다시 측정한 것은 `overflow_raw.json`(rev.8)이며, 그 180행에 넘침·겹침이 0입니다.
- `pptx_*_p01/p02/p14/p17.png` 20장(crane9은 p13 포함) — rev.5에서 다시 만든 PPTX의 해당 페이지 렌더입니다.
- `pptx-probe-rev5.json` — 5개 교시 PPTX 구조·이미지 비율 검사(rev.5).
- `overflow_raw.json` — 4개 과정 6개 교시 × 15장 × 2뷰포트 180행(rev.8 재측정). 가로·세로 넘침, 글자 잘림, 상자 넘침, 요소 겹침 원자료와 측정 정의·한계.
- `summary-a.json`(regular-worker 8·cert-law1 4), `summary-b.json`(crane 1·pro-risk 1), `summary-c.json`(crane 9) — rev.3 측정 기록입니다.

## audit/
감사 스크립트와 결과.
- `author-grep.json` — 저장소 `scripts/audit_edu_author_grep.py` 결과. 작성자 개인정보 8개 패턴, 13개 대상, **적중 0건**. 제외 범위(PR #8 증거 폴더 등)를 `excluded_scope`에 적었습니다.
- `sign-audit.json` — 저장소 `scripts/audit_edu_signs.py` 결과. 표지 이름(별표 6)·색채(별표 7)·별표 인용·이미지 픽셀 색상 계열·**101 내부 그림이 화살표인지**·**305 그림의 별표 6 도안 IoU**·PPTX 문구 8개 검사 **PASS 8 · FAIL 0** (rev.9).
- `sign_crops.py` → `signs/`·`sign_crops.json` — 표지 확대 크롭과 별표 6 도안 렌더, 좌표·배율·SHA-256 기록(rev.9 신규).
- `semantic_diff.py` → `common_json_semantic_diff.json` — `origin/main` 대비 `HEAD`의 의미 단위 diff. `git show HEAD:`를 읽으므로 커밋된 상태에서만 동작합니다.
- `audit_grep.py` → `grep-audit.json`·`.md` — 검사 범위·제외 범위 명시, 옛 표현·허용 밖 조문·자리표시자·캡션 표기·`맨손`·사진 자산·검토자. **문자열 존재만 세며 문장 의미·조문 내용·이미지 내용은 검사하지 않습니다.**
- `layout_probe.py` → `regression/overflow_raw.json` — 가로·세로·글자 잘림·상자 넘침·겹침 실측. **인라인 SVG 도해 내부 글자는 제외**됩니다(SVG에는 overflow 값이 없음).
- `web_shots.py` → `web/`·`meta/`·`caption/diagram_*` — 웹 캡처, 사진 캡션 측정, 메타 박스 요소 캡처.
- `caption_probe.py` → `caption/caption_measure_rev8.json` — 15장 나레이션을 문장 단위로 넣어 3개 폭에서 자막 바 높이·잘림·컨트롤 겹침 측정(rev.9 재측정 1,029표본).
- `pptx_probe.py` → `pptx/` — 시범 교안 PPTX 생성·검사.
- `regression_pptx_probe.py` → `regression/pptx-probe-rev5.json` — 5개 교시 PPTX 재생성·검사·렌더(rev.5).
- `make_manifest.py` → `MANIFEST.json`.

## caption/
- `diagram_label_{pc|mobile}_s{04|07|12}.png` 6장 — 사진이 들어간 4·7·12장의 이미지 영역 캡처(rev.8 갱신)
- `diagram_caption_measure.json` — 그 장들의 캡션 문구·높이·잘림 측정값(rev.8 갱신, 캡션 높이 34px 두 줄, 잘림 0)
- `caption_measure_rev8.json` — 자막 바 문장 단위 1,029표본(1440·390·320, rev.9 재측정 — 파일 이름은 rev.8 그대로). 잘림 0, 컨트롤 겹침 0, 줄 수 제한 없음, 가장 긴 문장 110자에서 자막 높이 111px·320px 본문 최소 279px
- `{pc|mobile|se320}_longest_caption.png` 3장 — 가장 긴 문장을 띄운 화면(자막 바 포함)
- `caption_measure.json` — rev.2의 자막 120표본(2뷰포트×15장×4시점). **현재 대본 기준이 아니므로 이력으로만** 둡니다.
- `se320_before_clamp.png` / `se320_after.png`, `mobile_long_before_clamp.png` / `mobile_long_after.png` — rev.2에 자막 2줄 클램프를 없앤 전후 기록. 현재 CSS는 `-webkit-line-clamp: none`입니다.
- rev.6에서 교체 전(AI 사진) 화면 캡처 6장(`before_ai_*`)을 제거했습니다 — AI 이미지가 저장소 병합 대상에 남지 않게 하기 위함입니다.

## photo-candidates/
국내 공공사진 후보 12건의 기계 판독 목록(`photo_candidates.json`). rev.5에서 해상도(실측/표기/미측정)와 장면·부적합 사유를 실측 기준으로 정정했습니다. 후보는 사용하지 않았습니다(4·7·12장은 rev.7부터 AI 생성 사진 3장).
rev.6에서 미리보기 3장(`ebs_*.jpg`, `hanmi_factory_*.jpg`)을 제거했습니다 — 미채택 제3자 사진이 저장소 병합 대상에 남지 않게 하기 위함이며, 목록의 `preview_removed`에 옛 파일명을 기록했습니다.
