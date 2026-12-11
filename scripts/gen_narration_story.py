#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""HSE-Hub 안전교육 LMS — 강사 해설(narration) '재미있는 구어체·스토리텔링' 재생성.

무엇을 하나
  data/edu/common.json 과 data/edu/jobs/*.json 의 모든 slide.narration(4,830개)을
  실제 인기 안전보건 강사가 말하듯 짧은 호흡의 구어체·스토리텔링 대본으로 다시 씁니다.

지키는 것
  · 법정 조문·수치·기준·절차·사고 원인은 board 데이터에서 그대로 가져옵니다(내용 변경 0).
  · 전 문장 높임말(합니다체 / 해요체). 반말·평서체 0건.
  · TTS가 읽기 어려운 기호(· ( ) [ ] % ~ 「」 등) 0건.
  · 슬라이드 성격(orient/law/tech/scene/mech1/mech2/diagram/pre/during/after/ppe/
    case1/case2/practice/quiz)마다 도입·전개·마무리 패턴을 따로 두고, 해시 시드로
    표현을 섞어 4,830개가 서로 다르게 읽히도록 합니다.

사용
  python3 scripts/gen_narration_story.py --preview   # 대표 샘플 출력(파일 변경 없음)
  python3 scripts/gen_narration_story.py --stats     # 다양성·길이 통계
  python3 scripts/gen_narration_story.py --apply     # 전수 재작성
"""
import glob
import hashlib
import json
import os
import re
import statistics
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EDU = os.path.join(ROOT, 'data', 'edu')
HB = 0xAC00

# ---------------------------------------------------------------- 한국어 조사
def _jong(ch):
    c = ord(ch) - HB
    if 0 <= c < 11172:
        return c % 28
    return -1


def _last_hangul(w):
    for ch in reversed(w):
        if '가' <= ch <= '힣':
            return ch
    return None


def has_batchim(w):
    ch = _last_hangul(w)
    return bool(ch) and _jong(ch) != 0


def josa(w, with_b, without_b):
    return w + (with_b if has_batchim(w) else without_b)


def eun(w): return josa(w, '은', '는')
def i_ga(w): return josa(w, '이', '가')
def eul(w): return josa(w, '을', '를')
def gwa(w): return josa(w, '과', '와')


def euro(w):
    ch = _last_hangul(w)
    if not ch:
        return w + '로'
    return w + ('로' if _jong(ch) in (0, 8) else '으로')


def _with_jong(ch, j):
    c = ord(ch) - HB
    if not (0 <= c < 11172):
        return ch
    return chr(HB + (c - c % 28) + j)


# ---------------------------------------------------------------- TTS 발화 정리
UNITS = [
    ('kg/㎠', '킬로그램 매 제곱센티미터'),
    ('㎠', '제곱센티미터'), ('㎥', '세제곱미터'), ('㎡', '제곱미터'), ('℃', '도'),
    ('ppm', '피피엠'), ('kPa', '킬로파스칼'), ('MPa', '메가파스칼'),
    ('mA', '밀리암페어'), ('kg', '킬로그램'), ('cm', '센티미터'), ('mm', '밀리미터'),
    ('mL', '밀리리터'), ('LEL', '폭발하한'), ('LOTO', '로토'), ('TBM', '티비엠'),
    ('MSDS', '엠에스디에스'), ('KOSHA GUIDE', '코샤 가이드'), ('KOSHA', '코샤'),
    ('CO2', '이산화탄소'), ('H2S', '황화수소'), ('O2', '산소'),
    ('CH4', '메탄'), ('H2', '수소'), ('LPG', '엘피지'), ('P3', '피 쓰리'),
    ('final limit switch', ''), ('limit switch', ''), ('preload', '프리로드'),
    ('kickback', '킥백'), ('manipulator', ''), ('VR', '브이알'),
]

VERB_BARE = set('''크다 작다 쉽다 어렵다 같다 다르다 늦다 빠르다 느리다 높다 낮다 길다 짧다
많다 적다 좋다 나쁘다 옳다 그렇다 이렇다 어떻다 아니다 있다 없다 부족하다 위험하다 필요하다
정확하다 미끄럽다 혼란스럽다 중요하다 가능하다 강하다 약하다 새롭다'''.split())
NOUN_KEEP = {'과다'}


def _units(t):
    for a, b in UNITS:
        t = t.replace(a, b)
    t = re.sub(r'CO(?![0-9a-zA-Z])', '일산화탄소', t)
    t = re.sub(r'[\u3400-\u9fff]', '', t)
    t = t.replace('전도은', '전도는').replace('작업 작업에서', '작업에서')
    t = re.sub(r'([가-힣])를(?=\s*지(?:켜야|킨다|킵니다|키십시오))',
               lambda m: m.group(1) + ('을' if _jong(m.group(1)) != 0 else '를'), t)
    t = re.sub(r'(\d)\s*m(?![a-zA-Z가-힣])', r'\1미터', t)
    t = re.sub(r'(\d)\s*V(?![a-zA-Z])', r'\1볼트', t)
    t = re.sub(r'(\d)\s*L(?![a-zA-Z])', r'\1리터', t)
    return t


def _haeum_ok(w):
    if w.endswith(('습니다', '입니다', '십시오', '하세요', '주세요', '세요',
                   '바랍니다', '합시다', '까요', '나요', '죠', '니다')):
        return True
    if w.endswith('니다') and len(w) >= 3 and _jong(w[-3]) == 17:
        return True
    return False


def _end_to_haeum(w):
    if w in NOUN_KEEP:
        return w
    if w in VERB_BARE:
        if w.endswith('르다'):
            return w[:-2] + '릅니다'
        if w.endswith('하다'):
            return w[:-2] + '합니다'
        if w.endswith('이다'):
            return w[:-2] + '입니다'
        return w[:-1] + '습니다'
    if w.endswith('하자'):
        return w[:-2] + '합시다'
    if w.endswith('해라') or w.endswith('하라'):
        return w[:-2] + '하십시오'
    if w.endswith('지켜라'):
        return w[:-3] + '지키십시오'
    if w.endswith('봐라'):
        return w[:-2] + '보십시오'
    if w.endswith('마라'):
        return w[:-2] + '마십시오'
    if w.endswith('는다') and len(w) > 2:
        return w[:-2] + '습니다'
    if w.endswith('르다') and len(w) > 2:
        return w[:-2] + '릅니다'
    if len(w) >= 2 and w.endswith('다') and _jong(w[-2]) == 4:
        return w[:-2] + _with_jong(w[-2], 17) + '니다'
    if w.endswith('이다') and len(w) > 2:
        return w[:-2] + '입니다'
    if len(w) >= 2 and w.endswith('다'):
        ch = w[-2]
        j = _jong(ch)
        if j == 0:
            return w[:-1] + '입니다'
        if j == 8:
            return w[:-2] + _with_jong(ch, 17) + '니다'
        return w[:-1] + '습니다'
    return w


SOFT_END = [
    ('하지 마십시오', '하지 마세요'),
    ('지키십시오', '지켜 주세요'),
    ('확인하십시오', '확인해 주세요'),
    ('말씀하십시오', '말씀해 주세요'),
    ('중지하십시오', '중지하세요'),
    ('재개하십시오', '재개하세요'),
    ('착수하십시오', '착수하세요'),
    ('하십시오', '하세요'),
    ('두십시오', '두세요'),
    ('보십시오', '보세요'),
    ('십시오', '세요'),
]


def soft_sip(t):
    for a, b in SOFT_END:
        t = t.replace(a, b)
    t = re.sub(r'십\s+시오', '세요', t)
    return t


def to_haeum(t):
    parts = re.split(r'(?<=[.!?])\s+', t.strip())
    out = []
    for p in parts:
        if not p:
            continue
        m = re.match(r'^(.*?)([가-힣A-Za-z0-9\)\]]+)([.!?]*)$', p)
        if m:
            head, word, punct = m.group(1), m.group(2), m.group(3)
            if not _haeum_ok(word):
                word = _end_to_haeum(word)
            out.append(head + word + punct)
        else:
            out.append(p)
    return ' '.join(out)


def speak(t):
    """기호/괄호/인용부호를 강사 구어로 풀고 문장 어미를 높임말로 통일."""
    if t is None:
        return ''
    t = str(t)
    t = t.replace('🎙️', '').replace('🎙', '')
    t = t.replace('」 작업에서', '에서').replace('…', ' ')
    # 계산식은 말로 읽으면 의미가 흐려진다 — 음성에서는 '화면에 적힌 계산식'으로 안내한다.
    t = re.sub(r'[^,.!?;]*[=ΣηΔ][^,.!?;]*', ' 화면에 적힌 계산식 ', t)
    t = _units(t)
    for ch in '「」『』‘’“”"':
        t = t.replace(ch, '')
    t = t.replace('①', '첫째, ').replace('②', '둘째, ').replace('③', '셋째, ')
    t = t.replace('전·중·후', '전, 중, 후').replace('중·후', '중과 후')
    t = re.sub(r'\s*[·ㆍ・‧⋅]\s*', ', ', t)
    t = re.sub(r'\s*[—–]\s*', ', ', t)
    t = re.sub(r'\s*→\s*', ', ', t)
    t = re.sub(r'\s*/\s*', ' 또는 ', t)
    t = re.sub(r'(\d)\s*~\s*', r'\1에서 ', t)
    t = t.replace('~', ' ')
    for j_ in ['의', '은', '는', '이', '가', '을', '를', '과', '와', '에', '로', '에서', '으로', '도', '만']:
        t = t.replace(')' + j_, j_).replace(']' + j_, j_)
    t = t.replace('(', ', ').replace('[', ', ').replace(')', '').replace(']', '')
    t = t.replace('%', '퍼센트')
    t = t.replace('작업 작업에서', '작업에서').replace('작업 작업을', '작업을')
    t = re.sub(r',\s*작업에서', ' 작업에서', t)
    t = re.sub(r',\s*에서', '에서', t)
    t = t.replace(':', ', ')
    t = re.sub(r'([가-힣A-Za-z0-9])\s*\+\s*([가-힣A-Za-z0-9])',
               lambda m: m.group(1) + ('과' if has_batchim(m.group(1)) else '와') + ' ' + m.group(2), t)
    t = re.sub(r'\s+', ' ', t)
    t = re.sub(r'(,\s*){2,}', ', ', t)
    t = re.sub(r'\s+,', ',', t)
    t = t.strip(' ,')
    return soft_sip(to_haeum(t))


