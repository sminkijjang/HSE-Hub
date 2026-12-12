#!/usr/bin/env python3
"""로컬 라이브 검증 — 정적 서버 + Playwright(Chromium)로 실제 재생 순차 등장을 확인한다.
   사용: python3 tests/live_check.py [course_id] [seq] [slide_index] [seconds]
   예:   python3 tests/live_check.py cert-law1 1 1 70
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = 8771
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'tests', 'out')
os.makedirs(OUT, exist_ok=True)

course = sys.argv[1] if len(sys.argv) > 1 else 'cert-law1'
seq = int(sys.argv[2]) if len(sys.argv) > 2 else 1
slide = int(sys.argv[3]) if len(sys.argv) > 3 else 1
limit = float(sys.argv[4]) if len(sys.argv) > 4 else 75.0


def serve():
    ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()


threading.Thread(target=serve, daemon=True).start()
time.sleep(0.6)

from playwright.sync_api import sync_playwright  # noqa: E402

POLL = r"""
() => {
  const cur = document.querySelector('#slideInner .edu-sync-active');
  const cap = document.getElementById('pCapText');
  const items = [...document.querySelectorAll('#slideInner .rv')];
  const label = el => (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 26);
  const shown = items.filter(el => el.classList.contains('in')).map(label);
  return {
    t: Math.round(performance.now() / 100) / 10,
    cap: cap ? (cap.textContent || '').replace(/\s+/g, ' ').trim() : '',
    shown,
    total: items.length,
    cur: cur ? label(cur) : '',
    playing: !!document.querySelector('#btnTts.on'),
    idx: (document.getElementById('pCapCount')||{}).textContent || ''
  };
}
"""

with sync_playwright() as p:
    browser = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    page = browser.new_page(viewport={'width': 1280, 'height': 900})
    page.on('console', lambda m: None)
    page.goto('http://127.0.0.1:%d/edu.html' % PORT)
    page.evaluate("() => localStorage.setItem('hsehub.edu.v2', JSON.stringify({v:2,courses:{},certs:[],migrated:false,settings:{mode:'preview',dwell:0,gate:'voice',voice:'hyunsu'}}))")
    page.reload()
    page.wait_for_timeout(1500)
    ok = page.evaluate("id => { try { EDU.openCourse(id); return !!document.querySelector('.p-play'); } catch (e) { return String(e); } }", course)
    page.wait_for_timeout(300)
    page.evaluate("s => { try { EDU.openSeq(s); } catch (e) {} }", seq)
    page.wait_for_timeout(2500)
    page.evaluate("i => { try { EDU.goSlide(i); } catch (e) {} }", slide)
    page.wait_for_timeout(1200)
    # 재생 중이 아니면 실제 클릭(사용자 제스처)으로 재생 시작
    playing = page.evaluate("() => { const b=document.getElementById('btnTts'); return !!(b && b.classList.contains('on')); }")
    print('autoplay already running:', playing)
    if not playing:
        try:
            page.click('#btnTts', timeout=3000)
            print('clicked play')
        except Exception as e:
            print('play click failed:', e)
    page.wait_for_timeout(400)
    print('title:', page.title())
    print('kicker:', page.evaluate("() => (document.querySelector('.slide-kicker')||{}).textContent"))
    print('slide title:', page.evaluate("() => (document.querySelector('.slide-title')||{}).textContent"))
    print('reveal units:', page.evaluate(POLL)['total'])
    print('')
    t0 = time.time()
    lastsig = None
    rows = []
    while time.time() - t0 < limit:
        s = page.evaluate(POLL)
        sig = (s['cap'], tuple(s['shown']), s['cur'])
        if sig != lastsig:
            rows.append(s)
            lastsig = sig
            if s['cur'] and len(rows) <= 8:
                page.screenshot(path=os.path.join(OUT, 'step-%s-%d-%d-%02d-%s.png' % (course, seq, slide + 1, len(rows), time.strftime('%H%M%S'))))
            print('[%5.1fs] cap%s %s | %d/%d | cur=%s | %s' % (time.time() - t0, s['idx'], '▶' if s['playing'] else '⏸', len(s['shown']), s['total'], s['cur'][:22], s['cap'][:56]))
        if s['shown'] and len(s['shown']) == s['total'] and s['total'] > 0 and time.time() - t0 > 3:
            print('  (모든 항목 표시 완료)')
            time.sleep(2.5)
            break
        page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'live-%s-%d-%d.png' % (course, seq, slide + 1)))
    with open(os.path.join(OUT, 'live-%s-%d-%d.json' % (course, seq, slide + 1)), 'w') as f:
        json.dump(rows, f, ensure_ascii=False, indent=1)
    browser.close()

print('\nsaved →', os.path.join(OUT, 'live-%s-%d-%d.png' % (course, seq, slide + 1)))
