# -*- coding: utf-8 -*-
"""고밀도 교안 스펙 작성용 도우미 — 표·원리·조문 보드를 짧게 쓴다."""


def T(head, rows, diagram='', bullets=None, lead='', note=''):
    rows = [[str(c) for c in (list(r) + [''] * len(head))[:len(head)]] for r in rows]
    b = {'table': {'head': [str(h) for h in head], 'rows': rows}}
    if diagram:
        b['diagram'] = diagram
    if bullets:
        b['bullets'] = [str(x) for x in bullets]
    if lead:
        b['lead'] = str(lead)
    if note:
        b['note'] = str(note)
    return b


def A(items):
    return [{'cite': str(c), 'text': str(t), 'point': str(p)} for c, t, p in items]


def C(items):
    return [{'k': str(k), 'v': str(v), 'b': str(b)} for k, v, b in items]


def M(items, chain):
    return {'items': [{'n': str(n), 'body': str(b), 'threshold': str(t)} for n, b, t in items],
            'chain': [str(x) for x in chain]}


def R(items):
    return [[str(c) for c in (list(r) + ['', '', '', ''])[:4]] for r in items]


def CASE(t, o, c, why, l):
    return {'case': {'t': t, 'o': o, 'c': c, 'why': why, 'l': l}}


def Q(q, opts, a, x):
    return {'q': q, 'o': opts, 'a': a, 'x': x}
