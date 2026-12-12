#!/usr/bin/env python3
"""
게시판 닉네임 기본값·localStorage 동작 검증 (2026-12-12)

  python3 tests/board_nickname_test.py

실제 index.html + board.js 를 로컬 정적 서버로 띄우고, Supabase·CDN 요청만
Playwright route 로 가로채 응답을 흉내 낸다(운영 DB·라이브 사이트에는 아무 요청도 보내지 않는다).

검증 항목
  A. 로그인 상태
     A1 예전에 저장된 실명(localStorage['hsehub.nick'])이 로그인 시 제거된다(오염 차단)
     A2 글쓰기 모달 #wName 기본값이 빈 값
     A3 글쓰기 모달에 "게시판에 공개됩니다 · 실명 대신 별명을 권장합니다" 안내 표시
     A4 댓글 입력 #bcName 기본값이 빈 값
     A5 직접 입력한 닉네임으로 등록되고, 그 이름은 localStorage에 저장되지 않는다
  B. 게스트 상태
     B1 게스트가 직접 입력해 둔 닉네임은 글쓰기 모달 기본값으로 재사용된다
     B2 댓글 입력에도 같은 값이 채워진다
     B3 게스트 등록 후에도 localStorage 값이 유지된다(덮어쓰지 않음)
"""
import json
import os
import sys
import threading
import http.server
import functools

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8831
REF = "brvimcswnwizbmipukpe"
REAL = "홍길동"
GUEST = "게스트별명"
TYPED = "안전러"
POST_ID = "22222222-2222-2222-2222-222222222222"
AUTH_KEY = f"sb-{REF}-auth-token"

POST = {
    "id": POST_ID, "category": "free", "is_notice": False,
    "title": "테스트 글", "content": "본문", "author_name": "게스트별명",
    "author_role": None, "views": 1, "created_at": "2026-12-12T05:00:00.000Z",
    "is_guest": True, "has_guest_password": True, "is_mine": False,
    "comment_count": 0, "image_urls": [],
}

captured = []          # 가로챈 쓰기 요청(insert·rpc) 기록
results = []


def check(label, cond, detail=""):
    results.append((label, bool(cond), detail))
    print(("  ✔ " if cond else "  ✘ ") + label + (" — " + str(detail) if detail else ""))


def json_route(route, payload, status=200):
    route.fulfill(status=status, content_type="application/json",
                  headers={"access-control-allow-origin": "*",
                           "content-range": "0-0/0"},
                  body=json.dumps(payload))


def handle(route):
    req = route.request
    url = req.url
    method = req.method

    # CDN 은 그대로 → 로컬에서도 실제 라이브러리를 쓴다
    if "supabase.co" not in url:
        route.continue_()
        return

    if "/auth/v1/" in url:
        if url.endswith("/user"):
            json_route(route, {"id": "11111111-1111-1111-1111-111111111111",
                               "aud": "authenticated", "role": "authenticated",
                               "email": "test@example.com",
                               "user_metadata": {"name": REAL},
                               "app_metadata": {"provider": "kakao"}})
        else:
            json_route(route, {})
        return

    if "/rest/v1/rpc/" in url:
        name = url.split("/rest/v1/rpc/")[1].split("?")[0]
        captured.append({"type": "rpc", "name": name, "body": req.post_data})
        if name == "sync_my_member_profile":
            json_route(route, {"role": "super_admin"})
        elif name == "hse_my_role":
            json_route(route, "super_admin")
        elif name == "hse_is_admin":
            json_route(route, True)
        elif name == "increment_hse_post_views":
            json_route(route, 2)
        else:
            json_route(route, True)
        return

    if "/rest/v1/" in url:
        table = url.split("/rest/v1/")[1].split("?")[0]
        if method in ("POST", "PATCH", "DELETE"):
            captured.append({"type": method, "table": table, "body": req.post_data})
            json_route(route, [POST] if table == "hse_posts" else [], status=201)
            return
        if table == "hse_posts_public":
            json_route(route, [POST])
        elif table == "hse_comments_public":
            json_route(route, [])
        else:
            json_route(route, [])
        return

    json_route(route, {})


SESSION_JS = """
(() => {
  const key = 'sb-%(ref)s-auth-token';
  const user = {
    id: '11111111-1111-1111-1111-111111111111',
    aud: 'authenticated', role: 'authenticated',
    email: 'test@example.com',
    user_metadata: { name: '%(real)s' },
    app_metadata: { provider: 'kakao' },
    created_at: '2026-12-01T00:00:00.000Z'
  };
  const session = {
    access_token: 'test-access-token', token_type: 'bearer',
    expires_in: 3600, expires_at: Math.floor(Date.now()/1000) + 3600,
    refresh_token: 'test-refresh-token', user: user
  };
  localStorage.setItem(key, JSON.stringify(session));
  localStorage.setItem('hsehub.nick', '%(real)s');
})();
"""

GUEST_JS = "(() => { localStorage.setItem('hsehub.nick', '%s'); })();" % GUEST


def boot(page):
    page.goto(f"http://127.0.0.1:{PORT}/index.html#board", wait_until="domcontentloaded")
    page.wait_for_function("() => window.HB && window.HB.session() && window.HB.session().user",
                           timeout=20000)
    page.wait_for_timeout(1200)


