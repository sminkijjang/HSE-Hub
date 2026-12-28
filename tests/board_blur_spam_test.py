#!/usr/bin/env python3
"""커뮤니티 게시판 — 사진 얼굴 자동 가림(블러)·수동 가림 + 광고·스팸 1차 차단 실측.

  python3 tests/board_blur_spam_test.py

무엇을 확인하나
  ① 사진을 고르면 **업로드 전에** 브라우저 안에서 사람 얼굴을 찾아 모자이크하는지
     (JSA 가 쓰는 YuNet 엔진 재사용 · 외부 요청 0 · AI 토큰 0)
  ② 미리보기 카드에 「가림 편집」이 있고, 네모·브러시로 덧가림한 결과가 실제로 반영되는지
  ③ Storage 로 올라간 바이트가 **가린 픽셀 그대로**인지(원본 미가림 사진은 서버로 가지 않는다)
  ④ 얼굴 밖(배경)은 건드리지 않는지 — 과잉 가림 아님
  ⑤ 광고·스팸 문구·링크 도배·단축 URL·같은 글자 반복은 글·댓글 등록 직전에 막히는지
  ⑥ 법령(law.go.kr)·공단(kosha.or.kr) 링크가 있는 정상 HSE 글은 그대로 통과하는지
  ⑦ PC 1440×900 · 모바일 390×844 화면 · 가로 넘침 0px · 콘솔 오류 0건
  ⑧ 기존 보안 기준 유지 — 게스트는 사진 선택 자체가 잠겨 있는지
  ⑨ fail-closed 회귀 — 자동 가림 오류·미검증·예외 시 거짓 성공 토스트 없음·실패 표시·업로드/등록 차단,
     「다시 가림」 성공 뒤에만 업로드, 실패 사진 삭제(제외), 정상 감지 0곳은 그대로 첨부 가능한지
  ⑩ 응답 완료 계약 — 불완전·누락·미지 응답과 verified!==true 는 차단(fail-closed), 의도된 OCR 꺼짐
     (text_off/ocr_off)은 수동 확인 안내와 함께 통과, 실제 OCR 실패·미검증은 차단, 'off'/'none'/
     미지 엔진 구분(force 모드에서 설정 꺼짐 'off' 완료 응답은 통과하되 오류·미완료는 차단),
     얼굴 0곳 감지에도 글자·번호판·로고 수동 확인 안내 표시

실행 환경
  · 저장소 루트를 정적 서버로 띄우고 Playwright(Chromium)로 실제 화면을 조작한다.
  · Supabase REST·Auth·Storage 응답은 픽스처로 가로챈다(운영 DB·라이브 사이트에는 쓰지 않는다).
    Storage 업로드 본문은 그대로 받아 두고, 올라간 바이트가 가려진 이미지인지 픽셀로 확인한다.
  · 인물 사진은 저장소 안의 공개 테스트 자산(tests/fixtures/face-grace-600.jpg)으로 만든 현장 사진이다.

결과: deliverables/board-blur/shots/*.png, result.json
"""
import base64
import hashlib
import json
import os
import sys
import threading
import time
import http.server

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'deliverables', 'board-blur')
SHOTS = os.path.join(OUT, 'shots')
PORT = int(os.environ.get('BOARD_BLUR_PORT', '8846'))
CHROME = '/workspace/work/chrome-headless-shell-linux64/chrome-headless-shell'
LIBS = '/workspace/work/chrome-libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/usr/lib/x86_64-linux-gnu'
os.environ['LD_LIBRARY_PATH'] = LIBS + ':' + os.environ.get('LD_LIBRARY_PATH', '')
os.makedirs(SHOTS, exist_ok=True)

from playwright.sync_api import sync_playwright  # noqa: E402

POSTS = [
    {"id": "p1", "category": "notice", "is_notice": True, "title": "K-HSE 커뮤니티 게시판 이용 안내",
     "content": "현장에서 부딪히는 질문과 사례를 주고받는 공간입니다.",
     "author_name": "운영팀", "author_role": "운영자", "views": 128, "created_at": "2026-12-09T01:00:00+00:00",
     "is_guest": False, "has_guest_password": False, "is_mine": False, "comment_count": 2, "image_urls": []},
    {"id": "p2", "category": "qna", "is_notice": False, "title": "화관법 취급시설 정기검사 준비, 현장에서 자주 놓치는 것은 무엇인가요?",
     "content": "다음 달 정기검사를 앞두고 있습니다.",
     "author_name": "환경안전팀", "author_role": "정회원", "views": 38, "created_at": "2026-12-15T00:30:00+00:00",
     "is_guest": False, "has_guest_password": False, "is_mine": False, "comment_count": 0, "image_urls": []},
    {"id": "p3", "category": "free", "is_notice": False, "title": "안전관리자 처음 맡았는데, 첫 달에 뭐부터 챙기면 좋을까요?",
     "content": "전임자 인수인계가 짧아서 막막합니다.",
     "author_name": "첫발령", "author_role": "", "views": 73, "created_at": "2026-12-15T05:00:00+00:00",
     "is_guest": True, "has_guest_password": True, "is_mine": False, "comment_count": 1, "image_urls": []},
]

COMMENTS = [
    {"id": "c1", "post_id": "p2", "author_name": "운영팀", "is_admin": True,
     "content": "배관 재질 변경은 변경관리 대상입니다.", "created_at": "2026-12-15T01:00:00+00:00",
     "is_guest": False, "is_mine": False},
]

SESSION = {"access_token": "fixture-token", "token_type": "bearer", "expires_in": 3600,
           "expires_at": int(time.time()) + 3600, "refresh_token": "fixture-refresh",
           "user": {"id": "11111111-1111-1111-1111-111111111111", "aud": "authenticated",
                    "role": "authenticated", "email": "fixture@example.test",
                    "user_metadata": {"name": "검증계정"}, "app_metadata": {"provider": "email"}}}

UPLOADS = []       # [{url, bytes, sha256}] — Storage 로 실제 올라간 본문
STORED = {}        # 공개 URL 미리보기용: path → 업로드 바이트
WRITES = []        # 등록 시도(POST/PATCH) URL - 스팸 차단이면 늘지 않아야 한다


def emoji_like(ch):
    o = ord(ch)
    return (0x1F000 <= o <= 0x1FAFF) or (0x2600 <= o <= 0x27BF) or (0x2B00 <= o <= 0x2BFF) or o == 0xFE0F


def jpeg_in(body):
    """multipart 본문에서 JPEG 바이트만 꺼낸다(storage-js 는 FormData 로 올린다)."""
    start = body.find(b'\xff\xd8\xff')
    end = body.rfind(b'\xff\xd9')
    if start >= 0 and end > start:
        return body[start:end + 2]
    return body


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
    """Supabase REST/Auth/Storage 요청을 픽스처로 응답. Storage 업로드 본문은 따로 보관한다."""
    req = route.request
    url = req.url
    if '/api/live-news' in url:
        return route.fulfill(status=200, content_type='application/json',
                             body=json.dumps({"briefings": [], "accidents": [], "fetchedAt": None}))
    if '/storage/v1/object/' in url:
        key = url.split('/object/')[-1].split('?')[0]
        if key.startswith('public/'):
            key = key[len('public/'):]
        if req.method in ('POST', 'PUT'):
            body = req.post_data_buffer or b''
            data = jpeg_in(body)
            UPLOADS.append({'url': url, 'bytes': data, 'body': len(body), 'sha256': hashlib.sha256(data).hexdigest()})
            STORED[key] = data
            return route.fulfill(status=200, content_type='application/json',
                                 body=json.dumps({"Key": key, "Id": "fixture-object"}))
        stored = STORED.get(key)
        if stored:
            return route.fulfill(status=200, content_type='image/jpeg', body=stored)
        return route.fulfill(status=404, body='not found')
    if req.method in ('POST', 'PATCH') and ('/rest/v1/hse_posts' in url or '/rest/v1/hse_comments' in url
                                           or '/rpc/create_' in url):
        WRITES.append({'url': url, 'method': req.method})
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


