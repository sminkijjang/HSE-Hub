#!/usr/bin/env python3
"""
게시판 닉네임·사진첨부·댓글 안내 검증 (2026-12-12, PR #2 6가지 보완)

  python3 tests/board_nickname_test.py

실제 index.html + board.js 를 로컬 정적 서버로 띄우고, Supabase 요청만
Playwright route 로 가로채 응답을 흉내 낸다(운영 DB·라이브 사이트에는 아무 요청도 보내지 않는다).

검증 항목
  A. 로그인 상태
     A1 예전 키(localStorage['hsehub.nick'])가 앱 초기화 시 제거된다
     A2 새 키(hsehub.guestNick.v2)에 계정 실명이 남아 있으면 로그인 시 제거된다
     A3 글쓰기 모달 #wName 기본값이 빈 값
     A4 글쓰기 모달에 "게시판에 공개됩니다 · 실명 대신 별명을 권장합니다" 상시 표시
     A5 댓글 입력 #bcName 기본값이 빈 값 + 댓글 폼에도 같은 안내가 DOM에 상시 표시
     A6 로그인 상태로 등록한 닉네임은 localStorage(새 키·옛 키 모두)에 저장되지 않는다
     A7 수정 모달: 닉네임 읽기 전용 + 수정 불가 안내 + 기존 작성자명 유지,
        수정 RPC에 author_name 미전송, 수정 후에도 localStorage 변화 없음
     A8 로그인 상태에서는 사진 첨부 입력이 활성화된다
  B. 세션 로딩 완료 전에 폼을 여는 경우
     B1 세션 확인 전 #wName 은 빈 값(옛 실명·게스트 값 모두 보이지 않음)
     B2 세션 확인 후 로그인으로 판명되어도 빈 값 유지
     B3 그 사이 예전 키가 제거된다
  C. 게스트 상태
     C1 예전 키에 남은 값은 읽지 않고 제거한다(새 키만 사용)
     C2 새 키에 직접 입력해 둔 닉네임은 글쓰기 기본값으로 재사용
     C3 댓글 입력에도 같은 값 + 댓글 폼 상시 안내
     C4 등록(INSERT/RPC) 실패 시 닉네임을 저장하지 않는다
     C5 등록 성공 뒤에만 새 키에 저장한다
     C6 비회원은 사진 첨부 입력이 비활성화되고 로그인 안내가 먼저 보인다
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
USER_ID = "11111111-1111-1111-1111-111111111111"
NICK_KEY = "hsehub.guestNick.v2"
LEGACY_KEY = "hsehub.nick"
GUIDE = "게시판에 공개됩니다 · 실명 대신 별명을 권장합니다"

POST = {
    "id": POST_ID, "category": "free", "is_notice": False,
    "title": "테스트 글", "content": "본문", "author_name": GUEST,
    "author_role": None, "views": 1, "created_at": "2026-12-12T05:00:00.000Z",
    "is_guest": True, "has_guest_password": True, "is_mine": False,
    "comment_count": 0, "image_urls": [],
}

flags = {"fail_free_post": False, "fail_comment": False}
captured = []          # 가로챈 쓰기 요청(insert·rpc) 기록
pending_refresh = []   # 세션 갱신 요청을 일부러 붙잡아 두는 곳(세션 로딩 지연 시험)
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
        if "grant_type=refresh_token" in url:
            # 세션이 만료된 상태 → supabase-js 가 토큰 갱신을 시도한다.
            # 테스트가 "세션 확인 전" 화면을 볼 수 있도록 응답을 붙잡아 둔다.
            pending_refresh.append(route)
            return
        if url.endswith("/user"):
            json_route(route, {"id": USER_ID, "aud": "authenticated",
                               "role": "authenticated", "email": "test@example.com",
                               "user_metadata": {"name": REAL},
                               "app_metadata": {"provider": "kakao"}})
        else:
            json_route(route, {})
        return

    if "/rest/v1/rpc/" in url:
        name = url.split("/rest/v1/rpc/")[1].split("?")[0]
        captured.append({"type": "rpc", "name": name, "body": req.post_data})
        if name == "create_hse_free_post" and flags["fail_free_post"]:
            json_route(route, {"code": "P0001", "message": "테스트: 등록 실패"}, status=400)
        elif name == "create_hse_free_comment" and flags["fail_comment"]:
            json_route(route, {"code": "P0001", "message": "테스트: 등록 실패"}, status=400)
        elif name == "sync_my_member_profile":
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
            if table == "hse_comments" and flags["fail_comment"]:
                json_route(route, {"code": "P0001", "message": "테스트: 등록 실패"}, status=400)
                return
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


def session_js(expired=False):
    """localStorage 에 로그인 세션을 심는다(실명 포함)."""
    exp = "Math.floor(Date.now()/1000) - 3600" if expired else "Math.floor(Date.now()/1000) + 3600"
    return """
