#!/usr/bin/env python3
"""PR #17 — ☆ 저장함 저장 버그 + 내 작업실에서 포털로 나가지 않기 실측 검증.

  python3 tests/pr17_workspace_stay_save.py

로컬 정적 서버 + Chromium(1440x900). 확인 항목:
  1) 히어로 「오늘 먼저 확인할 것」 → 상세 모달 → ☆ 저장함
     → ★ 저장됨(aria-pressed=true·is-on) + localStorage['hsehub.ws.saved.v1'] 반영
     + 경고 토스트("먼저 열어 주세요") 없음
  2) 내 작업실 → 시행 예정 일정(d2) → 「관련 브리핑 검색」 → 상세 모달이 열리고
     여전히 내 작업실(data-portal-view=workspace·uh-workspace·#workspace) 유지,
     모달을 닫아도 같은 작업실에 남는지
  3) 내 작업실 → 저장함 탭 → 저장한 브리핑 클릭 → 저장함 위에 모달,
     닫아도 저장함 탭에 그대로 남는지
  4) 내 작업실 → 내 글 클릭 → 게시판 탭으로 나가지 않고 글 상세 모달만 열리는지
     (게시판 REST 응답은 픽스처로 대체 — 실제 모달·댓글 영역까지 확인)

결과: deliverables/pr17-verify/pr17-result.json
스크린샷: deliverables/pr17-verify/*.png
"""
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from local_server import H  # noqa: E402

