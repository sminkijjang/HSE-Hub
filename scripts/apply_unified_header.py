#!/usr/bin/env python3
"""3단계 1단계 — 4대 축 통합 헤더를 4개 페이지에 같은 모양으로 넣는다.
   · index.html : 기존 mx 헤더 + 티커 + 3열 아이콘 바 → 통합 헤더 하나
   · edu/risk/jsa.html : 기존 hb 헤더(1단계 셸) + 빵부스러기 → 같은 통합 헤더
   실행: python3 scripts/apply_unified_header.py
"""
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

SVG = {
    'brand': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.6-3 8.4-7 10-4-1.6-7-5.4-7-10V6l7-3z"/><path d="M9 12l2 2 4-4.5"/></svg>',
    'chev': '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    'caret': '<svg class="uh-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    'search': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/></svg>',
    'burger': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
    'home': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10.5L12 4l8 6.5V20H4z"/><path d="M9.5 20v-5h5v5"/></svg>',
    'news': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h13v14H6a2 2 0 01-2-2z"/><path d="M17 8h3v9a2 2 0 01-2 2h-1"/><path d="M7 9h7M7 12.5h7M7 16h4"/></svg>',
    'law': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v16M7.5 20h9M5 8h14"/><path d="M8 8l-3 4.5h6zM16 8l-3 4.5h6z"/></svg>',
    'accident': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9 16H3z"/><path d="M12 9v4.5M12 16.5h.01"/></svg>',
    'search2': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="6.6"/><path d="M20 20l-4-4"/></svg>',
    'book': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5z"/><path d="M8 7h8M8 10.5h5"/></svg>',
    'flask': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6M10 3v6l-5.2 9A2 2 0 006.5 21h11a2 2 0 001.7-3L14 9V3"/><path d="M7.5 15h9"/></svg>',
    'calc': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M8.5 7h7M8.5 11h.01M12 11h.01M15.5 11h.01M8.5 14.5h.01M12 14.5h.01M15.5 14.5h.01M8.5 18h7"/></svg>',
    'check': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h9a2 2 0 012 2v14H7V6a2 2 0 012-2z"/><path d="M9 4V3h4v1M10 11.5l2 2 4-4"/></svg>',
    'jsa': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h7l4 4v14H7z"/><path d="M10 11h6M10 15h4"/></svg>',
    'risk': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 4v6c0 4.4-3.4 7.6-8 8-4.6-.4-8-3.6-8-8V7l8-4z"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/></svg>',
    'edu': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M6 10.5V15c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.5"/><path d="M21 8v5"/></svg>',
    'workspace': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M9 9.5v10"/></svg>',
    'board': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12.5h5"/></svg>',
    'admin': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/></svg>',
    'today': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    'factory': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 20V10l5 3V10l5 3V7l8 4v9z"/><path d="M7 20v-3M12 20v-3M17 20v-3"/></svg>',
    'people': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 20c.7-3.2 2.9-4.8 5.5-4.8s4.8 1.6 5.5 4.8"/><path d="M16.5 6.2a3 3 0 010 5.6M17.5 15.4c1.7.5 2.8 1.9 3.2 4.1"/></svg>',
}

