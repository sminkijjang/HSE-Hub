#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""작성자 개인정보 잔여 검사 — PR #9 시범 교시 범위.

검사 패턴은 공개 저장소에 평문으로 남지 않도록 base64 상수(_P)로 싣고 실행 시 푼다.

검사 대상(이 브랜치가 실제로 바꾼 파일 + 교안이 참조하는 파일)
  - data/edu/common.json (hire8 modules[0])
  - js/edu.js, edu.html
  - scripts/build_onboarding_pilot_20261213.py, scripts/audit_edu_signs.py
  - docs/edu-onboarding-pilot-*.md, docs/pr9-rebase-cce2279-report.md
  - docs/qa-evidence-onboarding-2026-12-13/README.md
  - docs/qa-evidence-onboarding-2026-12-13/pptx/*.pptx (슬라이드·노트·core.xml)

검사 패턴
  실명·이름, 회사명(한글·영문), 회사 도메인 메일, 직함, 휴대전화번호, 계정 핸들 (값은 base64 상수 _P에만 있다)

제외(명시)
  - docs/qa-evidence-2026-12-13-pr8-*/ : PR #8(디자인 1단계)이 `main`에 병합하며 남긴 증거로, 이 PR의 변경 범위가 아니다.
    안에 테스트 계정 표시 이름·합성 회원 이메일이 남아 있어 별도 정리가 필요하다(보고서 §13.4에 기록).
  - data/edu/common.json 의 hire8.modules[0] 밖 과정: '대표이사' 같은 법령 용어가 정상적으로 들어 있다.

사용법
  python3 scripts/audit_edu_author_grep.py           # 콘솔 요약, 1건이라도 있으면 종료 코드 1
  python3 scripts/audit_edu_author_grep.py --write   # docs/qa-evidence-onboarding-2026-12-13/audit/author-grep.json 갱신
"""
import argparse
import base64
import json
import os
import re
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'docs', 'qa-evidence-onboarding-2026-12-13', 'audit', 'author-grep.json')
PPTX_LIST = ['docs/qa-evidence-onboarding-2026-12-13/pptx/HSE-Hub_채용시교육_제1교시.pptx',
             'docs/qa-evidence-2026-12-13-pr9-rebase-cce2279/pptx/hire8_1_390x844.pptx']
FILES = [
    'js/edu.js',
    'edu.html',
    'scripts/build_onboarding_pilot_20261213.py',
    'scripts/audit_edu_signs.py',
    'docs/edu-onboarding-pilot-report.md',
    'docs/edu-onboarding-pilot-media-credits.md',
    'docs/edu-onboarding-pilot-photo-candidates-2026-12-13.md',
    'docs/edu-onboarding-pilot-visual-candidates-2026-12-13.md',
    'docs/edu-onboarding-pilot-sign-audit-2026-12-13.md',
    'docs/pr9-rebase-cce2279-report.md',
    'docs/qa-evidence-onboarding-2026-12-13/README.md',
    'docs/qa-evidence-2026-12-13-pr9-rebase-cce2279/README.md',
]
# 검사 패턴은 평문으로 두지 않는다 — 이 파일은 공개 저장소에 커밋되므로
# 개인정보 문자열 자체가 남지 않도록 base64로 싣고 실행할 때 푼다.
_P = [
    ('실명', '7Iah66+86riw'),
    ('이름', '66+86riw'),
    ('회사명', '7J207Iqk7Yq466eM'),
    ('회사명(영문)', 'RWFzdG1hbnxlYXN0bWFu'),
    ('회사 메일', 'KG1rc29uZ3xtaW5raXNvbmcpQA=='),
    ('직함', 'SFNFXHMqVGVhbVxzKuydtOyCrA=='),
    ('전화번호', 'MDEwWy1cc10/XGR7NH1bLVxzXT9cZHs0fQ=='),
    ('계정 핸들', 'c29uZ21pbmdp'),
]
PATTERNS = {label: base64.b64decode(enc).decode('utf-8') for label, enc in _P}

EXCLUDED = [
    'docs/qa-evidence-2026-12-13-pr8-*/ (PR #8 병합 증거 — 이 PR 범위 아님, 보고서 §13.4에 잔여 기록)',
    'data/edu/common.json 의 hire8.modules[0] 밖 과정(대표이사 등 법령 용어)',
    'git 이력·커밋 메시지·PR 본문',
]


def scan_text(text, where):
    hits = []
    for name, pat in PATTERNS.items():
        for m in re.finditer(pat, text):
            hits.append({'where': where, 'pattern': name,
                         'context': text[max(0, m.start() - 30):m.start() + 30].replace('\n', ' ')})
    return hits


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--write', action='store_true')
    a = ap.parse_args()
    hits, checked = [], []
    for rel in FILES:
        p = os.path.join(ROOT, rel)
        if not os.path.exists(p):
            hits.append({'where': rel, 'pattern': '파일 없음', 'context': ''})
            continue
        checked.append(rel)
        hits += scan_text(open(p, encoding='utf-8', errors='ignore').read(), rel)
    # JSON 은 hire8 modules[0] 만 검사한다(다른 과정의 '대표이사' 같은 법령 용어 제외)
    data = json.load(open(os.path.join(ROOT, 'data/edu/common.json'), encoding='utf-8'))
    module_text = json.dumps(data['courses']['hire8']['modules'][0], ensure_ascii=False)
    checked.append('data/edu/common.json#hire8.modules[0]')
    hits += scan_text(module_text, 'data/edu/common.json#hire8.modules[0]')
    # PPTX 슬라이드·노트·core.xml
    for rel in PPTX_LIST:
        pp = os.path.join(ROOT, rel)
        if not os.path.exists(pp):
            continue
        checked.append(rel)
        z = zipfile.ZipFile(pp)
        for n in z.namelist():
            if re.match(r'ppt/(slides|notesSlides)/[^/]+\.xml$', n) or n == 'docProps/core.xml':
                txt = ' '.join(re.findall(r'<a:t>([^<]*)</a:t>', z.read(n).decode('utf-8'))) \
                    if n.startswith('ppt/') else z.read(n).decode('utf-8')
                hits += scan_text(txt, '%s::%s' % (rel, n))
    res = {'generated_at': '2026-12-13', 'rev': 'rev.8',
           'patterns': list(PATTERNS), 'files_checked': checked,
           'excluded_scope': EXCLUDED, 'hits': hits, 'hit_count': len(hits),
           'author_value_json': [m['v'] for m in data['courses']['hire8']['modules'][0]
                                 ['slides'][0]['board']['meta'] if m['k'] == '작성자'],
           'author_value_last_slide': [m['v'] for m in data['courses']['hire8']['modules'][0]
                                       ['slides'][14]['board']['meta'] if m['k'] == '작성자']}
    if a.write:
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
        json.dump(res, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in res.items() if k != 'files_checked'}, ensure_ascii=False, indent=1))
    print('\n검사 파일 %d개' % len(checked))
    sys.exit(1 if hits else 0)


if __name__ == '__main__':
    main()
