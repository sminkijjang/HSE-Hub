# 채용 시 안전보건교육 제1교시 시범 교안 — 제작·검증 보고 (rev.4)

- 작성일: 2026-12-13 (rev.4) · 브랜치 `feat/edu-onboarding-pilot` · Draft PR #9
- 대상: `data/edu/common.json` → `courses.hire8.modules[0]` (제1교시 · 안전보건 법령과 근로자의 권리·의무)
- 기준: 최신 `main` = `19a4234` (PR #7 병합본) 위로 rebase된 브랜치
- 이번 개정: rev.4 보완 7개 지시 반영. **`main` 병합·Production 배포·제2~8교시 확대는 하지 않았습니다.** (Draft 유지, PR #8 작업 폴더 `tmp/hse-hub-pr8-rebase` 미접촉)
- 검증 증거: `docs/qa-evidence-onboarding-2026-12-13/` — **파일 168개 / 31.5MB**, 목록·해시는 `MANIFEST.json`

## 요약

| # | rev.4 지시 | 결과 |
|---|---|---|
| 1 | AI 사진 3장 → 권리 확인 대한민국 현장 사진 교체(또는 후보·라이선스 먼저 보고) | ⚠️ **후보 보고 경로** — 6개 채널 재탐색, 후보 12건 문서화. ① TBM 후보(EBS, CC BY 4.0, 1920×1080) 1건은 장면·권리 충족, ② 기계 방호·③ 보호구 4종은 조건 충족 사진 없음 → **교체 미적용**, 후보·라이선스 보고(1항) |
| 2 | 실제 화면 캡션에 AI 생성 여부 정확 표시 | ✅ 7·12장에 빠져 있던 `· AI 생성` 추가 → **JSON 3/3장**, 웹 1440·390px 6장면·PPTX p06·p09·p14에서 **잘림 없이 전체 표시**(2항) |
| 3 | `common.json` JSON 구조(의미) 단위 diff 증명 | ✅ `origin/main` 대비 **모듈 10개 중 9개 동일**, 변경은 `courses.hire8.modules[0]` 1개뿐. 그 밖 경로 차이 **0건**, 최상위 키 추가·삭제 **0건** (3항) |
| 4 | 회귀 테스트 범위↔증거 일치 + 가로 넘침 원자료 | ✅ 증거 파일 수와 보고서 수치 **일치**(웹 67장·PPTX 20장 = 87장, 5교시). `overflow_raw.json` **180행**(6과정×15장×2뷰포트), 넘침 **0px**, JS 오류 **0** (4항) |
| 5 | 깨진 grep 감사 재실행 + 보고서·PR 본문 최신화 | ✅ 자기참조·마크다운 오탐 **2개 결함 수정** 후 재실행: 옛 표현 **0**, 허용 밖 조문 **0**, AI 표기 3/3. 보고서·PR 본문 전면 재작성(5항) |
| 6 | 검토자 `미지정` 유지 | ✅ 웹 1·15장, PPTX p01·p17, 보고서 모두 `미지정 — 시범 교안 검토 후 확정` |
| 7 | 커밋·푸시·Preview | ✅ 새 커밋 푸시, `gh pr edit 9`(Draft 유지), Vercel Preview 확인(7항) |

---

## 1. 국내 공공사진 재탐색 — 후보·라이선스 보고

### 1.1 결론

- **교체 가능한 후보 1건**을 찾았습니다: 공유마당의 `EBS_건설_건축가_직업_0002` (한국교육방송공사, **CC BY 4.0**, 1920×1080). 안전모를 쓴 한국인 작업자 3명이 야외 현장에서 도면·서류를 함께 확인하는 **작업 전 TBM 장면**입니다.
- 다만 **촬영지가 해외 건설현장**이고 작업복에 시공사 패치가 있어, 지시가 요구한 "대한민국 현장"과 완전히 일치하지 않습니다.
- **② 산업현장/제조·기계 방호**, **③ 안전보호구 4종**은 권리·해상도·장면을 모두 만족하는 공공 사진을 찾지 못했습니다.
- 따라서 지시 1항이 허용한 **"후보 사진·라이선스 먼저 보고"** 경로를 택했습니다. **이번 개정에서 교체를 적용하지 않았고**, AI 3장은 유지하되 캡션 표기를 정확히 했습니다(2항).
- 상세: `docs/edu-onboarding-pilot-photo-candidates-2026-12-13.md` · 기계 판독: `docs/qa-evidence-onboarding-2026-12-13/photo-candidates/photo_candidates.json`

### 1.2 조사 채널

| 채널 | 방법 | 결과 |
|---|---|---|
| 공유마당 | 통합검색 12개 검색어 + 상세페이지 이용조건·해상도 확인 + 실제 다운로드 | EBS 저작물 **CC BY 4.0**(1920×1080) 다수. 현장 인물 사진 위주, 교육·보호구 정물 없음 |
| 공공누리 | 유형·검색 구조 확인 | 공유마당과 동일 DB, 제1유형=출처표시 |
| 고용노동부 | 저작권정책 원문 | **공공누리 표시 자료만** 자유이용 |
| 대한민국 정책브리핑 | 기사·보도자료 라이선스 문구 | 사진은 "**텍스트에 한하여**" 공공누리 1유형 → 사용 불가 |
| KOSHA | 공공데이터포털·홈페이지 | 표준교재는 **공공누리 제4유형**(상업금지·변경금지) → 자르기·리사이즈 불가 |
| Wikimedia Commons | API 검색 20여 회 + 분류 10개 + 라이선스 메타데이터 | CC0/PD/KOGL1 한국 산업 사진은 정물·외관·무인 현장뿐 |

### 1.3 후보 12건 요약

| # | 후보 | 라이선스 | 해상도 | 장면 | 판정 |
|---|---|---|---|---|---|
| 1 | [EBS_건설_건축가_직업_0002](https://gongu.copyright.or.kr/gongu/wrt/wrt/view.do?wrtSn=13002502&menuNo=200018) | CC BY 4.0 | 1920×1080 | 안전모 쓴 한국인 3명, 현장에서 도면 확인 | **교체 가능(① TBM)** — 해외 촬영 한계 |
| 2 | [EBS_건설_건축가_직업_0003](https://gongu.copyright.or.kr/gongu/wrt/wrt/view.do?wrtSn=13002503&menuNo=200018) | CC BY 4.0 | 1920×1080 | 작업자 4명 대화 | 차순위 — 지시·서류 장면 없음 |
| 3 | [EBS_공업_생산_산업_0010](https://gongu.copyright.or.kr/gongu/wrt/wrt/view.do?wrtSn=13005856&menuNo=200018) | CC BY 4.0 | 1920×1080 | 조선소 선체 아래 용접 | 부적합 — 방호·비상정지 아님 |
| 4 | [EBS_건설_건축가_직업_0001](https://gongu.copyright.or.kr/gongu/wrt/wrt/view.do?wrtSn=13002501&menuNo=200018) | CC BY 4.0 | 1920×1080 | 밸브 조작 | 부적합 — 해외기업 로고 |
| 5 | [산업시설_석유_화학공장37](https://gongu.copyright.or.kr/gongu/wrt/wrt/view.do?wrtSn=13072896&menuNo=200018) | 기증저작물(교육 목적 한정) | 1920×1080 | 배관 앞 작업자 2명 | 불가 — 자유이용 아님 |
| 6 | [안전화](https://gongu.copyright.or.kr/gongu/wrt/wrt/view.do?wrtSn=12012573&menuNo=200018) | 표기 없음 | 외부 원문 | 안전화 단품 | 불가 — 라이선스 불명 |
| 7 | [HANMI Semiconductor Factory 1.png](https://commons.wikimedia.org/wiki/File:HANMI_Semiconductor_Factory_1.png) | CC0 | 1920×1035 | 공장 **외관**·로고 | 부적합 |
| 8 | [강화도 직조공장.jpg](https://commons.wikimedia.org/wiki/File:%EA%B0%95%ED%99%94%EB%8F%84_%EC%A7%81%EC%A1%B0%EA%B3%B5%EC%9E%A5.jpg) | KOGL 1유형 | 602×473 | 직조공장 내부(1960s) | 부적합 — 해상도 |
| 9 | [HardHat.jpg](https://commons.wikimedia.org/wiki/File:HardHat.jpg) | CC0 | 1895×1981 | 안전모 단품 | 부적합 — 1종 |
| 10 | [White Hard hat and grey gloves.jpg](https://commons.wikimedia.org/wiki/File:White_Hard_hat_and_grey_gloves.jpg) | CC BY-SA 4.0 | 5184×2920 | 안전모+장갑 | 불가 — SA, 2종 |
| 11 | Jeebeen CC0 건설현장 3건 | CC0 | 3024×4032 | 장비·자재 | 부적합 — 사람 없음 |
| 12 | [건설현장 '안전교육' 직접 받아봤다](https://www.korea.kr/news/policyNewsView.do?newsId=148793489) | 텍스트 한정 1유형 | — | 교육 교실·보호구 설명 | 불가 — 사진 별도 허락 |

- 후보 1 원본 SHA-256: `01c1b3c738d822c370be5980a02f50ff95dfd5d72bc763f8e45633da2b9e0bdb` (2.45MB)
- 미리보기: `docs/qa-evidence-onboarding-2026-12-13/photo-candidates/ebs_construction_tbm_1280.jpg`
- **승인 시 적용 계획**: 4장 사진 교체 + 캡션 `(사진: 한국교육방송공사, CC BY 4.0)` + 나레이션·포인트 문구를 TBM 장면에 맞춰 수정 + PPTX·화면 캡처 재생성. 이번 커밋에는 적용하지 않았습니다.

---

## 2. AI 생성 표기 — 실제 화면 확인

### 2.1 고친 것

| 장 | 이전 캡션 | rev.4 캡션 |
|---|---|---|
| 7 (작업 전 5단계) | `비상정지 확인 — 맨손 (교육용 이미지)` | `비상정지 확인 — 맨손 (교육용 이미지 · AI 생성)` |
| 12 (보호구) | `안전모·보안경·안전장갑·안전화 — 이 교시에서 다루는 보호구 4종 (교육용 이미지)` | 같은 문구 + ` · AI 생성` |
| 4 (첫 장면) | 이미 `(교육용 이미지 · AI 생성)` | 유지 |

→ 교안 JSON 이미지 캡션 **3/3장**에 `AI 생성` 표기. PPTX 텍스트에도 `AI 생성` **4회**(표지 메타 1 + 4·7·12장 캡션 3).

### 2.2 화면 검증 (원자료)

| 화면 | 슬라이드 | 표시 | 잘림 |
|---|---|---|---|
| 웹 1440×900 | 4·7·12 | 전체 문구 표시 | `capScrollW = capClientW`, `capBottomInside = true`, clamp `none` |
| 웹 390×844 | 4·7·12 | 전체 문구 표시 | 동일 (넘침 0) |
| PPTX p06 (4장) | `입사 첫날 … (교육용 이미지 · AI 생성)` | 한 줄 전체 | 없음 |
| PPTX p09 (7장) | `비상정지 확인 — 맨손 (교육용 이미지 · AI 생성)` | 한 줄 전체 | 없음 |
| PPTX p14 (12장) | `안전모·보안경·안전장갑·안전화 — … (교육용 이미지 · AI 생성)` | 한 줄 전체 | 없음 |

- 증거: `caption/ai_label_1440_s04·s07·s12.png`, `caption/ai_label_390_s04·s07·s12.png`, `caption/ai_caption_measure.json`(6행), `pptx_render/p06·p09·p14.png`
- PPTX 텍스트 검사: 말줄임표 0 · 경계 이탈 도형 0 · 노트 17/17

---

## 3. `common.json` 의미 단위 diff 증명

- 스크립트: `docs/qa-evidence-onboarding-2026-12-13/audit/semantic_diff.py` (JSON 파싱 후 경로별 재귀 비교 + 모듈·슬라이드 단위 canonical SHA-256) — 저장소 안에서 그대로 재실행 가능
- 결과 파일: `docs/qa-evidence-onboarding-2026-12-13/audit/common_json_semantic_diff.json`
- 비교 기준: `origin/main` = `19a4234` (`data/edu/common.json` SHA-256 `51fc4cfc…`) ↔ 브랜치 (`c591fb71…`)

| 항목 | 결과 |
|---|---|
| 최상위 키 | `courses`, `version` — 추가·삭제 **0** |
| 과정 | `hire8`(8모듈), `special2`(2모듈) — 모듈 수·순서 동일 |
| 전체 모듈 | **10개 중 9개 해시 동일** |
| 변경된 모듈 | **`courses.hire8.modules[0]` 1개뿐** |
| 그 밖 경로 차이 | **0건** (`diff_paths_outside_target_count = 0`) |
| 결론 | `only_target_module_changed = true` |

> `main`에는 이 시범 교안 자체가 없으므로 `modules[0]`의 15장은 전부 다릅니다. 증명의 핵심은 **그 밖의 과정·모듈·최상위 키가 1개도 바뀌지 않았다**는 점입니다.

---

## 4. 회귀 테스트 — 보고서 수치와 증거 파일 100% 일치

### 4.1 대상·파일 수

| 대상 | 웹 캡처 | PPTX 렌더 | 원자료 |
|---|---|---|---|
| `regular-worker` 8교시 | 13장 | 4장(p01·p02·p14·p17) | `summary-a.json` |
| `cert-law1` 4교시 | 14장 | 4장 | `summary-a.json` |
| `crane` 9교시 | 13장 | 4장 | `summary-c.json` |
| `crane` 1교시 | 14장 | 4장 | `summary-b.json` |
| `pro-risk` 1교시 | 13장 | 4장 | `summary-b.json` |
| **합계** | **67장** | **20장** | 3개 |

- `regression/`의 PNG는 **총 87장 = 웹 67 + PPTX 20** (이전 보고서의 "71장"은 오기, 바로잡았습니다).
- 웹 캡처가 15장이 아닌 이유: 회귀 스크립트의 캡처 대상 `KINDS`에 `mech1`·`mech2`가 없어, 그 종류의 슬라이드가 있는 교시는 13~14장입니다. **파일 수와 표의 수치를 일치**시켰습니다.
- 측정값: JS 오류 0, 넘침 0, PPTX 17장·노트 17/17, 말줄임표 0, 경계 이탈 0 (summary-a/b/c).

### 4.2 가로 넘침 측정 원자료 (`overflow_raw.json`)

- 대상: **6과정**(`hire8` 1교시 + 회귀 5교시) × 15장 × 2뷰포트(1440×900, 390×844) = **180행**
- 측정: `scrollWidth`, `clientWidth`, `window.innerWidth`, `#slideInner` scrollWidth/clientWidth, `overflowPx = max(doc, slide)`
- 결과: **넘침 0px**, 넘침 행 **0개**, JS 오류 **0**
- 파일: `docs/qa-evidence-onboarding-2026-12-13/regression/overflow_raw.json`

### 4.3 교안 자체 화면

- 웹 32장(PC 15 + 모바일 15 + 합격 2) · `web/summary.json` — JS 오류 0, 넘침 0, 자막 잘림 0, 메타 박스 1·15장
- 퀴즈 5문항 정답 [1,1,1,3,2] PC·모바일 합격
- 저장소 QA: `python3 scripts/verify_edu_symbols_qa.py` → **PASS 20 · WARN 0 · FAIL 0**

---

## 5. grep 감사 — 결함 수정 후 재실행

### 5.1 고친 결함 2개

| 결함 | 원인 | 수정 |
|---|---|---|
| 허용 밖 조문 1건 오탐 | 보고서의 `안전보건규칙 **제92조**`처럼 마크다운 강조가 끼면 정규식이 접두어를 놓쳐 `제92조`로 집계 | 강조·백틱을 제거한 뒤 조문 정규식 적용 |
| 실행마다 문서 수치가 달라짐 | 보고서가 자기 감사표에 쓴 `'멈춤'` 단어를 다시 세는 **자기참조** | 문서 그룹의 '멈춤' 집계에서 감사 메타 문장 제외, 코스 산출물(JSON·SVG·PPTX)만 집계 |

### 5.2 결과 (`audit/grep-audit.json`·`.md`)

- 재실행 스크립트: `docs/qa-evidence-onboarding-2026-12-13/audit/audit_grep.py` — 저장소 안에서 그대로 재실행 가능

| 대상 | 텍스트 | 옛 순서 표현 | '멈춤' 단어 | 허용 밖 조문 |
|---|---|---|---|---|
| JSON 제1교시 15장 | 45 | **0** | 0 | **0** |
| SVG `onb-*` 3종 | 3 | **0** | 1 (`멈춤의 비용`) | **0** |
| PPTX 17장+노트 | 34 | **0** | 0 | **0** |
| 문서 3종 | 3 | **0** | — (집계 제외) | **0** |

- 인용 조문(JSON): 법 §52 21 · §114 5 · §29 5 · §36 4 · §31 3 · 안전보건규칙 §92 3 · 법 §33 2 · 법 §6 1 — 모두 원문 대조 완료
- 시행일 표기(JSON): `2026.12.8` **2곳**, `2026.12.2` **3곳**
- 사고사례 출처(JSON): CBS **3곳**, 경향·한겨레 **6곳**, `law.go.kr` **2곳**
- AI 생성 표기: 이미지 캡션 **3/3**, PPTX **4회**
- 이 교시 밖 공용 `stop-work` 도해에 `멈춤` 4회(다른 과정용) — 다음 정비 대상으로 기록

---

## 6. 검토자 미지정 유지

- 메타 값: `검토자 | 미지정 — 시범 교안 검토 후 확정`
- 노출: 웹 1장·15장(`meta/pc_01_meta.png`, `pc_15_meta.png`, 모바일 동일), PPTX p01·p17
- 지정 시 메타 값만 바꾸면 됩니다.

---

## 7. 커밋·PR·Preview

| 구분 | 내용 |
|---|---|
| rev.3 마지막 커밋 | `8a7f964` |
| rev.4 코드·증거 커밋 | `98cc971` |
| rev.4 보고서·감사 재실행 커밋 | 푸시 후 PR 본문 기재 |
| PR | #9 (Draft 유지) — https://github.com/sminkijjang/HSE-Hub/pull/9 |
| Preview | Vercel 상태 검사 결과와 URL은 PR 본문 참조 |

- 변경 파일: `data/edu/common.json`(캡션 2·버전), `docs/edu-onboarding-pilot-photo-candidates-2026-12-13.md`(신규), `docs/edu-onboarding-pilot-media-credits.md`, 증거(`audit/common_json_semantic_diff.json`, `caption/ai_*`, `regression/overflow_raw.json`, `pptx/*`, `pptx_render/p01·p09·p14·p17`, `MANIFEST.json`, `photo-candidates/*`)
- PPTX: 17장 · 1,765,421 bytes · SHA-256 `f28bfc48d64f6237c476824caf7f904dff6b34fe0d17f74cf3b407bc534617fc`

## 남은 한계·확인 필요

1. **사진 교체 미적용** — 후보 1건(① TBM)에 대한 사용자 승인 필요. ②·③은 대체 사진 없음(1항).
2. **AI 이미지 이용약관 미확인** — 생성 도구가 모델·약관을 반환하지 않음. 외부 배포 전 별도 확인 필요(media-credits 4항).
3. **실제 PowerPoint 미확인** — 이 환경에 Microsoft PowerPoint 미설치. LibreOffice 26.2 렌더 17장 전수 검수로 대체.
4. **작은 SVG 도해의 PPTX 가독성** — 기존 특성, 후속 레이아웃 작업 권장.
5. **TTS 실기기** — 무음 스텁으로 타이밍만 검증, 음성 품질은 Preview에서 확인 필요.
6. **법령 기준일** — 2026-12-08 시행본, 시행규칙 별표 4·5는 2026-12-02 개정본 기준.
