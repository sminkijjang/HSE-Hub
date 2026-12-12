#!/usr/bin/env python3
"""rev.7.1 전수 레이아웃 실측 — 가로 넘침 · 세로 넘침 · 글자 잘림 · 요소 겹침.

대상: 시범 교안(hire8 1교시) + 회귀 5교시 = 6과정 × 15장 × 2뷰포트(1440×900, 390×844)
결과: docs/qa-evidence-onboarding-2026-12-13/regression/overflow_raw.json
  - horizontal: 문서·슬라이드 가로 넘침(px)
  - vertical: 슬라이드/카드/이미지/도해 상자의 세로 넘침(px)
  - text_clips: 글자를 담은 요소의 scrollWidth>clientWidth 또는 scrollHeight>clientHeight
  - overlaps: 레이아웃 블록(카드·표·이미지·도해) 사각형 교차(면적비 2% 초과, 부모-자식 제외)

한계(명시)
  - 브라우저는 Playwright Chromium 헤드리스이고 뷰포트는 1440×900·390×844 에뮬레이션이다.
    실제 아이폰(Safari/WebKit)·실기기 렌더는 확인하지 않았다. 320px 폭은 이 측정에 포함되지 않는다.
  - 인라인 SVG 도해 안의 글자(6·10·11장)는 이 측정에서 제외된다. SVG 글자는 overflow 값이 없어
    위 클리핑 판정에 잡히지 않으므로, rev.7에서 SVG 전용 검사(svg_text_check.py)를 제거한 뒤로는
    도해 내부 글자 넘침을 자동으로 재지 않고 1440·390 캡처 육안 확인에만 의존한다.
  - CSS 애니메이션을 끄고 슬라이드당 430ms 고정 대기 후 측정한다.
"""
import json, os, sys, threading, time

sys.path.insert(0, '/workspace/tmp/rev3-qa')
from server import serve  # noqa: E402

ROOT = '/workspace/tmp/hse-hub-onboarding-pilot'
OUT = os.path.join(ROOT, 'docs/qa-evidence-onboarding-2026-12-13/regression')
PORT = 8856
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
os.environ['LD_LIBRARY_PATH'] = ('/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:'
                                 '/workspace/work/libs/usr/lib/x86_64-linux-gnu:' +
                                 os.environ.get('LD_LIBRARY_PATH', ''))

PROBE = r"""
() => {
  const si = document.getElementById('slideInner');
  const box = e => e ? {sw: e.scrollWidth, cw: e.clientWidth, sh: e.scrollHeight, ch: e.clientHeight} : null;
  const vis = e => {
    const s = getComputedStyle(e), r = e.getBoundingClientRect();
    return s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity) > 0.05 && r.width > 1 && r.height > 1;
  };
  const clips = [];
  si.querySelectorAll('*').forEach(e => {
    if (!vis(e)) return;
    if (e.namespaceURI === 'http://www.w3.org/2000/svg') return;  /* SVG 글자는 이 측정에서 제외(위 한계 참고) */
    const hasText = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (!hasText) return;
    const s = getComputedStyle(e);
    /* overflow:visible 이면 내용이 넘쳐도 잘리지 않는다(장식 글리프 등) — 실제 클리핑만 센다 */
    const dx = (s.overflowX !== 'visible') ? e.scrollWidth - e.clientWidth : 0;
    const dy = (s.overflowY !== 'visible') ? e.scrollHeight - e.clientHeight : 0;
    if (dx > 1 || dy > 1) clips.push({tag: e.tagName.toLowerCase(), cls: String(e.className || '').slice(0, 50),
      dx, dy, overflow: s.overflow, text: e.textContent.trim().slice(0, 40)});
  });
  const vert = [];
  si.querySelectorAll('.card,.law-box,.case-box,.em-box,.img-wrap,.svg-wrap,.p-inner,.meta-box,.check-table').forEach(e => {
    if (!vis(e)) return;
    const dx = e.scrollWidth - e.clientWidth, dy = e.scrollHeight - e.clientHeight;
    if (dx > 1 || dy > 1) vert.push({cls: String(e.className || '').slice(0, 50), dx, dy});
  });
  const sel = '.card,.law-box,.case-box,.em-box,.goal,.img-wrap,.svg-wrap,.p-inner li,.opt,.check-table,.meta-box';
  const els = [...si.querySelectorAll(sel)].filter(vis);
  const overlaps = [];
  for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
    const a = els[i], b = els[j];
    if (a.contains(b) || b.contains(a)) continue;
    const A = a.getBoundingClientRect(), B = b.getBoundingClientRect();
    const ix = Math.min(A.right, B.right) - Math.max(A.left, B.left);
    const iy = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top);
    if (ix > 2 && iy > 2) {
      const ratio = (ix * iy) / Math.min(A.width * A.height, B.width * B.height);
      if (ratio > 0.02) overlaps.push({a: String(a.className || '').slice(0, 46), b: String(b.className || '').slice(0, 46),
        ix: Math.round(ix), iy: Math.round(iy), ratio: +ratio.toFixed(3)});
    }
  }
  return {doc: box(document.documentElement), slide: box(si), body: box(document.body),
          clips, vert, overlaps, blocks: els.length};
}
"""

TARGETS = [('hire8', 1), ('regular-worker', 8), ('cert-law1', 4), ('crane', 1), ('crane', 9), ('pro-risk', 1)]


