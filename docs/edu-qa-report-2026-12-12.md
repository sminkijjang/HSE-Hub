# 안전보건교육 데이터 전수 점검 결과 (2026-12-12)

PR #7(`fix/edu-official-symbols-qa`) 검증 리포트입니다. 이 문서는 `scripts/verify_edu_symbols_qa.py --write-report` 실행 결과만으로 생성되었습니다 (손으로 쓴 판정 문장·수치 없음).

| 항목 | 값 |
|---|---|
| 생성 시각 | 2026-12-12 21:35:21 KST |
| 점검 항목 | 18 |
| PASS / WARN / FAIL | 18 / 0 / 0 |
| 판정 | 통과 (FAIL 0) |
| 소요 | 1.5초 |
| 실행 명령 | `python3 scripts/verify_edu_symbols_qa.py --write-report docs/edu-qa-report-2026-12-12.md` |
| 환경 | Python 3.12.16 · Linux · 표준 라이브러리만 사용 |

## 점검 결과

| 상태 | 항목 | 실측 결과 |
|---|---|---|
| PASS | JSON 파싱 | data/edu/**/*.json 52개 모두 정상 |
| PASS | §111/§114 구분 | 제111조 26회 · 제114조 36회 인용, 혼용 0건 |
| PASS | 노출기준(§106·고시) / 허용기준(§107·별표19) | 혼용 0건 |
| PASS | 제목↔본문 조문 일치 | 제목에 §번호가 있는 슬라이드 22개 확인 |
| PASS | 현장 사진 파일 | 57개 참조 모두 존재 |
| PASS | 폭발성 사진↔설명 일치 | 캡션·포인트·나레이션에 다른 설비 표현 없음 |
| PASS | 조문 카드 순서(제110→111→114→115) | 조문 카드 5곳 모두 오름차순: data/edu/common.json 110→111→114→115 / data/edu/pro/cert-law1.json 110→111→114→125 / data/edu/pro/pro-chem.json 110→111→114→115 / data/edu/pro/regular-supervisor.json 110→111→114→115 / data/edu/pro/regular-worker.json 110→111→114→115 |
| PASS | GHS 9대 그림문자 | GHS01~GHS09 표기 확인 |
| PASS | GHS 도해 각주 조문 구분 | 각주에 제공 §111 / 게시·비치·교육 §114 명시 |
| PASS | 캐시 버스팅(스크립트) | edu.html 3개 스크립트 모두 v=20261212-pptfix |
| PASS | 캐시 버스팅(사진) | ASSET_V=20261212-sym2 · assetUrl() 적용 6곳 |
| PASS | PPTX 법령 슬라이드 | 조문 4개는 2×2 배치(all.length === 4), 3개일 때만 slice(0, 3) 적용 |
| PASS | 증거물 파일 | docs/qa-evidence-2026-12-12 9개 모두 존재·비어 있지 않음 (4.3MB) |
| PASS | PPTX 조문 순서(좌표 기준) | 조문 카드 슬라이드 2곳의 좌표 순서가 모두 오름차순: regular-worker slide4: 110→111→114→115 / cert-law1 slide4: 110→111→114→125 |
| PASS | 역순 대조(좌표 순서 검사) | slide4 좌표를 뒤집은 변형본에서 FAIL 검출: 111→114→115→110 ≠ 110→111→114→115 |
| PASS | PPTX 말줌임표(잘림) | 두 PPTX 슬라이드 텍스트 964개에서 `…`·`...` 0건 |
| PASS | 말줌임표 검사 대조 | slide4에 `…`를 심은 변형본에서 1건 검출 |
| PASS | 내장 GHS 해시 대조 | ppt/media/image-9-1.png = pptx_embedded_ghs_20261212-sym2.png (013d0d5ea095572c…, 1600x640) — PPTX 내장 PNG와 증거 PNG의 SHA-256 일치 |

## FAIL·WARN 상세

- 없음 (FAIL 0 · WARN 0)

## 실측 수치

