# 교육자료 이미지·도안 출처 및 라이선스 (Edu Media Credits)

최종 갱신: 2026-12-13 · PR #7(`fix/edu-official-symbols-qa`) 7차 보완 — 현장 사진을 `object-fit: contain`(16:9 유지)으로 바꿔 원본 전체가 보이게 하고, `crane.webp` 설명을 **작업자 2명·유도 로프 1가닥**으로 실제 화면과 일치시킴

이 문서는 HSE-Hub 안전보건교육(edu.html) 도해·사진에 쓰인 외부 자료의 출처와 라이선스를 기록합니다.
새 자료를 넣을 때는 이 표에 한 줄을 추가합니다.

**표기 원칙(5차 보완):** ① 라이선스·이용 조건을 원문(API)으로 확인한 자료만 씁니다.
② 상업적 이용·수정·재배포가 허용되는 라이선스(퍼블릭 도메인·CC0)만 사용합니다.
③ 출처를 확인할 수 없는 이미지·AI 생성물은 교육자료 사진으로 쓰지 않습니다.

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

## 2. 현장 사진 10장 — **공공기관·Wikimedia Commons 공개 자료로 전면 교체(2026-12-12)**

2026-12-12 5·6차 보완. 권리·이용 조건을 확인할 수 없던 AI 생성 사진 10장을 **전부 내리고**, 원본 URL·제작자·라이선스를 직접 조회해 확인한 공개 자료(퍼블릭 도메인·CC0)로 교체했습니다. 6차 보완에서 CC BY 2.0 사진 1장(`ghslabel`)과 크레인 사진(`crane`)을 퍼블릭 도메인 사진으로 다시 바꿔 **10장 모두 PD·CC0**이 되었습니다. 교체 대상·장면·캡션·해시는 아래 표와 `docs/edu-photo-sources-2026-12-12.json`에 파일별로 기록했습니다.

**표기 원칙:** ① 라이선스는 Wikimedia Commons API(`action=query&prop=imageinfo&iiprop=url|extmetadata`)로 파일별 `LicenseShortName`·`UsageTerms`·`AttributionRequired`·`Credit`·`Artist`를 직접 조회한 값만 적습니다. ② 상업적 이용·수정·재배포가 허용되는 라이선스(퍼블릭 도메인·CC0)만 사용했습니다. ③ 출처를 확인할 수 없는 이미지는 쓰지 않았습니다. ④ 위험·위반 장면은 캡션 앞에 `〈교육용 위험·위반 사례 예시〉`를 붙여 교육 목적임을 화면에 표시합니다.

### 2-0. 교체 요약

| 항목 | 내용 |
|---|---|
| 교체 파일 | `assets/edu/` 10장 (gasmeter·forklift·silo·ghslabel·explosive·towercrane·woodframe·crane·loading·logyard) |
| 원본 | Wikimedia Commons 공개 파일 10건 (미국 정부기관 촬영물 9건 · CC0 1건)※ |
| 라이선스 | Public domain 9 · CC0 1 · CC BY 0 |
| 가공 | 16:9 크롭 후 **720×405 WebP(quality 84, method 6)** — 크롭 좌표는 매니페스트에 기록 |
| 다운로드·검증일 | 2026-12-12 (KST) |
| 해시 | 원본 파일 SHA-256과 교체 WebP SHA-256을 아래 표·매니페스트에 함께 기록 |
| 화면 표기 | CC BY 0건 — 10장 모두 표기 의무 없음(출처는 이 문서·매니페스트에 기록) |

※ 미국 정부기관(국방부·농무부·산림청·NIOSH 등)이 공무로 촬영해 퍼블릭 도메인으로 공개한 사진입니다.

### 2-1. 파일별 출처·라이선스 (원본 URL·제작자·라이선스·해시)

