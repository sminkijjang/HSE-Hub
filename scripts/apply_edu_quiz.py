#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""HSE-Hub 안전교육 LMS — 15/15 확인 퀴즈를 '현장 상황 판단형'으로 재작성.

기존: "다음 중 옳은 것은?" 식의 암기·복붙 문항
개선: 그 교시의 실제 데이터(중지 기준·수치 기준·점검 항목·사고사례·계층 통제)를
      상황으로 제시하고, "가장 먼저 할 조치 / 올바른 판단"을 묻는 4문항으로 교체.
      오답은 현장에서 흔히 하는 착각으로 구성하고, 해설은 강사 톤으로 이유를 설명.

사용: python3 scripts/apply_edu_quiz.py [--apply]
"""
import glob
import hashlib
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HB = 0xAC00


def _jong(ch):
    c = ord(ch) - HB
    return c % 28 if 0 <= c < 11172 else -1


def has_batchim(w):
    for ch in reversed(str(w)):
        if '가' <= ch <= '힣':
            return _jong(ch) != 0
    return False


def josa(w, b, nb):
    return w + (b if has_batchim(w) else nb)


def i_ga(w): return josa(w, '이', '가')
def eun(w): return josa(w, '은', '는')
def eul(w): return josa(w, '을', '를')


def speak(t):
    t = str(t or '')
    t = t.replace('·', ', ').replace('ㆍ', ', ')
    t = re.sub(r'\s*/\s*', ' 또는 ', t)
    t = t.replace('(', ', ').replace(')', '')
    t = t.replace('%', '퍼센트')
    t = re.sub(r'\s+', ' ', t).strip(' ,')
    return t


def _h(seed):
    return int(hashlib.md5(seed.encode('utf-8')).hexdigest(), 16)


def order(seed, items):
    """정답 위치를 문항마다 다르게 섞는다(결정적)."""
    n = len(items)
    k = _h(seed) % n
    return items[k:] + items[:k], k


def pick_fact(module):
    """교시 안 여러 슬라이드에서 핵심 사실을 모은다(퀴즈 슬라이드에는 없음)."""
    crit, rows, stops, case, controls, ppe = [], [], [], {}, [], []
    for sl in module.get('slides', []):
        b = sl.get('board') or {}
        if not crit and b.get('criteria'):
            crit = b['criteria']
        if not rows and b.get('rows'):
            rows = b['rows']
        if not stops and b.get('stop'):
            stops = [speak(x) for x in b['stop']]
        if not case and b.get('case'):
            case = b['case']
        if not controls and b.get('controls'):
            controls = b['controls']
        if not ppe and b.get('ppe'):
            ppe = b['ppe']
    return crit, rows, stops, case, controls, ppe


MEASURABLE = re.compile(r'(공기|산소|농도|음압|풍속|하중|온도|압력|간격|높이|깊이|기울기|거리|수평|경사|두께|전압|전류|소음|조도|습도|피피엠|미터|퍼센트|볼트|데시벨)')
NON_FIELD = re.compile(r'(교육|평가|서류|기록|훈련|이수)')


def build(board, ctx, seed, module=None):
    crit, rows, stops, case, controls, ppe = pick_fact(module or {'slides': [{'board': board}]})
    qs = []

    # Q1 — 이상 징후 상황에서의 첫 조치
    risk = (stops[0] if stops else (rows[0][3] if rows and len(rows[0]) > 3 else '기준을 벗어난 상태'))
    risk = speak(risk).replace(' 시 작업 중지', '').replace(' 시 보완 후 착수', '')
    if NON_FIELD.search(risk):
        stem = f"작업 전 확인에서 {risk} 문제가 확인됐습니다. 이때 가장 먼저 해야 할 조치는 무엇일까요?"
    else:
        stem = f"작업 중 {risk}{'' if risk.endswith(('상태', '경우')) else ' 상태'}가 확인됐습니다. 가장 먼저 해야 할 조치는 무엇일까요?"
    q1 = {
        'q': stem,
        'o': [
            '작업을 멈추고 원인을 제거한 뒤 기준을 다시 확인하고 재개한다',
            '작업은 계속하되 관리감독자에게 교대 후 보고한다',
            '보호구를 하나 더 착용하고 같은 조건에서 진행한다',
            '잠시 기다렸다가 상태가 나아지면 그대로 계속한다',
        ],
        'a': 0,
        'x': f"{risk}는 그 자체로 중지 사유입니다. 위험이 남아 있는 상태로 계속하면 통제가 한 겹씩 무너지면서 사고로 이어집니다. 멈추고 원인을 제거한 뒤 측정값으로 확인하고 재개해야 합니다.",
    }

    # Q2 — 수치 기준 판단(측정 가능한 기준만)
    measurable = [c for c in crit if MEASURABLE.search(speak(c.get('k', ''))) and not NON_FIELD.search(speak(c.get('k', '')))]
    if measurable:
        c = measurable[0]
        k, v, b = speak(c.get('k')), speak(c.get('v')), speak(c.get('b'))
        q2 = {
            'q': f"현장에서 {i_ga(k)} 기준과 다르게 확인됐습니다. 작업을 시작하려는 후배에게 가장 옳은 판단은 무엇일까요?",
            'o': [
                f"시작하지 않고 {v} 기준에 맞춘 뒤 다시 측정해 확인한다",
                '조금 벗어난 정도라면 작업하면서 맞춰 나간다',
                '보호구를 착용하면 기준을 벗어나도 진행할 수 있다',
                '측정값은 작업이 끝난 뒤 정리해서 기록한다',
            ],
            'a': 0,
            'x': f"{k} 기준은 {v}이고, 근거는 {b}입니다. 기준을 벗어난 상태로 착수하면 그 상태가 작업 내내 유지되면서 노출과 사고 위험이 커집니다. 숫자를 맞춘 뒤 다시 측정해 확인하는 것이 순서입니다.",
        }
    else:
        q2 = {
            'q': "법정 교육과 점검을 이행했다는 사실을 나중에 증명하려면 무엇이 가장 중요할까요?",
            'o': [
                '이수 일시·시간·서명이 담긴 기록을 남긴다',
                '구두로 충분히 설명했다고 기억해 둔다',
                '교육 자료를 책상에 두고 본다',
                '교육을 마친 뒤 사진 한 장만 남긴다',
            ],
            'a': 0,
            'x': "감독·감사에서 문제가 되는 건 대개 이행 여부가 아니라 이행했다는 기록입니다. 일시·시간·서명이 담긴 기록이 있어야 교육과 점검이 실제로 있었다는 것을 증명할 수 있습니다.",
        }

    # Q3 — 점검 항목 상황
    if len(rows) > 1 and len(rows[1]) >= 4:
        r = rows[1]
        item = speak(r[1])
        bad = speak(r[3]).replace(' 시 작업 중지', '').replace(' 시 보완 후 착수', '')
        q3 = {
            'q': f"작업 전 점검에서 '{item}' 항목이 '{bad}' 상태로 확인됐습니다. 올바른 조치는 무엇일까요?",
            'o': [
                '작업을 시작하지 않고 보완한 뒤 점검을 다시 한다',
                '작업을 시작하고 보완은 쉬는 시간에 한다',
                '다른 항목이 정상이면 이 항목은 넘어간다',
                '작업 후 인계 때 다음 사람에게 알린다',
            ],
            'a': 0,
            'x': f"'{item}'의 기준은 {speak(r[2])}입니다. 이 항목이 ' {bad}' 상태라면 다른 항목이 정상이어도 착수할 수 없습니다. 보완하고 다시 점검한 기록이 남아야 합니다.",
        }
    else:
        q3 = {
            'q': "작업 전 점검에서 한 항목이 기준을 벗어난 것으로 확인됐습니다. 올바른 조치는 무엇일까요?",
            'o': [
                '작업을 시작하지 않고 보완한 뒤 다시 점검한다',
                '작업을 시작하고 보완은 나중에 한다',
                '다른 항목이 정상이면 넘어간다',
                '인계 때 다음 사람에게 알린다',
            ],
            'a': 0,
            'x': "한 항목이 기준을 벗어나면 착수할 수 없습니다. 보완과 재점검, 그리고 기록까지가 한 세트입니다.",
        }

    # Q4 — 사고사례 적용
    if case and case.get('t'):
        title = speak(case['t'])
        if controls:
            first = controls[0]
            q4 = {
                'q': f"사례 '{title}'의 재발방지 대책을 세운다면, 가장 먼저 검토해야 할 통제는 무엇일까요?",
                'o': [
                    f"{speak(first.get('lv'))} 단계 — {speak(first.get('b'))}",
                    '보호구를 더 좋은 제품으로 바꾸고 지급 수량을 늘린다',
                    '교육 시간을 늘리고 시험을 어렵게 만든다',
                    '점검표 항목을 더 많이 만들어 서명을 받는다',
                ],
                'a': 0,
                'x': f"계층적 통제는 위에서 아래로 갈수록 효과가 작아집니다. 이 사례에서는 {speak(first.get('lv'))} 단계인 {speak(first.get('b'))}를 먼저 검토해야 합니다. 보호구와 교육은 사람이 매번 바르게 해야 효과가 나므로 뒤에 옵니다.",
            }
        else:
            cause = speak(case.get('c'))
            q4 = {
                'q': f"사례 '{title}'에서 직접 원인으로 가장 알맞은 것은 무엇일까요?",
                'o': [
                    cause,
                    '작업자가 교육을 이수하지 않은 것',
                    '장비가 오래되어 고장 난 것',
                    '작업 시간이 짧아 서두른 것',
                ],
                'a': 0,
                'x': f"직접 원인은 {cause}입니다. 교육이나 장비 문제는 배경이 될 수 있지만, 사고를 만든 직접적인 조건은 따로 있습니다. 그 조건을 없애야 같은 일이 반복되지 않습니다.",
            }
    else:
        q4 = {
            'q': "같은 위험이 우리 현장에서도 발견됐습니다. 가장 먼저 할 일은 무엇일까요?",
            'o': [
                '작업을 멈추고 같은 조건이 다른 곳에도 있는지 확인한다',
                '이번 한 번만 주의하고 작업을 계속한다',
                '해당 작업자에게만 주의를 준다',
                '기록은 나중에 정리한다',
            ],
            'a': 0,
            'x': "같은 위험은 대개 한 곳에만 있지 않습니다. 멈추고 주변을 확인해 같은 조건을 없애는 것이 재발을 막는 첫 단계입니다.",
        }

    for i, q in enumerate([q1, q2, q3, q4]):
        opts, ans = order(f"{seed}|{i}", q['o'])
        q['o'] = opts
        q['a'] = ans
        qs.append(q)
    return qs


def main(apply=False):
    n = 0
    for p in ['data/edu/common.json'] + sorted(glob.glob('data/edu/jobs/*.json')):
        full = os.path.join(ROOT, p)
        d = json.load(open(full))
        groups = []
        if 'courses' in d:
            for cid, co in d['courses'].items():
                groups.append((cid, co.get('title', ''), co['modules']))
        else:
            groups.append((d['id'], d.get('title', ''), d['modules']))
        for cid, title, mods in groups:
            for m in mods:
                sl = m['slides'][-1]
                b = sl.get('board') or {}
                seed = f"{cid}|{m['no']}"
                qs = build(b, {'course': title}, seed, m)
                if apply:
                    b['quiz'] = qs
                    if not b.get('pass_rule'):
                        b['pass_rule'] = '4문항 중 3문항 이상 정답이면 교시 완료'
                    n += 1
        if apply:
            with open(full, 'wb') as f:
                f.write(json.dumps(d, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
    print('quiz rewritten:', n)


if __name__ == '__main__':
    main(apply='--apply' in sys.argv)
