import io, re

# ---------- narration: '자, 여러분, 자, ...' 중복 제거
p = 'scripts/gen_narration_story.py'
s = io.open(p, encoding='utf-8').read()
old = """    if pre.rstrip().endswith('자,') and core.startswith('자,'):
        pre = ''
    return pre + core"""
new = """    if pre.rstrip().endswith('자,') and core.startswith('자,'):
        core = core[2:].lstrip()
    elif pre.rstrip().endswith('자,') and core.startswith('자, '):
        core = core[3:].lstrip()
    return pre + core"""
assert old in s
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8').write(s)

# ---------- quiz: 측정 가능한 기준만 사용 + 비환경 중지 문구 처리
p = 'scripts/apply_edu_quiz.py'
s = io.open(p, encoding='utf-8').read()

s = s.replace("""def build(board, ctx, seed, module=None):""",
"""MEASURABLE = re.compile(r'(공기|산소|농도|음압|풍속|하중|온도|압력|간격|높이|깊이|기울기|거리|수평|경사|두께|전압|전류|소음|조도|습도|피피엠|미터|퍼센트|볼트|데시벨)')
NON_FIELD = re.compile(r'(교육|평가|서류|기록|훈련|이수)')


def build(board, ctx, seed, module=None):""")

s = s.replace("""    # Q1 — 이상 징후 상황에서의 첫 조치
    risk = (stops[0] if stops else (rows[0][3] if rows and len(rows[0]) > 3 else '기준을 벗어난 상태'))
    risk = speak(risk).replace(' 시 작업 중지', '').replace(' 시 보완 후 착수', '')
    q1 = {
        'q': f"작업 중 {risk}{'' if risk.endswith(('상태', '경우')) else ' 상태'}가 확인됐습니다. 가장 먼저 해야 할 조치는 무엇일까요?",""",
"""    # Q1 — 이상 징후 상황에서의 첫 조치
    risk = (stops[0] if stops else (rows[0][3] if rows and len(rows[0]) > 3 else '기준을 벗어난 상태'))
    risk = speak(risk).replace(' 시 작업 중지', '').replace(' 시 보완 후 착수', '')
    when = '작업 전 점검에서' if NON_FIELD.search(risk) else '작업 중'
    q1 = {
        'q': f"{when} {risk}{'' if risk.endswith(('상태', '경우')) else ' 상태'}가 확인됐습니다. 가장 먼저 해야 할 조치는 무엇일까요?", """.rstrip() + """\n""")

s = s.replace("""    # Q2 — 수치 기준 판단
    if crit:
        c = crit[0]""",
"""    # Q2 — 수치 기준 판단(측정 가능한 기준만)
    measurable = [c for c in crit if MEASURABLE.search(speak(c.get('k', ''))) and not NON_FIELD.search(speak(c.get('k', '')))]
    if measurable:
        c = measurable[0]""")

s = s.replace("""    else:
        q2 = {
            'q': "작업 전 점검값이 기준을 벗어났을 때 가장 옳은 판단은 무엇일까요?",
            'o': [
                '작업을 시작하지 않고 기준에 맞춘 뒤 다시 확인한다',
                '작업을 하면서 상태가 좋아지기를 기다린다',
                '보호구를 추가로 착용하고 그대로 시작한다',
                '점검값은 나중에 정리해서 기록한다',
            ],
            'a': 0,
            'x': "기준을 벗어난 상태로 시작하면 그 상태가 작업 내내 이어집니다. 맞춘 뒤 다시 확인하는 것이 유일한 순서입니다.",
        }""",
"""    else:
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
        }""")
io.open(p, 'w', encoding='utf-8').write(s)
print('ok')
