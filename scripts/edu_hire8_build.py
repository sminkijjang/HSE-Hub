#!/usr/bin/env python3
"""채용 시 안전보건교육 1~8교시 — 강의 원고(.txt) → 플레이어 데이터(.json)

왜 이 스크립트를 쓰나
  · 강의 원고를 사람이 읽고 고치기 쉬운 텍스트로 두고, 플레이어가 읽는 JSON은 기계가 만든다.
  · 화면(cue)과 음성(narration)이 1:1이 되도록, 나레이션은 큐 문장을 그대로 이어 붙여 만든다.
    (음성이 말하지 않는 문구를 화면에 두지 않고, 화면에 없는 문장을 음성에 넣지 않는다)

원고 형식 (content/hire8/l1.txt)
  @lesson 1
  @title 법이 요구하는 최소선
  @sub   산업안전보건법령 및 산업재해보상보험 제도
  @goal  내 작업에 걸린 조문을 찾아 오늘 할 일을 한 문장으로 말할 수 있다.
  @minutes 50
  @items ④ 산업안전보건법령 및 산업재해보상보험 제도
  @ref   산업안전보건법 제29조·제6조|국가법령정보센터|https://www.law.go.kr/법령/산업안전보건법
  @notice 이 교육은 HSE Insight Hub 자체 제작 교안입니다...
  @slide orient | 학습목표 | 제1교시 — 법이 요구하는 최소선
  @key  법은 최소선, 기록은 증거다.
  @c    제1교시 시작 | 제1교시입니다. 오늘은 조문을 외우는 시간이 아닙니다.
  @photo assets/edu/plana/scene-orientation.webp | 강사가 ... 장면 | 첫날 교육 장면입니다. | 교육용 이미지
  @vis  steps | 안전보건법의 세 기둥 | 사업주 의무|교육·기준·기록|2; 근로자 의무|기준 준수|3
  @vnote 한 칸이 비면 나머지가 무너집니다.
  @table 항목|기준|근거
  @row  채용 시 교육|8시간|시행규칙 별표 4|2
  @ox   문장|O|해설
  @quiz 문제|보기1;보기2;보기3|1|해설

쓰는 법
  python3 scripts/edu_hire8_build.py                 # 전체 8교시 빌드 + 품질 점검
  python3 scripts/edu_hire8_build.py --lesson 1      # 1교시만
"""
import argparse, glob, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'content/hire8')
OUT = os.path.join(ROOT, 'data/edu/hire8')

KINDS = {
    'orient': '학습목표', 'law': '법령', 'tech': '기준', 'scene': '현장', 'risk': '위험',
    'diagram': '도해', 'case': '사고사례', 'ppe': '보호구', 'emergency': '긴급조치',
    'practice': '판단 연습', 'quiz': '확인 퀴즈', 'summary': '핵심 정리', 'data': '숫자',
}

COURSE = {
    'id': 'hire8',
    'title': '채용 시 안전보건교육',
    'short': '채용 시 교육',
    'hours': 8,
    'law': '산업안전보건법 제29조 · 시행규칙 별표 4·별표 5 제1호 다목',
    'items11': [
        '산업안전 및 산업재해 예방(화재·폭발 사고 발생 시 대피 포함)',
        '산업보건 및 건강장해 예방',
        '위험성평가',
        '산업안전보건법령 및 산업재해보상보험 제도',
        '직무스트레스 예방 및 관리',
        '직장 내 괴롭힘·고객의 폭언 등으로 인한 건강장해 예방 및 관리',
        '기계·기구의 위험성과 작업의 순서 및 동선',
        '작업 개시 전 점검',
        '정리정돈 및 청소',
        '사고 발생 시 긴급조치',
        '물질안전보건자료',
    ],
}

