# 채용 시 안전보건교육 제1교시 시범 교안 — 이미지 출처·권리·검수 기록

- 대상: `data/edu/common.json` → `courses.hire8.modules[0]` (제1교시 · 안전보건 법령과 근로자의 권리·의무)
- 작성: 2026-12-13 (rev.2) · 브랜치 `feat/edu-onboarding-pilot`
- 사용자(송민기) 지시: “가능한 국내용 사진을 쓰자”, 국내 현장·한국어 안전표지와 맞는 실사진이 없으면 국내 산업현장 맞춤 이미지를 직접 생성. 2026-12-13 추가 지시(사진·그림 제작 기준): 대한민국 현장 기준, 생성 서비스 권리·메타 기록, 엄격한 육안 검수, `교육용 이미지` 표시, 공식 표지·로고 복제 금지.

## 0. rev.2에서 바뀐 점 (이전 3장의 문제 → 처리)

| 이전 문제 | rev.2 처리 |
|---|---|
| 벽면·화이트보드의 한글 표지가 깨져 보임(오탈자·비문) | **이미지 안의 글자를 전부 제거**. 화이트보드는 완전 백지, 벽면 표지는 글자 없는 단색 패널과 기하 도형만 |
| 안전모에 실제 기업명(대우캐피탈)이 각인된 1차본 | 해당 본 폐기, “no logo/lettering/brand names” 조건으로 재생성 |
| 회전 설비 옆에서 장갑을 낀 장면 | **맨손**으로 재생성. 회전체·로봇은 펜스 뒤 정지 상태, 작업자는 안전거리 밖 |
| 모델·이용 조건 미확인 | 도구가 모델·약관을 반환하지 않는 사실과 위험을 아래 4항에 그대로 기록 |
| 실사고 사진으로 오인 가능 | 캡션·본문에 `교육용 이미지` 표기, 나레이션에서 “실제 사고 사진이 아니다”를 말함 |

## 1. 이번 교시에 사용한 이미지 3장 (2026-12-13 재생성본)

| 파일 (`assets/edu/onboarding/`) | 사용 슬라이드 | 장면 | 원본 PNG SHA-256 | WebP SHA-256 (720×405) |
|---|---|---|---|---|
| `onb-briefing.webp` | 4. 우리 현장 첫 장면, PPTX 표지 | 한국 공장 교육장. 안전관리자(흰 안전모·주황 조끼)가 백지 화이트보드 옆에서 신규입사자 4명(노란 안전모·남색 작업복)에게 설명 | `31b18277cdc00bfcaaa3cd75b2e30530035d185d11ac2f417ea822cf1392ce0d` | `e628ccd4f9706d2ae5321d35b33cd58779710c1731fb06b24e871346bdf394bd` |
| `onb-site.webp` | 7. 작업 전 5단계 | 한국 공장 라인. 작업자가 방호 펜스 **밖**에서 노란 기둥의 빨간 비상정지 버튼을 누름. **맨손**, 설비는 펜스 뒤 | `d5ebe23826d7630c073d875bbb1d3b64e9f53ee5dfa56a5ac5675c767adc5c06` | `acdf3c3d58763ea0c93797601b78c8cdf786c016e8c06174607ae7f21734ac1b` |
| `onb-ppe.webp` | 12. 보호구 | 한국 공장 통로. 작업자가 안전모·보안경·작업복·안전화 착용, **맨손**으로 두 번째 안전모의 모체를 들어 균열 확인. 로봇은 펜스 뒤 정지 | `3c487285508bfcaf5b386588d277a5a5d0849ee624b7bab400b11e25b5d68f39` | `eec78326f3de220fb2b1948a4765c4a624bfba13aba2e319b1f1ef8a1c6ed3ff` |

- 생성 시각: 2026-12-13 01:44~01:47 (Asia/Seoul)
- 생성 도구: Pickle `images` 명령(프롬프트 기반 이미지 생성). **모델명·버전·이용약관은 도구가 반환하지 않아 확인하지 못했습니다** — 사유와 위험은 4항 참조.
- 후처리: 원본 1672×941 → 16:9 중앙 크롭 → 720×405 WebP(q84, method 6). 크롭·리사이즈 외 합성·보정 없음. 원본 PNG는 저장소에 커밋하지 않음(`tmp/pilot-qa/img2/`).

### 프롬프트 원문 (rev.2)

1. `onb-briefing`
> Photorealistic editorial photograph inside a bright modern Korean manufacturing plant training room. A Korean male safety manager in his 50s wearing a white safety helmet with the chin strap fastened and an orange high-visibility vest stands beside a blank whiteboard, holding a clipboard and speaking to four newly hired Korean workers in their 20s who ALL wear yellow safety helmets with chin straps and navy blue Korean-style work uniforms, seated at a table with notebooks. The whiteboard is completely blank with no writing. Wall panels are plain solid colors with simple geometric pictograms only. Natural daylight, realistic faces and hands, 16:9 composition, absolutely no text, no letters, no numbers, no logos, no brand names, no watermark.

2. `onb-site`
> Photorealistic wide documentary photograph of a clean modern Korean factory production line. A Korean male worker in his 30s wearing a white safety helmet with the chin strap fastened, clear safety glasses, a navy work uniform and a yellow high-visibility vest stands OUTSIDE the machine guard at a safe distance and presses a large red emergency stop button mounted on a yellow post at chest height. He wears NO gloves, bare hands. The machine behind a fixed metal guard is clearly separated from him by a yellow floor safety line. Wall panels are plain solid colors with simple geometric pictograms only. Industrial lighting, sharp focus, 16:9, absolutely no text, no letters, no numbers, no logos, no brand names, no watermark.

