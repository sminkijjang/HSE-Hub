#!/usr/bin/env python3
"""rev.5 회귀 PPTX — 다른 5개 교시의 PPTX를 다시 만들어 구조·이미지 비율을 검사하고,
증거 폴더의 렌더 이미지(pptx_*_p01/p02/p14/p17, crane9 p13)를 새로 뽑는다.

결과: regression/pptx-probe-rev5.json + pptx_*.png 갱신
"""
import base64, json, os, subprocess, sys, tempfile, threading, time

sys.path.insert(0, '/workspace/tmp/rev3-qa')
from server import serve  # noqa: E402

ROOT = '/workspace/tmp/hse-hub-onboarding-pilot'
EVID = os.path.join(ROOT, 'docs/qa-evidence-onboarding-2026-12-13/regression')
PORT = 8863
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = ('/workspace/tmp/lo-root/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu:'
        '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu')
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')

TARGETS = [('regular-worker', 8, 'regular-worker_8', [1, 2, 14, 17]),
           ('cert-law1', 4, 'cert-law1_4', [1, 2, 14, 17]),
           ('crane', 9, 'crane9', [2, 13, 14, 17]),
           ('crane', 1, 'crane_1', [1, 2, 14, 17]),
           ('pro-risk', 1, 'pro-risk_1', [1, 2, 14, 17])]


def build(cid, lesson, out):
    seed = {"v": 2, "courses": {cid: {"modules": {str(i): {"done": True} for i in range(1, 17)}}},
            "certs": [], "migrated": False,
            "settings": {"mode": "preview", "dwell": 0, "gate": "voice", "voice": "hyunsu"}}
    pg = browser.new_page(viewport={'width': 1440, 'height': 900})
    pg.goto(f'http://127.0.0.1:{PORT}/edu.html#/learn/{cid}/{lesson}')
    pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(seed))
    pg.reload()
    pg.wait_for_timeout(1900)
    res = pg.evaluate(f"() => EDU._pptB64('{cid}', {lesson})")
    pg.close()
    open(out, 'wb').write(base64.b64decode(res['base64']))


def probe(path):
    from pptx import Presentation
    from pptx.util import Emu
    from PIL import Image
    import io
    prs = Presentation(path)
    W, H = prs.slide_width, prs.slide_height
    oob, no_notes, tight, imgs, ell = [], [], [], [], []
    for i, s in enumerate(prs.slides, 1):
        for sh in s.shapes:
            if getattr(sh, 'image', None) is not None:
                try:
                    im = Image.open(io.BytesIO(sh.image.blob))
                    ar = im.size[0] / im.size[1]
                    er = sh.width / sh.height
                    imgs.append({'slide': i, 'px': list(im.size), 'img_ar': round(ar, 4), 'ext_ar': round(er, 4),
                                 'ratio_diff_pct': round(abs(ar - er) / ar * 100, 2)})
                except Exception:
                    pass
            if sh.has_text_frame:
                body = sh.text_frame.text
                if '…' in body or '...' in body:
                    ell.append({'slide': i, 'text': body[:40]})
                if sh.left is not None and (sh.left + sh.width > W + Emu(9525) or sh.top + sh.height > H + Emu(9525)
                                            or sh.left < -Emu(9525) or sh.top < -Emu(9525)):
                    oob.append({'slide': i, 'shape': sh.name})
                if body.strip() and len(body) > 12:
                    sizes = [r.font.size.pt for p in sh.text_frame.paragraphs for r in p.runs if r.font.size]
                    pt = max(sizes) if sizes else 10
                    per = max(6, int((sh.width / 914400 * 72 - 10) / (pt * 0.98)))
                    lines = sum(max(1, -(-len(par) // per)) for par in body.split('\n'))
                    if lines * pt * 1.2 / 72 > sh.height / 914400 * 1.06:
                        tight.append({'slide': i, 'shape': sh.name})
        if not s.has_notes_slide or not s.notes_slide.notes_text_frame.text.strip():
            no_notes.append(i)
    return {'slides': len(prs.slides), 'ellipsis': ell, 'out_of_bounds': oob,
            'slides_without_notes': no_notes, 'text_boxes_tight': tight,
            'images': imgs, 'max_ratio_diff_pct': max([x['ratio_diff_pct'] for x in imgs] or [0])}


if __name__ == '__main__':
    threading.Thread(target=lambda: serve(PORT).serve_forever(), daemon=True).start()
    time.sleep(0.4)
    from playwright.sync_api import sync_playwright
    work = '/workspace/tmp/reg-pptx'
    os.makedirs(work, exist_ok=True)
    out = {'generated_at': '2026-12-13', 'rev': 'rev.5', 'lessons': [], 'errors': []}
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        for cid, lesson, tag, pages in TARGETS:
            try:
                pptx = os.path.join(work, f'{tag}.pptx')
                build(cid, lesson, pptx)
                info = probe(pptx)
                out['lessons'].append({'course': cid, 'lesson': lesson, 'tag': tag, **info})
                # PDF 변환 후 지정 페이지 PNG
                pdfdir = os.path.join(work, 'pdf')
                os.makedirs(pdfdir, exist_ok=True)
                subprocess.run(['/workspace/tmp/squashfs-root/opt/libreoffice26.2/program/soffice',
                                '-env:UserInstallation=file:///workspace/tmp/lo-r8', '--headless', '--norestore',
                                '--convert-to', 'pdf', '--outdir', pdfdir, pptx],
                               check=True, timeout=240, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                               env={**os.environ, 'FONTCONFIG_FILE': '/workspace/tmp/fonts.conf',
                                    'LD_LIBRARY_PATH': LIBS})
                import pymupdf
                doc = pymupdf.open(os.path.join(pdfdir, f'{tag}.pdf'))
                for n in pages:
                    doc[n - 1].get_pixmap(dpi=140).save(os.path.join(EVID, f'pptx_{tag}_p{n:02d}.png'))
                print('ok', tag, info['slides'], 'imgs', len(info['images']), 'maxdiff', info['max_ratio_diff_pct'])
            except Exception as e:  # noqa: BLE001
                out['errors'].append(f'{tag}: {e}')
                print('ERR', tag, e)
        browser.close()
    json.dump(out, open(os.path.join(EVID, 'pptx-probe-rev5.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, indent=1)
    print('errors', out['errors'])
