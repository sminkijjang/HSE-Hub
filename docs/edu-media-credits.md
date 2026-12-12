# 교육자료 이미지·도안 출처 및 라이선스 (Edu Media Credits)

최종 갱신: 2026-12-12 · PR #7(`fix/edu-official-symbols-qa`) 4차 보완 — AI 생성 사진 10장을 **공개 배포 전 교체 가능 자산(권리·약관 미확인)**으로 분리하고, 승인 없는 권리 단정 표현을 제거

이 문서는 HSE-Hub 안전보건교육(edu.html) 도해·사진에 쓰인 외부 자료의 출처와 라이선스를 기록합니다.
새 자료를 넣을 때는 이 표에 한 줄을 추가합니다.

**표기 원칙(4차 보완):** ① 라이선스·이용 조건을 원문으로 확인한 자료만 “사용 가능”으로 적습니다.
② 모델·약관을 확인할 수 없는 AI 생성 자산은 **“공개 배포 전 교체 가능 자산(권리·약관 미확인)”**으로 분류하고,
사용자(Song) 승인 없이 “권리 확보·상업적 이용 가능·공개 배포 안전”을 단정하지 않습니다.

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

## 2. 현장 사진 10장 — **공개 배포 전 교체 가능 자산(권리·이용 조건 미확인)**

2026-12-12 교체분. 이전 이미지에 있던 잘못된 작업 장면(예: 사일로 내부 진입, 인양물 아래 작업자, 끈에 매단 확산형 측정기)을 바로잡기 위해 새로 만든 이미지입니다.

### 2-0. 자산 분류·상태 (요약)

> **분류: 교체 가능 자산(provisional asset) — 권리·약관 미확인.**
> 이 10장은 **공개 배포 전에 교체할 수 있는 임시 자산**으로 분류합니다. 생성 모델명과 이용 조건(Terms of Use) URL을
> 확인할 수 없어, **권리가 확보되었거나 상업적·공개 사용이 안전하다고 단정하지 않습니다.** 아래 서술은 ‘확인된 사실’과
> ‘확인되지 않은 사항’을 나눠 적었고, 유지·교체 결정은 **Song 승인** 몫으로 남겨 둡니다.

| 항목 | 상태 |
|---|---|
| 분류 | 공개 배포 전 교체 가능 자산(권리·이용 조건 미확인) |
| Song 승인 | **없음** — 유지·교체 결정 대기 |
| 지금 확인된 것 | 생성 일시·프롬프트 원문·후처리·파일 SHA-256(2-2), 생성 도구가 노출한 범위 |
| 확인되지 않은 것 | 생성 모델·제공자, 이용 조건(Terms of Use) 원문 URL, 결과물 권리 귀속, 학습데이터 유사성 |
| 사용 범위 | 공개 배포·유료 과정 납품·홍보물 사용 **보류**. 내부 검토·교육 화면 확인용으로만 사용 |
| 교체 후보 | ① CC0·퍼블릭도메인 실사 사진 ② 직접 촬영 ③ 이용 조건을 확인한 생성 도구로 재생성 |
| 교체·유지 기록 | 교체 시 이 표에 날짜·출처·라이선스 근거를 적고 `scripts/verify_edu_symbols_qa.py` 재실행 |


### 2-1. 생성 도구·모델·이용 조건

| 항목 | 기록 | 확인 방법·미확인 사유 |
|---|---|---|
| 생성 도구 | 실행 환경의 `images` 명령(AI 이미지 생성 CLI) | 프롬프트 1건당 1장 생성, `--out`으로 작업 폴더에 저장 |
| 생성 모델명 | **미확인** | `images` 명령의 응답은 성공 시 저장 경로만, 입력 오류 시 오류 코드와 메시지만 돌려주고 모델·제공자 식별자를 노출하지 않습니다. 모델명을 추정해 적지 않습니다 |
| 프롬프트 | **확인** — 파일별 원문은 2-2 | 2026-12-12 생성 당시 실행 기록에서 그대로 옮겼습니다(요약·의역 없음) |
| 이용 조건(Terms of Use) URL | **미확인** | 모델·제공자를 특정할 수 없어 약관 원문 URL을 기록할 수 없습니다. 생성 CLI는 결과와 함께 약관 링크를 제공하지 않습니다 |
| 생성 일시 | 2026-12-12 16:47~17:12 (KST) | 파일별 시각은 2-2 |
| 후처리 | 생성 원본 PNG를 PIL로 16:9 크롭·리사이즈해 **720×405 WebP(quality 84, method 6)** 로 저장 | EXIF 등 메타데이터 없음 |

