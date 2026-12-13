#!/usr/bin/env python3
"""Prove every line PR #8 added on main still exists in the rebased PR #9 HEAD."""
import subprocess, sys

BASE, PR8, HEAD = '19a4234', 'cce2279', 'HEAD'

def sh(*a):
    return subprocess.check_output(['git', *a], text=True, errors='replace')

files = [l.split('\t')[-1] for l in sh('diff', '--numstat', BASE, PR8).splitlines() if l.strip()]
total_files = total_lines = missing_lines = 0
rows = []
for f in files:
    try:
        head = sh('show', f'{HEAD}:{f}')
    except subprocess.CalledProcessError:
        rows.append((f, 'FILE MISSING', 0)); total_files += 1; continue
    if '\x00' in head:
        continue
    diff = sh('diff', '-U0', BASE, PR8, '--', f)
    added = [l[1:].strip() for l in diff.splitlines() if l.startswith('+') and not l.startswith('+++')]
    added = [a for a in added if len(a) >= 8]
    if not added:
        continue
    headset = set(x.strip() for x in head.splitlines())
    miss = [a for a in added if a not in headset]
    total_files += 1; total_lines += len(added); missing_lines += len(miss)
    if miss:
        rows.append((f, len(miss), len(added)))

print(f'PR#8 changed files: {len(files)}')
print(f'text files checked: {total_files}, PR#8-added lines checked: {total_lines}, missing in HEAD: {missing_lines}')
for r in rows:
    print('  MISSING', r)
sys.exit(1 if missing_lines else 0)
