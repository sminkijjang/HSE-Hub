#!/usr/bin/env python3
"""전 과정 순차 등장 전수 점검 — 실제 플레이어가 만든 state.reveal 을 그대로 검사한다.

사용:
  python3 tests/audit_all.py                       # 전체 과정
  python3 tests/audit_all.py --courses cert-law1,hire8
  python3 tests/audit_all.py --skip-common-jobs     # 특별교육 과정의 1~8교시(공통)는 hire8에서 이미 검사
  python3 tests/audit_all.py --out tests/audit_result.json

각 슬라이드에서
  units   : 순차 등장 단위 수(포인트·카드·표 행)
  late    : 마지막 자막(마지막 청크)이 시작된 뒤에야 뜨는 항목 수 (0 이어야 함)
  never   : 재생이 끝나도 안 뜨는 항목 수 (0 이어야 함)
  bunch   : 같은 순간에 한꺼번에 뜨는 최대 항목 수
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('AUDIT_PORT', '8795'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

METRIC = r"""
() => {
  const r = window.EDU && EDU.state && EDU.state.reveal;
  const root = document.getElementById('slideInner');
  const quiz = !!document.getElementById('quizWrap');
  if (!r || !r.units || !r.units.length) return {skip: true, quiz: quiz, units: r ? r.units.length : 0};
  const off = r.units.map(u => u.off);
  const starts = r.starts || [];
  const lastStart = starts.length ? starts[starts.length - 1] : 0;
  const narrLen = (r.chunks || []).join(' ').length + Math.max(0, (r.chunks || []).length);
  let late = 0, never = 0, revLast = 0; const counts = {};
  off.forEach(o => {
    if (o > lastStart) late++;
    if (o > 4e9) never++;
    if (o <= lastStart) revLast++;
    counts[o] = (counts[o] || 0) + 1;
  });
  let bunch = 0; for (const k in counts) if (counts[k] > bunch) bunch = counts[k];
  return {title: (document.querySelector('.slide-title')||{}).textContent || '', units: off.length, chunks: starts.length, lastStart: lastStart, late: late,
          revLast: revLast, bunch: bunch, off: off,
          labels: r.units.map(u => (u.el.tagName || '').toLowerCase() + ':' + (u.el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30))};
}
"""


def main():
    args = sys.argv[1:]
    only = None
    maxc = None
    skip_common = False
    out_path = os.path.join(ROOT, 'tests', 'audit_result.json')
    for i, a in enumerate(args):
        if a == '--courses':
            only = set(args[i + 1].split(','))
        if a == '--max-courses':
            maxc = int(args[i + 1])
        if a == '--skip-common-jobs':
            skip_common = True
        if a == '--out':
            out_path = os.path.join(ROOT, args[i + 1])
    os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
    threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
    time.sleep(0.5)

    cat = json.load(open(os.path.join(ROOT, 'data/edu/catalog.json'), encoding='utf-8'))
    courses = []
    for e in cat['extras']:
        courses.append(('common', e['id'], e))
    for e in cat['courses']:
        courses.append(('job', e['id'], e))
    for e in cat.get('regular', []):
        courses.append(('regular', e['id'], e))
    for e in cat['pro']['courses']:
        courses.append(('pro', e['id'], e))
    if only:
        courses = [c for c in courses if c[1] in only]
    if maxc:
        courses = courses[:maxc]

    counts = {}
    for kind, cid, e in courses:
        d = json.load(open(os.path.join(ROOT, e['file']), encoding='utf-8'))
        body = d['courses'][e.get('key', cid)] if kind == 'common' else d
        mods = body.get('modules', [])
        counts[cid] = (len(mods), kind)

    from playwright.sync_api import sync_playwright
    rows, errors = [], []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        pg = b.new_page(viewport={'width': 1280, 'height': 900})
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto('http://127.0.0.1:%d/edu.html' % PORT)
        seed = {"v": 2, "courses": {}, "certs": [], "migrated": False,
                "settings": {"mode": "preview", "dwell": 0, "gate": "voice", "voice": "hyunsu"}}
        for kind, cid, e in courses:
            seed["courses"][cid] = {"modules": {str(i): {"done": True} for i in range(24)}}
        seed["courses"]["hire8"] = {"modules": {str(i): {"done": True} for i in range(24)}}
        pg.evaluate("s => localStorage.setItem('hsehub.edu.v2', s)", json.dumps(seed))
        pg.reload(); pg.wait_for_timeout(1200)
        t0 = time.time()
        for ci, (kind, cid, e) in enumerate(courses):
            pg.evaluate("id => EDU.openCourse(id)", cid); pg.wait_for_timeout(60)
            nmod, kd = counts[cid]
            seqs = list(range(1, nmod + 1))
            if kd == 'job':
                seqs = list(range(1, 9)) + list(range(9, 9 + nmod))   # 1~8교시 공통 + 9~16교시 직무
            if skip_common and kd == 'job':
                seqs = [x for x in seqs if x > 8]
            for seq in seqs:
                pg.evaluate("s => EDU.openSeq(s)", seq)
                try:
                    pg.wait_for_selector('#pDots .p-seg', timeout=4000)
                except Exception:
                    rows.append((cid, seq, 0, 'NO-PLAYER', None)); continue
                pg.wait_for_timeout(60)
                n = pg.evaluate("() => document.querySelectorAll('#pDots .p-seg').length")
                for si in range(n):
                    pg.evaluate("i => EDU.goSlide(i)", si); pg.wait_for_timeout(30)
                    try:
                        r = pg.evaluate(METRIC)
                    except Exception as ex:
                        rows.append((cid, seq, si + 1, 'ERR ' + str(ex)[:60], None)); continue
                    rows.append((cid, seq, si + 1, (r or {}).get('title', ''), r))
            if time.time() - t0 > 240:
                print('TIME-BUDGET-STOP at %s (%d/%d courses)' % (cid, ci + 1, len(courses)))
                break
        b.close()

    scored = [r for r in rows if isinstance(r[4], dict) and not r[4].get('skip')]
    skipped = [r for r in rows if isinstance(r[4], dict) and r[4].get('skip')]
    bad_late = [r for r in scored if r[4]['late'] > 0]
    bad_bunch = [r for r in scored if r[4]['bunch'] >= 4]
    print('검사 슬라이드 %d (계획 없음/퀴즈 skip %d) — 과정 %d' % (len(scored), len(skipped), len({r[0] for r in rows})))
    print('마지막 자막 뒤에 뜨는 항목이 있는 슬라이드: %d' % len(bad_late))
    print('같은 순간에 4개 이상 몰린 슬라이드: %d' % len(bad_bunch))
    for cid, seq, si, title, r in sorted(bad_late, key=lambda x: -x[4]['late'])[:30]:
        print('  %-20s %2d교시 %2d/%2d late=%d  %s' % (cid, seq, si, r['units'], r['late'], title[:34]))
    new = [{'course': c, 'seq': s, 'slide': d, 'title': t, **(r if isinstance(r, dict) else {'raw': r})}
           for c, s, d, t, r in rows]
    old = []
    if '--append' in args and os.path.exists(out_path):
        try:
            old = json.load(open(out_path, encoding='utf-8'))
        except Exception:
            old = []
    seen = {(x.get('course'), x.get('seq'), x.get('slide')) for x in old}
    old.extend([x for x in new if (x.get('course'), x.get('seq'), x.get('slide')) not in seen])
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(old, f, ensure_ascii=False)
    print('누적 저장: %d 슬라이드' % len(old))
    print('상세 저장:', out_path)
    print('page errors:', len(errors))
    for e in errors[:5]:
        print('  ', e[:160])


if __name__ == '__main__':
    main()
