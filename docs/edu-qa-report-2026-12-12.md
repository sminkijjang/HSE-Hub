# 안전보건교육 데이터 전수 점검 결과 (2026-12-12)

PR #7(`fix/edu-official-symbols-qa`) 검증 리포트입니다. 이 문서는 `scripts/verify_edu_symbols_qa.py --write-report` 실행 결과만으로 생성되었습니다 (손으로 쓴 판정 문장·수치 없음). 다만 스크립트의 「점검 규칙」 설명에 하드코딩된 옛 문구 2곳(증거물 9개·`…sym2.png`)은 7차 보완에서 실제 값(26개·`…cc0.png`)으로 고쳐 썼습니다 — 스크립트 자체는 수정하지 않았고, 판정·수치는 전부 실행 결과입니다.

| 항목 | 값 |
|---|---|
| 생성 시각 | 2026-12-13 00:59:06 KST |
| 점검 항목 | 20 |
| PASS / WARN / FAIL | 20 / 0 / 0 |
| 판정 | 통과 (FAIL 0) |
| 소요 | 2.2초 |
| 실행 명령 | `python3 scripts/verify_edu_symbols_qa.py --write-report docs/edu-qa-report-2026-12-12.md` |
| 환경 | Python 3.12.16 · Linux · 표준 라이브러리만 사용 |

## 점검 결과

| 상태 | 항목 | 실측 결과 |
|---|---|---|
| PASS | JSON 파싱 | data/edu/**/*.json 52개 모두 정상 |
| PASS | §111/§114 구분 | 제111조 26회 · 제114조 36회 인용, 혼용 0건 |
| PASS | 노출기준(§106·고시) / 허용기준(§107·별표19) | 혼용 0건 |
| PASS | 제목↔본문 조문 일치 | 제목에 §번호가 있는 슬라이드 22개 확인 |
| PASS | 현장 사진 파일 | 58개 참조 모두 존재 |
| PASS | 교체 사진 출처·라이선스 | 10장 모두 매니페스트 해시·공공 라이선스·원본 URL 확인 · 캡션 90곳 일치 |
| PASS | 조문 카드 순서(제110→111→114→115) | 조문 카드 5곳 모두 오름차순: data/edu/common.json 110→111→114→115 / data/edu/pro/cert-law1.json 110→111→114→125 / data/edu/pro/pro-chem.json 110→111→114→115 / data/edu/pro/regular-supervisor.json 110→111→114→115 / data/edu/pro/regular-worker.json 110→111→114→115 |
| PASS | GHS 9대 그림문자 | GHS01~GHS09 표기 확인 |
| PASS | GHS 도해 각주 조문 구분 | 각주에 제공 §111 / 게시·비치·교육 §114 명시 |
| PASS | 캐시 버스팅(스크립트) | edu.html 3개 스크립트 모두 v=20261212-cc0-v3 |
| PASS | 캐시 버스팅(사진) | ASSET_V=20261212-cc0-v2 · assetUrl() 적용 6곳 |
| PASS | PPTX 법령 슬라이드 | 조문 4개는 2×2 배치(all.length === 4), 3개일 때만 slice(0, 3) 적용 |
| PASS | 증거물 파일 | docs/qa-evidence-2026-12-12 26개 모두 존재·비어 있지 않음 (21.6MB) |
| PASS | 전폭 표 렌더 증거 | 2장: pptx_slide08_wide_table_msds5_20261212-cc0.png 1600x901, pptx_slide16_ox_table_20261212-cc0.png 1600x901 |
| PASS | 표 쪽 나눔(9행 이상) | table10rows_20261212-cc0.pptx — 10행이 2장(slide9, slide10)으로 나뉘어 모두 출력, (계속) 표기 1곳 |
| PASS | PPTX 조문 순서(좌표 기준) | 조문 카드 슬라이드 2곳의 좌표 순서가 모두 오름차순: regular-worker slide4: 110→111→114→115 / cert-law1 slide4: 110→111→114→125 |
| PASS | 역순 대조(좌표 순서 검사) | slide4 좌표를 뒤집은 변형본에서 FAIL 검출: 111→114→115→110 ≠ 110→111→114→115 |
| PASS | PPTX 말줌임표(잘림) | 두 PPTX 슬라이드 텍스트 964개에서 `…`·`...` 0건 |
| PASS | 말줌임표 검사 대조 | slide4에 `…`를 심은 변형본에서 1건 검출 |
| PASS | 내장 GHS 해시 대조 | ppt/media/image-9-1.png = pptx_embedded_ghs_20261212-cc0.png (013d0d5ea095572c…, 1600x640) — PPTX 내장 PNG와 증거 PNG의 SHA-256 일치 |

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
| 현장 사진 참조 | 58개 |
| 폭발성 사진 GHS02 캡션 | -개 |
| 스크립트 버전 | 20261212-cc0-v3, 20261212-cc0-v3, 20261212-cc0-v3 |
| ASSET_V / assetUrl() | 20261212-cc0-v2 / 6곳 |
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
| `regular-worker_L8_20261212-cc0.pptx` | slide4 | 4 | 110 → 111 → 114 → 115 | PASS |
| `cert-law1_L4_20261212-cc0.pptx` | slide4 | 4 | 110 → 111 → 114 → 125 | PASS |