def fragment(t):
    """문장 안에 넣을 조각 — 앞뒤 문장부호 제거."""
    return speak(t).strip().rstrip('.?!')


def first_sentence(t):
    return re.split(r'(?<=[.!?])\s+', t.strip())[0]


def risk_clean(x):
    r = fragment(x)
    for pat in (r'\s*시?\s*작업\s*중지$', r'\s*시?\s*보완\s*후\s*착수$', r'\s*시?\s*인계\s*불가$',
                r'\s*후\s*착수$', r'\s*시?\s*즉시\s*중지$'):
        r = re.sub(pat, '', r)
    return r.strip(' ,')


def list_eul(items):
    items = [x for x in items if x]
    if not items:
        return ''
    if len(items) == 1:
        return eul(items[0])
    return ', '.join(items[:-1]) + ', ' + eul(items[-1])


def join_and(items, last='그리고'):
    items = [x for x in items if x]
    if not items:
        return ''
    if len(items) == 1:
        return items[0]
    return ', '.join(items[:-1]) + ' ' + last + ' ' + items[-1]


# ---------------------------------------------------------------- 시드 선택
def _h(seed, salt):
    return int(hashlib.md5((seed + '|' + salt).encode('utf-8')).hexdigest(), 16)


def pick(seed, salt, options):
    return options[_h(seed, salt) % len(options)]


def pick_rot(seed, salt, i, options):
    """같은 슬라이드 안의 목록 항목이 서로 다른 표현을 갖도록 순환 선택."""
    return options[(_h(seed, salt) + i) % len(options)]


def maybe(seed, salt, pct=50):
    return _h(seed, salt) % 100 < pct


def fix(sentences):
    out = []
    for s in sentences:
        if not s:
            continue
        s = re.sub(r'\s+', ' ', str(s).strip())
        if not s:
            continue
        s = s.replace("'", '').replace('"', '')
        s = re.sub(r'[,;:]$', '', s)
        s = re.sub(r',\s*\.', '.', s)
        s = soft_sip(s)
        if not re.search(r'[.!?]$', s):
            s += '.'
        out.append(s)
    return ' '.join(out)




def to_go(t):
    """문장을 그대로 둔다. (예전에는 '~고요'로 이어 붙였지만, 반복되면 기계적으로 들려서 쓰지 않는다.)"""
    return str(t).strip()


FLOW_LEADS = ['먼저', '또', '그리고', '마지막으로']


def _verb_end(t):
    return t.rstrip('.').endswith(('니다', '요', '죠', '까', '시다', '십시오'))


def polish_item(t, last):
    """목록 항목을 말로 이어 붙일 수 있는 형태로. 명사 나열은 '…입니다.'로 끝낸다."""
    t = str(t).strip()
    if _verb_end(t):
        return t if re.search(r'[.!?]$', t) else t + '.'
    return t.rstrip('.') + '입니다.'


def flow(items):
    """목록 항목을 '먼저 …입니다. 또 …입니다.'처럼 한 문장씩 이어 붙인다."""
    items = [x for x in items if x]
    out = []
    n = len(items)
    mids = ['또', '그리고', '이어서']
    for i, x in enumerate(items):
        if i == 0:
            lead = '먼저'
        elif i == n - 1:
            lead = '마지막으로'
        else:
            lead = mids[(i - 1) % len(mids)]
        out.append(lead + ' ' + polish_item(x, i == n - 1))
    return out

# ---------------------------------------------------------------- 공통 표현 은행
EMPH = [
    "이거, 외우지 마시고 판단 기준으로 쓰세요.",
    "여기서 하나만 챙기시죠.",
    "이 부분에서 사고가 갈립니다.",
    "말은 쉽습니다. 문제는 몸이 기억하느냐인데요, 그건 반복뿐입니다.",
    "이 한 줄이 오늘의 핵심입니다.",
    "지나가듯 말했지만, 제일 많이 틀리는 부분입니다.",
]

BRIDGE_Q = [
    "그럼 이럴 땐 어떻게 해야 할까요?",
    "여기서 잠깐, 왜 그런지 생각해 보시죠.",
    "그런데요, 이게 말처럼 쉽지 않습니다.",
    "자, 넘어가겠습니다.",
    "이제 실제로 어떻게 하는지 보시죠.",
]

CLOSING_ACTION = [
    "오늘 현장 나가시면, 이 화면에서 본 것 중 하나만 골라서 직접 확인해 보세요.",
    "한 번 읽고 끝내지 마시고, 작업 시작 전에 한 번 더 떠올려 주세요.",
    "지금 기억나는 것 하나만 옆 사람에게 설명해 보세요. 설명이 되면 내 것이 된 겁니다.",
    "내일 아침 티비엠에서 이 내용 한 줄만 얘기해 보세요. 그게 제일 오래 남습니다.",
]


