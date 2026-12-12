# 채용 시 안전보건교육 제1교시 시범 교안 — 이미지 출처·권리·검수 기록

- 대상: `data/edu/common.json` → `courses.hire8.modules[0]` (제1교시 · 안전보건 법령과 근로자의 권리·의무)
- 작성: 2026-12-13 (rev.2 → rev.3 → **rev.4**) · 브랜치 `feat/edu-onboarding-pilot`
- 사용자(송민기) 지시: “가능한 국내용 사진을 쓰자”, 국내 현장·한국어 안전표지와 맞는 실사진이 없으면 국내 산업현장 맞춤 이미지를 직접 생성. 2026-12-13 추가 지시(사진·그림 제작 기준): 대한민국 현장 기준, 생성 서비스 권리·메타 기록, 엄격한 육안 검수, `교육용 이미지` 표시, 공식 표지·로고 복제 금지.
- rev.3 지시: 보호구 사진과 캡션·표·나레이션 100% 일치, 이미지 생성 도구의 모델·상업적 이용 조건 확인(불가하면 국내 공공 권리 자료로 교체 또는 미확인 사유 기록).
- rev.4 지시: 국내 공공사진(공유마당·공공누리·KOSHA/고용부 1유형·Commons)을 다시 적극 탐색. 권리·해상도·장면이 모두 맞으면 교체, 아니면 **후보·라이선스를 먼저 보고**. 캡션의 AI 생성 표기를 실제 화면에서 확인.

## 0. rev.2에서 바뀐 점 (이전 3장의 문제 → 처리)

| 이전 문제 | rev.2 처리 |
|---|---|
| 벽면·화이트보드의 한글 표지가 깨져 보임(오탈자·비문) | **이미지 안의 글자를 전부 제거**. 화이트보드는 완전 백지, 벽면 표지는 글자 없는 단색 패널과 기하 도형만 |
| 안전모에 실제 기업명(대우캐피탈)이 각인된 1차본 | 해당 본 폐기, “no logo/lettering/brand names” 조건으로 재생성 |
| 회전 설비 옆에서 장갑을 낀 장면 | **맨손**으로 재생성. 회전체·로봇은 펜스 뒤 정지 상태, 작업자는 안전거리 밖 |
| 모델·이용 조건 미확인 | 도구가 모델·약관을 반환하지 않는 사실과 위험을 아래 4항에 그대로 기록 |
| 실사고 사진으로 오인 가능 | 캡션·본문에 `교육용 이미지` 표기, 나레이션에서 “실제 사고 사진이 아니다”를 말함 |

## 0-1. rev.3에서 바뀐 점

| 지적 | rev.3 처리 |
|---|---|
| `onb-ppe` 사진에 캡션·표가 말하는 **보호장갑이 보이지 않음** | 보호구 슬라이드를 **사물 정물 사진**으로 다시 만들었습니다. 작업대 위에 **안전모·보안경·안전장갑(장갑 2켤레)·안전화**를 나란히 놓아, 표의 4종과 사진이 1:1로 맞습니다. 사람·회전설비가 아예 없어 “회전체 옆 장갑” 위험도 0입니다. |
| 캡션·나레이션·표가 서로 다른 말을 함 | 캡션 `안전모·보안경·안전장갑·안전화 — 이 교시에서 다루는 보호구 4종 (교육용 이미지)`, 나레이션 “작업대 위에 안전모와 보안경, 안전장갑, 안전화 네 가지를 나란히 놓은 모습입니다. 표의 네 가지와 같은 구성입니다”로 통일 |
| 생성 도구의 모델·상업적 이용 조건 확인 요구 | **도구 응답에 모델·약관 필드가 없음**을 실제 호출로 재확인(4-1). 확인 불가 사유와 위험을 4항에 명시. 국내 공공 권리(CC0/PD/공공누리) 후보를 5항처럼 추가 조사했으나 이 교시 장면과 맞는 자료가 없어 자체 생성본을 유지 |

## 1. 이번 교시에 사용한 이미지 3장

