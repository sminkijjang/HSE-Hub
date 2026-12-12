#!/usr/bin/env python3
"""브리핑 데이터 v3(신규 12필드) 마이그레이션 — DRY-RUN 전용 스크립트.

원칙
- 입력 `data/hseData.json`(schemaVersion 2)은 **읽기만** 한다. 절대 덮어쓰지 않는다.
- 결과는 `--out` 으로 준 별도 파일에만 쓴다(기본: 쓰지 않음).
- 기존 12필드(`id·date·category·status·title·summary·core·target·action·tags·source·top`)는
  값도 키 순서도 바꾸지 않고, 신규 12필드를 **뒤에 덧붙이기만** 한다.
- `effectiveFrom` 등 날짜는 매핑표(승인된 안 4)에 있는 값만 쓴다. **추측·생성하지 않는다.**

신규 12필드(순서 고정)
    section, docType, stage, effectiveFrom, effectiveKind, effectiveBasis,
    effectivePrecision, effectiveStages, needsReview, accidentId,
    accidentGroupId, relatedBriefingIds

effectiveKind(신규) — 시행일의 '확정 상태'
    confirmed : 공포·확정된 규범(법령·고시·최종규칙)의 시행일, 또는 확정된 법률이 정한 이행 기한
    planned   : 확정된 정부 계획·가이드에 따른 이행 목표일(법적 구속력은 후속 입법에 따름)
    proposed  : 개정안·입법예고안·행정예고안·잠정합의에 적힌 예정일(확정 전)
    null      : effectiveFrom 이 없는 경우(1:1)

기본값은 `effectiveBasis` 에서 기계적으로 파생하고, 원문이 확정 근거를 명시한 항목만
`EFFECTIVE_KIND_OVERRIDES` 에 근거 인용과 함께 예외로 둔다(리포트에 표로 노출).

사용 예
    python3 migrate_briefing_v3.py \
        --data tmp/hse-hub-briefing-v3/data/hseData.json \
        --mapping deliverables/2026-12-12-design-handoff/briefings-114-안4-매핑.json \
        --out deliverables/2026-12-12-briefing-v3-dryrun/dry-run/hseData.v3.dryrun.json
"""
from __future__ import annotations

import argparse
import copy
import json
from pathlib import Path

NEW_FIELD_ORDER = [
    "section", "docType", "stage",
    "effectiveFrom", "effectiveKind", "effectiveBasis", "effectivePrecision",
    "effectiveStages", "needsReview", "accidentId", "accidentGroupId",
    "relatedBriefingIds",
]
ORIGINAL_FIELDS = [
    "id", "date", "category", "status", "title", "summary", "core",
    "target", "action", "tags", "source", "top",
]
TAXONOMY_VERSION = "2026-12-12.5"

# effectiveBasis → effectiveKind 기본 파생 규칙
BASIS_TO_KIND = {
    "법령·고시": "confirmed",
    "계획·가이드": "planned",
    "개정안·잠정합의": "proposed",
}

# 예외: 원문이 '이미 확정된 근거'를 명시한 항목 (근거 문장은 데이터의 core/summary 원문 인용)
EFFECTIVE_KIND_OVERRIDES = {
    "20261209-2": {
        "kind": "confirmed",
        "why": (
            "시행일이 하위법령(안)이 아니라 공포된 법률 부칙에서 온다. 원문: "
            "「법률 개정(법률 제22122호, 2026.10.27.)의 시행일은 안전한일터위원회·포상금 2027.1.28., "
            "작업중지 범위 확대·반복 사망사고 과징금 … 2027.4.28.」 — 시행령·시행규칙은 이 날짜에 맞추는 정비."
        ),
    },
    "20261210-1": {
        "kind": "confirmed",
        "why": (
            "공시 의무와 기한이 개정 법률에서 정해졌다. 원문: "
            "「개정 산업안전보건법에 따라 … 매년 4월 30일까지 … 공시해야 한다」 / "
            "「첫 공시는 2026년 실적 기준 2027년 4월 30일」. 가이드(안)은 작성기준만 정하는 중."
        ),
    },
    "20261210-3": {
        "kind": "confirmed",
        "why": (
            "20261210-1 과 같은 사안·같은 법정 기한. 원문: "
            "「첫 공시(2027년 4월 30일) 일정에 맞춰」. (가이드 세부 기준은 확정 전)"
        ),
    },
    "20261209-5": {
        "kind": "confirmed",
        "why": (
            "2027.9.30 은 확대(잠정합의)가 아니라 이미 시행 중인 CBAM 규정상 첫 연간 신고 기한. 원문: "
            "「올해 수출분의 첫 연간 신고 기한은 2027.9.30.」 / 확대 적용(2028.1.1.)은 잠정합의 상태."
        ),
    },
}


