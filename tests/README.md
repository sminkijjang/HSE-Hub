# AI JSA PDF·인쇄 회귀 테스트

`jsa.html` 의 **AI JSA → PDF / 인쇄 / Excel → 승인 워크플로 표시** 경로를 실제 브라우저에서 돌려 확인하는 테스트입니다.
빌드 도구 없이 **Node.js 스크립트 하나**로 실행됩니다(`tests/jsa-pdf.test.mjs`).

```
node tests/jsa-pdf.test.mjs
```

- 스크립트가 **저장소 루트를 정적 서버로 직접 띄우고**(임의 포트, 예: `http://127.0.0.1:PORT/jsa.html?test=1`)
  Playwright 로 Chromium 을 열어 검사합니다. 별도 서버를 미리 띄울 필요가 없습니다.
- 결과는 `PASS/FAIL` 목록과 마지막 줄 `N/N passed` 로 출력되며, 하나라도 실패하면 **exit code 1** 입니다.
  (전체 192개 확인 항목 / 24개 묶음)
- 서버 응답 정규화(복수 위험요소·대책)는 외부 호출 없는 별도 테스트로 확인합니다: `node tests/jsa-multi-hazards.test.mjs` (14항목).
- 일부 묶음만 돌리려면 `JSA_PDF_TEST_ONLY=18,19` 처럼 묶음 번호를 줍니다(디버깅용).

## 평가 방식 · KOSHA 공식 기준 · 회사 표준 분석 · 평가표 테스트 (2026-12-17)

```bash
node tests/jsa-eval.test.mjs     # 159항목
```

`jsa.html` 의 **평가 방식 선택(기본 JSA) · KOSHA 공식 프리셋(3×3 빈도×강도 · 체크리스트 적정/보완 · 3단계 판단법 상·중·하) · 회사 표준 문서 → 규칙 추출 · 평가표 생성/수정 · 내 양식 채우기 · 규칙 저장**
경로를 확인합니다. 외부 AI 호출은 하지 않고 `/api/jsa-standard-analyze` · `/api/jsa-analyze` 를 가로채 모의 응답을 씁니다.

- 기본 JSA 는 그대로: 평가표 카드가 숨고, 요청 본문에 `eval` 이 실리지 않으며, 표준 12열 미리보기 머리행이 유지됩니다.
- KOSHA 공식 기준(안내서·고용노동부고시 제2026-73호)이 기본 프리셋: 3×3(빈도 2 × 강도 3 = 6 보통, 3×3=9 높음, 1×2=2 낮음) · 체크리스트 적정(○)/보완(×) · 위험성 수준 하/중/상. 화면·결과 카드·Excel 에 `KOSHA 공식 기준 (안내서)` 배지와 출처가 붙습니다.
- 회사 표준 문서를 올면 회사 기준으로 덮어쓰고, 「KOSHA 공식 기준으로 초기화」로 프리셋에 되돌아옵니다.
- 문서에 없는 값은 만들지 않는지: 모의 응답의 `missing[]` 이 화면에 그대로 안내되는지 봅니다.
- 평가표: 빈도 2 × 강도 4 = 8, 등급 `중간`(문서 기준 5~8) — 칸을 고치면 16/`매우 높음` 으로 다시 계산되고 문서에 반영됩니다.
- 모바일 390px: 표 대신 카드로 나뉘고 가로 넘침이 0 입니다.
- 내 양식 채움: 빈도·강도·위험도·등급, 점검 항목·판정, 위험성 수준 열을 인식하고 `2/3/6/보통`, 적정/보완, 상/중/하를 채웁니다.
- 저장: 게스트는 localStorage, 정회원인데 `jsa_eval_profiles` 표가 없으면 브라우저로 대체하고 그 사실을 화면에 밝힙니다.
- 저장 → 다시 열기: 저장 레코드(`jsa_documents.items[]`)에 빈도·강도·위험도·등급이 남고, 과거 JSA에서 다시 열어도 그대로 복원됩니다.

설계·저장 위치·한계는 `docs/jsa-eval-standard.md` 에 정리했습니다.
스크린샷: `deliverables/pr55-kosha/screens/`

## 문서 이미지 자동 가림 테스트 (P0-2, 2026-12-17)

```bash
python3 tests/make_jsa_doc_scene.py    # 가짜 JSA 문서 이미지 + 스캔 PDF 만들기
python3 tests/p02_docmask_verify.py    # 24항목
```