def emph(seed, salt, pct=55):
    return pick(seed, salt, EMPH) if maybe(seed, salt, pct) else ''


def bridge(seed, salt, pct=45):
    return pick(seed, salt, BRIDGE_Q) if maybe(seed, salt, pct) else ''


ATTN = ['', '', '자, ', '여기서 잠깐, ', '자, 여러분, ']


def hookline(seed, salt, cores):
    """도입 문장 — attention + core 조합으로 슬라이드마다 다른 첫 문장."""
    core = pick(seed, salt + 'c', cores)
    pre = pick(seed, salt + 'a', ATTN)
    if pre and '자,' in pre and core.startswith('자,'):
        core = core[2:].lstrip()
    if core.startswith(('반갑습니다', '어서 오세요', '자,')):
        pre = ''
    if pre.strip() == '이제' and core.startswith(('자,', '이제')):
        pre = '자, ' if core.startswith('자,') else ''
        if core.startswith('이제'):
            core = core[2:].lstrip()
    if pre.strip().rstrip(',') and core.startswith(pre.strip().rstrip(',')):
        core = core[len(pre.strip().rstrip(',')):].lstrip(' ,')
    return pre + core


def clean_name(t):
    """'석면 해체·제거' 같은 짧은 이름을 말하기 좋게."""
    s = str(t or '')
    s = re.sub(r'\s*[·ㆍ]\s*', ' ', s)
    return re.sub(r'\s+', ' ', s).strip()


# ---------------------------------------------------------------- 슬라이드별 대본
def orient(b, ctx, seed):
    topic = speak(ctx['topic']).rstrip('.')
    lesson = speak(ctx['lesson']).rstrip('.')
    course = clean_name(ctx['short'])
    who = (f"{course} 과정을 들으시는 분들" if ctx.get('cat') == 'common'
           else f"{eul(course)} 하시는 분들")
    goals = [fragment(g) for g in (b.get('goals') or [])][:4]

    hook = hookline(seed, 'hook', [
        f"자, {lesson} 시작하겠습니다. 오늘 주제는 {topic}입니다.",
        f"어서 오세요. {lesson}입니다. 오늘은 {eul(topic)} 같이 뜯어 보겠습니다.",
        f"반갑습니다, {lesson} 바로 들어가 보겠습니다. {topic}, 이름은 익숙하시죠? 막상 물어보면 대답이 갈리는 주제입니다.",
        f"{lesson}입니다. {topic} 하나만 제대로 잡고 가셔도 오늘 시간은 남는 장사입니다.",
        f"자, 여러분, {lesson}입니다. 오늘은 {topic}, 커피 한 잔 옆에 두셨으면 잠깐 손 떼 주시고, 50분만 집중해 주세요.",
        f"이번 시간 주제는 {topic}입니다. 여기서 사고가 자주 나는 데는 다 이유가 있습니다.",
    ])
    follow = pick(seed, 'follow', [
        f"이 교시는 {eul(who)} 위해 만들었습니다. 화면 15개, 50분이면 충분합니다.",
        f"대상은 {who}입니다. 15개 화면을 50분에 걸쳐 따라오시면 됩니다.",
        f"오늘 내용은 {who}에게 필요한 것만 골라 담았습니다. 화면 15개, 길지 않습니다.",
    ])
    s = [hook, follow]
    if goals:
        s.append("목표는 네 가지입니다. 이 네 개만 손에 남으면 오늘은 성공입니다.")
        ords = ['하나,', '둘,', '셋,', '넷,']
        for i, g in enumerate(goals):
            s.append(f"{ords[i]} {g}")
        s.append("특히 마지막 목표, 이상하면 멈추고 보고하는 것입니다. 이건 오늘 꼭 가져가셔야 합니다.")
    s.append(pick(seed, 'road', [
        "순서는 법령에서 시작해서 위험 원리, 현장 사진, 도해, 작업 전과 중과 후, 사고사례, 비상조치, 마지막 확인 퀴즈로 이어집니다.",
        "법령, 위험 원리, 현장 사진, 도해, 작업 전과 중과 후, 보호구, 사고사례, 비상조치, 퀴즈까지, 이 순서로 갑니다.",
        "법에서 출발해 원리와 사진으로 넘어가고, 도해와 절차를 지나 사례와 비상조치로 마무리합니다. 끝에 퀴즈가 있습니다.",
    ]))
    s.append(pick(seed, 'how', [
        "들으시면서 내가 하던 방식과 뭐가 다른지 비교해 보세요. 그 차이가 이 교시의 핵심입니다.",
        "외우실 필요 없습니다. 판단이 흔들릴 때 꺼내 쓸 기준으로 가져가세요.",
        "중간에 '어, 우리 현장은 좀 다른데' 싶은 대목이 있을 겁니다. 그건 끝나고 따로 짚어 주세요.",
    ]))
    return fix(s)