| 파일 (`assets/edu/onboarding/`) | 사용 슬라이드 | 장면 | 원본 PNG SHA-256 | WebP SHA-256 (720×405) |
|---|---|---|---|---|
| `onb-briefing.webp` | 4. 우리 현장 첫 장면, PPTX 표지 | 한국 공장 교육장. 안전관리자(흰 안전모·주황 조끼)가 백지 화이트보드 옆에서 신규입사자 4명(노란 안전모·남색 작업복)에게 설명 | `31b18277cdc00bfcaaa3cd75b2e30530035d185d11ac2f417ea822cf1392ce0d` | `e628ccd4f9706d2ae5321d35b33cd58779710c1731fb06b24e871346bdf394bd` |
| `onb-site.webp` | 7. 작업 전 5단계 | 한국 공장 라인. 작업자가 방호 펜스 **밖**에서 노란 기둥의 빨간 비상정지 버튼을 누름. **맨손**, 설비는 펜스 뒤 | `d5ebe23826d7630c073d875bbb1d3b64e9f53ee5dfa56a5ac5675c767adc5c06` | `acdf3c3d58763ea0c93797601b78c8cdf786c016e8c06174607ae7f21734ac1b` |
| `onb-ppe.webp` **(rev.3 신규)** | 12. 보호구 | 한국 공장 탈의·작업대. 흰 안전모(턱끈 늘어뜨림)·보안경·회색 작업장갑 2켤레·검정 안전화를 나란히 놓은 정물. **사람·기계·회전체 없음** | `1cbac9a6d17bbdc8c00289e938176ca0e3af6de675b23d99805eda6f884afb2d` | `c2a3369a52b6ffb0ff4cffce1f08ea9ab28257ea3f0ebc025605c31d277eb085` |

- rev.2 `onb-ppe`(안전모 균열을 확인하는 사람 장면)는 폐기했습니다. 폐기 사유: 사진에 장갑이 없는데 표·캡션이 보호장갑을 설명해 불일치.
- 생성 시각: `onb-briefing`·`onb-site` 2026-12-13 01:44~01:47, `onb-ppe`(rev.3) 2026-12-13 02:23 (Asia/Seoul)
- 생성 도구: Pickle `images` 명령(프롬프트 기반 이미지 생성). **모델명·버전·이용약관은 도구가 반환하지 않아 확인하지 못했습니다** — 사유와 위험은 4항 참조.
- 후처리: 원본 1672×941 → 16:9 중앙 크롭 → 720×405 WebP(q84, method 6). 크롭·리사이즈 외 합성·보정 없음. 원본 PNG는 저장소에 커밋하지 않음.

### 프롬프트 원문

1. `onb-briefing`
> Photorealistic editorial photograph inside a bright modern Korean manufacturing plant training room. A Korean male safety manager in his 50s wearing a white safety helmet with the chin strap fastened and an orange high-visibility vest stands beside a blank whiteboard, holding a clipboard and speaking to four newly hired Korean workers in their 20s who ALL wear yellow safety helmets with chin straps and navy blue Korean-style work uniforms, seated at a table with notebooks. The whiteboard is completely blank with no writing. Wall panels are plain solid colors with simple geometric pictograms only. Natural daylight, realistic faces and hands, 16:9 composition, absolutely no text, no letters, no numbers, no logos, no brand names, no watermark.

2. `onb-site`
> Photorealistic wide documentary photograph of a clean modern Korean factory production line. A Korean male worker in his 30s wearing a white safety helmet with the chin strap fastened, clear safety glasses, a navy work uniform and a yellow high-visibility vest stands OUTSIDE the machine guard at a safe distance and presses a large red emergency stop button mounted on a yellow post at chest height. He wears NO gloves, bare hands. The machine behind a fixed metal guard is clearly separated from him by a yellow floor safety line. Wall panels are plain solid colors with simple geometric pictograms only. Industrial lighting, sharp focus, 16:9, absolutely no text, no letters, no numbers, no logos, no brand names, no watermark.

3. `onb-ppe` (rev.3)
> Photorealistic documentary still-life photograph of four personal protective equipment items laid out side by side on a clean light grey metal workbench in a Korean factory changing area: a plain white industrial safety helmet with the chin strap hanging loose, a pair of clear safety goggles with a black frame, a pair of grey leather work gloves laid flat palm down, and a pair of black steel-toe safety boots standing upright. Natural cool factory lighting from a high window, soft shadows, clean tidy background with plain solid-colour wall panels and no machinery, no rotating parts, no people. 16:9 composition, sharp focus, absolutely no text, no letters, no numbers, no logos, no brand names, no watermark.

## 2. 육안 검수 결과 (2026-12-13, `read_file`로 원본 직접 확인)

