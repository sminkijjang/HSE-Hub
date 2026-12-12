#!/usr/bin/env python3
"""rev.7.1 — common.json 의미(구조) 단위 diff: origin/main vs HEAD.

증명 목표: `courses.hire8.modules[0]` 외에 최상위 키·과정·모듈이 1개도 바뀌지 않았다.
수정 이력: rev.4는 슬라이드 내부 경로를 `d['path'][4:]`로 잘라 changed_fields가 늘 비었고,
작업 트리(수정 중)를 입력으로 삼아 "깨끗한 최종 커밋" 기준이 아니었다. rev.5는
  (1) 슬라이드 내부 상대 경로를 그대로 changed_fields에 적고,
  (2) HEAD 커밋의 파일을 `git show HEAD:`로 읽으며,
  (3) 작업 트리 파일이 HEAD와 다르면 실행을 중단한다.
결과: docs/qa-evidence-onboarding-2026-12-13/audit/common_json_semantic_diff.json
"""
import hashlib, json, subprocess, sys, os

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../..'))
OUT = os.path.join(ROOT, 'docs/qa-evidence-onboarding-2026-12-13/audit/common_json_semantic_diff.json')
REL = 'data/edu/common.json'


def sha(obj):
    return hashlib.sha256(json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def git(*args):
    return subprocess.check_output(['git', '-C', ROOT, *args]).decode().strip()


def load_git(ref):
    raw = subprocess.check_output(['git', '-C', ROOT, 'show', f'{ref}:{REL}'])
    return json.loads(raw.decode('utf-8')), hashlib.sha256(raw).hexdigest()


# 작업 트리가 HEAD와 다르면(수정 중이면) 최종 커밋 기준이 아니므로 중단
dirty = subprocess.run(['git', '-C', ROOT, 'diff', '--quiet', 'HEAD', '--', REL]).returncode
if dirty:
    raise SystemExit('작업 트리의 %s 가 HEAD와 다릅니다. 커밋 후 다시 실행하세요.' % REL)

base, braw = load_git('origin/main')
head, hraw = load_git('HEAD')
TARGET = ('courses', 'hire8', 'modules', 0)


def walk(a, b, path=(), out=None):
    if out is None:
        out = []
    if type(a) is not type(b):
        out.append({'path': list(path), 'reason': 'type', 'base': type(a).__name__, 'head': type(b).__name__})
        return out
    if isinstance(a, dict):
        for k in sorted(set(a) | set(b)):
            if k not in a:
                out.append({'path': list(path) + [k], 'reason': 'added'})
            elif k not in b:
                out.append({'path': list(path) + [k], 'reason': 'removed'})
            else:
                walk(a[k], b[k], list(path) + [k], out)
    elif isinstance(a, list):
        if len(a) != len(b):
            out.append({'path': list(path), 'reason': 'length', 'base': len(a), 'head': len(b)})
        for i, (x, y) in enumerate(zip(a, b)):
            walk(x, y, list(path) + [i], out)
    else:
        if a != b:
            out.append({'path': list(path), 'reason': 'value', 'base': a, 'head': b})
    return out


diffs = walk(base, head)


def module_hashes(d):
    res = {}
    for cid, c in (d.get('courses') or {}).items():
        for i, m in enumerate(c.get('modules') or []):
            res[f'courses.{cid}.modules[{i}]'] = sha(m)
    return res


bm, hm = module_hashes(base), module_hashes(head)
module_changes = [{'path': k, 'base_sha': bm.get(k), 'head_sha': hm.get(k)}
                  for k in sorted(set(bm) | set(hm)) if bm.get(k) != hm.get(k)]

top_changes = []
for k in sorted(set(base) | set(head)):
    if k not in base:
        top_changes.append({'key': k, 'state': 'added'})
    elif k not in head:
        top_changes.append({'key': k, 'state': 'removed'})
    elif sha(base[k]) != sha(head[k]):
        top_changes.append({'key': k, 'state': 'changed', 'base_sha': sha(base[k]), 'head_sha': sha(head[k])})

courses = []
for cid in sorted(set(base.get('courses', {})) | set(head.get('courses', {}))):
    bc = [m.get('no') or i + 1 for i, m in enumerate((base.get('courses', {}).get(cid, {}) or {}).get('modules') or [])]
    hc = [m.get('no') or i + 1 for i, m in enumerate((head.get('courses', {}).get(cid, {}) or {}).get('modules') or [])]
    courses.append({'course': cid, 'base_modules': len(bc), 'head_modules': len(hc),
                    'same_module_list': bc == hc,
                    'changed_modules': [x['path'] for x in module_changes if x['path'].startswith(f'courses.{cid}.')]})

b0 = base['courses']['hire8']['modules'][0]
h0 = head['courses']['hire8']['modules'][0]
slides = []
for i in range(max(len(b0['slides']), len(h0['slides']))):
    bs = b0['slides'][i] if i < len(b0['slides']) else None
    hs = h0['slides'][i] if i < len(h0['slides']) else None
    same = sha(bs) == sha(hs)
    changed = []
    if not same:
        changed = [d['path'] for d in walk(bs, hs)] if bs is not None and hs is not None else [['added/removed']]
    slides.append({
        'slide': i + 1, 'kind': (hs or bs or {}).get('kind'), 'same': same,
        # 슬라이드 내부 상대 경로를 그대로 쓴다(rev.4의 [4:] 절단 오류 수정)
        'changed_fields': sorted({'.'.join(str(x) for x in p) for p in changed}),
        'changed_field_count': len(changed),
    })

outside = [d for d in diffs if not (len(d['path']) >= 4 and d['path'][:4] == ['courses', 'hire8', 'modules', 0])]
outside_modules = [m for m in module_changes if m['path'] != 'courses.hire8.modules[0]']

result = {
    'generated_at': '2026-12-13',
    'rev': 'rev.7.1',
    'base_ref': 'origin/main',
    'base_main_commit': git('rev-parse', 'origin/main'),
    'head_ref': 'HEAD',
    'head_commit': git('rev-parse', 'HEAD'),
    'head_input': 'git show HEAD:data/edu/common.json (작업 트리 아님)',
    'data_file_matches_head': True,
    'base_file_sha256': braw,
    'head_file_sha256': hraw,
    'method': 'json.loads 파싱 → 경로별 재귀 비교 + 최상위/과정/모듈/슬라이드 단위 canonical JSON SHA-256',
    'changed_fields_rule': '슬라이드 객체 기준 상대 경로(예: board.image, narration, board.caption). 리스트는 인덱스 포함(예: board.rows.0.1)',
    'top_level_keys': sorted(head.keys()),
    'top_level_changes': top_changes,
    'courses': courses,
    'changed_modules': module_changes,
    'changed_modules_outside_target': outside_modules,
    'diff_paths_outside_target_count': len(outside),
    'diff_paths_outside_target_sample': outside[:20],
    'target_module_slides': slides,
    'target_module_changed_slides': [s['slide'] for s in slides if not s['same']],
    'module_count_total': len(bm),
    'unchanged_module_count': len(bm) - len(module_changes),
    'conclusion': {
        'only_target_module_changed': len(outside) == 0 and len(outside_modules) == 0 and
                                      [m['path'] for m in module_changes] == ['courses.hire8.modules[0]'],
        'other_courses_identical': all(not c['changed_modules'] for c in courses if c['course'] != 'hire8'),
        'other_hire8_modules_identical': all(
            not [x for x in c['changed_modules'] if not x.startswith('courses.hire8.modules[0]')]
            for c in courses if c['course'] == 'hire8'),
        'top_level_keys_added_or_removed': [t for t in top_changes if t['state'] != 'changed'],
        'every_changed_slide_has_fields': all(s['changed_fields'] for s in slides if not s['same']),
    },
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump(result, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(json.dumps({k: v for k, v in result.items() if k not in ('target_module_slides', 'diff_paths_outside_target_sample')},
                 ensure_ascii=False, indent=1))