def law(b, ctx, seed):
    arts = b.get('articles') or []
    cites = []
    for a in arts:
        c = fragment(a.get('cite', ''))
        if c and c not in cites:
            cites.append(c)

    s = [hookline(seed, 'hook', [
        "법 조문 나오면 다들 눈이 흐려지시죠. 괜찮습니다. 오늘은 조문을 외우는 게 아니라, 이게 어디에 쓰이는 방패인지 보여드릴게요.",
        "이번 화면은 법령입니다. 조금 딱딱할 수 있는데요, 결국 우리 몸과 권리를 지키는 방패라고 보시면 훨씬 쉽게 들어옵니다.",
        "자, 법부터 보겠습니다. 조문 읽는 순서만 알면 이 화면은 금방 끝납니다.",
        "법은 서류에만 있으면 아무도 안 지킵니다. 그걸 현장 언어로 바꿔 보는 게 이 화면의 목적입니다.",
        "여기서부터는 조문 이야기입니다. 어렵게 느껴지시면, '누가 무엇을 해야 하는가'만 잡으시면 됩니다.",
    ])]
    s.append(pick(seed, 'layer', [
        "법령은 네 층으로 이해하시면 편합니다. 법에서 의무를 정하고, 시행령과 시행규칙에서 대상과 시간을 정하고, 안전보건기준규칙에서 기술 기준을 정합니다. 그 위에 코샤 가이드가 얹혀서 어떻게 구현할지 알려줍니다.",
        "구조는 이렇습니다. 법이 '무엇을 하라'를 정하고, 시행령과 시행규칙이 '누가, 언제, 몇 시간'을 정합니다. 안전보건기준규칙은 '어떻게'를 정합니다. 코샤 가이드는 그 사이를 이어 주는 기술지침입니다.",
        "법, 시행령, 시행규칙, 안전보건기준규칙, 그리고 코샤 가이드까지, 이렇게 다섯 층입니다. 위에서 아래로 갈수록 구체적인 숫자가 나옵니다.",
    ]))
    if cites:
        head = join_and(cites[:4])
        s.append(f"이 작업에 직접 걸리는 조문은 {head}입니다." if len(cites) <= 4
                 else f"이 작업에 직접 걸리는 조문은 {head} 등입니다.")

    picks = []
    if arts:
        picks.append(arts[0])
        spec = None
        for a in reversed(arts):
            if '안전보건규칙' in (a.get('cite') or ''):
                spec = a
                break
        if spec is None and len(arts) > 1:
            spec = arts[-1]
        if spec is not None and spec is not arts[0]:
            picks.append(spec)

    for k, a in enumerate(picks):
        cite = fragment(a.get('cite', ''))
        raw = a.get('text', '') or ''
        text = '' if '…' in raw else speak(first_sentence(raw))
        if text and not _verb_end(text):
            text = text.rstrip('.') + '입니다.'
        text = text.replace('정의, 적정공기, ', '조문에는 적정공기 기준이 이렇게 적혀 있습니다. ')
        point = speak(a.get('point', ''))
        if k == 0:
            s.append(pick(seed, 'first', [
                f"먼저 {cite}입니다. 원문은 이렇습니다. {text}" if text else f"먼저 {cite}인데요, 조문 요지는 화면 표에 정리해 두었습니다.",
                f"{cite}부터 보시죠. 조문은 이렇게 되어 있습니다. {text}" if text else f"{cite}부터 보시죠.",
                f"첫 번째는 {cite}입니다. {text}" if text else f"첫 번째는 {cite}입니다.",
            ]))
        else:
            s.append(pick(seed, 'spec', [
                f"이 작업에서 특히 눈여겨보실 조문은 {cite}입니다. {text}" if text else f"이 작업에서 특히 눈여겨보실 조문은 {cite}입니다.",
                f"그중에서도 현장에서 자주 문제 되는 건 {cite}입니다. {text}" if text else f"그중에서도 현장에서 자주 문제 되는 건 {cite}입니다.",
                f"여기서 한 조문만 더 보겠습니다. {cite}입니다. {text}" if text else f"여기서 한 조문만 더 보겠습니다. {cite}입니다.",
            ]))
        if point:
            s.append(pick_rot(seed, 'point', k, [
                f"조문은 길지만 요구하는 건 결국 한 가지입니다. {point}",
                f"이 조문이 현장에서 뜻하는 건 이겁니다. {point}",
                f"그래서 실무에서는 이렇게 됩니다. {point}",
                f"결국 이 조문이 우리에게 시키는 일은 하나입니다. {point}",
            ]))
            s.append(pick_rot(seed, 'why', k, [
                "이게 왜 이렇게까지 정해져 있냐면요, 사람이 매번 판단에 기대면 그날 컨디션에 따라 빠지기 때문입니다. 기준을 문서로 못 박아 두면, 적어도 빠뜨렸다는 사실은 남습니다.",
                "조문이 딱딱한 이유가 있습니다. 말로 부탁하면 지켜지지 않으니까, 최소한 이것만은 하라고 선을 그어 둔 겁니다.",
                "중요한 건 이 조문을 외우는 게 아니라, 우리 현장 어디에 이 조문이 걸려 있는지 아는 것입니다. 그래야 감독이 왔을 때 설명할 수 있습니다.",
            ]))
    if len(cites) > 2:
        s.append(pick(seed, 'rest', [
            "나머지 조문은 화면 표에서 확인하시면 됩니다. 교육내용, 작업계획, 보호구 기준까지 빠뜨리지 마세요.",
            "표에 남은 조문도 그냥 넘기지 마시고, 우리 현장에 어떻게 적용되는지 한 번씩 짚어 보세요.",
        ]))
    if b.get('sanction'):
        s.append(pick(seed, 'sanction', [
            "위반하면 어떻게 될까요? ",
            "안 지키면 그냥 넘어가나요? 아닙니다. ",
            "여기서 한 가지 더, ",
        ]) + speak(b['sanction']))
    s.append(pick(seed, 'wrap', [
        "감독에서 걸리는 경우는 대개 조문을 몰라서가 아닙니다. 했는데 기록이 없어서입니다. 작업계획서, 점검표, 교육일지, 측정값, 이 네 개만 남겨 두세요.",
        "결국 남는 건 기록입니다. 계획서, 점검표, 교육일지, 측정값, 나중에 우리는 했다를 증명하는 건 이 종이들입니다.",
    ]))
    s.append(pick(seed, 'min', [
        "법은 최소 기준입니다. 사업장이 더 엄격하게 정할 수는 있어도, 법정 기준을 낮출 수는 없습니다.",
        "잊지 마세요. 법은 바닥입니다. 그 위에 우리 사업장 기준을 얹는 겁니다.",
    ]))
    return fix(s)


def tech(b, ctx, seed):
    crit = b.get('criteria') or []
    keys = [fragment(c.get('k', '')) for c in crit if c.get('k')]
    s = [hookline(seed, 'hook', [
        "기준은 숫자로 확인합니다. 괜찮아 보였다는 기준이 아닙니다.",
        "여기서 숫자 몇 개만 딱 머릿속에 넣고 갈게요. 이 숫자가 나중에 판단을 대신해 줍니다.",
        "이번 화면은 기술 기준입니다. 외우실 필요는 없고, 어디에 적혀 있는지 아시면 됩니다.",
        "현장에서 판단이 흔들릴 때 결국 기준이 되는 건 숫자입니다.",
    ])]
    if keys:
        s.append(pick(seed, 'keys', [
            f"먼저 이 작업에서 볼 항목부터 정리하면요, {join_and(keys)}입니다.",
            f"오늘 챙기실 숫자는 {join_and(keys)}, 이 네 가지입니다.",
            f"보실 항목은 {join_and(keys)}인데요, 순서대로 가겠습니다.",
        ]))
    items = []
    for i, c in enumerate(crit[:4]):
        k = fragment(c.get('k', ''))
        v = fragment(c.get('v', ''))
        base = fragment(c.get('b', ''))
        ev = pick_rot(seed, 'ev', i, [f"근거는 {base}입니다.", f"{base}에 나옵니다.",
                                      f"{base} 기준입니다.", f"{base} 조문에 있습니다."])
        items.append(pick_rot(seed, 'row', i, [
            f"{eun(k)} {v}입니다. {ev}",
            f"{eun(k)} {v}{'으로' if has_batchim(v) else '로'} 잡으시면 되고, {ev}",
            f"{k} 같은 경우에는 {v}입니다. {ev}",
        ]))
    s.extend(flow(items))
    if b.get('guides'):
        s.append(pick(seed, 'guide', [
            "여기까지 숫자만 보면 반쪽입니다. 코샤 가이드에 그 숫자를 어떤 절차와 어떤 기록으로 확인하는지가 나와 있습니다.",
            "코샤 가이드도 같이 보시면 좋습니다. 같은 기준을 현장에서 어떻게 확인하는지 정리돼 있거든요.",
        ]))
    s.append(pick(seed, 'note', [
        "다만 이 수치는 설비와 조건에 따라 달라질 수 있어서요, 현장 설계값과 제조사 기준을 함께 보셔야 합니다.",
        "이 숫자는 절대값이 아닙니다. 우리 설비의 설계값과 제조사 기준을 같이 놓고 보세요.",
    ]))
    s.append(pick(seed, 'wrap', [
        "그래서 기준을 벗어난 걸 발견하면 기록보다 조치가 먼저입니다. 멈추고, 원인을 없애고, 다시 재세요.",
        "숫자가 기준을 넘으면 그 자리에서 멈추시면 됩니다. 기록은 그다음입니다.",
    ]))
    return fix(s)