# ---------------------------------------------------------------- 페이지 안 헬퍼
DRAW_SCENE = """
(async () => {
  const img = await new Promise((res, rej) => {
    const i = new Image(); i.onload = () => res(i); i.onerror = rej;
    i.src = '/tests/fixtures/face-grace-600.jpg';
  });
  const c = document.createElement('canvas');
  c.width = 900; c.height = 600;
  const g = c.getContext('2d');
  g.fillStyle = '#5b6470'; g.fillRect(0, 0, 900, 600);
  g.fillStyle = '#3f4750'; g.fillRect(0, 380, 900, 220);
  g.fillStyle = '#9aa4ae'; g.fillRect(40, 60, 150, 200);
  g.drawImage(img, 90, 150, 210, 246);      /* 왼쪽 사람(작게) */
  g.drawImage(img, 520, 90, 300, 351);      /* 오른쪽 사람(크게) */
  return c.toDataURL('image/jpeg', 0.88);
})()
"""

PIXEL_STATS = """
async (args) => {
  const load = (src) => new Promise((res, rej) => {
    const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src;
  });
  const a = await load(args.orig);
  const b = await load(args.sent);
  const w = Math.min(a.naturalWidth, b.naturalWidth), h = Math.min(a.naturalHeight, b.naturalHeight);
  const ca = document.createElement('canvas'); ca.width = w; ca.height = h;
  const cb = document.createElement('canvas'); cb.width = w; cb.height = h;
  ca.getContext('2d').drawImage(a, 0, 0, w, h);
  cb.getContext('2d').drawImage(b, 0, 0, w, h);
  const da = ca.getContext('2d').getImageData(0, 0, w, h).data;
  const db = cb.getContext('2d').getImageData(0, 0, w, h).data;
  const stats = (x, y, bw, bh) => {
    let n = 0, all = 0, maxRun = 0;
    for (let yy = Math.max(0, y | 0); yy < Math.min(h, (y + bh) | 0); yy++) {
      let run = 1, prev = null;
      for (let xx = Math.max(0, x | 0); xx < Math.min(w, (x + bw) | 0); xx++) {
        const i = (yy * w + xx) * 4;
        all++;
        if (Math.abs(da[i] - db[i]) > 10 || Math.abs(da[i + 1] - db[i + 1]) > 10 || Math.abs(da[i + 2] - db[i + 2]) > 10) n++;
        const cur = [db[i], db[i + 1], db[i + 2]];
        if (prev && Math.abs(cur[0] - prev[0]) <= 2 && Math.abs(cur[1] - prev[1]) <= 2 && Math.abs(cur[2] - prev[2]) <= 2) {
          run++; if (run > maxRun) maxRun = run;
        } else run = 1;
        prev = cur;
      }
    }
    return { changed: all ? +(n / all).toFixed(3) : 0, maxRun: maxRun };
  };
  const out = { w: w, h: h, boxes: [], overall: stats(0, 0, w, h).changed };
  for (const bx of (args.boxes || [])) out.boxes.push(stats(bx.x, bx.y, bx.w, bx.h));
  if (args.control) out.control = stats(args.control.x, args.control.y, args.control.w, args.control.h).changed;
  return out;
}
"""

FACE_BOXES = [{"x": 90, "y": 150, "w": 210, "h": 246}, {"x": 520, "y": 90, "w": 300, "h": 351}]
CONTROL = {"x": 6, "y": 6, "w": 40, "h": 40}

# 광고·스팸 규칙 표 (페이지 밖에서도 같은 기준을 확인한다)
SPAM_MATRIX = [
    ("축구 토토 적중률 100% 카지노 사이트", True),
    ("바카라 먹튀 없는 안전한 곳", True),
    ("무직자 대출 · 당일 대출 상담", True),
    ("관심 있으신 분은 오픈채팅으로 문의", True),
    ("자세한 건 텔레그램 채널 보세요", True),
    ("가입은 https://t.me/joinchat/abc123", True),
    ("자료 링크 https://bit.ly/3xYzAbC", True),
    ("링크 https://a-example.com/x https://b-example.com/y https://c-example.com/z", True),
    ("수익 보장 리딩방 초대합니다", True),
    ("ㅋㅋㅋㅋㅋㅋㅋㅋㅋㅋㅋㅋㅋㅋ", True),
    # 정상 HSE 글 — 막히면 안 된다
    ("화관법 정기검사 준비하면서 법령 https://www.law.go.kr/lsInfoP.do?lsiSeq=12345 확인했습니다", False),
    ("법령 https://www.law.go.kr 와 KOSHA 자료 https://www.kosha.or.kr 자료를 비교했습니다", False),
    ("성인 남성 3명이 도장 작업에 투입되었습니다. 작업 전 위험성평가를 실시했습니다.", False),
    ("오늘 도박중독 예방 교육을 전 직원 대상으로 실시했습니다.", False),
    ("사내 게시판은 https://khsehub.com 에서 확인하실 수 있습니다.", False),
]