### 2-2. 파일별 생성 기록 (프롬프트 원문)

| 파일 | 쓰이는 곳(장면) | 생성 | WebP 변환 | SHA-256 |
|---|---|---|---|---|
| `assets/edu/gasmeter.webp` | 밀폐공간·보일러 — 맨홀 밖에서 흡입형(펌프식) 측정기로 측정 | 16:47 | 16:54 | `2c5a7caed855aad00d5396b778c619c264ea2860d65df5a53cc376843b703450` |
| `assets/edu/forklift.webp` | 지게차 — 마스트 낮춤·좌석벨트·보행자 통제선 | 17:07 | 17:12 | `4c9033be2afdfcf8822bf7163d996c22602616b6865f1598c874152f1532fa32` |
| `assets/edu/silo.webp` | 사일로 — 외부에서 전용 장비로 처리(내부 진입 없음) | 17:07 | 17:12 | `7ea97f46e5490124ef81b67fbc3aa2f67a5b02b7e7600a8f6e705e33fc1ff71e` |
| `assets/edu/ghslabel.webp` | GHS 경고표지가 붙은 용기 | 17:08 | 17:12 | `479e7cc018f6a82b15f4186b01e811d313fe70228f2d1b3b804b71c440dbc1af` |
| `assets/edu/explosive.webp` | 폭발성·인화성 물질 — GHS02·GHS07 표지가 붙은 드럼에 흰 용기로 액체를 옮겨 담는 작업자 | 17:11 | 17:12 | `9ff886a20312addf37dc213ed72b3a15b9e32d1e15a7553010ad40d1d73e84c0` |
| `assets/edu/towercrane.webp` | 타워크레인 — 인양물과 분리된 작업·통제선 | 17:08 | 17:12 | `68c95289355f92eafc9dd363b462d43ec357d1e1d7a47e21e22c714f3f730480` |
| `assets/edu/woodframe.webp` | 목재 골조 고소작업 — 수평 생명줄 체결 | 17:09 | 17:12 | `ce39e2fe849e028123aa1378cd8027848d1743021e3cbbd1fc47c62f6e3e6f60` |
| `assets/edu/crane.webp` | 크레인 — 하중 아래 비움·신호수 | 17:11 | 17:12 | `93462f0718213d2e74fa7c6f9f75c6ffbdd9ca6bcc495433a5dc1cfda6f05be7` |
| `assets/edu/loading.webp` | 상하차 — 적재물 아래 접근 금지 | 17:12 | 17:12 | `f6c24defb23f4ac334d5e93a3e0b895b36ebcdf5ccbeca18bf9b5980b77c0001` |
| `assets/edu/logyard.webp` | 원목 야적 — 통제선 밖 신호 | 17:12 | 17:12 | `cdd2ac14eb65ac07a22bbe8073ae5ae5d74598e0133b9826fbcfac0776bb0726` |

#### `assets/edu/gasmeter.webp`

- 장면: 밀폐공간·보일러 — 맨홀 밖에서 흡입형(펌프식) 측정기로 측정
- 생성: 2026-12-12 16:47 (KST) · WebP 변환 16:54 · 원본 `gas_v3.png`
- 모델명: 미확인(2-1)

프롬프트 원문:

