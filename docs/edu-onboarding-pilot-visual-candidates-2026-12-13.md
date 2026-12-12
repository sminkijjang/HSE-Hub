# 채용 시 교육 제1교시 — 사진 교체용 시각자료 후보 조사 (무료 라이선스 + 생성 미리보기)

- 조사일: 2026-12-13 (Asia/Seoul) · 브랜치 `feat/edu-onboarding-pilot` · Draft PR #9
- 목적: 4·7·12장을 **권리가 확인된 사실적 사진**으로 바꿀 수 있는지 확인하고, 구매·적용 전에 미리보기를 확보하는 것
- 상태: **rev.7(2026-12-13)에서 3장을 실제 적용했습니다** — 손 자세·표시등 보정 후 16:9 WebP로 `assets/edu/onboarding/`에 넣고 4·7·12장에 연결했습니다. 유료 구매는 하지 않았습니다. 생성 기록·해시·표기는 `docs/edu-onboarding-pilot-media-credits.md`.
- 지시 변경: 유료 스톡(크라우드픽·유토이미지·어도비스톡·셔터스톡) 조사는 사용자 지시로 **중단**하고, 무료 라이선스 후보 확인 + 생성 미리보기로 전환했습니다.

## 1. 결론 요약

| 조건 | 무료 스톡에서 찾았나 | 판정 |
|---|---|---|
| ① TBM·작업 전 안전교육 (대한민국 현장·한국인·한국어 표지·무로고) | **없음** | 무료 스톡의 산업 사진은 동남아·아프리카·러시아·유럽 현장이 대부분이고, 한국어 안전표지가 걸린 국내 현장 사진은 검색으로 확인되지 않았습니다. 가장 가까운 후보도 국적·표지가 맞지 않아 **부적합** |
| ② 설비 안전점검·비상정지 (국내 제조, 회전체 옆 장갑 없음, 무로고) | **없음** | 비상정지 버튼·방호덮개 장면 자체가 드물고, 확인한 후보 2장은 **기업 로고가 크게 보이거나** 회전체 위험점에 손이 가까운 구도였습니다 |
| ③ 보호구 4종 한 컷 (안전모·보안경·안전장갑·안전화, 무로고) | **부분** | 낱개 정물은 있으나 4종을 한 컷에 담은 무료 사진은 확인되지 않았습니다. 4종을 각각 따로 쓰면 표·캡션과 1:1 대응이 깨집니다 |

→ 그래서 3장 모두 **생성 미리보기**로 확보했습니다(§4). 무료 스톡 후보는 §3에 근거와 함께 남겼습니다.

## 2. 무료 라이선스 약관 확인 (상업적 사용·수정·웹 배포)

| 출처 | 라이선스 | 상업적 사용 | 수정 | 웹·인쇄 배포 | 제한 | 근거 URL |
|---|---|---|---|---|---|---|
| Pixabay | Pixabay Content License | 허용 | 허용 | 허용(교육자료·웹 포함) | 원본을 실질적으로 바꾸지 않고 **단독으로 판매·재배포 금지**, 상표·로고가 보이면 상품화 금지, 오도하는 사용 금지 | <https://pixabay.com/service/license-summary/> |
| Pexels | Pexels License | 허용 | 허용 | 허용(웹사이트·블로그·앱·인쇄물) | **변형 없이** 판매·재배포 금지, 다른 스톡 플랫폼 재배포 금지, 인물을 부정적으로 묘사 금지, 보증·제휴 암시 금지 | <https://www.pexels.com/license/> |
| Unsplash | Unsplash License | 허용 | 허용 | 허용 | 변형 없이 판매 금지, 유사 서비스 재현 목적의 수집 금지, 상표·초상권은 별도 | <https://unsplash.com/license> · <https://help.unsplash.com/en/articles/2612315-can-i-use-unsplash-images-for-personal-or-commercial-projects> |
| 공유마당·공공누리 | CC0 / 공공누리 제1유형 | 허용 | 허용 | 허용 | 출처표시(제1유형) 조건, 제4유형은 상업·변경 금지 | <https://creativecommons.org/publicdomain/zero/1.0/deed.ko> · <https://www.kogl.or.kr> |

- 세 사이트 모두 **출처 표기가 의무가 아닙니다**(권장). 다만 교안에는 출처를 남기는 편이 안전합니다.
- 공통 주의: 라이선스는 **사진작가의 저작권만** 정리합니다. 사진 안의 **상표·로고·인물 초상권**은 별도라서, 산업 사진은 로고가 보이면 쓰지 않는 것이 안전합니다.

## 3. 무료 스톡 탐색 결과 (조건별)

검색은 Pixabay·Pexels에서 `korean factory`, `korean worker safety`, `safety training factory`, `safety helmet gloves goggles safety shoes`, `emergency stop` 등으로 했고, 후보는 사진 페이지 설명과 **내려받은 미리보기 실물**로 확인했습니다.