| 지표 | 값 |
|---|---|
| data/edu JSON | 52개 |
| 제111조 인용 | 26회 |
| 제114조 인용 | 36회 |
| 노출·허용기준 혼용 | 0건 |
| 제목에 §번호가 있는 슬라이드 | 22개 |
| 현장 사진 참조 | 57개 |
| 폭발성 사진 GHS02 캡션 | 8개 |
| 스크립트 버전 | 20261212-pptfix, 20261212-pptfix, 20261212-pptfix |
| ASSET_V / assetUrl() | 20261212-sym2 / 6곳 |
| PPTX 슬라이드 | regular-worker 17장, cert-law1 17장 |
| PPTX 슬라이드 텍스트 | 964개 |
| PPTX 말줄임표(잘림) | 0건 |
| PPTX 내장 PNG | regular-worker 7개·최대 1600x640, cert-law1 PNG 없음 |
| 내장 GHS SHA-256 | 013d0d5ea095572c973a825fcaafbad3456a240593cf75ab16b5d806bed29b25 |
| 증거 GHS SHA-256 | 013d0d5ea095572c973a825fcaafbad3456a240593cf75ab16b5d806bed29b25 |

### 조문 카드 배열 순서 (원문 확인)

- `data/edu/common.json 110→111→114→115`
- `data/edu/pro/cert-law1.json 110→111→114→125`
- `data/edu/pro/pro-chem.json 110→111→114→115`
- `data/edu/pro/regular-supervisor.json 110→111→114→115`
- `data/edu/pro/regular-worker.json 110→111→114→115`

### PPTX 조문 카드 순서 — 슬라이드 좌표(위→아래·왼→오른쪽) 기준

| 교안 | 슬라이드 | 카드 수 | 좌표 순서 | 판정 |
|---|---|---|---|---|
| `regular-worker_L8_20261212-sym2.pptx` | slide4 | 4 | 110 → 111 → 114 → 115 | PASS |
| `cert-law1_L4_20261212-sym2.pptx` | slide4 | 4 | 110 → 111 → 114 → 125 | PASS |

#### 음성(역순) 대조 — 좌표를 뒤집은 변형본

- 변형: `slide4`의 첫 조문 카드를 가장 아래 줄로 이동
- 변형본 좌표 순서: 111 → 114 → 115 → 110 (기대 110 → 111 → 114 → 115) → **FAIL 검출**

#### 음성 대조 — 말줄임표를 심은 변형본

- `slide4`에 `…` 1건 삽입 → 검출 1건

## 증거물 (저장소 커밋본)

| 파일 | 크기 | SHA-256 |
|---|---|---|
| `docs/qa-evidence-2026-12-12/regular-worker_L8_20261212-sym2.pptx` | 1,812,146 B | `d261a2509b5fc5821968280207ae6b31be7efb7ee9463da17a4f2b0a4ef5306e` |
| `docs/qa-evidence-2026-12-12/cert-law1_L4_20261212-sym2.pptx` | 1,135,362 B | `4d2627be189422afc9bf0015ae08db65ad84b6ac10f021a7452fe8de01ec1250` |
| `docs/qa-evidence-2026-12-12/pptx_slide09_20261212-sym2.png` | 168,548 B | `d9497ee712cb73ad2e9ae70911d0f40069820010b0576efedd969fd4d926db15` |
| `docs/qa-evidence-2026-12-12/pptx_embedded_ghs_20261212-sym2.png` | 130,699 B | `013d0d5ea095572c973a825fcaafbad3456a240593cf75ab16b5d806bed29b25` |
| `docs/qa-evidence-2026-12-12/pptx_slide04_law4cards.png` | 183,150 B | `a885f8d0be853eb29dc309580f21eefe4ed60b74d6e71777d34bc0de9e968fd2` |
| `docs/qa-evidence-2026-12-12/pptx_certlaw1_l4_s2_4cards.png` | 186,954 B | `1baa89c6a9573fd7b5a74b35b82c494b73cec630132793b881ec678319ab0b92` |
| `docs/qa-evidence-2026-12-12/explosive_l9_s4_20261212-sym2.png` | 621,983 B | `b801fd07ea8ba622fc9728b2fde478d714d9643911ed2ee835a6b5b2206418fd` |
| `docs/qa-evidence-2026-12-12/rw_l8_s2_law_20261212-sym2.png` | 282,212 B | `4632d2c7da376b13f6f15cac7a12aac7b1c0a1cbda530a6d9ab9209cdc4de4ae` |
| `docs/qa-evidence-2026-12-12/README.md` | 4,274 B | `d6eaebe840882ef86fc7d9a056bb214783ad97cea2617f0ef83faa9b1a1b3d45` |