3. `onb-ppe`
> Photorealistic documentary photograph of a Korean male industrial worker in his 30s standing in a Korean factory aisle, wearing a plain white safety helmet with the chin strap fastened, clear safety goggles, a navy work uniform and steel-toe safety boots. He wears NO gloves, bare hands, and holds up a second plain white safety helmet at chest height to inspect its outer shell for cracks. The nearest machine is stopped and behind a guard, several steps behind him, with no rotating parts near him. Wall panels are plain solid colors with simple geometric pictograms only. Natural cool factory light, 16:9, realistic, absolutely no text, no letters, no numbers, no logos, no brand names, no watermark.

## 2. 육안 검수 결과 (2026-12-13, `read_file`로 원본 직접 확인)

| 항목 | onb-briefing | onb-site | onb-ppe |
|---|---|---|---|
| 글자·숫자 0건 | ✅ (화이트보드 백지) | ✅ | ✅ |
| 기업·기관 로고 0건 | ✅ | ✅ | ✅ |
| 한글 깨짐·번역체 표지 0건 | ✅ (표지 글자 없음) | ✅ | ✅ |
| 보호구 착용 정확성 | 안전모 턱끈·조끼·작업복 ✅ | 안전모·보안경·조끼, **맨손** ✅ | 안전모 턱끈·보안경·안전화, **맨손** ✅ |
| 회전체 옆 장갑 착용 | 해당 없음 | **없음(맨손)** — 펜스 밖에서 조작 | **없음(맨손)** — 로봇은 펜스 뒤 정지 |
| 설비 구조·안전거리 | 교육장 | 방호 펜스·바닥 안전선·비상정지 기둥 확인 가능 | 펜스·안전거리 확인 가능 |
| 손·얼굴 왜곡 | 없음 | 없음 | 없음 |
| 판정 | **사용** | **사용** | **사용** |

- 같은 검수에서 이전본은 부적합으로 판정했습니다: 백지가 아닌 화이트보드(깨진 한글), 안전모 각인 기업명, 회전 설비 옆 장갑 착용.
- 공식 표지(KOSHA·고용노동부 로고, 공단 그림문자 규격)는 복제하지 않았습니다. 이미지 안의 표지는 글자 없는 단색 패널과 기하 도형뿐이며, 안전표지 문구는 교안의 **우리 글로** 화면·나레이션에 적었습니다.

## 3. 화면 표기

- 캡션: `(교육용 이미지 · AI 생성)` — 4·7·12슬라이드 및 PPTX 캡션.
- 나레이션: 4·7·12슬라이드에서 “실제 사고 사진이 아니라 교육용 이미지입니다”를 명시.
- 교안 메타정보(표지·마지막 장): 출처 목록에 “AI 생성(교육용 이미지)” 취지를 함께 적음.

## 4. 권리·이용 조건 (투명 기록)

- 생성물은 제3자의 저작권을 침해하지 않는 자체 생성 이미지로 취급합니다. 사진 속 인물은 실존 인물이 아닌 생성 이미지입니다.
- **확인하지 못한 것**: 생성 도구가 모델명·버전·이용약관·상업적 이용/수정/재배포 조건을 반환하지 않습니다. 따라서 “상업적 사용·수정·재배포 허용”을 **확인된 조건으로 주장하지 않습니다**.
- **위험**: 교안을 외부 배포·재라이선스·상업적 사용하기 전에 생성 도구의 약관을 별도로 확인해야 합니다. 확인 전에는 HSE-Hub 교육자료 게시 목적(내부·비영리 학습)으로만 사용하십시오.
- 이 파일은 그 미확인 사실을 숨기지 않고 기록하는 것이 목적입니다. 확인이 되면 이 항목을 갱신합니다.

## 5. 검토했으나 사용하지 않은 실사 후보 (Wikimedia Commons)

국내 현장 실사진을 먼저 확인했고, 라이선스는 Commons API(`LicenseShortName`, `AttributionRequired`)로 직접 확인했습니다.

| 후보 | 저작자 | 라이선스 | 원본 | 결과 |
|---|---|---|---|---|
| [Dogok-ri, Wabu-eup 20211010 150606.jpg](https://commons.wikimedia.org/wiki/File:Dogok-ri,_Wabu-eup_20211010_150606.jpg) | H. Y. Shin 000 | **CC0** | 3024×4032 | 미사용 — 신규입사자 교육·작업자 장면이 없어 교시 맥락과 불일치 |
| [Meiwa MSR5 walk-behind vibratory roller at a construction site in South Korea.jpg](https://commons.wikimedia.org/wiki/File:Meiwa_MSR5_walk-behind_vibratory_roller_at_a_construction_site_in_South_Korea.jpg) | Jeebeen | **CC0** | 3024×4032 | 미사용 — 장비 단독 사진 |
| [Stacked Euroform (modular formwork) panels and installed formwork.jpg](https://commons.wikimedia.org/wiki/File:Stacked_Euroform_(modular_formwork)_panels_and_installed_formwork.jpg) | Jeebeen | **CC0** | 3024×4032 | 미사용 — 인물·표지 없음 |

> 위 3장은 권리가 깨끗한 국내 CC0 사진이지만, 사용자 기준(“교시 내용과 정확히 일치”, “대한민국 현장 기준”)에 맞는 인물·작업 장면이 아니어서 채택하지 않았습니다. 다음 교시 확장 시 교시별 CC0/공공누리 사진 매칭 후보로 재사용할 수 있습니다.
