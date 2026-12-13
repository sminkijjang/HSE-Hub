# PR #9 rebase(cce2279) 결과 보고 — 2026-12-13

## 한 줄 요약

`feat/edu-onboarding-pilot`(PR #9, Draft)을 최신 `main` **cce2279**(PR #8 디자인 1단계 병합본) 위로 rebase했습니다. **PR #8이 되돌아간 곳 0**, PR #9 시범 교시 기능은 전부 그대로이며, 320·390·1440px과 CDN 전면 차단에서 넘침 0·JS 오류 0, 자막 잘림 0, PPTX 17장을 실측으로 확인했습니다.

## 1. 커밋

| | |
|---|---|
| rebase 전 | `e5ce2c8` (기준 `19a4234`) |
| rebase 후 | **`5d62798`** (기준 `cce2279`, 커밋 34개) |
| 충돌 | 4회, 모두 `edu.html` 스크립트 버전 블록 |
| 해결 방식 | PR #8의 `lib-loader`·`vendor`·`shell.js` 줄은 그대로, PR #9의 `edu-svg.js`·`edu.js` 캐시 버전만 채택 |
| 백업 | 로컬 `backup/pr9-pre-rebase-e5ce2c8`, 원격 `backup/pre-pr8-19a4234` 유지 |

## 2. PR #8 보존 (수치)

- PR #8이 바꾼 **309개 파일** 중 텍스트 77개, **추가 줄 23,467개**를 HEAD와 대조 → **불일치 1줄**.
  그 1줄은 `edu.html`의 `js/edu.js?v=20261213-lib1` → `?v=20261213-r7` **캐시 버전 문자열**로, PR #9가 `js/edu.js`를 수정했기 때문에 반드시 올라가야 하는 값입니다(코드 변경 아님).
- `css/components.css`·`tailwind-built.css`·`tokens.css`·`base.css`, `js/shell.js`·`lib-loader.js`, `index/jsa/risk.html`, `vendor` 2종, `docs/rollback-pr8.md` 는 `cce2279`와 **blob 해시 동일**.
- PR #8의 `js/edu.js` 기능 3종(Supabase HSELibs 폴백·`pptEnsurePptx`·PPT 준비 토스트) 모두 남아 있음.
- PR #9 쪽도 병합 3개 파일을 뺀 **187개 파일이 rebase 전과 바이트 동일**(파일 목록 190개·+31,686/−37 동일).

## 3. 웹 실측 (18셀)

- 넘침 **0px 18/18**, JS 오류 **0건**.
- CDN 전면 차단(allcdn)에서도 셸·메뉴·모달 정상, 실패한 요청은 차단한 외부 도메인(fonts·supabase)뿐.
- 모바일 메뉴: 열림 → **Esc 닫힘 + 포커스 복귀 + aria-expanded=false** (18/18).
- 「수강 규칙」 버튼: 투명 터치 판 **87~91 × 44px**(≤900px), 모달 오른쪽 넘침 0.

## 4. 시범 교시

- 15장, 실사 3장(4·7·12장, 1536×864, `contain`), 자막 **210 샘플 잘림 0**, 순차 등장 1→2→4→6→9 누적, 퀴즈 4문항 합격.
- PPTX **17장·말줄임표 0·1,910,439 bytes**(rebase 시점). rev.8에서 개인정보 제거로 다시 만든 파일은 **1,910,977 bytes**입니다(같은 17장·말줄임표 0).
- 타 과정 5종 회귀: 웹 15장·넘침 0, PPTX 17장·말줄임표 0. 기존 `verify_edu_symbols_qa.py` **PASS 20 / FAIL 0**.

## 6. 배포·Preview

- PR #9는 **Draft 유지**, `main` 병합·Production 배포 없음.
- Vercel Preview: 커밋 `f4de510`에 대해 **`Vercel | failure | Deployment rate limited — retry in 24 hours`** 상태가 달렸습니다. 무료 플랜의 하루 배포 한도 때문이며, 코드·빌드 오류가 아닙니다. 이 커밋의 Preview URL/Deployment ID는 아직 없고, 한도가 풀린 뒤(24시간 후) 재생성해야 합니다. 그 전까지는 이 문서와 `docs/qa-evidence-2026-12-13-pr9-rebase-cce2279/`의 로컬 실측 증거로 검토합니다.

## 7. 남긴 것

- PR #9는 **Draft 유지**, `main` 병합·Production 배포·전체 교육자료 확대 없음.
- 실측 환경은 Playwright Chromium 헤드리스 에뮬레이션입니다. 실제 아이폰 Safari 렌더는 사용자 확인이 필요합니다.
- 증거: [`docs/qa-evidence-2026-12-13-pr9-rebase-cce2279/`](qa-evidence-2026-12-13-pr9-rebase-cce2279/README.md)
- 로컬 환경의 GitHub 프록시가 큰 업로드를 413으로 막아, rebase 커밋을 임시 브랜치로 나눠 올린 뒤 본 브랜치 ref만 이동했습니다(임시 브랜치는 삭제). 결과 트리는 `f4de510` 하나로 동일합니다.