(() => {
  const key = 'sb-%(ref)s-auth-token';
  const user = {
    id: '%(uid)s',
    aud: 'authenticated', role: 'authenticated',
    email: 'test@example.com',
    user_metadata: { name: '%(real)s' },
    app_metadata: { provider: 'kakao' },
    created_at: '2026-12-01T00:00:00.000Z'
  };
  const session = {
    access_token: 'test-access-token', token_type: 'bearer',
    expires_in: 3600, expires_at: %(exp)s,
    refresh_token: 'test-refresh-token', user: user
  };
  localStorage.setItem(key, JSON.stringify(session));
  localStorage.removeItem('%(nickv2)s');
  localStorage.removeItem('%(legacy)s');
})();
""" % {"ref": REF, "uid": USER_ID, "real": REAL, "exp": exp,
       "nickv2": NICK_KEY, "legacy": LEGACY_KEY}


REFRESH_BODY = {
    "access_token": "test-access-token-new",
    "token_type": "bearer",
    "expires_in": 3600,
    "expires_at": 0,   # 아래에서 채운다
    "refresh_token": "test-refresh-token-new",
    "user": {"id": USER_ID, "aud": "authenticated", "role": "authenticated",
             "email": "test@example.com", "user_metadata": {"name": REAL},
             "app_metadata": {"provider": "kakao"},
             "created_at": "2026-12-01T00:00:00.000Z"},
}


def boot_logged_in(page):
    page.goto(f"http://127.0.0.1:{PORT}/index.html#board", wait_until="domcontentloaded")
    page.wait_for_function("() => window.HB && HB.sessionReady()", timeout=20000)
    page.wait_for_timeout(1000)


def boot_guest(page):
    page.goto(f"http://127.0.0.1:{PORT}/index.html#board", wait_until="domcontentloaded")
    page.wait_for_function("() => window.HB && HB.sessionReady()", timeout=20000)
    page.wait_for_timeout(600)


def main():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    httpd.log_message = lambda *a, **k: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ================= A. 로그인 상태 =================
        print("\n■ A. 로그인 상태")
        ctx = browser.new_context()
        ctx.route("**/*", handle)
        ctx.add_init_script(session_js() + """