```
Photorealistic industrial safety photo, wide 16:9 medium shot, all people fully inside the frame. A worker in a white hard hat, safety glasses, navy flame-resistant coveralls with reflective bands, gloves and a full body harness kneels at the edge of an open round steel manhole on a plant deck. In his gloved hand he holds a black handheld pump-type multi-gas detector, holding it outside the manhole at waist height; a clear flexible sampling hose with a probe runs from the detector into the manhole opening. Behind him at a distance of a few meters stands a second worker, fully visible head to boots, white hard hat, holding a clipboard and reading, acting as the attendant. Nothing is lowered into the manhole except the sampling hose. Overcast daylight, realistic documentary style, sharp detail on the detector and hose, no text.
```

#### `assets/edu/forklift.webp`

- 장면: 지게차 — 마스트 낮춤·좌석벨트·보행자 통제선
- 생성: 2026-12-12 17:07 (KST) · WebP 변환 17:12 · 원본 `forklift_v1.png`
- 모델명: 미확인(2-1)

프롬프트 원문:

```
Photorealistic industrial safety photo, 16:9, warehouse. A forklift driver wearing a white hard hat, safety vest, gloves and a fastened seat belt sits in the cab of a counterbalance forklift, driving forward with the forks LOW, about 20 cm above the floor, carrying one neatly wrapped pallet. Mast tilted back slightly. A pedestrian worker in hard hat and hi-vis vest stands well to the side, outside the aisle, behind a painted yellow safety line, giving a hand signal. No text, no labels, no signs. Realistic, bright warehouse lighting, sharp focus.
```

#### `assets/edu/silo.webp`

- 장면: 사일로 — 외부에서 전용 장비로 처리(내부 진입 없음)
- 생성: 2026-12-12 17:07 (KST) · WebP 변환 17:12 · 원본 `silo_v2.png`
- 모델명: 미확인(2-1)

프롬프트 원문:

```
Photorealistic industrial safety photo, 16:9. Outside a tall plain steel powder silo. No signs, no labels, no text, no pictograms anywhere in the image. Two workers in white hard hats, dark navy coveralls, safety glasses, half-face dust respirators, gloves and full-body safety harnesses stand OUTSIDE on the steel grating platform beside an open round silo hatch. One worker uses a long metal rod to reach into the hatch from outside; his feet stay on the platform and no one goes inside the silo. The other worker stands behind him holding the rope lifeline clipped to the first worker harness. Plain grey silo wall, industrial piping and handrails, clear sky. Realistic documentary photography.
```

#### `assets/edu/ghslabel.webp`

- 장면: GHS 경고표지가 붙은 용기
- 생성: 2026-12-12 17:08 (KST) · WebP 변환 17:12 · 원본 `ghslabel_v1.png`
- 모델명: 미확인(2-1)

프롬프트 원문:

```
Photorealistic industrial safety photo, 16:9, chemical warehouse. A worker in safety glasses, gloves and dark coveralls reads a large white label on a blue steel drum. The label shows two GHS hazard pictograms: white diamonds with a thick red border, one containing a simple black FLAME symbol, the other containing a simple black SKULL AND CROSSBONES symbol. The diamonds are clean, upright, evenly sized, on a white rectangular label with no text. Behind him are more drums. Bright even lighting, realistic photography, sharp focus on the label and pictograms.
```

#### `assets/edu/explosive.webp`

- 장면: 폭발성·인화성 물질 — GHS02·GHS07 표지가 붙은 드럼에 흰 용기로 액체를 옮겨 담는 작업자
- 생성: 2026-12-12 17:11 (KST) · WebP 변환 17:12 · 원본 `explosive_v1.png`
- 모델명: 미확인(2-1)

프롬프트 원문:

```
Photorealistic industrial safety photo, 16:9. Chemical storage area with blue steel drums. Close view of a drum label showing two upright GHS pictograms: white diamonds with thick red borders, one containing a simple black FLAME, one containing a simple black EXCLAMATION MARK. Clean white label, no text. A worker in the background wears a chemical protective suit, glove and respirator while handling a small container. Realistic photography, sharp focus on the label, no other labels in focus.
```

#### `assets/edu/towercrane.webp`

- 장면: 타워크레인 — 인양물과 분리된 작업·통제선
- 생성: 2026-12-12 17:08 (KST) · WebP 변환 17:12 · 원본 `towercrane_v1.png`
- 모델명: 미확인(2-1)