AXES = [
    {
        'key': 'today', 'label': '오늘의 HSE', 'short': '오늘', 'icon': 'today',
        'items': [
            ('index.html', 'home', '포털 홈', '오늘의 브리핑·지표 한눈에', ''),
            ('index.html#briefing', 'news', '오늘의 브리핑', '법규·뉴스 실데이터', 'briefing'),
            ('index.html#briefing', 'law', '법령 개정', '시행·의견 마감 30일', ''),
            ('index.html#recent', 'accident', '주요 사고', '최근 1년 사고 사례', 'recent'),
            ('__search__', 'search2', '통합검색', '법령·물질·사고·교육', ''),
        ],
    },
    {
        'key': 'law', 'label': '법령·물질', 'short': '법령·물질', 'icon': 'law',
        'items': [
            ('index.html#laws', 'law', '법령·KOSHA GUIDE', '국내 28법령·GUIDE 1,039', 'laws'),
            ('index.html#chem', 'flask', '화학물질 규제·MSDS', '규제 구분·MSDS 65종', 'chem'),
            ('index.html#calc', 'calc', '안전계산기', '지정수량 등 현장 계산', 'calc'),
            ('index.html#checklist', 'check', 'PSM·화관법 점검', '점검 체크리스트 40항목', 'checklist'),
        ],
    },
    {
        'key': 'field', 'label': '현장 실무', 'short': '현장', 'icon': 'factory',
        'items': [
            ('jsa.html', 'jsa', 'AI JSA', '사진·문서로 작업안전분석', 'jsa'),
            ('risk.html', 'risk', '위험성평가', '4과정 20모듈 실습', 'risk'),
            ('edu.html', 'edu', '안전보건교육', '법정·전문 52과정', 'edu'),
            ('index.html#workspace', 'workspace', '내 작업공간', '오늘 할 일·이어서 하기', 'workspace'),
        ],
    },
    {
        'key': 'community', 'label': '커뮤니티·관리', 'short': '커뮤니티', 'icon': 'people',
        'items': [
            ('index.html#board', 'board', '정보공유 게시판', 'Q&A·사례·자유', 'board'),
            ('__admin__', 'admin', '관리자', '회원·설정·통계(권한자)', ''),
        ],
    },
]


def item_html(href, icon, title, desc, key, cls=''):
    attrs = ''
    if href == '__search__':
        return ('<button type="button" class="uh-pitem" data-uh-search>'
                f'<span class="uh-ic {cls}" aria-hidden="true">{SVG[icon]}</span>'
                f'<span><b>{title}</b><small>{desc}</small></span></button>')
    if href == '__admin__':
        return ('<button type="button" class="uh-pitem" data-hb-admin data-ha-admin-static hidden>'
                f'<span class="uh-ic red" aria-hidden="true">{SVG[icon]}</span>'
                f'<span><b>{title}</b><small>{desc}</small></span></button>')
    k = f' data-hb-key="{key}"' if key else ''
    if href.startswith('index.html#'):
        tab = href.split('#', 1)[1]
        if '@' not in href:
            k += f' data-hb-tab="{tab}"'
    if title == '법령 개정':
        return (f'<a href="{href}"{k} data-uh-go="briefing" data-uh-dday="30">'
                f'<span class="uh-ic {cls}" aria-hidden="true">{SVG[icon]}</span>'
                f'<span><b>{title}</b><small>{desc}</small></span></a>')
    if title == '내 작업공간':
        return (f'<a href="{href}"{k} data-uh-go="workspace">'
                f'<span class="uh-ic {cls}" aria-hidden="true">{SVG[icon]}</span>'
                f'<span><b>{title}</b><small>{desc}</small></span></a>')
    return (f'<a href="{href}"{k}>'
            f'<span class="uh-ic {cls}" aria-hidden="true">{SVG[icon]}</span>'
            f'<span><b>{title}</b><small>{desc}</small></span></a>')


