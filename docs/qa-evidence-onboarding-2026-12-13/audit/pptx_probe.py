#!/usr/bin/env python3
"""rev.7.1 PPTX 검증 — 사이트의 PPT 버튼이 만드는 실제 파일을 받아 구조·이미지·텍스트를 검사한다.

- 브라우저(PptxGenJS)에서 EDU._pptB64('hire8', 1)로 17장(표지1 + 교시구분1 + 15장)을 생성
- 저장: docs/qa-evidence-onboarding-2026-12-13/pptx/HSE-Hub_채용시교육_제1교시.pptx
- 검사: 슬라이드·노트 수, 말줄임표, 슬라이드 경계 이탈, 텍스트 상자 필요 높이(추정) 초과,
        삽입 이미지의 픽셀 크기·종횡비(PNG 변환 시 잘림·뭉침 확인)
- text_boxes_tight는 글자 수·폰트 크기로 필요 높이를 추정한 휴리스틱이다(실제 PowerPoint 렌더 아님).
- 결과: 같은 폴더 pptx/pptx_probe.json
"""
import base64, io, json, os, sys, threading, time

sys.path.insert(0, '/workspace/tmp/rev3-qa')
from server import serve  # noqa: E402

ROOT = '/workspace/tmp/hse-hub-onboarding-pilot'
OUT = os.path.join(ROOT, 'docs/qa-evidence-onboarding-2026-12-13/pptx')
PORT = 8862
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
os.environ['LD_LIBRARY_PATH'] = ('/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:'
                                 '/workspace/work/libs/usr/lib/x86_64-linux-gnu:' +
                                 os.environ.get('LD_LIBRARY_PATH', ''))


def build(course='hire8', lesson=1):
    seed = {"v": 2, "courses": {course: {"modules": {str(i): {"done": True} for i in range(1, 17)}}},
            "certs": [], "migrated": False,
            "settings": {"mode": "preview", "dwell": 0, "gate": "voice", "voice": "hyunsu"}}
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        pg = b.new_page(viewport={'width': 1440, 'height': 900})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(f'http://127.0.0.1:{PORT}/edu.html#/learn/{course}/{lesson}')
        pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(seed))
        pg.reload()
        pg.wait_for_timeout(1800)
        res = pg.evaluate(f"() => EDU._pptB64('{course}', {int(lesson)})")
        b.close()
    raw = base64.b64decode(res['base64'])
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, 'HSE-Hub_채용시교육_제1교시.pptx')
    open(path, 'wb').write(raw)
    return path, len(raw), errs


def probe(path):
    from pptx import Presentation
    from pptx.util import Emu
    from PIL import Image
    prs = Presentation(path)
    W, H = prs.slide_width, prs.slide_height
    ellipsis, oob, no_notes, tight, images = [], [], [], [], []
    for i, s in enumerate(prs.slides, 1):
        texts = []
        for sh in s.shapes:
            if sh.shape_type == 13 or getattr(sh, 'image', None) is not None:
                try:
                    im = Image.open(io.BytesIO(sh.image.blob))
                    images.append({'slide': i, 'px': list(im.size), 'fmt': im.format,
                                   'ratio': round(im.size[0] / im.size[1], 4),
                                   'in': [round(sh.width / 914400, 2), round(sh.height / 914400, 2)]})
                except Exception as e:
                    images.append({'slide': i, 'error': str(e)})
            if not sh.has_text_frame:
                continue
            body = sh.text_frame.text
            if body.strip():
                texts.append(body)
            if sh.left is not None and (sh.left + sh.width > W + Emu(9525) or sh.top + sh.height > H + Emu(9525)
                                        or sh.left < -Emu(9525) or sh.top < -Emu(9525)):
                oob.append({'slide': i, 'shape': sh.name, 'l': round(sh.left / 914400, 2),
                            't': round(sh.top / 914400, 2), 'w': round(sh.width / 914400, 2),
                            'h': round(sh.height / 914400, 2)})
            if body.strip():
                # 필요 높이 추정: 한글 1자≈1em, 상자 폭에서 줄 수를 세어 글자크기×1.2×줄수로 비교
                sizes = [r.font.size.pt for p in sh.text_frame.paragraphs for r in p.runs if r.font.size]
                pt = max(sizes) if sizes else 10
                per = max(6, int((sh.width / 914400 * 72 - 10) / (pt * 0.98)))
                lines = 0
                for para in body.split('\n'):
                    lines += max(1, -(-len(para) // per))
                need = lines * pt * 1.2 / 72
                have = sh.height / 914400
                if need > have * 1.06 and len(body) > 12:
                    tight.append({'slide': i, 'shape': sh.name, 'chars': len(body), 'pt': pt,
                                  'need_in': round(need, 2), 'have_in': round(have, 2)})
        bad = [t for t in texts if '…' in t or '...' in t]
        if bad:
            ellipsis.append({'slide': i, 'texts': bad[:3]})
        if not s.has_notes_slide or not s.notes_slide.notes_text_frame.text.strip():
            no_notes.append(i)
    return {'slides': len(prs.slides), 'size_in': [round(W / 914400, 2), round(H / 914400, 2)],
            'ellipsis': ellipsis, 'out_of_bounds': oob, 'slides_without_notes': no_notes,
            'text_boxes_tight': tight, 'images': images}


if __name__ == '__main__':
    threading.Thread(target=lambda: serve(PORT).serve_forever(), daemon=True).start()
    time.sleep(0.4)
    from playwright.sync_api import sync_playwright  # noqa: E402
    path, size, errs = build()
    res = probe(path)
    res.update({'bytes': size, 'pageerrors': errs, 'built_at': '2026-12-13'})
    json.dump(res, open(os.path.join(OUT, 'pptx_probe.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in res.items() if k != 'images'}, ensure_ascii=False, indent=1))
    for im in res['images']:
        print('image', im)
