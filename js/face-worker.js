/* ============================================================================
   HSE Insight Hub — 얼굴 검출 Web Worker  ·  js/face-worker.js
   · js/face-model.js(순수 JS YuNet 엔진)를 불러와 추론만 담당한다.
     무거운 연산이 화면 스레드를 붙잡지 않아 사진 업로드·JSA 생성이 멈추지 않는다.
   · 받는 쪽(js/jsa-redact.js)이 ImageData 의 버퍼를 transfer 로 넘기므로 복사가 없다.
   · 외부 요청 없음: 모델 파일은 같은 사이트의 정적 자산이다.
   ========================================================================== */
'use strict';

importScripts('face-model.js?v=20261215-face1');

self.onmessage = function (ev) {
  var d = ev.data || {};
  if (d.t === 'init') {
    self.HSEFace.load(d.model).then(function () {
      self.postMessage({ t: 'ready' });
    }, function (err) {
      self.postMessage({ t: 'fail', error: String((err && err.message) || err) });
    });
    return;
  }
  if (d.t === 'detect') {
    try {
      var rgba = new Uint8ClampedArray(d.buf);
      var r = self.HSEFace.detect(rgba, d.w, d.h, { maxSide: d.maxSide, score: d.score });
      self.postMessage({
        t: 'result', id: d.id, faces: r.faces, ms: r.ms,
        rw: r.rw, rh: r.rh, sw: r.sw, sh: r.sh
      });
    } catch (err) {
      self.postMessage({ t: 'fail', id: d.id, error: String((err && err.message) || err) });
    }
  }
};
