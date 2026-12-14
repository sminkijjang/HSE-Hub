# -*- coding: utf-8 -*-
"""채용 시 교육 8교시 중복·품질 감사.

- 문장 중복: 정규화 문장이 2개 이상 교시에 나오면 보고
- n-gram 중복: 공백 제거 30자 shingle 이 2개 이상 교시에 나오면 보고
- 이미지·도해 중복: 파일/키별 사용 교시 수
- 품질: 핵심정리·한 줄·사례·퀴즈·수치·행동기준 개수
사용: python3 scripts/edu_rewrite/audit.py
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))


def texts(obj, out):
    if isinstance(obj, str):
        out.append(obj)
    elif isinstance(obj, list):
        for x in obj:
            texts(x, out)
    elif isinstance(obj, dict):
        for k, v in obj.items():
            if k == 'reference':
                continue
            texts(v, out)


def sentences(s):
    s = re.sub(r'\s+', ' ', s)
    parts = re.split(r'(?<=[.!?。])\s+|(?<=다\.)\s*', s)
    return [p.strip() for p in parts if len(p.strip()) >= 18]


TEMPLATE = ['먼저 이 작업에서', '쪽이 의심되면', '점검은 파손입니다', '이 교시는 공통 안전보건교육 과정입니다',
            '교육시간은 법정 1교시(50분) 수준으로', '작업계획 항목을 연결할 수 있다', '위험이 생기는 조건과 통제 방법을 설명할 수 있다']


def main():
    d = json.load(open(os.path.join(ROOT, 'data', 'edu', 'common.json'), encoding='utf-8'))
    mods = d['courses']['hire8']['modules']
    per = {}
    all_sent = {}
    fixed_sent = {}
    all_gram = {}
    imgs = {}
    svgs = {}
    rows = []
    template_hits = []

    FIXED_TITLES = ('법정 요구사항 체크',)
    for m in mods:
        no = m['no']
        T = []
        F = []
        for s in m['slides']:
            is_fixed = any(t in s['title'] for t in FIXED_TITLES)
            if is_fixed:
                texts(s['board'], F)
                continue
            b2 = {k: v for k, v in s['board'].items() if k not in ('pass_rule', 'reference')}
            texts(b2, T)
            if s.get('narration'):
                T.append(s['narration'])
            b = s['board']
            if b.get('image'):
                imgs.setdefault(b['image'], []).append(no)
            for key in ('svg', 'diagram'):
                if b.get(key):
                    svgs.setdefault(b[key], []).append(no)
        joined = ' '.join(T)
        for t in TEMPLATE:
            if t in joined:
                template_hits.append((no, t))
        sents = set()
        for t in T:
            for x in sentences(t):
                sents.add(x)
        for x in sents:
            all_sent.setdefault(x, set()).add(no)
        for x in {y for f in F for y in sentences(f)}:
            fixed_sent.setdefault(x, set()).add(no)
        norm = re.sub(r'[^가-힣A-Za-z0-9%]', '', joined)
        for i in range(0, max(0, len(norm) - 30), 5):
            g = norm[i:i + 30]
            if len(g) == 30:
                all_gram.setdefault(g, set()).add(no)
        nums = set(re.findall(r'\d+(?:\.\d+)?\s*(?:시간|분|초|%|퍼센트|데시벨|dB|ppm|미터|m|cm|회|명|개월|년|도|℃|kg|t|L|리터|대|종|단)', joined))
        actions = len(re.findall(r'(?:한다|하세요|합니다|하지 않는다|금지한다|확인한다|기록한다)\.', joined))
        per[no] = {
            'title': m['title'],
            'goal': m.get('goal', ''),
            'difficulty': m.get('difficulty', ''),
            'slides': len(m['slides']),
            'quiz': len([s for s in m['slides'] if s['kind'] == 'quiz'][0]['board']['quiz']),
            'cases': len([s for s in m['slides'] if s['kind'] in ('case1', 'case2')]),
            'summary_slide': any(s['kind'] == 'objectives' for s in m['slides']),
            'legal_check': any('법정 요구사항 체크' in s['title'] for s in m['slides']),
            'keys': sum(1 for s in m['slides'] if s['board'].get('key')),
            'narration_chars': sum(len(s.get('narration', '')) for s in m['slides']),
            'numbers': len(nums),
            'action_lines': actions,
            'references': len(m.get('reference', [])),
            'narration_min': round(v_narr / 330.0, 1) if False else round(sum(len(s.get('narration', '')) for s in m['slides']) / 330.0, 1),
        }

    dup_sent = {k: sorted(v) for k, v in all_sent.items() if len(v) > 1}
    dup_fixed = {k: sorted(v) for k, v in fixed_sent.items() if len(v) > 1}
    dup_gram = {k: sorted(v) for k, v in all_gram.items() if len(v) > 1}
    dup_img = {k: v for k, v in imgs.items() if len(set(v)) > 1}
    dup_svg = {k: v for k, v in svgs.items() if len(set(v)) > 1}

    report = {
        'generated': '2026-12-14',
        'course': 'hire8',
        'lessons': per,
        'duplicates': {
            'sentences': len(dup_sent),
            'fixed_table_sentences': len(dup_fixed),
            'sentence_samples': [{'text': k, 'lessons': v} for k, v in list(dup_sent.items())[:20]],
            'ngrams_30': len(dup_gram),
            'ngram_samples': [{'text': k, 'lessons': v} for k, v in list(dup_gram.items())[:20]],
            'images_reused_across_lessons': {k: v for k, v in dup_img.items()},
            'diagrams_reused_across_lessons': {k: v for k, v in dup_svg.items()},
        },
        'template_leftovers': template_hits,
        'totals': {
            'slides': sum(v['slides'] for v in per.values()),
            'quiz': sum(v['quiz'] for v in per.values()),
            'cases': sum(v['cases'] for v in per.values()),
            'summary_missing': sum(0 if v['summary_slide'] else 1 for v in per.values()),
            'legal_check_missing': sum(0 if v['legal_check'] else 1 for v in per.values()),
            'key_missing': sum(v['slides'] - v['keys'] for v in per.values()),
        },
    }

    out_json = os.path.join(ROOT, 'docs', 'edu-qa-2026-12-14-hire8.json')
    with open(out_json, 'w', encoding='utf-8') as f:
        json.dump(report, f, ensure_ascii=False, indent=1)

    print('%-3s %-42s %3s %3s %3s %4s %5s %5s %5s' % ('교시', '제목', '장', '퀴즈', '사례', '수치', '행동', '나레이션', '참고'))
    for no, v in per.items():
        print('%-3d %-42s %3d %3d %3d %4d %5d %5d %5d' % (
            no, v['title'][:42], v['slides'], v['quiz'], v['cases'], v['numbers'], v['action_lines'],
            v['narration_chars'], v['references']))
    print('---')
    print('콘텐츠 중복 문장:', len(dup_sent), '| 법정 고정표 문장(설계상 동일):', len(dup_fixed), '| 중복 30자 n-gram:', len(dup_gram))
    print('이미지 재사용:', report['duplicates']['images_reused_across_lessons'])
    print('도해 재사용:', report['duplicates']['diagrams_reused_across_lessons'])
    print('템플릿 잔재:', template_hits)
    print('핵심정리 누락:', report['totals']['summary_missing'], '| 법정체크 누락:', report['totals']['legal_check_missing'],
          '| 한줄 누락:', report['totals']['key_missing'])
    print('saved', out_json)
    return 0


if __name__ == '__main__':
    sys.exit(main())