## 점검 규칙

- **§111 vs §114**: 한 번의 순회로 7개 규칙을 적용하고 같은 문자열은 한 번만 보고합니다. R1 `§111` 문장 + 게시·비치·교육(같은 문장에 `§114` 없음), R2 `§114` 문장 + 양도·제공, R3 같은 문자열에서 `§111②`(변경된 MSDS 제공)을 게시·비치·교육 근거로 사용, R4 `cite`가 §111인 카드 본문에 게시·비치·교육, R5 `cite`가 §114인 카드 본문에 제공·양도, R6 표 한 행에 `§111②`과 게시·비치가 동시 출현, R7 “제공받은 사업주는 … 게시”처럼 `§114` 조문 없이 §111 문단에 게시 의무를 붙인 문장.
- **노출기준 vs 허용기준**: `노출기준` 구간에 별표 19·§107이 붙으면 오류, `허용기준` 구간에 §106·노출기준 고시가 붙으면 오류.
- **제목↔본문**: 제목에 `§번호`가 있으면 같은 슬라이드의 본문·표·해설에 같은 조문이 있는지 확인.
- **사진 일치**: `explosive.webp`를 쓰는 슬라이드의 캡션·포인트·나레이션에 사진에 없는 설비(반응기·칼럼·압력계·게이지 등)가 남아 있으면 오류.
- **조문 카드 순서**: `cite` 목록이 2개 이상인 조문 카드 배열 중 MSDS 조문 110·111이 함께 있는 것(법령 슬라이드)만 대상으로, 조문 번호가 오름차순인지 확인합니다(110→111→114→115). 비상조치·보건조치처럼 114 한 장만 섞인 슬라이드는 대상이 아닙니다.
- **캐시 버스팅**: `edu.html`의 세 스크립트 버전 쿼리 일치와 `js/edu.js`의 `ASSET_V`/`assetUrl()` 적용.
- **PPTX 레이아웃**: 소스에 `all.length === 4`(2×2 배치)가 있는지, 커밋된 `.pptx`의 법령 슬라이드에 §110·§111·§114·§115(법령 과정은 §125)가 모두 있는지.
- **PPTX 조문 순서(좌표 기준)**: 슬라이드 XML에서 법령명으로 시작하는 조문 인용 도형만 골라 <a:off x=… y=…> 좌표를 읽고, **위→아래·같은 줄이면 왼→오른쪽** 순서로 조문 번호를 나열해 오름차순인지 확인합니다. 문자열 등장 순서(XML 생성 순서)는 보지 않습니다. 좌표를 뒤집은 변형본을 그 자리에서 만들어 **FAIL이 나오는지도 매 실행마다 대조**합니다(음성 대조).
- **PPTX 말줄임표**: 두 PPTX의 모든 슬라이드 `<a:t>` 텍스트에서 `…`·`...`를 찾아 0건일 때만 PASS. `…`를 심은 변형본을 만들어 검출되는지도 함께 대조합니다.
- **내장 GHS 해시**: `ppt/slides/slide9.xml`의 관계(rels)가 가리키는 `ppt/media/*.png`의 SHA-256이 증거 PNG(`pptx_embedded_ghs_20261212-sym2.png`)와 **정확히 같은지** 대조합니다.
- **증거물 9개**: `docs/qa-evidence-2026-12-12/`의 9개 파일(PPTX 2·PNG 6·README 1) 존재·0바이트 아님·SHA-256을 검사합니다.

## 재현

```
python3 scripts/verify_edu_symbols_qa.py                     # 콘솔 요약
python3 scripts/verify_edu_symbols_qa.py --json              # 기계 판독용
python3 scripts/verify_edu_symbols_qa.py --write-report docs/edu-qa-report-2026-12-12.md
```

FAIL이 하나라도 있으면 종료 코드 1입니다. 외부 패키지 없이 표준 라이브러리만 사용합니다.

