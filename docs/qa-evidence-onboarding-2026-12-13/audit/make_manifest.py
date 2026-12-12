#!/usr/bin/env python3
"""증거 폴더 MANIFEST.json 생성 — MANIFEST.json 자신을 뺀 모든 파일의 크기·SHA-256."""
import hashlib, json, os

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
OUT = os.path.join(ROOT, 'MANIFEST.json')


def main():
    files, counts, total = [], {}, 0
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames.sort()
        for fn in sorted(filenames):
            p = os.path.join(dirpath, fn)
            rel = os.path.relpath(p, ROOT)
            if rel == 'MANIFEST.json':
                continue
            data = open(p, 'rb').read()
            files.append({'path': rel.replace(os.sep, '/'), 'bytes': len(data),
                          'sha256': hashlib.sha256(data).hexdigest()})
            total += len(data)
            top = rel.split(os.sep)[0] if os.sep in rel else '(root)'
            if os.sep in rel and os.path.isdir(os.path.join(ROOT, top)):
                counts[top] = counts.get(top, 0) + 1
            else:
                counts['(root)'] = counts.get('(root)', 0) + 1
    out = {'generated_at': '2026-12-13', 'rev': 'rev.7.1', 'root': 'docs/qa-evidence-onboarding-2026-12-13',
           'note': 'MANIFEST.json 자신은 목록에서 제외 — file_count는 그 밖의 증거 파일 수',
           'file_count': len(files), 'total_bytes': total,
           'counts_by_dir': dict(sorted(counts.items())), 'files': files}
    json.dump(out, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in out.items() if k != 'files'}, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