| 항목 | onb-briefing | onb-site | onb-ppe (rev.3) |
|---|---|---|---|
| 글자·숫자 0건 | ✅ (화이트보드 백지) | ✅ | ✅ |
| 기업·기관 로고 0건 | ✅ | ✅ | ✅ |
| 한글 깨짐·번역체 표지 0건 | ✅ (표지 글자 없음) | ✅ | ✅ |
| 보호구 착용 정확성 | 안전모 턱끈·조끼·작업복 ✅ | 안전모·보안경·조끼, **맨손** ✅ | 안전모·보안경·**장갑**·안전화 4종 모두 표시 ✅ |
| 회전체 옆 장갑 착용 | 해당 없음 | **없음(맨손)** — 펜스 밖에서 조작 | **해당 없음** — 회전체·기계가 화면에 없음 |
| 표·캡션과의 일치 | 교육 장면 1:1 | 작업 전 5단계 중 설비·비상정지 장면 | **표의 보호구 4종과 1:1** (안전모·안전화·보안경·안전장갑) |
| 손·얼굴 왜곡 | 없음 | 없음 | 사람 없음 |
| 판정 | **사용** | **사용** | **사용** |

- 같은 검수에서 이전본은 부적합으로 판정했습니다: 백지가 아닌 화이트보드(깨진 한글), 안전모 각인 기업명, 회전 설비 옆 장갑 착용, 보호장갑이 빠진 보호구 사진.
- 공식 표지(KOSHA·고용노동부 로고, 공단 그림문자 규격)는 복제하지 않았습니다. 이미지 안의 도형은 사각형·원·삼각형 같은 단순 기하 도형입니다.

## 3. 화면 표기

- 캡션: `(교육용 이미지 · AI 생성)` — 4·7·12슬라이드 및 PPTX 캡션. 12장 캡션은 사진 속 4종을 그대로 나열합니다.
- rev.4 확인: 7·12장 캡션에 빠져 있던 `· AI 생성`을 추가해 **3/3장** 표기. 웹 1440·390px, PPTX p06·p09·p14에서 잘림 없이 표시됨(증거 `caption/ai_label_*.png`, `caption/ai_caption_measure.json`).
- 나레이션: 4·7·12슬라이드에서 “실제 사고 사진이 아니라 교육용 이미지입니다”를 명시.
- 교안 메타정보(표지·마지막 장): 이미지 행 `AI 생성 3장 — 교육용 이미지, 글자·로고 없음`.

## 4. 권리·이용 조건 (투명 기록)

- 생성물은 제3자의 저작권을 침해하지 않는 자체 생성 이미지로 취급합니다. 사진 속 인물은 실존 인물이 아닌 생성 이미지입니다.
- **확인하지 못한 것**: 생성 도구가 모델명·버전·이용약관·상업적 이용/수정/재배포 조건을 반환하지 않습니다. 따라서 “상업적 사용·수정·재배포 허용”을 **확인된 조건으로 주장하지 않습니다**.
- **위험**: 교안을 외부 배포·재라이선스·상업적 사용하기 전에 생성 도구의 약관을 별도로 확인해야 합니다. 확인 전에는 HSE-Hub 교육자료 게시 목적(내부·비영리 학습)으로만 사용하십시오.
- 이 파일은 그 미확인 사실을 숨기지 않고 기록하는 것이 목적입니다. 확인이 되면 이 항목을 갱신합니다.

### 4-1. rev.3에서 다시 확인한 도구 응답 (2026-12-13 02:23)

```
$ images '<onb-ppe rev.3 프롬프트>' --out downloads/onb-ppe-rev3.png
{"ok": true, "code": "ok", "message": "image saved", "data": {"path": "downloads/onb-ppe-rev3.png"}}
```

- 응답 필드는 `ok/code/message/data.path` 뿐입니다. **모델명·제공자·버전·약관·상업적 이용 여부를 돌려주는 필드가 없습니다.**
- 저장된 PNG의 메타데이터(PIL `info`)도 비어 있고 EXIF가 없습니다. 파일 안에서 모델·권리를 확인할 단서가 없습니다.
- 명령 도움말(`images --help`)도 `unknown flag: --help`만 돌려주어 별도 문서가 없습니다.
- 따라서 **모델·상업적 이용 조건은 공식적으로 확인 불가**이며, 위 위험 문구를 유지합니다.

## 5. 검토했으나 사용하지 않은 실사 후보 (Wikimedia Commons)

국내 현장 실사진을 먼저 확인했고, 라이선스는 Commons API(`LicenseShortName`, `AttributionRequired`)로 직접 확인했습니다.

