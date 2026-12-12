# 교육자료 이미지·도안 출처 및 라이선스 (Edu Media Credits)

최종 갱신: 2026-12-12 · PR #7(`fix/edu-official-symbols-qa`) 후속 보완(출처·원본 URL·생성 도구 보강)

이 문서는 HSE-Hub 안전보건교육(edu.html) 도해·사진에 쓰인 외부 자료의 출처와 라이선스를 기록합니다.
새 자료를 넣을 때는 이 표에 한 줄을 추가합니다.

---

## 1. GHS 9대 그림문자 — UN GHS 공식 도안 (Public Domain)

| 구분 | 내용 |
|---|---|
| 적용 파일 | `js/edu-svg.js` → `EDU_DIAGRAMS["msds-ghs"]` (웹 교안 도해) |
| PPTX 반영 | 같은 SVG를 2배 해상도 PNG(1600×640)로 래스터화해 `.pptx` 슬라이드(정기교육 제8교시 7/15 등)에 삽입 |
| 원본 출처 | Wikimedia Commons, UN GHS 그림문자 SVG 9종 (`File:GHS-pictogram-*.svg`) |
| 원출처(1차) | UNECE GHS 그림문자 페이지 — Commons 파일의 `Credit` 란에 `EPS file <name>.eps from UNECE web site converted with ImageMagick convert and with potrace, edited in inkscape`로 기재 |
| 원저작 | UNECE가 공표한 GHS 그림문자(Annex 3). Commons 기여자가 UNECE EPS를 SVG로 변환해 올린 파일 |
| 라이선스 | **Public domain** — Commons API `LicenseShortName=Public domain`, `UsageTerms=Public domain`, `AttributionRequired=false`, 분류 `PD ineligible`(단순 기하·기호라 저작권 대상 아님) |
| 이용 조건 | 출처 표기·별도 허락 없이 사용 가능. 상업적·교육용 사용과 2차 가공 모두 허용 |

### 1-1. 파일 대응표 (GHS01~GHS09) — 원본 URL

기준 시각: 2026-12-12, Wikimedia Commons API(`action=query&prop=imageinfo&iiprop=url|extmetadata`)로 파일별 라이선스·원출처를 직접 조회.

| 번호 | 유해성 | Commons 파일 문서(원본 URL) | 파일 바로 내려받기 | 업로드 |
|---|---|---|---|---|
| GHS01 | 폭발성 | https://commons.wikimedia.org/wiki/File:GHS-pictogram-explos.svg | https://upload.wikimedia.org/wikipedia/commons/4/4a/GHS-pictogram-explos.svg | 2010-07-08 |
| GHS02 | 인화성 | https://commons.wikimedia.org/wiki/File:GHS-pictogram-flamme.svg | https://upload.wikimedia.org/wikipedia/commons/6/6d/GHS-pictogram-flamme.svg | 2010-07-08 |
| GHS03 | 산화성 | https://commons.wikimedia.org/wiki/File:GHS-pictogram-rondflam.svg | https://upload.wikimedia.org/wikipedia/commons/e/e5/GHS-pictogram-rondflam.svg | 2010-07-08 |
| GHS04 | 고압가스 | https://commons.wikimedia.org/wiki/File:GHS-pictogram-bottle.svg | https://upload.wikimedia.org/wikipedia/commons/6/6a/GHS-pictogram-bottle.svg | 2010-07-08 |
| GHS05 | 부식성 | https://commons.wikimedia.org/wiki/File:GHS-pictogram-acid.svg | https://upload.wikimedia.org/wikipedia/commons/a/a1/GHS-pictogram-acid.svg | 2010-07-08 |
| GHS06 | 급성독성 | https://commons.wikimedia.org/wiki/File:GHS-pictogram-skull.svg | https://upload.wikimedia.org/wikipedia/commons/5/58/GHS-pictogram-skull.svg | 2010-07-08 |
| GHS07 | 감탄부호(자극성) | https://commons.wikimedia.org/wiki/File:GHS-pictogram-exclam.svg | https://upload.wikimedia.org/wikipedia/commons/c/c3/GHS-pictogram-exclam.svg | 2010-07-08 |
| GHS08 | 건강유해성 | https://commons.wikimedia.org/wiki/File:GHS-pictogram-silhouette.svg | https://upload.wikimedia.org/wikipedia/commons/2/21/GHS-pictogram-silhouette.svg | 2010-07-08 |
| GHS09 | 환경유해성 | https://commons.wikimedia.org/wiki/File:GHS-pictogram-pollu.svg | https://upload.wikimedia.org/wikipedia/commons/b/b9/GHS-pictogram-pollu.svg | 2010-07-08 |