| 파일 | 장면 | 원본 파일 문서(Commons) | 직접 내려받기 URL | 제작자/기관 | 라이선스 | 라이선스 URL | 다운로드 | 원본 SHA-256 | 교체 WebP SHA-256 |
|---|---|---|---|---|---|---|---|---|---|
| `gasmeter.webp` | 밀폐공간·보일러·계측기 — 휴대용 복합가스측정기로 측정 | https://commons.wikimedia.org/wiki/File:SWOS_Engineering_Learning_Site_Pearl_Harbor_gas-free_engineering_training_150415-N-WF272-062.jpg | https://upload.wikimedia.org/wikipedia/commons/0/0c/SWOS_Engineering_Learning_Site_Pearl_Harbor_gas-free_engineering_training_150415-N-WF272-062.jpg | Petty Officer 2nd Class Diana Quinlan | Public domain | — | 2026-12-12 | `ea857d551636435c4cabafbb4cd8a5edbf2c58267fc47ca8637ec6b8ee5b2fc3` | `0ba10d98739d736e6dd77ef0e95596b434ed2bc45b64cfb51ebafb1aa46e4eae` |
| `forklift.webp` | 하역기계 — 창고에서 팔레트를 지게차로 인양 | https://commons.wikimedia.org/wiki/File:Workers_drive_Forklifts_laden_with_USAID_goods_inside_a_large_warehouse_-_20110826-FS-LSC-0138_-_Flickr_-_USDAgov.jpg | https://upload.wikimedia.org/wikipedia/commons/a/a5/Workers_drive_Forklifts_laden_with_USAID_goods_inside_a_large_warehouse_-_20110826-FS-LSC-0138_-_Flickr_-_USDAgov.jpg | U.S. Department of Agriculture | Public domain | — | 2026-12-12 | `906a490aca7bd293e5c6088420e71e78adafbad1587d41b1c95f3743ac438a76` | `71607c46a4f0114ea1531469291cee05a6c3ac57717819694e7101490a47c1a6` |
| `silo.webp` | 호퍼·저장탱크 — 저유 벽 덮개 작업(위험 사례) | https://commons.wikimedia.org/wiki/File:20250812-USDA-RD-VA-JGP-0032_(54721429263).jpg | https://upload.wikimedia.org/wikipedia/commons/b/bf/20250812-USDA-RD-VA-JGP-0032_%2854721429263%29.jpg | USDAgov | Public domain | — | 2026-12-12 | `07bd05c6eb5e19821afd4c348ea61806f3792c37a72963b639fbb9c08afdc8f5` | `fcb5b535fcc12b33cc43292aed3963d42d7a6d8dffc4ccd967a18ad42349585f` |
| `ghslabel.webp` | 유해물질 — 드럼 위험폐기물·인화성 경고표지 부착 | https://commons.wikimedia.org/wiki/File:Hazmat,_Civilians_and_government_contractors_supporting_the_mission_131015-F-EI671-010.jpg | https://upload.wikimedia.org/wikipedia/commons/c/c9/Hazmat%2C_Civilians_and_government_contractors_supporting_the_mission_131015-F-EI671-010.jpg | Tech. Sgt. Joselito Aribuabo (U.S. Air Force) | Public domain | — | 2026-12-12 | `dbeaa4c6af9e05f8c966d488ddaa11325cd91f72ca791a21ab04e9d1a0817f6d` | `a4da32d34e1f2fce2b81af59adb486ef4c909091ae04db9e1b5309a1fbb75a50` |
| `explosive.webp` | 폭발성·인화성 — 드럼에서 호스로 연료 이송 | https://commons.wikimedia.org/wiki/File:A_civilian_camp_worker_draws_fuel_from_storage_drums_at_U.S._Navy_Ice_Camp_Nautilus_in_the_Arctic_Ocean_during_Ice_Exercise_(ICEX)_2014_March_19,_2014_140319-N-RB579-011.jpg | https://upload.wikimedia.org/wikipedia/commons/5/5d/A_civilian_camp_worker_draws_fuel_from_storage_drums_at_U.S._Navy_Ice_Camp_Nautilus_in_the_Arctic_Ocean_during_Ice_Exercise_%28ICEX%29_2014_March_19%2C_2014_140319-N-RB579-011.jpg | MC2 Joshua Davies | Public domain | — | 2026-12-12 | `da6f8de2cb15bd2ab724bebc8dea3f2f45fcc43985801064e417bf247d173094` | `64cb88aa44eeab6d91f930b1e91f3b47c47c1de9b94bce90d0cc89303f39bea5` |
| `towercrane.webp` | 타워크레인 설치 — 지브 인양 중 작업자 탑승(위반 사례) | https://commons.wikimedia.org/wiki/File:Assembly_of_a_Liebherr_tower_crane_pic-001.JPG | https://upload.wikimedia.org/wikipedia/commons/a/a7/Assembly_of_a_Liebherr_tower_crane_pic-001.JPG | Alf van Beem | CC0 | http://creativecommons.org/publicdomain/zero/1.0/deed.en | 2026-12-12 | `520622bf83f7b5da1d6fec8dbe956d2305f4f9da37d3c49fe29dce0b030c2b35` | `4dbed763d242a15e3d85e6de89983824c1d9a56099482e83977ebc0e4654c9f1` |
| `woodframe.webp` | 목조건축 — 지붕 트러스 인양·벽체 위 작업 | https://commons.wikimedia.org/wiki/File:Trusses_LeBlanc_Construction.jpg | https://upload.wikimedia.org/wikipedia/commons/e/ee/Trusses_LeBlanc_Construction.jpg | National Institute for Occupational Safety and Health | Public domain | — | 2026-12-12 | `70c55cc540be6d557ffa83400dc52523eae37f42777443c18cc12bc31c3b313f` | `b0d5e283f53eabfad75b2b4742185816cb8b2367c6d7af7e24b2be6778476fb1` |
| `crane.webp` | 크레인 — 철제 거더 인양·유도 로프 작업(작업자 2명) | https://commons.wikimedia.org/wiki/File:180822-FS-Fishlake-SR-001_(45356833282).jpg | https://upload.wikimedia.org/wikipedia/commons/a/a4/180822-FS-Fishlake-SR-001_%2845356833282%29.jpg | Steve Rodriguez (Intermountain Forest Service, USDA Region 4 Photography) | Public domain | — | 2026-12-12 | `b26353227fc5a40bcdd8ac6688c1ba86ca3d7ad07cdce28fa6713872fda11527` | `6ecbc3d6232e98ccaac36a8055b39d358183f7c24dbb566d2c6b464147fe01cd` |
| `loading.webp` | 선박 화물 — 컨테이너 터미널 갠트리 크레인 | https://commons.wikimedia.org/wiki/File:Ship-to-shore_cranes_at_the_Davao_International_Container_Terminal.jpg | https://upload.wikimedia.org/wikipedia/commons/4/46/Ship-to-shore_cranes_at_the_Davao_International_Container_Terminal.jpg | ROBINSON NIÑAL/PPD | Public domain | — | 2026-12-12 | `b7b3a55e4207d939a2d1fdcdc5d845aefff941776005374fb85a17fee4ec2657` | `a879e8d99e8292abd21d55468ac971eebebfd330af87fd8e4270d8b2e821f0fd` |
| `logyard.webp` | 집재 — 집재기로 원목 묶음 인양 | https://commons.wikimedia.org/wiki/File:Roadside_hazard_tree_removal_(4844622108).jpg | https://upload.wikimedia.org/wikipedia/commons/d/d8/Roadside_hazard_tree_removal_%284844622108%29.jpg | Forest Service - Northern Region | Public domain | — | 2026-12-12 | `34f0a1fcee055fb7e16f4121f8b9ff99e62da1f7f3bc3902332ce775fcf9e021` | `b429ccd668c9e04173e07489fe5256107dea592c2fd07dccdb2587091d18d6b5` |

