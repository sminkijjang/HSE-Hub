#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""안전보건표지 법령 대조 검사 — 채용 시 교육 제1교시(hire8 modules[0]).

무엇을 검사하나
  1) 교안 텍스트(제목·본문·나레이션·표)가 언급한 표지 이름이
     산업안전보건법 시행규칙 별표 6의 종류(금지 101~108, 경고 201~215,
     지시 301~309, 안내 401~408) 안에 있는지
  2) 표지 이름 뒤에 붙은 색상 서술이 별표 7의 그 분류 색채와 맞는지
     (금지: 흰 바탕·빨강·검정 / 경고: 노랑·검정(물질경고는 빨강) / 지시: 파랑·흰색 / 안내: 초록·흰색)
  3) 표지 근거로 인용한 별표 번호가 6·7·8·9인지 (4·5는 교육시간·교육내용이라 오인용)
  4) 이미지 3장 존재·SHA-256, onb-briefing 픽셀에서 왼쪽=파랑 / 오른쪽=빨강 색상 계열 확인
  5) 증거 PPTX에 같은 표지 문장이 들어 있고 금지된 색 조합이 없는지 (파일이 있을 때만)
  6) **표지 속 그림이 별표 6 도안과 같은지** — 101은 '위로 향하는 검은 화살표'(세로로 긴 모양),
     305는 별표 6 PDF 도안을 같은 크기로 정규화한 흰 그림과의 IoU
     (`signs/statutory_101.png`·`statutory_305.png`가 있을 때). 2026-12-13 이전 교안은
     101 자리에 102 보행금지 도안(걷는 사람)이 들어 있어 이 검사에서 걸린다.

하지 않는 것
  - 별표 8 색도(먼셀) 정밀 측정 — 촬영 사진이라 색상 계열만 본다
  - 설치 장소의 현장 적합성 (사진 한 장으로 판정 불가)
  - 별표 9 기본모형 비율(d1·d2·d3) 정밀 측정 — 촬영 원근 탓에 픽셀 비율을 신뢰할 수 없다

사용법
  python3 scripts/audit_edu_signs.py            # 콘솔 요약, FAIL이면 종료 코드 1
  python3 scripts/audit_edu_signs.py --json     # 기계 판독용
  python3 scripts/audit_edu_signs.py --write    # docs/qa-evidence-onboarding-2026-12-13/audit/sign-audit.json 갱신
