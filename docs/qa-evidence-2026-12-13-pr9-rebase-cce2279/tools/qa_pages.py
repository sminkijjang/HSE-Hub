#!/usr/bin/env python3
"""PR #9 rebase(cce2279) QA 1/3 — 4개 페이지 × 3뷰포트 × (정상 / CDN 전면 차단).

측정
  · 가로 넘침(문서 scrollWidth-clientWidth) px
  · JS 오류: pageerror + 'Failed to load resource' 아닌 console.error. 리소스 실패는 URL과 함께 따로 기록
  · PR #8 공통 셸: .hb-header, 역할 배지, css/tailwind-built.css, css/components.css 적용값,
    js/lib-loader.js(HSELibs), vendor 스크립트, js/shell.js
  · 모바일(≤768): 메뉴 버튼 보임 → 클릭 시 메뉴 열림 → Esc 로 닫히고 포커스가 메뉴 버튼으로 복귀
  · edu: 「수강 규칙」 버튼 2개의 투명 터치 판(.hb-tap::after) 44×44 이상 + #settingsModal 열기/닫기

로컬 정적 서버에는 /api/live-news·/api/edu-tts 가 없으므로, 운영 API와 같은 모양의 빈 응답을 대신 준다
(그 404 는 코드 오류가 아니라 로컬 서버 한계이므로 스텁으로 제거하고 기록한다).
결과: ../pages/summary.json, 스크린샷 ../pages/*.png
"""
import json, os, sys, threading, time, io, wave
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = '/workspace/tmp/hse-hub-onboarding-pilot'
OUT = os.path.join(ROOT, 'docs/qa-evidence-2026-12-13-pr9-rebase-cce2279/pages')
PORT = 8873
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
os.environ['LD_LIBRARY_PATH'] = ('/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:'
                                 '/workspace/work/libs/usr/lib/x86_64-linux-gnu:' +
                                 os.environ.get('LD_LIBRARY_PATH', ''))


