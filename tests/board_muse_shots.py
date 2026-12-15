#!/usr/bin/env python3
"""커뮤니티 게시판(muse 시안) 실측 — 목록·탭·검색·상세·글쓰기.

  python3 tests/board_muse_shots.py [--baseline]

로컬 정적 서버(저장소 루트)를 띄우고 Playwright Chromium 으로 확인한다.
Supabase REST·Auth·Storage 응답은 픽스처로 가로챈다(운영 DB·라이브 사이트에는 쓰지 않는다).

  --baseline : 픽스처 없이 실제 공개 데이터로 현재 화면만 찍는다(디자인 기준선).

결과: deliverables/board-muse/shots-<tag>/*.png, result-<tag>.json
"""
import json
import os
import sys
import threading
import time
import functools
import http.server

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'deliverables', 'board-muse')
PORT = int(os.environ.get('BOARD_PORT', '8844'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')

from playwright.sync_api import sync_playwright  # noqa: E402

BASELINE = '--baseline' in sys.argv
TAG = 'baseline' if BASELINE else 'after'
SHOTS = os.path.join(OUT, 'shots-' + TAG)
os.makedirs(SHOTS, exist_ok=True)

POSTS = [
    {"id": "p1", "category": "notice", "is_notice": True, "title": "K-HSE 커뮤니티 게시판 이용 안내",
     "content": "현장에서 부딪히는 질문과 사례를 주고받는 공간입니다.\n읽기는 누구나, 글·댓글 작성은 로그인 후 이용합니다.",
     "author_name": "운영팀", "author_role": "운영자", "views": 128, "created_at": "2026-12-09T01:00:00+00:00",
     "is_guest": False, "has_guest_password": False, "is_mine": False, "comment_count": 2, "image_urls": []},
    {"id": "p2", "category": "notice", "is_notice": True, "title": "질문을 잘 쓰는 법 — 답변을 빨리 받는 세 가지",
     "content": "같은 질문이라도 현장 상황을 함께 적으면 답이 달라집니다.",
     "author_name": "운영팀", "author_role": "운영자", "views": 86, "created_at": "2026-12-10T02:00:00+00:00",
     "is_guest": False, "has_guest_password": False, "is_mine": False, "comment_count": 0, "image_urls": []},
    {"id": "p3", "category": "qna", "is_notice": False, "title": "화관법 취급시설 정기검사 준비, 현장에서 자주 놓치는 것은 무엇인가요?",
     "content": "다음 달 정기검사를 앞두고 있습니다. 서류는 준비했는데, 현장 확인에서 자주 지적되는 부분을 미리 챙기고 싶습니다.",
     "author_name": "환경안전팀", "author_role": "정회원", "views": 38, "created_at": "2026-12-15T00:30:00+00:00",
     "is_guest": False, "has_guest_password": False, "is_mine": False, "comment_count": 0, "image_urls": []},
    {"id": "p4", "category": "qna", "is_notice": False, "title": "PSM 대상 사업장, 공정 변경 시 변경관리는 어디까지 해야 하나요?",
     "content": "원료 공급 배관의 재질을 바꾸려 합니다. 단순 교체로 봐도 되는지, 변경관리 절차를 밟아야 하는지 궁금합니다.",
     "author_name": "공정안전담당", "author_role": "정회원", "views": 64, "created_at": "2026-12-15T00:10:00+00:00",
     "is_guest": False, "has_guest_password": False, "is_mine": False, "comment_count": 2, "image_urls": []},
    {"id": "p5", "category": "case", "is_notice": False, "title": "지게차 후진 아차사고, 경보음만으로는 부족했습니다",
     "content": "후진 경보음이 울리는데도 보행자가 알아차리지 못한 아차사고가 있었습니다. 동선 분리부터 다시 했습니다.",
     "author_name": "물류현장", "author_role": "정회원", "views": 142, "created_at": "2026-12-14T03:00:00+00:00",
     "is_guest": False, "has_guest_password": False, "is_mine": False, "comment_count": 1, "image_urls": []},
    {"id": "p6", "category": "case", "is_notice": False, "title": "TBM 5분, 읽어 주는 방식에서 묻는 방식으로 바꿨습니다",
     "content": "작업자가 듣기만 하던 TBM을, 오늘 위험한 지점을 작업자가 먼저 말하는 방식으로 바꿨더니 분위기가 달라졌습니다.",
     "author_name": "건설현장소장", "author_role": "정회원", "views": 118, "created_at": "2026-12-12T01:00:00+00:00",
     "is_guest": False, "has_guest_password": False, "is_mine": False, "comment_count": 2, "image_urls": []},
    {"id": "p7", "category": "free", "is_notice": False, "title": "안전관리자 처음 맡았는데, 첫 달에 뭐부터 챙기면 좋을까요?",
     "content": "전임자 인수인계가 짧아서 막막합니다. 선배님들, 첫 달에 이것만은 챙기라는 게 있을까요?",
     "author_name": "첫발령", "author_role": "", "views": 73, "created_at": "2026-12-15T05:00:00+00:00",
     "is_guest": True, "has_guest_password": True, "is_mine": False, "comment_count": 1, "image_urls": []},
]

COMMENTS = [
    {"id": "c1", "post_id": "p4", "author_name": "운영팀", "is_admin": True,
     "content": "배관 재질 변경은 변경관리 대상입니다. 변경 전 위험성평가와 안전작업절차 개정을 함께 검토해 주세요.",
     "created_at": "2026-12-15T01:00:00+00:00", "is_guest": False, "is_mine": False},
    {"id": "c2", "post_id": "p4", "author_name": "공정안전담당", "is_admin": False,
     "content": "확인했습니다. 변경관리 절차서부터 다시 보겠습니다.", "created_at": "2026-12-15T02:00:00+00:00"},
]

SESSION = {"access_token": "fixture-token", "token_type": "bearer", "expires_in": 3600,
           "expires_at": int(time.time()) + 3600, "refresh_token": "fixture-refresh",
           "user": {"id": "11111111-1111-1111-1111-111111111111", "aud": "authenticated",
                    "role": "authenticated", "email": "fixture@example.test",
                    "user_metadata": {"name": "검증계정"}, "app_metadata": {"provider": "email"}}}


def start_server():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **k):
            super().__init__(*a, directory=ROOT, **k)

        def log_message(self, *a):
            pass

    srv = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Quiet)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def stub(route):
    """Supabase REST/Auth/Storage 요청을 픽스처로 응답."""
    url = route.request.url
    if '/api/live-news' in url:
        # 로컬 정적 서버에는 Vercel 함수가 없다 — 빈 응답으로 대신한다(게시판과 무관)
        return route.fulfill(status=200, content_type='application/json',
                             body=json.dumps({"briefings": [], "accidents": [], "fetchedAt": None}))
    if '/rest/v1/hse_posts_public' in url:
        return route.fulfill(status=200, content_type='application/json', body=json.dumps(POSTS))
    if '/rest/v1/hse_comments_public' in url:
        pid = url.split('post_id=eq.')[1].split('&')[0] if 'post_id=eq.' in url else ''
        rows = [c for c in COMMENTS if c['post_id'] == pid]
        return route.fulfill(status=200, content_type='application/json', body=json.dumps(rows))
    if '/rest/v1/rpc/sync_my_member_profile' in url:
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({"role": "member"}))
    if '/rest/v1/rpc/' in url:
        return route.fulfill(status=200, content_type='application/json', body=json.dumps(1))
    if '/auth/v1/token' in url or '/auth/v1/session' in url:
        return route.fulfill(status=200, content_type='application/json', body=json.dumps(SESSION))
    if '/auth/v1/user' in url:
        return route.fulfill(status=200, content_type='application/json', body=json.dumps(SESSION['user']))
    if '/auth/v1/' in url:
        return route.fulfill(status=200, content_type='application/json', body='{}')
    if '/rest/v1/' in url:
        return route.fulfill(status=200, content_type='application/json', body='[]')
    return route.continue_()


