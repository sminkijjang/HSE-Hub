# PR #7 QA 증거물 (2026-12-12 · 7차 보완 `20261212-cc0-v3`, 2026-12-13)

PR #7(`fix/edu-official-symbols-qa`)의 PPTX·렌더링 증거입니다. 저장소 안에 함께 커밋되어
PR 본문에서 바로 내려받거나 GitHub에서 열어 볼 수 있습니다.
파일별 크기·SHA-256은 `docs/edu-qa-report-2026-12-12.md`에 스크립트가 계산해 싣습니다
(`scripts/verify_edu_symbols_qa.py --write-report`가 이 폴더 **최상위 26개 파일**을 전수 검사, `object-fit/` 20장 포함 총 46개·24.0MB).

## 7차 보완에서 바뀐 점 (2026-12-13)

- **현장 사진이 잘리던 문제 수정**: 사진 상자에 `object-fit: cover` + 높이 제한(`min(42vh,480px)`)이
  걸려 1440px 화면에서 사진 상자가 잘리던 문제를 `object-fit: contain` + `aspect-ratio:16/9`로
  바꾸고, 높이 제한은 폭 상한으로 바꿔 16:9 비율을 유지하며 사진 확대 애니메이션을 제거했습니다.
  수정 전후 비교는 `object-fit/` 폴더(20장 JPEG = `edu.html` 16장 + `risk.html` 4장).
- **`risk.html`도 같은 CSS를 쓰고 있어 함께 확인**: `risk.html`(위험성평가 아카데미)은 이번에 교체한
  현장 사진 10장을 쓰지 않지만 `assets/edu/` 사진 2장(`law.webp` = A-02 슬라이드 2, `plant.webp` =
  교재의「사진·도해 자료」)을 표시하고, 잘림을 만든 `.img-wrap` 규칙과 Ken Burns 확대가 `risk.html`에도
  똑같이 들어 있어 이번 커밋에서 같이 고쳤습니다. 실측: 1440px에서 사진 상자 1143×424.5(비율 2.69) +
  `object-fit:cover` → 위아래 **219px(24%) 잘림** → 수정 후 상자 746.7×420.0(16:9, 비율 1.78)·잘림 0·
  애니메이션 없음. 390px은 수정 전후 모두 잘림 0(비율 1.78). 비교 사진은 `object-fit/risklaw_fit_*`.
- **`crane.webp` 설명을 화면과 일치**: 사진에 보이는 작업자는 **2명**(주황 조끼 1명이 유도 로프 1가닥을 잡고,
  노란 조끼 1명은 거더 아래 물가에 섬)입니다. 캡션·포인트·구성요소 표·나레이션 8교시를 실제 장면에 맞춰
  교정했고, `crane_L9` PPTX와 렌더도 재생성했습니다.
- 웹 장면 증거 `web_scene_*` 10장을 새 CSS·새 캡션으로 재캡처했습니다.

## 6차 보완에서 바뀐 점

- **AI 생성 사진 10장을 전부 내리고**, Wikimedia Commons에서 라이선스를 직접 조회한 공개 자료
  (**퍼블릭 도메인 9 · CC0 1**)로 교체했습니다. 6차 보완에서 CC BY 2.0 사진 1장(`ghslabel`)과
  크레인 사진(`crane`)을 퍼블릭 도메인 사진으로 다시 바꿔 표기 의무가 있는 사진은 0장입니다.
  출처·해시는 `docs/edu-media-credits.md` 2장, 기계 판독용 기록은 `docs/edu-photo-sources-2026-12-12.json`입니다.
- **사진↔캡션·포인트·구성요소 표·나레이션이 어긋나던 장면 슬라이드 180곳**을 사진 내용에 맞춰 다시 썼습니다.
  - 정기교육(근로자 12교시·관리감독자 16교시)이 모든 교시에 같은 TBM·작업허가 사진을 쓰면서 교시 주제를
    설명하던 문제 → 교시 주제에 맞는 사진으로 교체(예: 8교시 MSDS는 드럼 경고표지 사진).
  - 실무과정 4과목 16교시, 작업과정 17과목의 사진과 다른 표를 사진에 보이는 것만으로 수정.
  - 위험·위반 장면 2건(`silo`, `towercrane`)은 캡션에 `〈교육용 위험·위반 사례 예시〉`를 붙였습니다.
- **표가 9행 이상일 때 조용히 잘리던 문제**를 고쳤습니다. `js/edu.js`는 행이 한 장에 들어가지 않으면
  `(계속)` 제목의 다음 슬라이드로 나눠 그립니다(행 높이 0.30in 이상 유지, 머리행 반복).
- 캐시 버전을 `20261212-cc0-v2`로 올렸습니다(`edu.html`·`risk.html`·`assets/edu` 사진 `ASSET_V`).

## 파일

