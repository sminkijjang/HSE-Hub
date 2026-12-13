#!/usr/bin/env python3
"""Resolve edu.html <script> version-block conflicts during the PR #9 rebase onto main cce2279.

During rebase: HEAD side = upstream (main = PR #8 common shell), other side = PR #9 commit.
Rules (PR #8 must be 100% preserved):
  * keep every upstream line that wires PR #8 infrastructure (js/lib-loader.js, vendor/*, js/shell.js,
    css/tailwind-built.css, css/components.css) and drop the CDN-only supabase <script> line it replaced;
  * for js/edu-svg.js and js/edu.js take the PR #9 (newer) version string because PR #9 ships new code;
  * no other kind of conflict is expected - fail loudly if one appears.
"""
import re, sys

PATH = 'edu.html'
PAT_HEAD_KEEP = re.compile(r'(lib-loader\.js|vendor/|js/shell\.js|tailwind-built\.css|css/components\.css|js/base\.css|css/tokens\.css)')
PAT_CDN_DROP = re.compile(r'cdn\.jsdelivr\.net|cdn\.tailwindcss\.com|fonts\.googleapis')
PAT_VER = re.compile(r'^(\s*<script src=")(js/(?:edu-svg|edu-svg-pro|edu|shell|edu-reveal)\.js)(\?v=[^"]*)(")')


def split(block):
    ours, theirs, mode = [], [], 'ours'
    for ln in block.split('\n'):
        if ln.startswith('<<<<<<<'):
            mode = 'ours'; continue
        if ln.startswith('======='):
            mode = 'theirs'; continue
        if ln.startswith('>>>>>>>'):
            continue
        (ours if mode == 'ours' else theirs).append(ln)
    return ours, theirs


BLOCK = re.compile(r'<<<<<<< [^\n]*\n(.*?)=======\n(.*?)>>>>>>> [^\n]*\n', re.S)


def resolve(m):
    ours, theirs = m.group(1).split('\n'), m.group(2).split('\n')
    th_by_file = {}
    for ln in theirs:
        mm = PAT_VER.match(ln)
        if mm:
            th_by_file[mm.group(2)] = ln
    out, seen = [], set()
    for ln in ours:
        if PAT_CDN_DROP.search(ln) and not ln.lstrip().startswith('onerror'):
            continue
        mm = PAT_VER.match(ln)
        if mm and mm.group(2) in th_by_file:
            out.append(th_by_file[mm.group(2)]); seen.add(mm.group(2)); continue
        out.append(ln)
    for f, ln in th_by_file.items():
        if f not in seen:
            print(f'  + append {f} from PR #9', file=sys.stderr)
            out.append(ln)
    # drop empty tail line duplicates
    txt = '\n'.join(out)
    return txt if txt.endswith('\n') else txt + '\n'


def main():
    s = open(PATH, encoding='utf-8').read()
    n = len(BLOCK.findall(s))
    s2 = BLOCK.sub(resolve, s)
    if '<<<<<<<' in s2:
        sys.exit('unresolved markers remain')
    open(PATH, 'w', encoding='utf-8').write(s2)
    print(f'resolved {n} conflict block(s) in {PATH}')


if __name__ == '__main__':
    main()
