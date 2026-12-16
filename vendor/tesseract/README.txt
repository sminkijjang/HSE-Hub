HSE-Hub — 사진 속 「개인정보 글자」 자동 가림용 로컬 OCR 구성물
=================================================================
이 폴더의 파일은 사진 속 글자를 브라우저 안에서만 읽기 위한 것입니다.
외부 서버로 사진·글자를 보내지 않으며, AI 토큰을 쓰지 않습니다.

| 파일 | 용도 | 크기 | 라이선스 |
|---|---|---|---|
| tesseract.min.js | tesseract.js 5.1.1 (브라우저 클라이언트) | 65KB | Apache-2.0 © 2015-2024 Balearica / naptha (tesseract.js contributors) |
| worker.min.js | tesseract.js Web Worker | 121KB | 위와 같음 |
| tesseract-core-simd-lstm.js | Tesseract 5 WASM 로더 (SIMD + LSTM 전용 빌드) | 121KB | Apache-2.0 © tesseract-ocr (Google LLC, 2006-2024) |
| tesseract-core-simd-lstm.wasm | Tesseract 5 WASM 본체 | 2.7MB | 위와 같음 |
| kor.traineddata.gz | 한국어 LSTM 학습데이터 (tessdata_fast, gzip) | 1.1MB | Apache-2.0 © tesseract-ocr tessdata_fast 기여자 |

출처
  https://www.npmjs.com/package/tesseract.js        (5.1.1)
  https://www.npmjs.com/package/tesseract.js-core   (5.1.0)
  https://github.com/tesseract-ocr/tessdata_fast    (main, kor)

받은 그대로 고치지 않았습니다(SHA-256).
  tesseract.min.js               a8e29918d098b2b06e1012bdaeffb4aec0445c5d5654709023e0bd1f442a80e8
  worker.min.js                  aca1229639fc9907d86f96e825955a2b7c5716d17f3bc3acd71f9c7ab66181fc
  tesseract-core-simd-lstm.js    4aaf414ae3c2a410df8182c2169b2b6598b06d1fd595df5f1e88a1fbb1c41f52
  tesseract-core-simd-lstm.wasm  66b601224a0c4a8977bc9d92dd39841189f9ca22cc4122fcd7208cdb0961eeef
  kor.traineddata.gz             179aef48dfba131355661976fe9e574684db4e87fbee8c3cea471846919b81e7