def open_board(page, logged_in=False):
    page.goto(f'http://127.0.0.1:{PORT}/index.html#board', wait_until='domcontentloaded')
    if logged_in:
        page.evaluate("""(s) => {
            localStorage.setItem('sb-brvimcswnwizbmipukpe-auth-token', JSON.stringify(s));
        }""", SESSION)
        page.reload(wait_until='domcontentloaded')
    page.wait_for_selector('#boardList button', timeout=15000)
    page.wait_for_timeout(1200)


def main():
    srv = start_server()
    result = {"tag": TAG, "shots": SHOTS, "checks": []}

    def chk(name, ok, detail=''):
        result['checks'].append({"name": name, "ok": bool(ok), "detail": detail})
        print(('PASS ' if ok else 'FAIL ') + name + ((' — ' + str(detail)) if detail else ''))

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--font-render-hinting=none'])
        for label, w, h, mobile in [('pc', 1440, 900, False), ('mobile', 390, 844, True)]:
            ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=1,
                                      is_mobile=mobile, has_touch=mobile,
                                      locale='ko-KR', timezone_id='Asia/Seoul')
            page = ctx.new_page()
            errors = []
            page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
            page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
            if not BASELINE:
                page.route('**/brvimcswnwizbmipukpe.supabase.co/**', stub)
                page.route('**/api/live-news*', stub)
            open_board(page)

            page.screenshot(path=os.path.join(SHOTS, f'{label}-board.png'), full_page=False)
            page.screenshot(path=os.path.join(SHOTS, f'{label}-board-full.png'), full_page=True)

            overflow = page.evaluate("""() => {
                const de = document.documentElement;
                return {sw: de.scrollWidth, cw: de.clientWidth,
                        offenders: [...document.querySelectorAll('#panel-board *')]
                          .filter(e => !e.closest('.bd-tabs'))
                          .filter(e => e.getBoundingClientRect().right > de.clientWidth + 1)
                          .slice(0, 6).map(e => (e.id || e.className || e.tagName).toString().slice(0, 60))};
            }""")
            if BASELINE:
                chk(f'{label}: 가로 넘침 없음', overflow['sw'] <= overflow['cw'] + 1,
                    f"scrollWidth={overflow['sw']} clientWidth={overflow['cw']}")
                chk(f'{label}: 콘솔 오류 0건', not errors, errors[:4])
                ctx.close()
                continue
            chk(f'{label}: 가로 넘침 없음', overflow['sw'] <= overflow['cw'] + 1,
                f"scrollWidth={overflow['sw']} clientWidth={overflow['cw']} {overflow['offenders']}")
            chk(f'{label}: 콘솔 오류 0건', not errors, errors[:4])

            # 탭 필터
            tabs = page.locator('#boardCats [role="tab"], #boardCats button')
            n_tabs = tabs.count()
            chk(f'{label}: 탭 5개', n_tabs == 5, n_tabs)
            before = page.locator('#boardList button').count()
            tabs.nth(2).click()
            page.wait_for_timeout(500)
            after = page.locator('#boardList button').count()
            chk(f'{label}: 실무 Q&A 탭 필터', before != after and after > 0, f'{before} -> {after}')
            page.screenshot(path=os.path.join(SHOTS, f'{label}-tab-qna.png'))
            tabs.nth(0).click()
            page.wait_for_timeout(400)

            # 검색
            page.fill('#boardSearch', '지게차')
            page.wait_for_timeout(500)
            found = page.locator('#boardList button').count()
            chk(f'{label}: 검색 동작', found == 1, found)
            page.screenshot(path=os.path.join(SHOTS, f'{label}-search.png'))
            page.fill('#boardSearch', '')
            page.wait_for_timeout(400)

            # 상세
            page.locator('#boardList button').nth(3).click()
            page.wait_for_timeout(900)
            visible = page.locator('#boardDetailModal').is_visible()
            chk(f'{label}: 글 상세 열림', visible)
            chk(f'{label}: 상세 로그인 안내(게스트)', page.locator('#bdCommentForm').inner_text().count('로그인') > 0)
            page.screenshot(path=os.path.join(SHOTS, f'{label}-detail.png'))
            page.evaluate("HB.closeDetail()")
            page.wait_for_timeout(300)

            # 게스트 자유게시판 글쓰기 — 기존 그대로 닉네임+비밀번호 칸이 나온다
            page.evaluate("HB.openWrite('free')")
            page.wait_for_timeout(400)
            chk(f'{label}: 자유게시판 게스트 비밀번호 칸', page.locator('#wPassRow').is_visible())
            page.screenshot(path=os.path.join(SHOTS, f'{label}-write-free-guest.png'))
            page.evaluate("HB.closeWrite()")
            page.wait_for_timeout(200)

            # 빈 검색 결과
            page.fill('#boardSearch', 'zzzz-없는검색어')
            page.wait_for_timeout(400)
            page.screenshot(path=os.path.join(SHOTS, f'{label}-empty.png'))
            chk(f'{label}: 검색 결과 없음 안내', '검색 결과가 없습니다' in page.locator('#boardList').inner_text())
            page.fill('#boardSearch', '')
            page.wait_for_timeout(300)

            # 글쓰기 모달 (게스트)
            page.evaluate("HB.openWrite('qna')")
            page.wait_for_timeout(500)
            chk(f'{label}: 글쓰기 모달 열림', page.locator('#writeModal').is_visible())
            hint = page.locator('#wHint').inner_text()
            chk(f'{label}: Q&A 로그인 필요 안내', '로그인' in hint, hint[:60].replace('\n', ' '))
            chk(f'{label}: 사진 첨부 잠김(게스트)', page.locator('#wImages').is_disabled())
            page.screenshot(path=os.path.join(SHOTS, f'{label}-write-guest.png'))
            page.evaluate("HB.closeWrite()")
            page.wait_for_timeout(300)

            ctx.close()

        # 로그인 상태 — 글쓰기 모달 사진 첨부 활성
        if not BASELINE:
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale='ko-KR', timezone_id='Asia/Seoul')
            page = ctx.new_page()
            errors = []
            page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
            page.route('**/brvimcswnwizbmipukpe.supabase.co/**', stub)
            page.route('**/api/live-news*', stub)
            open_board(page, logged_in=True)
            page.wait_for_timeout(1500)
            page.evaluate("HB.openWrite('qna')")
            page.wait_for_timeout(600)
            chk('로그인: 사진 첨부 활성', not page.locator('#wImages').is_disabled())
            chk('로그인: 등록 버튼 활성', page.locator('#wSubmit').is_enabled())
            page.screenshot(path=os.path.join(SHOTS, 'pc-write-login.png'))
            page.evaluate("HB.closeWrite()")
            page.wait_for_timeout(300)
            page.screenshot(path=os.path.join(SHOTS, 'pc-list-login.png'))
            chk('로그인: 계정·등급 표시', page.locator('#boardAuthBar').inner_text().count('검증계정') > 0,
                page.locator('#boardAuthBar').inner_text().replace('\n', ' '))
            page.evaluate("HB.closeWrite()")
            page.evaluate("HB.openWrite('free')")
            page.wait_for_timeout(400)
            chk('로그인: 자유게시판 글쓰기에 비밀번호 칸 없음', page.locator('#wPassRow').is_hidden())
            page.evaluate("HB.closeWrite()")
            page.locator('#boardList button').nth(3).click()
            page.wait_for_timeout(900)
            page.screenshot(path=os.path.join(SHOTS, 'pc-detail-login.png'))
            chk('로그인: 콘솔 오류 0건', not errors, errors[:4])
            ctx.close()

        browser.close()
    srv.shutdown()

    ok = all(c['ok'] for c in result['checks'])
    result['ok'] = ok
    with open(os.path.join(OUT, f'result-{TAG}.json'), 'w', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print(f"\n{sum(1 for c in result['checks'] if c['ok'])}/{len(result['checks'])} passed")
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
