#!/usr/bin/env python3
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pixel_capture import compare, diff_image

PIX = '/workspace/tmp/pr8-qa/pix'
out = {}
for vp in ("1440x900", "390x844"):
    for pg in ("index", "edu", "risk", "jsa"):
        for ref in ("prev8", "pre", "main"):
            a = f"{PIX}/new_{pg}_{vp}.png"
            b = f"{PIX}/{ref}_{pg}_{vp}.png"
            if not (os.path.exists(a) and os.path.exists(b)):
                continue
            r, mask = compare(a, b)
            key = f"{pg}@{vp}"
            out.setdefault(key, {})[ref] = r
            print(key, "vs", ref, r, flush=True)
json.dump(out, open(f"{PIX}/pixel-summary-new.json", "w"), ensure_ascii=False, indent=1)

# 대표 diff 이미지 (README 가 링크하는 이름 유지 + 신규)
pairs = [
    ("new_edu_1440x900.png", "pre_edu_1440x900.png", "diff_rebased_vs_prerebase_edu_1440.png"),
    ("new_edu_390x844.png", "pre_edu_390x844.png", "diff_rebased_vs_prerebase_edu_390.png"),
    ("new_index_1440x900.png", "main_index_1440x900.png", "diff_rebased_vs_main_index_1440.png"),
    ("new_risk_1440x900.png", "main_risk_1440x900.png", "diff_rebased_vs_main_risk_1440.png"),
    ("new_index_1440x900.png", "prev8_index_1440x900.png", "diff_pr8_vs_prevcommit_index_1440.png"),
    ("new_edu_390x844.png", "prev8_edu_390x844.png", "diff_pr8_vs_prevcommit_edu_390.png"),
    ("new_index_390x844.png", "prev8_index_390x844.png", "diff_pr8_vs_prevcommit_index_390.png"),
]
for a, b, name in pairs:
    pa, pb = f"{PIX}/{a}", f"{PIX}/{b}"
    if not (os.path.exists(pa) and os.path.exists(pb)):
        print("skip", name); continue
    r, mask = compare(pa, pb)
    diff_image(pa, pb, mask, f"{PIX}/{name}")
    print("wrote", name, r)
