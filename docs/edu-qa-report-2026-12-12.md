# 안전보건교육 데이터 전수 점검 결과 (2026-12-12)

PR #7(`fix/edu-official-symbols-qa`) 검증 리포트입니다. 이 문서는 `scripts/verify_edu_symbols_qa.py --write-report` 실행 결과만으로 생성되었습니다 (손으로 쓴 판정 문장·수치 없음).

| 항목 | 값 |
|---|---|
| 생성 시각 | 2026-12-12 21:01:04 KST |
| 점검 항목 | 15 |
| PASS / WARN / FAIL | 15 / 0 / 0 |
| 판정 | 통과 (FAIL 0) |
| 소요 | 1.4초 |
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
| PASS | 캐시 버스팅(스크립트) | edu.html 3개 스크립트 모두 v=20261212-sym2 |
| PASS | 캐시 버스팅(사진) | ASSET_V=20261212-sym2 · assetUrl() 적용 6곳 |
| PASS | PPTX 법령 슬라이드 | 조문 4개는 2×2 배치(all.length === 4), 3개일 때만 slice(0, 3) 적용 |
| PASS | 증거물 파일 | docs/qa-evidence-2026-12-12 7개 확인 (3.5MB) |
| PASS | PPTX 법령 슬라이드 조문 카드 | regular-worker_L8_20261212-sym2.pptx — 네 조문 모두 표시(slide4.xml: 110→111→114→115) / 이미지 7개(최대 1600x640) |
| PASS | PPTX 도해 이미지 | 가로 1600px 이상 PNG 7개(최대 1600x640) |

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
| 스크립트 버전 | 20261212-sym2, 20261212-sym2, 20261212-sym2 |
| ASSET_V / assetUrl() | 20261212-sym2 / 6곳 |
| PPTX 슬라이드 | 17장 |
| PPTX 삽입 PNG 최대 | 1600x640 |

### 조문 카드 배열 순서 (원문 확인)

- `data/edu/common.json 110→111→114→115`
- `data/edu/pro/cert-law1.json 110→111→114→125`
- `data/edu/pro/pro-chem.json 110→111→114→115`
- `data/edu/pro/regular-supervisor.json 110→111→114→115`
- `data/edu/pro/regular-worker.json 110→111→114→115`

### PPTX 법령 슬라이드의 조문 순서 (pptx XML 직접 확인)

- `ppt/slides/slide4.xml: 110→111→114→115`

## 증거물 (저장소 커밋본)

| 파일 | 크기 | SHA-256 |
|---|---|---|
| `docs/qa-evidence-2026-12-12/regular-worker_L8_20261212-sym2.pptx` | 2,034,215 B | `7067d75a616c5cff4e48d174e9f3df603db67ab88710f7dc603ebb810bbb297b` |
| `docs/qa-evidence-2026-12-12/pptx_slide09_20261212-sym2.png` | 174,668 B | `0906e137bc88aac9d1cfaf8f8a8a57c82ad69a3f794ed674c5254c49601aefb2` |
| `docs/qa-evidence-2026-12-12/pptx_embedded_ghs_20261212-sym2.png` | 167,702 B | `ece620a1575edaa657d408d4322b49a9d79ce8eb37e95d618798113d4ca77691` |
| `docs/qa-evidence-2026-12-12/pptx_slide04_law4cards.png` | 179,102 B | `a4863643cbb654dff405d0053276e571e4d6354099e19432b953c11ad11dcc12` |
| `docs/qa-evidence-2026-12-12/pptx_certlaw1_l4_s2_4cards.png` | 179,941 B | `1168486a4a5238cc01a0c949fe33b8b55d9ccf264eb652bd55040d5f7167b961` |
| `docs/qa-evidence-2026-12-12/explosive_l9_s4_20261212-sym2.png` | 621,983 B | `b801fd07ea8ba622fc9728b2fde478d714d9643911ed2ee835a6b5b2206418fd` |
| `docs/qa-evidence-2026-12-12/rw_l8_s2_law_20261212-sym2.png` | 282,212 B | `4632d2c7da376b13f6f15cac7a12aac7b1c0a1cbda530a6d9ab9209cdc4de4ae` |

## 점검 규칙

- **§111 vs §114**: 한 번의 순회로 7개 규칙을 적용하고 같은 문자열은 한 번만 보고합니다. R1 `§111` 문장 + 게시·비치·교육(같은 문장에 `§114` 없음), R2 `§114` 문장 + 양도·제공, R3 같은 문자열에서 `§111②`(변경된 MSDS 제공)을 게시·비치·교육 근거로 사용, R4 `cite`가 §111인 카드 본문에 게시·비치·교육, R5 `cite`가 §114인 카드 본문에 제공·양도, R6 표 한 행에 `§111②`과 게시·비치가 동시 출현, R7 “제공받은 사업주는 … 게시”처럼 `§114` 조문 없이 §111 문단에 게시 의무를 붙인 문장.
- **노출기준 vs 허용기준**: `노출기준` 구간에 별표 19·§107이 붙으면 오류, `허용기준` 구간에 §106·노출기준 고시가 붙으면 오류.
- **제목↔본문**: 제목에 `§번호`가 있으면 같은 슬라이드의 본문·표·해설에 같은 조문이 있는지 확인.
- **사진 일치**: `explosive.webp`를 쓰는 슬라이드의 캡션·포인트·나레이션에 사진에 없는 설비(반응기·칼럼·압력계·게이지 등)가 남아 있으면 오류.
- **조문 카드 순서**: `cite` 목록이 2개 이상인 조문 카드 배열 중 MSDS 조문 110·111이 함께 있는 것(법령 슬라이드)만 대상으로, 조문 번호가 오름차순인지 확인합니다(110→111→114→115). 비상조치·보건조치처럼 114 한 장만 섞인 슬라이드는 대상이 아닙니다.
- **캐시 버스팅**: `edu.html`의 세 스크립트 버전 쿼리 일치와 `js/edu.js`의 `ASSET_V`/`assetUrl()` 적용.
- **PPTX**: 소스에 `all.length === 4`(2×2 배치)가 있는지, 커밋된 `.pptx`의 한 슬라이드에 §110·§111·§114·§115가 모두 있고 문서 순서대로인지, 가로 1600px 이상 PNG가 삽입됐는지.

## 재현

```
python3 scripts/verify_edu_symbols_qa.py                     # 콘솔 요약
python3 scripts/verify_edu_symbols_qa.py --json              # 기계 판독용
python3 scripts/verify_edu_symbols_qa.py --write-report docs/edu-qa-report-2026-12-12.md
```

FAIL이 하나라도 있으면 종료 코드 1입니다. 외부 패키지 없이 표준 라이브러리만 사용합니다.