def main():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    httpd.log_message = lambda *a, **k: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ---------------- A. 로그인 상태 ----------------
        print("\n■ A. 로그인 상태")
        ctx = browser.new_context()
        ctx.route("**/*", handle)
        ctx.add_init_script(SESSION_JS % {"ref": REF, "real": REAL})
        page = ctx.new_page()
        boot(page)

        saved = page.evaluate("() => localStorage.getItem('hsehub.nick')")
        check("A1 실명이 저장돼 있어도 로그인하면 localStorage에서 제거", saved is None, f"got={saved!r}")

        page.evaluate("() => HB.openWrite()")
        page.wait_for_timeout(400)
        wname = page.eval_on_selector("#wName", "el => el.value")
        check("A2 글쓰기 모달 닉네임 기본값이 빈 값", wname == "", f"got={wname!r}")

        help_txt = page.inner_text("main") if False else page.eval_on_selector(
            "#wName + p", "el => el.textContent")
        check("A3 안내 문구 표시", "실명 대신 별명" in (help_txt or ""), help_txt)

        page.evaluate("() => HB.closeWrite()")
        page.evaluate("(id) => HB.openPost(id)", POST_ID)
        page.wait_for_timeout(700)
        bcname = page.eval_on_selector("#bcName", "el => el.value")
        check("A4 로그인 댓글 입력 기본값이 빈 값", bcname == "", f"got={bcname!r}")

        page.evaluate("() => HB.closeDetail()")
        page.evaluate("() => HB.openWrite('qna')")
        page.wait_for_timeout(300)
        page.fill("#wTitle", "닉네임 저장 검사")
        page.fill("#wContent", "본문입니다.")
        page.fill("#wName", TYPED)
        page.click("#wSubmit")
        page.wait_for_timeout(1200)

        ins = [c for c in captured if c["type"] == "POST" and c.get("table") == "hse_posts"]
        body = json.loads(ins[0]["body"]) if ins else {}
        after = page.evaluate("() => localStorage.getItem('hsehub.nick')")
        check("A5 입력한 닉네임으로 등록", body.get("author_name") == TYPED, body.get("author_name"))
        check("A5 등록 후에도 localStorage에 이름을 남기지 않음", after is None, f"got={after!r}")

        page.evaluate("() => HB.openWrite('free', {category:'free', title:'기존 글', content:'본문', author_name:'기존작성자', author_role:''})")
        page.wait_for_timeout(400)
        edit_name = page.eval_on_selector("#wName", "el => el.value")
        check("A6 수정 모달은 기존 작성자명을 그대로 유지", edit_name == "기존작성자", f"got={edit_name!r}")
        ctx.close()

        # ---------------- B. 게스트 상태 ----------------
        print("\n■ B. 게스트 상태")
        ctx2 = browser.new_context()
        ctx2.route("**/*", handle)
        ctx2.add_init_script(GUEST_JS)
        page2 = ctx2.new_page()
        page2.goto(f"http://127.0.0.1:{PORT}/index.html#board", wait_until="domcontentloaded")
        page2.wait_for_function("() => window.HB", timeout=20000)
        page2.wait_for_timeout(1200)

        page2.evaluate("() => HB.openWrite('free')")
        page2.wait_for_timeout(400)
        gname = page2.eval_on_selector("#wName", "el => el.value")
        check("B1 게스트가 입력해 둔 닉네임을 기본값으로 재사용", gname == GUEST, f"got={gname!r}")

        page2.evaluate("() => HB.closeWrite()")
        page2.evaluate("(id) => HB.openPost(id)", POST_ID)
        page2.wait_for_timeout(700)
        gbc = page2.eval_on_selector("#bcName", "el => el.value")
        check("B2 게스트 댓글 입력에도 같은 값", gbc == GUEST, f"got={gbc!r}")

        page2.evaluate("() => HB.closeDetail()")
        page2.evaluate("() => HB.openWrite('free')")
        page2.wait_for_timeout(300)
        page2.fill("#wTitle", "게스트 글")
        page2.fill("#wContent", "게스트 본문")
        page2.fill("#wPass", "1234")
        page2.click("#wSubmit")
        page2.wait_for_timeout(1200)
        gsaved = page2.eval_on_selector_all("html", "() => 0") if False else page2.evaluate(
            "() => localStorage.getItem('hsehub.nick')")
        rpc = [c for c in captured if c["type"] == "rpc" and c.get("name") == "create_hse_free_post"]
        rbody = json.loads(rpc[0]["body"]) if rpc else {}
        check("B3 게스트 등록 이름이 입력값", rbody.get("p_author_name") == GUEST, rbody.get("p_author_name"))
        check("B3 게스트 등록 후에도 localStorage 값 유지", gsaved == GUEST, f"got={gsaved!r}")
        ctx2.close()

        browser.close()

    httpd.shutdown()

    failed = [r for r in results if not r[1]]
    print(f"\n결과: {len(results) - len(failed)}/{len(results)} 통과")
    if failed:
        for label, _, detail in failed:
            print("  실패:", label, detail)
        sys.exit(1)


if __name__ == "__main__":
    main()