"""
import argparse
import hashlib
import json
import os
import re
import sys
import zipfile

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data', 'edu', 'common.json')
OUT = os.path.join(ROOT, 'docs', 'qa-evidence-onboarding-2026-12-13', 'audit', 'sign-audit.json')
PPTX = os.path.join(ROOT, 'docs', 'qa-evidence-onboarding-2026-12-13', 'pptx',
                    'HSE-Hub_채용시교육_제1교시.pptx')

# ---- 별표 6 종류 (원문 표의 이름) -------------------------------------------
SIGNS = {
    '금지': ['출입금지', '보행금지', '차량통행금지', '사용금지', '탑승금지', '금연', '화기금지', '물체이동금지'],
    '경고': ['인화성물질 경고', '산화성물질 경고', '폭발성물질 경고', '급성독성물질 경고', '부식성물질 경고',
             '방사성물질 경고', '고압전기 경고', '매달린물체 경고', '낙하물체 경고', '고온 경고', '저온 경고',
             '몸균형상실 경고', '레이저광선 경고', '위험장소 경고',
             '발암성·변이원성·생식독성·전신독성·호흡기과민성 물질 경고'],
    '지시': ['보안경 착용', '방독마스크 착용', '방진마스크 착용', '보안면 착용', '안전모 착용',
             '귀마개 착용', '안전화 착용', '안전장갑 착용', '안전복 착용'],
    '안내': ['녹십자표지', '응급구호표지', '들것', '세안장치', '비상용기구', '비상구', '좌측비상구', '우측비상구'],
}
# 별표 7 색채: 분류별 허용 색상 서술
COLOR_RULES = {
    '금지': {'red', 'white', 'black'},
    '경고': {'yellow', 'black', 'red', 'white'},          # 물질경고는 무색 바탕 + 빨간 기본모형
    '지시': {'blue', 'white'},
    '안내': {'green', 'white'},
}
COLOR_WORDS = {
    'red': ['빨간', '빨강', '적색'],
    'white': ['흰 바탕', '흰색', '백색', '흰 '],
    'black': ['검은', '검정', '흑색'],
    'yellow': ['노란', '노랑', '황색', '주황'],
    'blue': ['파란', '파랑', '청색'],
    'green': ['녹색', '초록'],
}
NAME_LIST = [(n, cat) for cat, names in SIGNS.items() for n in names]
NAME_RE = re.compile('|'.join(re.escape(n) for n, _ in sorted(NAME_LIST, key=lambda x: -len(x[0]))))
BYEOL_OK = {'별표 6', '별표 7', '별표 8', '별표 9', '별표6', '별표7', '별표8', '별표9'}
# 안전보건표지가 아닌 '표지' 용례(표지판·교시 표지·LOTO 표지 등)
SKIP_PHRASES = {'교시', '잠금', '잠금과', '안전', '안전보건', '현장', '경고', '금지', '지시', '안내',
                '비상', '관계자외', '사내', '설비', '기계', '작업', '출입', '조명', '구역', '통행'}
PHOTOS = ['assets/edu/onboarding/onb-briefing.webp',
          'assets/edu/onboarding/onb-estop.webp',
          'assets/edu/onboarding/onb-ppe.webp']
# 별표 6 PDF 도안(법령정보센터에서 288dpi로 렌더) — 증거 폴더에 함께 둔다
STATUTORY = {'101': os.path.join(ROOT, 'docs', 'qa-evidence-onboarding-2026-12-13', 'signs',
                                 'statutory_101.png'),
             '305': os.path.join(ROOT, 'docs', 'qa-evidence-onboarding-2026-12-13', 'signs',
                                 'statutory_305.png')}
# 별표 6 101 도안 화살표 비율(표지 바깥 지름 기준, 288dpi 렌더 픽셀 측정)
ARROW_REF = {'width': 0.213, 'height': 0.559, 'head_w': 0.190, 'shaft_w': 0.118}
CSS = {'PASS': 'PASS', 'WARN': 'WARN', 'FAIL': 'FAIL'}


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def strings(node, path=''):
    if isinstance(node, dict):
        for k, v in node.items():
            yield from strings(v, path + '.' + str(k))
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from strings(v, path + '[%d]' % i)
    elif isinstance(node, str):
        yield path, node


def sentences(text):
    return [s for s in re.split(r'(?<=[.!?。])\s+', text) if s.strip()]


def segments(text):
    """표지 이름 위치마다 잘라 (이름, 그 이름이 지배하는 구간)을 돌려준다."""
    hits = [(m.start(), m.group(0)) for m in NAME_RE.finditer(text)]
    if not hits:
        return []
    bounds = [h[0] for h in hits] + [len(text)]
    return [(hits[i][1], text[bounds[i]:bounds[i + 1]]) for i in range(len(hits))]


def colors_in(text):
    return {k for k, words in COLOR_WORDS.items() if any(w in text for w in words)}


class Checker:
    def __init__(self):
        self.results = []
        self.counts = {CSS['PASS']: 0, CSS['WARN']: 0, CSS['FAIL']: 0}
        self.metrics = {}

    def add(self, status, item, detail=''):
        self.results.append({'status': status, 'item': item, 'detail': detail})
        self.counts[status] += 1

    # ---- 1·2·3 텍스트 검사 -------------------------------------------------
    def check_text(self, module, label):
        unknown, wrong_color, wrong_byeol, seen = [], [], [], {}
        for path, s in strings(module):
            for name, seg in segments(s):
                cat = dict(NAME_LIST)[name]
                seen[name] = seen.get(name, 0) + 1
                cols = colors_in(seg)
                if cols and not (cols & COLOR_RULES[cat]):
                    wrong_color.append({'where': '%s %s' % (label, path), 'sign': name,
                                        'category': cat, 'colors': sorted(cols),
                                        'allowed': sorted(COLOR_RULES[cat]),
                                        'text': seg[:180]})
            for m in re.finditer(r'별표\s*[0-9]+', s):
                near = s[max(0, m.start() - 80):m.end() + 80]
                if NAME_RE.search(near) and m.group(0).replace(' ', '') not in \
                        {b.replace(' ', '') for b in BYEOL_OK}:
                    wrong_byeol.append({'where': '%s %s' % (label, path), 'byeol': m.group(0),
                                        'text': near[:180]})
            for m in re.finditer(r'([가-힣]{2,10})\s*표지', s):
                if s[m.end():m.end() + 1] == '판':
                    continue                      # '표지판'은 표지가 아니라 판(명판·안내판)
                cand = m.group(1).strip()
                near = s[max(0, m.start() - 20):m.end()]
                if any(n in near for n, _ in NAME_LIST):
                    continue                      # 별표 6의 표지 이름이 바로 앞에 있음
                if cand in SKIP_PHRASES:
                    continue                      # 교시 표지(표지판)·잠금과 표지(LOTO) 등 표지가 아닌 말
                unknown.append({'where': '%s %s' % (label, path), 'phrase': m.group(0)})
        return seen, unknown, wrong_color, wrong_byeol

    # ---- 4 이미지 ----------------------------------------------------------
    def check_images(self):
        out = []
        for rel in PHOTOS:
            p = os.path.join(ROOT, rel)
            if not os.path.exists(p):
                self.add(CSS['FAIL'], '표지 이미지', '%s 없음' % rel)
                continue
            out.append({'asset': rel, 'bytes': os.path.getsize(p), 'sha256': sha256(p)})
        self.metrics['photos'] = out
        p = os.path.join(ROOT, PHOTOS[0])
        if not os.path.exists(p):
            return
        try:
            from PIL import Image
        except ImportError:
            self.add(CSS['WARN'], '이미지 색상 계열', 'Pillow 없음 — 픽셀 확인 생략')
            return
        im = Image.open(p).convert('RGB')
        w, h = im.size

        def hue_counts(box):
            x0, y0, x1, y1 = [int(v) for v in box]
            red = blue = 0
            for y in range(y0, y1, 3):
                for x in range(x0, x1, 3):
                    r, g, b = im.getpixel((x, y))
                    mx, mn = max(r, g, b), min(r, g, b)
                    if mx < 60 or mx - mn < 50:      # 어둡거나 무채색
                        continue
                    if r == mx and g < r * 0.7 and b < r * 0.7:
                        red += 1
                    elif b == mx and r < b * 0.8:
                        blue += 1
            return red, blue

        left = hue_counts((w * 0.635, h * 0.02, w * 0.755, h * 0.30))
        right = hue_counts((w * 0.762, h * 0.02, w * 0.895, h * 0.30))
        self.metrics['sign_pixels'] = {'instruct_sign_left': {'red': left[0], 'blue': left[1]},
                                       'prohibit_sign_right': {'red': right[0], 'blue': right[1]}}
        if left[1] > 40 and left[1] > left[0]:
            self.add(CSS['PASS'], '지시표지 색상 계열(파랑)', 'onb-briefing 왼쪽 표지 파랑 픽셀 %d' % left[1])
        else:
            self.add(CSS['FAIL'], '지시표지 색상 계열(파랑)',
                     'onb-briefing 왼쪽 표지 파랑 픽셀 %d (red %d)' % (left[1], left[0]))
        if right[0] > 40 and right[0] > right[1]:
            self.add(CSS['PASS'], '금지표지 색상 계열(빨강)', 'onb-briefing 오른쪽 표지 빨강 픽셀 %d' % right[0])
        else:
            self.add(CSS['FAIL'], '금지표지 색상 계열(빨강)',
                     'onb-briefing 오른쪽 표지 빨강 픽셀 %d (blue %d)' % (right[0], right[1]))

    # ---- 6 내부 그림 도안 대조 --------------------------------------------
    @staticmethod
    def _fig_norm(path, kind, size=200):
        """표지 원 bbox로 잘라 정규화한 '그림(figure) 마스크'를 돌려준다."""
        import cv2
        from PIL import Image
        im = np.asarray(Image.open(path).convert('RGB')).astype(int)
        h, w = im.shape[:2]
        r, g, b = im[:, :, 0], im[:, :, 1], im[:, :, 2]
        if kind == '101':
            m = ((r > 105) & (r - g > 40) & (r - b > 40)).astype(np.uint8)
            if w > 800:
                m[:, :1180] = 0; m[:, 1360:] = 0; m[:20, :] = 0; m[230:, :] = 0
        else:
            m = ((b > 70) & (b - r > 40) & (b - g > 20)).astype(np.uint8)
            if w > 800:
                m[:, :1000] = 0; m[:, 1170:] = 0; m[215:, :] = 0
        ys, xs = np.nonzero(m)
        x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
        sub = cv2.resize(im[y0:y1 + 1, x0:x1 + 1].astype(np.uint8), (size, size),
                         interpolation=cv2.INTER_AREA).astype(int)
        R, G, B = sub[:, :, 0], sub[:, :, 1], sub[:, :, 2]
        Y, X = np.mgrid[0:size, 0:size]
        rr = np.sqrt(((X - size / 2) / (size / 2)) ** 2 + ((Y - size / 2) / (size / 2)) ** 2)
        if kind == '101':
            fig = (R < 110) & (G < 110) & (B < 110) & (rr < 0.72)
        else:
            fig = (R > 150) & (G > 150) & (B > 150) & (rr < 0.95)
        return fig.astype(np.uint8), (int(x1 - x0 + 1), int(y1 - y0 + 1))

    def check_figures(self):
        """101=위로 향는 검은 화살표인지, 305=별표 6 도안과 같은 모양인지."""
        import cv2
        p = os.path.join(ROOT, PHOTOS[0])
        if not os.path.exists(p):
            return
        fig101, box101 = self._fig_norm(p, '101')
        ys, xs = np.nonzero(fig101)
        w = xs.max() - xs.min() + 1
        hgt = ys.max() - ys.min() + 1
        aspect = hgt / float(w)
        width_frac = w / float(box101[0])          # 표지 원 지름 대비 그림 폭
        self.metrics['fig_101'] = {'w': int(w), 'h': int(hgt), 'aspect': round(aspect, 2),
                                   'width_over_diameter': round(width_frac, 3),
                                   'ref_arrow': ARROW_REF}
        if aspect >= 2.4 and width_frac <= 0.35:
            self.add(CSS['PASS'], '101 내부 그림(화살표)',
                     '세로로 긴 검은 화살표 — 가로/세로 %d×%dpx, 세로/가로 %.2f, 지름 대비 폭 %.3f'
                     % (w, hgt, aspect, width_frac))
        else:
            self.add(CSS['FAIL'], '101 내부 그림(화살표)',
                     '101 도안은 위로 향는 화살표여야 함 — 세로/가로 %.2f(기준 2.4 이상), '
                     '지름 대비 폭 %.3f(기준 0.35 이하) → 걷는 사람(102 보행금지) 그림 의심'
                     % (aspect, width_frac))

        fig305, _ = self._fig_norm(p, '305')
        ref = STATUTORY['305']
        self.metrics['fig_305'] = {'area': int(fig305.sum())}
        if not os.path.exists(ref):
            self.add(CSS['WARN'], '305 내부 그림(별표 6 도안)', '도안 파일 없음 — %s' % os.path.relpath(ref, ROOT))
            return
        ref_fig, _ = self._fig_norm(ref, '305')
        inter = int((fig305 & ref_fig).sum())
        union = int((fig305 | ref_fig).sum())
        iou = inter / float(max(1, union))
        self.metrics['fig_305']['iou_vs_statutory'] = round(iou, 3)
        if iou >= 0.68:
            self.add(CSS['PASS'], '305 내부 그림(별표 6 도안)', '별표 6 305 도안과 IoU %.3f' % iou)
        elif iou >= 0.60:
            self.add(CSS['WARN'], '305 내부 그림(별표 6 도안)',
                     '별표 6 305 도안과 IoU %.3f — 모양 차이 확인 필요(턱끈·머리 윤곽)' % iou)
        else:
            self.add(CSS['FAIL'], '305 내부 그림(별표 6 도안)', '별표 6 305 도안과 IoU %.3f' % iou)

    # ---- 5 PPTX -----------------------------------------------------------
    def check_pptx(self):
        if not os.path.exists(PPTX):
            self.add(CSS['WARN'], 'PPTX 표지 문구', '%s 없음 — 검사 생략' % os.path.relpath(PPTX, ROOT))
            return
        z = zipfile.ZipFile(PPTX)
        texts = []
        for name in sorted(n for n in z.namelist() if re.match(r'ppt/slides/slide\d+\.xml$', n)):
            texts.extend(re.findall(r'<a:t>([^<]*)</a:t>', z.read(name).decode('utf-8')))
        joined = ' '.join(texts)
        need = ['출입금지(101) 표지는 흰 바탕', '위로 향하는 검은 화살표', '안전모 착용(305) 표지는 파란 원']
        missing = [n for n in need if n not in joined]
        bad = []
        for name, seg in segments(joined):
            cat = dict(NAME_LIST)[name]
            cols = colors_in(seg)
            if cols and not (cols & COLOR_RULES[cat]):
                bad.append({'sign': name, 'colors': sorted(cols), 'text': seg[:160]})
        self.metrics['pptx'] = {'texts': len(texts), 'missing': missing, 'wrong_color': bad}
        if missing:
            self.add(CSS['FAIL'], 'PPTX 표지 문구', '누락: %s' % ', '.join(missing))
        elif bad:
            self.add(CSS['FAIL'], 'PPTX 표지 색채 서술', json.dumps(bad, ensure_ascii=False)[:300])
        else:
            self.add(CSS['PASS'], 'PPTX 표지 문구', '17장 텍스트 %d개에서 표지 문장·색채 서술 일치' % len(texts))

    def run(self):
        data = json.load(open(DATA, encoding='utf-8'))
        module = data['courses']['hire8']['modules'][0]
        seen, unknown, wrong_color, wrong_byeol = self.check_text(module, 'JSON')
        self.metrics['sign_mentions'] = seen
        for must in ('출입금지', '안전모 착용'):
            if must not in seen:
                self.add(CSS['FAIL'], '표지 이름(별표 6)', '교안이 %r 표지를 언급하지 않음' % must)
        if unknown:
            self.add(CSS['FAIL'], '표지 이름(별표 6)', json.dumps(unknown, ensure_ascii=False)[:400])
        else:
            self.add(CSS['PASS'], '표지 이름(별표 6)', '언급 %s' % json.dumps(seen, ensure_ascii=False))
        if wrong_color:
            self.add(CSS['FAIL'], '표지 색채(별표 7)', json.dumps(wrong_color, ensure_ascii=False)[:400])
        else:
            self.add(CSS['PASS'], '표지 색채(별표 7)', '분류별 색상 서술 불일치 0건')
        if wrong_byeol:
            self.add(CSS['FAIL'], '표지 근거 별표', json.dumps(wrong_byeol, ensure_ascii=False)[:400])
        else:
            self.add(CSS['PASS'], '표지 근거 별표', '표지 문장의 별표 인용은 6·7·8·9 안')
        self.check_images()
        self.check_figures()
        self.check_pptx()
        return self.counts[CSS['FAIL']] == 0

    def out(self):
        return {'counts': self.counts, 'ok': self.counts[CSS['FAIL']] == 0,
                'metrics': self.metrics, 'results': self.results}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--json', action='store_true')
    ap.add_argument('--write', action='store_true', help='sign-audit.json 갱신')
    a = ap.parse_args()
    c = Checker()
    ok = c.run()
    res = c.out()
    if a.write:
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
        json.dump(res, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    if a.json:
        print(json.dumps(res, ensure_ascii=False, indent=1))
    else:
        for r in res['results']:
            print('%s %-28s %s' % ({'PASS': 'OK  ', 'WARN': 'WARN', 'FAIL': 'FAIL'}[r['status']],
                                   r['item'], r['detail']))
        print('\n합계: PASS %d · WARN %d · FAIL %d'
              % (res['counts']['PASS'], res['counts']['WARN'], res['counts']['FAIL']))
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