`/api/jsa-upgrade` 의 `docImages`(문서 사진·스캔 PDF 페이지)와 `/api/jsa-standard-analyze` 의 `images` 가
**AI로 나가기 전에 브라우저에서 가려지는지** 실제 브라우저로 확인합니다(`/api/*` 는 페이지 안에서 가로챔).

- 요청 본문의 base64 이미지를 꺼내 원본과 픽셀 비교 — 머리(회사·부서·이름·전화·사번) 영역만 바뀌고 표 본문은 그대로.
- 보낸 이미지를 다시 로컬 OCR 로 읽어 **가짜 전화·이름·회사명이 읽히지 않고** 작업내용·위험요인은 읽히는지.
- `redaction.docImagesMasked`·`docImageRegions`(표준 문서는 `imagesMasked`·`imageRegions`) 기록.
- 스캔 PDF 페이지 경로, 문서에 붙은 사람 얼굴(YuNet), 「전송 전 가림」 끄기 → 경고 확인창,
  OCR 엔진 차단 → 경고 후 **취소하면 전송 0건**, 모바일 390px 가로 넘침 0px.
- 결과물: `deliverables/p02-doc-mask/`(원본·전송본 이미지, 스크린샷, `result.json`).
- 속도: `python3 tests/p02_docmask_perf.py` — 문서 1장 약 0.8~0.9초(989×1280 · 1236×1600).

## 전송 전 민감정보 가림 테스트

```bash
node tests/jsa-redaction.test.mjs     # 66항목
```

`jsa.html` 의 **전송 전 가림**(텍스트 자동 치환 · 사진·영상 사람 모자이크)을 확인합니다.

- 스텁 fetch 로 `/api/jsa-analyze` · `/api/jsa-upgrade` 요청 **본문**을 캡처해, 원본 개인정보가 빠지고
  `[연락처]`·`[이메일]`·`[주민번호]`·`[회사명]` 표식이 실리는지 봅니다.
- 공개 인물 사진(`tests/fixtures/face-grace-600.jpg`, public domain)으로 사진을 만들어 업로드하고,
  전송된 이미지의 얼굴 영역 픽셀이 실제로 바뀌었는지(모자이크) 비교합니다. 손으로 가리기(브러시) 저장 후
  다시 전송해도 확인합니다.
- **오탐 0**: 사람이 없는 사진(벽·선반·설비)은 한 곳도 가리지 않는지, 얼굴 모델 파일을 **차단**한 상황에서는
  아무것도 잘못 가리지 않고 「직접 가려 주세요」 안내만 하는지 확인합니다.
- 영상은 오디오 제외가 고정 ON인지, 프레임만 전송되는지 봅니다.
- **속도**: 텍스트 <5ms, 얼굴 모델 로드 <1.5s, 사진 1장 감지 <600ms, 전 경로 <900ms, 업로드→가림 배지 <2.5s.
- 외부 AI 호출·CDN 요청은 없습니다(얼굴 모델은 저장소 안 정적 자산).

## 커뮤니티 게시판 — 사진 얼굴 자동 가림 + 광고·스팸 차단 테스트

```bash
python3 tests/board_blur_spam_test.py     # 98항목 (자동 가림 fail-closed + 응답 완료 계약 회귀 포함)
```

`index.html#board` 글쓰기에서 사진을 고르면 **업로드 전에** 브라우저 안에서 사람 얼굴을 찾아 모자이크하는지,
「가림 편집」(네모·브러시)으로 덧가린 결과가 반영되는지, Storage 로 올라간 바이트가 **가린 픽셀 그대로**인지
(원본 미전송) 확인합니다. 얼굴 밖 배경은 건드리지 않는지(과잉 가림 아님)도 픽셀로 봅니다.
같은 파일에서 광고·스팸 1차 차단(도박·성인·불법대출·오픈채팅 유도·단축 URL·링크 도배·같은 글자 반복)이
글·댓글 등록을 막는지, `law.go.kr`·`kosha.or.kr` 링크가 있는 정상 HSE 글은 통과하는지도 확인합니다.
Supabase REST·Auth·Storage 는 픽스처로 가로채고, 업로드 본문은 따로 받아 해시로 비교합니다.

