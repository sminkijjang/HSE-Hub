# 채용 시 교육 제1교시 — 국내 공공사진 후보·라이선스 조사 기록 (rev.6)

- 조사일: 2026-12-13 (Asia/Seoul) · 브랜치 `feat/edu-onboarding-pilot` · Draft PR #9
- 목적: AI 사진 3장(4·7·12장)을 권리·해상도·장면이 확인된 대한민국 공공 사진으로 바꿀 수 있는지 확인한 기록
- 결론(rev.5 → rev.7): **공공사진은 쓰지 않았습니다.** 4·7·12장은 rev.5에서 직접 제작한 SVG 도해로, rev.7에서 검수한 AI 생성 사진 3장으로 바뀌었습니다(`docs/edu-onboarding-pilot-media-credits.md`). 이 문서는 "왜 공공사진을 쓰지 않았는지"를 실측값과 함께 남기는 기록이며, 후보 목록 JSON은 그대로 유지합니다.
- 기계 판독용 목록: `docs/qa-evidence-onboarding-2026-12-13/photo-candidates/photo_candidates.json`
- 미리보기: rev.6에서 **제거**했습니다(미채택 제3자 사진을 저장소 병합 대상에 남기지 않기 위함). 옛 파일명은 `photo_candidates.json`의 `preview_removed`에 남겼습니다.

## 1. rev.5에서 고친 것 (rev.4 표기의 오류)

| # | rev.4 표기 | rev.5 정정 | 근거 |
|---|---|---|---|
| 1 | 후보 1 장면 "**한국인** 작업자 **3명**" | "작업자 **4명**(앞 3명·뒤 1명). 국적은 확인 불가 — 촬영지 현지인으로 보임" | 미리보기 원본을 직접 확인. 앞 3명 뒤에 1명이 더 있고, 얼굴·작업복으로 국적을 단정할 수 없음 |
| 2 | 후보 1 "해상도 1920×1080" | "원본 실측 **1920×1080**(2,569,974 bytes, SHA-256 `01c1b3c7`(앞 8자리))" | 내려받은 원본 PNG를 PIL로 측정. 미리보기는 1280×720 |
| 3 | 후보 2·4·5 "해상도 1920×1080" | "공유마당 상세 **표기값** 1920×1080, 원본 미다운로드(**실측 아님**)" | 상세페이지의 `이미지저작물 해상도` 항목. 원본 파일은 받지 않음 |
| 4 | 후보 5 "**기증저작물**(교육 목적 한정)" | "상세페이지 **이용조건 표기 없음** → 자유이용 근거 없음" | 2026-12-13 상세페이지 확인 시 이용조건 칸이 비어 있었음. 기증저작물이라는 서술은 근거를 확인하지 못해 뺌 |
| 5 | 후보 6 "해상도 **외부 원문**" | "공유마당에 원본·해상도 없음(국립민속박물관 e뮤지엄 외부 연결). **해상도 미측정** — 라이선스 불명으로 사용 대상 제외" | 공유마당 상세페이지: 저작자 미상, 이용조건 표기 없음, 원문은 외부 사이트 |
| 6 | 후보 7·8·9·10·11 "해상도" | Commons API `imageinfo` **실측값**으로 확인(변동 없음) | 아래 표의 수치는 API가 돌려준 원본 픽셀 |
| 7 | 후보 12 "해상도 —" | "**해상도 미측정** — 기사 사진은 텍스트 라이선스에서 제외되어 내려받지 않음" | 정책브리핑 라이선스 문구: 텍스트에 한하여 공공누리 1유형 |
| 8 | 후보 1 부적합 사유 "해외 **사막**" | "모래 지반의 **해외 건설현장**, 작업복에 시공사 상표(KCC E&C) 패치, 흰 안전모에 헤드램프" | 미리보기 확인. 사막이라는 단정 대신 화면에 보이는 사실만 적음 |

## 2. 후보 목록 (실측·표기 구분)