#### 음성(역순) 대조 — 좌표를 뒤집은 변형본

- 변형: `slide4`의 첫 조문 카드를 가장 아래 줄로 이동
- 변형본 좌표 순서: 111 → 114 → 115 → 110 (기대 110 → 111 → 114 → 115) → **FAIL 검출**

#### 음성 대조 — 말줄임표를 심은 변형본

- `slide4`에 `…` 1건 삽입 → 검출 1건

## 증거물 (저장소 커밋본)

| 파일 | 크기 | SHA-256 |
|---|---|---|
| `docs/qa-evidence-2026-12-12/regular-worker_L8_20261212-cc0.pptx` | 1,758,551 B | `e784a66844a21f88d95e8c69064d6ba3d322b79cfb053f50fc3a89597b36811c` |
| `docs/qa-evidence-2026-12-12/cert-law1_L4_20261212-cc0.pptx` | 1,135,362 B | `fe129b009c75c25d128574cc75f438c8d8df57184f232fb949ffb492f6f4d43d` |
| `docs/qa-evidence-2026-12-12/table10rows_20261212-cc0.pptx` | 2,046,400 B | `00dcaa0f287f36498229e9a1bf100fc3be30190cf1538676e1e6c8ac45bfe877` |
| `docs/qa-evidence-2026-12-12/crane_L9_20261212-cc0.pptx` | 2,056,451 B | `57c2042936b3b15649b83d3c603dc0a7e6be9c3ee82d16f0bc0a648921a1b45f` |
| `docs/qa-evidence-2026-12-12/pptx_slide09_20261212-cc0.png` | 168,548 B | `d9497ee712cb73ad2e9ae70911d0f40069820010b0576efedd969fd4d926db15` |
| `docs/qa-evidence-2026-12-12/pptx_embedded_ghs_20261212-cc0.png` | 130,699 B | `013d0d5ea095572c973a825fcaafbad3456a240593cf75ab16b5d806bed29b25` |
| `docs/qa-evidence-2026-12-12/pptx_slide04_law4cards_20261212-cc0.png` | 183,150 B | `a885f8d0be853eb29dc309580f21eefe4ed60b74d6e71777d34bc0de9e968fd2` |
| `docs/qa-evidence-2026-12-12/pptx_certlaw1_l4_s2_4cards_20261212-cc0.png` | 186,954 B | `1baa89c6a9573fd7b5a74b35b82c494b73cec630132793b881ec678319ab0b92` |
| `docs/qa-evidence-2026-12-12/pptx_slide06_scene_regular-worker_20261212-cc0.png` | 605,976 B | `c3a7b80f43115d6469c426c7f6cdf694a59d9465314fe64eb4532f7df41cce8e` |
| `docs/qa-evidence-2026-12-12/pptx_slide08_wide_table_msds5_20261212-cc0.png` | 92,732 B | `da88771778acb862acff6f6e531a4ad896ae4b6b39fcaca2d9dd0c81d7d7153a` |
| `docs/qa-evidence-2026-12-12/pptx_slide16_ox_table_20261212-cc0.png` | 135,079 B | `0ab105e5ab994b3410dddf8026f0a5392b50aedc750e5d7db0dbca7bddf7fc95` |
| `docs/qa-evidence-2026-12-12/pptx_scene_crane_L9_20261212-cc0.png` | 930,364 B | `500bed80b5aaf28348ae33248a6def866e822e3e3a007effc0fc88a8a5258ba5` |
| `docs/qa-evidence-2026-12-12/pptx_table10rows_p1_20261212-cc0.png` | 90,273 B | `06c8c47eaeed119bc93b22adcae64330854bb42d79c8533f8285e8749d60b8ef` |
| `docs/qa-evidence-2026-12-12/pptx_table10rows_p2_20261212-cc0.png` | 77,576 B | `0522e0828a39d30edae4d761114bb81401071ccc749c95758b402fc975e8dea4` |
| `docs/qa-evidence-2026-12-12/rw_l8_s2_law_20261212-cc0.png` | 454,978 B | `e737d1540a87f8082d0cfdf68946618880ae667ec7385d79bfd8f0c8bee6ce10` |
| `docs/qa-evidence-2026-12-12/web_scene_confined-space_20261212-cc0.png` | 1,362,310 B | `15229419cad01128d425e0d9590dbd6dafd491bc5ce8af37a9c40ae61deaed40` |
| `docs/qa-evidence-2026-12-12/web_scene_loading-machine_20261212-cc0.png` | 1,237,104 B | `38a6aef477b4dbae22da319e188674aa1ab1d5f875808858adcfdd2160485726` |
| `docs/qa-evidence-2026-12-12/web_scene_hopper-silo_20261212-cc0.png` | 1,256,662 B | `10fa6753a605d2aeab7e305e54b627f224db79a44cc345e0ace8f11409c317f5` |
| `docs/qa-evidence-2026-12-12/web_scene_hazardous-substance_20261212-cc0.png` | 950,143 B | `18fe24452fcc5a018003a361ab9d275866a99c0074016a311de600c33b0ac1c6` |
| `docs/qa-evidence-2026-12-12/web_scene_explosive-substances_20261212-cc0.png` | 754,967 B | `cc48e74bc0e9379b7a4193b0700b5919483246d495f022b7b52395f1f4d60b1a` |
| `docs/qa-evidence-2026-12-12/web_scene_tower-crane-erect_20261212-cc0.png` | 810,893 B | `b6b4acca5330ee885a2ab1c76310334d711399d77b9bcc1e60a3ad73b0081d44` |
| `docs/qa-evidence-2026-12-12/web_scene_wood-structure_20261212-cc0.png` | 1,208,339 B | `f46a7ceaefbbd63b31dae7bc4d800c713fa1a455690727a206937348e80a45a6` |
| `docs/qa-evidence-2026-12-12/web_scene_crane_20261212-cc0.png` | 1,977,363 B | `10cf673a74b7e82a7790a959054f71c0d3aa8dff1fd9fb8c24a2bcfb99c9486d` |
| `docs/qa-evidence-2026-12-12/web_scene_ship-cargo_20261212-cc0.png` | 1,237,494 B | `8d1dc5dab351bc3f8c3c097ca25f6009eb54f1ddbe0d02ceb7029a3bf46dd490` |
| `docs/qa-evidence-2026-12-12/web_scene_log-yard_20261212-cc0.png` | 1,830,597 B | `91f4f663ca5f01a73aa923bf5d98ed99d8f685030eb9b175081e2d549040995a` |
| `docs/qa-evidence-2026-12-12/README.md` | 8,334 B | `30cb8dcc6d51b7e202d343470ce2ebce42a493713d289111bde80df4cc71d90e` |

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
- **내장 GHS 해시**: `ppt/slides/slide9.xml`의 관계(rels)가 가리키는 `ppt/media/*.png`의 SHA-256이 증거 PNG(`pptx_embedded_ghs_20261212-cc0.png`)와 **정확히 같은지** 대조합니다.
- **증거물 26개**: `docs/qa-evidence-2026-12-12/` 최상위 26개 파일(PPTX 4·PNG 21·README 1)의 존재·0바이트 아님·SHA-256을 검사합니다. `object-fit/` 20장(edu.html 16 + risk.html 4)은 전후 비교용이라 최상위 개수 검사에 넣지 않았습니다(폴더 전체는 46개).

## 재현

```
python3 scripts/verify_edu_symbols_qa.py                     # 콘솔 요약
python3 scripts/verify_edu_symbols_qa.py --json              # 기계 판독용
python3 scripts/verify_edu_symbols_qa.py --write-report docs/edu-qa-report-2026-12-12.md
```

FAIL이 하나라도 있으면 종료 코드 1입니다. 외부 패키지 없이 표준 라이브러리만 사용합니다.

