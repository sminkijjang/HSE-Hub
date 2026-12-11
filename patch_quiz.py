import io, re

p = 'scripts/apply_edu_quiz.py'
s = io.open(p, encoding='utf-8').read()

s = s.replace("""def pick_fact(board):
    \"\"\"교시의 핵심 사실 묶음.\"\"\"
    crit = (board.get('criteria') or [])
    rows = (board.get('rows') or [])
    stops = [speak(x) for x in (board.get('stop') or [])]
    case = board.get('case') or {}
    controls = board.get('controls') or []
    ppe = board.get('ppe') or []
    return crit, rows, stops, case, controls, ppe""",
"""def pick_fact(module):
    \"\"\"교시 안 여러 슬라이드에서 핵심 사실을 모은다(퀴즈 슬라이드에는 없음).\"\"\"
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
    return crit, rows, stops, case, controls, ppe""")

s = s.replace("""def build(board, ctx, seed):
    crit, rows, stops, case, controls, ppe = pick_fact(board)""",
"""def build(board, ctx, seed, module=None):
    crit, rows, stops, case, controls, ppe = pick_fact(module or {'slides': [{'board': board}]})""")

s = s.replace("""        'q': f"작업 중 {risk} 상태가 확인됐습니다. 가장 먼저 해야 할 조치는 무엇일까요?",""",
"""        'q': f"작업 중 {risk}{'' if risk.endswith(('상태', '경우')) else ' 상태'}가 확인됐습니다. 가장 먼저 해야 할 조치는 무엇일까요?",""")

s = s.replace("""                qs = build(b, {'course': title}, seed)""",
"""                qs = build(b, {'course': title}, seed, m)""")

io.open(p, 'w', encoding='utf-8').write(s)
print('patched quiz builder')