| 파일 | 내용 |
|---|---|
| `regular-worker_L8_20261212-cc0.pptx` | 정기교육(근로자) 제8교시 「MSDS와 화학물질 안전」 — 17슬라이드 |
| `cert-law1_L4_20261212-cc0.pptx` | 1차 법령 제4교시 「유해물질·MSDS·작업환경측정」 — 17슬라이드 |
| `table10rows_20261212-cc0.pptx` | 법령 제4교시 「MSDS 5대 의무」 표를 **10행**으로 늘린 쪽 나눔 검증본 — 18슬라이드(8행 + `(계속)` 2행) |
| `pptx_slide04_law4cards_20261212-cc0.png` | 정기교육 4번째 슬라이드(02/15 법령) 렌더 — 조문 110 → 111 → 114 → 115, 말줄임표 0건 |
| `pptx_slide06_scene_regular-worker_20261212-cc0.png` | 정기교육 6번째 슬라이드(04/15 현장 사진) 렌더 |
| `pptx_slide09_20261212-cc0.png` | 정기교육 9번째 슬라이드(07/15) — GHS 9개 도해 + 각주 §111/§114 |
| `pptx_embedded_ghs_20261212-cc0.png` | PPTX `ppt/media/`에 실제 삽입된 PNG(1600×640) — 위 렌더의 원본 |
| `pptx_certlaw1_l4_s2_4cards_20261212-cc0.png` | 법령 과정 02/15 렌더 — 110 → 111 → 114 → 125 |
| `crane_L9_20261212-cc0.pptx` | 크레인 양중 제9교시 — 교체 사진(`crane.webp`)이 PPTX에 실제로 들어가는지 확인하는 교안(작업자 2명·유도 로프 1가닥 기준으로 재생성) |
| `pptx_scene_crane_L9_20261212-cc0.png` | 위 PPTX 6번째 슬라이드(04/15 현장 사진) 렌더 — 새 사진·캡션("작업자 2명")·구성요소 표 |
| `pptx_slide08_wide_table_msds5_20261212-cc0.png` | **전폭 표 렌더 ①** — MSDS 5대 의무(도해 없이 표를 전폭으로) |
| `pptx_slide16_ox_table_20261212-cc0.png` | **전폭 표 렌더 ②** — 기출형 OX 8문항 표 |
| `pptx_table10rows_p1_20261212-cc0.png` | 10행 표 1페이지(8행) 렌더 |
| `pptx_table10rows_p2_20261212-cc0.png` | 10행 표 2페이지(`(계속)` 2행 + 해설 불릿) 렌더 |
| `rw_l8_s2_law_20261212-cc0.png` | 웹 교안 같은 슬라이드 — 카드 순서 110 → 111 → 114 → 115 |
| `web_scene_*_20261212-cc0.png` (10장) | 과목별 현장 사진 슬라이드(4/15) 웹 렌더 — 교체 사진·캡션·구성요소 표 일치 확인. 7차 보완에서 `object-fit: contain` 적용본으로 재캡처 |
| `object-fit/` (20장 JPEG) | 사진 잘림 수정 **전후 비교** — `{crane,ghslabel,gasmeter,loading}_fit_{before,after}_{1440,390}.jpg`(edu.html 16장) + `risklaw_fit_{before,after}_{1440,390}.jpg`(risk.html 4장). 1440·390은 브라우저 뷰포트 폭, 캡처 영역은 `#slideInner` |
| `README.md` | 이 문서(파일 설명·재현 방법) |

## 생성 방법 (재현)

1. **PPTX**: 저장소를 로컬 HTTP로 열고(`edu.html`) 페이지의 `EDU._pptB64('regular-worker', 8)` ·
   `EDU._pptB64('cert-law1', 4)`를 실행해 base64를 파일로 저장. PptxGenJS 3.12.0(CDN) 사용.
   - 10행 검증본은 `data/edu/pro/cert-law1.json` 응답을 가로채 「MSDS 5대 의무」 표에 `테스트행 07~10`
     (`QA-PAGE-07~10`)을 덧붙인 뒤 `EDU._pptB64('cert-law1', 4)`로 생성했습니다.
2. **렌더**: LibreOffice 26.2 headless `--convert-to pdf` → PyMuPDF로 슬라이드당 폭 1600px PNG.
3. **삽입 PNG**: PPTX(`ppt/media/*.png`)에서 `ppt/slides/_rels/slide9.xml.rels`가 가리키는 이미지를 그대로 추출.
4. **웹 화면**: `edu.html`을 미리보기 모드로 열어 과목별 4/15 슬라이드에서 `#slideInner`를 캡처(1440×1000, DPR 2).
5. **risk.html 전후 비교**: 같은 로컬 서버에서 `risk.html`을 열고 `window.RISK.play('A-02', 2)`로 이미지 슬라이드를 연 뒤 `#slideInner`를 캡처(1440×1000·390×844, JPEG q82). 'before'는 `git show 26f3997:risk.html` 내용을 응답으로 바꿔치기해 같은 `js/`·`data/`·`assets/`로 렌더했습니다.

렌더는 LibreOffice의 한국어 폰트 대체(Noto Sans CJK KR) 결과이며, PowerPoint 실물과 폰트·행간이
미세하게 다를 수 있습니다. 레이아웃·조문 순서·도해 배치·표 쪽 나눔 확인용입니다.

## 검증 스크립트

`python3 scripts/verify_edu_symbols_qa.py --write-report docs/edu-qa-report-2026-12-12.md`가
이 폴더의 파일 존재·크기·SHA-256, 두 PPTX의 조문 카드 좌표 순서(음성 대조 포함), 말줄임표 0건,
PPTX 내장 GHS PNG와 증거 PNG의 SHA-256 일치, **교체 사진 10장의 매니페스트 해시·라이선스·캡션 일치**,
**10행 표의 `(계속)` 쪽 나눔**, **전폭 표 렌더 2장**을 직접 확인합니다.