def effective_kind(row: dict) -> tuple[str | None, str]:
    """(kind, source) — source 는 'basis' | 'override' | 'null'."""
    eff = row.get("effectiveFrom")
    if not eff:
        return None, "null"
    bid = row["id"]
    if bid in EFFECTIVE_KIND_OVERRIDES:
        return EFFECTIVE_KIND_OVERRIDES[bid]["kind"], "override"
    basis = row.get("effectiveBasis")
    if basis not in BASIS_TO_KIND:
        raise SystemExit(f"[{bid}] effectiveBasis={basis!r} 에 대응하는 effectiveKind 규칙이 없습니다.")
    return BASIS_TO_KIND[basis], "basis"


def build_entry(orig: dict, row: dict) -> dict:
    kind, _ = effective_kind(row)
    entry = copy.deepcopy(orig)  # 기존 12필드: 값·키 순서 그대로
    entry["section"] = row["section"]
    entry["docType"] = row["docType"]
    entry["stage"] = row["stage"]
    entry["effectiveFrom"] = row.get("effectiveFrom")
    entry["effectiveKind"] = kind
    entry["effectiveBasis"] = row.get("effectiveBasis")
    entry["effectivePrecision"] = row.get("effectivePrecision")
    entry["effectiveStages"] = row.get("effectiveStages")
    entry["needsReview"] = bool(row.get("needsReview", False))
    entry["accidentId"] = row.get("accidentId")
    entry["accidentGroupId"] = row.get("accidentGroupId")
    entry["relatedBriefingIds"] = row.get("relatedBriefingIds", [])
    return entry


def migrate(data: dict, mapping: dict) -> tuple[dict, list[dict]]:
    rows = {r["id"]: r for r in mapping["briefings"]}
    out = {}
    report = []
    for key, value in data.items():
        if key == "briefings":
            continue
        out[key] = value  # 다른 섹션은 같은 객체를 그대로(참조) 사용 — 값 변경 없음
    known = set()
    briefings = []
    for orig in data["briefings"]:
        bid = orig["id"]
        if bid not in rows:
            raise SystemExit(f"[{bid}] 매핑표에 없는 브리핑 id 입니다.")
        row = rows[bid]
        known.add(bid)
        entry = build_entry(orig, row)
        briefings.append(entry)
        kind, src = effective_kind(row)
        report.append({
            "id": bid, "date": orig["date"], "title": orig["title"],
            "section": entry["section"], "docType": entry["docType"], "stage": entry["stage"],
            "effectiveFrom": entry["effectiveFrom"], "effectiveKind": kind,
            "effectiveBasis": entry["effectiveBasis"], "kindSource": src,
            "precision": entry["effectivePrecision"],
            "stages": len(entry["effectiveStages"] or []),
            "needsReview": entry["needsReview"],
            "accidentId": entry["accidentId"], "accidentGroupId": entry["accidentGroupId"],
        })
    extra = set(rows) - known
    if extra:
        raise SystemExit(f"매핑표에만 있고 데이터에 없는 id: {sorted(extra)}")
    out["briefings"] = briefings

    meta = copy.deepcopy(data.get("meta", {}))
    meta["schemaVersion"] = 3
    meta["taxonomyVersion"] = TAXONOMY_VERSION
    out["meta"] = meta
    return out, report


def main() -> int:
    ap = argparse.ArgumentParser(description="브리핑 v3(12필드) dry-run 마이그레이션")
    ap.add_argument("--data", required=True, help="원본 data/hseData.json (읽기만)")
    ap.add_argument("--mapping", required=True, help="briefings-114-안4-매핑.json")
    ap.add_argument("--out", help="결과를 쓸 파일(생략하면 stdout 요약만)")
    ap.add_argument("--report", help="항목별 판정표를 JSON 으로 쓸 경로")
    args = ap.parse_args()

    data_path = Path(args.data)
    before = data_path.read_bytes()
    data = json.loads(before.decode("utf-8"))
    mapping = json.loads(Path(args.mapping).read_text(encoding="utf-8"))

    if data["meta"].get("schemaVersion") != 2:
        raise SystemExit(f"원본 schemaVersion 이 2가 아닙니다: {data['meta'].get('schemaVersion')}")

    out, report = migrate(data, mapping)

    if args.out:
        Path(args.out).write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if args.report:
        Path(args.report).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # 원본 파일이 그대로인지 즉시 확인
    if data_path.read_bytes() != before:
        raise SystemExit("원본 파일이 변경되었습니다 — 즉시 중단")

    kinds = {}
    for r in report:
        kinds[str(r["effectiveKind"])] = kinds.get(str(r["effectiveKind"]), 0) + 1
    print(f"dry-run 완료: 브리핑 {len(out['briefings'])}건, 신규필드 12종 추가, "
          f"meta.schemaVersion={out['meta']['schemaVersion']}, taxonomyVersion={out['meta']['taxonomyVersion']}")
    print(f"effectiveKind 분포: {kinds}")
    print(f"예외 판정 {sum(1 for r in report if r['kindSource'] == 'override')}건: "
          + ", ".join(r["id"] for r in report if r["kindSource"] == "override"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
