#!/usr/bin/env python3
"""YuNet(얼굴 검출) ONNX → 브라우저용 초경량 모델 파일 변환기.

이 스크립트는 **개발할 때 한 번** 돌려 `assets/vendor/face/yunet-2026may.model` 를 만든다.
브라우저(런타임)에서는 이 파일 하나만 받아 js/face-model.js 가 순수 JS 로 추론한다
(WASM·CDN·외부 API 없음).

원본
  · 모델  : YuNet (face_detection_yunet_2026may.onnx) — OpenCV Zoo
            https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet
            라이선스 MIT © 2020 Shiqi Yu (모델 폴더의 LICENSE)
            학습: https://github.com/ShiqiYu/libfacedetection.train
            논문: YuNet: A tiny millisecond-level face detector (Int. J. Autom. Comput., 2023)
  · 형식  : ONNX (Conv/Relu/MaxPool/Resize/Add + Transpose/Reshape/Sigmoid)

출력 형식(yunet-2026may.model)
  "HSEF" | u8 version | u32 jsonLen(LE) | json(UTF-8) | float32 가중치(LE, JSON 의 layer 순서대로)

  json = {
    "model": "YuNet 2026may", "source": <URL>, "sha256": <원본 ONNX sha256>,
    "license": "MIT (c) 2020 Shiqi Yu", "input": {"order": "BGR", "scale": 1.0},
    "layers": [{op,in,out,...,wo:<가중치 시작 인덱스(float32)>,bo:<bias 시작 인덱스>}],
    "heads": [{"name":"cls_8","src":"258","c":1}, ...]
  }

  · 레이어 op: conv(pw|conv|dw) · pool · up · add · relu
  · conv 가중치는 NHWC 활성화에 맞춰 미리 바꿔 담는다.
      g=1  → [OC][KH][KW][IC]  (픽셀 하나에서 ic 가 연속 → 캐시에 유리)
      g=IC → [KH*KW][C]        (depthwise, 채널이 연속)
  · kps(눈·코·입 5점) 헤드는 쓰지 않으므로 담지 않는다(연산·용량 절약).

사용: python3 scripts/build-face-model.py <yunet.onnx> [출력경로]
"""
import hashlib
import json
import struct
import sys

import numpy as np
import onnx
from onnx import numpy_helper

HEAD_NAMES = ('cls_8', 'cls_16', 'cls_32', 'obj_8', 'obj_16', 'obj_32',
              'bbox_8', 'bbox_16', 'bbox_32')
SKIP_HEADS = ('kps_',)
SOURCE = ('https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet')


def attr(node, name, default=None):
    for a in node.attribute:
        if a.name == name:
            return onnx.helper.get_attribute_value(a)
    return default


def consumers(graph):
    """tensor name → 이 텐서를 입력으로 쓰는 노드 목록"""
    use = {}
    for n in graph.node:
        for i in n.input:
            use.setdefault(i, []).append(n)
    return use


