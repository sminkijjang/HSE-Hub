#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""전문화교육·자격증·정기교육 과정 JSON 생성기.

scripts/pro_specs_*.py 의 강의 스펙(교시별 사실·기준·사례·퀴즈)을 받아
기존 특별교육 과정과 같은 15슬라이드 구조의 data/edu/pro/*.json 을 만든다.
강사 해설(narration)은 scripts/gen_narration_story.py 가 board 데이터에서 생성한다.

사용:
  python3 scripts/build_pro_courses.py            # 전체 생성
  python3 scripts/build_pro_courses.py risk-loto  # 특정 과정만
"""
import importlib
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EDU = os.path.join(ROOT, 'data', 'edu')
PRO = os.path.join(EDU, 'pro')
VERSION = '2026-12-11-v5'

SLIDE_TITLES = [
    '교시 오리엔테이션과 학습 목표',
    '법령·기준 체계와 핵심 조문',
    '핵심 기술기준과 수치',
    '현장 사진과 작업 구조',
    '위험 메커니즘 ① — 발생 원리',
    '위험 메커니즘 ② — 인적·환경 요인',
    '도해와 핵심 수치·한계 기준표',
    '작업 전 준비·허가·TBM',
    '작업 중 안전수칙과 점검',
    '작업 종료 후 정리·잔류 위험·인계',
    '보호구·계측기 선정과 점검',
    '사고사례 ① — 원인과 계층적 통제',
    '사고사례 ② — 아차사고·작업중지권',
    '비상조치·보고체계와 실무 OX 판단',
    '교시 종합 확인 퀴즈',
]

CHAIN = ['위험요인 발생', '작업자·설비로 전달', '방호·절차 실패', '손상·중대재해']

PPE_ROTATION = [
    ('assets/edu/ppe.webp', '안전모·보안경·안전화를 착용한 작업자'),
    ('assets/edu/harness.webp', '안전대를 착용하고 고소 작업을 하는 모습'),
    ('assets/edu/respirator.webp', '방진 마스크의 밀착 상태를 확인하는 모습'),
    ('assets/edu/gasmeter.webp', '휴대용 가스 측정기로 농도를 확인하는 모습'),
    ('assets/edu/arcflash.webp', '아크 플래시 방호복과 안면보호구를 착용한 작업자'),
]

SCENE_DEFAULT = ('assets/edu/sitewalk.webp', '현장을 순회하며 위험요인을 확인하는 모습')


def _s(v, default=''):
    return default if v is None else str(v)


def articles(items):
    out = []
    for a in items or []:
        if isinstance(a, dict):
            out.append({'cite': _s(a.get('cite')), 'text': _s(a.get('text')), 'point': _s(a.get('point'))})
        else:
            cite, text, point = (list(a) + ['', '', ''])[:3]
            out.append({'cite': _s(cite), 'text': _s(text), 'point': _s(point)})
    return out


def guides(items):
    out = []
    for g in items or []:
        if isinstance(g, dict):
            out.append({'code': _s(g.get('code')), 'use': _s(g.get('use'))})
        else:
            code, use = (list(g) + ['', ''])[:2]
            out.append({'code': _s(code), 'use': _s(use)})
    return out


def rows4(items):
    out = []
    for r in items or []:
        r = list(r)
        while len(r) < 4:
            r.append('')
        out.append([_s(x) for x in r[:4]])
    return out


def table_spec(spec):
    if not spec:
        return None
    head, rows = spec
    return {'head': [_s(h) for h in head], 'rows': [[_s(c) for c in r] for r in rows]}


def case_spec(c):
    c = c or {}
    why = [_s(w) for w in (c.get('why') or [])]
    return {'t': _s(c.get('t')), 'o': _s(c.get('o')), 'c': _s(c.get('c')),
            'why': why, 'l': _s(c.get('l'))}


def build_controls(L, criteria):
    given = L.get('controls')
    if given:
        out = []
        for x in given:
            lv, b = (list(x) + ['', ''])[:2] if not isinstance(x, dict) else (x.get('lv', ''), x.get('b', ''))
            out.append({'lv': _s(lv), 'b': _s(b)})
        return out
    c = criteria[0] if criteria else {'k': '핵심 위험', 'v': '기준 준수'}
    return [
        {'lv': '제거', 'b': '%s 공정·작업 자체를 없애거나 외부 위탁으로 전환' % c['k']},
        {'lv': '대체', 'b': '위험이 낮은 재료·공법·설비로 바꾸고, 자동화·원격 조작 적용'},
        {'lv': '공학적 통제', 'b': '방호장치·인터록·환기·차단 설비로 위험원과 사람을 분리'},
        {'lv': '관리적 통제', 'b': '%s 기준(%s)을 작업절차·점검표·TBM에 넣고 교육' % (c['k'], c['v'])},
        {'lv': '보호구', 'b': '마지막 방어선 — 위 통제를 보완하는 범위에서 착용'},
    ]


def build_ox(L, criteria, stop):
    given = L.get('ox')
    if given:
        return [{'q': _s(q), 'a': bool(a), 'x': _s(x)} for q, a, x in given]
    c0 = criteria[0] if criteria else {'k': '핵심 항목', 'v': '기준 준수', 'b': '관련 기준'}
    out = [{'q': '%s의 기준은 %s이다.' % (c0['k'], c0['v']), 'a': True,
            'x': '%s은(는) %s 기준으로 관리합니다. 근거는 %s입니다.' % (c0['k'], c0['v'], c0['b'])}]
    if stop:
        out.append({'q': '%s 상황에서도 작업을 계속하는 것이 원칙이다.' % stop[0], 'a': False,
                    'x': '%s은(는) 즉시 중지·보고 사유입니다. 위험이 남은 상태로 계속하면 통제가 무너집니다.' % stop[0]})
    else:
        out.append({'q': '기준을 벗어났지만 기록만 남기면 작업을 계속해도 된다.', 'a': False,
                    'x': '기준 이탈은 기록보다 조치가 먼저입니다. 멈추고 원인을 제거한 뒤 재개합니다.'})
    return out


def build_module(course, L, idx, total):
    no = L['no']
    title = L['title']
    focus = L.get('focus') or title
    goals = [_s(g) for g in (L.get('goals') or [])]
    if len(goals) < 4:
        goals += ['%s의 법적 기준과 수치를 설명할 수 있다.' % focus,
                  '%s 작업 전 확인 항목을 순서대로 점검할 수 있다.' % focus,
                  '이상 징후를 발견했을 때 작업을 중지하고 보고하는 절차를 실행할 수 있다.'][:4 - len(goals)]
    arts = articles(L.get('articles'))
    criteria = [dict(k=_s(k), v=_s(v), b=_s(b)) for k, v, b in (L.get('criteria') or [])]
    diagram = L.get('diagram') or ('flow', [], None)
    dkey, dbullets, dtable = (list(diagram) + [None, [], None])[:3]

    image, caption = L.get('scene') or SCENE_DEFAULT
    scene_pts = [_s(x) for x in (L.get('scene_points') or [])]
    if len(scene_pts) < 3:
        scene_pts = ([f'사진 속 작업: {caption}'] if caption else []) + [
            '이 장면에서 먼저 볼 것: 작업자 위치와 보호구, 주변 위험요인',
            '사진 한 장에는 설비·통로·사람의 위치·보호구가 함께 담겨 있습니다. 정상과 다른 점을 찾아보세요.',
            '발견한 이상은 그 자리에서 기록하고 관리감독자와 함께 조치합니다.'] + scene_pts
    comps = []
    for c in (L.get('components') or []):
        n, r, k = (list(c) + ['', '', ''])[:3]
        comps.append({'n': _s(n), 'r': _s(r), 'k': _s(k)})

    mech = [{'n': _s(n), 'body': _s(b), 'threshold': _s(th)} for n, b, th in (L.get('mech') or [])]
    human = [{'f': _s(f), 'b': _s(b)} for f, b in (L.get('human') or [])]
    env = [{'f': _s(f), 'b': _s(b)} for f, b in (L.get('env') or [])]

    pre = L.get('pre') or {}
    pre_rows = rows4(pre.get('rows'))
    if len(pre_rows) < 4:
        pre_rows += [['작업 전', c['k'], c['v'], '미충족 시 보완 후 착수'] for c in criteria[:4 - len(pre_rows)]]
    permit = [_s(x) for x in (pre.get('permit') or [])] or [
        '작업허가 대상 여부와 승인자, 허가 유효시간 확인',
        'TBM에서 오늘의 위험·조치·역할을 공유하고 서명',
        '측정·점검값을 기록한 뒤 작업 착수']
    tbm = [_s(x) for x in (pre.get('tbm') or [])]
    loto = [_s(x) for x in (pre.get('loto') or [])] if pre.get('loto') else []

    during = L.get('during') or {}
    rules = [_s(x) for x in (during.get('rules') or [])]
    dstop = [_s(x) for x in (during.get('stop') or [])]
    during_rows = rows4(during.get('rows'))
    if len(during_rows) < 3:
        during_rows += [['작업 중', c['k'], c['v'], '이상 시 즉시 중지'] for c in criteria[:3 - len(during_rows)]]

    after = L.get('after') or {}
    after_rows = rows4(after.get('rows'))
    restore = [_s(x) for x in (after.get('restore') or [])]
    handover = [_s(x) for x in (after.get('handover') or [])]
    if len(after_rows) < 4:
        base = [['작업 후', '잔류 에너지·압력', '0 확인 후 해제', '확인 전 접근 금지'],
                ['작업 후', '방호장치·덮개', '원상복구 확인', '복구 전 통행 금지'],
                ['작업 후', '잔재물·폐기물', '분리·표시 후 반출', '방치 시 즉시 조치'],
                ['작업 후', '기록·인계', '점검·측정값 기록', '미기록 시 인계 불가']]
        after_rows += base[:4 - len(after_rows)]

    ppe_spec = L.get('ppe') or {}
    ppe_items = [{'n': _s(n), 's': _s(s), 'c': _s(c)} for n, s, c in (ppe_spec.get('ppe') or [])]
    inst = [{'n': _s(n), 'u': _s(u), 'c': _s(c)} for n, u, c in (ppe_spec.get('inst') or [])]
    fit = [_s(x) for x in (ppe_spec.get('fit') or [])]
    ppe_img = ppe_spec.get('image')
    ppe_cap = ppe_spec.get('caption')
    if not ppe_img:
        ppe_img, ppe_cap = PPE_ROTATION[idx % len(PPE_ROTATION)]

    case1 = case_spec(L.get('case1'))
    case2 = case_spec(L.get('case2'))
    near = L.get('near') or {}
    stopcase = L.get('stopcase') or {}
    practice = L.get('practice') or {}
    quiz = []
    for q in (L.get('quiz') or []):
        qq, opts, ans, ex = list(q)[:4]
        quiz.append({'q': _s(qq), 'o': [_s(o) for o in opts], 'a': int(ans), 'x': _s(ex)})

    sanction = _s(L.get('sanction') or course.get('sanction'))
    note = _s(L.get('note'))

    slides = [
        {'kind': 'orient', 'title': SLIDE_TITLES[0], 'board': {
            'goals': goals[:4],
            'why': [_s(x) for x in (L.get('why') or [])] or [
                f'이 교시는 ‘{focus}’을 중심으로 15개 슬라이드를 이어서 학습합니다.',
                f'대상: {course.get("audience", "")}',
                '법령·기준 → 위험 원리 → 작업 전·중·후 → 사고사례 → 확인 퀴즈 순서로, 현장에서 바로 쓰는 판단 기준을 만듭니다.'],
            'roadmap': [x for x in ([L.get('roadmap')] if L.get('roadmap') else SLIDE_TITLES)],
            'focus': focus, 'course': course['title']}},
        {'kind': 'law', 'title': L.get('law_title') or SLIDE_TITLES[1], 'board': {
            'lead': _s(L.get('law_lead')) or f'{focus}에 직접 걸리는 법령과 기준을 확인합니다. 조문은 외우는 것이 아니라, 우리 현장 어디에 걸리는지 찾는 지도로 씁니다.',
            'articles': arts, 'sanction': sanction, 'note': note}},
        {'kind': 'tech', 'title': L.get('tech_title') or SLIDE_TITLES[2], 'board': {
            'lead': _s(L.get('tech_lead')) or '기준은 숫자와 절차로 확인합니다. 이 교시에서 반드시 기억할 수치와 그 근거를 정리했습니다.',
            'criteria': criteria, 'guides': guides(course.get('kosha')), 'note': note}},
        {'kind': 'scene', 'title': SLIDE_TITLES[3], 'board': {
            'image': image, 'caption': caption, 'points': scene_pts[:4], 'components': comps[:5]}},
        {'kind': 'mech1', 'title': SLIDE_TITLES[4], 'board': {
            'lead': _s(L.get('mech_lead')) or '사고는 갑자기 생기지 않습니다. 위험이 만들어지고, 사람에게 전달되고, 방호가 뚫릴 때 다칩니다.',
            'items': mech[:3], 'chain': [_s(x) for x in (L.get('chain') or CHAIN)]}},
        {'kind': 'mech2', 'title': SLIDE_TITLES[5], 'board': {
            'lead': _s(L.get('human_lead')) or '같은 설비, 같은 작업이라도 사람과 환경이 달라지면 위험이 커집니다. 익숙함이 만드는 빈틈을 봅니다.',
            'human': human[:4], 'env': env[:3], 'trap': _s(L.get('trap'))}},
        {'kind': 'diagram', 'title': SLIDE_TITLES[6], 'board': {
            'diagram': dkey, 'bullets': [_s(x) for x in (dbullets or [])][:4], 'table': table_spec(dtable)}},
        {'kind': 'pre', 'title': SLIDE_TITLES[7], 'board': {
            'lead': _s(pre.get('lead')) or '작업 전 확인은 서류 → 현장 → 사람 → 설비 순서로 합니다. 이 순서를 바꾸면 꼭 하나가 빠집니다.',
            'rows': pre_rows[:4], 'permit': permit[:3], 'tbm': tbm[:4], 'loto': loto, 'svg': _s(pre.get('svg')) or 'flow'}},
        {'kind': 'during', 'title': SLIDE_TITLES[8], 'board': {
            'lead': _s(during.get('lead')) or '작업 중에는 유지와 중지, 두 가지 판단만 하면 됩니다. 기준 안이면 유지하고, 벗어나면 멈춥니다.',
            'rules': rules[:5], 'rows': during_rows[:4], 'stop': dstop[:3], 'svg': _s(during.get('svg')) or 'stop-work'}},
        {'kind': 'after', 'title': SLIDE_TITLES[9], 'board': {
            'lead': _s(after.get('lead')) or '사고는 작업이 끝난 뒤에도 숨어 있습니다. 잔류 에너지와 복구되지 않은 방호장치가 다음 사람의 사고를 만듭니다.',
            'rows': after_rows[:4], 'restore': restore[:3], 'handover': handover[:3], 'svg': _s(after.get('svg')) or 'handover'}},
        {'kind': 'ppe', 'title': SLIDE_TITLES[10], 'board': {
            'lead': _s(ppe_spec.get('lead')) or '보호구는 위험을 없애지 못하지만, 마지막에 몸을 지키는 층입니다. 선정 기준·착용·점검을 함께 봅니다.',
            'ppe': ppe_items[:4], 'inst': inst[:2], 'fit': fit[:4], 'image': ppe_img, 'caption': ppe_cap}},
        {'kind': 'case1', 'title': SLIDE_TITLES[11], 'board': {
            'case': case1, 'controls': build_controls(L, criteria),
            'note': _s(L.get('case_note')) or '계층적 통제는 위에서 아래로 갈수록 효과가 작고 사람에 의존합니다. 가능한 위쪽 통제를 먼저 선택합니다.',
            'svg': '5why-tree'}},
        {'kind': 'case2', 'title': SLIDE_TITLES[12], 'board': {
            'case': case2,
            'near': {'t': _s(near.get('t')), 'o': _s(near.get('o')), 'l': _s(near.get('l'))},
            'stop': {'t': _s(stopcase.get('t')), 'o': _s(stopcase.get('o')), 'l': _s(stopcase.get('l'))},
            'svg': 'stop-work'}},
        {'kind': 'practice', 'title': SLIDE_TITLES[13], 'board': {
            'lead': _s(practice.get('lead')) or '비상조치는 순서가 중요합니다. 사람을 지키고, 확산을 막고, 알리고, 기록합니다.',
            'emerg': [_s(x) for x in (practice.get('emerg') or [])][:4],
            'report': [_s(x) for x in (practice.get('report') or [])][:3],
            'ox': build_ox(L, criteria, dstop),
            'image': practice.get('image') or 'assets/edu/firstaid.webp',
            'caption': practice.get('caption') or '동료가 응급처치를 하는 모습'}},
        {'kind': 'quiz', 'title': SLIDE_TITLES[14], 'board': {'quiz': quiz, 'pass_rule': '4문항 중 3문항 이상 정답'}},
    ]
    return {'no': no, 'title': f'제{no}교시 · {title}', 'minutes': 50, 'slides': slides, 'video': None}


def _load_json(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def build_course(spec):
    cid = spec['id']
    modules = []
    reuse = int(spec.get('reuse_hire8') or 0)
    if reuse:
        common = _load_json(os.path.join(EDU, 'common.json'))
        hire = common['courses']['hire8']['modules']
        modules.extend(json.loads(json.dumps(hire[:reuse], ensure_ascii=False)))
    base = spec.get('base_course')
    if base:
        base_path = os.path.join(PRO, base + '.json')
        modules.extend(json.loads(json.dumps(_load_json(base_path)['modules'], ensure_ascii=False)))
    modules.extend(build_module(spec, L, i, len(spec['lessons'])) for i, L in enumerate(spec['lessons']))
    cors = {
        'version': VERSION,
        'id': cid,
        'title': spec['title'],
        'short': spec['short'],
        'cat': spec.get('cat') or ('regular' if spec.get('group') == 'regular' else 'pro'),
        'group': spec.get('group') or 'pro',
        'track': spec['track'],
        'hours': spec.get('hours', len(modules)),
        'level': spec.get('level', ''),
        'audience': spec['audience'],
        'scope': spec.get('scope', ''),
        'legal': spec.get('legal', ''),
        'kosha': [[c, u] for c, u in (spec.get('kosha') or [])],
        'image': spec.get('image', 'assets/edu/ppe.webp'),
        'summary': spec.get('summary', ''),
        'keywords': spec.get('keywords', []),
        'tracks': spec.get('tracks') or [],
        'modules': modules,
    }
    return cors


def catalog_entry(spec, cors):
    return {
        'id': spec['id'], 'title': spec['title'], 'short': spec['short'],
        'cat': cors['cat'], 'group': cors.get('group', 'pro'), 'track': spec['track'],
        'hours': spec.get('hours', len(cors['modules'])),
        'tracks': spec.get('tracks') or [],
        'lessons': len(cors['modules']), 'audience': spec['audience'],
        'legal_short': spec.get('legal_short', ''), 'file': 'data/edu/pro/%s.json' % spec['id'],
        'image': spec.get('image', 'assets/edu/ppe.webp'),
        'summary': spec.get('summary', ''), 'keywords': spec.get('keywords', []),
        'modules': [{'no': m['no'], 'title': m['title'], 'minutes': 50} for m in cors['modules']],
        'slides_per_lesson': 15,
    }


def validate(cors):
    problems = []
    if len(cors['modules']) != len(cors.get('modules')):
        pass
    for m in cors['modules']:
        if len(m['slides']) != 15:
            problems.append('%s 슬라이드 수 %d' % (m['title'], len(m['slides'])))
        for s in m['slides']:
            k = s['kind']
            b = s['board']
            if k == 'quiz':
                if len(b['quiz']) != 4:
                    problems.append('%s 퀴즈 문항 %d' % (m['title'], len(b['quiz'])))
                for q in b['quiz']:
                    if len(q['o']) != 4 or not (0 <= q['a'] < 4) or not q['x']:
                        problems.append('%s 퀴즈 형식 오류: %s' % (m['title'], q['q'][:20]))
            if k == 'law' and len(b['articles']) < 2:
                problems.append('%s 조문 부족' % m['title'])
            if k == 'tech' and len(b['criteria']) < 3:
                problems.append('%s 기준 부족' % m['title'])
            if k in ('mech1',) and len(b['items']) < 2:
                problems.append('%s 원리 부족' % m['title'])
            if k == 'mech2' and (len(b['human']) < 2 or len(b['env']) < 2):
                problems.append('%s 인적·환경 요인 부족' % m['title'])
            if k == 'diagram' and not b['table']:
                problems.append('%s 도해 표 없음' % m['title'])
            if k == 'case1' and len(b['case']['why']) < 3:
                problems.append('%s 사례 why 부족' % m['title'])
            if k == 'case2' and not (b['case']['t'] and b['near']['t'] and b['stop']['t']):
                problems.append('%s 사례2 미완' % m['title'])
            if k == 'practice' and len(b['emerg']) < 3:
                problems.append('%s 비상조치 부족' % m['title'])
    return problems


def load_specs(only=None):
    specs = []
    for mod in ['pro_specs_practice', 'pro_specs_practice2', 'pro_specs_practice3', 'pro_specs_cert1', 'pro_specs_cert2', 'pro_specs_regular']:
        try:
            m = importlib.import_module(mod)
        except ModuleNotFoundError:
            continue
        for spec in getattr(m, 'COURSES', []):
            if only and spec['id'] not in only:
                continue
            specs.append(spec)
    return specs


def main():
    only = [a for a in sys.argv[1:] if not a.startswith('-')] or None
    os.makedirs(PRO, exist_ok=True)
    specs = load_specs(only)
    problems = 0
    made = []
    for spec in specs:
        cors = build_course(spec)
        probs = validate(cors)
        if probs:
            problems += len(probs)
            print('[!]', spec['id'])
            for p in probs:
                print('   ', p)
        path = os.path.join(PRO, spec['id'] + '.json')
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(cors, f, ensure_ascii=False, separators=(',', ':'))
        made.append(catalog_entry(spec, cors))
        print('wrote', path, len(cors['modules']), 'modules', os.path.getsize(path), 'bytes')
    if made:
        cat_path = os.path.join(EDU, 'catalog.json')
        cat = json.load(open(cat_path, encoding='utf-8'))
        regular_ids = {s['id'] for s in specs if s.get('group') == 'regular'}
        pro_made = [m for m in made if m['id'] not in regular_ids]
        reg_made = [m for m in made if m['id'] in regular_ids]
        pro = cat.get('pro') or {'tracks': [], 'courses': []}
        pro['tracks'] = [{'id': 'practice', 'label': '실무 심화과정', 'desc': '위험성평가·LOTO·PSM·화학물질 실무'},
                         {'id': 'cert', 'label': '자격증 준비 · 산업안전지도사', 'desc': '1·2·3차 합격 대비 20교시'}]
        pro['courses'] = [c for c in pro.get('courses', []) if c['id'] not in regular_ids and c['id'] not in {m['id'] for m in pro_made}]
        pro['courses'].extend(pro_made)
        cat['pro'] = pro
        cat['regular'] = [c for c in cat.get('regular', []) if c['id'] not in {m['id'] for m in reg_made}]
        cat['regular'].extend(reg_made)
        cat['groups'] = [{'id': 'legal', 'label': '법정안전보건교육', 'desc': '산업안전보건법 제29조·시행규칙 별표 4·5'},
                         {'id': 'pro', 'label': '전문화교육', 'desc': '실무 심화과정 · 자격증 준비(산업안전지도사)'}]
        cat['version'] = VERSION
        with open(cat_path, 'w', encoding='utf-8') as f:
            json.dump(cat, f, ensure_ascii=False, separators=(',', ':'))
        print('catalog pro courses:', len(pro['courses']), 'regular:', len(cat['regular']))
    print('problems:', problems)


if __name__ == '__main__':
    main()