### 2-2. 파일별 캡션(화면 표기)과 원본 설명

| 파일 | 화면 캡션 | 원본 파일 설명(Commons) | 원본 크기 → 교체 크기 |
|---|---|---|---|
| `gasmeter.webp` | 휴대용 복합가스측정기로 산소·유해가스 농도를 확인하는 작업자 — 샘플링 호스를 연결해 측정하는 모습 | 150415-N-WF272-062 PEARL HARBOR (April 15, 2015) Damage Controlman 3rd Class Michael Lablue, assigned to the guided-missile destroyer USS O'Kane (DDG  | 1920×1324 → 720×405 |
| `forklift.webp` | 창고에서 팔레트를 지게차 마스트로 들어 올린 장면 — 운전자는 안전모와 형광조끼를 착용한 모습 | Crowley Logistics in Miami, FL on Friday, August 26, 2011 is one of three U.S. Agency for International Development (USAID) shipping and logistics fac | 1920×1416 → 720×405 |
| `silo.webp` | 〈교육용 위험 사례 예시〉 휠로더 포크로 덮개 비닐을 높이 든 채 벽면에서 비닐을 잡는 작업자 — 인양물 아래로 접근한 모습 | Bealeton, Va. – David Poot, an employee at Cool Lawn LLC., adjusts plastic sheets on silage bay walls to cover the silage once it's placed. The use of | 1920×1440 → 720×405 |
| `ghslabel.webp` | 안전모와 장갑을 착용한 작업자가 파란 드럼에 위험폐기물 표지와 인화성 경고표지를 붙이는 모습 | Chip Harris assists local government contractor Marino Menor label waste fuel drums at the 379th Air Expeditionary Wing in Southwest Asia, Oct. 15, 2013. | 7360×4912 → 720×405 |
| `explosive.webp` | 저장 드럼에 연결한 호스로 연료를 옮겨 담는 작업자 — 보안경과 장갑을 착용한 모습 | A civilian camp worker draws fuel from storage drums at U.S. Navy Ice Camp Nautilus in the Arctic Ocean during Ice Exercise (ICEX) 2014 March 19, 2014 | 1920×1278 → 720×405 |
| `towercrane.webp` | 〈교육용 위험·위반 사례 예시〉 타워크레인 지브를 이동식 크레인으로 인양하는 동안 작업자가 지브 위에 올라서 있는 장면 | Photographed in Leiden, The Netherlands. | 1920×1440 → 720×405 |
| `woodframe.webp` | 지상에서 조립한 지붕 트러스를 크레인으로 목조 골조 위에 올리는 장면 — 벽체 위 작업자는 안전대를 착용한 모습 | A set of trusses is assembled on the ground and then lifted by crane into place. Workers wearing personal fall arrest systems appropriately attached t | 1920×1440 → 720×405 |
| `crane.webp` | 크레인으로 철제 거더를 교량 위로 내리며, 유도 로프를 잡은 작업자와 거더 곁에서 위치를 맞추는 작업자 2명이 보이는 현장 | Second half of bridge on UM Creek being lowered in place, August 22, 2018. Forest Service photo by Steve Rodriguez. | 1600×900 → 720×405 |
| `loading.webp` | 컨테이너 터미널의 갠트리 크레인과 적재 컨테이너, 크레인 아래를 지나는 셔틀버스가 보이는 장면 | Ship-to-shore cranes at the Davao International Container Terminal in Panabo City. | 1920×1280 → 720×405 |
| `logyard.webp` | 숲 작업 현장에서 집재기(긴 붐·집게)로 원목 묶음을 들어 올리는 장면 — 집게 아래에 작업자 없음 | Trees killed by mountain pine beetles along Red Rock Road are stacked alongside the road in the Beaverhead-Deerlodge National Forest by a log loader w | 1920×1280 → 720×405 |