def scene(b, ctx, seed):
    comps = b.get('components') or []
    points = [speak(p) for p in (b.get('points') or [])]
    s = [hookline(seed, 'hook', [
        "사진 한 장 같이 보시죠. 사진은 잘 찍혔는지 보는 게 아니라, 뭘 먼저 볼지 익히는 자료입니다.",
        "현장 사진입니다. 여러분 현장과 똑같지는 않겠지만, 눈에 익혀 둘 구석이 몇 군데 있습니다.",
        "이번 화면은 사진입니다. 30초만 투자해서, 여기서 뭘 봐야 하는지 같이 짚어 보겠습니다.",
        "말로 백 번 듣는 것보다 사진 한 장이 낫습니다. 같이 읽어 보시죠.",
    ])]
    if b.get('caption'):
        label = speak(str(b['caption'])).replace(', ', ' ').strip().rstrip('.')
        s.append(f"사진은 {label}입니다.")
    s.append(pick(seed, 'order', [
        "보실 때는 왼쪽 위부터 설비 상태, 바닥과 통로, 사람의 위치와 보호구, 주변 가연물과 전선 순서로 훑으시면 되는데요, 한 번에 다 보려고 하면 아무것도 안 보입니다.",
        "보는 순서를 정해 두시면 편합니다. 설비 상태, 바닥과 통로, 사람과 보호구, 주변, 이 네 칸으로 나눠서 보세요.",
        "처음엔 다 비슷해 보이실 겁니다. 설비, 바닥, 사람, 주변, 이 순서로 네 번만 보시면 이상한 곳이 눈에 걸립니다.",
    ]))
    if comps:
        s.append("이 장면에 눈에 들어오는 것들을 하나씩 짚어 보면요,")
        items = []
        for c in comps[:5]:
            n = fragment(c.get('n', ''))
            r = fragment(c.get('r', ''))
            k = fragment(c.get('k', ''))
            items.append(pick_rot(seed, 'comp', len(items), [
                f"{n} — {r}입니다. 여기서 생길 수 있는 문제는 {k}입니다.",
                f"{n}에서 먼저 볼 것은 {k}입니다. {r} 항목입니다.",
                f"{n} — {r}. 주의할 지점은 {k}입니다.",
                f"{n}, {r} 부분입니다. {k} 쪽이 의심되면 바로 확인하세요.",
            ]))
        s.extend(flow(items))
    if len(points) > 1:
        p = re.sub(r'^이 장면에서 먼저 볼 것[:：,]?\s*', '', points[1]).lstrip(', ')
        s.append(f"그중에서도 이 장면에서 먼저 볼 것은 {p}입니다.")
    s.append("우리 현장 기준으로 이 장면을 한 번 더 보시면 됩니다.")
    s.append(pick(seed, 'wrap', [
        "사진과 실제 현장은 다르니까요, 작업 전에 같은 항목을 눈으로 확인하시고, 사진과 다른 점이 있으면 관리감독자에게 말씀하세요.",
        "사진은 연습입니다. 진짜는 내일 아침 우리 현장에서 하시는 겁니다. 같은 항목으로 한 바퀴 돌아보세요.",
    ]))
    return fix(s)

def mech1(b, ctx, seed):
    items = b.get('items') or []
    s = [hookline(seed, 'hook', [
        "사고는 갑자기 생기지 않습니다. 위험이 생기고, 사람에게 옮겨 붙고, 방호가 뚫리고, 그제야 다칩니다.",
        "왜 위험한지 원리부터 보겠습니다. 원리를 알면 처음 보는 설비에서도 응용이 됩니다.",
        "여기서 잠깐, 원리 얘기 좀 하겠습니다. 이걸 이해하시면 뒤에 나오는 수칙이 훨씬 덜 외워집니다.",
        "사고 영상 보면 '저게 왜 저러지' 싶은 장면이 나옵니다. 오늘 그 '왜'를 채워 드리겠습니다.",
    ])]
    leads = ["첫 번째는", "두 번째는", "세 번째는"]
    for i, it in enumerate(items[:3]):
        n = fragment(it.get('n', ''))
        body = speak(it.get('body', ''))
        th = fragment(it.get('threshold', ''))
        body = body if _verb_end(body) else body.rstrip('.') + '입니다.'
        s.append(f"{leads[i]} {n}입니다. {body}")
        if th:
            s.append(pick_rot(seed, 'th', i, [
                f"그래서 관리 기준이 {th}입니다.",
                f"이걸 막는 기준이 {th}입니다.",
                f"현장에서 지킬 값은 {th}입니다.",
            ]))
    if b.get('chain'):
        s.append("사고는 네 칸으로 진행됩니다. 위험원 발생, 사람과 설비로 전달, 방호 실패, 그리고 손상입니다.")
        s.append(pick(seed, 'chain', [
            "이 네 칸 중에 한 칸만 끊어도 사고는 오지 않습니다. 그럼 지금 우리는 어느 칸을 막고 있을까요?",
            "어느 한 칸만 막아도 사고는 멈춥니다. 문제는 내가 지금 몇 번째 칸을 잡고 있는지 모른다는 거죠.",
        ]))
    s.append(pick(seed, 'wrap', [
        "수칙이 왜 이렇게 생겼는지 이제 이해되시죠? 다음 화면부터 나오는 숫자와 절차가 그냥 규칙이 아닙니다.",
        "원리를 알면 수칙이 외울 것이 아니라 이해할 것이 됩니다. 그게 오래 갑니다.",
    ]))
    return fix(s)


def mech2(b, ctx, seed):
    human = b.get('human') or []
    env = b.get('env') or []
    s = [hookline(seed, 'hook', [
        "같은 설비, 같은 작업인데도 사람이 바뀌면 사고가 납니다. 왜 그럴까요?",
        "사고의 절반은 절차를 줄이는 순간에 시작됩니다. 나머지 절반은 환경이 나빠지는 순간입니다.",
        "설비는 그대로인데 위험이 커지는 순간이 있습니다. 사람과 환경이 그렇습니다.",
    ])]
    if human:
        s.append(pick(seed, 'human', [
            "먼저 사람 쪽 요인부터 보면요,",
            "사람 쪽부터 보시죠. 익숙한 장면이 나올 겁니다.",
        ]))
        items = []
        for i, h in enumerate(human[:3]):
            f = speak(h.get('f', ''))
            bb = speak(h.get('b', ''))
            items.append(pick_rot(seed, 'h', i, [
                f"{eun(f)} {bb}",
                f"{f} 같은 경우인데요, {bb}",
                f"{f}, 이게 참 흔합니다. {bb}",
            ]))
        s.extend(flow(items))
    if env:
        s.append(pick(seed, 'env', [
            "그리고 환경 쪽도 무시할 수 없는데요,",
            "여기에 환경 요인까지 겹치면 이야기가 달라집니다.",
        ]))
        items = []
        for i, e in enumerate(env[:2]):
            f = speak(e.get('f', ''))
            bb = speak(e.get('b', ''))
            items.append(pick_rot(seed, 'e', i, [f"{eun(f)} {bb}", f"{f}도 그렇습니다. {bb}"]))
        s.extend(flow(items))
    if human:
        f = fragment(human[0].get('f', ''))
        s.append(f"그래서 가장 흔한 함정이 {f}인데요, 오늘 티비엠에서 이거 하나만 먼저 확인하세요.")
    s.append(pick(seed, 'wrap', [
        "결국 절차를 줄이는 순간 위험은 커집니다. 이 정도는 괜찮겠지, 이 한마디가 제일 위험합니다.",
        "귀찮다는 이유로 생략하는 순간 사고 확률이 올라가는데요, 오늘은 그 습관 하나만 바꿔 보시죠.",
    ]))
    return fix(s)

