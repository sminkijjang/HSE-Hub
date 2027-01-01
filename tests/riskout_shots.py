"""실제 jsa.html 을 오프라인(외부 요청 차단)으로 열어 위험성평가 출력표 미리보기를 캡처한다.

사용:
  LD_LIBRARY_PATH=/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu \
  PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \
  python3 tests/riskout_shots.py <output_dir> [prefix]
"""
import json, pathlib, sys
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tests'))
import riskout_columns as RC  # DOC 재사용

def prep(pg, kind, rules=None):
    pg.evaluate("""({kind, rules, doc}) => {
        JSAEval.setKind(kind, rules ? {quiet:true, rules: rules} : {quiet:true});
        const d = JSON.parse(JSON.stringify(doc));
        d.evalMethod = { kind: kind, name: (JSAEval.rules()||{}).name || kind, rules: JSAEval.rules() };
        JSA.state.doc = d;
        JSA.renderPreview();
        let e = document.getElementById('previewWrap');
        while (e && e !== document.body) { e.classList.remove('hidden'); if (e.style && e.style.display === 'none') e.style.display = ''; e = e.parentElement; }
    }""", {'kind': kind, 'rules': rules, 'doc': RC.DOC})

def main():
    out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
    prefix = sys.argv[2] if len(sys.argv) > 2 else ''
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        pg = ctx.new_page()
        pg.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        pg.goto((ROOT / 'jsa.html').as_uri(), wait_until='load')
        pg.wait_for_timeout(2000)
        prep(pg, 'freq_sev')
        pg.wait_for_timeout(500)
        pg.eval_on_selector('#previewWrap', "el => el.scrollIntoView({block:'start'})")
        pg.wait_for_timeout(300)
        pg.locator('#previewWrap').screenshot(path=str(out / (prefix + 'mobile390_freq_sev.png')))
        prep(pg, 'level3')
        pg.wait_for_timeout(500)
        pg.locator('#previewWrap').screenshot(path=str(out / (prefix + 'mobile390_level3.png')))
        # 데스크톱 (PC)
        pg.set_viewport_size({'width': 1280, 'height': 900})
        prep(pg, 'freq_sev')
        pg.wait_for_timeout(500)
        pg.locator('#previewWrap').screenshot(path=str(out / (prefix + 'pc1280_freq_sev.png')))
        prep(pg, 'level3')
        pg.wait_for_timeout(500)
        pg.locator('#previewWrap').screenshot(path=str(out / (prefix + 'pc1280_level3.png')))
        b.close()
    print('saved', out)

if __name__ == '__main__':
    main()
