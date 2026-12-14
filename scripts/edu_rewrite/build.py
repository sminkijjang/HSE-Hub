# -*- coding: utf-8 -*-
"""채용 시 교육 8교시 재작성 빌더 — data/edu/common.json 의 hire8 모듈을 교체한다.

사용: python3 scripts/edu_rewrite/build.py [--check]
- 고정 위치: 1번 슬라이드(학습목표) / 2번(법정 요구사항 체크) / 마지막-1번(핵심 정리) / 마지막(퀴즈)
- 모든 슬라이드 board.key 에 '이 장에서 남길 한 줄'을 넣는다.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)

import extras  # noqa: E402

LESSON_MODULES = []
for n in range(1, 9):
    mod = __import__('hire8_l%d' % n)
    LESSON_MODULES.append(mod.LESSON)

LEGAL_TITLE = '법정 요구사항 체크 — 이 교시가 채우는 별표 4·5'
LEGAL_KEY = {
 1: '교육은 대상·시간·내용·방법·기록이 함께 맞아야 인정된다.',
 2: '재해 유형 교육도 법정 시간과 기록 안에 있어야 한다.',
 3: '보건·직무스트레스·괴롭힘은 각각 다른 별표 항목이다.',
 4: '교육 기록과 평가 기록은 서로 다른 서류다.',
 5: '기계 교육은 위험성과 작업 순서·동선을 함께 담아야 한다.',
 6: '점검표와 청소 기록이 이 교시의 증빙이다.',
 7: '긴급조치는 대피·구조·응급처치·보고까지 한 흐름이다.',
 8: 'MSDS는 게시와 교육이 별개 의무다.',
}
PASS_RULE = {
 1: '4문항 중 3문항 이상 정답이면 교시 완료',
 2: '4문항 중 3문항 이상 맞히면 이수 처리',
 3: '3문항 이상 정답 시 다음 교시로 진행',
 4: '4문항 중 3문항 이상 정답이면 통과입니다',
 5: '세 문항 이상 맞히면 이수입니다',
 6: '4문항 중 3문항 이상 정답 시 완료',
 7: '3문항 이상 정답이면 이수',
 8: '4문항 중 3문항 이상이면 교시 완료',
}
LEGAL_LEAD = {
 1: '교육이 인정되려면 “무엇을 가르쳤나”만으로는 부족합니다. 누구에게, 몇 시간, 어떤 내용을, 어떤 방법으로, 무엇으로 남겼는지가 함께 맞아야 합니다. 이 교시가 채우는 항목부터 봅니다.',
 2: '사고 유형과 발생 원리는 별표 5의 “산업안전 및 산업재해 예방” 항목에 해당합니다. 같은 항목이라도 교육 시간과 기록이 맞지 않으면 이행으로 인정되지 않습니다.',
 3: '보건 교육은 별표 5에서 산업보건·직무스트레스·괴롭힘으로 따로 정해져 있습니다. 이 교시는 그 세 항목을 담당합니다. 시간과 기록 기준을 함께 확인하세요.',
 4: '위험성평가는 별표 5의 독립된 교육 항목입니다. “교육했다”는 기록과 “평가했다”는 기록은 서로 다른 서류입니다. 이 교시에서 둘을 구분합니다.',
 5: '기계·기구 교육은 위험성과 작업 순서·동선을 함께 다뤄야 합니다. 위험 종류만 나열하면 별표 5의 항목을 채웠다고 보기 어렵습니다.',
 6: '작업 개시 전 점검과 정리정돈은 별표 5에 각각 항목으로 있습니다. 이 교시는 두 항목을 함께 담당합니다. 점검표와 청소 기록이 증빙입니다.',
 7: '긴급조치는 화재·폭발 시 대피를 포함합니다. 이 교시는 대피·구조·응급처치·보고를 한 흐름으로 다룹니다. 보고 시기도 법정 기준입니다.',
 8: 'MSDS 교육은 별표 5의 “물질안전보건자료에 관한 사항”입니다. 게시·비치와 교육은 별개 의무입니다. 이 교시는 읽는 방법과 기록을 함께 다룹니다.',
}
LEGAL_NARR = {
 1: '시작 전에 법정 요구사항을 봅니다. 대상, 시간, 내용, 방법, 기록. 이 교시가 별표 5의 어느 항목을 채우는지도 적어 두었습니다.',
 2: '법정 체크입니다. 재해 유형과 발생 원리는 산업안전·재해예방 항목에 들어갑니다. 시간과 기록이 함께 맞아야 이행입니다.',
 3: '법정 체크입니다. 산업보건, 직무스트레스, 괴롭힘은 별표 5에서 따로 정한 항목입니다. 이 교시가 그 셋을 담당합니다.',
 4: '법정 체크입니다. 위험성평가는 교육 항목이면서 동시에 별도 의무입니다. 교육 기록과 평가 기록을 구분해서 남겨야 합니다.',
 5: '법정 체크입니다. 기계·기구는 위험성과 작업 순서·동선을 함께 가르쳐야 합니다. 위험 이름만 나열하면 부족합니다.',
 6: '법정 체크입니다. 작업 개시 전 점검과 정리정돈은 각각 별도 항목입니다. 점검표와 청소 기록이 증빙이 됩니다.',
 7: '법정 체크입니다. 긴급조치는 대피를 포함합니다. 구조, 응급처치, 보고까지 한 흐름으로 봅니다.',
 8: '법정 체크입니다. MSDS는 게시와 교육이 별개입니다. 읽는 방법을 가르쳤는지가 핵심입니다.',
}
SUMMARY_NARR = {
 1: '오늘 남길 것은 세 가지입니다. 교육 일지, 현장 허가서, 중지 후 보고. 퇴근 전에 하나씩 확인해 보세요.',
 2: '오늘 남길 것은 세 가지입니다. 유형 구분, 에너지 격리, 아차사고 기록. 내일 아침 TBM에서 유형부터 말해 보세요.',
 3: '오늘 남길 것은 세 가지입니다. 물과 그늘, 20분 휴식, 증상자 곁에 있기. 더위가 오기 전에 준비하세요.',
 4: '오늘 남길 것은 세 가지입니다. 작업 쪼개기, 작업자 참여, 담당과 기한. 내 작업 하나로 바로 해 보세요.',
 5: '오늘 남길 것은 세 가지입니다. 방호장치 시험, 운전정지·잠금, 불편하면 보고. 내 설비에서 하나씩 확인하세요.',
 6: '오늘 남길 것은 세 가지입니다. 5분 걷기, 통로 비우기, 위험구역 통제. 내일 아침 5분부터 바꿔 보세요.',
 7: '오늘 남길 것은 세 가지입니다. 비상설비 위치, 119 먼저, 무호흡 진입 금지. 오늘 퇴근 전에 위치를 확인하세요.',
 8: '오늘 남길 것은 세 가지입니다. MSDS 네 항목, 소분 라벨, 경보 대응. 오늘 쓰는 물질부터 읽어 보세요.',
}
SUMMARY_TITLE = '이 교시 핵심 정리 — 꼭 기억할 것 / 오늘부터 할 것'
SUMMARY_KEY = {
 1: '오늘 남길 것 — 교육일지, 현장 허가서, 중지 후 보고.',
 2: '오늘 남길 것 — 유형 구분, 에너지 격리, 아차사고 기록.',
 3: '오늘 남길 것 — 물과 그늘, 20분 휴식, 증상자 곁.',
 4: '오늘 남길 것 — 작업 쪼개기, 작업자 참여, 담당과 기한.',
 5: '오늘 남길 것 — 방호 시험, 운전정지·잠금, 불편하면 보고.',
 6: '오늘 남길 것 — 5분 걷기, 통로 비우기, 위험구역 통제.',
 7: '오늘 남길 것 — 비상설비 위치, 119 먼저, 무호흡 진입 금지.',
 8: '오늘 남길 것 — MSDS 네 항목, 소분 라벨, 경보 대응.',
}
QUIZ_KEY = {
 1: '판단을 묻는 네 문항, 세 문항이면 이수.', 2: '유형과 기준을 묻는 네 문항.', 3: '보건 수치와 응급조치 네 문항.',
 4: '평가 절차와 사례 네 문항.', 5: '방호와 운전정지 네 문항.', 6: '점검과 적재 네 문항.',
 7: '구조와 응급처치 네 문항.', 8: 'MSDS와 누출 대응 네 문항.',
}


def legal_slide(no):
    rows = []
    for k, subject, how, base in extras.LEGAL_ROWS:
        v = how
        if k == '교육내용':
            v = extras.CONTENT[no]
        rows.append({'k': k, 'v': v, 'b': base})
    return {
        'kind': 'tech',
        'title': LEGAL_TITLE,
        'board': {
            'key': LEGAL_KEY[no],
            'lead': LEGAL_LEAD[no],
            'criteria': rows,
            'guides': [
                {'code': '산업안전보건법 제29조 — 근로자 안전보건교육'},
                {'code': '시행규칙 제26조·별표 4(시간)·별표 5(내용)'},
                {'code': '안전보건교육규정(고용노동부 고시) — 교육방법·강사·일지'},
            ],
            'note': '별표 5의 채용 시 교육 11개 항목을 8교시가 나눠 담당합니다. 이 교시 담당: ' + extras.CONTENT[no] + '. 특별교육을 실시하면 채용 시 교육을 실시한 것으로 봅니다(시행규칙 제26조제1항). 교육일지의 법정 보존 연수는 없고(산안법 제164조), 과태료 제척기간 5년(질서위반행위규제법 제15조①)을 고려해 고용노동부는 최소 5년 보존을 권고합니다.',
        },
        'narration': LEGAL_NARR[no],
    }


def summary_slide(no):
    s = extras.SUMMARY[no]
    return {
        'kind': 'objectives',
        'title': SUMMARY_TITLE,
        'board': {
            'key': SUMMARY_KEY[no],
            'goals': s['goals'],
            'law': s['law'],
        },
        'narration': SUMMARY_NARR[no],
    }


PATCH = {
 2: [('case1', 'svg', None)],                 # guard 는 5교시 도해로 양보
 3: [('ppe', 'image', None)],                 # respirator 는 8교시로
 4: [('pre', 'svg', None)],                   # flow 는 1교시로
 5: [('ppe', 'image', None)],                 # ppe.webp 는 1교시로
 7: [('pre', 'svg', 'rescue')],               # 구조 도해로 교체(응급흐름 중복 제거)
}


def build():
    path = os.path.join(ROOT, 'data', 'edu', 'common.json')
    data = json.load(open(path, encoding='utf-8'))
    hire = data['courses']['hire8']
    mods = []

    for lesson in LESSON_MODULES:
        no = lesson['no']
        authored = lesson['slides']
        keys = extras.KEYS[no]
        if len(authored) != len(keys):
            raise SystemExit('lesson %d: slides %d != keys %d' % (no, len(authored), len(keys)))

        slides = []
        for i, sl in enumerate(authored):
            sl = json.loads(json.dumps(sl, ensure_ascii=False))
            sl['board']['key'] = keys[i]
            slides.append(sl)

        # 고정 위치 삽입: 1번(학습목표) 다음 = 법정 요구사항 체크, 마지막 퀴즈 앞 = 핵심 정리
        for kind, field, val in PATCH.get(no, []):
            for sl in slides:
                if sl['kind'] == kind:
                    if val is None:
                        sl['board'].pop(field, None)
                    else:
                        sl['board'][field] = val
        slides.insert(1, legal_slide(no))
        quiz_idx = len(slides) - 1
        if slides[quiz_idx]['kind'] != 'quiz':
            raise SystemExit('lesson %d: 마지막 슬라이드가 quiz가 아닙니다' % no)
        slides.insert(quiz_idx, summary_slide(no))
        for sl in slides:
            if sl['kind'] == 'quiz':
                sl['board']['pass_rule'] = PASS_RULE[no]
                sl['board']['key'] = QUIZ_KEY[no]

        nchars = sum(len(sl.get('narration', '')) for sl in slides)
        time_plan = {
            'narrationChars': nchars,
            'narrationMin': round(nchars / 330.0, 1),
            'quizMin': 10,
            'note': '나레이션은 1.0배속 기준 분량입니다. 법정 1교시(50분)는 나레이션 + 강사 진행(슬라이드 질문·현장 적용·퀴즈 해설)으로 채웁니다.',
        }
        mods.append({
            'time_plan': time_plan,
            'no': no,
            'title': lesson['title'],
            'minutes': 60,
            'goal': lesson['goal'],
            'difficulty': lesson['difficulty'],
            'legalmapping': extras.CONTENT[no],
            'reference': lesson['reference'],
            'slides': slides,
        })

    hire['modules'] = mods
    hire['goal'] = '채용 시 교육 8시간 — 신규자가 첫날 알아야 할 위험·행동·기록'
    hire['difficulty'] = '근로자(법정 기본)'
    hire['benchmark_note'] = extras.REFERENCES_NOTE
    hire['version'] = '2026-12-14-rewrite-v1'
    data['version'] = '2026-12-14-rewrite-v1'

    if '--check' in sys.argv:
        for m in mods:
            print(m['no'], len(m['slides']), m['title'], '| keys', sum(1 for s in m['slides'] if s['board'].get('key')))
        return

    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    print('wrote', path)
    for m in mods:
        print(' lesson %d: %d slides' % (m['no'], len(m['slides'])))


if __name__ == '__main__':
    build()