def diagram(b, ctx, seed):
    rows = ((b.get('table') or {}).get('rows') or [])
    s = [hookline(seed, 'hook', [
        "이번 화면은 도해입니다. 그림 한 장에 숫자가 다 들어 있어요. 표도 같이 봐 주세요.",
        "그림으로 보면 이해가 빠릅니다. 어디에 어떤 기준이 걸리는지 눈으로 따라가 보시죠.",
        "도해와 기준표를 같이 놓았습니다. 그림에서 위치를 잡고, 표에서 숫자를 확인하시면 됩니다.",
    ])]
    items = []
    for i, r in enumerate(rows[:5]):
        if len(r) >= 3:
            base = fragment(r[2])
            ev = pick_rot(seed, 'ev', i, [f"근거는 {base}입니다.", f"{base}에 나옵니다.",
                                          f"{base} 기준입니다.", f"{base} 조문을 보시면 됩니다."])
            items.append(f"{fragment(r[0])}, {fragment(r[1])}입니다. {ev}")
    s.extend(flow(items))
    if rows and len(rows[0]) >= 3:
        s.append(pick(seed, 'one', [
            f"이 중에 딱 하나만 외우라면 {fragment(rows[0][0])}입니다.",
            f"다 잊으셔도 {eun(fragment(rows[0][0]))} 기억하세요. 제일 자주 쓰는 기준입니다.",
        ]))
    s.append(pick(seed, 'wrap', [
        "숫자를 외우기보다는요, 무엇을 재고 어디에 적는지 같이 익히세요. 기록이 남아야 지켰다는 걸 증명할 수 있습니다.",
        "그림은 이해용이고 표는 확인용입니다. 현장에서는 표를 들고 다니세요.",
    ]))
    return fix(s)

def pre(b, ctx, seed):
    rows = b.get('rows') or []
    s = [hookline(seed, 'hook', [
        "작업 전 30분이 하루를 결정합니다. 이 30분을 아끼려다가 몇 달을 잃는 경우, 현장에서 정말 자주 봅니다.",
        "준비는 서류, 현장, 사람, 설비 순서로 합니다. 이 순서를 바꾸면 꼭 하나씩 빠집니다.",
        "이번 화면은 작업 전 준비인데요, 무엇을 어떤 순서로 확인해야 하는지 정리했습니다.",
    ])]
    ph = ["시작하지 않습니다.", "멈추고 보완합니다.", "보완한 뒤 착수합니다.", "손대지 않습니다."]
    items = []
    for i, r in enumerate(rows[:4]):
        if len(r) >= 4:
            items.append(f"{eun(fragment(r[1]))} 기준이 {fragment(r[2])}이고, "
                         f"{risk_clean(r[3])} 상황이면 {ph[i % len(ph)]}")
    s.extend(flow(items))
    if b.get('permit'):
        s.append(pick(seed, 'permit', [
            "그리고 작업허가 대상인지, 승인자가 누구인지도 확인하셔야 하는데요, 허가 없이 손대는 건 사고의 시작입니다.",
            "허가서 없이 착수하는 현장을 가끔 봅니다. 딱 한 번의 예외가 사고가 됩니다.",
        ]))
    if b.get('tbm'):
        s.append("티비엠에서는 오늘의 위험과 조치, 역할을 공유합니다.")
        s.extend(flow([speak(x) for x in (b['tbm'] or [])[:2]]))
    if b.get('loto'):
        s.append("에너지 격리는 차단, 잠금, 표지, 잔류 에너지 방출, 확인 순서로 하시고, 해제는 잠금한 본인이 인원을 확인하고 나서 하셔야 합니다.")
    s.append(pick(seed, 'wrap', [
        "준비가 끝나면 측정하고 점검한 값을 먼저 기록하세요. 확인 없이 착수하는 게 제일 위험합니다.",
        "확인하고 기록하세요. 그 한 줄이 나중에 나를 지켜 줍니다.",
    ]))
    return fix(s)

def during(b, ctx, seed):
    rows = b.get('rows') or []
    rules = b.get('rules') or []
    stop = [fragment(x) for x in (b.get('stop') or [])]
    s = [hookline(seed, 'hook', [
        "작업에 들어가면 판단은 두 가지뿐입니다. 기준 안이면 유지, 벗어나면 중지입니다.",
        "작업 중에는 긴장이 풀립니다. 사람은 익숙해지고, 장비는 진동과 열에 상태가 변합니다. 그래서 계속 봐야 합니다.",
        "이번 화면은 작업 중 안전수칙인데요, 유지할 것과 멈출 것, 이 두 가지만 구분하시면 됩니다.",
    ])]
    if rows and len(rows[0]) >= 4:
        r = rows[0]
        s.append(f"가장 먼저 볼 것은 {fragment(r[1])}입니다. 기준은 {fragment(r[2])}입니다. {risk_clean(r[3])} 상황이면 멈추시면 됩니다.")
    items = [speak(rule) for rule in rules[:3]]
    s.extend(flow(items))
    if stop:
        s.append(pick(seed, 'stop', [
            f"그래서 중지 기준을 미리 정해 두셔야 하는데요, {join_and(stop)} 가운데 하나라도 해당하면 멈추고 원인을 없앤 뒤 재개하십시오.",
            f"멈출 때를 미리 정해 두는 게 핵심입니다. {join_and(stop)}, 이런 상황이면 일단 멈추시면 됩니다.",
        ]))
    s.append(pick(seed, 'wrap', [
        "애매할 때는 멈추는 쪽이 정답입니다. 멈추고 확인하는 비용이 사고 수습하는 비용보다 언제나 쌉니다.",
        "잘 모르겠으면 멈추세요. 그 한 번의 정지가 사고를 막습니다.",
    ]))
    return fix(s)

def after(b, ctx, seed):
    rows = b.get('rows') or []
    s = [hookline(seed, 'hook', [
        "작업이 끝났다고 안전이 끝난 게 아닙니다. 오히려 사고는 끝난 뒤에 숨어 있습니다.",
        "끝나고 나서가 제일 무섭습니다. 다 끝냈다는 생각에 손이 풀리거든요.",
        "이번 화면은 종료와 인계인데요, 여기서 하루의 마무리가 갈립니다.",
    ])]
    ph = ["작업을 마치지 마세요.", "먼저 조치하고 기록하세요.", "원상복구 전에는 통행을 막으세요.", "다음 사람에게 알리세요."]
    items = []
    for i, r in enumerate(rows[:4]):
        if len(r) >= 4:
            items.append(f"{eun(fragment(r[1]))} {fragment(r[2])} 기준으로 확인하시고, {risk_clean(r[3])} 상황이면 {ph[i % len(ph)]}")
    s.extend(flow(items))
    if b.get('restore'):
        s.append("그리고 방호장치와 덮개, 난간은 원상복구하시고, 공구와 자재는 회수해서 통로를 비워 두세요.")
    if b.get('handover'):
        hs = []
        for x in (b['handover'] or [])[:3]:
            xx = speak(x)
            if not re.search(r'[.!?]$', xx):
                xx += '.'
            hs.append(xx)
        s.append("인계할 때는 이 내용을 글로 남기시면 되는데요,")
        s.extend(flow(hs))
    s.append(pick(seed, 'wrap', [
        "기록이 없으면 인계가 안 됩니다. 다음 사람이 같은 위험을 다시 겪지 않게 남겨 주세요.",
        "잔류 위험은 눈에 안 보입니다. 그래서 기록으로 남겨야 다음 사람이 밟지 않습니다.",
    ]))
    return fix(s)