프롬프트 원문:

```
Photorealistic construction safety photo, 16:9. Tower crane erection work at a construction site. Two workers in white hard hats, full-body harnesses with lanyards clipped to a vertical safety lifeline, gloves and hi-vis vests stand on the climbing frame of a tower crane mast, working on a mast section that is being lifted by a mobile crane. The lifted steel section hangs on its own slings, clearly separated from the workers, nobody rides on the load. A signalman on the ground with radio and hard hat keeps people out of the exclusion zone marked by red-white barrier tape. Clear sky, realistic documentary photography, no text.
```

#### `assets/edu/woodframe.webp`

- 장면: 목재 골조 고소작업 — 수평 생명줄 체결
- 생성: 2026-12-12 17:09 (KST) · WebP 변환 17:12 · 원본 `woodframe_v1.png`
- 모델명: 미확인(2-1)

프롬프트 원문:

```
Photorealistic construction safety photo, 16:9. Carpenters assembling a wooden roof structure at about 5 m height. Both workers wear white hard hats, full-body harnesses with lanyards clipped to a horizontal safety lifeline cable running between posts, gloves and tool belts. They stand on secured scaffold planks with guardrails, not on the top plate of the wall frame. Clear daylight, wooden house frame in the background, realistic documentary photography, no text.
```

#### `assets/edu/crane.webp`

- 장면: 크레인 — 하중 아래 비움·신호수
- 생성: 2026-12-12 17:11 (KST) · WebP 변환 17:12 · 원본 `crane_v1.png`
- 모델명: 미확인(2-1)

프롬프트 원문:

```
Photorealistic construction safety photo, 16:9. A mobile crane lifting a steel beam on slings. All workers wear white hard hats, hi-vis vests and gloves. One worker holds the tag line but stands several metres to the side, clear of the area under the load, outside the marked exclusion zone. A banksman with a radio stands further back. The suspended beam is in the air, in the open, with nobody underneath it. Clear sky, realistic documentary photography, no text.
```

#### `assets/edu/loading.webp`

- 장면: 상하차 — 적재물 아래 접근 금지
- 생성: 2026-12-12 17:12 (KST) · WebP 변환 17:12 · 원본 `loading_v1.png`
- 모델명: 미확인(2-1)

프롬프트 원문:

```
Photorealistic port safety photo, 16:9. Ship cargo handling at a quay. A container is being lifted by a ship crane on spreaders, high in the air over the open hold, with no workers underneath. On the quay, two workers in white hard hats, hi-vis vests and gloves stand outside the marked exclusion zone, one holding a radio and giving hand signals at a safe distance from the suspended container. Clear daylight, realistic documentary photography, no text.
```

#### `assets/edu/logyard.webp`

- 장면: 원목 야적 — 통제선 밖 신호
- 생성: 2026-12-12 17:12 (KST) · WebP 변환 17:12 · 원본 `logyard_v1.png`
- 모델명: 미확인(2-1)

프롬프트 원문:

```
Photorealistic log yard safety photo, 16:9. A log loader with grapple is moving a bundle of timber inside a fenced log yard. The machine works over a stack on the ground, and no worker is under or near the grapple. A signaler in a white hard hat, orange hi-vis vest and gloves stands well back, at least 5 metres away, outside the swing radius, with a radio. Daylight, mud and timber stacks, realistic documentary photography, no text.
```

### 2-3. 권리 상태 — **미확인(단정하지 않음)**

- **권리 확보 여부: 미확인.** 생성 도구의 모델·제공자를 특정할 수 없어 약관 원문을 확인하지 못했습니다. 따라서 이 이미지의
  상업적 이용·2차 가공·재배포가 허용되는지, 결과물 권리가 사용자에게 이전되는지 **어느 것도 확정할 수 없습니다.**
- **‘내부 자산’이라는 표현도 쓰지 않습니다.** 저작권이 확보되었다는 뜻으로 읽힐 수 있기 때문입니다. 문서·화면·PR 어디에서도
  “권리 확보”, “상업적 이용 가능”, “공개 배포 안전”으로 단정하지 않고 **“권리·약관 미확인 자산”**으로만 표기합니다.
