# AI JSA PDF·인쇄 회귀 테스트

`jsa.html` 의 **AI JSA → PDF / 인쇄 / Excel** 경로를 실제 브라우저에서 돌려 확인하는 테스트입니다.
빌드 도구 없이 **Node.js 스크립트 하나**로 실행됩니다(`tests/jsa-pdf.test.mjs`).

```
node tests/jsa-pdf.test.mjs
```

- 스크립트가 **저장소 루트를 정적 서버로 직접 띄우고**(임의 포트, 예: `http://127.0.0.1:PORT/jsa.html?test=1`)
  Playwright 로 Chromium 을 열어 검사합니다. 별도 서버를 미리 띄울 필요가 없습니다.
- 결과는 `PASS/FAIL` 목록과 마지막 줄 `N/N passed` 로 출력되며, 하나라도 실패하면 **exit code 1** 입니다.

## 준비물

| 항목 | 설명 |
|---|---|
| Node.js | 18 이상 (ESM `.mjs` 실행) |
| `playwright-core` | 브라우저 자동화. 저장소에 의존성을 넣지 않으므로 아래 중 하나로 지정합니다. |
| Chromium 실행 파일 | `playwright-core` 는 브라우저를 함께 받지 않습니다. 설치된 Chromium/headless shell 경로를 지정합니다. |

```bash
# 예: 이미 설치된 playwright-core + chromium headless shell 을 쓰는 경우
export PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core/index.mjs
export PW_EXE=/path/to/chromium_headless_shell-*/chrome-headless-shell
node tests/jsa-pdf.test.mjs
```

- `PLAYWRIGHT_CORE` 를 주지 않으면 `import('playwright-core')` 로 해석합니다(저장소 밖 `node_modules` 사용 시 `NODE_PATH` 등으로 해석되게).
- `PW_EXE` 를 주지 않으면 Playwright 기본 브라우저 경로를 씁니다.
- 최소 구성 Linux(라이브러리가 없는 CI 이미지)에서 `error while loading shared libraries: libnspr4.so` 가 나면
  NSS/NSPR 등 Chromium 의존 라이브러리 디렉터리를 `LD_LIBRARY_PATH` 로 넘겨 주세요.
- Excel(SheetJS/ExcelJS) 케이스는 jsDelivr CDN 을 쓰므로 **인터넷이 필요**합니다. 오프라인이면 해당 케이스만 실패합니다.

## 무엇을 확인하나 (17개 묶음)

| # | 묶음 | 확인 내용 |
|---|---|---|
| 1 | 기본 흐름 | 검토 완료 전 잠금 → 체크 후 클릭 즉시 진행 안내 → PDF 준비 완료 패널·쪽수·크기·다운로드 파일 형식 |
| 2 | Excel | 준비 완료 안내, 인쇄 버튼 숨김, CDN `integrity`(sha384)+`crossOrigin` 적용·통과, xlsx(ZIP) 형식 |
| 3 | 실패 안내 | 생성 실패 시 원인 안내, **숨은 「인쇄 창 열기」를 가리키지 않고** 다시 시도 안내 |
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

## 참고

- 픽스처: `tests/fixtures/doc-extract.xlsx`(SheetJS 판독), `tests/fixtures/doc-extract.docx`(fflate 판독).
- 테스트는 `?test=1` 로 열어 `JSA.debugApplyResult` 같은 테스트 훅을 씁니다(운영 화면에서는 노출되지 않음).
- 브랜치: `fix/ios-jsa-pdf-print` (Draft PR #5). `main` 병합·Production 배포는 하지 않습니다.