### 2-3. 장면 표기 원칙 — 사진과 설명의 일치

- 모든 교재 JSON의 사진 슬라이드는 **캡션·포인트·구성요소 표·나레이션이 실제 사진에 보이는 것만** 설명하도록 다시 썼습니다. 사진에 없는 설비·행동(예: 반응기·게이지·사일로 내부 진입)은 문장에서 삭제했습니다.
- 6차 보완에서는 사진을 쓰는 장면 슬라이드 **180곳**을 사진 내용에 맞춰 다시 지정·수정했습니다(정기교육 근로자 12교시·관리감독자 16교시의 사진-주제 불일치, 실무과정 4과목 16교시의 사진↔표 불일치, 작업과정 17과목의 표 불일치).
- 위험·위반이 보이는 사진 2건은 화면에서 교육 목적을 명시했습니다.
  - `silo.webp`: 휠로더 포크가 높이 든 덮개 비닐 아래로 작업자가 접근 → `〈교육용 위험 사례 예시〉`
  - `towercrane.webp`: 인양 중인 지브 위에 작업자가 올라서 있음 → `〈교육용 위험·위반 사례 예시〉`
- 나머지 8장은 위험 행동을 주제로 한 사진이 아니므로 표기 없이 장면 설명만 적었습니다. `crane.webp`는 위험 행동을 주제로 삼은 사진은 아니지만, 화면에 보이는 작업자가 **2명**이고 그중 **한 명이 거더 아래 물가**에 서 있어 구성요소 표에 `작업자 2명의 위치 — 한 명은 거더 아래, 한 명은 거더 밖` 행으로 위험 지점(인양물 밑 접근)을 표시했습니다.