자동 가림이 오류·미검증·예외로 끝나면 성공 토스트 없이 「자동 가림 실패」로 표시하고 업로드·글 등록을 막는지
(fail-closed), 「다시 가림」 성공 뒤에만 업로드되는지, 실패 사진을 삭제(제외)할 수 있는지도 같은 파일에서 확인합니다.
응답 완료 계약(`HB.checkMaskResult`)도 같은 파일에서 확인합니다 — 불완전·누락·미지 응답과 `verified !== true` 는 차단,
의도된 OCR 꺼짐(`text_off`/`ocr_off`)은 수동 확인 안내와 함께 통과, 실제 OCR 실패·미검증은 차단,
force 모드의 `engine: 'off'` 완료 응답은 `engineOff` 로 구분해 통과하되 오류·미완료 엔진은 차단,
얼굴 0곳 감지 카드·첨부 바·토스트에 글자·번호판·로고 직접 확인 안내가 뜨는지 봅니다.

설계·규칙·한계는 `docs/board-photo-blur.md` 에 정리했습니다.

## 준비물

| 항목 | 설명 |
|---|---|
| Node.js | 18 이상 (ESM `.mjs` 실행, 전역 `fetch`·`TextDecoder` 사용) |
| `playwright-core` | 브라우저 자동화. 저장소에는 의존성을 넣지 않으므로 아래 중 하나로 지정합니다. |
| Chromium 실행 파일 | `playwright-core` 는 브라우저를 함께 받지 않습니다. 설치된 Chromium/headless shell 경로를 지정합니다. |
| 인터넷 연결 | Excel(ExcelJS·SheetJS)·문서 판독(fflate) 케이스가 jsDelivr CDN 을 씁니다. 오프라인이면 그 케이스만 실패합니다. |

```bash
# 예: 이미 설치된 playwright-core + chromium headless shell 을 쓰는 경우
export PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core/index.mjs
export PW_EXE=/path/to/chromium_headless_shell-*/chrome-headless-shell
node tests/jsa-pdf.test.mjs
```

- `PLAYWRIGHT_CORE` 를 주지 않으면 `import('playwright-core')` 로 해석합니다(저장소 밖 `node_modules` 사용 시 `NODE_PATH` 등으로 해석되게).
- `PW_EXE` 를 주지 않으면 Playwright 기본 브라우저 경로를 씁니다.
- 최소 구성 Linux(라이브러리가 없는 컨테이너)에서 `error while loading shared libraries: libnspr4.so` 가 나면
  NSS/NSPR 등 Chromium 의존 라이브러리 디렉터리를 `LD_LIBRARY_PATH` 로 넘겨 주세요.
  GitHub Actions 같은 환경에서는 `npx playwright install --with-deps chromium` 이 이 라이브러리까지 설치합니다.

## 픽스처 출처 (`tests/fixtures/`)

두 파일 모두 **테스트만을 위해 직접 만든 중립 더미 파일**입니다. 실제 회사 문서·개인 정보·외부 배포물을 쓰지 않았고,
인터넷에서 내려받은 파일도 아닙니다(손으로 최소 OOXML 구조를 작성).

| 파일 | 만든 방법·내용 | 테스트가 확인하는 표식 |
|---|---|---|
| `tests/fixtures/doc-extract.xlsx` | 최소 OOXML 스프레드시트(ZIP). `xl/worksheets/sheet1.xml` 에 **2열×3행 inlineStr**(`sharedStrings.xml` 없음) — `HSE-JSA-2026-001 / 구분`, `문서 판독 테스트용 예시 문서입니다… / 작업 내용`, `1. 작업전 — 방호 덮개 해체 상태 확인 … / 위험 요소` | SheetJS 로 읽은 텍스트에 `HSE-JSA-2026-001` 포함·길이 100자 이상 |
| `tests/fixtures/doc-extract.docx` | 최소 OOXML 문서(ZIP). `word/document.xml` 한 개에 문단 2개 — `DOCX MARKER — 문서 판독 테스트용 본문입니다.`, `HSE-JSA-2026-001 작업 개요와 위험요인을 담은 예시 문단.` | fflate(DecompressionStream 미지원 분기)로 읽은 텍스트에 `DOCX MARKER` 포함 |

두 파일은 `tests/jsa-pdf.test.mjs` 10번 묶음(SRI·문서 판독)에서만 쓰이며, 운영 사이트 자산이 아닙니다.
내용을 바꿀 때는 위 표식 문자열을 함께 유지해야 테스트가 의미를 가집니다.

## 무엇을 확인하나 (24개 묶음 / 192항목)