- **확인된 범위**: 특정 사업장·인물·제품을 촬영한 사진이 아니라 프롬프트로 구성한 연출 장면이고, 파일 메타데이터에
  제3자 저작자·스톡 이미지 ID·EXIF가 없다는 사실까지입니다. 학습데이터에 따른 유사성은 확인할 수 없습니다(2-4).
- **표기 원칙**: AI 생성 이미지는 실제 현장 증빙이 아니므로, 슬라이드 캡션은 “사진 속 작업”을 설명하는 연출 자료로 표기하고
  화면·교안에 “AI 생성 이미지(공개 배포 전 교체 가능 자산)”임을 함께 적습니다.
- **한계**: AI 생성 특성상 손·도구·표지의 세부가 실제와 다를 수 있어, 교육 시 “실제 현장과 다를 수 있음”을 함께 안내합니다.

### 2-4. 상업·공공 교육 배포 시 확인해야 할 사용 위험

모델명과 이용 조건이 확인되지 않은 상태이므로, 이 이미지를 **외부 배포물(유료 과정, 공공기관 납품, 홍보물)** 에 쓰기 전에 다음을 확인해야 합니다.

1. **상업적 이용·재배포 허용 여부**: 생성 서비스 약관이 결과물의 상업적 이용, 2차 가공, 재배포를 허용하는지 확인되지 않았습니다. 배포 전 해당 서비스 약관 원문을 확인하고, 필요하면 생성 이력(프롬프트·일시)과 함께 사용 근거를 남기세요.
2. **권리 귀속**: 결과물에 대한 권리가 사용자에게 이전되는지, 서비스가 이용 권한만 주는지 불명확합니다. 계약·약관 검토 없이 "당사 저작물"로 표기하지 않는 것이 안전합니다.
3. **실존 인물·상표·저작물 유사성**: 프롬프트에 인물 실명·브랜드를 넣지 않았지만, 생성 결과가 특정 인물·제품과 유사할 수 있습니다. 현재 10장은 비식별 작업자와 무표기 설비만 담고 있어 위험은 낮지만, 배포 전 육안 검수를 권합니다.
4. **AI 생성물 표시 의무**: 국내외 규정(인공지능 발전과 신뢰 기반 조성 등에 관한 기본법, EU AI Act 제50조 투명성 의무)은 AI 생성물임을 알리도록 요구하는 방향입니다. 교육자료·홍보물에는 "AI 생성 이미지" 표기를 유지하세요.
5. **공공기관 배포**: 공공저작물 라이선스(공공누리)와 별개로 생성물 사용 조건이 적용됩니다. 납품처가 출처·라이선스 증빙을 요구하면 2-1의 "모델·약관 미확인"을 그대로 밝히고, 필요 시 실사 촬영본으로 교체하는 편이 안전합니다.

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
- **사진 10장(교체 가능 자산)**: 2026-12-12 16:47~17:12 생성, PIL 후처리(720×405 WebP), 파일 메타데이터에 제3자 저작자·스톡 ID·EXIF 없음. SHA-256은 2-2 표와 같음. 프롬프트 원문은 생성 당시 실행 기록에서 옮겨 2-2에 수록. **모델명·이용 조건 URL은 확인 불가 → 권리·약관 미확인으로 남기고, 승인 전 배포하지 않음(2-0 표)**
- **법령 텍스트**: law.go.kr 현행 조문(2026-12-08 시행본)과 대조해 인용 조문·주체·제목 확인 — 산업안전보건법 제111조(제공: 양도·제공하는 자), 제114조(게시 및 교육: 취급하는 사업주) 원문 대조 완료
- **PPTX**: 수정된 `js/edu-svg.js`로 정기교육(근로자) 제8교시를 다시 생성해 9번째 슬라이드(7/15)에 1600×640 PNG로 삽입된 것을 확인 — 증거물은 저장소 `docs/qa-evidence-2026-12-12/`에 함께 커밋(`pptx_slide09_20261212-sym2.png`, `pptx_embedded_ghs_20261212-sym2.png`)