def head_source(graph, name):
    """출력 name(cls_8 …)을 만드는 노드에서 Transpose/Reshape/Sigmoid 를 거슬러
    올라가 실제 Conv 출력 텐서 이름을 찾는다."""
    producer = {}
    for n in graph.node:
        for o in n.output:
            producer[o] = n
    cur = name
    for _ in range(8):
        n = producer.get(cur)
        if n is None:
            return None
        if n.op_type == 'Conv':
            return n.output[0]
        if n.op_type in ('Transpose', 'Reshape', 'Sigmoid'):
            cur = n.input[0]
            continue
        return None
    return None


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else 'yunet.onnx'
    dst = sys.argv[2] if len(sys.argv) > 2 else \
        'assets/vendor/face/yunet-2026may.model'
    raw = open(src, 'rb').read()
    sha = hashlib.sha256(raw).hexdigest()
    model = onnx.load_from_string(raw)
    g = model.graph
    init = {t.name: numpy_helper.to_array(t) for t in g.initializer}
    use = consumers(g)

    # 쓰지 않는 kps 헤드(및 그 입력을 만드는 conv)는 건너뛴다 → 연산·용량 절약
    keep = []
    for n in g.node:
        out = n.output[0]
        if out.startswith(SKIP_HEADS):
            continue                       # kps 최종 출력(Sigmoid 결과)
        keep.append(n)
    # kps 헤드의 conv 들은 출력 이름이 숫자다 — 최종 kps 출력의 조상 conv 를 찾아 제외
    drop = set()
    producer = {}
    for n in g.node:
        for o in n.output:
            producer[o] = n
    for hn in HEAD_NAMES:
        pass
    for name in [n.output[0] for n in g.node if n.output[0].startswith('kps_')]:
        cur = name
        for _ in range(8):
            p = producer.get(cur)
            if p is None:
                break
            if p.op_type == 'Conv':
                drop.add(p.output[0])
                break
            cur = p.input[0]

    # Relu 융합 대상 — conv 출력의 소비자가 Relu 하나뿐이면 conv 에 접어 넣고 Relu 노드는 버린다
    #   fused[conv 출력 이름] = relu 출력 이름 (다음 레이어들은 relu 출력 이름을 참조한다)
    fused = {}
    for n in keep:
        if n.op_type == 'Conv':
            users = use.get(n.output[0], [])
            if len(users) == 1 and users[0].op_type == 'Relu':
                fused[n.output[0]] = users[0].output[0]

    weights = []            # float32 목록(순서대로)
    layers = []
    heads = []

    def push(arr):
        a = np.ascontiguousarray(arr, dtype=np.float32).ravel()
        off = sum(len(w) for w in weights)
        weights.append(a)
        return off

    # .---- 텐서 이름 → 이 텐서가 만들어지지 않아도 되는지(입력 등)
    produced = set()
    for n in keep:
        produced.update(n.output)

    for n in keep:
        op = n.op_type
        out = n.output[0]
        if out in drop:
            continue
        if op == 'Transpose' or op == 'Reshape' or op == 'Sigmoid':
            continue                       # 출력단 장식 — 숫자 텐서를 그대로 쓴다
        if op == 'Conv':
            w = init[n.input[1]]
            b = init[n.input[2]] if len(n.input) > 2 and n.input[2] in init else np.zeros(w.shape[0])
            oc, icg, kh, kw = w.shape
            groups = attr(n, 'group', 1)
            strides = attr(n, 'strides', [1, 1])
            pads = attr(n, 'pads', [0, 0, 0, 0])
            dil = attr(n, 'dilations', [1, 1])
            if dil != [1, 1]:
                raise SystemExit('dilation != 1 은 지원하지 않습니다: ' + str(n.name))
            if pads[0] != pads[2] or pads[1] != pads[3]:
                raise SystemExit('비대칭 padding 은 지원하지 않습니다: ' + str(n.name))
            if groups == 1:
                if kh == 1 and kw == 1:
                    wt = np.transpose(w, (0, 2, 3, 1))          # [OC][IC]
                    mode = 'pw'
                else:
                    wt = np.transpose(w, (2, 3, 0, 1))          # [KH][KW][OC][IC]
                    mode = 'conv'
            elif icg == 1 and groups == oc:
                # depthwise: [KH*KW][C]  (그룹마다 입력 1채널 = 출력 1채널)
                wt = np.transpose(w.reshape(oc, kh, kw), (1, 2, 0))
                mode = 'dw'
            else:
                raise SystemExit('지원하지 않는 group conv: %s (W=%s g=%d)' % (n.name, list(w.shape), groups))
            relu = out in fused
            out_name = fused.get(out, out)          # Relu 를 접었으면 relu 출력 이름으로 등록
            wo = push(wt)
            bo = push(b)
            layers.append({
                'op': mode, 'in': n.input[0], 'out': out_name,
                'k': int(kh), 's': int(strides[0]), 'p': int(pads[0]),
                'c': int(oc), 'ic': int(icg * groups), 'g': int(groups),
                'relu': bool(relu), 'wo': int(wo), 'bo': int(bo)
            })
        elif op == 'Relu':
            if out in fused.values():
                continue                   # conv 에 접어 넣었다
            layers.append({'op': 'relu', 'in': n.input[0], 'out': out})
        elif op == 'MaxPool':
            ks = attr(n, 'kernel_shape')
            st = attr(n, 'strides')
            pd = attr(n, 'pads', [0, 0, 0, 0])
            if ks != [2, 2] or st != [2, 2] or any(pd):
                raise SystemExit('지원하지 않는 MaxPool: ' + str(n.name))
            layers.append({'op': 'pool', 'in': n.input[0], 'out': out})
        elif op == 'Resize':
            scales = init.get(n.input[2]) if len(n.input) > 2 else None
            if scales is None or list(np.round(scales[2:], 5)) != [2.0, 2.0]:
                raise SystemExit('지원하지 않는 Resize 배율: ' + str(scales))
            if attr(n, 'mode', b'nearest') not in (b'nearest', 'nearest'):
                raise SystemExit('nearest 만 지원합니다')
            layers.append({'op': 'up', 'in': n.input[0], 'out': out})
        elif op == 'Add':
            layers.append({'op': 'add', 'in': n.input[0], 'in2': n.input[1], 'out': out})
        else:
            raise SystemExit('지원하지 않는 op: %s (%s)' % (op, n.name))

    for hn in HEAD_NAMES:
        s = head_source(g, hn)
        if not s:
            raise SystemExit('헤드 원본 텐서를 찾지 못했습니다: ' + hn)
        heads.append({'name': hn, 'src': s, 'c': 1 if hn.startswith(('cls_', 'obj_')) else 4})

    # 이름이 숫자인 중간 텐서는 그대로 쓴다(브라우저에서도 같은 이름으로 참조)
    meta = {
        'model': 'YuNet (face_detection_yunet_2026may)',
        'source': SOURCE,
        'sha256': sha,
        'license': 'MIT License (c) 2020 Shiqi Yu <shiqi.yu@gmail.com>',
        'input': {'order': 'BGR', 'scale': 1.0, 'note': '0~255 실수, 채널 순서 B,G,R'},
        'layout': 'NHWC',
        'layers': layers,
        'heads': heads
    }
    js = json.dumps(meta, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    # 헤더(9B) + json 뒤에 오는 가중치가 4바이트 경계에서 시작하도록 공백으로 채운다
    # (Float32Array 는 byteOffset 이 4의 배수여야 열린다. JSON 은 뒤 공백을 무시한다.)
    header_len = 9
    pad = (4 - ((header_len + len(js)) % 4)) % 4
    js = js + b' ' * pad
    blob = b''.join(weights)
    with open(dst, 'wb') as f:
        f.write(b'HSEF')
        f.write(struct.pack('<B', 1))
        f.write(struct.pack('<I', len(js)))
        f.write(js)
        f.write(blob)

    nparam = sum(len(w) for w in weights)
    print('원본 %s (%d bytes, sha256 %s)' % (src, len(raw), sha))
    print('레이어 %d개 · 헤드 %d개 · 가중치 %d개(float32 %.1f KB)' %
          (len(layers), len(heads), nparam, nparam * 4 / 1024))
    print('→ %s (%.1f KB)' % (dst, (12 + len(js) + len(blob)) / 1024))


if __name__ == '__main__':
    main()
