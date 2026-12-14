#!/usr/bin/env python3
"""2~8교시 사진 적용 로컬 검증 — 이미지 로드·가로 넘침·콘솔 오류·스크린샷.

사용: python3 tests/pr_hire8_photos_verify.py [--shots]
"""
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import local_server  # noqa: E402
from local_server import H  # noqa: E402

local_server.H.log_message = lambda *a, **k: None

PORT = 8791
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   'deliverables', 'pr-hire8-photos-verify')
SHOTS = '--shots' in sys.argv

threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.6)

from playwright.sync_api import sync_playwright  # noqa: E402

CHECK = r"""
() => {
  const img = document.querySelector('#slideInner img');
  const de = document.documentElement;
  const inner = document.getElementById('slideInner');
  const r = inner ? inner.getBoundingClientRect() : {width:0};
  return {
    kicker: (document.querySelector('.slide-kicker')||{}).textContent || '',
    title: (document.querySelector('.slide-title')||{}).textContent || '',
    img: img ? img.getAttribute('src') : '',
    nw: img ? img.naturalWidth : 0,
    nh: img ? img.naturalHeight : 0,
    dw: img ? Math.round(img.getBoundingClientRect().width) : 0,
    cap: (document.querySelector('.img-cap')||{}).textContent || '',
    docOverflow: de.scrollWidth - de.clientWidth,
    innerOverflow: Math.round(inner ? inner.scrollWidth - r.width : 0)
  };
}
"""

errors = []
rows = []
os.makedirs(OUT, exist_ok=True)

