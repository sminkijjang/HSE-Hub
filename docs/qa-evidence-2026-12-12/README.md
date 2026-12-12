# PR #7 QA 증거물 (2026-12-12)

PR #7(`fix/edu-official-symbols-qa`)의 PPTX·렌더링 증거입니다. 저장소 안에 함께 커밋되어
PR 본문에서 바로 내려받거나 GitHub에서 열어 볼 수 있습니다.
파일별 크기·SHA-256은 `docs/edu-qa-report-2026-12-12.md`에 스크립트가 계산해 싣습니다.

## 파일

| 파일 | 내용 |
|---|---|
| `regular-worker_L8_20261212-sym2.pptx` | 정기교육(근로자) 제8교시 「MSDS와 화학물질 안전」 교안 PPTX — 17슬라이드 |
| `cert-law1_L4_20261212-sym2.pptx` | 1차 법령 제4교시 「유해물질·MSDS·작업환경측정」 교안 PPTX — 17슬라이드 |
| `pptx_slide09_20261212-sym2.png` | `regular-worker_L8` 9번째 슬라이드(07/15 「공학적 도해와 핵심 수치·한계 기준표」) 렌더 — `msds-ghs` 도해(GHS01~GHS09 9개 마름모)와 각주의 §111/§114 구분 |
| `pptx_embedded_ghs_20261212-sym2.png` | 위 PPTX에 **삽입된 PNG 원본**(1600×640) — 웹 도해 SVG를 2배 해상도로 래스터화한 파일 |
| `pptx_slide04_law4cards.png` | `regular-worker_L8` 4번째 슬라이드(02/15 법령) 렌더 — 조문 카드 **제110조 → 제111조 → 제114조 → 제115조** 2×2 배치, 4장 모두 표시 |
| `pptx_certlaw1_l4_s2_4cards.png` | `cert-law1_L4` 4번째 슬라이드(02/15 법령) 렌더 — **제110조 → 제111조 → 제114조 → 제125조** 2×2 배치 |
| `rw_l8_s2_law_20261212-sym2.png` | 웹 교안(`edu.html`) 같은 슬라이드 화면 — 카드 순서 110 → 111 → 114 → 115와 §111/§114 주체 구분 문구 |
| `explosive_l9_s4_20261212-sym2.png` | 웹 교안 폭발성물질 제9교시 4/15 — GHS02·GHS07 표지가 붙은 드럼에서 흰 용기로 액체를 옮겨 담는 장면과 캡션 일치 |

## 생성 방법 (재현)

1. **PPTX**: 저장소를 로컬 HTTP로 열고(`edu.html`), 페이지의 `EDU._pptB64('regular-worker', 8)` ·
   `EDU._pptB64('cert-law1', 4)`를 실행해 base64를 파일로 저장.
   - PptxGenJS 3.12.0(CDN, `edu.html` 623행) + 수정된 `js/edu-svg.js`(GHS 도해) 로드 상태
   - 슬라이드 4의 텍스트 XML 순서 확인: `제110조`(206자) → `제111조`(369자) → `제114조`(567자) → `제115조`(815자)
2. **렌더**: LibreOffice 26.2.7.3 headless `--convert-to pdf` → PyMuPDF로 슬라이드당 1600px 폭 PNG
   (`pptx_slide04_law4cards.png`는 4번째, `pptx_slide09_20261212-sym2.png`는 9번째 페이지)
3. **삽입 PNG**: PPTX(`ppt/media/*.png`)에서 가로 1600px 이미지를 그대로 추출.
4. **웹 화면**: `edu.html`을 미리보기 모드로 열어 해당 슬라이드에서 `#pBody`를 캡처(1180×1000, DPR 1.4).

렌더는 LibreOffice의 한국어 폰트 대체(Noto Sans CJK KR) 결과이며, PowerPoint 실물과 폰트·행간이
미세하게 다를 수 있습니다. 레이아웃·조문 순서·도해 배치 확인용입니다.

## 검증 스크립트

`python3 scripts/verify_edu_symbols_qa.py --write-report docs/edu-qa-report-2026-12-12.md`가
이 폴더의 필수 파일 존재·해시와 PPTX 슬라이드 XML의 조문 순서를 직접 확인합니다.