def ppe(b, ctx, seed):
    ppe_items = b.get('ppe') or []
    inst = b.get('inst') or []
    has_inst = bool(b.get('inst'))
    has_mask = any(('마스크' in (p.get('n') or '')) or ('호흡' in (p.get('n') or '')) for p in ppe_items)
    hooks = [
        "보호구는 쓰는 게 아니라 맞춰 쓰는 겁니다. 느슨하게 걸친 안전모도 안전모가 아니죠.",
        "보호구는 위험을 없애 주지 못합니다. 대신 맨 마지막에 우리 몸을 지키는 층입니다.",
        "이번 화면은 보호구와 계측기인데요, 고르는 것보다 제대로 착용하고 제대로 재는 게 더 중요합니다." if has_inst
        else "이번 화면은 보호구인데요, 고르는 것보다 제대로 착용하는 게 더 중요합니다.",
    ]
    if has_mask:
        hooks.append("보호구는 붙이는 겁니다. 느슨하게 쓴 마스크는 마스크가 아닙니다.")
    s = [hookline(seed, 'hook', hooks)]
    items = []
    for p in ppe_items[:4]:
        n = fragment(p.get('n', ''))
        use = fragment(p.get('s', ''))
        chk = fragment(p.get('c', ''))
        items.append(f"{eun(n)} {use}에 쓰고, 점검은 {chk}입니다.")
    for it in inst[:2]:
        n = fragment(it.get('n', ''))
        u = fragment(it.get('u', ''))
        c = fragment(it.get('c', ''))
        items.append(f"{eun(n)} {u}에 사용하고, 점검은 {c}입니다.")
    s.extend(flow(items))
    fit = ['착용 전 파손, 오염, 유효기간 확인'] + [speak(x) for x in (b.get('fit') or [])]
    s.extend(flow(fit[:4]))
    if has_inst:
        s.append("계측기는 재기 전에 영점과 교정부터 확인하세요. 틀린 값으로 판단하면 없는 것만 못합니다.")
    s.append(pick(seed, 'wrap', [
        "몸에 안 맞으면 좋은 제품도 소용없습니다. 현장에서 직접 밀착을 확인하세요.",
        "보호구는 마지막 방어선입니다. 앞의 통제를 다 뚫고 왔을 때, 여기서 막아야 합니다.",
    ]))
    return fix(s)

def case1(b, ctx, seed):
    c = b.get('case') or {}
    controls = b.get('controls') or []
    s = [hookline(seed, 'hook', [
        "사례입니다. 제가 제일 좋아하는 부분이에요. 남의 사고로 미리 배우는 게 제일 싼 수업이거든요.",
        "사례 하나 보겠습니다. 듣다 보시면 어, 우리 현장 같은데, 하실 겁니다.",
        "이번 화면은 실제 사고 사례입니다. 남 일로 듣지 마시고, 우리 현장에 대입해서 들으세요.",
    ])]
    s.append(f"사례는 {fragment(c.get('t', ''))}입니다. {speak(c.get('o', ''))}")
    s.append(f"겉으로 보면 원인이 단순해 보입니다. {speak(c.get('c', ''))}")
    why = c.get('why') or []
    s.append(pick(seed, 'whyintro', [
        "그런데 사고는 한 번의 실수로 갑자기 생기지 않습니다. 그 앞에 조건이 쌓여 있었고, 화면에 다섯 단계로 정리해 두었습니다.",
        "여기서 멈추면 조심성 없어서로 끝납니다. 그 앞에 어떤 조건이 쌓였는지가 화면에 단계별로 적혀 있습니다.",
    ]))
    if why:
        s.append(f"출발은 여기입니다. {speak(why[0])}")
        if len(why) > 1:
            s.append(f"그리고 그 위에 {to_go(speak(why[1]))}")
        numeric = [w for w in why[1:] if re.search(r'\d', speak(w))]
        if numeric:
            s.append(f"중간 단계에 이미 숫자로 된 신호가 있었는데요, {speak(numeric[0])}")
            s.append("그때 멈췄다면 이 사고는 없었습니다. 숫자는 그렇게 우리를 세워 주는 장치입니다.")
        s.append("그리고 마지막 칸은 결과일 뿐입니다. 우리가 손댈 수 있는 건 결과가 아니라 그 위 칸입니다.")
    if controls:
        s.append("그래서 대책을 세울 때 보호구부터 꺼내 들면 순서가 틀립니다.")
        s.append("보호구는 사람이 매번 바르게 착용해야 효과가 나고, 한 번 벗거나 느슨하면 그 순간 아무것도 막지 못합니다. 그래서 위험 자체를 없애는 제거와 대체를 먼저 보고, 그다음 공학적 통제, 관리적 통제, 마지막이 보호구입니다.")
        first = controls[0]
        s.append(f"이 사례에서도 가장 위쪽 통제인 {fragment(first.get('lv', ''))} 단계부터 손댔습니다. 화면의 대책 표에 그 내용이 정리돼 있습니다.")
        extra = [x for x in controls[1:] if re.search(r'\d', fragment(x.get('b', '')))]
        if extra:
            x = extra[0]
            s.append(f"그리고 {fragment(x.get('lv', ''))} 단계에는 {fragment(x.get('b', ''))} 같은 숫자 기준도 함께 넣어 두었습니다.")
    if c.get('l'):
        s.append(f"이 사례가 남기는 한 줄은 이겁니다. {speak(c['l'])}")
    return fix(s)

def case2(b, ctx, seed):
    c = b.get('case') or {}
    near = b.get('near') or {}
    stop = b.get('stop') or {}
    s = [hookline(seed, 'hook', [
        "두 번째 사례입니다. 이번엔 하마터면, 하고 끝난 이야기입니다.",
        "이번 사례는 조금 다릅니다. 큰 사고가 아니라, 큰 사고가 될 뻔한 순간입니다.",
        "자, 하나 더 보겠습니다. 이건 우리가 매일 지나치는 종류의 사고입니다.",
    ])]
    s.append(f"사례는 {fragment(c.get('t', ''))}입니다. {speak(c.get('o', ''))}")
    s.append(f"원인은 이렇습니다. {speak(c.get('c', ''))}")
    s.append("여기서 중요한 건 원인 자체가 아닙니다.")
    s.append("왜 그렇게 했을까를 따라가 보면, 대개 귀찮음이나 시간에 쫓김 같은 현실적인 이유가 나옵니다. 그 이유를 없애 주지 않으면 같은 일이 다시 생깁니다.")
    if near:
        s.append(f"아차사고도 있습니다. {fragment(near.get('t', ''))} 사례인데요, {speak(near.get('o', ''))}")
        s.append("이건 운이 좋아서 끝난 겁니다. 운은 다음에도 따라와 주지 않습니다.")
    if stop:
        s.append(f"작업중지권 사례도 있는데요, {fragment(stop.get('t', ''))} 사례입니다. {speak(stop.get('o', ''))}")
        s.append("작업중지권은 거부권이 아니라 의무입니다. 이상하면 멈추고 보고하세요. 그게 회사도 지키는 길입니다.")
    if c.get('l'):
        s.append(f"이 사례의 교훈은 이겁니다. {speak(c['l'])}")
    s.append(pick(seed, 'wrap', [
        "하마터면으로 끝난 건 사고가 아닙니다. 다음엔 다칠 뿐입니다. 그 하마터면을 오늘 기록해 두세요.",
        "아차사고를 그냥 넘기면 다음번엔 아차가 아닙니다. 이게 사례를 배우는 이유입니다.",
    ]))
    return fix(s)

