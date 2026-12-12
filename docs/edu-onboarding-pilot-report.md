# 채용 시 안전보건교육 제1교시 시범 교안 — 제작·검증 보고 (rev.5)

- 작성일: 2026-12-13 (rev.5) · 브랜치 `feat/edu-onboarding-pilot` · Draft PR #9
- 대상: `data/edu/common.json` → `courses.hire8.modules[0]` (제1교시 · 안전보건 법령과 근로자의 권리·의무)
- 코드·데이터 커밋: `dd22a06` (최신 `main` `19a4234` 위로 rebase)
- 이번 개정: **AI 사진 3장 → 직접 제작 SVG 도해 3장 교체** + 증거 문서 정정 6건. **`main` 병합·Production 배포·제2~8교시 확대는 하지 않았습니다.** (Draft 유지, PR #8 작업 폴더 `tmp/hse-hub-pr8-rebase` 미접촉)
- 검증 증거: `docs/qa-evidence-onboarding-2026-12-13/` — **파일 183개 / 30,642,953 bytes(29.2MB)**, 목록·해시는 `MANIFEST.json`(`MANIFEST.json` 자신 제외)

## 요약

| # | 지시 | 결과 |
|---|---|---|
| 1 | AI 사진 3장 → 직접 제작 SVG 도해 3종, 캡션·나레이션·표 100% 일치, 기존 AI 자산 정리 | ✅ `assets/edu/svg/onb-briefing.svg`·`onb-site.svg`·`onb-ppe.svg` 신규, 4·7·12장 경로·캡션·나레이션 교체, 표지도 첫 장면 도해 사용, AI webp 3장 삭제 |
| 2 | `changed_fields` 수정 + 깨끗한 최종 커밋 기준 재생성 | ✅ 슬라이드 내부 경로 절단(`path[4:]`) 오류 수정, `git show HEAD:` 입력으로 변경, 슬라이드별 실제 필드 27·14·17·21·9·11·12·26·21·11·13·13·17·12·30개 기록 |
| 3 | grep 감사 제외 범위 명시 + 자리표시자 전수 제거 | ✅ 제외 범위 7개 항목을 JSON·MD에 명시, 자리표시자 **0건**(JSON·SVG·PPTX·문서) |
| 4 | 가로 넘침 + 세로 넘침·글자 잘림·겹침 검사 | ✅ 180행(6과정×15장×2뷰포트): 가로 **0**, 세로 **0**, 글자 잘림 **0**, 요소 겹침 **0**, JS 오류 **0** |
| 5 | 증거 파일 수·보고서 커밋 표를 최종 헤드 기준으로 | ✅ 증거 183개·29.2MB, `MANIFEST.json`과 이 표(§5)를 최종 헤드 기준으로 일치 |
| 6 | 공공사진 후보 해상도·부적합 사유 정정 | ✅ 실측/표기/미측정 구분, 후보 1 장면 "한국인 3명"→"작업자 4명(국적 확인 불가)", 후보 5·6·12 사유 정정 |
| 7 | 검토자 `미지정` 유지 | ✅ 웹 1·15장, PPTX p01·p17, 보고서 메타 모두 `미지정 — 시범 교안 검토 후 확정` |

---

## 1. AI 사진 3장 → 자체 제작 SVG 도해 3장

### 1.1 바뀐 것

| 장 | 이전 | rev.5 |
|---|---|---|
| 4 (우리 현장 첫 장면) | `assets/edu/onboarding/onb-briefing.webp` (AI 생성 사진) | `assets/edu/svg/onb-briefing.svg` |
| 7 (작업 전 5단계) | `assets/edu/onboarding/onb-site.webp` (AI 생성 사진) | `assets/edu/svg/onb-site.svg` |
| 12 (보호구) | `assets/edu/onboarding/onb-ppe.webp` (AI 생성 사진) | `assets/edu/svg/onb-ppe.svg` |
| 표지 | 과정 공통 사진 | 첫 장면 도해(캐시 키 오류 수정) |

- 캡션: `(교육용 이미지 · AI 생성)` → `(자체 제작 도해)` (3/3장).
- 나레이션: "화면의 사진은" → "화면의 도해는", "실제 촬영 사진이 아니라 교육용 이미지입니다" → "실제 사진이 아니라 교육용 도해입니다".
- 표 순서와 캡션 순서를 맞췄습니다: **안전모 → 안전화 → 보안경 → 안전장갑**(rev.4 캡션은 표와 순서가 달랐습니다).
- 보호구 표의 점검 문구와 도해 문구를 같게 맞췄습니다: `재질·파손, 회전체 옆 장갑 금지`.
- 메타: 버전 `v0.9 시범 rev.5`, 출처 상세 `이미지 자체 제작 SVG 3장`, 이미지 `자체 제작 SVG 도해 3장 — 실사 사진·AI 이미지 아님, 글자·로고 없음`.

### 1.2 도해 내용과 기준

| 장 | 그린 것 | 지킨 기준 |
|---|---|---|
| 4 | 흰 안전모(턱끈)·주황 조끼 강사, 노란 안전모 신규입사자 4명(한 명 손 듦), 화이트보드의 위험→안전표지→보호구 3단 흐름, 벽면 표지 3종(**안전모 착용**·**출입금지**·**비상구**, 한국어), 바닥의 안전화 | 대한민국 작업장, 한국어 안전표지 취지, 자체 도안(공식 도안·기관 로고 복제 없음) |
| 7 | 흰 안전모·보안경 작업자가 **맨손**으로 노란 기둥의 빨간 비상정지 버튼을 누름, 고정 방호덮개(빗금·볼트), 덮개 안쪽 회전부, "설비 정지 표시", 노란 바닥선 | 방호장치 밖 직접 조작, 회전체 옆 장갑 없음, 정지 상태 확인 |
| 12 | 안전모·안전화·보안경·안전장갑 4종과 점검 문구, 하단 "회전체 옆 장갑 금지 — 맨손 또는 설비 정지" | 사람·회전 설비 없음, 표와 1:1 |

- 금지 항목: 기업·기관 로고 **0**, 실제 사고사진처럼 보이는 표현 **없음**(도식), 깨진 글자 **0**, 회전체 옆 장갑 착용 **0**.
- 원본 SVG 3장의 SHA-256·바이트·텍스트 수와 제작 기록은 `docs/edu-onboarding-pilot-media-credits.md`에 있습니다.

### 1.3 PPTX·웹에서 잘리거나 겹치지 않게

- `js/edu.js`의 `pptLoadImage`가 `.svg`를 만나면 **자르지 않고 2배 해상도 PNG**(p06·표지 2800×1576, p09·p14 2400×1350)로 바꿔 넣습니다. 사진용 cover 크롭·JPEG 압축을 쓰지 않습니다.
- 그림 상자를 원본 픽셀 비율에 맞춰 줄여 넣도록 `pptVisual`·`pptDiagram`을 고쳤습니다. 이전에는 상자 비율(2.5)로 늘어나 다른 교시 도해까지 왜곡됐습니다. 시범 교안 이미지 4장의 프레임-이미지 비율 차이는 **0.06% 이하**, 다른 교시 도해도 **0.06%**(crane9·crane1은 0.06%)입니다.
- 표지가 과정 공통 사진 대신 첫 장면 도해를 쓰도록 캐시 키(`assetUrl` 누락)를 고쳤습니다.

### 1.4 전후 비교 (증거 경로)

| 장 | 이전(AI 사진) | 이후(SVG 도해) |
|---|---|---|
| 4 | `caption/before_ai_pc_s04.png`, `caption/before_ai_mobile_s04.png` | `caption/diagram_label_pc_s04.png`, `caption/diagram_label_mobile_s04.png` |
| 7 | `caption/before_ai_pc_s07.png`, `caption/before_ai_mobile_s07.png` | `caption/diagram_label_pc_s07.png`, `caption/diagram_label_mobile_s07.png` |
| 12 | `caption/before_ai_pc_s12.png`, `caption/before_ai_mobile_s12.png` | `caption/diagram_label_pc_s12.png`, `caption/diagram_label_mobile_s12.png` |
| 전체 화면 | (이전 캡처는 `web/pc_04_scene.png` 등이 rev.5로 갱신됨) | `web/pc_04_scene.png`·`web/mobile_04_scene.png` 외 15장×2뷰포트 |
| PPTX | - | `pptx_render/p06.png`(4장), `p09.png`(7장), `p14.png`(12장), `p01.png`(표지) |

---

## 2. `changed_fields` 수정과 최종 커밋 기준 재생성

- 파일: `docs/qa-evidence-onboarding-2026-12-13/audit/semantic_diff.py`, 결과 `audit/common_json_semantic_diff.json`
- 고친 결함 2개

| 결함 | 원인 | 수정 |
|---|---|---|
| 슬라이드별 `changed_fields`가 늘 빈 배열 | 슬라이드 기준 상대 경로에 `d['path'][4:]`를 적용해 경로를 잘라냄 | 상대 경로를 그대로 기록(리스트는 인덱스 포함, 예: `board.rows.0.1`) |
| "최종 커밋"이 아니라 수정 중 작업 트리를 입력으로 사용 | 작업 트리 파일을 읽고 `head_worktree_dirty_at_generation: true`로 남김 | `git show HEAD:data/edu/common.json`으로 읽고, 작업 트리 파일이 HEAD와 다르면 실행 중단. `data_file_matches_head: true` 기록 |

- 결과(기준 `origin/main` `19a4234` → `HEAD` `dd22a06`)

| 항목 | 결과 |
|---|---|
| 최상위 키 추가·삭제 | **0** |
| 과정·모듈 수 | `hire8` 8, `special2` 2 — 동일 |
| 전체 모듈 10개 중 변경 | **1개**(`courses.hire8.modules[0]`) |
| 그 밖 경로 차이 | **0건** |
| 슬라이드별 `changed_fields` | 15장 모두 실제 변경 필드 기록(27·14·17·21·9·11·12·26·21·11·13·13·17·12·30개) |
| 결론 | `only_target_module_changed: true`, `other_courses_identical: true`, `other_hire8_modules_identical: true`, `every_changed_slide_has_fields: true` |

> `main`에는 이 시범 교안 자체가 없으므로 `modules[0]`의 15장은 전부 다릅니다. 증명의 핵심은 그 밖의 과정·모듈·최상위 키가 하나도 바뀌지 않았다는 점입니다.

---

## 3. grep 감사 — 제외 범위 명시와 자리표시자 0

- 파일: `audit/audit_grep.py`, 결과 `audit/grep-audit.json`·`grep-audit.md`
- **검사 범위**: ① 제1교시 15장 JSON(제목·board·나레이션) ② `js/edu-svg.js`의 `onb-*` 3종 ③ `assets/edu/svg/onb-*.svg` 3장 ④ PPTX 17장 본문+노트 ⑤ 문서 3종(조문·표현만)
- **제외 범위(보고서·JSON에 명시)**
  1. git 이력·커밋 메시지·PR 본문 (저장소 파일 아님)
  2. `docs/qa-evidence-onboarding-2026-12-13/` 아래 증거 원자료·감사 스크립트
  3. 같은 `common.json`의 `hire8.modules[0]` 밖 과정·모듈 (변경 없음은 §2로 증명)
  4. `js/edu-svg.js`의 `onb-*` 외 공용 도해 (참고 집계만)
  5. `node_modules`·`downloads`·`tmp`·`attachments`·`browser` (빌드·임시 산출물)
  6. 문서 그룹의 '멈춤' 단어 집계 (감사 결과를 인용하는 자기참조 방지)
  7. 마크다운 강조 제거 후 검사, 코드블록 안 명령·경로는 조문 검사에서 제외

| 대상 | 텍스트 | 옛 순서 표현 | 허용 밖 조문 | 자리표시자 |
|---|---|---|---|---|
| JSON 제1교시 15장 | 45 | **0** | **0** | **0** |
| SVG `onb-*` 3종 + SVG 원본 3장 | 6 | **0** | **0** | **0** |
| PPTX 17장+노트 | 34 | **0** | **0** | **0** |
| 문서 3종 | 3 | **0** | **0**(집계 제외) | **0** |

- 자리표시자 검사 토큰: `TBD`·`TODO`·`FIXME`·`XXX`·`N/A`·`placeholder`·`자리 표시`·`미정`·`추후 기재`·`...`
- 이미지 캡션 `자체 제작 도해` **3/3**, `AI 생성` **0건**. PPTX `자체 제작 도해` **4회**, `AI 생성` **0회**.
- 인용 조문(JSON): 법 §52 21 · §114 5 · §29 5 · §36 4 · §31 3 · 안전보건규칙 §92 3 · 법 §33 2 · 법 §6 1 — 모두 허용 목록 안.
- 시행일 표기: `2026.12.8` 2곳, `2026.12.2` 3곳. 사고사례 출처: CBS 3곳, 경향·한겨레 6곳, `law.go.kr` 2곳.
- 이 교시 밖 공용 `stop-work` 도해에 `멈춤` 4회(다른 교시용) — 참고 집계로만 남기고 판정에 쓰지 않습니다.
- 판정: **PASS**.

---

## 4. 가로 넘침 + 세로·글자 잘림·겹침 전수 검사

- 파일: `audit/layout_probe.py`, 결과 `regression/overflow_raw.json`
- 대상: **6과정**(`hire8` 1교시 + 회귀 5교시) × 15장 × 2뷰포트(1440×900, 390×844) = **180행**
- 측정 정의

| 항목 | 정의 |
|---|---|
| 가로 넘침 | `max(documentElement.scrollWidth-clientWidth, #slideInner.scrollWidth-clientWidth)` |
| 세로 넘침 | `max(#slideInner.scrollHeight-clientHeight, body.scrollHeight-clientHeight)` |
| 글자 잘림 | 텍스트 노드를 가진 HTML 요소 중 `overflow`가 `visible`이 아니면서 `scrollWidth>clientWidth` 또는 `scrollHeight>clientHeight` (SVG 글자는 별도 검사) |
| 상자 넘침 | `.card`·`.law-box`·`.case-box`·`.em-box`·`.img-wrap`·`.svg-wrap`·`.p-inner`·`.meta-box`·`.check-table`의 가로·세로 넘침 |
| 요소 겹침 | 레이아웃 블록 사각형 교차 면적비 > 2%(부모-자식 제외) |

| 결과 | 값 |
|---|---|
| 가로 넘침 행 | **0** (최대 0px) |
| 세로 넘침 행 | **0** (최대 0px) |
| 글자 잘림 행 | **0** |
| 상자 넘침 행 | **0** |
| 요소 겹침 행 | **0** |
| JS 오류 | **0** |

- SVG 내부 글자: `audit/svg_text_check.py` → `audit/svg_text_report.json`. 텍스트 **15·13·13개**, viewBox 이탈 **0**, 텍스트끼리 겹침 **0**, 깨진 글자 **0**. 도해에 들어간 전체 문구 목록도 이 파일에 있습니다.

---

## 5. 증거 파일 수와 커밋 표 (최종 헤드 기준)

### 5.1 증거 폴더

| 폴더 | 파일 수 | 내용 |
|---|---|---|
| `(root)` | 1 | `README.md` |
| `audit` | 12 | 감사 스크립트 8 + 결과 4(`common_json_semantic_diff.json`, `grep-audit.json`·`.md`, `svg_text_report.json`) |
| `caption` | 18 | 도해 캡션 6 + 이전 AI 비교 6 + 자막 시험 5 + 측정 JSON 2 |
| `meta` | 4 | 1·15장 메타 캡처(pc/mobile) |
| `photo-candidates` | 4 | 후보 목록 JSON 1 + 미리보기 3 |
| `pptx` | 2 | PPTX 1 + `pptx_probe.json` |
| `pptx_render` | 17 | p01~p17 |
| `regression` | 92 | 웹 회귀 캡처 67 + PPTX 회귀 렌더 20 + 측정 JSON 2 + summary 3 |
| `web` | 33 | 15장×2뷰포트 30 + 퀴즈 합격 2 + `summary.json` |
| **합계** | **183** | **30,642,953 bytes (29.2MB)** |

- 위 수치는 `MANIFEST.json`의 `file_count`·`total_bytes`·`counts_by_dir`와 같습니다(`MANIFEST.json` 자신은 목록 제외).

### 5.2 커밋

| 구분 | 커밋 | 내용 |
|---|---|---|
| rev.4 마지막 커밋 | `ca0c3b0` | 보고서 정정 |
| **rev.5 코드·데이터** | **`dd22a06`** | SVG 3장, 4·7·12장 경로·캡션·나레이션, 메타, `edu.js`(SVG→PNG·비율·표지 키), 빌드 스크립트, 감사 스크립트, AI webp 3장 삭제 |
| rev.5 증거·문서 | `9c11a4a` | 이 보고서, 미디어·후보 문서, 증거 183개, `MANIFEST.json` |
| rev.5 보고서 정정 (**최종 헤드**) | 이 커밋 | 증거 폴더 수치 표기 수정(파일 수·구성은 그대로 183개) |

- `semantic_diff.py`는 코드 커밋 `dd22a06`의 파일을 `git show HEAD:`로 읽어 생성했고, 최종 헤드에서는 `data/edu/common.json`이 바뀌지 않습니다(문서·증거만 추가).

### 5.3 PR·Preview

| 항목 | 값 |
|---|---|
| PR | #9 (Draft 유지) — https://github.com/sminkijjang/HSE-Hub/pull/9 |
| Preview | PR #9의 Vercel 상태 검사(Ready/success)와 URL은 PR 본문에 기재 |

- 변경 파일: `assets/edu/svg/onb-*.svg`(신규 3), `assets/edu/onboarding/onb-*.webp`(삭제 3), `data/edu/common.json`, `js/edu.js`, `scripts/build_onboarding_pilot_20261213.py`, 감사 스크립트·증거·문서
- PPTX: 17장 · 2,217,453 bytes · 삽입 PNG 2800×1576(표지·p06)·2400×1350(p09·p14) · 말줄임표 0 · 경계 이탈 0 · 노트 17/17

---

## 6. 공공사진 후보 기록 정정

- 문서: `docs/edu-onboarding-pilot-photo-candidates-2026-12-13.md`, `photo-candidates/photo_candidates.json`
- 결론: 공공사진은 쓰지 않았습니다. 4·7·12장은 자체 제작 SVG 도해로 확정했습니다. 이 문서는 후보를 쓴 기록이 아니라 **쓰지 않은 이유**의 기록입니다.

| 정정 | 이전 | rev.5 |
|---|---|---|
| 후보 1 장면 | "한국인 작업자 3명" | "작업자 **4명**(앞 3·뒤 1). 국적 확인 불가(촬영지 현지인으로 보임)" |
| 후보 1 해상도 | 1920×1080 | **실측** 1920×1080(2,569,974 bytes, SHA-256 `01c1b3c7`) — 미리보기 1280×720 |
| 후보 2·4·5 해상도 | 1920×1080 | **표기값** 1920×1080(원본 미다운로드, 실측 아님) |
| 후보 5 라이선스 | "기증저작물(교육 목적 한정)" | "이용조건 표기 없음 → 자유이용 근거 없음"(근거 확인 불가로 정정) |
| 후보 6 해상도 | "외부 원문" | "공유마당에 원본·해상도 없음, **미측정** — 라이선스 불명으로 제외" |
| 후보 12 해상도 | "—" | "**미측정** — 사진은 텍스트 라이선스 제외, 내려받지 않음" |
| 후보 7~11 해상도 | 표기 | Commons API `imageinfo` **실측값**으로 확인(1920×1035, 602×473, 1895×1981, 5184×2920, 3024×4032) |
| 후보 1 사유 | "해외 사막" | "모래 지반의 해외 건설현장, 시공사 상표(KCC E&C) 패치, 흰 안전모 헤드램프" |

- 실측 7건(C1·C3·C7·C8·C9·C10·C11), 표기만 3건(C2·C4·C5), 미측정 2건(C6·C12)으로 구분해 기록했습니다.

---

## 7. 검토자 `미지정` 유지

- 메타 값: `검토자 | 미지정 — 시범 교안 검토 후 확정`
- 노출: 웹 1장·15장(`meta/pc_01_meta.png`, `pc_15_meta.png`, 모바일 동일), PPTX p01·p17, 이 보고서 상단
- 감사에서 웹·PPTX 메타 값이 모두 `미지정`으로 시작하는 것을 확인했습니다(`reviewer_ok: true`).

---

## 남은 한계·확인 필요

1. **다른 과정 표지의 4:3 사진** — 이번에 고친 이미지 비율은 시범 교안과 도해에 적용됩니다. 다른 과정 표지는 과정 공통 사진(4:3)을 16:9 틀에 넣어 21.1% 늘어나는 기존 동작이 남아 있습니다(`regression/pptx-probe-rev5.json`의 cover 항목). 이번 지시 범위(제1교시)를 넘지 않으려고 손대지 않았습니다.
2. **작은 도해의 PPTX 가독성** — p09·p14는 그림 상자가 3.1~4.0in로 작아 도해 안의 보조 문구가 작습니다. 표·캡션·나레이션이 같은 내용을 담고 있어 정보 손실은 없습니다.
3. **실제 PowerPoint 미확인** — 이 환경에 Microsoft PowerPoint가 없어 LibreOffice 26.2 렌더 17장으로 대체했습니다. 삽입 PNG의 픽셀·비율은 파일에서 직접 검사했습니다.
4. **TTS 실기기** — 무음 스텁으로 타이밍만 검증했습니다. 음성 품질은 Preview에서 확인해야 합니다.
5. **법령 기준일** — 2026-12-08 시행본, 시행규칙 별표 4·5는 2026-12-02 개정본 기준입니다.
