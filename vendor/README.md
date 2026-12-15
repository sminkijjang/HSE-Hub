# vendor/ — 외부 라이브러리 로컬 사본

HSE-Hub는 게시판 인증(Supabase JS)과 교안 PPT 생성(PptxGenJS)을 외부 CDN에서만 불러왔다.
2026-12-13 iOS(iPhone Safari·인앱 브라우저)에서 `cdn.jsdelivr.net` 이 닿지 않는 순간
두 기능이 "인증 라이브러리를 불러오지 못했습니다" / "PPT 생성 도구를 불러오지 못했습니다" 로
멈추는 것이 확인되어, 같은 출처의 **로컬 사본을 1순위**로 두고 CDN은 폴백으로만 쓴다.
로더: `js/lib-loader.js` (로컬 → CDN 여러 곳 → 1회 재시도).

| 파일 | 버전 | 원본 | 라이선스 | 크기 | SHA-256 |
| --- | --- | --- | --- | --- | --- |
| `supabase-js/supabase-2.120.0.min.js` | @supabase/supabase-js **2.120.0** (UMD, minified) | https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.min.js | MIT (`supabase-js/LICENSE`) | 223,103 B | `7e292638db9d08dad58ec85c3f00f7162bf6457f5c31ff3cbbedabf80721bc8d` |
| `pptxgenjs/pptxgen.bundle-3.12.0.js` | pptxgenjs **3.12.0** (bundle: JSZip 포함) | https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js | MIT (`pptxgenjs/LICENSE`) | 477,529 B | `cd078ca9e91c6f9e061ee0a3c310d6ff157c3a71b1dea7f40fd53818017266ff` |
| `../assets/vendor/face/yunet-2026may.model` | YuNet **2026may** (변환본, 52,804 파라미터) | https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet | MIT (`assets/vendor/face/LICENSE.yunet`) | 217,660 B | 원본 ONNX `ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0` |

## 라이선스 (MIT)

- `@supabase/supabase-js`: MIT License, Copyright (c) 2020 Supabase — `vendor/supabase-js/LICENSE`
- `pptxgenjs`: The MIT License (MIT), Copyright (c) 2015-2022 Brent Ely — `vendor/pptxgenjs/LICENSE`
- YuNet 얼굴 검출 모델: MIT License, Copyright (c) 2020 Shiqi Yu — `assets/vendor/face/LICENSE.yunet`
  (자세한 형식·재빌드 방법은 `assets/vendor/face/README.md`)

MIT는 저작권 고지와 허가 문구를 사본에 포함할 것을 요구하므로, 각 라이선스 원문을 함께 두었다.

## 갱신 방법

1. 바꿀 버전의 배포 파일을 내려받아 `vendor/<lib>/<파일명>` 으로 저장한다.
2. `js/lib-loader.js` 의 `DEFS` 에 있는 로컬 URL·CDN 후보 URL 버전을 함께 올린다.
3. `sha256sum vendor/*/*.js` 로 해시를 다시 계산해 이 표와 `docs/vendor-libs.md` 를 갱신한다.
4. `docs/qa-evidence-2026-12-13-pr8-cdn/tools/cdn_block_qa.py` 를 실행해 CDN 차단 상태에서
   게시판·교안 PPT가 그대로 동작하는지 확인한다.

## 검증 기준

- `vendor/` 사본만으로 동작해야 한다(외부 요청 0). CDN은 사본이 없거나 깨졌을 때만 쓰인다.
- 화면 코드는 `window.supabase` / `window.PptxGenJS` 가 없으면 로더를 기다린 뒤 동작하고,
  로더가 모두 실패했을 때만 오류 문구를 보여준다.