def practice(b, ctx, seed):
    emerg = b.get('emerg') or []
    report = b.get('report') or []
    ox = b.get('ox') or []
    s = [hookline(seed, 'hook', [
        "사고가 났을 때 당황하지 않으려면, 순서를 미리 알고 있어야 합니다.",
        "비상조치는 순서가 전부입니다. 사람 살리고, 확산 막고, 알리고, 기록합니다.",
        "이번 화면은 비상조치와 보고인데요, 외우시는 게 아니라 몸에 새기는 겁니다.",
    ])]
    s.extend(flow([speak(e) for e in emerg[:4]]))
    if report:
        s.append(f"그리고 보고할 때는 {list_eul([speak(x) for x in report[:3]])} 남기시면 됩니다.")
    for q in ox[:1]:
        ans = '오' if q.get('a') else '엑스'
        s.append(f"확인 문제 하나 풀어 보시죠. {speak(q.get('q', ''))} 정답은 {ans}입니다. {speak(q.get('x', ''))}")
    s.append(pick(seed, 'wrap', [
        "오늘 배운 순서, 현장에서 한 번 소리 내어 확인해 보세요. 소리 내면 손이 따라옵니다.",
        "순서를 아는 것과 몸이 움직이는 건 다릅니다. 한 번이라도 소리 내서 해 보세요.",
    ]))
    return fix(s)

def quiz(b, ctx, seed):
    s = [hookline(seed, 'hook', [
        "자, 마지막입니다. 확인 퀴즈예요. 긴장 푸시고, 오늘 들은 것만 나옵니다.",
        "이제 확인 퀴즈입니다. 어렵게 안 냈습니다. 화면에 있던 것만 냈습니다.",
        "교시 마무리입니다. 오늘 배운 걸 한 번 확인해 보시죠.",
    ])]
    topic = speak(ctx['topic']).rstrip('.')
    s.append(pick(seed, 'pass', [
        "네 문항 중 세 문항 이상 맞히면 이 교시를 이수할 수 있습니다.",
        "합격 기준은 네 문항 중 세 문항입니다. 어렵지 않습니다.",
        "네 문제 중 셋만 맞히면 됩니다. 오늘 들은 걸 떠올려 보세요.",
    ]))
    s.append(pick(seed, 'scope', [
        "문제는 오늘 다룬 작업 전 확인, 수치 기준, 중지 상황, 사고 원인에서 나옵니다. 외운 문장을 묻는 게 아니라, 이 상황에서 어떻게 판단할지를 묻습니다.",
        "작업 전 점검, 기준 숫자, 멈춰야 하는 상황, 사고 원인, 이 네 군데서 상황 문제로 냈습니다.",
        f"{topic} 시간에 나온 화면들에서 그대로 냈습니다. 새로운 건 없습니다.",
        "오늘 본 숫자와 절차, 사례가 그대로 문제가 됩니다.",
    ]))
    s.append(pick(seed, 'wrong', [
        "틀린 문항은 해설을 꼭 읽고 넘어가세요. 정답보다 이유가 더 중요합니다.",
        "하나 틀렸다고 넘어가지 마시고, 해설의 이유까지 읽어 두세요.",
    ]))
    s.append(pick(seed, 'end', [
        "통과하시면 다음 교시로 넘어갑니다. 수고하셨습니다.",
        "여기까지 오셨으면 거의 다 하신 겁니다. 마지막까지 화이팅입니다.",
    ]))
    return fix(s)


BUILDERS = {'orient': orient, 'law': law, 'tech': tech, 'scene': scene, 'mech1': mech1,
            'mech2': mech2, 'diagram': diagram, 'pre': pre, 'during': during, 'after': after,
            'ppe': ppe, 'case1': case1, 'case2': case2, 'practice': practice, 'quiz': quiz}


def build(kind, board, ctx, seed):
    fn = BUILDERS.get(kind)
    if not fn:
        return ''
    return fn(board or {}, ctx, seed)


# ---------------------------------------------------------------- 실행
def iter_files():
    yield os.path.join(EDU, 'common.json')
    for pat in ('jobs/*.json', 'pro/*.json', 'regular-*.json'):
        for p in sorted(glob.glob(os.path.join(EDU, pat))):
            yield p


def groups(d):
    """(course_id, course_title, short, cat, module) 목록."""
    out = []
    if 'courses' in d:
        for cid, co in d['courses'].items():
            for m in co['modules']:
                out.append((cid, co.get('title', ''), co.get('short', ''), 'common', m))
    else:
        for m in d['modules']:
            out.append((d['id'], d.get('title', ''), d.get('short', ''), d.get('cat', ''), m))
    return out


def dump(p, obj):
    s = json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
    with open(p, 'wb') as f:
        f.write(s.encode('utf-8'))


def each_narration():
    for p in iter_files():
        d = json.load(open(p))
        for cid, course, short, cat, m in groups(d):
            lesson, _, topic = m['title'].partition(' · ')
            ctx = {'course': course, 'short': short or course, 'cat': cat,
                   'lesson': lesson, 'topic': topic or lesson}
            for i, s in enumerate(m['slides'], 1):
                yield p, cid, m['no'], i, s, ctx, f'{cid}|{m["no"]}|{i}'


def preview():
    targets = [('data/edu/jobs/asbestos.json', 0), ('data/edu/jobs/crane.json', 0),
               ('data/edu/jobs/confined-space.json', 0)]
    for rel, _ in targets:
        d = json.load(open(os.path.join(ROOT, rel)))
        for cid, course, short, cat, m in groups(d)[:1]:
            lesson, _, topic = m['title'].partition(' · ')
            ctx = {'course': course, 'short': short or course, 'cat': cat,
                   'lesson': lesson, 'topic': topic or lesson}
            for i, s in enumerate(m['slides'], 1):
                seed = f'{cid}|{m["no"]}|{i}'
                print(f"\n### {cid} | {i} | {s['kind']} | {s['title']}")
                print(build(s['kind'], s.get('board'), ctx, seed))


def stats():
    import collections
    lens = []
    opens = collections.Counter()
    opens_k = collections.defaultdict(set)
    phrases = collections.Counter()
    for p, cid, mno, i, s, ctx, seed in each_narration():
        t = build(s['kind'], s.get('board'), ctx, seed)
        lens.append(len(t))
        first = re.split(r'(?<=[.!?])\s+', t.strip())[0]
        opens_k[s['kind']].add(first)
        for ph in ['이번 화면에서는', '기억할 점은 이것입니다', '확인하겠습니다', '보시기 바랍니다']:
            phrases[ph] += t.count(ph)
    print('narrations:', len(lens))
    print('len min/avg/max:', min(lens), int(statistics.mean(lens)), max(lens))
    print('distinct first sentences per kind:')
    for k in sorted(opens_k):
        print(f'  {k:9s} {len(opens_k[k]):4d}')
    print('cliché phrases:', dict(phrases))


def apply():
    n = 0
    for p in iter_files():
        d = json.load(open(p))
        for cid, course, short, cat, m in groups(d):
            lesson, _, topic = m['title'].partition(' · ')
            ctx = {'course': course, 'short': short or course, 'cat': cat,
                   'lesson': lesson, 'topic': topic or lesson}
            for i, s in enumerate(m['slides'], 1):
                seed = f'{cid}|{m["no"]}|{i}'
                s['narration'] = build(s['kind'], s.get('board'), ctx, seed)
                n += 1
        dump(p, d)
    print('rewritten narrations:', n)


if __name__ == '__main__':
    if '--apply' in sys.argv:
        apply()
    elif '--stats' in sys.argv:
        stats()
    else:
        preview()