(() => {
  // 예전 버전이 남긴 오염: 옛 키에 실명, 새 키에도 (예전 버전이 새 키를 썼다면) 실명이 남은 상황
  localStorage.setItem('%(legacy)s', '%(real)s');
  localStorage.setItem('%(nickv2)s', '%(real)s');
})();
""" % {"legacy": LEGACY_KEY, "nickv2": NICK_KEY, "real": REAL})
        page = ctx.new_page()
        boot_logged_in(page)

        legacy = page.evaluate("() => localStorage.getItem('%s')" % LEGACY_KEY)
        v2 = page.evaluate("() => localStorage.getItem('%s')" % NICK_KEY)
        check("A1 예전 키(hsehub.nick)가 초기화 시 제거됨", legacy is None, f"got={legacy!r}")
        check("A2 새 키에 남은 계정 실명이 로그인 시 제거됨", v2 is None, f"got={v2!r}")

        page.evaluate("() => HB.openWrite()")
        page.wait_for_timeout(400)
        wname = page.eval_on_selector("#wName", "el => el.value")
        check("A3 글쓰기 모달 닉네임 기본값이 빈 값", wname == "", f"got={wname!r}")

        guide_txt = page.eval_on_selector("#wName + p", "el => el.textContent")
        check("A4 글쓰기 모달 상시 안내 문구 표시", GUIDE in (guide_txt or ""), guide_txt)

        page.evaluate("() => HB.closeWrite()")
        page.evaluate("(id) => HB.openPost(id)", POST_ID)
        page.wait_for_timeout(700)
        bcname = page.eval_on_selector("#bcName", "el => el.value")
        bcnote = page.eval_on_selector("#bcNameNote", "el => el.textContent")
        form_txt = page.inner_text("#bdCommentForm")
        check("A5 로그인 댓글 입력 기본값이 빈 값", bcname == "", f"got={bcname!r}")
        check("A5 댓글 폼에 상시 안내가 DOM으로 표시", GUIDE in (bcnote or "") and GUIDE in form_txt,
              f"note={bcnote!r}")

        # A8 사진 첨부 활성화(로그인)
        page.evaluate("() => HB.openWrite('qna')")
        page.wait_for_timeout(300)
        photo = page.evaluate("() => ({ input: document.getElementById('wImages').disabled,"
                              " btn: document.getElementById('wPickBtn').disabled,"
                              " hint: document.getElementById('wImageHint').classList.contains('hidden') })")
        check("A8 로그인 상태에서는 사진 첨부 입력 활성화", (not photo["input"]) and (not photo["btn"]) and photo["hint"],
              photo)

        # A6 로그인 등록 → 저장 안 함
        page.fill("#wTitle", "닉네임 저장 검사")
        page.fill("#wContent", "본문입니다.")
        page.fill("#wName", TYPED)
        page.click("#wSubmit")
        page.wait_for_timeout(1200)
        ins = [c for c in captured if c["type"] == "POST" and c.get("table") == "hse_posts"]
        body = json.loads(ins[0]["body"]) if ins else {}
        after_v2 = page.evaluate("() => localStorage.getItem('%s')" % NICK_KEY)
        after_legacy = page.evaluate("() => localStorage.getItem('%s')" % LEGACY_KEY)
        check("A6 입력한 닉네임으로 등록", body.get("author_name") == TYPED, body.get("author_name"))
        check("A6 로그인 등록 후 새 키에 저장 안 함", after_v2 is None, f"got={after_v2!r}")
        check("A6 로그인 등록 후에도 옛 키 없음", after_legacy is None, f"got={after_legacy!r}")

        # A7 수정 모달 일관성
        captured.clear()
        page.evaluate("(id) => HB.openPost(id)", POST_ID)
        page.wait_for_timeout(600)
        page.evaluate("() => HB.openEdit()")
        page.wait_for_timeout(400)
        edit = page.evaluate("""() => ({
            value: document.getElementById('wName').value,
            ro: document.getElementById('wName').readOnly,
            lock: !document.getElementById('wNameLock').classList.contains('hidden'),
            lockText: document.getElementById('wNameLock').textContent
        })""")
        check("A7 수정 모달 닉네임은 읽기 전용", edit["ro"] is True, edit)
        check("A7 수정 모달에 수정 불가 안내 표시", edit["lock"] and "바꿀 수 없습니다" in edit["lockText"],
              edit["lockText"])
        check("A7 수정 모달은 기존 작성자명 유지", edit["value"] == GUEST, f"got={edit['value']!r}")

        page.fill("#wTitle", "수정된 제목")
        page.click("#wSubmit")
        page.wait_for_timeout(1000)
        upd = [c for c in captured if c["type"] == "rpc" and c.get("name") == "update_hse_post"]
        ubody = json.loads(upd[0]["body"]) if upd else {}
        edit_after = page.evaluate("() => localStorage.getItem('%s')" % NICK_KEY)
        check("A7 수정 RPC에 author_name 미전송", ("author_name" not in ubody and "p_author_name" not in ubody), ubody)
        check("A7 수정 후에도 localStorage 변화 없음", edit_after is None, f"got={edit_after!r}")
        ctx.close()

        # ================= B. 세션 로딩 완료 전 =================
        print("\n■ B. 세션 로딩 완료 전에 폼 열기")
        pending_refresh.clear()
        ctxb = browser.new_context()
        ctxb.route("**/*", handle)
        ctxb.add_init_script(session_js(expired=True) + """