# 교시별 담당 항목 (원고 @items 와 별개로 자동 표기)
ATTRIB = {
    1: ['산업안전보건법령 및 산업재해보상보험 제도'],
    2: ['위험성평가', '기계·기구의 위험성과 작업의 순서 및 동선'],
    3: ['작업 개시 전 점검'],
    4: ['정리정돈 및 청소'],
    5: ['산업보건 및 건강장해 예방', '직무스트레스 예방 및 관리',
        '직장 내 괴롭힘·고객의 폭언 등으로 인한 건강장해 예방 및 관리'],
    6: ['물질안전보건자료'],
    7: ['산업안전 및 산업재해 예방(화재·폭발 사고 발생 시 대피 포함)'],
    8: ['사고 발생 시 긴급조치'],
}


def fail(msg):
    print('  ✗', msg)
    return 1


def parse(path):
    meta, refs, slides = {}, [], []
    cur = None
    with open(path, encoding='utf-8') as f:
        for raw in f:
            line = raw.rstrip('\n')
            if not line.strip() or line.lstrip().startswith('#'):
                continue
            if not line.startswith('@'):
                if cur is not None:
                    cur['_free'].append(line.strip())
                continue
            head, _, body = line[1:].partition(' ')
            head = head.strip()
            body = body.strip()
            if head == 'lesson':
                meta['no'] = int(body)
            elif head in ('title', 'sub', 'goal', 'minutes', 'items', 'notice', 'wrap'):
                meta[head] = body
            elif head == 'ref':
                refs.append([x.strip() for x in body.split('|')])
            elif head == 'slide':
                parts = [x.strip() for x in body.split('|')]
                kind = parts[0]
                cur = {
                    'kind': kind,
                    'kindLabel': parts[1] if len(parts) > 1 and parts[1] else KINDS.get(kind, ''),
                    'title': parts[2] if len(parts) > 2 else '',
                    'key': '', 'cues': [], 'photo': None, 'visual': None, 'table': None,
                    'ox': [], 'quiz': [], '_free': [],
                }
                slides.append(cur)
            elif cur is None:
                continue
            elif head == 'key':
                cur['key'] = body
            elif head == 'c':
                lab, _, sent = body.partition('|')
                cur['cues'].append([lab.strip(), sent.strip()])
            elif head == 'photo':
                p = [x.strip() for x in body.split('|')]
                cur['photo'] = {
                    'src': p[0],
                    'alt': p[1] if len(p) > 1 else '',
                    'caption': p[2] if len(p) > 2 else '',
                    'tag': p[3] if len(p) > 3 and p[3] else '교육용 이미지',
                }
            elif head == 'vis':
                p = [x.strip() for x in body.split('|')]
                items = []
                for spec in ('|'.join(p[2:])).split(';'):
                    spec = spec.strip()
                    if not spec:
                        continue
                    f2 = [x.strip() for x in spec.split('|')]
                    items.append({
                        'label': f2[0],
                        'desc': f2[1] if len(f2) > 1 else '',
                        'cue': int(f2[2]) if len(f2) > 2 and f2[2] else None,
                    })
                cur['visual'] = {'type': p[0], 'title': p[1] if len(p) > 1 else '', 'items': items}
            elif head == 'vnote':
                if cur.get('visual') is not None:
                    cur['visual']['note'] = body
            elif head == 'table':
                cur['table'] = {'head': [x.strip() for x in body.split('|')], 'rows': []}
            elif head == 'row':
                p = [x.strip() for x in body.split('|')]
                cur['table']['rows'].append({
                    'cells': p[:len(cur['table']['head'])],
                    'cue': int(p[len(cur['table']['head'])]) if len(p) > len(cur['table']['head']) and p[-1] else None,
                })
            elif head == 'ox':
                p = [x.strip() for x in body.split('|')]
                cur['ox'].append({'q': p[0], 'a': (p[1].upper() == 'O') if len(p) > 1 else True,
                                  'x': p[2] if len(p) > 2 else ''})
            elif head == 'quiz':
                p = [x.strip() for x in body.split('|')]
                opts = [x.strip() for x in p[1].split(';') if x.strip()]
                cur['quiz'].append({'q': p[0], 'o': opts,
                                    'a': int(p[2]) if len(p) > 2 and p[2].isdigit() else 0,
                                    'x': p[3] if len(p) > 3 else ''})
    return meta, refs, slides


