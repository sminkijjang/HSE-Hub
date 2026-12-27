HSE-Hub — 사진 속 「개인정보 글자」 자동 가림용 로컬 OCR 구성물
=================================================================
이 폴더의 파일은 사진 속 글자를 브라우저 안에서만 읽기 위한 것입니다.
외부 서버로 사진·글자를 보내지 않으며, AI 토큰을 쓰지 않습니다.
모든 파일은 같은 출처(HSE-Hub)에서만 불러옵니다 — CDN·외부 다운로드 fallback 은 없습니다.

| 파일 | 용도 | 크기 | 라이선스 |
|---|---|---|---|
| tesseract.min.js | tesseract.js 5.1.1 (브라우저 클라이언트) | 65KB | Apache-2.0 © 2015-2024 Balearica / naptha (tesseract.js contributors) |
| worker.min.js | tesseract.js Web Worker | 121KB | 위와 같음 |
| tesseract-core-simd-lstm.js | Tesseract 5 WASM 로더 (SIMD + LSTM 전용 빌드) | 121KB | Apache-2.0 © tesseract-ocr (Google LLC, 2006-2024) |
| tesseract-core-simd-lstm.wasm | Tesseract 5 WASM 본체 (SIMD) | 2.7MB | 위와 같음 |
| tesseract-core-lstm.js | Tesseract 5 WASM 로더 (표준 portable, SIMD 미지원 기기용 fallback) | 121KB | 위와 같음 |
| tesseract-core-lstm.wasm | Tesseract 5 WASM 본체 (표준 portable) | 2.7MB | 위와 같음 |
| kor.traineddata.gz | 한국어 LSTM 학습데이터 (tessdata_fast, gzip) | 1.1MB | Apache-2.0 © tesseract-ocr tessdata_fast 기여자 |
| eng.traineddata.gz | 영어 LSTM 학습데이터 (tessdata_fast, gzip) | 2.0MB | Apache-2.0 © tesseract-ocr tessdata_fast 기여자 |
| LICENSE-Apache-2.0.txt | tesseract.js-core 5.1.0 동봉 Apache-2.0 라이선스 전문 | 11KB | Apache-2.0 |
| LICENSE-tessdata_fast-Apache-2.0.txt | tessdata_fast 4.1.0 LICENSE 전문 | 11KB | Apache-2.0 |
| NOTICE.txt | 출처·버전·해시·저작권 고지 | — | — |

출처
  https://www.npmjs.com/package/tesseract.js        (5.1.1)
  https://www.npmjs.com/package/tesseract.js-core   (5.1.0, tarball sha256 64df55e1352a4744001e5b0013b854f9cb8957b5e3689b71408d4a1618ef516b)
  https://github.com/tesseract-ocr/tessdata_fast    (4.1.0 tag → commit 65727574dfcd264acbb0c3e07860e4e9e9b22185, main)

받은 그대로 고치지 않았습니다(SHA-256).
  tesseract.min.js               a8e29918d098b2b06e1012bdaeffb4aec0445c5d5654709023e0bd1f442a80e8
  worker.min.js                  aca1229639fc9907d86f96e825955a2b7c5716d17f3bc3acd71f9c7ab66181fc
  tesseract-core-simd-lstm.js    4aaf414ae3c2a410df8182c2169b2b6598b06d1fd595df5f1e88a1fbb1c41f52
  tesseract-core-simd-lstm.wasm  66b601224a0c4a8977bc9d92dd39841189f9ca22cc4122fcd7208cdb0961eeef
  tesseract-core-lstm.js         49018a56f6da7b8dff27b74d12f2e22f4c3ae4bf260140b20b8f684cfed65e62
  tesseract-core-lstm.wasm       5db58ea4d1bd4256be81e8ae3b4fa226c4625dfba1850b1b3308dbf3700e9929
  kor.traineddata.gz             179aef48dfba131355661976fe9e574684db4e87fbee8c3cea471846919b81e7
  eng.traineddata.gz             2a66ec904bc0e7657b27e200a874c01e1bc8a58b756cbbaa9afbae736fa50edc

영문 학습데이터 추가 메타 (Issue #34 HSE-JSA-FINAL-OCR-FIX-01, 2026-12-24)
  출처        tessdata_fast 4.1.0 태그 → pinned commit 65727574dfcd264acbb0c3e07860e4e9e9b22185
              (main HEAD 87416418657359cb625c412a48b6e1d6d41c29bd, 2024-08-01)
              eng.traineddata blob SHA-1 bbef4675053b5b468cdb477053e28b1c698ba08e (size 4,113,088B, 원본 그대로)
  라이선스    Apache-2.0 (LICENSE 11,358B, git blob d645695673349e3947e8e5ae42332d0ac3164cd7, sha256 cfc7749b…)
  압축        gzip -n -9 (원본 4,113,088B → 1,976,293B, 추가 1.98MB), gzip -t / 해제 후 sha256 재확인
  평문 SHA256 7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2
  호환 확인   kor.traineddata.gz 해제 git blob 60986d44497689f3abace0b148199476d93292e1 (tessdata_fast kor,
              1,677,415B) — 같은 저장소·같은 4.1.0 태그 트리·같은 LSTM 전용 코어(tesseract.js 5.1.1, OEM 1)
  캐시        tesseract.js createWorker cacheMethod:'none' (격리 cold start) — 손상/누락 모델 응답이
              IndexedDB 캐시에 남아 이후 로드를 오염시키지 않는다.

디바이스 게이트 (js/jsa-textmask.js)
  · UA 문자열이 아니라 로컬 기능 탐지(WebAssembly.validate: 최소 wasm + SIMD v128.const 모듈)로
    코어를 고른다: SIMD 지원 → simd-lstm 우선, 실패 시 portable(lstm) 로컬 fallback 1회.
    SIMD 미지원 → portable(lstm) 로컬 코어만 시도.
  · WebAssembly 자체가 없으면 ocr_unsupported_device 로 명확히 안내하고, 사진은 로컬 보존(원본·preview·UID) +
    AI/서버 전송 차단(fail-closed)을 유지한다. CDN fallback 은 절대 없다.
  · portable core(tesseract-core-lstm.js/.wasm)는 SIMD core 와 같은 tesseract.js-core 5.1.0 npm 패키지
    (tarball sha256 64df55e1…)에서 나온 같은 버전 빌드임을 해시로 확인했다.
