# PR #9 rebase(cce2279) 검증 증거 — 2026-12-13

- 기준: `main` = **cce2279**(PR #8 디자인 1단계 병합 커밋)
- 브랜치: `feat/edu-onboarding-pilot` (PR #9, **Draft 유지**)
- rebase 전: `e5ce2c8` (34커밋, 이전 기준 `19a4234`)
- rebase 후: **`5d62798`** (34커밋, 기준 `cce2279`)
- 백업: 로컬 `backup/pr9-pre-rebase-e5ce2c8`, 원격 `backup/pre-pr8-19a4234` 유지

## 1. rebase 결과

| 항목 | 값 |
|---|---|
| 재적용 커밋 | 34개 (충돌 해결 4회, 모두 `edu.html` 스크립트 버전 블록) |
| 충돌 해결 원칙 | PR #8의 `js/lib-loader.js`·`vendor/`·`js/shell.js` 줄 유지 + PR #9의 `edu-svg.js`·`edu.js` 캐시 버전 채택 |
| 남은 conflict marker | 0 |
| `origin/main...HEAD` diff | 190 files, +31,686 / −37 (rebase 전과 **완전 동일**) |
| `node --check` | edu.js · shell.js · lib-loader.js · edu-svg.js · edu-reveal.js · risk.js · jsa.js 전부 OK |

## 2. PR #8 되돌림 0 증명 (`proof/`)

- `pr8-preserved.txt` — PR #8이 바꾼 **309개 파일 / 텍스트 77개 / 추가 줄 23,467개**를 전수 검사해 HEAD에 존재하는지 확인. **불일치 1줄**은 `edu.html`의 `js/edu.js?v=20261213-lib1` → `?v=20261213-r7` **캐시 버전 문자열 하나**뿐(코드 변경 아님, PR #9가 `js/edu.js`를 고쳤으므로 필수 갱신).
- blob 해시가 `cce2279`와 **동일(SAME)**: `css/components.css`, `css/tailwind-built.css`, `css/tokens.css`, `css/base.css`, `js/shell.js`, `js/lib-loader.js`, `index.html`, `jsa.html`, `risk.html`, `js/risk.js`, `js/jsa.js`, `admin.js`, `board.js`, `chem.js`, `vendor/pptxgenjs/*`, `vendor/supabase-js/*`, `docs/rollback-pr8.md`
- `js/edu.js`의 PR #8 기능 3종 존재 확인: `HSELibs.load('supabase')` 폴백, `pptEnsurePptx()`, `'PPT 생성 도구를 준비하는 중입니다'`
- PR #9 자체 보존: `pre-namestatus.txt` = `post-namestatus.txt`(190개 동일), 병합된 3개 파일(`edu.html`·`js/edu.js`·`data/edu/common.json`)을 뺀 **187개 파일이 `e5ce2c8`과 바이트 동일**.

## 3. 웹 실측 (`pages/summary.json`)

4개 페이지(`index`·`jsa`·`risk`·`edu`) × 3뷰포트(320×568·390×844·1440×900) 정상 CDN + 2개 페이지 × 3뷰포트 **CDN 전면 차단(allcdn)** = **18셀**

| 항목 | 결과 |
|---|---|
| 가로 넘침 | **18/18 셀 0px** |
| JS 오류(pageerror·console.error) | **0건** |
| 외부 리소스 실패 | 18건 전부 의도적으로 차단한 `fonts.googleapis.com`(6) · `supabase.co`(12) 뿐 — 로컬 스텁(`/api/live-news`, `/api/edu-tts`)으로 서버 404 제거 |
| PR #8 셸 | `.hb-header`·역할 배지·`tailwind-built.css`·`components.css`·`lib-loader`·`shell.js`·`vendor` 2종 **18/18 존재** |
| 모바일 메뉴 | 18/18 셀에서 열림 → **Esc 닫힘 + 포커스 메뉴 버튼 복귀 + aria-expanded=false** |
| 수강 규칙 터치 판 | `.hb-tap::after` = **87~91 × 44px** (≤900px·거친 포인터). 알약 자체는 PR #8과 같이 89×31.3 유지, 1440px는 PC 규칙대로 판 없음 |
| 수강 규칙 모달 | 320·390·1440 모두 열림, **오른쪽 넘침 0px**, 닫기 정상 |

## 4. 시범 교시(`player/`, `ppt/`)

> **rev.8 재캡처(2026-12-13)**: 작성자 개인정보 제거 뒤 `player/*_01_orient.png`·`*_15_quiz.png` 8장과 `pptx/hire8_1_390x844.pptx`를 **현재 코드로 다시 만들었습니다**. 작성자 표기는 `HSE-Hub 교육팀`, PPTX는 17장 **1,910,977 bytes**입니다. 아래 표의 `텍스트 623`·`1,910,439 bytes`는 재캡처 전(5d62798) 측정값으로 이력입니다.

320·390·1440 + allcdn390 네 모드 모두:

| 항목 | 결과 |
|---|---|
| 슬라이드 | 15장 |
| 자막 잘림 | **210 샘플 전부 0** (`caption.json` — 3뷰포트 × 5장 × 14 위치, `-webkit-line-clamp: none`) |
| 실사 3장 | 4장 `onb-briefing.webp` · 7장 `onb-estop.webp` · 12장 `onb-ppe.webp`, 1536×864, `object-fit: contain`, 로드 완료 |
| 순차 등장 | `.rv` 단위 4~11개, 자막 위치 이동 시 1→2→4→6→9(11개 중) 등으로 누적 (`reveal.json`) |
| 퀴즈 | 4문항, 정답키 [1,1,3,3], 3문항 이상 합격 화면 확인 |
| PPTX | **17장 · 텍스트 623 · 말줄임표 0 · 1,910,439 bytes** — 4개 모드 동일(allcdn 포함 = `vendor/pptxgenjs` 로컬 경로 동작) |

## 5. 타 과정 회귀 (`regression/summary.json`)

`regular-worker` 8교시 · `cert-law1` 4교시 · `crane` 9교시 · `crane` 1교시 · `pro-risk` 1교시 — 5과정 모두 웹 15장·가로 넘침 0·JS 오류 0, PPTX 17장·말줄임표 0.

`scripts/verify_edu_symbols_qa.py` (기존 QA): **PASS 20 · WARN 0 · FAIL 0** (`proof/verify_edu_symbols_qa.txt`)

## 6. 재현

```
python3 docs/qa-evidence-2026-12-13-pr9-rebase-cce2279/tools/qa_pages.py
python3 docs/qa-evidence-2026-12-13-pr9-rebase-cce2279/tools/qa_player.py
python3 docs/qa-evidence-2026-12-13-pr9-rebase-cce2279/tools/qa_caption.py
python3 docs/qa-evidence-2026-12-13-pr9-rebase-cce2279/tools/qa_regression.py
```
로컬 정적 서버(`/workspace/tmp/rev3-qa/server.py`) + Playwright Chromium 헤드리스(`chrome-headless-shell`). **실기기(아이폰 Safari) 실측은 아니다.**

PPTX는 재현 시 4개 모드·5과정 모두 생성되지만, 저장소에는 대표 1개(`pptx/hire8_1_390x844.pptx`)만 커밋했다.