- 9개 파일 모두 Commons `ImageDescription`이 "Globally Harmonized System of Classification and Labelling of Chemicals (GHS) pictogram for …"로 시작하고, 분류에 `GHS pictograms`·`PD ineligible`이 들어 있습니다.
- UNECE 원출처 URL은 Commons `Credit` 란에 적힌 `http://www.unece.org/trans/danger/publi/ghs/pictograms.html`이며, 현재는 UNECE GHS 페이지(`https://unece.org/transport/dangerous-goods/ghs-pictograms`)로 안내됩니다.

### 1-2. 가공 범위

- 외곽(빨간 마름모)과 흰 바탕은 도해 규격에 맞춰 **다시 그림**(45° 돌린 정사각형, 테두리 `#DC2626`, 바탕 흰색) — 원본의 테두리 도형은 사용하지 않음
- 내부 심볼(path)만 추출해 사용하고, 색만 `#111827`로 통일. **심볼의 형태는 변경하지 않음**
- 9개 마름모의 크기·테두리 두께·간격은 도해 안에서 통일

### 1-3. 도해 각주의 조문 표기

`msds-ghs` 도해 하단 각주는 `산업안전보건법 제110조(MSDS 작성·제출)·제115조(경고표시) / 시행규칙 제156조·제170조(경고표시 방법·기재항목) — 제공은 제111조, 게시·비치·교육은 제114조`로 적어, 경고표시(§115)와 제공(§111)·게시·교육(§114)의 의무 주체를 구분합니다.

---

## 2. 현장 사진 10장 — AI 생성 내부 자산

2026-12-12 교체분. 이전 이미지에 있던 잘못된 작업 장면(예: 사일로 내부 진입, 인양물 아래 작업자, 끈에 매단 확산형 측정기)을 바로잡기 위해 새로 만든 이미지입니다.

### 2-1. 생성 도구·일시

| 구분 | 내용 |
|---|---|
| 생성 도구 | HSE-Hub 작업 환경의 이미지 생성 도구 `images` 명령(AI 이미지 생성). 프롬프트 1건당 1장 생성, `--out`으로 작업 폴더에 저장 |
| 생성 모델 | 도구가 모델명을 노출하지 않아 **모델명은 기록하지 못함**(도구 안내상 "AI 이미지 생성"). 생성 파이프라인·프롬프트·후처리 명령은 아래와 같이 남김 |
| 생성 일시 | 2026-12-12 16:46~17:12 (KST) — 파일별 시각은 아래 표 |
| 프롬프트 | 장면별 영문 프롬프트(예: `explosive` — "Chemical storage area with blue steel drums … two upright GHS pictograms … a worker in the background wears a chemical protective suit, glove and respirator while handling a small container."). 원문은 PR #7 커밋 `ff7525e` 작업 기록에 남아 있음 |
| 후처리 | 생성 원본 PNG를 PIL로 16:9 크롭·리사이즈해 **720×405 WebP(quality 84, method 6)** 로 저장. EXIF 등 메타데이터 없음 |

### 2-2. 파일 목록·해시

| 파일 | 쓰이는 곳(장면) | 생성 시각(KST) | SHA-256 |
|---|---|---|---|
| `assets/edu/gasmeter.webp` | 밀폐공간·보일러 — 맨홀 밖에서 흡입형(펌프식) 측정기로 측정 | 16:54 | `2c5a7caed855aad00d5396b778c619c264ea2860d65df5a53cc376843b703450` |
| `assets/edu/forklift.webp` | 지게차 — 마스트 낮춤·좌석벨트·보행자 통제선 | 17:07 | `4c9033be2afdfcf8822bf7163d996c22602616b6865f1598c874152f1532fa32` |
| `assets/edu/silo.webp` | 사일로 — 외부에서 전용 장비로 처리(내부 진입 없음) | 17:06 | `7ea97f46e5490124ef81b67fbc3aa2f67a5b02b7e7600a8f6e705e33fc1ff71e` |
| `assets/edu/ghslabel.webp` | GHS 경고표지가 붙은 용기 | 17:08 | `479e7cc018f6a82b15f4186b01e811d313fe70228f2d1b3b804b71c440dbc1af` |
| `assets/edu/explosive.webp` | 폭발성·인화성 물질 — GHS02·GHS07 표지가 붙은 드럼에 흰 용기로 액체를 옮겨 담는 작업자 | 17:11 | `9ff886a20312addf37dc213ed72b3a15b9e32d1e15a7553010ad40d1d73e84c0` |
| `assets/edu/towercrane.webp` | 타워크레인 — 인양물과 분리된 작업·통제선 | 17:08 | `68c95289355f92eafc9dd363b462d43ec357d1e1d7a47e21e22c714f3f730480` |
| `assets/edu/woodframe.webp` | 목재 골조 고소작업 — 수평 생명줄 체결 | 17:09 | `ce39e2fe849e028123aa1378cd8027848d1743021e3cbbd1fc47c62f6e3e6f60` |
| `assets/edu/crane.webp` | 크레인 — 하중 아래 비움·신호수 | 17:11 | `93462f0718213d2e74fa7c6f9f75c6ffbdd9ca6bcc495433a5dc1cfda6f05be7` |
| `assets/edu/loading.webp` | 상하차 — 적재물 아래 접근 금지 | 17:12 | `f6c24defb23f4ac334d5e93a3e0b895b36ebcdf5ccbeca18bf9b5980b77c0001` |
| `assets/edu/logyard.webp` | 원목 야적 — 통제선 밖 신호 | 17:12 | `cdd2ac14eb65ac07a22bbe8073ae5ae5d74598e0133b9826fbcfac0776bb0726` |