def wav(sec, rate=16000):
    b = io.BytesIO()
    with wave.open(b, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
        w.writeframes(b'\x00\x00' * int(rate * sec))
    return b.getvalue()


class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path.startswith('/api/live-news'):
            body = json.dumps({'briefings': [], 'accidents': [],
                               'fetchedAt': '2026-12-13T10:30:00+09:00'}).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers(); self.wfile.write(body); return
        if self.path.startswith('/api/edu-tts'):
            body = wav(1.0)
            self.send_response(200)
            self.send_header('Content-Type', 'audio/wav')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers(); self.wfile.write(body); return
        super().do_GET()


PAGES = ['index.html', 'jsa.html', 'risk.html', 'edu.html']
VPS = {'320x568': (320, 568), '390x844': (390, 844), '1440x900': (1440, 900)}

PROBE = r"""
() => {
  const cs = getComputedStyle;
  const hdr = document.querySelector('.hb-header');
  const role = document.querySelector('[data-hb-role-badge]');
  const links = [...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.getAttribute('href'));
  const scripts = [...document.querySelectorAll('script[src]')].map(s => s.getAttribute('src'));
  const menuBtn = document.querySelector('[data-hb-menu-btn]');
  const menu = document.querySelector('[data-hb-menu]');
  const btnVis = e => { if (!e) return false; const s = cs(e), r = e.getBoundingClientRect();
    return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 1 && r.height > 1; };
  const rect = e => { if (!e) return null; const r = e.getBoundingClientRect();
    return {w: +r.width.toFixed(1), h: +r.height.toFixed(1)}; };
  const plate = e => { if (!e) return null; const a = cs(e, '::after');
    return {content: a.content, w: a.width, h: a.height, pos: a.position}; };
  return {
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    hasHeader: !!hdr,
    headerBg: hdr ? cs(hdr).backgroundColor : null,
    roleText: role ? (role.innerText || '').trim() : null,
    roleRadius: role ? cs(role).borderRadius : null,
    tailwindBuilt: links.some(l => l && l.includes('tailwind-built.css')),
    componentsCss: links.some(l => l && l.includes('components.css')),
    hasLibLoader: scripts.some(s => s && s.includes('lib-loader.js')),
    hasVendorSupabase: scripts.some(s => s && s.includes('vendor/supabase-js/')),
    hasVendorPptx: scripts.some(s => s && s.includes('vendor/pptxgenjs/')),
    hasShellJs: scripts.some(s => s && s.includes('shell.js')),
    HSELibs: !!window.HSELibs,
    supabaseLoaded: !!(window.supabase && window.supabase.createClient),
    pptxLoaded: !!window.PptxGenJS,
    menuBtnVisible: btnVis(menuBtn),
    menuVisible: btnVis(menu),
    menuBtnRect: rect(menuBtn),
    rulesRect: rect(document.getElementById('btnEduRules')),
    rulesPlate: plate(document.getElementById('btnEduRules')),
    rulesPlayerPlate: plate(document.getElementById('btnEduRulesPlayer')),
  };
}
"""


def main():
    os.makedirs(OUT, exist_ok=True)
    threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(),
                     daemon=True).start()
    time.sleep(0.4)
    from playwright.sync_api import sync_playwright

    rows = []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME,
                              args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
        for mode in ('normal', 'allcdn'):
            pages = PAGES if mode == 'normal' else ['index.html', 'edu.html']
            for page_name in pages:
                for vlabel, (w, h) in VPS.items():
                    js_errs, res_fails = [], []
                    pg = b.new_page(viewport={'width': w, 'height': h}, device_scale_factor=1)
                    pg.on('pageerror', lambda e: js_errs.append(f'pageerror: {e}'))
                    pg.on('console', lambda m: js_errs.append(f'console.error: {m.text}')
                          if m.type == 'error' and 'Failed to load resource' not in m.text else None)
                    pg.on('response', lambda r: res_fails.append(f'HTTP{r.status} {r.url}')
                          if r.status >= 400 else None)
                    pg.on('requestfailed', lambda r: res_fails.append(f'FAIL {r.url}'))
                    if mode == 'allcdn':
                        pg.route('**/*', lambda route: route.continue_()
                                 if route.request.url.startswith('http://127.0.0.1') else route.abort())
                    pg.goto(f'http://127.0.0.1:{PORT}/{page_name}', wait_until='load')
                    pg.wait_for_timeout(2200)
                    st = pg.evaluate(PROBE)
                    rec = {'mode': mode, 'page': page_name, 'viewport': vlabel, 'w': w, 'h': h,
                           'js_errors': js_errs, 'js_error_count': len(js_errs),
                           'resource_failures': res_fails, **st}
                    if st['menuBtnVisible']:
                        pg.evaluate("() => document.querySelector('[data-hb-menu-btn]').click()")
                        pg.wait_for_timeout(350)
                        opened = pg.evaluate("() => { const m = document.querySelector('[data-hb-menu]');"
                                             " return !!m && !m.hasAttribute('hidden') && getComputedStyle(m).display !== 'none'; }")
                        pg.screenshot(path=os.path.join(OUT, f"{mode}_{page_name.split('.')[0]}_{vlabel}_menu_open.png"))
                        pg.keyboard.press('Escape')
                        pg.wait_for_timeout(350)
                        after = pg.evaluate("""() => {
                          const m = document.querySelector('[data-hb-menu]'), b = document.querySelector('[data-hb-menu-btn]');
                          return {closed: !m || m.hasAttribute('hidden') || getComputedStyle(m).display === 'none',
                                  focusOnBtn: document.activeElement === b,
                                  expanded: b.getAttribute('aria-expanded')};
                        }""")
                        rec['menu'] = {'opened': opened, **after}
                    if page_name == 'edu.html' and st['rulesRect']:
                        pg.evaluate("() => document.getElementById('btnEduRules').click()")
                        pg.wait_for_timeout(500)
                        modal = pg.evaluate("""() => { const m = document.getElementById('settingsModal');
                            if (!m) return null; const r = m.getBoundingClientRect();
                            const open = !m.classList.contains('hidden') && r.width > 10 && r.height > 10;
                            return {open, w: +r.width.toFixed(1), h: +r.height.toFixed(1),
                                    rightOverflow: open ? Math.max(0, Math.round(r.right - innerWidth)) : null}; }""")
                        pg.screenshot(path=os.path.join(OUT, f"{mode}_edu_{vlabel}_rules_modal.png"))
                        pg.evaluate("() => EDU.closeSettings()")
                        pg.wait_for_timeout(300)
                        closed = pg.evaluate("() => document.getElementById('settingsModal').classList.contains('hidden')")
                        rec['rules'] = {'modal': modal, 'closed_after': closed}
                    pg.screenshot(path=os.path.join(OUT, f"{mode}_{page_name.split('.')[0]}_{vlabel}.png"))
                    pg.close()
                    rows.append(rec)
                    print(mode, page_name, vlabel, 'ovf', rec['docOverflow'], 'jserr', rec['js_error_count'],
                          'res', len(res_fails), 'menu', rec.get('menu', {}).get('closed'), 'rules', rec.get('rules'))
        b.close()

    summary = {'checked_at': '2026-12-13', 'base_main': 'cce2279',
               'rows': rows,
               'totals': {'cells': len(rows),
                          'overflow_gt1': len([r for r in rows if r['docOverflow'] > 1]),
                          'js_error_cells': len([r for r in rows if r['js_error_count']]),
                          'js_error_total': sum(r['js_error_count'] for r in rows),
                          'resource_failure_total': sum(len(r['resource_failures']) for r in rows)},
               'expected_in_allcdn': 'allcdn 셀의 FAIL 은 의도적으로 차단한 외부 도메인(fonts.googleapis.com, supabase.co, jsdelivr)뿐'}
    json.dump(summary, open(os.path.join(OUT, 'summary.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, indent=1)
    print('TOTALS', summary['totals'])


if __name__ == '__main__':
    main()
