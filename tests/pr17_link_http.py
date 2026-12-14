#!/usr/bin/env python3
"""PR #17 보완 — 브리핑 원문 링크 실측(HTTP 200 + 본문 확인).

  python3 tests/pr17_link_http.py

확인
  1) 고용노동부 공고 2026-362 원문(noticeView.do?bbs_seq=20260700500)
     — HTTP 200 · 본문에 '고용노동부공고제2026-362호' · 등록일 2026-07-14 · 첨부(개정령안) 링크
  2) data/hseData.json 의 나머지 고용부 게시글 링크(행정예고 등)도 200 이고 오류 화면이 아닌지
  3) 예전 파라미터 없는 주소(lawinfo/lawmaking/view.do)는 고용부 오류 화면임을 함께 기록
     (이 주소로 되돌리면 안 된다는 근거)
"""
import json
import os
import re
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

NEW_URL = 'https://www.moel.go.kr/news/notice/noticeView.do?bbs_seq=20260700500'
OLD_URL = 'https://www.moel.go.kr/info/lawinfo/lawmaking/view.do'

results = []


def fetch(url, timeout=30):
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
        return r.status, raw.decode('utf-8', 'ignore')


def text_of(html):
    t = re.sub(r'<script.*?</script>', ' ', html, flags=re.S)
    t = re.sub(r'<style.*?</style>', ' ', t, flags=re.S)
    t = re.sub(r'<[^>]+>', ' ', t)
    return re.sub(r'\s+', ' ', t)


def check(name, ok, detail=''):
    results.append({'name': name, 'ok': bool(ok), 'detail': str(detail)[:400]})
    print(('PASS ' if ok else 'FAIL ') + name + ((' — ' + str(detail)[:300]) if detail else ''))


# 1) 새 주소 — 실제 공고 본문
status, html = fetch(NEW_URL)
body = text_of(html)
check('공고 2026-362 원문 HTTP 200', status == 200, 'status=%s bytes=%d' % (status, len(html)))
check('본문에 공고 번호(고용노동부공고제2026-362호)', '고용노동부공고제2026-362호' in body)
check('본문 등록일 2026-07-14', '2026-07-14' in body)
check('본문 제목 「산업안전보건법 시행령」 일부개정령(안) 입법예고', '일부개정령(안) 입법예고' in body)
check('첨부 개정령안 파일 링크 존재', 'downloadFile.do' in html and '시행령' in html)
check('고용부 접속오류 문구 없음', '기술적인 문제로 서비스에 접속이 되지 않았습니다' not in body)

# 2) 데이터의 나머지 고용부 게시글 링크 점검
data = json.load(open(os.path.join(ROOT, 'data', 'hseData.json'), encoding='utf-8'))
moel = []
for b in data.get('briefings', []):
    u = str((b.get('source') or {}).get('url') or '')
    if 'moel.go.kr' in u and ('view.do' in u or 'bbs_seq' in u or 'news_seq' in u):
        moel.append((b['id'], u))

seen = set()
ok_all = True
for bid, u in moel:
    if u in seen:
        continue
    seen.add(u)
    try:
        st, h = fetch(u)
        tb = text_of(h)
        bad = '기술적인 문제로 서비스에 접속이 되지 않았습니다' in tb
        good = st == 200 and not bad
        if not good:
            ok_all = False
        check('고용부 링크 %s (%s)' % (bid, u.rsplit('/', 1)[-1][:40]), good, 'status=%s 오류화면=%s' % (st, bad))
    except Exception as e:  # noqa: BLE001
        ok_all = False
        check('고용부 링크 %s' % bid, False, repr(e))
check('고용부 게시글 링크 전수 정상(%d건)' % len(seen), ok_all, str(len(seen)) + '건')

# 3) 예전 주소는 오류 화면 — 기록용
try:
    st_old, h_old = fetch(OLD_URL)
    tb_old = text_of(h_old)
    check('예전 파라미터 없는 주소는 오류 화면(교체 근거)',
          '기술적인 문제로 서비스에 접속이 되지 않았습니다' in tb_old, 'status=%s bytes=%d' % (st_old, len(h_old)))
except Exception as e:  # noqa: BLE001
    check('예전 파라미터 없는 주소는 오류 화면(교체 근거)', False, repr(e))

print('\n---')
failed = [r for r in results if not r['ok']]
print('RESULT:', 'PASS' if not failed else 'FAIL', '(통과 %d · 실패 %d)' % (len(results) - len(failed), len(failed)))
out = os.path.join(ROOT, 'deliverables', 'pr17-verify', 'link-http.json')
os.makedirs(os.path.dirname(out), exist_ok=True)
json.dump(results, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('저장:', out)
sys.exit(0 if not failed else 1)