def build_header():
    nav = []
    for ax in AXES:
        items = ''.join(item_html(*it) for it in ax['items'])
        nav.append(
            '<div class="uh-item">'
            f'<button type="button" class="uh-link" data-uh-axis="{ax["key"]}" aria-expanded="false" aria-haspopup="true" aria-controls="uhPanel{ax["key"].capitalize()}">'
            f'{ax["label"]}{SVG["chev"]}</button>'
            f'<div class="uh-panel" id="uhPanel{ax["key"].capitalize()}" data-uh-panel="{ax["key"]}" hidden>'
            f'<p class="uh-panel-t">{ax["label"]}</p>{items}</div>'
            '</div>')

    axis_btns = ''.join(
        f'<button type="button" class="uh-axis" data-uh-axis="{ax["key"]}" aria-expanded="false" aria-controls="uhSheet{ax["key"].capitalize()}">'
        f'{SVG[ax["icon"]]}<span>{ax["short"]}</span></button>' for ax in AXES)

    sheets = []
    for ax in AXES:
        items = ''.join(item_html(*it).replace('uh-panel', 'uh-sheet-grid') for it in ax['items'])
        sheets.append(
            f'<div class="uh-axis-sheet" id="uhSheet{ax["key"].capitalize()}" data-uh-sheet="{ax["key"]}" hidden>'
            f'<p class="uh-panel-t">{ax["label"]}</p><div class="uh-sheet-grid">{items}</div></div>')

    groups = []
    for ax in AXES:
        links = ''.join(
            (f'<a href="{it[0]}"' + (f' data-hb-key="{it[4]}"' if it[4] else '') +
             (' data-uh-search' if it[0] == '__search__' else '') + '>' + it[2] + '</a>')
            if it[0] not in ('__search__', '__admin__') else
            ('<button type="button" data-uh-search>통합검색</button>' if it[0] == '__search__'
             else '<button type="button" data-hb-admin data-ha-admin-static hidden>관리자</button>')
            for it in ax['items'])
        groups.append(
            f'<div><p class="uh-dgroup-t">{SVG[ax["icon"]]}{ax["label"]}</p><div class="uh-dlist">{links}</div></div>')

    return f'''<!-- ===================== 통합 헤더 (3단계) — 4대 축 =====================
     PC : 브랜드 · [오늘의 HSE | 법령·물질 | 현장 실무 | 커뮤니티·관리] · 검색 · [포털|작업공간] · 계정
     모바일(<1024px) : 브랜드 · 검색 · 계정 · 메뉴 + 4칸 축 바(누르면 시트)
     동작 : js/nav.js(축·검색) · js/auth.js(로그인·계정) · js/shell.js(메뉴·활성·뒤로) -->
<header class="uh-header print-hide" data-hb-header>
  <div class="uh-wrap uh-bar">

    <a class="uh-brand" href="index.html" aria-label="HSE-Hub 홈">
      <span class="uh-brand-mark" aria-hidden="true">{SVG['brand']}</span>
      <span class="uh-brand-text">
        <span class="uh-brand-name" id="siteTitle">HSE-Hub</span>
        <span class="uh-brand-sub" id="siteSubtitle">안전보건 통합 플랫폼</span>
      </span>
    </a>

    <nav class="uh-nav" aria-label="4대 메뉴">
      {''.join(nav)}
    </nav>

    <div class="uh-actions">
      <button class="uh-icon-btn" type="button" data-uh-search aria-expanded="false" aria-controls="uhSearchRow" aria-label="통합 검색" title="통합 검색">{SVG['search']}</button>

      <div class="uh-view" role="group" aria-label="화면 보기">
        <button type="button" data-mx-view="portal" data-uh-view="portal" aria-pressed="true">포털</button>
        <button type="button" data-mx-view="workspace" data-uh-view="workspace" aria-pressed="false">작업공간</button>
      </div>

      <div class="uh-account">
        <a class="uh-role" data-hb-role-badge data-state="guest" href="#login" title="로그인 · 회원 등급" aria-label="로그인" aria-haspopup="menu" aria-expanded="false">
          <span class="uh-role-dot" aria-hidden="true"></span>
          <span class="uh-role-text" data-hb-role-text>로그인</span>
          {SVG['caret']}
        </a>
      </div>

      <button class="uh-menu-btn" type="button" data-hb-menu-btn aria-expanded="false" aria-controls="uhDrawer" aria-label="전체 메뉴" title="전체 메뉴">{SVG['burger']}</button>
    </div>
  </div>

  <!-- 통합검색 펼침 줄 -->
  <div class="uh-searchrow" id="uhSearchRow" hidden>
    <div class="uh-wrap">
      <form id="uhSearchForm" role="search" action="index.html" method="get">
        <svg class="uh-search-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/></svg>
        <label class="uh-sr" for="uhSearchInput">통합 검색 — 법령·물질·사고·교육 과정</label>
        <input id="uhSearchInput" name="q" type="search" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-form-type="other" placeholder="법령, 물질명, 사고 사례, 교육 과정을 검색하세요">
        <button class="uh-search-go" type="submit">검색</button>
      </form>
    </div>
  </div>

  <!-- 모바일 4대 축 바 -->
  <div class="uh-axisbar" aria-label="4대 메뉴 바로가기">
    <div class="uh-wrap uh-axisbar-in">{axis_btns}</div>
    {''.join(sheets)}
  </div>

  <!-- 전체 메뉴(햄버거) — 4대 축 그대로 -->
  <div class="uh-drawer" id="uhDrawer" data-hb-menu hidden>
    <div class="uh-drawer-in">
      {''.join(groups)}
      <p class="uh-drawer-note">로그인하면 글쓰기·교육 수료 기록·화학물질 이력이 계정에 저장됩니다. 로그인은 지금 보는 화면에서 그대로 이뤄집니다.</p>
    </div>
  </div>
</header>'''


