# 채용 시 안전보건교육 제1교시 시범 교안 — 이미지 출처·라이선스

- 대상: `data/edu/common.json` → `courses.hire8.modules[0]` (제1교시 · 안전보건 법령과 근로자의 권리·의무)
- 작성: 2026-12-13 · 브랜치 `feat/edu-onboarding-pilot`
- 사용자(송민기) 지시: “가능한 국내용 사진을 쓰자”, “국내 현장·한국어 안전표지와 정확히 일치하는 실사진이 없으면 `images`로 국내 산업현장 맞춤형 이미지를 직접 생성”

## 1. 이번 교시에 사용한 이미지 3장 — 자체 생성(AI)

사용자 지시에 따라 **자체 AI 생성 이미지**를 사용했습니다. 아래 표의 프롬프트 원문·생성 시각·해시로 재현·검증할 수 있습니다.

| 파일 (`assets/edu/onboarding/`) | 사용 슬라이드 | 장면 | 원본 PNG SHA-256 | WebP SHA-256 (720×405) |
|---|---|---|---|---|
| `onb-briefing.webp` | 4. 우리 현장 첫 장면 | 한국 공장 교육장에서 안전모·조끼를 착용한 안전관리자가 신규입사자 4명에게 화이트보드로 안전수칙을 설명하는 장면. 벽면에 `안전제일`, `보호구 착용`, `작업 전 안전점검` 한글 표지 | `727727970ec69ba8…` | `3f9d109377e1ff91…` |
| `onb-site.webp` | 8. 작업 전 5단계 | 국내 제조공장에서 안전모·보안경·형광조끼를 착용한 작업자가 방호망이 설치된 설비와 **비상 정지** 버튼을 확인하는 장면. 벽면에 `안전모 착용` 한글 표지 | `07aee05041c792c1…` | `05c0f505de7484cb…` |
| `onb-ppe.webp` | 12. 보호구 | 안전모(로고 없음)·보안경·장갑·안전화를 착용한 작업자가 두 번째 안전모의 모체 균열과 턱끈을 확인하는 장면. 벽면에 `보호구 착용`, `안전수칙 준수` 표지 | `52da7b4de94fa661…` | `17144a7dac14a803…` |

- 생성 시각: 2026-12-13 00:07~00:10 (Asia/Seoul)
- 생성 도구: Pickle `images` 명령(프롬프트 기반 이미지 생성). **모델명·이용약관은 도구가 반환하지 않아 확인하지 못했습니다** — 그대로 기록합니다.
- 후처리: 원본 1672×941 → 16:9 중앙 크롭 → 720×405 WebP(q84, method 6). 크롭·리사이즈 외 합성·보정 없음. 원본 PNG는 `tmp/pilot-qa/img/`에 보관(저장소 미커밋).
- 검수: 생성 직후 `read_file`로 육안 확인.
  - `onb-briefing`: 한글 표지·화이트보드 문구가 읽히고, 손·얼굴 왜곡 없음.
  - `onb-site`: `안전모 착용`, `비상 정지` 표지가 정확. 설비 방호망·비상정지 버튼이 화면에 분명히 보임.
  - `onb-ppe` 1차 생성본: 안전모에 실제 기업명(**대우캐피탈**)이 각인되어 오인 소지가 있어 **폐기**, “no logo/lettering, no brand names” 조건으로 재생성 → 로고 없는 2차본 사용.

### 프롬프트 원문

1. `onb-briefing`
   > Photorealistic documentary photograph inside a modern Korean manufacturing plant training room. A Korean male safety manager in his 50s, wearing a white safety helmet and an orange high-visibility vest, stands beside a whiteboard and explains safety rules to four newly hired Korean workers in their 20s wearing navy work uniforms and yellow safety helmets, seated at a table with notebooks. Korean safety posters on the wall, one poster with large clear Korean letters "안전제일". Bright natural light, realistic faces, 16:9 composition, no watermark, no distorted hands.
2. `onb-site`
   > Photorealistic wide documentary photo of a clean modern Korean factory production line. A Korean worker in his 30s wearing a white safety helmet with chin strap fastened, clear safety glasses, blue work uniform and yellow high-visibility vest stands beside an industrial machine that has a fixed metal machine guard and an emergency stop button. Yellow floor safety lines, a wall-mounted Korean safety sign with large clear Korean letters "안전모 착용", good industrial lighting, 16:9 composition, sharp focus, realistic, no watermark.
3. `onb-ppe` (재생성본)
   > Photorealistic documentary photograph of a Korean industrial worker in his 30s standing in a Korean factory aisle, wearing a plain white safety helmet with no logo or lettering and the chin strap fastened, clear safety goggles, cut-resistant work gloves, a navy blue work uniform and steel-toe safety boots. He is holding up a second plain white safety helmet to show its condition. Korean safety posters on the wall behind, machines softly blurred. Natural cool factory light, 16:9, realistic, no watermark, no brand names anywhere.

### 라이선스·이용 범위

- 자체 생성물이므로 제3자 저작권 표시 의무는 없습니다. 다만 **AI 생성 이미지임을 교안 캡션에 표기**했습니다(`(이미지: AI 생성)`).
- 이 교안은 HSE-Hub 교육자료 게시 목적으로 제작했습니다. 외부 배포·재라이선스·상업적 사용 전에는 생성 도구의 이용약관(미확인)을 별도로 확인해야 합니다.

## 2. 검토했으나 사용하지 않은 국내 실사 후보 (Wikimedia Commons)

“국내 현장 사진을 우선” 지시에 따라 Commons에서 국내 산업현장 CC0 실사진을 먼저 확인했습니다. 라이선스는 Commons API(`LicenseShortName`, `AttributionRequired`)로 직접 확인했습니다.

| 후보 | 저작자 | 라이선스 | 원본 | 결과 |
|---|---|---|---|---|
| [Dogok-ri, Wabu-eup 20211010 150606.jpg](https://commons.wikimedia.org/wiki/File:Dogok-ri,_Wabu-eup_20211010_150606.jpg) | H. Y. Shin 000 | **CC0** (AttributionRequired=false) | 3024×4032 | 미사용 — 신규입사자 교육·작업자 장면이 없어 교시 맥락과 불일치 |
| [Meiwa MSR5 walk-behind vibratory roller at a construction site in South Korea.jpg](https://commons.wikimedia.org/wiki/File:Meiwa_MSR5_walk-behind_vibratory_roller_at_a_construction_site_in_South_Korea.jpg) | Jeebeen | **CC0** (AttributionRequired=false) | 3024×4032 | 미사용 — 도로 다짐 장비 단독 사진으로 권리·의무·교육 맥락과 불일치 |
| [Stacked Euroform (modular formwork) panels and installed formwork.jpg](https://commons.wikimedia.org/wiki/File:Stacked_Euroform_(modular_formwork)_panels_and_installed_formwork.jpg) | Jeebeen | **CC0** (AttributionRequired=false) | 3024×4032 | 미사용 — 거푸집 자재 사진으로 인물·표지가 없음 |

> 위 3장은 라이선스가 깨끗한 **국내 실사진**이지만, 사용자 기준(“교시 내용과 정확히 일치”)에 맞지 않아 채택하지 않았습니다. 다음 교시 확장 시 국내 CC0/공공누리 사진을 교시별로 매칭할 때 후보로 재사용할 수 있습니다.