def main():
    os.makedirs(OUT, exist_ok=True)
    threading.Thread(target=lambda: serve(PORT).serve_forever(), daemon=True).start()
    time.sleep(0.4)
    from playwright.sync_api import sync_playwright
    rows, errors = [], []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
        for view, w, h in (('1440x900', 1440, 900), ('390x844', 390, 844)):
            for cid, lesson in TARGETS:
                pg = b.new_page(viewport={'width': w, 'height': h})
                tag = f'{cid}_{lesson}'
                pg.on('pageerror', lambda e, t=tag, v=view: errors.append(f'{v} {t}: {e}'))
                seed = {"v": 2, "courses": {cid: {"modules": {str(i): {"done": True} for i in range(1, 17)}}},
                        "certs": [], "migrated": False,
                        "settings": {"mode": "preview", "dwell": 0, "gate": "voice", "voice": "hyunsu"}}
                pg.goto(f'http://127.0.0.1:{PORT}/edu.html#/learn/{cid}/{lesson}')
                pg.evaluate("s=>localStorage.setItem('hsehub.edu.v2',s)", json.dumps(seed))
                pg.reload()
                pg.add_style_tag(content='*{animation:none!important;transition:none!important}')
                pg.wait_for_timeout(1700)
                n = pg.evaluate("()=> (EDU._module()&&EDU._module().slides.length)||0")
                if not n:
                    errors.append(f'{view} {tag}: no slides'); pg.close(); continue
                for i in range(1, n + 1):
                    pg.evaluate("i=>EDU.jumpSlide(i-1)", i)
                    pg.wait_for_timeout(430)
                    st = pg.evaluate(PROBE)
                    kind = pg.evaluate("()=>EDU._module().slides[EDU.state.slide].kind")
                    horiz = max(st['doc']['sw'] - st['doc']['cw'], st['slide']['sw'] - st['slide']['cw'], 0)
                    vert_px = max(st['slide']['sh'] - st['slide']['ch'], st['body']['sh'] - st['body']['ch'], 0)
                    rows.append({
                        'viewport': view, 'course': cid, 'lesson': lesson, 'slide': i, 'kind': kind,
                        'innerWidth': w,
                        'docScrollWidth': st['doc']['sw'], 'docClientWidth': st['doc']['cw'],
                        'slideScrollWidth': st['slide']['sw'], 'slideClientWidth': st['slide']['cw'],
                        'horizontalOverflowPx': horiz,
                        'slideScrollHeight': st['slide']['sh'], 'slideClientHeight': st['slide']['ch'],
                        'verticalOverflowPx': vert_px,
                        'textClips': st['clips'], 'containerClip': st['vert'],
                        'overlaps': st['overlaps'], 'blocks': st['blocks'],
                    })
                pg.close()
        b.close()
    over_h = [r for r in rows if r['horizontalOverflowPx'] > 1]
    over_v = [r for r in rows if r['verticalOverflowPx'] > 1]
    clips = [r for r in rows if r['textClips']]
    cont = [r for r in rows if r['containerClip']]
    ovl = [r for r in rows if r['overlaps']]
    summary = {
        'measured_at': '2026-12-13', 'rev': 'rev.7.1',
        'method': 'Playwright chromium, /edu.html#/learn/{course}/{lesson}, EDU.jumpSlide, CSS 애니메이션 정지 후 측정',
        'definition': {
            'horizontalOverflowPx': 'max(documentElement.scrollWidth-clientWidth, #slideInner.scrollWidth-clientWidth)',
            'verticalOverflowPx': 'max(#slideInner.scrollHeight-clientHeight, body.scrollHeight-clientHeight)',
            'textClips': '텍스트 노드를 가진 HTML 요소 중 overflow가 visible이 아니면서 scrollWidth>clientWidth 또는 scrollHeight>clientHeight (실제 잘림만)',
            'containerClip': '.card/.law-box/.case-box/.em-box/.img-wrap/.svg-wrap/.p-inner/.meta-box/.check-table 의 가로·세로 넘침',
            'overlaps': '레이아웃 블록 사각형 교차 면적비 > 2% (부모-자식 제외)',
        },
        'viewports': ['1440x900', '390x844'],
        'courses': [{'course': c, 'lesson': l} for c, l in TARGETS],
        'row_count': len(rows),
        'horizontal_overflow_rows': len(over_h), 'vertical_overflow_rows': len(over_v),
        'text_clip_rows': len(clips), 'container_clip_rows': len(cont), 'overlap_rows': len(ovl),
        'max_horizontal_overflow_px': max([r['horizontalOverflowPx'] for r in rows] or [0]),
        'max_vertical_overflow_px': max([r['verticalOverflowPx'] for r in rows] or [0]),
        'js_errors': errors,
        'rows': rows,
    }
    json.dump(summary, open(os.path.join(OUT, 'overflow_raw.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in summary.items() if k != 'rows'}, ensure_ascii=False, indent=1))
    for r in (over_h + over_v + clips + cont + ovl)[:10]:
        print('ISSUE', r['viewport'], r['course'], r['lesson'], r['slide'], r['kind'],
              {k: r[k] for k in ('horizontalOverflowPx', 'verticalOverflowPx', 'textClips', 'containerClip', 'overlaps') if r[k]})


if __name__ == '__main__':
    main()