PORT = int(os.environ.get('PR17_PORT', '8848'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'deliverables', 'pr17-verify')
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
os.makedirs(OUT, exist_ok=True)

from playwright.sync_api import sync_playwright  # noqa: E402

CHECKS = []


def check(name, ok, detail=''):
    CHECKS.append({'name': name, 'ok': bool(ok), 'detail': str(detail)})
    print(('PASS ' if ok else 'FAIL ') + name + ((' — ' + str(detail)) if detail else ''))


threading.Thread(target=lambda: ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever(), daemon=True).start()
time.sleep(0.4)

BASE = f'http://127.0.0.1:{PORT}/index.html'

STUB_JS = """() => {
  const s = { user: { id: 'stub-user', email: 'stub@example.com', user_metadata: { name: '스텁회원' } } };
  if (window.HB) {
    HB.session = () => s; HB.sessionReady = () => true;
    HB.role = () => 'member'; HB.roleReady = () => true; HB.roleText = () => '정회원';
  }
  if (window.HU) HU.paintWorkspaceAccess();
  return true;
}"""

POST_FIXTURE = [{
    'id': '11111111-2222-3333-4444-555555555555',
    'category': 'case', 'is_notice': False,
    'title': 'PR17 내 글 상세 픽스처 — 지게차 작업 사례',
    'content': '내 작업실에서 연 글 상세 본문입니다.',
    'author_name': '스텁회원', 'author_role': '정회원', 'views': 3,
    'created_at': '2026-12-14T01:00:00+00:00', 'is_guest': False,
    'has_guest_password': False, 'is_mine': True, 'comment_count': 0,
    'image_urls': [],
}]


def rest_handler(route):
    """Supabase REST 응답을 픽스처로 대체(로컬에는 실 DB 가 없다)."""
    url = route.request.url
    body = []
    if 'hse_posts_public' in url:
        body = POST_FIXTURE
    route.fulfill(status=200, content_type='application/json',
                  headers={'content-range': '0-0/1'}, body=json.dumps(body, ensure_ascii=False))


def state(pg):
    return pg.evaluate("""(() => ({
      view: document.body.getAttribute('data-portal-view') || '',
      cls: document.body.classList.contains('uh-workspace'),
      hash: location.hash,
      detail: !document.getElementById('detailModal').classList.contains('hidden'),
      detailTitle: (document.getElementById('detailTitle')||{}).textContent || '',
      detailItem: (document.getElementById('detailModal')||{dataset:{}}).dataset.itemId || '',
      board: !document.getElementById('boardDetailModal').classList.contains('hidden'),
      wsVisible: !document.getElementById('workspaceView').hidden,
      saved: localStorage.getItem('hsehub.ws.saved.v1') || '[]',
      toast: (document.getElementById('toastContainer')||{}).textContent || '',
      starOn: (document.getElementById('detailStar')||{}).getAttribute ? document.getElementById('detailStar').getAttribute('aria-pressed') : '',
      starCls: (document.getElementById('detailStar')||{}).classList ? document.getElementById('detailStar').classList.contains('is-on') : false,
      wsTab: (document.querySelector('[data-ws-tab][aria-selected=\\"true\\"]')||{getAttribute:()=>''}).getAttribute('data-ws-tab')
    }))()""")


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1440, 'height': 900})
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/rest/v1/**', rest_handler)
    pg.goto(BASE, wait_until='networkidle')
    pg.wait_for_function('window.HU && window.HU.ddayLinks && window.HB')
    pg.evaluate(STUB_JS)
    pg.wait_for_timeout(400)
    pg.evaluate("localStorage.removeItem('hsehub.ws.saved.v1'); sessionStorage.removeItem('hsehub.ws.tab.v1')")

    # ---- 1) 히어로 「오늘 먼저 확인할 것」 → ☆ 저장함 --------------------
    hero = pg.query_selector('#mxTop3 button[data-t3="open"]')
    check('히어로 「오늘 먼저 확인할 것」 열기 버튼 있음', hero is not None)
    hero.click()
    pg.wait_for_timeout(400)
    s = state(pg)
    hero_id = s['detailItem']
    hero_title = s['detailTitle']
    check('히어로에서 상세 모달 열림', s['detail'] and bool(hero_title), hero_title[:50])
    check('모달에 dataset.itemId 기록', bool(hero_id) and hero_id in hero_title or bool(hero_id), hero_id)

    pg.click('#detailStar')
    pg.wait_for_timeout(350)
    s2 = state(pg)
    saved = json.loads(s2['saved'] or '[]')
    hit = [x for x in saved if x.get('type') == 'portal' and x.get('id') == hero_id]
    check('☆ 저장함 → localStorage 반영', len(hit) == 1, json.dumps(saved[:2], ensure_ascii=False))
    check('저장 후 ★ 상태(aria-pressed·is-on)', s2['starOn'] == 'true' and s2['starCls'], f"pressed={s2['starOn']} is-on={s2['starCls']}")
    check('경고 토스트("먼저 열어 주세요") 없음', '먼저 열어' not in s2['toast'], s2['toast'][:80])
    check('저장 토스트 표시', '저장함에 담았습니다' in s2['toast'], s2['toast'][:80])
    pg.screenshot(path=os.path.join(OUT, '01-hero-saved-star-1440x900.png'))
    # 저장한 브리핑을 하나 더(작업실 저장함 테스트용 기준값)
    pg.evaluate("HU.closeDetail()")
    pg.wait_for_timeout(400)

    # ---- 2) 내 작업실 D-Day → 관련 브리핑 검색 ---------------------------
    pg.evaluate("HU.setPortalView('workspace')")
    pg.wait_for_timeout(600)
    row = pg.query_selector('#wsDdayList [data-dday-id="d2"]')
    check('내 작업실에 d2 행이 보임', row is not None)
    row.click()
    pg.wait_for_selector('#wsDdayModal.on', timeout=3000)
    pg.click('#wsDdayModal .uh-dday-foot .uh-btn-primary')
    pg.wait_for_timeout(700)
    s = state(pg)
    check('D-Day → 상세 모달이 열림', s['detail'], s['detailTitle'][:60])
    check('D-Day 상세가 d2 의 1순위 브리핑', '인체등유해성물질' in s['detailTitle'], s['detailTitle'][:60])
    check('모달이 열린 뒤에도 내 작업실 유지', s['view'] == 'workspace' and s['cls'] and s['hash'] == '#workspace',
          f"view={s['view']} cls={s['cls']} hash={s['hash']}")
    check('포털 브리핑 목록으로 끌려가지 않음', '없습니다' not in s['toast'], s['toast'][:80])
    pg.screenshot(path=os.path.join(OUT, '02-workspace-dday-detail-1440x900.png'))
    pg.click('#detailStar')          # 작업실 위 모달에서도 저장이 되는지
    pg.wait_for_timeout(300)
    s = state(pg)
    saved = json.loads(s['saved'] or '[]')
    d2_item = [x for x in saved if x.get('id') == s['detailItem']]
    check('작업실 위 모달에서도 ☆ 저장 성공', s['starOn'] == 'true' and len(d2_item) == 1 and '먼저 열어' not in s['toast'],
          f"pressed={s['starOn']} items={len(d2_item)}")
    pg.evaluate("HU.closeDetail()")
    pg.wait_for_timeout(500)
    s = state(pg)
    check('모달을 닫아도 내 작업실 유지', s['view'] == 'workspace' and s['cls'] and s['hash'] == '#workspace' and s['wsVisible'],
          f"view={s['view']} hash={s['hash']} wsVisible={s['wsVisible']}")

    # ---- 3) 내 작업실 저장함 → 브리핑 클릭 ------------------------------
    pg.click('[data-ws-tab="saved"]')
    pg.wait_for_timeout(500)
    btn = pg.query_selector('#wsSavedList button[data-ws-open="0"]')
    check('저장함 목록에 저장한 브리핑 행 있음', btn is not None, btn.inner_text() if btn else '')
    if btn:
        btn.click()
        pg.wait_for_timeout(600)
        s = state(pg)
        check('저장함 클릭 → 상세 모달 열림', s['detail'] and bool(s['detailTitle']), s['detailTitle'][:50])
        check('저장함 위 모달 · 작업실 유지', s['view'] == 'workspace' and s['cls'] and s['hash'] == '#workspace',
              f"view={s['view']} hash={s['hash']}")
        check('저장함 탭이 그대로 선택됨', s['wsTab'] == 'saved', s['wsTab'])
        pg.screenshot(path=os.path.join(OUT, '03-workspace-saved-detail-1440x900.png'))
        pg.evaluate("HU.closeDetail()")
        pg.wait_for_timeout(500)
        s = state(pg)
        check('모달을 닫아도 저장함 탭 유지', s['view'] == 'workspace' and s['wsTab'] == 'saved'
              and pg.is_visible('#wsPanelSaved'), f"view={s['view']} tab={s['wsTab']}")

    # ---- 4) 내 작업실 「내 글」 -----------------------------------------
    pg.click('[data-ws-tab="posts"]')
    pg.wait_for_timeout(900)
    post_btn = pg.query_selector('#wsPostList button[data-ws-post]')
    check('내 글 목록에 글 행 있음', post_btn is not None,
          post_btn.inner_text() if post_btn else pg.inner_text('#wsPostList')[:80])
    if post_btn:
        pid = post_btn.get_attribute('data-ws-post')
        post_btn.click()
        pg.wait_for_timeout(900)
        s = state(pg)
        check('내 글 클릭 → 글 상세 모달 열림', s['board'], f"board={s['board']}")
        check('게시판 탭으로 나가지 않음(작업실 유지)', s['view'] == 'workspace' and s['cls'] and s['hash'] == '#workspace',
              f"view={s['view']} hash={s['hash']}")
        check('연 글 제목이 픽스처와 일치', pg.inner_text('#bdTitle') and 'PR17 내 글 상세 픽스처' in pg.inner_text('#bdTitle'),
              pg.inner_text('#bdTitle')[:60])
        pg.screenshot(path=os.path.join(OUT, '04-workspace-post-detail-1440x900.png'))
        pg.evaluate("HB.closeDetail()")
        pg.wait_for_timeout(400)
        s = state(pg)
        check('글 상세를 닫아도 내 글 탭 유지', s['view'] == 'workspace' and s['wsTab'] == 'posts'
              and pg.is_visible('#wsPanelPosts'), f"view={s['view']} tab={s['wsTab']}")

    # ---- 4-b) 아이폰 폭(390x844)에서도 같은 동작 --------------------------
    pgm = b.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
    pgm.route('**/rest/v1/**', rest_handler)
    pgm.on('pageerror', lambda e: errors.append('m:' + str(e)))
    pgm.goto(BASE + '#workspace', wait_until='networkidle')
    pgm.wait_for_function('window.HU && window.HU.ddayLinks && window.HB')
    pgm.evaluate(STUB_JS)
    pgm.wait_for_timeout(600)
    mrow = pgm.query_selector('#wsDdayList [data-dday-id="d2"]')
    check('390px 내 작업실에 d2 행 있음', mrow is not None)
    if mrow:
        mrow.click()
        pgm.wait_for_selector('#wsDdayModal.on', timeout=3000)
        pgm.click('#wsDdayModal .uh-dday-foot .uh-btn-primary')
        pgm.wait_for_timeout(700)
        ms = pgm.evaluate("""(() => ({
          view: document.body.getAttribute('data-portal-view') || '',
          hash: location.hash,
          detail: !document.getElementById('detailModal').classList.contains('hidden'),
          title: (document.getElementById('detailTitle')||{}).textContent || '',
          starOn: (document.getElementById('detailStar')||{getAttribute:()=>''}).getAttribute('aria-pressed')
        }))()""")
        check('390px D-Day → 모달 + 작업실 유지', ms['detail'] and ms['view'] == 'workspace' and ms['hash'] == '#workspace'
              and '인체등유해성물질' in ms['title'], json.dumps(ms, ensure_ascii=False))
        pgm.click('#detailStar')
        pgm.wait_for_timeout(300)
        ms2 = pgm.evaluate("""(() => ({
          starOn: (document.getElementById('detailStar')||{getAttribute:()=>''}).getAttribute('aria-pressed'),
          saved: localStorage.getItem('hsehub.ws.saved.v1') || '[]',
          toast: (document.getElementById('toastContainer')||{}).textContent || ''
        }))()""")
        check('390px 작업실 모달에서 ☆ 저장 성공', ms2['starOn'] == 'true' and '먼저 열어' not in ms2['toast'], ms2['toast'][:60])
        pgm.screenshot(path=os.path.join(OUT, '05-workspace-dday-detail-390x844.png'), full_page=False)
        pgm.evaluate("HU.closeDetail()")
        pgm.wait_for_timeout(500)
        mv = pgm.evaluate("document.body.getAttribute('data-portal-view')")
        check('390px 모달 닫아도 내 작업실 유지', mv == 'workspace', mv)
    pgm.close()

    # ---- 5) 포털 홈에서는 기존 동작 유지(브리핑 탭 강조 + 모달) ----------
    pg.evaluate("HU.setPortalView('portal', true)")
    pg.wait_for_timeout(400)
    pg.evaluate("HU.openDday('d2')")
    pg.wait_for_selector('#wsDdayModal.on', timeout=3000)
    pg.click('#wsDdayModal .uh-dday-foot .uh-btn-primary')
    pg.wait_for_timeout(700)
    hit_cards = pg.evaluate("document.querySelectorAll('#feedContainer .mx-card.is-dday-hit').length")
    s = state(pg)
    check('포털에서 누르면 기존처럼 브리핑 탭 + 강조', s['view'] == 'portal' and s['detail'] and hit_cards == 1,
          f"view={s['view']} hit={hit_cards}")
    pg.evaluate("HU.closeDetail(true)")
    pg.wait_for_timeout(300)

    # ---- 5-b) 브리핑 카드에서 열어도 ☆ 저장 동작 -------------------------
    pg.evaluate("localStorage.removeItem('hsehub.ws.saved.v1')")
    card_btn = pg.query_selector('#feedContainer .mx-card .mx-card-links button')
    check('브리핑 카드의 「상세 보기」 버튼 있음', card_btn is not None)
    if card_btn:
        card_btn.click()
        pg.wait_for_timeout(400)
        s = state(pg)
        pg.click('#detailStar')
        pg.wait_for_timeout(300)
        s2 = state(pg)
        saved2 = json.loads(s2['saved'] or '[]')
        check('카드에서 열어 저장해도 ☆ 저장 성공', s2['starOn'] == 'true' and len(saved2) == 1
              and '먼저 열어' not in s2['toast'], f"pressed={s2['starOn']} items={len(saved2)}")
        pg.evaluate("HU.closeDetail(true)")
        pg.wait_for_timeout(300)

    check('자바스크립트 오류 없음', not errors, '; '.join(errors[:3]))

    result = {'checks': CHECKS, 'passed': sum(1 for c in CHECKS if c['ok']), 'total': len(CHECKS),
              'heroId': hero_id, 'heroTitle': hero_title, 'saved': saved}
    json.dump(result, open(os.path.join(OUT, 'pr17-result.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    print(f"\n{result['passed']}/{result['total']} 통과")
    b.close()
    if result['passed'] != result['total']:
        sys.exit(1)