### 2-4. 과정별 사진 선택 근거 — `loading-machine`(운반·하역기계)과 `crane`(크레인 양중)

배경: 6차 보완에서 사진 10장을 공개 자료로 교체한 뒤, "이 과정에 왜 이 사진을 골랐는가"가 문서에 남아 있지 않다는 지적이 있었습니다. 아래는 해당 과정이 실제로 쓰는 파일과 선택 기준입니다.

**`loading-machine`(제13호 · 운반용 등 하역기계 5대 이상 사업장의 하역 작업 · 8교시 작업과정)**

| 쓰는 곳 | 파일 | 이유 |
|---|---|---|
| 과정 카드(목록 썸네일) | `forklift.webp` | 과정 제목의 대상 기계(지게차)가 화면 절반을 차지해 **어떤 과정인지 즉시 읽힘**. 마스트로 팔레트를 높이 든 상태 + 안전모·형광조끼 착용 운전자 + 뒤쪽 다른 지게차까지 한 장에 들어와 '하역기계 5대 이상' 취지와 맞음 |
| 장면 슬라이드 4/15 (8교시 전부) | `loading.webp` | 하역 **작업장 전체**를 보여 줌 — 선박-육상 갠트리 크레인 2기, 적재 컨테이너, 부두 통로를 지나는 셔틀버스, 선박 선체. 교시 주제(작업 범위·법령·위험 메커니즘·점검·안전작업방법·보호구·비상대응·사고사례 8교시)가 모두 "하역기계 주변의 통행·하중"을 다루므로, 기계 한 대 클로즈업보다 **하역 동선과 차량 통행이 함께 보이는 사진**이 교시 내용을 설명하기에 맞음 |
| 채택하지 않은 후보 | `stacking.webp`(적재), `silo.webp`(사일로 덮개), `towercrane.webp`(타워크레인 설치) | `stacking`은 하역기계가 아닌 손작업 적재가 주제이고, `silo`·`towercrane`은 다른 과정 주제이며 `towercrane`은 위반 사례 표기가 필요한 사진이라 이 과정의 '정상 작업 장면' 설명에 쓰지 않음 |
| `forklift.webp`를 장면 슬라이드에 쓰지 않은 이유 | — | 창고 안 지게차 1대 중심 장면이라, 이 과정이 요구하는 **부두·창고의 차량 통행, 화물 적재 단, 크레인 하부 접근** 같은 하역 작업장 위험을 한 화면에 담지 못함. 카드에서는 기계 종류를 보여 주는 역할로만 사용 |

화면에 **보이는 것**: 갠트리 크레인 2기(스프레더 포함), 적재 컨테이너, 부두 통로를 지나는 셔틀버스(운전자·탑승자 보임), 오른쪽 선박 선체, 부두 조명·통로.
화면에 **없는 것**(그래서 표에 '확인 항목'으로만 적음): 스프레더 결속 상태 클로즈업, 작업자 개별 보호구 식별(원거리), 크레인 운전실 내부.

**`crane`(제14호 · 1톤 이상 크레인 양중 · 8교시 작업과정)** — `crane.webp`(미 산림청 Steve Rodriguez, 퍼블릭 도메인)

- 화면에 보이는 것: 이동식(러프터레인) 크레인의 **붐과 인양 줄**, 슬링으로 매단 **철제 거더**, **작업자 2명**(오른쪽 주황 조끼 작업자는 유도 로프 1가닥을 잡고 다른 팔을 들어 올린 자세, 왼쪽 노란 조끼 작업자는 거더 아래 물가에서 거더 곁에 섬), **아웃트리거 받침판을 깐 지반**, 교량 하부 거푸집·물길.
- 화면에 없는 것: 훅 블록(화면 위쪽 밖), 크레인 운전자, 인양물 무게·정격하중 표시 — 그래서 구성요소 표의 위험 칸은 '확인 항목'으로 적었습니다.
- 선택 이유: 양중 작업의 3요소(크레인·인양물·사람)가 한 화면에 있고, 작업자 2명의 위치 차이(거더 아래/거더 밖)를 그대로 설명할 수 있어 '인양물 밑 접근' 교육에 적합합니다.

### 2-5. 재배포·수정 조건

