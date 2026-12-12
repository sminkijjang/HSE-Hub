# 안전보건교육 데이터 전수 점검 결과 (2026-12-12)

PR #7(`fix/edu-official-symbols-qa`) 검증 리포트입니다. 이 문서는 `scripts/verify_edu_symbols_qa.py --write-report` 실행 결과만으로 생성되었습니다 (손으로 쓴 판정 문장·수치 없음).

| 항목 | 값 |
|---|---|
| 생성 시각 | 2026-12-12 23:21:10 KST |
| 점검 항목 | 20 |
| PASS / WARN / FAIL | 20 / 0 / 0 |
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
| PASS | 교체 사진 출처·라이선스 | 10장 모두 매니페스트 해시·공공 라이선스·원본 URL 확인 · 캡션 91곳 일치 |
| PASS | 조문 카드 순서(제110→111→114→115) | 조문 카드 5곳 모두 오름차순: data/edu/common.json 110→111→114→115 / data/edu/pro/cert-law1.json 110→111→114→125 / data/edu/pro/pro-chem.json 110→111→114→115 / data/edu/pro/regular-supervisor.json 110→111→114→115 / data/edu/pro/regular-worker.json 110→111→114→115 |
| PASS | GHS 9대 그림문자 | GHS01~GHS09 표기 확인 |
| PASS | GHS 도해 각주 조문 구분 | 각주에 제공 §111 / 게시·비치·교육 §114 명시 |
| PASS | 캐시 버스팅(스크립트) | edu.html 3개 스크립트 모두 v=20261212-cc0 |
| PASS | 캐시 버스팅(사진) | ASSET_V=20261212-cc0 · assetUrl() 적용 6곳 |
| PASS | PPTX 법령 슬라이드 | 조문 4개는 2×2 배치(all.length === 4), 3개일 때만 slice(0, 3) 적용 |
| PASS | 증거물 파일 | docs/qa-evidence-2026-12-12 26개 모두 존재·비어 있지 않음 (20.4MB) |
| PASS | 전폭 표 렌더 증거 | 2장: pptx_slide08_wide_table_msds5_20261212-cc0.png 1600x901, pptx_slide16_ox_table_20261212-cc0.png 1600x901 |
| PASS | 표 쪽 나눔(9행 이상) | table10rows_20261212-cc0.pptx — 10행이 2장(slide8, slide9)으로 나뉘어 모두 출력, (계속) 표기 1곳 |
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
| 현장 사진 참조 | 57개 |
| 폭발성 사진 GHS02 캡션 | -개 |
| 스크립트 버전 | 20261212-cc0, 20261212-cc0, 20261212-cc0 |
| ASSET_V / assetUrl() | 20261212-cc0 / 6곳 |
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
| `docs/qa-evidence-2026-12-12/regular-worker_L8_20261212-cc0.pptx` | 1,812,146 B | `f360b022e2fc33b737ee69b625dc6065332e4eed2190501522bfab5602f3182e` |
| `docs/qa-evidence-2026-12-12/cert-law1_L4_20261212-cc0.pptx` | 1,135,362 B | `4325e90bd8e417aa1e2358113dbeb8a74540ae187d4548c2692519cdfaa14b6d` |
| `docs/qa-evidence-2026-12-12/table10rows_20261212-cc0.pptx` | 1,184,076 B | `14f69a3dc46a3b5d7c04100315cc4a6743ce5b09294578828165858c76f8ec58` |
| `docs/qa-evidence-2026-12-12/crane_L9_20261212-cc0.pptx` | 1,974,400 B | `1727eeb7017b56526a782afefb768b0406eb66de4fa04743e6f18cceff8b87e7` |
| `docs/qa-evidence-2026-12-12/pptx_slide09_20261212-cc0.png` | 168,548 B | `d9497ee712cb73ad2e9ae70911d0f40069820010b0576efedd969fd4d926db15` |
| `docs/qa-evidence-2026-12-12/pptx_embedded_ghs_20261212-cc0.png` | 130,699 B | `013d0d5ea095572c973a825fcaafbad3456a240593cf75ab16b5d806bed29b25` |
| `docs/qa-evidence-2026-12-12/pptx_slide04_law4cards_20261212-cc0.png` | 183,150 B | `a885f8d0be853eb29dc309580f21eefe4ed60b74d6e71777d34bc0de9e968fd2` |
| `docs/qa-evidence-2026-12-12/pptx_certlaw1_l4_s2_4cards_20261212-cc0.png` | 186,954 B | `1baa89c6a9573fd7b5a74b35b82c494b73cec630132793b881ec678319ab0b92` |
| `docs/qa-evidence-2026-12-12/pptx_slide06_scene_regular-worker_20261212-cc0.png` | 783,090 B | `a65654424f33d311d1ee33ffcb65de56fc70db4d0a78cb3fae0331e09b05ef85` |
| `docs/qa-evidence-2026-12-12/pptx_slide08_wide_table_msds5_20261212-cc0.png` | 92,732 B | `da88771778acb862acff6f6e531a4ad896ae4b6b39fcaca2d9dd0c81d7d7153a` |
| `docs/qa-evidence-2026-12-12/pptx_slide16_ox_table_20261212-cc0.png` | 135,079 B | `0ab105e5ab994b3410dddf8026f0a5392b50aedc750e5d7db0dbca7bddf7fc95` |
| `docs/qa-evidence-2026-12-12/pptx_scene_crane_L9_20261212-cc0.png` | 816,282 B | `7c692b666ad38857f1f6f9c1a83e3652405f87b80b6a6b00ff14e35d95ae348b` |
| `docs/qa-evidence-2026-12-12/pptx_table10rows_p1_20261212-cc0.png` | 96,054 B | `e361265bbda1d659c82ae56c1a2d174ff934ab20582705becfd85ea099350d15` |
| `docs/qa-evidence-2026-12-12/pptx_table10rows_p2_20261212-cc0.png` | 59,206 B | `c336c6839656d76c6338d48eda925a6ba919aa9a3123e9a7e4431e34ce498799` |
| `docs/qa-evidence-2026-12-12/rw_l8_s2_law_20261212-cc0.png` | 454,978 B | `e737d1540a87f8082d0cfdf68946618880ae667ec7385d79bfd8f0c8bee6ce10` |
| `docs/qa-evidence-2026-12-12/web_scene_confined-space_20261212-cc0.png` | 1,572,236 B | `572a2a38b37590b54525ea5c8ffc685cbf1edea95261cad95d5565fe811253bd` |
| `docs/qa-evidence-2026-12-12/web_scene_loading-machine_20261212-cc0.png` | 1,286,005 B | `3a6e7c82faa069360d6cf23cfe6f2117a2bdb010fa244dcee46bb33b8ea714dc` |
| `docs/qa-evidence-2026-12-12/web_scene_hopper-silo_20261212-cc0.png` | 1,197,306 B | `93b0a02f21dc90056861f450e5affd50cb93a234d7fc533c04fcbc2b024fb672` |
| `docs/qa-evidence-2026-12-12/web_scene_hazardous-substance_20261212-cc0.png` | 1,125,798 B | `834c71c99a586cbee1d0e6bf9e4f4c8c77ab9a2c012d0655a37eb52f3321122a` |
| `docs/qa-evidence-2026-12-12/web_scene_explosive-substances_20261212-cc0.png` | 695,012 B | `287393c1daf1791c04a392bdd70628d0e4f8585d73c21042459f50d51cf567ac` |
| `docs/qa-evidence-2026-12-12/web_scene_tower-crane-erect_20261212-cc0.png` | 819,346 B | `8802b3647335e12979080ec04a683d4b38eb7574a101892cc617d50955ed80f3` |
| `docs/qa-evidence-2026-12-12/web_scene_wood-structure_20261212-cc0.png` | 1,202,923 B | `d8ded5673982f34cee9fc8eefb7b707d7cab1733c49c557d260f40d64d7fe05b` |
| `docs/qa-evidence-2026-12-12/web_scene_crane_20261212-cc0.png` | 1,475,979 B | `f29abe1f1cca64214934366e42cc16d91c547d517e6cb9f5e1bf1cf83c9244fe` |
| `docs/qa-evidence-2026-12-12/web_scene_ship-cargo_20261212-cc0.png` | 1,066,516 B | `e4993b95b3bc9e144134ec08d714379495a565b1796ad736d68c2db004649780` |
| `docs/qa-evidence-2026-12-12/web_scene_log-yard_20261212-cc0.png` | 1,702,959 B | `e67aceef7f10fb996235e314a9969df6cc546b971007ee18bc4f0e025a4ffe90` |
| `docs/qa-evidence-2026-12-12/README.md` | 5,167 B | `dc495ec43f0c3e6c19f5b5349df14c880711084f8049482c3b5da7065a584446` |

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

