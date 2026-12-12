#!/usr/bin/env python3
"""rev.5 SVG 도해 검사 — viewBox 이탈(잘림) 0 · 텍스트끼리 겹침 0 · 깨진 글자 0.

대상: assets/edu/svg/onb-briefing.svg · onb-site.svg · onb-ppe.svg
결과: docs/qa-evidence-onboarding-2026-12-13/audit/svg_text_report.json
"""
import json, os, sys, threading, time

sys.path.insert(0, '/workspace/tmp/rev3-qa')
from server import serve  # noqa: E402

ROOT = '/workspace/tmp/hse-hub-onboarding-pilot'
OUT = os.path.join(ROOT, 'docs/qa-evidence-onboarding-2026-12-13/audit/svg_text_report.json')
PORT = 8873
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
os.environ['LD_LIBRARY_PATH'] = ('/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:'
                                 '/workspace/work/libs/usr/lib/x86_64-linux-gnu:' +
                                 os.environ.get('LD_LIBRARY_PATH', ''))

JS = r"""
() => {
  const svg = document.querySelector('svg');
  const vb = svg.viewBox.baseVal;
  const rows = [...svg.querySelectorAll('text')].map((t, i) => {
    const b = t.getBBox(), cs = getComputedStyle(t);
    return {i, text: t.textContent, x: +b.x.toFixed(1), y: +b.y.toFixed(1),
            w: +b.width.toFixed(1), h: +b.height.toFixed(1),
            fs: parseFloat(cs.fontSize), weight: cs.fontWeight, anchor: t.getAttribute('text-anchor') || 'start'};
  });
  const margin = 4;
  const outside = rows.filter(r => r.x < margin || r.y < margin ||
    r.x + r.w > vb.width - margin || r.y + r.h > vb.height - margin);
  const overlaps = [];
  for (let a = 0; a < rows.length; a++) for (let b = a + 1; b < rows.length; b++) {
    const A = rows[a], B = rows[b];
    const ix = Math.max(0, Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x));
    const iy = Math.max(0, Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y));
    if (ix * iy > 4) overlaps.push({a: A.text, b: B.text, ix: +ix.toFixed(1), iy: +iy.toFixed(1),
      ratio_smaller: +((ix * iy) / Math.min(A.w * A.h, B.w * B.h)).toFixed(3)});
  }
  return {viewBox: [vb.width, vb.height], count: rows.length, outside, overlaps,
    badGlyph: rows.filter(r => /[\uFFFD\u25A1]/.test(r.text)),
    tooWide: rows.filter(r => r.w > vb.width * 0.9), texts: rows};
}
"""

if __name__ == '__main__':
    threading.Thread(target=lambda: serve(PORT).serve_forever(), daemon=True).start()
    time.sleep(0.4)
    from playwright.sync_api import sync_playwright
    names = ['onb-briefing', 'onb-site', 'onb-ppe']
    res = {'checked_at': '2026-12-13', 'rev': 'rev.5',
           'rule': 'viewBox 4px 여백 안, 텍스트 사각형 교차 면적 4px² 초과 0, U+FFFD/U+25A1 0', 'svgs': {}}
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        pg = b.new_page(viewport={'width': 1600, 'height': 900})
        for n in names:
            pg.goto(f'http://127.0.0.1:{PORT}/assets/edu/svg/{n}.svg')
            pg.wait_for_timeout(250)
            r = pg.evaluate(JS)
            res['svgs'][n] = {'file': f'assets/edu/svg/{n}.svg', **r}
            print(f"{n}: texts={r['count']} outside={len(r['outside'])} overlap={len(r['overlaps'])} bad={len(r['badGlyph'])}")
        b.close()
    json.dump(res, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