| # | 묶음 | 확인 내용 |
|---|---|---|
| 1 | 기본 흐름 | 검토 완료 전 잠금 → 체크 후 클릭 즉시 진행 안내 → PDF 준비 완료 패널·쪽수·크기·다운로드 파일 형식 |
| 2 | Excel | 준비 완료 안내, 인쇄 버튼 숨김, CDN `integrity`(sha384)+`crossOrigin` 적용·통과, xlsx(ZIP) 형식 (묶음 1 안에서 함께 확인) |
| 3 | 실패 안내 | 생성 실패 시 원인 안내, **숨은 「인쇄 창 열기」를 가리키지 않고** 다시 시도 안내 (묶음 1 안에서 함께 확인) |
| 4 | 아이폰 공유 | `navigator.share` 로 PDF 전달, 성공 시 자동 다운로드 없음, 취소(AbortError) 시 다운로드 0건 + 수동 다운로드 동작 |
| 5 | 인앱 브라우저 | 카카오톡 UA: 인쇄 대신 공유·저장 안내, 공유 미지원 시 공유 버튼 숨김, 자동 다운로드 |
| 6 | 문서 없음 | 먼저 작성 안내 후 중단 |
| 7 | 초장문 행 | 쪽 나눔(↳ 계속), 문장 번호·근거 손실 0, 쪽 번호 `Page n / N`·`1 / N`, UI 양보, **쪽 캔버스 동시 생존 1장 이하** |
| 8 | 시간 제한 | `timeoutMs` 초과 시 중단·알림 |
| 9 | 디버그 훅 | `JSAPdf.debugBase64` 미노출 |
| 10 | 문서 판독 SRI | SheetJS·fflate `integrity`(sha384) 적용·통과(xlsx·docx 판독) |
| 11 | 목록 게이트 | 임시저장·반려 문서의 PDF·Excel 잠금(🔒)·차단 안내·카드 강조, 검토완료 문서는 정상 출력 |
| 12 | 패널 인쇄 일치 | 편집기를 바꿔도 「인쇄 창 열기」는 패널을 만든 그 문서를 인쇄 |
| 13 | 긴 값 잘림 없음 | 긴 Date·Doc. No.·작업명·승인 띠·구분 칸·기본정보가 **글자 손실 없이** 인쇄 영역 안에 그려짐 |
| 14 | 극단 길이 | A4 한 쪽에 담을 수 없는 길이는 무음 잘림 대신 `HEADER_TOO_LONG` 오류 + 사용자 안내(캔버스 0장) |
| 15 | 승인 띠 출처 | 승인 띠가 **출력 대상 문서**의 상태·승인자·일시를 쓴다(PDF = 인쇄본, 다른 문서 상태가 섞이지 않음, 저장 전 초안은 「미승인 초안」) |
| 16 | Excel 공유 규칙 | 공유 성공 시 자동 다운로드 없음 / 취소 시 0건 + 「⬇ 다운로드」 유지 / Excel 패널에서는 인쇄 안 함 |
| 17 | 배율·메모리 | 기본 배율 1.5(893×1263px), 쪽 캔버스 피크 1장·4.3MB 수준, 다중 쪽 생성 정상 |
| 18 | 생성 취소 | 진행 중 새 요청 → 이전 생성이 **실제로 취소**(두 루프 비중첩) / 시간 초과 뒤 그리기·인코딩 0회 추가 / 시간 초과 직후 재시도 정상 |
| 19 | finally 해제 | 동기 `build`·`canvases`·`toDataURL` 오류 경로 모두 쪽 캔버스 0장 / `keepCanvases` 는 0쪽 빈 PDF 가 아니라 실제 쪽 수 PDF + 캔버스 |
| 20 | 결과 적용 초기화 | 새 사진·영상 분석 결과를 적용하면 이전 문서의 id·상태·승인자·일시가 남지 않고 화면·PDF·인쇄본 모두 「미승인 초안」 |
| 21 | 상태 즉시 반영 | 대시보드에서 상태를 바꾸면 열려 있는 편집기의 미리보기·승인 바·PDF·인쇄본 띠가 즉시 따라감 / 승인완료 문서를 수정(dirty)하면 「수정됨 — 재검토/저장 필요」로 바뀌고 승인자도 숨김 |
| 22 | 표시 규칙 일치 | 임시저장 문서에 검토자를 붙이지 않고, 승인 기록이 없을 때 검토자를 승인자로 표시하지 않음 — **화면·PDF·인쇄본 3곳 동일** |
| 23 | 목록 실패 안내 | 저장 목록에서 PDF 실패 시 목록 화면 안(`#histOutNotice`)에 이유+「다시 시도」, 이전 성공 패널(공유·다운로드·인쇄)은 즉시 닫힘, 재시도 성공 시 안내 제거 |
| 24 | 복수 위험요소·구분 병합 | ① `4. 개인보호구 및 안전장비` 라벨/값 범위가 다른 항목과 같아 세로 구분선이 한 줄(A:C / D:L) ② 구분 칸 rowspan = 단계의 위험요소 쌍 합, 작업 내용 칸 rowspan = 그 작업의 쌍 수 ③ PDF 병합 칸 안쪽에 가로선 0(구분 4·작업 5·위험요소 8곳) ④ 두 번째·세 번째 위험요소·대책도 PDF 에 그려짐 ⑤ 긴 문서가 여러 쪽(쪽 번호·머리행 반복·`↳ 계속`) ⑥ Excel 은 쌍마다 한 줄 + D:F/B:C 병합 ⑦ 가로 넘침 0px |

