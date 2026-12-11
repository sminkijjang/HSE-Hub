#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""전문화교육·자격증 과정용 인라인 SVG 도해 생성.

data/edu/pro/*.json 의 diagram 슬라이드가 쓰는 도해 키를 만든다.
edu.html 이 js/edu-svg.js 다음에 js/edu-svg-pro.js 를 불러오면
window.EDU_DIAGRAMS / window.EDU_SVG_META 에 합쳐진다.
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'js', 'edu-svg-pro.js')
W, H = 800, 340
FONT = "Noto Sans KR,system-ui,sans-serif"
NAVY = '#0F172A'
INK = '#334155'
MUTED = '#64748B'
AMBER = '#F59E0B'
BLUE = '#0EA5E9'
GREEN = '#10B981'
RED = '#DC2626'


def esc(s):
    return (str(s).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
            .replace('"', '&quot;'))


def svg(inner, label, height=H):
    return (f'<svg viewBox="0 0 {W} {height}" width="100%" role="img" aria-label="{esc(label)}" '
            f'xmlns="http://www.w3.org/2000/svg" font-family="{FONT}">'
            f'<rect width="{W}" height="{height}" fill="#F8FAFC"/>{inner}</svg>')


def t(x, y, s, size=12, color=INK, weight=400, anchor='start'):
    return (f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{weight}" fill="{color}" '
            f'text-anchor="{anchor}">{esc(s)}</text>')


def box(x, y, w, h, fill='#FFFFFF', stroke='#CBD5E1', r=10, sw=1):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>'


def arrow(x1, y1, x2, y2, color=AMBER, sw=2.4):
    ang = 6
    import math
    a = math.atan2(y2 - y1, x2 - x1)
    bx, by = x2 - ang * math.cos(a), y2 - ang * math.sin(a)
    p1 = (bx + 4 * math.sin(a), by - 4 * math.cos(a))
    p2 = (bx - 4 * math.sin(a), by + 4 * math.cos(a))
    return (f'<line x1="{x1}" y1="{y1}" x2="{bx:.1f}" y2="{by:.1f}" stroke="{color}" stroke-width="{sw}"/>'
            f'<polygon points="{x2:.1f},{y2:.1f} {p1[0]:.1f},{p1[1]:.1f} {p2[0]:.1f},{p2[1]:.1f}" fill="{color}"/>')


def step(x, y, n, title, body, w=232, h=96, color=NAVY):
    return (box(x, y, w, h) +
            f'<circle cx="{x + 26}" cy="{y + 28}" r="15" fill="{color}"/>' +
            t(x + 26, y + 33, str(n), 13, '#FFFFFF', 700, 'middle') +
            t(x + 50, y + 33, title, 13.5, NAVY, 700) +
            t(x + 18, y + 62, body, 11.2, MUTED))


def meter(x, y, w, ratio, color=AMBER, h=14):
    return (f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="7" fill="#E2E8F0"/>'
            f'<rect x="{x}" y="{y}" width="{max(2, w * ratio):.0f}" height="{h}" rx="7" fill="{color}"/>')


# ---------------------------------------------------------------- 1. 위험성평가 3단계

def risk_3step():
    s = t(24, 32, '위험성평가 3단계와 4M — 이 순서를 지켜야 기록이 남는다', 17, NAVY, 700)
    s += step(24, 58, 1, '사전준비', '대상 공정·작업 선정, 팀 구성,\n기준(빈도·강도) 정하기', 236, 96)
    s += arrow(262, 106, 282, 106)
    s += step(284, 58, 2, '유해·위험요인 파악', '4M(사람·기계·물질·관리)로\n작업별 요인 목록화', 236, 96)
    s += arrow(522, 106, 542, 106)
    s += step(544, 58, 3, '위험성 결정·감소대책', '빈도×강도로 등급 판단,\n계층적 통제로 대책 수립', 232, 96)
    s += box(24, 176, 752, 60, '#FFF7ED', '#FDBA74')
    s += t(40, 200, '4M — 빠뜨리기 쉬운 네 칸', 12.8, '#9A3412', 700)
    s += t(40, 222, 'Man 사람 · Machine 기계·설비 · Material 물질·환경 · Management 관리(절차·교육·감독)', 11.5, '#7C2D12')
    s += t(24, 268, '핵심: 요인은 현장에서 찾고, 등급은 기준표로 판단하고, 대책은 위에서부터(제거→대체→공학→관리→보호구) 고른다.', 12, INK)
    s += t(24, 292, '근거: 산업안전보건법 제36조·시행규칙 제37조(위험성평가), 고용노동부 고시 위험성평가 방법(KRAS)', 10.8, MUTED)
    s += box(24, 306, 752, 24, '#F1F5F9', '#F1F5F9', 6)
    s += t(36, 323, '평가 결과는 작업 전 TBM·점검표와 연결되어야 실제로 작동한다.', 10.8, MUTED)
    return svg(s, '위험성평가 3단계와 4M')


# ---------------------------------------------------------------- 2. 빈도·강도 매트릭스

def risk_matrix():
    s = t(24, 32, '위험성 결정 — 빈도와 강도의 4단계 매트릭스', 17, NAVY, 700)
    xs = [230, 370, 510, 650]
    labels = [['낮음', '낮음', '보통', '높음'],
              ['낮음', '보통', '높음', '매우 높음'],
              ['보통', '높음', '매우 높음', '매우 높음'],
              ['높음', '매우 높음', '매우 높음', '매우 높음']]
    colors = {'낮음': '#DCFCE7', '보통': '#FEF9C3', '높음': '#FFEDD5', '매우 높음': '#FEE2E2'}
    for r in range(4):
        for c in range(4):
            lv = labels[3 - r][c]
            s += box(xs[c], 70 + r * 52, 128, 46, colors[lv], '#E2E8F0', 6)
            s += t(xs[c] + 64, 98 + r * 52, lv, 12.5, NAVY, 700, 'middle')
    for i, lab in enumerate(['1', '2', '3', '4']):
        s += t(196, 98 + (3 - i) * 52, f'강도 {lab}', 11.5, INK, 700, 'end')
        s += t(xs[i] + 64, 62, f'빈도 {lab}', 11.5, INK, 700, 'middle')
    s += t(230, 292, '낮음 = 허용 가능(주기 확인) · 보통 = 개선계획 수립 · 높음 = 우선 개선 · 매우 높음 = 즉시 중지·작업 전 조치', 10.8, INK)
    s += t(230, 314, '근거: KRAS·고용노동부 고시 — 사업장은 자체 기준표로 빈도·강도 등급을 정하고 근로자와 공유한다.', 10.5, MUTED)
    s += t(30, 120, '세', 13, MUTED, 700)
    s += t(30, 146, '로', 13, MUTED, 700)
    s += t(30, 172, '판', 13, MUTED, 700)
    s += t(30, 198, '단', 13, MUTED, 700)
    return svg(s, '위험성평가 빈도·강도 매트릭스')


# ---------------------------------------------------------------- 3. PSM 12대 요소

def psm_12():
    s = t(24, 32, 'PSM 12대 요소 — 공정안전보고서의 뼈대', 17, NAVY, 700)
    items = ['공정안전자료', '공정위험성평가', '안전운전계획', '안전운전절차',
             '설비점검·검사', '변경관리(MOC)', '가동 전 점검(PSSR)', '근로자 교육',
             '도급업체 관리', '사고조사', '비상조치계획', '자체감사']
    for i, it in enumerate(items):
        r, c = divmod(i, 4)
        x, y = 24 + c * 190, 58 + r * 76
        s += box(x, y, 176, 62)
        s += f'<rect x="{x}" y="{y}" width="6" height="62" rx="3" fill="{AMBER if i in (1, 5, 6) else BLUE}"/>'
        s += t(x + 18, y + 26, f'{i + 1:02d}', 11, MUTED, 700)
        s += t(x + 46, y + 26, it, 12.5, NAVY, 700)
        s += t(x + 18, y + 48, ['자료·도면·MSDS', 'HAZOP·K-PSR', '운전·정비 계획', '표준작업절차',
                                '주기별 점검', '변경 전 평가·승인', '시운전 전 확인', '대상별 교육',
                                '도급 시 정보 제공', '원인·재발방지', '비상조치·훈련', '연 1회 이상'][i], 10.4, MUTED)
    s += t(24, 300, '핵심 3요소: 공정위험성평가 · 변경관리 · 가동 전 점검 — 사고는 이 세 곳이 비어 있을 때 난다.', 11.8, '#9A3412', 700)
    s += t(24, 322, '근거: 산업안전보건법 제44조·시행령 별표 13(공정안전보고서 12대 요소), 안전보건규칙 제270조 이하', 10.6, MUTED)
    return svg(s, 'PSM 12대 요소')


# ---------------------------------------------------------------- 4. MOC 흐름

def moc_flow():
    s = t(24, 32, '변경관리(MOC) 6단계 — 바꾸기 전에 평가하고, 바꾼 뒤 확인한다', 17, NAVY, 700)
    items = [('변경 요청', '도면·자재·공정·절차\n변경 사유 기록'),
             ('위험성 검토', '변경이 만드는 새 위험\nHAZOP·체크리스트'),
             ('승인', '권한자 승인·서명\n임시변경은 기한 설정'),
             ('실행', '절차·교육·공사\n운전원 사전 통보'),
             ('가동 전 점검', 'PSSR·시운전 확인\n방호·경보 정상'),
             ('문서화·교육', 'P&ID·절차서 갱신\n근로자 재교육')]
    for i, (title, body) in enumerate(items):
        r, c = divmod(i, 3)
        x, y = 24 + c * 250, 58 + r * 108
        s += step(x, y, i + 1, title, body, 234, 92, AMBER if i in (1, 4) else NAVY)
        if c < 2:
            s += arrow(x + 238, y + 46, x + 250, y + 46)
    s += box(24, 280, 752, 44, '#FEF2F2', '#FCA5A5')
    s += t(40, 300, '임시변경·긴급변경도 예외가 아니다. 기한과 복구 계획을 정하고, 복구 후에도 다시 확인한다.', 11.6, '#991B1B', 700)
    s += t(40, 318, '근거: 산업안전보건법 제44조·시행령 별표 13 제6호(변경관리), KOSHA GUIDE P-95-2026', 10.4, '#991B1B')
    return svg(s, '변경관리 MOC 6단계')


# ---------------------------------------------------------------- 5. PDCA (KOSHA-MS)

def pdca():
    s = t(24, 32, 'KOSHA-MS — PDCA로 도는 안전보건경영체제', 17, NAVY, 700)
    cx, cy, r = 250, 190, 108
    s += f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="none" stroke="#CBD5E1" stroke-width="26"/>'
    s += f'<path d="M{cx} {cy - r} A {r} {r} 0 0 1 {cx + r} {cy}" fill="none" stroke="{BLUE}" stroke-width="26"/>'
    s += f'<path d="M{cx + r} {cy} A {r} {r} 0 0 1 {cx} {cy + r}" fill="none" stroke="{GREEN}" stroke-width="26"/>'
    s += f'<path d="M{cx} {cy + r} A {r} {r} 0 0 1 {cx - r} {cy}" fill="none" stroke="{AMBER}" stroke-width="26"/>'
    s += f'<path d="M{cx - r} {cy} A {r} {r} 0 0 1 {cx} {cy - r}" fill="none" stroke="{NAVY}" stroke-width="26"/>'
    s += t(cx, cy - 62, 'Plan', 15, BLUE, 700, 'middle')
    s += t(cx + 62, cy + 6, 'Do', 15, GREEN, 700, 'middle')
    s += t(cx, cy + 74, 'Check', 15, '#B45309', 700, 'middle')
    s += t(cx - 62, cy + 6, 'Act', 15, NAVY, 700, 'middle')
    s += t(cx, cy - 34, '안전보건', 12.5, NAVY, 700, 'middle')
    s += t(cx, cy - 14, '경영체제', 12.5, NAVY, 700, 'middle')
    rows = [('Plan', '목표·위험성평가·계획 수립'), ('Do', '실행·교육·점검·기록'),
            ('Check', '자체감사·성과측정·사고조사'), ('Act', '시정조치·경영검토·개선')]
    for i, (k, v) in enumerate(rows):
        y = 88 + i * 52
        s += box(430, y, 346, 42, '#FFFFFF', '#E2E8F0', 8)
        s += t(446, y + 26, k, 12.5, NAVY, 700)
        s += t(506, y + 26, v, 11.4, INK)
    s += t(430, 306, '인증 주기: 최초 인증 후 3년, 매년 사후심사(현장 확인) — 기록이 없으면 체제가 없는 것과 같다.', 10.8, MUTED)
    return svg(s, 'KOSHA-MS PDCA 사이클')


# ---------------------------------------------------------------- 6. 브래들리 커브

def bradley():
    s = t(24, 32, '안전문화 4단계 — 브래들리 커브와 하인리히 피라미드', 17, NAVY, 700)
    s += f'<line x1="60" y1="250" x2="740" y2="250" stroke="{NAVY}" stroke-width="2"/>'
    s += f'<line x1="60" y1="70" x2="60" y2="250" stroke="{NAVY}" stroke-width="2"/>'
    s += t(64, 64, '재해율', 11, MUTED)
    s += t(676, 268, '시간·성숙도', 11, MUTED)
    s += f'<path d="M70 110 C 210 120, 300 190, 420 216 C 540 236, 640 242, 736 244" fill="none" stroke="{AMBER}" stroke-width="4"/>'
    stages = [('반응적', '사고 후 조치', 110, 120), ('의존적', '규칙·감독', 300, 186),
              ('독립적', '개인 책임·습관', 500, 228), ('상호의존적', '팀·문화', 680, 242)]
    for name, desc, x, y in stages:
        s += f'<circle cx="{x}" cy="{y}" r="7" fill="{AMBER}"/>'
        s += t(x, y - 14, name, 12.5, NAVY, 700, 'middle')
        s += t(x, y + 22, desc, 10.6, MUTED, 400, 'middle')
    for i, (w, h) in enumerate([(150, 12), (150, 22), (150, 36), (150, 54)]):
        x, y = 500 + (i % 2) * 0, 0
    s += box(24, 278, 752, 46, '#EFF6FF', '#BFDBFE')
    s += t(40, 298, '하인리히 법칙: 1건의 중상해 뒤에 29건의 경상해, 300건의 무상해 사고(아차사고)가 있다.', 11.4, '#1E3A8A', 700)
    s += t(40, 316, '그래서 아차사고·위험요인 신고를 늘리는 것이 재해를 줄이는 가장 빠른 길이다.', 10.8, '#1E3A8A')
    return svg(s, '안전문화 4단계와 하인리히 법칙')


# ---------------------------------------------------------------- 7. HAZOP 노드

def hazop():
    s = t(24, 32, 'HAZOP — 노드·가이드워드로 이탈을 찾는 방법', 17, NAVY, 700)
    s += box(24, 58, 300, 120, '#FFFFFF', '#CBD5E1')
    s += t(40, 82, '① 노드 설정', 12.8, NAVY, 700)
    s += t(40, 104, 'P&ID에서 배관·설비 구간을 나눈다', 11, INK)
    s += t(40, 126, '예: 원료 공급 배관 (P-101 ~ R-201)', 11, MUTED)
    s += t(40, 148, '공정 조건: 온도·압력·유량 기록', 11, MUTED)
    s += arrow(328, 118, 350, 118)
    s += box(352, 58, 210, 120, '#FFF7ED', '#FDBA74')
    s += t(368, 82, '② 가이드워드', 12.8, '#9A3412', 700)
    for i, g in enumerate(['없음(No)', '과다(More)', '과소(Less)', '역류(Reverse)', '부식·파손']):
        s += t(368, 104 + i * 14, f'· {g}', 10.6, '#7C2D12')
    s += arrow(566, 118, 588, 118)
    s += box(590, 58, 186, 120, '#F0FDF4', '#86EFAC')
    s += t(606, 82, '③ 결과·대책', 12.8, '#065F46', 700)
    s += t(606, 104, '원인 → 결과(누출·폭발)', 10.6, '#065F46')
    s += t(606, 126, '안전장치·절차·경보', 10.6, '#065F46')
    s += t(606, 148, '담당·기한 기록', 10.6, '#065F46')
    head = ['가이드워드', '원인', '결과', '현재 안전장치', '권고사항']
    rows = [['과다(More)', '밸브 오조작', '압력 상승·파열', 'PSV·압력 경보', '밸브 잠금·절차 교육'],
            ['없음(No)', '펌프 정지', '반응 정지·역류', '체크밸브·인터록', '인터록 시험 주기 단축'],
            ['부식', '재질 열화', '누출·화재', '두께 측정', '측정 주기·교체 계획']]
    s += box(24, 192, 752, 112, '#FFFFFF', '#E2E8F0', 8)
    xs = [36, 176, 316, 456, 606]
    for i, h in enumerate(head):
        s += t(xs[i], 214, h, 11, MUTED, 700)
    for r, row in enumerate(rows):
        for i, cell in enumerate(row):
            s += t(xs[i], 238 + r * 22, cell, 10.4, INK)
    s += t(24, 324, '근거: KOSHA GUIDE P-92-2026(위험성평가·HAZOP), 산업안전보건법 제44조(공정안전보고서)', 10.4, MUTED)
    return svg(s, 'HAZOP 노드와 가이드워드')


# ---------------------------------------------------------------- 8. 방폭 구역

def exp_zone():
    s = t(24, 32, '방폭 구역 0·1·2종과 방폭구조 Ex d/e/i/p', 17, NAVY, 700)
    s += f'<rect x="24" y="58" width="752" height="150" fill="#F8FAFC" stroke="#E2E8F0"/>'
    s += f'<rect x="40" y="74" width="720" height="118" rx="10" fill="#FEF2F2" stroke="{RED}" stroke-dasharray="6 4"/>'
    s += f'<rect x="120" y="96" width="560" height="80" rx="10" fill="#FFEDD5" stroke="{AMBER}" stroke-dasharray="6 4"/>'
    s += f'<rect x="240" y="116" width="320" height="44" rx="8" fill="#FEE2E2" stroke="{RED}"/>'
    s += t(400, 143, '0종 — 정상 운전 중에도 폭발성 분위기', 11.6, '#991B1B', 700, 'middle')
    s += t(120, 116, '1종 — 정상 운전 중 발생 가능', 11, '#9A3412', 700)
    s += t(120, 188, '2종 — 정상 운전 중에는 발생하지 않음(고장 시에만)', 11, '#7C2D12', 700)
    s += t(44, 92, '누출원 주변', 10.6, '#991B1B')
    rows = [('Ex d', '내압방폭', '용기 내부 폭발을 외부로 전파시키지 않음', '가스·증기 1·2종'),
            ('Ex e', '안전증방폭', '불꽃·과열이 생기지 않도록 구조 강화', '2종'),
            ('Ex i', '본질안전방폭', '회로 에너지를 점화 수준 이하로 제한', '0·1·2종'),
            ('Ex p', '가압방폭', '용기 내부를 불활성 가스로 가압', '1·2종')]
    for i, row in enumerate(rows):
        y = 222 + i * 26
        s += t(28, y, row[0], 11.6, NAVY, 700)
        s += t(92, y, row[1], 11, INK, 700)
        s += t(196, y, row[2], 10.6, INK)
        s += t(620, y, row[3], 10.4, MUTED)
    s += t(24, 334, '근거: 안전보건규칙 제230조(폭발위험장소)·제236조(방폭전기기기), KOSHA GUIDE E-130-2026', 10.3, MUTED)
    return svg(s, '방폭 구역과 방폭구조')


# ---------------------------------------------------------------- 9. PSV·파열판

def psv():
    s = t(24, 32, '과압 방호 — 안전밸브(PSV)와 파열판', 17, NAVY, 700)
    s += f'<rect x="60" y="90" width="200" height="150" rx="18" fill="#FFFFFF" stroke="{NAVY}" stroke-width="2"/>'
    s += t(160, 168, '반응기·탱크', 13, NAVY, 700, 'middle')
    s += t(160, 190, '설계압력의 1.1~1.5배 이하로', 9.8, MUTED, 400, 'middle')
    s += f'<line x1="260" y1="120" x2="360" y2="120" stroke="{NAVY}" stroke-width="6"/>'
    s += f'<path d="M360 108 l30 0 l0 -26 l24 0 l0 52 l-24 0 l0 -26" fill="none" stroke="{AMBER}" stroke-width="5"/>'
    s += t(392, 96, 'PSV', 12, '#B45309', 700)
    s += t(392, 78, '설정압력 도달 시 자동 개방', 10, MUTED)
    s += f'<line x1="360" y1="176" x2="430" y2="176" stroke="{NAVY}" stroke-width="6"/>'
    s += f'<circle cx="452" cy="176" r="22" fill="#FFFFFF" stroke="{BLUE}" stroke-width="4"/>'
    s += t(452, 181, '파열판', 9.6, NAVY, 700, 'middle')
    s += t(486, 172, '설정 차압에서 판이 파열', 10, MUTED)
    s += t(486, 190, '부식·슬러지에 강함, 1회용', 10, MUTED)
    s += box(24, 256, 752, 62, '#FFF7ED', '#FDBA74')
    s += t(40, 278, '확인 사항', 11.8, '#9A3412', 700)
    s += t(40, 298, '① 설정압력 이하에서 작동 ② 배출관 막힘 없음 ③ 파열판 교체 주기 ④ PSV 전단 차단밸브는 잠금·열림 확인', 10.7, '#7C2D12')
    s += t(40, 314, '근거: 안전보건규칙 제256조(안전밸브 등)·제257조(파열판), KOSHA GUIDE D-18-2026', 10.2, '#7C2D12')
    return svg(s, '안전밸브와 파열판')


# ---------------------------------------------------------------- 10. TNT 당량·누출 확산

def tnt_leak():
    s = t(24, 32, '폭발 영향 예측 — TNT 당량과 독성 누출 확산', 17, NAVY, 700)
    s += box(24, 58, 366, 96, '#FFFFFF', '#E2E8F0')
    s += t(40, 82, 'TNT 당량 (폭발 에너지 환산)', 12.4, NAVY, 700)
    s += t(40, 108, 'W = η · M · Hc / Htnt', 13, '#B45309', 700)
    s += t(40, 132, 'η 폭발효율 · M 질량 · Hc 연소열 · Htnt 4,520 kJ/kg', 10.2, MUTED)
    s += box(410, 58, 366, 96, '#FFFFFF', '#E2E8F0')
    s += t(426, 82, '과압 영향 (TNT 기준)', 12.4, NAVY, 700)
    s += t(426, 106, '0.3 bar — 건물 경미 손상', 10.4, INK)
    s += t(426, 124, '1.0 bar — 건물 부분 붕괴', 10.4, INK)
    s += t(426, 142, '3.0 bar — 철골 구조물 파괴', 10.4, INK)
    s += f'<path d="M120 268 C 200 220, 330 200, 620 190" fill="none" stroke="{RED}" stroke-width="3" stroke-dasharray="7 5"/>'
    s += f'<circle cx="90" cy="276" r="14" fill="{RED}"/>'
    s += t(90, 281, '누출', 9.5, '#FFFFFF', 700, 'middle')
    s += t(160, 300, '농도 = LEL의 25% 이하까지 접근 통제', 10.6, INK)
    s += t(400, 250, '확산: 바람·지형·밀도(무거운 가스는 저지대)', 10.6, INK)
    s += t(400, 220, '대피: 측풍·상풍, 1차 100m·2차 800m(물질별 확인)', 10.6, INK)
    s += t(24, 326, '근거: KOSHA GUIDE P-102-2026(폭발 영향)·E-38-2026(누출 확산), 화학물질관리법 비상대응', 10.2, MUTED)
    return svg(s, 'TNT 당량과 독성 누출 확산')


# ---------------------------------------------------------------- 11. 노출기준

def exposure():
    s = t(24, 32, '노출기준 — TWA·STEL·Ceiling 비교', 17, NAVY, 700)
    s += f'<line x1="90" y1="250" x2="740" y2="250" stroke="{NAVY}" stroke-width="2"/>'
    s += t(90, 270, '시간(1교대 8시간)', 10.6, MUTED)
    s += meter(90, 96, 600, 0.42, BLUE, 18)
    s += t(90, 84, 'TWA (8시간 시간가중평균) — 하루 평균 노출', 11.6, NAVY, 700)
    s += meter(90, 150, 600, 0.68, AMBER, 18)
    s += t(90, 138, 'STEL (15분 단기노출기준) — 짧은 순간 최대', 11.6, NAVY, 700)
    s += f'<line x1="90" y1="206" x2="700" y2="206" stroke="{RED}" stroke-width="4"/>'
    s += t(90, 196, 'Ceiling (최고 허용농도) — 순간도 초과 금지', 11.6, '#991B1B', 700)
    s += t(90, 292, '예: 톨루엔 TWA 50ppm, STEL 150ppm — 물질별 값은 MSDS 8항·KOSHA 기준 확인', 10.8, INK)
    s += t(24, 320, '단위: ppm(부피) · mg/m³(질량) — 환산은 분자량 기준, 측정값은 6개월~1년 보관', 10.4, MUTED)
    return svg(s, '노출기준 TWA STEL')


# ---------------------------------------------------------------- 12. 면접 STAR 프레임

def interview_frame():
    s = t(24, 32, '3차 구술면접 — STAR 답변 프레임', 17, NAVY, 700)
    items = [('S', 'Situation', '상황 — 어떤 현장·문제였나', BLUE),
             ('T', 'Task', '과제 — 내가 맡은 역할·목표', GREEN),
             ('A', 'Action', '행동 — 기준·근거로 무엇을 했나', AMBER),
             ('R', 'Result', '결과 — 수치·기록·재발방지', NAVY)]
    for i, (letter, en, ko, col) in enumerate(items):
        x = 24 + i * 190
        s += box(x, 58, 176, 118, '#FFFFFF', '#E2E8F0')
        s += f'<circle cx="{x + 34}" cy="88" r="18" fill="{col}"/>'
        s += t(x + 34, 93, letter, 15, '#FFFFFF', 700, 'middle')
        s += t(x + 62, 93, en, 11.4, MUTED, 700)
        s += t(x + 18, 132, ko, 10.8, INK)
        s += t(x + 18, 156, ['1문장으로 상황 요약', '법적 의무·목표 명시', '절차·기준·기록 순서', '결과·수치·교훈'][i], 10, MUTED)
    s += box(24, 196, 752, 64, '#EFF6FF', '#BFDBFE')
    s += t(40, 220, '답변 60~90초: 결론 먼저 → 근거 조문 → 현장 적용 → 결과·배운 점', 11.8, '#1E3A8A', 700)
    s += t(40, 242, '감점: 조문 번호를 모르고 넘어감, 남 탓, 수치 없는 추상적 답변, 질문과 다른 답', 10.6, '#1E3A8A')
    s += t(24, 292, '지도사 윤리: 이해충돌 회피, 비밀 유지, 자격 범위 밖 판단 금지, 근거 없는 단정 금지', 10.8, INK)
    s += t(24, 320, '최신 이슈: 중대재해처벌법 50인 미만 적용(2024.1.27.), 화관법·PSM 개정, 리튬 열폭주, AI 안전관리', 10.4, MUTED)
    return svg(s, '구술면접 STAR 프레임')


# ---------------------------------------------------------------- 13. 재해율 공식

def accident_rate():
    s = t(24, 32, '재해율·도수율·강도율·연천인율 — 공식과 단위', 17, NAVY, 700)
    cards = [('재해율', '(재해자 수 ÷ 근로자 수) × 100', '%', '재해자 수 = 사망·부상·질병'),
             ('도수율', '(재해 건수 ÷ 연 근로시간) × 1,000,000', 'FR', '백만 시간당 재해 건수'),
             ('강도율', '(손실 근로일수 ÷ 연 근로시간) × 1,000', 'SR', '천 시간당 손실일수'),
             ('연천인율', '(연간 재해자 수 ÷ 연평균 근로자 수) × 1,000', '—', '1,000명당 재해자')]
    for i, (name, formula, unit, note) in enumerate(cards):
        r, c = divmod(i, 2)
        x, y = 24 + c * 384, 58 + r * 104
        s += box(x, y, 368, 92, '#FFFFFF', '#E2E8F0')
        s += t(x + 16, y + 26, name, 13, NAVY, 700)
        s += t(x + 320, y + 26, unit, 11, AMBER, 700)
        s += t(x + 16, y + 52, formula, 10.8, '#B45309', 700)
        s += t(x + 16, y + 74, note, 10.2, MUTED)
    s += box(24, 274, 752, 46, '#FFF7ED', '#FDBA74')
    s += t(40, 294, '주의: 재해율은 근로자 수 기준, 도수율·강도율은 근로시간 기준 — 분모가 다르면 비교할 수 없다.', 11.2, '#9A3412', 700)
    s += t(40, 312, '근거: 산업재해 통계(고용노동부)·KOSHA GUIDE — 사업장은 연간 근로시간을 정확히 산정해야 한다.', 10.2, '#7C2D12')
    return svg(s, '재해율 도수율 강도율 공식')


DIAGRAMS = {
    'risk-3step': risk_3step,
    'risk-matrix': risk_matrix,
    'psm-12': psm_12,
    'moc-flow': moc_flow,
    'pdca': pdca,
    'bradley': bradley,
    'hazop': hazop,
    'exp-zone': exp_zone,
    'psv': psv,
    'tnt-leak': tnt_leak,
    'exposure-limit': exposure,
    'interview-frame': interview_frame,
    'accident-rate': accident_rate,
}

META = {
    'risk-3step': ('위험성평가 3단계와 4M', ['사전준비 → 요인 파악 → 위험성 결정·대책', '4M(사람·기계·물질·관리)으로 빠뜨림 방지']),
    'risk-matrix': ('빈도·강도 4단계 매트릭스', ['빈도×강도로 등급 판단, 매우 높음은 즉시 중지', '등급 기준표를 근로자와 공유']),
    'psm-12': ('PSM 12대 요소', ['공정위험성평가·변경관리·가동 전 점검이 핵심', '연 1회 이상 자체감사']),
    'moc-flow': ('변경관리 MOC 6단계', ['변경 전 위험성 검토·승인, 변경 후 PSSR', '임시·긴급 변경도 예외 없음']),
    'pdca': ('KOSHA-MS PDCA', ['Plan-Do-Check-Act 순환', '자체감사와 경영검토로 개선']),
    'bradley': ('안전문화 4단계', ['반응적 → 의존적 → 독립적 → 상호의존적', '하인리히 1:29:300 법칙']),
    'hazop': ('HAZOP 노드·가이드워드', ['노드 설정 → 가이드워드 → 원인·결과·대책', '기록과 권고사항 이행 확인']),
    'exp-zone': ('방폭 0·1·2종과 Ex d/e/i/p', ['0종은 정상 운전 중에도 폭발성 분위기', 'Ex i는 0종까지 적용']),
    'psv': ('PSV·파열판 과압 방호', ['설정압력 이하 작동, 배출관 막힘 확인', '파열판은 1회용·교체 주기 관리']),
    'tnt-leak': ('TNT 당량·누출 확산', ['W = ηMHc/Htnt, 과압별 피해 거리', '측풍·상풍 대피, 접근 통제']),
    'exposure-limit': ('TWA·STEL·Ceiling', ['TWA 8시간 평균, STEL 15분 최대', 'Ceiling은 순간도 초과 금지']),
    'interview-frame': ('구술면접 STAR 프레임', ['결론 → 근거 조문 → 현장 적용 → 결과', '수치·기록 없는 답변은 감점']),
    'accident-rate': ('재해율·도수율·강도율 공식', ['분모(근로자 수/근로시간)를 구분', '연천인율은 1,000명당 재해자']),
}


def build_js():
    parts = []
    parts.append('/* 전문화교육·자격증 과정 전용 인라인 SVG 도해 */')
    parts.append('(function(){')
    parts.append('  window.EDU_DIAGRAMS = window.EDU_DIAGRAMS || {};')
    parts.append('  window.EDU_SVG_META = window.EDU_SVG_META || {};')
    keys = []
    for k, fn in DIAGRAMS.items():
        keys.append(k)
        parts.append(f'  window.EDU_DIAGRAMS[{json.dumps(k)}] = {json.dumps(fn(), ensure_ascii=False)};')
        label, hints = META[k]
        parts.append(f'  window.EDU_SVG_META[{json.dumps(k)}] = {json.dumps({"label": label, "hints": hints}, ensure_ascii=False)};')
    parts.append('  window.EDU_PRO_DIAGRAMS = ' + json.dumps(keys, ensure_ascii=False) + ';')
    parts.append('})();')
    return '\n'.join(parts) + '\n'


if __name__ == '__main__':
    js = build_js()
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write(js)
    print('wrote', OUT, len(js), 'bytes,', len(DIAGRAMS), 'diagrams')
