#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Tailwind Play CDN 런타임 CSS ↔ 정적 빌드 CSS 규칙 비교 (PR #8 5차 보완).

사용 예:
  python3 tools/dump_play_css.py <이전 트리> /tmp/playcss      # Play CDN 시절 런타임 CSS 덤프
  python3 tools/tailwind_css_coverage.py css/tailwind-built.css /tmp/playcss/*.css

사용: python3 cssdiff.py <built.css> <play.css> [...]
  · Play CSS 의 각 규칙(선택자+미디어 컨텍스트)이 빌드 CSS 에 있는지
  · 같은 규칙의 선언 차이
"""
import re
import sys


def parse(css):
    """return dict: key(ctx + '||' + selector) -> set(declaration strings)"""
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    rules = {}
    i, n = 0, len(css)
    stack = []          # at-rule contexts
    buf = ""
    while i < n:
        c = css[i]
        if c == '@' and not buf.strip():
            # at-rule prelude
            j = i
            depth = 0
            while j < n:
                if css[j] == '{' and depth == 0:
                    break
                j += 1
            prelude = " ".join(css[i:j].split())
            if j >= n:
                break
            if re.match(r"@(media|supports|layer|container)", prelude):
                stack.append(prelude)
                i = j + 1
                continue
            # @font-face / @keyframes ...
            depth = 1
            k = j + 1
            while k < n and depth:
                if css[k] == '{':
                    depth += 1
                elif css[k] == '}':
                    depth -= 1
                k += 1
            body = css[j + 1:k - 1]
            rules.setdefault(prelude, set()).add(" ".join(body.split()))
            i = k
            continue
        if c == '{':
            sel = " ".join(buf.split())
            ctx = " ".join(stack)
            depth = 1
            k = i + 1
            while k < n and depth:
                if css[k] == '{':
                    depth += 1
                elif css[k] == '}':
                    depth -= 1
                k += 1
            body = css[i + 1:k - 1]
            decls = set()
            for part in split_decls(body):
                decls.add(" ".join(part.split()))
            key = (ctx + " || " if ctx else "") + canon_sel(sel)
            rules.setdefault(key, set()).update(decls)
            buf = ""
            i = k
            continue
        if c == '}':
            if stack:
                stack.pop()
            buf = ""
            i += 1
            continue
        buf += c
        i += 1
    return rules


def canon_sel(sel):
    sel = sel.replace('"', "'")
    parts = [re.sub(r"\s+", " ", p.strip()) for p in sel.split(",")]
    parts = [p.replace(" ,", ",").replace(" > ", ">").replace(" ~ ", "~").replace(" + ", "+") for p in parts]
    return ",".join(sorted(parts))


def split_decls(body):
    out, cur, depth = [], "", 0
    for ch in body:
        if ch == '(':
            depth += 1
        elif ch == ')':
            depth -= 1
        if ch == ';' and depth == 0:
            if cur.strip():
                out.append(cur)
            cur = ""
        else:
            cur += ch
    if cur.strip():
        out.append(cur)
    return out


def norm_decl(d):
    # 공백·따옴표 표기 차이를 무시하고 선언 단위로 비교
    d = re.sub(r"\s+", "", d.strip())
    d = d.replace('"', "'").lower()
    return d


def main():
    built = parse(open(sys.argv[1], encoding="utf-8").read())
    play_files = sys.argv[2:]
    all_missing = {}
    for pf in play_files:
        play = parse(open(pf, encoding="utf-8").read())
        missing_keys = []
        decl_missing = []
        for k, decls in play.items():
            if k not in built:
                missing_keys.append((k, sorted(decls)))
                continue
            b = {norm_decl(x) for x in built[k]}
            p = {norm_decl(x) for x in decls}
            if p - b:
                decl_missing.append((k, sorted(p - b)))
        print(f"== {pf}: play rules={len(play)} built rules={len(built)} missing_keys={len(missing_keys)} decl_diff={len(decl_missing)}")
        for k, d in missing_keys[:40]:
            print("  MISSING", k[:160], "|", "; ".join(d)[:160])
        for k, d in decl_missing[:20]:
            print("  DECLDIFF", k[:120], "|", "; ".join(d)[:200])
        for k, d in missing_keys:
            all_missing.setdefault(k, set()).update(d)
    print(f"\nUNION missing keys: {len(all_missing)}")
    for k, d in list(all_missing.items())[:60]:
        print("  ", k[:200])
    return all_missing


if __name__ == "__main__":
    main()