def replace_header(path, pattern, replacement, count=1):
    with open(path, encoding='utf-8') as f:
        src = f.read()
    m = re.search(pattern, src, re.S)
    if not m:
        print('!! no match:', path)
        return False
    src = src[:m.start()] + replacement + src[m.end():]
    with open(path, 'w', encoding='utf-8') as f:
        f.write(src)
    print('ok', os.path.relpath(path, ROOT), 'replaced', len(m.group(0)), 'chars')
    return True


def add_assets(path):
    with open(path, encoding='utf-8') as f:
        src = f.read()
    if 'css/unified.css' not in src:
        src = src.replace('<link rel="stylesheet" href="css/tailwind-built.css',
                          '<link rel="stylesheet" href="css/unified.css?v=20261214-u1">\n<link rel="stylesheet" href="css/tailwind-built.css', 1)
    if 'js/auth.js' not in src:
        src = re.sub(r'(<script src="vendor/supabase-js/supabase-2\.120\.0\.min\.js[^>]*>\s*</script>)',
                     r'\1\n<script src="js/auth.js?v=20261214-u1"></script>', src, count=1)
    if 'js/nav.js' not in src:
        # shell.js 앞에 넣는다(셸은 로그인 배지·메뉴 동작을 auth/nav 에 위임)
        src = src.replace('<script src="js/shell.js', '<script src="js/nav.js?v=20261214-u1"></script>\n<script src="js/shell.js', 1)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(src)
    print('assets ok', os.path.relpath(path, ROOT))


def main():
    header = build_header()
    # index: 헤더 주석부터 </header> 까지
    replace_header(os.path.join(ROOT, 'index.html'),
                   r'<!-- =+ 헤더 \(디자인 2단계 Step 6.*?</header>', header)
    # 3열 아이콘 바 제거
    with open(os.path.join(ROOT, 'index.html'), encoding='utf-8') as f:
        src = f.read()
    src2 = re.sub(r'\n<!-- =+ 3열 아이콘 메뉴 바.*?</nav>\n', '\n', src, count=1, flags=re.S)
    if src2 == src:
        print('!! icon bar not removed')
    with open(os.path.join(ROOT, 'index.html'), 'w', encoding='utf-8') as f:
        f.write(src2)

    for name in ('edu.html', 'risk.html', 'jsa.html'):
        replace_header(os.path.join(ROOT, name),
                       r'<!-- =+ 공통 셸 헤더.*?</header>', header)

    for name in ('index.html', 'edu.html', 'risk.html', 'jsa.html'):
        add_assets(os.path.join(ROOT, name))


if __name__ == '__main__':
    main()