## 공식 도메인 가림(「오픈 준비 중」) 실측

```bash
python3 tests/site_lock_check.py          # 218항목
python3 tests/site_lock_check.py --shots  # 스크린샷까지
```

`js/coming-soon.js`(사이트 잠금)이 공식 호스트에서만 가림 화면을 띄우고 개발용·Preview·로컬은 그대로 여는지,
가림 화면에 브랜드명·실명·회사명·내부 주소가 없는지 봅니다.

- **실명·회사명 금지어 목록은 저장소에 두지 않습니다.** `tests/no_name.local.txt`(추적 제외, 한 줄에 하나, `#` 주석 가능)에
  두면 그 값까지 검사하고, 파일이 없으면 공개 가능한 값(`hse-hub-mu`)만 검사하며 결과 문구에 그 사실이 표시됩니다.
  ```bash
  printf '%s\n' 이름1 회사명1 > tests/no_name.local.txt   # 로컬에서만
  ```

## CI

**현재 자동 실행은 없습니다.** 원격 저장소 `sminkijjang/HSE-Hub` 에 GitHub Actions 워크플로우가 **등록되어 있지 않습니다**
(2026-12-12 확인: `GET /repos/sminkijjang/HSE-Hub/actions/workflows` → `total_count: 0`).
그래서 이 브랜치에 푸시하거나 PR 을 열어도 위 테스트가 자동으로 돌지 않고, **로컬에서 직접 실행**해 결과를 확인합니다.

```bash
node tests/jsa-pdf.test.mjs      # → 192/192 passed (24묶음), 실패 시 exit 1
```

자동화를 켜려면 둘 중 하나가 필요합니다.

1. 저장소에 `workflows` 쓰기 권한이 있는 GitHub App(또는 PAT)으로 푸시 — 현재 연결된 GitHub App 에는 이 권한이 없어
   워크플로우 파일이 포함된 푸시가 거절됩니다.
2. GitHub 웹에서 `.github/workflows/jsa-pdf-test.yml` 을 직접 추가.

<details>
<summary>등록하지 않은 워크플로우 내용(참고용)</summary>

```yaml
name: JSA PDF 테스트
on:
  push:
    branches: [fix/ios-jsa-pdf-print]
  pull_request:
    branches: [main]
  workflow_dispatch:
jobs:
  jsa-pdf:
    runs-on: ubuntu-latest
    timeout-minutes: 25
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - run: |
          npm init -y > /dev/null
          npm i --no-audit --no-fund --no-save playwright@1.49.1
          npx playwright install --with-deps chromium
      - env:
          PLAYWRIGHT_CORE: ${{ github.workspace }}/node_modules/playwright-core/index.mjs
        run: node tests/jsa-pdf.test.mjs
```

저장소에는 의존성을 넣지 않고 작업 폴더에만 설치하며, 외부 CDN 은 테스트가 쓰는 jsDelivr(ExcelJS·SheetJS·fflate) 뿐입니다.

</details>

## 참고

- 테스트는 `?test=1` 로 열어 `JSA.debugApplyResult` 같은 테스트 훅을 씁니다(운영 화면에서는 노출되지 않음).
- 브랜치: `fix/ios-jsa-pdf-print` (Draft PR #5). `main` 병합·Production 배포는 하지 않습니다.