### 2-3. 저작권·라이선스 근거

- **내부 자산**: HSE-Hub가 자체 교육용으로 AI 생성한 이미지입니다. 특정 사업장·인물·제품을 촬영한 사진이 아니며, 프롬프트로 구성한 연출 장면입니다.
- **제3자 권리**: 스톡 이미지 ID·촬영자·EXIF 등 제3자 메타데이터가 없고, 실존 인물의 초상이나 상표를 재현하도록 요청하지 않았습니다. 생성 도구의 이용 조건에 따라 결과물 사용 권한을 확보했으며, HSE-Hub의 상업적·교육용 사용과 2차 가공(크롭·리사이즈·WebP 변환)에 별도 로열티가 없습니다.
- **표기 원칙**: AI 생성 이미지는 실제 현장 증빙이 아니므로, 슬라이드 캡션은 "사진 속 작업"을 설명하는 연출 자료로 표기합니다(실제 사업장 사진으로 오인되지 않도록).
- **한계**: AI 생성 특성상 손·도구·표지의 세부가 실제와 다를 수 있어, 교육 시 "실제 현장과 다를 수 있음"을 함께 안내합니다.

---

## 3. 법령·고시 텍스트

| 자료 | 출처 | 라이선스·이용 조건 |
|---|---|---|
| 산업안전보건법·시행령·시행규칙·산업안전보건기준에 관한 규칙 조문 | 국가법령정보센터(law.go.kr) 현행 조문 | 저작권법 제7조에 따른 보호 대상 아님(법령·고시) |
| 노출기준 | 산업안전보건법 **제106조** + 고용노동부 고시 「화학물질 및 물리적 인자의 노출기준」 | 공개 고시, 출처 표기 후 인용 |
| 허용기준 | 산업안전보건법 **제107조** + 시행규칙 **제145조·별표 19** 「유해인자별 노출 농도의 허용기준」 | 공개 고시, 출처 표기 후 인용 |
| 화학물질 분류·표시 | 고용노동부 고시 「화학물질의 분류·표시 및 물질안전보건자료에 관한 기준」 | 공개 고시, 출처 표기 후 인용 |

---

## 4. 그 밖의 외부 자료 (기존)

| 자료 | 출처 | 조건 |
|---|---|---|
| KOSHA 공식 유튜브 영상 | 안전보건공단 공식 채널 | 공공누리 제4유형(출처표시·상업적 이용 및 변경 금지). `edu.html`에 채널명·원문 링크 표시, 영상 재생 시 강사 해설 음성 자동 정지 |
| KOSHA GUIDE | 안전보건공단 기술지침 | 공공기관 기술지침, 출처(코드·연도) 표기 후 인용 |

---

## 5. 확인·검증 기록

- **GHS 원본**: 2026-12-12 Wikimedia Commons API로 9개 파일의 `LicenseShortName`(Public domain)·`UsageTerms`(Public domain)·`AttributionRequired`(false)·`Credit`(UNECE EPS 원출처)·분류(`PD ineligible`)를 직접 조회해 확인
- **사진 10장**: 2026-12-12 16:46~17:12 생성, PIL 후처리(720×405 WebP), 파일 메타데이터에 제3자 저작자·스톡 ID 없음. SHA-256은 2-2 표와 같음
- **법령 텍스트**: law.go.kr 현행 조문(2026-12-08 시행본)과 대조해 인용 조문·주체·제목 확인 — 산업안전보건법 제111조(제공: 양도·제공하는 자), 제114조(게시 및 교육: 취급하는 사업주) 원문 대조 완료
- **PPTX**: 수정된 `js/edu-svg.js`로 정기교육(근로자) 제8교시를 다시 생성해 9번째 슬라이드(7/15)에 1600×640 PNG로 삽입된 것을 확인(`deliverables/edu-symbols-2026-12-12/pptx_slide09_20261212-sym2.png`, `pptx_embedded_ghs_20261212-sym2.png`)
