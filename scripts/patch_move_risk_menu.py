#!/usr/bin/env python3
"""위험성평가 메뉴를 「안전보건교육 > 전문화교육」 안으로 옮긴다 (2026-12-16 요청).

  · 포털 공통 헤더(PC 드롭다운·모바일 축 시트·모바일 드로어)와 푸터에서
    독립 「위험성평가」 항목을 걷어 낸다. 안내 문구는 안전보건교육 항목에 합친다.
  · index.html 첫 화면 「핵심 기능 · 안전환경교육」 패널의 별도 위험성평가 행을 걷어 내고,
    전문화교육으로 들어가는 길(edu.html#pro)만 남긴다.
  · index.html 내 작업실 「바로가기」의 위험성평가 단추도 걷어 낸다(내 강의실로 이어진다).
  · edu.html 전문화교육 탭 맨 앞에 「위험성평가 실무 4과정 · 20모듈」 진입 카드를 넣고
    edu.html#pro 로 바로 그 탭이 열리게 한다(js/edu.js).
  · risk.html 은 위치 표시(안전보건교육 › 전문화교육 › 위험성평가)를 히어로 위에 둔다.
  실행: python3 scripts/patch_move_risk_menu.py
  멱등: 이미 적용된 자리는 건너뛴다.
"""
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

PAGES = ['index.html', 'edu.html', 'jsa.html', 'risk.html']

# 공통 헤더 : 독립 위험성평가 항목(드롭다운·축 시트·드로어)
NAV_RISK = re.compile(r'<a href="risk\.html" data-hb-key="risk">.*?</a>', re.S)
# 공통 푸터
FOOT_RISK = re.compile(r'[ \t]*<a href="risk\.html">위험성평가</a>\n')
# 헤더 안전보건교육 항목의 설명 — 전문화교육에 위험성평가가 들어갔음을 알린다
EDU_SMALL_OLD = '<b>안전보건교육</b><small>법정·전문 52과정</small>'
EDU_SMALL_NEW = '<b>안전보건교육</b><small>법정·전문 52과정 · 위험성평가</small>'

# index.html 전용
INDEX_EDU_ROW_OLD = '<b>교육 과정 전체 보기</b><small>법정교육 과정과 이수 기록</small>'
INDEX_EDU_ROW_NEW = '<b>교육 과정 전체 보기</b><small>법정교육 + 전문화교육(위험성평가)</small>'
INDEX_CTA_OLD = '<a class="mx-btn ghost" href="edu.html">교육 과정 둘러보기</a>'
INDEX_CTA_NEW = '<a class="mx-btn ghost" href="edu.html#pro">전문화교육 · 위험성평가 보기</a>'
INDEX_PANEL_RISK = re.compile(r'[ \t]*<a class="mx-path-row" href="risk\.html".*?</a>\n', re.S)
INDEX_WS_RISK = re.compile(r'[ \t]*<a class="ws-quick-a" href="risk\.html\?from=workspace">.*?</a>\n', re.S)

REPORT = []


def read(name):
    with open(os.path.join(ROOT, name), encoding='utf-8') as f:
        return f.read()


def write(name, src):
    with open(os.path.join(ROOT, name), 'w', encoding='utf-8') as f:
        f.write(src)


def note(msg):
    REPORT.append(msg)
    print(msg)


def sub(src, old, new, name, label):
    if new in src and old not in src:
        note('skip %-10s %s (이미 적용)' % (name, label))
        return src
    if old not in src:
        note('MISS %-10s %s' % (name, label))
        return src
    note('ok   %-10s %s' % (name, label))
    return src.replace(old, new)


def resub(src, pattern, new, name, label, expect=1):
    found = pattern.findall(src)
    if not found:
        note('skip %-10s %s (이미 적용)' % (name, label))
        return src
    note('ok   %-10s %s ×%d' % (name, label, len(found)))
    if len(found) != expect:
        note('  !! 예상 %d건, 실제 %d건' % (expect, len(found)))
    return pattern.sub(new, src)


def main():
    # ---------- 공통: 헤더·푸터 ----------
    for name in PAGES:
        src = read(name)
        src = resub(src, NAV_RISK, '', name, '헤더 위험성평가 항목', expect=3)
        src = resub(src, FOOT_RISK, '', name, '푸터 위험성평가 링크', expect=1)
        src = sub(src, EDU_SMALL_OLD, EDU_SMALL_NEW, name, '헤더 안전보건교육 설명')
        write(name, src)

    # ---------- index.html: 첫 화면 교육 패널 · 내 작업실 ----------
    src = read('index.html')
    src = resub(src, INDEX_PANEL_RISK, '', 'index.html', '첫 화면 교육 패널 위험성평가 행', expect=1)
    src = resub(src, INDEX_WS_RISK, '', 'index.html', '내 작업실 바로가기 위험성평가 단추', expect=1)
    src = sub(src, INDEX_EDU_ROW_OLD, INDEX_EDU_ROW_NEW, 'index.html', '교육 패널 교육과정 행 설명')
    src = sub(src, INDEX_CTA_OLD, INDEX_CTA_NEW, 'index.html', '교육 패널 CTA → edu.html#pro')
    write('index.html', src)

    print('\n'.join([''] + REPORT))
    print('\n완료 — 변경 %d건' % len([r for r in REPORT if r.startswith('ok')]))


if __name__ == '__main__':
    main()