(() => {
  localStorage.setItem('%(legacy)s', '%(real)s');
  localStorage.setItem('%(nickv2)s', '%(real)s');
})();
""" % {"legacy": LEGACY_KEY, "nickv2": NICK_KEY, "real": REAL})
        pageb = ctxb.new_page()
        pageb.goto(f"http://127.0.0.1:{PORT}/index.html#board", wait_until="domcontentloaded")
        pageb.wait_for_function("() => window.HB", timeout=20000)
        # 갱신 요청이 붙잡혀 있으면 아직 세션 확인 전이다
        try:
            pageb.wait_for_function("() => HB.sessionReady() === false", timeout=4000)
            before_ready = True
        except Exception:
            before_ready = False
        pre = pageb.evaluate("() => { HB.openWrite(); return {name: document.getElementById('wName').value,"
                            " ready: HB.sessionReady()}; }")
        check("B1 세션 확인 전에는 폼을 열어도 닉네임이 빈 값", pre["name"] == "", pre)
        check("B1 측정 시점이 실제로 세션 확인 전", before_ready and pre["ready"] is False, pre)

        # 붙잡아 둔 토큰 갱신 요청을 이제 응답한다
        if pending_refresh:
            import time
            REFRESH_BODY["expires_at"] = int(time.time()) + 3600
            for r in pending_refresh:
                json_route(r, REFRESH_BODY)
            pending_refresh.clear()
        pageb.wait_for_function("() => HB.sessionReady() === true", timeout=15000)
        pageb.wait_for_timeout(600)
        post_ready = pageb.evaluate("() => ({name: document.getElementById('wName').value,"
                                    " session: !!HB.session()})")
        legacy_b = pageb.evaluate("() => localStorage.getItem('%s')" % LEGACY_KEY)
        v2_b = pageb.evaluate("() => localStorage.getItem('%s')" % NICK_KEY)
        check("B2 세션 확인 후 로그인으로 판명되어도 빈 값 유지", post_ready["session"] and post_ready["name"] == "",
              post_ready)
        check("B3 그 사이 예전 키가 제거됨", legacy_b is None, f"got={legacy_b!r}")
        check("B3 계정 실명이 남은 새 키도 제거됨", v2_b is None, f"got={v2_b!r}")
        ctxb.close()

        # ================= C. 게스트 상태 =================
        print("\n■ C. 게스트 상태")
        flags["fail_free_post"] = False
        ctx2 = browser.new_context()
        ctx2.route("**/*", handle)
        ctx2.add_init_script("""