- **Public domain 9건**: 출처 표기 의무 없음(표기는 관행상 유지). 상업적 이용·수정·재배포 모두 가능.
- **CC0 1건**(`towercrane`): 권리 포기 선언으로 상업적 이용·수정·재배포 가능, 표기 의무 없음.
- **CC BY 2.0 0건**: 6차 보완에서 CC BY 2.0 사진(`ghslabel`, PEO ACWA)을 퍼블릭 도메인 사진으로 교체해, 교재 사진 10장의 라이선스 구성이 **퍼블릭 도메인 9 · CC0 1**로 통일되었습니다. 저작자 표시 의무가 있는 사진은 없습니다.
- 크롭·리사이즈한 파일도 위 조건이 그대로 적용됩니다. 라이선스 원문은 위 표의 라이선스 URL에서 확인할 수 있습니다.

### 2-6. 교체·검증 기록

- 2026-12-12: Wikimedia Commons API로 파일별 라이선스·제작자·원출처를 직접 조회 → 16:9 크롭·720×405 WebP 변환 → `docs/edu-photo-sources-2026-12-12.json`에 원본/결과 SHA-256 기록 → `scripts/verify_edu_symbols_qa.py`가 파일 해시·라이선스 표기·캡션 일치를 매 실행마다 재검증.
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
- **사진 10장(공개 자료 교체)**: 2026-12-12 Wikimedia Commons API로 10개 파일의 라이선스·제작자·원출처를 조회해 확인(2-1 표). 16:9 크롭 후 720×405 WebP로 저장하고 원본·결과 SHA-256을 `docs/edu-photo-sources-2026-12-12.json`에 기록. AI 생성 사진은 0장입니다.
- **법령 텍스트**: law.go.kr 현행 조문(2026-12-08 시행본)과 대조해 인용 조문·주체·제목 확인 — 산업안전보건법 제111조(제공: 양도·제공하는 자), 제114조(게시 및 교육: 취급하는 사업주) 원문 대조 완료
- **PPTX**: 정기교육(근로자) 제8교시·법령 제4교시를 새 사진·새 캐시 버전으로 다시 생성해 9번째 슬라이드(7/15)에 1600×640 PNG가 삽입된 것을 확인 — 증거물은 저장소 `docs/qa-evidence-2026-12-12/`에 함께 커밋(`pptx_slide09_20261212-cc0.png`, `pptx_embedded_ghs_20261212-cc0.png`)

---

## 6. 채용 시 교육 2~8교시 현장 사진 21장 — 사용자 제공 · AI 생성 (2026-12-14)

앞의 2절 표기 원칙 ③(AI 생성물은 교육자료 사진으로 쓰지 않는다)에 대한 **예외**로, 사이트 소유자가 직접 생성해 제공한 사진 21장을 채용 시 교육(hire8) 2~8교시에 넣었습니다. 사진마다 캡션에 `(교육용 이미지 · AI 생성)`을 붙여 AI 생성 이미지임을 화면에서 바로 알 수 있게 했습니다.

| 항목 | 내용 |
|---|---|
| 적용 파일 | `assets/edu/onboarding/hire-02-1.webp` ~ `hire-08-3.webp` (21장, 1344×756, 16:9, WebP 품질 84) |
| 연결 위치 | `data/edu/common.json` → `courses.hire8.modules[1..7]`(제2~8교시) 각 3슬라이드 |
| 원본 | 사용자가 2026-12-13에 제공한 21장(교시-순번 이름으로 정리, 보관: `deliverables/2026-12-13-hire8-photos/raw/`) |
| 생성 | Gemini 이미지 생성 기능으로 사용자가 직접 생성 — 생성 프롬프트는 전달받지 않아 기록하지 않음 |
| 가공 | 우측 하단 Gemini 워터마크(4갈래 별, 중심 1224·635.5px, 팔 끝 반지름 약 24.5px)만 스팟 리터치로 제거. 마름모 마스크(반지름 26.5px)·OpenCV inpaint(TELEA)·주변에서 측정한 미세 노이즈 순. 자르기 없음(원본 1344×756 유지) |
| 표기 | 캡션마다 `(교육용 이미지 · AI 생성)` 병기 (예: `국소배기장치 후드 점검과 방진마스크 — … (교육용 이미지 · AI 생성)`) |
| 권리 | 사용자가 직접 생성·제공하고 사이트 적용을 승인한 이미지. 공개 라이선스(PD·CC0) 자료가 아니므로 위 2절 사진 10장과 구분해 기록 |
