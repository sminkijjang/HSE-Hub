# assets/vendor/face — 온디바이스 얼굴 검출 모델 (YuNet)

`jsa.html` 의 「전송 전 민감정보 가림」이 사진·영상 프레임에서 **사람 얼굴(정면·옆모습·안경)** 을 찾을 때 쓰는
모델 파일이다. 브라우저는 이 파일 하나만 받아 `js/face-model.js`(순수 JS)로 추론한다 —
**WASM·CDN·외부 API·AI 토큰 0**.

| 항목 | 값 |
|---|---|
| 파일 | `yunet-2026may.model` (약 213KB) |
| 원본 | `face_detection_yunet_2026may.onnx` — [OpenCV Zoo / face_detection_yunet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) |
| 원본 sha256 | `ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0` (229,738 bytes) |
| 학습 | [ShiqiYu/libfacedetection.train](https://github.com/ShiqiYu/libfacedetection.train) |
| 논문 | *YuNet: A tiny millisecond-level face detector*, Int. J. Autom. Comput. (2023) |
| 라이선스 | **MIT License © 2020 Shiqi Yu** — 전문은 같은 폴더 `LICENSE.yunet` |
| 성능 | WIDER Face val: Easy AP 0.8844 · Medium 0.8656 · **Hard 0.7503** |
| 검출 범위 | 약 10×10 ~ 300×300 px 얼굴 (정면·측면·안경·안전모) |

## 이 파일의 형식 (변환 결과)

```
"HSEF" | u8 version(=1) | u32 jsonLen(LE) | json(UTF-8) | float32 가중치(LE)
```

- `json.layers` — Conv(1×1 `pw` / 3×3 `conv` / depthwise `dw`) · MaxPool(`pool`) · Upsample×2(`up`) · Add(`add`) · Relu
  가중치는 NHWC 활성화에 맞춘 레이아웃으로 미리 바꿔 담았다(`g=1`: `[KH][KW][OC][IC]`, depthwise: `[KH*KW][C]`).
- `json.heads` — `cls_8/16/32` · `obj_8/16/32` · `bbox_8/16/32` (Sigmoid·Transpose·Reshape 는 디코드에서 JS 로 처리)
- 눈·코·입 5점(kps) 헤드는 쓰지 않아 담지 않았다(연산·용량 절약). 52,804 파라미터.

## 다시 만들려면 (모델을 올릴 때만 — 평소 빌드에는 필요 없음)

```bash
# 1) 원본 ONNX 내려받기 (Git LFS 실제 파일 주소)
curl -sSL -o yunet26.onnx \
  https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2026may.onnx

# 2) 변환 (sha256 검증 메타가 함께 기록된다)
python3 scripts/build-face-model.py yunet26.onnx assets/vendor/face/yunet-2026may.model

# 3) 회귀 — 브라우저에서 검출·오탐·속도까지 다시 확인
node tests/jsa-redaction.test.mjs
```

## 동작 확인 (2026-12-15, 실제 사진)

- 실내 사진 1장(뒤쪽 정면 인물 + 앞쪽 **안경 쓴 옆모습** 인물): **두 얼굴 모두 검출**(0.86 / 0.84), 배경 오탐 0.
- 결과: `deliverables/pr-jsa-pii-redaction/img9800-redacted-after.jpg`,
  얼굴별 전후 비교 `img9800-face1-before-after.jpg` · `img9800-face2-before-after.jpg`.
- 속도: 1280×960 사진 1장 감지 **약 110~190ms**(Chromium, Worker 스레드).