(() => {
  localStorage.removeItem('%(v2)s');
  localStorage.setItem('%(legacy)s', '옛실명');   // 예전 버전이 남긴 값
})();
""" % {"v2": NICK_KEY, "legacy": LEGACY_KEY})
        page2 = ctx2.new_page()
        boot_guest(page2)

        legacy_c = page2.evaluate("() => localStorage.getItem('%s')" % LEGACY_KEY)
        page2.evaluate("() => HB.openWrite('free')")
        page2.wait_for_timeout(400)
        c1 = page2.eval_on_selector("#wName", "el => el.value")
        check("C1 예전 키 값은 읽지 않는다", c1 == "", f"got={c1!r}")
        check("C1 예전 키는 초기화 시 제거된다", legacy_c is None, f"got={legacy_c!r}")

        # C6 비회원 사진 첨부 차단
        photo_c = page2.evaluate("""() => ({
            input: document.getElementById('wImages').disabled,
            btn: document.getElementById('wPickBtn').disabled,
            hintHidden: document.getElementById('wImageHint').classList.contains('hidden'),
            hint: document.getElementById('wImageHint').textContent
        })""")
        check("C6 비회원 사진 입력 비활성화", photo_c["input"] is True, photo_c)
        check("C6 사진 선택 버튼 비활성화", photo_c["btn"] is True, photo_c)
        check("C6 로그인 후 첨부 가능 안내 표시", (not photo_c["hintHidden"]) and "로그인 후" in photo_c["hint"],
              photo_c["hint"])
        page2.evaluate("() => HB.pickImages()")
        page2.wait_for_timeout(200)
        toast_c = page2.inner_text("#toastContainer") if page2.query_selector("#toastContainer") else ""
        check("C6 비회원이 사진 선택을 눌러도 안내만 표시", "로그인 후" in toast_c, toast_c)

        # C2 새 키 값 재사용
        page2.evaluate("() => { HB.closeWrite(); localStorage.setItem('%s', '%s'); }" % (NICK_KEY, GUEST))
        page2.evaluate("() => HB.openWrite('free')")
        page2.wait_for_timeout(300)
        gname = page2.eval_on_selector("#wName", "el => el.value")
        check("C2 새 키에 직접 입력한 닉네임을 기본값으로 재사용", gname == GUEST, f"got={gname!r}")

        # C3 댓글에도 같은 값 + 상시 안내
        page2.evaluate("() => HB.closeWrite()")
        page2.evaluate("(id) => HB.openPost(id)", POST_ID)
        page2.wait_for_timeout(700)
        gbc = page2.eval_on_selector("#bcName", "el => el.value")
        gnote = page2.eval_on_selector("#bcNameNote", "el => el.textContent")
        gform = page2.inner_text("#bdCommentForm")
        check("C3 게스트 댓글 입력에도 같은 값", gbc == GUEST, f"got={gbc!r}")
        check("C3 게스트 댓글 폼에도 상시 안내 표시", GUIDE in (gnote or "") and GUIDE in gform, gnote)

        # C4 등록 실패 → 저장 안 함
        page2.evaluate("() => HB.closeDetail()")
        page2.evaluate("() => { localStorage.removeItem('%s'); HB.openWrite('free'); }" % NICK_KEY)
        page2.wait_for_timeout(300)
        page2.fill("#wTitle", "실패할 글")
        page2.fill("#wContent", "본문")
        page2.fill("#wName", "실패닉")
        page2.fill("#wPass", "1234")
        flags["fail_free_post"] = True
        page2.click("#wSubmit")
        page2.wait_for_timeout(900)
        fail_saved = page2.evaluate("() => localStorage.getItem('%s')" % NICK_KEY)
        check("C4 등록 실패 시 닉네임을 저장하지 않음", fail_saved is None, f"got={fail_saved!r}")

        # C5 등록 성공 → 저장
        flags["fail_free_post"] = False
        page2.click("#wSubmit")
        page2.wait_for_timeout(1200)
        ok_saved = page2.evaluate("() => localStorage.getItem('%s')" % NICK_KEY)
        ok_legacy = page2.evaluate("() => localStorage.getItem('%s')" % LEGACY_KEY)
        check("C5 등록 성공 뒤에 새 키에 저장", ok_saved == "실패닉", f"got={ok_saved!r}")
        check("C5 옛 키에는 아무것도 쓰지 않음", ok_legacy is None, f"got={ok_legacy!r}")

        # C4' 댓글 등록 실패 → 저장 안 함
        page2.evaluate("() => { localStorage.removeItem('%s'); HB.openPost('%s'); }" % (NICK_KEY, POST_ID))
        page2.wait_for_timeout(700)
        page2.fill("#bcName", "댓글닉")
        page2.fill("#bcContent", "댓글 내용")
        page2.fill("#bcPass", "1234")
        flags["fail_comment"] = True
        page2.evaluate("() => HB.submitComment()")
        page2.wait_for_timeout(800)
        cfail = page2.evaluate("() => localStorage.getItem('%s')" % NICK_KEY)
        check("C4 댓글 등록 실패 시에도 저장하지 않음", cfail is None, f"got={cfail!r}")

        flags["fail_comment"] = False
        page2.evaluate("() => HB.submitComment()")
        page2.wait_for_timeout(1000)
        cok = page2.evaluate("() => localStorage.getItem('%s')" % NICK_KEY)
        check("C5 댓글 등록 성공 뒤에 저장", cok == "댓글닉", f"got={cok!r}")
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
