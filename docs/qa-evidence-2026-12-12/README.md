# PR #7 QA 증거물 (2026-12-12)

PR #7(`fix/edu-official-symbols-qa`)의 PPTX·렌더링 증거입니다. 저장소 안에 함께 커밋되어
PR 본문에서 바로 내려받거나 GitHub에서 열어 볼 수 있습니다.
파일별 크기·SHA-256은 `docs/edu-qa-report-2026-12-12.md`에 스크립트가 계산해 싣습니다
(`scripts/verify_edu_symbols_qa.py --write-report`가 이 폴더의 9개 파일을 전수 검사).

## 파일

| 파일 | 내용 |
|---|---|
| `regular-worker_L8_20261212-sym2.pptx` | 정기교육(근로자) 제8교시 「MSDS와 화학물질 안전」 교안 PPTX — 17슬라이드 |
| `cert-law1_L4_20261212-sym2.pptx` | 1차 법령 제4교시 「유해물질·MSDS·작업환경측정」 교안 PPTX — 17슬라이드 |
| `pptx_slide09_20261212-sym2.png` | `regular-worker_L8` 9번째 슬라이드(07/15 「공학적 도해와 핵심 수치·한계 기준표」) 렌더 — `msds-ghs` 도해(GHS01~GHS09 9개 마름모)와 각주의 §111/§114 구분 |
| `pptx_embedded_ghs_20261212-sym2.png` | 위 PPTX `ppt/media/`에 **실제 삽입된 PNG 원본**(1600×640) — 웹 도해 SVG를 2배 해상도로 래스터화한 파일. PPTX 내장 PNG와 SHA-256이 같아야 PASS |
| `pptx_slide04_law4cards.png` | `regular-worker_L8` 4번째 슬라이드(02/15 법령) 렌더 — 조문 카드 **제110조 → 제111조 → 제114조 → 제115조** 2×2 배치, 4장 모두 표시, **말줄임표(…) 0건** |
| `pptx_certlaw1_l4_s2_4cards.png` | `cert-law1_L4` 4번째 슬라이드(02/15 법령) 렌더 — **제110조 → 제111조 → 제114조 → 제125조** 2×2 배치, 4장 모두 표시, 말줄임표 0건 |
| `rw_l8_s2_law_20261212-sym2.png` | 웹 교안(`edu.html`) 같은 슬라이드 화면 — 카드 순서 110 → 111 → 114 → 115와 §111/§114 주체 구분 문구 |
| `explosive_l9_s4_20261212-sym2.png` | 웹 교안 폭발성물질 제9교시 4/15 — GHS02·GHS07 표지가 붙은 드럼에서 흰 용기로 액체를 옮겨 담는 장면과 캡션 일치 |
| `README.md` | 이 문서(파일 설명·재현 방법) |

## 생성 방법 (재현)

1. **PPTX**: 저장소를 로컬 HTTP로 열고(`edu.html`), 페이지의 `EDU._pptB64('regular-worker', 8)` ·
   `EDU._pptB64('cert-law1', 4)`를 실행해 base64를 파일로 저장.
   - PptxGenJS 3.12.0(CDN, `edu.html` 623행) + 수정된 `js/edu-svg.js`(GHS 도해) 로드 상태
   - 조문 카드 순서는 **화면 좌표(위→아래·왼→오른쪽)** 로 판정한다(4차 보완) — XML 문자열 순서는 보지 않는다
2. **렌더**: LibreOffice 26.2 headless `--convert-to pdf` → PyMuPDF로 슬라이드당 폭 1600px PNG
   (`pptx_slide04_law4cards.png`는 4번째, `pptx_slide09_20261212-sym2.png`는 9번째 페이지)
3. **삽입 PNG**: PPTX(`ppt/media/*.png`)에서 `ppt/slides/_rels/slide9.xml.rels`가 가리키는 이미지를 그대로 추출
4. **웹 화면**: `edu.html`을 미리보기 모드로 열어 해당 슬라이드에서 `#pBody`를 캡처(1180×1000, DPR 1.4)

렌더는 LibreOffice의 한국어 폰트 대체(Noto Sans CJK KR) 결과이며, PowerPoint 실물과 폰트·행간이
미세하게 다를 수 있습니다. 레이아웃·조문 순서·도해 배치 확인용입니다.

## 4차 보완에서 바뀐 점

- PPTX 생성기(`js/edu.js`)가 **문자열을 잘라 `…`를 붙이는 방식(pptClip/pptFit)을 없애고**,
  상자 폭·높이에 맞춰 글자 크기를 줄이는 방식(`pptFitSize`·`pptFitBlockSize`, 표 셀 개행)으로 바꿨습니다.
  그래서 두 교안 **모든 슬라이드에서 말줄임표 0건**입니다.
- 법령 슬라이드의 「현장 적용」 문장 상자를 3줄까지 넓혀 §110·§114 문장이 끝까지 표시됩니다.
- 도해가 없는 표 중심 슬라이드(법령 과정 5대 의무·주기·OX 표 등 7장)는 빈 도해 자리에
  「도해를 불러오지 못했습니다」를 띄우지 않고 표를 전폭으로 그립니다.

## 검증 스크립트

`python3 scripts/verify_edu_symbols_qa.py --write-report docs/edu-qa-report-2026-12-12.md`가
이 폴더의 9개 파일 존재·크기·SHA-256, 두 PPTX의 조문 카드 좌표 순서(음성 대조 포함), 말줄임표 0건,
PPTX 내장 GHS PNG와 증거 PNG의 SHA-256 일치를 직접 확인합니다.