| # | 후보 | 출처·저작자 | 라이선스 | 해상도(성격) | 장면 | 판정 |
|---|---|---|---|---|---|---|
| 1 | [EBS_건설_건축가_직업_0002](https://gongu.copyright.or.kr/gongu/wrt/wrt/view.do?wrtSn=13002502&menuNo=200018) | 공유마당 · 한국교육방송공사(2015) | CC BY 4.0 | 1920×1080 (**원본 실측**) | 안전모를 쓴 작업자 4명(앞 3·뒤 1)이 모래 지반의 해외 건설현장에서 도면·서류를 확인 | 부적합 — 대한민국 현장 아님, 시공사 상표 패치 |
| 2 | [EBS_건설_건축가_직업_0003](https://gongu.copyright.or.kr/gongu/wrt/wrt/view.do?wrtSn=13002503&menuNo=200018) | 공유마당 · 한국교육방송공사(2015) | CC BY 4.0 | 1920×1080 (**표기값**, 원본 미다운로드) | 같은 현장, 작업자 4명이 서서 대화 | 차순위 — 지시·서류 장면 없음 |
| 3 | [EBS_공업_생산_산업_0010](https://gongu.copyright.or.kr/gongu/wrt/wrt/view.do?wrtSn=13005856&menuNo=200018) | 공유마당 · 한국교육방송공사 | CC BY 4.0 | 1920×1080 (**원본 실측**) | 조선소 선체 아래 용접·취부 | 부적합 — 기계 방호·비상정지 장면 아님 |
| 4 | [EBS_건설_건축가_직업_0001](https://gongu.copyright.or.kr/gongu/wrt/wrt/view.do?wrtSn=13002501&menuNo=200018) | 공유마당 · 한국교육방송공사 | CC BY 4.0 | 1920×1080 (**표기값**, 원본 미다운로드) | 작업자가 배관 밸브 조작 | 부적합 — 해외기업(ADA OIL) 로고 노출 |
| 5 | [산업시설_석유_화학공장37](https://gongu.copyright.or.kr/gongu/wrt/wrt/view.do?wrtSn=13072896&menuNo=200018) | 공유마당 · 한국교육방송공사 | **이용조건 표기 없음** | 1920×1080 (**표기값**, 원본 미다운로드) | 배관 앞 작업자 2명 | 불가 — 자유이용 근거 없음 |
| 6 | [안전화](https://gongu.copyright.or.kr/gongu/wrt/wrt/view.do?wrtSn=12012573&menuNo=200018) | 공유마당(외부 연계) · 국립민속박물관 e뮤지엄 | **표기 없음(저작자 미상)** | **미측정**(공유마당에 원본 없음) | 안전화 단품 | 불가 — 라이선스 불명, 4종 세트 아님 |
| 7 | [HANMI_Semiconductor_Factory_1.png](https://commons.wikimedia.org/wiki/File:HANMI_Semiconductor_Factory_1.png) | Wikimedia Commons · Superb1557348 | CC0 | 1920×1035 (**Commons API 실측**) | 반도체 공장 외관, 대형 로고·글자 | 부적합 — 외관·로고, 작업자·설비 없음 |
| 8 | [강화도 직조공장.jpg](https://commons.wikimedia.org/wiki/File:%EA%B0%95%ED%99%94%EB%8F%84_%EC%A7%81%EC%A1%B0%EA%B3%B5%EC%9E%A5.jpg) | Commons · 한국정책방송원 | KOGL 제1유형 | 602×473 (**Commons API 실측**) | 직조공장 내부(1960년대 흑백) | 부적합 — 720px 폭 미만, 사료 사진 |
| 9 | [HardHat.jpg](https://commons.wikimedia.org/wiki/File:HardHat.jpg) | Commons | CC0 | 1895×1981 (**Commons API 실측**) | 안전모 단품 | 부적합 — 1종만 |
| 10 | [White Hard hat and grey gloves.jpg](https://commons.wikimedia.org/wiki/File:White_Hard_hat_and_grey_gloves.jpg) | Commons | CC BY-SA 4.0 | 5184×2920 (**Commons API 실측**) | 안전모+장갑 2종 | 불가 — 동일조건변경허락(SA), 2종만 |
| 11 | Dogok-ri·Meiwa 롤러·Euroform 자재(Jeebeen CC0 3건) | Commons · Jeebeen | CC0 | 3024×4032 (**Commons API 실측**, 3건 동일) | 국내 건설현장 장비·자재 | 부적합 — 사람·교육·방호장치 없음 |
| 12 | [건설현장 '안전교육' 직접 받아봤다](https://www.korea.kr/news/policyNewsView.do?newsId=148793489) | 대한민국 정책브리핑 | 텍스트에 한하여 공공누리 1유형(사진 제외) | **미측정**(사진 내려받지 않음) | 기초안전보건교육 교실·보호구 설명 | 불가 — 사진은 별도 허락 필요 |

### 2.1 실측값 상세

| 후보 | 원본 파일 | 바이트 | SHA-256 |
|---|---|---|---|
| 1 | `EBS_건설_건축가_직업_0002.png` (1920×1080) | 2,569,974 | `01c1b3c738d822c370be5980a02f50ff95dfd5d72bc763f8e45633da2b9e0bdb` |
| 3 | `EBS_공업_생산_산업_0010.png` (1920×1080) | 2,836,528 | `476350010c665c17f70637f9afc8ae389832792f0f84dff24e2be766f7894cf8` |
| 7 | `HANMI_Semiconductor_Factory_1.png` (1920×1035) | 2,787,356 | `32e512da8e9f0f62e7fdf3c57169c38c254287e842a044d37486580e2ba52dc7` |
| 8 | `강화도 직조공장.jpg` (602×473) | 75,553 | Commons API `imageinfo` |
| 9 | `HardHat.jpg` (1895×1981) | 609,499 | Commons API `imageinfo` |
| 10 | `White Hard hat and grey gloves.jpg` (5184×2920) | 7,292,928 | Commons API `imageinfo` |
| 11 | Dogok-ri (3024×4032) | 3,714,302 | Commons API `imageinfo` |
| 11 | Meiwa 롤러 (3024×4032) | 2,996,206 | Commons API `imageinfo` |
| 11 | Euroform (3024×4032) | 2,487,190 | Commons API `imageinfo` |

- 미리보기 3장(`ebs_construction_tbm_1280.jpg`, `ebs_shipyard_1280.jpg`, `hanmi_factory_1280.jpg`)은 원본을 1280폭으로 줄인 파일이었으며(1280×720·1280×720·1280×690), rev.6에서 증거 폴더에서 제거했습니다. 표의 해상도는 **미리보기가 아니라 원본** 기준입니다.

## 3. 라이선스 원문 근거

- 공유마당 CC BY: 상세페이지 "한국교육방송공사 의 「EBS_건설_건축가_직업_0002」 은 CC BY 라이선스로 제공됩니다." 라이선스 전문 <https://creativecommons.org/licenses/by/4.0/deed.ko>. 공공누리 제1유형(출처표시)과 같은 조건으로 상업적 이용·변경이 허용됩니다.
- 정책브리핑: 기사 하단에 "이 자료는 텍스트에 한하여 공공누리 제1유형(출처표시)의 조건에 따라 이용할 수 있습니다. 텍스트를 제외한 사진·이미지는 정책브리핑이 저작권을 보유하고 있지 않으므로 허락을 받아야 합니다"라고 적혀 있습니다(<https://www.korea.kr>).
- 고용노동부: "공공누리 표시가 부착된 저작물인지 확인한 이후에 자유이용하시기 바랍니다. 공공누리가 부착되지 않은 자료는 담당자와 사전에 협의해야 합니다"(<https://www.moel.go.kr/site/copyright/copyrightList.do>).
- KOSHA 기초안전보건교육 표준교재: 공공데이터포털 이용허락범위가 "출처표시, 상업적 이용금지, 변경금지(제4유형)"입니다(<https://www.data.go.kr/data/15100616/fileData.do>). 자르기·리사이즈가 허용되지 않습니다.

## 4. 항목별 판정

| 대상 | 필요한 장면 | 찾은 것 | 판정 |
|---|---|---|---|
| ① 안전교육 / 작업 전 TBM | 한국인 관리자·작업자가 교육 또는 TBM | 후보 1·2(해외 현장), 후보 12(교실이지만 사진 권리 불가) | **미충족** — 대한민국 현장·교육 장면을 권리와 함께 만족하는 사진 없음 |
| ② 산업현장 / 제조·기계 방호 | 제조 설비와 방호장치·비상정지 | 후보 3(조선소 용접), 7(외관), 11(장비·자재) | **미충족** — 기계 방호·비상정지 장면 없음 |
| ③ 안전보호구 4종 | 안전모·보안경·장갑·안전화를 함께 보여주는 사진 | 후보 9(안전모 단품), 10(안전모+장갑, SA) | **미충족** — 4종 세트 사진 없음 |

## 5. 결론과 조치

1. 공공사진으로 3장을 채우지 못했습니다. ①은 장면이 해외 현장이고, ②·③은 권리·장면을 함께 만족하는 사진이 없습니다.
2. 사용자 지시(2026-12-13)에 따라 공공사진은 쓰지 않았습니다. 세 장면은 rev.5에서 직접 제작한 SVG 도해로 바꿨고, rev.7에서 사용자 승인에 따라 **검수한 AI 생성 사진 3장**으로 다시 교체했습니다. 캡션·나레이션·표는 사진과 일치시켰습니다(`docs/edu-onboarding-pilot-media-credits.md`).
3. 이 문서의 후보는 **사용하지 않았습니다.** 저장소에 후보 원본을 커밋하지 않았고, 미리보기 3장만 증거로 남겼습니다.
4. 다음 교시로 확장할 때도 같은 기준(대한민국 현장, 권리 확인, 해상도 실측, 장면 일치)으로 후보를 먼저 조사합니다.

## 6. 재현

```bash
# Commons 원본 크기·라이선스 (API)
python3 - <<'PY'
import json, urllib.parse, urllib.request
title = "File:HardHat.jpg"
url = ("https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo"
       "&iiprop=size|extmetadata&titles=" + urllib.parse.quote(title))
req = urllib.request.Request(url, headers={"User-Agent": "HSE-Hub-QA/1.0"})
d = json.load(urllib.request.urlopen(req, timeout=30))
for p in d["query"]["pages"].values():
    ii = p["imageinfo"][0]
    print(ii["width"], ii["height"], ii.get("size"), ii["extmetadata"].get("LicenseShortName", {}).get("value"))
PY

# 공유마당 상세페이지의 '이미지저작물 해상도'·'이용조건'은 페이지에서 직접 확인
```
