# QA 증거물 — GHS·MSDS 법정 표지 수정 (2026-12-13)

브랜치 `fix/edu-ghs-msds-legal-signs`의 수정 전/후 증거입니다.

| 파일 | 내용 |
|---|---|
| `compare_ghslabel_20261213.png` | `assets/edu/ghslabel.webp` 수정 전(미국 DOT 표지) ↔ 수정 후(한국 GHS 6요소) |
| `compare_msds_20261213.png` | `assets/edu/msds.webp` 수정 전(그림문자만) ↔ 수정 후(6요소 + 한국어 MSDS 표지) |
| `compare_fix1_ghslabel_20261213.png` | 1차 합성(평면 스티커처럼 보인 지적본) → 2차 보정(원통 곡률·장면 명암·종이 두께) |
| `compare_fix1_msds_20261213.png` | 1차 합성(라벨이 드럼 경계를 넘음) → 2차 보정(드럼 폭 안 배치·곡률·바인더 표지) |
| `label_ghs_toluene_20261213.png` | 합성에 사용한 경고표지 도안 원본 1200×1430 (`scripts/make_edu_ghs_label_20261213.py`로 재생성 가능) |

확인 방법

```bash
python3 scripts/verify_edu_symbols_qa.py        # PASS 20 · WARN 0 · FAIL 0
python3 scripts/make_edu_ghs_label_20261213.py  # 도안 재생성
# 합성 재현 — 원본 사진은 저장소에 커밋하지 않았으므로 manifest의 direct URL에서 받아 지정한다
curl -L -o /tmp/hazmat.jpg "$(python3 -c "import json;print(json.load(open('docs/edu-photo-sources-2026-12-12.json'))['ghslabel']['direct'])")"
git show 19a4234:assets/edu/msds.webp > /tmp/msds_before.webp
python3 scripts/composite_edu_drum_label_20261213.py \
  --source /tmp/hazmat.jpg --msds-before /tmp/msds_before.webp --out-dir /tmp/composite
sha256sum /tmp/composite/ghslabel.webp assets/edu/ghslabel.webp   # 해시가 같아야 한다
```

도안 근거·문구는 `docs/edu-ghs-label-2026-12-13.md`, 사진 라이선스·해시는
`docs/edu-photo-sources-2026-12-12.json`·`docs/edu-media-credits.md`에 있습니다.
