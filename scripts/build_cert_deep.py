#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""산업안전지도사 5개 과정 20교시 — 수험서급 고밀도 교안 빌더.

scripts/cert_deep_*.py 의 MODULES 스펙(15슬라이드 보드)을 읽어
data/edu/pro/cert-*.json 을 다시 쓴다. 기존 파일의 슬라이드 종류·제목·이미지·
도해 키·로드맵은 그대로 두고 '보드 내용'과 '나레이션'만 고밀도로 교체한다.

  python3 scripts/build_cert_deep.py            # 전체
  python3 scripts/build_cert_deep.py cert-law1  # 한 과정
"""
import glob
import importlib
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PRO = os.path.join(ROOT, 'data', 'edu', 'pro')
VERSION = '2026-12-12-cert-deep'

sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import gen_narration_story as G  # noqa: E402  (speak/fix/pick/flow 재사용)

SPEC_MODULES = ['cert_deep_law1', 'cert_deep_general1', 'cert_deep_guide1',
                'cert_deep_chem2', 'cert_deep_interview3']

# ---------------------------------------------------------------- 발음 정규화
ORD = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮'


def spoken(t):
    """화면 표기(§64①)를 TTS가 읽는 말로 바꾼다."""
    t = str(t or '')
    # 등호·계산기호는 speak()가 문장을 통째로 지우므로 먼저 말로 바꾼다.
    t = t.replace('=', '는 ').replace('×', ' 곱하기 ').replace('÷', ' 나누기 ')
    t = re.sub(r'([①-⑮])\s*~\s*([①-⑮])', lambda m: '제%d항부터 제%d항까지' % (ORD.find(m.group(1)) + 1, ORD.find(m.group(2)) + 1), t)
    t = re.sub(r'§\s*(\d+)', r'제\1조', t)
    t = re.sub(r'영\s*§', '시행령 제', t)
    t = re.sub(r'규칙\s*§', '시행규칙 제', t)

    def _hang(m):
        i = ORD.find(m.group(1))
        return '제%d항' % (i + 1) if i >= 0 else m.group(0)
    t = re.sub(r'([①-⑮])', _hang, t)
    t = t.replace('[별표', '별표').replace(']', '')
    t = t.replace('↔', '와').replace('·', ', ')
    t = t.replace('1/2', '2분의 1').replace('1/3', '3분의 1').replace('2/3', '3분의 2')
    t = t.replace('Δ', '델타').replace('Σ', '시그마').replace('λ', '람다').replace('σ', '시그마')
    t = t.replace('√', '루트').replace('ⁱ', ' 아이승').replace('ⁿ', ' 엔승').replace('⁻', ' 마이너스')
    t = t.replace('Vol%', '퍼센트').replace('vol%', '퍼센트')
    t = re.sub(r'\s+', ' ', t)
    return G.speak(t).strip()


def sent(t):
    t = spoken(t)
    t = t.strip().rstrip('.')
    return t + '.' if t else ''


def say_cell(x):
    """계산식이 들어간 칸은 TTS로 읽지 않고 표를 보게 한다."""
    x = str(x or '')
    if re.search(r'[=Σ√λσ]|\^|ⁱ|ⁿ', x) or x.count(' ') > 8 and re.search(r'[()]', x):
        return None
    return spoken(x).rstrip('.')


def join_names(items):
    items = [spoken(x).rstrip('.') for x in items if x]
    if not items:
        return ''
    if len(items) == 1:
        return items[0]
    return ', '.join(items[:-1]) + ' 그리고 ' + items[-1]


# ---------------------------------------------------------------- 보드 정규화
def arts(items):
    out = []
    for a in items or []:
        cite, text, point = (list(a) + ['', '', ''])[:3]
        out.append({'cite': str(cite), 'text': str(text), 'point': str(point)})
    return out


def crits(items):
    return [{'k': str(k), 'v': str(v), 'b': str(b)} for k, v, b in items or []]


def table(head, rows, diagram='', bullets=None, lead='', note=''):
    rows = [[str(c) for c in (list(r) + ['', '', '', ''])[:len(head)]] for r in rows]
    b = {'table': {'head': [str(h) for h in head], 'rows': rows}}
    if diagram:
        b['diagram'] = diagram
    if bullets:
        b['bullets'] = [str(x) for x in bullets]
    if lead:
        b['lead'] = lead
    if note:
        b['note'] = note
    return b


def mech(items, chain):
    return {'items': [{'n': str(n), 'body': str(b), 'threshold': str(th)} for n, b, th in items],
            'chain': [str(x) for x in chain]}


def rows4(items):
    return [[str(c) for c in (list(r) + ['', '', '', ''])[:4]] for r in items or []]


# ---------------------------------------------------------------- 나레이션
def narrate(kind, b, ctx, seed):
    topic = ctx['topic']
    s = []
    if kind == 'orient':
        goals = [spoken(g).rstrip('.') + '.' for g in b.get('goals', [])][:4]
        why = [spoken(w).rstrip('.') + '.' for w in b.get('why', [])][:1]
        s.append(G.pick(seed, 'o1', [
            '이번 교시는 %s입니다. 시험지에서 이 부분이 어떻게 나오는지부터 정리하겠습니다.' % spoken(topic),
            '%s, 오늘 한 교시로 정리합니다. 외울 것과 이해할 것을 처음부터 갈라 놓고 시작하겠습니다.' % spoken(topic),
            '이번 시간 주제는 %s입니다. 답안을 쓰는 사람의 관점으로 보겠습니다.' % spoken(topic),
        ]))
        if goals:
            s.append('이 교시 목표는 네 가지입니다.')
            s.extend(goals)
        s.extend(why)
        s.append(G.pick(seed, 'o2', [
            '표에 적힌 숫자와 조문을 그대로 가져가시면 됩니다. 화면 한 장에 답이 다 들어가게 만들었습니다.',
            '오늘 화면은 전부 표로 정리했습니다. 강의를 다시 듣지 않아도 표만 보면 복습이 됩니다.',
            '이 교시 표 스무 줄이면 서너 문항은 확보됩니다. 표부터 하나씩 넘기겠습니다.',
        ]))

    elif kind == 'law':
        a = b.get('articles', [])
        s.append(G.pick(seed, 'l0', [
            '근거 조문부터 봅니다. 조문 번호와 그 안의 숫자를 같이 외우셔야 합니다.',
            '조문 위치가 답을 가르는 경우가 많습니다. 네 개만 정확히 보겠습니다.',
        ]))
        for x in a[:2]:
            s.append('%s입니다.' % spoken(x.get('cite', '')))
            if x.get('point'):
                s.append(spoken(x['point']).rstrip('.') + '.')
        if b.get('sanction'):
            s.append('제재는 이렇게 다릅니다. %s' % sent(b['sanction']))
        if b.get('note'):
            s.append(sent(b['note']))

    elif kind == 'tech':
        cs = b.get('criteria', [])
        s.append(G.pick(seed, 't1', [
            '숫자만 따로 모았습니다. 이 표는 통째로 외우시는 게 낫습니다.',
            '기준 수치를 한 표에 모았습니다. 분모가 무엇인지, 단위가 무엇인지까지 같이 보세요.',
            '여기 숫자가 답을 결정합니다. 근거 조문까지 한 줄로 붙여 두었습니다.',
        ]))
        for c in cs[:4]:
            v = say_cell(c['v'])
            if v is None:
                s.append('%s는 화면 표의 수치를 보세요. 근거는 %s입니다.' % (spoken(c['k']).rstrip('.'), spoken(c['b']).rstrip('.')))
            else:
                s.append('%s %s. 근거는 %s입니다.' % (spoken(c['k']).rstrip('.'), v, spoken(c['b']).rstrip('.')))
        if b.get('note'):
            s.append(sent(b['note']))

    elif kind == 'scene':
        s.append('현장 사진입니다. 시험에 나오는 각도로 한 번 읽어 보겠습니다.')
        if b.get('caption'):
            s.append('사진은 %s.' % spoken(b['caption']).rstrip('.'))
        pts = [spoken(p).rstrip('.') + '.' for p in (b.get('points') or [])[:3]]
        if pts:
            s.append('여기서 볼 것은 세 가지입니다.')
            s.extend(pts)

    elif kind == 'mech1':
        s.append(G.pick(seed, 'm1', [
            '원리로 들어가겠습니다. 세 덩어리로 잡으면 외울 것이 줄어듭니다.',
            '왜 그런지부터 보겠습니다. 이유를 알면 숫자가 안 잊힙니다.',
        ]))
        for i, it in enumerate(b.get('items', [])[:3], 1):
            s.append('%d번, %s. %s' % (i, spoken(it['n']).rstrip('.'), spoken(it['body']).rstrip('.')))
            if it.get('threshold'):
                s.append('기준은 %s입니다.' % spoken(it['threshold']).rstrip('.'))

    elif kind == 'mech2':
        s.append(G.pick(seed, 'm2', [
            '사람과 환경 쪽입니다. 같은 설비라도 이 두 가지가 바뀌면 사고가 납니다.',
            '인적 요인부터 보겠습니다. 시험은 이 표현을 바꿔서 냅니다.',
        ]))
        for h in (b.get('human') or [])[:3]:
            s.append('%s. %s' % (spoken(h['f']).rstrip('.'), spoken(h['b']).rstrip('.')))
        for e in (b.get('env') or [])[:2]:
            s.append('%s. %s' % (spoken(e['f']).rstrip('.'), spoken(e['b']).rstrip('.')))
        if b.get('trap'):
            s.append('함정은 이겁니다. %s' % sent(b['trap']))

    elif kind == 'diagram':
        t = (b.get('table') or {})
        rows = t.get('rows') or []
        s.append(G.pick(seed, 'd1', [
            '표로 정리했습니다. 왼쪽부터 항목, 내용, 근거, 함정 순서로 읽으시면 됩니다.',
            '이 화면은 표 하나로 끝냅니다. 네 칸을 그대로 답안에 옮길 수 있게 만들었습니다.',
            '숫자와 예외를 한 표에 모았습니다. 함정 칸을 꼭 보세요.',
        ]))
        for r in rows[:3]:
            v = say_cell(r[1])
            head = spoken(r[0]).rstrip('.')
            if v is None:
                line = '%s, 계산식과 수치는 화면 표에 정리해 두었습니다.' % head
            else:
                line = '%s %s.' % (head, v)
            if len(r) > 2 and r[2] and say_cell(r[2]):
                line += ' 근거는 %s.' % say_cell(r[2])
            s.append(line)
        if len(rows) > 3:
            s.append('이 밖에 %s 같은 항목이 더 있습니다.' % ', '.join(spoken(r[0]).rstrip('.') for r in rows[3:5]))
        if rows and len(rows[0]) > 3 and rows[0][3]:
            s.append('첫 줄 함정은 %s' % sent(rows[0][3]))
        if b.get('note'):
            s.append(sent(b['note']))

    elif kind in ('pre', 'during', 'after'):
        rows = b.get('rows') or []
        label = {'pre': '작업 전', 'during': '작업 중', 'after': '작업 후'}[kind]
        s.append('%s 확인 항목입니다. 순서대로 짚겠습니다.' % label)
        for r in rows[:3]:
            s.append('%s %s. 기준은 %s이고, 벗어나면 %s.' % (
                spoken(r[0]).rstrip('.'), spoken(r[1]).rstrip('.'),
                spoken(r[2]).rstrip('.'), spoken(r[3]).rstrip('.')))
        extra = b.get('permit') or b.get('restore') or []
        if extra:
            s.append(sent(extra[0]))

    elif kind in ('case1', 'case2'):
        c = b.get('case') or {}
        s.append('사례입니다. %s' % (spoken(c.get('t', '')).rstrip('.') + '.'))
        if c.get('o'):
            s.append('상황은 이렇습니다. %s' % sent(c['o']))
        if kind == 'case1':
            if c.get('c'):
                s.append('직접 원인은 %s' % sent(c['c']))
            if b.get('controls'):
                s.append('통제는 제거부터 보호구까지 다섯 단계로 다시 짰습니다. 위쪽 통제가 먼저입니다.')
        else:
            for key in ('near', 'stop'):
                x = b.get(key) or {}
                if x.get('o'):
                    s.append('%s' % sent(x['o']))
        if c.get('l'):
            s.append('교훈은 하나입니다. %s' % sent(c['l']))

    elif kind == 'quiz':
        qs = b.get('quiz') or []
        s.append('%s 확인 퀴즈 %d문항입니다. 세 문항 이상 맞히면 통과입니다.' % (spoken(topic), len(qs)))
        s.append('문항은 주기, 수치, 주체, 개정 조문 순서로 냈습니다. 시험에서 숫자를 바꿔 내는 방식 그대로입니다.')
        s.append('문항마다 정답 근거 조문과 각 선지가 왜 틀렸는지까지 해설에 적어 두었습니다.')
        s.append(G.pick(seed, 'q1', [
            '답을 고르기 전에 숫자와 주체를 먼저 확인하세요.',
            '계산 문제는 분모와 단위를 먼저 적고 시작하세요.',
            '주기 문제는 월, 분기, 반기, 연 네 단위로 갈라 보세요.',
        ]))
        s.append(G.pick(seed, 'q2', [
            '틀린 문항은 해설을 통째로 읽어 두세요.',
            '틀린 문항이 곧 오늘의 복습 목록입니다.',
            '해설까지 읽으면 이 교시 복습은 끝납니다.',
        ]))

    if len(' '.join(s)) < 150:
        s.append({
            'diagram': '표의 함정 칸까지 함께 보시면 이 화면 복습은 끝납니다.',
            'case1': '상황과 교훈을 한 문장으로 정리해 두세요.',
            'case2': '아차사고의 신호를 놓치지 않는 것이 핵심입니다.',
        }.get(kind, '핵심만 한 줄로 정리해 두시면 복습이 됩니다.'))
    while len(' '.join(s)) > 470 and len(s) > 2:
        s.pop(-2)
    return G.fix(s)


# ---------------------------------------------------------------- 빌드
def load_spec():
    mods = {}
    for name in SPEC_MODULES:
        try:
            m = importlib.import_module(name)
        except ModuleNotFoundError:
            continue
        for cid, mods_list in m.COURSES.items():
            mods[cid] = mods_list
    return mods


def build_course(cid, spec_modules):
    path = os.path.join(PRO, cid + '.json')
    data = json.load(open(path, encoding='utf-8'))
    by_no = {m['no']: m for m in spec_modules}
    for m in data['modules']:
        spec = by_no.get(m['no'])
        if not spec:
            continue
        boards = spec['boards']
        if len(boards) != len(m['slides']):
            raise SystemExit('%s %s: 보드 %d개 / 슬라이드 %d개' % (cid, m['title'], len(boards), len(m['slides'])))
        lesson, _, topic = m['title'].partition(' · ')
        ctx = {'course': data['title'], 'short': data.get('short', ''), 'lesson': lesson,
               'topic': topic or lesson}
        clean = []
        for board in boards:
            if board and 'title' in board:
                b = dict(board)
                clean.append(b)
            else:
                clean.append(board)
        for sl, b in zip(m['slides'], clean):
            if b and b.get('title'):
                sl['title'] = b['title']
        for i, t in enumerate(spec.get('titles') or []):
            if i < len(m['slides']) and t:
                m['slides'][i]['title'] = t
        for i, (sl, board) in enumerate(zip(m['slides'], clean)):
            if board is not None:
                if sl['kind'] == 'quiz':
                    n = len(board.get('quiz') or [])
                    sl['title'] = re.sub(r'\d+문항 중 \d+문항', '%d문항 중 3문항' % n, sl['title'])
                if sl['kind'] == 'diagram':
                    rows = ((board.get('table') or {}).get('rows') or [])
                    if 'OX' in sl['title'] and rows:
                        sl['title'] = re.sub(r'\d+문항', '%d문항' % len(rows), sl['title'])
        for i, (sl, board) in enumerate(zip(m['slides'], clean)):
            kind = sl['kind']
            if board is None:
                continue
            b = {k: v for k, v in board.items() if k != 'title'}
            if kind == 'orient':
                b['course'] = data['title']
                b.setdefault('focus', spec.get('focus', ctx['topic']))
                b['roadmap'] = [s['title'] for s in m['slides']]
            sl['board'] = b
            sl['narration'] = narrate(kind, b, ctx, '%s|%s|%d' % (cid, m['no'], i + 1))
    data['version'] = VERSION
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    return data


def main():
    only = [a for a in sys.argv[1:] if not a.startswith('-')]
    specs = load_spec()
    for cid, mods in specs.items():
        if only and cid not in only:
            continue
        d = build_course(cid, mods)
        print('[ok]', cid, len(d['modules']), '교시')


if __name__ == '__main__':
    main()