with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1440, 'height': 900}, device_scale_factor=1)
    pg.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: errors.append('console: ' + m.text) if m.type == 'error' else None)
    pg.on('response', lambda r: errors.append('http %d %s' % (r.status, r.url)) if r.status >= 400 else None)
    pg.goto('http://127.0.0.1:%d/edu.html' % PORT)
    pg.evaluate("() => localStorage.setItem('hsehub.edu.v2', JSON.stringify({v:2,courses:{hire8:{modules:{1:{done:true},2:{done:true},3:{done:true},4:{done:true},5:{done:true},6:{done:true},7:{done:true},8:{done:true}}}},certs:[],migrated:false,settings:{mode:'preview',dwell:0,gate:'voice',voice:'hyunsu'}}))")
    pg.reload()
    pg.wait_for_timeout(1400)
    pg.evaluate("id => EDU.openCourse(id)", 'hire8')
    pg.wait_for_timeout(300)

    for seq in range(1, 9):
        pg.evaluate("s => EDU.openSeq(s)", seq)
        pg.wait_for_timeout(4600 if SHOTS else 1800)
        if pg.evaluate("() => !!document.querySelector('#btnTts.on')"):
            pg.click('#btnTts')
            pg.wait_for_timeout(300)
        n = pg.evaluate("() => document.querySelectorAll('#pDots .p-seg').length")
        opened = pg.evaluate("() => (document.querySelector('.slide-kicker')||{}).textContent || ''")
        if f'제{seq}교시' not in opened:
            print(f'!! {seq}교시가 열리지 않았습니다: {opened}')
            continue
        for i in range(n):
            pg.evaluate("i => EDU.goSlide(i)", i)
            pg.wait_for_timeout(320)
            r = pg.evaluate(CHECK)
            for k in ('docOverflow', 'innerOverflow', 'nw', 'nh', 'dw'):
                r[k] = int(r.get(k) or 0)
            r['seq'] = seq
            r['slide'] = i
            rows.append(r)
            if r['img']:
                status = 'OK' if r['nw'] > 0 else 'FAIL'
                print(f"{seq}교시 {i + 1:2d}/{n:<2d} {status} nw={r['nw']} dw={r['dw']} "
                      f"overflow={r['docOverflow']}/{r['innerOverflow']} "
                      f"{r['img'].split('/')[-1]} | {r['title'][:28]}")
                if SHOTS and 'onboarding' in r['img']:
                    pg.evaluate("() => { const t=document.getElementById('eduToast'); if(t) t.remove(); const w=document.querySelector('#slideInner .img-wrap'); if(w) w.scrollIntoView({block:'center'}); }")
                    pg.wait_for_timeout(260)
                    name = 'slide_c%02d_s%02d.png' % (seq, i + 1)
                    pg.screenshot(path=os.path.join(OUT, name), full_page=False)
            else:
                if r['docOverflow'] > 0 or r['innerOverflow'] > 0:
                    print(f"{seq}교시 {i + 1:2d}/{n:<2d} (사진 없음) "
                          f"overflow={r['docOverflow']}/{r['innerOverflow']} {r['title'][:28]}")

    # 표지·대표 슬라이드 스크린샷(PC·모바일)
    if SHOTS:
        for seq, idx, tag in ((2, 3, 'c02_scene'), (4, 7, 'c04_pre'), (7, 12, 'c07_case2'), (8, 13, 'c08_practice')):
            pg.evaluate("s => EDU.openSeq(s)", seq)
            pg.wait_for_timeout(1500)
            if pg.evaluate("() => !!document.querySelector('#btnTts.on')"):
                pg.click('#btnTts')
                pg.wait_for_timeout(300)
            pg.evaluate("i => EDU.goSlide(i)", idx)
            pg.wait_for_timeout(700)
            pg.screenshot(path=os.path.join(OUT, 'pc_%s.png' % tag))
        m = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        m.on('pageerror', lambda e: errors.append('m-pageerror: ' + str(e)))
        m.on('console', lambda x: errors.append('m-console: ' + x.text) if x.type == 'error' else None)
        m.goto('http://127.0.0.1:%d/edu.html' % PORT)
        m.evaluate("() => localStorage.setItem('hsehub.edu.v2', JSON.stringify({v:2,courses:{hire8:{modules:{1:{done:true},2:{done:true},3:{done:true},4:{done:true},5:{done:true},6:{done:true},7:{done:true},8:{done:true}}}},certs:[],migrated:false,settings:{mode:'preview',dwell:0,gate:'voice',voice:'hyunsu'}}))")
        m.reload()
        m.wait_for_timeout(1300)
        m.evaluate("id => EDU.openCourse(id)", 'hire8')
        m.wait_for_timeout(300)
        for seq, idx, tag in ((4, 7, 'c04_pre'), (7, 12, 'c07_case2')):
            m.evaluate("s => EDU.openSeq(s)", seq)
            m.wait_for_timeout(1500)
            if m.evaluate("() => !!document.querySelector('#btnTts.on')"):
                m.click('#btnTts')
                m.wait_for_timeout(300)
            m.evaluate("i => EDU.goSlide(i)", idx)
            m.wait_for_timeout(600)
            r = m.evaluate(CHECK)
            for k in ('docOverflow', 'innerOverflow', 'nw', 'dw'):
                r[k] = int(r.get(k) or 0)
            print('모바일 %s overflow=%d/%d nw=%d dw=%d' % (tag, r['docOverflow'], r['innerOverflow'], r['nw'], r['dw']))
            m.screenshot(path=os.path.join(OUT, 'mobile_%s.png' % tag), full_page=True)
    b.close()

img_rows = [r for r in rows if r['img']]
bad = [r for r in img_rows if r['nw'] == 0 or 'onboarding' in r['img'] and r['nw'] != 1344]
print('\n총 슬라이드 %d · 사진 있는 슬라이드 %d · 새 사진 %d'
      % (len(rows), len(img_rows), sum(1 for r in rows if 'onboarding' in r['img'])))
print('가로 넘침(doc>0) 슬라이드 %d · inner 넘침 슬라이드 %d'
      % (sum(1 for r in rows if r['docOverflow'] > 0), sum(1 for r in rows if r['innerOverflow'] > 0)))
print('이미지 로드 실패 %d' % len(bad))
for r in bad[:10]:
    print('  ', r)
print('오류 %d건' % len(errors))
for e in errors[:10]:
    print('  ', e[:200])
print('스크린샷 폴더:', OUT)
