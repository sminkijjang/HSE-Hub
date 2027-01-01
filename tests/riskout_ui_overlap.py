"""모바일 390×844 — 플로팅 「‹ 뒤로」 알약이 「저장·출력으로 이동 ↓」 링크 위를 덮지 않는지 실측 (IMG_0422).

실행:
  LD_LIBRARY_PATH=/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu \
  PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright python3 tests/riskout_ui_overlap.py

무엇을 하나
  · 실제 jsa.html(외부 요청 차단)을 390×844 로 열고, 「3. 검토·편집」 섹션을 보이게 한 뒤
    「저장·출력으로 이동 ↓」·「작업 여러 건을 한꺼번에 만들기 ↓」 링크가 알약 자리(좌측 아래)에
    오도록 스크롤한다.
  · data-hb-fab-avoid 로 알약(#hbBackBar)이 숨겨지고, 그 자리를 누르면 링크가 잡히는지 확인한다.
"""
import pathlib, sys
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = pathlib.Path(ROOT / 'deliverables' / 'riskout-20270101' / 'screens')
SHOTS.mkdir(parents=True, exist_ok=True)

def main():
    ok = True
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        pg = ctx.new_page()
        pg.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        pg.goto((ROOT / 'jsa.html').as_uri(), wait_until='load')
        pg.wait_for_timeout(2500)
        info = pg.evaluate("""() => {
            document.getElementById('secResult').classList.remove('hidden');
            window.scrollTo(0, 0);
            const links = [...document.querySelectorAll('p[data-hb-fab-avoid] a')];
            return links.map(a => ({ text: a.textContent.trim(), top: a.getBoundingClientRect().top + window.scrollY,
                                     avoid: !!a.closest('[data-hb-fab-avoid]') }));
        }""")
        print('links', info)
        for i, ln in enumerate(info):
            y = ln['top'] - (844 - 36 - 4)
            pg.evaluate("(y) => window.scrollTo(0, y)", y)
            pg.wait_for_timeout(400)
            r = pg.evaluate("""() => {
                const bar = document.getElementById('hbBackBar');
                const el = document.elementFromPoint(18, window.innerHeight - 36);
                return { hidden: bar ? bar.hidden : null, hit: el ? (el.tagName + ' ' + (el.textContent || '').trim().slice(0, 24)) : null };
            }""")
            good = r['hidden'] is True and r['hit'] and r['hit'].startswith('A ')
            ok = ok and bool(good)
            print(('PASS' if good else 'FAIL'), ln['text'], r)
            if i == 0:
                pg.screenshot(path=str(SHOTS / 'after_mobile390_backpill_overlap.png'))
        b.close()
    print('RESULT', 'PASS' if ok else 'FAIL')
    sys.exit(0 if ok else 1)

if __name__ == '__main__':
    main()