| 후보 | 저작자 | 라이선스 | 원본 | 결과 |
|---|---|---|---|---|
| [Dogok-ri, Wabu-eup 20211010 150606.jpg](https://commons.wikimedia.org/wiki/File:Dogok-ri,_Wabu-eup_20211010_150606.jpg) | H. Y. Shin 000 | **CC0** | 3024×4032 | 미사용 — 신규입사자 교육·작업자 장면이 없어 교시 맥락과 불일치 |
| [Meiwa MSR5 walk-behind vibratory roller … South Korea.jpg](https://commons.wikimedia.org/wiki/File:Meiwa_MSR5_walk-behind_vibratory_roller_at_a_construction_site_in_South_Korea.jpg) | Jeebeen | **CC0** | 3024×4032 | 미사용 — 장비 단독 사진 |
| [Stacked Euroform (modular formwork) panels …](https://commons.wikimedia.org/wiki/File:Stacked_Euroform_(modular_formwork)_panels_and_installed_formwork.jpg) | Jeebeen | **CC0** | 3024×4032 | 미사용 — 인물·표지 없음 |

### 5-1. rev.3 추가 조사 (2026-12-13, Commons API 검색 5회)

| 검색어 | 결과 |
|---|---|
| `안전모` | 8건. `HardHat.jpg`(CC0), `Hard hat 20111111.jpg`(PD) 등 — 안전모 단독 또는 장갑과 함께 놓인 CC BY-SA 4.0(`White Hard hat and grey gloves.jpg`)뿐. **4종 보호구를 함께 보여주는 CC0/PD 한국 현장 사진 없음** |
| `보호구 산업`, `산업안전 교육`, `산업 현장 근로자 안전교육`, `한국 공장 작업자` | 유효 결과 0건(문서·신문 스캔만 검색됨) |
| `safety training workers meeting`, `toolbox talk construction` | PD 자료는 모두 의회·기관 문서 스캔(PDF). 사진 없음 |
| `emergency stop button machine` | `Emergency stop button.jpg`(CC BY-SA 3.0), `Emergency stop button on a control panel in a factory.jpg`(CC BY 2.0) — **CC0/PD 아님**, 인물·현장 맥락 없음 |
| `safety helmet Korea`, `helmet gloves goggles safety shoes` | 미군 훈련 사진·규정 PDF뿐. 한국 산업현장 사진 없음 |

> 결론: 이 교시의 장면(한국 공장 교육·현장)과 권리(CC0/PD/공공누리 1유형)를 동시에 만족하는 공공 사진을 찾지 못했습니다. 위 3장은 **자체 생성본 유지**로 결정했고, 미확인 사유·위험을 4항에 그대로 남겼습니다. 다음 교시 확장 시에도 같은 기준으로 후보를 먼저 조사합니다.

## 6. rev.4 국내 공공사진 재탐색 결과 (2026-12-13)

- 조사 문서: `docs/edu-onboarding-pilot-photo-candidates-2026-12-13.md`
- 기계 판독 목록: `docs/qa-evidence-onboarding-2026-12-13/photo-candidates/photo_candidates.json` (후보 12건)
- 채널: 공유마당(검색 12어) · 공공누리 · 고용노동부 저작권정책 · 대한민국 정책브리핑 · KOSHA(공공데이터포털) · Wikimedia Commons(API 20여 회, 분류 10개)
- 결과
  - **① TBM**: 공유마당 EBS `EBS_건설_건축가_직업_0002`(CC BY 4.0, 1920×1080, 원본 SHA-256 `01c1b3c7…`)가 장면·권리·해상도 기준을 만족하는 **1순위 후보**. 한계는 촬영지가 해외 건설현장이라는 점.
  - **② 기계 방호·비상정지**: 해당 장면의 공공 사진 없음(조선소·공장 외관·장비 단독뿐).
  - **③ 보호구 4종**: 4종을 함께 보여주는 CC0/PD/공공누리 1유형 사진 없음(안전모 단품, 안전모+장갑 SA 등).
- 조치: **이번 개정에서는 교체를 적용하지 않고 후보·라이선스를 먼저 보고**합니다. AI 3장은 유지하되 캡션에 AI 생성 표기를 정확히 했습니다.
- 불가 판정 근거: 정책브리핑 사진은 "텍스트에 한하여" 공공누리 1유형, KOSHA 표준교재는 공공누리 제4유형(변경금지), 공유마당 산업시설 사진은 기증저작물(교육 목적 한정·이용허락 신청).