def build(slides, meta):
    out = []
    for i, sl in enumerate(slides, 1):
        narration = ' '.join(c[1] for c in sl['cues']).strip()
        s = {
            'no': i,
            'kind': sl['kind'],
            'kindLabel': sl['kindLabel'],
            'title': sl['title'],
            'key': sl['key'],
            'cues': [c for c in sl['cues']],
            'chunks': [c[1] for c in sl['cues']],
            'narration': narration,
        }
        if sl['photo']:
            s['photo'] = sl['photo']
        if sl['visual']:
            v = sl['visual']
            v['items'] = [dict(it, n=j + 1) for j, it in enumerate(v['items'])]
            s['visual'] = v
        if sl['table']:
            s['table'] = sl['table']
        if sl['ox']:
            s['ox'] = sl['ox']
        if sl['quiz']:
            s['quiz'] = sl['quiz']
        out.append(s)
    return out


def norm(s):
    return re.sub(r'[\s\W_]+', '', s)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--lesson', type=int)
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    files = sorted(glob.glob(os.path.join(SRC, 'l*.txt')))
    if not files:
        sys.exit('원고가 없습니다: content/hire8/l*.txt')
    err = 0
    index_lessons = []
    all_sent, all_sent_no = {}, {}
    all_photo = {}
    # 한 교시를 여러 파일(l1.txt + l1b.txt …)로 나눠 쓸 수 있게 교시별로 모은다
    grouped = {}
    for path in files:
        meta_i, refs_i, raw_i = parse(path)
        no_i = meta_i.get('no')
        g = grouped.setdefault(no_i, {'meta': {}, 'refs': [], 'slides': []})
        g['meta'].update(meta_i)
        g['refs'].extend(refs_i)
        g['slides'].extend(raw_i)
    for no in sorted(grouped):
        g = grouped[no]
        meta, refs, raw_slides = g['meta'], g['refs'], g['slides']
        if args.lesson and no != args.lesson:
            continue
        slides = build(raw_slides, meta)
        chars = sum(len(s['narration']) for s in slides)
        print(f'제{no}교시 {meta.get("title")} — 슬라이드 {len(slides)}장 · 나레이션 {chars:,}자 '
              f'(약 {chars/395:.0f}분 · 1.0배속 기준)')
        # 점검
        for s in slides:
            if s['kind'] in ('orient', 'law', 'tech', 'diagram', 'case', 'practice', 'quiz', 'summary') and not s['key']:
                err += fail(f'제{no}교시 {s["no"]}장: @key 없음')
            if len(s['cues']) < 3 and s['kind'] not in ('quiz',):
                err += fail(f'제{no}교시 {s["no"]}장: 큐가 {len(s["cues"])}개뿐 (최소 3)')
            for (lab, sent) in s['cues']:
                k = norm(sent)
                if len(k) < 8:
                    err += fail(f'제{no}교시 {s["no"]}장: 문장이 너무 짧음 "{sent}"')
                if k in all_sent:
                    err += fail(f'제{no}교시 {s["no"]}장: 문장 중복 ({all_sent[k]}) "{sent[:40]}"')
                else:
                    all_sent[k] = f'제{no}교시 {s["no"]}장'
            if s.get('photo'):
                src = s['photo']['src']
                if src in all_photo:
                    err += fail(f'제{no}교시 {s["no"]}장: 사진 중복 ({all_photo[src]}) {src}')
                else:
                    all_photo[src] = f'제{no}교시 {s["no"]}장'
                if not os.path.exists(os.path.join(ROOT, src)):
                    err += fail(f'제{no}교시 {s["no"]}장: 사진 파일 없음 {src}')
            if s['kind'] == 'quiz':
                if len(s.get('quiz', [])) < 4:
                    err += fail(f'제{no}교시 {s["no"]}장: 퀴즈 문항 {len(s.get("quiz", []))}개 (4개 필요)')
            if s['kind'] == 'practice' and len(s.get('ox', [])) < 3:
                err += fail(f'제{no}교시 {s["no"]}장: OX {len(s.get("ox", []))}개 (3개 이상)')
            if '8개 항목' in json.dumps(s, ensure_ascii=False) or '8개항목' in json.dumps(s, ensure_ascii=False):
                err += fail(f'제{no}교시 {s["no"]}장: "8개 항목" 표기 금지')

        data = {
            'version': '2026-12-16-hire8-v2',
            'course': COURSE,
            'lesson': {
                'no': no,
                'title': meta.get('title', ''),
                'sub': meta.get('sub', ''),
                'goal': meta.get('goal', ''),
                'minutes': int(meta.get('minutes', 50)),
                'items': ATTRIB.get(no, [meta.get('items', '')]),
                'itemsLine': meta.get('items', ''),
                'notice': meta.get('notice', ''),
                'refs': refs,
            },
            'audio': {'dir': f'assets/audio/hire8/l{no}', 'voices': [
                {'id': 'f', 'label': '여성', 'name': '선희', 'tone': '부드러운 중간톤'},
                {'id': 'm', 'label': '남성', 'name': '인준', 'tone': '부드러운 중간톤'},
            ]},
            'slides': slides,
        }
        # 같은 문장이면 이미 만든 음성 타임라인을 그대로 살린다(다시 합성하지 않음)
        out_path = os.path.join(OUT, f'l{no}.json')
        import hashlib
        side_path = os.path.join(ROOT, f'assets/audio/hire8/l{no}/audio.json')
        side = {}
        if os.path.exists(side_path):
            try:
                side = json.load(open(side_path, encoding='utf-8'))
            except Exception:
                side = {}
        for s in slides:
            ent = side.get(str(s['no']))
            h = hashlib.sha1(('|'.join(s.get('chunks') or [])).encode()).hexdigest()[:16]
            if ent and ent.get('hash') == h and ent.get('audio'):
                s['audio'] = ent['audio']
                s['audioMeta'] = ent.get('audioMeta', {})
        if os.path.exists(out_path):
            try:
                old_data = json.load(open(out_path, encoding='utf-8'))
                old_by_no = {s['no']: s for s in old_data.get('slides', [])}
                kept = 0
                for s in slides:
                    o = old_by_no.get(s['no'])
                    if o and o.get('narration') == s['narration'] and o.get('audio'):
                        s['audio'] = o['audio']
                        if o.get('audioMeta'):
                            s['audioMeta'] = o['audioMeta']
                        kept += 1
                if kept:
                    print(f'  · 기존 음성 타임라인 유지 {kept}장')
            except Exception as e:
                print('  · 기존 데이터 유지 실패:', e)
        with open(out_path, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
        # 기존 음성 타임라인 유지(재빌드 시)
        index_lessons.append({
            'no': no, 'title': meta.get('title', ''), 'sub': meta.get('sub', ''),
            'goal': meta.get('goal', ''), 'minutes': int(meta.get('minutes', 50)),
            'slides': len(slides), 'chars': chars,
            'narrationMin': round(chars / 395, 1),
        })

    if not args.lesson:
        idx_path = os.path.join(OUT, 'index.json')
        old = {}
        if os.path.exists(idx_path):
            old = json.load(open(idx_path, encoding='utf-8'))
            built = {nl['no'] for nl in index_lessons}
            for l in old.get('lessons', []):
                if l['no'] not in built:          # 아직 원고를 쓰지 않은 교시는 목록에 남긴다
                    index_lessons.append(l)
                    continue
                for nl in index_lessons:
                    if nl['no'] == l['no']:
                        nl['narrationMin'] = l.get('narrationMin', nl['narrationMin'])
                        nl['audioMin'] = l.get('audioMin')
                        nl['audioMinM'] = l.get('audioMinM')
        idx = {
            'version': '2026-12-16-hire8-v2',
            'course': COURSE,
            'lessons': sorted(index_lessons, key=lambda x: x['no']),
            'audio': {'voices': [{'id': 'f', 'label': '여성', 'name': '선희'},
                                 {'id': 'm', 'label': '남성', 'name': '인준'}]},
        }
        with open(idx_path, 'w', encoding='utf-8') as f:
            json.dump(idx, f, ensure_ascii=False, indent=1)
        print('index.json 갱신 —', len(idx['lessons']), '교시')
    return 1 if err else 0


if __name__ == '__main__':
    sys.exit(main())