| 조건 | 후보(출처) | 실물 확인 | 판정 |
|---|---|---|---|
| ① | Pexels 35082108 「Industrial Safety Training Session in Factory」 <https://www.pexels.com/photo/industrial-safety-training-session-in-factory-35082108/> | 흰 안전모 강사가 파란 작업복 작업자들에게 교육하는 구도는 좋으나 **현장·작업자가 아프리카(콩고) 산업현장**이고 표지판이 없습니다 | 부적합(대한민국 조건) |
| ① | Pexels 32845683 「Industrial Workers in Safety Gear at Steel Factory」 <https://www.pexels.com/photo/industrial-workers-in-safety-gear-at-steel-factory-32845683/> | 러시아 제철소. 배경 배너가 **키릴 문자**이고 작업자가 장갑을 낀 채 손을 들고 있습니다 | 부적합(국내·표지) |
| ② | Pexels 19895881 「Factory Worker in a Safety Helmet」 <https://www.pexels.com/photo/factory-worker-in-a-safety-helmet-19895881/> | 안전모·보안경 착용은 맞지만 **헬멧·조끼에 기업 로고(TAL ENERGI)**가 선명하고, 손이 설비 위험점 가까이 있습니다 | 부적합(무로고·안전거리) |
| ② | Pexels 19544232 「Factory Worker Reading the Manual」 <https://www.pexels.com/photo/factory-worker-reading-the-manual-19544232/> | 설명상 설비 점검 장면이나 국적·로고·장갑 여부를 확정할 수 없습니다 | 보류 |
| ③ | Pixabay 1683644 「Clear safety goggles」 <https://pixabay.com/photos/goggles-protection-1683644/>, 2915451 「Safety helmet with visor」 <https://pixabay.com/photos/hard-hat-helmet-gardening-mow-2915451/> | 낱개 정물. 4종을 한 컷에 담은 사진은 검색으로 확인되지 않았습니다 | 부적합(한 컷 구성) |

- 내려받은 후보 미리보기(검수용, 저장소 아님): `downloads/pr9-free-stock/pexels-35082108.jpg`, `pexels-32845683.jpg`, `pexels-19895881.jpg`
- 공유마당의 EBS CC BY 4.0 사진도 다시 확인했으나, rev.5에서 정리한 대로 교육·보호구 4종 장면이 없습니다(이유와 실측값은 `docs/edu-onboarding-pilot-photo-candidates-2026-12-13.md`).

## 4. 생성 미리보기 3장 (사실적 사진 스타일)

- 저장 위치: `deliverables/2026-12-13-pr9-photo-preview/` — **저장소에 넣지 않았습니다**(미리보기 전용, 적용 금지).
- 규격: 1536×1024 PNG(3:2). 교안 그림 틀은 16:9이므로 적용 시 위아래 크롭이 필요합니다.
- 검수: 3장 모두 `read_file`로 직접 확인 — **깨진 한글 0, 기업 로고 0, 회전체 옆 장갑 0, 실제 사고사진 느낌 없음**.

| 파일 | 장면 | 확인한 것 |
|---|---|---|
| `01-tbm-briefing.png` | 국내 제조 현장, 남색 작업복·반사띠, 흰·노란 안전모 턱끈, 감독자가 체크리스트 클립보드, 작업자 한 명이 손을 들어 질문 | 벽면 표지 **`안전모 착용`·`출입금지`가 정확한 한글**로 렌더, 로고 없음, 방호된 설비, 한국인 작업자 |
| `02-estop-inspection.png` | 국내 공장, 작업복·흰 안전모·보안경, **맨손**, 방호울 밖에서 노란 기둥의 빨간 비상정지 버튼을 누름, 덮개 안쪽 회전 롤러, 정지 표시 램프, 노란 바닥선 | 손에 **장갑 없음**, 버튼 라벨 **`비상정지` 정확한 한글**, 로고·사고 묘사 없음, 회전체는 방호울 안쪽 |
| `03-ppe-4items.png` | 회색 작업대 위 정물: 흰 안전모(턱끈)·보안경·회색 안전장갑 한 켤레·검정 안전화 한 켤레 | 4종이 한 컷, **글자·로고 없음**, 사람·회전 설비 없음, 장갑은 밀착형(헐거운 면장갑 아님) |

- 생성 프롬프트 요지: ① "Korean manufacturing plant, morning TBM, navy uniforms, hard hats with chin straps, clipboard checklist, wall sign reading 안전모 착용·출입금지, no logos" ② "Korean worker, bare hands, fixed guard fence, red emergency stop on yellow post, rollers behind guard, machine stopped, label 비상정지, no gloves, no logos, no accident" ③ "top-down PPE still life, white hard hat with chin strap, clear safety glasses, snug gray-blue gloves, black steel-toe boots, no text, no logos".
- **투명하게 밝힙니다**: 생성 도구(`images`)의 **이용약관·상업적 사용·재배포 조건은 이번 조사에서 확인하지 못했습니다.** 실제 적용 전에 (가) 도구 약관의 상업적 이용 허용 범위, (나) AI 생성물 표시 의무(국내 인공지능 기본법 시행 논의 포함), (다) 사내 배포 시 'AI 생성 이미지' 표기 필요 여부를 확인해야 합니다.

## 5. 승인 후 적용 시 필요한 작업 (rev.7에서 완료)

1. ✅ 4·7·12장 `board.image`를 새 파일로 바꾸고 **캡션을 `(교육용 이미지 · AI 생성)`으로 되돌렸습니다**(3/3).
2. ✅ 16:9(1536×864) 크롭 후 WebP로 `assets/edu/onboarding/`에 넣었습니다. PPT 삽입은 사진용 경로(1200×675 JPEG, 장면 1400×788)로 바뀌어 표지·p06·p09·p14 모두 비율 차이 0.06% 이하입니다.
3. ✅ `audit_grep.py`의 캡션 검사를 `(교육용 이미지 · AI 생성)` 3/3으로 바꾸고, 증거(웹·PPTX 렌더·레이아웃 180행)를 다시 뽑았습니다.
4. ✅ 이번에도 **`main` 병합·Production 배포·제2~8교시 확대는 하지 않았습니다**(Draft PR #9 유지).
