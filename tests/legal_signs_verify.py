#!/usr/bin/env python3
"""법정 표지(GHS·별표 6) 적용 실측 — 2026-12-16

로컬 정적 서버 + Playwright(Chromium)로 실제 화면을 열어
  ① 채용 시 교육 7개 슬롯의 사진 경로·로드·캡션
  ② `ghslabel`·`msds`를 쓰는 교안(정기교육·작업과정)의 사진 로드·캡션
  ③ 사진 요청 200 · 콘솔 오류 0
을 확인한다.

사용: python3 tests/legal_signs_verify.py [--shots 경로]
"""
import argparse, http.server, os, posixpath, re, socketserver, sys, threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PORT = 8907


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def translate_path(self, path):
        path = path.split('?', 1)[0].split('#', 1)[0]
        words = [w for w in posixpath.normpath(path).split('/') if w]
        p = ROOT
        for w in words:
            p = p / w
        return str(p)


def serve():
    socketserver.TCPServer.allow_reuse_address = True
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Quiet)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


# (교시, 슬라이드 index, 기대 파일, 캡션에 있어야 할 말)
SLOTS = [
    (2, 5, 'assets/edu/signs/03-loto-estop.webp', '사용금지'),
    (3, 7, 'assets/edu/signs/02-ppe-check.webp', '지시표지'),
    (3, 8, 'assets/edu/signs/04-forklift-aisle.webp', '보행자 통로'),
    (6, 5, 'assets/edu/signs/05-chemical-ghs.webp', '제품명'),
    (7, 11, 'assets/edu/signs/06-electric-fire.webp', '고압전기'),
    (8, 5, 'assets/edu/signs/07-confined-space.webp', '가스측정'),
    (8, 9, 'assets/edu/signs/09-evacuation-firstaid.webp', '세안장치'),
]
LABEL_SLOTS = [
    (6, 0, 'assets/edu/msds.webp', '경고표지'),
    (6, 3, 'assets/edu/ghslabel.webp', '톨루엔'),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots', default='')
    args = ap.parse_args()
    shots = Path(args.shots) if args.shots else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)

    httpd = serve()
    from playwright.sync_api import sync_playwright
    base = 'http://127.0.0.1:%d' % PORT
    checks = []

    def chk(name, ok, detail=''):
        checks.append((name, bool(ok), detail))
        print(('PASS ' if ok else 'FAIL ') + name + ((' :: ' + str(detail)) if detail else ''))

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx = b.new_context(viewport={'width': 1440, 'height': 900})
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
        page.on('console', lambda m: errors.append('console: ' + m.text) if m.type == 'error' else None)
        page.on('response', lambda r: errors.append('http %d %s' % (r.status, r.url)) if r.status >= 400 else None)

        page.goto(base + '/edu.html#lecture', wait_until='domcontentloaded')
        page.wait_for_selector('#elCat .el-hero', timeout=20000)
        page.wait_for_timeout(500)

        def open_slide(lesson, idx):
            page.evaluate('() => window.EL.playLesson(%d)' % lesson)
            page.wait_for_selector('#elPl.on', timeout=10000)
            page.wait_for_timeout(500)
            cur = 0
            for _ in range(40):
                txt = page.locator('#elPl').inner_text()
                m = re.search(r'슬라이드\s*(\d+)\s*/', txt)
                cur = (int(m.group(1)) - 1) if m else 0
                if cur >= idx:
                    break
                page.click('#elNext')
                page.wait_for_timeout(120)
            page.wait_for_timeout(300)
            return page.evaluate('''() => {
              const fig = document.getElementById('elFig');
              const img = fig ? fig.querySelector('img') : null;
              return {
                src: img ? img.getAttribute('src') : '',
                nw: img ? img.naturalWidth : 0,
                nh: img ? img.naturalHeight : 0,
                cap: (fig && fig.querySelector('figcaption') ? fig.querySelector('figcaption').textContent : ''),
                tag: (document.querySelector('.el-figcap') || {}).textContent || '',
                key: (document.getElementById('elKey') || {}).textContent || ''
              };
            }''')

        for lesson, idx, want, word in SLOTS + LABEL_SLOTS:
            d = open_slide(lesson, idx)
            chk('%d교시 슬라이드%d 파일 %s' % (lesson, idx, os.path.basename(want)), want in d['src'], d['src'])
            chk('%d교시 슬라이드%d 사진 로드' % (lesson, idx), d['nw'] > 0, '%dx%d' % (d['nw'], d['nh']))
            chk('%d교시 슬라이드%d 캡션에 "%s"' % (lesson, idx, word), word in d['cap'], d['cap'][:80])
            if idx in (0, 5, 7, 9, 11) and shots:
                page.screenshot(path=str(shots / ('l%d-%02d.png' % (lesson, idx))))

        # 정기교육(관리감독자) 8교시 — ghslabel 장면 (구 형식 교안)
        page.evaluate('() => window.EL.close && window.EL.close()')
        page.goto(base + '/edu.html', wait_until='domcontentloaded')
        page.wait_for_timeout(800)
        job = page.evaluate('''async () => {
          const r = await fetch('data/edu/pro/regular-supervisor.json'); const j = await r.json();
          const m = j.modules[7]; const b = m.slides[3].board;
          return {image: b.image, caption: b.caption, points: (b.points||[]).slice(0,2)};
        }''')
        chk('정기교육 관리감독자 8교시 이미지 = ghslabel', job['image'].endswith('ghslabel.webp'), job['image'])
        chk('정기교육 캡션 6요소', '6요소' in job['caption'] or '한국 GHS' in job['caption'], job['caption'][:80])

        chk('콘솔·네트워크 오류 없음', len(errors) == 0, '; '.join(errors[:3]))

        # iPhone 폭(390) — 표지 사진 슬라이드 가로 넘침 없이 보이는지
        m = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                          is_mobile=True, has_touch=True)
        mp = m.new_page()
        merr = []
        mp.on('pageerror', lambda e: merr.append('pageerror: ' + str(e)))
        mp.goto(base + '/edu.html#lecture', wait_until='domcontentloaded')
        mp.wait_for_selector('#elCat .el-hero', timeout=20000)
        mp.evaluate('() => window.EL.playLesson(6)')
        mp.wait_for_selector('#elPl.on', timeout=10000)
        for _ in range(3):
            mp.click('#elNext')
            mp.wait_for_timeout(180)
        mp.wait_for_timeout(400)
        d = mp.evaluate('''() => {
          const de = document.documentElement;
          const img = document.querySelector('#elFig img');
          const r = img ? img.getBoundingClientRect() : null;
          return { over: de.scrollWidth - de.clientWidth,
                   w: r ? Math.round(r.width) : 0, h: r ? Math.round(r.height) : 0,
                   src: img ? img.getAttribute('src') : '' };
        }''')
        chk('iPhone 폭 사진 표시', 'ghslabel' in d['src'] and d['w'] > 0, '%dx%d' % (d['w'], d['h']))
        chk('iPhone 폭 가로 넘침 없음', d['over'] <= 0, d['over'])
        if shots:
            mp.screenshot(path=str(shots / 'm390-l6-03.png'))
        m.close()
        b.close()
    httpd.shutdown()

    bad = [c for c in checks if not c[1]]
    print('\n%d/%d passed' % (len(checks) - len(bad), len(checks)))
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