def main():
    srv = start_server()
    result = {"checks": [], "uploads": [], "writes": []}

    def chk(name, ok, detail=''):
        result['checks'].append({"name": name, "ok": bool(ok), "detail": detail if isinstance(detail, (str, int, float, bool)) else json.dumps(detail, ensure_ascii=False)[:400]})
        print(('PASS ' if ok else 'FAIL ') + name + ((' — ' + str(detail)[:220]) if detail != '' else ''))

    def new_ctx(browser, w, h, mobile):
        ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=1,
                                  is_mobile=mobile, has_touch=mobile, locale='ko-KR', timezone_id='Asia/Seoul')
        page = ctx.new_page()
        errors = []
        def on_console(m):
            if m.type != 'error':
                return
            txt = m.text if isinstance(m.text, str) else m.text()
            if any(k in txt for k in ('favicon', 'Failed to load resource', 'net::ERR',
                                      'ERR_BLOCKED', 'ERR_FAILED', 'ERR_ABORTED')):
                return
            errors.append(txt)
        page.on('console', on_console)
        page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
        page.route('**/brvimcswnwizbmipukpe.supabase.co/**', stub)
        page.route('**/api/live-news*', stub)
        return ctx, page, errors

    def login(page):
        page.goto(f'http://127.0.0.1:{PORT}/index.html#board', wait_until='domcontentloaded')
        page.evaluate("""(s) => localStorage.setItem('sb-brvimcswnwizbmipukpe-auth-token', JSON.stringify(s))""", SESSION)
        page.reload(wait_until='domcontentloaded')
        page.wait_for_selector('#boardList button', timeout=20000)
        page.wait_for_timeout(1500)

    def open_write(page, cat='qna'):
        page.evaluate("(c) => HB.openWrite(c)", cat)
        page.wait_for_selector('#writeModal:not(.hidden)', timeout=8000)
        page.wait_for_timeout(400)

    def pick(page, buffer, name='scene.jpg'):
        page.set_input_files('#wImages', files=[{"name": name, "mimeType": "image/jpeg", "buffer": buffer}])

    def wait_card(page, n=1, timeout=90000):
        page.wait_for_function("(n) => document.querySelectorAll('#wImagePreview .bd-pcard').length >= n",
                               arg=n, timeout=timeout)

    def pcard_src(page, i=0):
        return page.evaluate("(i) => document.querySelectorAll('#wImagePreview .bd-pcard img')[i].src", i)

    def pixel_stats(page, orig, sent):
        return page.evaluate('(' + PIXEL_STATS + ')(' + json.dumps({"orig": orig, "sent": sent,
                                                                   "boxes": FACE_BOXES, "control": CONTROL}) + ')')

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--font-render-hinting=none'])

        # ------------------------------------------------ PC 1440×900
        ctx, page, errors = new_ctx(browser, 1440, 900, False)
        login(page)
        open_write(page, 'qna')

        scene = page.evaluate(DRAW_SCENE)
        scene_bytes = base64.b64decode(scene.split(',')[1])
        chk('PC: 회원 로그인 후 사진 선택 활성', not page.locator('#wImages').is_disabled())
        chk('PC: 사진 가림 안내 문구 표시', page.locator('#wBlurNote').is_visible(),
            page.locator('#wBlurNote').inner_text()[:60])

        pick(page, scene_bytes)
        wait_card(page, 1)
        page.wait_for_timeout(600)
        first = page.evaluate("""() => {
            const c = document.querySelector('#wImagePreview .bd-pcard');
            return { tag: c.querySelector('.bd-ptag').textContent, edit: !!c.querySelector('.bd-pedit'),
                     bar: (document.querySelector('.bd-attachbar') || {}).textContent || '' };
        }""")
        chk('PC: 사진을 고르면 자동 얼굴 가림 카드가 뜬다', '자동 가림' in first['tag'], first['tag'])
        chk('PC: 카드에 「가림 편집」 버튼', first['edit'])
        chk('PC: 「가린 사진 N장 첨부」 확인 줄', '가린 사진' in first['bar'], first['bar'].strip()[:80])
        chk('PC: 자동 가림 단계에서 아직 업로드 0건', len(UPLOADS) == 0, len(UPLOADS))
        page.screenshot(path=os.path.join(SHOTS, 'pc-01-auto-blur-preview.png'))

        pending_src = pcard_src(page)
        stats = pixel_stats(page, scene, pending_src)
        chk('PC: 두 사람 얼굴 모두 가려짐(픽셀 변화 + 모자이크 블록)',\
            all(b['changed'] >= 0.12 and b['maxRun'] >= 6 for b in stats['boxes']), stats)
        chk('PC: 배경은 그대로 — 과잉 가림 아님', stats['control'] <= 0.06, stats['control'])
        chk('PC: 모자이크 블록 흔적(같은 색 6px 이상 이어짐)',
            all(b['maxRun'] >= 6 for b in stats['boxes']), [b['maxRun'] for b in stats['boxes']])
        # ------------------------------------------------ 가린 사진만 업로드
        page.click('.bd-attachbar .bd-btn')
        page.wait_for_function("() => /\\d+\\/5장 첨부됨/.test(document.getElementById('wImageStatus').textContent)",
                               timeout=20000)
        chk('PC: 「가린 사진 첨부」로 Storage 업로드 1건', len(UPLOADS) == 1, [u['url'] for u in UPLOADS])
        pending_bytes = base64.b64decode(pending_src.split(',')[1])
        up = UPLOADS[0]['bytes'] if UPLOADS else b''
        chk('PC: 올라간 바이트 = 가림을 마친 캔버스 그대로(원본 아님)',
            hashlib.sha256(up).hexdigest() == hashlib.sha256(pending_bytes).hexdigest(),
            f'upload {len(up)}B / pending {len(pending_bytes)}B')
        chk('PC: 올라간 이미지가 원본 파일과 다른 바이트', hashlib.sha256(up).hexdigest() != hashlib.sha256(scene_bytes).hexdigest())
        chk('PC: 카드가 첨부된 사진으로 바뀜', page.locator('#wImagePreview img').count() == 1
            and page.evaluate("() => /^https?:/.test(document.querySelector('#wImagePreview img').src)"))
        page.screenshot(path=os.path.join(SHOTS, 'pc-02-attached.png'))

        # ------------------------------------------------ 수동 가림(네모·브러시)
        pick(page, scene_bytes, 'scene2.jpg')
        wait_card(page, 1)
        page.wait_for_timeout(500)
        page.click('#wImagePreview .bd-pedit')
        page.wait_for_selector('#jredModal.on', timeout=10000)
        page.wait_for_timeout(600)
        ed = page.evaluate("""() => ({
            tone: document.getElementById('jredModal').classList.contains('bd-tone'),
            brush: (document.querySelector('[data-jred-tool="brush"]') || {}).textContent || '',
            rect: (document.querySelector('[data-jred-tool="rect"]') || {}).textContent || '',
            erase: (document.querySelector('[data-jred-tool="erase"]') || {}).textContent || '',
            reset: (document.querySelector('[data-jred-act="reset"]') || {}).textContent || '',
            save: (document.getElementById('jredSave') || {}).textContent || ''
        })""")
        chk('PC: 편집기에 브러시·네모·지우개·초기화가 모두 있다',
            all(k in (ed['brush'] + ed['rect'] + ed['erase'] + ed['reset']) for k in ('문지르기', '네모', '지우개', '초기화')), ed)
        chk('PC: 편집기 버튼에 이모지 없음(게시판 규칙)', not any(emoji_like(c) for c in (ed['brush'] + ed['rect'] + ed['erase'] + ed['reset'] + ed['save'])), ed)
        chk('PC: 게시판 톤(bd-tone)으로 열림', ed['tone'])
        page.screenshot(path=os.path.join(SHOTS, 'pc-03-editor.png'))

        before_edit = pcard_src(page)
        canvas_box = page.locator('#jredCanvas').bounding_box()
        page.click('[data-jred-tool="rect"]')
        page.mouse.move(canvas_box['x'] + canvas_box['width'] * 0.06, canvas_box['y'] + canvas_box['height'] * 0.06)
        page.mouse.down()
        page.mouse.move(canvas_box['x'] + canvas_box['width'] * 0.30, canvas_box['y'] + canvas_box['height'] * 0.16, steps=10)
        page.mouse.up()
        page.wait_for_timeout(300)
        info = page.locator('#jredInfo').inner_text()
        chk('PC: 네모로 가리면 저장 전 상태 표시', '저장 전' in info, info[:80])
        page.click('[data-jred-tool="brush"]')
        page.mouse.move(canvas_box['x'] + canvas_box['width'] * 0.55, canvas_box['y'] + canvas_box['height'] * 0.88)
        page.mouse.down()
        page.mouse.move(canvas_box['x'] + canvas_box['width'] * 0.85, canvas_box['y'] + canvas_box['height'] * 0.92, steps=12)
        page.mouse.up()
        page.click('#jredSave')
        page.wait_for_selector('#jredModal', state='hidden', timeout=8000)
        page.wait_for_timeout(400)
        after_edit = pcard_src(page)
        tag2 = page.locator('#wImagePreview .bd-ptag').first.inner_text()
        chk('PC: 저장하면 미리보기가 손본 가림으로 바뀐다', after_edit != before_edit)
        chk('PC: 카드 배지에 「손봄」 표시', '손봄' in tag2, tag2)
        page.screenshot(path=os.path.join(SHOTS, 'pc-04-manual-edit-saved.png'))

        page.click('.bd-attachbar .bd-btn')
        page.wait_for_function("() => /2\\/5장 첨부됨/.test(document.getElementById('wImageStatus').textContent)",
                               timeout=20000)
        chk('PC: 손본 가림도 2번째 업로드로 올라감', len(UPLOADS) == 2, len(UPLOADS))
        if len(UPLOADS) == 2:
            edited_bytes = base64.b64decode(after_edit.split(',')[1])
            chk('PC: 2번째 업로드 = 손본 픽셀 그대로',
                hashlib.sha256(UPLOADS[1]['bytes']).hexdigest() == hashlib.sha256(edited_bytes).hexdigest())

        # ------------------------------------------------ 광고·스팸 차단
        writes_before = len(WRITES)
        if not page.input_value('#wName'):
            page.fill('#wName', '안전관리자')
        page.fill('#wTitle', '축구 토토 적중률 100% 카지노 사이트')
        page.fill('#wContent', '자세한 건 텔레그램 문의 주세요 https://bit.ly/3xYzAbC')
        page.click('#wSubmit')
        page.wait_for_timeout(600)
        spam_note = page.locator('#wSpamNote')
        chk('PC: 스팸 글 등록 차단 — 안내 문구 표시', spam_note.is_visible()
            and '광고성·홍보성 문구나 링크가 포함된 글은 등록할 수 없습니다' in spam_note.inner_text(),
            spam_note.inner_text()[:120] if spam_note.is_visible() else '표시 안 됨')
        chk('PC: 차단 시 서버로 등록 요청 0건', len(WRITES) == writes_before, WRITES[writes_before:])
        chk('PC: 글쓰기 모달이 그대로 열려 있다(입력 보존)', page.locator('#writeModal').is_visible())
        page.screenshot(path=os.path.join(SHOTS, 'pc-05-spam-blocked.png'))

        page.fill('#wTitle', '화관법 취급시설 정기검사 준비 — 현장에서 놓치기 쉬운 항목')
        page.fill('#wContent', '다음 달 정기검사를 앞두고 법령 https://www.law.go.kr/lsInfoP.do?lsiSeq=12345 과 '
                               'KOSHA 자료 https://www.kosha.or.kr 자료를 함께 확인했습니다. 현장 확인 전 점검표를 공유합니다.')
        page.click('#wSubmit')
        page.wait_for_timeout(900)
        chk('PC: 정상 HSE 글은 통과(안내 문구 닫힘)', not page.locator('#wSpamNote').is_visible())
        chk('PC: 정상 글은 실제로 등록 요청됨', len(WRITES) > writes_before, WRITES[writes_before:])
        page.evaluate("() => { if (document.getElementById('writeModal').classList.contains('hidden') === false) HB.closeWrite(); }")

        # 규칙 표(단위) — 페이지 안 함수로 같은 기준 확인
        matrix = page.evaluate("""(rows) => rows.map(([text]) => {
            const r = HB.checkSpam(text, '');
            return r ? r.id : null;
        })""", [[t] for t, _ in SPAM_MATRIX])
        bad = [{'text': SPAM_MATRIX[i][0], 'expect_blocked': SPAM_MATRIX[i][1], 'got': matrix[i]}
               for i in range(len(SPAM_MATRIX)) if bool(matrix[i]) != SPAM_MATRIX[i][1]]
        chk('PC: 스팸 규칙 표 15건 모두 기대대로', not bad, bad)

        # ------------------------------------------------ 댓글 스팸
        w0 = len(WRITES)
        page.locator('#boardList button').nth(0).click()
        page.wait_for_selector('#boardDetailModal:not(.hidden)', timeout=10000)
        page.wait_for_timeout(700)
        if page.locator('#bcContent').count():
            if page.locator('#bcName').count() and not page.input_value('#bcName'):
                page.fill('#bcName', '안전관리자')
            page.fill('#bcContent', '카지노 사이트 추천합니다 텔레그램 문의')
            page.click('#bcSubmit')
            page.wait_for_timeout(600)
            cnote = page.locator('#bcSpamNote')
            chk('PC: 댓글도 스팸 차단 + 안내', cnote.count() > 0 and cnote.is_visible()
                and '등록할 수 없습니다' in cnote.inner_text(), cnote.inner_text()[:80] if cnote.count() else '칸 없음')
            chk('PC: 차단된 댓글은 서버 요청 0건', len(WRITES) == w0, WRITES[w0:])
            page.screenshot(path=os.path.join(SHOTS, 'pc-06-comment-blocked.png'))
            page.fill('#bcContent', '확인했습니다. 정기검사 점검표 공유 감사합니다.')
            page.click('#bcSubmit')
            page.wait_for_timeout(900)
            chk('PC: 정상 댓글은 통과', len(WRITES) > w0, WRITES[w0:])
        else:
            chk('PC: 댓글 입력칸 확인', False, 'bcContent 없음')
        page.screenshot(path=os.path.join(SHOTS, 'pc-07-comment-ok.png'))
        page.evaluate("() => HB.closeDetail()")
        page.wait_for_timeout(300)

        # ------------------------------------------------ 게스트 사진 잠금(기존 보안 유지)
        guest = browser.new_context(viewport={"width": 1440, "height": 900}, locale='ko-KR')
        gp = guest.new_page()
        gp.route('**/brvimcswnwizbmipukpe.supabase.co/**', stub)
        gp.route('**/api/live-news*', stub)
        gp.goto(f'http://127.0.0.1:{PORT}/index.html#board', wait_until='domcontentloaded')
        gp.wait_for_selector('#boardList button', timeout=20000)
        gp.evaluate("() => HB.openWrite('free')")
        gp.wait_for_timeout(500)
        chk('게스트: 사진 선택 잠김(기존 보안 유지)', gp.locator('#wImages').is_disabled())
        chk('게스트: 사진 잠금 사유 안내', gp.locator('#wImageHint').is_visible())
        chk('게스트: 가림 안내는 숨김', not gp.locator('#wBlurNote').is_visible())
        guest.close()


        # ------------------------------- JSA 에서 「사람 자동 가리기」를 꺼 둔 브라우저
        # 게시판 사진 첨부는 화면 설정과 무관하게 항상 사람을 찾아 가린다(설정 공유로 인한 구멍 방지).
        ctx_off, page_off, errors_off = new_ctx(browser, 1440, 900, False)
        page_off.add_init_script("localStorage.setItem('hse.jsa.redact.v1', JSON.stringify({person:false}))")
        login(page_off)
        open_write(page_off, 'qna')
        chk('설정OFF: JSA 「사람 자동 가리기」가 꺼진 상태',
            page_off.evaluate("() => !!window.JSARedact && JSARedact.isPersonOn() === false"))
        pick(page_off, base64.b64decode(page_off.evaluate(DRAW_SCENE).split(',')[1]), 'scene-off.jpg')
        wait_card(page_off, 1)
        page_off.wait_for_timeout(600)
        off_tag = page_off.locator('#wImagePreview .bd-ptag').first.inner_text()
        chk('설정OFF: 그래도 얼굴을 자동으로 가린다', '자동 가림' in off_tag and '0곳' not in off_tag, off_tag)
        up_before_off = len(UPLOADS)
        page_off.click('.bd-attachbar .bd-btn')
        page_off.wait_for_function("() => /1\\/5장 첨부됨/.test(document.getElementById('wImageStatus').textContent)",
                                   timeout=20000)
        chk('설정OFF: 가린 사진 첨부까지 동작', len(UPLOADS) == up_before_off + 1, len(UPLOADS))
        chk('설정OFF: 콘솔 오류 0건', not errors_off, errors_off[:4])
        ctx_off.close()

        chk('PC: 콘솔 오류 0건', not errors, errors[:4])
        overflow = page.evaluate("() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth)")
        chk('PC: 가로 넘침 0px', overflow == 0, overflow)
        ctx.close()

        # ------------------------------------------------ fail-closed 회귀 (P0)
        # 자동 가림이 오류·미검증·예외로 끝나면: 거짓 성공 토스트 금지 · 「자동 가림 실패」 표시 ·
        # 업로드/글 등록 차단(Storage 0건) · 「다시 가림」 성공 뒤에만 업로드 · 삭제(제외) 가능.
        ctxf, pagef, errorsf = new_ctx(browser, 1440, 900, False)
        login(pagef)
        open_write(pagef, 'qna')
        scene_f = pagef.evaluate(DRAW_SCENE)
        scene_f_bytes = base64.b64decode(scene_f.split(',')[1])

        # 응답 계약 검사(HB.checkMaskResult)용 정상 완료 응답 기본형 — JSARedact.autoMaskCanvas() 실제 반환 구조
        # (index.html 은 글자 판독 스크립트가 없어 기본 textError='text_off', unverified=true)
        pagef.evaluate("""() => {
            window.__maskRes = (over) => Object.assign({
                count: 0, regions: [], engine: 'yunet-worker', ms: 1, error: '',
                faces: 0, text: 0, kept: [], keptCount: 0, textEngine: 'none', textError: 'text_off',
                unverified: true, textUnverified: false
            }, over || {});
        }""")

        # (1) 얼굴 감지 오류 — 엔진 사용 불가(error)를 돌려주는 경우
        pagef.evaluate("""() => {
            window.__origAutoMask = JSARedact.autoMaskCanvas;
            JSARedact.autoMaskCanvas = async () => window.__maskRes({ error: 'face_unavailable', engine: 'none' });
        }""")
        up0 = len(UPLOADS)
        pick(pagef, scene_f_bytes, 'fail-engine.jpg')
        wait_card(pagef, 1)
        pagef.wait_for_timeout(500)
        f1 = pagef.evaluate("""() => {
            const c = document.querySelector('#wImagePreview .bd-pcard');
            const bar = document.querySelector('.bd-attachbar');
            const tag = c.querySelector('.bd-ptag');
            return {
              tag: (tag || {}).textContent || '',
              tagFail: !!(tag && tag.classList.contains('is-fail')),
              cardFail: c.classList.contains('is-fail'),
              edit: ((c.querySelector('.bd-pedit') || {}).textContent || '').trim(),
              bar: bar ? bar.textContent : '',
              attachBtn: !!(bar && bar.querySelector('.bd-btn')),
              toast: (document.getElementById('toastContainer') || {}).textContent || '',
              status: (document.getElementById('wImageStatus') || {}).textContent || ''
            };
        }""")
        chk('FAIL-1: 자동 가림 오류 카드는 「자동 가림 실패」 배지',
            '자동 가림 실패' in f1['tag'] and f1['tagFail'] and f1['cardFail'], f1['tag'])
        chk('FAIL-1: 거짓 성공 토스트 없음 — 실패 안내만',
            ('실패' in f1['toast']) and ('가렸습니다' not in f1['toast']), f1['toast'][:180])
        chk('FAIL-1: 실패 카드에는 「다시 가림」만 있고 「가림 편집」 없음',
            f1['edit'] == '다시 가림', f1['edit'])
        chk('FAIL-1: 첨부 버튼 없음 + 실패 사유·재시도/삭제 안내',
            (not f1['attachBtn']) and '첨부할 수 없습니다' in f1['bar'] and '다시 가림' in f1['bar'],
            f1['bar'].strip()[:180])
        chk('FAIL-1: 상태 줄에도 자동 가림 실패 표시', '자동 가림 실패' in f1['status'], f1['status'])
        pagef.evaluate("() => HB.attachPhotos()")
        pagef.wait_for_timeout(700)
        chk('FAIL-1: HB.attachPhotos() 직접 호출도 업로드 0건(fail-closed)', len(UPLOADS) == up0, len(UPLOADS) - up0)
        wr0 = len(WRITES)
        if not pagef.input_value('#wName'):
            pagef.fill('#wName', '안전관리자')
        pagef.fill('#wTitle', '자동 가림 실패 사진이 남아 있는 글')
        pagef.fill('#wContent', '현장 점검 중 촬영한 사진을 첨부하려 했습니다.')
        pagef.click('#wSubmit')
        pagef.wait_for_timeout(600)
        chk('FAIL-1: 실패 사진이 남으면 글 등록 차단(서버 요청 0건)', len(WRITES) == wr0, WRITES[wr0:])
        pagef.screenshot(path=os.path.join(SHOTS, 'pc-08-mask-fail-blocked.png'))

        # 「다시 가림」도 예외로 실패하면 실패 상태 유지
        pagef.evaluate("() => { JSARedact.autoMaskCanvas = async () => { throw new Error('mask boom'); }; }")
        pagef.click('#wImagePreview .bd-pedit')
        pagef.wait_for_function("() => /다시 실패/.test(document.getElementById('toastContainer').textContent)", timeout=15000)
        pagef.wait_for_timeout(300)
        f2 = pagef.evaluate("""() => {
            const c = document.querySelector('#wImagePreview .bd-pcard');
            const bar = document.querySelector('.bd-attachbar');
            return { tag: c.querySelector('.bd-ptag').textContent,
                     toast: document.getElementById('toastContainer').textContent || '',
                     btn: !!(bar && bar.querySelector('.bd-btn')) };
        }""")
        chk('FAIL-2: 예외가 나도 성공 토스트 없이 실패 유지',
            '자동 가림 실패' in f2['tag'] and '다시 실패' in f2['toast'] and not f2['btn'], f2['tag'])
        pagef.evaluate("() => HB.attachPhotos()")
        pagef.wait_for_timeout(500)
        chk('FAIL-2: 예외 후에도 업로드 0건', len(UPLOADS) == up0, len(UPLOADS) - up0)

        # 정상 엔진 복구 → 「다시 가림」 성공해야만 첨부 대상에 들어온다
        pagef.evaluate("() => { JSARedact.autoMaskCanvas = window.__origAutoMask; }")
        pagef.click('#wImagePreview .bd-pedit')
        pagef.wait_for_function("() => !/자동 가림 실패/.test(document.querySelector('#wImagePreview .bd-ptag').textContent)",
                                timeout=60000)
        pagef.wait_for_timeout(500)
        f3 = pagef.evaluate("""() => {
            const c = document.querySelector('#wImagePreview .bd-pcard');
            const bar = document.querySelector('.bd-attachbar');
            return { tag: c.querySelector('.bd-ptag').textContent,
                     edit: (c.querySelector('.bd-pedit') || {}).textContent || '',
                     bar: bar ? bar.textContent : '', attachBtn: !!(bar && bar.querySelector('.bd-btn')) };
        }""")
        chk('FAIL-3: 「다시 가림」 성공 → 자동 가림 카드·「가림 편집」 복귀',
            '자동 가림' in f3['tag'] and '실패' not in f3['tag'] and f3['edit'].strip() == '가림 편집', f3['tag'])
        chk('FAIL-3: 성공 뒤에야 「가린 사진 1장 첨부」 버튼 표시',
            f3['attachBtn'] and '가린 사진' in f3['bar'], f3['bar'].strip()[:140])
        retry_src = pcard_src(pagef)
        rstats = pixel_stats(pagef, scene_f, retry_src)
        chk('FAIL-3: 재시도로 두 얼굴 실제 가려짐', all(b['changed'] >= 0.12 for b in rstats['boxes']), rstats)
        pagef.click('.bd-attachbar .bd-btn')
        pagef.wait_for_function("() => /\\d+\\/5장 첨부됨/.test(document.getElementById('wImageStatus').textContent)", timeout=20000)
        chk('FAIL-3: 재시도 성공 사진은 업로드 1건', len(UPLOADS) == up0 + 1, len(UPLOADS) - up0)

        # (2) 섞어 고르기 — 실패 1장 + 성공 1장이면 성공한 1장만 올라가고 실패 사진은 남는다
        pagef.evaluate("""() => {
            const real = window.__origAutoMask;
            let n = 0;
            JSARedact.autoMaskCanvas = async (cv, opts) => {
                n++;
                if (n === 1) return window.__maskRes({ error: 'face_unavailable', engine: 'none' });
                return real.call(JSARedact, cv, opts);
            };
        }""")
        pagef.set_input_files('#wImages', files=[
            {"name": 'mix-fail.jpg', "mimeType": "image/jpeg", "buffer": scene_f_bytes},
            {"name": 'mix-ok.jpg', "mimeType": "image/jpeg", "buffer": scene_f_bytes},
        ])
        pagef.wait_for_function("() => document.querySelectorAll('#wImagePreview .bd-pcard').length >= 2", timeout=90000)
        pagef.wait_for_timeout(600)
        up1 = len(UPLOADS)
        mx = pagef.evaluate("""() => {
            const bar = document.querySelector('.bd-attachbar');
            return { cards: document.querySelectorAll('#wImagePreview .bd-pcard').length,
                     failCards: document.querySelectorAll('#wImagePreview .bd-pcard.is-fail').length,
                     bar: bar ? bar.textContent : '', attachBtn: !!(bar && bar.querySelector('.bd-btn')) };
        }""")
        chk('MIX: 실패 1장 + 정상 1장 카드', mx['cards'] == 2 and mx['failCards'] == 1, mx)
        chk('MIX: 실패 안내와 「가린 사진 1장 첨부」 버튼 공존',
            mx['attachBtn'] and '자동 가림 실패 1장' in mx['bar'] and '가린 사진 1장' in mx['bar'], mx['bar'].strip()[:180])
        pagef.click('.bd-attachbar .bd-btn')
        pagef.wait_for_timeout(1200)
        chk('MIX: 성공한 1장만 업로드(실패 사진은 Storage 0건)', len(UPLOADS) == up1 + 1, len(UPLOADS) - up1)
        mx2 = pagef.evaluate("""() => ({
            failCards: document.querySelectorAll('#wImagePreview .bd-pcard.is-fail').length,
            status: (document.getElementById('wImageStatus') || {}).textContent || '',
            btn: !!(document.querySelector('.bd-attachbar') && document.querySelector('.bd-attachbar .bd-btn'))
        })""")
        chk('MIX: 실패 사진은 확인 대기로 남고 첨부 버튼 사라짐',
            mx2['failCards'] == 1 and '자동 가림 실패 1장' in mx2['status'] and not mx2['btn'], mx2)
        pagef.click('#wImagePreview .bd-pcard.is-fail .bd-pdel')
        pagef.wait_for_timeout(400)
        mx3 = pagef.evaluate("""() => ({
            cards: document.querySelectorAll('#wImagePreview .bd-pcard').length,
            bar: !!document.querySelector('.bd-attachbar'),
            status: (document.getElementById('wImageStatus') || {}).textContent || ''
        })""")
        chk('MIX: 실패 사진 삭제로 제외 → 남은 확인 대기 0',
            mx3['cards'] == 0 and not mx3['bar'] and '첨부됨' in mx3['status'], mx3)

        # (3) 미검증(글자 판독 오류) 결과도 실패로 막고 삭제(제외) 가능
        pagef.evaluate("""() => {
            JSARedact.autoMaskCanvas = async () => window.__maskRes({ count: 1, faces: 1,
                regions: [{x:10,y:10,w:40,h:40,kind:'face'}], textEngine: 'detect',
                textError: 'ocr_task_timeout', textUnverified: true, unverified: true });
        }""")
        up2 = len(UPLOADS)
        pagef.evaluate("() => { const t = document.getElementById('toastContainer'); if (t) t.innerHTML = ''; }")
        pick(pagef, scene_f_bytes, 'fail-unverified.jpg')
        wait_card(pagef, 1)
        pagef.wait_for_timeout(500)
        f4 = pagef.evaluate("""() => {
            const c = document.querySelector('#wImagePreview .bd-pcard');
            const bar = document.querySelector('.bd-attachbar');
            return { tag: c.querySelector('.bd-ptag').textContent, bar: bar ? bar.textContent : '',
                     btn: !!(bar && bar.querySelector('.bd-btn')),
                     toast: document.getElementById('toastContainer').textContent || '' };
        }""")
        chk('FAIL-4: 미검증(부분 실패) 결과도 「자동 가림 실패」로 차단',
            '자동 가림 실패' in f4['tag'] and (not f4['btn']) and '첨부할 수 없습니다' in f4['bar'], f4['tag'])
        chk('FAIL-4: 미검증에도 성공 토스트 없음 — 실패 안내만',
            ('가렸습니다' not in f4['toast']) and ('실패' in f4['toast']), f4['toast'][:180])
        pagef.evaluate("() => HB.attachPhotos()")
        pagef.wait_for_timeout(600)
        chk('FAIL-4: 미검증 사진 업로드 0건', len(UPLOADS) == up2, len(UPLOADS) - up2)
        pagef.click('#wImagePreview .bd-pcard .bd-pdel')
        pagef.wait_for_timeout(400)
        chk('FAIL-4: 실패 사진 삭제로 제외 후 확인 대기 0',
            pagef.locator('#wImagePreview .bd-pcard').count() == 0)

        # (4) 정상 감지 0곳(사람 없음)은 실패가 아니다 — 그대로 첨부 가능
        pagef.evaluate("() => { JSARedact.autoMaskCanvas = window.__origAutoMask; }")
        blank = pagef.evaluate("""() => {
            const c = document.createElement('canvas'); c.width = 500; c.height = 360;
            const g = c.getContext('2d'); g.fillStyle = '#6b7280'; g.fillRect(0, 0, 500, 360);
            return c.toDataURL('image/jpeg', 0.9);
        }""")
        up3 = len(UPLOADS)
        pick(pagef, base64.b64decode(blank.split(',')[1]), 'no-face.jpg')
        wait_card(pagef, 1)
        pagef.wait_for_timeout(500)
        nf = pagef.evaluate("""() => {
            const c = document.querySelector('#wImagePreview .bd-pcard');
            const bar = document.querySelector('.bd-attachbar');
            return { tag: c.querySelector('.bd-ptag').textContent, fail: c.classList.contains('is-fail'),
                     btn: !!(bar && bar.querySelector('.bd-btn')), bar: bar ? bar.textContent : '' };
        }""")
        chk('ZERO: 정상 감지 0곳은 실패가 아님(자동 감지 0곳 + 첨부 버튼)',
            '자동 감지 0곳' in nf['tag'] and not nf['fail'] and nf['btn'], nf['tag'])
        pagef.click('.bd-attachbar .bd-btn')
        pagef.wait_for_timeout(1200)
        chk('ZERO: 0곳 감지 사진도 정상 첨부', len(UPLOADS) == up3 + 1, len(UPLOADS) - up3)
        chk('FAIL-CLOSED: 콘솔 오류 0건', not errorsf, errorsf[:4])

        # ------------------------------------------------ 응답 완료 계약 단위 검사 (HB.checkMaskResult)
        # 불완전·누락·미지 응답 / verified 게이트 / 의도된 OCR-off vs 실제 OCR 실패·미검증
        cv = pagef.evaluate("""() => {
            const ok = (over) => window.__maskRes(over);
            const face = { x: 10, y: 10, w: 40, h: 40, kind: 'face' };
            const C = (res) => HB.checkMaskResult(res);
            return {
                nullRes: C(null), undefRes: C(undefined), arrayRes: C([]), stringRes: C('ok'),
                emptyRes: C({}),
                incomplete: C({ count: 0, regions: [], engine: 'yunet-worker', error: '' }),
                missingRegions: C((() => { const r = ok({}); delete r.regions; return r; })()),
                countMismatch: C(ok({ count: 2, faces: 1, regions: [face] })),
                facesMismatch: C(ok({ count: 0, faces: 1, regions: [] })),
                badRegion: C(ok({ count: 1, faces: 1, regions: [{ x: NaN, y: 0, w: 10, h: 10, kind: 'face' }] })),
                unknownEngine: C(ok({ engine: 'mystery-engine' })),
                noneEngine: C(ok({ engine: 'none' })),
                offEngine: C(ok({ engine: 'off' })),
                offError: C(ok({ engine: 'off', error: 'face_unavailable' })),
                faceErr: C(ok({ error: 'face_unavailable', engine: 'none' })),
                ocrFail: C(ok({ count: 1, faces: 1, regions: [face], textEngine: 'detect',
                    textError: 'ocr_task_timeout', textUnverified: true, unverified: true })),
                ocrUnverified: C(ok({ textError: '', textEngine: 'detect', textUnverified: true, unverified: true })),
                unknownUnverified: C(ok({ textError: '', textEngine: 'detect', textUnverified: false, unverified: true })),
                textNoneUnknown: C(ok({ textError: '', textEngine: 'none', textUnverified: false, unverified: false })),
                ocrOffCode: C(ok({ textError: 'text_off' })),
                ocrOffCode2: C(ok({ textError: 'ocr_off', textEngine: 'detect', unverified: false })),
                textSkipped: C(ok({ textError: '', textEngine: '', unverified: false, textUnverified: false })),
                ocrDone: C(ok({ count: 1, faces: 1, regions: [face], textError: '', textEngine: 'detect',
                    unverified: false, textUnverified: false })),
                zeroOk: C(ok()),
                twoOk: C(ok({ count: 2, faces: 2, regions: [face, Object.assign({}, face, { x: 80 })] }))
            };
        }""")
        chk('CONTRACT: 응답 없음·비객체·빈 객체는 미검증(fail-closed)',
            all(not cv[k]['verified'] for k in ('nullRes', 'undefRes', 'arrayRes', 'stringRes', 'emptyRes'))
            and bool(cv['nullRes']['fail']), [cv[k]['verified'] for k in ('nullRes', 'emptyRes')])
        chk('CONTRACT: 스키마 불완전(필드·regions 누락) 응답은 실패',
            (not cv['incomplete']['verified']) and (not cv['missingRegions']['verified'])
            and '완전하지' in cv['incomplete']['fail'], cv['incomplete']['fail'])
        chk('CONTRACT: count/regions/faces 불일치·잘못된 좌표는 실패',
            all(not cv[k]['verified'] for k in ('countMismatch', 'facesMismatch', 'badRegion')),
            [cv[k]['fail'] for k in ('countMismatch', 'facesMismatch', 'badRegion')])
        chk('CONTRACT: 미지·미완료 얼굴 엔진(unknown/none)은 실패',
            (not cv['unknownEngine']['verified']) and (not cv['noneEngine']['verified'])
            and '완료되지 않았' in cv['unknownEngine']['fail'], cv['unknownEngine']['fail'])
        chk('CONTRACT: engine off 는 force 모드(설정 꺼짐)에서 완료로 인정 + engineOff·manualReview 표시',
            cv['offEngine']['verified'] is True and cv['offEngine']['engineOff'] is True
            and cv['offEngine']['zero'] is True and cv['offEngine']['manualReview'] is True,
            cv['offEngine'])
        chk('CONTRACT: engine off 라도 얼굴 감지 오류가 있으면 실패',
            (not cv['offError']['verified']) and '얼굴 감지 엔진' in cv['offError']['fail'], cv['offError']['fail'])
        chk('CONTRACT: 얼굴 감지 오류는 실패',
            (not cv['faceErr']['verified']) and '얼굴 감지 엔진' in cv['faceErr']['fail'], cv['faceErr']['fail'])
        chk('CONTRACT: 실제 OCR 실패·미검증·상태 불명은 실패',
            all(not cv[k]['verified'] for k in ('ocrFail', 'ocrUnverified', 'unknownUnverified', 'textNoneUnknown')),
            [cv[k]['fail'] for k in ('ocrFail', 'ocrUnverified', 'unknownUnverified', 'textNoneUnknown')])
        chk('CONTRACT: 의도된 OCR 꺼짐(text_off/ocr_off/설정 꺼짐)은 통과 + ocrOff 표시',
            all(cv[k]['verified'] is True and cv[k]['ocrOff'] is True for k in ('ocrOffCode', 'ocrOffCode2', 'textSkipped')),
            [cv[k]['ocrOff'] for k in ('ocrOffCode', 'ocrOffCode2', 'textSkipped')])
        chk('CONTRACT: OCR 정상 완료 응답은 통과(ocrOff 아님)',
            cv['ocrDone']['verified'] is True and cv['ocrDone']['ocrOff'] is False
            and cv['ocrDone']['count'] == 1, cv['ocrDone'])
        chk('CONTRACT: 정상 얼굴 0곳도 통과 + zero/manualReview 표시',
            cv['zeroOk']['verified'] is True and cv['zeroOk']['zero'] is True
            and cv['zeroOk']['manualReview'] is True, cv['zeroOk'])
        chk('CONTRACT: 정상 얼굴 2곳 통과 + verified===true·zero 아님',
            cv['twoOk']['verified'] is True and cv['twoOk']['zero'] is False
            and cv['twoOk']['count'] == 2, cv['twoOk'])
        with open(os.path.join(ROOT, 'board.js'), encoding='utf-8') as f:
            board_src = f.read()
        chk('GATE: photoFailed 는 verified !== true 를 요구(fail-closed)',
            'p.verified !== true' in board_src and 'p.verified === false' not in board_src)
        ctxf.close()

        # ------------------------------------------------ UI 회귀: 불완전·누락·미지 응답 + OCR-off vs 실패 + 0곳 안내
        ctxv, pagev, errorsv = new_ctx(browser, 1440, 900, False)
        login(pagev)
        open_write(pagev, 'qna')
        scene_v = pagev.evaluate(DRAW_SCENE)
        scene_v_bytes = base64.b64decode(scene_v.split(',')[1])
        pagev.evaluate("""() => {
            window.__maskRes = (over) => Object.assign({
                count: 0, regions: [], engine: 'yunet-worker', ms: 1, error: '',
                faces: 0, text: 0, kept: [], keptCount: 0, textEngine: 'none', textError: 'text_off',
                unverified: true, textUnverified: false
            }, over || {});
        }""")

        def clear_v_cards():
            for _ in range(8):
                if pagev.locator('#wImagePreview .bd-pcard').count() == 0:
                    break
                pagev.click('#wImagePreview .bd-pcard .bd-pdel')
                pagev.wait_for_timeout(200)

        def clear_toast():
            pagev.evaluate("() => { const t = document.getElementById('toastContainer'); if (t) t.innerHTML = ''; }")

        def v_state():
            return pagev.evaluate("""() => {
                const c = document.querySelector('#wImagePreview .bd-pcard');
                const bar = document.querySelector('.bd-attachbar');
                const tag = c ? c.querySelector('.bd-ptag') : null;
                const note = c ? c.querySelector('.bd-pnote') : null;
                return { tag: (tag || {}).textContent || '', tagFail: !!(tag && tag.classList.contains('is-fail')),
                         cardFail: !!(c && c.classList.contains('is-fail')),
                         note: note ? note.textContent : '',
                         edit: ((c && c.querySelector('.bd-pedit') || {}).textContent || '').trim(),
                         bar: bar ? bar.textContent : '', attachBtn: !!(bar && bar.querySelector('.bd-btn')),
                         toast: (document.getElementById('toastContainer') || {}).textContent || '' };
            }""")

        def pick_bad(mock_js, name):
            clear_toast()
            pagev.evaluate(mock_js)
            pick(pagev, scene_v_bytes, name)
            wait_card(pagev, 1)
            pagev.wait_for_timeout(450)
            return v_state()

        # (a) 불완전 응답 — 필수 필드 누락
        upv0 = len(UPLOADS)
        s = pick_bad("() => { JSARedact.autoMaskCanvas = async () => ({ count: 0, regions: [], engine: 'yunet-worker', error: '' }); }", 'incomplete.jpg')
        chk('CONTRACT-UI: 불완전 응답은 「자동 가림 실패」·성공 토스트 없음·첨부 버튼 없음',
            '자동 가림 실패' in s['tag'] and s['tagFail'] and s['cardFail'] and (not s['attachBtn'])
            and ('가렸습니다' not in s['toast']) and ('실패' in s['toast']), s['tag'] + ' | ' + s['toast'][:120])
        pagev.evaluate("() => HB.attachPhotos()")
        pagev.wait_for_timeout(500)
        chk('CONTRACT-UI: 불완전 응답 사진은 업로드 0건', len(UPLOADS) == upv0, len(UPLOADS) - upv0)
        clear_v_cards()

        # (b) 누락 응답 — null
        s = pick_bad("() => { JSARedact.autoMaskCanvas = async () => null; }", 'missing.jpg')
        chk('CONTRACT-UI: 응답 누락(null)도 실패 표시·첨부 차단',
            '자동 가림 실패' in s['tag'] and (not s['attachBtn']) and '받지 못했습니다' in s['bar'], s['bar'][:160])
        pagev.evaluate("() => HB.attachPhotos()")
        pagev.wait_for_timeout(500)
        chk('CONTRACT-UI: 누락 응답 사진은 업로드 0건', len(UPLOADS) == upv0, len(UPLOADS) - upv0)
        clear_v_cards()

        # (c) 미지 엔진
        s = pick_bad("() => { JSARedact.autoMaskCanvas = async () => window.__maskRes({ engine: 'mystery-engine' }); }", 'unknown.jpg')
        chk('CONTRACT-UI: 미지 엔진 응답은 「자동 가림 실패」로 차단',
            '자동 가림 실패' in s['tag'] and (not s['attachBtn']) and '완료되지 않았' in s['bar'], s['bar'][:160])
        clear_v_cards()

        # (d) engine 'off' + 얼굴 1곳 — 사용자 설정 꺼짐이어도 force 감지 완료이므로 통과(수동 확인 안내 유지)
        s = pick_bad("() => { JSARedact.autoMaskCanvas = async () => window.__maskRes({ engine: 'off', count: 1, faces: 1, regions: [{ x: 10, y: 10, w: 40, h: 40, kind: 'face' }] }); }", 'engine-off.jpg')
        chk('CONTRACT-UI: engine off 여도 force 감지된 1곳은 통과(「자동 가림 1곳」·첨부 버튼·직접 확인 안내)',
            '자동 가림 1곳' in s['tag'] and (not s['cardFail']) and s['attachBtn']
            and '글자·번호판·로고' in s['note'], s['tag'] + ' | ' + s['note'])
        clear_v_cards()

        # (e) 실제 OCR 실패·미검증
        face_js = "{ x: 10, y: 10, w: 40, h: 40, kind: 'face' }"
        s = pick_bad("() => { JSARedact.autoMaskCanvas = async () => window.__maskRes({ count: 1, faces: 1, regions: [" + face_js + "], textEngine: 'detect', textError: 'ocr_task_timeout', textUnverified: true, unverified: true }); }", 'ocr-fail.jpg')
        chk('CONTRACT-UI: 실제 OCR 실패는 성공 토스트 없이 「자동 가림 실패」',
            '자동 가림 실패' in s['tag'] and (not s['attachBtn']) and ('가렸습니다' not in s['toast'])
            and ('글자 판독' in s['bar']), s['bar'][:160])
        pagev.evaluate("() => HB.attachPhotos()")
        pagev.wait_for_timeout(500)
        chk('CONTRACT-UI: OCR 실패 사진은 업로드 0건', len(UPLOADS) == upv0, len(UPLOADS) - upv0)
        clear_v_cards()

        # (f) 의도된 OCR 꺼짐 + 설정 꺼짐(engine off) + 얼굴 0곳 — 통과하되 수동 확인 안내를 UI에 표시하고 첨부 가능
        s = pick_bad("() => { JSARedact.autoMaskCanvas = async () => window.__maskRes({ engine: 'off' }); }", 'zero-off.jpg')
        chk('CONTRACT-UI: 의도된 OCR 꺼짐 + 0곳 감지는 통과(「자동 감지 0곳」·첨부 버튼)',
            '자동 감지 0곳' in s['tag'] and (not s['cardFail']) and s['attachBtn'], s['tag'])
        chk('CONTRACT-UI: 0곳 감지 카드에 글자·번호판·로고 직접 확인 안내 표시',
            ('글자·번호판·로고' in s['note']) and ('직접' in s['note']), s['note'])
        chk('CONTRACT-UI: 첨부 바에도 0곳 수동 확인 + 자동 가림은 얼굴만 대상 안내',
            '자동 감지 0곳' in s['bar'] and '직접' in s['bar'] and '얼굴만' in s['bar'], s['bar'][:200])
        chk('CONTRACT-UI: 0곳 성공 토스트에도 직접 확인 안내',
            ('0곳' in s['toast']) and ('직접 확인' in s['toast']) and ('글자·번호판·로고' in s['toast']), s['toast'][:180])
        pagev.click('.bd-attachbar .bd-btn')
        pagev.wait_for_function("() => /\\d+\\/5장 첨부됨/.test(document.getElementById('wImageStatus').textContent)", timeout=20000)
        chk('CONTRACT-UI: 의도된 OCR 꺼짐 0곳 사진은 정상 첨부 1건', len(UPLOADS) == upv0 + 1, len(UPLOADS) - upv0)

        # (g) OCR 정상 완료 + 얼굴 1곳 — 통과(ocrOff 아님) + 카드 수동 확인 안내
        clear_toast()
        pagev.evaluate("() => { JSARedact.autoMaskCanvas = async () => window.__maskRes({ count: 1, faces: 1, regions: [" + face_js + "], textError: '', textEngine: 'detect', unverified: false, textUnverified: false }); }")
        pick(pagev, scene_v_bytes, 'ocr-ok.jpg')
        wait_card(pagev, 1)
        pagev.wait_for_timeout(450)
        s = v_state()
        chk('CONTRACT-UI: OCR 정상 완료 + 얼굴 1곳은 통과(「자동 가림 1곳」·첨부 버튼)',
            '자동 가림 1곳' in s['tag'] and (not s['cardFail']) and s['attachBtn'] and '글자·번호판·로고' in s['note'], s['tag'] + ' | ' + s['note'])
        pagev.click('.bd-attachbar .bd-btn')
        pagev.wait_for_function("() => /2\\/5장 첨부됨/.test(document.getElementById('wImageStatus').textContent)", timeout=20000)
        chk('CONTRACT-UI: OCR 정상 완료 사진 업로드 1건', len(UPLOADS) == upv0 + 2, len(UPLOADS) - upv0)
        chk('CONTRACT-UI: 콘솔 오류 0건', not errorsv, errorsv[:4])
        ctxv.close()

        # ------------------------------------------------ 모바일 390×844
        ctx, page, errors = new_ctx(browser, 390, 844, True)
        login(page)
        open_write(page, 'qna')
        scene2 = page.evaluate(DRAW_SCENE)
        pick(page, base64.b64decode(scene2.split(',')[1]), 'scene-m.jpg')
        wait_card(page, 1)
        page.wait_for_timeout(700)
        ov = page.evaluate("() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth)")
        chk('모바일: 가로 넘침 0px(가림 카드 포함)', ov == 0, ov)
        page.screenshot(path=os.path.join(SHOTS, 'mobile-01-auto-blur-preview.png'))
        m_src = pcard_src(page)
        m_stats = pixel_stats(page, scene2, m_src)
        chk('모바일: 얼굴 자동 가림', all(b['changed'] >= 0.12 for b in m_stats['boxes']), m_stats)

        page.click('#wImagePreview .bd-pedit')
        page.wait_for_selector('#jredModal.on', timeout=10000)
        page.wait_for_timeout(600)
        ed_box = page.evaluate("""() => {
            const c = document.getElementById('jredCanvas').getBoundingClientRect();
            const m = document.getElementById('jredModal').getBoundingClientRect();
            return {cw: c.width, ch: c.height, mw: m.width, mh: m.height};
        }""")
        chk('모바일: 편집기 캔버스가 화면 안에 맞음', ed_box['cw'] <= 390 and ed_box['ch'] > 40, ed_box)
        page.screenshot(path=os.path.join(SHOTS, 'mobile-02-editor.png'))
        cb = page.locator('#jredCanvas').bounding_box()
        page.mouse.move(cb['x'] + cb['width'] * 0.2, cb['y'] + cb['height'] * 0.85)
        page.mouse.down()
        page.mouse.move(cb['x'] + cb['width'] * 0.7, cb['y'] + cb['height'] * 0.9, steps=10)
        page.mouse.up()
        page.click('#jredSave')
        page.wait_for_selector('#jredModal', state='hidden', timeout=8000)
        up_before = len(UPLOADS)
        page.click('.bd-attachbar .bd-btn')
        page.wait_for_function("() => /1\\/5장 첨부됨/.test(document.getElementById('wImageStatus').textContent)",
                               timeout=20000)
        chk('모바일: 가린 사진 첨부 성공', len(UPLOADS) == up_before + 1, len(UPLOADS))
        page.screenshot(path=os.path.join(SHOTS, 'mobile-03-attached.png'))
        chk('모바일: 콘솔 오류 0건', not errors, errors[:4])
        ctx.close()

        browser.close()

    result['uploads'] = [{'url': u['url'], 'bytes': len(u['bytes']), 'sha256': u['sha256']} for u in UPLOADS]
    result['writes'] = WRITES
    passed = sum(1 for c in result['checks'] if c['ok'])
    result['summary'] = {'total': len(result['checks']), 'passed': passed,
                         'failed': [c['name'] for c in result['checks'] if not c['ok']]}
    with open(os.path.join(OUT, 'result.json'), 'w', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print('\n%d/%d 통과' % (passed, len(result['checks'])))
    if result['summary']['failed']:
        print('실패: ' + ' / '.join(result['summary']['failed']))
    return 0 if passed == len(result['checks']) else 1


if __name__ == '__main__':
    sys.exit(main())
